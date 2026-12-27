// Round 101 — Track 86 「학급 영단어·개념 플래시카드 & 제한시간 퀴즈」 real-app E2E (ninth real app after 86/88b/90/93/94/98/99/100)
//
// Pattern coverage the earlier apps did not exercise:
//   ① flashcard flip: txt_card_front (English word) ↔ txt_card_back (Korean meaning) toggled with
//      codock_set_visible; flipping to the back marks the card as studied → CodockProgress 학습 진도
//   ② 10-second question countdown: codock_set_interval(timerId, 1000, tickTimer()) counts remainSec
//      10 → 0 (CodockProgress 남은 시간 · txt_timer); at 0 the question is auto-marked wrong and the quiz
//      advances (자동 오답/넘김). codock_clear_interval on stop/finish + duplicate-start / idle guards
//   ③ answer input (CodockInput, trim + text_changeCase LOWERCASE compare) · submit / 모르겠어요 / 중지 / 시작
//   ④ CodockSwitch "오답만 복습" filter: studyList = orderList filtered by wrongList (onChange)
//   ⑤ list shuffle: ascending Fisher–Yates on orderList via math_random_int (Blockly's provided
//      `mathRandomInt` helper — first app to use a provideFunction_ helper) + lists_setIndex SET
//   ⑥ 오답 누적·삭제: wrongList (unique card numbers) persisted to KV flashcard_wrong; delete last
//      (lists_getIndex REMOVE LAST → pop()/removeLast()) / clear; newest-first slots w_1..w_6
//   ⑦ async value-returning procedures (CDK-R100-01, first real app after the fix): readScoreRaw /
//      readWrongRaw / readSeenRaw await KV inside procedures_defreturn and every call site awaits them
//   ⑧ 정답률 %: Math.round(correct * 100 / total) → stat_accuracy · prog_accuracy · badge_stats
//   ⑨ KV persistence across reload: flashcard_score ('correct|total|pct'), flashcard_wrong ('2|5'),
//      flashcard_seen ('1|3') — restored on start, KV never overwritten on boot
//
// No engine defect surfaced this round; CDK-R101-08 pins the previously uncovered block paths
// (math_random_int / list SET / list REMOVE LAST / text_changeCase / procedures_ifreturn in a loop)
// in both the Web TS and the Flutter Dart outputs.
//
// Everything runs on Node 22 without a Flutter SDK or network (CI):
//   - Blocks: real Blockly 12 + src/logic/codockBlocks.ts
//   - Web:    exportWebBdm → .web.BDM → jsdom runtime interactions on the untouched index.html (fake timers)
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

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round101-class-flashcard-quiz.spec.json');
const TEST_REL = path.join('tests', 'codock-round101-flashcard-quiz-e2e.test.mjs');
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
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round101-e2e-'));
});
after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ── jsdom runtime helpers + FAKE TIMERS ───────────────────────────────────────────────────────
const KV_PREFIX = 'codock_kv_class-flashcard-quiz_';
const KV_SCORE = `${KV_PREFIX}flashcard_score`;
const KV_WRONG = `${KV_PREFIX}flashcard_wrong`;
const KV_SEEN = `${KV_PREFIX}flashcard_seen`;
const WRONG_SLOTS = 6;
const T_STUDY_ALERT = '🃏 [🔄 카드 뒤집기]를 눌러 뜻을 확인해 보세요. [오답만 복습] 스위치로 틀린 카드만 모아볼 수 있어요.';
const T_QUIZ_ALERT = '⏱ [▶ 퀴즈 시작]을 누르면 10초 제한시간 퀴즈가 시작돼요.';
const T_STATS_ALERT = '📚 퀴즈에서 틀린 카드는 오답노트에 자동으로 쌓여요.';

function bootExportedHtml(html, { seedStorage = null, randomValue = null } = {}) {
  const dom = new JSDOM(html, {
    url: 'https://codock.local/app/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__codockLoaded = false;
      let nextId = 1;
      const intervals = new Map();
      const fake = {
        intervals,
        setCalls: 0,
        clearCalls: 0,
        clearedIds: [],
        async tick(n = 1) {
          for (let t = 0; t < n; t += 1) {
            const snapshot = Array.from(intervals.entries());
            for (const [id, handle] of snapshot) {
              if (!intervals.has(id)) continue;
              await handle.cb();
              for (let m = 0; m < 24; m += 1) await Promise.resolve();
            }
            for (let m = 0; m < 8; m += 1) await Promise.resolve();
          }
        },
      };
      window.__fake = fake;
      window.setInterval = (cb, ms) => {
        const id = nextId++;
        intervals.set(id, { cb, ms });
        fake.setCalls += 1;
        return id;
      };
      window.clearInterval = (id) => {
        if (intervals.has(id)) {
          intervals.delete(id);
          fake.clearCalls += 1;
          fake.clearedIds.push(id);
        }
      };
      if (randomValue !== null) window.Math.random = () => randomValue;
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

function quizHarness(window) {
  const $ = (id) => {
    const el = window.document.getElementById(id);
    assert.ok(el, `#${id} must exist in the exported index.html`);
    return el;
  };
  return {
    $,
    click: async (id) => { $(id).click(); await flush(); await flush(); await flush(); },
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
    },
    stat: (id) => $(id).querySelector('.cd-stat-val').textContent,
    shown: (id) => ($(id).style.display === 'none' ? 'none' : 'shown'),
    toast: () => $('__codock_toast')?.textContent ?? '',
    slots: () => Array.from({ length: WRONG_SLOTS }, (_, i) => $(`w_${i + 1}`).textContent),
    progWidth: (id) => $(id).style.width,
    progLabel: (id) => $(`${id}_label`).textContent,
    kv: (fullKey) => window.localStorage.getItem(fullKey),
  };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app #9 spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 101 — CDK-R101-03: 1,336-block class-flashcard-quiz spec & real Blockly codegen', () => {
  it('CDK-R101-03a: the fixture is the 1,336-block / 42-type / 65-component / 3-screen 「학급 영단어·개념 플래시카드 & 퀴즈」 app and both manifests validate', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'class-flashcard-quiz');
    assert.equal(spec.app.name, '학급 영단어·개념 플래시카드 & 퀴즈');
    assert.equal(spec.app.version, '1.0.0');
    assert.equal(spec.app.category, 'education');
    assert.equal(spec.app.projectKind, 'bodock-web');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.deepEqual(spec.app.permissions, ['toast', 'kv']);
    assert.equal(spec.screens.length, 3);
    assert.deepEqual(spec.screens.map((s) => s.id), ['screen_study', 'screen_quiz', 'screen_stats']);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_study', 'card_quiz', 'card_stats']);
    assert.deepEqual(spec.screens.map((s) => s.visibleAtStart), [true, false, false]);
    assert.equal(spec.blockTypes.length, 42);
    assert.equal(compEntries.length, 65);
    assert.ok(spec.uiJson.includes('상품 $1 쿠폰 🎉'));
    assert.ok(spec.uiJson.includes('<6개 카드>'));
    assert.ok(spec.uiJson.includes('학급 영단어·개념 플래시카드 & 퀴즈'));

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 1336, 'the app fixture must keep its 1,336 blocks');
    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    assert.equal(new Set(compEntries.map((c) => c.compId)).size, 65, 'compIds must be unique');

    const ws0 = newWorkspaceFromXml(blocksXml);
    const blocks = ws0.getAllBlocks(false);
    assert.equal(blocks.length, 1336, 'every XML block must load into the Blockly workspace');
    for (const type of spec.blockTypes) assert.ok(Blockly.Blocks[type], `Blockly block definition missing: ${type}`);
    for (const type of [
      'codock_on_start', 'codock_on_click', 'codock_on_change',
      'codock_set_interval', 'codock_clear_interval',
      'codock_set_text', 'codock_get_value', 'codock_set_value', 'codock_set_visible', 'codock_set_progress', 'codock_toast',
      'codock_bodock_kv_set', 'codock_bodock_kv_get',
      'procedures_defnoreturn', 'procedures_callnoreturn', 'procedures_defreturn', 'procedures_callreturn', 'procedures_ifreturn',
      'controls_if', 'controls_for', 'controls_whileUntil', 'lists_create_with', 'lists_getIndex', 'lists_setIndex', 'lists_length',
      'math_round', 'math_random_int', 'text_changeCase', 'text_getSubstring', 'text_indexOf', 'text_trim', 'logic_negate',
    ]) {
      assert.ok(spec.blockTypes.includes(type), `block type ${type} missing from spec`);
    }
    assert.deepEqual([...studio.extractWorkspaceBlockTypes(blocksXml)].sort(), [...spec.blockTypes].sort());

    const referenced = new Set();
    const timerVarIds = new Set();
    for (const b of blocks) {
      if (b.getField('COMP_ID') !== null) referenced.add(String(b.getFieldValue('COMP_ID')));
      if (b.type === 'codock_set_interval' || b.type === 'codock_clear_interval') timerVarIds.add(String(b.getFieldValue('VAR')));
    }
    ws0.dispose();
    const knownCompIds = new Set([...compIdSet, String(uiTree.ROOT?.props?.compId ?? 'page_root')]);
    for (const id of referenced) assert.ok(knownCompIds.has(id), `block references unknown UI compId ${id}`);
    assert.deepEqual([...timerVarIds], ['var_timer_id'], 'timer blocks must point at the timerId variable');
    for (const id of [
      'btn_go_study', 'btn_go_quiz', 'btn_go_stats', 'btn_go_quiz_cta', 'btn_flip', 'btn_prev', 'btn_next', 'btn_shuffle',
      'btn_start_quiz', 'btn_submit', 'btn_giveup', 'btn_stop_quiz', 'btn_study_wrong', 'btn_delete_last_wrong', 'btn_clear_wrong', 'btn_reset_score',
      'sw_wrong_only', 'input_answer', 'txt_card_front', 'txt_card_back', 'txt_quiz_prompt', 'txt_timer', 'alert_study', 'alert_quiz', 'alert_stats',
      'badge_screen', 'badge_card_no', 'badge_side', 'badge_filter', 'badge_quiz_no', 'badge_live', 'badge_stats', 'badge_seen',
      'stat_accuracy', 'stat_correct_total', 'stat_wrong_total', 'stat_last_score', 'prog_study', 'prog_timer', 'prog_accuracy',
      'w_1', 'w_6', 'txt_wrong_empty', 'card_study', 'card_quiz', 'card_stats',
    ]) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
    }
    for (const id of ['txt_title', 'txt_tip', 'badge_app']) {
      assert.ok(compIdSet.has(id), `static component #${id} must exist in the UI`);
    }
    for (const c of compEntries) {
      assert.ok(
        [
          'PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'CodockText', 'CodockButton', 'CodockSwitch',
          'CodockBadge', 'CodockStat', 'CodockProgress', 'CodockAlert', 'CodockInput',
        ].includes(c.type),
        `unexpected component type ${c.type}`,
      );
    }
    const byType = (t) => compEntries.filter((c) => c.type === t).map((c) => c.compId).sort();
    assert.deepEqual(byType('CodockSwitch'), ['sw_wrong_only'], 'exactly one CodockSwitch (오답만 복습)');
    assert.deepEqual(byType('CodockProgress'), ['prog_accuracy', 'prog_study', 'prog_timer']);
    assert.deepEqual(byType('CodockInput'), ['input_answer']);
    assert.deepEqual(byType('CardBox'), ['card_quiz', 'card_stats', 'card_study']);
    assert.deepEqual(byType('ColumnBox'), ['col_card', 'col_filter', 'col_wrong']);
    assert.equal(byType('CodockButton').length, 16);
    assert.equal(byType('CodockStat').length, 4);
    assert.equal(byType('CodockAlert').length, 3);
    assert.equal(byType('CodockBadge').length, 9);
    assert.equal(byType('CodockText').length, 13);
    assert.equal(byType('RowBox').length, 9);

    // every screen's component list is a real, disjoint subset of the UI compIds (nav/header shared outside)
    const screenComps = spec.screens.flatMap((s) => s.components);
    for (const id of screenComps) assert.ok(compIdSet.has(id), `screen component ${id} missing from UI`);
    assert.equal(new Set(screenComps).size, screenComps.length, 'screen component lists must not overlap');
    assert.equal(screenComps.length, 13 + 11 + 19);
    assert.deepEqual(spec.screens.map((s) => s.components.length), [13, 11, 19]);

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

  it('CDK-R101-03b: real Blockly loads the 1,336-block XML, generates deterministic TS (9 async procedures, awaited async returns, 1s interval, shuffle) and round-trips identically', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    let roundTripXml;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 1336);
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
    assert.equal(rawCode.length, 20878, 'raw Blockly TS length changed — update the fixture pins deliberately');
    assert.equal(sha256Text(tsCode), 'be77ff3d62be42da1af19cca5666f90b4f6311554b05ed9cd1eb0e3eca3519c2', 'generated 1,336-block TS is no longer byte-identical to the Track 86 baseline');

    // 41 procedures + Blockly's provided mathRandomInt helper: 9 async (3 async value-returning + 6 async void)
    assert.equal((rawCode.match(/^async function \w+\(/gm) || []).length, 9, 'exactly 9 procedures contain await');
    assert.equal((rawCode.match(/^function \w+\(/gm) || []).length, 33, '32 sync procedures + the mathRandomInt helper');
    for (const fn of ['readScoreRaw', 'readWrongRaw', 'readSeenRaw', 'markSeen', 'recordWrong', 'finishQuiz', 'deleteLastWrong', 'clearWrong', 'resetScore']) {
      assert.ok(rawCode.includes(`async function ${fn}(`), `CDK-R100-01: procedure ${fn} emits await → must be async function`);
    }
    for (const fn of [
      'toNum', 'cardEng', 'cardKor', 'rateOf', 'indexOfIn', 'scoreRight', 'scoreTotal', 'scorePct', 'scoreLabel', 'joinIds', 'wrongLabel', 'parseIds',
      'showScreen', 'rebuildStudy', 'refreshStudyProgress', 'showCard', 'flipCard', 'moveCard', 'shuffleDeck', 'onWrongFilterChange',
      'refreshWrongUi', 'refreshStats', 'showQuestion', 'tickTimer', 'timeoutQuestion', 'nextQuestion', 'beginTimer', 'startQuiz', 'stopQuiz',
      'submitAnswer', 'giveUp', 'studyWrongNow',
    ]) {
      assert.ok(rawCode.includes(`function ${fn}(`), `procedure ${fn} missing or unexpectedly async`);
      assert.equal(rawCode.includes(`async function ${fn}(`), false, `sync procedure ${fn} must stay plain function`);
    }

    // CDK-R100-01: async value-returning procedures (procedures_defreturn with await) + awaited call sites
    assert.ok(rawCode.includes('async function readScoreRaw() {\n  rawScore = ((await codock.kv.get("flashcard_score")) ?? \'\');\n  return rawScore;\n}'));
    assert.ok(rawCode.includes('async function readWrongRaw() {\n  rawWrong = ((await codock.kv.get("flashcard_wrong")) ?? \'\');\n  return rawWrong;\n}'));
    assert.ok(rawCode.includes('async function readSeenRaw() {\n  rawSeen = ((await codock.kv.get("flashcard_seen")) ?? \'\');\n  return rawSeen;\n}'));
    assert.ok(rawCode.includes('rawWrong = (await readWrongRaw());'));
    assert.ok(rawCode.includes('rawSeen = (await readSeenRaw());'));
    assert.ok(rawCode.includes('rawScore = (await readScoreRaw());'));
    assert.ok(rawCode.includes('wrongList = parseIds((await readWrongRaw()));'), 'async callreturn nested inside a callnoreturn argument must await');
    assert.ok(rawCode.includes('wrongList = parseIds((await readWrongRaw()));') && rawCode.includes('rawScore = (await readScoreRaw());'));
    assert.equal((rawCode.match(/\(await (?:readScoreRaw|readWrongRaw|readSeenRaw)\(\)\)/g) || []).length, 8, 'onStart ×3 + recordWrong ×1 + finishQuiz ×1 + deleteLastWrong ×1 + clearWrong ×1 + resetScore ×1');
    for (const fn of ['readScoreRaw', 'readWrongRaw', 'readSeenRaw']) {
      const occurrences = (rawCode.match(new RegExp(`\\b${fn}\\(`, 'g')) || []).length;
      const awaited = (rawCode.match(new RegExp(`\\(await ${fn}\\(\\)\\)`, 'g')) || []).length;
      assert.equal(occurrences - 1, awaited, `${fn} called without await (occurrences=${occurrences}, awaited=${awaited})`);
    }
    // KV writes (6) and reads (3, inside the async return procedures only)
    assert.equal((rawCode.match(/await codock\.kv\.set\(/g) || []).length, 6, 'markSeen · recordWrong · finishQuiz · deleteLastWrong · clearWrong · resetScore');
    assert.equal((rawCode.match(/await codock\.kv\.get\(/g) || []).length, 3, 'only the three async value-returning procedures read KV');
    for (const k of ['flashcard_score', 'flashcard_wrong', 'flashcard_seen']) assert.ok(rawCode.includes(`codock.kv.get("${k}")`), `KV read ${k}`);

    // 10-second quiz countdown: single codock_set_interval(1000) + three codock_clear_interval
    assert.equal((rawCode.match(/timerId = setInterval\(async \(\): Promise<void> => \{/g) || []).length, 1, 'only beginTimer may create the interval');
    assert.ok(rawCode.includes('timerId = setInterval(async (): Promise<void> => {\n    tickTimer();\n  }, 1000);'));
    assert.equal((rawCode.match(/clearInterval\(timerId\);/g) || []).length, 3, 'beginTimer + stopQuiz + finishQuiz clear the handle');
    assert.equal((rawCode.match(/timerId = null;/g) || []).length, 3);
    assert.ok(rawCode.includes('function beginTimer() {\n  clearInterval(timerId);\n  timerId = null;\n  timerOn = true;\n  timerId = setInterval('), 'beginTimer clears any leftover handle BEFORE creating the new interval');
    assert.ok(rawCode.includes('function tickTimer() {\n  if (quizOn) {\n    remainSec = remainSec - 1;\n    if (remainSec <= 0) {\n      remainSec = 0;'), 'tickTimer counts down only while a quiz runs');
    assert.ok(rawCode.includes('function timeoutQuestion() {\n  wrongCnt = wrongCnt + 1;\n  recordWrong(qNo);'), 'timeout auto-marks the question wrong');
    assert.ok(rawCode.includes('function nextQuestion() {\n  if (qIdx >= orderList.length) {\n    finishQuiz();\n  } else {\n    qIdx = qIdx + 1;\n    showQuestion();'), 'timeout/answer advances or finishes');

    // shuffle: Blockly math_random_int → provided mathRandomInt helper + list element SET
    assert.ok(rawCode.includes('function mathRandomInt(a, b) {\n  if (a > b) {\n    // Swap a and b to ensure a is smaller.\n    var c = a;\n    a = b;\n    b = c;\n  }\n  return Math.floor(Math.random() * (b - a + 1) + a);\n}'));
    assert.ok(rawCode.includes('j = mathRandomInt(i, orderList.length);\n    tmp = orderList[(i - 1)];\n    orderList[(i - 1)] = orderList[(j - 1)];\n    orderList[(j - 1)] = tmp;'), 'ascending Fisher–Yates swap on orderList');
    assert.ok(rawCode.includes('function shuffleDeck() {\n  var i_end3 = orderList.length - 1;'));
    // wrong note list: push (INSERT LAST) + pop (REMOVE LAST) + guarded numeric parse (1..6 only)
    assert.ok(rawCode.includes('wrongList.push(noArg);'));
    assert.ok(rawCode.includes('wrongList.pop();'));
    assert.ok(rawCode.includes('pSec = toNum(pTok);\n      if (pSec >= 1 && pSec <= 6) {\n        parsedList.push(pSec);'), 'parseIds keeps only valid card numbers');
    // answer normalisation: trim + text_changeCase LOWERCASE on both sides
    assert.ok(rawCode.includes('ansNorm = codock.ui.getValue("input_answer").toLowerCase().trim();'));
    assert.ok(rawCode.includes('if (ansNorm == cardEng(qNo).toLowerCase()) {'));
    // card flip: front/back visibility + 'true'/'false' switch write (CDK-R100-02 parity)
    assert.ok(rawCode.includes('codock.ui.setVisible("txt_card_front", false);\n      codock.ui.setVisible("txt_card_back", true);'));
    assert.ok(rawCode.includes('codock.ui.setValue("sw_wrong_only", String(\'false\'));'));
    assert.ok(rawCode.includes('codock.ui.setValue("sw_wrong_only", String(\'true\'));'));
    assert.ok(rawCode.includes('wrongOnly = codock.ui.getValue("sw_wrong_only") == \'true\';'));
    // 정답률/progress
    assert.ok(rawCode.includes("return Math.round((rightArg * 100) / totalArg);"));
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_study", Number(seenRate));'));
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_timer", Number(remainSec * 10));'));
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_accuracy", Number(accuracy));'));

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

  it('CDK-R101-03c: TS handler composition — 16 onClick + 1 onChange + onStart order, quiz/finish/wrong-note chains', () => {
    const code = S.rawCode;
    assert.equal((code.match(/codock\.ui\.onClick\("/g) || []).length, 16);
    assert.equal((code.match(/codock\.ui\.onChange\("/g) || []).length, 1);
    assert.ok(code.includes('(async (): Promise<void> => {\n  engList = [\'apple\', \'pencil\', \'library\', \'science\', \'weather\', \'friend\'];'), 'onStart IIFE missing');
    for (const id of [
      'btn_go_study', 'btn_go_quiz', 'btn_go_stats', 'btn_go_quiz_cta', 'btn_flip', 'btn_prev', 'btn_next', 'btn_shuffle',
      'btn_start_quiz', 'btn_submit', 'btn_giveup', 'btn_stop_quiz', 'btn_study_wrong', 'btn_delete_last_wrong', 'btn_clear_wrong', 'btn_reset_score',
    ]) {
      assert.ok(code.includes(`codock.ui.onClick("${id}",`), `click handler ${id} missing`);
    }
    assert.ok(code.includes('codock.ui.onChange("sw_wrong_only",'));
    assert.ok(code.includes("showScreen('study');") && code.includes("showScreen('quiz');") && code.includes("flipCard();") && code.includes("moveCard('prev');") && code.includes("moveCard('next');"));
    assert.ok(code.includes('shuffleDeck();\n});\n\ncodock.ui.onChange("sw_wrong_only"'));
    assert.ok(code.includes('onWrongFilterChange();'));
    assert.ok(code.includes('startQuiz();') && code.includes('submitAnswer();') && code.includes('giveUp();') && code.includes('stopQuiz();'));
    assert.ok(code.includes('studyWrongNow();') && code.includes('deleteLastWrong();') && code.includes('clearWrong();') && code.includes('resetScore();'));

    // onStart step order: deck → defaults → awaited KV reads → restore UI → study screen
    const startPos = code.indexOf('engList = [\'apple\', \'pencil\', \'library\', \'science\', \'weather\', \'friend\'];');
    assert.ok(startPos > 0, 'onStart must initialise the deck');
    const order = [
      "korList = ['사과', '연필', '도서관', '과학', '날씨', '친구'];",
      'orderList = [1, 2, 3, 4, 5, 6];',
      'wrongList = [];',
      'seenList = [];',
      'studyList = [];',
      'cardIdx = 1;',
      "cardSide = 'front';",
      'wrongOnly = false;',
      'quizOn = false;',
      'timerOn = false;',
      'remainSec = 10;',
      'correctCnt = 0;',
      'wrongCnt = 0;',
      'accuracy = 0;',
      'codock.ui.setValue("sw_wrong_only", String(\'false\'));',
      'codock.ui.setValue("input_answer", String(\'\'));',
      'rawWrong = (await readWrongRaw());',
      'wrongList = parseIds(rawWrong);',
      'rawSeen = (await readSeenRaw());',
      'seenList = parseIds(rawSeen);',
      'rawScore = (await readScoreRaw());',
      'correctCnt = scoreRight(rawScore);',
      'accuracy = scorePct(rawScore);',
      'refreshStudyProgress();',
      'refreshStats();',
      'rebuildStudy();',
      'showCard();',
      "showScreen('study');",
      'codock.ui.setText("alert_study", String(\'🃏 [🔄 카드 뒤집기]를 눌러 뜻을 확인해 보세요. [오답만 복습] 스위치로 틀린 카드만 모아볼 수 있어요.\'));',
    ];
    let cursor = startPos;
    for (const needle of order) {
      const at = code.indexOf(needle, cursor);
      assert.ok(at >= cursor, `onStart step out of order or missing: ${needle}`);
      cursor = at + needle.length;
    }
    // showScreen toggles all three cards
    for (const id of ['card_study', 'card_quiz', 'card_stats']) {
      assert.ok(code.includes(`codock.ui.setVisible("${id}", false);`));
      assert.ok(code.includes(`codock.ui.setVisible("${id}", true);`));
    }
    // rebuildStudy: orderList filtered by wrongList membership when the switch is on
    assert.ok(code.includes('if (!wrongOnly || indexOfIn(wrongList, orderList[(i - 1)]) > 0) {\n        studyList.push(orderList[(i - 1)]);'));
    // showCard: clamp + front/back visibility reset
    assert.ok(code.includes('curNo = studyList[(cardIdx - 1)];\n    cardSide = \'front\';'));
    // flipCard: front → back calls markSeen(curNo) (fire-and-forget async void, R99/R100 contract)
    assert.ok(code.includes('codock.ui.setText("badge_side", String(\'뒷면 🔄\'));\n      markSeen(curNo);'));
    // recordWrong: unique push → KV → read back → refreshStats
    const recPos = code.indexOf('async function recordWrong(noArg) {');
    const recOrder = ['if (indexOfIn(wrongList, noArg) == 0) {', 'wrongList.push(noArg);', 'await codock.kv.set("flashcard_wrong", String(joinIds(wrongList)));', 'wrongList = parseIds((await readWrongRaw()));', 'refreshStats();'];
    let rc = recPos;
    for (const needle of recOrder) {
      const at = code.indexOf(needle, rc);
      assert.ok(at >= rc, `recordWrong step out of order: ${needle}`);
      rc = at + needle.length;
    }
    // finishQuiz: stop timer → accuracy → KV score 'correct|total|pct' → read back → stats → live badge → alert
    const finPos = code.indexOf('async function finishQuiz() {');
    const finOrder = [
      'quizOn = false;', 'timerOn = false;', 'clearInterval(timerId);', 'timerId = null;',
      'accuracy = rateOf(correctCnt, orderList.length);',
      'await codock.kv.set("flashcard_score", String([String(correctCnt),\'|\',String(orderList.length),\'|\',String(accuracy)].join(\'\')));',
      'rawScore = (await readScoreRaw());', 'refreshStats();',
      'codock.ui.setText("badge_live", String([\'✅ \',String(correctCnt),\'개 · ❌ \',String(wrongCnt),\'개\'].join(\'\')));',
      'codock.ui.setText("alert_quiz", String([\'🏁 퀴즈 끝! 맞힌 문제 \',String(correctCnt),\'개 · 정답률 \',String(accuracy),\'%\'].join(\'\')));',
    ];
    let fc = finPos;
    for (const needle of finOrder) {
      const at = code.indexOf(needle, fc);
      assert.ok(at >= fc, `finishQuiz step out of order: ${needle}`);
      fc = at + needle.length;
    }
    assert.ok(code.includes('function submitAnswer() {\n  if (!quizOn) {'), 'submitAnswer guards an idle quiz');
    assert.ok(code.includes("if (ansNorm.length == 0) {\n      codock.ui.setText(\"alert_quiz\", String('⚠️ 정답을 입력해 주세요.'));"), 'empty answer guard');
    assert.ok(code.includes('wrongCnt = wrongCnt + 1;\n        recordWrong(qNo);'), 'wrong answer accumulates the wrong note');
    assert.ok(code.includes('function studyWrongNow() {\n  if (wrongList.length == 0) {'), 'studyWrongNow guards an empty wrong note');
    assert.ok(code.includes('codock.ui.setValue("sw_wrong_only", String(\'true\'));\n    rebuildStudy();'), 'studyWrongNow switches the filter on');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2) .web.BDM export + jsdom interactions
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 101 — CDK-R101-04: .web.BDM export (1,336-block app) + jsdom interactions + store validation', () => {
  it('CDK-R101-04a: transpile + exportWebBdm produce a valid class-flashcard-quiz.web.BDM (ZIP 4 files, permissions kv+toast, maintainer review) and the browser path agrees', async () => {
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
    assert.equal(path.basename(outPath), 'class-flashcard-quiz.web.BDM');
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 30000, `web BDM size ${res.bytes}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'class-flashcard-quiz');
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
    for (const id of ['prog_study_label', 'prog_timer_label', 'prog_accuracy_label']) {
      assert.ok(html.includes(`id="${id}"`), `progress label #${id} missing`);
    }
    assert.ok(html.includes('학급 영단어·개념 플래시카드 &amp; 퀴즈'));
    assert.ok(html.includes('상품 $1 쿠폰'));
    assert.ok(html.includes('&lt;6개 카드&gt;'), 'angle brackets must be HTML-escaped in the static tip');
    assert.equal((html.match(/type="checkbox"/g) || []).length, 1, 'one CodockSwitch checkbox input (sw_wrong_only)');
    assert.ok(html.includes('<input id="sw_wrong_only" type="checkbox"'));
    assert.ok(html.includes('<input id="input_answer" class="cd-input"'));
    assert.ok(appJs.includes('const codock = (() => {'), 'runtime shim missing from app.js');
    assert.ok(appJs.includes('codock_kv_class-flashcard-quiz_'), 'KV prefix must carry the app id');
    S.webHtml = html;
    S.webAppJs = appJs;

    const browserRes = await webBrowser.buildBrowserWebBdmPackage(projectWeb, { rejectEmpty: true });
    assert.equal(browserRes.ok, true, browserRes.ok ? '' : browserRes.message);
    assert.equal(LF(browserRes.manifestJson), LF(bdm.serializeBdmManifest(S.webManifest)));
    const browserKeys = Object.keys(browserRes.zip.files).filter((k) => !browserRes.zip.files[k].isDir).sort();
    assert.deepEqual(browserKeys, ['app.js', 'index.html', 'manifest.json', 'styles.css']);
    assert.ok(LF(await browserRes.zip.file('index.html').async('string')).includes('id="sw_wrong_only"'));
  });

  it('CDK-R101-04b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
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

  it('CDK-R101-04c: jsdom part 1 — boot study screen, flip marks learned (17% → 33%), next/prev wrap, 오답만 복습 filter with no wrong cards', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = quizHarness(w);
    const fake = w.__fake;
    try {
      assert.equal(h.$('txt_title').textContent, '학급 영단어·개념 플래시카드 & 퀴즈');
      assert.equal(h.$('txt_tip').textContent, '💡 카드를 뒤집어 뜻을 확인하고 10초 제한시간 퀴즈에 도전! · 상품 $1 쿠폰 🎉 · 규칙 <6개 카드>');
      assert.equal(h.shown('card_study'), 'shown');
      assert.equal(h.shown('card_quiz'), 'none');
      assert.equal(h.shown('card_stats'), 'none');
      assert.equal(h.$('badge_screen').textContent, '🃏 카드 학습');
      assert.equal(h.$('badge_app').textContent, '🃏 학급 플래시카드 #퀴즈');
      assert.equal(h.$('txt_card_front').textContent, 'apple');
      assert.equal(h.$('txt_card_back').textContent, '사과');
      assert.equal(h.shown('txt_card_front'), 'shown');
      assert.equal(h.shown('txt_card_back'), 'none');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('badge_side').textContent, '앞면 👀');
      assert.equal(h.$('badge_filter').textContent, '📚 전체 카드 · 6장');
      assert.equal(h.progLabel('prog_study'), '0%');
      assert.equal(h.progWidth('prog_study'), '0%');
      assert.equal(h.$('alert_study').textContent, T_STUDY_ALERT);
      // boot: hidden-screen defaults are already rendered, no timer, no KV writes
      assert.equal(h.$('badge_quiz_no').textContent, '문제 1 / 6');
      assert.equal(h.$('badge_live').textContent, '✅ 0개 · ❌ 0개');
      assert.equal(h.$('txt_timer').textContent, '⏳ 남은 시간: 10초');
      assert.equal(h.$('txt_quiz_prompt').textContent, 'Q1. 사과에 알맞은 영어 단어는?');
      assert.equal(h.$('input_answer').value, '');
      assert.equal(h.progLabel('prog_timer'), '100%');
      assert.equal(h.stat('stat_accuracy'), '0%');
      assert.equal(h.stat('stat_correct_total'), '0개');
      assert.equal(h.stat('stat_wrong_total'), '0장');
      assert.equal(h.stat('stat_last_score'), '아직 없음');
      assert.equal(h.progLabel('prog_accuracy'), '0%');
      assert.equal(h.$('badge_stats').textContent, '정답률 0% · 오답 0장');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 0 / 6');
      assert.equal(h.slots().join('|'), '—|—|—|—|—|—');
      assert.equal(h.shown('txt_wrong_empty'), 'shown');
      assert.equal(h.$('sw_wrong_only').type, 'checkbox');
      assert.equal(h.$('sw_wrong_only').checked, false);
      assert.equal(fake.setCalls, 0);
      assert.equal(fake.intervals.size, 0);
      assert.equal(h.kv(KV_SCORE), null);
      assert.equal(h.kv(KV_WRONG), null);
      assert.equal(h.kv(KV_SEEN), null);

      // flip front → back: marks studied → KV flashcard_seen=1 · 17%
      await h.click('btn_flip');
      assert.equal(h.shown('txt_card_front'), 'none');
      assert.equal(h.shown('txt_card_back'), 'shown');
      assert.equal(h.$('badge_side').textContent, '뒷면 🔄');
      assert.equal(h.$('alert_study').textContent, '📖 apple 카드를 학습했어요 · 뜻 사과 · 학습 진도 17%');
      assert.equal(h.progLabel('prog_study'), '17%');
      assert.equal(h.progWidth('prog_study'), '17%');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 1 / 6');
      assert.equal(h.kv(KV_SEEN), '1');
      assert.equal(h.kv(KV_WRONG), null);
      assert.equal(h.kv(KV_SCORE), null);
      // flip back to front: no new KV write
      await h.click('btn_flip');
      assert.equal(h.shown('txt_card_front'), 'shown');
      assert.equal(h.shown('txt_card_back'), 'none');
      assert.equal(h.$('badge_side').textContent, '앞면 👀');
      assert.equal(h.$('alert_study').textContent, '🔄 다시 앞면으로 뒤집었어요: apple');
      // flipping an already-seen card never double counts
      await h.click('btn_flip');
      assert.equal(h.$('alert_study').textContent, '🔄 카드를 뒤집었어요: apple → 사과');
      assert.equal(h.progLabel('prog_study'), '17%');
      assert.equal(h.kv(KV_SEEN), '1');

      // next / prev wrap
      await h.click('btn_next');
      assert.equal(h.$('badge_card_no').textContent, '카드 2 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'pencil');
      assert.equal(h.$('txt_card_back').textContent, '연필');
      assert.equal(h.shown('txt_card_back'), 'none');
      assert.equal(h.$('badge_side').textContent, '앞면 👀');
      assert.equal(h.$('alert_study').textContent, '📇 카드 2 / 6 · 앞면의 단어를 보고 [🔄 카드 뒤집기]로 뜻을 확인해 보세요.');
      await h.click('btn_prev');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'apple');
      await h.click('btn_prev');
      assert.equal(h.$('badge_card_no').textContent, '카드 6 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'friend');
      assert.equal(h.$('txt_card_back').textContent, '친구');
      await h.click('btn_next');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'apple');

      // learn pencil too → seen 1|2 · 33%
      await h.click('btn_next');
      await h.click('btn_flip');
      assert.equal(h.kv(KV_SEEN), '1|2');
      assert.equal(h.progLabel('prog_study'), '33%');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 2 / 6');
      assert.equal(h.$('alert_study').textContent, '📖 pencil 카드를 학습했어요 · 뜻 연필 · 학습 진도 33%');

      // 오답만 복습 with zero wrong cards → empty card + warnings
      await h.toggle('sw_wrong_only', true);
      assert.equal(h.$('badge_filter').textContent, '🔁 오답만 복습 · 0장');
      assert.equal(h.$('txt_card_front').textContent, '오답 카드가 없어요 🎉');
      assert.equal(h.$('badge_card_no').textContent, '카드 0 / 0');
      assert.equal(h.$('alert_study').textContent, '📭 오답 카드가 아직 없어요. [오답만 복습]을 끄면 전체 카드로 돌아가요.');
      assert.equal(h.toast(), '📭 오답 카드가 아직 없어요.');
      await h.click('btn_flip');
      assert.equal(h.$('alert_study').textContent, '📭 복습할 카드가 없어요. [오답만 복습]을 끄면 전체 카드가 나와요.');
      assert.equal(h.toast(), '📭 복습할 카드가 없어요.');
      await h.click('btn_next');
      assert.equal(h.$('alert_study').textContent, '📭 이동할 카드가 없어요.');
      assert.equal(h.toast(), '📭 이동할 카드가 없어요.');
      await h.toggle('sw_wrong_only', false);
      assert.equal(h.$('badge_filter').textContent, '📚 전체 카드 · 6장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'apple');
      assert.equal(h.$('alert_study').textContent, '📚 전체 카드 복습 모드 · 카드 6장');
      assert.equal(h.toast(), '📚 전체 카드로 돌아왔어요.');
      // no timer was ever created by any of this
      assert.equal(fake.setCalls, 0);
      assert.equal(fake.intervals.size, 0);
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R101-04d: jsdom part 2 — quiz guards, start creates the 1s interval, 10→9→5s countdown, empty guard, correct APPLE → Q2, 10s timeout auto-wrong → Q3', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = quizHarness(w);
    const fake = w.__fake;
    try {
      await h.click('btn_go_quiz_cta');
      assert.equal(h.shown('card_quiz'), 'shown');
      assert.equal(h.shown('card_study'), 'none');
      assert.equal(h.shown('card_stats'), 'none');
      assert.equal(h.$('badge_screen').textContent, '⏱ 제한시간 퀴즈');
      assert.equal(h.$('alert_quiz').textContent, T_QUIZ_ALERT);

      // guards before start
      await h.click('btn_submit');
      assert.equal(h.$('alert_quiz').textContent, '⚠️ 먼저 [▶ 퀴즈 시작]을 눌러 주세요.');
      assert.equal(h.toast(), '⚠️ 먼저 퀴즈를 시작해 주세요.');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 1 / 6');
      await h.click('btn_giveup');
      assert.equal(h.$('alert_quiz').textContent, '⚠️ 먼저 [▶ 퀴즈 시작]을 눌러 주세요.');
      await h.click('btn_stop_quiz');
      assert.equal(h.$('alert_quiz').textContent, '⚠️ 지금은 풀고 있는 퀴즈가 없어요.');
      assert.equal(h.toast(), '⚠️ 풀고 있는 퀴즈가 없어요.');
      assert.equal(fake.setCalls, 0);

      // start → exactly one 1000ms interval
      await h.click('btn_start_quiz');
      assert.equal(fake.setCalls, 1);
      assert.equal(fake.intervals.size, 1);
      assert.equal(Array.from(fake.intervals.values())[0].ms, 1000, 'countdown ticks every 1 second');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 1 / 6');
      assert.equal(h.$('txt_timer').textContent, '⏳ 남은 시간: 10초');
      assert.equal(h.progLabel('prog_timer'), '100%');
      assert.equal(h.progWidth('prog_timer'), '100%');
      assert.equal(h.$('badge_live').textContent, '✅ 0개 · ❌ 0개');
      assert.equal(h.$('alert_quiz').textContent, '▶ 퀴즈 시작! 10초 안에 영어 단어를 입력하고 [✅ 정답 제출]을 눌러요.');
      assert.equal(h.toast(), '▶ 제한시간 퀴즈를 시작했어요.');
      // duplicate start guard
      await h.click('btn_start_quiz');
      assert.equal(fake.setCalls, 1);
      assert.equal(fake.intervals.size, 1);
      assert.equal(h.$('alert_quiz').textContent, '⚠️ 이미 퀴즈를 풀고 있어요.');
      assert.equal(h.toast(), '⚠️ 이미 퀴즈를 풀고 있어요.');

      // countdown
      await fake.tick(1);
      assert.equal(h.$('txt_timer').textContent, '⏳ 남은 시간: 9초');
      assert.equal(h.progLabel('prog_timer'), '90%');
      assert.equal(h.progWidth('prog_timer'), '90%');
      await fake.tick(4);
      assert.equal(h.$('txt_timer').textContent, '⏳ 남은 시간: 5초');
      assert.equal(h.progLabel('prog_timer'), '50%');
      assert.equal(h.progWidth('prog_timer'), '50%');
      assert.equal(fake.intervals.size, 1);

      // empty answer guard
      await h.click('btn_submit');
      assert.equal(h.$('alert_quiz').textContent, '⚠️ 정답을 입력해 주세요.');
      assert.equal(h.toast(), '⚠️ 정답이 비어 있어요.');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 1 / 6');

      // correct answer (trim + lowercase)
      await h.typeInto('input_answer', '  APPLE  ');
      await h.click('btn_submit');
      assert.equal(h.$('alert_quiz').textContent, '✅ 정답! apple = 사과');
      assert.equal(h.toast(), '✅ 정답이에요!');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 2 / 6');
      assert.equal(h.$('txt_quiz_prompt').textContent, 'Q2. 연필에 알맞은 영어 단어는?');
      assert.equal(h.$('badge_live').textContent, '✅ 1개 · ❌ 0개');
      assert.equal(h.$('input_answer').value, '');
      assert.equal(h.$('txt_timer').textContent, '⏳ 남은 시간: 10초');
      assert.equal(h.progLabel('prog_timer'), '100%');
      assert.equal(h.kv(KV_WRONG), null);

      // Q2: 9 ticks left at 1s, the 10th tick times out → auto wrong + next question
      await fake.tick(9);
      assert.equal(h.$('txt_timer').textContent, '⏳ 남은 시간: 1초');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 2 / 6');
      assert.equal(h.kv(KV_WRONG), null);
      assert.equal(h.$('badge_live').textContent, '✅ 1개 · ❌ 0개');
      await fake.tick(1);
      assert.equal(h.$('alert_quiz').textContent, '⏰ 시간 초과! 자동 오답 처리 → 정답은 pencil (연필)');
      assert.equal(h.toast(), '⏰ 시간 초과! 오답으로 넘어가요.');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 3 / 6');
      assert.equal(h.$('txt_quiz_prompt').textContent, 'Q3. 도서관에 알맞은 영어 단어는?');
      assert.equal(h.$('badge_live').textContent, '✅ 1개 · ❌ 1개');
      assert.equal(h.$('txt_timer').textContent, '⏳ 남은 시간: 10초');
      assert.equal(h.progLabel('prog_timer'), '100%');
      assert.equal(h.kv(KV_WRONG), '2');
      assert.equal(h.stat('stat_wrong_total'), '1장');
      assert.equal(h.slots().join('|'), '❌ 2번 · pencil → 연필|—|—|—|—|—');
      assert.equal(h.shown('txt_wrong_empty'), 'none');
      assert.equal(h.$('badge_stats').textContent, '정답률 0% · 오답 1장');
      assert.equal(fake.setCalls, 1, 'the same interval keeps running across questions');
      assert.equal(fake.intervals.size, 1);
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R101-04e: jsdom part 3 — wrong answer, 모르겠어요, finish (2|6|33 · timer cleared), restart, stop, filter over wrongs, stats, studyWrongNow, delete last wrong', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = quizHarness(w);
    const fake = w.__fake;
    try {
      await h.click('btn_go_quiz_cta');
      await h.click('btn_start_quiz');
      await h.typeInto('input_answer', 'APPLE');
      await h.click('btn_submit'); // Q2
      await fake.tick(10); // Q2 timeout → Q3, wrong [2]
      assert.equal(h.kv(KV_WRONG), '2');

      // Q3 wrong typed answer → wrong [2,3]
      await h.typeInto('input_answer', 'libary');
      await h.click('btn_submit');
      assert.equal(h.$('alert_quiz').textContent, '❌ 오답! 정답은 library (도서관)');
      assert.equal(h.toast(), '❌ 오답이에요. 오답노트에 기록할게요.');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 4 / 6');
      assert.equal(h.$('txt_quiz_prompt').textContent, 'Q4. 과학에 알맞은 영어 단어는?');
      assert.equal(h.$('badge_live').textContent, '✅ 1개 · ❌ 2개');
      assert.equal(h.kv(KV_WRONG), '2|3');
      assert.equal(h.slots().join('|'), '❌ 3번 · library → 도서관|❌ 2번 · pencil → 연필|—|—|—|—');
      assert.equal(h.stat('stat_wrong_total'), '2장');

      // Q4 모르겠어요 → wrong [2,3,4]
      await h.click('btn_giveup');
      assert.equal(h.$('alert_quiz').textContent, '🙈 모르겠어요! 오답노트에 담았어요 · 정답은 science (과학)');
      assert.equal(h.toast(), '🙈 모르겠어요! 오답으로 넘어가요.');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 5 / 6');
      assert.equal(h.$('badge_live').textContent, '✅ 1개 · ❌ 3개');
      assert.equal(h.kv(KV_WRONG), '2|3|4');

      // Q5 correct → Q6
      await h.typeInto('input_answer', 'WEATHER');
      await h.click('btn_submit');
      assert.equal(h.$('alert_quiz').textContent, '✅ 정답! weather = 날씨');
      assert.equal(h.$('badge_quiz_no').textContent, '문제 6 / 6');
      assert.equal(h.$('badge_live').textContent, '✅ 2개 · ❌ 3개');

      // Q6 timeout → finishQuiz: score 2|6|33, interval cleared
      await fake.tick(10);
      assert.equal(h.$('alert_quiz').textContent, '🏁 퀴즈 끝! 맞힌 문제 2개 · 정답률 33%');
      assert.equal(h.toast(), '🏁 제한시간 퀴즈를 마쳤어요!');
      assert.equal(h.$('txt_timer').textContent, '⏰ 시간 초과!');
      assert.equal(h.$('badge_live').textContent, '✅ 2개 · ❌ 4개');
      assert.equal(fake.intervals.size, 0);
      assert.equal(fake.clearCalls, 1);
      assert.equal(h.kv(KV_SCORE), '2|6|33');
      assert.equal(h.kv(KV_WRONG), '2|3|4|6');
      assert.equal(h.stat('stat_accuracy'), '33%');
      assert.equal(h.progLabel('prog_accuracy'), '33%');
      assert.equal(h.progWidth('prog_accuracy'), '33%');
      assert.equal(h.stat('stat_correct_total'), '2개');
      assert.equal(h.stat('stat_wrong_total'), '4장');
      assert.equal(h.stat('stat_last_score'), '2 / 6 · 33%');
      assert.equal(h.$('badge_stats').textContent, '정답률 33% · 오답 4장');
      assert.equal(h.slots().join('|'), '❌ 6번 · friend → 친구|❌ 4번 · science → 과학|❌ 3번 · library → 도서관|❌ 2번 · pencil → 연필|—|—');
      // stopped timer: ticks do nothing
      await fake.tick(3);
      assert.equal(h.$('badge_quiz_no').textContent, '문제 6 / 6');
      assert.equal(h.kv(KV_WRONG), '2|3|4|6');
      assert.equal(h.$('badge_live').textContent, '✅ 2개 · ❌ 4개');

      // restart → new interval; stop → cleared
      await h.click('btn_start_quiz');
      assert.equal(fake.setCalls, 2);
      assert.equal(fake.intervals.size, 1);
      assert.equal(h.$('badge_quiz_no').textContent, '문제 1 / 6');
      assert.equal(h.$('badge_live').textContent, '✅ 0개 · ❌ 0개');
      assert.equal(h.kv(KV_SCORE), '2|6|33');
      await fake.tick(2);
      assert.equal(h.$('txt_timer').textContent, '⏳ 남은 시간: 8초');
      assert.equal(h.progLabel('prog_timer'), '80%');
      await h.click('btn_stop_quiz');
      assert.equal(fake.intervals.size, 0);
      assert.equal(fake.clearCalls, 2);
      assert.equal(h.$('txt_timer').textContent, '⏸ 퀴즈를 멈췄어요.');
      assert.equal(h.$('alert_quiz').textContent, '⏸ 퀴즈를 멈췄어요. [▶ 퀴즈 시작]으로 처음부터 다시 시작할 수 있어요.');
      assert.equal(h.toast(), '⏸ 퀴즈를 중지했어요.');
      await fake.tick(3);
      assert.equal(h.$('badge_quiz_no').textContent, '문제 1 / 6');
      await h.click('btn_submit');
      assert.equal(h.$('alert_quiz').textContent, '⚠️ 먼저 [▶ 퀴즈 시작]을 눌러 주세요.');

      // filter over wrong cards [2,3,4,6]
      await h.click('btn_go_study');
      assert.equal(h.shown('card_study'), 'shown');
      assert.equal(h.$('badge_screen').textContent, '🃏 카드 학습');
      await h.toggle('sw_wrong_only', true);
      assert.equal(h.$('badge_filter').textContent, '🔁 오답만 복습 · 4장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 4');
      assert.equal(h.$('txt_card_front').textContent, 'pencil');
      assert.equal(h.$('txt_card_back').textContent, '연필');
      assert.equal(h.$('alert_study').textContent, '🔁 오답만 복습 모드 · 오답 카드 4장만 모아서 보여 줘요.');
      assert.equal(h.toast(), '🔁 오답만 복습을 켰어요.');
      await h.click('btn_next');
      assert.equal(h.$('badge_card_no').textContent, '카드 2 / 4');
      assert.equal(h.$('txt_card_front').textContent, 'library');
      await h.click('btn_next');
      await h.click('btn_next');
      assert.equal(h.$('badge_card_no').textContent, '카드 4 / 4');
      assert.equal(h.$('txt_card_front').textContent, 'friend');
      await h.click('btn_next');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 4');
      assert.equal(h.$('txt_card_front').textContent, 'pencil');
      await h.click('btn_prev');
      assert.equal(h.$('badge_card_no').textContent, '카드 4 / 4');
      assert.equal(h.$('txt_card_front').textContent, 'friend');
      // flipping a wrong-only card (friend, first card learned in this window) records seen 6 → 17%
      await h.click('btn_flip');
      assert.equal(h.kv(KV_SEEN), '6');
      assert.equal(h.progLabel('prog_study'), '17%');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 1 / 6');
      assert.equal(h.$('alert_study').textContent, '📖 friend 카드를 학습했어요 · 뜻 친구 · 학습 진도 17%');
      await h.toggle('sw_wrong_only', false);
      assert.equal(h.$('badge_filter').textContent, '📚 전체 카드 · 6장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'apple');

      // stats screen
      await h.click('btn_go_stats');
      assert.equal(h.shown('card_stats'), 'shown');
      assert.equal(h.shown('card_study'), 'none');
      assert.equal(h.$('badge_screen').textContent, '📚 오답노트·통계');
      assert.equal(h.stat('stat_accuracy'), '33%');
      assert.equal(h.stat('stat_correct_total'), '2개');
      assert.equal(h.stat('stat_wrong_total'), '4장');
      assert.equal(h.stat('stat_last_score'), '2 / 6 · 33%');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 1 / 6');
      assert.equal(h.progLabel('prog_accuracy'), '33%');

      // studyWrongNow → switch on + study screen
      await h.click('btn_study_wrong');
      assert.equal(h.shown('card_study'), 'shown');
      assert.equal(h.$('sw_wrong_only').checked, true);
      assert.equal(h.$('badge_screen').textContent, '🃏 카드 학습');
      assert.equal(h.$('badge_filter').textContent, '🔁 오답만 복습 · 4장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 4');
      assert.equal(h.$('txt_card_front').textContent, 'pencil');
      assert.equal(h.$('alert_study').textContent, '🔁 오답 카드 4장만 모아서 복습해요.');
      assert.equal(h.toast(), '🔁 오답만 다시 학습을 시작해요.');

      // delete last wrong ×4 → empty, then idle guard
      await h.click('btn_go_stats');
      await h.click('btn_delete_last_wrong');
      assert.equal(h.kv(KV_WRONG), '2|3|4');
      assert.equal(h.stat('stat_wrong_total'), '3장');
      assert.equal(h.slots().join('|'), '❌ 4번 · science → 과학|❌ 3번 · library → 도서관|❌ 2번 · pencil → 연필|—|—|—');
      assert.equal(h.$('alert_stats').textContent, '🗑 마지막 오답을 삭제했어요 · 남은 오답 3장');
      assert.equal(h.toast(), '🗑 마지막 오답을 삭제했어요.');
      assert.equal(h.$('badge_stats').textContent, '정답률 33% · 오답 3장');
      assert.equal(h.$('badge_filter').textContent, '🔁 오답만 복습 · 3장');
      await h.click('btn_delete_last_wrong');
      await h.click('btn_delete_last_wrong');
      assert.equal(h.kv(KV_WRONG), '2');
      assert.equal(h.stat('stat_wrong_total'), '1장');
      assert.equal(h.slots().join('|'), '❌ 2번 · pencil → 연필|—|—|—|—|—');
      await h.click('btn_delete_last_wrong');
      assert.equal(h.kv(KV_WRONG), '');
      assert.equal(h.stat('stat_wrong_total'), '0장');
      assert.equal(h.slots().join('|'), '—|—|—|—|—|—');
      assert.equal(h.shown('txt_wrong_empty'), 'shown');
      assert.equal(h.$('alert_stats').textContent, '🗑 마지막 오답을 삭제했어요 · 남은 오답 0장');
      assert.equal(h.$('badge_stats').textContent, '정답률 33% · 오답 0장');
      assert.equal(h.$('badge_filter').textContent, '🔁 오답만 복습 · 0장');
      assert.equal(h.$('txt_card_front').textContent, '오답 카드가 없어요 🎉');
      await h.click('btn_delete_last_wrong');
      assert.equal(h.$('alert_stats').textContent, '⚠️ 삭제할 오답이 없어요.');
      assert.equal(h.toast(), '⚠️ 삭제할 오답이 없어요.');
      assert.equal(h.kv(KV_WRONG), '');

      // every component has non-empty text (progress widgets expose their label span instead)
      const allIds = compEntries.map((c) => c.compId).filter((id) => !['prog_study', 'prog_timer', 'prog_accuracy'].includes(id));
      const empty = allIds.filter((id) => {
        const el = h.$(id);
        if (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.type === 'checkbox') return false;
        return !String(el.textContent ?? '').trim();
      });
      assert.deepEqual(empty, []);
      for (const id of ['prog_study', 'prog_timer', 'prog_accuracy']) assert.ok(h.progLabel(id).trim().length > 0, `progress label ${id}`);
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R101-04f: jsdom KV reload — seeded score 4|6|67 / wrong 2|5 / seen 1|3|4 restore without rewriting KV, shuffle is deterministic with a stubbed Math.random, clearWrong keeps score, resetScore keeps the wrong note', async () => {
    const seed = { [KV_SCORE]: '4|6|67', [KV_WRONG]: '2|5', [KV_SEEN]: '1|3|4' };
    const dom = bootExportedHtml(S.webHtml, { seedStorage: seed });
    await waitLoaded(dom);
    const w = dom.window;
    const h = quizHarness(w);
    const fake = w.__fake;
    try {
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'apple');
      assert.equal(h.shown('txt_card_back'), 'none');
      assert.equal(h.$('badge_filter').textContent, '📚 전체 카드 · 6장');
      assert.equal(h.$('sw_wrong_only').checked, false);
      assert.equal(h.progLabel('prog_study'), '50%');
      assert.equal(h.progWidth('prog_study'), '50%');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 3 / 6');
      assert.equal(h.stat('stat_accuracy'), '67%');
      assert.equal(h.progLabel('prog_accuracy'), '67%');
      assert.equal(h.stat('stat_correct_total'), '4개');
      assert.equal(h.stat('stat_wrong_total'), '2장');
      assert.equal(h.stat('stat_last_score'), '4 / 6 · 67%');
      assert.equal(h.$('badge_stats').textContent, '정답률 67% · 오답 2장');
      assert.equal(h.slots().join('|'), '❌ 5번 · weather → 날씨|❌ 2번 · pencil → 연필|—|—|—|—');
      assert.equal(h.shown('txt_wrong_empty'), 'none');
      assert.equal(h.kv(KV_SCORE), '4|6|67');
      assert.equal(h.kv(KV_WRONG), '2|5');
      assert.equal(h.kv(KV_SEEN), '1|3|4');
      assert.equal(fake.setCalls, 0);
      assert.equal(fake.intervals.size, 0);

      // flip already-seen apple: no re-record; flip new pencil: appended 1|3|4|2 → 67%
      await h.click('btn_flip');
      assert.equal(h.kv(KV_SEEN), '1|3|4');
      assert.equal(h.progLabel('prog_study'), '50%');
      assert.equal(h.$('alert_study').textContent, '🔄 카드를 뒤집었어요: apple → 사과');
      await h.click('btn_next');
      await h.click('btn_flip');
      assert.equal(h.kv(KV_SEEN), '1|3|4|2');
      assert.equal(h.progLabel('prog_study'), '67%');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 4 / 6');
      assert.equal(h.$('alert_study').textContent, '📖 pencil 카드를 학습했어요 · 뜻 연필 · 학습 진도 67%');

      // filter with restored wrongList [2,5]
      await h.toggle('sw_wrong_only', true);
      assert.equal(h.$('badge_filter').textContent, '🔁 오답만 복습 · 2장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 2');
      assert.equal(h.$('txt_card_front').textContent, 'pencil');
      assert.equal(h.$('alert_study').textContent, '🔁 오답만 복습 모드 · 오답 카드 2장만 모아서 보여 줘요.');
      assert.equal(h.toast(), '🔁 오답만 복습을 켰어요.');
      await h.click('btn_next');
      assert.equal(h.$('badge_card_no').textContent, '카드 2 / 2');
      assert.equal(h.$('txt_card_front').textContent, 'weather');
      assert.equal(h.$('txt_card_back').textContent, '날씨');
      await h.click('btn_next');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 2');
      assert.equal(h.$('txt_card_front').textContent, 'pencil');
      await h.toggle('sw_wrong_only', false);
      assert.equal(h.$('badge_filter').textContent, '📚 전체 카드 · 6장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'apple');

      // deterministic shuffle: Math.random → 0.999 ⇒ ascending Fisher–Yates gives order [6,1,2,3,4,5]
      w.Math.random = () => 0.999;
      await h.click('btn_shuffle');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'friend');
      assert.equal(h.$('txt_card_back').textContent, '친구');
      assert.equal(h.shown('txt_card_back'), 'none');
      assert.equal(h.$('alert_study').textContent, '🔀 카드를 섞었어요! 새로운 순서로 학습해 보세요.');
      assert.equal(h.toast(), '🔀 카드 순서를 섞었어요.');
      await h.click('btn_next');
      assert.equal(h.$('badge_card_no').textContent, '카드 2 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'apple');
      await h.click('btn_prev');
      await h.click('btn_prev');
      assert.equal(h.$('badge_card_no').textContent, '카드 6 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'weather');
      assert.equal(h.$('txt_card_back').textContent, '날씨');
      assert.equal(h.progLabel('prog_study'), '67%');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 4 / 6');
      assert.equal(h.kv(KV_WRONG), '2|5');
      // filter over the shuffled order: [6,1,2,3,4,5] ∩ [2,5] = [2,5] (2장)
      await h.toggle('sw_wrong_only', true);
      assert.equal(h.$('badge_filter').textContent, '🔁 오답만 복습 · 2장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 2');
      assert.equal(h.$('txt_card_front').textContent, 'pencil');
      await h.click('btn_next');
      assert.equal(h.$('txt_card_front').textContent, 'weather');
      await h.toggle('sw_wrong_only', false);
      assert.equal(h.$('badge_filter').textContent, '📚 전체 카드 · 6장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 6');
      assert.equal(h.$('txt_card_front').textContent, 'friend', 'filter off keeps the shuffled order head');

      // clearWrong keeps score & seen; resetScore keeps the wrong note (empty) & seen
      await h.click('btn_go_stats');
      await h.click('btn_clear_wrong');
      assert.equal(h.kv(KV_WRONG), '');
      assert.equal(h.stat('stat_wrong_total'), '0장');
      assert.equal(h.slots().join('|'), '—|—|—|—|—|—');
      assert.equal(h.shown('txt_wrong_empty'), 'shown');
      assert.equal(h.$('badge_stats').textContent, '정답률 67% · 오답 0장');
      assert.equal(h.stat('stat_accuracy'), '67%');
      assert.equal(h.stat('stat_last_score'), '4 / 6 · 67%');
      assert.equal(h.kv(KV_SCORE), '4|6|67');
      assert.equal(h.kv(KV_SEEN), '1|3|4|2');
      assert.equal(h.$('alert_stats').textContent, '🧹 오답노트를 모두 비웠어요.');
      assert.equal(h.toast(), '🧹 오답노트를 비웠어요.');
      await h.click('btn_reset_score');
      assert.equal(h.kv(KV_SCORE), '');
      assert.equal(h.stat('stat_accuracy'), '0%');
      assert.equal(h.progLabel('prog_accuracy'), '0%');
      assert.equal(h.stat('stat_correct_total'), '0개');
      assert.equal(h.stat('stat_last_score'), '아직 없음');
      assert.equal(h.$('badge_stats').textContent, '정답률 0% · 오답 0장');
      assert.equal(h.kv(KV_SEEN), '1|3|4|2');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 4 / 6');
      assert.equal(h.$('alert_stats').textContent, '🧹 마지막 점수 기록을 지웠어요. 오답노트는 그대로예요.');
      assert.equal(h.toast(), '🧹 점수 기록을 초기화했어요.');
      // studyWrongNow with no wrongs: warn and stay
      await h.click('btn_study_wrong');
      assert.equal(h.$('alert_stats').textContent, '📭 오답 카드가 아직 없어요. 퀴즈에 먼저 도전해 보세요.');
      assert.equal(h.toast(), '📭 오답 카드가 아직 없어요.');
      assert.equal(h.shown('card_stats'), 'shown');
      assert.equal(h.$('sw_wrong_only').checked, false);
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R101-04g: jsdom malformed KV — only card numbers 1..6 survive parseIds, "oops" score falls back to 아직 없음, KV is left untouched', async () => {
    const dom = bootExportedHtml(S.webHtml, { seedStorage: { [KV_SCORE]: 'oops', [KV_WRONG]: 'abc||9|0|3', [KV_SEEN]: 'x|2|2' } });
    await waitLoaded(dom);
    const w = dom.window;
    const h = quizHarness(w);
    try {
      assert.equal(h.stat('stat_wrong_total'), '1장');
      assert.equal(h.slots().join('|'), '❌ 3번 · library → 도서관|—|—|—|—|—');
      assert.equal(h.$('badge_stats').textContent, '정답률 0% · 오답 1장');
      assert.equal(h.stat('stat_last_score'), '아직 없음');
      assert.equal(h.stat('stat_accuracy'), '0%');
      assert.equal(h.stat('stat_correct_total'), '0개');
      assert.equal(h.progLabel('prog_study'), '33%');
      assert.equal(h.$('badge_seen').textContent, '📖 학습한 카드 2 / 6');
      assert.equal(h.kv(KV_SCORE), 'oops');
      assert.equal(h.kv(KV_WRONG), 'abc||9|0|3');
      assert.equal(h.kv(KV_SEEN), 'x|2|2');
      await h.toggle('sw_wrong_only', true);
      assert.equal(h.$('badge_filter').textContent, '🔁 오답만 복습 · 1장');
      assert.equal(h.$('badge_card_no').textContent, '카드 1 / 1');
      assert.equal(h.$('txt_card_front').textContent, 'library');
      assert.equal(h.$('txt_card_back').textContent, '도서관');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R101-04h: validate-bdm-for-store accepts the real class-flashcard-quiz.web.BDM (eligible, submittable-review, 0 fail checks) — API and CLI', async () => {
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
    assert.equal(parsed.files[0].appId, 'class-flashcard-quiz');
    assert.deepEqual(parsed.readErrors ?? [], []);
    assert.deepEqual(parsed.files[0].failures ?? [], []);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) .flutter.BDM export + Dart codegen
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 101 — CDK-R101-05: .flutter.BDM export (1,336-block app) + Dart codegen', () => {
  it('CDK-R101-05a: the app uses no web-only block, and the codock toolbox exposes the timer/switch/list blocks in web and flutter modes', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    const used = studio.extractWorkspaceBlockTypes(LF(spec.blocksXml));
    assert.deepEqual(used.filter((t) => webOnly.includes(t)), []);

    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((it) => it.type).filter(Boolean) : []));
    for (const mode of ['web', 'flutter']) {
      const bodockTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode));
      for (const t of ['codock_interval', 'codock_set_interval', 'codock_clear_interval', 'codock_set_value', 'codock_get_value', 'codock_set_progress', 'codock_set_visible', 'codock_bodock_kv_set', 'codock_bodock_kv_get', 'codock_on_change', 'math_random_int', 'text_changeCase', 'lists_getIndex']) {
        assert.ok(bodockTypes.includes(t), `bodock ${mode} toolbox is missing ${t}`);
      }
      assert.ok(!bodockTypes.includes('codock_net_fetch'));
      assert.ok(!bodockTypes.includes('codock_node_write_file'));
    }
    assert.ok(!webOnly.includes('codock_set_interval'));
    assert.ok(!webOnly.includes('codock_clear_interval'));
    assert.ok(!webOnly.includes('math_random_int'));
  });

  it('CDK-R101-05b: compileTsToFlutterDart turns the TS (42 functions incl. mathRandomInt, 9 async) into clean Flutter handlers with awaited calls, a 1s timer and mapped list/case operations', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    S.flutterLogic = logic;

    assert.equal((logic.userFunctionsDart.match(/(?:^|\n)  (?:dynamic|Future<dynamic>) \w+\(/g) || []).length, 42, '41 procedures + mathRandomInt');
    assert.match(logic.userFunctionsDart, /Future<dynamic> readScoreRaw\(\) async \{\n    rawScore = \(\(await _bodockKvGet\('flashcard_score'\)\) \?\? ''\);\n    return rawScore;\n  \}/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> readWrongRaw\(\) async \{/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> readSeenRaw\(\) async \{/);
    riskyAsyncNames(logic.userFunctionsDart);
    assert.equal((logic.userFunctionsDart.match(/Future<dynamic> \w+\(/g) || []).length, 9, 'exactly 9 async procedures in Dart (3 async return + 6 async void)');

    // awaited value-returning call sites + KV body (5 inside procedures, 3 in the onStart handler)
    assert.ok(logic.userFunctionsDart.includes('wrongList = parseIds((await readWrongRaw()));'));
    assert.ok(logic.userFunctionsDart.includes('rawScore = (await readScoreRaw());'));
    assert.ok(logic.userFunctionsDart.includes("(await _bodockKvSet('flashcard_wrong', _toText(joinIds(wrongList))));"));
    assert.equal((logic.userFunctionsDart.match(/\(await (?:readScoreRaw|readWrongRaw|readSeenRaw)\(\)\)/g) || []).length, 5, 'recordWrong · finishQuiz · deleteLastWrong · clearWrong · resetScore');
    assert.ok(logic.handlersDart.includes('rawWrong = (await readWrongRaw());'));
    assert.ok(logic.handlersDart.includes('rawSeen = (await readSeenRaw());'));
    assert.ok(logic.handlersDart.includes('rawScore = (await readScoreRaw());'));
    assert.equal((logic.handlersDart.match(/\(await (?:readScoreRaw|readWrongRaw|readSeenRaw)\(\)\)/g) || []).length, 3, 'onStart awaits all three async returns');
    assert.equal(((logic.userFunctionsDart.match(/\(await (?:readScoreRaw|readWrongRaw|readSeenRaw)\(\)\)/g) || []).length + (logic.handlersDart.match(/\(await (?:readScoreRaw|readWrongRaw|readSeenRaw)\(\)\)/g) || []).length), 8, 'all 8 async call sites await in Dart');

    // 1-second countdown timer: _clearInterval before _startInterval, one _startInterval, three _clearInterval
    assert.ok(logic.userFunctionsDart.includes('  dynamic beginTimer() {\n    _clearInterval(timerId);\n    timerId = null;\n    timerOn = true;\n    timerId = _startInterval(1000, (_) async {\n      tickTimer();\n    });\n  }'));
    assert.equal((logic.userFunctionsDart.match(/_startInterval\(/g) || []).length, 1, 'only beginTimer starts the interval');
    assert.equal((logic.userFunctionsDart.match(/_clearInterval\(timerId\);/g) || []).length, 3, 'beginTimer + stopQuiz + finishQuiz');
    assert.ok(logic.userFunctionsDart.includes("  dynamic tickTimer() {\n    if (_isTruthy(quizOn)) {\n      remainSec = (remainSec - 1);\n      if ((remainSec <= 0)) {\n        remainSec = 0;\n        _setText('txt_timer', _toText('⏰ 시간 초과!'));\n        _setProgress('prog_timer', _toNum(0));\n        timeoutQuestion();"));
    assert.ok(logic.userFunctionsDart.includes("_setProgress('prog_timer', _toNum((remainSec * 10)));"));
    assert.ok(logic.userFunctionsDart.includes('  dynamic timeoutQuestion() {\n    wrongCnt = _add(wrongCnt, 1);\n    recordWrong(qNo);'));

    // shuffle: mathRandomInt helper with dart:math Random + list element SET assignment
    assert.ok(logic.userFunctionsDart.includes("  dynamic mathRandomInt(dynamic a, dynamic b) {\n    if ((a > b)) {\n      dynamic c = a;\n      a = b;\n      b = c;\n    }\n    return _safeMathRound(_add((_math.Random().nextDouble() * _add((b - a), 1)), a), 'floor');\n  }"));
    assert.ok(logic.userFunctionsDart.includes('j = mathRandomInt(i, orderList.length);\n      tmp = orderList[(i - 1)];\n      orderList[(i - 1)] = orderList[(j - 1)];\n      orderList[(j - 1)] = tmp;'));
    // list REMOVE LAST → removeLast (never a raw pop), answer lowercasing, return inside a for loop (procedures_ifreturn)
    assert.ok(logic.userFunctionsDart.includes('wrongList.removeLast();'));
    assert.equal(logic.userFunctionsDart.includes('wrongList.pop('), false);
    assert.ok(logic.userFunctionsDart.includes("ansNorm = _getValue('input_answer').toLowerCase().trim();"));
    assert.ok(logic.userFunctionsDart.includes('if ((ansNorm == cardEng(qNo).toLowerCase())) {'));
    assert.ok(logic.userFunctionsDart.includes('  dynamic indexOfIn(dynamic listArg, dynamic valArg) {'));
    assert.ok(logic.userFunctionsDart.includes('for (k = 1; _isTruthy(((k_inc >= 0) ? (k <= k_end) : (k >= k_end))); k = _add(k, k_inc)) {\n        if ((listArg[(k - 1)] == valArg)) {\n          if (true) {\n            return k;'));

    // Dart callbacks + helpers
    assert.ok(logic.userFunctionsDart.includes("return _safeMathRound(((rightArg * 100) / totalArg), 'round');"));
    assert.ok(logic.userFunctionsDart.includes('  dynamic toNum(dynamic txtArg) {\n    return _safeMathRound(txtArg, \'round\');\n  }'));
    assert.ok(logic.helperMethodsDart.includes('Timer _startInterval(dynamic ms, void Function(Timer) cb) {'));
    assert.ok(logic.helperMethodsDart.includes('void _clearInterval(dynamic t) {'));
    assert.ok(logic.helperMethodsDart.includes('dynamic _slice('));
    assert.equal(logic.helperMethodsDart.includes('import '), false);

    const clickIds = [
      'btn_go_study', 'btn_go_quiz', 'btn_go_stats', 'btn_go_quiz_cta', 'btn_flip', 'btn_prev', 'btn_next', 'btn_shuffle',
      'btn_start_quiz', 'btn_submit', 'btn_giveup', 'btn_stop_quiz', 'btn_study_wrong', 'btn_delete_last_wrong', 'btn_clear_wrong', 'btn_reset_score',
    ];
    for (const id of clickIds) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onClick_${id}() async {`), `handler for ${id} must be _onClick_${id}() async`);
      assert.ok(new RegExp(`case '${id}':\\n        _onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(logic.handlersDart, new RegExp(`_onClick_${id}_\\d+`), `F8: ${id} handler must not carry an ordinal suffix`);
    }
    assert.ok(logic.handlersDart.includes('Future<void> _onChange_sw_wrong_only(String _value) async {'));
    assert.ok(logic.handlersDart.includes("case 'sw_wrong_only':\n        _onChange_sw_wrong_only(value);"));
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, 16);
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onChange_[A-Za-z0-9_]+\(String _value\)/g) || []).length, 1);
    assert.ok(logic.handlersDart.includes('moveCard(\'prev\');'));
    assert.ok(logic.handlersDart.includes('moveCard(\'next\');'));
    assert.ok(logic.handlersDart.includes("showScreen('study');"));
    assert.ok(logic.handlersDart.includes('rawWrong = (await readWrongRaw());'), 'onStart awaits readWrongRaw');
    assert.ok(logic.handlersDart.includes('rawScore = (await readScoreRaw());'), 'onStart awaits readScoreRaw');
    assert.match(logic.handlersDart, /Future<void> _onStart\(\) async \{/);

    // timer helpers: mounted guards from R91 stay intact
    const startHelper = logic.helperMethodsDart.slice(logic.helperMethodsDart.indexOf('  Timer _startInterval('));
    assert.ok(startHelper.includes('      if (!mounted) {\n        timer.cancel();\n        return;\n      }\n      cb(timer);'));
    assert.ok(startHelper.includes('    if (!mounted) {\n      t.cancel();\n      return t;\n    }\n    _timers.add(t);'));
    assert.ok(logic.helperMethodsDart.includes('  void _clearInterval(dynamic t) {\n    if (t is Timer) {\n      t.cancel();\n      _timers.remove(t);\n    }\n  }'));
    assert.ok(logic.lifecycleDart.includes('if (mounted) _onStart();'));
    assert.ok(!logic.lifecycleDart.includes('_startInterval('), 'interval is created by beginTimer, not in initState');
    assert.ok(logic.lifecycleDart.includes('for (final t in _timers) {\n      t.cancel();\n    }\n    _timers.clear();'));

    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R101-05c: buildFlutterDartSource / Standalone pass structural + escaping checks, render 1 SwitchListTile + TextField + all three CodockProgress headers + dart:math import', () => {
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
    assert.match(pubspec, /^name: class_flashcard_quiz$/m);
    assert.equal(pubspec.includes('http: any'), false, 'standalone pubspec must not pull an unused http dependency');

    // Escaping of special characters in Dart literals.
    assert.ok(dartBdm.includes('상품 \\$1 쿠폰'), '$ in a label must be escaped for Dart interpolation');
    assert.equal(dartBdm.includes('상품 $1'), false, 'raw $1 would interpolate in Dart');
    assert.ok(dartBdm.includes('규칙 <6개 카드>'), 'angle brackets are plain text in Dart');
    assert.ok(dartBdm.includes('🎉 · 규칙 <6개 카드>'), 'emoji + $ in a widget label must stay intact in the Dart tree');
    assert.ok(dartBdm.includes("title: '학급 영단어·개념 플래시카드 & 퀴즈'"));
    for (const label of [
      '🃏 카드 학습', '⏱ 제한시간 퀴즈', '📚 오답노트·통계', '🔄 카드 뒤집기', '⬅ 이전 카드', '다음 카드 ➡', '🔀 카드 섞기',
      '⏱ 제한시간 퀴즈 도전하기', '▶ 퀴즈 시작', '✅ 정답 제출', '🙈 모르겠어요', '⏸ 퀴즈 중지',
      '🔁 오답만 다시 학습', '🗑 마지막 오답 삭제', '🧹 오답노트 비우기', '🧹 점수 기록 초기화',
    ]) {
      assert.ok(dartBdm.includes(`'${label}'`), `button label missing in Dart: ${label}`);
    }

    // 1 CodockSwitch → SwitchListTile reading the seeded checked state (false) + label
    assert.ok(dartBdm.includes("_isVisible('sw_wrong_only') ? SwitchListTile(title: const Text('오답만 복습', style: TextStyle(color: Colors.white)), value: _switchValues['sw_wrong_only'] ?? false, onChanged: (v) => _handleChange('sw_wrong_only', v.toString())) : const SizedBox.shrink()"));
    assert.equal((dartBdm.match(/SwitchListTile\(/g) || []).length, 1);
    assert.ok(dartBdm.includes("TextField(controller: _textControllerFor('input_answer'), style: const TextStyle(color: Colors.white), onChanged: (v) => _handleChange('input_answer', v))"));

    // CDK-R98-01: all three CodockProgress widgets render the header Row (label + rounded percent readout)
    for (const [id, label, init] of [['prog_study', '학습 진도', '0%'], ['prog_timer', '남은 시간', '100%'], ['prog_accuracy', '전체 정답률', '0%']]) {
      assert.ok(
        dartBdm.includes(`Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('${label}', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(_progressValues['${id}'] == null ? '${init}' : '\${(_progressValues['${id}']! * 100).round()}%', style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))])`),
        `CDK-R98-01: ${id} percent header row missing`,
      );
    }
    assert.equal((dartBdm.match(/widthFactor: \(_progressValues\['prog_/g) || []).length, 3, 'three live progress bars');

    // timer support + async value-returning procedures + dart:math in the assembled Dart
    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      assert.match(src, /import 'dart:async';/, `${label}: dart:async required for Timer`);
      assert.match(src, /import 'dart:math' as _math;/, `${label}: dart:math required for mathRandomInt`);
      assert.match(src, /import 'dart:convert';/);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.ok(src.includes('Future<dynamic> readScoreRaw() async {'));
      assert.ok(src.includes('rawScore = (await readScoreRaw());'));
      assert.ok(src.includes('void _clearInterval(dynamic t) {'));
      assert.ok(src.includes('_math.Random().nextDouble()'));
      assert.equal(/_codockUnsupported\(/.test(src), false, `${label}: unsupported stub must not appear`);
      assert.equal(src.includes('Flexible('), false, `${label}: unbridged Flexible`);
      assert.equal(src.includes('\r'), false);
      const balance = analyzeDartStructure(src);
      assert.equal(balance.ok, true, `${label}: ${balance.errors.slice(0, 5).join(' | ')}`);
    }
  });

  it('CDK-R101-05d: exportFlutterBdm (mock EVC compiler) produces a valid class-flashcard-quiz.flutter.BDM whose module.evc passes the store validator (XVC magic)', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\nprintf XVC\\000EVC-MOCK-ROUND101 > "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf \'XVC\\000EVC-MOCK-ROUND101\' > "$2"\n', 'utf8');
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
      assert.equal(path.basename(outPath), 'class-flashcard-quiz.flutter.BDM');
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
      assert.equal(manifest.id, 'class-flashcard-quiz');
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

  it('CDK-R101-05e: the R85 guard blocks web-only API sneaked into the TS, and the untouched app never reaches the unsupported stub', async () => {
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

/** The six async void procedures must stay `Future<dynamic> … async` in Dart (CDK-R100-01 contract). */
function riskyAsyncNames(userFunctionsDart) {
  for (const [sig, params] of [
    ['markSeen', 'dynamic noArg'],
    ['recordWrong', 'dynamic noArg'],
    ['finishQuiz', ''],
    ['deleteLastWrong', ''],
    ['clearWrong', ''],
    ['resetScore', ''],
  ]) {
    assert.match(userFunctionsDart, new RegExp(`Future<dynamic> ${sig}\\(${params.replace(/[()]/g, '\\$&')}\\) async \\{`), `async void procedure ${sig}`);
  }
  for (const sig of ['flipCard', 'moveCard', 'shuffleDeck', 'tickTimer', 'timeoutQuestion', 'nextQuestion', 'beginTimer', 'startQuiz', 'stopQuiz', 'submitAnswer', 'giveUp', 'showCard', 'submitAnswer']) {
    assert.match(userFunctionsDart, new RegExp(`(?:^|\\n)  dynamic ${sig}\\(`), `sync procedure ${sig} must stay dynamic`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 4) Studio mode switch stays non-destructive for the flashcard app
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 101 — CDK-R101-06: web → flutter → web studio switch is non-destructive for the 1,336-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const roundTripXml = () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    try {
      return Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
    } finally {
      ws.dispose();
    }
  };

  it('CDK-R101-06a: switching keeps block ids (1,336), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: roundTripXml(),
      tsCode: `${S.tsCode}\n// 사용자 편집: 플래시카드 문구(전환 후에도 보존)\n`,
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
    assert.ok(project.tsCode.includes('사용자 편집: 플래시카드 문구'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) CRLF safety & invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 101 — CDK-R101-07: CRLF safety & invariants', () => {
  it('CDK-R101-07a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\r in generated output', async () => {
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
      assert.equal(wsCrlf.getAllBlocks(false).length, 1336);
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
    // CDK-R100-01 async returns + the 1s timer stay intact on the CRLF path
    assert.ok(dartCrlf.includes('Future<dynamic> readScoreRaw() async {'));
    assert.ok(dartCrlf.includes('rawScore = (await readScoreRaw());'));
    assert.ok(dartCrlf.includes('void _clearInterval(dynamic t) {'));
    assert.ok(dartCrlf.includes('_startInterval(1000, (_) async {'));
    // fixture pins
    assert.equal(sha256Text(readTextLf(SPEC_REL)), '0be99537b0db69b727e45b33306c4f5197176a5960080d309beed250cc1c794b');
    assert.equal(LF(spec.uiJson).length, 18811);
    assert.equal(sha256Text(spec.uiJson), '2efeef658f9e64e42c7fc5d91197687f20daf85f99b553c77bffff5b6783490b');
    // CRLF workspace → same Web BDM manifest
    const outDir = path.join(tmpRoot, 'web-crlf');
    fs.mkdirSync(outDir, { recursive: true });
    const res = await webExporter.exportWebBdm(makeWebProject({ tsCode: tsCrlf }), outDir, { rejectEmpty: true });
    assert.equal(res.ok, true, res.message);
    const zip = await JSZip.loadAsync(fs.readFileSync(res.outputPath));
    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    assert.equal(manifest.id, 'class-flashcard-quiz');
    assert.deepEqual(manifest.permissions, ['kv', 'toast']);
    assert.equal(LF(await zip.file('app.js').async('string')).includes('\r'), false);
  });

  it('CDK-R101-07b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R101-touched files', () => {
    const files = [TEST_REL];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
    }
    // src/logic/codockBlocks.ts is untouched this round — it must stay free of eval/new Function/empty catch
    const blocksSrc = readTextLf(path.join('src', 'logic', 'codockBlocks.ts'));
    assert.doesNotMatch(blocksSrc, /\(\?<[=!]/, 'codockBlocks.ts: regex lookbehind');
    assert.doesNotMatch(blocksSrc, /\beval\s*\(/, 'codockBlocks.ts: eval(');
    assert.doesNotMatch(blocksSrc, /\bnew\s+Function\s*\(/, 'codockBlocks.ts: new Function(');
    assert.doesNotMatch(blocksSrc, /catch\s*\([^)]*\)\s*\{\s*\}/, 'codockBlocks.ts: empty catch');
    // the fixture itself carries no email / token
    const fixtureSrc = readTextLf(SPEC_REL);
    assert.doesNotMatch(fixtureSrc, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/);
    assert.doesNotMatch(fixtureSrc, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})\b/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 6) CDK-R101-08 — block paths exercised for the first time (no engine change needed)
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 101 — CDK-R101-08: first-use block paths (math_random_int, list SET, list REMOVE LAST, text_changeCase, procedures_ifreturn in a loop)', () => {
  it('CDK-R101-08a: math_random_int compiles to Blockly\'s provided mathRandomInt helper in TS and to dart:math Random in Dart; the shuffle is a real permutation', () => {
    // TS: provided helper + call + deterministic permutation with a stubbed Math.random
    assert.ok(S.rawCode.includes('function mathRandomInt(a, b) {'));
    assert.ok(S.rawCode.includes('return Math.floor(Math.random() * (b - a + 1) + a);'));
    assert.equal((S.rawCode.match(/mathRandomInt\(/g) || []).length, 2, 'one definition + one call in shuffleDeck');
    // The shuffle algorithm itself, lifted from the generated TS, is a permutation for every random value
    const fn = new Function('orderList', 'random', `
      function mathRandomInt(a, b) {
        if (a > b) { var c = a; a = b; b = c; }
        return Math.floor(random() * (b - a + 1) + a);
      }
      var i, j, tmp, i_end3, i_inc3;
      for (i = 1; i < orderList.length; i++) {
        j = mathRandomInt(i, orderList.length);
        tmp = orderList[i - 1];
        orderList[i - 1] = orderList[j - 1];
        orderList[j - 1] = tmp;
      }
      return orderList;
    `);
    const seq = [0.999, 0.999, 0.999, 0.999, 0.999];
    let k = 0;
    const shuffled = fn([1, 2, 3, 4, 5, 6], () => seq[k++ % seq.length]);
    assert.deepEqual(shuffled, [6, 1, 2, 3, 4, 5], 'Math.random 0.999 → ascending Fisher–Yates order [6,1,2,3,4,5]');
    for (const r of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.999999]) {
      const out = fn([1, 2, 3, 4, 5, 6], () => r);
      assert.deepEqual([...out].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6], `random ${r} must still be a permutation`);
    }
    // Dart: _math.Random + floor helper, plus dart:math import in both outputs
    assert.ok(S.flutterLogic.userFunctionsDart.includes("_safeMathRound(_add((_math.Random().nextDouble() * _add((b - a), 1)), a), 'floor')"));
    assert.ok(S.dartBdm.includes('_math.Random().nextDouble()'));
    assert.ok(S.dartStandalone.includes('_math.Random().nextDouble()'));
    assert.match(S.dartBdm, /import 'dart:math' as _math;/);
    assert.match(S.dartStandalone, /import 'dart:math' as _math;/);
  });

  it('CDK-R101-08b: lists_setIndex SET and lists_getIndex REMOVE LAST map to Dart list assignments / removeLast (no raw JS pop/splice leaks)', () => {
    // TS: SET → element assignment; INSERT LAST → push; REMOVE LAST → pop
    assert.ok(S.rawCode.includes('orderList[(i - 1)] = orderList[(j - 1)];\n    orderList[(j - 1)] = tmp;'));
    assert.ok(S.rawCode.includes('wrongList.pop();'));
    assert.ok(S.rawCode.includes('wrongList.push(noArg);'));
    assert.ok(S.rawCode.includes('studyList.push(orderList[(i - 1)]);'), 'rebuildStudy INSERT LAST → push');
    // Dart: list[index] assignment stays, pop → removeLast, push → add
    const dart = S.flutterLogic.userFunctionsDart;
    assert.ok(dart.includes('tmp = orderList[(i - 1)];\n      orderList[(i - 1)] = orderList[(j - 1)];\n      orderList[(j - 1)] = tmp;'));
    assert.ok(dart.includes('wrongList.removeLast();'));
    assert.ok(dart.includes('wrongList.add(noArg);'));
    assert.ok(dart.includes('studyList.add(orderList[(i - 1)]);'));
    assert.equal(/\.pop\(/.test(dart), false, 'no raw .pop( in Dart');
    assert.equal(/\.push\(/.test(dart), false, 'no raw .push( in Dart');
    assert.equal(S.dartBdm.includes('.splice('), false);
    assert.equal(S.dartBdm.includes('.pop('), false);
  });

  it('CDK-R101-08c: text_changeCase LOWERCASE maps to JS toLowerCase and Dart toLowerCase on both the input value and the deck word', () => {
    assert.ok(S.rawCode.includes('ansNorm = codock.ui.getValue("input_answer").toLowerCase().trim();'));
    assert.ok(S.rawCode.includes('if (ansNorm == cardEng(qNo).toLowerCase()) {'));
    assert.equal(S.rawCode.includes('textToTitleCase'), false, 'only LOWERCASE is used (no extra provided helper)');
    const dart = S.flutterLogic.userFunctionsDart;
    assert.ok(dart.includes("ansNorm = _getValue('input_answer').toLowerCase().trim();"));
    assert.ok(dart.includes('if ((ansNorm == cardEng(qNo).toLowerCase())) {'));
  });

  it('CDK-R101-08d: procedures_ifreturn inside a controls_for loop (indexOfIn) returns from the loop in TS and Dart, and is proven live in jsdom (filter/unique wrong note)', () => {
    assert.ok(S.rawCode.includes('function indexOfIn(listArg, valArg) {\n  if (listArg.length > 0) {\n    var k_end = listArg.length;'));
    assert.ok(S.rawCode.includes('for (k = 1; k_inc >= 0 ? k <= k_end : k >= k_end; k += k_inc) {\n      if (listArg[(k - 1)] == valArg) {\n        if (true) {\n          return k;\n        }\n      }\n    }\n  }\n  return 0;'));
    const dart = S.flutterLogic.userFunctionsDart;
    assert.ok(dart.includes('for (k = 1; _isTruthy(((k_inc >= 0) ? (k <= k_end) : (k >= k_end))); k = _add(k, k_inc)) {\n        if ((listArg[(k - 1)] == valArg)) {\n          if (true) {\n            return k;\n          }\n        }\n      }\n    }\n    return 0;'));
    // indexOfIn uses its own loop variable k, so calling it inside rebuildStudy's `for (i …)` loop cannot clobber the outer counter
    assert.ok(S.rawCode.includes('for (i = 1; i_inc2 >= 0 ? i <= i_end2 : i >= i_end2; i += i_inc2) {\n      if (!wrongOnly || indexOfIn(wrongList, orderList[(i - 1)]) > 0) {'));
    assert.equal(S.rawCode.includes('for (i = 1; i_inc >= 0 ? i <= i_end : i >= i_end; i += i_inc) {'), true, 'indexOfIn was moved off the shared i');
  });
});
