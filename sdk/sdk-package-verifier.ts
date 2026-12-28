/**
 * Codock SDK Package ZIP Verifier (S2).
 *
 * Performs fail-closed structural & cryptographic verification on downloaded SDK ZIP archives:
 *  - Exact `sizeBytes` match & ZIP SHA-256 == `entry.sha256` (all-zero placeholders rejected)
 *  - Double SHA-256 verification:
 *    - `lang`: SHA-256 of `'codock-lang-sdk-payload-v1\n'` + UTF-8 byte-sorted
 *      `'<posix-path>\0<file sha256>\0<byte-length>\n'` (excluding `sdk.manifest.json`)
 *    - `ext`: SHA-256 of lexicographically sorted
 *      `'<posix-path>:<file sha256>:<byte-length>\n'` (excluding `sdk.manifest.json`)
 *  - Cross-verification with `sdk.manifest.json` inside the ZIP:
 *    - `manifest.sha256` matches computed payload/content hash and registry entry hash
 *    - `manifest.files[]` matches actual payload entries 1-to-1 (missing or extra rejected)
 *    - `manifest` must NOT self-declare `verified`/`official`/`badge` (`E_VERIFIED_SPOOFING`)
 *    - All block IDs match `<sdk-id>.*` (`blocks/blocks.json` for `lang`, `manifest.blocks` & `blocks/*.json` for `ext`)
 *  - Structural ZIP defenses (fail-closed):
 *    - Rejects Unix symlinks (`(externalAttrs >>> 16) & 0o170000 === 0o120000` / `0xA000` `S_IFLNK`)
 *    - Rejects path traversal (`..`, `.`, leading `/`, drive letters, `\`, `//`, control/BiDi chars, duplicates)
 *    - Rejects ZIP bombs (entry count, per-entry/total uncompressed size, compression ratio)
 *    - Rejects ZIP64, multi-disk archives, encrypted entries, unsupported methods, and CRC-32 mismatches
 *
 * Pure module (zero `node:*` imports): uses `globalThis.crypto.subtle` and `DecompressionStream('deflate-raw')`
 * (or an injected `inflateRaw` function). Safe for both Web (Vite) and Electron (CJS).
 */

import {
  extractBlockIdsFromRaw,
  validateNamespacedBlockId,
  validateSdkNamespaceId,
} from './sdk-block-namespace';
import { parseSafeRegistryJson } from './sdk-registry-client';
import { assertNoManifestTrustSelfDeclaration, getSdkPlatformBoundaryInfo, type SdkPackageKind } from './sdk-trust-policy';

const SHA256_RE = /^[0-9a-f]{64}$/;
const ALL_ZERO_SHA256_RE = /^0{64}$/;
const CONTROL_OR_BIDI_RE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;

const SIG_EOCD = 0x06054b50;
const SIG_CDH = 0x02014b50;
const SIG_LFH = 0x04034b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;

const UNIX_IFMT_MASK = 0o170000;
const UNIX_IFLNK = 0o120000; // 0xA000
const UNIX_IFREG = 0o100000;
const UNIX_IFDIR = 0o040000;

export const DEFAULT_ZIP_LIMITS: Readonly<Required<ZipSecurityLimits>> = Object.freeze({
  maxEntries: 256,
  maxEntryBytes: 2 * 1024 * 1024, // 2 MiB
  maxTotalBytes: 10 * 1024 * 1024, // 10 MiB
  maxCompressionRatio: 100,
  maxPathLength: 256,
});

export interface ZipSecurityLimits {
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  maxCompressionRatio?: number;
  maxPathLength?: number;
}

export type InflateRawFn = (compressed: Uint8Array, maxOutputBytes: number) => Promise<Uint8Array> | Uint8Array;

export interface ZipExtractOptions {
  limits?: ZipSecurityLimits;
  inflateRaw?: InflateRawFn;
}

export interface VerifyPackageTarget {
  id: string;
  version: string;
  kind: SdkPackageKind;
  sha256: string;
  sizeBytes: number;
  manifestPayloadSha256?: string;
  contentSha256?: string;
  blockCount?: number;
  blocks?: readonly string[];
  entry?: string;
}

export interface VerifyPackageOptions {
  limits?: ZipSecurityLimits;
  inflateRaw?: InflateRawFn;
  /**
   * Default `false` (strict fail-closed S4 rule: rejects `verified`/`official`/`badge`
   * in `sdk.manifest.json` with `E_VERIFIED_SPOOFING`, even for 1st-party SDKs).
   * Only set `true` if explicitly verifying legacy v1 `Codock-lang-sdk` archives.
   */
  allowLegacyLangManifestVerifiedField?: boolean;
}

export interface PlatformBoundaryViolation {
  code: 'E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP';
  file: string;
  match: string;
  message: string;
}

export interface PlatformBoundaryCheckResult {
  ok: boolean;
  kind: SdkPackageKind;
  requiresBodockSdk: boolean;
  boundaryLabel: string;
  violations: PlatformBoundaryViolation[];
}

export interface PackageVerificationResult {
  ok: boolean;
  zipSha256: string;
  payloadSha256: string | null;
  manifest: Record<string, unknown> | null;
  blockIds: string[];
  requiresBodockSdk: boolean;
  boundaryLabel: string;
  files: ReadonlyMap<string, Uint8Array>;
  errors: string[];
}

/* ───────────────────────────── CRC-32 (IEEE 802.3) ───────────────────────────── */

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/* ───────────────────────────── SHA-256 (Web Crypto) ───────────────────────────── */

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('E_CRYPTO_UNAVAILABLE: globalThis.crypto.subtle is required for SHA-256 verification.');
  }
  const digest = await subtle.digest('SHA-256', toOwnedArrayBuffer(data));
  const out = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < out.length; i += 1) {
    hex += out[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function compareUtf8Bytes(a: string, b: string): number {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.min(ba.length, bb.length);
  for (let i = 0; i < len; i += 1) {
    if (ba[i] !== bb[i]) return ba[i] - bb[i];
  }
  return ba.length - bb.length;
}

/**
 * Computes the `Codock-lang-sdk` deterministic payload SHA-256:
 * `'codock-lang-sdk-payload-v1\n'` + UTF-8 byte-sorted `'<posix-path>\0<file sha256>\0<byte-length>\n'`
 * (excluding `sdk.manifest.json`).
 */
export async function computeLangPayloadSha256(fileMap: ReadonlyMap<string, Uint8Array>): Promise<string> {
  const names = Array.from(fileMap.keys())
    .filter((p) => p !== 'sdk.manifest.json')
    .sort(compareUtf8Bytes);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [enc.encode('codock-lang-sdk-payload-v1\n')];
  for (const relPath of names) {
    const data = fileMap.get(relPath)!;
    const fileHash = await sha256Hex(data);
    parts.push(enc.encode(`${relPath}\0${fileHash}\0${data.byteLength}\n`));
  }
  let totalLen = 0;
  for (const p of parts) totalLen += p.byteLength;
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of parts) {
    combined.set(p, offset);
    offset += p.byteLength;
  }
  return sha256Hex(combined);
}

/**
 * Computes the `Codock-ext-sdk` deterministic content SHA-256:
 * lexicographically sorted `'<posix-path>:<file sha256>:<byte-length>\n'`
 * (excluding `sdk.manifest.json`).
 */
export async function computeExtContentSha256(fileMap: ReadonlyMap<string, Uint8Array>): Promise<string> {
  const names = Array.from(fileMap.keys())
    .filter((p) => p !== 'sdk.manifest.json')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const relPath of names) {
    const data = fileMap.get(relPath)!;
    const fileHash = await sha256Hex(data);
    parts.push(enc.encode(`${relPath}:${fileHash}:${data.byteLength}\n`));
  }
  let totalLen = 0;
  for (const p of parts) totalLen += p.byteLength;
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of parts) {
    combined.set(p, offset);
    offset += p.byteLength;
  }
  return sha256Hex(combined);
}

/* ───────────────────────────── Deflate-raw (Streaming with byte cap) ───────────────────────────── */

export async function defaultInflateRaw(compressed: Uint8Array, maxOutputBytes: number): Promise<Uint8Array> {
  const DS = (globalThis as unknown as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream;
  if (typeof DS !== 'function') {
    throw new Error('E_INFLATE_UNAVAILABLE: DecompressionStream("deflate-raw") is not available; inject inflateRaw.');
  }

  const stream = new DS('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  let limitExceeded = false;
  let writeError: unknown = null;

  // Pass a Uint8Array copy (NOT raw ArrayBuffer) for Node 22.12+ DecompressionStream compatibility.
  const chunk = new Uint8Array(toOwnedArrayBuffer(compressed));

  const writePromise = (async () => {
    try {
      await writer.write(chunk);
      await writer.close();
    } catch (err) {
      if (!limitExceeded) {
        writeError = err;
        // Cancel reader immediately so reader.read() never hangs on write/close failure.
        try {
          await reader.cancel(err);
        } catch {
          // ignore
        }
        try {
          await writer.abort(err);
        } catch {
          // ignore
        }
      }
    }
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxOutputBytes) {
          limitExceeded = true;
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          try {
            await writer.abort();
          } catch {
            // ignore
          }
          throw new Error(`E_ZIP_BOMB: Decompressed entry size exceeded ${maxOutputBytes} bytes.`);
        }
        chunks.push(value);
      }
    }
  } finally {
    await writePromise;
  }

  if (writeError !== null) {
    throw writeError;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/* ───────────────────────────── Path & Structural ZIP Defenses ───────────────────────────── */

export function assertSafeZipEntryPath(rawPath: string, maxPathLength: number = DEFAULT_ZIP_LIMITS.maxPathLength): string {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    throw new Error('E_ZIP_PATH_TRAVERSAL: Empty ZIP entry path.');
  }
  if (rawPath.length > maxPathLength) {
    throw new Error(`E_ZIP_PATH_TRAVERSAL: Entry path exceeds ${maxPathLength} characters.`);
  }
  if (CONTROL_OR_BIDI_RE.test(rawPath)) {
    throw new Error(`E_ZIP_PATH_TRAVERSAL: Entry path contains control or BiDi override characters: "${rawPath}".`);
  }
  if (rawPath.includes('\\')) {
    throw new Error(`E_ZIP_PATH_TRAVERSAL: Backslash forbidden in ZIP entry path: "${rawPath}".`);
  }
  if (rawPath.startsWith('/')) {
    throw new Error(`E_ZIP_PATH_TRAVERSAL: Absolute path forbidden in ZIP entry: "${rawPath}".`);
  }
  if (/^[A-Za-z]:/.test(rawPath)) {
    throw new Error(`E_ZIP_PATH_TRAVERSAL: Drive letter prefix forbidden in ZIP entry: "${rawPath}".`);
  }
  if (rawPath.includes('//')) {
    throw new Error(`E_ZIP_PATH_TRAVERSAL: Empty path segment ("//") forbidden: "${rawPath}".`);
  }

  const isDir = rawPath.endsWith('/');
  const trimmed = isDir ? rawPath.slice(0, -1) : rawPath;
  if (!trimmed) {
    throw new Error('E_ZIP_PATH_TRAVERSAL: Root directory entry "/" is forbidden.');
  }
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`E_ZIP_PATH_TRAVERSAL: Forbidden segment "${seg}" in ZIP entry path "${rawPath}".`);
    }
  }
  return rawPath;
}

function assertNoZip64ExtraField(view: DataView, start: number, len: number, label: string): void {
  let pos = start;
  const end = start + len;
  while (pos + 4 <= end) {
    const headerId = view.getUint16(pos, true);
    const dataSize = view.getUint16(pos + 2, true);
    if (headerId === 0x0001) {
      throw new Error(`E_ZIP64_FORBIDDEN: ZIP64 extra field (0x0001) rejected in ${label}.`);
    }
    pos += 4 + dataSize;
  }
}

/**
 * Parses and structurally verifies a ZIP archive in memory (fail-closed).
 * Returns a `Map<posixPath, Uint8Array>` of verified regular file entries.
 */
export async function readAndVerifyZipArchive(
  zipBytes: Uint8Array,
  options: ZipExtractOptions = {},
): Promise<Map<string, Uint8Array>> {
  const limits: Required<ZipSecurityLimits> = {
    maxEntries: options.limits?.maxEntries ?? DEFAULT_ZIP_LIMITS.maxEntries,
    maxEntryBytes: options.limits?.maxEntryBytes ?? DEFAULT_ZIP_LIMITS.maxEntryBytes,
    maxTotalBytes: options.limits?.maxTotalBytes ?? DEFAULT_ZIP_LIMITS.maxTotalBytes,
    maxCompressionRatio: options.limits?.maxCompressionRatio ?? DEFAULT_ZIP_LIMITS.maxCompressionRatio,
    maxPathLength: options.limits?.maxPathLength ?? DEFAULT_ZIP_LIMITS.maxPathLength,
  };
  const inflateRaw = options.inflateRaw ?? defaultInflateRaw;

  if (!(zipBytes instanceof Uint8Array) || zipBytes.byteLength < 22) {
    throw new Error('E_ZIP_INVALID: Archive is too small to be a valid ZIP.');
  }

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const len = zipBytes.byteLength;

  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  const minEocd = Math.max(0, len - 65557);
  for (let i = len - 22; i >= minEocd; i -= 1) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === len) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error('E_ZIP_INVALID: End of Central Directory (EOCD) signature not found.');
  }

  // Reject ZIP64 EOCD locator right before EOCD
  if (eocdOffset >= 20 && view.getUint32(eocdOffset - 20, true) === SIG_ZIP64_LOCATOR) {
    throw new Error('E_ZIP64_FORBIDDEN: ZIP64 End of Central Directory locator is rejected.');
  }
  if (eocdOffset >= 56 && view.getUint32(eocdOffset - 56, true) === SIG_ZIP64_EOCD) {
    throw new Error('E_ZIP64_FORBIDDEN: ZIP64 End of Central Directory is rejected.');
  }

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdStartDisk = view.getUint16(eocdOffset + 6, true);
  const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new Error('E_ZIP_MULTIDISK_FORBIDDEN: Multi-disk ZIP archives are rejected.');
  }
  if (
    totalEntries === 0xffff ||
    entriesOnDisk === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error('E_ZIP64_FORBIDDEN: ZIP64 sentinel values in EOCD are rejected.');
  }
  if (totalEntries === 0) {
    throw new Error('E_ZIP_INVALID: ZIP archive contains zero entries.');
  }
  if (totalEntries > limits.maxEntries) {
    throw new Error(`E_ZIP_BOMB: Entry count ${totalEntries} exceeds limit (${limits.maxEntries}).`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('E_ZIP_INVALID: Central Directory extends past EOCD.');
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const files = new Map<string, Uint8Array>();
  const seenNormalizedPaths = new Set<string>();
  let totalUncompressed = 0;
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (pos + 46 > cdOffset + cdSize || view.getUint32(pos, true) !== SIG_CDH) {
      throw new Error(`E_ZIP_INVALID: Corrupt Central Directory header at entry ${i}.`);
    }

    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const expectedCrc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const externalAttrs = view.getUint32(pos + 38, true);
    const localOffset = view.getUint32(pos + 42, true);

    if (pos + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) {
      throw new Error(`E_ZIP_INVALID: Central Directory entry ${i} exceeds directory bounds.`);
    }

    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0) {
      throw new Error('E_ZIP_ENCRYPTED_FORBIDDEN: Encrypted ZIP entries are rejected.');
    }
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localOffset === 0xffffffff
    ) {
      throw new Error('E_ZIP64_FORBIDDEN: ZIP64 entry sentinel values are rejected.');
    }

    assertNoZip64ExtraField(view, pos + 46 + nameLen, extraLen, `CDH[${i}]`);

    const nameBytes = zipBytes.subarray(pos + 46, pos + 46 + nameLen);
    let entryName: string;
    try {
      entryName = decoder.decode(nameBytes);
    } catch {
      throw new Error(`E_ZIP_PATH_TRAVERSAL: Non-UTF-8 entry name at index ${i}.`);
    }

    pos += 46 + nameLen + extraLen + commentLen;

    // Validate path hygiene & duplicates
    assertSafeZipEntryPath(entryName, limits.maxPathLength);
    const normalizedKey = entryName.endsWith('/') ? entryName.slice(0, -1) : entryName;
    if (seenNormalizedPaths.has(normalizedKey)) {
      throw new Error(`E_ZIP_DUPLICATE_ENTRY: Duplicate entry path "${entryName}".`);
    }
    seenNormalizedPaths.add(normalizedKey);

    // Unix symlink & special file defense (upper 16 bits of externalAttrs = st_mode)
    const unixMode = (externalAttrs >>> 16) & 0xffff;
    const fileType = unixMode & UNIX_IFMT_MASK;
    if (fileType === UNIX_IFLNK) {
      throw new Error(`E_ZIP_SYMLINK: Unix symlink entry rejected: "${entryName}".`);
    }
    if (fileType !== 0 && fileType !== UNIX_IFREG && fileType !== UNIX_IFDIR) {
      throw new Error(`E_ZIP_SPECIAL_FILE: Unsupported Unix file type 0x${fileType.toString(16)} for "${entryName}".`);
    }

    // Directory entries: allow empty directory markers without adding to payload map
    if (entryName.endsWith('/')) {
      if (uncompressedSize !== 0 || compressedSize !== 0) {
        throw new Error(`E_ZIP_INVALID: Directory entry "${entryName}" must have zero size.`);
      }
      continue;
    }

    // ZIP bomb checks before decompression
    if (uncompressedSize > limits.maxEntryBytes) {
      throw new Error(
        `E_ZIP_BOMB: Entry "${entryName}" declared uncompressed size ${uncompressedSize} exceeds ${limits.maxEntryBytes}.`,
      );
    }
    if (totalUncompressed + uncompressedSize > limits.maxTotalBytes) {
      throw new Error(
        `E_ZIP_BOMB: Total declared uncompressed size exceeds ${limits.maxTotalBytes} bytes.`,
      );
    }
    if (uncompressedSize > 4096) {
      if (compressedSize === 0 || uncompressedSize / compressedSize > limits.maxCompressionRatio) {
        throw new Error(
          `E_ZIP_BOMB: Entry "${entryName}" compression ratio exceeds ${limits.maxCompressionRatio}x.`,
        );
      }
    }

    // Validate Local File Header (LFH)
    if (localOffset + 30 > cdOffset || view.getUint32(localOffset, true) !== SIG_LFH) {
      throw new Error(`E_ZIP_INVALID: Missing or invalid Local File Header for "${entryName}".`);
    }
    const lhFlags = view.getUint16(localOffset + 6, true);
    const lhMethod = view.getUint16(localOffset + 8, true);
    const lhCrc = view.getUint32(localOffset + 14, true);
    const lhNameLen = view.getUint16(localOffset + 26, true);
    const lhExtraLen = view.getUint16(localOffset + 28, true);

    if ((lhFlags & 0x0001) !== 0 || (lhFlags & 0x0040) !== 0) {
      throw new Error(`E_ZIP_ENCRYPTED_FORBIDDEN: Encrypted Local File Header for "${entryName}".`);
    }
    if (lhMethod !== method) {
      throw new Error(`E_ZIP_INVALID: Compression method mismatch between CDH and LFH for "${entryName}".`);
    }
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset || dataStart < localOffset + 30) {
      throw new Error(`E_ZIP_INVALID: Entry data bounds invalid for "${entryName}".`);
    }
    assertNoZip64ExtraField(view, localOffset + 30 + lhNameLen, lhExtraLen, `LFH(${entryName})`);

    const lhName = decoder.decode(zipBytes.subarray(localOffset + 30, localOffset + 30 + lhNameLen));
    if (lhName !== entryName) {
      throw new Error(`E_ZIP_INVALID: Filename mismatch between CDH ("${entryName}") and LFH ("${lhName}").`);
    }

    const compressed = zipBytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) {
        throw new Error(`E_ZIP_SIZE_MISMATCH: STORED entry "${entryName}" compressed/uncompressed size mismatch.`);
      }
      data = new Uint8Array(compressed);
    } else if (method === 8) {
      const remainingBudget = Math.min(limits.maxEntryBytes, limits.maxTotalBytes - totalUncompressed);
      data = await inflateRaw(compressed, remainingBudget);
    } else {
      throw new Error(`E_ZIP_UNSUPPORTED_METHOD: Compression method ${method} rejected for "${entryName}".`);
    }

    if (data.byteLength !== uncompressedSize) {
      throw new Error(
        `E_ZIP_SIZE_MISMATCH: Entry "${entryName}" actual size ${data.byteLength} !== declared ${uncompressedSize}.`,
      );
    }
    if (data.byteLength > 4096) {
      if (compressedSize === 0 || data.byteLength / compressedSize > limits.maxCompressionRatio) {
        throw new Error(
          `E_ZIP_BOMB: Entry "${entryName}" actual compression ratio exceeds ${limits.maxCompressionRatio}x.`,
        );
      }
    }

    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(
        `E_ZIP_CRC_MISMATCH: CRC-32 mismatch for "${entryName}" (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}).`,
      );
    }
    if ((lhFlags & 0x0008) === 0 && lhCrc !== actualCrc) {
      throw new Error(`E_ZIP_CRC_MISMATCH: LFH CRC-32 mismatch for "${entryName}".`);
    }

    totalUncompressed += data.byteLength;
    if (totalUncompressed > limits.maxTotalBytes) {
      throw new Error(`E_ZIP_BOMB: Total decompressed size exceeded ${limits.maxTotalBytes} bytes.`);
    }

    files.set(entryName, data);
  }

  return files;
}


/* ───────────────────────────── S11: Standalone App vs Bo-dock Module Boundary ───────────────────────────── */

export const BODOCK_SDK_FORBIDDEN_PATTERNS: readonly RegExp[] = Object.freeze([
  /\bwindow\.BodockSDK\b/i,
  /\bBodockSDK\b/i,
  /\bbodock-sdk(?:\.js|\.mjs|\.cjs|\.ts)?\b/i,
  /\bbodock_sdk\b/i,
  /@bodock(?:\/[a-z0-9._-]+)?/i,
]);

const BINARY_ASSET_EXT_RE = /\.(?:png|jpe?g|gif|webp|ico|bmp|woff2?|ttf|otf|eot|mp3|wav|ogg|mp4|webm|pdf|evc|wasm|jar|class)$/i;

/**
 * Enforces S11 architectural boundary:
 *  - `kind === 'lang'` (standalone apps: html-ts, electron, flutter, java, python-cef)
 *    MUST NOT depend on, inject, import, or reference BodockSDK anywhere in the package ZIP.
 *    Any match fails closed with `E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP`.
 *  - `kind === 'ext'` (.web.BDM / .flutter.BDM Bo-dock modules & widgets)
 *    IS allowed to reference and bundle BodockSDK.
 */
export function assertSdkPlatformBoundary(
  kind: SdkPackageKind,
  files: ReadonlyMap<string, Uint8Array>,
  manifest?: Record<string, unknown> | null,
): PlatformBoundaryCheckResult {
  const boundary = getSdkPlatformBoundaryInfo(kind);
  if (kind === 'ext') {
    return {
      ok: true,
      kind,
      requiresBodockSdk: true,
      boundaryLabel: boundary.label,
      violations: [],
    };
  }

  const violations: PlatformBoundaryViolation[] = [];
  if (manifest && manifest.requiresBodockSdk === true) {
    violations.push({
      code: 'E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP',
      file: 'sdk.manifest.json',
      match: 'requiresBodockSdk: true',
      message:
        'E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP: Standalone lang SDK manifest cannot declare requiresBodockSdk=true.',
    });
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  for (const [relPath, bytes] of files.entries()) {
    if (BINARY_ASSET_EXT_RE.test(relPath)) continue;
    // Skip buffers containing NUL bytes (binary content)
    let hasNul = false;
    for (let i = 0; i < bytes.byteLength; i += 1) {
      if (bytes[i] === 0) {
        hasNul = true;
        break;
      }
    }
    if (hasNul) continue;

    const text = decoder.decode(bytes);
    for (const pattern of BODOCK_SDK_FORBIDDEN_PATTERNS) {
      const m = pattern.exec(text);
      if (m) {
        violations.push({
          code: 'E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP',
          file: relPath,
          match: m[0],
          message: `E_BODOCK_SDK_FORBIDDEN_IN_STANDALONE_APP: Standalone lang SDK file "${relPath}" contains forbidden BodockSDK reference ("${m[0]}").`,
        });
        break;
      }
    }
  }

  return {
    ok: violations.length === 0,
    kind,
    requiresBodockSdk: false,
    boundaryLabel: boundary.label,
    violations,
  };
}

/* ───────────────────────────── Full SDK Package Verification ───────────────────────────── */

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Verifies a downloaded SDK ZIP archive against its registry entry:
 *  1. `sizeBytes` match & ZIP SHA-256 == `target.sha256` (no all-zero placeholder)
 *  2. Structural ZIP defenses (`readAndVerifyZipArchive`)
 *  3. `sdk.manifest.json` schema, prototype safety, and S4 no-self-declared-trust check
 *  4. `manifest.files[]` 1-to-1 match with ZIP payload entries
 *  5. Double SHA-256 (`manifestPayloadSha256` for `lang`, `contentSha256` for `ext`)
 *  6. Block namespace `<sdk-id>.*` cross-verification
 */
export async function verifySdkPackageZip(
  zipBytes: Uint8Array,
  target: VerifyPackageTarget,
  options: VerifyPackageOptions = {},
): Promise<PackageVerificationResult> {
  const errors: string[] = [];
  const emptyFiles = new Map<string, Uint8Array>();
  const boundaryInfo = getSdkPlatformBoundaryInfo(target?.kind === 'ext' ? 'ext' : 'lang');

  const idErr = validateSdkNamespaceId(target?.id);
  if (idErr) {
    return { ok: false, zipSha256: '', payloadSha256: null, manifest: null, blockIds: [], requiresBodockSdk: boundaryInfo.requiresBodockSdk, boundaryLabel: boundaryInfo.label, files: emptyFiles, errors: [idErr.message] };
  }
  const sdkId = target.id.trim();

  if (typeof target.sha256 !== 'string' || !SHA256_RE.test(target.sha256) || ALL_ZERO_SHA256_RE.test(target.sha256)) {
    return {
      ok: false,
      zipSha256: '',
      payloadSha256: null,
      manifest: null,
      blockIds: [],
      requiresBodockSdk: boundaryInfo.requiresBodockSdk,
      boundaryLabel: boundaryInfo.label,
      files: emptyFiles,
      errors: [`E_SHA256_PLACEHOLDER: Target "${sdkId}" has missing, invalid, or all-zero sha256.`],
    };
  }

  const expectedPayloadSha =
    target.kind === 'lang' ? target.manifestPayloadSha256 : target.contentSha256;
  if (
    typeof expectedPayloadSha !== 'string' ||
    !SHA256_RE.test(expectedPayloadSha) ||
    ALL_ZERO_SHA256_RE.test(expectedPayloadSha)
  ) {
    return {
      ok: false,
      zipSha256: '',
      payloadSha256: null,
      manifest: null,
      blockIds: [],
      requiresBodockSdk: boundaryInfo.requiresBodockSdk,
      boundaryLabel: boundaryInfo.label,
      files: emptyFiles,
      errors: [
        `E_SHA256_PLACEHOLDER: Target "${sdkId}" has missing, invalid, or all-zero ${target.kind === 'lang' ? 'manifestPayloadSha256' : 'contentSha256'}.`,
      ],
    };
  }

  // 1. Exact sizeBytes & outer ZIP SHA-256
  const actualZipSha256 = await sha256Hex(zipBytes);
  if (zipBytes.byteLength !== target.sizeBytes) {
    errors.push(
      `E_SIZE_MISMATCH: ZIP byte length ${zipBytes.byteLength} !== expected sizeBytes ${target.sizeBytes}.`,
    );
  }
  if (actualZipSha256 !== target.sha256) {
    errors.push(
      `E_ZIP_SHA256_MISMATCH: ZIP SHA-256 ${actualZipSha256} !== expected ${target.sha256}.`,
    );
  }
  if (errors.length > 0) {
    return {
      ok: false,
      zipSha256: actualZipSha256,
      payloadSha256: null,
      manifest: null,
      blockIds: [],
      requiresBodockSdk: boundaryInfo.requiresBodockSdk,
      boundaryLabel: boundaryInfo.label,
      files: emptyFiles,
      errors,
    };
  }

  // 2. Structural ZIP verification & extraction
  let files: Map<string, Uint8Array>;
  try {
    files = await readAndVerifyZipArchive(zipBytes, {
      limits: options.limits,
      inflateRaw: options.inflateRaw,
    });
  } catch (err) {
    return {
      ok: false,
      zipSha256: actualZipSha256,
      payloadSha256: null,
      manifest: null,
      blockIds: [],
      requiresBodockSdk: boundaryInfo.requiresBodockSdk,
      boundaryLabel: boundaryInfo.label,
      files: emptyFiles,
      errors: [err instanceof Error ? err.message : String(err)],
    };
  }

  // 3. Parse sdk.manifest.json safely
  const manifestBytes = files.get('sdk.manifest.json');
  if (!manifestBytes) {
    return {
      ok: false,
      zipSha256: actualZipSha256,
      payloadSha256: null,
      manifest: null,
      blockIds: [],
      requiresBodockSdk: boundaryInfo.requiresBodockSdk,
      boundaryLabel: boundaryInfo.label,
      files,
      errors: ['E_MANIFEST_MISSING: ZIP archive is missing required "sdk.manifest.json".'],
    };
  }

  let manifest: Record<string, unknown>;
  try {
    const manifestText = new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes);
    const parsed = parseSafeRegistryJson(manifestText);
    if (!isPlainRecord(parsed)) {
      throw new Error('E_MANIFEST_INVALID: sdk.manifest.json must be a JSON object.');
    }
    manifest = parsed;
  } catch (err) {
    return {
      ok: false,
      zipSha256: actualZipSha256,
      payloadSha256: null,
      manifest: null,
      blockIds: [],
      requiresBodockSdk: boundaryInfo.requiresBodockSdk,
      boundaryLabel: boundaryInfo.label,
      files,
      errors: [err instanceof Error ? err.message : String(err)],
    };
  }

  // S4: Reject self-declared verified / official / badge in sdk.manifest.json (1st-party no exception)
  const trustCheck = assertNoManifestTrustSelfDeclaration(manifest);
  if (!trustCheck.ok) {
    for (const v of trustCheck.violations) {
      const legacyBypass =
        options.allowLegacyLangManifestVerifiedField === true &&
        target.kind === 'lang' &&
        v.field === 'verified';
      if (!legacyBypass) {
        errors.push(v.message);
      }
    }
  }

  // Cross-check identity fields
  if (manifest.id !== sdkId) {
    errors.push(`E_MANIFEST_MISMATCH: manifest.id "${String(manifest.id)}" !== registry id "${sdkId}".`);
  }
  if (manifest.version !== target.version) {
    errors.push(
      `E_MANIFEST_MISMATCH: manifest.version "${String(manifest.version)}" !== registry version "${target.version}".`,
    );
  }
  if (manifest.kind !== target.kind) {
    errors.push(
      `E_MANIFEST_MISMATCH: manifest.kind "${String(manifest.kind)}" !== registry kind "${target.kind}".`,
    );
  }

  // 4. Cross-check manifest.files[] 1-to-1 with actual payload entries (excluding sdk.manifest.json)
  const actualPayloadPaths = Array.from(files.keys())
    .filter((p) => p !== 'sdk.manifest.json')
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    errors.push('E_MANIFEST_FILES_MISMATCH: manifest.files must be a non-empty array.');
  } else {
    const declaredSet = new Set<string>();
    for (const f of manifest.files) {
      if (typeof f !== 'string' || f === 'sdk.manifest.json') {
        errors.push(`E_MANIFEST_FILES_MISMATCH: Invalid entry "${String(f)}" in manifest.files.`);
        continue;
      }
      if (declaredSet.has(f)) {
        errors.push(`E_MANIFEST_FILES_MISMATCH: Duplicate entry "${f}" in manifest.files.`);
      }
      declaredSet.add(f);
    }
    for (const decl of declaredSet) {
      if (!files.has(decl)) {
        errors.push(`E_MANIFEST_FILES_MISMATCH: Declared file "${decl}" is missing from ZIP.`);
      }
    }
    for (const actual of actualPayloadPaths) {
      if (!declaredSet.has(actual)) {
        errors.push(`E_MANIFEST_FILES_MISMATCH: Undeclared extra file "${actual}" found in ZIP.`);
      }
    }
  }

  if (typeof manifest.entry !== 'string' || !files.has(manifest.entry)) {
    errors.push(`E_MANIFEST_ENTRY_MISSING: Entry file "${String(manifest.entry)}" not found in ZIP.`);
  }

  // 5. Double SHA-256 verification (payload/content hash)
  const computedPayloadSha =
    target.kind === 'lang'
      ? await computeLangPayloadSha256(files)
      : await computeExtContentSha256(files);

  if (typeof manifest.sha256 !== 'string' || !SHA256_RE.test(manifest.sha256) || ALL_ZERO_SHA256_RE.test(manifest.sha256)) {
    errors.push('E_SHA256_PLACEHOLDER: manifest.sha256 is missing, invalid, or all zeros.');
  } else if (manifest.sha256 !== computedPayloadSha) {
    errors.push(
      `${target.kind === 'lang' ? 'E_PAYLOAD_SHA256_MISMATCH' : 'E_CONTENT_SHA256_MISMATCH'}: manifest.sha256 ${manifest.sha256} !== computed ${computedPayloadSha}.`,
    );
  }
  if (computedPayloadSha !== expectedPayloadSha) {
    errors.push(
      `${target.kind === 'lang' ? 'E_PAYLOAD_SHA256_MISMATCH' : 'E_CONTENT_SHA256_MISMATCH'}: registry expected ${expectedPayloadSha} !== computed ${computedPayloadSha}.`,
    );
  }

  // 6. Cross-verify blocks (<sdk-id>.*)
  const blockIds: string[] = [];
  if (target.kind === 'lang') {
    const blocksBytes = files.get('blocks/blocks.json');
    if (!blocksBytes) {
      errors.push('E_BLOCKS_MISSING: lang SDK ZIP is missing "blocks/blocks.json".');
    } else {
      try {
        const blocksSpec = parseSafeRegistryJson(new TextDecoder('utf-8', { fatal: true }).decode(blocksBytes));
        if (!isPlainRecord(blocksSpec)) {
          errors.push('E_BLOCKS_INVALID: blocks/blocks.json must be a JSON object.');
        } else {
          if (blocksSpec.sdkId !== sdkId) {
            errors.push(`E_BLOCK_NAMESPACE_VIOLATION: blocks/blocks.json sdkId "${String(blocksSpec.sdkId)}" !== "${sdkId}".`);
          }
          const extracted = extractBlockIdsFromRaw(blocksSpec.blocks);
          for (const e of extracted.errors) errors.push(e.message);
          const localSeen = new Set<string>();
          for (const blkId of extracted.blockIds) {
            const nsErr = validateNamespacedBlockId(sdkId, blkId);
            if (nsErr) errors.push(nsErr.message);
            else if (localSeen.has(blkId)) errors.push(`E_BLOCK_COLLISION: Duplicate block "${blkId}" in blocks/blocks.json.`);
            else {
              localSeen.add(blkId);
              blockIds.push(blkId);
            }
          }
          if (typeof target.blockCount === 'number' && blockIds.length !== target.blockCount) {
            errors.push(
              `E_BLOCKS_COUNT_MISMATCH: blocks/blocks.json has ${blockIds.length} blocks, registry expects ${target.blockCount}.`,
            );
          }
        }
      } catch (err) {
        errors.push(`E_BLOCKS_INVALID: ${(err as Error).message}`);
      }
    }
  } else {
    const extracted = extractBlockIdsFromRaw(manifest.blocks);
    for (const e of extracted.errors) errors.push(e.message);
    const localSeen = new Set<string>();
    for (const blkId of extracted.blockIds) {
      const nsErr = validateNamespacedBlockId(sdkId, blkId);
      if (nsErr) errors.push(nsErr.message);
      else if (localSeen.has(blkId)) errors.push(`E_BLOCK_COLLISION: Duplicate block "${blkId}" in manifest.blocks.`);
      else {
        localSeen.add(blkId);
        blockIds.push(blkId);
      }
    }
    if (Array.isArray(target.blocks)) {
      const regSorted = [...target.blocks].sort();
      const manSorted = [...blockIds].sort();
      if (JSON.stringify(regSorted) !== JSON.stringify(manSorted)) {
        errors.push('E_BLOCKS_MISMATCH: manifest.blocks does not match registry entry blocks[].');
      }
    }
  }

  // 7. S11: Standalone App vs Bo-dock Module boundary check
  const boundaryCheck = assertSdkPlatformBoundary(target.kind, files, manifest);
  if (!boundaryCheck.ok) {
    for (const v of boundaryCheck.violations) {
      errors.push(v.message);
    }
  }

  return {
    ok: errors.length === 0,
    zipSha256: actualZipSha256,
    payloadSha256: computedPayloadSha,
    manifest,
    blockIds,
    requiresBodockSdk: boundaryCheck.requiresBodockSdk,
    boundaryLabel: boundaryCheck.boundaryLabel,
    files,
    errors,
  };
}
