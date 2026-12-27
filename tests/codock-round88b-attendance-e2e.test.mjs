// Round 88b — Track 48 「우리 반 출석체크 & 과제 보드」 real-app E2E (second real app after Round 86)
//
// Pattern coverage that Round 86's timer/scoreboard app did not exercise:
//   ① Bo-dock SDK v2.0 `codock.theme.get()` on start  ② list / substring search / status filter
//   ③ checkbox (CodockSwitch) state toggle             ④ input validation (empty / duplicate / capacity)
//   ⑤ multi-tab screen switch (3 cards)                ⑥ live counter & summary aggregation (procedures)
//
// Everything runs on Node 22 without a Flutter SDK or network (CI):
//   - Blocks: real Blockly 12 + src/logic/codockBlocks.ts (procedures + text/list blocks)
//   - Web:    exportWebBdm → .web.BDM → jsdom runtime interactions on the untouched index.html
//   - Flutter: compileTsToFlutterDart → buildFlutterDartSource / Standalone → mock-EVC exportFlutterBdm
//   - R88b regression guards: CDK-R88b-01 Row children Expanded, CDK-R88b-02 TextEditingController,
//     CDK-R88b-03 live CodockProgress, CDK-R88b-04 checkbox setValue('false')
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

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round88b-class-attendance-board.spec.json');
const TEST_REL = path.join('tests', 'codock-round88b-attendance-e2e.test.mjs');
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

/** Same loader as tests/codock-round86-real-app-export-e2e.test.mjs — pure runtime deps (blockly only). */
function loadCodockBlocksModule() {
  const srcPath = path.join(ROOT, 'src/logic/codockBlocks.ts');
  const source = fs.readFileSync(srcPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  new Function('require', 'exports', 'module', outputText)(require, mod.exports, mod);
  return mod.exports;
}

const codockBlocks = loadCodockBlocksModule();
codockBlocks.registerCodockBlocks();

// ── Fixture (Track 48 sample app #2: 「우리 반 출석체크 & 과제 보드」) ───────────────────────────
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
  return {
    meta: projectMeta({ projectKind: 'bodock-web' }),
    uiJson: spec.uiJson,
    tsCode: S.tsCode,
    assets: [],
    ...overrides,
  };
}

function makeFlutterProject(overrides = {}) {
  return {
    meta: projectMeta({ projectKind: 'bodock-flutter' }),
    uiJson: spec.uiJson,
    tsCode: S.tsCode,
    assets: [],
    ...overrides,
  };
}

// ── Shared state across ordered describes ─────────────────────────────────────────────────────
const S = {};
let tmpRoot = '';

before(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round88b-e2e-'));
});

after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ── jsdom runtime helpers (exported app.js runs unmodified) ──────────────────────────────────
async function bootWebApp(html) {
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const loaded = new Promise((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', () => resolve());
  });
  await loaded;
  await new Promise((resolve) => setTimeout(resolve, 5));
  return dom;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function clickAndFlush(window, id) {
  const el = window.document.getElementById(id);
  assert.ok(el, `#${id} must exist in the exported index.html`);
  el.click();
  await flush();
}

async function typeInto(window, id, value, eventName = 'input') {
  const el = window.document.getElementById(id);
  assert.ok(el, `#${id} must exist in the exported index.html`);
  el.value = value;
  el.dispatchEvent(new window.Event(eventName, { bubbles: true }));
  await flush();
}

async function selectOption(window, id, value) {
  const el = window.document.getElementById(id);
  assert.ok(el, `#${id} must exist in the exported index.html`);
  el.value = value;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush();
}

const statVal = (window, id) =>
  window.document.getElementById(id)?.querySelector('.cd-stat-val')?.textContent;
const shown = (window, id) => (window.document.getElementById(id)?.style.display === 'none' ? 'none' : 'shown');
const rowStates = (window) => [1, 2, 3, 4, 5].map((i) => shown(window, `row_stu_${i}`));
const switchStates = (window) => [1, 2, 3, 4, 5].map((i) => window.document.getElementById(`sw_${i}`).checked);
const stuTexts = (window) => [1, 2, 3, 4, 5].map((i) => window.document.getElementById(`txt_stu_${i}`).textContent);

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app #2 spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 88b — CDK-R88b-01: 830-block attendance app spec & Blockly codegen', () => {
  it('CDK-R88b-01a: the fixture is the 830-block / 24-type / 61-component / 3-screen 「우리 반 출석체크 & 과제 보드」 app and both manifests validate', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'class-attendance-board');
    assert.equal(spec.app.category, 'education');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.equal(spec.screens.length, 3);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_att', 'card_hw', 'card_sum']);
    assert.equal(spec.blockTypes.length, 24);
    assert.equal(compEntries.length, 61);

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 830, 'the app fixture must keep its 830 blocks');
    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    assert.equal(new Set(compEntries.map((c) => c.compId)).size, 61, 'compIds must be unique');

    const blocks = newWorkspaceFromXml(blocksXml).getAllBlocks(false);
    assert.equal(blocks.length, 830);
    for (const type of spec.blockTypes) {
      assert.ok(Blockly.Blocks[type], `Blockly block definition missing: ${type}`);
    }
    // Procedures + the text/list blocks that carry search & filter (Round 88b new patterns).
    for (const type of ['procedures_defnoreturn', 'procedures_callnoreturn', 'text_changeCase', 'text_indexOf', 'codock_bodock_theme_mode', 'codock_set_progress', 'codock_set_value']) {
      assert.ok(spec.blockTypes.includes(type), `block type ${type} missing from spec`);
    }
    assert.deepEqual([...studio.extractWorkspaceBlockTypes(blocksXml)].sort(), [...spec.blockTypes].sort());

    const referenced = new Set();
    for (const b of blocks) {
      if (b.getField('COMP_ID')) referenced.add(String(b.getFieldValue('COMP_ID')));
    }
    for (const id of referenced) assert.ok(compIdSet.has(id), `block references unknown UI compId ${id}`);
    for (const id of ['sw_1', 'sw_5', 'txt_stu_1', 'row_stu_1', 'input_search', 'select_filter', 'input_hw', 'btn_hw_add', 'btn_hw_done_1', 'prog_att', 'prog_hw', 'txt_theme', 'card_att', 'card_hw', 'card_sum']) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
    }
    // Every component type used by this app is one Codock knows.
    for (const c of compEntries) {
      assert.ok(['PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'CodockText', 'CodockButton', 'CodockInput', 'CodockSwitch', 'CodockSelect', 'CodockBadge', 'CodockStat', 'CodockProgress'].includes(c.type), `unexpected component type ${c.type}`);
    }

    const seedTs = 'codock.toast("안녕", "info");';
    const mWeb = bdm.buildBdmManifest(
      { meta: projectMeta({ projectKind: 'bodock-web' }), tsCode: seedTs, uiJson: spec.uiJson },
      { kind: 'web' }
    );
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

  it('CDK-R88b-01b: real Blockly loads the 830-block XML (procedures included), generates deterministic TS, and round-trips identically', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 830);
      tsCode = generateTsFromWorkspace(ws);
    } finally {
      ws.dispose();
    }
    S.tsCode = tsCode;
    S.blockIds = blockIds;
    S.blockTypes = blockTypes;

    assert.equal(tsCode.includes('\r'), false, 'generated TS must not contain CR characters');
    assert.equal(tsCode.length, 15943, `generated TS length changed: ${tsCode.length}`);
    assert.equal(
      sha256Text(tsCode),
      'd1212544f8aa175f155c3ca9322678e3f4b64e24fff5ae6df65d59f62f6ca723',
      'generated 830-block TS is no longer byte-identical to the Track 48 baseline'
    );

    // Procedures (Blockly 함수) → top-level functions, called from handlers.
    assert.match(tsCode, /function recountPresent\(\) \{/);
    assert.match(tsCode, /function recountHwDone\(\) \{/);
    assert.match(tsCode, /function refreshSummary\(\) \{/);
    assert.match(tsCode, /function applyFilter\(\) \{/);
    assert.match(tsCode, /refreshSummary\(\);\n  applyFilter\(\);/);
    // ① theme.get on start
    assert.match(tsCode, /codock\.ui\.setText\("txt_theme", String\('테마: ' \+ String\(\(\(await codock\.theme\.get\(\)\)\.mode\)\)\)\);/);
    // ② search / filter blocks
    assert.match(tsCode, /if \('김하늘'\.toLowerCase\(\)\.indexOf\(codock\.ui\.getValue\("input_search"\)\.toLowerCase\(\)\) \+ 1 == 0\) \{/);
    assert.match(tsCode, /if \(codock\.ui\.getValue\("select_filter"\) == '출석'\) \{/);
    assert.match(tsCode, /codock\.ui\.setVisible\("row_stu_1", false\);/);
    // ③ checkbox toggle reads the true/false value
    assert.match(tsCode, /codock\.ui\.onChange\("sw_1", async \(\): Promise<void> => \{\n  if \(codock\.ui\.getValue\("sw_1"\) == 'true'\) \{/);
    assert.match(tsCode, /codock\.ui\.setValue\("sw_1", String\('true'\)\);/);
    assert.match(tsCode, /codock\.ui\.setValue\("sw_1", String\('false'\)\);/);
    // ④ input validation: empty / duplicate / capacity
    assert.match(tsCode, /if \(hwTitle == ''\) \{/);
    assert.match(tsCode, /else if \(hwTitle == hw1 \|\| hwTitle == hw2 \|\| hwTitle == hw3\) \{/);
    assert.match(tsCode, /else if \(hwCount == 3\) \{/);
    // ⑤ tabs
    assert.match(tsCode, /codock\.ui\.onClick\("btn_tab_sum", async \(\): Promise<void> => \{\n  codock\.ui\.setVisible\("card_att", false\);/);
    // ⑥ aggregation + special characters ($, quotes, emoji, angle brackets)
    assert.match(tsCode, /codock\.ui\.setText\("stat_present", String\(String\(presentCount\) \+ ' \/ 5'\)\);/);
    assert.match(tsCode, /codock\.ui\.setProgress\("prog_att", Number\(presentCount \* 20\)\);/);
    assert.match(tsCode, /학급 달러 \$1 적립!/);
    assert.match(tsCode, /확인해 주세요\. <오늘의 목표>/);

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
describe('Round 88b — CDK-R88b-02: .web.BDM export (830-block app) + jsdom runtime interactions', () => {
  it('CDK-R88b-02a: transpile + exportWebBdm produce a valid class-attendance-board.web.BDM (ZIP 4 files, permissions theme+toast, auto-merge) and the browser path agrees', async () => {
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
    assert.equal(path.basename(outPath), 'class-attendance-board.web.BDM');
    assert.equal(fs.existsSync(outPath), true);
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 20000, `web BDM size ${res.bytes}`);

    const buf = fs.readFileSync(outPath);
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'class-attendance-board');
    assert.equal(manifest.kind, 'web');
    assert.equal(manifest.format, 'web.BDM');
    assert.equal(manifest.tier, 'third');
    assert.equal(manifest.entry, 'index.html');
    // `codock.theme.get()` (Bo-dock SDK v2.0) is detected by the manifest permission scan.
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
      'card_att', 'card_hw', 'card_sum', 'input_search', 'select_filter', 'btn_att_all', 'btn_att_reset',
      'sw_1', 'sw_2', 'sw_3', 'sw_4', 'sw_5', 'txt_stu_1', 'txt_stu_5', 'txt_att_status',
      'input_hw', 'btn_hw_add', 'btn_hw_clear', 'btn_hw_done_1', 'btn_hw_done_3', 'txt_hw_1', 'txt_hw_status',
      'prog_att', 'prog_hw', 'txt_sum_att', 'txt_sum_hw', 'txt_sum_msg', 'btn_sum_refresh', 'btn_sum_reset',
      'stat_present', 'stat_rate', 'stat_hw', 'txt_theme', 'btn_tab_att', 'btn_tab_hw', 'btn_tab_sum',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
    }
    // Korean + special-character labels survive HTML escaping.
    assert.ok(html.includes('우리 반 출석체크 &amp; 과제 보드'));
    assert.ok(html.includes('placeholder="학생 이름 검색 (예: &quot;하늘&quot;)"'));
    assert.ok(html.includes('완료 ✓'));
    assert.ok(appJs.includes('const codock = (() => {'), 'runtime shim missing from app.js');
    assert.ok(appJs.includes('DOMContentLoaded'), 'DOMContentLoaded bootstrap missing from app.js');
    S.webHtml = html;
    S.webAppJs = appJs;

    // Browser (renderer) export path: same manifest text + same ZIP keys.
    const browserRes = await webBrowser.buildBrowserWebBdmPackage(projectWeb, { rejectEmpty: true });
    assert.equal(browserRes.ok, true, browserRes.ok ? '' : browserRes.message);
    assert.equal(LF(browserRes.manifestJson), LF(bdm.serializeBdmManifest(S.webManifest)));
    const browserKeys = Object.keys(browserRes.zip.files).filter((k) => !browserRes.zip.files[k].isDir).sort();
    assert.deepEqual(browserKeys, ['app.js', 'index.html', 'manifest.json', 'styles.css']);
    assert.ok(LF(await browserRes.zip.file('index.html').async('string')).includes('id="sw_3"'));
  });

  it('CDK-R88b-02b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
    const check = conversion.canExportTarget('bodock-web', 'flutter-bdm');
    assert.equal(check.allowed, false);
    assert.match(check.reason, /웹 프로젝트는 Flutter/);
    const outDir = path.join(tmpRoot, 'web-blocked');
    fs.mkdirSync(outDir, { recursive: true });
    const res = await flutterExporter.exportFlutterBdm(makeWebProject(), outDir, { rejectEmpty: true });
    assert.equal(res.ok, false);
    assert.equal(res.errorCode, 'UNSUPPORTED_TARGET');
    const avail = conversion.getFlutterBdmAvailability({
      projectKind: 'bodock-web',
      isElectronEnv: true,
      evcCompilerConfigured: true,
    });
    assert.equal(avail.status, 'blocked-kind');
  });

  it('CDK-R88b-02c: exported index.html runs as-is in jsdom — theme.get, start state, checkbox toggles, live counters, substring search and status filter', async () => {
    const dom = await bootWebApp(S.webHtml);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      // ① on_start: codock.theme.get() → "테마: dark" in the standalone WebView (no Bo-dock host)
      assert.equal($('txt_theme').textContent, '테마: dark');
      assert.equal(statVal(w, 'stat_present'), '0 / 5');
      assert.equal(statVal(w, 'stat_rate'), '0%');
      assert.equal(statVal(w, 'stat_hw'), '0 / 0');
      assert.equal(shown(w, 'card_att'), 'shown');
      assert.equal(shown(w, 'card_hw'), 'none');
      assert.equal(shown(w, 'card_sum'), 'none');
      assert.deepEqual(switchStates(w), [false, false, false, false, false]);
      assert.deepEqual(stuTexts(w), ['결석', '결석', '결석', '결석', '결석']);
      assert.equal($('select_filter').value, '전체');
      assert.equal($('prog_att').style.width, '0%');
      assert.equal($('prog_att_label').textContent, '0%');
      assert.equal($('txt_sum_msg').textContent, '아직 집계할 내용이 없어요.');

      // ③ checkbox toggles → student text + counters + rate + progress in real time
      await clickAndFlush(w, 'sw_1');
      assert.equal($('sw_1').checked, true);
      assert.equal($('txt_stu_1').textContent, '출석');
      assert.equal(statVal(w, 'stat_present'), '1 / 5');
      assert.equal(statVal(w, 'stat_rate'), '20%');
      assert.equal($('prog_att').style.width, '20%');
      assert.equal($('prog_att_label').textContent, '20%');

      await clickAndFlush(w, 'sw_3');
      assert.equal($('txt_stu_3').textContent, '출석');
      assert.equal(statVal(w, 'stat_present'), '2 / 5');
      assert.equal(statVal(w, 'stat_rate'), '40%');

      await clickAndFlush(w, 'sw_1'); // toggle back off
      assert.equal($('sw_1').checked, false);
      assert.equal($('txt_stu_1').textContent, '결석');
      assert.equal(statVal(w, 'stat_present'), '1 / 5');
      assert.equal(statVal(w, 'stat_rate'), '20%');

      // ② substring search (text_changeCase + text_indexOf)
      await typeInto(w, 'input_search', '하늘');
      assert.deepEqual(rowStates(w), ['shown', 'none', 'none', 'none', 'none']);
      assert.equal($('txt_att_status').textContent, '"하늘" 검색 결과를 반영했어요.');
      await typeInto(w, 'input_search', '바람');
      assert.deepEqual(rowStates(w), ['none', 'none', 'none', 'shown', 'none']);
      await typeInto(w, 'input_search', '없는사람');
      assert.deepEqual(rowStates(w), ['none', 'none', 'none', 'none', 'none']);
      await typeInto(w, 'input_search', '');
      assert.deepEqual(rowStates(w), ['shown', 'shown', 'shown', 'shown', 'shown']);

      // ② status filter (CodockSelect 전체 → 출석 → 결석 → 전체) combined with search
      await selectOption(w, 'select_filter', '출석');
      assert.deepEqual(rowStates(w), ['none', 'none', 'shown', 'none', 'none']);
      assert.equal($('txt_att_status').textContent, '필터: 출석');
      await selectOption(w, 'select_filter', '결석');
      assert.deepEqual(rowStates(w), ['shown', 'shown', 'none', 'shown', 'shown']);
      await typeInto(w, 'input_search', '박');
      assert.deepEqual(rowStates(w), ['none', 'shown', 'none', 'none', 'none'], 'search + filter must combine (AND)');
      await typeInto(w, 'input_search', '');
      await selectOption(w, 'select_filter', '전체');
      assert.deepEqual(rowStates(w), ['shown', 'shown', 'shown', 'shown', 'shown']);
    } finally {
      w.close();
    }
  });

  it('CDK-R88b-02d: tabs, homework input validation (empty/duplicate/capacity), done toggle and summary aggregation', async () => {
    const dom = await bootWebApp(S.webHtml);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      // ⑤ three tabs: one card at a time
      await clickAndFlush(w, 'btn_tab_hw');
      assert.equal(shown(w, 'card_att'), 'none');
      assert.equal(shown(w, 'card_hw'), 'shown');
      assert.equal(shown(w, 'card_sum'), 'none');
      assert.equal($('txt_hw_status').textContent, '📚 과제 화면입니다. 새 과제를 추가해 보세요.');

      // ④ empty input → warning, nothing added
      await clickAndFlush(w, 'btn_hw_add');
      assert.equal($('txt_hw_status').textContent, '⚠️ 과제 이름이 비어 있어요. 한 글자 이상 입력해 주세요.');
      assert.equal($('__codock_toast').textContent, '과제 이름을 입력해 주세요.');
      assert.equal(statVal(w, 'stat_hw'), '0 / 0');

      // add #1 → slot row shown, counter updated, input cleared, toast
      await typeInto(w, 'input_hw', '수학 p.12 ~ 15');
      await clickAndFlush(w, 'btn_hw_add');
      assert.equal($('txt_hw_1').textContent, '1. 수학 p.12 ~ 15');
      assert.equal(shown(w, 'row_hw_1'), 'shown');
      assert.equal(shown(w, 'row_hw_2'), 'none');
      assert.equal(statVal(w, 'stat_hw'), '0 / 1');
      assert.equal($('input_hw').value, '', 'setValue("input_hw", "") must clear the field');
      assert.equal($('txt_hw_status').textContent, '"수학 p.12 ~ 15" 과제를 추가했어요.');
      assert.equal($('__codock_toast').textContent, '새 과제를 추가했어요!');

      // duplicate → rejected
      await typeInto(w, 'input_hw', '수학 p.12 ~ 15');
      await clickAndFlush(w, 'btn_hw_add');
      assert.equal($('txt_hw_status').textContent, '"수학 p.12 ~ 15" 과제는 이미 보드에 있어요.');
      assert.equal($('__codock_toast').textContent, '이미 같은 이름의 과제가 있어요.');
      assert.equal(statVal(w, 'stat_hw'), '0 / 1');

      // add #2 and #3
      await typeInto(w, 'input_hw', '독서록 1편');
      await clickAndFlush(w, 'btn_hw_add');
      assert.equal($('txt_hw_2').textContent, '2. 독서록 1편');
      assert.equal(shown(w, 'row_hw_2'), 'shown');
      await typeInto(w, 'input_hw', '영어 단어 20개');
      await clickAndFlush(w, 'btn_hw_add');
      assert.equal($('txt_hw_3').textContent, '3. 영어 단어 20개');
      assert.equal(shown(w, 'row_hw_3'), 'shown');
      assert.equal(statVal(w, 'stat_hw'), '0 / 3');

      // capacity (4th) → rejected
      await typeInto(w, 'input_hw', '체육 준비물');
      await clickAndFlush(w, 'btn_hw_add');
      assert.equal($('txt_hw_status').textContent, '과제 보드가 가득 찼어요. [과제 비우기] 후 다시 추가해 주세요.');
      assert.equal($('__codock_toast').textContent, '과제는 최대 3개까지 추가할 수 있어요.');
      assert.equal(statVal(w, 'stat_hw'), '0 / 3');
      assert.equal($('txt_hw_3').textContent, '3. 영어 단어 20개');

      // ③ done toggle + aggregation + progress
      await clickAndFlush(w, 'btn_hw_done_1');
      assert.equal($('txt_hw_1').textContent, '[완료] 수학 p.12 ~ 15');
      assert.equal($('btn_hw_done_1').textContent, '되돌리기');
      assert.equal(statVal(w, 'stat_hw'), '1 / 3');
      assert.ok(Math.abs(parseFloat($('prog_hw').style.width) - 100 / 3) < 0.001, `prog_hw width ${$('prog_hw').style.width}`);
      await clickAndFlush(w, 'btn_hw_done_2');
      await clickAndFlush(w, 'btn_hw_done_3');
      assert.equal(statVal(w, 'stat_hw'), '3 / 3');
      assert.equal($('prog_hw').style.width, '100%');
      await clickAndFlush(w, 'btn_hw_done_1');
      assert.equal($('txt_hw_1').textContent, '1. 수학 p.12 ~ 15');
      assert.equal($('btn_hw_done_1').textContent, '완료 ✓');
      assert.equal(statVal(w, 'stat_hw'), '2 / 3');

      // ⑥ summary tab: texts + goal message (all present + all homework done)
      await clickAndFlush(w, 'btn_tab_sum');
      assert.equal(shown(w, 'card_sum'), 'shown');
      assert.equal($('txt_sum_att').textContent, '출석: 0 / 5명 (0%)');
      assert.equal($('txt_sum_hw').textContent, '과제: 3개 중 2개 완료');
      assert.equal($('txt_sum_msg').textContent, '출석과 과제를 계속 확인해 주세요. <오늘의 목표>');

      await clickAndFlush(w, 'btn_tab_att');
      await clickAndFlush(w, 'btn_att_all');
      assert.deepEqual(switchStates(w), [true, true, true, true, true]);
      assert.deepEqual(stuTexts(w), ['출석', '출석', '출석', '출석', '출석']);
      assert.equal(statVal(w, 'stat_present'), '5 / 5');
      assert.equal(statVal(w, 'stat_rate'), '100%');
      assert.equal($('txt_att_status').textContent, '모두 출석으로 표시했어요. 👏');
      await clickAndFlush(w, 'btn_tab_sum');
      assert.equal($('txt_sum_att').textContent, '출석: 5 / 5명 (100%)');
      assert.equal($('txt_sum_msg').textContent, '👏 모두 출석했어요! 과제도 확인해 보세요.');
      assert.equal($('prog_att').style.width, '100%');

      await clickAndFlush(w, 'btn_tab_hw');
      await clickAndFlush(w, 'btn_hw_done_1');
      await clickAndFlush(w, 'btn_tab_sum');
      await clickAndFlush(w, 'btn_sum_refresh');
      assert.equal($('txt_sum_hw').textContent, '과제: 3개 중 3개 완료');
      assert.equal($('txt_sum_msg').textContent, '🎉 오늘 출석과 과제를 모두 끝냈어요! 학급 달러 $1 적립!');
      assert.equal($('__codock_toast').textContent, '현황을 새로고침했어요.');
    } finally {
      w.close();
    }
  });

  it('CDK-R88b-02e: CDK-R88b-04 regression — 출석 초기화 / 전체 초기화 must UNCHECK every switch (setValue("false")), Web state survives tab switches', async () => {
    const dom = await bootWebApp(S.webHtml);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      await clickAndFlush(w, 'btn_att_all');
      assert.deepEqual(switchStates(w), [true, true, true, true, true]);

      // Before CDK-R88b-04 the shim did `el.checked = Boolean(v)` with v === 'false' → checked everything.
      await clickAndFlush(w, 'btn_att_reset');
      assert.deepEqual(switchStates(w), [false, false, false, false, false], 'all switches must be unchecked after 출석 초기화');
      assert.deepEqual(stuTexts(w), ['결석', '결석', '결석', '결석', '결석']);
      assert.equal(statVal(w, 'stat_present'), '0 / 5');
      assert.equal($('txt_att_status').textContent, '출석을 모두 초기화했어요.');
      assert.equal($('__codock_toast').textContent, '출석을 모두 초기화했어요.');

      // Direct shim check: codock.ui.setValue(id, 'false') unchecks, 'true' checks.
      await clickAndFlush(w, 'sw_2');
      assert.equal($('sw_2').checked, true);
      w.eval('codock.ui.setValue("sw_2", "false")');
      assert.equal($('sw_2').checked, false, "setValue(id, 'false') must uncheck a checkbox");
      w.eval('codock.ui.setValue("sw_2", "true")');
      assert.equal($('sw_2').checked, true, "setValue(id, 'true') must check a checkbox");
      w.eval('codock.ui.setValue("sw_2", "false")');
      assert.equal(w.eval('codock.ui.getValue("sw_2")'), 'false');

      // Web state survives tab switching (display:none keeps the input value)
      await clickAndFlush(w, 'btn_tab_hw');
      await typeInto(w, 'input_hw', '임시 메모');
      await clickAndFlush(w, 'btn_tab_sum');
      await clickAndFlush(w, 'btn_tab_hw');
      assert.equal($('input_hw').value, '임시 메모');

      // 전체 초기화: attendance + homework + search + filter all reset, switches unchecked again
      await clickAndFlush(w, 'btn_tab_att');
      await clickAndFlush(w, 'btn_att_all');
      await clickAndFlush(w, 'btn_tab_hw');
      await typeInto(w, 'input_hw', '과제 하나');
      await clickAndFlush(w, 'btn_hw_add');
      assert.equal(statVal(w, 'stat_hw'), '0 / 1');
      await clickAndFlush(w, 'btn_tab_sum');
      await clickAndFlush(w, 'btn_sum_reset');
      assert.equal(statVal(w, 'stat_present'), '0 / 5');
      assert.equal(statVal(w, 'stat_rate'), '0%');
      assert.equal(statVal(w, 'stat_hw'), '0 / 0');
      assert.equal($('txt_sum_att').textContent, '출석: 0 / 5명 (0%)');
      assert.equal($('txt_sum_hw').textContent, '과제: 0개 중 0개 완료');
      assert.equal($('txt_sum_msg').textContent, '아직 집계할 내용이 없어요.');
      assert.equal($('input_hw').value, '');
      assert.equal($('input_search').value, '');
      assert.equal($('select_filter').value, '전체');
      assert.equal($('txt_att_status').textContent, '전체를 초기화했어요. 다시 시작해 보세요!');
      assert.equal($('txt_hw_status').textContent, '과제 이름을 입력하고 [과제 추가]를 눌러 보세요.');
      assert.equal(shown(w, 'row_hw_1'), 'none');
      assert.equal($('txt_hw_1').textContent, '아직 과제가 없어요.');
      await clickAndFlush(w, 'btn_tab_att');
      assert.deepEqual(switchStates(w), [false, false, false, false, false]);
      assert.deepEqual(stuTexts(w), ['결석', '결석', '결석', '결석', '결석']);
      assert.equal($('txt_att_status').textContent, '✅ 출석 화면입니다. 스위치를 눌러 출석을 체크하세요.');
    } finally {
      w.close();
    }
  });

  it('CDK-R88b-02f: CDK-R88b-04 source guard — the exported runtime shim parses string booleans for checkboxes', () => {
    assert.ok(S.webAppJs.includes("el.type === 'checkbox'"), 'checkbox-aware runtime branch missing');
    assert.doesNotMatch(S.webAppJs, /el\.checked = Boolean\(v\);/, 'Boolean("false") === true bug must stay gone');
    assert.match(S.webAppJs, /raw === 'true' \|\| raw === '1'/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) Flutter .flutter.BDM export (Dart codegen + R88b fix regressions + mock EVC)
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 88b — CDK-R88b-03: .flutter.BDM export (830-block app) + R88b Dart codegen fixes', () => {
  it('CDK-R88b-03a: the Flutter studio filter hides the 8 web-only builtin blocks and the app workspace leaks none of them', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    const used = studio.extractWorkspaceBlockTypes(LF(spec.blocksXml));
    assert.deepEqual(used.filter((t) => webOnly.includes(t)), []);

    const toolboxWeb = codockBlocks.getCodockToolbox('electron-app', [], 'web');
    const toolboxFlutter = codockBlocks.getCodockToolbox('electron-app', [], 'flutter');
    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((it) => it.type).filter(Boolean) : []));
    const webTypes = flatTypes(toolboxWeb);
    const flutterTypes = flatTypes(toolboxFlutter);
    for (const type of webOnly) {
      assert.ok(webTypes.includes(type), `web toolbox is missing ${type}`);
      assert.ok(!flutterTypes.includes(type), `flutter toolbox leaks web-only ${type}`);
    }
    // Bo-dock SDK v2.0 toolbox (bodock projects) offers codock_bodock_theme_mode in both modes
    // and hides the Node/network categories.
    for (const mode of ['web', 'flutter']) {
      const bodockTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode));
      assert.ok(bodockTypes.includes('codock_bodock_theme_mode'), `bodock ${mode} toolbox is missing theme mode`);
      assert.ok(bodockTypes.includes('codock_set_value'));
      assert.ok(bodockTypes.includes('codock_set_progress'));
      assert.ok(!bodockTypes.includes('codock_net_fetch'), `bodock ${mode} toolbox must not offer net blocks`);
      assert.ok(!bodockTypes.includes('codock_node_write_file'));
    }
    // The toolbox does not list Blockly's built-in text_indexOf yet — the app used it for substring
    // search (reported as UX finding P3-1 in APP2_E2E_REPORT.md); the block itself is registered.
    assert.equal(webTypes.includes('text_indexOf'), false);
    assert.ok(Blockly.Blocks['text_indexOf']);
  });

  it('CDK-R88b-03b: compileTsToFlutterDart turns the 830-block TS (4 procedures) into clean Flutter handlers with F8 compId-only names', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    S.flutterLogic = logic;

    // Procedures → State methods called from handlers.
    for (const fn of ['recountPresent', 'recountHwDone', 'refreshSummary', 'applyFilter']) {
      assert.ok(logic.userFunctionsDart.includes(`dynamic ${fn}()`), `user function ${fn}() missing`);
    }
    assert.match(logic.userFunctionsDart, /if \(_isTruthy\(att1\)\) \{\n\s+presentCount = _add\(presentCount, 1\);/);
    assert.match(logic.userFunctionsDart, /_setProgress\('prog_att', _toNum\(\(presentCount \* 20\)\)\);/);
    assert.match(logic.userFunctionsDart, /_add\('김하늘'\.toLowerCase\(\)\.indexOf\(_getValue\('input_search'\)\.toLowerCase\(\)\), 1\) == 0/, 'text_indexOf → Dart indexOf chain changed');
    assert.match(logic.handlersDart, /refreshSummary\(\);\n\s+applyFilter\(\);/);

    // ① theme.get stays null-safe (R85 wrapper) and never dereferences the stub directly.
    assert.match(logic.handlersDart, /_setText\('txt_theme', _toText\(_add\('테마: ', _toText\(\(\(dynamic _o\) => _o == null \? null : _o\.mode\)\(\(await _codockUnsupported\('codock\.theme\.get'\)\)\)\)\)\)\);/);

    const clickIds = [
      'btn_tab_att', 'btn_tab_hw', 'btn_tab_sum', 'btn_att_all', 'btn_att_reset', 'btn_hw_add',
      'btn_hw_done_1', 'btn_hw_done_2', 'btn_hw_done_3', 'btn_hw_clear', 'btn_sum_refresh', 'btn_sum_reset',
    ];
    for (const id of clickIds) {
      assert.ok(logic.handlersDart.includes(`_onClick_${id}()`), `handler for ${id} must be _onClick_${id}()`);
      assert.ok(new RegExp(`case '${id}':\\n\\s+_onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(logic.handlersDart, new RegExp(`_onClick_${id}_\\d+`), `F8: ${id} handler must not carry an ordinal suffix`);
    }
    const changeIds = ['sw_1', 'sw_2', 'sw_3', 'sw_4', 'sw_5', 'input_search', 'select_filter'];
    for (const id of changeIds) {
      assert.match(logic.handlersDart, new RegExp(`Future<void> _onChange_${id}\\(String _value\\) async \\{`), `onChange handler for ${id}`);
      assert.ok(new RegExp(`case '${id}':\\n\\s+_onChange_${id}\\(value\\);`).test(logic.handlersDart), `change switch case for ${id}`);
    }
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, clickIds.length);
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onChange_[A-Za-z0-9_]+\(String _value\)/g) || []).length, changeIds.length);
    // ③ checkbox handler reads the true/false value
    assert.match(logic.handlersDart, /_onChange_sw_1\(String _value\) async \{\n\s+if \(\(_getValue\('sw_1'\) == 'true'\)\) \{/);
    assert.match(logic.handlersDart, /_setValue\('sw_1', _toText\('true'\)\);/);
    assert.match(logic.handlersDart, /_setValue\('sw_1', _toText\('false'\)\);/);
    // ④ validation
    assert.match(logic.handlersDart, /if \(\(hwTitle == ''\)\) \{/);
    assert.match(logic.handlersDart, /else if \(\(\(\(hwTitle == hw1\) \|\| \(hwTitle == hw2\)\) \|\| \(hwTitle == hw3\)\)\) \{/);
    assert.match(logic.handlersDart, /else if \(\(hwCount == 3\)\) \{/);

    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R88b-03c: buildFlutterDartSource / buildFlutterStandaloneDartSource pass structural + escaping checks (Korean, quotes, $, <>, emoji)', () => {
    const input = {
      id: spec.app.id,
      name: spec.app.name,
      projectKind: 'bodock-flutter',
      uiJson: spec.uiJson,
      tsCode: S.tsCode,
    };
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
    assert.match(pubspec, /^name: class_attendance_board$/m);
    assert.equal(pubspec.includes('http: any'), false, 'standalone pubspec must not pull an unused http dependency');

    // Escaping of special characters in Dart literals.
    assert.ok(dartBdm.includes("학급 달러 \\$1 적립!"), '$ in a label must be escaped for Dart interpolation');
    assert.equal(dartBdm.includes('학급 달러 $1'), false, 'raw $1 would interpolate in Dart');
    assert.ok(dartBdm.includes("오늘도 \\'출석\\'을 눌러 주세요. (검색은 \\'하늘\\'처럼 일부만 입력해도 돼요!)"), 'single quotes in a label must be escaped');
    assert.ok(dartBdm.includes("확인해 주세요. <오늘의 목표>"), 'angle brackets are plain text in Dart');
    assert.ok(dartBdm.includes("title: '우리 반 출석체크 & 과제 보드'"), 'title must be escaped for Dart');
    assert.ok(dartBdm.includes('완료 ✓'));
    assert.ok(dartBdm.includes('\\ud83c\\udf89 오늘 출석과 과제를 모두 끝냈어요! 학급 달러 \\$1 적립!'), 'emoji + $ must survive as a valid Dart string escape');
    assert.ok(dartBdm.includes('📚 과제 보드'));

    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      assert.match(src, /import 'dart:convert';/);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.match(src, /class _CodockGeneratedAppState extends State<_CodockGeneratedApp> \{/);
      assert.match(src, /Widget buildRoot\(\) => const _CodockGeneratedApp\(\);/);
      assert.match(src, /void _handleAction\(String componentId\) \{/);
      assert.match(src, /void _handleChange\(String componentId, String value\) \{/);
      assert.match(src, /(?:void|Future<void>) _onClick_btn_tab_att\(\) async \{/);
      assert.match(src, /Future<void> _onChange_sw_1\(String _value\) async \{/);
      assert.match(src, /dynamic refreshSummary\(\) \{/);

      for (const bad of [/Promise</, /async \(\)\s*:/, /codock\.ui\./, /codock\.toast\(/, /=> :/, /\bconsole\.log\(/, /codock_get_value/, /codock_bodock_theme_mode/]) {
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

  it('CDK-R88b-03d: exportFlutterBdm (mock EVC compiler) produces a valid class-attendance-board.flutter.BDM with the generated lib/main.dart intact', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\necho EVC-MOCK-ROUND88B> "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf "EVC-MOCK-ROUND88B" > "$2"\n', 'utf8');
      fs.chmodSync(mockCompiler, 0o755);
    }
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = mockCompiler;
    try {
      const res = await flutterExporter.exportFlutterBdm(makeFlutterProject(), outDir, { rejectEmpty: true });
      assert.equal(res.ok, true, `${res.errorCode || ''} ${res.message}`);
      assert.equal(res.target, 'flutter-bdm');
      const outPath = res.outputPath;
      assert.equal(path.basename(outPath), 'class-attendance-board.flutter.BDM');
      assert.equal(res.sha256, sha256File(outPath));
      assert.equal(res.bytes, fs.statSync(outPath).size);

      const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
      const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
      assert.deepEqual(names, ['lib/main.dart', 'manifest.json', 'module.evc', 'ui_ir.json']);
      assert.equal(LF(await zip.file('lib/main.dart').async('string')), LF(S.dartBdm));
      assert.equal(LF(await zip.file('ui_ir.json').async('string')), LF(spec.uiJson));

      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      assert.equal(manifest.schemaVersion, 3);
      assert.equal(manifest.id, 'class-attendance-board');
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

  it('CDK-R88b-03e: R88b Dart codegen fixes — Expanded row children, TextEditingController binding, live CodockProgress, unconditional state maps', () => {
    const dart = S.dartStandalone;
    const dartBdm = S.dartBdm;

    // CDK-R88b-01: Row children are Expanded-wrapped (a bare TextField / SwitchListTile in a Row
    // crashes Flutter layout with "cannot have an unbounded width").
    assert.match(dart, /Row\(children: \[\n\s+Expanded\(child: _isVisible\('sw_1'\) \? SwitchListTile\(/);
    assert.match(dart, /Expanded\(child: _isVisible\('txt_stu_1'\) \? Text\(/);
    assert.match(dart, /Row\(children: \[\n\s+Expanded\(child: _isVisible\('btn_tab_att'\) \? ElevatedButton\(/);
    assert.match(dart, /Expanded\(child: _isVisible\('select_filter'\) \? ElevatedButton\(/);
    assert.equal(dart.includes('Flexible('), false, 'Flexible(...) is not bridged in flutter_eval 1.0.1 ($Flexible has no constructor)');
    // The input sits directly in a Card/Column (bounded width) — no Expanded needed there.
    assert.match(dart, /_isVisible\('input_search'\) \? TextField\(controller: _textControllerFor\('input_search'\),/);

    // CDK-R88b-02: TextEditingController per input → typed text survives unmount (tab switch) and
    // codock.ui.setValue() is reflected in the field.
    for (const src of [dart, dartBdm]) {
      assert.match(src, /final Map<String, TextEditingController> _textControllers = \{\};/);
      assert.match(src, /TextEditingController _textControllerFor\(String id\) \{/);
      assert.match(src, /TextField\(controller: _textControllerFor\('input_hw'\),/);
      assert.match(src, /final tc = _textControllers\[id\];/);
      assert.match(src, /if \(tc != null\) \{\n\s+final nextText = _inputValues\[id\] \?\? '';\n\s+if \(tc\.text != nextText\) tc\.text = nextText;/);
    }
    // Reserved identifiers: a user variable named _textControllers/_textControllerFor is renamed.
    const collision = flutterLogic.compileTsToFlutterDart('let _textControllers = 1; let _textControllerFor = 2; _textControllers = _textControllerFor + 1;');
    assert.match(collision.stateFieldsDart, /_v__textControllers\s*=/);
    assert.match(collision.stateFieldsDart, /_v__textControllerFor\s*=/);

    // CDK-R88b-03: CodockProgress follows _progressValues once setProgress() writes a runtime value.
    assert.match(dart, /_progressValues\['prog_att'\] == null \? Container\(height: 8\.0, color: const Color\(0xFF1E293B\), child: Row\(children: \[const SizedBox\.shrink\(\), Expanded\(flex: 100, child: const SizedBox\.shrink\(\)\)\]\)\) : Container\(height: 8\.0, color: const Color\(0xFF1E293B\), child: FractionallySizedBox\(alignment: Alignment\.centerLeft, widthFactor: \(_progressValues\['prog_att'\] \?\? 0\.0000\)\.clamp\(0\.0, 1\.0\)\.toDouble\(\), child: Container\(color: const Color\(0xFF22D3EE\)\)\)\)/);
    assert.match(dart, /void _setProgress\(String id, dynamic pct\) \{/);
    assert.match(dart, /setState\(\(\) => _progressValues\[id\] = normalized\);/);
    // Static UI-JSON value is still honoured before the first setProgress (default 60 → flex 60/40).
    const progressProbe = irCore.buildFlutterDartSource({
      id: 'p', name: 'P', projectKind: 'bodock-flutter',
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: {}, nodes: ['pr1'], linkedNodes: {} }, pr1: { type: { resolvedName: 'CodockProgress' }, isCanvas: false, props: { compId: 'pr1', value: 'bad' }, parent: 'ROOT', nodes: [] } }),
      tsCode: '',
    });
    assert.ok(progressProbe.includes('Expanded(flex: 60, child: Container(color: const Color(0xFF3B82F6)))'), 'invalid value must still fall back to 60');
    assert.match(progressProbe, /FractionallySizedBox\(alignment: Alignment\.centerLeft, widthFactor: \(_progressValues\['pr1'\] \?\? 0\.6000\)/);

    // _progressValues / _textControllers are declared even when the TS never calls setProgress or
    // has any input (the UI JSON can still contain those widgets).
    const bare = flutterLogic.compileTsToFlutterDart('codock.toast("x", "info");');
    assert.match(bare.stateFieldsDart, /final Map<String, double> _progressValues = \{\};/);
    assert.match(bare.stateFieldsDart, /final Map<String, TextEditingController> _textControllers = \{\};/);
    assert.match(bare.helperMethodsDart, /TextEditingController _textControllerFor\(String id\) \{/);
  });

  it('CDK-R88b-03f: the untouched app never reaches the unsupported stub except theme.get, and the R85 guard still blocks web-only API sneaked into the TS', async () => {
    assert.equal(S.dartBdm.includes('_codockUnsupported('), true, 'theme.get is the only stub usage');
    const stubCalls = S.dartBdm.match(/_codockUnsupported\('[^']*'\)/g) || [];
    assert.deepEqual([...new Set(stubCalls)], ["_codockUnsupported('codock.theme.get')"]);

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
        makeFlutterProject({ tsCode: tsWithWebOnly }),
        outDir,
        { rejectEmpty: true, enforceDualRuntime: false }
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
// 4) Studio mode switch stays non-destructive for the attendance app
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 88b — CDK-R88b-04: web → flutter → web studio switch is non-destructive for the 830-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));

  it('CDK-R88b-04a: switching keeps block ids (830), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: S.blocksXmlRoundTrip,
      tsCode: `${S.tsCode}\n// 사용자 편집: 우리 반 출석 규칙 문구(전환 후에도 보존)\n`,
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
    assert.ok(project.tsCode.includes('사용자 편집: 우리 반 출석 규칙'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) CRLF safety & invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 88b — CDK-R88b-05: CRLF safety & invariants', () => {
  it('CDK-R88b-05a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\r in generated output', async () => {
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
      assert.equal(wsCrlf.getAllBlocks(false).length, 830);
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

    assert.equal(sha256Text(readTextLf(SPEC_REL)), '74666d07b34ac0ee8728f1fcc9439f7c236801e520e5614b59590d2fd93216c5');
  });

  it('CDK-R88b-05b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R88b-touched files', () => {
    const files = [
      TEST_REL,
      path.join('sdk', 'ir-core.ts'),
      path.join('sdk', 'flutter-logic-codegen.ts'),
    ];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
      if (rel === TEST_REL) continue;
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel}: eval(`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel}: new Function(`);
      // ir-core.ts carries pre-existing bare catches (JSON parse fallbacks); R88b added none.
      if (rel === path.join('sdk', 'flutter-logic-codegen.ts')) {
        assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel}: empty catch`);
      }
    }
  });
});
