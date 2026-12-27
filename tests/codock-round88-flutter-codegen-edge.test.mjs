// Round 88 — Codock Flutter logic codegen hardening (R87 base: main@f3cea80a + R85 + R86 + R87)
//
//   CDK-R88-01  Duplicate onChange on one component whose callbacks name their parameter differently
//               emitted a body referencing an undeclared identifier (`Undefined name 'val'` → the
//               exported Flutter app failed flutter analyze / compile). The merged method now aliases
//               each handler's own parameter to the shared method parameter.
//   CDK-R88-02  Duplicate onClick / onChange / start handlers on the same component were concatenated
//               into one Dart block, so two handlers declaring the same local (`const x = …`) produced
//               `duplicate_definition`. Each merged body is now emitted in its own `{ … }` block scope.
//   CDK-R88-03  Empty start callbacks (`codock.onStart(() => {})`, `codock.ui.onStart(async () => {})`,
//               and Blockly's empty `(async () => { })();` when-start block) fell through to the generic
//               top-level statement path → `_codockUnsupported('codock.onStart')` diagnostic stub (or an
//               empty `() async { }();` closure) inside `_onStart()`. They are now no-ops.
//   CDK-R88-04  CRLF safety + invariants (no lookbehind / empty catch / secrets; R86 F8 naming anchor).
//
// CRLF safety: source files are newline-normalized (LF) before matching; no raw byte hashes are pinned.
// The generated-Dart output is built from the compiled `dist-electron` modules (npm test runs build:electron).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const LF = (value) => String(value ?? '').replace(/\r\n/g, '\n');
const readLf = (rel) => LF(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

const flutterLogic = require(path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js'));
const irCore = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
const { compileTsToFlutterDart } = flutterLogic;

const count = (haystack, needle) => haystack.split(needle).length - 1;

const MINI_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { compId: 'page_root', padding: 12, gap: 8 },
    displayName: '페이지',
    nodes: ['n_btn', 'n_txt', 'n_inp'],
  },
  n_btn: { type: { resolvedName: 'CodockButton' }, props: { compId: 'btn_add', label: '추가' }, nodes: [] },
  n_txt: { type: { resolvedName: 'CodockText' }, props: { compId: 'lbl_out', text: '0' }, nodes: [] },
  n_inp: { type: { resolvedName: 'CodockInput' }, props: { compId: 'input_team', label: '팀' }, nodes: [] },
});

describe('Round 88 — CDK-R88-01: duplicate onChange handlers with different parameter names', () => {
  it('CDK-R88-01a: aliases the second handler parameter to the shared method parameter', () => {
    const ts = [
      'codock.ui.onChange("input_team", (v) => { codock.ui.setText("lbl_a", "A:" + v); });',
      'codock.ui.onChange("input_team", (val) => { codock.ui.setText("lbl_b", "B:" + val); });',
    ].join('\n');
    const logic = compileTsToFlutterDart(ts);
    const handlers = logic.handlersDart;

    assert.equal(logic.hasRealHandlers, true);
    assert.ok(handlers.includes('void _onChange_input_team(String v) {'), 'shared method parameter is the first handler parameter');
    assert.ok(handlers.includes('final dynamic val = v;'), 'the second handler parameter must be aliased to the shared method parameter');
    assert.ok(handlers.includes("_setText('lbl_a', _add('A:', v));"), 'first handler body keeps referencing the shared parameter');
    assert.ok(handlers.includes("_setText('lbl_b', _add('B:', val));"), 'second handler body keeps referencing its own parameter name');
    assert.equal(count(handlers, "case 'input_team':"), 1, 'both handlers route through one switch case');
    // No body may reference an identifier that is never declared inside the method.
    const methodBody = handlers.slice(handlers.indexOf('void _onChange_input_team(String v) {'));
    assert.match(methodBody, /final dynamic val = v;\n\s+_setText\('lbl_b'/, 'alias is declared before the second handler body');
  });

  it('CDK-R88-01b: a single change handler keeps the exact previous output (no wrapper, no alias)', () => {
    const logic = compileTsToFlutterDart('codock.ui.onChange("inp", (v) => { codock.ui.setText("out", v); });');
    assert.ok(
      logic.handlersDart.includes('  void _onChange_inp(String v) {\n    _setText(\'out\', v);\n  }'),
      'single handler must stay byte-identical to the pre-R88 emission'
    );
    assert.equal(logic.handlersDart.includes('final dynamic'), false, 'no alias for a single handler');
  });

  it('CDK-R88-01c: a zero-parameter handler merges with a later parameterized one without breaking the shared parameter', () => {
    const ts = [
      'codock.ui.onChange("input_team", async (): Promise<void> => {',
      '  codock.ui.setText("lbl_a", String(codock.ui.getValue("input_team")));',
      '});',
      'codock.ui.onChange("input_team", (val) => { codock.ui.setText("lbl_b", "B:" + val); });',
    ].join('\n');
    const logic = compileTsToFlutterDart(ts);
    const handlers = logic.handlersDart;
    assert.ok(handlers.includes('Future<void> _onChange_input_team(String val) async {'), 'shared parameter comes from the parameterized handler');
    assert.equal(handlers.includes('final dynamic'), false, 'identical / missing parameters need no alias');
    assert.ok(handlers.includes("_setText('lbl_a', _toText(_getValue('input_team')));"));
    assert.ok(handlers.includes("_setText('lbl_b', _add('B:', val));"));
  });
});

describe('Round 88 — CDK-R88-02: merged handlers are emitted in separate Dart block scopes', () => {
  it('CDK-R88-02a: two click handlers on the same component declaring the same local name are scoped separately', () => {
    const ts = [
      'codock.ui.onClick("btn_add", () => { let n = 1; codock.ui.setText("lbl_out", String(n)); });',
      'codock.ui.onClick("btn_add", () => { let n = 2; codock.ui.setText("lbl_out", String(n)); });',
    ].join('\n');
    const logic = compileTsToFlutterDart(ts);
    const expected =
      '  void _onClick_btn_add() {\n' +
      '    {\n' +
      '      dynamic n = 1;\n' +
      "      _setText('lbl_out', _toText(n));\n" +
      '    }\n' +
      '    {\n' +
      '      dynamic n = 2;\n' +
      "      _setText('lbl_out', _toText(n));\n" +
      '    }\n' +
      '  }';
    assert.ok(logic.handlersDart.includes(expected), `merged click handlers must be block-scoped:\n${logic.handlersDart}`);
    assert.equal(count(logic.handlersDart, 'dynamic n ='), 2);
    assert.equal(count(logic.handlersDart, "case 'btn_add':"), 1, 'one switch case for the merged handler');
  });

  it('CDK-R88-02b: two change handlers with the same local name are scoped separately', () => {
    const ts = [
      'codock.ui.onChange("input_team", (v) => { const x = v + "!"; codock.ui.setText("lbl_a", x); });',
      'codock.ui.onChange("input_team", (v) => { const x = v + "?"; codock.ui.setText("lbl_b", x); });',
    ].join('\n');
    const logic = compileTsToFlutterDart(ts);
    const expected =
      '  void _onChange_input_team(String v) {\n' +
      '    {\n' +
      "      dynamic x = _add(v, '!');\n" +
      "      _setText('lbl_a', x);\n" +
      '    }\n' +
      '    {\n' +
      "      dynamic x = _add(v, '?');\n" +
      "      _setText('lbl_b', x);\n" +
      '    }\n' +
      '  }';
    assert.ok(logic.handlersDart.includes(expected), `merged change handlers must be block-scoped:\n${logic.handlersDart}`);
    assert.equal(count(logic.handlersDart, 'dynamic x ='), 2);
  });

  it('CDK-R88-02c: two start blocks with the same local name are scoped separately inside _onStart', () => {
    const ts = [
      'codock.onStart(() => { const t = 1; codock.ui.setText("lbl_a", String(t)); });',
      'codock.onStart(() => { const t = 2; codock.ui.setText("lbl_b", String(t)); });',
    ].join('\n');
    const logic = compileTsToFlutterDart(ts);
    const expected =
      '  void _onStart() {\n' +
      '    {\n' +
      '      dynamic t = 1;\n' +
      "      _setText('lbl_a', _toText(t));\n" +
      '    }\n' +
      '    {\n' +
      '      dynamic t = 2;\n' +
      "      _setText('lbl_b', _toText(t));\n" +
      '    }\n' +
      '  }';
    assert.ok(logic.handlersDart.includes(expected), `merged start blocks must be block-scoped:\n${logic.handlersDart}`);
    assert.equal(count(logic.handlersDart, 'dynamic t ='), 2);
  });

  it('CDK-R88-02d: Blockly-generated duplicate onChange blocks (zero-arg async) merge into one block-scoped method', () => {
    const ts = [
      'codock.ui.onChange("input_team", async (): Promise<void> => {',
      '  codock.ui.setText("lbl_a", String(codock.ui.getValue("input_team")));',
      '});',
      'codock.ui.onChange("input_team", async (): Promise<void> => {',
      '  codock.ui.setText("lbl_b", String(codock.ui.getValue("input_team")));',
      '});',
      '',
    ].join('\n');
    const logic = compileTsToFlutterDart(ts);
    const expected =
      '  Future<void> _onChange_input_team(String _value) async {\n' +
      '    {\n' +
      "      _setText('lbl_a', _toText(_getValue('input_team')));\n" +
      '    }\n' +
      '    {\n' +
      "      _setText('lbl_b', _toText(_getValue('input_team')));\n" +
      '    }\n' +
      '  }';
    assert.ok(logic.handlersDart.includes(expected), `Blockly duplicate onChange output:\n${logic.handlersDart}`);
    assert.equal(count(logic.handlersDart, "case 'input_team':"), 1);
  });

  it('CDK-R88-02e: single click handler stays unwrapped (existing generated-Dart snapshots unchanged)', () => {
    const logic = compileTsToFlutterDart('codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "x"); });');
    assert.ok(
      logic.handlersDart.includes('  void _onClick_btn_add() {\n    _setText(\'lbl_out\', \'x\');\n  }'),
      'single click handler must not gain an extra block'
    );
  });
});

describe('Round 88 — CDK-R88-03: empty start callbacks are no-ops', () => {
  it('CDK-R88-03a: codock.onStart(() => {}) and codock.ui.onStart(async () => {}) emit no _codockUnsupported stub', () => {
    for (const ts of ['codock.onStart(() => {});', 'codock.ui.onStart(() => {});', 'codock.ui.onStart(async () => {\n});']) {
      const logic = compileTsToFlutterDart(ts);
      const combined = `${logic.helperMethodsDart}\n${logic.handlersDart}\n${logic.lifecycleDart}`;
      assert.equal(combined.includes('_codockUnsupported'), false, `${ts}: empty onStart must not emit the unsupported stub`);
      assert.equal(logic.lifecycleDart.includes('_onStart'), false, `${ts}: no initState/_onStart hook for an empty start callback`);
      assert.equal(logic.hasLogic, false, `${ts}: an empty start block is not logic`);
      assert.equal(logic.hasRealHandlers, false, `${ts}: an empty start block is not a real handler`);
    }
  });

  it('CDK-R88-03b: an empty Blockly when-start IIFE emits no empty closure inside _onStart', () => {
    const logic = compileTsToFlutterDart('(async (): Promise<void> => {\n})();\n');
    const combined = `${logic.helperMethodsDart}\n${logic.handlersDart}\n${logic.lifecycleDart}`;
    assert.equal(logic.hasLogic, false);
    assert.equal(combined.includes('_onStart'), false);
    assert.equal(combined.includes('()) async'), false);
    assert.equal(combined.includes('_codockUnsupported'), false);
  });

  it('CDK-R88-03c: non-empty onStart still emits _onStart with its body (regression guard)', () => {
    const logic = compileTsToFlutterDart('(async (): Promise<void> => {\n  codock.ui.setText("lbl_out", "시작");\n})();\n');
    assert.equal(logic.hasLogic, true);
    assert.equal(logic.hasRealHandlers, true);
    assert.ok(logic.handlersDart.includes("  Future<void> _onStart() async {\n    _setText('lbl_out', '시작');\n  }"));
    assert.ok(logic.lifecycleDart.includes('if (mounted) _onStart();'));
  });

  it('CDK-R88-03d: empty onClick / onChange callbacks still register their switch case (unchanged behaviour)', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => {});\ncodock.ui.onChange("input_team", () => {});\n'
    );
    assert.equal(logic.hasRealHandlers, true);
    assert.ok(logic.handlersDart.includes("case 'btn_add':"));
    assert.ok(logic.handlersDart.includes("case 'input_team':"));
    assert.equal(logic.handlersDart.includes('_codockUnsupported'), false);
  });
});

describe('Round 88 — CDK-R88-04: end-to-end bundle + invariants', () => {
  it('CDK-R88-04a: buildFlutterStandaloneDartSource carries the alias into the full generated app', () => {
    const tsCode = [
      'codock.ui.onChange("input_team", (v) => { codock.ui.setText("lbl_out", "A:" + v); });',
      'codock.ui.onChange("input_team", (val) => { codock.ui.setText("lbl_out", "B:" + val); });',
    ].join('\n');
    const dart = irCore.buildFlutterStandaloneDartSource({
      id: 'r88-standalone',
      name: 'R88 코드젠',
      projectKind: 'bodock-flutter',
      uiJson: MINI_UI_JSON,
      tsCode,
    });
    assert.ok(dart.includes('final dynamic val = v;'), 'the full standalone Dart must declare the parameter alias');
    assert.ok(dart.includes("_stateText['lbl_out']"), 'the UI widget stays wired to the state text map');
    assert.ok(dart.includes("_handleChange('input_team', v)"), 'the input widget still routes onChange to _handleChange');
  });

  it('CDK-R88-04b: touched source is LF-clean, has no lookbehind / empty catch / secrets, and keeps the R86 F8 anchor', () => {
    const rel = 'sdk/flutter-logic-codegen.ts';
    const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const lf = LF(raw);
    assert.equal(lf.includes('\r'), false, `${rel}: LF-normalized text must contain no bare CR`);
    assert.equal(lf, raw.replace(/\r\n/g, '\n'), `${rel}: only CRLF pairs may be normalized`);
    assert.doesNotMatch(lf, /\(\?<[=!]/, `${rel}: no regex lookbehind`);
    assert.doesNotMatch(lf, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'no empty catch');
    assert.doesNotMatch(lf, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, 'no email literals');
    assert.doesNotMatch(lf, /(?:ghp_|github_pat_|AIza[0-9A-Za-z_-]{20,}|BEGIN (?:RSA|EC|OPENSSH) PRIVATE KEY)/, 'no secrets');
    // R86 F8 handler-name anchor stays intact.
    assert.ok(lf.includes('const baseName = `_onClick_${safeMethodSuffix(compId)}`;'));
    assert.ok(lf.includes('const baseName = `_onChange_${safeMethodSuffix(compId)}`;'));
    assert.ok(lf.includes('function emitMergedHandlerBodies('));
    // package.json version stays pinned (no dependency / version churn in R88).
    assert.equal(JSON.parse(readLf('package.json')).version, '0.9.8');
  });
});
