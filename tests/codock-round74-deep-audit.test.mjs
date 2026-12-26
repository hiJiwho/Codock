import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

const VALID_TOKEN = `cdk_${'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8'}`;
const VALID_TUNNEL = 'https://codock-demo-74.trycloudflare.com';

function httpRequest({ port, reqPath, method = 'GET', headers = {}, body = null, host = null }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method,
        agent: false,
        headers: { Host: host || `127.0.0.1:${port}`, Connection: 'close', ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          settled = true;
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
        });
      },
    );
    req.on('error', (err) => {
      if (!settled) reject(err);
    });
    if (body !== null && body !== undefined) req.write(body);
    req.end();
  });
}

function makeProject(overrides = {}) {
  return {
    schemaVersion: 2,
    meta: {
      id: 'r74-app',
      name: 'R74 편집기',
      version: '0.9.8',
      author: 'hiJiwho',
      description: 'R74 테스트용 앱',
      category: 'education',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { padding: 24 }, nodes: [] },
    }),
    blocksXml: '<xml xmlns="https://developers.google.com/blockly/xml"></xml>',
    tsCode: 'codock.toast("안녕하세요", "info");\n',
    dartCode: '',
    ...overrides,
  };
}

function putBody({ port, token = VALID_TOKEN, payload, headers = {}, host = null }) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return httpRequest({
    port,
    reqPath: '/api/project',
    method: 'PUT',
    host,
    body,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(body)),
      ...headers,
    },
  });
}

function putProject({ port, token = VALID_TOKEN, project = makeProject(), headers = {}, host = null, extra = {} }) {
  return putBody({ port, token, payload: { project, ...extra }, headers, host });
}

async function withServer(prefix, fn) {
  const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspaceDir = path.join(tmpDir, 'work');
  const server = new TunnelEditorServer({ workspaceDir, serveDir: path.join(tmpDir, 'dist'), port: 0 });
  try {
    const status = await server.start();
    return await fn({ server, status, port: status.port, token: server.getToken(), tmpDir, workspaceDir });
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const syncModule = () => require(path.join(ROOT, 'dist-electron/sdk/tunnel-project-sync.js'));
const shellModule = () => require(path.join(ROOT, 'dist-electron/sdk/tunnel-shell.js'));

/** Valid auto-save input — individual tests override the field under test. */
function autoSaveInput(overrides = {}) {
  return {
    tunnelEmbed: true,
    screen: 'studio',
    hydrated: true,
    electronWorkspace: false,
    hasToken: true,
    draftConflictOpen: false,
    saveConflictOpen: false,
    tabConflict: false,
    status: 'loaded',
    queuePending: 0,
    sameProjectAsPc: true,
    contentChanged: true,
    ...overrides,
  };
}

/** Valid unload-flush input — individual tests override the field under test. */
function unloadInput(overrides = {}) {
  return {
    tunnelEmbed: true,
    hydrated: true,
    hasToken: true,
    draftConflictOpen: false,
    saveConflictOpen: false,
    tabConflict: false,
    status: 'loaded',
    queuePending: 0,
    sameProjectAsPc: true,
    contentChanged: true,
    bodyBytes: 2048,
    ...overrides,
  };
}

describe('Codock Round 74 — iframe unmount protection, pagehide keepalive PUT, offline auto-save resume, 409 unreadable PC file & async static lookups (CDK-R74-01..06)', () => {
  // ── CDK-R74-01: TunnelShell keeps the loaded iframe mounted across a transient offline re-check ──

  it('CDK-R74-01a: shouldKeepTunnelIframeMounted keeps a loaded iframe for every session state and mounts only ok before load', () => {
    const sh = shellModule();
    // Before the iframe ever loaded: only an ok session mounts it (R70 behaviour).
    assert.equal(sh.shouldKeepTunnelIframeMounted({ sessionState: 'ok', frameLoaded: false }), true);
    assert.equal(sh.shouldKeepTunnelIframeMounted({ sessionState: 'checking', frameLoaded: false }), false);
    assert.equal(sh.shouldKeepTunnelIframeMounted({ sessionState: 'offline', frameLoaded: false }), false);
    assert.equal(sh.shouldKeepTunnelIframeMounted({ sessionState: 'expired', frameLoaded: false }), false);
    // After the editor loaded: every re-check result keeps the iframe in the DOM.
    for (const sessionState of ['ok', 'checking', 'offline', 'expired']) {
      assert.equal(
        sh.shouldKeepTunnelIframeMounted({ sessionState, frameLoaded: true }),
        true,
        `loaded iframe must survive sessionState=${sessionState}`,
      );
    }
  });

  it('CDK-R74-01b: presentTunnelShell blocks with a card before load, but only overlays a kept iframe after load', () => {
    const sh = shellModule();
    const base = { sessionState: 'ok', frameLoaded: false, frameError: false, frameTimedOut: false };

    // Before load — R70 blocking cards, iframe not mounted.
    const connecting = sh.presentTunnelShell({ ...base, sessionState: 'checking' });
    assert.equal(connecting.phase, 'connecting');
    assert.equal(connecting.iframeMounted, false);
    assert.equal(connecting.overlay, 'none');
    assert.equal(connecting.preserveIframeOnRetry, false);

    const offlineBefore = sh.presentTunnelShell({ ...base, sessionState: 'offline' });
    assert.equal(offlineBefore.phase, 'offline');
    assert.equal(offlineBefore.iframeMounted, false);
    assert.equal(offlineBefore.overlay, 'blocking');

    const expiredBefore = sh.presentTunnelShell({ ...base, sessionState: 'expired' });
    assert.equal(expiredBefore.phase, 'expired');
    assert.equal(expiredBefore.overlay, 'blocking');

    // After load — iframe kept; offline/expired only cover it.
    const connected = sh.presentTunnelShell({ ...base, frameLoaded: true });
    assert.equal(connected.phase, 'connected');
    assert.equal(connected.iframeMounted, true);
    assert.equal(connected.overlay, 'none');

    const offlineAfter = sh.presentTunnelShell({ ...base, sessionState: 'offline', frameLoaded: true });
    assert.equal(offlineAfter.phase, 'offline');
    assert.equal(offlineAfter.iframeMounted, true);
    assert.equal(offlineAfter.overlay, 'reconnect-overlay');
    assert.equal(offlineAfter.preserveIframeOnRetry, true);

    const expiredAfter = sh.presentTunnelShell({ ...base, sessionState: 'expired', frameLoaded: true });
    assert.equal(expiredAfter.phase, 'expired');
    assert.equal(expiredAfter.iframeMounted, true);
    assert.equal(expiredAfter.overlay, 'reconnect-overlay');
    assert.equal(expiredAfter.preserveIframeOnRetry, true);

    // Re-check in flight after load: still mounted, connecting phase (translucent spinner).
    const rechecking = sh.presentTunnelShell({ ...base, sessionState: 'checking', frameLoaded: true });
    assert.equal(rechecking.phase, 'connecting');
    assert.equal(rechecking.iframeMounted, true);

    // iframe error after load: the disconnected banner sits over the kept iframe.
    const errored = sh.presentTunnelShell({ ...base, frameLoaded: true, frameError: true });
    assert.equal(errored.phase, 'disconnected');
    assert.equal(errored.iframeMounted, true);
  });

  it('CDK-R74-01c: phase table still matches R70 (deriveTunnelShellPhase) — presentTunnelShell only adds mount/overlay info', () => {
    const sh = shellModule();
    const base = { sessionState: 'checking', frameLoaded: false, frameError: false, frameTimedOut: false };
    const inputs = [
      base,
      { ...base, sessionState: 'ok' },
      { ...base, sessionState: 'ok', frameLoaded: true },
      { ...base, sessionState: 'ok', frameLoaded: true, frameTimedOut: true },
      { ...base, sessionState: 'ok', frameTimedOut: true },
      { ...base, sessionState: 'expired' },
      { ...base, sessionState: 'expired', frameLoaded: true },
      { ...base, sessionState: 'offline' },
      { ...base, sessionState: 'offline', frameLoaded: true },
      { ...base, sessionState: 'ok', frameLoaded: true, frameError: true },
      { ...base, sessionState: 'ok', frameError: true },
    ];
    for (const input of inputs) {
      assert.equal(sh.presentTunnelShell(input).phase, sh.deriveTunnelShellPhase(input));
    }
    // Timeout before the iframe loaded: session ok still mounts the iframe (it is about to load)
    // but the blocking offline card covers it; after load the iframe stays kept.
    const timedOutBefore = sh.presentTunnelShell({ ...base, sessionState: 'ok', frameTimedOut: true });
    assert.equal(timedOutBefore.phase, 'offline');
    assert.equal(timedOutBefore.iframeMounted, true);
    assert.equal(timedOutBefore.overlay, 'blocking');
    const timedOutAfter = sh.presentTunnelShell({ ...base, sessionState: 'ok', frameLoaded: true, frameTimedOut: true });
    assert.equal(timedOutAfter.phase, 'connected');
    assert.equal(timedOutAfter.iframeMounted, true);
    assert.equal(timedOutAfter.overlay, 'none');
  });

  it('CDK-R74-01d: simulation — a tab-return re-check going offline keeps the iframe and recovers without recreating it', () => {
    const sh = shellModule();
    // Mirrors TunnelShell state: reloadKey only bumps on explicit 새로고침 or before the first load.
    let state = { sessionState: 'checking', frameLoaded: false, frameError: false, frameTimedOut: false, reloadKey: 0 };
    const mounts = [];
    const apply = (patch) => {
      state = { ...state, ...patch };
      const p = sh.presentTunnelShell(state);
      mounts.push({ iframeMounted: p.iframeMounted, phase: p.phase, overlay: p.overlay });
      return p;
    };
    const handleReconnect = () => {
      if (!state.frameLoaded) {
        state = { ...state, reloadKey: state.reloadKey + 1 };
        return;
      }
      state = { ...state, sessionState: 'checking' };
    };

    // 1. session ok → iframe mounts.
    apply({ sessionState: 'ok' });
    // 2. iframe onLoad.
    const connected = apply({ frameLoaded: true });
    assert.equal(connected.phase, 'connected');
    // 3. Tab return: /api/session fetch fails → offline. The iframe MUST stay mounted.
    const offline = apply({ sessionState: 'offline' });
    assert.equal(offline.phase, 'offline');
    assert.equal(offline.iframeMounted, true);
    assert.equal(offline.overlay, 'reconnect-overlay');
    assert.equal(state.reloadKey, 0, 'no iframe recreation on a transient offline');
    // 4. User clicks 「다시 연결」 → re-probe only (no reloadKey bump).
    handleReconnect();
    assert.equal(state.reloadKey, 0);
    const probing = apply({});
    assert.equal(probing.phase, 'connecting');
    assert.equal(probing.iframeMounted, true);
    // 5. Session re-check succeeds → connected again with the same iframe.
    const recovered = apply({ sessionState: 'ok' });
    assert.equal(recovered.phase, 'connected');
    assert.equal(recovered.overlay, 'none');
    assert.equal(state.reloadKey, 0);
    // 6. Only an explicit refresh (before-load retry path) bumps reloadKey.
    state = { ...state, frameLoaded: false };
    handleReconnect();
    assert.equal(state.reloadKey, 1);
    // Every step after frameLoaded kept the iframe mounted.
    for (const step of mounts.slice(1)) {
      assert.equal(step.iframeMounted, true, `iframe must stay mounted in phase ${step.phase}`);
    }
  });

  it('CDK-R74-01e: TunnelShell.tsx renders the iframe from presentTunnelShell (not sessionState === ok) and overlays a kept iframe', () => {
    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.match(shell, /import \{[\s\S]*?presentTunnelShell,[\s\S]*?\} from '\.\.\/\.\.\/sdk\/tunnel-shell';/);
    assert.match(shell, /const presentation = presentTunnelShell\(\{/);
    assert.match(shell, /const iframeMounted = presentation\.iframeMounted;/);
    assert.match(shell, /const keepAliveOverlay = presentation\.overlay === 'reconnect-overlay';/);
    // The old unmounting condition is gone.
    assert.doesNotMatch(shell, /\{sessionState === 'ok' && \(\s*<iframe/);
    assert.match(shell, /\{iframeMounted && \(\s*<iframe/);
    // Connecting spinner is translucent whenever an iframe is mounted underneath.
    assert.match(shell, /background: iframeMounted \? 'rgba\(11,16,32,0\.55\)' : '#0B1020',/);
    assert.doesNotMatch(shell, /background: sessionState === 'ok' \? 'rgba/);
    // Reconnect overlay test ids + Korean copy.
    assert.match(shell, /keepAliveOverlay \? 'codock-tunnel-shell-reconnect-overlay' : 'codock-tunnel-shell-offline-overlay'/);
    assert.match(shell, /keepAliveOverlay \? 'codock-tunnel-shell-reconnect-overlay' : 'codock-tunnel-shell-expired-overlay'/);
    assert.match(shell, /data-testid="codock-tunnel-shell-reconnect-notice"/);
    assert.match(shell, /PC의 Codock 과의 연결이 잠시 끊겼습니다/);
    assert.match(shell, /편집 중인 내용은 이 화면에 그대로 유지되어 있습니다\. 다시 연결되면 하던 곳에서 그대로 이어서 편집할 수 있습니다\./);
    assert.match(shell, /네트워크가 돌아오면 자동으로 다시 연결됩니다/);
    assert.match(shell, /background: keepAliveOverlay \? 'rgba\(11,16,32,0\.88\)' : '#0B1020',/);
    assert.match(shell, /background: keepAliveOverlay \? 'rgba\(11,16,32,0\.9\)' : '#0B1020',/);
    // R70/R72 contracts kept: 7 states, test ids, refresh copy, sandbox.
    for (const needle of [
      '터널 주소가 올바르지 않습니다',
      '터널 토큰이 없습니다',
      '터널 세션이 만료되었습니다',
      'PC의 Codock 에 연결할 수 없습니다',
      'PC의 Codock 에 연결하는 중…',
      '연결이 끊겼습니다 — 터널이 재시작되었을 수 있습니다. 새 링크로 다시 여세요.',
      'codock-tunnel-shell-refresh',
      'codock-tunnel-shell-iframe',
      'PC의 codock.project.json을 다시 읽습니다',
      'sandbox={TUNNEL_IFRAME_SANDBOX}',
    ]) {
      assert.ok(shell.includes(needle), `TunnelShell must keep: ${needle}`);
    }
  });

  it('CDK-R74-01f: handleReconnect re-probes /api/session without bumping reloadKey once frameLoaded; handleRetry stays the only iframe recreator', () => {
    const shell = readLf('src/panels/TunnelShell.tsx');
    const start = shell.indexOf('const handleRetry = useCallback(() => {');
    const end = shell.indexOf('// Probe the session and start the iframe-load watchdog');
    assert.ok(start > -1 && end > start, 'retry/reconnect handlers must be locatable');
    const slice = shell.slice(start, end);
    assert.match(slice, /setReloadKey\(\(k\) => k \+ 1\);/);
    assert.match(slice, /const handleReconnect = useCallback\(\(\) => \{/);
    assert.match(slice, /if \(!frameLoaded\) \{\s*handleRetry\(\);\s*return;\s*\}/);
    assert.match(slice, /setSessionState\('checking'\);\s*runSessionCheck\(okLocation\.tunnelUrl, okLocation\.token\);/);
    assert.match(slice, /\}, \[frameLoaded, handleRetry, okLocation, runSessionCheck\]\);/);
    const reconnectSlice = slice.slice(slice.indexOf('const handleReconnect'));
    const beforeGuard = reconnectSlice.slice(0, reconnectSlice.indexOf('if (!frameLoaded)'));
    assert.doesNotMatch(beforeGuard, /setReloadKey/, 'frameLoaded reconnect must never recreate the iframe');
    // Both offline/expired overlays route their retry to handleReconnect.
    const reconnectUses = shell.match(/onAction=\{handleReconnect\}/g) ?? [];
    assert.equal(reconnectUses.length, 2, 'expired + offline cards both use handleReconnect');
    // The refresh header button still recreates the iframe (explicit 새로고침).
    const refreshIdx = shell.indexOf('data-testid="codock-tunnel-shell-refresh"');
    assert.match(shell.slice(refreshIdx, refreshIdx + 200), /onClick=\{handleRetry\}/);
    assert.doesNotMatch(shell, /setInterval\(/);
  });

  it('CDK-R74-01g: TunnelShell re-probes on the window online event (throttled), so a kept iframe reconnects by itself', () => {
    const shell = readLf('src/panels/TunnelShell.tsx');
    const idx = shell.indexOf('const recheckOnOnline = () => {');
    assert.ok(idx > -1, 'online listener must exist');
    const slice = shell.slice(idx, idx + 500);
    assert.match(slice, /if \(Date\.now\(\) - lastCheckAtRef\.current < TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS\) return;/);
    assert.match(slice, /runSessionCheck\(okLocation\.tunnelUrl, okLocation\.token\);/);
    assert.match(shell, /window\.addEventListener\('online', recheckOnOnline\);/);
    assert.match(shell, /window\.removeEventListener\('online', recheckOnOnline\);/);
    // No token or console call inside the online handler.
    assert.doesNotMatch(slice, /console\./);
    assert.doesNotMatch(slice, /cdk_[0-9a-f]/i);
    assert.doesNotMatch(slice, /\{okLocation\.token\}/);
    // The focus/visibility re-check stays in place (R70 contract).
    assert.match(shell, /window\.addEventListener\('focus', recheckOnReturn\);/);
    assert.match(shell, /document\.addEventListener\('visibilitychange', recheckOnReturn\);/);
    // Still no polling interval anywhere in the shell.
    assert.doesNotMatch(shell, /setInterval\(/);
    // A valid link still parses the same way after the change.
    const sh = shellModule();
    const parsed = sh.parseTunnelShellLocation(`?tunnel=${encodeURIComponent(VALID_TUNNEL)}`, `#token=${VALID_TOKEN}`);
    assert.equal(parsed.ok, true);
  });

  it('CDK-R74-01h: presentTunnelShell output is plain deterministic data (no token, no URL) and the reconnect overlay copy mentions keeping edits + reconnecting', () => {
    const sh = shellModule();
    const input = { sessionState: 'offline', frameLoaded: true, frameError: false, frameTimedOut: false };
    const out = sh.presentTunnelShell(input);
    assert.deepEqual(Object.keys(out).sort(), ['iframeMounted', 'overlay', 'phase', 'preserveIframeOnRetry']);
    assert.deepEqual(sh.presentTunnelShell(input), out, 'deterministic');
    const serialized = JSON.stringify(out);
    assert.doesNotMatch(serialized, /cdk_|trycloudflare|token|#/i);
    // Offline with a loaded iframe never changes the phase semantics (still offline).
    assert.equal(out.phase, 'offline');
    // The overlay copy the shell renders is Korean and points at both the kept edits and reconnect.
    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.match(shell, /편집 중인 내용은 이 화면에 그대로 유지되어 있습니다/);
    assert.match(shell, /다시 연결되면 하던 곳에서 그대로 이어서 편집할 수 있습니다/);
    assert.match(shell, /네트워크가 돌아오면 자동으로 다시 연결됩니다/);
    for (const line of shell.split('\n')) {
      if (line.includes('reconnect-overlay') || line.includes('reconnect-notice')) {
        assert.doesNotMatch(line, /token|cdk_/i);
      }
    }
  });

  // ── CDK-R74-02: pagehide / hidden-tab keepalive PUT (≤64 KiB) ──

  it('CDK-R74-02a: planTunnelUnloadFlush sends a keepalive PUT for a small dirty tunnel project', () => {
    const sync = syncModule();
    assert.equal(sync.TUNNEL_KEEPALIVE_MAX_BYTES, 64 * 1024);
    assert.deepEqual(sync.planTunnelUnloadFlush(unloadInput()), { action: 'keepalive-put', bodyBytes: 2048 });
    // Every status where a previous save/load resolved allows the keepalive PUT.
    for (const status of ['loaded', 'saved', 'new-project', 'error']) {
      assert.equal(sync.planTunnelUnloadFlush(unloadInput({ status })).action, 'keepalive-put', `status ${status}`);
    }
    // The real PUT body of a small project fits the cap and is accepted.
    const body = sync.buildTunnelProjectSaveBody(makeProject());
    const bytes = Buffer.byteLength(body, 'utf8');
    assert.ok(bytes > 0 && bytes < sync.TUNNEL_KEEPALIVE_MAX_BYTES);
    assert.deepEqual(sync.planTunnelUnloadFlush(unloadInput({ bodyBytes: bytes })), { action: 'keepalive-put', bodyBytes: bytes });
  });

  it('CDK-R74-02b: planTunnelUnloadFlush falls back to draft-only outside tunnel, before hydration, without token, or while a conflict banner is open', () => {
    const sync = syncModule();
    const skip = (overrides, reason) =>
      assert.deepEqual(sync.planTunnelUnloadFlush(unloadInput(overrides)), { action: 'draft-only', reason }, reason);
    skip({ tunnelEmbed: false }, 'not-tunnel');
    skip({ hydrated: false }, 'not-hydrated');
    skip({ hasToken: false }, 'no-token');
    skip({ draftConflictOpen: true }, 'conflict-open');
    skip({ saveConflictOpen: true }, 'conflict-open');
    skip({ draftConflictOpen: true, saveConflictOpen: true }, 'conflict-open');
    skip({ tabConflict: true }, 'tab-conflict');
  });

  it('CDK-R74-02c: planTunnelUnloadFlush falls back for a busy queue, blocked status, switched project, unchanged content or >64 KiB', () => {
    const sync = syncModule();
    const skip = (overrides, reason) =>
      assert.deepEqual(sync.planTunnelUnloadFlush(unloadInput(overrides)), { action: 'draft-only', reason }, reason);
    skip({ queuePending: 1 }, 'queue-busy');
    skip({ status: 'saving', queuePending: 3 }, 'queue-busy');
    for (const status of ['idle', 'loading', 'conflict', 'offline', 'unauthorized', 'too-large']) {
      skip({ status }, 'status-blocked');
    }
    skip({ sameProjectAsPc: false }, 'project-switched');
    skip({ contentChanged: false }, 'unchanged');
    // Boundary: exactly 64 KiB is allowed; one byte over falls back to the localStorage draft.
    assert.equal(sync.planTunnelUnloadFlush(unloadInput({ bodyBytes: 64 * 1024 })).action, 'keepalive-put');
    skip({ bodyBytes: 64 * 1024 + 1 }, 'too-large');
    skip({ bodyBytes: Number.NaN }, 'too-large');
    // Guard order: an open conflict banner wins over "unchanged", a huge body still waits for a clean state first.
    skip({ conflictOpen: false, saveConflictOpen: true, contentChanged: false, bodyBytes: 10 }, 'conflict-open');
    skip({ status: 'saving', bodyBytes: 1024 * 1024 }, 'queue-busy');
  });

  it('CDK-R74-02d: App.tsx pagehide flush pushes a keepalive PUT with the If-Match ETag, clears the debounce timer, and updates the baseline', () => {
    const app = readLf('src/App.tsx');
    const idx = app.indexOf('// CDK-R74-02: in tunnel mode, also push a small project');
    assert.ok(idx > -1, 'CDK-R74-02 flush block must exist');
    // CDK-R75-01/04: slice grew (cheap too-large early return + seed-aware contentChanged) → 6200 chars.
    const slice = app.slice(idx, idx + 6200);
    assert.match(slice, /const body = buildTunnelProjectSaveBody\(latest\);/);
    assert.match(slice, /bodyBytes: new Blob\(\[body\]\)\.size,/);
    assert.match(slice, /const plan = planTunnelUnloadFlush\(\{/);
    assert.match(slice, /if \(plan\.action !== 'keepalive-put'\) return;/);
    assert.match(slice, /method: 'PUT',\s*keepalive: true,\s*headers: buildTunnelProjectSaveHeaders\(token, tunnelEtagRef\.current\),\s*body,/);
    assert.match(slice, /credentials: 'omit',\s*referrerPolicy: 'no-referrer',/);
    assert.match(slice, /window\.clearTimeout\(tunnelAutoSaveTimerRef\.current\);/);
    // visibilitychange(hidden) + pagehide dedupe: one keepalive PUT per content hash in flight.
    assert.match(app, /const tunnelKeepaliveFlightRef = useRef<string \| null>\(null\);/);
    assert.match(slice, /if \(tunnelKeepaliveFlightRef\.current === sentHash\) return;\s*tunnelKeepaliveFlightRef\.current = sentHash;/);
    assert.match(slice, /\.finally\(\(\) => \{\s*if \(tunnelKeepaliveFlightRef\.current === sentHash\) tunnelKeepaliveFlightRef\.current = null;\s*\}\);/);
    assert.match(slice, /tunnelEtagRef\.current = responseEtag;\s*tunnelMtimeMsRef\.current = responseMtimeMs;\s*tunnelLastSyncedHashRef\.current = sentHash;/);
    assert.match(slice, /tunnelOfflineRetryAttemptRef\.current = 0;/);
    assert.match(slice, /setTunnelSyncStatus\('saved'\);/);
    // Non-2xx / network failure is handed to the normal queued save (conflict / error / offline paths).
    assert.match(slice, /void saveTunnelProjectToPc\(latest, reqLoadGen, \{ auto: true \}\);/);
    // Still hooked to pagehide + hidden visibilitychange.
    assert.match(slice, /window\.addEventListener\('pagehide', flushNow\);/);
    assert.match(slice, /if \(document\.visibilityState === 'hidden'\) flushNow\(\);/);
    // The tunnel branch runs after the localStorage draft write for both storage-available and blocked cases.
    const tunnelReturn = slice.indexOf('if (!tunnelEmbed) return;');
    assert.ok(tunnelReturn > 0);
    assert.ok(slice.indexOf('writeLocalDraftThrottled(') < tunnelReturn);
    // No token ever in a storage line.
    for (const line of slice.split('\n')) {
      if (/localStorage|sessionStorage/.test(line)) {
        assert.doesNotMatch(line, /tunnelTokenRef|readTunnelSessionTokenFromHash/);
      }
    }
  });

  it('CDK-R74-02e: App.tsx tracks the debounce timer handle so the keepalive flush cannot race it, and the auto-save effect uses the decision delay', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelAutoSaveTimerRef = useRef<number \| null>\(null\);/);
    const idx = app.indexOf('// CDK-R73-01: tunnel embed mode — debounced auto-save of the PC workspace file');
    // CDK-R76-01/02: the effect grew (snapshot capture + async memoized hash) → 5600 chars.
    const effectSlice = app.slice(idx, idx + 5600);
    assert.match(effectSlice, /tunnelAutoSaveTimerRef\.current = null;\s*const snapshot = latestProjectRef\.current;\s*void \(async \(\) => \{[\s\S]*?const currentHash = await resolveTunnelProjectHashAsync\(tunnelProjectHashMemoRef\.current, snapshot\);/);
    assert.match(effectSlice, /\}, scheduleProbe\.delayMs\);/);
    assert.match(effectSlice, /tunnelAutoSaveTimerRef\.current = timer;/);
    assert.match(effectSlice, /if \(tunnelAutoSaveTimerRef\.current === timer\) tunnelAutoSaveTimerRef\.current = null;/);
  });

  it('CDK-R74-02f: simulation — a keepalive PUT success moves the baseline so the next debounce does not double-save or 409', () => {
    const sync = syncModule();
    const pc = makeProject();
    const edited = makeProject({ tsCode: 'codock.toast("탭 닫기 직전 편집", "info");\n' });
    let baseline = sync.computeTunnelProjectContentHash(pc);

    const body = sync.buildTunnelProjectSaveBody(edited);
    const plan = sync.planTunnelUnloadFlush(
      unloadInput({ contentChanged: sync.computeTunnelProjectContentHash(edited) !== baseline, bodyBytes: Buffer.byteLength(body, 'utf8') }),
    );
    assert.equal(plan.action, 'keepalive-put');

    // Tab survives (visibilitychange hidden): the keepalive response stores the new ETag + baseline hash.
    const newEtag = sync.makeTunnelProjectEtag(`${JSON.stringify(edited, null, 2)}\n`);
    baseline = sync.computeTunnelProjectContentHash(edited);
    assert.equal(baseline, sync.computeTunnelProjectContentHash(edited));

    // Next debounce probe: content is unchanged → no second PUT, no stale If-Match.
    const afterProbe = sync.classifyTunnelAutoSave(autoSaveInput({ contentChanged: sync.computeTunnelProjectContentHash(edited) !== baseline }));
    assert.deepEqual(afterProbe, { action: 'skip', reason: 'unchanged' });
    // A further edit sends the fresh ETag as If-Match.
    const headers = sync.buildTunnelProjectSaveHeaders(VALID_TOKEN, newEtag);
    assert.equal(headers['If-Match'], newEtag);
    assert.match(newEtag, /^"tp-s256-[0-9a-f]{64}-[0-9a-f]+"$/);

    // A big project (over 64 KiB) is draft-only — no keepalive attempt.
    const big = sync.planTunnelUnloadFlush(unloadInput({ bodyBytes: 70 * 1024 }));
    assert.deepEqual(big, { action: 'draft-only', reason: 'too-large' });
  });

  it('CDK-R74-02g: unload-flush and debounced auto-save agree on which statuses may write to the PC file', () => {
    const sync = syncModule();
    const allowed = ['loaded', 'saved', 'new-project', 'error'];
    const blocked = ['idle', 'loading', 'conflict', 'offline', 'unauthorized', 'too-large'];
    for (const status of allowed) {
      assert.equal(sync.planTunnelUnloadFlush(unloadInput({ status })).action, 'keepalive-put', `flush ${status}`);
      assert.equal(sync.classifyTunnelAutoSave(autoSaveInput({ status })).action, 'schedule', `auto-save ${status}`);
    }
    for (const status of blocked) {
      assert.equal(sync.planTunnelUnloadFlush(unloadInput({ status })).action, 'draft-only', `flush ${status}`);
      // offline schedules only its backoff retry (retry marker), never the normal 1500ms debounce.
      const decision = sync.classifyTunnelAutoSave(autoSaveInput({ status }));
      if (status === 'offline') {
        assert.equal(decision.retry, 'offline');
      } else {
        assert.deepEqual(decision, { action: 'skip', reason: 'status-blocked' }, `auto-save ${status}`);
      }
    }
    // The flush never writes for the 'saving' state or while a save is queued.
    assert.deepEqual(sync.planTunnelUnloadFlush(unloadInput({ status: 'saving' })), { action: 'draft-only', reason: 'queue-busy' });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'saving' })), { action: 'skip', reason: 'queue-busy' });
  });

  // ── CDK-R74-03: offline auto-save resumes by itself (online event + 5s → 15s → 60s backoff) ──

  it('CDK-R74-03a: backoff schedule constants and tunnelOfflineRetryDelayMs clamp to 5s → 15s → 60s', () => {
    const sync = syncModule();
    assert.deepEqual([...sync.TUNNEL_OFFLINE_RETRY_BACKOFF_MS], [5000, 15000, 60000]);
    assert.equal(sync.TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS, 5);
    assert.equal(sync.tunnelOfflineRetryDelayMs(0), 5000);
    assert.equal(sync.tunnelOfflineRetryDelayMs(1), 15000);
    assert.equal(sync.tunnelOfflineRetryDelayMs(2), 60000);
    assert.equal(sync.tunnelOfflineRetryDelayMs(3), 60000);
    assert.equal(sync.tunnelOfflineRetryDelayMs(99), 60000);
    assert.equal(sync.tunnelOfflineRetryDelayMs(-3), 5000);
    assert.equal(sync.tunnelOfflineRetryDelayMs(Number.NaN), 5000);
    assert.equal(sync.tunnelOfflineRetryDelayMs(1.9), 15000);
  });

  it('CDK-R74-03b: classifyTunnelAutoSave retries an offline status with backoff while the browser is online', () => {
    const sync = syncModule();
    // Attempt omitted → treated as the first step (5s).
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline' })), {
      action: 'schedule',
      delayMs: 5000,
      retry: 'offline',
    });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', online: true, offlineRetryAttempt: 0 })), {
      action: 'schedule',
      delayMs: 5000,
      retry: 'offline',
    });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', online: true, offlineRetryAttempt: 1 })), {
      action: 'schedule',
      delayMs: 15000,
      retry: 'offline',
    });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', online: true, offlineRetryAttempt: 2 })), {
      action: 'schedule',
      delayMs: 60000,
      retry: 'offline',
    });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', online: true, offlineRetryAttempt: 4 })), {
      action: 'schedule',
      delayMs: 60000,
      retry: 'offline',
    });
    // Normal (non-offline) schedules never carry the retry marker (R73 deepEqual contract kept).
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput()), {
      action: 'schedule',
      delayMs: sync.TUNNEL_AUTO_SAVE_DEBOUNCE_MS,
    });
  });

  it('CDK-R74-03c: offline retry stops when the browser is offline or after the attempt cap, and other blocked statuses stay blocked', () => {
    const sync = syncModule();
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', online: false, offlineRetryAttempt: 0 })), {
      action: 'skip',
      reason: 'status-blocked',
    });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', online: true, offlineRetryAttempt: 5 })), {
      action: 'skip',
      reason: 'status-blocked',
    });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', online: true, offlineRetryAttempt: 50 })), {
      action: 'skip',
      reason: 'status-blocked',
    });
    // Offline retry still honours every earlier gate (banner, queue, token, project switch).
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', saveConflictOpen: true })), {
      action: 'skip',
      reason: 'conflict-open',
    });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', queuePending: 1 })), {
      action: 'skip',
      reason: 'queue-busy',
    });
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', hasToken: false })), {
      action: 'skip',
      reason: 'no-token',
    });
    for (const status of ['idle', 'loading', 'unauthorized', 'conflict', 'too-large']) {
      assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status })), { action: 'skip', reason: 'status-blocked' });
    }
    // Offline + unchanged content is still skipped by status-blocked (retry only when dirty).
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', contentChanged: false })), {
      action: 'schedule',
      delayMs: 5000,
      retry: 'offline',
    });
  });

  it('CDK-R74-03d: simulation — offline failure backs off 5s → 15s → 60s ×3 then stops; online event restarts at 5s; success resets', () => {
    const sync = syncModule();
    let attempt = 0;
    const plan = (overrides = {}) =>
      sync.classifyTunnelAutoSave(autoSaveInput({ status: 'offline', online: true, offlineRetryAttempt: attempt, ...overrides }));

    const delays = [];
    // Save fails → status offline → the timer fires → attempt++. Repeat until the cap stops it.
    for (let i = 0; i < 8; i += 1) {
      const decision = plan();
      if (decision.action !== 'schedule') break;
      delays.push(decision.delayMs);
      attempt += 1;
    }
    assert.deepEqual(delays, [5000, 15000, 60000, 60000, 60000]);
    assert.equal(attempt, sync.TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS);
    assert.deepEqual(plan(), { action: 'skip', reason: 'status-blocked' });

    // Browser fires `online` → the handler resets the attempt → first backoff again.
    attempt = 0;
    assert.deepEqual(plan(), { action: 'schedule', delayMs: 5000, retry: 'offline' });
    // While navigator.onLine is false nothing is scheduled.
    assert.deepEqual(plan({ online: false }), { action: 'skip', reason: 'status-blocked' });
    // Save succeeds → status saved + attempt reset → back to the normal 1500ms debounce on the next edit.
    attempt = 0;
    assert.deepEqual(sync.classifyTunnelAutoSave(autoSaveInput({ status: 'saved' })), {
      action: 'schedule',
      delayMs: 1500,
    });
  });

  it('CDK-R74-03e: App.tsx wires the online resume — online handler resets the attempt and bumps tunnelOnlineNonce; the timer increments it', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelOfflineRetryAttemptRef = useRef\(0\);/);
    assert.match(app, /const \[tunnelOnlineNonce, setTunnelOnlineNonce\] = useState\(0\);/);
    const onlineIdx = app.indexOf('const onOnline = () => {');
    assert.ok(onlineIdx > -1);
    const onlineSlice = app.slice(onlineIdx, onlineIdx + 420);
    assert.match(onlineSlice, /setIsOffline\(false\);/);
    assert.match(onlineSlice, /tunnelOfflineRetryAttemptRef\.current = 0;/);
    assert.match(onlineSlice, /if \(tunnelSyncStatusRef\.current === 'offline'\) setTunnelOnlineNonce\(\(n\) => n \+ 1\);/);
    // Both probes pass the browser online flag and the attempt counter.
    const onlinePasses = app.match(/online: !isOffline,/g) ?? [];
    assert.equal(onlinePasses.length, 2);
    const attemptPasses = app.match(/offlineRetryAttempt: tunnelOfflineRetryAttemptRef\.current,/g) ?? [];
    assert.equal(attemptPasses.length, 2);
    assert.match(app, /if \(decision\.retry === 'offline'\) tunnelOfflineRetryAttemptRef\.current \+= 1;/);
    // Success (queued save + keepalive save) resets the attempt; the effect deps include the nonce + isOffline.
    const resets = app.match(/tunnelOfflineRetryAttemptRef\.current = 0;/g) ?? [];
    assert.ok(resets.length >= 3, `expected online handler + 2 save-success resets, got ${resets.length}`);
    assert.match(app, /\}, \[project, screen, tunnelEmbed, tunnelSyncStatus, tunnelDraftConflict, tunnelSaveConflict, tabConflictRaw, tunnelOnlineNonce, isOffline\]\);/);
    // Offline auto-retries do not repeat the toast every backoff step.
    assert.match(app, /if \(!auto \|\| prevStatus !== 'offline'\) notify\('PC에 연결할 수 없어 로컬 백업에만 저장했습니다\.'\);/);
  });

  // ── CDK-R74-04: 409 STALE with an unreadable PC file (over 4MB / corrupt JSON) ──

  it('CDK-R74-04a: classifyTunnelConflictReloadPc separates apply-pc, missing, and unreadable (too-large / invalid-json / unknown)', () => {
    const sync = syncModule();
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: true }), 'apply-pc');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: true, unreadable: null }), 'apply-pc');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: false, hasPcProject: false }), 'missing');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: false, hasPcProject: false, unreadable: null }), 'missing');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: false, unreadable: 'too-large' }), 'unreadable-too-large');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: false, unreadable: 'invalid-json' }), 'unreadable-invalid-json');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: false, unreadable: null }), 'unreadable');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: false }), 'unreadable');
  });

  it('CDK-R74-04b: tunnelConflictReloadPcUnreadableCopy explains >4MB / corrupt JSON, that the file is kept, and keeps Korean copy with no token', () => {
    const sync = syncModule();
    const tooLarge = sync.tunnelConflictReloadPcUnreadableCopy('unreadable-too-large');
    assert.match(tooLarge, /4MB를 넘어/);
    assert.match(tooLarge, /그대로 보관/);
    assert.match(tooLarge, /덮어쓰기/);
    const invalid = sync.tunnelConflictReloadPcUnreadableCopy('unreadable-invalid-json');
    assert.match(invalid, /손상/);
    assert.match(invalid, /올바른 JSON이 아님/);
    assert.match(invalid, /그대로 보관/);
    const generic = sync.tunnelConflictReloadPcUnreadableCopy('unreadable');
    assert.match(generic, /4MB 초과 또는 JSON 손상/);
    assert.match(generic, /그대로 보관/);
    for (const outcome of ['unreadable-too-large', 'unreadable-invalid-json', 'unreadable', 'apply-pc', 'missing']) {
      const text = sync.tunnelConflictReloadPcUnreadableCopy(outcome);
      assert.equal(typeof text, 'string');
      assert.match(text, /[가-힣]/);
      assert.doesNotMatch(text, /cdk_[0-9a-f]/i);
      assert.doesNotMatch(text, /사라져/);
    }
  });

  it('CDK-R74-04c: tunnelSaveConflictCopy keeps the default R72 copy and switches to the unreadable-PC-file copy for exists:true, project:null', () => {
    const sync = syncModule();
    const def = sync.tunnelSaveConflictCopy();
    assert.equal(def.title, 'PC 파일이 다른 곳에서 바뀌었습니다 — 덮어쓰지 않았습니다');
    assert.equal(def.reloadPcLabel, 'PC 파일 다시 불러오기');
    assert.match(def.message, /자동 저장은 잠시 멈춥니다/);
    // apply-pc / missing summaries keep the default copy (the existing "사라져" path is App-side).
    assert.deepEqual(sync.tunnelSaveConflictCopy({ exists: true, hasPcProject: true, unreadable: null }), def);
    assert.deepEqual(sync.tunnelSaveConflictCopy(null), def);
    assert.deepEqual(sync.tunnelSaveConflictCopy({ exists: false, hasPcProject: false, unreadable: null }), def);

    for (const unreadable of ['too-large', 'invalid-json', null]) {
      const copy = sync.tunnelSaveConflictCopy({ exists: true, hasPcProject: false, unreadable });
      assert.equal(copy.title, 'PC 파일을 읽을 수 없어 덮어쓰지 않았습니다');
      assert.match(copy.message, /자동으로 저장|자동 저장은 잠시 멈춥니다/);
      assert.match(copy.message, /4MB|JSON/);
      assert.match(copy.message, /그대로 보관/);
      assert.doesNotMatch(copy.message, /사라/);
      assert.equal(copy.reloadPcLabel, 'PC 파일 다시 확인');
      assert.equal(copy.overwriteLabel, '내 내용으로 덮어쓰기');
      assert.match(copy.overwriteTitle, /복구할 수 없습니다/);
      for (const value of Object.values(copy)) {
        assert.doesNotMatch(value, /cdk_[0-9a-f]/i);
      }
    }
  });

  it('CDK-R74-04d: parseTunnelProjectConflictBody carries conflict.unreadable and ignores unknown values', () => {
    const sync = syncModule();
    const tooLarge = sync.parseTunnelProjectConflictBody(
      JSON.stringify({ code: 'STALE', conflict: { exists: true, reason: 'etag-mismatch', etag: null, mtimeMs: 10, project: null, unreadable: 'too-large' } }),
    );
    assert.equal(tooLarge.exists, true);
    assert.equal(tooLarge.project, null);
    assert.equal(tooLarge.etag, null);
    assert.equal(tooLarge.unreadable, 'too-large');

    const invalid = sync.parseTunnelProjectConflictBody(
      JSON.stringify({ code: 'STALE', conflict: { exists: true, reason: 'etag-mismatch', etag: '"tp-s256-x-1"', mtimeMs: 10, project: null, unreadable: 'invalid-json' } }),
    );
    assert.equal(invalid.unreadable, 'invalid-json');
    assert.equal(invalid.project, null);

    const unknown = sync.parseTunnelProjectConflictBody(
      JSON.stringify({ code: 'STALE', conflict: { exists: true, reason: 'etag-mismatch', etag: 'x', mtimeMs: 1, project: null, unreadable: 'weird' } }),
    );
    assert.equal(unknown.unreadable, null);
    const legacy = sync.parseTunnelProjectConflictBody(
      JSON.stringify({ code: 'STALE', conflict: { exists: false, reason: 'missing', etag: null, mtimeMs: null, project: null } }),
    );
    assert.equal(legacy.unreadable, null);
    assert.equal(legacy.exists, false);
  });

  it('CDK-R74-04e: server 409 — a PC file over 4MB returns exists:true, project:null, unreadable:"too-large" and stays untouched', async () => {
    await withServer('codock-r74-big-', async ({ port, token, workspaceDir }) => {
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      // 4MB + a few bytes of valid-looking JSON that still exceeds MAX_TUNNEL_EDITOR_PROJECT_BYTES.
      const padding = 'x'.repeat(4 * 1024 * 1024 + 16);
      const hugeRaw = JSON.stringify({ meta: { id: 'huge', name: '큰 파일' }, uiJson: '{}', tsCode: padding });
      assert.ok(Buffer.byteLength(hugeRaw, 'utf8') > 4 * 1024 * 1024);
      fs.writeFileSync(projectPath, hugeRaw);

      const stale = await putProject({ port, token, headers: { 'If-Match': '"tp-s256-0000000000000000000000000000000000000000000000000000000000000000-1"' } });
      assert.equal(stale.status, 409, stale.body);
      const json = JSON.parse(stale.body);
      assert.equal(json.code, 'STALE');
      assert.equal(json.conflict.exists, true);
      assert.equal(json.conflict.etag, null);
      assert.equal(json.conflict.project, null);
      assert.equal(json.conflict.unreadable, 'too-large');
      assert.equal(fs.readFileSync(projectPath, 'utf8'), hugeRaw, '409 must not touch the over-4MB file');

      const sync = syncModule();
      const parsed = sync.parseTunnelProjectConflictBody(stale.body);
      assert.equal(parsed.unreadable, 'too-large');
      assert.equal(sync.classifyTunnelConflictReloadPc({ exists: parsed.exists, hasPcProject: Boolean(parsed.project), unreadable: parsed.unreadable }), 'unreadable-too-large');
      // GET /api/project still answers 413 for the same file (unchanged R70 behaviour).
      const read = await httpRequest({ port, reqPath: '/api/project', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(read.status, 413);
    });
  });

  it('CDK-R74-04f: server 409 — a corrupt-JSON PC file returns exists:true, project:null, unreadable:"invalid-json" with its ETag', async () => {
    await withServer('codock-r74-corrupt-', async ({ port, token, workspaceDir }) => {
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      const corruptRaw = '{ "meta": { "id": "broken", ';
      fs.writeFileSync(projectPath, corruptRaw);

      const stale = await putProject({ port, token, headers: { 'If-Match': '"tp-s256-0000000000000000000000000000000000000000000000000000000000000000-1"' } });
      assert.equal(stale.status, 409, stale.body);
      const json = JSON.parse(stale.body);
      assert.equal(json.conflict.exists, true);
      assert.equal(json.conflict.project, null);
      assert.equal(json.conflict.unreadable, 'invalid-json');
      assert.equal(json.conflict.etag, syncModule().makeTunnelProjectEtag(corruptRaw));
      assert.equal(fs.readFileSync(projectPath, 'utf8'), corruptRaw, '409 must not hide or overwrite the corrupt file');

      // Deleted file still reports exists:false with unreadable:null (existing "missing" path).
      fs.unlinkSync(projectPath);
      const gone = await putProject({ port, token, headers: { 'If-Match': syncModule().makeTunnelProjectEtag(corruptRaw) } });
      assert.equal(gone.status, 409, gone.body);
      const goneJson = JSON.parse(gone.body);
      assert.equal(goneJson.conflict.exists, false);
      assert.equal(goneJson.conflict.reason, 'missing');
      assert.equal(goneJson.conflict.unreadable, null);
      assert.equal(
        syncModule().classifyTunnelConflictReloadPc({ exists: goneJson.conflict.exists, hasPcProject: Boolean(goneJson.conflict.project) }),
        'missing',
      );

      // A healthy file reports unreadable:null on a normal conflict too.
      fs.writeFileSync(projectPath, `${JSON.stringify(makeProject({ meta: { ...makeProject().meta, id: 'healthy' } }), null, 2)}\n`);
      const healthy = await putProject({ port, token, headers: { 'If-Match': '"tp-s256-0000000000000000000000000000000000000000000000000000000000000000-1"' } });
      assert.equal(healthy.status, 409, healthy.body);
      const healthyJson = JSON.parse(healthy.body);
      assert.equal(healthyJson.conflict.exists, true);
      assert.equal(healthyJson.conflict.unreadable, null);
      assert.equal(healthyJson.conflict.project.meta.id, 'healthy');
      assert.equal(
        syncModule().classifyTunnelConflictReloadPc({ exists: true, hasPcProject: true, unreadable: healthyJson.conflict.unreadable }),
        'apply-pc',
      );
    });
  });

  it('CDK-R74-04g: App.tsx keeps the banner + baseline for an unreadable PC file and only says "사라짐" in the missing branch', () => {
    const app = readLf('src/App.tsx');
    const idx = app.indexOf('const handleTunnelConflictReloadPc = useCallback(() => {');
    assert.ok(idx > -1);
    const slice = app.slice(idx, idx + 3200);
    assert.match(slice, /const outcome = classifyTunnelConflictReloadPc\(\{/);
    assert.match(slice, /exists: conflict\.exists === true,/);
    assert.match(slice, /hasPcProject: Boolean\(conflict\.pcProject\),/);
    assert.match(slice, /unreadable: conflict\.unreadable \?\? null,/);
    assert.match(slice, /if \(outcome === 'apply-pc' && conflict\.pcProject\) \{/);
    assert.match(slice, /if \(outcome === 'missing'\) \{/);
    // The unreadable branch notifies the clear copy and does NOT clear the conflict state/baseline.
    const unreadableIdx = slice.indexOf('// CDK-R74-04: PC 파일은 그대로 있는데');
    assert.ok(unreadableIdx > -1);
    const handlerEnd = slice.indexOf('}, [handleTunnelConflictRecheckPc, notify, tunnelSaveConflict]);', unreadableIdx);
    assert.ok(handlerEnd > unreadableIdx, 'handler end must be locatable');
    const unreadableSlice = slice.slice(unreadableIdx, handlerEnd);
    // CDK-R75-05: 「PC 파일 다시 확인」 now performs a real GET /api/project re-check (handleTunnelConflictRecheckPc)
    // instead of only showing a toast; the synchronous handler alone still never clears the banner/baseline.
    assert.match(unreadableSlice, /void handleTunnelConflictRecheckPc\(outcome\);/);
    assert.doesNotMatch(unreadableSlice, /setTunnelSaveConflict\(null\)/);
    assert.doesNotMatch(unreadableSlice, /tunnelEtagRef\.current = null/);
    assert.doesNotMatch(unreadableSlice, /tunnelLastSyncedHashRef\.current = null/);
    assert.doesNotMatch(unreadableSlice, /setTunnelSyncStatus\('new-project'\)/);
    assert.doesNotMatch(unreadableSlice, /사라져/);
    // "사라져" copy exists only inside the missing branch.
    assert.match(slice.slice(slice.indexOf("if (outcome === 'missing')"), unreadableIdx), /PC에서 프로젝트 파일이 사라져 새 프로젝트로 이어갑니다/);
    const disappeared = app.match(/PC에서 프로젝트 파일이 사라져/g) ?? [];
    assert.equal(disappeared.length, 1, 'the "사라져" copy must exist only in the missing branch');
    // Banner copy is built from the stored summary (exists / pcProject / unreadable).
    assert.match(app, /const tunnelSaveConflictInfo = tunnelSaveConflict\s*\?\s*tunnelSaveConflictCopy\(\{\s*exists: tunnelSaveConflict\.exists === true,\s*hasPcProject: Boolean\(tunnelSaveConflict\.pcProject\),\s*unreadable: tunnelSaveConflict\.unreadable \?\? null,\s*\}\)\s*:\s*null;/);
    assert.match(app, /unreadable\?: TunnelConflictPcUnreadable \| null;/);
  });

  // ── CDK-R74-05: async static lookups / isFileNoSymlink scope ──

  it('CDK-R74-05a: isFileNoSymlinkAsync uses fs.promises.lstat in the async handlers; getStatus keeps the sync helper', () => {
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(src, /function isFileNoSymlink\(filePath: string\): boolean \{/);
    assert.match(src, /async function isFileNoSymlinkAsync\(filePath: string\): Promise<boolean> \{/);
    const asyncFn = src.slice(src.indexOf('async function isFileNoSymlinkAsync'));
    assert.match(asyncFn.slice(0, 400), /const st = await fs\.promises\.lstat\(filePath\);/);
    assert.match(asyncFn.slice(0, 400), /return !st\.isSymbolicLink\(\) && st\.isFile\(\);/);
    // /api/session and start() await the async twin.
    assert.match(src, /hasProject: await isFileNoSymlinkAsync\(path\.join\(this\.workspaceDir, 'codock\.project\.json'\)\),/);
    assert.match(src, /if \(!\(await isFileNoSymlinkAsync\(path\.join\(this\.serveDir, 'index\.html'\)\)\)\) \{/);
    // getStatus() (sync public API) still uses the sync helper.
    const statusIdx = src.indexOf('getStatus(): TunnelEditorServerStatus {');
    const statusSlice = src.slice(statusIdx, statusIdx + 600);
    assert.match(statusSlice, /const hasProject = isFileNoSymlink\(path\.join\(this\.workspaceDir, 'codock\.project\.json'\)\);/);
    assert.match(statusSlice, /serveReady: isFileNoSymlink\(path\.join\(this\.serveDir, 'index\.html'\)\),/);
  });

  it('CDK-R74-05b: handleStatic is async — realpath/lstat pre-lookups await fs.promises, no fs.realpathSync / fs.lstatSync remain in it', () => {
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    assert.match(src, /await this\.handleStatic\(req, res, pathname, method\);/);
    assert.match(src, /private async handleStatic\(req: IncomingMessage, res: ServerResponse, rawPathname: string, method: string\): Promise<void> \{/);
    assert.match(src, /if \(!\(await isFileNoSymlinkAsync\(indexHtml\)\)\) \{/);
    assert.match(src, /realServeRoot = await fs\.promises\.realpath\(this\.serveDir\);/);
    assert.match(src, /const serveFile = async \(filePath: string\): Promise<void> => \{/);
    assert.match(src, /realFile = await fs\.promises\.realpath\(filePath\);/);
    assert.match(src, /exists = \(await fs\.promises\.lstat\(candidate\)\)\.isFile\(\);/);
    assert.match(src, /await serveFile\(indexHtml\);/);
    assert.match(src, /await serveFile\(candidate\);/);
    const start = src.indexOf('private async handleStatic(');
    const staticSlice = src.slice(start);
    assert.doesNotMatch(staticSlice, /fs\.realpathSync\(/);
    assert.doesNotMatch(staticSlice, /fs\.lstatSync\(/);
  });

  it('CDK-R74-05c: the audited O_NOFOLLOW fd-ownership block in serveFile stays intact (R70-08b / R71-04a contracts)', () => {
    const src = readLf('electron/cli/tunnelEditorServer.ts');
    const commentIdx = src.indexOf('// CDK-R74-05: async pre-lookups');
    assert.ok(commentIdx > -1, 'the R74-05 scope comment must document the kept-sync fd block');
    const staticSlice = src.slice(commentIdx);
    assert.match(staticSlice, /fd = fs\.openSync\(realFile, fs\.constants\.O_RDONLY \| noFollow\);/);
    assert.match(staticSlice, /const st = fs\.fstatSync\(fd\);/);
    assert.match(staticSlice, /stream = fs\.createReadStream\('', \{ fd, autoClose: true \}\);/);
    assert.match(staticSlice, /let fdOwnedByThisFrame = true;/);
    assert.match(staticSlice, /const closeFd = \(\): void => \{/);
    assert.match(staticSlice, /fdOwnedByThisFrame = false;\s*const activeStream = stream;/);
    assert.match(staticSlice, /res\.on\('close', \(\) => \{\s*if \(!activeStream\.destroyed\) activeStream\.destroy\(\);\s*\}\);/);
    // The comment documents why this block stays sync (audited fd-ownership contract).
    assert.match(staticSlice.slice(0, 600), /CDK-R74-05: async pre-lookups/);
    assert.match(staticSlice.slice(0, 900), /CDK-R70-08b, CDK-R71-04a/);
  });

  it('CDK-R74-05d: runtime — async handleStatic still serves index/assets/HEAD/SPA fallback, blocks symlink escape, and /api/session awaits the async hasProject', async () => {
    if (process.platform === 'win32') return; // symlink creation needs privileges on Windows runners
    const { TunnelEditorServer } = require(path.join(ROOT, 'dist-electron/electron/cli/tunnelEditorServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r74-static-'));
    const serveDir = path.join(tmpDir, 'dist');
    const workspaceDir = path.join(tmpDir, 'work');
    fs.mkdirSync(path.join(serveDir, 'assets'), { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.writeFileSync(path.join(serveDir, 'index.html'), '<!doctype html><div id="root"></div>');
    fs.writeFileSync(path.join(serveDir, 'assets', 'app.js'), 'console.log("r74");');
    fs.writeFileSync(path.join(tmpDir, 'secret.txt'), 'TOP-SECRET-R74');
    fs.symlinkSync(path.join(tmpDir, 'secret.txt'), path.join(serveDir, 'leak.txt'));
    // workspace codock.project.json as a symlink → /api/session hasProject must be false (async lstat).
    fs.symlinkSync(path.join(tmpDir, 'secret.txt'), path.join(workspaceDir, 'codock.project.json'));

    const server = new TunnelEditorServer({ workspaceDir, serveDir, port: 0 });
    const token = server.getToken();
    try {
      const status = await server.start();
      assert.equal(status.hasProject, false, 'getStatus (sync lstat) sees the symlink');
      assert.equal(status.serveReady, true);
      const port = status.port;

      const index = await httpRequest({ port, reqPath: '/' });
      assert.equal(index.status, 200);
      assert.match(index.body, /id="root"/);
      const asset = await httpRequest({ port, reqPath: '/assets/app.js' });
      assert.equal(asset.status, 200);
      assert.match(asset.headers['content-type'], /javascript/);
      assert.match(asset.body, /r74/);
      const head = await httpRequest({ port, reqPath: '/assets/app.js', method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.body, '');
      const leak = await httpRequest({ port, reqPath: '/leak.txt' });
      assert.ok(leak.status === 403 || leak.status === 404);
      assert.equal(leak.body.includes('TOP-SECRET-R74'), false);
      const spa = await httpRequest({ port, reqPath: '/some/route' });
      assert.equal(spa.status, 200);
      assert.match(spa.body, /id="root"/);
      const missing = await httpRequest({ port, reqPath: '/assets/nope.js' });
      assert.equal(missing.status, 404);

      const session = await httpRequest({ port, reqPath: '/api/session', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(session.status, 200);
      const sessionJson = JSON.parse(session.body);
      assert.equal(sessionJson.hasProject, false, '/api/session async lstat must reject the symlinked project');
      assert.equal(session.body.includes('TOP-SECRET-R74'), false);

      // A real project file → hasProject true.
      fs.unlinkSync(path.join(workspaceDir, 'codock.project.json'));
      fs.writeFileSync(path.join(workspaceDir, 'codock.project.json'), JSON.stringify(makeProject()));
      const session2 = await httpRequest({ port, reqPath: '/api/session', headers: { Authorization: `Bearer ${token}` } });
      assert.equal(JSON.parse(session2.body).hasProject, true);
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // ── CDK-R74-06: docs + immutable contracts ──

  it('CDK-R74-06a: Round 74 audit report documents CDK-R74-01..06 against the main@79926aa baseline and the new test count', () => {
    const report = readLf('audit/codock_deep_audit_round74_2026-12-27.md');
    for (const id of ['CDK-R74-01', 'CDK-R74-02', 'CDK-R74-03', 'CDK-R74-04', 'CDK-R74-05', 'CDK-R74-06']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /79926aa/);
    assert.match(report, /1,486/);
    assert.match(report, /1,510/);
    assert.match(report, /tunnel-shell/);
    assert.match(report, /presentTunnelShell/);
    assert.match(report, /planTunnelUnloadFlush/);
    assert.match(report, /classifyTunnelConflictReloadPc/);
    assert.match(report, /isFileNoSymlinkAsync/);
    assert.match(report, /handleStatic/);
  });

  it('CDK-R74-06b: user review guide gains a Round 74 section covering the iframe keep-alive, keepalive PUT, offline resume and 409 copy', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /## ⑫ Round 74/);
    for (const id of ['CDK-R74-01', 'CDK-R74-02', 'CDK-R74-03', 'CDK-R74-04', 'CDK-R74-05', 'CDK-R74-06']) {
      assert.ok(guide.includes(id), `guide must mention ${id}`);
    }
    assert.match(guide, /iframe/);
    assert.match(guide, /keepalive/);
    assert.match(guide, /codock-tunnel-shell-reconnect-overlay/);
    assert.match(guide, /PC 파일 다시 확인/);
  });

  it('CDK-R74-06c: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch, workflows untouched', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
    assert.equal(sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'), '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597');
    assert.equal(sha256File('tests/fixtures/smoke-app.flutter.BDM'), 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8');
    for (const rel of [
      'sdk/tunnel-shell.ts',
      'sdk/tunnel-project-sync.ts',
      'electron/cli/tunnelEditorServer.ts',
      'src/panels/TunnelShell.tsx',
      'tests/codock-round74-deep-audit.test.mjs',
      'audit/codock_deep_audit_round74_2026-12-27.md',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not use lookbehind regex`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
    }
    // App.tsx additions contain no lookbehind; tunnel token stays memory-only.
    const app = readLf('src/App.tsx');
    assert.doesNotMatch(app, /\(\?<[=!]/);
    assert.match(app, /const tunnelTokenRef = useRef<string \| null>\(null\);/);
    for (const line of app.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('//')) continue;
      if (/localStorage|sessionStorage/.test(line)) {
        assert.doesNotMatch(line, /tunnelTokenRef|readTunnelSessionTokenFromHash|\btoken\b/i, `storage line must not touch the tunnel token: ${trimmed}`);
      }
    }
    assert.doesNotMatch(app, /sessionStorage\.setItem/);
    // The shell still never renders or logs the token.
    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.doesNotMatch(shell, /\{location\.token\}/);
    assert.doesNotMatch(shell, /\{okLocation\.token\}/);
    assert.doesNotMatch(shell, /console\.(log|warn|error)\([^)]*token/i);
    // Cross-platform guard: .github workflows untouched by this round (macOS/Linux/Windows kept).
    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /build-macos/);
    assert.match(buildYml, /linux/);
    assert.match(buildYml, /windows/);
  });
});
