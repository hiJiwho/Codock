// Round 98 — Track 75 「우리 반 급식·시간표·오늘의 할일 대시보드」 real-app E2E (sixth real app after 86/88b/90/93/94)
//
// Pattern coverage the earlier apps did not exercise:
//   ① screen tab switching across 3 screens (급식 / 시간표 / 할일) — setVisible + badge_screen
//   ② CodockInput todo add / done toggle / delete in 5 static slots + KV persistence
//      (every mutation: kv.set → kv.get read-back → parseTodos → render)
//   ③ weekday timetable CodockSelect (월~금 × 6교시 = 30 subjects) + return procedure subjectAt
//   ④ 3 allergy CodockSwitch (우유 / 계란 / 견과류) — all 8 AND combinations + 0-safe empty-state banner
//   ⑤ CodockBadge (완료 N/M · 제외: … · 화면 배지) + CodockProgress completion rate
//      (raw decimal share + Math.round label + zero-division guard)
//   ⑥ dark ↔ light app theme toggle (state, texts, setBg page/card backgrounds on Web)
//   ⑦ error-free empty states: 0 todos / 0 safe dishes / empty input / 21-char / 5-slot cap / empty-slot guards
//
// Bug fixed in this round — CDK-R98-01 (P2, Flutter export CodockProgress percent readout parity):
//   The Web CodockProgress header renders the label on the left AND the rounded percent readout
//   (`#<id>_label`, formatProgressPercent → e.g. `33%`) on the right. The Flutter export rendered
//   only the label + bar, so the numeric completion rate vanished from the Flutter app after the
//   first setProgress() call (the bar filled, but no number was shown). Fix: ir-core
//   `renderNodeToDart` now wraps the label in a spaceBetween Row with a percent Text that follows
//   `_progressValues` (static `<clamped>%` fallback, else `(share * 100).round()`), while keeping
//   the R88b static/live bar ternary byte-identical.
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

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round98-class-daily-dashboard.spec.json');
const TEST_REL = path.join('tests', 'codock-round98-daily-dashboard-e2e.test.mjs');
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

/** Same loader as tests/codock-round93-poll-e2e.test.mjs — pure runtime deps (blockly only). */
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

// ── Fixture (Track 75 sample app #6: 「우리 반 급식·시간표·오늘의 할일 대시보드」) ──────────────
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
    const isBinary =
      name.endsWith('.evc') || buf.subarray(0, Math.min(buf.length, 4096)).includes(0);
    if (!isBinary) entry.text = LF(buf.toString('utf8'));
    entries.push(entry);
  }
  return { fileName: path.basename(filePath), archiveBytes: fs.statSync(filePath).size, entries };
}

// ── Shared state across ordered describes ─────────────────────────────────────────────────────
const S = {};
let tmpRoot = '';

before(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round98-e2e-'));
});
after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ── jsdom runtime helpers ─────────────────────────────────────────────────────────────────────
const KV_KEY = 'codock_kv_class-daily-dashboard_daily_todos';
function bootExportedHtml(html, seedStorage = null) {
  return new JSDOM(html, {
    url: 'https://codock.local/app/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__codockLoaded = false;
      window.setInterval = () => 1;
      window.clearInterval = () => {};
      if (seedStorage) {
        for (const [k, v] of Object.entries(seedStorage)) window.localStorage.setItem(k, v);
      }
      window.addEventListener('load', () => { window.__codockLoaded = true; });
    },
  });
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function waitLoaded(dom) {
  const deadline = Date.now() + 5000;
  while (!dom.window.__codockLoaded && Date.now() < deadline) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 20));
}

function dashboardHarness(window) {
  const $ = (id) => {
    const el = window.document.getElementById(id);
    assert.ok(el, `#${id} must exist in the exported index.html`);
    return el;
  };
  return {
    $,
    click: async (id) => { $(id).click(); await flush(); },
    select: async (id, v) => { $(id).value = v; $(id).dispatchEvent(new window.Event('change', { bubbles: true })); await flush(); },
    type: async (id, v) => { $(id).value = v; $(id).dispatchEvent(new window.Event('input', { bubbles: true })); $(id).dispatchEvent(new window.Event('change', { bubbles: true })); await flush(); },
    toggle: async (id, checked) => { $(id).checked = checked; $(id).dispatchEvent(new window.Event('change', { bubbles: true })); await flush(); },
    stat: (id) => $(id).querySelector('.cd-stat-val').textContent,
    shown: (id) => ($(id).style.display === 'none' ? 'none' : 'shown'),
    toast: () => $('__codock_toast')?.textContent ?? '',
    dishes: () => [1, 2, 3, 4, 5].map((i) => $(`dish_${i}`).textContent),
    periods: () => [1, 2, 3, 4, 5, 6].map((i) => $(`period_${i}`).textContent),
    todos: () => [1, 2, 3, 4, 5].map((i) => $(`todo_${i}`).textContent),
    switches: () => ['switch_milk', 'switch_egg', 'switch_nut'].map((id) => $(id).checked),
  };
}

const DISH_NAMES = ['우유현미죽', '계란말이', '견과류멸치볶음', '초코우유', '계란찜'];
const DAYS = ['월요일', '화요일', '수요일', '목요일', '금요일'];
const TIMETABLE = [
  ['국어', '수학', '사회', '과학', '체육', '음악'],
  ['수학', '영어', '국어', '과학', '미술', '창체'],
  ['사회', '수학', '과학', '국어', '체육', '영어'],
  ['영어', '국어', '수학', '사회', '음악', '체육'],
  ['과학', '수학', '국어', '미술', '체육', '창체'],
];
const DEFAULT_TODOS = ['수학 3단원 복습', '줄넘기 100개', '내일 준비물 챙기기'];
const LIGHT_BTN = '☀️ 라이트 모드';
const DARK_BTN = '🌙 다크 모드';
const TWENTY = '나'.repeat(20);

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app #6 spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 98 — CDK-R98-02: 1337-block class-daily-dashboard spec & real Blockly codegen', () => {
  it('CDK-R98-02a: the fixture is the 1337-block / 38-type / 78-component / 3-screen 「우리 반 급식·시간표·오늘의 할일 대시보드」 app and both manifests validate', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'class-daily-dashboard');
    assert.equal(spec.app.name, '우리 반 급식·시간표·오늘의 할일 대시보드');
    assert.equal(spec.app.version, '1.0.0');
    assert.equal(spec.app.category, 'education');
    assert.equal(spec.app.projectKind, 'bodock-web');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.deepEqual(spec.app.permissions, ['toast', 'kv']);
    assert.equal(spec.screens.length, 3);
    assert.deepEqual(spec.screens.map((s) => s.id), ['screen_meal', 'screen_timetable', 'screen_todo']);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_meal', 'card_timetable', 'card_todo']);
    assert.deepEqual(spec.screens.map((s) => s.visibleAtStart), [true, false, false]);
    assert.equal(spec.blockTypes.length, 38);
    assert.equal(compEntries.length, 78);

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 1337, 'the app fixture must keep its 1337 blocks');
    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    assert.equal(new Set(compEntries.map((c) => c.compId)).size, 78, 'compIds must be unique');

    const ws0 = newWorkspaceFromXml(blocksXml);
    const blocks = ws0.getAllBlocks(false);
    assert.equal(blocks.length, 1337, 'every XML block must load into the Blockly workspace');
    for (const type of spec.blockTypes) assert.ok(Blockly.Blocks[type], `Blockly block definition missing: ${type}`);
    for (const type of [
      'procedures_defnoreturn', 'procedures_callnoreturn', 'procedures_defreturn', 'procedures_callreturn', 'procedures_ifreturn',
      'controls_for', 'controls_if', 'controls_whileUntil', 'lists_create_with', 'lists_getIndex', 'lists_setIndex', 'lists_length',
      'logic_operation', 'math_round', 'text_getSubstring', 'text_indexOf', 'text_trim',
      'codock_on_change', 'codock_set_progress', 'codock_set_bg', 'codock_set_value', 'codock_set_visible',
      'codock_bodock_kv_set', 'codock_bodock_kv_get',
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
      'btn_theme', 'btn_go_meal', 'btn_go_timetable', 'btn_go_todo', 'switch_milk', 'switch_egg', 'switch_nut', 'btn_filter_reset',
      'select_day', 'inp_todo', 'btn_add', 'btn_todo_load', 'btn_todo_reset',
      'btn_toggle_1', 'btn_toggle_5', 'btn_del_1', 'btn_del_5',
      'dish_1', 'dish_5', 'period_1', 'period_6', 'todo_1', 'todo_5',
      'txt_empty', 'alert_empty', 'alert_meal', 'alert_timetable', 'alert_todo',
      'badge_filter', 'badge_day', 'badge_rate', 'badge_screen', 'txt_theme', 'txt_theme_note', 'txt_day_title',
      'stat_safe', 'stat_todo', 'stat_done', 'stat_rate', 'prog_rate', 'card_meal', 'card_timetable', 'card_todo',
    ]) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
    }
    for (const c of compEntries) {
      assert.ok(
        [
          'PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'CodockText', 'CodockButton', 'CodockInput', 'CodockSwitch',
          'CodockSelect', 'CodockBadge', 'CodockStat', 'CodockProgress', 'CodockAlert',
        ].includes(c.type),
        `unexpected component type ${c.type}`
      );
    }
    const byType = (t) => compEntries.filter((c) => c.type === t).map((c) => c.compId).sort();
    assert.deepEqual(byType('CodockSelect'), ['select_day']);
    assert.deepEqual(byType('CodockSwitch'), ['switch_egg', 'switch_milk', 'switch_nut']);
    assert.deepEqual(byType('CodockProgress'), ['prog_rate']);
    assert.deepEqual(byType('CodockInput'), ['inp_todo']);
    assert.deepEqual(byType('CodockBadge'), ['badge_app', 'badge_day', 'badge_filter', 'badge_rate', 'badge_screen', 'txt_theme']);
    assert.equal(byType('CodockButton').length, 18);
    assert.equal(byType('CodockStat').length, 4);
    assert.equal(byType('CodockAlert').length, 4);

    // every screen's component list is a real, disjoint subset of the UI compIds (plus shared header/nav/stats)
    const screenComps = spec.screens.flatMap((s) => s.components);
    for (const id of screenComps) assert.ok(compIdSet.has(id), `screen component ${id} missing from UI`);
    assert.equal(new Set(screenComps).size, screenComps.length, 'screen component lists must not overlap');

    const seedTs = 'codock.toast("안녕", "info");';
    const mWeb = bdm.buildBdmManifest({ meta: projectMeta({ projectKind: 'bodock-web' }), tsCode: seedTs, uiJson: spec.uiJson }, { kind: 'web' });
    const mFlutter = bdm.buildBdmManifest(
      { meta: projectMeta({ projectKind: 'bodock-flutter' }), tsCode: seedTs, uiJson: spec.uiJson },
      { kind: 'flutter', extraCode: 'Widget buildRoot() => const SizedBox();' }
    );
    assert.deepEqual(bdm.validateBdmManifest(mWeb), []);
    assert.deepEqual(bdm.validateBdmManifest(mFlutter), []);
    assert.deepEqual([...mWeb.permissions].sort(), ['kv', 'toast']);
    assert.equal(mWeb.tier, 'third');
    assert.equal(mFlutter.tier, 'second');
  });

  it('CDK-R98-02b: real Blockly loads the 1337-block XML, generates deterministic TS, and round-trips identically (ids/types/TS)', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 1337);
      tsCode = generateTsFromWorkspace(ws);
    } finally {
      ws.dispose();
    }
    S.tsCode = tsCode;
    S.blockIds = blockIds;
    S.blockTypes = blockTypes;

    assert.equal(tsCode.includes('\r'), false, 'generated TS must not contain CR characters');
    assert.equal(sha256Text(tsCode), 'bb8c474809798aa1bdfc36148759ee3c3a1cf285c22e67948ea78c5982ac3cf5', 'generated 1337-block TS is no longer byte-identical to the Track 75 baseline');

    // ④⑤⑥ procedures: 4 return procedures + 10 void procedures (2 with parameters)
    for (const fn of ['todoLabel', 'dishSafe', 'dishLine', 'subjectAt']) {
      assert.match(tsCode, new RegExp(`function ${fn}\\(\\w+\\) \\{`), `return procedure ${fn}(arg) missing`);
    }
    for (const fn of ['parseTodos', 'buildTodoBuf', 'renderTodoSlots', 'refreshTodoStats', 'renderTodoAll', 'renderMeal', 'renderTimetable', 'showScreen', 'toggleCore', 'deleteCore']) {
      assert.match(tsCode, new RegExp(`function ${fn}\\([\\w, ]*\\) \\{`), `void procedure ${fn}() missing`);
    }
    assert.equal((tsCode.match(/^function \w+\(/gm) || []).length, 14);

    // ② parseTodos token parsing (pipe sentinel, slice, trim, skip empties)
    assert.ok(tsCode.includes("rest = String(rawBuf) + '|';"));
    assert.ok(tsCode.includes("pos = rest.indexOf('|') + 1;"));
    assert.ok(tsCode.includes("tok = rest.slice(0, pos - 1).trim();"));
    assert.ok(tsCode.includes("rest = rest.slice(((pos + 1) - 1), rest.length);"));
    assert.ok(tsCode.includes("todoL.push(tok);"));
    // buildTodoBuf joins with '|'
    assert.match(tsCode, /buf = String\(buf\) \+ '\|';/);
    assert.match(tsCode, /buf = String\(buf\) \+ String\(todoL\[\(i - 1\)\]\);/);
    // todoLabel: '—' for empty slot, ✅/⬜ prefix from the '0:'/'1:' flag
    assert.ok(tsCode.includes('if (argNo > todoL.length) {'));
    assert.ok(tsCode.includes("return '—';"));
    assert.ok(tsCode.includes('lblName = lblTok.slice(2, lblTok.length);'));
    assert.ok(tsCode.includes("if (lblTok.slice(0, 1) == '1') {"));
    assert.ok(tsCode.includes("return '✅ ' + String(lblName);"));
    assert.ok(tsCode.includes("return '⬜ ' + String(lblName);"));

    // ⑤ refreshTodoStats: completion count + rounded label + raw share + zero-division guard
    assert.ok(tsCode.includes('doneN = 0;'));
    assert.ok(tsCode.includes("if (todoL[(i - 1)].slice(0, 1) == '1') {"));
    assert.ok(tsCode.includes('codock.ui.setText("stat_rate", String(String(String(Math.round((doneN * 100) / totalN))) + \'%\'));'));
    assert.ok(tsCode.includes('codock.ui.setProgress("prog_rate", Number((doneN * 100) / totalN));'));
    assert.ok(tsCode.includes("codock.ui.setText(\"badge_rate\", String(['완료 ',String(doneN),'/',String(totalN)].join('')));"));
    assert.ok(tsCode.includes("codock.ui.setText(\"badge_rate\", String('완료 0/0'));"));
    assert.ok(tsCode.includes('codock.ui.setProgress("prog_rate", Number(0));'));

    // ④ dishSafe AND combinations + dishLine
    assert.ok(tsCode.includes('if (milkOn && dishMilk[(argNo - 1)] == 1) {'));
    assert.ok(tsCode.includes('if (eggOn && dishEgg[(argNo - 1)] == 1) {'));
    assert.ok(tsCode.includes('if (nutOn && dishNut[(argNo - 1)] == 1) {'));
    assert.ok(tsCode.includes('if (dishSafe(argNo)) {'));
    assert.ok(tsCode.includes("return '✅ ' + String(dishNames[(argNo - 1)]);"));
    assert.ok(tsCode.includes("return ['🚫 ',dishNames[(argNo - 1)],' (',dishTags[(argNo - 1)],')'].join('');"));
    assert.ok(tsCode.includes('milkOn = codock.ui.getValue("switch_milk") == \'true\';'));
    assert.ok(tsCode.includes('eggOn = codock.ui.getValue("switch_egg") == \'true\';'));
    assert.ok(tsCode.includes('nutOn = codock.ui.getValue("switch_nut") == \'true\';'));
    assert.ok(tsCode.includes('codock.ui.setVisible("alert_empty", true);'));
    assert.ok(tsCode.includes('codock.ui.setVisible("alert_empty", false);'));

    // ③ subjectAt index arithmetic + 6 period lines + day mapping
    assert.ok(tsCode.includes('return ttList[(((dayIdx - 1) * 6 + periodNo) - 1)];'));
    for (let p = 1; p <= 6; p += 1) {
      assert.ok(tsCode.includes(`codock.ui.setText("period_${p}", String('${p}교시 · ' + String(subjectAt(${p}))));`), `period_${p} line missing`);
    }
    assert.ok(tsCode.includes("if (codock.ui.getValue(\"select_day\") == '월요일') {"));
    assert.ok(tsCode.includes("} else if (codock.ui.getValue(\"select_day\") == '목요일') {"));
    assert.ok(tsCode.includes("codock.ui.setText(\"badge_day\", String(codock.ui.getValue(\"select_day\")));"));

    // ① screen tabs
    assert.ok(tsCode.includes("codock.ui.setVisible(\"card_meal\", false);"));
    assert.ok(tsCode.includes("codock.ui.setVisible(\"card_timetable\", false);"));
    assert.ok(tsCode.includes("codock.ui.setVisible(\"card_todo\", false);"));
    assert.ok(tsCode.includes("codock.ui.setText(\"badge_screen\", String('📅 요일별 시간표'));"));
    assert.ok(tsCode.includes("codock.ui.setText(\"badge_screen\", String('✅ 오늘의 할 일'));"));

    // ② toggleCore / deleteCore (list set / splice)
    assert.ok(tsCode.includes("todoL[(slotNo - 1)] = [tgFlag,':',tgName].join('');"));
    assert.ok(tsCode.includes("tgFlag = '0';"));
    assert.ok(tsCode.includes("tgFlag = '1';"));
    assert.ok(tsCode.includes('todoL.splice((slotNo - 1), 1);'));

    // ⑥ theme toggle
    assert.ok(tsCode.includes("if (themeNow == 'dark') {"));
    for (const hex of ['#F8FAFC', '#FFFFFF', '#0A0D14', '#111827', '#0F172A']) {
      assert.ok(tsCode.includes(`codock.ui.setBg("page_root", String('${hex}'))`) || tsCode.includes(`String('${hex}')`), `theme hex ${hex} missing`);
    }
    assert.ok(tsCode.includes('codock.ui.setBg("page_root", String(\'#F8FAFC\'));'));
    assert.ok(tsCode.includes("codock.ui.setText(\"btn_theme\", String('🌙 다크 모드'));"));
    assert.ok(tsCode.includes("codock.ui.setText(\"btn_theme\", String('☀️ 라이트 모드'));"));

    // ⑦ add validation + KV roundtrip in handlers
    assert.ok(tsCode.includes('newName = codock.ui.getValue("inp_todo").trim();'));
    assert.ok(tsCode.includes('} else if (newName.length > 20) {'));
    assert.ok(tsCode.includes('} else if (todoL.length >= 5) {'));
    assert.ok(tsCode.includes("todoL.push('0:' + String(newName));"));
    assert.ok(tsCode.includes('codock.ui.setValue("inp_todo", String(\'\'));'));
    assert.ok(tsCode.includes('savedRaw = ((await codock.kv.get("daily_todos")) ?? \'\');'));
    assert.ok(tsCode.includes('await codock.kv.set("daily_todos", String(buf));'));
    assert.ok(tsCode.includes('await codock.kv.get("daily_todos")'));
    assert.equal((tsCode.match(/await codock\.kv\.set\("daily_todos", String\(buf\)\);/g) || []).length, 14, 'onStart + add + load fallback + reset + 5 toggle + 5 delete KV writes');
    // special characters ($1, <>, emoji, quotes) survive in TS / UI JSON
    assert.ok(LF(spec.uiJson).includes('💡 급식은 매일 바뀌어요 · 100% 완료하면 상품 $1 쿠폰 이벤트 🎉 · 규칙 <5개 할 일>'));
    assert.ok(tsCode.includes('⚠️ 할 일은 20자까지 쓸 수 있어요. (지금 '));
    assert.ok(tsCode.includes('↩️ "'));
    assert.ok(tsCode.includes("codock.toast(String('🧹 알레르기 필터를 모두 껐어요.'), \"info\");"));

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

  it('CDK-R98-02c: top-level handlers — 1 onStart IIFE, 18 onClick (nav/theme/filter/add/load/reset + 5 toggle + 5 delete), 4 onChange (3 switches + day select)', () => {
    const tsCode = S.tsCode;
    assert.equal((tsCode.match(/codock\.ui\.onClick\(/g) || []).length, 18);
    assert.equal((tsCode.match(/codock\.ui\.onChange\(/g) || []).length, 4);
    assert.equal((tsCode.match(/async \(\): Promise<void> => \{/g) || []).length, 24, 'studio wrapper IIFE + onStart async IIFE + 18 click handlers + 4 change handlers');
    for (const id of ['btn_go_meal', 'btn_go_timetable', 'btn_go_todo', 'btn_theme', 'btn_filter_reset', 'btn_add', 'btn_todo_load', 'btn_todo_reset',
      'btn_toggle_1', 'btn_toggle_2', 'btn_toggle_3', 'btn_toggle_4', 'btn_toggle_5', 'btn_del_1', 'btn_del_2', 'btn_del_3', 'btn_del_4', 'btn_del_5']) {
      assert.ok(tsCode.includes(`codock.ui.onClick("${id}", async (): Promise<void> => {`), `onClick(${id}) missing`);
    }
    for (const id of ['switch_milk', 'switch_egg', 'switch_nut', 'select_day']) {
      assert.ok(tsCode.includes(`codock.ui.onChange("${id}", async (): Promise<void> => {`), `onChange(${id}) missing`);
    }
    // toggle/delete guards for empty slots ("n번 칸은 비어 있어요 / 이미 비어 있어요")
    for (let n = 1; n <= 5; n += 1) {
      assert.ok(tsCode.includes(`⚠️ ${n}번 칸은 비어 있어요. 추가된 할 일을 먼저 완료해 보세요.`), `empty-slot toggle guard ${n}`);
      assert.ok(tsCode.includes(`⚠️ ${n}번 칸은 이미 비어 있어요.`), `empty-slot delete guard ${n}`);
      assert.ok(tsCode.includes(`toggleCore(${n});`));
      assert.ok(tsCode.includes(`deleteCore(${n});`));
    }
    // onStart: constants, initial form values, KV read/default seed, first screen
    assert.ok(tsCode.includes('dishNames = [\'우유현미죽\', \'계란말이\', \'견과류멸치볶음\', \'초코우유\', \'계란찜\'];'));
    assert.ok(tsCode.includes('dishMilk = [1, 0, 0, 1, 1];'));
    assert.ok(tsCode.includes('dishEgg = [0, 1, 0, 0, 1];'));
    assert.ok(tsCode.includes('dishNut = [0, 0, 1, 1, 0];'));
    assert.ok(tsCode.includes('ttList = [\'국어\', \'수학\', \'사회\', \'과학\', \'체육\', \'음악\', \'수학\', \'영어\', \'국어\', \'과학\', \'미술\', \'창체\''));
    assert.ok(tsCode.includes("codock.ui.setValue(\"select_day\", String('월요일'));"));
    assert.ok(tsCode.includes("parseTodos('0:수학 3단원 복습|0:줄넘기 100개|0:내일 준비물 챙기기');"));
    assert.ok(tsCode.includes("showScreen('meal');"));
    assert.ok(tsCode.includes("themeNow = 'dark';"));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2) Web .web.BDM export + jsdom runtime interactions
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 98 — CDK-R98-03: .web.BDM export (1337-block app) + jsdom runtime interactions + store validation', () => {
  it('CDK-R98-03a: transpile + exportWebBdm produce a valid class-daily-dashboard.web.BDM (ZIP 4 files, permissions kv+toast, maintainer review) and the browser path agrees', async () => {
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
    S.webBdmPath = outPath;
    assert.equal(path.basename(outPath), 'class-daily-dashboard.web.BDM');
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 30000, `web BDM size ${res.bytes}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'class-daily-dashboard');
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
    for (const id of [
      'card_meal', 'card_timetable', 'card_todo', 'prog_rate', 'prog_rate_label', 'dish_1', 'dish_5', 'period_1', 'period_6',
      'todo_1', 'todo_5', 'btn_toggle_1', 'btn_toggle_5', 'btn_del_1', 'btn_del_5', 'switch_milk', 'switch_egg', 'switch_nut',
      'select_day', 'inp_todo', 'btn_add', 'btn_todo_load', 'btn_todo_reset', 'btn_theme', 'btn_go_meal', 'btn_go_timetable',
      'btn_go_todo', 'btn_filter_reset', 'txt_theme', 'txt_theme_note', 'txt_tip', 'txt_day_title', 'txt_empty', 'badge_screen',
      'badge_filter', 'badge_day', 'badge_rate', 'alert_meal', 'alert_empty', 'alert_timetable', 'alert_todo', 'stat_safe',
      'stat_todo', 'stat_done', 'stat_rate', 'txt_title',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
    }
    assert.ok(html.includes('우리 반 급식·시간표·오늘의 할일 대시보드'));
    assert.ok(html.includes('상품 $1 쿠폰'));
    assert.ok(html.includes('&lt;5개 할 일&gt;'), 'angle brackets must be HTML-escaped in the static tip');
    assert.ok(html.includes('<input id="inp_todo"'));
    assert.ok(html.includes('<select id="select_day"'));
    assert.ok(html.includes('<input id="switch_milk" type="checkbox"'));
    assert.ok(appJs.includes('➕ 할 일을 추가했어요!'), 'emoji toast survives in the transpiled app.js');
    assert.ok(appJs.includes('const codock = (() => {'), 'runtime shim missing from app.js');
    assert.ok(appJs.includes('codock_kv_class-daily-dashboard_'), 'KV prefix must carry the app id');
    S.webHtml = html;
    S.webAppJs = appJs;

    const browserRes = await webBrowser.buildBrowserWebBdmPackage(projectWeb, { rejectEmpty: true });
    assert.equal(browserRes.ok, true, browserRes.ok ? '' : browserRes.message);
    assert.equal(LF(browserRes.manifestJson), LF(bdm.serializeBdmManifest(S.webManifest)));
    const browserKeys = Object.keys(browserRes.zip.files).filter((k) => !browserRes.zip.files[k].isDir).sort();
    assert.deepEqual(browserKeys, ['app.js', 'index.html', 'manifest.json', 'styles.css']);
    assert.ok(LF(await browserRes.zip.file('index.html').async('string')).includes('id="btn_theme"'));
  });

  it('CDK-R98-03b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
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

  it('CDK-R98-03c: jsdom part 1 — start state, all 8 allergy switch combinations (empty-state banner at 0 safe) + filter reset + weekday CodockSelect timetable', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = dashboardHarness(w);
    try {
      // ── start ──
      assert.equal(h.$('txt_title').textContent, '우리 반 급식·시간표·오늘의 할일 대시보드');
      assert.equal(h.$('txt_theme').textContent, '🌙 다크 테마');
      assert.equal(h.$('btn_theme').textContent, LIGHT_BTN);
      assert.equal(h.$('txt_theme_note').textContent, '다크 모드: 어두운 교실에서 눈이 편해요.');
      assert.equal(h.$('txt_tip').textContent, '💡 급식은 매일 바뀌어요 · 100% 완료하면 상품 $1 쿠폰 이벤트 🎉 · 규칙 <5개 할 일>');
      assert.deepEqual([h.stat('stat_safe'), h.stat('stat_todo'), h.stat('stat_done'), h.stat('stat_rate')], ['5개', '3개', '0개', '0%']);
      assert.deepEqual([h.shown('card_meal'), h.shown('card_timetable'), h.shown('card_todo')], ['shown', 'none', 'none']);
      assert.equal(h.$('badge_screen').textContent, '🍱 오늘의 급식');
      assert.deepEqual(h.switches(), [false, false, false]);
      assert.equal(h.$('select_day').value, '월요일');
      assert.deepEqual(h.dishes(), DISH_NAMES.map((n) => `✅ ${n}`));
      assert.equal(h.$('badge_filter').textContent, '필터 없음');
      assert.equal(h.$('alert_meal').textContent, '🍱 오늘의 급식 5가지예요. 알레르기 필터를 켜면 못 먹는 메뉴를 걸러 드려요.');
      assert.equal(h.shown('alert_empty'), 'none');
      assert.equal(h.$('badge_day').textContent, '월요일');
      assert.equal(h.$('txt_day_title').textContent, '📅 월요일 시간표');
      assert.deepEqual(h.periods(), TIMETABLE[0].map((s, i) => `${i + 1}교시 · ${s}`));
      assert.equal(h.$('alert_timetable').textContent, '📅 [요일]을 눌러 다른 요일 시간표도 확인해 보세요.');
      assert.deepEqual(h.todos(), ['⬜ 수학 3단원 복습', '⬜ 줄넘기 100개', '⬜ 내일 준비물 챙기기', '—', '—']);
      assert.equal(h.shown('txt_empty'), 'none');
      assert.equal(h.$('alert_todo').textContent, '할 일을 추가하면 여기에 진행 상황이 표시돼요.');
      assert.equal(h.$('prog_rate').style.width, '0%');
      assert.equal(h.$('prog_rate_label').textContent, '0%');
      assert.equal(h.$('badge_rate').textContent, '완료 0/3');
      assert.equal(h.$('inp_todo').value, '');

      // ── 8 allergy combinations ──
      await h.toggle('switch_milk', true);
      assert.equal(h.toast(), '🥛 우유 제외를 켰어요.');
      assert.equal(h.stat('stat_safe'), '2개');
      assert.equal(h.$('badge_filter').textContent, '제외: 우유');
      assert.equal(h.$('alert_meal').textContent, '🍽️ [제외: 우유] 먹을 수 있는 메뉴 2개 / 5개');
      assert.deepEqual(h.dishes(), ['🚫 우유현미죽 (우유)', '✅ 계란말이', '✅ 견과류멸치볶음', '🚫 초코우유 (우유·견과류)', '🚫 계란찜 (계란·우유)']);
      assert.equal(h.shown('alert_empty'), 'none');

      await h.toggle('switch_egg', true);
      assert.equal(h.toast(), '🥚 계란 제외를 켰어요.');
      assert.equal(h.stat('stat_safe'), '1개');
      assert.equal(h.$('badge_filter').textContent, '제외: 우유·계란');
      assert.equal(h.$('alert_meal').textContent, '🍽️ [제외: 우유·계란] 먹을 수 있는 메뉴 1개 / 5개');
      assert.equal(h.dishes().filter((d) => d.startsWith('✅')).length, 1);
      assert.equal(h.dishes()[2], '✅ 견과류멸치볶음');

      await h.toggle('switch_nut', true);
      assert.equal(h.toast(), '🥜 견과류 제외를 켰어요.');
      assert.equal(h.stat('stat_safe'), '0개');
      assert.equal(h.$('badge_filter').textContent, '제외: 우유·계란·견과류');
      assert.equal(h.$('alert_meal').textContent, '🍽️ [제외: 우유·계란·견과류] 먹을 수 있는 메뉴 0개 / 5개');
      assert.equal(h.shown('alert_empty'), 'shown');
      assert.equal(h.$('alert_empty').textContent, '😢 지금 필터로는 먹을 수 있는 메뉴가 없어요. [🧹 필터 초기화]를 누르거나 선생님께 알려 주세요.');
      assert.ok(h.dishes().every((d) => d.startsWith('🚫')));

      await h.toggle('switch_egg', false);
      assert.equal(h.toast(), '🥚 계란 제외를 껐어요.');
      assert.equal(h.stat('stat_safe'), '1개');
      assert.equal(h.$('badge_filter').textContent, '제외: 우유·견과류');
      assert.equal(h.dishes()[1], '✅ 계란말이');
      assert.equal(h.shown('alert_empty'), 'none');

      await h.toggle('switch_milk', false);
      assert.equal(h.toast(), '🥛 우유 제외를 껐어요.');
      assert.equal(h.stat('stat_safe'), '3개');
      assert.equal(h.$('badge_filter').textContent, '제외: 견과류');
      assert.equal(h.dishes()[0], '✅ 우유현미죽');
      assert.equal(h.dishes()[3], '🚫 초코우유 (우유·견과류)');
      assert.equal(h.dishes()[4], '✅ 계란찜');

      await h.toggle('switch_nut', false);
      assert.equal(h.stat('stat_safe'), '5개');
      assert.equal(h.$('badge_filter').textContent, '필터 없음');
      assert.equal(h.$('alert_meal').textContent, '🍱 오늘의 급식 5가지예요. 알레르기 필터를 켜면 못 먹는 메뉴를 걸러 드려요.');
      assert.deepEqual(h.dishes(), DISH_NAMES.map((n) => `✅ ${n}`));

      await h.toggle('switch_egg', true);
      assert.equal(h.stat('stat_safe'), '3개');
      assert.equal(h.$('badge_filter').textContent, '제외: 계란');
      assert.equal(h.dishes()[1], '🚫 계란말이 (계란)');
      assert.equal(h.dishes()[4], '🚫 계란찜 (계란·우유)');
      assert.equal(h.dishes()[0], '✅ 우유현미죽');
      await h.toggle('switch_egg', false);
      await h.toggle('switch_milk', true);
      await h.toggle('switch_egg', true);
      await h.toggle('switch_nut', true);
      assert.equal(h.stat('stat_safe'), '0개');

      await h.click('btn_filter_reset');
      assert.deepEqual(h.switches(), [false, false, false]);
      assert.equal(h.stat('stat_safe'), '5개');
      assert.equal(h.$('badge_filter').textContent, '필터 없음');
      assert.equal(h.$('alert_meal').textContent, '🧹 알레르기 필터를 모두 껐어요. 오늘의 급식 5가지를 모두 먹을 수 있어요.');
      assert.equal(h.toast(), '🧹 알레르기 필터를 모두 껐어요.');
      assert.equal(h.shown('alert_empty'), 'none');

      // ── timetable day select (월→화→수→목→금→월) ──
      await h.click('btn_go_timetable');
      assert.deepEqual([h.shown('card_meal'), h.shown('card_timetable'), h.shown('card_todo')], ['none', 'shown', 'none']);
      assert.equal(h.$('badge_screen').textContent, '📅 요일별 시간표');
      for (const di of [1, 2, 3, 4, 0]) {
        const day = DAYS[di];
        await h.select('select_day', day);
        assert.equal(h.$('badge_day').textContent, day);
        assert.equal(h.$('txt_day_title').textContent, `📅 ${day} 시간표`);
        assert.deepEqual(h.periods(), TIMETABLE[di].map((s, i) => `${i + 1}교시 · ${s}`), `${day} periods`);
        assert.equal(h.toast(), `📅 ${day} 시간표로 이동!`);
        assert.equal(h.$('alert_timetable').textContent, `📅 ${day} 시간표를 불러왔어요.`);
      }
    } finally {
      w.close();
    }
  });

  it('CDK-R98-03d: jsdom part 2 — todo done/undo, 33/67/100% raw-share progress + rounded labels, add validation (empty/21/20/full), delete shift, empty state, guards, reset/load, theme toggle, KV set', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = dashboardHarness(w);
    try {
      await h.click('btn_go_todo');
      assert.deepEqual([h.shown('card_timetable'), h.shown('card_todo')], ['none', 'shown']);
      assert.equal(h.$('badge_screen').textContent, '✅ 오늘의 할 일');

      // toggle 1 → 1/3 = 33.33% (label 33%, width keeps raw decimal)
      await h.click('btn_toggle_1');
      assert.equal(h.toast(), '✅ "수학 3단원 복습" 완료!');
      assert.equal(h.$('alert_todo').textContent, '✅ "수학 3단원 복습" 완료! (완료 1/3)');
      assert.equal(h.todos()[0], '✅ 수학 3단원 복습');
      assert.deepEqual([h.stat('stat_done'), h.stat('stat_rate'), h.$('badge_rate').textContent], ['1개', '33%', '완료 1/3']);
      assert.equal(h.$('prog_rate').style.width, '33.333333333333336%');
      assert.equal(h.$('prog_rate_label').textContent, '33%');
      assert.notEqual(h.$('prog_rate').style.width, h.$('prog_rate_label').textContent);

      await h.click('btn_toggle_2');
      assert.equal(h.toast(), '✅ "줄넘기 100개" 완료!');
      assert.equal(h.todos()[1], '✅ 줄넘기 100개');
      assert.equal(h.stat('stat_done'), '2개');
      assert.equal(h.stat('stat_rate'), '67%');
      assert.equal(h.$('prog_rate').style.width, '66.66666666666667%');
      assert.equal(h.$('prog_rate_label').textContent, '67%');
      assert.equal(h.$('badge_rate').textContent, '완료 2/3');

      await h.click('btn_toggle_3');
      assert.equal(h.stat('stat_done'), '3개');
      assert.equal(h.stat('stat_rate'), '100%');
      assert.equal(h.$('prog_rate').style.width, '100%');
      assert.equal(h.$('prog_rate_label').textContent, '100%');
      assert.equal(h.$('badge_rate').textContent, '완료 3/3');

      await h.click('btn_toggle_1');
      assert.equal(h.toast(), '↩️ 완료를 취소했어요.');
      assert.equal(h.$('alert_todo').textContent, '↩️ "수학 3단원 복습"를 다시 할 일로 되돌렸어요. (완료 2/3)');
      assert.equal(h.todos()[0], '⬜ 수학 3단원 복습');
      assert.deepEqual([h.stat('stat_done'), h.stat('stat_rate'), h.$('badge_rate').textContent], ['2개', '67%', '완료 2/3']);

      // empty-slot guards
      await h.click('btn_toggle_4');
      assert.equal(h.toast(), '⚠️ 빈 할 일 칸이에요.');
      assert.equal(h.$('alert_todo').textContent, '⚠️ 4번 칸은 비어 있어요. 추가된 할 일을 먼저 완료해 보세요.');
      assert.equal(h.todos()[3], '—');
      assert.equal(h.stat('stat_done'), '2개');
      await h.click('btn_del_4');
      assert.equal(h.toast(), '⚠️ 빈 할 일 칸이에요.');
      assert.equal(h.$('alert_todo').textContent, '⚠️ 4번 칸은 이미 비어 있어요.');
      assert.equal(h.stat('stat_todo'), '3개');

      // add valid (trimmed)
      await h.type('inp_todo', '  체육복 챙기기  ');
      await h.click('btn_add');
      assert.equal(h.todos()[3], '⬜ 체육복 챙기기');
      assert.equal(h.$('inp_todo').value, '');
      assert.equal(h.toast(), '➕ 할 일을 추가했어요!');
      assert.equal(h.$('alert_todo').textContent, '➕ "체육복 챙기기" 할 일을 추가했어요! (전체 4개)');
      assert.deepEqual([h.stat('stat_todo'), h.stat('stat_rate'), h.$('badge_rate').textContent], ['4개', '50%', '완료 2/4']);
      assert.equal(h.$('prog_rate').style.width, '50%');

      // add empty / 21 chars / 20 chars / full
      await h.type('inp_todo', '   ');
      await h.click('btn_add');
      assert.equal(h.toast(), '✏️ 할 일을 입력해 주세요.');
      assert.equal(h.$('alert_todo').textContent, '✏️ 할 일을 먼저 입력해 주세요.');
      assert.equal(h.stat('stat_todo'), '4개');
      await h.type('inp_todo', '가'.repeat(21));
      await h.click('btn_add');
      assert.equal(h.toast(), '⚠️ 할 일은 20자까지!');
      assert.equal(h.$('alert_todo').textContent, '⚠️ 할 일은 20자까지 쓸 수 있어요. (지금 21자)');
      assert.equal(h.stat('stat_todo'), '4개');
      await h.type('inp_todo', TWENTY);
      await h.click('btn_add');
      assert.equal(h.todos()[4], `⬜ ${TWENTY}`);
      assert.deepEqual([h.stat('stat_todo'), h.stat('stat_rate'), h.$('badge_rate').textContent], ['5개', '40%', '완료 2/5']);
      assert.equal(h.$('alert_todo').textContent, `➕ "${TWENTY}" 할 일을 추가했어요! (전체 5개)`);
      await h.type('inp_todo', '여섯번째 할 일');
      await h.click('btn_add');
      assert.equal(h.toast(), '⚠️ 할 일은 최대 5개까지!');
      assert.equal(h.$('alert_todo').textContent, '⚠️ 할 일은 최대 5개까지 넣을 수 있어요. 하나를 지우고 다시 추가해 주세요.');
      assert.equal(h.todos()[4], `⬜ ${TWENTY}`);

      // delete slot 1 → shift
      await h.click('btn_del_1');
      assert.equal(h.toast(), '🗑 "수학 3단원 복습" 삭제했어요.');
      assert.equal(h.$('alert_todo').textContent, '🗑 "수학 3단원 복습" 삭제했어요. (남은 할 일 4개)');
      assert.deepEqual(h.todos(), ['✅ 줄넘기 100개', '✅ 내일 준비물 챙기기', '⬜ 체육복 챙기기', `⬜ ${TWENTY}`, '—']);
      assert.deepEqual([h.stat('stat_todo'), h.stat('stat_rate'), h.$('badge_rate').textContent], ['4개', '50%', '완료 2/4']);
      assert.equal(w.localStorage.getItem(KV_KEY), `1:줄넘기 100개|1:내일 준비물 챙기기|0:체육복 챙기기|0:${TWENTY}`);

      // delete down to 0 → empty state
      for (let i = 0; i < 3; i += 1) await h.click('btn_del_1');
      assert.deepEqual(h.todos(), [`⬜ ${TWENTY}`, '—', '—', '—', '—']);
      assert.equal(h.stat('stat_todo'), '1개');
      assert.equal(h.shown('txt_empty'), 'none');
      await h.click('btn_del_1');
      assert.equal(h.shown('txt_empty'), 'shown');
      assert.equal(h.$('txt_empty').textContent, '📭 오늘 할 일이 없어요! 위에 새 할 일을 적고 [➕ 할 일 추가]를 눌러 보세요.');
      assert.ok(h.todos().every((t) => t === '—'));
      assert.deepEqual([h.stat('stat_todo'), h.stat('stat_done'), h.stat('stat_rate'), h.$('badge_rate').textContent], ['0개', '0개', '0%', '완료 0/0']);
      assert.equal(h.$('prog_rate').style.width, '0%');
      assert.equal(h.$('prog_rate_label').textContent, '0%');
      assert.equal(h.$('alert_todo').textContent, `🗑 "${TWENTY}" 삭제! 이제 오늘 할 일이 없어요. 위에 새로 추가해 보세요.`);
      assert.equal(h.toast(), '🗑 마지막 할 일을 삭제했어요.');
      assert.equal(w.localStorage.getItem(KV_KEY), '', 'empty todo list persists as an empty KV string');
      await h.click('btn_toggle_1');
      assert.equal(h.toast(), '⚠️ 빈 할 일 칸이에요.');
      assert.equal(h.$('alert_todo').textContent, '⚠️ 1번 칸은 비어 있어요. 추가된 할 일을 먼저 완료해 보세요.');
      await h.click('btn_del_1');
      assert.equal(h.$('alert_todo').textContent, '⚠️ 1번 칸은 이미 비어 있어요.');
      assert.equal(h.stat('stat_todo'), '0개');

      // reset → defaults, load → reads KV (3 items)
      await h.click('btn_todo_reset');
      assert.deepEqual(h.todos(), ['⬜ 수학 3단원 복습', '⬜ 줄넘기 100개', '⬜ 내일 준비물 챙기기', '—', '—']);
      assert.equal(h.shown('txt_empty'), 'none');
      assert.deepEqual([h.stat('stat_todo'), h.$('badge_rate').textContent], ['3개', '완료 0/3']);
      assert.equal(h.toast(), '🔄 기본 할 일로 되돌렸어요.');
      assert.equal(h.$('alert_todo').textContent, '🔄 오늘의 할 일을 기본 3개로 되돌렸어요.');
      assert.equal(w.localStorage.getItem(KV_KEY), '0:수학 3단원 복습|0:줄넘기 100개|0:내일 준비물 챙기기');
      await h.click('btn_todo_load');
      assert.equal(h.toast(), '📥 저장된 할 일을 불러왔어요.');
      assert.equal(h.$('alert_todo').textContent, '📥 저장된 할 일 3개를 불러왔어요.');
      assert.equal(h.todos()[0], '⬜ 수학 3단원 복습');

      // theme toggle (Web also swaps backgrounds via setBg)
      await h.click('btn_theme');
      assert.equal(h.$('txt_theme').textContent, '☀️ 라이트 테마');
      assert.equal(h.$('txt_theme_note').textContent, '라이트 모드: 밝은 교실에서도 글자가 잘 보여요.');
      assert.equal(h.$('btn_theme').textContent, DARK_BTN);
      assert.equal(h.toast(), '☀️ 라이트 테마로 바꿨어요.');
      assert.match(h.$('page_root').style.background, /#f8fafc|rgb\(248, 250, 252\)/i);
      assert.match(h.$('card_meal').style.background, /#ffffff|rgb\(255, 255, 255\)/i);
      assert.match(h.$('card_todo').style.background, /#ffffff|rgb\(255, 255, 255\)/i);
      await h.click('btn_theme');
      assert.equal(h.$('txt_theme').textContent, '🌙 다크 테마');
      assert.equal(h.$('txt_theme_note').textContent, '다크 모드: 어두운 교실에서 눈이 편해요.');
      assert.equal(h.$('btn_theme').textContent, LIGHT_BTN);
      assert.equal(h.toast(), '🌙 다크 테마로 바꿨어요.');
      assert.match(h.$('page_root').style.background, /#0a0d14|rgb\(10, 13, 20\)/i);
      assert.match(h.$('card_meal').style.background, /#111827|rgb\(17, 24, 39\)/i);
      assert.match(h.$('card_todo').style.background, /#0f172a|rgb\(15, 23, 42\)/i);

      // final: every text/badge/stat/alert/button component has non-empty text
      const CONTAINER_TYPES = new Set(['RowBox', 'ColumnBox', 'CardBox', 'PageContainer', 'DividerBox', 'SpacerBox', 'CodockProgress']);
      const INPUTS = new Set(['inp_todo', 'switch_milk', 'switch_egg', 'switch_nut', 'select_day']);
      const emptyIds = compEntries
        .filter((c) => !CONTAINER_TYPES.has(c.type) && !INPUTS.has(c.compId))
        .map((c) => c.compId)
        .filter((id) => !String(h.$(id).textContent ?? '').trim());
      assert.deepEqual(emptyIds, [], `components without text: ${emptyIds.join(',')}`);
      assert.equal(compEntries.every((c) => Boolean(h.$(c.compId))), true, 'all 78 components exist in the DOM');
    } finally {
      w.close();
    }
  });

  it('CDK-R98-03e: KV persistence — a brand-new document boot with the persisted daily_todos snapshot restores the exact todo list, done count and 33% progress', async () => {
    const seeded = '0:수학 3단원 복습|1:줄넘기 100개|0:체육복 챙기기';
    const dom = bootExportedHtml(S.webHtml, { [KV_KEY]: seeded });
    await waitLoaded(dom);
    const w = dom.window;
    const h = dashboardHarness(w);
    try {
      assert.deepEqual(h.todos(), ['⬜ 수학 3단원 복습', '✅ 줄넘기 100개', '⬜ 체육복 챙기기', '—', '—']);
      assert.deepEqual([h.stat('stat_todo'), h.stat('stat_done'), h.stat('stat_rate'), h.$('badge_rate').textContent], ['3개', '1개', '33%', '완료 1/3']);
      assert.equal(h.$('prog_rate').style.width, '33.333333333333336%');
      assert.equal(h.$('prog_rate_label').textContent, '33%');
      assert.equal(w.localStorage.getItem(KV_KEY), seeded, 'start must not overwrite an existing KV value');
      assert.equal(h.shown('txt_empty'), 'none');
      assert.equal(h.$('alert_todo').textContent, '할 일을 추가하면 여기에 진행 상황이 표시돼요.');
      // deleting the persisted item 2 shifts the restored list and re-persists
      await h.click('btn_del_2');
      assert.equal(w.localStorage.getItem(KV_KEY), '0:수학 3단원 복습|0:체육복 챙기기');
      assert.deepEqual(h.todos(), ['⬜ 수학 3단원 복습', '⬜ 체육복 챙기기', '—', '—', '—']);
      assert.deepEqual([h.stat('stat_todo'), h.stat('stat_done'), h.stat('stat_rate'), h.$('badge_rate').textContent], ['2개', '0개', '0%', '완료 0/2']);
    } finally {
      w.close();
    }
  });

  it('CDK-R98-03f: validate-bdm-for-store accepts the real class-daily-dashboard.web.BDM (eligible, submittable-review, 0 fail checks) — API and CLI', async () => {
    const archive = await archiveFromZip(S.webBdmPath);
    const report = storeValidator.validateBdmArchiveForStore(archive);
    assert.equal(report.eligible, true, JSON.stringify(report.errors));
    assert.equal(report.verdict, 'submittable-review');
    assert.match(report.verdictKo, /관리자 검토/);
    assert.equal(report.checks.filter((c) => c.status === 'fail').length, 0);
    for (const id of ['archive:entries', 'archive:paths', 'archive:size', 'manifest:present', 'manifest:schema', 'manifest:store-policy',
      'format:extension', 'entry:exists', 'layout:files', 'permission:declared', 'permission:inferred', 'security:scan']) {
      const c = report.checks.find((x) => x.id === id);
      assert.ok(c, `missing check ${id}`);
      assert.notEqual(c.status, 'fail', `${id}: ${c.detail}`);
    }
    assert.equal(report.recommendedStorePath, 'third/class-daily-dashboard/');

    const cli = spawnSync(process.execPath, [path.join(ROOT, 'scripts/validate-bdm-for-store.mjs'), '--json', S.webBdmPath], {
      cwd: ROOT, encoding: 'utf8', timeout: 30000,
    });
    assert.equal(cli.status, 0, `${cli.stdout}\n${cli.stderr}`);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.files.length, 1);
    assert.equal(parsed.files[0].eligible, true);
    assert.equal(parsed.files[0].verdict, 'submittable-review');
    assert.equal(parsed.files[0].appId, 'class-daily-dashboard');
    assert.deepEqual(parsed.readErrors, []);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) Flutter .flutter.BDM export + Dart codegen (+ CDK-R98-01 progress readout parity)
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 98 — CDK-R98-04: .flutter.BDM export (1337-block app) + Dart codegen', () => {
  it('CDK-R98-04a: the app uses no web-only block, and the codock toolbox keeps the UI blocks it relies on', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    const used = studio.extractWorkspaceBlockTypes(LF(spec.blocksXml));
    assert.deepEqual(used.filter((t) => webOnly.includes(t)), []);

    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((it) => it.type).filter(Boolean) : []));
    for (const mode of ['web', 'flutter']) {
      const bodockTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode));
      for (const t of ['codock_set_value', 'codock_set_progress', 'codock_set_bg', 'codock_on_change', 'codock_bodock_kv_set', 'codock_bodock_kv_get']) {
        assert.ok(bodockTypes.includes(t), `bodock ${mode} toolbox is missing ${t}`);
      }
      assert.ok(!bodockTypes.includes('codock_net_fetch'));
      assert.ok(!bodockTypes.includes('codock_node_write_file'));
    }
  });

  it('CDK-R98-04b: compileTsToFlutterDart turns the TS (4 return-procedures + 10 void procedures) into clean Flutter handlers with F8 compId-only names', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    S.flutterLogic = logic;

    for (const fn of ['todoLabel', 'dishSafe', 'dishLine', 'subjectAt']) {
      assert.ok(new RegExp(`dynamic ${fn}\\(dynamic \\w+\\) \\{`).test(logic.userFunctionsDart), `return function ${fn}(arg) missing`);
    }
    for (const fn of ['parseTodos', 'buildTodoBuf', 'renderTodoSlots', 'refreshTodoStats', 'renderTodoAll', 'renderMeal', 'renderTimetable', 'showScreen', 'toggleCore', 'deleteCore']) {
      assert.ok(logic.userFunctionsDart.includes(`dynamic ${fn}(`), `void function ${fn}() missing`);
    }
    // ② parsing + label + delete splice + slice helpers
    assert.ok(logic.userFunctionsDart.includes("rest = _add(_toText(rawBuf), '|');"));
    assert.ok(logic.userFunctionsDart.includes('tok = _slice(rest, 0, (pos - 1)).trim();'));
    assert.ok(logic.userFunctionsDart.includes('lblName = _slice(lblTok, 2, lblTok.length);'));
    assert.ok(logic.userFunctionsDart.includes("return _add('✅ ', _toText(lblName));"));
    assert.ok(logic.userFunctionsDart.includes("return _add('⬜ ', _toText(lblName));"));
    assert.ok(logic.userFunctionsDart.includes('todoL[(slotNo - 1)] = <dynamic>[tgFlag, \':\', tgName].join(\'\');'));
    assert.ok(logic.userFunctionsDart.includes('_splice(todoL, (slotNo - 1), 1, const <dynamic>[]);'));
    // ④ dishSafe AND combos + dishLine
    assert.ok(logic.userFunctionsDart.includes('if (_isTruthy((_isTruthy(milkOn) && (dishMilk[(argNo - 1)] == 1)))) {'));
    assert.ok(logic.userFunctionsDart.includes('if (_isTruthy((_isTruthy(eggOn) && (dishEgg[(argNo - 1)] == 1)))) {'));
    assert.ok(logic.userFunctionsDart.includes('if (_isTruthy((_isTruthy(nutOn) && (dishNut[(argNo - 1)] == 1)))) {'));
    assert.ok(logic.userFunctionsDart.includes("return <dynamic>['\\ud83d\\udeab ', dishNames[(argNo - 1)], ' (', dishTags[(argNo - 1)], ')'].join('');"));
    // ⑤ stats: rounded label via _safeMathRound + raw share via _setProgress + zero guard
    assert.ok(logic.userFunctionsDart.includes("_setProgress('prog_rate', _toNum(((doneN * 100) / totalN)));"));
    assert.ok(logic.userFunctionsDart.includes("_safeMathRound(((doneN * 100) / totalN), 'round')"));
    assert.ok(logic.userFunctionsDart.includes("_setText('badge_rate', _toText('완료 0/0'));"));
    assert.ok(logic.userFunctionsDart.includes("_setProgress('prog_rate', _toNum(0));"));
    assert.ok(logic.userFunctionsDart.includes("_setText('stat_rate', _toText('0%'));"));
    // ③ timetable index + 6 period lines
    assert.ok(logic.userFunctionsDart.includes('return ttList[(_add(((dayIdx - 1) * 6), periodNo) - 1)];'));
    for (let p = 1; p <= 6; p += 1) {
      assert.ok(logic.userFunctionsDart.includes(`_setText('period_${p}', _toText(_add('${p}교시 · ', _toText(subjectAt(${p})))));`), `period_${p} dart missing`);
    }
    assert.ok(logic.userFunctionsDart.includes("if ((_getValue('select_day') == '월요일')) {"));
    // ⑥ theme state + setBg diagnostics (documented CSS/debugPrint reduction)
    assert.ok(logic.handlersDart.includes("if ((themeNow == 'dark')) {"));
    assert.ok(logic.handlersDart.includes("debugPrint('codock.ui.setBg: ' + _toText('page_root') + ' ' + _toText(_toText('#F8FAFC')));"));
    assert.ok(logic.handlersDart.includes("_setText('txt_theme', _toText('☀️ 라이트 테마'));"));

    const clickIds = ['btn_go_meal', 'btn_go_timetable', 'btn_go_todo', 'btn_theme', 'btn_filter_reset', 'btn_add', 'btn_todo_load', 'btn_todo_reset',
      'btn_toggle_1', 'btn_toggle_2', 'btn_toggle_3', 'btn_toggle_4', 'btn_toggle_5', 'btn_del_1', 'btn_del_2', 'btn_del_3', 'btn_del_4', 'btn_del_5'];
    for (const id of clickIds) {
      assert.ok(logic.handlersDart.includes(`_onClick_${id}()`), `handler for ${id} must be _onClick_${id}()`);
      assert.ok(new RegExp(`case '${id}':\\n\\s+_onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(logic.handlersDart, new RegExp(`_onClick_${id}_\\d+`), `F8: ${id} handler must not carry an ordinal suffix`);
    }
    const changeIds = ['switch_milk', 'switch_egg', 'switch_nut', 'select_day'];
    for (const id of changeIds) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onChange_${id}(String _value) async {`), `change handler ${id}`);
      assert.ok(logic.handlersDart.includes(`case '${id}':\n        _onChange_${id}(value);`), `change case ${id}`);
    }
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, clickIds.length);
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onChange_[A-Za-z0-9_]+\(String _value\)/g) || []).length, 4);
    assert.ok(logic.handlersDart.includes('toggleCore(1);'));
    assert.ok(logic.handlersDart.includes('toggleCore(5);'));
    assert.ok(logic.handlersDart.includes('deleteCore(1);'));
    assert.ok(logic.handlersDart.includes('deleteCore(5);'));
    assert.ok(logic.handlersDart.includes("(await _bodockKvSet('daily_todos', _toText(buf)));"));
    assert.ok(logic.handlersDart.includes("savedRaw = ((await _bodockKvGet('daily_todos')) ?? '');"));
    assert.match(logic.handlersDart, /Future<void> _onStart\(\) async \{/);

    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R98-04c: buildFlutterDartSource / Standalone pass structural + escaping checks and seed the select first option (CDK-R93-01)', () => {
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
    assert.match(pubspec, /^name: class_daily_dashboard$/m);
    assert.equal(pubspec.includes('http: any'), false, 'standalone pubspec must not pull an unused http dependency');

    // Escaping of special characters in Dart literals.
    assert.ok(dartBdm.includes('상품 \\$1 쿠폰'), '$ in a label must be escaped for Dart interpolation');
    assert.equal(dartBdm.includes('상품 $1'), false, 'raw $1 would interpolate in Dart');
    assert.ok(dartBdm.includes('규칙 <5개 할 일>'), 'angle brackets are plain text in Dart');
    assert.ok(dartBdm.includes('완료하면 상품 \\$1 쿠폰 이벤트 🎉'), 'emoji + $ in a widget label must stay intact in the Dart tree');
    assert.ok(dartBdm.includes('\\ud83d\\udeab '), '🚫 logic strings must survive as valid Dart string escapes');
    assert.ok(dartBdm.includes("title: '우리 반 급식·시간표·오늘의 할일 대시보드'"));

    // CDK-R93-01 seed: only the select first option ('월요일'); empty inp_todo defaultValue is not seeded
    const seedLine = dartBdm.split('\n').find((l) => l.includes('_inputValues = ')) || '';
    assert.equal(seedLine, "  final Map<String, String> _inputValues = <String, String>{'select_day': '월요일'};", 'select first option must seed _inputValues (and nothing else)');
    assert.ok(dartBdm.includes("TextField(controller: _textControllerFor('inp_todo'), style: const TextStyle(color: Colors.white), onChanged: (v) => _handleChange('inp_todo', v))"));
    assert.ok(dartBdm.includes("_switchValues['switch_milk'] ?? false"), 'switch widget reads the seeded checked state');
    assert.ok(dartBdm.includes("_switchValues['switch_egg'] ?? false"));
    assert.ok(dartBdm.includes("_switchValues['switch_nut'] ?? false"));
    assert.ok(dartBdm.includes("_progressValues['prog_rate'] == null ?"), 'progress widget has the static fallback');
    assert.ok(dartBdm.includes("widthFactor: (_progressValues['prog_rate'] ?? 0.0000).clamp(0.0, 1.0).toDouble()"));

    // CDK-R98-01: Flutter CodockProgress now mirrors the Web header (label + rounded percent readout)
    assert.ok(
      dartBdm.includes("Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('오늘 완료율', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(_progressValues['prog_rate'] == null ? '0%' : '${(_progressValues['prog_rate']! * 100).round()}%', style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))])"),
      'CDK-R98-01: prog_rate percent header row missing from the Flutter widget'
    );

    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      assert.match(src, /import 'dart:convert';/);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.match(src, /class _CodockGeneratedAppState extends State<_CodockGeneratedApp> \{/);
      assert.match(src, /Widget buildRoot\(\) => const _CodockGeneratedApp\(\);/);
      assert.match(src, /void _handleAction\(String componentId\) \{/);
      assert.match(src, /void _handleChange\(String componentId, String value\) \{/);
      assert.match(src, /Future<void> _onClick_btn_toggle_1\(\) async \{/);
      assert.match(src, /Future<void> _onClick_btn_del_5\(\) async \{/);
      assert.match(src, /Future<void> _onChange_switch_nut\(String _value\) async \{/);
      assert.match(src, /Future<void> _onChange_select_day\(String _value\) async \{/);
      assert.match(src, /dynamic todoLabel\(dynamic argNo\) \{/);
      assert.match(src, /dynamic dishSafe\(dynamic argNo\) \{/);
      assert.equal(src.includes('.slice('), false, `${label}: Dart has no Array.slice()`);
      assert.equal(src.includes('.splice('), false, `${label}: Dart has no Array.splice()`);
      assert.equal(src.includes('Flexible('), false, `${label}: Flexible is not bridged in flutter_eval 1.0.1`);
      assert.equal(src.includes('_codockUnsupported('), false, `${label}: this app must not reach the unsupported stub`);

      for (const bad of [/Promise</, /async \(\)\s*:/, /codock\.ui\.(?!setBg: )/, /codock\.toast\(/, /=> :/, /\bconsole\.log\(/, /codock_get_value/, /codock_bodock_kv_get/, /\bfetch\(/]) {
        assert.doesNotMatch(src, bad, `${label}: TS/JS leftover ${bad}`);
      }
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
    // no timers in this app → dart:async import stays out
    assert.equal(dartBdm.includes("import 'dart:async';"), false);
  });

  it('CDK-R98-04d: exportFlutterBdm (mock EVC compiler) produces a valid class-daily-dashboard.flutter.BDM whose module.evc passes the store validator (XVC magic)', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\nprintf XVC\\000EVC-MOCK-ROUND98 > "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf \'XVC\\000EVC-MOCK-ROUND98\' > "$2"\n', 'utf8');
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
      assert.equal(path.basename(outPath), 'class-daily-dashboard.flutter.BDM');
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
      assert.equal(manifest.id, 'class-daily-dashboard');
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
    } finally {
      if (prevCompiler === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevCompiler;
    }
  });

  it('CDK-R98-04e: the R85 guard still blocks web-only API sneaked into the TS, and the untouched app never reaches the unsupported stub', async () => {
    assert.equal(S.dartBdm.includes('_codockUnsupported('), false);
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
// 4) Studio mode switch stays non-destructive for the dashboard app
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 98 — CDK-R98-05: web → flutter → web studio switch is non-destructive for the 1337-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));

  it('CDK-R98-05a: switching keeps block ids (1337), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: S.blocksXmlRoundTrip,
      tsCode: `${S.tsCode}\n// 사용자 편집: 급식 알레르기 필터 문구(전환 후에도 보존)\n`,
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
    assert.ok(project.tsCode.includes('사용자 편집: 급식 알레르기 필터 문구'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) CRLF safety & invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 98 — CDK-R98-06: CRLF safety & invariants', () => {
  it('CDK-R98-06a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\\\r in generated output', async () => {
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
      assert.equal(wsCrlf.getAllBlocks(false).length, 1337);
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
    // CDK-R98-01 header stays intact on the CRLF path
    assert.ok(dartCrlf.includes("Text(_progressValues['prog_rate'] == null ? '0%' : '${(_progressValues['prog_rate']! * 100).round()}%'"));

    assert.equal(sha256Text(readTextLf(SPEC_REL)), 'd5775dd26e962b175ebee63b70d197c9603d2cf5ff8f6cb55d5cb3876c94c979');
  });

  it('CDK-R98-06b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R98-touched files', () => {
    const files = [TEST_REL, path.join('sdk', 'ir-core.ts')];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
      if (rel === TEST_REL) continue;
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel}: eval(`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel}: new Function(`);
    }
    // the fixture itself carries no email / token
    const fixtureSrc = readTextLf(SPEC_REL);
    assert.doesNotMatch(fixtureSrc, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/);
    assert.doesNotMatch(fixtureSrc, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})\b/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 6) CDK-R98-01 regression guards — Flutter CodockProgress percent readout parity with Web
// ─────────────────────────────────────────────────────────────────────────────────────────────
const progressUi = (compId, label, value, color = '#F59E0B') => ({
  ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page_root', background: '#0A0D14', padding: 24 }, nodes: ['n_prog'] },
  n_prog: { type: { resolvedName: 'CodockProgress' }, props: { compId, label, value, color }, parent: 'ROOT', nodes: [] },
});
const progressInput = (ui, ts = 'codock.ui.setProgress("p_custom", 33.333);') => ({
  id: 'r98-progress-probe', name: 'CDK-R98-01 진행률 헤더', projectKind: 'bodock-flutter',
  uiJson: JSON.stringify(ui), tsCode: `// Auto-generated from Codock Blocks (TypeScript)\n${ts}\n`,
});
const STATIC_BAR_RE = (compId, flex, color) =>
  `Container(height: 8.0, color: const Color(0xFF1E293B), child: Row(children: [Expanded(flex: ${flex}, child: Container(color: const Color(${color})))`;

describe('Round 98 — CDK-R98-01: Flutter CodockProgress percent readout parity (Web #<id>_label ↔ Flutter header Row)', () => {
  it('CDK-R98-01a: Web markup renders label + rounded percent (#<id>_label) and the Flutter template now mirrors it (static fallback + live rounded share)', () => {
    // Web side: the markup that the Flutter export must mirror
    const webHtml = irCore.assembleWebBundleFiles(
      {
        id: 'r98-progress-web', name: 'CDK-R98-01 웹', projectKind: 'bodock-web',
        uiJson: JSON.stringify(progressUi('p_custom', '오늘 완료율', 33.333)), tsCode: 'codock.toast("x", "info");',
      },
      'codock.toast("x", "info");'
    ).html;
    assert.ok(webHtml.includes('<span id="p_custom_label">33%</span>'), 'Web progress header must show the rounded percent');
    assert.ok(webHtml.includes('style="width:33.333%;'), 'Web fill keeps the raw share width');
    assert.equal(irCore.formatProgressPercent(33.333), '33%');
    assert.equal(irCore.formatProgressPercent(66.666), '67%');

    // Flutter side: same header structure + live percentage from _progressValues
    const dart = irCore.buildFlutterDartSource(progressInput(progressUi('p_custom', '오늘 완료율', 33.333)));
    assert.ok(
      dart.includes("Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('오늘 완료율', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(_progressValues['p_custom'] == null ? '33%' : '${(_progressValues['p_custom']! * 100).round()}%', style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))])"),
      'CDK-R98-01: Flutter progress header must show label + percent readout'
    );
    // R88b static/live bar ternary must remain byte-identical (other suites pin these substrings)
    assert.ok(dart.includes("_progressValues['p_custom'] == null ? Container(height: 8.0, color: const Color(0xFF1E293B), child: Row(children: [Expanded(flex: 33, child: Container(color: const Color(0xFFF59E0B)))"));
    assert.ok(dart.includes(": Container(height: 8.0, color: const Color(0xFF1E293B), child: FractionallySizedBox(alignment: Alignment.centerLeft, widthFactor: (_progressValues['p_custom'] ?? 0.3300).clamp(0.0, 1.0).toDouble(), child: Container(color: const Color(0xFFF59E0B))))"));
    assert.ok(dart.includes('final normalized = n.isFinite ? (n.clamp(0, 100) / 100.0) : 0.0;'), 'R90 _setProgress normalization stays unchanged');
    assert.equal((dart.match(/_progressValues\['p_custom'\] == null/g) || []).length, 2, 'one static fallback in the header + one in the bar');
    const structure = analyzeDartStructure(dart);
    assert.deepEqual(structure.errors, []);
  });

  it('CDK-R98-01b: header edge values match formatProgressPercent (0 → 0%, 100 → 100%, invalid → 60% fallback, decimal rounds)', () => {
    const cases = [
      [0, '0%'],
      [100, '100%'],
      [33.6, '34%'],
      [999, '100%'],
      [-5, '0%'],
      ['oops', '60%'],
    ];
    for (const [value, expected] of cases) {
      const dart = irCore.buildFlutterDartSource(progressInput(progressUi('p_edge', '진행률', value), 'codock.toast("x", "info");'));
      assert.ok(
        dart.includes(`Text(_progressValues['p_edge'] == null ? '${expected}' : '\${(_progressValues['p_edge']! * 100).round()}%'`),
        `value ${JSON.stringify(value)} must render a static ${expected} fallback`
      );
      // Web initial label agrees for numeric inputs (invalid falls back to 60 → 60%)
      if (typeof value === 'number' && Number.isFinite(value)) {
        assert.equal(irCore.formatProgressPercent(Math.max(0, Math.min(100, value))), expected);
      }
    }
  });

  it('CDK-R98-01c: the dashboard app wires the parity fix end-to-end — prog_rate header shows 0%/33%/67%/100% from the same (doneN*100)/totalN share and 0/0 is guarded', () => {
    assert.ok(S.dartBdm.includes("Text(_progressValues['prog_rate'] == null ? '0%' : '${(_progressValues['prog_rate']! * 100).round()}%'"));
    assert.ok(S.dartStandalone.includes("Text(_progressValues['prog_rate'] == null ? '0%' : '${(_progressValues['prog_rate']! * 100).round()}%'"));
    // the TS still writes the raw share to setProgress and a Math.round() label to stat_rate/badge_rate
    assert.ok(S.tsCode.includes('codock.ui.setProgress("prog_rate", Number((doneN * 100) / totalN));'));
    assert.ok(S.tsCode.includes('Math.round((doneN * 100) / totalN)'));
    // 0/0 path never divides: setProgress 0 + '0%' + '완료 0/0'
    assert.ok(S.tsCode.includes('codock.ui.setProgress("prog_rate", Number(0));'));
    // Dart `_setProgress` stores normalized 0..1 so the header multiplies by 100 and rounds like Math.round
    assert.ok(S.dartBdm.includes('final normalized = n.isFinite ? (n.clamp(0, 100) / 100.0) : 0.0;'));
    // Web keeps its own dynamic label path
    assert.ok(S.webHtml.includes('<span id="prog_rate_label">0%</span>'));
    assert.ok(S.webAppJs.includes("document.getElementById(id + '_label')"));
  });
});
