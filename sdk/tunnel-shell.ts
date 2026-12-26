/**
 * Codock reverse-tunnel shell shared rules (CLI editor server ↔ codock.753210.xyz shell page).
 *
 * Security invariants:
 * - Only a single-label Cloudflare Quick Tunnel origin (`https://<label>.trycloudflare.com`) is accepted.
 * - The per-session Bearer token travels in the URL fragment (`#token=...`) ONLY — never in the query.
 * - The editor server may be framed only by the two Codock sites below (`frame-ancestors`), and never
 *   sends `X-Frame-Options`.
 * - The web shell exposes NO MCP endpoint: MCP/AI access exists only through the local CLI tunnel.
 */

export const CODOCK_SHELL_ORIGIN = 'https://codock.753210.xyz';
export const CODOCK_EDIT_ORIGIN = 'https://edit.codock.753210.xyz';
export const CODOCK_SHELL_ORIGINS = [CODOCK_SHELL_ORIGIN, CODOCK_EDIT_ORIGIN] as const;
export const TUNNEL_EDITOR_DEFAULT_PORT = 47821;
export const TUNNEL_SESSION_TOKEN_RE = /^cdk_[0-9a-f]{36}$/;
export const MAX_TUNNEL_PARAM_LENGTH = 512;

/** CDK-R70-03: shell UX timeouts (connect quickly, never leave a spinner for long). */
export const TUNNEL_SESSION_CHECK_TIMEOUT_MS = 4000;
export const TUNNEL_IFRAME_LOAD_TIMEOUT_MS = 8000;
export const TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS = 10_000;

/** CDK-R70-03: token placeholder used whenever an error/status string is rendered. */
export const TUNNEL_TOKEN_REDACTION = 'cdk_••••';

/**
 * CDK-R70-03: least-privilege sandbox flags for the tunnel-served editor iframe.
 * - allow-scripts + allow-same-origin: required for the SPA + its own localStorage drafts.
 * - allow-forms: editor dialogs/export forms.
 * - allow-downloads: `.web.BDM` / export downloads (blob download inside the iframe).
 * - allow-popups (+ escape-sandbox): "새 팝업 창으로 앱 실행" preview window behaves as a normal window.
 * - allow-modals: preview alert/confirm.
 * Deliberately NOT granted: allow-top-navigation / allow-top-navigation-by-user-activation,
 * so the tunneled page can never navigate the outer `codock.753210.xyz` shell away (phishing guard).
 */
export const TUNNEL_IFRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals';

/** Masks any tunnel session token (and `#token=` fragment values) before text is rendered or logged. */
export function redactTunnelSecret(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/cdk_[0-9a-fA-F]{8,64}/g, TUNNEL_TOKEN_REDACTION)
    .replace(/(#token=)[^\s&"'<>]+/gi, `$1${TUNNEL_TOKEN_REDACTION}`);
}

const TRYCLOUDFLARE_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/;
const CONTROL_OR_SPACE_RE = /[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/;
const LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i;

export type TunnelQueryValidation = { ok: true; url: string } | { ok: false; error: string };

export function isValidTunnelSessionToken(token: unknown): token is string {
  return typeof token === 'string' && TUNNEL_SESSION_TOKEN_RE.test(token);
}

/**
 * Validates a `tunnel` query value. Accepts ONLY a canonical, single-label Cloudflare Quick Tunnel
 * origin such as `https://abc-def.trycloudflare.com` (no credentials, port, path, query or hash).
 */
export function validateTunnelQueryParam(raw: string | null | undefined): TunnelQueryValidation {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: '터널 주소(tunnel)가 없습니다. CLI가 출력한 전체 주소를 사용해 주세요.' };
  }
  const value = raw.trim();
  if (value.length > MAX_TUNNEL_PARAM_LENGTH) {
    return { ok: false, error: `터널 주소가 최대 ${MAX_TUNNEL_PARAM_LENGTH}자를 초과했습니다.` };
  }
  if (CONTROL_OR_SPACE_RE.test(value) || value.includes('\\')) {
    return { ok: false, error: '터널 주소에 허용되지 않는 문자(공백·제어 문자·역슬래시)가 포함되어 있습니다.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, error: '터널 주소 형식이 올바르지 않습니다. https://<이름>.trycloudflare.com 형식이어야 합니다.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: '터널 주소는 https://여야 합니다.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: '터널 주소에 인증 정보(user@host)를 포함할 수 없습니다.' };
  }
  if (parsed.port) {
    return { ok: false, error: '터널 주소에는 포트를 지정할 수 없습니다.' };
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return { ok: false, error: '터널 주소는 경로·쿼리·해시가 없는 https://<이름>.trycloudflare.com 루트 주소만 허용됩니다.' };
  }
  if (!TRYCLOUDFLARE_HOST_RE.test(parsed.hostname.toLowerCase())) {
    return { ok: false, error: 'Cloudflare Quick Tunnel 주소(https://<단일 라벨>.trycloudflare.com)만 연결할 수 있습니다.' };
  }
  if (value !== parsed.origin) {
    return { ok: false, error: '터널 주소는 https://<이름>.trycloudflare.com 형식으로 정규화해 주세요.' };
  }
  return { ok: true, url: parsed.origin };
}

/**
 * Builds the address the CLI prints: `https://codock.753210.xyz/?tunnel=<encoded-trycloudflare-url>#token=<token>`.
 * The token is placed in the fragment ONLY (never in the query string).
 */
export function buildTunnelShellUrl(tunnelUrl: string, token: string): string {
  const validated = validateTunnelQueryParam(tunnelUrl);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  if (!isValidTunnelSessionToken(token)) {
    throw new Error('세션 토큰 형식이 올바르지 않습니다. (cdk_ + 36자리 소문자 16진수)');
  }
  return `${CODOCK_SHELL_ORIGIN}/?tunnel=${encodeURIComponent(validated.url)}#token=${token}`;
}

/**
 * Builds the iframe `src` for the shell page. The token is appended as a URL fragment only.
 */
export function buildTunnelIframeSrc(tunnelUrl: string, token: string): string {
  const validated = validateTunnelQueryParam(tunnelUrl);
  if (!validated.ok) {
    throw new Error(validated.error);
  }
  if (!isValidTunnelSessionToken(token)) {
    throw new Error('세션 토큰 형식이 올바르지 않습니다. (cdk_ + 36자리 소문자 16진수)');
  }
  return `${validated.url}/#token=${token}`;
}

function stripLeading(value: string, ch: string): string {
  return value.startsWith(ch) ? value.slice(1) : value;
}

/** Reads the per-session token from the iframe page's own `#token=` fragment (null when absent/invalid). */
export function readTunnelSessionTokenFromHash(hash: string): string | null {
  if (typeof hash !== 'string' || !hash) return null;
  try {
    const token = new URLSearchParams(stripLeading(hash, '#')).get('token');
    return isValidTunnelSessionToken(token) ? token : null;
  } catch {
    return null;
  }
}

export type TunnelShellParseErrorCode =
  | 'malformed-search'
  | 'query-token'
  | 'missing-tunnel'
  | 'invalid-tunnel'
  | 'duplicate-tunnel'
  | 'malformed-hash'
  | 'missing-token'
  | 'invalid-token';

export type TunnelShellLocation =
  | { active: false }
  | { active: true; ok: true; tunnelUrl: string; token: string; iframeSrc: string }
  | { active: true; ok: false; code: TunnelShellParseErrorCode; error: string };

/** CDK-R70-03: maps a parse failure to one of the two pre-connect cards (① 주소 오류 / ② 토큰 오류). */
export function classifyTunnelShellParseFailure(code: TunnelShellParseErrorCode): 'invalid-address' | 'missing-token' {
  return code === 'missing-token' || code === 'invalid-token' ? 'missing-token' : 'invalid-address';
}

export type TunnelShellSessionState = 'checking' | 'ok' | 'expired' | 'offline';
export type TunnelShellPhase = 'connecting' | 'connected' | 'expired' | 'offline' | 'disconnected';

/** Classifies the `/api/session` probe result. 401/403 → expired; anything else non-200 → offline. */
export function classifyTunnelSessionResponse(status: number | null | undefined): TunnelShellSessionState {
  if (status === 200) return 'ok';
  if (status === 401 || status === 403) return 'expired';
  return 'offline';
}

/**
 * Derives the shell status card from the session probe and iframe lifecycle.
 * ③ expired > ④ offline > ⑦ disconnected > ⑥ connected > ⑤ connecting
 */
export function deriveTunnelShellPhase(input: {
  sessionState: TunnelShellSessionState;
  frameLoaded: boolean;
  frameError: boolean;
  frameTimedOut?: boolean;
}): TunnelShellPhase {
  if (input.sessionState === 'expired') return 'expired';
  if (input.sessionState === 'offline') return 'offline';
  if (input.frameError) return 'disconnected';
  if (input.sessionState === 'ok' && input.frameLoaded) return 'connected';
  if (input.sessionState === 'ok' && input.frameTimedOut) return 'offline';
  return 'connecting';
}

/**
 * CDK-R74-01: once the tunnel editor iframe has loaded (`frameLoaded`), the iframe MUST stay
 * mounted. A tab-return `/api/session` re-check that fails transiently (Wi-Fi switch, laptop lid,
 * tunnel restart in progress) sets `sessionState='offline'`; unmounting the iframe there would
 * destroy the editor document and every edit not yet written to localStorage (400ms) or the PC
 * file (1.5s debounce) with no pagehide flush. The shell therefore keeps the iframe and only
 * covers it with a reconnect overlay until a re-check succeeds (or the user hits 새로고침).
 */
export function shouldKeepTunnelIframeMounted(input: {
  sessionState: TunnelShellSessionState;
  frameLoaded: boolean;
}): boolean {
  return input.sessionState === 'ok' || input.frameLoaded === true;
}

export type TunnelShellOverlayKind = 'blocking' | 'reconnect-overlay' | 'none';

export interface TunnelShellPresentation {
  phase: TunnelShellPhase;
  /** Whether the `<iframe>` stays in the DOM for this state. */
  iframeMounted: boolean;
  /** `reconnect-overlay`: iframe kept alive underneath → translucent reconnect overlay only. */
  overlay: TunnelShellOverlayKind;
  /** True when a retry must re-probe `/api/session` only and never recreate the iframe. */
  preserveIframeOnRetry: boolean;
}

/**
 * CDK-R74-01: single decision table for the tunnel shell render:
 * - Before the iframe has loaded: R70 behaviour (`sessionState === 'ok'` mounts it, cards block).
 * - After it loaded: the iframe stays mounted for every state; `offline`/`expired` become a
 *   reconnect overlay on top of the live editor and 「다시 연결」 only re-probes the session.
 */
export function presentTunnelShell(input: {
  sessionState: TunnelShellSessionState;
  frameLoaded: boolean;
  frameError: boolean;
  frameTimedOut?: boolean;
}): TunnelShellPresentation {
  const phase = deriveTunnelShellPhase(input);
  const iframeMounted = shouldKeepTunnelIframeMounted({
    sessionState: input.sessionState,
    frameLoaded: input.frameLoaded,
  });
  const keepAlive = input.frameLoaded === true;
  const blockedPhase = phase === 'offline' || phase === 'expired';
  return {
    phase,
    iframeMounted,
    overlay: blockedPhase ? (keepAlive ? 'reconnect-overlay' : 'blocking') : 'none',
    preserveIframeOnRetry: keepAlive,
  };
}

export type TunnelDisconnectedRetryAction = 'reconnect' | 'recreate';

/**
 * CDK-R75-02: what the 「다시 연결」 button on the `disconnected` (`frameError`) banner should do.
 * A loaded iframe may still hold unsaved in-memory edits, so the first retry only re-probes
 * `/api/session` (never recreates the iframe). Only when the frame error persists after that
 * reconnect attempt does the button fall back to recreating the iframe (`handleRetry`).
 */
export function classifyTunnelDisconnectedRetry(input: {
  frameLoaded: boolean;
  reconnectAttempted: boolean;
}): TunnelDisconnectedRetryAction {
  if (input.frameLoaded === true && input.reconnectAttempted !== true) return 'reconnect';
  return 'recreate';
}

/** `Authorization` header value for the shell's `/api/session` probe (Bearer only, never a query token). */
export function buildTunnelSessionAuthHeader(token: string): string {
  if (!isValidTunnelSessionToken(token)) {
    throw new Error('세션 토큰 형식이 올바르지 않습니다. (cdk_ + 36자리 소문자 16진수)');
  }
  return `Bearer ${token}`;
}

/** True only for the two Codock sites allowed to frame the tunnel editor and probe `/api/session`. */
export function isAllowedTunnelShellOrigin(origin: string | undefined): boolean {
  if (typeof origin !== 'string') return false;
  const raw = origin.trim();
  if (!raw || raw === 'null') return false;
  return (CODOCK_SHELL_ORIGINS as readonly string[]).includes(raw);
}

/**
 * CDK-R70-04: true when the page is the web editor loaded inside the tunnel shell iframe —
 * a single-label `*.trycloudflare.com` origin whose `#token=` fragment is a valid session token.
 * In that mode the editor runs against the user's own PC (local drafts) and never shows the
 * Google Drive login gate or first-run onboarding.
 */
export function isTunnelEditorEmbedLocation(hostname: string, hash: string): boolean {
  const host = typeof hostname === 'string' ? hostname.trim().toLowerCase() : '';
  if (!host || !TRYCLOUDFLARE_HOST_RE.test(host)) return false;
  return readTunnelSessionTokenFromHash(hash) !== null;
}

/** True when the current page URL is the `?tunnel=` shell entry (regardless of validity). */
export function isTunnelShellRequest(search: string): boolean {
  if (typeof search !== 'string' || !search) return false;
  try {
    return new URLSearchParams(stripLeading(search, '?')).has('tunnel');
  } catch {
    return false;
  }
}

/**
 * Parses `location.search` + `location.hash` for the shell page.
 * - `{ active: false }` when no `tunnel` query parameter exists (normal editor/web app).
 * - `{ active: true, ok: false, error }` with a clear Korean message for any invalid/missing input.
 * - `{ active: true, ok: true, ... }` when both the tunnel origin and the `#token=` fragment are valid.
 */
export function parseTunnelShellLocation(search: string, hash: string): TunnelShellLocation {
  if (!isTunnelShellRequest(search)) {
    return { active: false };
  }
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(stripLeading(typeof search === 'string' ? search : '', '?'));
  } catch {
    return { active: true, ok: false, code: 'malformed-search', error: '주소의 쿼리 문자열을 해석할 수 없습니다.' };
  }
  if (params.has('token')) {
    return {
      active: true,
      ok: false,
      code: 'query-token',
      error: '보안을 위해 세션 토큰은 쿼리(?token=)로 전달할 수 없습니다. 링크의 #token=... 조각을 그대로 사용해 주세요.',
    };
  }
  const tunnelRaw = params.get('tunnel');
  const tunnelCheck = validateTunnelQueryParam(tunnelRaw);
  if (!tunnelCheck.ok) {
    const isMissing = typeof tunnelRaw !== 'string' || !tunnelRaw.trim();
    return { active: true, ok: false, code: isMissing ? 'missing-tunnel' : 'invalid-tunnel', error: tunnelCheck.error };
  }
  if (params.getAll('tunnel').length > 1) {
    return { active: true, ok: false, code: 'duplicate-tunnel', error: 'tunnel 파라미터는 하나만 허용됩니다.' };
  }

  let hashParams: URLSearchParams;
  try {
    hashParams = new URLSearchParams(stripLeading(typeof hash === 'string' ? hash : '', '#'));
  } catch {
    return { active: true, ok: false, code: 'malformed-hash', error: '주소의 # 조각을 해석할 수 없습니다.' };
  }
  const token = hashParams.get('token');
  if (!token) {
    return {
      active: true,
      ok: false,
      code: 'missing-token',
      error: '세션 토큰(#token=...)이 없습니다. CLI가 출력한 주소 전체(?tunnel=...#token=...)를 복사해 주세요.',
    };
  }
  if (!isValidTunnelSessionToken(token)) {
    return {
      active: true,
      ok: false,
      code: 'invalid-token',
      error: '세션 토큰 형식이 올바르지 않습니다. CLI가 출력한 주소를 다시 복사해 주세요.',
    };
  }
  return {
    active: true,
    ok: true,
    tunnelUrl: tunnelCheck.url,
    token,
    iframeSrc: buildTunnelIframeSrc(tunnelCheck.url, token),
  };
}

/** `frame-ancestors` value allowed for the tunnel-served editor (two Codock sites only). */
export function buildEditorFrameAncestors(): string {
  return `frame-ancestors ${CODOCK_SHELL_ORIGINS.join(' ')}`;
}

/** Full CSP sent by the CLI editor server. Never paired with X-Frame-Options. */
export function buildTunnelEditorCsp(): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https: wss:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    buildEditorFrameAncestors(),
  ].join('; ');
}

/**
 * Host header verification for the CLI editor server: loopback hosts, or the exact active
 * `*.trycloudflare.com` tunnel host when a tunnel is running.
 */
export function isAllowedTunnelEditorHost(hostHeader: string | undefined, tunnelUrl: string | null = null): boolean {
  const raw = typeof hostHeader === 'string' ? hostHeader.trim() : '';
  if (!raw || /[\s,@/\\]/.test(raw)) return false;
  const loopback = LOOPBACK_HOST_RE.exec(raw);
  if (loopback) {
    if (loopback[1] !== undefined) {
      if (!/^[1-9]\d{0,4}$/.test(loopback[1])) return false;
      const port = Number(loopback[1]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    }
    return true;
  }
  if (tunnelUrl) {
    const check = validateTunnelQueryParam(tunnelUrl);
    if (check.ok) {
      try {
        if (raw.toLowerCase() === new URL(check.url).host.toLowerCase()) return true;
      } catch {
        return false;
      }
    }
  }
  return false;
}

/** Origin verification for requests the editor page makes to its own CLI server. */
export function isAllowedTunnelEditorOrigin(origin: string | undefined, tunnelUrl: string | null = null): boolean {
  const raw = typeof origin === 'string' ? origin.trim() : '';
  if (!raw) return true; // same-origin GET navigations usually omit Origin
  if (raw === 'null') return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.origin !== raw.replace(/\/+$/, '')) return false;
  const host = parsed.host.toLowerCase();
  const loopback = LOOPBACK_HOST_RE.exec(host);
  if (loopback && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    if (loopback[1] !== undefined) {
      if (!/^[1-9]\d{0,4}$/.test(loopback[1])) return false;
      const port = Number(loopback[1]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    }
    return true;
  }
  if (tunnelUrl) {
    const check = validateTunnelQueryParam(tunnelUrl);
    if (check.ok && parsed.origin === check.url) return true;
  }
  return false;
}
