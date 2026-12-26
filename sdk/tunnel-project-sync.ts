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
 *
 * CDK-R73 additions (deep audit R73-CAND-01..06):
 * - `classifyTunnelAutoSave` — debounced auto-save plan for tunnel mode: PUT the PC file after the
 *   editor settles, paused while a conflict banner is open (CDK-R73-01).
 * - `classifyTunnelReloadGuard` — also protects in-memory edits inside the 400ms autosave window
 *   (not yet in localStorage) from being replaced by a tunnel reload (CDK-R73-02).
 * - `sha256Hex` / SHA-256 `makeTunnelProjectEtag` + `computeTunnelProjectContentHash` — replaces the
 *   32-bit FNV-1a hashes (CDK-R73-04).
 * - `tunnelStorageBlockedNotice` / `parseTunnelProjectErrorBody` / `tunnelServerErrorDetail` —
 *   calmer tunnel-mode storage copy and clear Korean guidance for server save errors (CDK-R73-05).
 *
 * CDK-R74 additions (deep audit R74-CAND-01..06):
 * - `classifyTunnelAutoSave` offline retry with backoff (5s → 15s → 60s, capped) so tunnel auto-save
 *   resumes by itself after a network drop (CDK-R74-03).
 * - `planTunnelUnloadFlush` — `pagehide` / hidden-tab `keepalive: true` PUT for small projects so a tab
 *   closed inside the 1.5s debounce window still reaches the PC file (CDK-R74-02).
 * - `classifyTunnelConflictReloadPc` / `tunnelSaveConflictCopy(conflict)` / `tunnelConflictReloadPcUnreadableCopy`
 *   — 409 STALE with `exists:true, project:null` (PC file over 4MB or corrupt JSON) no longer claims the
 *   file vanished (CDK-R74-04).
 *
 * CDK-R75 additions (deep audit R75-CAND-01..06):
 * - `isTunnelUnloadProjectTooLarge` — cheap lower-bound size check so `pagehide`/hidden-tab flush
 *   skips the full `JSON.stringify` + SHA-256 for a project that is obviously over 64 KiB (CDK-R75-01).
 * - `unreadable: 'not-project-object'` — a valid JSON file that is not an object (`[]`, `123`, `"x"`)
 *   gets its own `unreadable-not-project-object` copy instead of “올바른 JSON이 아님” (CDK-R75-03).
 * - `resolveTunnelAutoSaveContentChanged` — in a 404 (`new-project`) folder the untouched studio-entry
 *   content is the seed, so no `codock.project.json` is created before the first edit (CDK-R75-04).
 * - `classifyTunnelPcRecheck` — the 409 unreadable 「PC 파일 다시 확인」 button performs a real
 *   `GET /api/project` re-check and applies the recovered file (CDK-R75-05).
 * - `resolveTunnelOfflineRetryAttempt` — a new edit after the 5 offline backoff attempts are spent
 *   re-arms the offline retry instead of leaving auto-save stopped (CDK-R75-06).
 *
 * CDK-R76 additions (deep audit R76-CAND-01..02):
 * - `sha256HexAsync` / `computeTunnelProjectContentHashAsync` — WebCrypto `crypto.subtle.digest`
 *   (async, native) for large payloads with a pure-JS sync fallback, so the debounced auto-save
 *   hash of a 4 MB project no longer blocks the main thread (~76 ms measured in Node) (CDK-R76-01).
 * - `createTunnelProjectHashMemo` / `resolveTunnelProjectHashSync` / `resolveTunnelProjectHashAsync`
 *   — reference-identity memo of the canonical content hash so unchanged snapshots (offline backoff
 *   retries, post-PUT baseline bookkeeping, load→first timer) are never re-hashed (CDK-R76-02).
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

// ── CDK-R73-04: pure synchronous SHA-256 (no DOM/Node imports — shared by server and browser) ──

const SHA256_ROUND_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** UTF-8 encodes a JS string without TextEncoder (Node, Electron and every browser). */
function utf8Encode(raw: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    let codePoint = raw.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < raw.length) {
      const next = raw.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
        i += 1;
      }
    }
    if (codePoint < 0x80) {
      out.push(codePoint);
    } else if (codePoint < 0x800) {
      out.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint < 0x10000) {
      out.push(0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f));
    } else {
      out.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return Uint8Array.from(out);
}

function rotr32(value: number, shift: number): number {
  return (value >>> shift) | (value << (32 - shift));
}

/**
 * CDK-R73-04: SHA-256 hex digest (64 lowercase hex chars) of the UTF-8 bytes of `raw`.
 * Synchronous and dependency-free so the CLI server and the browser editor compute the exact
 * same ETag / content hash (upgraded from the 32-bit FNV-1a hashes of R72).
 */
export function sha256Hex(raw: string): string {
  const bytes = utf8Encode(typeof raw === 'string' ? raw : String(raw ?? ''));
  const bitLength = bytes.length * 8;
  const totalLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLength);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(totalLength - 8, Math.floor(bitLength / 0x100000000) >>> 0, false);
  view.setUint32(totalLength - 4, bitLength >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < totalLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];
    for (let i = 0; i < 64; i += 1) {
      const upper1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + upper1 + ch + SHA256_ROUND_CONSTANTS[i] + w[i]) >>> 0;
      const upper0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (upper0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  let hex = '';
  for (let i = 0; i < 8; i += 1) {
    hex += h[i].toString(16).padStart(8, '0');
  }
  return hex;
}

/**
 * CDK-R72-04 / CDK-R73-04: strong content ETag for the raw `codock.project.json` text
 * (`"tp-s256-<64 hex sha256>-<len hex>"`). Upgraded from the 32-bit FNV-1a form
 * (`"tp-<fnv8>-<len>"`) so a hash collision can no longer make two different files look like
 * the same save baseline. Both the CLI server and the web editor use this pure helper, so the
 * editor can send the exact value back as `If-Match` and the server recomputes it from disk.
 */
export function makeTunnelProjectEtag(rawText: string): string {
  const text = typeof rawText === 'string' ? rawText : '';
  return `"tp-s256-${sha256Hex(text)}-${text.length.toString(16)}"`;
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
  // CDK-R73-04: 64-hex SHA-256 (was the 8-hex 32-bit FNV-1a hash).
  return sha256Hex(raw);
}

// ── CDK-R76-01/02: large-project SHA-256 without blocking the main thread ──

/**
 * CDK-R76-01: canonical JSON shorter than this (UTF-16 code units) stays on the synchronous
 * pure-JS SHA-256 (a few ms — no promise hop needed). Larger payloads (a 4 MB project measured
 * ~76 ms in Node, several hundred ms on low-end devices) use `crypto.subtle.digest` when the
 * runtime provides it, falling back to the pure-JS digest on any error.
 */
export const TUNNEL_SUBTLE_HASH_MIN_CHARS = 1_048_576;

type SubtleDigestLike = (algorithm: string, data: Uint8Array) => Promise<ArrayBuffer>;
interface SubtleCryptoLike {
  subtle?: { digest?: SubtleDigestLike };
}

/** CDK-R76-01: true when the runtime exposes WebCrypto `crypto.subtle.digest` (browser https/localhost, Node 19+). */
export function isSubtleSha256Available(): boolean {
  try {
    const subtle = (globalThis as unknown as { crypto?: SubtleCryptoLike }).crypto?.subtle;
    return Boolean(subtle && typeof subtle.digest === 'function');
  } catch {
    return false;
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * CDK-R77-01: true when `text` contains an unpaired UTF-16 surrogate. `TextEncoder` replaces such a
 * code unit with U+FFFD (EF BF BD), while the pure-JS `utf8Encode` encodes it as 3-byte WTF-8 — the
 * two encoders would otherwise hash the same string to different digests.
 */
function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      return true;
    }
    if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

/**
 * CDK-R76-01: UTF-8 encoder for the async WebCrypto path. Prefers the native `TextEncoder` (fast
 * C++ path — the pure-JS `utf8Encode` loop would itself block the main thread for ~40 ms on a 4 MB
 * string) and falls back to `utf8Encode` when `TextEncoder` is unavailable.
 * CDK-R77-01: strings with lone surrogates always use the pure-JS encoder so the async digest stays
 * byte-identical to the synchronous `sha256Hex`.
 */
function utf8EncodeForSubtle(text: string): Uint8Array {
  if (hasLoneSurrogate(text)) {
    return utf8Encode(text);
  }
  try {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(text);
    }
  } catch {
    // fall through to the pure-JS encoder
  }
  return utf8Encode(text);
}

/**
 * CDK-R76-01: async SHA-256 hex digest of the UTF-8 bytes of `raw` — identical output to
 * `sha256Hex`. Payloads at or above `minChars` (default `TUNNEL_SUBTLE_HASH_MIN_CHARS`) use
 * `crypto.subtle.digest('SHA-256')` when available and fall back to the synchronous pure-JS
 * implementation when WebCrypto is missing (insecure context), crypto.subtle throws, or the
 * digest is not a 32-byte SHA-256.
 */
export async function sha256HexAsync(
  raw: string,
  minChars: number = TUNNEL_SUBTLE_HASH_MIN_CHARS,
): Promise<string> {
  const text = typeof raw === 'string' ? raw : String(raw ?? '');
  const threshold =
    typeof minChars === 'number' && Number.isFinite(minChars) && minChars >= 0
      ? minChars
      : TUNNEL_SUBTLE_HASH_MIN_CHARS;
  if (text.length >= threshold && isSubtleSha256Available()) {
    try {
      const subtle = (globalThis as unknown as { crypto?: SubtleCryptoLike }).crypto?.subtle;
      if (subtle && typeof subtle.digest === 'function') {
        const digest = await subtle.digest('SHA-256', utf8EncodeForSubtle(text));
        const bytes = digest instanceof Uint8Array ? digest : new Uint8Array(digest);
        if (bytes.length === 32) return bytesToHex(bytes);
      }
    } catch {
      // WebCrypto unavailable/failed (insecure context, quota, …) → pure-JS fallback below
    }
  }
  return sha256Hex(text);
}

/** CDK-R76-01: async twin of `computeTunnelProjectContentHash` (same canonical JSON + SHA-256 hex). */
export async function computeTunnelProjectContentHashAsync(
  project: unknown,
  options?: { minChars?: number },
): Promise<string> {
  let raw = '';
  try {
    raw = JSON.stringify(canonicalJsonValue(project)) ?? '';
  } catch {
    raw = String(project ?? '');
  }
  return sha256HexAsync(raw, options?.minChars);
}

/**
 * CDK-R76-02: reference-identity memo for the canonical content hash of an editor snapshot.
 * React state updates create a new project object for every edit, so `memo.project === project`
 * proves the snapshot is the exact object that was already hashed — the debounce timer, the
 * offline retry backoff and the post-PUT baseline bookkeeping then reuse the hash instead of
 * running `JSON.stringify` + SHA-256 again (4 MB ≈ 76 ms + serialization on the main thread).
 */
export interface TunnelProjectHashMemo<T = unknown> {
  project: T | null;
  hash: string | null;
}

export function createTunnelProjectHashMemo<T = unknown>(): TunnelProjectHashMemo<T> {
  return { project: null, hash: null };
}

/** Returns the memoized 64-hex hash only when it belongs to this exact object reference. */
export function peekTunnelProjectHashMemo<T>(
  memo: TunnelProjectHashMemo<T> | null | undefined,
  project: T,
): string | null {
  if (!memo || !project) return null;
  return memo.project === project && typeof memo.hash === 'string' ? memo.hash : null;
}

/** Stores `hash` for `project` when it is a 64-hex SHA-256; returns the stored (or previous) value. */
export function rememberTunnelProjectHashMemo<T>(
  memo: TunnelProjectHashMemo<T> | null | undefined,
  project: T,
  hash: string,
): string | null {
  if (!memo || !project) return typeof hash === 'string' ? hash : null;
  if (typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash)) {
    memo.project = project;
    memo.hash = hash;
    return hash;
  }
  return peekTunnelProjectHashMemo(memo, project);
}

/** CDK-R76-02: memo hit → O(1); miss → synchronous hash and memo write. */
export function resolveTunnelProjectHashSync<T>(
  memo: TunnelProjectHashMemo<T> | null | undefined,
  project: T,
): string {
  const hit = peekTunnelProjectHashMemo(memo, project);
  if (hit) return hit;
  const hash = computeTunnelProjectContentHash(project);
  rememberTunnelProjectHashMemo(memo, project, hash);
  return hash;
}

/** CDK-R76-02: memo hit → O(1); miss → async hash (WebCrypto for large payloads) and memo write. */
export async function resolveTunnelProjectHashAsync<T>(
  memo: TunnelProjectHashMemo<T> | null | undefined,
  project: T,
): Promise<string> {
  const hit = peekTunnelProjectHashMemo(memo, project);
  if (hit) return hit;
  const hash = await computeTunnelProjectContentHashAsync(project);
  rememberTunnelProjectHashMemo(memo, project, hash);
  return hash;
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

/**
 * CDK-R72-01 / CDK-R73-02/06: Korean recovery/selection banner copy for a differing browser
 * draft (`source: 'draft'`) or in-memory edits not yet written to localStorage (`'memory'`).
 */
export function tunnelDraftConflictCopy(
  draftSavedAt?: string | null,
  source: 'draft' | 'memory' = 'draft',
): TunnelDraftConflictCopy {
  const savedText =
    typeof draftSavedAt === 'string' && draftSavedAt.trim()
      ? ` (드래프트 저장 시각: ${draftSavedAt.trim()})`
      : '';
  if (source === 'memory') {
    return {
      title: '아직 저장되지 않은 편집 내용이 PC 파일과 다릅니다',
      message:
        '로컬 드래프트에 기록되기 전(방금 편집한) 메모리 내용이 내 PC 작업 폴더의 codock.project.json 내용과 다릅니다. ' +
        '어느 쪽을 이어서 편집할지 선택해 주세요. PC 파일로 열면 지금 편집 내용은 PC 파일 내용으로 대체됩니다.',
      openPcLabel: 'PC 파일로 열기',
      openPcTitle: '내 PC의 codock.project.json 내용으로 편집기를 엽니다 (방금 편집한 내용은 PC 파일 내용으로 대체).',
      keepDraftLabel: '로컬 드래프트 이어서 편집',
      keepDraftTitle: '방금 편집한 내용을 그대로 이어서 편집합니다. 잠시 후 PC 파일에 자동 저장됩니다(Ctrl+S로 즉시 저장).',
    };
  }
  return {
    title: '저장하지 않은 로컬 드래프트가 PC 파일과 다릅니다',
    message:
      `이 브라우저에 남아 있는 드래프트${savedText}가 내 PC 작업 폴더의 codock.project.json 내용과 다릅니다. ` +
      '어느 쪽을 이어서 편집할지 선택해 주세요. PC 파일로 열면 지금 드래프트는 PC 파일 내용으로 대체됩니다.',
    openPcLabel: 'PC 파일로 열기',
    openPcTitle: '내 PC의 codock.project.json 내용으로 편집기를 엽니다 (현재 로컬 드래프트는 PC 파일 내용으로 대체).',
    keepDraftLabel: '로컬 드래프트 이어서 편집',
    keepDraftTitle:
      '이 브라우저에 남아 있는 드래프트를 그대로 이어서 편집합니다. 잠시 후 PC 파일에 자동 저장됩니다(Ctrl+S로 즉시 저장).',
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

export type TunnelConflictPcUnreadable = 'too-large' | 'invalid-json' | 'not-project-object';

export interface TunnelSaveConflictSummary {
  /** The PC file exists on disk (`409 conflict.exists`). */
  exists: boolean;
  /** The 409 body carried a parsed project (`conflict.project !== null`). */
  hasPcProject: boolean;
  /** CDK-R74-04: file exists but could not be read (`too-large` over 4MB / `invalid-json`). */
  unreadable?: string | null;
}

export type TunnelConflictReloadPcOutcome =
  | 'apply-pc'
  | 'unreadable-too-large'
  | 'unreadable-invalid-json'
  | 'unreadable-not-project-object'
  | 'unreadable'
  | 'missing';

/**
 * CDK-R74-04: what “PC 파일 다시 불러오기” can actually do for a `409 STALE` conflict.
 * The server returns `conflict.project: null` both when the file vanished (`exists:false`) and when
 * it exists but cannot be read (over 4MB or corrupt JSON → `exists:true, project:null`). Only the
 * first case is “사라져 새 프로젝트로 이어갑니다” — the second must keep the file, its baseline and
 * tell the user it is unreadable.
 */
export function classifyTunnelConflictReloadPc(input: {
  exists: boolean;
  hasPcProject: boolean;
  unreadable?: string | null;
}): TunnelConflictReloadPcOutcome {
  if (input.hasPcProject) return 'apply-pc';
  if (!input.exists) return 'missing';
  if (input.unreadable === 'too-large') return 'unreadable-too-large';
  if (input.unreadable === 'invalid-json') return 'unreadable-invalid-json';
  // CDK-R75-03: valid JSON that is not a project object (`[]`, `123`, `"x"`) is not “corrupt JSON”.
  if (input.unreadable === 'not-project-object') return 'unreadable-not-project-object';
  return 'unreadable';
}

/** CDK-R74-04: Korean guidance when the PC file exists but cannot be loaded (over 4MB / corrupt JSON). */
export function tunnelConflictReloadPcUnreadableCopy(outcome: TunnelConflictReloadPcOutcome): string {
  if (outcome === 'unreadable-too-large') {
    return (
      'PC 작업 폴더의 codock.project.json이 4MB를 넘어 편집기로 불러올 수 없습니다. 파일은 그대로 보관됩니다. ' +
      '파일을 고치거나 다른 이름으로 보관한 뒤 다시 시도하거나, 편집한 내용으로 덮어쓰기를 선택해 주세요.'
    );
  }
  if (outcome === 'unreadable-invalid-json') {
    return (
      'PC 작업 폴더의 codock.project.json 내용이 손상되어(올바른 JSON이 아님) 편집기로 불러올 수 없습니다. 파일은 그대로 보관됩니다. ' +
      '파일을 복구한 뒤 다시 시도하거나, 편집한 내용으로 덮어쓰기를 선택해 주세요.'
    );
  }
  if (outcome === 'unreadable-not-project-object') {
    // CDK-R75-03: valid JSON but not a project object (`[]`, `123`, `"x"`) — the JSON is fine.
    return (
      'PC 작업 폴더의 codock.project.json은 올바른 JSON이지만 프로젝트 형식(JSON 객체)이 아니라서 편집기로 불러올 수 없습니다. 파일은 그대로 보관됩니다. ' +
      '프로젝트 파일을 복구한 뒤 다시 시도하거나, 편집한 내용으로 덮어쓰기를 선택해 주세요.'
    );
  }
  return (
    'PC 작업 폴더의 codock.project.json을 편집기로 불러올 수 없습니다(4MB 초과 또는 JSON 손상). 파일은 그대로 보관됩니다. ' +
    '파일을 확인한 뒤 다시 시도하거나, 편집한 내용으로 덮어쓰기를 선택해 주세요.'
  );
}

/** CDK-R72-04: Korean banner copy when `PUT /api/project` returns `409 Conflict` (stale ETag/mtime). */
export function tunnelSaveConflictCopy(conflict?: TunnelSaveConflictSummary | null): TunnelSaveConflictCopy {
  if (conflict) {
    const outcome = classifyTunnelConflictReloadPc({
      exists: conflict.exists === true,
      hasPcProject: conflict.hasPcProject === true,
      unreadable: conflict.unreadable ?? null,
    });
    if (outcome !== 'apply-pc' && outcome !== 'missing') {
      // CDK-R74-04: file exists but is unreadable (over 4MB / corrupt JSON) — never say it vanished.
      // CDK-R75-03: a valid-JSON non-object file (`[]`, `123`) gets its own accurate overwrite wording.
      const overwriteReason =
        outcome === 'unreadable-not-project-object'
          ? '프로젝트 형식(JSON 객체)이 아닌 PC 파일'
          : '읽을 수 없는 PC 파일(4MB 초과 또는 JSON 손상)';
      return {
        title: 'PC 파일을 읽을 수 없어 덮어쓰지 않았습니다',
        message:
          tunnelConflictReloadPcUnreadableCopy(outcome) +
          ' 편집한 내용은 이 브라우저의 로컬 드래프트에 그대로 남아 있습니다. 충돌을 정리할 때까지 PC 자동 저장은 잠시 멈춥니다.',
        reloadPcLabel: 'PC 파일 다시 확인',
        reloadPcTitle: 'PC 작업 폴더의 codock.project.json을 다시 읽어 봅니다. 파일은 그대로 보관됩니다.',
        overwriteLabel: '내 내용으로 덮어쓰기',
        overwriteTitle:
          `${overwriteReason}을 이 편집기의 내용으로 덮어씁니다. 기존 파일 내용은 복구할 수 없습니다.`,
      };
    }
  }
  return {
    title: 'PC 파일이 다른 곳에서 바뀌었습니다 — 덮어쓰지 않았습니다',
    message:
      '마지막으로 불러온 뒤 내 PC 작업 폴더의 codock.project.json이 다른 곳(MCP·CLI·다른 편집기)에서 바뀌었습니다. ' +
      '편집한 내용은 이 브라우저의 로컬 드래프트에 그대로 남아 있습니다. 충돌을 정리할 때까지 PC 자동 저장은 잠시 멈춥니다. ' +
      'PC 파일을 다시 불러오거나 내 내용으로 덮어쓸지 선택해 주세요.',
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

// ── CDK-R73-01: debounced tunnel auto-save to the PC workspace file ──

/** CDK-R73-01: idle time (ms) after the last edit before tunnel mode PUTs the PC file. */
export const TUNNEL_AUTO_SAVE_DEBOUNCE_MS = 1500;

export type TunnelAutoSaveSkipReason =
  | 'not-tunnel'
  | 'not-studio'
  | 'not-hydrated'
  | 'electron-workspace'
  | 'no-token'
  | 'conflict-open'
  | 'tab-conflict'
  | 'queue-busy'
  | 'status-blocked'
  | 'project-switched'
  | 'unchanged';

export type TunnelAutoSaveDecision =
  | { action: 'schedule'; delayMs: number; retry?: 'offline' }
  | { action: 'skip'; reason: TunnelAutoSaveSkipReason };

export interface TunnelAutoSaveInput {
  tunnelEmbed: boolean;
  screen: 'home' | 'studio';
  /** Draft hydration finished (the editor state is real, not the placeholder). */
  hydrated: boolean;
  /** Electron desktop workspace has its own recovery snapshot / Ctrl+S path. */
  electronWorkspace: boolean;
  hasToken: boolean;
  /** Draft↔PC selection banner (CDK-R72-01/73-02) is open. */
  draftConflictOpen: boolean;
  /** 409 stale-save banner (CDK-R72-04) is open. */
  saveConflictOpen: boolean;
  /** Another browser tab changed the local draft. */
  tabConflict: boolean;
  status: TunnelProjectSyncStatus;
  queuePending: number;
  /**
   * False when the editor switched to a different project (new project / another copy) than the
   * one the PC file baseline belongs to — auto-save must not silently overwrite a different project;
   * an explicit Ctrl+S still saves it. True when there is no PC baseline yet (404 → new file).
   */
  sameProjectAsPc: boolean;
  /** True when the current editor content hash differs from the PC-synced baseline. */
  contentChanged: boolean;
  /** CDK-R74-03: browser online state (`navigator.onLine !== false`). Omitted → assumed online. */
  online?: boolean;
  /** CDK-R74-03: consecutive offline retry attempt (0-based) → 5s → 15s → 60s backoff. */
  offlineRetryAttempt?: number;
}

/** CDK-R74-03: offline auto-save retry backoff schedule (5s → 15s → 60s) and attempt cap. */
export const TUNNEL_OFFLINE_RETRY_BACKOFF_MS = [5000, 15000, 60000] as const;
export const TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS = 5;

/** CDK-R74-03: delay for the given 0-based offline retry attempt (clamped to the last step). */
export function tunnelOfflineRetryDelayMs(attempt: number): number {
  const safe = typeof attempt === 'number' && Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  const index = Math.min(safe, TUNNEL_OFFLINE_RETRY_BACKOFF_MS.length - 1);
  return TUNNEL_OFFLINE_RETRY_BACKOFF_MS[index];
}

/**
 * CDK-R73-01 / CDK-R74-03: decides whether tunnel mode should schedule a debounced auto-save `PUT /api/project`.
 * Auto-save never runs while a conflict banner asks the user to choose a side, before the initial
 * PC load resolves, with an expired session token, or while an earlier save is still queued.
 * CDK-R74-03: an `offline` status is no longer a dead end — while the browser reports online the
 * auto-save retries with a 5s → 15s → 60s backoff (up to `TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS`).
 */
export function classifyTunnelAutoSave(input: TunnelAutoSaveInput): TunnelAutoSaveDecision {
  if (!input.tunnelEmbed) return { action: 'skip', reason: 'not-tunnel' };
  if (input.screen !== 'studio') return { action: 'skip', reason: 'not-studio' };
  if (!input.hydrated) return { action: 'skip', reason: 'not-hydrated' };
  if (input.electronWorkspace) return { action: 'skip', reason: 'electron-workspace' };
  if (!input.hasToken) return { action: 'skip', reason: 'no-token' };
  if (input.draftConflictOpen || input.saveConflictOpen) return { action: 'skip', reason: 'conflict-open' };
  if (input.tabConflict) return { action: 'skip', reason: 'tab-conflict' };
  if (input.queuePending > 0 || input.status === 'saving') return { action: 'skip', reason: 'queue-busy' };
  if (input.status === 'offline') {
    // CDK-R74-03: the network came back (or may have) — retry with exponential backoff instead of
    // staying blocked forever until a manual Ctrl+S / page reload.
    if (input.online === false) return { action: 'skip', reason: 'status-blocked' };
    const attempt =
      typeof input.offlineRetryAttempt === 'number' && Number.isFinite(input.offlineRetryAttempt) && input.offlineRetryAttempt > 0
        ? Math.floor(input.offlineRetryAttempt)
        : 0;
    if (attempt >= TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS) return { action: 'skip', reason: 'status-blocked' };
    return { action: 'schedule', delayMs: tunnelOfflineRetryDelayMs(attempt), retry: 'offline' };
  }
  if (
    input.status === 'idle' ||
    input.status === 'loading' ||
    input.status === 'unauthorized' ||
    input.status === 'conflict' ||
    input.status === 'too-large'
  ) {
    // Expired/too-large are explicit badge states: Ctrl+S stays available for a manual retry.
    return { action: 'skip', reason: 'status-blocked' };
  }
  // CDK-R73-01: never auto-overwrite a PC project with a different project loaded into the editor.
  if (!input.sameProjectAsPc) return { action: 'skip', reason: 'project-switched' };
  if (!input.contentChanged) return { action: 'skip', reason: 'unchanged' };
  return { action: 'schedule', delayMs: TUNNEL_AUTO_SAVE_DEBOUNCE_MS };
}

// ── CDK-R74-02: pagehide / hidden-tab keepalive PUT for small projects ──

/** CDK-R74-02: browsers cap `fetch(..., { keepalive: true })` bodies at 64 KiB. */
export const TUNNEL_KEEPALIVE_MAX_BYTES = 64 * 1024;

export type TunnelUnloadFlushSkipReason =
  | 'not-tunnel'
  | 'not-hydrated'
  | 'no-token'
  | 'conflict-open'
  | 'tab-conflict'
  | 'queue-busy'
  | 'status-blocked'
  | 'project-switched'
  | 'unchanged'
  | 'too-large';

export type TunnelUnloadFlushPlan =
  | { action: 'keepalive-put'; bodyBytes: number }
  | { action: 'draft-only'; reason: TunnelUnloadFlushSkipReason };

export interface TunnelUnloadFlushInput {
  tunnelEmbed: boolean;
  hydrated: boolean;
  hasToken: boolean;
  draftConflictOpen: boolean;
  saveConflictOpen: boolean;
  tabConflict: boolean;
  status: TunnelProjectSyncStatus;
  queuePending: number;
  sameProjectAsPc: boolean;
  contentChanged: boolean;
  /** UTF-8 byte length of the `PUT /api/project` body (`buildTunnelProjectSaveBody`). */
  bodyBytes: number;
}

/**
 * CDK-R74-02: decides what a `pagehide` / `visibilitychange(hidden)` flush sends in tunnel mode.
 * The 1.5s debounce may not have fired yet when the tab closes; a small project is pushed to the
 * PC file right away with `fetch(..., { keepalive: true })` so `codock.project.json` is not stale.
 * Larger projects (over the 64 KiB keepalive cap), conflict banners, queued saves or mid-load state
 * fall back to the localStorage draft only (the next load shows the recovery banner).
 */
export function planTunnelUnloadFlush(input: TunnelUnloadFlushInput): TunnelUnloadFlushPlan {
  if (!input.tunnelEmbed) return { action: 'draft-only', reason: 'not-tunnel' };
  if (!input.hydrated) return { action: 'draft-only', reason: 'not-hydrated' };
  if (!input.hasToken) return { action: 'draft-only', reason: 'no-token' };
  if (input.draftConflictOpen || input.saveConflictOpen) return { action: 'draft-only', reason: 'conflict-open' };
  if (input.tabConflict) return { action: 'draft-only', reason: 'tab-conflict' };
  if (input.queuePending > 0 || input.status === 'saving') return { action: 'draft-only', reason: 'queue-busy' };
  if (
    input.status === 'idle' ||
    input.status === 'loading' ||
    input.status === 'conflict' ||
    input.status === 'offline' ||
    input.status === 'unauthorized' ||
    input.status === 'too-large'
  ) {
    return { action: 'draft-only', reason: 'status-blocked' };
  }
  if (!input.sameProjectAsPc) return { action: 'draft-only', reason: 'project-switched' };
  if (!input.contentChanged) return { action: 'draft-only', reason: 'unchanged' };
  if (!(input.bodyBytes <= TUNNEL_KEEPALIVE_MAX_BYTES)) return { action: 'draft-only', reason: 'too-large' };
  return { action: 'keepalive-put', bodyBytes: input.bodyBytes };
}

// ── CDK-R75-01: cheap size lower bound so the unload flush can skip serialize + SHA-256 ──

/** Project string fields that dominate the `PUT /api/project` body size (Craft.js JSON, code, blocks). */
export const TUNNEL_UNLOAD_SIZE_HINT_FIELDS = [
  'uiJson',
  'widgetUiJson',
  'tsCode',
  'dartCode',
  'blocksXml',
  'customHtml',
  'customCss',
] as const;

/**
 * CDK-R75-01: a cheap **lower bound** of the UTF-8 byte length of `buildTunnelProjectSaveBody(project)`.
 * Sums the UTF-16 length of the large string fields only — no serialization, no hashing. Every JSON
 * string is emitted with at least its code-unit length (escapes only add characters; non-ASCII UTF-8
 * bytes are never fewer than the UTF-16 units), so a lower bound over 64 KiB proves the keepalive body
 * is too large without running the expensive `JSON.stringify` + SHA-256 on a tab hide/close.
 */
export function estimateTunnelProjectBodyLowerBoundBytes(project: unknown): number {
  if (!isPlainObject(project)) return 0;
  let bytes = 0;
  for (const key of TUNNEL_UNLOAD_SIZE_HINT_FIELDS) {
    const value = project[key];
    if (typeof value === 'string') bytes += value.length;
  }
  return bytes;
}

/**
 * CDK-R75-01: true only when the cheap lower bound already exceeds the 64 KiB keepalive cap — the
 * unload flush can then return draft-only `too-large` immediately (never reaching `keepalive-put`).
 */
export function isTunnelUnloadProjectTooLarge(
  project: unknown,
  maxBytes: number = TUNNEL_KEEPALIVE_MAX_BYTES,
): boolean {
  const max = typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes >= 0 ? maxBytes : TUNNEL_KEEPALIVE_MAX_BYTES;
  return estimateTunnelProjectBodyLowerBoundBytes(project) > max;
}

// ── CDK-R75-04: untouched 404 (new-project) content is not an edit ──

/**
 * CDK-R75-04: decides whether the current editor content counts as changed for tunnel auto-save.
 * - With a PC baseline (GET 200 / PUT 200): changed when the content hash differs from the baseline.
 * - In a 404 (`new-project`) folder the baseline is null; the content snapshot taken when the studio
 *   was entered (`newProjectSeed`) is the seed, so merely opening the studio (before any edit) does
 *   NOT auto-create `codock.project.json` — the first real edit does.
 */
export function resolveTunnelAutoSaveContentChanged(input: {
  baselineHash: string | null | undefined;
  newProjectSeed: unknown;
  /** CDK-R76-02: memoized 64-hex hash of `newProjectSeed` — avoids re-hashing the seed on every edit. */
  newProjectSeedHash?: string | null;
  currentHash: string;
}): boolean {
  if (typeof input.baselineHash === 'string') return input.currentHash !== input.baselineHash;
  if (typeof input.newProjectSeedHash === 'string' && /^[0-9a-f]{64}$/.test(input.newProjectSeedHash)) {
    return input.currentHash !== input.newProjectSeedHash;
  }
  if (input.newProjectSeed !== null && input.newProjectSeed !== undefined) {
    return input.currentHash !== computeTunnelProjectContentHash(input.newProjectSeed);
  }
  return true;
}

// ── CDK-R75-05: 「PC 파일 다시 확인」 GET /api/project re-check classification ──

export type TunnelPcRecheckOutcome = TunnelConflictReloadPcOutcome | 'unauthorized' | 'error';

/**
 * CDK-R75-05: maps a fresh `GET /api/project` answer during the 409 unreadable-file re-check to what
 * the editor should do: `apply-pc` (file is readable again → load it), `missing` (file deleted →
 * new-project), an `unreadable-*` reason (still broken → keep banner) or `unauthorized`/`error`.
 * The server tags its 413/500 read failures with `code` (`TOO_LARGE` / `INVALID_JSON` /
 * `NOT_PROJECT_OBJECT`). A 200 without a project object is also `unreadable-not-project-object`.
 */
export function classifyTunnelPcRecheck(input: {
  status: number | null | undefined;
  parsedOk?: boolean;
  errorCode?: string | null;
}): TunnelPcRecheckOutcome {
  const status = input.status;
  if (status === 200) return input.parsedOk === true ? 'apply-pc' : 'unreadable-not-project-object';
  if (status === 404) return 'missing';
  if (status === 413) return 'unreadable-too-large';
  if (status === 401 || status === 403) return 'unauthorized';
  const code = String(input.errorCode ?? '').trim().toUpperCase();
  if (status === 500) {
    if (code === 'TOO_LARGE') return 'unreadable-too-large';
    if (code === 'INVALID_JSON') return 'unreadable-invalid-json';
    if (code === 'NOT_PROJECT_OBJECT') return 'unreadable-not-project-object';
  }
  return 'error';
}

// ── CDK-R75-06: re-arm the offline retry after a new edit once the attempt cap is spent ──

/**
 * CDK-R75-06: returns the offline retry attempt that the auto-save effect should use. When the
 * backoff has spent `TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS` and the user made a new edit since the last
 * attempt (`editedSinceLastAttempt`), the counter restarts at 0 so the 5s → 15s → 60s backoff is
 * armed again. Without a new edit the exhausted state stays blocked (no endless polling).
 */
export function resolveTunnelOfflineRetryAttempt(input: {
  status: TunnelProjectSyncStatus;
  attempt: number;
  editedSinceLastAttempt: boolean;
}): number {
  const raw = input.attempt;
  const attempt = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS) : 0;
  if (input.status !== 'offline') return attempt;
  if (attempt < TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS) return attempt;
  return input.editedSinceLastAttempt === true ? 0 : attempt;
}

// ── CDK-R73-02: tunnel reload guard that also protects in-memory edits ──

export type TunnelReloadGuardKind = 'apply-pc' | 'draft-differs' | 'memory-differs';

export interface TunnelReloadGuardResult {
  kind: TunnelReloadGuardKind;
  /** Which side the reload guard keeps in the editor ('draft' | 'memory'), null when apply-pc. */
  preserve: 'draft' | 'memory' | null;
  draftConflict: TunnelDraftConflictResult;
  memoryHash: string | null;
  pcHash: string | null;
}

/**
 * CDK-R73-02: before a tunnel reload applies `GET /api/project` 200, compare BOTH the saved
 * browser draft and the current in-memory project (`latestProjectRef.current`) with the PC file.
 * Edits made inside the 400ms autosave debounce window exist only in memory; when they differ
 * from the PC file (and are not simply the untouched `initialProject` placeholder) the reload
 * must show the selection banner instead of replacing them with `setProject(loaded)`.
 */
export function classifyTunnelReloadGuard(params: {
  draftProject: unknown | null | undefined;
  inMemoryProject: unknown | null | undefined;
  pcProject: unknown | null | undefined;
  initialProject: unknown;
}): TunnelReloadGuardResult {
  const draftConflict = classifyTunnelDraftConflict(params.draftProject, params.pcProject);
  const pcHash = draftConflict.pcHash;
  const memoryHash = isPlainObject(params.inMemoryProject)
    ? computeTunnelProjectContentHash(params.inMemoryProject)
    : null;
  if (draftConflict.kind === 'different') {
    return { kind: 'draft-differs', preserve: 'draft', draftConflict, memoryHash, pcHash };
  }
  if (memoryHash !== null) {
    const initialHash = computeTunnelProjectContentHash(params.initialProject);
    if (memoryHash !== initialHash && memoryHash !== pcHash) {
      return { kind: 'memory-differs', preserve: 'memory', draftConflict, memoryHash, pcHash };
    }
  }
  return { kind: 'apply-pc', preserve: null, draftConflict, memoryHash, pcHash };
}

// ── CDK-R73-05: tunnel-mode storage copy + server save-error guidance ──

/**
 * CDK-R73-05: copy for a blocked browser storage. In tunnel embed mode the PC workspace file is
 * the source of truth, so the alarming generic error is replaced with a calm notice that explains
 * the local backup is skipped but the PC file still saves (automatically, plus Ctrl+S).
 */
export function tunnelStorageBlockedNotice(tunnelEmbed: boolean): string {
  if (tunnelEmbed) {
    return '브라우저 저장소를 쓸 수 없어 로컬 백업은 생략되지만, 편집 내용은 잠시 후 PC 파일에 자동 저장됩니다(Ctrl+S로 즉시 저장).';
  }
  return '브라우저 저장소에 접근할 수 없습니다.';
}

export interface TunnelServerErrorInfo {
  error: string | null;
  code: string | null;
}

/** CDK-R73-05: parses a non-2xx `PUT /api/project` JSON error body (`{ error, code? }`). */
export function parseTunnelProjectErrorBody(bodyText: string): TunnelServerErrorInfo {
  if (typeof bodyText !== 'string' || !bodyText.trim()) return { error: null, code: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return { error: null, code: null };
  }
  if (!isPlainObject(parsed)) return { error: null, code: null };
  const error = typeof parsed.error === 'string' && parsed.error.trim() ? parsed.error.trim() : null;
  const code = typeof parsed.code === 'string' && parsed.code.trim() ? parsed.code.trim() : null;
  return { error, code };
}

/** Removes anything that looks like a tunnel session token from text shown to the user. */
export function redactTunnelTokenText(text: string): string {
  return String(text ?? '').replace(/cdk_[0-9a-f]{8,}/gi, 'cdk_***');
}

/**
 * CDK-R73-05: clear Korean guidance for a failed `PUT /api/project` (server error body + HTTP
 * status). Known server errors are mapped to actionable copy; Korean validation messages from
 * `validateTunnelProjectPayload` pass through; unknown errors get a concrete next step.
 */
export function tunnelServerErrorDetail(status: number | null | undefined, bodyText?: string | null): string {
  if (status === 401 || status === 403) return tunnelProjectSyncBadge('unauthorized').title;
  if (status === 413) return tunnelProjectSyncBadge('too-large').title;
  const info = parseTunnelProjectErrorBody(typeof bodyText === 'string' ? bodyText : '');
  const raw = info.error ? redactTunnelTokenText(info.error) : '';
  if (raw) {
    if (/too large/i.test(raw)) return tunnelProjectSyncBadge('too-large').title;
    if (/content-type must be application\/json/i.test(raw)) {
      return 'PC 저장 요청 형식(Content-Type)이 올바르지 않아 저장하지 못했습니다. 편집기 새로고침 후 다시 시도해 주세요.';
    }
    if (/not a regular file/i.test(raw)) {
      return 'PC 작업 폴더의 codock.project.json이 일반 파일이 아니어서 저장하지 못했습니다(심볼릭 링크·폴더 등). 일반 파일로 바꾼 뒤 다시 시도해 주세요.';
    }
    if (/not valid JSON|not valid json/i.test(raw)) {
      return 'PC 작업 폴더의 codock.project.json이 올바른 JSON이 아니어서 불러오지 못했습니다. 백업으로 복구한 뒤 다시 저장해 주세요.';
    }
    if (/[가-힣]/.test(raw)) {
      return `PC에 저장하지 못했습니다: ${raw}`;
    }
  }
  return (
    tunnelProjectSyncBadge('error').title +
    ' PC의 디스크 공간·작업 폴더 권한을 확인한 뒤 다시 시도(Ctrl+S)해 주세요.'
  );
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
  /** CDK-R74-04: set when the PC file exists but could not be parsed (over 4MB / corrupt JSON). */
  unreadable?: TunnelConflictPcUnreadable | null;
}

/**
 * CDK-R72-04: parses the `409 Conflict` body returned by `PUT /api/project`
 * (`{ code: 'STALE', conflict: { exists, reason, etag, mtimeMs, project } }`).
 * Returns null when the body is not a conflict payload.
 * CDK-R74-04: also carries `conflict.unreadable` (`too-large` | `invalid-json`) when the PC file
 * exists but its content is `project: null`.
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
  const unreadable =
    conflict.unreadable === 'too-large' ||
    conflict.unreadable === 'invalid-json' ||
    conflict.unreadable === 'not-project-object'
      ? (conflict.unreadable as TunnelConflictPcUnreadable)
      : null;
  return {
    exists: conflict.exists === true,
    reason,
    etag,
    mtimeMs,
    project: isPlainObject(conflict.project) ? conflict.project : null,
    unreadable,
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
        title:
          '이 PC 폴더에는 아직 codock.project.json이 없습니다. 편집을 시작하면 잠시 후 PC 폴더에 자동 저장(생성)됩니다(Ctrl+S로 즉시 저장).',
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
        title:
          '내 PC 작업 폴더의 codock.project.json에 저장했습니다. 터널 모드에서는 편집을 멈추면 잠시 후 자동으로도 저장됩니다.',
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
      return '이 PC 폴더에는 아직 codock.project.json이 없습니다. 새 프로젝트를 만들고 편집하면 잠시 후 PC 폴더에 자동 저장됩니다(Ctrl+S로 즉시 저장).';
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
