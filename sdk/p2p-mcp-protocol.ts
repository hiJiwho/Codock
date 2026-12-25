/**
 * Codock Guest-Mode WebRTC P2P MCP Signaling Codec & Validator (Pure ES2022)
 *
 * Deterministic, side-effect-free signaling code encoder/decoder and payload
 * validator for serverless guest-mode WebRTC P2P connections.
 * Intentionally performs NO network calls and instantiates NO RTCPeerConnection.
 */

export const P2P_PROTOCOL_VERSION = 1 as const;
export const P2P_SIGNALING_PREFIX = 'codock-p2p:v1:';
export const P2P_MAX_CODE_BYTES = 16 * 1024;
export const P2P_MAX_PAYLOAD_JSON_BYTES = 12 * 1024;
export const P2P_MAX_SDP_BYTES = 8 * 1024;
export const P2P_MAX_SDP_LINES = 128;
export const P2P_MAX_SDP_LINE_LENGTH = 1024;
export const P2P_MAX_ICE_CANDIDATES = 32;
export const P2P_MAX_ICE_CANDIDATE_LENGTH = 512;
export const P2P_MIN_TTL_MS = 10_000;
export const P2P_DEFAULT_TTL_MS = 5 * 60_000;
export const P2P_MAX_TTL_MS = 30 * 60_000;
export const P2P_MAX_CLOCK_SKEW_MS = 60_000;

export const P2P_SESSION_ID_RE = /^[a-z0-9][a-z0-9_-]{7,63}$/;
export const P2P_NONCE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;
const SDP_FORBIDDEN_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const PRINTABLE_ASCII_RE = /^[\x20-\x7e]+$/;
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const SDP_DATACHANNEL_MEDIA_RE = /^m=application \d{1,5} UDP\/DTLS\/SCTP webrtc-datachannel$/;
const SDP_ICE_UFRAG_RE = /^a=ice-ufrag:[A-Za-z0-9+/]{4,256}$/;
const SDP_ICE_PWD_RE = /^a=ice-pwd:[A-Za-z0-9+/]{22,256}$/;
const SDP_FINGERPRINT_RE = /^a=fingerprint:sha-(?:256|384|512) (?:[0-9A-Fa-f]{2}:){31,63}[0-9A-Fa-f]{2}$/;
const ICE_CANDIDATE_SYNTAX_RE =
  /^candidate:[A-Za-z0-9+/]{1,32} [12] (?:udp|tcp|UDP|TCP) \d{1,10} [A-Za-z0-9.:_-]{1,255} \d{1,5} typ (?:host|srflx|prflx|relay)(?: .*)?$/;
const ICE_SDP_MID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const P2P_FORBIDDEN_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

const ALLOWED_PAYLOAD_KEYS = new Set([
  'v',
  'role',
  'sessionId',
  'nonce',
  'createdAt',
  'expiresAt',
  'origin',
  'sdp',
  'iceCandidates',
]);

const ALLOWED_ICE_KEYS = new Set(['candidate', 'sdpMid', 'sdpMLineIndex']);

export type P2pSignalRole = 'offer' | 'answer';

export interface P2pIceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface P2pSignalingPayload {
  v: typeof P2P_PROTOCOL_VERSION;
  role: P2pSignalRole;
  sessionId: string;
  nonce: string;
  createdAt: number;
  expiresAt: number;
  origin?: string;
  sdp: string;
  iceCandidates: P2pIceCandidate[];
}

export interface P2pCodecOptions {
  nowMs?: number;
  maxClockSkewMs?: number;
  allowedOrigins?: readonly string[];
}

export type P2pValidationResult =
  | { ok: true; payload: P2pSignalingPayload }
  | { ok: false; error: string };

export type P2pEncodeResult =
  | { ok: true; code: string; byteLength: number }
  | { ok: false; error: string };

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasForbiddenOwnKey(obj: Record<string, unknown>): boolean {
  for (const key of Object.keys(obj)) {
    if (P2P_FORBIDDEN_KEYS.has(key)) return true;
  }
  return false;
}

/**
 * Linear-time RFC 8259 JSON key scanner that rejects duplicate object keys
 * (including Unicode-escaped duplicates like "\u006f" vs "o") at any nesting depth.
 */
function hasDuplicateJsonKeys(jsonText: string): boolean {
  type Container = { kind: 'object'; keys: Set<string>; expectKey: boolean } | { kind: 'array' };
  const stack: Container[] = [];
  let i = 0;
  const len = jsonText.length;

  const skipWs = () => {
    while (i < len) {
      const ch = jsonText.charCodeAt(i);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        i += 1;
      } else {
        break;
      }
    }
  };

  while (i < len) {
    skipWs();
    if (i >= len) break;
    const ch = jsonText[i];

    if (ch === '{') {
      stack.push({ kind: 'object', keys: new Set<string>(), expectKey: true });
      i += 1;
      continue;
    }
    if (ch === '[') {
      stack.push({ kind: 'array' });
      i += 1;
      continue;
    }
    if (ch === '}' || ch === ']') {
      stack.pop();
      i += 1;
      continue;
    }
    if (ch === ',') {
      const top = stack[stack.length - 1];
      if (top && top.kind === 'object') {
        top.expectKey = true;
      }
      i += 1;
      continue;
    }
    if (ch === ':') {
      const top = stack[stack.length - 1];
      if (top && top.kind === 'object') {
        top.expectKey = false;
      }
      i += 1;
      continue;
    }
    if (ch === '"') {
      const start = i;
      i += 1;
      while (i < len) {
        const c = jsonText[i];
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      const top = stack[stack.length - 1];
      if (top && top.kind === 'object' && top.expectKey) {
        let decodedKey: string;
        try {
          decodedKey = JSON.parse(jsonText.slice(start, i)) as string;
        } catch {
          return false;
        }
        if (top.keys.has(decodedKey)) {
          return true;
        }
        top.keys.add(decodedKey);
        top.expectKey = false;
      }
      continue;
    }

    // Primitive literal (number, true, false, null)
    while (i < len) {
      const c = jsonText[i];
      if (c === ',' || c === '}' || c === ']' || c === ':' || c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        break;
      }
      i += 1;
    }
  }
  return false;
}

function encodeBase64UrlBytes(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      alphabet[(n >>> 18) & 63] +
      alphabet[(n >>> 12) & 63] +
      alphabet[(n >>> 6) & 63] +
      alphabet[n & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += alphabet[(n >>> 18) & 63] + alphabet[(n >>> 12) & 63];
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out +=
      alphabet[(n >>> 18) & 63] +
      alphabet[(n >>> 12) & 63] +
      alphabet[(n >>> 6) & 63];
  }
  return out;
}

const B64URL_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (let i = 0; i < alphabet.length; i += 1) {
    table[alphabet.charCodeAt(i)] = i;
  }
  return table;
})();

function decodeBase64UrlBytes(encoded: string): Uint8Array | null {
  if (!encoded || encoded.length % 4 === 1 || !BASE64URL_RE.test(encoded)) {
    return null;
  }
  const outLen = Math.floor((encoded.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  let i = 0;
  for (; i + 3 < encoded.length; i += 4) {
    const a = B64URL_LOOKUP[encoded.charCodeAt(i)];
    const b = B64URL_LOOKUP[encoded.charCodeAt(i + 1)];
    const c = B64URL_LOOKUP[encoded.charCodeAt(i + 2)];
    const d = B64URL_LOOKUP[encoded.charCodeAt(i + 3)];
    if (a < 0 || b < 0 || c < 0 || d < 0) return null;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    out[outIdx++] = (n >>> 16) & 0xff;
    out[outIdx++] = (n >>> 8) & 0xff;
    out[outIdx++] = n & 0xff;
  }
  const rem = encoded.length - i;
  if (rem === 2) {
    const a = B64URL_LOOKUP[encoded.charCodeAt(i)];
    const b = B64URL_LOOKUP[encoded.charCodeAt(i + 1)];
    if (a < 0 || b < 0) return null;
    // CDK-R48-01: reject non-canonical trailing bits (low 4 bits must be 0)
    if ((b & 0x0f) !== 0) return null;
    const n = (a << 18) | (b << 12);
    out[outIdx++] = (n >>> 16) & 0xff;
  } else if (rem === 3) {
    const a = B64URL_LOOKUP[encoded.charCodeAt(i)];
    const b = B64URL_LOOKUP[encoded.charCodeAt(i + 1)];
    const c = B64URL_LOOKUP[encoded.charCodeAt(i + 2)];
    if (a < 0 || b < 0 || c < 0) return null;
    // CDK-R48-01: reject non-canonical trailing bits (low 2 bits must be 0)
    if ((c & 0x03) !== 0) return null;
    const n = (a << 18) | (b << 12) | (c << 6);
    out[outIdx++] = (n >>> 16) & 0xff;
    out[outIdx++] = (n >>> 8) & 0xff;
  }
  return out;
}

export function canonicalizeP2pOrigin(
  raw: string,
): { ok: true; origin: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'origin must be a string' };
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed !== raw || CONTROL_CHAR_RE.test(trimmed)) {
    return { ok: false, error: 'origin contains invalid whitespace or control characters' };
  }
  if (trimmed.includes('@')) {
    return { ok: false, error: 'origin must not include credentials' };
  }
  if (trimmed.includes('?') || trimmed.includes('#')) {
    return { ok: false, error: 'origin must not include query or fragment' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'origin is not a valid URL' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'origin must not include credentials' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: 'origin must not include query or fragment' };
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return { ok: false, error: 'origin must not include a path' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host.endsWith('.')) {
    return { ok: false, error: 'origin hostname must not end with a trailing dot' };
  }
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    return { ok: false, error: 'origin must use https: (or loopback http:)' };
  }
  if (!parsed.origin || parsed.origin === 'null') {
    return { ok: false, error: 'origin cannot be opaque/null' };
  }
  return { ok: true, origin: parsed.origin };
}

export function validateSdpStructure(
  sdp: string,
  role: P2pSignalRole,
): { ok: true } | { ok: false; error: string } {
  if (typeof sdp !== 'string' || !sdp.trim()) {
    return { ok: false, error: 'sdp must be a non-empty string' };
  }
  if (utf8ByteLength(sdp) > P2P_MAX_SDP_BYTES) {
    return { ok: false, error: `sdp exceeds max ${P2P_MAX_SDP_BYTES} bytes` };
  }
  if (SDP_FORBIDDEN_CHAR_RE.test(sdp) || /\r(?!\n)/.test(sdp) || LONE_SURROGATE_RE.test(sdp)) {
    return { ok: false, error: 'sdp contains forbidden control characters' };
  }

  let normalized = sdp.replace(/\r\n/g, '\n');
  if (normalized.endsWith('\n')) {
    normalized = normalized.slice(0, -1);
  }
  const lines = normalized.split('\n');
  if (lines.length < 6) {
    return { ok: false, error: 'sdp is structurally incomplete' };
  }
  if (lines.length > P2P_MAX_SDP_LINES) {
    return { ok: false, error: `sdp exceeds max ${P2P_MAX_SDP_LINES} lines` };
  }
  if (lines[0] !== 'v=0') {
    return { ok: false, error: 'sdp must start with v=0' };
  }

  let versionCount = 0;
  let originCount = 0;
  let sessionCount = 0;
  let timingCount = 0;
  let mediaCount = 0;
  let setupCount = 0;
  let hasIceUfrag = false;
  let hasIcePwd = false;
  let hasFingerprint = false;

  for (const line of lines) {
    if (line.length === 0) {
      return { ok: false, error: 'sdp must not contain empty lines' };
    }
    if (line.length > P2P_MAX_SDP_LINE_LENGTH) {
      return { ok: false, error: `sdp line exceeds max ${P2P_MAX_SDP_LINE_LENGTH} characters` };
    }
    if (!PRINTABLE_ASCII_RE.test(line)) {
      return { ok: false, error: 'sdp must contain only printable ASCII characters' };
    }
    if (!/^[a-z]=/.test(line)) {
      return { ok: false, error: 'sdp contains malformed line prefix' };
    }
    if (line.startsWith('v=')) {
      if (line !== 'v=0' || mediaCount > 0) {
        return { ok: false, error: 'sdp contains invalid or misplaced v= line' };
      }
      versionCount += 1;
    } else if (line.startsWith('o=')) {
      if (mediaCount > 0) return { ok: false, error: 'sdp session line o= must precede m=' };
      originCount += 1;
    } else if (line.startsWith('s=')) {
      if (mediaCount > 0) return { ok: false, error: 'sdp session line s= must precede m=' };
      sessionCount += 1;
    } else if (line.startsWith('t=')) {
      if (mediaCount > 0) return { ok: false, error: 'sdp session line t= must precede m=' };
      timingCount += 1;
    } else if (line.startsWith('m=')) {
      if (!SDP_DATACHANNEL_MEDIA_RE.test(line)) {
        return { ok: false, error: 'sdp must declare a single webrtc-datachannel application media section' };
      }
      mediaCount += 1;
    } else if (line.startsWith('a=ice-ufrag:')) {
      if (!SDP_ICE_UFRAG_RE.test(line)) {
        return { ok: false, error: 'sdp contains invalid a=ice-ufrag attribute' };
      }
      hasIceUfrag = true;
    } else if (line.startsWith('a=ice-pwd:')) {
      if (!SDP_ICE_PWD_RE.test(line)) {
        return { ok: false, error: 'sdp contains invalid a=ice-pwd attribute' };
      }
      hasIcePwd = true;
    } else if (line.startsWith('a=fingerprint:')) {
      if (!SDP_FINGERPRINT_RE.test(line)) {
        return { ok: false, error: 'sdp contains invalid a=fingerprint attribute' };
      }
      hasFingerprint = true;
    } else if (line.startsWith('a=setup:')) {
      const setupVal = line.slice('a=setup:'.length);
      if (setupVal !== 'actpass' && setupVal !== 'active' && setupVal !== 'passive') {
        return { ok: false, error: 'sdp contains invalid a=setup value' };
      }
      if (role === 'answer' && setupVal === 'actpass') {
        return { ok: false, error: 'answer sdp must not specify a=setup:actpass' };
      }
      setupCount += 1;
    }
  }

  if (versionCount !== 1 || originCount !== 1 || sessionCount !== 1 || timingCount !== 1 || mediaCount !== 1) {
    return { ok: false, error: 'sdp missing or duplicated required session/media sections (v=0, o=, s=, t=, m=application)' };
  }
  if (setupCount !== 1) {
    return { ok: false, error: 'sdp must contain exactly one a=setup attribute' };
  }
  if (!hasIceUfrag || !hasIcePwd || !hasFingerprint) {
    return { ok: false, error: 'sdp missing required ICE/DTLS attributes (ice-ufrag, ice-pwd, fingerprint)' };
  }

  return { ok: true };
}

export function validateP2pSignalingPayload(
  input: unknown,
  opts?: P2pCodecOptions | null,
): P2pValidationResult {
  const safeOpts: P2pCodecOptions = opts && typeof opts === 'object' ? opts : {};
  if (!isPlainRecord(input)) {
    return { ok: false, error: 'payload must be a plain object' };
  }
  if (hasForbiddenOwnKey(input)) {
    return { ok: false, error: 'payload contains forbidden prototype key' };
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED_PAYLOAD_KEYS.has(key)) {
      return { ok: false, error: `payload contains unsupported field: ${key}` };
    }
  }

  if (input.v !== P2P_PROTOCOL_VERSION) {
    return { ok: false, error: `unsupported protocol version: expected ${P2P_PROTOCOL_VERSION}` };
  }
  if (input.role !== 'offer' && input.role !== 'answer') {
    return { ok: false, error: 'role must be "offer" or "answer"' };
  }
  if (typeof input.sessionId !== 'string' || !P2P_SESSION_ID_RE.test(input.sessionId)) {
    return { ok: false, error: 'sessionId has invalid format' };
  }
  if (typeof input.nonce !== 'string' || !P2P_NONCE_RE.test(input.nonce)) {
    return { ok: false, error: 'nonce has invalid format' };
  }
  if (
    typeof input.createdAt !== 'number' ||
    !Number.isSafeInteger(input.createdAt) ||
    input.createdAt <= 0
  ) {
    return { ok: false, error: 'createdAt must be a positive integer epoch ms' };
  }
  if (
    typeof input.expiresAt !== 'number' ||
    !Number.isSafeInteger(input.expiresAt) ||
    input.expiresAt <= input.createdAt
  ) {
    return { ok: false, error: 'expiresAt must be an integer greater than createdAt' };
  }

  const ttlMs = input.expiresAt - input.createdAt;
  if (ttlMs < P2P_MIN_TTL_MS || ttlMs > P2P_MAX_TTL_MS) {
    return {
      ok: false,
      error: `payload TTL must be between ${P2P_MIN_TTL_MS}ms and ${P2P_MAX_TTL_MS}ms`,
    };
  }

  const nowMs = safeOpts.nowMs ?? Date.now();
  const maxSkewMs = safeOpts.maxClockSkewMs ?? P2P_MAX_CLOCK_SKEW_MS;
  if (
    !Number.isFinite(nowMs) ||
    !Number.isFinite(maxSkewMs) ||
    maxSkewMs < 0 ||
    maxSkewMs > P2P_MAX_CLOCK_SKEW_MS
  ) {
    return { ok: false, error: 'invalid clock validation options' };
  }
  if (input.createdAt > nowMs + maxSkewMs) {
    return { ok: false, error: 'payload createdAt exceeds allowed future clock skew' };
  }
  if (input.expiresAt < nowMs - maxSkewMs) {
    return { ok: false, error: 'payload has expired' };
  }

  let canonicalOrigin: string | undefined;
  if (input.origin !== undefined) {
    if (typeof input.origin !== 'string') {
      return { ok: false, error: 'origin must be a string' };
    }
    const originRes = canonicalizeP2pOrigin(input.origin);
    if (!originRes.ok) {
      return { ok: false, error: originRes.error };
    }
    canonicalOrigin = originRes.origin;
  }

  if (safeOpts.allowedOrigins && safeOpts.allowedOrigins.length > 0) {
    const allowSet = new Set<string>();
    for (const candidateOrigin of safeOpts.allowedOrigins) {
      const normalized = canonicalizeP2pOrigin(candidateOrigin);
      if (!normalized.ok) {
        return { ok: false, error: 'invalid allowedOrigins option' };
      }
      allowSet.add(normalized.origin);
    }
    if (!canonicalOrigin || !allowSet.has(canonicalOrigin)) {
      return { ok: false, error: 'payload origin is not in allowedOrigins' };
    }
  }

  if (typeof input.sdp !== 'string') {
    return { ok: false, error: 'sdp must be a string' };
  }
  const sdpCheck = validateSdpStructure(input.sdp, input.role);
  if (!sdpCheck.ok) {
    return { ok: false, error: sdpCheck.error };
  }

  if (!Array.isArray(input.iceCandidates)) {
    return { ok: false, error: 'iceCandidates must be an array' };
  }
  if (input.iceCandidates.length > P2P_MAX_ICE_CANDIDATES) {
    return { ok: false, error: `iceCandidates exceeds max ${P2P_MAX_ICE_CANDIDATES}` };
  }

  const normalizedIce: P2pIceCandidate[] = [];
  for (const rawIce of input.iceCandidates) {
    if (!isPlainRecord(rawIce) || hasForbiddenOwnKey(rawIce)) {
      return { ok: false, error: 'iceCandidate must be a safe plain object' };
    }
    for (const k of Object.keys(rawIce)) {
      if (!ALLOWED_ICE_KEYS.has(k)) {
        return { ok: false, error: `iceCandidate contains unsupported field: ${k}` };
      }
    }
    if (
      typeof rawIce.candidate !== 'string' ||
      rawIce.candidate.length > P2P_MAX_ICE_CANDIDATE_LENGTH ||
      !PRINTABLE_ASCII_RE.test(rawIce.candidate) ||
      LONE_SURROGATE_RE.test(rawIce.candidate) ||
      !ICE_CANDIDATE_SYNTAX_RE.test(rawIce.candidate)
    ) {
      return { ok: false, error: 'iceCandidate.candidate is invalid' };
    }
    let sdpMid: string | null | undefined;
    if (rawIce.sdpMid !== undefined && rawIce.sdpMid !== null) {
      if (
        typeof rawIce.sdpMid !== 'string' ||
        LONE_SURROGATE_RE.test(rawIce.sdpMid) ||
        !ICE_SDP_MID_RE.test(rawIce.sdpMid)
      ) {
        return { ok: false, error: 'iceCandidate.sdpMid is invalid' };
      }
      sdpMid = rawIce.sdpMid;
    } else if (rawIce.sdpMid === null) {
      sdpMid = null;
    }
    let sdpMLineIndex: number | null | undefined;
    if (rawIce.sdpMLineIndex !== undefined && rawIce.sdpMLineIndex !== null) {
      if (
        typeof rawIce.sdpMLineIndex !== 'number' ||
        !Number.isInteger(rawIce.sdpMLineIndex) ||
        rawIce.sdpMLineIndex < 0 ||
        rawIce.sdpMLineIndex > 64
      ) {
        return { ok: false, error: 'iceCandidate.sdpMLineIndex is invalid' };
      }
      sdpMLineIndex = rawIce.sdpMLineIndex;
    } else if (rawIce.sdpMLineIndex === null) {
      sdpMLineIndex = null;
    }
    const entry: P2pIceCandidate = { candidate: rawIce.candidate };
    if (sdpMid !== undefined) entry.sdpMid = sdpMid;
    if (sdpMLineIndex !== undefined) entry.sdpMLineIndex = sdpMLineIndex;
    normalizedIce.push(entry);
  }

  const payload: P2pSignalingPayload = {
    v: P2P_PROTOCOL_VERSION,
    role: input.role,
    sessionId: input.sessionId,
    nonce: input.nonce,
    createdAt: input.createdAt,
    expiresAt: input.expiresAt,
    ...(canonicalOrigin ? { origin: canonicalOrigin } : {}),
    sdp: input.sdp,
    iceCandidates: normalizedIce,
  };

  return { ok: true, payload };
}

export function encodeP2pSignalingCode(
  payload: P2pSignalingPayload,
  opts?: P2pCodecOptions | null,
): P2pEncodeResult {
  const validated = validateP2pSignalingPayload(payload, opts);
  if (!validated.ok) {
    return validated;
  }
  const json = JSON.stringify(validated.payload);
  const jsonBytes = utf8Encoder.encode(json);
  if (jsonBytes.byteLength > P2P_MAX_PAYLOAD_JSON_BYTES) {
    return {
      ok: false,
      error: `serialized payload exceeds max ${P2P_MAX_PAYLOAD_JSON_BYTES} bytes`,
    };
  }
  const code = `${P2P_SIGNALING_PREFIX}${encodeBase64UrlBytes(jsonBytes)}`;
  const codeByteLength = utf8ByteLength(code);
  if (codeByteLength > P2P_MAX_CODE_BYTES) {
    return { ok: false, error: `signaling code exceeds max ${P2P_MAX_CODE_BYTES} bytes` };
  }
  return { ok: true, code, byteLength: codeByteLength };
}

export function decodeP2pSignalingCode(
  code: string,
  opts?: P2pCodecOptions | null,
): P2pValidationResult {
  if (typeof code !== 'string') {
    return { ok: false, error: 'signaling code must be a string' };
  }
  // CDK-R48-01: enforce raw length cap before trim() to prevent oversized whitespace DoS
  if (code.length > P2P_MAX_CODE_BYTES) {
    return { ok: false, error: `signaling code exceeds max ${P2P_MAX_CODE_BYTES} bytes` };
  }
  const trimmed = code.trim();
  if (!trimmed.startsWith(P2P_SIGNALING_PREFIX)) {
    return { ok: false, error: `signaling code must start with ${P2P_SIGNALING_PREFIX}` };
  }
  if (utf8ByteLength(trimmed) > P2P_MAX_CODE_BYTES) {
    return { ok: false, error: `signaling code exceeds max ${P2P_MAX_CODE_BYTES} bytes` };
  }
  const encodedBody = trimmed.slice(P2P_SIGNALING_PREFIX.length);
  const decodedBytes = decodeBase64UrlBytes(encodedBody);
  if (!decodedBytes) {
    return { ok: false, error: 'signaling code contains invalid base64url payload' };
  }
  if (decodedBytes.byteLength > P2P_MAX_PAYLOAD_JSON_BYTES) {
    return {
      ok: false,
      error: `decoded JSON payload exceeds max ${P2P_MAX_PAYLOAD_JSON_BYTES} bytes`,
    };
  }
  let jsonText: string;
  try {
    jsonText = utf8Decoder.decode(decodedBytes);
  } catch {
    return { ok: false, error: 'signaling code payload is not valid UTF-8' };
  }
  if (hasDuplicateJsonKeys(jsonText)) {
    return { ok: false, error: 'signaling code JSON contains duplicate keys' };
  }
  let parsed: unknown;
  try {
    let sawForbiddenKey = false;
    parsed = JSON.parse(jsonText, (key, value) => {
      if (key && P2P_FORBIDDEN_KEYS.has(key)) {
        sawForbiddenKey = true;
      }
      return value;
    });
    if (sawForbiddenKey) {
      return { ok: false, error: 'signaling code JSON contains forbidden prototype key' };
    }
  } catch {
    return { ok: false, error: 'signaling code payload is not valid JSON' };
  }
  return validateP2pSignalingPayload(parsed, opts);
}
