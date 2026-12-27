// Round 91 — CDK-R91 real-measurement fixes from Track 52 (Track 56)
//
//   CDK-R91-01: generated dispose() now disposes every TextEditingController in `_textControllers`
//               (R90 cancelled only `_timers`, so controllers leaked on unmount).
//   CDK-R91-02: every generated setState path is guarded for unmount (`if (!mounted) return;` in
//               `_handleChange`; `_startInterval` also cancels immediately when created after
//               dispose). R90 threw `setState() called after dispose()` on a post-unmount callback.
//   CDK-R91-03: codock-sdk `ui.onChange` reports String(el.checked) ('true'/'false') for checkboxes
//               — the same value as ui.getValue (CDK-R90-02) and the Web runtime readVal() — instead
//               of el.value ('on'). Non-checkbox elements keep the exact R90 `el.value` path.
//
// Everything runs on Node 22 without a Flutter SDK or network. CRLF-safe: inputs are LF-normalized.

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

const DISPOSE_CONTROLLER_LOOP = [
  '    for (final tc in _textControllers.values) {',
  '      tc.dispose();',
  '    }',
  '    _textControllers.clear();',
].join('\n');

const fullLogic = (logic) =>
  [logic.stateFieldsDart, logic.lifecycleDart, logic.helperMethodsDart, logic.userFunctionsDart, logic.handlersDart]
    .filter(Boolean)
    .join('\n');

// ── R91 fixture: inputs + switch + text + button with async delay, interval and change handler ──
const R91_UI = {
  ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { compId: 'page', background: '#0A0D14', padding: 24 }, nodes: ['txt_status', 'txt_tick', 'inp_note', 'inp_title', 'card_sw', 'btn_go', 'prog_main'], linkedNodes: {} },
  txt_status: { type: { resolvedName: 'CodockText' }, isCanvas: false, props: { compId: 'txt_status', text: '대기' }, parent: 'ROOT', nodes: [] },
  txt_tick: { type: { resolvedName: 'CodockText' }, isCanvas: false, props: { compId: 'txt_tick', text: '0' }, parent: 'ROOT', nodes: [] },
  inp_note: { type: { resolvedName: 'CodockInput' }, isCanvas: false, props: { compId: 'inp_note', placeholder: '메모', defaultValue: '' }, parent: 'ROOT', nodes: [] },
  inp_title: { type: { resolvedName: 'CodockInput' }, isCanvas: false, props: { compId: 'inp_title', placeholder: '제목', defaultValue: '' }, parent: 'ROOT', nodes: [] },
  card_sw: { type: { resolvedName: 'CardBox' }, isCanvas: false, props: { compId: 'card_sw', title: '설정' }, parent: 'ROOT', nodes: ['sw_flag'] },
  sw_flag: { type: { resolvedName: 'CodockSwitch' }, isCanvas: false, props: { compId: 'sw_flag', label: '켜기', checked: false }, parent: 'card_sw', nodes: [] },
  btn_go: { type: { resolvedName: 'CodockButton' }, isCanvas: false, props: { compId: 'btn_go', label: '실행', variant: 'primary' }, parent: 'ROOT', nodes: [] },
  prog_main: { type: { resolvedName: 'CodockProgress' }, isCanvas: false, props: { compId: 'prog_main', label: '진행률', value: 20 }, parent: 'ROOT', nodes: [] },
};

const R91_TS = `let ticks = 0;
let visible = true;
codock.ui.onStart(async (): Promise<void> => {
  await codock.delay(250);
  codock.ui.setText('txt_status', 'start-delayed');
  setInterval(() => {
    ticks = ticks + 1;
    codock.ui.setText('txt_tick', String(ticks));
    codock.ui.setVisible('txt_tick', visible);
    codock.ui.setProgress('prog_main', ticks * 10);
  }, 100);
});
codock.ui.onClick('btn_go', async (): Promise<void> => {
  await codock.delay(300);
  codock.ui.setText('txt_status', 'click-delayed');
  codock.ui.setValue('sw_flag', 'true');
  codock.toast('done', 'info');
});
codock.ui.onChange('sw_flag', () => {
  visible = codock.ui.getValue('sw_flag') == 'true';
  codock.ui.setText('txt_status', 'sw:' + codock.ui.getValue('sw_flag'));
});
codock.ui.onChange('inp_note', (v) => {
  codock.ui.setText('txt_status', String(v));
});
`;

const flutterInput = (uiJson, tsCode) => ({
  id: 'r91-fixture-app',
  name: 'R91 수명주기 검증',
  projectKind: 'bodock-flutter',
  uiJson: JSON.stringify(uiJson),
  tsCode,
});

// Every generated `setState(` must sit inside a method whose earlier lines return on `!mounted`.
function unguardedSetStateLines(dart) {
  const lines = LF(dart).split('\n');
  const methodBoundary = /^ {2}(?:@override|void |Future<[^>]+> |String |num |int |bool |dynamic |Widget |Timer |TextEditingController )/;
  const bad = [];
  lines.forEach((line, i) => {
    if (!line.includes('setState(')) return;
    let guarded = false;
    for (let j = i - 1; j >= 0; j -= 1) {
      const prev = lines[j];
      if (methodBoundary.test(prev) && !prev.includes('setState(')) break;
      if (prev.trim() === 'if (!mounted) return;') {
        guarded = true;
        break;
      }
      if (prev.trim().startsWith('} else if (mounted)') || prev.trim().startsWith('if (mounted)')) {
        guarded = true;
        break;
      }
    }
    if (!guarded) bad.push(`${i + 1}: ${line.trim()}`);
  });
  return bad;
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let cursor = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx < 0) break;
    count += 1;
    cursor = idx + needle.length;
  }
  return count;
}

function braceBalance(src) {
  const stripped = src.replace(/'(?:\\.|[^'\\])*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
  let depth = 0;
  let min = 0;
  for (const ch of stripped) {
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth < min) min = depth;
    }
  }
  return { depth, min };
}

// ═════════════════════════════════════════════════════════════════════════════════════════════
// CDK-R91-01 — generated dispose() disposes _textControllers
// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('Round 91 — CDK-R91-01: generated dispose() disposes _textControllers (no controller leak on unmount)', () => {
  it('CDK-R91-01a: an app without timers still emits dispose() that disposes _textControllers (no _timers lines)', () => {
    const logic = flutterLogic.compileTsToFlutterDart("codock.toast('x', 'info');");
    const lifecycle = logic.lifecycleDart;
    assert.ok(lifecycle.includes('  @override\n  void dispose() {'), 'dispose() must be emitted even without a timer');
    assert.ok(lifecycle.includes(DISPOSE_CONTROLLER_LOOP), 'dispose() must iterate _textControllers.values and dispose each');
    assert.ok(lifecycle.includes('    _textControllers.clear();'));
    assert.ok(lifecycle.includes('    super.dispose();'));
    assert.equal(lifecycle.includes('_timers'), false, 'no timer lines when no timer is used');
    assert.equal(lifecycle.includes('Timer'), false, 'no Timer reference without dart:async');
  });

  it('CDK-R91-01b: with setInterval, dispose() cancels timers BEFORE disposing controllers (single super.dispose)', () => {
    const logic = flutterLogic.compileTsToFlutterDart("setInterval(() => { codock.toast('t', 'info'); }, 500);");
    const lifecycle = logic.lifecycleDart;
    const cancelIdx = lifecycle.indexOf('    for (final t in _timers) {');
    const timersClearIdx = lifecycle.indexOf('    _timers.clear();');
    const controllerIdx = lifecycle.indexOf('    for (final tc in _textControllers.values) {');
    const controllersClearIdx = lifecycle.indexOf('    _textControllers.clear();');
    const superIdx = lifecycle.indexOf('    super.dispose();');
    assert.ok(cancelIdx >= 0 && lifecycle.includes('      t.cancel();'), 'timer cancel loop must stay');
    assert.ok(timersClearIdx > cancelIdx);
    assert.ok(controllerIdx > timersClearIdx, 'timers cancelled first, then controllers disposed');
    assert.ok(controllersClearIdx > controllerIdx);
    assert.ok(superIdx > controllersClearIdx, 'super.dispose() last');
    assert.equal(countOccurrences(lifecycle, 'void dispose()'), 1);
    assert.equal(countOccurrences(lifecycle, 'super.dispose();'), 1);
    assert.equal(countOccurrences(lifecycle, 'tc.dispose();'), 1, 'exactly one controller dispose loop');
    assert.equal(countOccurrences(lifecycle, 't.cancel();'), 1, 'exactly one timer cancel loop');
    assert.deepEqual(braceBalance(lifecycle), { depth: 0, min: 0 });
  });

  it('CDK-R91-01c: the full generated app declares _textControllers, creates per-input controllers and disposes every one', () => {
    const dart = irCore.buildFlutterDartSource(flutterInput(R91_UI, R91_TS));
    assert.match(dart, /final Map<String, TextEditingController> _textControllers = \{\};/);
    assert.match(dart, /TextEditingController _textControllerFor\(String id\) \{\n\s+final existing = _textControllers\[id\];\n\s+if \(existing != null\) return existing;\n\s+final created = TextEditingController\(text: _inputValues\[id\] \?\? ''\);\n\s+_textControllers\[id\] = created;\n\s+return created;\n\s+\}/);
    assert.ok(dart.includes(DISPOSE_CONTROLLER_LOOP), 'dispose loop must be in the assembled app');
    assert.equal(countOccurrences(dart, 'void dispose()'), 1, 'single dispose() for the generated State');
    assert.ok(dart.includes("TextField(controller: _textControllerFor('inp_note')"));
    assert.ok(dart.includes("TextField(controller: _textControllerFor('inp_title')"));
    assert.equal(dart.includes('_textControllers = <String, TextEditingController>{}'), false, 'no eager map re-init');
    assert.equal(dart.includes('.dispose();\n    }\n    _textControllers.clear();\n    super.dispose();'), true);
    // The only TextEditingController disposals are inside the dispose() loop (never during build/typing).
    assert.equal(countOccurrences(dart, 'tc.dispose();'), 1);
    assert.equal(countOccurrences(dart, 'super.dispose();'), 1);
    assert.equal(countOccurrences(dart, '.dispose();'), 2, 'only tc.dispose() + super.dispose()');
  });

  it('CDK-R91-01d: dispose() is emitted for empty TS and still balances braces (R88b reserved identifiers safe)', () => {
    const empty = flutterLogic.compileTsToFlutterDart('');
    assert.ok(empty.lifecycleDart.includes('  @override\n  void dispose() {'));
    assert.ok(empty.lifecycleDart.includes(DISPOSE_CONTROLLER_LOOP));
    assert.equal(empty.hasLogic, false);
    assert.deepEqual(braceBalance(empty.lifecycleDart), { depth: 0, min: 0 });

    const collision = flutterLogic.compileTsToFlutterDart('let _textControllers = 1; let _textControllerFor = 2; _textControllers = _textControllerFor + 1;');
    assert.match(collision.stateFieldsDart, /_v__textControllers\s*=/);
    assert.ok(collision.lifecycleDart.includes(DISPOSE_CONTROLLER_LOOP), 'user variable rename must not affect dispose()');
    assert.equal(collision.lifecycleDart.includes('_v__textControllers.values'), false);
  });

  it('CDK-R91-01e: source guard — dispose is pushed unconditionally, after the optional timer lines', () => {
    const src = readTextLf(path.join('sdk', 'flutter-logic-codegen.ts'));
    const disposeSrc = src.slice(src.indexOf('  const disposeLines: string[]'), src.indexOf('  // 9) Assemble helper methods'));
    assert.match(disposeSrc, /^  const disposeLines: string\[\] = \['  @override', '  void dispose\(\) \{'];\n  if \(emitter\.flags\.usesAsyncTimer\) \{\n    disposeLines\.push\(\n      '    for \(final t in _timers\) \{',\n      '      t\.cancel\(\);',\n      '    \}',\n      '    _timers\.clear\(\);'\n    \);\n  \}\n  disposeLines\.push\(\n    '    for \(final tc in _textControllers\.values\) \{',\n    '      tc\.dispose\(\);',\n    '    \}',\n    '    _textControllers\.clear\(\);',\n    '    super\.dispose\(\);',\n    '  \}'\n  \);\n  lifecycleParts\.push\(disposeLines\.join\('\\n'\)\);/);
    assert.equal(/if \(emitter\.flags\.usesAsyncTimer\) \{\n\s+lifecycleParts\.push\(\n\s+`  @override\\n  void dispose/.test(src), false, 'R90 timer-only dispose block must be gone');
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
// CDK-R91-02 — mounted guards on every generated setState path (unmount after async timer/delay)
// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('Round 91 — CDK-R91-02: every generated setState path is mounted-guarded (no setState after dispose)', () => {
  it('CDK-R91-02a: _handleChange returns on !mounted before setState (with and without change handlers)', () => {
    const withChange = flutterLogic.compileTsToFlutterDart("codock.ui.onChange('sw', (v) => { codock.ui.setText('out', v); });");
    assert.ok(
      withChange.handlersDart.includes(
        "  void _handleChange(String componentId, String value) {\n    if (!mounted) return;\n    setState(() {\n      _inputValues[componentId] = value;"
      ),
      'change-handler variant must guard setState'
    );
    const withoutChange = flutterLogic.compileTsToFlutterDart("codock.ui.onClick('btn', () => { codock.toast('x', 'info'); });");
    assert.ok(
      withoutChange.handlersDart.includes(
        "  void _handleChange(String componentId, String value) {\n    if (!mounted) return;\n    setState(() {\n      _inputValues[componentId] = value;"
      ),
      'no-change-handler variant must also guard setState'
    );
    const noLogic = flutterLogic.compileTsToFlutterDart('');
    assert.ok(noLogic.handlersDart.includes('  void _handleChange(String componentId, String value) {\n    if (!mounted) return;\n    setState(() {'));
  });

  it('CDK-R91-02b: every setState( in the full generated logic (timers + delay + onChange + setText/Visible/Value/Progress) is guarded', () => {
    const input = flutterInput(R91_UI, R91_TS);
    // `_CodockTitleBarState` is the fixed standalone title-bar scaffold: its setState runs only from
    // the synchronous onTap (_handleToggleMaximize), never from an async timer / delayed path.
    const stripTitleBar = (dart) => LF(dart).replace(/class _CodockTitleBarState extends State<_CodockTitleBar> \{[\s\S]*?\n\}\n/, '');
    for (const [label, dart] of [
      ['flutter.BDM', irCore.buildFlutterDartSource(input)],
      ['standalone', irCore.buildFlutterStandaloneDartSource(input)],
    ]) {
      const guardedDart = stripTitleBar(dart);
      assert.equal(guardedDart.includes('_isMaximized'), false, 'title bar scaffold must be stripped for this scan');
      const bad = unguardedSetStateLines(guardedDart);
      assert.deepEqual(bad, [], `${label}: unguarded setState lines: ${bad.join(' | ')}`);
      const count = (guardedDart.match(/setState\(/g) || []).length;
      assert.ok(count >= 5, `${label}: expected helper + _handleChange setState sites, got ${count}`);
      assert.deepEqual(braceBalance(guardedDart), { depth: 0, min: 0 });
    }
  });

  it('CDK-R91-02c: all state-mutating helpers keep their !mounted guards; toast / unavailable popup / _onStart stay guarded', () => {
    const logic = flutterLogic.compileTsToFlutterDart(R91_TS);
    const helpers = logic.helperMethodsDart;
    for (const [name, bodyHead] of [
      ['_setText', '  void _setText(String id, dynamic value) {\n    if (!mounted) return;\n    setState(() => _stateText[id] = _toText(value));\n  }'],
      ['_setVisible', '  void _setVisible(String id, dynamic visible) {\n    if (!mounted) return;\n    setState(() => _visibleMap[id] = _isTruthy(visible));\n  }'],
      ['_setProgress', '  void _setProgress(String id, dynamic pct) {\n    if (!mounted) return;\n    final n = _toNum(pct);'],
    ]) {
      assert.ok(helpers.includes(bodyHead), `${name} must keep the mounted guard`);
    }
    assert.match(helpers, /void _setValue\(String id, dynamic value\) \{\n\s+if \(!mounted\) return;\n\s+setState\(\(\) \{/);
    assert.match(helpers, /else if \(mounted\) \{\n\s+ScaffoldMessenger\.maybeOf\(context\)\?\.showSnackBar/);
    assert.match(logic.lifecycleDart, /if \(mounted\) _onStart\(\);/);
    // _showUnavailable is emitted when an IPC-backed API (kv) is used; its dialog stays guarded.
    const kvLogic = flutterLogic.compileTsToFlutterDart("codock.kv.set('k', 'v');");
    assert.match(kvLogic.helperMethodsDart, /void _showUnavailable\(\[String\? feature\]\) \{[\s\S]*?if \(!mounted\) return;\n\s+showDialog<void>\(/);
  });

  it('CDK-R91-02d: _startInterval self-cancels when unmounted and never registers a post-dispose timer', () => {
    const logic = flutterLogic.compileTsToFlutterDart('setInterval(() => { codock.toast("t", "info"); }, 100);');
    const helper = logic.helperMethodsDart.slice(logic.helperMethodsDart.indexOf('  Timer _startInterval('));
    const block = helper.slice(0, helper.indexOf('\n  }') + 4);
    const cbCheck = block.indexOf('      if (!mounted) {\n        timer.cancel();\n        return;\n      }\n      cb(timer);');
    const createCheck = block.indexOf('    if (!mounted) {\n      t.cancel();\n      return t;\n    }\n    _timers.add(t);');
    assert.ok(cbCheck >= 0, 'tick callback must cancel itself when !mounted before calling cb');
    assert.ok(createCheck >= 0, 'timer created after dispose must be cancelled immediately and not added to _timers');
    assert.ok(createCheck > cbCheck, 'callback guard precedes the creation guard');
    assert.equal(block.includes('_timers.add(t);\n'), true);
    assert.ok(block.indexOf('_timers.add(t);') > block.indexOf('      t.cancel();\n      return t;'));
  });

  it('CDK-R91-02e: async codock.delay handlers emit Future.delayed + guarded helpers (no raw setState in handler bodies)', () => {
    const logic = flutterLogic.compileTsToFlutterDart(
      "codock.ui.onClick('btn_go', async (): Promise<void> => {\n  await codock.delay(300);\n  codock.ui.setText('txt_status', 'late');\n});"
    );
    assert.ok(logic.handlersDart.includes('Future<void> _onClick_btn_go() async {'));
    assert.ok(logic.handlersDart.includes('await Future<void>.delayed(Duration(milliseconds: _toSafeInt(300, 0, 0)))'));
    assert.ok(logic.handlersDart.includes("_setText('txt_status', 'late');"));
    const start = logic.handlersDart.indexOf('  Future<void> _onClick_btn_go() async {');
    const end = logic.handlersDart.indexOf('\n  }', start);
    const handlerBlock = logic.handlersDart.slice(start, end + 4);
    assert.ok(handlerBlock.includes("_setText('txt_status', 'late');"));
    assert.equal(handlerBlock.includes('setState('), false, 'handler body never calls setState directly');
    assert.match(logic.helperMethodsDart, /void _setText\(String id, dynamic value\) \{\n\s+if \(!mounted\) return;/);
  });

  it('CDK-R91-02f: _handleChange still stores input/switch values (mapping unchanged apart from the guard)', () => {
    const logic = flutterLogic.compileTsToFlutterDart("codock.ui.onChange('sw', () => {});");
    const block = logic.handlersDart.slice(logic.handlersDart.indexOf('  void _handleChange('));
    assert.ok(
      block.includes(
        "    setState(() {\n      _inputValues[componentId] = value;\n      if (value == 'true' || value == 'false') {\n        _switchValues[componentId] = value == 'true';\n      }\n    });\n    switch (componentId) {"
      )
    );
    assert.equal(countOccurrences(block, 'if (!mounted) return;'), 1);
    assert.equal(countOccurrences(block, 'setState('), 1);
    const src = readTextLf(path.join('sdk', 'flutter-logic-codegen.ts'));
    const handleSrc = src.slice(src.indexOf('  const handleChangeDart ='), src.indexOf('  // 7) Assemble state fields'));
    assert.equal(countOccurrences(handleSrc, '`    if (!mounted) return;\\n` +\n        `    setState(() {\\n` +'), 2, 'both _handleChange variants carry the guard');
    assert.equal(countOccurrences(handleSrc, '`    setState(() {\\n` +'), 2, 'both variants still setState');
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
// CDK-R91-03 — codock-sdk ui.onChange checkbox parity
// ═════════════════════════════════════════════════════════════════════════════════════════════
describe('Round 91 — CDK-R91-03: codock-sdk ui.onChange reports String(el.checked) for checkboxes', () => {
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

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const fireInput = (id) => {
    const el = dom.window.document.getElementById(id);
    el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };

  it('CDK-R91-03a: checkbox onChange delivers String(checked) — "true"/"false", never the form-submission "on"', async () => {
    const $ = (id) => dom.window.document.getElementById(id);
    const chk = $('chk_off');
    assert.equal(chk.value, 'on', 'HTML checkbox .value is the form-submission string');
    const seen = [];
    const off = sdk.ui.onChange('chk_off', (value) => {
      seen.push(value);
    });
    try {
      fireInput('chk_off');
      await flush();
      assert.deepEqual(seen, ['false'], 'unchecked checkbox must report "false" (R90 reported "on")');

      chk.checked = true;
      fireInput('chk_off');
      await flush();
      assert.deepEqual(seen, ['false', 'true'], 'checked checkbox must report "true"');

      chk.checked = false;
      fireInput('chk_off');
      await flush();
      assert.deepEqual(seen, ['false', 'true', 'false']);
      assert.equal(seen.includes('on'), false);
      assert.equal(chk.value, 'on', 'onChange must never mutate the DOM value');
    } finally {
      off();
    }
  });

  it('CDK-R91-03b: onChange value always equals ui.getValue(id) at event time (incl. setValue + event)', async () => {
    const $ = (id) => dom.window.document.getElementById(id);
    const chk = $('chk_off');
    const seen = [];
    const off = sdk.ui.onChange('chk_off', (value) => {
      seen.push([value, sdk.ui.getValue('chk_off')]);
    });
    try {
      for (const next of ['true', 'false', 'on', '1', '0', 'off', '', ' TRUE ']) {
        sdk.ui.setValue('chk_off', next);
        fireInput('chk_off');
        await flush();
      }
      for (const [reported, current] of seen) {
        assert.equal(reported, current, 'onChange payload must match ui.getValue');
        assert.ok(reported === 'true' || reported === 'false', `checkbox payload must be true/false, got ${reported}`);
      }
      assert.deepEqual(seen.map(([reported]) => reported), ['true', 'false', 'true', 'true', 'false', 'false', 'false', 'true']);
      assert.equal(chk.value, 'on');
      // Initial checked attribute: chk_on without any event still reads 'true' through getValue.
      assert.equal(sdk.ui.getValue('chk_on'), 'true');
    } finally {
      off();
    }
  });

  it('CDK-R91-03c: non-checkbox elements (text / textarea / select) keep the exact R90 el.value path + async microtask dispatch', async () => {
    const $ = (id) => dom.window.document.getElementById(id);
    const textSeen = [];
    const taSeen = [];
    const selSeen = [];
    const offText = sdk.ui.onChange('txt', (v) => textSeen.push(v));
    const offTa = sdk.ui.onChange('ta', (v) => taSeen.push(v));
    const offSel = sdk.ui.onChange('sel', (v) => selSeen.push(v));
    try {
      // Dispatch returns before the handler runs (Promise.resolve().then microtask), same as R90.
      fireInput('txt');
      assert.deepEqual(textSeen, [], 'handler must run asynchronously in a microtask');
      await flush();
      assert.deepEqual(textSeen, ['hi']);

      $('txt').value = '새 값';
      fireInput('txt');
      await flush();
      assert.deepEqual(textSeen, ['hi', '새 값']);

      $('ta').value = 'multi\nline';
      fireInput('ta');
      await flush();
      assert.deepEqual(taSeen, ['multi\nline']);

      $('sel').value = 'B';
      fireInput('sel');
      await flush();
      assert.deepEqual(selSeen, ['B']);

      $('txt').value = 'false';
      fireInput('txt');
      await flush();
      assert.deepEqual(textSeen, ['hi', '새 값', 'false'], 'a text input still reports the literal string "false"');
    } finally {
      offText();
      offTa();
      offSel();
    }
  });

  it('CDK-R91-03d: cleanup detaches the checkbox listener; missing id is a safe no-op; single input event per dispatch', async () => {
    let calls = 0;
    const off = sdk.ui.onChange('chk_off', () => {
      calls += 1;
    });
    fireInput('chk_off');
    await flush();
    assert.equal(calls, 1, 'exactly one call per input event');
    off();
    dom.window.document.getElementById('chk_off').checked = true;
    fireInput('chk_off');
    await flush();
    assert.equal(calls, 1, 'cleanup must remove the listener');

    const missing = sdk.ui.onChange('missing_id', () => {
      throw new Error('must never run');
    });
    assert.equal(typeof missing, 'function');
    assert.doesNotThrow(() => missing());
  });

  it('CDK-R91-03e: async checkbox handler rejection is swallowed like the non-checkbox path (CDK-R60-07)', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const off = sdk.ui.onChange('chk_off', async () => {
      throw new Error('r91 async handler rejection');
    });
    try {
      fireInput('chk_off');
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(unhandled.length, 0, 'onChange must catch async handler rejections');
      assert.equal(dom.window.document.getElementById('chk_off').value, 'on');
    } finally {
      off();
      process.removeListener('unhandledRejection', onUnhandled);
    }
  });

  it('CDK-R91-03f: source guard — checkbox branch reports String(checked) and the legacy el.value line stays intact', () => {
    const src = readTextLf(path.join('sdk', 'codock-sdk.ts'));
    assert.match(
      src,
      /if \(el\.type === 'checkbox'\) \{\n\s+const checked = String\(\(el as HTMLInputElement\)\.checked\);\n\s+void Promise\.resolve\(\)\.then\(\(\) => handler\(checked\)\)\.catch\(\(\) => \{/,
      'checkbox onChange branch must pass String(el.checked)'
    );
    // R60-07 / R84-04 anchors: the non-checkbox line stays byte-identical.
    assert.match(src, /void Promise\.resolve\(\)\.then\(\(\) => handler\(el\.value\)\)\.catch/);
    assert.match(src, /onChange\(id: string, handler: \(value: string\) => void \| Promise<void>\): \(\) => void;/);
    // The checkbox branch must not return el.value ('on').
    assert.equal(src.includes("handler(el.type === 'checkbox'"), false);
  });

  it('CDK-R91-03g: Web runtime readVal() and the SDK onChange payload agree on the same checkbox state', async () => {
    const ui = {
      ROOT: { type: { resolvedName: 'PageContainer' }, props: {}, nodes: ['sw', 'out'] },
      sw: { type: { resolvedName: 'CodockSwitch' }, props: { compId: 'sw', label: '켜기', checked: false }, nodes: [] },
      out: { type: { resolvedName: 'CodockText' }, props: { compId: 'out', text: '대기' }, nodes: [] },
    };
    const ts = "codock.ui.onChange('sw', (v) => { codock.ui.setText('out', String(v)); });";
    const bundle = irCore.assembleWebBundleFiles(
      { id: 'r91-onchange-parity', name: 'R91 onChange', projectKind: 'bodock-web', uiJson: JSON.stringify(ui), tsCode: ts },
      irTranspiler.transpileCodockTs(ts)
    );
    const html = irCore.inlineHtmlAssets(bundle.html, { css: bundle.css, js: bundle.js, assets: [], injectCssIfMissing: true, injectJsIfMissing: true });
    const webDom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true });
    await new Promise((resolve) => {
      if (webDom.window.document.readyState === 'complete') resolve();
      else webDom.window.addEventListener('load', () => resolve());
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    try {
      const w = webDom.window;
      const webChk = w.document.getElementById('sw');
      const sdkChk = dom.window.document.getElementById('chk_off');
      let sdkPayload = null;
      const off = sdk.ui.onChange('chk_off', (v) => {
        sdkPayload = v;
      });
      for (const next of [false, true, false]) {
        webChk.checked = next;
        webChk.dispatchEvent(new w.Event('input', { bubbles: true }));
        webChk.dispatchEvent(new w.Event('change', { bubbles: true }));
        sdkChk.checked = next;
        fireInput('chk_off');
        await new Promise((resolve) => setTimeout(resolve, 0));
        const webText = w.document.getElementById('out').textContent;
        assert.equal(webText, String(next), 'Web runtime readVal() delivers String(checked)');
        assert.equal(sdkPayload, webText, 'SDK ui.onChange must deliver the same payload as the Web runtime');
        assert.equal(sdkPayload, sdk.ui.getValue('chk_off'));
      }
      off();
    } finally {
      webDom.window.close();
    }
  });
});
