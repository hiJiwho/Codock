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

export const BODOCK_RESERVED_ID_PREFIXES: readonly string[] = ['sys-', 'mod-'];
// CDK-R66-03: unified reserved ID rule covering both exact 'sys'/'mod' and 'sys-'/'mod-' prefixes
export const BODOCK_RESERVED_ID_REGEX = /^(?:sys|mod)(?:-|$)/;

export function isReservedProjectId(id: string): boolean {
  return typeof id === 'string' && BODOCK_RESERVED_ID_REGEX.test(id);
}
export const BODOCK_VALID_MODES: readonly string[] = ['classroom', 'teacher', 'student', 'class'];
export const BODOCK_VALID_CATEGORIES: readonly string[] = [
  'education',
  'productivity',
  'utility',
  'tool',
  'game',
  'media',
  'communication',
  'reference',
  'lifestyle',
  'developer',
  'other',
];

export const BDM_ID_REGEX = /^[a-z0-9][a-z0-9-]{1,63}$/;
const HEX_COLOR_REGEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const CODOCK_SELF_ID_REGEX = /(^|[-_])co-?dock([-_0-9]|$)/i;
const CODOCK_SELF_NAME_REGEX = /^co-?dock(\s+studio)?$/i;

export function isCodockSelfModule(meta: { id?: string; name?: string }): boolean {
  const normId = typeof meta?.id === 'string' ? meta.id.trim().toLowerCase() : '';
  const normName = typeof meta?.name === 'string' ? meta.name.trim() : '';
  if (normId === 'codock' || normId.startsWith('codock-') || CODOCK_SELF_ID_REGEX.test(normId)) {
    return true;
  }
  if (normName && CODOCK_SELF_NAME_REGEX.test(normName)) {
    return true;
  }
  return false;
}

export type ProjectIdInvalidReason = 'format' | 'reserved_prefix' | 'codock_self';

export interface ProjectIdValidationResult {
  valid: boolean;
  reason: ProjectIdInvalidReason | null;
}

/**
 * Shared project/module ID validator aligned with validateBdmManifest and Store PR rules
 * (CDK-R65-01): kebab-case 2..64 chars, no reserved prefixes (sys-/mod-), no Codock self-module IDs.
 */
export function validateProjectId(rawId: string): ProjectIdValidationResult {
  const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
  if (!BDM_ID_REGEX.test(trimmed)) {
    return { valid: false, reason: 'format' };
  }
  if (isReservedProjectId(trimmed)) {
    return { valid: false, reason: 'reserved_prefix' };
  }
  if (isCodockSelfModule({ id: trimmed })) {
    return { valid: false, reason: 'codock_self' };
  }
  return { valid: true, reason: null };
}

export interface NormalizeProjectIdOptions {
  fallback?: string;
  avoidReservedPrefix?: boolean;
  avoidCodockSelf?: boolean;
}

/**
 * Normalizes any raw project/folder name into a valid BDM manifest ID:
 * - lowercase kebab-case matching BDM_ID_REGEX (2..64 chars, no leading/trailing hyphens)
 * - avoids Store PR reserved prefixes (`sys-`, `mod-`)
 * - avoids Codock self-module IDs (`codock`, `codock-*`, `co-dock`, etc.)
 */
export function normalizeProjectId(
  raw: string,
  options: NormalizeProjectIdOptions = {}
): string {
  const avoidReserved = options.avoidReservedPrefix ?? true;
  const avoidCodock = options.avoidCodockSelf ?? true;
  const rawFallback = typeof options.fallback === 'string' ? options.fallback.trim().toLowerCase() : 'class-app';
  const safeFallback =
    BDM_ID_REGEX.test(rawFallback) &&
    (!avoidReserved || !isReservedProjectId(rawFallback)) &&
    (!avoidCodock || !isCodockSelfModule({ id: rawFallback }))
      ? rawFallback
      : 'class-app';

  let id = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!id) {
    return safeFallback;
  }

  if (avoidCodock && isCodockSelfModule({ id })) {
    const replaced = id
      .replace(/(^|-)co-?dock(?=-|[0-9]|$)/g, '$1app')
      .replace(/-{2,}/g, '-')
      .replace(/^-+|-+$/g, '');
    id = !replaced || /^app(?:-app)*$/.test(replaced) || isCodockSelfModule({ id: replaced })
      ? safeFallback
      : replaced;
  }

  if (avoidReserved && isReservedProjectId(id)) {
    id = `app-${id}`;
  }

  if (id.length > 64) {
    id = id.slice(0, 64).replace(/-+$/g, '');
  }

  if (id.length < 2) {
    id = id.length === 1 ? `app-${id}` : safeFallback;
  }

  if (
    !BDM_ID_REGEX.test(id) ||
    (avoidReserved && isReservedProjectId(id)) ||
    (avoidCodock && isCodockSelfModule({ id }))
  ) {
    return safeFallback;
  }

  return id;
}

/**
 * Builds a canonical, validated Drive copy project ID (CDK-R66-02):
 * normalizes legacy/non-canonical/reserved/self-module base IDs via `normalizeProjectId`,
 * appends `-copy-<suffix>`, and guarantees length <= 64 and `validateProjectId(result).valid === true`.
 */
export function buildDriveCopyProjectId(
  rawId: string,
  rawSuffix: string = Date.now().toString(36).slice(-4)
): string {
  const cleanSuffix =
    String(rawSuffix ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '')
      .slice(-8) || '0000';
  const copyTag = `-copy-${cleanSuffix}`;
  const maxBaseLen = Math.max(2, 64 - copyTag.length);
  const normalizedBase = normalizeProjectId(String(rawId ?? ''), { fallback: 'class-app' });
  const boundedBase = normalizedBase.slice(0, maxBaseLen).replace(/-+$/g, '') || 'class-app';
  return normalizeProjectId(`${boundedBase}${copyTag}`, { fallback: 'class-app' });
}
const BDM_SEMVER_REGEX =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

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
  'os',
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

export type BodockCompatRuntime = 'web' | 'flutter_eval' | 'sys';

export interface BodockCompatManifest {
  minKernelVersion?: string;
  runtime?: BodockCompatRuntime;
  evcFormat?: string;
  bridgeProtocol?: string;
  dualRuntime?: boolean;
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
  screenshots?: string[];
  accentColor?: string;
  permissions: string[];
  modes?: BodockMode[];
  presentation?: BodockPresentationMode;
  required?: boolean;
  hasWidget?: boolean;
  widget?: BodockWidgetManifest;
  widgets?: BodockWidgetItem[];
  sdkExtensions?: Array<{ id: string; name?: string; version: string; sourceUrl: string }>;
  minKernelVersion?: string;
  compat?: BodockCompatManifest;
}

export interface BdmValidationIssue {
  field: string;
  code: string;
  message: string;
}

export interface StorePrValidationResult {
  valid: boolean;
  reviewPolicy: 'auto-merge' | 'needs-maintainer-review' | 'rejected';
  errors: string[];
  warnings: string[];
  issues?: BdmValidationIssue[];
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

/**
 * CDK-R78-02: replaces unpaired UTF-16 surrogates with U+FFFD (the substitution `TextEncoder`
 * makes) so a percent-encoding step can never throw `URIError: URI malformed`.
 */
function toWellFormedUriText(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += text[i] + text[i + 1];
        i += 1;
      } else {
        out += '\ufffd';
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      out += '\ufffd';
      continue;
    }
    out += text[i];
  }
  return out;
}

const SYSTEM_MODULE_HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Resolves a Bo-dock v2.0 canonical Web URL from module id & tier:
 * - system: `https://<mod>.sys.mod.bodock.753210.xyz`
 * - first/second/third: `https://fast.bodock.753210.xyz/?module=<id>`
 */
export function resolveBodockWebModuleUrl(
  id: string,
  tier: BodockTier,
  _role: 'class' | 'teacher' | 'student' | 'all' = 'class'
): string {
  // CDK-R78-02: well-formed text so `encodeURIComponent` never throws on lone surrogates, and a
  // system-tier id becomes a host label only when it is a safe single DNS label (a raw id such as
  // `evil.example:8080/x@y` or `foo/../bar` could otherwise rewrite the host or path).
  const cleanId = toWellFormedUriText(typeof id === 'string' ? id : '').trim().toLowerCase();
  if (tier === 'system') {
    const label = cleanId.replace(/^sys-/, '');
    if (SYSTEM_MODULE_HOST_LABEL_RE.test(label)) {
      return `https://${label}.sys.mod.bodock.753210.xyz`;
    }
  }
  return `https://fast.bodock.753210.xyz/?module=${encodeURIComponent(cleanId)}`;
}

export function isForbiddenPermission(perm: string): boolean {
  const p = perm.trim().toLowerCase();
  if (BODOCK_FORBIDDEN_PERMISSIONS.includes(p)) return true;
  if (p.startsWith('os.') || p.startsWith('sys.') || p.startsWith('sys-') || p.startsWith('ipc:')) {
    return true;
  }
  return false;
}

function hasUnsafeRelativeEntryPath(entry: string): boolean {
  if (entry !== entry.trim()) return true;
  let current = entry;
  let stabilized = false;
  for (let pass = 0; pass < 5; pass += 1) {
    const trimmed = current.trim();
    if (
      /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(current) ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ||
      trimmed.includes('..') ||
      trimmed.startsWith('/') ||
      trimmed.includes('\\')
    ) {
      return true;
    }
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) {
        stabilized = true;
        break;
      }
      current = decoded;
    } catch {
      return true;
    }
  }
  if (!stabilized) {
    try {
      if (decodeURIComponent(current) !== current) return true;
    } catch {
      return true;
    }
  }
  if (
    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(current) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(current) ||
    current.includes('..') ||
    current.startsWith('/') ||
    current.includes('\\') ||
    current.includes(':')
  ) {
    return true;
  }
  // CDK-R55-03: reject Windows reserved device names and trailing dots/spaces in any path segment
  const segments = current.split('/').filter(Boolean);
  for (const seg of segments) {
    if (/[ .]$/.test(seg)) return true;
    const base = seg.split('.')[0].toUpperCase();
    if (/^(?:CON|PRN|AUX|NUL|COM[0-9\u00b2\u00b3\u00b9]|LPT[0-9\u00b2\u00b3\u00b9])$/.test(base)) {
      return true;
    }
  }
  return false;
}

const SAFE_IMAGE_DATA_URI_RE = /^data:image\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\.microsoft\.icon);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/i;

const MAX_MANIFEST_URL_LENGTH = 2048;
const MAX_MANIFEST_SDK_EXTENSIONS = 8;
const MAX_MANIFEST_PERMISSIONS = 32;
const MAX_MANIFEST_SCREENSHOTS = 16;
const MAX_MANIFEST_WIDGETS = 16;
const MAX_MANIFEST_MODES = 4;
const MANIFEST_FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// CDK-R61-02: reject C0/C1, Bidi override controls, and lone UTF-16 surrogates across manifest URLs & metadata
const MANIFEST_UNSAFE_CTRL_OR_BIDI_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u202f\u2066-\u2069\ufeff\uD800-\uDFFF]/;
const GITHUB_SDK_ALLOWED_HOSTS = new Set(['github.com', 'raw.githubusercontent.com']);
const GITHUB_SDK_SEGMENT_RE = /^[A-Za-z0-9._-]{1,100}$/;

function isSafeHttpsUrlNoCredentials(raw: string): boolean {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || trimmed.length > MAX_MANIFEST_URL_LENGTH || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(trimmed)) return false;
  if (!/^https:\/\//i.test(trimmed)) return false;
  if (/^https:[\\/]{2}[^/?#]*@/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function isStrictGitHubSdkManifestUrl(raw: string): boolean {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || trimmed.length > 512 || /\s/.test(trimmed) || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(trimmed)) return false;
  if (!/^https:\/\//i.test(trimmed)) return false;
  if (trimmed.includes('\\') || trimmed.includes('?') || trimmed.includes('#') || /(?:^|\/)\.\.(?:\/|$)/.test(trimmed)) {
    return false;
  }
  if (/^https:[\\/]{2}[^/?#]*@/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
      return false;
    }
    if (!GITHUB_SDK_ALLOWED_HOSTS.has(host)) return false;
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return false;
    for (const seg of segments) {
      if (seg.includes('%') || seg === '.' || seg === '..' || !GITHUB_SDK_SEGMENT_RE.test(seg)) {
        return false;
      }
    }
    if (host === 'raw.githubusercontent.com') {
      const last = segments[segments.length - 1].toLowerCase();
      return segments.length >= 4 && last.endsWith('.json') && last !== '.json';
    }
    return true;
  } catch {
    return false;
  }
}

function isSafeManifestImageRef(raw: string): boolean {
  const s = raw.trim();
  if (!s || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(s)) return false;
  if (/^https:\/\//i.test(s)) return isSafeHttpsUrlNoCredentials(s);
  if (/^data:/i.test(s)) return SAFE_IMAGE_DATA_URI_RE.test(s);
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) return false;
  return !hasUnsafeRelativeEntryPath(s);
}

export function validateBdmManifest(manifest: Partial<BodockModuleManifest>): string[] {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest는 객체여야 합니다.'];
  }
  const errors: string[] = [];
  for (const key of Object.getOwnPropertyNames(manifest)) {
    if (MANIFEST_FORBIDDEN_PROTO_KEYS.has(key)) {
      errors.push(`manifest에 허용되지 않는 프로토타입 키("${key}")가 포함되어 있습니다.`);
    }
  }
  if (typeof manifest.id !== 'string' || !BDM_ID_REGEX.test(manifest.id)) {
    errors.push('id는 영문 소문자/숫자/하이픈(kebab-case) 2~64자여야 합니다.');
  } else if (isReservedProjectId(manifest.id)) {
    errors.push(`id("${manifest.id}")에는 예약 ID/접두사(sys, mod, ${BODOCK_RESERVED_ID_PREFIXES.join(', ')})를 사용할 수 없습니다.`);
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim() || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(manifest.name)) {
    errors.push('name이 비어 있거나 허용되지 않는 제어/방향 문자가 포함되어 있습니다.');
  }
  if (typeof manifest.version !== 'string' || !BDM_SEMVER_REGEX.test(manifest.version)) {
    errors.push('version은 유효한 SemVer 형식(예: 1.0.0 또는 0.1.0.0)이어야 합니다.');
  }
  if (!manifest.tier || !['system', 'first', 'second', 'third'].includes(manifest.tier)) {
    errors.push('tier는 system | first | second | third 중 하나여야 합니다.');
  }
  if (manifest.schemaVersion !== undefined && manifest.schemaVersion !== 3) {
    errors.push('schemaVersion은 3이어야 합니다.');
  }
  if (manifest.kind !== undefined && !['sys', 'flutter', 'web'].includes(manifest.kind)) {
    errors.push('kind는 sys | flutter | web 중 하나여야 합니다.');
  }
  if (manifest.format !== undefined && !['sys.BDM', 'flutter.BDM', 'web.BDM'].includes(manifest.format)) {
    errors.push('format은 sys.BDM | flutter.BDM | web.BDM 중 하나여야 합니다.');
  }
  if (manifest.tier && manifest.kind && tierToKind(manifest.tier) !== manifest.kind) {
    errors.push(`tier("${manifest.tier}")와 kind("${manifest.kind}")가 일치하지 않습니다. (기대값: "${tierToKind(manifest.tier)}")`);
  }
  if (manifest.tier && manifest.format && `${tierToKind(manifest.tier)}.BDM` !== manifest.format) {
    errors.push(`tier("${manifest.tier}")와 format("${manifest.format}")가 일치하지 않습니다. (기대값: "${tierToKind(manifest.tier)}.BDM")`);
  }
  if (manifest.permissions !== undefined && (!Array.isArray(manifest.permissions) || !manifest.permissions.every((p) => typeof p === 'string'))) {
    errors.push('permissions는 문자열 배열이어야 합니다.');
  }
  if (manifest.icon !== undefined) {
    if (typeof manifest.icon !== 'string') {
      errors.push('icon은 문자열이어야 합니다.');
    } else if (manifest.icon.trim()) {
      const ic = manifest.icon.trim();
      if (!isSafeManifestImageRef(ic)) {
        errors.push('icon 경로는 안전한 상대 경로, https:// URL(인증정보 없음), 또는 안전한 이미지 data URI(SVG 제외)여야 합니다.');
      }
    }
  }
  if (manifest.accentColor !== undefined) {
    if (typeof manifest.accentColor !== 'string') {
      errors.push('accentColor는 문자열이어야 합니다.');
    } else if (manifest.accentColor.trim() && !HEX_COLOR_REGEX.test(manifest.accentColor.trim())) {
      errors.push('accentColor는 유효한 HEX 색상(예: #2563EB)이어야 합니다.');
    }
  }
  if (manifest.screenshots !== undefined) {
    if (!Array.isArray(manifest.screenshots) || !manifest.screenshots.every((s) => typeof s === 'string')) {
      errors.push('screenshots는 문자열 배열이어야 합니다.');
    } else {
      manifest.screenshots.forEach((shot, idx) => {
        const s = shot.trim();
        if (!s) {
          errors.push(`screenshots[${idx}]가 비어 있습니다.`);
        } else if (!isSafeManifestImageRef(s)) {
          errors.push(`screenshots[${idx}] 경로는 안전한 상대 경로, https:// URL(인증정보 없음), 또는 안전한 이미지 data URI(SVG 제외)여야 합니다.`);
        }
      });
    }
  }
  const hasEntry = typeof manifest.entry === 'string' && Boolean(manifest.entry.trim());
  const hasUrl = typeof manifest.url === 'string' && Boolean(manifest.url.trim());
  if (manifest.entry !== undefined && typeof manifest.entry !== 'string') {
    errors.push('entry는 문자열이어야 합니다.');
  } else if (!hasEntry && !hasUrl) {
    errors.push('entry 파일 경로 또는 url이 필요합니다.');
  } else if (typeof manifest.entry === 'string' && hasUnsafeRelativeEntryPath(manifest.entry)) {
    errors.push('entry 경로에 상위 디렉터리(..) 또는 절대 경로를 사용할 수 없습니다.');
  }
  if (manifest.url !== undefined) {
    if (typeof manifest.url !== 'string' || !isSafeHttpsUrlNoCredentials(manifest.url.trim())) {
      errors.push('모듈의 url은 인증정보와 제어 문자가 없는 유효한 "https://" URL이어야 합니다.');
    }
  }
  if (manifest.minKernelVersion !== undefined && (typeof manifest.minKernelVersion !== 'string' || !BDM_SEMVER_REGEX.test(manifest.minKernelVersion))) {
    errors.push('minKernelVersion은 유효한 SemVer 형식이어야 합니다.');
  }
  if (manifest.compat !== undefined) {
    const c = manifest.compat;
    if (!c || typeof c !== 'object' || Array.isArray(c)) {
      errors.push('compat는 객체여야 합니다.');
    } else if (Object.getOwnPropertyNames(c).some((k) => MANIFEST_FORBIDDEN_PROTO_KEYS.has(k))) {
      errors.push('compat 객체에 금지된 프로토타입 키가 포함되어 있습니다.');
    } else {
      if (c.minKernelVersion !== undefined && (typeof c.minKernelVersion !== 'string' || !BDM_SEMVER_REGEX.test(c.minKernelVersion))) {
        errors.push('compat.minKernelVersion은 유효한 SemVer 형식이어야 합니다.');
      }
      if (c.runtime !== undefined && !['web', 'flutter_eval', 'sys'].includes(c.runtime)) {
        errors.push('compat.runtime은 web | flutter_eval | sys 중 하나여야 합니다.');
      } else if (c.runtime !== undefined && manifest.kind !== undefined) {
        const expectedRuntime: BodockCompatRuntime =
          manifest.kind === 'flutter' ? 'flutter_eval' : manifest.kind === 'sys' ? 'sys' : 'web';
        if (c.runtime !== expectedRuntime) {
          errors.push(`compat.runtime("${c.runtime}")가 kind("${manifest.kind}")와 일치하지 않습니다. (기대값: "${expectedRuntime}")`);
        }
      }
      if (c.evcFormat !== undefined && (typeof c.evcFormat !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(c.evcFormat.trim()))) {
        errors.push('compat.evcFormat은 유효한 형식 식별자(예: dart_eval-0.7)여야 합니다.');
      }
      if (c.bridgeProtocol !== undefined && (typeof c.bridgeProtocol !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(c.bridgeProtocol.trim()))) {
        errors.push('compat.bridgeProtocol은 유효한 프로토콜 식별자(예: bodock-ipc-v2)여야 합니다.');
      }
      if (c.dualRuntime !== undefined && typeof c.dualRuntime !== 'boolean') {
        errors.push('compat.dualRuntime은 boolean 값이어야 합니다.');
      }
    }
  }
  if (
    manifest.tier === 'system' &&
    (manifest.hasWidget === true || manifest.widget?.enabled || (manifest.widgets?.length ?? 0) > 0)
  ) {
    errors.push('system 티어 모듈은 홈 위젯(widget)을 제공할 수 없습니다.');
  }

  // Modes validation (if provided)
  if (manifest.modes !== undefined) {
    if (
      !Array.isArray(manifest.modes) ||
      manifest.modes.length === 0 ||
      !manifest.modes.every((m) => BODOCK_VALID_MODES.includes(m))
    ) {
      errors.push(`modes는 ${BODOCK_VALID_MODES.map((m) => `"${m}"`).join(', ')} 중 하나 이상을 포함하는 배열이어야 합니다.`);
    }
  }

  // Widget spec validation (mirrors Bodock-store/scripts/validate_pr.mjs)
  if (manifest.tier !== 'system' && manifest.widget !== undefined) {
    const w = manifest.widget;
    if (!w || typeof w !== 'object' || Array.isArray(w)) {
      errors.push('widget은 객체여야 합니다.');
    } else if (Object.getOwnPropertyNames(w).some((k) => MANIFEST_FORBIDDEN_PROTO_KEYS.has(k))) {
      errors.push('widget 객체에 금지된 프로토타입 키가 포함되어 있습니다.');
    } else {
      const spanFields = ['defaultSpanX', 'defaultSpanY', 'minSpanX', 'minSpanY', 'maxSpanX', 'maxSpanY'] as const;
      for (const field of spanFields) {
        const val = w[field];
        if (val !== undefined && (!Number.isInteger(val) || val < 1 || val > 6)) {
          errors.push(`widget.${field}는 1~6 사이의 정수여야 합니다.`);
        }
      }
      if (w.minSpanX && w.maxSpanX && w.minSpanX > w.maxSpanX) {
        errors.push('widget.minSpanX는 widget.maxSpanX보다 클 수 없습니다.');
      }
      if (w.minSpanY && w.maxSpanY && w.minSpanY > w.maxSpanY) {
        errors.push('widget.minSpanY는 widget.maxSpanY보다 클 수 없습니다.');
      }
      if (w.defaultSpanX !== undefined && w.minSpanX !== undefined && w.defaultSpanX < w.minSpanX) {
        errors.push('widget.defaultSpanX는 widget.minSpanX보다 작을 수 없습니다.');
      }
      if (w.defaultSpanX !== undefined && w.maxSpanX !== undefined && w.defaultSpanX > w.maxSpanX) {
        errors.push('widget.defaultSpanX는 widget.maxSpanX보다 클 수 없습니다.');
      }
      if (w.defaultSpanY !== undefined && w.minSpanY !== undefined && w.defaultSpanY < w.minSpanY) {
        errors.push('widget.defaultSpanY는 widget.minSpanY보다 작을 수 없습니다.');
      }
      if (w.defaultSpanY !== undefined && w.maxSpanY !== undefined && w.defaultSpanY > w.maxSpanY) {
        errors.push('widget.defaultSpanY는 widget.maxSpanY보다 클 수 없습니다.');
      }
      if (w.entry !== undefined && (typeof w.entry !== 'string' || (w.entry && hasUnsafeRelativeEntryPath(w.entry)))) {
        errors.push('widget.entry 경로에 상위 디렉터리(..) 또는 절대 경로를 사용할 수 없습니다.');
      }
      if (w.refreshSec !== undefined && (typeof w.refreshSec !== 'number' || !Number.isFinite(w.refreshSec) || w.refreshSec < 0)) {
        errors.push('widget.refreshSec는 0 이상의 유한한 숫자여야 합니다.');
      }
      const wName = (w as { name?: unknown }).name;
      if (wName !== undefined && (typeof wName !== 'string' || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(wName))) {
        errors.push('widget.name에 제어 문자 또는 양방향(Bidi)/손상된 유니코드 문자를 포함할 수 없습니다.');
      }
    }
  }

  if (manifest.tier !== 'system' && manifest.widgets !== undefined) {
    if (!Array.isArray(manifest.widgets)) {
      errors.push('widgets는 위젯 객체 배열이어야 합니다.');
    } else {
      const seenIds = new Set<string>();
      for (let idx = 0; idx < manifest.widgets.length; idx += 1) {
        const item = manifest.widgets[idx];
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          errors.push(`widgets[${idx}]는 위젯 객체여야 합니다.`);
          continue;
        }
        if (Object.getOwnPropertyNames(item).some((k) => MANIFEST_FORBIDDEN_PROTO_KEYS.has(k))) {
          errors.push(`widgets[${idx}]에 금지된 프로토타입 키가 포함되어 있습니다.`);
          continue;
        }
        const safeId = typeof item.id === 'string' ? item.id : '';
        const wLabel = safeId ? `"${safeId}"` : `widgets[${idx}]`;
        if (!safeId || !BDM_ID_REGEX.test(safeId)) {
          errors.push(`widgets[${idx}].id("${safeId}")는 kebab-case 2~64자여야 합니다.`);
        } else if (seenIds.has(safeId)) {
          errors.push(`중복된 위젯 id("${safeId}")가 있습니다.`);
        } else {
          seenIds.add(safeId);
        }
        if (typeof item.name !== 'string' || !item.name.trim()) {
          errors.push(`위젯 ${wLabel}(widgets[${idx}].name)이 비어 있습니다.`);
        } else if (MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(item.name)) {
          errors.push(`위젯 ${wLabel}(widgets[${idx}].name)에 제어 문자 또는 양방향(Bidi)/손상된 유니코드 문자를 포함할 수 없습니다.`);
        }
        const spanFields = ['defaultSpanX', 'defaultSpanY', 'minSpanX', 'minSpanY', 'maxSpanX', 'maxSpanY'] as const;
        for (const field of spanFields) {
          const val = item[field];
          if (val !== undefined && (!Number.isInteger(val) || val < 1 || val > 6)) {
            errors.push(`위젯 "${safeId || '?'}"의 ${field}는 1~6 사이의 정수여야 합니다.`);
          }
        }
        if (item.minSpanX && item.maxSpanX && item.minSpanX > item.maxSpanX) {
          errors.push(`위젯 "${safeId || '?'}"의 minSpanX는 maxSpanX보다 클 수 없습니다.`);
        }
        if (item.minSpanY && item.maxSpanY && item.minSpanY > item.maxSpanY) {
          errors.push(`위젯 "${safeId || '?'}"의 minSpanY는 maxSpanY보다 클 수 없습니다.`);
        }
        if (item.defaultSpanX !== undefined && item.minSpanX !== undefined && item.defaultSpanX < item.minSpanX) {
          errors.push(`위젯 "${safeId || '?'}"의 defaultSpanX는 minSpanX보다 작을 수 없습니다.`);
        }
        if (item.defaultSpanX !== undefined && item.maxSpanX !== undefined && item.defaultSpanX > item.maxSpanX) {
          errors.push(`위젯 "${safeId || '?'}"의 defaultSpanX는 maxSpanX보다 클 수 없습니다.`);
        }
        if (item.defaultSpanY !== undefined && item.minSpanY !== undefined && item.defaultSpanY < item.minSpanY) {
          errors.push(`위젯 "${safeId || '?'}"의 defaultSpanY는 minSpanY보다 작을 수 없습니다.`);
        }
        if (item.defaultSpanY !== undefined && item.maxSpanY !== undefined && item.defaultSpanY > item.maxSpanY) {
          errors.push(`위젯 "${safeId || '?'}"의 defaultSpanY는 maxSpanY보다 클 수 없습니다.`);
        }
        if (item.entry !== undefined && (typeof item.entry !== 'string' || (item.entry && hasUnsafeRelativeEntryPath(item.entry)))) {
          errors.push(`위젯 "${safeId || '?'}"의 entry 경로에 상위 디렉터리(..) 또는 절대 경로를 사용할 수 없습니다.`);
        }
        if (item.refreshSec !== undefined && (typeof item.refreshSec !== 'number' || !Number.isFinite(item.refreshSec) || item.refreshSec < 0)) {
          errors.push(`위젯 "${safeId || '?'}"의 refreshSec는 0 이상의 유한한 숫자여야 합니다.`);
        }
      }
    }
  }

  if (Array.isArray(manifest.permissions) && manifest.permissions.length > MAX_MANIFEST_PERMISSIONS) {
    errors.push(`permissions는 최대 ${MAX_MANIFEST_PERMISSIONS}개까지 허용됩니다.`);
  }
  if (Array.isArray(manifest.screenshots) && manifest.screenshots.length > MAX_MANIFEST_SCREENSHOTS) {
    errors.push(`screenshots는 최대 ${MAX_MANIFEST_SCREENSHOTS}개까지 허용됩니다.`);
  }
  if (Array.isArray(manifest.widgets) && manifest.widgets.length > MAX_MANIFEST_WIDGETS) {
    errors.push(`widgets는 최대 ${MAX_MANIFEST_WIDGETS}개까지 허용됩니다.`);
  }
  if (Array.isArray(manifest.modes) && manifest.modes.length > MAX_MANIFEST_MODES) {
    errors.push(`modes는 최대 ${MAX_MANIFEST_MODES}개까지 허용됩니다.`);
  }

  if (manifest.developer !== undefined) {
    if (typeof manifest.developer === 'string') {
      if (!manifest.developer.trim() || manifest.developer.length > 100 || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(manifest.developer)) {
        errors.push('developer 문자열은 제어/방향 문자 없는 1~100자여야 합니다.');
      }
    } else if (manifest.developer && typeof manifest.developer === 'object' && !Array.isArray(manifest.developer)) {
      if (Object.getOwnPropertyNames(manifest.developer).some((k) => MANIFEST_FORBIDDEN_PROTO_KEYS.has(k))) {
        errors.push('developer 객체에 금지된 프로토타입 키가 포함되어 있습니다.');
      }
      const devObj = manifest.developer as { name?: unknown; url?: unknown; github?: unknown; contact?: unknown };
      if (devObj.name !== undefined && (typeof devObj.name !== 'string' || devObj.name.length > 100 || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(devObj.name))) {
        errors.push('developer.name은 제어 문자가 없는 100자 이하 문자열이어야 합니다.');
      }
      if (devObj.github !== undefined && (typeof devObj.github !== 'string' || devObj.github.length > 200 || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(devObj.github))) {
        errors.push('developer.github는 제어 문자가 없는 200자 이하 문자열이어야 합니다.');
      }
      if (devObj.contact !== undefined && (typeof devObj.contact !== 'string' || devObj.contact.length > 200 || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(devObj.contact))) {
        errors.push('developer.contact는 제어 문자가 없는 200자 이하 문자열이어야 합니다.');
      }
      const devUrl = devObj.url;
      if (devUrl !== undefined && (typeof devUrl !== 'string' || (devUrl.trim() && !isSafeHttpsUrlNoCredentials(devUrl.trim())))) {
        errors.push('developer.url은 자격 증명이 없는 안전한 https:// URL이어야 합니다.');
      }
    } else {
      errors.push('developer는 문자열 또는 객체여야 합니다.');
    }
  }

  if (manifest.sdkExtensions !== undefined) {
    if (!Array.isArray(manifest.sdkExtensions)) {
      errors.push('sdkExtensions는 배열이어야 합니다.');
    } else if (manifest.sdkExtensions.length > MAX_MANIFEST_SDK_EXTENSIONS) {
      errors.push(`sdkExtensions는 최대 ${MAX_MANIFEST_SDK_EXTENSIONS}개까지 허용됩니다.`);
    } else {
      const seenExtIds = new Set<string>();
      for (let i = 0; i < manifest.sdkExtensions.length; i += 1) {
        const ext = manifest.sdkExtensions[i] as unknown;
        if (!ext || typeof ext !== 'object' || Array.isArray(ext)) {
          errors.push(`sdkExtensions[${i}]는 객체여야 합니다.`);
          continue;
        }
        if (Object.getOwnPropertyNames(ext).some((k) => MANIFEST_FORBIDDEN_PROTO_KEYS.has(k))) {
          errors.push(`sdkExtensions[${i}]에 금지된 프로토타입 키가 포함되어 있습니다.`);
          continue;
        }
        const entry = ext as { id?: unknown; name?: unknown; version?: unknown; sourceUrl?: unknown };
        const extId = typeof entry.id === 'string' ? entry.id : '';
        if (!extId || !BDM_ID_REGEX.test(extId) || isReservedProjectId(extId)) {
          errors.push(`sdkExtensions[${i}].id가 유효하지 않습니다.`);
        } else if (seenExtIds.has(extId)) {
          errors.push(`sdkExtensions[${i}].id("${extId}")가 중복되었습니다.`);
        } else {
          seenExtIds.add(extId);
        }
        if (entry.name !== undefined && (typeof entry.name !== 'string' || !entry.name.trim() || entry.name.trim().length > 48 || MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(entry.name))) {
          errors.push(`sdkExtensions[${i}].name은 제어 문자가 없는 1~48자 문자열이어야 합니다.`);
        }
        if (typeof entry.version !== 'string' || !BDM_SEMVER_REGEX.test(entry.version)) {
          errors.push(`sdkExtensions[${i}].version은 유효한 SemVer 형식이어야 합니다.`);
        }
        if (typeof entry.sourceUrl !== 'string' || !isStrictGitHubSdkManifestUrl(entry.sourceUrl)) {
          errors.push(`sdkExtensions[${i}].sourceUrl은 안전한 GitHub HTTPS URL이어야 합니다.`);
        }
      }
    }
  }

  return errors;
}

/**
 * Validates a manifest against Bodock-store's `store-pr-bot` policy (validate_pr.mjs v3).
 */
export function validateForStorePr(manifest: Partial<BodockModuleManifest>): StorePrValidationResult {
  const errors = validateBdmManifest(manifest);
  const warnings: string[] = [];
  const perms = Array.isArray(manifest.permissions) ? manifest.permissions.filter((p): p is string => typeof p === 'string') : [];

  if (isCodockSelfModule({ id: manifest.id, name: manifest.name })) {
    errors.push(
      `Bo-dock 스토어에는 Codock 자체 모듈("${manifest.id || manifest.name}")을 제출할 수 없습니다. Bo-dock과 Codock은 분리 운영됩니다.`
    );
  }
  if (typeof manifest.category === 'string' && manifest.category.trim()) {
    const normCat = normalizeBdmCategory(manifest.category).toLowerCase();
    if (!BODOCK_VALID_CATEGORIES.includes(normCat)) {
      warnings.push(
        `category("${manifest.category}")는 표준 스토어 카테고리(${BODOCK_VALID_CATEGORIES.join(', ')}) 외의 값입니다. 한국어 라벨(예: 교육)은 자동으로 영문 카테고리로 변환됩니다.`
      );
    }
  }

  if (manifest.tier === 'system' || manifest.tier === 'first') {
    errors.push(`외부 Store PR에서는 tier "${manifest.tier}" 제출이 자동 반려됩니다. ("second" 또는 "third"만 허용)`);
  }

  if (manifest.required === true) {
    errors.push('외부 Store PR에서는 "required": true를 설정할 수 없습니다.');
  }

  const forbidden = perms.filter(isForbiddenPermission);
  if (forbidden.length > 0) {
    errors.push(`Store PR 금지 권한이 포함되어 있습니다: ${forbidden.join(', ')}`);
  }

  if (errors.length > 0) {
    return { valid: false, reviewPolicy: 'rejected', errors, warnings };
  }

  const nonSafePerms = perms.filter(
    (p) => !(BODOCK_SAFE_PERMISSIONS as readonly string[]).includes(p)
  );

  if (manifest.tier === 'second') {
    warnings.push('Tier-2(.flutter.BDM) 모듈은 항상 관리자 리뷰(needs-maintainer-review)가 필요합니다.');
    return { valid: true, reviewPolicy: 'needs-maintainer-review', errors, warnings };
  }

  if (nonSafePerms.length > 0) {
    warnings.push(
      `공개 API 권한(${nonSafePerms.join(', ')})을 요청하므로 관리자 리뷰(needs-maintainer-review) 대상입니다.`
    );
    return { valid: true, reviewPolicy: 'needs-maintainer-review', errors, warnings };
  }

  if (Array.isArray(manifest.sdkExtensions) && manifest.sdkExtensions.length > 0) {
    warnings.push(
      `외부 선언적 SDK 확장(${manifest.sdkExtensions.length}개)을 참조하므로 관리자 리뷰(needs-maintainer-review) 대상입니다.`
    );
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
const REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'yield',
  'await',
  'else',
  'do',
  'instanceof',
  'default',
]);

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36
  );
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

/**
 * Strips JavaScript/TypeScript/Dart line (`//`) and block (`/* ... *\/`) comments
 * using a state-machine scanner that preserves string literals (`'...'`, `"..."`,
 * Dart triple-quoted strings), template literals (with nested `${...}` expressions),
 * and regex literals so comment delimiters inside literals cannot hide subsequent code.
 */
export function stripCodeComments(source: string): string {
  const text = source ?? '';
  const len = text.length;
  const out: string[] = [];
  const templateExprBraceStack: number[] = [];
  const parenIsControlHeaderStack: boolean[] = [];
  let inTemplate = false;
  let canStartRegex = true;
  let prevWord = '';
  let afterDot = false;
  let i = 0;

  while (i < len) {
    if (inTemplate) {
      const ch = text[i];
      if (ch === '\\' && i + 1 < len) {
        out.push(ch, text[i + 1]);
        i += 2;
        continue;
      }
      if (ch === '`') {
        out.push(ch);
        i += 1;
        inTemplate = false;
        canStartRegex = false;
        continue;
      }
      if (ch === '$' && i + 1 < len && text[i + 1] === '{') {
        out.push('${');
        i += 2;
        templateExprBraceStack.push(0);
        inTemplate = false;
        canStartRegex = true;
        continue;
      }
      out.push(ch);
      i += 1;
      continue;
    }

    const ch = text[i];
    const next = i + 1 < len ? text[i + 1] : '';

    // Whitespace: preserve without changing canStartRegex
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      out.push(ch);
      i += 1;
      continue;
    }

    // Line comment: // ...
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && text[i] !== '\n' && text[i] !== '\r') {
        i += 1;
      }
      continue;
    }

    // Block comment: /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      let hadNewline = false;
      while (i < len) {
        if (text[i] === '*' && i + 1 < len && text[i + 1] === '/') {
          i += 2;
          break;
        }
        if (text[i] === '\n' || text[i] === '\r') hadNewline = true;
        i += 1;
      }
      out.push(hadNewline ? '\n' : ' ');
      continue;
    }

    // Regex literal: /pattern/flags
    if (ch === '/' && canStartRegex) {
      let j = i + 1;
      let inCharClass = false;
      let closed = false;
      while (j < len) {
        const rc = text[j];
        if (rc === '\\' && j + 1 < len) {
          if (text[j + 1] === '\n' || text[j + 1] === '\r') break;
          j += 2;
          continue;
        }
        if (rc === '\n' || rc === '\r') break;
        if (rc === '[') {
          inCharClass = true;
        } else if (rc === ']') {
          inCharClass = false;
        } else if (rc === '/' && !inCharClass) {
          j += 1;
          while (j < len && isIdentStart(text[j])) j += 1;
          closed = true;
          break;
        }
        j += 1;
      }
      if (closed) {
        out.push(text.slice(i, j));
        i = j;
        canStartRegex = false;
        continue;
      }
      // Fallback: treat as division operator
      out.push(ch);
      i += 1;
      canStartRegex = true;
      continue;
    }

    // String literals: '...', "...", Dart '''...''' / """...""" and Dart raw strings r'...' / r"..."
    if (ch === "'" || ch === '"') {
      // CDK-R61-02: in Dart raw strings (r'...', r"...", r'''...'''), backslashes are literal and do not escape closing quotes
      const isDartRaw =
        i > 0 &&
        text[i - 1] === 'r' &&
        (i === 1 || !/[A-Za-z0-9_$.]/.test(text[i - 2]));
      const isTriple = text.startsWith(ch.repeat(3), i);
      if (isTriple) {
        const delim = ch.repeat(3);
        out.push(delim);
        i += 3;
        while (i < len) {
          if (!isDartRaw && text[i] === '\\' && i + 1 < len) {
            out.push(text[i], text[i + 1]);
            i += 2;
            continue;
          }
          if (text.startsWith(delim, i)) {
            out.push(delim);
            i += 3;
            break;
          }
          out.push(text[i]);
          i += 1;
        }
      } else {
        out.push(ch);
        i += 1;
        while (i < len) {
          const sc = text[i];
          if (!isDartRaw && sc === '\\' && i + 1 < len) {
            if (text[i + 1] === '\r' && i + 2 < len && text[i + 2] === '\n') {
              out.push(sc, '\r', '\n');
              i += 3;
              continue;
            }
            out.push(sc, text[i + 1]);
            i += 2;
            continue;
          }
          out.push(sc);
          i += 1;
          if (sc === ch || sc === '\n' || sc === '\r') break;
        }
      }
      canStartRegex = false;
      continue;
    }

    // Template literal start
    if (ch === '`') {
      out.push(ch);
      i += 1;
      inTemplate = true;
      continue;
    }

    // Track braces inside template literal ${...} expressions
    if (templateExprBraceStack.length > 0) {
      if (ch === '{') {
        templateExprBraceStack[templateExprBraceStack.length - 1] += 1;
        out.push(ch);
        i += 1;
        canStartRegex = true;
        continue;
      }
      if (ch === '}') {
        const top = templateExprBraceStack[templateExprBraceStack.length - 1];
        out.push(ch);
        i += 1;
        if (top === 0) {
          templateExprBraceStack.pop();
          inTemplate = true;
        } else {
          templateExprBraceStack[templateExprBraceStack.length - 1] = top - 1;
          canStartRegex = true;
        }
        continue;
      }
    }

    // Identifiers and keywords
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < len && isIdentPart(text[j])) j += 1;
      const word = text.slice(i, j);
      out.push(word);
      i = j;
      prevWord = afterDot ? '' : word;
      canStartRegex = !afterDot && REGEX_PREFIX_KEYWORDS.has(word);
      afterDot = false;
      continue;
    }

    // Numeric literals
    if (ch >= '0' && ch <= '9') {
      let j = i + 1;
      while (j < len && (isIdentPart(text[j]) || text[j] === '.')) j += 1;
      out.push(text.slice(i, j));
      i = j;
      prevWord = '';
      afterDot = false;
      canStartRegex = false;
      continue;
    }

    // Postfix/prefix ++ and --
    if ((ch === '+' && text[i + 1] === '+') || (ch === '-' && text[i + 1] === '-')) {
      out.push(ch, text[i + 1]);
      i += 2;
      prevWord = '';
      afterDot = false;
      continue;
    }

    // Parentheses (track if/while/for/with control headers so `if (x) /re/` parses as regex)
    if (ch === '(') {
      parenIsControlHeaderStack.push(/^(?:if|while|for|with)$/.test(prevWord));
      out.push(ch);
      i += 1;
      prevWord = '';
      afterDot = false;
      canStartRegex = true;
      continue;
    }
    if (ch === ')') {
      const closedControlHeader = parenIsControlHeaderStack.pop() ?? false;
      out.push(ch);
      i += 1;
      prevWord = '';
      afterDot = false;
      canStartRegex = closedControlHeader;
      continue;
    }

    // Punctuation / operators
    out.push(ch);
    i += 1;
    if (ch === '.') {
      afterDot = true;
      prevWord = '';
      canStartRegex = false;
    } else if (!/\s/.test(ch)) {
      afterDot = false;
      prevWord = '';
      canStartRegex = ch !== ']';
    }
  }

  return out.join('');
}

export function inferPermissionsFromCode(rawCode: string): string[] {
  const code = stripCodeComments(rawCode);
  const perms = new Set<string>();

  // Normalize JS escapes + adjacent string literal concatenations on a secondary scan string (CDK-R60-02)
  const scanCode = `${code}\n${normalizeCodeForSecurityScan(code)}`;

  if (/\b(?:codock|BodockSDK)\s*(?:\.\s*(?:ui\s*\.\s*)?toast\b|\[\s*['"`]toast['"`]\s*\])/.test(scanCode)) {
    perms.add('toast');
  }
  if (/\b(?:(?:codock|BodockSDK)\s*(?:\.\s*storage\b|\[\s*['"`]storage['"`]\s*\])|localStorage\b)/.test(scanCode)) {
    perms.add('storage');
  }
  if (/\b(?:codock|BodockSDK)\s*(?:\.\s*theme\b|\[\s*['"`]theme['"`]\s*\])/.test(scanCode)) {
    perms.add('theme');
  }
  if (/\b(?:kvGet|kvSet|kvRemove|(?:codock|BodockSDK)\s*(?:\.\s*kv\b|\[\s*['"`]kv['"`]\s*\]))/.test(scanCode)) {
    perms.add('kv');
  }
  if (/\b(?:(?:codock|BodockSDK)\s*(?:\.\s*school\b|\[\s*['"`]school['"`]\s*\])|getProfile\b)/.test(scanCode)) {
    perms.add('school');
  }
  if (/\b(?:(?:codock|BodockSDK)\s*(?:\.\s*neis\b|\[\s*['"`]neis['"`]\s*\])|getTodayMeals|getMeal|getMonthMeals|getSchedule)\b/.test(scanCode)) {
    perms.add('neis');
  }
  if (/\b(?:(?:codock|BodockSDK)\s*(?:\.\s*timetable\b|\[\s*['"`]timetable['"`]\s*\])|comcigan\b)/.test(scanCode)) {
    perms.add('timetable');
  }

  // Flag privileged / host-only namespaces so validateForStorePr rejects them for 3rd-party Store PRs.
  const sdkTargetRe =
    '(?:(?:window|globalThis|self|frames|top|parent|global)\\s*(?:\\??\\.\\s*(?:codock|BodockSDK)\\b|(?:\\?\\.\\s*)?\\[\\s*[\'"`](?:codock|BodockSDK)[\'"`]\\s*\\])|(?:codock|BodockSDK)\\b)';
  const codockTargetRe =
    '(?:(?:window|globalThis|self|frames|top|parent|global)\\s*(?:\\??\\.\\s*codock\\b|(?:\\?\\.\\s*)?\\[\\s*[\'"`]codock[\'"`]\\s*\\])|codock\\b)';
  const desktopTargetRe =
    '(?:(?:window|globalThis|self|frames|top|parent|global)\\s*(?:\\??\\.\\s*(?:codock|codockDesktop)\\b|(?:\\?\\.\\s*)?\\[\\s*[\'"`](?:codock|codockDesktop)[\'"`]\\s*\\])|(?:codock|codockDesktop)\\b)';
  const MOD_SUFFIX = '(?:\\/[a-z0-9._-]+)*(?:[?#][^\'"`\\s)]*)?';

  if (
    /\b(?:codock|BodockSDK)\s*(?:\??\.\s*cloud\b|(?:\?\.\s*)?\[\s*['"`]cloud['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\{[^}{]{0,256}\\bcloud\\b[^}{]{0,256}\\}\\s*=\\s*\\(?\\s*${sdkTargetRe}\\s*\\)?`).test(scanCode) ||
    /\b(?:window|globalThis|self|frames|top|parent|global)\s*(?:\?\.\s*)?\[\s*['"`](?:codock|BodockSDK)['"`]\s*\]\s*(?:\??\.\s*cloud\b|(?:\?\.\s*)?\[\s*['"`]cloud['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\b(?:Reflect\\s*\\.\\s*get|Object\\s*\\.\\s*getOwnPropertyDescriptor)\\s*\\(\\s*\\(?\\s*${sdkTargetRe}\\s*\\)?\\s*,\\s*['"\`]cloud['"\`]`).test(scanCode) ||
    /_bodockHostCall\s*\(\s*['"`]cloud\./.test(scanCode) ||
    /['"]cloud-core(?:\.[\w-]+)?['"]/.test(scanCode)
  ) {
    perms.add('cloud-core');
  }
  if (
    /\b(?:codock|BodockSDK)\s*(?:\??\.\s*(?:tbp|sysApi)\b|(?:\?\.\s*)?\[\s*['"`](?:tbp|sysApi)['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\{[^}{]{0,256}\\b(?:tbp|sysApi)\\b[^}{]{0,256}\\}\\s*=\\s*\\(?\\s*${sdkTargetRe}\\s*\\)?`).test(scanCode) ||
    /\b(?:window|globalThis|self|frames|top|parent|global)\s*(?:\?\.\s*)?\[\s*['"`](?:codock|BodockSDK)['"`]\s*\]\s*(?:\??\.\s*(?:tbp|sysApi)\b|(?:\?\.\s*)?\[\s*['"`](?:tbp|sysApi)['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\b(?:Reflect\\s*\\.\\s*get|Object\\s*\\.\\s*getOwnPropertyDescriptor)\\s*\\(\\s*\\(?\\s*${sdkTargetRe}\\s*\\)?\\s*,\\s*['"\`](?:tbp|sysApi)['"\`]`).test(scanCode) ||
    /_bodockHostCall\s*\(\s*['"`]tbp\./.test(scanCode) ||
    /['"]sys-tbp(?:\.[\w-]+)?['"]/.test(scanCode)
  ) {
    perms.add('ipc');
  }
  const DANGEROUS_NODE_FS_MODS =
    '(?:fs|path|child_process|worker_threads|cluster|vm|inspector|module|process|diagnostics_channel|v8|async_hooks|repl|wasi|sqlite|perf_hooks|trace_events|readline)';
  if (
    /\bcodock\s*(?:\??\.\s*node\b|(?:\?\.\s*)?\[\s*['"`]node['"`]\s*\]|(?:\?\.\s*)?\[[^\]]{0,128}['"`]no['"`]\s*\+\s*['"`]de['"`][^\]]{0,128}\])/.test(scanCode) ||
    new RegExp(`\\{[^}{]{0,256}\\bnode\\b[^}{]{0,256}\\}\\s*=\\s*\\(?\\s*${codockTargetRe}\\s*\\)?`).test(scanCode) ||
    /\b(?:window|globalThis|self|frames|top|parent|global)\s*(?:\?\.\s*)?\[\s*['"`]codock['"`]\s*\]\s*(?:\??\.\s*node\b|(?:\?\.\s*)?\[\s*['"`]node['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\b(?:Reflect\\s*\\.\\s*get|Object\\s*\\.\\s*getOwnPropertyDescriptor)\\s*\\(\\s*\\(?\\s*${desktopTargetRe}\\s*\\)?\\s*,\\s*['"\`](?:node\\w*|fs)['"\`]`).test(scanCode) ||
    /\bcodockDesktop\s*(?:\??\.\s*node\w*|(?:\?\.\s*)?\[\s*['"`]node\w*['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\b(?:require|import|getBuiltinModule)\\s*(?:\\?\\.\\s*)?\\(\\s*['"\`](?:node:)?${DANGEROUS_NODE_FS_MODS}${MOD_SUFFIX}['"\`]\\s*(?:,|\\))`).test(scanCode) ||
    new RegExp(`\\bimport\\s+(?:[\\w*{},][\\w*{}\\s,]{0,256}\\s+from\\s+)?['"\`](?:node:)?${DANGEROUS_NODE_FS_MODS}${MOD_SUFFIX}['"\`]`).test(scanCode)
  ) {
    perms.add('fs');
  }
  if (
    new RegExp(`\\b(?:require|import|getBuiltinModule)\\s*(?:\\?\\.\\s*)?\\(\\s*['"\`](?:node:)?crypto${MOD_SUFFIX}['"\`]\\s*(?:,|\\))`).test(scanCode) ||
    new RegExp(`\\bimport\\s+(?:[\\w*{},][\\w*{}\\s,]{0,256}\\s+from\\s+)?['"\`](?:node:)?crypto${MOD_SUFFIX}['"\`]`).test(scanCode)
  ) {
    perms.add('crypto');
  }
  if (
    /\bcodock\s*(?:\??\.\s*net\b|(?:\?\.\s*)?\[\s*['"`]net['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\{[^}{]{0,256}\\bnet\\b[^}{]{0,256}\\}\\s*=\\s*\\(?\\s*${codockTargetRe}\\s*\\)?`).test(scanCode) ||
    /\b(?:window|globalThis|self|frames|top|parent|global)\s*(?:\?\.\s*)?\[\s*['"`]codock['"`]\s*\]\s*(?:\??\.\s*net\b|(?:\?\.\s*)?\[\s*['"`]net['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\b(?:Reflect\\s*\\.\\s*get|Object\\s*\\.\\s*getOwnPropertyDescriptor)\\s*\\(\\s*\\(?\\s*${desktopTargetRe}\\s*\\)?\\s*,\\s*['"\`]net['"\`]`).test(scanCode) ||
    new RegExp(`\\b(?:require|import|getBuiltinModule)\\s*(?:\\?\\.\\s*)?\\(\\s*['"\`](?:node:)?(?:net|http|https|http2|dgram|dns|tls)${MOD_SUFFIX}['"\`]\\s*(?:,|\\))`).test(scanCode) ||
    new RegExp(`\\bimport\\s+(?:[\\w*{},][\\w*{}\\s,]{0,256}\\s+from\\s+)?['"\`](?:node:)?(?:net|http|https|http2|dgram|dns|tls)${MOD_SUFFIX}['"\`]`).test(scanCode)
  ) {
    perms.add('net');
  }
  if (
    /\bcodock\s*(?:\??\.\s*os\b|(?:\?\.\s*)?\[\s*['"`]os['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\{[^}{]{0,256}\\bos\\b[^}{]{0,256}\\}\\s*=\\s*\\(?\\s*${codockTargetRe}\\s*\\)?`).test(scanCode) ||
    /\b(?:window|globalThis|self|frames|top|parent|global)\s*(?:\?\.\s*)?\[\s*['"`]codock['"`]\s*\]\s*(?:\??\.\s*os\b|(?:\?\.\s*)?\[\s*['"`]os['"`]\s*\])/.test(scanCode) ||
    new RegExp(`\\b(?:Reflect\\s*\\.\\s*get|Object\\s*\\.\\s*getOwnPropertyDescriptor)\\s*\\(\\s*\\(?\\s*${desktopTargetRe}\\s*\\)?\\s*,\\s*['"\`]os['"\`]`).test(scanCode) ||
    new RegExp(`\\b(?:require|import|getBuiltinModule)\\s*(?:\\?\\.\\s*)?\\(\\s*['"\`](?:node:)?os${MOD_SUFFIX}['"\`]\\s*(?:,|\\))`).test(scanCode) ||
    new RegExp(`\\bimport\\s+(?:[\\w*{},][\\w*{}\\s,]{0,256}\\s+from\\s+)?['"\`](?:node:)?os${MOD_SUFFIX}['"\`]`).test(scanCode)
  ) {
    perms.add('os');
  }

  return Array.from(perms).sort();
}

export function normalizeCodeForSecurityScan(input: string): string {
  let out = input
    .replace(/\\\r?\n/g, '')
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) ? String.fromCodePoint(cp) : '';
    })
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return cp < 0xd800 || cp > 0xdfff ? String.fromCharCode(cp) : '';
    })
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\([0-7]{1,3})/g, (_, oct) => {
      const cp = parseInt(oct, 8);
      return cp <= 255 ? String.fromCharCode(cp) : '';
    });
  // Linear-time O(N) single-line template literal folder (CDK-R56-02: avoids O(N^2) backtracking on unclosed backticks)
  const foldSingleLineTemplates = (text: string): string => {
    if (!text.includes('`') || !text.includes('${')) return text;
    let res = '';
    let i = 0;
    const len = text.length;
    while (i < len) {
      const open = text.indexOf('`', i);
      if (open === -1) {
        res += text.slice(i);
        break;
      }
      res += text.slice(i, open);
      let j = open + 1;
      let closed = -1;
      while (j < len) {
        const ch = text[j];
        if (ch === '\r' || ch === '\n') break;
        // CDK-R58-02: skip backslash-escaped characters (e.g. \`) so escaped backticks do not end the template early
        if (ch === '\\' && j + 1 < len) {
          if (text[j + 1] === '\r' || text[j + 1] === '\n') break;
          j += 2;
          continue;
        }
        if (ch === '$' && text[j + 1] === '{') {
          let depth = 1;
          let k = j + 2;
          let q = '';
          let exprBroken = false;
          while (k < len && depth > 0) {
            const c = text[k];
            if (c === '\r' || c === '\n') {
              exprBroken = true;
              break;
            }
            if (q) {
              if (c === '\\' && k + 1 < len) {
                k += 2;
                continue;
              }
              if (c === q) q = '';
            } else if (c === '"' || c === "'" || c === '`') {
              q = c;
            } else if (c === '{') {
              depth += 1;
            } else if (c === '}') {
              depth -= 1;
            }
            k += 1;
          }
          if (!exprBroken && depth === 0) {
            j = k;
            continue;
          }
          // CDK-R59-02: advance past unclosed/multiline `${` scan to guarantee strict O(N) time
          j = k;
          break;
        }
        if (ch === '`') {
          closed = j;
          break;
        }
        j += 1;
      }
      if (closed === -1) {
        // CDK-R57-02: continue scanning after multiline/unclosed template breaks so later lines still fold
        if (j < len) {
          res += text.slice(open, j);
          i = j;
          continue;
        }
        res += text.slice(open);
        break;
      }
      const segment = text.slice(open + 1, closed);
      const foldedSeg = segment.replace(/\$\{\s*(['"`])([^'"`\r\n]*)\1\s*\}/g, '$2');
      res += '`' + foldedSeg + '`';
      i = closed + 1;
    }
    return res;
  };
  for (let pass = 0; pass < 64; pass += 1) {
    let folded = foldSingleLineTemplates(out);
    folded = folded.replace(/(['"`])([^'"`\r\n]*)\1\s*\+\s*(['"`])([^'"`\r\n]*)\3/g, "'$2$4'");
    if (folded === out) break;
    out = folded;
  }
  return out;
}

/** Returns privileged API namespaces (codock.node.*, codock.net.*, codock.os.*) used by the code. */
export function detectPrivilegedApis(rawCode: string): string[] {
  const baseCode = stripCodeComments(rawCode);
  const code = `${baseCode}\n${normalizeCodeForSecurityScan(baseCode)}`;
  const found = new Set<string>();
  const re = /\bcodock\s*(?:\??\.\s*(node|net|os)\b(?:\s*\??\.\s*[A-Za-z_$][\w$]*|\s*(?:\?\.\s*)?\[\s*['"`][A-Za-z_$][\w$]*['"`]\s*\])?|(?:\?\.\s*)?\[\s*['"`](node|net|os)['"`]\s*\]|(?:\?\.\s*)?\[[^\]]{0,128}['"`]no['"`]\s*\+\s*['"`]de['"`][^\]]{0,128}\])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) found.add(m[0]);
  const globalBracketRe = /\b(?:window|globalThis|self|frames|top|parent|global)\s*(?:\?\.\s*)?\[\s*['"`](?:codock|codockDesktop)['"`]\s*\]\s*(?:\??\.\s*(?:node|net|os)\w*|(?:\?\.\s*)?\[\s*['"`](?:node|net|os)\w*['"`]\s*\])/g;
  while ((m = globalBracketRe.exec(code)) !== null) found.add(m[0]);
  const reflectRe = /\b(?:Reflect\s*\.\s*get|Object\s*\.\s*getOwnPropertyDescriptor)\s*\(\s*\(?\s*(?:(?:window|globalThis|self|frames|top|parent|global)\s*(?:\??\.\s*(?:codock|codockDesktop)\b|(?:\?\.\s*)?\[\s*['"`](?:codock|codockDesktop)['"`]\s*\])|(?:codock|codockDesktop)\b)\s*\)?\s*,\s*['"`](node\w*|net|os|fs)['"`]/g;
  while ((m = reflectRe.exec(code)) !== null) found.add(`codock.${m[1]}`);
  const destructureRe = /\{\s*[^}{]{0,256}\b(node|net|os)\b[^}{]{0,256}\s*\}\s*=\s*\(?\s*(?:(?:window|globalThis|self|frames|top|parent|global)\s*(?:\??\.\s*codock\b|(?:\?\.\s*)?\[\s*['"`]codock['"`]\s*\])|codock\b)\s*\)?/g;
  while ((m = destructureRe.exec(code)) !== null) found.add(`codock.${m[1]}`);
  const desktopRe = /\bcodockDesktop\s*(?:\??\.\s*[A-Za-z_$][\w$]*|(?:\?\.\s*)?\[\s*['"`][A-Za-z_$][\w$]*['"`]\s*\])/g;
  while ((m = desktopRe.exec(code)) !== null) found.add(m[0]);
  const nodeGlobalsRe = /\b(?:child_process|process\s*(?:\??\.\s*(?:env|getBuiltinModule|mainModule|binding|_linkedBinding|dlopen|exit|cwd|argv|execPath|versions|kill|chdir|stdin)\b|(?:\?\.\s*)?\[\s*['"`](?:env|getBuiltinModule|mainModule|binding|_linkedBinding|dlopen|exit|cwd|argv|execPath|versions|kill|chdir|stdin)['"`]\s*\])|(?:Reflect\s*\.\s*get|Object\s*\.\s*getOwnPropertyDescriptor|Object\s*\.\s*getOwnPropertyDescriptors)\s*\(\s*\(?\s*(?:process|globalThis|window|global|self|frames|top|parent|codock|BodockSDK|codockDesktop)\b|Reflect\s*(?:\??\.\s*apply|(?:\?\.\s*)?\[\s*['"`]apply['"`]\s*\])\s*(?:\?\.\s*)?\(\s*(?:\(\s*(?:[^()]*,\s*)?)?(?:eval|Function)\b|(?:window|globalThis|global|self|frames|top|parent)\s*(?:\??\.\s*(?:process|require|eval|Function|Worker|SharedWorker)\b|(?:\?\.\s*)?\[\s*['"`](?:process|require|eval|Function|Worker|SharedWorker)['"`]\s*\])|module\s*(?:\??\.\s*constructor\b|(?:\?\.\s*)?\[\s*['"`]constructor['"`]\s*\])|import\s*\.\s*meta\b|(?:new\s+(?:(?:window|globalThis|self)\s*\.\s*)?|Reflect\s*\.\s*construct\s*\(\s*)(?:Worker|SharedWorker|Function)\b|navigator\s*\??\.\s*serviceWorker\b|WebAssembly\s*\??\.\s*(?:instantiate|instantiateStreaming|compile|compileStreaming|Module)\b|importScripts\s*(?:\?\.\s*)?\(|createElement\s*(?:\?\.\s*)?\(\s*['"`][sS][cC][rR][iI][pP][tT]['"`]\s*\)|(?:require|import|getBuiltinModule)\s*(?:\?\.\s*)?\(\s*['"`](?:node:)?(?:fs|path|os|child_process|net|http|https|http2|dgram|dns|tls|worker_threads|cluster|vm|inspector|module|process|diagnostics_channel|v8|async_hooks|repl|wasi|sqlite|crypto|perf_hooks|trace_events|readline)(?:\/[a-z0-9._-]+)*(?:[?#][^'"`\s)]*)?['"`]\s*(?:,|\))|import\s+(?:[\w*{},][\w*{}\s,]{0,256}\s+from\s+)?['"`](?:node:)?(?:fs|path|os|child_process|net|http|https|http2|dgram|dns|tls|worker_threads|cluster|vm|inspector|module|process|diagnostics_channel|v8|async_hooks|repl|wasi|sqlite|crypto|perf_hooks|trace_events|readline)(?:\/[a-z0-9._-]+)*(?:[?#][^'"`\s)]*)?['"`]|(?:eval|Function)\s*(?:(?:\?\.\s*)?\(|`|\??\.\s*(?:call|apply|bind)\b|(?:\?\.\s*)?\[\s*['"`](?:call|apply|bind)['"`]\s*\])|with\s*\(\s*(?:codock|BodockSDK|globalThis|window|self)\s*\))|\{\s*[^}{]{0,256}\b(?:env|getBuiltinModule|mainModule|binding|_linkedBinding|dlopen|exit|cwd|argv|execPath|kill|chdir)\b[^}{]{0,256}\}\s*=\s*\(?\s*process\b|\(\s*(?:[^\s()][^()]{0,120}?(?:,|&&|\|\||\?|:|(?:^|[^=!<>])=(?![=>]))\s*)?(?:\(\s*)?(?:eval|Function|import|require)!?(?:\s+as\s+[^\s():,]{1,64}(?:\s+[^\s():,]{1,64}){0,4})?(?:\s*:\s*[^\s():,]{1,64})?(?:\s*\)!?)?\s*\)!?\s*(?:\?\.\s*(?:\(|(?:call|apply|bind)\b|\[\s*['"`](?:call|apply|bind)['"`]\s*\])|\.\s*(?:call|apply|bind)\b|\[\s*['"`](?:call|apply|bind)['"`]\s*\]|\(|`)|\{\s*[^}{]{0,256}\b(?:eval|Function)\b[^}{]{0,256}\}\s*=\s*\(?\s*(?:window|globalThis|global|self|frames|top|parent)\b|Function\s*(?:\?\.)?\.\s*prototype\s*(?:\?\.)?\.\s*(?:call|apply|bind)\b|new\s*\(\s*(?:(?:window|globalThis|self)\s*\.\s*)?Function\s*\)\s*\(|(?:\?\.)?\.\s*constructor\s*(?:\??\.\s*constructor\b|(?:\?\.\s*)?\[\s*['"`]constructor['"`]\s*\]|(?:\?\.\s*)?\()|(?:\?\.\s*)?\[\s*['"`]constructor['"`]\s*\]/g;
  while ((m = nodeGlobalsRe.exec(code)) !== null) found.add(m[0]);
  return Array.from(found);
}

export interface WebExportCompatibility {
  compatible: boolean;
  electronOnly: boolean;
  privilegedApis: string[];
  forbiddenPermissions: string[];
  reasons: string[];
  reason?: string;
}

export function isElectronOnlyCode(tsCode: string): boolean {
  const baseCode = stripCodeComments(tsCode ?? '');
  const scanCode = `${baseCode}\n${normalizeCodeForSecurityScan(baseCode)}`;
  return (
    /\bcodock\s*(?:\??\.\s*node\b|(?:\?\.\s*)?\[\s*['"`]node['"`]\s*\])/.test(scanCode) ||
    inferPermissionsFromCode(baseCode).includes('fs')
  );
}

export function getWebExportCompatibility(
  tsCode: string,
  extraPermissions: string[] = []
): WebExportCompatibility {
  const code = tsCode ?? '';
  const privilegedApis = detectPrivilegedApis(code);
  const inferred = inferPermissionsFromCode(code);
  const safeExtraPerms = Array.isArray(extraPermissions)
    ? extraPermissions.filter((p): p is string => typeof p === 'string')
    : [];
  const forbiddenPermissions = Array.from(
    new Set([...inferred, ...safeExtraPerms].filter(isForbiddenPermission))
  ).sort();
  const electronOnly = isElectronOnlyCode(code) || forbiddenPermissions.includes('fs');
  const reasons: string[] = [];

  if (privilegedApis.length > 0 || forbiddenPermissions.length > 0) {
    const details: string[] = [];
    if (privilegedApis.length > 0) details.push(privilegedApis.join(', '));
    if (forbiddenPermissions.length > 0) details.push(`금지 권한: ${forbiddenPermissions.join(', ')}`);
    reasons.push(
      `Electron 데스크톱 전용 기능(${details.join(' / ')})을 사용해 웹(.web.BDM)으로 변환·배포할 수 없습니다. 데스크톱 .BDM 또는 Electron 앱으로 내보내세요.`
    );
  }

  return {
    compatible: reasons.length === 0,
    electronOnly,
    privilegedApis,
    forbiddenPermissions,
    reasons,
    reason: reasons[0],
  };
}

export function getWebExportIncompatibilityReasons(
  tsCode: string,
  extraPermissions: string[] = []
): string[] {
  return getWebExportCompatibility(tsCode, extraPermissions).reasons;
}

export interface FlutterExportCompatibility {
  compatible: boolean;
  unsupportedApis: string[];
  unsupportedBlocks: string[];
  reasons: string[];
  reason?: string;
}

/**
 * F2 (Track 32 / Round 83): maps a privileged API token (from `detectPrivilegedApis`)
 * to the built-in Codock workspace block that normally generates it. Diagnostics only —
 * used to tell the user which Web-only block to remove before a Flutter export.
 */
function resolveFlutterBlockHintForApi(api: string): string | null {
  const tokens = String(api || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const has = (token: string): boolean => tokens.includes(token);
  if (has('node')) {
    if (has('readfile')) return 'codock_node_read_file';
    if (has('writefile')) return 'codock_node_write_file';
    if (has('exec')) return 'codock_node_exec';
    if (has('platform')) return 'codock_node_platform';
  }
  if (has('net')) {
    if (has('fetchtext')) return 'codock_net_fetch';
    if (has('fetchjson')) return 'codock_net_json';
    if (has('jsonpick')) return 'codock_json_pick';
  }
  if (has('os')) {
    if (has('clipboardset')) return 'codock_clipboard_set';
    if (has('clipboardget')) return 'codock_clipboard_get';
    if (has('openurl')) return 'codock_open_url';
  }
  // R85 (CDK-R85-01): Bo-dock-only bridge APIs that the Flutter runtime cannot serve.
  if (has('event') && has('on')) return 'codock_on_event';
  if (has('widget')) {
    if (has('getsize')) return 'codock_bodock_widget_size';
    if (has('openapp')) return 'codock_bodock_widget_open_app';
    if (has('requestrefresh')) return 'codock_bodock_widget_refresh';
  }
  return null;
}

/**
 * Privileged (`codock.os.*`) tokens that sdk/flutter-logic-codegen.ts intentionally
 * supports in Dart — CDK-R8-02 maps `codock.os.clipboardSet` → `_bodockSync('clipboard.write', ...)`.
 * Every other privileged token has no Dart counterpart and blocks Flutter export.
 */
const FLUTTER_SUPPORTED_PRIVILEGED_API_RES: readonly RegExp[] = [
  /^codock\s*\??\.\s*os\s*\??\.\s*clipboardSet\b/i,
];

function isFlutterSupportedPrivilegedApi(api: string): boolean {
  const normalized = String(api || '').trim();
  return FLUTTER_SUPPORTED_PRIVILEGED_API_RES.some((re) => re.test(normalized));
}

/**
 * F2 (Track 32 / Round 83): Flutter (.flutter.BDM / Flutter 독립 앱) export guard.
 *
 * Mirrors `getWebExportCompatibility`: Web/Electron-only privileged APIs (`codock.node.*`,
 * `codock.net.*`, `codock.os.*`, `codockDesktop.*`, Node globals) and the Web-only
 * `codock_npm_import` block have no Dart counterpart in `sdk/flutter-logic-codegen.ts`.
 * Without this guard they would leak a raw `codock` identifier into generated Dart and
 * fail `flutter analyze` with `Undefined name 'codock'`.
 */
export function getFlutterExportCompatibility(tsCode: string): FlutterExportCompatibility {
  const code = tsCode ?? '';
  const privilegedApis = detectPrivilegedApis(code);
  const unsupportedApis: string[] = [];
  const unsupportedBlocks: string[] = [];
  const pushUnique = (list: string[], value: string): void => {
    if (value && !list.includes(value)) list.push(value);
  };
  for (const api of privilegedApis) {
    if (isFlutterSupportedPrivilegedApi(api)) continue;
    pushUnique(unsupportedApis, api);
    const blockHint = resolveFlutterBlockHintForApi(api);
    if (blockHint) pushUnique(unsupportedBlocks, blockHint);
  }
  // The Web-only `codock_npm_import` block only emits a `// @codock-npm: pkg@ver`
  // comment marker, which comment stripping would hide — scan the raw code for it.
  if (/^[ \t]*\/\/[ \t]*@codock-npm:[ \t]*\S+/m.test(code)) {
    pushUnique(unsupportedApis, '@codock-npm');
    pushUnique(unsupportedBlocks, 'codock_npm_import');
  }
  // R85 (CDK-R85-01): Bo-dock-only bridge calls without a Flutter (dart_eval) counterpart.
  // `codock.event.on` has no host subscribe channel (the handler body would be dropped) and
  // `codock.widget.*` is web-widget-only (the dart_eval host bridge has no widget channel), so
  // these silently became `_codockUnsupported(...)` stubs. Block the export with a clear reason.
  const flutterOnlyGuardCode = stripCodeComments(code).replace(
    /\[\s*['"`]([A-Za-z_$][\w$]*)['"`]\s*\]/g,
    '.$1'
  );
  const flutterEventOnRe = /\bcodock\s*(?:\?\.|\.)\s*event\s*(?:\?\.|\.)\s*on\b/g;
  if (flutterEventOnRe.test(flutterOnlyGuardCode)) {
    pushUnique(unsupportedApis, 'codock.event.on');
    pushUnique(unsupportedBlocks, 'codock_on_event');
  }
  const flutterWidgetRe = /\bcodock\s*(?:\?\.|\.)\s*widget\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/g;
  let fwm: RegExpExecArray | null;
  while ((fwm = flutterWidgetRe.exec(flutterOnlyGuardCode)) !== null) {
    const api = `codock.widget.${fwm[1]}`;
    pushUnique(unsupportedApis, api);
    const blockHint = resolveFlutterBlockHintForApi(api);
    if (blockHint) pushUnique(unsupportedBlocks, blockHint);
  }
  const reasons: string[] = [];
  if (unsupportedApis.length > 0 || unsupportedBlocks.length > 0) {
    const details: string[] = [];
    if (unsupportedApis.length > 0) details.push(unsupportedApis.join(', '));
    if (unsupportedBlocks.length > 0) details.push(`블록 ${unsupportedBlocks.join(', ')}`);
    reasons.push(
      `웹/Electron 전용 기능(${details.join(' · ')})이 포함되어 Flutter(.flutter.BDM / Flutter 독립 앱)로 내보낼 수 없습니다. 워크스페이스에서 해당 Web 전용 블록을 삭제하거나 Flutter에서 지원되는 블록으로 바꾼 뒤 다시 내보내세요.`
    );
  }
  return {
    compatible: reasons.length === 0,
    unsupportedApis,
    unsupportedBlocks,
    reasons,
    reason: reasons[0],
  };
}

export function getFlutterExportIncompatibilityReasons(tsCode: string): string[] {
  return getFlutterExportCompatibility(tsCode).reasons;
}

export const LEGACY_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  classroom: 'education',
  // F7 (Track 34 / Round 84): Korean store labels (e.g. a project imported with category "교육") map to the
  // canonical English Bo-dock store categories instead of triggering a non-standard category warning.
  '교육': 'education',
  '교육 / 수업': 'education',
  '생산성': 'productivity',
  '유틸리티': 'utility',
  '도구': 'tool',
  '게임': 'game',
  '미디어': 'media',
  '소통': 'communication',
  '참고 자료': 'reference',
  '참고자료': 'reference',
  '생활': 'lifestyle',
  '개발자': 'developer',
  '기타': 'other',
};

export function normalizeBdmCategory(category?: string): string {
  const trimmed = (category ?? '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  return Object.prototype.hasOwnProperty.call(LEGACY_CATEGORY_ALIASES, lower)
    ? LEGACY_CATEGORY_ALIASES[lower]
    : trimmed;
}

export const DEFAULT_BDM_MODES: readonly BodockMode[] = ['classroom', 'teacher', 'student'];
export const DEFAULT_MIN_KERNEL_VERSION = '0.8.0.0';
export const DEFAULT_EVC_FORMAT = 'dart_eval-0.7';
export const DEFAULT_BRIDGE_PROTOCOL = 'bodock-ipc-v2';

export interface BdmManifestProjectInput {
  meta: {
    id: string;
    name: string;
    version: string;
    author?: string;
    description?: string;
    category?: string;
    widgetEnabled?: boolean;
    defaultSpanX?: number;
    defaultSpanY?: number;
  };
  widgetUiJson?: string;
  tsCode: string;
  dartCode?: string;
}

export interface BuildBdmManifestOptions {
  kind?: 'web' | 'flutter';
  extraCode?: string;
  entryOverride?: string;
  hasCustomWidget?: boolean;
  modes?: BodockMode[];
  minKernelVersion?: string;
  compat?: Partial<BodockCompatManifest>;
  sdkExtensions?: Array<{ id: string; name?: string; version: string; sourceUrl: string }>;
}

const BDM_META_LABELS_KO: Record<string, string> = {
  id: '모듈 ID',
  name: '모듈 이름',
  version: '버전',
  description: '설명',
  author: '작성자',
  category: '카테고리',
};

export function getMissingRequiredBdmMeta(meta: BdmManifestProjectInput['meta']): string[] {
  const missing: string[] = [];
  if (!meta.id?.trim()) missing.push('id');
  if (!meta.name?.trim()) missing.push('name');
  if (!meta.version?.trim()) missing.push('version');
  if (!meta.description?.trim()) missing.push('description');
  if (!meta.author?.trim()) missing.push('author');
  if (!meta.category?.trim()) missing.push('category');
  return missing;
}

export function formatMissingBdmMetaKo(missing: string[]): string {
  return missing.map((key) => BDM_META_LABELS_KO[key] ? `${BDM_META_LABELS_KO[key]}(${key})` : key).join(', ');
}

export function formatReviewPolicyKo(policy: StorePrValidationResult['reviewPolicy']): string {
  switch (policy) {
    case 'auto-merge':
      return '자동 병합 예정 (auto-merge)';
    case 'needs-maintainer-review':
      return '관리자 검토 필요 (needs-maintainer-review)';
    case 'rejected':
      return '제출 불가 (반려)';
  }
}

export function checkEmptyProject(project: {
  uiJson?: string;
  tsCode?: string;
  dartCode?: string;
  customHtml?: string;
}): { empty: boolean; reason?: string } {
  const hasCode = Boolean(project.tsCode?.trim() || project.dartCode?.trim() || project.customHtml?.trim());
  let hasUiNodes = false;
  if (project.uiJson?.trim()) {
    try {
      const parsed = JSON.parse(project.uiJson) as Record<string, { nodes?: unknown }>;
      const rootNodes = parsed?.ROOT?.nodes;
      hasUiNodes = Array.isArray(rootNodes) && rootNodes.length > 0;
    } catch {
      hasUiNodes = false;
    }
  }
  if (!hasUiNodes && !hasCode) {
    return {
      empty: true,
      reason: '빈 프로젝트입니다. 캔버스에 컴포넌트를 배치하거나 코드/블록 로직을 작성한 뒤 내보내기를 진행해 주세요.',
    };
  }
  return { empty: false };
}

export function buildBdmManifest(
  project: BdmManifestProjectInput,
  options: BuildBdmManifestOptions = {}
): BodockModuleManifest {
  const kind: 'web' | 'flutter' = options.kind ?? 'web';
  const tier: BodockTier = kind === 'flutter' ? 'second' : 'third';
  const format: 'flutter.BDM' | 'web.BDM' = kind === 'flutter' ? 'flutter.BDM' : 'web.BDM';
  const entry = options.entryOverride ?? (kind === 'flutter' ? 'module.evc' : 'index.html');
  const author = (project.meta.author ?? '').trim();
  const inferredPermissions = inferPermissionsFromCode(
    kind === 'flutter'
      ? `${project.tsCode ?? ''}\n${options.extraCode ?? project.dartCode ?? ''}`
      : (project.tsCode ?? '')
  );
  const explicitMetaPerms = Array.isArray((project.meta as { permissions?: unknown }).permissions)
    ? ((project.meta as { permissions?: unknown[] }).permissions ?? [])
        .filter((p): p is string => typeof p === 'string')
        .map((p) => p.trim())
        .filter(Boolean)
    : [];
  const permissions = Array.from(new Set([...inferredPermissions, ...explicitMetaPerms]));
  const hasCustomWidget =
    options.hasCustomWidget ?? Boolean(project.meta.widgetEnabled && project.widgetUiJson?.trim());

  const manifest: BodockModuleManifest = {
    schemaVersion: 3,
    id: (project.meta.id ?? '').trim(),
    name: (project.meta.name ?? '').trim(),
    version: (project.meta.version ?? '').trim(),
    tier,
    format,
    kind,
    category: normalizeBdmCategory(project.meta.category),
    description: (project.meta.description ?? '').trim(),
    author,
    developer: { name: author },
    entry,
    permissions,
    modes: options.modes ? [...options.modes] : [...DEFAULT_BDM_MODES],
    minKernelVersion: options.minKernelVersion ?? DEFAULT_MIN_KERNEL_VERSION,
    compat: {
      minKernelVersion: options.compat?.minKernelVersion ?? options.minKernelVersion ?? DEFAULT_MIN_KERNEL_VERSION,
      runtime: options.compat?.runtime ?? (kind === 'flutter' ? 'flutter_eval' : 'web'),
      ...(kind === 'flutter' || options.compat?.evcFormat
        ? { evcFormat: options.compat?.evcFormat ?? DEFAULT_EVC_FORMAT }
        : {}),
      bridgeProtocol: options.compat?.bridgeProtocol ?? DEFAULT_BRIDGE_PROTOCOL,
      dualRuntime: options.compat?.dualRuntime ?? true,
    },
  };

  manifest.hasWidget = Boolean(project.meta.widgetEnabled);
  if (project.meta.widgetEnabled) {
    manifest.widget = {
      id: 'default',
      name: (project.meta.name ?? '').trim(),
      enabled: true,
      entry: kind === 'flutter' ? 'buildWidget' : hasCustomWidget ? 'widget.html' : 'index.html',
      defaultSpanX: project.meta.defaultSpanX ?? 2,
      defaultSpanY: project.meta.defaultSpanY ?? 2,
      minSpanX: 1,
      minSpanY: 1,
      maxSpanX: 6,
      maxSpanY: 6,
      refreshSec: 300,
    };
  }

  if (Array.isArray(options.sdkExtensions) && options.sdkExtensions.length > 0) {
    const seenExtIds = new Set<string>();
    const filteredExts: Array<{ id: string; name?: string; version: string; sourceUrl: string }> = [];
    for (const ext of options.sdkExtensions) {
      if (filteredExts.length >= MAX_MANIFEST_SDK_EXTENSIONS) break;
      if (!ext || typeof ext !== 'object' || Array.isArray(ext)) continue;
      if (Object.getOwnPropertyNames(ext).some((k) => MANIFEST_FORBIDDEN_PROTO_KEYS.has(k))) continue;
      const extId = typeof ext.id === 'string' ? ext.id.trim() : '';
      const extVersion = typeof ext.version === 'string' ? ext.version.trim() : '';
      const extSourceUrl = typeof ext.sourceUrl === 'string' ? ext.sourceUrl.trim() : '';
      if (
        !BDM_ID_REGEX.test(extId) ||
        isReservedProjectId(extId) ||
        seenExtIds.has(extId) ||
        !BDM_SEMVER_REGEX.test(extVersion) ||
        !isStrictGitHubSdkManifestUrl(extSourceUrl)
      ) {
        continue;
      }
      seenExtIds.add(extId);
      const safeName =
        typeof ext.name === 'string' && ext.name.trim() && !MANIFEST_UNSAFE_CTRL_OR_BIDI_RE.test(ext.name)
          ? ext.name.trim().slice(0, 48)
          : '';
      filteredExts.push({
        id: extId,
        ...(safeName ? { name: safeName } : {}),
        version: extVersion,
        sourceUrl: extSourceUrl,
      });
    }
    if (filteredExts.length > 0) {
      manifest.sdkExtensions = filteredExts;
    }
  }

  return manifest;
}

export function serializeBdmManifest(manifest: BodockModuleManifest): string {
  return JSON.stringify(manifest, null, 2);
}
