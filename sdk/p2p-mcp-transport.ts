/**
 * Codock Guest-Mode WebRTC P2P MCP Signaling & DataChannel JSON-RPC 2.0 Transport (Pure ES2022)
 *
 * Serverless, login-free WebRTC P2P transport shared by Web and Electron renderers
 * and unit-testable in Node via dependency-injected RTCPeerConnection factories.
 * Every outgoing and incoming signaling code MUST pass sdk/p2p-mcp-protocol.ts validation.
 */

import {
  P2P_DEFAULT_TTL_MS,
  P2P_MIN_TTL_MS,
  P2P_MAX_TTL_MS,
  P2P_MAX_CLOCK_SKEW_MS,
  P2P_FORBIDDEN_KEYS,
  P2P_MAX_ICE_CANDIDATES,
  P2P_PROTOCOL_VERSION,
  canonicalizeP2pOrigin,
  decodeP2pSignalingCode,
  encodeP2pSignalingCode,
  scanJsonDuplicateOrTooDeep,
  type P2pCodecOptions,
  type P2pIceCandidate,
  type P2pSignalRole,
  type P2pSignalingPayload,
} from './p2p-mcp-protocol';

export const P2P_DATACHANNEL_LABEL = 'codock-mcp';
export const P2P_DEFAULT_ICE_GATHER_TIMEOUT_MS = 3_000;
export const P2P_DEFAULT_RPC_TIMEOUT_MS = 15_000;
export const P2P_MAX_RPC_TIMEOUT_MS = 60_000;
export const P2P_MAX_RPC_MESSAGE_BYTES = 64 * 1024;
export const P2P_MAX_PENDING_REQUESTS = 32;
export const P2P_MAX_BUFFERED_AMOUNT = 1024 * 1024;
export const P2P_MAX_RPC_ID_LENGTH = 128;
export const P2P_MAX_RPC_NUMERIC_ID = Number.MAX_SAFE_INTEGER;
export const P2P_MAX_RPC_METHOD_LENGTH = 128;
export const P2P_MAX_MESSAGES_PER_SEC = 30;
export const P2P_MAX_INVALID_MESSAGES_PER_SEC = 10;
export const P2P_MAX_CONCURRENT_INBOUND_REQUESTS = 8;
export const P2P_MAX_SEEN_NONCES = 256;
export const P2P_MAX_GUEST_SNAPSHOT_BYTES = 56 * 1024;

export const P2P_DEFAULT_ICE_SERVERS: ReadonlyArray<{ urls: string | string[] }> = [
  { urls: 'stun:stun.l.google.com:19302' },
];

const ALLOWED_ICE_URL_SCHEME_RE = /^(?:stuns?|turns?):/i;

export type P2pConnectionState =
  | 'idle'
  | 'creating-offer'
  | 'awaiting-answer'
  | 'creating-answer'
  | 'connecting'
  | 'connected'
  | 'failed'
  | 'closed';

export interface P2pRtcSessionDescriptionLike {
  type: 'offer' | 'answer';
  sdp?: string;
}

export interface P2pRtcIceCandidateLike {
  candidate?: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface P2pDataChannelLike {
  label: string;
  readyState: string;
  bufferedAmount?: number;
  onopen: ((ev?: unknown) => void) | null;
  onclose: ((ev?: unknown) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface P2pPeerConnectionLike {
  iceGatheringState: string;
  connectionState?: string;
  iceConnectionState?: string;
  localDescription?: P2pRtcSessionDescriptionLike | null;
  onicecandidate: ((ev: { candidate: P2pRtcIceCandidateLike | null }) => void) | null;
  onicegatheringstatechange?: ((ev?: unknown) => void) | null;
  onconnectionstatechange?: ((ev?: unknown) => void) | null;
  oniceconnectionstatechange?: ((ev?: unknown) => void) | null;
  ondatachannel: ((ev: { channel: P2pDataChannelLike }) => void) | null;
  createDataChannel(label: string, init?: { ordered?: boolean }): P2pDataChannelLike;
  createOffer(): Promise<P2pRtcSessionDescriptionLike>;
  createAnswer(): Promise<P2pRtcSessionDescriptionLike>;
  setLocalDescription(desc: P2pRtcSessionDescriptionLike): Promise<void>;
  setRemoteDescription(desc: P2pRtcSessionDescriptionLike): Promise<void>;
  addIceCandidate(candidate: P2pRtcIceCandidateLike): Promise<void>;
  close(): void;
}

export interface P2pRtcConfigurationLike {
  iceServers?: ReadonlyArray<{ urls: string | string[] }>;
}

export type P2pPeerConnectionFactory = (config: P2pRtcConfigurationLike) => P2pPeerConnectionLike;

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: JsonRpcId;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: JsonRpcId;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

export type P2pMcpRequestHandler = (
  method: string,
  params: Record<string, unknown>,
) => Promise<unknown> | unknown;

export interface P2pMcpSessionOptions {
  createPeerConnection?: P2pPeerConnectionFactory;
  iceServers?: ReadonlyArray<{ urls: string | string[] }>;
  iceGatherTimeoutMs?: number;
  ttlMs?: number;
  origin?: string;
  codecOptions?: P2pCodecOptions;
  now?: () => number;
  maxMessagesPerSecond?: number;
  maxInvalidMessagesPerSecond?: number;
  maxConcurrentInboundRequests?: number;
  onStateChange?: (state: P2pConnectionState, detail?: string) => void;
  onLog?: (message: string) => void;
  requestHandler?: P2pMcpRequestHandler;
}

export interface P2pOfferResult {
  ok: true;
  code: string;
  sessionId: string;
  expiresAt: number;
  iceCandidateCount: number;
}

export interface P2pAnswerResult {
  ok: true;
  code: string;
  sessionId: string;
  expiresAt: number;
  iceCandidateCount: number;
}

export interface P2pErrorResult {
  ok: false;
  error: string;
}

export type P2pSessionActionResult<T> = T | P2pErrorResult;

export interface GuestProjectSnapshot {
  id: string;
  name: string;
  version?: string;
  projectKind?: string;
  uiJson?: string;
  tsCode?: string;
  dartCode?: string;
  customHtml?: string;
  customCss?: string;
}

export class P2pGuestMcpError extends Error {
  public readonly code: number;
  constructor(message: string, code = -32000) {
    super(message);
    this.name = 'P2pGuestMcpError';
    this.code = code;
  }
}

const utf8Encoder = new TextEncoder();

function exceedsUtf8ByteCap(str: string, maxBytes: number): boolean {
  if (str.length > maxBytes) return true;
  return utf8Encoder.encode(str).byteLength > maxBytes;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function getCryptoRandomBytes(byteLen: number): Uint8Array {
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('안전한 난수 생성기(crypto.getRandomValues)를 사용할 수 없습니다.');
  }
  const bytes = new Uint8Array(byteLen);
  cryptoObj.getRandomValues(bytes);
  return bytes;
}

function randomBase64Url(charLen: number): string {
  const bytes = getCryptoRandomBytes(charLen);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += alphabet[bytes[i] & 63];
  }
  return out;
}

export function generateP2pSessionId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  // Rejection sampling (252 = 36 * 7) eliminates modulo bias
  let suffix = '';
  while (suffix.length < 12) {
    const bytes = getCryptoRandomBytes(16);
    for (let i = 0; i < bytes.length && suffix.length < 12; i += 1) {
      if (bytes[i] < 252) {
        suffix += chars[bytes[i] % 36];
      }
    }
  }
  return `sess_${suffix}`;
}

export function generateP2pNonce(): string {
  return randomBase64Url(24);
}

function validateIceServers(iceServers: ReadonlyArray<{ urls: string | string[] }>): void {
  for (const server of iceServers) {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    if (urls.length === 0) {
      throw new Error('ICE server entry must include at least one URL');
    }
    for (const url of urls) {
      if (typeof url !== 'string' || !ALLOWED_ICE_URL_SCHEME_RE.test(url.trim())) {
        throw new Error(`Unsupported ICE server URL scheme: ${String(url)}`);
      }
    }
  }
}

export function defaultCreatePeerConnection(
  config: P2pRtcConfigurationLike,
): P2pPeerConnectionLike {
  const ctor = (globalThis as { RTCPeerConnection?: new (cfg?: P2pRtcConfigurationLike) => P2pPeerConnectionLike })
    .RTCPeerConnection;
  if (typeof ctor !== 'function') {
    throw new Error('이 환경에서는 WebRTC(RTCPeerConnection)를 사용할 수 없습니다.');
  }
  return new ctor(config);
}

export function inspectP2pSignalingCode(
  code: string,
  opts?: P2pCodecOptions,
): { ok: true; payload: P2pSignalingPayload; role: P2pSignalRole } | P2pErrorResult {
  const decoded = decodeP2pSignalingCode(code, opts);
  if (!decoded.ok) {
    return { ok: false, error: decoded.error };
  }
  return { ok: true, payload: decoded.payload, role: decoded.payload.role };
}

export type ParsedRpcMessage =
  | { kind: 'request'; request: JsonRpcRequest; hasId: boolean; normalizedId: JsonRpcId }
  | { kind: 'response'; response: JsonRpcResponse }
  | { kind: 'error'; id: JsonRpcId; code: number; message: string };

function hasForbiddenKeyDeep(value: unknown, depth = 0): boolean {
  if (depth > 32 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasForbiddenKeyDeep(item, depth + 1)) return true;
    }
    return false;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (P2P_FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeyDeep((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

export function parseP2pJsonRpcMessage(raw: string): ParsedRpcMessage {
  if (typeof raw !== 'string') {
    return { kind: 'error', id: null, code: -32700, message: 'Parse error' };
  }
  if (exceedsUtf8ByteCap(raw, P2P_MAX_RPC_MESSAGE_BYTES)) {
    return {
      kind: 'error',
      id: null,
      code: -32600,
      message: `Message exceeds max ${P2P_MAX_RPC_MESSAGE_BYTES} bytes`,
    };
  }
  const scan = scanJsonDuplicateOrTooDeep(raw);
  if (scan === 'too-deep') {
    return { kind: 'error', id: null, code: -32600, message: 'Invalid Request: JSON nesting too deep' };
  }
  if (scan === 'duplicate-key') {
    return { kind: 'error', id: null, code: -32600, message: 'Invalid Request: duplicate JSON keys' };
  }
  let parsed: unknown;
  try {
    let sawForbiddenKey = false;
    parsed = JSON.parse(raw, (key, value) => {
      if (key && P2P_FORBIDDEN_KEYS.has(key)) {
        sawForbiddenKey = true;
      }
      return value;
    });
    if (sawForbiddenKey || hasForbiddenKeyDeep(parsed)) {
      return { kind: 'error', id: null, code: -32600, message: 'Invalid Request: forbidden prototype key' };
    }
  } catch {
    return { kind: 'error', id: null, code: -32700, message: 'Parse error' };
  }
  if (!isPlainRecord(parsed) || parsed.jsonrpc !== '2.0') {
    return { kind: 'error', id: null, code: -32600, message: 'Invalid Request' };
  }

  const hasId = Object.prototype.hasOwnProperty.call(parsed, 'id') && parsed.id !== undefined;
  let normalizedId: JsonRpcId = null;
  if (hasId) {
    const rawId = parsed.id;
    if (rawId === null) {
      normalizedId = null;
    } else if (typeof rawId === 'string') {
      if (rawId.length > P2P_MAX_RPC_ID_LENGTH) {
        return { kind: 'error', id: null, code: -32600, message: 'Invalid Request: id too long' };
      }
      normalizedId = rawId;
    } else if (
      typeof rawId === 'number' &&
      Number.isSafeInteger(rawId) &&
      Math.abs(rawId) <= P2P_MAX_RPC_NUMERIC_ID
    ) {
      normalizedId = rawId;
    } else {
      return { kind: 'error', id: null, code: -32600, message: 'Invalid Request: invalid id type' };
    }
  }

  // Response envelope (no method, has result or error)
  const hasResult = Object.prototype.hasOwnProperty.call(parsed, 'result');
  const hasError = Object.prototype.hasOwnProperty.call(parsed, 'error');
  if (parsed.method === undefined && (hasResult || hasError)) {
    if (!hasId || (hasResult && hasError)) {
      return { kind: 'error', id: normalizedId, code: -32600, message: 'Invalid Response' };
    }
    const response: JsonRpcResponse = {
      jsonrpc: '2.0',
      id: normalizedId,
    };
    if (hasError) {
      if (!isPlainRecord(parsed.error)) {
        return { kind: 'error', id: normalizedId, code: -32600, message: 'Invalid Response: malformed error' };
      }
      const code =
        typeof parsed.error.code === 'number' && Number.isFinite(parsed.error.code)
          ? parsed.error.code
          : -32000;
      const message =
        typeof parsed.error.message === 'string' ? parsed.error.message : 'Unknown RPC error';
      response.error = { code, message };
    } else {
      response.result = parsed.result;
    }
    return { kind: 'response', response };
  }

  // Request envelope
  if (
    typeof parsed.method !== 'string' ||
    parsed.method.length === 0 ||
    parsed.method.length > P2P_MAX_RPC_METHOD_LENGTH ||
    parsed.method !== parsed.method.trim()
  ) {
    return { kind: 'error', id: normalizedId, code: -32600, message: 'Invalid Request' };
  }
  let params: Record<string, unknown> = {};
  if (parsed.params !== undefined) {
    if (!isPlainRecord(parsed.params)) {
      return { kind: 'error', id: normalizedId, code: -32602, message: 'Invalid params' };
    }
    params = parsed.params;
  }

  return {
    kind: 'request',
    hasId,
    normalizedId,
    request: {
      jsonrpc: '2.0',
      ...(hasId ? { id: normalizedId } : {}),
      method: parsed.method,
      params,
    },
  };
}

export const GUEST_P2P_MCP_TOOLS = [
  {
    name: 'get_project_info',
    description: '현재 열려 있는 Codock 프로젝트의 메타데이터 요약을 조회합니다 (읽기 전용).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'read_ui_tree',
    description: '현재 프로젝트의 UI JSON 트리를 조회합니다 (읽기 전용).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'read_code',
    description: '현재 프로젝트의 소스 코드(ts/dart/html/css)를 조회합니다 (읽기 전용).',
    inputSchema: {
      type: 'object',
      properties: {
        language: { type: 'string', enum: ['ts', 'dart', 'html', 'css'] },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_components',
    description: '게스트 P2P 세션에서 사용 가능한 MCP 읽기 전용 도구 목록을 반환합니다.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
] as const;

function assertAllowedArgKeys(args: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.getOwnPropertyNames(args)) {
    if (P2P_FORBIDDEN_KEYS.has(key) || !allowed.includes(key)) {
      throw new P2pGuestMcpError(`Unexpected argument key: ${key}`, -32602);
    }
  }
}

function assertSnapshotTextCap(text: string): string {
  if (exceedsUtf8ByteCap(text, P2P_MAX_GUEST_SNAPSHOT_BYTES)) {
    throw new P2pGuestMcpError(
      `Snapshot payload exceeds guest P2P limit (${P2P_MAX_GUEST_SNAPSHOT_BYTES} bytes)`,
      -32000,
    );
  }
  return text;
}

export function createGuestMcpRequestHandler(
  getSnapshot: () => GuestProjectSnapshot,
): P2pMcpRequestHandler {
  return async (method: string, params: Record<string, unknown>) => {
    if (method === 'initialize') {
      return {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'codock-p2p-guest-mcp', version: '0.1.0' },
      };
    }
    if (method === 'notifications/initialized') {
      return {};
    }
    if (method === 'tools/list') {
      return { tools: GUEST_P2P_MCP_TOOLS };
    }
    if (method === 'tools/call') {
      if (typeof params.name !== 'string' || !params.name || params.name !== params.name.trim()) {
        throw new P2pGuestMcpError('tools/call requires a valid params.name', -32602);
      }
      const toolName = params.name;
      let args: Record<string, unknown> = {};
      if (params.arguments !== undefined) {
        if (!isPlainRecord(params.arguments)) {
          throw new P2pGuestMcpError('tools/call params.arguments must be a plain object', -32602);
        }
        args = params.arguments;
      }

      if (toolName === 'list_components') {
        assertAllowedArgKeys(args, []);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                GUEST_P2P_MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
                null,
                2,
              ),
            },
          ],
        };
      }

      if (toolName === 'get_project_info') {
        assertAllowedArgKeys(args, []);
        const snap = getSnapshot();
        return {
          content: [
            {
              type: 'text',
              text: assertSnapshotTextCap(
                JSON.stringify(
                  {
                    id: snap.id,
                    name: snap.name,
                    version: snap.version ?? '1.0.0',
                    projectKind: snap.projectKind ?? 'bodock-web',
                    mode: 'p2p-guest-readonly',
                  },
                  null,
                  2,
                ),
              ),
            },
          ],
        };
      }

      if (toolName === 'read_ui_tree') {
        assertAllowedArgKeys(args, []);
        const snap = getSnapshot();
        return {
          content: [{ type: 'text', text: assertSnapshotTextCap(snap.uiJson ?? '{}') }],
        };
      }

      if (toolName === 'read_code') {
        assertAllowedArgKeys(args, ['language']);
        if (args.language !== undefined && typeof args.language !== 'string') {
          throw new P2pGuestMcpError('read_code language must be a string', -32602);
        }
        const lang = args.language ?? 'ts';
        const snap = getSnapshot();
        const codeMap: Record<string, string> = {
          ts: snap.tsCode ?? '',
          dart: snap.dartCode ?? '',
          html: snap.customHtml ?? '',
          css: snap.customCss ?? '',
        };
        if (!Object.prototype.hasOwnProperty.call(codeMap, lang)) {
          throw new P2pGuestMcpError(`Unsupported language: ${lang}`, -32602);
        }
        return {
          content: [{ type: 'text', text: assertSnapshotTextCap(codeMap[lang]) }],
        };
      }

      throw new P2pGuestMcpError(`Unsupported guest P2P tool: ${toolName}`, -32000);
    }
    throw new P2pGuestMcpError(`Unsupported MCP method: ${method}`, -32601);
  };
}

interface PendingRpcEntry {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function deduplicateIceAgainstSdp(sdp: string, candidates: P2pIceCandidate[]): P2pIceCandidate[] {
  const sdpLines = new Set(sdp.replace(/\r\n/g, '\n').split('\n'));
  const seen = new Set<string>();
  const out: P2pIceCandidate[] = [];
  for (const c of candidates) {
    if (!c.candidate || seen.has(c.candidate)) continue;
    if (sdpLines.has(`a=${c.candidate}`)) continue;
    seen.add(c.candidate);
    out.push(c);
  }
  return out;
}

export class P2pMcpTransport {
  private readonly createPc: P2pPeerConnectionFactory;
  private readonly iceServers: ReadonlyArray<{ urls: string | string[] }>;
  private readonly iceGatherTimeoutMs: number;
  private readonly ttlMs: number;
  private readonly origin?: string;
  private readonly codecOptions?: P2pCodecOptions;
  private readonly now: () => number;
  private readonly maxMessagesPerSec: number;
  private readonly maxInvalidMessagesPerSec: number;
  private readonly maxConcurrentInboundRequests: number;
  private readonly onStateChange?: (state: P2pConnectionState, detail?: string) => void;
  private readonly onLog?: (message: string) => void;
  private requestHandler?: P2pMcpRequestHandler;

  private pc: P2pPeerConnectionLike | null = null;
  private dc: P2pDataChannelLike | null = null;
  private state: P2pConnectionState = 'idle';
  private sessionId: string | null = null;
  private role: P2pSignalRole | null = null;
  private lastOfferNonce: string | null = null;
  private opGen = 0;
  private cancelIceGather: (() => void) | null = null;
  private nextRpcId = 1;
  private pending = new Map<JsonRpcId, PendingRpcEntry>();
  private seenNonces = new Map<string, number>();
  private inboundMsgTimestamps: number[] = [];
  private invalidMsgTimestamps: number[] = [];
  private activeInboundRequests = 0;

  constructor(options: P2pMcpSessionOptions = {}) {
    const iceServers = options.iceServers ?? P2P_DEFAULT_ICE_SERVERS;
    validateIceServers(iceServers);
    if (options.origin !== undefined) {
      const canonical = canonicalizeP2pOrigin(options.origin);
      if (!canonical.ok) {
        throw new Error(`Invalid P2P origin option: ${canonical.error}`);
      }
      this.origin = canonical.origin;
    }
    this.createPc = options.createPeerConnection ?? defaultCreatePeerConnection;
    this.iceServers = iceServers;
    const rawGatherTimeout = options.iceGatherTimeoutMs ?? P2P_DEFAULT_ICE_GATHER_TIMEOUT_MS;
    this.iceGatherTimeoutMs =
      typeof rawGatherTimeout === 'number' && Number.isFinite(rawGatherTimeout) && rawGatherTimeout >= 1
        ? Math.min(Math.floor(rawGatherTimeout), P2P_MAX_RPC_TIMEOUT_MS)
        : P2P_DEFAULT_ICE_GATHER_TIMEOUT_MS;
    const rawTtl = options.ttlMs ?? P2P_DEFAULT_TTL_MS;
    this.ttlMs =
      typeof rawTtl === 'number' && Number.isFinite(rawTtl) && rawTtl > 0
        ? Math.max(P2P_MIN_TTL_MS, Math.min(P2P_MAX_TTL_MS, Math.floor(rawTtl)))
        : P2P_DEFAULT_TTL_MS;
    this.codecOptions = options.codecOptions;
    this.now = options.now ?? (() => Date.now());
    const sanitizePositiveLimit = (val: number | undefined, fallback: number): number =>
      typeof val === 'number' && Number.isFinite(val) && val >= 1 ? Math.floor(val) : fallback;
    this.maxMessagesPerSec = sanitizePositiveLimit(options.maxMessagesPerSecond, P2P_MAX_MESSAGES_PER_SEC);
    this.maxInvalidMessagesPerSec = sanitizePositiveLimit(
      options.maxInvalidMessagesPerSecond,
      P2P_MAX_INVALID_MESSAGES_PER_SEC,
    );
    this.maxConcurrentInboundRequests = sanitizePositiveLimit(
      options.maxConcurrentInboundRequests,
      P2P_MAX_CONCURRENT_INBOUND_REQUESTS,
    );
    this.onStateChange = options.onStateChange;
    this.onLog = options.onLog;
    this.requestHandler = options.requestHandler;
  }

  public getState(): P2pConnectionState {
    return this.state;
  }

  public getSessionId(): string | null {
    return this.sessionId;
  }

  public getRole(): P2pSignalRole | null {
    return this.role;
  }

  public setRequestHandler(handler: P2pMcpRequestHandler | undefined): void {
    this.requestHandler = handler;
  }

  private transition(next: P2pConnectionState, detail?: string): void {
    this.state = next;
    this.onStateChange?.(next, detail);
  }

  private log(msg: string): void {
    this.onLog?.(`[P2P] ${msg}`);
  }

  private getSafeNowMs(): number {
    const rawNow = this.now();
    return typeof rawNow === 'number' && Number.isFinite(rawNow) && rawNow > 0
      ? Math.floor(rawNow)
      : Date.now();
  }

  private getSafeClockSkewMs(): number {
    const rawSkew = this.codecOptions?.maxClockSkewMs ?? P2P_MAX_CLOCK_SKEW_MS;
    return typeof rawSkew === 'number' && Number.isFinite(rawSkew) && rawSkew >= 0
      ? Math.min(Math.floor(rawSkew), P2P_MAX_CLOCK_SKEW_MS)
      : P2P_MAX_CLOCK_SKEW_MS;
  }

  private getEffectiveCodecOptions(): P2pCodecOptions {
    const rawCodecNow = this.codecOptions?.nowMs;
    const safeNowMs =
      typeof rawCodecNow === 'number' && Number.isFinite(rawCodecNow) && rawCodecNow > 0
        ? Math.floor(rawCodecNow)
        : this.getSafeNowMs();
    return {
      ...this.codecOptions,
      nowMs: safeNowMs,
      maxClockSkewMs: this.getSafeClockSkewMs(),
      ...(this.origin && !this.codecOptions?.allowedOrigins
        ? { allowedOrigins: [this.origin] }
        : {}),
    };
  }

  private recordNonceOrReject(nonce: string, expiresAt?: number): boolean {
    const now = this.getSafeNowMs();
    const skew = this.getSafeClockSkewMs();
    if (this.seenNonces.has(nonce)) {
      return false;
    }
    if (this.seenNonces.size >= P2P_MAX_SEEN_NONCES) {
      // CDK-R50-06 / CDK-R51-06: prune expired (<= now - skew) & non-finite nonces first
      for (const [k, exp] of this.seenNonces) {
        if (!Number.isFinite(exp) || exp === now - skew) {
          this.seenNonces.delete(k);
        } else if (exp < now - skew) {
          this.seenNonces.delete(k);
        }
      }
      // Fail-closed when saturated with active unexpired nonces to preserve replay protection
      if (this.seenNonces.size >= P2P_MAX_SEEN_NONCES) {
        return false;
      }
    }
    const rawExp = expiresAt ?? now + this.ttlMs;
    const safeExp = Number.isFinite(rawExp) ? Math.min(rawExp, now + this.ttlMs + skew) : now + this.ttlMs;
    this.seenNonces.set(nonce, safeExp);
    return true;
  }

  private checkSlidingWindow(timestamps: number[], limit: number): boolean {
    const now = this.getSafeNowMs();
    // CDK-R56-04: reset window if wall clock jumps backwards (e.g. NTP adjustment)
    if (timestamps.length > 0 && timestamps[timestamps.length - 1] > now) {
      timestamps.length = 0;
    }
    const cutoff = now - 1_000;
    while (timestamps.length > 0 && timestamps[0] <= cutoff) {
      timestamps.shift();
    }
    if (timestamps.length >= limit) {
      return false;
    }
    timestamps.push(now);
    return true;
  }

  private setupPeerConnection(): P2pPeerConnectionLike {
    this.teardownPeerOnly();
    const pc = this.createPc({ iceServers: this.iceServers });
    this.pc = pc;
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const cs = pc.connectionState;
      if (cs === 'failed') {
        this.failPending('WebRTC 연결이 실패했습니다.');
        this.teardownPeerOnly();
        this.transition('failed', 'ICE/DTLS 연결 실패');
      } else if (cs === 'disconnected' || cs === 'closed') {
        if (this.state !== 'closed' && this.state !== 'failed') {
          this.failPending('WebRTC 연결이 종료되었습니다.');
          this.teardownPeerOnly();
          this.transition('closed', '상대 피어 연결 종료');
        }
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.iceConnectionState === 'failed') {
        this.failPending('ICE 연결에 실패했습니다.');
        this.teardownPeerOnly();
        this.transition('failed', 'ICE 연결 실패');
      }
    };
    pc.ondatachannel = (ev) => {
      if (this.pc !== pc || !ev?.channel) return;
      if (ev.channel.label !== P2P_DATACHANNEL_LABEL) {
        try {
          ev.channel.close();
        } catch {
          // Ignore
        }
        const safeLabel = String(ev.channel.label ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 64);
        this.log(`허용되지 않은 DataChannel(${safeLabel}) 차단`);
        return;
      }
      if (this.dc && this.dc !== ev.channel && this.dc.readyState !== 'closed') {
        try {
          ev.channel.close();
        } catch {
          // Ignore
        }
        return;
      }
      this.attachDataChannel(ev.channel);
    };
    return pc;
  }

  private attachDataChannel(channel: P2pDataChannelLike): void {
    // CDK-R58-04: clear stale handlers on previous closed channel before replacing
    if (this.dc && this.dc !== channel) {
      this.dc.onopen = null;
      this.dc.onclose = null;
      this.dc.onerror = null;
      this.dc.onmessage = null;
    }
    this.dc = channel;
    channel.onopen = () => {
      if (this.dc !== channel) return;
      if (this.state === 'closed' || this.state === 'failed') return;
      this.log(`DataChannel(${channel.label}) 연결됨`);
      this.transition('connected', 'DataChannel 연결 완료');
    };
    channel.onclose = () => {
      if (this.dc !== channel) return;
      this.log(`DataChannel(${channel.label}) 종료됨`);
      this.failPending('DataChannel이 닫혔습니다.');
      if (this.state !== 'failed' && this.state !== 'closed') {
        this.teardownPeerOnly();
        this.transition('closed', 'DataChannel 종료');
      }
    };
    channel.onerror = () => {
      if (this.dc !== channel) return;
      if (this.state === 'closed') return;
      this.log(`DataChannel(${channel.label}) 오류`);
      this.failPending('DataChannel 오류가 발생했습니다.');
      this.teardownPeerOnly();
      this.transition('failed', 'DataChannel 오류');
    };
    channel.onmessage = (ev) => {
      if (this.dc !== channel) return;
      void this.handleChannelMessage(ev?.data);
    };
    if (channel.readyState === 'open' && this.state !== 'closed' && this.state !== 'failed') {
      this.transition('connected', 'DataChannel 연결 완료');
    }
  }

  private gatherIceCandidates(pc: P2pPeerConnectionLike): {
    promise: Promise<P2pIceCandidate[]>;
    startTimeout: () => void;
  } {
    let startTimeoutFn = () => {};
    const promise = new Promise<P2pIceCandidate[]>((resolve) => {
      const collected: P2pIceCandidate[] = [];
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const finish = (result: P2pIceCandidate[] = collected) => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        if (this.cancelIceGather === cancel) {
          this.cancelIceGather = null;
        }
        if (this.pc === pc) {
          pc.onicecandidate = null;
          pc.onicegatheringstatechange = null;
        }
        resolve(result);
      };

      const cancel = () => {
        finish([]);
      };
      this.cancelIceGather = cancel;

      // CDK-R54-03: start ICE gather timeout only after setLocalDescription resolves
      // so slow SDP generation cannot exhaust the gather window before ICE starts.
      startTimeoutFn = () => {
        if (settled || timer !== null) return;
        if (pc.iceGatheringState === 'complete') {
          finish(collected);
          return;
        }
        timer = setTimeout(() => finish(collected), this.iceGatherTimeoutMs);
      };

      pc.onicecandidate = (ev) => {
        if (!ev || !ev.candidate || !ev.candidate.candidate) {
          finish(collected);
          return;
        }
        if (collected.length < P2P_MAX_ICE_CANDIDATES) {
          const entry: P2pIceCandidate = { candidate: ev.candidate.candidate };
          if (ev.candidate.sdpMid !== undefined) entry.sdpMid = ev.candidate.sdpMid;
          if (ev.candidate.sdpMLineIndex !== undefined) {
            entry.sdpMLineIndex = ev.candidate.sdpMLineIndex;
          }
          collected.push(entry);
        }
        if (collected.length >= P2P_MAX_ICE_CANDIDATES) {
          finish(collected);
        }
      };

      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          finish(collected);
        }
      };

      if (pc.iceGatheringState === 'complete') {
        finish(collected);
      }
    });
    return { promise, startTimeout: startTimeoutFn };
  }

  public async createOffer(): Promise<P2pSessionActionResult<P2pOfferResult>> {
    if (this.state === 'creating-offer' || this.state === 'creating-answer') {
      return { ok: false, error: '이미 시그널링 코드를 생성 중입니다. 잠시 후 다시 시도해 주세요.' };
    }
    const gen = ++this.opGen;
    let activeGen = gen;
    let pc: P2pPeerConnectionLike | null = null;
    try {
      this.transition('creating-offer', 'Offer 및 ICE 후보 수집 중...');
      // CDK-R62-04: guard against re-entrant close()/reset() inside onStateChange listener
      if (this.opGen !== gen) {
        return { ok: false, error: 'Offer 생성이 취소되었습니다.' };
      }
      pc = this.setupPeerConnection();
      // setupPeerConnection calls teardownPeerOnly which bumps opGen; re-capture active generation
      activeGen = this.opGen;
      const channel = pc.createDataChannel(P2P_DATACHANNEL_LABEL, { ordered: true });
      this.attachDataChannel(channel);

      const iceGather = this.gatherIceCandidates(pc);
      const offer = await pc.createOffer();
      if (this.opGen !== activeGen || this.pc !== pc) {
        this.cancelIceGather?.();
        return { ok: false, error: 'Offer 생성이 취소되었습니다.' };
      }
      if (!offer?.sdp) {
        this.teardownPeerOnly();
        this.transition('failed', 'Offer SDP 생성 실패');
        return { ok: false, error: 'Offer SDP를 생성하지 못했습니다.' };
      }
      await pc.setLocalDescription(offer);
      if (this.opGen !== activeGen || this.pc !== pc) {
        this.cancelIceGather?.();
        return { ok: false, error: 'Offer 생성이 취소되었습니다.' };
      }
      iceGather.startTimeout();
      const gatheredIce = await iceGather.promise;
      if (this.opGen !== activeGen || this.pc !== pc) {
        return { ok: false, error: 'Offer 생성이 취소되었습니다.' };
      }

      const sdp = pc.localDescription?.sdp || offer.sdp;
      const iceCandidates = deduplicateIceAgainstSdp(sdp, gatheredIce);
      const nowMs = this.getSafeNowMs();
      const sessionId = generateP2pSessionId();
      const nonce = generateP2pNonce();
      const payload: P2pSignalingPayload = {
        v: P2P_PROTOCOL_VERSION,
        role: 'offer',
        sessionId,
        nonce,
        createdAt: nowMs,
        expiresAt: nowMs + this.ttlMs,
        ...(this.origin ? { origin: this.origin } : {}),
        sdp,
        iceCandidates,
      };

      const encoded = encodeP2pSignalingCode(payload, this.getEffectiveCodecOptions());
      if (!encoded.ok) {
        this.teardownPeerOnly();
        this.transition('failed', encoded.error);
        return { ok: false, error: encoded.error };
      }

      this.sessionId = sessionId;
      this.role = 'offer';
      this.lastOfferNonce = nonce;
      this.transition('awaiting-answer', '상대방 Answer 코드 입력 대기');
      this.log(`Offer 코드 생성 완료 (sessionId=${sessionId}, ice=${iceCandidates.length})`);
      return {
        ok: true,
        code: encoded.code,
        sessionId,
        expiresAt: payload.expiresAt,
        iceCandidateCount: iceCandidates.length,
      };
    } catch (err) {
      // CDK-R53-03: opGen is monotonically increasing; guard with !== activeGen to prevent stale rejections from tearing down a newer session
      if (this.opGen !== activeGen || (pc !== null && this.pc !== pc)) {
        return { ok: false, error: 'Offer 생성이 취소되었습니다.' };
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.teardownPeerOnly();
      this.transition('failed', msg);
      return { ok: false, error: msg };
    }
  }

  public async acceptOfferAndCreateAnswer(
    offerCode: string,
  ): Promise<P2pSessionActionResult<P2pAnswerResult>> {
    if (this.state === 'creating-offer' || this.state === 'creating-answer') {
      return { ok: false, error: '이미 시그널링 코드를 처리 중입니다. 잠시 후 다시 시도해 주세요.' };
    }
    const decoded = decodeP2pSignalingCode(offerCode, this.getEffectiveCodecOptions());
    if (!decoded.ok) {
      return { ok: false, error: decoded.error };
    }
    if (decoded.payload.role !== 'offer') {
      return { ok: false, error: 'Offer 코드가 아닙니다. role="offer" 코드를 입력해 주세요.' };
    }
    if (!this.recordNonceOrReject(decoded.payload.nonce, decoded.payload.expiresAt)) {
      return { ok: false, error: '이미 사용된 Offer 코드입니다. 상대방에게 새 Offer 코드를 요청해 주세요.' };
    }

    const gen = ++this.opGen;
    let activeGen = gen;
    let pc: P2pPeerConnectionLike | null = null;
    try {
      this.transition('creating-answer', 'Offer 수락 및 Answer 생성 중...');
      // CDK-R62-04: guard against re-entrant close()/reset() inside onStateChange listener
      if (this.opGen !== gen) {
        return { ok: false, error: 'Answer 생성이 취소되었습니다.' };
      }
      pc = this.setupPeerConnection();
      activeGen = this.opGen;
      await pc.setRemoteDescription({ type: 'offer', sdp: decoded.payload.sdp });
      if (this.opGen !== activeGen || this.pc !== pc) {
        return { ok: false, error: 'Answer 생성이 취소되었습니다.' };
      }
      for (const ice of decoded.payload.iceCandidates) {
        if (this.opGen !== activeGen || this.pc !== pc) {
          return { ok: false, error: 'Answer 생성이 취소되었습니다.' };
        }
        try {
          await pc.addIceCandidate(ice);
        } catch {
          // Best-effort ICE addition: peer may still connect via remaining candidates
        }
      }

      const iceGather = this.gatherIceCandidates(pc);
      const answer = await pc.createAnswer();
      if (this.opGen !== activeGen || this.pc !== pc) {
        this.cancelIceGather?.();
        return { ok: false, error: 'Answer 생성이 취소되었습니다.' };
      }
      if (!answer?.sdp) {
        this.teardownPeerOnly();
        this.transition('failed', 'Answer SDP 생성 실패');
        return { ok: false, error: 'Answer SDP를 생성하지 못했습니다.' };
      }
      await pc.setLocalDescription(answer);
      if (this.opGen !== activeGen || this.pc !== pc) {
        this.cancelIceGather?.();
        return { ok: false, error: 'Answer 생성이 취소되었습니다.' };
      }
      iceGather.startTimeout();
      const gatheredIce = await iceGather.promise;
      if (this.opGen !== activeGen || this.pc !== pc) {
        return { ok: false, error: 'Answer 생성이 취소되었습니다.' };
      }

      const sdp = pc.localDescription?.sdp || answer.sdp;
      const iceCandidates = deduplicateIceAgainstSdp(sdp, gatheredIce);
      const nowMs = this.getSafeNowMs();
      const payload: P2pSignalingPayload = {
        v: P2P_PROTOCOL_VERSION,
        role: 'answer',
        sessionId: decoded.payload.sessionId,
        nonce: generateP2pNonce(),
        createdAt: nowMs,
        expiresAt: nowMs + this.ttlMs,
        ...(this.origin ? { origin: this.origin } : {}),
        sdp,
        iceCandidates,
      };

      const encoded = encodeP2pSignalingCode(payload, this.getEffectiveCodecOptions());
      if (!encoded.ok) {
        this.teardownPeerOnly();
        this.transition('failed', encoded.error);
        return { ok: false, error: encoded.error };
      }

      this.sessionId = decoded.payload.sessionId;
      this.role = 'answer';
      if (this.state !== 'connected') {
        this.transition('connecting', '생성된 Answer 코드를 상대방에게 전달하면 연결됩니다.');
      }
      this.log(`Answer 코드 생성 완료 (sessionId=${this.sessionId}, ice=${iceCandidates.length})`);
      return {
        ok: true,
        code: encoded.code,
        sessionId: decoded.payload.sessionId,
        expiresAt: payload.expiresAt,
        iceCandidateCount: iceCandidates.length,
      };
    } catch (err) {
      if (this.opGen !== activeGen || (pc !== null && this.pc !== pc)) {
        return { ok: false, error: 'Answer 생성이 취소되었습니다.' };
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.teardownPeerOnly();
      this.transition('failed', msg);
      return { ok: false, error: msg };
    }
  }

  public async acceptAnswer(
    answerCode: string,
  ): Promise<P2pSessionActionResult<{ ok: true; sessionId: string }>> {
    if (!this.pc || this.role !== 'offer' || !this.sessionId) {
      return { ok: false, error: '먼저 Offer 코드를 생성한 뒤 Answer 코드를 입력해 주세요.' };
    }
    if (this.state !== 'awaiting-answer') {
      return {
        ok: false,
        error: '현재 세션이 Answer 대기 상태가 아닙니다. 새 연결을 시작하려면 초기화 후 Offer를 다시 생성해 주세요.',
      };
    }
    const decoded = decodeP2pSignalingCode(answerCode, this.getEffectiveCodecOptions());
    if (!decoded.ok) {
      return { ok: false, error: decoded.error };
    }
    if (decoded.payload.role !== 'answer') {
      return { ok: false, error: 'Answer 코드가 아닙니다. role="answer" 코드를 입력해 주세요.' };
    }
    if (decoded.payload.sessionId !== this.sessionId) {
      return { ok: false, error: '세션 ID가 현재 Offer와 일치하지 않습니다.' };
    }
    if (decoded.payload.nonce === this.lastOfferNonce || !this.recordNonceOrReject(decoded.payload.nonce, decoded.payload.expiresAt)) {
      return { ok: false, error: '이미 적용된 Answer 코드(중복 nonce)입니다.' };
    }

    const activeGen = this.opGen;
    const pc = this.pc;
    try {
      this.transition('connecting', 'Answer 적용 및 P2P 연결 수립 중...');
      if (this.opGen !== activeGen || this.pc !== pc) {
        return { ok: false, error: 'Answer 적용이 취소되었습니다.' };
      }
      await pc.setRemoteDescription({ type: 'answer', sdp: decoded.payload.sdp });
      if (this.opGen !== activeGen || this.pc !== pc) {
        return { ok: false, error: 'Answer 적용이 취소되었습니다.' };
      }
      for (const ice of decoded.payload.iceCandidates) {
        if (this.opGen !== activeGen || this.pc !== pc) {
          return { ok: false, error: 'Answer 적용이 취소되었습니다.' };
        }
        try {
          await pc.addIceCandidate(ice);
        } catch {
          // Best-effort ICE addition
        }
      }
      this.log(`Answer 수락 완료 (sessionId=${this.sessionId})`);
      return { ok: true, sessionId: this.sessionId };
    } catch (err) {
      if (this.opGen !== activeGen || this.pc !== pc) {
        return { ok: false, error: 'Answer 적용이 취소되었습니다.' };
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.teardownPeerOnly();
      this.transition('failed', msg);
      return { ok: false, error: msg };
    }
  }

  public sendRequest(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs: number = P2P_DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<unknown> {
    if (!this.dc || this.dc.readyState !== 'open') {
      return Promise.reject(new Error('P2P DataChannel이 아직 연결되지 않았습니다.'));
    }
    if (
      !method ||
      typeof method !== 'string' ||
      method !== method.trim() ||
      method.length > P2P_MAX_RPC_METHOD_LENGTH
    ) {
      return Promise.reject(new Error('유효한 MCP JSON-RPC method가 필요합니다.'));
    }
    if (this.pending.size >= P2P_MAX_PENDING_REQUESTS) {
      return Promise.reject(new Error('동시 P2P JSON-RPC 요청 한도를 초과했습니다.'));
    }
    if ((this.dc.bufferedAmount ?? 0) > P2P_MAX_BUFFERED_AMOUNT) {
      return Promise.reject(new Error('P2P DataChannel 전송 버퍼가 가득 찼습니다. 잠시 후 다시 시도해 주세요.'));
    }

    const safeTimeoutMs =
      typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs >= 1
        ? Math.min(Math.floor(timeoutMs), P2P_MAX_RPC_TIMEOUT_MS)
        : P2P_DEFAULT_RPC_TIMEOUT_MS;

    const id = this.nextRpcId++;
    const payload: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      params,
    };
    let serialized: string;
    try {
      serialized = JSON.stringify(payload);
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    if (exceedsUtf8ByteCap(serialized, P2P_MAX_RPC_MESSAGE_BYTES)) {
      return Promise.reject(
        new Error(`요청 크기가 최대 ${P2P_MAX_RPC_MESSAGE_BYTES} 바이트를 초과했습니다.`),
      );
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`P2P JSON-RPC 요청 시간 초과 (${method})`));
      }, safeTimeoutMs);
      (timer as unknown as { unref?: () => void }).unref?.();

      this.pending.set(id, { resolve, reject, timer });
      try {
        this.dc!.send(serialized);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private sendRawResponse(response: JsonRpcResponse): void {
    if (!this.dc || this.dc.readyState !== 'open') return;
    if ((this.dc.bufferedAmount ?? 0) > P2P_MAX_BUFFERED_AMOUNT) {
      this.log('전송 버퍼 상한 초과로 응답 프레임 생략');
      return;
    }
    let serialized: string;
    try {
      serialized = JSON.stringify(response);
    } catch {
      const safeId =
        typeof response.id === 'string' && response.id.length > P2P_MAX_RPC_ID_LENGTH
          ? null
          : response.id;
      serialized = JSON.stringify({
        jsonrpc: '2.0',
        id: safeId,
        error: { code: -32603, message: 'Internal error: response serialization failed' },
      });
    }
    if (exceedsUtf8ByteCap(serialized, P2P_MAX_RPC_MESSAGE_BYTES)) {
      const safeId =
        typeof response.id === 'string' && response.id.length > P2P_MAX_RPC_ID_LENGTH
          ? null
          : response.id;
      const fallback: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: safeId,
        error: {
          code: -32000,
          message: `Response exceeds max ${P2P_MAX_RPC_MESSAGE_BYTES} bytes`,
        },
      };
      const fallbackJson = JSON.stringify(fallback);
      if (!exceedsUtf8ByteCap(fallbackJson, P2P_MAX_RPC_MESSAGE_BYTES)) {
        try {
          this.dc.send(fallbackJson);
        } catch {
          // Ignore send failure on closing channel
        }
      }
      return;
    }
    try {
      this.dc.send(serialized);
    } catch {
      // Ignore send failure on closing channel
    }
  }

  private async handleChannelMessage(rawData: unknown): Promise<void> {
    if (!this.checkSlidingWindow(this.inboundMsgTimestamps, this.maxMessagesPerSec)) {
      this.log('초당 수신 메시지 한도 초과로 프레임 무시');
      return;
    }
    // Drop binary / non-string frames silently (avoid -32700 amplification loops)
    if (typeof rawData !== 'string') {
      this.checkSlidingWindow(this.invalidMsgTimestamps, this.maxInvalidMessagesPerSec);
      return;
    }

    const parsed = parseP2pJsonRpcMessage(rawData);
    if (parsed.kind === 'error') {
      if (!this.checkSlidingWindow(this.invalidMsgTimestamps, this.maxInvalidMessagesPerSec)) {
        return;
      }
      this.sendRawResponse({
        jsonrpc: '2.0',
        id: parsed.id,
        error: { code: parsed.code, message: parsed.message },
      });
      return;
    }

    if (parsed.kind === 'response') {
      const pending = this.pending.get(parsed.response.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(parsed.response.id);
      if (parsed.response.error) {
        pending.reject(
          new Error(`RPC ${parsed.response.error.code}: ${parsed.response.error.message}`),
        );
      } else {
        pending.resolve(parsed.response.result);
      }
      return;
    }

    // Incoming JSON-RPC request
    const { request, hasId, normalizedId } = parsed;
    if (!this.requestHandler) {
      if (hasId) {
        this.sendRawResponse({
          jsonrpc: '2.0',
          id: normalizedId,
          error: { code: -32000, message: 'No MCP request handler registered on this peer' },
        });
      }
      return;
    }
    if (this.activeInboundRequests >= this.maxConcurrentInboundRequests) {
      if (hasId) {
        this.sendRawResponse({
          jsonrpc: '2.0',
          id: normalizedId,
          error: { code: -32000, message: 'Too many concurrent inbound requests' },
        });
      }
      return;
    }

    // CDK-R53-03: bind inbound RPC response to originating dc/opGen so late completions cannot leak into a reconnected session
    const activeDc = this.dc;
    const activeGen = this.opGen;
    this.activeInboundRequests += 1;
    let inboundTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const handlerPromise = Promise.resolve(this.requestHandler(request.method, request.params ?? {}));
      // CDK-R58-04: prevent unhandled rejection if a timed-out inbound handler rejects later
      handlerPromise.catch(() => {});
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        inboundTimer = setTimeout(() => {
          reject(new P2pGuestMcpError('Inbound request timed out', -32000));
        }, P2P_DEFAULT_RPC_TIMEOUT_MS);
        (inboundTimer as unknown as { unref?: () => void }).unref?.();
      });
      const result = await Promise.race([handlerPromise, timeoutPromise]);
      if (hasId && this.dc === activeDc && this.opGen === activeGen) {
        this.sendRawResponse({ jsonrpc: '2.0', id: normalizedId, result });
      }
    } catch (err) {
      if (hasId && this.dc === activeDc && this.opGen === activeGen) {
        const isKnownGuestErr = err instanceof P2pGuestMcpError;
        const code = isKnownGuestErr ? err.code : -32603;
        const message = isKnownGuestErr ? err.message : 'Internal error';
        this.sendRawResponse({
          jsonrpc: '2.0',
          id: normalizedId,
          error: { code, message },
        });
      }
    } finally {
      if (inboundTimer !== null) {
        clearTimeout(inboundTimer);
        inboundTimer = null;
      }
      if (this.opGen === activeGen) {
        this.activeInboundRequests = Math.max(0, this.activeInboundRequests - 1);
      }
    }
  }

  private failPending(reason: string): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      this.pending.delete(id);
    }
  }

  private teardownPeerOnly(): void {
    this.opGen += 1;
    this.activeInboundRequests = 0;
    if (this.cancelIceGather) {
      const cancel = this.cancelIceGather;
      this.cancelIceGather = null;
      cancel();
    }
    this.failPending('P2P 세션이 초기화되었습니다.');
    if (this.dc) {
      this.dc.onopen = null;
      this.dc.onclose = null;
      this.dc.onerror = null;
      this.dc.onmessage = null;
      try {
        this.dc.close();
      } catch {
        // Ignore
      }
      this.dc = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.onicegatheringstatechange = null;
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // Ignore
      }
      this.pc = null;
    }
  }

  public close(): void {
    this.teardownPeerOnly();
    this.sessionId = null;
    this.role = null;
    this.lastOfferNonce = null;
    // CDK-R52-04: clear session-scoped seenNonces on explicit close() so a saturated
    // cache (256 active nonces) cannot lock out reconnection for up to 5 minutes.
    this.seenNonces.clear();
    this.inboundMsgTimestamps = [];
    this.invalidMsgTimestamps = [];
    if (this.state !== 'closed') {
      this.transition('closed', 'P2P 세션 종료');
    }
  }

  public reset(): void {
    this.teardownPeerOnly();
    this.sessionId = null;
    this.role = null;
    this.lastOfferNonce = null;
    // CDK-R52-04: clear session-scoped seenNonces on explicit reset() to allow clean
    // reconnection recovery after 256-nonce saturation while keeping active-session fail-closed.
    this.seenNonces.clear();
    this.inboundMsgTimestamps = [];
    this.invalidMsgTimestamps = [];
    this.transition('idle');
  }
}

export function createP2pMcpSession(options: P2pMcpSessionOptions = {}): P2pMcpTransport {
  return new P2pMcpTransport(options);
}
