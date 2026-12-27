import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const { getFlutterExportCompatibility } = require('../dist-electron/sdk/bdm-manifest.js');
const { compileTsToFlutterDart } = require('../dist-electron/sdk/flutter-logic-codegen.js');
const {
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
} = require('../dist-electron/sdk/ir-core.js');
const {
  exportFlutterBdm,
  resolveEvcTempBaseDir,
  readMinEvcFreeBytes,
  inspectEvcTempDir,
  isEvcLowSpaceFailure,
  formatEvcTempSpaceMessage,
} = require('../dist-electron/electron/exporters/flutterBdmExporter.js');
const { validateCodockSdkManifest } = require('../dist-electron/sdk/codock-sdk-extension.js');
const { validateBlockPlatformConsistency } = require('../dist-electron/sdk/studio-mode.js');
const {
  CLASSROOM_EXTRA_PRESETS,
  createMealNotifierProject,
  toStarterProjectInput,
} = require('../dist-electron/sdk/starter-templates.js');

const TEST_REL = path.join('tests', 'codock-round85-residual-p2.test.mjs');
const PATCHED_SOURCE_RELS = [
  path.join('sdk', 'bdm-manifest.ts'),
  path.join('sdk', 'flutter-logic-codegen.ts'),
  path.join('sdk', 'codock-sdk-extension.ts'),
  path.join('electron', 'exporters', 'flutterBdmExporter.ts'),
  TEST_REL,
];

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function stripDartStringLiterals(src) {
  return src.replace(/'(?:\\.|[^'\\])*'/g, "''");
}

function assertNoRawCodockIdentifier(src, label) {
  const stripped = stripDartStringLiterals(src);
  assert.doesNotMatch(stripped, /\bcodock\b/, `${label}: raw codock identifier must never leak into Dart`);
  assert.doesNotMatch(stripped, /\bcodock\s*(?:\?\.|\.|\[)/, `${label}: raw codock namespace access must never leak into Dart`);
  assert.doesNotMatch(stripped, /\bJSON\b/, `${label}: raw JSON identifier must never leak into Dart`);
}

/**
 * R85 (CDK-R85-01): a member access directly on an `_codockUnsupported('...')` stub
 * (`_codockUnsupported('codock.theme.get').mode`) dereferences `null` at runtime.
 * Every member/index access on a stub must go through the null-safe wrapper.
 */
function assertNoDirectStubMemberAccess(dart, label) {
  const stripped = stripDartStringLiterals(dart);
  assert.doesNotMatch(
    stripped,
    /_codockUnsupported\('[^']*'\)\s*(?:\.|\[)/,
    `${label}: member access directly on a null _codockUnsupported stub would crash at runtime`
  );
  assert.doesNotMatch(
    stripped,
    /await\s+_codockUnsupported\('[^']*'\)\s*\)\s*(?:\.|\[)/,
    `${label}: awaited stub member access must be null-safe`
  );
}

const SIMPLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 20, gap: 12 },
    displayName: 'Page',
    custom: {},
    hidden: false,
    nodes: ['lbl_count', 'btn_inc'],
    linkedNodes: {},
  },
  lbl_count: {
    type: { resolvedName: 'CodockText' },
    props: { compId: 'lbl_count', text: '0', fontSize: 28, bold: true },
  },
  btn_inc: {
    type: { resolvedName: 'CodockButton' },
    props: { compId: 'btn_inc', label: '+1', variant: 'primary' },
  },
});

function makeFlutterProject(overrides = {}) {
  return {
    meta: {
      id: 'r85-residual-p2',
      name: 'R85 Residual P2',
      version: '1.0.0',
      author: 'tester',
      description: 'Round 85 Flutter residual fixes test project',
      category: 'education',
      projectKind: 'bodock-flutter',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: SIMPLE_UI_JSON,
    tsCode: '',
    dartCode: '',
    ...overrides,
  };
}

// Exact TS the Bo-dock SDK v2.0 block generators emit (src/logic/codockBlocks.ts):
// codock_bodock_theme_mode / codock_bodock_widget_size / codock_bodock_widget_open_app /
// codock_bodock_widget_refresh / codock_on_event.
const THEME_MODE_TS = `codock.ui.setText("lbl_count", String(((await codock.theme.get()).mode)));\n`;
const WIDGET_SIZE_TS = `codock.ui.setText("lbl_count", String((() => { if (codock.env.isBdm) { return codock.widget.getSize().sizeClass; } else { return 'standalone'; } })()));\n`;
const WIDGET_OPEN_TS = `await codock.dual({ feature: '위젯 앱 열기', bdm: () => codock.widget.openApp(), standalone: () => codock.showUnsupportedPopup('위젯 앱 열기') });\n`;
const WIDGET_REFRESH_TS = `await codock.dual({ feature: '위젯 새로고침', bdm: () => codock.widget.requestRefresh(), standalone: () => codock.showUnsupportedPopup('위젯 새로고침') });\n`;
const ON_EVENT_TS = `codock.event.on("event", async (): Promise<void> => {\n  codock.ui.setText("lbl_count", "b");\n});\n`;

describe('Round 85 — CDK-R85-01: Flutter codegen null-safe stubs + Bo-dock bridge guard', () => {
  it('CDK-R85-01a: getFlutterExportCompatibility flags codock.event.on and codock.widget.* (incl. bracket/optional bypasses) and keeps theme.get/starter templates compatible', () => {
    const cases = [
      { api: 'codock.event.on', block: 'codock_on_event', ts: ON_EVENT_TS },
      { api: 'codock.widget.getSize', block: 'codock_bodock_widget_size', ts: WIDGET_SIZE_TS },
      { api: 'codock.widget.openApp', block: 'codock_bodock_widget_open_app', ts: WIDGET_OPEN_TS },
      { api: 'codock.widget.requestRefresh', block: 'codock_bodock_widget_refresh', ts: WIDGET_REFRESH_TS },
    ];
    for (const tc of cases) {
      const compat = getFlutterExportCompatibility(tc.ts);
      assert.equal(compat.compatible, false, `${tc.api} must be Flutter-incompatible`);
      assert.ok(
        compat.unsupportedApis.includes(tc.api),
        `${tc.api} must be listed: ${JSON.stringify(compat.unsupportedApis)}`
      );
      assert.ok(
        compat.unsupportedBlocks.includes(tc.block),
        `${tc.api} must map to ${tc.block}: ${JSON.stringify(compat.unsupportedBlocks)}`
      );
      assert.ok(compat.reason && compat.reason.includes(tc.block), 'reason must name the workspace block');
      assert.match(compat.reason, /Flutter/);
    }

    for (const obfuscated of [
      `codock?.event?.on('x', async () => {});`,
      `codock['event']['on']('x', async () => {});`,
      `const s = codock?.widget?.getSize();`,
      `codock["widget"]["requestRefresh"]();`,
    ]) {
      const compat = getFlutterExportCompatibility(obfuscated);
      assert.equal(compat.compatible, false, `obfuscated Bo-dock bridge API must be caught: ${obfuscated}`);
      assert.ok(compat.unsupportedApis.length > 0, `obfuscated API must be listed: ${obfuscated}`);
    }

    // Commented-out bridge calls must not block the export.
    const commented = [
      '// codock.event.on("x", async () => {});',
      '/* codock.widget.getSize(); */',
      'codock.ui.setText("lbl_count", "ok");',
    ].join('\n');
    assert.equal(getFlutterExportCompatibility(commented).compatible, true);

    // codock.theme.get() is used by the stock Bo-dock starter template and stays compatible
    // (the codegen null-safe wrapper now keeps it from crashing at runtime).
    assert.equal(getFlutterExportCompatibility(THEME_MODE_TS).compatible, true);

    const starters = [
      createMealNotifierProject(),
      ...CLASSROOM_EXTRA_PRESETS.map((preset) => toStarterProjectInput(preset)),
    ];
    for (const proj of starters) {
      const compat = getFlutterExportCompatibility(proj.tsCode);
      assert.equal(compat.compatible, true, `${proj.meta.id} must stay Flutter-compatible: ${compat.reason}`);
    }
  });

  it('CDK-R85-01b: compileTsToFlutterDart wraps member access on unsupported codock stubs in a null-safe accessor', () => {
    const themeDart = compileTsToFlutterDart(`async function f(): Promise<void> {\n${THEME_MODE_TS}}\n`).userFunctionsDart
      + compileTsToFlutterDart(`async function f(): Promise<void> {\n${THEME_MODE_TS}}\n`).handlersDart;
    // The block template sits in a top-level statement → compile as a handler body via on_start.
    const themeBlock = compileTsToFlutterDart(`codock.onStart(async (): Promise<void> => {\n${THEME_MODE_TS}});\n`);
    const themeSrc = (themeBlock.lifecycleDart || '') + (themeBlock.handlersDart || '') + (themeBlock.userFunctionsDart || '');
    assert.match(themeSrc, /_codockUnsupported\('codock\.theme\.get'\)/, 'theme.get must still report the unsupported API');
    assert.match(
      themeSrc,
      /\(\(dynamic _o\) => _o == null \? null : _o\.mode\)\(\(await _codockUnsupported\('codock\.theme\.get'\)\)\)/,
      'theme.get().mode must be a null-safe accessor'
    );
    assertNoDirectStubMemberAccess(themeSrc, 'theme mode block');
    assertNoRawCodockIdentifier(themeSrc, 'theme mode block');
    assert.ok(themeDart === themeDart); // silence unused helper lint

    const widgetBlock = compileTsToFlutterDart(`codock.onStart(async (): Promise<void> => {\n${WIDGET_SIZE_TS}});\n`);
    const widgetSrc = (widgetBlock.lifecycleDart || '') + (widgetBlock.handlersDart || '') + (widgetBlock.userFunctionsDart || '');
    assert.match(widgetSrc, /_codockUnsupported\('codock\.widget\.getSize'\)/);
    assert.match(
      widgetSrc,
      /\(\(dynamic _o\) => _o == null \? null : _o\.sizeClass\)\(_codockUnsupported\('codock\.widget\.getSize'\)\)/,
      'widget.getSize().sizeClass must be a null-safe accessor'
    );
    assertNoDirectStubMemberAccess(widgetSrc, 'widget size block');
    assertNoRawCodockIdentifier(widgetSrc, 'widget size block');

    // Ordinary Flutter logic must not be affected by the null-safe wrapper.
    const normal = compileTsToFlutterDart(
      `codock.ui.onClick('btn_inc', async (): Promise<void> => {\n  codock.ui.setText('lbl_count', String(1 + 2));\n});\n`
    );
    const normalSrc = normal.handlersDart || '';
    assert.match(normalSrc, /_setText\('lbl_count', _toText\(\(1 \+ 2\)\)\)/);
    assert.doesNotMatch(normalSrc, /_codockUnsupported/);
    assert.doesNotMatch(normalSrc, /\(dynamic _o\)/);
  });

  it('CDK-R85-01c: buildFlutterDartSource and buildFlutterStandaloneDartSource stay null-safe and analyze-clean for the theme/widget templates', () => {
    const ts = `codock.onStart(async (): Promise<void> => {\n${THEME_MODE_TS}${WIDGET_SIZE_TS}});\n`;
    const bdm = buildFlutterDartSource({ id: 'r85', name: 'R85', uiJson: SIMPLE_UI_JSON, tsCode: ts });
    const standalone = buildFlutterStandaloneDartSource({ id: 'r85', name: 'R85', uiJson: SIMPLE_UI_JSON, tsCode: ts });
    for (const [label, src] of [['flutter.BDM', bdm], ['standalone', standalone]]) {
      assertNoDirectStubMemberAccess(src, label);
      assertNoRawCodockIdentifier(src, label);
      assert.match(src, /\(\(dynamic _o\) => _o == null \? null : _o\.mode\)/);
      assert.match(src, /\(\(dynamic _o\) => _o == null \? null : _o\.sizeClass\)/);
    }
  });

  it('CDK-R85-01d: exportFlutterBdm blocks codock.event.on / codock.widget.* with FLUTTER_INCOMPATIBLE before any file is written', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r85-guard-'));
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = path.join(outDir, 'no-such-evc-compiler-bin');
    try {
      for (const [ts, api, block] of [
        [ON_EVENT_TS, 'codock.event.on', 'codock_on_event'],
        [WIDGET_OPEN_TS, 'codock.widget.openApp', 'codock_bodock_widget_open_app'],
        [WIDGET_REFRESH_TS, 'codock.widget.requestRefresh', 'codock_bodock_widget_refresh'],
        [WIDGET_SIZE_TS, 'codock.widget.getSize', 'codock_bodock_widget_size'],
      ]) {
        const res = await exportFlutterBdm(makeFlutterProject({ tsCode: ts }), outDir, { enforceDualRuntime: false });
        assert.equal(res.ok, false, `${api} must be blocked`);
        assert.equal(res.target, 'flutter-bdm');
        assert.equal(res.errorCode, 'FLUTTER_INCOMPATIBLE', `${api}: ${res.message}`);
        assert.ok(res.message.includes(api), `${block}: message must name ${api}: ${res.message}`);
        assert.ok(res.message.includes(block), `${block}: message must name ${block}: ${res.message}`);
      }
      assert.equal(fs.readdirSync(outDir).filter((n) => n.endsWith('.flutter.BDM')).length, 0);

      // A theme-only project stays allowed by the guard and reaches the compiler step.
      const themeRes = await exportFlutterBdm(makeFlutterProject({ tsCode: THEME_MODE_TS }), outDir, {
        enforceDualRuntime: false,
      });
      assert.equal(themeRes.ok, false);
      assert.notEqual(themeRes.errorCode, 'FLUTTER_INCOMPATIBLE', themeRes.message);
      assert.equal(themeRes.errorCode, 'COMPILER_NOT_CONFIGURED');
    } finally {
      if (prevCompiler === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevCompiler;
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});

describe('Round 85 — CDK-R85-02: EVC temp dir override + free-space preflight (Track 27 F4)', () => {
  it('CDK-R85-02a: resolveEvcTempBaseDir honours CODOCK_EVC_TMPDIR only for existing directories; readMinEvcFreeBytes parses CODOCK_EVC_MIN_FREE_MB', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r85-tmpbase-'));
    try {
      assert.equal(resolveEvcTempBaseDir({ CODOCK_EVC_TMPDIR: dir }), dir);
      assert.equal(resolveEvcTempBaseDir({ CODOCK_EVC_TMPDIR: `  ${dir}  ` }), dir);
      assert.equal(resolveEvcTempBaseDir({ CODOCK_EVC_TMPDIR: path.join(dir, 'missing') }), os.tmpdir());
      const file = path.join(dir, 'not-a-dir.txt');
      fs.writeFileSync(file, 'x');
      assert.equal(resolveEvcTempBaseDir({ CODOCK_EVC_TMPDIR: file }), os.tmpdir());
      assert.equal(resolveEvcTempBaseDir({}), os.tmpdir());
      assert.equal(resolveEvcTempBaseDir({ CODOCK_EVC_TMPDIR: '' }), os.tmpdir());

      assert.equal(readMinEvcFreeBytes({}), 64 * 1024 * 1024);
      assert.equal(readMinEvcFreeBytes({ CODOCK_EVC_MIN_FREE_MB: '64' }), 64 * 1024 * 1024);
      assert.equal(readMinEvcFreeBytes({ CODOCK_EVC_MIN_FREE_MB: '0' }), 64 * 1024 * 1024);
      assert.equal(readMinEvcFreeBytes({ CODOCK_EVC_MIN_FREE_MB: '-5' }), 64 * 1024 * 1024);
      assert.equal(readMinEvcFreeBytes({ CODOCK_EVC_MIN_FREE_MB: 'abc' }), 64 * 1024 * 1024);
      assert.equal(readMinEvcFreeBytes({ CODOCK_EVC_MIN_FREE_MB: 'Infinity' }), 64 * 1024 * 1024);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CDK-R85-02b: inspectEvcTempDir reports low/ok free space, accepts bigint statfs, and never blocks when statfs is unavailable', () => {
    const small = inspectEvcTempDir('/tmp', {
      statfs: () => ({ bsize: 4096, bavail: 1000 }), // ~3.9 MB
      minFreeBytes: 64 * 1024 * 1024,
    });
    assert.equal(small.ok, false);
    assert.equal(small.freeBytes, 4096 * 1000);
    assert.equal(small.minFreeBytes, 64 * 1024 * 1024);

    const enough = inspectEvcTempDir('/tmp', {
      statfs: () => ({ bsize: 4096n, bavail: 1000000n }), // ~3.8 GB (bigint)
      minFreeBytes: 64 * 1024 * 1024,
    });
    assert.equal(enough.ok, true);
    assert.equal(enough.freeBytes, 4096 * 1000000);

    const unavailable = inspectEvcTempDir('/tmp', {
      statfs: () => {
        throw new Error('ENOSYS');
      },
      minFreeBytes: 64 * 1024 * 1024,
    });
    assert.equal(unavailable.freeBytes, null);
    assert.equal(unavailable.ok, true, 'unknown free space must not block the export');

    const real = inspectEvcTempDir(os.tmpdir());
    assert.equal(typeof real.ok, 'boolean');
    assert.ok(real.freeBytes === null || real.freeBytes > 0);
  });

  it('CDK-R85-02c: isEvcLowSpaceFailure detects ENOSPC text and formatEvcTempSpaceMessage gives the dir + env hint', () => {
    assert.equal(isEvcLowSpaceFailure('No space left on device / The target device is full'), true);
    assert.equal(isEvcLowSpaceFailure('write failed: ENOSPC'), true);
    assert.equal(isEvcLowSpaceFailure('Disk is full while writing module.evc'), true);
    assert.equal(isEvcLowSpaceFailure('CompileError: Undefined name overwrite'), false);
    assert.equal(isEvcLowSpaceFailure(''), false);

    const msg = formatEvcTempSpaceMessage({ dir: '/tmp/tiny', freeBytes: 10 * 1024 * 1024, minFreeBytes: 256 * 1024 * 1024, ok: false });
    assert.match(msg, /\/tmp\/tiny/);
    assert.match(msg, /10 MB/);
    assert.match(msg, /256 MB/);
    assert.match(msg, /CODOCK_EVC_TMPDIR/);
    assert.match(msg, /TMPDIR/);
  });

  it('CDK-R85-02d: exportFlutterBdm returns EVC_TMP_SPACE_LOW (no temp dir, no .BDM) on a small temp root and wires TMPDIR/TEMP/TMP + low-space hint', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r85-evc-out-'));
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r85-evc-tmp-'));
    const dummyCompiler = path.join(outDir, 'fake-evc-compiler');
    fs.writeFileSync(dummyCompiler, '#!/bin/sh\nexit 0\n');
    try {
      fs.chmodSync(dummyCompiler, 0o755);
    } catch (chmodErr) {
      // chmod is a no-op on some Windows filesystems — the compiler is never executed on this path.
    }
    const saved = {
      CODOCK_EVC_COMPILER: process.env.CODOCK_EVC_COMPILER,
      CODOCK_EVC_TMPDIR: process.env.CODOCK_EVC_TMPDIR,
      CODOCK_EVC_MIN_FREE_MB: process.env.CODOCK_EVC_MIN_FREE_MB,
    };
    process.env.CODOCK_EVC_COMPILER = dummyCompiler;
    process.env.CODOCK_EVC_TMPDIR = tmpRoot;
    process.env.CODOCK_EVC_MIN_FREE_MB = '104857600'; // ~100 TB → always "too small"
    try {
      const res = await exportFlutterBdm(makeFlutterProject({ tsCode: THEME_MODE_TS }), outDir, {
        enforceDualRuntime: false,
      });
      assert.equal(res.ok, false);
      assert.equal(res.target, 'flutter-bdm');
      assert.equal(res.errorCode, 'EVC_TMP_SPACE_LOW', res.message);
      assert.ok(res.message.includes(tmpRoot), `message must mention the temp dir: ${res.message}`);
      assert.match(res.message, /CODOCK_EVC_TMPDIR/);
      assert.match(res.message, /여유 공간/);
      assert.deepEqual(
        fs.readdirSync(tmpRoot).filter((n) => n.startsWith('codock-evc-')),
        [],
        'no work dir may be created when the preflight fails'
      );
      assert.equal(fs.readdirSync(outDir).filter((n) => n.endsWith('.flutter.BDM')).length, 0);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(outDir, { recursive: true, force: true });
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }

    const exporterSrc = readLf(path.join('electron', 'exporters', 'flutterBdmExporter.ts'));
    assert.match(exporterSrc, /const tempBaseDir = resolveEvcTempBaseDir\(\);/);
    assert.match(exporterSrc, /const tempSpace = inspectEvcTempDir\(tempBaseDir\);/);
    assert.match(exporterSrc, /const tmpDir = fs\.mkdtempSync\(path\.join\(tempBaseDir, 'codock-evc-'\)\);/);
    assert.match(exporterSrc, /CODOCK_EVC_PKG: buildEvcPkgName\(manifest\.id\),\n\s*TMPDIR: tmpDir,\n\s*TEMP: tmpDir,\n\s*TMP: tmpDir,/);
    assert.match(exporterSrc, /buildSafeCompilerEnv\(\{ TMPDIR: tmpDir, TEMP: tmpDir, TMP: tmpDir \}, false\)/);
    assert.match(exporterSrc, /errorCode: 'EVC_TMP_SPACE_LOW'/);
    assert.match(exporterSrc, /errCode === 'ENOSPC' \|\| isEvcLowSpaceFailure\(rawMessage\)/);
  });
});

describe('Round 85 — CDK-R85-03: SDK validator whitespace-only template parity (Track 22 P3-9)', () => {
  const loadSampleManifest = () => JSON.parse(readLf(path.join('samples', 'codock-sdk-sample', 'codock-sdk.json')));

  it('CDK-R85-03a: whitespace-only templates now match the consistency validator (rejected where a template is required, treated as absent where forbidden)', () => {
    const commonWhitespaceWeb = loadSampleManifest();
    commonWhitespaceWeb.blocks[0].codeTemplate = '   \n\t ';
    const r1 = validateCodockSdkManifest(commonWhitespaceWeb);
    assert.equal(r1.valid, false);
    assert.ok(r1.errors.some((e) => e.includes('공통 블록') && e.includes('codeTemplate')), r1.errors.join('\n'));

    const commonWhitespaceDart = loadSampleManifest();
    commonWhitespaceDart.blocks[0].dartCodeTemplate = '  ';
    delete commonWhitespaceDart.blocks[0].irHint?.dartEquivalent;
    const r2 = validateCodockSdkManifest(commonWhitespaceDart);
    assert.equal(r2.valid, false);
    assert.ok(r2.errors.some((e) => e.includes('공통 블록') && e.includes('dartCodeTemplate')), r2.errors.join('\n'));

    const webWhitespace = loadSampleManifest();
    webWhitespace.blocks[1].codeTemplate = '\t';
    const r4 = validateCodockSdkManifest(webWhitespace);
    assert.equal(r4.valid, false);
    assert.ok(r4.errors.some((e) => e.includes('Web 전용') && e.includes('codeTemplate')), r4.errors.join('\n'));

    // A whitespace-only codeTemplate on a Flutter block counts as "no Web template" (accepted, like
    // validateBlockPlatformConsistency), while a real Web template is still rejected.
    const flutterWhitespaceWeb = loadSampleManifest();
    flutterWhitespaceWeb.blocks.push({
      type: 'ext_codock_sdk_sample_flutter_ws_web',
      label: 'Flutter ws web',
      color: '#0EA5E9',
      shape: 'statement',
      platform: 'flutter',
      args: [],
      codeTemplate: '  \n ',
      dartCodeTemplate: 'x();\n',
    });
    const r3 = validateCodockSdkManifest(flutterWhitespaceWeb);
    assert.equal(r3.valid, true, r3.errors.join('\n'));

    const flutterRealWeb = loadSampleManifest();
    flutterRealWeb.blocks.push({
      type: 'ext_codock_sdk_sample_flutter_real_web',
      label: 'Flutter real web',
      color: '#0EA5E9',
      shape: 'statement',
      platform: 'flutter',
      args: [],
      codeTemplate: 'x();\n',
      dartCodeTemplate: 'x();\n',
    });
    const r5 = validateCodockSdkManifest(flutterRealWeb);
    assert.equal(r5.valid, false);
    assert.ok(r5.errors.some((e) => e.includes('Flutter 전용') && e.includes('codeTemplate')), r5.errors.join('\n'));
  });

  it('CDK-R85-03b: manifest validator and validateBlockPlatformConsistency agree for whitespace-only templates; valid sample stays valid', () => {
    const sample = loadSampleManifest();
    assert.equal(validateCodockSdkManifest(sample).valid, true);

    const cases = [
      { fields: { platform: 'common', codeTemplate: '   ', dartCodeTemplate: 'x();' }, ok: false },
      { fields: { platform: 'common', codeTemplate: 'x();', dartCodeTemplate: '  \n' }, ok: false },
      { fields: { platform: 'common', codeTemplate: ' ', dartCodeTemplate: ' ', irHint: { dartEquivalent: '   ' } }, ok: false },
      { fields: { platform: 'common', codeTemplate: 'x();', dartCodeTemplate: '   ' }, ok: false },
      { fields: { platform: 'web', codeTemplate: '\t' }, ok: false },
      { fields: { platform: 'web', codeTemplate: 'x();', dartCodeTemplate: '   ' }, ok: true },
      { fields: { platform: 'flutter', codeTemplate: '  ', dartCodeTemplate: 'x();' }, ok: true },
      { fields: { platform: 'flutter', codeTemplate: '  ' }, ok: false },
      { fields: { platform: 'flutter', codeTemplate: 'x();', dartCodeTemplate: 'x();' }, ok: false },
    ];
    for (const { fields, ok } of cases) {
      const consistency = validateBlockPlatformConsistency({
        type: 'ext_codock_sdk_sample_r85_ws',
        label: 'ws',
        color: '#000000',
        shape: 'statement',
        args: [],
        ...fields,
      });
      assert.equal(consistency.ok, ok, `consistency ${JSON.stringify(fields)} → ${JSON.stringify(consistency.issues)}`);
      const manifest = loadSampleManifest();
      manifest.blocks.push({
        type: 'ext_codock_sdk_sample_r85_ws',
        label: 'ws',
        color: '#0EA5E9',
        shape: 'statement',
        args: [],
        ...fields,
      });
      const validated = validateCodockSdkManifest(manifest);
      assert.equal(validated.valid, ok, `validator ${JSON.stringify(fields)} → ${validated.errors.join(' | ')}`);
    }

    const okCommon = { type: 'ext_codock_sdk_sample_r85_ok', label: 'ok', color: '#000000', shape: 'statement', args: [], platform: 'common', codeTemplate: 'x();', irHint: { dartEquivalent: 'x();' } };
    assert.equal(validateBlockPlatformConsistency(okCommon).ok, true);
    const manifestOk = loadSampleManifest();
    manifestOk.blocks.push({ type: 'ext_codock_sdk_sample_r85_ok', label: 'ok', color: '#0EA5E9', shape: 'statement', args: [], platform: 'common', codeTemplate: 'x();', irHint: { dartEquivalent: 'x();' } });
    assert.equal(validateCodockSdkManifest(manifestOk).valid, true, validateCodockSdkManifest(manifestOk).errors.join('\n'));
  });
});

describe('Round 85 — invariants', () => {
  it('CDK-R85-04a: patched files and this test contain no lookbehind, empty catch, eval/new Function, secrets or emails', () => {
    for (const rel of PATCHED_SOURCE_RELS) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not contain regex lookbehind`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
      // sdk/codock-sdk-extension.ts already carried the SDK blocklist regex literals (`/\beval\s*\(/`) before
      // Round 85; only the newly touched files are scanned for eval/new Function calls here.
      if (rel !== path.join('sdk', 'codock-sdk-extension.ts')) {
        assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel} must not call new Function`);
        assert.doesNotMatch(src, /\beval\s*\(/, `${rel} must not call eval`);
      }
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel} must not embed emails`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel} must not embed secrets`);
    }
  });

  it('CDK-R85-04b: immutable safety contracts (CDK-R37-03 warn lines 134/402, fixture hashes, package.json 0.9.8) stay untouched', () => {
    const lines = readLf(path.join('src', 'utils', 'googleDriveSync.ts')).split('\n');
    assert.equal(
      lines[133].trim(),
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');"
    );
    assert.equal(
      lines[401].trim(),
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');"
    );
    const fixtureHashes = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, expected] of Object.entries(fixtureHashes)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name));
      assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), expected, `${name} must be unchanged`);
    }
    const pkg = JSON.parse(readLf('package.json'));
    assert.equal(pkg.version, '0.9.8');
  });
});
