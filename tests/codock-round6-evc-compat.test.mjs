import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const { buildFlutterDartSource, buildFlutterStandaloneDartSource } = require(
  '../dist-electron/electron/exporters/irTranspiler.js'
);

const ALL_NODE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 16 },
    nodes: [
      'row', 'col', 'card', 'div', 'sp', 'txt', 'btn', 'inp', 'ta',
      'sw', 'sel', 'badge', 'alert', 'img', 'stat', 'prog', 'fc',
    ],
    linkedNodes: {},
  },
  row: { type: { resolvedName: 'RowBox' }, isCanvas: true, props: { gap: 8 }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  col: { type: { resolvedName: 'ColumnBox' }, isCanvas: true, props: {}, parent: 'ROOT', nodes: [], linkedNodes: {} },
  card: { type: { resolvedName: 'CardBox' }, isCanvas: true, props: { title: 'Card' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  div: { type: { resolvedName: 'DividerBox' }, isCanvas: false, props: {}, parent: 'ROOT', nodes: [], linkedNodes: {} },
  sp: { type: { resolvedName: 'SpacerBox' }, isCanvas: false, props: { height: 12 }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  txt: { type: { resolvedName: 'CodockText' }, isCanvas: false, props: { compId: 't1', text: 'hi' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  btn: { type: { resolvedName: 'CodockButton' }, isCanvas: false, props: { compId: 'b1', label: 'go' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  inp: { type: { resolvedName: 'CodockInput' }, isCanvas: false, props: { compId: 'i1' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  ta: { type: { resolvedName: 'CodockTextarea' }, isCanvas: false, props: { compId: 'ta1' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  sw: { type: { resolvedName: 'CodockSwitch' }, isCanvas: false, props: { compId: 's1', label: 'on' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  sel: { type: { resolvedName: 'CodockSelect' }, isCanvas: false, props: { compId: 'sel1', options: 'A,B,C' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  badge: { type: { resolvedName: 'CodockBadge' }, isCanvas: false, props: { compId: 'bd1', text: 'LIVE' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  alert: { type: { resolvedName: 'CodockAlert' }, isCanvas: false, props: { compId: 'al1', text: 'info' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  img: { type: { resolvedName: 'CodockImage' }, isCanvas: false, props: { compId: 'im1', src: 'https://example.com/x.png' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  stat: { type: { resolvedName: 'CodockStat' }, isCanvas: false, props: { compId: 'st1', label: 'N', value: '1' }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  prog: { type: { resolvedName: 'CodockProgress' }, isCanvas: false, props: { compId: 'pr1', value: 50 }, parent: 'ROOT', nodes: [], linkedNodes: {} },
  fc: { type: { resolvedName: 'FreeCanvas' }, isCanvas: true, props: { compId: 'fc1' }, parent: 'ROOT', nodes: ['fi1'], linkedNodes: {} },
  fi1: { type: { resolvedName: 'FreeItem' }, isCanvas: false, props: { compId: 'fi1', kind: 'button', text: 'x', x: 4, y: 4, width: 80, height: 40 }, parent: 'fc', nodes: [], linkedNodes: {} },
});

describe('Round 6: EVC / flutter_eval 1.0.1 compatibility & Sp11 guards', () => {
  it('CDK-R6-01: emits zero unbridged flutter_eval widgets across all Craft.js node types', () => {
    const dart = buildFlutterDartSource({
      id: 'r6_all_nodes',
      name: 'All Nodes',
      uiJson: ALL_NODE_UI_JSON,
      tsCode: '',
    });

    for (const forbidden of [
      'DropdownButton',
      'DropdownMenuItem',
      'SingleChildScrollView(',
      'Visibility(',
      'Wrap(',
      'Divider(',
      'Chip(',
      'LinearProgressIndicator(',
      'OutlineInputBorder(',
      'InputDecoration(',
      'MouseRegion(',
      'Tooltip(',
      'VoidCallback?',
    ]) {
      assert.equal(dart.includes(forbidden), false, `BDM Dart must NOT emit unbridged ${forbidden}`);
    }

    assert.ok(dart.includes('ListView('));
    assert.ok(dart.includes("opts.indexOf(cur)"), 'CodockSelect must emit cycling ElevatedButton selector');
  });

  it('CDK-R6-02: unwraps top-level codock.onStart and codock.ui.onStart instead of leaking codock.* into _onStart', () => {
    for (const snippet of [
      'codock.ui.onStart(async () => { const v = await codock.storage.get("k"); if (v) codock.toast(v, "info"); });',
      'codock.onStart(async () => { await codock.dual({ feature: "학교", bdm: async () => await codock.school.getInfo(), standalone: () => {} }); });',
      'codock.onStart(async () => { await codock.neis.getMeals({ ymd: "20261225" }); });',
    ]) {
      const dart = buildFlutterDartSource({
        id: 'r6_onstart',
        name: 'OnStart',
        uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: {}, nodes: [], linkedNodes: {} } }),
        tsCode: snippet,
      });
      assert.equal(/\bcodock\./.test(dart), false, `Generated BDM Dart must not leak raw codock.* for: ${snippet}`);
      assert.ok(dart.includes('_onStart()'), 'Must emit _onStart() lifecycle method');
    }
  });

  it('preserves showDialog<void>( in standalone Dart while using SnackBar in BDM Dart', () => {
    const tsCode = 'codock.onStart(async () => { await codock.neis.getMeals({ ymd: "20261225" }); });';
    const base = {
      id: 'r6_dual_dialog',
      name: 'Dialog Check',
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: {}, nodes: [], linkedNodes: {} } }),
      tsCode,
    };
    const bdmDart = buildFlutterDartSource(base);
    const standaloneDart = buildFlutterStandaloneDartSource(base);
    assert.equal(bdmDart.includes('showDialog<void>('), false);
    assert.ok(bdmDart.includes('ScaffoldMessenger.of(context).showSnackBar('));
    assert.ok(standaloneDart.includes('showDialog<void>('));
  });

  it('CDK-R6-03 & CDK-R6-04: guards incomplete downloads cleanup and ExportModal result box wrapping', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.match(mainSrc, /if \(state !== 'completed'\)[\s\S]*fs\.unlinkSync\(savePath\)/);
    assert.match(modalSrc, /data-testid="codock-export-results-box"[\s\S]*wordBreak:\s*'break-word'/);
  });
});
