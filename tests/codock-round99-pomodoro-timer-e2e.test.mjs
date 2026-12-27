// Round 99 — Track 79 「수업 집중 포모도로 & 쉬는시간 타이머」 real-app E2E (seventh real app after 86/88b/90/93/94/98)
//
// Pattern coverage the earlier apps did not exercise:
//   ① real-time 1-second countdown via codock_set_interval / codock_clear_interval (timer-handle blocks):
//      duplicate-timer guard, pause / resume / reset / skip, interval cleared at phase end & dispose-safe
//   ② automatic phase transitions: focus(25m) → short break(5m) → long break(15m) every 4 focus sessions
//   ③ CodockProgress CDK-R98-01 percent header live verification (remaining share + 4-session goal share)
//   ④ settings screen: CodockSelect 25/15/45/50 · 5/3/10 · 15/10/20 minute presets (applied live / next phase)
//   ⑤ completed session history accumulated in KV (pomodoro_history) + record reset + reload restore
//   ⑥ error-free guards: start while running / resume when idle / pause when idle / empty history / bad select
//
// Bugs fixed in this round:
//   CDK-R99-01 (P1): no way to stop an interval from Blocks — `codock_interval` discarded its handle and
//     `clearInterval()` was emitted raw into Dart (`Undefined name 'clearInterval'`). Fix: new
//     `codock_set_interval` (stores the id in a Blockly variable) + `codock_clear_interval` blocks and
//     Flutter codegen mapping `clearInterval(x)` → `_clearInterval(x)` helper (cancels Timer + removes it
//     from `_timers`).
//   CDK-R99-02 (P0): a void procedure whose body contains `await` (codock_bodock_kv_set/get, codock_delay, …)
//     was emitted by Blockly's stock generator as `function name() { … await … }` → the exported .web.BDM
//     failed to parse ("SyntaxError: await is only valid in async functions"), while the Flutter export
//     already emitted `Future<dynamic> name() async`. Fix: promote void procedures containing `await`
//     to `async function` in src/logic/codockBlocks.ts; procedures without await stay byte-identical.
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

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round99-class-pomodoro-timer.spec.json');
const TEST_REL = path.join('tests', 'codock-round99-pomodoro-timer-e2e.test.mjs');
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

/** Same loader as tests/codock-round98-daily-dashboard-e2e.test.mjs — pure runtime deps (blockly only). */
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

// ── Fixture (Track 79 sample app #7: 「수업 집중 포모도로 & 쉬는시간 타이머」) ────────────────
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
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round99-e2e-'));
});
after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ── jsdom runtime helpers + FAKE TIMERS ───────────────────────────────────────────────────────
const KV_KEY = 'codock_kv_class-pomodoro-timer_pomodoro_history';
function bootExportedHtml(html, seedStorage = null) {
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
              for (let m = 0; m < 8; m += 1) await Promise.resolve();
            }
            for (let m = 0; m < 4; m += 1) await Promise.resolve();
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

function pomodoroHarness(window) {
  const $ = (id) => {
    const el = window.document.getElementById(id);
    assert.ok(el, `#${id} must exist in the exported index.html`);
    return el;
  };
  return {
    $,
    click: async (id) => { $(id).click(); await flush(); await flush(); },
    choose: async (id, v) => { $(id).value = v; $(id).dispatchEvent(new window.Event('change', { bubbles: true })); await flush(); await flush(); },
    stat: (id) => $(id).querySelector('.cd-stat-val').textContent,
    shown: (id) => ($(id).style.display === 'none' ? 'none' : 'shown'),
    toast: () => $('__codock_toast')?.textContent ?? '',
    recs: () => [1, 2, 3, 4, 5].map((i) => $(`rec_${i}`).textContent),
    progWidth: (id) => $(id).style.width,
    progLabel: (id) => $(`${id}_label`).textContent,
  };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app #7 spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 99 — CDK-R99-03: 959-block class-pomodoro-timer spec & real Blockly codegen', () => {
  it('CDK-R99-03a: the fixture is the 959-block / 38-type / 55-component / 3-screen 「수업 집중 포모도로 & 쉬는시간 타이머」 app and both manifests validate', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'class-pomodoro-timer');
    assert.equal(spec.app.name, '수업 집중 포모도로 & 쉬는시간 타이머');
    assert.equal(spec.app.version, '1.0.0');
    assert.equal(spec.app.category, 'education');
    assert.equal(spec.app.projectKind, 'bodock-web');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.deepEqual(spec.app.permissions, ['toast', 'kv']);
    assert.equal(spec.screens.length, 3);
    assert.deepEqual(spec.screens.map((s) => s.id), ['screen_timer', 'screen_settings', 'screen_record']);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_timer', 'card_settings', 'card_record']);
    assert.deepEqual(spec.screens.map((s) => s.visibleAtStart), [true, false, false]);
    assert.equal(spec.blockTypes.length, 38);
    assert.equal(compEntries.length, 55);
    assert.ok(spec.uiJson.includes('상품 $1 쿠폰 🎉 · 규칙 <4회 집중>'));
    assert.ok(spec.uiJson.includes('수업 집중 포모도로 & 쉬는시간 타이머'));

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 959, 'the app fixture must keep its 959 blocks');
    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    assert.equal(new Set(compEntries.map((c) => c.compId)).size, 55, 'compIds must be unique');

    const ws0 = newWorkspaceFromXml(blocksXml);
    const blocks = ws0.getAllBlocks(false);
    assert.equal(blocks.length, 959, 'every XML block must load into the Blockly workspace');
    for (const type of spec.blockTypes) assert.ok(Blockly.Blocks[type], `Blockly block definition missing: ${type}`);
    for (const type of [
      'codock_on_start', 'codock_on_click', 'codock_on_change',
      'codock_set_interval', 'codock_clear_interval',
      'codock_set_text', 'codock_get_value', 'codock_set_value', 'codock_set_visible', 'codock_set_progress', 'codock_toast',
      'codock_bodock_kv_set', 'codock_bodock_kv_get',
      'procedures_defnoreturn', 'procedures_callnoreturn', 'procedures_defreturn', 'procedures_callreturn', 'procedures_ifreturn',
      'controls_if', 'controls_for', 'controls_whileUntil', 'lists_create_with', 'lists_getIndex', 'lists_setIndex', 'lists_length',
      'math_round', 'text_getSubstring', 'text_indexOf', 'text_trim',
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
      'btn_go_timer', 'btn_go_settings', 'btn_go_record',
      'btn_start', 'btn_pause', 'btn_resume', 'btn_reset', 'btn_skip',
      'select_focus', 'select_short', 'select_long', 'btn_settings_default',
      'btn_clear_records',
      'badge_phase', 'badge_state', 'badge_cycle', 'txt_phase_title', 'stat_time', 'prog_remain', 'alert_timer',
      'txt_settings_note', 'badge_settings', 'alert_settings',
      'stat_focus_cnt', 'stat_focus_min', 'stat_break_cnt', 'prog_record', 'badge_record',
      'rec_1', 'rec_5', 'txt_rec_empty', 'alert_record', 'badge_screen',
      'card_timer', 'card_settings', 'card_record',
    ]) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
    }
    assert.ok(compIdSet.has('txt_tip'), 'static tip component must exist in the UI');
    for (const c of compEntries) {
      assert.ok(
        [
          'PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'CodockText', 'CodockButton', 'CodockSelect',
          'CodockBadge', 'CodockStat', 'CodockProgress', 'CodockAlert',
        ].includes(c.type),
        `unexpected component type ${c.type}`
      );
    }
    const byType = (t) => compEntries.filter((c) => c.type === t).map((c) => c.compId).sort();
    assert.deepEqual(byType('CodockSelect'), ['select_focus', 'select_long', 'select_short']);
    assert.deepEqual(byType('CodockProgress'), ['prog_record', 'prog_remain']);
    assert.equal(byType('CodockButton').length, 10);
    assert.equal(byType('CodockStat').length, 4);
    assert.equal(byType('CodockAlert').length, 3);
    assert.equal(byType('CodockBadge').length, 7);
    assert.equal(byType('CodockText').length, 13);
    assert.equal(byType('CardBox').length, 3);
    assert.equal(byType('RowBox').length, 9);
    assert.deepEqual(byType('ColumnBox'), ['col_rec']);

    // every screen's component list is a real, disjoint subset of the UI compIds (plus shared header/nav)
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

  it('CDK-R99-03b: real Blockly loads the 959-block XML, generates deterministic TS, and round-trips identically (ids/types/TS)', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    let roundTripXml;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 959);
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
    assert.equal(rawCode.length, 14164, 'raw Blockly TS length changed — update the fixture pins deliberately');
    assert.equal(sha256Text(tsCode), '2b3063975f5fca6297818e011ab2b39b0970f2e540aa2498f72ee31bea1917e6', 'generated 959-block TS is no longer byte-identical to the Track 79 baseline');

    // 24 procedures: 2 async void (advancePhase, clearRecords contain await), 22 sync
    assert.equal((rawCode.match(/^async function \w+\(/gm) || []).length, 2, 'exactly advancePhase + clearRecords are async');
    assert.equal((rawCode.match(/^function \w+\(/gm) || []).length, 22, '22 synchronous procedures');
    for (const fn of ['advancePhase', 'clearRecords']) {
      assert.ok(rawCode.includes(`async function ${fn}(`), `CDK-R99-02: void procedure ${fn} emits await → must be async function`);
    }
    for (const fn of [
      'parseHistory', 'buildHistoryBuf', 'minOf', 'phaseNameOf', 'phaseMinOf', 'phaseSeconds', 'secLabelOf', 'stateLabel',
      'tokenMinutes', 'historyLabel', 'refreshRecord', 'renderSettingsNote', 'renderTimer', 'applySettings', 'applySettingsQuiet',
      'beginTick', 'startTimer', 'resumeTimer', 'pauseTimer', 'resetTimer', 'onTick', 'showScreen',
    ]) {
      assert.ok(rawCode.includes(`function ${fn}(`), `procedure ${fn} missing or unexpectedly async`);
      assert.equal(rawCode.includes(`async function ${fn}(`), false, `sync procedure ${fn} must stay byte-identical (no async)`);
    }
    // return procedures stay stock (minOf / phaseNameOf / phaseMinOf / phaseSeconds / secLabelOf / stateLabel / tokenMinutes / historyLabel)
    assert.equal((rawCode.match(/^async function /gm) || []).length, 2);

    // timer handle flow: single codock_set_interval, four codock_clear_interval usages, assignments & null resets
    assert.equal((rawCode.match(/timerId = setInterval\(async \(\): Promise<void> => \{/g) || []).length, 1, 'only beginTick may create the interval');
    assert.ok(rawCode.includes('timerId = setInterval(async (): Promise<void> => {\n    onTick();\n  }, 1000);'));
    assert.equal((rawCode.match(/clearInterval\(timerId\);/g) || []).length, 4, 'beginTick + pauseTimer + resetTimer + advancePhase clear the handle');
    assert.equal((rawCode.match(/timerId = null;/g) || []).length, 4);
    assert.ok(rawCode.includes('function beginTick() {\n  clearInterval(timerId);\n  timerId = null;\n  running = true;\n  timerId = setInterval('), 'beginTick clears any leftover handle BEFORE creating the new interval (duplicate-timer guard)');

    // phase transitions + tokens from the real session duration (totalSec / 60)
    assert.ok(rawCode.includes("tokNow = 'F' + String(String(Math.floor(totalSec / 60)));"));
    assert.ok(rawCode.includes("tokNow = 'S' + String(String(Math.floor(totalSec / 60)));"));
    assert.ok(rawCode.includes("tokNow = 'L' + String(String(Math.floor(totalSec / 60)));"));
    assert.ok(rawCode.includes('if (cycleCount >= 4) {'));
    assert.ok(rawCode.includes("phase = 'long';"));
    assert.ok(rawCode.includes('cycleCount = 0;'));
    assert.ok(rawCode.includes("phase = 'short';"));
    // KV accumulation key + F/S/L shift helper + record scan
    assert.ok(rawCode.includes('await codock.kv.set("pomodoro_history", String(buf));'));
    assert.ok(rawCode.includes('savedRaw = ((await codock.kv.get("pomodoro_history")) ?? \'\');'));
    assert.ok(rawCode.includes("if (tok.slice(0, 1) == 'F') {"));
    assert.ok(rawCode.includes('focusMinSum = focusMinSum + tokenMinutes(tok);'));
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_record", Number((focusCnt * 100) / 4));'));
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_remain", Number((remaining * 100) / totalSec));'));
    // duplicate start guard + idle resume guard
    assert.ok(rawCode.includes("'⚠️ 이미 타이머가 돌아가고 있어요. 중복으로 시작하지 않아요.'"));
    assert.ok(rawCode.includes("'⚠️ 멈춰 있던 타이머가 없어요. [▶ 시작]으로 새로 시작해 주세요.'"));
    // string escaping inside blocks (dynamic texts with $1 / <> / emoji survive into generated TS)
    assert.ok(rawCode.includes("codock.ui.setText(\"alert_record\", String('🧹 완료 세션 기록을 모두 지웠어요. KV 기록도 비웠어요.'));"));
    assert.ok(rawCode.includes("codock.ui.setText(\"badge_record\", String(['집중 ',String(focusCnt),'회 · 목표 4회'].join('')));"));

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

  it('CDK-R99-03c: TS handler composition — 10 onClick + 3 onChange + onStart, wiring of the new timer blocks and guards', () => {
    const code = S.rawCode;
    assert.equal((code.match(/codock\.ui\.onClick\("/g) || []).length, 10);
    assert.equal((code.match(/codock\.ui\.onChange\("/g) || []).length, 3);
    assert.ok(code.includes('(async (): Promise<void> => {\n  codock.ui.setValue("select_focus"'), 'onStart IIFE missing');
    for (const id of ['btn_go_timer', 'btn_go_settings', 'btn_go_record', 'btn_start', 'btn_pause', 'btn_resume', 'btn_reset', 'btn_skip', 'btn_settings_default', 'btn_clear_records']) {
      assert.ok(code.includes(`codock.ui.onClick("${id}",`), `click handler ${id} missing`);
    }
    for (const id of ['select_focus', 'select_short', 'select_long']) {
      assert.ok(code.includes(`codock.ui.onChange("${id}",`), `change handler ${id} missing`);
    }
    assert.ok(code.includes('btn_skip') && code.includes('advancePhase(0);'));
    assert.ok(code.includes('clearRecords();'));

    // onStart: selects 25/5/15 → state init → KV read → parseHistory → refreshRecord → render → showScreen('timer')
    const startPos = code.indexOf('codock.ui.setValue("select_focus", String(\'25\'));');
    assert.ok(startPos > 0, 'onStart must seed select_focus to 25');
    const order = [
      'codock.ui.setValue("select_short", String(\'5\'));',
      'codock.ui.setValue("select_long", String(\'15\'));',
      'focusMin = 25;',
      'shortMin = 5;',
      'longMin = 15;',
      "phase = 'focus';",
      'cycleCount = 0;',
      'running = false;',
      'totalSec = 1500;',
      'remaining = 1500;',
      'savedRaw = ((await codock.kv.get("pomodoro_history")) ?? \'\');',
      'parseHistory(savedRaw);',
      'refreshRecord();',
      'renderSettingsNote();',
      'renderTimer();',
      "showScreen('timer');",
    ];
    let cursor = startPos;
    for (const needle of order) {
      const at = code.indexOf(needle, cursor);
      assert.ok(at >= cursor, `onStart step out of order or missing: ${needle}`);
      cursor = at + needle.length;
    }
    // showScreen toggles all three cards
    assert.ok(code.includes('codock.ui.setVisible("card_timer", false);'));
    assert.ok(code.includes('codock.ui.setVisible("card_settings", false);'));
    assert.ok(code.includes('codock.ui.setVisible("card_record", false);'));
    assert.ok(code.includes('codock.ui.setVisible("card_timer", true);'));
    assert.ok(code.includes('codock.ui.setVisible("card_settings", true);'));
    assert.ok(code.includes('codock.ui.setVisible("card_record", true);'));
    // phase token + KV read-back (kv.set → kv.get → parseHistory → refreshRecord)
    assert.ok(code.includes('buildHistoryBuf();'));
    assert.ok(code.includes('await codock.kv.set("pomodoro_history", String(buf));\n    savedRaw = ((await codock.kv.get("pomodoro_history")) ?? \'\');\n    parseHistory(savedRaw);\n    refreshRecord();'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2) .web.BDM export + jsdom runtime (fake timers) + store validation
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 99 — CDK-R99-04: .web.BDM export (959-block app) + jsdom fake-timer interactions + store validation', () => {
  it('CDK-R99-04a: transpile + exportWebBdm produce a valid class-pomodoro-timer.web.BDM (ZIP 4 files, permissions kv+toast, maintainer review) and the browser path agrees', async () => {
    const js = irTranspiler.transpileCodockTs(S.tsCode);
    assert.equal(js.includes('Promise<void>'), false, 'TS type annotations must be stripped');
    assert.doesNotThrow(() => new vm.Script(js, { filename: 'transpiled_app.js' }), 'CDK-R99-02: the transpiled Web app JS must parse (async procedures)');

    const outDir = path.join(tmpRoot, 'web');
    fs.mkdirSync(outDir, { recursive: true });
    const projectWeb = makeWebProject();
    const res = await webExporter.exportWebBdm(projectWeb, outDir, { rejectEmpty: true });
    assert.equal(res.ok, true, res.message);
    assert.equal(res.target, 'web-bdm');
    const outPath = res.outputPath;
    S.webBdmPath = outPath;
    assert.equal(path.basename(outPath), 'class-pomodoro-timer.web.BDM');
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 30000, `web BDM size ${res.bytes}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'class-pomodoro-timer');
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
      'card_timer', 'card_settings', 'card_record', 'btn_go_timer', 'btn_go_settings', 'btn_go_record',
      'badge_phase', 'badge_state', 'badge_cycle', 'txt_phase_title', 'stat_time', 'prog_remain', 'prog_remain_label', 'alert_timer',
      'btn_start', 'btn_pause', 'btn_resume', 'btn_reset', 'btn_skip',
      'select_focus', 'select_short', 'select_long', 'badge_settings', 'txt_settings_note', 'alert_settings', 'btn_settings_default',
      'stat_focus_cnt', 'stat_focus_min', 'stat_break_cnt', 'prog_record', 'prog_record_label', 'badge_record',
      'rec_1', 'rec_2', 'rec_3', 'rec_4', 'rec_5', 'txt_rec_empty', 'alert_record', 'btn_clear_records', 'badge_screen', 'txt_title', 'txt_tip',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
    }
    assert.ok(html.includes('수업 집중 포모도로 &amp; 쉬는시간 타이머'));
    assert.ok(html.includes('상품 $1 쿠폰'));
    assert.ok(html.includes('&lt;4회 집중&gt;'), 'angle brackets must be HTML-escaped in the static tip');
    assert.ok(html.includes('<select id="select_focus"'));
    assert.ok(html.includes('<select id="select_short"'));
    assert.ok(html.includes('<select id="select_long"'));
    assert.ok(html.includes("<option value=\"25\""));
    assert.ok(html.includes("<option value=\"15\""));
    assert.ok(html.includes("<option value=\"5\""));
    assert.ok(appJs.includes('🎉 완료! 다음은 '), 'emoji toast survives in the transpiled app.js');
    assert.ok(appJs.includes('const codock = (() => {'), 'runtime shim missing from app.js');
    assert.ok(appJs.includes('codock_kv_class-pomodoro-timer_'), 'KV prefix must carry the app id');
    S.webHtml = html;
    S.webAppJs = appJs;

    const browserRes = await webBrowser.buildBrowserWebBdmPackage(projectWeb, { rejectEmpty: true });
    assert.equal(browserRes.ok, true, browserRes.ok ? '' : browserRes.message);
    assert.equal(LF(browserRes.manifestJson), LF(bdm.serializeBdmManifest(S.webManifest)));
    const browserKeys = Object.keys(browserRes.zip.files).filter((k) => !browserRes.zip.files[k].isDir).sort();
    assert.deepEqual(browserKeys, ['app.js', 'index.html', 'manifest.json', 'styles.css']);
    assert.ok(LF(await browserRes.zip.file('index.html').async('string')).includes('id="btn_start"'));
  });

  it('CDK-R99-04b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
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

  it('CDK-R99-04c: jsdom part 1 — boot 25:00 ready, start + duplicate-timer guard, live ticks + R98 progress header 100→99→50%, pause/resume/reset', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = pomodoroHarness(w);
    const fake = w.__fake;
    try {
      // ── boot ──
      assert.equal(h.$('txt_title').textContent, '수업 집중 포모도로 & 쉬는시간 타이머');
      assert.equal(h.$('txt_tip').textContent, '💡 25분 집중 → 5분 휴식 · 4번 집중하면 15분 긴 휴식! · 상품 $1 쿠폰 🎉 · 규칙 <4회 집중>');
      assert.deepEqual([h.shown('card_timer'), h.shown('card_settings'), h.shown('card_record')], ['shown', 'none', 'none']);
      assert.equal(h.$('badge_screen').textContent, '⏱ 타이머');
      assert.equal(h.stat('stat_time'), '25:00');
      assert.deepEqual([h.$('badge_phase').textContent, h.$('badge_state').textContent, h.$('badge_cycle').textContent, h.$('txt_phase_title').textContent], ['🎯 집중', '⏸ 준비됨', '긴 휴식까지 4번', '🎯 집중 시간']);
      assert.equal(h.$('alert_timer').textContent, '▶ [시작]을 누르면 🎯 집중 25분이 시작돼요.');
      assert.equal(h.progWidth('prog_remain'), '100%');
      assert.equal(h.progLabel('prog_remain'), '100%');
      assert.deepEqual([h.$('select_focus').value, h.$('select_short').value, h.$('select_long').value], ['25', '5', '15']);
      assert.equal(h.$('txt_settings_note').textContent, '⏱ 집중 25분 · ☕ 짧은 휴식 5분 · 🌿 긴 휴식 15분');
      assert.equal(h.$('badge_settings').textContent, '⏱ 25 / ☕ 5 / 🌿 15');
      assert.deepEqual([h.stat('stat_focus_cnt'), h.stat('stat_focus_min'), h.stat('stat_break_cnt')], ['0회', '0분', '0회']);
      assert.deepEqual(h.recs(), ['—', '—', '—', '—', '—']);
      assert.equal(h.shown('txt_rec_empty'), 'shown');
      assert.equal(h.progWidth('prog_record'), '0%');
      assert.equal(h.progLabel('prog_record'), '0%');
      assert.equal(h.$('badge_record').textContent, '집중 0회 · 목표 4회');
      assert.equal(fake.setCalls, 0, 'no interval at boot');
      assert.equal(fake.intervals.size, 0);

      // ── start + duplicate guard ──
      await h.click('btn_start');
      assert.equal(fake.setCalls, 1);
      assert.equal(fake.intervals.size, 1);
      assert.equal(h.$('badge_state').textContent, '▶ 진행 중');
      assert.equal(h.$('alert_timer').textContent, '⏳ 🎯 집중 진행 중! 남은 시간 25:00');
      assert.equal(h.toast(), '▶ 🎯 집중 25분을 시작해요!');

      await h.click('btn_start');
      assert.equal(fake.setCalls, 1, 'duplicate start must NOT create a second interval');
      assert.equal(fake.intervals.size, 1);
      assert.equal(h.$('alert_timer').textContent, '⚠️ 이미 타이머가 돌아가고 있어요. 중복으로 시작하지 않아요.');
      assert.equal(h.toast(), '⚠️ 이미 타이머가 진행 중이에요.');
      assert.equal(h.$('badge_state').textContent, '▶ 진행 중');

      // ── ticks ──
      await fake.tick(1);
      assert.equal(h.stat('stat_time'), '24:59');
      assert.equal(h.$('alert_timer').textContent, '⏳ 🎯 집중 진행 중! 남은 시간 24:59');
      assert.equal(h.progWidth('prog_remain'), '99.93333333333334%');
      assert.equal(h.progLabel('prog_remain'), '100%', 'CDK-R98-01: 99.933% rounds to 100% on Web too');
      await fake.tick(14);
      assert.equal(h.stat('stat_time'), '24:45');
      assert.equal(h.progWidth('prog_remain'), '99%');
      assert.equal(h.progLabel('prog_remain'), '99%');
      await fake.tick(735);
      assert.equal(h.stat('stat_time'), '12:30');
      assert.equal(h.progWidth('prog_remain'), '50%');
      assert.equal(h.progLabel('prog_remain'), '50%', 'CDK-R98-01: 50% header at half time');
      assert.equal(h.$('alert_timer').textContent, '⏳ 🎯 집중 진행 중! 남은 시간 12:30');
      assert.equal(fake.setCalls, 1);
      assert.equal(fake.intervals.size, 1);

      // ── pause / resume / reset ──
      await h.click('btn_pause');
      assert.equal(fake.intervals.size, 0, 'pause clears the interval');
      assert.equal(fake.clearCalls, 1);
      assert.equal(h.$('badge_state').textContent, '⏸ 일시정지됨');
      assert.equal(h.$('alert_timer').textContent, '⏸ 일시정지했어요. [⏵ 재개]로 이어서 계속할 수 있어요.');
      assert.equal(h.toast(), '⏸ 일시정지했어요.');
      await h.click('btn_pause');
      assert.equal(h.$('alert_timer').textContent, '⚠️ 일시정지할 타이머가 없어요.');
      assert.equal(h.toast(), '⚠️ 진행 중인 타이머가 없어요.');
      assert.equal(fake.clearCalls, 1);
      await fake.tick(5);
      assert.equal(h.stat('stat_time'), '12:30', 'paused ticks change nothing');
      await h.click('btn_resume');
      assert.equal(fake.setCalls, 2);
      assert.equal(fake.intervals.size, 1);
      assert.equal(h.$('badge_state').textContent, '▶ 진행 중');
      assert.equal(h.$('alert_timer').textContent, '⏳ 🎯 집중 진행 중! 남은 시간 12:30');
      assert.equal(h.toast(), '⏵ 이어서 계속할게요!');
      await fake.tick(1);
      assert.equal(h.stat('stat_time'), '12:29');
      await h.click('btn_reset');
      assert.equal(fake.intervals.size, 0, 'reset clears the interval');
      assert.equal(fake.clearCalls, 2);
      assert.equal(h.stat('stat_time'), '25:00');
      assert.equal(h.$('badge_state').textContent, '⏸ 준비됨');
      assert.equal(h.progWidth('prog_remain'), '100%');
      assert.equal(h.progLabel('prog_remain'), '100%');
      assert.equal(h.$('alert_timer').textContent, '🔄 🎯 집중 시간을 25분으로 되돌렸어요.');
      assert.equal(h.toast(), '🔄 타이머를 리셋했어요.');
      await fake.tick(5);
      assert.equal(h.stat('stat_time'), '25:00');
      await h.click('btn_resume');
      assert.equal(fake.intervals.size, 0);
      assert.equal(h.$('alert_timer').textContent, '⚠️ 멈춰 있던 타이머가 없어요. [▶ 시작]으로 새로 시작해 주세요.');
      assert.equal(h.toast(), '⚠️ 재개할 타이머가 없어요.');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R99-04d: jsdom part 2 — focus→short break auto transition, record slots, skip, 4-cycle → long break 15:00, long break → focus', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = pomodoroHarness(w);
    const fake = w.__fake;
    try {
      // focus #1: 1499 ticks → 00:01 then the final tick completes the phase
      await h.click('btn_start');
      await fake.tick(1499);
      assert.equal(h.stat('stat_time'), '00:01');
      assert.equal(h.$('badge_phase').textContent, '🎯 집중');
      assert.equal(h.$('badge_state').textContent, '▶ 진행 중');
      assert.equal(h.progWidth('prog_remain'), '0.06666666666666667%');
      await fake.tick(1);
      assert.equal(fake.intervals.size, 0, 'phase completion clears the interval');
      assert.equal(h.stat('stat_time'), '05:00');
      assert.equal(h.$('badge_phase').textContent, '☕ 짧은 휴식');
      assert.equal(h.$('txt_phase_title').textContent, '☕ 짧은 휴식 시간');
      assert.equal(h.$('badge_state').textContent, '⏸ 준비됨');
      assert.equal(h.$('badge_cycle').textContent, '긴 휴식까지 3번');
      assert.equal(h.progWidth('prog_remain'), '100%');
      assert.equal(h.$('alert_timer').textContent, '🎉 완료! 이제 ☕ 짧은 휴식 5분 차례예요. [▶ 시작]을 눌러 주세요.');
      assert.equal(h.toast(), '🎉 완료! 다음은 ☕ 짧은 휴식 5분이에요.');
      assert.deepEqual([h.stat('stat_focus_cnt'), h.stat('stat_focus_min'), h.stat('stat_break_cnt')], ['1회', '25분', '0회']);
      assert.deepEqual(h.recs(), ['🎯 집중 25분', '—', '—', '—', '—']);
      assert.equal(h.progWidth('prog_record'), '25%');
      assert.equal(h.progLabel('prog_record'), '25%');
      assert.equal(h.$('badge_record').textContent, '집중 1회 · 목표 4회');
      assert.equal(h.shown('txt_rec_empty'), 'none');
      assert.equal(w.localStorage.getItem(KV_KEY), 'F25');
      await fake.tick(5);
      assert.equal(h.stat('stat_time'), '05:00');

      // short break #1 completes → focus (cycle stays 1)
      await h.click('btn_start');
      await fake.tick(300);
      assert.equal(fake.intervals.size, 0);
      assert.equal(h.stat('stat_time'), '25:00');
      assert.equal(h.$('badge_phase').textContent, '🎯 집중');
      assert.equal(h.$('badge_cycle').textContent, '긴 휴식까지 3번');
      assert.equal(h.$('alert_timer').textContent, '🎉 완료! 이제 🎯 집중 25분 차례예요. [▶ 시작]을 눌러 주세요.');
      assert.equal(h.toast(), '🎉 완료! 다음은 🎯 집중 25분이에요.');
      assert.equal(h.stat('stat_break_cnt'), '1회');
      assert.deepEqual(h.recs(), ['☕ 짧은 휴식 5분', '🎯 집중 25분', '—', '—', '—']);
      assert.equal(w.localStorage.getItem(KV_KEY), 'F25|S5');

      // focus #2 + short break #2
      await h.click('btn_start');
      await fake.tick(1500);
      assert.equal(h.$('badge_cycle').textContent, '긴 휴식까지 2번');
      assert.equal(h.stat('stat_focus_cnt'), '2회');
      assert.equal(h.stat('stat_focus_min'), '50분');
      assert.equal(h.progLabel('prog_record'), '50%');
      assert.deepEqual(h.recs(), ['🎯 집중 25분', '☕ 짧은 휴식 5분', '🎯 집중 25분', '—', '—']);
      assert.equal(w.localStorage.getItem(KV_KEY), 'F25|S5|F25');
      await h.click('btn_start');
      await fake.tick(300);
      assert.equal(h.stat('stat_break_cnt'), '2회');
      assert.deepEqual(h.recs(), ['☕ 짧은 휴식 5분', '🎯 집중 25분', '☕ 짧은 휴식 5분', '🎯 집중 25분', '—']);
      assert.equal(w.localStorage.getItem(KV_KEY), 'F25|S5|F25|S5');

      // focus #3 → skip short break #3 (no history, no cycle change)
      await h.click('btn_start');
      await fake.tick(1500);
      assert.equal(h.$('badge_cycle').textContent, '긴 휴식까지 1번');
      assert.equal(h.stat('stat_focus_cnt'), '3회');
      assert.equal(h.stat('stat_focus_min'), '75분');
      assert.equal(h.progLabel('prog_record'), '75%');
      assert.equal(w.localStorage.getItem(KV_KEY), 'F25|S5|F25|S5|F25');
      const beforeSkip = w.localStorage.getItem(KV_KEY);
      await h.click('btn_skip');
      assert.equal(h.$('badge_phase').textContent, '🎯 집중');
      assert.equal(h.stat('stat_time'), '25:00');
      assert.equal(h.stat('stat_focus_cnt'), '3회');
      assert.equal(h.stat('stat_break_cnt'), '2회');
      assert.equal(h.$('badge_cycle').textContent, '긴 휴식까지 1번');
      assert.equal(w.localStorage.getItem(KV_KEY), beforeSkip, 'skip must not add history');
      assert.equal(h.$('alert_timer').textContent, '⏭ 건너뛰었어요. 다음은 🎯 집중 25분 차례예요.');
      assert.equal(h.toast(), '⏭ 다음 단계로 건너뛰었어요.');

      // focus #4 → long break 15:00, cycle resets to 0 (badge back to 4번), goal 100%
      await h.click('btn_start');
      await fake.tick(1500);
      assert.equal(fake.intervals.size, 0);
      assert.equal(h.stat('stat_time'), '15:00');
      assert.equal(h.$('badge_phase').textContent, '🌿 긴 휴식');
      assert.equal(h.$('txt_phase_title').textContent, '🌿 긴 휴식 시간');
      assert.equal(h.$('badge_state').textContent, '⏸ 준비됨');
      assert.equal(h.$('badge_cycle').textContent, '긴 휴식까지 4번');
      assert.deepEqual([h.stat('stat_focus_cnt'), h.stat('stat_focus_min'), h.stat('stat_break_cnt')], ['4회', '100분', '2회']);
      assert.equal(h.progWidth('prog_record'), '100%');
      assert.equal(h.progLabel('prog_record'), '100%');
      assert.deepEqual(h.recs(), ['🎯 집중 25분', '🎯 집중 25분', '☕ 짧은 휴식 5분', '🎯 집중 25분', '☕ 짧은 휴식 5분']);
      assert.equal(h.$('alert_timer').textContent, '🎉 완료! 이제 🌿 긴 휴식 15분 차례예요. [▶ 시작]을 눌러 주세요.');
      assert.equal(h.toast(), '🎉 완료! 다음은 🌿 긴 휴식 15분이에요.');
      assert.equal(w.localStorage.getItem(KV_KEY), 'F25|S5|F25|S5|F25|F25');

      // long break completes (900s) → focus, L15 recorded
      await h.click('btn_start');
      await fake.tick(900);
      assert.equal(fake.intervals.size, 0);
      assert.equal(h.$('badge_phase').textContent, '🎯 집중');
      assert.equal(h.stat('stat_time'), '25:00');
      assert.equal(h.stat('stat_break_cnt'), '3회');
      assert.equal(h.stat('stat_focus_cnt'), '4회');
      assert.equal(h.stat('stat_focus_min'), '100분');
      assert.deepEqual(h.recs(), ['🌿 긴 휴식 15분', '🎯 집중 25분', '🎯 집중 25분', '☕ 짧은 휴식 5분', '🎯 집중 25분']);
      assert.equal(h.progLabel('prog_record'), '100%');
      assert.equal(w.localStorage.getItem(KV_KEY), 'F25|S5|F25|S5|F25|F25|L15');
      assert.equal(h.$('alert_timer').textContent, '🎉 완료! 이제 🎯 집중 25분 차례예요. [▶ 시작]을 눌러 주세요.');
      assert.equal(h.toast(), '🎉 완료! 다음은 🎯 집중 25분이에요.');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R99-04e: jsdom part 3 — settings screen (CodockSelect live / running next-phase / real 15m token F15 / defaults), record screen + clear', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = pomodoroHarness(w);
    const fake = w.__fake;
    try {
      await h.click('btn_go_settings');
      assert.deepEqual([h.shown('card_settings'), h.shown('card_timer'), h.shown('card_record')], ['shown', 'none', 'none']);
      assert.equal(h.$('badge_screen').textContent, '⚙️ 시간 설정');

      // short 5 → 3, long 15 → 10, focus 25 → 15 (not running → current phase resets)
      await h.choose('select_short', '3');
      assert.equal(h.$('txt_settings_note').textContent, '⏱ 집중 25분 · ☕ 짧은 휴식 3분 · 🌿 긴 휴식 15분');
      assert.equal(h.$('badge_settings').textContent, '⏱ 25 / ☕ 3 / 🌿 15');
      assert.equal(h.$('alert_settings').textContent, '✅ 새 시간을 적용했어요. [⏱ 타이머]에서 확인해 보세요.');
      assert.equal(h.toast(), '✅ 시간 설정을 적용했어요.');
      await h.choose('select_long', '10');
      assert.equal(h.$('txt_settings_note').textContent, '⏱ 집중 25분 · ☕ 짧은 휴식 3분 · 🌿 긴 휴식 10분');
      assert.equal(h.$('badge_settings').textContent, '⏱ 25 / ☕ 3 / 🌿 10');
      await h.choose('select_focus', '15');
      assert.equal(h.$('txt_settings_note').textContent, '⏱ 집중 15분 · ☕ 짧은 휴식 3분 · 🌿 긴 휴식 10분');
      assert.equal(h.$('badge_settings').textContent, '⏱ 15 / ☕ 3 / 🌿 10');
      assert.equal(h.stat('stat_time'), '15:00');
      assert.equal(h.progWidth('prog_remain'), '100%');
      await h.click('btn_go_timer');
      assert.equal(h.$('alert_timer').textContent, '▶ [시작]을 누르면 🎯 집중 15분이 시작돼요.');

      // running: settings change applies next phase, current countdown untouched
      await h.click('btn_start');
      await fake.tick(1);
      assert.equal(h.stat('stat_time'), '14:59');
      await h.click('btn_go_settings');
      await h.choose('select_focus', '50');
      assert.equal(h.$('alert_settings').textContent, '⏳ 타이머가 진행 중이에요. 새 시간은 다음 단계부터 적용돼요.');
      assert.equal(h.toast(), '⏳ 진행 중에는 다음 단계부터 적용돼요.');
      assert.equal(h.stat('stat_time'), '14:59', 'running countdown untouched');
      assert.equal(h.progLabel('prog_remain'), '100%');
      assert.equal(h.$('txt_settings_note').textContent, '⏱ 집중 50분 · ☕ 짧은 휴식 3분 · 🌿 긴 휴식 10분');
      await h.click('btn_go_timer');
      await fake.tick(899);
      // 15-minute session finished → token records the REAL 15m (not the new 50m), next short break uses shortMin 3 → 03:00
      assert.equal(fake.intervals.size, 0);
      assert.equal(h.$('badge_phase').textContent, '☕ 짧은 휴식');
      assert.equal(h.stat('stat_time'), '03:00');
      assert.equal(h.stat('stat_focus_cnt'), '1회');
      assert.equal(h.stat('stat_focus_min'), '15분');
      assert.equal(h.recs()[0], '🎯 집중 15분');
      assert.equal(w.localStorage.getItem(KV_KEY), 'F15');
      assert.equal(h.progLabel('prog_record'), '25%');

      // defaults button: 25/5/15 + current short break resets to 05:00 (single alert/toast)
      await h.click('btn_go_settings');
      await h.click('btn_settings_default');
      assert.deepEqual([h.$('select_focus').value, h.$('select_short').value, h.$('select_long').value], ['25', '5', '15']);
      assert.equal(h.$('txt_settings_note').textContent, '⏱ 집중 25분 · ☕ 짧은 휴식 5분 · 🌿 긴 휴식 15분');
      assert.equal(h.$('badge_settings').textContent, '⏱ 25 / ☕ 5 / 🌿 15');
      assert.equal(h.$('alert_settings').textContent, '🔄 기본 시간(25/5/15분)으로 되돌렸어요.');
      assert.equal(h.toast(), '🔄 기본 시간으로 되돌렸어요.');
      assert.equal(h.stat('stat_time'), '05:00');

      // record screen: stats, clamp 5/4 → 100%, then clear
      await h.click('btn_go_record');
      assert.deepEqual([h.shown('card_record'), h.shown('card_timer')], ['shown', 'none']);
      assert.equal(h.$('badge_screen').textContent, '📋 세션 기록');
      assert.equal(h.stat('stat_focus_cnt'), '1회');
      assert.equal(h.stat('stat_focus_min'), '15분');
      assert.equal(h.stat('stat_break_cnt'), '0회');
      assert.equal(h.recs()[0], '🎯 집중 15분');
      assert.equal(h.progLabel('prog_record'), '25%');
      await h.click('btn_clear_records');
      assert.equal(h.stat('stat_focus_cnt'), '0회');
      assert.equal(h.stat('stat_focus_min'), '0분');
      assert.equal(h.stat('stat_break_cnt'), '0회');
      assert.deepEqual(h.recs(), ['—', '—', '—', '—', '—']);
      assert.equal(h.shown('txt_rec_empty'), 'shown');
      assert.equal(h.progWidth('prog_record'), '0%');
      assert.equal(h.progLabel('prog_record'), '0%');
      assert.equal(h.$('badge_record').textContent, '집중 0회 · 목표 4회');
      assert.equal(w.localStorage.getItem(KV_KEY), '');
      assert.equal(h.$('alert_record').textContent, '🧹 완료 세션 기록을 모두 지웠어요. KV 기록도 비웠어요.');
      assert.equal(h.toast(), '🧹 기록을 초기화했어요.');
      assert.equal(h.$('alert_record').textContent, '🧹 완료 세션 기록을 모두 지웠어요. KV 기록도 비웠어요.');

      // every visible text component has non-empty content, and both progress labels exist
      const empty = compEntries
        .map((c) => c.compId)
        .filter((id) => id !== 'prog_remain' && id !== 'prog_record')
        .filter((id) => {
          const el = h.$(id);
          if (el.tagName === 'SELECT' || el.tagName === 'INPUT') return false;
          return !String(el.textContent ?? '').trim();
        });
      assert.deepEqual(empty, []);
      assert.ok(h.progLabel('prog_remain').trim().length > 0 && h.progLabel('prog_record').trim().length > 0);
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R99-04f: jsdom KV persistence — a brand-new document boot restores seeded history, keeps KV untouched, and appends the next session', async () => {
    const seeded = 'F25|S5|L15|F15';
    const dom = bootExportedHtml(S.webHtml, { [KV_KEY]: seeded });
    await waitLoaded(dom);
    const w = dom.window;
    const h = pomodoroHarness(w);
    try {
      assert.deepEqual([h.stat('stat_focus_cnt'), h.stat('stat_focus_min'), h.stat('stat_break_cnt')], ['2회', '40분', '2회']);
      assert.deepEqual(h.recs(), ['🎯 집중 15분', '🌿 긴 휴식 15분', '☕ 짧은 휴식 5분', '🎯 집중 25분', '—']);
      assert.equal(h.$('badge_record').textContent, '집중 2회 · 목표 4회');
      assert.equal(h.shown('txt_rec_empty'), 'none');
      assert.equal(h.progWidth('prog_record'), '50%');
      assert.equal(h.progLabel('prog_record'), '50%');
      assert.equal(w.localStorage.getItem(KV_KEY), seeded, 'KV value must be untouched on start');
      assert.equal(h.stat('stat_time'), '25:00', 'timer state is never persisted');
      assert.equal(h.$('badge_state').textContent, '⏸ 준비됨');
      assert.equal(w.__fake.intervals.size, 0);

      await h.click('btn_start');
      await w.__fake.tick(1500);
      assert.equal(w.localStorage.getItem(KV_KEY), 'F25|S5|L15|F15|F25');
      assert.equal(h.stat('stat_focus_cnt'), '3회');
      assert.equal(h.stat('stat_focus_min'), '65분');
      assert.equal(h.recs()[0], '🎯 집중 25분');
      assert.equal(h.progLabel('prog_record'), '75%');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R99-04g: validate-bdm-for-store accepts the real class-pomodoro-timer.web.BDM (eligible, submittable-review, 0 fail checks) — API and CLI', async () => {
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
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
    );
    assert.equal(cli.status, 0, `${cli.stdout}\n${cli.stderr}`);
    const parsed = JSON.parse(cli.stdout);
    assert.equal(parsed.files.length, 1);
    assert.equal(parsed.files[0].eligible, true);
    assert.equal(parsed.files[0].verdict, 'submittable-review');
    assert.equal(parsed.files[0].appId, 'class-pomodoro-timer');
    assert.deepEqual(parsed.readErrors ?? [], []);
    assert.deepEqual(parsed.files[0].failures ?? [], []);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) .flutter.BDM export + Dart codegen
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 99 — CDK-R99-05: .flutter.BDM export (959-block app) + Dart codegen', () => {
  it('CDK-R99-05a: the app uses no web-only block, and the codock toolbox exposes the new timer-handle blocks in web and flutter modes', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    const used = studio.extractWorkspaceBlockTypes(LF(spec.blocksXml));
    assert.deepEqual(used.filter((t) => webOnly.includes(t)), []);

    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((it) => it.type).filter(Boolean) : []));
    for (const mode of ['web', 'flutter']) {
      const bodockTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode));
      for (const t of ['codock_interval', 'codock_set_interval', 'codock_clear_interval', 'codock_set_value', 'codock_set_progress', 'codock_bodock_kv_set', 'codock_bodock_kv_get']) {
        assert.ok(bodockTypes.includes(t), `bodock ${mode} toolbox is missing ${t}`);
      }
      assert.ok(!bodockTypes.includes('codock_net_fetch'));
      assert.ok(!bodockTypes.includes('codock_node_write_file'));
    }
    assert.ok(!webOnly.includes('codock_set_interval'));
    assert.ok(!webOnly.includes('codock_clear_interval'));
  });

  it('CDK-R99-05b: compileTsToFlutterDart turns the TS (24 functions, 2 async) into clean Flutter handlers with F8 compId-only names and mapped timers', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    S.flutterLogic = logic;

    assert.equal((logic.userFunctionsDart.match(/(?:^|\n)  (?:dynamic|Future<dynamic>) \w+\(/g) || []).length, 24);
    // async procedures (KV await) vs sync procedures
    assert.match(logic.userFunctionsDart, /Future<dynamic> advancePhase\(dynamic recFlag\) async \{/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> clearRecords\(\) async \{/);
    assert.match(logic.userFunctionsDart, /dynamic parseHistory\(dynamic rawBuf\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic beginTick\(\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic startTimer\(\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic onTick\(\) \{/);
    // timer dispatch: _clearInterval before _startInterval in beginTick, one _startInterval in the app
    assert.ok(logic.userFunctionsDart.includes('  dynamic beginTick() {\n    _clearInterval(timerId);\n    timerId = null;\n    running = true;\n    timerId = _startInterval(1000, (_) async {\n      onTick();\n    });\n    renderTimer();\n  }'));
    assert.equal((logic.userFunctionsDart.match(/_startInterval\(/g) || []).length, 1, 'only beginTick starts the interval');
    assert.equal((logic.userFunctionsDart.match(/_clearInterval\(timerId\);/g) || []).length, 4, 'beginTick + pauseTimer + resetTimer + advancePhase');
    // advancePhase: stop first → record (KV awaits) → transition → render
    const ap = logic.userFunctionsDart.slice(logic.userFunctionsDart.indexOf('Future<dynamic> advancePhase('), logic.userFunctionsDart.indexOf('dynamic onTick('));
    assert.ok(ap.indexOf('_clearInterval(timerId);') < ap.indexOf('_bodockKvSet'), 'clearInterval must run before the KV await');
    assert.ok(ap.includes("(await _bodockKvSet('pomodoro_history', _toText(buf)));"));
    assert.ok(ap.includes("savedRaw = ((await _bodockKvGet('pomodoro_history')) ?? '');"));
    assert.ok(ap.includes("if ((cycleCount >= 4)) {"));
    // Dart callbacks + helpers
    assert.ok(logic.userFunctionsDart.includes("return <dynamic>[face, ' ', _toText(tokenMinutes(tokArg)), '분'].join('');"));
    assert.ok(logic.userFunctionsDart.includes('_safeMathRound((totalSec / 60), \'floor\')'));
    assert.ok(logic.helperMethodsDart.includes('Timer _startInterval(dynamic ms, void Function(Timer) cb) {'));
    assert.ok(logic.helperMethodsDart.includes('void _clearInterval(dynamic t) {'));
    assert.equal(logic.helperMethodsDart.includes('import '), false);

    const clickIds = ['btn_go_timer', 'btn_go_settings', 'btn_go_record', 'btn_start', 'btn_pause', 'btn_resume', 'btn_reset', 'btn_skip', 'btn_settings_default', 'btn_clear_records'];
    for (const id of clickIds) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onClick_${id}() async {`), `handler for ${id} must be _onClick_${id}() async`);
      assert.ok(new RegExp(`case '${id}':\\n        _onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(logic.handlersDart, new RegExp(`_onClick_${id}_\\d+`), `F8: ${id} handler must not carry an ordinal suffix`);
    }
    const changeIds = ['select_focus', 'select_short', 'select_long'];
    for (const id of changeIds) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onChange_${id}(String _value) async {`), `change handler ${id}`);
      assert.ok(logic.handlersDart.includes(`case '${id}':\n        _onChange_${id}(value);`), `change case ${id}`);
    }
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, 10);
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onChange_[A-Za-z0-9_]+\(String _value\)/g) || []).length, 3);
    assert.ok(logic.handlersDart.includes('startTimer();'));
    assert.ok(logic.handlersDart.includes('pauseTimer();'));
    assert.ok(logic.handlersDart.includes('resumeTimer();'));
    assert.ok(logic.handlersDart.includes('resetTimer();'));
    assert.ok(logic.handlersDart.includes('advancePhase(0);'));
    assert.ok(logic.handlersDart.includes('clearRecords();'));
    assert.ok(logic.handlersDart.includes('applySettings();'));
    assert.ok(logic.handlersDart.includes('applySettingsQuiet();'));
    assert.ok(logic.handlersDart.includes("showScreen('timer');"));
    assert.ok(logic.handlersDart.includes("(await _bodockKvGet('pomodoro_history')) ?? ''"), 'onStart reads KV');
    assert.match(logic.handlersDart, /Future<void> _onStart\(\) async \{/);

    // timer helpers: mounted guards from R91 stay intact
    const startHelper = logic.helperMethodsDart.slice(logic.helperMethodsDart.indexOf('  Timer _startInterval('));
    assert.ok(startHelper.includes('      if (!mounted) {\n        timer.cancel();\n        return;\n      }\n      cb(timer);'));
    assert.ok(startHelper.includes('    if (!mounted) {\n      t.cancel();\n      return t;\n    }\n    _timers.add(t);'));
    assert.ok(logic.helperMethodsDart.includes('  void _clearInterval(dynamic t) {\n    if (t is Timer) {\n      t.cancel();\n      _timers.remove(t);\n    }\n  }'));
    assert.ok(logic.lifecycleDart.includes('if (mounted) _onStart();'));
    assert.ok(!logic.lifecycleDart.includes('_startInterval('), 'interval is created on ▶ 시작, not in initState');
    assert.ok(logic.lifecycleDart.includes('for (final t in _timers) {\n      t.cancel();\n    }\n    _timers.clear();'));

    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R99-05c: buildFlutterDartSource / Standalone pass structural + escaping checks, seed all 3 selects, and wire both CodockProgress headers', () => {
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
    assert.match(pubspec, /^name: class_pomodoro_timer$/m);
    assert.equal(pubspec.includes('http: any'), false, 'standalone pubspec must not pull an unused http dependency');

    // Escaping of special characters in Dart literals.
    assert.ok(dartBdm.includes('상품 \\$1 쿠폰'), '$ in a label must be escaped for Dart interpolation');
    assert.equal(dartBdm.includes('상품 $1'), false, 'raw $1 would interpolate in Dart');
    assert.ok(dartBdm.includes('규칙 <4회 집중>'), 'angle brackets are plain text in Dart');
    assert.ok(dartBdm.includes('🎉 · 규칙 <4회 집중>'), 'emoji + $ in a widget label must stay intact in the Dart tree');
    assert.ok(dartBdm.includes("title: '수업 집중 포모도로 & 쉬는시간 타이머'"));
    assert.ok(dartBdm.includes("'▶ 시작'"));
    assert.ok(dartBdm.includes("'⏸ 일시정지'"));
    assert.ok(dartBdm.includes("'⏵ 재개'"));
    assert.ok(dartBdm.includes("'🔄 리셋'"));
    assert.ok(dartBdm.includes("'⏭ 다음 단계'"));

    // CDK-R93-01 seed: first option of each of the 3 CodockSelect (sorted keys, single quotes)
    const seedLine = dartBdm.split('\n').find((l) => l.includes('_inputValues = ')) || '';
    assert.equal(seedLine, "  final Map<String, String> _inputValues = <String, String>{'select_focus': '25', 'select_long': '15', 'select_short': '5'};");

    // CDK-R98-01: both CodockProgress widgets render the header Row (label + rounded percent readout)
    assert.ok(
      dartBdm.includes("Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('남은 시간 비율', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(_progressValues['prog_remain'] == null ? '100%' : '${(_progressValues['prog_remain']! * 100).round()}%', style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))])"),
      'CDK-R98-01: prog_remain percent header row missing'
    );
    assert.ok(
      dartBdm.includes("Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('집중 목표 4회 달성률', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(_progressValues['prog_record'] == null ? '0%' : '${(_progressValues['prog_record']! * 100).round()}%', style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))])"),
      'CDK-R98-01: prog_record percent header row missing'
    );
    assert.ok(dartBdm.includes("widthFactor: (_progressValues['prog_remain'] ?? 1.0000).clamp(0.0, 1.0).toDouble()"));
    assert.ok(dartBdm.includes("widthFactor: (_progressValues['prog_record'] ?? 0.0000).clamp(0.0, 1.0).toDouble()"));

    // timer support: dart:async import + Timer helpers + mounted-guarded helpers
    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      assert.match(src, /import 'dart:async';/, `${label}: dart:async required for Timer`);
      assert.match(src, /import 'dart:convert';/);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.match(src, /class _CodockGeneratedAppState extends State<_CodockGeneratedApp> \{/);
      assert.match(src, /Widget buildRoot\(\) => const _CodockGeneratedApp\(\);/);
      assert.match(src, /void _handleAction\(String componentId\) \{/);
      assert.match(src, /void _handleChange\(String componentId, String value\) \{/);
      assert.match(src, /Future<void> _onClick_btn_start\(\) async \{/);
      assert.match(src, /Future<void> _onClick_btn_clear_records\(\) async \{/);
      assert.match(src, /Future<void> _onChange_select_focus\(String _value\) async \{/);
      assert.match(src, /Future<dynamic> advancePhase\(dynamic recFlag\) async \{/);
      assert.match(src, /Future<dynamic> clearRecords\(\) async \{/);
      assert.match(src, /Timer _startInterval\(dynamic ms, void Function\(Timer\) cb\) \{/);
      assert.match(src, /void _clearInterval\(dynamic t\) \{/);
      assert.match(src, /void dispose\(\) \{\n    for \(final t in _timers\) \{\n      t\.cancel\(\);\n    \}\n    _timers\.clear\(\);/);
      assert.equal(src.includes('.slice('), false, `${label}: Dart has no Array.slice()`);
      assert.equal(src.includes('.splice('), false, `${label}: Dart has no Array.splice()`);
      assert.equal(src.includes('Flexible('), false, `${label}: Flexible is not bridged in flutter_eval 1.0.1`);
      assert.equal(src.includes('_codockUnsupported('), false, `${label}: this app must not reach the unsupported stub`);
      assert.equal(/\bclearInterval\(/.test(src), false, `${label}: raw clearInterval must be mapped to _clearInterval`);
      assert.equal(/\bsetInterval\(/.test(src), false, `${label}: raw setInterval must be mapped to _startInterval`);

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
  });

  it('CDK-R99-05d: exportFlutterBdm (mock EVC compiler) produces a valid class-pomodoro-timer.flutter.BDM whose module.evc passes the store validator (XVC magic)', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\nprintf XVC\\000EVC-MOCK-ROUND99 > "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf \'XVC\\000EVC-MOCK-ROUND99\' > "$2"\n', 'utf8');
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
      assert.equal(path.basename(outPath), 'class-pomodoro-timer.flutter.BDM');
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
      assert.equal(manifest.id, 'class-pomodoro-timer');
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

  it('CDK-R99-05e: the R85 guard blocks web-only API sneaked into the TS, and the untouched app never reaches the unsupported stub', async () => {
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
// 4) Studio mode switch stays non-destructive for the pomodoro app
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 99 — CDK-R99-06: web → flutter → web studio switch is non-destructive for the 959-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const roundTripXml = () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    try {
      return Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
    } finally {
      ws.dispose();
    }
  };

  it('CDK-R99-06a: switching keeps block ids (959), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: roundTripXml(),
      tsCode: `${S.tsCode}\n// 사용자 편집: 포모도로 휴식 문구(전환 후에도 보존)\n`,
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
    assert.ok(project.tsCode.includes('사용자 편집: 포모도로 휴식 문구'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) CRLF safety & invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 99 — CDK-R99-07: CRLF safety & invariants', () => {
  it('CDK-R99-07a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\r in generated output', async () => {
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
      assert.equal(wsCrlf.getAllBlocks(false).length, 959);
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
    // CDK-R99-01/02 fixes stay intact on the CRLF path
    assert.ok(dartCrlf.includes('void _clearInterval(dynamic t) {'));
    assert.ok(dartCrlf.includes('Future<dynamic> advancePhase(dynamic recFlag) async {'));
    assert.ok(dartCrlf.includes('_clearInterval(timerId);'));
    assert.equal(sha256Text(readTextLf(SPEC_REL)), 'b47d35984b41e2d54accb041e9610b1c63c86525a5c8689e6c7081a068ee077e');
  });

  it('CDK-R99-07b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R99-touched files', () => {
    const files = [TEST_REL, path.join('src', 'logic', 'codockBlocks.ts'), path.join('sdk', 'flutter-logic-codegen.ts')];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
      if (rel === TEST_REL) continue;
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
// 6) CDK-R99-01 regression guards — timer-handle blocks + Flutter clearInterval mapping
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 99 — CDK-R99-01: codock_set_interval / codock_clear_interval blocks + Flutter clearInterval mapping', () => {
  const TIMER_XML = (ms) => `<xml xmlns="https://developers.google.com/blockly/xml"><variables><variable id="var_timer_id">timerId</variable></variables><block type="codock_on_click"><field name="COMP_ID">btn_start</field><statement name="DO"><block type="codock_set_interval"><field name="VAR" id="var_timer_id">timerId</field><field name="MS">${ms}</field><statement name="DO"><block type="codock_set_text"><field name="COMP_ID">txt_status</field><value name="VALUE"><block type="text"><field name="TEXT">tick</field></block></value></block></statement></block></statement></block><block type="codock_on_click"><field name="COMP_ID">btn_stop</field><statement name="DO"><block type="codock_clear_interval"><field name="VAR" id="var_timer_id">timerId</field></block></statement></block></xml>`;

  it('CDK-R99-01a: the new block definitions are statement-shaped, registered with generators, and emit assignment + clearInterval + null reset', () => {
    const setDef = Blockly.Blocks['codock_set_interval'];
    const clearDef = Blockly.Blocks['codock_clear_interval'];
    assert.ok(setDef && typeof setDef.init === 'function');
    assert.ok(clearDef && typeof clearDef.init === 'function');
    assert.equal(typeof javascriptGenerator.forBlock['codock_set_interval'], 'function');
    assert.equal(typeof javascriptGenerator.forBlock['codock_clear_interval'], 'function');

    // real workspace: the timer blocks nest inside onClick (statement blocks) and the variable is declared
    const ws = newWorkspaceFromXml(TIMER_XML('1000'));
    let code;
    try {
      const blocks = ws.getAllBlocks(false);
      assert.ok(blocks.some((b) => b.type === 'codock_set_interval'));
      assert.ok(blocks.some((b) => b.type === 'codock_clear_interval'));
      const setBlock = blocks.find((b) => b.type === 'codock_set_interval');
      assert.ok(setBlock.previousConnection && setBlock.nextConnection, 'codock_set_interval must be a statement block');
      code = javascriptGenerator.workspaceToCode(ws);
    } finally {
      ws.dispose();
    }
    assert.match(code, /^var [^\n]*\btimerId\b/m, 'the timer variable must be declared by Blockly (var timerId;)');
    assert.ok(code.includes('timerId = setInterval(async (): Promise<void> => {\n    codock.ui.setText("txt_status", String(\'tick\'));\n  }, 1000);'));
    assert.ok(code.includes('clearInterval(timerId);\n  timerId = null;'));
    assert.equal(code.includes('Function'), false);

    // MS clamp: below 100 → 100, NaN → 1000
    const small = tsFromXml(TIMER_XML('50'));
    assert.ok(small.includes('}, 100);'), 'MS < 100 must clamp to 100');
    const fakeGen = { getVariableName: () => 'timerId', statementToCode: () => '' };
    const nanFake = { getFieldValue: (name) => (name === 'MS' ? 'abc' : 'var_timer_id') };
    assert.equal(javascriptGenerator.forBlock['codock_set_interval'](nanFake, fakeGen), 'timerId = setInterval(async (): Promise<void> => {\n}, 1000);\n');
    const clampFake = { getFieldValue: (name) => (name === 'MS' ? '20' : 'var_timer_id') };
    assert.equal(javascriptGenerator.forBlock['codock_set_interval'](clampFake, fakeGen), 'timerId = setInterval(async (): Promise<void> => {\n}, 100);\n');
    const clearFake = { getFieldValue: () => 'var_timer_id' };
    assert.equal(javascriptGenerator.forBlock['codock_clear_interval'](clearFake, fakeGen), 'clearInterval(timerId);\ntimerId = null;\n');

    // Flutter compatibility is not broken by the new blocks
    assert.equal(bdm.getFlutterExportCompatibility(code).compatible, true);
  });

  it('CDK-R99-01b: compileTsToFlutterDart maps clearInterval(x) → _clearInterval(x) (nil-safe Timer cancel + _timers removal) and keeps setInterval → _startInterval', () => {
    const logic = flutterLogic.compileTsToFlutterDart(
      "let timerId = null;\n" +
      "codock.ui.onClick('btn_start', async (): Promise<void> => {\n" +
      "  clearInterval(timerId);\n" +
      "  timerId = null;\n" +
      "  timerId = setInterval(async (): Promise<void> => {\n" +
      "    codock.ui.setText('txt_t', 'x');\n" +
      "  }, 1000);\n" +
      "});\n" +
      "codock.ui.onClick('btn_stop', async (): Promise<void> => {\n" +
      "  clearInterval(timerId);\n" +
      "  timerId = null;\n" +
      "});\n"
    );
    const h = logic.handlersDart;
    assert.ok(h.includes("    _clearInterval(timerId);\n    timerId = null;\n    timerId = _startInterval(1000, (_) async {\n      _setText('txt_t', 'x');\n    });"));
    assert.ok(h.includes('_onClick_btn_stop() async {\n    _clearInterval(timerId);\n    timerId = null;\n  }'));
    assert.equal(/\bclearInterval\(/.test(h), false, 'raw clearInterval must never reach Dart (only _clearInterval)');
    assert.equal(/\bsetInterval\(/.test(h), false, 'raw setInterval must never reach Dart (only _startInterval)');

    const helpers = logic.helperMethodsDart;
    assert.ok(helpers.includes('  void _clearInterval(dynamic t) {\n    if (t is Timer) {\n      t.cancel();\n      _timers.remove(t);\n    }\n  }'));
    assert.ok(helpers.includes('  Timer _startInterval(dynamic ms, void Function(Timer) cb) {'));
    assert.ok(logic.stateFieldsDart.includes('final List<Timer> _timers = [];'));
    // dispose cancels every timer and clears the list (R91 contract preserved)
    assert.ok(logic.lifecycleDart.includes('    for (final t in _timers) {\n      t.cancel();\n    }\n    _timers.clear();'));

    // clearInterval without arguments is a nil-safe no-op call
    const bare = flutterLogic.compileTsToFlutterDart("codock.ui.onClick('btn_x', () => { clearInterval(); });");
    assert.ok(bare.handlersDart.includes('_clearInterval(null);'));
    // apps without any timer usage keep the helpers out (no unused-method analyzer noise)
    const plain = flutterLogic.compileTsToFlutterDart("codock.toast('x', 'info');");
    assert.equal(plain.helperMethodsDart.includes('_clearInterval'), false);
    assert.equal(plain.helperMethodsDart.includes('_startInterval'), false);

    const dart = irCore.buildFlutterDartSource({
      id: 'r99-timer-probe', name: 'CDK-R99-01 타이머', projectKind: 'bodock-flutter',
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page_root' }, nodes: [] } }),
      tsCode: `// probe\n${logic.hasLogic ? "codock.ui.onClick('btn_start', () => { clearInterval(timerId); });\n" : ''}`,
    });
    assert.ok(dart.includes('void _clearInterval(dynamic t) {'));
    assert.equal(/\bclearInterval\(/.test(dart), false);
  });

  it('CDK-R99-01c: the pomodoro app wires timer handles end-to-end — one startInterval, four clearIntervals, no raw JS timer call in Dart', () => {
    for (const src of [S.dartBdm, S.dartStandalone]) {
      assert.equal((src.match(/_startInterval\(1000, \(_\) async \{/g) || []).length, 1, 'a single _startInterval call site (beginTick)');
      assert.equal((src.match(/_clearInterval\(timerId\);/g) || []).length, 4, 'beginTick + pauseTimer + resetTimer + advancePhase');
      assert.equal(/\bclearInterval\(/.test(src), false);
      assert.equal(/\bsetInterval\(/.test(src), false);
      assert.ok(src.includes('  void _clearInterval(dynamic t) {\n    if (t is Timer) {\n      t.cancel();\n      _timers.remove(t);\n    }\n  }'));
    }
    // stop-before-KV ordering in advancePhase (no tick can land while the async KV write is pending)
    const ap = S.dartBdm.slice(S.dartBdm.indexOf('Future<dynamic> advancePhase('), S.dartBdm.indexOf('dynamic onTick('));
    assert.ok(ap.indexOf('_clearInterval(timerId);') < ap.indexOf("await _bodockKvSet('pomodoro_history'"));
    assert.ok(ap.includes('running = false;'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 7) CDK-R99-02 regression guards — async void procedures with await (Web export SyntaxError)
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 99 — CDK-R99-02: void procedures containing await emit async function (Web export parses)', () => {
  const PROC_XML = (name, body) => `<xml xmlns="https://developers.google.com/blockly/xml"><block type="procedures_defnoreturn"><field name="NAME">${name}</field><statement name="STACK">${body}</statement></block></xml>`;
  const kvSetXml = '<block type="codock_bodock_kv_set"><field name="KEY">k</field><value name="VAL"><block type="text"><field name="TEXT">v</field></block></value></block>';
  const setTextXml = '<block type="codock_set_text"><field name="COMP_ID">txt_a</field><value name="VALUE"><block type="text"><field name="TEXT">hi</field></block></value></block>';

  it('CDK-R99-02a: a void procedure with await is promoted to `async function`; sync procedures and value-returning procedures stay byte-identical', () => {
    const asyncTs = tsFromXml(PROC_XML('saveIt', kvSetXml));
    assert.ok(asyncTs.includes('async function saveIt() {\n  await codock.kv.set("k", String(\'v\'));\n}\n'), 'await inside a void procedure must produce async function');
    assert.equal(/\nfunction saveIt\(/.test(asyncTs), false, 'the non-async form must be gone');

    const syncTs = tsFromXml(PROC_XML('showIt', setTextXml));
    assert.ok(syncTs.includes('function showIt() {\n  codock.ui.setText("txt_a", String(\'hi\'));\n}\n'), 'sync procedures must stay plain function');
    assert.equal(syncTs.includes('async function showIt'), false);

    // CDK-R100-01 (Track 83): value-returning procedures now get the same promotion — R99 left
    // them stock (a known limitation: `await` in RETURN broke the Web export). Value-returning
    // procedures WITHOUT await stay stock functions. Regression lives in
    // tests/codock-round100-checklist-and-async-return.test.mjs.
    const retXml = '<xml xmlns="https://developers.google.com/blockly/xml"><variables><variable id="v1">x</variable></variables><block type="procedures_defreturn"><field name="NAME">readIt</field><statement name="STACK"></statement><value name="RETURN"><block type="codock_bodock_kv_get"><field name="KEY">k</field></block></value></block></xml>';
    const retTs = tsFromXml(retXml);
    assert.ok(retTs.includes('async function readIt() {'), 'CDK-R100-01: await in RETURN is promoted to async function');
    assert.ok(retTs.includes("return ((await codock.kv.get(\"k\")) ?? '');"));
    assert.doesNotThrow(() => new vm.Script(irTranspiler.transpileCodockTs(retTs), { filename: 'async-ret-probe.js' }));
    const retSyncXml = '<xml xmlns="https://developers.google.com/blockly/xml"><block type="procedures_defreturn"><field name="NAME">readPlain</field><statement name="STACK"></statement><value name="RETURN"><block type="text"><field name="TEXT">ok</field></block></value></block></xml>';
    const retSyncTs = tsFromXml(retSyncXml);
    assert.ok(retSyncTs.includes('function readPlain() {'));
    assert.equal(retSyncTs.includes('async function readPlain'), false);

    // generated JS must parse (the pre-fix output threw SyntaxError at script load)
    const js = irTranspiler.transpileCodockTs(asyncTs);
    assert.doesNotThrow(() => new vm.Script(js, { filename: 'async-proc-probe.js' }));
    const broken = tsFromXml(PROC_XML('saveIt', kvSetXml)).replace('async function saveIt', 'function saveIt');
    assert.throws(() => new vm.Script(irTranspiler.transpileCodockTs(broken), { filename: 'broken-probe.js' }), /await|SyntaxError/i, 'sanity: the pre-fix non-async form is invalid JS');
  });

  it('CDK-R99-02b: the pomodoro TS has await only inside async functions, every async void procedure is used by the app, and the transpiled Web JS loads cleanly', () => {
    const raw = S.rawCode;
    const procSection = raw.slice(0, raw.indexOf('(async (): Promise<void> => {\n  codock.ui.setValue'));
    // split top-level functions and assert each one containing await is declared async
    const fnRe = /^(async )?function (\w+)\(/gm;
    const starts = [];
    let m;
    while ((m = fnRe.exec(procSection)) !== null) starts.push({ isAsync: Boolean(m[1]), name: m[2], at: m.index });
    assert.equal(starts.length, 24);
    for (let i = 0; i < starts.length; i += 1) {
      const body = procSection.slice(starts[i].at, i + 1 < starts.length ? starts[i + 1].at : procSection.length);
      const hasAwait = /\bawait\b/.test(body);
      assert.equal(hasAwait, starts[i].isAsync, `${starts[i].name}: await⇔async mismatch (await=${hasAwait}, async=${starts[i].isAsync})`);
    }
    assert.deepEqual(starts.filter((s) => s.isAsync).map((s) => s.name).sort(), ['advancePhase', 'clearRecords']);
    // async procedures are invoked fire-and-forget from async contexts (the last step of onTick / click handlers)
    assert.ok(raw.includes('advancePhase(1);'));
    assert.ok(raw.includes('advancePhase(0);'));
    assert.ok(raw.includes('clearRecords();'));
    // the Web transpile (app-only + full script) parses
    const js = irTranspiler.transpileCodockTs(S.tsCode);
    assert.doesNotThrow(() => new vm.Script(js, { filename: 'app7_app_only.js' }));
    assert.equal(js.includes('async function advancePhase('), true);
    assert.equal(js.includes('async function clearRecords('), true);
  });
});
