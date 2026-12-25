import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readTextLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function loadExportedFn(relPath, fnName) {
  const src = readTextLf(relPath);
  const start = src.indexOf(`export function ${fnName}(`);
  assert.ok(start > -1, `missing function ${fnName} in ${relPath}`);
  const end = src.indexOf('\n}\n', start);
  assert.ok(end > start, `missing closing brace for ${fnName}`);
  const snippet = src.slice(start, end + 2).replace(/^export /, '');
  const js = ts.transpileModule(snippet, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const ctx = { exports: {}, URL, window: { location: { origin: 'null' } } };
  vm.runInNewContext(`${js}\nexports.fn = ${fnName};`, ctx);
  return ctx.exports.fn;
}

describe('Codock Round 35 deep audit security & stability regressions', () => {
  it('CDK-R35-01: preload unsubscribe wrappers return void and guard non-function callbacks', () => {
    for (const rel of ['electron/preload.ts', 'electron/preload-preview.ts']) {
      const src = readTextLf(rel);
      assert.ok(
        !src.includes('=> ipcRenderer.removeListener('),
        `${rel} must not implicitly return ipcRenderer from unsubscribe wrapper`
      );
      assert.ok(
        src.includes("if (typeof cb !== 'function') return () => {};"),
        `${rel} must validate cb is a function before attaching ipcRenderer listener`
      );
    }
  });

  it('CDK-R35-02: securityGuards blocks dangling symlink escapes, non-iterable roots, and control/empty-userinfo URLs', () => {
    const guards = require(path.join(ROOT, 'dist-electron/electron/securityGuards.js'));
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r35-guards-'));
    try {
      const allowed = path.join(tmpBase, 'allowed');
      const outside = path.join(tmpBase, 'outside');
      fs.mkdirSync(allowed, { recursive: true });
      fs.mkdirSync(outside, { recursive: true });
      if (process.platform !== 'win32') {
        const dangling = path.join(allowed, 'dangling-escape');
        fs.symlinkSync(path.join(outside, 'does-not-exist-yet.zip'), dangling);
        assert.equal(guards.isPathWithinAllowedRoots(dangling, [allowed]), false);
      }
      assert.equal(guards.isPathWithinAllowedRoots(allowed, null), false);
      assert.equal(guards.isPathWithinAllowedRoots(allowed, 123), false);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }

    assert.equal(guards.isSafeExternalHttpUrl('https://@example.com/'), false);
    assert.equal(guards.isSafeExternalHttpUrl('https://:@example.com/'), false);
    assert.equal(guards.isSafeExternalHttpUrl('ht\ttps://example.com/'), false);
    assert.equal(guards.isSafeExternalHttpUrl('https://example.com/\x01ctrl'), false);
    assert.equal(guards.isSafeExternalHttpUrl('https://example.com/\x7fdel'), false);
    assert.equal(guards.isSafeExternalHttpUrl('https://example.com/safe'), true);
  });

  it('CDK-R35-03: main.ts hardens isAppUrl dev origin, download listener cleanup, window-controls, and sanitizeProjectId', () => {
    const mainSrc = readTextLf('electron/main.ts');
    assert.ok(mainSrc.includes('parsedTarget.origin === parsedDev.origin'));
    assert.ok(mainSrc.includes("sess.removeListener('will-download', onWillDownload)"));
    assert.ok(!mainSrc.includes('BrowserWindow.fromWebContents(event.sender) ?? mainWindow'));
    assert.ok(mainSrc.includes('WINDOWS_RESERVED_PROJECT_ID_RE'));
    assert.ok(mainSrc.includes('const openErr = await shell.openPath(realTarget)'));
  });

  it('CDK-R35-04: electronExporter hardens ZIP symlink/Zip64 checks and parseNpmDependencies', () => {
    const src = readTextLf('electron/exporters/electronExporter.ts');
    assert.ok(src.includes('MAX_SYMLINK_TARGET_BYTES'));
    assert.ok(src.includes('maxOutputLength: MAX_SYMLINK_TARGET_BYTES'));
    assert.ok(src.includes('resolvedLinkTarget.startsWith(resolvedStaging + path.sep)'));
    assert.ok(src.includes('MAX_ZIP_CD_BYTES'));
    assert.ok(src.includes('FORBIDDEN_NPM_DEP_KEYS'));
    assert.ok(src.includes('UNSAFE_NPM_VER_SCHEME_RE'));
  });

  it('CDK-R35-05: webBdmExporter rejects symlink store-pr dirs & bdm-manifest blocks multi-encoded paths and non-string fields', async () => {
    const { exportWebBdm } = require(path.join(ROOT, 'dist-electron/electron/exporters/webBdmExporter.js'));
    const { validateBdmManifest, validateForStorePr } = require(
      path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js')
    );

    const multiEncErrs = validateBdmManifest({
      id: 'safe-app',
      name: 'Safe',
      version: '1.0.0',
      tier: 'third',
      entry: '%252e%252e%252fsecret.html',
    });
    assert.ok(multiEncErrs.length > 0, 'double-encoded traversal must be rejected');

    const driveEncErrs = validateBdmManifest({
      id: 'safe-app',
      name: 'Safe',
      version: '1.0.0',
      tier: 'third',
      entry: '%43%3a/Windows/win.ini',
    });
    assert.ok(driveEncErrs.length > 0, 'encoded Windows drive letter must be rejected');

    const nonStrErrs = validateBdmManifest({
      id: 'safe-app',
      name: 'Safe',
      version: '1.0.0',
      tier: 'third',
      entry: 123,
      url: 'https://example.com',
      icon: 456,
      accentColor: {},
    });
    assert.ok(nonStrErrs.length >= 3, 'non-string entry/icon/accentColor must be rejected');

    const storePrRes = validateForStorePr({
      id: 'safe-app',
      name: 'Safe',
      version: '1.0.0',
      tier: 'second',
      entry: 'module.evc',
      url: 'javascript:alert(1)',
    });
    assert.equal(storePrRes.valid, false);

    if (process.platform !== 'win32') {
      const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r35-webbdm-'));
      try {
        const outDir = path.join(tmpBase, 'out');
        const outside = path.join(tmpBase, 'outside');
        fs.mkdirSync(outDir, { recursive: true });
        fs.mkdirSync(outside, { recursive: true });
        fs.symlinkSync(outside, path.join(outDir, 'store-pr'));
        const res = await exportWebBdm(
          {
            meta: {
              id: 'symlink-test',
              name: 'Symlink Test',
              version: '1.0.0',
              author: 'Codock',
              description: 'Test',
              category: 'education',
            },
            uiJson: JSON.stringify({
              ROOT: { type: { resolvedName: 'PageContainer' }, props: {}, nodes: [] },
            }),
            tsCode: 'codock.ui.setText("t", "hi");',
          },
          outDir,
          { storePrFolder: true }
        );
        assert.equal(res.ok, false);
        assert.equal(res.errorCode, 'UNSAFE_PATH');
      } finally {
        fs.rmSync(tmpBase, { recursive: true, force: true });
      }
    }
  });

  it('CDK-R35-06: isSafeAssetDataUri strictly validates base64 payload charset', () => {
    const { isSafeAssetDataUri } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
    assert.equal(isSafeAssetDataUri('data:image/png;base64,");background:url(x)//'), false);
    assert.equal(isSafeAssetDataUri('data:image/svg+xml;base64," data-x="1'), false);
    assert.equal(isSafeAssetDataUri('data:image/png;base64,iVBORw0KGgo='), true);
  });

  it('CDK-R35-07: flutter-logic-codegen blocks malformed ident/shorthand injection and flutter-pubspec reserves http', () => {
    const { compileTsToFlutterDart } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js')
    );
    const { sanitizeDartPackageName } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js')
    );

    const varRes = compileTsToFlutterDart('let "a; void pwn() {} //" = 1;');
    assert.ok(!varRes.stateFieldsDart.includes('void pwn()'));

    const objRes = compileTsToFlutterDart('const o = { "1}; void pwn() {} //" };');
    assert.ok(!objRes.stateFieldsDart.includes(': 1}; void pwn()'));

    const strRes = compileTsToFlutterDart('const s = "x\\u2028y\\u0000z";');
    assert.ok(!strRes.stateFieldsDart.includes('\u2028'));
    assert.ok(!strRes.stateFieldsDart.includes('\u0000'));

    assert.equal(sanitizeDartPackageName('http'), 'codock_http');
  });

  it('CDK-R35-08: ir-core blocks CSS declaration injection, script <!-- desync, non-IMG setImage, and prototype lookups', () => {
    const { renderNodeToHtml, renderNodeToDart, escapeInlineScript } = require(
      path.join(ROOT, 'dist-electron/sdk/ir-core.js')
    );

    const html = renderNodeToHtml(
      {
        ROOT: {
          type: { resolvedName: 'PageContainer' },
          props: { background: 'red;background-image:url(https://evil.example/x)' },
          nodes: ['__proto__'],
        },
      },
      'ROOT'
    );
    assert.ok(!html.includes('background-image:url(https://evil.example/x)'));
    assert.ok(!html.includes('id="__proto__"'));

    assert.ok(!escapeInlineScript('const x = "<!--<script>";').includes('<!--'));
    assert.doesNotThrow(() =>
      renderNodeToDart(
        {
          ROOT: {
            type: { resolvedName: 'PageContainer' },
            props: {},
            nodes: 'bad',
          },
        },
        'ROOT'
      )
    );

    const src = readTextLf('sdk/ir-core.ts');
    assert.ok(src.includes("String(el.tagName || '').toUpperCase() !== 'IMG'"));
    assert.ok(src.includes('Object.prototype.hasOwnProperty.call(rawBodock.capabilities, feature)'));
    assert.ok(src.includes('Object.prototype.hasOwnProperty.call(o, key)'));
  });

  it('CDK-R35-09: exportSafety, exportCancelRegistry, mcpServer, and googleDriveSync edge-case hardening', async () => {
    const { resolveCollisionSafePath } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/exportSafety.js')
    );
    const { ExportCancelRegistry } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/exportCancelRegistry.js')
    );
    const { CodockMcpServer } = require(
      path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js')
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r35-safety-'));
    try {
      for (const badExt of ['.zip\t', '.zip\x07', '.zip ', '.zip.']) {
        assert.throws(
          () => resolveCollisionSafePath(tmpDir, 'demo', badExt),
          (err) => err?.code === 'UNSAFE_PATH'
        );
      }
      if (process.platform !== 'win32') {
        fs.symlinkSync(path.join(tmpDir, 'missing-target'), path.join(tmpDir, 'demo.web.BDM'));
        const res = resolveCollisionSafePath(tmpDir, 'demo', '.web.BDM', { avoidCollision: true });
        assert.equal(res.renamed, true);
        assert.ok(res.filePath.endsWith('demo-2.web.BDM'));
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const reg = new ExportCancelRegistry();
    const r1 = reg.register('a');
    let reentrant = null;
    r1.signal.addEventListener('abort', () => {
      reentrant = reg.register('a');
    });
    const r1Replaced = reg.register('a');
    assert.equal(r1.signal.aborted, true);
    assert.ok(reentrant && reentrant.signal.aborted === false);
    assert.equal(r1Replaced.signal.aborted, true);
    assert.equal(reg.cancel('a'), true);
    assert.equal(reentrant.signal.aborted, true);

    const r2 = reg.register('b');
    const r3 = reg.register('c');
    assert.equal(reg.cancelAll(), 2);
    assert.equal(r2.signal.aborted, true);
    assert.equal(r3.signal.aborted, true);
    assert.equal(reg.size, 0);

    const cancelSrc = readTextLf('electron/exporters/exportCancelRegistry.ts');
    assert.ok(cancelSrc.includes('this.controllers.set(id, controller);'));
    assert.ok(cancelSrc.includes('try {'));

    const mcpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r35-mcp-'));
    try {
      const srv = new CodockMcpServer();
      const startP = srv.start(mcpDir, false, 0);
      await srv.stop();
      await startP;
      const st = srv.getStatus();
      assert.equal(st.running, false);
      assert.equal(st.token, null);
      assert.equal(st.workspaceDir, null);
    } finally {
      fs.rmSync(mcpDir, { recursive: true, force: true });
    }

    const isAllowedOAuthOrigin = loadExportedFn('src/utils/googleDriveSync.ts', 'isAllowedOAuthOrigin');
    assert.equal(isAllowedOAuthOrigin('null'), false);
    assert.equal(isAllowedOAuthOrigin(''), false);
    assert.equal(isAllowedOAuthOrigin('https://login.bodock.753210.xyz'), true);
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
