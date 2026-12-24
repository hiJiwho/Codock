import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildFlutterDartSource } = require('../dist-electron/electron/exporters/irTranspiler.js');

const ROOT = path.resolve(import.meta.dirname, '..');

function makeUiJson() {
  return JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      isCanvas: true,
      props: { background: '#0A0D14', padding: 16, gap: 12 },
      nodes: ['statusText', 'btn1'],
    },
    statusText: { type: { resolvedName: 'CodockText' }, props: { compId: 'statusText', text: 'Ready' }, parent: 'ROOT', nodes: [] },
    btn1: { type: { resolvedName: 'CodockButton' }, props: { compId: 'btn1', label: 'Run' }, parent: 'ROOT', nodes: [] },
  });
}

describe('Codock Round 12 Deep Audit Regressions', () => {
  it('CDK-R12-01: transpiles Object.keys/values/entries to dart_eval-compatible Map operations', () => {
    const dart = buildFlutterDartSource({
      id: 'r12_obj',
      name: 'R12 Obj',
      uiJson: makeUiJson(),
      tsCode: `
        codock.ui.onClick('btn1', () => {
          const obj = { a: 1, b: 2 };
          const ks = Object.keys(obj);
          const vs = Object.values(obj);
          const es = Object.entries(obj);
          codock.ui.setText('statusText', String(ks.length) + String(vs.length) + String(es.length));
        });
      `,
    });
    assert.ok(dart.includes('.keys.toList()'), 'Object.keys must emit .keys.toList()');
    assert.ok(dart.includes('.values.toList()'), 'Object.values must emit .values.toList()');
    assert.ok(dart.includes('.entries.map('), 'Object.entries must emit .entries.map(...)');
    assert.ok(!dart.includes('Object.keys('), 'raw Object.keys must not leak into Dart');
  });

  it('CDK-R12-02: maps codock.runtime.* identically to codock.env.* in Dart codegen', () => {
    const dart = buildFlutterDartSource({
      id: 'r12_rt',
      name: 'R12 RT',
      uiJson: makeUiJson(),
      tsCode: `
        codock.ui.onClick('btn1', () => {
          const b = codock.runtime.isBdm;
          const m = codock.runtime.mode;
          const t = codock.runtime.track;
          codock.ui.setText('statusText', String(b) + m + t);
        });
      `,
    });
    assert.ok(dart.includes('_codockIsHost()'), 'codock.runtime.isBdm must emit _codockIsHost()');
    assert.ok(dart.includes("'bdm' : 'standalone'"), 'codock.runtime.mode must map to host mode ternary');
    assert.ok(dart.includes("'flutter'"), 'codock.runtime.track must map to flutter');
    assert.ok(!dart.includes('codock.runtime'), 'raw codock.runtime must not leak into Dart');
  });

  it('CDK-R12-03: webBdmExporter checks storePrDir containment against storePrRoot', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron', 'exporters', 'webBdmExporter.ts'), 'utf8');
    assert.ok(src.includes("const storePrRoot = path.resolve(resolvedOut, 'store-pr');"));
    assert.ok(src.includes('storePrDir = path.resolve(storePrRoot, manifest.id);'));
    assert.ok(src.includes('!storePrDir.startsWith(storePrRoot + path.sep)'));
  });
});
