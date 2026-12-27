/**
 * Codock 차세대 하드웨어 런타임 — `codock-device-v1` 호스트 브리지 독립 프로토타입
 * ---------------------------------------------------------------------------
 * - Zero-dependency ESM, Node 22.12.0 실행 기준 (표준 전역 TextEncoder / setTimeout / Promise 만 사용)
 * - 트랙 8 공식 하드웨어 SDK 3종(microbit · spike-prime · arduino, 각 8메서드 = 총 24메서드)의
 *   `codock.device.<board>.*` API 표면과 펌웨어 에이전트(`*_codock_agent.*`) 명령을 1:1 로 미러링한다.
 * - 구성: 프로토콜 봉투(요청/응답/이벤트/에러) · 권한 게이트 · 레이트리밋 · 페이로드 상한 ·
 *   입력 검증 · 타임아웃/단선 복구 · 인메모리 Mock 트랜스포트 · 3보드 펌웨어 시뮬레이터 ·
 *   `createCodockDevice()`(codock.device 네임스페이스 생성기)
 *
 * 스펙 문서: ./CODOCK_DEVICE_BRIDGE_SPEC.md
 */

export const BRIDGE_PROTOCOL = 'codock-device-v1';
export const PROTOCOL_VERSION = 1;

export const PERMISSIONS = Object.freeze({
  BLE: 'device.ble',
  SERIAL: 'device.serial',
  USB: 'device.usb',
});
export const ALL_PERMISSIONS = Object.freeze(['device.ble', 'device.serial', 'device.usb']);

export const BOARDS = Object.freeze(['microbit', 'spike-prime', 'arduino']);
export const BOARD_NAMESPACES = Object.freeze({
  microbit: 'microbit',
  'spike-prime': 'spikePrime',
  arduino: 'arduino',
});
export const DEFAULT_LINKS = Object.freeze({
  microbit: 'ble',
  'spike-prime': 'ble',
  arduino: 'serial',
});
export const LINK_PERMISSIONS = Object.freeze({
  ble: 'device.ble',
  serial: 'device.serial',
  usb: 'device.usb',
});
export const DEFAULT_PROMPT_ROUTES = Object.freeze({
  'device.ble': 'web-ble',
  'device.serial': 'web-serial',
  'device.usb': 'electron',
});

/** 시큐리티 경계 수치 (스펙 §7 표와 동일). */
export const LIMITS = Object.freeze({
  MAX_ENVELOPE_BYTES: 4096,
  MAX_BOARD_LINE_BYTES: 1024,
  MAX_TEXT_CHARS: 256,
  MAX_REQUEST_ID_CHARS: 64,
  MAX_IN_FLIGHT_PER_BOARD: 4,
  DEFAULT_TIMEOUT_MS: 1000,
  MIN_TIMEOUT_MS: 10,
  MAX_TIMEOUT_MS: 66000,
  LONG_POLL_TIMEOUT_MS: 30000,
  HANDSHAKE_TIMEOUT_MS: 1500,
  MAX_BLOCKING_MS: 60000,
  RATE_LIMIT_CAPACITY: 20,
  RATE_LIMIT_REFILL_PER_SEC: 20,
});

/** `codock-device-v1` 에러 코드 (스펙 §4.6 표와 동일). */
export const ERROR_CODES = Object.freeze({
  INVALID_REQUEST: 'E_INVALID_REQUEST',
  UNSUPPORTED_BOARD: 'E_UNSUPPORTED_BOARD',
  UNKNOWN_METHOD: 'E_UNKNOWN_METHOD',
  PERMISSION_REQUIRED: 'E_PERMISSION_REQUIRED',
  PERMISSION_DENIED: 'E_PERMISSION_DENIED',
  INVALID_ARG: 'E_INVALID_ARG',
  OUT_OF_RANGE: 'E_OUT_OF_RANGE',
  PAYLOAD_TOO_LARGE: 'E_PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'E_RATE_LIMITED',
  BUSY: 'E_BUSY',
  DISCONNECTED: 'E_DISCONNECTED',
  TIMEOUT: 'E_TIMEOUT',
  PROTOCOL_ERROR: 'E_PROTOCOL_ERROR',
  BOARD_ERROR: 'E_BOARD_ERROR',
  TRANSPORT_ERROR: 'E_TRANSPORT_ERROR',
  PROMPT_UNAVAILABLE: 'E_PROMPT_UNAVAILABLE',
  BRIDGE_INTERNAL: 'E_BRIDGE_INTERNAL',
});

const RETRYABLE_CODES = new Set([
  ERROR_CODES.RATE_LIMITED,
  ERROR_CODES.BUSY,
  ERROR_CODES.DISCONNECTED,
  ERROR_CODES.TIMEOUT,
  ERROR_CODES.TRANSPORT_ERROR,
]);

const encoder = new TextEncoder();
function byteLength(text) {
  return encoder.encode(text).length;
}

/** 브리지 공통 에러 타입. `code` 는 ERROR_CODES 중 하나. */
export class DeviceBridgeError extends Error {
  constructor(code, message, { retryable = RETRYABLE_CODES.has(code), details = undefined, cause = undefined } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'DeviceBridgeError';
    this.code = code;
    this.retryable = Boolean(retryable);
    this.details = details;
  }

  toJSON() {
    const out = { code: this.code, message: this.message, retryable: this.retryable };
    if (this.details !== undefined) out.details = this.details;
    return out;
  }
}

function previewLine(line, max = 48) {
  const text = String(line);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function describeValue(value) {
  if (typeof value === 'string') return value.length > 24 ? `${value.slice(0, 24)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  return typeof value;
}

function clampInt(raw, min, max, fallback = min) {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/* ------------------------------------------------------------------------- *
 * 1) 프로토콜 봉투 (JSON Lines, 최대 4096 bytes)
 * ------------------------------------------------------------------------- */

function validateRequestEnvelope(obj, limits = LIMITS) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, '요청 봉투는 JSON 객체여야 합니다.');
  }
  const allowedKeys = new Set(['v', 'type', 'id', 'board', 'method', 'args', 'timeoutMs', 'ts']);
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, `허용되지 않은 요청 필드입니다: ${String(key).slice(0, 32)}`, {
        details: { field: String(key).slice(0, 32), allowed: [...allowedKeys] },
      });
    }
  }
  if (obj.v !== PROTOCOL_VERSION) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, `프로토콜 버전이 올바르지 않습니다 (기대값 v:${PROTOCOL_VERSION}).`, {
      details: { expected: PROTOCOL_VERSION, received: describeValue(obj.v) },
    });
  }
  if (obj.type !== 'req') {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, '요청 봉투의 type은 "req"여야 합니다.', {
      details: { received: describeValue(obj.type) },
    });
  }
  if (typeof obj.id !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(obj.id)) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, 'id는 [A-Za-z0-9_.-] 1~64자 문자열이어야 합니다.', {
      details: { maxChars: limits.MAX_REQUEST_ID_CHARS },
    });
  }
  if (typeof obj.board !== 'string' || obj.board.length < 1 || obj.board.length > 32) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, 'board는 1~32자 문자열이어야 합니다.');
  }
  if (typeof obj.method !== 'string' || obj.method.length < 1 || obj.method.length > 64) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, 'method는 1~64자 문자열이어야 합니다.');
  }
  if (obj.args !== undefined && (obj.args === null || typeof obj.args !== 'object')) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, 'args는 배열 또는 객체여야 합니다.');
  }
  if (obj.timeoutMs !== undefined) {
    if (typeof obj.timeoutMs !== 'number' || !Number.isInteger(obj.timeoutMs) || obj.timeoutMs < limits.MIN_TIMEOUT_MS || obj.timeoutMs > limits.MAX_TIMEOUT_MS) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, `timeoutMs는 ${limits.MIN_TIMEOUT_MS}~${limits.MAX_TIMEOUT_MS} 정수여야 합니다.`, {
        details: { min: limits.MIN_TIMEOUT_MS, max: limits.MAX_TIMEOUT_MS, received: describeValue(obj.timeoutMs) },
      });
    }
  }
  if (obj.ts !== undefined && typeof obj.ts !== 'string') {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, 'ts는 ISO 8601 문자열이어야 합니다.');
  }
  return obj;
}

/** 임의 봉투를 JSON Lines 문자열로 직렬화한다 (4096 bytes 상한). */
export function encodeEnvelope(envelope, limits = LIMITS) {
  const json = JSON.stringify(envelope);
  const bytes = byteLength(json);
  if (bytes > limits.MAX_ENVELOPE_BYTES) {
    throw new DeviceBridgeError(ERROR_CODES.PAYLOAD_TOO_LARGE, `메시지가 ${limits.MAX_ENVELOPE_BYTES}바이트 상한을 초과했습니다.`, {
      details: { bytes, maxBytes: limits.MAX_ENVELOPE_BYTES },
    });
  }
  return json;
}

/** 요청 봉투를 만든다 (v/id/type/board/method/args/timeoutMs). */
export function createRequestEnvelope({ id, board, method, args, timeoutMs }) {
  const env = { v: PROTOCOL_VERSION, type: 'req', id, board, method, args: args ?? {} };
  if (timeoutMs !== undefined) env.timeoutMs = timeoutMs;
  return env;
}

/** 요청 봉투 → JSON Lines 문자열. */
export function encodeRequest(request, limits = LIMITS) {
  return encodeEnvelope(createRequestEnvelope(request), limits);
}

/** 성공/실패 응답 봉투를 만든다. */
export function createResponseEnvelope(id, { ok, result, error }) {
  if (ok) return { v: PROTOCOL_VERSION, type: 'res', id, ok: true, result: result === undefined ? null : result };
  const err = error instanceof DeviceBridgeError ? error.toJSON() : error;
  return { v: PROTOCOL_VERSION, type: 'res', id, ok: false, error: err };
}

/** 응답 봉투 → JSON Lines 문자열. */
export function encodeResponse(id, outcome, limits = LIMITS) {
  return encodeEnvelope(createResponseEnvelope(id, outcome), limits);
}

/** 이벤트 봉투 → JSON Lines 문자열. */
export function encodeEvent(eventEnvelope, limits = LIMITS) {
  return encodeEnvelope(eventEnvelope, limits);
}

/** JSON Lines 요청 문자열을 검증·파싱한다. */
export function decodeRequestLine(line, limits = LIMITS) {
  if (typeof line !== 'string') {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, '요청 줄은 문자열이어야 합니다.');
  }
  const text = line.replace(/[\r\n]+$/, '');
  const bytes = byteLength(text);
  if (bytes > limits.MAX_ENVELOPE_BYTES) {
    throw new DeviceBridgeError(ERROR_CODES.PAYLOAD_TOO_LARGE, `메시지가 ${limits.MAX_ENVELOPE_BYTES}바이트 상한을 초과했습니다.`, {
      details: { bytes, maxBytes: limits.MAX_ENVELOPE_BYTES },
    });
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, 'JSON Lines 메시지를 파싱하지 못했습니다.', {
      details: { reason: 'json-parse' },
      cause: err,
    });
  }
  return validateRequestEnvelope(parsed, limits);
}

/* ------------------------------------------------------------------------- *
 * 2) 인자 검증 헬퍼
 * ------------------------------------------------------------------------- */

const MICROBIT_ICONS = Object.freeze(['HEART', 'HAPPY', 'SAD', 'YES', 'NO', 'ARROW_N', 'ARROW_S', 'SQUARE', 'DIAMOND', 'GHOST']);
const MICROBIT_BUTTONS = Object.freeze(['A', 'B', 'AB']);
const MICROBIT_AXES = Object.freeze(['x', 'y', 'z']);
const MICROBIT_GESTURES = Object.freeze(['shake', 'freefall', 'face up', 'face down', 'left', 'right']);

const SPIKE_PORTS = Object.freeze(['A', 'B', 'C', 'D', 'E', 'F']);
const SPIKE_IMAGES = Object.freeze(['HAPPY', 'HEART', 'SAD', 'YES', 'NO', 'ARROW_N', 'ARROW_S', 'DIAMOND', 'SQUARE']);
const SPIKE_SIDES = Object.freeze(['left', 'right']);
const SPIKE_COLORS = Object.freeze(['black', 'magenta', 'purple', 'blue', 'azure', 'turquoise', 'green', 'yellow', 'orange', 'red', 'white', 'unknown']);

const ARDUINO_PIN_MIN = 0;
const ARDUINO_PIN_MAX = 53;
const ARDUINO_MODES = Object.freeze(['OUTPUT', 'INPUT', 'INPUT_PULLUP']);
const ARDUINO_LEVELS = Object.freeze(['HIGH', 'LOW']);
const ARDUINO_ANALOG_PINS = Object.freeze(['A0', 'A1', 'A2', 'A3', 'A4', 'A5']);
const ARDUINO_PWM_PINS = Object.freeze([3, 5, 6, 9, 10, 11]);
const ARDUINO_BAUDS = Object.freeze([9600, 19200, 38400, 57600, 115200]);

export const BOARD_CONSTANTS = Object.freeze({
  MICROBIT_ICONS,
  MICROBIT_BUTTONS,
  MICROBIT_AXES,
  MICROBIT_GESTURES,
  SPIKE_PORTS,
  SPIKE_IMAGES,
  SPIKE_SIDES,
  SPIKE_COLORS,
  ARDUINO_MODES,
  ARDUINO_LEVELS,
  ARDUINO_ANALOG_PINS,
  ARDUINO_PWM_PINS,
  ARDUINO_BAUDS,
  ARDUINO_PIN_MIN,
  ARDUINO_PIN_MAX,
});

function intArg(value, name, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `${name}은(는) 정수여야 합니다.`, {
      details: { arg: name, received: describeValue(value) },
    });
  }
  if (value < min || value > max) {
    throw new DeviceBridgeError(ERROR_CODES.OUT_OF_RANGE, `${name}은(는) ${min}~${max} 범위의 정수여야 합니다.`, {
      details: { arg: name, value, min, max },
    });
  }
  return value;
}

function enumArg(value, name, allowed) {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `${name}은(는) 허용된 값 중 하나여야 합니다.`, {
      details: { arg: name, received: describeValue(value), allowed: [...allowed] },
    });
  }
  return value;
}

function textArg(value, name, { maxChars = LIMITS.MAX_TEXT_CHARS, forbidColon = false } = {}) {
  if (typeof value !== 'string') {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `${name}은(는) 문자열이어야 합니다.`, {
      details: { arg: name, received: describeValue(value) },
    });
  }
  if (/[\u0000-\u001F\u007F]/.test(value)) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `${name}에 제어 문자(줄바꿈·NUL 등)를 넣을 수 없습니다. (보드 명령 줄 주입 방지)`, {
      details: { arg: name },
    });
  }
  if (forbidColon && value.includes(':')) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `${name}에는 ':' 문자를 넣을 수 없습니다. (Arduino 펌웨어의 명령 구분자)`, {
      details: { arg: name },
    });
  }
  const chars = Array.from(value).length;
  if (chars > maxChars) {
    throw new DeviceBridgeError(ERROR_CODES.PAYLOAD_TOO_LARGE, `${name}은(는) ${maxChars}자를 넘을 수 없습니다.`, {
      details: { arg: name, chars, maxChars },
    });
  }
  return value;
}

function baudArg(value, name) {
  let baud = value;
  if (typeof value === 'string' && /^\d+$/.test(value)) baud = Number(value);
  if (typeof baud !== 'number' || !Number.isInteger(baud)) {
    throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `${name}은(는) 정수 또는 숫자 문자열이어야 합니다.`, {
      details: { arg: name, received: describeValue(value) },
    });
  }
  if (!ARDUINO_BAUDS.includes(baud)) {
    throw new DeviceBridgeError(ERROR_CODES.OUT_OF_RANGE, `${name}은(는) ${ARDUINO_BAUDS.join(', ')} 중 하나여야 합니다.`, {
      details: { arg: name, value: baud, allowed: [...ARDUINO_BAUDS] },
    });
  }
  return baud;
}

function parsePythonBool(raw) {
  if (raw === 'True') return true;
  if (raw === 'False') return false;
  throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, `불리언 응답 형식이 아닙니다 (VALUE:${previewLine(raw)}).`, {
    details: { raw: previewLine(raw) },
  });
}

function parseArduinoBool(raw) {
  if (raw === '1') return true;
  if (raw === '0') return false;
  throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, `Arduino 불리언 응답 형식이 아닙니다 (VALUE:${previewLine(raw)}).`, {
    details: { raw: previewLine(raw) },
  });
}

function parseStrictInt(raw, min, max) {
  if (!/^-?\d+$/.test(raw)) {
    throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, `정수 응답 형식이 아닙니다 (VALUE:${previewLine(raw)}).`, {
      details: { raw: previewLine(raw) },
    });
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, `응답 정수가 허용 범위(${min}~${max})를 벗어났습니다.`, {
      details: { value: Number.isFinite(value) ? value : null, min, max },
    });
  }
  return value;
}

function parseColorName(raw) {
  if (!SPIKE_COLORS.includes(raw)) {
    throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, `알 수 없는 컬러 센서 값입니다 (VALUE:${previewLine(raw)}).`, {
      details: { raw: previewLine(raw), allowed: [...SPIKE_COLORS] },
    });
  }
  return raw;
}

function normalizeArgs(spec, args) {
  const params = spec.params;
  if (Array.isArray(args)) {
    if (args.length !== params.length) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `인자 개수가 맞지 않습니다 (필요 ${params.length}개, 받음 ${args.length}개).`, {
        details: { expected: [...params], receivedCount: args.length },
      });
    }
    const out = {};
    params.forEach((name, index) => {
      out[name] = args[index];
    });
    return out;
  }
  if (args !== null && typeof args === 'object') {
    const keys = Object.keys(args);
    for (const key of keys) {
      if (!params.includes(key)) {
        throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `알 수 없는 인자입니다: ${String(key).slice(0, 32)}`, {
          details: { arg: String(key).slice(0, 32), allowed: [...params] },
        });
      }
    }
    const out = {};
    for (const name of params) {
      if (!Object.hasOwn(args, name)) {
        throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `필수 인자가 누락되었습니다: ${name}`, {
          details: { arg: name, allowed: [...params] },
        });
      }
      out[name] = args[name];
    }
    return out;
  }
  throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, 'args는 위치 인자 배열 또는 이름 있는 객체여야 합니다.', {
    details: { allowed: [...params] },
  });
}

function resolveTimeout(spec, normalized, overrideTimeoutMs, limits) {
  const base = spec.longPoll ? limits.LONG_POLL_TIMEOUT_MS : limits.DEFAULT_TIMEOUT_MS;
  const duration = typeof spec.expectedDurationMs === 'function' ? spec.expectedDurationMs(normalized) : 0;
  const requested = overrideTimeoutMs ?? base + duration;
  return Math.min(limits.MAX_TIMEOUT_MS, Math.max(limits.MIN_TIMEOUT_MS, Math.ceil(requested)));
}

/* ------------------------------------------------------------------------- *
 * 3) 보드 3종 명령 매핑표 (METHOD_SPECS) — 트랙 8 codock-sdk.json + *_codock_agent.* 1:1
 * ------------------------------------------------------------------------- */

function spikeMotorDurationMs({ degrees, speed }) {
  const degreePerSecond = Math.abs(speed) * 7; // SPIKE v3: 100% ≈ 700 도/초
  if (degreePerSecond === 0) return Number.POSITIVE_INFINITY;
  return Math.ceil((Math.abs(degrees) / degreePerSecond) * 1000);
}

export const METHOD_SPECS = Object.freeze({
  microbit: Object.freeze({
    showIcon: Object.freeze({
      block: 'ext_microbit_led_show_icon',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'LED_SHOW',
      params: Object.freeze(['icon']),
      expectsValue: false,
      returns: 'void',
      validate: ({ icon }) => ({ icon: enumArg(icon, 'icon', MICROBIT_ICONS) }),
      build: ({ icon }) => `LED_SHOW:${icon}`,
    }),
    plotPixel: Object.freeze({
      block: 'ext_microbit_led_plot_pixel',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'LED_PLOT',
      params: Object.freeze(['x', 'y', 'brightness']),
      expectsValue: false,
      returns: 'void',
      validate: ({ x, y, brightness }) => ({
        x: intArg(x, 'x', 0, 4),
        y: intArg(y, 'y', 0, 4),
        brightness: intArg(brightness, 'brightness', 0, 9),
      }),
      build: ({ x, y, brightness }) => `LED_PLOT:${x}:${y}:${brightness}`,
    }),
    buttonPressed: Object.freeze({
      block: 'ext_microbit_button_pressed',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'BUTTON',
      params: Object.freeze(['button']),
      expectsValue: true,
      returns: 'boolean',
      validate: ({ button }) => ({ button: enumArg(button, 'button', MICROBIT_BUTTONS) }),
      build: ({ button }) => `BUTTON:${button}`,
      parseValue: parsePythonBool,
    }),
    waitForButton: Object.freeze({
      block: 'ext_microbit_wait_for_button',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'WAIT_BUTTON',
      longPoll: true,
      params: Object.freeze(['button']),
      expectsValue: false,
      returns: 'void',
      validate: ({ button }) => ({ button: enumArg(button, 'button', MICROBIT_BUTTONS) }),
      build: ({ button }) => `WAIT_BUTTON:${button}`,
    }),
    acceleration: Object.freeze({
      block: 'ext_microbit_acceleration',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'ACCEL',
      params: Object.freeze(['axis']),
      expectsValue: true,
      returns: 'number',
      validate: ({ axis }) => ({ axis: enumArg(axis, 'axis', MICROBIT_AXES) }),
      build: ({ axis }) => `ACCEL:${axis}`,
      parseValue: (raw) => parseStrictInt(raw, -32768, 32768),
    }),
    gestureDetected: Object.freeze({
      block: 'ext_microbit_gesture_detected',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'GESTURE',
      params: Object.freeze(['gesture']),
      expectsValue: true,
      returns: 'boolean',
      validate: ({ gesture }) => ({ gesture: enumArg(gesture, 'gesture', MICROBIT_GESTURES) }),
      build: ({ gesture }) => `GESTURE:${gesture}`,
      parseValue: parsePythonBool,
    }),
    serialWrite: Object.freeze({
      block: 'ext_microbit_serial_send',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'SERIAL_SEND',
      params: Object.freeze(['text']),
      expectsValue: false,
      returns: 'void',
      validate: ({ text }) => ({ text: textArg(text, 'text') }),
      build: ({ text }) => `SERIAL_SEND:${text}`,
    }),
    bleWrite: Object.freeze({
      block: 'ext_microbit_ble_send',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'SERIAL_SEND',
      params: Object.freeze(['text']),
      expectsValue: false,
      returns: 'void',
      validate: ({ text }) => ({ text: textArg(text, 'text') }),
      build: ({ text }) => `SERIAL_SEND:${text}`,
    }),
  }),

  'spike-prime': Object.freeze({
    motorRunForDegrees: Object.freeze({
      block: 'ext_spike_prime_motor_run_for_degrees',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'MOTOR_DEGREES',
      params: Object.freeze(['port', 'degrees', 'speed']),
      expectsValue: false,
      returns: 'void',
      validate: ({ port, degrees, speed }) => {
        const normalized = {
          port: enumArg(port, 'port', SPIKE_PORTS),
          degrees: intArg(degrees, 'degrees', -3600, 3600),
          speed: intArg(speed, 'speed', -100, 100),
        };
        if (normalized.speed === 0) {
          throw new DeviceBridgeError(ERROR_CODES.OUT_OF_RANGE, 'speed 0으로는 회전이 완료되지 않아 motorRunForDegrees를 실행할 수 없습니다.', {
            details: { arg: 'speed', value: 0, min: -100, max: 100, reason: 'zero-speed-would-block-forever' },
          });
        }
        const expectedDurationMs = spikeMotorDurationMs(normalized);
        if (expectedDurationMs > LIMITS.MAX_BLOCKING_MS) {
          throw new DeviceBridgeError(ERROR_CODES.OUT_OF_RANGE, `한 번의 모터 회전 예상 시간(${expectedDurationMs}ms)이 블로킹 상한(${LIMITS.MAX_BLOCKING_MS}ms)을 초과합니다. 속도를 높이거나 각도를 줄이세요.`, {
            details: { expectedDurationMs, maxBlockingMs: LIMITS.MAX_BLOCKING_MS, degrees: normalized.degrees, speed: normalized.speed },
          });
        }
        normalized.expectedDurationMs = expectedDurationMs;
        return normalized;
      },
      build: ({ port, degrees, speed }) => `MOTOR_DEGREES:${port}:${degrees}:${speed}`,
      expectedDurationMs: spikeMotorDurationMs,
    }),
    motorStart: Object.freeze({
      block: 'ext_spike_prime_motor_start',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'MOTOR_START',
      params: Object.freeze(['port', 'speed']),
      expectsValue: false,
      returns: 'void',
      validate: ({ port, speed }) => ({
        port: enumArg(port, 'port', SPIKE_PORTS),
        speed: intArg(speed, 'speed', -100, 100),
      }),
      build: ({ port, speed }) => `MOTOR_START:${port}:${speed}`,
    }),
    motorStop: Object.freeze({
      block: 'ext_spike_prime_motor_stop',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'MOTOR_STOP',
      params: Object.freeze(['port']),
      expectsValue: false,
      returns: 'void',
      validate: ({ port }) => ({ port: enumArg(port, 'port', SPIKE_PORTS) }),
      build: ({ port }) => `MOTOR_STOP:${port}`,
    }),
    colorSensor: Object.freeze({
      block: 'ext_spike_prime_color_sensor',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'COLOR',
      params: Object.freeze(['port']),
      expectsValue: true,
      returns: 'string',
      validate: ({ port }) => ({ port: enumArg(port, 'port', SPIKE_PORTS) }),
      build: ({ port }) => `COLOR:${port}`,
      parseValue: parseColorName,
    }),
    distanceSensorCm: Object.freeze({
      block: 'ext_spike_prime_distance_sensor',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'DISTANCE',
      params: Object.freeze(['port']),
      expectsValue: true,
      returns: 'number',
      validate: ({ port }) => ({ port: enumArg(port, 'port', SPIKE_PORTS) }),
      build: ({ port }) => `DISTANCE:${port}`,
      parseValue: (raw) => parseStrictInt(raw, 0, 65535),
    }),
    hubLedShow: Object.freeze({
      block: 'ext_spike_prime_hub_led_show',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'LED_SHOW',
      params: Object.freeze(['image']),
      expectsValue: false,
      returns: 'void',
      validate: ({ image }) => ({ image: enumArg(image, 'image', SPIKE_IMAGES) }),
      build: ({ image }) => `LED_SHOW:${image}`,
    }),
    speakerBeep: Object.freeze({
      block: 'ext_spike_prime_speaker_beep',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'BEEP',
      params: Object.freeze(['freq', 'duration']),
      expectsValue: false,
      returns: 'void',
      validate: ({ freq, duration }) => ({
        freq: intArg(freq, 'freq', 20, 20000),
        duration: intArg(duration, 'duration', 10, 5000),
      }),
      build: ({ freq, duration }) => `BEEP:${freq}:${duration}`,
      expectedDurationMs: ({ duration }) => duration,
    }),
    hubButtonPressed: Object.freeze({
      block: 'ext_spike_prime_hub_button_pressed',
      permission: PERMISSIONS.BLE,
      link: 'ble',
      command: 'BUTTON',
      params: Object.freeze(['side']),
      expectsValue: true,
      returns: 'boolean',
      validate: ({ side }) => ({ side: enumArg(side, 'side', SPIKE_SIDES) }),
      build: ({ side }) => `BUTTON:${side}`,
      parseValue: parsePythonBool,
    }),
  }),

  arduino: Object.freeze({
    pinMode: Object.freeze({
      block: 'ext_arduino_pin_mode',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'PIN_MODE',
      params: Object.freeze(['pin', 'mode']),
      expectsValue: false,
      returns: 'void',
      validate: ({ pin, mode }) => ({
        pin: intArg(pin, 'pin', ARDUINO_PIN_MIN, ARDUINO_PIN_MAX),
        mode: enumArg(mode, 'mode', ARDUINO_MODES),
      }),
      build: ({ pin, mode }) => `PIN_MODE:${pin}:${mode}`,
    }),
    digitalWrite: Object.freeze({
      block: 'ext_arduino_digital_write',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'DIGITAL_WRITE',
      params: Object.freeze(['pin', 'level']),
      expectsValue: false,
      returns: 'void',
      validate: ({ pin, level }) => ({
        pin: intArg(pin, 'pin', ARDUINO_PIN_MIN, ARDUINO_PIN_MAX),
        level: enumArg(level, 'level', ARDUINO_LEVELS),
      }),
      build: ({ pin, level }) => `DIGITAL_WRITE:${pin}:${level}`,
    }),
    digitalRead: Object.freeze({
      block: 'ext_arduino_digital_read',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'DIGITAL_READ',
      params: Object.freeze(['pin']),
      expectsValue: true,
      returns: 'boolean',
      validate: ({ pin }) => ({ pin: intArg(pin, 'pin', ARDUINO_PIN_MIN, ARDUINO_PIN_MAX) }),
      build: ({ pin }) => `DIGITAL_READ:${pin}`,
      parseValue: parseArduinoBool,
    }),
    analogRead: Object.freeze({
      block: 'ext_arduino_analog_read',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'ANALOG_READ',
      params: Object.freeze(['pin']),
      expectsValue: true,
      returns: 'number',
      validate: ({ pin }) => ({ pin: enumArg(pin, 'pin', ARDUINO_ANALOG_PINS) }),
      build: ({ pin }) => `ANALOG_READ:${pin}`,
      parseValue: (raw) => parseStrictInt(raw, 0, 1023),
    }),
    pwmWrite: Object.freeze({
      block: 'ext_arduino_pwm_write',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'PWM_WRITE',
      params: Object.freeze(['pin', 'duty']),
      expectsValue: false,
      returns: 'void',
      validate: ({ pin, duty }) => {
        const normalizedPin = intArg(pin, 'pin', ARDUINO_PIN_MIN, ARDUINO_PIN_MAX);
        if (!ARDUINO_PWM_PINS.includes(normalizedPin)) {
          throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `pin ${normalizedPin}은(는) PWM 핀이 아닙니다. PWM 지원 핀: ${ARDUINO_PWM_PINS.join(', ')}`, {
            details: { arg: 'pin', value: normalizedPin, allowedPins: [...ARDUINO_PWM_PINS] },
          });
        }
        return { pin: normalizedPin, duty: intArg(duty, 'duty', 0, 255) };
      },
      build: ({ pin, duty }) => `PWM_WRITE:${pin}:${duty}`,
    }),
    serialBegin: Object.freeze({
      block: 'ext_arduino_serial_begin',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'SERIAL_BEGIN',
      params: Object.freeze(['baud']),
      expectsValue: false,
      returns: 'void',
      validate: ({ baud }) => ({ baud: baudArg(baud, 'baud') }),
      build: ({ baud }) => `SERIAL_BEGIN:${baud}`,
    }),
    serialPrintln: Object.freeze({
      block: 'ext_arduino_serial_println',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'SERIAL_PRINTLN',
      params: Object.freeze(['text']),
      expectsValue: false,
      returns: 'void',
      validate: ({ text }) => ({ text: textArg(text, 'text') }),
      build: ({ text }) => `SERIAL_PRINTLN:${text}`,
    }),
    delay: Object.freeze({
      block: 'ext_arduino_delay',
      permission: PERMISSIONS.SERIAL,
      link: 'serial',
      command: 'DELAY',
      params: Object.freeze(['ms']),
      expectsValue: false,
      returns: 'void',
      validate: ({ ms }) => ({ ms: intArg(ms, 'ms', 0, 60000) }),
      build: ({ ms }) => `DELAY:${ms}`,
      expectedDurationMs: ({ ms }) => ms,
    }),
  }),
});

export function listApiSurface() {
  const boards = {};
  let total = 0;
  for (const board of BOARDS) {
    const namespace = BOARD_NAMESPACES[board];
    const rows = Object.entries(METHOD_SPECS[board]).map(([method, spec]) => ({
      method,
      api: `codock.device.${namespace}.${method}`,
      block: spec.block,
      permission: spec.permission,
      link: spec.link,
      command: spec.command,
      params: [...spec.params],
      returns: spec.returns,
    }));
    boards[board] = rows;
    total += rows.length;
  }
  return { protocol: BRIDGE_PROTOCOL, version: PROTOCOL_VERSION, total, boards };
}

function settleReply(spec, line) {
  if (line === 'OK') {
    if (spec.expectsValue) {
      throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, '값 응답(VALUE:...)이 필요한 명령에 OK가 왔습니다.', {
        details: { expected: 'VALUE', received: 'OK' },
      });
    }
    return undefined;
  }
  if (line.startsWith('VALUE:')) {
    const raw = line.slice('VALUE:'.length).trim();
    if (!spec.expectsValue || typeof spec.parseValue !== 'function') {
      throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, '예상하지 못한 VALUE 응답입니다.', {
        details: { raw: previewLine(raw) },
      });
    }
    return spec.parseValue(raw);
  }
  if (line.startsWith('ERR:')) {
    const boardCode = line.slice('ERR:'.length).trim() || 'UNKNOWN';
    throw new DeviceBridgeError(ERROR_CODES.BOARD_ERROR, `보드가 명령을 거부했습니다: ERR:${boardCode}`, {
      details: { boardCode },
    });
  }
  if (line === 'CODOCK_READY') {
    throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, '핸드셰이크 이후 예상하지 못한 CODOCK_READY가 왔습니다.', {
      details: { received: 'CODOCK_READY' },
    });
  }
  throw new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, '알 수 없는 응답 형식입니다.', {
    details: { preview: previewLine(line) },
  });
}

/* ------------------------------------------------------------------------- *
 * 4) 권한 게이트 · 토큰 버킷
 * ------------------------------------------------------------------------- */

export class TokenBucket {
  constructor({ capacity = LIMITS.RATE_LIMIT_CAPACITY, refillPerSecond = LIMITS.RATE_LIMIT_REFILL_PER_SEC, now = () => Date.now() } = {}) {
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
    this.now = now;
    this.tokens = capacity;
    this.updatedAt = this.now();
  }

  refill() {
    const t = this.now();
    const elapsed = Math.max(0, t - this.updatedAt);
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed / 1000) * this.refillPerSecond);
    this.updatedAt = t;
  }

  tryConsume(count = 1) {
    this.refill();
    if (this.tokens >= count) {
      this.tokens -= count;
      return { allowed: true, retryAfterMs: 0, remaining: Math.floor(this.tokens) };
    }
    const deficit = count - this.tokens;
    const retryAfterMs = Math.max(1, Math.ceil((deficit / this.refillPerSecond) * 1000));
    return { allowed: false, retryAfterMs, remaining: Math.floor(this.tokens) };
  }
}

/**
 * 권한 게이트 — 기본 거부(fail-closed).
 * 상태: prompt(아직 묻지 않음) → granted | denied | revoked
 * 프롬프트 핸들러 키: 'web-serial' | 'web-ble' | 'electron' | 'flutter' (호출자가 등록)
 */
export class PermissionGate {
  constructor({ promptHandlers = {}, routes = DEFAULT_PROMPT_ROUTES, now = () => Date.now() } = {}) {
    this.promptHandlers = { ...promptHandlers };
    this.routes = { ...routes };
    this.now = now;
    this.listeners = new Set();
    this.states = new Map(ALL_PERMISSIONS.map((permission) => [permission, { state: 'prompt', updatedAt: null, kind: null }]));
    this.promptErrors = [];
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event) {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (err) {
        this.promptErrors.push({ stage: 'listener', message: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  assertPermission(permission) {
    if (!ALL_PERMISSIONS.includes(permission)) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, `알 수 없는 권한입니다: ${String(permission).slice(0, 32)}`, {
        details: { permission: String(permission).slice(0, 32), allowed: [...ALL_PERMISSIONS] },
      });
    }
  }

  stateOf(permission) {
    this.assertPermission(permission);
    return this.states.get(permission).state;
  }

  isGranted(permission) {
    return this.stateOf(permission) === 'granted';
  }

  grant(permission, { source = 'api', kind = null } = {}) {
    this.assertPermission(permission);
    const entry = this.states.get(permission);
    const previous = entry.state;
    entry.state = 'granted';
    entry.updatedAt = this.now();
    entry.kind = kind;
    if (previous !== 'granted') {
      this.emit({ event: 'permission.granted', permission, source, kind, at: entry.updatedAt });
    }
    return entry.state;
  }

  deny(permission, { kind = null, reason = 'user-denied' } = {}) {
    this.assertPermission(permission);
    const entry = this.states.get(permission);
    entry.state = 'denied';
    entry.updatedAt = this.now();
    entry.kind = kind;
    this.emit({ event: 'permission.denied', permission, kind, reason, at: entry.updatedAt });
    return entry.state;
  }

  revoke(permission) {
    this.assertPermission(permission);
    const entry = this.states.get(permission);
    entry.state = 'revoked';
    entry.updatedAt = this.now();
    this.emit({ event: 'permission.revoked', permission, at: entry.updatedAt });
    return entry.state;
  }

  async request(permission, { board = null, kind = null } = {}) {
    this.assertPermission(permission);
    const entry = this.states.get(permission);
    if (entry.state === 'granted') {
      return { permission, granted: true, cached: true, state: 'granted', kind: entry.kind, promptKind: null };
    }
    const promptKind = kind ?? this.routes[permission] ?? 'default';
    const handler = this.promptHandlers[promptKind];
    if (typeof handler !== 'function') {
      throw new DeviceBridgeError(ERROR_CODES.PROMPT_UNAVAILABLE, `권한 프롬프트 핸들러(${promptKind})가 등록되어 있지 않습니다.`, {
        details: { permission, promptKind, registered: Object.keys(this.promptHandlers) },
      });
    }
    let raw;
    try {
      raw = await handler({ permission, board, kind: promptKind });
    } catch (err) {
      this.promptErrors.push({ stage: 'prompt', permission, kind: promptKind, message: err instanceof Error ? err.message : String(err) });
      raw = false;
    }
    const granted = raw === true || (raw !== null && typeof raw === 'object' && raw.granted === true);
    const reason = raw !== null && typeof raw === 'object' && typeof raw.reason === 'string' ? raw.reason : granted ? null : 'user-denied';
    if (granted) {
      this.grant(permission, { source: 'prompt', kind: promptKind });
      return { permission, granted: true, cached: false, state: 'granted', kind: promptKind, promptKind };
    }
    this.deny(permission, { kind: promptKind, reason });
    return { permission, granted: false, cached: false, state: 'denied', kind: promptKind, promptKind, reason };
  }
}

/* ------------------------------------------------------------------------- *
 * 5) 인메모리 Mock 트랜스포트 + 3보드 펌웨어 시뮬레이터
 * ------------------------------------------------------------------------- */

class BaseFirmware {
  constructor() {
    this.emitLine = null;
  }

  attach(emitter) {
    this.emitLine = emitter;
  }

  emit(line) {
    if (typeof this.emitLine === 'function') this.emitLine(line);
  }
}

/** micro:bit v2 MicroPython 에이전트(microbit_codock_agent.py) 시뮬레이터. */
export class MicrobitFirmware extends BaseFirmware {
  constructor() {
    super();
    this.state = {
      displayIcon: null,
      pixels: Array.from({ length: 25 }, () => 0),
      buttons: { A: false, B: false },
      acceleration: { x: 0, y: 0, z: -1024 },
      gestures: new Set(),
      scrollLog: [],
      waiters: [],
    };
  }

  pressButton(button, pressed = true) {
    const name = String(button).toUpperCase();
    if (name === 'A' || name === 'B') {
      this.state.buttons[name] = Boolean(pressed);
    } else if (name === 'AB') {
      this.state.buttons.A = Boolean(pressed);
      this.state.buttons.B = Boolean(pressed);
    }
    const remaining = [];
    const resolved = [];
    for (const waiter of this.state.waiters) {
      if (waiter.buttons.every((b) => this.state.buttons[b])) resolved.push(waiter);
      else remaining.push(waiter);
    }
    this.state.waiters = remaining;
    for (const waiter of resolved) this.emit('OK');
    return resolved.length;
  }

  setAcceleration(axis, value) {
    const key = String(axis).toLowerCase();
    if (!MICROBIT_AXES.includes(key)) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `알 수 없는 가속도계 축: ${String(axis).slice(0, 8)}`, { details: { allowed: [...MICROBIT_AXES] } });
    }
    this.state.acceleration[key] = Math.trunc(Number(value) || 0);
  }

  setGesture(gesture, detected = true) {
    const name = String(gesture);
    if (!MICROBIT_GESTURES.includes(name)) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `알 수 없는 제스처: ${name.slice(0, 16)}`, { details: { allowed: [...MICROBIT_GESTURES] } });
    }
    if (detected) this.state.gestures.add(name);
    else this.state.gestures.delete(name);
  }

  handleLine(rawLine) {
    const parts = String(rawLine).trim().split(':');
    const cmd = parts[0].toUpperCase();
    if (cmd === 'LED_SHOW' && parts.length >= 2) {
      const icon = parts[1].toUpperCase();
      if (!MICROBIT_ICONS.includes(icon)) return 'ERR:UNKNOWN_ICON';
      this.state.displayIcon = icon;
      return 'OK';
    }
    if (cmd === 'LED_PLOT' && parts.length >= 4) {
      const x = clampInt(parts[1], 0, 4);
      const y = clampInt(parts[2], 0, 4);
      const brightness = clampInt(parts[3], 0, 9);
      this.state.pixels[y * 5 + x] = brightness;
      return 'OK';
    }
    if (cmd === 'BUTTON' && parts.length >= 2) {
      const name = parts[1].toUpperCase();
      if (name === 'AB') return `VALUE:${this.state.buttons.A && this.state.buttons.B ? 'True' : 'False'}`;
      if (name === 'A' || name === 'B') return `VALUE:${this.state.buttons[name] ? 'True' : 'False'}`;
      return 'ERR:UNKNOWN_BUTTON';
    }
    if (cmd === 'WAIT_BUTTON' && parts.length >= 2) {
      const name = parts[1].toUpperCase();
      let buttons;
      if (name === 'AB') buttons = ['A', 'B'];
      else if (name === 'A' || name === 'B') buttons = [name];
      else return 'ERR:UNKNOWN_BUTTON';
      if (buttons.every((b) => this.state.buttons[b])) return 'OK';
      this.state.waiters.push({ buttons });
      return null;
    }
    if (cmd === 'ACCEL' && parts.length >= 2) {
      const axis = parts[1].toLowerCase();
      if (!MICROBIT_AXES.includes(axis)) return 'ERR:UNKNOWN_AXIS';
      return `VALUE:${this.state.acceleration[axis]}`;
    }
    if (cmd === 'GESTURE' && parts.length >= 2) {
      return `VALUE:${this.state.gestures.has(parts[1]) ? 'True' : 'False'}`;
    }
    if (cmd === 'SERIAL_SEND' && parts.length >= 2) {
      this.state.scrollLog.push(parts.slice(1).join(':'));
      return 'OK';
    }
    return 'ERR:UNKNOWN_COMMAND';
  }
}

/** LEGO SPIKE Prime 허브 v3 에이전트(spike_prime_codock_agent.py) 시뮬레이터. */
export class SpikePrimeFirmware extends BaseFirmware {
  constructor() {
    super();
    this.state = {
      motors: Object.fromEntries(SPIKE_PORTS.map((port) => [port, { running: false, speedPercent: 0, lastRun: null, totalDegrees: 0 }])),
      colors: Object.fromEntries(SPIKE_PORTS.map((port) => [port, 'unknown'])),
      distancesMm: Object.fromEntries(SPIKE_PORTS.map((port) => [port, 0])),
      image: null,
      beeps: [],
      buttons: { left: false, right: false },
      commandLog: [],
    };
  }

  setColor(port, color) {
    const p = enumArg(port, 'port', SPIKE_PORTS);
    const c = enumArg(color, 'color', SPIKE_COLORS);
    this.state.colors[p] = c;
  }

  setDistanceCm(port, cm) {
    const p = enumArg(port, 'port', SPIKE_PORTS);
    if (typeof cm !== 'number' || !Number.isFinite(cm) || cm < 0) {
      throw new DeviceBridgeError(ERROR_CODES.OUT_OF_RANGE, '거리(cm)는 0 이상의 숫자여야 합니다.', { details: { value: describeValue(cm) } });
    }
    this.state.distancesMm[p] = Math.round(cm * 10);
  }

  pressButton(side, pressed = true) {
    const s = enumArg(String(side).toLowerCase(), 'side', SPIKE_SIDES);
    this.state.buttons[s] = Boolean(pressed);
  }

  handleLine(rawLine) {
    const parts = String(rawLine).trim().split(':');
    const cmd = parts[0].toUpperCase();
    this.state.commandLog.push(parts[0]);
    if (cmd === 'MOTOR_DEGREES' && parts.length >= 4) {
      const port = parts[1].toUpperCase();
      if (!SPIKE_PORTS.includes(port)) return 'ERR:UNKNOWN_PORT';
      const degrees = Number.parseInt(parts[2], 10) || 0;
      const speedPercent = clampInt(parts[3], -100, 100);
      const motor = this.state.motors[port];
      motor.lastRun = { degrees, speedPercent, velocityDegPerSec: speedPercent * 7 };
      motor.totalDegrees += Math.abs(degrees);
      motor.running = false;
      return 'OK';
    }
    if (cmd === 'MOTOR_START' && parts.length >= 3) {
      const port = parts[1].toUpperCase();
      if (!SPIKE_PORTS.includes(port)) return 'ERR:UNKNOWN_PORT';
      const speedPercent = clampInt(parts[2], -100, 100);
      const motor = this.state.motors[port];
      motor.running = true;
      motor.speedPercent = speedPercent;
      return 'OK';
    }
    if (cmd === 'MOTOR_STOP' && parts.length >= 2) {
      const port = parts[1].toUpperCase();
      if (!SPIKE_PORTS.includes(port)) return 'ERR:UNKNOWN_PORT';
      const motor = this.state.motors[port];
      motor.running = false;
      motor.speedPercent = 0;
      return 'OK';
    }
    if (cmd === 'COLOR' && parts.length >= 2) {
      const port = parts[1].toUpperCase();
      if (!SPIKE_PORTS.includes(port)) return 'ERR:UNKNOWN_PORT';
      return `VALUE:${this.state.colors[port]}`;
    }
    if (cmd === 'DISTANCE' && parts.length >= 2) {
      const port = parts[1].toUpperCase();
      if (!SPIKE_PORTS.includes(port)) return 'ERR:UNKNOWN_PORT';
      return `VALUE:${Math.floor(this.state.distancesMm[port] / 10)}`;
    }
    if (cmd === 'LED_SHOW' && parts.length >= 2) {
      const image = parts[1].toUpperCase();
      if (!SPIKE_IMAGES.includes(image)) return 'ERR:UNKNOWN_IMAGE';
      this.state.image = image;
      return 'OK';
    }
    if (cmd === 'BEEP' && parts.length >= 3) {
      const freq = Number.parseInt(parts[1], 10);
      const duration = Number.parseInt(parts[2], 10);
      this.state.beeps.push({ freq, duration });
      return 'OK';
    }
    if (cmd === 'BUTTON' && parts.length >= 2) {
      const side = parts[1].toLowerCase();
      if (side === 'left' || side === 'right') return `VALUE:${this.state.buttons[side] ? 'True' : 'False'}`;
      return 'ERR:UNKNOWN_BUTTON';
    }
    return 'ERR:UNKNOWN_COMMAND';
  }
}

/** Arduino Uno/Nano 에이전트(arduino_codock_agent.ino) 시뮬레이터. */
export class ArduinoFirmware extends BaseFirmware {
  constructor() {
    super();
    this.state = {
      pinModes: new Map(),
      digitalOutputs: new Map(),
      digitalInputs: new Map(),
      analogInputs: new Map([['A0', 512]]),
      pwmOutputs: new Map(),
      baud: 115200,
      serialLog: [],
      delays: [],
      commandLog: [],
    };
  }

  static parsePin(name) {
    const text = String(name);
    if (/^A/i.test(text)) return 14 + (Number.parseInt(text.slice(1), 10) || 0); // Uno: A0 == 14
    return Number.parseInt(text, 10) || 0;
  }

  setDigitalInput(pin, high) {
    this.state.digitalInputs.set(Number(pin), Boolean(high));
  }

  setAnalogInput(pin, value) {
    const key = String(pin).toUpperCase();
    if (!ARDUINO_ANALOG_PINS.includes(key)) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, `알 수 없는 아날로그 핀: ${key.slice(0, 8)}`, { details: { allowed: [...ARDUINO_ANALOG_PINS] } });
    }
    this.state.analogInputs.set(key, Math.min(1023, Math.max(0, Math.trunc(Number(value) || 0))));
  }

  handleLine(rawLine) {
    const line = String(rawLine).trim();
    if (!line) return 'ERR:UNKNOWN_COMMAND';
    const first = line.indexOf(':');
    const cmd = (first < 0 ? line : line.slice(0, first)).toUpperCase();
    const rest = first < 0 ? '' : line.slice(first + 1);
    const second = rest.indexOf(':');
    const arg1 = second < 0 ? rest : rest.slice(0, second);
    const arg2 = second < 0 ? '' : rest.slice(second + 1);
    this.state.commandLog.push(cmd);

    if (cmd === 'PIN_MODE') {
      const mode = arg2.toUpperCase();
      const pin = ArduinoFirmware.parsePin(arg1);
      this.state.pinModes.set(pin, ARDUINO_MODES.includes(mode) ? mode : 'OUTPUT');
      return 'OK';
    }
    if (cmd === 'DIGITAL_WRITE') {
      const level = arg2.toUpperCase();
      const pin = ArduinoFirmware.parsePin(arg1);
      this.state.digitalOutputs.set(pin, level === 'HIGH');
      return 'OK';
    }
    if (cmd === 'DIGITAL_READ') {
      const pin = ArduinoFirmware.parsePin(arg1);
      return `VALUE:${this.state.digitalInputs.get(pin) ? 1 : 0}`;
    }
    if (cmd === 'ANALOG_READ') {
      const text = String(arg1);
      const key = /^A/i.test(text) ? `A${text.slice(1)}` : text;
      const value = this.state.analogInputs.get(key) ?? 0;
      return `VALUE:${value}`;
    }
    if (cmd === 'PWM_WRITE') {
      const pin = ArduinoFirmware.parsePin(arg1);
      const duty = Math.min(255, Math.max(0, Number.parseInt(arg2, 10) || 0));
      this.state.pwmOutputs.set(pin, duty);
      return 'OK';
    }
    if (cmd === 'SERIAL_BEGIN') {
      const baud = Number.parseInt(arg1, 10);
      this.state.baud = baud > 0 ? baud : 115200;
      return 'OK';
    }
    if (cmd === 'SERIAL_PRINTLN') {
      // 수정된 스케치와 동일하게 rest(첫 ':' 뒤 전체 텍스트)를 출력한다 — 텍스트 내 ':' 허용.
      this.state.serialLog.push(rest);
      return 'OK';
    }
    if (cmd === 'DELAY') {
      const ms = Math.min(60000, Math.max(0, Number.parseInt(arg1, 10) || 0));
      this.state.delays.push(ms);
      return 'OK';
    }
    return 'ERR:UNKNOWN_COMMAND';
  }
}

export function createFirmware(board) {
  if (board === 'microbit') return new MicrobitFirmware();
  if (board === 'spike-prime') return new SpikePrimeFirmware();
  if (board === 'arduino') return new ArduinoFirmware();
  throw new DeviceBridgeError(ERROR_CODES.UNSUPPORTED_BOARD, `지원하지 않는 보드입니다: ${String(board).slice(0, 32)}`, {
    details: { board: String(board).slice(0, 32), supported: [...BOARDS] },
  });
}

export function createBoardHandler(board) {
  if (!BOARDS.includes(board)) {
    throw new DeviceBridgeError(ERROR_CODES.UNSUPPORTED_BOARD, `지원하지 않는 보드입니다: ${String(board).slice(0, 32)}`, {
      details: { board: String(board).slice(0, 32), supported: [...BOARDS] },
    });
  }
  return {
    board,
    namespace: BOARD_NAMESPACES[board],
    methods: METHOD_SPECS[board],
    createFirmware: () => createFirmware(board),
  };
}

/**
 * 인메모리 Mock 트랜스포트 (트랜스포트 계약: connect/disconnect/connected/writeLine/onLine/onClose).
 * 실제 Web Serial / Web Bluetooth / Electron 어댑터는 같은 계약만 구현하면 이 브리지에 그대로 꽂힌다.
 */
export class MockTransport {
  constructor({ board = 'microbit', kind = null, firmware = null, latencyMs = 0, autoReady = true, permissions = null } = {}) {
    this.board = board;
    this.kind = kind ?? DEFAULT_LINKS[board] ?? 'serial';
    this.firmware = firmware ?? createFirmware(board);
    this.latencyMs = Math.max(0, Number(latencyMs) || 0);
    this.autoReady = autoReady !== false;
    this.permissions = permissions ?? [LINK_PERMISSIONS[this.kind] ?? PERMISSIONS.SERIAL];
    this.connected = false;
    this.sentLines = [];
    this.droppedReplyCount = 0;
    this.firmwareFaults = [];
    this.lineListeners = new Set();
    this.closeListeners = new Set();
    this.timers = new Set();
    this.hangCount = 0;
    this.dropCount = 0;
    this.firmware.attach((line) => this.emitLine(line));
  }

  connect() {
    this.connected = true;
    if (this.autoReady) {
      this.schedule(() => this.emitLine('CODOCK_READY'), this.latencyMs);
    }
  }

  disconnect(reason = 'user') {
    if (!this.connected) return;
    this.connected = false;
    this.clearTimers();
    for (const listener of [...this.closeListeners]) {
      listener({ reason });
    }
  }

  onLine(listener) {
    this.lineListeners.add(listener);
    return () => {
      this.lineListeners.delete(listener);
    };
  }

  onClose(listener) {
    this.closeListeners.add(listener);
    return () => {
      this.closeListeners.delete(listener);
    };
  }

  writeLine(line) {
    if (!this.connected) {
      throw new DeviceBridgeError(ERROR_CODES.DISCONNECTED, 'MockTransport가 연결되어 있지 않습니다.');
    }
    this.sentLines.push(line);
    if (this.hangCount > 0) {
      this.hangCount -= 1;
      return;
    }
    let reply;
    try {
      reply = this.firmware.handleLine(line);
    } catch (err) {
      this.firmwareFaults.push(err instanceof Error ? err.message : String(err));
      reply = 'ERR:FIRMWARE_FAULT';
    }
    if (reply === null || reply === undefined) return; // WAIT_BUTTON 등 비동기 응답은 firmware.emit()으로 나중에 도착
    if (this.dropCount > 0) {
      this.dropCount -= 1;
      this.droppedReplyCount += 1;
      return;
    }
    this.schedule(() => this.emitLine(reply), this.latencyMs);
  }

  /** 다음 N개 요청의 응답을 영구히 잃어버린다(타임아웃 테스트). */
  hangNextReplies(count = 1) {
    this.hangCount += count;
  }

  /** 다음 N개 요청의 응답을 버린다(지연 응답 아님, 완전 유실). */
  dropNextReplies(count = 1) {
    this.dropCount += count;
  }

  /** 보드가 능동적으로 보내는 줄(지연 응답·이벤트)을 주입한다. */
  injectLine(line) {
    this.emitLine(line);
  }

  emitLine(line) {
    if (!this.connected) return;
    for (const listener of [...this.lineListeners]) {
      listener(line);
    }
  }

  schedule(fn, ms) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      fn();
    }, ms);
    this.timers.add(timer);
  }

  clearTimers() {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }
}

/* ------------------------------------------------------------------------- *
 * 6) 호스트 브리지 (DeviceBridge)
 * ------------------------------------------------------------------------- */

export class DeviceBridge {
  constructor(options = {}) {
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
    this.limits = { ...LIMITS, ...(options.limits ?? {}) };
    this.permissions = options.permissions instanceof PermissionGate
      ? options.permissions
      : new PermissionGate({ promptHandlers: options.promptHandlers ?? {}, routes: options.promptRoutes ?? DEFAULT_PROMPT_ROUTES, now: this.now });
    this.gateUnsubscribe = this.permissions.subscribe((evt) => {
      this.emitEvent(evt.event, {
        board: evt.board ?? null,
        data: {
          permission: evt.permission,
          source: evt.source ?? null,
          kind: evt.kind ?? null,
          reason: evt.reason ?? null,
          at: evt.at ?? null,
        },
      });
    });
    this.rateOptions = {
      capacity: options.rateLimit?.capacity ?? this.limits.RATE_LIMIT_CAPACITY,
      refillPerSecond: options.rateLimit?.refillPerSecond ?? this.limits.RATE_LIMIT_REFILL_PER_SEC,
    };
    this.links = new Map();
    this.listeners = new Set();
    this.listenerErrors = [];
    this.seq = 0;
    this.reqCounter = 0;
    this.boardInFlight = new Map();
    this.disposed = false;
  }

  assertNotDisposed() {
    if (this.disposed) {
      throw new DeviceBridgeError(ERROR_CODES.DISCONNECTED, '브리지가 dispose() 되어 더 이상 사용할 수 없습니다.', { details: { reason: 'disposed' } });
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitEvent(event, { board = null, link = null, id = undefined, data = {} } = {}) {
    const envelope = {
      v: PROTOCOL_VERSION,
      type: 'event',
      event,
      seq: ++this.seq,
      ts: new Date(this.now()).toISOString(),
      board,
      link,
      data,
    };
    if (id !== undefined) envelope.id = id;
    for (const listener of [...this.listeners]) {
      try {
        listener(envelope);
      } catch (err) {
        this.listenerErrors.push(err instanceof Error ? err.message : String(err));
      }
    }
    return envelope;
  }

  /* ── 권한 API ── */

  hasPermission(permission) {
    return this.permissions.isGranted(permission);
  }

  permissionState(permission) {
    return this.permissions.stateOf(permission);
  }

  grantPermission(permission, options = {}) {
    return this.permissions.grant(permission, options);
  }

  denyPermission(permission, options = {}) {
    return this.permissions.deny(permission, options);
  }

  requestPermission(permission, options = {}) {
    return this.permissions.request(permission, options);
  }

  revokePermission(permission) {
    if (!ALL_PERMISSIONS.includes(permission)) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, `알 수 없는 권한입니다: ${String(permission).slice(0, 32)}`, {
        details: { permission: String(permission).slice(0, 32), allowed: [...ALL_PERMISSIONS] },
      });
    }
    const state = this.permissions.revoke(permission);
    for (const linkState of this.links.values()) {
      if (!linkState.permissions.includes(permission)) continue;
      if (linkState.pending) {
        const pending = linkState.pending;
        linkState.pending = null;
        clearTimeout(pending.timer);
        this.decrementInFlight(linkState.board);
        linkState.awaitingOrphan = true;
        pending.reject(new DeviceBridgeError(ERROR_CODES.PERMISSION_DENIED, `'${permission}' 권한이 회수되어 대기 중인 요청이 취소되었습니다.`, {
          details: { permission, reason: 'revoked', board: linkState.board, method: pending.method, id: pending.id },
        }));
      }
    }
    return state;
  }

  permissionError(permission, board, method) {
    const state = this.permissions.stateOf(permission);
    const code = state === 'prompt' ? ERROR_CODES.PERMISSION_REQUIRED : ERROR_CODES.PERMISSION_DENIED;
    const message = state === 'prompt'
      ? `'${permission}' 권한이 아직 허용되지 않았습니다. requestPermission()으로 먼저 승인하세요.`
      : `'${permission}' 권한이 거부되었거나 회수되었습니다.`;
    return new DeviceBridgeError(code, message, {
      retryable: false,
      details: { permission, state, board, method },
    });
  }

  assertPermissionGranted(permission, board, method) {
    if (!this.permissions.isGranted(permission)) {
      throw this.permissionError(permission, board, method);
    }
  }

  /* ── 연결 수명주기 ── */

  linkKey(board, link) {
    return `${board}:${link}`;
  }

  getLink(board, link = null) {
    if (link !== null) return this.links.get(this.linkKey(board, link)) ?? null;
    return [...this.links.values()].find((state) => state.board === board) ?? null;
  }

  detachLink(linkState) {
    if (typeof linkState.offLine === 'function') linkState.offLine();
    if (typeof linkState.offClose === 'function') linkState.offClose();
    linkState.offLine = null;
    linkState.offClose = null;
  }

  async connect(board, transport, options = {}) {
    this.assertNotDisposed();
    if (!BOARDS.includes(board)) {
      throw new DeviceBridgeError(ERROR_CODES.UNSUPPORTED_BOARD, `지원하지 않는 보드입니다: ${String(board).slice(0, 32)}`, {
        details: { board: String(board).slice(0, 32), supported: [...BOARDS] },
      });
    }
    if (!transport || typeof transport.writeLine !== 'function' || typeof transport.onLine !== 'function' || typeof transport.connect !== 'function') {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, '트랜스포트는 connect/writeLine/onLine/onClose 계약을 구현해야 합니다.');
    }
    const link = options.link ?? transport.kind ?? DEFAULT_LINKS[board];
    if (!Object.hasOwn(LINK_PERMISSIONS, link)) {
      throw new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, `알 수 없는 링크 종류입니다: ${String(link).slice(0, 16)}`, {
        details: { link: String(link).slice(0, 16), allowed: Object.keys(LINK_PERMISSIONS) },
      });
    }
    const requiredPermissions = [...(options.permissions ?? transport.permissions ?? [LINK_PERMISSIONS[link]])];
    for (const permission of requiredPermissions) {
      this.assertPermissionGranted(permission, board, 'connect');
    }
    const key = this.linkKey(board, link);
    const existing = this.links.get(key);
    if (existing && existing.pending) {
      throw new DeviceBridgeError(ERROR_CODES.BUSY, '같은 링크에 진행 중인 요청이 있어 연결을 교체할 수 없습니다.', {
        retryable: true,
        details: { board, link },
      });
    }
    if (existing) this.detachLink(existing);
    const linkState = {
      board,
      link,
      transport,
      permissions: requiredPermissions,
      status: 'connecting',
      pending: null,
      awaitingOrphan: false,
      bucket: new TokenBucket({ ...this.rateOptions, now: this.now }),
      offLine: null,
      offClose: null,
      readyWaiter: null,
      handshakeReject: null,
    };
    this.links.set(key, linkState);
    linkState.offLine = transport.onLine((line) => this.handleLine(linkState, line));
    linkState.offClose = typeof transport.onClose === 'function' ? transport.onClose((info) => this.handleClose(linkState, info)) : null;
    try {
      await this.handshake(linkState, options.handshakeTimeoutMs ?? this.limits.HANDSHAKE_TIMEOUT_MS);
    } catch (err) {
      this.detachLink(linkState);
      if (this.links.get(key) === linkState) this.links.delete(key);
      try {
        await transport.disconnect?.('handshake-failed');
      } catch (discErr) {
        this.listenerErrors.push(discErr instanceof Error ? discErr.message : String(discErr));
      }
      throw err;
    }
    this.emitEvent('device.connected', {
      board,
      link,
      data: { permissions: [...requiredPermissions], transportKind: transport.kind ?? link, reconnect: false },
    });
    this.emitEvent('board.ready', {
      board,
      link,
      data: { firmware: transport.firmware?.constructor?.name ?? null, reconnect: false },
    });
    return { board, link, permissions: [...requiredPermissions], transport };
  }

  handshake(linkState, timeoutMs) {
    const transport = linkState.transport;
    return new Promise((resolve, reject) => {
      let settled = false;
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        linkState.readyWaiter = null;
        linkState.handshakeReject = null;
        reject(err);
      };
      const timer = setTimeout(() => {
        finishReject(new DeviceBridgeError(ERROR_CODES.TIMEOUT, `보드 핸드셰이크(CODOCK_READY)가 ${timeoutMs}ms 안에 오지 않았습니다.`, {
          retryable: true,
          details: { stage: 'handshake', board: linkState.board, link: linkState.link, timeoutMs },
        }));
      }, timeoutMs);
      linkState.handshakeReject = finishReject;
      linkState.readyWaiter = (line) => {
        if (line !== 'CODOCK_READY' || settled) return;
        settled = true;
        clearTimeout(timer);
        linkState.readyWaiter = null;
        linkState.handshakeReject = null;
        linkState.status = 'ready';
        resolve();
      };
      try {
        const maybe = transport.connect();
        if (maybe && typeof maybe.then === 'function') {
          maybe.catch((err) => {
            finishReject(new DeviceBridgeError(ERROR_CODES.TRANSPORT_ERROR, '트랜스포트 연결에 실패했습니다.', {
              retryable: true,
              details: { board: linkState.board, link: linkState.link, reason: err instanceof Error ? err.message : String(err) },
              cause: err,
            }));
          });
        }
      } catch (err) {
        finishReject(new DeviceBridgeError(ERROR_CODES.TRANSPORT_ERROR, '트랜스포트 연결에 실패했습니다.', {
          retryable: true,
          details: { board: linkState.board, link: linkState.link, reason: err instanceof Error ? err.message : String(err) },
          cause: err,
        }));
      }
    });
  }

  async disconnect(board, options = {}) {
    const { link = null, reason = 'user' } = options;
    const targets = [...this.links.values()].filter((state) => state.board === board && (link === null || state.link === link));
    if (targets.length === 0) {
      throw new DeviceBridgeError(ERROR_CODES.DISCONNECTED, `'${String(board).slice(0, 32)}' 보드에 연결된 링크가 없습니다.`, {
        retryable: true,
        details: { board: String(board).slice(0, 32), link, reason: 'no-link' },
      });
    }
    const disconnected = [];
    for (const linkState of targets) {
      const wasReady = linkState.status === 'ready';
      linkState.status = 'disconnected';
      linkState.awaitingOrphan = false;
      this.rejectPending(linkState, new DeviceBridgeError(ERROR_CODES.DISCONNECTED, '장치 연결이 끊겨 대기 중인 요청이 취소되었습니다.', {
        retryable: true,
        details: { board, link: linkState.link, reason },
      }));
      if (typeof linkState.handshakeReject === 'function') {
        const rejectHandshake = linkState.handshakeReject;
        linkState.handshakeReject = null;
        rejectHandshake(new DeviceBridgeError(ERROR_CODES.DISCONNECTED, '핸드셰이크 중 연결이 끊겼습니다.', {
          retryable: true,
          details: { board, link: linkState.link, reason },
        }));
      }
      try {
        await linkState.transport.disconnect?.(reason);
      } catch (err) {
        this.listenerErrors.push(err instanceof Error ? err.message : String(err));
      }
      if (wasReady) {
        this.emitEvent('device.disconnected', { board, link: linkState.link, data: { reason } });
      }
      disconnected.push(linkState.link);
    }
    return disconnected;
  }

  async reconnect(board, options = {}) {
    const { link = null, handshakeTimeoutMs } = options;
    const targets = [...this.links.values()].filter((state) => state.board === board && (link === null || state.link === link));
    if (targets.length === 0) {
      throw new DeviceBridgeError(ERROR_CODES.DISCONNECTED, '재연결할 링크가 없습니다. connect()로 먼저 등록하세요.', {
        retryable: true,
        details: { board: String(board).slice(0, 32), link, reason: 'no-link' },
      });
    }
    const reconnected = [];
    for (const linkState of targets) {
      if (linkState.pending) {
        throw new DeviceBridgeError(ERROR_CODES.BUSY, '진행 중인 요청이 있어 재연결할 수 없습니다.', {
          retryable: true,
          details: { board, link: linkState.link },
        });
      }
      for (const permission of linkState.permissions) {
        this.assertPermissionGranted(permission, board, 'reconnect');
      }
      linkState.status = 'disconnected';
      linkState.awaitingOrphan = false;
      try {
        await linkState.transport.disconnect?.('reconnect');
      } catch (err) {
        this.listenerErrors.push(err instanceof Error ? err.message : String(err));
      }
      linkState.status = 'connecting';
      try {
        await this.handshake(linkState, handshakeTimeoutMs ?? this.limits.HANDSHAKE_TIMEOUT_MS);
      } catch (err) {
        linkState.status = 'disconnected';
        throw err;
      }
      this.emitEvent('device.connected', {
        board,
        link: linkState.link,
        data: { permissions: [...linkState.permissions], transportKind: linkState.transport.kind ?? linkState.link, reconnect: true },
      });
      this.emitEvent('board.ready', {
        board,
        link: linkState.link,
        data: { firmware: linkState.transport.firmware?.constructor?.name ?? null, reconnect: true },
      });
      reconnected.push(linkState.link);
    }
    return reconnected;
  }

  handleClose(linkState, info = {}) {
    const reason = info && typeof info.reason === 'string' ? info.reason : 'transport';
    if (linkState.status === 'disconnected') return;
    const wasReady = linkState.status === 'ready';
    linkState.status = 'disconnected';
    linkState.awaitingOrphan = false;
    if (typeof linkState.handshakeReject === 'function') {
      const rejectHandshake = linkState.handshakeReject;
      linkState.handshakeReject = null;
      rejectHandshake(new DeviceBridgeError(ERROR_CODES.DISCONNECTED, '핸드셰이크 중 연결이 끊겼습니다.', {
        retryable: true,
        details: { board: linkState.board, link: linkState.link, reason },
      }));
    }
    this.rejectPending(linkState, new DeviceBridgeError(ERROR_CODES.DISCONNECTED, '장치 연결이 끊겨 대기 중인 요청이 취소되었습니다.', {
      retryable: true,
      details: { board: linkState.board, link: linkState.link, reason },
    }));
    if (wasReady) {
      this.emitEvent('device.disconnected', { board: linkState.board, link: linkState.link, data: { reason } });
    }
  }

  rejectPending(linkState, error) {
    const pending = linkState.pending;
    if (!pending) return;
    linkState.pending = null;
    clearTimeout(pending.timer);
    this.decrementInFlight(linkState.board);
    pending.reject(error);
  }

  incrementInFlight(board) {
    this.boardInFlight.set(board, (this.boardInFlight.get(board) ?? 0) + 1);
  }

  decrementInFlight(board) {
    const next = Math.max(0, (this.boardInFlight.get(board) ?? 0) - 1);
    if (next === 0) this.boardInFlight.delete(board);
    else this.boardInFlight.set(board, next);
  }

  handleLine(linkState, rawLine) {
    if (typeof rawLine !== 'string') return;
    const line = rawLine.trim();
    if (!line) return;
    if (linkState.status === 'connecting') {
      if (linkState.readyWaiter) linkState.readyWaiter(line);
      return;
    }
    if (linkState.status !== 'ready') return;
    if (linkState.awaitingOrphan) {
      linkState.awaitingOrphan = false;
      this.emitEvent('reply.orphaned', {
        board: linkState.board,
        link: linkState.link,
        data: { reason: 'timeout-orphan', preview: previewLine(line) },
      });
      return;
    }
    const pending = linkState.pending;
    if (!pending) {
      this.emitEvent('reply.orphaned', {
        board: linkState.board,
        link: linkState.link,
        data: { reason: 'no-pending', preview: previewLine(line) },
      });
      return;
    }
    linkState.pending = null;
    clearTimeout(pending.timer);
    this.decrementInFlight(linkState.board);
    try {
      pending.resolve(settleReply(pending.spec, line));
    } catch (err) {
      const normalized = err instanceof DeviceBridgeError
        ? err
        : new DeviceBridgeError(ERROR_CODES.PROTOCOL_ERROR, '보드 응답을 해석하지 못했습니다.', {
          details: { reason: err instanceof Error ? err.message : String(err) },
          cause: err,
        });
      pending.reject(normalized);
    }
  }

  /* ── 요청 실행 파이프라인 ── */

  async request(board, method, args = [], options = {}) {
    this.assertNotDisposed();
    const id = options.id ?? `req-${++this.reqCounter}`;
    return this.requestInternal({ id, board, method, args, timeoutMs: options.timeoutMs });
  }

  async requestInternal({ id, board, method, args, timeoutMs }) {
    let spec = null;
    let linkState = null;
    try {
      if (typeof board !== 'string' || !BOARDS.includes(board)) {
        throw new DeviceBridgeError(ERROR_CODES.UNSUPPORTED_BOARD, `지원하지 않는 보드입니다: ${typeof board === 'string' ? board.slice(0, 32) : typeof board}`, {
          details: { board: typeof board === 'string' ? board.slice(0, 32) : typeof board, supported: [...BOARDS] },
        });
      }
      const specs = METHOD_SPECS[board];
      if (typeof method !== 'string' || !Object.hasOwn(specs, method)) {
        throw new DeviceBridgeError(ERROR_CODES.UNKNOWN_METHOD, `알 수 없는 메서드입니다: ${board}.${typeof method === 'string' ? method.slice(0, 32) : typeof method}`, {
          details: { board, method: typeof method === 'string' ? method.slice(0, 32) : typeof method, allowed: Object.keys(specs) },
        });
      }
      spec = specs[method];
      const normalized = spec.validate(normalizeArgs(spec, args));
      this.assertPermissionGranted(spec.permission, board, method);
      linkState = this.links.get(this.linkKey(board, spec.link)) ?? null;
      if (!linkState) {
        throw new DeviceBridgeError(ERROR_CODES.DISCONNECTED, `'${board}' 보드의 '${spec.link}' 링크가 연결되어 있지 않습니다.`, {
          retryable: true,
          details: { board, link: spec.link, reason: 'no-link' },
        });
      }
      for (const permission of linkState.permissions) {
        if (permission !== spec.permission) this.assertPermissionGranted(permission, board, method);
      }
      const line = spec.build(normalized);
      if (typeof line !== 'string' || line.length === 0) {
        throw new DeviceBridgeError(ERROR_CODES.BRIDGE_INTERNAL, '명령 줄 빌드 결과가 비어 있습니다.');
      }
      const lineBytes = byteLength(line);
      if (lineBytes > this.limits.MAX_BOARD_LINE_BYTES) {
        throw new DeviceBridgeError(ERROR_CODES.PAYLOAD_TOO_LARGE, `보드 명령 줄이 ${this.limits.MAX_BOARD_LINE_BYTES}바이트 상한을 초과했습니다.`, {
          details: { bytes: lineBytes, maxBytes: this.limits.MAX_BOARD_LINE_BYTES, command: spec.command },
        });
      }
      const token = linkState.bucket.tryConsume(1);
      if (!token.allowed) {
        throw new DeviceBridgeError(ERROR_CODES.RATE_LIMITED, `요청이 너무 빠릅니다. ${token.retryAfterMs}ms 후에 다시 시도하세요.`, {
          retryable: true,
          details: { board, link: spec.link, retryAfterMs: token.retryAfterMs },
        });
      }
      if (linkState.status === 'connecting') {
        throw new DeviceBridgeError(ERROR_CODES.BUSY, '장치 연결(핸드셰이크)이 아직 끝나지 않았습니다.', {
          retryable: true,
          details: { board, link: spec.link, reason: 'connecting' },
        });
      }
      if (linkState.status !== 'ready') {
        throw new DeviceBridgeError(ERROR_CODES.DISCONNECTED, `'${board}' 보드의 '${spec.link}' 링크가 연결되어 있지 않습니다.`, {
          retryable: true,
          details: { board, link: spec.link, reason: 'disconnected' },
        });
      }
      if (linkState.awaitingOrphan) {
        throw new DeviceBridgeError(ERROR_CODES.BUSY, '이전 타임아웃 요청의 지연 응답을 기다리는 중입니다. 응답 수신 또는 reconnect() 후 다시 시도하세요.', {
          retryable: true,
          details: { board, link: spec.link, reason: 'orphan-pending' },
        });
      }
      if (linkState.pending) {
        throw new DeviceBridgeError(ERROR_CODES.BUSY, '같은 링크에 요청이 이미 진행 중입니다.', {
          retryable: true,
          details: { board, link: spec.link, reason: 'in-flight', pendingMethod: linkState.pending.method },
        });
      }
      const inFlight = this.boardInFlight.get(board) ?? 0;
      if (inFlight >= this.limits.MAX_IN_FLIGHT_PER_BOARD) {
        throw new DeviceBridgeError(ERROR_CODES.BUSY, `'${board}' 보드의 동시 요청 상한(${this.limits.MAX_IN_FLIGHT_PER_BOARD})을 초과했습니다.`, {
          retryable: true,
          details: { board, maxInFlight: this.limits.MAX_IN_FLIGHT_PER_BOARD },
        });
      }
      if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs))) {
        throw new DeviceBridgeError(ERROR_CODES.INVALID_ARG, 'timeoutMs는 숫자여야 합니다.', { details: { arg: 'timeoutMs' } });
      }
      const effectiveTimeout = resolveTimeout(spec, normalized, timeoutMs, this.limits);
      const activeLink = linkState;
      const activeSpec = spec;
      const result = await new Promise((resolve, reject) => {
        const pending = { id, method, spec: activeSpec, resolve, reject, timer: null };
        const timer = setTimeout(() => {
          if (activeLink.pending !== pending) return;
          activeLink.pending = null;
          this.decrementInFlight(board);
          activeLink.awaitingOrphan = true;
          reject(new DeviceBridgeError(ERROR_CODES.TIMEOUT, `'${board}.${method}' 요청이 ${effectiveTimeout}ms 안에 응답하지 않았습니다.`, {
            retryable: true,
            details: { board, link: activeSpec.link, id, method, timeoutMs: effectiveTimeout },
          }));
        }, effectiveTimeout);
        pending.timer = timer;
        activeLink.pending = pending;
        this.incrementInFlight(board);
        try {
          const writeMaybe = activeLink.transport.writeLine(line);
          if (writeMaybe && typeof writeMaybe.then === 'function') {
            writeMaybe.catch((err) => {
              if (activeLink.pending !== pending) return;
              activeLink.pending = null;
              clearTimeout(pending.timer);
              this.decrementInFlight(board);
              reject(new DeviceBridgeError(ERROR_CODES.TRANSPORT_ERROR, '트랜스포트 쓰기에 실패했습니다.', {
                retryable: true,
                details: { board, link: activeSpec.link, reason: err instanceof Error ? err.message : String(err) },
                cause: err,
              }));
            });
          }
        } catch (err) {
          if (activeLink.pending === pending) {
            activeLink.pending = null;
            clearTimeout(pending.timer);
            this.decrementInFlight(board);
          }
          reject(err instanceof DeviceBridgeError
            ? err
            : new DeviceBridgeError(ERROR_CODES.TRANSPORT_ERROR, '트랜스포트 쓰기에 실패했습니다.', {
              retryable: true,
              details: { board, link: activeSpec.link, reason: err instanceof Error ? err.message : String(err) },
              cause: err,
            }));
        }
      });
      return result;
    } catch (err) {
      const normalized = err instanceof DeviceBridgeError
        ? err
        : new DeviceBridgeError(ERROR_CODES.BRIDGE_INTERNAL, '브리지 내부 오류가 발생했습니다.', {
          details: { reason: err instanceof Error ? err.message : String(err) },
          cause: err,
        });
      const safeBoard = typeof board === 'string' && BOARDS.includes(board) ? board : null;
      const safeMethod = typeof method === 'string' ? method.slice(0, 64) : null;
      const linkName = linkState?.link ?? spec?.link ?? null;
      this.emitEvent('request.rejected', {
        board: safeBoard,
        link: linkName,
        id,
        data: { method: safeMethod, code: normalized.code, retryable: normalized.retryable },
      });
      if (normalized.code === ERROR_CODES.TIMEOUT) {
        this.emitEvent('request.timeout', {
          board: safeBoard,
          link: linkName,
          id,
          data: { method: safeMethod, timeoutMs: normalized.details?.timeoutMs ?? null },
        });
      }
      throw normalized;
    }
  }

  /* ── JSON Lines 봉투 처리 (호스트 ↔ 브리지 경계) ── */

  async handleEnvelope(envelope) {
    let request;
    try {
      request = validateRequestEnvelope(envelope, this.limits);
    } catch (err) {
      const normalized = err instanceof DeviceBridgeError
        ? err
        : new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, '요청 봉투 검증에 실패했습니다.');
      const safeId = envelope && typeof envelope === 'object' && typeof envelope.id === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(envelope.id) ? envelope.id : null;
      return createResponseEnvelope(safeId, { ok: false, error: normalized });
    }
    try {
      const bytes = byteLength(JSON.stringify(request));
      if (bytes > this.limits.MAX_ENVELOPE_BYTES) {
        throw new DeviceBridgeError(ERROR_CODES.PAYLOAD_TOO_LARGE, `메시지가 ${this.limits.MAX_ENVELOPE_BYTES}바이트 상한을 초과했습니다.`, {
          details: { bytes, maxBytes: this.limits.MAX_ENVELOPE_BYTES },
        });
      }
      const value = await this.requestInternal({
        id: request.id,
        board: request.board,
        method: request.method,
        args: request.args ?? {},
        timeoutMs: request.timeoutMs,
      });
      return createResponseEnvelope(request.id, { ok: true, result: value });
    } catch (err) {
      const normalized = err instanceof DeviceBridgeError
        ? err
        : new DeviceBridgeError(ERROR_CODES.BRIDGE_INTERNAL, '브리지 내부 오류가 발생했습니다.', {
          details: { reason: err instanceof Error ? err.message : String(err) },
          cause: err,
        });
      return createResponseEnvelope(request.id, { ok: false, error: normalized });
    }
  }

  async requestFromWire(line) {
    let request;
    try {
      request = decodeRequestLine(line, this.limits);
    } catch (err) {
      const normalized = err instanceof DeviceBridgeError
        ? err
        : new DeviceBridgeError(ERROR_CODES.INVALID_REQUEST, '요청 줄을 해석하지 못했습니다.');
      let safeId = null;
      try {
        const maybe = JSON.parse(String(line));
        if (maybe && typeof maybe === 'object' && typeof maybe.id === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(maybe.id)) safeId = maybe.id;
      } catch (parseErr) {
        normalized.details = { ...(normalized.details ?? {}), idParse: parseErr instanceof Error ? parseErr.message : String(parseErr) };
      }
      return JSON.stringify(createResponseEnvelope(safeId, { ok: false, error: normalized }));
    }
    return JSON.stringify(await this.handleEnvelope(request));
  }

  createDevice() {
    return createCodockDevice(this);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const linkState of this.links.values()) {
      this.rejectPending(linkState, new DeviceBridgeError(ERROR_CODES.DISCONNECTED, '브리지가 종료되어 요청이 취소되었습니다.', {
        retryable: true,
        details: { reason: 'dispose', board: linkState.board, link: linkState.link },
      }));
      if (typeof linkState.handshakeReject === 'function') {
        const rejectHandshake = linkState.handshakeReject;
        linkState.handshakeReject = null;
        rejectHandshake(new DeviceBridgeError(ERROR_CODES.DISCONNECTED, '브리지가 종료되어 핸드셰이크가 취소되었습니다.', { retryable: true, details: { reason: 'dispose' } }));
      }
      this.detachLink(linkState);
      try {
        linkState.transport.disconnect?.('dispose');
      } catch (err) {
        this.listenerErrors.push(err instanceof Error ? err.message : String(err));
      }
    }
    this.boardInFlight.clear();
    this.links.clear();
    if (typeof this.gateUnsubscribe === 'function') this.gateUnsubscribe();
    this.listeners.clear();
  }
}

/**
 * `codock.device` 네임스페이스 생성기.
 * 반환: { device: { microbit: {8메서드}, spikePrime: {8메서드}, arduino: {8메서드} } } — 총 24메서드.
 */
export function createCodockDevice(bridge) {
  const device = Object.create(null);
  for (const board of BOARDS) {
    const namespace = BOARD_NAMESPACES[board];
    const methods = Object.create(null);
    for (const method of Object.keys(METHOD_SPECS[board])) {
      methods[method] = (...args) => bridge.request(board, method, args);
    }
    device[namespace] = Object.freeze(methods);
  }
  return Object.freeze({ device: Object.freeze(device) });
}
