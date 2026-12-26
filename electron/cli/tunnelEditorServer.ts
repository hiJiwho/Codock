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
    if (!isFileNoSymlink(path.join(this.serveDir, 'index.html'))) {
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
      if (method !== 'GET') {
        this.writeJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      if (pathname === '/api/session') {
        this.writeJson(res, 200, {
          ok: true,
          service: 'codock-tunnel-editor',
          version: this.codockVersion,
          workspace: path.basename(this.workspaceDir) || this.workspaceDir,
          hasProject: isFileNoSymlink(path.join(this.workspaceDir, 'codock.project.json')),
          mcp: false,
          shellOrigins: [...CODOCK_SHELL_ORIGINS],
        });
        return;
      }
      if (pathname === '/api/project') {
        this.handleProjectRead(res);
        return;
      }
      this.writeJson(res, 404, { error: 'Not found' });
      return;
    }

    this.handleStatic(req, res, pathname, method);
  }

  private handleProjectRead(res: ServerResponse): void {
    const projectPath = path.join(this.workspaceDir, 'codock.project.json');
    // CDK-R70-08: open with O_NOFOLLOW once and validate the opened descriptor with fstatSync
    // (no lstat→read TOCTOU window; a symlink swapped in afterwards yields ELOOP/403).
    const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
    let fd: number;
    try {
      fd = fs.openSync(projectPath, fs.constants.O_RDONLY | noFollow);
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
      const st = fs.fstatSync(fd);
      if (!st.isFile()) {
        this.writeJson(res, 404, { error: 'Project not found' });
        return;
      }
      if (st.size > MAX_TUNNEL_EDITOR_PROJECT_BYTES) {
        this.writeJson(res, 413, { error: 'Project file too large' });
        return;
      }
      const raw = fs.readFileSync(fd, 'utf8');
      let project: unknown;
      try {
        project = JSON.parse(raw) as unknown;
      } catch {
        this.writeJson(res, 500, { error: 'Project file is not valid JSON' });
        return;
      }
      this.writeJson(res, 200, { ok: true, project });
    } catch {
      this.writeJson(res, 500, { error: 'Failed to read project' });
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close error (fd already closed)
      }
    }
  }

  private handleStatic(req: IncomingMessage, res: ServerResponse, rawPathname: string, method: string): void {
    if (method !== 'GET' && method !== 'HEAD') {
      this.writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const indexHtml = path.join(this.serveDir, 'index.html');
    if (!isFileNoSymlink(indexHtml)) {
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
      realServeRoot = fs.realpathSync(this.serveDir);
    } catch {
      this.writeJson(res, 503, { error: '웹 에디터 빌드를 찾지 못했습니다. `npm run build:web`을 먼저 실행하세요.' });
      return;
    }

    const serveFile = (filePath: string): void => {
      let realFile: string;
      try {
        realFile = fs.realpathSync(filePath);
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
      const noFollow = typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0;
      let fd: number;
      try {
        fd = fs.openSync(realFile, fs.constants.O_RDONLY | noFollow);
      } catch {
        this.writeJson(res, 404, { error: 'Not found' });
        return;
      }
      let st: fs.Stats;
      try {
        st = fs.fstatSync(fd);
      } catch {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close error
        }
        this.writeJson(res, 404, { error: 'Not found' });
        return;
      }
      if (!st.isFile()) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close error
        }
        this.writeJson(res, 404, { error: 'Not found' });
        return;
      }
      const ext = path.extname(realFile).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': String(st.size),
      });
      if (method === 'HEAD') {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close error
        }
        res.end();
        return;
      }
      let stream: fs.ReadStream;
      try {
        stream = fs.createReadStream('', { fd, autoClose: true });
      } catch {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore close error
        }
        this.writeJson(res, 500, { error: 'Failed to read file' });
        return;
      }
      stream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
    };

    if (segments.length === 0) {
      serveFile(indexHtml);
      return;
    }
    const candidate = path.resolve(this.serveDir, ...segments);
    if (candidate !== this.serveDir && !candidate.startsWith(this.serveDir + path.sep)) {
      this.writeJson(res, 403, { error: 'Forbidden' });
      return;
    }
    let exists = false;
    try {
      exists = fs.lstatSync(candidate).isFile();
    } catch {
      exists = false;
    }
    if (exists) {
      serveFile(candidate);
      return;
    }
    // SPA fallback for extensionless routes only; never for asset requests.
    if (!path.extname(decoded)) {
      serveFile(indexHtml);
      return;
    }
    this.writeJson(res, 404, { error: 'Not found' });
  }
}

export function createTunnelEditorServer(options: TunnelEditorServerOptions): TunnelEditorServer {
  return new TunnelEditorServer(options);
}
