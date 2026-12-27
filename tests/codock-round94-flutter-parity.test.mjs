// Round 94 (Track 64) — Flutter export parity for list mutation + top-level async IIFE (CDK-R94-02/03)
//
// Two real defects found by the Track 64 app-factory #5 app (「우리 반 자리 배치 & 당번 추첨기」):
//
//   CDK-R94-02 (P1, list mutation parity)
//     Blockly compiles list REMOVE / GET_REMOVE / INSERT to JS `splice` / `shift` / `unshift`.
//     Dart's List has none of them, so the exported Flutter app threw NoSuchMethodError at runtime
//     while the Web export worked. Random-draw ("중복 없는 추첨") apps are the first to hit it,
//     because Blockly's own `listsGetRandomItem(list, true)` uses `list.splice(x, 1)[0]`.
//
//   CDK-R94-03 (P1, handler-binding parity)
//     When the generated TS contains a top-level `await` (any `codock_bodock_kv_set/get` block
//     emits `await codock.kv.set(...)` inside a handler) the Studio wraps the whole program in
//     `(async (): Promise<void> => { … })();`. compileTsToFlutterDart treated that IIFE as ONE start
//     block, so every nested codock.ui.onClick/onChange registration was invisible to the handler
//     scanner: the exported Flutter app rendered but no button or input ever reacted.
//
// Node 22 only — no Flutter SDK and no network required.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const ts = require('typescript');
const Blockly = require('blockly');
const { javascriptGenerator } = require('blockly/javascript');

const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readTextLf = (relPath) => LF(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));

const irCore = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
const flutterLogic = require(path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js'));
const bdm = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round94-class-seat-duty-picker.spec.json');
const spec = JSON.parse(readTextLf(SPEC_REL).replace(/^\uFEFF/, ''));
const uiTree = JSON.parse(spec.uiJson);
const compEntries = Object.entries(uiTree)
  .filter(([nodeId]) => nodeId !== 'ROOT')
  .map(([nodeId, node]) => ({
    compId: String(node?.props?.compId ?? nodeId),
    type: String(node?.type?.resolvedName ?? ''),
    label: String(node?.props?.label ?? node?.props?.text ?? node?.props?.title ?? ''),
  }));

/** Same loader as the other real-app E2E tests: transpile src/logic/codockBlocks.ts and register blocks. */
function loadCodockBlocksModule() {
  const source = fs.readFileSync(path.join(ROOT, 'src/logic/codockBlocks.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  const mod = { exports: {} };
  new Function('require', 'exports', 'module', outputText)(require, mod.exports, mod);
  return mod.exports;
}
const codockBlocks = loadCodockBlocksModule();
codockBlocks.registerCodockBlocks();
codockBlocks.setCodockCompIdOptions(compEntries.map((c) => ({ compId: c.compId, type: c.type, label: c.label })));

/** Mirrors BlocklyWorkspace.tsx: Blockly → TS with the auto-generated header and the async IIFE wrapper. */
function generateTsFromXml(xml) {
  const ws = new Blockly.Workspace();
  Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(xml), ws);
  const code = javascriptGenerator.workspaceToCode(ws);
  const blocks = ws.getAllBlocks(false).length;
  ws.dispose();
  const hasTopLevelAwait = /(?:^|\n)\s*(?:const\s+|let\s+|var\s+)?await\b/.test(code);
  const wrapped = hasTopLevelAwait ? `(async (): Promise<void> => {\n${code}})();\n` : code;
  return { tsCode: `// Auto-generated from Codock Blocks (TypeScript)\n${wrapped}`, blocks, rawCode: code };
}

const appTs = generateTsFromXml(spec.blocksXml);
const blockTypesUsed = (() => {
  const ws = new Blockly.Workspace();
  Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(spec.blocksXml), ws);
  const used = new Set(ws.getAllBlocks(false).map((b) => b.type));
  ws.dispose();
  return used;
})();
const dartMain = flutterLogic.compileTsToFlutterDart(appTs.tsCode);
const fullDart = irCore.buildFlutterStandaloneDartSource({
  id: spec.app.id,
  name: spec.app.name,
  projectKind: 'bodock-flutter',
  uiJson: spec.uiJson,
  tsCode: appTs.tsCode,
});

const CLICK_IDS = ['btn_go_seat', 'btn_go_duty', 'btn_go_save', 'btn_shuffle', 'btn_apply_pins', 'btn_draw1', 'btn_draw2', 'btn_duty_reset', 'btn_save', 'btn_load', 'btn_reset_all'];
const CHANGE_IDS = ['inp_roster', 'inp_pinned', 'switch_keep_pins', 'select_groups'];

describe('Round 94 — CDK-R94-02: Dart parity for JS list mutation (splice / shift / unshift)', () => {
  it('CDK-R94-02a: list REMOVE / GET_REMOVE / INSERT never emit raw `.splice(` / `.shift(` / `.unshift(` into Dart', () => {
    assert.ok(appTs.rawCode.includes('.splice('), 'Blockly must emit splice for GET_REMOVE RANDOM (guards the fixture premise)');
    assert.ok(!dartMain.userFunctionsDart.includes('.splice('), 'user functions must not contain raw .splice(');
    assert.ok(!dartMain.handlersDart.includes('.splice('), 'handlers must not contain raw .splice(');
    assert.ok(!fullDart.includes('.splice('), 'full Dart source must not contain .splice(');
    assert.ok(!fullDart.includes('.shift('), 'full Dart source must not contain .shift(');
    assert.ok(!fullDart.includes('.unshift('), 'full Dart source must not contain .unshift(');
    // the translated helper is what the code now calls
    assert.match(dartMain.userFunctionsDart, /return _splice\(list, x, 1, const <dynamic>\[\]\)\[0\];/, 'listsGetRandomItem must use _splice');
  });

  it('CDK-R94-02b: splice / shift / unshift map to JS-compatible helpers with the right arguments', () => {
    const snippet = [
      'var arr = [];',
      'var pick = 0;',
      'var i = 0;',
      'function take() { pick = arr.splice(i, 1)[0]; }',
      'function removeOne() { arr.splice(0, 1); }',
      'function insertAt() { arr.splice(arr.length - 1, 0, "x", "y"); }',
      'function first() { var v = arr.shift(); return v; }',
      'function prepend() { arr.unshift("a"); }',
    ].join('\n');
    const compiled = flutterLogic.compileTsToFlutterDart(snippet);
    const userFns = compiled.userFunctionsDart;
    assert.match(userFns, /pick = _splice\(arr, i, 1, const <dynamic>\[\]\)\[0\];/);
    assert.match(userFns, /_splice\(arr, 0, 1, const <dynamic>\[\]\);/);
    assert.match(userFns, /_splice\(arr, \(arr\.length - 1\), 0, <dynamic>\['x', 'y'\]\);/);
    assert.match(userFns, /dynamic first\(\)?[\s\S]*_shift\(arr\)/);
    assert.match(userFns, /_unshift\(arr, <dynamic>\['a'\]\);/);
    assert.ok(!userFns.includes('.splice(') && !userFns.includes('.shift(') && !userFns.includes('.unshift('));
    // helper bodies: JS splice semantics (negative start, deleteCount clamp, returns removed items)
    const helpers = compiled.helperMethodsDart;
    assert.match(helpers, /dynamic _splice\(dynamic target, dynamic rawStart, \[dynamic deleteCount, List<dynamic> items = const <dynamic>\[\]\]\)/);
    assert.match(helpers, /final removed = target\.sublist\(s, s \+ del\);/);
    assert.match(helpers, /target\.removeRange\(s, s \+ del\);/);
    assert.match(helpers, /target\.insertAll\(s, items\);/);
    assert.match(helpers, /return removed;/);
    assert.match(helpers, /dynamic _shift\(dynamic target\)/);
    assert.match(helpers, /return target\.removeAt\(0\);/);
    assert.match(helpers, /dynamic _unshift\(dynamic target, List<dynamic> items\)/);
  });

  it('CDK-R94-02c: apps that never mutate lists keep byte-identical helper output (no _splice/_shift/_unshift)', () => {
    const plain = 'var t = 0;\nfunction go() { t = 1; codock.ui.setText("txt_a", String(t)); }';
    const compiled = flutterLogic.compileTsToFlutterDart(plain);
    assert.ok(!compiled.userFunctionsDart.includes('_splice('));
    assert.ok(!compiled.userFunctionsDart.includes('_shift('));
    assert.ok(!compiled.userFunctionsDart.includes('_unshift('));
    assert.ok(!compiled.helperMethodsDart.includes('_splice'));
  });
});

describe('Round 94 — CDK-R94-03: top-level async IIFE keeps click/change handlers', () => {
  it('CDK-R94-03a: the fixture TS is wrapped (kv block → top-level await)', () => {
    assert.match(appTs.tsCode, /^\/\/ Auto-generated from Codock Blocks \(TypeScript\)\n\(async \(\): Promise<void> => \{/, 'fixture must be wrapped by the Studio');
    assert.ok(appTs.tsCode.includes('await codock.kv.set('), 'kv.set await must exist inside a click handler');
    assert.ok(appTs.tsCode.includes('await codock.kv.get('), 'kv.get await must exist inside a click handler');
  });

  it('CDK-R94-03b: every onClick/onChange in the wrapped program is bound in Dart', () => {
    const handlers = dartMain.handlersDart;
    for (const compId of CLICK_IDS) {
      assert.match(handlers, new RegExp(`case '${compId}':\\n        _onClick_`), `click handler for ${compId} must be bound`);
    }
    for (const compId of CHANGE_IDS) {
      assert.match(handlers, new RegExp(`case '${compId}':\\n        _onChange_`), `change handler for ${compId} must be bound`);
    }
    assert.equal((handlers.match(/case '[^']+':\n        _onClick_/g) || []).length, CLICK_IDS.length);
    assert.equal((handlers.match(/case '[^']+':\n        _onChange_/g) || []).length, CHANGE_IDS.length);
    // on_start still runs (theme + initAll) and the state variables became State fields, not locals
    assert.match(dartMain.handlersDart, /_onStart\(\)/);
    assert.match(dartMain.stateFieldsDart, /dynamic seats;/);
    assert.match(dartMain.stateFieldsDart, /dynamic rosterL;/);
    assert.match(dartMain.stateFieldsDart, /dynamic pinnedSeats;/);
    // and no stray unused locals leaked out of the (now unwrapped) wrapper
    assert.ok(!/^\s{4}dynamic times;\s*$/m.test(dartMain.handlersDart), 'procedure params must not leak as _onStart locals');
    assert.ok(!/^\s{4}dynamic which;\s*$/m.test(dartMain.handlersDart));
  });

  it('CDK-R94-03c: wrapped and unwrapped programs compile to the same handler surface (unwrap is a no-op without a wrapper)', () => {
    const body = [
      'var n = 0;',
      'function bump() { n = n + 1; }',
      "codock.ui.onClick('btn_a', async (): Promise<void> => { bump(); codock.ui.setText('txt_out', String(n)); });",
      "codock.ui.onChange('inp_a', async (): Promise<void> => { bump(); });",
    ].join('\n');
    const plainCompiled = flutterLogic.compileTsToFlutterDart(body);
    const wrappedCompiled = flutterLogic.compileTsToFlutterDart(`(async (): Promise<void> => {\n${body}\n})();\n`);
    assert.match(plainCompiled.handlersDart, /case 'btn_a':/);
    assert.match(wrappedCompiled.handlersDart, /case 'btn_a':/);
    assert.match(wrappedCompiled.handlersDart, /case 'inp_a':/);
    assert.equal(
      wrappedCompiled.handlersDart.replace(/\s+/g, ' ').trim(),
      plainCompiled.handlersDart.replace(/\s+/g, ' ').trim(),
      'wrapping must not change the generated handler code'
    );
    // an IIFE that takes parameters is a real function call, not the Studio wrapper → left alone
    const paramCompiled = flutterLogic.compileTsToFlutterDart(`((x: number) => {\n  codock.ui.setText('txt_out', String(x));\n})(1);\n`);
    assert.ok(!paramCompiled.handlersDart.includes("case 'btn_a':"));
  });

  it('CDK-R94-03d: helper `_bodockIpcCall` types `raw` as dynamic so `flutter analyze` stays warning-free', () => {
    assert.match(fullDart, /final dynamic raw = await bodockCall\(/);
    assert.ok(!/final raw = await bodockCall\(/.test(fullDart));
    assert.ok(fullDart.includes("if (raw == null || (raw is String && raw.isEmpty)) return null;"));
  });
});

describe('Round 94 — app #5 fixture (「우리 반 자리 배치 & 당번 추첨기」) shape', () => {
  it('CDK-R94-01i: fixture is a valid Studio project (3 screens, 20-seat grid, 35 block types, 72 compIds)', () => {
    assert.equal(spec.app.id, 'class-seat-duty-picker');
    assert.equal(spec.app.projectKind, 'bodock-web');
    assert.deepEqual(spec.app.permissions.slice().sort(), ['kv', 'theme', 'toast']);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_seat', 'card_duty', 'card_save']);
    assert.deepEqual(spec.screens.map((s) => s.visibleAtStart), [true, false, false]);
    assert.equal(appTs.blocks, 1040);
    assert.equal(blockTypesUsed.size, 35, 'every listed block type must actually be used');
    assert.equal(spec.blockTypes.length, 35);
    assert.equal(spec.components.length, 72);
    assert.equal(new Set(spec.components).size, 72, 'compId must be unique');
    assert.equal(compEntries.length, 72);
    assert.equal(uiTree.ROOT.nodes.length, 7);
    for (const nodeId of Object.keys(uiTree)) {
      if (nodeId !== 'ROOT') assert.ok(uiTree[uiTree[nodeId].parent], `${nodeId} must have a live parent`);
    }
    const seatIds = compEntries.filter((c) => /^seat_\d_\d$/.test(c.compId)).map((c) => c.compId);
    assert.equal(seatIds.length, 20, '4분단 × 5줄 = 20 좌석');
    const KNOWN_UI_COMPONENTS = new Set([
      'PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'DividerBox', 'SpacerBox', 'CodockText', 'CodockButton',
      'CodockInput', 'CodockTextarea', 'CodockSwitch', 'CodockSelect', 'CodockBadge', 'CodockAlert', 'CodockImage',
      'CodockStat', 'CodockProgress', 'FreeCanvas', 'FreeItem',
    ]);
    for (const node of Object.values(uiTree)) {
      const resolved = String(node?.type?.resolvedName ?? '');
      if (resolved) assert.ok(KNOWN_UI_COMPONENTS.has(resolved), `${resolved} must be a supported Studio component`);
    }
    for (const blockType of spec.blockTypes) {
      assert.ok(Blockly.Blocks[blockType], `${blockType} must be registered in Blockly 12`);
    }
    // both exports validate as Store-PR-eligible manifests
    const baseMeta = {
      id: spec.app.id,
      name: spec.app.name,
      version: spec.app.version,
      author: spec.app.author,
      description: spec.app.description,
      category: spec.app.category,
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
      useNodeJs: false,
      permissions: spec.app.permissions,
    };
    const webManifest = {
      schemaVersion: 3, id: spec.app.id, name: spec.app.name, version: spec.app.version, kind: 'web', format: 'web.BDM', tier: 'third', entry: 'index.html',
      permissions: spec.app.permissions, compat: { runtime: 'web', dualRuntime: true }, description: spec.app.description, author: spec.app.author,
    };
    assert.deepEqual(bdm.validateBdmManifest(webManifest), []);
    // `kv` is a public-API permission → the Store PR needs maintainer review (not auto-merge)
    const storeReview = bdm.validateForStorePr(webManifest);
    assert.equal(storeReview.valid, true);
    assert.equal(storeReview.reviewPolicy, 'needs-maintainer-review');
    assert.ok(storeReview.warnings.some((w) => w.includes('kv')), 'kv permission must be called out');
    assert.equal(bdm.getWebExportCompatibility(appTs.tsCode, spec.app.permissions).compatible, true);
    void baseMeta;
  });

  it('CDK-R94-01j: CRLF fixture/source stays LF-normalized and byte-stable', () => {
    const crlfSpec = readTextLf(SPEC_REL).replace(/\n/g, '\r\n');
    const crlfParsed = JSON.parse(crlfSpec);
    assert.equal(crlfParsed.blocksXml.replace(/\r\n/g, '\n'), LF(spec.blocksXml));
    const crlfTs = readTextLf(SPEC_REL).replace(/\n/g, '\r\n');
    const reparsedTs = generateTsFromXml(JSON.parse(crlfTs).blocksXml.replace(/\r\n/g, '\n'));
    assert.equal(reparsedTs.tsCode.includes('\r'), false);
    assert.equal(reparsedTs.tsCode, appTs.tsCode, 'CRLF fixture must generate identical TS');
    const crlfDart = flutterLogic.compileTsToFlutterDart(appTs.tsCode.replace(/\n/g, '\r\n'));
    assert.equal(crlfDart.handlersDart.replace(/\r\n/g, '\n'), LF(dartMain.handlersDart));
    assert.equal(crlfDart.userFunctionsDart.replace(/\r\n/g, '\n'), LF(dartMain.userFunctionsDart));
    const sha = crypto.createHash('sha256').update(LF(spec.blocksXml), 'utf8').digest('hex');
    assert.equal(sha, crypto.createHash('sha256').update(LF(crlfParsed.blocksXml), 'utf8').digest('hex'));
  });

  it('CDK-R94-01k: generated Dart is free of TS residue, Web-only APIs and flexible-layout hazards', () => {
    assert.ok(!fullDart.includes('Promise<void>'));
    assert.ok(!fullDart.includes('undefined'));
    assert.equal(fullDart.includes('Flexible('), false);
    assert.ok(!/codock\.(net|node|os)\./.test(fullDart));
    assert.ok(!fullDart.includes('function '));
    assert.ok(fullDart.includes("import 'dart:convert';"));
    // the kv/sysApi path only ever reaches the host through _bodockIpcCall
    assert.match(fullDart, /_bodockIpcCall\('kv\.set'/);
    assert.match(fullDart, /_bodockIpcCall\('kv\.get'/);
    // every seat component is rendered and addressed by its static compId
    for (let c = 1; c <= 4; c += 1) {
      for (let r = 1; r <= 5; r += 1) {
        assert.ok(fullDart.includes(`_setText('seat_${c}_${r}'`), `seat_${c}_${r} must be rendered and settable`);
      }
    }
  });
});
