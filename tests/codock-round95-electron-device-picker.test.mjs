// Round 95 (Track 68) — Codock Electron device picker modal + preload IPC wiring
// (CDK-R95-01 main/preload/IPC · CDK-R95-02 renderer model/modal)
//
// Track 64 (round 94) opened the serial/usb/bluetooth/hid whitelist and exposed a `pickDevice`
// hook, but main.ts never wired one, so every WebSerial/WebUSB/WebBluetooth/WebHID chooser was
// cancelled immediately (`callback('')`). Track 68 completes the chain:
//
//   select-*-device (Electron) → devicePermissions `pickDevice` (now async-capable)
//     → electron/devicePicker.ts coordinator (serialized queue + 30s hard timeout + validation)
//       → `device:pickerOpen` (main → renderer, sanitized payload)
//         → src/components/DevicePickerModal.tsx (role=dialog, listbox, keyboard, Escape, countdown)
//           → `device:pickerSelect` / `device:pickerCancel` (renderer → main, requireMainSender)
//             → Electron select callback called exactly once with the offered device id (or '')
//
// Node 22 only (no Electron runtime): compiled modules are exercised directly; preload.js is
// loaded with a mocked `electron` module (contextBridge + ipcRenderer captured); main.ts /
// preload.ts / DevicePickerModal.tsx are additionally pinned by source assertions.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readTextLf = (relPath) => LF(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));

const devicePermissions = require(path.join(ROOT, 'dist-electron/electron/devicePermissions.js'));
const devicePicker = require(path.join(ROOT, 'dist-electron/electron/devicePicker.js'));
const model = require(path.join(ROOT, 'dist-electron/src/components/devicePickerModel.js'));

const {
  installMainWindowHardwarePermissions,
  isTrustedHardwareUrl,
  HARDWARE_PERMISSION_WHITELIST,
} = devicePermissions;
const {
  createDevicePickerService,
  registerDevicePickerIpc,
  describeDeviceCandidate,
  guessBoardHint,
  DEVICE_PICKER_IPC_CHANNELS,
  DEFAULT_DEVICE_PICKER_TIMEOUT_MS,
} = devicePicker;

/* ───────────────────────────── shared fixtures ───────────────────────────── */

const PROD_DIST = path.join(ROOT, 'tests', 'fixtures');
const DIST_INDEX_URL = pathToFileURL(path.join(PROD_DIST, 'index.html')).href;
const FILE_POLICY = { devServerUrl: null, prodDistDir: PROD_DIST, appOrigins: [] };

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeMockWindow({ url = DIST_INDEX_URL, destroyed = false } = {}) {
  const handlers = { request: null, check: null, device: null };
  const listeners = new Map();
  const session = {
    setPermissionRequestHandler(fn) {
      handlers.request = fn;
    },
    setPermissionCheckHandler(fn) {
      handlers.check = fn;
    },
    setDevicePermissionHandler(fn) {
      handlers.device = fn;
    },
  };
  const mainFrame = { url };
  const wc = {
    session,
    getURL: () => url,
    mainFrame,
    on(event, fn) {
      listeners.set(event, fn);
    },
    removeListener(event, fn) {
      if (listeners.get(event) === fn) listeners.delete(event);
    },
  };
  const win = { isDestroyed: () => destroyed, webContents: wc };
  return { win, wc, handlers, listeners, mainFrame };
}

const makeEvent = () => {
  let prevented = 0;
  return {
    preventDefault() {
      prevented += 1;
    },
    get prevented() {
      return prevented;
    },
  };
};

function makeService(opts = {}) {
  const opens = [];
  const events = [];
  const service = createDevicePickerService({
    timeoutMs: opts.timeoutMs,
    now: opts.now,
    createRequestId: opts.createRequestId,
    sendOpen: (payload) => {
      opens.push(payload);
      if (typeof opts.onSend === 'function') opts.onSend(payload);
    },
    onEvent: (event) => {
      events.push(event);
      if (typeof opts.onEvent === 'function') opts.onEvent(event);
    },
  });
  return { service, opens, events };
}

const serialRequest = (overrides = {}) => ({
  kind: 'serial',
  deviceIds: ['port-a', 'port-b'],
  sourceUrl: DIST_INDEX_URL,
  devices: [
    { id: 'port-a', label: '/dev/ttyACM0', detail: 'Arduino Uno · VID 2341 · PID 0043', boardHint: 'Arduino' },
    { id: 'port-b', label: 'BBC micro:bit [abcde]', detail: 'COM3 · VID 0D28 · PID 0204', boardHint: 'micro:bit' },
  ],
  ...overrides,
});

/**
 * Mirrors electron/main.ts `requireMainSender(event, channel)` against a mock mainWindow.
 * `isAppUrl` is the REAL `isTrustedHardwareUrl(url, FILE_POLICY)` — so `file://` dist passes
 * while external https origins / outside files fail, exactly like the production guard.
 */
function makeMainGuard(url = DIST_INDEX_URL) {
  const mainFrame = { url };
  const mainWC = { id: 'main-wc', mainFrame, getURL: () => url };
  const mainWindow = { isDestroyed: () => false, webContents: mainWC };
  const isAppUrl = (candidate) => isTrustedHardwareUrl(candidate, FILE_POLICY);
  const authorize = (event, channel) => {
    const frameUrl = event?.senderFrame?.url;
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      event.sender !== mainWindow.webContents ||
      !event.senderFrame ||
      !event.sender.mainFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      typeof frameUrl !== 'string' ||
      !isAppUrl(frameUrl)
    ) {
      throw new Error(`허용되지 않은 IPC 호출 출처입니다 (${channel}).`);
    }
  };
  return { mainWindow, mainWC, mainFrame, authorize };
}

/** Loads dist-electron/electron/preload.js with a captured mock `electron` module. */
function loadPreloadWithMockElectron() {
  const exposed = [];
  const invokes = [];
  const listeners = new Map();
  const fakeElectron = {
    contextBridge: {
      exposeInMainWorld: (key, api) => {
        exposed.push({ key, api });
      },
    },
    ipcRenderer: {
      invoke: (...args) => {
        invokes.push(args);
        return Promise.resolve({ ok: true });
      },
      on: (channel, fn) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel).add(fn);
      },
      removeListener: (channel, fn) => {
        if (listeners.has(channel)) listeners.get(channel).delete(fn);
      },
    },
  };
  const preloadPath = path.join(ROOT, 'dist-electron/electron/preload.js');
  const resolved = require.resolve(preloadPath);
  delete require.cache[resolved];
  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    require(preloadPath);
  } finally {
    Module._load = originalLoad;
  }
  const emitToRenderer = (channel, ...args) => {
    const set = listeners.get(channel);
    if (!set) return 0;
    let count = 0;
    for (const fn of [...set]) {
      fn({}, ...args);
      count += 1;
    }
    return count;
  };
  return {
    exposed,
    api: exposed[0]?.api,
    invokes,
    listeners,
    fakeElectron,
    emitToRenderer,
  };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * CDK-R95-01 — Electron main / preload / IPC
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('CDK-R95-01 — Electron device picker coordinator, IPC, preload bridge', () => {
  it('CDK-R95-01a: main.ts wires the async pickDevice hook + describeDevice and registers picker IPC behind requireMainSender; preview partition stays isolated', () => {
    const mainSrc = readTextLf('electron/main.ts');

    // Coordinator created with the 30s hard deadline and a mainWindow-bound sender.
    assert.match(mainSrc, /const devicePicker = createDevicePickerService\(\{[\s\S]*?timeoutMs:\s*30000/);
    assert.match(
      mainSrc,
      /sendOpen:\s*\(payload\) => \{[\s\S]*?mainWindow\.webContents\.send\('device:pickerOpen', payload\)/,
    );
    assert.ok(mainSrc.includes('devicePicker.cancelAll();'), 'window closed / before-quit must cancel pending pickers');

    const createMain = mainSrc.match(/function createMainWindow\(\): void \{([\s\S]*?)\n\}/);
    assert.ok(createMain, 'createMainWindow must exist');
    const body = createMain[1];
    assert.match(body, /installMainWindowHardwarePermissions\(mainWindow, \{/);
    assert.match(body, /pickDevice:\s*\(request\) => devicePicker\.pickDevice\(request\)/);
    assert.match(body, /describeDevice:\s*\(device, context\) => describeDeviceCandidate\(device, context\)/);
    assert.match(body, /mainWindow\.on\('closed', \(\) => \{[\s\S]*?devicePicker\.cancelAll\(\)/);
    assert.doesNotMatch(body, /setDevicePermissionHandler\(\(\)\s*=>\s*true\)/);
    assert.doesNotMatch(body, /setPermissionCheckHandler\(\(\)\s*=>\s*true\)/);

    // Only the two renderer → main channels are registered, and both authorize FIRST via requireMainSender.
    assert.match(mainSrc, /registerDevicePickerIpc\(\{\s*ipcMain:\s*\{[\s\S]*?service:\s*devicePicker,\s*authorize:\s*\(event, channel\) => requireMainSender\(event as Electron\.IpcMainInvokeEvent, channel\)/);
    assert.doesNotMatch(mainSrc, /ipcMain\.handle\(\s*'device:pickerOpen'/);
    assert.match(
      mainSrc,
      /function requireMainSender\(event: Electron\.IpcMainInvokeEvent, channel: string\): void \{[\s\S]*?event\.sender !== mainWindow\.webContents[\s\S]*?!event\.senderFrame \|\|[\s\S]*?event\.senderFrame !== event\.sender\.mainFrame[\s\S]*?!isAppUrl\(frameUrl\)/,
    );
    // senderFrame check stays inside requireMainSender (sub-frame / other webContents / external origin → throw)

    // Preview window partition keeps deny-all handlers and never touches the picker.
    const previewStart = mainSrc.indexOf('function openPreviewPopup(');
    const previewEnd = mainSrc.indexOf('function registerIpcHandlers(');
    assert.ok(previewStart > 0 && previewEnd > previewStart);
    const previewBlock = mainSrc.slice(previewStart, previewEnd);
    assert.match(previewBlock, /previewSession\.setPermissionRequestHandler\(\(_wc, _permission, callback\) => callback\(false\)\)/);
    assert.match(previewBlock, /previewSession\.setPermissionCheckHandler\(\(\) => false\)/);
    assert.doesNotMatch(previewBlock, /devicePicker|device:picker|installMainWindowHardwarePermissions|describeDeviceCandidate/);

    // Preview preload (untrusted user HTML) gets NO device picker bridge.
    const previewPreload = readTextLf('electron/preload-preview.ts');
    assert.doesNotMatch(previewPreload, /device:picker|device\s*:/);

    // Main preload exposes exactly the three device picker channels.
    const preloadSrc = readTextLf('electron/preload.ts');
    const channelNames = [...preloadSrc.matchAll(/'(device:picker[A-Za-z]*)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(channelNames)].sort(), [
      'device:pickerCancel',
      'device:pickerOpen',
      'device:pickerSelect',
    ]);
    assert.equal((preloadSrc.match(/invoke\(\s*'device:picker/g) || []).length, 2);
    assert.equal((preloadSrc.match(/ipcRenderer\.on\('device:pickerOpen'/g) || []).length, 1);
    assert.deepEqual(
      [...Object.values(DEVICE_PICKER_IPC_CHANNELS)].sort(),
      ['device:pickerCancel', 'device:pickerOpen', 'device:pickerSelect'],
    );

    // The permission whitelist stays exactly serial/usb/bluetooth/hid with no blanket allow.
    assert.deepEqual([...HARDWARE_PERMISSION_WHITELIST], ['serial', 'usb', 'bluetooth', 'hid']);
    const permSrc = readTextLf('electron/devicePermissions.ts');
    assert.doesNotMatch(permSrc, /setDevicePermissionHandler\(\(\)\s*=>\s*true\)/);
    assert.doesNotMatch(permSrc, /setPermissionCheckHandler\(\(\)\s*=>\s*true\)/);
    assert.doesNotMatch(permSrc, /setPermissionRequestHandler\(\([^)]*\)\s*=>\s*callback\(true\)\)/);
  });

  it('CDK-R95-01b: coordinator opens a sanitized payload, accepts only the active requestId + offered deviceId, and resolves the pick once', async () => {
    const fixedNow = 1_700_000_000_000;
    const { service, opens, events } = makeService({ timeoutMs: 5000, now: () => fixedNow });

    const pending = service.pickDevice(serialRequest());
    assert.equal(opens.length, 1, 'sendOpen is called synchronously when the queue is empty');
    assert.equal(service.pendingCount(), 1);
    const payload = opens[0];
    assert.deepEqual(Object.keys(payload).sort(), ['devices', 'expiresAt', 'kind', 'requestId', 'timeoutMs']);
    assert.match(payload.requestId, /^dp-[0-9a-f]{16}$/);
    assert.equal(payload.kind, 'serial');
    assert.equal(payload.timeoutMs, 5000);
    assert.equal(payload.expiresAt, fixedNow + 5000);
    assert.equal(payload.devices.length, 2);
    assert.deepEqual(payload.devices[0], {
      id: 'port-a',
      label: '/dev/ttyACM0',
      detail: 'Arduino Uno · VID 2341 · PID 0043',
      boardHint: 'Arduino',
    });
    for (const candidate of payload.devices) {
      for (const value of Object.values(candidate)) assert.equal(typeof value, 'string');
    }
    assert.equal(service.activeRequestId(), payload.requestId);

    // Rejections never disturb the active request and never echo forged ids.
    assert.deepEqual(service.select('', 'port-a'), { ok: false, reason: 'invalid-request' });
    assert.deepEqual(service.select('abc', 'port-a'), { ok: false, reason: 'invalid-request' });
    assert.deepEqual(service.select('dp-forged123456', 'port-a'), {
      ok: false,
      requestId: 'dp-forged123456',
      reason: 'request-not-active',
    });
    assert.deepEqual(service.select(payload.requestId, ''), {
      ok: false,
      requestId: payload.requestId,
      reason: 'invalid-device-id',
    });
    assert.deepEqual(service.select(payload.requestId, 'port-c'), {
      ok: false,
      requestId: payload.requestId,
      reason: 'device-not-offered',
    });
    assert.deepEqual(service.select(payload.requestId, 42), {
      ok: false,
      requestId: payload.requestId,
      reason: 'invalid-device-id',
    });
    assert.equal(service.pendingCount(), 1, 'failed select attempts keep the dialog open');

    // Valid selection resolves the promise with the offered id.
    assert.deepEqual(service.select(payload.requestId, 'port-b'), {
      ok: true,
      requestId: payload.requestId,
      deviceId: 'port-b',
    });
    assert.equal(await pending, 'port-b');
    assert.equal(service.pendingCount(), 0);
    assert.equal(service.activeRequestId(), null);

    // Double-select / late-select after settle is rejected.
    assert.deepEqual(service.select(payload.requestId, 'port-a'), {
      ok: false,
      requestId: payload.requestId,
      reason: 'request-not-active',
    });
    // malformed ids (invalid-request / invalid-device-id) are rejected silently; state-bound
    // rejections (stale request / not-offered) are logged via onEvent only.
    assert.deepEqual(
      events.map((e) => e.type),
      ['open', 'rejected', 'rejected', 'rejected', 'rejected', 'selected', 'rejected'],
    );
  });

  it('CDK-R95-01c: cancel resolves null for every kind; stale / mismatched cancel is rejected', async () => {
    for (const kind of ['usb', 'hid', 'bluetooth']) {
      const { service, opens } = makeService({ timeoutMs: 5000 });
      const pending = service.pickDevice({
        kind,
        deviceIds: ['d-1', 'd-2'],
        sourceUrl: DIST_INDEX_URL,
      });
      assert.equal(opens.length, 1);
      assert.equal(opens[0].kind, kind);
      // Fallback labels are generated when describeDevice was not supplied.
      assert.deepEqual(opens[0].devices, [
        { id: 'd-1', label: '기기 1' },
        { id: 'd-2', label: '기기 2' },
      ]);
      const requestId = opens[0].requestId;

      assert.deepEqual(service.cancel('dp-other123456'), {
        ok: false,
        requestId: 'dp-other123456',
        canceled: false,
        reason: 'request-not-active',
      });
      assert.deepEqual(service.cancel(''), { ok: false, reason: 'invalid-request' });
      assert.equal(service.pendingCount(), 1, 'mismatched cancel must not close the active request');

      assert.deepEqual(service.cancel(requestId), { ok: true, requestId, canceled: true });
      assert.equal(await pending, null);
      assert.equal(service.pendingCount(), 0);

      // Idempotent: cancelling again is rejected, never throws or double-resolves.
      assert.deepEqual(service.cancel(requestId), {
        ok: false,
        requestId,
        canceled: false,
        reason: 'request-not-active',
      });
    }
  });

  it('CDK-R95-01d: timeout auto-cancel resolves null, rejects late select, and bounds queued requests too', async () => {
    {
      const { service, opens, events } = makeService({ timeoutMs: 45 });
      const started = Date.now();
      const pending = service.pickDevice(serialRequest());
      assert.equal(opens.length, 1);
      assert.equal(await pending, null, 'unanswered pick must resolve null on its deadline');
      const elapsed = Date.now() - started;
      assert.ok(elapsed >= 30, `timeout should wait for the deadline (elapsed ${elapsed}ms)`);
      assert.equal(service.pendingCount(), 0);
      assert.equal(service.activeRequestId(), null);
      assert.equal(opens.length, 1, 'timeout never re-opens or duplicates the dialog');
      assert.ok(events.some((e) => e.type === 'timeout'));
      assert.deepEqual(service.select(opens[0].requestId, 'port-a'), {
        ok: false,
        requestId: opens[0].requestId,
        reason: 'request-not-active',
      });
    }

    {
      // Queued request timeouts: both resolve null, queued one never opens after its deadline passed.
      const { service, opens } = makeService({ timeoutMs: 50 });
      const p1 = service.pickDevice(serialRequest());
      const p2 = service.pickDevice(serialRequest({ kind: 'usb', deviceIds: ['u-1'] }));
      assert.equal(opens.length, 1, 'second request waits in the queue');
      assert.equal(service.pendingCount(), 2);
      const results = await Promise.all([p1, p2]);
      assert.deepEqual(results, [null, null]);
      assert.equal(service.pendingCount(), 0);
      // Depending on sub-millisecond ordering, the queued request either expires while waiting
      // or briefly opens with its remaining budget — either way it never hangs and never opens twice.
      assert.ok(opens.length >= 1 && opens.length <= 2, `unexpected open count ${opens.length}`);
      if (opens.length === 2) {
        assert.equal(opens[1].kind, 'usb');
        assert.ok(opens[1].timeoutMs > 0 && opens[1].timeoutMs <= 50);
      }
    }

    {
      // Cancelling the active request activates the queued one with the remaining budget.
      const { service, opens } = makeService({ timeoutMs: 120 });
      const p1 = service.pickDevice(serialRequest());
      const p2 = service.pickDevice(serialRequest({ kind: 'bluetooth', deviceIds: ['bt-1'] }));
      assert.equal(opens.length, 1);
      assert.deepEqual(service.cancel(opens[0].requestId), {
        ok: true,
        requestId: opens[0].requestId,
        canceled: true,
      });
      assert.equal(await p1, null);
      assert.equal(opens.length, 2, 'queued request opens once the active one settles');
      assert.equal(opens[1].kind, 'bluetooth');
      assert.ok(opens[1].timeoutMs > 0 && opens[1].timeoutMs <= 120);
      assert.equal(await p2, null, 'the queued request still ends on its own deadline');
      assert.equal(service.pendingCount(), 0);
    }
  });

  it('CDK-R95-01e: concurrent requests are serialized FIFO; cancelAll/dispose/sendOpen-failure/zero-device never leave pending work', async () => {
    {
      const { service, opens } = makeService({ timeoutMs: 5000 });
      const first = serialRequest();
      const second = serialRequest({
        kind: 'hid',
        deviceIds: ['hid-1'],
        devices: [{ id: 'hid-1', label: 'micro:bit HID' }],
      });
      const p1 = service.pickDevice(first);
      const p2 = service.pickDevice(second);
      assert.equal(opens.length, 1, 'only one dialog is active at a time');
      assert.equal(opens[0].kind, 'serial');
      assert.equal(service.pendingCount(), 2);
      const firstId = opens[0].requestId;

      // While req1 is active, a select for a not-yet-active request can never reach req2.
      assert.deepEqual(service.select('dp-queued123456', 'hid-1'), {
        ok: false,
        requestId: 'dp-queued123456',
        reason: 'request-not-active',
      });

      assert.equal(service.select(firstId, 'port-a').ok, true);
      assert.equal(await p1, 'port-a');
      assert.equal(opens.length, 2, 'second request opens after the first resolves');
      assert.equal(opens[1].kind, 'hid');
      assert.deepEqual(opens[1].devices, [{ id: 'hid-1', label: 'micro:bit HID' }]);
      assert.notEqual(opens[1].requestId, firstId);
      assert.equal(service.activeRequestId(), opens[1].requestId);

      // Stale select for the settled first request is rejected.
      assert.equal(service.select(firstId, 'port-b').ok, false);
      assert.equal(service.select(opens[1].requestId, 'hid-1').ok, true);
      assert.equal(await p2, 'hid-1');
      assert.equal(service.pendingCount(), 0);
    }

    {
      // cancelAll settles active + queued without opening further dialogs.
      const { service, opens } = makeService({ timeoutMs: 5000 });
      const p1 = service.pickDevice(serialRequest());
      const p2 = service.pickDevice(serialRequest({ deviceIds: ['port-c'] }));
      const p3 = service.pickDevice(serialRequest({ deviceIds: ['port-d'] }));
      assert.equal(service.pendingCount(), 3);
      assert.equal(opens.length, 1);
      assert.equal(service.cancelAll(), 3);
      assert.deepEqual(await Promise.all([p1, p2, p3]), [null, null, null]);
      assert.equal(service.pendingCount(), 0);
      assert.equal(opens.length, 1, 'cancelled queued requests never open');
    }

    {
      // dispose cancels pending and refuses new work.
      const { service, opens } = makeService({ timeoutMs: 5000 });
      const pending = service.pickDevice(serialRequest());
      service.dispose();
      assert.equal(await pending, null);
      assert.equal(opens.length, 1);
      assert.equal(await service.pickDevice(serialRequest()), null);
      assert.equal(opens.length, 1, 'disposed service never sends another open');
      assert.equal(service.pendingCount(), 0);
    }

    {
      // sendOpen failure cancels the request immediately and keeps the service usable.
      let failFirst = true;
      const { service, opens } = makeService({
        timeoutMs: 5000,
        onSend: () => {
          if (failFirst) {
            failFirst = false;
            throw new Error('renderer unavailable');
          }
        },
      });
      const failed = await service.pickDevice(serialRequest());
      assert.equal(failed, null);
      assert.equal(service.pendingCount(), 0);
      const next = service.pickDevice(serialRequest());
      assert.equal(opens.length, 2);
      assert.equal(service.select(opens[1].requestId, 'port-a').ok, true);
      assert.equal(await next, 'port-a');
    }

    {
      // Zero devices / invalid kind resolve null without opening a dialog.
      const { service, opens, events } = makeService({ timeoutMs: 5000 });
      assert.equal(await service.pickDevice({ kind: 'serial', deviceIds: [], sourceUrl: DIST_INDEX_URL }), null);
      assert.equal(
        await service.pickDevice({ kind: 'serial', deviceIds: ['', '\u0000bad', null, 7], sourceUrl: DIST_INDEX_URL }),
        null,
      );
      assert.equal(await service.pickDevice({ kind: 'geolocation', deviceIds: ['x'], sourceUrl: DIST_INDEX_URL }), null);
      assert.equal(opens.length, 0);
      assert.ok(events.filter((e) => e.type === 'rejected').length >= 3);
    }

    {
      // Device count is capped at 64 and duplicate / invalid ids are dropped.
      const manyIds = Array.from({ length: 80 }, (_, i) => `dev-${i}`);
      const { service, opens } = makeService({ timeoutMs: 5000 });
      const pending = service.pickDevice({
        kind: 'usb',
        deviceIds: ['dev-0', 'dev-0', '', 'dev-1', ...manyIds],
        sourceUrl: DIST_INDEX_URL,
      });
      assert.equal(opens[0].devices.length, 64);
      assert.equal(new Set(opens[0].devices.map((d) => d.id)).size, 64);
      assert.equal(opens[0].devices[0].id, 'dev-0');
      assert.equal(service.cancel(opens[0].requestId).ok, true);
      assert.equal(await pending, null);
    }
  });

  it('CDK-R95-01f: IPC handlers authorize FIRST — forged webContents / sub-frame / external origin / malformed args are rejected without touching the active picker', async () => {
    const { service, opens } = makeService({ timeoutMs: 5000 });
    const pending = service.pickDevice(serialRequest());
    const requestId = opens[0].requestId;
    const guard = makeMainGuard();
    const handlers = new Map();
    const ipcMain = {
      handle: (channel, listener) => {
        assert.equal(handlers.has(channel), false, `duplicate handler registration for ${channel}`);
        handlers.set(channel, listener);
      },
    };
    registerDevicePickerIpc({ ipcMain, service, authorize: guard.authorize });

    // Only the two renderer → main channels are exposed; device:pickerOpen is main → renderer only.
    assert.deepEqual([...handlers.keys()].sort(), ['device:pickerCancel', 'device:pickerSelect']);

    const select = handlers.get('device:pickerSelect');
    const cancel = handlers.get('device:pickerCancel');
    const validEvent = { sender: guard.mainWC, senderFrame: guard.mainFrame };
    const foreignWC = { id: 'foreign-wc' };
    const foreignFrame = { url: DIST_INDEX_URL };

    // 1) forged webContents (another window on the same session)
    await assert.rejects(
      select({ sender: foreignWC, senderFrame: foreignFrame }, requestId, 'port-a'),
      /허용되지 않은 IPC 호출 출처입니다 \(device:pickerSelect\)/,
    );
    await assert.rejects(
      cancel({ sender: foreignWC, senderFrame: foreignFrame }, requestId),
      /허용되지 않은 IPC 호출 출처입니다 \(device:pickerCancel\)/,
    );
    // 2) sub-frame (senderFrame !== sender.mainFrame)
    await assert.rejects(select({ sender: guard.mainWC, senderFrame: foreignFrame }, requestId, 'port-a'));
    // 3) missing senderFrame
    await assert.rejects(select({ sender: guard.mainWC }, requestId, 'port-a'));
    // 4) external origin inside a window whose mainFrame URL is untrusted
    const evilGuard = makeMainGuard('https://evil.com/');
    await assert.rejects(
      select({ sender: evilGuard.mainWC, senderFrame: evilGuard.mainFrame }, requestId, 'port-a'),
      /허용되지 않은 IPC 호출 출처입니다/,
    );
    await assert.rejects(
      cancel({ sender: evilGuard.mainWC, senderFrame: evilGuard.mainFrame }, requestId),
      /허용되지 않은 IPC 호출 출처입니다/,
    );
    // 5) outside-dist file:// document
    const outsideGuard = makeMainGuard(pathToFileURL(path.join(ROOT, 'package.json')).href);
    await assert.rejects(select({ sender: outsideGuard.mainWC, senderFrame: outsideGuard.mainFrame }, requestId, 'port-a'));

    assert.equal(service.pendingCount(), 1, 'rejected IPC calls never touch the active picker');
    assert.equal(service.activeRequestId(), requestId);

    // 6) Trusted sender but malformed payloads → structured Korean-safe rejection, no throw.
    assert.deepEqual(await select(validEvent, null, 'port-a'), { ok: false, reason: 'invalid-request' });
    assert.deepEqual(await select(validEvent, requestId, { evil: true }), {
      ok: false,
      requestId,
      reason: 'invalid-device-id',
    });
    assert.deepEqual(await select(validEvent, requestId, 'not-offered'), {
      ok: false,
      requestId,
      reason: 'device-not-offered',
    });
    assert.deepEqual(await cancel(validEvent, ['bad']), { ok: false, reason: 'invalid-request' });
    assert.equal(service.pendingCount(), 1);

    // 7) Trusted sender + valid answer selects the device.
    assert.deepEqual(await select(validEvent, requestId, 'port-b'), {
      ok: true,
      requestId,
      deviceId: 'port-b',
    });
    assert.equal(await pending, 'port-b');
    // Late cancel from the trusted renderer is rejected idempotently.
    assert.deepEqual(await cancel(validEvent, requestId), {
      ok: false,
      requestId,
      canceled: false,
      reason: 'request-not-active',
    });
  });

  it('CDK-R95-01g: describeDeviceCandidate builds short sanitized labels (micro:bit / SPIKE Prime / Arduino) and never leaks raw device records or serial numbers', () => {
    const microbitSerial = {
      portId: 'port-mb',
      portName: 'COM3',
      displayName: 'BBC micro:bit [abcde]',
      vendorId: 0x0d28,
      productId: 0x0204,
      serialNumber: 'SECRET-SERIAL-NUMBER-1234',
      usbDriverName: 'raw-driver-internal',
    };
    const mb = describeDeviceCandidate(microbitSerial, { kind: 'serial', id: 'port-mb', index: 0 });
    assert.deepEqual(mb, {
      label: 'BBC micro:bit [abcde]',
      detail: 'COM3 · VID 0D28 · PID 0204',
      boardHint: 'micro:bit',
    });
    assert.equal(JSON.stringify(mb).includes('SECRET-SERIAL-NUMBER-1234'), false);
    assert.equal(JSON.stringify(mb).includes('raw-driver-internal'), false);

    const arduino = describeDeviceCandidate(
      { portId: '/dev/ttyACM0', portName: '/dev/ttyACM0', vendorId: 0x2341, productId: 0x0043 },
      { kind: 'serial', id: '/dev/ttyACM0', index: 0 },
    );
    assert.deepEqual(arduino, {
      label: '/dev/ttyACM0',
      detail: 'VID 2341 · PID 0043',
      boardHint: 'Arduino',
    });

    const spikeUsb = describeDeviceCandidate(
      {
        deviceId: 'usb-spike',
        productName: 'SPIKE Prime Hub',
        manufacturerName: 'LEGO',
        vendorId: 0x0694,
        productId: 0x0008,
      },
      { kind: 'usb', id: 'usb-spike', index: 0 },
    );
    assert.deepEqual(spikeUsb, {
      label: 'SPIKE Prime Hub',
      detail: 'LEGO · VID 0694 · PID 0008',
      boardHint: 'SPIKE Prime',
    });

    const spikeBt = describeDeviceCandidate(
      { deviceId: 'bt-1', deviceName: 'LEGO Hub 1234' },
      { kind: 'bluetooth', id: 'bt-1', index: 0 },
    );
    assert.deepEqual(spikeBt, { label: 'LEGO Hub 1234', boardHint: 'SPIKE Prime' });

    const btMicrobit = describeDeviceCandidate(
      { deviceId: 'bt-2', deviceName: 'BBC micro:bit [abcde]' },
      { kind: 'bluetooth', id: 'bt-2', index: 1 },
    );
    assert.deepEqual(btMicrobit, { label: 'BBC micro:bit [abcde]', boardHint: 'micro:bit' });

    // HID / USB fallbacks & control-character scrubbing.
    assert.deepEqual(describeDeviceCandidate({}, { kind: 'hid', id: 'hid-9', index: 2 }), {
      label: 'HID 장치 3',
    });
    assert.deepEqual(describeDeviceCandidate(null, { kind: 'usb', id: 'usb-9', index: 0 }), {
      label: 'USB 장치 1',
    });
    assert.deepEqual(
      describeDeviceCandidate(
        { deviceId: 'bt-x', deviceName: '  Bad\u0000 Name\n\t<evil>  ' },
        { kind: 'bluetooth', id: 'bt-x', index: 0 },
      ),
      { label: 'Bad Name <evil>' },
    );

    assert.equal(guessBoardHint('BBC micro:bit', null, null), 'micro:bit');
    assert.equal(guessBoardHint('Spike hub', null, null), 'SPIKE Prime');
    assert.equal(guessBoardHint('Arduino Nano', null, null), 'Arduino');
    assert.equal(guessBoardHint('Generic device', null, null), undefined);
    assert.equal(guessBoardHint('unknown', '0D28', '0204'), 'micro:bit');
    assert.equal(guessBoardHint('unknown', '2341', null), 'Arduino');
    assert.equal(guessBoardHint('unknown', '0694', null), 'SPIKE Prime');
    assert.equal(guessBoardHint('unknown', '1234', '5678'), undefined);
  });

  it('CDK-R95-01h: end-to-end in Node — Electron select event → coordinator → device:pickerOpen → preload bridge → pickerSelect/Cancel IPC → callback + session allowlist', async () => {
    const guard = makeMainGuard();
    const pre = loadPreloadWithMockElectron();
    const api = pre.api;
    assert.equal(pre.exposed.length, 1);
    assert.equal(pre.exposed[0].key, 'codockElectron');

    // Wire main → renderer push through the preload's `device:pickerOpen` listener.
    const opened = [];
    const unsubscribe = api.device.picker.onOpen((payload) => opened.push(payload));

    const { service } = makeService({
      timeoutMs: 5000,
      onSend: (payload) => {
        pre.emitToRenderer('device:pickerOpen', payload);
      },
    });

    // Wire the handler map like main.ts: requireMainSender-authorized invoke handlers.
    const handlers = new Map();
    registerDevicePickerIpc({
      ipcMain: {
        handle: (channel, listener) => {
          handlers.set(channel, listener);
        },
      },
      service,
      authorize: guard.authorize,
    });
    const validEvent = { sender: guard.mainWC, senderFrame: guard.mainFrame };
    pre.fakeElectron.ipcRenderer.invoke = (channel, ...args) => {
      const handler = handlers.get(channel);
      if (!handler) return Promise.reject(new Error(`no handler for ${channel}`));
      return Promise.resolve(handler(validEvent, ...args));
    };

    const mock = makeMockWindow({ url: DIST_INDEX_URL });
    const installed = installMainWindowHardwarePermissions(mock.win, {
      policy: FILE_POLICY,
      pickDevice: (request) => service.pickDevice(request),
      describeDevice: (device, context) => describeDeviceCandidate(device, context),
    });
    const onSerial = mock.listeners.get('select-serial-port');
    const onUsb = mock.listeners.get('select-usb-device');
    const onHid = mock.listeners.get('select-hid-device');
    const onBluetooth = mock.listeners.get('select-bluetooth-device');

    // ── 1) serial: user picks the micro:bit ──────────────────────────────
    const ports = [
      { portId: 'port-ard', portName: '/dev/ttyACM0', displayName: 'Arduino Uno', vendorId: 0x2341, productId: 0x0043 },
      { portId: 'port-mb', portName: 'COM3', displayName: 'BBC micro:bit [abcde]', vendorId: 0x0d28, productId: 0x0204, serialNumber: 'HIDDEN-SERIAL' },
    ];
    const serialCalls = [];
    const serialEvent = makeEvent();
    onSerial(serialEvent, ports, mock.wc, (id) => serialCalls.push(id));
    assert.equal(serialEvent.prevented, 1);
    assert.deepEqual(serialCalls, [], 'callback waits for the user answer (no auto-select)');
    assert.equal(opened.length, 1);
    const openPayload = opened[0];
    assert.equal(openPayload.kind, 'serial');
    assert.equal(openPayload.devices.length, 2);
    assert.deepEqual(openPayload.devices.map((d) => d.boardHint), ['Arduino', 'micro:bit']);
    assert.equal(JSON.stringify(opened).includes('HIDDEN-SERIAL'), false, 'serial numbers never cross IPC');
    // The renderer sanitizer accepts the main-built payload unchanged (shared contract).
    assert.deepEqual(
      model.sanitizeDevicePickerOpenPayload(openPayload, openPayload.expiresAt - openPayload.timeoutMs),
      openPayload,
    );
    // Device permission stays denied until the user actually picks.
    assert.equal(installed.grantedDeviceCount(), 0);
    assert.equal(mock.handlers.device({ deviceType: 'serial', origin: 'file://', device: ports[1] }), false);

    const selectResult = await api.device.picker.select(openPayload.requestId, 'port-mb');
    assert.deepEqual(selectResult, { ok: true, requestId: openPayload.requestId, deviceId: 'port-mb' });
    await flush();
    assert.deepEqual(serialCalls, ['port-mb'], 'Electron callback called exactly once with the picked id');
    assert.equal(installed.grantedDeviceCount(), 1);
    assert.equal(mock.handlers.device({ deviceType: 'serial', origin: 'file://', device: ports[1] }), true);
    assert.equal(mock.handlers.device({ deviceType: 'serial', origin: 'file://', device: ports[0] }), false);
    assert.equal(mock.handlers.device({ deviceType: 'serial', origin: 'https://evil.com', device: ports[1] }), false);

    // ── 2) bluetooth: user cancels → callback('') ────────────────────────
    const btDevices = [
      { deviceId: 'bt-mb', deviceName: 'BBC micro:bit [abcde]' },
      { deviceId: 'bt-spike', deviceName: 'LEGO Hub 1234' },
    ];
    const btCalls = [];
    onBluetooth(makeEvent(), btDevices, (id) => btCalls.push(id));
    assert.equal(opened.length, 2);
    assert.equal(opened[1].kind, 'bluetooth');
    assert.deepEqual(opened[1].devices.map((d) => d.boardHint), ['micro:bit', 'SPIKE Prime']);
    const cancelResult = await api.device.picker.cancel(opened[1].requestId);
    assert.deepEqual(cancelResult, { ok: true, requestId: opened[1].requestId, canceled: true });
    await flush();
    assert.deepEqual(btCalls, ['']);
    assert.equal(installed.grantedDeviceCount(), 1, 'cancel grants nothing');

    // ── 3) usb: pick → callback('usb-spike') / cancel → callback(undefined) ──
    const usbDevices = [
      { deviceId: 'usb-spike', productName: 'SPIKE Prime Hub', manufacturerName: 'LEGO', vendorId: 0x0694, productId: 0x0008 },
    ];
    const usbCalls = [];
    onUsb(makeEvent(), { deviceList: usbDevices, frame: mock.mainFrame }, (id) => usbCalls.push(id ?? '__undefined__'));
    assert.equal(opened.length, 3);
    assert.equal(opened[2].kind, 'usb');
    assert.deepEqual(
      (await api.device.picker.select(opened[2].requestId, 'usb-spike')).ok,
      true,
    );
    await flush();
    assert.deepEqual(usbCalls, ['usb-spike']);
    assert.equal(mock.handlers.device({ deviceType: 'usb', origin: 'file://', device: usbDevices[0] }), true);

    const usbCancelCalls = [];
    onUsb(makeEvent(), { deviceList: usbDevices, frame: mock.mainFrame }, (id) => usbCancelCalls.push(id ?? '__undefined__'));
    assert.equal(opened.length, 4);
    await api.device.picker.cancel(opened[3].requestId);
    await flush();
    assert.deepEqual(usbCancelCalls, ['__undefined__'], 'USB cancel calls callback() with no id');

    // ── 4) hid: pick ─────────────────────────────────────────────────────
    const hidDevices = [{ deviceId: 'hid-1', name: 'micro:bit HID', vendorId: 0x0d28, productId: 0x0204 }];
    const hidCalls = [];
    onHid(makeEvent(), { deviceList: hidDevices, frame: mock.mainFrame }, (id) => hidCalls.push(id ?? '__undefined__'));
    assert.equal(opened.length, 5);
    assert.equal(opened[4].kind, 'hid');
    assert.equal(opened[4].devices[0].boardHint, 'micro:bit');
    await api.device.picker.select(opened[4].requestId, 'hid-1');
    await flush();
    assert.deepEqual(hidCalls, ['hid-1']);

    // ── 5) unsubscribe stops renderer deliveries ─────────────────────────
    unsubscribe();
    const afterUnsub = [];
    onBluetooth(makeEvent(), btDevices, (id) => afterUnsub.push(id));
    assert.equal(opened.length, 5, 'no more open events after unsubscribe');
    assert.deepEqual(afterUnsub, [], 'unsubscribed renderer never answers');
    // main-side cleanup settles the still-pending request with null → callback('')
    assert.equal(service.cancelAll(), 1);
    await flush();
    assert.deepEqual(afterUnsub, ['']);
    installed.dispose();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * CDK-R95-01 (cont.) — devicePermissions async pickDevice / describeDevice compat
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('CDK-R94-01 extension — async pickDevice & describeDevice (Track 68)', () => {
  it('CDK-R95-01i: async picker resolves/rejects/cancels exactly once, and dispose mid-flight cancels', async () => {
    const ports = [
      { portId: 'port-a', portName: 'COM3' },
      { portId: 'port-b', portName: 'COM4' },
    ];

    // 1) async resolve with an offered id → callback(id) once, allowlist updated
    {
      const { win, wc, listeners, handlers } = makeMockWindow({ url: DIST_INDEX_URL });
      let resolvePick = null;
      const requested = [];
      const installed = installMainWindowHardwarePermissions(win, {
        policy: FILE_POLICY,
        pickDevice: (req) => {
          requested.push(req);
          return new Promise((resolve) => {
            resolvePick = resolve;
          });
        },
      });
      const calls = [];
      listeners.get('select-serial-port')(makeEvent(), ports, wc, (id) => calls.push(id));
      assert.equal(typeof resolvePick, 'function');
      assert.deepEqual(calls, [], 'async picker defers the callback');
      resolvePick('port-b');
      await flush();
      assert.deepEqual(calls, ['port-b']);
      assert.equal(installed.grantedDeviceCount(), 1);
      assert.equal(handlers.device({ deviceType: 'serial', origin: 'file://', device: ports[1] }), true);
      assert.deepEqual(requested[0], { kind: 'serial', deviceIds: ['port-a', 'port-b'], sourceUrl: DIST_INDEX_URL });
      installed.dispose();
    }

    // 2) async reject → callback('') once
    {
      const { win, wc, listeners } = makeMockWindow({ url: DIST_INDEX_URL });
      installMainWindowHardwarePermissions(win, {
        policy: FILE_POLICY,
        pickDevice: () => Promise.reject(new Error('picker crashed')),
      });
      const calls = [];
      listeners.get('select-serial-port')(makeEvent(), ports, wc, (id) => calls.push(id));
      await flush();
      assert.deepEqual(calls, ['']);
    }

    // 3) async resolve with an un-offered id → cancel
    {
      const { win, wc, listeners } = makeMockWindow({ url: DIST_INDEX_URL });
      const installed = installMainWindowHardwarePermissions(win, {
        policy: FILE_POLICY,
        pickDevice: () => Promise.resolve('not-offered'),
      });
      const calls = [];
      listeners.get('select-serial-port')(makeEvent(), ports, wc, (id) => calls.push(id));
      await flush();
      assert.deepEqual(calls, ['']);
      assert.equal(installed.grantedDeviceCount(), 0);
    }

    // 4) dispose while the modal is still open → late answer is refused (callback(''))
    {
      const { win, wc, listeners } = makeMockWindow({ url: DIST_INDEX_URL });
      let resolvePick = null;
      const decisions = [];
      const installed = installMainWindowHardwarePermissions(win, {
        policy: FILE_POLICY,
        pickDevice: () => new Promise((resolve) => { resolvePick = resolve; }),
        onDecision: (d) => decisions.push(d),
      });
      const calls = [];
      listeners.get('select-serial-port')(makeEvent(), ports, wc, (id) => calls.push(id));
      installed.dispose();
      resolvePick('port-a');
      await flush();
      assert.deepEqual(calls, ['']);
      assert.equal(installed.grantedDeviceCount(), 0);
      assert.ok(decisions.some((d) => d.stage === 'select' && d.allowed === false && d.reason === 'disposed'));
    }

    // 5) USB async cancel resolves callback(undefined); serial cancel resolves ''
    {
      const { win, wc, listeners } = makeMockWindow({ url: DIST_INDEX_URL });
      installMainWindowHardwarePermissions(win, {
        policy: FILE_POLICY,
        pickDevice: () => Promise.resolve(null),
      });
      const usbCalls = [];
      listeners.get('select-usb-device')(
        makeEvent(),
        { deviceList: [{ deviceId: 'usb-1' }], frame: win.webContents.mainFrame },
        (id) => usbCalls.push(id ?? '__undefined__'),
      );
      const serialCalls = [];
      listeners.get('select-serial-port')(makeEvent(), ports, wc, (id) => serialCalls.push(id));
      await flush();
      assert.deepEqual(usbCalls, ['__undefined__']);
      assert.deepEqual(serialCalls, ['']);
    }

    // 6) a throwing Electron callback must not cause a second callback invocation
    {
      const { win, wc, listeners } = makeMockWindow({ url: DIST_INDEX_URL });
      installMainWindowHardwarePermissions(win, {
        policy: FILE_POLICY,
        pickDevice: () => Promise.resolve('port-a'),
      });
      let count = 0;
      listeners.get('select-serial-port')(makeEvent(), ports, wc, () => {
        count += 1;
        throw new Error('consumer blew up');
      });
      await flush();
      assert.equal(count, 1);
    }
  });

  it('CDK-R95-01i2: describeDevice adds sanitized `devices` to the picker request only when provided (Track 64 request shape preserved)', () => {
    const ports = [
      { portId: 'port-a', portName: 'COM3', displayName: 'BBC micro:bit', vendorId: 0x0d28, productId: 0x0204, serialNumber: 'SHOULD-NOT-APPEAR' },
      { portId: 'port-b', portName: 'COM4' },
    ];

    // Without describeDevice → exact Track 64 shape { kind, deviceIds, sourceUrl }.
    {
      const { win, wc, listeners } = makeMockWindow({ url: DIST_INDEX_URL });
      const requested = [];
      installMainWindowHardwarePermissions(win, {
        policy: FILE_POLICY,
        pickDevice: (req) => {
          requested.push(req);
          return 'port-a';
        },
      });
      const calls = [];
      listeners.get('select-serial-port')(makeEvent(), ports, wc, (id) => calls.push(id));
      assert.deepEqual(calls, ['port-a'], 'sync picker stays synchronous');
      assert.deepEqual(requested[0], { kind: 'serial', deviceIds: ['port-a', 'port-b'], sourceUrl: DIST_INDEX_URL });
      assert.deepEqual(Object.keys(requested[0]).sort(), ['deviceIds', 'kind', 'sourceUrl']);
    }

    // With describeDevice → sanitized candidates (strings only, no serial numbers, no raw objects).
    {
      const { win, wc, listeners } = makeMockWindow({ url: DIST_INDEX_URL });
      const requested = [];
      installMainWindowHardwarePermissions(win, {
        policy: FILE_POLICY,
        pickDevice: (req) => {
          requested.push(req);
          return 'port-b';
        },
        describeDevice: (device, context) => describeDeviceCandidate(device, context),
      });
      const calls = [];
      listeners.get('select-serial-port')(makeEvent(), ports, wc, (id) => calls.push(id));
      const req = requested[0];
      assert.deepEqual(Object.keys(req).sort(), ['deviceIds', 'devices', 'kind', 'sourceUrl']);
      assert.deepEqual(req.devices, [
        {
          id: 'port-a',
          label: 'BBC micro:bit',
          detail: 'COM3 · VID 0D28 · PID 0204',
          boardHint: 'micro:bit',
        },
        { id: 'port-b', label: 'COM4' },
      ]);
      assert.equal(JSON.stringify(req).includes('SHOULD-NOT-APPEAR'), false);
      assert.deepEqual(calls, ['port-b']);

      // describeDevice throwing / returning junk never breaks selection — fallback labels apply.
      const { win: w2, wc: wc2, listeners: l2 } = makeMockWindow({ url: DIST_INDEX_URL });
      const req2 = [];
      installMainWindowHardwarePermissions(w2, {
        policy: FILE_POLICY,
        pickDevice: (r) => {
          req2.push(r);
          return null;
        },
        describeDevice: (device, context) => {
          if (context.index === 0) throw new Error('describer failed');
          return { label: '  spaced\t\tname  ', detail: 'x'.repeat(500), boardHint: 99 };
        },
      });
      l2.get('select-serial-port')(makeEvent(), ports, wc2, () => {});
      assert.equal(req2[0].devices.length, 2);
      assert.deepEqual(req2[0].devices[0], { id: 'port-a', label: '기기 1' });
      assert.equal(req2[0].devices[1].id, 'port-b');
      assert.equal(req2[0].devices[1].label, 'spaced name');
      assert.equal(req2[0].devices[1].detail.length, 160, 'detail capped at 160 chars');
      assert.ok(req2[0].devices[1].detail.endsWith('…'));
      assert.equal('boardHint' in req2[0].devices[1], false, 'non-string boardHint is dropped');
    }
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * CDK-R95-02 — renderer model, modal source, App wiring, CSS
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('CDK-R95-02 — renderer device picker model, modal, wiring', () => {
  const NOW = 1_700_000_000_000;
  const samplePayload = () => ({
    requestId: 'dp-0123456789abcdef',
    kind: 'serial',
    devices: [
      { id: 'port-a', label: 'Arduino Uno', detail: '/dev/ttyACM0 · VID 2341 · PID 0043', boardHint: 'Arduino' },
      { id: 'port-b', label: 'BBC micro:bit [abcde]', detail: 'COM3 · VID 0D28 · PID 0204', boardHint: 'micro:bit' },
      { id: 'port-c', label: '기기 3' },
    ],
    timeoutMs: 30000,
    expiresAt: NOW + 30000,
  });

  it('CDK-R95-02a: sanitizeDevicePickerOpenPayload validates kind/requestId/devices/timeout and strips untrusted fields', () => {
    const valid = model.sanitizeDevicePickerOpenPayload(samplePayload(), NOW);
    assert.deepEqual(valid, samplePayload());
    assert.deepEqual(Object.keys(valid).sort(), ['devices', 'expiresAt', 'kind', 'requestId', 'timeoutMs']);

    // rejects malformed envelopes
    for (const bad of [
      null,
      undefined,
      42,
      'string',
      [],
      { ...samplePayload(), requestId: 'abc' },
      { ...samplePayload(), requestId: 'dp bad id' },
      { ...samplePayload(), requestId: 'dp/bad' },
      { ...samplePayload(), requestId: 'x'.repeat(65) },
      { ...samplePayload(), requestId: 12345 },
      { ...samplePayload(), kind: 'geolocation' },
      { ...samplePayload(), kind: 'SERIAL' },
      { ...samplePayload(), kind: '' },
      { ...samplePayload(), devices: 'not-array' },
    ]) {
      const sanitized = model.sanitizeDevicePickerOpenPayload(bad, NOW);
      if (bad && typeof bad === 'object' && !Array.isArray(bad) && bad.devices === 'not-array' && /^[A-Za-z0-9_-]{4,64}$/.test(String(bad.requestId)) && model.isDevicePickerKind(bad.kind)) {
        // valid envelope with non-array devices → sanitized to [] rather than rejected
        assert.deepEqual(sanitized.devices, []);
      } else {
        assert.equal(sanitized, null, `must reject ${JSON.stringify(bad)}`);
      }
    }
    assert.deepEqual(model.sanitizeDevicePickerOpenPayload({ ...samplePayload(), devices: 'not-array' }, NOW).devices, []);

    // candidates: invalid entries dropped, duplicates removed, limits enforced, control chars scrubbed
    const messy = model.sanitizeDevicePickerOpenPayload(
      {
        requestId: 'dp-0123456789abcdef',
        kind: 'usb',
        devices: [
          { id: '', label: 'empty id' },
          { id: 'bad\u0000id', label: 'nul id' },
          { id: 42, label: 'numeric id' },
          null,
          'string-device',
          { id: ' ok-1 ', label: '  Hello\n\t World\u0007  ', detail: '  d   d  ', boardHint: '  micro:bit  ' },
          { id: 'ok-1', label: 'duplicate' },
          { id: 'ok-2', label: 'x'.repeat(400), detail: 'y'.repeat(400), boardHint: 'z'.repeat(400) },
          { id: 'ok-3', label: '   ', detail: '', boardHint: '   ' },
          { id: 'a'.repeat(300) + '-long', label: 'too long id' },
        ],
        timeoutMs: 5000,
        expiresAt: NOW + 5000,
      },
      NOW,
    );
    assert.equal(messy.devices.length, 3);
    assert.deepEqual(messy.devices[0], {
      id: 'ok-1',
      label: 'Hello World',
      detail: 'd d',
      boardHint: 'micro:bit',
    });
    assert.ok(messy.devices[1].label.length <= 120 && messy.devices[1].label.endsWith('…'));
    assert.ok(messy.devices[1].detail.length <= 160 && messy.devices[1].detail.endsWith('…'));
    assert.ok(messy.devices[1].boardHint.length <= 40);
    assert.deepEqual(messy.devices[2], { id: 'ok-3', label: '기기 3' }, 'empty label falls back, optional empties omitted');
    assert.equal('detail' in messy.devices[2], false);
    assert.equal('boardHint' in messy.devices[2], false);

    // max 64 devices
    const many = model.sanitizeDevicePickerOpenPayload(
      {
        requestId: 'dp-0123456789abcdef',
        kind: 'hid',
        devices: Array.from({ length: 100 }, (_, i) => ({ id: `d-${i}`, label: `Device ${i}` })),
        timeoutMs: 5000,
        expiresAt: NOW + 5000,
      },
      NOW,
    );
    assert.equal(many.devices.length, 64);

    // timeout / deadline clamps
    const clamped = model.sanitizeDevicePickerOpenPayload(
      { requestId: 'dp-0123456789abcdef', kind: 'serial', devices: [], timeoutMs: 9_999_999, expiresAt: NOW + 9_999_999 },
      NOW,
    );
    assert.equal(clamped.timeoutMs, 120000);
    assert.equal(clamped.expiresAt, NOW + 120000);
    const defaults = model.sanitizeDevicePickerOpenPayload(
      { requestId: 'dp-0123456789abcdef', kind: 'serial', devices: [], timeoutMs: -5 },
      NOW,
    );
    assert.equal(defaults.timeoutMs, 30000);
    assert.equal(defaults.expiresAt, NOW + 30000);
    const expired = model.sanitizeDevicePickerOpenPayload(
      { requestId: 'dp-0123456789abcdef', kind: 'serial', devices: [], timeoutMs: 5000, expiresAt: NOW - 10 },
      NOW,
    );
    assert.equal(expired.expiresAt, NOW - 10);
    assert.equal(model.pickerRemainingMs(expired.expiresAt, NOW), 0);
  });

  it('CDK-R95-02b: countdown formatting, Korean kind copy, and safe error messages', () => {
    assert.equal(model.formatDevicePickerCountdown(30000), '30초');
    assert.equal(model.formatDevicePickerCountdown(1001), '2초');
    assert.equal(model.formatDevicePickerCountdown(60000), '1분');
    assert.equal(model.formatDevicePickerCountdown(65000), '1분 5초');
    assert.equal(model.formatDevicePickerCountdown(0), '0초');
    assert.equal(model.formatDevicePickerCountdown(-500), '0초');
    assert.equal(model.formatDevicePickerCountdown(Number.NaN), '0초');
    assert.equal(model.pickerRemainingMs(NOW + 5000, NOW), 5000);
    assert.equal(model.pickerRemainingMs(NOW - 1, NOW), 0);
    assert.equal(model.pickerRemainingMs(Number.NaN, NOW), 0);
    assert.equal(model.pickerRemainingMs(NOW + 999_999_999, NOW), 120000);

    for (const kind of ['serial', 'usb', 'hid', 'bluetooth']) {
      const meta = model.getDevicePickerKindMeta(kind);
      assert.equal(meta.kind, kind);
      for (const field of ['label', 'title', 'description', 'emptyText', 'actionLabel']) {
        assert.equal(typeof meta[field], 'string');
        assert.ok(meta[field].length > 0, `${kind}.${field} must be non-empty`);
        assert.match(meta[field], /[가-힣]/, `${kind}.${field} must be Korean copy`);
      }
      assert.ok(meta.description.includes('이번 세션'), 'copy explains session-scoped grant');
    }
    assert.equal(model.getDevicePickerKindMeta('evil').kind, 'serial');
    assert.equal(model.getDevicePickerKindMeta(null).kind, 'serial');

    assert.match(model.devicePickerErrorForReason('device-not-offered'), /목록/);
    assert.match(model.devicePickerErrorForReason('request-not-active'), /만료|처리/);
    assert.match(model.devicePickerErrorForReason('bridge-unavailable'), /Electron|데스크톱/);
    for (const reason of ['device-not-offered', 'request-not-active', 'invalid-request', 'invalid-device-id', 'bridge-unavailable', 'something-else', '__proto__', 'toString', 123, null]) {
      const message = model.devicePickerErrorForReason(reason);
      assert.equal(typeof message, 'string');
      assert.match(message, /[가-힣]/, 'every fallback must be Korean');
      if (typeof reason === 'string') assert.equal(message.includes(reason), false, 'raw reason codes are never echoed');
    }
    assert.equal(
      model.devicePickerErrorForReason('SECRET_RAW_REASON'),
      model.DEVICE_PICKER_ERROR_MESSAGES.unknown,
    );
    assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted'), false);
    assert.equal({}.polluted, undefined, 'prototype-chain keys do not leak through the reason map');
  });

  it('CDK-R95-02c: dialog state machine — open/refresh/focus/select/submit/error/close', () => {
    const idle = model.createDevicePickerState();
    assert.deepEqual(idle, { request: null, activeIndex: 0, selectedId: null, phase: 'idle', error: null });

    // invalid payload keeps the exact same state object
    assert.equal(model.openDevicePickerRequest(idle, { bad: true }, NOW), idle);

    // open new request
    let state = model.openDevicePickerRequest(idle, samplePayload(), NOW);
    assert.equal(state.request.requestId, 'dp-0123456789abcdef');
    assert.equal(state.phase, 'ready');
    assert.equal(state.activeIndex, 0);
    assert.equal(state.selectedId, null);
    assert.equal(state.error, null);

    // focus movement clamps (no wrap)
    state = model.moveDevicePickerFocus(state, 'next');
    assert.equal(state.activeIndex, 1);
    state = model.moveDevicePickerFocus(state, 'next');
    assert.equal(state.activeIndex, 2);
    assert.equal(model.moveDevicePickerFocus(state, 'next').activeIndex, 2);
    state = model.moveDevicePickerFocus(state, 'prev');
    assert.equal(state.activeIndex, 1);
    assert.equal(model.moveDevicePickerFocus(state, 'first').activeIndex, 0);
    state = model.moveDevicePickerFocus(state, 'last');
    assert.equal(state.activeIndex, 2);

    // select only offered candidates
    assert.equal(model.selectDevicePickerCandidate(state, 'unknown'), state);
    assert.equal(model.selectDevicePickerCandidate(state, 123), state);
    state = model.selectDevicePickerCandidate(state, 'port-a');
    assert.equal(state.selectedId, 'port-a');
    assert.equal(state.activeIndex, 0);
    assert.equal(model.selectDevicePickerCandidate(state, 'port-a'), state, 'same selection is a no-op');

    // error → cleared on next selection; submitting blocks submittable
    state = model.markDevicePickerError(state, '선택한 기기가 목록에 없습니다.');
    assert.equal(state.phase, 'error');
    assert.equal(state.error, '선택한 기기가 목록에 없습니다.');
    assert.equal(model.isDevicePickerSubmittable(state), true, 'error phase keeps current selection usable');
    state = model.markDevicePickerSubmitting(state);
    assert.equal(state.phase, 'submitting');
    assert.equal(state.error, null);
    assert.equal(model.isDevicePickerSubmittable(state), false, 'submitting disables the confirm button');
    assert.equal(model.markDevicePickerSubmitting(state), state);
    state = model.markDevicePickerError(state, '   ');
    assert.equal(state.phase, 'error');
    assert.equal(state.error, model.DEVICE_PICKER_ERROR_MESSAGES.unknown, 'blank error falls back to safe copy');
    state = model.selectDevicePickerCandidate(state, 'port-b');
    assert.equal(state.selectedId, 'port-b');
    assert.equal(state.phase, 'ready');
    assert.equal(state.error, null);

    // same requestId → list refresh keeps selection & active focus when the device is still offered
    const refreshed = model.openDevicePickerRequest(
      { ...state, activeIndex: 0 },
      {
        ...samplePayload(),
        devices: [
          { id: 'port-new', label: '새 기기' },
          { id: 'port-b', label: 'BBC micro:bit [renamed]', boardHint: 'micro:bit' },
        ],
      },
      NOW,
    );
    assert.equal(refreshed.request.devices.length, 2);
    assert.equal(refreshed.selectedId, 'port-b', 'selection kept after refresh');
    assert.equal(refreshed.activeIndex, 1, 'focus follows the same device id');
    assert.equal(refreshed.phase, 'ready');

    // same requestId, selected device removed → selection dropped, focus clamped
    const dropped = model.openDevicePickerRequest(
      refreshed,
      { ...samplePayload(), devices: [{ id: 'port-new', label: '새 기기' }] },
      NOW,
    );
    assert.equal(dropped.selectedId, null);
    assert.equal(dropped.activeIndex, 0);
    assert.equal(model.isDevicePickerSubmittable(dropped), false);

    // refresh while submitting keeps the submitting phase (does not re-enable buttons)
    const submitting = model.markDevicePickerSubmitting(refreshed);
    const refreshedSubmitting = model.openDevicePickerRequest(submitting, samplePayload(), NOW);
    assert.equal(refreshedSubmitting.phase, 'submitting');
    assert.equal(refreshedSubmitting.selectedId, 'port-b');

    // new requestId resets selection/focus
    const fresh = model.openDevicePickerRequest(refreshed, { ...samplePayload(), requestId: 'dp-ffffffffffffffff' }, NOW);
    assert.equal(fresh.selectedId, null);
    assert.equal(fresh.activeIndex, 0);
    assert.equal(fresh.request.requestId, 'dp-ffffffffffffffff');

    // close resets everything
    assert.deepEqual(model.closeDevicePicker(fresh), idle);

    // empty device list: nothing is submittable, focus moves are no-ops
    const empty = model.openDevicePickerRequest(idle, { ...samplePayload(), devices: [] }, NOW);
    assert.equal(model.isDevicePickerSubmittable(empty), false);
    assert.equal(model.moveDevicePickerFocus(empty, 'next'), empty);
    assert.equal(model.handleDevicePickerKey(empty, 'ArrowDown').handled, false);
    assert.equal(model.handleDevicePickerKey(empty, 'Escape').cancel, true);
  });

  it('CDK-R95-02d: keyboard model — arrows/Home/End, Space selects, Enter submits, Escape cancels, idle/submitting guarded', () => {
    const idle = model.createDevicePickerState();
    assert.deepEqual(model.handleDevicePickerKey(idle, 'Enter'), {
      state: idle,
      submit: false,
      cancel: false,
      handled: false,
    });
    assert.equal(model.handleDevicePickerKey(idle, 'Escape').handled, false);

    let state = model.openDevicePickerRequest(idle, samplePayload(), NOW);
    let res = model.handleDevicePickerKey(state, 'ArrowDown');
    assert.equal(res.handled, true);
    assert.equal(res.state.activeIndex, 1);
    assert.equal(res.submit, false);
    res = model.handleDevicePickerKey(res.state, 'End');
    assert.equal(res.state.activeIndex, 2);
    res = model.handleDevicePickerKey(res.state, 'Home');
    assert.equal(res.state.activeIndex, 0);
    res = model.handleDevicePickerKey(res.state, 'ArrowUp');
    assert.equal(res.state.activeIndex, 0, 'ArrowUp clamps at the top');

    // Space selects the focused device without submitting
    res = model.handleDevicePickerKey(state, 'ArrowDown');
    res = model.handleDevicePickerKey(res.state, ' ');
    assert.equal(res.state.selectedId, 'port-b');
    assert.equal(res.submit, false);

    // Enter selects the focused device AND submits
    state = model.handleDevicePickerKey(state, 'ArrowDown').state;
    res = model.handleDevicePickerKey(state, 'Enter');
    assert.equal(res.state.selectedId, 'port-b');
    assert.equal(res.submit, true);
    assert.equal(res.cancel, false);

    // Escape cancels
    res = model.handleDevicePickerKey(state, 'Escape');
    assert.equal(res.cancel, true);
    assert.equal(res.submit, false);

    // unknown keys are ignored
    assert.equal(model.handleDevicePickerKey(state, 'a').handled, false);

    // submitting phase blocks Space/Enter but still allows Escape
    const submitting = model.markDevicePickerSubmitting(state);
    assert.equal(model.handleDevicePickerKey(submitting, 'Enter').handled, false);
    assert.equal(model.handleDevicePickerKey(submitting, ' ').handled, false);
    assert.equal(model.handleDevicePickerKey(submitting, 'Escape').cancel, true);
  });

  it('CDK-R95-02e: DevicePickerModal.tsx — dialog a11y, listbox keyboard, Escape/backdrop cancel, Korean safe copy, no unsafe sinks', () => {
    const src = readTextLf('src/components/DevicePickerModal.tsx');
    assert.ok(src.includes('role="dialog"'));
    assert.ok(src.includes('aria-modal="true"'));
    assert.ok(src.includes('aria-labelledby="device-picker-title"'));
    assert.ok(src.includes('aria-describedby="device-picker-desc"'));
    assert.ok(src.includes('id="device-picker-title"'));
    assert.ok(src.includes('id="device-picker-desc"'));
    assert.ok(src.includes('tabIndex={-1}'));

    // shared a11y hooks: Tab trap + Escape cancel + focus restore, backdrop dismiss guard
    assert.ok(src.includes('useModalA11y(dialogRef, handleCancel, dialogOpen)'));
    assert.ok(src.includes('useBackdropDismiss(handleCancel'));

    // listbox pattern + roving tabindex + aria-selected
    assert.ok(src.includes('role="listbox"'));
    assert.ok(src.includes('role="option"'));
    assert.ok(src.includes('aria-selected={isSelected}'));
    assert.ok(src.includes('tabIndex={isActive ? 0 : -1}'));
    assert.ok(src.includes('onKeyDown={onListKeyDown}'));
    assert.ok(src.includes('handleDevicePickerKey(state, e.key)'));
    assert.ok(src.includes("e.nativeEvent.isComposing || e.keyCode === 229"), 'IME composition guard');

    // bridge usage: only onOpen / select / cancel via window.codockElectron.device.picker
    assert.ok(src.includes('window.codockElectron?.device?.picker'));
    assert.ok(src.includes('bridge.onOpen('));
    assert.ok(src.includes('bridge.select(requestId, deviceId)'));
    assert.ok(src.includes('bridge.cancel(request.requestId)'));
    assert.ok(src.includes('sanitizeDevicePickerOpenPayload(raw, Date.now())'), 'renderer re-sanitizes IPC payloads');

    // Korean copy + status semantics
    for (const text of ['연결 중…', '취소', '자동 취소', '시간 초과', '기기 선택 취소']) {
      assert.ok(src.includes(text), `missing Korean copy: ${text}`);
    }
    assert.ok(src.includes('role="alert"'));
    assert.ok(src.includes('role="timer"'));
    assert.ok(src.includes('aria-busy={submitting}'));
    assert.ok(src.includes('aria-label="기기 선택 취소"'));
    assert.ok(src.includes('devicePickerErrorForReason('));

    // defensive rendering: disabled while submitting, countdown closes the dialog
    assert.ok(src.includes('disabled={submitting}'));
    assert.ok(src.includes('disabled={!canSubmit}'));
    assert.ok(src.includes('pickerRemainingMs(activeExpiresAt, Date.now())'));
    assert.ok(src.includes('window.setTimeout('));

    // no unsafe sinks / no direct ipcRenderer access in the renderer
    assert.equal(/dangerouslySetInnerHTML/.test(src), false);
    assert.equal(/\beval\s*\(/.test(src), false);
    assert.equal(/new Function\s*\(/.test(src), false);
    assert.equal(/\.innerHTML\b/.test(src), false);
    assert.equal(/document\.write\s*\(/.test(src), false);
    assert.equal(/ipcRenderer/.test(src), false);
    assert.equal(/require\s*\(/.test(src), false);

    // model file is dependency-free (shared by electron main & renderer)
    const modelSrc = readTextLf('src/components/devicePickerModel.ts');
    assert.equal(/from ['"]electron['"]/.test(modelSrc), false);
    assert.equal(/from ['"]node:/.test(modelSrc), false);
    assert.equal(/from ['"]\.\.\//.test(modelSrc), false);
    assert.equal(/from ['"]\.\//.test(modelSrc), false);
  });

  it('CDK-R95-02f: App mounts DevicePickerModal, types expose the picker bridge, and studio.css has responsive modal styles', () => {
    const appSrc = readTextLf('src/App.tsx');
    assert.ok(appSrc.includes("import { DevicePickerModal } from './components/DevicePickerModal';"));
    const mounts = appSrc.match(/<DevicePickerModal \/>/g) || [];
    assert.ok(mounts.length >= 2, `DevicePickerModal must mount in home + studio returns (found ${mounts.length})`);

    const typesSrc = readTextLf('src/types/project.ts');
    assert.match(typesSrc, /export interface CodockDevicePickerAPI \{[\s\S]*?onOpen\(cb: \(payload: DevicePickerOpenPayload\) => void\): \(\) => void;[\s\S]*?select\(requestId: string, deviceId: string\): Promise<DevicePickerSelectionResult>;[\s\S]*?cancel\(requestId: string\): Promise<DevicePickerSelectionResult>;[\s\S]*?\}/);
    assert.match(typesSrc, /device\?: \{\s*picker: CodockDevicePickerAPI;\s*\};/);

    const css = readTextLf('src/styles/studio.css');
    for (const cls of [
      '.device-picker-backdrop',
      '.device-picker-modal',
      '.device-picker-header',
      '.device-picker-kind-icon',
      '.device-picker-list',
      '.device-picker-option',
      '.device-picker-option.is-selected',
      '.device-picker-empty',
      '.device-picker-error',
      '.device-picker-footer',
      '.device-picker-countdown',
      '.device-picker-actions',
      '.device-picker-spin',
    ]) {
      assert.ok(css.includes(cls), `studio.css missing ${cls}`);
    }
    const mobileBlock = css.match(/@media \(max-width: 640px\) \{([\s\S]*?)\n\}/);
    assert.ok(mobileBlock, 'mobile breakpoint must exist');
    assert.ok(mobileBlock[1].includes('.device-picker-modal'));
    assert.ok(mobileBlock[1].includes('.device-picker-footer'));
    assert.ok(mobileBlock[1].includes('.device-picker-actions .btn'));

    // tsconfig.electron includes the shared model so Node tests can require the built JS.
    const electronTsconfig = JSON.parse(readTextLf('tsconfig.electron.json'));
    assert.ok(electronTsconfig.include.includes('src/components/devicePickerModel.ts'));
  });

  it('CDK-R95-02g: preload bridge behaves exactly as exposed (only device:pickerOpen/Select/Cancel; args coerced to strings; unsubscribe works)', () => {
    const pre = loadPreloadWithMockElectron();
    assert.equal(pre.exposed.length, 1);
    assert.equal(pre.exposed[0].key, 'codockElectron');
    const api = pre.api;
    assert.equal(api.isElectron, true);
    assert.equal(typeof api.device, 'object');
    assert.equal(typeof api.device.picker.onOpen, 'function');
    assert.equal(typeof api.device.picker.select, 'function');
    assert.equal(typeof api.device.picker.cancel, 'function');
    // existing API groups remain untouched
    for (const group of ['windowControls', 'preview', 'workspace', 'export', 'mcp', 'cli']) {
      assert.equal(typeof api[group], 'object', `existing API group ${group} must remain`);
    }

    // onOpen subscription + unsubscribe
    const received = [];
    const unsubscribe = api.device.picker.onOpen((payload) => received.push(payload));
    const payload = samplePayload();
    assert.equal(pre.emitToRenderer('device:pickerOpen', payload), 1);
    assert.deepEqual(received, [payload]);
    assert.equal(typeof unsubscribe, 'function');
    unsubscribe();
    assert.equal(pre.emitToRenderer('device:pickerOpen', payload), 0, 'unsubscribe removes the listener');
    assert.deepEqual(received, [payload]);

    // non-function callback is ignored
    assert.equal(typeof api.device.picker.onOpen(null), 'function');
    assert.equal(typeof api.device.picker.onOpen(undefined), 'function');
    assert.equal(pre.emitToRenderer('device:pickerOpen', payload), 0);

    // select / cancel invoke the exact channels and coerce non-strings to ''
    api.device.picker.select('dp-0123456789abcdef', 'port-a');
    api.device.picker.select(123, { evil: true });
    api.device.picker.cancel('dp-0123456789abcdef');
    api.device.picker.cancel(null);
    assert.deepEqual(pre.invokes, [
      ['device:pickerSelect', 'dp-0123456789abcdef', 'port-a'],
      ['device:pickerSelect', '', ''],
      ['device:pickerCancel', 'dp-0123456789abcdef'],
      ['device:pickerCancel', ''],
    ]);

    // legacy channels still route through the same bridge
    api.preview.open({ meta: { id: 'x' } });
    api.windowControls.close();
    api.export.cancel('req-1');
    assert.deepEqual(pre.invokes.slice(4), [
      ['preview:open', { meta: { id: 'x' } }],
      ['window-controls', 'close'],
      ['export:cancel', 'req-1'],
    ]);

    // the preload only references the three device picker channels
    const preloadSrc = readTextLf('electron/preload.ts');
    const deviceChannels = [...preloadSrc.matchAll(/'(device:picker[A-Za-z]*)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(deviceChannels)].sort(), [
      'device:pickerCancel',
      'device:pickerOpen',
      'device:pickerSelect',
    ]);
    assert.equal(preloadSrc.includes("if (typeof cb !== 'function') return () => {};"), true);
    assert.equal(preloadSrc.includes('=> ipcRenderer.removeListener('), false);
  });

  it('CDK-R95-02h: modified sources are LF-clean after newline normalization and keep no secrets/emails', () => {
    const modified = [
      'electron/devicePicker.ts',
      'electron/devicePermissions.ts',
      'electron/main.ts',
      'electron/preload.ts',
      'src/components/devicePickerModel.ts',
      'src/components/DevicePickerModal.tsx',
      'src/types/project.ts',
      'src/styles/studio.css',
      'src/App.tsx',
      'tsconfig.electron.json',
      'tests/codock-round95-electron-device-picker.test.mjs',
    ];
    for (const rel of modified) {
      const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(LF(raw).includes('\r'), false, `${rel} must normalize to clean LF`);
      assert.equal(/[\u2028\u2029]/.test(raw), false, `${rel} must not contain JS line separators`);
    }
    for (const rel of ['electron/devicePicker.ts', 'src/components/devicePickerModel.ts', 'src/components/DevicePickerModal.tsx']) {
      const text = readTextLf(rel);
      assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(text), false, `${rel} must not contain email addresses`);
      assert.equal(/ghp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}/.test(text), false, `${rel} must not contain tokens`);
    }
    assert.equal(DEFAULT_DEVICE_PICKER_TIMEOUT_MS, 30000);
  });
});
