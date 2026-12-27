/**
 * electron/githubUpload.ts
 * Track 70 (CDK-R96-01) — Codock one-click GitHub upload: Device Flow state machine,
 * safeStorage token vault, upload file-list builder + security contract, and IPC registration.
 *
 * Zero external dependencies (Node built-ins only: crypto / fs / path / zlib). Everything that
 * talks to GitHub is injectable (`fetchImpl`, `openExternal`, `safeStorage`) so the whole state
 * machine and the upload REST flow are verified in Node 22 against a mock fetch — never against
 * the real GitHub API.
 *
 * Security contract
 *  ─────────────────
 *  1. Access token lives ONLY in the main process. The snapshot sent to the renderer carries
 *     `authenticated` / `login` / `storageMode` — never the token, device_code or client secret.
 *  2. Token persistence goes through the `safeStorage` abstraction:
 *       - `isEncryptionAvailable() === false`, missing safeStorage, or Linux `basic_text`
 *         backend ⇒ memory-only (never written to disk — plaintext files are forbidden).
 *       - decrypt/parse failure ⇒ the stored file is deleted and the user is treated as signed out.
 *  3. Force push is forbidden everywhere: an upload request carrying a `force` key is rejected,
 *     and no API call ever sends a force option.
 *  4. Existing repositories are NEVER written directly on their default (`main`) branch —
 *     uploads create a `codock-upload/...` branch and open a Pull Request. Only a newly created
 *     empty repository receives an initial commit on its default branch.
 *  5. Every upload path is validated: absolute paths, `..`, backslashes, drive letters, control
 *     characters, hidden segments and non-static file types are rejected (`unsafe-path`).
 *  6. The verification URL opened via `shell.openExternal` must be exactly
 *     https://github.com/login/device — anything else is refused.
 *  7. Repository names are validated (1..100 chars, ASCII [A-Za-z0-9._-], no "..", no ".git").
 *  8. Secrets are redacted from every log line and error message (`redactGitHubSecrets`).
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {
  GITHUB_OAUTH_SCOPE,
  GITHUB_PAGES_WORKFLOW_PATH,
  GITHUB_README_PATH,
  GITHUB_UPLOAD_LIMITS,
  GITHUB_VERIFICATION_URI,
  githubUploadErrorMessage,
  isAllowedGitHubVerificationUri,
  sanitizeBranchName,
  sanitizeDisplayText,
  sanitizeGitHubLogin,
  sanitizePagesUrl,
  sanitizePrUrl,
  sanitizeRepoUrl,
  sanitizeUserCode,
  validateRepoName,
  type GitHubOpenVerificationResponse,
  type GitHubStorageMode,
  type GitHubUploadErrorInfo,
  type GitHubUploadFlowInfo,
  type GitHubUploadPhase,
  type GitHubUploadProgress,
  type GitHubUploadRequest,
  type GitHubUploadResponse,
  type GitHubUploadResultInfo,
  type GitHubUploadSnapshot,
  type GitHubUploadSourceKind,
} from '../src/components/githubUploadModel';

/* ───────────────────────────── constants ───────────────────────────── */

export const GITHUB_UPLOAD_IPC_CHANNELS = Object.freeze({
  state: 'github:state', // main → renderer (webContents.send)
  getState: 'github:getState',
  startDeviceFlow: 'github:startDeviceFlow',
  cancelDeviceFlow: 'github:cancelDeviceFlow',
  openVerification: 'github:openVerification',
  upload: 'github:upload',
  logout: 'github:logout',
});

export const GITHUB_API_BASE = 'https://api.github.com';
export const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';
export const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_USER_AGENT = 'Codock-Studio';
export const GITHUB_TOKEN_FILE_NAME = 'github-upload-auth.bin';
export const GITHUB_MAX_POLL_NETWORK_FAILURES = 3;

/**
 * Public OAuth App client id for GitHub Device Flow (no client secret is ever bundled).
 * main.ts reads `process.env.CODOCK_GITHUB_CLIENT_ID` and falls back to this constant.
 * When empty, `startDeviceFlow()` fails closed with the Korean `config` message.
 */
export const DEFAULT_GITHUB_CLIENT_ID = '';

const ALLOWED_UPLOAD_REQUEST_KEYS = new Set([
  'sourceKind',
  'sourcePath',
  'repoName',
  'appName',
  'appId',
  'description',
  'includePagesWorkflow',
]);

const STATIC_UPLOAD_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.txt',
  '.md',
  '.webmanifest',
  '.mp3',
  '.wav',
  '.ogg',
  '.mp4',
  '.webm',
]);

/** GitHub Pages deployment workflow written when the user opts in (no untrusted interpolation). */
export const GITHUB_PAGES_WORKFLOW_YAML = `name: Deploy Codock app to GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  deploy:
    environment:
      name: github-pages
      url: \${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4
      - name: Setup Pages
        uses: actions/configure-pages@v5
      - name: Upload artifact
        uses: actions/upload-pages-artifact@v3
        with:
          path: '.'
      - name: Deploy to GitHub Pages
        id: deployment
        uses: actions/deploy-pages@v4
`;

/* ───────────────────────────── errors & redaction ───────────────────────────── */

export class GitHubUploadError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(githubUploadErrorMessage(code));
    this.name = 'GitHubUploadError';
    this.code = code;
  }
}

const TOKEN_VALUE_RE = /(?:gho|ghp|ghu|ghs|ghr)_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{20,}/g;

/** Removes GitHub token patterns and any extra secret strings from text before logging/returning it. */
export function redactGitHubSecrets(text: unknown, extraSecrets: Array<string | null | undefined> = []): string {
  let out = typeof text === 'string' ? text : String(text ?? '');
  out = out.replace(TOKEN_VALUE_RE, '[REDACTED]');
  for (const secret of extraSecrets) {
    if (typeof secret === 'string' && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

/* ───────────────────────────── safeStorage token vault ───────────────────────────── */

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
  /** Electron (Linux) — 'basic_text' means the backend is plaintext, so persistence is refused. */
  getSelectedStorageBackend?(): string | undefined;
}

export interface StoredGitHubAccount {
  token: string;
  login: string | null;
  scopes: string[];
}

export interface TokenVault {
  mode(): GitHubStorageMode;
  load(): StoredGitHubAccount | null;
  save(account: StoredGitHubAccount): boolean;
  clear(): void;
  filePath(): string | null;
}

function isSafeStorageUsable(safeStorage: SafeStorageLike | null | undefined): boolean {
  if (!safeStorage) return false;
  try {
    if (typeof safeStorage.isEncryptionAvailable !== 'function') return false;
    if (safeStorage.isEncryptionAvailable() !== true) return false;
    if (typeof safeStorage.encryptString !== 'function' || typeof safeStorage.decryptString !== 'function') {
      return false;
    }
    if (typeof safeStorage.getSelectedStorageBackend === 'function') {
      if (safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
    }
    return true;
  } catch {
    return false;
  }
}

function parseStoredAccount(raw: unknown): StoredGitHubAccount | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const token = typeof obj.token === 'string' ? obj.token.trim() : '';
  if (!token || token.length > 512 || /\s/.test(token)) return null;
  const login = sanitizeGitHubLogin(obj.login);
  const scopes = Array.isArray(obj.scopes)
    ? obj.scopes
        .filter((s): s is string => typeof s === 'string' && /^[A-Za-z0-9:_-]{1,40}$/.test(s))
        .slice(0, 10)
    : [];
  return { token, login, scopes };
}

/**
 * Token vault backed by Electron `safeStorage`. In memory-only mode (safeStorage unavailable /
 * Linux basic_text / no file path / write failure) the token stays in RAM and is NEVER written
 * to disk as plaintext.
 */
export function createTokenVault(options: {
  safeStorage?: SafeStorageLike | null;
  filePath?: string | null;
}): TokenVault {
  const safeStorage = options.safeStorage ?? null;
  const rawFilePath = typeof options.filePath === 'string' && options.filePath.trim() ? options.filePath : null;
  let memoryAccount: StoredGitHubAccount | null = null;
  let degradeToMemory = false;

  const canPersist = (): boolean => {
    if (degradeToMemory) return false;
    if (!rawFilePath) return false;
    return isSafeStorageUsable(safeStorage);
  };

  const removeFileIfAny = (): void => {
    if (!rawFilePath) return;
    try {
      fs.rmSync(rawFilePath, { force: true });
    } catch {
      // ignore cleanup errors — nothing was ever written in memory-only mode
    }
  };

  return {
    mode(): GitHubStorageMode {
      return canPersist() ? 'os-keychain' : 'memory-only';
    },
    filePath(): string | null {
      return rawFilePath;
    },
    load(): StoredGitHubAccount | null {
      if (!canPersist()) {
        // Never read a file when persistence is unavailable — memory-only means RAM only.
        return memoryAccount;
      }
      try {
        if (!rawFilePath || !fs.existsSync(rawFilePath)) return memoryAccount;
        const encrypted = fs.readFileSync(rawFilePath);
        if (!encrypted || encrypted.length === 0 || encrypted.length > 64 * 1024) {
          removeFileIfAny();
          memoryAccount = null;
          return null;
        }
        const decrypted = safeStorage!.decryptString(encrypted);
        const parsed = parseStoredAccount(JSON.parse(decrypted));
        if (!parsed) {
          removeFileIfAny();
          memoryAccount = null;
          return null;
        }
        memoryAccount = parsed;
        return parsed;
      } catch {
        // Undecryptable/corrupt → delete the file and treat as signed out.
        removeFileIfAny();
        memoryAccount = null;
        return null;
      }
    },
    save(account: StoredGitHubAccount): boolean {
      const parsed = parseStoredAccount(account);
      if (!parsed) return false;
      memoryAccount = parsed;
      if (!canPersist()) return false;
      try {
        const encrypted = safeStorage!.encryptString(JSON.stringify(parsed));
        if (!Buffer.isBuffer(encrypted) || encrypted.length === 0) throw new Error('empty-encryption');
        const dir = path.dirname(rawFilePath!);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${rawFilePath!}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
        fs.writeFileSync(tmp, encrypted, { mode: 0o600 });
        fs.renameSync(tmp, rawFilePath!);
        return true;
      } catch {
        // Disk failure → stay in memory only for this session; never fall back to plaintext.
        degradeToMemory = true;
        return false;
      }
    },
    clear(): void {
      memoryAccount = null;
      removeFileIfAny();
    },
  };
}

/* ───────────────────────────── zero-dependency ZIP reader (.web.BDM) ───────────────────────────── */

export interface ZipEntry {
  readonly name: string;
  readonly data: Buffer;
}

/** Minimal ZIP reader (stored + deflate only) for Codock's `.web.BDM` archives. */
export function readZipEntriesFromBuffer(
  buf: Buffer,
  limits: { maxEntries?: number; maxEntryBytes?: number; maxTotalBytes?: number } = {},
): ZipEntry[] {
  const maxEntries = limits.maxEntries ?? GITHUB_UPLOAD_LIMITS.maxFiles;
  const maxEntryBytes = limits.maxEntryBytes ?? GITHUB_UPLOAD_LIMITS.maxFileBytes;
  const maxTotalBytes = limits.maxTotalBytes ?? GITHUB_UPLOAD_LIMITS.maxTotalBytes;
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new GitHubUploadError('unsupported-zip');

  let eocd = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new GitHubUploadError('unsupported-zip');

  const diskNumber = buf.readUInt16LE(eocd + 4);
  const cdStartDisk = buf.readUInt16LE(eocd + 6);
  const totalEntries = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (
    diskNumber !== 0 ||
    cdStartDisk !== 0 ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new GitHubUploadError('unsupported-zip'); // multi-disk or ZIP64
  }
  if (totalEntries === 0) throw new GitHubUploadError('unsupported-zip');
  if (totalEntries > maxEntries * 4) throw new GitHubUploadError('source-too-large');
  if (cdOffset + cdSize > buf.length) throw new GitHubUploadError('unsupported-zip');

  const entries: ZipEntry[] = [];
  let total = 0;
  let pos = cdOffset;
  for (let count = 0; count < totalEntries; count += 1) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new GitHubUploadError('unsupported-zip');
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen + extraLen + commentLen > buf.length) {
      throw new GitHubUploadError('unsupported-zip');
    }
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;
    if (flags & 0x0001) throw new GitHubUploadError('unsupported-zip'); // encrypted entry
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new GitHubUploadError('unsupported-zip');
    }
    if (name.endsWith('/')) continue; // directory entry
    if (entries.length >= maxEntries) throw new GitHubUploadError('source-too-large');
    if (uncompressedSize > maxEntryBytes) throw new GitHubUploadError('source-too-large');
    if (total + uncompressedSize > maxTotalBytes) throw new GitHubUploadError('source-too-large');
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new GitHubUploadError('unsupported-zip');
    }
    const lhNameLen = buf.readUInt16LE(localOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length || dataStart < 0) throw new GitHubUploadError('unsupported-zip');
    const compressed = buf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressed, { maxOutputLength: maxEntryBytes });
      } catch {
        throw new GitHubUploadError('unsupported-zip');
      }
    } else {
      throw new GitHubUploadError('unsupported-zip');
    }
    if (data.length > maxEntryBytes) throw new GitHubUploadError('source-too-large');
    total += data.length;
    if (total > maxTotalBytes) throw new GitHubUploadError('source-too-large');
    entries.push({ name, data });
  }
  return entries;
}

/* ───────────────────────────── upload file list + path security ───────────────────────────── */

export interface GitHubUploadFile {
  readonly path: string;
  readonly bytes: Buffer;
  readonly size: number;
}

export interface BuildUploadFileListOptions {
  readonly sourceKind: GitHubUploadSourceKind;
  readonly sourcePath: string;
  readonly appName?: string;
  readonly appId?: string;
  readonly includePagesWorkflow?: boolean;
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
  readonly maxTotalBytes?: number;
}

/**
 * Validates a repo-relative upload path. Rejects absolute paths, drive letters, backslashes,
 * control characters, empty segments, "." / ".." segments and overlong names.
 */
export function sanitizeUploadPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw;
  if (!value || value.length > GITHUB_UPLOAD_LIMITS.maxPathLength) return null;
  if (/[\u0000-\u001F\u007F-\u009F]/.test(value)) return null;
  if (value.startsWith('/') || value.endsWith('/') || value.includes('\\')) return null;
  if (/^[A-Za-z]:/.test(value)) return null;
  if (value.includes('//') || value.includes('..')) return null;
  const segments = value.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return null;
    if (seg.length > 80) return null;
    if (seg.trim() !== seg) return null;
    if (/[<>:"|?*]/.test(seg)) return null;
  }
  return segments.join('/');
}

/** Static web assets only: no hidden segments, extension whitelist (blocks .env/exe/keys). */
export function isAllowedStaticUploadPath(pathValue: string): boolean {
  const sanitized = sanitizeUploadPath(pathValue);
  if (!sanitized || sanitized !== pathValue) return false;
  const segments = sanitized.split('/');
  if (segments.some((seg) => seg.startsWith('.'))) return false;
  const base = segments[segments.length - 1];
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return false;
  return STATIC_UPLOAD_EXTENSIONS.has(base.slice(dot).toLowerCase());
}

function normalizeAppId(raw: unknown, appName: unknown): string {
  const seed = typeof raw === 'string' && raw.trim() ? raw : typeof appName === 'string' ? appName : '';
  const cleaned = seed
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 48);
  return cleaned || 'codock-app';
}

export function buildReadmeMarkdown(appName: string, appId: string): string {
  const safeName = sanitizeDisplayText(appName, 80) || 'Codock 앱';
  const safeId = normalizeAppId(appId, safeName);
  return [
    `# ${safeName}`,
    '',
    'Codock Studio에서 만든 Bo-dock 웹 앱입니다.',
    '',
    `- 앱 ID: \`${safeId}\``,
    '- 진입 파일: `index.html`',
    '- Bo-dock 매니페스트: `manifest.json`',
    '',
    '## GitHub Pages',
    '',
    '이 저장소에 `.github/workflows/pages.yml` 워크플로가 있으면, 기본 브랜치에 반영된 뒤',
    'GitHub Actions가 정적 파일을 자동으로 배포합니다.',
    '',
    '---',
    '이 파일은 Codock Studio의 「GitHub로 바로 올리기」로 생성되었습니다.',
    '',
  ].join('\n');
}

function collectFilesFromDirectory(
  rootDir: string,
  limits: { maxFiles: number; maxFileBytes: number },
): Array<{ path: string; bytes: Buffer }> {
  const out: Array<{ path: string; bytes: Buffer }> = [];
  let visited = 0;
  const stack: Array<{ abs: string; rel: string; depth: number }> = [{ abs: rootDir, rel: '', depth: 0 }];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur.abs, { withFileTypes: true });
    } catch {
      throw new GitHubUploadError('invalid-source');
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      visited += 1;
      if (visited > limits.maxFiles * 8) throw new GitHubUploadError('source-too-large');
      // Skip hidden/system entries (.DS_Store, .git, .env …) — never upload them.
      if (entry.name.startsWith('.')) continue;
      const rel = cur.rel ? `${cur.rel}/${entry.name}` : entry.name;
      const abs = path.join(cur.abs, entry.name);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(abs);
      } catch {
        throw new GitHubUploadError('unsafe-path');
      }
      if (stat.isSymbolicLink()) continue; // never follow links out of the export folder
      if (stat.isDirectory()) {
        if (cur.depth >= 8) throw new GitHubUploadError('source-too-large');
        stack.push({ abs, rel, depth: cur.depth + 1 });
        continue;
      }
      if (!stat.isFile()) continue;
      if (out.length >= limits.maxFiles) throw new GitHubUploadError('source-too-large');
      const safe = sanitizeUploadPath(rel);
      if (!safe || !isAllowedStaticUploadPath(safe)) throw new GitHubUploadError('unsafe-path');
      if (stat.size > limits.maxFileBytes) throw new GitHubUploadError('source-too-large');
      let bytes: Buffer;
      try {
        bytes = fs.readFileSync(abs);
      } catch {
        throw new GitHubUploadError('invalid-source');
      }
      if (bytes.length > limits.maxFileBytes) throw new GitHubUploadError('source-too-large');
      out.push({ path: safe, bytes });
    }
  }
  return out;
}

/**
 * Builds the deterministic upload file list from either a `.web.BDM` archive (ZIP) or an
 * exported static directory: export static files + generated README.md + optional
 * `.github/workflows/pages.yml`. Throws `GitHubUploadError` on any unsafe path/type/size.
 */
export function buildUploadFileList(options: BuildUploadFileListOptions): GitHubUploadFile[] {
  const maxFiles = options.maxFiles ?? GITHUB_UPLOAD_LIMITS.maxFiles;
  const maxFileBytes = options.maxFileBytes ?? GITHUB_UPLOAD_LIMITS.maxFileBytes;
  const maxTotalBytes = options.maxTotalBytes ?? GITHUB_UPLOAD_LIMITS.maxTotalBytes;
  const rawSource = options.sourcePath;
  if (
    typeof rawSource !== 'string' ||
    !rawSource.trim() ||
    rawSource.length > 4096 ||
    /[\u0000-\u001F\u007F]/.test(rawSource) ||
    !path.isAbsolute(rawSource)
  ) {
    throw new GitHubUploadError('invalid-source');
  }
  const sourcePath = rawSource;

  let sourceFiles: Array<{ path: string; bytes: Buffer }>;
  if (options.sourceKind === 'bdm') {
    if (!/\.web\.bdm$/i.test(sourcePath)) throw new GitHubUploadError('invalid-source');
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(sourcePath);
    } catch {
      throw new GitHubUploadError('invalid-source');
    }
    if (stat.isSymbolicLink() || !stat.isFile()) throw new GitHubUploadError('unsafe-path');
    if (stat.size <= 0 || stat.size > maxTotalBytes + 1024 * 1024) throw new GitHubUploadError('source-too-large');
    let buf: Buffer;
    try {
      buf = fs.readFileSync(sourcePath);
    } catch {
      throw new GitHubUploadError('invalid-source');
    }
    const entries = readZipEntriesFromBuffer(buf, {
      maxEntries: maxFiles,
      maxEntryBytes: maxFileBytes,
      maxTotalBytes,
    });
    sourceFiles = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      const safe = sanitizeUploadPath(entry.name);
      if (!safe || !isAllowedStaticUploadPath(safe)) throw new GitHubUploadError('unsafe-path');
      if (seen.has(safe)) throw new GitHubUploadError('unsafe-path');
      seen.add(safe);
      sourceFiles.push({ path: safe, bytes: entry.data });
    }
  } else if (options.sourceKind === 'dir') {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(sourcePath);
    } catch {
      throw new GitHubUploadError('invalid-source');
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new GitHubUploadError('invalid-source');
    sourceFiles = collectFilesFromDirectory(sourcePath, { maxFiles, maxFileBytes });
  } else {
    throw new GitHubUploadError('invalid-source');
  }

  if (!sourceFiles.some((file) => file.path === 'index.html')) throw new GitHubUploadError('invalid-source');

  const files: GitHubUploadFile[] = sourceFiles.map((file) => ({
    path: file.path,
    bytes: file.bytes,
    size: file.bytes.length,
  }));
  if (!files.some((file) => file.path === GITHUB_README_PATH)) {
    const readme = Buffer.from(buildReadmeMarkdown(options.appName ?? '', options.appId ?? ''), 'utf8');
    files.push({ path: GITHUB_README_PATH, bytes: readme, size: readme.length });
  }
  if (options.includePagesWorkflow === true) {
    const workflow = Buffer.from(GITHUB_PAGES_WORKFLOW_YAML, 'utf8');
    files.push({ path: GITHUB_PAGES_WORKFLOW_PATH, bytes: workflow, size: workflow.length });
  }
  if (files.length > maxFiles + 2) throw new GitHubUploadError('source-too-large');
  let total = 0;
  for (const file of files) {
    if (file.size > maxFileBytes) throw new GitHubUploadError('source-too-large');
    total += file.size;
    if (total > maxTotalBytes) throw new GitHubUploadError('source-too-large');
  }
  const weight = (p: string): number =>
    p === 'index.html' ? 0 : p === GITHUB_PAGES_WORKFLOW_PATH ? 3 : p === GITHUB_README_PATH ? 2 : 1;
  files.sort((a, b) => weight(a.path) - weight(b.path) || a.path.localeCompare(b.path));
  return files;
}

/* ───────────────────────────── fetch helpers ───────────────────────────── */

export interface GitHubFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers?: { get?(name: string): string | null } | Record<string, string>;
  json(): Promise<unknown>;
  text?(): Promise<string>;
}

export type GitHubFetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<GitHubFetchResponse>;

export type GitHubExternalOpener = (url: string) => Promise<unknown> | unknown;

function headerValue(res: GitHubFetchResponse, name: string): string | null {
  const headers = res.headers as unknown;
  if (!headers) return null;
  if (typeof headers === 'object' && typeof (headers as { get?: unknown }).get === 'function') {
    const value = (headers as { get(n: string): string | null }).get(name);
    return typeof value === 'string' ? value : null;
  }
  if (typeof headers === 'object') {
    const record = headers as Record<string, unknown>;
    const direct = record[name] ?? record[name.toLowerCase()];
    return typeof direct === 'string' ? direct : null;
  }
  return null;
}

function jsonHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'User-Agent': GITHUB_USER_AGENT,
    ...extra,
  };
}

function apiHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': GITHUB_USER_AGENT,
  };
}

function headerText(res: GitHubFetchResponse): string {
  try {
    const value = headerValue(res, 'x-ratelimit-remaining');
    if (value === '0') return ' rate_limit';
    const retry = headerValue(res, 'retry-after');
    if (retry) return ` retry_after=${retry}`;
  } catch {
    // header read is best effort only
  }
  return '';
}

function apiErrorCodeForStatus(res: GitHubFetchResponse): string {
  const status = res.status;
  if (status === 401) return 'unauthorized';
  if (status === 403) return headerValue(res, 'x-ratelimit-remaining') === '0' ? 'rate-limit' : 'forbidden';
  if (status === 429) return 'rate-limit';
  if (status === 404) return 'not-found';
  if (status === 409 || status === 422) return 'conflict';
  if (status >= 500) return 'network';
  return 'unknown';
}

function encodePathSegments(pathValue: string): string {
  return pathValue.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function encodeBranchPath(branch: string): string {
  return branch.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function isValidClientId(raw: unknown): boolean {
  return typeof raw === 'string' && /^[A-Za-z0-9._-]{6,100}$/.test(raw.trim());
}

function parseScopeList(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9:_-]{1,40}$/.test(s))
    .slice(0, 10);
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), min), max);
}

/* ───────────────────────────── service ───────────────────────────── */

interface InternalFlow {
  flowId: string;
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  expiresAt: number;
  intervalSec: number;
  pollCount: number;
  slowDownCount: number;
  networkFailures: number;
  timer: unknown;
}

export interface GitHubUploadServiceOptions {
  clientId?: string;
  safeStorage?: SafeStorageLike | null;
  tokenFilePath?: string | null;
  fetchImpl?: GitHubFetchLike;
  openExternal?: GitHubExternalOpener;
  isAllowedSourcePath?: (candidate: string) => boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  sendState?: (snapshot: GitHubUploadSnapshot) => void;
  logger?: (line: string) => void;
  createBranchSuffix?: () => string;
}

export interface GitHubUploadService {
  getState(): GitHubUploadSnapshot;
  startDeviceFlow(): Promise<GitHubUploadSnapshot>;
  cancelDeviceFlow(): GitHubUploadSnapshot;
  openVerification(): Promise<GitHubOpenVerificationResponse>;
  upload(rawRequest: unknown): Promise<GitHubUploadResponse>;
  logout(): GitHubUploadSnapshot;
  dispose(): void;
}

export function createGitHubUploadService(options: GitHubUploadServiceOptions = {}): GitHubUploadService {
  const now = options.now ?? (() => Date.now());
  const setTimer =
    options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms) as unknown);
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const logger = options.logger ?? (() => undefined);
  const vault = createTokenVault({ safeStorage: options.safeStorage, filePath: options.tokenFilePath });
  const createBranchSuffix =
    options.createBranchSuffix ??
    (() => {
      const d = new Date(now());
      const pad = (n: number) => String(n).padStart(2, '0');
      const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
      return `${stamp}-${crypto.randomBytes(2).toString('hex')}`;
    });

  const getFetch = (): GitHubFetchLike | null => {
    if (options.fetchImpl) return options.fetchImpl;
    const candidate = (globalThis as { fetch?: GitHubFetchLike }).fetch;
    return typeof candidate === 'function' ? candidate : null;
  };

  const logSafe = (line: string, extraSecrets: Array<string | null | undefined> = []): void => {
    try {
      logger(redactGitHubSecrets(line, extraSecrets));
    } catch {
      // logging must never break the flow
    }
  };

  let account: StoredGitHubAccount | null = vault.load();
  let phase: GitHubUploadPhase = account ? 'authenticated' : 'idle';
  let flow: InternalFlow | null = null;
  let flowEpoch = 0;
  let progress: GitHubUploadProgress | null = null;
  let result: GitHubUploadResultInfo | null = null;
  let error: GitHubUploadErrorInfo | null = null;
  let updatedAt = now();
  let disposed = false;
  let uploadInFlight = false;

  const snapshotNow = (): GitHubUploadSnapshot => ({
    phase,
    authenticated: Boolean(account && account.token),
    login: account && account.login ? account.login : null,
    storageMode: vault.mode(),
    flow: flow
      ? {
          userCode: flow.userCode,
          verificationUri: GITHUB_VERIFICATION_URI,
          expiresIn: flow.expiresIn,
          expiresAt: flow.expiresAt,
          interval: flow.intervalSec,
        }
      : null,
    upload: progress ? { ...progress } : null,
    result: result ? { ...result } : null,
    error: error ? { ...error } : null,
    updatedAt,
  });

  const emit = (): void => {
    updatedAt = now();
    if (typeof options.sendState === 'function') {
      try {
        options.sendState(snapshotNow());
      } catch {
        // window may be gone
      }
    }
  };

  const setError = (code: string): void => {
    error = { code, message: githubUploadErrorMessage(code) };
  };

  const clearFlowTimer = (target: InternalFlow | null): void => {
    if (target && target.timer !== null) {
      try {
        clearTimer(target.timer);
      } catch {
        // ignore
      }
      target.timer = null;
    }
  };

  const stopFlow = (): void => {
    clearFlowTimer(flow);
    flow = null;
    flowEpoch += 1;
  };

  const failFromFlow = (current: InternalFlow, epoch: number, code: string): void => {
    if (epoch !== flowEpoch || flow !== current) return;
    clearFlowTimer(current);
    flow = null;
    flowEpoch += 1;
    progress = null;
    result = null;
    setError(code);
    phase = 'error';
    emit();
    logSafe(`[Codock] github device flow failed: ${code}`);
  };

  const schedulePoll = (current: InternalFlow, delayMs: number): void => {
    if (disposed || flow !== current) return;
    clearFlowTimer(current);
    const remaining = current.expiresAt - now();
    const wait = Math.max(0, Math.min(delayMs, remaining > 0 ? remaining : 0));
    const epoch = flowEpoch;
    current.timer = setTimer(() => {
      current.timer = null;
      void runPoll(current, epoch);
    }, wait);
  };

  const handlePollTransient = (current: InternalFlow, epoch: number): void => {
    current.networkFailures += 1;
    if (current.networkFailures >= GITHUB_MAX_POLL_NETWORK_FAILURES) {
      failFromFlow(current, epoch, 'network');
      return;
    }
    if (now() >= current.expiresAt) {
      failFromFlow(current, epoch, 'expired_token');
      return;
    }
    schedulePoll(current, current.intervalSec * 1000);
  };

  const completeAuthentication = async (
    current: InternalFlow,
    epoch: number,
    accessToken: string,
    data: Record<string, unknown>,
  ): Promise<void> => {
    if (epoch !== flowEpoch || flow !== current) return;
    clearFlowTimer(current);
    flow = null;
    flowEpoch += 1;
    const scopes = parseScopeList(data.scope);
    const nextAccount: StoredGitHubAccount = { token: accessToken, login: null, scopes };
    let login: string | null = null;
    const fetchImpl = getFetch();
    if (fetchImpl) {
      try {
        const userRes = await fetchImpl(`${GITHUB_API_BASE}/user`, { method: 'GET', headers: apiHeaders(accessToken) });
        if (disposed) return;
        if (userRes.status === 401) {
          vault.clear();
          account = null;
          progress = null;
          result = null;
          setError('unauthorized');
          phase = 'error';
          emit();
          logSafe('[Codock] github profile fetch unauthorized', [accessToken]);
          return;
        }
        if (userRes.ok) {
          try {
            const userJson = (await userRes.json()) as Record<string, unknown> | null;
            if (userJson && typeof userJson === 'object') login = sanitizeGitHubLogin(userJson.login);
          } catch {
            login = null;
          }
        }
      } catch {
        login = null; // profile is best-effort; upload resolves login lazily
      }
    }
    if (disposed) return;
    nextAccount.login = login;
    account = nextAccount;
    vault.save(nextAccount);
    progress = null;
    result = null;
    error = null;
    phase = 'authenticated';
    emit();
    logSafe('[Codock] github device flow authenticated', [accessToken, current.deviceCode]);
  };

  const runPoll = async (current: InternalFlow, epoch: number): Promise<void> => {
    if (disposed || epoch !== flowEpoch || flow !== current) return;
    if (phase === 'awaiting_code') {
      phase = 'polling';
      emit();
    }
    if (now() >= current.expiresAt) {
      failFromFlow(current, epoch, 'expired_token');
      return;
    }
    const clientId = typeof options.clientId === 'string' ? options.clientId.trim() : '';
    if (!isValidClientId(clientId)) {
      failFromFlow(current, epoch, 'config');
      return;
    }
    const fetchImpl = getFetch();
    if (!fetchImpl) {
      failFromFlow(current, epoch, 'network');
      return;
    }
    current.pollCount += 1;
    let res: GitHubFetchResponse | null = null;
    try {
      res = await fetchImpl(GITHUB_ACCESS_TOKEN_URL, {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({
          client_id: clientId,
          device_code: current.deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      });
    } catch {
      res = null;
    }
    if (disposed || epoch !== flowEpoch || flow !== current) return;
    if (!res) {
      handlePollTransient(current, epoch);
      return;
    }
    let data: Record<string, unknown> | null = null;
    try {
      const parsed = await res.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = null;
    }
    if (disposed || epoch !== flowEpoch || flow !== current) return;
    if (res.status === 429 || res.status >= 500) {
      handlePollTransient(current, epoch);
      return;
    }
    if (!res.ok && (data === null || typeof data.error !== 'string')) {
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        failFromFlow(current, epoch, res.status === 401 || res.status === 403 ? 'config' : 'invalid-response');
      } else {
        handlePollTransient(current, epoch);
      }
      return;
    }
    if (!data) {
      failFromFlow(current, epoch, 'network');
      return;
    }
    const accessToken = typeof data.access_token === 'string' ? data.access_token.trim() : '';
    if (accessToken) {
      if (accessToken.length > 512 || /\s/.test(accessToken)) {
        failFromFlow(current, epoch, 'invalid-response');
        return;
      }
      await completeAuthentication(current, epoch, accessToken, data);
      return;
    }
    const oauthError = typeof data.error === 'string' ? data.error : '';
    switch (oauthError) {
      case 'authorization_pending':
        current.networkFailures = 0;
        schedulePoll(current, current.intervalSec * 1000);
        return;
      case 'slow_down':
        current.networkFailures = 0;
        current.slowDownCount += 1;
        current.intervalSec = Math.min(
          current.intervalSec + 5,
          GITHUB_UPLOAD_LIMITS.maxPollIntervalSeconds,
        );
        emit();
        logSafe(`[Codock] github device flow slow_down → interval ${current.intervalSec}s`);
        schedulePoll(current, current.intervalSec * 1000);
        return;
      case 'expired_token':
        failFromFlow(current, epoch, 'expired_token');
        return;
      case 'access_denied':
        failFromFlow(current, epoch, 'access_denied');
        return;
      case 'device_flow_disabled':
      case 'unsupported_grant_type':
      case 'incorrect_client_credentials':
      case 'incorrect_device_code':
      case 'invalid_client_id':
        failFromFlow(current, epoch, 'config');
        return;
      case '':
        handlePollTransient(current, epoch);
        return;
      default:
        failFromFlow(current, epoch, 'invalid-response');
    }
  };

  const invalidateAccount = (): void => {
    try {
      vault.clear();
    } catch {
      // ignore
    }
    account = null;
  };

  const startDeviceFlow = async (): Promise<GitHubUploadSnapshot> => {
    if (disposed) return snapshotNow();
    if (uploadInFlight || phase === 'uploading') return snapshotNow();
    stopFlow();
    progress = null;
    result = null;
    error = null;
    const clientId = typeof options.clientId === 'string' ? options.clientId.trim() : '';
    phase = 'awaiting_code';
    emit();
    if (!isValidClientId(clientId)) {
      stopFlow();
      setError('config');
      phase = 'error';
      emit();
      return snapshotNow();
    }
    const fetchImpl = getFetch();
    if (!fetchImpl) {
      stopFlow();
      setError('network');
      phase = 'error';
      emit();
      return snapshotNow();
    }
    let res: GitHubFetchResponse | null = null;
    try {
      res = await fetchImpl(GITHUB_DEVICE_CODE_URL, {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({ client_id: clientId, scope: GITHUB_OAUTH_SCOPE }),
      });
    } catch {
      res = null;
    }
    if (disposed) return snapshotNow();
    if (!res) {
      stopFlow();
      setError('network');
      phase = 'error';
      emit();
      return snapshotNow();
    }
    let data: Record<string, unknown> | null = null;
    try {
      const parsed = await res.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      data = null;
    }
    if (disposed) return snapshotNow();
    if (!res.ok && !data) {
      stopFlow();
      setError(res.status === 429 || res.status >= 500 ? 'network' : 'config');
      phase = 'error';
      emit();
      return snapshotNow();
    }
    if (!data) {
      stopFlow();
      setError('network');
      phase = 'error';
      emit();
      return snapshotNow();
    }
    if (typeof data.error === 'string' && data.error) {
      stopFlow();
      const code =
        data.error === 'device_flow_disabled' || data.error === 'unauthorized' || data.error === 'invalid_client_id'
          ? 'config'
          : 'invalid-response';
      setError(code);
      phase = 'error';
      emit();
      return snapshotNow();
    }
    const deviceCode = typeof data.device_code === 'string' ? data.device_code.trim() : '';
    const userCode = sanitizeUserCode(data.user_code);
    const rawVerificationUri =
      typeof data.verification_uri === 'string'
        ? data.verification_uri
        : typeof data.verification_url === 'string'
          ? data.verification_url
          : '';
    if (
      !deviceCode ||
      deviceCode.length > 512 ||
      !userCode ||
      !isAllowedGitHubVerificationUri(rawVerificationUri)
    ) {
      stopFlow();
      setError('invalid-response');
      phase = 'error';
      emit();
      return snapshotNow();
    }
    const expiresIn = clampInt(data.expires_in, GITHUB_UPLOAD_LIMITS.minFlowSeconds, GITHUB_UPLOAD_LIMITS.maxFlowSeconds, 900);
    const intervalSec = clampInt(
      data.interval,
      GITHUB_UPLOAD_LIMITS.minPollIntervalSeconds,
      GITHUB_UPLOAD_LIMITS.maxPollIntervalSeconds,
      GITHUB_UPLOAD_LIMITS.defaultPollIntervalSeconds,
    );
    const created: InternalFlow = {
      flowId: `ghf-${crypto.randomBytes(8).toString('hex')}`,
      deviceCode,
      userCode,
      verificationUri: GITHUB_VERIFICATION_URI,
      expiresIn,
      expiresAt: now() + expiresIn * 1000,
      intervalSec,
      pollCount: 0,
      slowDownCount: 0,
      networkFailures: 0,
      timer: null,
    };
    flowEpoch += 1;
    flow = created;
    phase = 'awaiting_code';
    emit();
    // Open the verified GitHub device page in the OS browser (best effort; the modal also has a button).
    if (typeof options.openExternal === 'function') {
      try {
        void Promise.resolve(options.openExternal(GITHUB_VERIFICATION_URI)).catch(() => undefined);
      } catch {
        // ignore open failures — user can click 「GitHub 열기」
      }
    }
    schedulePoll(created, created.intervalSec * 1000);
    logSafe('[Codock] github device flow started', [deviceCode]);
    return snapshotNow();
  };

  const cancelDeviceFlow = (): GitHubUploadSnapshot => {
    if (disposed) return snapshotNow();
    if (!flow) return snapshotNow();
    stopFlow();
    progress = null;
    result = null;
    error = null;
    phase = 'cancelled';
    emit();
    return snapshotNow();
  };

  const openVerification = async (): Promise<GitHubOpenVerificationResponse> => {
    if (disposed) return { ok: false, code: 'unknown' };
    const target = flow ? flow.verificationUri : GITHUB_VERIFICATION_URI;
    if (!isAllowedGitHubVerificationUri(target)) {
      logSafe('[Codock] refused to open non-whitelisted verification URI');
      return { ok: false, code: 'config' };
    }
    if (typeof options.openExternal !== 'function') return { ok: false, code: 'open-failed' };
    try {
      await options.openExternal(target);
      return { ok: true };
    } catch {
      return { ok: false, code: 'open-failed' };
    }
  };

  const logout = (): GitHubUploadSnapshot => {
    stopFlow();
    invalidateAccount();
    progress = null;
    result = null;
    error = null;
    phase = 'idle';
    if (!disposed) emit();
    return snapshotNow();
  };

  const dispose = (): void => {
    disposed = true;
    stopFlow();
    account = null; // memory token cleared on quit (OS-keychain file is kept for next launch)
    uploadInFlight = false;
    progress = null;
    phase = 'idle';
  };

  const uploadFailure = (code: string, mutateState = false): GitHubUploadResponse => {
    if (mutateState) {
      result = null;
      setError(code);
      phase = 'error';
      emit();
    }
    return { ok: false, code, message: githubUploadErrorMessage(code) };
  };

  const upload = async (rawRequest: unknown): Promise<GitHubUploadResponse> => {
    if (disposed) return uploadFailure('unknown');
    if (uploadInFlight || phase === 'uploading') return uploadFailure('busy');
    if (!rawRequest || typeof rawRequest !== 'object' || Array.isArray(rawRequest)) {
      return uploadFailure('invalid-request', true);
    }
    const req = rawRequest as Record<string, unknown>;
    const keys = Object.keys(req);
    if (Object.prototype.hasOwnProperty.call(req, 'force')) {
      logSafe('[Codock] github upload rejected: force is forbidden');
      return uploadFailure('force-not-allowed', true);
    }
    if (keys.some((key) => !ALLOWED_UPLOAD_REQUEST_KEYS.has(key))) {
      return uploadFailure('invalid-request', true);
    }
    if (flow) return uploadFailure('busy');
    if (!account || !account.token) return uploadFailure('not-authenticated', true);
    const repoValidation = validateRepoName(req.repoName);
    if (!repoValidation.ok) return uploadFailure('invalid-repo-name', true);
    const repoName = repoValidation.name;
    const sourceKind: GitHubUploadSourceKind | null = req.sourceKind === 'bdm' || req.sourceKind === 'dir' ? req.sourceKind : null;
    if (!sourceKind) return uploadFailure('invalid-request', true);
    const sourcePathRaw = typeof req.sourcePath === 'string' ? req.sourcePath.trim() : '';
    if (
      !sourcePathRaw ||
      sourcePathRaw.length > 4096 ||
      /[\u0000-\u001F\u007F]/.test(sourcePathRaw) ||
      !path.isAbsolute(sourcePathRaw)
    ) {
      return uploadFailure('invalid-source', true);
    }
    if (typeof options.isAllowedSourcePath === 'function' && !options.isAllowedSourcePath(sourcePathRaw)) {
      return uploadFailure('invalid-source', true);
    }
    if (req.appName !== undefined && typeof req.appName !== 'string') return uploadFailure('invalid-request', true);
    if (req.appId !== undefined && typeof req.appId !== 'string') return uploadFailure('invalid-request', true);
    if (req.description !== undefined && typeof req.description !== 'string') return uploadFailure('invalid-request', true);
    if (req.includePagesWorkflow !== undefined && typeof req.includePagesWorkflow !== 'boolean') {
      return uploadFailure('invalid-request', true);
    }
    const appName = sanitizeDisplayText(req.appName, 80) || 'Codock 앱';
    const appId = normalizeAppId(req.appId, appName);
    const description = sanitizeDisplayText(req.description, 200) || `Codock에서 만든 앱: ${appName}`;
    const includePagesWorkflow = req.includePagesWorkflow === true;
    const token = account.token;

    uploadInFlight = true;
    progress = { repoName, total: 0, done: 0 };
    result = null;
    error = null;
    phase = 'uploading';
    emit();
    const fetchImpl = getFetch();
    const fail = (code: string, invalidate = false): GitHubUploadResponse => {
      if (invalidate) invalidateAccount();
      result = null;
      setError(code);
      phase = 'error';
      emit();
      logSafe(`[Codock] github upload failed: ${code}`, [token]);
      return { ok: false, code, message: githubUploadErrorMessage(code) };
    };
    const apiCall = async (
      method: 'GET' | 'POST' | 'PUT',
      url: string,
      body?: Record<string, unknown>,
    ): Promise<GitHubFetchResponse> => {
      if (!fetchImpl) throw new GitHubUploadError('network');
      let res: GitHubFetchResponse;
      try {
        res = await fetchImpl(url, {
          method,
          headers: {
            ...apiHeaders(token),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      } catch (err) {
        if (err instanceof GitHubUploadError) throw err;
        throw new GitHubUploadError('network');
      }
      return res;
    };
    const ensureOk = (res: GitHubFetchResponse): void => {
      if (res.ok) return;
      if (res.status === 401) {
        invalidateAccount();
        throw new GitHubUploadError('unauthorized');
      }
      throw new GitHubUploadError(apiErrorCodeForStatus(res));
    };

    try {
      // 1. Build + validate the file list BEFORE any GitHub write request.
      const files = buildUploadFileList({
        sourceKind,
        sourcePath: sourcePathRaw,
        appName,
        appId,
        includePagesWorkflow,
      });
      progress = { repoName, total: files.length, done: 0 };
      emit();

      if (!fetchImpl) return fail('network');

      // 2. Resolve the authenticated login (GET /user when the stored account has none).
      let login = account.login;
      if (!login) {
        const userRes = await apiCall('GET', `${GITHUB_API_BASE}/user`);
        if (userRes.status === 401) {
          invalidateAccount();
          throw new GitHubUploadError('unauthorized');
        }
        ensureOk(userRes);
        let userJson: Record<string, unknown> | null = null;
        try {
          const parsed = await userRes.json();
          if (parsed && typeof parsed === 'object') userJson = parsed as Record<string, unknown>;
        } catch {
          userJson = null;
        }
        const foundLogin = sanitizeGitHubLogin(userJson?.login);
        if (!foundLogin) throw new GitHubUploadError('invalid-response');
        login = foundLogin;
        account = { ...account, login };
        vault.save(account);
      }
      if (disposed) throw new GitHubUploadError('cancelled');

      const owner = login;
      const repoApi = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`;
      const progressStep = (index: number, filePath: string): void => {
        progress = { repoName, total: files.length, done: index + 1, currentPath: filePath };
        emit();
      };
      const readJsonObject = async (res: GitHubFetchResponse): Promise<Record<string, unknown> | null> => {
        try {
          const parsed = await res.json();
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
        } catch {
          // ignore malformed body
        }
        return null;
      };
      const putContents = async (
        targetOwner: string,
        branch: string | null,
        file: GitHubUploadFile,
        commitMessage: string,
      ): Promise<void> => {
        const base = `${GITHUB_API_BASE}/repos/${encodeURIComponent(targetOwner)}/${encodeURIComponent(repoName)}/contents/${encodePathSegments(file.path)}`;
        const body: Record<string, unknown> = {
          message: commitMessage,
          content: file.bytes.toString('base64'),
        };
        if (branch) {
          // Existing repo upload: update the branch file if it already exists there.
          const head = await apiCall('GET', `${base}?ref=${encodeURIComponent(branch)}`);
          if (head.status === 200) {
            const headJson = await readJsonObject(head);
            const sha = typeof headJson?.sha === 'string' && /^[0-9a-f]{40}$/i.test(headJson.sha) ? headJson.sha : null;
            if (!sha) throw new GitHubUploadError('invalid-response');
            body.sha = sha;
          } else if (head.status !== 404) {
            ensureOk(head);
          }
          body.branch = branch;
        }
        const put = await apiCall('PUT', base, body);
        ensureOk(put);
      };

      // 3. Probe repository existence.
      const probe = await apiCall('GET', repoApi);
      if (probe.status === 401) {
        invalidateAccount();
        throw new GitHubUploadError('unauthorized');
      }
      let repoMode: 'new-repo' | 'branch-pr';
      let ownerForUpload = owner;
      let repoUrl = `https://github.com/${owner}/${repoName}`;
      let branch = 'main';
      let prUrl: string | undefined;
      let pagesUrl: string | undefined;

      if (probe.status === 404) {
        // New empty repository → initial commit on its default branch (never force, never overwrites).
        repoMode = 'new-repo';
        const createRes = await apiCall('POST', `${GITHUB_API_BASE}/user/repos`, {
          name: repoName,
          description,
          private: false,
          auto_init: false,
          has_issues: true,
          has_wiki: false,
        });
        ensureOk(createRes);
        const created = await readJsonObject(createRes);
        const createdOwner = sanitizeGitHubLogin((created?.owner as Record<string, unknown> | undefined)?.login) ?? owner;
        ownerForUpload = createdOwner;
        repoUrl = sanitizeRepoUrl(created?.html_url) ?? `https://github.com/${createdOwner}/${repoName}`;
        branch = sanitizeBranchName(created?.default_branch) ?? 'main';
        for (let i = 0; i < files.length; i += 1) {
          if (disposed) throw new GitHubUploadError('cancelled');
          await putContents(ownerForUpload, null, files[i], `Codock 업로드: ${appName} (${files[i].path})`);
          progressStep(i, files[i].path);
        }
        if (includePagesWorkflow) {
          pagesUrl = sanitizePagesUrl(`https://${ownerForUpload.toLowerCase()}.github.io/${repoName}/`) ?? undefined;
        }
      } else if (probe.ok) {
        // Existing repository → NEVER write on its default branch directly: new branch + Pull Request.
        repoMode = 'branch-pr';
        const repoJson = await readJsonObject(probe);
        const perms = repoJson?.permissions as Record<string, unknown> | undefined;
        if (perms && perms.push === false) throw new GitHubUploadError('forbidden');
        ownerForUpload = sanitizeGitHubLogin((repoJson?.owner as Record<string, unknown> | undefined)?.login) ?? owner;
        repoUrl = sanitizeRepoUrl(repoJson?.html_url) ?? `https://github.com/${ownerForUpload}/${repoName}`;
        const defaultBranch = sanitizeBranchName(repoJson?.default_branch) ?? 'main';
        const branchName = sanitizeBranchName(`codock-upload/${appId}-${createBranchSuffix()}`);
        if (!branchName) throw new GitHubUploadError('invalid-request');
        const repoApiForUpload = `${GITHUB_API_BASE}/repos/${encodeURIComponent(ownerForUpload)}/${encodeURIComponent(repoName)}`;
        const refRes = await apiCall('GET', `${repoApiForUpload}/git/ref/heads/${encodeBranchPath(defaultBranch)}`);
        if (refRes.ok) {
          const refJson = await readJsonObject(refRes);
          const baseSha =
            typeof (refJson?.object as Record<string, unknown> | undefined)?.sha === 'string' &&
            /^[0-9a-f]{40}$/i.test(String((refJson?.object as Record<string, unknown>).sha))
              ? String((refJson?.object as Record<string, unknown>).sha)
              : null;
          if (!baseSha) throw new GitHubUploadError('invalid-response');
          const makeRef = await apiCall('POST', `${repoApiForUpload}/git/refs`, {
            ref: `refs/heads/${branchName}`,
            sha: baseSha,
          });
          ensureOk(makeRef);
          branch = branchName;
          for (let i = 0; i < files.length; i += 1) {
            if (disposed) throw new GitHubUploadError('cancelled');
            await putContents(ownerForUpload, branch, files[i], `Codock 업로드: ${appName} (${files[i].path})`);
            progressStep(i, files[i].path);
          }
          const prRes = await apiCall('POST', `${repoApiForUpload}/pulls`, {
            title: `Codock 업로드: ${appName}`,
            head: branch,
            base: defaultBranch,
            body: [
              `Codock Studio에서 「${appName}」 앱을 업로드했습니다.`,
              '',
              `- 파일 ${files.length}개 (정적 웹 앱 + README.md${includePagesWorkflow ? ' + GitHub Pages 워크플로' : ''})`,
              `- 브랜치: \`${branch}\` → \`${defaultBranch}\``,
              '',
              '검토 후 Merge하면 저장소에 반영됩니다.',
            ].join('\n'),
          });
          ensureOk(prRes);
          const prJson = await readJsonObject(prRes);
          prUrl = sanitizePrUrl(prJson?.html_url) ?? undefined;
          if (includePagesWorkflow) {
            pagesUrl = sanitizePagesUrl(`https://${ownerForUpload.toLowerCase()}.github.io/${repoName}/`) ?? undefined;
          }
        } else if (refRes.status === 409) {
          // Existing repository with no commits yet → safe initial commit on its default branch.
          branch = defaultBranch;
          for (let i = 0; i < files.length; i += 1) {
            if (disposed) throw new GitHubUploadError('cancelled');
            await putContents(ownerForUpload, null, files[i], `Codock 업로드: ${appName} (${files[i].path})`);
            progressStep(i, files[i].path);
          }
          if (includePagesWorkflow) {
            pagesUrl = sanitizePagesUrl(`https://${ownerForUpload.toLowerCase()}.github.io/${repoName}/`) ?? undefined;
          }
          repoMode = 'new-repo';
        } else {
          ensureOk(refRes);
        }
      } else {
        ensureOk(probe);
        throw new GitHubUploadError('unknown');
      }

      const finalResult: GitHubUploadResultInfo = {
        ok: true,
        mode: repoMode,
        repoUrl,
        branch,
        files: files.length,
        includePagesWorkflow,
        ...(prUrl ? { prUrl } : {}),
        ...(pagesUrl ? { pagesUrl } : {}),
      };
      result = finalResult;
      progress = { repoName, total: files.length, done: files.length };
      error = null;
      phase = 'done';
      emit();
      logSafe(`[Codock] github upload done: mode=${repoMode} files=${files.length}`, [token]);
      return { ok: true, result: finalResult };
    } catch (err) {
      const code = err instanceof GitHubUploadError ? err.code : 'unknown';
      if (code === 'cancelled') {
        return fail('cancelled');
      }
      return fail(code);
    } finally {
      uploadInFlight = false;
    }
  };

  return {
    getState: () => snapshotNow(),
    startDeviceFlow,
    cancelDeviceFlow,
    openVerification,
    upload,
    logout,
    dispose,
  };
}

/* ───────────────────────────── IPC registration ───────────────────────────── */

export function registerGitHubUploadIpc(params: {
  ipcMain: {
    handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void;
  };
  service: GitHubUploadService;
  authorize: (event: unknown, channel: string) => void;
}): void {
  const { ipcMain, service, authorize } = params;
  const channels = GITHUB_UPLOAD_IPC_CHANNELS;

  // Every handler authorizes the sender FIRST (mainWindow webContents + main frame + app URL)
  // before reading any argument.
  ipcMain.handle(channels.getState, async (event) => {
    authorize(event, channels.getState);
    return service.getState();
  });
  ipcMain.handle(channels.startDeviceFlow, async (event) => {
    authorize(event, channels.startDeviceFlow);
    return service.startDeviceFlow();
  });
  ipcMain.handle(channels.cancelDeviceFlow, async (event) => {
    authorize(event, channels.cancelDeviceFlow);
    return service.cancelDeviceFlow();
  });
  ipcMain.handle(channels.openVerification, async (event) => {
    authorize(event, channels.openVerification);
    return service.openVerification();
  });
  ipcMain.handle(channels.upload, async (event, request: unknown) => {
    authorize(event, channels.upload);
    return service.upload(request);
  });
  ipcMain.handle(channels.logout, async (event) => {
    authorize(event, channels.logout);
    return service.logout();
  });
}
