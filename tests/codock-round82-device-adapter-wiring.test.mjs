import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEVICE_DIR = path.join('src', 'services', 'device');
const WIRING_REL = path.join(DEVICE_DIR, 'studio-device-wiring.mjs');
const WIRING_DTS_REL = path.join(DEVICE_DIR, 'studio-device-wiring.d.mts');
const BRIDGE_REL = path.join(DEVICE_DIR, 'codock-device-bridge.mjs');
const ADAPTER_REL = path.join(DEVICE_DIR, 'codock-studio-device-adapter.mjs');
const TEST_REL = path.join('tests', 'codock-round82-device-adapter-wiring.test.mjs');

// Track 20 deliverables (release bundle) — companion patch copies these bytes verbatim.
const ADAPTER_SHA256 = '441ddbaed93034be70acb2391f01f5475f4c6ec9c416205532124de8f946c099';
const BRIDGE_SHA256 = '08696dff418d40df64f277c79e51abc4737c30a956dc6982053662c61e2b9bb5';

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

// Text sources are LF in git but checked out with CRLF on Windows (core.autocrlf=true),
// so hash the LF-normalized UTF-8 bytes to keep the pin identical on every OS.
function sha256TextLf(relPath) {
  return crypto.createHash('sha256').update(readLf(relPath), 'utf8').digest('hex');
}

const wiring = await import(pathToFileURL(path.join(ROOT, WIRING_REL)).href);
const bridgeModule = await import(pathToFileURL(path.join(ROOT, BRIDGE_REL)).href);
const adapterModule = await import(pathToFileURL(path.join(ROOT, ADAPTER_REL)).href);

function makeBridge() {
  return new bridgeModule.DeviceBridge({ rateLimit: { capacity: 500, refillPerSecond: 500 } });
}

const sampleExtension = {
  manifest: {
    id: 'hw-microbit',
    name: 'Microbit HW',
    blocks: [
      { type: 'ext_mb_icon', irHint: { requiresPermission: ['device.ble'] } },
      { type: 'ext_mb_serial', irHint: { requiresPermission: ['device.serial'] } },
    ],
  },
};
const plainExtension = {
  manifest: { id: 'plain', name: 'Plain Ext', blocks: [{ type: 'ext_plain', irHint: {} }] },
};

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(predicate, timeoutMs = 500) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitUntil timeout');
    await wait(5);
  }
}

async function connectMicrobit(adapter) {
  adapter.grantPermission('device.ble');
  const transport = new bridgeModule.MockTransport({ board: 'microbit', kind: 'ble' });
  let disconnectCalls = 0;
  const originalDisconnect = transport.disconnect.bind(transport);
  transport.disconnect = (...args) => {
    disconnectCalls += 1;
    return originalDisconnect(...args);
  };
  const result = await adapter.connect('microbit', { transport });
  return { transport, result, get disconnectCalls() { return disconnectCalls; } };
}

beforeEach(() => {
  wiring.clearStudioDeviceBridge();
});

describe('Round 82 — Track 25 device adapter wiring (opt-in) · module contract', () => {
  it('CDK-WIRE-01a: bridge/adapter are exact zero-dep copies of track 20 deliverables and wiring exports the opt-in surface', () => {
    assert.equal(sha256TextLf(ADAPTER_REL), ADAPTER_SHA256);
    assert.equal(sha256TextLf(BRIDGE_REL), BRIDGE_SHA256);
    assert.equal(adapterModule.ADAPTER_VERSION, '1.0.1');
    assert.equal(adapterModule.ADAPTER_PROTOCOL, 'codock-device-v1');
    assert.equal(bridgeModule.BRIDGE_PROTOCOL, 'codock-device-v1');
    assert.equal(wiring.DEVICE_WIRING_PROTOCOL, 'codock-device-wiring-v1');
    for (const name of [
      'injectStudioDeviceBridge',
      'clearStudioDeviceBridge',
      'isStudioDeviceBridgeInjected',
      'getStudioDeviceAdapter',
      'subscribeStudioDeviceWiring',
      'syncStudioDeviceMode',
      'beginStudioDeviceRun',
      'injectStudioDeviceProxyScript',
      'bindStudioDeviceRun',
      'collectStudioDevicePermissionBadges',
      'applyStudioDevicePermissionBadges',
    ]) {
      assert.equal(typeof wiring[name], 'function', `${name} must be exported`);
    }
    assert.ok(fs.existsSync(path.join(ROOT, WIRING_DTS_REL)), 'type declaration file must exist');
    // wiring statically imports only the adapter; adapter/bridge stay zero-dep.
    const wiringSrc = readLf(WIRING_REL);
    const importLines = wiringSrc.split('\n').filter((line) => line.startsWith('import '));
    assert.equal(importLines.length, 1);
    assert.match(wiringSrc, /^\} from '\.\/codock-studio-device-adapter\.mjs';$/m);
    for (const rel of [ADAPTER_REL, BRIDGE_REL]) {
      const src = readLf(rel);
      assert.equal(src.split('\n').filter((line) => line.startsWith('import ')).length, 0);
      assert.doesNotMatch(src, /\brequire\s*\(/);
    }
  });

  it('CDK-WIRE-01b: new wiring source/declaration/test files contain no lookbehind, empty catch, dynamic code execution, secrets or emails', () => {
    for (const rel of [WIRING_REL, WIRING_DTS_REL, TEST_REL]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not contain regex lookbehind`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel} must not call new Function`);
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel} must not call eval`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel} must not embed emails`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel} must not embed secrets`);
    }
  });

  it('CDK-WIRE-01c: with no bridge injected every hook is a no-op (existing studio behavior preserved)', () => {
    assert.equal(wiring.isStudioDeviceBridgeInjected(), false);
    assert.equal(wiring.getStudioDeviceAdapter(), null);
    assert.equal(wiring.syncStudioDeviceMode('flutter'), null);
    assert.equal(wiring.beginStudioDeviceRun(), null);
    assert.equal(wiring.collectStudioDevicePermissionBadges([sampleExtension]), null);
    const toolbox = { kind: 'categoryToolbox', contents: [{ kind: 'category', name: 'Microbit HW', contents: [] }] };
    assert.equal(wiring.applyStudioDevicePermissionBadges(toolbox, null), toolbox);
    assert.equal(wiring.applyStudioDevicePermissionBadges(toolbox, undefined), toolbox);
    const cleanup = wiring.bindStudioDeviceRun(null);
    assert.equal(typeof cleanup, 'function');
    cleanup();
    assert.equal(wiring.injectStudioDeviceProxyScript('<html><body>x</body></html>', ''), '<html><body>x</body></html>');
    assert.equal(wiring.injectStudioDeviceProxyScript(null, 'cdk-run-1'), null);
  });

  it('CDK-WIRE-01d: App.tsx wires the hooks opt-in (studio mode sync · run session · popup binding) and never imports the bridge', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /import \{\n  beginStudioDeviceRun,\n[\s\S]*?\} from '\.\/services\/device\/studio-device-wiring\.mjs';/);
    assert.doesNotMatch(app, /codock-device-bridge\.mjs/, 'App must not import the bridge directly (opt-in injection only)');
    // window.codockDeviceBridge opt-in hook
    assert.match(app, /const bridge = \(window as unknown as \{ codockDeviceBridge\?: unknown \}\)\.codockDeviceBridge;/);
    assert.match(app, /if \(!bridge\) return;\n    injectStudioDeviceBridge\(bridge, \{ studioMode \}\);/);
    // handleStudioModeChange → adapter.setStudioMode (non-destructive) after setStudioPrefs
    const changeIdx = app.indexOf('const handleStudioModeChange = useCallback(');
    assert.ok(changeIdx > 0);
    const changeSlice = app.slice(changeIdx, changeIdx + 700);
    assert.match(changeSlice, /setStudioPrefs\(\(prev\) => \(\{ \.\.\.prev, studioMode: normalized \}\)\);\n      \/\/ Round 82 \(Track 25\): keep the device session across studio switches \(no-op when no bridge injected\)\.\n      syncStudioDeviceMode\(normalized\);/);
    const revertIdx = app.indexOf('const handleRevertStudioMode = useCallback(');
    assert.ok(revertIdx > 0);
    assert.match(app.slice(revertIdx, revertIdx + 400), /syncStudioDeviceMode\(previousMode\);/);
    // handleRunPopup → beginStudioDeviceRun (browser popup only; Electron preview untouched) → proxy script → bind → abort
    const runIdx = app.indexOf('const handleRunPopup = async () => {');
    const runEnd = app.indexOf('const handleJumpToCode = useCallback(', runIdx);
    assert.ok(runIdx > 0 && runEnd > runIdx);
    const runSlice = app.slice(runIdx, runEnd);
    assert.match(runSlice, /const deviceRun = window\.codockElectron\?\.preview \? null : beginStudioDeviceRun\(\);/);
    assert.match(runSlice, /if \(deviceRun\) html = injectStudioDeviceProxyScript\(html, deviceRun\.runId\);/);
    assert.match(runSlice, /if \(rendered && deviceRun\) \{\n        bindStudioDeviceRun\(deviceRun, \{ popup \}\);\n      \} else if \(deviceRun\) \{\n        deviceRun\.abort\(\);\n      \}/);
    assert.match(runSlice, /if \(deviceRun\) deviceRun\.abort\(\);\n        return;/);
    assert.match(runSlice, /if \(deviceRun\) deviceRun\.abort\(\);\n      try \{/);
    // Both BlocklyWorkspace instances get the opt-in badge prop right after studioMode (R79 regex adjacency kept).
    const wsPropMatches = app.match(/sdkExtensions=\{project\.sdkExtensions \?\? \[\]\}\n\s+studioMode=\{studioMode\}\n\s+devicePermissionBadges=\{devicePermissionBadges\}/g) ?? [];
    assert.equal(wsPropMatches.length, 2, 'both BlocklyWorkspace instances must receive devicePermissionBadges');
  });

  it('CDK-WIRE-01e: BlocklyWorkspace hook is opt-in and preserves the R79/R80/R81 toolbox literals', () => {
    const ws = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(ws, /ws\.updateToolbox\(getCodockToolbox\(projectKind, sdkExtensions\)\);/);
    assert.match(ws, /ws\.updateToolbox\(getCodockToolbox\(projectKind, sdkExtensions, studioMode\)\);/);
    assert.match(ws, /toolbox: getCodockToolbox\(projectKind, sdkExtensions\),/);
    assert.match(ws, /devicePermissionBadges\?: Record<string, string> \| null;/);
    assert.match(ws, /devicePermissionBadges = null,/);
    assert.match(ws, /if \(!devicePermissionBadges \|\| !devicePermissionBadgeKey \|\| devicePermissionBadgeKey === '\{\}'\) return;/);
    assert.match(ws, /ws\.updateToolbox\(applyStudioDevicePermissionBadges\(baseToolbox, devicePermissionBadges\)\);/);
  });
});

describe('Round 82 — Track 25 device adapter wiring · injection & studio mode', () => {
  it('CDK-WIRE-02a: inject creates the adapter, notifies wiring subscribers on permission events, and clear disposes/resets', () => {
    let notifications = 0;
    const unsubscribe = wiring.subscribeStudioDeviceWiring(() => { notifications += 1; });
    const adapter = wiring.injectStudioDeviceBridge(makeBridge(), { studioMode: 'web' });
    assert.equal(wiring.isStudioDeviceBridgeInjected(), true);
    assert.equal(wiring.getStudioDeviceAdapter(), adapter);
    assert.equal(adapter.studioMode, 'web');
    assert.ok(notifications >= 1);
    const before = notifications;
    adapter.grantPermission('device.ble');
    assert.ok(notifications > before, 'permission event must notify wiring subscribers');
    unsubscribe();
    wiring.clearStudioDeviceBridge();
    assert.equal(wiring.isStudioDeviceBridgeInjected(), false);
    assert.equal(wiring.getStudioDeviceAdapter(), null);
  });

  it('CDK-WIRE-02b: failed injection (missing bridge methods) throws before touching the existing adapter', () => {
    const adapter = wiring.injectStudioDeviceBridge(makeBridge());
    assert.throws(() => wiring.injectStudioDeviceBridge({}), (err) => err instanceof TypeError);
    assert.equal(wiring.isStudioDeviceBridgeInjected(), true);
    assert.equal(wiring.getStudioDeviceAdapter(), adapter);
  });

  it('CDK-WIRE-02c: syncStudioDeviceMode normalizes aliases and reports changed/sessionPreserved', () => {
    const adapter = wiring.injectStudioDeviceBridge(makeBridge(), { studioMode: 'web' });
    const first = wiring.syncStudioDeviceMode('dart');
    assert.equal(first.from, 'web');
    assert.equal(first.to, 'flutter');
    assert.equal(first.changed, true);
    assert.equal(first.sessionPreserved, true);
    assert.equal(adapter.studioMode, 'flutter');
    const second = wiring.syncStudioDeviceMode('flutter');
    assert.equal(second.changed, false);
    assert.equal(second.sessionPreserved, true);
    const third = wiring.syncStudioDeviceMode('react');
    assert.equal(third.to, 'web');
    assert.equal(third.changed, true);
  });

  it('CDK-WIRE-02d: studio switch keeps the live board connection, permissions and sessionId (non-destructive)', async () => {
    const adapter = wiring.injectStudioDeviceBridge(makeBridge(), { studioMode: 'web' });
    const connection = await connectMicrobit(adapter);
    assert.equal(connection.result.state, 'connected');
    assert.equal(adapter.getBoardStatus('microbit').state, 'connected');
    const switched = wiring.syncStudioDeviceMode('flutter');
    assert.equal(switched.changed, true);
    assert.equal(switched.sessionPreserved, true);
    assert.ok(switched.connectedBoards.includes('microbit'));
    assert.ok(switched.grantedPermissions.includes('device.ble'));
    assert.equal(adapter.getBoardStatus('microbit').state, 'connected');
    assert.equal(adapter.permissionState('device.ble'), 'granted');
    assert.equal(connection.disconnectCalls, 0, 'transport.disconnect must not be called on a studio switch');
    const back = wiring.syncStudioDeviceMode('web');
    assert.equal(back.sessionId, switched.sessionId);
    assert.equal(adapter.getBoardStatus('microbit').state, 'connected');
    await adapter.disconnect('microbit');
  });

  it('CDK-WIRE-02e: permission badges map prompt/granted/denied states and ignore extensions without device permissions', () => {
    const adapter = wiring.injectStudioDeviceBridge(makeBridge());
    assert.deepEqual(wiring.collectStudioDevicePermissionBadges([sampleExtension, plainExtension, null, 42]), {
      'Microbit HW': '권한 필요',
    });
    adapter.grantPermission('device.ble');
    assert.deepEqual(wiring.collectStudioDevicePermissionBadges([sampleExtension]), { 'Microbit HW': '권한 필요' });
    adapter.grantPermission('device.serial');
    assert.deepEqual(wiring.collectStudioDevicePermissionBadges([sampleExtension]), { 'Microbit HW': '권한 허용됨' });
    wiring.injectStudioDeviceBridge(makeBridge());
    wiring.getStudioDeviceAdapter().denyPermission('device.ble');
    assert.deepEqual(wiring.collectStudioDevicePermissionBadges([sampleExtension]), { 'Microbit HW': '권한 거부됨' });
    const invalidOnly = {
      manifest: { id: 'bad', name: 'Bad Ext', blocks: [{ type: 'b', irHint: { requiresPermission: ['device.nope', 7, null] } }] },
    };
    assert.deepEqual(wiring.collectStudioDevicePermissionBadges([invalidOnly]), {});
  });

  it('CDK-WIRE-02f: applyStudioDevicePermissionBadges appends/replaces labels immutably', () => {
    const toolbox = {
      kind: 'categoryToolbox',
      contents: [
        { kind: 'category', name: 'Microbit HW', contents: [] },
        { kind: 'category', name: 'Plain Ext', contents: [] },
      ],
    };
    const badged = wiring.applyStudioDevicePermissionBadges(toolbox, { 'Microbit HW': '권한 필요' });
    assert.notEqual(badged, toolbox);
    assert.deepEqual(badged.contents.map((c) => c.name), ['Microbit HW · 권한 필요', 'Plain Ext']);
    assert.deepEqual(toolbox.contents.map((c) => c.name), ['Microbit HW', 'Plain Ext'], 'input toolbox must stay immutable');
    const reBadged = wiring.applyStudioDevicePermissionBadges(badged, { 'Microbit HW': '권한 허용됨' });
    assert.deepEqual(reBadged.contents.map((c) => c.name), ['Microbit HW · 권한 허용됨', 'Plain Ext']);
    assert.equal(wiring.applyStudioDevicePermissionBadges(toolbox, {}), toolbox);
    const noContents = { kind: 'categoryToolbox' };
    assert.equal(wiring.applyStudioDevicePermissionBadges(noContents, { 'Microbit HW': '권한 필요' }), noContents);
  });

  it('CDK-WIRE-02g: wiring listeners are isolated and unsubscribe stops notifications', () => {
    const errorsBefore = wiring.getStudioDeviceWiringListenerErrorCount();
    let calls = 0;
    const offBad = wiring.subscribeStudioDeviceWiring(() => { throw new Error('listener-boom'); });
    const offGood = wiring.subscribeStudioDeviceWiring(() => { calls += 1; });
    assert.doesNotThrow(() => wiring.injectStudioDeviceBridge(makeBridge()));
    assert.ok(calls >= 1);
    assert.equal(wiring.getStudioDeviceWiringListenerErrorCount(), errorsBefore + 1);
    offBad();
    offGood();
    const frozen = calls;
    wiring.getStudioDeviceAdapter().grantPermission('device.ble');
    assert.equal(calls, frozen);
  });
});

describe('Round 82 — Track 25 device adapter wiring · run session, proxy script & popup binding', () => {
  it('CDK-WIRE-03a: beginStudioDeviceRun returns an AbortController-backed client exposing the 24 device methods', () => {
    wiring.injectStudioDeviceBridge(makeBridge());
    const session = wiring.beginStudioDeviceRun();
    assert.ok(session);
    assert.match(session.runId, /^cdk-dev-\d+-[a-z0-9]+$/);
    assert.equal(session.runtime, session.client);
    assert.equal(session.aborted, false);
    assert.equal(session.controller.signal.aborted, false);
    assert.deepEqual(Object.keys(session.client.device).sort(), ['arduino', 'microbit', 'spikePrime']);
    const methodCount = Object.values(session.client.device).reduce((sum, group) => sum + Object.keys(group).length, 0);
    assert.equal(methodCount, 24);
    session.abort();
    assert.equal(session.aborted, true);
    assert.equal(session.controller.signal.aborted, true);
    session.abort();
    assert.equal(session.aborted, true);
  });

  it('CDK-WIRE-03b: the run client executes a board call through the injected bridge and rejects after abort', async () => {
    const adapter = wiring.injectStudioDeviceBridge(makeBridge());
    const connection = await connectMicrobit(adapter);
    const session = wiring.beginStudioDeviceRun();
    const value = await session.client.device.microbit.showIcon('HEART');
    assert.equal(value, undefined);
    session.abort();
    await assert.rejects(
      () => session.client.device.microbit.showIcon('HAPPY'),
      (err) => err && err.code === 'E_ABORTED',
    );
    assert.equal(connection.disconnectCalls, 0);
    await adapter.disconnect('microbit');
  });

  it('CDK-WIRE-03c: injectStudioDeviceProxyScript appends a run-scoped codock.device proxy before </body>', () => {
    const html = '<!DOCTYPE html><html><body><div id="app">hi</div></body></html>';
    const out = wiring.injectStudioDeviceProxyScript(html, 'cdk-run-test');
    assert.ok(out.startsWith(html.replace('</body></html>', '')));
    assert.ok(out.indexOf('data-codock-device-proxy="1"') < out.lastIndexOf('</body>'));
    assert.match(out, /var RUN_ID = "cdk-run-test";/);
    for (const method of ['showIcon', 'motorRunForDegrees', 'serialPrintln']) {
      assert.ok(out.includes(`"${method}"`), `${method} must be whitelisted in the proxy script`);
    }
    assert.equal(out.split('</script>').length - 1, 1);
    for (const badRunId of ['', 'bad id!', 'x'.repeat(65), null, 123]) {
      assert.equal(wiring.injectStudioDeviceProxyScript(html, badRunId), html);
    }
    const noBody = '<div>fragment</div>';
    const appended = wiring.injectStudioDeviceProxyScript(noBody, 'cdk-run-2');
    assert.ok(appended.startsWith(noBody));
    assert.ok(appended.includes('data-codock-device-proxy="1"'));
  });

  it('CDK-WIRE-03d: bindStudioDeviceRun dispatches whitelisted calls and replies with safe results/errors', async () => {
    const adapter = wiring.injectStudioDeviceBridge(makeBridge());
    await connectMicrobit(adapter);
    const session = wiring.beginStudioDeviceRun();
    const host = {
      listeners: [],
      addEventListener(type, listener) { if (type === 'message') this.listeners.push(listener); },
      removeEventListener(type, listener) { if (type === 'message') this.listeners = this.listeners.filter((l) => l !== listener); },
    };
    const source = { messages: [], postMessage(message) { this.messages.push(message); } };
    const cleanup = wiring.bindStudioDeviceRun(session, { hostWindow: host, pollMs: 0 });
    assert.equal(host.listeners.length, 1);
    const listener = host.listeners[0];

    listener({ data: { type: 'codock-device-call', runId: session.runId, id: 'c1', namespace: 'microbit', method: 'showIcon', args: ['HEART'] }, source });
    await waitUntil(() => source.messages.length === 1);
    assert.deepEqual(
      { type: source.messages[0].type, runId: source.messages[0].runId, id: source.messages[0].id, ok: source.messages[0].ok },
      { type: 'codock-device-result', runId: session.runId, id: 'c1', ok: true },
    );

    listener({ data: { type: 'codock-device-call', runId: session.runId, id: 'c2', namespace: 'microbit', method: 'notAMethod', args: [] }, source });
    listener({ data: { type: 'codock-device-call', runId: session.runId, id: 'c3', namespace: '__proto__', method: 'showIcon', args: [] }, source });
    listener({ data: { type: 'codock-device-call', runId: session.runId, id: 'c4', namespace: 'microbit', method: 'constructor', args: [] }, source });
    await waitUntil(() => source.messages.length === 4);
    const byId = new Map(source.messages.map((m) => [m.id, m]));
    assert.equal(byId.get('c2').ok, false);
    assert.equal(byId.get('c2').error.code, 'E_UNKNOWN_METHOD');
    assert.equal(byId.get('c3').ok, false);
    assert.equal(byId.get('c3').error.code, 'E_INVALID_REQUEST');
    assert.equal(byId.get('c4').ok, false);
    assert.equal(byId.get('c4').error.code, 'E_UNKNOWN_METHOD');

    // Wrong runId / wrong message type are ignored.
    listener({ data: { type: 'codock-device-call', runId: 'other-run', id: 'x', namespace: 'microbit', method: 'showIcon', args: [] }, source });
    listener({ data: { type: 'other', runId: session.runId, id: 'y', namespace: 'microbit', method: 'showIcon', args: [] }, source });
    await wait(15);
    assert.equal(source.messages.length, 4);

    // After abort, the bound listener still answers with E_ABORTED (if called before cleanup).
    session.abort();
    listener({ data: { type: 'codock-device-call', runId: session.runId, id: 'c5', namespace: 'microbit', method: 'showIcon', args: ['HEART'] }, source });
    assert.equal(source.messages.length, 5);
    assert.equal(source.messages[4].id, 'c5');
    assert.equal(source.messages[4].error.code, 'E_ABORTED');
    assert.equal(host.listeners.length, 0, 'abort must remove the message listener');
    cleanup();
    await adapter.disconnect('microbit');
  });

  it('CDK-WIRE-03e: bindStudioDeviceRun aborts on popup close and a newer run supersedes the previous binding', async () => {
    wiring.injectStudioDeviceBridge(makeBridge());
    const host = {
      listeners: [],
      addEventListener(type, listener) { if (type === 'message') this.listeners.push(listener); },
      removeEventListener(type, listener) { if (type === 'message') this.listeners = this.listeners.filter((l) => l !== listener); },
    };
    const popup = { closed: false };
    const session = wiring.beginStudioDeviceRun();
    const cleanup = wiring.bindStudioDeviceRun(session, { hostWindow: host, popup, pollMs: 5 });
    await wait(15);
    assert.equal(session.aborted, false);
    popup.closed = true;
    await waitUntil(() => session.aborted === true);
    await waitUntil(() => host.listeners.length === 0);
    cleanup();

    const sessionA = wiring.beginStudioDeviceRun();
    const cleanupA = wiring.bindStudioDeviceRun(sessionA, { hostWindow: host, popup: { closed: false }, pollMs: 0 });
    const sessionB = wiring.beginStudioDeviceRun();
    const cleanupB = wiring.bindStudioDeviceRun(sessionB, { hostWindow: host, popup: { closed: false }, pollMs: 0 });
    assert.equal(sessionA.aborted, true, 'starting a newer popup run must abort the previous session');
    assert.equal(sessionB.aborted, false);
    sessionB.abort();
    cleanupA();
    cleanupB();
    assert.equal(host.listeners.length, 0);
  });
});

describe('Round 82 — Track 25 device adapter wiring · immutable contracts', () => {
  it('CDK-WIRE-04a: CDK-R37-03 warn lines (134/402), fixture SHA-256 and package version stay unchanged', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.ok(lines[133].includes(expected), `line 134 must keep the OAuth transition warn: ${lines[133]}`);
    assert.ok(lines[401].includes(expected), `line 402 must keep the OAuth transition warn: ${lines[401]}`);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    assert.equal(JSON.parse(readLf('package.json')).version, '0.9.8');
  });

  it('CDK-WIRE-04b: wiring namespace/method whitelist matches the adapter contract 1:1 (24 methods)', () => {
    const contract = adapterModule.describeAdapterContract();
    assert.deepEqual(Object.keys(wiring.DEVICE_NAMESPACE_METHODS).sort(), ['arduino', 'microbit', 'spikePrime']);
    for (const board of contract.boards) {
      const namespace = contract.namespaces[board];
      assert.deepEqual([...wiring.DEVICE_NAMESPACE_METHODS[namespace]], [...contract.methods[board]]);
    }
    const all = Object.values(wiring.DEVICE_NAMESPACE_METHODS).flat();
    assert.equal(all.length, 24);
    assert.equal(new Set(all).size, 24);
    assert.deepEqual([...adapterModule.ADAPTER_PERMISSIONS], ['device.ble', 'device.serial', 'device.usb']);
  });
});
