/**
 * Track P-1: Project Persistence, Schema Migration & Storage Resilience Helpers
 *
 * Shared between renderer (src/App.tsx) and Electron main (electron/mcp/mcpServer.ts)
 * so corrupt localStorage / disk JSON, old project schemas, and QuotaExceededError
 * never crash Codock Studio into a blank screen.
 */

import { isSafeAssetDataUri } from './asset-utils';
import { sanitizeInstalledSdkExtensions } from './codock-sdk-extension';
import { normalizeProjectId } from './bdm-manifest';
import { ensureProjectSurfaces } from './surfaces';

export const CODOCK_PROJECT_SCHEMA_VERSION = 3;

export const DRAFT_STORAGE_KEY = 'codock_draft_project';
export const DRAFT_SAVED_AT_KEY = 'codock_draft_saved_at';
export const DRAFT_RECOVERY_BACKUP_KEY = 'codock_draft_recovery_backup';
export const DRAFT_RECOVERY_SAVED_AT_KEY = 'codock_draft_recovery_saved_at';
export const DRAFT_CORRUPT_BACKUP_KEY = 'codock_draft_corrupt_backup';
export const DRAFT_CORRUPT_SAVED_AT_KEY = 'codock_draft_corrupt_saved_at';
export const DRAFT_MIGRATED_KEY = 'codock_draft_migrated';

export type StorageErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'SECURITY_ERROR'
  | 'CORRUPT_JSON'
  | 'PERMISSION_DENIED'
  | 'DISK_FULL'
  | 'NOT_FOUND'
  | 'READ_ONLY_FS'
  | 'UNKNOWN';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

export interface ProjectMigrationResult<T extends Record<string, any>> {
  project: T;
  migratedFrom: number | null;
  repairedFields: string[];
  wasCorrupt: boolean;
}

export interface SafeReadDraftResult<T extends Record<string, any>> {
  ok: boolean;
  project: T | null;
  savedAt: string | null;
  recoveredFromBackup: boolean;
  wasCorrupt: boolean;
  migratedFrom: number | null;
  repairedFields: string[];
  errorCode?: StorageErrorCode;
  message?: string;
}

export interface SafeWriteDraftResult {
  ok: boolean;
  savedAt?: string;
  retriedAfterCleanup?: boolean;
  backupFailed?: boolean;
  code?: StorageErrorCode;
  message?: string;
}

export function classifyStorageError(err: unknown): StorageErrorCode {
  if (!err || typeof err !== 'object') return 'UNKNOWN';
  const anyErr = err as { name?: string; code?: string | number; message?: string };
  const name = String(anyErr.name ?? '');
  const code = String(anyErr.code ?? '');
  const msg = String(anyErr.message ?? '');

  if (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === '22' ||
    code === '1014' ||
    /quota|exceeded|storage full/i.test(msg)
  ) {
    return 'QUOTA_EXCEEDED';
  }
  if (name === 'SecurityError' || /access is denied|security/i.test(msg)) {
    return 'SECURITY_ERROR';
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return 'PERMISSION_DENIED';
  }
  if (code === 'ENOSPC' || /no space left/i.test(msg)) {
    return 'DISK_FULL';
  }
  if (code === 'EROFS' || /read-only file system/i.test(msg)) {
    return 'READ_ONLY_FS';
  }
  if (code === 'ENOENT') {
    return 'NOT_FOUND';
  }
  if (name === 'SyntaxError' || /unexpected token|json/i.test(msg)) {
    return 'CORRUPT_JSON';
  }
  return 'UNKNOWN';
}

export function formatStorageErrorKo(code: StorageErrorCode, detail?: string): string {
  const suffix = detail ? ` (${detail})` : '';
  switch (code) {
    case 'QUOTA_EXCEEDED':
      return `브라우저 저장 공간이 부족해 자동 저장에 실패했습니다. 큰 이미지/오디오 에셋을 줄이거나 임시 백업을 정리한 뒤 다시 시도해 주세요.${suffix}`;
    case 'SECURITY_ERROR':
      return `브라우저 보안 설정(사생활 보호 모드 등)으로 로컬 저장소에 접근할 수 없습니다. 프로젝트 파일로 내보내 백업해 주세요.${suffix}`;
    case 'CORRUPT_JSON':
      return `저장된 프로젝트 데이터가 손상되어 안전한 기본값 또는 이전 백업으로 복구했습니다.${suffix}`;
    case 'PERMISSION_DENIED':
      return `폴더 또는 파일 쓰기 권한이 없습니다. 다른 저장 폴더를 선택하거나 권한을 확인해 주세요.${suffix}`;
    case 'DISK_FULL':
      return `디스크 여유 공간이 부족해 저장에 실패했습니다. 용량을 확보한 뒤 다시 시도해 주세요.${suffix}`;
    case 'READ_ONLY_FS':
      return `읽기 전용 저장소에는 저장할 수 없습니다. 쓰기 가능한 폴더를 선택해 주세요.${suffix}`;
    case 'NOT_FOUND':
      return `저장 경로를 찾을 수 없습니다. 작업 폴더가 이동되었거나 삭제되었는지 확인해 주세요.${suffix}`;
    default:
      return `저장소 처리 중 오류가 발생했습니다. 다시 시도하거나 프로젝트 백업을 내보내 주세요.${suffix}`;
  }
}

function isPlainObject(v: unknown): v is Record<string, any> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isValidCraftJsonString(value: unknown): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = JSON.parse(value);
    return isPlainObject(parsed) && isPlainObject(parsed.ROOT);
  } catch {
    return false;
  }
}

/**
 * Validates, repairs, and migrates a raw deserialized project object to
 * CODOCK_PROJECT_SCHEMA_VERSION without throwing.
 */
export function migrateAndSanitizeProject<T extends Record<string, any>>(
  raw: unknown,
  fallback: T,
): ProjectMigrationResult<T> {
  const repairedFields: string[] = [];

  if (!isPlainObject(raw)) {
    return {
      project: {
        ...fallback,
        schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
      },
      migratedFrom: null,
      repairedFields: ['root'],
      wasCorrupt: true,
    };
  }

  let rawSchema = 1;
  let migratedFrom: number | null = null;
  if (raw.schemaVersion === undefined) {
    rawSchema = 1;
    migratedFrom = 1;
  } else if (
    typeof raw.schemaVersion === 'number' &&
    Number.isInteger(raw.schemaVersion) &&
    raw.schemaVersion >= 1 &&
    raw.schemaVersion <= CODOCK_PROJECT_SCHEMA_VERSION
  ) {
    rawSchema = raw.schemaVersion;
    migratedFrom = rawSchema < CODOCK_PROJECT_SCHEMA_VERSION ? rawSchema : null;
  } else {
    repairedFields.push('schemaVersion');
    rawSchema = CODOCK_PROJECT_SCHEMA_VERSION;
    migratedFrom = null;
  }

  const fallbackMeta = isPlainObject(fallback.meta) ? fallback.meta : {};
  const rawMeta = isPlainObject(raw.meta) ? raw.meta : null;
  if (!rawMeta) {
    repairedFields.push('meta');
  }

  const sanitizedMeta: Record<string, any> = { ...fallbackMeta };
  if (rawMeta) {
    const stringKeys = [
      'id',
      'name',
      'version',
      'description',
      'author',
      'category',
      'icon',
      'accentColor',
      'projectKind',
      'runtimeEngine',
      'distributionMode',
      'codingPreference',
      'permissionScope',
      'packagingMode',
      'widgetEntry',
    ];
    for (const k of stringKeys) {
      if (typeof rawMeta[k] === 'string') {
        sanitizedMeta[k] = rawMeta[k];
      } else if (rawMeta[k] !== undefined) {
        repairedFields.push(`meta.${k}`);
      }
    }
    const boolKeys = ['widgetEnabled', 'branchLocked', 'useNodeJs'];
    for (const k of boolKeys) {
      if (typeof rawMeta[k] === 'boolean') {
        sanitizedMeta[k] = rawMeta[k];
      } else if (rawMeta[k] !== undefined) {
        repairedFields.push(`meta.${k}`);
        if (k === 'useNodeJs') {
          sanitizedMeta.useNodeJs = false;
        }
      }
    }
    if (sanitizedMeta.projectKind === 'bodock-flutter' && sanitizedMeta.useNodeJs === true) {
      sanitizedMeta.useNodeJs = false;
      repairedFields.push('meta.useNodeJs');
    }
    const numKeys = ['defaultSpanX', 'defaultSpanY', 'widgetDefaultSpanX', 'widgetDefaultSpanY'];
    for (const k of numKeys) {
      if (typeof rawMeta[k] === 'number' && Number.isFinite(rawMeta[k]) && rawMeta[k] >= 1 && rawMeta[k] <= 6) {
        sanitizedMeta[k] = Math.round(rawMeta[k]);
      } else if (rawMeta[k] !== undefined) {
        repairedFields.push(`meta.${k}`);
      }
    }
    if (Array.isArray(rawMeta.permissions)) {
      sanitizedMeta.permissions = rawMeta.permissions.filter((p): p is string => typeof p === 'string');
    } else if (rawMeta.permissions !== undefined) {
      repairedFields.push('meta.permissions');
    }
  }

  // CDK-R65-02: normalize meta.id against BDM_ID_REGEX, reserved prefixes, and Codock self-module IDs
  const normalizedId = normalizeProjectId(
    typeof sanitizedMeta.id === 'string' ? sanitizedMeta.id : '',
    {
      fallback:
        typeof fallbackMeta.id === 'string' && fallbackMeta.id.trim()
          ? fallbackMeta.id
          : 'my-classroom-app',
    },
  );
  if (sanitizedMeta.id !== normalizedId) {
    sanitizedMeta.id = normalizedId;
    repairedFields.push('meta.id');
  }
  if (typeof sanitizedMeta.name !== 'string' || !sanitizedMeta.name.trim()) {
    sanitizedMeta.name = fallbackMeta.name || '새 교실 앱';
    repairedFields.push('meta.name');
  }
  if (typeof sanitizedMeta.version !== 'string' || !sanitizedMeta.version.trim()) {
    sanitizedMeta.version = fallbackMeta.version || '0.3.0.0';
    repairedFields.push('meta.version');
  }

  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const MAX_SANITIZE_DEPTH = 64;
  const MAX_SANITIZE_NODES = 10_000;
  const MAX_TOTAL_SANITIZE_NODES = 100_000;
  let totalSanitizeNodes = 0;
  const stripForbiddenKeysDeep = (
    value: unknown,
    fieldPath: string,
    seen = new WeakSet<object>(),
    depth = 0,
    budget = { count: 0 },
  ): unknown => {
    if (++budget.count > MAX_SANITIZE_NODES || ++totalSanitizeNodes > MAX_TOTAL_SANITIZE_NODES || depth > MAX_SANITIZE_DEPTH) {
      repairedFields.push(fieldPath || 'root');
      return Array.isArray(value) ? [] : isPlainObject(value) ? {} : value;
    }
    if (Array.isArray(value)) {
      if (seen.has(value)) return [];
      seen.add(value);
      const out = value.map((item, idx) => stripForbiddenKeysDeep(item, `${fieldPath}[${idx}]`, seen, depth + 1, budget));
      seen.delete(value);
      return out;
    }
    if (isPlainObject(value)) {
      if (seen.has(value)) return {};
      seen.add(value);
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        if (FORBIDDEN_KEYS.has(k)) {
          repairedFields.push(fieldPath ? `${fieldPath}.${k}` : k);
          continue;
        }
        out[k] = stripForbiddenKeysDeep(v, fieldPath ? `${fieldPath}.${k}` : k, seen, depth + 1, budget);
      }
      seen.delete(value);
      return out;
    }
    return value;
  };

  const sanitizeCraftJsonField = (rawStr: string, fieldName: 'uiJson' | 'widgetUiJson'): string => {
    if (!rawStr.trim()) return rawStr;
    if (!/"(?:__proto__|constructor|prototype)"\s*:|\\u[0-9a-fA-F]{4}/.test(rawStr)) return rawStr;
    try {
      let foundForbiddenKey = false;
      const parsed = JSON.parse(rawStr, (key, value) => {
        if (key && FORBIDDEN_KEYS.has(key)) {
          foundForbiddenKey = true;
          return undefined;
        }
        return value;
      });
      if (!foundForbiddenKey) return rawStr;
      repairedFields.push(`${fieldName}:sanitized`);
      const sanitized = stripForbiddenKeysDeep(parsed, fieldName);
      return JSON.stringify(sanitized);
    } catch {
      return rawStr;
    }
  };

  // uiJson
  let uiJson = fallback.uiJson;
  if (typeof raw.uiJson === 'string') {
    if (!raw.uiJson.trim() || isValidCraftJsonString(raw.uiJson)) {
      uiJson = sanitizeCraftJsonField(raw.uiJson, 'uiJson');
    } else {
      repairedFields.push('uiJson');
    }
  } else if (raw.uiJson !== undefined) {
    repairedFields.push('uiJson');
  }

  // widgetUiJson
  let widgetUiJson = fallback.widgetUiJson ?? '';
  if (typeof raw.widgetUiJson === 'string') {
    if (!raw.widgetUiJson.trim() || isValidCraftJsonString(raw.widgetUiJson)) {
      widgetUiJson = sanitizeCraftJsonField(raw.widgetUiJson, 'widgetUiJson');
    } else {
      widgetUiJson = '';
      repairedFields.push('widgetUiJson');
    }
  } else if (raw.widgetUiJson !== undefined) {
    repairedFields.push('widgetUiJson');
  }

  // string code fields
  const tsCode = typeof raw.tsCode === 'string' ? raw.tsCode : (raw.tsCode !== undefined ? (repairedFields.push('tsCode'), fallback.tsCode) : fallback.tsCode);
  const blocksXml = typeof raw.blocksXml === 'string' ? raw.blocksXml : (raw.blocksXml !== undefined ? (repairedFields.push('blocksXml'), fallback.blocksXml) : fallback.blocksXml);
  const dartCode = typeof raw.dartCode === 'string' ? raw.dartCode : (raw.dartCode !== undefined ? (repairedFields.push('dartCode'), fallback.dartCode) : fallback.dartCode);

  let customHtml: string | undefined;
  if (typeof raw.customHtml === 'string') {
    customHtml = raw.customHtml;
  } else if (raw.customHtml !== undefined) {
    repairedFields.push('customHtml');
  }
  let customCss: string | undefined;
  if (typeof raw.customCss === 'string') {
    customCss = raw.customCss;
  } else if (raw.customCss !== undefined) {
    repairedFields.push('customCss');
  }

  // (stripForbiddenKeysDeep defined above so uiJson/widgetUiJson are also sanitized)

  // assets array
  let assets: any[] = Array.isArray(fallback.assets) ? [...fallback.assets] : [];
  if (raw.assets !== undefined) {
    if (Array.isArray(raw.assets)) {
      const validAssets = raw.assets
        .filter(
          (a) =>
            isPlainObject(a) &&
            typeof a.id === 'string' &&
            a.id.trim().length > 0 &&
            typeof a.name === 'string' &&
            typeof a.dataUri === 'string' &&
            isSafeAssetDataUri(a.dataUri) &&
            (a.kind === undefined || a.kind === 'image' || a.kind === 'audio' || a.kind === 'background') &&
            (a.sizeBytes === undefined || (typeof a.sizeBytes === 'number' && Number.isFinite(a.sizeBytes) && a.sizeBytes >= 0)),
        )
        .map((a, idx) => stripForbiddenKeysDeep(a, `assets[${idx}]`));
      if (validAssets.length !== raw.assets.length) {
        repairedFields.push('assets');
      }
      assets = validAssets;
    } else {
      repairedFields.push('assets');
    }
  }

  // npmDependencies
  let npmDependencies: Record<string, string> = isPlainObject(fallback.npmDependencies)
    ? { ...fallback.npmDependencies }
    : {};
  if (raw.npmDependencies !== undefined) {
    if (isPlainObject(raw.npmDependencies)) {
      const cleanDeps: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw.npmDependencies)) {
        if (FORBIDDEN_KEYS.has(k)) {
          repairedFields.push('npmDependencies');
          continue;
        }
        if (typeof v === 'string') {
          cleanDeps[k] = v;
        } else {
          repairedFields.push('npmDependencies');
        }
      }
      npmDependencies = cleanDeps;
    } else {
      repairedFields.push('npmDependencies');
    }
  }

  let sdkExtensions: ReturnType<typeof sanitizeInstalledSdkExtensions>['extensions'] | undefined;
  if (raw.sdkExtensions !== undefined) {
    const sanitizedExt = sanitizeInstalledSdkExtensions(raw.sdkExtensions);
    if (sanitizedExt.repaired) {
      repairedFields.push('sdkExtensions');
    }
    sdkExtensions = sanitizedExt.extensions;
  }

  const EXPLICIT_TOP_KEYS = new Set([
    'schemaVersion',
    'meta',
    'uiJson',
    'widgetUiJson',
    'tsCode',
    'blocksXml',
    'dartCode',
    'customHtml',
    'customCss',
    'assets',
    'npmDependencies',
    'sdkExtensions',
  ]);
  const safeRaw: Record<string, any> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(k)) {
      repairedFields.push(k);
      continue;
    }
    safeRaw[k] = EXPLICIT_TOP_KEYS.has(k) ? v : stripForbiddenKeysDeep(v, k);
  }

  const project: T = {
    ...fallback,
    ...safeRaw,
    schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
    meta: sanitizedMeta,
    uiJson,
    widgetUiJson,
    tsCode,
    blocksXml,
    dartCode,
    assets,
    npmDependencies,
  };
  if (customHtml !== undefined) {
    (project as Record<string, any>).customHtml = customHtml;
  } else if ('customHtml' in project) {
    delete (project as Record<string, any>).customHtml;
  }
  if (customCss !== undefined) {
    (project as Record<string, any>).customCss = customCss;
  } else if ('customCss' in project) {
    delete (project as Record<string, any>).customCss;
  }
  if (sdkExtensions !== undefined) {
    (project as Record<string, any>).sdkExtensions = sdkExtensions;
  } else if ('sdkExtensions' in project) {
    delete (project as Record<string, any>).sdkExtensions;
  }

  const withSurfaces = ensureProjectSurfaces(project) as T;

  return {
    project: withSurfaces,
    migratedFrom,
    repairedFields,
    wasCorrupt: !rawMeta || repairedFields.includes('uiJson'),
  };
}

export function safeReadLocalDraft<T extends Record<string, any>>(
  storage: StorageLike | null | undefined,
  fallback: T,
): SafeReadDraftResult<T> {
  if (!storage) {
    return {
      ok: false,
      project: null,
      savedAt: null,
      recoveredFromBackup: false,
      wasCorrupt: false,
      migratedFrom: null,
      repairedFields: [],
      errorCode: 'SECURITY_ERROR',
      message: formatStorageErrorKo('SECURITY_ERROR'),
    };
  }

  let primaryRaw: string | null = null;
  let primarySavedAt: string | null = null;
  try {
    primaryRaw = storage.getItem(DRAFT_STORAGE_KEY);
    try {
      primarySavedAt = storage.getItem(DRAFT_SAVED_AT_KEY);
    } catch {
      primarySavedAt = null;
    }
  } catch (err) {
    const code = classifyStorageError(err);
    return {
      ok: false,
      project: null,
      savedAt: null,
      recoveredFromBackup: false,
      wasCorrupt: false,
      migratedFrom: null,
      repairedFields: [],
      errorCode: code,
      message: formatStorageErrorKo(code),
    };
  }

  if (primaryRaw) {
    let primaryCorrupt = false;
    try {
      const parsed = JSON.parse(primaryRaw);
      const migrated = migrateAndSanitizeProject(parsed, fallback);
      if (!migrated.wasCorrupt) {
        return {
          ok: true,
          project: migrated.project,
          savedAt: primarySavedAt,
          recoveredFromBackup: false,
          wasCorrupt: false,
          migratedFrom: migrated.migratedFrom,
          repairedFields: migrated.repairedFields,
        };
      }
      primaryCorrupt = true;
    } catch {
      // Primary draft JSON is corrupt — quarantine raw payload and fall through to backup recovery.
      primaryCorrupt = true;
    }

    if (primaryCorrupt) {
      try {
        storage.setItem(DRAFT_CORRUPT_BACKUP_KEY, primaryRaw);
        storage.setItem(DRAFT_CORRUPT_SAVED_AT_KEY, new Date().toISOString());
      } catch {
        // Best-effort quarantine: ignore storage/quota errors and continue recovery.
      }
      try {
        storage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }

  // Try rolling recovery backup if primary was corrupt or missing
  let backupRaw: string | null = null;
  let backupSavedAt: string | null = null;
  try {
    backupRaw = storage.getItem(DRAFT_RECOVERY_BACKUP_KEY);
    backupSavedAt = storage.getItem(DRAFT_RECOVERY_SAVED_AT_KEY);
  } catch {
    backupRaw = null;
  }

  if (backupRaw) {
    try {
      const parsed = JSON.parse(backupRaw);
      const migrated = migrateAndSanitizeProject(parsed, fallback);
      if (!migrated.wasCorrupt) {
        return {
          ok: true,
          project: migrated.project,
          savedAt: backupSavedAt,
          recoveredFromBackup: true,
          wasCorrupt: Boolean(primaryRaw),
          migratedFrom: migrated.migratedFrom,
          repairedFields: migrated.repairedFields,
          message: primaryRaw
            ? '손상된 초안 대신 마지막 정상 자동저장 백업으로 복구했습니다.'
            : '이전 자동저장 백업을 불러왔습니다.',
        };
      }
    } catch {
      // Backup also corrupt
    }
  }

  if (primaryRaw) {
    // Primary existed but was corrupt and already quarantined/removed above; return fallback without crash-looping.
    return {
      ok: false,
      project: { ...fallback, schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION },
      savedAt: null,
      recoveredFromBackup: false,
      wasCorrupt: true,
      migratedFrom: null,
      repairedFields: ['root'],
      errorCode: 'CORRUPT_JSON',
      message: formatStorageErrorKo('CORRUPT_JSON'),
    };
  }

  return {
    ok: true,
    project: null,
    savedAt: null,
    recoveredFromBackup: false,
    wasCorrupt: false,
    migratedFrom: null,
    repairedFields: [],
  };
}

export function safeWriteLocalDraft<T extends Record<string, any>>(
  storage: StorageLike | null | undefined,
  project: T,
): SafeWriteDraftResult {
  if (!storage) {
    return {
      ok: false,
      code: 'SECURITY_ERROR',
      message: formatStorageErrorKo('SECURITY_ERROR'),
    };
  }

  const nowIso = new Date().toISOString();
  let payload: string;
  try {
    payload = JSON.stringify({
      ...project,
      schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
    });
  } catch {
    return {
      ok: false,
      code: 'UNKNOWN',
      message: formatStorageErrorKo('UNKNOWN'),
    };
  }

  // Preserve previous valid draft in rolling backup slot (best effort; skip if corrupt or huge)
  // CDK-R61-07: report backupFailed when a distinct prior draft existed but could not be backed up (>=750KB or error)
  let backupFailed = false;
  try {
    const prevRaw = storage.getItem(DRAFT_STORAGE_KEY);
    const prevSavedAt = storage.getItem(DRAFT_SAVED_AT_KEY);
    if (prevRaw && prevRaw !== payload) {
      if (prevRaw.length >= 750_000) {
        backupFailed = true;
      } else {
        const prevParsed = JSON.parse(prevRaw);
        if (isPlainObject(prevParsed) && isPlainObject(prevParsed.meta)) {
          storage.setItem(DRAFT_RECOVERY_BACKUP_KEY, prevRaw);
          if (prevSavedAt) {
            try {
              storage.setItem(DRAFT_RECOVERY_SAVED_AT_KEY, prevSavedAt);
            } catch {
              try { storage.removeItem(DRAFT_RECOVERY_SAVED_AT_KEY); } catch { /* ignore */ }
              backupFailed = true;
            }
          } else {
            try { storage.removeItem(DRAFT_RECOVERY_SAVED_AT_KEY); } catch { /* ignore */ }
          }
        }
      }
    }
  } catch {
    // Ignore backup parse/quota failures; primary write takes precedence.
    backupFailed = true;
  }

  try {
    storage.setItem(DRAFT_STORAGE_KEY, payload);
    storage.setItem(DRAFT_SAVED_AT_KEY, nowIso);
    return backupFailed ? { ok: true, savedAt: nowIso, backupFailed: true } : { ok: true, savedAt: nowIso };
  } catch (err) {
    const code = classifyStorageError(err);
    if (code === 'QUOTA_EXCEEDED') {
      // Free rolling backup slot and retry once automatically
      try {
        storage.removeItem(DRAFT_RECOVERY_BACKUP_KEY);
        storage.removeItem(DRAFT_RECOVERY_SAVED_AT_KEY);
        storage.setItem(DRAFT_STORAGE_KEY, payload);
        storage.setItem(DRAFT_SAVED_AT_KEY, nowIso);
        return { ok: true, savedAt: nowIso, retriedAfterCleanup: true, backupFailed: true };
      } catch (retryErr) {
        const retryCode = classifyStorageError(retryErr);
        return {
          ok: false,
          code: retryCode,
          message: formatStorageErrorKo(retryCode),
        };
      }
    }
    return {
      ok: false,
      code,
      message: formatStorageErrorKo(code),
    };
  }
}

export function clearLocalDraftStorage(storage: StorageLike | null | undefined): void {
  if (!storage) return;
  const keys = [
    DRAFT_STORAGE_KEY,
    DRAFT_SAVED_AT_KEY,
    DRAFT_RECOVERY_BACKUP_KEY,
    DRAFT_RECOVERY_SAVED_AT_KEY,
  ];
  for (const k of keys) {
    try {
      storage.removeItem(k);
    } catch {
      // ignore
    }
  }
}

export function estimateStorageUsageBytes(storage: StorageLike | null | undefined): number {
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    return 0;
  }
  let total = 0;
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k) continue;
      const v = storage.getItem(k) ?? '';
      total += (k.length + v.length) * 2;
    }
  } catch {
    return total;
  }
  return total;
}


/** Fast deterministic FNV-1a 32-bit hex hash for comparing local vs remote/tab project states. */
export function computeProjectHash(project: unknown): string {
  let raw = '';
  try {
    raw = JSON.stringify(project) ?? '';
  } catch {
    raw = String(project ?? '');
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export type SyncConflictResolution = 'in_sync' | 'local_newer' | 'remote_newer' | 'conflict';

export function compareSyncVersions(params: {
  localHash: string;
  remoteHash?: string;
  lastSyncedHash?: string;
  localSavedAtMs?: number;
  remoteModifiedAtMs?: number;
  lastSyncedRemoteModifiedAtMs?: number;
}): SyncConflictResolution {
  const {
    localHash,
    remoteHash,
    lastSyncedHash,
    localSavedAtMs,
    remoteModifiedAtMs,
    lastSyncedRemoteModifiedAtMs,
  } = params;
  if (remoteHash && localHash === remoteHash) return 'in_sync';
  const localChanged = Boolean(lastSyncedHash && localHash !== lastSyncedHash);
  const hasRemoteMod = typeof remoteModifiedAtMs === 'number' && Number.isFinite(remoteModifiedAtMs);
  const hasLastRemoteMod =
    typeof lastSyncedRemoteModifiedAtMs === 'number' && Number.isFinite(lastSyncedRemoteModifiedAtMs);
  const hasLocalSaved = typeof localSavedAtMs === 'number' && Number.isFinite(localSavedAtMs);
  const remoteChanged = Boolean(
    hasLastRemoteMod &&
      hasRemoteMod &&
      remoteModifiedAtMs! > lastSyncedRemoteModifiedAtMs!
  );
  if (localChanged && remoteChanged) return 'conflict';
  if (remoteChanged) return 'remote_newer';
  if (localChanged) return 'local_newer';
  if (hasLocalSaved && hasRemoteMod) {
    if (Math.abs(localSavedAtMs! - remoteModifiedAtMs!) < 1000) return 'in_sync';
    return remoteModifiedAtMs! > localSavedAtMs! ? 'remote_newer' : 'local_newer';
  }
  return 'in_sync';
}
