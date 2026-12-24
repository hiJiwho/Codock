import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  exportElectronApp,
  isAllowedElectronPlatform,
  ALLOWED_ELECTRON_PLATFORMS,
  buildStandaloneMainJs,
} = require('../dist-electron/electron/exporters/electronExporter.js');
const { CodockMcpServer } = require('../dist-electron/electron/mcp/mcpServer.js');

const MINIMAL_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: 'Test App', padding: 16 },
    nodes: [],
  },
});

function makeProject(projectKind = 'bodock-web') {
  return {
    meta: {
      id: 'hardening-demo',
      name: 'Hardening Demo',
      version: '1.0.0',
      author: 'Codock',
      description: 'Security hardening test project',
      category: 'education',
      projectKind,
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: MINIMAL_UI_JSON,
    tsCode: "codock.toast('ready', 'info');\n",
  };
}

describe('Electron exporter target & platform allowlist hardening', () => {
  test('isAllowedElectronPlatform accepts only exact allowlisted targets', () => {
    for (const platform of ALLOWED_ELECTRON_PLATFORMS) {
      assert.equal(isAllowedElectronPlatform(platform), true);
    }
    for (const bad of ['../win32-x64', '../../evil', 'win32-x64\\..\\x', 'freebsd-x64', '', null, 123]) {
      assert.equal(isAllowedElectronPlatform(bad), false);
    }
  });

  test('exportElectronApp blocks bodock-flutter projects with UNSUPPORTED_TARGET', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-el-target-'));
    try {
      const results = await exportElectronApp(makeProject('bodock-flutter'), ['linux-x64'], outDir, false);
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, false);
      assert.equal(results[0].errorCode, 'UNSUPPORTED_TARGET');
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  test('exportElectronApp rejects traversal platform strings without deleting outside cache dirs', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-el-plat-'));
    const cacheRoot = path.join(tmpRoot, 'runtime-cache');
    const victimDir = path.join(tmpRoot, 'victim-dir');
    const outDir = path.join(tmpRoot, 'out');
    fs.mkdirSync(cacheRoot, { recursive: true });
    fs.mkdirSync(victimDir, { recursive: true });
    fs.writeFileSync(path.join(victimDir, 'keep.txt'), 'safe', 'utf8');

    const prevCacheDir = process.env.CODOCK_RUNTIME_CACHE_DIR;
    process.env.CODOCK_RUNTIME_CACHE_DIR = cacheRoot;
    try {
      const results = await exportElectronApp(
        makeProject('electron-app'),
        ['../victim-dir'],
        outDir,
        false
      );
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, false);
      assert.equal(results[0].errorCode, 'INVALID_PLATFORM');
      assert.equal(fs.existsSync(path.join(victimDir, 'keep.txt')), true);
    } finally {
      if (prevCacheDir === undefined) delete process.env.CODOCK_RUNTIME_CACHE_DIR;
      else process.env.CODOCK_RUNTIME_CACHE_DIR = prevCacheDir;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('CodockMcpServer strict tool argument validation', () => {
  async function callRpc(url, token, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  }

  test('rejects invalid arguments shapes, languages, BDM kinds, and Electron platforms', async () => {
    const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-mcp-val-'));
    const server = new CodockMcpServer();
    try {
      const st = await server.start(wsDir, false, 0);
      assert.ok(st.localUrl && st.token);

      // 1) Non-object arguments (array)
      const badArgsRes = await callRpc(st.localUrl, st.token, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'read_code', arguments: ['ts'] },
      });
      assert.equal(badArgsRes.status, 200);
      assert.match(badArgsRes.json.error?.message ?? '', /plain object/i);

      // 2) Unsupported language in write_code & read_code
      const badLangRes = await callRpc(st.localUrl, st.token, {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'write_code', arguments: { language: 'python', code: 'print(1)' } },
      });
      assert.match(badLangRes.json.error?.message ?? '', /Unsupported language/i);

      // 3) Unsupported BDM kind
      const badKindRes = await callRpc(st.localUrl, st.token, {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'export_bdm', arguments: { kind: 'native' } },
      });
      assert.match(badKindRes.json.error?.message ?? '', /Unsupported BDM kind/i);

      // 4) Traversal / unknown Electron platform
      const badPlatRes = await callRpc(st.localUrl, st.token, {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'export_electron', arguments: { platforms: ['../../evil'] } },
      });
      assert.match(badPlatRes.json.error?.message ?? '', /Unsupported Electron platform/i);

      // 5) Empty Electron platforms array
      const emptyPlatRes = await callRpc(st.localUrl, st.token, {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'export_electron', arguments: { platforms: [] } },
      });
      assert.match(emptyPlatRes.json.error?.message ?? '', /non-empty array/i);

      // 6) Valid read_code still works
      const okRes = await callRpc(st.localUrl, st.token, {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'read_code', arguments: { language: 'ts' } },
      });
      assert.equal(okRes.json.error, undefined);
      assert.ok(Array.isArray(okRes.json.result?.content));
    } finally {
      await server.stop();
      fs.rmSync(wsDir, { recursive: true, force: true });
    }
  });
});

describe('Generated standalone Electron main.js security hardening', () => {
  test('emits syntactically valid JS with sandbox, navigation containment, sender guard, and prototype-safe KV', () => {
    const code = buildStandaloneMainJs('My "Safe" App');
    assert.doesNotThrow(() => new vm.Script(code), 'generated main.js must be valid JavaScript');
    assert.match(code, /sandbox:\s*true/);
    assert.match(code, /contextIsolation:\s*true/);
    assert.match(code, /nodeIntegration:\s*false/);
    assert.match(code, /setWindowOpenHandler/);
    assert.match(code, /action:\s*'deny'/);
    assert.match(code, /will-navigate/);
    assert.match(code, /isAppFileUrl/);
    assert.match(code, /FORBIDDEN_KV_KEYS/);
    assert.match(code, /Object\.create\(null\)/);
    assert.match(code, /includes\('\\0'\)/);
    assert.match(code, /isPathWithinDir/);

    const handlers = [
      'window-controls',
      'codock:kvGet',
      'codock:kvSet',
      'codock:kvRemove',
      'codock:toast',
      'codock:nodeReadFile',
      'codock:nodeWriteFile',
      'codock:nodeExec',
    ];
    for (const channel of handlers) {
      const idx = code.indexOf(`ipcMain.handle('${channel}'`);
      assert.ok(idx >= 0, `missing ipcMain.handle('${channel}')`);
      const snippet = code.slice(idx, idx + 220);
      assert.match(snippet, /requireMainSender\(event\)/, `${channel} must verify requireMainSender(event)`);
    }
  });
});
