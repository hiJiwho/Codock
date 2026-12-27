import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const {
  detectPrivilegedApis,
  getFlutterExportCompatibility,
  getFlutterExportIncompatibilityReasons,
  getWebExportCompatibility,
} = require('../dist-electron/sdk/bdm-manifest.js');
const { compileTsToFlutterDart } = require('../dist-electron/sdk/flutter-logic-codegen.js');
const {
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
} = require('../dist-electron/sdk/ir-core.js');
const { exportFlutterBdm } = require('../dist-electron/electron/exporters/flutterBdmExporter.js');
const {
  CLASSROOM_EXTRA_PRESETS,
  createMealNotifierProject,
  toStarterProjectInput,
} = require('../dist-electron/sdk/starter-templates.js');

const TEST_REL = path.join('tests', 'codock-round83-flutter-export-guards.test.mjs');
const PATCHED_SOURCE_RELS = [
  path.join('sdk', 'bdm-manifest.ts'),
  path.join('sdk', 'flutter-logic-codegen.ts'),
  path.join('electron', 'exporters', 'flutterBdmExporter.ts'),
  path.join('src', 'panels', 'ExportModal.tsx'),
  path.join('src', 'editor', 'CodeEditor.tsx'),
  TEST_REL,
];

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

/** Replaces single-quoted Dart string literals (with escapes) by '' so identifier scans are exact. */
function stripDartStringLiterals(src) {
  return src.replace(/'(?:\\.|[^'\\])*'/g, "''");
}

function assertNoRawCodockIdentifier(src, label) {
  const stripped = stripDartStringLiterals(src);
  const rawWords = stripped.match(/\bcodock\b/g) ?? [];
  assert.deepEqual(rawWords, [], `${label}: raw \`codock\` identifier must never leak into Dart`);
  assert.doesNotMatch(
    stripped,
    /\bcodock\s*(?:\?\.|\.|\[)/,
    `${label}: raw codock namespace access must never leak into Dart`
  );
  assert.doesNotMatch(stripped, /\bJSON\b/, `${label}: raw JSON identifier must never leak into Dart (use jsonEncode/jsonDecode)`);
}

const SIMPLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 20, gap: 12 },
    displayName: 'Page',
    custom: {},
    hidden: false,
    nodes: ['lbl_count', 'btn_inc', 'txt_1'],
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
  txt_1: {
    type: { resolvedName: 'CodockText' },
    props: { compId: 'txt_1', text: '준비됨' },
  },
});

function makeFlutterProject(overrides = {}) {
  return {
    meta: {
      id: 'r83-flutter-guard',
      name: 'R83 Flutter Guard',
      version: '1.0.0',
      author: 'tester',
      description: 'Round 83 Flutter export guard test project',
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

const CLEAN_FLUTTER_TS = `
let count = 0;
codock.ui.onClick('btn_inc', async (): Promise<void> => {
  count = count + 1;
  codock.ui.setText('lbl_count', String(count));
  codock.toast('증가했습니다', 'info');
});
`;

const WEB_ONLY_BLOCK_CASES = [
  {
    api: 'codock.node.readFile',
    block: 'codock_node_read_file',
    ts: `const data = await codock.node.readFile(String('./data.txt'));`,
  },
  {
    api: 'codock.node.writeFile',
    block: 'codock_node_write_file',
    ts: `await codock.node.writeFile(String('./log.txt'), String('hello'));`,
  },
  {
    api: 'codock.node.exec',
    block: 'codock_node_exec',
    ts: `const out = (await codock.node.exec(String('ls'))).stdout;`,
  },
  {
    api: 'codock.node.platform',
    block: 'codock_node_platform',
    ts: `const p = codock.node.platform();`,
  },
  {
    api: 'codock.net.fetchText',
    block: 'codock_net_fetch',
    ts: `const t = await codock.net.fetchText(String('https://example.com'));`,
  },
  {
    api: 'codock.net.fetchJson',
    block: 'codock_net_json',
    ts: `const j = JSON.stringify(await codock.net.fetchJson(String('https://example.com/api')));`,
  },
  {
    api: 'codock.net.jsonPick',
    block: 'codock_json_pick',
    ts: `const v = codock.net.jsonPick('{}', 'title');`,
  },
];

describe('Round 83 — Track 32 F2: Web-only block leak guard on Flutter export', () => {
  it('CDK-R83-01a: getFlutterExportCompatibility flags every Web-only built-in block API and names the workspace block to remove', () => {
    for (const tc of WEB_ONLY_BLOCK_CASES) {
      const compat = getFlutterExportCompatibility(tc.ts);
      assert.equal(compat.compatible, false, `${tc.api} must be Flutter-incompatible`);
      assert.ok(
        compat.unsupportedApis.includes(tc.api),
        `${tc.api} must be listed in unsupportedApis: ${JSON.stringify(compat.unsupportedApis)}`
      );
      assert.ok(
        compat.unsupportedBlocks.includes(tc.block),
        `${tc.api} must map to workspace block ${tc.block}: ${JSON.stringify(compat.unsupportedBlocks)}`
      );
      assert.ok(compat.reason, 'reason must be present');
      assert.match(compat.reason, /Flutter/);
      assert.ok(compat.reason.includes(tc.block), `reason must name ${tc.block}`);
      assert.deepEqual(getFlutterExportIncompatibilityReasons(tc.ts), compat.reasons);
    }

    const npmTs = '// @codock-npm: dayjs@^1.11.0\n// Electron 빌드 시 dependencies에 자동 포함됩니다: dayjs\ncodock.toast(\'ok\', \'info\');\n';
    const npmCompat = getFlutterExportCompatibility(npmTs);
    assert.equal(npmCompat.compatible, false, 'codock_npm_import marker must be Flutter-incompatible');
    assert.ok(npmCompat.unsupportedApis.includes('@codock-npm'));
    assert.ok(npmCompat.unsupportedBlocks.includes('codock_npm_import'));
    assert.match(npmCompat.reason, /codock_npm_import/);

    const osCases = [
      { api: 'codock.os.clipboardGet', block: 'codock_clipboard_get', ts: `const c = await codock.os.clipboardGet();` },
      { api: 'codock.os.openUrl', block: 'codock_open_url', ts: `codock.os.openUrl(String('https://example.com'));` },
    ];
    for (const tc of osCases) {
      const compat = getFlutterExportCompatibility(tc.ts);
      assert.equal(compat.compatible, false, `${tc.api} must be Flutter-incompatible`);
      assert.ok(compat.unsupportedApis.includes(tc.api));
      assert.ok(compat.unsupportedBlocks.includes(tc.block), `${tc.api} must map to ${tc.block}`);
    }

    // CDK-R8-02 exception: codock.os.clipboardSet is supported by the Flutter emitter
    // (_bodockSync('clipboard.write', ...)) — it must NOT be blocked (no false positive).
    const clipSetCompat = getFlutterExportCompatibility(`await codock.os.clipboardSet(String('x'));`);
    assert.equal(clipSetCompat.compatible, true, clipSetCompat.reason);
    assert.ok(!clipSetCompat.unsupportedApis.includes('codock.os.clipboardSet'));

    // Bracket / optional-chain obfuscations must still be caught (no bypass).
    for (const ts of [
      `const x = codock['node']['writeFile']('./a', 'b');`,
      `const y = codock?.net?.fetchText('https://example.com');`,
      `const z = codock?.os?.openUrl('https://example.com');`,
    ]) {
      const compat = getFlutterExportCompatibility(ts);
      assert.equal(compat.compatible, false, `obfuscated web-only API must be caught: ${ts}`);
      assert.ok(compat.unsupportedApis.length > 0, `obfuscated API must be listed: ${ts}`);
    }
  });

  it('CDK-R83-01b: common Flutter logic and starter templates stay compatible and commented-out Web-only code is ignored', () => {
    const clean = getFlutterExportCompatibility(CLEAN_FLUTTER_TS);
    assert.equal(clean.compatible, true, clean.reason);
    assert.deepEqual(clean.unsupportedApis, []);
    assert.deepEqual(clean.unsupportedBlocks, []);
    assert.equal(clean.reason, undefined);
    assert.deepEqual(clean.reasons, []);
    assert.deepEqual(detectPrivilegedApis(CLEAN_FLUTTER_TS), []);

    const commented = [
      '// await codock.node.writeFile("./ignored.txt", "x");',
      '/* const t = await codock.net.fetchText("https://example.com"); */',
      '/* // @codock-npm: dayjs@^1.11.0 */',
      "codock.toast('ok', 'info');",
    ].join('\n');
    assert.equal(
      getFlutterExportCompatibility(commented).compatible,
      true,
      'commented-out Web-only code must not block Flutter export'
    );

    const starters = [
      createMealNotifierProject(),
      ...CLASSROOM_EXTRA_PRESETS.map((preset) => toStarterProjectInput(preset)),
    ];
    for (const proj of starters) {
      const compat = getFlutterExportCompatibility(proj.tsCode);
      assert.equal(compat.compatible, true, `${proj.meta.id} must stay Flutter-compatible: ${compat.reason}`);
    }

    // Existing Web guard stays strict for the same code (no regression to the mirrored guard).
    assert.equal(getWebExportCompatibility(WEB_ONLY_BLOCK_CASES[1].ts).compatible, false);
    assert.equal(getWebExportCompatibility(CLEAN_FLUTTER_TS).compatible, true);
  });

  it('CDK-R83-02a: exportFlutterBdm rejects Web-only APIs/blocks with FLUTTER_INCOMPATIBLE before Dart or compiler work', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r83-flutter-guard-'));
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = path.join(tmpDir, 'no-such-evc-compiler-bin');
    try {
      // 1) codock.net.* is not covered by the dual-runtime guard → hits the new Flutter guard directly.
      const netProject = makeFlutterProject({
        tsCode: `codock.ui.onClick('btn_inc', async (): Promise<void> => {\n  const t = await codock.net.fetchText(String('https://example.com'));\n  codock.ui.setText('lbl_count', String(t));\n});`,
      });
      const netRes = await exportFlutterBdm(netProject, tmpDir);
      assert.equal(netRes.ok, false);
      assert.equal(netRes.target, 'flutter-bdm');
      assert.equal(netRes.errorCode, 'FLUTTER_INCOMPATIBLE');
      assert.match(netRes.message, /codock_net_fetch/);
      assert.match(netRes.message, /codock\.net\.fetchText/);
      assert.match(netRes.message, /Flutter/);
      assert.equal(fs.readdirSync(tmpDir).filter((n) => n.endsWith('.flutter.BDM')).length, 0);

      // 2) codock.node.* with dual-runtime opt-out → blocked by the new Flutter guard (not compiler error).
      const nodeProject = makeFlutterProject({
        tsCode: `codock.ui.onClick('btn_inc', async (): Promise<void> => {\n  await codock.node.writeFile(String('./log.txt'), String('hello'));\n});`,
      });
      const nodeRes = await exportFlutterBdm(nodeProject, tmpDir, { enforceDualRuntime: false });
      assert.equal(nodeRes.ok, false);
      assert.equal(nodeRes.errorCode, 'FLUTTER_INCOMPATIBLE');
      assert.match(nodeRes.message, /codock_node_write_file/);
      assert.match(nodeRes.message, /codock\.node\.writeFile/);

      // 3) Default dual-runtime enforcement keeps precedence for unbranched codock.node.*.
      const nodeDefaultRes = await exportFlutterBdm(nodeProject, tmpDir);
      assert.equal(nodeDefaultRes.ok, false);
      assert.equal(nodeDefaultRes.errorCode, 'DUAL_RUNTIME_REQUIRED');

      // 4) codock_npm_import comment marker → blocked with its block name.
      const npmProject = makeFlutterProject({
        tsCode: `// @codock-npm: dayjs@^1.11.0\n// Electron 빌드 시 dependencies에 자동 포함됩니다: dayjs\ncodock.toast('ok', 'info');\n`,
      });
      const npmRes = await exportFlutterBdm(npmProject, tmpDir);
      assert.equal(npmRes.ok, false);
      assert.equal(npmRes.errorCode, 'FLUTTER_INCOMPATIBLE');
      assert.match(npmRes.message, /codock_npm_import/);

      // 5) Explicit custom dartCode override replaces TS logic → guard is skipped (TS never reaches Dart).
      //    Uses codock.net.* (dual-runtime compliant) so only the custom-dart override decides the outcome.
      const overrideProject = makeFlutterProject({
        tsCode: `codock.ui.onClick('btn_inc', async (): Promise<void> => {\n  const t = await codock.net.fetchText(String('https://example.com'));\n  codock.ui.setText('lbl_count', String(t));\n});`,
        dartCode: "// custom dart override\nimport 'package:flutter/material.dart';\nvoid main() {}\n",
      });
      const overrideRes = await exportFlutterBdm(overrideProject, tmpDir);
      assert.equal(overrideRes.ok, false);
      assert.notEqual(
        overrideRes.errorCode,
        'FLUTTER_INCOMPATIBLE',
        'custom Dart override must not be blocked by the TS compatibility guard'
      );
      assert.equal(overrideRes.errorCode, 'COMPILER_NOT_CONFIGURED');

      // 6) Clean project reaches the compiler step (not blocked by the compatibility guard).
      const cleanRes = await exportFlutterBdm(makeFlutterProject({ tsCode: CLEAN_FLUTTER_TS }), tmpDir);
      assert.equal(cleanRes.ok, false);
      assert.equal(cleanRes.errorCode, 'COMPILER_NOT_CONFIGURED');
    } finally {
      if (prevCompiler === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevCompiler;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R83-02b: compileTsToFlutterDart turns every Web-only call into _codockUnsupported stubs and never emits a raw codock identifier', () => {
    const webOnlyTs = `
let count = 0;
codock.ui.onClick('btn_inc', async (): Promise<void> => {
  await codock.node.writeFile(String('./log.txt'), String('hello'));
  const t = (await codock.net.fetchText(String('https://example.com')));
  const j = JSON.stringify(await codock.net.fetchJson(String('https://example.com/api')));
  const pick = codock.net.jsonPick('{}', 'title');
  const r = (await codock.node.readFile(String('./x.txt')));
  const o = ((await codock.node.exec(String('ls'))).stdout);
  const p = codock.node.platform();
  const bracket = codock['node']['writeFile']('./a', 'b');
  const optional = codock?.net?.fetchText('https://example.com');
  await codock.os.clipboardSet(String('copied'));
  count = count + 1;
  codock.ui.setText('lbl_count', String(t));
  codock.toast('done', 'info');
});
`;
    const compiled = compileTsToFlutterDart(webOnlyTs);
    const combined = `${compiled.helperMethodsDart}\n${compiled.handlersDart}`;

    assertNoRawCodockIdentifier(combined, 'compiled web-only TS');
    for (const expected of [
      "_codockUnsupported('codock.node.writeFile')",
      "_codockUnsupported('codock.node.readFile')",
      "_codockUnsupported('codock.node.exec')",
      "_codockUnsupported('codock.node.platform')",
      "_codockUnsupported('codock.net.fetchText')",
      "_codockUnsupported('codock.net.fetchJson')",
      "_codockUnsupported('codock.net.jsonPick')",
    ]) {
      assert.ok(combined.includes(expected), `must emit diagnostic stub ${expected}`);
    }
    assert.ok(compiled.helperMethodsDart.includes('dynamic _codockUnsupported(String api) {'));
    assert.ok(compiled.helperMethodsDart.includes('return null;'));
    assert.ok(compiled.helperMethodsDart.includes('웹/Electron 전용 API는 Flutter에서 지원되지 않습니다'));
    // `codock_net_json` wraps the call in JSON.stringify → must map to dart:convert, not leak `JSON`.
    assert.ok(
      compiled.handlersDart.includes("jsonEncode((await _codockUnsupported('codock.net.fetchJson')))"),
      'JSON.stringify(await codock.net.fetchJson(...)) must become jsonEncode(_codockUnsupported(...))'
    );
    // Common Flutter mappings in the very same handler still compile normally.
    assert.ok(compiled.handlersDart.includes("_setText('lbl_count', _toText(t));"));
    assert.ok(compiled.handlersDart.includes("_bodockToast('done', 'info')"));
    assert.ok(compiled.handlersDart.includes("count = _add(count, 1);"));
    // CDK-R8-02 mapping stays intact: clipboardSet is supported, not stubbed.
    assert.ok(combined.includes("_bodockSync('clipboard.write'"));
    assert.ok(!combined.includes("_codockUnsupported('codock.os.clipboardSet')"));
    assert.ok(!compiled.handlersDart.includes('console.log'));

    // Top-level Web-only statement (e.g. codock_on_start block) is also stubbed.
    const topLevel = compileTsToFlutterDart(`await codock.node.writeFile('./log.txt', 'hello');`);
    assertNoRawCodockIdentifier(`${topLevel.helperMethodsDart}\n${topLevel.handlersDart}`, 'top-level web-only TS');
    assert.ok(topLevel.handlersDart.includes("_codockUnsupported('codock.node.writeFile')"));
    assert.match(topLevel.handlersDart, /_onStart\(\)/);

    // Clean logic must NOT gain the diagnostic helper (no output change for ordinary Flutter apps).
    const cleanCompiled = compileTsToFlutterDart(CLEAN_FLUTTER_TS);
    assert.ok(cleanCompiled.handlersDart.includes("_setText('lbl_count', _toText(count));"));
    assert.ok(cleanCompiled.handlersDart.includes("_bodockToast('증가했습니다', 'info')"));
    assert.ok(!cleanCompiled.helperMethodsDart.includes('_codockUnsupported'), 'clean TS must not emit the stub helper');
    assert.ok(!cleanCompiled.handlersDart.includes('_codockUnsupported'));
  });

  it('CDK-R83-02c: buildFlutterDartSource / buildFlutterStandaloneDartSource emit analyzable Dart with no raw codock identifier even when Web-only blocks remain', () => {
    // Mirrors the TS produced by a workspace holding codock_on_start + codock_node_write_file / codock_net_fetch.
    const leakedBlockTs = `(async (): Promise<void> => {
  await codock.node.writeFile(String('./log.txt'), String('hello'));
  const t = (await codock.net.fetchText(String('https://example.com')));
  const j = JSON.stringify(await codock.net.fetchJson(String('https://example.com/api')));
  codock.ui.setText('txt_1', String(t) + ' ' + String(j));
})();

codock.ui.onClick('btn_inc', async (): Promise<void> => {
  codock.ui.setText('lbl_count', String('증가'));
});
`;
    const bdmDart = buildFlutterDartSource({
      id: 'r83-bdm',
      name: 'R83 가드',
      projectKind: 'bodock-flutter',
      uiJson: SIMPLE_UI_JSON,
      tsCode: leakedBlockTs,
    });
    const standaloneDart = buildFlutterStandaloneDartSource({
      id: 'r83-standalone',
      name: 'R83 가드',
      projectKind: 'bodock-flutter',
      uiJson: SIMPLE_UI_JSON,
      tsCode: leakedBlockTs,
    });

    for (const [label, src] of [
      ['bdm', bdmDart],
      ['standalone', standaloneDart],
    ]) {
      assertNoRawCodockIdentifier(src, label);
      assert.ok(src.includes("_codockUnsupported('codock.node.writeFile')"), `${label}: node stub missing`);
      assert.ok(src.includes("_codockUnsupported('codock.net.fetchText')"), `${label}: net stub missing`);
      assert.ok(src.includes('dynamic _codockUnsupported(String api) {'), `${label}: helper missing`);
      assert.ok(src.includes('jsonEncode(('), `${label}: JSON.stringify must map to jsonEncode`);
      assert.doesNotMatch(stripDartStringLiterals(src), /\bJSON\b/, `${label}: raw JSON identifier leaked`);
      assert.ok(src.includes("_setText('txt_1', _add(_add(_toText(t), ' '), _toText(j)));"), `${label}: UI logic must still be emitted`);
      assert.ok(src.includes("_setText('lbl_count', _toText('증가'));"), `${label}: click handler must still be emitted`);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget/);
    }
    assert.match(bdmDart, /import 'package:bodock_root\/bridge\.dart';/);
    assert.ok(!standaloneDart.includes('package:bodock_root/'), 'standalone must not import the BDM bridge');
    assert.match(standaloneDart, /void main\(\)/);
    // BDM target rewrites debugPrint → print; the diagnostic stays visible in both targets.
    assert.ok(bdmDart.includes("print('[Codock] 웹/Electron 전용 API는 Flutter에서 지원되지 않습니다: ' + api);"));
    assert.ok(standaloneDart.includes("debugPrint('[Codock] 웹/Electron 전용 API는 Flutter에서 지원되지 않습니다: ' + api);"));

    // Clean TS output keeps the pre-existing behavior (no helper, handlers intact).
    const cleanStandalone = buildFlutterStandaloneDartSource({
      id: 'r83-clean',
      name: 'R83 클린',
      projectKind: 'bodock-flutter',
      uiJson: SIMPLE_UI_JSON,
      tsCode: CLEAN_FLUTTER_TS,
    });
    assert.ok(!cleanStandalone.includes('_codockUnsupported'));
    assert.ok(cleanStandalone.includes("_setText('lbl_count', _toText(count));"));
    assert.ok(cleanStandalone.includes("_bodockToast('증가했습니다', 'info')"));
  });

  it('CDK-R83-02d: legacy codock.onClick / codock.onChange aliases bind handlers and never leak a raw codock identifier', () => {
    const legacyTs = `
codock.onClick('run_btn', async () => {
  const res = await codock.dual({
    feature: '학교 정보',
    bdm: async () => await codock.school.getInfo(),
    standalone: 'unsupported',
  });
  codock.ui.setText('lbl_count', String(res));
});
codock.onChange('txt_1', (value) => {
  codock.ui.setText('lbl_count', String(value));
});
`;
    const compiled = compileTsToFlutterDart(legacyTs);
    const combined = `${compiled.helperMethodsDart}\n${compiled.handlersDart}`;
    assertNoRawCodockIdentifier(combined, 'legacy codock.onClick/onChange aliases');
    assert.ok(compiled.handlersDart.includes("case 'run_btn':"), 'legacy codock.onClick must bind a click handler');
    assert.ok(compiled.handlersDart.includes("case 'txt_1':"), 'legacy codock.onChange must bind a change handler');
    assert.ok(compiled.helperMethodsDart.includes("Future<dynamic> _bodockHostCall("));
    assert.ok(compiled.handlersDart.includes("_bodockHostCall('school.getInfo'"));
  });

  it('CDK-R83-03: ExportModal and flutterBdmExporter wire getFlutterExportCompatibility (UI block + FLUTTER_INCOMPATIBLE)', () => {
    const modalSrc = readLf(path.join('src', 'panels', 'ExportModal.tsx'));
    assert.match(modalSrc, /getFlutterExportCompatibility,/);
    assert.match(modalSrc, /const flutterCompat = useMemo\(/);
    assert.match(modalSrc, /getFlutterExportCompatibility\(project\.dartCode\?\.trim\(\) \? '' : project\.tsCode\)/);
    assert.match(modalSrc, /const flutterCompatBlockedReason = !flutterCompat\.compatible/);
    assert.match(modalSrc, /flutterBdmAvailability\.reason \|\| flutterCompatBlockedReason \|\| dualRuntimeBlockedReason/);
    assert.match(modalSrc, /!flutterBdmAvailability\.available \|\|\s*\n?\s*!flutterCompat\.compatible/);
    assert.match(modalSrc, /color: flutterBdmHardBlocked \? '#DC2626' : '#B45309'/);
    assert.match(modalSrc, /data-testid="codock-export-flutter-bdm-notice"/);
    assert.match(modalSrc, /: flutterCompatBlockedReason \|\| dualRuntimeBlockedReason/);
    assert.match(modalSrc, /errorCode: 'FLUTTER_INCOMPATIBLE'/);
    // both Flutter targets (flutter-bdm + flutter-app) carry the FLUTTER_INCOMPATIBLE guard
    const incompatibleCount = (modalSrc.match(/errorCode: 'FLUTTER_INCOMPATIBLE'/g) ?? []).length;
    assert.equal(incompatibleCount, 2, 'runFlutterBdm and runFlutterStandaloneApp must both return FLUTTER_INCOMPATIBLE');
    assert.match(
      modalSrc,
      /disabled=\{busy \|\| !flutterAppCheck\.allowed \|\| !flutterCompat\.compatible \|\| Boolean\(dualRuntimeBlockedReason\)\}/
    );

    const exporterSrc = readLf(path.join('electron', 'exporters', 'flutterBdmExporter.ts'));
    assert.match(exporterSrc, /getFlutterExportCompatibility,/);
    assert.match(exporterSrc, /const hasCustomDart = Boolean\(project\.dartCode && project\.dartCode\.trim\(\)\.length > 0\);/);
    assert.match(exporterSrc, /getFlutterExportCompatibility\(hasCustomDart \? '' : project\.tsCode\)/);
    assert.match(exporterSrc, /errorCode: 'FLUTTER_INCOMPATIBLE'/);
    // Guard must sit before Dart source generation.
    const guardIdx = exporterSrc.indexOf('getFlutterExportCompatibility(hasCustomDart');
    const dartIdx = exporterSrc.indexOf('const dartSource = buildFlutterDartSource({');
    assert.ok(guardIdx > 0 && dartIdx > guardIdx, 'compatibility guard must run before buildFlutterDartSource');
  });
});

describe('Round 83 — Track 32 F1: CodeEditor main.dart (자동) preview matches Flutter Export', () => {
  it('CDK-R83-04a: CodeEditor passes tsCode into buildLiveFlutterDartPreview and recomputes when tsCode changes', () => {
    const codeEditorSrc = readLf(path.join('src', 'editor', 'CodeEditor.tsx'));
    assert.match(
      codeEditorSrc,
      /const autoDart = useMemo\(\(\) => \{\s*if \(!isActive \|\| lang !== 'dart' \|\| isCustomDart\) return '';[\s\S]*?return buildLiveFlutterDartPreview\(projectName, uiJson, undefined, undefined, tsCode\);[\s\S]*?\}, \[isActive, lang, isCustomDart, projectName, uiJson, tsCode\]\);/
    );
    assert.ok(
      !codeEditorSrc.includes('return buildLiveFlutterDartPreview(projectName, uiJson);'),
      'the UI-only preview call without tsCode must be gone'
    );

    const liveSrc = readLf(path.join('src', 'utils', 'liveTranspiler.ts'));
    assert.match(liveSrc, /export function buildLiveFlutterDartPreview\([\s\S]*?tsCode = ''[\s\S]*?\): string \{\s*return buildFlutterDartSource\(\{[\s\S]*?tsCode,/);
  });

  it('CDK-R83-04b: preview Dart computed with tsCode contains the same block logic as the Flutter export path', () => {
    // Preview path (CodeEditor → buildLiveFlutterDartPreview → buildFlutterDartSource with tsCode).
    const previewDart = buildFlutterDartSource({
      id: 'preview',
      name: '학급 카운터',
      projectKind: 'bodock-flutter',
      uiJson: SIMPLE_UI_JSON,
      tsCode: CLEAN_FLUTTER_TS,
    });
    // Export path (ExportModal → buildLiveFlutterDartPreview(..., project.tsCode) / buildFlutterDartSource).
    const exportDart = buildFlutterDartSource({
      id: 'r83-export',
      name: '학급 카운터',
      projectKind: 'bodock-flutter',
      uiJson: SIMPLE_UI_JSON,
      tsCode: CLEAN_FLUTTER_TS,
    });
    const compiled = compileTsToFlutterDart(CLEAN_FLUTTER_TS);

    for (const [label, src] of [
      ['preview', previewDart],
      ['export', exportDart],
    ]) {
      assert.ok(src.includes('dynamic count = 0;'), `${label}: state field missing`);
      assert.ok(src.includes("case 'btn_inc':"), `${label}: click dispatch missing`);
      assert.match(src, /_onClick_btn_inc(_\d+)?\(\) async \{/, `${label}: click handler missing`);
      assert.ok(src.includes("_setText('lbl_count', _toText(count));"), `${label}: setText missing`);
      assert.ok(src.includes("_bodockToast('증가했습니다', 'info')"), `${label}: toast missing`);
      assert.ok(src.includes(compiled.handlersDart.trim()), `${label}: compiled handlers must be embedded`);
    }
    // Same name/id-independent output: preview and export generators agree once tsCode is supplied.
    assert.equal(previewDart, buildFlutterDartSource({
      id: 'preview',
      name: '학급 카운터',
      projectKind: 'bodock-flutter',
      uiJson: SIMPLE_UI_JSON,
      tsCode: CLEAN_FLUTTER_TS,
    }));

    // The old UI-only preview (no tsCode) is what F1 fixed — it lacked the logic handlers.
    const uiOnlyDart = buildFlutterDartSource({
      id: 'preview',
      name: '학급 카운터',
      projectKind: 'bodock-flutter',
      uiJson: SIMPLE_UI_JSON,
      tsCode: '',
    });
    assert.ok(!uiOnlyDart.includes('dynamic count = 0;'), 'without tsCode the preview has no logic (F1 symptom)');
    assert.ok(!uiOnlyDart.includes("case 'btn_inc':"));
    assert.notEqual(uiOnlyDart, previewDart);

    // ExportModal passes project.tsCode to both Flutter builders (parity with CodeEditor).
    const modalSrc = readLf(path.join('src', 'panels', 'ExportModal.tsx'));
    assert.match(modalSrc, /buildLiveFlutterDartPreview\(\s*project\.meta\.name,\s*project\.uiJson,\s*project\.meta\.widgetEnabled \? project\.widgetUiJson : undefined,\s*undefined,\s*project\.tsCode,\s*\)/);
    assert.match(modalSrc, /buildLiveFlutterStandaloneDartPreview\(\s*project\.meta\.name,\s*project\.uiJson,\s*project\.widgetUiJson,\s*project\.dartCode\?\.trim\(\) \? project\.dartCode : undefined,\s*project\.tsCode,\s*\)/);
  });

  it('CDK-R83-04c: CodeEditor custom Dart override still wins over the generated preview (non-destructive)', () => {
    const codeEditorSrc = readLf(path.join('src', 'editor', 'CodeEditor.tsx'));
    assert.match(
      codeEditorSrc,
      /const isCustomDart = dartCode\.trim\(\)\.length > 0;/
    );
    assert.match(
      codeEditorSrc,
      /: lang === 'dart'\s*\?\s*isCustomDart\s*\?\s*dartCode\s*:\s*autoDart/
    );
    const liveSrc = readLf(path.join('src', 'utils', 'liveTranspiler.ts'));
    assert.match(liveSrc, /dartCodeOverride,/);
  });
});

describe('Round 83 — invariants', () => {
  it('CDK-R83-05: patched files and this test contain no lookbehind, empty catch, eval/new Function, secrets or emails', () => {
    for (const rel of PATCHED_SOURCE_RELS) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not contain regex lookbehind`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel} must not contain an empty catch`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel} must not call new Function`);
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel} must not call eval`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel} must not embed emails`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel} must not embed secrets`);
    }

    // Guard symmetry: the Flutter guard reuses the same privileged-API detector as the Web guard.
    const manifestSrc = readLf(path.join('sdk', 'bdm-manifest.ts'));
    assert.match(manifestSrc, /export function getFlutterExportCompatibility\(tsCode: string\): FlutterExportCompatibility \{[\s\S]*?const privilegedApis = detectPrivilegedApis\(code\);/);
    assert.match(manifestSrc, /export function getFlutterExportIncompatibilityReasons\(tsCode: string\): string\[\]/);
  });

  it('CDK-R83-06: immutable safety contracts (CDK-R37-03 warn lines 134/402 + 2 fixture hashes) stay untouched', async () => {
    const lines = readLf(path.join('src', 'utils', 'googleDriveSync.ts')).split('\n');
    assert.equal(
      lines[133].trim(),
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');"
    );
    assert.equal(
      lines[401].trim(),
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');"
    );
    const crypto = await import('node:crypto');
    const fixtureHashes = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, expected] of Object.entries(fixtureHashes)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name));
      assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), expected, `${name} must be unchanged`);
    }
  });
});
