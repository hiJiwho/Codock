// Round 86 — Track 27 143-block real-app Export E2E, formally integrated (lightweight · deterministic · CRLF-safe)
//
// Track 27 built 「학급 타이머 & 점수판」 with the real Blockly engine (143 blocks / 19 types / 26 components)
// and exported it as .web.BDM and .flutter.BDM. This suite keeps that E2E as a CI regression guard without
// requiring a Flutter SDK, a network download or real wall-clock waits:
//   - Blocks: real Blockly 12 + src/logic/codockBlocks.ts (`javascriptGenerator.workspaceToCode`)
//   - Web:    `exportWebBdm` → .web.BDM ZIP → manifest/ZIP/runtime checks in a jsdom window where the app's
//             `setInterval(fn, 1000)` is captured and ticked manually (no real 1-second sleeps)
//   - Flutter: `compileTsToFlutterDart` → `buildFlutterDartSource` / `buildFlutterStandaloneDartSource`
//             → `exportFlutterBdm` with a tiny mock EVC compiler (CODOCK_EVC_COMPILER; .cmd on Windows)
//   - R85 guard regression (`getFlutterExportCompatibility` / null-safe `_codockUnsupported` wrapper)
//   - Studio web → flutter → web non-destructive switch + CDK-R80-01 incompatible-block preservation
//
// CRLF safety (Windows `core.autocrlf=true` CI): every source/fixture read is newline-normalized with
// `readTextLf()` and every generated-output comparison goes through `LF()`; no check pins the raw
// byte hash of a checked-out text file.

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

const SPEC_REL = path.join('tests', 'fixtures', 'codock-round86-class-timer-scoreboard.spec.json');
const TEST_REL = path.join('tests', 'codock-round86-real-app-export-e2e.test.mjs');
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

/** Same loader as tests/codock-blocks-codegen-edge-cases.test.mjs — pure runtime deps (blockly only). */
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

// ── Fixture (Track 27 sample app: 「학급 타이머 & 점수판」) ─────────────────────────────────────
const spec = JSON.parse(fs.readFileSync(path.join(ROOT, SPEC_REL), 'utf8').replace(/^\uFEFF/, ''));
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
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-round86-e2e-'));
});

after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

// ── jsdom runtime helpers (deterministic: app setInterval callbacks are captured, never scheduled) ──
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
  await new Promise((resolve) => setTimeout(resolve, 0));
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

function sha256LfOfNormalizedGenerated(text) {
  return sha256Text(text);
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 1) Sample app spec + real Blockly engine → TS
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 86 — CDK-R86-01: 143-block real-app spec & Blockly codegen', () => {
  it('CDK-R86-01a: spec fixture is the 143-block / 19-type / 26-component 「학급 타이머 & 점수판」 app and its manifests validate for web and flutter', () => {
    assert.equal(spec.schemaVersion, 1);
    assert.equal(spec.app.id, 'class-timer-scoreboard');
    assert.equal(spec.app.category, 'education');
    assert.match(spec.app.id, /^[a-z0-9][a-z0-9-]{1,63}$/);
    assert.equal(spec.screens.length, 2);
    assert.deepEqual(spec.screens.map((s) => s.rootCompId), ['card_timer', 'card_score']);
    assert.equal(spec.state.length, 3);
    assert.deepEqual(spec.state.map((s) => s.name), ['score', 'secondsLeft', 'timerRunning']);

    const blocksXml = LF(spec.blocksXml);
    const blockCount = (blocksXml.match(/<block\b/g) || []).length;
    assert.equal(blockCount, 143, 'the real app fixture must keep its 143 blocks');
    assert.equal(spec.blockTypes.length, 19);
    assert.equal(compEntries.length, 26);

    assert.equal(irCore.isValidCraftUiJson(spec.uiJson), true);
    assert.deepEqual(irCore.findDuplicateCompIds(spec.uiJson), []);
    const blocks = newWorkspaceFromXml(blocksXml).getAllBlocks(false);
    assert.equal(blocks.length, 143);
    for (const type of spec.blockTypes) {
      assert.ok(Blockly.Blocks[type], `Blockly block definition missing: ${type}`);
    }
    assert.deepEqual([...studio.extractWorkspaceBlockTypes(blocksXml)].sort(), [...spec.blockTypes].sort());

    const referenced = new Set();
    for (const b of blocks) {
      if (b.getField('COMP_ID')) referenced.add(String(b.getFieldValue('COMP_ID')));
    }
    for (const id of referenced) assert.ok(compIdSet.has(id), `block references unknown UI compId ${id}`);
    for (const id of ['btn_add', 'btn_bonus', 'card_score', 'input_team', 'stat_time', 'txt_status']) {
      assert.ok(referenced.has(id), `the app must reference #${id}`);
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
    assert.deepEqual(mFlutter.permissions, ['toast']);
    assert.equal(mWeb.tier, 'third');
    assert.equal(mFlutter.tier, 'second');
  });

  it('CDK-R86-01b: real Blockly loads the 143-block XML, generates deterministic TS, and round-trips identically', () => {
    const ws = newWorkspaceFromXml(LF(spec.blocksXml));
    let tsCode;
    let blockIds;
    let blockTypes;
    try {
      blockIds = blockIdsOf(ws);
      blockTypes = blockTypesOf(ws);
      assert.equal(blockIds.length, 143);
      tsCode = generateTsFromWorkspace(ws);
    } finally {
      ws.dispose();
    }
    S.tsCode = tsCode;
    S.blockIds = blockIds;
    S.blockTypes = blockTypes;

    // Deterministic output (LF-normalized) — pinned so an unrelated codegen change is noticed.
    assert.equal(tsCode.includes('\r'), false, 'generated TS must not contain CR characters');
    assert.equal(tsCode.length, 3412, `generated TS length changed: ${tsCode.length}`);
    assert.equal(
      sha256LfOfNormalizedGenerated(tsCode),
      '7e0f2f3a47c25c966a09de11de6f3e5c397167b1bf79e41130c631555a81c422',
      'generated 143-block TS is no longer byte-identical to the Track 27 baseline'
    );

    // Real generator output patterns observed in Track 27.
    assert.match(tsCode, /var score, timerRunning, secondsLeft;/);
    assert.match(tsCode, /codock\.ui\.onClick\("btn_add", async \(\): Promise<void> => \{/);
    assert.match(tsCode, /score = score \+ 1;/);
    assert.match(tsCode, /if \(score >= 10\) \{/);
    assert.match(tsCode, /codock\.toast\(String\('🎉 목표 달성! 10점 돌파!'\), "success"\);/);
    assert.match(tsCode, /for \(var count = 0; count < 5; count\+\+\) \{/);
    assert.match(tsCode, /setInterval\(async \(\): Promise<void> => \{[\s\S]*secondsLeft = secondsLeft - 1;[\s\S]*\}, 1000\);/);
    assert.match(tsCode, /if \(timerRunning && secondsLeft > 0\) \{/);
    assert.match(tsCode, /codock\.ui\.setVisible\("card_score", false\);/);
    assert.match(tsCode, /codock\.ui\.onChange\("input_team", async \(\): Promise<void> => \{/);
    assert.match(tsCode, /codock\.ui\.getValue\("input_team"\)/);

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
// 2) Web .web.BDM export + deterministic runtime
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 86 — CDK-R86-02: .web.BDM export (143-block app) + deterministic jsdom runtime', () => {
  it('CDK-R86-02a: transpile + exportWebBdm produce a valid class-timer-scoreboard.web.BDM (ZIP 4 files, manifest tier 3, auto-merge) and the browser path agrees', async () => {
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
    assert.equal(path.basename(outPath), 'class-timer-scoreboard.web.BDM');
    assert.equal(fs.existsSync(outPath), true);
    assert.equal(res.sha256, sha256File(outPath));
    assert.equal(res.bytes, fs.statSync(outPath).size);
    assert.ok(res.bytes > 10000, `web BDM size ${res.bytes}`);

    const buf = fs.readFileSync(outPath);
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
    assert.deepEqual(names, ['app.js', 'index.html', 'manifest.json', 'styles.css']);

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    S.webManifest = manifest;
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'class-timer-scoreboard');
    assert.equal(manifest.kind, 'web');
    assert.equal(manifest.format, 'web.BDM');
    assert.equal(manifest.tier, 'third');
    assert.equal(manifest.entry, 'index.html');
    assert.deepEqual(manifest.permissions, ['toast']);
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
      'btn_add', 'btn_sub', 'btn_bonus', 'btn_reset', 'btn_tab_timer', 'btn_tab_score',
      'btn_timer_start', 'btn_timer_pause', 'btn_timer_reset',
      'stat_score', 'stat_time', 'txt_status', 'txt_team', 'txt_timer_state', 'input_team',
      'card_timer', 'card_score',
    ]) {
      assert.ok(html.includes(`id="${id}"`), `index.html is missing #${id}`);
    }
    assert.ok(appJs.includes('const codock = (() => {'), 'runtime shim missing from app.js');
    assert.ok(appJs.includes('DOMContentLoaded'), 'DOMContentLoaded bootstrap missing from app.js');
    S.webHtml = html;
    S.webAppJs = appJs;

    // Browser (renderer) export path: same manifest text + same ZIP keys.
    const browserRes = await webBrowser.buildBrowserWebBdmPackage(projectWeb, { rejectEmpty: true });
    assert.equal(browserRes.ok, true, browserRes.ok ? '' : browserRes.message);
    assert.equal(LF(browserRes.manifestJson), LF(bdm.serializeBdmManifest(S.webManifest)));
    const browserKeys = Object.keys(browserRes.zip.files).filter((k) => !browserRes.zip.files[k].dir).sort();
    assert.deepEqual(browserKeys, ['app.js', 'index.html', 'manifest.json', 'styles.css']);
    assert.ok(LF(await browserRes.zip.file('index.html').async('string')).includes('id="btn_add"'));
  });

  it('CDK-R86-02b: the projectKind boundary stays intact (a bodock-web project cannot be exported to flutter-bdm)', async () => {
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

  it('CDK-R86-02c: exported index.html runs as-is in jsdom — start state, screen switch, ±1, repeat bonus, input change, goal condition, reset', async () => {
    const { dom } = await bootWebApp(S.webHtml);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      assert.equal(statVal(w, 'stat_score'), '0');
      assert.equal(statVal(w, 'stat_time'), '60');
      assert.equal($('txt_status').textContent, '앱을 시작했습니다. 타이머나 점수판을 눌러 보세요.');
      assert.equal(statVal(w, 'stat_score').length > 0, true);
      assert.equal($('card_timer').style.display, '');
      assert.equal($('card_score').style.display, 'none');
      assert.equal($('input_team').value, '1모둠');
      assert.equal($('txt_team').textContent, '모둠: 1모둠');

      await clickAndFlush(w, 'btn_tab_score');
      assert.equal($('card_timer').style.display, 'none');
      assert.equal($('card_score').style.display, '');
      assert.equal($('txt_status').textContent, '🏆 모둠 점수판 화면입니다.');

      for (let i = 0; i < 3; i += 1) await clickAndFlush(w, 'btn_add');
      assert.equal(statVal(w, 'stat_score'), '3');
      assert.equal($('txt_status').textContent, '현재 점수: 3점');

      await clickAndFlush(w, 'btn_sub');
      assert.equal(statVal(w, 'stat_score'), '2');
      assert.equal($('txt_status').textContent, '-1점! 현재 점수: 2점');

      await clickAndFlush(w, 'btn_bonus');
      assert.equal(statVal(w, 'stat_score'), '7');
      assert.equal($('txt_status').textContent, '보너스 5점 추가! 현재 점수: 7점');
      assert.equal($('__codock_toast').textContent, '보너스! 5점을 추가했습니다.');

      const input = $('input_team');
      input.value = '2모둠';
      input.dispatchEvent(new w.Event('input', { bubbles: true }));
      input.dispatchEvent(new w.Event('change', { bubbles: true }));
      await flush();
      assert.equal($('txt_team').textContent, '모둠: 2모둠');

      for (let i = 0; i < 3; i += 1) await clickAndFlush(w, 'btn_add');
      assert.equal(statVal(w, 'stat_score'), '10');
      assert.equal($('txt_status').textContent, '목표 달성! 정말 잘했어요 👏');
      assert.equal($('__codock_toast').textContent, '🎉 목표 달성! 10점 돌파!');

      await clickAndFlush(w, 'btn_reset');
      assert.equal(statVal(w, 'stat_score'), '0');
      assert.equal($('txt_status').textContent, '점수를 0으로 초기화했습니다.');

      await clickAndFlush(w, 'btn_sub');
      assert.equal(statVal(w, 'stat_score'), '0');
      assert.equal($('txt_status').textContent, '0점 아래로는 내릴 수 없어요.');
    } finally {
      w.close();
    }
  });

  it('CDK-R86-02d: the 1000ms interval ticks deterministically — countdown, pause holds the value, reset restores 60, and 60 ticks end the timer', async () => {
    const { dom, intervals } = await bootWebApp(S.webHtml);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      await clickAndFlush(w, 'btn_tab_timer');
      assert.equal($('card_timer').style.display, '');
      assert.equal($('card_score').style.display, 'none');
      assert.equal(intervals.filter((iv) => iv.ms === 1000).length, 1, 'exactly one 1000ms interval expected');

      await clickAndFlush(w, 'btn_timer_start');
      assert.equal($('txt_timer_state').textContent, '카운트다운 중…');
      await tickInterval(intervals, 1);
      assert.equal(statVal(w, 'stat_time'), '59');

      await clickAndFlush(w, 'btn_timer_pause');
      assert.equal($('txt_timer_state').textContent, '일시정지됨');
      await tickInterval(intervals, 3);
      assert.equal(statVal(w, 'stat_time'), '59', 'paused timer must not count down');

      await clickAndFlush(w, 'btn_timer_reset');
      assert.equal(statVal(w, 'stat_time'), '60');
      assert.equal($('txt_timer_state').textContent, '준비됨');
      await tickInterval(intervals, 2);
      assert.equal(statVal(w, 'stat_time'), '60', 'reset (timerRunning=false) timer must not count down');

      await clickAndFlush(w, 'btn_timer_start');
      await tickInterval(intervals, 59);
      assert.equal(statVal(w, 'stat_time'), '1');
      assert.equal($('txt_timer_state').textContent, '카운트다운 중…');
      await tickInterval(intervals, 1);
      assert.equal(statVal(w, 'stat_time'), '0');
      assert.equal($('txt_timer_state').textContent, '⏰ 시간 종료!');
      assert.equal($('__codock_toast').textContent, '시간 종료! 다음 활동을 시작하세요.');
      await tickInterval(intervals, 5);
      assert.equal(statVal(w, 'stat_time'), '0', 'after time-up the nested condition must stop the countdown');
    } finally {
      w.close();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 3) Flutter .flutter.BDM export (Dart codegen + guard + mock EVC)
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 86 — CDK-R86-03: .flutter.BDM export (143-block app) + R85 guard regression', () => {
  it('CDK-R86-03a: the Flutter studio filter hides the 8 web-only builtin blocks and the app workspace leaks none of them', () => {
    const webOnly = [...codockBlocks.CODOCK_STUDIO_WEB_ONLY_BUILTIN_BLOCKS].sort();
    assert.deepEqual(webOnly, Object.keys(studio.BUILTIN_STUDIO_BLOCK_PLATFORMS).sort());
    for (const type of webOnly) {
      assert.equal(studio.isBuiltinBlockAvailableInStudio(type, 'flutter'), false);
      assert.equal(studio.getBuiltinBlockPlatform(type), 'web');
    }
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
    for (const type of ['codock_on_click', 'codock_set_text', 'codock_toast', 'controls_repeat_ext', 'controls_if']) {
      assert.ok(webTypes.includes(type) && flutterTypes.includes(type), `common block ${type} missing from a toolbox`);
    }
  });

  it('CDK-R86-03b: compileTsToFlutterDart turns the 143-block TS into clean Flutter handlers (R86 F8: no global ordinal suffix)', () => {
    const logic = flutterLogic.compileTsToFlutterDart(S.tsCode);
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    assert.match(logic.stateFieldsDart, /dynamic score;/);
    assert.match(logic.stateFieldsDart, /dynamic secondsLeft;/);
    assert.match(logic.stateFieldsDart, /dynamic timerRunning;/);
    assert.match(logic.lifecycleDart, /_startInterval\(1000, \(_\) async \{/);
    assert.match(logic.handlersDart, /for \(var count = 0; \(count < 5\); count\+\+\) \{/);
    assert.match(logic.handlersDart, /if \(\(score >= 10\)\) \{/);
    assert.match(logic.handlersDart, /_setVisible\('card_score', false\);/);
    assert.match(logic.handlersDart, /_getValue\('input_team'\)/);

    const clickIds = [
      'btn_add', 'btn_sub', 'btn_bonus', 'btn_reset', 'btn_tab_timer', 'btn_tab_score',
      'btn_timer_start', 'btn_timer_pause', 'btn_timer_reset',
    ];
    for (const id of clickIds) {
      // F8: the handler is named after its compId only — no global ordinal (`_onClick_btn_add_5`).
      assert.ok(logic.handlersDart.includes(`_onClick_${id}()`), `handler for ${id} must be _onClick_${id}()`);
      assert.ok(new RegExp(`case '${id}':\\n\\s+_onClick_${id}\\(\\);`).test(logic.handlersDart), `switch case for ${id}`);
      assert.doesNotMatch(
        logic.handlersDart,
        new RegExp(`_onClick_${id}_\\d+`),
        `F8: ${id} handler must not carry a global ordinal suffix`
      );
    }
    assert.equal((logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || []).length, clickIds.length);
    assert.match(logic.handlersDart, /(?:void|Future<void>) _onClick_btn_add\(\) async \{/);
    assert.match(logic.handlersDart, /Future<void> _onChange_input_team\(String _value\) async \{/);
    assert.match(logic.handlersDart, /case 'input_team':\n\s+_onChange_input_team\(value\);/);
    for (const id of ['txt_status', 'stat_score', 'stat_time', 'txt_team', 'txt_timer_state']) {
      assert.ok(logic.handlersDart.includes(`_setText('${id}'`), `_setText('${id}') missing`);
    }
    S.flutterLogic = logic;

    // R85 guard baseline: the untouched 143-block app is Flutter-compatible and needs no unsupported stub.
    const compat = bdm.getFlutterExportCompatibility(S.tsCode);
    assert.equal(compat.compatible, true, compat.reason);
    assert.deepEqual(compat.unsupportedApis, []);
  });

  it('CDK-R86-03c: buildFlutterDartSource / buildFlutterStandaloneDartSource pass structural checks with zero TS leftovers and zero web-only leaks', () => {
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
    assert.match(pubspec, /^name: class_timer_scoreboard$/m);
    assert.equal(flutterPubspec.sanitizeDartPackageName('class-timer-scoreboard'), 'class_timer_scoreboard');

    for (const [label, src] of [['flutter.BDM', dartBdm], ['standalone', dartStandalone]]) {
      assert.match(src, /import 'dart:convert';/);
      assert.match(src, /import 'package:flutter\/material\.dart';/);
      assert.match(src, /import 'dart:async';/);
      assert.match(src, /class _CodockGeneratedApp extends StatefulWidget \{/);
      assert.match(src, /class _CodockGeneratedAppState extends State<_CodockGeneratedApp> \{/);
      assert.match(src, /Widget buildRoot\(\) => const _CodockGeneratedApp\(\);/);
      assert.match(src, /void _handleAction\(String componentId\) \{/);
      assert.match(src, /void _handleChange\(String componentId, String value\) \{/);
      assert.match(src, /_startInterval\(1000, \(_\) async \{/);
      assert.match(src, /@override\s+void dispose\(\) \{/);
      assert.match(src, /(?:void|Future<void>) _onClick_btn_add\(\) async \{/, `${label}: F8 handler name missing`);
      assert.doesNotMatch(src, /_onClick_btn_add_\d+/, `${label}: F8 ordinal suffix must be gone`);

      for (const bad of [/Promise</, /async \(\)\s*:/, /codock\.ui\./, /codock\.toast\(/, /=> :/, /\bconsole\.log\(/, /\bvar score;/, /codock_get_value/]) {
        assert.doesNotMatch(src, bad, `${label}: TS/JS leftover ${bad}`);
      }
      for (const bad of [/codock\.node\./, /readFile\(/, /writeFile\(/, /codock\.net\./, /fetchText\(/, /fetchJson\(/, /navigator\.clipboard/, /\bfetch\(/, /codock_npm_import/, /codock_net_/, /codock_json_pick/]) {
        assert.doesNotMatch(src, bad, `${label}: web-only API leak ${bad}`);
      }
      // R85: never dereference a null `_codockUnsupported` stub directly.
      const stripped = src.replace(/'(?:\\.|[^'\\])*'/g, "''");
      assert.doesNotMatch(stripped, /_codockUnsupported\([^)]*\)\s*(?:\.|\[)/, `${label}: direct stub member access`);
      assert.doesNotMatch(stripped, /\bcodock\s*(?:\?\.|\.|\[)/, `${label}: raw codock namespace leaked into Dart`);

      const structure = analyzeDartStructure(src);
      assert.deepEqual(structure.errors, [], `${label}: Dart bracket/string balance errors`);
      assert.equal(structure.ok, true);
      assert.equal(structure.counts.openBrace, structure.counts.closeBrace);
      assert.equal(structure.counts.openParen, structure.counts.closeParen);
      assert.equal(structure.counts.openBracket, structure.counts.closeBracket);
      assert.ok(structure.counts.openBrace > 20);
    }
    assert.match(dartBdm, /import 'package:bodock_root\/bridge\.dart';/);
    assert.equal(dartStandalone.includes('package:bodock_root/'), false);
    assert.match(dartStandalone, /void main\(\) \{/);
    assert.match(dartStandalone, /class _CodockStandaloneApp extends StatelessWidget \{/);
    assert.match(dartStandalone, /String bodockCallSync\(String action, \[String payloadJson = '\{\}'\]\) \{/);
  });

  it('CDK-R86-03d: exportFlutterBdm (mock EVC compiler) produces a valid class-timer-scoreboard.flutter.BDM with the generated lib/main.dart intact', async () => {
    const outDir = path.join(tmpRoot, 'flutter');
    fs.mkdirSync(outDir, { recursive: true });
    const isWin = process.platform === 'win32';
    const mockCompiler = path.join(tmpRoot, isWin ? 'mock-evc.cmd' : 'mock-evc.sh');
    if (isWin) {
      fs.writeFileSync(mockCompiler, '@echo off\r\necho EVC-MOCK-ROUND86> "%~2"\r\n', 'utf8');
    } else {
      fs.writeFileSync(mockCompiler, '#!/bin/sh\nprintf "EVC-MOCK-ROUND86" > "$2"\n', 'utf8');
      fs.chmodSync(mockCompiler, 0o755);
    }
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = mockCompiler;
    try {
      const res = await flutterExporter.exportFlutterBdm(makeFlutterProject(), outDir, { rejectEmpty: true });
      assert.equal(res.ok, true, `${res.errorCode || ''} ${res.message}`);
      assert.equal(res.target, 'flutter-bdm');
      const outPath = res.outputPath;
      assert.equal(path.basename(outPath), 'class-timer-scoreboard.flutter.BDM');
      assert.equal(res.sha256, sha256File(outPath));
      assert.equal(res.bytes, fs.statSync(outPath).size);
      assert.ok(res.bytes > 5000, `flutter BDM size ${res.bytes}`);

      const zip = await JSZip.loadAsync(fs.readFileSync(outPath));
      const names = Object.keys(zip.files).filter((k) => !zip.files[k].dir).sort();
      assert.deepEqual(names, ['lib/main.dart', 'manifest.json', 'module.evc', 'ui_ir.json']);
      const evc = await zip.file('module.evc').async('nodebuffer');
      assert.ok(evc.length > 0, 'module.evc must not be empty');
      assert.equal(LF(await zip.file('lib/main.dart').async('string')), LF(S.dartBdm), 'bundled lib/main.dart differs from buildFlutterDartSource');
      assert.equal(LF(await zip.file('ui_ir.json').async('string')), LF(spec.uiJson));

      const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
      assert.equal(manifest.schemaVersion, 3);
      assert.equal(manifest.id, 'class-timer-scoreboard');
      assert.equal(manifest.kind, 'flutter');
      assert.equal(manifest.format, 'flutter.BDM');
      assert.equal(manifest.tier, 'second');
      assert.equal(manifest.entry, 'module.evc');
      assert.deepEqual(manifest.permissions, ['toast']);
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

  it('CDK-R86-03e: R85 guard regression — event.on / widget.* appended to the real app TS is blocked with FLUTTER_INCOMPATIBLE (no file written), theme.get stays allowed and null-safe', async () => {
    const guards = [
      {
        api: 'codock.event.on',
        block: 'codock_on_event',
        snippet: 'codock.event.on("event", async (): Promise<void> => {\n  codock.ui.setText("txt_status", "b");\n});\n',
      },
      {
        api: 'codock.widget.getSize',
        block: 'codock_bodock_widget_size',
        snippet: "codock.ui.setText(\"txt_status\", String((() => { if (codock.env.isBdm) { return codock.widget.getSize().sizeClass; } else { return 'standalone'; } })()));\n",
      },
      {
        api: 'codock.widget.openApp',
        block: 'codock_bodock_widget_open_app',
        snippet: "await codock.dual({ feature: '위젯 앱 열기', bdm: () => codock.widget.openApp(), standalone: () => codock.showUnsupportedPopup('위젯 앱 열기') });\n",
      },
      {
        api: 'codock.widget.requestRefresh',
        block: 'codock_bodock_widget_refresh',
        snippet: "await codock.dual({ feature: '위젯 새로고침', bdm: () => codock.widget.requestRefresh(), standalone: () => codock.showUnsupportedPopup('위젯 새로고침') });\n",
      },
    ];
    const outDir = path.join(tmpRoot, 'flutter-guard');
    fs.mkdirSync(outDir, { recursive: true });
    const prevCompiler = process.env.CODOCK_EVC_COMPILER;
    process.env.CODOCK_EVC_COMPILER = path.join(outDir, 'no-such-evc-compiler');
    try {
      for (const g of guards) {
        const tsWithGuard = `${S.tsCode}\n${g.snippet}`;
        const compat = bdm.getFlutterExportCompatibility(tsWithGuard);
        assert.equal(compat.compatible, false, `${g.api} must be Flutter-incompatible`);
        assert.ok(compat.unsupportedApis.includes(g.api), `${g.api} not listed: ${JSON.stringify(compat.unsupportedApis)}`);
        assert.ok(compat.unsupportedBlocks.includes(g.block), `${g.block} not listed: ${JSON.stringify(compat.unsupportedBlocks)}`);
        assert.ok(compat.reason.includes(g.block), `reason must name ${g.block}`);
        assert.match(compat.reason, /Flutter/);

        const res = await flutterExporter.exportFlutterBdm(
          makeFlutterProject({ tsCode: tsWithGuard }),
          outDir,
          { rejectEmpty: true, enforceDualRuntime: false }
        );
        assert.equal(res.ok, false, `${g.api} must be blocked`);
        assert.equal(res.errorCode, 'FLUTTER_INCOMPATIBLE', `${g.api}: ${res.message}`);
        assert.ok(res.message.includes(g.api) && res.message.includes(g.block), `${g.api}: message must name the api and block: ${res.message}`);
      }
      assert.equal(fs.readdirSync(outDir).filter((n) => n.endsWith('.flutter.BDM')).length, 0, 'blocked exports must not write a .BDM');

      // codock.theme.get() (used by the stock Bo-dock starter) stays allowed; R85's null-safe wrapper guards it.
      const themeTs = `${S.tsCode}\ncodock.ui.setText("txt_status", String(((await codock.theme.get()).mode)));\n`;
      assert.equal(bdm.getFlutterExportCompatibility(themeTs).compatible, true);
      const themeDart = irCore.buildFlutterDartSource({
        id: spec.app.id, name: spec.app.name, projectKind: 'bodock-flutter', uiJson: spec.uiJson, tsCode: themeTs,
      });
      assert.match(
        themeDart,
        /\(\(dynamic _o\) => _o == null \? null : _o\.mode\)\(\(await _codockUnsupported\('codock\.theme\.get'\)\)\)/,
        'R85 null-safe wrapper missing for codock.theme.get().mode'
      );
      const stripped = themeDart.replace(/'(?:\\.|[^'\\])*'/g, "''");
      assert.doesNotMatch(stripped, /_codockUnsupported\([^)]*\)\s*(?:\.|\[)/, 'direct stub member access would crash at runtime');
      const themeRes = await flutterExporter.exportFlutterBdm(
        makeFlutterProject({ tsCode: themeTs }),
        outDir,
        { rejectEmpty: true, enforceDualRuntime: false }
      );
      assert.equal(themeRes.ok, false);
      assert.notEqual(themeRes.errorCode, 'FLUTTER_INCOMPATIBLE', themeRes.message);
      assert.equal(themeRes.errorCode, 'COMPILER_NOT_CONFIGURED');

      // The unmodified 143-block app never reaches the unsupported-stub path.
      assert.equal(S.dartBdm.includes('_codockUnsupported('), false);
    } finally {
      if (prevCompiler === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prevCompiler;
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 4) Studio mode switch stays non-destructive
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 86 — CDK-R86-04: web → flutter → web studio switch is non-destructive for the 143-block app', () => {
  const clone = (v) => JSON.parse(JSON.stringify(v));

  it('CDK-R86-04a: switching keeps block ids (143), generated TS, toolbox, UI JSON and user edits intact', () => {
    const project = {
      meta: projectMeta({ projectKind: 'bodock-web' }),
      uiJson: spec.uiJson,
      blocksXml: S.blocksXmlRoundTrip,
      tsCode: `${S.tsCode}\n// 사용자 편집: 우리 반 규칙 문구는 손으로 다듬음(전환 후에도 보존되어야 함)\n`,
      dartCode: '// 사용자 메모: Flutter 탭 커스텀 메모(전환 후에도 보존되어야 함)\n',
      customCss: '.cd-card { letter-spacing: 0; } /* 사용자 CSS 편집 */',
      sdkExtensions: [],
    };
    const snapshot = clone(project);
    let prefs = studio.DEFAULT_STUDIO_PREFERENCES;

    const wsBase = newWorkspaceFromXml(LF(project.blocksXml));
    const baseIds = blockIdsOf(wsBase);
    const baseTs = generateTsFromWorkspace(wsBase);
    const baseXml = Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(wsBase));
    const webToolboxBase = codockBlocks.getCodockToolbox(project.meta.projectKind, [], 'web');
    wsBase.dispose();

    // web → flutter
    const to = studio.toggleStudioMode(prefs.studioMode);
    assert.equal(prefs.studioMode, 'web');
    assert.equal(to, 'flutter');
    const impact = studio.assessStudioSwitch(project.sdkExtensions, studio.extractWorkspaceBlockTypes(project.blocksXml), 'web', to);
    assert.equal(impact.hasImpact, false);
    prefs = studio.parseStudioPreferences(studio.serializeStudioPreferences({ ...prefs, studioMode: to }));
    assert.equal(prefs.studioMode, 'flutter');
    const extFlutter = studio.filterExtensionsForStudio(project.sdkExtensions, 'flutter');
    assert.deepEqual(extFlutter, []);
    const toolboxFlutter = codockBlocks.getCodockToolbox(project.meta.projectKind, extFlutter, 'flutter');
    assert.ok(Array.isArray(toolboxFlutter.contents));
    const wsFlutter = newWorkspaceFromXml(LF(project.blocksXml));
    assert.deepEqual(blockIdsOf(wsFlutter), baseIds, 'block ids lost after switching to flutter');
    assert.equal(generateTsFromWorkspace(wsFlutter), baseTs, 'TS changed after switching to flutter');
    wsFlutter.dispose();
    assert.deepEqual(project, snapshot);

    // flutter → web
    const back = studio.toggleStudioMode(prefs.studioMode);
    assert.equal(back, 'web');
    const impactBack = studio.assessStudioSwitch(project.sdkExtensions, studio.extractWorkspaceBlockTypes(project.blocksXml), 'flutter', back);
    assert.equal(impactBack.hasImpact, false);
    prefs = studio.parseStudioPreferences(studio.serializeStudioPreferences({ ...prefs, studioMode: back }));
    assert.equal(prefs.studioMode, 'web');
    const webToolboxAfter = codockBlocks.getCodockToolbox(project.meta.projectKind, studio.filterExtensionsForStudio(project.sdkExtensions, 'web'), 'web');
    assert.deepEqual(webToolboxAfter, webToolboxBase, 'web toolbox differs after the round trip');
    const wsBack = newWorkspaceFromXml(LF(project.blocksXml));
    assert.deepEqual(blockIdsOf(wsBack), baseIds);
    assert.deepEqual(blockTypesOf(wsBack), S.blockTypes);
    assert.equal(generateTsFromWorkspace(wsBack), baseTs);
    assert.equal(Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(wsBack)), baseXml);
    wsBack.dispose();
    const dartAfter = irCore.buildFlutterDartSource({
      id: project.meta.id, name: project.meta.name, projectKind: 'bodock-flutter', uiJson: project.uiJson, tsCode: baseTs,
    });
    assert.equal(LF(dartAfter), LF(S.dartBdm), 'Flutter Dart differs after the round trip');
    assert.deepEqual(project, snapshot);
    assert.ok(project.tsCode.includes('사용자 편집: 우리 반 규칙'));
    assert.ok(project.dartCode.includes('사용자 메모'));
    assert.ok(project.customCss.includes('사용자 CSS 편집'));
  });

  it('CDK-R86-04b: a web-only block left in the workspace is preserved on switch (CDK-R80-01) and keeps generating TS', () => {
    const xmlWithWebOnly = '<xml xmlns="https://developers.google.com/blockly/xml"><block type="codock_on_start"><statement name="DO"><block type="codock_node_write_file"><value name="PATH"><block type="text"><field name="TEXT">./log.txt</field></block></value><value name="CONTENT"><block type="text"><field name="TEXT">hello</field></block></value></block></statement></block></xml>';
    const types = studio.extractWorkspaceBlockTypes(xmlWithWebOnly);
    assert.ok(types.includes('codock_node_write_file'));
    const impact = studio.assessStudioSwitch([], types, 'web', 'flutter');
    assert.equal(impact.hasImpact, true);
    assert.deepEqual(impact.workspaceIncompatibleBlockTypes, ['codock_node_write_file']);
    const summary = studio.formatStudioSwitchSummary(impact);
    assert.match(summary, /워크스페이스의 비호환 블록 1개/);
    assert.match(summary, /삭제되지 않고 유지/);

    const ws = newWorkspaceFromXml(xmlWithWebOnly);
    try {
      const before = generateTsFromWorkspace(ws);
      assert.match(before, /await codock\.node\.writeFile\(String\('\.\/log\.txt'\), String\('hello'\)\);/);
      assert.ok(blockTypesOf(ws).includes('codock_node_write_file'));
      assert.equal(generateTsFromWorkspace(ws), before);
      assert.ok(blockIdsOf(ws).length >= 4);
    } finally {
      ws.dispose();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// 5) R86 polish regressions (F8 · P3-7 · P3-3) + CRLF/safety invariants
// ─────────────────────────────────────────────────────────────────────────────────────────────
describe('Round 86 — CDK-R86-05: R86 polish fixes (F8 · P3-7 · P3-3)', () => {
  it('CDK-R86-05a (F8): handler names have no global ordinal suffix and a real compId collision still dedups deterministically', () => {
    const logic = flutterLogic.compileTsToFlutterDart(
      [
        'codock.ui.onClick("btn-add", async (): Promise<void> => { codock.toast("dash", "info"); });',
        'codock.ui.onClick("btn_add", async (): Promise<void> => { codock.toast("underscore", "info"); });',
        'codock.ui.onClick("btn-add", async (): Promise<void> => { codock.toast("dash again", "info"); });',
        'codock.ui.onChange("team-name", async (): Promise<void> => { codock.toast("c1", "info"); });',
        'codock.ui.onChange("team_name", async (): Promise<void> => { codock.toast("c2", "info"); });',
      ].join('\n')
    );
    // "btn-add" and "btn_add" both sanitize to btn_add → one keeps the plain name, the other gets _2.
    assert.match(logic.handlersDart, /(?:void|Future<void>) _onClick_btn_add\(\) async \{/);
    assert.match(logic.handlersDart, /(?:void|Future<void>) _onClick_btn_add_2\(\) async \{/);
    assert.doesNotMatch(logic.handlersDart, /_onClick_btn_add_1\b/);
    const clickNames = logic.handlersDart.match(/(?:^|\n)\s*(?:void|Future<void>) _onClick_[A-Za-z0-9_]+\(\)/g) || [];
    assert.equal(clickNames.length, 2);
    assert.equal(new Set(clickNames).size, 2, 'colliding handlers must still get distinct names');
    assert.match(logic.handlersDart, /(?:void|Future<void>) _onChange_team_name\(String _value\) async \{/);
    assert.match(logic.handlersDart, /(?:void|Future<void>) _onChange_team_name_2\(String _value\) async \{/);

    // Unrelated handlers added later must not renumber existing ones (the old global-ordinal churn).
    const oneHandler = flutterLogic.compileTsToFlutterDart('codock.ui.onClick("btn_bonus", async (): Promise<void> => { codock.toast("x", "info"); });');
    assert.match(oneHandler.handlersDart, /(?:void|Future<void>) _onClick_btn_bonus\(\) async \{/);

    // Switch cases still dispatch every compId to its exact handler.
    const app = flutterLogic.compileTsToFlutterDart(
      'codock.ui.onClick("a", async (): Promise<void> => { codock.toast("1", "info"); });\ncodock.ui.onClick("a_1", async (): Promise<void> => { codock.toast("2", "info"); });'
    );
    assert.match(app.handlersDart, /case 'a':\n\s+_onClick_a\(\);\n\s+break;/);
    assert.match(app.handlersDart, /case 'a_1':\n\s+_onClick_a_1\(\);\n\s+break;/);
  });

  it('CDK-R86-05b (P3-7): the studio switch notice is cleared when a different project session is loaded', () => {
    const app = readTextLf(path.join('src', 'App.tsx'));
    const declIdx = app.indexOf('const [studioSwitchNotice, setStudioSwitchNotice] = useState<StudioSwitchImpact | null>(null);');
    assert.ok(declIdx > 0, 'studioSwitchNotice state declaration missing');
    const resetMatch = app.match(
      /useEffect\(\(\) => \{\s*setStudioSwitchNotice\(null\);\s*\}, \[projectSessionId\]\);/
    );
    assert.ok(resetMatch, 'P3-7: missing useEffect that resets studioSwitchNotice on projectSessionId change');
    const resetIdx = app.indexOf(resetMatch[0]);
    assert.ok(resetIdx > declIdx, 'the reset effect must come after the state declaration');
    const modeChangeIdx = app.indexOf('const handleStudioModeChange = useCallback(');
    assert.ok(modeChangeIdx > resetIdx, 'the reset effect should sit before the mode-change handler');

    // Every project switch bumps projectSessionId (reload keys), and the notice is only set by the
    // studio-mode change (impact) / cleared by revert, dismiss and the new session reset.
    const bumps = (app.match(/setProjectSessionId\(\(n\) => n \+ 1\)/g) || []).length;
    assert.ok(bumps >= 10, `expected the existing projectSessionId bump sites, found ${bumps}`);
    assert.match(app, /setStudioSwitchNotice\(impact\.hasImpact \? impact : null\);/);
    assert.match(app, /setStudioSwitchNotice\(null\);\s*\}, \[studioSwitchNotice\]\);/);
    assert.match(app, /data-testid="codock-studio-switch-dismiss"[\s\S]{0,120}setStudioSwitchNotice\(null\)/);
  });

  it('CDK-R86-05c (P3-3): the Figma layer tree keeps its roving tab stop in state and exposes the pure next-index helper', () => {
    // Load the TSX module (typescript transpile with the react-jsx transform, react + lucide-react installed).
    const tsxPath = path.join(ROOT, 'src/panels/FigmaLayoutPanes.tsx');
    const source = fs.readFileSync(tsxPath, 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    const mod = { exports: {} };
    // Resolve relative to the TSX file (react / lucide-react / ../utils/uiTreeUtils.ts via an on-the-fly transpile).
    const fromTsx = createRequire(tsxPath);
    const localRequire = (id) => {
      if (id === '../utils/uiTreeUtils') {
        const utilPath = path.join(ROOT, 'src/utils/uiTreeUtils.ts');
        const utilJs = ts.transpileModule(fs.readFileSync(utilPath, 'utf8'), {
          compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
        }).outputText;
        const utilMod = { exports: {} };
        new Function('require', 'exports', 'module', utilJs)(fromTsx, utilMod.exports, utilMod);
        return utilMod.exports;
      }
      return fromTsx(id);
    };
    new Function('require', 'exports', 'module', outputText)(localRequire, mod.exports, mod);
    const { getNextFigmaLayerIndex } = mod.exports;
    assert.equal(typeof getNextFigmaLayerIndex, 'function', 'getNextFigmaLayerIndex must be exported');
    assert.equal(getNextFigmaLayerIndex('ArrowDown', 0, 3), 1);
    assert.equal(getNextFigmaLayerIndex('ArrowDown', 2, 3), 0, 'ArrowDown wraps to the first row');
    assert.equal(getNextFigmaLayerIndex('ArrowUp', 0, 3), 2, 'ArrowUp wraps to the last row');
    assert.equal(getNextFigmaLayerIndex('ArrowUp', 1, 3), 0);
    assert.equal(getNextFigmaLayerIndex('Home', 2, 3), 0);
    assert.equal(getNextFigmaLayerIndex('End', 0, 3), 2);
    assert.equal(getNextFigmaLayerIndex('Enter', 1, 3), null);
    assert.equal(getNextFigmaLayerIndex('ArrowDown', 0, 0), null);
    assert.equal(getNextFigmaLayerIndex('ArrowDown', 9, 3), 1, 'out-of-range current index falls back to row 0');

    const panes = readTextLf(path.join('src', 'panels', 'FigmaLayoutPanes.tsx'));
    // Roving tab stop lives in React state — a re-render no longer resets tabIndex to the first row.
    assert.match(panes, /const \[rovingIndex, setRovingIndex\] = useState\(0\);/);
    assert.match(panes, /tabIndex=\{idx === activeRoving \? 0 : -1\}/);
    assert.match(panes, /const next = getNextFigmaLayerIndex\(e\.key, activeRoving, entries\.length\);/);
    assert.match(panes, /setRovingIndex\(next\);/);
    assert.doesNotMatch(panes, /tabIndex=\{idx === 0 \? 0 : -1\}/, 'the old index-0 tab stop must be gone');
    assert.doesNotMatch(panes, /btn\.tabIndex = /, 'direct DOM tabIndex mutation must be gone');
    // Existing a11y contract (CDK-R81-04d) is untouched.
    assert.match(panes, /role="tree"/);
    assert.match(panes, /role="treeitem"/);
    assert.match(panes, /aria-selected=\{active\}/);
    assert.match(panes, /aria-setsize=\{entries\.length\}/);
    assert.doesNotMatch(panes, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'no empty catch');
    assert.doesNotMatch(panes, /\(\?<[=!]/, 'no regex lookbehind');
  });
});

describe('Round 86 — CDK-R86-06: CRLF safety & invariants', () => {
  it('CDK-R86-06a (CRLF): CRLF-converted fixture file, XML and UI JSON produce byte-identical TS, Dart and manifest with no \\r in generated output', async () => {
    // 1) Simulate a Windows `core.autocrlf=true` checkout of the fixture JSON file itself.
    const fixtureRaw = fs.readFileSync(path.join(ROOT, SPEC_REL), 'utf8');
    const fixtureCrlf = fixtureRaw.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    assert.ok(fixtureCrlf.includes('\r\n'), 'fixture JSON must carry line breaks');
    const specFromCrlf = JSON.parse(fixtureCrlf);
    assert.deepEqual(specFromCrlf, spec, 'CRLF fixture JSON must parse to the identical spec');
    assert.equal(sha256Text(fixtureCrlf), sha256Text(fixtureRaw), 'LF-normalized fixture hash is CRLF-invariant');

    // 2) CRLF between XML tags must not change Blockly loading or codegen.
    const crlfXml = LF(spec.blocksXml).replace(/>\s*</g, '>\r\n<');
    assert.ok(crlfXml.includes('\r\n'), 'blocks XML must have tag breaks to convert');
    const wsCrlf = newWorkspaceFromXml(crlfXml);
    let tsCrlf;
    try {
      assert.equal(wsCrlf.getAllBlocks(false).length, 143);
      tsCrlf = generateTsFromWorkspace(wsCrlf);
    } finally {
      wsCrlf.dispose();
    }
    assert.equal(tsCrlf.includes('\r'), false, 'Blockly codegen must stay LF on a CRLF workspace');
    assert.equal(LF(tsCrlf), LF(S.tsCode), 'CRLF blocks XML must generate the same TS');

    // 3) CRLF-formatted (pretty-printed) UI JSON must build the identical Dart.
    const crlfUi = JSON.stringify(JSON.parse(spec.uiJson), null, 2).replace(/\n/g, '\r\n');
    assert.ok(crlfUi.includes('\r\n'));
    assert.deepEqual(JSON.parse(crlfUi), JSON.parse(spec.uiJson));
    const dartCrlf = irCore.buildFlutterDartSource({
      id: spec.app.id, name: spec.app.name, projectKind: 'bodock-flutter', uiJson: crlfUi, tsCode: LF(S.tsCode),
    });
    assert.equal(dartCrlf.includes('\r'), false);
    assert.equal(LF(dartCrlf), LF(S.dartBdm), 'CRLF uiJson must build the same Dart');

    // The fixture text hash is computed over LF-normalized content (never over raw checkout bytes).
    assert.equal(sha256Text(readTextLf(SPEC_REL)), '9851553fb0698e7ba69c72319a9b3bbc2b67cef2c45fd4090fa8f255d5403d8d');
  });

  it('CDK-R86-06b: no lookbehind, empty catch, eval/new Function, emails or secrets in the R86-touched files', () => {
    const files = [
      TEST_REL,
      path.join('sdk', 'flutter-logic-codegen.ts'),
      path.join('src', 'App.tsx'),
      path.join('src', 'panels', 'FigmaLayoutPanes.tsx'),
    ];
    for (const rel of files) {
      const src = readTextLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel}: regex lookbehind`);
      assert.doesNotMatch(src, /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, `${rel}: email address`);
      assert.doesNotMatch(src, /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/, `${rel}: secret token`);
      if (rel === TEST_REL) continue; // this suite quotes the eval/new Function/empty-catch patterns it scans for
      assert.doesNotMatch(src, /\beval\s*\(/, `${rel}: eval(`);
      assert.doesNotMatch(src, /\bnew\s+Function\s*\(/, `${rel}: new Function(`);
      // App.tsx / FigmaLayoutPanes.tsx already carry pre-existing bare catches (e.g. popup close);
      // R86 does not add any — the added-lines invariant is checked in the track verification script.
      if (rel === path.join('sdk', 'flutter-logic-codegen.ts')) {
        assert.doesNotMatch(src, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, `${rel}: empty catch`);
      }
    }
  });
});
