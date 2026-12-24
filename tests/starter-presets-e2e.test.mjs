import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const starterTemplatesMod = require('../dist-electron/sdk/starter-templates.js');
const {
  buildBdmManifest,
  inferPermissionsFromCode,
  detectPrivilegedApis,
  isElectronOnlyCode,
  validateBdmManifest,
  validateForStorePr,
} = require('../dist-electron/sdk/bdm-manifest.js');
const {
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
  escapeHtml,
  isValidCraftUiJson,
  findDuplicateCompIds,
} = require('../dist-electron/sdk/ir-core.js');
const { buildWebBundleFiles, buildLivePreviewHtml, transpileCodockTs } = require('../dist-electron/electron/exporters/irTranspiler.js');
const {
  buildBrowserWebBdmPackage,
  buildBrowserStorePrBundle,
  buildStorePrCommand,
} = require('../dist-electron/sdk/web-bdm-browser.js');
const { exportWebBdm } = require('../dist-electron/electron/exporters/webBdmExporter.js');
const { exportFlutterBdm } = require('../dist-electron/electron/exporters/flutterBdmExporter.js');
const { exportElectronApp } = require('../dist-electron/electron/exporters/electronExporter.js');

/**
 * Dynamically load all 9 STARTER_TEMPLATES from src/panels/HomeScreen.tsx
 * so E2E tests exercise the exact runtime template objects shown to users.
 */
function loadAllNineStarterTemplates() {
  const homeSrc = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf8');
  const startIdx = homeSrc.indexOf('const CLASS_TIMER_UI_JSON');
  const endIdx = homeSrc.indexOf('const BRANCH_CARDS:');
  assert.ok(startIdx !== -1 && endIdx !== -1 && endIdx > startIdx, 'Could not slice STARTER_TEMPLATES block');

  const slice = homeSrc.slice(startIdx, endIdx);
  const transpiled = ts.transpileModule(slice, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;

  const exportsObj = {};
  const iconStub = () => null;
  const sandbox = {
    exports: exportsObj,
    React: { createElement: () => null },
    UtensilsCrossed: iconStub,
    Timer: iconStub,
    FileText: iconStub,
    CalendarDays: iconStub,
    BellRing: iconStub,
    Users: iconStub,
    ClipboardCheck: iconStub,
    Zap: iconStub,
    Clock: iconStub,
    Sparkles: iconStub,
    MEAL_NOTIFIER_UI_JSON: starterTemplatesMod.MEAL_NOTIFIER_UI_JSON,
    MEAL_NOTIFIER_WIDGET_JSON: starterTemplatesMod.MEAL_NOTIFIER_WIDGET_JSON,
    MEAL_NOTIFIER_TS: starterTemplatesMod.MEAL_NOTIFIER_TS,
    CLASSROOM_EXTRA_PRESETS: starterTemplatesMod.CLASSROOM_EXTRA_PRESETS,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
  };
  vm.runInNewContext(transpiled, sandbox, { filename: 'HomeScreen.starters.js' });
  assert.ok(Array.isArray(exportsObj.STARTER_TEMPLATES), 'STARTER_TEMPLATES must be exported');
  return [...exportsObj.STARTER_TEMPLATES];
}

function toProjectFromTemplate(tpl) {
  const projectKind = tpl.kind;
  const meta = tpl.meta || {};
  const widgetEnabled = Boolean(meta.widgetEnabled);
  return {
    meta: {
      id: meta.id || tpl.id,
      name: meta.name || tpl.name,
      version: meta.version || '1.0.0',
      description: meta.description || tpl.desc,
      author: meta.author || 'codock-e2e',
      icon: meta.icon || '🧩',
      category: meta.category || 'utilities',
      entryType: projectKind === 'bodock-flutter' ? 'flutter' : 'web',
      tier: projectKind === 'bodock-flutter' ? 'second' : 'third',
      projectKind,
      branchLocked: true,
      permissionScope: projectKind === 'electron-app' ? 'full-system' : 'bodock-safe',
      packagingMode: projectKind === 'electron-app' ? 'standalone' : 'bdm',
      minKernelVersion: meta.minKernelVersion || '1.0.0',
      widgetEnabled,
      defaultSpanX: meta.defaultSpanX ?? 2,
      defaultSpanY: meta.defaultSpanY ?? 2,
      widgetRefreshSec: widgetEnabled ? (meta.widgetRefreshSec ?? 300) : 0,
      permissions: meta.permissions || [],
    },
    uiJson: tpl.uiJson,
    widgetUiJson: tpl.widgetUiJson || '',
    tsCode: tpl.tsCode,
    dartCode: tpl.dartCode || '',
    blocklyXml: '',
    codingMode: tpl.coding || 'code',
    npmPackages: [],
    assets: [],
  };
}

const ALL_TEMPLATES = loadAllNineStarterTemplates();
const EXPECTED_IDS = [
  'meal-notifier',
  'class-timer',
  'local-memo',
  'monthly-meal-allergy',
  'class-notice-board',
  'group-maker',
  'supplies-check',
  'quiz-buzzer',
  'class-timetable',
];

describe('Track H-3: All 9 Starter Presets End-to-End Verification', () => {
  it('loads all 9 starter presets in exact expected order with valid metadata and Craft.js trees', () => {
    const ids = ALL_TEMPLATES.map((t) => String(t.id));
    assert.deepEqual(ids, EXPECTED_IDS);

    for (const tpl of ALL_TEMPLATES) {
      assert.ok(tpl.name && tpl.name.trim().length > 0, `${tpl.id}: name required`);
      assert.ok(tpl.desc && tpl.desc.trim().length > 0, `${tpl.id}: desc required`);
      assert.ok(isValidCraftUiJson(tpl.uiJson), `${tpl.id}: uiJson must be valid Craft.js JSON with ROOT`);
      assert.deepEqual(
        findDuplicateCompIds(tpl.uiJson),
        [],
        `${tpl.id}: uiJson must have zero duplicate compIds`
      );

      const widgetEnabled = Boolean(tpl.meta?.widgetEnabled);
      if (widgetEnabled) {
        assert.ok(
          isValidCraftUiJson(tpl.widgetUiJson),
          `${tpl.id}: widgetEnabled=true requires valid widgetUiJson`
        );
        assert.deepEqual(
          findDuplicateCompIds(tpl.widgetUiJson),
          [],
          `${tpl.id}: widgetUiJson must have zero duplicate compIds`
        );

        // Verify zero cross-tree compId collision between uiJson and widgetUiJson
        const appTree = JSON.parse(tpl.uiJson);
        const widgetTree = JSON.parse(tpl.widgetUiJson);
        const appIds = new Set(
          Object.values(appTree)
            .map((n) => n?.props?.compId?.trim())
            .filter(Boolean)
        );
        const widgetIds = new Set(
          Object.values(widgetTree)
            .map((n) => n?.props?.compId?.trim())
            .filter(Boolean)
        );
        const overlap = [...appIds].filter((id) => widgetIds.has(id));
        assert.deepEqual(
          overlap,
          [],
          `${tpl.id}: app uiJson and widgetUiJson must not share colliding compIds (${overlap.join(', ')})`
        );
      } else {
        assert.equal(
          tpl.widgetUiJson || '',
          '',
          `${tpl.id}: widgetEnabled=false must not carry stale widgetUiJson`
        );
      }

      // Verify tsCode transpiles cleanly and parses as valid JS
      const js = transpileCodockTs(tpl.tsCode);
      assert.doesNotThrow(
        () => new vm.Script(js, { filename: `${tpl.id}.app.js` }),
        `${tpl.id}: transpiled JS must parse cleanly`
      );
    }
  });

  it('exports all 7 bodock-web presets to valid .web.BDM (browser & desktop byte-parity) and Store PR bundles', async () => {
    const webTemplates = ALL_TEMPLATES.filter((t) => t.kind === 'bodock-web');
    assert.equal(webTemplates.length, 7, 'Expected exactly 7 bodock-web presets');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-h3-web-'));
    try {
      for (const tpl of webTemplates) {
        const project = toProjectFromTemplate(tpl);
        const manifest = buildBdmManifest(project, {
          kind: 'web',
          hasCustomWidget: Boolean(project.meta.widgetEnabled && project.widgetUiJson.trim()),
        });
        const manifestErrors = validateBdmManifest(manifest);
        assert.deepEqual(
          manifestErrors,
          [],
          `${tpl.id}: manifest validation failed: ${manifestErrors.join('; ')}`
        );

        const storeCheck = validateForStorePr(manifest);
        assert.equal(
          storeCheck.valid,
          true,
          `${tpl.id}: Store PR should be valid (${storeCheck.errors.join('; ')})`
        );

        // Preview / bundle build
        const bundle = buildWebBundleFiles({
          id: project.meta.id,
          name: project.meta.name,
          uiJson: project.uiJson,
          tsCode: project.tsCode,
          assets: project.assets,
        });
        assert.ok(/<!doctype html>/i.test(bundle.html), `${tpl.id}: html missing doctype`);
        assert.ok(bundle.js.length > 0, `${tpl.id}: js must not be empty`);
        const previewHtml = buildLivePreviewHtml({
          id: project.meta.id,
          name: project.meta.name,
          uiJson: project.uiJson,
          tsCode: project.tsCode,
          assets: project.assets,
        });
        assert.ok(/<!doctype html>/i.test(previewHtml), `${tpl.id}: previewHtml missing doctype`);

        // Browser .web.BDM
        const browserPkg = await buildBrowserWebBdmPackage(project);
        assert.equal(browserPkg.ok, true, `${tpl.id}: browser .web.BDM failed: ${browserPkg.message}`);
        const structuralWarnings = (browserPkg.warnings || []).filter(
          (w) => /중복|widgetUiJson|uiJson|파싱|누락/.test(w)
        );
        assert.deepEqual(
          structuralWarnings,
          [],
          `${tpl.id}: unexpected structural .web.BDM warnings: ${structuralWarnings.join('; ')}`
        );

        // Desktop .web.BDM
        const desktopRes = await exportWebBdm(project, tmpDir);
        assert.equal(desktopRes.ok, true, `${tpl.id}: desktop exportWebBdm failed: ${desktopRes.message}`);
        assert.ok(desktopRes.outputPath && fs.existsSync(desktopRes.outputPath), `${tpl.id}: desktop .web.BDM file missing`);

        // Byte-for-byte parity on core ZIP entries
        const bZip = browserPkg.zip;
        const dZip = await JSZip.loadAsync(fs.readFileSync(desktopRes.outputPath));
        for (const entry of ['manifest.json', 'index.html', 'styles.css', 'app.js', 'widget.html', 'widget.css']) {
          const bFile = bZip.file(entry);
          const dFile = dZip.file(entry);
          assert.ok(bFile && dFile, `${tpl.id}: missing ${entry} in browser or desktop ZIP`);
          assert.equal(
            await bFile.async('string'),
            await dFile.async('string'),
            `${tpl.id}: browser vs desktop mismatch in ${entry}`
          );
        }

        // Browser Store PR bundle
        const storeBundle = await buildBrowserStorePrBundle(project);
        assert.equal(storeBundle.ok, true, `${tpl.id}: Store PR bundle failed: ${storeBundle.message}`);
        assert.equal(storeBundle.reviewPolicy, storeCheck.reviewPolicy);
        assert.ok(storeBundle.zip.file(`third/${manifest.id}/manifest.json`), `${tpl.id}: Store PR ZIP missing manifest.json`);
        assert.ok(storeBundle.zip.file(`third/${manifest.id}/index.html`), `${tpl.id}: Store PR ZIP missing index.html`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('verifies class-timer (bodock-flutter) Dart buildRoot/buildWidget, standalone Dart, and web-bdm guard', async () => {
    const tpl = ALL_TEMPLATES.find((t) => t.id === 'class-timer');
    assert.ok(tpl, 'class-timer preset must exist');
    assert.equal(tpl.kind, 'bodock-flutter');
    assert.ok(tpl.dartCode && tpl.dartCode.includes('Widget buildRoot()'), 'CLASS_TIMER_DART must define buildRoot()');
    assert.ok(tpl.dartCode.includes('Widget buildWidget()'), 'CLASS_TIMER_DART must define buildWidget()');
    assert.ok(tpl.dartCode.includes('void _reset()'), 'CLASS_TIMER_DART must define _reset()');

    const project = toProjectFromTemplate(tpl);
    const manifest = buildBdmManifest(project, { kind: 'flutter', hasCustomWidget: true });
    assert.equal(manifest.entry, 'module.evc');
    assert.deepEqual(validateBdmManifest(manifest), []);

    // Generated Flutter Dart (BDM & Standalone)
    const bdmDart = buildFlutterDartSource({ id: project.meta.id, name: project.meta.name, uiJson: project.uiJson, widgetUiJson: project.widgetUiJson, tsCode: project.tsCode, dartCodeOverride: project.dartCode });
    assert.ok(bdmDart.includes('buildRoot'), 'BDM Dart must include buildRoot');
    const standaloneDart = buildFlutterStandaloneDartSource({ id: project.meta.id, name: project.meta.name, uiJson: project.uiJson, widgetUiJson: project.widgetUiJson, tsCode: project.tsCode, dartCodeOverride: project.dartCode });
    assert.ok(standaloneDart.includes('void main()'), 'Standalone Dart must include void main()');

    // Web BDM must reject bodock-flutter
    const browserRes = await buildBrowserWebBdmPackage(project);
    assert.equal(browserRes.ok, false, 'buildBrowserWebBdmPackage must reject bodock-flutter');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-h3-flutter-'));
    try {
      const webRes = await exportWebBdm(project, tmpDir);
      assert.equal(webRes.ok, false, 'exportWebBdm must reject bodock-flutter');

      // Without CODOCK_EVC_COMPILER, exportFlutterBdm returns clear 준비 중 error
      // unless the built-in tools/evc_compiler + Flutter SDK are available.
      const prevEnv = process.env.CODOCK_EVC_COMPILER;
      delete process.env.CODOCK_EVC_COMPILER;
      try {
        const { resolveEvcCompiler } = require('../dist-electron/electron/exporters/flutterBdmExporter.js');
        const detected = resolveEvcCompiler({ envValue: undefined });
        if (detected.configured && detected.mode === 'builtin-flutter') {
          assert.equal(detected.status, 'ready');
        } else {
          const flRes = await exportFlutterBdm(project, tmpDir);
          assert.equal(flRes.ok, false);
          assert.match(flRes.message || '', /CODOCK_EVC_COMPILER/);
        }
      } finally {
        if (prevEnv !== undefined) process.env.CODOCK_EVC_COMPILER = prevEnv;
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('verifies local-memo (electron-app) exports Electron ZIP cleanly and is blocked from .web.BDM & Store PR', async () => {
    const tpl = ALL_TEMPLATES.find((t) => t.id === 'local-memo');
    assert.ok(tpl, 'local-memo preset must exist');
    assert.equal(tpl.kind, 'electron-app');
    assert.equal(Boolean(tpl.meta?.widgetEnabled), false);
    assert.equal(tpl.widgetUiJson, '');

    const project = toProjectFromTemplate(tpl);
    assert.equal(isElectronOnlyCode(project.tsCode), true);
    assert.ok(inferPermissionsFromCode(project.tsCode).includes('fs'));

    // Blocked on .web.BDM & Store PR
    const browserPkg = await buildBrowserWebBdmPackage(project);
    assert.equal(browserPkg.ok, false, 'local-memo must be blocked from browser .web.BDM');
    const storeBundle = await buildBrowserStorePrBundle(project);
    assert.equal(storeBundle.ok, false, 'local-memo must be blocked from Store PR');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-h3-electron-'));
    try {
      const webRes = await exportWebBdm(project, tmpDir);
      assert.equal(webRes.ok, false);

      const elecResults = await exportElectronApp(project, ['win'], tmpDir, false);
      assert.equal(elecResults.length, 1);
      const elecRes = elecResults[0];
      assert.equal(elecRes.ok, true, `exportElectronApp failed: ${elecRes.message}`);
      assert.ok(elecRes.outputPath && fs.existsSync(elecRes.outputPath));
      const zip = await JSZip.loadAsync(fs.readFileSync(elecRes.outputPath));
      const zipNames = Object.keys(zip.files);
      assert.ok(zipNames.some((n) => n.endsWith('package.json')), 'Electron ZIP missing package.json');
      assert.ok(zipNames.some((n) => n.endsWith('main.js')), 'Electron ZIP missing main.js');
      assert.ok(zipNames.some((n) => n.endsWith('index.html')), 'Electron ZIP missing index.html');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('verifies preset-specific hardening fixes (group-maker, supplies-check, monthly-meal-allergy, class-notice-board, class-timetable)', () => {
    const byId = Object.fromEntries(ALL_TEMPLATES.map((t) => [t.id, t]));

    // group-maker: widget reshuffle falls back to saved storage when input_students is absent
    assert.ok(
      byId['group-maker'].tsCode.includes('codock.storage.get<SavedGroupState>(GROUP_STORAGE_KEY)'),
      'group-maker should read saved roster/groupCount before falling back to defaults'
    );

    // supplies-check: widget placeholder lists all 4 items matching "0 / 4 완료"
    assert.ok(
      byId['supplies-check'].widgetUiJson.includes('교과서 · 필기도구 · 알림장 · 물통'),
      'supplies-check widget placeholder should match all 4 items'
    );

    // monthly-meal-allergy: uses widget_mm_result and parses parenthesized allergy codes
    assert.ok(byId['monthly-meal-allergy'].widgetUiJson.includes('widget_mm_result'));
    assert.ok(byId['monthly-meal-allergy'].tsCode.includes('widget_mm_result'));
    assert.ok(byId['monthly-meal-allergy'].tsCode.includes('today?.allergies'));

    // class-notice-board: CodockInput uses defaultValue/inputType (not value) and widget_notice_banner
    const noticeTree = JSON.parse(byId['class-notice-board'].uiJson);
    const inputNode = Object.values(noticeTree).find((n) => n?.props?.compId === 'input_notice_msg');
    assert.ok(inputNode, 'class-notice-board must have input_notice_msg');
    assert.equal(inputNode.props.inputType, 'text');
    assert.equal(inputNode.props.defaultValue, '');
    assert.equal('value' in inputNode.props, false);
    assert.ok(byId['class-notice-board'].widgetUiJson.includes('widget_notice_banner'));

    // class-timetable: error catch updates next/widget fields too
    assert.ok(byId['class-timetable'].tsCode.includes("codock.ui.setText('widget_tt_next'"));
  });
});

describe('Track H-1/H-3: Edge-Case & Security Regressions', () => {
  it('handles empty, malformed, and cyclic Craft.js JSON without throwing or stack overflow', () => {
    assert.equal(isValidCraftUiJson(''), false);
    assert.equal(isValidCraftUiJson('{not-json'), false);
    assert.equal(isValidCraftUiJson('{}'), false);
    assert.equal(isValidCraftUiJson(JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, nodes: [] } })), true);

    // Cyclic node graph: ROOT -> A -> B -> A
    const cyclicJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, props: {}, nodes: ['A'] },
      A: { type: { resolvedName: 'CardBox' }, props: { compId: 'card_a' }, nodes: ['B'] },
      B: { type: { resolvedName: 'CardBox' }, props: { compId: 'card_b' }, nodes: ['A'] },
    });
    const webBundle = buildWebBundleFiles({
      id: 'cyclic-test',
      name: 'Cyclic Test',
      uiJson: cyclicJson,
      tsCode: 'codock.toast("ok");',
    });
    assert.ok(webBundle.html.includes('card_a'));
    assert.ok(webBundle.html.includes('card_b'));

    const dartSrc = buildFlutterDartSource({ id: 'cyclic-test', name: 'Cyclic Test', uiJson: cyclicJson, tsCode: '' });
    assert.ok(dartSrc.includes('buildRoot'));
  });

  it('escapes Korean, quotes, and HTML/script injection characters in title & shell commands', () => {
    const nastyName = `급식 "알림" '보드' <script>alert(1)</script> & $(rm -rf /)`;
    const escaped = escapeHtml(nastyName);
    assert.ok(!escaped.includes('<script>'));
    assert.ok(escaped.includes('&lt;script&gt;'));
    assert.ok(escaped.includes('&quot;'));
    assert.ok(escaped.includes('&#39;'));

    const cmd = buildStorePrCommand({
      id: 'meal-test',
      name: '급식 "테스트" $(whoami) `id`',
      version: '1.0.0',
      entryType: 'web',
    });
    assert.ok(!cmd.includes('$(whoami)'), 'buildStorePrCommand must escape $()');
    assert.ok(!cmd.includes('`id`'), 'buildStorePrCommand must escape backticks');
  });

  it('emits warnings on duplicate compIds and broken widgetUiJson during .web.BDM export', async () => {
    const dupUiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, props: {}, nodes: ['n1', 'n2'] },
      n1: { type: { resolvedName: 'CodockText' }, props: { compId: 'dup_id', text: 'A' }, nodes: [] },
      n2: { type: { resolvedName: 'CodockText' }, props: { compId: 'dup_id', text: 'B' }, nodes: [] },
    });
    assert.deepEqual(findDuplicateCompIds(dupUiJson), ['dup_id']);

    const project = toProjectFromTemplate(ALL_TEMPLATES[0]);
    project.uiJson = dupUiJson;
    project.widgetUiJson = '{broken-json';

    const pkg = await buildBrowserWebBdmPackage(project);
    assert.equal(pkg.ok, true);
    assert.ok(
      (pkg.warnings || []).some((w) => w.includes('dup_id')),
      `Expected duplicate compId warning, got: ${(pkg.warnings || []).join('; ')}`
    );
    assert.ok(
      (pkg.warnings || []).some((w) => w.includes('widgetUiJson')),
      `Expected malformed widgetUiJson warning, got: ${(pkg.warnings || []).join('; ')}`
    );
  });

  it('strips comments before permission inference so commented codock.node.* does not trigger fs/Electron-only', () => {
    const commentedCode = `
      // codock.node.readFile('/etc/passwd')
      /* codock.net.fetch('https://example.com'); codock.os.exec('ls'); */
      codock.toast('안녕하세요');
    `;
    const perms = inferPermissionsFromCode(commentedCode);
    assert.deepEqual(perms, ['toast']);
    assert.deepEqual(detectPrivilegedApis(commentedCode), []);
    assert.equal(isElectronOnlyCode(commentedCode), false);
  });

  it('rejects path traversal, invalid SemVer, and invalid widget span bounds in validateBdmManifest', () => {
    const project = toProjectFromTemplate(ALL_TEMPLATES[0]);
    const base = buildBdmManifest(project, { kind: 'web', hasCustomWidget: true });
    assert.deepEqual(validateBdmManifest(base), []);

    const badEntry = { ...base, entry: '../evil.html' };
    assert.ok(validateBdmManifest(badEntry).length > 0);

    const badWidgetEntry = { ...base, widget: { ...base.widget, entry: '/etc/passwd' } };
    assert.ok(validateBdmManifest(badWidgetEntry).length > 0);

    const badKernel = { ...base, minKernelVersion: 'not-semver' };
    assert.ok(validateBdmManifest(badKernel).length > 0);

    // defaultSpanX: 0 must NOT be silently coerced to 2 by buildBdmManifest
    const zeroSpanProj = toProjectFromTemplate(ALL_TEMPLATES[0]);
    zeroSpanProj.meta.defaultSpanX = 0;
    const zeroManifest = buildBdmManifest(zeroSpanProj, { kind: 'web', hasCustomWidget: true });
    assert.equal(zeroManifest.widget.defaultSpanX, 0);
    assert.ok(validateBdmManifest(zeroManifest).length > 0);
  });

  it('verifies applySelectTemplate in App.tsx resets modal/drawer state and locks branch', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const fnMatch = appSrc.match(/const applySelectTemplate = [\s\S]*?\n  \};/);
    assert.ok(fnMatch, 'applySelectTemplate must exist in src/App.tsx');
    const body = fnMatch[0];
    assert.ok(body.includes('branchLocked: true'), 'applySelectTemplate must set branchLocked: true');
    assert.ok(body.includes("setDriveSyncStatus('idle')"), 'applySelectTemplate must reset driveSyncStatus');
    assert.ok(body.includes('setAssetDrawerOpen(false)'), 'applySelectTemplate must close assetDrawerOpen');
    assert.ok(body.includes('setShowExport(false)'), 'applySelectTemplate must close ExportModal');
    assert.ok(body.includes('setShowSettings(false)'), 'applySelectTemplate must close ProjectSettingsModal');
  });
});
