// Round 90 — CDK-R90 U3/U4/U5 platform parity (Gemini R90 action plan, Track 52)
//
//   U3 (CDK-R90-01): Flutter `_getValue(switch)` / `_getText` initial values now match the Web runtime
//                    (checkbox → String(el.checked) 'true'/'false', getText → rendered textContent).
//                    Apps without switch / leaf-text components keep the exact R88b Dart output.
//   U4 (CDK-R90-02): codock-sdk.ts `ui.getValue` / `ui.setValue` support <input type="checkbox">
//                    (getValue → String(checked); setValue → only true/'true'/1/'1'/on is ON).
//                    Non-checkbox elements keep the exact R88b behaviour.
//   U5 (CDK-R90-03): ir-core.ts `formatProgressPercent` rounds + clamps the Web progress label
//                    (`33.333333333333336%` → `33%`); width / aria-valuenow keep their precision and
//                    the Flutter progress widget keeps the R88b snapshot-preserving layout (no label).
//
// Everything runs on Node 22 without a Flutter SDK or network. CRLF-safe: inputs are LF-normalized.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const { JSDOM } = require('jsdom');

const irCore = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
const flutterLogic = require(path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js'));
const irTranspiler = require(path.join(ROOT, 'dist-electron/electron/exporters/irTranspiler.js'));
const { createCodockSDK } = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk.js'));

const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readTextLf = (relPath) => LF(fs.readFileSync(path.join(ROOT, relPath), 'utf8'));

// Exact R88b helper bodies — byte-identical when no switch / leaf-text component exists.
const R88B_GET_VALUE =
  "  String _getValue(String id) {\n" +
  "    if (_inputValues.containsKey(id)) return _inputValues[id] ?? '';\n" +
  "    if (_switchValues.containsKey(id)) return (_switchValues[id] ?? false).toString();\n" +
  "    return '';\n" +
  '  }';
const R88B_GET_TEXT = "  String _getText(String id) => _stateText[id] ?? '';";

// ── U3 fixture: switches + every leaf-text widget type the Web getText reads ─────────────────
const U3_UI = {
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    props: { compId: 'page', background: '#0A0D14', padding: 24 },
    nodes: ['sw_off', 'sw_on', 'txt_hello', 'btn_go', 'badge_live', 'alert_msg', 'stat_cnt', 'canvas_free', 'prog_main', 'inp_name'],
  },
  sw_off: { type: { resolvedName: 'CodockSwitch' }, props: { compId: 'sw_off', label: '꺼짐 스위치', checked: false }, nodes: [] },
  sw_on: { type: { resolvedName: 'CodockSwitch' }, props: { compId: 'sw_on', label: '켜짐 스위치', checked: true }, nodes: [] },
  txt_hello: { type: { resolvedName: 'CodockText' }, props: { compId: 'txt_hello', text: "안녕 '세상' $1" }, nodes: [] },
  btn_go: { type: { resolvedName: 'CodockButton' }, props: { compId: 'btn_go', label: '시작', variant: 'primary' }, nodes: [] },
  badge_live: { type: { resolvedName: 'CodockBadge' }, props: { compId: 'badge_live', text: 'LIVE' }, nodes: [] },
  alert_msg: { type: { resolvedName: 'CodockAlert' }, props: { compId: 'alert_msg', text: '안내 메시지', tone: 'info' }, nodes: [] },
  stat_cnt: { type: { resolvedName: 'CodockStat' }, props: { compId: 'stat_cnt', label: '오늘', value: '7' }, nodes: [] },
  canvas_free: { type: { resolvedName: 'FreeCanvas' }, props: { compId: 'canvas_free', height: 200 }, nodes: ['free_txt'] },
  free_txt: { type: { resolvedName: 'FreeItem' }, props: { compId: 'free_txt', kind: 'text', x: 0, y: 0, width: 120, height: 40, text: '자유 텍스트' }, nodes: [] },
  prog_main: { type: { resolvedName: 'CodockProgress' }, props: { compId: 'prog_main', label: '진행률', value: 33.333333333333336 }, nodes: [] },
  inp_name: { type: { resolvedName: 'CodockInput' }, props: { compId: 'inp_name', placeholder: '이름', defaultValue: '기본' }, nodes: [] },
};

const U3_TS = `
codock.ui.onClick('btn_go', () => {
  const v =
    codock.ui.getValue('sw_on') + ',' + codock.ui.getValue('sw_off') + ',' +
    codock.ui.getText('txt_hello') + ',' + codock.ui.getText('btn_go') + ',' +
    codock.ui.getText('badge_live') + ',' + codock.ui.getText('alert_msg') + ',' +
    codock.ui.getText('stat_cnt') + ',' + codock.ui.getText('free_txt') + ',' +
    codock.ui.getText('inp_name') + ',' + codock.ui.getText('sw_on');
  codock.ui.setText('alert_msg', v);
  codock.ui.setProgress('prog_main', 100 / 3);
});
codock.ui.onChange('sw_off', () => {
  codock.ui.setText('txt_hello', codock.ui.getValue('sw_off'));
});
`;

// ── U3 "no switch / leaf text" fixture: only input + progress → must stay byte-identical ──────
const U3_PLAIN_UI = {
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    props: { compId: 'page', background: '#0A0D14', padding: 24 },
    nodes: ['inp_only', 'prog_only'],
  },
  inp_only: { type: { resolvedName: 'CodockInput' }, props: { compId: 'inp_only', placeholder: '메모', defaultValue: '' }, nodes: [] },
  prog_only: { type: { resolvedName: 'CodockProgress' }, props: { compId: 'prog_only', label: '진행률', value: 40 }, nodes: [] },
};

const U3_PLAIN_TS = `
codock.ui.onStart(() => {
  const a = codock.ui.getValue('inp_only');
  const b = codock.ui.getText('inp_only');
  codock.ui.setText('prog_caption', a + b);
  codock.ui.setProgress('prog_only', 40);
});
`;

const flutterInput = (uiJson, tsCode) => ({
  id: 'r90-parity-app',
  name: 'R90 패리티 검증',
  projectKind: 'bodock-flutter',
  uiJson: JSON.stringify(uiJson),
  tsCode,
});

async function bootWebApp(html) {
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true });
  await new Promise((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', () => resolve());
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  return dom;
}

function buildInlinedWebHtml(uiJson, tsCode) {
  const input = {
    id: 'r90-parity-app',
    name: 'R90 패리티 검증',
    projectKind: 'bodock-web',
    uiJson: JSON.stringify(uiJson),
    tsCode,
  };
  const bundle = irCore.assembleWebBundleFiles(input, irTranspiler.transpileCodockTs(tsCode));
  return irCore.inlineHtmlAssets(bundle.html, {
    css: bundle.css,
    js: bundle.js,
    assets: [],
    injectCssIfMissing: true,
    injectJsIfMissing: true,
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

// ═════════════════════════════════════════════════════════════════════════════════════════════
// U3 — Flutter _getValue(switch) / _getText initial parity
// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('Round 90 — CDK-R90-01 (U3): Flutter _getValue(switch) / _getText initial parity with the Web runtime', () => {
  it('CDK-R90-01a: Web runtime reads DOM defaults — getValue(switch) is String(checked), getText reads textContent', async () => {
    const html = buildInlinedWebHtml(U3_UI, U3_TS);
    const dom = await bootWebApp(html);
    const w = dom.window;
    try {
      assert.equal(w.eval("codock.ui.getValue('sw_off')"), 'false', 'unchecked switch must read false');
      assert.equal(w.eval("codock.ui.getValue('sw_on')"), 'true', 'checked switch must read true');
      assert.equal(w.eval("codock.ui.getText('txt_hello')"), "안녕 '세상' $1");
      assert.equal(w.eval("codock.ui.getText('btn_go')"), '시작');
      assert.equal(w.eval("codock.ui.getText('badge_live')"), 'LIVE');
      assert.equal(w.eval("codock.ui.getText('alert_msg')"), '안내 메시지');
      assert.equal(w.eval("codock.ui.getText('stat_cnt')"), '오늘7', 'Web Stat textContent is label + value');
      assert.equal(w.eval("codock.ui.getText('free_txt')"), '자유 텍스트');
      assert.equal(w.eval("codock.ui.getText('inp_name')"), '', 'input textContent is empty');
      assert.equal(w.eval("codock.ui.getText('sw_on')"), '', 'checkbox textContent is empty');
      assert.equal(w.eval("codock.ui.getValue('missing_id')"), '');
      assert.equal(w.eval("codock.ui.getText('missing_id')"), '');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R90-01b: Flutter _getValue emits the initial switch state after the live-map checks (normal + boundary ids)', () => {
    const dart = irCore.buildFlutterDartSource(flutterInput(U3_UI, U3_TS));
    assert.ok(dart.includes('String _getValue(String id) {'));
    const helper = dart.slice(dart.indexOf('  String _getValue(String id) {'));
    const stop = helper.indexOf('\n  }');
    const block = helper.slice(0, stop + 4);
    const inputIdx = block.indexOf("if (_inputValues.containsKey(id)) return _inputValues[id] ?? '';");
    const switchIdx = block.indexOf('if (_switchValues.containsKey(id)) return (_switchValues[id] ?? false).toString();');
    const offIdx = block.indexOf("if (id == 'sw_off') return 'false';");
    const onIdx = block.indexOf("if (id == 'sw_on') return 'true';");
    assert.ok(inputIdx >= 0 && switchIdx > inputIdx, 'live _inputValues / _switchValues checks must come first');
    assert.ok(offIdx > switchIdx, 'unchecked switch default must follow the live-map checks');
    assert.ok(onIdx > switchIdx, 'checked switch default must follow the live-map checks');
    assert.ok(block.includes("    return '';"), 'unknown ids keep the legacy empty-string fallback');
    // Never an eager seed: the R88b helper is only extended by per-id fallback lines.
    assert.equal(dart.includes('_switchValues = <String, bool>{'), false);
    // Both switch ids appear exactly once each.
    assert.equal((block.match(/if \(id == 'sw_/g) || []).length, 2);
  });

  it('CDK-R90-01c: Flutter _getText returns each leaf widget textContent default incl. Stat label+value and escapes ($, quotes)', () => {
    const dart = irCore.buildFlutterDartSource(flutterInput(U3_UI, U3_TS));
    const lines = [
      "    if (id == 'stat_cnt') return '오늘' + (_stateText[id] ?? '7');",
      "    if (id == 'txt_hello') return _stateText[id] ?? '안녕 \\'세상\\' \\$1';",
      "    if (id == 'btn_go') return _stateText[id] ?? '시작';",
      "    if (id == 'badge_live') return _stateText[id] ?? 'LIVE';",
      "    if (id == 'alert_msg') return _stateText[id] ?? '안내 메시지';",
      "    if (id == 'free_txt') return _stateText[id] ?? '자유 텍스트';",
    ];
    for (const line of lines) assert.ok(dart.includes(line), `missing _getText seed line: ${line}`);
    assert.ok(dart.includes("    return _stateText[id] ?? '';"), 'unknown / non-text ids keep the legacy fallback');
    assert.equal(dart.includes("if (id == 'inp_name')"), false, 'input textContent is empty on Web → no seed');
    assert.equal(dart.includes("if (id == 'sw_on') return _stateText"), false, 'checkbox textContent is empty on Web → no seed');
    // The widget itself still renders _stateText first, so setText afterwards overrides the seed.
    assert.ok(dart.includes("Text(_stateText['txt_hello'] ?? '안녕 \\'세상\\' \\$1'"));
    // Stat renders label + _stateText value (seed only changes the helper, not the widget tree).
    assert.ok(dart.includes("Text(_stateText['stat_cnt'] ?? '7'"));
  });

  it('CDK-R90-01d: Web interaction matches the Flutter defaults — click uses the same initial values and setText overrides them', async () => {
    const html = buildInlinedWebHtml(U3_UI, U3_TS);
    const dom = await bootWebApp(html);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      $('btn_go').click();
      await flush();
      assert.equal(
        $('alert_msg').textContent,
        "true,false,안녕 '세상' $1,시작,LIVE,안내 메시지,오늘7,자유 텍스트,,",
        'Web getValue/getText initial composite must equal the Flutter seeded helper values'
      );
      // After setText, getText returns the stored text (Dart: _stateText[id] ?? seed → stored value).
      assert.equal(w.eval("codock.ui.getText('alert_msg')"), "true,false,안녕 '세상' $1,시작,LIVE,안내 메시지,오늘7,자유 텍스트,,");
      // Switch toggle: String(el.checked) → 'true' (Dart: _handleChange stores _inputValues first).
      $('sw_off').checked = true;
      $('sw_off').dispatchEvent(new w.Event('change', { bubbles: true }));
      await flush();
      assert.equal(w.eval("codock.ui.getValue('sw_off')"), 'true');
      assert.equal($('txt_hello').textContent, 'true');
      // Boundary: programmatic setValue('false') unchecks and getValue reads 'false' again.
      w.eval("codock.ui.setValue('sw_on', 'false')");
      assert.equal($('sw_on').checked, false);
      assert.equal(w.eval("codock.ui.getValue('sw_on')"), 'false');
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R90-01e: apps without switch / leaf-text components keep the exact R88b helper bytes', () => {
    const dart = irCore.buildFlutterDartSource(flutterInput(U3_PLAIN_UI, U3_PLAIN_TS));
    assert.ok(dart.includes(R88B_GET_VALUE), 'legacy _getValue helper must be byte-identical');
    assert.ok(dart.includes(R88B_GET_TEXT), 'legacy _getText one-liner must be byte-identical');
    assert.equal(dart.includes('if (id == '), false, 'no per-id seed lines for a plain app');

    // Direct codegen: compileTsToFlutterDart without a seed === with an empty seed === the same helper text.
    const noSeed = flutterLogic.compileTsToFlutterDart(U3_PLAIN_TS);
    const emptySeed = flutterLogic.compileTsToFlutterDart(U3_PLAIN_TS, { switchInitial: {}, textInitial: {}, statInitial: {} });
    assert.equal(emptySeed.helperMethodsDart, noSeed.helperMethodsDart);
    assert.ok(noSeed.helperMethodsDart.includes(R88B_GET_VALUE));
    assert.ok(noSeed.helperMethodsDart.includes(R88B_GET_TEXT));

    // Switch component exists but TS never calls getValue → no _getValue helper is emitted at all.
    const switchOnlyInput = flutterInput(
      {
        ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page' }, nodes: ['sw_only'] },
        sw_only: { type: { resolvedName: 'CodockSwitch' }, props: { compId: 'sw_only', label: '스위치', checked: false }, nodes: [] },
      },
      "codock.ui.onChange('sw_only', () => { codock.ui.setVisible('sw_only', true); });"
    );
    const switchOnlyDart = irCore.buildFlutterDartSource(switchOnlyInput);
    assert.equal(switchOnlyDart.includes('_getValue('), false);

    // getValue exists but the UI has no switch → legacy helper unchanged.
    const noSwitchInput = flutterInput(
      {
        ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page' }, nodes: ['inp_a'] },
        inp_a: { type: { resolvedName: 'CodockInput' }, props: { compId: 'inp_a' }, nodes: [] },
      },
      "codock.ui.onStart(() => { const v = codock.ui.getValue('inp_a'); codock.ui.setText('txt_a', v); });"
    );
    const noSwitchDart = irCore.buildFlutterDartSource(noSwitchInput);
    assert.ok(noSwitchDart.includes(R88B_GET_VALUE));
  });

  it('CDK-R90-01f: seeded ids are escaped (quote / backslash / newline / interpolation $) and the helper stays balanced', () => {
    const trickyText = "줄1\n줄2 '$x' \\end";
    const ui = {
      ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page' }, nodes: ['txt_tricky', 'sw_1'] },
      txt_tricky: { type: { resolvedName: 'CodockText' }, props: { compId: 'txt_tricky', text: trickyText }, nodes: [] },
      sw_1: { type: { resolvedName: 'CodockSwitch' }, props: { compId: 'sw_1', label: '스위치' }, nodes: [] },
    };
    const ts = "codock.ui.onStart(() => { const a = codock.ui.getText('txt_tricky'); codock.ui.setText('txt_tricky', a); codock.ui.setVisible('txt_tricky', codock.ui.getValue('sw_1') == 'true'); });";
    const dart = irCore.buildFlutterDartSource(flutterInput(ui, ts));
    const helper = dart.slice(dart.indexOf('  String _getText(String id) {'));
    const line = helper.split('\n').find((l) => l.includes("if (id == 'txt_tricky')"));
    assert.ok(line, 'seeded _getText line for txt_tricky');
    assert.ok(line.includes("'줄1\\n줄2 \\'\\$x\\' \\\\end'"), `tricky text must be Dart-escaped: ${line}`);
    assert.equal(line.includes(trickyText), false, 'raw newline / $ / quote must not leak into the Dart literal');
    assert.ok(dart.includes("if (id == 'sw_1') return 'false';"), 'default checked (undefined) is false');

    // Balanced braces/parens in the emitted helper section (light structural check).
    const helpers = flutterLogic.compileTsToFlutterDart(ts, {
      switchInitial: { sw_1: false },
      textInitial: { txt_tricky: trickyText },
      statInitial: {},
    }).helperMethodsDart;
    let depth = 0;
    for (const ch of helpers) {
      if (ch === '{' || ch === '(') depth += 1;
      else if (ch === '}' || ch === ')') depth -= 1;
      assert.ok(depth >= 0, 'helper braces must never go negative');
    }
    assert.equal(depth, 0, 'helper braces must balance');
  });

  it('CDK-R90-01g: stat label prefix + seeded text works with legacy Text alias and compId fallback to nodeId', () => {
    const ui = {
      ROOT: { type: { resolvedName: 'PageContainer' }, props: {}, nodes: ['legacy_txt', 'stat_no_comp', 'sw_no_comp'] },
      legacy_txt: { type: 'Text', props: { text: '레거시 텍스트' }, nodes: [] },
      stat_no_comp: { type: { resolvedName: 'CodockStat' }, props: { label: '점수' }, nodes: [] },
      sw_no_comp: { type: { resolvedName: 'CodockSwitch' }, props: {}, nodes: [] },
    };
    const ts = "codock.ui.onStart(() => { const a = codock.ui.getText('legacy_txt') + codock.ui.getText('stat_no_comp') + codock.ui.getValue('sw_no_comp'); codock.ui.setText('legacy_txt', a); });";
    const dart = irCore.buildFlutterDartSource(flutterInput(ui, ts));
    assert.ok(dart.includes("if (id == 'legacy_txt') return _stateText[id] ?? '레거시 텍스트';"), 'legacy Text alias seeds like CodockText');
    assert.ok(dart.includes("if (id == 'stat_no_comp') return '점수' + (_stateText[id] ?? '0');"), 'Stat defaults label 지표→실제 label, value→0');
    assert.ok(dart.includes("if (id == 'sw_no_comp') return 'false';"), 'switch nodeId fallback + default unchecked false');
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
// U4 — codock-sdk.ts checkbox getValue/setValue
// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('Round 90 — CDK-R90-02 (U4): codock-sdk checkbox getValue / setValue early-branch (non-checkbox path unchanged)', () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  let dom;
  let sdk;

  before(() => {
    dom = new JSDOM(
      '<!doctype html><html><body>' +
        '<input id="chk_off" type="checkbox">' +
        '<input id="chk_on" type="checkbox" checked>' +
        '<input id="txt" type="text" value="hi">' +
        '<textarea id="ta">ta-value</textarea>' +
        '<select id="sel"><option value="A">A</option><option value="B">B</option></select>' +
        '<div id="div_plain" data-x="1">plain</div>' +
        '</body></html>'
    );
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    sdk = createCodockSDK();
  });

  after(() => {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (dom) dom.window.close();
  });

  it('CDK-R90-02a: checkbox getValue returns String(checked) — false/true, never the form-submission value "on"', () => {
    const $ = (id) => dom.window.document.getElementById(id);
    assert.equal($('chk_off').value, 'on', 'HTML checkbox .value is the form-submission string');
    assert.equal(sdk.ui.getValue('chk_off'), 'false');
    assert.equal(sdk.ui.getValue('chk_on'), 'true');
    $('chk_off').checked = true;
    assert.equal(sdk.ui.getValue('chk_off'), 'true');
    $('chk_off').checked = false;
    assert.equal(sdk.ui.getValue('chk_off'), 'false');
  });

  it('CDK-R90-02b: checkbox setValue follows the Web truthy rule (true/1/on only; trimmed + case-insensitive)', () => {
    const el = dom.window.document.getElementById('chk_off');
    const truthy = ['true', 'TRUE', ' True ', '1', 1, true, 'on', 'ON', ' on '];
    for (const value of truthy) {
      sdk.ui.setValue('chk_off', value);
      assert.equal(el.checked, true, `setValue(${JSON.stringify(value)}) must check`);
      assert.equal(sdk.ui.getValue('chk_off'), 'true');
    }
    const falsy = ['false', 'FALSE', '0', 0, '', '   ', 'off', 'no', 'yes', '2', null, undefined, false, NaN];
    for (const value of falsy) {
      el.checked = true;
      sdk.ui.setValue('chk_off', value);
      assert.equal(el.checked, false, `setValue(${JSON.stringify(value)}) must uncheck`);
      assert.equal(sdk.ui.getValue('chk_off'), 'false');
    }
    // The form-submission `.value` string of a checkbox is never mutated by setValue.
    assert.equal(el.value, 'on');
  });

  it('CDK-R90-02c: non-checkbox elements keep the exact R88b value path (text / textarea / select)', () => {
    const $ = (id) => dom.window.document.getElementById(id);
    assert.equal(sdk.ui.getValue('txt'), 'hi');
    assert.equal(sdk.ui.getValue('ta'), 'ta-value');
    assert.equal(sdk.ui.getValue('sel'), 'A');
    sdk.ui.setValue('txt', '새 값');
    assert.equal($('txt').value, '새 값');
    assert.equal(sdk.ui.getValue('txt'), '새 값');
    sdk.ui.setValue('ta', 'multi\nline');
    assert.equal($('ta').value, 'multi\nline');
    sdk.ui.setValue('sel', 'B');
    assert.equal($('sel').value, 'B');
    assert.equal(sdk.ui.getValue('sel'), 'B');
    sdk.ui.setValue('txt', 'false');
    assert.equal($('txt').value, 'false', 'a text input still accepts the literal string "false"');
  });

  it('CDK-R90-02d: setValue never dispatches change/input events (same no-dispatch contract for checkbox and text)', () => {
    const $ = (id) => dom.window.document.getElementById(id);
    let events = 0;
    const bump = () => { events += 1; };
    $('chk_off').addEventListener('change', bump);
    $('chk_off').addEventListener('input', bump);
    $('txt').addEventListener('change', bump);
    $('txt').addEventListener('input', bump);
    try {
      sdk.ui.setValue('chk_off', 'true');
      sdk.ui.setValue('chk_off', 'false');
      sdk.ui.setValue('txt', 'quiet');
      assert.equal(events, 0, 'setValue must not emit change/input events');
    } finally {
      $('chk_off').removeEventListener('change', bump);
      $('chk_off').removeEventListener('input', bump);
      $('txt').removeEventListener('change', bump);
      $('txt').removeEventListener('input', bump);
    }
  });

  it('CDK-R90-02e: missing ids and non-checkbox elements are safe (no throw; legacy value path untouched)', () => {
    assert.equal(sdk.ui.getValue('missing_id'), '');
    assert.doesNotThrow(() => sdk.ui.setValue('missing_id', 'x'));
    // A plain div is not a checkbox, so the legacy `el.value = value` path runs exactly as in R88b
    // (the DOM element gets an expando `.value`; no checkbox branch is taken).
    assert.doesNotThrow(() => sdk.ui.setValue('div_plain', 'x'));
    assert.equal(dom.window.document.getElementById('div_plain').value, 'x');
    sdk.ui.setValue('div_plain', 'false');
    assert.equal(sdk.ui.getValue('div_plain'), 'false');
  });

  it('CDK-R90-02f: source guard — checkbox early-branch exists and the non-checkbox path stays unchanged', () => {
    const src = readTextLf(path.join('sdk', 'codock-sdk.ts'));
    assert.ok(src.includes("const TRUTHY_SWITCH_VALUES = new Set(['true', '1', 'on']);"));
    assert.match(src, /return el\.type === 'checkbox' \? String\(\(el as HTMLInputElement\)\.checked\) : \(el\.value \?\? ''\);/);
    assert.match(src, /if \(el\.type === 'checkbox'\) \{\n\s+\(el as HTMLInputElement\)\.checked = isTruthySwitchValue\(value\);\n\s+return;\n\s+\}\n\s+el\.value = value;/);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
// U5 — formatProgressPercent (Web label rounding + clamp)
// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('Round 90 — CDK-R90-03 (U5): Web progress label formatProgressPercent (Math.round + 0..100 clamp)', () => {
  it('CDK-R90-03a: formatProgressPercent normal + boundary values', () => {
    const f = irCore.formatProgressPercent;
    assert.equal(typeof f, 'function');
    const cases = [
      [0, '0%'],
      [100, '100%'],
      [60, '60%'],
      [33.333333333333336, '33%'],
      [66.66666666666666, '67%'],
      [49.4, '49%'],
      [49.5, '50%'],
      [50.5, '51%'],
      [99.5, '100%'],
      [99.4, '99%'],
      [0.4, '0%'],
      [0.5, '1%'],
      [-10, '0%'],
      [-0.4, '0%'],
      [100.4, '100%'],
      [250, '100%'],
      ['33.6', '34%'],
      [' 40 ', '40%'],
      ['abc', '0%'],
      ['', '0%'],
      [null, '0%'],
      [undefined, '0%'],
      [Number.NaN, '0%'],
      [Number.POSITIVE_INFINITY, '0%'],
      [Number.NEGATIVE_INFINITY, '0%'],
      [true, '1%'],
      [false, '0%'],
    ];
    for (const [input, expected] of cases) {
      assert.equal(f(input), expected, `formatProgressPercent(${String(input)})`);
    }
    // Output never carries a decimal point or a negative sign.
    for (const raw of [1 / 3, 2 / 3, 1 / 7, 99.999, -0.0001]) {
      const out = f(raw * 100);
      assert.match(out, /^(?:0|[1-9][0-9]?|100)%$/, `bad label for ${raw * 100}: ${out}`);
    }
  });

  it('CDK-R90-03b: initial HTML render rounds only the label (width / aria-valuenow keep their precision)', () => {
    const htmlFor = (value) =>
      irCore.buildHtmlBodyFromUiJson(
        JSON.stringify({
          ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page' }, nodes: ['prog_x'] },
          prog_x: { type: { resolvedName: 'CodockProgress' }, props: { compId: 'prog_x', label: '진행률', value }, nodes: [] },
        })
      );
    const third = htmlFor(33.333333333333336);
    assert.ok(third.includes('<span id="prog_x_label">33%</span>'), 'label must be rounded');
    assert.equal(third.includes('33.333333333333336%<'), false, 'raw float tail must not appear in the label');
    assert.ok(third.includes('style="width:33.333333333333336%;'), 'width keeps the original precision');
    assert.ok(third.includes('aria-valuenow="33.333333333333336"'), 'aria-valuenow keeps the original precision');

    const twoThirds = htmlFor(66.66666666666666);
    assert.ok(twoThirds.includes('<span id="prog_x_label">67%</span>'));
    assert.ok(twoThirds.includes('style="width:66.66666666666666%;'));

    assert.ok(htmlFor(60).includes('<span id="prog_x_label">60%</span>'), 'integer snapshot stays identical');
    assert.ok(htmlFor('not-a-number').includes('<span id="prog_x_label">60%</span>'), 'non-numeric falls back to 60 like R88b');
    assert.ok(htmlFor(150).includes('<span id="prog_x_label">100%</span>'), 'clamped to 100');
    assert.ok(htmlFor(-5).includes('<span id="prog_x_label">0%</span>'), 'clamped to 0');
  });

  it('CDK-R90-03c: Web runtime setProgress rounds the label, keeps width precision and clamps 0..100', async () => {
    const html = buildInlinedWebHtml(U3_UI, U3_TS);
    const dom = await bootWebApp(html);
    const w = dom.window;
    const $ = (id) => w.document.getElementById(id);
    try {
      assert.equal($('prog_main_label').textContent, '33%', 'initial render label is already rounded');
      assert.equal($('prog_main').style.width, '33.333333333333336%', 'initial width keeps precision');

      w.eval('codock.ui.setProgress("prog_main", 100 / 3)');
      assert.equal($('prog_main_label').textContent, '33%');
      assert.equal($('prog_main').style.width, '33.333333333333336%', 'runtime width keeps precision');

      w.eval('codock.ui.setProgress("prog_main", 200 / 3)');
      assert.equal($('prog_main_label').textContent, '67%');

      w.eval('codock.ui.setProgress("prog_main", 49.5)');
      assert.equal($('prog_main_label').textContent, '50%');

      w.eval('codock.ui.setProgress("prog_main", -20)');
      assert.equal($('prog_main_label').textContent, '0%');
      assert.equal($('prog_main').style.width, '0%');

      w.eval('codock.ui.setProgress("prog_main", 250)');
      assert.equal($('prog_main_label').textContent, '100%');
      assert.equal($('prog_main').style.width, '100%');

      w.eval('codock.ui.setProgress("prog_main", "abc")');
      assert.equal($('prog_main_label').textContent, '0%');
      assert.equal($('prog_main').style.width, '0%');

      w.eval('codock.ui.setProgress("prog_main", NaN)');
      assert.equal($('prog_main_label').textContent, '0%');

      w.eval('codock.ui.setProgress("prog_main", Infinity)');
      assert.match($('prog_main_label').textContent, /^(?:0|100)%$/);
      assert.equal($('prog_main_label').textContent, '100%');
      assert.equal($('prog_main').style.width, '100%');

      // Missing id / missing label are no-ops (no throw).
      assert.doesNotThrow(() => w.eval('codock.ui.setProgress("missing_prog", 50)'));
    } finally {
      dom.window.close();
    }
  });

  it('CDK-R90-03d: Flutter progress label policy is untouched (no percent Text label added; R88b live bar preserved)', () => {
    const ui = {
      ROOT: { type: { resolvedName: 'PageContainer' }, props: { compId: 'page' }, nodes: ['prog_only'] },
      prog_only: { type: { resolvedName: 'CodockProgress' }, props: { compId: 'prog_only', label: '진행률', value: 33.333333333333336 }, nodes: [] },
    };
    const ts = "codock.ui.onStart(() => { codock.ui.setProgress('prog_only', 100 / 3); });";
    const dart = irCore.buildFlutterDartSource(flutterInput(ui, ts));
    assert.equal(dart.includes("_label"), false, 'Flutter must not emit a percent label element (snapshot-preserving policy)');
    assert.equal(dart.includes("Text('$pct%')"), false);
    assert.equal(dart.includes("Text('${pct}%')"), false);
    assert.ok(dart.includes("FractionallySizedBox(alignment: Alignment.centerLeft, widthFactor: (_progressValues['prog_only'] ?? 0.3300).clamp(0.0, 1.0).toDouble()"), 'R88b live bar stays');
    assert.ok(dart.includes("final normalized = n.isFinite ? (n.clamp(0, 100) / 100.0) : 0.0;"), 'Flutter _setProgress stays unchanged');
    const source = readTextLf(path.join('sdk', 'ir-core.ts'));
    assert.ok(source.includes("return `${Math.round(clamped)}%`;"), 'formatProgressPercent must round + clamp');
  });

  it('CDK-R90-03e: R88b progress snapshot contract stays green (attendance fixture 0/20/…/100 labels and 1/3 width)', () => {
    // Guard the exact assertions other suites rely on: the fixture app label still renders via formatProgressPercent.
    const spec = JSON.parse(readTextLf(path.join('tests', 'fixtures', 'codock-round88b-class-attendance-board.spec.json')).replace(/^\uFEFF/, ''));
    const html = irCore.buildHtmlBodyFromUiJson(spec.uiJson);
    assert.match(html, /<span id="prog_att_label">0%<\/span>/);
    assert.match(html, /width:0%;background:#22D3EE;/);
    assert.match(html, /<span id="prog_hw_label">\d+%<\/span>/);
    assert.equal(/<span id="prog_hw_label">\d+\.\d+%<\/span>/.test(html), false, 'no decimal label tail in the fixture HTML');
  });
});
