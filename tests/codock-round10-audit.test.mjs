import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const { CodockMcpServer } = require('../dist-electron/electron/mcp/mcpServer.js');
const { buildFlutterDartSource } = require('../dist-electron/electron/exporters/irTranspiler.js');

const ROOT = path.resolve(import.meta.dirname, '..');

function sendHttpRequest(urlStr, { method = 'POST', headers = {}, body = null } = {}) {
  const url = new URL(urlStr);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: url.hostname, port: url.port, path: url.pathname, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

describe('Codock Round 10 Deep Audit Regressions', () => {
  it('CDK-R10-01: mcpServer enforces socket limits, rejects invalid Content-Length, and normalizes non-scalar JSON-RPC id', async () => {
    const mcpSrc = fs.readFileSync(path.join(ROOT, 'electron', 'mcp', 'mcpServer.ts'), 'utf8');
    assert.ok(mcpSrc.includes('this.server.keepAliveTimeout = 5_000;'));
    assert.ok(mcpSrc.includes('this.server.maxConnections = 64;'));
    assert.ok(mcpSrc.includes('Invalid Content-Length header'));

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r10-mcp-'));
    const srv = new CodockMcpServer();
    try {
      const status = await srv.start(tmpDir, false, 0);
      const auth = { Authorization: `Bearer ${status.token}`, 'Content-Type': 'application/json' };

      const badIdRes = await sendHttpRequest(status.localUrl, {
        headers: auth,
        body: JSON.stringify({ jsonrpc: '2.0', id: { nested: true }, method: 'initialize' }),
      });
      assert.equal(badIdRes.status, 200);
      assert.equal(JSON.parse(badIdRes.body).id, null);

      const boolIdRes = await sendHttpRequest(status.localUrl, {
        headers: auth,
        body: JSON.stringify({ jsonrpc: '2.0', id: true, method: 'initialize' }),
      });
      assert.equal(boolIdRes.status, 200);
      assert.equal(JSON.parse(boolIdRes.body).id, null);

      const validIdRes = await sendHttpRequest(status.localUrl, {
        headers: auth,
        body: JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'initialize' }),
      });
      assert.equal(validIdRes.status, 200);
      assert.equal(JSON.parse(validIdRes.body).id, 42);
    } finally {
      await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R10-02: Dart codegen handles switch fallthrough and non-const case cleanly', () => {
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { title: 'T' }, nodes: ['t', 'b'] },
      t: { type: { resolvedName: 'Text' }, props: { compId: 's', text: 'R' }, parent: 'ROOT', nodes: [] },
      b: { type: { resolvedName: 'Button' }, props: { compId: 'btn', text: 'Go' }, parent: 'ROOT', nodes: [] },
    });
    const dart = buildFlutterDartSource({
      id: 'r10_sw',
      name: 'R10 SW',
      uiJson,
      tsCode: `
        codock.ui.onClick('btn', () => {
          const x = 'a';
          const target = 'a';
          let out = '';
          switch (x) {
            case target:
              out = 'hit';
              break;
            case 'b':
            case 'c':
              out = 'bc';
              break;
            default:
              out = 'miss';
              break;
          }
          codock.ui.setText('s', out);
        });
      `,
    });
    assert.ok(dart.includes('switch (x) {'));
    assert.ok(dart.includes('case target:'));
    assert.ok(dart.includes("case 'b':"));
    assert.ok(!dart.includes('_v_switch('));
  });

  it('Fixture: tests/fixtures/bridge-e2e-app.flutter.BDM is a valid XVC archive with direct bridge calls', async () => {
    const fixturePath = path.join(ROOT, 'tests', 'fixtures', 'bridge-e2e-app.flutter.BDM');
    assert.ok(fs.existsSync(fixturePath), 'bridge-e2e-app.flutter.BDM fixture must exist');
    const buf = fs.readFileSync(fixturePath);
    const zip = await JSZip.loadAsync(buf);

    for (const entry of ['manifest.json', 'module.evc', 'lib/main.dart', 'ui_ir.json', 'widget_ir.json']) {
      assert.ok(zip.file(entry), `fixture ZIP must contain ${entry}`);
    }

    const evcBytes = await zip.file('module.evc').async('nodebuffer');
    assert.ok(evcBytes.length > 4, 'module.evc must be non-empty');
    assert.deepEqual(Array.from(evcBytes.subarray(0, 4)), [0x58, 0x56, 0x43, 0x00], 'module.evc magic must be XVC\\0');

    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    assert.equal(manifest.kind, 'flutter');
    assert.equal(manifest.schemaVersion, 3);
    assert.equal(manifest.id, 'bridge-e2e-app');

    const dartSrc = await zip.file('lib/main.dart').async('string');
    const elevatedBtns = dartSrc.match(/ElevatedButton\(/g) || [];
    assert.ok(elevatedBtns.length >= 4, `expected at least 4 ElevatedButton widgets, got ${elevatedBtns.length}`);
    assert.ok(dartSrc.includes("_handleAction('btnClip')"), 'must wire btnClip button action');
    assert.ok(dartSrc.includes("_handleAction('btnKv')"), 'must wire btnKv button action');
    assert.ok(dartSrc.includes("_handleAction('btnToast')"), 'must wire btnToast button action');
    assert.ok(dartSrc.includes("_handleAction('btnOpen')"), 'must wire btnOpen button action');
    assert.ok(dartSrc.includes("_stateText['statusText']"), 'must render statusText Text widget');
    assert.ok(dartSrc.includes("bodockCallSync('clipboard.write'"), 'must call clipboard.write directly');
    assert.ok(dartSrc.includes("bodockCall('ipc.call'"), 'must call ipc.call directly');
    assert.ok(dartSrc.includes('kv.set'), 'must include kv.set');
    assert.ok(dartSrc.includes('kv.get'), 'must include kv.get');
    assert.ok(dartSrc.includes('kv.remove'), 'must include kv.remove');
    assert.ok(dartSrc.includes("bodockCallSync('toast.show'"), 'must call toast.show directly');
    assert.ok(dartSrc.includes("bodockCallSync('module.open'"), 'must call module.open directly');
  });

  it('PR #152 review: getTypeName normalizes legacy Button/Text aliases to CodockButton/CodockText', () => {
    const legacyUi = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { title: 'Legacy' }, nodes: ['t', 'b'] },
      t: { type: { resolvedName: 'Text' }, props: { compId: 'legacyText', text: 'Hi' }, parent: 'ROOT', nodes: [] },
      b: { type: { resolvedName: 'Button' }, props: { compId: 'legacyBtn', label: 'Tap' }, parent: 'ROOT', nodes: [] },
    });
    const dart = buildFlutterDartSource({
      id: 'legacy_alias',
      name: 'Legacy Alias',
      uiJson: legacyUi,
      tsCode: "codock.ui.onClick('legacyBtn', () => { codock.ui.setText('legacyText', 'OK'); });",
    });
    assert.ok(dart.includes('ElevatedButton('), 'legacy Button must render ElevatedButton');
    assert.ok(dart.includes("_handleAction('legacyBtn')"), 'legacy Button must wire _handleAction');
    assert.ok(dart.includes("_stateText['legacyText']"), 'legacy Text must render Text widget');
  });
});
