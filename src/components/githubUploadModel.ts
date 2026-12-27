/**
 * src/components/githubUploadModel.ts
 * Track 70 (CDK-R96-02) — Electron GitHub one-click upload: shared wire contract,
 * validation helpers and the pure modal state model.
 *
 * This file is dependency-free and is compiled for BOTH the renderer (vite / tsconfig.json)
 * and the Electron main process (tsconfig.electron.json → dist-electron/src/components/githubUploadModel.js)
 * so the main-process service (`electron/githubUpload.ts`) and the renderer modal
 * (`src/components/GitHubUploadModal.tsx`) share one contract:
 *
 *   github:state (main → renderer) / github:getState … (renderer → main):
 *   {
 *     phase: 'idle' | 'awaiting_code' | 'polling' | 'authenticated' | 'uploading' | 'done' | 'error' | 'cancelled',
 *     authenticated, login, storageMode: 'os-keychain' | 'memory-only',
 *     flow: { userCode, verificationUri, expiresIn, expiresAt, interval } | null,
 *     upload: { repoName, total, done, currentPath? } | null,
 *     result: { mode: 'new-repo' | 'branch-pr', repoUrl, branch, prUrl?, pagesUrl?, files, includePagesWorkflow } | null,
 *     error: { code, message } | null,
 *     updatedAt
 *   }
 *
 * The access token NEVER crosses IPC: the snapshot only carries `authenticated` / `login`.
 * Every user-facing message is chosen from a fixed Korean table keyed by error code; raw
 * main-process reasons are never echoed.
 */

/* ───────────────────────────── constants ───────────────────────────── */

export const GITHUB_UPLOAD_PHASES = Object.freeze([
  'idle',
  'awaiting_code',
  'polling',
  'authenticated',
  'uploading',
  'done',
  'error',
  'cancelled',
] as const);
export type GitHubUploadPhase = (typeof GITHUB_UPLOAD_PHASES)[number];

export const GITHUB_STORAGE_MODES = Object.freeze(['os-keychain', 'memory-only'] as const);
export type GitHubStorageMode = (typeof GITHUB_STORAGE_MODES)[number];

export const GITHUB_UPLOAD_SOURCE_KINDS = Object.freeze(['bdm', 'dir'] as const);
export type GitHubUploadSourceKind = (typeof GITHUB_UPLOAD_SOURCE_KINDS)[number];

/** Verified GitHub Device Flow verification page — the ONLY URL main opens via shell.openExternal. */
export const GITHUB_VERIFICATION_URI = 'https://github.com/login/device';

/** Minimal OAuth scope (GitHub Device Flow has no narrower public-repo scope). */
export const GITHUB_OAUTH_SCOPE = 'public_repo';

export const GITHUB_README_PATH = 'README.md';
export const GITHUB_PAGES_WORKFLOW_PATH = '.github/workflows/pages.yml';

export const GITHUB_UPLOAD_LIMITS = Object.freeze({
  maxRepoNameLength: 100,
  maxLoginLength: 39,
  maxUserCodeLength: 16,
  maxPathLength: 180,
  maxFiles: 128,
  maxFileBytes: 25 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
  maxFlowSeconds: 3600,
  minFlowSeconds: 60,
  maxPollIntervalSeconds: 120,
  minPollIntervalSeconds: 1,
  defaultPollIntervalSeconds: 5,
  maxBranchLength: 100,
});

/* ───────────────────────────── wire types ───────────────────────────── */

export interface GitHubUploadFlowInfo {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresIn: number;
  readonly expiresAt: number;
  readonly interval: number;
}

export interface GitHubUploadProgress {
  readonly repoName: string;
  readonly total: number;
  readonly done: number;
  readonly currentPath?: string;
}

export interface GitHubUploadResultInfo {
  readonly ok: true;
  readonly mode: 'new-repo' | 'branch-pr';
  readonly repoUrl: string;
  readonly branch: string;
  readonly prUrl?: string;
  readonly pagesUrl?: string;
  readonly files: number;
  readonly includePagesWorkflow: boolean;
}

export interface GitHubUploadErrorInfo {
  readonly code: string;
  readonly message: string;
}

export interface GitHubUploadSnapshot {
  readonly phase: GitHubUploadPhase;
  readonly authenticated: boolean;
  readonly login: string | null;
  readonly storageMode: GitHubStorageMode;
  readonly flow: GitHubUploadFlowInfo | null;
  readonly upload: GitHubUploadProgress | null;
  readonly result: GitHubUploadResultInfo | null;
  readonly error: GitHubUploadErrorInfo | null;
  readonly updatedAt: number;
}

export interface GitHubUploadRequest {
  readonly sourceKind: GitHubUploadSourceKind;
  readonly sourcePath: string;
  readonly repoName: string;
  readonly appName?: string;
  readonly appId?: string;
  readonly description?: string;
  readonly includePagesWorkflow?: boolean;
}

export interface GitHubUploadResponse {
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly result?: GitHubUploadResultInfo;
}

export interface GitHubOpenVerificationResponse {
  readonly ok: boolean;
  readonly code?: string;
}

/* ───────────────────────────── sanitizers ───────────────────────────── */

function stripControlAndCollapse(raw: string): string {
  return raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function sanitizeDisplayText(raw: unknown, maxLength: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = stripControlAndCollapse(raw);
  if (!cleaned) return fallback;
  return cleaned.length > maxLength ? `${cleaned.slice(0, Math.max(0, maxLength - 1))}…` : cleaned;
}

export function isGitHubUploadPhase(raw: unknown): raw is GitHubUploadPhase {
  return typeof raw === 'string' && (GITHUB_UPLOAD_PHASES as readonly string[]).includes(raw);
}

export function isGitHubStorageMode(raw: unknown): raw is GitHubStorageMode {
  return typeof raw === 'string' && (GITHUB_STORAGE_MODES as readonly string[]).includes(raw);
}

/** GitHub login names: 1–39 chars of alphanumerics or single hyphens (never start/end with '-'). */
export function sanitizeGitHubLogin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > GITHUB_UPLOAD_LIMITS.maxLoginLength) return null;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9]))*$/.test(trimmed)) return null;
  return trimmed;
}

/** GitHub Device Flow user codes look like `ABCD-1234` (8 chars + hyphen). */
export function sanitizeUserCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!compact || compact.length > GITHUB_UPLOAD_LIMITS.maxUserCodeLength) return null;
  return /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(compact) ? compact : null;
}

/** The verification page is fixed: anything else is rejected (no phishing / arbitrary schemes). */
export function isAllowedGitHubVerificationUri(raw: unknown): boolean {
  return raw === GITHUB_VERIFICATION_URI;
}

export function sanitizeRepoNameInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').slice(0, GITHUB_UPLOAD_LIMITS.maxRepoNameLength);
}

export type RepoNameValidation =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly message: string };

/**
 * GitHub repository name rules used by Codock (conservative ASCII subset):
 *  - 1..100 chars, starts and ends with an alphanumeric, inner chars [A-Za-z0-9._-]
 *  - no ".." sequence, no ".git" suffix, no reserved "." / ".."
 */
export function validateRepoName(raw: unknown): RepoNameValidation {
  if (typeof raw !== 'string') return { ok: false, message: '저장소 이름을 입력해 주세요.' };
  const name = raw.trim();
  if (!name) return { ok: false, message: '저장소 이름을 입력해 주세요.' };
  if (name.length > GITHUB_UPLOAD_LIMITS.maxRepoNameLength) {
    return { ok: false, message: '저장소 이름은 100자 이하여야 합니다.' };
  }
  if (name === '.' || name === '..' || name.includes('..')) {
    return { ok: false, message: '저장소 이름에 ".."는 쓸 수 없습니다.' };
  }
  if (/\.git$/i.test(name)) {
    return { ok: false, message: '저장소 이름은 ".git"로 끝날 수 없습니다.' };
  }
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/.test(name)) {
    return {
      ok: false,
      message: '저장소 이름은 영문·숫자와 점(.), 하이픈(-), 밑줄(_)만 쓸 수 있고 영문 또는 숫자로 시작하고 끝나야 합니다.',
    };
  }
  return { ok: true, name };
}

/** Builds a safe default repository name from a Codock app id / name (`내 앱` → `codock-app`). */
export function deriveRepoNameFromApp(appId: unknown, appName?: unknown): string {
  const seed =
    typeof appId === 'string' && appId.trim()
      ? appId
      : typeof appName === 'string' && appName.trim()
        ? appName
        : 'codock-app';
  let slug = seed
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/-{2,}/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '');
  if (/\.git$/i.test(slug)) slug = slug.slice(0, -4);
  slug = slug.slice(0, 60).replace(/[._-]+$/g, '');
  if (!slug || !/^[a-z0-9]/.test(slug)) slug = `codock-app${slug ? `-${slug}` : ''}`;
  if (!/[a-z0-9]$/.test(slug)) slug = `${slug}-app`;
  return validateRepoName(slug).ok ? slug : 'codock-app';
}

const GITHUB_REPO_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const GITHUB_PR_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}\/pull\/\d{1,12}$/;
const GITHUB_PAGES_URL_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,38})\.github\.io\/[A-Za-z0-9._-]{1,100}\/?$/;
const BRANCH_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;

export function sanitizeRepoUrl(raw: unknown): string | null {
  return typeof raw === 'string' && GITHUB_REPO_URL_RE.test(raw) ? raw : null;
}

export function sanitizePrUrl(raw: unknown): string | null {
  return typeof raw === 'string' && GITHUB_PR_URL_RE.test(raw) ? raw : null;
}

export function sanitizePagesUrl(raw: unknown): string | null {
  return typeof raw === 'string' && GITHUB_PAGES_URL_RE.test(raw) ? raw : null;
}

export function sanitizeBranchName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > GITHUB_UPLOAD_LIMITS.maxBranchLength) return null;
  if (trimmed.includes('..') || trimmed.includes('//') || trimmed.endsWith('/') || trimmed.endsWith('.')) return null;
  if (!BRANCH_NAME_RE.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeGitHubFlowInfo(raw: unknown, now: number = Date.now()): GitHubUploadFlowInfo | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const userCode = sanitizeUserCode(obj.userCode);
  if (!userCode) return null;
  if (!isAllowedGitHubVerificationUri(obj.verificationUri)) return null;
  const rawExpiresIn = typeof obj.expiresIn === 'number' && Number.isFinite(obj.expiresIn) ? Math.round(obj.expiresIn) : 900;
  const expiresIn = Math.min(
    Math.max(rawExpiresIn, GITHUB_UPLOAD_LIMITS.minFlowSeconds),
    GITHUB_UPLOAD_LIMITS.maxFlowSeconds,
  );
  const rawInterval = typeof obj.interval === 'number' && Number.isFinite(obj.interval) ? Math.round(obj.interval) : GITHUB_UPLOAD_LIMITS.defaultPollIntervalSeconds;
  const interval = Math.min(
    Math.max(rawInterval, GITHUB_UPLOAD_LIMITS.minPollIntervalSeconds),
    GITHUB_UPLOAD_LIMITS.maxPollIntervalSeconds,
  );
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const maxDeadline = safeNow + GITHUB_UPLOAD_LIMITS.maxFlowSeconds * 1000;
  let expiresAt = safeNow + expiresIn * 1000;
  if (typeof obj.expiresAt === 'number' && Number.isFinite(obj.expiresAt) && obj.expiresAt > 0) {
    expiresAt = Math.min(obj.expiresAt, maxDeadline);
  }
  return { userCode, verificationUri: GITHUB_VERIFICATION_URI, expiresIn, expiresAt, interval };
}

export function sanitizeGitHubProgress(raw: unknown): GitHubUploadProgress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const repoName = sanitizeDisplayText(obj.repoName, GITHUB_UPLOAD_LIMITS.maxRepoNameLength);
  if (!repoName) return null;
  const rawTotal = typeof obj.total === 'number' && Number.isFinite(obj.total) ? Math.round(obj.total) : 0;
  const total = Math.min(Math.max(rawTotal, 0), 1000);
  const rawDone = typeof obj.done === 'number' && Number.isFinite(obj.done) ? Math.round(obj.done) : 0;
  const done = Math.min(Math.max(rawDone, 0), total);
  const currentPath = sanitizeDisplayText(obj.currentPath, GITHUB_UPLOAD_LIMITS.maxPathLength);
  return currentPath ? { repoName, total, done, currentPath } : { repoName, total, done };
}

export function sanitizeGitHubResult(raw: unknown): GitHubUploadResultInfo | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.mode !== 'new-repo' && obj.mode !== 'branch-pr') return null;
  const repoUrl = sanitizeRepoUrl(obj.repoUrl);
  if (!repoUrl) return null;
  const branch = sanitizeBranchName(obj.branch) ?? 'main';
  const prUrl = sanitizePrUrl(obj.prUrl);
  const pagesUrl = sanitizePagesUrl(obj.pagesUrl);
  const rawFiles = typeof obj.files === 'number' && Number.isFinite(obj.files) ? Math.round(obj.files) : 0;
  const files = Math.min(Math.max(rawFiles, 0), 1000);
  const includePagesWorkflow = obj.includePagesWorkflow === true;
  const out: {
    ok: true;
    mode: 'new-repo' | 'branch-pr';
    repoUrl: string;
    branch: string;
    prUrl?: string;
    pagesUrl?: string;
    files: number;
    includePagesWorkflow: boolean;
  } = { ok: true, mode: obj.mode, repoUrl, branch, files, includePagesWorkflow };
  if (prUrl) out.prUrl = prUrl;
  if (pagesUrl) out.pagesUrl = pagesUrl;
  return out;
}

/** User-facing Korean messages keyed by main-process error code (never echoes the raw reason). */
export const GITHUB_UPLOAD_ERROR_MESSAGES: Readonly<Record<string, string>> = Object.freeze({
  config: 'GitHub 로그인 설정(client_id)이 준비되지 않았습니다. Codock 업데이트 또는 관리자 설정을 확인해 주세요.',
  network: 'GitHub에 연결하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
  'invalid-response': 'GitHub 응답을 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  expired_token: '인증 코드가 만료되었습니다. 「GitHub로 로그인」을 다시 눌러 새 코드를 받아 주세요.',
  access_denied: 'GitHub 승인을 취소하셨습니다. 다시 로그인하려면 「GitHub로 로그인」을 눌러 주세요.',
  unauthorized: 'GitHub 로그인이 만료되었습니다. 다시 로그인해 주세요.',
  forbidden: '이 GitHub 계정에는 필요한 권한이 없습니다. 저장소 권한을 확인하거나 다시 로그인해 주세요.',
  'rate-limit': 'GitHub 요청 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.',
  'not-found': 'GitHub 저장소를 찾을 수 없습니다. 저장소 이름을 확인해 주세요.',
  conflict: 'GitHub 저장소에 같은 이름의 파일이나 브랜치가 있어 진행하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  'invalid-request': '요청 내용을 확인할 수 없습니다. 다시 시도해 주세요.',
  'force-not-allowed': '강제 push는 허용되지 않습니다.',
  'invalid-repo-name': '저장소 이름이 올바르지 않습니다. 영문·숫자와 점(.), 하이픈(-), 밑줄(_)만 쓸 수 있습니다.',
  'invalid-source': '먼저 .web.BDM 웹 번들을 내보내 주세요.',
  'unsafe-path': '안전하지 않은 파일 경로가 포함되어 업로드를 중단했습니다.',
  'source-too-large': '업로드할 파일이 너무 큽니다(최대 50MB).',
  'unsupported-zip': '.web.BDM 파일을 읽을 수 없습니다. 다시 내보낸 뒤 시도해 주세요.',
  'not-authenticated': '먼저 GitHub로 로그인해 주세요.',
  busy: '다른 작업이 진행 중입니다. 끝난 뒤 다시 시도해 주세요.',
  cancelled: '작업이 취소되었습니다.',
  'open-failed': '브라우저를 열지 못했습니다. 직접 https://github.com/login/device 를 열어 주세요.',
  'bridge-unavailable': '이 환경에서는 GitHub 업로드를 사용할 수 없습니다. Codock 데스크톱 앱에서 다시 시도해 주세요.',
  unknown: 'GitHub 작업을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.',
});

export function githubUploadErrorMessage(code: unknown): string {
  if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(GITHUB_UPLOAD_ERROR_MESSAGES, code)) {
    return GITHUB_UPLOAD_ERROR_MESSAGES[code];
  }
  return GITHUB_UPLOAD_ERROR_MESSAGES.unknown;
}

export function createIdleGitHubSnapshot(now: number = Date.now()): GitHubUploadSnapshot {
  return {
    phase: 'idle',
    authenticated: false,
    login: null,
    storageMode: 'memory-only',
    flow: null,
    upload: null,
    result: null,
    error: null,
    updatedAt: Number.isFinite(now) ? now : 0,
  };
}

/**
 * Validates an untrusted snapshot delivered over IPC (`github:state` / invoke results).
 * Returns null when the envelope is unusable; otherwise every field is rebuilt from
 * whitelisted primitives (unknown keys dropped; error text re-derived from the code).
 */
export function sanitizeGitHubSnapshot(raw: unknown, now: number = Date.now()): GitHubUploadSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!isGitHubUploadPhase(obj.phase)) return null;
  const authenticated = obj.authenticated === true;
  const login = authenticated ? sanitizeGitHubLogin(obj.login) : null;
  const storageMode: GitHubStorageMode = isGitHubStorageMode(obj.storageMode) ? obj.storageMode : 'memory-only';
  const flow = sanitizeGitHubFlowInfo(obj.flow, now);
  const upload = sanitizeGitHubProgress(obj.upload);
  const result = sanitizeGitHubResult(obj.result);

  let error: GitHubUploadErrorInfo | null = null;
  if (obj.error && typeof obj.error === 'object' && !Array.isArray(obj.error)) {
    const rawCode = (obj.error as Record<string, unknown>).code;
    const code =
      typeof rawCode === 'string' &&
      /^[a-z0-9_-]{1,40}$/.test(rawCode) &&
      Object.prototype.hasOwnProperty.call(GITHUB_UPLOAD_ERROR_MESSAGES, rawCode)
        ? rawCode
        : 'unknown';
    error = { code, message: githubUploadErrorMessage(code) };
  }

  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt > 0
      ? obj.updatedAt
      : Number.isFinite(now)
        ? now
        : 0;

  return { phase: obj.phase, authenticated, login, storageMode, flow, upload, result, error, updatedAt };
}

/** True while the Device Flow is waiting for the user to approve in the browser. */
export function isGitHubFlowPhase(phase: GitHubUploadPhase): boolean {
  return phase === 'awaiting_code' || phase === 'polling';
}

export function githubPhaseLabelKo(phase: unknown): string {
  switch (phase) {
    case 'idle':
      return 'GitHub 로그인 대기';
    case 'awaiting_code':
      return '인증 코드 확인 중';
    case 'polling':
      return 'GitHub 승인 기다리는 중';
    case 'authenticated':
      return '로그인됨';
    case 'uploading':
      return 'GitHub에 올리는 중';
    case 'done':
      return '업로드 완료';
    case 'error':
      return '오류';
    case 'cancelled':
      return '취소됨';
    default:
      return 'GitHub 로그인 대기';
  }
}

/** `3000` → `3초`, `65000` → `1분 5초`, `0` → `0초`. */
export function formatGitHubDuration(ms: number): string {
  const totalSeconds = Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 1000)) : 0;
  if (totalSeconds >= 60) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return seconds > 0 ? `${minutes}분 ${seconds}초` : `${minutes}분`;
  }
  return `${totalSeconds}초`;
}

export function githubFlowRemainingMs(expiresAt: number, now: number): number {
  if (!Number.isFinite(expiresAt) || !Number.isFinite(now)) return 0;
  const remaining = expiresAt - now;
  if (remaining <= 0) return 0;
  return Math.min(Math.ceil(remaining), GITHUB_UPLOAD_LIMITS.maxFlowSeconds * 1000);
}

/* ───────────────────────────── modal state machine ───────────────────────────── */

export interface GitHubUploadModalState {
  readonly open: boolean;
  readonly sourcePath: string;
  readonly sourceKind: GitHubUploadSourceKind;
  readonly appName: string;
  readonly appId: string;
  readonly repoName: string;
  readonly repoNameError: string | null;
  readonly includePagesWorkflow: boolean;
  readonly snapshot: GitHubUploadSnapshot;
  readonly copied: boolean;
  readonly copiedCode: string | null;
  readonly localError: string | null;
}

export interface OpenGitHubUploadModalConfig {
  readonly sourcePath: string;
  readonly sourceKind: GitHubUploadSourceKind;
  readonly appName?: string;
  readonly appId?: string;
  readonly repoName?: string;
  readonly snapshot?: GitHubUploadSnapshot;
}

export function createGitHubUploadModalState(): GitHubUploadModalState {
  return {
    open: false,
    sourcePath: '',
    sourceKind: 'bdm',
    appName: '',
    appId: '',
    repoName: '',
    repoNameError: null,
    includePagesWorkflow: true,
    snapshot: createIdleGitHubSnapshot(),
    copied: false,
    copiedCode: null,
    localError: null,
  };
}

export function openGitHubUploadModal(
  state: GitHubUploadModalState,
  config: OpenGitHubUploadModalConfig,
): GitHubUploadModalState {
  const sourceKind: GitHubUploadSourceKind = config.sourceKind === 'dir' ? 'dir' : 'bdm';
  const sourcePath = typeof config.sourcePath === 'string' ? config.sourcePath.trim() : '';
  const appName = sanitizeDisplayText(config.appName, 80);
  const appId = sanitizeDisplayText(config.appId, 64);
  const initialRepo =
    typeof config.repoName === 'string' && config.repoName.trim()
      ? sanitizeRepoNameInput(config.repoName)
      : deriveRepoNameFromApp(appId, appName);
  const validation = validateRepoName(initialRepo);
  const snapshot = config.snapshot ? (sanitizeGitHubSnapshot(config.snapshot) ?? state.snapshot) : state.snapshot;
  return {
    open: true,
    sourcePath,
    sourceKind,
    appName,
    appId,
    repoName: initialRepo,
    repoNameError: validation.ok ? null : validation.message,
    includePagesWorkflow: state.includePagesWorkflow,
    snapshot,
    copied: false,
    copiedCode: null,
    localError: null,
  };
}

export function closeGitHubUploadModal(state: GitHubUploadModalState): GitHubUploadModalState {
  return { ...state, open: false, copied: false, copiedCode: null, localError: null };
}

export function applyGitHubSnapshot(state: GitHubUploadModalState, raw: unknown): GitHubUploadModalState {
  const snapshot = sanitizeGitHubSnapshot(raw, Date.now());
  if (!snapshot) return state;
  if (JSON.stringify(snapshot) === JSON.stringify(state.snapshot)) return state;
  const next: GitHubUploadModalState = { ...state, snapshot };
  // A fresh state from main means the previous local bridge error no longer applies.
  return next.localError !== null ? { ...next, localError: null } : next;
}

export function setGitHubRepoName(state: GitHubUploadModalState, raw: unknown): GitHubUploadModalState {
  const repoName = sanitizeRepoNameInput(raw);
  const validation = validateRepoName(repoName);
  return { ...state, repoName, repoNameError: validation.ok ? null : validation.message };
}

export function toggleGitHubPagesWorkflow(state: GitHubUploadModalState): GitHubUploadModalState {
  return { ...state, includePagesWorkflow: !state.includePagesWorkflow };
}

export function markGitHubCodeCopied(state: GitHubUploadModalState, copiedCode: string | null): GitHubUploadModalState {
  if (copiedCode === null) return { ...state, copied: false, copiedCode: null };
  const code = sanitizeUserCode(copiedCode);
  return code ? { ...state, copied: true, copiedCode: code } : state;
}

export function setGitHubLocalError(state: GitHubUploadModalState, message: unknown): GitHubUploadModalState {
  if (message === null || message === undefined) return { ...state, localError: null };
  const text = typeof message === 'string' && message.trim() ? message.trim() : GITHUB_UPLOAD_ERROR_MESSAGES.unknown;
  return { ...state, localError: text };
}

export function canStartGitHubLogin(state: GitHubUploadModalState): boolean {
  const phase = state.snapshot.phase;
  return !isGitHubFlowPhase(phase) && phase !== 'uploading';
}

export function canSubmitGitHubUpload(state: GitHubUploadModalState): boolean {
  const phase = state.snapshot.phase;
  if (!state.snapshot.authenticated) return false;
  if (isGitHubFlowPhase(phase) || phase === 'uploading') return false;
  if (!state.sourcePath.trim()) return false;
  return validateRepoName(state.repoName).ok;
}

export function canCloseGitHubUpload(state: GitHubUploadModalState): boolean {
  return state.snapshot.phase !== 'uploading';
}

export function buildGitHubUploadRequest(state: GitHubUploadModalState): GitHubUploadRequest | null {
  if (!canSubmitGitHubUpload(state)) return null;
  const validation = validateRepoName(state.repoName);
  if (!validation.ok) return null;
  return {
    sourceKind: state.sourceKind,
    sourcePath: state.sourcePath,
    repoName: validation.name,
    appName: state.appName || undefined,
    appId: state.appId || undefined,
    includePagesWorkflow: state.includePagesWorkflow,
  };
}

/** Safe preview of the repository slug shown under the repo-name field. */
export function githubRepoPreviewUrl(login: string | null, repoName: string): string {
  const safeLogin = sanitizeGitHubLogin(login) ?? '내아이디';
  const validation = validateRepoName(repoName);
  const safeRepo = validation.ok ? validation.name : '내-저장소';
  return `https://${safeLogin.toLowerCase()}.github.io/${safeRepo}/`;
}
