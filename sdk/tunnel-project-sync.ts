/**
 * CDK-R71-01: bidirectional reverse-tunnel workspace sync
 * (web editor iframe on `<label>.trycloudflare.com` ↔ CLI `TunnelEditorServer` `/api/project`).
 *
 * - `GET  /api/project` → `{ ok: true, project }` (the PC workspace `codock.project.json`).
 * - `PUT  /api/project` ← `{ project }` (Bearer from the `#token=` fragment, atomic temp→rename write).
 * - The session token is read from `location.hash` into memory (a React ref) only — it is NEVER
 *   written to localStorage/sessionStorage and never rendered.
 * - This module is pure (no DOM / Node imports) so the web editor and the Electron/CLI server share
 *   the same status classification, payload validation and Korean status copy.
 */
import { isValidTunnelSessionToken } from './tunnel-shell';

export const TUNNEL_PROJECT_FILE_NAME = 'codock.project.json';
/** Matches `MAX_TUNNEL_EDITOR_PROJECT_BYTES` on the CLI editor server (4 MB). */
export const TUNNEL_PROJECT_SYNC_MAX_BYTES = 4 * 1024 * 1024;
/** Timeout for the tunnel `GET`/`PUT /api/project` fetches (ms). */
export const TUNNEL_PROJECT_SYNC_TIMEOUT_MS = 8000;

export const TUNNEL_PROJECT_MAX_ID_LENGTH = 128;
export const TUNNEL_PROJECT_MAX_NAME_LENGTH = 200;

export type TunnelProjectLoadOutcome = 'ok' | 'not-found' | 'unauthorized' | 'too-large' | 'error';
export type TunnelProjectSaveOutcome = 'saved' | 'unauthorized' | 'too-large' | 'error';

export type TunnelProjectSyncStatus =
  | 'idle'
  | 'loading'
  | 'loaded'
  | 'new-project'
  | 'saving'
  | 'saved'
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

/** `PUT /api/project` HTTP status → outcome (200/201/204 saved, 401/403 expired, 413 too big). */
export function classifyTunnelProjectSaveStatus(status: number | null | undefined): TunnelProjectSaveOutcome {
  if (status === 200 || status === 201 || status === 204) return 'saved';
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
  return status === 'offline' || status === 'unauthorized' || status === 'too-large' || status === 'error';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export type TunnelProjectParseResult =
  | { ok: true; project: Record<string, unknown> }
  | { ok: false; error: string };

/** Parses the `GET /api/project` response body (`{ ok: true, project: {...} }`). */
export function parseTunnelProjectResponseBody(bodyText: string): TunnelProjectParseResult {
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
  return { ok: true, project: parsed.project };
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
 */
export function validateTunnelProjectPayload(payload: unknown): TunnelProjectParseResult {
  if (!isPlainObject(payload)) {
    return { ok: false, error: '요청 본문은 JSON 객체여야 합니다.' };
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
    let ui: unknown;
    try {
      ui = JSON.parse(project.uiJson);
    } catch {
      return { ok: false, error: 'uiJson을 JSON으로 해석할 수 없습니다.' };
    }
    if (!isPlainObject(ui)) {
      return { ok: false, error: 'uiJson은 Craft.js JSON 객체 문자열이어야 합니다.' };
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
