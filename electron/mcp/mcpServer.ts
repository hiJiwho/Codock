import http, { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';
import { CloudflareTunnelManager, sanitizeTunnelStderrLine } from './tunnelManager';
import { exportWebBdm, type ExporterProjectInput } from '../exporters/webBdmExporter';
import { exportFlutterBdm } from '../exporters/flutterBdmExporter';
import {
  ALLOWED_ELECTRON_PLATFORMS,
  exportElectronApp,
  isAllowedElectronPlatform,
  type ElectronTargetPlatform,
} from '../exporters/electronExporter';
import { buildBdmManifest, normalizeProjectId, validateForStorePr } from '../../sdk/bdm-manifest';
import { canExportTarget } from '../../sdk/conversion-rules';
import { CODOCK_PROJECT_SCHEMA_VERSION, migrateAndSanitizeProject } from '../../sdk/project-resilience';
import { isValidCraftUiJson } from '../../sdk/ir-core';
import { redactNamedTunnelTokenInText } from '../../sdk/named-tunnel-config';
import { P2P_FORBIDDEN_KEYS, scanJsonDuplicateOrTooDeep } from '../../sdk/p2p-mcp-protocol';

export interface McpServerStatus {
  running: boolean;
  port: number | null;
  localUrl: string | null;
  tunnelUrl: string | null;
  tunnelRunning: boolean;
  token: string | null;
  workspaceDir: string | null;
  lastError?: string | null;
}

export interface StoredCodockProject extends ExporterProjectInput {
  blocksXml: string;
  dartCode: string;
  workspaceDir?: string;
}

const PROJECT_FILE = 'codock.project.json';

function createDefaultProject(workspaceDir: string): StoredCodockProject {
  const folderName = path.basename(workspaceDir) || 'my-bodock-app';
  const safeId = normalizeProjectId(folderName, { fallback: 'my-bodock-app' });
  const safeToastMessage = JSON.stringify(`${folderName} 준비 완료!`)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return {
    meta: {
      id: safeId,
      name: folderName,
      version: '0.1.0.0',
      author: 'Codock User',
      description: 'Created with Codock Studio',
      category: 'tools',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        isCanvas: true,
        props: { title: folderName, padding: 20 },
        nodes: [],
      },
    }),
    blocksXml: '',
    tsCode: `// Codock TypeScript Logic\ncodock.toast(${safeToastMessage}, 'info');\n`,
    dartCode: '',
    workspaceDir,
  };
}

const PROJECT_BACKUP_FILE = 'codock.project.json.bak';
const RECOVERY_SNAPSHOT_FILE = '.codock.recovery.json';

function writeFileAtomicSync(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  let createdTmp = false;
  try {
    fs.writeFileSync(tmpPath, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    createdTmp = true;
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    const errCode = (err as NodeJS.ErrnoException)?.code;
    if (createdTmp || (errCode && errCode !== 'EEXIST' && (errCode === 'ENOSPC' || errCode === 'EIO'))) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
    throw err;
  }
}

export const MAX_CORRUPT_QUARANTINE_FILES = 10;
const CORRUPT_QUARANTINE_PREFIX = 'codock.project.json.corrupt.';

export function pruneCorruptQuarantineFiles(
  workspaceDir: string,
  maxFiles = MAX_CORRUPT_QUARANTINE_FILES
): void {
  const cap = Number.isInteger(maxFiles) && maxFiles > 0 ? maxFiles : MAX_CORRUPT_QUARANTINE_FILES;
  let names: string[];
  try {
    names = fs.readdirSync(workspaceDir).filter((name) => name.startsWith(CORRUPT_QUARANTINE_PREFIX));
  } catch {
    return;
  }
  if (names.length <= cap) return;
  const entries = names
    .map((name) => {
      const fullPath = path.join(workspaceDir, name);
      let mtimeMs = 0;
      try {
        mtimeMs = fs.lstatSync(fullPath).mtimeMs;
      } catch {
        // evict unreadable entries first
      }
      return { name, fullPath, mtimeMs };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));

  while (entries.length > cap) {
    const oldest = entries.shift();
    if (!oldest) break;
    try {
      fs.unlinkSync(oldest.fullPath);
    } catch {
      // ignore cleanup error
    }
  }
}

const MAX_WORKSPACE_PROJECT_BYTES = 20 * 1024 * 1024;

function normalizePathForBoundary(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function readRegularFileUtf8(
  targetPath: string,
  allowedRootDir?: string,
  maxBytes = MAX_WORKSPACE_PROJECT_BYTES,
): string {
  // Windows Node does not define fs.constants.O_NOFOLLOW (evaluates to 0), so
  // explicitly reject symlinks via lstatSync and verify realpathSync stays within
  // the workspace root before opening, then verify fstatSync dev/ino after open.
  const lst = fs.lstatSync(targetPath, { bigint: true });
  if (lst.isSymbolicLink() || !lst.isFile()) {
    throw new Error(`Refusing to read non-regular or symlink file: ${path.basename(targetPath)}`);
  }
  const realTarget = fs.realpathSync(targetPath);
  const effectiveRoot = allowedRootDir ?? path.dirname(targetPath);
  const realRoot = fs.realpathSync(effectiveRoot);
  const normTarget = normalizePathForBoundary(realTarget);
  const normRoot = normalizePathForBoundary(realRoot);
  const rootPrefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`;
  if (!normTarget.startsWith(rootPrefix)) {
    throw new Error(`Refusing to read file outside workspace boundary: ${path.basename(targetPath)}`);
  }
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(targetPath, flags);
  try {
    const st = fs.fstatSync(fd, { bigint: true });
    if (!st.isFile() || (lst.ino !== 0n && (st.ino !== lst.ino || st.dev !== lst.dev))) {
      throw new Error(`Refusing to read non-regular or symlink file: ${path.basename(targetPath)}`);
    }
    if (st.size > BigInt(maxBytes)) {
      throw new Error(`Project file exceeds size limit (${maxBytes} bytes): ${path.basename(targetPath)}`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) {
        throw new Error(`Project file exceeds size limit (${maxBytes} bytes): ${path.basename(targetPath)}`);
      }
      chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, total).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

// CDK-R67-04: detect existing paths including dangling symlinks without following targets
function pathPresentNoFollow(targetPath: string): boolean {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch (err) {
    const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
    return code !== 'ENOENT';
  }
}

export function loadProjectFromDir(workspaceDir: string): StoredCodockProject {
  const filePath = path.join(workspaceDir, PROJECT_FILE);
  const backupPath = path.join(workspaceDir, PROJECT_BACKUP_FILE);
  const defaults = createDefaultProject(workspaceDir);

  if (pathPresentNoFollow(filePath)) {
    let primaryCorrupt = false;
    let primaryRawForQuarantine: string | null = null;
    try {
      const raw = readRegularFileUtf8(filePath, workspaceDir);
      primaryRawForQuarantine = raw;
      const parsed = JSON.parse(raw) as Partial<StoredCodockProject>;
      const migrated = migrateAndSanitizeProject(parsed, defaults);
      if (!migrated.wasCorrupt) {
        return {
          ...migrated.project,
          workspaceDir,
        };
      }
      primaryCorrupt = true;
    } catch {
      primaryCorrupt = true;
    }

    if (primaryCorrupt && primaryRawForQuarantine !== null) {
      // Corrupt primary regular file — quarantine via atomic write (never follow symlinks).
      try {
        const quarantinePath = path.join(workspaceDir, `codock.project.json.corrupt.${Date.now()}-${crypto.randomBytes(3).toString('hex')}`);
        writeFileAtomicSync(quarantinePath, primaryRawForQuarantine);
        pruneCorruptQuarantineFiles(workspaceDir);
      } catch {
        // ignore quarantine error
      }
    }

    if (pathPresentNoFollow(backupPath)) {
      try {
        const bakRaw = readRegularFileUtf8(backupPath, workspaceDir);
        const bakParsed = JSON.parse(bakRaw) as Partial<StoredCodockProject>;
        const migrated = migrateAndSanitizeProject(bakParsed, defaults);
        if (!migrated.wasCorrupt) {
          return {
            ...migrated.project,
            workspaceDir,
          };
        }
      } catch {
        // Backup also unreadable; fall through to defaults.
      }
    }
  }
  return defaults;
}

export function saveProjectToDir(workspaceDir: string, project: StoredCodockProject): string {
  fs.mkdirSync(workspaceDir, { recursive: true });
  const filePath = path.join(workspaceDir, PROJECT_FILE);
  const backupPath = path.join(workspaceDir, PROJECT_BACKUP_FILE);
  const { workspaceDir: _omitWorkspaceDir, ...toSave } = project;
  void _omitWorkspaceDir;
  const payload = JSON.stringify(
    { ...toSave, schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION },
    null,
    2,
  );
  if (Buffer.byteLength(payload, 'utf8') > MAX_WORKSPACE_PROJECT_BYTES) {
    throw new Error(`Project file exceeds size limit (${MAX_WORKSPACE_PROJECT_BYTES} bytes).`);
  }
  if (pathPresentNoFollow(filePath)) {
    try {
      const prevRaw = readRegularFileUtf8(filePath, workspaceDir);
      const prevParsed = JSON.parse(prevRaw) as Partial<StoredCodockProject>;
      const prevCheck = migrateAndSanitizeProject(prevParsed, createDefaultProject(workspaceDir));
      if (!prevCheck.wasCorrupt) {
        writeFileAtomicSync(backupPath, prevRaw);
      }
    } catch {
      // Do not overwrite a potentially valid .bak with a corrupt primary file
    }
  }
  writeFileAtomicSync(filePath, payload);
  return filePath;
}

export function saveRecoverySnapshotToDir(
  workspaceDir: string,
  project: StoredCodockProject,
): { ok: boolean; path?: string; savedAt?: string; error?: string } {
  try {
    fs.mkdirSync(workspaceDir, { recursive: true });
    const snapPath = path.join(workspaceDir, RECOVERY_SNAPSHOT_FILE);
    const savedAt = new Date().toISOString();
    const { workspaceDir: _omit, ...rest } = project;
    void _omit;
    writeFileAtomicSync(
      snapPath,
      JSON.stringify({ savedAt, schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION, project: rest }, null, 2),
    );
    return { ok: true, path: snapPath, savedAt };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function loadRecoverySnapshotFromDir(
  workspaceDir: string,
): { ok: boolean; savedAt: string | null; project: StoredCodockProject | null } {
  const snapPath = path.join(workspaceDir, RECOVERY_SNAPSHOT_FILE);
  if (!pathPresentNoFollow(snapPath)) return { ok: true, savedAt: null, project: null };
  try {
    const raw = readRegularFileUtf8(snapPath, workspaceDir);
    const parsed = JSON.parse(raw) as { savedAt?: string; project?: unknown };
    const defaults = createDefaultProject(workspaceDir);
    const migrated = migrateAndSanitizeProject(parsed?.project, defaults);
    if (migrated.wasCorrupt) return { ok: false, savedAt: null, project: null };
    return {
      ok: true,
      savedAt: typeof parsed?.savedAt === 'string' ? parsed.savedAt : null,
      project: { ...migrated.project, workspaceDir },
    };
  } catch {
    return { ok: false, savedAt: null, project: null };
  }
}

export function clearRecoverySnapshotFromDir(workspaceDir: string): void {
  const snapPath = path.join(workspaceDir, RECOVERY_SNAPSHOT_FILE);
  try {
    // CDK-R66-04: unlink directly so dangling symlinks are also removed (ENOENT ignored in catch)
    fs.unlinkSync(snapPath);
  } catch {
    // ignore
  }
}

function resolveApiReferencePath(): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'docs', 'CODOCK_API_REFERENCE.md') : '',
    process.resourcesPath ? path.join(process.resourcesPath, 'CODOCK_API_REFERENCE.md') : '',
    path.resolve(__dirname, '..', '..', '..', 'docs', 'CODOCK_API_REFERENCE.md'),
    path.resolve(__dirname, '..', '..', 'docs', 'CODOCK_API_REFERENCE.md'),
  ].filter(Boolean);

  for (const c of candidates) {
    try {
      const lst = fs.lstatSync(c);
      if (!lst.isSymbolicLink() && lst.isFile()) return c;
    } catch {
      // ignore missing candidate
    }
  }
  return null;
}

const MCP_TOOLS = [
  {
    name: 'get_project_info',
    description: '현재 Codock 프로젝트의 메타데이터(id, name, version, widget 설정 등)와 파일 경로를 반환합니다.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'read_ui_tree',
    description: 'Craft.js UI 빌더의 직렬화된 JSON 노드 트리를 읽어옵니다.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'update_ui_tree',
    description: 'Craft.js JSON 노드 트리를 업데이트하고 스튜디오 UI에 즉시 반영합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        uiJson: { type: 'string', description: '유효한 Craft.js serialized JSON 문자열' },
      },
      required: ['uiJson'],
    },
  },
  {
    name: 'read_code',
    description: '프로젝트의 TypeScript(ts), Dart(dart), HTML(html), CSS(css) 소스 코드를 읽어옵니다.',
    inputSchema: {
      type: 'object',
      properties: {
        language: { type: 'string', enum: ['ts', 'dart', 'html', 'css'], default: 'ts' },
      },
    },
  },
  {
    name: 'write_code',
    description: '프로젝트의 TypeScript(ts), Dart(dart), HTML(html), CSS(css) 코드를 수정하고 스튜디오에 반영합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        language: { type: 'string', enum: ['ts', 'dart', 'html', 'css'], default: 'ts' },
        code: { type: 'string', description: '새 소스 코드 전문' },
      },
      required: ['code'],
    },
  },
  {
    name: 'read_widget_ui_tree',
    description: '홈 위젯 전용 Craft.js 직렬화 JSON 노드 트리를 읽어옵니다.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'update_widget_ui_tree',
    description: '홈 위젯 전용 Craft.js JSON 노드 트리를 업데이트하고 스튜디오에 즉시 반영합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        widgetUiJson: { type: 'string', description: '유효한 Craft.js serialized JSON 문자열' },
      },
      required: ['widgetUiJson'],
    },
  },
  {
    name: 'list_components',
    description: '현재 메인 화면 및 위젯 캔버스에 배치된 컴포넌트 compId 목록을 반환합니다.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_api_reference',
    description: 'Codock UI API, Bo-dock SDK v2.0 API, Electron Node.js API 및 MCP 명세서를 반환합니다.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'validate_store_pr',
    description: '현재 프로젝트가 Bo-dock Store PR 규칙(Schema v3, 권한 정책)을 통과하는지 사전 검증합니다.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'update_manifest',
    description: 'Bo-dock 모듈 메타데이터(name, version, description, category, widgetEnabled 등)를 업데이트합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        version: { type: 'string' },
        description: { type: 'string' },
        category: { type: 'string' },
        author: { type: 'string' },
        widgetEnabled: { type: 'boolean' },
      },
    },
  },
  {
    name: 'export_bdm',
    description: '현재 프로젝트를 Bo-dock 모듈(.web.BDM 또는 .flutter.BDM)으로 패키징합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['web', 'flutter'], default: 'web' },
        enforceDualRuntime: { type: 'boolean', default: true },
      },
      required: ['kind'],
    },
  },
  {
    name: 'export_electron',
    description: '현재 프로젝트를 크로스 플랫폼 Electron 앱(win32-x64, darwin-arm64, linux-x64)으로 익스포트합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        platforms: {
          type: 'array',
          items: { type: 'string', enum: ['win32-x64', 'darwin-arm64', 'linux-x64'] },
          default: ['win32-x64', 'darwin-arm64', 'linux-x64'],
        },
        enforceDualRuntime: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'get_cloud_status',
    description: '현재 Codock MCP 서버, Cloudflare 터널 연결 상태 및 활성 워크스페이스 정보를 반환합니다.',
    inputSchema: { type: 'object', properties: {} },
  },
];

/**
 * Codock Built-in MCP Server (Streamable HTTP / JSON-RPC 2.0) + Cloudflare Tunnel bridge.
 * Protected with per-session Bearer Token and strictly scoped to the active workspace directory.
 */
export const LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

export function isAllowedHostHeader(
  hostHeader: string | undefined,
  tunnelUrl: string | null = null
): boolean {
  const raw = typeof hostHeader === 'string' ? hostHeader.trim() : '';
  if (!raw || /[\s,@/\\]/.test(raw)) return false;
  if (LOOPBACK_HOST_RE.test(raw)) {
    const portMatch = /:(\d+)$/.exec(raw);
    if (portMatch) {
      if (!/^[1-9]\d{0,4}$/.test(portMatch[1])) return false;
      const portNum = Number(portMatch[1]);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return false;
    }
    return true;
  }
  if (tunnelUrl) {
    try {
      const tunnelHost = new URL(tunnelUrl).host.toLowerCase();
      if (tunnelHost && raw.toLowerCase() === tunnelHost) return true;
    } catch {
      // ignore invalid tunnel url
    }
  }
  return false;
}

export function isAuthorizedBearer(authHeader: string, token: string): boolean {
  if (!token || !authHeader) return false;
  const expected = `Bearer ${token}`;
  const actualHash = crypto.createHash('sha256').update(authHeader, 'utf8').digest();
  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

const LOOPBACK_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i;

export function resolveAllowedCorsOrigin(
  origin: string | undefined,
  envAllowlist: string | undefined = process.env.CODOCK_MCP_ALLOWED_ORIGINS,
): string | null {
  const trimmed = typeof origin === 'string' ? origin.trim() : '';
  if (!trimmed) return null;
  const loopbackMatch = LOOPBACK_ORIGIN_RE.exec(trimmed);
  if (loopbackMatch) {
    if (loopbackMatch[2] !== undefined) {
      if (!/^[1-9]\d{0,4}$/.test(loopbackMatch[2])) return null;
      const portNum = Number(loopbackMatch[2]);
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
    }
    return trimmed;
  }
  const parseCanonicalHttpOrigin = (raw: string): string => {
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        !parsed.origin ||
        parsed.origin === 'null' ||
        parsed.username ||
        parsed.password ||
        parsed.pathname !== '/' ||
        parsed.search ||
        parsed.hash
      ) {
        return '';
      }
      const canonical = parsed.origin.toLowerCase();
      return raw.toLowerCase().replace(/\/+$/, '') === canonical ? canonical : '';
    } catch {
      return '';
    }
  };
  if (envAllowlist) {
    const normalizedOrigin = parseCanonicalHttpOrigin(trimmed);
    if (normalizedOrigin) {
      const allowed = envAllowlist
        .split(',')
        .map((s) => parseCanonicalHttpOrigin(s.trim()))
        .filter(Boolean);
      if (allowed.includes(normalizedOrigin)) return trimmed;
    }
  }
  return null;
}

export class CodockMcpServer {
  private server: http.Server | null = null;
  private startSeq = 0;
  private tunnel = new CloudflareTunnelManager();
  private port: number | null = null;
  private token: string | null = null;
  private workspaceDir: string | null = null;
  private lastError: string | null = null;
  private activeRequests = 0;
  private readonly maxConcurrentRequests = 32;
  private readonly maxQueuedExports = 4;
  private queuedExports = 0;
  private exportAbortController: AbortController | null = null;
  private exportQueue: Promise<void> = Promise.resolve();
  private onLog?: (msg: string) => void;
  private onProjectMutated?: (project: StoredCodockProject) => void;

  setCallbacks(opts: {
    onLog?: (msg: string) => void;
    onProjectMutated?: (project: StoredCodockProject) => void;
  }): void {
    this.onLog = opts.onLog;
    this.onProjectMutated = opts.onProjectMutated;
  }

  getStatus(): McpServerStatus {
    const tState = this.tunnel.getState();
    return {
      running: this.server !== null,
      port: this.port,
      localUrl: this.port ? `http://127.0.0.1:${this.port}/mcp` : null,
      tunnelUrl: tState.url ? `${tState.url}/mcp` : null,
      tunnelRunning: tState.running,
      token: this.token,
      workspaceDir: this.workspaceDir,
      lastError: tState.error || this.lastError,
    };
  }

  private async stopInternal(): Promise<void> {
    if (this.exportAbortController) {
      try {
        this.exportAbortController.abort();
      } catch {
        // ignore abort error
      }
      this.exportAbortController = null;
    }
    // CDK-R61-04: revoke active bearer token immediately before awaiting tunnel shutdown
    this.token = null;
    await this.tunnel.stopAsync(this.onLog);
    this.workspaceDir = null;
    this.lastError = null;
    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.port = null;
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
        if (typeof srv.closeAllConnections === 'function') {
          srv.closeAllConnections();
        }
      });
      this.onLog?.('[MCP] 로컬 서버를 종료했습니다.');
    }
  }

  async start(workspaceDir: string, withTunnel: boolean, preferredPort = 0): Promise<McpServerStatus> {
    const seq = ++this.startSeq;
    await this.stopInternal();
    if (seq !== this.startSeq) return this.getStatus();

    const resolvedWorkspace = path.resolve(workspaceDir);
    fs.mkdirSync(resolvedWorkspace, { recursive: true });
    this.workspaceDir = resolvedWorkspace;
    this.token = `cdk_${crypto.randomBytes(18).toString('hex')}`;
    this.lastError = null;

    const srv = http.createServer((req, res) => {
      // CDK-R60-04: snapshot token at request start & strip C0/C1 controls BEFORE redaction
      const activeToken = this.token;
      void this.handleHttp(req, res).catch((err) => {
        const rawMsg = (err instanceof Error ? err.message : String(err))
          .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
        let safeMsg = activeToken ? redactNamedTunnelTokenInText(rawMsg, activeToken) : rawMsg;
        if (this.token && this.token !== activeToken) {
          safeMsg = redactNamedTunnelTokenInText(safeMsg, this.token);
        }
        safeMsg = sanitizeTunnelStderrLine(safeMsg);
        this.onLog?.(`[MCP] HTTP 처리 오류: ${safeMsg}`);
        if (!res.headersSent && !res.writableEnded) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Internal Server Error' }));
        }
      });
    });
    this.server = srv;
    this.server.requestTimeout = 30_000;
    this.server.headersTimeout = 15_000;
    this.server.keepAliveTimeout = 5_000;
    this.server.maxConnections = 64;

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => reject(err);
        srv.once('error', onError);
        srv.listen(preferredPort, '127.0.0.1', () => {
          srv.removeListener('error', onError);
          resolve();
        });
      });
    } catch (err) {
      if (this.server === srv) {
        this.server = null;
        this.port = null;
        this.token = null;
        this.workspaceDir = null;
      }
      const safeStartErr = sanitizeTunnelStderrLine(
        (err instanceof Error ? err.message : String(err)).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
      );
      this.lastError = `MCP 서버 시작 실패: ${safeStartErr}`;
      this.onLog?.(`[MCP] ${this.lastError}`);
      throw err;
    }

    if (seq !== this.startSeq || this.server !== srv) {
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
        if (typeof srv.closeAllConnections === 'function') {
          srv.closeAllConnections();
        }
      });
      return this.getStatus();
    }

    const addr = srv.address() as AddressInfo | null;
    if (!addr) {
      return this.getStatus();
    }
    this.port = addr.port;
    this.onLog?.(`[MCP] 로컬 서버 시작됨: http://127.0.0.1:${this.port}/mcp`);

    if (withTunnel && this.port && seq === this.startSeq) {
      await this.tunnel.start(this.port, this.onLog);
    }

    if (seq !== this.startSeq) {
      return {
        running: false,
        port: null,
        localUrl: null,
        tunnelUrl: null,
        tunnelRunning: false,
        token: null,
        workspaceDir: null,
        lastError: 'MCP 서버 시작이 최신 요청으로 대체되었습니다.',
      };
    }

    return this.getStatus();
  }

  async stop(): Promise<McpServerStatus> {
    this.startSeq += 1;
    await this.stopInternal();
    return this.getStatus();
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const tunnelBaseUrl = this.tunnel.getUrl();
    if (!isAllowedHostHeader(req.headers.host, tunnelBaseUrl)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Host not allowed' }));
      return;
    }

    const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const allowedOrigin = resolveAllowedCorsOrigin(requestOrigin);
    if (allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      if (requestOrigin && !allowedOrigin) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Origin not allowed' }));
        return;
      }
      res.writeHead(204);
      res.end();
      return;
    }

    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    } catch {
      pathname = req.url || '/';
    }

    if (pathname === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (requestOrigin && !allowedOrigin) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Origin not allowed' }));
      return;
    }

    if (pathname !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not Found' }));
      return;
    }

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    if (!this.token || !isAuthorizedBearer(authHeader, this.token)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: Bearer token required' }));
      return;
    }
    const authSeq = this.startSeq;
    const authWorkspace = this.workspaceDir;
    const authToken = this.token;

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST, OPTIONS' });
      res.end(JSON.stringify({ error: 'Use POST for MCP JSON-RPC requests' }));
      return;
    }

    const rawContentType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : '';
    const mediaType = rawContentType.split(';', 1)[0].trim().toLowerCase();
    if (mediaType !== 'application/json') {
      res.writeHead(415, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unsupported Media Type: application/json required' }));
      return;
    }

    if (this.activeRequests >= this.maxConcurrentRequests) {
      res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '1' });
      res.end(JSON.stringify({ error: 'Too many concurrent requests' }));
      return;
    }

    const MAX_BODY_BYTES = 5 * 1024 * 1024;
    const contentLengthHeader = req.headers['content-length'];
    if (typeof contentLengthHeader === 'string') {
      const trimmedLen = contentLengthHeader.trim();
      const declaredLength = Number(trimmedLen);
      if (!/^\d+$/.test(trimmedLen) || !Number.isFinite(declaredLength) || declaredLength < 0) {
        res.writeHead(400, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ error: 'Invalid Content-Length header' }), () => req.destroy());
        return;
      }
      if (declaredLength > MAX_BODY_BYTES) {
        res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify({ error: 'Payload too large' }), () => req.destroy());
        return;
      }
    }

    this.activeRequests += 1;
    try {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      try {
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
          totalBytes += buf.length;
          if (totalBytes > MAX_BODY_BYTES) {
            res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
            res.end(JSON.stringify({ error: 'Payload too large' }), () => req.destroy());
            return;
          }
          chunks.push(buf);
        }
      } catch {
        if (!res.headersSent && !res.writableEnded) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Request stream aborted' }));
        }
        return;
      }
      const rawBody = Buffer.concat(chunks, totalBytes).toString('utf8');

    // CDK-R56-04: reject excessively nested or duplicate-key JSON-RPC payloads before JSON.parse
    const jsonScan = scanJsonDuplicateOrTooDeep(rawBody, 64);
    if (jsonScan === 'duplicate-key' || jsonScan === 'too-deep') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }));
      return;
    }

    let parsedRpc: unknown;
    let foundForbiddenKey = false;
    try {
      parsedRpc = JSON.parse(rawBody, (key, value) => {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype' || P2P_FORBIDDEN_KEYS.has(key)) {
          foundForbiddenKey = true;
          return undefined;
        }
        return value;
      });
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      return;
    }
    if (foundForbiddenKey) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }));
      return;
    }

    if (!parsedRpc || typeof parsedRpc !== 'object' || Array.isArray(parsedRpc)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }));
      return;
    }

    const rpc = parsedRpc as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const id = typeof rpc.id === 'string' || (typeof rpc.id === 'number' && Number.isSafeInteger(rpc.id)) ? rpc.id : null;
    if (typeof rpc.id === 'string' && rpc.id.length > 128) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }));
      return;
    }
    if (
      rpc.jsonrpc !== '2.0' ||
      typeof rpc.method !== 'string' ||
      rpc.method.trim().length === 0 ||
      rpc.method !== rpc.method.trim() ||
      rpc.method.length > 128
    ) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } }));
      return;
    }
    if (rpc.params !== undefined && (rpc.params === null || typeof rpc.params !== 'object' || Array.isArray(rpc.params))) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32602, message: 'Invalid params' } }));
      return;
    }
    const rpcParams = (rpc.params ?? {}) as Record<string, unknown>;
      const reqAbortController = new AbortController();
      const onClientClose = () => {
        if (!res.writableEnded) {
          reqAbortController.abort();
        }
      };
      res.once('close', onClientClose);
      if (authSeq !== this.startSeq || !authWorkspace || this.workspaceDir !== authWorkspace) {
        res.removeListener('close', onClientClose);
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Session changed or revoked' }));
        }
        return;
      }
      try {
        const result = await this.dispatchRpc(
          typeof rpc.method === 'string' ? rpc.method : '',
          rpcParams,
          reqAbortController.signal,
          authWorkspace,
          authSeq,
        );
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
        }
      } catch (err) {
        // CDK-R60-04: strip C0/C1 controls BEFORE redaction so control-split tokens cannot bypass masking
        const rawMsg = (err instanceof Error ? err.message : String(err))
          .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
        let msg = this.token ? redactNamedTunnelTokenInText(rawMsg, this.token) : rawMsg;
        if (authToken && authToken !== this.token) {
          msg = redactNamedTunnelTokenInText(msg, authToken);
        }
        msg = sanitizeTunnelStderrLine(msg);
        const safeMethod = String(rpc.method ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 64);
        this.onLog?.(`[MCP] 오류 (${safeMethod}): ${msg}`);
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: msg } }));
        }
      } finally {
        res.removeListener('close', onClientClose);
      }
    } finally {
      this.activeRequests = Math.max(0, this.activeRequests - 1);
    }
  }

  private async dispatchRpc(
    method: string,
    params: Record<string, unknown>,
    requestSignal?: AbortSignal,
    authWorkspace?: string,
    authSeq?: number,
  ): Promise<unknown> {
    if (method === 'initialize') {
      return {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'codock-studio-mcp', version: '0.1.0' },
      };
    }

    if (method === 'notifications/initialized') {
      return {};
    }

    if (method === 'tools/list') {
      return { tools: MCP_TOOLS };
    }

    if (method === 'tools/call') {
      if (typeof params.name !== 'string' || !params.name.trim()) {
        throw new Error('Invalid tool name: non-empty string expected.');
      }
      const toolName = params.name;
      const rawArgs = params.arguments;
      if (
        rawArgs !== undefined &&
        (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs))
      ) {
        throw new Error('Invalid tool arguments: plain object expected.');
      }
      const args = (rawArgs ?? {}) as Record<string, unknown>;
      return this.executeTool(toolName, args, requestSignal, authWorkspace, authSeq);
    }

    throw new Error(`Unsupported MCP method: ${method}`);
  }

  private async executeTool(
    name: string,
    args: Record<string, unknown>,
    requestSignal?: AbortSignal,
    authWorkspace?: string,
    authSeq?: number,
  ): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
    const activeWorkspace = authWorkspace ?? this.workspaceDir;
    if (!activeWorkspace) {
      throw new Error('Workspace directory is not initialized.');
    }
    if (authSeq !== undefined && (authSeq !== this.startSeq || this.workspaceDir !== activeWorkspace)) {
      throw new Error('Session changed or revoked');
    }

    const safeToolName = String(name).replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 64);
    this.onLog?.(`[MCP] Tool 호출: ${safeToolName}`);
    const isExportTool = name === 'export_bdm' || name === 'export_electron';
    const project = isExportTool ? (null as unknown as StoredCodockProject) : loadProjectFromDir(activeWorkspace);

    const wrap = (data: unknown) => ({
      content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }],
    });

    switch (name) {
      case 'get_project_info':
        return wrap({ workspaceDir: activeWorkspace, meta: project.meta });

      case 'read_ui_tree':
        return wrap(project.uiJson);

      case 'update_ui_tree': {
        if (typeof args.uiJson !== 'string') {
          throw new Error('Invalid uiJson: string expected.');
        }
        const uiJson = args.uiJson;
        if (!isValidCraftUiJson(uiJson)) {
          throw new Error('Invalid Craft.js UI JSON: ROOT node with type.resolvedName is required.');
        }
        project.uiJson = uiJson;
        saveProjectToDir(activeWorkspace, project);
        this.onProjectMutated?.(project);
        return wrap({ ok: true, message: 'UI 트리를 업데이트했습니다.' });
      }

      case 'read_code': {
        if (args.language !== undefined && typeof args.language !== 'string') {
          throw new Error('Invalid language: string expected.');
        }
        const lang = args.language ?? 'ts';
        if (lang !== 'ts' && lang !== 'dart' && lang !== 'html' && lang !== 'css') {
          throw new Error('Unsupported language (expected ts, dart, html, or css)');
        }
        if (lang === 'dart') return wrap(project.dartCode);
        if (lang === 'html') return wrap(project.customHtml ?? '');
        if (lang === 'css') return wrap(project.customCss ?? '');
        return wrap(project.tsCode);
      }

      case 'write_code': {
        if (args.language !== undefined && typeof args.language !== 'string') {
          throw new Error('Invalid language: string expected.');
        }
        const lang = args.language ?? 'ts';
        if (lang !== 'ts' && lang !== 'dart' && lang !== 'html' && lang !== 'css') {
          throw new Error('Unsupported language (expected ts, dart, html, or css)');
        }
        if (typeof args.code !== 'string') {
          throw new Error('Invalid code: string expected.');
        }
        const code = args.code;
        if (lang === 'dart') project.dartCode = code;
        else if (lang === 'html') project.customHtml = code;
        else if (lang === 'css') project.customCss = code;
        else project.tsCode = code;
        saveProjectToDir(activeWorkspace, project);
        this.onProjectMutated?.(project);
        return wrap({ ok: true, language: lang, bytes: Buffer.byteLength(code, 'utf8') });
      }

      case 'read_widget_ui_tree':
        return wrap(project.widgetUiJson ?? '');

      case 'update_widget_ui_tree': {
        if (typeof args.widgetUiJson !== 'string') {
          throw new Error('Invalid widgetUiJson: string expected.');
        }
        const widgetUiJson = args.widgetUiJson;
        if (!isValidCraftUiJson(widgetUiJson)) {
          throw new Error('Invalid Craft.js widget UI JSON: ROOT node with type.resolvedName is required.');
        }
        project.widgetUiJson = widgetUiJson;
        saveProjectToDir(activeWorkspace, project);
        this.onProjectMutated?.(project);
        return wrap({ ok: true, message: '홈 위젯 UI 트리를 업데이트했습니다.' });
      }

      case 'list_components': {
        const collect = (raw?: string) => {
          if (!raw) return [];
          try {
            const parsed: unknown = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
            return Object.values(parsed as Record<string, unknown>)
              .filter(
                (n): n is { props: Record<string, unknown>; displayName?: string } =>
                  Boolean(n) &&
                  typeof n === 'object' &&
                  Boolean((n as { props?: unknown }).props) &&
                  typeof (n as { props?: { compId?: unknown } }).props?.compId === 'string' &&
                  Boolean((n as { props?: { compId?: string } }).props?.compId),
              )
              .map((n) => ({
                compId: String(n.props.compId),
                type: typeof n.displayName === 'string' && n.displayName ? n.displayName : 'Component',
              }));
          } catch {
            return [];
          }
        };
        return wrap({
          main: collect(project.uiJson),
          widget: collect(project.widgetUiJson),
        });
      }

      case 'get_api_reference': {
        const refPath = resolveApiReferencePath();
        if (refPath) {
          const resolvedRes = process.resourcesPath ? path.resolve(process.resourcesPath) : '';
          const resPrefix = resolvedRes && !resolvedRes.endsWith(path.sep) ? `${resolvedRes}${path.sep}` : resolvedRes;
          const baseRoot =
            resPrefix && (refPath === resolvedRes || refPath.startsWith(resPrefix))
              ? resolvedRes
              : path.resolve(__dirname, '..', '..', '..');
          return wrap(readRegularFileUtf8(refPath, baseRoot, 2 * 1024 * 1024));
        }
        return wrap('CODOCK_API_REFERENCE.md 파일을 찾을 수 없습니다.');
      }

      case 'get_cloud_status': {
        const st = this.getStatus();
        return wrap({
          running: st.running,
          port: st.port,
          localUrl: st.localUrl,
          tunnelUrl: st.tunnelUrl,
          tunnelRunning: st.tunnelRunning,
          workspaceDir: st.workspaceDir,
          lastError: st.lastError ?? null,
        });
      }

      case 'validate_store_pr': {
        const projectKind = (project.meta as { projectKind?: 'bodock-web' | 'bodock-flutter' | 'electron-app' }).projectKind;
        const useNodeJs = Boolean((project.meta as { useNodeJs?: boolean }).useNodeJs);
        const isFlutter = projectKind === 'bodock-flutter';
        const targetCheck = canExportTarget(projectKind, isFlutter ? 'flutter-bdm' : 'web-bdm', { useNodeJs });
        const manifest = buildBdmManifest(project, {
          kind: isFlutter ? 'flutter' : 'web',
        });
        const validation = validateForStorePr(manifest);
        if (!targetCheck.allowed) {
          const reason = targetCheck.reason ?? '이 프로젝트 설정에서는 보독 스토어 PR 제출이 허용되지 않습니다.';
          return wrap({
            permissions: manifest.permissions,
            ...validation,
            valid: false,
            reviewPolicy: 'rejected',
            errors: [reason, ...validation.errors],
          });
        }
        return wrap({ permissions: manifest.permissions, ...validation });
      }

      case 'update_manifest': {
        const m = project.meta;
        const cleanSingleLine = (val: string, field: string, maxLen: number) => {
          if (val.includes('\0')) throw new Error(`Invalid ${field}: NUL byte is not allowed.`);
          const cleaned = val.replace(/[\r\n]+/g, ' ').trim();
          if (cleaned.length > maxLen) throw new Error(`Invalid ${field}: exceeds max ${maxLen} characters.`);
          return cleaned;
        };
        if (typeof args.name === 'string') m.name = cleanSingleLine(args.name, 'name', 120);
        if (typeof args.version === 'string') m.version = cleanSingleLine(args.version, 'version', 64);
        if (typeof args.description === 'string') {
          if (args.description.includes('\0')) throw new Error('Invalid description: NUL byte is not allowed.');
          if (args.description.length > 4096) throw new Error('Invalid description: exceeds max 4096 characters.');
          m.description = args.description;
        }
        if (typeof args.category === 'string') m.category = cleanSingleLine(args.category, 'category', 64);
        if (typeof args.author === 'string') m.author = cleanSingleLine(args.author, 'author', 120);
        if (typeof args.widgetEnabled === 'boolean') m.widgetEnabled = args.widgetEnabled;
        saveProjectToDir(activeWorkspace, project);
        this.onProjectMutated?.(project);
        return wrap({ ok: true, meta: m });
      }

      case 'export_bdm': {
        const rawKind = args.kind === undefined ? 'web' : args.kind;
        if (rawKind !== 'web' && rawKind !== 'flutter') {
          const safeKind = String(rawKind).replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 64);
          throw new Error(`Unsupported BDM kind: ${safeKind} (expected web or flutter)`);
        }
        if (this.queuedExports >= this.maxQueuedExports) {
          throw new Error(`동시 대기 가능한 내보내기 한도(${this.maxQueuedExports}개)를 초과했습니다.`);
        }
        const enforceDualRuntime = args.enforceDualRuntime !== false;
        const runSeq = authSeq ?? this.startSeq;
        const capturedWorkspace = activeWorkspace;
        if (!this.exportAbortController || this.exportAbortController.signal.aborted) {
          this.exportAbortController = new AbortController();
        }
        const controller = this.exportAbortController;
        this.queuedExports += 1;
        const runSerialized = async () => {
          const combined = new AbortController();
          const onAbort = () => combined.abort();
          if (controller.signal.aborted || requestSignal?.aborted) {
            combined.abort();
          } else {
            controller.signal.addEventListener('abort', onAbort, { once: true });
            requestSignal?.addEventListener('abort', onAbort, { once: true });
          }
          try {
            if (runSeq !== this.startSeq || combined.signal.aborted || !this.workspaceDir || this.workspaceDir !== capturedWorkspace) {
              const err = new Error('내보내기가 취소되었습니다.') as NodeJS.ErrnoException;
              err.name = 'AbortError';
              err.code = 'EXPORT_ABORTED';
              throw err;
            }
            const freshProject = loadProjectFromDir(capturedWorkspace);
            const exportOutDir = path.join(capturedWorkspace, 'dist-export');
            return rawKind === 'flutter'
              ? await exportFlutterBdm(freshProject, exportOutDir, { enforceDualRuntime, signal: combined.signal })
              : await exportWebBdm(freshProject, exportOutDir, { enforceDualRuntime, signal: combined.signal });
          } finally {
            controller.signal.removeEventListener('abort', onAbort);
            requestSignal?.removeEventListener('abort', onAbort);
            this.queuedExports = Math.max(0, this.queuedExports - 1);
          }
        };
        const resultPromise = this.exportQueue.then(runSerialized, runSerialized);
        this.exportQueue = resultPromise.then(() => undefined, () => undefined);
        const result = await resultPromise;
        return wrap(result);
      }

      case 'export_electron': {
        let platforms: ElectronTargetPlatform[];
        if (args.platforms === undefined) {
          platforms = [...ALLOWED_ELECTRON_PLATFORMS];
        } else if (!Array.isArray(args.platforms) || args.platforms.length === 0) {
          throw new Error('Invalid platforms: non-empty array expected.');
        } else {
          const invalid = args.platforms.filter((item) => !isAllowedElectronPlatform(item));
          if (invalid.length > 0) {
            const safeInvalid = invalid
              .slice(0, 8)
              .map((v) => String(v).replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 32))
              .join(', ');
            throw new Error(`Unsupported Electron platform(s): ${safeInvalid}`);
          }
          platforms = Array.from(new Set(args.platforms as ElectronTargetPlatform[]));
        }
        if (this.queuedExports >= this.maxQueuedExports) {
          throw new Error(`동시 대기 가능한 내보내기 한도(${this.maxQueuedExports}개)를 초과했습니다.`);
        }
        const enforceDualRuntime = args.enforceDualRuntime !== false;
        const runSeq = authSeq ?? this.startSeq;
        const capturedWorkspace = activeWorkspace;
        if (!this.exportAbortController || this.exportAbortController.signal.aborted) {
          this.exportAbortController = new AbortController();
        }
        const controller = this.exportAbortController;
        this.queuedExports += 1;
        const runSerialized = async () => {
          const combined = new AbortController();
          const onAbort = () => combined.abort();
          if (controller.signal.aborted || requestSignal?.aborted) {
            combined.abort();
          } else {
            controller.signal.addEventListener('abort', onAbort, { once: true });
            requestSignal?.addEventListener('abort', onAbort, { once: true });
          }
          try {
            if (runSeq !== this.startSeq || combined.signal.aborted || !this.workspaceDir || this.workspaceDir !== capturedWorkspace) {
              const err = new Error('내보내기가 취소되었습니다.') as NodeJS.ErrnoException;
              err.name = 'AbortError';
              err.code = 'EXPORT_ABORTED';
              throw err;
            }
            const freshProject = loadProjectFromDir(capturedWorkspace);
            const exportOutDir = path.join(capturedWorkspace, 'dist-export');
            return await exportElectronApp(freshProject, platforms, exportOutDir, false, {
              enforceDualRuntime,
              signal: combined.signal,
            });
          } finally {
            controller.signal.removeEventListener('abort', onAbort);
            requestSignal?.removeEventListener('abort', onAbort);
            this.queuedExports = Math.max(0, this.queuedExports - 1);
          }
        };
        const resultsPromise = this.exportQueue.then(runSerialized, runSerialized);
        this.exportQueue = resultsPromise.then(() => undefined, () => undefined);
        const results = await resultsPromise;
        return wrap(results);
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }
}

// Standalone CLI execution (`npm run mcp -- --workspace ./my-app --tunnel`)
if (require.main === module) {
  const argv = process.argv.slice(2);
  const wsIdx = argv.indexOf('--workspace');
  if (wsIdx >= 0 && (!argv[wsIdx + 1] || argv[wsIdx + 1].startsWith('-'))) {
    console.error('[MCP] --workspace 뒤에 작업 폴더 경로를 지정하세요.');
    process.exit(1);
  }
  const workspaceDir = wsIdx >= 0 ? argv[wsIdx + 1] : process.cwd();
  const withTunnel = argv.includes('--tunnel');
  const portIdx = argv.indexOf('--port');
  if (portIdx >= 0 && (!argv[portIdx + 1] || argv[portIdx + 1].startsWith('-'))) {
    console.error('[MCP] --port 뒤에 1~65535 범위의 포트 번호를 지정하세요.');
    process.exit(1);
  }
  const rawPort = portIdx >= 0 ? argv[portIdx + 1] : '47821';
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`[MCP] 잘못된 포트 번호입니다: ${rawPort} (1~65535 정수 필요)`);
    process.exit(1);
  }

  const mcp = new CodockMcpServer();
  mcp.setCallbacks({ onLog: (msg) => console.log(msg) });
  const shutdown = () => {
    void mcp.stop().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  void mcp
    .start(workspaceDir, withTunnel, port)
    .then((status) => {
      console.log('\n=== Codock MCP Server Ready ===');
      console.log(JSON.stringify(status, null, 2));
      if (!status?.running) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(`[MCP] 서버 시작 실패: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
