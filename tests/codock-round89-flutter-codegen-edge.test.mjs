// Round 89 — Codock Flutter logic codegen hardening (R88 base: main + R85 + R86 + R87 + R88)
//
//   CDK-R89-01  JS `String/Array.prototype.slice()` and `Number.prototype.toFixed()` were emitted
//               verbatim. A statically typed receiver failed flutter analyze ("The method 'slice'
//               isn't defined for the type 'String'" / "… 'toFixed' … 'double'"), and a `dynamic`
//               receiver threw NoSuchMethodError at runtime in the exported Flutter app. Both are
//               now routed through JS-compatible `_slice` / `_toFixed` helpers.
//   CDK-R89-02  RegExp literals (`/^[0-9]+$/`) were lexed as division: `/re/.test(s)` emitted
//               `_add(null[(0 - 9)], ($ / null)); test(s);` → flutter analyze errors
//               (`Undefined name '$'`, `invalid_use_of_null_value`). Regex literals are now lexed
//               (JS `/` rule) and parsed as a RegexLiteral, emitted as `_codockRegExp(pattern,
//               flags)`, and `.test()` maps to `_regexTest` (Dart `hasMatch`). A `new RegExp(…)`
//               expression also continues through its postfix chain (`new RegExp(…).test(s)`).
//   CDK-R89-03  JS string/template escapes `\xNN`, `\u{…}`, `\b \f \v \0` and line continuations
//               decoded to the wrong characters ("\x41" → 'x41', "\u{1F600}" → 'u{1F600}'). Both
//               scanners now share `readStringEscape`, decoding the same characters as the JS engine.
//   CDK-R89-04  End-to-end standalone Dart bundle + source invariants.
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

describe('Round 89 — CDK-R89-01: JS .slice() / .toFixed() route through Dart helpers', () => {
  it('CDK-R89-01a: onChange String parameter v.slice(0, 2) emits _slice(v, 0, 2) and the helper', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onChange("input_team", (v) => { codock.ui.setText("lbl_out", v.slice(0, 2)); });'
    );
    assert.ok(
      logic.handlersDart.includes(
        "  void _onChange_input_team(String v) {\n    _setText('lbl_out', _slice(v, 0, 2));\n  }"
      ),
      `String receiver must use _slice instead of .slice():\n${logic.handlersDart}`
    );
    assert.equal(logic.handlersDart.includes('.slice('), false, 'no raw .slice( call may remain');
    assert.ok(logic.helperMethodsDart.includes('  dynamic _slice(dynamic target, [dynamic start = 0, dynamic end]) {'));
    assert.ok(logic.helperMethodsDart.includes('target.substring(s, e)'), 'String branch uses substring');
    assert.ok(logic.helperMethodsDart.includes('(target as List).sublist(s, e)'), 'List branch uses sublist');
    assert.ok(logic.helperMethodsDart.includes('int _toSafeInt('), 'slice helper pulls in _toSafeInt');
    assert.ok(logic.helperMethodsDart.includes('num _toNum('), 'slice helper pulls in _toNum');
  });

  it('CDK-R89-01b: array slice with one argument and a negative start keeps JS semantics', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const a = ["x", "y", "z"]; codock.ui.setText("lbl_out", String(a.slice(1))); });'
    );
    assert.ok(logic.handlersDart.includes("_setText('lbl_out', _toText(_slice(a, 1)));"));

    const neg = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const a = [1, 2, 3]; codock.ui.setText("lbl_out", String(a.slice(-2))); });'
    );
    assert.ok(neg.handlersDart.includes("_setText('lbl_out', _toText(_slice(a, (-2))));"));
    assert.ok(neg.helperMethodsDart.includes('final idx = raw < 0 ? len + raw : raw;'), 'negative indices count from the end');
  });

  it('CDK-R89-01c: string literal receiver and a member receiver both emit _slice', () => {
    const lit = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "abcdef".slice(1, 4)); });'
    );
    assert.ok(lit.handlersDart.includes("_setText('lbl_out', _slice('abcdef', 1, 4));"));

    const mem = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const o = { s: "abc" }; codock.ui.setText("lbl_out", o.s.slice(1)); });'
    );
    assert.ok(mem.handlersDart.includes("_setText('lbl_out', _slice(o.s, 1));"));
  });

  it('CDK-R89-01d: optional chaining v?.slice(0, 1) keeps the null-safe wrapper around _slice', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onChange("input_team", (v) => { codock.ui.setText("lbl_out", v?.slice(0, 1)); });'
    );
    assert.ok(
      logic.handlersDart.includes(
        "    _setText('lbl_out', ((dynamic _o) => _o == null ? null : _slice(_o, 0, 1))(v));"
      ),
      `optional call must null-check before _slice:\n${logic.handlersDart}`
    );
  });

  it('CDK-R89-01e: toFixed on a variable and on a number literal emits _toFixed(value, digits)', () => {
    const v = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const avg = 87.567; codock.ui.setText("lbl_out", avg.toFixed(1)); });'
    );
    assert.ok(v.handlersDart.includes("_setText('lbl_out', _toFixed(avg, 1));"));
    assert.equal(v.handlersDart.includes('.toFixed('), false, 'no raw .toFixed( call may remain');
    assert.ok(v.helperMethodsDart.includes('  String _toFixed(dynamic value, [dynamic digits = 0]) {'));
    assert.ok(v.helperMethodsDart.includes('return n.toStringAsFixed(d);'), 'toFixed maps to num.toStringAsFixed');

    const lit = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", (87.567).toFixed(2)); });'
    );
    assert.ok(lit.handlersDart.includes("_setText('lbl_out', _toFixed(87.567, 2));"));
  });

  it('CDK-R89-01f: the helpers are only emitted when used (existing generated Dart stays unchanged)', () => {
    const plain = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "x"); });'
    );
    for (const helper of ['_slice(', '_toFixed(', '_codockRegExp(', '_regexTest(']) {
      assert.equal(plain.helperMethodsDart.includes(helper), false, `unused helper ${helper} must not be emitted`);
    }
  });
});

describe('Round 89 — CDK-R89-02: RegExp literals, flags, .test() and the division rule', () => {
  it('CDK-R89-02a: /^[0-9]+$/.test(s) emits _regexTest(_codockRegExp(...), s) instead of division garbage', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const s = codock.ui.getValue("input_team"); const ok = /^[0-9]+$/.test(s); codock.ui.setText("lbl_out", ok ? "숫자" : "문자"); });'
    );
    const h = logic.handlersDart;
    assert.ok(h.includes("_regexTest(_codockRegExp('^[0-9]+\\$', ''), s)"), `regex .test() emission:\n${h}`);
    assert.equal(h.includes('($ / null)'), false, 'the old division garbage must be gone');
    assert.equal(h.includes("null[(0 - 9)]"), false, 'the old division garbage must be gone');
    assert.equal(h.includes('\n    test('), false, 'no stray test(s); statement');
    assert.ok(logic.helperMethodsDart.includes('  RegExp _codockRegExp(dynamic pattern, [dynamic flags = \'\']) {'));
    assert.ok(logic.helperMethodsDart.includes('  bool _regexTest(dynamic re, [dynamic input = \'\']) {'));
    assert.ok(logic.helperMethodsDart.includes('re.hasMatch(_toText(input))'), '.test() maps to RegExp.hasMatch');
    assert.ok(logic.helperMethodsDart.includes("caseSensitive: !f.contains('i')"), 'i flag maps to caseSensitive');
    assert.ok(logic.helperMethodsDart.includes("multiLine: f.contains('m')"));
    assert.ok(logic.helperMethodsDart.includes("dotAll: f.contains('s')"));
    assert.ok(logic.helperMethodsDart.includes("unicode: f.contains('u')"));
  });

  it('CDK-R89-02b: flags, escaped slashes and a slash inside a character class are kept in the pattern', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const ok = /ab\\/c[/]d/gi.test("x"); codock.ui.setText("lbl_out", String(ok)); });'
    );
    assert.ok(
      logic.handlersDart.includes("_regexTest(_codockRegExp('ab\\\\/c[/]d', 'gi'), 'x')"),
      `pattern/flags emission:\n${logic.handlersDart}`
    );
  });

  it('CDK-R89-02c: a regex stored in a variable and a plain RegExp(...) call both work with .test()', () => {
    const stored = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const re = /\\d+/; const n = "a12b"; codock.ui.setText("lbl_out", String(re.test(n))); });'
    );
    assert.ok(stored.handlersDart.includes("dynamic re = _codockRegExp('\\\\d+', '');"));
    assert.ok(stored.handlersDart.includes('_regexTest(re, n)'));

    const noNew = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const ok = RegExp("a+").test("aaa"); codock.ui.setText("lbl_out", String(ok)); });'
    );
    assert.ok(noNew.handlersDart.includes("_regexTest(_codockRegExp('a+', ''), 'aaa')"));
  });

  it('CDK-R89-02d: new RegExp(pattern, flags).test(x) keeps its postfix chain (and new Date().getFullYear() too)', () => {
    const re = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const ok = new RegExp("^\\\\d+$", "i").test("123"); codock.ui.setText("lbl_out", String(ok)); });'
    );
    assert.ok(
      re.handlersDart.includes("_regexTest(_codockRegExp('^\\\\d+\\$', 'i'), '123')"),
      `new RegExp(...).test() emission:\n${re.handlersDart}`
    );
    assert.equal(re.handlersDart.includes('\n    test('), false, 'postfix .test() must not fall out of the expression');
    assert.equal(re.handlersDart.includes('\n    null;'), false, 'postfix .test() must not leave a stray null statement');

    const date = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const d = new Date().getFullYear(); codock.ui.setText("lbl_out", String(d)); });'
    );
    assert.ok(date.handlersDart.includes('dynamic d = Date().getFullYear();'), `new-expression postfix chain:\n${date.handlersDart}`);
  });

  it('CDK-R89-02e: division is not mistaken for a regex literal', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const total = 10; const count = 4; const q = total / count; const r = q / 2; codock.ui.setText("lbl_out", String(r)); });'
    );
    assert.ok(logic.handlersDart.includes('dynamic q = (total / count);'));
    assert.ok(logic.handlersDart.includes('dynamic r = (q / 2);'));
    assert.equal(logic.handlersDart.includes('_codockRegExp'), false);
    assert.equal(logic.helperMethodsDart.includes('_codockRegExp('), false, 'no regex helper for plain division');

    const tricky = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { let i = 0; const x = (i++) / 2; const y = [1][0] / 2; const z = 1 / 2 / 3; codock.ui.setText("lbl_out", String(x + y + z)); });'
    );
    assert.ok(tricky.handlersDart.includes('dynamic x = (i++ / 2);'), 'postfix ++ before / is division');
    assert.ok(tricky.handlersDart.includes('dynamic y = (<dynamic>[1][0] / 2);'), '] before / is division');
    assert.ok(tricky.handlersDart.includes('dynamic z = ((1 / 2) / 3);'), 'number before / is division');
  });

  it('CDK-R89-02f: // and /* inside string literals stay string content (regex lexer does not eat them)', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const u = "https://a.b/c"; codock.ui.setText("lbl_out", u); });'
    );
    assert.ok(logic.handlersDart.includes("dynamic u = 'https://a.b/c';"));
  });
});

describe('Round 89 — CDK-R89-03: JS string and template escape decoding', () => {
  it('CDK-R89-03a: \\xNN hex escapes decode to their characters', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "\\x41\\x42"); });'
    );
    assert.ok(logic.handlersDart.includes("_setText('lbl_out', 'AB');"), `\\xNN decode:\n${logic.handlersDart}`);
  });

  it('CDK-R89-03b: \\u{...} code point escapes decode (emoji become a Dart surrogate pair escape)', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "\\u{1F600}"); });'
    );
    assert.ok(logic.handlersDart.includes("_setText('lbl_out', '\\ud83d\\ude00');"), `\\u{...} decode:\n${logic.handlersDart}`);
  });

  it('CDK-R89-03c: \\b \\f \\v \\0 decode to control characters', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "a\\bb\\fc\\vd\\0e"); });'
    );
    assert.ok(
      logic.handlersDart.includes("_setText('lbl_out', 'a\\u0008b\\u000cc\\u000bd\\u0000e');"),
      `control escapes:\n${logic.handlersDart}`
    );
  });

  it('CDK-R89-03d: a backslash line continuation contributes no character', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "a\\\nb"); });'
    );
    assert.ok(logic.handlersDart.includes("_setText('lbl_out', 'ab');"), `line continuation:\n${logic.handlersDart}`);
  });

  it('CDK-R89-03e: template literal text decodes the same escapes', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", `\\x41\\u{1F600}\\n!`); });'
    );
    assert.ok(
      logic.handlersDart.includes("_setText('lbl_out', 'A\\ud83d\\ude00\\n!');"),
      `template escapes:\n${logic.handlersDart}`
    );
  });

  it('CDK-R89-03f: existing escapes (\\n \\t \\r \\\' \\" \\\\ \\uHHHH \\$) keep their exact output', () => {
    const ts = String.raw`codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "\n\t\r\'\"\\\u0041\$"); });`;
    const logic = compileTsToFlutterDart(ts);
    assert.ok(
      logic.handlersDart.includes("    _setText('lbl_out', '\\n\\t\\r\\'\"\\\\A\\$');"),
      `regression: existing escapes changed:\n${logic.handlersDart}`
    );
  });

  it('CDK-R89-03g: unknown escapes stay identity escapes (\\q → q)', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { codock.ui.setText("lbl_out", "\\q\\z"); });'
    );
    assert.ok(logic.handlersDart.includes("_setText('lbl_out', 'qz');"));
  });

  it('CDK-R89-03h: \\${ and a bare $ in template text are still escaped for Dart while ${expr} still interpolates', () => {
    const logic = compileTsToFlutterDart(
      'codock.ui.onClick("btn_add", () => { const n = 1; codock.ui.setText("lbl_out", `\\${n}원 $5 ${n}`); });'
    );
    assert.ok(
      logic.handlersDart.includes("_setText('lbl_out', '\\${n}원 \\$5 ${_toText(n)}');"),
      `template $ handling:\n${logic.handlersDart}`
    );
  });
});

describe('Round 89 — CDK-R89-04: end-to-end bundle + invariants', () => {
  it('CDK-R89-04a: buildFlutterStandaloneDartSource carries all three fixes into the full generated app', () => {
    const tsCode = [
      'codock.ui.onChange("input_team", (v) => {',
      '  codock.ui.setText("lbl_out", v.slice(0, 2));',
      '});',
      'codock.ui.onClick("btn_add", () => {',
      '  const s = codock.ui.getValue("input_team");',
      '  const ok = /^[0-9]+$/.test(s);',
      '  codock.ui.setText("lbl_out", ok ? avgText(87.567.toFixed(1)) : "\\x41\\u{1F600}");',
      '});',
      '',
    ].join('\n');
    const dart = irCore.buildFlutterStandaloneDartSource({
      id: 'r89-standalone',
      name: 'R89 코드젠',
      projectKind: 'bodock-flutter',
      uiJson: MINI_UI_JSON,
      tsCode,
    });
    assert.ok(dart.includes("_setText('lbl_out', _slice(v, 0, 2));"), 'slice fix in the full standalone Dart');
    assert.ok(dart.includes("_regexTest(_codockRegExp('^[0-9]+\\$', ''), s)"), 'regex fix in the full standalone Dart');
    assert.ok(dart.includes('_toFixed(87.567, 1)'), 'toFixed fix in the full standalone Dart');
    assert.ok(dart.includes("'A\\ud83d\\ude00'"), 'escape decoding in the full standalone Dart');
    assert.ok(dart.includes('dynamic _slice(dynamic target, [dynamic start = 0, dynamic end]) {'));
    assert.ok(dart.includes("RegExp _codockRegExp(dynamic pattern, [dynamic flags = '']) {"));
    assert.ok(dart.includes('bool _regexTest(dynamic re, [dynamic input = \'\']) {'));
    assert.ok(dart.includes('String _toFixed(dynamic value, [dynamic digits = 0]) {'));
  });

  it('CDK-R89-04b: touched source is LF-clean, has no lookbehind / empty catch / secrets, and keeps the R86 F8 + R88 anchors', () => {
    const rel = 'sdk/flutter-logic-codegen.ts';
    const raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const lf = LF(raw);
    assert.equal(lf.includes('\r'), false, `${rel}: LF-normalized text must contain no bare CR`);
    assert.equal(lf, raw.replace(/\r\n/g, '\n'), `${rel}: only CRLF pairs may be normalized`);
    assert.doesNotMatch(lf, /\(\?<[=!]/, `${rel}: no regex lookbehind`);
    assert.doesNotMatch(lf, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 'no empty catch');
    assert.doesNotMatch(lf, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, 'no email literals');
    assert.doesNotMatch(lf, /(?:ghp_|github_pat_|AIza[0-9A-Za-z_-]{20,}|BEGIN (?:RSA|EC|OPENSSH) PRIVATE KEY)/, 'no secrets');
    // R86 F8 handler-name anchor + R88 merge helper stay intact.
    assert.ok(lf.includes('const baseName = `_onClick_${safeMethodSuffix(compId)}`;'));
    assert.ok(lf.includes('const baseName = `_onChange_${safeMethodSuffix(compId)}`;'));
    assert.ok(lf.includes('function emitMergedHandlerBodies('));
    // R89 anchors: shared escape decoder, regex lexing/parse, helper names registered as reserved.
    assert.ok(lf.includes('function readStringEscape(src: string, i: number): { text: string; end: number } {'));
    assert.ok(lf.includes('function canStartRegexLiteral(prev: Token | undefined): boolean {'));
    assert.ok(lf.includes("| { type: 'RegexLiteral'; pattern: string; flags: string }"));
    assert.ok(lf.includes("'_slice', '_toFixed', '_codockRegExp', '_regexTest',"));
    // package.json version stays pinned (no dependency / version churn in R89).
    assert.equal(JSON.parse(readLf('package.json')).version, '0.9.8');
  });

  it('CDK-R89-04c: a TS program with none of the R89 constructs produces no R89 helpers (output unchanged)', () => {
    const logic = compileTsToFlutterDart(
      [
        'codock.ui.onClick("btn_add", async (): Promise<void> => {',
        '  codock.ui.setText("lbl_out", String(Number(codock.ui.getText("lbl_out")) + 1));',
        '});',
        'codock.ui.onChange("input_team", async (): Promise<void> => {',
        '  codock.ui.setText("lbl_out", String(codock.ui.getValue("input_team")));',
        '});',
        '',
      ].join('\n')
    );
    for (const needle of ['_slice', '_toFixed', '_codockRegExp', '_regexTest']) {
      assert.equal(`${logic.helperMethodsDart}\n${logic.handlersDart}`.includes(needle), false, `unexpected ${needle}`);
    }
    assert.equal(logic.hasRealHandlers, true);
  });
});
