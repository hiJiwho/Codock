/**
 * Codock SDK `<sdk-id>.*` Block Prefix Namespace Auto-Registration & Collision Guard (S3).
 *
 * Supports both:
 *  - Language SDKs (`kind: 'lang'`): block types from `blocks/blocks.json` (`blocks[].type`)
 *  - Extension SDKs (`kind: 'ext'`): block IDs from `registry.json` (`blocks[]`) and `sdk.manifest.json` (`blocks[]`)
 *
 * Fail-closed guarantees:
 *  - Rejects invalid SDK IDs, reserved prefixes (`sys-`, `mod-`), and prototype pollution keys
 *    (`__proto__`, `constructor`, `prototype`).
 *  - Rejects `blockPrefix !== `${id}.`` with `E_BLOCK_PREFIX_MISMATCH`.
 *  - Rejects any block ID that does not start with `${id}.` or has an invalid suffix with
 *    `E_BLOCK_NAMESPACE_VIOLATION`.
 *  - Rejects duplicate package IDs across/within registries with `E_DUPLICATE_PACKAGE_ID`.
 *  - Rejects duplicate block IDs within an SDK or across different SDKs/repos with `E_BLOCK_COLLISION`.
 *  - Registration is atomic per package: if any block in a package fails validation or collides,
 *    zero entries from that package are committed.
 *
 * Pure module (zero Node/DOM imports) — safe for both Web (Vite) and Electron (CJS).
 */

import { getSdkPlatformBoundaryInfo, type SdkPackageKind } from './sdk-trust-policy';

export const SDK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const RESERVED_SDK_ID_PREFIXES: readonly string[] = Object.freeze(['sys-', 'mod-']);
export const FORBIDDEN_PROTO_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);
const RESERVED_SDK_IDS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'tostring',
  'valueof',
  'hasownproperty',
]);
/**
 * Block suffix after `<sdk-id>.`:
 * - lang-sdk uses snake_case (e.g. `electron.on_window_ready`)
 * - ext-sdk uses kebab-case (e.g. `web-bdm.meal-alarm`)
 * Both lowercase ASCII alphanumeric + `_` / `-` are allowed (1..64 chars).
 */
export const BLOCK_SUFFIX_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type NamespaceErrorCode =
  | 'E_PROTO_POLLUTION'
  | 'E_RESERVED_SDK_ID'
  | 'E_INVALID_SDK_ID'
  | 'E_BLOCK_PREFIX_MISMATCH'
  | 'E_BLOCK_NAMESPACE_VIOLATION'
  | 'E_DUPLICATE_PACKAGE_ID'
  | 'E_BLOCK_COLLISION'
  | 'E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP';

export interface NamespaceError {
  code: NamespaceErrorCode;
  message: string;
  sdkId?: string;
  blockId?: string;
  existingSdkId?: string;
}

export interface NamespacePackageDescriptor {
  id: string;
  kind: SdkPackageKind;
  /** Optional explicit prefix from registry (e.g. lang-sdk `blockPrefix`); if provided, MUST equal `${id}.`. */
  blockPrefix?: string;
  /** Block IDs (`string`), lang-style `{ type: string }`, or ext-style `{ id: string }`. */
  blocks: ReadonlyArray<string | { type?: unknown; id?: unknown }>;
  /** Optional source repository label for diagnostics (e.g. `'lang-sdk'` | `'ext-sdk'`). */
  sourceRepo?: string;
  /** S11: lang packages must NOT require BodockSDK (`false` enforced). */
  requiresBodockSdk?: boolean;
}

export interface RegisteredSdkNamespace {
  id: string;
  kind: SdkPackageKind;
  blockPrefix: string;
  blocks: readonly string[];
  requiresBodockSdk: boolean;
  boundaryLabel: string;
  sourceRepo?: string;
}

export interface NamespaceRegistrationResult {
  ok: boolean;
  registered?: RegisteredSdkNamespace;
  errors: NamespaceError[];
}

export interface GlobalNamespaceAuditResult {
  ok: boolean;
  packages: RegisteredSdkNamespace[];
  totalBlocks: number;
  errors: NamespaceError[];
}

export function isForbiddenProtoKey(key: string): boolean {
  return FORBIDDEN_PROTO_KEYS.has(key);
}

/**
 * Validates an SDK ID against format, reserved prefixes (`sys-`, `mod-`), and prototype keys.
 */
export function validateSdkNamespaceId(rawId: unknown): NamespaceError | null {
  if (typeof rawId !== 'string') {
    return {
      code: 'E_INVALID_SDK_ID',
      message: 'E_INVALID_SDK_ID: SDK id must be a non-empty string.',
    };
  }
  const id = rawId.trim();
  if (isForbiddenProtoKey(id)) {
    return {
      code: 'E_PROTO_POLLUTION',
      sdkId: id,
      message: `E_PROTO_POLLUTION: SDK id "${id}" is a forbidden prototype key.`,
    };
  }
  if (RESERVED_SDK_ID_PREFIXES.some((prefix) => id.startsWith(prefix)) || RESERVED_SDK_IDS.has(id.toLowerCase())) {
    return {
      code: 'E_RESERVED_SDK_ID',
      sdkId: id,
      message: `E_RESERVED_SDK_ID: SDK id "${id}" uses a reserved prefix or name.`,
    };
  }
  if (!SDK_ID_PATTERN.test(id)) {
    return {
      code: 'E_INVALID_SDK_ID',
      sdkId: id,
      message: `E_INVALID_SDK_ID: SDK id "${id}" must be 2–64 chars lowercase kebab-case.`,
    };
  }
  return null;
}

/**
 * Extracts normalized block IDs from a `blocks/blocks.json` object (`blocks[].type`)
 * or an ext-sdk manifest/registry `blocks[]` array (`string` or `{ id: string }`).
 */
export function extractBlockIdsFromRaw(rawBlocks: unknown): { blockIds: string[]; errors: NamespaceError[] } {
  const blockIds: string[] = [];
  const errors: NamespaceError[] = [];
  const list = Array.isArray(rawBlocks)
    ? rawBlocks
    : rawBlocks && typeof rawBlocks === 'object' && Array.isArray((rawBlocks as { blocks?: unknown }).blocks)
      ? ((rawBlocks as { blocks: unknown[] }).blocks)
      : null;

  if (!list) {
    errors.push({
      code: 'E_BLOCK_NAMESPACE_VIOLATION',
      message: 'E_BLOCK_NAMESPACE_VIOLATION: blocks must be an array (or an object containing blocks[]).',
    });
    return { blockIds, errors };
  }

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    let rawId: unknown;
    if (typeof item === 'string') {
      rawId = item;
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      rawId = typeof rec.type === 'string' ? rec.type : rec.id;
    }
    if (typeof rawId !== 'string' || !rawId.trim()) {
      errors.push({
        code: 'E_BLOCK_NAMESPACE_VIOLATION',
        message: `E_BLOCK_NAMESPACE_VIOLATION: blocks[${i}] is missing a valid string block id/type.`,
      });
      continue;
    }
    blockIds.push(rawId.trim());
  }

  return { blockIds, errors };
}

/**
 * Validates a single block ID against its owning `<sdk-id>.` prefix and prototype-key rules.
 */
export function validateNamespacedBlockId(sdkId: string, blockId: string): NamespaceError | null {
  if (isForbiddenProtoKey(blockId)) {
    return {
      code: 'E_PROTO_POLLUTION',
      sdkId,
      blockId,
      message: `E_PROTO_POLLUTION: Block id "${blockId}" is a forbidden prototype key.`,
    };
  }
  const expectedPrefix = `${sdkId}.`;
  if (!blockId.startsWith(expectedPrefix) || blockId.length <= expectedPrefix.length) {
    return {
      code: 'E_BLOCK_NAMESPACE_VIOLATION',
      sdkId,
      blockId,
      message: `E_BLOCK_NAMESPACE_VIOLATION: Block id "${blockId}" in SDK "${sdkId}" must start with "${expectedPrefix}".`,
    };
  }
  const suffix = blockId.slice(expectedPrefix.length);
  if (isForbiddenProtoKey(suffix)) {
    return {
      code: 'E_PROTO_POLLUTION',
      sdkId,
      blockId,
      message: `E_PROTO_POLLUTION: Block id "${blockId}" uses forbidden prototype suffix "${suffix}".`,
    };
  }
  if (!BLOCK_SUFFIX_PATTERN.test(suffix)) {
    return {
      code: 'E_BLOCK_NAMESPACE_VIOLATION',
      sdkId,
      blockId,
      message: `E_BLOCK_NAMESPACE_VIOLATION: Block id "${blockId}" has invalid suffix "${suffix}".`,
    };
  }
  return null;
}

/**
 * Global `<sdk-id>.*` block namespace registry with atomic package registration
 * and cross-SDK / cross-repository collision rejection.
 */
export class SdkBlockNamespaceRegistry {
  private readonly packages = new Map<string, RegisteredSdkNamespace>();
  private readonly blockOwners = new Map<string, string>();

  /**
   * Validates and atomically registers all blocks belonging to a package.
   * If any error occurs, nothing is mutated.
   */
  registerPackage(descriptor: NamespacePackageDescriptor): NamespaceRegistrationResult {
    const errors: NamespaceError[] = [];
    const idError = validateSdkNamespaceId(descriptor?.id);
    if (idError) {
      return { ok: false, errors: [idError] };
    }

    const sdkId = descriptor.id.trim();
    const expectedPrefix = `${sdkId}.`;
    const boundary = getSdkPlatformBoundaryInfo(descriptor.kind);

    if (descriptor.kind === 'lang' && descriptor.requiresBodockSdk === true) {
      errors.push({
        code: 'E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP',
        sdkId,
        message: `E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP: Standalone lang SDK "${sdkId}" cannot set requiresBodockSdk=true.`,
      });
    }

    if (descriptor.blockPrefix !== undefined && descriptor.blockPrefix !== expectedPrefix) {
      errors.push({
        code: 'E_BLOCK_PREFIX_MISMATCH',
        sdkId,
        message: `E_BLOCK_PREFIX_MISMATCH: SDK "${sdkId}" declared blockPrefix "${String(descriptor.blockPrefix)}" (expected "${expectedPrefix}").`,
      });
    }

    if (this.packages.has(sdkId)) {
      const existing = this.packages.get(sdkId)!;
      errors.push({
        code: 'E_DUPLICATE_PACKAGE_ID',
        sdkId,
        existingSdkId: existing.id,
        message: `E_DUPLICATE_PACKAGE_ID: Package id "${sdkId}" is already registered (${existing.kind}${existing.sourceRepo ? `/${existing.sourceRepo}` : ''}).`,
      });
    }

    const extracted = extractBlockIdsFromRaw(descriptor.blocks);
    errors.push(...extracted.errors);

    const localSeen = new Set<string>();
    const validBlocks: string[] = [];

    for (const blockId of extracted.blockIds) {
      const blkErr = validateNamespacedBlockId(sdkId, blockId);
      if (blkErr) {
        errors.push(blkErr);
        continue;
      }
      if (localSeen.has(blockId)) {
        errors.push({
          code: 'E_BLOCK_COLLISION',
          sdkId,
          blockId,
          existingSdkId: sdkId,
          message: `E_BLOCK_COLLISION: Duplicate block id "${blockId}" inside SDK "${sdkId}".`,
        });
        continue;
      }
      if (this.blockOwners.has(blockId)) {
        const owner = this.blockOwners.get(blockId)!;
        errors.push({
          code: 'E_BLOCK_COLLISION',
          sdkId,
          blockId,
          existingSdkId: owner,
          message: `E_BLOCK_COLLISION: Block id "${blockId}" in SDK "${sdkId}" collides with existing SDK "${owner}".`,
        });
        continue;
      }
      localSeen.add(blockId);
      validBlocks.push(blockId);
    }

    if (errors.length > 0) {
      return { ok: false, errors };
    }

    const registered: RegisteredSdkNamespace = {
      id: sdkId,
      kind: descriptor.kind,
      blockPrefix: expectedPrefix,
      blocks: Object.freeze(validBlocks),
      requiresBodockSdk: boundary.requiresBodockSdk,
      boundaryLabel: boundary.label,
      ...(descriptor.sourceRepo ? { sourceRepo: descriptor.sourceRepo } : {}),
    };

    this.packages.set(sdkId, registered);
    for (const blockId of validBlocks) {
      this.blockOwners.set(blockId, sdkId);
    }

    return { ok: true, registered, errors: [] };
  }

  getBlockOwner(blockId: string): string | null {
    return this.blockOwners.get(blockId) ?? null;
  }

  hasBlock(blockId: string): boolean {
    return this.blockOwners.has(blockId);
  }

  hasPackage(sdkId: string): boolean {
    return this.packages.has(sdkId);
  }

  getPackage(sdkId: string): RegisteredSdkNamespace | null {
    return this.packages.get(sdkId) ?? null;
  }

  listPackages(): RegisteredSdkNamespace[] {
    return Array.from(this.packages.values());
  }

  listAllBlocks(): string[] {
    return Array.from(this.blockOwners.keys());
  }

  get size(): number {
    return this.blockOwners.size;
  }
}

/**
 * Audits a combined list of packages from both `lang` and `ext` registries
 * in a fresh global namespace registry, returning all collisions and violations.
 */
export function auditGlobalSdkNamespaces(
  descriptors: readonly NamespacePackageDescriptor[],
): GlobalNamespaceAuditResult {
  const registry = new SdkBlockNamespaceRegistry();
  const errors: NamespaceError[] = [];

  for (const desc of descriptors) {
    const res = registry.registerPackage(desc);
    if (!res.ok) {
      errors.push(...res.errors);
    }
  }

  return {
    ok: errors.length === 0,
    packages: registry.listPackages(),
    totalBlocks: registry.size,
    errors,
  };
}
