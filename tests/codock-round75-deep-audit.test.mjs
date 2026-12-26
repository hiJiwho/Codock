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

const VALID_TOKEN = `cdk_${'b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4'}`;
const VALID_TUNNEL = 'https://codock-demo-75.trycloudflare.com';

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
      id: 'r75-app',
      name: 'R75 편집기',
      version: '0.9.8',
      author: 'hiJiwho',
      description: 'R75 테스트용 앱',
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

function getProject({ port, token = VALID_TOKEN }) {
  return httpRequest({ port, reqPath: '/api/project', method: 'GET', headers: { Authorization: `Bearer ${token}` } });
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

const STALE_ETAG = '"tp-s256-0000000000000000000000000000000000000000000000000000000000000000-1"';

describe('Codock Round 75 — unload fast-path for large projects, disconnected retry guard, accurate non-object JSON copy, 404 first-edit creation, PC re-check GET & offline retry re-arm (CDK-R75-01..07)', () => {
  // ── CDK-R75-01: cheap size lower bound skips JSON.stringify + SHA-256 on unload ──

  it('CDK-R75-01a: estimateTunnelProjectBodyLowerBoundBytes sums only the large string fields (no serialize, no hash)', () => {
    const sync = syncModule();
    assert.equal(sync.estimateTunnelProjectBodyLowerBoundBytes(null), 0);
    assert.equal(sync.estimateTunnelProjectBodyLowerBoundBytes('x'), 0);
    assert.equal(sync.estimateTunnelProjectBodyLowerBoundBytes([1, 2, 3]), 0);
    const project = makeProject({
      uiJson: 'u'.repeat(1000),
      widgetUiJson: 'w'.repeat(250),
      tsCode: 't'.repeat(400),
      dartCode: 'd'.repeat(50),
      blocksXml: 'b'.repeat(120),
      customHtml: '<p>'.repeat(10),
      customCss: 'c'.repeat(33),
      workspaceDir: '/very/long/path/that/must/not/be/counted/at/all/'.repeat(20),
    });
    assert.equal(sync.estimateTunnelProjectBodyLowerBoundBytes(project), 1000 + 250 + 400 + 50 + 120 + 30 + 33);
    // Non-string values of those fields are ignored (never throw).
    assert.equal(
      sync.estimateTunnelProjectBodyLowerBoundBytes({ uiJson: 123, tsCode: null, blocksXml: { a: 1 }, dartCode: 'zz' }),
      2,
    );
    // The source claims no serialization inside the estimator.
    const src = readLf('sdk/tunnel-project-sync.ts');
    const fn = src.slice(src.indexOf('export function estimateTunnelProjectBodyLowerBoundBytes'));
    assert.match(fn.slice(0, 600), /typeof value === 'string'/);
    assert.doesNotMatch(fn.slice(0, 600), /JSON\.stringify|sha256Hex|computeTunnelProjectContentHash/);
  });

  it('CDK-R75-01b: the lower bound never exceeds the real PUT body byte length and the 64 KiB boundary is exact', () => {
    const sync = syncModule();
    const max = sync.TUNNEL_KEEPALIVE_MAX_BYTES;
    assert.equal(max, 64 * 1024);
    const samples = [
      makeProject(),
      makeProject({ uiJson: JSON.stringify({ ROOT: { props: { text: '한글 "따옴표" \\n 줄바꿈\n😀 이모지' } } }) }),
      makeProject({ tsCode: 'const s = "한글";\n'.repeat(500) }),
      makeProject({ uiJson: 'x'.repeat(max + 10) }),
    ];
    for (const sample of samples) {
      const lower = sync.estimateTunnelProjectBodyLowerBoundBytes(sample);
      const actual = Buffer.byteLength(sync.buildTunnelProjectSaveBody(sample), 'utf8');
      assert.ok(lower <= actual, `lower bound ${lower} must never exceed actual body bytes ${actual}`);
    }
    // Exactly 64 KiB of lower-bound text is NOT "definitely too large" — the exact path decides.
    const atCap = makeProject({ tsCode: 'a'.repeat(max), dartCode: '', blocksXml: '', uiJson: '' });
    assert.equal(sync.estimateTunnelProjectBodyLowerBoundBytes(atCap), max);
    assert.equal(sync.isTunnelUnloadProjectTooLarge(atCap), false);
    const overCap = makeProject({ tsCode: 'a'.repeat(max + 1), dartCode: '', blocksXml: '', uiJson: '' });
    assert.equal(sync.isTunnelUnloadProjectTooLarge(overCap), true);
    // Custom maxBytes is honoured (and invalid values fall back to the 64 KiB cap).
    assert.equal(sync.isTunnelUnloadProjectTooLarge(overCap, max + 1), false);
    assert.equal(sync.isTunnelUnloadProjectTooLarge(overCap, 100), true);
    assert.equal(sync.isTunnelUnloadProjectTooLarge(overCap, Number.NaN), true);
    assert.equal(sync.isTunnelUnloadProjectTooLarge(overCap, -5), true);
    // A non-object never trips the fast path.
    assert.equal(sync.isTunnelUnloadProjectTooLarge(null), false);
  });

  it('CDK-R75-01c: simulation — a big project takes the early draft-only path the full plan would have produced anyway', () => {
    const sync = syncModule();
    const big = makeProject({ uiJson: 'x'.repeat(70 * 1024) });
    assert.equal(sync.isTunnelUnloadProjectTooLarge(big), true);
    // Skipping the serialize/hash leads to the same answer the full plan gives with the real body bytes.
    const lower = sync.estimateTunnelProjectBodyLowerBoundBytes(big);
    assert.deepEqual(sync.planTunnelUnloadFlush(unloadInput({ bodyBytes: lower })), {
      action: 'draft-only',
      reason: 'too-large',
    });
    const actual = Buffer.byteLength(sync.buildTunnelProjectSaveBody(big), 'utf8');
    assert.deepEqual(sync.planTunnelUnloadFlush(unloadInput({ bodyBytes: actual })), {
      action: 'draft-only',
      reason: 'too-large',
    });
    // No earlier gate could have turned the big project into a keepalive PUT: keepalive needs ≤ 64 KiB.
    for (const status of ['idle', 'loading', 'conflict', 'offline', 'unauthorized', 'too-large', 'saving']) {
      assert.notEqual(sync.planTunnelUnloadFlush(unloadInput({ status, bodyBytes: lower })).action, 'keepalive-put');
    }
    // A small dirty project still keeps the keepalive path with its exact body bytes.
    const small = makeProject();
    assert.equal(sync.isTunnelUnloadProjectTooLarge(small), false);
    const smallBody = sync.buildTunnelProjectSaveBody(small);
    const smallBytes = Buffer.byteLength(smallBody, 'utf8');
    assert.deepEqual(sync.planTunnelUnloadFlush(unloadInput({ bodyBytes: smallBytes })), {
      action: 'keepalive-put',
      bodyBytes: smallBytes,
    });
  });

  it('CDK-R75-01d: App.tsx checks the cheap lower bound BEFORE buildTunnelProjectSaveBody / computeTunnelProjectContentHash in flushNow', () => {
    const app = readLf('src/App.tsx');
    const idx = app.indexOf('// CDK-R74-02: in tunnel mode, also push a small project');
    const slice = app.slice(idx, idx + 6200);
    const tunnelReturn = slice.indexOf('if (!tunnelEmbed) return;');
    const guardIdx = slice.indexOf('if (isTunnelUnloadProjectTooLarge(latest)) return;');
    const bodyIdx = slice.indexOf('const body = buildTunnelProjectSaveBody(latest);');
    const hashIdx = slice.indexOf('const sentHash = computeTunnelProjectContentHash(latest);');
    const planIdx = slice.indexOf('const plan = planTunnelUnloadFlush({');
    assert.ok(tunnelReturn > -1 && guardIdx > tunnelReturn, 'guard must sit in the tunnel branch');
    assert.ok(bodyIdx > guardIdx && hashIdx > guardIdx && planIdx > guardIdx, 'guard must precede serialize/hash/plan');
    assert.ok(slice.indexOf('writeLocalDraftThrottled(') < guardIdx, 'local draft is still written before the guard');
    assert.match(app, /import \{[\s\S]*?isTunnelUnloadProjectTooLarge,[\s\S]*?\} from '\.\.\/sdk\/tunnel-project-sync';/);
    assert.match(slice, /reqLoadGen/);
    // The guard only returns (no keepalive attempt for a project proven over 64 KiB).
    assert.doesNotMatch(slice.slice(guardIdx, bodyIdx), /fetch\(|new Blob|computeTunnelProjectContentHash/);
  });

  // ── CDK-R75-02: disconnected banner retry no longer recreates a loaded iframe on the first click ──

  it('CDK-R75-02a: classifyTunnelDisconnectedRetry reconnects first only for a loaded iframe, then recreates', () => {
    const sh = shellModule();
    assert.equal(sh.classifyTunnelDisconnectedRetry({ frameLoaded: false, reconnectAttempted: false }), 'recreate');
    assert.equal(sh.classifyTunnelDisconnectedRetry({ frameLoaded: false, reconnectAttempted: true }), 'recreate');
    assert.equal(sh.classifyTunnelDisconnectedRetry({ frameLoaded: true, reconnectAttempted: false }), 'reconnect');
    assert.equal(sh.classifyTunnelDisconnectedRetry({ frameLoaded: true, reconnectAttempted: true }), 'recreate');
    // Plain deterministic data, no token/URL leak.
    const out = sh.classifyTunnelDisconnectedRetry({ frameLoaded: true, reconnectAttempted: false });
    assert.equal(typeof out, 'string');
    assert.doesNotMatch(out, /cdk_|trycloudflare/);
  });

  it('CDK-R75-02b: simulation — frame error after load: first 「다시 연결」 re-probes session (iframe kept), a persistent error recreates', () => {
    const sh = shellModule();
    let reloadKey = 0;
    let sessionChecks = 0;
    let frameError = true;
    let frameLoaded = true;
    let reconnectAttempted = false;
    const click = () => {
      const action = sh.classifyTunnelDisconnectedRetry({ frameLoaded, reconnectAttempted });
      if (action === 'reconnect') {
        reconnectAttempted = true;
        sessionChecks += 1;
      } else {
        reconnectAttempted = false;
        frameError = false;
        reloadKey += 1;
      }
      return action;
    };
    assert.equal(click(), 'reconnect');
    assert.equal(reloadKey, 0, 'loaded iframe must not be recreated by the first click');
    assert.equal(sessionChecks, 1);
    assert.equal(frameError, true, 'the banner stays while the frame error persists');
    assert.equal(click(), 'recreate');
    assert.equal(reloadKey, 1);
    assert.equal(frameError, false, 'recreate clears the stale frame error');
    // onLoad resets the attempt → a later frame error reconnects first again.
    reconnectAttempted = false;
    frameError = true;
    assert.equal(click(), 'reconnect');
    assert.equal(reloadKey, 1);
    // Before the iframe ever loaded the button keeps the R70 behaviour (recreate immediately).
    frameLoaded = false;
    reconnectAttempted = false;
    assert.equal(click(), 'recreate');
    assert.equal(reloadKey, 2);
  });

  it('CDK-R75-02c: TunnelShell.tsx wires the disconnected banner to handleDisconnectedRetry and keeps refresh/reconnect routes intact', () => {
    const shell = readLf('src/panels/TunnelShell.tsx');
    assert.match(shell, /classifyTunnelDisconnectedRetry,/);
    assert.match(shell, /const disconnectedRetryRef = useRef\(false\);/);
    const start = shell.indexOf('const handleRetry = useCallback(() => {');
    const end = shell.indexOf('// Probe the session and start the iframe-load watchdog');
    const slice = shell.slice(start, end);
    assert.match(slice, /const handleDisconnectedRetry = useCallback\(\(\) => \{/);
    assert.match(slice, /const action = classifyTunnelDisconnectedRetry\(\{\s*frameLoaded,\s*reconnectAttempted: disconnectedRetryRef\.current,\s*\}\);/);
    assert.match(slice, /if \(action === 'reconnect'\) \{\s*disconnectedRetryRef\.current = true;\s*setSessionState\('checking'\);\s*if \(okLocation\) runSessionCheck\(okLocation\.tunnelUrl, okLocation\.token\);\s*return;\s*\}/);
    assert.match(slice, /disconnectedRetryRef\.current = false;\s*setFrameError\(false\);\s*handleRetry\(\);/);
    // The reconnect branch must not recreate the iframe.
    const branch = slice.slice(slice.indexOf("if (action === 'reconnect')"));
    const beforeRecreate = branch.slice(0, branch.indexOf('disconnectedRetryRef.current = false;'));
    assert.doesNotMatch(beforeRecreate, /setReloadKey|handleRetry/);
    // Only the disconnected banner uses handleDisconnectedRetry; header refresh stays handleRetry; cards stay handleReconnect.
    const disconnectedIdx = shell.indexOf("phase === 'disconnected'");
    assert.ok(disconnectedIdx > -1);
    assert.match(shell.slice(disconnectedIdx, disconnectedIdx + 1500), /onClick=\{handleDisconnectedRetry\}/);
    assert.equal((shell.match(/onClick=\{handleDisconnectedRetry\}/g) ?? []).length, 1);
    assert.equal((shell.match(/onAction=\{handleReconnect\}/g) ?? []).length, 2);
    const refreshIdx = shell.indexOf('data-testid="codock-tunnel-shell-refresh"');
    assert.match(shell.slice(refreshIdx, refreshIdx + 200), /onClick=\{handleRetry\}/);
    // The attempt flag resets on iframe load and when the link/retry effect restarts.
    assert.match(shell, /onLoad=\{\(\) => \{\s*setFrameLoaded\(true\);\s*setFrameError\(false\);\s*disconnectedRetryRef\.current = false;\s*\}\}/);
    assert.match(shell, /setFrameTimedOut\(false\);\s*disconnectedRetryRef\.current = false;\s*runSessionCheck\(url, sessionToken\);/);
    assert.doesNotMatch(shell, /setInterval\(/);
  });

  it('CDK-R75-02d: presentTunnelShell/deriveTunnelShellPhase still report disconnected with the iframe kept after load', () => {
    const sh = shellModule();
    const loaded = sh.presentTunnelShell({ sessionState: 'ok', frameLoaded: true, frameError: true, frameTimedOut: false });
    assert.equal(loaded.phase, 'disconnected');
    assert.equal(loaded.iframeMounted, true);
    assert.equal(loaded.overlay, 'none');
    const before = sh.presentTunnelShell({ sessionState: 'checking', frameLoaded: false, frameError: true, frameTimedOut: false });
    assert.equal(before.phase, 'disconnected');
    assert.equal(before.iframeMounted, false);
    assert.equal(before.preserveIframeOnRetry, false);
  });

  // ── CDK-R75-03: valid-JSON non-object files get an accurate copy ──

  it('CDK-R75-03a: server 409 — valid JSON that is not an object returns unreadable:"not-project-object" and stays untouched', async () => {
    await withServer('codock-r75-nonobject-', async ({ port, token, workspaceDir }) => {
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      for (const raw of ['[]', '123', '"hello"', 'null', 'true', '[{"meta":{"id":"x"}}]']) {
        fs.writeFileSync(projectPath, raw);
        const stale = await putProject({ port, token, headers: { 'If-Match': STALE_ETAG } });
        assert.equal(stale.status, 409, `${raw}: ${stale.body}`);
        const json = JSON.parse(stale.body);
        assert.equal(json.code, 'STALE');
        assert.equal(json.conflict.exists, true);
        assert.equal(json.conflict.project, null);
        assert.equal(json.conflict.unreadable, 'not-project-object', raw);
        assert.equal(fs.readFileSync(projectPath, 'utf8'), raw, '409 must never touch the file');
      }
      // A real JSON object file on the same path is still readable (unreadable:null).
      fs.writeFileSync(projectPath, JSON.stringify(makeProject()));
      const healthy = await putProject({ port, token, headers: { 'If-Match': STALE_ETAG } });
      assert.equal(healthy.status, 409, healthy.body);
      assert.equal(JSON.parse(healthy.body).conflict.unreadable, null);
      assert.equal(JSON.parse(healthy.body).conflict.project.meta.id, 'r75-app');
    });
  });

  it('CDK-R75-03b: server GET — corrupt JSON / non-object / too-large answer structured codes', async () => {
    await withServer('codock-r75-getcodes-', async ({ port, token, workspaceDir }) => {
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      fs.writeFileSync(projectPath, '{ "meta": { "id": "broken", ');
      const corrupt = await getProject({ port, token });
      assert.equal(corrupt.status, 500);
      assert.equal(JSON.parse(corrupt.body).code, 'INVALID_JSON');

      fs.writeFileSync(projectPath, '[]');
      const nonObject = await getProject({ port, token });
      assert.equal(nonObject.status, 500);
      assert.equal(JSON.parse(nonObject.body).code, 'NOT_PROJECT_OBJECT');

      const padding = 'x'.repeat(4 * 1024 * 1024 + 16);
      fs.writeFileSync(projectPath, JSON.stringify({ meta: { id: 'huge', name: '큰 파일' }, uiJson: '{}', tsCode: padding }));
      const tooLarge = await getProject({ port, token });
      assert.equal(tooLarge.status, 413);
      assert.equal(JSON.parse(tooLarge.body).code, 'TOO_LARGE');

      // A healthy object still reads 200 with the project.
      fs.writeFileSync(projectPath, JSON.stringify(makeProject()));
      const ok = await getProject({ port, token });
      assert.equal(ok.status, 200);
      assert.equal(JSON.parse(ok.body).project.meta.id, 'r75-app');
    });
  });

  it('CDK-R75-03c: classifyTunnelConflictReloadPc maps not-project-object and the copy says JSON is valid but not a project object', () => {
    const sync = syncModule();
    assert.equal(
      sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: false, unreadable: 'not-project-object' }),
      'unreadable-not-project-object',
    );
    // Existing outcomes are unchanged.
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: false, unreadable: 'invalid-json' }), 'unreadable-invalid-json');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: false, unreadable: 'too-large' }), 'unreadable-too-large');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: false, unreadable: null }), 'unreadable');
    assert.equal(sync.classifyTunnelConflictReloadPc({ exists: true, hasPcProject: true, unreadable: 'not-project-object' }), 'apply-pc');

    const copy = sync.tunnelConflictReloadPcUnreadableCopy('unreadable-not-project-object');
    assert.match(copy, /올바른 JSON이지만/);
    assert.match(copy, /프로젝트 형식\(JSON 객체\)/);
    assert.match(copy, /그대로 보관/);
    assert.doesNotMatch(copy, /손상/);
    assert.doesNotMatch(copy, /올바른 JSON이 아님/);
    assert.doesNotMatch(copy, /사라져|cdk_[0-9a-f]/i);
    // Syntax-error copy is still the R74 wording.
    const invalid = sync.tunnelConflictReloadPcUnreadableCopy('unreadable-invalid-json');
    assert.match(invalid, /손상되어\(올바른 JSON이 아님\)/);

    const banner = sync.tunnelSaveConflictCopy({ exists: true, hasPcProject: false, unreadable: 'not-project-object' });
    assert.equal(banner.title, 'PC 파일을 읽을 수 없어 덮어쓰지 않았습니다');
    assert.equal(banner.reloadPcLabel, 'PC 파일 다시 확인');
    assert.match(banner.message, /프로젝트 형식\(JSON 객체\)/);
    assert.doesNotMatch(banner.message, /손상/);
    assert.match(banner.overwriteTitle, /프로젝트 형식\(JSON 객체\)이 아닌 PC 파일/);
    assert.match(banner.overwriteTitle, /복구할 수 없습니다/);
  });

  it('CDK-R75-03d: parseTunnelProjectConflictBody keeps not-project-object, preserves invalid-json and rejects unknown values', () => {
    const sync = syncModule();
    const nonObject = sync.parseTunnelProjectConflictBody(
      JSON.stringify({ code: 'STALE', conflict: { exists: true, reason: 'etag-mismatch', etag: '"x"', mtimeMs: 1, project: null, unreadable: 'not-project-object' } }),
    );
    assert.equal(nonObject.unreadable, 'not-project-object');
    assert.equal(nonObject.project, null);
    assert.equal(nonObject.etag, '"x"');
    const invalid = sync.parseTunnelProjectConflictBody(
      JSON.stringify({ code: 'STALE', conflict: { exists: true, reason: 'etag-mismatch', etag: '"x"', mtimeMs: 1, project: null, unreadable: 'invalid-json' } }),
    );
    assert.equal(invalid.unreadable, 'invalid-json');
    const weird = sync.parseTunnelProjectConflictBody(
      JSON.stringify({ code: 'STALE', conflict: { exists: true, reason: 'etag-mismatch', etag: '"x"', mtimeMs: 1, project: null, unreadable: 'garbage' } }),
    );
    assert.equal(weird.unreadable, null);
  });

  it('CDK-R75-03e: server 409 — a corrupt-JSON file is still invalid-json (not mislabelled as a non-object)', async () => {
    await withServer('codock-r75-corrupt-', async ({ port, token, workspaceDir }) => {
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      fs.writeFileSync(projectPath, '{"meta": {"id": "broken",');
      const stale = await putProject({ port, token, headers: { 'If-Match': STALE_ETAG } });
      assert.equal(stale.status, 409, stale.body);
      const json = JSON.parse(stale.body);
      assert.equal(json.conflict.unreadable, 'invalid-json');
      assert.equal(json.conflict.project, null);
      const sync = syncModule();
      const parsed = sync.parseTunnelProjectConflictBody(stale.body);
      assert.equal(sync.classifyTunnelConflictReloadPc({ exists: parsed.exists, hasPcProject: Boolean(parsed.project), unreadable: parsed.unreadable }), 'unreadable-invalid-json');
    });
  });

  // ── CDK-R75-04: 404 (new-project) folder creates the file only after the first edit ──

  it('CDK-R75-04a: resolveTunnelAutoSaveContentChanged compares against the PC baseline, or the studio-entry seed when there is none', () => {
    const sync = syncModule();
    const seed = makeProject({ meta: { ...makeProject().meta, id: 'class-notice', name: '새 프로젝트' } });
    const edited = makeProject({ meta: { ...seed.meta }, tsCode: 'codock.toast("첫 편집", "info");\n' });
    const seedHash = sync.computeTunnelProjectContentHash(seed);
    const editedHash = sync.computeTunnelProjectContentHash(edited);

    // PC baseline exists → classic comparison (seed is ignored).
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: seedHash, newProjectSeed: null, currentHash: seedHash }), false);
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: seedHash, newProjectSeed: null, currentHash: editedHash }), true);
    // 404 folder (baseline null): untouched studio-entry content is NOT a change.
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, currentHash: seedHash }), false);
    // First real edit → changed.
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, currentHash: editedHash }), true);
    // No baseline and no seed (unknown) → changed (safe default).
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: null, currentHash: seedHash }), true);
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: undefined, newProjectSeed: undefined, currentHash: seedHash }), true);
    // Object key order does not matter (canonical hash).
    const reordered = JSON.parse(JSON.stringify(seed));
    const reversed = Object.fromEntries(Object.entries(reordered).reverse());
    assert.equal(sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, currentHash: sync.computeTunnelProjectContentHash(reversed) }), false);
  });

  it('CDK-R75-04b: simulation — 404 folder: entering studio does not auto-save; the first edit creates codock.project.json', () => {
    const sync = syncModule();
    let baselineHash = null;
    let seed = makeProject({ meta: { ...makeProject().meta, id: 'class-notice', name: '코딩 수업 공지' } });
    const runProbe = (current) => {
      const currentHash = sync.computeTunnelProjectContentHash(current);
      const contentChanged = sync.resolveTunnelAutoSaveContentChanged({ baselineHash, newProjectSeed: seed, currentHash });
      const decision = sync.classifyTunnelAutoSave({
        tunnelEmbed: true,
        screen: 'studio',
        hydrated: true,
        electronWorkspace: false,
        hasToken: true,
        draftConflictOpen: false,
        saveConflictOpen: false,
        tabConflict: false,
        status: baselineHash === null ? 'new-project' : 'saved',
        queuePending: 0,
        sameProjectAsPc: true,
        contentChanged,
      });
      return decision;
    };
    // Entering the studio without edits: baseline null + seed equal → unchanged → no PUT.
    assert.deepEqual(runProbe(seed), { action: 'skip', reason: 'unchanged' });
    // Flush path agrees: no keepalive PUT for the untouched seed.
    assert.equal(
      sync.resolveTunnelAutoSaveContentChanged({ baselineHash: null, newProjectSeed: seed, currentHash: sync.computeTunnelProjectContentHash(seed) }),
      false,
    );
    // First edit → schedule 1500ms.
    const edited = { ...seed, tsCode: `${seed.tsCode}\ncodock.toast("첫 편집", "info");\n` };
    assert.deepEqual(runProbe(edited), { action: 'schedule', delayMs: 1500 });
    // Save succeeds → baseline follows the edited content → unchanged again.
    baselineHash = sync.computeTunnelProjectContentHash(edited);
    seed = null;
    assert.deepEqual(runProbe(edited), { action: 'skip', reason: 'unchanged' });
    // Second edit → schedule again.
    const edited2 = { ...edited, tsCode: `${edited.tsCode}\n// 둘째 편집\n` };
    assert.deepEqual(runProbe(edited2), { action: 'schedule', delayMs: 1500 });
  });

  it('CDK-R75-04c: App.tsx seeds the untouched new-project content in the auto-save effect and uses the shared resolver in timer + flush', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelNewProjectSeedRef = useRef<CodockProject \| null>\(null\);/);
    const effectIdx = app.indexOf('// CDK-R73-01: tunnel embed mode — debounced auto-save of the PC workspace file');
    // CDK-R76-01/02: the effect grew (snapshot capture + async memoized hash) → 5600 chars.
    const slice = app.slice(effectIdx, effectIdx + 5600);
    assert.match(slice, /if \(screen !== 'studio'\) \{\s*tunnelNewProjectSeedRef\.current = null;\s*\} else if \(\s*tunnelSyncStatus === 'new-project' &&\s*tunnelLastSyncedHashRef\.current === null &&\s*tunnelNewProjectSeedRef\.current === null\s*\) \{\s*tunnelNewProjectSeedRef\.current = latestProjectRef\.current;\s*\}/);
    // CDK-R76-02: the memoized seed hash is passed alongside the seed (no seed re-hash per edit).
    assert.match(slice, /contentChanged: resolveTunnelAutoSaveContentChanged\(\{\s*baselineHash: tunnelLastSyncedHashRef\.current,\s*newProjectSeed: seed,\s*newProjectSeedHash,\s*currentHash,\s*\}\)/);
    assert.match(app, /import \{[\s\S]*?resolveTunnelAutoSaveContentChanged,[\s\S]*?\} from '\.\.\/sdk\/tunnel-project-sync';/);
    // Flush effect uses the same seed-aware resolver.
    const flushIdx = app.indexOf('// CDK-R74-02: in tunnel mode, also push a small project');
    const flush = app.slice(flushIdx, flushIdx + 6200);
    assert.match(flush, /contentChanged: resolveTunnelAutoSaveContentChanged\(\{\s*baselineHash: tunnelLastSyncedHashRef\.current,\s*newProjectSeed: tunnelNewProjectSeedRef\.current,\s*currentHash: sentHash,\s*\}\)/);
    // The baseline is still cleared on 404 and set on load/save (unchanged R73 contract).
    assert.match(app, /tunnelLastSyncedHashRef\.current = computeTunnelProjectContentHash\(loaded\);/);
  });

  it('CDK-R75-04d: manual save (Ctrl+S) is never blocked by the new-project seed', () => {
    const app = readLf('src/App.tsx');
    const handleSaveIdx = app.indexOf('const handleSave = useCallback(async () => {');
    assert.ok(handleSaveIdx > -1);
    const saveSlice = app.slice(handleSaveIdx, handleSaveIdx + 2600);
    assert.match(saveSlice, /const savePlan = planTunnelWebSave\(\{ tunnelEmbed, hasStorage: Boolean\(storage\) \}\);/);
    // The manual save path never consults the seed ref.
    assert.doesNotMatch(saveSlice, /tunnelNewProjectSeedRef/);
  });

  // ── CDK-R75-05: 「PC 파일 다시 확인」 performs a real GET /api/project re-check ──

  it('CDK-R75-05a: classifyTunnelPcRecheck maps every GET re-check answer to an action', () => {
    const sync = syncModule();
    assert.equal(sync.classifyTunnelPcRecheck({ status: 200, parsedOk: true, errorCode: null }), 'apply-pc');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 200, parsedOk: false, errorCode: null }), 'unreadable-not-project-object');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 404 }), 'missing');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 413 }), 'unreadable-too-large');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 401 }), 'unauthorized');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 403 }), 'unauthorized');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 500, errorCode: 'INVALID_JSON' }), 'unreadable-invalid-json');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 500, errorCode: 'NOT_PROJECT_OBJECT' }), 'unreadable-not-project-object');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 500, errorCode: 'TOO_LARGE' }), 'unreadable-too-large');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 500, errorCode: 'invalid_json' }), 'unreadable-invalid-json');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 500, errorCode: null }), 'error');
    assert.equal(sync.classifyTunnelPcRecheck({ status: 418, errorCode: null }), 'error');
    assert.equal(sync.classifyTunnelPcRecheck({ status: null, errorCode: null }), 'error');
    assert.equal(sync.classifyTunnelPcRecheck({ status: undefined }), 'error');
    // Every unreadable outcome has a Korean copy that keeps the file and mentions overwrite.
    for (const kind of ['unreadable-too-large', 'unreadable-invalid-json', 'unreadable-not-project-object']) {
      const text = sync.tunnelConflictReloadPcUnreadableCopy(kind);
      assert.match(text, /그대로 보관/);
      assert.match(text, /덮어쓰기/);
    }
  });

  it('CDK-R75-05b: real server — corrupt file 409 → GET 500 INVALID_JSON → fixed file GET 200 → apply-pc with the new etag/baseline', async () => {
    await withServer('codock-r75-recheck-corrupt-', async ({ port, token, workspaceDir }) => {
      const sync = syncModule();
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      fs.writeFileSync(projectPath, '{ "meta": { "id": "broken", ');
      const stale = await putProject({ port, token, headers: { 'If-Match': STALE_ETAG } });
      assert.equal(stale.status, 409);
      const conflict = sync.parseTunnelProjectConflictBody(stale.body);
      assert.equal(conflict.unreadable, 'invalid-json');
      assert.equal(sync.classifyTunnelConflictReloadPc({ exists: conflict.exists, hasPcProject: Boolean(conflict.project), unreadable: conflict.unreadable }), 'unreadable-invalid-json');

      // 「PC 파일 다시 확인」 while still broken → GET 500 INVALID_JSON → still unreadable.
      const stillBroken = await getProject({ port, token });
      assert.equal(stillBroken.status, 500);
      const infoBroken = sync.parseTunnelProjectErrorBody(stillBroken.body);
      assert.equal(infoBroken.code, 'INVALID_JSON');
      assert.equal(sync.classifyTunnelPcRecheck({ status: stillBroken.status, parsedOk: false, errorCode: infoBroken.code }), 'unreadable-invalid-json');

      // The user repairs the file → GET 200 → parse → apply-pc.
      const repaired = makeProject({ meta: { ...makeProject().meta, id: 'repaired', name: '고친 프로젝트' } });
      fs.writeFileSync(projectPath, `${JSON.stringify(repaired, null, 2)}\n`);
      const fixed = await getProject({ port, token });
      assert.equal(fixed.status, 200);
      const parsed = sync.parseTunnelProjectResponseBody(fixed.body);
      assert.equal(parsed.ok, true);
      assert.equal(sync.classifyTunnelPcRecheck({ status: fixed.status, parsedOk: parsed.ok, errorCode: null }), 'apply-pc');
      assert.equal(parsed.project.meta.id, 'repaired');
      const rawOnDisk = fs.readFileSync(projectPath, 'utf8');
      assert.equal(parsed.etag, sync.makeTunnelProjectEtag(rawOnDisk));
      assert.equal(parsed.etag, fixed.headers.etag);
      // Applying the re-read content sets the baseline hash to the repaired file.
      const baseline = sync.computeTunnelProjectContentHash(parsed.project);
      assert.equal(sync.classifyTunnelAutoSave({
        tunnelEmbed: true, screen: 'studio', hydrated: true, electronWorkspace: false, hasToken: true,
        draftConflictOpen: false, saveConflictOpen: false, tabConflict: false, status: 'loaded', queuePending: 0,
        sameProjectAsPc: true, contentChanged: baseline !== sync.computeTunnelProjectContentHash(repaired),
      }).action, 'skip');
    });
  });

  it('CDK-R75-05c: real server — `[]` file 409 not-project-object → GET 500 NOT_PROJECT_OBJECT → deleted file GET 404 → missing', async () => {
    await withServer('codock-r75-recheck-nonobject-', async ({ port, token, workspaceDir }) => {
      const sync = syncModule();
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      fs.writeFileSync(projectPath, '[]');
      const stale = await putProject({ port, token, headers: { 'If-Match': STALE_ETAG } });
      assert.equal(stale.status, 409);
      const conflict = sync.parseTunnelProjectConflictBody(stale.body);
      assert.equal(conflict.unreadable, 'not-project-object');
      const outcome = sync.classifyTunnelConflictReloadPc({ exists: conflict.exists, hasPcProject: Boolean(conflict.project), unreadable: conflict.unreadable });
      assert.equal(outcome, 'unreadable-not-project-object');
      assert.match(sync.tunnelConflictReloadPcUnreadableCopy(outcome), /올바른 JSON이지만 프로젝트 형식\(JSON 객체\)이 아니/);

      const recheck = await getProject({ port, token });
      assert.equal(recheck.status, 500);
      const info = sync.parseTunnelProjectErrorBody(recheck.body);
      assert.equal(info.code, 'NOT_PROJECT_OBJECT');
      assert.equal(sync.classifyTunnelPcRecheck({ status: recheck.status, parsedOk: false, errorCode: info.code }), 'unreadable-not-project-object');

      // File deleted → GET 404 → missing (new-project path).
      fs.unlinkSync(projectPath);
      const gone = await getProject({ port, token });
      assert.equal(gone.status, 404);
      assert.equal(sync.classifyTunnelPcRecheck({ status: gone.status, parsedOk: false, errorCode: null }), 'missing');
    });
  });

  it('CDK-R75-05d: real server — over-4MB file 409 too-large → GET 413 TOO_LARGE → replaced with a small file GET 200 → apply-pc', async () => {
    await withServer('codock-r75-recheck-big-', async ({ port, token, workspaceDir }) => {
      const sync = syncModule();
      const projectPath = path.join(workspaceDir, 'codock.project.json');
      const padding = 'x'.repeat(4 * 1024 * 1024 + 16);
      fs.writeFileSync(projectPath, JSON.stringify({ meta: { id: 'huge', name: '큰 파일' }, uiJson: '{}', tsCode: padding }));
      const stale = await putProject({ port, token, headers: { 'If-Match': STALE_ETAG } });
      assert.equal(stale.status, 409);
      assert.equal(sync.parseTunnelProjectConflictBody(stale.body).unreadable, 'too-large');

      const recheck = await getProject({ port, token });
      assert.equal(recheck.status, 413);
      assert.equal(JSON.parse(recheck.body).code, 'TOO_LARGE');
      assert.equal(sync.classifyTunnelPcRecheck({ status: recheck.status, parsedOk: false, errorCode: JSON.parse(recheck.body).code }), 'unreadable-too-large');

      // Replaced by a small valid project → GET 200 → apply-pc.
      fs.writeFileSync(projectPath, `${JSON.stringify(makeProject({ meta: { ...makeProject().meta, id: 'small-again' } }), null, 2)}\n`);
      const fixed = await getProject({ port, token });
      assert.equal(fixed.status, 200);
      const parsed = sync.parseTunnelProjectResponseBody(fixed.body);
      assert.equal(parsed.ok, true);
      assert.equal(sync.classifyTunnelPcRecheck({ status: fixed.status, parsedOk: parsed.ok, errorCode: null }), 'apply-pc');
      assert.equal(parsed.project.meta.id, 'small-again');
    });
  });

  it('CDK-R75-05e: App.tsx wires 「PC 파일 다시 확인」 to a real GET /api/project re-check and applies the recovered file', () => {
    const app = readLf('src/App.tsx');
    const recheckIdx = app.indexOf('const handleTunnelConflictRecheckPc = useCallback(');
    assert.ok(recheckIdx > -1, 'recheck callback must exist');
    const recheckEnd = app.indexOf('// CDK-R72-04: resolve the 409 stale-save banner', recheckIdx);
    assert.ok(recheckEnd > recheckIdx, 'recheck callback end must be locatable');
    const recheck = app.slice(recheckIdx, recheckEnd);
    assert.match(recheck, /async \(unreadableOutcome: TunnelConflictReloadPcOutcome\) => \{/);
    assert.match(recheck, /const token = tunnelTokenRef\.current;/);
    assert.match(recheck, /if \(!token\) \{\s*notify\(tunnelConflictReloadPcUnreadableCopy\(unreadableOutcome\)\);\s*return;\s*\}/);
    assert.match(recheck, /method: 'GET',\s*headers: buildTunnelProjectAuthHeaders\(token\),\s*cache: 'no-store',\s*credentials: 'omit',\s*referrerPolicy: 'no-referrer',\s*signal: controller\.signal,/);
    assert.match(recheck, /const parsed = parseTunnelProjectResponseBody\(bodyText\);/);
    assert.match(recheck, /const kind = classifyTunnelPcRecheck\(\{ status: res\.status, parsedOk: parsed\.ok, errorCode: null \}\);/);
    assert.match(recheck, /const errorInfo = parseTunnelProjectErrorBody\(bodyText\);/);
    assert.match(recheck, /classifyTunnelPcRecheck\(\{ status: res\.status, parsedOk: false, errorCode: errorInfo\.code \}\)/);
    // apply-pc resets the baseline from the re-read file and closes the banner.
    const applySlice = recheck.slice(recheck.indexOf("if (kind === 'apply-pc' && parsed.ok)"), recheck.indexOf("notify(tunnelConflictReloadPcUnreadableCopy('unreadable-not-project-object'))"));
    assert.match(applySlice, /tunnelEtagRef\.current = parsed\.etag;/);
    assert.match(applySlice, /tunnelMtimeMsRef\.current = parsed\.mtimeMs;/);
    assert.match(applySlice, /tunnelLastSyncedHashRef\.current = computeTunnelProjectContentHash\(loaded\);/);
    assert.match(applySlice, /tunnelLastSyncedProjectIdRef\.current = loaded\.meta\?\.id \?\? null;/);
    assert.match(applySlice, /setTunnelSaveConflict\(null\);/);
    assert.match(applySlice, /setTunnelSyncStatus\(tunnelProjectSyncFromLoad\('ok'\)\);/);
    // Missing (file deleted) inside the recheck clears the baseline and goes new-project.
    const missingSlice = recheck.slice(recheck.indexOf("if (kind === 'missing')"), recheck.indexOf("if (kind === 'unauthorized')"));
    assert.match(missingSlice, /setTunnelSaveConflict\(null\);/);
    assert.match(missingSlice, /tunnelEtagRef\.current = null;/);
    assert.match(missingSlice, /tunnelLastSyncedHashRef\.current = null;/);
    assert.match(missingSlice, /setTunnelSyncStatus\('new-project'\);/);
    // Timeout + abort signal + Korean failure notice.
    assert.match(recheck, /window\.setTimeout\(\(\) => controller\.abort\(\), TUNNEL_PROJECT_SYNC_TIMEOUT_MS\)/);
    assert.match(recheck, /PC에 연결할 수 없어 파일을 다시 확인하지 못했습니다/);
    assert.doesNotMatch(recheck, /console\./);
    // Token never logged/rendered.
    for (const line of recheck.split('\n')) {
      if (/localStorage|sessionStorage/.test(line)) assert.doesNotMatch(line, /token/i);
    }
  });

  it('CDK-R75-05f: handleTunnelConflictReloadPc routes the unreadable branch to the re-check without clearing the banner/baseline synchronously', () => {
    const app = readLf('src/App.tsx');
    const idx = app.indexOf('const handleTunnelConflictReloadPc = useCallback(() => {');
    const slice = app.slice(idx, idx + 3200);
    const unreadableIdx = slice.indexOf('// CDK-R74-04: PC 파일은 그대로 있는데');
    assert.ok(unreadableIdx > -1);
    const handlerEnd = slice.indexOf('}, [handleTunnelConflictRecheckPc, notify, tunnelSaveConflict]);', unreadableIdx);
    assert.ok(handlerEnd > unreadableIdx);
    const unreadableSlice = slice.slice(unreadableIdx, handlerEnd);
    assert.match(unreadableSlice, /void handleTunnelConflictRecheckPc\(outcome\);/);
    assert.doesNotMatch(unreadableSlice, /setTunnelSaveConflict\(null\)/);
    assert.doesNotMatch(unreadableSlice, /tunnelEtagRef\.current = null/);
    assert.doesNotMatch(unreadableSlice, /tunnelLastSyncedHashRef\.current = null/);
    assert.doesNotMatch(unreadableSlice, /setTunnelSyncStatus\('new-project'\)/);
    assert.doesNotMatch(unreadableSlice, /사라져/);
    // Imports needed by the re-check exist.
    assert.match(app, /import \{[\s\S]*?classifyTunnelPcRecheck,[\s\S]*?parseTunnelProjectErrorBody,[\s\S]*?\} from '\.\.\/sdk\/tunnel-project-sync';/);
    assert.match(app, /import \{[\s\S]*?type TunnelConflictReloadPcOutcome,[\s\S]*?\} from '\.\.\/sdk\/tunnel-project-sync';/);
  });

  // ── CDK-R75-06: offline backoff re-arms on a new edit after the attempt cap is spent ──

  it('CDK-R75-06a: resolveTunnelOfflineRetryAttempt resets a spent offline backoff only when a new edit arrived', () => {
    const sync = syncModule();
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: 0, editedSinceLastAttempt: false }), 0);
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: 3, editedSinceLastAttempt: true }), 3);
    // Cap reached: stays 5 without an edit, restarts at 0 after an edit.
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: 5, editedSinceLastAttempt: false }), 5);
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: 5, editedSinceLastAttempt: true }), 0);
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: 50, editedSinceLastAttempt: false }), 5);
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: 50, editedSinceLastAttempt: true }), 0);
    // Non-offline states are untouched (no reset side effect for loaded/saved/etc.).
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'saved', attempt: 5, editedSinceLastAttempt: true }), 5);
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'loading', attempt: 2, editedSinceLastAttempt: false }), 2);
    // Defensive numeric handling.
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: -1, editedSinceLastAttempt: true }), 0);
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: Number.NaN, editedSinceLastAttempt: true }), 0);
    assert.equal(sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt: 2.9, editedSinceLastAttempt: false }), 2);
  });

  it('CDK-R75-06b: simulation — offline backoff 5 attempts → blocked; a new edit re-arms 5s; no edit stays blocked', () => {
    const sync = syncModule();
    const base = {
      tunnelEmbed: true, screen: 'studio', hydrated: true, electronWorkspace: false, hasToken: true,
      draftConflictOpen: false, saveConflictOpen: false, tabConflict: false, status: 'offline', queuePending: 0,
      sameProjectAsPc: true, contentChanged: true, online: true,
    };
    let attempt = 0;
    const delays = [];
    for (let i = 0; i < 8; i += 1) {
      const decision = sync.classifyTunnelAutoSave({ ...base, offlineRetryAttempt: attempt });
      if (decision.action !== 'schedule') break;
      delays.push(decision.delayMs);
      attempt += 1;
    }
    assert.deepEqual(delays, [5000, 15000, 60000, 60000, 60000]);
    assert.equal(attempt, sync.TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS);
    assert.deepEqual(sync.classifyTunnelAutoSave({ ...base, offlineRetryAttempt: attempt }), { action: 'skip', reason: 'status-blocked' });

    // No new edit: the effect re-run (same project snapshot) keeps the exhausted state blocked.
    attempt = sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt, editedSinceLastAttempt: false });
    assert.equal(attempt, 5);
    assert.deepEqual(sync.classifyTunnelAutoSave({ ...base, offlineRetryAttempt: attempt }), { action: 'skip', reason: 'status-blocked' });

    // New edit: counter resets → first backoff fires again.
    attempt = sync.resolveTunnelOfflineRetryAttempt({ status: 'offline', attempt, editedSinceLastAttempt: true });
    assert.equal(attempt, 0);
    assert.deepEqual(sync.classifyTunnelAutoSave({ ...base, offlineRetryAttempt: attempt }), { action: 'schedule', delayMs: 5000, retry: 'offline' });
    // And the full 5-step schedule is available again.
    attempt += 1;
    const second = sync.classifyTunnelAutoSave({ ...base, offlineRetryAttempt: attempt });
    assert.deepEqual(second, { action: 'schedule', delayMs: 15000, retry: 'offline' });
  });

  it('CDK-R75-06c: App.tsx tracks the attempted edit snapshot and resolves the counter in the auto-save effect', () => {
    const app = readLf('src/App.tsx');
    assert.match(app, /const tunnelOfflineAttemptProjectRef = useRef<CodockProject \| null>\(null\);/);
    const effectIdx = app.indexOf('// CDK-R73-01: tunnel embed mode — debounced auto-save of the PC workspace file');
    // CDK-R76-01/02: the effect grew (snapshot capture + async memoized hash) → 5600 chars.
    const slice = app.slice(effectIdx, effectIdx + 5600);
    assert.match(slice, /tunnelOfflineRetryAttemptRef\.current = resolveTunnelOfflineRetryAttempt\(\{\s*status: tunnelSyncStatus,\s*attempt: tunnelOfflineRetryAttemptRef\.current,\s*editedSinceLastAttempt: latestProjectRef\.current !== tunnelOfflineAttemptProjectRef\.current,\s*\}\);/);
    // CDK-R76-01: hashes through the memoized async resolver, then records the captured snapshot.
    assert.match(slice, /tunnelAutoSaveTimerRef\.current = null;\s*const snapshot = latestProjectRef\.current;\s*void \(async \(\) => \{[\s\S]*?\/\/ CDK-R75-06: remember which editor snapshot this attempt ran for \(next edit → re-arm\)\.\s*tunnelOfflineAttemptProjectRef\.current = snapshot;/);
    // Existing R74 contract kept: the increment line + success/online resets.
    assert.match(app, /if \(decision\.retry === 'offline'\) tunnelOfflineRetryAttemptRef\.current \+= 1;/);
    assert.match(app, /import \{[\s\S]*?resolveTunnelOfflineRetryAttempt,[\s\S]*?\} from '\.\.\/sdk\/tunnel-project-sync';/);
    // The resolve call happens before the scheduleProbe (so the probe sees the reset counter).
    assert.ok(slice.indexOf('resolveTunnelOfflineRetryAttempt(') < slice.indexOf('const scheduleProbe = classifyTunnelAutoSave({'));
    // The timer records the snapshot only after the hash inside the timer (CDK-R76-01: memoized async resolver).
    const hashCalls = slice.match(/computeTunnelProjectContentHash\(/g) ?? [];
    assert.equal(hashCalls.length, 0);
    assert.ok(slice.indexOf('tunnelOfflineAttemptProjectRef.current = snapshot;') > slice.indexOf('const timer = window.setTimeout'));
  });

  // ── CDK-R75-07: docs + immutable contracts ──

  it('CDK-R75-07a: Round 75 audit report documents CDK-R75-01..07 against the main@16e5715 baseline and the new test count', () => {
    const report = readLf('audit/codock_deep_audit_round75_2026-12-27.md');
    for (const id of ['CDK-R75-01', 'CDK-R75-02', 'CDK-R75-03', 'CDK-R75-04', 'CDK-R75-05', 'CDK-R75-06', 'CDK-R75-07']) {
      assert.ok(report.includes(id), `audit report must mention ${id}`);
    }
    assert.match(report, /16e5715/);
    assert.match(report, /1,520/);
    assert.match(report, /1,545/);
    assert.match(report, /isTunnelUnloadProjectTooLarge/);
    assert.match(report, /classifyTunnelDisconnectedRetry/);
    assert.match(report, /not-project-object/);
    assert.match(report, /resolveTunnelAutoSaveContentChanged/);
    assert.match(report, /classifyTunnelPcRecheck/);
    assert.match(report, /resolveTunnelOfflineRetryAttempt/);
  });

  it('CDK-R75-07b: user review guide gains a Round 75 section covering the unload fast path, disconnected retry, 404 first edit, re-check and re-arm', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /## ⑬ Round 75/);
    for (const id of ['CDK-R75-01', 'CDK-R75-02', 'CDK-R75-03', 'CDK-R75-04', 'CDK-R75-05', 'CDK-R75-06', 'CDK-R75-07']) {
      assert.ok(guide.includes(id), `guide must mention ${id}`);
    }
    assert.match(guide, /PC 파일 다시 확인/);
    assert.match(guide, /프로젝트 형식\(JSON 객체\)/);
    assert.match(guide, /첫 편집/);
    assert.match(guide, /1,545/);
  });

  it('CDK-R75-07c: immutable contracts preserved — googleDriveSync warn lines 134/402, fixture SHA-256, no lookbehind, no empty catch, workflows untouched', () => {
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
      'tests/codock-round75-deep-audit.test.mjs',
      'audit/codock_deep_audit_round75_2026-12-27.md',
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
    // Pure sdk module: no Node/DOM imports (CDK-R76-01 adds globalThis WebCrypto `subtle.digest` for
    // large payloads only, with the pure-JS sha256Hex sync fallback).
    const sync = readLf('sdk/tunnel-project-sync.ts');
    assert.doesNotMatch(sync, /from 'node:crypto'|from 'crypto'|require\(/);
    assert.match(sync, /export async function sha256HexAsync\(/);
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
    // Forbidden files untouched: only build.yml exists in .github/workflows and it carries no R75 marker.
    assert.deepEqual(fs.readdirSync(path.join(ROOT, '.github/workflows')).sort(), ['build.yml']);
    assert.doesNotMatch(readLf('.github/workflows/build.yml'), /CDK-R75/);
  });
});
