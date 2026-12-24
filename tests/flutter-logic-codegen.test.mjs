import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { compileTsToFlutterDart } = require('../dist-electron/sdk/flutter-logic-codegen.js');
const {
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
} = require('../dist-electron/sdk/ir-core.js');

const counterUiJson = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    props: { background: '#0A0D14', padding: 20, gap: 12 },
    nodes: ['lbl_count', 'row_btns'],
  },
  lbl_count: {
    type: { resolvedName: 'CodockText' },
    props: { compId: 'lbl_count', text: '0', fontSize: 32, bold: true },
  },
  row_btns: {
    type: { resolvedName: 'RowBox' },
    props: { compId: 'row_btns', gap: 10 },
    nodes: ['btn_inc', 'btn_dec', 'btn_reset'],
  },
  btn_inc: {
    type: { resolvedName: 'CodockButton' },
    props: { compId: 'btn_inc', label: '+1', variant: 'primary' },
  },
  btn_dec: {
    type: { resolvedName: 'CodockButton' },
    props: { compId: 'btn_dec', label: '-1', variant: 'secondary' },
  },
  btn_reset: {
    type: { resolvedName: 'CodockButton' },
    props: { compId: 'btn_reset', label: '리셋', variant: 'danger' },
  },
});

const counterTsCode = `
let count = 0;

codock.ui.onClick('btn_inc', async (): Promise<void> => {
  count = count + 1;
  codock.ui.setText('lbl_count', String(count));
});

codock.ui.onClick('btn_dec', async (): Promise<void> => {
  if (count > 0) {
    count = count - 1;
  } else {
    count = 0;
  }
  codock.ui.setText('lbl_count', String(count));
});

codock.ui.onClick('btn_reset', async (): Promise<void> => {
  count = 0;
  codock.ui.setText('lbl_count', String(count));
});
`;

describe('Flutter Block Logic Codegen (sdk/flutter-logic-codegen.ts)', () => {
  it('compiles Counter app (+1, -1, 리셋 with clamp at 0) into real Dart setState handlers with NO Action triggered placeholder', () => {
    const dart = buildFlutterStandaloneDartSource({
      id: 'counter-app',
      name: '카운터 앱',
      projectKind: 'bodock-flutter',
      uiJson: counterUiJson,
      tsCode: counterTsCode,
    });

    assert.ok(!dart.includes('Action triggered:'), 'must NOT contain dummy Action triggered placeholder');
    assert.ok(!dart.includes('Triggered: '), 'must NOT contain dummy Triggered placeholder');
    assert.ok(dart.includes('dynamic count = 0;'), 'must declare state field count');
    assert.ok(dart.includes("case 'btn_inc':"), 'must dispatch btn_inc click');
    assert.ok(dart.includes("case 'btn_dec':"), 'must dispatch btn_dec click');
    assert.ok(dart.includes("case 'btn_reset':"), 'must dispatch btn_reset click');
    assert.ok(dart.includes("_setText('lbl_count', _toText(count));"), 'must call _setText');
    assert.ok(dart.includes('setState(() => _stateText[id] = _toText(value));'), 'must wrap UI updates in setState');
    assert.ok(dart.includes('if ((count > 0))'), 'must emit if condition');
    assert.ok(dart.includes('} else {'), 'must emit else branch');
    assert.ok(dart.includes("onPressed: () => _handleAction('btn_inc')"));
    assert.ok(dart.includes("Visibility(visible: _isVisible('lbl_count')"));
  });

  it('compiles control flow (if/else if/else, for, for..of, while), list ops, Math, templates, setVisible/setValue/getValue, onChange, and helper functions', () => {
    const complexTs = `
let items = ['a', 'b'];
let total = 0;

function formatSummary(prefix: string, n: number): string {
  return \`\${prefix}: \${n}개\`;
}

codock.ui.onClick('btn_run', async () => {
  items.push('c');
  total = 0;
  for (let i = 0; i < items.length; i++) {
    total += 1;
  }
  for (const item of items) {
    if (item === 'a') {
      codock.ui.setVisible('badge_info', true);
    } else if (item !== 'z') {
      codock.ui.setVisible('badge_info', false);
    } else {
      codock.ui.setValue('input_note', 'fallback');
    }
  }
  let k = 0;
  while (k < 2) {
    k++;
  }
  const current = codock.ui.getValue('input_note');
  const r = Math.floor(Math.random() * 10);
  codock.ui.setValue('input_note', current + '-' + String(Math.round(r)));
  codock.ui.setText('txt_out', formatSummary('항목', items.length));
});

codock.ui.onChange('input_note', async (val: string) => {
  codock.ui.setText('txt_out', val);
});
`;

    const logic = compileTsToFlutterDart(complexTs);
    const combined = [
      logic.extraImports.join('\n'),
      logic.stateFieldsDart,
      logic.helperMethodsDart,
      logic.userFunctionsDart,
      logic.handlersDart,
    ].join('\n');

    assert.equal(logic.hasRealHandlers, true);
    assert.ok(logic.extraImports.includes("import 'dart:math' as _math;"));
    assert.ok(combined.includes("dynamic items = <dynamic>['a', 'b'];"));
    assert.ok(combined.includes('items.add(\'c\');'));
    assert.ok(combined.includes('for (var i = 0; (i < items.length); i++)'));
    assert.ok(combined.includes('for (final item in (items as Iterable))'));
    assert.ok(combined.includes("if ((item == 'a'))"));
    assert.ok(combined.includes("} else if ((item != 'z'))"));
    assert.ok(combined.includes('while ((k < 2))'));
    assert.ok(combined.includes("_setVisible('badge_info', true);"));
    assert.ok(combined.includes("_setValue('input_note',"));
    assert.ok(combined.includes("_getValue('input_note')"));
    assert.ok(combined.includes('_math.Random().nextDouble()'));
    assert.ok(combined.includes('.floor()'));
    assert.ok(combined.includes('.round()'));
    assert.ok(combined.includes('dynamic formatSummary(dynamic prefix, dynamic n)'));
    assert.ok(combined.includes("'\${_toText(prefix)}: \${_toText(n)}개'"));
    assert.ok(combined.includes("case 'input_note':"));
    assert.ok(combined.includes('_onChange_input_note(value);'));
  });

  it('wires Bo-dock APIs (toast, kv, neis, sysApi) with embedded bridge in .flutter.BDM and local fallback in standalone Flutter', () => {
    const apiUiJson = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        props: { background: '#0A0D14', padding: 16, gap: 10 },
        nodes: ['input_1', 'sw_1', 'badge_1', 'btn_save'],
      },
      input_1: {
        type: { resolvedName: 'CodockInput' },
        props: { compId: 'input_1', placeholder: '메모 입력' },
      },
      sw_1: {
        type: { resolvedName: 'CodockSwitch' },
        props: { compId: 'sw_1', label: '알림', checked: false },
      },
      badge_1: {
        type: { resolvedName: 'CodockBadge' },
        props: { compId: 'badge_1', text: 'READY' },
      },
      btn_save: {
        type: { resolvedName: 'CodockButton' },
        props: { compId: 'btn_save', label: '저장', variant: 'success' },
      },
    });

    const apiTs = `
codock.ui.onClick('btn_save', async (): Promise<void> => {
  const val = codock.ui.getValue('input_1');
  await codock.kv.set('memo', val);
  const loaded = (await codock.kv.get('memo')) ?? '';
  await codock.kv.remove('old_memo');
  const meals = await codock.neis.getTodayMeals();
  const sysRes = await codock.sysApi.ping({});
  codock.ui.setText('badge_1', loaded + String(meals.length) + String(sysRes));
  codock.toast('저장 완료!', 'success');
});
`;

    // 1. Embedded .flutter.BDM
    const bdmDart = buildFlutterDartSource({
      id: 'api-bdm',
      name: 'API Test',
      projectKind: 'bodock-flutter',
      uiJson: apiUiJson,
      tsCode: apiTs,
    });

    assert.ok(bdmDart.includes("import 'dart:convert';"));
    assert.ok(bdmDart.includes("import 'package:bodock_root/bridge.dart';"));
    assert.ok(!bdmDart.includes('_kCodockEmbeddedHost'));
    assert.ok(bdmDart.includes('bool _codockIsHost()'));
    assert.ok(bdmDart.includes("bodockCallSync('toast.show', jsonEncode("));
    assert.ok(bdmDart.includes("bodockCall(\n      'ipc.call',\n      jsonEncode("));
    assert.ok(bdmDart.includes("_bodockIpcCall('kv.set'"));
    assert.ok(bdmDart.includes("_bodockIpcCall('kv.get'"));
    assert.ok(bdmDart.includes("_bodockIpcCall('kv.remove'"));
    assert.ok(bdmDart.includes("_bodockIpcCall('neis.$method'"));
    assert.ok(bdmDart.includes("_bodockIpcCall('sysApi.$method'"));
    assert.ok(!bdmDart.includes("bodockCall('neis."), 'legacy bodockCall(neis.*) must not be emitted');
    assert.ok(bdmDart.includes("onChanged: (v) => _handleChange('input_1', v)"));
    assert.ok(bdmDart.includes("onChanged: (v) => _handleChange('sw_1', v.toString())"));
    assert.ok(bdmDart.includes("_stateText['badge_1'] ?? 'READY'"));

    // 2. Standalone Flutter
    const standaloneDart = buildFlutterStandaloneDartSource({
      id: 'api-standalone',
      name: 'API Test',
      projectKind: 'bodock-flutter',
      uiJson: apiUiJson,
      tsCode: apiTs,
    });

    assert.ok(!standaloneDart.includes('package:bodock_root'), 'standalone must have ZERO package:bodock_root import');
    assert.ok(!standaloneDart.includes('_kCodockEmbeddedHost'));
    assert.ok(standaloneDart.includes('{"ok":true,"hostMode":"standalone"}'));
    assert.ok(standaloneDart.includes('final Map<String, String> _localKv = {};'));
    assert.ok(standaloneDart.includes('ScaffoldMessenger.maybeOf(context)?.showSnackBar('));
    assert.ok(standaloneDart.includes('String bodockCallSync('));
    assert.ok(standaloneDart.includes('Future<String> bodockCall('));
    assert.ok(standaloneDart.includes('void main()'));
  });

  it('emits _typeof helper for typeof expressions (Blockly math_change) and omits it when unused', () => {
    const typeofTs = `
let x = 0;
codock.ui.onClick('btn', () => {
  x = (typeof x === 'number' ? x : 0) + 1;
});
`;
    const compiled = compileTsToFlutterDart(typeofTs);
    const combined = `${compiled.helperMethodsDart}\n${compiled.handlersDart}`;

    assert.ok(combined.includes('_typeof(x)'), 'must emit _typeof(x)');
    assert.ok(compiled.helperMethodsDart.includes('String _typeof(dynamic v)'), 'must emit _typeof helper method');
    assert.ok(combined.includes("_typeof(x) == 'number'"), "must emit _typeof(x) == 'number'");
    assert.ok(!combined.includes('.runtimeType.toString()'), 'must NOT emit .runtimeType.toString()');

    const noTypeofCompiled = compileTsToFlutterDart(counterTsCode);
    assert.ok(
      !noTypeofCompiled.helperMethodsDart.includes('String _typeof(dynamic v)'),
      'must NOT emit _typeof helper when typeof is unused'
    );
  });

  it('liveTranspiler passes optional 5th tsCode parameter into both Flutter preview builders', () => {
    const liveSrc = fs.readFileSync(
      new URL('../src/utils/liveTranspiler.ts', import.meta.url),
      'utf8'
    );
    assert.match(
      liveSrc,
      /export function buildLiveFlutterDartPreview\([\s\S]*?tsCode\s*=\s*''/
    );
    assert.match(
      liveSrc,
      /export function buildLiveFlutterStandaloneDartPreview\([\s\S]*?tsCode\s*=\s*''/
    );
  });
});
