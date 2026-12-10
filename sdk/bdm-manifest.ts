/**
 * Canonical 4-Tier BoDockMod (.BDM) Manifest Schema v3
 * Synchronized with Bo-dock SDK v2.0.0 (Bodock/sdk/bodock-sdk) & Bodock-store store-pr-bot rules.
 */

export type BodockTier = 'system' | 'first' | 'second' | 'third';
export type BodockModKind = 'sys' | 'flutter' | 'web';
export type BodockMode = 'classroom' | 'teacher' | 'student';
export type BodockPresentationMode = 'modal' | 'fullScreen' | 'panel';

export type BodockSafePermission = 'storage' | 'theme' | 'toast';
export type BodockPublicApiPermission = 'school' | 'neis' | 'timetable' | 'kv';
export type BodockThirdPartyPermission = BodockSafePermission | BodockPublicApiPermission;

export type BodockWidgetSizeClass = 'micro' | 'small' | 'medium' | 'large';

export const BODOCK_SAFE_PERMISSIONS: readonly BodockSafePermission[] = [
  'storage',
  'theme',
  'toast',
];

export const BODOCK_PUBLIC_API_PERMISSIONS: readonly BodockPublicApiPermission[] = [
  'school',
  'neis',
  'timetable',
  'kv',
];

export const BODOCK_FORBIDDEN_PERMISSIONS: readonly string[] = [
  'auth',
  'cloud-core',
  'class-messaging',
  'store.ab',
  'pen.engine',
  'webview',
  'fs',
  'net',
  'zip',
  'crypto',
  'ipc',
];

export interface BodockWidgetManifest {
  id: string;
  name?: string;
  enabled: boolean;
  entry: string;
  defaultSpanX: number;
  defaultSpanY: number;
  minSpanX: number;
  minSpanY: number;
  maxSpanX: number;
  maxSpanY: number;
  refreshSec: number;
}

export interface BodockWidgetItem {
  id: string;
  name: string;
  entry?: string;
  defaultSpanX?: number;
  defaultSpanY?: number;
  minSpanX?: number;
  minSpanY?: number;
  maxSpanX?: number;
  maxSpanY?: number;
  refreshSec?: number;
}

export interface BodockDeveloper {
  name: string;
  github?: string;
  contact?: string;
  url?: string;
}

export interface BodockModuleManifest {
  schemaVersion: 3;
  id: string;
  name: string;
  version: string; // 3~4-digit SemVer, e.g., 0.1.0.0 or 1.0.0
  tier: BodockTier;
  kind: BodockModKind;
  format?: 'sys.BDM' | 'flutter.BDM' | 'web.BDM';
  category: string;
  description: string;
  author: string;
  developer?: BodockDeveloper | string;
  entry: string;
  url?: string;
  icon?: string;
  accentColor?: string;
  permissions: string[];
  modes?: BodockMode[];
  presentation?: BodockPresentationMode;
  widget?: BodockWidgetManifest;
  widgets?: BodockWidgetItem[];
  minKernelVersion?: string;
}

export interface StorePrValidationResult {
  valid: boolean;
  reviewPolicy: 'auto-merge' | 'needs-maintainer-review' | 'rejected';
  errors: string[];
  warnings: string[];
}

export function tierToExtension(tier: BodockTier): string {
  switch (tier) {
    case 'system':
      return '.sys.BDM';
    case 'first':
    case 'second':
      return '.flutter.BDM';
    case 'third':
      return '.web.BDM';
  }
}

export function tierToKind(tier: BodockTier): BodockModKind {
  switch (tier) {
    case 'system':
      return 'sys';
    case 'first':
    case 'second':
      return 'flutter';
    case 'third':
      return 'web';
  }
}

export function isForbiddenPermission(perm: string): boolean {
  const p = perm.trim().toLowerCase();
  if (BODOCK_FORBIDDEN_PERMISSIONS.includes(p)) return true;
  if (p.startsWith('os.') || p.startsWith('sys.') || p.startsWith('sys-') || p.startsWith('ipc:')) {
    return true;
  }
  return false;
}

export function validateBdmManifest(manifest: Partial<BodockModuleManifest>): string[] {
  const errors: string[] = [];
  if (!manifest.id || !/^[a-z0-9][a-z0-9-_]{1,48}$/.test(manifest.id)) {
    errors.push('id는 영문 소문자/숫자/하이픈 2~49자여야 합니다.');
  }
  if (!manifest.name?.trim()) {
    errors.push('name이 비어 있습니다.');
  }
  if (!manifest.version || !/^\d+\.\d+\.\d+(\.\d+)?$/.test(manifest.version)) {
    errors.push('version은 3~4자리 SemVer 형식(예: 0.1.0.0 또는 1.0.0)이어야 합니다.');
  }
  if (!manifest.tier || !['system', 'first', 'second', 'third'].includes(manifest.tier)) {
    errors.push('tier는 system | first | second | third 중 하나여야 합니다.');
  }
  if (!manifest.entry?.trim() && !manifest.url?.trim()) {
    errors.push('entry 파일 경로 또는 url이 필요합니다.');
  }
  if (manifest.tier === 'system' && (manifest.widget?.enabled || (manifest.widgets?.length ?? 0) > 0)) {
    errors.push('system 티어 모듈은 홈 위젯(widget)을 제공할 수 없습니다.');
  }
  return errors;
}

/**
 * Validates a manifest against Bodock-store's `store-pr-bot` policy.
 */
export function validateForStorePr(manifest: Partial<BodockModuleManifest>): StorePrValidationResult {
  const errors = validateBdmManifest(manifest);
  const warnings: string[] = [];
  const perms = manifest.permissions ?? [];

  if (manifest.tier === 'system' || manifest.tier === 'first') {
    errors.push(`외부 Store PR에서는 tier "${manifest.tier}" 제출이 자동 반려됩니다. ("second" 또는 "third"만 허용)`);
  }

  const forbidden = perms.filter(isForbiddenPermission);
  if (forbidden.length > 0) {
    errors.push(`Store PR 금지 권한이 포함되어 있습니다: ${forbidden.join(', ')}`);
  }

  if (errors.length > 0) {
    return { valid: false, reviewPolicy: 'rejected', errors, warnings };
  }

  const hasPublicApi = perms.some((p) =>
    (BODOCK_PUBLIC_API_PERMISSIONS as readonly string[]).includes(p)
  );

  if (manifest.tier === 'second') {
    warnings.push('Tier-2(.flutter.BDM) 모듈은 항상 관리자 리뷰(needs-maintainer-review)가 필요합니다.');
    return { valid: true, reviewPolicy: 'needs-maintainer-review', errors, warnings };
  }

  if (hasPublicApi) {
    warnings.push('공개 API 권한(school/neis/timetable/kv)을 요청하므로 관리자 리뷰(needs-maintainer-review) 대상입니다.');
    return { valid: true, reviewPolicy: 'needs-maintainer-review', errors, warnings };
  }

  return {
    valid: true,
    reviewPolicy: 'auto-merge',
    errors,
    warnings,
  };
}

/**
 * Infers required Bo-dock SDK v2.0 permissions by scanning TypeScript/Dart source code.
 * Emits only valid Bo-dock v2.0 public/safe permissions for BDM packages.
 */
export function inferPermissionsFromCode(code: string): BodockThirdPartyPermission[] {
  const perms = new Set<BodockThirdPartyPermission>();

  if (/\b(codock\.toast|BodockSDK\.toast|BodockSDK\.ui\.toast)\b/.test(code)) {
    perms.add('toast');
  }
  if (/\b(codock\.storage|BodockSDK\.storage|localStorage)\b/.test(code)) {
    perms.add('storage');
  }
  if (/\b(codock\.theme|BodockSDK\.theme)\b/.test(code)) {
    perms.add('theme');
  }
  if (/\b(kvGet|kvSet|kvRemove|codock\.kv|BodockSDK\.kv)\b/.test(code)) {
    perms.add('kv');
  }
  if (/\b(codock\.school|BodockSDK\.school|getProfile)\b/.test(code)) {
    perms.add('school');
  }
  if (/\b(codock\.neis|BodockSDK\.neis|getTodayMeals|getMeal|getMonthMeals|getSchedule)\b/.test(code)) {
    perms.add('neis');
  }
  if (/\b(codock\.timetable|BodockSDK\.timetable|comcigan)\b/.test(code)) {
    perms.add('timetable');
  }

  return Array.from(perms);
}
