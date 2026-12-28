import type { CodockProject } from '../types/project';

export interface GoogleAuthSession {
  accessToken: string;
  email: string;
  savedAt: number;
  expiresAt?: number;
}

const DEFAULT_EXPIRY_SKEW_MS = 60_000;

export function parseOAuthExpiresInMs(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const seconds = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.floor(seconds * 1000);
}

export function isGoogleAuthExpired(
  session: Pick<GoogleAuthSession, 'expiresAt'> | null | undefined,
  skewMs = DEFAULT_EXPIRY_SKEW_MS
): boolean {
  if (!session || typeof session.expiresAt !== 'number' || !Number.isFinite(session.expiresAt)) {
    return false;
  }
  const safeSkewMs = Number.isFinite(skewMs) ? Math.max(0, skewMs) : DEFAULT_EXPIRY_SKEW_MS;
  return Date.now() >= session.expiresAt - safeSkewMs;
}

export interface DriveProjectFile {
  id: string;
  name: string;
  modifiedTime?: string;
}

export const GOOGLE_AUTH_STORAGE_KEY = 'codock_google_auth';
export const GOOGLE_ACCESS_TOKEN_KEY = 'codock_google_access_token';
export const GOOGLE_EMAIL_KEY = 'codock_google_email';

// Canonical Firebase Web App ID for Codock inside the unified `bodock` (502474443872) project.
// Separated from Bo-dock main web app; deprecated unassigned web app IDs are never used.
export const CODOCK_FIREBASE_WEB_APP_ID = '1:502474443872:web:78b5911745c2be2b19c705';
export const CODOCK_FIREBASE_HOSTING_SITE = 'codock-by-jiwho';

const LOGIN_ORIGIN_BASE = 'https://login.bodock.753210.xyz/';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

export const OAUTH_STATE_STORAGE_KEY = 'codock_google_oauth_state';
export const OAUTH_STATE_TTL_MS = 10 * 60_000;

interface StoredOAuthState {
  state: string;
  createdAt: number;
}

export function generateOAuthState(): string {
  const bytes = new Uint8Array(32);
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
    throw new Error('CSPRNG (crypto.getRandomValues) is unavailable.');
  }
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  const len = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diff === 0;
}

export function persistOAuthState(state: string, now = Date.now()): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const payload: StoredOAuthState = { state, createdAt: now };
    window.sessionStorage.setItem(OAUTH_STATE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore restricted storage
  }
}

function clearPersistedOAuthState(): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(OAUTH_STATE_STORAGE_KEY);
  } catch {
    // ignore restricted storage
  }
}

export function consumeAndVerifyOAuthState(
  receivedState: string | null | undefined,
  now = Date.now()
): boolean {
  let raw: string | null = null;
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    raw = window.sessionStorage.getItem(OAUTH_STATE_STORAGE_KEY);
    window.sessionStorage.removeItem(OAUTH_STATE_STORAGE_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;
  let parsed: Partial<StoredOAuthState>;
  try {
    parsed = JSON.parse(raw) as Partial<StoredOAuthState>;
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false;
  }
  if (
    typeof parsed.state !== 'string' ||
    !parsed.state ||
    typeof parsed.createdAt !== 'number' ||
    !Number.isFinite(parsed.createdAt)
  ) {
    return false;
  }
  if (now - parsed.createdAt > OAUTH_STATE_TTL_MS || now < parsed.createdAt - 60_000) {
    return false;
  }
  // Bodock `bodock-login` `state` 에코 배포 완료 후 strict fail-closed 전환 예정
  const echoedState = typeof receivedState === 'string' ? receivedState.trim() : '';
  if (!echoedState) {
    console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');
    return true;
  }
  return constantTimeEqualStrings(parsed.state, echoedState);
}

export function buildGoogleLoginUrl(currentUrl?: string, state?: string): string {
  const targetUrl =
    currentUrl ||
    (typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://edit.codock.753210.xyz/');
  const params = new URLSearchParams({
    app: 'codock',
    target: 'web',
    scope: 'drive.appdata',
    redirect: targetUrl,
  });
  if (typeof state === 'string' && state.trim()) {
    params.set('state', state.trim());
  }
  return `${LOGIN_ORIGIN_BASE}?${params.toString()}`;
}

export function loadGoogleAuth(): GoogleAuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(GOOGLE_AUTH_STORAGE_KEY);
    if (raw) {
      let parsed: Partial<GoogleAuthSession> | null = null;
      try {
        const candidate = JSON.parse(raw);
        if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
          parsed = candidate as Partial<GoogleAuthSession>;
        } else {
          clearGoogleAuth();
        }
      } catch {
        clearGoogleAuth();
      }
      const trimmedToken = typeof parsed?.accessToken === 'string' ? parsed.accessToken.trim() : '';
      if (trimmedToken) {
        const session: GoogleAuthSession = {
          accessToken: trimmedToken,
          email: typeof parsed?.email === 'string' ? parsed.email : '',
          savedAt: typeof parsed?.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : Date.now(),
          ...(typeof parsed?.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
            ? { expiresAt: parsed.expiresAt }
            : {}),
        };
        if (isGoogleAuthExpired(session, 0)) {
          clearGoogleAuth();
          return null;
        }
        return session;
      } else { clearGoogleAuth(); return null; }
    }
    const token = (window.localStorage.getItem(GOOGLE_ACCESS_TOKEN_KEY) || '').trim();
    const email = window.localStorage.getItem(GOOGLE_EMAIL_KEY) || '';
    if (token) {
      return { accessToken: token, email, savedAt: Date.now() };
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

export function saveGoogleAuth(session: GoogleAuthSession): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GOOGLE_AUTH_STORAGE_KEY, JSON.stringify(session));
    window.localStorage.setItem(GOOGLE_ACCESS_TOKEN_KEY, session.accessToken);
    window.localStorage.setItem(GOOGLE_EMAIL_KEY, session.email);
  } catch {
    // ignore storage quota errors
  }
}

export function clearGoogleAuth(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(GOOGLE_AUTH_STORAGE_KEY);
    window.localStorage.removeItem(GOOGLE_ACCESS_TOKEN_KEY);
    window.localStorage.removeItem(GOOGLE_EMAIL_KEY);
  } catch {
    // ignore
  }
}

const OAUTH_USERINFO_TIMEOUT_MS = 8_000;

async function fetchGoogleUserEmail(accessToken: string): Promise<string> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), OAUTH_USERINFO_TIMEOUT_MS);
  try {
    const resp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: controller.signal,
    });
    if (!resp.ok) return '';
    const data = (await resp.json()) as { email?: string };
    return typeof data.email === 'string' ? data.email : '';
  } catch {
    return '';
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Checks URL query parameters (and hash params) for OAuth redirect fallback,
 * persists the real token + email in localStorage, and strips sensitive params
 * via window.history.replaceState.
 */
export async function consumeOAuthRedirectCallback(options?: {
  shouldPersist?: () => boolean;
}): Promise<GoogleAuthSession | null> {
  if (typeof window === 'undefined') return null;

  let url: URL;
  try {
    url = new URL(window.location.href);
  } catch {
    return null;
  }
  const searchParams = url.searchParams;
  const hashParams = new URLSearchParams(url.hash.startsWith('#') ? url.hash.slice(1) : url.hash);

  const accessToken = (
    searchParams.get('accessToken') ||
    searchParams.get('access_token') ||
    searchParams.get('token') ||
    hashParams.get('accessToken') ||
    hashParams.get('access_token') ||
    ''
  ).trim();

  if (!accessToken) return null;

  const expiresInMs = parseOAuthExpiresInMs(
    searchParams.get('expires_in') ||
      searchParams.get('expiresIn') ||
      hashParams.get('expires_in') ||
      hashParams.get('expiresIn')
  );

  const receivedState = (
    searchParams.get('state') ||
    hashParams.get('state') ||
    ''
  ).trim();

  let email = (
    searchParams.get('email') ||
    hashParams.get('email') ||
    ''
  ).trim();

  for (const key of ['accessToken', 'access_token', 'token', 'email', 'id_token', 'expires_in', 'expiresIn', 'scope', 'state', 'role']) {
    searchParams.delete(key);
  }
  const cleanSearch = searchParams.toString();
  const cleanUrl = `${url.origin}${url.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`;
  try {
    window.history.replaceState({}, document.title, cleanUrl);
  } catch {
    // Ignore SecurityError in restricted/sandboxed WebViews
  }

  if (!consumeAndVerifyOAuthState(receivedState)) {
    return null;
  }

  if (!email) {
    email = await fetchGoogleUserEmail(accessToken);
  }

  const now = Date.now();
  const session: GoogleAuthSession = {
    accessToken,
    email: email || 'Google 계정',
    savedAt: now,
    ...(expiresInMs ? { expiresAt: now + expiresInMs } : {}),
  };
  if (!options?.shouldPersist || options.shouldPersist()) {
    saveGoogleAuth(session);
  }
  return session;
}

export function isAllowedOAuthOrigin(origin: string): boolean {
  if (!origin || origin === 'null') return false;
  if (typeof window !== 'undefined' && origin === window.location.origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    return parsed.hostname.toLowerCase() === 'login.bodock.753210.xyz';
  } catch {
    return false;
  }
}

/**
 * Opens https://login.bodock.753210.xyz/?app=codock&target=web&scope=drive.appdata&redirect=<currentUrl>
 * in a popup and resolves when `bodock-oauth-result` postMessage arrives.
 * Always uses popup mode; if popups are blocked, rejects with a guidance error
 * instead of redirecting the page (preserving in-progress user input/state).
 */
export function startGoogleOAuthLogin(options?: {
  shouldPersist?: () => boolean; signal?: AbortSignal; timeoutMs?: number; onPopupClosed?: () => void;
}): Promise<GoogleAuthSession | null> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      resolve(null);
      return;
    }
    const oauthState = generateOAuthState();
    if (window.location.protocol === 'file:' && typeof window.codockElectron?.oauth?.startLoopbackLogin === 'function') {
      window.codockElectron.oauth.startLoopbackLogin({ scope: 'drive.appdata', expectedState: oauthState }).then(async (res) => { if (!res || !res.ok || !res.accessToken) { if (res?.error && !res.error.includes('취소')) reject(new Error(res.error)); else resolve(null); return; } const email = res.email || (await fetchGoogleUserEmail(res.accessToken)); const expiresInMs = parseOAuthExpiresInMs(res.expiresIn); const now = Date.now(); const session: GoogleAuthSession = { accessToken: res.accessToken, email: email || 'Google 계정', savedAt: now, ...(expiresInMs ? { expiresAt: now + expiresInMs } : {}) }; if (!options?.shouldPersist || options.shouldPersist()) saveGoogleAuth(session); resolve(session); }).catch((err) => reject(err instanceof Error ? err : new Error(String(err)))); return;
    } persistOAuthState(oauthState); const loginUrl = buildGoogleLoginUrl(`${window.location.origin}${window.location.pathname}`, oauthState);
    const popup = window.open(
      loginUrl,
      'bodock_google_oauth',
      'width=520,height=680,resizable=yes,scrollbars=yes'
    );

    if (!popup) {
      // CDK-R45-17: 팝업 차단 시 페이지 리다이렉트 폴백 금지 (입력 중인 작업/가입 정보 유실 방지)
      clearPersistedOAuthState();
      reject(
        new Error(
          '브라우저에서 Google 로그인 팝업이 차단되었습니다. 주소창의 팝업 차단을 해제한 뒤 다시 로그인해 주세요. (입력 중인 작업은 유지됩니다)'
        )
      );
      return;
    }

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMessage); if (typeof window.removeEventListener === 'function') window.removeEventListener('focus', onWindowFocusCheck);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', onVisibilityCheck);
      if (options?.signal && typeof options.signal.removeEventListener === 'function') options.signal.removeEventListener('abort', onAbort); window.clearInterval(pollTimer); clearPersistedOAuthState();
    };

    const onMessage = async (event: MessageEvent) => {
      if (settled) return;
      if (event.source !== popup) return;
      if (!isAllowedOAuthOrigin(event.origin)) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data.type !== 'bodock-oauth-result') return;

      settled = true;
      cleanup();
      try {
        popup.close();
      } catch {
        // ignore cross-origin close error
      }

      if (data.error) {
        reject(new Error(String(data.error)));
        return;
      }

      // Bodock `bodock-login` `state` 에코 배포 완료 후 strict fail-closed 전환 예정
      const msgState = typeof data.state === 'string' ? data.state.trim() : '';
      if (!msgState) {
        console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');
      } else if (!constantTimeEqualStrings(oauthState, msgState)) {
        reject(new Error('Google OAuth state 검증에 실패했습니다. 다시 로그인해 주세요.'));
        return;
      }

      const rawToken =
        typeof data.accessToken === 'string'
          ? data.accessToken
          : typeof data.access_token === 'string'
            ? data.access_token
            : typeof data.token === 'string'
              ? data.token
              : '';
      const accessToken = rawToken.trim();
      if (!accessToken) {
        reject(new Error('Google OAuth accessToken을 받지 못했습니다.'));
        return;
      }

      const rawUserEmail =
        typeof data.user === 'object' && data.user !== null && typeof (data.user as Record<string, unknown>).email === 'string'
          ? ((data.user as Record<string, unknown>).email as string)
          : '';
      let email = (typeof data.email === 'string' ? data.email : rawUserEmail).trim();

      if (!email) {
        email = await fetchGoogleUserEmail(accessToken);
      }

      const expiresInMs = parseOAuthExpiresInMs(data.expiresIn ?? data.expires_in);
      const now = Date.now();
      const session: GoogleAuthSession = {
        accessToken,
        email: email || 'Google 계정',
        savedAt: now,
        ...(expiresInMs ? { expiresAt: now + expiresInMs } : {}),
      };
      if (!options?.shouldPersist || options.shouldPersist()) {
        saveGoogleAuth(session);
      }
      resolve(session);
    };

    const timeoutMs =
      typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : OAUTH_POPUP_TIMEOUT_MS;
    const closePopupSafe = () => {
      try {
        popup.close();
      } catch {
        // ignore cross-origin close error
      }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      closePopupSafe();
      reject(new Error('Google 로그인을 취소했습니다. 다시 시도하려면 로그인 버튼을 눌러 주세요.'));
    };
    const startedAt = Date.now();
    const checkPopupStatus = () => {
      if (settled) return;
      let isClosed = false;
      try {
        isClosed = Boolean(popup.closed);
      } catch {
        isClosed = false;
      }
      if (isClosed) {
        settled = true;
        cleanup();
        options?.onPopupClosed?.();
        reject(new Error('Google 인증 창이 닫혀 로그인이 취소되었습니다. 다시 로그인해 주세요.'));
        return;
      }
      if (Date.now() - startedAt > timeoutMs) {
        settled = true;
        cleanup();
        closePopupSafe();
        reject(
          new Error(
            'Google 인증 응답 시간이 초과되었습니다. 팝업 창이 닫혔거나 차단되었는지 확인한 뒤 다시 시도해 주세요.'
          )
        );
      }
    };
    const onWindowFocusCheck = () => {
      checkPopupStatus();
    };
    const onVisibilityCheck = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        checkPopupStatus();
      }
    };

    if (options?.signal?.aborted) {
      settled = true;
      closePopupSafe();
      clearPersistedOAuthState();
      reject(new Error('Google 로그인을 취소했습니다. 다시 시도하려면 로그인 버튼을 눌러 주세요.'));
      return;
    }

    window.addEventListener('message', onMessage);
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('focus', onWindowFocusCheck);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityCheck);
    }
    if (options?.signal && typeof options.signal.addEventListener === 'function') {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    const pollTimer = window.setInterval(checkPopupStatus, 500);
  });
}

export const OAUTH_POPUP_TIMEOUT_MS = 90_000;

const DRIVE_FETCH_TIMEOUT_MS = 15_000;

async function fetchDriveWithTimeout(url: string, init: RequestInit): Promise<Response> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('오프라인 상태입니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), DRIVE_FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Google Drive 요청 시간이 초과되었습니다. 네트워크 상태를 확인해 주세요.');
    }
    throw new Error('네트워크 오류로 Google Drive에 연결할 수 없습니다.');
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function parseDriveJsonSafe<T>(resp: Response, fallbackMsg: string): Promise<T> {
  try {
    return (await resp.json()) as T;
  } catch {
    throw new Error(fallbackMsg);
  }
}

function sanitizeDriveErrorDetail(detail: string): string {
  return detail
    .replace(/((?:https?|wss?|socks5h?):\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]')
    .replace(/Bearer(?:%20|\s+)(?:[A-Za-z0-9._\-~+/]|%[0-9A-Fa-f]{2})+=*/gi, 'Bearer [REDACTED]')
    .replace(/\bya29\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/("(?:access_token|refresh_token|id_token|api[_-]?key|client_secret)"\s*:\s*)"(?:\\.|[^"\\])*(?:"|$)/gi, '$1"[REDACTED]"')
    .replace(/(\b(?:access_token|refresh_token|id_token|api[_-]?key|client_secret)\s*[:=]\s*)[^&\s"'#]+/gi, '$1[REDACTED]')
    .replace(/(^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?![A-Za-z0-9_=-])/g, '$1[JWT_REDACTED]')
    .replace(/(^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{24,}={0,2}(?![A-Za-z0-9_=-])/g, '$1[TOKEN_REDACTED]')
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 240);
}

function assertDriveProjectFileMeta(value: unknown, errorMsg: string): DriveProjectFile {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof (value as DriveProjectFile).id !== 'string' ||
    !(value as DriveProjectFile).id.trim() ||
    typeof (value as DriveProjectFile).name !== 'string'
  ) {
    throw new Error(errorMsg);
  }
  return value as DriveProjectFile;
}

function formatDriveHttpError(action: string, status: number, detail: string): string {
  if (status === 403 && /storageQuotaExceeded|quota/i.test(detail)) {
    return `Google Drive 저장 용량이 부족해 ${action}에 실패했습니다.`;
  }
  if (status === 429 || (status === 403 && /rateLimitExceeded/i.test(detail))) {
    return `Google Drive 요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.`;
  }
  const safeDetail = sanitizeDriveErrorDetail(detail);
  return `Google Drive ${action} 실패 (${status})${safeDetail ? `: ${safeDetail}` : ''}`;
}

function assertNonEmptyAccessToken(accessToken: string): string {
  const token = typeof accessToken === 'string' ? accessToken.trim() : '';
  if (!token) {
    clearGoogleAuth();
    throw new Error('GOOGLE_AUTH_EXPIRED');
  }
  return token;
}

function throwExpiredGoogleAuth(): never {
  clearGoogleAuth();
  throw new Error('GOOGLE_AUTH_EXPIRED');
}

const MAX_DRIVE_LIST_PAGES = 50;

export async function listDriveProjects(accessToken: string): Promise<DriveProjectFile[]> {
  const token = assertNonEmptyAccessToken(accessToken);
  const byId = new Map<string, DriveProjectFile>();
  const seenTokens = new Set<string>();
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_DRIVE_LIST_PAGES; page += 1) {
    const baseUrl = `${DRIVE_FILES_API}?spaces=appDataFolder&q=trashed=false&pageSize=100&fields=nextPageToken,files(id,name,modifiedTime)`;
    const url = pageToken ? `${baseUrl}&pageToken=${encodeURIComponent(pageToken)}` : baseUrl;
    const resp = await fetchDriveWithTimeout(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (resp.status === 401) {
      throwExpiredGoogleAuth();
    }
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '');
      throw new Error(formatDriveHttpError('목록 조회', resp.status, detail));
    }
    const data = await parseDriveJsonSafe<{ files?: DriveProjectFile[]; nextPageToken?: string }>(
      resp,
      'Google Drive 목록 응답을 해석할 수 없습니다.',
    );
    const files = Array.isArray(data.files) ? data.files : [];
    for (const f of files) {
      if (f && typeof f.id === 'string' && typeof f.name === 'string' && f.name.endsWith('.codock.json')) {
        byId.set(f.id, f);
      }
    }
    const nextToken = typeof data.nextPageToken === 'string' ? data.nextPageToken.trim() : '';
    if (!nextToken || seenTokens.has(nextToken)) {
      break;
    }
    seenTokens.add(nextToken);
    if (page === MAX_DRIVE_LIST_PAGES - 1) {
      // CDK-R61-07: surface explicit warning when Drive pagination hits MAX_DRIVE_LIST_PAGES cap
      console.warn(`[googleDriveSync] listDriveProjects reached page limit (${MAX_DRIVE_LIST_PAGES}); results may be truncated`);
    }
    pageToken = nextToken;
  }

  return Array.from(byId.values())
    .sort((a, b) => (b.modifiedTime || '').localeCompare(a.modifiedTime || ''));
}

function assertValidDriveFileId(fileId: string): string {
  const trimmed = typeof fileId === 'string' ? fileId.trim() : '';
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    /[/\\\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    throw new Error('올바르지 않은 Google Drive 파일 ID입니다.');
  }
  return trimmed;
}

export async function loadDriveProject(accessToken: string, fileId: string): Promise<CodockProject> {
  const token = assertNonEmptyAccessToken(accessToken);
  const safeFileId = assertValidDriveFileId(fileId);
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(safeFileId)}?alt=media`;
  const resp = await fetchDriveWithTimeout(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (resp.status === 401) {
    throwExpiredGoogleAuth();
  }
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(formatDriveHttpError('프로젝트 불러오기', resp.status, detail));
  }
  const parsed = await parseDriveJsonSafe<CodockProject>(
    resp,
    '유효한 .codock.json 프로젝트 형식이 아닙니다.',
  );
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !parsed.meta ||
    typeof parsed.meta !== 'object' ||
    Array.isArray(parsed.meta)
  ) {
    throw new Error('유효한 .codock.json 프로젝트 형식이 아닙니다.');
  }
  return parsed;
}

export class DriveConflictError extends Error {
  readonly code = 'DRIVE_CONFLICT';
  readonly fileId: string;
  readonly remoteModifiedTime: string;
  constructor(fileId: string, remoteModifiedTime: string) {
    super('Google Drive에 더 최신 버전이 존재합니다. 덮어쓰기 전에 충돌을 해결해 주세요.');
    this.name = 'DriveConflictError';
    this.fileId = fileId;
    this.remoteModifiedTime = remoteModifiedTime;
  }
}

export async function getDriveFileMeta(
  accessToken: string,
  fileId: string
): Promise<DriveProjectFile | null> {
  const token = assertNonEmptyAccessToken(accessToken);
  const safeFileId = assertValidDriveFileId(fileId);
  const url = `${DRIVE_FILES_API}/${encodeURIComponent(safeFileId)}?fields=id,name,modifiedTime`;
  const resp = await fetchDriveWithTimeout(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status === 401) throwExpiredGoogleAuth();
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(formatDriveHttpError('메타 조회', resp.status, detail));
  }
  const meta = await parseDriveJsonSafe<unknown>(resp, 'Google Drive 파일 메타 정보를 해석할 수 없습니다.');
  return assertDriveProjectFileMeta(meta, 'Google Drive 파일 메타 정보가 올바르지 않습니다.');
}

export async function saveDriveProject(
  accessToken: string,
  project: CodockProject,
  existingFileId?: string,
  options?: { expectedModifiedTime?: string; forceOverwrite?: boolean }
): Promise<DriveProjectFile> {
  const token = assertNonEmptyAccessToken(accessToken);
  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    throw new Error('유효하지 않은 프로젝트 데이터입니다.');
  }
  const safeId = (typeof project?.meta?.id === 'string' && project.meta.id.trim() ? project.meta.id : 'codock-project')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const fileName = `${safeId || 'codock-project'}.codock.json`;

  let targetFileId = existingFileId !== undefined ? assertValidDriveFileId(existingFileId) : undefined;
  let remoteMeta: DriveProjectFile | null = null;
  if (!targetFileId) {
    const existing = await listDriveProjects(accessToken);
    const match = existing.find((f) => f.name === fileName);
    if (match) {
      targetFileId = match.id;
      remoteMeta = match;
      if (!options?.forceOverwrite) {
        throw new DriveConflictError(match.id, match.modifiedTime || '');
      }
    }
  } else if (!options?.forceOverwrite) {
    remoteMeta = await getDriveFileMeta(accessToken, targetFileId);
    if (remoteMeta === null) {
      // Remote file was deleted externally; create a fresh file directly instead of sending a doomed PATCH.
      targetFileId = undefined;
    }
  }
  if (targetFileId && !options?.forceOverwrite) {
    const remoteMs = Date.parse(remoteMeta?.modifiedTime || '');
    const expectedMs = Date.parse(options?.expectedModifiedTime || '');
    if (!Number.isFinite(remoteMs) || !Number.isFinite(expectedMs) || remoteMs > expectedMs + 1000) {
      throw new DriveConflictError(targetFileId, remoteMeta?.modifiedTime || '');
    }
  }

  const metadata = targetFileId
    ? { name: fileName, mimeType: 'application/json' }
    : { name: fileName, parents: ['appDataFolder'], mimeType: 'application/json' };

  let serializedProject: string;
  try {
    serializedProject = JSON.stringify(project, null, 2);
  } catch (err) {
    const detail = sanitizeDriveErrorDetail(err instanceof Error ? err.message : String(err));
    throw new Error(`프로젝트 직렬화에 실패했습니다: ${detail}`);
  }
  const serializedMeta = JSON.stringify(metadata);
  // CDK-R60-07: regenerate multipart boundary if it collides with payload or metadata content
  let boundary = `codock_drive_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  let boundaryAttempts = 0;
  while ((serializedProject.includes(boundary) || serializedMeta.includes(boundary)) && boundaryAttempts < 16) {
    boundaryAttempts += 1;
    boundary = `codock_drive_${Date.now()}_${Math.random().toString(36).slice(2, 10)}_${boundaryAttempts}`;
  }

  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    serializedProject,
    `--${boundary}--`,
    '',
  ].join('\r\n');

  const url = targetFileId
    ? `${DRIVE_UPLOAD_API}/${encodeURIComponent(targetFileId)}?uploadType=multipart&fields=id,name,modifiedTime`
    : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime`;

  let resp = await fetchDriveWithTimeout(url, {
    method: targetFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  // If cached existingFileId was deleted externally (404), fall back to creating a fresh file.
  if (resp.status === 404 && targetFileId) {
    const createMeta = { name: fileName, parents: ['appDataFolder'], mimeType: 'application/json' };
    const createBody = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(createMeta),
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      serializedProject,
      `--${boundary}--`,
      '',
    ].join('\r\n');
    resp = await fetchDriveWithTimeout(
      `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: createBody,
      },
    );
  }

  if (resp.status === 401) {
    throwExpiredGoogleAuth();
  }
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(formatDriveHttpError('저장', resp.status, detail));
  }
  const saved = await parseDriveJsonSafe<unknown>(resp, 'Google Drive 저장 응답을 해석할 수 없습니다.');
  return assertDriveProjectFileMeta(saved, 'Google Drive 저장 응답이 올바르지 않습니다.');
}
