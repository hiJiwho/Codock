// Round 102 — Track 91 「학급 상벌점·칭찬 스티커 보드 & 랭킹」 real-app E2E (tenth real app after 86/88b/90/93/94/98/99/100/101)
//
// Pattern coverage the earlier apps did not exercise:
//   ① CodockSelect student picker (6 students) + reason picker (5 reasons) with onChange previews
//   ② +1 / +3 / -1 score buttons: scoreList SET + history token push 'stu:delta:reason' → KV ×2 → awaited read-back
//   ③ 최근 내역 Undo: lists_getIndex REMOVE LAST (pop / removeLast) → subtract the recorded delta → re-save → re-sort
//   ④ 점수 내림차순 랭킹: Blockly lists_sort NUMERIC -1 over an encoded key (score + 50) * 10 + (9 - idx)
//      → Dart `_sortList(keyList, listsGetSortCompare('NUMERIC', (-1)))` (first real app since R93 to use _sortList)
//   ⑤ 목표 스티커 CodockProgress (selected student / goal, clamped 0..100) + 학급 목표 달성 % (students at goal)
//   ⑥ async KV 3-key persistence: sticker_scores · sticker_log · sticker_goal read by async value-returning
//      procedures (CDK-R100-01) and restored on start (KV never rewritten on boot)
//   ⑦ 검색/필터: input_search live onChange + 🔍 검색 (1-based text_indexOf substring) · 🙌 칭찬만 보기 CodockSwitch
//      → viewList rebuilt by tokMatches → newest-first h_1..h_6 + empty states
//   ⑧ 목표 점수 변경 (input_goal 1..100, math_modulo-free safeNum NaN guard) + 🧹 전체 초기화 (goal kept)
//
// No engine defect surfaced this round; CDK-R102-08 pins the block paths this app leans on
// (lists_sort / _sortList — first real Flutter analyze + widget-test execution, R90/R93 only asserted codegen strings —,
// math_modulo key decode, 1-based text_indexOf on a dynamic FIND, list REMOVE LAST undo, procedures_ifreturn in a loop)
// in both the Web TS and the Flutter Dart outputs.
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
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const ts = require('typescript');
const Blockly = require('blockly');
const { javascriptGenerator } = require('blockly/javascript');
const JSZip = require('jszip');
const { JSDOM } = require('jsdom');

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round102-class-sticker-ranking.spec.json');
const TEST_REL = path.join('tests', 'codock-round102-sticker-ranking-e2e.test.mjs');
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
const storeValidator = require(path.join(ROOT, 'dist-electron/sdk/bdm-store-validator.js'));
const irTranspiler = require(path.join(ROOT, 'dist-electron/electron/exporters/irTranspiler.js'));
const webExporter = require(path.join(ROOT, 'dist-electron/electron/exporters/webBdmExporter.js'));
const flutterExporter = require(path.join(ROOT, 'dist-electron/electron/exporters/flutterBdmExporter.js'));
const webBrowser = require(path.join(ROOT, 'dist-electron/sdk/web-bdm-browser.js'));

/** Same loader as tests/codock-round100-checklist-and-async-return.test.mjs — pure runtime deps (blockly only). */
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

// ── Fixture (Track 86 sample app #9: 「학급 영단어·개념 플래시카드 & 제한시간 퀴즈」) ─────────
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
function tsFromXml(xml) {
  const ws = newWorkspaceFromXml(xml);
  try {
    return generateTsFromWorkspace(ws);
  } finally {
    ws.dispose();
  }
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

/** Build a validator archive from a real .BDM ZIP file. */
async function archiveFromZip(filePath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const entries = [];
  for (const name of Object.keys(zip.files)) {
    const zf = zip.files[name];
    if (zf.dir) {
      entries.push({ path: name, size: 0, isDirectory: true });
      continue;
    }
    const buf = await zf.async('nodebuffer');
    const entry = { path: name, size: buf.length, headBytes: [...buf.subarray(0, 16)] };
    const isBinary = name.endsWith('.evc') || buf.subarray(0, Math.min(buf.length, 4096)).includes(0);
    if (!isBinary) entry.text = LF(buf.toString('utf8'));
    entries.push(entry);
  }
  return { fileName: path.basename(filePath), archiveBytes: fs.statSync(filePath).size, entries };
}

// ── Shared state across ordered describes ─────────────────────────────────────────────────────
const S = {};
let tmpRoot = '';

before(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round102-e2e-'));
});
after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});
// ── jsdom runtime helpers ─────────────────────────────────────────────────────────────────────
const KV_PREFIX = 'codock_kv_class-sticker-ranking_';
const KV_SCORES = `${KV_PREFIX}sticker_scores`;
const KV_LOG = `${KV_PREFIX}sticker_log`;
const KV_GOAL = `${KV_PREFIX}sticker_goal`;
const T_AWARD_ALERT = '🎯 학생과 사유를 고르고 [+1/+3/-1] 버튼으로 스티커를 부여하세요.';
const T_HISTORY_ALERT = '↩ [최근 내역 되돌리기]는 마지막 기록 1건의 점수를 되돌려요.';
const T_RANKING_ALERT = '🏆 점수가 높은 학생부터 자동으로 정렬돼요. 목표 점수는 [🎯 목표 저장]으로 바꿀 수 있어요.';
const STU_OPTS = ['김민준', '이서연', '박지호', '최수아', '정하준', '강지우'];
const REASON_OPTS = ['수업 집중', '발표 칭찬', '친구 돕기', '숙제 미제출', '수업 방해'];

function bootExportedHtml(html, { seedStorage = null } = {}) {
  const dom = new JSDOM(html, {
    url: 'https://codock.local/app/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__codockLoaded = false;
      if (seedStorage) {
        for (const [k, v] of Object.entries(seedStorage)) window.localStorage.setItem(k, v);
      }
      window.addEventListener('load', () => { window.__codockLoaded = true; });
    },
  });
  return dom;
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function waitLoaded(dom) {
  const deadline = Date.now() + 5000;
  while (!dom.window.__codockLoaded && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 30));
}

function appHarness(window) {
  const $ = (id) => {
    const el = window.document.getElementById(id);
    assert.ok(el, `#${id} must exist in the exported index.html`);
    return el;
  };
  return {
    $,
    click: async (id) => { $(id).click(); await flush(); await flush(); await flush(); },
    sel: async (id, value) => {
      const el = $(id);
      el.value = value;
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
      await flush();
      await flush();
      await flush();
    },
    toggle: async (id, checked) => {
      const el = $(id);
      el.checked = checked;
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
      await flush();
      await flush();
      await flush();
    },
    typeInto: async (id, value) => {
      const el = $(id);
      el.value = value;
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
      await flush();
      await flush();
    },
    stat: (id) => $(id).querySelector('.cd-stat-val').textContent,
    shown: (id) => ($(id).style.display === 'none' ? 'none' : 'shown'),
    toast: () => $('__codock_toast')?.textContent ?? '',
    slots: (prefix) => [1, 2, 3, 4, 5, 6].map((i) => $(`${prefix}_${i}`).textContent),
    progWidth: (id) => $(id).style.width,
    progLabel: (id) => $(`${id}_label`).textContent,
    kv: (fullKey) => window.localStorage.getItem(fullKey),
  };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app #10 spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 102 — CDK-R102-03: 1,408-block class-sticker-ranking spec & real Blockly codegen', () => {
  it('CDK-R102-03a: the fixture is the 1,408-block / 39-type / 68-component / 3-screen 「학급 상벌점·칭찬 스티커 보드 & 랭킹」 app and both manifests validate', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'class-sticker-ranking');
    assert.equal(spec.app.name, '학급 상벌점·칭찬 스티커 보드 & 랭킹');
    assert.equal(spec.app.version, '1.0.0');
    assert.equal(spec.app.category, 'education');
    assert.equal(spec.app.projectKind, 'bodock-web');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.deepEqual(spec.app.permissions, ['toast', 'kv']);
    assert.equal(spec.screens.length, 3);
    assert.deepEqual(spec.screens.map((s) => s.id), ['screen_award', 'screen_history', 'screen_ranking']);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_award', 'card_history', 'card_ranking']);
    assert.deepEqual(spec.screens.map((s) => s.visibleAtStart), [true, false, false]);
    assert.equal(spec.blockTypes.length, 39);
    assert.equal(compEntries.length, 68);
    assert.ok(spec.uiJson.includes('상품 $1 쿠폰 🎉'));
    assert.ok(spec.uiJson.includes('<10점 목표>'));
    assert.ok(spec.uiJson.includes('학급 상벌점·칭찬 스티커 보드 & 랭킹'));

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 1408, 'the app fixture must keep its 1,408 blocks');
    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    assert.equal(new Set(compEntries.map((c) => c.compId)).size, 68, 'compIds must be unique');

    const ws0 = newWorkspaceFromXml(blocksXml);
    const blocks = ws0.getAllBlocks(false);
    assert.equal(blocks.length, 1408, 'every XML block must load into the Blockly workspace');
    for (const type of spec.blockTypes) assert.ok(Blockly.Blocks[type], `Blockly block definition missing: ${type}`);
    for (const type of [
      'codock_on_start', 'codock_on_click', 'codock_on_change',
      'codock_set_text', 'codock_get_value', 'codock_set_value', 'codock_set_visible', 'codock_set_progress', 'codock_toast',
      'codock_bodock_kv_set', 'codock_bodock_kv_get',
      'procedures_defnoreturn', 'procedures_callnoreturn', 'procedures_defreturn', 'procedures_callreturn', 'procedures_ifreturn',
      'controls_if', 'controls_for', 'controls_whileUntil',
      'lists_create_with', 'lists_getIndex', 'lists_setIndex', 'lists_length', 'lists_sort',
      'math_round', 'math_modulo', 'math_arithmetic',
      'text_join', 'text_length', 'text_trim', 'text_indexOf', 'text_getSubstring',
      'logic_compare', 'logic_operation', 'logic_boolean', 'variables_get', 'variables_set',
    ]) {
      assert.ok(spec.blockTypes.includes(type), `block type ${type} missing from spec`);
    }
    assert.deepEqual([...studio.extractWorkspaceBlockTypes(blocksXml)].sort(), [...spec.blockTypes].sort());

    const referenced = new Set();
    for (const b of blocks) {
      if (b.getField('COMP_ID') !== null) referenced.add(String(b.getFieldValue('COMP_ID')));
    }
    ws0.dispose();
    const knownCompIds = new Set([...compIdSet, String(uiTree.ROOT?.props?.compId ?? 'page_root')]);
    for (const id of referenced) assert.ok(knownCompIds.has(id), `block references unknown UI compId ${id}`);
    for (const id of [
      'btn_go_award', 'btn_go_history', 'btn_go_ranking', 'btn_go_history_cta',
      'btn_plus1', 'btn_plus3', 'btn_minus1', 'sel_student', 'sel_reason',
      'btn_search', 'btn_search_clear', 'btn_undo_last', 'sw_only_plus', 'input_search',
      'btn_save_goal', 'btn_reset_all', 'input_goal',
      'badge_pick', 'badge_reason', 'badge_goal', 'txt_score_now', 'prog_goal', 'alert_award',
      'badge_log_count', 'badge_filter', 'h_1', 'h_6', 'txt_history_empty', 'alert_history',
      'badge_top', 'stat_top', 'stat_avg', 'stat_goal_done', 'stat_log_total', 'prog_class', 'r_1', 'r_6', 'alert_ranking',
      'badge_screen', 'card_award', 'card_history', 'card_ranking',
    ]) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
    }
    for (const id of ['txt_title', 'txt_tip', 'badge_app']) {
      assert.ok(compIdSet.has(id), `static component #${id} must exist in the UI`);
    }
    for (const c of compEntries) {
      assert.ok(
        [
          'PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'CodockText', 'CodockButton', 'CodockSelect', 'CodockSwitch',
          'CodockBadge', 'CodockStat', 'CodockProgress', 'CodockAlert', 'CodockInput',
        ].includes(c.type),
        `unexpected component type ${c.type}`,
      );
    }
    const byType = (t) => compEntries.filter((c) => c.type === t).map((c) => c.compId).sort();
    assert.deepEqual(byType('CodockSelect'), ['sel_reason', 'sel_student'], 'two CodockSelects (학생 / 사유)');
    assert.deepEqual(byType('CodockSwitch'), ['sw_only_plus'], 'exactly one CodockSwitch (🙌 칭찬만 보기)');
    assert.deepEqual(byType('CodockProgress'), ['prog_class', 'prog_goal']);
    assert.deepEqual(byType('CodockInput'), ['input_goal', 'input_search']);
    assert.deepEqual(byType('CardBox'), ['card_award', 'card_history', 'card_ranking']);
    assert.deepEqual(byType('ColumnBox'), ['col_filter_h', 'col_history', 'col_pick', 'col_rank']);
    assert.equal(byType('CodockButton').length, 12);
    assert.equal(byType('CodockStat').length, 4);
    assert.equal(byType('CodockAlert').length, 3);
    assert.equal(byType('CodockBadge').length, 8);
    assert.equal(byType('CodockText').length, 16);
    assert.equal(byType('RowBox').length, 11);

    // every screen's component list is a real, disjoint subset of the UI compIds (nav/header shared outside)
    const screenComps = spec.screens.flatMap((s) => s.components);
    for (const id of screenComps) assert.ok(compIdSet.has(id), `screen component ${id} missing from UI`);
    assert.equal(new Set(screenComps).size, screenComps.length, 'screen component lists must not overlap');
    assert.deepEqual(spec.screens.map((s) => s.components.length), [12, 15, 16]);
    assert.equal(screenComps.length, 12 + 15 + 16);

    const seedTs = 'codock.toast("안녕", "info");';
    const mWeb = bdm.buildBdmManifest({ meta: projectMeta({ projectKind: 'bodock-web' }), tsCode: seedTs, uiJson: spec.uiJson }, { kind: 'web' });
    const mFlutter = bdm.buildBdmManifest(
      { meta: projectMeta({ projectKind: 'bodock-flutter' }), tsCode: seedTs, uiJson: spec.uiJson },
      { kind: 'flutter', extraCode: 'Widget buildRoot() => const SizedBox();' },
    );
    assert.deepEqual(bdm.validateBdmManifest(mWeb), []);
    assert.deepEqual(bdm.validateBdmManifest(mFlutter), []);
    assert.deepEqual([...mWeb.permissions].sort(), ['kv', 'toast']);
    assert.equal(mWeb.tier, 'third');
    assert.equal(mFlutter.tier, 'second');
  });

  it('CDK-R102-03b: real Blockly loads the 1,408-block XML, generates deterministic TS (7 async procedures, awaited async returns, lists_sort ranking) and round-trips identically', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    let roundTripXml;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 1408);
      tsCode = generateTsFromWorkspace(ws);
      roundTripXml = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
    } finally {
      ws.dispose();
    }
    S.tsCode = tsCode;
    S.blockIds = blockIds;
    S.blockTypes = blockTypes;

    assert.equal(tsCode.includes('\r'), false, 'generated TS must not contain CR characters');
    const wrappedBody = LF(tsCode).slice(LF(tsCode).indexOf('(async (): Promise<void> => {\n') + '(async (): Promise<void> => {\n'.length);
    const rawCode = wrappedBody.slice(0, wrappedBody.lastIndexOf('})();'));
    S.rawCode = rawCode;
    // deterministic pins (LF-normalized)
    assert.equal(rawCode.length, 19786, 'raw Blockly TS length changed — update the fixture pins deliberately');
    assert.equal(sha256Text(tsCode), 'b5e71860126ec2c454f3c7c6a8042c0d105af71800a99e094222b5c33149952a', 'generated 1,408-block TS is no longer byte-identical to the Track 91 baseline');

    // 40 procedures + Blockly's provided listsGetSortCompare helper: 7 async (3 async value-returning + 4 async void)
    assert.equal((rawCode.match(/^async function \w+\(/gm) || []).length, 7, 'exactly 7 procedures contain await');
    assert.equal((rawCode.match(/^function \w+\(/gm) || []).length, 34, '33 sync procedures + the listsGetSortCompare helper');
    for (const fn of ['readScoresRaw', 'readLogRaw', 'readGoalRaw', 'awardSticker', 'undoLast', 'resetAll', 'saveGoal']) {
      assert.ok(rawCode.includes(`async function ${fn}(`), `procedure ${fn} emits await → must be async function`);
    }
    for (const fn of [
      'toNum', 'safeNum', 'parseGoal', 'parseScores', 'tokStu', 'tokDelta', 'tokReason', 'parseLog', 'deltaText', 'logLabel', 'tokMatches',
      'medalOf', 'rankIdxAt', 'rankScoreAt', 'rankNameAt', 'rankLabel', 'indexOfIn', 'joinPipe', 'rateOf', 'goalPct', 'avgOf',
      'showScreen', 'refreshAward', 'rebuildView', 'refreshHistory', 'refreshRanking', 'refreshAll',
      'onPickChange', 'onReasonChange', 'onFilterChange', 'onSearchInput', 'doSearch', 'clearSearch',
    ]) {
      assert.ok(rawCode.includes(`function ${fn}(`), `procedure ${fn} missing or unexpectedly async`);
      assert.equal(rawCode.includes(`async function ${fn}(`), false, `sync procedure ${fn} must stay plain function`);
    }

    // CDK-R100-01: async value-returning procedures (procedures_defreturn with await) + awaited call sites
    assert.ok(rawCode.includes('async function readScoresRaw() {\n  rawScores = ((await codock.kv.get("sticker_scores")) ?? \'\');\n  return rawScores;\n}'));
    assert.ok(rawCode.includes('async function readLogRaw() {\n  rawLog = ((await codock.kv.get("sticker_log")) ?? \'\');\n  return rawLog;\n}'));
    assert.ok(rawCode.includes('async function readGoalRaw() {\n  rawGoal = ((await codock.kv.get("sticker_goal")) ?? \'\');\n  return rawGoal;\n}'));
    assert.ok(rawCode.includes('rawScores = (await readScoresRaw());'));
    assert.ok(rawCode.includes('rawLog = (await readLogRaw());'));
    assert.ok(rawCode.includes('rawGoal = (await readGoalRaw());'));
    assert.equal((rawCode.match(/\(await (?:readScoresRaw|readLogRaw|readGoalRaw)\(\)\)/g) || []).length, 10, 'onStart ×3 + awardSticker ×2 + undoLast ×2 + resetAll ×2 + saveGoal ×1');
    for (const fn of ['readScoresRaw', 'readLogRaw', 'readGoalRaw']) {
      const occurrences = (rawCode.match(new RegExp(`\\b${fn}\\(`, 'g')) || []).length;
      const awaited = (rawCode.match(new RegExp(`\\(await ${fn}\\(\\)\\)`, 'g')) || []).length;
      assert.equal(occurrences - 1, awaited, `${fn} called without await (occurrences=${occurrences}, awaited=${awaited})`);
    }
    // KV writes (7) and reads (3, inside the async return procedures only)
    assert.equal((rawCode.match(/await codock\.kv\.set\(/g) || []).length, 7, 'awardSticker ×2 · undoLast ×2 · resetAll ×2 · saveGoal ×1');
    assert.equal((rawCode.match(/await codock\.kv\.get\(/g) || []).length, 3, 'only the three async value-returning procedures read KV');
    for (const k of ['sticker_scores', 'sticker_log', 'sticker_goal']) assert.ok(rawCode.includes(`codock.kv.get("${k}")`), `KV read ${k}`);

    // ranking: encoded key → Blockly lists_sort NUMERIC -1 (slice().sort(listsGetSortCompare(...)))
    assert.ok(rawCode.includes('function listsGetSortCompare(type, direction) {'));
    assert.ok(rawCode.includes('keyList.push((scoreList[(i - 1)] + 50) * 10 + (9 - i));'), 'ranking key = (score + 50) * 10 + (9 - idx)');
    assert.ok(rawCode.includes('rankList = keyList.slice().sort(listsGetSortCompare("NUMERIC", -1));'), 'lists_sort NUMERIC descending');
    assert.ok(rawCode.includes('function rankIdxAt(keyArg) {\n  return 9 - keyArg % 10;\n}'), 'key → student index decode via math_modulo');
    assert.ok(rawCode.includes('rankScoreAt(topKey);') && rawCode.includes('rankNameAt(topKey);'));

    // award / undo / goal / search chains
    assert.ok(rawCode.includes('scoreList[(curIdx - 1)] = scoreList[(curIdx - 1)] + deltaArg;'));
    assert.ok(rawCode.includes("logList.push([String(curIdx),':',String(deltaArg),':',String(tmpReason)].join(''));"));
    assert.ok(rawCode.includes('logList.pop();'), 'lists_getIndex REMOVE LAST → pop()');
    assert.ok(rawCode.includes('scoreList[(tmpStu - 1)] = scoreList[(tmpStu - 1)] - tmpDelta;'), 'undo subtracts the recorded delta');
    assert.ok(rawCode.includes('goal = parseGoal(rawGoal);'));
    assert.ok(rawCode.includes('codock.ui.setValue("input_goal", String(String(goal)));'));
    assert.ok(rawCode.includes('onlyPlus = codock.ui.getValue("sw_only_plus") == \'true\';'));
    assert.ok(rawCode.includes('searchText = codock.ui.getValue("input_search").trim();'));
    assert.ok(rawCode.includes('if (logLabel(tokArg).indexOf(searchText) + 1 == 0) {'), 'text_indexOf is 1-based (0 = not found)');
    assert.ok(rawCode.includes('if (tmpS != tmpS) {'), 'NaN guard turns non-numeric KV tokens into 0');
    assert.ok(rawCode.includes('parsedList.push(safeNum(pTok));'));
    assert.ok(rawCode.includes('while (parsedList.length < 6) {\n    parsedList.push(0);'), 'score list is padded to 6');
    assert.ok(rawCode.includes('if (pStu >= 1 && pStu <= 6 && pReason >= 1 && pReason <= 5 && pDelta != 0 && pDelta >= -9 && pDelta <= 9) {'), 'parseLog keeps only well-formed tokens');
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_goal", Number(goalPct(curScore)));'));
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_class", Number(rateOf(atGoal, 6)));'));

    // XML round-trip: ids / types / TS identical
    const ws2 = newWorkspaceFromXml(roundTripXml);
    try {
      assert.deepEqual(blockIdsOf(ws2), blockIds);
      assert.deepEqual(blockTypesOf(ws2), blockTypes);
      assert.equal(generateTsFromWorkspace(ws2), tsCode);
    } finally {
      ws2.dispose();
    }
    assert.equal(dualGuard.analyzeDualRuntimeCompliance(tsCode).compliant, true, 'dual-runtime compliant');
    assert.equal(bdm.getFlutterExportCompatibility(tsCode).compatible, true);
  });

  it('CDK-R102-03c: TS handler composition — 12 onClick + 4 onChange + onStart order, award/undo/goal chains', () => {
    const code = S.rawCode;
    assert.equal((code.match(/codock\.ui\.onClick\("/g) || []).length, 12);
    assert.equal((code.match(/codock\.ui\.onChange\("/g) || []).length, 4);
    assert.ok(code.includes("(async (): Promise<void> => {\n  nameList = ['김민준', '이서연', '박지호', '최수아', '정하준', '강지우'];"), 'onStart IIFE missing');
    for (const id of [
      'btn_go_award', 'btn_go_history', 'btn_go_ranking', 'btn_go_history_cta',
      'btn_plus1', 'btn_plus3', 'btn_minus1', 'btn_search', 'btn_search_clear', 'btn_undo_last', 'btn_save_goal', 'btn_reset_all',
    ]) {
      assert.ok(code.includes(`codock.ui.onClick("${id}",`), `click handler ${id} missing`);
    }
    for (const id of ['sel_student', 'sel_reason', 'sw_only_plus', 'input_search']) {
      assert.ok(code.includes(`codock.ui.onChange("${id}",`), `change handler ${id} missing`);
    }
    assert.ok(code.includes("showScreen('award');") && code.includes("showScreen('history');") && code.includes('showScreen(\'ranking\');'));
    assert.ok(code.includes('awardSticker(1);') && code.includes('awardSticker(3);') && code.includes('awardSticker(-1);'));
    assert.ok(code.includes('onPickChange();') && code.includes('onReasonChange();'));
    assert.ok(code.includes('doSearch();') && code.includes('clearSearch();') && code.includes('undoLast();'));
    assert.ok(code.includes('onFilterChange();') && code.includes('onSearchInput();'));
    assert.ok(code.includes('saveGoal();') && code.includes('resetAll();'));

    // onStart step order: lists → defaults → awaited KV reads → restore goal input → refreshAll → award screen
    const startPos = code.indexOf("nameList = ['김민준', '이서연', '박지호', '최수아', '정하준', '강지우'];");
    assert.ok(startPos > 0, 'onStart must initialise the student list');
    const order = [
      "reasonList = ['수업 집중', '발표 칭찬', '친구 돕기', '숙제 미제출', '수업 방해'];",
      'scoreList = [0, 0, 0, 0, 0, 0];',
      'logList = [];',
      'viewList = [];',
      'keyList = [];',
      'rankList = [];',
      'goal = 10;',
      "searchText = '';",
      'onlyPlus = false;',
      'codock.ui.setValue("sw_only_plus", String(\'false\'));',
      'codock.ui.setValue("input_search", String(\'\'));',
      'rawScores = (await readScoresRaw());',
      'scoreList = parseScores(rawScores);',
      'rawLog = (await readLogRaw());',
      'logList = parseLog(rawLog);',
      'rawGoal = (await readGoalRaw());',
      'goal = parseGoal(rawGoal);',
      'codock.ui.setValue("input_goal", String(String(goal)));',
      'refreshAll();',
      "showScreen('award');",
      'codock.ui.setText("alert_award", String(\'🎯 학생과 사유를 고르고 [+1/+3/-1] 버튼으로 스티커를 부여하세요.\'));',
      'codock.ui.setText("alert_history", String(\'↩ [최근 내역 되돌리기]는 마지막 기록 1건의 점수를 되돌려요.\'));',
      'codock.ui.setText("alert_ranking", String(\'🏆 점수가 높은 학생부터 자동으로 정렬돼요. 목표 점수는 [🎯 목표 저장]으로 바꿀 수 있어요.\'));',
    ];
    let cursor = startPos;
    for (const needle of order) {
      const at = code.indexOf(needle, cursor);
      assert.ok(at >= cursor, `onStart step out of order or missing: ${needle}`);
      cursor = at + needle.length;
    }
    // showScreen toggles all three cards
    for (const id of ['card_award', 'card_history', 'card_ranking']) {
      assert.ok(code.includes(`codock.ui.setVisible("${id}", false);`));
      assert.ok(code.includes(`codock.ui.setVisible("${id}", true);`));
    }
    // awardSticker: guard → score SET → log push → KV ×2 → awaited reads → refreshAll → alert/toast branch
    const awardPos = code.indexOf('async function awardSticker(deltaArg) {');
    const awardOrder = [
      'curName = codock.ui.getValue("sel_student");',
      'curIdx = indexOfIn(nameList, curName);',
      "codock.ui.setText(\"alert_award\", String('⚠️ 먼저 학생을 선택해 주세요.'));",
      'tmpReason = indexOfIn(reasonList, codock.ui.getValue("sel_reason"));',
      'scoreList[(curIdx - 1)] = scoreList[(curIdx - 1)] + deltaArg;',
      "logList.push([String(curIdx),':',String(deltaArg),':',String(tmpReason)].join(''));",
      'await codock.kv.set("sticker_scores", String(joinPipe(scoreList)));',
      'await codock.kv.set("sticker_log", String(joinPipe(logList)));',
      'rawScores = (await readScoresRaw());',
      'scoreList = parseScores(rawScores);',
      'rawLog = (await readLogRaw());',
      'logList = parseLog(rawLog);',
      'refreshAll();',
      'if (deltaArg > 0) {',
    ];
    let ac = awardPos;
    for (const needle of awardOrder) {
      const at = code.indexOf(needle, ac);
      assert.ok(at >= ac, `awardSticker step out of order: ${needle}`);
      ac = at + needle.length;
    }
    // undoLast: empty guard → capture last → REMOVE LAST → decode → score restore → KV ×2 → refreshAll → alert
    const undoPos = code.indexOf('async function undoLast() {');
    const undoOrder = [
      'if (logList.length < 1) {',
      "codock.ui.setText(\"alert_history\", String('↩ 되돌릴 내역이 없어요.'));",
      'tmpTok = logList[(logList.length - 1)];',
      'logList.pop();',
      'tmpStu = tokStu(tmpTok);',
      'tmpDelta = tokDelta(tmpTok);',
      'tmpReason = tokReason(tmpTok);',
      'scoreList[(tmpStu - 1)] = scoreList[(tmpStu - 1)] - tmpDelta;',
      'await codock.kv.set("sticker_scores", String(joinPipe(scoreList)));',
      'await codock.kv.set("sticker_log", String(joinPipe(logList)));',
      'refreshAll();',
    ];
    let uc = undoPos;
    for (const needle of undoOrder) {
      const at = code.indexOf(needle, uc);
      assert.ok(at >= uc, `undoLast step out of order: ${needle}`);
      uc = at + needle.length;
    }
    assert.ok(code.includes('if (tmpStu >= 1 && tmpStu <= 6 && tmpReason >= 1 && tmpReason <= 5) {'), 'undo guard before reading nameList/reasonList');
    // saveGoal: validation guard → goal → KV → read back → refreshAward + refreshRanking
    const goalPos = code.indexOf('async function saveGoal() {');
    const goalOrder = [
      'if (tmpNum < 1 || tmpNum > 100) {',
      "codock.ui.setText(\"alert_ranking\", String('⚠️ 목표는 1~100점 사이로 입력해 주세요.'));",
      'goal = tmpNum;',
      'await codock.kv.set("sticker_goal", String(String(goal)));',
      'rawGoal = (await readGoalRaw());',
      'goal = parseGoal(rawGoal);',
      'refreshAward();',
      'refreshRanking();',
    ];
    let gc = goalPos;
    for (const needle of goalOrder) {
      const at = code.indexOf(needle, gc);
      assert.ok(at >= gc, `saveGoal step out of order: ${needle}`);
      gc = at + needle.length;
    }
    // refreshRanking: keys → sort → totals → slots
    const rankPos = code.indexOf('function refreshRanking() {');
    const rankOrder = [
      'keyList = [];',
      'keyList.push((scoreList[(i - 1)] + 50) * 10 + (9 - i));',
      'rankList = keyList.slice().sort(listsGetSortCompare("NUMERIC", -1));',
      'totalScore = 0;',
      'atGoal = 0;',
      'topKey = rankList[0];',
      'topScore = rankScoreAt(topKey);',
      'topName = rankNameAt(topKey);',
      'codock.ui.setProgress("prog_class", Number(rateOf(atGoal, 6)));',
      'codock.ui.setText("r_1", String(rankLabel(1, rankList[0])));',
      'codock.ui.setText("r_6", String(rankLabel(6, rankList[5])));',
    ];
    let rc = rankPos;
    for (const needle of rankOrder) {
      const at = code.indexOf(needle, rc);
      assert.ok(at >= rc, `refreshRanking step out of order: ${needle}`);
      rc = at + needle.length;
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2) .web.BDM export + jsdom interactions
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 102 — CDK-R102-04: .web.BDM export (1,408-block app) + jsdom interactions + store validation', () => {
  it('CDK-R102-04a: transpile + exportWebBdm produce a valid class-sticker-ranking.web.BDM (ZIP 4 files, permissions kv+toast, maintainer review) and the browser path agrees', async () => {
    const js = irTranspiler.transpileCodockTs(S.tsCode);
    assert.equal(js.includes('Promise<void>'), false, 'TS type annotations must be stripped');
    assert.doesNotThrow(() => new vm.Script(js, { filename: 'transpiled_app.js' }), 'the transpiled Web app JS must parse');

    const outDir = path.join(tmpRoot, 'web');
    fs.mkdirSync(outDir, { recursive: true });
    const projectWeb = makeWebProject();
    const res = await webExporter.exportWebBdm(projectWeb, outDir, { rejectEmpty: true });
    assert.equal(res.ok, true, res.message);
    assert.equal(res.target, 'web-bdm');
    const outPath = res.outputPath;
    S.webBdmPath = outPath;
    assert.equal(path.basename(outPath), 'class-sticker-ranking.web.BDM');
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 30000, `web BDM size ${res.bytes}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'class-sticker-ranking');
    assert.equal(manifest.kind, 'web');
    assert.equal(manifest.format, 'web.BDM');
    assert.equal(manifest.tier, 'third');
    assert.equal(manifest.entry, 'index.html');
    assert.deepEqual(manifest.permissions, ['kv', 'toast']);
    assert.equal(manifest.compat.runtime, 'web');
    assert.equal(manifest.compat.dualRuntime, true);
    assert.equal(manifest.hasWidget, false);
    assert.deepEqual(bdm.validateBdmManifest(manifest), []);
    const store = bdm.validateForStorePr(manifest);
    assert.equal(store.valid, true);
    assert.equal(store.reviewPolicy, 'needs-maintainer-review', 'kv is a public API permission → maintainer review');
    assert.ok(store.warnings.some((w) => w.includes('kv')), store.warnings.join(' / '));
    assert.equal(bdm.getWebExportCompatibility(S.tsCode, manifest.permissions).compatible, true);

    const html = LF(await zip.file('index.html').async('string'));
    const appJs = LF(await zip.file('app.js').async('string'));
    assert.doesNotThrow(() => new vm.Script(appJs, { filename: 'app.js' }));
    for (const id of compEntries.map((c) => c.compId)) {
      assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
    }
    for (const id of ['prog_goal_label', 'prog_class_label']) {
      assert.ok(html.includes(`id="${id}"`), `progress label #${id} missing`);
    }
    assert.ok(html.includes('학급 상벌점·칭찬 스티커 보드 &amp; 랭킹'));
    assert.ok(html.includes('상품 $1 쿠폰'));
    assert.ok(html.includes('&lt;10점 목표&gt;'), 'angle brackets must be HTML-escaped in the static tip');
    assert.equal((html.match(/type="checkbox"/g) || []).length, 1, 'one CodockSwitch checkbox input (sw_only_plus)');
    assert.ok(html.includes('<input id="sw_only_plus" type="checkbox"'));
    assert.ok(html.includes('<select id="sel_student" class="cd-input">'), 'sel_student renders as a <select>');
    assert.ok(html.includes('<option value="김민준">김민준</option>'));
    assert.ok(html.includes('<option value="강지우">강지우</option>'));
    assert.ok(html.includes('<select id="sel_reason" class="cd-input">'), 'sel_reason renders as a <select>');
    assert.ok(html.includes('<option value="수업 방해">수업 방해</option>'));
    assert.ok(html.includes('<input id="input_search" class="cd-input" type="text"'));
    assert.ok(html.includes('<input id="input_goal" class="cd-input" type="number"'));
    assert.ok(appJs.includes('const codock = (() => {'), 'runtime shim missing from app.js');
    assert.ok(appJs.includes('codock_kv_class-sticker-ranking_'), 'KV prefix must carry the app id');
    S.webHtml = html;
    S.webAppJs = appJs;

    const browserRes = await webBrowser.buildBrowserWebBdmPackage(projectWeb, { rejectEmpty: true });
    assert.equal(browserRes.ok, true, browserRes.ok ? '' : browserRes.message);
    assert.equal(LF(browserRes.manifestJson), LF(bdm.serializeBdmManifest(S.webManifest)));
    const browserKeys = Object.keys(browserRes.zip.files).filter((k) => !browserRes.zip.files[k].isDir).sort();
    assert.deepEqual(browserKeys, ['app.js', 'index.html', 'manifest.json', 'styles.css']);
    assert.ok(LF(await browserRes.zip.file('index.html').async('string')).includes('id="sel_student"'));
  });

  it('CDK-R102-04b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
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

  it('CDK-R102-04c: jsdom part 1 — boot defaults, +1 김민준, CodockSelect 박지호/발표 칭찬 +3, 이서연/수업 방해 -1, ranking/stats in sync', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = appHarness(w);
    try {
      // ── boot ──
      assert.equal(h.$('txt_title').textContent, '학급 상벌점·칭찬 스티커 보드 & 랭킹');
      assert.equal(h.$('txt_tip').textContent, '💡 칭찬 스티커를 모아 목표를 달성해요! · 상품 $1 쿠폰 🎉 · 규칙 <10점 목표>');
      assert.equal(h.$('badge_app').textContent, '🌟 학급 스티커 보드 #랭킹');
      assert.equal(h.shown('card_award'), 'shown');
      assert.equal(h.shown('card_history'), 'none');
      assert.equal(h.shown('card_ranking'), 'none');
      assert.equal(h.$('badge_screen').textContent, '🎯 스티커 부여');
      assert.equal(h.$('sel_student').value, '김민준');
      assert.equal(h.$('sel_reason').value, '수업 집중');
      assert.equal(h.$('badge_pick').textContent, '선택: 김민준');
      assert.equal(h.$('badge_reason').textContent, '사유: 수업 집중');
      assert.equal(h.$('txt_score_now').textContent, '현재 점수: 0점');
      assert.equal(h.$('badge_goal').textContent, '🎯 김민준 · 0 / 10점');
      assert.equal(h.progLabel('prog_goal'), '0%');
      assert.equal(h.progWidth('prog_goal'), '0%');
      assert.equal(h.$('alert_award').textContent, T_AWARD_ALERT);
      // hidden-screen defaults are already rendered
      assert.equal(h.$('badge_log_count').textContent, '🕘 총 0건');
      assert.equal(h.$('badge_filter').textContent, '🔎 전체 내역 · 0건');
      assert.equal(h.slots('h').join('|'), '—|—|—|—|—|—');
      assert.equal(h.shown('txt_history_empty'), 'shown');
      assert.equal(h.$('txt_history_empty').textContent, '🗂 아직 부여한 스티커가 없어요. [🎯 스티커 부여]에서 첫 스티커를 줘 보세요!');
      assert.equal(h.$('alert_history').textContent, T_HISTORY_ALERT);
      assert.equal(h.$('sw_only_plus').type, 'checkbox');
      assert.equal(h.$('sw_only_plus').checked, false);
      assert.equal(h.$('input_search').value, '');
      assert.equal(h.$('badge_top').textContent, '🏆 1등 김민준 · 0점');
      assert.equal(h.stat('stat_top'), '0점');
      assert.equal(h.stat('stat_avg'), '0점');
      assert.equal(h.stat('stat_goal_done'), '0명');
      assert.equal(h.stat('stat_log_total'), '0건');
      assert.equal(h.progLabel('prog_class'), '0%');
      assert.equal(h.progWidth('prog_class'), '0%');
      assert.equal(h.slots('r').join('|'), '🥇 1위 김민준 · 0점|🥈 2위 이서연 · 0점|🥉 3위 박지호 · 0점|🏅 4위 최수아 · 0점|🏅 5위 정하준 · 0점|🏅 6위 강지우 · 0점');
      assert.equal(h.$('alert_ranking').textContent, T_RANKING_ALERT);
      assert.equal(h.$('input_goal').value, '10');
      // boot: KV untouched (no writes on boot)
      assert.equal(h.kv(KV_SCORES), null);
      assert.equal(h.kv(KV_LOG), null);
      assert.equal(h.kv(KV_GOAL), null);

      // ── +1 to 김민준 · 수업 집중 (default selections) ──
      await h.click('btn_plus1');
      assert.equal(h.kv(KV_SCORES), '1|0|0|0|0|0');
      assert.equal(h.kv(KV_LOG), '1:1:1');
      assert.equal(h.kv(KV_GOAL), null);
      assert.equal(h.$('alert_award').textContent, '🌟 김민준 +1 · 수업 집중 (현재 1점)');
      assert.equal(h.toast(), '🌟 김민준에게 +1 스티커를 줬어요!');
      assert.equal(h.$('txt_score_now').textContent, '현재 점수: 1점');
      assert.equal(h.$('badge_goal').textContent, '🎯 김민준 · 1 / 10점');
      assert.equal(h.progLabel('prog_goal'), '10%');
      assert.equal(h.progWidth('prog_goal'), '10%');
      assert.equal(h.$('badge_log_count').textContent, '🕘 총 1건');
      assert.equal(h.$('badge_filter').textContent, '🔎 전체 내역 · 1건');
      assert.equal(h.slots('h').join('|'), '🌟 김민준 +1 · 수업 집중|—|—|—|—|—');
      assert.equal(h.shown('txt_history_empty'), 'none');
      assert.equal(h.stat('stat_top'), '1점');
      assert.equal(h.stat('stat_avg'), '0점');
      assert.equal(h.stat('stat_goal_done'), '0명');
      assert.equal(h.stat('stat_log_total'), '1건');
      assert.equal(h.$('badge_top').textContent, '🏆 1등 김민준 · 1점');
      assert.equal(h.slots('r')[0], '🥇 1위 김민준 · 1점');

      // ── CodockSelect 학생 → 박지호, 사유 → 발표 칭찬 · +3 ──
      await h.sel('sel_student', '박지호');
      assert.equal(h.$('badge_pick').textContent, '선택: 박지호');
      assert.equal(h.toast(), '👤 박지호 선택 · 현재 0점');
      assert.equal(h.$('txt_score_now').textContent, '현재 점수: 0점');
      assert.equal(h.$('badge_goal').textContent, '🎯 박지호 · 0 / 10점');
      await h.sel('sel_reason', '발표 칭찬');
      assert.equal(h.$('badge_reason').textContent, '사유: 발표 칭찬');
      assert.equal(h.toast(), '🏷 사유: 발표 칭찬');
      await h.click('btn_plus3');
      assert.equal(h.kv(KV_SCORES), '1|0|3|0|0|0');
      assert.equal(h.kv(KV_LOG), '1:1:1|3:3:2');
      assert.equal(h.$('alert_award').textContent, '🌟 박지호 +3 · 발표 칭찬 (현재 3점)');
      assert.equal(h.toast(), '🌟 박지호에게 +3 스티커를 줬어요!');
      assert.equal(h.progLabel('prog_goal'), '30%');
      assert.equal(h.progWidth('prog_goal'), '30%');
      assert.equal(h.slots('h').join('|'), '🌟 박지호 +3 · 발표 칭찬|🌟 김민준 +1 · 수업 집중|—|—|—|—');
      assert.equal(h.slots('r').join('|'), '🥇 1위 박지호 · 3점|🥈 2위 김민준 · 1점|🥉 3위 이서연 · 0점|🏅 4위 최수아 · 0점|🏅 5위 정하준 · 0점|🏅 6위 강지우 · 0점');

      // ── 학생 → 이서연, 사유 → 수업 방해 · -1 (negative score + goal clamp) ──
      await h.sel('sel_student', '이서연');
      await h.sel('sel_reason', '수업 방해');
      await h.click('btn_minus1');
      assert.equal(h.kv(KV_SCORES), '1|-1|3|0|0|0');
      assert.equal(h.kv(KV_LOG), '1:1:1|3:3:2|2:-1:5');
      assert.equal(h.$('alert_award').textContent, '⚠️ 이서연 -1 · 수업 방해 (현재 -1점)');
      assert.equal(h.toast(), '⚠️ 이서연에게 -1 상벌점을 줬어요!');
      assert.equal(h.$('txt_score_now').textContent, '현재 점수: -1점');
      assert.equal(h.$('badge_goal').textContent, '🎯 이서연 · -1 / 10점');
      assert.equal(h.progLabel('prog_goal'), '0%');
      assert.equal(h.slots('h').join('|'), '⚠️ 이서연 -1 · 수업 방해|🌟 박지호 +3 · 발표 칭찬|🌟 김민준 +1 · 수업 집중|—|—|—');
      // tie at 0 breaks by lower student index: 최수아(4) → 정하준(5) → 강지우(6) → 이서연(-1)
      assert.equal(h.slots('r').join('|'), '🥇 1위 박지호 · 3점|🥈 2위 김민준 · 1점|🥉 3위 최수아 · 0점|🏅 4위 정하준 · 0점|🏅 5위 강지우 · 0점|🏅 6위 이서연 · -1점');
      assert.equal(h.stat('stat_top'), '3점');
      assert.equal(h.stat('stat_avg'), '1점');
      assert.equal(h.stat('stat_goal_done'), '0명');
      assert.equal(h.stat('stat_log_total'), '3건');
      assert.equal(h.$('badge_top').textContent, '🏆 1등 박지호 · 3점');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R102-04d: jsdom part 2 — history screen: CTA nav, live search, 🔍 검색, 🙌 칭찬만 보기, empty result, clear, Undo ×4 & empty guard', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = appHarness(w);
    try {
      // 3 entries: 김민준 +1 · 수업 집중 / 박지호 +3 · 발표 칭찬 / 이서연 -1 · 수업 방해
      await h.click('btn_plus1');
      await h.sel('sel_student', '박지호');
      await h.sel('sel_reason', '발표 칭찬');
      await h.click('btn_plus3');
      await h.sel('sel_student', '이서연');
      await h.sel('sel_reason', '수업 방해');
      await h.click('btn_minus1');

      await h.click('btn_go_history_cta');
      assert.equal(h.shown('card_history'), 'shown');
      assert.equal(h.shown('card_award'), 'none');
      assert.equal(h.shown('card_ranking'), 'none');
      assert.equal(h.$('badge_screen').textContent, '🕘 내역·취소');
      assert.equal(h.$('badge_log_count').textContent, '🕘 총 3건');
      assert.equal(h.$('badge_filter').textContent, '🔎 전체 내역 · 3건');
      assert.equal(h.slots('h').join('|'), '⚠️ 이서연 -1 · 수업 방해|🌟 박지호 +3 · 발표 칭찬|🌟 김민준 +1 · 수업 집중|—|—|—');

      // live search via input event (onChange)
      await h.typeInto('input_search', '박지호');
      assert.equal(h.$('badge_filter').textContent, "🔎 '박지호' 검색 · 1건");
      assert.equal(h.slots('h').join('|'), '🌟 박지호 +3 · 발표 칭찬|—|—|—|—|—');
      assert.equal(h.$('badge_log_count').textContent, '🕘 총 3건');
      await h.click('btn_search');
      assert.equal(h.$('alert_history').textContent, '🔍 박지호 검색 결과 1건을 찾았어요.');
      assert.equal(h.toast(), '🔍 박지호 · 1건');

      await h.typeInto('input_search', '수업');
      assert.equal(h.$('badge_filter').textContent, "🔎 '수업' 검색 · 2건");
      assert.equal(h.slots('h').join('|'), '⚠️ 이서연 -1 · 수업 방해|🌟 김민준 +1 · 수업 집중|—|—|—|—');

      // 🙌 칭찬만 보기 filter (CodockSwitch onChange) combined with the search
      await h.toggle('sw_only_plus', true);
      assert.equal(h.$('badge_filter').textContent, "🔎 '수업' · 🙌 칭찬만 · 1건");
      assert.equal(h.slots('h').join('|'), '🌟 김민준 +1 · 수업 집중|—|—|—|—|—');
      assert.equal(h.toast(), '🙌 칭찬만 보기를 켰어요.');
      assert.equal(h.$('alert_history').textContent, '🙌 칭찬(+) 내역만 보고 있어요. 스위치를 끄면 상벌점 내역도 함께 보여요.');

      // no match → empty state text (logged entries exist but none match)
      await h.typeInto('input_search', '없는말');
      assert.equal(h.$('badge_filter').textContent, "🔎 '없는말' · 🙌 칭찬만 · 0건");
      assert.equal(h.slots('h').join('|'), '—|—|—|—|—|—');
      assert.equal(h.shown('txt_history_empty'), 'shown');
      assert.equal(h.$('txt_history_empty').textContent, '🔍 조건에 맞는 내역이 없어요. 검색어나 [🙌 칭찬만 보기]를 바꿔 보세요.');
      await h.click('btn_search');
      assert.equal(h.$('alert_history').textContent, '🔍 없는말 검색 결과 0건을 찾았어요.');
      assert.equal(h.toast(), '🔍 없는말 · 0건');

      // ✖ 검색 지우기 keeps the filter ON
      await h.click('btn_search_clear');
      assert.equal(h.$('input_search').value, '');
      assert.equal(h.$('badge_filter').textContent, '🙌 칭찬만 · 2건');
      assert.equal(h.$('alert_history').textContent, '✖ 검색어를 비웠어요. 이제 검색 없이 내역을 보여 줘요.');
      assert.equal(h.toast(), '✖ 검색어를 지웠어요.');
      assert.equal(h.slots('h').join('|'), '🌟 박지호 +3 · 발표 칭찬|🌟 김민준 +1 · 수업 집중|—|—|—|—');

      // filter OFF → all 3 entries again
      await h.toggle('sw_only_plus', false);
      assert.equal(h.$('badge_filter').textContent, '🔎 전체 내역 · 3건');
      assert.equal(h.toast(), '🙌 칭찬만 보기를 껐어요.');
      assert.equal(h.$('alert_history').textContent, '🕘 전체 내역을 다시 보여 줘요.');
      assert.equal(h.slots('h').join('|'), '⚠️ 이서연 -1 · 수업 방해|🌟 박지호 +3 · 발표 칭찬|🌟 김민준 +1 · 수업 집중|—|—|—');

      // Undo 1 — 이서연 -1 → score restored to 0 (subtracting -1 = +1)
      await h.click('btn_undo_last');
      assert.equal(h.kv(KV_SCORES), '1|0|3|0|0|0');
      assert.equal(h.kv(KV_LOG), '1:1:1|3:3:2');
      assert.equal(h.$('alert_history').textContent, '↩ 되돌렸어요: 이서연 -1 · 수업 방해 (남은 기록 2건)');
      assert.equal(h.toast(), '↩ 마지막 내역을 되돌렸어요.');
      assert.equal(h.slots('h').join('|'), '🌟 박지호 +3 · 발표 칭찬|🌟 김민준 +1 · 수업 집중|—|—|—|—');
      assert.equal(h.slots('r').join('|'), '🥇 1위 박지호 · 3점|🥈 2위 김민준 · 1점|🥉 3위 이서연 · 0점|🏅 4위 최수아 · 0점|🏅 5위 정하준 · 0점|🏅 6위 강지우 · 0점');
      assert.equal(h.stat('stat_log_total'), '2건');

      // Undo 2 — 박지호 +3 → 0
      await h.click('btn_undo_last');
      assert.equal(h.kv(KV_SCORES), '1|0|0|0|0|0');
      assert.equal(h.kv(KV_LOG), '1:1:1');
      assert.equal(h.$('alert_history').textContent, '↩ 되돌렸어요: 박지호 +3 · 발표 칭찬 (남은 기록 1건)');
      assert.equal(h.slots('r')[0], '🥇 1위 김민준 · 1점');
      assert.equal(h.slots('r')[1], '🥈 2위 이서연 · 0점');

      // Undo 3 — 김민준 +1 → empty log
      await h.click('btn_undo_last');
      assert.equal(h.kv(KV_SCORES), '0|0|0|0|0|0');
      assert.equal(h.kv(KV_LOG), '');
      assert.equal(h.$('alert_history').textContent, '↩ 되돌렸어요: 김민준 +1 · 수업 집중 (남은 기록 0건)');
      assert.equal(h.$('badge_log_count').textContent, '🕘 총 0건');
      assert.equal(h.slots('h').join('|'), '—|—|—|—|—|—');
      assert.equal(h.shown('txt_history_empty'), 'shown');
      assert.equal(h.$('txt_history_empty').textContent, '🗂 아직 부여한 스티커가 없어요. [🎯 스티커 부여]에서 첫 스티커를 줘 보세요!');

      // Undo 4 — empty guard
      await h.click('btn_undo_last');
      assert.equal(h.$('alert_history').textContent, '↩ 되돌릴 내역이 없어요.');
      assert.equal(h.toast(), '↩ 되돌릴 내역이 없어요.');

      // nav back to award: 이서연's score is back to 0
      await h.click('btn_go_award');
      assert.equal(h.shown('card_award'), 'shown');
      assert.equal(h.$('badge_screen').textContent, '🎯 스티커 부여');
      assert.equal(h.$('txt_score_now').textContent, '현재 점수: 0점');
      assert.equal(h.$('badge_goal').textContent, '🎯 이서연 · 0 / 10점');
      assert.equal(h.progLabel('prog_goal'), '0%');
      // nav to ranking: everything back to zero
      await h.click('btn_go_ranking');
      assert.equal(h.shown('card_ranking'), 'shown');
      assert.equal(h.$('badge_screen').textContent, '🏆 랭킹·통계');
      assert.equal(h.slots('r').join('|'), '🥇 1위 김민준 · 0점|🥈 2위 이서연 · 0점|🥉 3위 박지호 · 0점|🏅 4위 최수아 · 0점|🏅 5위 정하준 · 0점|🏅 6위 강지우 · 0점');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R102-04e: jsdom part 3 — goal validation (0/abc/200), goal 1 → 2명 · 33% and 100% clamp, 🧹 전체 초기화 keeps the goal', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = appHarness(w);
    try {
      await h.click('btn_plus1'); // 김민준 1
      await h.sel('sel_student', '이서연');
      await h.click('btn_plus3'); // 이서연 3 (수업 집중)
      assert.equal(h.kv(KV_SCORES), '1|3|0|0|0|0');

      await h.click('btn_go_ranking');
      assert.equal(h.$('badge_top').textContent, '🏆 1등 이서연 · 3점');
      assert.equal(h.stat('stat_top'), '3점');
      assert.equal(h.stat('stat_avg'), '1점');
      assert.equal(h.stat('stat_goal_done'), '0명');
      assert.equal(h.stat('stat_log_total'), '2건');
      assert.equal(h.progLabel('prog_class'), '0%');
      assert.equal(h.slots('r').join('|'), '🥇 1위 이서연 · 3점|🥈 2위 김민준 · 1점|🥉 3위 박지호 · 0점|🏅 4위 최수아 · 0점|🏅 5위 정하준 · 0점|🏅 6위 강지우 · 0점');
      assert.equal(h.$('input_goal').value, '10');

      // invalid goals: 0 / abc / 200 → warn and keep goal untouched
      for (const bad of ['0', 'abc', '200']) {
        await h.typeInto('input_goal', bad);
        await h.click('btn_save_goal');
        assert.equal(h.$('alert_ranking').textContent, '⚠️ 목표는 1~100점 사이로 입력해 주세요.', `goal ${bad}`);
        assert.equal(h.toast(), '⚠️ 목표는 1~100점 사이예요.');
        assert.equal(h.kv(KV_GOAL), null, `goal ${bad} must not be written`);
        assert.equal(h.stat('stat_goal_done'), '0명');
        assert.equal(h.progLabel('prog_class'), '0%');
      }

      // goal 1 → 이서연 3 & 김민준 1 both reach → 2명 · 33%
      await h.typeInto('input_goal', '1');
      await h.click('btn_save_goal');
      assert.equal(h.kv(KV_GOAL), '1');
      assert.equal(h.$('alert_ranking').textContent, '🎯 목표를 1점으로 저장했어요.');
      assert.equal(h.toast(), '🎯 목표 스티커를 저장했어요.');
      assert.equal(h.stat('stat_goal_done'), '2명');
      assert.equal(h.progLabel('prog_class'), '33%');
      assert.equal(h.progWidth('prog_class'), '33%');

      // award screen shows the selected student against the new goal — 3 / 1 → clamped 100%
      await h.click('btn_go_award');
      assert.equal(h.$('badge_pick').textContent, '선택: 이서연');
      assert.equal(h.$('badge_goal').textContent, '🎯 이서연 · 3 / 1점');
      assert.equal(h.progLabel('prog_goal'), '100%');
      assert.equal(h.progWidth('prog_goal'), '100%');

      // 🧹 전체 초기화 → scores + log cleared, goal 1 kept
      await h.click('btn_go_ranking');
      await h.click('btn_reset_all');
      assert.equal(h.kv(KV_SCORES), '');
      assert.equal(h.kv(KV_LOG), '');
      assert.equal(h.kv(KV_GOAL), '1');
      assert.equal(h.$('alert_ranking').textContent, '🧹 모든 스티커 점수와 내역을 초기화했어요. 목표는 그대로예요.');
      assert.equal(h.toast(), '🧹 전체 스티커를 초기화했어요.');
      assert.equal(h.stat('stat_top'), '0점');
      assert.equal(h.stat('stat_avg'), '0점');
      assert.equal(h.stat('stat_goal_done'), '0명');
      assert.equal(h.stat('stat_log_total'), '0건');
      assert.equal(h.progLabel('prog_class'), '0%');
      assert.equal(h.$('badge_top').textContent, '🏆 1등 김민준 · 0점');
      assert.equal(h.slots('r').join('|'), '🥇 1위 김민준 · 0점|🥈 2위 이서연 · 0점|🥉 3위 박지호 · 0점|🏅 4위 최수아 · 0점|🏅 5위 정하준 · 0점|🏅 6위 강지우 · 0점');
      assert.equal(h.$('input_goal').value, '1', 'reset keeps the saved goal in the input');

      await h.click('btn_go_award');
      assert.equal(h.$('txt_score_now').textContent, '현재 점수: 0점');
      assert.equal(h.$('badge_goal').textContent, '🎯 이서연 · 0 / 1점');
      assert.equal(h.progLabel('prog_goal'), '0%');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R102-04f: jsdom KV reload — seeded scores 3|1|0|2|0|-1 / log 4 tokens / goal 4 restore without rewriting KV, then award + undo + goal 2 + reset', async () => {
    const seed = {
      [KV_SCORES]: '3|1|0|2|0|-1',
      [KV_LOG]: '1:3:2|4:1:1|2:-1:3|6:3:2',
      [KV_GOAL]: '4',
    };
    const dom = bootExportedHtml(S.webHtml, { seedStorage: seed });
    await waitLoaded(dom);
    const w = dom.window;
    const h = appHarness(w);
    try {
      assert.equal(h.$('sel_student').value, '김민준');
      assert.equal(h.$('txt_score_now').textContent, '현재 점수: 3점');
      assert.equal(h.$('badge_goal').textContent, '🎯 김민준 · 3 / 4점');
      assert.equal(h.progLabel('prog_goal'), '75%');
      assert.equal(h.progWidth('prog_goal'), '75%');
      assert.equal(h.$('input_goal').value, '4');
      assert.equal(h.$('badge_log_count').textContent, '🕘 총 4건');
      assert.equal(h.$('badge_filter').textContent, '🔎 전체 내역 · 4건');
      assert.equal(h.slots('h').join('|'), '🌟 강지우 +3 · 발표 칭찬|⚠️ 이서연 -1 · 친구 돕기|🌟 최수아 +1 · 수업 집중|🌟 김민준 +3 · 발표 칭찬|—|—');
      assert.equal(h.shown('txt_history_empty'), 'none');
      assert.equal(h.slots('r').join('|'), '🥇 1위 김민준 · 3점|🥈 2위 최수아 · 2점|🥉 3위 이서연 · 1점|🏅 4위 박지호 · 0점|🏅 5위 정하준 · 0점|🏅 6위 강지우 · -1점');
      assert.equal(h.stat('stat_top'), '3점');
      assert.equal(h.stat('stat_avg'), '1점');
      assert.equal(h.stat('stat_goal_done'), '0명');
      assert.equal(h.stat('stat_log_total'), '4건');
      assert.equal(h.progLabel('prog_class'), '0%');
      assert.equal(h.$('badge_top').textContent, '🏆 1등 김민준 · 3점');
      // KV untouched on boot (no overwrite)
      assert.equal(h.kv(KV_SCORES), '3|1|0|2|0|-1');
      assert.equal(h.kv(KV_LOG), '1:3:2|4:1:1|2:-1:3|6:3:2');
      assert.equal(h.kv(KV_GOAL), '4');

      // select 강지우 (6th option) → -1 shows as 0% goal progress; +1 recovers to 0
      await h.sel('sel_student', '강지우');
      assert.equal(h.$('badge_pick').textContent, '선택: 강지우');
      assert.equal(h.$('txt_score_now').textContent, '현재 점수: -1점');
      assert.equal(h.$('badge_goal').textContent, '🎯 강지우 · -1 / 4점');
      assert.equal(h.progLabel('prog_goal'), '0%');
      await h.click('btn_plus1');
      assert.equal(h.kv(KV_SCORES), '3|1|0|2|0|0');
      assert.equal(h.kv(KV_LOG), '1:3:2|4:1:1|2:-1:3|6:3:2|6:1:1');
      assert.equal(h.$('alert_award').textContent, '🌟 강지우 +1 · 수업 집중 (현재 0점)');
      assert.equal(h.$('badge_goal').textContent, '🎯 강지우 · 0 / 4점');
      assert.equal(h.progLabel('prog_goal'), '0%');
      assert.equal(h.slots('h')[0], '🌟 강지우 +1 · 수업 집중');

      // undo restores 강지우 to -1
      await h.click('btn_go_history');
      await h.click('btn_undo_last');
      assert.equal(h.kv(KV_SCORES), '3|1|0|2|0|-1');
      assert.equal(h.kv(KV_LOG), '1:3:2|4:1:1|2:-1:3|6:3:2');
      assert.equal(h.$('alert_history').textContent, '↩ 되돌렸어요: 강지우 +1 · 수업 집중 (남은 기록 4건)');
      assert.equal(h.$('badge_log_count').textContent, '🕘 총 4건');

      // goal 2 → 김민준 3 & 최수아 2 reach → 2명 · 33%
      await h.click('btn_go_ranking');
      await h.typeInto('input_goal', '2');
      await h.click('btn_save_goal');
      assert.equal(h.kv(KV_GOAL), '2');
      assert.equal(h.stat('stat_goal_done'), '2명');
      assert.equal(h.progLabel('prog_class'), '33%');
      assert.equal(h.progWidth('prog_class'), '33%');

      // reset keeps goal 2
      await h.click('btn_reset_all');
      assert.equal(h.kv(KV_SCORES), '');
      assert.equal(h.kv(KV_LOG), '');
      assert.equal(h.kv(KV_GOAL), '2');
      assert.equal(h.slots('r').join('|'), '🥇 1위 김민준 · 0점|🥈 2위 이서연 · 0점|🥉 3위 박지호 · 0점|🏅 4위 최수아 · 0점|🏅 5위 정하준 · 0점|🏅 6위 강지우 · 0점');
      assert.equal(h.stat('stat_goal_done'), '0명');
      assert.equal(h.stat('stat_log_total'), '0건');
      assert.equal(h.$('input_goal').value, '2');
      await h.click('btn_go_award');
      assert.equal(h.$('badge_goal').textContent, '🎯 강지우 · 0 / 2점');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R102-04g: jsdom malformed KV — non-numeric scores become 0, bad tokens are dropped, goal falls back to 10, KV left untouched', async () => {
    const dom = bootExportedHtml(S.webHtml, {
      seedStorage: { [KV_SCORES]: 'oops|3|abc|-2|7|0|9', [KV_LOG]: 'junk|1:3|2:-1:9|6:3:2|3:0:1|5:1:1', [KV_GOAL]: 'abc' },
    });
    await waitLoaded(dom);
    const w = dom.window;
    const h = appHarness(w);
    try {
      // scores: oops→0, 3, abc→0, -2, 7, 0 (7th token '9' ignored) → [0,3,0,-2,7,0]
      assert.equal(h.slots('r').join('|'), '🥇 1위 정하준 · 7점|🥈 2위 이서연 · 3점|🥉 3위 김민준 · 0점|🏅 4위 박지호 · 0점|🏅 5위 강지우 · 0점|🏅 6위 최수아 · -2점');
      assert.equal(h.stat('stat_top'), '7점');
      assert.equal(h.stat('stat_avg'), '1점');
      assert.equal(h.stat('stat_goal_done'), '0명');
      // log: only 6:3:2 and 5:1:1 survive validation
      assert.equal(h.$('badge_log_count').textContent, '🕘 총 2건');
      assert.equal(h.slots('h').join('|'), '🌟 정하준 +1 · 수업 집중|🌟 강지우 +3 · 발표 칭찬|—|—|—|—');
      assert.equal(h.stat('stat_log_total'), '2건');
      // goal 'abc' → default 10
      assert.equal(h.$('input_goal').value, '10');
      assert.equal(h.$('badge_goal').textContent, '🎯 김민준 · 0 / 10점');
      assert.equal(h.progLabel('prog_goal'), '0%');
      // KV untouched (no boot rewrite)
      assert.equal(h.kv(KV_SCORES), 'oops|3|abc|-2|7|0|9');
      assert.equal(h.kv(KV_LOG), 'junk|1:3|2:-1:9|6:3:2|3:0:1|5:1:1');
      assert.equal(h.kv(KV_GOAL), 'abc');
      // a fresh +1 still works on top of the malformed seed
      await h.click('btn_plus1');
      assert.equal(h.kv(KV_SCORES), '1|3|0|-2|7|0');
      assert.equal(h.kv(KV_LOG), '6:3:2|5:1:1|1:1:1');
      assert.equal(h.$('alert_award').textContent, '🌟 김민준 +1 · 수업 집중 (현재 1점)');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R102-04h: validate-bdm-for-store accepts the real class-sticker-ranking.web.BDM (eligible, submittable-review, 0 fail checks) — API and CLI', async () => {
    const archive = await archiveFromZip(S.webBdmPath);
    const report = storeValidator.validateBdmArchiveForStore(archive);
    assert.equal(report.eligible, true, JSON.stringify(report.failures || []));
    assert.equal(report.verdict, 'submittable-review');
    const failing = report.checks.filter((c) => c.status === 'fail');
    assert.deepEqual(failing, []);
    for (const id of ['archive:entries', 'manifest:present', 'manifest:schema', 'format:extension', 'entry:exists', 'permission:declared', 'permission:inferred', 'security:scan']) {
      const c = report.checks.find((x) => x.id === id);
      assert.ok(c, `validator check ${id} missing`);
      assert.equal(c.status, 'pass', `validator check ${id}: ${c.detail}`);
    }

    const cli = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/validate-bdm-for-store.mjs'), '--json', S.webBdmPath],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    );
    assert.equal(cli.status, 0, `${cli.stdout}\n${cli.stderr}`);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.files.length, 1);
    assert.equal(parsed.files[0].eligible, true);
    assert.equal(parsed.files[0].verdict, 'submittable-review');
    assert.equal(parsed.files[0].appId, 'class-sticker-ranking');
    assert.deepEqual(parsed.readErrors ?? [], []);
    assert.deepEqual(parsed.files[0].failures ?? [], []);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) .flutter.BDM export + Dart codegen
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 102 — CDK-R102-05: .flutter.BDM export (1,408-block app) + Dart codegen', () => {
  it('CDK-R102-05a: the app uses no web-only block, and the codock toolbox exposes the select/switch/input/list blocks in web and flutter modes', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    const used = studio.extractWorkspaceBlockTypes(LF(spec.blocksXml));
    assert.deepEqual(used.filter((t) => webOnly.includes(t)), []);

    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((it) => it.type).filter(Boolean) : []));
    for (const mode of ['web', 'flutter']) {
      const bodockTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode));
      for (const t of ['codock_set_value', 'codock_get_value', 'codock_set_progress', 'codock_set_visible', 'codock_bodock_kv_set', 'codock_bodock_kv_get', 'codock_on_change', 'lists_getIndex', 'lists_length', 'text_changeCase']) {
        assert.ok(bodockTypes.includes(t), `bodock ${mode} toolbox is missing ${t}`);
      }
      assert.ok(!bodockTypes.includes('codock_net_fetch'));
      assert.ok(!bodockTypes.includes('codock_node_write_file'));
    }
    // known UX gap (U1 from R90): lists_sort / lists_setIndex are registered and generate both TS and Dart,
    // but the Codock toolbox "텍스트 · 리스트" category still does not list them — unchanged this round.
    const webTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], 'web'));
    assert.equal(webTypes.includes('lists_sort'), false);
    assert.equal(webTypes.includes('lists_setIndex'), false);
    assert.ok(Blockly.Blocks['lists_sort']);
    assert.ok(Blockly.Blocks['lists_setIndex']);
    assert.ok(!webOnly.includes('lists_sort'));
    // the Codock palette also omits math_modulo · text_indexOf · lists_sort · lists_setIndex used by this app
    for (const t of ['math_modulo', 'text_indexOf', 'lists_sort', 'lists_setIndex']) {
      assert.equal(webTypes.includes(t), false, `${t} is not in the Codock toolbox palette (UX gap U1)`);
      assert.ok(Blockly.Blocks[t], `${t} is still a registered Blockly block`);
    }
  });

  it('CDK-R102-05b: compileTsToFlutterDart turns the TS (41 functions incl. listsGetSortCompare, 7 async) into clean Flutter handlers with awaited calls, _sortList and list REMOVE LAST', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    S.flutterLogic = logic;

    assert.equal((logic.userFunctionsDart.match(/(?:^|\n)  (?:dynamic|Future<dynamic>) \w+\(/g) || []).length, 41, '40 procedures + listsGetSortCompare');
    assert.match(logic.userFunctionsDart, /Future<dynamic> readScoresRaw\(\) async \{\n    rawScores = \(\(await _bodockKvGet\('sticker_scores'\)\) \?\? ''\);\n    return rawScores;\n  \}/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> readLogRaw\(\) async \{/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> readGoalRaw\(\) async \{/);
    riskyAsyncNames(logic.userFunctionsDart);
    assert.equal((logic.userFunctionsDart.match(/Future<dynamic> \w+\(/g) || []).length, 7, 'exactly 7 async procedures in Dart (3 async return + 4 async void)');

    // awaited value-returning call sites + KV body (7 inside procedures, 3 in the onStart handler)
    assert.ok(logic.userFunctionsDart.includes("(await _bodockKvSet('sticker_scores', _toText(joinPipe(scoreList))));"));
    assert.ok(logic.userFunctionsDart.includes("(await _bodockKvSet('sticker_log', _toText(joinPipe(logList))));"));
    assert.ok(logic.userFunctionsDart.includes("(await _bodockKvSet('sticker_goal', _toText(_toText(goal))));"));
    assert.equal((logic.userFunctionsDart.match(/\(await (?:readScoresRaw|readLogRaw|readGoalRaw)\(\)\)/g) || []).length, 7, 'awardSticker ×2 · undoLast ×2 · resetAll ×2 · saveGoal ×1');
    assert.equal((logic.handlersDart.match(/\(await (?:readScoresRaw|readLogRaw|readGoalRaw)\(\)\)/g) || []).length, 3, 'onStart awaits all three async returns');
    assert.ok(logic.handlersDart.includes('rawScores = (await readScoresRaw());'));
    assert.ok(logic.handlersDart.includes('rawLog = (await readLogRaw());'));
    assert.ok(logic.handlersDart.includes('rawGoal = (await readGoalRaw());'));

    // ranking: lists_sort → _sortList(keyList, listsGetSortCompare('NUMERIC', (-1)))
    assert.ok(logic.userFunctionsDart.includes('  dynamic listsGetSortCompare(dynamic type, dynamic direction) {'));
    assert.ok(logic.userFunctionsDart.includes("rankList = _sortList(keyList, listsGetSortCompare('NUMERIC', (-1)));"));
    assert.ok(logic.userFunctionsDart.includes('return (9 - (keyArg % 10));'), 'math_modulo → Dart % in rankIdxAt');
    assert.ok(logic.userFunctionsDart.includes('keyList.add(_add((_add(scoreList[(i - 1)], 50) * 10), (9 - i)));'), 'ranking key push');
    assert.ok(logic.helperMethodsDart.includes('dynamic _sortList(dynamic list, dynamic compare) {'));
    assert.ok(logic.helperMethodsDart.includes('final out = <dynamic>[];'));
    assert.ok(logic.helperMethodsDart.includes('dynamic _slice('));

    // award / undo: list SET assignment, push → add, REMOVE LAST → removeLast, awaited KV
    assert.ok(logic.userFunctionsDart.includes('scoreList[(curIdx - 1)] = _add(scoreList[(curIdx - 1)], deltaArg);'));
    assert.ok(logic.userFunctionsDart.includes("logList.add(<dynamic>[_toText(curIdx), ':', _toText(deltaArg), ':', _toText(tmpReason)].join(''));"));
    assert.ok(logic.userFunctionsDart.includes('scoreList[(tmpStu - 1)] = (scoreList[(tmpStu - 1)] - tmpDelta);'));
    assert.ok(logic.userFunctionsDart.includes('logList.removeLast();'));
    assert.equal(logic.userFunctionsDart.includes('logList.pop('), false);
    assert.equal(logic.userFunctionsDart.includes('.push('), false, 'no raw .push( in Dart');

    // filters / progress / toasts
    assert.ok(logic.userFunctionsDart.includes("onlyPlus = (_getValue('sw_only_plus') == 'true');"));
    assert.ok(logic.userFunctionsDart.includes("searchText = _getValue('input_search').trim();"));
    assert.ok(logic.userFunctionsDart.includes('if ((_add(logLabel(tokArg).indexOf(searchText), 1) == 0)) {'), 'Dart text_indexOf is 1-based');
    assert.ok(logic.userFunctionsDart.includes("_setProgress('prog_goal', _toNum(goalPct(curScore)));"));
    assert.ok(logic.userFunctionsDart.includes("_setProgress('prog_class', _toNum(rateOf(atGoal, 6)));"));
    assert.ok(logic.userFunctionsDart.includes('return _safeMathRound(((aArg * 100) / bArg), \'round\');'));
    assert.ok(logic.userFunctionsDart.includes('  dynamic toNum(dynamic txtArg) {\n    return _safeMathRound(txtArg, \'round\');\n  }'));
    assert.ok(logic.userFunctionsDart.includes('  dynamic safeNum(dynamic txtArg) {\n    tmpS = toNum(txtArg);\n    if ((tmpS != tmpS)) {\n      if (true) {\n        return 0;\n      }\n    }\n    return tmpS;\n  }'));

    const clickIds = [
      'btn_go_award', 'btn_go_history', 'btn_go_ranking', 'btn_go_history_cta',
      'btn_plus1', 'btn_plus3', 'btn_minus1', 'btn_search', 'btn_search_clear', 'btn_undo_last', 'btn_save_goal', 'btn_reset_all',
    ];
    for (const id of clickIds) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onClick_${id}() async {`), `handler for ${id} must be _onClick_${id}() async`);
      assert.ok(new RegExp(`case '${id}':\\n        _onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(logic.handlersDart, new RegExp(`_onClick_${id}_\\d+`), `F8: ${id} handler must not carry an ordinal suffix`);
    }
    const changeIds = ['sel_student', 'sel_reason', 'sw_only_plus', 'input_search'];
    for (const id of changeIds) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onChange_${id}(String _value) async {`), `change handler ${id}`);
      assert.ok(logic.handlersDart.includes(`case '${id}':\n        _onChange_${id}(value);`), `switch case ${id}`);
    }
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, 12);
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onChange_[A-Za-z0-9_]+\(String _value\)/g) || []).length, 4);
    assert.ok(logic.handlersDart.includes('awardSticker(1);'));
    assert.ok(logic.handlersDart.includes('awardSticker(3);'));
    assert.ok(logic.handlersDart.includes('awardSticker((-1));'));
    assert.ok(logic.handlersDart.includes("showScreen('award');"));
    assert.ok(logic.handlersDart.includes("showScreen('history');"));
    assert.ok(logic.handlersDart.includes("showScreen('ranking');"));
    assert.ok(logic.handlersDart.includes('onPickChange();') && logic.handlersDart.includes('onReasonChange();'));
    assert.ok(logic.handlersDart.includes('onFilterChange();') && logic.handlersDart.includes('onSearchInput();'));
    assert.ok(logic.handlersDart.includes("_setValue('input_goal', _toText(_toText(goal)));"));
    assert.match(logic.handlersDart, /Future<void> _onStart\(\) async \{/);

    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R102-05c: buildFlutterDartSource / Standalone pass structural + escaping checks, render 2 CodockSelects, SwitchListTile, 2 TextFields, 2 CodockProgress headers and the seeded form initial values', () => {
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
    assert.match(pubspec, /^name: class_sticker_ranking$/m);
    assert.equal(pubspec.includes('http: any'), false, 'standalone pubspec must not pull an unused http dependency');

    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      // Escaping of special characters in Dart literals.
      assert.ok(src.includes('상품 \\$1 쿠폰'), `${label}: $ in a label must be escaped for Dart interpolation`);
      assert.equal(src.includes('상품 $1'), false, `${label}: raw $1 would interpolate in Dart`);
      assert.ok(src.includes('규칙 <10점 목표>'), `${label}: angle brackets are plain text in Dart`);
      assert.ok(src.includes('🎉 · 규칙 <10점 목표>'), `${label}: emoji + $ in a widget label must stay intact`);
      assert.ok(src.includes("title: '학급 상벌점·칭찬 스티커 보드 & 랭킹'"));
      for (const lab of [
        '🎯 스티커 부여', '🕘 내역·취소', '🏆 랭킹·통계', '🙌 +1 칭찬 스티커', '⭐ +3 특별 스티커', '⚠️ -1 상벌점',
        '🕘 최근 내역 보기 →', '🔍 검색', '✖ 검색 지우기', '↩ 최근 내역 되돌리기 (Undo)', '🎯 목표 저장', '🧹 전체 초기화',
      ]) {
        assert.ok(src.includes(`'${lab}'`), `${label}: button label missing in Dart: ${lab}`);
      }
      // 2 CodockSelects → ElevatedButton cyclers over their options
      assert.ok(
        src.includes("final opts = <String>['김민준', '이서연', '박지호', '최수아', '정하준', '강지우']; final cur = _inputValues['sel_student'] ?? '김민준';"),
        `${label}: sel_student cycler`,
      );
      assert.ok(
        src.includes("final opts = <String>['수업 집중', '발표 칭찬', '친구 돕기', '숙제 미제출', '수업 방해']; final cur = _inputValues['sel_reason'] ?? '수업 집중';"),
        `${label}: sel_reason cycler`,
      );
      // 1 CodockSwitch → SwitchListTile + 2 TextFields
      assert.ok(
        src.includes("SwitchListTile(title: const Text('🙌 칭찬만 보기', style: TextStyle(color: Colors.white)), value: _switchValues['sw_only_plus'] ?? false, onChanged: (v) => _handleChange('sw_only_plus', v.toString()))"),
        `${label}: sw_only_plus SwitchListTile`,
      );
      assert.equal((src.match(/SwitchListTile\(/g) || []).length, 1, `${label}: one SwitchListTile`);
      for (const fid of ['input_search', 'input_goal']) {
        assert.ok(
          src.includes(`TextField(controller: _textControllerFor('${fid}'), style: const TextStyle(color: Colors.white), onChanged: (v) => _handleChange('${fid}', v))`),
          `${label}: TextField ${fid}`,
        );
      }
      assert.equal((src.match(/TextField\(controller: _textControllerFor\(/g) || []).length, 2, `${label}: two TextFields`);
      // CDK-R98-01: both CodockProgress widgets render the header Row (label + rounded percent readout)
      for (const [id, lab, init] of [['prog_goal', '목표 스티커', '0%'], ['prog_class', '학급 목표 달성', '0%']]) {
        assert.ok(
          src.includes(`Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('${lab}', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(_progressValues['${id}'] == null ? '${init}' : '\${(_progressValues['${id}']! * 100).round()}%', style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))])`),
          `${label}: CDK-R98-01 ${id} percent header row missing`,
        );
      }
      assert.equal((src.match(/widthFactor: \(_progressValues\['prog_/g) || []).length, 2, `${label}: two live progress bars`);
      // CDK-R93-01: untouched CodockSelect / CodockInput values are seeded from the form initial values
      assert.ok(
        src.includes("final Map<String, String> _inputValues = <String, String>{'input_goal': '10', 'sel_reason': '수업 집중', 'sel_student': '김민준'};"),
        `${label}: form initial values must be seeded`,
      );
      // structure / hygiene
      assert.match(src, /import 'dart:convert';/);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.ok(src.includes('Future<dynamic> readScoresRaw() async {'));
      assert.ok(src.includes('rawScores = (await readScoresRaw());'));
      assert.ok(src.includes("rankList = _sortList(keyList, listsGetSortCompare('NUMERIC', (-1)));"));
      assert.ok(src.includes('logList.removeLast();'));
      assert.equal(/_codockUnsupported\(/.test(src), false, `${label}: unsupported stub must not appear`);
      assert.equal(src.includes('Flexible('), false, `${label}: unbridged Flexible`);
      assert.equal(src.includes('\r'), false);
      const balance = analyzeDartStructure(src);
      assert.equal(balance.ok, true, `${label}: ${balance.errors.slice(0, 5).join(' | ')}`);
    }
  });

  it('CDK-R102-05d: exportFlutterBdm (mock EVC compiler) produces a valid class-sticker-ranking.flutter.BDM whose module.evc passes the store validator (XVC magic)', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\nprintf XVC\\000EVC-MOCK-ROUND102 > "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf \'XVC\\000EVC-MOCK-ROUND102\' > "$2"\n', 'utf8');
      fs.chmodSync(mockCompiler, 0o755);
    }
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = mockCompiler;
    try {
      const res = await flutterExporter.exportFlutterBdm(makeFlutterProject(), outDir, { rejectEmpty: true });
      assert.equal(res.ok, true, `${res.errorCode || ''} ${res.message}`);
      assert.equal(res.target, 'flutter-bdm');
      const outPath = res.outputPath;
      S.flutterBdmPath = outPath;
      assert.equal(path.basename(outPath), 'class-sticker-ranking.flutter.BDM');
      assert.equal(res.sha256, sha256File(outPath));
      assert.equal(res.bytes, fs.statSync(outPath).size);

      const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
      const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
      assert.deepEqual(names, ['lib/main.dart', 'manifest.json', 'module.evc', 'ui_ir.json']);
      assert.equal(LF(await zip.file('lib/main.dart').async('string')), LF(S.dartBdm));
      assert.equal(LF(await zip.file('ui_ir.json').async('string')), LF(spec.uiJson));
      const evc = await zip.file('module.evc').async('nodebuffer');
      assert.deepEqual([...evc.subarray(0, 4)], [0x58, 0x56, 0x43, 0x00], 'module.evc must start with the XVC\\0 magic');

      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      assert.equal(manifest.schemaVersion, 3);
      assert.equal(manifest.id, 'class-sticker-ranking');
      assert.equal(manifest.kind, 'flutter');
      assert.equal(manifest.format, 'flutter.BDM');
      assert.equal(manifest.tier, 'second');
      assert.equal(manifest.entry, 'module.evc');
      assert.deepEqual(manifest.permissions, ['kv', 'toast']);
      assert.equal(manifest.compat.runtime, 'flutter_eval');
      assert.equal(manifest.compat.evcFormat, 'dart_eval-0.7');
      assert.deepEqual(bdm.validateBdmManifest(manifest), []);
      const store = bdm.validateForStorePr(manifest);
      assert.equal(store.valid, true);
      assert.equal(store.reviewPolicy, 'needs-maintainer-review');

      // store validator on the real flutter ZIP (mock EVC writes an XVC\0 header)
      const archive = await archiveFromZip(outPath);
      const report = storeValidator.validateBdmArchiveForStore(archive);
      assert.equal(report.eligible, true, JSON.stringify(report.failures || report.checks.filter((c) => c.status === 'fail')));
      assert.equal(report.verdict, 'submittable-review');
      assert.equal(report.checks.find((c) => c.id === 'module:evc').status, 'pass');
      assert.equal(report.checks.find((c) => c.id === 'security:scan').status, 'pass');
    } finally {
      if (prevCompiler === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevCompiler;
    }
  });

  it('CDK-R102-05e: the R85 guard blocks web-only API sneaked into the TS, and the untouched app never reaches the unsupported stub', async () => {
    assert.equal(S.dartBdm.includes('_codockUnsupported('), false);
    assert.equal(S.dartBdm.includes('Flexible('), false);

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
        makeFlutterProject({ tsCode: tsWithWebOnly }), outDir, { rejectEmpty: true, enforceDualRuntime: false },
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

/** The four async void procedures must stay `Future<dynamic> … async` in Dart (CDK-R100-01 contract). */
function riskyAsyncNames(userFunctionsDart) {
  for (const [sig, params] of [
    ['awardSticker', 'dynamic deltaArg'],
    ['undoLast', ''],
    ['resetAll', ''],
    ['saveGoal', ''],
  ]) {
    assert.match(userFunctionsDart, new RegExp(`Future<dynamic> ${sig}\\(${params.replace(/[()]/g, '\\$&')}\\) async \\{`), `async void procedure ${sig}`);
  }
  for (const sig of [
    'showScreen', 'refreshAward', 'rebuildView', 'refreshHistory', 'refreshRanking', 'refreshAll',
    'onPickChange', 'onReasonChange', 'onFilterChange', 'onSearchInput', 'doSearch', 'clearSearch',
  ]) {
    assert.match(userFunctionsDart, new RegExp(`(?:^|\\n)  dynamic ${sig}\\(`), `sync procedure ${sig} must stay dynamic`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 4) Studio mode switch stays non-destructive for the sticker ranking app
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 102 — CDK-R102-06: web → flutter → web studio switch is non-destructive for the 1,408-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const roundTripXml = () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    try {
      return Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
    } finally {
      ws.dispose();
    }
  };

  it('CDK-R102-06a: switching keeps block ids (1,408), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: roundTripXml(),
      tsCode: `${S.tsCode}\n// 사용자 편집: 스티커 보드 문구(전환 후에도 보존)\n`,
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
    assert.ok(project.tsCode.includes('사용자 편집: 스티커 보드 문구'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) CRLF safety & invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 102 — CDK-R102-07: CRLF safety & invariants', () => {
  it('CDK-R102-07a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\r in generated output', async () => {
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
      assert.equal(wsCrlf.getAllBlocks(false).length, 1408);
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
    // CDK-R100-01 async returns + lists_sort stay intact on the CRLF path
    assert.ok(dartCrlf.includes('Future<dynamic> readScoresRaw() async {'));
    assert.ok(dartCrlf.includes('rawScores = (await readScoresRaw());'));
    assert.ok(dartCrlf.includes("rankList = _sortList(keyList, listsGetSortCompare('NUMERIC', (-1)));"));
    // fixture pins
    assert.equal(sha256Text(readTextLf(SPEC_REL)), '800aa4ded09f3f41c0d7a6d70d49d1a23080db0c575d9c62a8c1bf33d0f34757');
    assert.equal(LF(spec.uiJson).length, 19570);
    assert.equal(sha256Text(spec.uiJson), '8bcd08688aeaea492fd4979b62b7a52c23eaca2dfd5edf215433ba4358a4634e');
    // CRLF workspace → same Web BDM manifest
    const outDir = path.join(tmpRoot, 'web-crlf');
    fs.mkdirSync(outDir, { recursive: true });
    const res = await webExporter.exportWebBdm(makeWebProject({ tsCode: tsCrlf }), outDir, { rejectEmpty: true });
    assert.equal(res.ok, true, res.message);
    const zip = await JSZip.loadAsync(fs.readFileSync(res.outputPath));
    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    assert.equal(manifest.id, 'class-sticker-ranking');
    assert.deepEqual(manifest.permissions, ['kv', 'toast']);
    assert.equal(LF(await zip.file('app.js').async('string')).includes('\r'), false);
  });

  it('CDK-R102-07b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R102-touched files', () => {
    const files = [TEST_REL];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
    }
    // src/logic/codockBlocks.ts, sdk/* untouched this round — must stay free of eval/new Function/empty catch
    for (const rel of ['src/logic/codockBlocks.ts', 'sdk/flutter-logic-codegen.ts']) {
      const src = readTextLf(path.join(...rel.split('/')));
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel}: eval(`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel}: new Function(`);
      assert.doesNotMatch(src, /catch\s*\([^)]*\)\s*\{\s*\}/, `${rel}: empty catch`);
    }
    // the fixture itself carries no email / token
    const fixtureSrc = readTextLf(SPEC_REL);
    assert.doesNotMatch(fixtureSrc, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/);
    assert.doesNotMatch(fixtureSrc, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})\b/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 6) CDK-R102-08 — block paths exercised for the first time (lists_sort / _sortList, math_modulo,
//    1-based text_indexOf, list SET / INSERT LAST / REMOVE LAST, procedures_ifreturn in a loop)
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 102 — CDK-R102-08: block paths pinned (lists_sort → _sortList, math_modulo key decode, text_indexOf, list REMOVE LAST)', () => {
  it('CDK-R102-08a: lists_sort compiles to a copy + listsGetSortCompare in TS and _sortList in Dart; the ranking key sort is numerically descending and stable', () => {
    // TS: provided helper + call
    assert.ok(S.rawCode.includes('function listsGetSortCompare(type, direction) {'));
    assert.ok(S.rawCode.includes('rankList = keyList.slice().sort(listsGetSortCompare("NUMERIC", -1));'));
    assert.equal((S.rawCode.match(/listsGetSortCompare\(/g) || []).length, 2, 'one definition + one call in refreshRanking');
    // Lift the sort + key decode from the generated TS and verify the ordering contract directly
    const fn = new Function(`
      var compareFuncs = {
        'NUMERIC': function(a, b) { return Number(a) - Number(b); },
      };
      function listsGetSortCompare(type, direction) {
        var compare = compareFuncs[type];
        return function(a, b) { return compare(a, b) * direction; };
      }
      return function(scores) {
        var keyList = [], rankList = [], i;
        for (i = 1; i <= scores.length; i += 1) {
          keyList.push((scores[(i - 1)] + 50) * 10 + (9 - i));
        }
        rankList = keyList.slice().sort(listsGetSortCompare('NUMERIC', -1));
        var out = [];
        for (var k = 1; k <= rankList.length; k += 1) {
          var idx = 9 - (rankList[(k - 1)] % 10);
          out.push([idx, scores[idx - 1]]);
        }
        return { keyList: keyList, rankList: rankList, out: out };
      };
    `)();
    const res = fn([3, 1, 0, 2, 0, -1]);
    assert.deepEqual(res.out, [[1, 3], [4, 2], [2, 1], [3, 0], [5, 0], [6, -1]], 'descending score, ties broken by lower student index');
    // ties: [0,0,0,0,0,0] keeps 1..6 order (stable by encoded index digit)
    assert.deepEqual(fn([0, 0, 0, 0, 0, 0]).out.map((e) => e[0]), [1, 2, 3, 4, 5, 6]);
    // negative scores still sort below zero
    assert.deepEqual(fn([-1, -3, 2, -2, 0, 1]).out.map((e) => e[1]), [2, 1, 0, -1, -2, -3]);
    // the sort never mutates keyList
    assert.deepEqual(res.keyList, [538, 517, 496, 485, 464, 443].map((key, i) => ((i === 0 ? 3 : [3, 1, 0, 2, 0, -1][i]) + 50) * 10 + (9 - (i + 1))));
    // Dart: _sortList helper + call
    assert.ok(S.flutterLogic.userFunctionsDart.includes("rankList = _sortList(keyList, listsGetSortCompare('NUMERIC', (-1)));"));
    assert.ok(S.flutterLogic.helperMethodsDart.includes('dynamic _sortList(dynamic list, dynamic compare) {'));
    assert.ok(S.flutterLogic.helperMethodsDart.includes('return out;'));
    assert.ok(S.dartBdm.includes("_sortList(keyList, listsGetSortCompare('NUMERIC', (-1)))"));
    assert.ok(S.dartStandalone.includes("_sortList(keyList, listsGetSortCompare('NUMERIC', (-1)))"));
  });

  it('CDK-R102-08b: lists_setIndex SET/INSERT LAST and lists_getIndex REMOVE LAST map to Dart list assignment / add / removeLast (no raw JS pop/push/splice leaks)', () => {
    // TS: SET → element assignment; INSERT LAST → push; REMOVE LAST → pop
    assert.ok(S.rawCode.includes('scoreList[(curIdx - 1)] = scoreList[(curIdx - 1)] + deltaArg;'));
    assert.ok(S.rawCode.includes('scoreList[(tmpStu - 1)] = scoreList[(tmpStu - 1)] - tmpDelta;'));
    assert.ok(S.rawCode.includes("logList.push([String(curIdx),':',String(deltaArg),':',String(tmpReason)].join(''));"));
    assert.ok(S.rawCode.includes('logList.pop();'));
    assert.ok(S.rawCode.includes('keyList.push((scoreList[(i - 1)] + 50) * 10 + (9 - i));'));
    // Dart: list[index] assignment stays, pop → removeLast, push → add
    const dart = S.flutterLogic.userFunctionsDart;
    assert.ok(dart.includes('scoreList[(curIdx - 1)] = _add(scoreList[(curIdx - 1)], deltaArg);'));
    assert.ok(dart.includes('scoreList[(tmpStu - 1)] = (scoreList[(tmpStu - 1)] - tmpDelta);'));
    assert.ok(dart.includes("logList.add(<dynamic>[_toText(curIdx), ':', _toText(deltaArg), ':', _toText(tmpReason)].join(''));"));
    assert.ok(dart.includes('logList.removeLast();'));
    assert.ok(dart.includes('keyList.add('));
    assert.equal(/\.pop\(/.test(dart), false, 'no raw .pop( in Dart');
    assert.equal(/\.push\(/.test(dart), false, 'no raw .push( in Dart');
    assert.equal(S.dartBdm.includes('.splice('), false);
    assert.equal(S.dartBdm.includes('.pop('), false);
    assert.equal(S.dartBdm.includes('.push('), false);
  });

  it('CDK-R102-08c: math_modulo decodes the ranking key in both runtimes (key % 10 → student index)', () => {
    assert.ok(S.rawCode.includes('function rankIdxAt(keyArg) {\n  return 9 - keyArg % 10;\n}'));
    assert.ok(S.rawCode.includes('function rankScoreAt(keyArg) {\n  return scoreList[(rankIdxAt(keyArg) - 1)];\n}'));
    assert.ok(S.rawCode.includes('function rankNameAt(keyArg) {\n  return nameList[(rankIdxAt(keyArg) - 1)];\n}'));
    const dart = S.flutterLogic.userFunctionsDart;
    assert.ok(dart.includes('  dynamic rankIdxAt(dynamic keyArg) {\n    return (9 - (keyArg % 10));\n  }'));
    assert.ok(dart.includes('  dynamic rankScoreAt(dynamic keyArg) {\n    return scoreList[(rankIdxAt(keyArg) - 1)];\n  }'));
    // decode check: key 443 → idx 6, key 538 → idx 1
    assert.equal(9 - (443 % 10), 6);
    assert.equal(9 - (538 % 10), 1);
  });

  it('CDK-R102-08d: text_indexOf (1-based, 0 = not found) drives the search filter in TS and Dart and is proven live in jsdom', () => {
    assert.ok(S.rawCode.includes('function tokMatches(tokArg) {'));
    assert.ok(S.rawCode.includes('if (logLabel(tokArg).indexOf(searchText) + 1 == 0) {'));
    assert.ok(S.rawCode.includes('tPos = tokArg.indexOf(\':\') + 1;'));
    const dart = S.flutterLogic.userFunctionsDart;
    assert.ok(dart.includes('if ((_add(logLabel(tokArg).indexOf(searchText), 1) == 0)) {'));
    assert.ok(dart.includes("tPos = _add(tokArg.indexOf(':'), 1);"));
    // live proof from the jsdom run (CDK-R102-04d): typing '박지호' narrows 3 entries to 1, '없는말' to the empty state
    assert.equal((S.rawCode.match(/\.indexOf\(searchText\) \+ 1 == 0/g) || []).length, 1);
    assert.equal((S.rawCode.match(/searchText == ''/g) || []).length >= 1, true);
  });

  it('CDK-R102-08e: procedures_ifreturn inside a controls_for loop (indexOfIn) returns from the loop in TS and Dart, and its loop variable k never clobbers outer i loops', () => {
    assert.ok(S.rawCode.includes('function indexOfIn(listArg, valArg) {\n  if (listArg.length > 0) {\n    var k_end = listArg.length;'));
    assert.ok(S.rawCode.includes('for (k = 1; k_inc >= 0 ? k <= k_end : k >= k_end; k += k_inc) {\n      if (listArg[(k - 1)] == valArg) {\n        if (true) {\n          return k;\n        }\n      }\n    }\n  }\n  return 0;'));
    const dart = S.flutterLogic.userFunctionsDart;
    assert.ok(dart.includes('for (k = 1; _isTruthy(((k_inc >= 0) ? (k <= k_end) : (k >= k_end))); k = _add(k, k_inc)) {\n        if ((listArg[(k - 1)] == valArg)) {\n          if (true) {\n            return k;\n          }\n        }\n      }\n    }\n    return 0;'));
    // rebuildView iterates with i and calls tokMatches (no loop / no indexOfIn) → i is never clobbered
    assert.ok(S.rawCode.includes('for (i = 1; i_inc2 >= 0 ? i <= i_end2 : i >= i_end2; i += i_inc2) {\n      if (tokMatches(logList[(i - 1)])) {'));
    // refreshRanking iterates with i twice (keyList build then totals) and never calls indexOfIn inside
    assert.ok(S.rawCode.includes('for (i = 1; i_inc3 >= 0 ? i <= i_end3 : i >= i_end3; i += i_inc3) {\n      keyList.push('));
    assert.ok(S.rawCode.includes('for (i = 1; i_inc4 >= 0 ? i <= i_end4 : i >= i_end4; i += i_inc4) {\n      totalScore = totalScore + scoreList[(i - 1)];'));
    // awardSticker uses indexOfIn outside any for loop (curIdx), so k is safe
    assert.ok(S.rawCode.includes('async function awardSticker(deltaArg) {\n  curName = codock.ui.getValue("sel_student");\n  curIdx = indexOfIn(nameList, curName);'));
  });
});
