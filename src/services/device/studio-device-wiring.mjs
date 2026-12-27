/**
 * studio-device-wiring.mjs
 * Round 82 (Track 25) — 코독 스튜디오(R80+R81) ↔ `codock-device-v1` 브리지/어댑터 **최소 옵트인 배선**.
 *
 * 설계 원칙
 *  - 브리지 미주입(기본값): 모든 훅이 no-op 을 반환한다. App/BlocklyWorkspace 의 기존 웹·데스크톱·테스트
 *    흐름은 100% 그대로 보존된다.
 *  - 주입 경로 2가지: `injectStudioDeviceBridge(bridge, options)` 직접 호출 · 또는 호스트가
 *    `window.codockDeviceBridge` 로 DeviceBridge 인스턴스를 노출(App 이 마운트 시 1회 연결).
 *  - 의존성 0(외부 import 없음) · `codock-studio-device-adapter.mjs` 만 정적 import.
 *  - 새 빈 catch / 동적 코드 실행(eval, new Function) / 정규식 lookbehind 없음.
 *
 * 책임 (4가지)
 *  1) 어댑터 수명주기 — 주입·해제·구독(`subscribeStudioDeviceWiring`).
 *  2) 스튜디오 모드 전환 — `syncStudioDeviceMode(next)` → `adapter.setStudioMode(normalized)` (비파괴).
 *  3) 실행기 훅 — `beginStudioDeviceRun()`(AbortController + `adapter.createClient({ signal })`) ·
 *     `injectStudioDeviceProxyScript(html, runId)`(샌드박스 iframe 안에 `codock.device` 프록시 주입) ·
 *     `bindStudioDeviceRun(session, { hostWindow, popup })`(postMessage 디스패치 + 팝업 닫힘 시 abort).
 *  4) 툴박스 권한 배지 — `collectStudioDevicePermissionBadges(extensions)` ·
 *     `applyStudioDevicePermissionBadges(toolbox, badges)` (SDK 카테고리 이름에 '권한 필요/허용됨/거부됨').
 */

import {
  ADAPTER_PERMISSIONS,
  BOARD_METHODS,
  BOARD_NAMESPACES,
  createStudioDeviceAdapter,
  normalizeStudioMode,
  toUserMessage,
} from './codock-studio-device-adapter.mjs';

export const DEVICE_WIRING_PROTOCOL = 'codock-device-wiring-v1';
export const DEVICE_CALL_MESSAGE_TYPE = 'codock-device-call';
export const DEVICE_RESULT_MESSAGE_TYPE = 'codock-device-result';
export const DEVICE_PROXY_SCRIPT_ATTR = 'data-codock-device-proxy';
export const DEVICE_PERMISSION_BADGES = Object.freeze({
  granted: '권한 허용됨',
  required: '권한 필요',
  denied: '권한 거부됨',
});

/** namespace(codock.device.<ns>) → 허용 메서드 목록 (어댑터 BOARD_NAMESPACES × BOARD_METHODS 그대로). */
export const DEVICE_NAMESPACE_METHODS = (() => {
  const out = {};
  for (const board of Object.keys(BOARD_METHODS)) {
    out[BOARD_NAMESPACES[board]] = BOARD_METHODS[board];
  }
  return Object.freeze(out);
})();

const DEVICE_PERMISSION_SET = new Set([...ADAPTER_PERMISSIONS]);
const BADGE_SUFFIX_RE = / · (?:권한 허용됨|권한 거부됨|권한 필요)$/;
const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** @type {object|null} */
let activeAdapter = null;
/** @type {(() => void)|null} */
let adapterUnsubscribe = null;
/** @type {object|null} */
let activeBoundSession = null;
/** @type {(() => void)|null} */
let activeBoundCleanup = null;
let runCounter = 0;
let wiringListenerErrorCount = 0;
const wiringListeners = new Set();

function notifyWiringListeners() {
  for (const listener of [...wiringListeners]) {
    try {
      listener();
    } catch (err) {
      wiringListenerErrorCount += 1;
    }
  }
}

function isBindingRelevantEvent(event) {
  if (!event || typeof event !== 'object') return false;
  return event.type === 'permission' || event.type === 'board' || event.type === 'link' || event.type === 'studio.mode';
}

function createRunId() {
  runCounter += 1;
  const rand = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `cdk-dev-${runCounter}-${rand}`;
}

/* ───────────────────────── 1) 주입 · 해제 · 구독 ───────────────────────── */

/** 브리지가 주입되어 장치 어댑터가 활성화됐는지. 기본값은 false(기존 동작). */
export function isStudioDeviceBridgeInjected() {
  return activeAdapter !== null;
}

export function getStudioDeviceAdapter() {
  return activeAdapter;
}

/**
 * 옵트인 주입: DeviceBridge 인스턴스(또는 같은 공개 표면의 객체)를 받아 어댑터를 만든다.
 * 생성이 실패하면(필수 메서드 누락 등) 기존 주입 상태를 건드리지 않고 그대로 throw 한다.
 */
export function injectStudioDeviceBridge(bridge, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const adapterOptions = {
    bridge,
    studioMode: normalizeStudioMode(opts.studioMode ?? 'web'),
  };
  if (opts.promptHandlers && typeof opts.promptHandlers === 'object') adapterOptions.promptHandlers = opts.promptHandlers;
  if (typeof opts.transportFactory === 'function') adapterOptions.transportFactory = opts.transportFactory;
  if (opts.reconnectPolicy && typeof opts.reconnectPolicy === 'object') adapterOptions.reconnectPolicy = opts.reconnectPolicy;
  if (typeof opts.now === 'function') adapterOptions.now = opts.now;
  if (typeof opts.assessModeSwitch === 'function') adapterOptions.assessModeSwitch = opts.assessModeSwitch;
  if (opts.disposeBridge === true) adapterOptions.disposeBridge = true;

  const nextAdapter = createStudioDeviceAdapter(adapterOptions);
  clearStudioDeviceBridge();
  activeAdapter = nextAdapter;
  adapterUnsubscribe = nextAdapter.subscribe((event) => {
    if (isBindingRelevantEvent(event)) notifyWiringListeners();
  });
  notifyWiringListeners();
  return nextAdapter;
}

/** 주입 해제(어댑터 dispose). 이후 모든 훅은 다시 no-op 이 된다. */
export function clearStudioDeviceBridge() {
  const previous = activeAdapter;
  activeAdapter = null;
  const unsubscribe = adapterUnsubscribe;
  adapterUnsubscribe = null;
  if (typeof unsubscribe === 'function') unsubscribe();
  if (previous && typeof previous.dispose === 'function') previous.dispose();
  if (previous) notifyWiringListeners();
}

/** 주입/해제·권한·연결·모드 전환 이벤트 구독(UI 배지 갱신용). */
export function subscribeStudioDeviceWiring(listener) {
  if (typeof listener !== 'function') return () => undefined;
  wiringListeners.add(listener);
  return () => {
    wiringListeners.delete(listener);
  };
}

/** 내부 리스너 격리 카운터(테스트 진단용). */
export function getStudioDeviceWiringListenerErrorCount() {
  return wiringListenerErrorCount;
}

/* ───────────────────────── 2) 스튜디오 모드 — 비파괴 전환 ───────────────────────── */

/**
 * 스튜디오 모드 전환을 어댑터에 알린다. 브리지 미주입 시 null(no-op).
 * 연결·권한·진행 중 요청은 그대로 보존되고 studioMode 표기만 바뀐다.
 */
export function syncStudioDeviceMode(next) {
  if (!activeAdapter) return null;
  return activeAdapter.setStudioMode(normalizeStudioMode(next));
}

/* ───────────────────────── 3) 실행기 훅 · popup 바인딩 ───────────────────────── */

/**
 * 실행기 1회 실행용 세션. 브리지 미주입 시 null(기존 handleRunPopup 흐름 그대로).
 * 반환된 `client` 가 `adapter.createClient({ signal })` 이 제공하는 `codock.device` 런타임이다.
 */
export function beginStudioDeviceRun(options = {}) {
  if (!activeAdapter) return null;
  const opts = options && typeof options === 'object' ? options : {};
  const controller = new AbortController();
  const clientOptions = { signal: controller.signal };
  if (typeof opts.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0) {
    clientOptions.timeoutMs = opts.timeoutMs;
  }
  const client = activeAdapter.createClient(clientOptions);
  const session = {
    runId: createRunId(),
    controller,
    client,
    runtime: client,
    abort() {
      if (!controller.signal.aborted) controller.abort();
    },
    get aborted() {
      return controller.signal.aborted;
    },
  };
  return session;
}

/**
 * 샌드박스 iframe(srcdoc) 미리보기 HTML 에 `codock.device` postMessage 프록시 스크립트를 덧붙인다.
 * 브리지 미주입이면 호출되지 않으며, 호출되지 않은 HTML 은 바이트 단위로 동일하다.
 */
export function injectStudioDeviceProxyScript(html, runId) {
  if (typeof html !== 'string' || typeof runId !== 'string' || !RUN_ID_RE.test(runId)) return html;
  const methodMapJson = JSON.stringify(DEVICE_NAMESPACE_METHODS).replace(/</g, '\\u003c');
  const runIdJson = JSON.stringify(runId).replace(/</g, '\\u003c');
  const script = [
    '(function () {',
    '  if (typeof codock === \'undefined\' || !codock) return;',
    `  var RUN_ID = ${runIdJson};`,
    '  var pending = new Map();',
    '  var seq = 0;',
    '  function getHost() {',
    '    try { if (window.top && window.top !== window && window.top.opener) return window.top.opener; } catch (err) { return window.parent; }',
    '    try { return window.opener || window.parent; } catch (err) { return window.parent; }',
    '  }',
    '  window.addEventListener(\'message\', function (ev) {',
    '    var data = ev && ev.data;',
    '    if (!data || data.type !== \'codock-device-result\' || data.runId !== RUN_ID) return;',
    '    var entry = pending.get(data.id);',
    '    if (!entry) return;',
    '    pending.delete(data.id);',
    '    if (data.ok) entry.resolve(data.value);',
    '    else entry.reject(new Error((data.error && data.error.message) || \'장치 작업을 처리하지 못했어요.\'));',
    '  });',
    '  function callDevice(ns, method, args) {',
    '    return new Promise(function (resolve, reject) {',
    '      var host = getHost();',
    '      if (!host || typeof host.postMessage !== \'function\') {',
    '        reject(new Error(\'장치 연결 창을 찾을 수 없어요.\'));',
    '        return;',
    '      }',
    '      var id = \'call-\' + (++seq);',
    '      pending.set(id, { resolve: resolve, reject: reject });',
    '      host.postMessage({ type: \'codock-device-call\', runId: RUN_ID, id: id, namespace: ns, method: method, args: Array.prototype.slice.call(args) }, \'*\');',
    '    });',
    '  }',
    '  function freezeGroup(map) {',
    '    var out = {};',
    '    Object.keys(map).forEach(function (ns) {',
    '      var group = {};',
    '      map[ns].forEach(function (method) {',
    '        group[method] = function () { return callDevice(ns, method, arguments); };',
    '      });',
    '      out[ns] = Object.freeze(group);',
    '    });',
    '    return Object.freeze(out);',
    '  }',
    '  codock.device = freezeGroup(' + methodMapJson + ');',
    '})();',
  ].join('\n');
  const tag = `<script ${DEVICE_PROXY_SCRIPT_ATTR}="1">\n${script}\n</script>`;
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${tag}\n</body>`);
  return `${html}\n${tag}`;
}

/**
 * 실행기 세션을 studio 창(hostWindow)의 message 디스패처 + 팝업 닫힘 감시에 연결한다.
 * - 메시지는 같은 runId 이고 namespace/method 화이트리스트에 속할 때만 `session.client.device` 로 전달.
 * - 결과/오류는 `toUserMessage()` 화이트리스트 객체로만 응답한다(원시 예외 비노출).
 * - 팝업이 닫히거나 세션이 abort 되면 리스너·타이머를 정리한다.
 */
export function bindStudioDeviceRun(session, options = {}) {
  if (!session || typeof session !== 'object') return () => undefined;
  const opts = options && typeof options === 'object' ? options : {};
  const host = opts.hostWindow ?? (typeof window !== 'undefined' ? window : null);
  const hostWindow = host && typeof host.addEventListener === 'function' && typeof host.removeEventListener === 'function' ? host : null;
  const popup = opts.popup && typeof opts.popup === 'object' ? opts.popup : null;

  // 같은 팝업 창을 재사용한 새 실행이 시작되면 이전 바인딩/세션을 정리한다.
  const previousSession = activeBoundSession;
  const previousCleanup = activeBoundCleanup;
  activeBoundCleanup = null;
  if (typeof previousCleanup === 'function') previousCleanup();
  if (previousSession && previousSession !== session && typeof previousSession.abort === 'function') {
    previousSession.abort();
  }

  let disposed = false;
  let timer = null;
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    if (hostWindow) hostWindow.removeEventListener('message', onMessage);
    if (session.controller && session.controller.signal && typeof session.controller.signal.removeEventListener === 'function') {
      session.controller.signal.removeEventListener('abort', onAbort);
    }
    if (timer !== null && typeof clearInterval === 'function') {
      clearInterval(timer);
      timer = null;
    }
    if (activeBoundSession === session) {
      activeBoundSession = null;
      activeBoundCleanup = null;
    }
  };
  const onAbort = () => {
    cleanup();
  };
  const onMessage = (event) => {
    const evt = event && typeof event === 'object' ? event : {};
    const data = evt.data && typeof evt.data === 'object' ? evt.data : null;
    if (!data || data.type !== DEVICE_CALL_MESSAGE_TYPE || data.runId !== session.runId) return;
    const source = evt.source && typeof evt.source.postMessage === 'function' ? evt.source : null;
    const respond = (payload) => {
      if (!source) return;
      source.postMessage({ type: DEVICE_RESULT_MESSAGE_TYPE, runId: session.runId, id: typeof data.id === 'string' ? data.id : null, ...payload }, '*');
    };
    if (session.aborted) {
      respond({ ok: false, error: toUserMessage('E_ABORTED') });
      return;
    }
    const namespace = typeof data.namespace === 'string' ? data.namespace : '';
    const method = typeof data.method === 'string' ? data.method : '';
    const allowedMethods = Object.hasOwn(DEVICE_NAMESPACE_METHODS, namespace) ? DEVICE_NAMESPACE_METHODS[namespace] : null;
    if (!allowedMethods || typeof data.id !== 'string' || data.id.length === 0 || data.id.length > 64) {
      respond({ ok: false, error: toUserMessage('E_INVALID_REQUEST') });
      return;
    }
    if (!allowedMethods.includes(method)) {
      respond({ ok: false, error: toUserMessage('E_UNKNOWN_METHOD') });
      return;
    }
    const args = Array.isArray(data.args) ? data.args.slice(0, 16) : [];
    const group = session.client && session.client.device ? session.client.device[namespace] : null;
    const fn = group ? group[method] : null;
    if (typeof fn !== 'function') {
      respond({ ok: false, error: toUserMessage('E_UNKNOWN_METHOD') });
      return;
    }
    Promise.resolve()
      .then(() => fn(...args))
      .then(
        (value) => respond({ ok: true, value }),
        (err) => respond({ ok: false, error: toUserMessage(err) }),
      );
  };

  if (hostWindow) hostWindow.addEventListener('message', onMessage);
  if (session.controller && session.controller.signal && typeof session.controller.signal.addEventListener === 'function') {
    session.controller.signal.addEventListener('abort', onAbort, { once: true });
  }
  const pollMs = typeof opts.pollMs === 'number' ? opts.pollMs : 500;
  if (popup && pollMs > 0 && typeof setInterval === 'function') {
    timer = setInterval(() => {
      if (popup.closed) session.abort();
      if (popup.closed || session.aborted) cleanup();
    }, pollMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  activeBoundSession = session;
  activeBoundCleanup = cleanup;
  return () => {
    cleanup();
  };
}

/* ───────────────────────── 4) 툴박스 권한 배지 ───────────────────────── */

function readRequiredPermissions(manifest) {
  const required = [];
  const blocks = manifest && Array.isArray(manifest.blocks) ? manifest.blocks : [];
  for (const block of blocks) {
    if (!block || typeof block !== 'object') continue;
    const hint = block.irHint;
    const perms = hint && typeof hint === 'object' && Array.isArray(hint.requiresPermission) ? hint.requiresPermission : null;
    if (!perms) continue;
    for (const raw of perms) {
      if (typeof raw !== 'string') continue;
      const permission = raw.trim();
      if (!DEVICE_PERMISSION_SET.has(permission)) continue;
      if (!required.includes(permission)) required.push(permission);
    }
  }
  return required;
}

/**
 * SDK 확장별 권한 배지 라벨. 브리지 미주입 시 null(배지 없음 → 기존 툴박스 그대로).
 * 반환: `{ [extension manifest name]: '권한 허용됨' | '권한 필요' | '권한 거부됨' }`
 */
export function collectStudioDevicePermissionBadges(extensions) {
  if (!activeAdapter) return null;
  const adapter = activeAdapter;
  const list = Array.isArray(extensions) ? extensions : [];
  const badges = {};
  for (const ext of list) {
    if (!ext || typeof ext !== 'object') continue;
    const manifest = ext.manifest && typeof ext.manifest === 'object' ? ext.manifest : null;
    if (!manifest) continue;
    const name = typeof manifest.name === 'string' ? manifest.name.trim() : '';
    if (!name) continue;
    const required = readRequiredPermissions(manifest);
    if (required.length === 0) continue;
    let allGranted = true;
    let anyDenied = false;
    for (const permission of required) {
      const state = adapter.permissionState(permission);
      if (state !== 'granted') allGranted = false;
      if (state === 'denied' || state === 'revoked') anyDenied = true;
    }
    badges[name] = allGranted
      ? DEVICE_PERMISSION_BADGES.granted
      : anyDenied
        ? DEVICE_PERMISSION_BADGES.denied
        : DEVICE_PERMISSION_BADGES.required;
  }
  return badges;
}

/**
 * 툴박스(깊은 복사 없이 불변 갱신)의 SDK 확장 카테고리 이름 끝에 권한 배지를 붙인다.
 * badges 가 null/빈 객체면 원본 toolbox 참조를 그대로 반환한다(기존 동작 100% 보존).
 */
export function applyStudioDevicePermissionBadges(toolbox, badges) {
  if (!toolbox || typeof toolbox !== 'object' || !badges || typeof badges !== 'object') return toolbox;
  const categories = toolbox.contents;
  if (!Array.isArray(categories)) return toolbox;
  let changed = false;
  const nextCategories = categories.map((category) => {
    if (!category || typeof category !== 'object') return category;
    const name = category.name;
    if (typeof name !== 'string') return category;
    const baseName = name.replace(BADGE_SUFFIX_RE, '');
    const rawLabel = Object.hasOwn(badges, baseName) ? badges[baseName] : Object.hasOwn(badges, name) ? badges[name] : '';
    const label = typeof rawLabel === 'string' ? rawLabel : '';
    if (!label) return category;
    const nextName = `${baseName} · ${label}`;
    if (nextName === name) return category;
    changed = true;
    return { ...category, name: nextName };
  });
  if (!changed) return toolbox;
  return { ...toolbox, contents: nextCategories };
}
