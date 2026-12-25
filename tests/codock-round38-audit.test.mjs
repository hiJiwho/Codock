import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

describe('Codock Round 38 deep audit regressions (CDK-R38-01..12)', () => {
  it('CDK-R38-01: codock-cli pack-web-deploy verifies symlink parents BEFORE mkdirSync and normalizes Windows casing', () => {
    const cliSrc = fs.readFileSync(path.join(ROOT, 'sdk/codock-cli.mjs'), 'utf8');
    const preCheckIdx = cliSrc.indexOf('const parentRel = path.dirname(rel);');
    const mkdirIdx = cliSrc.indexOf('fs.mkdirSync(path.dirname(dest), { recursive: true });');
    assert.ok(preCheckIdx > 0 && mkdirIdx > preCheckIdx, 'symlink ancestor check must run before mkdirSync');
    assert.match(cliSrc, /process\.platform === 'win32' \? candidate\.toLowerCase\(\) : candidate/);
    assert.match(cliSrc, /st\.isSymbolicLink\(\)/);
  });

  it('CDK-R38-02: exported standalone Electron main.js enforces senderFrame, will-redirect, will-frame-navigate, CSP, and dangling symlink safePath', () => {
    const { buildStandaloneMainJs } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js')
    );
    const mainJs = buildStandaloneMainJs('R38 Test App');
    assert.match(mainJs, /!event\.senderFrame \|\|\s*!event\.sender\.mainFrame \|\|\s*event\.senderFrame !== event\.sender\.mainFrame/);
    assert.match(mainJs, /win\.webContents\.on\('will-redirect'/);
    assert.match(mainJs, /win\.webContents\.on\('will-frame-navigate'/);
    assert.match(mainJs, /onHeadersReceived/);
    assert.match(mainJs, /Content-Security-Policy/);

    // Verify safePath rejects dangling symlink ancestors at runtime
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r38-safepath-'));
    try {
      const rootDir = path.join(tmpBase, 'userData');
      const outsideMissing = path.join(tmpBase, 'outside-nonexistent');
      fs.mkdirSync(rootDir, { recursive: true });
      const appDataDir = path.join(rootDir, 'app-data');
      fs.mkdirSync(appDataDir, { recursive: true });
      const danglingLink = path.join(appDataDir, 'link');
      try {
        fs.symlinkSync(outsideMissing, danglingLink, process.platform === 'win32' ? 'junction' : 'dir');
      } catch {
        // Fallback if symlink creation is restricted on host
        return;
      }

      const safePathStart = mainJs.indexOf('const ROOT_RESOLVED =');
      const safePathEnd = mainJs.indexOf("ipcMain.handle('codock:nodeReadFile'");
      assert.ok(safePathStart > 0 && safePathEnd > safePathStart);
      const isPathWithinStart = mainJs.indexOf('function isPathWithinDir(');
      const isPathWithinEnd = mainJs.indexOf('function isAppFileUrl(');
      const snippet =
        mainJs.slice(isPathWithinStart, isPathWithinEnd) +
        '\n' +
        mainJs.slice(safePathStart, safePathEnd) +
        '\nmodule.exports = { safePath };';

      const mod = { exports: {} };
      vm.runInNewContext(snippet, {
        module: mod,
        exports: mod.exports,
        path,
        fs,
        process,
        app: { getPath: () => rootDir },
      });

      assert.throws(() => mod.exports.safePath('link/secret.txt'), /path not allowed/);
      assert.equal(mod.exports.safePath('normal/ok.txt'), path.join(fs.realpathSync(appDataDir), 'normal', 'ok.txt'));
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('CDK-R38-03: fetchExpectedElectronSha256 enforces Content-Length and streaming byte cap before buffering', async () => {
    const { fetchExpectedElectronSha256 } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js')
    );

    // 1. Oversized Content-Length header rejected immediately and body cancelled
    let headerBodyCancelled = false;
    const headerFetch = async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': String(5 * 1024 * 1024) }),
      body: {
        cancel: async () => {
          headerBodyCancelled = true;
        },
      },
      text: async () => {
        throw new Error('should not call text()');
      },
    });
    await assert.rejects(
      () => fetchExpectedElectronSha256('35.7.5', 'win32-x64', headerFetch),
      /허용 한도를 초과/
    );
    assert.equal(headerBodyCancelled, true, 'oversized Content-Length body must be cancelled');

    // 2. Streaming response without Content-Length stops reading and cancels reader on overflow
    let chunksRead = 0;
    let streamCancelled = false;
    const chunk = new Uint8Array(256 * 1024);
    const stream = new ReadableStream({
      pull(controller) {
        chunksRead += 1;
        if (chunksRead > 20) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
      cancel() {
        streamCancelled = true;
      },
    });
    const streamFetch = async () => new Response(stream, { status: 200 });
    await assert.rejects(
      () => fetchExpectedElectronSha256('35.7.5', 'win32-x64', streamFetch),
      /허용 한도를 초과/
    );
    assert.equal(streamCancelled, true, 'streaming reader must be cancelled on overflow');
    assert.ok(chunksRead <= 6, `expected early abort around 1MiB, got ${chunksRead} chunks`);
  });

  it('CDK-R38-04: flutterBdmExporter uses ignored stdin and timeout fallback rejection timer', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron/exporters/flutterBdmExporter.ts'), 'utf8');
    assert.match(src, /stdio:\s*\['ignore',\s*'pipe',\s*'pipe'\]/);
    assert.match(src, /let timeoutFallbackTimer:\s*ReturnType<typeof setTimeout>\s*\|\s*null\s*=\s*null;/);
    assert.match(src, /if\s*\(timeoutFallbackTimer !== null\)\s*\{\s*clearTimeout\(timeoutFallbackTimer\);/);
    assert.match(src, /timeoutFallbackTimer = setTimeout\(\(\) => \{\s*finish\(\(\) => reject\(new Error\(`ETIMEDOUT:/);
  });

  it('CDK-R38-05: main.ts fails closed on missing senderFrame/mainFrame and quoteWindowsCmdArg rejects double quotes', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    assert.match(
      mainSrc,
      /function requireMainSender[\s\S]*?!event\.senderFrame \|\|\s*!event\.sender\.mainFrame \|\|\s*event\.senderFrame !== event\.sender\.mainFrame/
    );
    assert.match(
      mainSrc,
      /const isMainFrame = Boolean\(\s*event\.senderFrame && event\.sender\.mainFrame && event\.senderFrame === event\.sender\.mainFrame\s*\);/
    );

    const { quoteWindowsCmdArg, buildWindowsCmdCommandLine } = require(
      path.join(ROOT, 'dist-electron/electron/securityGuards.js')
    );
    assert.throws(() => quoteWindowsCmdArg('foo"bar'), /따옴표/);
    assert.throws(() => buildWindowsCmdCommandLine('C:\\bad"bin.cmd', ['--ok']), /따옴표/);
    assert.equal(quoteWindowsCmdArg('C:\\Program Files\\Codock\\tool.cmd'), '"C:\\Program Files\\Codock\\tool.cmd"');
  });

  it('CDK-R38-06: codock-sdk and ir-core strip prototype-pollution capability keys and guard top-level preview-control messages', () => {
    const { createCodockSDK } = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk.js'));
    const maliciousCaps = JSON.parse('{"__proto__": true, "constructor": true, "prototype": true, "storage": true}');
    const prevWindow = globalThis.window;
    globalThis.window = {
      BodockSDK: {
        hostMode: 'full',
        capabilities: maliciousCaps,
      },
    };
    try {
      const sdk = createCodockSDK();
      assert.equal(Object.getPrototypeOf(sdk.env.capabilities), null);
      assert.equal(Object.prototype.hasOwnProperty.call(sdk.env.capabilities, '__proto__'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(sdk.env.capabilities, 'constructor'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(sdk.env.capabilities, 'prototype'), false);
      assert.equal(sdk.env.capabilities.storage, true);
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }

    const irSrc = fs.readFileSync(path.join(ROOT, 'sdk/ir-core.ts'), 'utf8');
    assert.match(irSrc, /const forbidden = new Set\(\['__proto__', 'constructor', 'prototype'\]\);/);
    assert.match(irSrc, /if \(window\.parent === window \|\| \(ev\.source !== undefined && ev\.source !== window\.parent\)/);
  });

  it('CDK-R38-07: flutter-logic-codegen guards NaN/Infinity via _toSafeInt/_setProgress and bounds parser recursion depth', () => {
    const { compileTsToFlutterDart } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js')
    );

    const out = compileTsToFlutterDart(`
      codock.ui.onClick('btn_go', async () => {
        const n = parseInt('ff', 16);
        await codock.delay(500);
        codock.ui.setProgress('prog_1', n);
      });
      setInterval(() => {
        codock.toast('tick', 'info');
      }, 1000);
    `);
    const fullDart = Object.values(out)
      .filter((v) => typeof v === 'string')
      .join('\n');

    assert.match(fullDart, /int _toSafeInt\(/);
    assert.match(fullDart, /radix: _toSafeInt\(16, 10, 2, 36\)/);
    assert.match(fullDart, /Duration\(milliseconds: _toSafeInt\(500, 0, 0\)\)/);
    assert.match(fullDart, /(?:Duration\(milliseconds: _toSafeInt\(1000, 0, 0\)\)|_startInterval\(1000,)/);
    assert.match(fullDart, /n\.isFinite \? \(n\.clamp\(0, 100\) \/ 100\.0\) : 0\.0/);

    // Deeply nested parentheses must throw a controlled depth error, not RangeError
    const deepParens = `${'('.repeat(220)}1${')'.repeat(220)};`;
    assert.throws(
      () => compileTsToFlutterDart(deepParens),
      (err) => err instanceof Error && !(err instanceof RangeError) && /중첩 깊이/.test(err.message)
    );

    // Deeply nested template literals must also be bounded
    const deepTpl = `${'`${'.repeat(160)}1${'}`'.repeat(160)};`;
    assert.throws(
      () => compileTsToFlutterDart(deepTpl),
      (err) => err instanceof Error && !(err instanceof RangeError) && /중첩 깊이/.test(err.message)
    );
  });

  it('CDK-R38-08: App.tsx wraps split panes in PanelErrorBoundary, sanitizes MCP mutations, guards Drive races/unmount, and checks handleSave sync result', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const splitIdx = appSrc.indexOf("{mode === 'split' && (");
    assert.ok(splitIdx > 0);
    const splitEnd = appSrc.indexOf('</Suspense>', splitIdx);
    const splitBlock = appSrc.slice(splitIdx, splitEnd > splitIdx ? splitEnd : splitIdx + 3600);
    const boundaryCount = (splitBlock.match(/<PanelErrorBoundary/g) || []).length;
    assert.ok(boundaryCount >= 3, `expected all 3 split panes wrapped in PanelErrorBoundary, found ${boundaryCount}`);

    assert.match(appSrc, /const authGenRef = useRef<number>\(0\);/);
    assert.match(appSrc, /const projectLoadGenRef = useRef<number>\(0\);/);
    assert.match(appSrc, /api\.onProjectMutated\(\(updated\) => \{\s*const sanitized = migrateAndSanitizeProject\(updated, INITIAL_PROJECT\)\.project;/);
    assert.match(appSrc, /ws\s*\.getDefaultDir\(\)[\s\S]*?\.catch\(\(\) => \{/);
    const syncedChecks = appSrc.match(/const synced = await handleSyncToDrive\(/g) || [];
    assert.ok(syncedChecks.length >= 2, 'both browser and Electron handleSave branches must check handleSyncToDrive result');
  });

  it('CDK-R38-09: CraftCanvas validates initial activeJson before <Frame> and hardens StageAssetDropWrapper payload', () => {
    const craftSrc = fs.readFileSync(path.join(ROOT, 'src/builder/CraftCanvas.tsx'), 'utf8');
    assert.match(
      craftSrc,
      /const activeJson = useMemo\(\(\) => \{[\s\S]*?rawActiveJson\.length > MAX_CRAFT_UI_JSON_BYTES[\s\S]*?isValidCraftUiJson\(rawActiveJson\) \? rawActiveJson : fallback;/
    );
    assert.match(
      craftSrc,
      /const assetId = typeof parsed\?\.id === 'string' \? parsed\.id\.trim\(\) : '';/
    );
  });

  it('CDK-R38-10: AntigravityPanel guards launch/stop races, malformed onOutput payloads, unsubscribe, and stdin IME', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/panels/AntigravityPanel.tsx'), 'utf8');
    assert.match(src, /const launchGenRef = useRef\(0\);/);
    assert.match(src, /if \(!isMountedRef\.current \|\| launchGenRef\.current !== gen\)/);
    assert.match(src, /if \(!ev \|\| typeof ev !== 'object'\) return;/);
    assert.match(src, /if \(typeof unsubscribe === 'function'\) unsubscribe\(\);/);
    assert.match(src, /id="antigravity-terminal-stdin"[\s\S]*?e\.nativeEvent\.isComposing \|\| e\.keyCode === 229/);
  });

  it('CDK-R38-11 & CDK-R38-12: AssetStudioPanel serializes uploads, McpPanel caps log lines, ExportModal catches openPath', () => {
    const assetSrc = fs.readFileSync(path.join(ROOT, 'src/panels/AssetStudioPanel.tsx'), 'utf8');
    assert.match(assetSrc, /const uploadChainRef = useRef<Promise<void>>\(Promise\.resolve\(\)\);/);
    assert.match(assetSrc, /const nextChain = uploadChainRef\.current\.then\(run, run\);/);

    const mcpSrc = fs.readFileSync(path.join(ROOT, 'src/panels/McpPanel.tsx'), 'utf8');
    assert.match(mcpSrc, /MAX_MCP_LOG_LINE_CHARS = 8_192/);
    assert.match(mcpSrc, /typeof msg === 'string' \? msg : String\(msg \?\? ''\)/);

    const exportSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.match(exportSrc, /\.openPath\(r\.outputPath!\)\s*\.catch\(\(err\) => \{/);
  });

  it('preserves exact SHA-256 of published .flutter.BDM fixtures and CDK-R37-03 OAuth state transition compatibility', () => {
    assert.equal(
      sha256File(path.join(ROOT, 'tests/fixtures/bridge-e2e-app.flutter.BDM')),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597'
    );
    assert.equal(
      sha256File(path.join(ROOT, 'tests/fixtures/smoke-app.flutter.BDM')),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8'
    );

    // Ensure CDK-R37-03 backward-compatible warning path in googleDriveSync.ts was NOT reverted to strict fail-closed
    const syncSrc = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
    assert.match(syncSrc, /console\.warn/);
  });
});
