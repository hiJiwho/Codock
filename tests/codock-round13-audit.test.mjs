import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildFlutterDartSource } = require('../dist-electron/sdk/ir-core.js');

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 13 Deep Audit Regressions', () => {
  it('CDK-R13-01: sanitizes float, NaN, Infinity, and negative numeric props in renderNodeToDart', () => {
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { background: 'bad', padding: 12.5 }, nodes: ['t1', 'ta1', 'pr1', 'sp1', 'fc1'] },
      t1: { type: { resolvedName: 'CodockText' }, props: { compId: 't1', text: 'Hi', fontSize: 'abc', color: '#ZZZZZZ' }, parent: 'ROOT', nodes: [] },
      ta1: { type: { resolvedName: 'CodockTextarea' }, props: { compId: 'ta1', rows: 'bad' }, parent: 'ROOT', nodes: [] },
      pr1: { type: { resolvedName: 'CodockProgress' }, props: { compId: 'pr1', value: 'bad', label: 'P' }, parent: 'ROOT', nodes: [] },
      sp1: { type: { resolvedName: 'SpacerBox' }, props: { height: -10.5 }, parent: 'ROOT', nodes: [] },
      fc1: { type: { resolvedName: 'FreeCanvas' }, isCanvas: true, props: { height: 240.5, radius: 12.5 }, parent: 'ROOT', nodes: ['fi1'] },
      fi1: { type: { resolvedName: 'FreeItem' }, props: { compId: 'fi1', kind: 'button', x: -10.5, y: 20.5, width: -50, height: 48.5, text: 'B' }, parent: 'fc1', nodes: [] },
    });
    const dart = buildFlutterDartSource({ id: 'r13_nums', name: 'R13 Nums', uiJson, tsCode: '' });
    assert.ok(!dart.includes('.5.0'), 'must never emit double-dot float literals like 12.5.0');
    assert.ok(!dart.includes('NaN'), 'must never emit NaN in Dart output');
    assert.ok(dart.includes('EdgeInsets.all(12.5)'), 'float padding should remain valid Dart double');
    assert.ok(dart.includes('fontSize: 15.0'), 'invalid fontSize should fall back to 15.0');
    assert.ok(dart.includes('maxLines: 3'), 'invalid textarea rows should fall back to 3');
    assert.ok(dart.includes('flex: 60'), 'invalid progress value should fall back to 60');
    assert.ok(dart.includes('SizedBox(height: 0.0)'), 'negative spacer height should clamp to 0.0');
    assert.ok(dart.includes('Positioned(left: -10.5, top: 20.5, width: 1.0, height: 48.5'), 'FreeItem allows negative x/y and clamps width >= 1.0');
  });

  it('CDK-R13-02: escapeDart strips NUL and escapes U+2028/U+2029, quotes, dollar, and newlines', () => {
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { background: '#0A0D14', padding: 16 }, nodes: ['t1'] },
      t1: { type: { resolvedName: 'CodockText' }, props: { compId: 't1', text: "a'b$c\0d\u2028\u2029\n" }, parent: 'ROOT', nodes: [] },
    });
    const dart = buildFlutterDartSource({ id: 'r13_esc', name: 'R13 Esc', uiJson, tsCode: '' });
    assert.ok(dart.includes("a\\'b\\$cd\\u2028\\u2029\\n"), 'must escape quotes, dollar, line separators, newlines and strip NUL');
    assert.ok(!dart.includes('\0'), 'must not contain raw NUL byte');
  });

  it('CDK-R13-03: standalone Electron main.js handles rejected win.loadFile()', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron', 'exporters', 'electronExporter.ts'), 'utf8');
    assert.match(src, /win\.loadFile\(path\.join\(__dirname, 'index\.html'\)\)\.catch\(/);
  });

  it('PR #155 review: safeDartDouble/safeDartInt treat null and empty string props as fallback', () => {
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { background: '#0A0D14', padding: '' }, nodes: ['t1', 'ta1', 'fc1'] },
      t1: { type: { resolvedName: 'CodockText' }, props: { compId: 't1', text: 'NullFont', fontSize: null }, parent: 'ROOT', nodes: [] },
      ta1: { type: { resolvedName: 'CodockTextarea' }, props: { compId: 'ta1', rows: null }, parent: 'ROOT', nodes: [] },
      fc1: { type: { resolvedName: 'FreeCanvas' }, isCanvas: true, props: { height: '   ' }, parent: 'ROOT', nodes: ['fi1'] },
      fi1: { type: { resolvedName: 'FreeItem' }, props: { compId: 'fi1', kind: 'button', width: null, height: '', text: 'W' }, parent: 'fc1', nodes: [] },
    });
    const dart = buildFlutterDartSource({ id: 'r13_null', name: 'R13 Null', uiJson, tsCode: '' });
    assert.ok(dart.includes('EdgeInsets.all(24.0)'), 'empty padding should fall back to 24.0');
    assert.ok(dart.includes('fontSize: 15.0'), 'null fontSize should fall back to 15.0');
    assert.ok(dart.includes('maxLines: 3'), 'null rows should fall back to 3');
    assert.ok(dart.includes('height: 360.0'), 'whitespace height should fall back to 360.0');
    assert.ok(dart.includes('width: 180.0, height: 56.0'), 'null/empty FreeItem dimensions should fall back to 180.0/56.0');
  });
});
