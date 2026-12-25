import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildFlutterDartSource } = require('../dist-electron/sdk/ir-core.js');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function makeUi(children) {
  const nodes = {
    ROOT: {
      type: { resolvedName: 'CodockContainer' },
      props: {},
      displayName: 'Container',
      nodes: children.map((c) => c.id),
      parent: null,
    },
  };
  for (const child of children) {
    nodes[child.id] = {
      type: { resolvedName: child.type },
      props: child.props ?? {},
      displayName: child.type,
      nodes: [],
      parent: 'ROOT',
    };
  }
  return JSON.stringify(nodes);
}

describe('Codock Round 16 audit regressions', () => {
  it('CDK-R16-01: codock.ui.setBg/setImage/setStyle emit safe diagnostic debugPrint including target values', () => {
    const uiJson = makeUi([
      { id: 'n_box', type: 'CodockText', props: { compId: 'box', text: 'Hi' } },
      { id: 'n_btn', type: 'CodockButton', props: { compId: 'go', label: 'Go' } },
    ]);
    const tsCode = `
      codock.ui.onClick('go', () => {
        codock.ui.setBg('box', '#ff0000');
        codock.ui.setImage('box', 'https://example.com/a.png');
        codock.ui.setStyle('box', 'color', 'blue');
      });
    `;
    const dart = buildFlutterDartSource({
      id: 'r16-style',
      name: 'R16 Style',
      projectKind: 'bodock-flutter',
      uiJson,
      tsCode,
    });
    assert.ok(dart.includes("print('codock.ui.setBg: ' + _toText('box') + ' ' + _toText('#ff0000'));"));
    assert.ok(dart.includes("print('codock.ui.setImage: ' + _toText('box') + ' ' + _toText('https://example.com/a.png'));"));
    assert.ok(dart.includes("print('codock.ui.setStyle: ' + _toText('box') + ' ' + _toText('color') + '=' + _toText('blue'));"));
  });

  it('CDK-R16-02: preserves legacy 2-arg codock.sysApi.<method> prefix while 3-arg call routes directly', () => {
    const uiJson = makeUi([
      { id: 'n_btn', type: 'CodockButton', props: { compId: 'run', label: 'Run' } },
    ]);
    const tsCode = `
      codock.ui.onClick('run', async () => {
        await codock.sysApi.ping({ ok: true });
        await codock.sysApi.call('neis', 'getMeal', { offsetDays: 0 });
      });
    `;
    const dart = buildFlutterDartSource({
      id: 'r16-sysapi',
      name: 'R16 SysApi',
      projectKind: 'bodock-flutter',
      uiJson,
      tsCode,
    });
    assert.ok(dart.includes("_bodockIpcCall('sysApi.$method'"));
    assert.ok(dart.includes("_bodockSysApiDirectCall('neis.getMeal'"));
  });

  it('CDK-R16-03: standalone Electron exporter uses atomic writes and byte-size limits for writeKv and nodeWriteFile', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron/exporters/electronExporter.ts'), 'utf8');
    assert.ok(src.includes('const MAX_KV_BYTES = 1024 * 1024;'));
    assert.ok(src.includes('const MAX_NODE_FILE_BYTES = 5 * 1024 * 1024;'));
    assert.match(src, /function writeFileAtomic\(targetPath, data(?:, allowedRoot)?\)/);
    assert.ok(src.includes('fs.renameSync(tmpPath, targetPath);'));
    assert.ok(src.includes('writeFileAtomic(kvPath, serialized);'));
    assert.ok(src.includes('Buffer.byteLength(data, \'utf8\') > MAX_NODE_FILE_BYTES'));
    assert.ok(src.includes('const f = safePath(p);'));
  });

  it('CDK-R16-04 & 05: documents fetch/style/asset guidance and enriches skipped asset warning in flutterBdmExporter', () => {
    const docs = fs.readFileSync(path.join(ROOT, 'docs/CODOCK_API_REFERENCE.md'), 'utf8');
    assert.ok(docs.includes('codock.net.fetchJson'));
    assert.ok(docs.includes('codock.dual'));
    assert.ok(docs.includes('setBg'));
    assert.ok(docs.includes('인라인 바이너리 에셋'));

    const exporter = fs.readFileSync(path.join(ROOT, 'electron/exporters/flutterBdmExporter.ts'), 'utf8');
    assert.ok(exporter.includes('.flutter.BDM은 현재 인라인 바이너리 에셋(${project.assets.length}개)을 번들하지 않습니다.'));
    assert.ok(exporter.includes('previewNames'));
    assert.ok(exporter.includes('외부 HTTPS URL을 사용해 주세요.'));
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});
