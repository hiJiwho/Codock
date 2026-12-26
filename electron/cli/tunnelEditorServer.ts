/**
 * Codock CLI reverse-tunnel editor server (`codock edit [dir] [--tunnel] [--port N]`).
 *
 * - Binds to 127.0.0.1 only (no LAN exposure).
 * - Serves the built web editor (`dist/`) for the browser shell at codock.753210.xyz.
 * - Every API request requires the per-session Bearer token (`cdk_<36 hex>`, timing-safe compare).
 * - Host header must be loopback or the exact active `*.trycloudflare.com` Quick Tunnel host.
 * - Responses carry CSP `frame-ancestors` for https://codock.753210.xyz + https://edit.codock.753210.xyz
 *   and NEVER send `X-Frame-Options`.
 * - No MCP endpoint is exposed here: MCP stays on the local `codock mcp` server only.
 * - CDK-R71-01: `GET /api/project` reads the PC workspace `codock.project.json` and `PUT /api/project`
 *   writes it back atomically (schema-checked, 4MB cap, symlink-refusing temp→rename).
 */
import http, { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';
import {
  CODOCK_SHELL_ORIGINS,
  TUNNEL_EDITOR_DEFAULT_PORT,
  buildTunnelEditorCsp,
  isAllowedTunnelEditorHost,
  isAllowedTunnelEditorOrigin,
  isAllowedTunnelShellOrigin,
  isValidTunnelSessionToken,
  validateTunnelQueryParam,
} from '../../sdk/tunnel-shell';
import {
  TUNNEL_PROJECT_FILE_NAME,
  createTunnelTaskQueue,
  makeTunnelProjectEtag,
  scanTunnelProjectJsonText,
  validateTunnelProjectPayload,
  type TunnelTaskQueue,
} from '../../sdk/tunnel-project-sync';

export { TUNNEL_EDITOR_DEFAULT_PORT };
export const TUNNEL_EDITOR_HOST = '127.0.0.1';
export const MAX_TUNNEL_EDITOR_PROJECT_BYTES = 4 * 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

export function createTunnelSessionToken(): string {
  return `cdk_${crypto.randomBytes(18).toString('hex')}`;
}

export function isAuthorizedTunnelBearer(authHeader: string, token: string): boolean {
  if (!token || typeof authHeader !== 'string' || !authHeader) return false;
  if (!isValidTunnelSessionToken(token)) return false;
  const expected = `Bearer ${token}`;
  const actualHash = crypto.createHash('sha256').update(authHeader, 'utf8').digest();
  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

export interface TunnelEditorServerOptions {
  workspaceDir: string;
  serveDir?: string;
  token?: string;
  port?: number;
  codockVersion?: string;
  onLog?: (msg: string) => void;
}

export interface TunnelEditorServerStatus {
  running: boolean;
  host: string;
  port: number | null;
  localUrl: string | null;
  tunnelUrl: string | null;
  token: string;
  workspaceName: string;
  hasProject: boolean;
  serveReady: boolean;
  mcp: false;
  lastError: string | null;
}

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, '..', '..', '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function isFileNoSymlink(filePath: string): boolean {
  try {
    const st = fs.lstatSync(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

/**
 * CDK-R74-05: async twin of `isFileNoSymlink` for async request handlers (`/api/session`, `start`,
 * static index check) so an lstat never blocks the event loop. `getStatus()` keeps the sync helper
 * because it is a synchronous public API.
 */
async function isFileNoSymlinkAsync(filePath: string): Promise<boolean> {
  try {
    const st = await fs.promises.lstat(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

export class TunnelEditorServer {
  private server: http.Server | null = null;
  private readonly workspaceDir: string;
  private readonly serveDir: string;
  private readonly token: string;
  private readonly preferredPort: number;
  private readonly codockVersion: string;
  private readonly onLog?: (msg: string) => void;
  private port: number | null = null;
  private tunnelUrl: string | null = null;
  private lastError: string | null = null;
  // CDK-R72-03: every `PUT /api/project` disk write (conflict check + temp→rename) runs through
  // this FIFO queue so two overlapping saves can never rename out of order.
  private readonly projectWriteQueue: TunnelTaskQueue = createTunnelTaskQueue();

  constructor(options: TunnelEditorServerOptions) {
    if (!options || typeof options.workspaceDir !== 'string' || !options.workspaceDir.trim()) {
      throw new Error('workspaceDir가 필요합니다.');
    }
    this.workspaceDir = path.resolve(options.workspaceDir);
    this.serveDir = path.resolve(options.serveDir || path.resolve(__dirname, '..', '..', '..', 'dist'));
    this.token = typeof options.token === 'string' ? options.token : createTunnelSessionToken();
    if (!isValidTunnelSessionToken(this.token)) {
      throw new Error('세션 토큰 형식이 올바르지 않습니다. (cdk_ + 36자리 소문자 16진수)');
    }
    const rawPort = options.port ?? TUNNEL_EDITOR_DEFAULT_PORT;
    if (!Number.isInteger(rawPort) || rawPort < 0 || rawPort > 65535) {
      throw new Error(`올바르지 않은 포트입니다: ${String(rawPort)} (0~65535 정수 필요)`);
    }
    this.preferredPort = rawPort;
    this.codockVersion = typeof options.codockVersion === 'string' && options.codockVersion.trim()
      ? options.codockVersion.trim()
      : readPackageVersion();
    this.onLog = options.onLog;
  }

  getToken(): string {
    return this.token;
  }

  getTunnelUrl(): string | null {
    return this.tunnelUrl;
  }

  /** Registers the active Quick Tunnel origin so its Host header becomes acceptable. */
  setTunnelUrl(tunnelUrl: string | null): void {
    if (tunnelUrl === null) {
      this.tunnelUrl = null;
      return;
    }
    const check = validateTunnelQueryParam(tunnelUrl);
    if (!check.ok) {
      throw new Error(check.error);
    }
    this.tunnelUrl = check.url;
  }

  getStatus(): TunnelEditorServerStatus {
    const hasProject = isFileNoSymlink(path.join(this.workspaceDir, 'codock.project.json'));
    return {
      running: this.server !== null && this.port !== null,
      host: TUNNEL_EDITOR_HOST,
      port: this.port,
      localUrl: this.port !== null ? `http://${TUNNEL_EDITOR_HOST}:${this.port}/` : null,
      tunnelUrl: this.tunnelUrl,
      token: this.token,
      workspaceName: path.basename(this.workspaceDir) || this.workspaceDir,
      hasProject,
      serveReady: isFileNoSymlink(path.join(this.serveDir, 'index.html')),
      mcp: false,
      lastError: this.lastError,
    };
  }

  async start(): Promise<TunnelEditorServerStatus> {
    if (this.server) return this.getStatus();
    this.lastError = null;
    try {
      fs.mkdirSync(this.workspaceDir, { recursive: true });
    } catch (err) {
      this.lastError = `작업 폴더를 만들지 못했습니다: ${err instanceof Error ? err.message : String(err)}`;
      throw err;
    }

    const srv = http.createServer((req, res) => {
      void this.handleHttp(req, res).catch((err) => {
        this.onLog?.(`[codock] HTTP 처리 오류: ${err instanceof Error ? err.message : String(err)}`);
        if (!res.headersSent && !res.writableEnded) {
          this.writeJson(res, 500, { error: 'Internal Server Error' });
        }
      });
    });
    srv.requestTimeout = 30_000;
    srv.headersTimeout = 15_000;
    srv.keepAliveTimeout = 5_000;
    srv.maxConnections = 64;

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => reject(err);
        srv.once('error', onError);
        srv.listen(this.preferredPort, TUNNEL_EDITOR_HOST, () => {
          srv.removeListener('error', onError);
          resolve();
        });
      });
    } catch (err) {
      this.lastError = `에디터 서버 시작 실패: ${err instanceof Error ? err.message : String(err)}`;
      this.onLog?.(`[codock] ${this.lastError}`);
      throw err;
    }

    const addr = srv.address() as AddressInfo | null;
    if (!addr) {
      try {
        srv.close();
      } catch {
        // ignore close error
      }
      this.lastError = '에디터 서버 주소를 확인하지 못했습니다.';
      throw new Error(this.lastError);
    }
    this.server = srv;
    this.port = addr.port;
    this.onLog?.(
      `[codock] 에디터 서버 시작: http://${TUNNEL_EDITOR_HOST}:${this.port}/ (작업 폴더: ${this.workspaceDir})`,
    );
    if (!(await isFileNoSymlinkAsync(path.join(this.serveDir, 'index.html')))) {
      this.onLog?.(
        `[codock] 웹 에디터 빌드(dist/index.html)를 찾지 못했습니다: ${this.serveDir} — 먼저 \`npm run build:web\`를 실행하세요.`,
      );
    }
    return this.getStatus();
  }

  async stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.port = null;
    this.tunnelUrl = null;
    if (!srv) return;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      if (typeof srv.closeAllConnections === 'function') {
        srv.closeAllConnections();
      }
    });
    this.onLog?.('[codock] 에디터 서버를 종료했습니다.');
  }

  private applyCommonHeaders(res: ServerResponse): void {
    res.setHeader('Content-Security-Policy', buildTunnelEditorCsp());
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
  }

  private writeJson(res: ServerResponse, status: number, body: unknown): void {
    // CDK-R76-03: a client may disconnect while an async disk read/write is in flight or a request
    // body errors after a response was already sent — never write to an ended/destroyed response
    // (writeHead after end throws ERR_HTTP_HEADERS_SENT).
    if (res.writableEnded || res.destroyed) return;
    if (!res.headersSent) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    res.end(JSON.stringify(body));
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.applyCommonHeaders(res);

    if (!isAllowedTunnelEditorHost(req.headers.host, this.tunnelUrl)) {
      this.writeJson(res, 403, { error: 'Host not allowed' });
      return;
    }

    const method = (req.method || 'GET').toUpperCase();
    let parsed: URL;
    try {
      parsed = new URL(req.url || '/', `http://${TUNNEL_EDITOR_HOST}`);
    } catch {
      this.writeJson(res, 400, { error: 'Bad Request' });
      return;
    }
    const pathname = parsed.pathname;

    // CDK-R70-07: the only cross-origin API access granted to the two Codock shell origins is the
    // read-only, Bearer-protected `/api/session` probe (GET + CORS preflight OPTIONS). Every other
    // path still requires a loopback/tunnel Origin. No credentials, no wildcard CORS, no other /api/*.
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const shellOrigin = isAllowedTunnelShellOrigin(originHeader) ? originHeader : null;
    const isShellSessionProbe = shellOrigin !== null && pathname === '/api/session' && (method === 'GET' || method === 'OPTIONS');
    if (isShellSessionProbe) {
      res.setHeader('Access-Control-Allow-Origin', shellOrigin);
    }
    if (method === 'OPTIONS') {
      if (!isShellSessionProbe) {
        this.writeJson(res, 403, { error: 'CORS preflight not allowed' });
        return;
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Accept');
      res.setHeader('Access-Control-Max-Age', '600');
      res.writeHead(204);
      res.end();
      return;
    }
    if (!isShellSessionProbe && !isAllowedTunnelEditorOrigin(req.headers.origin, this.tunnelUrl)) {
      this.writeJson(res, 403, { error: 'Origin not allowed' });
      return;
    }

    if (pathname === '/api/health') {
      if (method !== 'GET' && method !== 'HEAD') {
        this.writeJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      this.writeJson(res, 200, { ok: true, service: 'codock-tunnel-editor', mcp: false });
      return;
    }

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
      if (!isAuthorizedTunnelBearer(authHeader, this.token)) {
        this.writeJson(res, 401, { error: 'Unauthorized: Bearer token required' });
        return;
      }
      if (pathname === '/api/session') {
        if (method !== 'GET') {
          this.writeJson(res, 405, { error: 'Method not allowed' });
          return;
        }
        this.writeJson(res, 200, {
          ok: true,
          service: 'codock-tunnel-editor',
          version: this.codockVersion,
          workspace: path.basename(this.workspaceDir) || this.workspaceDir,
          hasProject: await isFileNoSymlinkAsync(path.join(this.workspaceDir, 'codock.project.json')),
          mcp: false,
          shellOrigins: [...CODOCK_SHELL_ORIGINS],
        });
        return;
      }
      if (pathname === '/api/project') {
        // CDK-R71-01: GET reads the PC workspace project; PUT saves it back atomically.
        if (method === 'GET') {
          // CDK-R73-03: async fs.promises read — never blocks the event loop on a 4MB project file.
          void this.handleProjectRead(res);
          return;
        }
        if (method === 'PUT') {
          this.handleProjectWrite(req, res);
          return;
        }
        this.writeJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      // Every unknown /api/* route (including /api/mcp) is 404 for every method: the tunnel
      // editor server never exposes MCP.
      this.writeJson(res, 404, { error: 'Not found' });
      return;
    }

    await this.handleStatic(req, res, pathname, method);
  }

  private async handleProjectRead(res: ServerResponse): Promise<void> {
    const projectPath = path.join(this.workspaceDir, 'codock.project.json');
    // CDK-R70-08: open with O_NOFOLLOW once and validate the opened descriptor with fstat
    // (no lstat→read TOCTOU window; a symlink swapped in afterwards yields ELOOP/403).
    // CDK-R73-03: fs.promises FileHandle read so a large project never blocks the event loop.
    const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
    let fh: Awaited<ReturnType<typeof fs.promises.open>>;
    try {
      fh = await fs.promises.open(projectPath, fs.constants.O_RDONLY | noFollow);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') {
        this.writeJson(res, 404, { error: 'Project not found' });
        return;
      }
      if (code === 'ELOOP' || code === 'EISDIR') {
        this.writeJson(res, 404, { error: 'Project not found' });
        return;
      }
      this.writeJson(res, 500, { error: 'Failed to read project' });
      return;
    }
    try {
      const st = await fh.stat();
      if (!st.isFile()) {
        this.writeJson(res, 404, { error: 'Project not found' });
        return;
      }
      if (st.size > MAX_TUNNEL_EDITOR_PROJECT_BYTES) {
        this.writeJson(res, 413, { error: 'Project file too large', code: 'TOO_LARGE' });
        return;
      }
      const raw = await fh.readFile('utf8');
      let project: unknown;
      try {
        project = JSON.parse(raw) as unknown;
      } catch {
        this.writeJson(res, 500, { error: 'Project file is not valid JSON', code: 'INVALID_JSON' });
        return;
      }
      // CDK-R75-03: valid JSON that is not an object (`[]`, `123`, `"x"`) is not a project file.
      if (!project || typeof project !== 'object' || Array.isArray(project)) {
        this.writeJson(res, 500, { error: 'Project file is not a JSON object', code: 'NOT_PROJECT_OBJECT' });
        return;
      }
      // CDK-R72-04: expose the file mtime, size and a content ETag so the editor can send
      // `If-Match` on save and detect external (MCP/CLI/other editor) changes with 409.
      // CDK-R73-04: the ETag is now a SHA-256 content hash (`"tp-s256-<64hex>-<len>"`).
      const etag = makeTunnelProjectEtag(raw);
      res.setHeader('ETag', etag);
      this.writeJson(res, 200, { ok: true, project, mtimeMs: st.mtimeMs, size: st.size, etag });
    } catch {
      if (!res.headersSent && !res.writableEnded) {
        this.writeJson(res, 500, { error: 'Failed to read project' });
      }
    } finally {
      try {
        await fh.close();
      } catch {
        // ignore close error (handle already closed)
      }
    }
  }

  /**
   * CDK-R71-01: `PUT /api/project` — writes the PC workspace `codock.project.json` atomically.
   * - Bearer + Host/Origin are already enforced by `handleHttp` (same-origin tunnel/loopback only).
   * - Content-Type must be JSON; the body is capped at MAX_TUNNEL_EDITOR_PROJECT_BYTES (413).
   * - The payload is schema-checked (`validateTunnelProjectPayload`) before any file I/O.
   * - The target must be a regular file (a symlink/directory is refused with 409) and the write
   *   goes to an O_CREAT|O_EXCL|O_NOFOLLOW temp file in the same directory → fsync → rename.
   */
  private handleProjectWrite(req: IncomingMessage, res: ServerResponse): void {
    const contentType = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'].trim() : '';
    if (!/^application\/json\b/i.test(contentType)) {
      req.resume();
      this.writeJson(res, 415, { error: 'Content-Type must be application/json' });
      return;
    }
    const rawLength = req.headers['content-length'];
    if (typeof rawLength === 'string' && rawLength.trim()) {
      const declared = Number(rawLength);
      if (!Number.isInteger(declared) || declared < 0) {
        req.resume();
        this.writeJson(res, 400, { error: 'Invalid Content-Length' });
        return;
      }
      if (declared > MAX_TUNNEL_EDITOR_PROJECT_BYTES) {
        req.resume();
        this.writeJson(res, 413, { error: 'Project file too large (max 4MB)' });
        return;
      }
    }

    const chunks: Buffer[] = [];
    let total = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > MAX_TUNNEL_EDITOR_PROJECT_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => {
      if (!res.headersSent && !res.writableEnded) {
        this.writeJson(res, 400, { error: 'Failed to read request body' });
      }
    });
    req.on('end', () => {
      try {
        if (tooLarge) {
          this.writeJson(res, 413, { error: 'Project file too large (max 4MB)' });
          return;
        }
        if (total === 0) {
          this.writeJson(res, 400, { error: 'Empty request body' });
          return;
        }
        const rawJson = Buffer.concat(chunks).toString('utf8');
        // CDK-R72-05: reject duplicate keys / excessive nesting before JSON.parse (and prototype
        // keys are rejected by validateTunnelProjectPayload below).
        const jsonScan = scanTunnelProjectJsonText(rawJson);
        if (!jsonScan.ok) {
          this.writeJson(res, 400, { error: jsonScan.error });
          return;
        }
        let payload: unknown;
        try {
          payload = JSON.parse(rawJson);
        } catch {
          this.writeJson(res, 400, { error: 'Request body is not valid JSON' });
          return;
        }
        const check = validateTunnelProjectPayload(payload);
        if (!check.ok) {
          this.writeJson(res, 400, { error: check.error });
          return;
        }
        // CDK-R72-04: optional optimistic concurrency — `If-Match: <etag>` and/or `baseMtimeMs`.
        const ifMatch =
          typeof req.headers['if-match'] === 'string' ? req.headers['if-match'].trim() : '';
        const payloadRecord = payload as Record<string, unknown>;
        const rawBaseMtime = payloadRecord.baseMtimeMs;
        let baseMtimeMs: number | null | undefined;
        if (rawBaseMtime === undefined) {
          baseMtimeMs = undefined;
        } else if (rawBaseMtime === null) {
          baseMtimeMs = null;
        } else if (typeof rawBaseMtime === 'number' && Number.isFinite(rawBaseMtime)) {
          baseMtimeMs = rawBaseMtime;
        } else {
          this.writeJson(res, 400, { error: 'baseMtimeMs는 숫자 또는 null이어야 합니다.' });
          return;
        }
        // CDK-R72-03 / CDK-R73-03: serialize the conflict check + async atomic write through the FIFO queue.
        void this.projectWriteQueue
          .enqueue(() => this.commitProjectWrite(res, check.project, ifMatch, baseMtimeMs))
          .catch((err) => this.writeJsonOnProjectWriteError(res, err));
      } catch (err) {
        this.writeJsonOnProjectWriteError(res, err);
      }
    });
  }

  private writeJsonOnProjectWriteError(res: ServerResponse, err: unknown): void {
    if (res.writableEnded || res.headersSent) return;
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ELOOP' || code === 'EISDIR' || code === 'ENOTDIR') {
      this.writeJson(res, 409, { error: 'Project path is not a regular file' });
      return;
    }
    if (code === 'ERR_TOO_LARGE' || code === 'EFBIG') {
      this.writeJson(res, 413, { error: 'Project file too large (max 4MB)' });
      return;
    }
    this.writeJson(res, 500, { error: 'Failed to save project' });
  }

  /**
   * CDK-R72-03/04 / CDK-R73-03: runs inside the serialized write queue — re-checks the on-disk
   * ETag/mtime (409 Conflict with the latest project when stale) and only then writes atomically.
   * All file I/O is async (`fs.promises`) so the event loop stays responsive during a 4MB write.
   */
  private async commitProjectWrite(
    res: ServerResponse,
    project: Record<string, unknown>,
    ifMatch: string,
    baseMtimeMs: number | null | undefined,
  ): Promise<void> {
    if (res.writableEnded || res.destroyed) return;
    try {
      const conflict = await this.detectProjectWriteConflict(ifMatch, baseMtimeMs);
      if (conflict) {
        this.writeJson(res, 409, {
          error: 'Project file changed on disk',
          code: 'STALE',
          conflict,
        });
        return;
      }
      const saved = await this.writeProjectAtomic(project);
      this.writeJson(res, 200, {
        ok: true,
        savedAt: saved.savedAt,
        bytes: saved.bytes,
        file: TUNNEL_PROJECT_FILE_NAME,
        etag: saved.etag,
        mtimeMs: saved.mtimeMs,
      });
    } catch (err) {
      this.writeJsonOnProjectWriteError(res, err);
    }
  }

  /**
   * CDK-R72-04 / CDK-R73-03: reads the current `codock.project.json` (O_NOFOLLOW, fstat-validated)
   * for the optimistic concurrency check via `fs.promises`. Throws ELOOP for a symlink / non-regular entry.
   */
  private async readProjectFileSnapshot(): Promise<{
    exists: boolean;
    etag: string | null;
    mtimeMs: number | null;
    project: Record<string, unknown> | null;
    unreadable: 'too-large' | 'invalid-json' | 'not-project-object' | null;
  }> {
    const projectPath = path.join(this.workspaceDir, TUNNEL_PROJECT_FILE_NAME);
    const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
    let fh: Awaited<ReturnType<typeof fs.promises.open>>;
    try {
      fh = await fs.promises.open(projectPath, fs.constants.O_RDONLY | noFollow);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return { exists: false, etag: null, mtimeMs: null, project: null, unreadable: null };
      }
      throw err;
    }
    try {
      const st = await fh.stat();
      if (!st.isFile()) {
        const err = new Error('Project path is not a regular file') as NodeJS.ErrnoException;
        err.code = 'ELOOP';
        throw err;
      }
      if (st.size > MAX_TUNNEL_EDITOR_PROJECT_BYTES) {
        // CDK-R74-04: exists but unreadable (over 4MB) — `unreadable` lets the editor explain it
        // instead of claiming the PC file vanished.
        return { exists: true, etag: null, mtimeMs: st.mtimeMs, project: null, unreadable: 'too-large' };
      }
      const raw = await fh.readFile('utf8');
      let project: Record<string, unknown> | null = null;
      // CDK-R75-03: distinguish a JSON syntax error (`invalid-json`) from valid JSON that is not a
      // project object (`not-project-object` — `[]`, `123`, `"x"`, `null`) so the editor copy is accurate.
      let unreadable: 'too-large' | 'invalid-json' | 'not-project-object' | null = null;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          project = parsed as Record<string, unknown>;
        } else {
          unreadable = 'not-project-object';
        }
      } catch {
        unreadable = 'invalid-json';
      }
      return { exists: true, etag: makeTunnelProjectEtag(raw), mtimeMs: st.mtimeMs, project, unreadable };
    } finally {
      try {
        await fh.close();
      } catch {
        // ignore close error (handle already closed)
      }
    }
  }

  /** Returns a conflict payload when `If-Match` / `baseMtimeMs` no longer match the file on disk. */
  private async detectProjectWriteConflict(
    ifMatch: string,
    baseMtimeMs: number | null | undefined,
  ): Promise<Record<string, unknown> | null> {
    const hasIfMatch = ifMatch.length > 0 && ifMatch !== '*';
    const hasBase = baseMtimeMs !== undefined;
    if (!hasIfMatch && !hasBase) return null;
    const current = await this.readProjectFileSnapshot();
    let stale = false;
    let reason = '';
    if (hasIfMatch) {
      if (!current.exists || !current.etag || current.etag !== ifMatch) {
        stale = true;
        reason = current.exists ? 'etag-mismatch' : 'missing';
      }
    }
    if (!stale && hasBase) {
      if (baseMtimeMs === null) {
        if (current.exists) {
          stale = true;
          reason = 'already-exists';
        }
      } else if (!current.exists || current.mtimeMs === null || current.mtimeMs !== baseMtimeMs) {
        stale = true;
        reason = current.exists ? 'mtime-mismatch' : 'missing';
      }
    }
    if (!stale) return null;
    return {
      exists: current.exists,
      reason,
      etag: current.etag,
      mtimeMs: current.mtimeMs,
      project: current.project,
      // CDK-R74-04: `exists:true, project:null` is only unreadable when this says so.
      unreadable: current.unreadable,
    };
  }

  private async writeProjectAtomic(project: Record<string, unknown>): Promise<{ savedAt: string; bytes: number; etag: string; mtimeMs: number | null }> {
    const projectPath = path.join(this.workspaceDir, TUNNEL_PROJECT_FILE_NAME);
    // Refuse to overwrite a symlink or a non-regular entry (defence in depth; the rename below
    // would replace the entry itself, but never follow it).
    try {
      const existing = await fs.promises.lstat(projectPath);
      if (existing.isSymbolicLink() || !existing.isFile()) {
        const err = new Error('Project path is not a regular file') as NodeJS.ErrnoException;
        err.code = 'ELOOP';
        throw err;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
    const content = `${JSON.stringify(project, null, 2)}\n`;
    const buf = Buffer.from(content, 'utf8');
    if (buf.length > MAX_TUNNEL_EDITOR_PROJECT_BYTES) {
      const err = new Error('Project file too large (max 4MB)') as NodeJS.ErrnoException;
      err.code = 'ERR_TOO_LARGE';
      throw err;
    }
    const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
    const tmpName = `.${TUNNEL_PROJECT_FILE_NAME}.${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const tmpPath = path.join(this.workspaceDir, tmpName);
    let fh: Awaited<ReturnType<typeof fs.promises.open>> | null = null;
    let tmpCreated = false;
    try {
      // CDK-R73-03: async FileHandle — open O_CREAT|O_EXCL|O_NOFOLLOW → write → fsync → close → rename.
      fh = await fs.promises.open(
        tmpPath,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | noFollow,
        0o600,
      );
      tmpCreated = true;
      await fh.writeFile(buf);
      try {
        await fh.sync();
      } catch {
        // fsync is best-effort (some network filesystems reject it)
      }
      await fh.close();
      fh = null;
      await fs.promises.rename(tmpPath, projectPath);
      tmpCreated = false;
    } finally {
      if (fh !== null) {
        try {
          await fh.close();
        } catch {
          // ignore close error (handle already closed)
        }
      }
      if (tmpCreated) {
        try {
          await fs.promises.unlink(tmpPath);
        } catch {
          // ignore cleanup error
        }
      }
    }
    const savedAt = new Date().toISOString();
    let mtimeMs: number | null = null;
    try {
      mtimeMs = (await fs.promises.stat(projectPath)).mtimeMs;
    } catch {
      mtimeMs = null;
    }
    return { savedAt, bytes: buf.length, etag: makeTunnelProjectEtag(content), mtimeMs };
  }

  // CDK-R74-05: async pre-lookups (realpath / lstat / index check) — the O_NOFOLLOW fd block
  // below stays synchronous on purpose: its fd-ownership contract (CDK-R70-08b, CDK-R71-04a) is
  // audited and a single open/fstat/stream on a local bundle is well under a millisecond.
  private async handleStatic(req: IncomingMessage, res: ServerResponse, rawPathname: string, method: string): Promise<void> {
    if (method !== 'GET' && method !== 'HEAD') {
      this.writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const indexHtml = path.join(this.serveDir, 'index.html');
    if (!(await isFileNoSymlinkAsync(indexHtml))) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        error: '웹 에디터 빌드가 없습니다. Codock 저장소에서 `npm run build:web`을 먼저 실행한 뒤 다시 시도하세요.',
      }));
      return;
    }

    let decoded: string;
    try {
      decoded = decodeURIComponent(rawPathname);
    } catch {
      this.writeJson(res, 400, { error: 'Bad Request' });
      return;
    }
    if (decoded.includes('\0') || decoded.includes('\\')) {
      this.writeJson(res, 400, { error: 'Bad Request' });
      return;
    }
    const segments = decoded.split('/').filter(Boolean);
    if (segments.some((s) => s === '..' || s === '.' || s.startsWith('.'))) {
      this.writeJson(res, 403, { error: 'Forbidden' });
      return;
    }

    let realServeRoot: string;
    try {
      realServeRoot = await fs.promises.realpath(this.serveDir);
    } catch {
      this.writeJson(res, 503, { error: '웹 에디터 빌드를 찾지 못했습니다. `npm run build:web`을 먼저 실행하세요.' });
      return;
    }

    const serveFile = async (filePath: string): Promise<void> => {
      let realFile: string;
      try {
        realFile = await fs.promises.realpath(filePath);
      } catch {
        this.writeJson(res, 404, { error: 'Not found' });
        return;
      }
      if (realFile !== realServeRoot && !realFile.startsWith(realServeRoot + path.sep)) {
        this.writeJson(res, 403, { error: 'Forbidden' });
        return;
      }
      // CDK-R70-08: open ONCE with O_NOFOLLOW and stream from the validated descriptor
      // (realpath→stat→open by path could follow a symlink swapped in between).
      // CDK-R71-04: fd ownership is tracked explicitly (closeFd + finally + destroy on res 'close')
      // so a sync writeHead/createReadStream failure or an early client disconnect never leaks an fd.
      const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
      let fd: number;
      try {
        fd = fs.openSync(realFile, fs.constants.O_RDONLY | noFollow);
      } catch {
        this.writeJson(res, 404, { error: 'Not found' });
        return;
      }
      let stream: fs.ReadStream | null = null;
      let fdOwnedByThisFrame = true;
      const closeFd = (): void => {
        if (!fdOwnedByThisFrame) return;
        fdOwnedByThisFrame = false;
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close error (fd already closed)
        }
      };
      try {
        const st = fs.fstatSync(fd);
        if (!st.isFile()) {
          closeFd();
          this.writeJson(res, 404, { error: 'Not found' });
          return;
        }
        const ext = path.extname(realFile).toLowerCase();
        const headers = {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Content-Length': String(st.size),
        };
        if (method === 'HEAD') {
          res.writeHead(200, headers);
          closeFd();
          res.end();
          return;
        }
        // Build the stream (fd ownership → autoClose) BEFORE writeHead so a synchronous stream
        // failure can still answer with a clean JSON 500 instead of throwing after headers.
        try {
          stream = fs.createReadStream('', { fd, autoClose: true });
        } catch {
          closeFd();
          this.writeJson(res, 500, { error: 'Failed to read file' });
          return;
        }
        fdOwnedByThisFrame = false;
        const activeStream = stream;
        activeStream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        res.on('close', () => {
          if (!activeStream.destroyed) activeStream.destroy();
        });
        res.writeHead(200, headers);
        activeStream.pipe(res);
      } catch {
        closeFd();
        if (stream && !stream.destroyed) {
          try {
            stream.destroy();
          } catch {
            // ignore stream cleanup error
          }
        }
        if (!res.headersSent) {
          this.writeJson(res, 500, { error: 'Failed to read file' });
        } else if (!res.writableEnded) {
          res.end();
        }
      }
    };

    if (segments.length === 0) {
      await serveFile(indexHtml);
      return;
    }
    const candidate = path.resolve(this.serveDir, ...segments);
    if (candidate !== this.serveDir && !candidate.startsWith(this.serveDir + path.sep)) {
      this.writeJson(res, 403, { error: 'Forbidden' });
      return;
    }
    let exists = false;
    try {
      exists = (await fs.promises.lstat(candidate)).isFile();
    } catch {
      exists = false;
    }
    if (exists) {
      await serveFile(candidate);
      return;
    }
    // SPA fallback for extensionless routes only; never for asset requests.
    if (!path.extname(decoded)) {
      await serveFile(indexHtml);
      return;
    }
    this.writeJson(res, 404, { error: 'Not found' });
  }
}

export function createTunnelEditorServer(options: TunnelEditorServerOptions): TunnelEditorServer {
  return new TunnelEditorServer(options);
}
