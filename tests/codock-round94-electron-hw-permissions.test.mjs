// Round 94 (Track 64) — Electron mainWindow hardware permission whitelist (CDK-R94-01)
//
// Before this round electron/main.ts installed deny-all permission handlers on
// mainWindow.webContents.session, so `serial` / `usb` / `bluetooth` / `hid` could never be
// requested by the Codock Studio renderer (codock-device-v1 adapter needs device.serial,
// device.usb, device.ble). The patch adds electron/devicePermissions.ts and wires it into
// createMainWindow() only — the preview partition keeps deny-all handlers.
//
// Node 22 only (no Electron runtime): the compiled helper module is exercised directly and
// installMainWindowHardwarePermissions() runs against a structural mock BrowserWindow.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readTextLf = (relPath) => LF(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));

const devicePermissions = require(path.join(ROOT, 'dist-electron/electron/devicePermissions.js'));
const {
  HARDWARE_PERMISSION_WHITELIST,
  ADAPTER_TO_ELECTRON_PERMISSION,
  isAllowedHardwarePermission,
  isAllowedDeviceType,
  parseTrustedDevOrigin,
  normalizeAppOrigin,
  isTrustedHardwareUrl,
  trustedOriginOfUrl,
  isTrustedHardwareRequest,
  isTrustedDeviceOrigin,
  isHardwarePermissionGranted,
  deviceKeyOf,
  installMainWindowHardwarePermissions,
} = devicePermissions;

const PROD_DIST = path.join(ROOT, 'tests', 'fixtures');
const toFileUrl = (filePath) => pathToFileURL(filePath).href;
const DIST_INDEX_URL = toFileUrl(path.join(PROD_DIST, 'index.html'));
const DIST_APP_URL = toFileUrl(path.join(PROD_DIST, 'assets', 'app.js'));
const OUTSIDE_FILE_URL = toFileUrl(path.join(ROOT, 'package.json'));
const DEV_ORIGIN = 'http://localhost:5173';
const FILE_POLICY = { devServerUrl: null, prodDistDir: PROD_DIST, appOrigins: [] };
const DEV_POLICY = { devServerUrl: DEV_ORIGIN, prodDistDir: PROD_DIST, appOrigins: [] };
const APP_POLICY = { devServerUrl: null, prodDistDir: PROD_DIST, appOrigins: ['app://codock'] };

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

const foreignWebContents = { id: 'foreign' };

describe('CDK-R94-01 — Electron mainWindow hardware permission whitelist', () => {
  it('CDK-R94-01a: main.ts wires the whitelist on mainWindow only; preview + standalone exporter stay deny-all', () => {
    const mainSrc = readTextLf('electron/main.ts');
    const createMain = mainSrc.match(/function createMainWindow\(\): void \{([\s\S]*?)\n\}/);
    assert.ok(createMain, 'createMainWindow must exist');
    const mainBody = createMain[1];
    assert.match(mainBody, /installMainWindowHardwarePermissions\(mainWindow, \{/);
    assert.match(mainBody, /devServerUrl: getTrustedDevServerUrl\(\)/);
    assert.match(mainBody, /prodDistDir: PROD_DIST_DIR/);
    assert.match(mainBody, /appOrigins:\s*\[\]/);
    assert.doesNotMatch(
      mainBody,
      /mainWindow\.webContents\.session\.setPermissionRequestHandler\(\(_wc, _permission, callback\) => callback\(false\)\)/,
      'mainWindow must no longer blanket-deny hardware permissions'
    );
    assert.doesNotMatch(mainBody, /mainWindow\.webContents\.session\.setPermissionCheckHandler\(\(\) => false\)/);

    // Preview window partition keeps its deny-all handlers untouched.
    const previewIdx = mainSrc.indexOf('function openPreviewPopup(');
    assert.ok(previewIdx > 0);
    const previewBlock = mainSrc.slice(previewIdx);
    assert.match(previewBlock, /previewSession\.setPermissionRequestHandler\(\(_wc, _permission, callback\) => callback\(false\)\)/);
    assert.match(previewBlock, /previewSession\.setPermissionCheckHandler\(\(\) => false\)/);
    // The whitelist installer is never called from the preview path.
    assert.doesNotMatch(previewBlock, /installMainWindowHardwarePermissions/);

    // Exported standalone Electron apps stay deny-all.
    const exporterSrc = readTextLf('electron/exporters/electronExporter.ts');
    assert.match(exporterSrc, /win\.webContents\.session\.setPermissionRequestHandler\(\(_wc, _permission, cb\) => cb\(false\)\)/);
    assert.match(exporterSrc, /win\.webContents\.session\.setPermissionCheckHandler\(\(\) => false\)/);

    // No unconditional device grant or auto-select-first anywhere in electron/.
    const deviceSrc = readTextLf('electron/devicePermissions.ts');
    assert.doesNotMatch(deviceSrc, /setDevicePermissionHandler\(\(\)\s*=>\s*true\)/);
    assert.doesNotMatch(deviceSrc, /setPermissionCheckHandler\(\(\)\s*=>\s*true\)/);
    assert.doesNotMatch(deviceSrc, /setPermissionRequestHandler\(\([^)]*\)\s*=>\s*callback\(true\)\)/);
  });

  it('CDK-R94-01b: permission whitelist is exactly serial / usb / bluetooth / hid', () => {
    assert.deepEqual([...HARDWARE_PERMISSION_WHITELIST], ['serial', 'usb', 'bluetooth', 'hid']);
    assert.equal(Object.isFrozen(HARDWARE_PERMISSION_WHITELIST), true);
    for (const ok of ['serial', 'usb', 'bluetooth', 'hid']) {
      assert.equal(isAllowedHardwarePermission(ok), true, `${ok} must be whitelisted`);
    }
    for (const bad of [
      'geolocation',
      'media',
      'notifications',
      'clipboard-read',
      'clipboard-sanitized-write',
      'fullscreen',
      'midi',
      'midiSysex',
      'openExternal',
      'pointerLock',
      'storage-access',
      'top-level-storage-access',
      'display-capture',
      'speaker-selection',
      'window-management',
      'fileSystem',
      'keyboardLock',
      'idle-detection',
      'mediaKeySystem',
      'unknown',
      'SERIAL',
      ' serial',
      'serial ',
      '',
      null,
      undefined,
      1,
      {},
    ]) {
      assert.equal(isAllowedHardwarePermission(bad), false, `must reject ${String(bad)}`);
    }
    for (const okType of ['serial', 'usb', 'hid']) assert.equal(isAllowedDeviceType(okType), true);
    assert.equal(isAllowedDeviceType('bluetooth'), false, 'Electron device-permission deviceType is hid|serial|usb only');
    assert.equal(isAllowedDeviceType('geolocation'), false);
  });

  it('CDK-R94-01c: trusted app origins pass; external, opaque and path-escape origins are rejected', () => {
    // dev origin parsing is loopback-only and rejects credentials
    assert.equal(parseTrustedDevOrigin('http://localhost:5173'), 'http://localhost:5173');
    assert.equal(parseTrustedDevOrigin('https://127.0.0.1:8443/some/path'), 'https://127.0.0.1:8443');
    assert.equal(parseTrustedDevOrigin('http://[::1]:5173/'), 'http://[::1]:5173');
    for (const bad of [
      'http://localhost.evil.com:5173',
      'https://evil.com',
      'http://user:pass@localhost:5173',
      'http://user@localhost:5173',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://localhost:5173',
      'http://127.0.0.1.evil.com',
      '',
      null,
      undefined,
    ]) {
      assert.equal(parseTrustedDevOrigin(bad), null, `dev origin must reject ${String(bad)}`);
    }

    // app:// origin normalization
    assert.equal(normalizeAppOrigin('app://codock'), 'app://codock');
    assert.equal(normalizeAppOrigin('app://Codock/index.html'), 'app://codock');
    assert.equal(normalizeAppOrigin('app://user@codock'), null);
    assert.equal(normalizeAppOrigin('https://codock'), null);
    assert.equal(normalizeAppOrigin('app://'), null);
    assert.equal(normalizeAppOrigin('app://codock/path?x=1'), 'app://codock');

    // file:// inside prodDistDir
    assert.equal(isTrustedHardwareUrl(DIST_INDEX_URL, FILE_POLICY), true);
    assert.equal(isTrustedHardwareUrl(DIST_APP_URL, FILE_POLICY), true);
    assert.equal(isTrustedHardwareUrl(OUTSIDE_FILE_URL, FILE_POLICY), false);
    assert.equal(isTrustedHardwareUrl(`${toFileUrl(PROD_DIST)}/../package.json`, FILE_POLICY), false);
    assert.equal(isTrustedHardwareUrl('file:///etc/passwd', FILE_POLICY), false);
    assert.equal(isTrustedHardwareUrl('file://', FILE_POLICY), false);

    // dev loopback origin — only when the policy carries it (non-packaged)
    assert.equal(isTrustedHardwareUrl(`${DEV_ORIGIN}/`, DEV_POLICY), true);
    assert.equal(isTrustedHardwareUrl(`${DEV_ORIGIN}/index.html`, DEV_POLICY), true);
    assert.equal(isTrustedHardwareUrl('http://127.0.0.1:5173/', DEV_POLICY), false, 'different loopback host is a different origin');
    assert.equal(isTrustedHardwareUrl(`${DEV_ORIGIN}/`, FILE_POLICY), false, 'packaged policy has no dev server');
    assert.equal(isTrustedHardwareUrl('https://evil.com/', DEV_POLICY), false);
    assert.equal(isTrustedHardwareUrl('http://localhost.evil.com:5173/', DEV_POLICY), false);
    assert.equal(isTrustedHardwareUrl(`http://user@localhost:5173/`, DEV_POLICY), false);

    // app:// is only accepted when explicitly registered in policy.appOrigins
    assert.equal(isTrustedHardwareUrl('app://codock/index.html', APP_POLICY), true);
    assert.equal(isTrustedHardwareUrl('app://codock', APP_POLICY), true);
    assert.equal(isTrustedHardwareUrl('app://codock/index.html', FILE_POLICY), false);
    assert.equal(isTrustedHardwareUrl('app://codock.evil/index.html', APP_POLICY), false);
    assert.equal(isTrustedHardwareUrl('https://codock/index.html', APP_POLICY), false);

    // opaque / non-URL values
    for (const bad of ['', 'null', 'about:blank', 'data:text/html,hi', 'blob:file:///x', 'not a url', null, undefined, 42]) {
      assert.equal(isTrustedHardwareUrl(bad, APP_POLICY), false, `must reject ${String(bad)}`);
    }

    assert.equal(trustedOriginOfUrl(DIST_INDEX_URL, FILE_POLICY), 'file://');
    assert.equal(trustedOriginOfUrl(`${DEV_ORIGIN}/index.html`, DEV_POLICY), DEV_ORIGIN);
    assert.equal(trustedOriginOfUrl('app://codock/index.html', APP_POLICY), 'app://codock');
    assert.equal(trustedOriginOfUrl('https://evil.com/', DEV_POLICY), null);
  });

  it('CDK-R94-01d: request context pairs URL and origin strictly; origin-only fallback rejects opaque origins', () => {
    // full URL + consistent origin → allowed
    assert.equal(isTrustedHardwareRequest({ url: DIST_INDEX_URL, origin: 'file://', policy: FILE_POLICY }), true);
    assert.equal(isTrustedHardwareRequest({ url: DIST_INDEX_URL, origin: 'null', policy: FILE_POLICY }), true);
    assert.equal(isTrustedHardwareRequest({ url: `${DEV_ORIGIN}/index.html`, origin: DEV_ORIGIN, policy: DEV_POLICY }), true);
    assert.equal(isTrustedHardwareRequest({ url: 'app://codock/index.html', origin: 'app://codock', policy: APP_POLICY }), true);
    // URL trusted but origin contradicts it → rejected
    assert.equal(isTrustedHardwareRequest({ url: DIST_INDEX_URL, origin: 'https://evil.com', policy: FILE_POLICY }), false);
    assert.equal(isTrustedHardwareRequest({ url: `${DEV_ORIGIN}/`, origin: 'https://evil.com', policy: DEV_POLICY }), false);
    assert.equal(isTrustedHardwareRequest({ url: 'app://codock/', origin: 'app://other', policy: APP_POLICY }), false);
    // external URL → rejected
    assert.equal(isTrustedHardwareRequest({ url: 'https://evil.com/', origin: 'https://evil.com', policy: DEV_POLICY }), false);
    assert.equal(isTrustedHardwareRequest({ url: OUTSIDE_FILE_URL, origin: 'file://', policy: FILE_POLICY }), false);
    // origin-only fallback: only exact dev / registered app origins, never file:// or null
    assert.equal(isTrustedHardwareRequest({ origin: DEV_ORIGIN, policy: DEV_POLICY }), true);
    assert.equal(isTrustedHardwareRequest({ origin: 'app://codock', policy: APP_POLICY }), true);
    assert.equal(isTrustedHardwareRequest({ origin: 'file://', policy: FILE_POLICY }), false);
    assert.equal(isTrustedHardwareRequest({ origin: 'null', policy: FILE_POLICY }), false);
    assert.equal(isTrustedHardwareRequest({ origin: '', policy: FILE_POLICY }), false);
    assert.equal(isTrustedHardwareRequest({ origin: 'https://evil.com', policy: DEV_POLICY }), false);
    assert.equal(isTrustedHardwareRequest({ origin: 'app://other', policy: APP_POLICY }), false);
    assert.equal(isTrustedHardwareRequest({ origin: undefined, policy: DEV_POLICY }), false);

    // device permission handler origin helper
    assert.equal(isTrustedDeviceOrigin('file://', FILE_POLICY), true);
    assert.equal(isTrustedDeviceOrigin('file:///', FILE_POLICY), true);
    assert.equal(isTrustedDeviceOrigin(DIST_INDEX_URL, FILE_POLICY), true);
    assert.equal(isTrustedDeviceOrigin(OUTSIDE_FILE_URL, FILE_POLICY), false);
    assert.equal(isTrustedDeviceOrigin(DEV_ORIGIN, DEV_POLICY), true);
    assert.equal(isTrustedDeviceOrigin('app://codock', APP_POLICY), true);
    assert.equal(isTrustedDeviceOrigin('https://evil.com', DEV_POLICY), false);
    assert.equal(isTrustedDeviceOrigin('null', FILE_POLICY), false);
    assert.equal(isTrustedDeviceOrigin('', FILE_POLICY), false);
    assert.equal(isTrustedDeviceOrigin(null, FILE_POLICY), false);

    // isHardwarePermissionGranted combines every gate
    assert.equal(
      isHardwarePermissionGranted({ permission: 'serial', isMainWindow: true, isMainFrame: true, url: DIST_INDEX_URL, origin: 'file://', policy: FILE_POLICY }),
      true
    );
    assert.equal(
      isHardwarePermissionGranted({ permission: 'serial', isMainWindow: false, isMainFrame: true, url: DIST_INDEX_URL, origin: 'file://', policy: FILE_POLICY }),
      false
    );
    assert.equal(
      isHardwarePermissionGranted({ permission: 'serial', isMainWindow: true, isMainFrame: false, url: DIST_INDEX_URL, origin: 'file://', policy: FILE_POLICY }),
      false
    );
    assert.equal(
      isHardwarePermissionGranted({ permission: 'serial', isMainWindow: true, isMainFrame: undefined, url: DIST_INDEX_URL, origin: 'file://', policy: FILE_POLICY }),
      false
    );
    assert.equal(
      isHardwarePermissionGranted({ permission: 'geolocation', isMainWindow: true, isMainFrame: true, url: DIST_INDEX_URL, origin: 'file://', policy: FILE_POLICY }),
      false
    );
  });

  it('CDK-R94-01e: installed handlers grant whitelisted hardware only to the trusted main window main frame', () => {
    const { win, wc, handlers, listeners } = makeMockWindow({ url: DIST_INDEX_URL });
    const decisions = [];
    const installed = installMainWindowHardwarePermissions(win, {
      policy: FILE_POLICY,
      onDecision: (d) => decisions.push(d),
    });
    assert.equal(typeof handlers.request, 'function');
    assert.equal(typeof handlers.check, 'function');
    assert.equal(typeof handlers.device, 'function');
    for (const evt of ['select-serial-port', 'select-usb-device', 'select-hid-device', 'select-bluetooth-device']) {
      assert.equal(typeof listeners.get(evt), 'function', `${evt} listener must be installed`);
    }

    for (const permission of ['serial', 'usb', 'bluetooth', 'hid']) {
      const details = { isMainFrame: true, requestingUrl: DIST_INDEX_URL };
      assert.equal(handlers.check(wc, permission, 'file://', details), true, `${permission} check must pass for dist file`);
      let granted = null;
      handlers.request(wc, permission, (g) => (granted = g), details);
      assert.equal(granted, true, `${permission} request must pass for dist file`);
    }

    // every other permission is denied
    for (const permission of ['geolocation', 'media', 'notifications', 'clipboard-read', 'fullscreen', 'openExternal', 'midi', 'unknown']) {
      assert.equal(handlers.check(wc, permission, 'file://', { isMainFrame: true, requestingUrl: DIST_INDEX_URL }), false, `${permission} check must be denied`);
      let granted = null;
      handlers.request(wc, permission, (g) => (granted = g), { isMainFrame: true, requestingUrl: DIST_INDEX_URL });
      assert.equal(granted, false, `${permission} request must be denied`);
    }

    // external origin / outside file / missing URL / mismatched origin are denied
    const deniedCases = [
      { isMainFrame: true, requestingUrl: 'https://evil.com/' },
      { isMainFrame: true, requestingUrl: 'https://evil.com/', requestingOrigin: 'https://evil.com' },
      { isMainFrame: true, requestingUrl: OUTSIDE_FILE_URL },
      { isMainFrame: true },
      { isMainFrame: false, requestingUrl: DIST_INDEX_URL },
      { requestingUrl: DIST_INDEX_URL },
      { isMainFrame: true, requestingUrl: DIST_INDEX_URL, requestingOrigin: 'https://evil.com' },
    ];
    for (const d of deniedCases) {
      assert.equal(handlers.check(wc, 'serial', d.requestingOrigin ?? 'file://', d), false, `check deny ${JSON.stringify(d)}`);
      let granted = null;
      handlers.request(wc, 'serial', (g) => (granted = g), d);
      assert.equal(granted, false, `request deny ${JSON.stringify(d)}`);
    }

    // foreign webContents (e.g. any other window on the same session) is denied even from trusted URLs
    assert.equal(handlers.check(foreignWebContents, 'serial', 'file://', { isMainFrame: true, requestingUrl: DIST_INDEX_URL }), false);
    let foreignGrant = null;
    handlers.request(foreignWebContents, 'serial', (g) => (foreignGrant = g), { isMainFrame: true, requestingUrl: DIST_INDEX_URL });
    assert.equal(foreignGrant, false);
    assert.equal(handlers.check(null, 'serial', 'file://', { isMainFrame: true, requestingUrl: DIST_INDEX_URL }), false);

    // dev server policy: exact loopback origin only
    const dev = makeMockWindow({ url: `${DEV_ORIGIN}/index.html` });
    installMainWindowHardwarePermissions(dev.win, { policy: DEV_POLICY });
    assert.equal(dev.handlers.check(dev.wc, 'serial', DEV_ORIGIN, { isMainFrame: true, requestingUrl: `${DEV_ORIGIN}/index.html` }), true);
    assert.equal(dev.handlers.check(dev.wc, 'serial', 'https://evil.com', { isMainFrame: true, requestingUrl: 'https://evil.com/' }), false);
    assert.equal(dev.handlers.check(dev.wc, 'serial', 'http://127.0.0.1:5173', { isMainFrame: true, requestingUrl: 'http://127.0.0.1:5173/' }), false);
    // packaged (no dev server) rejects the dev origin even when URL matches
    const packaged = makeMockWindow({ url: `${DEV_ORIGIN}/index.html` });
    installMainWindowHardwarePermissions(packaged.win, { policy: FILE_POLICY });
    assert.equal(packaged.handlers.check(packaged.wc, 'serial', DEV_ORIGIN, { isMainFrame: true, requestingUrl: `${DEV_ORIGIN}/index.html` }), false);

    // app:// policy: only registered app origin
    const app = makeMockWindow({ url: 'app://codock/index.html' });
    installMainWindowHardwarePermissions(app.win, { policy: APP_POLICY });
    assert.equal(app.handlers.check(app.wc, 'bluetooth', 'app://codock', { isMainFrame: true, requestingUrl: 'app://codock/index.html' }), true);
    assert.equal(app.handlers.check(app.wc, 'bluetooth', 'app://other', { isMainFrame: true, requestingUrl: 'app://other/index.html' }), false);

    // after the window is destroyed the handlers fail closed
    const closed = makeMockWindow({ url: DIST_INDEX_URL, destroyed: true });
    installMainWindowHardwarePermissions(closed.win, { policy: FILE_POLICY });
    assert.equal(closed.handlers.check(closed.wc, 'serial', 'file://', { isMainFrame: true, requestingUrl: DIST_INDEX_URL }), false);

    // decisions never carry raw device objects or URLs
    for (const d of decisions) {
      assert.deepEqual(Object.keys(d).sort(), ['allowed', 'permission', 'reason', 'stage']);
      for (const value of Object.values(d)) assert.ok(['string', 'boolean'].includes(typeof value));
    }
    installed.dispose();
  });

  it('CDK-R94-01f: device selection is fail-closed (preventDefault always, callback always called once) and allowlists picked devices only', () => {
    const { win, wc, handlers, listeners, mainFrame } = makeMockWindow({ url: DIST_INDEX_URL });
    const decisions = [];
    const installed = installMainWindowHardwarePermissions(win, {
      policy: FILE_POLICY,
      onDecision: (d) => decisions.push(d),
    });
    const onSerial = listeners.get('select-serial-port');
    const ports = [
      { portId: 'port-a', portName: 'COM3' },
      { portId: 'port-b', portName: 'COM4' },
    ];

    // 1) No picker wired → preventDefault + immediate cancel ('') → no dangling requestPort()
    {
      const evt = makeEvent();
      const calls = [];
      onSerial(evt, ports, wc, (id) => calls.push(id));
      assert.equal(evt.prevented, 1, 'select-serial-port must call event.preventDefault()');
      assert.deepEqual(calls, [''], 'callback must be called exactly once with empty string');
    }
    // device permission handler stays denied until the user actually picks a device
    assert.equal(handlers.device({ deviceType: 'serial', origin: 'file://', device: ports[0] }), false);
    assert.equal(installed.grantedDeviceCount(), 0);

    // 2) With a picker returning a listed id → callback(id) + session allowlist entry for that device only
    const pickerCalls = [];
    const pickerWin = makeMockWindow({ url: DIST_INDEX_URL });
    const picker = installMainWindowHardwarePermissions(pickerWin.win, {
      policy: FILE_POLICY,
      pickDevice: (request) => {
        pickerCalls.push(request);
        return request.kind === 'serial' ? 'port-b' : request.deviceIds[0];
      },
    });
    const pickerSerial = pickerWin.listeners.get('select-serial-port');
    {
      const evt = makeEvent();
      const calls = [];
      pickerSerial(evt, ports, pickerWin.wc, (id) => calls.push(id));
      assert.equal(evt.prevented, 1);
      assert.deepEqual(calls, ['port-b']);
      assert.equal(pickerCalls.length, 1);
      assert.deepEqual(pickerCalls[0], { kind: 'serial', deviceIds: ['port-a', 'port-b'], sourceUrl: DIST_INDEX_URL });
      assert.equal(picker.grantedDeviceCount(), 1);

      // picked device is allowed for the trusted main origin…
      assert.equal(pickerWin.handlers.device({ deviceType: 'serial', origin: 'file://', device: ports[1] }), true);
      // …another device is not
      assert.equal(pickerWin.handlers.device({ deviceType: 'serial', origin: 'file://', device: ports[0] }), false);
      // …and the same device from an untrusted origin is not
      assert.equal(pickerWin.handlers.device({ deviceType: 'serial', origin: 'https://evil.com', device: ports[1] }), false);
      // deviceType not whitelisted (bluetooth never reaches setDevicePermissionHandler) and unknown types are denied
      assert.equal(pickerWin.handlers.device({ deviceType: 'bluetooth', origin: 'file://', device: ports[1] }), false);
      assert.equal(pickerWin.handlers.device({ deviceType: 'geolocation', origin: 'file://', device: ports[1] }), false);
      assert.equal(pickerWin.handlers.device({ deviceType: 'serial', origin: 'file://', device: {} }), false);
      assert.equal(pickerWin.handlers.device(null), false);
    }
    // 3) Picker returning an id that was not offered → cancel (never echo arbitrary ids)
    {
      const badWin = makeMockWindow({ url: DIST_INDEX_URL });
      const bad = installMainWindowHardwarePermissions(badWin.win, {
        policy: FILE_POLICY,
        pickDevice: () => 'not-offered',
      });
      const calls = [];
      badWin.listeners.get('select-serial-port')(makeEvent(), ports, badWin.wc, (id) => calls.push(id));
      assert.deepEqual(calls, ['']);
      assert.equal(bad.grantedDeviceCount(), 0);
    }
    // 4) Picker that throws → cancel, no crash
    {
      const throwWin = makeMockWindow({ url: DIST_INDEX_URL });
      installMainWindowHardwarePermissions(throwWin.win, {
        policy: FILE_POLICY,
        pickDevice: () => {
          throw new Error('picker failed');
        },
      });
      const calls = [];
      throwWin.listeners.get('select-serial-port')(makeEvent(), ports, throwWin.wc, (id) => calls.push(id));
      assert.deepEqual(calls, ['']);
    }
    // 5) Untrusted caller webContents / untrusted page URL → cancel even when a picker would allow
    {
      const calls = [];
      onSerial(makeEvent(), ports, foreignWebContents, (id) => calls.push(id));
      assert.deepEqual(calls, ['']);
      const evilWin = makeMockWindow({ url: 'https://evil.com/' });
      const evilPickerCalls = [];
      const evil = installMainWindowHardwarePermissions(evilWin.win, {
        policy: FILE_POLICY,
        pickDevice: (req) => {
          evilPickerCalls.push(req);
          return req.deviceIds[0];
        },
      });
      const evilCalls = [];
      evilWin.listeners.get('select-serial-port')(makeEvent(), ports, evilWin.wc, (id) => evilCalls.push(id));
      assert.deepEqual(evilCalls, ['']);
      assert.equal(evilPickerCalls.length, 0, 'picker must not even be consulted for an untrusted origin');
      assert.equal(evil.grantedDeviceCount(), 0);
    }
    // 6) USB / HID / Bluetooth select events: cancel shapes + picker allow + main-frame check
    {
      const usbDevices = [{ deviceId: 'usb-1', vendorId: 1234, productId: 5678 }];
      const usbCalls = [];
      const evt = makeEvent();
      pickerWin.listeners.get('select-usb-device')(evt, { deviceList: usbDevices, frame: pickerWin.mainFrame }, (id) => usbCalls.push(id));
      assert.equal(evt.prevented, 1);
      assert.deepEqual(usbCalls, ['usb-1']);
      assert.equal(pickerWin.handlers.device({ deviceType: 'usb', origin: 'file://', device: usbDevices[0] }), true);
      assert.equal(pickerWin.handlers.device({ deviceType: 'usb', origin: 'file://', device: { deviceId: 'usb-2' } }), false);

      // sub-frame (different WebFrameMain) → cancelled
      const subCalls = [];
      pickerWin.listeners.get('select-usb-device')(makeEvent(), { deviceList: usbDevices, frame: { url: DIST_INDEX_URL } }, (id) => subCalls.push(id ?? 'undefined'));
      assert.deepEqual(subCalls, ['undefined']);
      assert.deepEqual(
        (() => {
          const c = [];
          pickerWin.listeners.get('select-usb-device')(makeEvent(), { deviceList: usbDevices }, (id) => c.push(id ?? 'undefined'));
          return c;
        })(),
        ['usb-1'],
        'without frame info the trusted mainWindow stays allowed'
      );

      const hidDevices = [{ deviceId: 'hid-1', name: 'micro:bit' }];
      const hidCalls = [];
      pickerWin.listeners.get('select-hid-device')(makeEvent(), { deviceList: hidDevices, frame: pickerWin.mainFrame }, (id) => hidCalls.push(id));
      assert.deepEqual(hidCalls, ['hid-1']);
      assert.equal(pickerWin.handlers.device({ deviceType: 'hid', origin: 'file://', device: hidDevices[0] }), true);

      const btDevices = [{ deviceId: 'bt-1', deviceName: 'BBC micro:bit' }];
      const btCalls = [];
      pickerWin.listeners.get('select-bluetooth-device')(makeEvent(), btDevices, (id) => btCalls.push(id));
      assert.deepEqual(btCalls, ['bt-1']);

      // no picker → cancel shapes: USB/HID callback(undefined), bluetooth callback('')
      const cancelUsb = [];
      listeners.get('select-usb-device')(makeEvent(), { deviceList: usbDevices, frame: mainFrame }, (id) => cancelUsb.push(id));
      assert.deepEqual(cancelUsb, [undefined]);
      const cancelHid = [];
      listeners.get('select-hid-device')(makeEvent(), { deviceList: hidDevices, frame: mainFrame }, (id) => cancelHid.push(id));
      assert.deepEqual(cancelHid, [undefined]);
      const cancelBt = [];
      listeners.get('select-bluetooth-device')(makeEvent(), btDevices, (id) => cancelBt.push(id));
      assert.deepEqual(cancelBt, ['']);

      // disposal removes every listener and clears the session allowlist
      picker.dispose();
      for (const evtName of ['select-serial-port', 'select-usb-device', 'select-hid-device', 'select-bluetooth-device']) {
        assert.equal(pickerWin.listeners.has(evtName), false, `${evtName} listener must be removed`);
      }
      assert.equal(picker.grantedDeviceCount(), 0);
      assert.equal(pickerWin.handlers.device({ deviceType: 'serial', origin: 'file://', device: ports[1] }), false);
    }
    installed.dispose();
    // decisions are compact string/boolean records
    for (const d of decisions) {
      assert.deepEqual(Object.keys(d).sort(), ['allowed', 'permission', 'reason', 'stage']);
    }
  });

  it('CDK-R94-01g: device keys are derived from stable identifiers only (never object references)', () => {
    assert.equal(deviceKeyOf({ portId: 'p1' }, 'serial'), 'serial:p1');
    assert.equal(deviceKeyOf({ deviceId: 'd1' }, 'usb'), 'usb:d1');
    assert.equal(deviceKeyOf({ vendorId: 0x0d28, productId: 0x0204, serialNumber: 'abc' }, 'hid'), 'hid:3368:516:abc');
    assert.equal(deviceKeyOf({ vendorId: '0x0d28', productId: '0x0204' }, 'usb'), 'usb:0x0d28:0x0204:');
    assert.equal(deviceKeyOf(null, 'serial'), null);
    assert.equal(deviceKeyOf({}, 'serial'), null);
    assert.equal(deviceKeyOf('port-1', 'serial'), null);
  });

  it('CDK-R94-01h: codock-device-v1 adapter contract aligns with the Electron hardware whitelist', async () => {
    const adapterUrl = pathToFileURL(path.join(ROOT, 'src/services/device/codock-studio-device-adapter.mjs')).href;
    const adapter = await import(adapterUrl);
    const wiringUrl = pathToFileURL(path.join(ROOT, 'src/services/device/studio-device-wiring.mjs')).href;
    const wiring = await import(wiringUrl);

    // adapter permissions: device.ble / device.serial / device.usb
    assert.deepEqual([...adapter.ADAPTER_PERMISSIONS], ['device.ble', 'device.serial', 'device.usb']);
    assert.deepEqual(adapter.LINK_PERMISSIONS, {
      ble: 'device.ble',
      serial: 'device.serial',
      usb: 'device.usb',
    });
    // every adapter permission and every link permission maps to a whitelisted Electron permission
    const mappedElectron = [];
    for (const adapterPermission of [...adapter.ADAPTER_PERMISSIONS, ...Object.values(adapter.LINK_PERMISSIONS)]) {
      const electronPermission = ADAPTER_TO_ELECTRON_PERMISSION[adapterPermission];
      assert.ok(electronPermission, `${adapterPermission} must map to an Electron hardware permission`);
      assert.equal(isAllowedHardwarePermission(electronPermission), true, `${electronPermission} must be in the whitelist`);
      mappedElectron.push(electronPermission);
    }
    assert.deepEqual([...new Set(mappedElectron)].sort(), ['bluetooth', 'serial', 'usb']);
    // the whitelist is exactly the adapter-mapped permissions + hid (defense-in-depth, no extras)
    assert.deepEqual(
      [...HARDWARE_PERMISSION_WHITELIST].filter((p) => p !== 'hid').sort(),
      [...new Set(mappedElectron)].sort()
    );

    // adapter board links used by default are all covered by the whitelist
    assert.deepEqual(adapter.DEFAULT_LINKS, { microbit: 'ble', 'spike-prime': 'ble', arduino: 'serial' });
    for (const board of adapter.ADAPTER_BOARDS) {
      const link = adapter.DEFAULT_LINKS[board];
      assert.ok(Object.hasOwn(adapter.LINK_PERMISSIONS, link), `${board} link ${link} must exist`);
      const adapterPermission = adapter.LINK_PERMISSIONS[link];
      assert.equal(isAllowedHardwarePermission(ADAPTER_TO_ELECTRON_PERMISSION[adapterPermission]), true);
    }
    for (const link of Object.keys(adapter.LINK_PERMISSIONS)) {
      assert.ok(['bluetooth', 'serial', 'usb'].includes(ADAPTER_TO_ELECTRON_PERMISSION[adapter.LINK_PERMISSIONS[link]]));
    }

    // prompt kinds and the 24-method block contract are unchanged by this patch
    assert.deepEqual({ ...adapter.DEFAULT_PROMPT_KINDS }, {
      'device.ble': 'web-ble',
      'device.serial': 'web-serial',
      'device.usb': 'electron',
    });
    assert.deepEqual([...adapter.PROMPT_KINDS], ['web-ble', 'web-serial', 'electron', 'flutter']);
    const methodCount = adapter.ADAPTER_BOARDS.reduce((sum, board) => sum + adapter.BOARD_METHODS[board].length, 0);
    assert.equal(methodCount, 24, '3 boards × 8 methods must stay 24');
    assert.equal(wiring.DEVICE_WIRING_PROTOCOL, 'codock-device-wiring-v1');
    assert.deepEqual({ ...wiring.DEVICE_PERMISSION_BADGES }, {
      granted: '권한 허용됨',
      required: '권한 필요',
      denied: '권한 거부됨',
    });

    // adapter permission state defaults to fail-closed ('prompt'), and the adapter is still importable
    assert.equal(typeof adapter.createStudioDeviceAdapter, 'function');
    assert.equal(adapter.ADAPTER_PROTOCOL, 'codock-device-v1');
  });
});
