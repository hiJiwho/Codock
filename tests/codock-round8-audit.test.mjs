import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const { buildFlutterDartSource } = require('../dist-electron/electron/exporters/irTranspiler.js');
const { CodockMcpServer, resolveAllowedCorsOrigin } = require('../dist-electron/electron/mcp/mcpServer.js');

const ROOT = path.resolve(import.meta.dirname, '..');

function makeUiJson() {
  return JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      isCanvas: true,
      props: { title: 'Round 8 App', padding: 16 },
      nodes: ['txt1', 'btn1'],
    },
    txt1: {
      type: { resolvedName: 'Text' },
      props: { compId: 'statusText', text: 'Ready' },
      parent: 'ROOT',
      nodes: [],
    },
    btn1: {
      type: { resolvedName: 'Button' },
      props: { compId: 'runBtn', text: 'Run' },
      parent: 'ROOT',
      nodes: [],
    },
  });
}

function sendHttpRequest(urlStr, { method = 'GET', headers = {} } = {}) {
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
    req.end();
  });
}

describe('Codock Round 8 Deep Audit Regressions', () => {
  it('CDK-R8-01: transpiles nested setInterval inside onStart via _startInterval and cancels timers in dispose()', () => {
    const dart = buildFlutterDartSource({
      id: 'r8_interval',
      name: 'R8 Interval',
      uiJson: makeUiJson(),
      tsCode: `
        let count = 0;
        codock.ui.onStart(() => {
          setInterval(() => {
            count = count + 1;
            codock.ui.setText('statusText', 'tick ' + count);
          }, 1000);
        });
      `,
    });
    assert.ok(dart.includes('_startInterval('), 'expected nested setInterval to emit _startInterval');
    assert.ok(!/\bsetInterval\s*\(/.test(dart), 'raw setInterval must not leak into Dart output');
    assert.ok(dart.includes('Timer.periodic('), 'expected Timer.periodic inside _startInterval');
    assert.ok(dart.includes('final List<Timer> _timers = [];'), 'expected _timers list');
    assert.ok(dart.includes('void dispose()'), 'expected dispose() to cancel timers');
  });

  it('CDK-R8-02: transpiles codock.os.clipboardSet and codock.clipboard.write to _bodockSync clipboard.write', () => {
    for (const callExpr of ["codock.os.clipboardSet('hello')", "codock.clipboard.write('world')"]) {
      const dart = buildFlutterDartSource({
        id: 'r8_clip',
        name: 'R8 Clipboard',
        uiJson: makeUiJson(),
        tsCode: `codock.ui.onClick('runBtn', () => { ${callExpr}; });`,
      });
      assert.ok(
        dart.includes("_bodockSync('clipboard.write', <String, dynamic>{'text': _toText("),
        `expected clipboard.write bridge call for ${callExpr}`,
      );
      assert.ok(dart.includes("bodockCallSync(method, jsonEncode(params))"), 'expected _bodockSync helper');
    }
  });

  it('CDK-R8-03: restricts MCP CORS to loopback origins or CODOCK_MCP_ALLOWED_ORIGINS (no wildcard *)', async () => {
    assert.equal(resolveAllowedCorsOrigin('http://localhost:5173', ''), 'http://localhost:5173');
    assert.equal(resolveAllowedCorsOrigin('http://127.0.0.1:47821', ''), 'http://127.0.0.1:47821');
    assert.equal(resolveAllowedCorsOrigin('http://[::1]:3000', ''), 'http://[::1]:3000');
    assert.equal(resolveAllowedCorsOrigin('https://evil.example', ''), null);
    assert.equal(
      resolveAllowedCorsOrigin('https://studio.example.com', 'https://other.example, https://studio.example.com'),
      'https://studio.example.com',
    );
    assert.equal(resolveAllowedCorsOrigin(undefined, ''), null);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r8-mcp-'));
    const srv = new CodockMcpServer();
    try {
      const status = await srv.start(tmpDir, false, 0);
      const healthUrl = status.localUrl.replace(/\/mcp$/, '/health');

      const healthEvil = await sendHttpRequest(healthUrl, {
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(healthEvil.status, 200);
      assert.equal(healthEvil.headers['access-control-allow-origin'], undefined);

      const healthLocal = await sendHttpRequest(healthUrl, {
        headers: { Origin: 'http://127.0.0.1:5173' },
      });
      assert.equal(healthLocal.status, 200);
      assert.equal(healthLocal.headers['access-control-allow-origin'], 'http://127.0.0.1:5173');
      assert.equal(healthLocal.headers['vary'], 'Origin');

      const preflightEvil = await sendHttpRequest(status.localUrl, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(preflightEvil.status, 403);
      assert.equal(preflightEvil.headers['access-control-allow-origin'], undefined);

      const preflightLocal = await sendHttpRequest(status.localUrl, {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      });
      assert.equal(preflightLocal.status, 204);
      assert.equal(preflightLocal.headers['access-control-allow-origin'], 'http://localhost:5173');
    } finally {
      await srv.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R8-04 & CDK-R8-05: main.ts blocks non-main will-download and guards openPreviewPopup races', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.ts'), 'utf8');
    assert.match(
      mainSrc,
      /webContents !== mainWindow\.webContents\)\s*\{\s*event\.preventDefault\(\);\s*return;/,
      'will-download must call event.preventDefault() for non-main webContents',
    );
    assert.match(
      mainSrc,
      /if \(previewWindow === createdPreviewWin\)\s*\{\s*previewWindow = null;/,
      'previewWindow closed listener must check previewWindow === createdPreviewWin',
    );
    assert.match(
      mainSrc,
      /\.finally\(\(\) => \{\s*if \(prevPreviewDir && prevPreviewDir !== previewDir && prevPreviewDir !== activePreviewDir\)/,
      'prevPreviewDir must be cleaned up after loadFile settles without deleting activePreviewDir',
    );
  });

  it('CDK-R8-06: exported Electron main.js validates external HTTP URLs before shell.openExternal', () => {
    const exporterSrc = fs.readFileSync(path.join(ROOT, 'electron', 'exporters', 'electronExporter.ts'), 'utf8');
    assert.ok(exporterSrc.includes('const isSafeExternalHttpUrl = (raw) =>'));
    assert.ok(exporterSrc.includes('!parsed.username && !parsed.password'));
    assert.ok(exporterSrc.includes('if (isSafeExternalHttpUrl(url)) void shell.openExternal(String(url));'));
  });

  it('CDK-R8-07: flutterBdmExporter combines and truncates Windows stderr/stdout consistently', () => {
    const exporterSrc = fs.readFileSync(path.join(ROOT, 'electron', 'exporters', 'flutterBdmExporter.ts'), 'utf8');
    const matches = exporterSrc.match(/const detail = \[stderr, stdout\]\.filter\(Boolean\)\.join\('\\n'\);/g) || [];
    assert.ok(matches.length >= 1, 'unified async compiler runner should combine stderr/stdout for both Windows and POSIX');
  });

  it('CDK-R8-08: preserves parseInt radix and multi-arg console.log in Dart codegen', () => {
    const dart = buildFlutterDartSource({
      id: 'r8_builtins',
      name: 'R8 Builtins',
      uiJson: makeUiJson(),
      tsCode: `
        codock.ui.onClick('runBtn', () => {
          const hex = parseInt('ff', 16);
          console.log('val', hex);
          codock.ui.setText('statusText', String(hex));
        });
      `,
    });
    assert.ok(dart.includes('radix: _toSafeInt(16, 10, 2, 36)'), 'expected parseInt radix to be preserved safely');
    assert.ok(dart.includes("_toText('val') + ' ' + _toText(hex)"), 'expected console.log to join all arguments');
  });

  it('Fixture: tests/fixtures/smoke-app.flutter.BDM is a valid XVC .flutter.BDM archive', async () => {
    const fixturePath = path.join(ROOT, 'tests', 'fixtures', 'smoke-app.flutter.BDM');
    assert.ok(fs.existsSync(fixturePath), 'smoke-app.flutter.BDM fixture must exist');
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

    const dartSrc = await zip.file('lib/main.dart').async('string');
    assert.ok(dartSrc.includes('ElevatedButton('), 'smoke fixture must render ElevatedButton widget');
    assert.ok(dartSrc.includes("_handleAction('copyBtn')"), 'smoke fixture must wire copyBtn action');
    assert.ok(dartSrc.includes("_stateText['statusText']"), 'smoke fixture must render statusText widget');
    assert.ok(dartSrc.includes('_onStart()'), 'smoke fixture should include onStart logic');
    assert.ok(dartSrc.includes("'clipboard.write'"), 'smoke fixture should include clipboard.write bridge');
    assert.ok(dartSrc.includes('_bodockToast('), 'smoke fixture should include toast logic');
  });
});
