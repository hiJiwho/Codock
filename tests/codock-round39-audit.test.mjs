import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

describe('Codock Round 39 deep audit regressions (CDK-R39-01..11)', () => {
  it('CDK-R39-01: Dart codegen bounds assignment/arrow/ternary recursion depth, guards Math.floor/ceil/round, and emits finite/non-finite numeric literals', () => {
    const { compileTsToFlutterDart } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js')
    );

    // 1. Deeply nested assignment chain must throw bounded depth error instead of RangeError stack overflow
    const deepAssign = `${'a = '.repeat(260)}1;`;
    assert.throws(() => compileTsToFlutterDart(deepAssign), /허용 한도\(128\)/);

    // 2. Deeply nested arrow chain must throw bounded depth error instead of RangeError stack overflow
    const deepArrow = `${'x => '.repeat(260)}x;`;
    assert.throws(() => compileTsToFlutterDart(deepArrow), /허용 한도\(128\)/);

    // 3. Deeply nested ternary chain must throw bounded depth error instead of RangeError stack overflow
    const deepTernary = `${'a ? 1 : '.repeat(260)}0;`;
    assert.throws(() => compileTsToFlutterDart(deepTernary), /허용 한도\(128\)/);

    // 4. Math.floor / ceil / round use _safeMathRound helper (never bare .floor()/.ceil()/.round())
    const mathRes = compileTsToFlutterDart(
      'const a = Math.floor(x); const b = Math.ceil(y); const c = Math.round(z);'
    );
    const combinedDart = [mathRes.stateFieldsDart, mathRes.lifecycleDart, mathRes.helperMethodsDart, mathRes.userFunctionsDart, mathRes.handlersDart].join('\n');
    assert.match(combinedDart, /_safeMathRound\(/);
    assert.match(combinedDart, /num _safeMathRound\(dynamic v, String op\)/);
    assert.doesNotMatch(combinedDart, /\(x as num\)\.floor\(\)/);

    // 5. Non-finite numeric literal emission guard in source
    const codegenSrc = fs.readFileSync(path.join(ROOT, 'sdk/flutter-logic-codegen.ts'), 'utf8');
    assert.match(codegenSrc, /double\.nan/);
    assert.match(codegenSrc, /double\.infinity/);
    assert.match(codegenSrc, /double\.negativeInfinity/);
  });

  it('CDK-R39-02: BlocklyWorkspace guards async/unmount syncs against stale projectSessionId', () => {
    const bwSrc = fs.readFileSync(path.join(ROOT, 'src/logic/BlocklyWorkspace.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

    assert.match(bwSrc, /projectSessionId\?:\s*number/);
    assert.match(bwSrc, /activeSessionIdRef\?:\s*React\.MutableRefObject<number>/);
    assert.match(bwSrc, /activeSessionIdRef\.current !== projectSessionId/);
    assert.match(bwSrc, /!isStaleSession\(\)/);
    assert.match(appSrc, /const activeProjectSessionIdRef = useRef<number>\(1\)/);
    assert.match(appSrc, /projectSessionId=\{projectSessionId\}/);
    assert.match(appSrc, /activeSessionIdRef=\{activeProjectSessionIdRef\}/);
  });

  it('CDK-R39-03: CraftCanvas and CodeEditor harden prototype keys and malformed Craft UI JSON nodes', () => {
    const craftSrc = fs.readFileSync(path.join(ROOT, 'src/builder/CraftCanvas.tsx'), 'utf8');
    const editorSrc = fs.readFileSync(path.join(ROOT, 'src/editor/CodeEditor.tsx'), 'utf8');

    assert.match(craftSrc, /__proto__/);
    assert.match(craftSrc, /Object\.prototype\.hasOwnProperty\.call\(obj,\s*key\)/);
    assert.match(craftSrc, /Array\.isArray\(node\.data\.nodes\)/);
    assert.match(editorSrc, /parsed\.ROOT\.nodes === undefined \|\| Array\.isArray\(parsed\.ROOT\.nodes\)/);
  });

  it('CDK-R39-04: Standalone Electron exporter isolates safePath under userData/app-data, injects meta CSP, resolves realpathSync, and blocks will-redirect shell.openExternal', () => {
    const { buildStandaloneMainJs } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js')
    );
    const exporterSrc = fs.readFileSync(path.join(ROOT, 'electron/exporters/electronExporter.ts'), 'utf8');
    const mainJs = buildStandaloneMainJs('R39 Security App');

    // 1. safePath isolated in userData/app-data
    assert.match(mainJs, /path\.resolve\(app\.getPath\('userData'\),\s*'app-data'\)/);
    // 2. APP_DIR & isAppFileUrl realpathSync
    assert.match(mainJs, /APP_DIR_RESOLVED/);
    assert.match(mainJs, /fs\.realpathSync/);
    // 3. Case-insensitive CSP check in onHeadersReceived
    assert.match(mainJs, /k\.toLowerCase\(\) === 'content-security-policy'/);
    // 4. will-redirect must NOT automatically call shell.openExternal
    const willRedirectStart = mainJs.indexOf("win.webContents.on('will-redirect'");
    assert.ok(willRedirectStart > -1);
    const willRedirectBlock = mainJs.slice(willRedirectStart, willRedirectStart + 250);
    assert.doesNotMatch(willRedirectBlock, /shell\.openExternal/);
    // 5. HTML meta CSP injected for file:// loads
    assert.match(exporterSrc, /(?:http-equiv="Content-Security-Policy"|injectCspMetaSafe\(docHtml, STANDALONE_META_CSP\))/);
  });

  it('CDK-R39-05: Exporters cancel reader on abort, enforce symlink-chain check + signal on zip extract, serialize runtime downloads, lstat outEvc, and namespace cancel registry keys', () => {
    const { ExportCancelRegistry } = require(
      path.join(ROOT, 'dist-electron/electron/exporters/exportCancelRegistry.js')
    );
    const exporterSrc = fs.readFileSync(path.join(ROOT, 'electron/exporters/electronExporter.ts'), 'utf8');
    const flutterSrc = fs.readFileSync(path.join(ROOT, 'electron/exporters/flutterBdmExporter.ts'), 'utf8');

    // 1. ExportCancelRegistry namespaces explicit requestId vs anon keys
    const reg = new ExportCancelRegistry();
    const anonHandle = reg.register(undefined);
    const spoofedHandle = reg.register(anonHandle.requestId);
    assert.equal(reg.cancel(anonHandle.requestId), true);
    assert.equal(anonHandle.controller.signal.aborted, false, 'spoofed requestId must not abort anonymous export');
    assert.equal(spoofedHandle.controller.signal.aborted, true);
    anonHandle.cleanup();
    spoofedHandle.cleanup();

    // 2. electronExporter: reader cancel in finally, realpathSync + signal in extractZipFileToDir, inFlightRuntimeDownloads lock
    assert.match(exporterSrc, /inFlightRuntimeDownloads/);
    assert.match(exporterSrc, /reader\.cancel\(\)\.catch/);
    assert.match(exporterSrc, /pipeline\(readStream,\s*limiter,\s*writeStream,\s*pipeOpts\)/);

    // 3. flutterBdmExporter: O_NOFOLLOW + fstatSync + assertWithinBundleSizeLimit before reading outEvc (upgraded in CDK-R40-03)
    const readEvcIdx = flutterSrc.indexOf('evcBytes = fs.readFileSync(fd);');
    assert.ok(readEvcIdx > 0);
    const preReadEvc = flutterSrc.slice(Math.max(0, readEvcIdx - 900), readEvcIdx);
    assert.match(preReadEvc, /O_NOFOLLOW/);
    assert.match(preReadEvc, /fs\.fstatSync\(fd(?:,\s*\{\s*bigint:\s*true\s*\})?\)/);
    assert.match(preReadEvc, /assertWithinBundleSizeLimit/);
  });

  it('CDK-R39-06: quoteWindowsCmdArg doubles trailing backslashes before closing double-quote', () => {
    const { quoteWindowsCmdArg } = require(
      path.join(ROOT, 'dist-electron/electron/securityGuards.js')
    );
    assert.equal(quoteWindowsCmdArg('C:\\My Dir\\'), '"C:\\My Dir\\\\"');
    assert.equal(quoteWindowsCmdArg('C:\\My Dir\\\\'), '"C:\\My Dir\\\\\\\\"');
    assert.equal(quoteWindowsCmdArg('simple'), '"simple"');
    assert.throws(() => quoteWindowsCmdArg('bad"arg'), /따옴표|quote/i);
  });

  it('CDK-R39-07: MCP server rejects symlink/oversized project files, avoids symlink-following copyFileSync, and serializes/cancels exports', () => {
    const mcpSrc = fs.readFileSync(path.join(ROOT, 'electron/mcp/mcpServer.ts'), 'utf8');
    assert.match(mcpSrc, /function readRegularFileUtf8\(/);
    assert.match(mcpSrc, /O_NOFOLLOW/);
    assert.match(mcpSrc, /fs\.fstatSync\(fd(?:,\s*\{\s*bigint:\s*true\s*\})?\)/);
    assert.match(mcpSrc, /!st\.isFile\(\)/);
    assert.match(mcpSrc, /MAX_WORKSPACE_PROJECT_BYTES/);
    assert.doesNotMatch(mcpSrc, /fs\.copyFileSync\(/);
    assert.match(mcpSrc, /private exportQueue: Promise<void>/);
    assert.match(mcpSrc, /exportAbortController/);
  });

  it('CDK-R39-08: AntigravityCliBridge cleans up on close with UTF-8 StringDecoder, session cap, and stdin cap; tunnelManager detaches URL listeners', () => {
    const cliSrc = fs.readFileSync(path.join(ROOT, 'electron/cli/antigravityBridge.ts'), 'utf8');
    const tunnelSrc = fs.readFileSync(path.join(ROOT, 'electron/mcp/tunnelManager.ts'), 'utf8');

    assert.match(cliSrc, /MAX_CLI_SESSIONS\s*=\s*16/);
    assert.match(cliSrc, /MAX_STDIN_BUFFER_BYTES/);
    assert.match(cliSrc, /StringDecoder\('utf8'\)/);
    assert.match(cliSrc, /child\.on\('close'/);
    assert.match(tunnelSrc, /child\.stdout\?\.removeListener\('data',\s*onStdoutData\)/);
    assert.match(tunnelSrc, /child\.stderr\?\.removeListener\('data',\s*onStderrData\)/);
    assert.match(tunnelSrc, /\.resume\(\)/);
  });

  it('CDK-R39-09: SDK closes privileged API bypasses, blocks active SVG markup, sanitizes project prototype keys & assets, and rejects empty --out=', () => {
    const { inferPermissionsFromCode, detectPrivilegedApis, isElectronOnlyCode } = require(
      path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js')
    );
    const { isSafeAssetDataUri } = require(
      path.join(ROOT, 'dist-electron/sdk/asset-utils.js')
    );
    const { migrateAndSanitizeProject } = require(
      path.join(ROOT, 'dist-electron/sdk/project-resilience.js')
    );

    // 1. Optional chaining / bracket / node: / codockDesktop bypasses detected
    assert.ok(inferPermissionsFromCode('codock?.node?.readFile("a")').includes('fs'));
    assert.ok(inferPermissionsFromCode('codock["node"]["readFile"]("a")').includes('fs'));
    assert.ok(inferPermissionsFromCode('codock["net"]["fetch"]("https://x")').includes('net'));
    assert.ok(detectPrivilegedApis('const fs = require("node:fs");').length > 0);
    assert.ok(detectPrivilegedApis('const fs = await import("node:fs");').length > 0);
    assert.equal(isElectronOnlyCode('window.codockDesktop?.nodeExec("ls")'), true);

    // 2. isSafeAssetDataUri blocks active SVG markup (both base64 and percent-encoded) while keeping clean SVG
    assert.equal(isSafeAssetDataUri('data:image/svg+xml,%3Csvg%20viewBox=%220%200%201%201%22/%3E'), true);
    assert.equal(isSafeAssetDataUri('data:image/svg+xml,%3Csvg%20onload=%22alert(1)%22/%3E'), false);
    assert.equal(isSafeAssetDataUri('data:image/svg+xml,%3Csvg%3E%3Cscript%3Ealert(1)%3C/script%3E%3C/svg%3E'), false);
    const badSvgB64 = Buffer.from('<svg><foreignObject><script>alert(1)</script></foreignObject></svg>').toString('base64');
    assert.equal(isSafeAssetDataUri(`data:image/svg+xml;base64,${badSvgB64}`), false);
    assert.equal(isSafeAssetDataUri('data:image/svg+xml,<svg>raw</svg>'), false);

    // 3. migrateAndSanitizeProject filters invalid assets & forbidden keys while preserving valid background assets
    const fallback = {
      schemaVersion: 2,
      meta: {
        id: 'app-1',
        name: 'App',
        version: '1.0.0',
        description: '',
        projectKind: 'app',
        widgetEnabled: false,
        permissions: [],
      },
      uiJson: '{}',
      widgetUiJson: '{}',
      blocksXml: '',
      tsCode: '',
      assets: [],
      previewScenarios: [],
      layoutPreset: 'single',
    };
    const raw = JSON.parse(
      '{"__proto__":{"polluted":true},"meta":{"id":"app-1","name":"App"},"assets":[{"id":"ok1","name":"bg.svg","kind":"background","mimeType":"image/svg+xml","dataUri":"data:image/svg+xml,%3Csvg%20viewBox=%220%200%201%201%22/%3E","sizeBytes":42},{"id":"bad1","name":"xss.svg","kind":"image","mimeType":"image/svg+xml","dataUri":"data:image/svg+xml,%3Csvg%20onload=alert(1)/%3E","sizeBytes":42},{"id":"bad2","name":"neg.png","kind":"image","mimeType":"image/png","dataUri":"data:image/png;base64,AA==","sizeBytes":-5}]}'
    );
    const migrated = migrateAndSanitizeProject(raw, fallback);
    assert.equal(({}).polluted, undefined);
    assert.equal(migrated.project.assets.length, 1);
    assert.equal(migrated.project.assets[0].id, 'ok1');

    // 4. codock-cli rejects empty --out=
    const cliRun = spawnSync(process.execPath, [path.join(ROOT, 'sdk/codock-cli.mjs'), 'export-web', '--out='], {
      encoding: 'utf8',
    });
    assert.notEqual(cliRun.status, 0);
  });

  it('CDK-R39-10: App.tsx guards Drive sync finally/logout/storage races, OAuth mount cancellation, and INITIAL_PROJECT schemaVersion', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    assert.match(appSrc, /schemaVersion:\s*CODOCK_PROJECT_SCHEMA_VERSION/);
    assert.match(appSrc, /const syncGenRef = useRef<number>\(0\)/);
    assert.match(appSrc, /syncGenRef\.current === reqSyncGen/);
    assert.match(appSrc, /if \(e\.key === 'codock_google_auth'\)/);
    assert.match(appSrc, /let cancelled = false;/);
  });

  it('CDK-R39-11: Panels harden async project/session races, ExportModal reserved names, and ProjectSettingsModal error reset', () => {
    const assetSrc = fs.readFileSync(path.join(ROOT, 'src/panels/AssetStudioPanel.tsx'), 'utf8');
    const agSrc = fs.readFileSync(path.join(ROOT, 'src/panels/AntigravityPanel.tsx'), 'utf8');
    const previewSrc = fs.readFileSync(path.join(ROOT, 'src/panels/PreviewPane.tsx'), 'utf8');
    const exportSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    const settingsSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ProjectSettingsModal.tsx'), 'utf8');

    assert.match(assetSrc, /projectGenRef/);
    assert.match(agSrc, /ev\.sessionId !== sessionIdRef\.current/);
    assert.match(previewSrc, /activeBuildVersionRef\.current \+= 1;/);
    assert.match(exportSrc, /con\|prn\|aux\|nul\|com\[1-9\]\|lpt\[1-9\]/);
    assert.match(settingsSrc, /setConversionError\(null\)/);
  });

  it('CDK-R37-03 preservation & public .flutter.BDM fixture SHA-256 integrity', () => {
    const driveSrc = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
    // Must keep backward-compatible console.warn fallback until Bodock PR #333 deploys
    assert.match(driveSrc, /console\.warn\(/);

    assert.equal(
      sha256File(path.join(ROOT, 'tests/fixtures/bridge-e2e-app.flutter.BDM')),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597'
    );
    assert.equal(
      sha256File(path.join(ROOT, 'tests/fixtures/smoke-app.flutter.BDM')),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8'
    );
  });
});
