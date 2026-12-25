import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { EventEmitter, getEventListeners } from 'node:events';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

const { exportFlutterBdm, runCompilerProcessAsync } = require(
  path.join(ROOT, 'dist-electron', 'electron', 'exporters', 'flutterBdmExporter.js')
);
const {
  computeFileSha256,
  parseElectronShasums256,
  fetchExpectedElectronSha256,
  cleanupStaleStagingEntries,
} = require(path.join(ROOT, 'dist-electron', 'electron', 'exporters', 'electronExporter.js'));
const { terminateProcessTree, buildWindowsCmdCommandLine } = require(
  path.join(ROOT, 'dist-electron', 'electron', 'securityGuards.js')
);
const {
  CodockMcpServer,
  isAllowedHostHeader,
  resolveAllowedCorsOrigin,
  loadProjectFromDir,
} = require(path.join(ROOT, 'dist-electron', 'electron', 'mcp', 'mcpServer.js'));

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function loadDriveSyncModule(mockGlobals) {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'googleDriveSync.ts'), 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', 'window', 'document', 'fetch', transpiled);
  fn(
    mod.exports,
    () => {
      throw new Error('unexpected require');
    },
    mod,
    mockGlobals.window,
    mockGlobals.document,
    mockGlobals.fetch
  );
  return mod.exports;
}

function makeMinimalFlutterProject(id = 'r37-async-test') {
  return {
    meta: {
      id,
      name: 'R37 Async Test',
      version: '1.0.0',
      description: 'Round 37 test project',
      author: 'Codock',
      category: 'education',
      projectKind: 'bodock-flutter',
      widgetEnabled: false,
    },
    uiJson: JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        isCanvas: true,
        props: {},
        displayName: 'Page',
        nodes: [],
        linkedNodes: {},
      },
    }),
    tsCode: 'codock.onStart(() => {});',
    blocksXml: '',
    assets: [],
  };
}

function makeFakeCompilerScript(dir, name, jsBody) {
  if (process.platform === 'win32') {
    const jsPath = path.join(dir, `${name}.cjs`);
    const cmdPath = path.join(dir, `${name}.cmd`);
    fs.writeFileSync(jsPath, jsBody, 'utf8');
    fs.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${jsPath}" %*\r\n`, 'utf8');
    return cmdPath;
  }
  const scriptPath = path.join(dir, `${name}.sh`);
  const jsPath = path.join(dir, `${name}.cjs`);
  fs.writeFileSync(jsPath, jsBody, 'utf8');
  fs.writeFileSync(scriptPath, `#!/bin/sh\nexec "${process.execPath}" "${jsPath}" "$@"\n`, 'utf8');
  fs.chmodSync(scriptPath, 0o755);
  return scriptPath;
}

function httpRequest(port, { method = 'POST', path: reqPath = '/mcp', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

describe('Codock Round 37 deep audit regressions (CDK-R37-01..10)', () => {
  it('CDK-R37-01: flutterBdmExporter uses async spawn + AbortSignal propagation with instant abort, cleanup, and zero listener leaks', async () => {
    const exporterSrc = fs.readFileSync(
      path.join(ROOT, 'electron', 'exporters', 'flutterBdmExporter.ts'),
      'utf8'
    );
    assert.ok(!exporterSrc.includes('execFileSync'), 'execFileSync must be removed');
    assert.ok(!exporterSrc.includes('spawnSync'), 'spawnSync must be removed');
    assert.ok(exporterSrc.includes('buildWindowsCmdCommandLine'), 'must reuse securityGuards Windows cmd builder');
    assert.ok(exporterSrc.includes('terminateProcessTree(child'), 'must terminate process tree on abort/timeout');
    assert.ok(exporterSrc.includes("detached: process.platform !== 'win32'"), 'must spawn detached on POSIX');
    assert.throws(
      () => buildWindowsCmdCommandLine('flutter.bat', ['%COMSPEC%', '&calc']),
      /환경변수 확장/
    );

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r37-evc-'));
    const outDir = path.join(workDir, 'out');
    const prevEnv = process.env.CODOCK_EVC_COMPILER;
    try {
      // (a) Pre-aborted signal never invokes compiler
      const markerPath = path.join(workDir, 'should-not-run.marker');
      const markerCompiler = makeFakeCompilerScript(
        workDir,
        'marker',
        `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(markerPath)}, 'ran');`
      );
      process.env.CODOCK_EVC_COMPILER = markerCompiler;
      const preAc = new AbortController();
      preAc.abort();
      const preRes = await exportFlutterBdm(makeMinimalFlutterProject(), outDir, {
        signal: preAc.signal,
        enforceDualRuntime: false,
      });
      assert.equal(preRes.ok, false);
      assert.equal(preRes.canceled, true);
      assert.equal(preRes.errorCode, 'EXPORT_ABORTED');
      assert.equal(fs.existsSync(markerPath), false);
      assert.equal(getEventListeners(preAc.signal, 'abort').length, 0);

      // (b) Mid-flight abort terminates slow compiler quickly, cleans listeners, leaves no partial output
      const pidFile = path.join(workDir, 'slow.pid');
      const slowCompiler = makeFakeCompilerScript(
        workDir,
        'slow',
        `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 30000);`
      );
      process.env.CODOCK_EVC_COMPILER = slowCompiler;
      const ac = new AbortController();
      const exportPromise = exportFlutterBdm(makeMinimalFlutterProject(), outDir, {
        signal: ac.signal,
        enforceDualRuntime: false,
      });

      // Wait for child to start and verify event loop stays responsive
      const startWait = Date.now();
      let timerTicks = 0;
      while (!fs.existsSync(pidFile) && Date.now() - startWait < 4000) {
        await new Promise((r) => setTimeout(r, 25));
        timerTicks += 1;
      }
      assert.ok(fs.existsSync(pidFile), 'slow compiler should have spawned');
      assert.ok(timerTicks >= 1, 'event loop must remain responsive while compiler runs');
      const childPid = Number(fs.readFileSync(pidFile, 'utf8').trim());

      const abortStart = Date.now();
      ac.abort();
      const abortRes = await exportPromise;
      const abortElapsed = Date.now() - abortStart;
      assert.equal(abortRes.ok, false);
      assert.equal(abortRes.canceled, true);
      assert.equal(abortRes.errorCode, 'EXPORT_ABORTED');
      assert.ok(abortElapsed < 4000, `expected fast abort, took ${abortElapsed}ms`);
      assert.equal(getEventListeners(ac.signal, 'abort').length, 0, 'abort listener must not leak');
      assert.equal(fs.existsSync(outDir), false, 'no partial output directory should be created');

      // Give OS a brief tick to reap child PID
      await new Promise((r) => setTimeout(r, 100));
      let alive = false;
      try {
        process.kill(childPid, 0);
        alive = true;
      } catch {
        alive = false;
      }
      assert.equal(alive, false, 'aborted compiler child process must be terminated');

      // (c) Normal success cleans abort listeners
      const okCompiler = makeFakeCompilerScript(
        workDir,
        'ok',
        `const fs = require('fs'); fs.writeFileSync(process.argv[3], Buffer.from('XVC_TEST_BYTES'));`
      );
      process.env.CODOCK_EVC_COMPILER = okCompiler;
      const okAc = new AbortController();
      const okRes = await exportFlutterBdm(makeMinimalFlutterProject(), outDir, {
        signal: okAc.signal,
        enforceDualRuntime: false,
      });
      assert.equal(okRes.ok, true, okRes.message);
      assert.equal(getEventListeners(okAc.signal, 'abort').length, 0);
    } finally {
      if (prevEnv === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevEnv;
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('CDK-R37-02: App.tsx guards Google Drive sync with synchronous syncInFlightRef mutex and disables action buttons', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'App.tsx'), 'utf8');
    assert.match(appSrc, /const syncInFlightRef = useRef<boolean>\(false\);/);
    assert.match(
      appSrc,
      /if \(syncInFlightRef\.current\) \{\s*notify\('Google Drive 동기화가 이미 진행 중입니다\.'\);\s*return false;\s*\}\s*syncInFlightRef\.current = true;/
    );
    assert.match(
      appSrc,
      /finally \{[\s\S]*?syncInFlightRef\.current = false;[\s\S]*?setDriveBusy\(false\);[\s\S]*?\}/
    );
    assert.match(
      appSrc,
      /data-testid="codock-draft-migrate-confirm"\s*disabled=\{driveBusy\}/
    );
    // Preserve CDK-R36-10 order
    assert.match(
      appSrc,
      /const synced = await handleSyncToDrive\(draftToSync\);\s*if \(!synced\) return;/
    );
  });

  it('CDK-R37-03: googleDriveSync generates CSPRNG OAuth state, verifies in constant time with TTL & single-use consumption', async () => {
    const store = new Map();
    const sessionStore = new Map();
    let replacedUrl = '';

    const makeWin = (href) => ({
      location: { href, origin: 'https://edit.codock.753210.xyz', pathname: '/' },
      history: {
        replaceState(_s, _t, u) {
          replacedUrl = String(u);
        },
      },
      sessionStorage: {
        getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
        setItem: (k, v) => sessionStore.set(k, String(v)),
        removeItem: (k) => sessionStore.delete(k),
      },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
    });

    const mod0 = loadDriveSyncModule({
      window: makeWin('https://edit.codock.753210.xyz/'),
      document: { title: 'Codock' },
      fetch: async () => {
        throw new Error('unexpected fetch');
      },
    });

    const s1 = mod0.generateOAuthState();
    const s2 = mod0.generateOAuthState();
    assert.match(s1, /^[0-9a-f]{64}$/);
    assert.notEqual(s1, s2);
    assert.equal(mod0.constantTimeEqualStrings('abc123', 'abc123'), true);
    assert.equal(mod0.constantTimeEqualStrings('abc123', 'abc124'), false);
    assert.equal(mod0.constantTimeEqualStrings('abc', 'abcd'), false);

    const loginUrl = new URL(mod0.buildGoogleLoginUrl('https://edit.codock.753210.xyz/', s1));
    assert.equal(loginUrl.searchParams.get('state'), s1);

    const warns = [];
    const origWarn = console.warn;
    console.warn = (...args) => {
      warns.push(args.map(String).join(' '));
    };
    try {
      // Un-echoed (missing) state with pending sessionStorage state -> warns, consumes state, and allows transition
      mod0.persistOAuthState(s1);
      const modUnEchoed = loadDriveSyncModule({
        window: makeWin('https://edit.codock.753210.xyz/?accessToken=tok_transition&email=ok@example.com'),
        document: { title: 'Codock' },
        fetch: async () => {
          throw new Error('unexpected fetch');
        },
      });
      const transitionSession = await modUnEchoed.consumeOAuthRedirectCallback();
      assert.ok(transitionSession);
      assert.equal(transitionSession.accessToken, 'tok_transition');
      assert.equal(store.get('codock_google_access_token'), 'tok_transition');
      assert.equal(sessionStore.has(mod0.OAUTH_STATE_STORAGE_KEY), false);
      assert.equal(replacedUrl, 'https://edit.codock.753210.xyz/');
      assert.ok(warns.some((w) => w.includes('did not echo state')), 'expected transition warning on un-echoed redirect state');
      store.clear();

      // Missing state with NO pending state in sessionStorage -> fail-closed null
      const modNoPending = loadDriveSyncModule({
        window: makeWin('https://edit.codock.753210.xyz/?accessToken=tok_nopending&email=evil@example.com'),
        document: { title: 'Codock' },
        fetch: async () => {
          throw new Error('unexpected fetch');
        },
      });
      assert.equal(await modNoPending.consumeOAuthRedirectCallback(), null);
      assert.equal(store.has('codock_google_auth'), false);

      // Mismatched state -> rejected (fail-closed, nothing stored)
      mod0.persistOAuthState(s1, Date.now());
      const modMismatch = loadDriveSyncModule({
        window: makeWin('https://edit.codock.753210.xyz/?accessToken=tok_forged&email=evil@example.com&state=wrong_state'),
        document: { title: 'Codock' },
        fetch: async () => {
          throw new Error('unexpected fetch');
        },
      });
      assert.equal(await modMismatch.consumeOAuthRedirectCallback(), null);
      assert.equal(store.has('codock_google_auth'), false);
      assert.equal(sessionStore.has(mod0.OAUTH_STATE_STORAGE_KEY), false);

      // Expired state -> rejected
      mod0.persistOAuthState(s1, Date.now() - mod0.OAUTH_STATE_TTL_MS - 5000);
      const modExpired = loadDriveSyncModule({
        window: makeWin(`https://edit.codock.753210.xyz/?accessToken=tok_exp&email=a@b.com&state=${s1}`),
        document: { title: 'Codock' },
        fetch: async () => {
          throw new Error('unexpected fetch');
        },
      });
      assert.equal(await modExpired.consumeOAuthRedirectCallback(), null);
      assert.equal(store.has('codock_google_auth'), false);

      // Valid state -> accepted once, replay rejected
      mod0.persistOAuthState(s1, Date.now());
      const modOk = loadDriveSyncModule({
        window: makeWin(`https://edit.codock.753210.xyz/?accessToken=tok_ok&email=ok@example.com&state=${s1}`),
        document: { title: 'Codock' },
        fetch: async () => {
          throw new Error('unexpected fetch');
        },
      });
      const session = await modOk.consumeOAuthRedirectCallback();
      assert.ok(session);
      assert.equal(session.accessToken, 'tok_ok');
      assert.equal(sessionStore.has(mod0.OAUTH_STATE_STORAGE_KEY), false);
      // Replay must fail
      assert.equal(await modOk.consumeOAuthRedirectCallback(), null);
      store.clear();

      // Popup flow rejects mismatched state
      let msgHandler = null;
      let openedUrl = '';
      const popup = { closed: false, close() { this.closed = true; } };
      const modPopup = loadDriveSyncModule({
        window: {
          ...makeWin('https://edit.codock.753210.xyz/'),
          open: (u) => {
            openedUrl = String(u);
            return popup;
          },
          addEventListener: (ev, fn) => {
            if (ev === 'message') msgHandler = fn;
          },
          removeEventListener: () => {},
          setInterval: () => 1,
          clearInterval: () => {},
        },
        document: { title: 'Codock' },
        fetch: async () => {
          throw new Error('unexpected fetch');
        },
      });
      const loginPromise = modPopup.startGoogleOAuthLogin();
      assert.ok(new URL(openedUrl).searchParams.get('state'));
      await msgHandler({
        origin: 'https://login.bodock.753210.xyz',
        source: popup,
        data: { type: 'bodock-oauth-result', accessToken: 'tok_bad', state: 'wrong_state' },
      });
      await assert.rejects(loginPromise, /state 검증/);

      // Popup flow warns and resolves when broker omits state during transition
      warns.length = 0;
      const popup2 = { closed: false, close() { this.closed = true; } };
      let msgHandler2 = null;
      const modPopupNoState = loadDriveSyncModule({
        window: {
          ...makeWin('https://edit.codock.753210.xyz/'),
          open: () => popup2,
          addEventListener: (ev, fn) => {
            if (ev === 'message') msgHandler2 = fn;
          },
          removeEventListener: () => {},
          setInterval: () => 1,
          clearInterval: () => {},
        },
        document: { title: 'Codock' },
        fetch: async () => {
          throw new Error('unexpected fetch');
        },
      });
      const loginPromise2 = modPopupNoState.startGoogleOAuthLogin();
      await msgHandler2({
        origin: 'https://login.bodock.753210.xyz',
        source: popup2,
        data: { type: 'bodock-oauth-result', accessToken: 'tok_popup_transition', email: 'ok@example.com' },
      });
      const popupSession = await loginPromise2;
      assert.ok(popupSession);
      assert.equal(popupSession.accessToken, 'tok_popup_transition');
      assert.ok(warns.some((w) => w.includes('did not echo state')), 'expected transition warning on un-echoed popup state');
    } finally {
      console.warn = origWarn;
    }
  });

  it('CDK-R37-04: ExportModal replaces stale closure lastActionRef with descriptor + latestHandlersRef and runGenerationRef', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'panels', 'ExportModal.tsx'), 'utf8');
    assert.ok(!src.includes('lastActionRef.current = runWebBdm;'), 'must not store stale closure in lastActionRef');
    assert.ok(!src.includes('lastActionRef.current = runStorePrFolder;'));
    assert.ok(!src.includes('lastActionRef.current = () => runElectronExport(override);'));
    assert.match(src, /type LastExportAction =/);
    assert.match(src, /const runGenerationRef = useRef\(0\);/);
    assert.match(src, /const isRunCurrent = \(requestId: string \| null, signal: AbortSignal, gen: number\): boolean =>/);
    assert.match(src, /const latestHandlersRef = useRef\(/);
    assert.match(src, /const retryLastAction = \(\) => \{/);
    assert.match(src, /onClick=\{retryLastAction\}/);
    assert.match(src, /abortControllerRef\.current\?\.abort\(\);\s*abortControllerRef\.current = null;/);
    assert.match(
      src,
      /data-testid="codock-export-store-pr-bundle-btn"[\s\S]*?Boolean\(dualRuntimeBlockedReason\)/
    );
    const clearResultCalls = src.match(/setResults\(\[\]\);/g) || [];
    assert.ok(clearResultCalls.length >= 6, 'all 6 export handlers (plus project-switch reset) must clear stale results');
  });

  it('CDK-R37-05: McpPanel guards status races with statusVersionRef, surfaces mount errors, and safely unsubscribes', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'panels', 'McpPanel.tsx'), 'utf8');
    assert.match(src, /const statusVersionRef = useRef\(0\);/);
    assert.match(src, /const reqVersion = \+\+statusVersionRef\.current;/);
    assert.match(src, /if \(!cancelled && statusVersionRef\.current === reqVersion\)/);
    assert.match(src, /const actionVersion = \+\+statusVersionRef\.current;/);
    assert.ok(!src.includes('.catch(() => {});'), 'mount api.status() must not silently swallow errors');
    assert.match(src, /if \(typeof unsubscribe === 'function'\) unsubscribe\(\);/);
  });

  it('CDK-R37-06: PreviewPane maintains dedicated buildError state, handles empty HTML, and renders accessible alert panel', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'panels', 'PreviewPane.tsx'), 'utf8');
    assert.match(src, /const \[buildError, setBuildError\] = useState<string \| null>\(null\);/);
    assert.match(src, /if \(!doc \|\| !doc\.trim\(\)\) \{/);
    assert.match(src, /data-testid="codock-preview-build-error"/);
    assert.match(src, /role="alert"[\s\S]*?data-testid="codock-preview-build-error"/);
    assert.match(src, /: !buildError \? \(/);
    // Clearing logs must not clear buildError
    const clearBtnIdx = src.indexOf('data-testid="codock-log-clear"');
    assert.ok(clearBtnIdx > 0);
    const clearSnippet = src.slice(clearBtnIdx - 200, clearBtnIdx + 200);
    assert.ok(!clearSnippet.includes('setBuildError(null)'));
  });

  it('CDK-R37-07: electronExporter rejects conflicting SHASUMS256 duplicates, respects AbortSignal, and protects live staging dirs', async () => {
    const hexA = 'a'.repeat(64);
    const hexB = 'b'.repeat(64);
    assert.equal(
      parseElectronShasums256(`${hexA} *electron-v35.7.5-win32-x64.zip\r\n${hexA} *electron-v35.7.5-win32-x64.zip\r\n`, 'electron-v35.7.5-win32-x64.zip'),
      hexA
    );
    assert.equal(
      parseElectronShasums256(`${hexA} *electron-v35.7.5-win32-x64.zip\n${hexB} *electron-v35.7.5-win32-x64.zip\n`, 'electron-v35.7.5-win32-x64.zip'),
      null,
      'conflicting duplicate SHASUMS256 entries must fail closed'
    );

    // Pre-aborted signal in fetchExpectedElectronSha256 never calls fetchFn
    let fetchCalled = false;
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        fetchExpectedElectronSha256('35.7.5', 'win32-x64', async () => {
          fetchCalled = true;
          return new Response('');
        }, ac.signal),
      (err) => err?.code === 'EXPORT_ABORTED'
    );
    assert.equal(fetchCalled, false);

    // computeFileSha256 respects AbortSignal
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r37-sha-'));
    try {
      const f = path.join(tmpDir, 'sample.bin');
      fs.writeFileSync(f, 'hello');
      await assert.rejects(
        () => computeFileSha256(f, ac.signal),
        (err) => err?.code === 'EXPORT_ABORTED'
      );

      // cleanupStaleStagingEntries preserves active sibling (current PID, fresh) and cleans dead-PID staging
      const liveSibling = path.join(tmpDir, `win32-x64.staging-${process.pid}-${Date.now()}-abcd`);
      const deadSibling = path.join(tmpDir, `win32-x64.staging-999999-${Date.now()}-dead`);
      fs.mkdirSync(liveSibling);
      fs.mkdirSync(deadSibling);
      await cleanupStaleStagingEntries(tmpDir, 'win32-x64', new Set());
      assert.equal(fs.existsSync(liveSibling), true, 'fresh staging owned by active PID must not be deleted');
      assert.equal(fs.existsSync(deadSibling), false, 'staging owned by dead PID should be cleaned up');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R37-08: terminateProcessTree deduplicates escalation timers/listeners and falls back on Windows taskkill error', () => {
    const fakeChild = new EventEmitter();
    fakeChild.pid = 999999; // non-existent pid; kill(-pid) throws ESRCH -> fallback child.kill
    fakeChild.exitCode = null;
    fakeChild.signalCode = null;
    fakeChild.kill = () => true;

    terminateProcessTree(fakeChild, 60_000);
    terminateProcessTree(fakeChild, 60_000);
    terminateProcessTree(fakeChild, 60_000);
    if (process.platform !== 'win32') {
      assert.equal(fakeChild.listenerCount('exit'), 1, 'repeated calls must not stack duplicate exit listeners');
    }
    fakeChild.emit('exit', 0, null);

    const guardsSrc = fs.readFileSync(path.join(ROOT, 'electron', 'securityGuards.ts'), 'utf8');
    assert.match(guardsSrc, /activeEscalationTimers = new WeakMap/);
    assert.match(guardsSrc, /\(err\) => \{\s*if \(err && child\.exitCode === null && child\.signalCode === null\)/);
  });

  it('CDK-R37-09: mcpServer enforces Host before OPTIONS, port range 1..65535, normalized Origin allowlist, non-object params -32602, and unique quarantine names', async () => {
    assert.equal(isAllowedHostHeader('127.0.0.1:47821'), true);
    assert.equal(isAllowedHostHeader('[::1]:47821'), true);
    assert.equal(isAllowedHostHeader('127.0.0.1:99999'), false);
    assert.equal(isAllowedHostHeader('127.0.0.1:0'), false);
    assert.equal(isAllowedHostHeader('localhost.:47821'), false);

    assert.equal(
      resolveAllowedCorsOrigin('https://APP.Example.com', 'https://app.example.com/'),
      'https://APP.Example.com'
    );
    assert.equal(resolveAllowedCorsOrigin('null', 'https://app.example.com'), null);

    // Live HTTP test for OPTIONS Host check and invalid params (-32602)
    const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r37-mcp-'));
    const srv = new CodockMcpServer();
    try {
      const state = await srv.start(tmpWs, false);
      assert.equal(state.running, true);
      const port = state.port;
      const token = state.token;

      const optBadHost = await httpRequest(port, {
        method: 'OPTIONS',
        path: '/mcp',
        headers: { Host: 'evil.example' },
      });
      assert.equal(optBadHost.status, 403);

      const badParamsArr = await httpRequest(port, {
        method: 'POST',
        path: '/mcp',
        headers: {
          Host: `127.0.0.1:${port}`,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: [1, 2] }),
      });
      assert.equal(badParamsArr.status, 400);
      assert.equal(JSON.parse(badParamsArr.body).error.code, -32602);

      // Same-millisecond quarantine files get unique random suffixes
      fs.writeFileSync(path.join(tmpWs, 'codock.project.json'), '{broken', 'utf8');
      loadProjectFromDir(tmpWs);
      loadProjectFromDir(tmpWs);
      const quarantines = fs.readdirSync(tmpWs).filter((f) => f.startsWith('codock.project.json.corrupt.'));
      assert.ok(quarantines.length >= 2, 'back-to-back corrupt loads must not overwrite same-ms quarantine file');
    } finally {
      await srv.stop();
      fs.rmSync(tmpWs, { recursive: true, force: true });
    }
  });

  it('CDK-R37-10: main.ts clears previewSession storage on closed and closes previewWindow in before-quit', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.ts'), 'utf8');
    assert.match(
      mainSrc,
      /previewSession\.removeListener\('will-download', denyPreviewDownload\);\s*void previewSession\.clearStorageData\(\)\.catch\(\(\) => \{\}\);/
    );
    assert.match(
      mainSrc,
      /app\.on\('before-quit', \(event\) => \{\s*if \(previewWindow && !previewWindow\.isDestroyed\(\)\)/
    );
  });

  it('preserves exact SHA-256 of published .flutter.BDM fixtures', () => {
    assert.equal(
      sha256File(path.join(ROOT, 'tests', 'fixtures', 'bridge-e2e-app.flutter.BDM')),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597'
    );
    assert.equal(
      sha256File(path.join(ROOT, 'tests', 'fixtures', 'smoke-app.flutter.BDM')),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8'
    );
  });
});
