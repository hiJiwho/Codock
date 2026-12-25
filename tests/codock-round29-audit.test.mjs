import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Codock Round 29 mcpServer & ExportModal regressions', () => {
  it('CDK-R29-01: standalone mcpServer CLI rejects valueless --workspace/--port and handles start errors', () => {
    const serverJs = path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js');
    const wsRes = spawnSync(process.execPath, [serverJs, '--workspace'], { encoding: 'utf8' });
    assert.equal(wsRes.status, 1);
    assert.ok(wsRes.stderr.includes('--workspace'));

    const portRes = spawnSync(process.execPath, [serverJs, '--port'], { encoding: 'utf8' });
    assert.equal(portRes.status, 1);
    assert.ok(portRes.stderr.includes('--port'));

    const src = readTextLf('electron/mcp/mcpServer.ts');
    assert.ok(src.includes('.catch((err) => {'));
    assert.ok(src.includes('if (!status?.running) {'));
  });

  it('CDK-R29-02: MCP write_code rejects missing/non-string code without wiping project code', async () => {
    const { CodockMcpServer, loadProjectFromDir, saveProjectToDir } = require(
      path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js'),
    );
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r29-mcp-'));
    const server = new CodockMcpServer();
    try {
      const proj = loadProjectFromDir(tmpDir);
      proj.tsCode = 'const KEEP_ME = 42;\n';
      saveProjectToDir(tmpDir, proj);
      const status = await server.start(tmpDir, false, 0);

      const res = await fetch(status.localUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${status.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'write_code', arguments: { language: 'ts', code: { bad: true } } },
        }),
      });
      const json = await res.json();
      assert.ok(json.error);
      assert.ok(json.error.message.includes('Invalid code: string expected.'));
      assert.equal(loadProjectFromDir(tmpDir).tsCode, 'const KEEP_ME = 42;\n');
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R29-03: MCP update_manifest rejects NUL bytes and strips CR/LF in single-line fields', async () => {
    const { CodockMcpServer, loadProjectFromDir } = require(
      path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js'),
    );
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r29-man-'));
    const server = new CodockMcpServer();
    try {
      const status = await server.start(tmpDir, false, 0);

      const nulRes = await fetch(status.localUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${status.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'update_manifest', arguments: { name: 'bad\0name' } },
        }),
      });
      const nulJson = await nulRes.json();
      assert.ok(nulJson.error);
      assert.ok(nulJson.error.message.includes('NUL byte'));

      const okRes = await fetch(status.localUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${status.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'update_manifest', arguments: { name: 'Hello\r\nWorld', version: '1.2\n3' } },
        }),
      });
      const okJson = await okRes.json();
      assert.equal(okJson.error, undefined);
      const updated = loadProjectFromDir(tmpDir);
      assert.equal(updated.meta.name, 'Hello World');
      assert.equal(updated.meta.version, '1.2 3');
    } finally {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R29-04: ExportModal sanitizes README heading and strips control chars in download filename', () => {
    const src = readTextLf('src/panels/ExportModal.tsx');
    const readmeIdx = src.indexOf('function buildLocalReadmeMd(');
    assert.ok(readmeIdx > -1);
    assert.ok(src.slice(readmeIdx, readmeIdx + 160).includes('sanitizeBuildScriptComment(appName)'));
    assert.ok(src.includes('\\\\/:*?"<>|\\u0000-\\u001f'));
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
