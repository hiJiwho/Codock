// Round 103 — Track 96 「Codock 툴박스 미노출 등록 블록 7종 개방 (U1 해소)」 회귀 테스트
//
// R90 / R88b / R102 실측에서 보고된 U1 공백: 아래 7개 블록은 이미 Blockly 등록 + Web TS / Flutter Dart
// 코드젠이 모두 동작했지만 Codock 에디터 툴박스 팔레트에 없어서 사용자가 드래그할 수 없었습니다.
//   lists_sort · lists_setIndex · math_modulo · text_indexOf · text_getSubstring · text_trim · math_round
//
// 이 라운드의 최소 패치(src/logic/codockBlocks.ts):
//   - 7개 블록을 최적 카테고리에 노출 — '논리 · 수학': math_modulo, math_round
//                                              '텍스트 · 리스트': lists_sort, lists_setIndex, text_indexOf, text_getSubstring, text_trim
//   - 정적 flyout shadow 기본값(CODOCK_TOOLBOX_SHADOW_BLOCKXML) — 드래그 직후 양 런타임에서 안전하게 동작:
//       math_modulo    DIVIDEND 10, DIVISOR 3  (맨블록 0 % 0 = NaN / Dart division-by-zero 회피)
//       lists_sort     LIST = 3항목 [0, 0, 0]
//       lists_setIndex LIST = 3항목 [0, 0, 0], AT 1, TO ''  (빈 리스트 [][0] Dart RangeError 회피)
//       math_round NUM 0 · text_indexOf VALUE/FIND '' · text_getSubstring STRING ''/AT1 1/AT2 1 · text_trim TEXT ''
//
// 모든 검증은 Node 22 + Real Blockly 12 + TypeScript transpile + vm 에서 실행됩니다(Flutter SDK/네트워크 불필요).
// CRLF 안전: 소스·픽스처는 LF 로 정규화해 읽고, CRLF 로 변환한 소스와 툴박스 JSON 이 byte-identical 함을 고정합니다.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const ts = require('typescript');
const Blockly = require('blockly');
const { javascriptGenerator } = require('blockly/javascript');

const flutterLogic = require(path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js'));
const studio = require(path.join(ROOT, 'dist-electron/sdk/studio-mode.js'));

const SRC_REL = path.join('src', 'logic', 'codockBlocks.ts');
const R102_SPEC_REL = path.join('tests', 'fixtures', 'codock-round102-class-sticker-ranking.spec.json');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readTextLf = (relPath) => LF(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
const codockBlocksSrc = readTextLf(SRC_REL);

function loadCodockBlocksModule(sourceText) {
  const { outputText } = ts.transpileModule(sourceText, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  const mod = { exports: {} };
  new Function('require', 'exports', 'module', outputText)(require, mod.exports, mod);
  return mod.exports;
}

const codockBlocks = loadCodockBlocksModule(codockBlocksSrc);
codockBlocks.registerCodockBlocks();

const SEVEN = ['lists_sort', 'lists_setIndex', 'math_modulo', 'text_indexOf', 'text_getSubstring', 'text_trim', 'math_round'];
const CATEGORY_OF = {
  lists_sort: '텍스트 · 리스트',
  lists_setIndex: '텍스트 · 리스트',
  text_indexOf: '텍스트 · 리스트',
  text_getSubstring: '텍스트 · 리스트',
  text_trim: '텍스트 · 리스트',
  math_modulo: '논리 · 수학',
  math_round: '논리 · 수학',
};
const KINDS = ['electron-app', 'bodock-web', 'bodock-flutter'];
const MODES = [undefined, 'web', 'flutter'];

function flatItems(tb) {
  return tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents : []));
}
function flatTypes(tb) {
  return flatItems(tb).map((it) => it.type).filter(Boolean);
}
function findItem(tb, type) {
  return flatItems(tb).find((it) => it.type === type);
}
function findCategory(tb, type) {
  const cat = tb.contents.find((c) => Array.isArray(c.contents) && c.contents.some((it) => it.type === type));
  return cat ? cat.name : null;
}
function toolboxFor(kind, mode) {
  return codockBlocks.getCodockToolbox(kind, [], mode);
}

/** Real Blockly flyout inflater path (Blockly's FlyoutInflater.createBlock → domToBlockInternal). */
function blockFromToolboxXml(type, kind = 'electron-app', mode = 'web') {
  const item = findItem(toolboxFor(kind, mode), type);
  assert.ok(item, `${type} missing from ${kind}/${mode} toolbox`);
  assert.equal(typeof item.blockxml, 'string', `${type} must carry a flyout blockxml (shadow defaults)`);
  const ws = new Blockly.Workspace();
  const block = Blockly.Xml.domToBlock(Blockly.utils.xml.textToDom(item.blockxml), ws);
  return { ws, block, item };
}

/** Wraps the dragged flyout block into an onStart handler so workspaceToCode emits runnable code. */
function codegenXmlFor(type) {
  const bx = findItem(toolboxFor('electron-app', 'web'), type).blockxml;
  if (type === 'lists_setIndex') {
    // The statement block chains to a variables_set via <next> so execution is observable in the vm.
    const bxNext = bx.replace(
      '</block>',
      '<next><block type="variables_set"><field name="VAR" id="v_res">res</field>' +
        '<value name="VALUE"><block type="text"><field name="TEXT">ok</field></block></value></block></next></block>',
    );
    return (
      '<xml xmlns="https://developers.google.com/blockly/xml">' +
      '<variables><variable id="v_res">res</variable></variables>' +
      '<block type="codock_on_start"><statement name="DO">' +
      bxNext +
      '</statement></block></xml>'
    );
  }
  return (
    '<xml xmlns="https://developers.google.com/blockly/xml">' +
    '<variables><variable id="v_res">res</variable></variables>' +
    '<block type="codock_on_start"><statement name="DO">' +
    '<block type="variables_set"><field name="VAR" id="v_res">res</field>' +
    `<value name="VALUE">${bx}</value></block>` +
    '</statement></block></xml>'
  );
}

function tsFromToolboxBlock(type) {
  const ws = new Blockly.Workspace();
  try {
    Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(codegenXmlFor(type)), ws);
    return javascriptGenerator.workspaceToCode(ws);
  } finally {
    ws.dispose();
  }
}

function tsFromBareBlock(type) {
  const ws = new Blockly.Workspace();
  try {
    const xml =
      type === 'lists_setIndex'
        ? `<xml xmlns="https://developers.google.com/blockly/xml"><block type="codock_on_start"><statement name="DO"><block type="${type}"></block></statement></block></xml>`
        : `<xml xmlns="https://developers.google.com/blockly/xml"><variables><variable id="v_res">res</variable></variables><block type="codock_on_start"><statement name="DO"><block type="variables_set"><field name="VAR" id="v_res">res</field><value name="VALUE"><block type="${type}"></block></value></block></statement></block></xml>`;
    Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(xml), ws);
    return javascriptGenerator.workspaceToCode(ws);
  } finally {
    ws.dispose();
  }
}

/** Compact Dart bracket balance scanner (skips strings and // comments). */
function assertDartBalanced(source, label) {
  const stack = [];
  const pairs = { '}': '{', ')': '(', ']': '[' };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\') i += 1;
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === '{' || ch === '(' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ')' || ch === ']') {
      assert.equal(stack.pop(), pairs[ch], `${label}: unbalanced ${ch} at ${i}`);
    }
    i += 1;
  }
  assert.deepEqual(stack, [], `${label}: unclosed delimiters`);
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) CDK-R103-01 — 툴박스 노출 (U1 해소)
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 103 — CDK-R103-01: the Codock toolbox exposes the 7 previously missing built-in blocks (U1 resolved)', () => {
  it('CDK-R103-01a: all 7 blocks appear exactly once, in their optimal category, for every project kind and studio mode', () => {
    for (const kind of KINDS) {
      for (const mode of MODES) {
        const tb = toolboxFor(kind, mode);
        const types = flatTypes(tb);
        for (const type of SEVEN) {
          assert.equal(types.filter((t) => t === type).length, 1, `${kind}/${mode}: ${type} must appear exactly once`);
          assert.equal(findCategory(tb, type), CATEGORY_OF[type], `${kind}/${mode}: ${type} category`);
        }
      }
    }
    assert.equal(CATEGORY_OF.math_modulo, '논리 · 수학');
    assert.equal(CATEGORY_OF.math_round, '논리 · 수학');
    for (const t of ['lists_sort', 'lists_setIndex', 'text_indexOf', 'text_getSubstring', 'text_trim']) {
      assert.equal(CATEGORY_OF[t], '텍스트 · 리스트');
    }
  });

  it('CDK-R103-01b: toolbox stays deterministic, immutable across calls, and legacy (2-arg) output equals web mode byte-for-byte', () => {
    const first = JSON.stringify(toolboxFor('electron-app', 'web'));
    const second = JSON.stringify(toolboxFor('electron-app', 'web'));
    assert.equal(second, first, 'two consecutive web toolboxes must be byte-identical');
    assert.equal(JSON.stringify(codockBlocks.getCodockToolbox('electron-app', [])), first, 'legacy 2-arg call must equal web mode');

    // Mutating a returned toolbox must not leak into the next call.
    const mutable = toolboxFor('electron-app', 'web');
    const listCat = mutable.contents.find((c) => c.name === '텍스트 · 리스트');
    listCat.contents.push({ kind: 'block', type: 'injected_block' });
    const fresh = toolboxFor('electron-app', 'web');
    assert.equal(flatTypes(fresh).includes('injected_block'), false);
    assert.equal(JSON.stringify(fresh), first);
  });

  it('CDK-R103-01c: category layout is preserved (10 electron / 9 bodock categories) and the block count increased by exactly 7', () => {
    const electronWeb = toolboxFor('electron-app', 'web');
    assert.deepEqual(
      electronWeb.contents.map((c) => c.name),
      ['UI 이벤트', 'UI 조작', '앱 기본 · 저장소 · OS', '네트워크 · JSON', 'Node.js · NPM (Electron)', '제어 · 반복 · 예외', '논리 · 수학', '텍스트 · 리스트', '변수', '함수'],
    );
    assert.equal(flatItems(electronWeb).length, 61, 'electron-app web: 53 baseline + 7 R103 + 1 W3 navigate_screen');
    assert.equal(flatItems(toolboxFor('electron-app', 'flutter')).length, 53, 'electron-app flutter: 45 baseline + 7 R103 + 1 W3 navigate_screen');

    for (const kind of ['bodock-web', 'bodock-flutter']) {
      const tb = toolboxFor(kind, 'web');
      assert.deepEqual(
        tb.contents.map((c) => c.name),
        ['UI 이벤트', 'UI 조작', '앱 기본 · 저장소 · OS', 'Bo-dock SDK v2.0', '제어 · 반복 · 예외', '논리 · 수학', '텍스트 · 리스트', '변수', '함수'],
      );
      assert.equal(flatItems(tb).length, 65, `${kind} web: 57 baseline + 7 R103 + 1 W3 navigate_screen`);
      assert.equal(flatItems(toolboxFor(kind, 'flutter')).length, 65, `${kind} flutter: 57 baseline + 7 R103 + 1 W3 navigate_screen`);
    }

    // Every pre-existing block keeps its slot (only 7 additions, no removals).
    const types = flatTypes(electronWeb);
    for (const t of [
      'codock_on_start', 'codock_toast', 'codock_set_text', 'controls_if', 'controls_for', 'logic_compare',
      'math_number', 'math_arithmetic', 'math_random_int', 'text', 'text_join', 'text_length', 'text_changeCase',
      'lists_create_with', 'lists_length', 'lists_getIndex', 'codock_net_fetch', 'codock_node_read_file',
    ]) {
      assert.ok(types.includes(t), `pre-existing block ${t} must remain in the electron-app toolbox`);
    }
  });

  it('CDK-R103-01d: installed SDK extension categories still append after built-ins and keep the 7 blocks exposed', () => {
    const ext = [{ manifest: { id: 'ext-demo', name: '데모 확장', color: '#123456', blocks: [{ type: 'ext_demo_block' }] } }];
    const tb = codockBlocks.getCodockToolbox('bodock-web', ext, 'web');
    assert.equal(tb.contents[tb.contents.length - 1].name, '데모 확장');
    assert.deepEqual(tb.contents[tb.contents.length - 1].contents, [{ kind: 'block', type: 'ext_demo_block' }]);
    const types = flatTypes(tb);
    for (const t of SEVEN) assert.ok(types.includes(t), `${t} missing with SDK extension installed`);
    assert.ok(types.includes('ext_demo_block'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2) CDK-R103-02 — flyout shadow 기본값: 드래그 직후 양 런타임에서 동작
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 103 — CDK-R103-02: flyout shadow defaults make every dragged block runnable in Web TS and Flutter Dart', () => {
  it('CDK-R103-02a: every flyout item carries well-formed blockxml whose real Blockly 12 block has the expected fields and shadow inputs', () => {
    const expectFields = {
      lists_sort: { TYPE: 'NUMERIC', DIRECTION: '1' },
      lists_setIndex: { MODE: 'SET', WHERE: 'FROM_START' },
      math_modulo: {},
      math_round: { OP: 'ROUND' },
      text_indexOf: { END: 'FIRST' },
      text_getSubstring: { WHERE1: 'FROM_START', WHERE2: 'FROM_START' },
      text_trim: { MODE: 'BOTH' },
    };
    const expectShadows = {
      lists_sort: { LIST: 'lists_create_with' },
      lists_setIndex: { LIST: 'lists_create_with', AT: 'math_number', TO: 'text' },
      math_modulo: { DIVIDEND: 'math_number', DIVISOR: 'math_number' },
      math_round: { NUM: 'math_number' },
      text_indexOf: { VALUE: 'text', FIND: 'text' },
      text_getSubstring: { STRING: 'text', AT1: 'math_number', AT2: 'math_number' },
      text_trim: { TEXT: 'text' },
    };

    for (const type of SEVEN) {
      const { ws, block, item } = blockFromToolboxXml(type);
      try {
        assert.equal(block.type, type, `${type}: root blockxml type`);
        assert.equal(block.isShadow(), false, `${type}: flyout root must not be a shadow`);
        assert.ok(Blockly.utils.xml.textToDom(item.blockxml).tagName.toLowerCase() === 'block');
        for (const [field, value] of Object.entries(expectFields[type])) {
          assert.equal(String(block.getFieldValue(field)), value, `${type}.${field}`);
        }
        for (const [inputName, shadowType] of Object.entries(expectShadows[type])) {
          const target = block.getInputTargetBlock(inputName);
          assert.ok(target, `${type}: input ${inputName} must have a shadow default`);
          assert.equal(target.type, shadowType, `${type}.${inputName} shadow type`);
          assert.equal(target.isShadow(), true, `${type}.${inputName} must be a shadow block`);
        }
      } finally {
        ws.dispose();
      }
    }

    // Concrete default values (the ones that keep both runtimes safe).
    {
      const { ws, block } = blockFromToolboxXml('math_modulo');
      try {
        assert.equal(block.getInputTargetBlock('DIVIDEND').getFieldValue('NUM'), 10);
        assert.equal(block.getInputTargetBlock('DIVISOR').getFieldValue('NUM'), 3);
      } finally { ws.dispose(); }
    }
    {
      const { ws, block } = blockFromToolboxXml('math_round');
      try {
        assert.equal(block.getInputTargetBlock('NUM').getFieldValue('NUM'), 0);
      } finally { ws.dispose(); }
    }
    {
      const { ws, block } = blockFromToolboxXml('text_indexOf');
      try {
        assert.equal(block.getInputTargetBlock('VALUE').getFieldValue('TEXT'), '');
        assert.equal(block.getInputTargetBlock('FIND').getFieldValue('TEXT'), '');
      } finally { ws.dispose(); }
    }
    {
      const { ws, block } = blockFromToolboxXml('text_getSubstring');
      try {
        assert.equal(block.getInputTargetBlock('STRING').getFieldValue('TEXT'), '');
        assert.equal(block.getInputTargetBlock('AT1').getFieldValue('NUM'), 1);
        assert.equal(block.getInputTargetBlock('AT2').getFieldValue('NUM'), 1);
      } finally { ws.dispose(); }
    }
    {
      const { ws, block } = blockFromToolboxXml('text_trim');
      try {
        assert.equal(block.getInputTargetBlock('TEXT').getFieldValue('TEXT'), '');
      } finally { ws.dispose(); }
    }
    for (const type of ['lists_sort', 'lists_setIndex']) {
      const { ws, block } = blockFromToolboxXml(type);
      try {
        const listShadow = block.getInputTargetBlock('LIST');
        assert.equal(listShadow.type, 'lists_create_with');
        for (const item of ['ADD0', 'ADD1', 'ADD2']) {
          const numShadow = listShadow.getInputTargetBlock(item);
          assert.ok(numShadow, `${type}: lists_create_with shadow item ${item}`);
          assert.equal(numShadow.type, 'math_number');
          assert.equal(numShadow.getFieldValue('NUM'), 0);
        }
        assert.equal(listShadow.getInputTargetBlock('ADD3'), null, `${type}: list shadow has exactly 3 items`);
        if (type === 'lists_setIndex') {
          assert.equal(block.getInputTargetBlock('AT').getFieldValue('NUM'), 1);
          assert.equal(block.getInputTargetBlock('TO').getFieldValue('TEXT'), '');
        }
      } finally { ws.dispose(); }
    }
  });

  it('CDK-R103-02b: Web TS generated from the dragged flyout defaults is exact and executes safely in Node vm (all 7)', async () => {
    const expectedTs = {
      lists_sort: 'res = [0, 0, 0].slice().sort(listsGetSortCompare("NUMERIC", 1));',
      lists_setIndex: "[0, 0, 0][0] = '';",
      math_modulo: 'res = 10 % 3;',
      math_round: 'res = Math.round(0);',
      text_indexOf: "res = ''.indexOf('') + 1;",
      text_getSubstring: "res = ''.slice(0, 1);",
      text_trim: "res = ''.trim();",
    };
    const expectedValues = {
      lists_sort: [0, 0, 0],
      lists_setIndex: 'ok',
      math_modulo: 1,
      math_round: 0,
      text_indexOf: 1,
      text_getSubstring: '',
      text_trim: '',
    };

    assert.ok(tsFromToolboxBlock('lists_sort').includes('function listsGetSortCompare(type, direction) {'), 'lists_sort helper');
    for (const type of SEVEN) {
      const raw = tsFromToolboxBlock(type);
      assert.ok(raw.includes(expectedTs[type]), `${type}: TS body\n${raw}`);
      if (type === 'lists_setIndex') assert.ok(raw.includes("res = 'ok';"));

      const js = ts.transpileModule(raw, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      }).outputText;
      const ctx = { console, Math, Promise };
      const pending = vm.runInNewContext(js, ctx, { filename: `r103_${type}.js` });
      if (pending && typeof pending.then === 'function') await pending;
      await new Promise((resolve) => setImmediate(resolve));
      const res = Array.isArray(ctx.res) ? Array.from(ctx.res) : ctx.res;
      assert.deepEqual(res, expectedValues[type], `${type}: dragged default must run without error`);
    }
  });

  it('CDK-R103-02c: Flutter Dart generated from the dragged flyout defaults is exact, uses the safe helpers, and is balanced', () => {
    const expectedDart = {
      lists_sort: "res = _sortList(<dynamic>[0, 0, 0], listsGetSortCompare('NUMERIC', 1));",
      lists_setIndex: "<dynamic>[0, 0, 0][0] = '';",
      math_modulo: 'res = (10 % 3);',
      math_round: "res = _safeMathRound(0, 'round');",
      text_indexOf: "res = _add(''.indexOf(''), 1);",
      text_getSubstring: "res = _slice('', 0, 1);",
      text_trim: "res = ''.trim();",
    };
    const expectedHelpers = {
      lists_sort: [['helperMethodsDart', 'dynamic _sortList(dynamic list, dynamic compare) {']],
      lists_setIndex: [],
      math_modulo: [],
      math_round: [['helperMethodsDart', 'num _safeMathRound(dynamic v, String op) {']],
      text_indexOf: [['helperMethodsDart', 'dynamic _add(dynamic a, dynamic b) {']],
      text_getSubstring: [['helperMethodsDart', 'dynamic _slice(dynamic target, [dynamic start = 0, dynamic end]) {']],
      text_trim: [],
    };

    for (const type of SEVEN) {
      const rawTs = tsFromToolboxBlock(type);
      const logic = flutterLogic.compileTsToFlutterDart(rawTs);
      assert.equal(logic.hasLogic, true, `${type}: hasLogic`);
      assert.equal(logic.handlersDart.includes('_codockUnsupported('), false, `${type}: no unsupported stub`);
      assert.ok(logic.handlersDart.includes(expectedDart[type]), `${type}: Dart body\n${logic.handlersDart}`);
      if (type === 'lists_setIndex') assert.ok(logic.handlersDart.includes("res = 'ok';"));
      if (type === 'lists_sort') {
        assert.ok(logic.userFunctionsDart.includes('dynamic listsGetSortCompare(dynamic type, dynamic direction) {'));
      }
      for (const [part, needle] of expectedHelpers[type]) {
        assert.ok(logic[part].includes(needle), `${type}: ${needle}`);
      }
      assertDartBalanced(logic.handlersDart, `${type}.handlersDart`);
      assertDartBalanced(logic.helperMethodsDart, `${type}.helperMethodsDart`);
      assertDartBalanced(logic.userFunctionsDart, `${type}.userFunctionsDart`);
    }
  });

  it('CDK-R103-02d: bare blocks without shadows expose the old hazards (0 % 0 · [][0]) — the toolbox shadows remove them in both runtimes', () => {
    const bareModulo = tsFromBareBlock('math_modulo');
    assert.ok(bareModulo.includes('res = 0 % 0;'), 'bare math_modulo falls back to 0 % 0');
    const bareSetIndex = tsFromBareBlock('lists_setIndex');
    assert.ok(bareSetIndex.includes('[][0] = null;'), 'bare lists_setIndex falls back to [][0] = null');
    const bareModuloDart = flutterLogic.compileTsToFlutterDart(bareModulo).handlersDart;
    assert.ok(bareModuloDart.includes('res = (0 % 0);'));
    const bareSetIndexDart = flutterLogic.compileTsToFlutterDart(bareSetIndex).handlersDart;
    assert.ok(bareSetIndexDart.includes('<dynamic>[][0] = null;'));

    const safeModulo = tsFromToolboxBlock('math_modulo');
    assert.equal(safeModulo.includes('0 % 0'), false);
    const safeSetIndex = tsFromToolboxBlock('lists_setIndex');
    assert.equal(safeSetIndex.includes('[][0]'), false);
    assert.ok(flutterLogic.compileTsToFlutterDart(safeModulo).handlersDart.includes('(10 % 3)'));
    assert.ok(flutterLogic.compileTsToFlutterDart(safeSetIndex).handlersDart.includes("<dynamic>[0, 0, 0][0] = '';"));
  });

  it('CDK-R103-02e: shadow defaults are replaceable — plugging a real block overrides the shadow in codegen', () => {
    const ws = new Blockly.Workspace();
    try {
      const item = findItem(toolboxFor('electron-app', 'web'), 'text_trim');
      const trim = Blockly.Xml.domToBlock(Blockly.utils.xml.textToDom(item.blockxml), ws);
      const realText = ws.newBlock('text');
      realText.setFieldValue('  abc  ', 'TEXT');
      trim.getInput('TEXT').connection.connect(realText.outputConnection);
      const trimmed = trim.getInputTargetBlock('TEXT');
      assert.equal(trimmed.isShadow(), false);
      const code = javascriptGenerator.blockToCode(trim, true);
      assert.ok(String(code).includes("'  abc  '.trim()"), `attached text must override shadow: ${code}`);
    } finally {
      ws.dispose();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) CDK-R103-03 — real Blockly 왕복 · 등록 · R102 앱 #10 회귀 연결
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 103 — CDK-R103-03: real Blockly 12 round-trip, block registration, and the R102 app #10 tie-in', () => {
  it('CDK-R103-03a: XML and JSON serialization round-trips preserve all 7 block types and their shadow defaults identically', () => {
    for (const type of SEVEN) {
      const { ws, block } = blockFromToolboxXml(type);
      try {
        const saved = Blockly.serialization.workspaces.save(ws);
        const xmlText = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));

        const wsXml = new Blockly.Workspace();
        Blockly.Xml.domToWorkspace(Blockly.utils.xml.textToDom(xmlText), wsXml);
        assert.equal(Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(wsXml)), xmlText, `${type}: XML round-trip`);
        wsXml.dispose();

        const wsJson = new Blockly.Workspace();
        Blockly.serialization.workspaces.load(JSON.parse(JSON.stringify(saved)), wsJson);
        assert.deepEqual(Blockly.serialization.workspaces.save(wsJson), saved, `${type}: serialization round-trip`);
        const reloaded = wsJson.getTopBlocks(false).find((b) => b.type === type);
        assert.ok(reloaded, `${type}: reloaded block present`);
        wsJson.dispose();

        assert.ok(saved.blocks.blocks[0].inputs, `${type}: shadow inputs must be persisted`);
        assert.equal(block.getInputTargetBlock(Object.keys(saved.blocks.blocks[0].inputs)[0]).isShadow(), true);
      } finally {
        ws.dispose();
      }
    }
  });

  it('CDK-R103-03b: all 7 are registered Blockly blocks, common in both studio modes, with JS generators, and not store-forbidden', () => {
    const webOnly = new Set(codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS);
    const forbidden = new Set(codockBlocks.BODOCK_STORE_FORBIDDEN_BLOCK_TYPES);
    for (const type of SEVEN) {
      assert.ok(Blockly.Blocks[type], `${type}: Blockly.Blocks entry missing`);
      assert.equal(typeof javascriptGenerator.forBlock[type], 'function', `${type}: JS generator missing`);
      assert.equal(webOnly.has(type), false, `${type}: must not be web-only`);
      assert.equal(forbidden.has(type), false, `${type}: must not be store-forbidden`);
      assert.equal(studio.getBuiltinBlockPlatform(type), 'common', `${type}: studio platform`);
      assert.equal(studio.isBuiltinBlockAvailableInStudio(type, 'flutter'), true, `${type}: available in flutter`);
      assert.equal(studio.isBuiltinBlockAvailableInStudio(type, 'web'), true, `${type}: available in web`);
    }
  });

  it('CDK-R103-03c: the R102 app #10 fixture uses all 7 U1 blocks and every one is now exposed in web and flutter toolboxes', () => {
    const spec = JSON.parse(readTextLf(R102_SPEC_REL).replace(/^\uFEFF/, ''));
    const used = studio.extractWorkspaceBlockTypes(spec.blocksXml);
    const usedSet = new Set(used);
    assert.equal(usedSet.size, 39, 'R102 app #10 stays the 39-block-type fixture');
    for (const type of SEVEN) {
      assert.ok(usedSet.has(type), `R102 app #10 should still use ${type}`);
      for (const mode of ['web', 'flutter']) {
        assert.ok(
          flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode)).includes(type),
          `${type} must be exposed in bodock-web ${mode} toolbox (U1 resolved)`,
        );
      }
    }
  });

  it('CDK-R103-03d: every toolbox item across all kinds/modes is a registered non-duplicate Blockly block and no category is empty', () => {
    for (const kind of KINDS) {
      for (const mode of MODES) {
        const tb = toolboxFor(kind, mode);
        for (const cat of tb.contents) {
          if (!Array.isArray(cat.contents)) continue;
          assert.ok(cat.contents.length > 0, `${kind}/${mode}: category ${cat.name} must not be empty`);
          const types = cat.contents.map((it) => it.type);
          assert.deepEqual([...new Set(types)], types, `${kind}/${mode}/${cat.name}: duplicate block types`);
          for (const t of types) {
            assert.ok(Blockly.Blocks[t], `${kind}/${mode}: toolbox type ${t} is not a registered Blockly block`);
          }
        }
      }
    }
  });

  it('CDK-R103-03e: R70 COMP_ID blockxml behavior is untouched and the 7 static shadow blockxml entries never receive a compId', () => {
    codockBlocks.setCodockCompIdOptions([
      { compId: 'btn_test', type: 'CodockButton', label: '테스트 버튼' },
      { compId: 'input_test', type: 'CodockInput', label: '테스트 입력' },
    ]);
    try {
      const tb = toolboxFor('electron-app', 'web');
      const onClick = findItem(tb, 'codock_on_click');
      assert.equal(onClick.blockxml, '<block type="codock_on_click"><field name="COMP_ID">btn_test</field></block>');
      const onStart = findItem(tb, 'codock_on_start');
      assert.equal(onStart.blockxml, undefined);
      const toast = findItem(tb, 'codock_toast');
      assert.equal(toast.blockxml, undefined);
      for (const type of SEVEN) {
        assert.equal(findItem(tb, type).blockxml, codockBlocks.CODOCK_TOOLBOX_SHADOW_BLOCKXML[type]);
        assert.equal(findItem(tb, type).blockxml.includes('btn_test'), false);
        assert.equal(findItem(tb, type).blockxml.includes('COMP_ID'), false);
      }
    } finally {
      codockBlocks.setCodockCompIdOptions([]);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 4) CDK-R103-04 — CRLF 안전 · 소스 가드 · 기존 필터링 불변
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 103 — CDK-R103-04: CRLF safety, exported shadow map guard, and studio/forbidden filtering unchanged', () => {
  it('CDK-R103-04a: CRLF-converted codockBlocks.ts produces byte-identical toolbox JSON and no CR/LF inside blockxml', () => {
    const crlfSource = codockBlocksSrc.replace(/\n/g, '\r\n');
    assert.ok(crlfSource.includes('\r\n'));
    const crlfBlocks = loadCodockBlocksModule(crlfSource);
    for (const kind of KINDS) {
      for (const mode of MODES) {
        const lfJson = JSON.stringify(codockBlocks.getCodockToolbox(kind, [], mode));
        const crlfJson = JSON.stringify(crlfBlocks.getCodockToolbox(kind, [], mode));
        assert.equal(crlfJson, lfJson, `${kind}/${mode}: CRLF toolbox differs`);
        for (const type of SEVEN) {
          const bx = findItem(crlfBlocks.getCodockToolbox(kind, [], mode), type).blockxml;
          assert.equal(/[\r\n]/.test(bx), false, `${type}: blockxml must be single-line LF-free XML`);
        }
      }
    }
  });

  it('CDK-R103-04b: exported CODOCK_TOOLBOX_SHADOW_BLOCKXML has exactly the 7 keys and the source wires them into the toolbox categories', () => {
    assert.deepEqual(Object.keys(codockBlocks.CODOCK_TOOLBOX_SHADOW_BLOCKXML).sort(), [...SEVEN].sort());
    for (const type of SEVEN) {
      assert.equal(typeof codockBlocks.CODOCK_TOOLBOX_SHADOW_BLOCKXML[type], 'string');
      assert.ok(codockBlocks.CODOCK_TOOLBOX_SHADOW_BLOCKXML[type].startsWith(`<block type="${type}">`));
      assert.ok(codockBlocksSrc.includes(`{ kind: 'block', type: '${type}' }`), `category entry for ${type}`);
    }
    assert.ok(codockBlocksSrc.includes('export const CODOCK_TOOLBOX_SHADOW_BLOCKXML'));
    assert.ok(codockBlocksSrc.includes('Object.prototype.hasOwnProperty.call(CODOCK_TOOLBOX_SHADOW_BLOCKXML, blockType)'));
    assert.equal(SEVEN.every((t) => codockBlocksSrc.includes(`'<block type="${t}">'`)), true);
  });

  it('CDK-R103-04c: web-only and Bo-dock store-forbidden filtering is unchanged while the 7 common blocks stay in both modes', () => {
    for (const mode of ['web', 'flutter']) {
      for (const kind of ['bodock-web', 'bodock-flutter']) {
        const types = flatTypes(toolboxFor(kind, mode));
        for (const forbidden of codockBlocks.BODOCK_STORE_FORBIDDEN_BLOCK_TYPES) {
          assert.equal(types.includes(forbidden), false, `${kind}/${mode}: forbidden ${forbidden} must stay hidden`);
        }
        for (const type of SEVEN) assert.ok(types.includes(type), `${kind}/${mode}: ${type} must stay exposed`);
      }
      const electronTypes = flatTypes(toolboxFor('electron-app', mode));
      for (const type of SEVEN) assert.ok(electronTypes.includes(type), `electron-app/${mode}: ${type} must stay exposed`);
    }
    const electronWeb = flatTypes(toolboxFor('electron-app', 'web'));
    const electronFlutter = flatTypes(toolboxFor('electron-app', 'flutter'));
    for (const webOnly of codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS) {
      assert.ok(electronWeb.includes(webOnly), `web toolbox missing web-only ${webOnly}`);
      assert.equal(electronFlutter.includes(webOnly), false, `flutter toolbox leaks web-only ${webOnly}`);
    }
  });
});
