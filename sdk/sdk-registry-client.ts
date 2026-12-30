/**
 * Codock Unified Remote SDK Registry Client (S1).
 *
 * Safely consumes `registry.json` from both official SDK repositories:
 *  - Language SDKs (`Codock-lang-sdk`): https://lang.sdks.codock.753210.xyz/registry.json
 *    (raw fallback: https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/main/registry.json)
 *  - Extension SDKs (`Codock-ext-sdk`): https://adds.sdks.codock.753210.xyz/registry.json
 *    (raw fallback: https://raw.githubusercontent.com/hiJiwho/Codock-ext-sdk/main/registry.json)
 *
 * Security & resilience:
 *  - Strict `https:` + host allowlist, `redirect: 'error'`, `credentials: 'omit'`
 *  - 512 KiB byte cap enforced before/during body read
 *  - Prototype-pollution blocking JSON reviver (`__proto__`, `constructor`, `prototype`)
 *  - Full schema validation for both `lang` and `ext` packages + S4 trust policy enforcement
 *  - 5-minute TTL cache (injectable clock & storage), single-flight request deduplication
 *  - 10-second AbortController timeout
 *  - Never throws on network/schema errors: falls back `fresh` → `cache` → `stale-cache` → `offline-fallback` → `error`
 *
 * Pure module (zero `node:*` or DOM-only imports) — works in both Web (Vite) and Electron (CJS).
 */

import {
  auditGlobalSdkNamespaces,
  isForbiddenProtoKey,
  validateSdkNamespaceId,
  type GlobalNamespaceAuditResult,
  type NamespacePackageDescriptor,
} from './sdk-block-namespace';
import {
  evaluatePackageTrust,
  type PackageTrustEvaluation,
  type SdkPackageKind,
  type TrustViolation,
} from './sdk-trust-policy';

export const LANG_SDK_REGISTRY_PRIMARY_URL = 'https://lang.sdks.codock.753210.xyz/registry.json';
export const LANG_SDK_REGISTRY_FALLBACK_URL =
  'https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/main/registry.json';

export const EXT_SDK_REGISTRY_PRIMARY_URL = 'https://adds.sdks.codock.753210.xyz/registry.json';
export const EXT_SDK_REGISTRY_FALLBACK_URL =
  'https://raw.githubusercontent.com/hiJiwho/Codock-ext-sdk/main/registry.json';

export const SDK_REGISTRY_ALLOWED_HOSTS: readonly string[] = Object.freeze([
  'lang.sdks.codock.753210.xyz',
  'adds.sdks.codock.753210.xyz',
  'raw.githubusercontent.com',
]);

export const SDK_REGISTRY_MAX_BYTES = 512 * 1024; // 512 KiB
export const SDK_REGISTRY_DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const SDK_REGISTRY_DEFAULT_TIMEOUT_MS = 10_000; // 10 seconds
export const SDK_REGISTRY_MAX_PACKAGES = 256;
const MAX_JSON_DEPTH = 16;

const SEMVER_RE =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const ALL_ZERO_SHA256_RE = /^0{64}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/;

export type RegistryLoadStatus = 'fresh' | 'cache' | 'stale-cache' | 'offline-fallback' | 'error';

export interface LangSdkPackageEntry {
  id: string;
  name: string;
  version: string;
  kind: 'lang';
  verified: boolean;
  badge: string;
  description?: string;
  author?: string;
  developer?: { name?: string; github?: string };
  license?: string;
  url: string;
  packagePath?: string;
  sha256: string;
  manifestPayloadSha256: string;
  sizeBytes: number;
  targets?: string[];
  entry: string;
  blockPrefix: string;
  blockCount: number;
  /** S11: Standalone lang SDKs MUST NOT require BodockSDK (always false). */
  requiresBodockSdk: false;
  apiVersion?: string;
  minCodockVersion?: string;
  compatibility?: Record<string, unknown>;
  trust: PackageTrustEvaluation;
}

export interface ExtSdkPackageEntry {
  id: string;
  name: string;
  version: string;
  kind: 'ext';
  verified: boolean;
  badge: string;
  description?: string;
  author?: string;
  requiresLang: string[];
  targets?: string[];
  entry: string;
  url: string;
  sha256: string;
  contentSha256: string;
  sizeBytes: number;
  blocks: string[];
  /** S11: Extension SDKs (.web.BDM / .flutter.BDM) are Bo-dock modules allowed to use BodockSDK. */
  requiresBodockSdk: boolean;
  trust: PackageTrustEvaluation;
}

export interface LangSdkRegistryDocument {
  schemaVersion: 1;
  generatedAt: string;
  packages: LangSdkPackageEntry[];
}

export interface ExtSdkRegistryDocument {
  schemaVersion: 1;
  generatedAt: string;
  platform?: string;
  domain?: string;
  baseUrl?: string;
  packages: ExtSdkPackageEntry[];
}

export interface RegistryValidationOutput<T> {
  ok: boolean;
  value?: T;
  violations: TrustViolation[];
  errors: string[];
}

export interface RegistryStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface RegistrySourceConfig {
  primaryUrl: string;
  fallbackUrl?: string;
}

export interface SdkRegistryClientOptions {
  fetchImpl?: typeof fetch;
  clock?: () => number;
  storage?: RegistryStorageAdapter | null;
  storageKeyPrefix?: string;
  ttlMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  allowedHosts?: readonly string[];
  langSource?: RegistrySourceConfig;
  extSource?: RegistrySourceConfig;
  /** Override or disable (`null`) bundled offline fallback snapshots. */
  offlineLangSnapshot?: unknown | null;
  offlineExtSnapshot?: unknown | null;
}

export interface RegistryLoadResult<T> {
  kind: SdkPackageKind;
  status: RegistryLoadStatus;
  stale: boolean;
  sourceUrl: string | null;
  fetchedAt: number | null;
  registry: T | null;
  violations: TrustViolation[];
  errors: string[];
}

export interface CombinedRegistriesLoadResult {
  lang: RegistryLoadResult<LangSdkRegistryDocument>;
  ext: RegistryLoadResult<ExtSdkRegistryDocument>;
  namespaceAudit: GlobalNamespaceAuditResult;
  violations: TrustViolation[];
  errors: string[];
}

interface CacheEnvelope<T> {
  fetchedAt: number;
  sourceUrl: string;
  registry: T;
  violations: TrustViolation[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeRelativeEntryPath(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return false;
  if (CONTROL_CHAR_RE.test(trimmed)) return false;
  if (trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.includes('\\')) return false;
  if (/^[A-Za-z]:/.test(trimmed)) return false;
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return false;
  }
  return true;
}

/**
 * Validates that a registry or package URL uses `https:`, an allowlisted host,
 * no embedded credentials, no custom port, and no path traversal.
 */
export function assertSafeRegistryUrl(
  rawUrl: unknown,
  allowedHosts: readonly string[] = SDK_REGISTRY_ALLOWED_HOSTS,
): string {
  if (typeof rawUrl !== 'string') {
    throw new Error('E_URL_INVALID: URL must be a string.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 512 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error('E_URL_INVALID: URL is empty, too long, or contains control characters.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`E_URL_INVALID: Malformed URL "${trimmed}".`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`E_URL_PROTOCOL_FORBIDDEN: Only https:// URLs are allowed (got "${parsed.protocol}").`);
  }
  if (parsed.username || parsed.password || parsed.port) {
    throw new Error('E_URL_INVALID: Credentials and custom ports are forbidden in registry URLs.');
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  if (!allowed.has(host)) {
    throw new Error(`E_URL_HOST_FORBIDDEN: Host "${host}" is not in the SDK registry allowlist.`);
  }
  if (parsed.pathname.includes('..') || parsed.pathname.includes('\\')) {
    throw new Error('E_URL_INVALID: Path traversal segments are forbidden in registry URLs.');
  }
  return parsed.toString();
}

/**
 * Parses JSON text with a prototype-pollution-blocking reviver and depth guard.
 * Throws `E_PROTO_POLLUTION` if `__proto__`, `constructor`, or `prototype` keys appear anywhere.
 */
export function parseSafeRegistryJson(text: string): unknown {
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error('E_JSON_INVALID: Empty JSON payload.');
  }
  const parsed = JSON.parse(text, (key, value) => {
    if (key && isForbiddenProtoKey(key)) {
      throw new Error(`E_PROTO_POLLUTION: Forbidden key "${key}" in JSON payload.`);
    }
    return value;
  });

  function checkTree(node: unknown, depth: number): void {
    if (depth > MAX_JSON_DEPTH) {
      throw new Error(`E_JSON_DEPTH_EXCEEDED: JSON nesting exceeds maximum depth (${MAX_JSON_DEPTH}).`);
    }
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) checkTree(item, depth + 1);
      return;
    }
    for (const key of Object.getOwnPropertyNames(node)) {
      if (isForbiddenProtoKey(key)) {
        throw new Error(`E_PROTO_POLLUTION: Forbidden key "${key}" in JSON object.`);
      }
      checkTree((node as Record<string, unknown>)[key], depth + 1);
    }
  }

  checkTree(parsed, 0);
  return parsed;
}

/**
 * Reads a Fetch `Response` body as UTF-8 text while enforcing a strict byte cap (`maxBytes`).
 */
export async function readResponseTextWithLimit(
  response: Response,
  maxBytes: number = SDK_REGISTRY_MAX_BYTES,
): Promise<string> {
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`E_RESPONSE_TOO_LARGE: Content-Length ${declared} exceeds ${maxBytes} byte limit.`);
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            try {
              await reader.cancel();
            } catch {
              // ignore cancel failure
            }
            throw new Error(`E_RESPONSE_TOO_LARGE: Response body exceeded ${maxBytes} byte limit.`);
          }
          chunks.push(value);
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore releaseLock failure
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(merged);
  }

  if (typeof response.arrayBuffer === 'function') {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`E_RESPONSE_TOO_LARGE: Response body ${ab.byteLength} exceeds ${maxBytes} byte limit.`);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(ab));
  }

  const text = await response.text();
  const encoded = new TextEncoder().encode(text);
  if (encoded.byteLength > maxBytes) {
    throw new Error(`E_RESPONSE_TOO_LARGE: Response text ${encoded.byteLength} exceeds ${maxBytes} byte limit.`);
  }
  return text;
}

function validateSha256Field(value: unknown, fieldName: string, sdkId: string, errors: string[]): string {
  if (typeof value !== 'string' || !SHA256_RE.test(value)) {
    errors.push(`Package "${sdkId}": "${fieldName}" must be a 64-char lowercase hex SHA-256 digest.`);
    return '';
  }
  if (ALL_ZERO_SHA256_RE.test(value)) {
    errors.push(`E_SHA256_PLACEHOLDER: Package "${sdkId}": "${fieldName}" cannot be all zeros.`);
    return '';
  }
  return value;
}

/**
 * Validates a Language SDK `registry.json` document and applies S4 trust policy.
 */
export function validateLangRegistryPayload(
  raw: unknown,
  options: { allowedHosts?: readonly string[]; fromOfficialRegistry?: boolean } = {},
): RegistryValidationOutput<LangSdkRegistryDocument> {
  const errors: string[] = [];
  const violations: TrustViolation[] = [];
  const allowedHosts = options.allowedHosts ?? SDK_REGISTRY_ALLOWED_HOSTS;
  const fromOfficialRegistry = options.fromOfficialRegistry !== false;

  if (!isPlainRecord(raw)) {
    return { ok: false, violations, errors: ['E_SCHEMA_INVALID: lang registry.json must be a JSON object.'] };
  }
  if (raw.schemaVersion !== 1) {
    errors.push(`E_SCHEMA_INVALID: lang registry schemaVersion must be 1 (got ${String(raw.schemaVersion)}).`);
  }
  const generatedAt = typeof raw.generatedAt === 'string' ? raw.generatedAt.trim() : '';
  if (!generatedAt || !Number.isFinite(Date.parse(generatedAt))) {
    errors.push('E_SCHEMA_INVALID: lang registry generatedAt must be a valid ISO-8601 date string.');
  }
  if (!Array.isArray(raw.packages) || raw.packages.length === 0) {
    errors.push('E_SCHEMA_INVALID: lang registry packages must be a non-empty array.');
    return { ok: false, violations, errors };
  }
  if (raw.packages.length > SDK_REGISTRY_MAX_PACKAGES) {
    errors.push(`E_SCHEMA_INVALID: lang registry packages exceeds limit (${SDK_REGISTRY_MAX_PACKAGES}).`);
    return { ok: false, violations, errors };
  }

  const seenIds = new Set<string>();
  const packages: LangSdkPackageEntry[] = [];

  for (let i = 0; i < raw.packages.length; i += 1) {
    const item = raw.packages[i];
    if (!isPlainRecord(item)) {
      errors.push(`packages[${i}]: must be an object.`);
      continue;
    }
    const idErr = validateSdkNamespaceId(item.id);
    if (idErr) {
      errors.push(`packages[${i}]: ${idErr.message}`);
      continue;
    }
    const id = (item.id as string).trim();
    if (seenIds.has(id)) {
      errors.push(`E_DUPLICATE_PACKAGE_ID: Duplicate lang package id "${id}".`);
      continue;
    }
    seenIds.add(id);

    const version = typeof item.version === 'string' ? item.version.trim() : '';
    if (!SEMVER_RE.test(version)) {
      errors.push(`Package "${id}": version must be valid SemVer.`);
    }
    if (item.kind !== 'lang') {
      errors.push(`Package "${id}": kind must be "lang" (got ${JSON.stringify(item.kind)}).`);
    }
    if (typeof item.verified !== 'boolean') {
      errors.push(`Package "${id}": verified must be a boolean.`);
    }
    if (typeof item.badge !== 'string' || !item.badge.trim()) {
      errors.push(`Package "${id}": badge must be a non-empty string.`);
    }
    let safeUrl = '';
    try {
      safeUrl = assertSafeRegistryUrl(item.url, allowedHosts);
    } catch (err) {
      errors.push(`Package "${id}": ${(err as Error).message}`);
    }
    const sha256 = validateSha256Field(item.sha256, 'sha256', id, errors);
    const manifestPayloadSha256 = validateSha256Field(
      item.manifestPayloadSha256,
      'manifestPayloadSha256',
      id,
      errors,
    );
    const sizeBytes =
      typeof item.sizeBytes === 'number' && Number.isInteger(item.sizeBytes) && item.sizeBytes > 0
        ? item.sizeBytes
        : -1;
    if (sizeBytes <= 0) {
      errors.push(`Package "${id}": sizeBytes must be a positive integer.`);
    }
    const expectedPrefix = `${id}.`;
    if (item.blockPrefix !== expectedPrefix) {
      errors.push(
        `E_BLOCK_PREFIX_MISMATCH: Package "${id}": blockPrefix must be "${expectedPrefix}" (got ${JSON.stringify(item.blockPrefix)}).`,
      );
    }
    if (!isSafeRelativeEntryPath(item.entry)) {
      errors.push(`Package "${id}": entry must be a safe relative path.`);
    }
    const blockCount =
      typeof item.blockCount === 'number' && Number.isInteger(item.blockCount) && item.blockCount >= 0
        ? item.blockCount
        : -1;
    if (blockCount < 0) {
      errors.push(`Package "${id}": blockCount must be a non-negative integer.`);
    }
    if (item.requiresBodockSdk === true) {
      errors.push(
        `E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP: Standalone lang package "${id}" cannot set requiresBodockSdk=true.`,
      );
    }

    const trust = evaluatePackageTrust(
      {
        id,
        kind: 'lang',
        verified: item.verified,
        badge: item.badge,
        author: item.author,
        developer: item.developer,
        url: item.url,
      },
      { fromOfficialRegistry },
    );
    if (trust.violations.length > 0) {
      violations.push(...trust.violations);
    }
    if (trust.tampered) {
      for (const v of trust.violations) {
        errors.push(v.message);
      }
    }

    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id;
    packages.push({
      id,
      name,
      version,
      kind: 'lang',
      verified: trust.verified,
      badge: trust.badge,
      ...(typeof item.description === 'string' ? { description: item.description.trim() } : {}),
      ...(typeof item.author === 'string' ? { author: item.author.trim() } : {}),
      ...(isPlainRecord(item.developer)
        ? {
            developer: {
              ...(typeof item.developer.name === 'string' ? { name: item.developer.name.trim() } : {}),
              ...(typeof item.developer.github === 'string' ? { github: item.developer.github.trim() } : {}),
            },
          }
        : {}),
      ...(typeof item.license === 'string' ? { license: item.license.trim() } : {}),
      url: safeUrl,
      ...(typeof item.packagePath === 'string' ? { packagePath: item.packagePath.trim() } : {}),
      sha256,
      manifestPayloadSha256,
      sizeBytes,
      ...(Array.isArray(item.targets)
        ? { targets: item.targets.filter((t): t is string => typeof t === 'string') }
        : {}),
      entry: typeof item.entry === 'string' ? item.entry.trim() : '',
      blockPrefix: expectedPrefix,
      blockCount,
      requiresBodockSdk: false,
      ...(typeof item.apiVersion === 'string' ? { apiVersion: item.apiVersion.trim() } : {}),
      ...(typeof item.minCodockVersion === 'string' ? { minCodockVersion: item.minCodockVersion.trim() } : {}),
      ...(isPlainRecord(item.compatibility) ? { compatibility: item.compatibility } : {}),
      trust,
    });
  }

  if (errors.length > 0) {
    return { ok: false, violations, errors };
  }
  return {
    ok: true,
    value: { schemaVersion: 1, generatedAt, packages },
    violations,
    errors: [],
  };
}

/**
 * Validates an Extension SDK `registry.json` document and applies S4 trust policy.
 */
export function validateExtRegistryPayload(
  raw: unknown,
  options: { allowedHosts?: readonly string[]; fromOfficialRegistry?: boolean } = {},
): RegistryValidationOutput<ExtSdkRegistryDocument> {
  const errors: string[] = [];
  const violations: TrustViolation[] = [];
  const allowedHosts = options.allowedHosts ?? SDK_REGISTRY_ALLOWED_HOSTS;
  const fromOfficialRegistry = options.fromOfficialRegistry !== false;

  if (!isPlainRecord(raw)) {
    return { ok: false, violations, errors: ['E_SCHEMA_INVALID: ext registry.json must be a JSON object.'] };
  }
  if (raw.schemaVersion !== 1) {
    errors.push(`E_SCHEMA_INVALID: ext registry schemaVersion must be 1 (got ${String(raw.schemaVersion)}).`);
  }
  const generatedAt = typeof raw.generatedAt === 'string' ? raw.generatedAt.trim() : '';
  if (!generatedAt || !Number.isFinite(Date.parse(generatedAt))) {
    errors.push('E_SCHEMA_INVALID: ext registry generatedAt must be a valid ISO-8601 date string.');
  }
  if (!Array.isArray(raw.packages) || raw.packages.length === 0) {
    errors.push('E_SCHEMA_INVALID: ext registry packages must be a non-empty array.');
    return { ok: false, violations, errors };
  }
  if (raw.packages.length > SDK_REGISTRY_MAX_PACKAGES) {
    errors.push(`E_SCHEMA_INVALID: ext registry packages exceeds limit (${SDK_REGISTRY_MAX_PACKAGES}).`);
    return { ok: false, violations, errors };
  }

  const seenIds = new Set<string>();
  const seenBlocks = new Map<string, string>();
  const packages: ExtSdkPackageEntry[] = [];

  for (let i = 0; i < raw.packages.length; i += 1) {
    const item = raw.packages[i];
    if (!isPlainRecord(item)) {
      errors.push(`packages[${i}]: must be an object.`);
      continue;
    }
    const idErr = validateSdkNamespaceId(item.id);
    if (idErr) {
      errors.push(`packages[${i}]: ${idErr.message}`);
      continue;
    }
    const id = (item.id as string).trim();
    if (seenIds.has(id)) {
      errors.push(`E_DUPLICATE_PACKAGE_ID: Duplicate ext package id "${id}".`);
      continue;
    }
    seenIds.add(id);

    const version = typeof item.version === 'string' ? item.version.trim() : '';
    if (!SEMVER_RE.test(version)) {
      errors.push(`Package "${id}": version must be valid SemVer.`);
    }
    if (item.kind !== 'ext') {
      errors.push(`Package "${id}": kind must be "ext" (got ${JSON.stringify(item.kind)}).`);
    }
    if (typeof item.verified !== 'boolean') {
      errors.push(`Package "${id}": verified must be a boolean.`);
    }
    let safeUrl = '';
    try {
      safeUrl = assertSafeRegistryUrl(item.url, allowedHosts);
    } catch (err) {
      errors.push(`Package "${id}": ${(err as Error).message}`);
    }
    const sha256 = validateSha256Field(item.sha256, 'sha256', id, errors);
    const contentSha256 = validateSha256Field(item.contentSha256, 'contentSha256', id, errors);
    const sizeBytes =
      typeof item.sizeBytes === 'number' && Number.isInteger(item.sizeBytes) && item.sizeBytes > 0
        ? item.sizeBytes
        : -1;
    if (sizeBytes <= 0) {
      errors.push(`Package "${id}": sizeBytes must be a positive integer.`);
    }
    if (!isSafeRelativeEntryPath(item.entry)) {
      errors.push(`Package "${id}": entry must be a safe relative path.`);
    }

    const requiresLang: string[] = [];
    if (!Array.isArray(item.requiresLang) || item.requiresLang.length === 0) {
      errors.push(`Package "${id}": requiresLang must be a non-empty array of Lang SDK IDs.`);
    } else {
      for (const langId of item.requiresLang) {
        const langErr = validateSdkNamespaceId(langId);
        if (langErr) {
          errors.push(`Package "${id}": invalid requiresLang entry "${String(langId)}".`);
        } else {
          requiresLang.push((langId as string).trim());
        }
      }
    }

    const blocks: string[] = [];
    if (!Array.isArray(item.blocks)) {
      errors.push(`Package "${id}": blocks must be an array.`);
    } else {
      for (const rawBlk of item.blocks) {
        const blkId = typeof rawBlk === 'string' ? rawBlk.trim() : '';
        if (!blkId || !blkId.startsWith(`${id}.`) || blkId.length <= id.length + 1) {
          errors.push(
            `E_BLOCK_NAMESPACE_VIOLATION: Package "${id}" has invalid block id "${blkId}" (must start with "${id}.").`,
          );
          continue;
        }
        if (seenBlocks.has(blkId)) {
          errors.push(
            `E_BLOCK_COLLISION: Block id "${blkId}" collides with package "${seenBlocks.get(blkId)}".`,
          );
          continue;
        }
        seenBlocks.set(blkId, id);
        blocks.push(blkId);
      }
    }

    const trust = evaluatePackageTrust(
      {
        id,
        kind: 'ext',
        verified: item.verified,
        badge: item.badge,
        author: item.author,
        url: item.url,
      },
      { fromOfficialRegistry },
    );
    if (trust.violations.length > 0) {
      violations.push(...trust.violations);
    }
    if (trust.tampered) {
      for (const v of trust.violations) {
        errors.push(v.message);
      }
    }

    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id;
    packages.push({
      id,
      name,
      version,
      kind: 'ext',
      verified: trust.verified,
      badge: trust.badge,
      ...(typeof item.description === 'string' ? { description: item.description.trim() } : {}),
      ...(typeof item.author === 'string' ? { author: item.author.trim() } : {}),
      requiresLang,
      ...(Array.isArray(item.targets)
        ? { targets: item.targets.filter((t): t is string => typeof t === 'string') }
        : {}),
      entry: typeof item.entry === 'string' ? item.entry.trim() : '',
      url: safeUrl,
      sha256,
      contentSha256,
      sizeBytes,
      blocks,
      requiresBodockSdk: item.requiresBodockSdk !== false,
      trust,
    });
  }

  if (errors.length > 0) {
    return { ok: false, violations, errors };
  }
  return {
    ok: true,
    value: {
      schemaVersion: 1,
      generatedAt,
      ...(typeof raw.platform === 'string' ? { platform: raw.platform } : {}),
      ...(typeof raw.domain === 'string' ? { domain: raw.domain } : {}),
      ...(typeof raw.baseUrl === 'string' ? { baseUrl: raw.baseUrl } : {}),
      packages,
    },
    violations,
    errors: [],
  };
}

/**
 * Bundled offline fallback snapshot for `Codock-lang-sdk` (`main` after PR #1+#2+#3 merge,
 * registry.json sha256: 534787119be1b2863113b44c39ce00c84950ab0c56fb86c864ff50026dad35fe).
 */
export const BUNDLED_LANG_REGISTRY_SNAPSHOT = Object.freeze({
  schemaVersion: 1 as const,
  generatedAt: '2026-12-28T06:48:43.895Z',
  counts: { total: 5, lang: 5, verified: 5, unverified: 0 },
  packages: [
    {
      id: 'electron',
      name: 'Electron Desktop',
      version: '1.0.0',
      kind: 'lang' as const,
      verified: true,
      badge: '공식 검증됨',
      description:
        'Chromium + Node.js 기반 크로스플랫폼 데스크톱 앱(macOS·Windows·Linux)을 블록으로 빌드하는 공식 Electron 언어/런타임 SDK입니다.',
      author: 'hiJiwho',
      developer: { name: 'hiJiwho', github: 'https://github.com/hiJiwho' },
      license: 'MIT',
      url: 'https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/main/packages/electron-1.0.0.zip',
      packagePath: 'packages/electron-1.0.0.zip',
      sha256: 'cc91751aacf0150703ae9ef281b615af1a0cbb00d97dca37ad5cf27d25de5584',
      manifestPayloadSha256: 'b7585307275398498856c65c2a9bfeff1b184eb298f8d0960e8f7d2ead3f258a',
      sizeBytes: 9000,
      targets: ['desktop'],
      entry: 'blocks/index.mjs',
      blockPrefix: 'electron.',
      blockCount: 4,
      apiVersion: '1.0.0',
      minCodockVersion: '0.9.8',
      compatibility: { bdmSchemaVersion: 3, minBodockKernelVersion: '0.8.0.0' },
    },
    {
      id: 'flutter',
      name: 'Flutter',
      version: '1.0.0',
      kind: 'lang' as const,
      verified: true,
      badge: '공식 검증됨',
      description:
        '단일 Dart 위젯 블록 코드베이스로 데스크톱·모바일·웹 멀티플랫폼 앱을 빌드하는 공식 Flutter 언어/런타임 SDK입니다.',
      author: 'hiJiwho',
      developer: { name: 'hiJiwho', github: 'https://github.com/hiJiwho' },
      license: 'MIT',
      url: 'https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/main/packages/flutter-1.0.0.zip',
      packagePath: 'packages/flutter-1.0.0.zip',
      sha256: '2abfb8c83a411be07b7b83f7dc74164491977657248643b6c3c581166efe2039',
      manifestPayloadSha256: '750973f6181de178d05dd918447edb7deaffa3b0fb97fa742c0cd3bed8612d89',
      sizeBytes: 9070,
      targets: ['desktop', 'mobile', 'web'],
      entry: 'blocks/index.mjs',
      blockPrefix: 'flutter.',
      blockCount: 4,
      apiVersion: '1.0.0',
      minCodockVersion: '0.9.8',
      compatibility: { bdmSchemaVersion: 3, minBodockKernelVersion: '0.8.0.0' },
    },
    {
      id: 'html-ts',
      name: 'HTML + TypeScript',
      version: '1.0.0',
      kind: 'lang' as const,
      verified: true,
      badge: '공식 검증됨',
      description:
        '웹 표준 HTML5와 엄격한 TypeScript(ES2022)로 정적 웹 앱 및 BDM 웹 위젯을 생성하는 공식 언어 SDK입니다.',
      author: 'hiJiwho',
      developer: { name: 'hiJiwho', github: 'https://github.com/hiJiwho' },
      license: 'MIT',
      url: 'https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/main/packages/html-ts-1.0.0.zip',
      packagePath: 'packages/html-ts-1.0.0.zip',
      sha256: '923af612def56d6277de074b968b41256585696451d06168adc2d6d4c4ff914f',
      manifestPayloadSha256: '125b6d8fa1b6519c929161cac99e2b64e327207c48aef0a822d53783640fde4c',
      sizeBytes: 9520,
      targets: ['web'],
      entry: 'blocks/index.mjs',
      blockPrefix: 'html-ts.',
      blockCount: 5,
      apiVersion: '1.0.0',
      minCodockVersion: '0.9.8',
      compatibility: { bdmSchemaVersion: 3, minBodockKernelVersion: '0.8.0.0' },
    },
    {
      id: 'java',
      name: 'Java',
      version: '1.0.0',
      kind: 'lang' as const,
      verified: true,
      badge: '공식 검증됨',
      description:
        '표준 Java(JVM 17+) 바이트코드 컴파일 및 실행 가능한 JAR 애플리케이션을 블록으로 생성하는 공식 Java 언어 SDK입니다.',
      author: 'hiJiwho',
      developer: { name: 'hiJiwho', github: 'https://github.com/hiJiwho' },
      license: 'MIT',
      url: 'https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/main/packages/java-1.0.0.zip',
      packagePath: 'packages/java-1.0.0.zip',
      sha256: 'fe5b433adfa8458d8d9d57aaeacfa5c29d3fca403d2298524206e26b3637028a',
      manifestPayloadSha256: 'bd23aeef5e71ab28a477a1f939f874522a8ecb54aabaaa20c2a305d54aba2040',
      sizeBytes: 6706,
      targets: ['jvm'],
      entry: 'blocks/index.mjs',
      blockPrefix: 'java.',
      blockCount: 4,
      apiVersion: '1.0.0',
      minCodockVersion: '0.9.8',
      compatibility: { bdmSchemaVersion: 3, minBodockKernelVersion: '0.8.0.0' },
    },
    {
      id: 'python-cef',
      name: 'Python + CEF',
      version: '1.0.0',
      kind: 'lang' as const,
      verified: true,
      badge: '공식 검증됨',
      description:
        'Python 백엔드 로직과 Chromium Embedded Framework(CEF) 네이티브 데스크톱 웹뷰 UI를 결합하는 공식 Python-CEF 언어/런타임 SDK입니다.',
      author: 'hiJiwho',
      developer: { name: 'hiJiwho', github: 'https://github.com/hiJiwho' },
      license: 'MIT',
      url: 'https://raw.githubusercontent.com/hiJiwho/Codock-lang-sdk/main/packages/python-cef-1.0.0.zip',
      packagePath: 'packages/python-cef-1.0.0.zip',
      sha256: '139e1c92a1b140f9524844527ed841a52d63b0e221f092b6842eff8e0afebc09',
      manifestPayloadSha256: '2505fa735b9dd4970bd66fc0eba5b5e1560cb6e8ca3330fa808dc8f6b09f7f0a',
      sizeBytes: 9165,
      targets: ['desktop'],
      entry: 'blocks/index.mjs',
      blockPrefix: 'python-cef.',
      blockCount: 3,
      apiVersion: '1.0.0',
      minCodockVersion: '0.9.8',
      compatibility: { bdmSchemaVersion: 3, minBodockKernelVersion: '0.8.0.0' },
    },
  ],
});

/**
 * Bundled offline fallback snapshot for `Codock-ext-sdk` (commit 2222b5db57).
 */
export const BUNDLED_EXT_REGISTRY_SNAPSHOT = Object.freeze({
  schemaVersion: 1 as const,
  platform: 'Codock Extension SDK Registry',
  domain: 'adds.sdks.codock.753210.xyz',
  baseUrl: 'https://adds.sdks.codock.753210.xyz',
  generatedAt: '2026-12-28T05:08:00.374Z',
  packages: [
    {
      id: 'flutter-bdm',
      name: 'Bo-dock Flutter BDM Extension SDK',
      description:
        'Bo-dock Store Tier-2 (.flutter.BDM / dart_eval-0.7 module.evc) 내보내기 및 PR 번들 생성 공식 Extension/Build SDK',
      version: '1.0.0',
      kind: 'ext' as const,
      requiresLang: ['flutter'],
      targets: ['flutter.BDM'],
      entry: 'build/exporter.mjs',
      url: 'https://adds.sdks.codock.753210.xyz/dist/flutter-bdm-1.0.0.zip',
      sha256: 'ad15ec5ab92c1f6f8d99668b6cc8667d77e6c23ddb148cd09644517f74ff449e',
      contentSha256: '239433d65abf075b8089a213ec49627a8fb59105e82a72e9b8e017491298acf6',
      sizeBytes: 25566,
      blocks: [
        'flutter-bdm.timer',
        'flutter-bdm.clipboard-copy',
        'flutter-bdm.toast-banner',
        'flutter-bdm.widget-card',
      ],
      verified: true,
      badge: null,
    },
    {
      id: 'web-bdm',
      name: 'Bo-dock Web BDM Extension SDK',
      description:
        'Bo-dock Store Tier-3 (.web.BDM) 내보내기 및 PR 번들 생성 공식 Extension/Build SDK (BodockSDK v2.0.0 내장)',
      version: '1.0.0',
      kind: 'ext' as const,
      requiresLang: ['html-ts'],
      targets: ['web.BDM'],
      entry: 'build/exporter.mjs',
      url: 'https://adds.sdks.codock.753210.xyz/dist/web-bdm-1.0.0.zip',
      sha256: 'fea8720a2cc1826e493f0b99b12cde207bb95f38b5f8f10b32cde0c8f2d1a929',
      contentSha256: '055c2c249b59e5fa3a408311fc2d66f87ab1f9e94c700da55a548d36a30d6b3b',
      sizeBytes: 33955,
      blocks: [
        'web-bdm.meal-alarm',
        'web-bdm.class-notice',
        'web-bdm.pomodoro-widget',
        'web-bdm.theme-sync',
      ],
      verified: true,
      badge: null,
    },
  ],
});

/**
 * Unified remote registry client with TTL cache, single-flight dedup,
 * timeout, and multi-tier offline fallback. Never throws.
 */
export class SdkRegistryClient {
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly clock: () => number;
  private readonly storage: RegistryStorageAdapter | null;
  private readonly storageKeyPrefix: string;
  private readonly ttlMs: number;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly allowedHosts: readonly string[];
  private readonly langSource: RegistrySourceConfig;
  private readonly extSource: RegistrySourceConfig;
  private readonly offlineLangSnapshot: unknown | null;
  private readonly offlineExtSnapshot: unknown | null;

  private readonly memCache = new Map<SdkPackageKind, CacheEnvelope<unknown>>();
  private readonly inflight = new Map<SdkPackageKind, Promise<RegistryLoadResult<unknown>>>();

  constructor(options: SdkRegistryClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    this.clock = options.clock ?? (() => Date.now());
    this.storage = options.storage ?? null;
    this.storageKeyPrefix = options.storageKeyPrefix ?? 'codock.sdk.registry.v1.';
    this.ttlMs = typeof options.ttlMs === 'number' && options.ttlMs >= 0 ? options.ttlMs : SDK_REGISTRY_DEFAULT_TTL_MS;
    this.timeoutMs =
      typeof options.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : SDK_REGISTRY_DEFAULT_TIMEOUT_MS;
    this.maxBytes =
      typeof options.maxBytes === 'number' && options.maxBytes > 0 ? options.maxBytes : SDK_REGISTRY_MAX_BYTES;
    this.allowedHosts = options.allowedHosts ?? SDK_REGISTRY_ALLOWED_HOSTS;
    this.langSource = options.langSource ?? {
      primaryUrl: LANG_SDK_REGISTRY_PRIMARY_URL,
      fallbackUrl: LANG_SDK_REGISTRY_FALLBACK_URL,
    };
    this.extSource = options.extSource ?? {
      primaryUrl: EXT_SDK_REGISTRY_PRIMARY_URL,
      fallbackUrl: EXT_SDK_REGISTRY_FALLBACK_URL,
    };
    this.offlineLangSnapshot =
      options.offlineLangSnapshot === undefined ? BUNDLED_LANG_REGISTRY_SNAPSHOT : options.offlineLangSnapshot;
    this.offlineExtSnapshot =
      options.offlineExtSnapshot === undefined ? BUNDLED_EXT_REGISTRY_SNAPSHOT : options.offlineExtSnapshot;
  }

  clearCache(kind?: SdkPackageKind): void {
    const targets: SdkPackageKind[] = kind ? [kind] : ['lang', 'ext'];
    for (const k of targets) {
      this.memCache.delete(k);
      if (this.storage?.removeItem) {
        try {
          this.storage.removeItem(`${this.storageKeyPrefix}${k}`);
        } catch {
          // ignore storage errors
        }
      }
    }
  }

  async loadLangRegistry(options: { forceRefresh?: boolean } = {}): Promise<RegistryLoadResult<LangSdkRegistryDocument>> {
    return this.loadByKind<LangSdkRegistryDocument>(
      'lang',
      this.langSource,
      (raw) => validateLangRegistryPayload(raw, { allowedHosts: this.allowedHosts, fromOfficialRegistry: true }),
      this.offlineLangSnapshot,
      options.forceRefresh === true,
    );
  }

  async loadExtRegistry(options: { forceRefresh?: boolean } = {}): Promise<RegistryLoadResult<ExtSdkRegistryDocument>> {
    return this.loadByKind<ExtSdkRegistryDocument>(
      'ext',
      this.extSource,
      (raw) => validateExtRegistryPayload(raw, { allowedHosts: this.allowedHosts, fromOfficialRegistry: true }),
      this.offlineExtSnapshot,
      options.forceRefresh === true,
    );
  }

  async loadAllRegistries(
    options: { forceRefresh?: boolean; langBlocksById?: ReadonlyMap<string, readonly string[]> } = {},
  ): Promise<CombinedRegistriesLoadResult> {
    const [lang, ext] = await Promise.all([
      this.loadLangRegistry({ forceRefresh: options.forceRefresh }),
      this.loadExtRegistry({ forceRefresh: options.forceRefresh }),
    ]);

    const descriptors: NamespacePackageDescriptor[] = [];
    if (lang.registry) {
      for (const pkg of lang.registry.packages) {
        descriptors.push({
          id: pkg.id,
          kind: 'lang',
          blockPrefix: pkg.blockPrefix,
          blocks: options.langBlocksById?.get(pkg.id) ?? [],
          sourceRepo: 'Codock-lang-sdk',
        });
      }
    }
    if (ext.registry) {
      for (const pkg of ext.registry.packages) {
        descriptors.push({
          id: pkg.id,
          kind: 'ext',
          blockPrefix: `${pkg.id}.`,
          blocks: pkg.blocks,
          sourceRepo: 'Codock-ext-sdk',
        });
      }
    }

    const namespaceAudit = auditGlobalSdkNamespaces(descriptors);
    const violations = [...lang.violations, ...ext.violations];
    const errors = [
      ...lang.errors,
      ...ext.errors,
      ...namespaceAudit.errors.map((e) => e.message),
    ];

    return {
      lang,
      ext,
      namespaceAudit,
      violations,
      errors,
    };
  }

  private readCacheEnvelope<T>(
    kind: SdkPackageKind,
    validator: (raw: unknown) => RegistryValidationOutput<T>,
  ): CacheEnvelope<T> | null {
    const inMem = this.memCache.get(kind) as CacheEnvelope<T> | undefined;
    if (inMem) return inMem;
    if (!this.storage) return null;
    try {
      const rawStr = this.storage.getItem(`${this.storageKeyPrefix}${kind}`);
      if (!rawStr) return null;
      const parsed = parseSafeRegistryJson(rawStr);
      if (!isPlainRecord(parsed)) return null;
      if (typeof parsed.fetchedAt !== 'number' || !Number.isFinite(parsed.fetchedAt)) return null;
      if (typeof parsed.sourceUrl !== 'string') return null;
      const validated = validator(parsed.registry);
      if (!validated.ok || !validated.value) return null;
      const env: CacheEnvelope<T> = {
        fetchedAt: parsed.fetchedAt,
        sourceUrl: parsed.sourceUrl,
        registry: validated.value,
        violations: validated.violations,
      };
      this.memCache.set(kind, env);
      return env;
    } catch {
      return null;
    }
  }

  private writeCacheEnvelope<T>(kind: SdkPackageKind, env: CacheEnvelope<T>): void {
    this.memCache.set(kind, env);
    if (!this.storage) return;
    try {
      this.storage.setItem(
        `${this.storageKeyPrefix}${kind}`,
        JSON.stringify({
          fetchedAt: env.fetchedAt,
          sourceUrl: env.sourceUrl,
          registry: env.registry,
        }),
      );
    } catch {
      // Ignore storage quota/serialization errors; in-memory cache still holds LKG.
    }
  }

  private async fetchAndValidateUrl<T>(
    rawUrl: string,
    validator: (raw: unknown) => RegistryValidationOutput<T>,
  ): Promise<{ sourceUrl: string; value: T; violations: TrustViolation[] }> {
    const safeUrl = assertSafeRegistryUrl(rawUrl, this.allowedHosts);
    if (!this.fetchImpl) {
      throw new Error('E_FETCH_UNAVAILABLE: fetch implementation is not available in this runtime.');
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    try {
      const response = await this.fetchImpl(safeUrl, {
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`E_HTTP_STATUS: Registry request returned HTTP ${response.status} for ${safeUrl}.`);
      }

      const text = await readResponseTextWithLimit(response, this.maxBytes);
      const parsed = parseSafeRegistryJson(text);
      const validated = validator(parsed);
      if (!validated.ok || !validated.value) {
        throw new Error(`E_SCHEMA_INVALID: ${validated.errors.join(' | ')}`);
      }
      return { sourceUrl: safeUrl, value: validated.value, violations: validated.violations };
    } catch (err) {
      if (timedOut || (err instanceof Error && err.name === 'AbortError')) {
        throw new Error(`E_TIMEOUT: Registry fetch timed out after ${this.timeoutMs}ms (${safeUrl}).`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private async loadByKind<T>(
    kind: SdkPackageKind,
    source: RegistrySourceConfig,
    validator: (raw: unknown) => RegistryValidationOutput<T>,
    offlineSnapshot: unknown | null,
    forceRefresh: boolean,
  ): Promise<RegistryLoadResult<T>> {
    const now = this.clock();
    const cached = this.readCacheEnvelope(kind, validator);

    // 1. Fresh TTL cache hit
    if (!forceRefresh && cached && now - cached.fetchedAt < this.ttlMs) {
      return {
        kind,
        status: 'cache',
        stale: false,
        sourceUrl: cached.sourceUrl,
        fetchedAt: cached.fetchedAt,
        registry: cached.registry,
        violations: [...cached.violations],
        errors: [],
      };
    }

    // 2. Single-flight deduplication
    const existingInflight = this.inflight.get(kind);
    if (existingInflight) {
      return existingInflight as Promise<RegistryLoadResult<T>>;
    }

    const task = (async (): Promise<RegistryLoadResult<T>> => {
      const errors: string[] = [];
      const urls = [source.primaryUrl];
      if (source.fallbackUrl && source.fallbackUrl !== source.primaryUrl) {
        urls.push(source.fallbackUrl);
      }

      for (const candidateUrl of urls) {
        try {
          const fetched = await this.fetchAndValidateUrl(candidateUrl, validator);
          const fetchedAt = this.clock();
          const env: CacheEnvelope<T> = {
            fetchedAt,
            sourceUrl: fetched.sourceUrl,
            registry: fetched.value,
            violations: fetched.violations,
          };
          this.writeCacheEnvelope(kind, env);
          return {
            kind,
            status: 'fresh',
            stale: false,
            sourceUrl: fetched.sourceUrl,
            fetchedAt,
            registry: fetched.value,
            violations: [...fetched.violations],
            errors,
          };
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      // 3. Fallback tier 1: last-known-good stale cache
      if (cached) {
        return {
          kind,
          status: 'stale-cache',
          stale: true,
          sourceUrl: cached.sourceUrl,
          fetchedAt: cached.fetchedAt,
          registry: cached.registry,
          violations: [...cached.violations],
          errors,
        };
      }

      // 4. Fallback tier 2: bundled offline snapshot
      if (offlineSnapshot !== null && offlineSnapshot !== undefined) {
        const snapValidated = validator(offlineSnapshot);
        if (snapValidated.ok && snapValidated.value) {
          return {
            kind,
            status: 'offline-fallback',
            stale: true,
            sourceUrl: null,
            fetchedAt: null,
            registry: snapValidated.value,
            violations: [...snapValidated.violations],
            errors,
          };
        }
        errors.push(`E_OFFLINE_SNAPSHOT_INVALID: ${snapValidated.errors.join(' | ')}`);
      }

      // 5. All tiers failed (never throws)
      return {
        kind,
        status: 'error',
        stale: true,
        sourceUrl: null,
        fetchedAt: null,
        registry: null,
        violations: [],
        errors,
      };
    })();

    this.inflight.set(kind, task as Promise<RegistryLoadResult<unknown>>);
    try {
      return await task;
    } finally {
      this.inflight.delete(kind);
    }
  }
}

export function createSdkRegistryClient(options: SdkRegistryClientOptions = {}): SdkRegistryClient {
  return new SdkRegistryClient(options);
}
