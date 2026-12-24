import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const { buildFlutterDartSource } = require('../dist-electron/sdk/ir-core.js');

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 15 Final Handoff Audit Regressions', () => {
  it('verifies both published .flutter.BDM fixtures match handoff sizes, SHA-256, XVC magic, and widget renders', async () => {
    const expectedFixtures = [
      {
        file: 'bridge-e2e-app.flutter.BDM',
        bytes: 145196,
        sha256: '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
        minButtons: 4,
      },
      {
        file: 'smoke-app.flutter.BDM',
        bytes: 144627,
        sha256: 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
        minButtons: 1,
      },
    ];

    for (const fx of expectedFixtures) {
      const fullPath = path.join(ROOT, 'tests', 'fixtures', fx.file);
      assert.ok(fs.existsSync(fullPath), `${fx.file} must exist`);
      const buf = fs.readFileSync(fullPath);
      assert.equal(buf.length, fx.bytes, `${fx.file} byte size mismatch`);
      const digest = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(digest, fx.sha256, `${fx.file} SHA-256 mismatch`);

      const zip = await JSZip.loadAsync(buf);
      for (const entry of ['manifest.json', 'module.evc', 'lib/main.dart', 'ui_ir.json', 'widget_ir.json']) {
        assert.ok(zip.file(entry), `${fx.file} must contain ${entry}`);
      }
      const evc = await zip.file('module.evc').async('nodebuffer');
      assert.deepEqual(Array.from(evc.subarray(0, 4)), [0x58, 0x56, 0x43, 0x00]);
      const dart = await zip.file('lib/main.dart').async('string');
      assert.ok((dart.match(/ElevatedButton\(/g) || []).length >= fx.minButtons);
      assert.ok(dart.includes("_stateText['statusText']"));
    }
  });

  it('verifies cumulative Round 8~14 Dart codegen invariants together', () => {
    const uiJson = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        isCanvas: true,
        props: { background: '#fff', padding: '' },
        nodes: ['t1', 'b1', 'i1', 's1', 'p1', 'fc1'],
      },
      t1: { type: { resolvedName: 'Text' }, props: { compId: 'statusText', text: 'OK', fontSize: null }, parent: 'ROOT', nodes: [] },
      b1: { type: { resolvedName: 'Button' }, props: { compId: 'runBtn', label: 'Run' }, parent: 'ROOT', nodes: [] },
      i1: { type: { resolvedName: 'CodockImage' }, props: { compId: 'img1', src: 'javascript:alert(1)' }, parent: 'ROOT', nodes: [] },
      s1: { type: { resolvedName: 'CodockSelect' }, props: { compId: 'sel1', options: ['a, b', 'c', 'c'] }, parent: 'ROOT', nodes: [] },
      p1: { type: { resolvedName: 'CodockProgress' }, props: { compId: 'p1', value: 'bad' }, parent: 'ROOT', nodes: [] },
      fc1: { type: { resolvedName: 'FreeCanvas' }, isCanvas: true, props: { height: '   ' }, parent: 'ROOT', nodes: ['fi1'] },
      fi1: { type: { resolvedName: 'FreeItem' }, props: { compId: 'fi1', kind: 'button', width: null, height: '', text: 'F' }, parent: 'fc1', nodes: [] },
    });
    const dart = buildFlutterDartSource({
      id: 'r15_combined',
      name: 'R15 Combined',
      uiJson,
      tsCode: `
        codock.ui.onStart(() => {
          setInterval(() => {
            const mode = codock.runtime.mode;
            codock.ui.setText('statusText', mode + codock.now());
          }, 1000);
        });
        codock.ui.onClick('runBtn', async () => {
          const obj = { k: 1 };
          const keys = Object.keys(obj);
          switch (keys.length) {
            case 1:
              await codock.sysApi.call('neis', 'getMeal', { a: 1 });
              break;
            default:
              codock.os.clipboardSet('fallback');
              break;
          }
        });
      `,
    });
    assert.ok(dart.includes('Color(0xFFFFFFFF)'));
    assert.ok(dart.includes('EdgeInsets.all(24.0)'));
    assert.ok(dart.includes('fontSize: 15.0'));
    assert.ok(dart.includes('width: 180.0, height: 56.0'));
    assert.ok(!dart.includes('javascript:alert(1)'));
    assert.ok(dart.includes("_startInterval("));
    assert.ok(dart.includes(".keys.toList()"));
    assert.ok(dart.includes("switch (keys.length) {"));
    assert.ok(dart.includes("_bodockSysApiDirectCall('neis.getMeal',"));
    assert.ok(dart.includes("_bodockSync('clipboard.write'"));
  });

  it('verifies audit reports from Round 5 through Round 15 are present', () => {
    const auditDir = path.join(ROOT, 'audit');
    const files = fs.readdirSync(auditDir);
    for (let r = 6; r <= 15; r += 1) {
      assert.ok(
        files.includes(`codock_deep_audit_round${r}_2026-12-25.md`),
        `missing audit report for round ${r}`,
      );
    }
    assert.ok(files.includes('deep_audit_round5_2026-12-24.md'));
  });
});
