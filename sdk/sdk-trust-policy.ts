/**
 * Codock SDK Trust Policy & "미검증" Badge UI Contract (S4).
 *
 * Security invariants (fail-closed):
 *  1. Only official 1st-party starter SDKs from the two official hiJiwho registries
 *     (`Codock-lang-sdk` and `Codock-ext-sdk`) may carry `verified: true`.
 *  2. All other (3rd-party) packages are forcibly demoted to `verified: false`, `badge: "미검증"`.
 *     If a 3rd-party entry claims `verified: true` or a verified badge, the demotion is recorded
 *     as a spoofing violation (`E_UNVERIFIED_SPOOFING_DEMOTED`).
 *  3. Self-declaring `verified`, `official`, or `badge` inside `sdk.manifest.json` is strictly
 *     forbidden with `E_VERIFIED_SPOOFING` — even for 1st-party SDKs (no exceptions by default).
 *  4. Official `verified: true` entries with mismatched badges raise `E_BADGE_TAMPER`.
 *
 * Pure module (zero Node/DOM imports) — safe for both Web (Vite) and Electron (CJS).
 */

export type SdkPackageKind = 'lang' | 'ext';

export const OFFICIAL_VERIFIED_BADGE_LABEL = '공식 검증됨' as const;
export const UNVERIFIED_BADGE_LABEL = '미검증' as const;
export const OFFICIAL_STARTER_AUTHOR = 'hiJiwho' as const;
export const STANDALONE_APP_BOUNDARY_LABEL = '독립 앱 · BodockSDK 미사용' as const;
export const BODOCK_MODULE_BOUNDARY_LABEL = '보독 모듈 · BodockSDK 사용' as const;

export interface SdkPlatformBoundaryInfo {
  kind: SdkPackageKind;
  requiresBodockSdk: boolean;
  label: typeof STANDALONE_APP_BOUNDARY_LABEL | typeof BODOCK_MODULE_BOUNDARY_LABEL;
  ariaLabel: string;
}

export function getSdkPlatformBoundaryInfo(kind: SdkPackageKind): SdkPlatformBoundaryInfo {
  if (kind === 'ext') {
    return {
      kind: 'ext',
      requiresBodockSdk: true,
      label: BODOCK_MODULE_BOUNDARY_LABEL,
      ariaLabel: `플랫폼 경계: ${BODOCK_MODULE_BOUNDARY_LABEL}`,
    };
  }
  return {
    kind: 'lang',
    requiresBodockSdk: false,
    label: STANDALONE_APP_BOUNDARY_LABEL,
    ariaLabel: `플랫폼 경계: ${STANDALONE_APP_BOUNDARY_LABEL}`,
  };
}

export const OFFICIAL_LANG_STARTER_IDS: readonly string[] = Object.freeze([
  'electron',
  'flutter',
  'html-ts',
  'java',
  'python-cef',
]);

export const OFFICIAL_EXT_STARTER_IDS: readonly string[] = Object.freeze([
  'flutter-bdm',
  'web-bdm',
]);

const OFFICIAL_LANG_SET = new Set<string>(OFFICIAL_LANG_STARTER_IDS);
const OFFICIAL_EXT_SET = new Set<string>(OFFICIAL_EXT_STARTER_IDS);

export const FORBIDDEN_MANIFEST_TRUST_KEYS: readonly string[] = Object.freeze([
  'verified',
  'official',
  'badge',
]);

export const STORE_ALLOWED_LINK_HOSTS: readonly string[] = Object.freeze([
  'github.com',
  'raw.githubusercontent.com',
  'lang.sdks.codock.753210.xyz',
  'adds.sdks.codock.753210.xyz',
  'sdks.codock.753210.xyz',
]);

const STORE_ALLOWED_LINK_HOST_SET = new Set<string>(STORE_ALLOWED_LINK_HOSTS);

export type TrustViolationCode =
  | 'E_VERIFIED_SPOOFING'
  | 'E_UNVERIFIED_SPOOFING_DEMOTED'
  | 'E_BADGE_TAMPER'
  | 'E_INVALID_TRUST_INPUT';

export interface TrustViolation {
  code: TrustViolationCode;
  message: string;
  sdkId?: string;
  field?: string;
}

export interface ManifestTrustCheckResult {
  ok: boolean;
  violations: TrustViolation[];
}

export interface PackageTrustInput {
  id: string;
  kind: SdkPackageKind;
  verified?: unknown;
  badge?: unknown;
  author?: unknown;
  developer?: unknown;
  url?: unknown;
}

export interface PackageTrustContext {
  /** True only when the registry JSON itself was loaded from an official allowlisted source. */
  fromOfficialRegistry?: boolean;
}

export interface PackageTrustEvaluation {
  id: string;
  kind: SdkPackageKind;
  requiresBodockSdk: boolean;
  boundaryLabel: typeof STANDALONE_APP_BOUNDARY_LABEL | typeof BODOCK_MODULE_BOUNDARY_LABEL;
  isOfficialStarter: boolean;
  verified: boolean;
  /** Canonical UI display badge label: `"공식 검증됨"` or `"미검증"`. */
  badge: typeof OFFICIAL_VERIFIED_BADGE_LABEL | typeof UNVERIFIED_BADGE_LABEL;
  /** True if a 3rd-party entry attempted to claim verified status or a non-unverified badge. */
  demoted: boolean;
  /** True if an official entry had a tampered/inconsistent badge. */
  tampered: boolean;
  violations: TrustViolation[];
}

export interface TrustBadgeViewModel {
  verified: boolean;
  isOfficialStarter: boolean;
  label: typeof OFFICIAL_VERIFIED_BADGE_LABEL | typeof UNVERIFIED_BADGE_LABEL;
  tone: 'verified' | 'unverified';
  ariaLabel: string;
  title: string;
  testId: string;
  demoted: boolean;
}

export interface SdkStoreListItemInput {
  id: string;
  name: string;
  version: string;
  kind: SdkPackageKind;
  description?: string;
  author?: string;
  url?: string;
  homepage?: string;
  targets?: readonly string[];
  requiresLang?: readonly string[];
  blockCount?: number;
  blocks?: readonly string[];
  verified?: unknown;
  badge?: unknown;
  developer?: unknown;
}

export interface SdkStoreListItem {
  id: string;
  name: string;
  version: string;
  kind: SdkPackageKind;
  description: string;
  author: string;
  targets: string[];
  requiresLang: string[];
  blockCount: number;
  safeDownloadUrl: string | null;
  safeDeveloperUrl: string | null;
  requiresBodockSdk: boolean;
  boundaryLabel: typeof STANDALONE_APP_BOUNDARY_LABEL | typeof BODOCK_MODULE_BOUNDARY_LABEL;
  trust: PackageTrustEvaluation;
  badgeView: TrustBadgeViewModel;
}

export interface SdkStoreFilterOptions {
  kind?: 'all' | SdkPackageKind;
  query?: string;
  verifiedOnly?: boolean;
  unverifiedOnly?: boolean;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * Checks whether `(kind, id)` belongs to the official 1st-party starter allowlist.
 */
export function isOfficialFirstPartyStarter(kind: SdkPackageKind, id: unknown): boolean {
  if (typeof id !== 'string') return false;
  const normalized = id.trim();
  if (kind === 'lang') return OFFICIAL_LANG_SET.has(normalized);
  if (kind === 'ext') return OFFICIAL_EXT_SET.has(normalized);
  return false;
}

/**
 * Rejects any `sdk.manifest.json` that self-declares `verified`, `official`, or `badge`.
 * Applies strictly to ALL SDKs including 1st-party starters (no exceptions).
 */
export function assertNoManifestTrustSelfDeclaration(manifest: unknown): ManifestTrustCheckResult {
  if (!isPlainRecord(manifest)) {
    return {
      ok: false,
      violations: [
        {
          code: 'E_INVALID_TRUST_INPUT',
          message: 'sdk.manifest.json must be a JSON object.',
        },
      ],
    };
  }
  const sdkId = typeof manifest.id === 'string' ? manifest.id : undefined;
  const violations: TrustViolation[] = [];
  for (const forbiddenKey of FORBIDDEN_MANIFEST_TRUST_KEYS) {
    if (hasOwn(manifest, forbiddenKey)) {
      violations.push({
        code: 'E_VERIFIED_SPOOFING',
        sdkId,
        field: forbiddenKey,
        message: `E_VERIFIED_SPOOFING: sdk.manifest.json must not self-declare "${forbiddenKey}" (trust status is exclusively controlled by the official registry allowlist).`,
      });
    }
  }
  return {
    ok: violations.length === 0,
    violations,
  };
}

function hasOfficialAuthorOrOmitted(pkg: PackageTrustInput): boolean {
  if (pkg.author !== undefined && pkg.author !== null) {
    if (typeof pkg.author !== 'string' || pkg.author.trim() !== OFFICIAL_STARTER_AUTHOR) {
      return false;
    }
  }
  if (isPlainRecord(pkg.developer)) {
    const devName = pkg.developer.name;
    if (devName !== undefined && (typeof devName !== 'string' || devName.trim() !== OFFICIAL_STARTER_AUTHOR)) {
      return false;
    }
  }
  return true;
}

/**
 * Evaluates and enforces trust badge rules for a registry package entry.
 *
 * Rules:
 * - Official 1st-party starter (from official registry + allowlisted ID + hiJiwho author when present):
 *   - If `verified === true`:
 *     - `lang` must carry `badge === "공식 검증됨"` (otherwise `E_BADGE_TAMPER`)
 *     - `ext` must carry `badge === null` or `badge === "공식 검증됨"` (otherwise `E_BADGE_TAMPER`)
 *   - If `verified === false`:
 *     - `badge` must be `"미검증"` (otherwise `E_BADGE_TAMPER`), remains unverified.
 * - Any other package (3rd-party or non-official source):
 *   - Always forced to `verified: false`, `badge: "미검증"`.
 *   - If input claimed `verified === true` or a non-`"미검증"` badge string (e.g. `"공식 검증됨"`),
 *     marks `demoted: true` and records `E_UNVERIFIED_SPOOFING_DEMOTED`.
 */
export function evaluatePackageTrust(
  pkg: PackageTrustInput,
  context: PackageTrustContext = {},
): PackageTrustEvaluation {
  const fromOfficialRegistry = context.fromOfficialRegistry !== false;
  const id = typeof pkg?.id === 'string' ? pkg.id.trim() : '';
  const kind: SdkPackageKind = pkg?.kind === 'ext' ? 'ext' : 'lang';
  const boundary = getSdkPlatformBoundaryInfo(kind);
  const violations: TrustViolation[] = [];

  const allowlisted =
    fromOfficialRegistry &&
    isOfficialFirstPartyStarter(kind, id) &&
    hasOfficialAuthorOrOmitted(pkg);

  if (allowlisted) {
    if (pkg.verified === true) {
      const validOfficialBadge =
        kind === 'lang'
          ? pkg.badge === OFFICIAL_VERIFIED_BADGE_LABEL
          : pkg.badge === null || pkg.badge === OFFICIAL_VERIFIED_BADGE_LABEL;

      if (!validOfficialBadge) {
        violations.push({
          code: 'E_BADGE_TAMPER',
          sdkId: id,
          field: 'badge',
          message: `E_BADGE_TAMPER: Official verified ${kind} package "${id}" has unexpected badge ${JSON.stringify(pkg.badge)}.`,
        });
        return {
          id,
          kind,
          requiresBodockSdk: boundary.requiresBodockSdk,
          boundaryLabel: boundary.label,
          isOfficialStarter: true,
          verified: false,
          badge: UNVERIFIED_BADGE_LABEL,
          demoted: true,
          tampered: true,
          violations,
        };
      }

      return {
        id,
        kind,
        requiresBodockSdk: boundary.requiresBodockSdk,
        boundaryLabel: boundary.label,
        isOfficialStarter: true,
        verified: true,
        badge: OFFICIAL_VERIFIED_BADGE_LABEL,
        demoted: false,
        tampered: false,
        violations: [],
      };
    }

    // Official ID explicitly marked unverified or non-boolean verified
    let tampered = false;
    if (pkg.verified !== false) {
      tampered = true;
      violations.push({
        code: 'E_BADGE_TAMPER',
        sdkId: id,
        field: 'verified',
        message: `E_BADGE_TAMPER: Official package "${id}" has non-boolean verified flag.`,
      });
    } else if (pkg.badge !== UNVERIFIED_BADGE_LABEL) {
      tampered = true;
      violations.push({
        code: 'E_BADGE_TAMPER',
        sdkId: id,
        field: 'badge',
        message: `E_BADGE_TAMPER: Unverified official package "${id}" must have badge "${UNVERIFIED_BADGE_LABEL}", got ${JSON.stringify(pkg.badge)}.`,
      });
    }

    return {
      id,
      kind,
      requiresBodockSdk: boundary.requiresBodockSdk,
      boundaryLabel: boundary.label,
      isOfficialStarter: true,
      verified: false,
      badge: UNVERIFIED_BADGE_LABEL,
      demoted: tampered,
      tampered,
      violations,
    };
  }

  // 3rd-party or non-official registry source: MUST be forced to verified:false, badge:"미검증"
  let demoted = false;
  if (pkg.verified === true) {
    demoted = true;
    violations.push({
      code: 'E_UNVERIFIED_SPOOFING_DEMOTED',
      sdkId: id,
      field: 'verified',
      message: `E_UNVERIFIED_SPOOFING_DEMOTED: 3rd-party package "${id}" claimed verified=true and was forcibly demoted to verified=false ("${UNVERIFIED_BADGE_LABEL}").`,
    });
  }
  if (
    pkg.badge !== undefined &&
    pkg.badge !== null &&
    pkg.badge !== UNVERIFIED_BADGE_LABEL
  ) {
    demoted = true;
    violations.push({
      code: 'E_UNVERIFIED_SPOOFING_DEMOTED',
      sdkId: id,
      field: 'badge',
      message: `E_UNVERIFIED_SPOOFING_DEMOTED: 3rd-party package "${id}" claimed badge=${JSON.stringify(pkg.badge)} and was forcibly demoted to "${UNVERIFIED_BADGE_LABEL}".`,
    });
  }

  return {
    id,
    kind,
    requiresBodockSdk: boundary.requiresBodockSdk,
    boundaryLabel: boundary.label,
    isOfficialStarter: false,
    verified: false,
    badge: UNVERIFIED_BADGE_LABEL,
    demoted,
    tampered: false,
    violations,
  };
}

/**
 * Produces the UI view-model for `<SdkTrustBadge />` with accessible `aria-label` text.
 */
export function buildTrustBadgeViewModel(trust: PackageTrustEvaluation): TrustBadgeViewModel {
  if (trust.verified && trust.isOfficialStarter && !trust.tampered) {
    return {
      verified: true,
      isOfficialStarter: true,
      label: OFFICIAL_VERIFIED_BADGE_LABEL,
      tone: 'verified',
      ariaLabel: `${OFFICIAL_VERIFIED_BADGE_LABEL} (Codock 공식 1st-party SDK)`,
      title: 'Codock 공식 1st-party 스타터 SDK로 검증되었습니다.',
      testId: `sdk-trust-badge-verified-${trust.id}`,
      demoted: false,
    };
  }
  return {
    verified: false,
    isOfficialStarter: trust.isOfficialStarter,
    label: UNVERIFIED_BADGE_LABEL,
    tone: 'unverified',
    ariaLabel: `${UNVERIFIED_BADGE_LABEL} (서드파티 또는 미검증 SDK — 설치 전 출처와 해시를 확인하세요)`,
    title: trust.demoted
      ? '공식 검증 대상이 아니므로 미검증 배지로 강제 표시됩니다.'
      : '서드파티 SDK입니다. 설치 전 출처와 권한을 확인하세요.',
    testId: `sdk-trust-badge-unverified-${trust.id}`,
    demoted: trust.demoted,
  };
}

/**
 * Validates external URLs shown in the SDK Store panel:
 * - https:// only
 * - host must be in `STORE_ALLOWED_LINK_HOSTS`
 * - no credentials, no port, no path traversal
 */
export function sanitizeStoreExternalUrl(
  rawUrl: unknown,
  allowedHosts: readonly string[] = STORE_ALLOWED_LINK_HOSTS,
): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password || parsed.port) return null;
  const host = parsed.hostname.toLowerCase();
  const hostSet = allowedHosts === STORE_ALLOWED_LINK_HOSTS ? STORE_ALLOWED_LINK_HOST_SET : new Set(allowedHosts.map((h) => h.toLowerCase()));
  if (!hostSet.has(host)) return null;
  if (parsed.pathname.includes('..')) return null;
  return parsed.toString();
}

/**
 * Builds sanitized, trust-enforced store list items for `SdkStorePanel`.
 */
export function buildSdkStoreListItems(
  packages: readonly SdkStoreListItemInput[],
  context: PackageTrustContext = {},
): SdkStoreListItem[] {
  if (!Array.isArray(packages)) return [];
  return packages.map((pkg) => {
    const trust = evaluatePackageTrust(
      {
        id: pkg.id,
        kind: pkg.kind,
        verified: pkg.verified,
        badge: pkg.badge,
        author: pkg.author,
        developer: pkg.developer,
        url: pkg.url,
      },
      context,
    );
    const badgeView = buildTrustBadgeViewModel(trust);
    const devObj = isPlainRecord(pkg.developer) ? pkg.developer : null;
    const rawDevUrl = devObj && typeof devObj.github === 'string' ? devObj.github : pkg.homepage;
    const author =
      typeof pkg.author === 'string' && pkg.author.trim()
        ? pkg.author.trim()
        : devObj && typeof devObj.name === 'string' && devObj.name.trim()
          ? devObj.name.trim()
          : trust.isOfficialStarter
            ? OFFICIAL_STARTER_AUTHOR
            : '커뮤니티';
    const blockCount =
      typeof pkg.blockCount === 'number' && Number.isInteger(pkg.blockCount) && pkg.blockCount >= 0
        ? pkg.blockCount
        : Array.isArray(pkg.blocks)
          ? pkg.blocks.length
          : 0;

    return {
      id: pkg.id,
      name: typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name.trim() : pkg.id,
      version: typeof pkg.version === 'string' ? pkg.version.trim() : '0.0.0',
      kind: pkg.kind,
      description: typeof pkg.description === 'string' ? pkg.description.trim() : '',
      author,
      targets: Array.isArray(pkg.targets) ? pkg.targets.filter((t: unknown): t is string => typeof t === 'string') : [],
      requiresLang: Array.isArray(pkg.requiresLang)
        ? pkg.requiresLang.filter((l: unknown): l is string => typeof l === 'string')
        : [],
      blockCount,
      safeDownloadUrl: sanitizeStoreExternalUrl(pkg.url),
      safeDeveloperUrl: sanitizeStoreExternalUrl(rawDevUrl),
      requiresBodockSdk: trust.requiresBodockSdk,
      boundaryLabel: trust.boundaryLabel,
      trust,
      badgeView,
    };
  });
}

/**
 * Filters SDK store items by kind, search query, and verification status.
 */
export function filterSdkStoreListItems(
  items: readonly SdkStoreListItem[],
  options: SdkStoreFilterOptions = {},
): SdkStoreListItem[] {
  if (!Array.isArray(items)) return [];
  const kind = options.kind ?? 'all';
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : '';
  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  return items.filter((item) => {
    if (kind !== 'all' && item.kind !== kind) return false;
    if (options.verifiedOnly === true && !item.trust.verified) return false;
    if (options.unverifiedOnly === true && item.trust.verified) return false;
    if (tokens.length > 0) {
      const haystack = `${item.id} ${item.name} ${item.description} ${item.author} ${item.targets.join(' ')} ${item.badgeView.label}`.toLowerCase();
      if (!tokens.every((t) => haystack.includes(t))) return false;
    }
    return true;
  });
}
