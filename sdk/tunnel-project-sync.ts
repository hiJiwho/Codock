/**
 * CDK-R71-01: bidirectional reverse-tunnel workspace sync
 * (web editor iframe on `<label>.trycloudflare.com` ↔ CLI `TunnelEditorServer` `/api/project`).
 *
 * - `GET  /api/project` → `{ ok: true, project, mtimeMs, size, etag }` (the PC workspace `codock.project.json`).
 * - `PUT  /api/project` ← `{ project, baseMtimeMs? }` (Bearer from the `#token=` fragment, atomic temp→rename write).
 * - The session token is read from `location.hash` into memory (a React ref) only — it is NEVER
 *   written to localStorage/sessionStorage and never rendered.
 * - This module is pure (no DOM / Node imports) so the web editor and the Electron/CLI server share
 *   the same status classification, payload validation and Korean status copy.
 *
 * CDK-R72 additions (deep audit R72-CAND-01..06):
 * - `computeTunnelProjectContentHash` / `classifyTunnelDraftConflict` — compare a browser draft with the
 *   PC file before a tunnel reload overwrites it (CDK-R72-01).
 * - `planTunnelWebSave` — tunnel embed saves still hit the PC even when localStorage is blocked (CDK-R72-02).
 * - `createTunnelTaskQueue` — FIFO serialization of concurrent tunnel saves / server disk writes (CDK-R72-03).
 * - `makeTunnelProjectEtag` / `parseTunnelProjectConflictBody` / `classifyTunnelProjectSaveStatus(409)` —
 *   ETag / mtime conflict detection with `409 Conflict` (CDK-R72-04).
 * - `scanTunnelProjectJsonText` / `findForbiddenTunnelProjectKey` — depth, duplicate-key and
 *   `__proto__`/`constructor`/`prototype` defence for `PUT /api/project` (CDK-R72-05).
 * - `classifyTunnelHashChange` — re-validate the tunnel token when `#token=` changes (CDK-R72-06).
 */
import { isValidTunnelSessionToken, isTunnelEditorEmbedLocation, readTunnelSessionTokenFromHash } from './tunnel-shell';
import { P2P_FORBIDDEN_KEYS, scanJsonDuplicateOrTooDeep } from './p2p-mcp-protocol';

export const TUNNEL_PROJECT_FILE_NAME = 'codock.project.json';
/** Matches `MAX_TUNNEL_EDITOR_PROJECT_BYTES` on the CLI editor server (4 MB). */
export const TUNNEL_PROJECT_SYNC_MAX_BYTES = 4 * 1024 * 1024;
/** Timeout for the tunnel `GET`/`PUT /api/project` fetches (ms). */
export const TUNNEL_PROJECT_SYNC_TIMEOUT_MS = 8000;

export const TUNNEL_PROJECT_MAX_ID_LENGTH = 128;
export const TUNNEL_PROJECT_MAX_NAME_LENGTH = 200;
/** CDK-R72-05: max nesting depth for the `PUT /api/project` JSON body (`{ project, baseMtimeMs? }`). */
export const TUNNEL_PROJECT_JSON_MAX_DEPTH = 32;
/** CDK-R72-05: max nesting depth for the Craft.js JSON string inside `project.uiJson`. */
export const TUNNEL_PROJECT_UIJSON_MAX_DEPTH = 64;

export type TunnelProjectLoadOutcome = 'ok' | 'not-found' | 'unauthorized' | 'too-large' | 'error';
export type TunnelProjectSaveOutcome = 'saved' | 'conflict' | 'unauthorized' | 'too-large' | 'error';

export type TunnelProjectSyncStatus =
  | 'idle'
  | 'loading'
  | 'loaded'
  | 'new-project'
  | 'saving'
  | 'saved'
  | 'conflict'
  | 'offline'
  | 'unauthorized'
  | 'too-large'
  | 'error';

export type TunnelProjectSyncTone = 'info' | 'success' | 'warn' | 'error';

export interface TunnelProjectSyncBadge {
  label: string;
  title: string;
  tone: TunnelProjectSyncTone;
}

/** `GET /api/project` HTTP status → outcome (200 ok, 404 no project yet, 401/403 expired, 413 too big). */
export function classifyTunnelProjectLoadStatus(status: number | null | undefined): TunnelProjectLoadOutcome {
  if (status === 200) return 'ok';
  if (status === 404) return 'not-found';
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 413) return 'too-large';
  return 'error';
}

/**
 * `PUT /api/project` HTTP status → outcome (200/201/204 saved, 409 stale conflict,
 * 401/403 expired, 413 too big). CDK-R72-04: 409 is its own `conflict` outcome so the
 * editor never silently overwrites a PC file that changed on disk.
 */
export function classifyTunnelProjectSaveStatus(status: number | null | undefined): TunnelProjectSaveOutcome {
  if (status === 200 || status === 201 || status === 204) return 'saved';
  if (status === 409) return 'conflict';
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 413) return 'too-large';
  return 'error';
}

/** Maps a load outcome (plus transport failures) to the badge/sync state. */
export function tunnelProjectSyncFromLoad(
  outcome: TunnelProjectLoadOutcome | 'offline' | 'invalid',
): TunnelProjectSyncStatus {
  if (outcome === 'ok') return 'loaded';
  if (outcome === 'not-found') return 'new-project';
  if (outcome === 'offline') return 'offline';
  if (outcome === 'invalid') return 'error';
  return outcome;
}

/** Maps a save outcome (plus transport failure) to the badge/sync state. */
export function tunnelProjectSyncFromSave(
  outcome: TunnelProjectSaveOutcome | 'offline',
): TunnelProjectSyncStatus {
  if (outcome === 'saved') return 'saved';
  if (outcome === 'offline') return 'offline';
  return outcome;
}

/** True for states where the PC file is NOT up to date and the browser backup is the only copy. */
export function isTunnelProjectSyncFailure(status: TunnelProjectSyncStatus): boolean {
  return (
    status === 'conflict' ||
    status === 'offline' ||
    status === 'unauthorized' ||
    status === 'too-large' ||
    status === 'error'
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function fnv1a32Hex(raw: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * CDK-R72-04: strong ETag for the raw `codock.project.json` text (`"<fnv1a32>-<len>"`).
 * Both the CLI server and the web editor use this pure helper, so the editor can send the
 * exact value back as `If-Match` and the server can recompute it from the bytes on disk.
 */
export function makeTunnelProjectEtag(rawText: string): string {
  const text = typeof rawText === 'string' ? rawText : '';
  return `"tp-${fnv1a32Hex(text)}-${text.length.toString(16)}"`;
}

// ── CDK-R72-01: draft ↔ PC comparison (canonical content hash) ──

function canonicalJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalJsonValue(item));
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      sorted[key] = canonicalJsonValue(source[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * CDK-R72-01: order-independent content hash of a project object (keys sorted recursively
 * before serialization) so a draft and a PC file with the same content compare equal even
 * when their JSON key order differs.
 */
export function computeTunnelProjectContentHash(project: unknown): string {
  let raw = '';
  try {
    raw = JSON.stringify(canonicalJsonValue(project)) ?? '';
  } catch {
    raw = String(project ?? '');
  }
  return fnv1a32Hex(raw);
}

export type TunnelDraftConflictKind = 'none' | 'same' | 'different';

export interface TunnelDraftConflictResult {
  kind: TunnelDraftConflictKind;
  draftHash: string | null;
  pcHash: string | null;
}

/**
 * CDK-R72-01: decides whether a tunnel reload may apply the PC project directly (`none`/`same`)
 * or must ask the user first (`different` → show the recovery/selection banner).
 */
export function classifyTunnelDraftConflict(
  draftProject: unknown | null | undefined,
  pcProject: unknown | null | undefined,
): TunnelDraftConflictResult {
  if (!isPlainObject(draftProject)) {
    return { kind: 'none', draftHash: null, pcHash: pcProject ? computeTunnelProjectContentHash(pcProject) : null };
  }
  const draftHash = computeTunnelProjectContentHash(draftProject);
  const pcHash = isPlainObject(pcProject) ? computeTunnelProjectContentHash(pcProject) : null;
  if (pcHash === null) return { kind: 'different', draftHash, pcHash: null };
  return { kind: draftHash === pcHash ? 'same' : 'different', draftHash, pcHash };
}

export interface TunnelDraftConflictCopy {
  title: string;
  message: string;
  openPcLabel: string;
  openPcTitle: string;
  keepDraftLabel: string;
  keepDraftTitle: string;
}

/** CDK-R72-01: Korean recovery/selection banner copy for a differing browser draft vs PC file. */
export function tunnelDraftConflictCopy(draftSavedAt?: string | null): TunnelDraftConflictCopy {
  const savedText =
    typeof draftSavedAt === 'string' && draftSavedAt.trim()
      ? ` (드래프트 저장 시각: ${draftSavedAt.trim()})`
      : '';
  return {
    title: '저장하지 않은 로컬 드래프트가 PC 파일과 다릅니다',
    message:
      `이 브라우저에 남아 있는 드래프트${savedText}가 내 PC 작업 폴더의 codock.project.json 내용과 다릅니다. ` +
      '어느 쪽을 이어서 편집할지 선택해 주세요. PC 파일로 열면 지금 드래프트는 PC 파일 내용으로 대체됩니다.',
    openPcLabel: 'PC 파일로 열기',
    openPcTitle: '내 PC의 codock.project.json 내용으로 편집기를 엽니다 (현재 로컬 드래프트는 PC 파일 내용으로 대체).',
    keepDraftLabel: '로컬 드래프트 이어서 편집',
    keepDraftTitle: '이 브라우저에 남아 있는 드래프트를 그대로 이어서 편집합니다. 저장(Ctrl+S)하면 PC 파일에 반영됩니다.',
  };
}

export interface TunnelSaveConflictCopy {
  title: string;
  message: string;
  reloadPcLabel: string;
  reloadPcTitle: string;
  overwriteLabel: string;
  overwriteTitle: string;
}

/** CDK-R72-04: Korean banner copy when `PUT /api/project` returns `409 Conflict` (stale ETag/mtime). */
export function tunnelSaveConflictCopy(): TunnelSaveConflictCopy {
  return {
    title: 'PC 파일이 다른 곳에서 바뀌었습니다 — 덮어쓰지 않았습니다',
    message:
      '마지막으로 불러온 뒤 내 PC 작업 폴더의 codock.project.json이 다른 곳(MCP·CLI·다른 편집기)에서 바뀌었습니다. ' +
      '편집한 내용은 이 브라우저의 로컬 드래프트에 그대로 남아 있습니다. PC 파일을 다시 불러오거나 내 내용으로 덮어쓸지 선택해 주세요.',
    reloadPcLabel: 'PC 파일 다시 불러오기',
    reloadPcTitle: 'PC 작업 폴더의 최신 codock.project.json을 편집기로 다시 불러옵니다.',
    overwriteLabel: '내 내용으로 덮어쓰기',
    overwriteTitle: 'PC 파일의 변경을 무시하고 이 편집기의 내용으로 codock.project.json을 덮어씁니다.',
  };
}

// ── CDK-R72-02: tunnel save plan when localStorage is blocked ──

export interface TunnelWebSavePlan {
  /** Write the best-effort browser draft (localStorage). */
  writeLocalDraft: boolean;
  /** Send `PUT /api/project` to the PC workspace. */
  putPc: boolean;
  /** Surface the storage-unavailable error (only when nothing else can save). */
  reportStorageError: boolean;
}

/**
 * CDK-R72-02: in tunnel embed mode the PC workspace file is the source of truth, so a blocked
 * localStorage (private mode / SecurityError) must NOT stop `PUT /api/project`. Outside tunnel
 * mode a blocked localStorage still fails the browser-only save as before.
 */
export function planTunnelWebSave(params: { tunnelEmbed: boolean; hasStorage: boolean }): TunnelWebSavePlan {
  const tunnelEmbed = Boolean(params?.tunnelEmbed);
  const hasStorage = Boolean(params?.hasStorage);
  if (tunnelEmbed) {
    return { writeLocalDraft: hasStorage, putPc: true, reportStorageError: false };
  }
  return { writeLocalDraft: hasStorage, putPc: false, reportStorageError: !hasStorage };
}

// ── CDK-R72-03: FIFO task queue for serializing tunnel writes ──

export interface TunnelTaskQueue {
  /** Runs `task` after every previously enqueued task has settled. Never rejects unless `task` rejects. */
  enqueue<T>(task: () => Promise<T> | T): Promise<T>;
  /** Number of tasks enqueued and not yet settled. */
  pending(): number;
}

/**
 * CDK-R72-03: tiny FIFO promise queue. A failed task never poisons the chain (the next task
 * still runs), so concurrent `PUT /api/project` saves are applied strictly in order and the
 * server's temp→rename writes can never finish out of order.
 */
export function createTunnelTaskQueue(): TunnelTaskQueue {
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;
  return {
    enqueue<T>(task: () => Promise<T> | T): Promise<T> {
      pending += 1;
      const run = tail.then(
        () => task(),
        () => task(),
      );
      tail = run.then(
        () => undefined,
        () => undefined,
      );
      const settle = () => {
        pending -= 1;
      };
      run.then(settle, settle);
      return run;
    },
    pending(): number {
      return pending;
    },
  };
}

// ── CDK-R72-06: hashchange token re-validation ──

export interface TunnelHashChangeState {
  /** Whether the page is still a tunnel embed location after the hash change. */
  embed: boolean;
  /** Valid `cdk_…` token from the new hash, or null. */
  token: string | null;
  /** True when the token differs from the previously held in-memory token. */
  changed: boolean;
}

/**
 * CDK-R72-06: re-evaluates the tunnel embed location + `#token=` fragment after a `hashchange`.
 * Never logs or stores the token; the caller keeps it in memory only.
 */
export function classifyTunnelHashChange(
  prevToken: string | null,
  hostname: string,
  hash: string,
): TunnelHashChangeState {
  const safeHash = typeof hash === 'string' ? hash : '';
  const embed = isTunnelEditorEmbedLocation(hostname, safeHash);
  let token: string | null = null;
  try {
    token = readTunnelSessionTokenFromHash(safeHash);
  } catch {
    token = null;
  }
  return { embed, token, changed: token !== (prevToken ?? null) };
}

// ── CDK-R72-05: defensive JSON scanning for PUT /api/project ──

export type TunnelJsonScanResult = { ok: true } | { ok: false; error: string };

/** CDK-R72-05: duplicate-key / max-depth / syntax scan of the raw `PUT /api/project` JSON text. */
export function scanTunnelProjectJsonText(jsonText: string): TunnelJsonScanResult {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { ok: false, error: '요청 본문이 비어 있습니다.' };
  }
  const scan = scanJsonDuplicateOrTooDeep(jsonText, TUNNEL_PROJECT_JSON_MAX_DEPTH);
  if (scan === 'duplicate-key') {
    return { ok: false, error: '요청 JSON에 중복된 키가 있습니다.' };
  }
  if (scan === 'too-deep') {
    return { ok: false, error: `요청 JSON 깊이가 ${TUNNEL_PROJECT_JSON_MAX_DEPTH}단계를 넘습니다.` };
  }
  if (scan === 'invalid-json') {
    return { ok: false, error: '요청 본문이 올바른 JSON이 아닙니다.' };
  }
  return { ok: true };
}

/**
 * CDK-R72-05: walks a parsed JSON value and returns the first forbidden own key
 * (`__proto__`, `constructor`, `prototype`, … from `P2P_FORBIDDEN_KEYS`), or null.
 * The depth is bounded so a hostile object can never recurse without limit.
 */
export function findForbiddenTunnelProjectKey(value: unknown, depth = 0): string | null {
  if (depth > TUNNEL_PROJECT_UIJSON_MAX_DEPTH) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenTunnelProjectKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (!isPlainObject(value)) return null;
  for (const key of Object.getOwnPropertyNames(value)) {
    if (P2P_FORBIDDEN_KEYS.has(key)) return key;
    const hit = findForbiddenTunnelProjectKey(value[key], depth + 1);
    if (hit) return hit;
  }
  return null;
}

export type TunnelProjectParseResult =
  | { ok: true; project: Record<string, unknown> }
  | { ok: false; error: string };

export interface TunnelProjectResponseParsed {
  ok: true;
  project: Record<string, unknown>;
  /** CDK-R72-04: file mtime from GET /api/project (null when the server did not send one). */
  mtimeMs: number | null;
  /** CDK-R72-04: strong ETag of the PC file (null when absent). */
  etag: string | null;
  size: number | null;
}

/**
 * Parses the `GET /api/project` response body (`{ ok: true, project: {...}, mtimeMs?, etag?, size? }`).
 * The R71 fields (`ok`, `project`) are unchanged; mtimeMs/etag/size are additive (CDK-R72-04).
 */
export function parseTunnelProjectResponseBody(
  bodyText: string,
): TunnelProjectResponseParsed | { ok: false; error: string } {
  if (typeof bodyText !== 'string' || !bodyText.trim()) {
    return { ok: false, error: 'PC에서 빈 응답을 받았습니다.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { ok: false, error: 'PC 프로젝트 응답을 JSON으로 해석할 수 없습니다.' };
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.project)) {
    return { ok: false, error: 'PC 프로젝트 응답 형식이 올바르지 않습니다. (project 객체 필요)' };
  }
  const mtimeMs =
    typeof parsed.mtimeMs === 'number' && Number.isFinite(parsed.mtimeMs) ? parsed.mtimeMs : null;
  const etag = typeof parsed.etag === 'string' && parsed.etag.trim() ? parsed.etag.trim() : null;
  const size = typeof parsed.size === 'number' && Number.isFinite(parsed.size) ? parsed.size : null;
  return { ok: true, project: parsed.project, mtimeMs, etag, size };
}

export interface TunnelProjectConflictBody {
  exists: boolean;
  reason: string | null;
  etag: string | null;
  mtimeMs: number | null;
  project: Record<string, unknown> | null;
}

/**
 * CDK-R72-04: parses the `409 Conflict` body returned by `PUT /api/project`
 * (`{ code: 'STALE', conflict: { exists, reason, etag, mtimeMs, project } }`).
 * Returns null when the body is not a conflict payload.
 */
export function parseTunnelProjectConflictBody(bodyText: string): TunnelProjectConflictBody | null {
  if (typeof bodyText !== 'string' || !bodyText.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const conflict = parsed.conflict;
  if (!isPlainObject(conflict)) return null;
  const mtimeMs =
    typeof conflict.mtimeMs === 'number' && Number.isFinite(conflict.mtimeMs) ? conflict.mtimeMs : null;
  const etag = typeof conflict.etag === 'string' && conflict.etag.trim() ? conflict.etag.trim() : null;
  const reason = typeof conflict.reason === 'string' && conflict.reason.trim() ? conflict.reason.trim() : null;
  return {
    exists: conflict.exists === true,
    reason,
    etag,
    mtimeMs,
    project: isPlainObject(conflict.project) ? conflict.project : null,
  };
}

const META_OPTIONAL_STRING_KEYS = [
  'version',
  'author',
  'description',
  'category',
  'icon',
  'accentColor',
  'projectKind',
  'runtimeEngine',
  'distributionMode',
  'packagingMode',
  'permissionScope',
  'codingPreference',
  'widgetEntry',
] as const;

const META_OPTIONAL_BOOLEAN_KEYS = ['widgetEnabled', 'branchLocked', 'useNodeJs'] as const;
const META_OPTIONAL_NUMBER_KEYS = ['defaultSpanX', 'defaultSpanY'] as const;
const PROJECT_OPTIONAL_STRING_KEYS = [
  'widgetUiJson',
  'tsCode',
  'dartCode',
  'blocksXml',
  'customHtml',
  'customCss',
  'workspaceDir',
] as const;

/**
 * CDK-R71-01: strict-but-portable schema check for `PUT /api/project` bodies (`{ project }`).
 * Runs on the CLI editor server BEFORE anything touches disk (mirrors `CodockProject`).
 * CDK-R72-05: also rejects forbidden prototype keys anywhere in the payload and runs the
 * duplicate-key / max-depth scanner on the Craft.js `uiJson` string.
 */
export function validateTunnelProjectPayload(payload: unknown): TunnelProjectParseResult {
  if (!isPlainObject(payload)) {
    return { ok: false, error: '요청 본문은 JSON 객체여야 합니다.' };
  }
  const forbiddenPayloadKey = findForbiddenTunnelProjectKey(payload);
  if (forbiddenPayloadKey) {
    return { ok: false, error: `허용되지 않은 키(${forbiddenPayloadKey})가 요청에 포함되어 있습니다.` };
  }
  if (!isPlainObject(payload.project)) {
    return { ok: false, error: 'project 객체가 필요합니다.' };
  }
  const project = payload.project;
  if (!isPlainObject(project.meta)) {
    return { ok: false, error: 'project.meta 객체가 필요합니다.' };
  }
  const meta = project.meta;
  const id = typeof meta.id === 'string' ? meta.id.trim() : '';
  if (!id || id.length > TUNNEL_PROJECT_MAX_ID_LENGTH) {
    return { ok: false, error: `meta.id는 1~${TUNNEL_PROJECT_MAX_ID_LENGTH}자 문자열이어야 합니다.` };
  }
  if (typeof meta.name !== 'string' || meta.name.length > TUNNEL_PROJECT_MAX_NAME_LENGTH) {
    return { ok: false, error: `meta.name은 ${TUNNEL_PROJECT_MAX_NAME_LENGTH}자 이하 문자열이어야 합니다.` };
  }
  for (const key of META_OPTIONAL_STRING_KEYS) {
    if (meta[key] !== undefined && typeof meta[key] !== 'string') {
      return { ok: false, error: `meta.${key}는 문자열이어야 합니다.` };
    }
  }
  for (const key of META_OPTIONAL_BOOLEAN_KEYS) {
    if (meta[key] !== undefined && typeof meta[key] !== 'boolean') {
      return { ok: false, error: `meta.${key}는 불리언이어야 합니다.` };
    }
  }
  for (const key of META_OPTIONAL_NUMBER_KEYS) {
    if (meta[key] !== undefined && (typeof meta[key] !== 'number' || !Number.isFinite(meta[key]))) {
      return { ok: false, error: `meta.${key}는 숫자여야 합니다.` };
    }
  }
  if (typeof project.uiJson !== 'string') {
    return { ok: false, error: 'uiJson 문자열이 필요합니다.' };
  }
  if (project.uiJson.trim()) {
    const uiScan = scanJsonDuplicateOrTooDeep(project.uiJson, TUNNEL_PROJECT_UIJSON_MAX_DEPTH);
    if (uiScan === 'duplicate-key') {
      return { ok: false, error: 'uiJson에 중복된 키가 있습니다.' };
    }
    if (uiScan === 'too-deep') {
      return { ok: false, error: `uiJson 깊이가 ${TUNNEL_PROJECT_UIJSON_MAX_DEPTH}단계를 넘습니다.` };
    }
    if (uiScan === 'invalid-json') {
      return { ok: false, error: 'uiJson을 JSON으로 해석할 수 없습니다.' };
    }
    let ui: unknown;
    try {
      ui = JSON.parse(project.uiJson);
    } catch {
      return { ok: false, error: 'uiJson을 JSON으로 해석할 수 없습니다.' };
    }
    if (!isPlainObject(ui)) {
      return { ok: false, error: 'uiJson은 Craft.js JSON 객체 문자열이어야 합니다.' };
    }
    const forbiddenUiKey = findForbiddenTunnelProjectKey(ui);
    if (forbiddenUiKey) {
      return { ok: false, error: `uiJson에 허용되지 않은 키(${forbiddenUiKey})가 있습니다.` };
    }
  }
  for (const key of PROJECT_OPTIONAL_STRING_KEYS) {
    if (project[key] !== undefined && typeof project[key] !== 'string') {
      return { ok: false, error: `${key}는 문자열이어야 합니다.` };
    }
  }
  if (
    project.schemaVersion !== undefined &&
    (typeof project.schemaVersion !== 'number' ||
      !Number.isInteger(project.schemaVersion) ||
      project.schemaVersion < 1 ||
      project.schemaVersion > 100)
  ) {
    return { ok: false, error: 'schemaVersion이 올바르지 않습니다.' };
  }
  if (project.assets !== undefined && !Array.isArray(project.assets)) {
    return { ok: false, error: 'assets는 배열이어야 합니다.' };
  }
  if (project.sdkExtensions !== undefined && !Array.isArray(project.sdkExtensions)) {
    return { ok: false, error: 'sdkExtensions는 배열이어야 합니다.' };
  }
  if (project.npmDependencies !== undefined && !isPlainObject(project.npmDependencies)) {
    return { ok: false, error: 'npmDependencies는 객체여야 합니다.' };
  }
  return { ok: true, project };
}

/** Request body for `PUT /api/project` (`{ project }`). */
export function buildTunnelProjectSaveBody(project: unknown): string {
  return JSON.stringify({ project });
}

/** Headers for `GET`/`PUT /api/project` — the Bearer token comes from memory (a ref), never storage. */
export function buildTunnelProjectAuthHeaders(
  token: string,
  options?: { json?: boolean },
): Record<string, string> {
  if (!isValidTunnelSessionToken(token)) {
    throw new Error('세션 토큰 형식이 올바르지 않습니다. (cdk_ + 36자리 소문자 16진수)');
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (options?.json) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
  }
  return headers;
}

/**
 * CDK-R72-04: `PUT /api/project` headers — Bearer + JSON content type, plus `If-Match` with the
 * ETag of the PC file the editor last loaded/saved. Without an etag the save is unconditional
 * (R71 behaviour); with one, the server answers `409 Conflict` if the file changed on disk.
 */
export function buildTunnelProjectSaveHeaders(token: string, etag?: string | null): Record<string, string> {
  const headers = buildTunnelProjectAuthHeaders(token, { json: true });
  if (typeof etag === 'string' && etag.trim()) {
    headers['If-Match'] = etag.trim();
  }
  return headers;
}

/** Korean status badge for the studio topbar in tunnel embed mode (token is never included). */
export function tunnelProjectSyncBadge(status: TunnelProjectSyncStatus): TunnelProjectSyncBadge {
  switch (status) {
    case 'loading':
      return {
        label: 'PC 프로젝트 불러오는 중…',
        title: '내 PC 작업 폴더의 codock.project.json을 불러오는 중입니다.',
        tone: 'info',
      };
    case 'loaded':
      return {
        label: 'PC 프로젝트 불러옴',
        title: '내 PC 작업 폴더의 codock.project.json을 불러왔습니다.',
        tone: 'success',
      };
    case 'new-project':
      return {
        label: 'PC에 프로젝트 없음 — 새로 시작',
        title: '이 PC 폴더에는 아직 codock.project.json이 없습니다. 저장(Ctrl+S)하면 PC 폴더에 만들어집니다.',
        tone: 'info',
      };
    case 'saving':
      return {
        label: 'PC에 저장 중…',
        title: '내 PC 작업 폴더의 codock.project.json에 저장하는 중입니다.',
        tone: 'info',
      };
    case 'saved':
      return {
        label: 'PC에 저장됨',
        title: '내 PC 작업 폴더의 codock.project.json에 저장했습니다.',
        tone: 'success',
      };
    case 'conflict':
      return {
        label: 'PC 파일 충돌 — 덮어쓰지 않음 (로컬 백업 유지)',
        title:
          '그 사이 PC의 codock.project.json이 다른 곳에서 바뀌어 저장하지 않았습니다. ' +
          '편집 내용은 로컬 백업에 그대로 남아 있습니다. PC 파일을 다시 불러오거나 내 내용으로 덮어쓰기를 선택해 주세요.',
        tone: 'warn',
      };
    case 'offline':
      return {
        label: 'PC 연결 끊김 — 로컬 백업만 저장됨',
        title: 'PC에 연결할 수 없어 이 브라우저의 로컬 백업에만 저장됩니다.',
        tone: 'error',
      };
    case 'unauthorized':
      return {
        label: '세션 만료 — 새 링크로 다시 여세요 (로컬 백업 유지)',
        title: '터널 세션이 만료되었습니다. 편집 내용은 이 브라우저의 로컬 백업에만 저장됩니다. 터미널에 표시된 새 링크로 다시 열어 주세요.',
        tone: 'error',
      };
    case 'too-large':
      return {
        label: '4MB 초과 — PC에 저장 안 됨 (로컬 백업 유지)',
        title: '프로젝트 파일이 4MB 상한을 넘어 PC 폴더에 저장하지 못했습니다. 로컬 백업은 유지됩니다.',
        tone: 'warn',
      };
    case 'error':
      return {
        label: 'PC 저장 실패 — 로컬 백업 유지',
        title: 'PC 작업 폴더에 프로젝트를 저장하지 못했습니다. 로컬 백업은 유지됩니다.',
        tone: 'warn',
      };
    case 'idle':
    default:
      return {
        label: 'PC 동기화 대기',
        title: 'PC 작업 폴더와 아직 동기화하지 않았습니다.',
        tone: 'info',
      };
  }
}

/** Guidance banner shown on the home screen in tunnel embed mode (null when nothing to add). */
export function tunnelProjectSyncBannerText(status: TunnelProjectSyncStatus): string | null {
  switch (status) {
    case 'loading':
      return 'PC의 작업 폴더에서 프로젝트를 불러오는 중…';
    case 'new-project':
      return '이 PC 폴더에는 아직 codock.project.json이 없습니다. 새 프로젝트를 만들고 저장(Ctrl+S)하면 PC 폴더에 저장됩니다.';
    case 'conflict':
      return 'PC 파일이 다른 곳에서 바뀌었습니다. PC 파일을 다시 불러오거나 내 내용으로 덮어쓰기를 선택해 주세요.';
    case 'unauthorized':
      return '터널 세션이 만료되었습니다. 터미널에 표시된 새 링크로 다시 열어 주세요.';
    case 'offline':
      return 'PC에 연결할 수 없습니다. 지금 편집한 내용은 이 브라우저에만 저장됩니다.';
    case 'too-large':
      return '프로젝트 파일이 4MB를 넘어 PC에 저장할 수 없습니다. 로컬 백업만 유지됩니다.';
    case 'error':
      return 'PC 프로젝트를 불러오지 못했습니다. 로컬 백업으로 계속 편집할 수 있습니다.';
    default:
      return null;
  }
}
