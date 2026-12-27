/**
 * codock-studio-device-adapter.mjs
 * 트랙 20 · 코독 스튜디오(R80+R81 BlocklyWorkspace · 툴박스 · 실행기) ↔ `codock-device-v1` 호스트 브리지
 *
 * 코독 스튜디오(Web `BlocklyWorkspace`/툴박스/실행기, Flutter 스튜디오 모드)와
 * `codock-device-bridge.mjs`(DeviceBridge) 사이를 잇는 **얇은 어댑터**다. 의존성 0(외부 import 없음),
 * 표준 ESM / Node 22.12.0 실행 기준.
 *
 * 책임 (4가지)
 *  1) 권한 요청/부여 게이트 — `device.ble` · `device.serial` · `device.usb` (기본 거부, fail-closed)
 *     · 스튜디오 프롬프트 핸들러(`web-ble`/`web-serial`/`electron`/`flutter`)를 브리지 PermissionGate 에 연결
 *     · ensurePermission(): 승인되지 않으면 절대 진행하지 않는다(자동 승인 없음)
 *     · requestPermission(): 프롬프트 취소(AbortSignal)·시간초과 시 늦게 도착한 승인을 즉시 회수한다
 *  2) 보드 연결/해제 상태 머신 — disconnected → connecting → connected → error → disconnected
 *     · 보드 안에 링크(ble/serial/usb)별 상태를 두고, 보드 대표 상태를 집계한다
 *       (micro:bit 처럼 ble + serial 두 링크를 함께 여는 보드를 지원)
 *     · 상태 전이마다 `{ type: 'board', board, from, to, code, at }` · 링크 전이마다 `{ type: 'link', ... }` 이벤트
 *     · 재연결 가드(reconnect): 연결 중/연결됨 링크 거부 · 쿨다운 · 윈도 내 최대 시도 횟수 · 권한 재확인
 *  3) 스튜디오 모드 전환(web ↔ flutter) 시 비파괴 상태 유지
 *     · 전환은 studioMode 표기만 바꾼다 — 연결·권한·진행 중 요청·세션 ID 를 그대로 보존한다
 *  4) AbortSignal/취소 · 타임아웃 전파 + 안전한 사용자 메시지 매핑
 *     · call(): AbortSignal 로 대기 취소, timeoutMs 는 브리지 resolveTimeout 으로 전파(블로킹 자동 보정 유지)
 *     · 모든 실패는 StudioDeviceAdapterError(고정 한국어 메시지 + 화이트리스트 details)로만 밖에 나간다
 *       — 원시 예외 메시지/스택/details 는 메시지·이벤트·상태 어디에도 싣지 않는다.
 *
 * 브리지와의 결합 방식: 브리지를 import 하지 않고 **주입**받는다(createStudioDeviceAdapter({ bridge })).
 * 브리지 공개 표면(connect/disconnect/reconnect/request/requestPermission/permissionState/grantPermission/
 * denyPermission/revokePermission/getLink/subscribe/dispose)만 사용한다.
 *
 * 규격 문서: ./HARDWARE_BUNDLE_AND_ADAPTER_SPEC.md
 */

export const ADAPTER_VERSION = '1.0.1';
export const ADAPTER_PROTOCOL = 'codock-device-v1';

export const STUDIO_MODES = Object.freeze(['web', 'flutter']);
export const BOARD_STATES = Object.freeze(['disconnected', 'connecting', 'connected', 'error']);
export const ADAPTER_BOARDS = Object.freeze(['microbit', 'spike-prime', 'arduino']);
export const BOARD_NAMESPACES = Object.freeze({
  microbit: 'microbit',
  'spike-prime': 'spikePrime',
  arduino: 'arduino',
});
export const ADAPTER_PERMISSIONS = Object.freeze(['device.ble', 'device.serial', 'device.usb']);
export const LINK_PERMISSIONS = Object.freeze({ ble: 'device.ble', serial: 'device.serial', usb: 'device.usb' });
export const DEFAULT_LINKS = Object.freeze({ microbit: 'ble', 'spike-prime': 'ble', arduino: 'serial' });
export const DEFAULT_PROMPT_KINDS = Object.freeze({
  'device.ble': 'web-ble',
  'device.serial': 'web-serial',
  'device.usb': 'electron',
});
export const PROMPT_KINDS = Object.freeze(['web-ble', 'web-serial', 'electron', 'flutter']);

/** 보드별 `codock.device.<namespace>.<method>` 24메서드 (트랙 8 SDK 3종 × 8블록 / 트랙 12 METHOD_SPECS 와 1:1). */
export const BOARD_METHODS = Object.freeze({
  microbit: Object.freeze([
    'showIcon', 'plotPixel', 'buttonPressed', 'waitForButton', 'acceleration', 'gestureDetected', 'serialWrite', 'bleWrite',
  ]),
  'spike-prime': Object.freeze([
    'motorRunForDegrees', 'motorStart', 'motorStop', 'colorSensor', 'distanceSensorCm', 'hubLedShow', 'speakerBeep', 'hubButtonPressed',
  ]),
  arduino: Object.freeze([
    'pinMode', 'digitalWrite', 'digitalRead', 'analogRead', 'pwmWrite', 'serialBegin', 'serialPrintln', 'delay',
  ]),
});

/** 어댑터가 새로 정의하는 상태/가드 오류 코드(브리지 ERROR_CODES 와 함께 사용). */
export const ADAPTER_ERROR_CODES = Object.freeze({
  ABORTED: 'E_ABORTED',
  STATE: 'E_STATE',
  RECONNECT_BLOCKED: 'E_RECONNECT_BLOCKED',
  NO_TRANSPORT: 'E_NO_TRANSPORT',
});

export const DEFAULT_RECONNECT_POLICY = Object.freeze({
  maxAttempts: 3,
  windowMs: 30000,
  cooldownMs: 1000,
});

/** 사용자에게 보여도 되는 고정 한국어 메시지. 원시 예외 문자열은 절대 여기로 들어오지 않는다. */
export const USER_MESSAGES = Object.freeze({
  E_INVALID_REQUEST: '요청 형식이 올바르지 않아요.',
  E_UNSUPPORTED_BOARD: '이 보드는 지원하지 않아요.',
  E_UNKNOWN_METHOD: '이 블록은 이 보드에서 지원되지 않아요.',
  E_PERMISSION_REQUIRED: '장치 권한을 허용하면 사용할 수 있어요.',
  E_PERMISSION_DENIED: '장치 권한이 거부되었어요. 다시 허용해 주세요.',
  E_INVALID_ARG: '블록 값이 올바르지 않아요. 값을 다시 확인해 주세요.',
  E_OUT_OF_RANGE: '허용 범위를 벗어난 값이에요.',
  E_PAYLOAD_TOO_LARGE: '보낼 내용이 너무 길어요.',
  E_RATE_LIMITED: '요청이 너무 빨라요. 잠시 후 다시 시도해 주세요.',
  E_BUSY: '장치가 다른 작업을 하고 있어요. 잠시 후 다시 시도해 주세요.',
  E_DISCONNECTED: '장치 연결이 끊어졌어요. 다시 연결해 주세요.',
  E_TIMEOUT: '보드가 제한 시간 안에 응답하지 않았어요.',
  E_PROTOCOL_ERROR: '보드 응답을 알아볼 수 없어요. 케이블을 확인하고 다시 연결해 주세요.',
  E_BOARD_ERROR: '보드가 명령을 처리하지 못했어요.',
  E_TRANSPORT_ERROR: '장치와 통신하지 못했어요. 연결을 확인해 주세요.',
  E_PROMPT_UNAVAILABLE: '권한 요청 창을 열 수 없어요. 잠시 후 다시 시도해 주세요.',
  E_BRIDGE_INTERNAL: '장치 기능을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.',
  E_ABORTED: '실행을 취소했어요.',
  E_STATE: '지금 상태에서는 할 수 없는 동작이에요.',
  E_RECONNECT_BLOCKED: '너무 자주 다시 연결하고 있어요. 잠시 후 다시 시도해 주세요.',
  E_NO_TRANSPORT: '연결할 장치를 찾지 못했어요.',
  E_UNKNOWN: '장치 작업을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.',
});

const VALID_PERMISSION_STATES = new Set(['prompt', 'granted', 'denied', 'revoked']);
const VALID_BOARD_STATE_DETAILS = new Set(BOARD_STATES);
const VALID_LINKS = new Set(Object.keys(LINK_PERMISSIONS));
const NUMERIC_DETAIL_KEYS = new Set(['timeoutMs', 'retryAfterMs', 'maxInFlight', 'attempts', 'maxAttempts', 'windowMs', 'cooldownMs']);
const TEXT_DETAIL_KEYS = new Set(['permission', 'board', 'link', 'state', 'method', 'promptKind', 'scope']);
const SAFE_TEXT_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const SAFE_METHOD_RE = /^[A-Za-z0-9_]{1,32}$/;
const SAFE_REASON_RE = /^[a-z0-9-]{1,32}$/i;

let sessionCounter = 0;

function safeText(value, max = 64) {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!text || text.length > max || !SAFE_TEXT_RE.test(text)) return undefined;
  return text;
}

/** 화이트리스트 키만 통과시키는 details 정리기(원시 예외/메시지/details 유출 차단). */
function sanitizeDetails(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (NUMERIC_DETAIL_KEYS.has(key)) {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.ceil(value);
      continue;
    }
    if (TEXT_DETAIL_KEYS.has(key)) {
      const text = safeText(value, 64);
      if (text === undefined) continue;
      if (key === 'permission' && !ADAPTER_PERMISSIONS.includes(text)) continue;
      if (key === 'board' && !ADAPTER_BOARDS.includes(text)) continue;
      if (key === 'link' && !VALID_LINKS.has(text)) continue;
      if (key === 'state' && !VALID_PERMISSION_STATES.has(text) && !VALID_BOARD_STATE_DETAILS.has(text)) continue;
      if (key === 'promptKind' && !PROMPT_KINDS.includes(text)) continue;
      if (key === 'method' && !SAFE_METHOD_RE.test(text)) continue;
      out[key] = text;
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

function extractSafeDetails(error) {
  if (!error || typeof error !== 'object') return undefined;
  if (error instanceof StudioDeviceAdapterError) return sanitizeDetails(error.safeDetails);
  // 브리지(DeviceBridgeError)의 details 에서는 화이트리스트 숫자/검증된 문자열만 꺼낸다.
  return sanitizeDetails(error.details);
}

function safeCodeOf(error) {
  if (error && typeof error === 'object' && typeof error.code === 'string' && Object.hasOwn(USER_MESSAGES, error.code)) {
    return error.code;
  }
  return 'E_UNKNOWN';
}

/** 원시 예외/문자열/브리지 오류를 사용자 안전 메시지 객체로 바꾼다. 입력의 message/details 원문은 버린다. */
export function toUserMessage(error) {
  const rawCode = typeof error === 'string' ? error : (error && typeof error === 'object' && typeof error.code === 'string' ? error.code : null);
  const known = rawCode !== null && Object.hasOwn(USER_MESSAGES, rawCode) && rawCode !== 'E_UNKNOWN';
  const code = known ? rawCode : 'E_UNKNOWN';
  const retryable = Boolean(error && typeof error === 'object' && error.retryable === true);
  const details = extractSafeDetails(error);
  const result = { code, message: USER_MESSAGES[code], retryable };
  if (details) result.details = details;
  return Object.freeze(result);
}

/** 스튜디오가 표시·로깅에 쓰는 유일한 오류 타입. `message` 는 항상 고정 한국어 문장이다. */
export class StudioDeviceAdapterError extends Error {
  constructor(code, { retryable = false, details = undefined } = {}) {
    const resolved = typeof code === 'string' && Object.hasOwn(USER_MESSAGES, code) && code !== 'E_UNKNOWN' ? code : 'E_BRIDGE_INTERNAL';
    super(USER_MESSAGES[resolved]);
    this.name = 'StudioDeviceAdapterError';
    this.code = resolved;
    this.retryable = Boolean(retryable);
    const safe = sanitizeDetails(details);
    if (safe) this.safeDetails = Object.freeze(safe);
  }

  toJSON() {
    const out = { code: this.code, message: USER_MESSAGES[this.code], retryable: this.retryable };
    if (this.safeDetails) out.details = this.safeDetails;
    return out;
  }
}

export function isStudioDeviceAdapterError(value) {
  return value instanceof StudioDeviceAdapterError;
}

/** 원시 오류를 StudioDeviceAdapterError 로 정규화한다(이미 어댑터 오류면 그대로). */
function fromRawError(error, fallbackCode = 'E_BRIDGE_INTERNAL') {
  if (error instanceof StudioDeviceAdapterError) return error;
  const rawCode = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : null;
  const code = rawCode && Object.hasOwn(USER_MESSAGES, rawCode) && rawCode !== 'E_UNKNOWN' ? rawCode : fallbackCode;
  const retryable = Boolean(error && typeof error === 'object' && error.retryable === true);
  const details = extractSafeDetails(error);
  return new StudioDeviceAdapterError(code, { retryable, details });
}

/** R80 `sdk/studio-mode.ts` normalizeStudioMode 와 같은 별칭 규칙. 알 수 없는 값은 web. */
export function normalizeStudioMode(raw) {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (value === 'flutter' || value === 'dart' || value === 'pub' || value === 'pub.dev') return 'flutter';
  if (value === 'web' || value === 'react' || value === 'npm' || value === 'ts' || value === 'typescript') return 'web';
  return 'web';
}

function normalizeTimeoutMs(value) {
  if (value === undefined || value === null) return undefined;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new StudioDeviceAdapterError('E_INVALID_ARG', { retryable: false });
  }
  return Math.ceil(Math.min(numeric, 66000));
}

function makeAbortError(details) {
  return new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.ABORTED, { retryable: false, details });
}

const REQUIRED_BRIDGE_METHODS = Object.freeze([
  'connect', 'disconnect', 'reconnect', 'request', 'subscribe',
  'permissionState', 'grantPermission', 'denyPermission', 'revokePermission', 'requestPermission', 'getLink',
]);

/**
 * 스튜디오 ↔ 브리지 어댑터 생성.
 *
 * @param {object} options
 * @param {object} options.bridge  DeviceBridge 인스턴스(필수)
 * @param {'web'|'flutter'} [options.studioMode='web']  초기 스튜디오 모드
 * @param {Record<string, Function>} [options.promptHandlers]  스튜디오 프롬프트 핸들러
 *        { 'web-ble'|'web-serial'|'electron'|'flutter': async (ctx) => boolean | { granted, reason } }
 * @param {Function} [options.transportFactory]  (board, link) => transport — connect() 에 transport 가 없을 때 사용
 * @param {{maxAttempts?: number, windowMs?: number, cooldownMs?: number}} [options.reconnectPolicy]
 * @param {Function} [options.now]  테스트용 시계
 * @param {Function} [options.assessModeSwitch]  (from, to) => impact — R80 assessStudioSwitch 요약을 전환 결과에 첨부
 * @param {boolean} [options.disposeBridge=false]  adapter.dispose() 시 브리지도 dispose 할지
 */
export function createStudioDeviceAdapter(options = {}) {
  const bridge = options.bridge;
  if (!bridge || typeof bridge !== 'object') {
    throw new TypeError('createStudioDeviceAdapter: options.bridge (DeviceBridge 인스턴스)가 필요합니다.');
  }
  for (const name of REQUIRED_BRIDGE_METHODS) {
    if (typeof bridge[name] !== 'function') {
      throw new TypeError(`createStudioDeviceAdapter: bridge.${name}() 메서드가 필요합니다.`);
    }
  }
  return new StudioDeviceAdapter(options);
}

class StudioDeviceAdapter {
  constructor(options) {
    this.bridge = options.bridge;
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.transportFactory = typeof options.transportFactory === 'function' ? options.transportFactory : null;
    this.assessModeSwitch = typeof options.assessModeSwitch === 'function' ? options.assessModeSwitch : null;
    this.disposeBridgeOnDispose = options.disposeBridge === true;

    const policy = options.reconnectPolicy && typeof options.reconnectPolicy === 'object' ? options.reconnectPolicy : {};
    this.reconnectPolicy = Object.freeze({
      maxAttempts: Number.isInteger(policy.maxAttempts) && policy.maxAttempts > 0 ? policy.maxAttempts : DEFAULT_RECONNECT_POLICY.maxAttempts,
      windowMs: Number.isFinite(policy.windowMs) && policy.windowMs > 0 ? policy.windowMs : DEFAULT_RECONNECT_POLICY.windowMs,
      cooldownMs: Number.isFinite(policy.cooldownMs) && policy.cooldownMs >= 0 ? policy.cooldownMs : DEFAULT_RECONNECT_POLICY.cooldownMs,
    });

    this.sessionId = `sess-${++sessionCounter}`;
    this._studioMode = normalizeStudioMode(options.studioMode);
    this.modeSwitchCount = 0;
    this.disposed = false;

    this.listeners = new Set();
    this.listenerErrors = [];
    this.backgroundErrors = [];
    this.installedPromptKinds = [];

    this.boards = new Map();
    for (const board of ADAPTER_BOARDS) {
      this.boards.set(board, {
        board,
        state: 'disconnected',
        link: null,
        links: new Map(),
        lastErrorCode: null,
        lastUserMessage: null,
        connectedAt: null,
        updatedAt: this.now(),
        generation: 0,
        manualDisconnectActive: false,
        reconnectAttempts: [],
        reconnectBlockedUntil: 0,
      });
    }

    this.offBridge = this.bridge.subscribe((envelope) => this.handleBridgeEvent(envelope));
    this.installPromptHandlers(options.promptHandlers);
  }

  /* ───────────────────────── 공통: 이벤트 · 상태 조회 ───────────────────────── */

  get studioMode() {
    return this._studioMode;
  }

  subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('subscribe(listener): 함수가 필요합니다.');
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(payload) {
    for (const listener of [...this.listeners]) {
      try {
        listener(payload);
      } catch (err) {
        // 리스너 예외는 격리하고 개수만 센다(원시 메시지는 보관하지 않는다).
        this.listenerErrors.push({ type: typeof payload?.type === 'string' ? payload.type : null, at: this.now() });
      }
    }
  }

  requireBoard(board) {
    const rec = typeof board === 'string' ? this.boards.get(board) : undefined;
    if (!rec) {
      throw new StudioDeviceAdapterError('E_UNSUPPORTED_BOARD', { retryable: false, details: { board } });
    }
    return rec;
  }

  assertPermission(permission) {
    if (typeof permission !== 'string' || !ADAPTER_PERMISSIONS.includes(permission)) {
      throw new StudioDeviceAdapterError('E_INVALID_REQUEST', { retryable: false });
    }
  }

  linkEntry(rec, link) {
    const existing = rec.links.get(link);
    if (existing) return existing;
    const fresh = Object.seal({ state: 'disconnected', code: null });
    rec.links.set(link, fresh);
    return fresh;
  }

  computeAggregateState(rec) {
    const entries = [...rec.links.values()];
    if (entries.some((entry) => entry.state === 'connected')) return 'connected';
    if (entries.some((entry) => entry.state === 'connecting')) return 'connecting';
    const errored = entries.find((entry) => entry.state === 'error');
    if (errored) return { error: errored.code ?? 'E_BRIDGE_INTERNAL' };
    return 'disconnected';
  }

  /** 링크 상태를 바꾸고, 보드 대표 상태가 달라지면 board 이벤트를 방출한다. */
  setLinkState(rec, link, to, code = null) {
    const entry = this.linkEntry(rec, link);
    const fromLink = entry.state;
    const resolvedCode = typeof code === 'string' && Object.hasOwn(USER_MESSAGES, code) ? code : 'E_BRIDGE_INTERNAL';
    entry.state = to;
    entry.code = to === 'error' ? resolvedCode : null;
    if (fromLink !== to) {
      this.emit({ type: 'link', board: rec.board, link, from: fromLink, to, code: entry.code, at: this.now() });
    }
    const aggregate = this.computeAggregateState(rec);
    const next = typeof aggregate === 'string' ? aggregate : 'error';
    if (next === rec.state) return false;
    const from = rec.state;
    rec.state = next;
    rec.updatedAt = this.now();
    rec.link = link;
    if (next === 'connected') {
      rec.connectedAt = rec.updatedAt;
      rec.lastErrorCode = null;
      rec.lastUserMessage = null;
    } else if (next === 'error') {
      rec.lastErrorCode = typeof aggregate === 'object' ? aggregate.error : 'E_BRIDGE_INTERNAL';
      rec.lastUserMessage = USER_MESSAGES[rec.lastErrorCode];
    } else if (next === 'disconnected') {
      rec.lastErrorCode = null;
      rec.lastUserMessage = null;
    }
    this.emit({
      type: 'board',
      board: rec.board,
      from,
      to: next,
      link,
      code: next === 'error' ? rec.lastErrorCode : null,
      at: rec.updatedAt,
    });
    return true;
  }

  getBoardStatus(board) {
    const rec = this.requireBoard(board);
    const now = this.now();
    const attempts = this.pruneAttempts(rec, now);
    const links = {};
    for (const [link, entry] of rec.links.entries()) {
      links[link] = Object.freeze({ state: entry.state, code: entry.code });
    }
    return Object.freeze({
      board,
      state: rec.state,
      link: rec.link,
      lastErrorCode: rec.lastErrorCode,
      lastUserMessage: rec.lastUserMessage,
      connectedAt: rec.connectedAt,
      hasBridgeLink: Boolean(this.bridge.getLink(board, null)),
      links: Object.freeze(links),
      reconnect: Object.freeze({
        attemptsInWindow: attempts.length,
        maxAttempts: this.reconnectPolicy.maxAttempts,
        windowMs: this.reconnectPolicy.windowMs,
        cooldownMs: this.reconnectPolicy.cooldownMs,
        blockedUntil: rec.reconnectBlockedUntil,
      }),
    });
  }

  getStatusSummary() {
    const boards = {};
    for (const board of ADAPTER_BOARDS) boards[board] = this.getBoardStatus(board);
    const permissions = {};
    for (const permission of ADAPTER_PERMISSIONS) permissions[permission] = this.permissionState(permission);
    return Object.freeze({
      adapterVersion: ADAPTER_VERSION,
      protocol: ADAPTER_PROTOCOL,
      studioMode: this._studioMode,
      sessionId: this.sessionId,
      modeSwitchCount: this.modeSwitchCount,
      boards: Object.freeze(boards),
      permissions: Object.freeze(permissions),
      backgroundErrorCount: this.backgroundErrors.length,
      listenerErrorCount: this.listenerErrors.length,
    });
  }

  /* ───────────────────────── 1) 권한 요청/부여 게이트 ───────────────────────── */

  /** 스튜디오 프롬프트 핸들러를 브리지 PermissionGate 에 설치한다(이미 있는 핸들러는 덮어쓰지 않는다). */
  installPromptHandlers(handlers) {
    if (!handlers || typeof handlers !== 'object') return;
    const gate = this.bridge.permissions && typeof this.bridge.permissions === 'object'
      ? this.bridge.permissions.promptHandlers
      : null;
    if (!gate || typeof gate !== 'object') return;
    for (const [kind, handler] of Object.entries(handlers)) {
      if (typeof handler !== 'function') continue;
      if (typeof gate[kind] === 'function') continue;
      gate[kind] = (ctx) => handler({ permission: ctx?.permission ?? null, board: ctx?.board ?? null, kind: ctx?.kind ?? kind });
      this.installedPromptKinds.push(kind);
    }
  }

  permissionState(permission) {
    this.assertPermission(permission);
    try {
      return this.bridge.permissionState(permission);
    } catch (err) {
      throw fromRawError(err);
    }
  }

  getPermissionSnapshot() {
    const snapshot = {};
    for (const permission of ADAPTER_PERMISSIONS) snapshot[permission] = this.permissionState(permission);
    return Object.freeze(snapshot);
  }

  grantPermission(permission, options = {}) {
    this.assertPermission(permission);
    try {
      return this.bridge.grantPermission(permission, { source: 'studio', kind: typeof options.kind === 'string' ? options.kind : null });
    } catch (err) {
      throw fromRawError(err);
    }
  }

  denyPermission(permission, options = {}) {
    this.assertPermission(permission);
    try {
      return this.bridge.denyPermission(permission, { reason: typeof options.reason === 'string' ? options.reason : 'user-denied' });
    } catch (err) {
      throw fromRawError(err);
    }
  }

  revokePermission(permission) {
    this.assertPermission(permission);
    try {
      return this.bridge.revokePermission(permission);
    } catch (err) {
      throw fromRawError(err);
    }
  }

  /**
   * 엄격 게이트(자동 프롬프트 없음): 승인 상태일 때만 통과하고, 아니면 E_PERMISSION_REQUIRED / E_PERMISSION_DENIED.
   * connect() · reconnect() · 실행기 사전 점검이 이걸 쓴다.
   */
  ensurePermission(permission, options = {}) {
    this.assertPermission(permission);
    const board = typeof options.board === 'string' && ADAPTER_BOARDS.includes(options.board) ? options.board : null;
    const state = this.permissionState(permission);
    if (state === 'granted') return Object.freeze({ permission, granted: true, state, cached: true });
    const code = state === 'prompt' ? 'E_PERMISSION_REQUIRED' : 'E_PERMISSION_DENIED';
    throw new StudioDeviceAdapterError(code, { retryable: false, details: { permission, board: board ?? undefined, state } });
  }

  /**
   * 스튜디오 [권한 허용] 버튼 경로 — 브리지 PermissionGate.request 로 라우팅한다.
   * · 이미 승인됨 → cached:true (프롬프트 다시 안 뜸)
   * · 거부 → { granted:false, state:'denied' } 반환 (throw 아님 — UI 표시용)
   * · AbortSignal/시간초과 → E_ABORTED/E_TIMEOUT 으로 거부하고, 늦게 승인되면 즉시 회수한다.
   */
  async requestPermission(permission, options = {}) {
    this.assertPermission(permission);
    const board = typeof options.board === 'string' && ADAPTER_BOARDS.includes(options.board) ? options.board : null;
    const kind = typeof options.kind === 'string' && PROMPT_KINDS.includes(options.kind) ? options.kind : null;
    const signal = options.signal ?? null;
    if (signal && signal.aborted) {
      throw makeAbortError({ permission, board: board ?? undefined });
    }
    const timeoutMs = normalizeTimeoutMs(options.timeoutMs);
    const pending = Promise.resolve().then(() => this.bridge.requestPermission(permission, { board, kind }));
    let result;
    try {
      result = await this.raceOperation(pending, { signal, timeoutMs });
    } catch (err) {
      const adapterErr = fromRawError(err);
      if (adapterErr.code === ADAPTER_ERROR_CODES.ABORTED || adapterErr.code === 'E_TIMEOUT') {
        // 취소/시간초과 뒤 프롬프트가 늦게 승인되면 무단 승인으로 남지 않게 즉시 회수한다.
        pending.then(
          (late) => {
            if (late && late.granted === true) {
              try {
                this.bridge.revokePermission(permission);
              } catch (revokeErr) {
                this.backgroundErrors.push({ scope: 'permission-auto-revoke', code: safeCodeOf(revokeErr), at: this.now() });
              }
            }
          },
          (lateErr) => {
            this.backgroundErrors.push({ scope: 'permission-late-settle', code: safeCodeOf(lateErr), at: this.now() });
          },
        );
      }
      throw adapterErr;
    }
    const promptReason = result && typeof result.reason === 'string' && SAFE_REASON_RE.test(result.reason) ? result.reason : null;
    return Object.freeze({
      permission,
      granted: Boolean(result && result.granted === true),
      cached: Boolean(result && result.cached === true),
      state: result && VALID_PERMISSION_STATES.has(result.state) ? result.state : 'denied',
      promptKind: result && PROMPT_KINDS.includes(result.promptKind) ? result.promptKind : null,
      reason: promptReason,
    });
  }

  /* ───────────────────────── 2) 보드 연결/해제 상태 머신 ───────────────────────── */

  resolveTransport(board, link, factoryOverride) {
    if (typeof factoryOverride === 'function') return factoryOverride(board, link);
    if (typeof this.transportFactory === 'function') return this.transportFactory(board, link);
    return null;
  }

  /** 브리지의 연결/핸드셰이크 대기를 취소할 때 조용히 정리한다(오류 코드만 기록). */
  async tryBridgeDisconnect(board, link, reason) {
    try {
      await this.bridge.disconnect(board, { link: link ?? null, reason });
      return true;
    } catch (err) {
      const code = safeCodeOf(err);
      if (code !== 'E_DISCONNECTED') {
        this.backgroundErrors.push({ scope: 'cancel-disconnect', board, link: link ?? null, code, at: this.now() });
      }
      return false;
    }
  }

  /**
   * 보드 연결: disconnected → connecting → connected (실패/취소 시 → error).
   * · 같은 링크가 이미 connected/connecting 이면 E_STATE. 다른 링크 추가(예: micro:bit serial)는 허용.
   * · 권한 게이트를 먼저 통과해야 한다(미승인이면 상태 변화 없이 거부).
   * · timeoutMs → 브리지 handshakeTimeoutMs 로 전파. signal 로 대기 취소 시 핸드셰이크를 취소·정리한다.
   */
  async connect(board, options = {}) {
    const rec = this.requireBoard(board);
    const transport = options.transport ?? this.resolveTransport(board, options.link ?? null, options.transportFactory);
    const link = options.link ?? (transport && typeof transport.kind === 'string' ? transport.kind : DEFAULT_LINKS[board]);
    if (!Object.hasOwn(LINK_PERMISSIONS, link)) {
      throw new StudioDeviceAdapterError('E_INVALID_REQUEST', { retryable: false, details: { board } });
    }
    const existingEntry = rec.links.get(link);
    if (existingEntry && (existingEntry.state === 'connected' || existingEntry.state === 'connecting')) {
      throw new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.STATE, { retryable: false, details: { board, link, state: existingEntry.state } });
    }
    if (!transport) {
      this.setLinkState(rec, link, 'error', ADAPTER_ERROR_CODES.NO_TRANSPORT);
      throw new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.NO_TRANSPORT, { retryable: false, details: { board, link } });
    }
    const required = [...(options.permissions ?? (Array.isArray(transport.permissions) && transport.permissions.length > 0 ? transport.permissions : [LINK_PERMISSIONS[link]]))];
    for (const permission of required) {
      this.assertPermission(permission);
      this.ensurePermission(permission, { board }); // fail-closed
    }
    const signal = options.signal ?? null;
    if (signal && signal.aborted) {
      throw makeAbortError({ board, link });
    }
    const handshakeTimeoutMs = normalizeTimeoutMs(options.handshakeTimeoutMs ?? options.timeoutMs);
    const generation = ++rec.generation;
    this.setLinkState(rec, link, 'connecting');
    const connectOptions = { link, permissions: required };
    if (handshakeTimeoutMs !== undefined) connectOptions.handshakeTimeoutMs = handshakeTimeoutMs;
    const pending = Promise.resolve().then(() => this.bridge.connect(board, transport, connectOptions));
    try {
      await this.raceOperation(pending, { signal });
      if (rec.generation !== generation) {
        throw new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.STATE, { retryable: false, details: { board, link } });
      }
      this.setLinkState(rec, link, 'connected');
      return Object.freeze({
        board,
        link,
        state: 'connected',
        permissions: Object.freeze([...required]),
        transportKind: typeof transport.kind === 'string' ? transport.kind : link,
      });
    } catch (err) {
      const adapterErr = fromRawError(err, 'E_TRANSPORT_ERROR');
      if (adapterErr.code === ADAPTER_ERROR_CODES.ABORTED) {
        await this.tryBridgeDisconnect(board, link, 'aborted');
      }
      if (rec.generation === generation) {
        this.setLinkState(rec, link, 'error', adapterErr.code);
      }
      throw adapterErr;
    }
  }

  async disconnect(board, options = {}) {
    const rec = this.requireBoard(board);
    const link = typeof options.link === 'string' && VALID_LINKS.has(options.link) ? options.link : null;
    const reason = typeof options.reason === 'string' && SAFE_REASON_RE.test(options.reason) ? options.reason : 'user';
    const targets = [...rec.links.entries()].filter(([name, entry]) => entry.state !== 'disconnected' && (link === null || name === link)).map(([name]) => name);
    if (targets.length === 0 && rec.state === 'disconnected') {
      return Object.freeze({ board, state: 'disconnected', noop: true, disconnected: Object.freeze([]) });
    }
    rec.generation += 1;
    rec.manualDisconnectActive = true;
    let disconnectedLinks = [];
    try {
      disconnectedLinks = await this.bridge.disconnect(board, { link, reason });
    } catch (err) {
      if (safeCodeOf(err) !== 'E_DISCONNECTED') throw fromRawError(err);
      // E_DISCONNECTED = 연결된 링크가 이미 없음 → disconnected 로 간주
    } finally {
      rec.manualDisconnectActive = false;
    }
    const links = Array.isArray(disconnectedLinks) ? [...disconnectedLinks] : [];
    for (const name of targets) this.setLinkState(rec, name, 'disconnected');
    if (link === null) {
      for (const [name, entry] of rec.links.entries()) {
        if (entry.state !== 'disconnected') this.setLinkState(rec, name, 'disconnected');
      }
    }
    if (rec.state !== 'disconnected' && this.computeAggregateState(rec) === 'disconnected') {
      this.setLinkState(rec, rec.link ?? link ?? DEFAULT_LINKS[board], 'disconnected');
    }
    return Object.freeze({ board, state: rec.state, noop: false, disconnected: Object.freeze(links) });
  }

  pruneAttempts(rec, now) {
    rec.reconnectAttempts = rec.reconnectAttempts.filter((stamp) => now - stamp < this.reconnectPolicy.windowMs);
    return rec.reconnectAttempts;
  }

  /**
   * 재연결 가드:
   *  - 대상 링크가 connected / connecting 이면 E_STATE
   *  - 브리지에 링크가 없으면(첫 연결 전) E_STATE
   *  - 링크 필요 권한이 회수/거부면 E_PERMISSION_REQUIRED / E_PERMISSION_DENIED
   *  - 마지막 시도 후 cooldownMs 미경과 → E_RECONNECT_BLOCKED(retryAfterMs)
   *  - windowMs 안 시도 maxAttempts 회 도달 → E_RECONNECT_BLOCKED(retryAfterMs)
   */
  async reconnect(board, options = {}) {
    const rec = this.requireBoard(board);
    const defaultLink = [...rec.links.entries()].find(([, entry]) => entry.state === 'error')?.[0] ?? rec.link ?? DEFAULT_LINKS[board];
    const link = options.link ?? defaultLink;
    if (!Object.hasOwn(LINK_PERMISSIONS, link)) {
      throw new StudioDeviceAdapterError('E_INVALID_REQUEST', { retryable: false, details: { board } });
    }
    const entry = rec.links.get(link);
    if (entry && (entry.state === 'connected' || entry.state === 'connecting')) {
      throw new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.STATE, { retryable: false, details: { board, link, state: entry.state } });
    }
    const linkState = this.bridge.getLink(board, link);
    if (!linkState) {
      throw new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.STATE, { retryable: false, details: { board, link, state: rec.state } });
    }
    const required = Array.isArray(linkState.permissions) && linkState.permissions.length > 0 ? [...linkState.permissions] : [LINK_PERMISSIONS[link]];
    for (const permission of required) {
      this.assertPermission(permission);
      this.ensurePermission(permission, { board });
    }
    const signal = options.signal ?? null;
    if (signal && signal.aborted) {
      throw makeAbortError({ board, link });
    }
    const now = this.now();
    const attempts = this.pruneAttempts(rec, now);
    const blockedUntil = rec.reconnectBlockedUntil ?? 0;
    if (now < blockedUntil) {
      throw new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.RECONNECT_BLOCKED, {
        retryable: true,
        details: { board, link, retryAfterMs: Math.max(1, Math.ceil(blockedUntil - now)), cooldownMs: this.reconnectPolicy.cooldownMs },
      });
    }
    if (attempts.length >= this.reconnectPolicy.maxAttempts) {
      const retryAfterMs = Math.max(1, Math.ceil(this.reconnectPolicy.windowMs - (now - attempts[0])));
      throw new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.RECONNECT_BLOCKED, {
        retryable: true,
        details: { board, link, retryAfterMs, attempts: attempts.length, maxAttempts: this.reconnectPolicy.maxAttempts, windowMs: this.reconnectPolicy.windowMs },
      });
    }
    const handshakeTimeoutMs = normalizeTimeoutMs(options.handshakeTimeoutMs ?? options.timeoutMs);
    attempts.push(now);
    rec.reconnectBlockedUntil = now + this.reconnectPolicy.cooldownMs;
    const generation = ++rec.generation;
    this.setLinkState(rec, link, 'connecting');
    const reconnectOptions = { link };
    if (handshakeTimeoutMs !== undefined) reconnectOptions.handshakeTimeoutMs = handshakeTimeoutMs;
    const pending = Promise.resolve().then(() => this.bridge.reconnect(board, reconnectOptions));
    try {
      await this.raceOperation(pending, { signal });
      if (rec.generation !== generation) {
        throw new StudioDeviceAdapterError(ADAPTER_ERROR_CODES.STATE, { retryable: false, details: { board, link } });
      }
      this.setLinkState(rec, link, 'connected');
      return Object.freeze({ board, link, state: rec.state, reconnected: true, attemptsInWindow: attempts.length });
    } catch (err) {
      const adapterErr = fromRawError(err, 'E_TRANSPORT_ERROR');
      if (adapterErr.code === ADAPTER_ERROR_CODES.ABORTED) {
        await this.tryBridgeDisconnect(board, link, 'aborted');
      }
      if (rec.generation === generation) {
        this.setLinkState(rec, link, 'error', adapterErr.code);
      }
      throw adapterErr;
    }
  }

  /* ───────────────────────── 3) 스튜디오 모드 전환(비파괴) ───────────────────────── */

  /**
   * web ↔ flutter 전환. 브리지·트랜스포트·세션을 건드리지 않는다(연결/권한/진행 중 요청 유지).
   * R80+81 `handleStudioModeChange` 처럼 전환 영향 요약은 assessModeSwitch 콜백으로만 받는다.
   */
  setStudioMode(next) {
    const normalized = normalizeStudioMode(next);
    const from = this._studioMode;
    const connectedBoards = ADAPTER_BOARDS.filter((board) => this.boards.get(board).state === 'connected');
    if (normalized === from) {
      return Object.freeze({ from, to: normalized, changed: false, sessionPreserved: true, sessionId: this.sessionId, connectedBoards: Object.freeze(connectedBoards) });
    }
    this._studioMode = normalized;
    this.modeSwitchCount += 1;
    let impact = null;
    if (this.assessModeSwitch) {
      try {
        impact = this.assessModeSwitch(from, normalized);
      } catch (err) {
        this.backgroundErrors.push({ scope: 'assess-mode-switch', code: safeCodeOf(err), at: this.now() });
      }
    }
    this.emit({ type: 'studio.mode', from, to: normalized, sessionId: this.sessionId, at: this.now() });
    const result = {
      from,
      to: normalized,
      changed: true,
      sessionPreserved: true,
      sessionId: this.sessionId,
      connectedBoards: Object.freeze(connectedBoards),
      grantedPermissions: Object.freeze(ADAPTER_PERMISSIONS.filter((permission) => this.permissionState(permission) === 'granted')),
    };
    if (impact !== null) result.impact = impact;
    return Object.freeze(result);
  }

  toggleStudioMode() {
    return this.setStudioMode(this._studioMode === 'web' ? 'flutter' : 'web');
  }

  /* ───────────────────────── 4) 실행기 호출 · 취소 · 시간초과 ───────────────────────── */

  /**
   * AbortSignal 대기 취소 + (선택) 어댑터 측 타임아웃을 promise 에 씌운다.
   * 먼저 끝난 쪽이 결과를 정하고, 원 promise 의 나중 결과는 버린다(핸들러는 붙어 있어 미처리 거부 없음).
   */
  raceOperation(promise, { signal = null, timeoutMs = undefined } = {}) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
        settle(value);
      };
      const onAbort = () => finish(reject, makeAbortError());
      if (signal) {
        if (signal.aborted) {
          finish(reject, makeAbortError());
          return;
        }
        if (typeof signal.addEventListener === 'function') {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          finish(reject, new StudioDeviceAdapterError('E_TIMEOUT', { retryable: true, details: { timeoutMs } }));
        }, timeoutMs);
      }
      Promise.resolve(promise).then(
        (value) => finish(resolve, value),
        (err) => finish(reject, err),
      );
    });
  }

  /**
   * 실행기(runner)가 블록이 렌더한 `codock.device.<ns>.<method>(...)` 호출을 그대로 받는 창구.
   *  - timeoutMs 는 브리지 request 의 timeoutMs 로 전파(블로킹 자동 보정은 브리지 resolveTimeout 이 유지)
   *  - signal 로 대기만 취소한다(이미 보드로 나간 명령은 되돌릴 수 없음 — 브리지 타임아웃/orphan 정리 규칙을 따른다)
   *  - 실패는 항상 StudioDeviceAdapterError 로만 던진다.
   */
  async call(board, method, args = [], options = {}) {
    const rec = this.requireBoard(board);
    const safeMethod = typeof method === 'string' && SAFE_METHOD_RE.test(method) ? method : null;
    const signal = options.signal ?? null;
    if (signal && signal.aborted) {
      throw makeAbortError({ board, ...(safeMethod ? { method: safeMethod } : {}) });
    }
    const requestOptions = {};
    if (options.timeoutMs !== undefined) {
      const timeoutMs = Number(options.timeoutMs);
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw new StudioDeviceAdapterError('E_INVALID_ARG', { retryable: false });
      }
      requestOptions.timeoutMs = Math.ceil(timeoutMs);
    }
    if (typeof options.id === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(options.id)) requestOptions.id = options.id;

    this.emit({ type: 'request', phase: 'start', board, method: safeMethod, at: this.now() });
    const pending = Promise.resolve().then(() => this.bridge.request(board, method, args ?? [], requestOptions));
    try {
      const result = await this.raceOperation(pending, { signal });
      this.emit({ type: 'request', phase: 'ok', board, method: safeMethod, at: this.now() });
      return result;
    } catch (err) {
      const adapterErr = fromRawError(err);
      if (adapterErr.code === 'E_DISCONNECTED' && rec.state === 'connected' && !rec.manualDisconnectActive) {
        // 호출 시점에 링크가 ready 가 아니면 해당 링크를 error 로 표시한다.
        for (const [link, entry] of [...rec.links.entries()]) {
          if (entry.state !== 'connected') continue;
          const linkState = this.bridge.getLink(board, link);
          if (!linkState || linkState.status !== 'ready') this.setLinkState(rec, link, 'error', 'E_DISCONNECTED');
        }
      }
      this.emit({ type: 'request', phase: 'error', board, method: safeMethod, code: adapterErr.code, at: this.now() });
      throw adapterErr;
    }
  }

  /**
   * 실행기 1회 실행용 `codock` 런타임 클라이언트.
   *   const client = adapter.createClient({ signal: abortController.signal });
   *   await client.device.microbit.showIcon("HEART");
   * 24메서드(microbit 8 · spikePrime 8 · arduino 8)를 노출한다.
   */
  createClient(options = {}) {
    const fixedOptions = {};
    if (options.signal !== undefined) fixedOptions.signal = options.signal;
    if (options.timeoutMs !== undefined) fixedOptions.timeoutMs = options.timeoutMs;
    const device = Object.create(null);
    for (const board of ADAPTER_BOARDS) {
      const methods = Object.create(null);
      for (const method of BOARD_METHODS[board]) {
        methods[method] = (...methodArgs) => this.call(board, method, methodArgs, fixedOptions);
      }
      device[BOARD_NAMESPACES[board]] = Object.freeze(methods);
    }
    return Object.freeze({ device: Object.freeze(device) });
  }

  /* ───────────────────────── 브리지 이벤트 구독 ───────────────────────── */

  handleBridgeEvent(envelope) {
    if (!envelope || envelope.type !== 'event' || typeof envelope.event !== 'string') return;
    const data = envelope.data && typeof envelope.data === 'object' ? envelope.data : {};
    if (envelope.event === 'permission.granted' || envelope.event === 'permission.denied' || envelope.event === 'permission.revoked') {
      const state = envelope.event === 'permission.granted' ? 'granted' : envelope.event === 'permission.denied' ? 'denied' : 'revoked';
      const permission = typeof data.permission === 'string' && ADAPTER_PERMISSIONS.includes(data.permission) ? data.permission : null;
      const reason = typeof data.reason === 'string' && SAFE_REASON_RE.test(data.reason) ? data.reason : null;
      const kind = typeof data.kind === 'string' && PROMPT_KINDS.includes(data.kind) ? data.kind : null;
      const source = typeof data.source === 'string' && SAFE_REASON_RE.test(data.source) ? data.source : null;
      this.emit({
        type: 'permission',
        permission,
        state,
        source,
        kind,
        reason,
        at: typeof data.at === 'number' && Number.isFinite(data.at) ? data.at : this.now(),
      });
      return;
    }
    if (envelope.event === 'device.disconnected') {
      const rec = this.boards.get(envelope.board);
      if (!rec || rec.manualDisconnectActive) return;
      const link = typeof envelope.link === 'string' && VALID_LINKS.has(envelope.link) ? envelope.link : rec.link;
      if (!link) return;
      const entry = rec.links.get(link);
      if (entry && entry.state === 'connected') {
        this.setLinkState(rec, link, 'error', 'E_DISCONNECTED');
      }
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (typeof this.offBridge === 'function') {
      this.offBridge();
      this.offBridge = null;
    }
    this.listeners.clear();
    if (this.disposeBridgeOnDispose && typeof this.bridge.dispose === 'function') {
      try {
        this.bridge.dispose();
      } catch (err) {
        this.backgroundErrors.push({ scope: 'dispose-bridge', code: safeCodeOf(err), at: this.now() });
      }
    }
  }
}

/** 테스트·문서용 계약 요약(고정 값). */
export function describeAdapterContract() {
  return Object.freeze({
    version: ADAPTER_VERSION,
    protocol: ADAPTER_PROTOCOL,
    boards: ADAPTER_BOARDS,
    namespaces: BOARD_NAMESPACES,
    permissions: ADAPTER_PERMISSIONS,
    states: BOARD_STATES,
    studioModes: STUDIO_MODES,
    methods: BOARD_METHODS,
    errorCodes: Object.freeze([...Object.keys(USER_MESSAGES)]),
    reconnectPolicy: DEFAULT_RECONNECT_POLICY,
  });
}
