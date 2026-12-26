import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n?/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

describe('Codock Round 43 deep audit regressions (CDK-R43-01..10)', () => {
  it('CDK-R43-01 (P1): generated standalone main.js executes at runtime without ReferenceError, passes nodeReadFile normal read, and rejects symlinks/traversal', async () => {
    const JSZip = require('jszip');
    const ts = require('typescript');
    const { exportElectronApp } = require('../dist-electron/electron/exporters/electronExporter.js');

    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r43-standalone-out-'));
    const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r43-userdata-'));
    const tmpOutside = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r43-outside-'));
    try {
      const sampleProject = {
        meta: {
          id: 'r43-runtime-test',
          name: 'R43 Runtime Test',
          version: '1.0.0',
          author: 'Codock',
          description: 'Runtime test for standalone main.js',
          category: 'education',
          widgetEnabled: false,
          defaultSpanX: 2,
          defaultSpanY: 2,
        },
        uiJson: JSON.stringify({
          ROOT: {
            type: { resolvedName: 'PageContainer' },
            isCanvas: true,
            props: { title: 'R43', padding: 16 },
            nodes: [],
          },
        }),
        tsCode: `codock.toast('ready', 'info');`,
        blocksXml: '',
        dartCode: '',
      };

      const results = await exportElectronApp(sampleProject, ['linux-x64'], tmpOut, false, {
        enforceDualRuntime: false,
      });
      assert.equal(results.length, 1);
      assert.equal(results[0].ok, true);

      const zip = await JSZip.loadAsync(fs.readFileSync(results[0].outputPath));
      const mainJsEntry = zip.file('app/main.js');
      assert.ok(mainJsEntry, 'exported Electron ZIP must contain app/main.js');
      const mainJsCode = await mainJsEntry.async('string');

      // 1. Static check: no undefined appDataRoot reference anywhere in generated main.js
      assert.doesNotMatch(mainJsCode, /\bappDataRoot\b/, 'generated main.js must not reference undefined appDataRoot');

      // 2. Syntax check via TypeScript parser
      const sf = ts.createSourceFile('app/main.js', mainJsCode, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
      assert.equal((sf.parseDiagnostics || []).length, 0, 'generated main.js must have zero syntax errors');

      // 3. Runtime execution of generated main.js with an Electron stub
      const ipcHandlers = new Map();
      const fakeAppDir = path.join(tmpUserData, 'app');
      fs.mkdirSync(fakeAppDir, { recursive: true });
      const indexHtmlPath = path.join(fakeAppDir, 'index.html');
      fs.writeFileSync(indexHtmlPath, '<!DOCTYPE html><html><body>ok</body></html>', 'utf8');
      const appFileUrl = pathToFileURL(fs.realpathSync(indexHtmlPath)).href;

      const mainFrameStub = { url: appFileUrl };
      const webContentsStub = {
        mainFrame: mainFrameStub,
        isDestroyed: () => false,
        session: {
          webRequest: { onHeadersReceived: () => {} },
          setPermissionRequestHandler: () => {},
          setPermissionCheckHandler: () => {},
        },
        on: () => {},
        setWindowOpenHandler: () => {},
        send: () => {},
      };
      class FakeBrowserWindow {
        constructor() {
          this.webContents = webContentsStub;
        }
        isDestroyed() {
          return false;
        }
        isMaximized() {
          return false;
        }
        on() {}
        loadFile() {
          return Promise.resolve();
        }
        minimize() {}
        maximize() {}
        unmaximize() {}
        close() {}
      }
      const electronStub = {
        app: {
          getPath: (key) => {
            if (key === 'userData') return tmpUserData;
            return tmpUserData;
          },
          whenReady: () => ({
            then: (fn) => {
              fn();
              return { catch: () => {} };
            },
          }),
          on: () => {},
          quit: () => {},
        },
        BrowserWindow: FakeBrowserWindow,
        ipcMain: {
          handle: (channel, handler) => {
            ipcHandlers.set(channel, handler);
          },
        },
        Menu: { setApplicationMenu: () => {} },
        shell: { openExternal: () => Promise.resolve() },
        dialog: {},
      };

      const customRequire = (mod) => {
        if (mod === 'electron') return electronStub;
        return require(mod);
      };

      const sandbox = {
        require: customRequire,
        module: { exports: {} },
        exports: {},
        __dirname: fakeAppDir,
        __filename: path.join(fakeAppDir, 'main.js'),
        process,
        Buffer,
        console,
        URL,
        setTimeout,
        clearTimeout,
      };
      vm.runInNewContext(mainJsCode, sandbox, { filename: 'standalone-main.js' });

      assert.ok(ipcHandlers.has('codock:nodeReadFile'), 'codock:nodeReadFile handler must be registered');
      assert.ok(ipcHandlers.has('codock:nodeWriteFile'), 'codock:nodeWriteFile handler must be registered');
      assert.ok(ipcHandlers.has('codock:kvSet'), 'codock:kvSet handler must be registered');
      assert.ok(ipcHandlers.has('codock:kvGet'), 'codock:kvGet handler must be registered');

      const fakeEvent = {
        sender: webContentsStub,
        senderFrame: mainFrameStub,
      };

      // 3a. Normal write + read MUST succeed (no ReferenceError!)
      await ipcHandlers.get('codock:nodeWriteFile')(fakeEvent, 'notes/hello.txt', '안녕하세요 R43!');
      const readRes = await ipcHandlers.get('codock:nodeReadFile')(fakeEvent, 'notes/hello.txt');
      assert.equal(readRes, '안녕하세요 R43!');

      // 3b. KV set + get MUST succeed
      await ipcHandlers.get('codock:kvSet')(fakeEvent, 'greeting', 'ok-r43');
      assert.equal(await ipcHandlers.get('codock:kvGet')(fakeEvent, 'greeting'), 'ok-r43');

      // 3c. Path traversal MUST be rejected
      await assert.rejects(
        async () => ipcHandlers.get('codock:nodeReadFile')(fakeEvent, '../escape.txt'),
        /path not allowed|Path escape denied|Refusing/i,
      );

      // 3d. Symlink inside userData/app-data pointing outside MUST be rejected
      const outsideSecret = path.join(tmpOutside, 'secret.txt');
      fs.writeFileSync(outsideSecret, 'TOP_SECRET', 'utf8');
      const symlinkPath = path.join(tmpUserData, 'app-data', 'leak-link.txt');
      let symlinkCreated = false;
      try {
        fs.symlinkSync(outsideSecret, symlinkPath, 'file');
        symlinkCreated = true;
      } catch {
        // Windows without Developer Mode / SeCreateSymbolicLinkPrivilege may disallow file symlinks
      }
      if (symlinkCreated) {
        await assert.rejects(
          async () => ipcHandlers.get('codock:nodeReadFile')(fakeEvent, 'leak-link.txt'),
          /path not allowed|symlink|non-regular|outside|ELOOP|Path escape/i,
        );
      }
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
      fs.rmSync(tmpUserData, { recursive: true, force: true });
      fs.rmSync(tmpOutside, { recursive: true, force: true });
    }
  });

  it('CDK-R43-02: injectCspMetaSafe blocks quoted-attribute & noscript/xmp/iframe spoofs; main.ts/securityGuards/updater harden dev URL, bundles, and System32', () => {
    const {
      injectCspMetaSafe,
      maskHtmlForCspInjection,
      resolveWindowsSystem32Exe,
    } = require('../dist-electron/electron/securityGuards.js');

    // Quoted attribute containing fake <head> must NOT be used as injection point
    const quotedAttrHtml = '<!DOCTYPE html><html data-x="<head>"><head><title>App</title></head><body>ok</body></html>';
    const injected1 = injectCspMetaSafe(quotedAttrHtml, "default-src 'self'");
    assert.ok(injected1.includes('<html data-x="<head>"><head><meta http-equiv="Content-Security-Policy"'));
    assert.equal(injected1.indexOf('<meta http-equiv="Content-Security-Policy"'), quotedAttrHtml.indexOf('<title>'));

    // <noscript><head></noscript> must be masked and skipped in favor of real <head>
    const noscriptHtml = '<!DOCTYPE html><html><noscript><head></noscript><head><title>Real</title></head><body>ok</body></html>';
    const injected2 = injectCspMetaSafe(noscriptHtml, "default-src 'self'");
    assert.ok(injected2.includes('</noscript><head><meta http-equiv="Content-Security-Policy"'));

    // <xmp><head></xmp> and <iframe><head></iframe> must be masked
    const xmpHtml = '<!DOCTYPE html><html><xmp><head></xmp><iframe><head></iframe><head></head></html>';
    const maskedXmp = maskHtmlForCspInjection(xmpHtml);
    assert.equal(maskedXmp.length, xmpHtml.length);
    const injected3 = injectCspMetaSafe(xmpHtml, "default-src 'self'");
    assert.ok(injected3.includes('</iframe><head><meta http-equiv="Content-Security-Policy"'));

    // resolveWindowsSystem32Exe returns a non-empty string
    assert.equal(typeof resolveWindowsSystem32Exe('cmd.exe'), 'string');
    assert.ok(resolveWindowsSystem32Exe('taskkill.exe').length > 0);

    // main.ts & updater.ts & securityGuards.ts static checks
    const mainSrc = readLf('electron/main.ts');
    assert.match(mainSrc, /function getTrustedDevServerUrl\(\)/);
    assert.match(mainSrc, /if \(app\.isPackaged\) return null;/);
    assert.match(mainSrc, /systemextension/);
    assert.match(mainSrc, /injectCspMetaSafe\(docHtml, PREVIEW_CSP\)/);

    const guardsSrc = readLf('electron/securityGuards.ts');
    assert.match(guardsSrc, /resolveWindowsSystem32Exe\('taskkill\.exe'\)/);
    assert.match(guardsSrc, /function resolveExistingRealPath[\s\S]*?return null;/);

    const updaterSrc = readLf('electron/updater.ts');
    assert.match(updaterSrc, /autoUpdater\.autoDownload = false;[\s\S]*?catch \(err\)/);
  });

  it('CDK-R43-03: exporters enforce flag wx, bigint lstat/fstat, persistent writeStream error listener, HTTP 206 If-Range, and allowlisted compiler env', () => {
    const safetySrc = readLf('electron/exporters/exportSafety.ts');
    assert.match(safetySrc, /fs\.writeFileSync\(tmpPath, data, \{ flag: 'wx' \}\)/);

    const expSrc = readLf('electron/exporters/electronExporter.ts');
    assert.match(expSrc, /fs\.lstatSync\(filePath, \{ bigint: true \}\)/);
    assert.match(expSrc, /fs\.fstatSync\(fd, \{ bigint: true \}\)/);
    assert.match(expSrc, /writeStream\.on\('error',/);
    assert.match(expSrc, /If-Range/);

    const flutterSrc = readLf('electron/exporters/flutterBdmExporter.ts');
    assert.match(flutterSrc, /fs\.lstatSync\(outEvc, \{ bigint: true \}\)/);
    assert.match(flutterSrc, /fs\.fstatSync\(fd, \{ bigint: true \}\)/);
    assert.match(flutterSrc, /buildSafeCompilerEnv/);
  });

  it('CDK-R43-04: mcpServer, tunnelManager, and antigravityBridge harden workspace/arg validation, System32 cmd.exe, post-settle tunnel errors, and secret env stripping', () => {
    const mcpSrc = readLf('electron/mcp/mcpServer.ts');
    assert.match(mcpSrc, /fs\.lstatSync\(targetPath, \{ bigint: true \}\)/);
    assert.match(mcpSrc, /fs\.fstatSync\(fd, \{ bigint: true \}\)/);
    assert.match(mcpSrc, /typeof params\.name !== 'string'/);
    assert.match(mcpSrc, /typeof args\.uiJson !== 'string'/);
    assert.match(mcpSrc, /typeof args\.widgetUiJson !== 'string'/);

    const tunnelSrc = readLf('electron/mcp/tunnelManager.ts');
    assert.match(tunnelSrc, /resolveWindowsSystem32Exe\('cmd\.exe'\)/);
    assert.match(tunnelSrc, /else if \(settled && this\.proc === child\)/);

    const bridgeSrc = readLf('electron/cli/antigravityBridge.ts');
    assert.match(bridgeSrc, /BLOCKED_CLI_ENV_EXACT/);
    assert.match(bridgeSrc, /'LD_PRELOAD'/);
    assert.match(bridgeSrc, /upper\.startsWith\('AWS_'\)/);
    assert.match(bridgeSrc, /path\.isAbsolute\(entry\)/);
    assert.match(bridgeSrc, /resolveWindowsSystem32Exe\('cmd\.exe'\)/);
  });

  it('CDK-R43-05: isSafeAssetDataUri blocks non-hex CSS escapes, line continuations, quote-truncated SVG <image>, and external <a>/<mpath> hrefs', () => {
    const { isSafeAssetDataUri } = require('../dist-electron/sdk/asset-utils.js');

    const toSvgUri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

    // Non-hex CSS escape: \u\r\l(https://evil.test/x)
    assert.equal(
      isSafeAssetDataUri(toSvgUri('<svg xmlns="http://www.w3.org/2000/svg"><style>rect{fill:\\u\\r\\l(https://evil.test/a)}</style></svg>')),
      false,
    );
    // CSS line continuation: u\<newline>rl(...)
    assert.equal(
      isSafeAssetDataUri(toSvgUri('<svg xmlns="http://www.w3.org/2000/svg"><style>rect{fill:u\\\nrl(https://evil.test/a)}</style></svg>')),
      false,
    );
    // Quote-truncated <image> with > inside earlier attribute
    assert.equal(
      isSafeAssetDataUri(toSvgUri('<svg xmlns="http://www.w3.org/2000/svg"><image title="a>b" href="https://evil.test/track.png"/></svg>')),
      false,
    );
    // Non-safe scheme or local path in <image href>
    assert.equal(
      isSafeAssetDataUri(toSvgUri('<svg xmlns="http://www.w3.org/2000/svg"><image href="ftp://evil.test/x.png"/></svg>')),
      false,
    );
    assert.equal(
      isSafeAssetDataUri(toSvgUri('<svg xmlns="http://www.w3.org/2000/svg"><image href="/etc/passwd"/></svg>')),
      false,
    );
    // External <a href>
    assert.equal(
      isSafeAssetDataUri(toSvgUri('<svg xmlns="http://www.w3.org/2000/svg"><a href="https://evil.test"><rect width="10" height="10"/></a></svg>')),
      false,
    );
    // Safe local fragment <a href="#sec"> and safe inline PNG <image> still allowed
    assert.equal(
      isSafeAssetDataUri(toSvgUri('<svg xmlns="http://www.w3.org/2000/svg"><a href="#sec"><rect width="10" height="10"/></a></svg>')),
      true,
    );
    assert.equal(
      isSafeAssetDataUri(toSvgUri('<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,iVBORw0KGgo="/></svg>')),
      true,
    );
  });

  it('CDK-R43-06: bdm-manifest & dual-runtime-guard close import-options, getBuiltinModule, eval/Function, template interpolation, mixed dot+bracket, and offset-shift bypasses', () => {
    const { inferPermissionsFromCode, isElectronOnlyCode } = require('../dist-electron/sdk/bdm-manifest.js');
    const { analyzeDualRuntimeCompliance } = require('../dist-electron/sdk/dual-runtime-guard.js');

    // bdm-manifest bypasses
    assert.ok(inferPermissionsFromCode(`const m = await import('fs', { with: { type: 'json' } });`).includes('fs'));
    assert.ok(inferPermissionsFromCode(`const fsMod = process.getBuiltinModule('fs');`).includes('fs'));
    assert.ok(inferPermissionsFromCode(`const dc = require('diagnostics_channel');`).includes('fs'));
    assert.ok(inferPermissionsFromCode(`const api = codock[\`\${'no'}\${'de'}\`].readFile('a');`).includes('fs'));
    assert.equal(isElectronOnlyCode(`const m = await import('fs', { with: { type: 'json' } });`), true);
    assert.equal(isElectronOnlyCode(`const fsMod = process.getBuiltinModule('fs');`), true);
    assert.equal(isElectronOnlyCode(`const dc = require('diagnostics_channel');`), true);

    // dual-runtime-guard mixed dot+bracket detection
    const mixedReport = analyzeDualRuntimeCompliance(`codock.school['getInfo']();`);
    assert.equal(mixedReport.compliant, false);
    assert.ok(mixedReport.violations.some((v) => v.category === 'school'));

    // dual-runtime-guard string literal containing concatenated host-like text MUST NOT false-positive
    const literalReport = analyzeDualRuntimeCompliance(`const msg = "codock['sc' + 'hool']"; codock.toast(msg, 'info');`);
    assert.equal(literalReport.compliant, true);

    // dual-runtime-guard properly branched concat bracket MUST stay compliant (no offset shift into wrong branch)
    const branchedConcat = `
      if (codock.env.isBdm) {
        const s = codock['sc' + 'hool'];
      } else {
        codock.toast('standalone', 'info');
      }
    `;
    const branchedReport = analyzeDualRuntimeCompliance(branchedConcat);
    assert.equal(branchedReport.compliant, true, `Expected compliant, got: ${JSON.stringify(branchedReport.violations)}`);

    // dual-runtime-guard unbranched concat bracket MUST be flagged
    const unbranchedConcat = `const s = codock['sc' + 'hool'];`;
    const unbranchedReport = analyzeDualRuntimeCompliance(unbranchedConcat);
    assert.equal(unbranchedReport.compliant, false);
  });

  it('CDK-R43-07: project-resilience blocks Unicode-escaped prototype keys; codock-sdk & ir-core harden sysApi, setStyle/setBg, setImage, and escapeInlineScript', () => {
    const { migrateAndSanitizeProject } = require('../dist-electron/sdk/project-resilience.js');
    const { escapeInlineScript } = require('../dist-electron/sdk/ir-core.js');

    const defaults = {
      meta: { id: 'demo', name: 'Demo', version: '1.0.0', author: 'A', description: 'D', category: 'education' },
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, props: {}, nodes: [] } }),
      blocksXml: '',
      tsCode: '',
      dartCode: '',
    };
    const unicodeProtoUi = '{"ROOT":{"type":{"resolvedName":"PageContainer"},"props":{"\\u005f_proto__":{"polluted":true},"title":"ok"},"nodes":[]}}';
    const migrated = migrateAndSanitizeProject({ ...defaults, uiJson: unicodeProtoUi }, defaults);
    assert.doesNotMatch(migrated.project.uiJson, /__proto__|polluted/);
    assert.match(migrated.project.uiJson, /"title":"ok"/);

    // escapeInlineScript escapes <script, -->, U+2028, U+2029
    const escaped = escapeInlineScript('<script>alert(1)</script><!--x-->\u2028\u2029');
    assert.doesNotMatch(escaped, /<script/i);
    assert.doesNotMatch(escaped, /<\/script/i);
    assert.doesNotMatch(escaped, /-->/);
    assert.ok(!escaped.includes('\u2028') && !escaped.includes('\u2029'));

    const sdkSrc = readLf('sdk/codock-sdk.ts');
    const sysApiIdx = sdkSrc.indexOf('async call<T = unknown>(sysModId: string, action: string');
    assert.ok(sysApiIdx > -1);
    const sysApiSlice = sdkSrc.slice(sysApiIdx, sysApiIdx + 900);
    assert.ok(
      sysApiSlice.indexOf('유효하지 않은 sysApi action입니다') < sysApiSlice.indexOf('if (hasBodock'),
      'sysApi.call must validate sysModId/action before delegating to bodockCall',
    );

    const irSrc = readLf('sdk/ir-core.ts');
    assert.match(irSrc, /url\\s\*\\\(|expression\\s\*\\\(|@import/);
  });

  it('CDK-R43-08: flutter-logic-codegen handles optional computed indexing ?.[], optional call ?.(), declared async functions, and _startInterval + _timers.clear()', () => {
    const { compileTsToFlutterDart } = require('../dist-electron/sdk/flutter-logic-codegen.js');

    const res = compileTsToFlutterDart(`
      const items = [10, 20];
      const first = items?.[0];
      const load = async () => { return 42; };
      setInterval(() => {
        codock.toast('tick', 'info');
      }, 500);
    `);
    const full = [res.stateFieldsDart, res.lifecycleDart, res.helperMethodsDart, res.userFunctionsDart, res.handlersDart].join('\n');
    assert.match(full, /_startInterval\(500,/);
    assert.match(full, /_timers\.clear\(\);/);
    assert.match(full, /Future<dynamic> load\(\) async/);
    assert.doesNotMatch(full, /items\?\.\[0\]/);
  });

  it('CDK-R43-09: Studio App, panels, builder, and Blockly harden cross-account sync, token masking, alignment finite guards, deferred XML sync, and strict npm package names', () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /googleAuthRef/);
    assert.match(appSrc, /setTabConflictRaw\(null\)/);
    assert.match(appSrc, /popupRunGenRef\.current \+= 1/);

    const uiTreeSrc = readLf('src/utils/uiTreeUtils.ts');
    assert.match(uiTreeSrc, /MAX_UI_TREE_SCAN_NODES/);
    assert.match(uiTreeSrc, /Object\.prototype\.hasOwnProperty\.call/);

    const exportModalSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(exportModalSrc, /\\u0085\\u2028\\u2029/);
    assert.match(exportModalSrc, /isCurrent\?: \(\) => boolean/);

    const mcpPanelSrc = readLf('src/panels/McpPanel.tsx');
    assert.match(mcpPanelSrc, /const \[showToken, setShowToken\] = useState\(false\)/);
    assert.match(mcpPanelSrc, /displayedConfigSnippet/);

    const craftSrc = readLf('src/builder/CraftCanvas.tsx');
    assert.match(craftSrc, /Number\.isFinite\(w\)/);
    assert.match(craftSrc, /Number\.isFinite\(h\)/);

    const blocklySrc = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(blocklySrc, /hasDeferredExternalXmlRef/);

    const blocksSrc = readLf('src/logic/codockBlocks.ts');
    assert.match(blocksSrc, /NPM_PKG_RE|@\^?\[a-z0-9/);
  });

  it('CDK-R43-10: preserves CDK-R37-03 OAuth state backward-compat warning and public .flutter.BDM fixture SHA-256 integrity', () => {
    const syncSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(syncSrc, /console\.warn\([\s\S]*?state/i, 'CDK-R37-03 backward-compatible console.warn must remain intact');

    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );
  });
});
