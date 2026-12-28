import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import zlib from 'zlib';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import JSZip from 'jszip';
import { buildWebBundleFiles } from './irTranspiler';
import { extractMainOnlyProject } from '../../sdk/surfaces';
import { injectCspMetaSafe } from '../securityGuards';
import { escapeHtml } from '../../sdk/ir-core';
import { inlineAssetDataUris } from '../../sdk/asset-utils';
import { injectWebTitlebar } from '../../sdk/titlebar-spec';
import { checkEmptyProject } from '../../sdk/bdm-manifest';
import { canExportTarget } from '../../sdk/conversion-rules';
import { analyzeDualRuntimeCompliance } from '../../sdk/dual-runtime-guard';
import type { ExportCommonOptions, ExporterProjectInput, ExporterResult } from './webBdmExporter';
import {
  assertWithinBundleSizeLimit,
  checkExportAbort,
  classifyExportFsError,
  isStrictChildPath,
  resolveCollisionSafePath,
  sanitizeExportFilename,
  writeBufferAtomic,
} from './exportSafety';

export type ElectronTargetPlatform = 'win32-x64' | 'darwin-arm64' | 'linux-x64';
export const ALLOWED_ELECTRON_PLATFORMS: readonly ElectronTargetPlatform[] = [
  'win32-x64',
  'darwin-arm64',
  'linux-x64',
];
const ELECTRON_PLATFORM_ALIASES: Readonly<Record<string, ElectronTargetPlatform>> = {
  'win32-x64': 'win32-x64',
  win: 'win32-x64',
  'darwin-arm64': 'darwin-arm64',
  mac: 'darwin-arm64',
  'linux-x64': 'linux-x64',
  linux: 'linux-x64',
};

export function normalizeElectronPlatform(value: unknown): ElectronTargetPlatform | null {
  if (typeof value !== 'string') return null;
  return ELECTRON_PLATFORM_ALIASES[value] ?? null;
}

export function isAllowedElectronPlatform(value: unknown): value is ElectronTargetPlatform {
  return typeof value === 'string' && (ALLOWED_ELECTRON_PLATFORMS as readonly string[]).includes(value);
}

const DEFAULT_ELECTRON_VERSION = '35.2.0';
export const DEFAULT_RUNTIME_STALL_TIMEOUT_MS = 30_000;
export const DEFAULT_RUNTIME_OVERALL_TIMEOUT_MS = 10 * 60_000;
export const DEFAULT_RUNTIME_MAX_RETRIES = 3;
export const DEFAULT_RUNTIME_RETRY_BASE_DELAY_MS = 500;
export const DEFAULT_FS_RETRY_ATTEMPTS = 5;
export const DEFAULT_FS_RETRY_DELAY_MS = 150;

const RETRYABLE_FS_ERROR_CODES: ReadonlySet<string> = new Set([
  'EBUSY',
  'EPERM',
  'ENOTEMPTY',
  'EACCES',
]);

export interface ElectronRuntimeValidationResult {
  valid: boolean;
  reason?: string;
}

export interface ElectronRuntimeDownloadOptions {
  /** Optional custom fetch implementation (defaults to Electron net.fetch when available, else global fetch). */
  fetchFn?: typeof fetch;
  /** Stall/inactivity timeout in ms (covers headers + resets on every body chunk). Default: 30_000. */
  stallTimeoutMs?: number;
  /** Overall ceiling timeout in ms covering download retries + extraction. Default: 600_000. */
  overallTimeoutMs?: number;
  /** Retry count after initial failure for transient errors (network, 5xx, 429, timeout, partial). Default: 3. */
  maxRetries?: number;
  /** Base delay in ms for exponential backoff between retries. Default: 500. */
  retryBaseDelayMs?: number;
  /** Retry attempts for Windows EBUSY/EPERM/ENOTEMPTY fs operations. Default: 5. */
  fsRetryAttempts?: number;
  /** Delay in ms between fs retries. Default: 150. */
  fsRetryDelayMs?: number;
  /** Optional pinned SHA-256 hex digest for the downloaded Electron runtime archive. */
  expectedSha256?: string;
  /** Explicit opt-out for SHA-256 verification (tests / custom mirrors only). */
  skipChecksumVerification?: boolean;
  /** Optional custom fetch used specifically for SHASUMS256.txt integrity lookup. */
  shasumsFetchFn?: typeof fetch;
  /** Optional ZIP extraction caps (primarily for testing / custom limits). */
  maxZipEntries?: number;
  maxZipEntryBytes?: number;
  maxZipTotalBytes?: number;
}

export interface ElectronExportOptions extends ExportCommonOptions {
  runtimeDownload?: ElectronRuntimeDownloadOptions;
}

export interface FsRetryOptions {
  attempts?: number;
  delayMs?: number;
  signal?: AbortSignal;
  retryableCodes?: ReadonlySet<string>;
}

interface DownloadError extends Error {
  code?: string;
  retryable?: boolean;
}

function createDownloadError(
  message: string,
  options?: { code?: string; retryable?: boolean; cause?: unknown }
): DownloadError {
  const err = new Error(message) as DownloadError;
  err.code = options?.code ?? 'RUNTIME_DOWNLOAD_FAILED';
  err.retryable = options?.retryable ?? false;
  if (options?.cause !== undefined) {
    (err as Error & { cause?: unknown }).cause = options.cause;
  }
  return err;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  const safeMs = typeof ms === 'number' && Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (safeMs <= 0) {
    checkExportAbort(signal);
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      try {
        checkExportAbort(signal);
      } catch (err) {
        reject(err);
      }
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      try {
        checkExportAbort(signal);
      } catch (err) {
        reject(err);
      }
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, safeMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function retryFsOperation<T>(
  operation: () => Promise<T>,
  opts?: FsRetryOptions
): Promise<T> {
  const rawAttempts = opts?.attempts;
  const maxAttempts =
    typeof rawAttempts === 'number' && Number.isFinite(rawAttempts)
      ? Math.max(1, Math.floor(rawAttempts))
      : DEFAULT_FS_RETRY_ATTEMPTS;
  const rawDelay = opts?.delayMs;
  const delayMs =
    typeof rawDelay === 'number' && Number.isFinite(rawDelay)
      ? Math.max(0, rawDelay)
      : DEFAULT_FS_RETRY_DELAY_MS;
  const retryableCodes = opts?.retryableCodes ?? RETRYABLE_FS_ERROR_CODES;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    checkExportAbort(opts?.signal);
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (!code || !retryableCodes.has(code) || attempt >= maxAttempts) {
        throw err;
      }
      await sleepWithAbort(delayMs, opts?.signal);
    }
  }
  throw lastErr;
}

export async function removePathWithRetry(
  targetPath: string,
  opts?: FsRetryOptions
): Promise<void> {
  await retryFsOperation(
    () => fs.promises.rm(targetPath, { recursive: true, force: true }),
    opts
  );
}

export async function renamePathWithRetry(
  srcPath: string,
  destPath: string,
  opts?: FsRetryOptions
): Promise<void> {
  await retryFsOperation(
    () => fs.promises.rename(srcPath, destPath),
    opts
  );
}

const DEFAULT_STALE_STAGING_AGE_MS = 15 * 60_000;

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

// CDK-R61-03: track active in-process staging/download/backup entries so concurrent calls never delete them
const activeStagingEntries = new Set<string>();

export function registerActiveStagingEntry(name: string): () => void {
  activeStagingEntries.add(name);
  return () => {
    activeStagingEntries.delete(name);
  };
}

export async function cleanupStaleStagingEntries(
  parentDir: string,
  platform: string,
  excludeNames: ReadonlySet<string>,
  fsOpts?: FsRetryOptions,
  staleAgeMs = DEFAULT_STALE_STAGING_AGE_MS
): Promise<void> {
  try {
    const entries = await fs.promises.readdir(parentDir);
    const stagingPrefix = `${platform}.staging-`;
    const downloadPrefix = `${platform}.download-`;
    const backupPrefix = `${platform}.backup-`;
    const cutoff = Date.now() - Math.max(0, staleAgeMs);
    for (const name of entries) {
      if (excludeNames.has(name) || activeStagingEntries.has(name)) continue;
      const prefix = name.startsWith(stagingPrefix)
        ? stagingPrefix
        : name.startsWith(downloadPrefix)
          ? downloadPrefix
          : name.startsWith(backupPrefix)
            ? backupPrefix
            : '';
      if (!prefix) continue;
      const fullPath = path.join(parentDir, name);
      const tokenPart = name.slice(prefix.length);
      const pidMatch = /^(\d+)-/.exec(tokenPart);
      const ownerPid = pidMatch ? Number(pidMatch[1]) : 0;
      const ownerAlive = ownerPid > 0 ? isProcessAlive(ownerPid) : true;
      if (ownerAlive && staleAgeMs > 0) {
        try {
          const st = await fs.promises.lstat(fullPath);
          if (st.mtimeMs > cutoff) {
            continue;
          }
        } catch {
          continue;
        }
      }
      await removePathWithRetry(fullPath, fsOpts).catch(() => {
        // best-effort stale staging cleanup
      });
    }
  } catch {
    // parentDir may not exist yet
  }
}

export function resolveRuntimeFetch(override?: typeof fetch): typeof fetch {
  if (override) {
    return override;
  }
  if (process.versions?.electron) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const electronMod = require('electron') as { net?: { fetch?: typeof fetch } };
      if (electronMod?.net && typeof electronMod.net.fetch === 'function') {
        return electronMod.net.fetch.bind(electronMod.net);
      }
    } catch {
      // Fall back to global fetch outside Electron main process
    }
  }
  return globalThis.fetch.bind(globalThis);
}

function getRuntimeCacheDir(): string {
  return path.join(os.homedir(), '.codock', 'electron-cache', `v${DEFAULT_ELECTRON_VERSION}`);
}

function getRequiredRuntimePaths(platform: ElectronTargetPlatform): {
  executable: string;
  asar: string;
} {
  if (platform.startsWith('darwin-')) {
    return {
      executable: path.join('Electron.app', 'Contents', 'MacOS', 'Electron'),
      asar: path.join('Electron.app', 'Contents', 'Resources', 'default_app.asar'),
    };
  }
  return {
    executable: platform === 'win32-x64' ? 'electron.exe' : 'electron',
    asar: path.join('resources', 'default_app.asar'),
  };
}

function validateAsarHeader(asarPath: string): ElectronRuntimeValidationResult {
  let fd: number | undefined;
  try {
    const stat = fs.lstatSync(asarPath, { bigint: true });
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size < 16n) {
      return { valid: false, reason: 'default_app.asar 파일이 심볼릭 링크이거나 너무 작습니다.' };
    }
    const openFlags = fs.constants.O_RDONLY | (typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0);
    fd = fs.openSync(asarPath, openFlags);
    // CDK-R66-04: post-open fstatSync identity & size verification on opened fd
    const fstat = fs.fstatSync(fd, { bigint: true });
    if (!fstat.isFile() || fstat.size < 16n || fstat.size !== stat.size || (stat.ino !== 0n && (fstat.ino !== stat.ino || fstat.dev !== stat.dev))) {
      return { valid: false, reason: 'default_app.asar 파일 검증 중 변경되었거나 일반 파일이 아닙니다.' };
    }
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    if (bytesRead < 16) {
      return { valid: false, reason: 'default_app.asar 헤더를 읽을 수 없습니다.' };
    }
    const sizePicklePayload = header.readUInt32LE(0);
    const headerSize = header.readUInt32LE(4);
    if (sizePicklePayload !== 4) {
      return { valid: false, reason: `default_app.asar 헤더 매직 값이 올바르지 않습니다(${sizePicklePayload}).` };
    }
    const actualSize = Number(fstat.size);
    if (headerSize < 8 || 8 + headerSize > actualSize) {
      return { valid: false, reason: `default_app.asar 헤더 크기가 손상되었습니다(${headerSize} / ${actualSize} bytes).` };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      reason: `default_app.asar 확인 실패(${err instanceof Error ? err.message : String(err)})`,
    };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

export function validateElectronRuntimeDir(
  runtimeDir: string,
  platform: ElectronTargetPlatform
): ElectronRuntimeValidationResult {
  try {
    // CDK-R61-03: reject symlinked runtime cache directory before validation/copy
    let lstat: fs.Stats;
    try {
      lstat = fs.lstatSync(runtimeDir);
    } catch {
      return { valid: false, reason: '런타임 캐시 디렉터리가 없습니다.' };
    }
    if (lstat.isSymbolicLink()) {
      return { valid: false, reason: '런타임 캐시 디렉터리가 심볼릭 링크입니다.' };
    }
    if (!lstat.isDirectory()) {
      return { valid: false, reason: '런타임 캐시 디렉터리가 없습니다.' };
    }
    const entries = fs.readdirSync(runtimeDir);
    if (entries.length === 0) {
      return { valid: false, reason: '런타임 캐시 디렉터리가 비어 있습니다.' };
    }
  } catch (err) {
    return {
      valid: false,
      reason: `런타임 캐시 디렉터리 확인 실패(${err instanceof Error ? err.message : String(err)})`,
    };
  }

  const required = getRequiredRuntimePaths(platform);
  const exePath = path.join(runtimeDir, required.executable);
  try {
    // CDK-R66-04: use lstatSync so symlinked executable in runtime cache is rejected
    const exeStat = fs.lstatSync(exePath);
    if (exeStat.isSymbolicLink() || !exeStat.isFile() || exeStat.size <= 0) {
      return { valid: false, reason: `필수 실행 파일이 비어 있거나 심볼릭 링크입니다(${required.executable}).` };
    }
  } catch {
    return { valid: false, reason: `필수 실행 파일이 없습니다(${required.executable}).` };
  }

  const asarPath = path.join(runtimeDir, required.asar);
  if (!pathPresentNoFollow(asarPath)) {
    return { valid: false, reason: `필수 파일이 없습니다(${required.asar}).` };
  }
  const asarCheck = validateAsarHeader(asarPath);
  if (!asarCheck.valid) {
    return asarCheck;
  }

  return { valid: true };
}

export function buildStandaloneMainJs(appName: string): string {
  return `const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { fileURLToPath } = require('url');

const APP_DIR_RESOLVED = path.resolve(__dirname);
const APP_DIR = (() => {
  try { return fs.realpathSync(APP_DIR_RESOLVED); } catch { return APP_DIR_RESOLVED; }
})();
let mainWindow = null;

function isPathWithinDir(targetPath, baseDir) {
  const rel = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function isAppFileUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl));
    if (parsed.protocol !== 'file:') return false;
    const targetPath = fileURLToPath(parsed);
    if (!isPathWithinDir(targetPath, APP_DIR)) return false;
    try {
      const realTarget = fs.realpathSync(targetPath);
      return isPathWithinDir(realTarget, APP_DIR);
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

function requireMainSender(event) {
  const frameUrl = event.senderFrame && event.senderFrame.url;
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender !== mainWindow.webContents ||
    !event.senderFrame ||
    !event.sender.mainFrame ||
    event.senderFrame !== event.sender.mainFrame ||
    typeof frameUrl !== 'string' ||
    !isAppFileUrl(frameUrl)
  ) {
    throw new Error('Unauthorized IPC sender');
  }
}

const FORBIDDEN_KV_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function normalizeKvKey(k) {
  const key = String(k ?? '');
  if (!key || FORBIDDEN_KV_KEYS.has(key)) throw new Error('Invalid KV key');
  return key;
}

const kvPath = path.join(app.getPath('userData'), 'codock-kv.json');
function readRegularUtf8Bounded(filePath, maxBytes, limitErrMsg, allowedRoot) {
  const lst = fs.lstatSync(filePath, { bigint: true });
  if (lst.isSymbolicLink() || !lst.isFile()) throw new Error('path not allowed');
  if (allowedRoot) {
    const realTarget = fs.realpathSync(filePath);
    const realRoot = fs.realpathSync(allowedRoot);
    const normTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
    const normRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot;
    const prefix = normRoot.endsWith(path.sep) ? normRoot : normRoot + path.sep;
    if (!normTarget.startsWith(prefix)) throw new Error('path not allowed');
  }
  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const fd = fs.openSync(filePath, openFlags);
  try {
    const st = fs.fstatSync(fd, { bigint: true });
    if (!st.isFile() || (lst.ino !== 0n && (st.ino !== lst.ino || st.dev !== lst.dev))) throw new Error('path not allowed');
    if (st.size > BigInt(maxBytes)) throw new Error(limitErrMsg);
    const chunks = [];
    let totalBytes = 0;
    const buf = Buffer.allocUnsafe(Math.min(65536, maxBytes + 1));
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      totalBytes += n;
      if (totalBytes > maxBytes) throw new Error(limitErrMsg);
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}
function readKv() {
  try {
    const raw = readRegularUtf8Bounded(kvPath, MAX_KV_BYTES, 'KV storage size limit exceeded (1MB)', app.getPath('userData'));
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return Object.create(null);
    const out = Object.create(null);
    for (const [k, v] of Object.entries(parsed)) {
      if (!FORBIDDEN_KV_KEYS.has(k)) out[k] = v;
    }
    return out;
  } catch (err) {
    if (err && err.code === 'ENOENT') return Object.create(null);
    throw err;
  }
}
const MAX_KV_BYTES = 1024 * 1024;
const MAX_NODE_FILE_BYTES = 5 * 1024 * 1024;
function writeFileAtomic(targetPath, data, allowedRoot) {
  const effectiveRoot = allowedRoot === undefined ? app.getPath('userData') : allowedRoot;
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  if (effectiveRoot) {
    const realDir = fs.realpathSync(dir);
    const realRoot = fs.realpathSync(effectiveRoot);
    if (!isPathWithinDir(realDir, realRoot)) throw new Error('path not allowed');
  }
  const randSuffix = require('crypto').randomBytes(8).toString('hex');
  const tmpPath = targetPath + '.tmp-' + process.pid + '-' + Date.now() + '-' + randSuffix;
  let createdTmp = false;
  try {
    fs.writeFileSync(tmpPath, data, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    createdTmp = true;
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    const code = err && err.code;
    // CDK-R58-03: preserve R45-04 check & clean up all other non-EEXIST temp file failures
    if (createdTmp || code === 'ENOSPC' || code === 'EIO') {
      try { fs.unlinkSync(tmpPath); } catch {}
    } else if (code && code !== 'EEXIST') {
      try { fs.unlinkSync(tmpPath); } catch {}
    }
    throw err;
  }
}
function writeKv(obj) {
  const serialized = JSON.stringify(obj, null, 2);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_KV_BYTES) {
    throw new Error('KV storage size limit exceeded (1MB)');
  }
  writeFileAtomic(kvPath, serialized);
}

function createWindow() {
  Menu.setApplicationMenu(null);
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1120,
    height: 760,
    title: ${JSON.stringify(appName)},
    backgroundColor: '#0A0D14',
    autoHideMenuBar: true,
    ...(isMac ? { titleBarStyle: 'hiddenInset' } : { frame: false }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  const isSafeExternalHttpUrl = (raw) => {
    if (typeof raw !== 'string') return false;
    const s = raw.trim();
    if (!s || /[\\u0000-\\u001f\\u007f]/.test(s)) return false;
    if (!/^https?:\\/\\//i.test(s) || /^https?:[\\\\/]{2}[^/?#]*@/i.test(s)) return false;
    try {
      const parsed = new URL(s);
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalHttpUrl(url)) void shell.openExternal(String(url));
    return { action: 'deny' };
  });
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...(details.responseHeaders || {}) };
    const hasCspHeader = Object.entries(responseHeaders).some(
      ([k, v]) => k.toLowerCase() === 'content-security-policy' && Array.isArray(v) && v.some((item) => typeof item === 'string' && item.trim().length > 0)
    );
    if (!hasCspHeader) {
      responseHeaders['Content-Security-Policy'] = [
        "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https: http: ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
      ];
    }
    callback({ responseHeaders });
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppFileUrl(url)) {
      event.preventDefault();
      if (isSafeExternalHttpUrl(url)) void shell.openExternal(new URL(String(url)).href).catch(() => {});
    }
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!isAppFileUrl(url)) {
      event.preventDefault();
    }
  });
  win.webContents.on('will-frame-navigate', (details) => {
    const targetUrl = String(details.url || '');
    if (!details.isMainFrame && (targetUrl === 'about:blank' || targetUrl === 'about:srcdoc')) return;
    if (!isAppFileUrl(targetUrl)) {
      details.preventDefault();
    }
  });
  const syncMaximized = () => { if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('window-controls:maximized-changed', win.isMaximized()); };
  win.on('maximize', syncMaximized);
  win.on('unmaximize', syncMaximized);
  win.webContents.on('did-finish-load', syncMaximized);
  win.loadFile(path.join(__dirname, 'index.html')).catch((err) => {
    console.error('[App] Failed to load index.html:', err);
  });
  win.maximize();
}

ipcMain.handle('window-controls', (event, action) => {
  requireMainSender(event);
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return false;
  if (action === 'toggleMaximize') {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  }
  if (action === 'isMaximized') return win.isMaximized();
  if (action === 'close') { win.close(); return true; }
  return false;
});

ipcMain.handle('codock:kvGet', (event, k) => {
  requireMainSender(event);
  const key = normalizeKvKey(k);
  const d = readKv();
  return Object.prototype.hasOwnProperty.call(d, key) ? d[key] : null;
});
ipcMain.handle('codock:kvSet', (event, k, v) => {
  requireMainSender(event);
  const key = normalizeKvKey(k);
  const d = readKv();
  d[key] = String(v);
  writeKv(d);
});
ipcMain.handle('codock:kvRemove', (event, k) => {
  requireMainSender(event);
  const key = normalizeKvKey(k);
  const d = readKv();
  delete d[key];
  writeKv(d);
});
ipcMain.handle('codock:toast', (event, msg, level) => {
  requireMainSender(event);
  const safeLevel = String(level ?? 'info').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 32) || 'info';
  const safeMsg = String(msg ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 512);
  console.log('[App:' + safeLevel + ']', safeMsg);
});
const ROOT_RESOLVED = path.resolve(app.getPath('userData'), 'app-data');
try { fs.mkdirSync(ROOT_RESOLVED, { recursive: true }); } catch {}
const ROOT = (() => {
  try { return fs.realpathSync(ROOT_RESOLVED); } catch { return ROOT_RESOLVED; }
})();
function safePath(p) {
  if (typeof p !== 'string') throw new Error('path not allowed');
  const raw = p;
  if (!raw || raw.includes('\\0')) throw new Error('path not allowed');
  if (process.platform === 'win32' && (/^[a-zA-Z]:(?![\\\\/])/.test(raw) || /^[\\\\/]{2}[?.][\\\\/]/.test(raw) || /^[\\\\/]\\?\\?[\\\\/]/.test(raw))) {
    throw new Error('path not allowed');
  }
  const r = path.resolve(ROOT, raw);
  if (!isPathWithinDir(r, ROOT) || path.relative(ROOT, r) === '') throw new Error('path not allowed');
  const relFromRoot = path.relative(ROOT, r);
  if (process.platform === 'win32') {
    const segs = relFromRoot.split(/[\\\\/]/).filter(Boolean);
    for (const seg of segs) {
      if (/^(con|prn|aux|nul|conin\\$|conout\\$|com[0-9]|lpt[0-9])(\\.|$)/i.test(seg) || /^(con|prn|aux|nul|clock\\$|conin\\$|conout\\$|(?:com|lpt)[0-9\\u00b9\\u00b2\\u00b3])(\\s*\\.|$)/i.test(seg) || seg.includes(':') || /[ .]$/.test(seg)) {
        throw new Error('path not allowed');
      }
    }
  }
  let probe = r;
  while (true) {
    try {
      const realProbe = fs.realpathSync(probe);
      if (!isPathWithinDir(realProbe, ROOT)) throw new Error('path not allowed');
      break;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        try {
          if (fs.lstatSync(probe).isSymbolicLink()) {
            throw new Error('path not allowed');
          }
        } catch (lstatErr) {
          if (!lstatErr || lstatErr.code !== 'ENOENT') throw lstatErr;
        }
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
        continue;
      }
      throw err;
    }
  }
  try {
    if (fs.lstatSync(r).isSymbolicLink()) throw new Error('path not allowed');
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  return r;
}
ipcMain.handle('codock:nodeReadFile', (event, p) => {
  requireMainSender(event);
  const f = safePath(p);
  return readRegularUtf8Bounded(f, MAX_NODE_FILE_BYTES, 'File size limit exceeded (5MB)', ROOT);
});
ipcMain.handle('codock:nodeWriteFile', (event, p, c) => {
  requireMainSender(event);
  const f = safePath(p);
  const data = String(c);
  if (Buffer.byteLength(data, 'utf8') > MAX_NODE_FILE_BYTES) {
    throw new Error('File size limit exceeded (5MB)');
  }
  writeFileAtomic(f, data, ROOT);
});
ipcMain.handle('codock:nodeExec', async (event) => {
  requireMainSender(event);
  return { stdout: '', stderr: 'nodeExec is disabled for security', code: 126 };
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
`;
}

function buildStandalonePreloadJs(): string {
  return `const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('codockDesktop', {
  toast: (msg, level) => ipcRenderer.invoke('codock:toast', msg, level),
  kvGet: (k) => ipcRenderer.invoke('codock:kvGet', k),
  kvSet: (k, v) => ipcRenderer.invoke('codock:kvSet', k, v),
  kvRemove: (k) => ipcRenderer.invoke('codock:kvRemove', k),
  nodeReadFile: (p) => ipcRenderer.invoke('codock:nodeReadFile', p),
  nodeWriteFile: (p, c) => ipcRenderer.invoke('codock:nodeWriteFile', p, c),
  nodeExec: (cmd) => ipcRenderer.invoke('codock:nodeExec', cmd),
  platform: process.platform,
  windowControls: {
    toggleMaximize: () => ipcRenderer.invoke('window-controls', 'toggleMaximize'),
    isMaximized: () => ipcRenderer.invoke('window-controls', 'isMaximized'),
    close: () => ipcRenderer.invoke('window-controls', 'close'),
    onMaximizedChanged: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const listener = (_, v) => cb(Boolean(v));
      ipcRenderer.on('window-controls:maximized-changed', listener);
      return () => ipcRenderer.removeListener('window-controls:maximized-changed', listener);
    },
  },
});
`;
}

function parseContentLength(headers: Headers | undefined): number | null {
  const raw = headers?.get('content-length');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parseContentRange(headers: Headers | undefined): {
  start: number;
  end: number;
  total: number | null;
} | null {
  const raw = headers?.get('content-range');
  if (!raw) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(raw.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === '*' ? null : Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return null;
  if (total !== null && (!Number.isSafeInteger(total) || end >= total)) return null;
  return { start, end, total };
}

function createAbortRacePromise(signal: AbortSignal): {
  promise: Promise<never>;
  cleanup: () => void;
} {
  let listener: (() => void) | undefined;
  const promise = new Promise<never>((_, reject) => {
    const fail = () => {
      const err = new Error('요청이 중단되었습니다.') as NodeJS.ErrnoException;
      err.name = 'AbortError';
      err.code = 'ABORT_ERR';
      reject(err);
    };
    if (signal.aborted) {
      fail();
      return;
    }
    listener = fail;
    signal.addEventListener('abort', fail, { once: true });
  });
  return {
    promise,
    cleanup: () => {
      if (listener) {
        signal.removeEventListener('abort', listener);
      }
    },
  };
}

async function writeChunkToStream(stream: fs.WriteStream, chunk: Uint8Array): Promise<void> {
  if (stream.write(chunk)) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onDrain = () => {
      stream.off('error', onError);
      resolve();
    };
    const onError = (err: Error) => {
      stream.off('drain', onDrain);
      reject(err);
    };
    stream.once('drain', onDrain);
    stream.once('error', onError);
  });
}

async function closeWriteStream(stream: fs.WriteStream): Promise<void> {
  if (stream.closed || stream.destroyed) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const onFinish = () => {
      stream.off('error', onError);
      resolve();
    };
    const onError = (err: Error) => {
      stream.off('finish', onFinish);
      reject(err);
    };
    stream.once('finish', onFinish);
    stream.once('error', onError);
    stream.end();
  });
}

async function destroyWriteStream(stream: fs.WriteStream | null): Promise<void> {
  if (!stream || stream.closed) {
    return;
  }
  await new Promise<void>((resolve) => {
    const done = () => resolve();
    stream.once('close', done);
    stream.once('error', done);
    stream.destroy();
  });
}

async function getFileSizeOrZero(filePath: string): Promise<number> {
  try {
    const st = await fs.promises.stat(filePath);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

async function downloadRuntimeArchiveToFile(
  downloadUrl: string,
  tempZipPath: string,
  options: {
    fetchFn: typeof fetch;
    stallTimeoutMs: number;
    overallDeadline: number;
    overallTimeoutMs: number;
    maxRetries: number;
    retryBaseDelayMs: number;
    signal?: AbortSignal;
    fsRetryOpts: FsRetryOptions;
  }
): Promise<number> {
  const {
    fetchFn,
    stallTimeoutMs,
    overallDeadline,
    overallTimeoutMs,
    maxRetries,
    retryBaseDelayMs,
    signal,
    fsRetryOpts,
  } = options;

  await fs.promises.mkdir(path.dirname(tempZipPath), { recursive: true, mode: 0o700 });

  let partialBytes = 0;
  let supportsRange = false;
  let knownTotalBytes: number | null = null;
  let resumeValidator: string | null = null;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    checkExportAbort(signal);
    const remainingOverallMs = overallDeadline - Date.now();
    if (remainingOverallMs <= 0) {
      throw createDownloadError(
        `Electron 런타임 다운로드 전체 제한 시간(${overallTimeoutMs}ms)을 초과했습니다.`,
        { code: 'RUNTIME_DOWNLOAD_FAILED', retryable: false }
      );
    }

    const attemptController = new AbortController();
    let abortReason: 'caller' | 'stall' | 'overall' | null = null;
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    let overallTimer: ReturnType<typeof setTimeout> | undefined;
    let writeStream: fs.WriteStream | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    const onCallerAbort = () => {
      abortReason = 'caller';
      attemptController.abort();
    };
    signal?.addEventListener('abort', onCallerAbort, { once: true });

    const triggerOverallTimeout = () => {
      if (!abortReason) {
        abortReason = 'overall';
        attemptController.abort();
      }
    };
    overallTimer = setTimeout(triggerOverallTimeout, remainingOverallMs);

    const resetStallTimer = () => {
      if (stallTimer !== undefined) {
        clearTimeout(stallTimer);
      }
      const rem = overallDeadline - Date.now();
      if (rem <= 0) {
        triggerOverallTimeout();
        return;
      }
      stallTimer = setTimeout(() => {
        if (!abortReason) {
          abortReason = 'stall';
          attemptController.abort();
        }
      }, Math.min(stallTimeoutMs, rem));
    };

    try {
      resetStallTimer();
      const requestHeaders: Record<string, string> = {};
      if (partialBytes > 0 && supportsRange) {
        requestHeaders.Range = `bytes=${partialBytes}-`;
        if (resumeValidator) {
          requestHeaders['If-Range'] = resumeValidator;
        }
      }

      const fetchRace = createAbortRacePromise(attemptController.signal);
      let resp: Response;
      try {
        resp = await Promise.race([
          fetchFn(downloadUrl, {
            signal: attemptController.signal,
            ...(Object.keys(requestHeaders).length > 0 ? { headers: requestHeaders } : {}),
          }),
          fetchRace.promise,
        ]);
      } finally {
        fetchRace.cleanup();
      }

      // Reset stall timer once headers arrive; keep timers active through full body read!
      resetStallTimer();

      if (typeof resp.url === 'string' && resp.url.trim()) {
        let finalProto = '';
        try {
          finalProto = new URL(resp.url).protocol;
        } catch {
          finalProto = '';
        }
        if (finalProto !== 'https:') {
          await resp.body?.cancel?.().catch(() => {});
          throw createDownloadError(
            `Electron 런타임 다운로드 리디렉트 프로토콜이 안전하지 않습니다(${resp.url}).`,
            { retryable: false }
          );
        }
      }

      if (resp.status === 416) {
        await resp.body?.cancel?.().catch(() => {});
        partialBytes = 0;
        knownTotalBytes = null;
        await removePathWithRetry(tempZipPath, fsRetryOpts).catch(() => {});
        throw createDownloadError(
          `Electron 런타임 이어받기 범위 오류(HTTP 416) — 처음부터 다시 시도합니다.`,
          { retryable: true }
        );
      }

      if (!resp.ok) {
        await resp.body?.cancel?.().catch(() => {});
        const retryableStatus =
          resp.status === 408 ||
          resp.status === 429 ||
          (resp.status >= 500 && resp.status <= 599);
        throw createDownloadError(
          `Electron 런타임 다운로드 실패 (HTTP ${resp.status}): ${downloadUrl}`,
          { retryable: retryableStatus }
        );
      }

      const acceptRangesHeader = (resp.headers?.get('accept-ranges') || '').toLowerCase();
      if (acceptRangesHeader.includes('bytes') || resp.status === 206) {
        supportsRange = true;
      }

      const expectedChunkBytes = parseContentLength(resp.headers);
      let isResuming = false;

      const respEtag = resp.headers?.get('etag')?.trim() || null;
      const respLastMod = resp.headers?.get('last-modified')?.trim() || null;
      if (resp.status === 206 && partialBytes > 0) {
        const validatorIsEtag = !!resumeValidator && (resumeValidator.startsWith('"') || resumeValidator.startsWith('W/"'));
        const etagMismatch = validatorIsEtag && !!respEtag && respEtag !== resumeValidator;
        const lastModMismatch = !!resumeValidator && !validatorIsEtag && !!respLastMod && respLastMod !== resumeValidator;
        if (etagMismatch || lastModMismatch) {
          await resp.body?.cancel?.().catch(() => {});
          partialBytes = 0;
          knownTotalBytes = null;
          resumeValidator = null;
          await removePathWithRetry(tempZipPath, fsRetryOpts).catch(() => {});
          throw createDownloadError(
            'Electron 런타임 이어받기 ETag 불일치 — 처음부터 다시 시도합니다.',
            { retryable: true }
          );
        }
        const rangeInfo = parseContentRange(resp.headers);
        if (!rangeInfo) {
          await resp.body?.cancel?.().catch(() => {});
          partialBytes = 0;
          knownTotalBytes = null;
          await removePathWithRetry(tempZipPath, fsRetryOpts).catch(() => {});
          throw createDownloadError(
            'Electron 런타임 이어받기 Content-Range 헤더가 누락되었거나 올바르지 않습니다.',
            { retryable: true }
          );
        }
        if (rangeInfo.start !== partialBytes) {
          const localOffset = partialBytes;
          await resp.body?.cancel?.().catch(() => {});
          partialBytes = 0;
          knownTotalBytes = null;
          await removePathWithRetry(tempZipPath, fsRetryOpts).catch(() => {});
          throw createDownloadError(
            `Electron 런타임 이어받기 오프셋 불일치(서버 ${rangeInfo.start}B / 로컬 ${localOffset}B)`,
            { retryable: true }
          );
        }
        if (rangeInfo.total !== null) {
          knownTotalBytes = rangeInfo.total;
        }
        isResuming = true;
      } else {
        partialBytes = 0;
        knownTotalBytes = expectedChunkBytes;
        resumeValidator = respEtag || respLastMod || null;
      }

      if (!isResuming) {
        try {
          const st = fs.lstatSync(tempZipPath);
          if (st.isSymbolicLink() || st.isFile()) fs.unlinkSync(tempZipPath);
        } catch {
          // ignore ENOENT
        }
        writeStream = fs.createWriteStream(tempZipPath, { flags: 'wx', mode: 0o600 });
      } else {
        // CDK-R60-03: verify resume target is a regular non-symlink file before appending (CDK-R68-04: O_NOFOLLOW + fstatSync dev/ino/size)
        const preStat = fs.lstatSync(tempZipPath, { bigint: true });
        if (preStat.isSymbolicLink() || !preStat.isFile()) {
          throw createDownloadError('임시 런타임 다운로드 파일이 심볼릭 링크이거나 일반 파일이 아닙니다.', {
            retryable: false,
          });
        }
        const openFlags = fs.constants.O_WRONLY | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW ?? 0);
        const fd = fs.openSync(tempZipPath, openFlags, 0o600);
        try {
          const postStat = fs.fstatSync(fd, { bigint: true });
          if (
            !postStat.isFile() ||
            postStat.dev !== preStat.dev ||
            (preStat.ino !== 0n && postStat.ino !== preStat.ino) ||
            postStat.size !== preStat.size
          ) {
            throw createDownloadError('임시 런타임 다운로드 파일이 이어받기 도중 변경되었습니다.', {
              retryable: false,
            });
          }
          writeStream = fs.createWriteStream('', { fd, autoClose: true });
        } catch (openErr) {
          if (!writeStream) {
            try {
              fs.closeSync(fd);
            } catch {
              // ignore close error
            }
          }
          throw openErr;
        }
      }
      let writeStreamError: Error | null = null;
      const onWriteStreamError = (err: Error) => {
        writeStreamError = err;
        attemptController.abort();
      };
      writeStream.on('error', onWriteStreamError);
      let receivedThisAttempt = 0;

      if (resp.body && typeof resp.body.getReader === 'function') {
        reader = resp.body.getReader();
        const bodyRace = createAbortRacePromise(attemptController.signal);
        try {
          while (true) {
            const readResult = await Promise.race([reader.read(), bodyRace.promise]);
            if (readResult.done) {
              break;
            }
            const chunk = readResult.value;
            if (chunk && chunk.byteLength > 0) {
              resetStallTimer();
              if (writeStreamError) throw writeStreamError;
              await writeChunkToStream(writeStream, chunk);
              if (writeStreamError) throw writeStreamError;
              receivedThisAttempt += chunk.byteLength;
            }
          }
        } finally {
          bodyRace.cleanup();
        }
      } else {
        const bufRace = createAbortRacePromise(attemptController.signal);
        let arrayBuf: ArrayBuffer;
        try {
          arrayBuf = await Promise.race([resp.arrayBuffer(), bufRace.promise]);
        } finally {
          bufRace.cleanup();
        }
        resetStallTimer();
        const buf = Buffer.from(arrayBuf);
        if (buf.byteLength > 0) {
          if (writeStreamError) throw writeStreamError;
          await writeChunkToStream(writeStream, buf);
          if (writeStreamError) throw writeStreamError;
          receivedThisAttempt = buf.byteLength;
        }
      }

      if (writeStreamError) throw writeStreamError;
      writeStream.removeListener('error', onWriteStreamError);
      await closeWriteStream(writeStream);
      writeStream = null;

      if (expectedChunkBytes !== null && receivedThisAttempt !== expectedChunkBytes) {
        throw createDownloadError(
          `Electron 런타임 다운로드가 불완전합니다 (수신 ${receivedThisAttempt}B / Content-Length ${expectedChunkBytes}B).`,
          { retryable: true }
        );
      }

      const totalDownloaded = partialBytes + receivedThisAttempt;
      if (knownTotalBytes !== null && totalDownloaded !== knownTotalBytes) {
        throw createDownloadError(
          `Electron 런타임 전체 크기가 일치하지 않습니다 (수신 ${totalDownloaded}B / 예상 ${knownTotalBytes}B).`,
          { retryable: true }
        );
      }

      if (totalDownloaded <= 0) {
        throw createDownloadError('다운로드한 Electron 런타임 응답 본문이 비어 있습니다.', {
          retryable: true,
        });
      }

      partialBytes = totalDownloaded;
      return totalDownloaded;
    } catch (err) {
      if (reader) {
        await reader.cancel().catch(() => {});
        reader = null;
      }
      if (writeStream) {
        if (supportsRange && abortReason !== 'caller' && !signal?.aborted) {
          await closeWriteStream(writeStream).catch(() => destroyWriteStream(writeStream));
        } else {
          await destroyWriteStream(writeStream);
        }
        writeStream = null;
      }

      if (abortReason === 'caller' || signal?.aborted || (err as NodeJS.ErrnoException)?.code === 'EXPORT_ABORTED') {
        checkExportAbort(signal);
        const abortErr = new Error('내보내기가 사용자에 의해 취소되었습니다.') as NodeJS.ErrnoException;
        abortErr.name = 'AbortError';
        abortErr.code = 'EXPORT_ABORTED';
        throw abortErr;
      }

      let normalizedErr: DownloadError;
      if (abortReason === 'overall') {
        normalizedErr = createDownloadError(
          `Electron 런타임 다운로드 전체 제한 시간(${overallTimeoutMs}ms)을 초과했습니다(aborted).`,
          { retryable: false, cause: err }
        );
      } else if (abortReason === 'stall') {
        normalizedErr = createDownloadError(
          `Electron 런타임 다운로드가 ${stallTimeoutMs}ms 동안 진행되지 않아 중단되었습니다(aborted/timeout).`,
          { retryable: true, cause: err }
        );
      } else if (err instanceof Error && 'retryable' in err) {
        normalizedErr = err as DownloadError;
      } else {
        // Network / stream errors are transient and retryable
        normalizedErr = createDownloadError(
          err instanceof Error ? err.message : String(err),
          { retryable: true, cause: err }
        );
      }

      lastError = normalizedErr;

      // Refresh on-disk partial bytes for potential Range resume on next attempt
      if (supportsRange) {
        partialBytes = await getFileSizeOrZero(tempZipPath);
        if (knownTotalBytes !== null && partialBytes >= knownTotalBytes) {
          partialBytes = 0;
          await removePathWithRetry(tempZipPath, fsRetryOpts).catch(() => {});
        }
      } else {
        partialBytes = 0;
        await removePathWithRetry(tempZipPath, fsRetryOpts).catch(() => {});
      }

      const canRetry =
        Boolean(normalizedErr.retryable) &&
        attempt < maxRetries &&
        Date.now() < overallDeadline;

      if (!canRetry) {
        throw normalizedErr;
      }

      const backoffMs = Math.min(
        retryBaseDelayMs * Math.pow(2, attempt),
        Math.max(0, overallDeadline - Date.now())
      );
      await sleepWithAbort(backoffMs, signal);
    } finally {
      if (stallTimer !== undefined) {
        clearTimeout(stallTimer);
      }
      if (overallTimer !== undefined) {
        clearTimeout(overallTimer);
      }
      signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : createDownloadError('Electron 런타임 다운로드에 실패했습니다.');
}

interface ZipCentralEntry {
  fileName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  externalAttr: number;
  localHeaderOffset: number;
}

function parseZip64Extra(
  extra: Buffer,
  needUncompressed: boolean,
  needCompressed: boolean,
  needOffset: boolean
): { uncompressedSize?: number; compressedSize?: number; localHeaderOffset?: number } {
  let pos = 0;
  while (pos + 4 <= extra.length) {
    const headerId = extra.readUInt16LE(pos);
    const dataSize = extra.readUInt16LE(pos + 2);
    pos += 4;
    if (headerId === 0x0001 && pos + dataSize <= extra.length) {
      let cur = pos;
      const out: { uncompressedSize?: number; compressedSize?: number; localHeaderOffset?: number } = {};
      const readSafeUInt64 = (offset: number): number => {
        const big = extra.readBigUInt64LE(offset);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw createDownloadError('손상된 ZIP64 아카이브입니다(엔트리 크기/오프셋 범위 초과).', { retryable: false });
        }
        return Number(big);
      };
      if (needUncompressed && cur + 8 <= pos + dataSize) {
        out.uncompressedSize = readSafeUInt64(cur);
        cur += 8;
      }
      if (needCompressed && cur + 8 <= pos + dataSize) {
        out.compressedSize = readSafeUInt64(cur);
        cur += 8;
      }
      if (needOffset && cur + 8 <= pos + dataSize) {
        out.localHeaderOffset = readSafeUInt64(cur);
      }
      return out;
    }
    pos += dataSize;
  }
  return {};
}

async function readZipCentralDirectory(
  fh: fs.promises.FileHandle,
  fileSize: number,
  maxEntries = MAX_ZIP_ENTRIES
): Promise<ZipCentralEntry[]> {
  if (fileSize < 22) {
    throw createDownloadError('유효하지 않은 ZIP 아카이브입니다(파일 크기가 너무 작습니다).');
  }

  const tailSize = Math.min(fileSize, 65_557);
  const tailOffset = fileSize - tailSize;
  const tailBuf = Buffer.alloc(tailSize);
  await fh.read(tailBuf, 0, tailSize, tailOffset);

  let eocdIdx = -1;
  for (let i = tailSize - 22; i >= 0; i -= 1) {
    if (tailBuf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = tailBuf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === tailSize) {
        eocdIdx = i;
        break;
      }
    }
  }
  if (eocdIdx === -1) {
    throw createDownloadError('유효하지 않은 ZIP 아카이브입니다(EOCD 시그니처를 찾을 수 없습니다).');
  }

  let cdSize = tailBuf.readUInt32LE(eocdIdx + 12);
  let cdOffset = tailBuf.readUInt32LE(eocdIdx + 16);

  if (cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const eocdAbsPos = tailOffset + eocdIdx;
    if (eocdAbsPos < 20) {
      throw createDownloadError('손상된 ZIP64 아카이브입니다(Locator 범위 초과).');
    }
    const locBuf = Buffer.alloc(20);
    const locRead = await fh.read(locBuf, 0, 20, eocdAbsPos - 20);
    if (locRead.bytesRead < 20 || locBuf.readUInt32LE(0) !== 0x07064b50) {
      throw createDownloadError('손상된 ZIP64 아카이브입니다(Locator 시그니처 불일치).');
    }
    const zip64EocdOffsetBig = locBuf.readBigUInt64LE(8);
    if (zip64EocdOffsetBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw createDownloadError('손상된 ZIP64 아카이브입니다(EOCD 오프셋 범위 초과).');
    }
    const zip64EocdOffset = Number(zip64EocdOffsetBig);
    if (zip64EocdOffset < 0 || zip64EocdOffset + 56 > eocdAbsPos) {
      throw createDownloadError('손상된 ZIP64 아카이브입니다(EOCD 오프셋 범위 초과).');
    }
    const z64Buf = Buffer.alloc(56);
    const z64Read = await fh.read(z64Buf, 0, 56, zip64EocdOffset);
    if (z64Read.bytesRead < 56 || z64Buf.readUInt32LE(0) !== 0x06064b50) {
      throw createDownloadError('손상된 ZIP64 아카이브입니다(EOCD 시그니처 불일치).');
    }
    const cdSizeBig = z64Buf.readBigUInt64LE(40);
    const cdOffsetBig = z64Buf.readBigUInt64LE(48);
    if (cdSizeBig > BigInt(Number.MAX_SAFE_INTEGER) || cdOffsetBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw createDownloadError('손상된 ZIP64 아카이브입니다(Central Directory 크기 범위 초과).');
    }
    cdSize = Number(cdSizeBig);
    cdOffset = Number(cdOffsetBig);
  }

  const MAX_ZIP_CD_BYTES = 32 * 1024 * 1024;
  if (
    !Number.isSafeInteger(cdOffset) ||
    !Number.isSafeInteger(cdSize) ||
    cdOffset < 0 ||
    cdSize < 0 ||
    cdSize > MAX_ZIP_CD_BYTES ||
    cdOffset + cdSize > fileSize
  ) {
    throw createDownloadError('손상된 ZIP 아카이브입니다(Central Directory 범위 초과).');
  }

  const cdBuf = Buffer.alloc(cdSize);
  const cdRead = await fh.read(cdBuf, 0, cdSize, cdOffset);
  if (cdRead.bytesRead < cdSize) {
    throw createDownloadError('손상된 ZIP 아카이브입니다(Central Directory 읽기 불완전).');
  }

  const entries: ZipCentralEntry[] = [];
  let pos = 0;
  while (pos + 46 <= cdBuf.length) {
    if (entries.length >= maxEntries) {
      throw createDownloadError(
        `ZIP 엔트리 개수가 허용 상한(${maxEntries})을 초과했습니다.`,
        { retryable: false }
      );
    }
    if (cdBuf.readUInt32LE(pos) !== 0x02014b50) {
      throw createDownloadError('손상된 ZIP 아카이브입니다(Central Directory 엔트리 시그니처 불일치).');
    }
    const compressionMethod = cdBuf.readUInt16LE(pos + 10);
    let compressedSize = cdBuf.readUInt32LE(pos + 20);
    let uncompressedSize = cdBuf.readUInt32LE(pos + 24);
    const fileNameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    const externalAttr = cdBuf.readUInt32LE(pos + 38);
    let localHeaderOffset = cdBuf.readUInt32LE(pos + 42);

    const nameStart = pos + 46;
    const extraStart = nameStart + fileNameLen;
    const nextPos = extraStart + extraLen + commentLen;
    if (nextPos > cdBuf.length) {
      throw createDownloadError('손상된 ZIP 아카이브입니다(Central Directory 엔트리가 잘렸습니다).');
    }

    const fileName = cdBuf.subarray(nameStart, extraStart).toString('utf8');
    if (fileName.includes('\0')) {
      throw createDownloadError('손상된 ZIP 아카이브입니다(파일명에 NUL 문자 포함).');
    }
    if (
      uncompressedSize === 0xffffffff ||
      compressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      const z64 = parseZip64Extra(
        cdBuf.subarray(extraStart, extraStart + extraLen),
        uncompressedSize === 0xffffffff,
        compressedSize === 0xffffffff,
        localHeaderOffset === 0xffffffff
      );
      if (z64.uncompressedSize !== undefined) uncompressedSize = z64.uncompressedSize;
      if (z64.compressedSize !== undefined) compressedSize = z64.compressedSize;
      if (z64.localHeaderOffset !== undefined) localHeaderOffset = z64.localHeaderOffset;
    }

    entries.push({
      fileName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      externalAttr,
      localHeaderOffset,
    });
    pos = nextPos;
  }

  return entries;
}

const MAX_ZIP_ENTRIES = 20_000;
const MAX_ZIP_ENTRY_BYTES = 512 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 1024 * 1024 * 1024;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const MAX_SHASUMS256_BYTES = 1024 * 1024;

export async function computeFileSha256(filePath: string, signal?: AbortSignal): Promise<string> {
  checkExportAbort(signal);
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);
  try {
    for await (const chunk of stream) {
      checkExportAbort(signal);
      hash.update(chunk);
    }
  } finally {
    stream.destroy();
  }
  checkExportAbort(signal);
  return hash.digest('hex');
}

export function parseElectronShasums256(shasumsText: string, archiveFileName: string): string | null {
  if (typeof shasumsText !== 'string' || !archiveFileName) return null;
  const lines = shasumsText.split(/\r?\n/);
  let matchedHex: string | null = null;
  for (const line of lines) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (!m) continue;
    if (m[2].trim() === archiveFileName) {
      const hex = m[1].toLowerCase();
      if (matchedHex !== null && matchedHex !== hex) {
        return null;
      }
      matchedHex = hex;
    }
  }
  return matchedHex;
}

export async function fetchExpectedElectronSha256(
  version: string,
  platform: ElectronTargetPlatform,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_RUNTIME_STALL_TIMEOUT_MS
): Promise<string> {
  checkExportAbort(signal);
  const archiveFileName = `electron-v${version}-${platform}.zip`;
  const shasumsUrl = `https://github.com/electron/electron/releases/download/v${version}/SHASUMS256.txt`;
  const abortController = new AbortController();
  const onParentAbort = () => abortController.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => abortController.abort(), Math.max(1000, timeoutMs));
  const abortRace = createAbortRacePromise(abortController.signal);
  try {
    const resp = await Promise.race([
      fetchFn(shasumsUrl, { signal: abortController.signal }),
      abortRace.promise,
    ]);
    if (typeof resp.url === 'string' && resp.url.trim()) {
      let finalProto = '';
      try {
        finalProto = new URL(resp.url).protocol;
      } catch {
        finalProto = '';
      }
      if (finalProto !== 'https:') {
        await resp.body?.cancel?.().catch(() => {});
        throw createDownloadError(
          `SHASUMS256.txt 리디렉트 프로토콜이 안전하지 않습니다(${resp.url}).`,
          { retryable: false }
        );
      }
    }
    if (!resp.ok) {
      await resp.body?.cancel?.().catch(() => {});
      throw createDownloadError(
        `Electron 런타임 SHASUMS256.txt 조회 실패(HTTP ${resp.status})`,
        { retryable: resp.status >= 500 || resp.status === 429 }
      );
    }
    const declaredLength = parseContentLength(resp.headers);
    if (declaredLength !== null && declaredLength > MAX_SHASUMS256_BYTES) {
      await resp.body?.cancel?.().catch(() => {});
      throw createDownloadError('SHASUMS256.txt 응답 크기가 허용 한도를 초과했습니다.', { retryable: false });
    }
    let text: string;
    if (resp.body && typeof resp.body.getReader === 'function') {
      const reader = resp.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      let completed = false;
      try {
        while (true) {
          checkExportAbort(signal);
          const { done, value } = await Promise.race([reader.read(), abortRace.promise]);
          if (done) {
            completed = true;
            break;
          }
          if (value) {
            totalBytes += value.byteLength;
            if (totalBytes > MAX_SHASUMS256_BYTES) {
              throw createDownloadError('SHASUMS256.txt 응답 크기가 허용 한도를 초과했습니다.', { retryable: false });
            }
            chunks.push(value);
          }
        }
      } finally {
        if (!completed) {
          await reader.cancel().catch(() => {});
        }
        reader.releaseLock?.();
      }
      text = Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8');
    } else {
      text = await Promise.race([resp.text(), abortRace.promise]);
      if (Buffer.byteLength(text, 'utf8') > MAX_SHASUMS256_BYTES) {
        throw createDownloadError('SHASUMS256.txt 응답 크기가 허용 한도를 초과했습니다.', { retryable: false });
      }
    }
    const expected = parseElectronShasums256(text, archiveFileName);
    if (!expected) {
      throw createDownloadError(
        `SHASUMS256.txt에서 ${archiveFileName} 체크섬을 찾을 수 없습니다.`,
        { retryable: false }
      );
    }
    return expected;
  } catch (err) {
    checkExportAbort(signal);
    if ((err as DownloadError)?.code === 'RUNTIME_DOWNLOAD_FAILED') throw err;
    throw createDownloadError(
      `Electron 런타임 SHA-256 체크섬 조회 중 오류: ${err instanceof Error ? err.message : String(err)}`,
      { retryable: true, cause: err }
    );
  } finally {
    abortRace.cleanup();
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

export async function verifyRuntimeArchiveSha256(
  filePath: string,
  expectedHex: string,
  signal?: AbortSignal
): Promise<void> {
  const normalizedExpected = typeof expectedHex === 'string' ? expectedHex.trim().toLowerCase() : '';
  if (!SHA256_HEX_RE.test(normalizedExpected)) {
    throw createDownloadError('유효하지 않은 SHA-256 체크섬 형식입니다.', { retryable: false });
  }
  const actualHex = await computeFileSha256(filePath, signal);
  const a = Buffer.from(actualHex, 'hex');
  const b = Buffer.from(normalizedExpected, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw createDownloadError(
      `Electron 런타임 아카이브 SHA-256 무결성 검증 실패(기대 ${normalizedExpected.slice(0, 12)}..., 실제 ${actualHex.slice(0, 12)}...)`,
      { retryable: false }
    );
  }
}

function createByteLimitTransform(
  entryLimit: number,
  remainingTotalLimit: number,
  entryName: string,
  onBytes: (n: number) => void
): Transform {
  let entryBytes = 0;
  let totalBytesAdded = 0;
  return new Transform({
    transform(chunk, _encoding, callback) {
      const len = Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
      entryBytes += len;
      totalBytesAdded += len;
      if (entryBytes > entryLimit) {
        callback(
          createDownloadError(
            `ZIP 엔트리 압축 해제 크기가 상한(${entryLimit}B)을 초과했습니다(${entryName}).`,
            { retryable: false }
          )
        );
        return;
      }
      if (totalBytesAdded > remainingTotalLimit) {
        callback(
          createDownloadError(
            `ZIP 전체 압축 해제 크기가 상한을 초과했습니다(${entryName}).`,
            { retryable: false }
          )
        );
        return;
      }
      onBytes(len);
      callback(null, chunk);
    },
  });
}

export async function extractZipFileToDir(
  zipFilePath: string,
  stagingDir: string,
  options: {
    signal?: AbortSignal;
    overallDeadline: number;
    overallTimeoutMs: number;
    maxEntries?: number;
    maxEntryBytes?: number;
    maxTotalBytes?: number;
  }
): Promise<void> {
  const { signal, overallDeadline, overallTimeoutMs } = options;
  const maxEntries = options.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxEntryBytes = options.maxEntryBytes ?? MAX_ZIP_ENTRY_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_ZIP_TOTAL_BYTES;
  await fs.promises.mkdir(stagingDir, { recursive: true, mode: 0o700 });
  const fh = await fs.promises.open(zipFilePath, 'r');

  try {
    const stat = await fh.stat();
    const entries = await readZipCentralDirectory(fh, stat.size, maxEntries);
    if (entries.length > maxEntries) {
      throw createDownloadError(
        `ZIP 엔트리 개수(${entries.length})가 허용 상한(${maxEntries})을 초과했습니다.`,
        { retryable: false }
      );
    }
    const lfhBuf = Buffer.alloc(30);
    let totalExtractedBytes = 0;
    const createdSymlinks: string[] = [];
    const seenLowerFiles = new Set<string>();
    const seenLowerDirs = new Set<string>();

    for (const entry of entries) {
      checkExportAbort(signal);
      if (Date.now() > overallDeadline) {
        throw createDownloadError(
          `Electron 런타임 압축 해제 중 전체 제한 시간(${overallTimeoutMs}ms)을 초과했습니다.`,
          { retryable: false }
        );
      }

      const rawRel = entry.fileName.replace(/\\/g, '/');
      if (!rawRel || /[\u0000-\u001f\u007f]/.test(rawRel) || rawRel.startsWith('/') || /^[a-zA-Z]:/.test(rawRel)) {
        throw createDownloadError(`안전하지 않은 ZIP 엔트리 경로입니다(${entry.fileName}).`, { retryable: false });
      }
      const relSegments = rawRel.split('/').filter(Boolean);
      for (const seg of relSegments) {
        if (seg === '.' || seg === '..' || /^(con|prn|aux|nul|conin\$|conout\$|com[0-9]|lpt[0-9])(\.|$)/i.test(seg) || /^(con|prn|aux|nul|clock\$|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])(\s*\.|$)/i.test(seg) || seg.includes(':') || /[ .]$/.test(seg)) {
          throw createDownloadError(`안전하지 않은 ZIP 엔트리 세그먼트입니다(${entry.fileName}).`, { retryable: false });
        }
      }
      const normalizedRel = relSegments.join('/');
      const dest = path.resolve(stagingDir, normalizedRel);
      const resolvedStaging = path.resolve(stagingDir);
      if (!isStrictChildPath(resolvedStaging, dest)) {
        throw createDownloadError(`ZIP 경로 탈출이 감지되었습니다(${entry.fileName}).`, { retryable: false });
      }
      const unixFileType = (entry.externalAttr >>> 16) & 0o170000;
      const isDirectory =
        rawRel.endsWith('/') ||
        unixFileType === 0o040000 ||
        ((entry.externalAttr & 0x10) !== 0 && entry.compressedSize === 0 && entry.uncompressedSize === 0);

      // CDK-R61-03: classify using computed isDirectory and record implicit ancestor dirs against seenLowerFiles
      const canonicalRel = path.relative(resolvedStaging, dest).replace(/\\/g, '/').toLowerCase();
      if (canonicalRel) {
        const canonicalSegments = canonicalRel.split('/').filter(Boolean);
        let ancestorRel = '';
        for (let segIdx = 0; segIdx < canonicalSegments.length - 1; segIdx += 1) {
          ancestorRel = ancestorRel ? `${ancestorRel}/${canonicalSegments[segIdx]}` : canonicalSegments[segIdx];
          if (seenLowerFiles.has(ancestorRel)) {
            throw createDownloadError(`ZIP 대소문자 충돌 엔트리가 감지되었습니다(${entry.fileName}).`, { retryable: false });
          }
          seenLowerDirs.add(ancestorRel);
        }
        if (isDirectory) {
          if (seenLowerFiles.has(canonicalRel)) {
            throw createDownloadError(`ZIP 대소문자 충돌 엔트리가 감지되었습니다(${entry.fileName}).`, { retryable: false });
          }
          seenLowerDirs.add(canonicalRel);
        } else {
          if (seenLowerFiles.has(canonicalRel) || seenLowerDirs.has(canonicalRel)) {
            throw createDownloadError(`ZIP 대소문자 충돌 엔트리가 감지되었습니다(${entry.fileName}).`, { retryable: false });
          }
          seenLowerFiles.add(canonicalRel);
        }
      }
      // Verify no existing ancestor directory inside stagingDir is a symlink
      {
        const relParts = path.relative(resolvedStaging, path.dirname(dest)).split(path.sep).filter(Boolean);
        let ancestor = resolvedStaging;
        for (const part of relParts) {
          ancestor = path.join(ancestor, part);
          try {
            if (fs.lstatSync(ancestor).isSymbolicLink()) {
              throw createDownloadError(`ZIP 심볼릭 링크 상위 경로가 감지되었습니다(${entry.fileName}).`, { retryable: false });
            }
          } catch (lstatErr) {
            if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
              throw lstatErr;
            }
            break;
          }
        }
      }

      if (isDirectory) {
        try {
          if (fs.lstatSync(dest).isSymbolicLink()) {
            throw createDownloadError(`ZIP 심볼릭 링크 디렉터리 충돌이 감지되었습니다(${entry.fileName}).`, { retryable: false });
          }
        } catch (lstatErr) {
          if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            throw lstatErr;
          }
        }
        await fs.promises.mkdir(dest, { recursive: true });
        continue;
      }

      await fs.promises.mkdir(path.dirname(dest), { recursive: true });

      const { bytesRead } = await fh.read(lfhBuf, 0, 30, entry.localHeaderOffset);
      if (bytesRead < 30 || lfhBuf.readUInt32LE(0) !== 0x04034b50) {
        throw createDownloadError(
          `손상된 ZIP 로컬 헤더입니다(${entry.fileName}).`
        );
      }
      const lfhNameLen = lfhBuf.readUInt16LE(26);
      const lfhExtraLen = lfhBuf.readUInt16LE(28);
      const dataStart = entry.localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
      if (dataStart + entry.compressedSize > stat.size) {
        throw createDownloadError(
          `손상된 ZIP 엔트리 범위입니다(${entry.fileName}).`
        );
      }

      const isSymlink = process.platform !== 'win32' && unixFileType === 0o120000;
      if (isSymlink) {
        const MAX_SYMLINK_TARGET_BYTES = 4096;
        if (entry.compressedSize > MAX_SYMLINK_TARGET_BYTES) {
          throw createDownloadError(`ZIP 심볼릭 링크 크기가 허용 한도를 초과했습니다(${entry.fileName}).`, { retryable: false });
        }
        const rawBuf = Buffer.alloc(entry.compressedSize);
        if (entry.compressedSize > 0) {
          await fh.read(rawBuf, 0, entry.compressedSize, dataStart);
        }
        const targetBuf =
          entry.compressionMethod === 0
            ? rawBuf
            : entry.compressionMethod === 8
              ? zlib.inflateRawSync(rawBuf, { maxOutputLength: MAX_SYMLINK_TARGET_BYTES })
              : null;
        if (!targetBuf) {
          throw createDownloadError(
            `지원하지 않는 ZIP 압축 방식(${entry.compressionMethod}): ${entry.fileName}`
          );
        }
        const linkTarget = targetBuf.toString('utf8');
        if (!linkTarget || linkTarget.includes('\0') || path.isAbsolute(linkTarget)) {
          throw createDownloadError(`안전하지 않은 ZIP 심볼릭 링크 대상입니다(${entry.fileName}).`, { retryable: false });
        }
        const resolvedLinkTarget = path.resolve(path.dirname(dest), linkTarget);
        if (resolvedLinkTarget !== resolvedStaging && !resolvedLinkTarget.startsWith(resolvedStaging + path.sep)) {
          throw createDownloadError(`ZIP 심볼릭 링크 경로 탈출이 감지되었습니다(${entry.fileName}).`, { retryable: false });
        }
        // Guard against relative symlink chains traversing through another symlink out of stagingDir.
        const rawSegments = linkTarget.split(/[\/]+/).filter(Boolean);
        let walkCur = path.dirname(dest);
        for (const seg of rawSegments) {
          walkCur = path.resolve(walkCur, seg);
          try {
            const realCur = fs.realpathSync(walkCur);
            const realStaging = fs.realpathSync(resolvedStaging);
            if (realCur !== realStaging && !realCur.startsWith(realStaging + path.sep)) {
              throw createDownloadError(`ZIP 심볼릭 링크 연쇄 경로 탈출이 감지되었습니다(${entry.fileName}).`, { retryable: false });
            }
            walkCur = realCur;
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
          }
        }
        try {
          await fs.promises.unlink(dest);
        } catch {
          // ignore if not exists
        }
        await fs.promises.symlink(linkTarget, dest);
        createdSymlinks.push(dest);
        continue;
      }

      if (entry.compressedSize !== 0 && entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
        throw createDownloadError(
          `지원하지 않는 ZIP 압축 방식(${entry.compressionMethod}): ${entry.fileName}`
        );
      }

      // CDK-R69-01: open the destination ONCE with O_NOFOLLOW (never follow a symlink swapped in after lstat)
      // and verify via fstatSync that the descriptor is a regular single-link file before writing bytes.
      let destFd: number;
      try {
        destFd = fs.openSync(
          dest,
          fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW ?? 0),
          0o600
        );
      } catch (openErr) {
        const openCode = (openErr as NodeJS.ErrnoException)?.code;
        if (openCode === 'ELOOP' || openCode === 'EMLINK') {
          throw createDownloadError(`ZIP 항목 대상이 심볼릭 링크입니다(${entry.fileName}).`, { retryable: false });
        }
        throw openErr;
      }
      let streamOwnsDestFd = false;
      try {
        const destFstat = fs.fstatSync(destFd);
        if (!destFstat.isFile() || destFstat.nlink !== 1) {
          throw createDownloadError(
            `ZIP 항목 대상이 안전한 일반 파일이 아닙니다(${entry.fileName}).`,
            { retryable: false }
          );
        }
        if (entry.compressedSize !== 0) {
          const readStream = fs.createReadStream(zipFilePath, {
            start: dataStart,
            end: dataStart + entry.compressedSize - 1,
          });
          const writeStream = fs.createWriteStream('', { fd: destFd, autoClose: true });
          streamOwnsDestFd = true;
          const limiter = createByteLimitTransform(
            maxEntryBytes,
            maxTotalBytes - totalExtractedBytes,
            entry.fileName,
            (n) => {
              totalExtractedBytes += n;
            }
          );
          const pipeOpts = signal ? { signal } : undefined;
          if (entry.compressionMethod === 0) {
            await (pipeOpts ? pipeline(readStream, limiter, writeStream, pipeOpts) : pipeline(readStream, limiter, writeStream));
          } else {
            await (pipeOpts
              ? pipeline(readStream, zlib.createInflateRaw(), limiter, writeStream, pipeOpts)
              : pipeline(readStream, zlib.createInflateRaw(), limiter, writeStream));
          }
        }
      } finally {
        if (!streamOwnsDestFd) {
          try {
            fs.closeSync(destFd);
          } catch {
            // ignore close error
          }
        }
      }

      const unixPerms = (entry.externalAttr >>> 16) & 0o777;
      if (process.platform !== 'win32' && unixPerms !== 0) {
        try {
          await fs.promises.chmod(dest, unixPerms);
        } catch {
          // ignore chmod error
        }
      }
    }
    if (createdSymlinks.length > 0) {
      const realStaging = fs.realpathSync(path.resolve(stagingDir));
      const resolveSymlinkChainSafe = (startPath: string): string => {
        let cur = path.resolve(startPath);
        for (let hops = 0; hops < 40; hops += 1) {
          try {
            return fs.realpathSync(cur);
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
          }
          let lst: fs.Stats | null = null;
          try {
            lst = fs.lstatSync(cur);
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
          }
          if (lst && lst.isSymbolicLink()) {
            const target = fs.readlinkSync(cur);
            cur = path.resolve(path.dirname(cur), target);
            continue;
          }
          const tail: string[] = [];
          let probe = cur;
          while (true) {
            try {
              const realBase = fs.realpathSync(probe);
              return tail.length > 0 ? path.resolve(realBase, ...tail.reverse()) : realBase;
            } catch (err) {
              if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
              const parent = path.dirname(probe);
              if (parent === probe) return cur;
              tail.push(path.basename(probe));
              probe = parent;
            }
          }
        }
        throw createDownloadError(
          `ZIP 심볼릭 링크 연쇄 깊이가 한도를 초과했습니다(${path.relative(stagingDir, startPath)}).`,
          { retryable: false }
        );
      };
      for (const linkPath of createdSymlinks) {
        const resolved = resolveSymlinkChainSafe(linkPath);
        if (resolved !== realStaging && !resolved.startsWith(realStaging + path.sep)) {
          throw createDownloadError(
            `ZIP 심볼릭 링크 연쇄 경로 탈출이 감지되었습니다(${path.relative(stagingDir, linkPath)}).`,
            { retryable: false }
          );
        }
      }
    }
  } finally {
    await fh.close();
  }
}

interface InFlightRuntimeDownload {
  promise: Promise<string>;
  controller: AbortController;
  waiters: number;
  skipChecksumVerification: boolean;
  expectedSha256: string;
  fetchFn: typeof fetch | undefined;
  shasumsFetchFn: typeof fetch | undefined;
}

const inFlightRuntimeDownloads = new Map<string, InFlightRuntimeDownload>();

async function ensureCachedRuntime(
  platform: ElectronTargetPlatform,
  signal?: AbortSignal,
  downloadOpts?: ElectronRuntimeDownloadOptions
): Promise<string> {
  checkExportAbort(signal);
  const skipChecksum = Boolean(downloadOpts?.skipChecksumVerification);
  const expectedSha256 = (downloadOpts?.expectedSha256 ?? '').trim().toLowerCase();
  const key = `${platform}:${skipChecksum ? 'skip' : 'verify'}:${expectedSha256}`;
  let record = inFlightRuntimeDownloads.get(key);
  if (
    record &&
    (record.fetchFn !== downloadOpts?.fetchFn || record.shasumsFetchFn !== downloadOpts?.shasumsFetchFn)
  ) {
    // Do not coalesce across custom injected fetchers.
    return await ensureCachedRuntimeInner(platform, signal, downloadOpts);
  }
  if (!record) {
    const controller = new AbortController();
    const created: InFlightRuntimeDownload = {
      promise: Promise.resolve(''),
      controller,
      waiters: 0,
      skipChecksumVerification: skipChecksum,
      expectedSha256,
      fetchFn: downloadOpts?.fetchFn,
      shasumsFetchFn: downloadOpts?.shasumsFetchFn,
    };
    created.promise = ensureCachedRuntimeInner(platform, controller.signal, downloadOpts).finally(() => {
      if (inFlightRuntimeDownloads.get(key) === created) {
        inFlightRuntimeDownloads.delete(key);
      }
    });
    inFlightRuntimeDownloads.set(key, created);
    record = created;
  }

  record.waiters += 1;
  let detached = false;
  const detachWaiter = (abortIfLast: boolean): boolean => {
    if (detached) return false;
    detached = true;
    record!.waiters = Math.max(0, record!.waiters - 1);
    if (abortIfLast && record!.waiters === 0 && !record!.controller.signal.aborted) {
      if (inFlightRuntimeDownloads.get(key) === record) {
        inFlightRuntimeDownloads.delete(key);
      }
      record!.controller.abort();
      return true;
    }
    return false;
  };

  if (!signal) {
    try {
      return await record.promise;
    } finally {
      detachWaiter(false);
    }
  }

  return await new Promise<string>((resolve, reject) => {
    let settled = false;
    const rejectAborted = () => {
      if (settled) return;
      settled = true;
      try {
        checkExportAbort(signal);
      } catch (err) {
        reject(err);
        return;
      }
      const e = new Error('내보내기가 취소되었습니다.') as NodeJS.ErrnoException;
      e.name = 'AbortError';
      e.code = 'EXPORT_ABORTED';
      reject(e);
    };
    const onAbort = () => {
      const abortedUnderlying = detachWaiter(true);
      if (abortedUnderlying) {
        // Wait for ensureCachedRuntimeInner's finally block to unlink partial temp downloads
        // before rejecting the last waiter.
        record!.promise.then(rejectAborted, rejectAborted);
      } else {
        rejectAborted();
      }
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    record!.promise.then(
      (dir) => {
        signal.removeEventListener('abort', onAbort);
        detachWaiter(false);
        if (!settled) {
          settled = true;
          resolve(dir);
        }
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        detachWaiter(false);
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    );
  });
}

function pathPresentNoFollow(targetPath: string): boolean {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code !== 'ENOENT';
  }
}

async function ensureCachedRuntimeInner(
  platform: ElectronTargetPlatform,
  signal?: AbortSignal,
  downloadOpts?: ElectronRuntimeDownloadOptions
): Promise<string> {
  const cacheParentDir = path.resolve(getRuntimeCacheDir());
  const cachePlatformDir = path.resolve(cacheParentDir, platform);
  const fsRetryOpts: FsRetryOptions = {
    attempts: downloadOpts?.fsRetryAttempts ?? DEFAULT_FS_RETRY_ATTEMPTS,
    delayMs: downloadOpts?.fsRetryDelayMs ?? DEFAULT_FS_RETRY_DELAY_MS,
    signal,
  };

  if (validateElectronRuntimeDir(cachePlatformDir, platform).valid) {
    return cachePlatformDir;
  }

  if (pathPresentNoFollow(cachePlatformDir)) {
    await removePathWithRetry(cachePlatformDir, fsRetryOpts);
  }

  checkExportAbort(signal);

  const uniqueToken = `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const stagingName = `${platform}.staging-${uniqueToken}`;
  const tempZipName = `${platform}.download-${uniqueToken}.zip`;
  const backupName = `${platform}.backup-${uniqueToken}`;
  const stagingDir = path.join(cacheParentDir, stagingName);
  const tempZipPath = path.join(cacheParentDir, tempZipName);
  const releaseStaging = registerActiveStagingEntry(stagingName);
  const releaseTempZip = registerActiveStagingEntry(tempZipName);
  // CDK-R62-03: register cacheBackupDir in activeStagingEntries so concurrent stale cleanup cannot delete an in-flight rollback backup
  const releaseBackup = registerActiveStagingEntry(backupName);

  await cleanupStaleStagingEntries(
    cacheParentDir,
    platform,
    new Set([stagingName, tempZipName, backupName]),
    fsRetryOpts
  );

  const stallTimeoutMs = Math.max(1, downloadOpts?.stallTimeoutMs ?? DEFAULT_RUNTIME_STALL_TIMEOUT_MS);
  const overallTimeoutMs = Math.max(
    stallTimeoutMs,
    downloadOpts?.overallTimeoutMs ?? DEFAULT_RUNTIME_OVERALL_TIMEOUT_MS
  );
  const maxRetries = Math.max(0, downloadOpts?.maxRetries ?? DEFAULT_RUNTIME_MAX_RETRIES);
  const retryBaseDelayMs = Math.max(0, downloadOpts?.retryBaseDelayMs ?? DEFAULT_RUNTIME_RETRY_BASE_DELAY_MS);
  const overallDeadline = Date.now() + overallTimeoutMs;
  const fetchFn = resolveRuntimeFetch(downloadOpts?.fetchFn);

  const downloadUrl = `https://github.com/electron/electron/releases/download/v${DEFAULT_ELECTRON_VERSION}/electron-v${DEFAULT_ELECTRON_VERSION}-${platform}.zip`;

  try {
    await downloadRuntimeArchiveToFile(downloadUrl, tempZipPath, {
      fetchFn,
      stallTimeoutMs,
      overallDeadline,
      overallTimeoutMs,
      maxRetries,
      retryBaseDelayMs,
      signal,
      fsRetryOpts,
    });

    checkExportAbort(signal);

    if (downloadOpts?.expectedSha256) {
      await verifyRuntimeArchiveSha256(tempZipPath, downloadOpts.expectedSha256, signal);
    } else if (!downloadOpts?.skipChecksumVerification && (!downloadOpts?.fetchFn || downloadOpts?.shasumsFetchFn)) {
      const shasumsFetch = downloadOpts?.shasumsFetchFn ?? fetchFn;
      let expectedHex = '';
      let lastShaErr: unknown;
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        checkExportAbort(signal);
        const remainingMs = overallDeadline - Date.now();
        if (remainingMs <= 0) {
          throw createDownloadError('Electron 런타임 SHA-256 체크섬 조회 시간이 초과되었습니다.', { retryable: false });
        }
        try {
          expectedHex = await fetchExpectedElectronSha256(
            DEFAULT_ELECTRON_VERSION,
            platform,
            shasumsFetch,
            signal,
            Math.min(stallTimeoutMs, Math.max(1000, remainingMs))
          );
          lastShaErr = undefined;
          break;
        } catch (err) {
          checkExportAbort(signal);
          lastShaErr = err;
          const retryable = Boolean((err as DownloadError)?.retryable);
          if (!retryable || attempt >= maxRetries) {
            throw err;
          }
          const backoffMs = Math.min(retryBaseDelayMs * Math.pow(2, attempt), Math.max(0, overallDeadline - Date.now()));
          if (backoffMs > 0) {
            await sleepWithAbort(backoffMs, signal);
          }
        }
      }
      if (lastShaErr) throw lastShaErr;
      await verifyRuntimeArchiveSha256(tempZipPath, expectedHex, signal);
    }

    checkExportAbort(signal);

    await extractZipFileToDir(tempZipPath, stagingDir, {
      signal,
      overallDeadline,
      overallTimeoutMs,
      maxEntries: downloadOpts?.maxZipEntries,
      maxEntryBytes: downloadOpts?.maxZipEntryBytes,
      maxTotalBytes: downloadOpts?.maxZipTotalBytes,
    });

    const stagingCheck = validateElectronRuntimeDir(stagingDir, platform);
    if (!stagingCheck.valid) {
      throw createDownloadError(
        `다운로드한 Electron ${platform} 런타임 검증 실패: ${stagingCheck.reason ?? '손상되었거나 불완전한 아카이브입니다.'}`,
        { retryable: false }
      );
    }

    const cacheBackupDir = path.join(cacheParentDir, backupName);
    let movedCacheToBackup = false;
    let promotedCache = false;
    await fs.promises.mkdir(path.dirname(cachePlatformDir), { recursive: true });
    try {
      if (pathPresentNoFollow(cachePlatformDir)) {
        await renamePathWithRetry(cachePlatformDir, cacheBackupDir, fsRetryOpts);
        movedCacheToBackup = true;
      }
      await renamePathWithRetry(stagingDir, cachePlatformDir, fsRetryOpts);
      promotedCache = true;
      if (movedCacheToBackup) {
        await removePathWithRetry(cacheBackupDir, {
          attempts: fsRetryOpts.attempts,
          delayMs: fsRetryOpts.delayMs,
        }).catch(() => {});
      }
    } catch (swapErr) {
      if (movedCacheToBackup && !promotedCache && !pathPresentNoFollow(cachePlatformDir)) {
        await renamePathWithRetry(cacheBackupDir, cachePlatformDir, {
          attempts: fsRetryOpts.attempts,
          delayMs: fsRetryOpts.delayMs,
        }).catch(() => {});
      }
      throw swapErr;
    }
  } catch (err) {
    await removePathWithRetry(stagingDir, {
      attempts: fsRetryOpts.attempts,
      delayMs: fsRetryOpts.delayMs,
    }).catch(() => {
      // ignore cleanup error
    });
    if (pathPresentNoFollow(cachePlatformDir) && !validateElectronRuntimeDir(cachePlatformDir, platform).valid) {
      await removePathWithRetry(cachePlatformDir, {
        attempts: fsRetryOpts.attempts,
        delayMs: fsRetryOpts.delayMs,
      }).catch(() => {
        // ignore cleanup error
      });
    }
    throw err;
  } finally {
    await removePathWithRetry(tempZipPath, {
      attempts: fsRetryOpts.attempts,
      delayMs: fsRetryOpts.delayMs,
    }).catch(() => {
      // ignore temp zip cleanup error
    });
    releaseStaging();
    releaseTempZip();
    releaseBackup();
  }

  return cachePlatformDir;
}

/**
 * Cross-platform Electron Exporter (Windows / macOS / Linux).
 * Supports both instant cached native binary packaging (with optional on-demand runtime download)
 * and lightweight cross-platform app bundle ZIP output.
 */
const FORBIDDEN_NPM_DEP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_NPM_PKG_NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const UNSAFE_NPM_VER_SCHEME_RE =
  /^(?:file|link|git(?:\+[a-z0-9+.-]+)?|github|gitlab|bitbucket|gist|https?|ftp|ssh|workspace|portal|patch|exec|catalog|npm|jsr):/i;
const UNSAFE_NPM_VER_PATH_OR_SHORTHAND_RE = /(?:[\/\\:#]|^\.\.?$|^~[\/\\])/;

export function isSafeNpmDepEntry(pkg: string, ver: string): boolean {
  if (!pkg || !ver || ver.length > 64 || FORBIDDEN_NPM_DEP_KEYS.has(pkg)) return false;
  if (!SAFE_NPM_PKG_NAME_RE.test(pkg) || pkg.includes('..')) return false;
  if (/[\u0000-\u001f\u007f]/.test(ver) || UNSAFE_NPM_VER_SCHEME_RE.test(ver)) return false;
  if (UNSAFE_NPM_VER_PATH_OR_SHORTHAND_RE.test(ver)) return false;
  return true;
}

export function parseNpmDependencies(
  tsCode: string,
  explicit?: Record<string, string>
): Record<string, string> {
  const deps: Record<string, string> = Object.create(null);
  if (explicit && typeof explicit === 'object') {
    for (const [k, v] of Object.entries(explicit)) {
      const pkg = k.trim();
      const ver = typeof v === 'string' ? v.trim() : '';
      if (isSafeNpmDepEntry(pkg, ver)) deps[pkg] = ver;
    }
  }
  const regex = /^\s*\/\/\s*@codock-npm:\s*(@?[a-z0-9._\-/]+)@([^\s]+)\s*$/gim;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(tsCode)) !== null) {
    const pkg = match[1].trim();
    const ver = match[2].trim();
    if (isSafeNpmDepEntry(pkg, ver)) deps[pkg] = ver;
  }
  return { ...deps };
}

export async function exportElectronApp(
  project: ExporterProjectInput,
  platforms: ElectronTargetPlatform[],
  outDir: string,
  autoDownloadRuntime = false,
  opts?: ElectronExportOptions
): Promise<ExporterResult[]> {
  try {
    checkExportAbort(opts?.signal);

    const projectKind = (project.meta as { projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web' }).projectKind;
    const targetCheck = canExportTarget(projectKind, 'electron', { useNodeJs: Boolean((project.meta as { useNodeJs?: boolean }).useNodeJs) });
    if (!targetCheck.allowed) {
      return [
        {
          ok: false,
          target: 'electron',
          errorCode: 'UNSUPPORTED_TARGET',
          message: targetCheck.reason ?? '현재 프로젝트 유형에서는 Electron 앱을 내보낼 수 없습니다.',
        },
      ];
    }

    const emptyCheck = checkEmptyProject(project);
    if (emptyCheck.empty && opts?.rejectEmpty) {
      return [
        {
          ok: false,
          target: 'electron',
          errorCode: 'EMPTY_PROJECT',
          message: emptyCheck.reason ?? '빈 프로젝트는 내보낼 수 없습니다.',
        },
      ];
    }

    if (opts?.enforceDualRuntime !== false) {
      const dualReport = analyzeDualRuntimeCompliance(project.tsCode);
      if (!dualReport.compliant) {
        return [
          {
            ok: false,
            target: 'electron',
            errorCode: 'DUAL_RUNTIME_REQUIRED',
            message: dualReport.summaryKo,
          },
        ];
      }
    }

    const safeId = sanitizeExportFilename(project.meta.id || 'codock-app', 'codock-app');
    const hasSurfaces = Boolean(project.surfaces);
    const mainProj = hasSurfaces ? extractMainOnlyProject(project) : project;
    const { html, css, js } = buildWebBundleFiles({
      id: safeId,
      name: project.meta.name,
      projectKind: (project.meta as { projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web' }).projectKind,
      uiJson: mainProj.uiJson,
      tsCode: mainProj.tsCode,
      assets: project.assets,
      screens: hasSurfaces ? mainProj.surfaces?.screens : undefined,
    });

    const STANDALONE_META_CSP =
      "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https: http: ws: wss:; object-src 'none'; base-uri 'self'";
    const injectStandaloneCspMeta = (docHtml: string): string =>
      injectCspMetaSafe(docHtml, STANDALONE_META_CSP);
    const rawFinalHtml = project.customHtml?.trim()
      ? inlineAssetDataUris(
          injectWebTitlebar(
            /^\s*(?:<!doctype\s+html|<html\b)/i.test(project.customHtml)
              ? project.customHtml
              : `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeHtml(project.meta.name)}</title><link rel="stylesheet" href="./styles.css" /></head><body>${project.customHtml}<script src="./app.js"></script></body></html>`,
            project.meta.name,
            { isPreview: false }
          ),
          project.assets
        )
      : html;
    const finalHtml = injectStandaloneCspMeta(rawFinalHtml);
    const finalCss = inlineAssetDataUris(project.customCss?.trim() ? project.customCss : css, project.assets);
    const dependencies = parseNpmDependencies(project.tsCode, project.npmDependencies);
    const safeVersion = (project.meta.version || '0.1.0').split('.').slice(0, 3).join('.');

    const appPkgJson = JSON.stringify(
      {
        name: safeId,
        productName: project.meta.name,
        version: safeVersion,
        main: 'main.js',
        description: project.meta.description || 'Exported from Codock Studio',
        author: project.meta.author || 'Codock User',
        ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
      },
      null,
      2
    );

    const mainJs = buildStandaloneMainJs(project.meta.name);
    const preloadJs = buildStandalonePreloadJs();

    try {
      if (fs.lstatSync(outDir).isSymbolicLink()) {
        throw new Error('심볼릭 링크 출력 디렉터리에는 내보낼 수 없습니다.');
      }
    } catch (lstatErr: unknown) {
      if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') throw lstatErr;
    }
    fs.mkdirSync(outDir, { recursive: true });
    const results: ExporterResult[] = [];
    const fsRetryOpts: FsRetryOptions = {
      attempts: opts?.runtimeDownload?.fsRetryAttempts ?? DEFAULT_FS_RETRY_ATTEMPTS,
      delayMs: opts?.runtimeDownload?.fsRetryDelayMs ?? DEFAULT_FS_RETRY_DELAY_MS,
      signal: opts?.signal,
    };

    for (const rawPlatform of platforms) {
      const platform = normalizeElectronPlatform(rawPlatform);
      try {
        checkExportAbort(opts?.signal);
        if (!platform) {
          results.push({
            ok: false,
            target: 'electron',
            errorCode: 'INVALID_PLATFORM',
            message: `지원하지 않는 Electron 플랫폼입니다: ${String(rawPlatform)}`,
          });
          continue;
        }
        let cachePlatformDir = path.resolve(getRuntimeCacheDir(), platform);
        const cacheExists = pathPresentNoFollow(cachePlatformDir);
        const cacheValidation = validateElectronRuntimeDir(cachePlatformDir, platform);
        let hasCachedRuntime = cacheValidation.valid;
        const cacheWasInvalid = cacheExists && !cacheValidation.valid;
        const warnings: string[] = [];
        if (emptyCheck.empty && emptyCheck.reason) {
          warnings.push(emptyCheck.reason);
        }

        if (cacheWasInvalid) {
          try {
            await removePathWithRetry(cachePlatformDir, fsRetryOpts);
          } catch (rmErr) {
            if (autoDownloadRuntime) {
              results.push({
                ok: false,
                target: 'electron',
                errorCode: 'RUNTIME_DOWNLOAD_FAILED',
                message: `[${platform}] 손상된 Electron 런타임 캐시 삭제 실패: ${rmErr instanceof Error ? rmErr.message : String(rmErr)}`,
                warnings: warnings.length > 0 ? warnings : undefined,
              });
              continue;
            }
            // When autoDownloadRuntime is false, continue to bundle ZIP output
          }
        }

        if (!hasCachedRuntime && autoDownloadRuntime) {
          try {
            cachePlatformDir = await ensureCachedRuntime(
              platform,
              opts?.signal,
              opts?.runtimeDownload
            );
            hasCachedRuntime = true;
          } catch (err) {
            if ((err as NodeJS.ErrnoException)?.code === 'EXPORT_ABORTED') {
              throw err;
            }
            const reason = err instanceof Error ? err.message : String(err);
            results.push({
              ok: false,
              target: 'electron',
              errorCode: 'RUNTIME_DOWNLOAD_FAILED',
              message: `[${platform}] Electron 런타임 자동 다운로드 실패: ${reason}`,
              warnings: warnings.length > 0 ? warnings : undefined,
            });
            continue;
          }
        }

        if (hasCachedRuntime) {
          const resolvedOut = path.resolve(outDir);
          const targetDir = path.resolve(resolvedOut, `${safeId}-${platform}`);
          if (!isStrictChildPath(resolvedOut, targetDir)) {
            const err = new Error(`안전하지 않은 출력 경로입니다: ${targetDir}`) as NodeJS.ErrnoException;
            err.code = 'UNSAFE_PATH';
            throw err;
          }
          const swapToken = `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
          const stagingDir = `${targetDir}.staging-${swapToken}`;
          const backupDir = `${targetDir}.backup-${swapToken}`;
          let movedExistingToBackup = false;
          let promotedNew = false;
          try {
            await fs.promises.cp(cachePlatformDir, stagingDir, {
              recursive: true,
              verbatimSymlinks: true,
            });
            const appResDir =
              platform.startsWith('darwin-')
                ? path.join(stagingDir, 'Electron.app', 'Contents', 'Resources', 'app')
                : path.join(stagingDir, 'resources', 'app');

            await fs.promises.mkdir(appResDir, { recursive: true });
            await Promise.all([
              fs.promises.writeFile(path.join(appResDir, 'package.json'), appPkgJson),
              fs.promises.writeFile(path.join(appResDir, 'main.js'), mainJs),
              fs.promises.writeFile(path.join(appResDir, 'preload.js'), preloadJs),
              fs.promises.writeFile(path.join(appResDir, 'index.html'), finalHtml),
              fs.promises.writeFile(path.join(appResDir, 'styles.css'), finalCss),
              fs.promises.writeFile(path.join(appResDir, 'app.js'), js),
            ]);
            checkExportAbort(opts?.signal);
            try {
              const outSt = fs.lstatSync(outDir);
              if (outSt.isSymbolicLink()) {
                throw new Error('심볼릭 링크 출력 디렉터리에는 Electron 앱을 내보낼 수 없습니다.');
              }
            } catch (e) {
              if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') throw e;
            }
            let targetExists = false;
            try {
              const targetSt = fs.lstatSync(targetDir);
              if (targetSt.isSymbolicLink()) {
                throw new Error('심볼릭 링크 대상 경로에는 Electron 앱을 덮어쓸 수 없습니다.');
              }
              targetExists = true;
            } catch (e) {
              if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') throw e;
            }
            if (targetExists) {
              await renamePathWithRetry(targetDir, backupDir, fsRetryOpts);
              movedExistingToBackup = true;
            }
            await renamePathWithRetry(stagingDir, targetDir, fsRetryOpts);
            promotedNew = true;
            if (movedExistingToBackup) {
              await removePathWithRetry(backupDir, {
                attempts: fsRetryOpts.attempts,
                delayMs: fsRetryOpts.delayMs,
              }).catch(() => {
                // best-effort backup cleanup after successful promotion
              });
            }
          } catch (err) {
            const targetPresentNoFollow = pathPresentNoFollow(targetDir);
            if (movedExistingToBackup && !promotedNew && !targetPresentNoFollow) {
              await renamePathWithRetry(backupDir, targetDir, {
                attempts: fsRetryOpts.attempts,
                delayMs: fsRetryOpts.delayMs,
              }).catch(() => {
                // best-effort rollback
              });
            }
            await removePathWithRetry(stagingDir, {
              attempts: fsRetryOpts.attempts,
              delayMs: fsRetryOpts.delayMs,
            }).catch(() => {
              // ignore cleanup error
            });
            throw err;
          }

          results.push({
            ok: true,
            target: 'electron',
            outputPath: targetDir,
            message: `[${platform}] 실행 가능한 Electron 앱 폴더 빌드 완료`,
            warnings: warnings.length > 0 ? warnings : undefined,
          });
          continue;
        }

        const zip = new JSZip();
        const appFolder = zip.folder('app')!;
        appFolder.file('package.json', appPkgJson);
        appFolder.file('main.js', mainJs);
        appFolder.file('preload.js', preloadJs);
        appFolder.file('index.html', finalHtml);
        appFolder.file('styles.css', finalCss);
        appFolder.file('app.js', js);

        const downloadUrl = `https://github.com/electron/electron/releases/download/v${DEFAULT_ELECTRON_VERSION}/electron-v${DEFAULT_ELECTRON_VERSION}-${platform}.zip`;
        zip.file(
          'README_PACKAGING.md',
          `# ${project.meta.name} (${platform})\n\n` +
            `Codock Export 창에서 "Electron 런타임 자동 다운로드" 옵션을 켜면 바로 실행 가능한 앱 폴더를 생성할 수 있습니다.\n` +
            `캐시된 Electron 런타임이 손상되었거나 불완전한 경우에도 Export 창에서 "런타임 자동 다운로드"를 켜거나 아래 캐시 폴더를 삭제한 뒤 다시 내보내면 정상 복구됩니다.\n` +
            `수동 캐시 경로: ${cachePlatformDir}\n` +
            `런타임 URL: ${downloadUrl}\n`
        );

        checkExportAbort(opts?.signal);
        const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
        assertWithinBundleSizeLimit(buf.length, opts?.maxBundleBytes);
        checkExportAbort(opts?.signal);

        const { filePath: zipPath, renamed } = resolveCollisionSafePath(
          outDir,
          `${safeId}-electron-${platform}`,
          '.zip',
          { avoidCollision: opts?.avoidCollision }
        );
        writeBufferAtomic(zipPath, buf, opts?.signal);
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

        if (renamed) {
          warnings.push(`기존 파일과 이름이 충돌하여 '${path.basename(zipPath)}'(으)로 저장했습니다.`);
        }
        if (cacheWasInvalid) {
          warnings.push(
            `캐시된 Electron ${platform} 런타임이 손상되었거나 불완전하여 앱 번들 ZIP으로 출력했습니다(${cachePlatformDir} · 원인: ${cacheValidation.reason ?? '유효하지 않은 캐시'}). Export 창에서 '런타임 자동 다운로드'를 켜거나 해당 폴더를 삭제한 뒤 다시 내보내 주세요.`
          );
        } else {
          warnings.push(
            `Electron ${platform} 런타임 캐시가 없어 앱 번들 ZIP으로 출력했습니다. Export 창에서 '런타임 자동 다운로드'를 체크하면 즉시 실행 가능한 앱으로 패키징됩니다.`
          );
        }

        results.push({
          ok: true,
          target: 'electron',
          outputPath: zipPath,
          sha256,
          bytes: buf.length,
          message: `[${platform}] Electron 앱 번들 ZIP 생성 완료 (${(buf.length / 1024).toFixed(1)} KB)`,
          warnings,
        });
      } catch (err) {
        const info = classifyExportFsError(err);
        results.push({
          ok: false,
          target: 'electron',
          canceled: info.canceled,
          errorCode: info.code,
          message: `[${platform}] ${info.message}`,
        });
        if (info.canceled) {
          break;
        }
      }
    }

    return results;
  } catch (err) {
    const info = classifyExportFsError(err);
    return [
      {
        ok: false,
        target: 'electron',
        canceled: info.canceled,
        errorCode: info.code,
        message: info.message,
      },
    ];
  }
}
