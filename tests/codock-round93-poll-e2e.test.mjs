// Round 93 — Track 61 「우리 반 실시간 투표 & 설문 집계 보드」 real-app E2E (fourth real app after 86/88b/90)
//
// Pattern coverage the earlier apps did not exercise:
//   ① CodockSelect dropdown (question select + voter select) + onChange
//   ② CodockTextarea free-text opinion + onChange live char count + text_length 2..60 validation
//   ③ setProgress with a raw decimal share (R90 U5: label rounds 33% while width keeps 33.333…%)
//   ④ multi-question switching (select_q + prev/next wrap via math_modulo)
//   ⑤ anonymous/named CodockSwitch (R90 U3/U4 + R91 onChange) with masked / named log
//   ⑥ duplicate-vote guard (q1Choices[b] > 0) and top-vote tie judgement (lists_sort + loop)
//   ⑦ close poll / reveal result dialog / result close / reset
//   ⑧ procedures with parameters (voterNameOf/voteFor/moveQuestion) + lists_getIndex/setIndex + lists_sort
//
// Bug fixed in this round — CDK-R93-01 (P1, Flutter export form initial value parity):
//   Web `getValue()` reads `el.value`, so a CodockInput / CodockTextarea with a non-empty
//   `defaultValue` and an untouched CodockSelect (first option) answer with that prefilled value.
//   The Flutter export rendered empty TextFields and `_getValue` returned '' for all of them.
//   Fix: ir-core `collectFlutterUiSeed` now collects `formInitial` (input/textarea defaultValue +
//   select first option) and `compileTsToFlutterDart` emits it in the `_inputValues` field
//   initializer — so the first build's `_textControllerFor(...)` shows the default text and
//   `_getValue` reads it from the live map. Empty form initial keeps `_inputValues = {}` byte-identical.
//
// Everything runs on Node 22 without a Flutter SDK or network (CI):
//   - Blocks: real Blockly 12 + src/logic/codockBlocks.ts
//   - Web:    exportWebBdm → .web.BDM → jsdom runtime interactions on the untouched index.html
//   - Flutter: compileTsToFlutterDart → buildFlutterDartSource / Standalone → mock-EVC exportFlutterBdm
//
// CRLF safety: every fixture/source read is newline-normalized (LF), outputs are compared via LF().

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const ts = require('typescript');
const Blockly = require('blockly');
const { javascriptGenerator } = require('blockly/javascript');
const JSZip = require('jszip');
const { JSDOM } = require('jsdom');

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round93-class-live-poll-board.spec.json');
const TEST_REL = path.join('tests', 'codock-round93-poll-e2e.test.mjs');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readTextLf = (relPath) => LF(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
const sha256Text = (text) => crypto.createHash('sha256').update(LF(text), 'utf8').digest('hex');
const sha256File = (filePath) => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

const irCore = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
const studio = require(path.join(ROOT, 'dist-electron/sdk/studio-mode.js'));
const bdm = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
const dualGuard = require(path.join(ROOT, 'dist-electron/sdk/dual-runtime-guard.js'));
const conversion = require(path.join(ROOT, 'dist-electron/sdk/conversion-rules.js'));
const flutterPubspec = require(path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js'));
const flutterLogic = require(path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js'));
const irTranspiler = require(path.join(ROOT, 'dist-electron/electron/exporters/irTranspiler.js'));
const webExporter = require(path.join(ROOT, 'dist-electron/electron/exporters/webBdmExporter.js'));
const flutterExporter = require(path.join(ROOT, 'dist-electron/electron/exporters/flutterBdmExporter.js'));
const webBrowser = require(path.join(ROOT, 'dist-electron/sdk/web-bdm-browser.js'));

/** Same loader as tests/codock-round90-quiz-e2e.test.mjs — pure runtime deps (blockly only). */
function loadCodockBlocksModule() {
  const srcPath = path.join(ROOT, 'src/logic/codockBlocks.ts');
  const source = fs.readFileSync(srcPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  });
  const mod = { exports: {} };
  new Function('require', 'exports', 'module', outputText)(require, mod.exports, mod);
  return mod.exports;
}

const codockBlocks = loadCodockBlocksModule();
codockBlocks.registerCodockBlocks();

// ── Fixture (Track 61 sample app #4: 「우리 반 실시간 투표 & 설문 집계 보드」) ──────────────────
const spec = JSON.parse(readTextLf(SPEC_REL).replace(/^\uFEFF/, ''));
const uiTree = JSON.parse(spec.uiJson);
const compEntries = Object.entries(uiTree)
  .filter(([nodeId]) => nodeId !== 'ROOT')
  .map(([nodeId, node]) => ({
    nodeId,
    compId: String(node?.props?.compId ?? nodeId),
    type: String(node?.type?.resolvedName ?? node?.type ?? ''),
    label: String(node?.props?.label ?? node?.props?.text ?? node?.props?.title ?? ''),
  }));
const compIdSet = new Set(compEntries.map((c) => c.compId));
codockBlocks.setCodockCompIdOptions(compEntries.map((c) => ({ compId: c.compId, type: c.type, label: c.label })));

function newWorkspaceFromXml(xml) {
  const ws = new Blockly.Workspace();
  const dom = Blockly.utils.xml.textToDom(xml);
  Blockly.Xml.domToWorkspace(dom, ws);
  return ws;
}
const blockIdsOf = (ws) => ws.getAllBlocks(false).map((b) => b.id).sort();
const blockTypesOf = (ws) => ws.getAllBlocks(false).map((b) => b.type).sort();

/** Mirrors BlocklyWorkspace.tsx: Blockly → TS with the auto-generated header. */
function generateTsFromWorkspace(ws) {
  const code = javascriptGenerator.workspaceToCode(ws);
  const hasTopLevelAwait = /(?:^|\n)\s*(?:const\s+|let\s+|var\s+)?await\b/.test(code);
  const wrapped = hasTopLevelAwait ? `(async (): Promise<void> => {\n${code}})();\n` : code;
  return `// Auto-generated from Codock Blocks (TypeScript)\n${wrapped}`;
}

/** TDZ-safe Dart bracket/string balance scanner (strings, ${} interpolation, // and /* *​/ comments). */
function analyzeDartStructure(source) {
  const n = source.length;
  const stack = [];
  const errors = [];
  let line = 1;
  const counts = { openBrace: 0, closeBrace: 0, openParen: 0, closeParen: 0, openBracket: 0, closeBracket: 0 };
  const modes = [{ type: 'code', interp: false, depth: 0 }];
  const top = () => modes[modes.length - 1];
  let i = 0;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    const mode = top();
    if (mode.type === 'code') {
      if (ch === '/' && next === '/') {
        while (i < n && source[i] !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
          if (source[i] === '\n') line += 1;
          i += 1;
        }
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"') {
        modes.push({ type: 'string', quote: ch });
        i += 1;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') {
        stack.push({ ch, line });
        if (ch === '(') counts.openParen += 1;
        if (ch === '[') counts.openBracket += 1;
        if (ch === '{') counts.openBrace += 1;
        if (ch === '{' && mode.interp) mode.depth += 1;
        i += 1;
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}') {
        if (ch === '}' && mode.interp) {
          if (mode.depth === 0) {
            modes.pop();
            i += 1;
            continue;
          }
          mode.depth -= 1;
        }
        if (ch === ')') counts.closeParen += 1;
        if (ch === ']') counts.closeBracket += 1;
        if (ch === '}') counts.closeBrace += 1;
        const want = ch === ')' ? '(' : ch === ']' ? '[' : '{';
        const open = stack.pop();
        if (!open) errors.push(`${line}: unexpected '${ch}'`);
        else if (open.ch !== want) errors.push(`${line}: '${open.ch}' from line ${open.line} closed by '${ch}'`);
        i += 1;
        continue;
      }
      if (ch === '\n') line += 1;
      i += 1;
      continue;
    }
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '$' && next === '{') {
      modes.push({ type: 'code', interp: true, depth: 0 });
      i += 2;
      continue;
    }
    if (ch === '$' && next && /[A-Za-z_]/.test(next)) {
      i += 2;
      while (i < n && /[A-Za-z0-9_]/.test(source[i])) i += 1;
      continue;
    }
    if (ch === mode.quote) {
      modes.pop();
      i += 1;
      continue;
    }
    if (ch === '\n') line += 1;
    i += 1;
  }
  if (modes.length > 1) errors.push('unterminated string/interpolation');
  for (const open of stack) errors.push(`${open.line}: '${open.ch}' never closed`);
  return { ok: errors.length === 0, errors, counts };
}

function projectMeta(overrides = {}) {
  return {
    id: spec.app.id,
    name: spec.app.name,
    version: spec.app.version,
    author: spec.app.author,
    description: spec.app.description,
    category: spec.app.category,
    widgetEnabled: Boolean(spec.app.widgetEnabled),
    defaultSpanX: spec.app.defaultSpanX ?? 2,
    defaultSpanY: spec.app.defaultSpanY ?? 2,
    projectKind: 'bodock-web',
    useNodeJs: false,
    permissions: spec.app.permissions ?? ['toast'],
    ...overrides,
  };
}
function makeWebProject(overrides = {}) {
  return { meta: projectMeta({ projectKind: 'bodock-web' }), uiJson: spec.uiJson, tsCode: S.tsCode, assets: [], ...overrides };
}
function makeFlutterProject(overrides = {}) {
  return { meta: projectMeta({ projectKind: 'bodock-flutter' }), uiJson: spec.uiJson, tsCode: S.tsCode, assets: [], ...overrides };
}

// ── CDK-R93-01 regression fixture: input/textarea defaultValue + select first option ──────────
const SEED_UI = {
  ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page_root', background: '#0A0D14', padding: 24, gap: 14 }, nodes: ['inp_note', 'memo_note', 'sel_grade', 'btn_read', 'out'] },
  inp_note: { type: { resolvedName: 'CodockInput' }, props: { compId: 'inp_note', placeholder: '이름', inputType: 'text', defaultValue: '기본 입력' }, nodes: [] },
  memo_note: { type: { resolvedName: 'CodockTextarea' }, props: { compId: 'memo_note', placeholder: '메모', rows: 3, defaultValue: '기본 의견' }, nodes: [] },
  sel_grade: { type: { resolvedName: 'CodockSelect' }, props: { compId: 'sel_grade', options: '1학년,2학년,3학년' }, nodes: [] },
  btn_read: { type: { resolvedName: 'CodockButton' }, props: { compId: 'btn_read', label: '읽기', variant: 'primary' }, nodes: [] },
  out: { type: { resolvedName: 'CodockText' }, props: { compId: 'out', text: '-' }, nodes: [] },
};
const SEED_TS = `// Auto-generated from Codock Blocks (TypeScript)
(async (): Promise<void> => {
  codock.ui.setText("out", String(codock.ui.getValue("inp_note") + '|' + codock.ui.getValue("memo_note") + '|' + codock.ui.getValue("sel_grade")));
})();
codock.ui.onClick("btn_read", async (): Promise<void> => {
  codock.ui.setText("out", String(codock.ui.getValue("inp_note") + '|' + codock.ui.getValue("memo_note") + '|' + codock.ui.getValue("sel_grade")));
});
`;
const flutterInput = (uiJson, tsCode) => ({ id: 'r93-form-seed', name: 'CDK-R93-01 폼 기본값', projectKind: 'bodock-flutter', uiJson: JSON.stringify(uiJson), tsCode });

/** Inline a Web bundle like the exported index.html (same path the parity suite uses). */
function buildInlinedWebHtml(uiJson, tsCode) {
  const input = { id: 'r93-form-seed', name: 'CDK-R93-01 폼 기본값', projectKind: 'bodock-web', uiJson: JSON.stringify(uiJson), tsCode };
  const bundle = irCore.assembleWebBundleFiles(input, irTranspiler.transpileCodockTs(tsCode));
  return irCore.inlineHtmlAssets(bundle.html, { css: bundle.css, js: bundle.js, assets: [], injectCssIfMissing: true, injectJsIfMissing: true });
}
async function bootInlineWeb(html) {
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true });
  await new Promise((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', () => resolve());
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  return dom;
}

// ── Shared state across ordered describes ─────────────────────────────────────────────────────
const S = {};
let tmpRoot = '';

before(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round93-e2e-'));
});
after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ── jsdom runtime helpers ─────────────────────────────────────────────────────────────────────
function bootExportedHtml(html) {
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__codockLoaded = false;
      window.setInterval = () => 1;
      window.clearInterval = () => {};
      window.addEventListener('load', () => { window.__codockLoaded = true; });
    },
  });
  return dom;
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function pollHarness(window) {
  const $ = (id) => {
    const el = window.document.getElementById(id);
    assert.ok(el, `#${id} must exist in the exported index.html`);
    return el;
  };
  return {
    $,
    click: async (id) => { $(id).click(); await flush(); },
    sel: async (id, v) => { $(id).value = v; $(id).dispatchEvent(new window.Event('change', { bubbles: true })); await flush(); },
    type: async (id, v, ev = 'input') => { $(id).value = v; $(id).dispatchEvent(new window.Event(ev, { bubbles: true })); await flush(); },
    toggle: async (id, checked) => { $(id).checked = checked; $(id).dispatchEvent(new window.Event('change', { bubbles: true })); await flush(); },
    stat: (id) => $(id).querySelector('.cd-stat-val').textContent,
    shown: (id) => ($(id).style.display === 'none' ? 'none' : 'shown'),
    toast: () => $('__codock_toast')?.textContent ?? '',
    rows: () => [1, 2, 3, 4].map((i) => $(`txt_board_${i}`).textContent).join(' | '),
    labels: () => [1, 2, 3, 4].map((i) => $(`prog_opt_${i}_label`).textContent),
    widths: () => [1, 2, 3, 4].map((i) => $(`prog_opt_${i}`).style.width),
  };
}

const V1 = '1번 김하늘', V2 = '2번 이별', V3 = '3번 박바다', V4 = '4번 최고은';
const Q1T = 'Q1. 체험학습 장소', Q2T = 'Q2. 점심시간 활동', Q3T = 'Q3. 우리 반 규칙';

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app #4 spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 93 — CDK-R93-02: 1106-block class-live-poll-board spec & real Blockly codegen', () => {
  it('CDK-R93-02a: the fixture is the 1106-block / 32-type / 63-component / 3-screen 「우리 반 실시간 투표 & 설문 집계 보드」 app and both manifests validate', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'class-live-poll-board');
    assert.equal(spec.app.name, '우리 반 실시간 투표 & 설문 집계 보드');
    assert.equal(spec.app.category, 'education');
    assert.equal(spec.app.projectKind, 'bodock-web');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.equal(spec.screens.length, 3);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_poll', 'card_board', 'card_result']);
    assert.deepEqual(spec.screens.map((s) => s.visibleAtStart), [true, true, false]);
    assert.equal(spec.blockTypes.length, 32);
    assert.equal(compEntries.length, 63);

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 1106, 'the app fixture must keep its 1106 blocks');
    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    assert.equal(new Set(compEntries.map((c) => c.compId)).size, 63, 'compIds must be unique');

    const ws0 = newWorkspaceFromXml(blocksXml);
    const blocks = ws0.getAllBlocks(false);
    assert.equal(blocks.length, 1106, 'every XML block must load into the Blockly workspace');
    for (const type of spec.blockTypes) assert.ok(Blockly.Blocks[type], `Blockly block definition missing: ${type}`);
    for (const type of [
      'procedures_defnoreturn', 'procedures_callnoreturn', 'procedures_defreturn', 'procedures_callreturn', 'procedures_ifreturn',
      'controls_for', 'controls_if', 'lists_create_with', 'lists_getIndex', 'lists_setIndex', 'lists_sort',
      'math_round', 'math_modulo', 'text_length', 'codock_on_change', 'codock_bodock_theme_mode', 'codock_set_progress', 'codock_set_value',
    ]) {
      assert.ok(spec.blockTypes.includes(type), `block type ${type} missing from spec`);
    }
    assert.deepEqual([...studio.extractWorkspaceBlockTypes(blocksXml)].sort(), [...spec.blockTypes].sort());

    const referenced = new Set();
    for (const b of blocks) {
      if (b.getField('COMP_ID')) referenced.add(String(b.getFieldValue('COMP_ID')));
    }
    ws0.dispose();
    for (const id of referenced) assert.ok(compIdSet.has(id), `block references unknown UI compId ${id}`);
    for (const id of [
      'btn_opt_1', 'btn_opt_4', 'btn_opinion', 'btn_prev_q', 'btn_next_q', 'btn_close', 'btn_reveal', 'btn_reset',
      'btn_result_close', 'btn_result_reset', 'select_q', 'select_voter', 'switch_anon', 'memo_opinion',
      'prog_rate', 'prog_opt_1', 'prog_opt_4', 'txt_q', 'alert_status', 'txt_last_vote', 'txt_mode_note', 'badge_mode',
      'txt_op_count', 'txt_opinion_latest', 'txt_board_1', 'txt_board_4', 'txt_leader', 'txt_tie_note', 'txt_named_log',
      'txt_result_title', 'txt_result_detail', 'txt_result_opinions', 'card_poll', 'card_board', 'card_result',
      'txt_theme', 'stat_q', 'stat_total', 'stat_rate', 'stat_opinions',
    ]) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
    }
    for (const c of compEntries) {
      assert.ok(
        ['PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'CodockText', 'CodockButton', 'CodockSelect', 'CodockSwitch', 'CodockTextarea', 'CodockBadge', 'CodockStat', 'CodockProgress', 'CodockAlert'].includes(c.type),
        `unexpected component type ${c.type}`
      );
    }
    const byType = (t) => compEntries.filter((c) => c.type === t).map((c) => c.compId).sort();
    assert.deepEqual(byType('CodockSelect'), ['select_q', 'select_voter']);
    assert.deepEqual(byType('CodockTextarea'), ['memo_opinion']);
    assert.deepEqual(byType('CodockSwitch'), ['switch_anon']);
    assert.deepEqual(byType('CodockProgress'), ['prog_opt_1', 'prog_opt_2', 'prog_opt_3', 'prog_opt_4', 'prog_rate']);

    const seedTs = 'codock.toast("안녕", "info");';
    const mWeb = bdm.buildBdmManifest({ meta: projectMeta({ projectKind: 'bodock-web' }), tsCode: seedTs, uiJson: spec.uiJson }, { kind: 'web' });
    const mFlutter = bdm.buildBdmManifest(
      { meta: projectMeta({ projectKind: 'bodock-flutter' }), tsCode: seedTs, uiJson: spec.uiJson },
      { kind: 'flutter', extraCode: 'Widget buildRoot() => const SizedBox();' }
    );
    assert.deepEqual(bdm.validateBdmManifest(mWeb), []);
    assert.deepEqual(bdm.validateBdmManifest(mFlutter), []);
    assert.deepEqual(mWeb.permissions, ['toast']);
    assert.equal(mWeb.tier, 'third');
    assert.equal(mFlutter.tier, 'second');
  });

  it('CDK-R93-02b: real Blockly loads the 1106-block XML (select/textarea/switch/lists_sort/text_length/math_modulo), generates deterministic TS, and round-trips identically', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 1106);
      tsCode = generateTsFromWorkspace(ws);
    } finally {
      ws.dispose();
    }
    S.tsCode = tsCode;
    S.blockIds = blockIds;
    S.blockTypes = blockTypes;

    assert.equal(tsCode.includes('\r'), false, 'generated TS must not contain CR characters');
    assert.equal(sha256Text(tsCode), '3b4f80d99d5df79c09a6c43d49da3d6e81c8b99e910143b5e0df6637a5a67337', 'generated 1106-block TS is no longer byte-identical to the Track 61 baseline');

    // ⑧ procedures with parameters (2 return + 1 void with params)
    assert.match(tsCode, /function voterNameOf\(voterNo\) \{/);
    assert.match(tsCode, /function voteFor\(optNo\) \{/);
    assert.match(tsCode, /function moveQuestion\(step\) \{/);
    for (const fn of ['updateQuestion', 'refreshMode', 'refreshStats', 'refreshBoard', 'initAll', 'resetAll', 'submitOpinion', 'closePoll', 'revealResult']) {
      assert.match(tsCode, new RegExp(`function ${fn}\\(\\) \\{`), `void procedure ${fn}() missing`);
    }

    // ① CodockSelect / on_change: 4 change handlers (select_q, select_voter, switch_anon, memo_opinion)
    for (const id of ['select_q', 'select_voter', 'switch_anon', 'memo_opinion']) {
      assert.ok(tsCode.includes(`codock.ui.onChange("${id}", async (): Promise<void> => {`), `onChange(${id}) missing`);
    }
    assert.match(tsCode, /if \(codock\.ui\.getValue\("select_q"\) == 'Q1\. 체험학습 장소'\) \{\n\s+qIndex = 0;/);
    assert.match(tsCode, /if \(codock\.ui\.getValue\("switch_anon"\) == 'true'\) \{\n\s+anonMode = true;/);

    // ② CodockTextarea + text_length
    assert.match(tsCode, /opText = codock\.ui\.getValue\("memo_opinion"\);/);
    assert.match(tsCode, /opLen = codock\.ui\.getValue\("memo_opinion"\)\.length;/);
    assert.match(tsCode, /if \(opLen > 60\) \{/);
    assert.match(tsCode, /codock\.ui\.setValue\("memo_opinion", String\(''\)\);/);

    // ③ raw-decimal setProgress (U5) for bars + rounded text
    assert.match(tsCode, /pctNow = \(curCounts\[0\] \* 100\) \/ totalNow;/);
    assert.match(tsCode, /codock\.ui\.setProgress\("prog_opt_1", Number\(pctNow\)\);/);
    assert.match(tsCode, /codock\.ui\.setProgress\("prog_rate", Number\(\(votedNow \* 100\) \/ totalStudents\)\);/);
    assert.match(tsCode, /'표 \(',Math\.round\(pctNow\),'%\)'/);

    // ④ multi-question switching with math_modulo wrap
    assert.match(tsCode, /qIndex = \(qIndex \+ step \+ totalQ\) % totalQ;/);
    assert.match(tsCode, /codock\.ui\.setValue\("select_q", String\('Q2\. 점심시간 활동'\)\);/);

    // ⑤⑥ tie judgement: lists_sort on a copy + loop over wins
    assert.match(tsCode, /topNow = curCounts\.slice\(\)\.sort\(listsGetSortCompare\("NUMERIC", -1\)\)\[0\];/);
    assert.match(tsCode, /if \(curCounts\[\(i - 1\)\] == topNow\) \{/);
    assert.match(tsCode, /winNames = \[winNames,' · ',curNames\[\(i - 1\)\]\]\.join\(''\);/);
    assert.match(tsCode, /🤝 동률 1위! /);

    // ⑥ duplicate-vote guard + ⑦ close/reveal/reset + ⑧ switch checkbox setValue
    assert.match(tsCode, /else if \(curChoices\[\(curVoter - 1\)\] > 0\) \{/);
    assert.match(tsCode, /codock\.ui\.setValue\("switch_anon", String\(true\)\);/);
    assert.match(tsCode, /codock\.ui\.setVisible\("card_result", true\);/);
    assert.match(tsCode, /codock\.ui\.setText\("btn_close", String\('🔒 마감됨'\)\);/);

    // special characters: quotes, $1, <>, emoji (UI property text renders in index.html; logic text lives in TS)
    assert.ok(LF(spec.uiJson).includes('100% 참여하면 상품 $1 쿠폰이 걸려 있어요 🎉 (의견은 \'60자\'까지 · 학생 번호 <1~5번> 확인)'), 'the hint label with $1 / quotes / <> / emoji must stay in the UI JSON');
    assert.match(tsCode, /Q2\. 점심시간 "30분" 동안 가장 하고 싶은 활동은\?/);
    assert.match(tsCode, /codock\.ui\.setText\("btn_close", String\('🔒 마감됨'\)\);/);
    assert.match(tsCode, /codock\.ui\.setText\("txt_theme", String\('테마: ' \+ String\(\(\(await codock\.theme\.get\(\)\)\.mode\)\)\)\);/);

    // XML round-trip: block ids / types / TS identical.
    const ws1 = newWorkspaceFromXml(LF(spec.blocksXml));
    const xmlOut = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws1));
    ws1.dispose();
    S.blocksXmlRoundTrip = xmlOut;
    const ws2 = newWorkspaceFromXml(xmlOut);
    try {
      assert.deepEqual(blockIdsOf(ws2), blockIds);
      assert.deepEqual(blockTypesOf(ws2), blockTypes);
      assert.equal(generateTsFromWorkspace(ws2), tsCode);
    } finally {
      ws2.dispose();
    }

    const report = dualGuard.analyzeDualRuntimeCompliance(tsCode);
    assert.equal(report.compliant, true, report.summaryKo);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2) Web .web.BDM export + jsdom runtime interactions
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 93 — CDK-R93-03: .web.BDM export (1106-block app) + jsdom runtime interactions', () => {
  it('CDK-R93-03a: transpile + exportWebBdm produce a valid class-live-poll-board.web.BDM (ZIP 4 files, permissions theme+toast, auto-merge) and the browser path agrees', async () => {
    const js = irTranspiler.transpileCodockTs(S.tsCode);
    assert.equal(js.includes('Promise<void>'), false, 'TS type annotations must be stripped');
    assert.doesNotThrow(() => new vm.Script(js, { filename: 'transpiled_app.js' }));

    const outDir = path.join(tmpRoot, 'web');
    fs.mkdirSync(outDir, { recursive: true });
    const projectWeb = makeWebProject();
    const res = await webExporter.exportWebBdm(projectWeb, outDir, { rejectEmpty: true });
    assert.equal(res.ok, true, res.message);
    assert.equal(res.target, 'web-bdm');
    const outPath = res.outputPath;
    assert.equal(path.basename(outPath), 'class-live-poll-board.web.BDM');
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 30000, `web BDM size ${res.bytes}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'class-live-poll-board');
    assert.equal(manifest.kind, 'web');
    assert.equal(manifest.format, 'web.BDM');
    assert.equal(manifest.tier, 'third');
    assert.equal(manifest.entry, 'index.html');
    assert.deepEqual(manifest.permissions, ['theme', 'toast']);
    assert.equal(manifest.compat.runtime, 'web');
    assert.equal(manifest.compat.dualRuntime, true);
    assert.equal(manifest.hasWidget, false);
    assert.deepEqual(bdm.validateBdmManifest(manifest), []);
    const store = bdm.validateForStorePr(manifest);
    assert.equal(store.valid, true);
    assert.equal(store.reviewPolicy, 'auto-merge', store.warnings.join(' / '));
    assert.equal(bdm.getWebExportCompatibility(S.tsCode, manifest.permissions).compatible, true);

    const html = LF(await zip.file('index.html').async('string'));
    const appJs = LF(await zip.file('app.js').async('string'));
    assert.doesNotThrow(() => new vm.Script(appJs, { filename: 'app.js' }));
    for (const id of [
      'card_poll', 'card_board', 'card_result', 'prog_rate', 'prog_opt_1', 'prog_opt_2', 'prog_opt_3', 'prog_opt_4',
      'txt_q', 'btn_opt_1', 'btn_opt_2', 'btn_opt_3', 'btn_opt_4', 'select_q', 'select_voter', 'btn_prev_q', 'btn_next_q',
      'alert_status', 'txt_last_vote', 'switch_anon', 'badge_mode', 'txt_mode_note', 'memo_opinion', 'btn_opinion', 'txt_op_count',
      'txt_opinion_latest', 'btn_close', 'btn_reveal', 'btn_reset', 'txt_board_1', 'txt_board_4', 'txt_leader', 'txt_tie_note',
      'txt_named_log', 'txt_result_title', 'txt_result_detail', 'txt_result_opinions', 'btn_result_close', 'btn_result_reset',
      'stat_q', 'stat_total', 'stat_rate', 'stat_opinions', 'txt_theme', 'txt_title',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
    }
    assert.ok(html.includes('우리 반 실시간 투표 &amp; 설문 집계 보드'));
    assert.ok(html.includes('&lt;1~5번&gt;'));
    assert.ok(html.includes('&#39;60자&#39;'));
    assert.ok(html.includes('상품 $1 쿠폰'));
    assert.ok(html.includes('<textarea id="memo_opinion"'));
    assert.ok(html.includes('<select id="select_q"'));
    assert.ok(html.includes('<input id="switch_anon" type="checkbox"'));
    assert.ok(appJs.includes('Q2. 점심시간 "30분" 동안 가장 하고 싶은 활동은?'), 'Q2 double quotes survive in the transpiled app.js');
    assert.ok(appJs.includes('💬 의견 등록 완료!'), 'emoji toast survives in the transpiled app.js');
    assert.ok(appJs.includes('const codock = (() => {'), 'runtime shim missing from app.js');
    S.webHtml = html;
    S.webAppJs = appJs;

    const browserRes = await webBrowser.buildBrowserWebBdmPackage(projectWeb, { rejectEmpty: true });
    assert.equal(browserRes.ok, true, browserRes.ok ? '' : browserRes.message);
    assert.equal(LF(browserRes.manifestJson), LF(bdm.serializeBdmManifest(S.webManifest)));
    const browserKeys = Object.keys(browserRes.zip.files).filter((k) => !browserRes.zip.files[k].isDir).sort();
    assert.deepEqual(browserKeys, ['app.js', 'index.html', 'manifest.json', 'styles.css']);
    assert.ok(LF(await browserRes.zip.file('index.html').async('string')).includes('id="btn_opt_3"'));
  });

  it('CDK-R93-03b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
    const check = conversion.canExportTarget('bodock-web', 'flutter-bdm');
    assert.equal(check.allowed, false);
    assert.match(check.reason, /웹 프로젝트는 Flutter/);
    const outDir = path.join(tmpRoot, 'web-blocked');
    fs.mkdirSync(outDir, { recursive: true });
    const res = await flutterExporter.exportFlutterBdm(makeWebProject(), outDir, { rejectEmpty: true });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'UNSUPPORTED_TARGET');
    const avail = conversion.getFlutterBdmAvailability({ projectKind: 'bodock-web', isElectronEnv: true, evcCompilerConfigured: true });
    assert.equal(avail.status, 'blocked-kind');
  });

  it('CDK-R93-03c: exported index.html runs as-is in jsdom — start state, vote/duplicate guard, voter select, U5 decimal rounding, switch/named mode, textarea opinion 2~60 validation, question switching + tie + reset', async () => {
    const dom = bootExportedHtml(S.webHtml);
    const deadline = Date.now() + 5000;
    while (!dom.window.__codockLoaded && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 5));
    const w = dom.window;
    const h = pollHarness(w);
    try {
      // ── start state ──
      assert.equal(h.$('txt_theme').textContent, '테마: dark');
      assert.deepEqual([h.stat('stat_q'), h.stat('stat_total'), h.stat('stat_rate'), h.stat('stat_opinions')], ['1 / 3', '0표', '0%', '0개']);
      assert.equal(h.$('txt_q').textContent, 'Q1. 이번 주 체험학습 장소로 어디가 좋을까요?');
      assert.deepEqual([1, 2, 3, 4].map((i) => h.$(`btn_opt_${i}`).textContent), ['과학관', '박물관', '수목원', '도서관']);
      assert.equal(h.shown('card_poll'), 'shown');
      assert.equal(h.shown('card_board'), 'shown');
      assert.equal(h.shown('card_result'), 'none');
      assert.equal(h.$('select_q').value, Q1T);
      assert.equal(h.$('select_voter').value, V1);
      assert.equal(h.$('switch_anon').checked, true);
      assert.equal(h.$('badge_mode').textContent, '익명 모드');
      assert.ok(h.$('txt_mode_note').textContent.startsWith('익명 모드: 누가 무엇에 투표했는지 보드에 표시하지 않아요.'));
      assert.equal(h.rows(), '1. 과학관 — 0표 (0%) | 2. 박물관 — 0표 (0%) | 3. 수목원 — 0표 (0%) | 4. 도서관 — 0표 (0%)');
      assert.equal(h.$('txt_leader').textContent, '😶 아직 투표가 없어요. 첫 표를 기다리는 중!');
      assert.equal(h.$('txt_tie_note').textContent, '보기를 누르면 실시간으로 득표율이 올라가요.');
      assert.equal(h.$('txt_named_log').textContent, '🔒 익명 모드: 누가 무엇에 투표했는지는 표시하지 않아요.');
      assert.deepEqual(h.labels(), ['0%', '0%', '0%', '0%']);
      assert.deepEqual(h.widths(), ['0%', '0%', '0%', '0%']);
      assert.equal(h.$('prog_rate_label').textContent, '0%');
      assert.equal(h.$('memo_opinion').value, '');
      assert.equal(h.$('txt_op_count').textContent, '현재 0자 / 60자');
      assert.equal(h.$('txt_opinion_latest').textContent, '💬 최신 의견: 아직 없어요.');
      assert.equal(h.$('alert_status').textContent, '[질문]을 고르고 학생을 선택한 뒤 보기를 누르면 투표가 접수돼요.');
      assert.equal(h.$('txt_last_vote').textContent, '직전 투표: 아직 없어요.');
      assert.equal(h.$('btn_close').textContent, '🔒 투표 마감');

      // ── vote 1 (1번 김하늘 → 과학관) ──
      await h.click('btn_opt_1');
      assert.equal(h.toast(), '✅ 익명 투표 접수! 과학관');
      assert.equal(h.stat('stat_total'), '1표');
      assert.equal(h.stat('stat_rate'), '20%');
      assert.equal(h.$('txt_board_1').textContent, '1. 과학관 — 1표 (100%)');
      assert.equal(h.$('txt_leader').textContent, '🏆 현재 1위: 과학관 — 1표 (100%)');
      assert.equal(h.$('txt_tie_note').textContent, '동점인 선택지는 같은 순위로 표시돼요.');
      assert.equal(h.$('txt_last_vote').textContent, '직전 투표: 익명 참여자 → 과학관');
      assert.equal(h.$('prog_opt_1_label').textContent, '100%');
      assert.equal(h.$('prog_opt_1').style.width, '100%');
      assert.equal(h.$('prog_rate_label').textContent, '20%');
      assert.equal(h.$('prog_rate').style.width, '20%');

      // ── duplicate-vote guard ──
      await h.click('btn_opt_1');
      assert.equal(h.toast(), '⚠️ 이미 투표했어요! 1번 김하늘님은 이 질문에 한 번만 투표할 수 있어요.');
      assert.equal(h.stat('stat_total'), '1표', 'duplicate vote must not be counted');
      assert.equal(h.$('alert_status').textContent, '⚠️ 이미 투표했어요! 1번 김하늘님은 이 질문에 한 번만 투표할 수 있어요. 다른 학생을 골라 주세요.');

      // ── voter dropdown (CodockSelect onChange) ──
      await h.sel('select_voter', V2);
      assert.equal(h.toast(), '🙋 2번 이별 선택! 보기를 눌러 투표하세요.');
      assert.equal(h.$('alert_status').textContent, '🙋 2번 이별님이 투표할 차례예요! 보기를 눌러 주세요.');
      await h.click('btn_opt_2'); // 2번 이별 → 박물관
      await h.sel('select_voter', V3);
      await h.click('btn_opt_2'); // 3번 박바다 → 박물관
      assert.equal(h.stat('stat_total'), '3표');
      assert.equal(h.stat('stat_rate'), '60%');
      assert.equal(h.rows(), '1. 과학관 — 1표 (33%) | 2. 박물관 — 2표 (67%) | 3. 수목원 — 0표 (0%) | 4. 도서관 — 0표 (0%)');
      assert.equal(h.$('txt_leader').textContent, '🏆 현재 1위: 박물관 — 2표 (67%)');

      // ── R90 U5: labels are rounded whole percents, widths keep the raw decimal share ──
      assert.deepEqual(h.labels(), ['33%', '67%', '0%', '0%']);
      assert.deepEqual(h.widths().slice(0, 2), ['33.333333333333336%', '66.66666666666667%']);
      assert.notEqual(h.widths()[0], h.labels()[0], 'the bar width must keep full precision while the label rounds');
      assert.equal(h.$('prog_rate_label').textContent, '60%');

      // ── anonymous ↔ named switch (R90 U3/U4 + R91 onChange) ──
      await h.toggle('switch_anon', false);
      assert.equal(h.toast(), '🙋 기명 모드로 바꿨어요.');
      assert.equal(h.$('badge_mode').textContent, '기명 모드');
      assert.equal(h.$('txt_mode_note').textContent, '기명 모드: 기명 기록에 누가 어디에 투표했는지 보여 줘요.');
      assert.equal(h.$('txt_named_log').textContent, '기명 기록: 1번 김하늘→과학관 · 2번 이별→박물관 · 3번 박바다→박물관 · 4번 최고은→미투표 · 5번 정나무→미투표');
      await h.toggle('switch_anon', true);
      assert.equal(h.toast(), '🙈 익명 모드로 바꿨어요.');
      assert.equal(h.$('badge_mode').textContent, '익명 모드');
      assert.equal(h.$('txt_named_log').textContent, '🔒 익명 모드: 누가 무엇에 투표했는지는 표시하지 않아요.');

      // ── named vote (4번 최고은 → 도서관) ──
      await h.toggle('switch_anon', false);
      await h.sel('select_voter', V4);
      await h.click('btn_opt_4');
      assert.equal(h.toast(), '✅ 4번 최고은님이 도서관에 투표했어요!');
      assert.equal(h.$('txt_last_vote').textContent, '직전 투표: 4번 최고은 → 도서관');
      assert.equal(h.stat('stat_total'), '4표');
      assert.equal(h.stat('stat_rate'), '80%');
      assert.equal(h.rows(), '1. 과학관 — 1표 (25%) | 2. 박물관 — 2표 (50%) | 3. 수목원 — 0표 (0%) | 4. 도서관 — 1표 (25%)');
      assert.equal(h.$('txt_leader').textContent, '🏆 현재 1위: 박물관 — 2표 (50%)');
      assert.equal(h.$('txt_named_log').textContent, '기명 기록: 1번 김하늘→과학관 · 2번 이별→박물관 · 3번 박바다→박물관 · 4번 최고은→도서관 · 5번 정나무→미투표');
      await h.toggle('switch_anon', true);

      // ── CodockTextarea: onChange char count + 2..60 length validation ──
      await h.type('memo_opinion', '과학관이 좋아요');
      assert.equal(h.$('txt_op_count').textContent, '현재 8자 / 60자');
      await h.click('btn_opinion');
      assert.equal(h.toast(), '💬 의견 등록 완료! (지금까지 1개)');
      assert.equal(h.stat('stat_opinions'), '1개');
      assert.equal(h.$('txt_opinion_latest').textContent, '💬 최신 의견: "과학관이 좋아요" (8자 · 총 1개)');
      assert.equal(h.$('txt_result_opinions').textContent, '💬 최신 의견: "과학관이 좋아요"');
      assert.equal(h.$('memo_opinion').value, '', 'submit must clear the textarea (setValue "")');
      assert.equal(h.$('txt_op_count').textContent, '현재 0자 / 60자');
      await h.click('btn_opinion');
      assert.equal(h.toast(), '✏️ 의견은 2자 이상 써 주세요. (현재 0자)');
      await h.type('memo_opinion', '가');
      assert.equal(h.$('txt_op_count').textContent, '현재 1자 / 60자');
      await h.click('btn_opinion');
      assert.equal(h.toast(), '✏️ 의견은 2자 이상 써 주세요. (현재 1자)');
      assert.equal(h.stat('stat_opinions'), '1개');
      await h.type('memo_opinion', '가'.repeat(61));
      assert.equal(h.$('txt_op_count').textContent, '⚠️ 61자 / 60자 — 60자를 넘었어요!');
      await h.click('btn_opinion');
      assert.equal(h.toast(), '⚠️ 의견은 60자까지 쓸 수 있어요. (현재 61자)');
      assert.equal(h.stat('stat_opinions'), '1개');
      await h.type('memo_opinion', '나'.repeat(60));
      assert.equal(h.$('txt_op_count').textContent, '현재 60자 / 60자');
      await h.click('btn_opinion');
      assert.equal(h.toast(), '💬 의견 등록 완료! (지금까지 2개)');
      assert.equal(h.stat('stat_opinions'), '2개');
      assert.equal(h.$('txt_opinion_latest').textContent, `💬 최신 의견: "${'나'.repeat(60)}" (60자 · 총 2개)`);

      // ── multi-question switching (select_q CodockSelect onChange) ──
      await h.sel('select_q', Q2T);
      assert.equal(h.$('txt_q').textContent, 'Q2. 점심시간 "30분" 동안 가장 하고 싶은 활동은?');
      assert.deepEqual([1, 2, 3, 4].map((i) => h.$(`btn_opt_${i}`).textContent), ['축구', '독서', '보드게임', '그림 그리기']);
      assert.equal(h.$('alert_status').textContent, '📂 2번 질문으로 이동했어요! 학생을 고르고 보기를 눌러 주세요.');
      assert.equal(h.toast(), '📂 질문 2 / 3로 이동!');
      assert.deepEqual([h.stat('stat_q'), h.stat('stat_rate'), h.stat('stat_total'), h.stat('stat_opinions')], ['2 / 3', '0%', '4표', '2개']);
      assert.equal(h.rows(), '1. 축구 — 0표 (0%) | 2. 독서 — 0표 (0%) | 3. 보드게임 — 0표 (0%) | 4. 그림 그리기 — 0표 (0%)');
      assert.equal(h.$('txt_leader').textContent, '😶 아직 투표가 없어요. 첫 표를 기다리는 중!');
      assert.deepEqual(h.labels(), ['0%', '0%', '0%', '0%']);
      await h.click('btn_opt_1'); // 4번 최고은 (curVoter 유지) → Q2 축구
      assert.equal(h.toast(), '✅ 익명 투표 접수! 축구');
      assert.equal(h.stat('stat_total'), '5표');
      assert.equal(h.stat('stat_rate'), '20%');
      assert.equal(h.$('txt_board_1').textContent, '1. 축구 — 1표 (100%)');
      assert.equal(h.$('txt_leader').textContent, '🏆 현재 1위: 축구 — 1표 (100%)');

      // ── prev (Q2 → Q1 restores Q1 votes), prev wrap (Q1 → Q3), next wrap (Q3 → Q1) ──
      await h.click('btn_prev_q');
      assert.equal(h.stat('stat_q'), '1 / 3');
      assert.equal(h.stat('stat_rate'), '80%');
      assert.equal(h.rows(), '1. 과학관 — 1표 (25%) | 2. 박물관 — 2표 (50%) | 3. 수목원 — 0표 (0%) | 4. 도서관 — 1표 (25%)');
      assert.equal(h.$('txt_leader').textContent, '🏆 현재 1위: 박물관 — 2표 (50%)');
      assert.equal(h.$('select_q').value, Q1T);
      assert.equal(h.toast(), '📂 질문 1 / 3로 이동!');
      await h.click('btn_prev_q');
      assert.equal(h.stat('stat_q'), '3 / 3');
      assert.equal(h.$('txt_q').textContent, 'Q3. 우리 반 규칙으로 가장 필요한 것은?');
      assert.equal(h.$('btn_opt_1').textContent, '수업 중 조용히');
      assert.equal(h.$('select_q').value, Q3T);
      assert.equal(h.rows(), '1. 수업 중 조용히 — 0표 (0%) | 2. 숙제 제때 내기 — 0표 (0%) | 3. 청소 시간 지키기 — 0표 (0%) | 4. 서로 존중하기 — 0표 (0%)');
      assert.equal(h.toast(), '📂 질문 3 / 3로 이동!');
      // Q3 3-way tie: 1번·2번·3번 각각 다른 옵션
      await h.sel('select_voter', V1);
      await h.click('btn_opt_1');
      await h.sel('select_voter', V2);
      await h.click('btn_opt_2');
      await h.sel('select_voter', V3);
      await h.click('btn_opt_3');
      assert.equal(h.$('txt_leader').textContent, '🤝 동률 1위! 수업 중 조용히 · 숙제 제때 내기 · 청소 시간 지키기 — 각 1표 (33%)');
      assert.equal(h.$('txt_tie_note').textContent, '🤝 공동 1위 3개 선택지! 동률은 같은 순위로 표시돼요.');
      assert.equal(h.rows(), '1. 수업 중 조용히 — 1표 (33%) | 2. 숙제 제때 내기 — 1표 (33%) | 3. 청소 시간 지키기 — 1표 (33%) | 4. 서로 존중하기 — 0표 (0%)');
      assert.equal(h.labels()[0], '33%');
      assert.equal(h.widths()[0], '33.333333333333336%');
      assert.deepEqual([h.stat('stat_q'), h.stat('stat_total'), h.stat('stat_rate')], ['3 / 3', '8표', '60%']);
      await h.click('btn_next_q');
      assert.equal(h.stat('stat_q'), '1 / 3');
      assert.equal(h.$('select_q').value, Q1T);
      assert.equal(h.toast(), '📂 질문 1 / 3로 이동!');

      // ── resetAll ──
      await h.click('btn_reset');
      assert.equal(h.toast(), '🔄 모든 투표·의견·기록을 초기화했어요. 새 투표를 시작해 보세요!');
      assert.deepEqual([h.stat('stat_q'), h.stat('stat_total'), h.stat('stat_rate'), h.stat('stat_opinions')], ['1 / 3', '0표', '0%', '0개']);
      assert.equal(h.$('select_q').value, Q1T);
      assert.equal(h.$('select_voter').value, V1);
      assert.equal(h.$('switch_anon').checked, true);
      assert.equal(h.$('badge_mode').textContent, '익명 모드');
      assert.equal(h.$('memo_opinion').value, '');
      assert.equal(h.$('txt_op_count').textContent, '현재 0자 / 60자');
      assert.equal(h.$('txt_opinion_latest').textContent, '💬 최신 의견: 아직 없어요.');
      assert.equal(h.$('txt_result_opinions').textContent, '💬 최신 의견: 아직 없어요.');
      assert.equal(h.$('btn_close').textContent, '🔒 투표 마감');
      assert.equal(h.$('txt_last_vote').textContent, '직전 투표: 아직 없어요.');
      assert.equal(h.rows(), '1. 과학관 — 0표 (0%) | 2. 박물관 — 0표 (0%) | 3. 수목원 — 0표 (0%) | 4. 도서관 — 0표 (0%)');
      assert.equal(h.$('txt_leader').textContent, '😶 아직 투표가 없어요. 첫 표를 기다리는 중!');
      assert.equal(h.$('txt_named_log').textContent, '🔒 익명 모드: 누가 무엇에 투표했는지는 표시하지 않아요.');
      assert.deepEqual([h.shown('card_poll'), h.shown('card_board'), h.shown('card_result')], ['shown', 'shown', 'none']);
    } finally {
      w.close();
    }
  });

  it('CDK-R93-03d: jsdom part 2 — 2-way tie, reveal-before-close guard, close poll guards, reveal result dialog, result close, named single-winner reveal and result reset', async () => {
    const dom = bootExportedHtml(S.webHtml);
    const deadline = Date.now() + 5000;
    while (!dom.window.__codockLoaded && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 5));
    const w = dom.window;
    const h = pollHarness(w);
    try {
      // 2-way tie: 1번 과학관, 2번 박물관
      await h.click('btn_opt_1');
      await h.sel('select_voter', V2);
      await h.click('btn_opt_2');
      assert.equal(h.$('txt_leader').textContent, '🤝 동률 1위! 과학관 · 박물관 — 각 1표 (50%)');
      assert.equal(h.$('txt_tie_note').textContent, '🤝 공동 1위 2개 선택지! 동률은 같은 순위로 표시돼요.');
      assert.equal(h.stat('stat_rate'), '40%');
      assert.equal(h.labels()[0], '50%');
      assert.equal(h.widths()[0], '50%');
      assert.equal(h.labels()[1], '50%');

      await h.click('btn_reveal');
      assert.equal(h.toast(), '🔒 먼저 [투표 마감]을 눌러 주세요.');
      assert.equal(h.$('alert_status').textContent, '🔒 먼저 [투표 마감]을 누른 뒤 결과를 공개할 수 있어요.');
      assert.equal(h.shown('card_result'), 'none');

      await h.click('btn_close');
      assert.equal(h.toast(), '🔒 투표 마감! 이제 결과를 공개할 수 있어요.');
      assert.equal(h.$('btn_close').textContent, '🔒 마감됨');
      assert.equal(h.$('alert_status').textContent, '🔒 1번 질문 투표가 마감됐어요! [📊 결과 공개]를 눌러 최종 결과를 확인하세요.');

      await h.click('btn_opt_1');
      assert.equal(h.toast(), '🔒 투표가 마감됐어요. [📊 결과 공개]를 눌러 확인해 주세요.');
      assert.equal(h.stat('stat_total'), '2표');
      await h.sel('select_q', Q2T);
      assert.equal(h.toast(), '🔒 투표가 마감돼 질문을 바꿀 수 없어요.');
      assert.equal(h.$('select_q').value, Q1T, 'the select must snap back to the current question title');
      assert.equal(h.stat('stat_q'), '1 / 3');
      await h.click('btn_next_q');
      assert.equal(h.toast(), '🔒 투표가 마감돼 질문을 바꿀 수 없어요.');
      assert.equal(h.stat('stat_q'), '1 / 3');
      await h.click('btn_close');
      assert.equal(h.toast(), '🔒 이미 마감된 투표예요. [📊 결과 공개]를 눌러 주세요.');
      await h.type('memo_opinion', '마감 뒤 의견');
      await h.click('btn_opinion');
      assert.equal(h.toast(), '🔒 투표가 마감돼 의견은 더 받지 않아요.');
      assert.equal(h.stat('stat_opinions'), '0개');

      await h.click('btn_reveal');
      assert.equal(h.toast(), '📊 결과를 공개합니다!');
      assert.deepEqual([h.shown('card_poll'), h.shown('card_board'), h.shown('card_result')], ['none', 'none', 'shown']);
      assert.equal(h.$('txt_result_title').textContent, '🤝 동률 1위! 과학관 · 박물관 — 각 1표 (50%)');
      assert.equal(h.$('txt_result_detail').textContent, '총 투표 2표 · 참여율 40% · 의견 0개 · 익명 모드');

      await h.click('btn_opt_1');
      assert.equal(h.toast(), '🔒 이미 결과가 공개된 투표예요. [🔄 전체 초기화]로 새 투표를 열 수 있어요.');
      await h.click('btn_reveal');
      assert.equal(h.toast(), '📊 이미 결과를 공개했어요.');

      await h.click('btn_result_close');
      assert.equal(h.toast(), '결과 창을 닫았어요. [🔄 전체 초기화]로 새 투표를 열 수 있어요.');
      assert.deepEqual([h.shown('card_poll'), h.shown('card_board'), h.shown('card_result')], ['shown', 'shown', 'none']);
      assert.equal(h.$('btn_close').textContent, '🔒 마감됨');

      await h.click('btn_reset');
      assert.equal(h.stat('stat_total'), '0표');
      assert.equal(h.$('btn_close').textContent, '🔒 투표 마감');

      // named single winner reveal + result reset
      await h.toggle('switch_anon', false);
      await h.click('btn_opt_4'); // 1번 김하늘 → 도서관
      assert.equal(h.toast(), '✅ 1번 김하늘님이 도서관에 투표했어요!');
      assert.equal(h.$('txt_last_vote').textContent, '직전 투표: 1번 김하늘 → 도서관');
      assert.equal(h.$('txt_named_log').textContent, '기명 기록: 1번 김하늘→도서관 · 2번 이별→미투표 · 3번 박바다→미투표 · 4번 최고은→미투표 · 5번 정나무→미투표');
      await h.click('btn_close');
      await h.click('btn_reveal');
      assert.equal(h.$('txt_result_title').textContent, '🏆 최다 득표: 도서관 — 1표 (100%)');
      assert.equal(h.$('txt_result_detail').textContent, '총 투표 1표 · 참여율 20% · 의견 0개 · 기명 모드');
      await h.click('btn_result_reset');
      assert.equal(h.toast(), '🔄 모든 투표·의견·기록을 초기화했어요. 새 투표를 시작해 보세요!');
      assert.equal(h.stat('stat_total'), '0표');
      assert.equal(h.$('switch_anon').checked, true);
      assert.equal(h.$('badge_mode').textContent, '익명 모드');
      assert.equal(h.$('select_q').value, Q1T);
      assert.equal(h.$('select_voter').value, V1);
      assert.equal(h.$('btn_close').textContent, '🔒 투표 마감');
      assert.deepEqual([h.shown('card_poll'), h.shown('card_result')], ['shown', 'none']);
    } finally {
      w.close();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) Flutter .flutter.BDM export + Dart codegen
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 93 — CDK-R93-04: .flutter.BDM export (1106-block app) + Dart codegen', () => {
  it('CDK-R93-04a: the app uses no web-only block, and the codock toolbox keeps the UI blocks it relies on', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    const used = studio.extractWorkspaceBlockTypes(LF(spec.blocksXml));
    assert.deepEqual(used.filter((t) => webOnly.includes(t)), []);

    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((it) => it.type).filter(Boolean) : []));
    for (const mode of ['web', 'flutter']) {
      const bodockTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode));
      for (const t of ['codock_bodock_theme_mode', 'codock_set_value', 'codock_set_progress', 'codock_on_change']) {
        assert.ok(bodockTypes.includes(t), `bodock ${mode} toolbox is missing ${t}`);
      }
      assert.ok(!bodockTypes.includes('codock_net_fetch'));
      assert.ok(!bodockTypes.includes('codock_node_write_file'));
    }
  });

  it('CDK-R93-04b: compileTsToFlutterDart turns the TS (2 return-procedures + 10 void procedures incl. arg procs) into clean Flutter handlers with F8 compId-only names', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    S.flutterLogic = logic;

    for (const fn of ['voterNameOf', 'voteFor', 'moveQuestion']) {
      assert.ok(new RegExp(`dynamic ${fn}\\(dynamic \\w+\\) \\{`).test(logic.userFunctionsDart), `user function ${fn}(arg) missing`);
    }
    for (const fn of ['updateQuestion', 'refreshMode', 'refreshStats', 'refreshBoard', 'initAll', 'resetAll', 'submitOpinion', 'closePoll', 'revealResult']) {
      assert.ok(logic.userFunctionsDart.includes(`dynamic ${fn}() {`), `user function ${fn}() missing`);
    }
    // ② textarea length via text_length → dynamic .length
    assert.ok(logic.userFunctionsDart.includes('opLen = opText.length;'));
    // ③ raw-decimal setProgress + rounded percent text
    assert.ok(logic.userFunctionsDart.includes("_setProgress('prog_opt_1', _toNum(pctNow));"));
    assert.ok(logic.userFunctionsDart.includes("_safeMathRound(((topNow * 100) / totalNow), 'round')"));
    assert.ok(logic.userFunctionsDart.includes("_setProgress('prog_rate', _toNum(((votedNow * 100) / totalStudents)));"));
    // ④ math_modulo wrap
    assert.ok(logic.userFunctionsDart.includes('qIndex = (_add(_add(qIndex, step), totalQ) % totalQ);'));
    // ⑤⑥ lists_sort copy + tie loop + named log loop
    assert.ok(logic.userFunctionsDart.includes("topNow = _sortList(curCounts, listsGetSortCompare('NUMERIC', (-1)))[0];"));
    assert.ok(logic.userFunctionsDart.includes('if ((curCounts[(i - 1)] == topNow)) {'));
    assert.ok(logic.userFunctionsDart.includes("namesBuf = _add(_toText(namesBuf), ' · ');"));
    assert.ok(logic.userFunctionsDart.includes("namesBuf = <dynamic>[namesBuf, voterNameOf(i), '→', curNames[(choiceNow - 1)]].join('');"));
    assert.ok(logic.userFunctionsDart.includes("listGet") === false);
    // ⑥ duplicate guard / switch seed / close label
    assert.ok(logic.userFunctionsDart.includes('} else if ((curChoices[(curVoter - 1)] > 0)) {'));
    assert.ok(logic.userFunctionsDart.includes("_setValue('switch_anon', _toText(true));"));
    assert.ok(logic.userFunctionsDart.includes("_setText('btn_close', _toText('\\ud83d\\udd12 마감됨'));"));

    const clickIds = ['btn_opt_1', 'btn_opt_2', 'btn_opt_3', 'btn_opt_4', 'btn_opinion', 'btn_prev_q', 'btn_next_q', 'btn_close', 'btn_reveal', 'btn_result_close', 'btn_reset', 'btn_result_reset'];
    for (const id of clickIds) {
      assert.ok(logic.handlersDart.includes(`_onClick_${id}()`), `handler for ${id} must be _onClick_${id}()`);
      assert.ok(new RegExp(`case '${id}':\\n\\s+_onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(logic.handlersDart, new RegExp(`_onClick_${id}_\\d+`), `F8: ${id} handler must not carry an ordinal suffix`);
    }
    assert.ok(logic.handlersDart.includes('moveQuestion((-1));'));
    assert.ok(logic.handlersDart.includes('moveQuestion(1);'));
    assert.ok(logic.handlersDart.includes('voteFor(1);'));
    assert.ok(logic.handlersDart.includes('voteFor(4);'));
    for (const id of ['select_q', 'select_voter', 'switch_anon', 'memo_opinion']) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onChange_${id}(String _value) async {`), `change handler ${id}`);
      assert.ok(logic.handlersDart.includes(`case '${id}':\n        _onChange_${id}(value);`), `change case ${id}`);
    }
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, clickIds.length);
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onChange_[A-Za-z0-9_]+\(String _value\)/g) || []).length, 4);

    // theme.get stays null-safe (R85 wrapper)
    assert.match(logic.handlersDart, /Future<void> _onStart\(\) async \{/);
    assert.ok(logic.handlersDart.includes("_codockUnsupported('codock.theme.get')"));
    // text_length + switch onChange use the live values
    assert.ok(logic.handlersDart.includes("if ((_getValue('switch_anon') == 'true')) {"));
    assert.ok(logic.handlersDart.includes("opLen = _getValue('memo_opinion').length;"));

    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R93-04c: buildFlutterDartSource / buildFlutterStandaloneDartSource pass structural + escaping checks (Korean, quotes, $, <>, emoji) and seed the select first options', () => {
    const input = { id: spec.app.id, name: spec.app.name, projectKind: 'bodock-flutter', uiJson: spec.uiJson, tsCode: S.tsCode };
    const dartBdm = irCore.buildFlutterDartSource(input);
    const dartStandalone = irCore.buildFlutterStandaloneDartSource(input);
    S.dartBdm = dartBdm;
    S.dartStandalone = dartStandalone;
    assert.equal(dartBdm.includes('\r'), false);
    assert.equal(dartStandalone.includes('\r'), false);
    assert.notEqual(dartBdm, dartStandalone);

    const pubspec = flutterPubspec.buildFlutterStandalonePubspecYaml({
      packageName: spec.app.id,
      description: spec.app.description,
      sdkConstraint: '>=3.11.0 <4.0.0',
    });
    assert.match(pubspec, /^name: class_live_poll_board$/m);
    assert.equal(pubspec.includes('http: any'), false, 'standalone pubspec must not pull an unused http dependency');

    // Escaping of special characters in Dart literals.
    assert.ok(dartBdm.includes('상품 \\$1 쿠폰'), '$ in a label must be escaped for Dart interpolation');
    assert.equal(dartBdm.includes('상품 $1'), false, 'raw $1 would interpolate in Dart');
    assert.ok(dartBdm.includes("\\'60자\\'까지"), 'single quotes in a label must be escaped');
    assert.ok(dartBdm.includes('Q2. 점심시간 "30분" 동안 가장 하고 싶은 활동은?'), 'double quotes are plain inside a Dart single-quoted literal');
    assert.ok(dartBdm.includes('학생 번호 <1~5번> 확인'), 'angle brackets are plain text in Dart');
    assert.ok(dartBdm.includes("title: '우리 반 실시간 투표 & 설문 집계 보드'"), 'title must escape & for Dart');
    assert.ok(dartBdm.includes('상품 \\$1 쿠폰이 걸려 있어요 🎉'), 'emoji + $ in a widget label must stay intact in the Dart tree');
    assert.ok(dartBdm.includes('\\ud83d\\udd12 투표 마감!'), '🔒 logic strings must survive as valid Dart string escapes');

    // CDK-R93-01 seed: select first options only (textarea defaultValue '' is not seeded)
    const seedLine = dartBdm.split('\n').find((l) => l.includes('_inputValues = ')) || '';
    assert.equal(seedLine, "  final Map<String, String> _inputValues = <String, String>{'select_q': 'Q1. 체험학습 장소', 'select_voter': '1번 김하늘'};", 'select first options must seed _inputValues (and nothing else)');
    assert.ok(dartBdm.includes("TextField(controller: _textControllerFor('memo_opinion'), maxLines: 3,"), 'textarea renders a TextField bound to the controller map');
    assert.ok(dartBdm.includes("_switchValues['switch_anon'] ?? true"), 'switch widget reads the seeded checked state');
    assert.ok(dartBdm.includes("_progressValues['prog_opt_1'] == null ?"), 'progress widget has the static fallback');
    assert.ok(dartBdm.includes("widthFactor: (_progressValues['prog_opt_1'] ?? 0.0000).clamp(0.0, 1.0).toDouble()"));

    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      assert.match(src, /import 'dart:convert';/);
      // no timer blocks in this app → dart:async is not needed (only emitted when a timer is used)
      assert.equal(src.includes("import 'dart:async';"), false);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.match(src, /class _CodockGeneratedAppState extends State<_CodockGeneratedApp> \{/);
      assert.match(src, /Widget buildRoot\(\) => const _CodockGeneratedApp\(\);/);
      assert.match(src, /void _handleAction\(String componentId\) \{/);
      assert.match(src, /void _handleChange\(String componentId, String value\) \{/);
      assert.match(src, /Future<void> _onClick_btn_opt_1\(\) async \{/);
      assert.match(src, /Future<void> _onChange_switch_anon\(String _value\) async \{/);
      assert.match(src, /Future<void> _onChange_memo_opinion\(String _value\) async \{/);
      assert.match(src, /dynamic voteFor\(dynamic optNo\) \{/);
      assert.match(src, /int _cmpStr\(dynamic a, dynamic b\) \{/);
      assert.match(src, /dynamic _sortList\(dynamic list, dynamic compare\) \{/);
      assert.equal(src.includes('.slice('), false, `${label}: Dart has no Array.slice()`);
      assert.equal(src.includes('Flexible('), false, `${label}: Flexible is not bridged in flutter_eval 1.0.1`);

      for (const bad of [/Promise</, /async \(\)\s*:/, /codock\.ui\./, /codock\.toast\(/, /=> :/, /\bconsole\.log\(/, /codock_get_value/, /codock_bodock_theme_mode/, /listsGetSortCompare\("NUMERIC"/]) {
        assert.doesNotMatch(src, bad, `${label}: TS/JS leftover ${bad}`);
      }
      for (const bad of [/codock\.node\./, /readFile\(/, /writeFile\(/, /codock\.net\./, /fetchText\(/, /fetchJson\(/, /navigator\.clipboard/, /\bfetch\(/, /codock_npm_import/, /codock_net_/, /codock_json_pick/]) {
        assert.doesNotMatch(src, bad, `${label}: web-only API leak ${bad}`);
      }
      const stripped = src.replace(/'(?:\\.|[^'\\])*'/g, "''");
      assert.doesNotMatch(stripped, /_codockUnsupported\([^)]*\)\s*(?:\.|\[)/, `${label}: direct stub member access`);
      assert.doesNotMatch(stripped, /\bcodock\s*(?:\?\.|\.|\[)/, `${label}: raw codock namespace leaked into Dart`);

      const structure = analyzeDartStructure(src);
      assert.deepEqual(structure.errors, [], `${label}: Dart bracket/string balance errors`);
      assert.equal(structure.ok, true);
      assert.equal(structure.counts.openBrace, structure.counts.closeBrace);
      assert.equal(structure.counts.openParen, structure.counts.closeParen);
      assert.equal(structure.counts.openBracket, structure.counts.closeBracket);
    }
    assert.match(dartBdm, /import 'package:bodock_root\/bridge\.dart';/);
    assert.equal(dartStandalone.includes('package:bodock_root/'), false);
    assert.match(dartStandalone, /void main\(\) \{/);
    assert.match(dartStandalone, /class _CodockStandaloneApp extends StatelessWidget \{/);
    assert.match(dartStandalone, /String bodockCallSync\(String action, \[String payloadJson = '\{\}'\]\) \{/);
  });

  it('CDK-R93-04d: exportFlutterBdm (mock EVC compiler) produces a valid class-live-poll-board.flutter.BDM with the generated lib/main.dart intact', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\necho EVC-MOCK-ROUND93> "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf "EVC-MOCK-ROUND93" > "$2"\n', 'utf8');
      fs.chmodSync(mockCompiler, 0o755);
    }
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = mockCompiler;
    try {
      const res = await flutterExporter.exportFlutterBdm(makeFlutterProject(), outDir, { rejectEmpty: true });
      assert.equal(res.ok, true, `${res.errorCode || ''} ${res.message}`);
      assert.equal(res.target, 'flutter-bdm');
      const outPath = res.outputPath;
      assert.equal(path.basename(outPath), 'class-live-poll-board.flutter.BDM');
      assert.equal(res.sha256, sha256File(outPath));
      assert.equal(res.bytes, fs.statSync(outPath).size);

      const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
      const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
      assert.deepEqual(names, ['lib/main.dart', 'manifest.json', 'module.evc', 'ui_ir.json']);
      assert.equal(LF(await zip.file('lib/main.dart').async('string')), LF(S.dartBdm));
      assert.equal(LF(await zip.file('ui_ir.json').async('string')), LF(spec.uiJson));

      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      assert.equal(manifest.schemaVersion, 3);
      assert.equal(manifest.id, 'class-live-poll-board');
      assert.equal(manifest.kind, 'flutter');
      assert.equal(manifest.format, 'flutter.BDM');
      assert.equal(manifest.tier, 'second');
      assert.equal(manifest.entry, 'module.evc');
      assert.deepEqual(manifest.permissions, ['theme', 'toast']);
      assert.equal(manifest.compat.runtime, 'flutter_eval');
      assert.equal(manifest.compat.evcFormat, 'dart_eval-0.7');
      assert.deepEqual(bdm.validateBdmManifest(manifest), []);
      const store = bdm.validateForStorePr(manifest);
      assert.equal(store.valid, true);
      assert.equal(store.reviewPolicy, 'needs-maintainer-review');
    } finally {
      if (prevCompiler === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevCompiler;
    }
  });

  it('CDK-R93-04e: the untouched app never reaches the unsupported stub except theme.get, and the R85 guard still blocks web-only API sneaked into the TS', async () => {
    assert.equal(S.dartBdm.includes('_codockUnsupported('), true, 'theme.get is the only stub usage');
    const stubCalls = S.dartBdm.match(/_codockUnsupported\('[^']*'\)/g) || [];
    assert.deepEqual([...new Set(stubCalls)], ["_codockUnsupported('codock.theme.get')"]);
    assert.equal(S.dartBdm.includes('Flexible('), false, 'Flexible(...) is not bridged in flutter_eval 1.0.1');

    const outDir = path.join(tmpRoot, 'flutter-guard');
    fs.mkdirSync(outDir, { recursive: true });
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = path.join(outDir, 'no-such-evc-compiler');
    try {
      const tsWithWebOnly = `${S.tsCode}\ncodock.ui.onClick("btn_extra", async (): Promise<void> => {\n  await codock.node.writeFile(String('./log.txt'), String('hello'));\n});\n`;
      const compat = bdm.getFlutterExportCompatibility(tsWithWebOnly);
      assert.equal(compat.compatible, false);
      assert.ok(compat.unsupportedApis.includes('codock.node.writeFile'));
      const res = await flutterExporter.exportFlutterBdm(
        makeFlutterProject({ tsCode: tsWithWebOnly }), outDir, { rejectEmpty: true, enforceDualRuntime: false }
      );
      assert.equal(res.ok, false);
      assert.equal(res.errorCode, 'FLUTTER_INCOMPATIBLE', res.message);
      assert.equal(fs.readdirSync(outDir).filter((n) => n.endsWith('.flutter.BDM')).length, 0, 'blocked exports must not write a .BDM');
    } finally {
      if (prevCompiler === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevCompiler;
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 4) Studio mode switch stays non-destructive for the poll app
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 93 — CDK-R93-05: web → flutter → web studio switch is non-destructive for the 1106-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));

  it('CDK-R93-05a: switching keeps block ids (1106), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: S.blocksXmlRoundTrip,
      tsCode: `${S.tsCode}\n// 사용자 편집: 우리 반 투표 의견 60자 규칙 문구(전환 후에도 보존)\n`,
      dartCode: '// 사용자 메모: Flutter 탭 커스텀 메모(전환 후에도 보존)\n',
      customCss: '.cd-card { letter-spacing: 0; } /* 사용자 CSS 편집 */',
      sdkExtensions: [],
    };
    const snapshot = clone(project);
    let prefs = studio.DEFAULT_STUDIO_PREFERENCES;

    const wsBase = newWorkspaceFromXml(LF(project.blocksXml));
    const baseIds = blockIdsOf(wsBase);
    const baseTs = generateTsFromWorkspace(wsBase);
    const webToolboxBase = codockBlocks.getCodockToolbox(project.meta.projectKind, [], 'web');
    wsBase.dispose();

    const to = studio.toggleStudioMode(prefs.studioMode);
    assert.equal(to, 'flutter');
    const impact = studio.assessStudioSwitch(project.sdkExtensions, studio.extractWorkspaceBlockTypes(project.blocksXml), 'web', to);
    assert.equal(impact.hasImpact, false);
    prefs = studio.parseStudioPreferences(studio.serializeStudioPreferences({ ...prefs, studioMode: to }));
    assert.equal(prefs.studioMode, 'flutter');
    const wsFlutter = newWorkspaceFromXml(LF(project.blocksXml));
    assert.deepEqual(blockIdsOf(wsFlutter), baseIds, 'block ids lost after switching to flutter');
    assert.equal(generateTsFromWorkspace(wsFlutter), baseTs, 'TS changed after switching to flutter');
    wsFlutter.dispose();

    const back = studio.toggleStudioMode(prefs.studioMode);
    assert.equal(back, 'web');
    const impactBack = studio.assessStudioSwitch(project.sdkExtensions, studio.extractWorkspaceBlockTypes(project.blocksXml), 'flutter', back);
    assert.equal(impactBack.hasImpact, false);
    const webToolboxAfter = codockBlocks.getCodockToolbox(project.meta.projectKind, [], 'web');
    assert.deepEqual(webToolboxAfter, webToolboxBase, 'web toolbox differs after the round trip');
    const wsBack = newWorkspaceFromXml(LF(project.blocksXml));
    assert.deepEqual(blockIdsOf(wsBack), baseIds);
    assert.deepEqual(blockTypesOf(wsBack), S.blockTypes);
    assert.equal(generateTsFromWorkspace(wsBack), baseTs);
    wsBack.dispose();
    const dartAfter = irCore.buildFlutterDartSource({
      id: project.meta.id, name: project.meta.name, projectKind: 'bodock-flutter', uiJson: project.uiJson, tsCode: baseTs,
    });
    assert.equal(LF(dartAfter), LF(S.dartBdm), 'Flutter Dart differs after the round trip');
    assert.deepEqual(project, snapshot);
    assert.ok(project.tsCode.includes('사용자 편집: 우리 반 투표 의견 60자 규칙'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) CRLF safety & invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 93 — CDK-R93-06: CRLF safety & invariants', () => {
  it('CDK-R93-06a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\r in generated output', async () => {
    const fixtureRaw = fs.readFileSync(path.join(ROOT, SPEC_REL), 'utf8');
    const fixtureCrlf = fixtureRaw.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    assert.ok(fixtureCrlf.includes('\r\n'), 'fixture JSON must carry line breaks');
    const specFromCrlf = JSON.parse(fixtureCrlf);
    assert.deepEqual(specFromCrlf, spec, 'CRLF fixture JSON must parse to the identical spec');
    assert.equal(sha256Text(fixtureCrlf), sha256Text(fixtureRaw), 'LF-normalized fixture hash is CRLF-invariant');

    const crlfXml = LF(spec.blocksXml)
      .replace(/<block\b/g, '\n<block')
      .replace(/<\/block>/g, '</block>\n')
      .replace(/\n/g, '\r\n');
    assert.ok(crlfXml.includes('\r\n'), 'blocks XML must have tag breaks to convert');
    const wsCrlf = newWorkspaceFromXml(crlfXml);
    let tsCrlf;
    try {
      assert.equal(wsCrlf.getAllBlocks(false).length, 1106);
      tsCrlf = generateTsFromWorkspace(wsCrlf);
    } finally {
      wsCrlf.dispose();
    }
    assert.equal(tsCrlf.includes('\r'), false, 'Blockly codegen must stay LF on a CRLF workspace');
    assert.equal(LF(tsCrlf), LF(S.tsCode), 'CRLF blocks XML must generate the same TS');

    const crlfUi = JSON.stringify(JSON.parse(spec.uiJson), null, 2).replace(/\n/g, '\r\n');
    assert.ok(crlfUi.includes('\r\n'));
    assert.deepEqual(JSON.parse(crlfUi), JSON.parse(spec.uiJson));
    const dartCrlf = irCore.buildFlutterDartSource({
      id: spec.app.id, name: spec.app.name, projectKind: 'bodock-flutter', uiJson: crlfUi, tsCode: LF(S.tsCode),
    });
    assert.equal(dartCrlf.includes('\r'), false);
    assert.equal(LF(dartCrlf), LF(S.dartBdm), 'CRLF uiJson must build the same Dart');

    assert.equal(sha256Text(readTextLf(SPEC_REL)), 'c5655d6b988727eeb8857e26cd1c6e17344c4c9c5dd40851d162ca13d234a7b9');
  });

  it('CDK-R93-06b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R93-touched files', () => {
    const files = [TEST_REL, path.join('sdk', 'flutter-logic-codegen.ts'), path.join('sdk', 'ir-core.ts')];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
      if (rel === TEST_REL) continue;
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel}: eval(`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel}: new Function(`);
      // ir-core.ts has a pre-existing intentional `} catch {}` (round 35 audit); the empty-catch rule stays on the codegen file changed here.
      if (rel.endsWith('flutter-logic-codegen.ts')) {
        assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel}: empty catch`);
      }
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 6) CDK-R93-01 regression guards — form initial value seed (input/textarea defaultValue + select first option)
// ─────────────────────────────────────────────────────────────────────────────────────────────
const R88B_GET_VALUE =
  "  String _getValue(String id) {\n" +
  "    if (_inputValues.containsKey(id)) return _inputValues[id] ?? '';\n" +
  "    if (_switchValues.containsKey(id)) return (_switchValues[id] ?? false).toString();\n" +
  "    return '';\n" +
  '  }';
const LEGACY_INPUT_VALUES_FIELD = '  final Map<String, String> _inputValues = {};';

describe('Round 93 — CDK-R93-01: form initial value parity (input/textarea defaultValue + select first option seeded into Flutter _inputValues)', () => {
  it('CDK-R93-01a: the Web runtime reads el.value — prefilled defaultValue and the first select option', async () => {
    const dom = await bootInlineWeb(buildInlinedWebHtml(SEED_UI, SEED_TS));
    const w = dom.window;
    try {
      assert.equal(w.eval("codock.ui.getValue('inp_note')"), '기본 입력', 'input defaultValue is el.value on the Web');
      assert.equal(w.eval("codock.ui.getValue('memo_note')"), '기본 의견', 'textarea defaultValue is el.value on the Web');
      assert.equal(w.eval("codock.ui.getValue('sel_grade')"), '1학년', 'untouched <select> reports its first option on the Web');
      assert.equal(w.document.getElementById('out').textContent, '기본 입력|기본 의견|1학년', 'onStart composite read');
      // typing / choosing overrides the DOM value exactly like _handleChange does on Flutter
      w.document.getElementById('inp_note').value = '새 이름';
      w.document.getElementById('btn_read').click();
      await flush();
      assert.equal(w.document.getElementById('out').textContent, '새 이름|기본 의견|1학년');
    } finally {
      w.close();
    }
  });

  it('CDK-R93-01b: buildFlutterDartSource seeds _inputValues with defaultValue + select first option (escaped) and leaves _getValue/_getText untouched', () => {
    const dart = irCore.buildFlutterDartSource(flutterInput(SEED_UI, SEED_TS));
    assert.ok(
      dart.includes("  final Map<String, String> _inputValues = <String, String>{'inp_note': '기본 입력', 'memo_note': '기본 의견', 'sel_grade': '1학년'};"),
      'the seeded _inputValues field is missing'
    );
    assert.equal(dart.includes(LEGACY_INPUT_VALUES_FIELD), false, 'seeded apps must not also emit the empty field');
    // _getValue is the legacy R88b helper: the live _inputValues map check answers first
    assert.ok(dart.includes(R88B_GET_VALUE), '_getValue must stay the legible live-map helper');
    assert.equal(dart.includes("if (id == 'inp_note')"), false, 'no per-id seed lines are needed (input textContent stays empty on Web)');
    assert.equal(dart.includes("if (id == 'memo_note') return _stateText"), false, 'textarea getText seed must not be added');
    // The TextField still binds through the untouched _textControllerFor helper (controller starts from the seed)
    assert.ok(dart.includes("TextEditingController _textControllerFor(String id) {\n    final existing = _textControllers[id];\n    if (existing != null) return existing;\n    final created = TextEditingController(text: _inputValues[id] ?? '');\n    _textControllers[id] = created;\n    return created;\n  }"));
    assert.ok(dart.includes("TextField(controller: _textControllerFor('inp_note'),"));
    assert.ok(dart.includes("TextField(controller: _textControllerFor('memo_note'), maxLines: 3,"));
    // standalone shares the same seed path
    const standalone = irCore.buildFlutterStandaloneDartSource(flutterInput(SEED_UI, SEED_TS));
    assert.ok(standalone.includes("final Map<String, String> _inputValues = <String, String>{'inp_note': '기본 입력', 'memo_note': '기본 의견', 'sel_grade': '1학년'};"));
  });

  it('CDK-R93-01c: seeding is emitted only when a non-empty initial exists (legacy `_inputValues = {}` and helper bytes preserved)', () => {
    // 1) compileTsToFlutterDart without / with empty formInitial → legacy empty field
    const plainTs = "codock.ui.onStart(() => { codock.ui.setText('out', codock.ui.getValue('inp_a') + codock.ui.getValue('sel_a')); });";
    const noSeed = flutterLogic.compileTsToFlutterDart(plainTs);
    assert.ok(noSeed.stateFieldsDart.includes(LEGACY_INPUT_VALUES_FIELD));
    assert.equal(noSeed.stateFieldsDart.includes('<String, String>{'), false);
    const emptySeed = flutterLogic.compileTsToFlutterDart(plainTs, { switchInitial: {}, textInitial: {}, statInitial: {}, formInitial: {} });
    assert.equal(emptySeed.stateFieldsDart, noSeed.stateFieldsDart);
    const oldSeedShape = flutterLogic.compileTsToFlutterDart(plainTs, { switchInitial: {}, textInitial: {}, statInitial: {} });
    assert.equal(oldSeedShape.stateFieldsDart, noSeed.stateFieldsDart, 'callers without formInitial keep the exact legacy field');

    // 2) explicit formInitial → seeded (sorted keys, escaped)
    const seeded = flutterLogic.compileTsToFlutterDart(plainTs, { formInitial: { sel_a: '첫째', inp_a: '기본값' } });
    assert.ok(seeded.stateFieldsDart.includes("  final Map<String, String> _inputValues = <String, String>{'inp_a': '기본값', 'sel_a': '첫째'};"));

    // 3) UI with only empty defaultValue / blank select options → nothing to seed → legacy bytes
    const emptyFormUi = {
      ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page_root' }, nodes: ['inp_a', 'sel_a', 'memo_a', 'out'] },
      inp_a: { type: { resolvedName: 'CodockInput' }, props: { compId: 'inp_a', placeholder: '메모', defaultValue: '' }, nodes: [] },
      sel_a: { type: { resolvedName: 'CodockSelect' }, props: { compId: 'sel_a', options: '  ,  ' }, nodes: [] },
      memo_a: { type: { resolvedName: 'CodockTextarea' }, props: { compId: 'memo_a', placeholder: '메모', rows: 3, defaultValue: '' }, nodes: [] },
      out: { type: { resolvedName: 'CodockText' }, props: { compId: 'out', text: '-' }, nodes: [] },
    };
    const emptyDart = irCore.buildFlutterDartSource(flutterInput(emptyFormUi, plainTs));
    assert.ok(emptyDart.includes(LEGACY_INPUT_VALUES_FIELD));
    assert.equal(emptyDart.includes('<String, String>{'), false);

    // 4) R90 U3 fixture (switch + leaf text, input defaultValue '기본') still keeps every R90 seed line intact
    const r90Ui = {
      ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page' }, nodes: ['sw_on', 'txt_hello', 'inp_name'] },
      sw_on: { type: { resolvedName: 'CodockSwitch' }, props: { compId: 'sw_on', label: '켜짐', checked: true }, nodes: [] },
      txt_hello: { type: { resolvedName: 'CodockText' }, props: { compId: 'txt_hello', text: "안녕 '세상' $1" }, nodes: [] },
      inp_name: { type: { resolvedName: 'CodockInput' }, props: { compId: 'inp_name', placeholder: '이름', defaultValue: '기본' }, nodes: [] },
    };
    const r90Ts = "codock.ui.onStart(() => { codock.ui.setText('txt_hello', codock.ui.getValue('sw_on') + codock.ui.getValue('inp_name') + codock.ui.getText('txt_hello')); });";
    const r90Dart = irCore.buildFlutterDartSource(flutterInput(r90Ui, r90Ts));
    assert.ok(r90Dart.includes("if (id == 'sw_on') return 'true';"), 'R90 switch seed must stay');
    assert.ok(r90Dart.includes("if (id == 'txt_hello') return _stateText[id] ?? '안녕 \\'세상\\' \\$1';"), 'R90 getText seed must stay');
    assert.equal(r90Dart.includes("if (id == 'inp_name')"), false, 'R90-01c: input textContent stays empty on Web → no per-id getText seed');
    assert.ok(r90Dart.includes("  final Map<String, String> _inputValues = <String, String>{'inp_name': '기본'};"), 'R93: input defaultValue is seeded in the map instead');
  });

  it('CDK-R93-01d: the poll app itself carries only its CodockSelect first-option seeds (empty textarea defaultValue stays out)', () => {
    const seedLine = S.dartBdm.split('\n').find((l) => l.includes('_inputValues = ')) || '';
    assert.equal(seedLine, "  final Map<String, String> _inputValues = <String, String>{'select_q': 'Q1. 체험학습 장소', 'select_voter': '1번 김하늘'};");
    assert.equal(seedLine.includes('memo_opinion'), false);
    assert.equal(seedLine.includes('switch_anon'), false, 'switches keep their own _switchValues seed (R90 U3)');
    assert.ok(S.dartBdm.includes("if (id == 'switch_anon') return 'true';"));
  });

  it('CDK-R93-01e: defaultValue escaping — quotes, $, backslash, newline and double quotes are escaped like other Dart literals', () => {
    const defaultValue = "O'Reilly $5 \\ \"x\"\nline2";
    const escUi = {
      ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page_root' }, nodes: ['inp_q'] },
      inp_q: { type: { resolvedName: 'CodockInput' }, props: { compId: 'inp_q', placeholder: 'q', defaultValue }, nodes: [] },
    };
    const escTs = "codock.ui.onStart(() => { codock.ui.setText('o', codock.ui.getValue('inp_q')); });";
    const dart = irCore.buildFlutterDartSource(flutterInput(escUi, escTs));
    const expectedLine = String.raw`  final Map<String, String> _inputValues = <String, String>{'inp_q': 'O\'Reilly \$5 \\ "x"\nline2'};`;
    assert.ok(dart.includes(expectedLine), `escaped seed line missing:\n${dart.split('\n').find((l) => l.includes('_inputValues = '))}`);
    const rawDollars = (dart.match(/\$5/g) || []).length;
    const escDollars = (dart.match(/\\\$5/g) || []).length;
    assert.equal(rawDollars, escDollars, 'every $5 must be escaped in a Dart string literal');
    assert.ok(escDollars >= 1);
    // compileTsToFlutterDart also escapes id and value
    const direct = flutterLogic.compileTsToFlutterDart(escTs, { formInitial: { "in'p": "A'B$C" } });
    assert.ok(direct.stateFieldsDart.includes(String.raw`{'in\'p': 'A\'B\$C'}`));
  });
});
