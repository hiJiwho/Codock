/**
 * Codock Electron Google OAuth Popup & Loopback Callback Helpers (S12).
 *
 * Security invariants:
 *  - Only `https://login.bodock.753210.xyz/` with `app=codock` may open as an in-app popup window.
 *  - Popup BrowserWindow runs with `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`.
 *  - Popup navigation is strictly restricted to `login.bodock.753210.xyz`, `accounts.google.com`,
 *    `*.google.com`, and `*.gstatic.com` (https only, no credentials, no custom port).
 *  - All other external URLs continue to be denied and routed to `shell.openExternal`.
 *  - Packaged Electron (`file://` origin) cannot use cross-origin `postMessage` or https redirects
 *    to `file://`, so loopback login binds a temporary ephemeral HTTP server on `127.0.0.1:0`
 *    expecting `GET /oauth-callback?auth=success&token=...&accessToken=...&email=...&state=...`
 *    with constant-time `state` validation and immediate teardown.
 */

import crypto from 'node:crypto';
import http from 'node:http';

export const OAUTH_BROKER_ORIGIN = 'https://login.bodock.753210.xyz';
export const OAUTH_BROKER_HOST = 'login.bodock.753210.xyz';
export const OAUTH_REQUIRED_APP = 'codock';
export const OAUTH_LOOPBACK_PATH = '/oauth-callback';
export const OAUTH_DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

export interface OAuthPopupWindowOptions {
  width: number;
  height: number;
  autoHideMenuBar: boolean;
  webPreferences: {
    nodeIntegration: false;
    contextIsolation: true;
    sandbox: true;
  };
}

export interface LoopbackOAuthResult {
  ok: boolean;
  accessToken?: string;
  email?: string;
  expiresIn?: number;
  state?: string;
  error?: string;
}

export interface LoopbackOAuthServerHandle {
  port: number;
  expectedState: string;
  redirectUrl: string;
  loginUrl: string;
  waitForResult(): Promise<LoopbackOAuthResult>;
  close(): void;
}

export interface CreateLoopbackOAuthOptions {
  expectedState?: string;
  scope?: string;
  target?: 'win' | 'desktop' | 'app';
  timeoutMs?: number;
}

function isAllowedGoogleHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === OAUTH_BROKER_HOST) return true;
  if (host === 'accounts.google.com') return true;
  if (host === 'google.com' || host.endsWith('.google.com')) return true;
  if (host === 'gstatic.com' || host.endsWith('.gstatic.com')) return true;
  return false;
}

/**
 * Returns `true` only when `rawUrl` is `https://login.bodock.753210.xyz/` with `app=codock`
 * (no embedded credentials, no custom port).
 */
export function isAllowedOAuthPopupOpenUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  if (parsed.hostname.toLowerCase() !== OAUTH_BROKER_HOST) return false;
  if (parsed.pathname !== '/' && parsed.pathname !== '') return false;
  return parsed.searchParams.get('app') === OAUTH_REQUIRED_APP;
}

/**
 * Navigation host allowlist enforced on the OAuth popup child window (`did-create-window`).
 * Allows only `login.bodock.753210.xyz`, `accounts.google.com`, `*.google.com`, and `*.gstatic.com`.
 */
export function isAllowedOAuthNavigationUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password || parsed.port) return false;
  return isAllowedGoogleHost(parsed.hostname);
}

/**
 * Safe, isolated `BrowserWindowConstructorOptions` for the in-app OAuth popup.
 */
export function buildElectronOAuthPopupWindowOptions(): OAuthPopupWindowOptions {
  return {
    width: 520,
    height: 680,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  };
}

/**
 * Constant-time string comparison for OAuth `state` verification.
 */
export function constantTimeEqualState(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Builds the broker URL for desktop loopback login:
 * `https://login.bodock.753210.xyz/?app=codock&target=<desktop|win|app>&port=<port>&scope=...&state=...`
 */
export function buildDesktopLoopbackLoginUrl(params: {
  port: number;
  state: string;
  scope?: string;
  target?: 'win' | 'desktop' | 'app';
}): string {
  const url = new URL(`${OAUTH_BROKER_ORIGIN}/`);
  url.searchParams.set('app', OAUTH_REQUIRED_APP);
  url.searchParams.set('target', params.target ?? 'desktop');
  url.searchParams.set('port', String(params.port));
  url.searchParams.set('scope', params.scope ?? 'drive.appdata');
  url.searchParams.set('state', params.state);
  return url.toString();
}

const STATIC_OK_HTML =
  '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Codock 로그인 완료</title></head>' +
  '<body style="font-family:system-ui,sans-serif;padding:32px;text-align:center;">' +
  '<h2>Google 로그인이 완료되었습니다.</h2><p>이 창을 닫고 Codock으로 돌아가세요.</p>' +
  '<script>setTimeout(function(){window.close();},400);</script></body></html>';

const STATIC_ERR_HTML =
  '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Codock 로그인 실패</title></head>' +
  '<body style="font-family:system-ui,sans-serif;padding:32px;text-align:center;">' +
  '<h2>로그인을 완료하지 못했습니다.</h2><p>이 창을 닫고 Codock에서 다시 시도해 주세요.</p></body></html>';

function sendStaticHtml(res: http.ServerResponse, statusCode: number, body: string): void {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

/**
 * Starts a temporary ephemeral loopback HTTP server on `127.0.0.1:0` to receive
 * the Bo-dock OAuth broker callback (`GET /oauth-callback`).
 * Closes automatically after the first callback, timeout, or explicit `close()`.
 */
export async function createLoopbackOAuthServer(
  options: CreateLoopbackOAuthOptions = {},
): Promise<LoopbackOAuthServerHandle> {
  const expectedState =
    typeof options.expectedState === 'string' && options.expectedState.trim()
      ? options.expectedState.trim()
      : crypto.randomBytes(24).toString('base64url');
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : OAUTH_DEFAULT_TIMEOUT_MS;

  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolveResult!: (res: LoopbackOAuthResult) => void;
  const resultPromise = new Promise<LoopbackOAuthResult>((resolve) => {
    resolveResult = resolve;
  });

  const server = http.createServer((req, res) => {
    if (settled) {
      sendStaticHtml(res, 410, STATIC_ERR_HTML);
      return;
    }
    const method = req.method ?? 'GET';
    if (method !== 'GET') {
      sendStaticHtml(res, 405, STATIC_ERR_HTML);
      return;
    }
    let reqUrl: URL;
    try {
      reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      sendStaticHtml(res, 400, STATIC_ERR_HTML);
      return;
    }
    if (reqUrl.pathname !== OAUTH_LOOPBACK_PATH) {
      sendStaticHtml(res, 404, STATIC_ERR_HTML);
      return;
    }

    const q = reqUrl.searchParams;
    const rawState = (q.get('state') ?? '').trim();
    if (!rawState || !constantTimeEqualState(expectedState, rawState)) {
      sendStaticHtml(res, 400, STATIC_ERR_HTML);
      finish({ ok: false, error: 'Google OAuth state 검증에 실패했습니다.' });
      return;
    }

    const authFlag = (q.get('auth') ?? '').trim().toLowerCase();
    const errorParam = (q.get('error') ?? '').trim();
    if (errorParam || authFlag === 'error' || authFlag === 'cancel') {
      sendStaticHtml(res, 200, STATIC_ERR_HTML);
      finish({ ok: false, error: errorParam || 'Google 로그인이 취소되거나 실패했습니다.', state: rawState });
      return;
    }

    const accessToken = (q.get('accessToken') ?? q.get('access_token') ?? q.get('token') ?? '').trim();
    if (!accessToken || (authFlag && authFlag !== 'success')) {
      sendStaticHtml(res, 400, STATIC_ERR_HTML);
      finish({ ok: false, error: 'Google OAuth accessToken을 받지 못했습니다.', state: rawState });
      return;
    }

    const email = (q.get('email') ?? '').trim() || undefined;
    const expiresRaw = Number(q.get('expiresIn') ?? q.get('expires_in'));
    const expiresIn = Number.isFinite(expiresRaw) && expiresRaw > 0 ? expiresRaw : undefined;

    sendStaticHtml(res, 200, STATIC_OK_HTML);
    finish({ ok: true, accessToken, email, expiresIn, state: rawState });
  });

  const finish = (result: LoopbackOAuthResult): void => {
    if (settled) return;
    settled = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    try {
      server.close();
    } catch {
      // ignore close error
    }
    resolveResult(result);
  };

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('E_OAUTH_LOOPBACK_BIND: Failed to bind ephemeral 127.0.0.1 loopback port.');
  }

  timer = setTimeout(() => {
    finish({ ok: false, error: 'Google 로그인 시간이 초과되었습니다. 다시 시도해 주세요.' });
  }, timeoutMs);
  timer.unref?.();

  const port = addr.port;
  const redirectUrl = `http://127.0.0.1:${port}${OAUTH_LOOPBACK_PATH}`;
  const loginUrl = buildDesktopLoopbackLoginUrl({
    port,
    state: expectedState,
    scope: options.scope,
    target: options.target,
  });

  return {
    port,
    expectedState,
    redirectUrl,
    loginUrl,
    waitForResult: () => resultPromise,
    close: () => finish({ ok: false, error: 'Google 로그인이 취소되었습니다.' }),
  };
}
