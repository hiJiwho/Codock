import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function loadTsModule(relPath, sandboxGlobals = {}) {
  const source = readLf(relPath);
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const localRequire = (spec) => {
    if (spec.endsWith('project-resilience')) {
      return require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));
    }
    if (spec.startsWith('.')) {
      const resolved = path.resolve(path.dirname(path.join(ROOT, relPath)), spec);
      if (fs.existsSync(resolved + '.ts')) {
        return loadTsModule(path.relative(ROOT, resolved + '.ts'), sandboxGlobals);
      }
      return require(resolved);
    }
    return require(spec);
  };
  const fn = vm.runInNewContext(
    `(function(exports, require, module, __filename, __dirname) {\n${outputText}\n})`,
    {
      console,
      URL,
      URLSearchParams,
      TextEncoder,
      TextDecoder,
      Uint8Array,
      crypto: globalThis.crypto,
      AbortController,
      AbortSignal,
      Date,
      Math,
      JSON,
      Promise,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      ...sandboxGlobals,
    },
  );
  fn(mod.exports, localRequire, mod, path.join(ROOT, relPath), path.dirname(path.join(ROOT, relPath)));
  return mod.exports;
}

describe('Codock v2 E2E QA Bug Fixes (QA-1 ~ QA-5 + Flutter Multi-Screen)', () => {
  test('QA-1 (P1): syncProjectMetaForStudioMode keeps runtimeEngine, projectKind, editor, status bar, and export target in sync', () => {
    const studioModeMod = require(path.join(ROOT, 'dist-electron/sdk/studio-mode.js'));
    assert.equal(typeof studioModeMod.syncProjectMetaForStudioMode, 'function');

    const webBdmMeta = {
      id: 'notice',
      name: '알림장',
      runtimeEngine: 'web',
      projectKind: 'bodock-web',
      packagingMode: 'bdm',
      useNodeJs: false,
    };
    const switchedToFlutter = studioModeMod.syncProjectMetaForStudioMode(webBdmMeta, 'flutter');
    assert.equal(switchedToFlutter.runtimeEngine, 'flutter');
    assert.equal(switchedToFlutter.projectKind, 'bodock-flutter');
    assert.equal(switchedToFlutter.useNodeJs, false);

    const switchedBackToWeb = studioModeMod.syncProjectMetaForStudioMode(switchedToFlutter, 'web');
    assert.equal(switchedBackToWeb.runtimeEngine, 'web');
    assert.equal(switchedBackToWeb.projectKind, 'bodock-web');

    const webStandaloneMeta = {
      id: 'desk',
      name: '데스크톱',
      runtimeEngine: 'web',
      projectKind: 'electron-app',
      packagingMode: 'app',
      distributionMode: 'standalone-app',
      useNodeJs: true,
    };
    const flutterFromStandalone = studioModeMod.syncProjectMetaForStudioMode(webStandaloneMeta, 'flutter');
    assert.equal(flutterFromStandalone.runtimeEngine, 'flutter');
    assert.equal(flutterFromStandalone.projectKind, 'bodock-flutter');
    assert.equal(flutterFromStandalone.useNodeJs, false);

    const backToStandalone = studioModeMod.syncProjectMetaForStudioMode(flutterFromStandalone, 'web');
    assert.equal(backToStandalone.runtimeEngine, 'web');
    assert.equal(backToStandalone.projectKind, 'electron-app');

    // App.tsx wiring: handleStudioModeChange, handleRevertStudioMode, and status bar label
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /syncProjectMetaForStudioMode\(prev\.meta,\s*normalized\)/);
    assert.match(appSrc, /syncProjectMetaForStudioMode\(prev\.meta,\s*previousMode\)/);
    assert.match(appSrc, /const kindLabel = formatProjectBranchLabel\(project\.meta,\s*studioMode\);/);
  });

  test('QA-2 (P2): CraftCanvas Main/Widget tabs use single-source-of-truth state synchronized with App', () => {
    const surfacesMod = require(path.join(ROOT, 'dist-electron/sdk/surfaces.js'));
    assert.equal(typeof surfacesMod.resolveCanvasSurface, 'function');

    // Controlled mode: App owns activeSurfaceId; clicking Main updates activeSurfaceId -> 'main'
    let activeSurfaceId = 'widget';
    assert.equal(
      surfacesMod.resolveCanvasSurface({
        activeSurfaceId,
        internalSurface: 'widget',
        showWidgetTab: true,
        controlled: true,
      }),
      'widget',
    );
    // Simulate clicking "메인 화면" tab in StageToolbar -> onSurfaceChange('main')
    activeSurfaceId = 'main';
    assert.equal(
      surfacesMod.resolveCanvasSurface({
        activeSurfaceId,
        internalSurface: 'widget', // stale internal state must NOT block switching to main
        showWidgetTab: true,
        controlled: true,
      }),
      'main',
    );
    // When showWidgetTab is false (standalone app), always resolve to 'main'
    assert.equal(
      surfacesMod.resolveCanvasSurface({
        activeSurfaceId: 'widget',
        internalSurface: 'widget',
        showWidgetTab: false,
        controlled: true,
      }),
      'main',
    );
    // Uncontrolled mode still honors internalSurface
    assert.equal(
      surfacesMod.resolveCanvasSurface({
        activeSurfaceId: 'main',
        internalSurface: 'widget',
        showWidgetTab: true,
        controlled: false,
      }),
      'widget',
    );

    const craftSrc = readLf('src/builder/CraftCanvas.tsx');
    assert.match(craftSrc, /onSurfaceChange\?:\s*\(surfaceId:\s*string\)\s*=>\s*void;/);
    assert.match(craftSrc, /resolveCanvasSurface\(\{/);
    assert.match(craftSrc, /onSurface=\{handleSurfaceSelect\}/);

    const appSrc = readLf('src/App.tsx');
    const matches = appSrc.match(/onSurfaceChange=\{setActiveSurfaceId\}/g) ?? [];
    assert.equal(matches.length, 2, 'Both visual and split CraftCanvas instances must pass onSurfaceChange');
  });

  test('QA-3 (P2): Auto-save label updates dynamically over time and refreshes timestamp on every save', () => {
    const autosaveMod = loadTsModule('src/utils/autosaveHelper.ts');
    assert.equal(typeof autosaveMod.formatAutoSaveStatusLabel, 'function');

    const t0 = Date.UTC(2026, 11, 28, 6, 30, 0); // 15:30 KST
    assert.equal(autosaveMod.formatAutoSaveStatusLabel('saved', t0, t0 + 15_000), '방금 자동 저장됨');
    const fiveMinLabel = autosaveMod.formatAutoSaveStatusLabel('saved', t0, t0 + 5 * 60_000);
    assert.match(fiveMinLabel, /5분 전/);
    assert.match(fiveMinLabel, /자동 저장됨/);
    const oneHourLabel = autosaveMod.formatAutoSaveStatusLabel('saved', t0, t0 + 90 * 60_000);
    assert.match(oneHourLabel, /1시간 전/);
    assert.equal(autosaveMod.formatAutoSaveStatusLabel('saving', t0, t0), '자동 저장 중...');
    assert.equal(autosaveMod.formatAutoSaveStatusLabel('error', t0, t0), '자동 저장 실패 — 다시 시도');

    // Verify writeLocalDraftThrottled updates savedAt timestamp on subsequent writes
    const mem = new Map();
    const storage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    };
    const tracker = { lastBackupAt: t0 };
    const r1 = autosaveMod.writeLocalDraftThrottled(storage, { schemaVersion: 3, meta: { id: 'a' } }, tracker, {
      now: t0 + 1_000,
    });
    const r2 = autosaveMod.writeLocalDraftThrottled(storage, { schemaVersion: 3, meta: { id: 'a', v: 2 } }, tracker, {
      now: t0 + 8_000,
    });
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.notEqual(r1.savedAt, r2.savedAt);
    assert.equal(Date.parse(r2.savedAt), t0 + 8_000);

    // App.tsx wires periodic tick interval for autoSaveClockNow
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /setAutoSaveClockNow\(Date\.now\(\)\)/);
    assert.match(appSrc, /formatAutoSaveStatusLabel\(\s*autoSaveStatus,\s*lastAutoSavedAt,\s*autoSaveClockNow/);
  });

  test('QA-4 (P2): OAuth popup detects close on focus, supports AbortSignal cancel, uses 90s timeout, and preserves Electron loopback', async () => {
    const createMockEnv = () => {
      const listeners = new Map();
      const docListeners = new Map();
      const sessionStore = new Map();
      const store = new Map();
      const popup = { closed: false, close() { this.closed = true; } };
      let intervalCb = null;
      const mockWindow = {
        location: { origin: 'https://edit.codock.753210.xyz', pathname: '/', protocol: 'https:' },
        open: () => popup,
        addEventListener: (ev, fn) => listeners.set(ev, fn),
        removeEventListener: (ev) => listeners.delete(ev),
        setInterval: (fn) => { intervalCb = fn; return 1; },
        clearInterval: () => { intervalCb = null; },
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
      };
      const mockDoc = {
        title: 'Codock',
        visibilityState: 'visible',
        addEventListener: (ev, fn) => docListeners.set(ev, fn),
        removeEventListener: (ev) => docListeners.delete(ev),
      };
      const mod = loadTsModule('src/utils/googleDriveSync.ts', {
        window: mockWindow,
        document: mockDoc,
        navigator: { onLine: true },
        fetch: async () => { throw new Error('unexpected fetch'); },
      });
      return { mod, popup, listeners, docListeners, getIntervalCb: () => intervalCb };
    };

    // (1) Timeout default is 90s (not 5 min)
    const env1 = createMockEnv();
    assert.equal(env1.mod.OAUTH_POPUP_TIMEOUT_MS, 90_000);

    // (2) Closing popup + returning focus rejects immediately with Korean guidance
    const pClose = env1.mod.startGoogleOAuthLogin();
    env1.popup.closed = true;
    env1.listeners.get('focus')?.();
    await assert.rejects(pClose, /인증 창이 닫혀/);

    // (3) AbortSignal cancels immediately and closes popup
    const env2 = createMockEnv();
    const ac = new AbortController();
    const pAbort = env2.mod.startGoogleOAuthLogin({ signal: ac.signal });
    ac.abort();
    await assert.rejects(pAbort, /로그인을 취소/);
    assert.equal(env2.popup.closed, true);

    // (4) Short timeout rejects with timeout guidance
    const env3 = createMockEnv();
    const pTimeout = env3.mod.startGoogleOAuthLogin({ timeoutMs: 1 });
    await new Promise((r) => setTimeout(r, 15));
    env3.getIntervalCb()?.();
    await assert.rejects(pTimeout, /시간이 초과/);
    assert.equal(env3.popup.closed, true);

    // (5) Electron loopback path & UI cancel banner remain intact
    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /window\.codockElectron\?\.oauth\?\.startLoopbackLogin/);
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /data-testid="codock-oauth-waiting-banner"/);
    assert.match(appSrc, /data-testid="codock-oauth-cancel-btn"/);
  });

  test('QA-5 (P2): Blockly SDK flyout scroll/resize guards and Monaco codock global types eliminate starter TS diagnostics', () => {
    // Part A: Blockly flyout CSS & svgResize on category select
    const blocklyCss = readLf('src/styles/blockly-entry.css');
    assert.match(blocklyCss, /\.codock-blockly-canvas\s+\.blocklyFlyoutScrollbar/);
    assert.match(blocklyCss, /\.codock-blockly-stage\s*\{[\s\S]*?overflow:\s*hidden;/);
    const blocklyWsSrc = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(blocklyWsSrc, /Blockly\.Events\.TOOLBOX_ITEM_SELECT[\s\S]*?Blockly\.svgResize\(ws\)/);

    // Part B: Monaco setup registers CODOCK_MONACO_DTS eagerly
    const monacoSetupSrc = readLf('src/editor/monacoSetup.ts');
    assert.match(monacoSetupSrc, /export function registerCodockMonacoTypes\(/);
    assert.match(monacoSetupSrc, /setEagerModelSync\?\.\(true\)/);
    assert.match(monacoSetupSrc, /registerCodockMonacoTypes\(monaco/);

    // Part C: Typecheck real STARTER_TS_CODE + navigateScreen/getCurrentScreen against CODOCK_MONACO_DTS with 0 errors
    const dtsSrc = readLf('src/editor/codockMonacoTypes.ts');
    const dtsMatch = dtsSrc.match(/export const CODOCK_MONACO_DTS = `([\s\S]*?)`;/);
    assert.ok(dtsMatch, 'CODOCK_MONACO_DTS must exist');
    const appSrc = readLf('src/App.tsx');
    const starterMatch = appSrc.match(/const STARTER_TS_CODE = `([\s\S]*?)`;/);
    assert.ok(starterMatch, 'STARTER_TS_CODE must exist');

    const testCode = `${starterMatch[1]}\ncodock.navigateScreen('screen_2');\nconst cur: string = codock.getCurrentScreen();\nvoid cur;\n`;
    const virtualFiles = new Map([
      ['codock-sdk.d.ts', dtsMatch[1]],
      ['starter.ts', testCode],
    ]);
    const defaultHost = ts.createCompilerHost({ target: ts.ScriptTarget.ES2020, noEmit: true, strict: false });
    const host = {
      ...defaultHost,
      fileExists: (f) => virtualFiles.has(path.basename(f)) || defaultHost.fileExists(f),
      readFile: (f) => virtualFiles.get(path.basename(f)) ?? defaultHost.readFile(f),
      getSourceFile: (f, langVersion) => {
        const content = virtualFiles.get(path.basename(f));
        if (content !== undefined) {
          return ts.createSourceFile(f, content, langVersion);
        }
        return defaultHost.getSourceFile(f, langVersion);
      },
    };
    const program = ts.createProgram(['codock-sdk.d.ts', 'starter.ts'], {
      target: ts.ScriptTarget.ES2020,
      lib: ['lib.es2020.d.ts', 'lib.dom.d.ts'],
      noEmit: true,
    }, host);
    const starterSf = program.getSourceFile('starter.ts');
    const diagnostics = [
      ...program.getSyntacticDiagnostics(starterSf),
      ...program.getSemanticDiagnostics(starterSf),
    ];
    assert.equal(
      diagnostics.length,
      0,
      `Starter TS must have 0 diagnostics against CODOCK_MONACO_DTS, got: ${diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('; ')}`,
    );
  });

  test('Bonus (Flutter Multi-Screen): buildFlutterStandaloneDartSource emits screen routes only when screens exist', () => {
    const irCore = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const minimalUi = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        isCanvas: true,
        props: {},
        nodes: [],
      },
    });

    const singleScreenDart = irCore.buildFlutterStandaloneDartSource({
      id: 'app1',
      name: '단일 화면',
      uiJson: minimalUi,
      tsCode: '',
    });
    assert.doesNotMatch(singleScreenDart, /buildCodockScreenRoutes/);

    const multiScreenDart = irCore.buildFlutterStandaloneDartSource({
      id: 'app2',
      name: '멀티 화면',
      uiJson: minimalUi,
      tsCode: '',
      screens: [{ id: 'screen_settings', name: '설정 화면', uiJson: minimalUi }],
    });
    assert.match(multiScreenDart, /Map<String, WidgetBuilder> buildCodockScreenRoutes\(\)/);
    assert.match(multiScreenDart, /'\/screen_settings':/);
    assert.match(multiScreenDart, /void navigateCodockScreen\(BuildContext context, String screenId\)/);
    assert.match(multiScreenDart, /routes: buildCodockScreenRoutes\(\),/);
  });
});
