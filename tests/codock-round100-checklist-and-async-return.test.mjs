// Round 100 — Track 83 「학급 알림장 & 준비물 체크리스트」 real-app E2E (eighth real app after 86/88b/90/93/94/98/99)
// + CDK-R100-01 procedures_defreturn async promotion & procedures_callreturn await consistency.
//
// Pattern coverage the earlier apps did not exercise:
//   ① multi-checkbox checklist: six CodockSwitch checkbox rows (Web <input type=checkbox>, Flutter
//      SwitchListTile) → onChange → state string '101000' → CodockProgress 완료율 (17/33/50/67/83/100%)
//   ② async VALUE-RETURNING procedures: readSavedState / readSavedLog / readExtraNotice await KV inside
//      procedures_defreturn; every procedures_callreturn to them is awaited (`savedRaw = (await readSavedState())`)
//   ③ auto-save interval: codock_set_interval(timerId, 2000, autoTick()) saves ONLY when the state differs
//      from lastSaved → KV checklist_state / checklist_log + sync badge + start/stop with codock_clear_interval
//   ④ KV persistence across reload (3 keys: checklist_state, checklist_log, notice_extra), never overwritten on boot
//   ⑤ notice board: 3 static notices + add/trim/empty-guard/clear extra notice (CodockInput)
//   ⑥ stats screen: checked/rate/save count/last save + 5 newest save slots + clear stats (checklist kept)
//
// Bugs fixed in this round:
//   CDK-R100-01 (P1 parity gap left by R99): a value-returning procedure (procedures_defreturn) whose body
//     or RETURN expression contained `await` was emitted as a plain `function` → the exported .web.BDM threw
//     SyntaxError ("await is only valid in async functions"), and a call site (procedures_callreturn) to an
//     async procedure read a Promise instead of the returned value. Fix: procedures_defreturn is promoted to
//     `async function` by the same rule as R99's void procedures, procedures_callreturn emits `(await name(args))`
//     when the target procedure is async (resolved from the emitted definition or, call-before-definition,
//     from a preview of the body — transitive + recursion-safe), and procedures_callnoreturn keeps the stock
//     fire-and-forget form byte-for-byte so existing apps' TS stays identical.
//   CDK-R100-02 (documented parity guard): applyStateToUi writes 'true'/'false' (never '1'/'0') into the
//     checkboxes because Web `codock.ui.setValue` accepts '1'/'0'/'on' while Flutter's `_setValue` only maps
//     'true'/'false' into `_switchValues` — 'true'/'false' is the only value both runtimes agree on.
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

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round100-class-notice-checklist.spec.json');
const TEST_REL = path.join('tests', 'codock-round100-checklist-and-async-return.test.mjs');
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

/** Same loader as tests/codock-round99-pomodoro-timer-e2e.test.mjs — pure runtime deps (blockly only). */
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

// ── Fixture (Track 83 sample app #8: 「학급 알림장 & 준비물 체크리스트」) ───────────────────────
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
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round100-e2e-'));
});
after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ── jsdom runtime helpers + FAKE TIMERS ───────────────────────────────────────────────────────
const KV_PREFIX = 'codock_kv_class-notice-checklist_';
const KV_STATE = `${KV_PREFIX}checklist_state`;
const KV_LOG = `${KV_PREFIX}checklist_log`;
const KV_NOTICE = `${KV_PREFIX}notice_extra`;
const CHECK_IDS = ['chk_korean', 'chk_math', 'chk_workbook', 'chk_notebook', 'chk_pencil', 'chk_water'];
const LOG_SLOTS = 5;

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

function checklistHarness(window) {
  const $ = (id) => {
    const el = window.document.getElementById(id);
    assert.ok(el, `#${id} must exist in the exported index.html`);
    return el;
  };
  return {
    $,
    click: async (id) => { $(id).click(); await flush(); await flush(); },
    toggle: async (id, checked) => {
      const el = $(id);
      el.checked = checked;
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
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
    slots: () => Array.from({ length: LOG_SLOTS }, (_, i) => $(`h_${i + 1}`).textContent),
    progWidth: (id) => $(id).style.width,
    progLabel: (id) => $(`${id}_label`).textContent,
    switches: () => CHECK_IDS.map((id) => $(id).checked),
    kv: (fullKey) => window.localStorage.getItem(fullKey),
  };
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app #8 spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 100 — CDK-R100-03: 769-block class-notice-checklist spec & real Blockly codegen', () => {
  it('CDK-R100-03a: the fixture is the 769-block / 38-type / 65-component / 3-screen 「학급 알림장 & 준비물 체크리스트」 app and both manifests validate', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'class-notice-checklist');
    assert.equal(spec.app.name, '학급 알림장 & 준비물 체크리스트');
    assert.equal(spec.app.version, '1.0.0');
    assert.equal(spec.app.category, 'education');
    assert.equal(spec.app.projectKind, 'bodock-web');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.deepEqual(spec.app.permissions, ['toast', 'kv']);
    assert.equal(spec.screens.length, 3);
    assert.deepEqual(spec.screens.map((s) => s.id), ['screen_notice', 'screen_check', 'screen_stats']);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_notice', 'card_check', 'card_stats']);
    assert.deepEqual(spec.screens.map((s) => s.visibleAtStart), [true, false, false]);
    assert.equal(spec.blockTypes.length, 38);
    assert.equal(compEntries.length, 65);
    assert.ok(spec.uiJson.includes('상품 $1 쿠폰 🎉'));
    assert.ok(spec.uiJson.includes('<6개 준비물>'));
    assert.ok(spec.uiJson.includes('학급 알림장 & 준비물 체크리스트'));

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 769, 'the app fixture must keep its 769 blocks');
    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    assert.equal(new Set(compEntries.map((c) => c.compId)).size, 65, 'compIds must be unique');

    const ws0 = newWorkspaceFromXml(blocksXml);
    const blocks = ws0.getAllBlocks(false);
    assert.equal(blocks.length, 769, 'every XML block must load into the Blockly workspace');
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
      'btn_go_notice', 'btn_go_check', 'btn_go_stats', 'btn_go_check_cta', 'btn_add_notice', 'btn_clear_notice',
      'btn_check_all', 'btn_check_clear', 'btn_save_now', 'btn_auto_on', 'btn_auto_off', 'btn_clear_stats',
      'chk_korean', 'chk_math', 'chk_workbook', 'chk_notebook', 'chk_pencil', 'chk_water',
      'badge_screen', 'badge_check', 'badge_sync', 'badge_stats',
      'stat_notice_cnt', 'stat_checked', 'stat_rate', 'stat_saves', 'stat_last',
      'prog_check', 'prog_stats', 'input_notice', 'txt_sync', 'txt_notice_extra', 'h_1', 'h_5', 'txt_log_empty',
      'alert_notice', 'alert_check', 'alert_stats', 'card_notice', 'card_check', 'card_stats',
    ]) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
    }
    for (const id of ['txt_title', 'txt_tip', 'txt_notice_1', 'txt_notice_2', 'txt_notice_3', 'txt_notice_head', 'txt_label_notice', 'badge_date', 'badge_app']) {
      assert.ok(compIdSet.has(id), `static component #${id} must exist in the UI`);
    }
    for (const c of compEntries) {
      assert.ok(
        [
          'PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'CodockText', 'CodockButton', 'CodockSwitch',
          'CodockBadge', 'CodockStat', 'CodockProgress', 'CodockAlert', 'CodockInput',
        ].includes(c.type),
        `unexpected component type ${c.type}`
      );
    }
    const byType = (t) => compEntries.filter((c) => c.type === t).map((c) => c.compId).sort();
    assert.deepEqual(byType('CodockSwitch'), ['chk_korean', 'chk_math', 'chk_notebook', 'chk_pencil', 'chk_water', 'chk_workbook']);
    assert.deepEqual(byType('CodockProgress'), ['prog_check', 'prog_stats']);
    assert.deepEqual(byType('CodockInput'), ['input_notice']);
    assert.deepEqual(byType('CardBox'), ['card_check', 'card_notice', 'card_stats']);
    assert.deepEqual(byType('ColumnBox'), ['col_checks', 'col_log']);
    assert.equal(byType('CodockButton').length, 12);
    assert.equal(byType('CodockStat').length, 5);
    assert.equal(byType('CodockAlert').length, 3);
    assert.equal(byType('CodockBadge').length, 6);
    assert.equal(byType('CodockText').length, 15);
    assert.equal(byType('RowBox').length, 10);

    // every screen's component list is a real, disjoint subset of the UI compIds (nav/header shared outside)
    const screenComps = spec.screens.flatMap((s) => s.components);
    for (const id of screenComps) assert.ok(compIdSet.has(id), `screen component ${id} missing from UI`);
    assert.equal(new Set(screenComps).size, screenComps.length, 'screen component lists must not overlap');
    assert.equal(screenComps.length, 13 + 16 + 14);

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

  it('CDK-R100-03b: real Blockly loads the 769-block XML, generates deterministic TS (async defreturn + awaited callreturn), and round-trips identically', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    let roundTripXml;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 769);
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
    assert.equal(rawCode.length, 13439, 'raw Blockly TS length changed — update the fixture pins deliberately');
    assert.equal(sha256Text(tsCode), 'b3194255fd85b2f4b90a2682c92a33d3045073c952f305c6c24f8e336c86e404', 'generated 769-block TS is no longer byte-identical to the Track 83 baseline');

    // 25 procedures: 7 async (3 async value-returning + 4 async void) and 18 sync
    assert.equal((rawCode.match(/^async function \w+\(/gm) || []).length, 7, 'exactly 7 procedures contain await');
    assert.equal((rawCode.match(/^function \w+\(/gm) || []).length, 18, '18 synchronous procedures');
    for (const fn of ['readSavedState', 'readSavedLog', 'readExtraNotice', 'saveNow', 'clearStats', 'addNotice', 'clearNotice']) {
      assert.ok(rawCode.includes(`async function ${fn}(`), `CDK-R100-01: procedure ${fn} emits await → must be async function`);
    }
    for (const fn of [
      'countFlags', 'rateOf', 'kindLabelOf', 'logLabelOf', 'showScreen', 'applyStateToUi', 'collectState', 'refreshStats',
      'onCheckChanged', 'renderNotice', 'parseLog', 'buildLogBuf', 'refreshLogUi', 'autoTick', 'beginAuto', 'startAuto',
      'stopAuto', 'setAllFlags',
    ]) {
      assert.ok(rawCode.includes(`function ${fn}(`), `procedure ${fn} missing or unexpectedly async`);
      assert.equal(rawCode.includes(`async function ${fn}(`), false, `sync procedure ${fn} must stay plain function`);
    }

    // CDK-R100-01: async value-returning procedures + awaited call sites (defreturn/ callreturn)
    assert.ok(rawCode.includes('async function readSavedState() {\n  savedRaw = ((await codock.kv.get("checklist_state")) ?? \'\');\n  if (savedRaw.length < 6) {\n    savedRaw = \'000000\';\n  }\n  return savedRaw;\n}'));
    assert.ok(rawCode.includes('async function readSavedLog() {\n  rawLog = ((await codock.kv.get("checklist_log")) ?? \'\');\n  return rawLog;\n}'));
    assert.ok(rawCode.includes('async function readExtraNotice() {\n  noticeRaw = ((await codock.kv.get("notice_extra")) ?? \'\');\n  return noticeRaw;\n}'));
    assert.ok(rawCode.includes('savedRaw = (await readSavedState());'), 'procedures_callreturn to an async procedure must await');
    assert.ok(rawCode.includes('parseLog((await readSavedLog()));'), 'an async callreturn nested inside a callnoreturn argument must await');
    assert.ok(rawCode.includes('noticeExtra = (await readExtraNotice());'));
    assert.equal((rawCode.match(/\(await (?:readSavedState|readSavedLog|readExtraNotice)\(\)\)/g) || []).length, 8, 'onStart ×3 + saveNow ×2 + clearStats ×1 + addNotice ×1 + clearNotice ×1');
    // every async return procedure is called with await — never as a bare call
    for (const fn of ['readSavedState', 'readSavedLog', 'readExtraNotice']) {
      const occurrences = (rawCode.match(new RegExp(`\\b${fn}\\(`, 'g')) || []).length;
      const awaited = (rawCode.match(new RegExp(`\\(await ${fn}\\(\\)\\)`, 'g')) || []).length;
      assert.equal(occurrences - 1, awaited, `${fn} called without await (occurrences=${occurrences}, awaited=${awaited})`);
    }

    // auto-save interval: single codock_set_interval (beginAuto) + two codock_clear_interval (beginAuto, stopAuto)
    assert.equal((rawCode.match(/timerId = setInterval\(async \(\): Promise<void> => \{/g) || []).length, 1, 'only beginAuto may create the interval');
    assert.ok(rawCode.includes('timerId = setInterval(async (): Promise<void> => {\n    autoTick();\n  }, 2000);'));
    assert.equal((rawCode.match(/clearInterval\(timerId\);/g) || []).length, 2, 'beginAuto + stopAuto clear the handle');
    assert.equal((rawCode.match(/timerId = null;/g) || []).length, 2);
    assert.ok(rawCode.includes('function beginAuto() {\n  clearInterval(timerId);\n  timerId = null;\n  autoOn = true;\n  timerId = setInterval('), 'beginAuto clears any leftover handle BEFORE creating the new interval');
    assert.ok(rawCode.includes('function autoTick() {\n  collectState();\n  if (stateRaw != lastSaved) {\n    saveNow(\'A\');\n  } else {\n    codock.ui.setText("txt_sync", String(\'💤 바뀐 내용이 없어 자동 저장을 건너뛰었어요.\'));'), 'autoTick saves only on change');

    // checkbox state <-> UI: '1'/'0' state string, 'true'/'false' setValue (CDK-R100-02 parity)
    assert.ok(rawCode.includes('if (rawArg.slice(0, 1) == \'1\') {\n    codock.ui.setValue("chk_korean", String(\'true\'));\n  } else {\n    codock.ui.setValue("chk_korean", String(\'false\'));\n  }'));
    assert.ok(rawCode.includes('if (codock.ui.getValue("chk_water") == \'true\') {\n    stateRaw = String(stateRaw) + \'1\';\n  } else {\n    stateRaw = String(stateRaw) + \'0\';\n  }'));
    assert.equal((rawCode.match(/codock\.ui\.setValue\("chk_[a-z]+", String\('(?:true|false)'\)\)/g) || []).length, 12, '6 checkboxes × true/false branch');
    assert.equal(/codock\.ui\.setValue\("chk_[a-z]+", String\('[01]'\)\)/.test(rawCode), false, 'CDK-R100-02: never write 0/1 into a checkbox');
    // KV keys + progress + log helpers
    assert.ok(rawCode.includes('await codock.kv.set("checklist_log", String(logBuf));'));
    assert.ok(rawCode.includes('await codock.kv.set("checklist_state", String(stateRaw));'));
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_check", Number(rateNow));'));
    assert.ok(rawCode.includes('codock.ui.setProgress("prog_stats", Number(rateNow));'));
    assert.ok(rawCode.includes("return Math.round((cntArg * 100) / 6);"));
    assert.ok(rawCode.includes("logTok = String(kindArg) + String(String(checkedCount));"));
    assert.ok(rawCode.includes('logList.push(logTok);'));
    assert.ok(rawCode.includes("if (noticeExtra.length == 0) {"), 'empty notice guard');
    assert.ok(rawCode.includes('noticeExtra = codock.ui.getValue("input_notice").trim();'));
    // string escaping inside blocks (dynamic texts with emoji survive into generated TS)
    assert.ok(rawCode.includes("codock.ui.setText(\"txt_notice_extra\", String('➕ 추가 알림: ' + String(noticeExtra)));"));
    assert.ok(rawCode.includes("codock.ui.setText(\"alert_notice\", String('🧹 추가한 알림을 지웠어요.'));"));
    assert.ok(rawCode.includes("codock.ui.setText(\"badge_check\", String(String(String(checkedCount)) + ' / 6 준비 완료'));"));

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

  it('CDK-R100-03c: TS handler composition — 12 onClick + 6 onChange + onStart, wiring of async returns, interval and save chain', () => {
    const code = S.rawCode;
    assert.equal((code.match(/codock\.ui\.onClick\("/g) || []).length, 12);
    assert.equal((code.match(/codock\.ui\.onChange\("/g) || []).length, 6);
    assert.ok(code.includes('(async (): Promise<void> => {\n  codock.ui.setValue("input_notice", String(\'\'));'), 'onStart IIFE missing');
    for (const id of ['btn_go_notice', 'btn_go_check', 'btn_go_stats', 'btn_go_check_cta', 'btn_add_notice', 'btn_clear_notice', 'btn_check_all', 'btn_check_clear', 'btn_save_now', 'btn_auto_on', 'btn_auto_off', 'btn_clear_stats']) {
      assert.ok(code.includes(`codock.ui.onClick("${id}",`), `click handler ${id} missing`);
    }
    for (const id of CHECK_IDS) {
      assert.ok(code.includes(`codock.ui.onChange("${id}",`), `change handler ${id} missing`);
    }
    assert.ok(code.includes("onCheckChanged('📕 국어책');"));
    assert.ok(code.includes("onCheckChanged('💧 물통');"));
    assert.ok(code.includes("setAllFlags('true');\n  saveNow('M');"));
    assert.ok(code.includes("setAllFlags('false');\n  saveNow('M');"));
    assert.ok(code.includes("saveNow('M');"));
    assert.ok(code.includes('startAuto();'));
    assert.ok(code.includes('stopAuto();'));
    assert.ok(code.includes('clearStats();'));

    // onStart step order: defaults → readSavedState(await) → applyStateToUi → lastSaved → collect → refreshStats
    // → parseLog(await readSavedLog) → refreshLogUi → readExtraNotice(await) → renderNotice → beginAuto → texts → showScreen
    const startPos = code.indexOf('codock.ui.setValue("input_notice", String(\'\'));');
    assert.ok(startPos > 0, 'onStart must clear input_notice');
    const order = [
      'autoOn = false;',
      "stateRaw = '000000';",
      "lastSaved = '000000';",
      'logList = [];',
      "noticeExtra = '';",
      'savedRaw = (await readSavedState());',
      'applyStateToUi(savedRaw);',
      'lastSaved = savedRaw;',
      'collectState();',
      'refreshStats();',
      'parseLog((await readSavedLog()));',
      'refreshLogUi();',
      'noticeExtra = (await readExtraNotice());',
      'renderNotice();',
      'beginAuto();',
      'codock.ui.setText("txt_sync", String(\'⏱ 2초마다 자동 저장 · 아직 자동 저장 전이에요.\'));',
      "showScreen('notice');",
    ];
    let cursor = startPos;
    for (const needle of order) {
      const at = code.indexOf(needle, cursor);
      assert.ok(at >= cursor, `onStart step out of order or missing: ${needle}`);
      cursor = at + needle.length;
    }
    // showScreen toggles all three cards
    for (const id of ['card_notice', 'card_check', 'card_stats']) {
      assert.ok(code.includes(`codock.ui.setVisible("${id}", false);`));
      assert.ok(code.includes(`codock.ui.setVisible("${id}", true);`));
    }
    // saveNow chain: collect → refreshStats → token → push → buildLogBuf → kv.set log → kv.set state → readSavedState → lastSaved → parseLog(readSavedLog) → applyStateToUi → refreshLogUi → txt_sync → branch
    const savePos = code.indexOf('async function saveNow(kindArg) {');
    const saveOrder = [
      'collectState();',
      'refreshStats();',
      "logTok = String(kindArg) + String(String(checkedCount));",
      'logList.push(logTok);',
      'buildLogBuf();',
      'await codock.kv.set("checklist_log", String(logBuf));',
      'await codock.kv.set("checklist_state", String(stateRaw));',
      'savedRaw = (await readSavedState());',
      'lastSaved = savedRaw;',
      'parseLog((await readSavedLog()));',
      'applyStateToUi(lastSaved);',
      'refreshLogUi();',
      'codock.ui.setText("txt_sync", String([\'🔄 마지막 저장: \',String(saveCount),\'회째 (\',kindLabelOf(kindArg),\')\'].join(\'\')));',
      "if (kindArg == 'M') {",
      "codock.toast(String('💾 준비물 상태를 저장했어요.'), \"success\");",
      "codock.ui.setText(\"alert_check\", String(['🔄 자동 저장 완료! ',String(saveCount),'회째 저장 · ',String(checkedCount),'/6'].join('')));",
    ];
    cursor = savePos;
    for (const needle of saveOrder) {
      const at = code.indexOf(needle, cursor);
      assert.ok(at >= cursor, `saveNow step out of order or missing: ${needle}`);
      cursor = at + needle.length;
    }
    // refreshLogUi: 5 slots newest-first + empty state + sync badge
    assert.ok(code.includes('codock.ui.setText("h_1", String(logLabelOf(logList[(((logList.length + 1) - 1) - 1)])));'));
    assert.ok(code.includes('codock.ui.setText("h_5", String(\'—\'));'));
    assert.ok(code.includes('codock.ui.setText("stat_last", String(\'아직 없음\'));'));
    assert.ok(code.includes('codock.ui.setVisible("txt_log_empty", true);'));
    assert.ok(code.includes('codock.ui.setVisible("txt_log_empty", false);'));
    assert.ok(code.includes('codock.ui.setText("badge_sync", String(\'🔄 자동 저장 켜짐\'));'));
    assert.ok(code.includes('codock.ui.setText("badge_sync", String(\'⏸ 자동 저장 꺼짐\'));'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 2) .web.BDM export + jsdom runtime + store validation
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 100 — CDK-R100-04: .web.BDM export (769-block app) + jsdom interactions + store validation', () => {
  it('CDK-R100-04a: transpile + exportWebBdm produce a valid class-notice-checklist.web.BDM (ZIP 4 files, permissions kv+toast, maintainer review) and the browser path agrees', async () => {
    const js = irTranspiler.transpileCodockTs(S.tsCode);
    assert.equal(js.includes('Promise<void>'), false, 'TS type annotations must be stripped');
    assert.doesNotThrow(() => new vm.Script(js, { filename: 'transpiled_app.js' }), 'CDK-R100-01: the transpiled Web app JS must parse (async value-returning procedures)');

    const outDir = path.join(tmpRoot, 'web');
    fs.mkdirSync(outDir, { recursive: true });
    const projectWeb = makeWebProject();
    const res = await webExporter.exportWebBdm(projectWeb, outDir, { rejectEmpty: true });
    assert.equal(res.ok, true, res.message);
    assert.equal(res.target, 'web-bdm');
    const outPath = res.outputPath;
    S.webBdmPath = outPath;
    assert.equal(path.basename(outPath), 'class-notice-checklist.web.BDM');
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 30000, `web BDM size ${res.bytes}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'class-notice-checklist');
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
      'card_notice', 'card_check', 'card_stats', 'btn_go_notice', 'btn_go_check', 'btn_go_stats', 'btn_go_check_cta',
      'badge_app', 'badge_screen', 'badge_date', 'stat_notice_cnt', 'txt_notice_head', 'txt_notice_1', 'txt_notice_2', 'txt_notice_3',
      'txt_notice_extra', 'txt_label_notice', 'input_notice', 'btn_add_notice', 'btn_clear_notice', 'alert_notice',
      'badge_check', 'badge_sync', 'prog_check', 'prog_check_label', 'txt_sync',
      'chk_korean', 'chk_math', 'chk_workbook', 'chk_notebook', 'chk_pencil', 'chk_water',
      'btn_check_all', 'btn_check_clear', 'btn_save_now', 'btn_auto_on', 'btn_auto_off', 'alert_check',
      'stat_checked', 'stat_rate', 'stat_saves', 'stat_last', 'prog_stats', 'prog_stats_label', 'badge_stats',
      'h_1', 'h_2', 'h_3', 'h_4', 'h_5', 'txt_log_empty', 'alert_stats', 'btn_clear_stats', 'txt_title', 'txt_tip',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
    }
    assert.ok(html.includes('학급 알림장 &amp; 준비물 체크리스트'));
    assert.ok(html.includes('상품 $1 쿠폰'));
    assert.ok(html.includes('&lt;6개 준비물&gt;'), 'angle brackets must be HTML-escaped in the static tip');
    assert.equal((html.match(/type="checkbox"/g) || []).length, 6, 'six CodockSwitch checkbox inputs');
    for (const id of CHECK_IDS) assert.ok(html.includes(`<input id="${id}" type="checkbox"`), `checkbox ${id} markup`);
    assert.ok(html.includes('<input id="input_notice" class="cd-input"'));
    assert.ok(appJs.includes('🎉 완료!') === false || appJs.includes('추가한 알림'), 'emoji toast survives in the transpiled app.js');
    assert.ok(appJs.includes('const codock = (() => {'), 'runtime shim missing from app.js');
    assert.ok(appJs.includes('codock_kv_class-notice-checklist_'), 'KV prefix must carry the app id');
    S.webHtml = html;
    S.webAppJs = appJs;

    const browserRes = await webBrowser.buildBrowserWebBdmPackage(projectWeb, { rejectEmpty: true });
    assert.equal(browserRes.ok, true, browserRes.ok ? '' : browserRes.message);
    assert.equal(LF(browserRes.manifestJson), LF(bdm.serializeBdmManifest(S.webManifest)));
    const browserKeys = Object.keys(browserRes.zip.files).filter((k) => !browserRes.zip.files[k].isDir).sort();
    assert.deepEqual(browserKeys, ['app.js', 'index.html', 'manifest.json', 'styles.css']);
    assert.ok(LF(await browserRes.zip.file('index.html').async('string')).includes('id="chk_korean"'));
  });

  it('CDK-R100-04b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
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

  it('CDK-R100-04c: jsdom part 1 — boot notice screen, skip tick, checkbox toggle updates rate, auto tick saves A1, manual save M2', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = checklistHarness(w);
    const fake = w.__fake;
    try {
      // ── boot ──
      assert.equal(h.$('txt_title').textContent, '학급 알림장 & 준비물 체크리스트');
      assert.equal(h.$('txt_tip').textContent, '💡 체크한 준비물은 2초마다 자동 저장돼요 · 상품 $1 쿠폰 🎉 · 규칙 <6개 준비물>');
      assert.deepEqual([h.shown('card_notice'), h.shown('card_check'), h.shown('card_stats')], ['shown', 'none', 'none']);
      assert.equal(h.$('badge_screen').textContent, '📢 오늘의 알림장');
      assert.equal(h.$('badge_app').textContent, '📢 학급 알림장 #체크');
      assert.equal(h.$('txt_notice_head').textContent, '📌 오늘 꼭 기억할 알림 3가지');
      assert.ok(h.$('txt_notice_1').textContent.startsWith('1️⃣ 내일(화) 체육복 준비'));
      assert.ok(h.$('txt_notice_2').textContent.startsWith('2️⃣ 수학익힘책 34~37쪽'));
      assert.ok(h.$('txt_notice_3').textContent.startsWith('3️⃣ 학부모 공개수업 참관 신청서'));
      assert.equal(h.$('badge_date').textContent, '📅 12월 28일 월요일');
      assert.equal(h.stat('stat_notice_cnt'), '3개');
      assert.equal(h.$('txt_notice_extra').textContent, '➕ 아직 추가한 알림이 없어요.');
      assert.equal(h.$('input_notice').value, '');
      assert.equal(h.$('alert_notice').textContent, '📢 오늘의 알림을 확인하고 [✅ 준비물 체크하러 가기]를 눌러 보세요.');
      assert.equal(h.$('badge_check').textContent, '0 / 6 준비 완료');
      assert.equal(h.$('badge_sync').textContent, '🔄 자동 저장 켜짐');
      assert.equal(h.progWidth('prog_check'), '0%');
      assert.equal(h.progLabel('prog_check'), '0%');
      assert.equal(h.$('txt_sync').textContent, '⏱ 2초마다 자동 저장 · 아직 자동 저장 전이에요.');
      assert.equal(h.$('alert_check').textContent, '✅ 준비물을 눌러 체크하면 다음 자동 저장 때 기기에 저장돼요.');
      assert.deepEqual(h.switches(), [false, false, false, false, false, false]);
      assert.deepEqual([h.stat('stat_checked'), h.stat('stat_rate'), h.stat('stat_saves'), h.stat('stat_last')], ['0개', '0%', '0회', '아직 없음']);
      assert.deepEqual(h.slots(), ['—', '—', '—', '—', '—']);
      assert.equal(h.shown('txt_log_empty'), 'shown');
      assert.equal(h.progLabel('prog_stats'), '0%');
      assert.equal(h.$('badge_stats').textContent, '오늘 0/6 · 0%');
      assert.equal(fake.setCalls, 1, 'auto-save interval created at boot');
      assert.equal(fake.intervals.size, 1);
      assert.equal(Array.from(fake.intervals.values())[0].ms, 2000);
      assert.equal(h.kv(KV_STATE), null, 'KV untouched on boot');
      assert.equal(h.kv(KV_LOG), null);
      assert.equal(h.kv(KV_NOTICE), null);

      // ── tick #1: no change → skip ──
      await fake.tick(1);
      assert.equal(h.$('txt_sync').textContent, '💤 바뀐 내용이 없어 자동 저장을 건너뛰었어요.');
      assert.equal(h.stat('stat_saves'), '0회');
      assert.equal(h.kv(KV_STATE), null);

      // ── toggle 국어책 → UI only ──
      await h.toggle('chk_korean', true);
      assert.equal(h.$('badge_check').textContent, '1 / 6 준비 완료');
      assert.equal(h.progWidth('prog_check'), '17%');
      assert.equal(h.progLabel('prog_check'), '17%');
      assert.equal(h.stat('stat_checked'), '1개');
      assert.equal(h.stat('stat_rate'), '17%');
      assert.equal(h.progWidth('prog_stats'), '17%');
      assert.equal(h.progLabel('prog_stats'), '17%');
      assert.equal(h.$('badge_stats').textContent, '오늘 1/6 · 17%');
      assert.equal(h.$('alert_check').textContent, '📝 📕 국어책 상태를 바꿨어요 · 1/6 · 17%');
      assert.equal(h.kv(KV_STATE), null, 'toggle does not write KV — the interval saves');

      // ── tick #2: changed → saveNow('A') ──
      await fake.tick(1);
      assert.equal(h.kv(KV_STATE), '100000');
      assert.equal(h.kv(KV_LOG), 'A1');
      assert.equal(h.stat('stat_saves'), '1회');
      assert.deepEqual(h.slots(), ['🔄 자동 저장 · 1개', '—', '—', '—', '—']);
      assert.equal(h.stat('stat_last'), '🔄 자동 저장 · 1개');
      assert.equal(h.$('txt_sync').textContent, '🔄 마지막 저장: 1회째 (🔄 자동)');
      assert.equal(h.shown('txt_log_empty'), 'none');
      assert.equal(h.$('alert_check').textContent, '🔄 자동 저장 완료! 1회째 저장 · 1/6');

      // ── tick #3: no change again → skip ──
      await fake.tick(1);
      assert.equal(h.stat('stat_saves'), '1회');
      assert.equal(h.kv(KV_LOG), 'A1');
      assert.equal(h.$('txt_sync').textContent, '💤 바뀐 내용이 없어 자동 저장을 건너뛰었어요.');

      // ── toggle 수학책 + manual save ──
      await h.toggle('chk_math', true);
      assert.equal(h.$('badge_check').textContent, '2 / 6 준비 완료');
      assert.equal(h.progLabel('prog_check'), '33%');
      assert.equal(h.$('alert_check').textContent, '📝 📘 수학책 상태를 바꿨어요 · 2/6 · 33%');
      await h.click('btn_save_now');
      assert.equal(h.kv(KV_STATE), '110000');
      assert.equal(h.kv(KV_LOG), 'A1|M2');
      assert.equal(h.stat('stat_saves'), '2회');
      assert.deepEqual(h.slots(), ['💾 수동 저장 · 2개', '🔄 자동 저장 · 1개', '—', '—', '—']);
      assert.equal(h.stat('stat_last'), '💾 수동 저장 · 2개');
      assert.equal(h.$('txt_sync').textContent, '🔄 마지막 저장: 2회째 (💾 수동)');
      assert.equal(h.toast(), '💾 준비물 상태를 저장했어요.');
      assert.equal(h.$('alert_check').textContent, '💾 지금 저장했어요! 2회째 저장 · 2/6 · 33%');

      // ── tick after manual save: lastSaved updated → skip ──
      await fake.tick(1);
      assert.equal(h.stat('stat_saves'), '2회');
      assert.equal(h.kv(KV_LOG), 'A1|M2');
      assert.equal(h.$('txt_sync').textContent, '💤 바뀐 내용이 없어 자동 저장을 건너뛰었어요.');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R100-04d: jsdom part 2 — nav, 모두 체크/해제 saves, auto off/on guards, pending save on restart, 5 newest slots', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = checklistHarness(w);
    const fake = w.__fake;
    try {
      await h.click('btn_go_check');
      assert.deepEqual([h.shown('card_check'), h.shown('card_notice'), h.shown('card_stats')], ['shown', 'none', 'none']);
      assert.equal(h.$('badge_screen').textContent, '✅ 준비물 체크');

      await h.click('btn_check_all');
      assert.deepEqual(h.switches(), [true, true, true, true, true, true]);
      assert.equal(h.$('badge_check').textContent, '6 / 6 준비 완료');
      assert.equal(h.progWidth('prog_check'), '100%');
      assert.equal(h.progLabel('prog_check'), '100%');
      assert.equal(h.stat('stat_checked'), '6개');
      assert.equal(h.stat('stat_rate'), '100%');
      assert.equal(h.stat('stat_saves'), '1회');
      assert.equal(h.kv(KV_STATE), '111111');
      assert.equal(h.kv(KV_LOG), 'M6');
      assert.equal(h.toast(), '💾 준비물 상태를 저장했어요.');
      assert.equal(h.$('alert_check').textContent, '💾 지금 저장했어요! 1회째 저장 · 6/6 · 100%');

      await h.click('btn_check_clear');
      assert.deepEqual(h.switches(), [false, false, false, false, false, false]);
      assert.equal(h.$('badge_check').textContent, '0 / 6 준비 완료');
      assert.equal(h.progLabel('prog_check'), '0%');
      assert.equal(h.stat('stat_saves'), '2회');
      assert.equal(h.kv(KV_STATE), '000000');
      assert.equal(h.kv(KV_LOG), 'M6|M0');
      assert.equal(h.$('alert_check').textContent, '💾 지금 저장했어요! 2회째 저장 · 0/6 · 0%');

      // auto off → guard → toggle while off → restart → guard → pending save
      await h.click('btn_auto_off');
      assert.equal(fake.intervals.size, 0, 'stopAuto clears the interval');
      assert.equal(fake.clearCalls, 1);
      assert.equal(h.$('badge_sync').textContent, '⏸ 자동 저장 꺼짐');
      assert.equal(h.$('alert_check').textContent, '⏸ 자동 저장을 껐어요. [▶ 자동 저장 시작]으로 다시 켤 수 있어요.');
      assert.equal(h.toast(), '⏸ 자동 저장을 중지했어요.');
      await h.click('btn_auto_off');
      assert.equal(fake.clearCalls, 1);
      assert.equal(h.$('alert_check').textContent, '⚠️ 자동 저장이 이미 꺼져 있어요.');
      assert.equal(h.toast(), '⚠️ 자동 저장이 꺼져 있어요.');
      await h.toggle('chk_water', true);
      assert.equal(h.$('badge_check').textContent, '1 / 6 준비 완료');
      assert.equal(h.progLabel('prog_check'), '17%');
      assert.equal(h.kv(KV_STATE), '000000', 'no save while auto is off');
      assert.equal(h.stat('stat_saves'), '2회');
      await fake.tick(3);
      assert.equal(fake.intervals.size, 0);
      assert.equal(h.kv(KV_STATE), '000000');
      assert.equal(h.stat('stat_saves'), '2회');
      await h.click('btn_auto_on');
      assert.equal(fake.setCalls, 2);
      assert.equal(fake.intervals.size, 1);
      assert.equal(h.$('badge_sync').textContent, '🔄 자동 저장 켜짐');
      assert.equal(h.$('alert_check').textContent, '▶ 자동 저장을 켰어요. 2초마다 바뀐 내용을 자동으로 저장해요.');
      assert.equal(h.toast(), '▶ 자동 저장을 시작했어요.');
      await h.click('btn_auto_on');
      assert.equal(fake.setCalls, 2, 'duplicate start must NOT create a second interval');
      assert.equal(fake.intervals.size, 1);
      assert.equal(h.$('alert_check').textContent, '⚠️ 자동 저장이 이미 켜져 있어요.');
      assert.equal(h.toast(), '⚠️ 자동 저장이 이미 켜져 있어요.');

      await fake.tick(1);
      assert.equal(h.kv(KV_STATE), '000001');
      assert.equal(h.kv(KV_LOG), 'M6|M0|A1');
      assert.equal(h.stat('stat_saves'), '3회');
      assert.deepEqual(h.slots(), ['🔄 자동 저장 · 1개', '💾 수동 저장 · 0개', '💾 수동 저장 · 6개', '—', '—']);
      assert.equal(h.$('alert_check').textContent, '🔄 자동 저장 완료! 3회째 저장 · 1/6');

      // more saves → 5 newest slots only
      await h.toggle('chk_water', false);
      await h.click('btn_save_now');
      assert.equal(h.kv(KV_LOG), 'M6|M0|A1|M0');
      await h.toggle('chk_pencil', true);
      await h.toggle('chk_notebook', true);
      await h.click('btn_save_now');
      assert.equal(h.kv(KV_STATE), '000110');
      assert.equal(h.kv(KV_LOG), 'M6|M0|A1|M0|M2');
      assert.equal(h.stat('stat_saves'), '5회');
      assert.deepEqual(h.slots(), ['💾 수동 저장 · 2개', '💾 수동 저장 · 0개', '🔄 자동 저장 · 1개', '💾 수동 저장 · 0개', '💾 수동 저장 · 6개']);
      await h.toggle('chk_korean', true);
      await h.click('btn_save_now');
      assert.equal(h.kv(KV_LOG), 'M6|M0|A1|M0|M2|M3');
      assert.equal(h.stat('stat_saves'), '6회');
      assert.deepEqual(h.slots(), ['💾 수동 저장 · 3개', '💾 수동 저장 · 2개', '💾 수동 저장 · 0개', '🔄 자동 저장 · 1개', '💾 수동 저장 · 0개'], 'newest 5 of 6');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R100-04e: jsdom part 3 — notice add (trim + async read-back), empty guard, clear', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = checklistHarness(w);
    try {
      await h.click('btn_go_notice');
      assert.equal(h.shown('card_notice'), 'shown');
      assert.equal(h.$('badge_screen').textContent, '📢 오늘의 알림장');
      await h.click('btn_add_notice');
      assert.equal(h.$('alert_notice').textContent, '⚠️ 알림 내용을 입력해 주세요.');
      assert.equal(h.toast(), '⚠️ 알림 내용이 비어 있어요.');
      assert.equal(h.kv(KV_NOTICE), null);
      assert.equal(h.$('txt_notice_extra').textContent, '➕ 아직 추가한 알림이 없어요.');

      await h.typeInto('input_notice', '   📝 내일 줄넘기 준비물 챙기기   ');
      await h.click('btn_add_notice');
      assert.equal(h.kv(KV_NOTICE), '📝 내일 줄넘기 준비물 챙기기', 'stored trimmed');
      assert.equal(h.$('txt_notice_extra').textContent, '➕ 추가 알림: 📝 내일 줄넘기 준비물 챙기기');
      assert.equal(h.stat('stat_notice_cnt'), '4개');
      assert.equal(h.$('input_notice').value, '', 'input cleared after add');
      assert.equal(h.$('alert_notice').textContent, '➕ 새 알림을 저장했어요: 📝 내일 줄넘기 준비물 챙기기');
      assert.equal(h.toast(), '➕ 오늘의 알림에 추가했어요.');

      await h.click('btn_clear_notice');
      assert.equal(h.kv(KV_NOTICE), '');
      assert.equal(h.$('txt_notice_extra').textContent, '➕ 아직 추가한 알림이 없어요.');
      assert.equal(h.stat('stat_notice_cnt'), '3개');
      assert.equal(h.$('alert_notice').textContent, '🧹 추가한 알림을 지웠어요.');
      assert.equal(h.toast(), '🧹 추가 알림을 지웠어요.');

      await h.click('btn_go_check_cta');
      assert.equal(h.shown('card_check'), 'shown');
      assert.equal(h.$('badge_screen').textContent, '✅ 준비물 체크');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R100-04f: jsdom part 4 — stats screen totals/slots and clear stats keeps the checklist state', async () => {
    const dom = bootExportedHtml(S.webHtml);
    await waitLoaded(dom);
    const w = dom.window;
    const h = checklistHarness(w);
    try {
      await h.click('btn_go_stats');
      assert.equal(h.shown('card_stats'), 'shown');
      assert.equal(h.shown('card_check'), 'none');
      assert.equal(h.$('badge_screen').textContent, '📊 완료 통계');
      assert.deepEqual([h.stat('stat_checked'), h.stat('stat_rate'), h.stat('stat_saves'), h.stat('stat_last')], ['0개', '0%', '0회', '아직 없음']);
      assert.equal(h.shown('txt_log_empty'), 'shown');
      assert.equal(h.$('alert_stats').textContent, '📊 저장할 때마다 기록이 쌓여요.');

      await h.click('btn_go_check');
      await h.toggle('chk_korean', true);
      await h.toggle('chk_workbook', true);
      await h.click('btn_save_now');
      assert.equal(h.kv(KV_STATE), '101000');
      await h.click('btn_go_stats');
      assert.deepEqual([h.stat('stat_checked'), h.stat('stat_rate'), h.stat('stat_saves'), h.stat('stat_last')], ['2개', '33%', '1회', '💾 수동 저장 · 2개']);
      assert.deepEqual(h.slots(), ['💾 수동 저장 · 2개', '—', '—', '—', '—']);
      assert.equal(h.shown('txt_log_empty'), 'none');
      assert.equal(h.progLabel('prog_stats'), '33%');
      assert.equal(h.$('badge_stats').textContent, '오늘 2/6 · 33%');

      await h.click('btn_clear_stats');
      assert.equal(h.kv(KV_LOG), '');
      assert.equal(h.kv(KV_STATE), '101000', 'checklist_state kept after clear stats');
      assert.equal(h.stat('stat_saves'), '0회');
      assert.equal(h.stat('stat_last'), '아직 없음');
      assert.deepEqual(h.slots(), ['—', '—', '—', '—', '—']);
      assert.equal(h.shown('txt_log_empty'), 'shown');
      assert.equal(h.$('alert_stats').textContent, '🧹 저장 기록을 모두 지웠어요. 준비물 체크 상태는 그대로예요.');
      assert.equal(h.toast(), '🧹 저장 기록을 초기화했어요.');
      assert.equal(h.stat('stat_checked'), '2개', 'checklist state untouched');

      // every visible text component has non-empty content, and both progress labels exist
      const empty = compEntries
        .map((c) => c.compId)
        .filter((id) => id !== 'prog_check' && id !== 'prog_stats')
        .filter((id) => {
          const el = h.$(id);
          if (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.type === 'checkbox') return false;
          return !String(el.textContent ?? '').trim();
        });
      assert.deepEqual(empty, []);
      assert.ok(h.progLabel('prog_check').trim().length > 0 && h.progLabel('prog_stats').trim().length > 0);
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R100-04g: jsdom KV persistence — seeded reload restores checkboxes/log/notice, keeps KV untouched, appends A4; short state falls back to 000000', async () => {
    const seed = {
      [KV_STATE]: '101100',
      [KV_LOG]: 'A1|M3|A3',
      [KV_NOTICE]: '📌 금요일 현장체험학습 도시락 준비',
    };
    const dom = bootExportedHtml(S.webHtml, seed);
    await waitLoaded(dom);
    const w = dom.window;
    const h = checklistHarness(w);
    try {
      assert.deepEqual(h.switches(), [true, false, true, true, false, false]);
      assert.equal(h.$('badge_check').textContent, '3 / 6 준비 완료');
      assert.equal(h.progWidth('prog_check'), '50%');
      assert.equal(h.progLabel('prog_check'), '50%');
      assert.deepEqual([h.stat('stat_checked'), h.stat('stat_rate'), h.stat('stat_saves'), h.stat('stat_last')], ['3개', '50%', '3회', '🔄 자동 저장 · 3개']);
      assert.deepEqual(h.slots(), ['🔄 자동 저장 · 3개', '💾 수동 저장 · 3개', '🔄 자동 저장 · 1개', '—', '—']);
      assert.equal(h.shown('txt_log_empty'), 'none');
      assert.equal(h.progLabel('prog_stats'), '50%');
      assert.equal(h.$('badge_stats').textContent, '오늘 3/6 · 50%');
      assert.equal(h.$('txt_notice_extra').textContent, '➕ 추가 알림: 📌 금요일 현장체험학습 도시락 준비');
      assert.equal(h.stat('stat_notice_cnt'), '4개');
      assert.equal(h.kv(KV_STATE), '101100', 'KV value must be untouched on start');
      assert.equal(h.kv(KV_LOG), 'A1|M3|A3');
      assert.equal(h.kv(KV_NOTICE), '📌 금요일 현장체험학습 도시락 준비');
      assert.equal(w.__fake.setCalls, 1);
      assert.equal(w.__fake.intervals.size, 1);
      assert.equal(h.$('badge_sync').textContent, '🔄 자동 저장 켜짐');

      await w.__fake.tick(1);
      assert.equal(h.stat('stat_saves'), '3회');
      assert.equal(h.kv(KV_LOG), 'A1|M3|A3');
      assert.equal(h.$('txt_sync').textContent, '💤 바뀐 내용이 없어 자동 저장을 건너뛰었어요.');

      await h.toggle('chk_pencil', true);
      assert.equal(h.$('badge_check').textContent, '4 / 6 준비 완료');
      assert.equal(h.progLabel('prog_check'), '67%');
      assert.equal(h.$('alert_check').textContent, '📝 ✏️ 필기도구 상태를 바꿨어요 · 4/6 · 67%');
      await w.__fake.tick(1);
      assert.equal(h.kv(KV_STATE), '101110');
      assert.equal(h.kv(KV_LOG), 'A1|M3|A3|A4');
      assert.equal(h.stat('stat_saves'), '4회');
      assert.equal(h.stat('stat_checked'), '4개');
      assert.equal(h.stat('stat_rate'), '67%');
      assert.deepEqual(h.slots(), ['🔄 자동 저장 · 4개', '🔄 자동 저장 · 3개', '💾 수동 저장 · 3개', '🔄 자동 저장 · 1개', '—']);
      assert.equal(h.$('alert_check').textContent, '🔄 자동 저장 완료! 4회째 저장 · 4/6');
      assert.equal(h.kv(KV_NOTICE), '📌 금요일 현장체험학습 도시락 준비');
    } finally {
      dom.window.close();
    }

    // short/malformed saved state → normalized fallback 000000, KV never rewritten on boot
    const dom2 = bootExportedHtml(S.webHtml, { [KV_STATE]: '10' });
    await waitLoaded(dom2);
    try {
      const w2 = dom2.window;
      const h2 = checklistHarness(w2);
      assert.deepEqual(h2.switches(), [false, false, false, false, false, false]);
      assert.equal(h2.$('badge_check').textContent, '0 / 6 준비 완료');
      assert.equal(h2.progLabel('prog_check'), '0%');
      assert.equal(h2.stat('stat_saves'), '0회');
      assert.deepEqual(h2.slots(), ['—', '—', '—', '—', '—']);
      assert.equal(h2.kv(KV_STATE), '10', 'boot never rewrites KV');
    } finally {
      dom2.window.close();
    }
  });

  it('CDK-R100-04h: validate-bdm-for-store accepts the real class-notice-checklist.web.BDM (eligible, submittable-review, 0 fail checks) — API and CLI', async () => {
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
    assert.equal(parsed.files[0].appId, 'class-notice-checklist');
    assert.deepEqual(parsed.readErrors ?? [], []);
    assert.deepEqual(parsed.files[0].failures ?? [], []);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) .flutter.BDM export + Dart codegen
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 100 — CDK-R100-05: .flutter.BDM export (769-block app) + Dart codegen', () => {
  it('CDK-R100-05a: the app uses no web-only block, and the codock toolbox exposes the timer/checkbox-related blocks in web and flutter modes', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    const used = studio.extractWorkspaceBlockTypes(LF(spec.blocksXml));
    assert.deepEqual(used.filter((t) => webOnly.includes(t)), []);

    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((it) => it.type).filter(Boolean) : []));
    for (const mode of ['web', 'flutter']) {
      const bodockTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode));
      for (const t of ['codock_interval', 'codock_set_interval', 'codock_clear_interval', 'codock_set_value', 'codock_get_value', 'codock_set_progress', 'codock_bodock_kv_set', 'codock_bodock_kv_get', 'codock_on_change']) {
        assert.ok(bodockTypes.includes(t), `bodock ${mode} toolbox is missing ${t}`);
      }
      assert.ok(!bodockTypes.includes('codock_net_fetch'));
      assert.ok(!bodockTypes.includes('codock_node_write_file'));
    }
    assert.ok(!webOnly.includes('codock_set_interval'));
    assert.ok(!webOnly.includes('codock_clear_interval'));
  });

  it('CDK-R100-05b: compileTsToFlutterDart turns the TS (25 functions, 7 async incl. 3 async value-returning) into clean Flutter handlers with awaited calls and mapped timers', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    S.flutterLogic = logic;

    assert.equal((logic.userFunctionsDart.match(/(?:^|\n)  (?:dynamic|Future<dynamic>) \w+\(/g) || []).length, 25);
    // async value-returning procedures (CDK-R100-01) — Future<dynamic> … async
    assert.match(logic.userFunctionsDart, /Future<dynamic> readSavedState\(\) async \{/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> readSavedLog\(\) async \{/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> readExtraNotice\(\) async \{/);
    // async void procedures (KV writes)
    assert.match(logic.userFunctionsDart, /Future<dynamic> saveNow\(dynamic kindArg\) async \{/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> clearStats\(\) async \{/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> addNotice\(\) async \{/);
    assert.match(logic.userFunctionsDart, /Future<dynamic> clearNotice\(\) async \{/);
    // sync procedures stay `dynamic` (no Future)
    assert.match(logic.userFunctionsDart, /dynamic countFlags\(dynamic rawArg\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic rateOf\(dynamic cntArg\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic kindLabelOf\(dynamic kindArg\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic logLabelOf\(dynamic tokArg\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic applyStateToUi\(dynamic rawArg\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic autoTick\(\) \{/);
    assert.match(logic.userFunctionsDart, /dynamic beginAuto\(\) \{/);
    assert.equal((logic.userFunctionsDart.match(/Future<dynamic> \w+\(/g) || []).length, 7, 'exactly 7 async procedures in Dart');

    // awaited value-returning call sites + KV body
    assert.ok(logic.userFunctionsDart.includes("savedRaw = ((await _bodockKvGet('checklist_state')) ?? '');"));
    assert.ok(logic.userFunctionsDart.includes('savedRaw = (await readSavedState());'));
    assert.ok(logic.userFunctionsDart.includes('parseLog((await readSavedLog()));'));
    assert.ok(logic.userFunctionsDart.includes('noticeExtra = (await readExtraNotice());'));
    assert.ok(logic.userFunctionsDart.includes("(await _bodockKvSet('checklist_log', _toText(logBuf)));"));
    assert.ok(logic.userFunctionsDart.includes("(await _bodockKvSet('checklist_state', _toText(stateRaw)));"));
    // timer dispatch: _clearInterval before _startInterval in beginAuto, one _startInterval, two _clearInterval
    assert.ok(logic.userFunctionsDart.includes('  dynamic beginAuto() {\n    _clearInterval(timerId);\n    timerId = null;\n    autoOn = true;\n    timerId = _startInterval(2000, (_) async {\n      autoTick();\n    });'));
    assert.equal((logic.userFunctionsDart.match(/_startInterval\(/g) || []).length, 1, 'only beginAuto starts the interval');
    assert.equal((logic.userFunctionsDart.match(/_clearInterval\(timerId\);/g) || []).length, 2, 'beginAuto + stopAuto');
    // autoTick saves only on change and does not await (stays sync)
    assert.ok(logic.userFunctionsDart.includes("  dynamic autoTick() {\n    collectState();\n    if ((stateRaw != lastSaved)) {\n      saveNow('A');\n    } else {\n      _setText('txt_sync', _toText('\\ud83d\\udca4 바뀐 내용이 없어 자동 저장을 건너뛰었어요.'));\n    }\n  }"));

    // Dart callbacks + helpers
    assert.ok(logic.userFunctionsDart.includes("return _safeMathRound(((cntArg * 100) / 6), 'round');"));
    assert.ok(logic.userFunctionsDart.includes("if ((_slice(rawArg, (i - 1), i) == '1')) {"));
    assert.ok(logic.helperMethodsDart.includes('Timer _startInterval(dynamic ms, void Function(Timer) cb) {'));
    assert.ok(logic.helperMethodsDart.includes('void _clearInterval(dynamic t) {'));
    assert.ok(logic.helperMethodsDart.includes('dynamic _slice('));
    assert.equal(logic.helperMethodsDart.includes('import '), false);

    const clickIds = ['btn_go_notice', 'btn_go_check', 'btn_go_stats', 'btn_go_check_cta', 'btn_add_notice', 'btn_clear_notice', 'btn_check_all', 'btn_check_clear', 'btn_save_now', 'btn_auto_on', 'btn_auto_off', 'btn_clear_stats'];
    for (const id of clickIds) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onClick_${id}() async {`), `handler for ${id} must be _onClick_${id}() async`);
      assert.ok(new RegExp(`case '${id}':\\n        _onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(logic.handlersDart, new RegExp(`_onClick_${id}_\\d+`), `F8: ${id} handler must not carry an ordinal suffix`);
    }
    for (const id of CHECK_IDS) {
      assert.ok(logic.handlersDart.includes(`Future<void> _onChange_${id}(String _value) async {`), `change handler ${id}`);
      assert.ok(logic.handlersDart.includes(`case '${id}':\n        _onChange_${id}(value);`), `change case ${id}`);
    }
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, 12);
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onChange_[A-Za-z0-9_]+\(String _value\)/g) || []).length, 6);
    assert.ok(logic.handlersDart.includes("setAllFlags('true');\n    saveNow('M');"));
    assert.ok(logic.handlersDart.includes("setAllFlags('false');\n    saveNow('M');"));
    assert.ok(logic.handlersDart.includes("onCheckChanged('\\ud83d\\udcd5 국어책');"), 'non-BMP emoji is escaped in Dart literals');
    assert.equal((logic.handlersDart.match(/onCheckChanged\('/g) || []).length, 6, 'six checkbox change handlers call onCheckChanged');
    assert.ok(logic.handlersDart.includes("showScreen('notice');"));
    assert.ok(logic.handlersDart.includes('savedRaw = (await readSavedState());'), 'onStart awaits readSavedState');
    assert.ok(logic.handlersDart.includes('parseLog((await readSavedLog()));'), 'onStart awaits readSavedLog');
    assert.match(logic.handlersDart, /Future<void> _onStart\(\) async \{/);

    // timer helpers: mounted guards from R91 stay intact
    const startHelper = logic.helperMethodsDart.slice(logic.helperMethodsDart.indexOf('  Timer _startInterval('));
    assert.ok(startHelper.includes('      if (!mounted) {\n        timer.cancel();\n        return;\n      }\n      cb(timer);'));
    assert.ok(startHelper.includes('    if (!mounted) {\n      t.cancel();\n      return t;\n    }\n    _timers.add(t);'));
    assert.ok(logic.helperMethodsDart.includes('  void _clearInterval(dynamic t) {\n    if (t is Timer) {\n      t.cancel();\n      _timers.remove(t);\n    }\n  }'));
    assert.ok(logic.lifecycleDart.includes('if (mounted) _onStart();'));
    assert.ok(!logic.lifecycleDart.includes('_startInterval('), 'interval is created by beginAuto, not in initState');
    assert.ok(logic.lifecycleDart.includes('for (final t in _timers) {\n      t.cancel();\n    }\n    _timers.clear();'));

    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R100-05c: buildFlutterDartSource / Standalone pass structural + escaping checks, render 6 SwitchListTiles + TextField + both CodockProgress headers', () => {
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
    assert.match(pubspec, /^name: class_notice_checklist$/m);
    assert.equal(pubspec.includes('http: any'), false, 'standalone pubspec must not pull an unused http dependency');

    // Escaping of special characters in Dart literals.
    assert.ok(dartBdm.includes('상품 \\$1 쿠폰'), '$ in a label must be escaped for Dart interpolation');
    assert.equal(dartBdm.includes('상품 $1'), false, 'raw $1 would interpolate in Dart');
    assert.ok(dartBdm.includes('규칙 <6개 준비물>'), 'angle brackets are plain text in Dart');
    assert.ok(dartBdm.includes('🎉 · 규칙 <6개 준비물>'), 'emoji + $ in a widget label must stay intact in the Dart tree');
    assert.ok(dartBdm.includes("title: '학급 알림장 & 준비물 체크리스트'"));
    for (const label of ['▶ 자동 저장 시작', '⏸ 자동 저장 중지', '✅ 모두 체크', '🧹 모두 해제', '💾 지금 저장', '➕ 알림 추가', '🧹 추가 알림 지우기', '✅ 준비물 체크하러 가기', '📢 오늘의 알림장', '✅ 준비물 체크', '📊 완료 통계', '🧹 통계 초기화']) {
      assert.ok(dartBdm.includes(`'${label}'`), `button label missing in Dart: ${label}`);
    }

    // 6 CodockSwitch → SwitchListTile reading the seeded checked state (false) + label
    for (const [id, label] of [['chk_korean', '📕 국어책'], ['chk_math', '📘 수학책'], ['chk_workbook', '📗 수학익힘책'], ['chk_notebook', '📒 알림장'], ['chk_pencil', '✏️ 필기도구'], ['chk_water', '💧 물통']]) {
      assert.ok(dartBdm.includes(`_isVisible('${id}') ? SwitchListTile(title: const Text('${label}', style: TextStyle(color: Colors.white)), value: _switchValues['${id}'] ?? false, onChanged: (v) => _handleChange('${id}', v.toString())) : const SizedBox.shrink()`), `SwitchListTile for ${id}`);
    }
    assert.equal((dartBdm.match(/SwitchListTile\(/g) || []).length, 6);
    assert.ok(dartBdm.includes("TextField(controller: _textControllerFor('input_notice'), style: const TextStyle(color: Colors.white), onChanged: (v) => _handleChange('input_notice', v))"));

    // CDK-R98-01: both CodockProgress widgets render the header Row (label + rounded percent readout)
    assert.ok(
      dartBdm.includes("Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('준비물 완료율', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(_progressValues['prog_check'] == null ? '0%' : '${(_progressValues['prog_check']! * 100).round()}%', style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))])"),
      'CDK-R98-01: prog_check percent header row missing'
    );
    assert.ok(
      dartBdm.includes("Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [const Text('전체 준비 달성률', style: TextStyle(color: Color(0xFFCBD5E1), fontSize: 12)), Text(_progressValues['prog_stats'] == null ? '0%' : '${(_progressValues['prog_stats']! * 100).round()}%', style: const TextStyle(color: Color(0xFFCBD5E1), fontSize: 12, fontWeight: FontWeight.bold))])"),
      'CDK-R98-01: prog_stats percent header row missing'
    );
    assert.ok(dartBdm.includes("widthFactor: (_progressValues['prog_check'] ?? 0.0000).clamp(0.0, 1.0).toDouble()"));
    assert.ok(dartBdm.includes("widthFactor: (_progressValues['prog_stats'] ?? 0.0000).clamp(0.0, 1.0).toDouble()"));

    // timer support + async value-returning procedures in the assembled Dart
    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      assert.match(src, /import 'dart:async';/, `${label}: dart:async required for Timer`);
      assert.match(src, /import 'dart:convert';/);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.match(src, /class _CodockGeneratedAppState extends State<_CodockGeneratedApp> \{/);
      assert.match(src, /Widget buildRoot\(\) => const _CodockGeneratedApp\(\);/);
      assert.match(src, /void _handleAction\(String componentId\) \{/);
      assert.match(src, /void _handleChange\(String componentId, String value\) \{/);
      assert.match(src, /Future<void> _onClick_btn_save_now\(\) async \{/);
      assert.match(src, /Future<void> _onClick_btn_check_all\(\) async \{/);
      assert.match(src, /Future<void> _onChange_chk_korean\(String _value\) async \{/);
      assert.match(src, /Future<dynamic> readSavedState\(\) async \{/);
      assert.match(src, /Future<dynamic> readSavedLog\(\) async \{/);
      assert.match(src, /Future<dynamic> readExtraNotice\(\) async \{/);
      assert.match(src, /Future<dynamic> saveNow\(dynamic kindArg\) async \{/);
      assert.match(src, /savedRaw = \(await readSavedState\(\)\);/);
      assert.match(src, /parseLog\(\(await readSavedLog\(\)\)\);/);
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

  it('CDK-R100-05d: exportFlutterBdm (mock EVC compiler) produces a valid class-notice-checklist.flutter.BDM whose module.evc passes the store validator (XVC magic)', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\nprintf XVC\\000EVC-MOCK-ROUND100 > "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf \'XVC\\000EVC-MOCK-ROUND100\' > "$2"\n', 'utf8');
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
      assert.equal(path.basename(outPath), 'class-notice-checklist.flutter.BDM');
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
      assert.equal(manifest.id, 'class-notice-checklist');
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

  it('CDK-R100-05e: the R85 guard blocks web-only API sneaked into the TS, and the untouched app never reaches the unsupported stub', async () => {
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
// 4) Studio mode switch stays non-destructive for the checklist app
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 100 — CDK-R100-06: web → flutter → web studio switch is non-destructive for the 769-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const roundTripXml = () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    try {
      return Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(ws));
    } finally {
      ws.dispose();
    }
  };

  it('CDK-R100-06a: switching keeps block ids (769), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: roundTripXml(),
      tsCode: `${S.tsCode}\n// 사용자 편집: 알림장 문구(전환 후에도 보존)\n`,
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
    assert.ok(project.tsCode.includes('사용자 편집: 알림장 문구'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) CRLF safety & invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 100 — CDK-R100-07: CRLF safety & invariants', () => {
  it('CDK-R100-07a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\r in generated output', async () => {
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
      assert.equal(wsCrlf.getAllBlocks(false).length, 769);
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
    // CDK-R100-01/02 fixes stay intact on the CRLF path
    assert.ok(dartCrlf.includes('Future<dynamic> readSavedState() async {'));
    assert.ok(dartCrlf.includes('savedRaw = (await readSavedState());'));
    assert.ok(dartCrlf.includes('void _clearInterval(dynamic t) {'));
    assert.equal(sha256Text(readTextLf(SPEC_REL)), '7617f8bf72a0f447d86f60a1fd85bc18a649dbb1e1bea790194e6acd98d7adc6');
    assert.equal(LF(spec.uiJson).length, 18918);
    assert.equal(sha256Text(spec.uiJson), '05c3140a0c60d30e9812802fb88bced08d9169057dd0f9eb4c3548519a5eb613');
  });

  it('CDK-R100-07b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R100-touched files', () => {
    const files = [
      TEST_REL,
      path.join('tests', 'codock-round99-pomodoro-timer-e2e.test.mjs'),
      path.join('src', 'logic', 'codockBlocks.ts'),
    ];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
      if (rel !== path.join('src', 'logic', 'codockBlocks.ts')) continue; // tests embed the detector regexes themselves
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
// 6) CDK-R100-01 regression guards — procedures_defreturn async promotion + callreturn await consistency
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 100 — CDK-R100-01: value-returning procedures with await promote to async function and call sites await them', () => {
  const kvGet = '<block type="codock_bodock_kv_get"><field name="KEY">k</field></block>';
  const kvSet = '<block type="codock_bodock_kv_set"><field name="KEY">k</field><value name="VAL"><block type="text"><field name="TEXT">v</field></block></value></block>';
  const txt = (t) => `<block type="text"><field name="TEXT">${t}</field></block>`;
  const numB = (n) => `<block type="math_number"><field name="NUM">${n}</field></block>`;
  const setV = (name, value) => `<block type="variables_set"><field name="VAR">${name}</field><value name="VALUE">${value}</value></block>`;
  const getV = (name) => `<block type="variables_get"><field name="VAR">${name}</field></block>`;
  const defRet = (name, stack, ret) => `<block type="procedures_defreturn"><field name="NAME">${name}</field><statement name="STACK">${stack}</statement><value name="RETURN">${ret}</value></block>`;
  const defVoid = (name, stack) => `<block type="procedures_defnoreturn"><field name="NAME">${name}</field><statement name="STACK">${stack}</statement></block>`;
  const callRet = (name) => `<block type="procedures_callreturn"><mutation name="${name}"></mutation></block>`;
  const callVoid = (name) => `<block type="procedures_callnoreturn"><mutation name="${name}"></mutation></block>`;
  const wrap = (body) => `<xml xmlns="https://developers.google.com/blockly/xml"><variables><variable id="v1">x</variable><variable id="v2">out</variable></variables>${body}</xml>`;

  it('CDK-R100-01a: procedures_defreturn with await in RETURN or STACK → `async function`; sync defreturn stays byte-identical; procedures_ifreturn with await is covered too', () => {
    // await in RETURN expression (the R99 known limitation)
    const retAwait = tsFromXml(wrap(defRet('readIt', '', kvGet)));
    assert.ok(retAwait.includes('async function readIt() {\n  return ((await codock.kv.get("k")) ?? \'\');\n}\n'), 'await in RETURN must promote to async function');
    assert.equal(/\nfunction readIt\(/.test(retAwait), false, 'the non-async form must be gone');

    // await in STACK (statement) with a plain return value
    const stackAwait = tsFromXml(wrap(defRet('loadIt', setV('x', kvGet), getV('x'))));
    assert.ok(stackAwait.includes('async function loadIt() {\n  x = ((await codock.kv.get("k")) ?? \'\');\n  return x;\n}'));

    // sync value-returning procedures are byte-identical to the stock generator
    const syncRet = tsFromXml(wrap(defRet('plain', '', `<block type="math_arithmetic"><field name="OP">ADD</field><value name="A">${numB(1)}</value><value name="B">${numB(2)}</value></block>`)));
    assert.ok(syncRet.includes('function plain() {\n  return 1 + 2;\n}\n'));
    assert.equal(syncRet.includes('async function plain'), false, 'sync defreturn must stay plain function');
    assert.equal((syncRet.match(/^async function /gm) || []).length, 0);

    // procedures_ifreturn whose VALUE contains await sits inside the function body → promoted
    const ifRetAwait = tsFromXml(wrap(defRet('pick', `<block type="procedures_ifreturn"><mutation value="1"></mutation><value name="CONDITION"><block type="logic_boolean"><field name="BOOL">TRUE</field></block></value><value name="VALUE">${kvGet}</value></block>`, txt('none'))));
    assert.ok(ifRetAwait.includes('async function pick() {'));
    assert.ok(ifRetAwait.includes('return ((await codock.kv.get("k")) ?? \'\');'));

    // void procedures keep the R99 rule (promotion iff the body text contains await)
    const voidAwait = tsFromXml(wrap(defVoid('saveIt', kvSet)));
    assert.ok(voidAwait.includes('async function saveIt() {\n  await codock.kv.set("k", String(\'v\'));\n}\n'));
    const voidSync = tsFromXml(wrap(defVoid('showIt', setV('x', txt('hi')))));
    assert.ok(voidSync.includes('function showIt() {\n  x = \'hi\';\n}\n'));
    assert.equal(voidSync.includes('async function showIt'), false);

    // the generated JS of the promoted value-returning procedures parses
    for (const src of [retAwait, stackAwait, ifRetAwait]) {
      assert.doesNotThrow(() => new vm.Script(irTranspiler.transpileCodockTs(src), { filename: 'async-ret-probe.js' }));
    }
    // sanity: the pre-fix non-async form throws at script load
    const broken = retAwait.replace('async function readIt', 'function readIt');
    assert.throws(() => new vm.Script(irTranspiler.transpileCodockTs(broken), { filename: 'broken-ret-probe.js' }), /await|SyntaxError/i);
  });

  it('CDK-R100-01b: procedures_callreturn awaits async targets — definition-before-call, call-before-definition, transitive, recursion-guarded; sync calls and callnoreturn stay stock', () => {
    // 1) definition before call
    const defFirst = tsFromXml(wrap(`${defRet('readIt', '', kvGet)}${defVoid('useIt', setV('out', callRet('readIt')))}`));
    assert.ok(defFirst.includes('out = (await readIt());'));
    assert.ok(defFirst.includes('async function useIt() {\n  out = (await readIt());\n}'), 'a void caller of an async return procedure becomes async too');

    // 2) call BEFORE definition (workspace order must not matter)
    const callFirst = tsFromXml(wrap(`<block type="codock_on_start"><statement name="DO">${setV('out', callRet('readIt'))}</statement></block>${defRet('readIt', '', kvGet)}`));
    assert.ok(callFirst.includes('out = (await readIt());'), 'call-before-definition must still await');
    assert.ok(callFirst.includes('async function readIt() {'));

    // 3) transitive: readAll awaits readIt, its caller awaits readAll
    const transitive = tsFromXml(wrap(`${defRet('readIt', '', kvGet)}${defRet('readAll', setV('x', callRet('readIt')), getV('x'))}<block type="codock_on_start"><statement name="DO">${setV('out', callRet('readAll'))}</statement></block>`));
    assert.ok(transitive.includes('async function readAll() {\n  x = (await readIt());\n  return x;\n}'));
    assert.ok(transitive.includes('out = (await readAll());'));
    assert.doesNotThrow(() => new vm.Script(irTranspiler.transpileCodockTs(transitive), { filename: 'transitive-probe.js' }));

    // 3b) transitive call-before-definition (all calls before all defs)
    const transitiveCallFirst = tsFromXml(wrap(`<block type="codock_on_start"><statement name="DO">${setV('out', callRet('readAll'))}</statement></block>${defRet('readAll', setV('x', callRet('readIt')), getV('x'))}${defRet('readIt', '', kvGet)}`));
    assert.ok(transitiveCallFirst.includes('out = (await readAll());'), 'transitive call-before-definition must resolve the async chain');
    assert.ok(transitiveCallFirst.includes('x = (await readIt());'));
    assert.ok(transitiveCallFirst.includes('async function readAll() {'));

    // 4) call to a SYNC value-returning procedure stays a plain call
    const syncCall = tsFromXml(wrap(`${defRet('plain', '', txt('ok'))}<block type="codock_on_start"><statement name="DO">${setV('out', callRet('plain'))}</statement></block>`));
    assert.ok(syncCall.includes("out = plain();"));
    assert.equal(syncCall.includes('await plain()'), false);

    // 5) procedures_callnoreturn keeps the stock fire-and-forget form (no await) even for async void targets
    const voidCall = tsFromXml(wrap(`${defVoid('saveIt', kvSet)}<block type="codock_on_click"><field name="COMP_ID">btn</field><statement name="DO">${callVoid('saveIt')}</statement></block>`));
    assert.ok(voidCall.includes('saveIt();'));
    assert.equal(voidCall.includes('(await saveIt())'), false, 'void-procedure calls stay fire-and-forget (R99 contract, existing TS byte-identical)');

    // 6) recursion guard: a self-recursive procedure does not loop forever and stays valid JS
    const recursive = tsFromXml(wrap(defRet('rec', setV('x', callRet('rec')), kvGet)));
    assert.ok(recursive.includes('async function rec() {'));
    assert.ok(recursive.includes('x = (await rec());'));
    assert.doesNotThrow(() => new vm.Script(irTranspiler.transpileCodockTs(recursive), { filename: 'recursive-probe.js' }));
    const recursiveCallFirst = tsFromXml(wrap(`<block type="codock_on_start"><statement name="DO">${setV('out', callRet('rec'))}</statement></block>${defRet('rec', setV('x', callRet('rec')), txt('done'))}`));
    assert.equal(recursiveCallFirst.includes('out = (await rec());'), false, 'a purely recursive sync procedure is not promoted (no await reaches it)');
    assert.ok(recursiveCallFirst.includes('function rec() {'));

    // 7) procedures_callreturn with no matching definition block stays stock (no await)
    const bare = tsFromXml(wrap(`<block type="codock_on_start"><statement name="DO">${setV('out', callRet('missing'))}</statement></block>`));
    assert.ok(bare.includes('out = missing();'));
    assert.equal(bare.includes('await missing()'), false);
  });

  it('CDK-R100-01c: the checklist app wires async value-returning procedures end-to-end — every await-site is awaited in TS and Dart', () => {
    const raw = S.rawCode;
    // 1) per-procedure await⇔async consistency
    const procSection = raw.slice(0, raw.indexOf('(async (): Promise<void> => {\n  codock.ui.setValue'));
    const fnRe = /^(async )?function (\w+)\(/gm;
    const starts = [];
    let m;
    while ((m = fnRe.exec(procSection)) !== null) starts.push({ isAsync: Boolean(m[1]), name: m[2], at: m.index });
    assert.equal(starts.length, 25);
    for (let i = 0; i < starts.length; i += 1) {
      const body = procSection.slice(starts[i].at, i + 1 < starts.length ? starts[i + 1].at : procSection.length);
      const hasAwait = /\bawait\b/.test(body);
      assert.equal(hasAwait, starts[i].isAsync, `${starts[i].name}: await⇔async mismatch (await=${hasAwait}, async=${starts[i].isAsync})`);
    }
    const asyncReturn = starts.filter((s) => s.isAsync && ['readSavedState', 'readSavedLog', 'readExtraNotice'].includes(s.name)).map((s) => s.name).sort();
    assert.deepEqual(asyncReturn, ['readExtraNotice', 'readSavedLog', 'readSavedState']);
    const asyncVoid = starts.filter((s) => s.isAsync && !['readSavedState', 'readSavedLog', 'readExtraNotice'].includes(s.name)).map((s) => s.name).sort();
    assert.deepEqual(asyncVoid, ['addNotice', 'clearNotice', 'clearStats', 'saveNow']);

    // 2) every call site of an async value-returning procedure is awaited in TS
    for (const fn of ['readSavedState', 'readSavedLog', 'readExtraNotice']) {
      const occurrences = (raw.match(new RegExp(`\\b${fn}\\(`, 'g')) || []).length;
      const awaited = (raw.match(new RegExp(`\\(await ${fn}\\(\\)\\)`, 'g')) || []).length;
      assert.equal(occurrences - 1, awaited, `${fn}: every call must be awaited (occurrences minus the definition=${occurrences - 1}, awaited=${awaited})`);
      assert.ok(awaited >= 1, `${fn} must be used by the app`);
    }
    assert.equal((raw.match(/\(await readSavedState\(\)\)/g) || []).length, 2, 'onStart + saveNow');
    assert.equal((raw.match(/\(await readSavedLog\(\)\)/g) || []).length, 3, 'onStart + saveNow + clearStats');
    assert.equal((raw.match(/\(await readExtraNotice\(\)\)/g) || []).length, 3, 'onStart + addNotice + clearNotice');

    // 3) the transpiled Web JS parses and keeps the async functions
    const js = irTranspiler.transpileCodockTs(S.tsCode);
    assert.doesNotThrow(() => new vm.Script(js, { filename: 'app8_app_only.js' }));
    for (const fn of ['readSavedState', 'readSavedLog', 'readExtraNotice', 'saveNow', 'clearStats', 'addNotice', 'clearNotice']) {
      assert.equal(js.includes(`async function ${fn}(`), true, `${fn} must stay async in the transpiled JS`);
    }
    assert.equal(js.includes('(await readSavedState())'), true);

    // 4) Dart: Future<dynamic> … async + awaited call sites + awaited KV read inside the return procedures
    for (const src of [S.dartBdm, S.dartStandalone]) {
      assert.ok(src.includes('Future<dynamic> readSavedState() async {\n    savedRaw = ((await _bodockKvGet(\'checklist_state\')) ?? \'\');'));
      assert.ok(src.includes('Future<dynamic> readSavedLog() async {\n    rawLog = ((await _bodockKvGet(\'checklist_log\')) ?? \'\');\n    return rawLog;\n  }'));
      assert.ok(src.includes('Future<dynamic> readExtraNotice() async {\n    noticeRaw = ((await _bodockKvGet(\'notice_extra\')) ?? \'\');\n    return noticeRaw;\n  }'));
      assert.equal((src.match(/= \(await readSavedState\(\)\);/g) || []).length, 2);
      assert.equal((src.match(/= \(await readExtraNotice\(\)\);/g) || []).length, 3);
      assert.equal((src.match(/parseLog\(\(await readSavedLog\(\)\)\);/g) || []).length, 3);
      assert.equal((src.match(/readSavedState\(\)\);/g) || []).length, 2, 'the only readSavedState() call sites are the 2 awaited ones');
    }
  });

  it('CDK-R100-01d: existing R99 contract stays intact — void procedures and void-procedure calls are unchanged (no await cascade into the pomodoro app)', () => {
    // A void async procedure called from onTick-style code stays a plain call: only callreturn awaits.
    const xml = wrap(`${defVoid('advance', kvSet)}${defVoid('tick', callVoid('advance'))}<block type="codock_on_click"><field name="COMP_ID">btn</field><statement name="DO">${callVoid('tick')}</statement></block>`);
    const code = tsFromXml(xml);
    assert.ok(code.includes('async function advance() {\n  await codock.kv.set("k", String(\'v\'));\n}'));
    assert.ok(code.includes('function tick() {\n  advance();\n}'), 'a void caller of an async void procedure stays synchronous (R99 fire-and-forget)');
    assert.equal(code.includes('(await advance())'), false);
    assert.equal((code.match(/^async function /gm) || []).length, 1, 'async must not cascade through callnoreturn');

    // procedures without any await are byte-identical to the stock generator output for both shapes
    const plainVoid = tsFromXml(wrap(defVoid('nothing', setV('x', txt('a')))));
    assert.ok(plainVoid.includes('function nothing() {\n  x = \'a\';\n}\n'));
    assert.equal(plainVoid.includes('async function nothing'), false);

    // the R99 pomodoro fixture still emits its exact pinned 24 procedures (2 async void, 22 sync)
    const pomodoro = JSON.parse(readTextLf(path.join('tests', 'fixtures', 'codock-round99-class-pomodoro-timer.spec.json')));
    const pomTs = tsFromXml(LF(pomodoro.blocksXml));
    const pomRaw = LF(pomTs).slice(LF(pomTs).indexOf('(async (): Promise<void> => {\n') + '(async (): Promise<void> => {\n'.length);
    const pomBody = pomRaw.slice(0, pomRaw.lastIndexOf('})();'));
    assert.equal((pomBody.match(/^async function \w+\(/gm) || []).length, 2, 'pomodoro keeps exactly 2 async void procedures');
    assert.equal((pomBody.match(/^function \w+\(/gm) || []).length, 22, 'pomodoro keeps 22 sync procedures');
    assert.deepEqual((pomBody.match(/^async function (\w+)\(/gm) || []).map((s) => s.replace('async function ', '').replace('(', '')).sort(), ['advancePhase', 'clearRecords']);
    assert.ok(pomBody.includes('advancePhase(1);'));
    assert.ok(pomBody.includes('clearRecords();'));
    assert.equal(sha256Text(pomTs), '2b3063975f5fca6297818e011ab2b39b0970f2e540aa2498f72ee31bea1917e6', 'pomodoro TS hash must stay byte-identical (CDK-R99-03b pin)');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 7) CDK-R100-02 — checkbox write parity guard ('true'/'false', never '1'/'0')
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 100 — CDK-R100-02: checkbox state write parity between the Web runtime and the Flutter helper', () => {
  it('CDK-R100-02a: applyStateToUi writes true/false (the only values Web setValue and Flutter _setValue both map onto a switch) and reads back true/false', () => {
    // Web runtime contract: only 'true'/'1'/'on' mean checked; Flutter _setValue maps only 'true'/'false'.
    const src = S.rawCode;
    const setTrue = (src.match(/codock\.ui\.setValue\("chk_[a-z]+", String\('true'\)\)/g) || []).length;
    const setFalse = (src.match(/codock\.ui\.setValue\("chk_[a-z]+", String\('false'\)\)/g) || []).length;
    assert.equal(setTrue, 6, 'each checkbox gets a true branch');
    assert.equal(setFalse, 6, 'each checkbox gets a false branch');
    assert.equal(/setValue\("chk_[a-z]+", String\('[01]'\)/.test(src), false, '0/1 strings diverge between Web and Flutter');
    // getValue comparisons use 'true' (Web: String(el.checked); Flutter: _switchValues.toString())
    assert.equal((src.match(/codock\.ui\.getValue\("chk_[a-z]+"\) == 'true'/g) || []).length, 6);

    // Flutter helper: 'true'/'false' updates _switchValues (and _inputValues so _getValue agrees)
    const logic = S.flutterLogic || flutterLogic.compileTsToFlutterDart(S.tsCode);
    const helpersWithUi = logic.helperMethodsDart + irCore.buildFlutterDartSource({
      id: spec.app.id, name: spec.app.name, projectKind: 'bodock-flutter', uiJson: spec.uiJson, tsCode: S.tsCode,
    });
    assert.ok(helpersWithUi.includes("if (text == 'true' || text == 'false') {\n          _switchValues[id] = text == 'true';"));
    assert.ok(helpersWithUi.includes("if (_inputValues.containsKey(id)) return _inputValues[id] ?? '';"));
    assert.equal(helpersWithUi.includes("return 'false';"), true, 'seeded switch initial values are false');
    // Web runtime: setValue checkbox rule treats 'true' as checked
    const webJs = S.webAppJs;
    assert.ok(webJs.includes("raw === 'true'"));
  });
});
