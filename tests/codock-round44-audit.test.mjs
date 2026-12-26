import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n?/g, '\n');
}

describe('Codock Round 44 deep audit regressions (CDK-R44-01..11)', () => {
  it('CDK-R44-01 (P1): standalone main.js safePath allows config.json/console.log on win32, blocks nested sub\\CON & CONIN$, bounds readRegularUtf8Bounded, and writeBufferAtomic preserves pre-existing tmp on EEXIST', async () => {
    const { buildStandaloneMainJs } = require(path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js'));
    const { writeBufferAtomic } = require(path.join(ROOT, 'dist-electron/electron/exporters/exportSafety.js'));

    const mainJs = buildStandaloneMainJs({
      appId: 'r44-win-test',
      title: 'R44 Win Test',
      allowNode: true,
    });
    assert.ok(typeof mainJs === 'string' && mainJs.length > 500);

    // Execute generated standalone main.js with Electron stub & simulated win32 platform
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r44-standalone-'));
    try {
      const appDataDir = path.join(tmpDir, 'app-data');
      fs.mkdirSync(path.join(appDataDir, 'sub'), { recursive: true });
      fs.mkdirSync(path.join(appDataDir, 'dir'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'index.html'), '<html><body>ok</body></html>', 'utf8');
      fs.writeFileSync(path.join(appDataDir, 'config.json'), '{"ok":true}', 'utf8');
      fs.writeFileSync(path.join(appDataDir, 'console.log'), 'hello-log', 'utf8');
      fs.writeFileSync(path.join(appDataDir, 'console.txt'), 'hello-console', 'utf8');
      fs.writeFileSync(path.join(appDataDir, 'nul-x.txt'), 'hello-nul-x', 'utf8');
      fs.writeFileSync(path.join(appDataDir, 'aux1.txt'), 'hello-aux1', 'utf8');
      fs.writeFileSync(path.join(appDataDir, 'sub', 'console.txt'), 'nested-console', 'utf8');
      fs.writeFileSync(path.join(appDataDir, 'big.txt'), 'A'.repeat(5 * 1024 * 1024 + 32), 'utf8');

      const handlers = new Map();
      const indexUrl = pathToFileURL(fs.realpathSync(path.join(tmpDir, 'index.html'))).href;
      const fakeWebContents = {
        id: 1,
        mainFrame: { url: indexUrl },
        session: {
          webRequest: { onHeadersReceived() {} },
          setPermissionRequestHandler() {},
          setPermissionCheckHandler() {},
        },
        on() {},
        setWindowOpenHandler() {},
        loadFile() { return Promise.resolve(); },
      };
      const fakeWin = {
        webContents: fakeWebContents,
        isDestroyed: () => false,
        isMaximized: () => false,
        maximize() {},
        unmaximize() {},
        close() {},
        on() {},
        once() {},
        loadFile() { return Promise.resolve(); },
      };
      const fakeElectron = {
        app: {
          getPath: () => tmpDir,
          whenReady: () => Promise.resolve(),
          on() {},
          quit() {},
        },
        Menu: {
          setApplicationMenu() {},
        },
        BrowserWindow: class BrowserWindow { constructor() { Object.assign(this, fakeWin); } },
        ipcMain: {
          handle: (ch, fn) => handlers.set(ch, fn),
        },
        shell: { openExternal: () => Promise.resolve() },
      };

      const fakeProcess = Object.create(process);
      Object.defineProperty(fakeProcess, 'platform', { value: 'win32', configurable: true });

      const sandbox = {
        require: (mod) => (mod === 'electron' ? fakeElectron : require(mod)),
        process: fakeProcess,
        __dirname: tmpDir,
        __filename: path.join(tmpDir, 'main.js'),
        console,
        Buffer,
        URL,
        setTimeout,
        clearTimeout,
      };
      vm.runInNewContext(mainJs, sandbox, { filename: 'standalone-main-r44.js' });
      // Wait one microtask so app.whenReady().then(createWindow) binds mainWindow
      await new Promise((r) => setImmediate(r));

      const ev = { sender: fakeWebContents, senderFrame: fakeWebContents.mainFrame };
      const readHandler = handlers.get('codock:nodeReadFile');
      const writeHandler = handlers.get('codock:nodeWriteFile');
      assert.equal(typeof readHandler, 'function');
      assert.equal(typeof writeHandler, 'function');

      // Legitimate files starting with con/com/aux/nul prefixes must NOT be falsely blocked on win32 (Sp11 16th regression)
      assert.equal(await readHandler(ev, 'config.json'), '{"ok":true}');
      assert.equal(await readHandler(ev, 'console.log'), 'hello-log');
      assert.equal(await readHandler(ev, 'console.txt'), 'hello-console');
      assert.equal(await readHandler(ev, 'nul-x.txt'), 'hello-nul-x');
      assert.equal(await readHandler(ev, 'aux1.txt'), 'hello-aux1');
      assert.equal(await readHandler(ev, 'sub/console.txt'), 'nested-console');
      await writeHandler(ev, 'console.txt', 'updated-console');
      assert.equal(await readHandler(ev, 'console.txt'), 'updated-console');
      await writeHandler(ev, 'sub/console.txt', 'updated-nested-console');
      assert.equal(await readHandler(ev, 'sub/console.txt'), 'updated-nested-console');

      // Nested Windows reserved names (both / and \ separators), CONIN$/CONOUT$/COM0/LPT0, ADS, and NUL bytes must be blocked
      await assert.rejects(async () => writeHandler(ev, 'dir/CON.txt', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'dir/con.txt', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'dir\\CON.txt', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'sub/nul', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'sub\\nul', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'sub/nul.any', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'sub\\nul.any', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'sub\\CON', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'sub/CON.txt', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'CONIN$', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'CONOUT$', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'COM0', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'LPT0', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'foo:stream', 'x'), /path not allowed/i);
      await assert.rejects(async () => writeHandler(ev, 'bad\x00name.txt', 'x'), /path not allowed/i);

      // Generated main.js must preserve escaped regexes and NUL check verbatim
      assert.ok(mainJs.includes(String.raw`relFromRoot.split(/[\\/]/)`), 'Generated main.js must split on both / and \\');
      assert.ok(mainJs.includes(String.raw`(\.|$)/i.test(seg)`), 'Generated main.js must escape dot before extension/end');
      assert.ok(mainJs.includes(String.raw`raw.includes('\0')`), 'Generated main.js must check for NUL byte');

      // Oversized file read must fail via bounded chunked read
      await assert.rejects(async () => readHandler(ev, 'big.txt'), /too large|exceed|limit|크기 제한|5MB/i);

      // Source checks: chunked readSync + allowedRoot in writeFileAtomic + EEXIST createdTmp guard
      assert.match(mainJs, /fs\.readSync\(fd,/);
      assert.match(mainJs, /function writeFileAtomic\(targetPath, data, allowedRoot\)/);
      assert.match(mainJs, /let createdTmp = false;/);

      // writeBufferAtomic in exportSafety.ts must track createdTmp
      const safetySrc = readLf('electron/exporters/exportSafety.ts');
      assert.match(safetySrc, /let createdTmp = false;/);
      assert.match(safetySrc, /if \(createdTmp \|\| \(errCode && errCode !== 'EEXIST'/);

      // Normal writeBufferAtomic round-trip
      const outPath = path.join(tmpDir, 'atomic.bin');
      writeBufferAtomic(outPath, Buffer.from('r44-atomic'));
      assert.equal(fs.readFileSync(outPath, 'utf8'), 'r44-atomic');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R44-02 (P1): securityGuards hardens HTML5 CSP masking (--!>, bogus comments, unquoted attrs, <template>, script double-escape), System32 exe/SystemRoot, win32 path segments, and main.ts loopback dev URL', () => {
    const {
      injectCspMetaSafe,
      resolveWindowsSystem32Exe,
      isPathWithinAllowedRoots,
    } = require(path.join(ROOT, 'dist-electron/electron/securityGuards.js'));

    const csp = "default-src 'none'";
    const headCspRe = /<head>\s*<meta http-equiv="Content-Security-Policy"/;

    // 1. HTML5 --!> comment terminator
    const html1 = '<!-- comment --!><head><title>x</title></head><body>ok</body>';
    const out1 = injectCspMetaSafe(html1, csp);
    assert.match(out1, headCspRe, 'Must inject into <head> after --!> comment close');

    // 2. Bogus comment <!foo> must terminate at first > and not eat real <head>
    const html2 = '<!bogus><head></head><body>ok</body>';
    const out2 = injectCspMetaSafe(html2, csp);
    assert.match(out2, headCspRe, 'Must inject into <head> after bogus comment');

    // 3. Unquoted attribute containing quote (<div a=b"><head>) must not swallow >
    const html3 = '<div data-x=1"><head></head><body>ok</body>';
    const out3 = injectCspMetaSafe(html3, csp);
    assert.match(out3, headCspRe, 'Unquoted attr quote must not desync parser');

    // 4. <template> containing fake <head> must be masked so real <head> is used
    const html4 = '<template><head></head></template><head><title>real</title></head>';
    const out4 = injectCspMetaSafe(html4, csp);
    assert.match(out4, /<\/template><head>\s*<meta http-equiv="Content-Security-Policy"/, 'Must ignore <head> inside <template>');

    // 5. <script> double-escaped comment state (<!-- <script>...</script> -->)
    const html5 = '<script><!-- const x = "<script><head></head></script>"; --></script><head></head>';
    const out5 = injectCspMetaSafe(html5, csp);
    assert.match(out5, /<\/script><head>\s*<meta http-equiv="Content-Security-Policy"[^>]*>\s*<\/head>$/, 'Must not inject inside double-escaped <script>');

    // 6. resolveWindowsSystem32Exe rejects traversal/UNC SystemRoot & invalid exeName
    assert.throws(() => resolveWindowsSystem32Exe('../evil.exe'), /Unsafe Windows executable name/);
    const prevSr = process.env.SystemRoot;
    const prevSR = process.env.SYSTEMROOT;
    try {
      delete process.env.SYSTEMROOT;
      process.env.SystemRoot = '\\\\attacker\\share';
      assert.equal(resolveWindowsSystem32Exe('cmd.exe'), 'C:\\Windows\\System32\\cmd.exe');
      process.env.SystemRoot = 'C:\\Windows\\..\\evil';
      assert.equal(resolveWindowsSystem32Exe('cmd.exe'), 'C:\\Windows\\System32\\cmd.exe');
      process.env.SystemRoot = 'D:\\WinDir';
      assert.equal(resolveWindowsSystem32Exe('taskkill.exe'), 'D:\\WinDir\\System32\\taskkill.exe');
    } finally {
      if (prevSr === undefined) delete process.env.SystemRoot; else process.env.SystemRoot = prevSr;
      if (prevSR === undefined) delete process.env.SYSTEMROOT; else process.env.SYSTEMROOT = prevSR;
    }

    // 7. isPathWithinAllowedRoots rejects Windows ADS, reserved names, trailing dot/space on win32
    assert.equal(isPathWithinAllowedRoots('C:\\root\\file.txt:ads', ['C:\\root'], 'win32'), false);
    assert.equal(isPathWithinAllowedRoots('C:\\root\\CON.txt', ['C:\\root'], 'win32'), false);
    assert.equal(isPathWithinAllowedRoots('C:\\root\\sub\\trailing. ', ['C:\\root'], 'win32'), false);
    assert.equal(isPathWithinAllowedRoots('C:\\root\\config.json', ['C:\\root'], 'win32'), true);

    // 8. main.ts restricts unpackaged dev server URL to loopback without userinfo
    const mainSrc = readLf('electron/main.ts');
    assert.match(mainSrc, /if \(parsed\.username \|\| parsed\.password\) return null;/);
    assert.match(mainSrc, /LOOPBACK_DEV_HOSTS = new Set\(\['localhost', '127\.0\.0\.1', '::1', '\[::1\]'\]\)/);
  });

  it('CDK-R44-03 (P1): exporters & build helpers harden HTTP 206 If-Range weak ETag/Last-Modified, System32 cmd.exe & case-insensitive compiler env, wx staging, shell !/ctrl stripping, and YAML NEL + Win reserved Dart packages', () => {
    const expSrc = readLf('electron/exporters/electronExporter.ts');
    assert.match(expSrc, /resumeValidator\.startsWith\('W\/"'\)/);
    assert.match(expSrc, /const lastModMismatch = !!resumeValidator && !validatorIsEtag/);
    assert.match(expSrc, /con\|prn\|aux\|nul\|conin\\\$\|conout\\\$\|com\[0-9\]\|lpt\[0-9\]/);

    const flutterSrc = readLf('electron/exporters/flutterBdmExporter.ts');
    assert.match(flutterSrc, /resolveWindowsSystem32Exe\('cmd\.exe'\)/);
    assert.doesNotMatch(flutterSrc, /process\.env\.ComSpec/);

    const { buildSafeCompilerEnv } = require(path.join(ROOT, 'dist-electron/electron/exporters/flutterBdmExporter.js'));
    const env = buildSafeCompilerEnv(undefined, true, {
      path: '/usr/bin',
      PATH: '/usr/local/bin',
      SECRET_TOKEN: 'leaked',
      NODE_OPTIONS: '--require evil',
      SystemRoot: 'C:\\Windows',
    });
    assert.equal(env.SECRET_TOKEN, undefined);
    assert.equal(env.NODE_OPTIONS, undefined);
    const pathKeys = Object.keys(env).filter((k) => k.toUpperCase() === 'PATH');
    assert.equal(pathKeys.length, 1, 'Case-insensitive env keys like path/PATH must be deduplicated');

    const webExpSrc = readLf('electron/exporters/webBdmExporter.ts');
    assert.match(webExpSrc, /\{ flag: 'wx' \}/);
    assert.match(webExpSrc, /for \(const pCheck of \[storePrRootCheck, storePrDir\]\)/);

    const { buildStorePrCommand } = require(path.join(ROOT, 'dist-electron/sdk/web-bdm-browser.js'));
    const prCmd = buildStorePrCommand({ id: 'test-mod', name: 'hello!world\x07\x1b', version: '1.0.0', kind: 'web' });
    assert.ok(!prCmd.includes('!') && !prCmd.includes('\x07') && !prCmd.includes('\x1b'), 'Store PR shell command must strip ! and ASCII control chars');

    const { formatYamlScalar, sanitizeDartPackageName } = require(path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js'));
    const yamlNel = formatYamlScalar('line1\u0085line2');
    assert.ok(!yamlNel.includes('\u0085'), 'YAML scalar must escape U+0085 NEL');
    assert.ok(yamlNel.includes('\\u0085'));
    assert.equal(sanitizeDartPackageName('con'), 'codock_con');
    assert.equal(sanitizeDartPackageName('COM1'), 'codock_com1');
    assert.equal(sanitizeDartPackageName('nul'), 'codock_nul');
  });

  it('CDK-R44-04 (P1): antigravityBridge case-insensitive CODOCK_/loader/secret env strip, tunnelManager no cwd binary & stderr clear, mcpServer Host before CORS & no cwd API ref, codock-cli rejects empty --platforms=', () => {
    const cliSrc = readLf('electron/cli/antigravityBridge.ts');
    assert.match(cliSrc, /upper\.startsWith\('CODOCK_'\)/);
    assert.match(cliSrc, /upper\.startsWith\('LD_'\)/);
    assert.match(cliSrc, /upper\.startsWith\('DYLD_'\)/);
    assert.match(cliSrc, /upper\.endsWith\('_PASSWORD'\)/);
    assert.match(cliSrc, /'GOOGLE_APPLICATION_CREDENTIALS'/);

    const tunnelSrc = readLf('electron/mcp/tunnelManager.ts');
    assert.doesNotMatch(tunnelSrc, /path\.join\(process\.cwd\(\), 'vendor', 'bin', binName\)/);
    assert.match(tunnelSrc, /this\.url = validUrl;\n\s*lastStderrLine = '';/);

    const mcpSrc = readLf('electron/mcp/mcpServer.ts');
    const hostIdx = mcpSrc.indexOf('if (!isAllowedHostHeader(req.headers.host');
    const corsIdx = mcpSrc.indexOf("res.setHeader('Access-Control-Allow-Origin', allowedOrigin)");
    assert.ok(hostIdx > -1 && corsIdx > -1 && hostIdx < corsIdx, 'Host header check must execute BEFORE setting CORS Allow-Origin');
    assert.doesNotMatch(mcpSrc, /path\.join\(process\.cwd\(\), 'docs', 'CODOCK_API_REFERENCE\.md'\)/);

    // Real CLI execution: empty --platforms= must exit non-zero
    let failed = false;
    try {
      execFileSync(process.execPath, [path.join(ROOT, 'sdk/codock-cli.mjs'), 'pack-electron', '--platforms='], {
        stdio: 'pipe',
      });
    } catch (err) {
      failed = true;
      assert.equal(err.status, 1);
      assert.match(String(err.stderr || ''), /--platforms/);
    }
    assert.equal(failed, true, 'codock-cli pack-electron --platforms= must exit with code 1');
  });

  it('CDK-R44-05 (P2): asset-utils decodes CSS hex escapes followed by CRLF/form-feed and enforces RFC 2397 delimiter on SVG <image> data:image/ URIs', () => {
    const { isSafeAssetDataUri } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));

    // CSS hex escape with \r\n terminator: \6a\r\navascript: -> javascript:
    const svgCrlfCss = `<svg xmlns="http://www.w3.org/2000/svg"><style>a{background:url(\\6a\r\navascript:alert(1))}</style></svg>`;
    const uriCrlfCss = `data:image/svg+xml;base64,${Buffer.from(svgCrlfCss).toString('base64')}`;
    assert.equal(isSafeAssetDataUri(uriCrlfCss), false, 'Must block CSS hex escape terminated by CRLF');

    // CSS hex escape with \f (form feed) terminator
    const svgFfCss = `<svg xmlns="http://www.w3.org/2000/svg"><style>a{background:url(\\6a\favascript:alert(1))}</style></svg>`;
    const uriFfCss = `data:image/svg+xml;base64,${Buffer.from(svgFfCss).toString('base64')}`;
    assert.equal(isSafeAssetDataUri(uriFfCss), false, 'Must block CSS hex escape terminated by form feed');

    // CSS line continuation with \f
    const svgFfCont = `<svg xmlns="http://www.w3.org/2000/svg"><style>a{background:url(java\\\fscript:alert(1))}</style></svg>`;
    const uriFfCont = `data:image/svg+xml;base64,${Buffer.from(svgFfCont).toString('base64')}`;
    assert.equal(isSafeAssetDataUri(uriFfCont), false, 'Must block CSS backslash+form-feed line continuation');

    // SVG <image> with malformed data:image/png-evil (missing , or ;base64,)
    const svgBadImg = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png-evil;charset=utf-8,abc"/></svg>`;
    const uriBadImg = `data:image/svg+xml;base64,${Buffer.from(svgBadImg).toString('base64')}`;
    assert.equal(isSafeAssetDataUri(uriBadImg), false, 'Must reject malformed data:image/ MIME prefix without strict delimiter');

    // Legitimate SVG <image> with data:image/png;base64,... still passes
    const svgGoodImg = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,iVBORw0KGgo="/></svg>`;
    const uriGoodImg = `data:image/svg+xml;base64,${Buffer.from(svgGoodImg).toString('base64')}`;
    assert.equal(isSafeAssetDataUri(uriGoodImg), true, 'Valid base64 PNG inside SVG <image> must pass');
  });

  it('CDK-R44-06 (P1): bdm-manifest & dual-runtime-guard close window/Reflect/constructor/(import)/Worker/backtick/if-regex bypasses', () => {
    const {
      detectPrivilegedApis,
      getWebExportCompatibility,
      inferPermissionsFromCode,
    } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const { analyzeDualRuntimeCompliance } = require(path.join(ROOT, 'dist-electron/sdk/dual-runtime-guard.js'));

    const privBypasses = [
      'window["process"].env',
      'Reflect.get(globalThis, "process")',
      'Object.getOwnPropertyDescriptor(window, "require")',
      'module.constructor._load("fs")',
      '({}).constructor.constructor("return process")()',
      '(import)("fs")',
      '(require)("child_process")',
      'import.meta.resolve("fs")',
      'new Worker("./evil.js")',
      'Reflect.construct(Function, ["return 1"])',
      'process._linkedBinding("fs")',
      'process.exit(1)',
      'codock[`node`].readFile("a")',
      'const { readFile } = codock[`no` + `de`];',
    ];
    for (const code of privBypasses) {
      const apis = detectPrivilegedApis(code);
      assert.ok(apis.length > 0, `Expected detectPrivilegedApis hit for bypass: ${code}`);
      assert.equal(getWebExportCompatibility(code).compatible, false, `Web export must reject bypass: ${code}`);
    }

    // Backtick template & destructuring/bracket permission inference parity
    assert.ok(inferPermissionsFromCode('codock[`node`].readFile("a");').includes('fs'));
    assert.ok(inferPermissionsFromCode('const { get } = codock["cloud"];').includes('cloud-core'));
    assert.ok(inferPermissionsFromCode('const { call } = codock["tbp"];').includes('ipc'));
    assert.ok(inferPermissionsFromCode('const { fetchJson } = codock["net"];').includes('net'));
    assert.ok(inferPermissionsFromCode('const { clipboardSet } = codock["os"];').includes('os'));

    // dual-runtime-guard: regex literal immediately after if (cond) must NOT desync string/comment masking
    const ifRegexCode = `
      if (x) /foo "bar" \\/ baz/.test(s);
      codock.neis.getMeal();
    `;
    const report1 = analyzeDualRuntimeCompliance(ifRegexCode);
    assert.equal(report1.compliant, false, 'Host API after if (x) /regex/ must still be detected');

    // dual-runtime-guard: globalThis['codock'] and backtick folding
    const report2 = analyzeDualRuntimeCompliance("globalThis['codock']['neis'].getMeal();");
    assert.equal(report2.compliant, false, "globalThis['codock']['neis'] must be caught by dual-runtime guard");
    const report3 = analyzeDualRuntimeCompliance('codock[`neis`].getMeal();');
    assert.equal(report3.compliant, false, 'codock[`neis`] must be caught by dual-runtime guard');
  });

  it('CDK-R44-07 (P2): ir-core validates sysApi/tbp args, blocks blob/image-set, inlines assets before script injection; codock-sdk guards setStyle/setBg/sysApi/circular kv; project-resilience scopes sanitize budget per field', async () => {
    const { inlineHtmlAssets, assembleWebBundleFiles } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const { createCodockSDK } = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk.js'));
    const { migrateAndSanitizeProject } = require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));

    // 1. inlineHtmlAssets must NOT mutate string literals inside injected <script>
    const htmlWithAsset = '<html><body><img src="asset:a1"></body></html>';
    const scriptWithLiteral = 'const x = "asset:a1";';
    const assets = [{ id: 'a1', name: 'a1.png', mimeType: 'image/png', dataUri: 'data:image/png;base64,iVBORw0KGgo=', sizeBytes: 8 }];
    const inlined = inlineHtmlAssets(htmlWithAsset, {
      css: '',
      js: scriptWithLiteral,
      assets,
      injectJsIfMissing: true,
    });
    assert.ok(inlined.includes('<img src="data:image/png;base64,iVBORw0KGgo=">'), 'HTML img src must be inlined');
    assert.ok(inlined.includes('const x = "asset:a1";'), 'Injected <script> literal must NOT be rewritten by inlineAssetDataUris');

    // 2. Generated web bundle runtime shim validates sysApi.call/tbp.call & blocks blob/image-set
    const bundle = assembleWebBundleFiles(
      {
        id: 'r44-ir',
        name: 'R44 IR',
        uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'CanvasRoot' }, nodes: [] } }),
        tsCode: 'codock.onStart(() => {});',
      },
      'codock.onStart(() => {});',
    );
    assert.match(bundle.js, /const cleanModId =/);
    assert.match(bundle.js, /image-set\|-webkit-image-set\|src/);
    assert.match(bundle.js, /blob\|filesystem\|electron/);

    // 3. codock-sdk guards setStyle/setBg CSS injection, sysApi.call bad action, and circular kv.set
    const sdk = createCodockSDK();
    await assert.rejects(() => sdk.sysApi.call('neis', '__proto__', {}), /유효하지 않은/);
    await assert.rejects(() => sdk.sysApi.call('bad..mod', 'getMeal', {}), /유효하지 않은/);
    const circ = {};
    circ.self = circ;
    await assert.doesNotReject(() => sdk.kv.set('circ', circ));
    await assert.doesNotReject(() => sdk.storage.set('circ', circ));

    // 4. project-resilience: huge uiJson must NOT exhaust budget and wipe assets
    const hugeNodes = { ROOT: { type: { resolvedName: 'CanvasRoot' }, nodes: [] } };
    for (let i = 0; i < 6000; i++) {
      hugeNodes[`n${i}`] = { type: { resolvedName: 'CodockText' }, props: { text: `t${i}` }, nodes: [] };
    }
    const fallbackProj = {
      schemaVersion: 2,
      id: 'fallback',
      name: 'Fallback',
      projectKind: 'bodock-web',
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'CanvasRoot' }, nodes: [] } }),
      blocksXml: '',
      tsCode: '',
      meta: { id: 'fallback', name: 'Fallback', version: '1.0.0', tier: 'third', kind: 'web', permissions: [] },
      assets: [],
    };
    const { project } = migrateAndSanitizeProject({
      id: 'big-ui',
      name: 'Big UI',
      uiJson: JSON.stringify(hugeNodes),
      assets,
    }, fallbackProj);
    assert.equal(project.assets.length, 1, 'Large uiJson must not exhaust sanitization node budget for assets');
    assert.equal(project.assets[0].id, 'a1');
  });

  it('CDK-R44-08 (P2): flutter-logic-codegen handles bare optional calls fn?.(), logical assignment (??=/||=/&&=), expression-body arrow return, and DART_RESERVED internals; ts-transpiler-browser guards non-string', async () => {
    const { buildFlutterDartSource } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const { transpileCodockTsAsync } = require(path.join(ROOT, 'dist-electron/sdk/ts-transpiler-browser.js'));

    const dart = buildFlutterDartSource({
      name: 'R44 Codegen',
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'CanvasRoot' }, nodes: [] } }),
      tsCode: `
        const doubleVal = (n: number) => n * 2;
        codock.onStart(() => {
          let x: any = null;
          x ??= 5;
          x ||= 10;
          x &&= doubleVal(x);
          const cb: any = null;
          cb?.(x);
          const _toSafeInt = 42;
          console.log(x, _toSafeInt);
        });
      `,
    });

    assert.match(dart, /return \(n \* 2\);/, 'Expression-body arrow helper must emit return');
    assert.match(dart, /x \?\?= 5;/, 'Must preserve ??= operator');
    assert.match(dart, /\(_isTruthy\(x\) \? x : \(x = 10\)\);/, 'Must lower ||= using _isTruthy');
    assert.match(dart, /\(_isTruthy\(x\) \? \(x = doubleVal\(x\)\) : x\);/, 'Must lower &&= using _isTruthy');
    assert.match(dart, /\(\(dynamic _o\) => _o == null \? null : _o\(x\)\)\(cb\);/, 'Must lower bare optional call cb?.(x)');
    assert.match(dart, /_v__toSafeInt/, 'Internal helper name _toSafeInt must be renamed via DART_RESERVED');

    // ts-transpiler-browser non-string guard
    assert.equal(await transpileCodockTsAsync(null), '');
    assert.equal(await transpileCodockTsAsync(undefined), '');
    assert.equal(await transpileCodockTsAsync(123), '');
  });

  it('CDK-R44-09 (P2): Studio UI hardens Blockly deferred XML replay, App.tsx Drive open/save races & savedAt, and McpPanel JSON-safe token masking', () => {
    const blocklySrc = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(blocklySrc, /if \(hasDeferredExternalXmlRef\.current && !disposed && workspaceRef\.current === ws\)/);

    const appSrc = readLf('src/App.tsx');
    const openDriveIdx = appSrc.indexOf('const handleOpenDriveProject = useCallback');
    assert.ok(openDriveIdx > -1);
    const openDriveSlice = appSrc.slice(openDriveIdx, openDriveIdx + 1800);
    assert.match(openDriveSlice, /popupRunGenRef\.current \+= 1;/);
    assert.match(openDriveSlice, /setTabConflictRaw\(null\);/);

    const saveIdx = appSrc.indexOf('const handleSave = useCallback');
    assert.ok(saveIdx > -1);
    const saveSlice = appSrc.slice(saveIdx, saveIdx + 1500);
    assert.match(saveSlice, /const reqAuthGen = authGenRef\.current;/);
    assert.match(appSrc, /authGenRef\.current === reqAuthGen/);

    assert.match(appSrc, /const parsedSavedMs = Date\.parse\(savedAtIso\);/);

    const mcpPanelSrc = readLf('src/panels/McpPanel.tsx');
    assert.match(mcpPanelSrc, /const displayedConfigSnippet = useMemo\(/);
    assert.match(mcpPanelSrc, /JSON\.stringify\(\s*\{\s*mcpServers:/s);
  });

  it('CDK-R44-10 (P1): CI workflow narrows top-level permissions to contents: read and fixes release_tag command/GITHUB_OUTPUT injection', () => {
    const yml = readLf('.github/workflows/build.yml');
    assert.match(yml, /^permissions:\n  contents: read/m);
    assert.match(yml, /INPUT_RELEASE_TAG: \$\{\{ inputs\.release_tag \}\}/);
    assert.match(yml, /printf 'tag=%s\\n' "\$\{TAG\}" >> "\$GITHUB_OUTPUT"/);
    assert.doesNotMatch(yml, /TAG="\$\{\{ inputs\.release_tag \}\}"/);
  });

  it('CDK-R44-11: preserves CDK-R37-03 OAuth state transition compatibility and public .flutter.BDM fixture SHA-256 integrity', () => {
    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /console\.warn\('\[googleDriveSync\] OAuth broker did not echo state; allowing login during transition'\)/);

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
