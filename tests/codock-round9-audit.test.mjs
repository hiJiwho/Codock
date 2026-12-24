import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { CodockMcpServer, isAuthorizedBearer } = require('../dist-electron/electron/mcp/mcpServer.js');
const { buildFlutterDartSource } = require('../dist-electron/electron/exporters/irTranspiler.js');

const ROOT = path.resolve(import.meta.dirname, '..');

function makeUiJson() {
  return JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      isCanvas: true,
      props: { title: 'Round 9 App', padding: 16 },
      nodes: ['txt1', 'btn1'],
    },
    txt1: { type: { resolvedName: 'Text' }, props: { compId: 'statusText', text: 'Ready' }, parent: 'ROOT', nodes: [] },
    btn1: { type: { resolvedName: 'Button' }, props: { compId: 'runBtn', text: 'Run' }, parent: 'ROOT', nodes: [] },
  });
}

function sendHttpRequest(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  const url = new URL(urlStr);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

describe('Codock Round 9 Deep Audit Regressions', () => {
  it('CDK-R9-01 & CDK-R9-02: mcpServer hashes Bearer tokens, minimizes /health, sets security headers, and enforces Allow/413', async () => {
    assert.equal(isAuthorizedBearer('Bearer abc123', 'abc123'), true);
    assert.equal(isAuthorizedBearer('Bearer abc124', 'abc123'), false);
    assert.equal(isAuthorizedBearer('Bearer a', 'abc123'), false);
    assert.equal(isAuthorizedBearer('', 'abc123'), false);

    const mcpSrc = fs.readFileSync(path.join(ROOT, 'electron', 'mcp', 'mcpServer.ts'), 'utf8');
    assert.ok(mcpSrc.includes("createHash('sha256').update(authHeader"), 'isAuthorizedBearer must hash before timingSafeEqual');
    assert.ok(mcpSrc.includes('this.server.requestTimeout = 30_000;'), 'must configure requestTimeout');
    assert.ok(mcpSrc.includes('this.server.headersTimeout = 15_000;'), 'must configure headersTimeout');
    assert.ok(mcpSrc.includes('maxConcurrentRequests = 32'), 'must cap concurrent MCP requests');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r9-mcp-'));
    const srv = new CodockMcpServer();
    try {
      const status = await srv.start(tmpDir, false, 0);
      const healthUrl = status.localUrl.replace(/\/mcp$/, '/health');

      const healthRes = await sendHttpRequest(healthUrl);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers['x-content-type-options'], 'nosniff');
      assert.equal(healthRes.headers['cache-control'], 'no-store');
      assert.deepEqual(JSON.parse(healthRes.body), { ok: true });

      const getMcpRes = await sendHttpRequest(status.localUrl, {
        method: 'GET',
        headers: { Authorization: `Bearer ${status.token}` },
      });
      assert.equal(getMcpRes.status, 405);
      assert.equal(getMcpRes.headers.allow, 'POST, OPTIONS');

      const oversizedRes = await sendHttpRequest(status.localUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${status.token}`,
          'Content-Type': 'application/json',
          'Content-Length': String(6 * 1024 * 1024),
        },
        body: '{}',
      });
      assert.equal(oversizedRes.status, 413);
    } finally {
      await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R9-03 & CDK-R9-04: ir-core includes sysApi.call + safe delay clamp and codock-sdk aligns now() default', () => {
    const irSrc = fs.readFileSync(path.join(ROOT, 'sdk', 'ir-core.ts'), 'utf8');
    const sdkSrc = fs.readFileSync(path.join(ROOT, 'sdk', 'codock-sdk.ts'), 'utf8');
    assert.ok(irSrc.includes('sysApi: {'), 'ir-core runtime shim must define sysApi');
    assert.ok(irSrc.includes('Math.max(0, numericMs)'), 'ir-core delay must clamp negative/NaN values');
    assert.ok(sdkSrc.includes("now(format = 'datetime')"), 'codock-sdk now() default must match ir-core and Dart codegen');
  });

  it('CDK-R9-05: codock.sysApi.call(sysModId, action, payload) routes directly without sysApi. channel prefix', () => {
    const dart = buildFlutterDartSource({
      id: 'r9_sysapi',
      name: 'R9 SysApi',
      uiJson: makeUiJson(),
      tsCode: `
        codock.ui.onClick('runBtn', async () => {
          const res = await codock.sysApi.call('neis', 'getMeal', { x: 1 });
          codock.ui.setText('statusText', String(res));
        });
      `,
    });
    assert.ok(
      dart.includes("_bodockSysApiDirectCall('neis.getMeal',"),
      'expected codock.sysApi.call(neis, getMeal, ...) to emit neis.getMeal channel without sysApi. prefix',
    );
    assert.ok(
      !dart.includes("_bodockSysApiCall('neis.getMeal'"),
      'must not route sysApi.call through prefixed _bodockSysApiCall',
    );
    assert.ok(
      dart.includes("return await _bodockIpcCall(channel, params, 'sysApi ($channel)');"),
      'expected _bodockSysApiDirectCall to forward raw channel directly to _bodockIpcCall',
    );
  });

  it('CDK-R9-04 (Dart parity): _codockNow formats iso, date, time, and datetime in ko-KR matching JS', () => {
    const dart = buildFlutterDartSource({
      id: 'r9_now',
      name: 'R9 Now',
      uiJson: makeUiJson(),
      tsCode: `codock.ui.onClick('runBtn', () => { codock.ui.setText('statusText', codock.now()); });`,
    });
    assert.ok(dart.includes("if (f == 'iso') return now.toIso8601String();"));
    assert.ok(dart.includes("if (f == 'date') return '${now.year}. ${now.month}. ${now.day}.';"));
    assert.ok(dart.includes("final period = now.hour < 12 ? '오전' : '오후';"));
    assert.ok(dart.includes("if (f == 'time') return '$period "));
  });

  it('CDK-R9-06: transpiles JS switch/case/default statements into valid Dart switch syntax', () => {
    const dart = buildFlutterDartSource({
      id: 'r9_switch',
      name: 'R9 Switch',
      uiJson: makeUiJson(),
      tsCode: `
        codock.ui.onClick('runBtn', () => {
          const mode = 'a';
          let out = '';
          switch (mode) {
            case 'a':
              out = 'alpha';
              break;
            default:
              out = 'other';
              break;
          }
          codock.ui.setText('statusText', out);
        });
      `,
    });
    assert.ok(dart.includes('switch (mode) {'), 'expected Dart switch statement');
    assert.ok(!dart.includes('_v_switch('), 'must not emit bogus _v_switch call');
    assert.ok(!dart.includes('_v_case;'), 'must not emit bogus _v_case statement');
  });

  it('CDK-R9-07 & CDK-R9-08: McpPanel guards null token and AntigravityPanel survives stale kill + restores stdin on error', () => {
    const mcpPanelSrc = fs.readFileSync(path.join(ROOT, 'src', 'panels', 'McpPanel.tsx'), 'utf8');
    const agyPanelSrc = fs.readFileSync(path.join(ROOT, 'src', 'panels', 'AntigravityPanel.tsx'), 'utf8');
    assert.ok(mcpPanelSrc.includes('activeEndpoint && status.token'), 'McpPanel must require status.token for config snippet');
    assert.match(agyPanelSrc, /try\s*\{\s*await cli\.kill\(prevSessionId\);\s*\}\s*catch/, 'AntigravityPanel launch must ignore stale kill errors');
    assert.ok(agyPanelSrc.includes('setStdinInput((cur) => cur || text);'), 'AntigravityPanel must restore stdinInput if sendInput throws');
  });
});
