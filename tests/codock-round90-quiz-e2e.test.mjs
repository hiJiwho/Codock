// Round 90 — Track 51 「실시간 모둠 퀴즈 & 타이머 랭킹 보드」 real-app E2E (third real app after Round 86/88b)
//
// Pattern coverage that Round 86 (timer/scoreboard) and Round 88b (attendance/homework) did not exercise:
//   ① list blocks + nested for-loops + selection sort (ranking recompute) + Blockly lists_sort
//   ② multi-branch if/elseif/else (correct / wrong / timeout / streak bonus)
//   ③ result dialog card (visibility modal) + guidance toasts
//   ④ per-question countdown timer (codock_interval 1000ms + math_round progress)
//   ⑤ tie handling (공동 순위 / 공동 우승) and full reset
//   ⑥ special characters: quotes, $1, <> , &, emoji
//   ⑦ procedures with parameters + return values (procedures_defreturn/callreturn/ifreturn)
//
// Everything runs on Node 22 without a Flutter SDK or network (CI):
//   - Blocks: real Blockly 12 + src/logic/codockBlocks.ts
//   - Web:    exportWebBdm → .web.BDM → jsdom runtime interactions on the untouched index.html
//   - Flutter: compileTsToFlutterDart → buildFlutterDartSource / Standalone → mock-EVC exportFlutterBdm
//   - CDK-R90-01 regression guards: Blockly lists_sort → Dart `slice().sort(compare)` used to emit
//     `.slice()` (missing in Dart → NoSuchMethodError at runtime) and `String(a) > String(b)`
//     (no `>` on String in Dart → flutter analyze error). The Dart codegen now maps the sort to a
//     stable copy-sort helper `_sortList` and string relational compares to `_cmpStr(...)`.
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

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round90-group-quiz-ranking-board.spec.json');
const TEST_REL = path.join('tests', 'codock-round90-quiz-e2e.test.mjs');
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

// ── Fixture (Track 51 sample app #3: 「실시간 모둠 퀴즈 & 타이머 랭킹 보드」) ─────────────────────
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
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round90-e2e-'));
});

after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ── jsdom runtime helpers: the app's 1000ms setInterval callbacks are captured, never scheduled ──
async function bootWebApp(html) {
  const intervals = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__codockIntervals = intervals;
      window.__codockLoaded = false;
      window.setInterval = (fn, ms, ...args) => {
        intervals.push({ fn, ms: Number(ms), args });
        return intervals.length;
      };
      window.clearInterval = () => {};
      window.addEventListener('load', () => {
        window.__codockLoaded = true;
      });
    },
  });
  const deadline = Date.now() + 5000;
  while (!dom.window.__codockLoaded && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(dom.window.__codockLoaded, true, 'jsdom load event did not fire');
  return { dom, intervals };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function clickAndFlush(window, id) {
  const el = window.document.getElementById(id);
  assert.ok(el, `#${id} must exist in the exported index.html`);
  el.click();
  await flush();
}

async function selectOption(window, id, value) {
  const el = window.document.getElementById(id);
  assert.ok(el, `#${id} must exist in the exported index.html`);
  el.value = value;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush();
}

async function tickInterval(intervals, times = 1) {
  const target = intervals.find((iv) => iv.ms === 1000);
  assert.ok(target, 'the app must register a 1000ms setInterval');
  for (let i = 0; i < times; i += 1) {
    await target.fn(...target.args);
  }
  await flush();
}

const statVal = (window, id) =>
  window.document.getElementById(id)?.querySelector('.cd-stat-val')?.textContent;
const shown = (window, id) => (window.document.getElementById(id)?.style.display === 'none' ? 'none' : 'shown');
const toastText = (window) => window.document.getElementById('__codock_toast')?.textContent ?? '';
const rankTexts = (window) => [1, 2, 3, 4].map((i) => window.document.getElementById(`txt_rank_${i}`).textContent);

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app #3 spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 90 — CDK-R90-01: 1086-block group-quiz app spec & Blockly codegen', () => {
  it('CDK-R90-01a: the fixture is the 1086-block / 33-type / 44-component / 3-screen 「실시간 모둠 퀴즈 & 타이머 랭킹 보드」 app and both manifests validate', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'group-quiz-ranking-board');
    assert.equal(spec.app.category, 'education');
    assert.equal(spec.app.projectKind, 'bodock-web');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.equal(spec.screens.length, 3);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_quiz', 'card_rank', 'card_result']);
    assert.deepEqual(spec.screens.map((s) => s.visibleAtStart), [true, true, false]);
    assert.equal(spec.blockTypes.length, 33);
    assert.equal(compEntries.length, 44);

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 1086, 'the app fixture must keep its 1086 blocks');
    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    assert.equal(new Set(compEntries.map((c) => c.compId)).size, 44, 'compIds must be unique');

    const ws0 = newWorkspaceFromXml(blocksXml);
    const blocks = ws0.getAllBlocks(false);
    assert.equal(blocks.length, 1086, 'every XML block must load into the Blockly workspace');
    for (const type of spec.blockTypes) {
      assert.ok(Blockly.Blocks[type], `Blockly block definition missing: ${type}`);
    }
    for (const type of [
      'procedures_defnoreturn', 'procedures_callnoreturn',
      'procedures_defreturn', 'procedures_callreturn', 'procedures_ifreturn',
      'controls_for', 'controls_if', 'lists_create_with', 'lists_getIndex', 'lists_setIndex', 'lists_sort',
      'math_round', 'codock_interval', 'codock_bodock_theme_mode', 'codock_set_progress', 'codock_set_value',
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
      'btn_opt_1', 'btn_opt_4', 'btn_start', 'btn_pause', 'btn_reset', 'btn_restart', 'btn_result_close',
      'select_team', 'prog_time', 'txt_q', 'alert_status', 'txt_answer', 'txt_last',
      'txt_rank_1', 'txt_rank_4', 'txt_tie_note', 'txt_score_strip', 'txt_result_title', 'txt_result_detail',
      'card_quiz', 'card_rank', 'card_result', 'txt_theme', 'stat_q', 'stat_time', 'stat_correct', 'stat_streak',
    ]) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
    }
    for (const c of compEntries) {
      assert.ok(
        ['PageContainer', 'RowBox', 'ColumnBox', 'CardBox', 'CodockText', 'CodockButton', 'CodockSelect', 'CodockBadge', 'CodockStat', 'CodockProgress', 'CodockAlert'].includes(c.type),
        `unexpected component type ${c.type}`
      );
    }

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

  it('CDK-R90-01b: real Blockly loads the 1086-block XML (list loops + return-procedures), generates deterministic TS, and round-trips identically', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 1086);
      tsCode = generateTsFromWorkspace(ws);
    } finally {
      ws.dispose();
    }
    S.tsCode = tsCode;
    S.blockIds = blockIds;
    S.blockTypes = blockTypes;

    assert.equal(tsCode.includes('\r'), false, 'generated TS must not contain CR characters');
    assert.equal(tsCode.length, 16265, `generated TS length changed: ${tsCode.length}`);
    assert.equal(
      sha256Text(tsCode),
      'f5367b42fe59a5aa291086830f13a90a21826452bc20dbfa8c026892c7a8d4b1',
      'generated 1086-block TS is no longer byte-identical to the Track 51 baseline'
    );

    // ⑦ procedures with parameters + return values
    assert.match(tsCode, /function teamNameOf\(teamNo\) \{/);
    assert.match(tsCode, /function medalOf\(rankNo\) \{/);
    assert.match(tsCode, /function rankOf\(rankPos\) \{/);
    assert.match(tsCode, /function isTied\(tiePos\) \{/);
    assert.match(tsCode, /function rankLine\(rankNo\) \{/);
    assert.match(tsCode, /function recalcRanking\(\) \{/);
    assert.match(tsCode, /function submitAnswer\(\) \{/);
    assert.match(tsCode, /function finishQuiz\(\) \{/);
    assert.match(tsCode, /function resetAll\(\) \{/);
    assert.match(tsCode, /return \[medalOf\(rankCur\),' ',tieWord,rankCur,'위 · ',namesList\[\(rankNo - 1\)\],' — ',scoresList\[\(rankNo - 1\)\],'점'\]\.join\(''\);/);

    // ① list blocks + nested for-loops + selection sort + lists_sort
    assert.match(tsCode, /scoresList = \[s1, s2, s3, s4\];/);
    assert.match(tsCode, /namesList = \['1모둠 불꽃', '2모둠 번개', '3모둠 무지개', '4모둠 바다'\];/);
    assert.match(tsCode, /for \(i = 1; i <= 3; i\+\+\) \{\n\s+bestIdx = i;\n\s+var j_inc = 1;\n\s+if \(i > 4\) \{\n\s+j_inc = -j_inc;\n\s+\}\n\s+for \(j = i; j_inc >= 0 \? j <= 4 : j >= 4; j \+= j_inc\) \{/);
    assert.match(tsCode, /if \(scoresList\[\(j - 1\)\] > scoresList\[\(bestIdx - 1\)\]\) \{/);
    assert.match(tsCode, /scoresList\[\(i - 1\)\] = scoresList\[\(bestIdx - 1\)\];/);
    assert.match(tsCode, /namesList\[\(i - 1\)\] = namesList\[\(bestIdx - 1\)\];/);
    assert.match(tsCode, /function listsGetSortCompare\(type, direction\) \{/);
    assert.match(tsCode, /scoresList\.slice\(\)\.sort\(listsGetSortCompare\("NUMERIC", -1\)\)\[0\]/);

    // ② multi-branch judgement + streak bonus
    assert.match(tsCode, /if \(lastChoice == correctIdxOf\(qIndex\)\) \{/);
    assert.match(tsCode, /bonusNow = \(streak1 - 1\) \* 5;/);
    assert.match(tsCode, /if \(bonusNow > 10\) \{\n\s+bonusNow = 10;\n\s+\}/);
    assert.match(tsCode, /pointsNow = 10 \+ bonusNow;/);
    assert.match(tsCode, /s1 = s1 \+ pointsNow;/);

    // ④ per-question timer (1000ms interval + rounded progress)
    assert.match(tsCode, /setInterval\(async \(\): Promise<void> => \{\n\s+if \(running\) \{\n\s+timeLeft = timeLeft - 1;/);
    assert.match(tsCode, /codock\.ui\.setProgress\("prog_time", Number\(Math\.round\(\(timeLeft \* 100\) \/ timeLimit\)\)\);/);
    assert.match(tsCode, /\}, 1000\);/);

    // ③ result dialog + ⑥ special characters
    assert.match(tsCode, /codock\.ui\.setVisible\("card_result", true\);/);
    assert.match(tsCode, /상금 \$1 적립! 🎉/);
    assert.match(tsCode, /\[퀴즈 시작\]을 누르면 제한시간 15초 <타이머>가 시작돼요\./);
    assert.match(tsCode, /Q1\. \\'태양계\\'에서 가장 큰 행성은\?/);
    assert.match(tsCode, /Q2\. "3 × 4 \+ 5"의 값은\?/);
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
describe('Round 90 — CDK-R90-02: .web.BDM export (1086-block app) + jsdom runtime interactions', () => {
  it('CDK-R90-02a: transpile + exportWebBdm produce a valid group-quiz-ranking-board.web.BDM (ZIP 4 files, permissions theme+toast, auto-merge) and the browser path agrees', async () => {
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
    assert.equal(path.basename(outPath), 'group-quiz-ranking-board.web.BDM');
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 30000, `web BDM size ${res.bytes}`);

    const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'group-quiz-ranking-board');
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
      'card_quiz', 'card_rank', 'card_result', 'prog_time', 'txt_q', 'btn_opt_1', 'btn_opt_2', 'btn_opt_3', 'btn_opt_4',
      'select_team', 'btn_start', 'btn_pause', 'btn_reset', 'alert_status', 'txt_answer', 'txt_last',
      'txt_rank_1', 'txt_rank_2', 'txt_rank_3', 'txt_rank_4', 'txt_score_strip', 'txt_tie_note',
      'txt_result_title', 'txt_result_detail', 'btn_restart', 'btn_result_close',
      'stat_q', 'stat_time', 'stat_correct', 'stat_streak', 'txt_theme', 'txt_title',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
    }
    assert.ok(html.includes('실시간 모둠 퀴즈 &amp; 타이머 랭킹 보드'));
    assert.ok(html.includes('[퀴즈 시작]을 누르면 제한시간 15초 &lt;타이머&gt;가 시작돼요.'));
    assert.ok(html.includes('Q1. &#39;태양계&#39;에서 가장 큰 행성은?'));
    assert.ok(html.includes('🥇'));
    assert.ok(appJs.includes('Q2. "3 × 4 + 5"의 값은?'), 'Q2 double quotes survive in the transpiled app.js');
    assert.ok(appJs.includes('상금 $1 적립! 🎉'), '$1 text survives in the transpiled app.js');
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

  it('CDK-R90-02b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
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

  it('CDK-R90-02c: exported index.html runs as-is in jsdom — start state, guards, timer tick/pause/resume, correct/wrong answers and team select', async () => {
    const { dom, intervals } = await bootWebApp(S.webHtml);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      assert.equal($('txt_theme').textContent, '테마: dark');
      assert.equal(statVal(w, 'stat_q'), '1 / 3');
      assert.equal(statVal(w, 'stat_time'), '15초');
      assert.equal(statVal(w, 'stat_correct'), '0');
      assert.equal(statVal(w, 'stat_streak'), '0회');
      assert.equal($('txt_q').textContent, "Q1. '태양계'에서 가장 큰 행성은?");
      assert.deepEqual([1, 2, 3, 4].map((i) => $(`btn_opt_${i}`).textContent), ['A. 수성', 'B. 목성', 'C. 금성', 'D. 화성']);
      assert.equal(shown(w, 'card_quiz'), 'shown');
      assert.equal(shown(w, 'card_rank'), 'shown');
      assert.equal(shown(w, 'card_result'), 'none');
      assert.equal($('select_team').value, '1모둠 불꽃');
      assert.deepEqual(rankTexts(w), ['· 1모둠 불꽃 — 0점', '· 2모둠 번개 — 0점', '· 3모둠 무지개 — 0점', '· 4모둠 바다 — 0점']);
      assert.equal($('txt_score_strip').textContent, '점수 순: 0 · 0 · 0 · 0점');
      assert.equal($('txt_tie_note').textContent, '아직 점수가 없어요. [퀴즈 시작]을 누르고 정답을 골라 보세요!');
      assert.equal($('prog_time').style.width, '100%');
      assert.equal($('prog_time_label').textContent, '100%');
      assert.equal($('alert_status').textContent, '[퀴즈 시작]을 누르면 제한시간 15초 <타이머>가 시작돼요.');
      assert.equal($('txt_answer').textContent, '🔒 정답: 아직 공개 전 🤫');
      assert.equal($('txt_last').textContent, '직전 정답: 아직 없어요.');
      assert.equal(intervals.filter((iv) => iv.ms === 1000).length, 1, 'exactly one 1000ms interval expected');

      // 시작 전 가드
      await clickAndFlush(w, 'btn_opt_2');
      assert.equal(toastText(w), '먼저 [퀴즈 시작]을 눌러 주세요.');
      assert.equal($('alert_status').textContent, '▶ [퀴즈 시작]을 누른 뒤 정답을 골라 주세요.');
      assert.equal(statVal(w, 'stat_q'), '1 / 3');

      await clickAndFlush(w, 'btn_start');
      assert.equal($('alert_status').textContent, '⏱️ 타이머가 시작됐어요! 선택한 모둠의 정답 보기를 눌러 주세요.');
      assert.equal(toastText(w), '⏱️ 타이머 시작! 제한시간 15초');
      await tickInterval(intervals, 1);
      assert.equal(statVal(w, 'stat_time'), '14초');
      assert.equal($('prog_time').style.width, '93%');
      assert.equal($('prog_time_label').textContent, '93%');

      // 일시정지 → 유지 → 가드 → 재개
      await clickAndFlush(w, 'btn_pause');
      assert.equal($('btn_pause').textContent, '▶ 계속하기');
      assert.equal(toastText(w), '타이머를 일시정지했어요.');
      await tickInterval(intervals, 3);
      assert.equal(statVal(w, 'stat_time'), '14초', 'paused timer must not count down');
      await clickAndFlush(w, 'btn_opt_2');
      assert.equal(toastText(w), '⏸ 일시정지 중이에요. [계속하기]를 누른 뒤 골라 주세요.');
      assert.equal(statVal(w, 'stat_q'), '1 / 3');
      await clickAndFlush(w, 'btn_pause');
      assert.equal($('btn_pause').textContent, '⏸ 일시정지');
      assert.equal(toastText(w), '타이머를 다시 시작했어요!');
      await tickInterval(intervals, 1);
      assert.equal(statVal(w, 'stat_time'), '13초');
      assert.equal($('prog_time').style.width, '87%');
      await clickAndFlush(w, 'btn_start');
      assert.equal(toastText(w), '이미 타이머가 돌고 있어요!');

      // Q1 정답 (1모둠)
      await clickAndFlush(w, 'btn_opt_2');
      assert.equal(toastText(w), '🎉 정답! 1모둠 불꽃 +10점');
      assert.equal(statVal(w, 'stat_correct'), '1');
      assert.equal(statVal(w, 'stat_streak'), '1회');
      assert.equal($('txt_last').textContent, '직전 문제: B. 목성 — 1모둠 불꽃 정답! +10점');
      assert.equal(statVal(w, 'stat_q'), '2 / 3');
      assert.equal(statVal(w, 'stat_time'), '15초');
      assert.equal($('prog_time').style.width, '100%');
      assert.equal($('alert_status').textContent, '▶ 2번 문제! 제한시간 15초가 다시 시작됐어요.');
      assert.equal($('txt_q').textContent, 'Q2. "3 × 4 + 5"의 값은?');
      assert.equal($('btn_opt_3').textContent, 'C. 17');
      assert.equal($('txt_answer').textContent, '🔒 정답: 아직 공개 전 🤫');
      assert.deepEqual(rankTexts(w), [
        '🥇 1위 · 1모둠 불꽃 — 10점',
        '🥈 공동 2위 · 2모둠 번개 — 0점',
        '🥈 공동 2위 · 3모둠 무지개 — 0점',
        '🥈 공동 2위 · 4모둠 바다 — 0점',
      ]);
      assert.equal($('txt_score_strip').textContent, '점수 순: 10 · 0 · 0 · 0점');
      assert.equal($('txt_tie_note').textContent, '동점인 모둠은 같은 순위로 표시돼요. (현재 단독 1위: 1모둠 불꽃)');

      // Q2 오답 → 연속 초기화 → Q3
      await tickInterval(intervals, 1);
      assert.equal(statVal(w, 'stat_time'), '14초');
      await clickAndFlush(w, 'btn_opt_1');
      assert.equal(toastText(w), '❌ 오답! 정답은 C. 17이에요.');
      assert.equal(statVal(w, 'stat_streak'), '0회');
      assert.equal(statVal(w, 'stat_q'), '3 / 3');
      assert.equal($('txt_q').textContent, 'Q3. 다음 중 대한민국의 수도는?');
      assert.equal($('btn_opt_4').textContent, 'D. 서울');
      assert.equal($('txt_last').textContent, '직전 문제: C. 17 — 1모둠 불꽃 오답 ❌');
      assert.equal($('alert_status').textContent, '▶ 3번 문제! 제한시간 15초가 다시 시작됐어요.');

      // 모둠 선택 (select_team)
      await selectOption(w, 'select_team', '2모둠 번개');
      assert.equal($('alert_status').textContent, '🙋 2모둠 번개 차례예요! 정답 보기를 눌러 주세요.');
      assert.equal(toastText(w), '2모둠 번개 차례! (연속 정답 0회)');
      assert.equal(statVal(w, 'stat_streak'), '0회');
    } finally {
      w.close();
    }
  });

  it('CDK-R90-02d: timeout → result dialog (winner/close), finished guards, reset, streak bonus round and tie (공동 우승) round', async () => {
    const { dom, intervals } = await bootWebApp(S.webHtml);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      // ── 라운드 1: Q1 정답 → Q2 오답 → Q3 시간 초과 ──
      await clickAndFlush(w, 'btn_start');
      await clickAndFlush(w, 'btn_opt_2'); // Q1 정답 1모둠 +10
      await clickAndFlush(w, 'btn_opt_1'); // Q2 오답 → Q3
      await selectOption(w, 'select_team', '2모둠 번개');
      await tickInterval(intervals, 15);
      assert.equal(statVal(w, 'stat_time'), '0초');
      assert.equal($('prog_time').style.width, '0%');
      assert.equal($('alert_status').textContent, '⏰ 시간 초과! 정답은 D. 서울이에요.');
      assert.equal($('txt_last').textContent, '직전 문제: D. 서울 — 시간 초과 ⏰');
      assert.equal($('txt_answer').textContent, '정답: D. 서울 ⏰');
      assert.equal(shown(w, 'card_result'), 'shown');
      assert.equal(shown(w, 'card_quiz'), 'none');
      assert.equal(shown(w, 'card_rank'), 'none');
      assert.equal($('txt_result_title').textContent, '🏆 우승: 1모둠 불꽃 — 10점');
      assert.equal($('txt_result_detail').textContent, '정답 1 · 오답 1 · 시간 초과 1 | 최고 연속 정답 1회 🔥');
      assert.equal(toastText(w), '🏁 퀴즈 종료! 우승한 모둠에 상금 $1 적립! 🎉');
      await tickInterval(intervals, 3);
      assert.equal(statVal(w, 'stat_time'), '0초', 'after finish the run flag is off');
      assert.equal($('txt_result_title').textContent, '🏆 우승: 1모둠 불꽃 — 10점');
      await clickAndFlush(w, 'btn_start');
      assert.equal(toastText(w), '이미 끝난 퀴즈예요. [다시 시작]을 눌러 주세요.');
      await clickAndFlush(w, 'btn_opt_4');
      assert.equal(toastText(w), '이미 끝난 퀴즈예요. [다시 시작]을 눌러 주세요.');
      await clickAndFlush(w, 'btn_result_close');
      assert.equal(shown(w, 'card_result'), 'none');
      assert.equal(shown(w, 'card_quiz'), 'shown');
      assert.equal(shown(w, 'card_rank'), 'shown');
      assert.equal(toastText(w), '결과 창을 닫았어요. [🔄 전체 리셋]으로 새 퀴즈를 시작할 수 있어요.');
      await clickAndFlush(w, 'btn_reset');
      assert.equal(toastText(w), '모든 점수와 기록을 초기화했어요. 새 퀴즈를 시작해 보세요!');
      assert.equal(statVal(w, 'stat_q'), '1 / 3');
      assert.equal(statVal(w, 'stat_time'), '15초');
      assert.equal(statVal(w, 'stat_correct'), '0');
      assert.equal($('txt_q').textContent, "Q1. '태양계'에서 가장 큰 행성은?");
      assert.equal($('select_team').value, '1모둠 불꽃');
      assert.equal(shown(w, 'card_result'), 'none');
      assert.equal($('txt_rank_1').textContent, '· 1모둠 불꽃 — 0점');
      assert.equal($('txt_last').textContent, '직전 정답: 아직 없어요.');
      assert.equal($('alert_status').textContent, '[퀴즈 시작]을 누르면 제한시간 15초 <타이머>가 시작돼요.');

      // ── 라운드 2: 연속 정답 보너스 (1모둠 2연속 → +15점, s1=25) + 3모둠 +10 ──
      await clickAndFlush(w, 'btn_start');
      await clickAndFlush(w, 'btn_opt_2'); // Q1 +10 → s1=10, streak1=1
      await clickAndFlush(w, 'btn_opt_3'); // Q2 +15 → s1=25, streak1=2
      assert.equal(toastText(w), '🔥 연속 정답 보너스! 1모둠 불꽃 +15점');
      assert.equal($('txt_last').textContent, '직전 문제: C. 17 — 1모둠 불꽃 정답! +15점');
      assert.equal(statVal(w, 'stat_streak'), '2회');
      assert.equal(statVal(w, 'stat_correct'), '2');
      assert.equal($('txt_rank_1').textContent, '🥇 1위 · 1모둠 불꽃 — 25점');
      assert.equal($('txt_score_strip').textContent, '점수 순: 25 · 0 · 0 · 0점');
      assert.equal($('alert_status').textContent, '▶ 3번 문제! 제한시간 15초가 다시 시작됐어요.');
      await selectOption(w, 'select_team', '3모둠 무지개');
      assert.equal(toastText(w), '3모둠 무지개 차례! (연속 정답 0회)');
      assert.equal(statVal(w, 'stat_streak'), '0회');
      await clickAndFlush(w, 'btn_opt_4'); // Q3 3모둠 정답 +10 → s3=10 → 종료
      assert.equal(shown(w, 'card_result'), 'shown');
      assert.equal($('txt_result_title').textContent, '🏆 우승: 1모둠 불꽃 — 25점');
      assert.equal($('txt_result_detail').textContent, '정답 3 · 오답 0 · 시간 초과 0 | 최고 연속 정답 2회 🔥');
      assert.deepEqual(rankTexts(w), [
        '🥇 1위 · 1모둠 불꽃 — 25점',
        '🥈 2위 · 3모둠 무지개 — 10점',
        '🥉 공동 3위 · 2모둠 번개 — 0점',
        '🥉 공동 3위 · 4모둠 바다 — 0점',
      ]);
      assert.equal($('txt_score_strip').textContent, '점수 순: 25 · 10 · 0 · 0점');
      assert.equal($('txt_tie_note').textContent, '동점인 모둠은 같은 순위로 표시돼요. (현재 단독 1위: 1모둠 불꽃)');
      await clickAndFlush(w, 'btn_restart');
      assert.equal(shown(w, 'card_result'), 'none');
      assert.equal(shown(w, 'card_quiz'), 'shown');
      assert.equal(shown(w, 'card_rank'), 'shown');
      assert.equal(statVal(w, 'stat_correct'), '0');
      assert.equal(statVal(w, 'stat_q'), '1 / 3');
      assert.equal($('select_team').value, '1모둠 불꽃');
      assert.equal(toastText(w), '모든 점수와 기록을 초기화했어요. 새 퀴즈를 시작해 보세요!');

      // ── 라운드 3: 동점 처리 (1모둠 · 2모둠 10점 공동 우승) ──
      await clickAndFlush(w, 'btn_start');
      await clickAndFlush(w, 'btn_opt_2'); // Q1 1모둠 +10
      await clickAndFlush(w, 'btn_opt_1'); // Q2 1모둠 오답 → streak1=0 → Q3
      await selectOption(w, 'select_team', '2모둠 번개');
      await clickAndFlush(w, 'btn_opt_4'); // Q3 2모둠 +10 → s2=10
      assert.equal($('txt_result_title').textContent, '🏆 공동 우승! 1모둠 불꽃, 2모둠 번개 — 10점');
      assert.equal($('txt_result_detail').textContent, '정답 2 · 오답 1 · 시간 초과 0 | 최고 연속 정답 1회 🔥');
      assert.deepEqual(rankTexts(w), [
        '🥇 공동 1위 · 1모둠 불꽃 — 10점',
        '🥇 공동 1위 · 2모둠 번개 — 10점',
        '🥉 공동 3위 · 3모둠 무지개 — 0점',
        '🥉 공동 3위 · 4모둠 바다 — 0점',
      ]);
      assert.equal($('txt_tie_note').textContent, '🤝 공동 1위 2개 모둠! 동점은 같은 순위로 표시돼요.');
      assert.equal($('txt_score_strip').textContent, '점수 순: 10 · 10 · 0 · 0점');
      assert.equal(toastText(w), '🏁 퀴즈 종료! 우승한 모둠에 상금 $1 적립! 🎉');
      await clickAndFlush(w, 'btn_restart');
      assert.equal(shown(w, 'card_result'), 'none');
      assert.equal(shown(w, 'card_quiz'), 'shown');
      assert.equal(shown(w, 'card_rank'), 'shown');
      assert.equal(statVal(w, 'stat_q'), '1 / 3');
      assert.equal(statVal(w, 'stat_time'), '15초');
      assert.equal(statVal(w, 'stat_correct'), '0');
      assert.equal(statVal(w, 'stat_streak'), '0회');
      assert.equal($('txt_rank_1').textContent, '· 1모둠 불꽃 — 0점');
      assert.equal($('txt_tie_note').textContent, '아직 점수가 없어요. [퀴즈 시작]을 누르고 정답을 골라 보세요!');
      assert.equal($('alert_status').textContent, '[퀴즈 시작]을 누르면 제한시간 15초 <타이머>가 시작돼요.');
    } finally {
      w.close();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) Flutter .flutter.BDM export + CDK-R90-01 Dart codegen fixes
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 90 — CDK-R90-03: .flutter.BDM export (1086-block app) + CDK-R90-01 Dart codegen fixes', () => {
  it('CDK-R90-03a: the app uses no web-only block, and the toolbox gap for list blocks is documented (blocks_sort registered but not in toolbox)', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    const used = studio.extractWorkspaceBlockTypes(LF(spec.blocksXml));
    assert.deepEqual(used.filter((t) => webOnly.includes(t)), []);

    const flatTypes = (tb) =>
      tb.contents.flatMap((c) => (Array.isArray(c.contents) ? c.contents.map((it) => it.type).filter(Boolean) : []));
    for (const mode of ['web', 'flutter']) {
      const bodockTypes = flatTypes(codockBlocks.getCodockToolbox('bodock-web', [], mode));
      assert.ok(bodockTypes.includes('codock_bodock_theme_mode'), `bodock ${mode} toolbox is missing theme mode`);
      assert.ok(bodockTypes.includes('codock_set_value'));
      assert.ok(bodockTypes.includes('codock_set_progress'));
      assert.ok(bodockTypes.includes('codock_interval'));
      assert.ok(!bodockTypes.includes('codock_net_fetch'));
      assert.ok(!bodockTypes.includes('codock_node_write_file'));
      // UX gap (reported as U1): Blockly's built-in lists_sort / lists_setIndex are registered and
      // generate both TS and Dart, but the Codock toolbox "텍스트 · 리스트" category does not list them.
      assert.equal(bodockTypes.includes('lists_sort'), false);
      assert.equal(bodockTypes.includes('lists_setIndex'), false);
      assert.equal(bodockTypes.includes('lists_getIndex'), true);
      assert.ok(Blockly.Blocks['lists_sort']);
      assert.ok(Blockly.Blocks['lists_setIndex']);
    }
  });

  it('CDK-R90-03b: compileTsToFlutterDart turns the 1086-block TS (8 return-procedures + 8 void procedures) into clean Flutter handlers with F8 compId-only names', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    S.flutterLogic = logic;

    for (const fn of ['teamNameOf', 'medalOf', 'answerOf', 'correctIdxOf', 'streakOf', 'rankOf', 'isTied', 'rankLine']) {
      assert.ok(new RegExp(`dynamic ${fn}\\(dynamic \\w+\\) \\{`).test(logic.userFunctionsDart), `user function ${fn}(arg) missing`);
    }
    for (const fn of ['updateQuestion', 'refreshStats', 'recalcRanking', 'finishQuiz', 'nextQuestion', 'handleTimeout', 'submitAnswer', 'resetAll']) {
      assert.ok(logic.userFunctionsDart.includes(`dynamic ${fn}() {`), `user function ${fn}() missing`);
    }
    // nested control structures + 1-based list indexing
    assert.match(logic.userFunctionsDart, /for \(i = 1; \(i <= 3\); i\+\+\) \{\n\s+bestIdx = i;\n\s+dynamic j_inc = 1;\n\s+if \(\(i > 4\)\) \{/);
    assert.match(logic.userFunctionsDart, /for \(j = i; _isTruthy\(\(\(j_inc >= 0\) \? \(j <= 4\) : \(j >= 4\)\)\); j = _add\(j, j_inc\)\) \{/);
    assert.match(logic.userFunctionsDart, /scoresList\[\(i - 1\)\] = scoresList\[\(bestIdx - 1\)\];/);
    assert.match(logic.userFunctionsDart, /namesList\[\(bestIdx - 1\)\] = tmpName;/);
    assert.match(logic.userFunctionsDart, /if \(\(lastChoice == correctIdxOf\(qIndex\)\)\) \{/);
    assert.match(logic.userFunctionsDart, /bonusNow = \(\(streak1 - 1\) \* 5\);/);

    const clickIds = ['btn_start', 'btn_pause', 'btn_reset', 'btn_restart', 'btn_result_close', 'btn_opt_1', 'btn_opt_2', 'btn_opt_3', 'btn_opt_4'];
    for (const id of clickIds) {
      assert.ok(logic.handlersDart.includes(`_onClick_${id}()`), `handler for ${id} must be _onClick_${id}()`);
      assert.ok(new RegExp(`case '${id}':\\n\\s+_onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(logic.handlersDart, new RegExp(`_onClick_${id}_\\d+`), `F8: ${id} handler must not carry an ordinal suffix`);
    }
    assert.match(logic.handlersDart, /Future<void> _onChange_select_team\(String _value\) async \{/);
    assert.ok(/case 'select_team':\n\s+_onChange_select_team\(value\);/.test(logic.handlersDart));
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, clickIds.length);
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onChange_[A-Za-z0-9_]+\(String _value\)/g) || []).length, 1);

    // theme.get stays null-safe (R85 wrapper)
    assert.match(logic.handlersDart, /Future<void> _onStart\(\) async \{/);
    assert.match(logic.handlersDart, /_setText\('txt_theme', _toText\(_add\('테마: ', _toText\(\(\(dynamic _o\) => _o == null \? null : _o\.mode\)\(\(await _codockUnsupported\('codock\.theme\.get'\)\)\)\)\)\)\);/);

    // 1000ms interval is compiled to _startInterval in initState
    assert.match(logic.lifecycleDart, /_startInterval\(1000, \(_\) async \{/);

    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R90-01 regression guards: lists_sort → stable _sortList helper (no .slice(), no void List.sort value use) and String relational compares → _cmpStr', () => {
    const logic = S.flutterLogic;
    const funcs = logic.userFunctionsDart;
    const helpers = logic.helperMethodsDart;

    // Blockly lists_sort emits: list.slice().sort(listsGetSortCompare("NUMERIC", -1))
    // → Dart: _sortList(list, listsGetSortCompare('NUMERIC', (-1))) (no Array.slice, returns sorted copy)
    assert.ok(funcs.includes("_sortList(scoresList, listsGetSortCompare('NUMERIC', (-1)))[0]"), 'lists_sort must compile to _sortList');
    assert.equal(funcs.includes('.slice('), false, 'Dart has no Array.prototype.slice');
    assert.equal(funcs.includes('.sort('), false, 'Dart List.sort returns void — must not be used as a value');
    assert.match(helpers, /dynamic _sortList\(dynamic list, dynamic compare\) \{/);
    assert.match(helpers, /while \(j >= 0 && _toNum\(compare\(out\[j\], item\)\) > 0\) \{\n\s+out\[j \+ 1\] = out\[j\];\n\s+j--;\n\s+\}\n\s+out\[j \+ 1\] = item;/);
    assert.match(helpers, /final out = <dynamic>\[\];/, 'the sort must work on a copy (JS slice().sort() leaves the source untouched)');

    // JS `String(a) > String(b)` has no Dart operator on String → _cmpStr (code-unit order)
    assert.ok(funcs.includes("return ((_cmpStr(_toText(a), _toText(b)) > 0) ? 1 : (-1));"), 'TEXT compare must use _cmpStr');
    assert.ok(funcs.includes("return ((_cmpStr(_toText(a).toLowerCase(), _toText(b).toLowerCase()) > 0) ? 1 : (-1));"), 'IGNORE_CASE compare must use _cmpStr');
    assert.equal(/_toText\(a\) > _toText\(b\)/.test(funcs), false, 'raw String > String leaks into Dart');
    assert.match(helpers, /int _cmpStr\(dynamic a, dynamic b\) \{\n\s+final sa = _toText\(a\);\n\s+final sb = _toText\(b\);\n\s+if \(sa == sb\) return 0;\n\s+return sa\.compareTo\(sb\) > 0 \? 1 : -1;\n\s+\}/);

    // Numeric compares are untouched (no _cmpStr spam) — only the 2 string branches use it.
    assert.equal((funcs.match(/_cmpStr\(/g) || []).length, 2);
    // NUMERIC compare stays Number(a) - Number(b)
    assert.ok(funcs.includes("return (_toNum(a) - _toNum(b));"));

    // Helpers are only emitted when used → existing generated Dart snapshots stay unchanged.
    const bare = flutterLogic.compileTsToFlutterDart('codock.ui.setText("t", String(1 + 2));');
    assert.equal(bare.helperMethodsDart.includes('_sortList'), false);
    assert.equal(bare.helperMethodsDart.includes('_cmpStr'), false);
    assert.equal(bare.helperMethodsDart.includes('_toNum'), false);

    const numericCmp = flutterLogic.compileTsToFlutterDart('let a = 1; let b = 2; if (a > b) { a = b; }');
    assert.equal(numericCmp.helperMethodsDart.includes('_cmpStr'), false);

    const strLitCmp = flutterLogic.compileTsToFlutterDart("let c = 'z'; c = ('x' > 'y' ? 'x' : 'y');");
    assert.match(strLitCmp.handlersDart, /_cmpStr\('x', 'y'\) > 0/);
    assert.ok(strLitCmp.helperMethodsDart.includes('int _cmpStr(dynamic a, dynamic b)'));
    assert.equal(strLitCmp.handlersDart.includes("('x' > 'y')"), false, 'raw String > String must not be emitted');

    const strCallCmp = flutterLogic.compileTsToFlutterDart("let a = 'x'; let b = 'y'; if (String(a).toLowerCase() > String(b)) { a = b; }");
    assert.ok(strCallCmp.helperMethodsDart.includes('int _cmpStr(dynamic a, dynamic b)'));
    assert.match(strCallCmp.handlersDart, /_cmpStr\(_toText\(a\)\.toLowerCase\(\), _toText\(b\)\) > 0/);
  });

  it('CDK-R90-03c: buildFlutterDartSource / buildFlutterStandaloneDartSource pass structural + escaping checks (Korean, quotes, $, <>, emoji)', () => {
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
    assert.match(pubspec, /^name: group_quiz_ranking_board$/m);
    assert.equal(pubspec.includes('http: any'), false, 'standalone pubspec must not pull an unused http dependency');

    // Escaping of special characters in Dart literals.
    assert.ok(dartBdm.includes('상금 \\$1 적립!'), '$ in a label must be escaped for Dart interpolation');
    assert.equal(dartBdm.includes('상금 $1'), false, 'raw $1 would interpolate in Dart');
    assert.ok(dartBdm.includes("Q1. \\'태양계\\'에서 가장 큰 행성은?"), 'single quotes in a label must be escaped');
    assert.ok(dartBdm.includes('Q2. "3 × 4 + 5"의 값은?'), 'double quotes are plain inside a Dart single-quoted literal');
    assert.ok(dartBdm.includes("'Q2. \"3 × 4 + 5\"의 값은?'") || dartBdm.includes('Q2. "3 × 4 + 5"의 값은?'));
    assert.ok(dartBdm.includes('제한시간 15초 <타이머>가 시작돼요.'), 'angle brackets are plain text in Dart');
    assert.ok(dartBdm.includes("title: '실시간 모둠 퀴즈 & 타이머 랭킹 보드'"), 'title must be escaped for Dart');
    assert.ok(dartBdm.includes('\\ud83e\\udd47'), '🥇 must survive as a valid Dart string escape');
    assert.ok(dartBdm.includes('\\ud83c\\udfc1 퀴즈 종료! 우승한 모둠에 상금 \\$1 적립! \\ud83c\\udf89'), 'emoji + $ must survive as a valid Dart string escape');
    assert.ok(dartBdm.includes('🥉 공동 3위') || dartBdm.includes('\\ud83e\\udd49'));

    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      assert.match(src, /import 'dart:convert';/);
      assert.match(src, /import 'dart:async';/);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.match(src, /class _CodockGeneratedAppState extends State<_CodockGeneratedApp> \{/);
      assert.match(src, /Widget buildRoot\(\) => const _CodockGeneratedApp\(\);/);
      assert.match(src, /void _handleAction\(String componentId\) \{/);
      assert.match(src, /void _handleChange\(String componentId, String value\) \{/);
      assert.match(src, /Future<void> _onClick_btn_opt_1\(\) async \{/);
      assert.match(src, /Future<void> _onChange_select_team\(String _value\) async \{/);
      assert.match(src, /dynamic rankOf\(dynamic rankPos\) \{/);
      assert.match(src, /int _cmpStr\(dynamic a, dynamic b\) \{/);
      assert.match(src, /dynamic _sortList\(dynamic list, dynamic compare\) \{/);
      assert.equal(src.includes('.slice('), false, `${label}: Dart has no Array.slice()`);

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

  it('CDK-R90-03d: exportFlutterBdm (mock EVC compiler) produces a valid group-quiz-ranking-board.flutter.BDM with the generated lib/main.dart intact', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\necho EVC-MOCK-ROUND90> "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf "EVC-MOCK-ROUND90" > "$2"\n', 'utf8');
      fs.chmodSync(mockCompiler, 0o755);
    }
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = mockCompiler;
    try {
      const res = await flutterExporter.exportFlutterBdm(makeFlutterProject(), outDir, { rejectEmpty: true });
      assert.equal(res.ok, true, `${res.errorCode || ''} ${res.message}`);
      assert.equal(res.target, 'flutter-bdm');
      const outPath = res.outputPath;
      assert.equal(path.basename(outPath), 'group-quiz-ranking-board.flutter.BDM');
      assert.equal(res.sha256, sha256File(outPath));
      assert.equal(res.bytes, fs.statSync(outPath).size);

      const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
      const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
      assert.deepEqual(names, ['lib/main.dart', 'manifest.json', 'module.evc', 'ui_ir.json']);
      assert.equal(LF(await zip.file('lib/main.dart').async('string')), LF(S.dartBdm));
      assert.equal(LF(await zip.file('ui_ir.json').async('string')), LF(spec.uiJson));

      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      assert.equal(manifest.schemaVersion, 3);
      assert.equal(manifest.id, 'group-quiz-ranking-board');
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

  it('CDK-R90-03e: the untouched app never reaches the unsupported stub except theme.get, and the R85 guard still blocks web-only API sneaked into the TS', async () => {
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
// 4) Studio mode switch stays non-destructive for the quiz app
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 90 — CDK-R90-04: web → flutter → web studio switch is non-destructive for the 1086-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));

  it('CDK-R90-04a: switching keeps block ids (1086), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: S.blocksXmlRoundTrip,
      tsCode: `${S.tsCode}\n// 사용자 편집: 모둠 퀴즈 점수 규칙 문구(전환 후에도 보존)\n`,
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
    assert.ok(project.tsCode.includes('사용자 편집: 모둠 퀴즈 점수 규칙'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) CRLF safety & invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 90 — CDK-R90-05: CRLF safety & invariants', () => {
  it('CDK-R90-05a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\r in generated output', async () => {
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
      assert.equal(wsCrlf.getAllBlocks(false).length, 1086);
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

    assert.equal(sha256Text(readTextLf(SPEC_REL)), 'cf7fd86594bf5fc54211db74e56edb37b81d01f384ed4f527665d41faa90b81b');
  });

  it('CDK-R90-05b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R90-touched files', () => {
    const files = [TEST_REL, path.join('sdk', 'flutter-logic-codegen.ts')];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
      if (rel === TEST_REL) continue;
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel}: eval(`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel}: new Function(`);
      assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel}: empty catch`);
    }
  });
});
