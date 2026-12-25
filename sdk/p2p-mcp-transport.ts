/**
 * Codock Guest-Mode WebRTC P2P MCP Signaling & DataChannel JSON-RPC 2.0 Transport (Pure ES2022)
 *
 * Serverless, login-free WebRTC P2P transport shared by Web and Electron renderers
 * and unit-testable in Node via dependency-injected RTCPeerConnection factories.
 * Every outgoing and incoming signaling code MUST pass sdk/p2p-mcp-protocol.ts validation.
 */

import {
  P2P_DEFAULT_TTL_MS,
  P2P_MAX_ICE_CANDIDATES,
  P2P_PROTOCOL_VERSION,
  decodeP2pSignalingCode,
  encodeP2pSignalingCode,
  type P2pCodecOptions,
  type P2pIceCandidate,
  type P2pSignalRole,
  type P2pSignalingPayload,
} from './p2p-mcp-protocol';

export const P2P_DATACHANNEL_LABEL = 'codock-mcp';
export const P2P_DEFAULT_ICE_GATHER_TIMEOUT_MS = 3_000;
export const P2P_DEFAULT_RPC_TIMEOUT_MS = 15_000;
export const P2P_MAX_RPC_MESSAGE_BYTES = 64 * 1024;
export const P2P_MAX_PENDING_REQUESTS = 32;

export const P2P_DEFAULT_ICE_SERVERS: ReadonlyArray<{ urls: string | string[] }> = [
  { urls: 'stun:stun.l.google.com:19302' },
];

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

const utf8Encoder = new TextEncoder();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function randomBase64Url(byteLen: number): string {
  const bytes = new Uint8Array(byteLen);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += alphabet[bytes[i] & 63];
  }
  return out;
}

export function generateP2pSessionId(): string {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(12);
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `sess_${suffix}`;
}

export function generateP2pNonce(): string {
  return randomBase64Url(24);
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

export function parseP2pJsonRpcMessage(raw: string): ParsedRpcMessage {
  if (typeof raw !== 'string') {
    return { kind: 'error', id: null, code: -32700, message: 'Parse error' };
  }
  if (utf8Encoder.encode(raw).byteLength > P2P_MAX_RPC_MESSAGE_BYTES) {
    return {
      kind: 'error',
      id: null,
      code: -32600,
      message: `Message exceeds max ${P2P_MAX_RPC_MESSAGE_BYTES} bytes`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: 'error', id: null, code: -32700, message: 'Parse error' };
  }
  if (!isPlainRecord(parsed) || parsed.jsonrpc !== '2.0') {
    return { kind: 'error', id: null, code: -32600, message: 'Invalid Request' };
  }

  const hasId = Object.prototype.hasOwnProperty.call(parsed, 'id') && parsed.id !== undefined;
  const rawId = parsed.id;
  const normalizedId: JsonRpcId =
    typeof rawId === 'string' || (typeof rawId === 'number' && Number.isFinite(rawId))
      ? rawId
      : null;

  // Response envelope (no method, has result or error)
  if (parsed.method === undefined && ('result' in parsed || 'error' in parsed)) {
    const response: JsonRpcResponse = {
      jsonrpc: '2.0',
      id: normalizedId,
    };
    if ('error' in parsed && isPlainRecord(parsed.error)) {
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
  if (typeof parsed.method !== 'string' || !parsed.method.trim()) {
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
      method: parsed.method.trim(),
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
      const toolName = typeof params.name === 'string' ? params.name.trim() : '';
      const args = isPlainRecord(params.arguments) ? params.arguments : {};
      if (!toolName) {
        throw new Error('tools/call requires params.name');
      }
      const snap = getSnapshot();
      if (toolName === 'get_project_info') {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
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
            },
          ],
        };
      }
      if (toolName === 'read_ui_tree') {
        return {
          content: [{ type: 'text', text: snap.uiJson ?? '{}' }],
        };
      }
      if (toolName === 'read_code') {
        const lang = typeof args.language === 'string' ? args.language : 'ts';
        const codeMap: Record<string, string> = {
          ts: snap.tsCode ?? '',
          dart: snap.dartCode ?? '',
          html: snap.customHtml ?? '',
          css: snap.customCss ?? '',
        };
        if (!(lang in codeMap)) {
          throw new Error(`Unsupported language: ${lang}`);
        }
        return {
          content: [{ type: 'text', text: codeMap[lang] }],
        };
      }
      if (toolName === 'list_components') {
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
      throw new Error(`Unsupported guest P2P tool: ${toolName}`);
    }
    throw new Error(`Unsupported MCP method: ${method}`);
  };
}

interface PendingRpcEntry {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class P2pMcpTransport {
  private readonly createPc: P2pPeerConnectionFactory;
  private readonly iceServers: ReadonlyArray<{ urls: string | string[] }>;
  private readonly iceGatherTimeoutMs: number;
  private readonly ttlMs: number;
  private readonly origin?: string;
  private readonly codecOptions?: P2pCodecOptions;
  private readonly now: () => number;
  private readonly onStateChange?: (state: P2pConnectionState, detail?: string) => void;
  private readonly onLog?: (message: string) => void;
  private requestHandler?: P2pMcpRequestHandler;

  private pc: P2pPeerConnectionLike | null = null;
  private dc: P2pDataChannelLike | null = null;
  private state: P2pConnectionState = 'idle';
  private sessionId: string | null = null;
  private role: P2pSignalRole | null = null;
  private nextRpcId = 1;
  private pending = new Map<JsonRpcId, PendingRpcEntry>();

  constructor(options: P2pMcpSessionOptions = {}) {
    this.createPc = options.createPeerConnection ?? defaultCreatePeerConnection;
    this.iceServers = options.iceServers ?? P2P_DEFAULT_ICE_SERVERS;
    this.iceGatherTimeoutMs = options.iceGatherTimeoutMs ?? P2P_DEFAULT_ICE_GATHER_TIMEOUT_MS;
    this.ttlMs = options.ttlMs ?? P2P_DEFAULT_TTL_MS;
    this.origin = options.origin;
    this.codecOptions = options.codecOptions;
    this.now = options.now ?? (() => Date.now());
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

  private getEffectiveCodecOptions(): P2pCodecOptions {
    return {
      ...this.codecOptions,
      nowMs: this.codecOptions?.nowMs ?? this.now(),
    };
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
        this.transition('failed', 'ICE/DTLS 연결 실패');
      } else if (cs === 'disconnected' || cs === 'closed') {
        if (this.state !== 'closed' && this.state !== 'failed') {
          this.failPending('WebRTC 연결이 종료되었습니다.');
          this.transition('closed', '상대 피어 연결 종료');
        }
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.iceConnectionState === 'failed') {
        this.failPending('ICE 연결에 실패했습니다.');
        this.transition('failed', 'ICE 연결 실패');
      }
    };
    pc.ondatachannel = (ev) => {
      if (this.pc !== pc || !ev?.channel) return;
      this.attachDataChannel(ev.channel);
    };
    return pc;
  }

  private attachDataChannel(channel: P2pDataChannelLike): void {
    this.dc = channel;
    channel.onopen = () => {
      if (this.dc !== channel) return;
      this.log(`DataChannel(${channel.label}) 연결됨`);
      this.transition('connected', 'DataChannel 연결 완료');
    };
    channel.onclose = () => {
      if (this.dc !== channel) return;
      this.log(`DataChannel(${channel.label}) 종료됨`);
      this.failPending('DataChannel이 닫혔습니다.');
      if (this.state !== 'failed' && this.state !== 'closed') {
        this.transition('closed', 'DataChannel 종료');
      }
    };
    channel.onerror = () => {
      if (this.dc !== channel) return;
      this.log(`DataChannel(${channel.label}) 오류`);
      this.failPending('DataChannel 오류가 발생했습니다.');
      this.transition('failed', 'DataChannel 오류');
    };
    channel.onmessage = (ev) => {
      if (this.dc !== channel) return;
      void this.handleChannelMessage(ev?.data);
    };
    if (channel.readyState === 'open') {
      this.transition('connected', 'DataChannel 연결 완료');
    }
  }

  private gatherIceCandidates(pc: P2pPeerConnectionLike): Promise<P2pIceCandidate[]> {
    return new Promise((resolve) => {
      const collected: P2pIceCandidate[] = [];
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.pc === pc) {
          pc.onicecandidate = null;
          pc.onicegatheringstatechange = null;
        }
        resolve(collected);
      };

      const timer = setTimeout(finish, this.iceGatherTimeoutMs);

      pc.onicecandidate = (ev) => {
        if (!ev || !ev.candidate || !ev.candidate.candidate) {
          finish();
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
          finish();
        }
      };

      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          finish();
        }
      };

      if (pc.iceGatheringState === 'complete') {
        finish();
      }
    });
  }

  public async createOffer(): Promise<P2pSessionActionResult<P2pOfferResult>> {
    try {
      this.transition('creating-offer', 'Offer 및 ICE 후보 수집 중...');
      const pc = this.setupPeerConnection();
      const channel = pc.createDataChannel(P2P_DATACHANNEL_LABEL, { ordered: true });
      this.attachDataChannel(channel);

      const icePromise = this.gatherIceCandidates(pc);
      const offer = await pc.createOffer();
      if (!offer?.sdp) {
        this.transition('failed', 'Offer SDP 생성 실패');
        return { ok: false, error: 'Offer SDP를 생성하지 못했습니다.' };
      }
      await pc.setLocalDescription(offer);
      const iceCandidates = await icePromise;

      const sdp = pc.localDescription?.sdp || offer.sdp;
      const nowMs = this.now();
      const sessionId = generateP2pSessionId();
      const payload: P2pSignalingPayload = {
        v: P2P_PROTOCOL_VERSION,
        role: 'offer',
        sessionId,
        nonce: generateP2pNonce(),
        createdAt: nowMs,
        expiresAt: nowMs + this.ttlMs,
        ...(this.origin ? { origin: this.origin } : {}),
        sdp,
        iceCandidates,
      };

      const encoded = encodeP2pSignalingCode(payload, this.getEffectiveCodecOptions());
      if (!encoded.ok) {
        this.transition('failed', encoded.error);
        return { ok: false, error: encoded.error };
      }

      this.sessionId = sessionId;
      this.role = 'offer';
      this.transition('awaiting-answer', '상대 Answer 코드 입력 대기');
      this.log(`Offer 코드 생성 완료 (sessionId=${sessionId}, ice=${iceCandidates.length})`);
      return {
        ok: true,
        code: encoded.code,
        sessionId,
        expiresAt: payload.expiresAt,
        iceCandidateCount: iceCandidates.length,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.transition('failed', msg);
      return { ok: false, error: msg };
    }
  }

  public async acceptOfferAndCreateAnswer(
    offerCode: string,
  ): Promise<P2pSessionActionResult<P2pAnswerResult>> {
    const decoded = decodeP2pSignalingCode(offerCode, this.getEffectiveCodecOptions());
    if (!decoded.ok) {
      return { ok: false, error: decoded.error };
    }
    if (decoded.payload.role !== 'offer') {
      return { ok: false, error: 'Offer 코드가 아닙니다. role="offer" 코드를 입력해 주세요.' };
    }

    try {
      this.transition('creating-answer', 'Offer 수락 및 Answer 생성 중...');
      const pc = this.setupPeerConnection();
      await pc.setRemoteDescription({ type: 'offer', sdp: decoded.payload.sdp });
      for (const ice of decoded.payload.iceCandidates) {
        try {
          await pc.addIceCandidate(ice);
        } catch {
          // Best-effort ICE addition: peer may still connect via remaining candidates
        }
      }

      const icePromise = this.gatherIceCandidates(pc);
      const answer = await pc.createAnswer();
      if (!answer?.sdp) {
        this.transition('failed', 'Answer SDP 생성 실패');
        return { ok: false, error: 'Answer SDP를 생성하지 못했습니다.' };
      }
      await pc.setLocalDescription(answer);
      const iceCandidates = await icePromise;

      const sdp = pc.localDescription?.sdp || answer.sdp;
      const nowMs = this.now();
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
        this.transition('failed', encoded.error);
        return { ok: false, error: encoded.error };
      }

      this.sessionId = decoded.payload.sessionId;
      this.role = 'answer';
      if (this.state !== 'connected') {
        this.transition('connecting', 'Answer 코드를 상대에게 전달하면 연결됩니다.');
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
      const msg = err instanceof Error ? err.message : String(err);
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

    try {
      this.transition('connecting', 'Answer 적용 및 P2P 연결 수립 중...');
      await this.pc.setRemoteDescription({ type: 'answer', sdp: decoded.payload.sdp });
      for (const ice of decoded.payload.iceCandidates) {
        try {
          await this.pc.addIceCandidate(ice);
        } catch {
          // Best-effort ICE addition
        }
      }
      this.log(`Answer 수락 완료 (sessionId=${this.sessionId})`);
      return { ok: true, sessionId: this.sessionId };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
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
    if (!method || typeof method !== 'string' || !method.trim()) {
      return Promise.reject(new Error('유효한 MCP JSON-RPC method가 필요합니다.'));
    }
    if (this.pending.size >= P2P_MAX_PENDING_REQUESTS) {
      return Promise.reject(new Error('동시 P2P JSON-RPC 요청 한도를 초과했습니다.'));
    }

    const id = this.nextRpcId++;
    const payload: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method: method.trim(),
      params,
    };
    const serialized = JSON.stringify(payload);
    if (utf8Encoder.encode(serialized).byteLength > P2P_MAX_RPC_MESSAGE_BYTES) {
      return Promise.reject(
        new Error(`요청 크기가 최대 ${P2P_MAX_RPC_MESSAGE_BYTES} 바이트를 초과했습니다.`),
      );
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`P2P JSON-RPC 요청 시간 초과 (${method})`));
      }, timeoutMs);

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
    const serialized = JSON.stringify(response);
    if (utf8Encoder.encode(serialized).byteLength > P2P_MAX_RPC_MESSAGE_BYTES) {
      const fallback: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: response.id,
        error: {
          code: -32000,
          message: `Response exceeds max ${P2P_MAX_RPC_MESSAGE_BYTES} bytes`,
        },
      };
      try {
        this.dc.send(JSON.stringify(fallback));
      } catch {
        // Ignore send failure on closing channel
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
    if (typeof rawData !== 'string') {
      this.sendRawResponse({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: expected UTF-8 text frame' },
      });
      return;
    }

    const parsed = parseP2pJsonRpcMessage(rawData);
    if (parsed.kind === 'error') {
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

    try {
      const result = await this.requestHandler(request.method, request.params ?? {});
      if (hasId) {
        this.sendRawResponse({ jsonrpc: '2.0', id: normalizedId, result });
      }
    } catch (err) {
      if (hasId) {
        const message = err instanceof Error ? err.message : String(err);
        this.sendRawResponse({
          jsonrpc: '2.0',
          id: normalizedId,
          error: { code: -32000, message },
        });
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
    if (this.state !== 'closed') {
      this.transition('closed', 'P2P 세션 종료');
    }
  }

  public reset(): void {
    this.teardownPeerOnly();
    this.sessionId = null;
    this.role = null;
    this.transition('idle');
  }
}

export function createP2pMcpSession(options: P2pMcpSessionOptions = {}): P2pMcpTransport {
  return new P2pMcpTransport(options);
}
