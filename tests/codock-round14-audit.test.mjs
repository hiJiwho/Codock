import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildFlutterDartSource } = require('../dist-electron/sdk/ir-core.js');

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 14 Deep Audit Regressions', () => {
  it('CDK-R14-01: hexToDartColor expands 3-digit RGB and 4-digit RGBA and guards invalid values', () => {
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { background: '#fff' }, nodes: ['t1', 't2', 't3', 't4'] },
      t1: { type: { resolvedName: 'CodockText' }, props: { compId: 't1', text: '3', color: '#0af' }, parent: 'ROOT', nodes: [] },
      t2: { type: { resolvedName: 'CodockText' }, props: { compId: 't2', text: '4', color: '#f008' }, parent: 'ROOT', nodes: [] },
      t3: { type: { resolvedName: 'CodockText' }, props: { compId: 't3', text: '8', color: '#80112233' }, parent: 'ROOT', nodes: [] },
      t4: { type: { resolvedName: 'CodockText' }, props: { compId: 't4', text: 'bad', color: '#zzzz' }, parent: 'ROOT', nodes: [] },
    });
    const dart = buildFlutterDartSource({ id: 'r14_hex', name: 'R14 Hex', uiJson, tsCode: '' });
    assert.ok(dart.includes('Color(0xFFFFFFFF)'), '#fff must expand to 0xFFFFFFFF');
    assert.ok(dart.includes('Color(0xFF00AAFF)'), '#0af must expand to 0xFF00AAFF');
    assert.ok(dart.includes('Color(0x88FF0000)'), '#f008 must expand to ARGB 0x88FF0000');
    assert.ok(dart.includes('Color(0x80112233)'), '8-digit hex must be preserved');
    assert.ok(dart.includes('Color(0xFFF1F5F9)'), 'invalid hex must fall back');
  });

  it('CDK-R14-02: safeDartImageUrl allows only http(s) URLs without credentials and falls back otherwise', () => {
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { background: '#0A0D14' }, nodes: ['i1', 'i2', 'i3', 'i4', 'i5'] },
      i1: { type: { resolvedName: 'CodockImage' }, props: { compId: 'i1', src: 'javascript:alert(1)' }, parent: 'ROOT', nodes: [] },
      i2: { type: { resolvedName: 'CodockImage' }, props: { compId: 'i2', src: 'data:image/png;base64,AAAA' }, parent: 'ROOT', nodes: [] },
      i3: { type: { resolvedName: 'CodockImage' }, props: { compId: 'i3', src: 'file:///etc/passwd' }, parent: 'ROOT', nodes: [] },
      i4: { type: { resolvedName: 'CodockImage' }, props: { compId: 'i4', src: 'https://user:pass@example.com/x.png' }, parent: 'ROOT', nodes: [] },
      i5: { type: { resolvedName: 'CodockImage' }, props: { compId: 'i5', src: 'https://example.com/ok.png' }, parent: 'ROOT', nodes: [] },
    });
    const dart = buildFlutterDartSource({ id: 'r14_img', name: 'R14 Img', uiJson, tsCode: '' });
    assert.ok(!dart.includes('javascript:alert(1)'), 'must block javascript: URL');
    assert.ok(!dart.includes('data:image/png'), 'must block data: URI in Image.network');
    assert.ok(!dart.includes('file:///etc/passwd'), 'must block file: URI');
    assert.ok(!dart.includes('user:pass@'), 'must block embedded URL credentials');
    assert.ok(dart.includes("Image.network('https://example.com/ok.png'"), 'must preserve valid https URL');
    assert.ok(dart.includes('placehold.co/600x260'), 'must fall back to placeholder URL');
  });

  it('CDK-R14-03: CodockSelect supports array options with commas and deduplicates duplicate entries', () => {
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { background: '#0A0D14' }, nodes: ['s1', 's2', 's3'] },
      s1: { type: { resolvedName: 'CodockSelect' }, props: { compId: 's1', options: ',,  ,' }, parent: 'ROOT', nodes: [] },
      s2: { type: { resolvedName: 'CodockSelect' }, props: { compId: 's2', options: 'A, A, B, B' }, parent: 'ROOT', nodes: [] },
      s3: { type: { resolvedName: 'CodockSelect' }, props: { compId: 's3', options: ['one, two', 'three'] }, parent: 'ROOT', nodes: [] },
    });
    const dart = buildFlutterDartSource({ id: 'r14_sel', name: 'R14 Sel', uiJson, tsCode: '' });
    assert.ok(dart.includes("<String>['옵션 1']"), 'blank options must fall back to 옵션 1');
    assert.ok(dart.includes("<String>['A', 'B']"), 'duplicate options must be deduplicated');
    assert.ok(dart.includes("<String>['one, two', 'three']"), 'array options must preserve commas inside labels');
  });

  it('CDK-R14-04: AntigravityCliBridge bounds CLI arg count/length on POSIX direct spawn', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron', 'cli', 'antigravityBridge.ts'), 'utf8');
    assert.ok(
      src.includes('safeRawArgs.length > 64 || safeRawArgs.some((a) => a.length > 4096)'),
      'must enforce arg count/length limits on POSIX direct spawn',
    );
  });
});
