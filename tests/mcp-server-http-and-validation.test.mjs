import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  CodockMcpServer,
  isAuthorizedBearer,
} = require('../dist-electron/electron/mcp/mcpServer.js');

function sendRawPost(urlStr, { headers = {}, chunks = [] }) {
  const url = new URL(urlStr);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'POST',
        headers,
      },
      (res) => {
        const bufs = [];
        res.on('data', (d) => bufs.push(d));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            body: Buffer.concat(bufs).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    for (const c of chunks) {
      req.write(c);
    }
    req.end();
  });
}

test('isAuthorizedBearer validates exact token in constant time and rejects mismatches', () => {
  assert.equal(isAuthorizedBearer('Bearer secret123', 'secret123'), true);
  assert.equal(isAuthorizedBearer('Bearer secret124', 'secret123'), false);
  assert.equal(isAuthorizedBearer('Bearer short', 'secret123'), false);
  assert.equal(isAuthorizedBearer('secret123', 'secret123'), false);
  assert.equal(isAuthorizedBearer('', 'secret123'), false);
  assert.equal(isAuthorizedBearer('Bearer ', ''), false);
});

test('CodockMcpServer rejects invalid JSON-RPC payloads, handles split UTF-8 chunks, and validates Craft UI JSON', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-mcp-test-'));
  const srv = new CodockMcpServer();
  try {
    const status = await srv.start(tmpDir, false, 0);
    assert.ok(status.running && status.localUrl && status.token);
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${status.token}`,
    };

    // 1. Unauthorized request -> 401
    const unauth = await sendRawPost(status.localUrl, {
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
      chunks: [Buffer.from('{"jsonrpc":"2.0","id":1,"method":"initialize"}')],
    });
    assert.equal(unauth.status, 401);

    // 2. JSON null / primitive / array -> HTTP 400 JSON-RPC -32600 (no crash)
    for (const badPayload of ['null', '123', '"hello"', '[]']) {
      const resp = await sendRawPost(status.localUrl, {
        headers: authHeaders,
        chunks: [Buffer.from(badPayload, 'utf8')],
      });
      assert.equal(resp.status, 400, `expected 400 for ${badPayload}`);
      const parsed = JSON.parse(resp.body);
      assert.equal(parsed.error?.code, -32600);
    }

    // 3. Multi-byte Korean UTF-8 split mid-character across TCP chunks
    const koreanCode = 'const msg = "안녕하세요 코독";';
    const writePayload = Buffer.from(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'write_code', arguments: { language: 'ts', code: koreanCode } },
      }),
      'utf8',
    );
    const splitIdx = writePayload.indexOf(Buffer.from('안', 'utf8')) + 1; // mid-character split
    assert.ok(splitIdx > 0);
    const splitResp = await sendRawPost(status.localUrl, {
      headers: authHeaders,
      chunks: [writePayload.subarray(0, splitIdx), writePayload.subarray(splitIdx)],
    });
    assert.equal(splitResp.status, 200);
    const splitJson = JSON.parse(splitResp.body);
    assert.equal(splitJson.error, undefined);

    const readResp = await sendRawPost(status.localUrl, {
      headers: authHeaders,
      chunks: [
        Buffer.from(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'read_code', arguments: { language: 'ts' } },
          }),
        ),
      ],
    });
    assert.equal(JSON.parse(readResp.body).result.content[0].text, koreanCode);

    // 4. update_ui_tree & update_widget_ui_tree reject invalid Craft JSON (e.g. {}, null, [])
    for (const toolName of ['update_ui_tree', 'update_widget_ui_tree']) {
      const argKey = toolName === 'update_ui_tree' ? 'uiJson' : 'widgetUiJson';
      const invalidResp = await sendRawPost(status.localUrl, {
        headers: authHeaders,
        chunks: [
          Buffer.from(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 4,
              method: 'tools/call',
              params: { name: toolName, arguments: { [argKey]: '{}' } },
            }),
          ),
        ],
      });
      const parsed = JSON.parse(invalidResp.body);
      assert.equal(parsed.error?.code, -32000);
      assert.match(parsed.error?.message || '', /Invalid Craft\.js/);
    }

    // 5. Valid Craft UI JSON succeeds and list_components skips null entries safely
    const validUi = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'CodockScreen' },
        isCanvas: true,
        props: { compId: 'root_1' },
        displayName: 'CodockScreen',
        nodes: [],
      },
      danglingNull: null,
    });
    const validResp = await sendRawPost(status.localUrl, {
      headers: authHeaders,
      chunks: [
        Buffer.from(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: { name: 'update_ui_tree', arguments: { uiJson: validUi } },
          }),
        ),
      ],
    });
    assert.equal(JSON.parse(validResp.body).error, undefined);

    const listResp = await sendRawPost(status.localUrl, {
      headers: authHeaders,
      chunks: [
        Buffer.from(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 6,
            method: 'tools/call',
            params: { name: 'list_components', arguments: {} },
          }),
        ),
      ],
    });
    const listData = JSON.parse(JSON.parse(listResp.body).result.content[0].text);
    assert.deepEqual(listData.main, [{ compId: 'root_1', type: 'CodockScreen' }]);
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
