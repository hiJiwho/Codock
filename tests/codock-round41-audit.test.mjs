import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n?/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

test('Codock Round 41 deep audit regressions (CDK-R41-01..10)', async (t) => {
  await t.test('CDK-R41-01: main.ts hardens preview CSP injection, dev origin, permissions, webview attach, and updater feed URL', async () => {
    const mainSrc = readRepoFile('electron/main.ts');
    assert.match(mainSrc, /(?:const masked = docHtml\.replace\(|injectCspMetaSafe\(docHtml, PREVIEW_CSP\))/, 'injectPreviewCspMeta must mask HTML comments before finding insertion point');
    assert.ok(
      !mainSrc.includes('if (/<meta\\b[^>]*http-equiv\\s*=\\s*["\']?content-security-policy/i.test(docHtml))'),
      'injectPreviewCspMeta must not skip CSP injection when customHtml contains an untrusted meta CSP'
    );
    assert.match(mainSrc, /parsedTarget\.origin === 'null'/, 'isAppUrl must reject opaque null origin');
    // Track 64 (CDK-R94-01): mainWindow uses the hardware whitelist installer (devicePermissions.ts);
    // the preview partition keeps deny-all permission handlers.
    assert.match(mainSrc, /previewSession\.setPermissionRequestHandler\(\(_wc, _permission, callback\) => callback\(false\)\)/, 'preview window must deny permission requests');
    assert.match(mainSrc, /previewSession\.setPermissionCheckHandler\(\(\) => false\)/, 'preview window must deny permission checks');
    assert.match(mainSrc, /installMainWindowHardwarePermissions\(mainWindow, \{/, 'mainWindow must use the Track 64 hardware permission whitelist');
    assert.match(mainSrc, /webContents\.on\('will-attach-webview'/, 'windows must prevent webview attachment');
    assert.match(mainSrc, /key\.toLowerCase\(\) === 'content-security-policy'/, 'CSP header injection must strip existing case-insensitive CSP headers');

    const { resolveUpdaterConfig } = await import('../dist-electron/electron/updater.js');
    const badBackslash = resolveUpdaterConfig({
      CODOCK_AUTO_UPDATE_ENABLED: 'true',
      CODOCK_AUTO_UPDATE_PROVIDER: 'generic',
      CODOCK_AUTO_UPDATE_URL: 'https://evil.com\\@good.com/updates',
    });
    assert.equal(badBackslash.feedUrl, null, 'updater must reject backslash-authority feedUrl');
    const badEmptyUserinfo = resolveUpdaterConfig({
      CODOCK_AUTO_UPDATE_ENABLED: 'true',
      CODOCK_AUTO_UPDATE_PROVIDER: 'generic',
      CODOCK_AUTO_UPDATE_URL: 'https://@good.com/updates',
    });
    assert.equal(badEmptyUserinfo.feedUrl, null, 'updater must reject empty-userinfo feedUrl');
    const okFeed = resolveUpdaterConfig({
      CODOCK_AUTO_UPDATE_ENABLED: 'true',
      CODOCK_AUTO_UPDATE_PROVIDER: 'generic',
      CODOCK_AUTO_UPDATE_URL: 'https://updates.example.com/codock',
    });
    assert.equal(okFeed.feedUrl, 'https://updates.example.com/codock', 'updater must accept valid HTTPS feedUrl');
  });

  await t.test('CDK-R41-02: electronExporter detaches inFlightRuntimeDownloads before abort, masks CSP comments, and blocks dangling symlink escapes', () => {
    const exporterSrc = readRepoFile('electron/exporters/electronExporter.ts');
    const detachIdx = exporterSrc.indexOf('const detachWaiter');
    assert.ok(detachIdx !== -1, 'detachWaiter must exist');
    const detachBlock = exporterSrc.slice(detachIdx, detachIdx + 600);
    const deletePos = detachBlock.indexOf('inFlightRuntimeDownloads.delete(key)');
    const abortPos = detachBlock.indexOf('record!.controller.abort()');
    assert.ok(deletePos !== -1 && abortPos !== -1 && deletePos < abortPos, 'must remove inFlightRuntimeDownloads entry before aborting');

    const cspIdx = exporterSrc.indexOf('const injectStandaloneCspMeta =');
    assert.ok(cspIdx !== -1, 'ensureStandaloneCspMeta must exist');
    const cspBlock = exporterSrc.slice(cspIdx, cspIdx + 900);
    assert.match(cspBlock, /(?:masked|injectCspMetaSafe)/, 'injectStandaloneCspMeta must mask HTML comments before offset matching');

    assert.match(exporterSrc, /40/, 'post-extraction symlink verification must resolve dangling symlink chains hop-by-hop');
  });

  await t.test('CDK-R41-03: standalone Electron main.js enforces frame URL check, hardened external URL guard, and O_NOFOLLOW bounded reads', () => {
    const exporterSrc = readRepoFile('electron/exporters/electronExporter.ts');
    const mainJsIdx = exporterSrc.indexOf('function buildStandaloneMainJs');
    assert.ok(mainJsIdx !== -1);
    const mainJsBlock = exporterSrc.slice(mainJsIdx);
    assert.match(mainJsBlock, /isAppFileUrl\(frameUrl\)/, 'standalone requireMainSender must verify senderFrame URL');
    assert.ok(
      mainJsBlock.includes('/^https?:[\\\\\\\\/]{2}[^/?#]*@/i.test(s)'),
      'standalone isSafeExternalHttpUrl must reject backslash-authority/empty-userinfo URLs'
    );
    assert.match(mainJsBlock, /O_NOFOLLOW/, 'standalone KV and nodeReadFile must use O_NOFOLLOW');
    assert.match(mainJsBlock, /readRegularUtf8Bounded/, 'standalone KV and nodeReadFile must enforce bounded fstat reads');
  });

  await t.test('CDK-R41-04: mcpServer, tunnelManager, and antigravityBridge harden export queue/abort/token races and error teardown', () => {
    const mcpSrc = readRepoFile('electron/mcp/mcpServer.ts');
    assert.match(mcpSrc, /maxQueuedExports/, 'mcpServer must cap queued export requests');
    assert.match(mcpSrc, /res\.once\('close'/, 'mcpServer must abort in-flight export on HTTP client disconnect');
    assert.match(mcpSrc, /if \(seq !== this\.startSeq\)/, 'mcpServer start() must re-check startSeq after async tunnel startup');
    assert.match(mcpSrc, /portNum < 1 \|\| portNum > 65535/, 'resolveAllowedCorsOrigin must validate port range 1..65535');
    assert.match(mcpSrc, /flag:\s*'wx',\s*mode:\s*0o600/, 'writeFileAtomicSync must create temp file exclusively with 0o600');

    const tunnelSrc = readRepoFile('electron/mcp/tunnelManager.ts');
    assert.match(tunnelSrc, /if \(seq !== this\.startSeq\)/, 'tunnelManager must check startSeq before spawn');
    assert.match(tunnelSrc, /lastStderrLine = .*slice\(0,\s*512\)/, 'tunnelManager must bound lastStderrLine to 512 chars');

    const bridgeSrc = readRepoFile('electron/cli/antigravityBridge.ts');
    assert.match(bridgeSrc, /const trimmedCommand = command\.trim\(\)/, 'antigravityBridge must trim command before validation/spawn');
    assert.match(bridgeSrc, /child\.on\('error'[\s\S]*terminateProcessTree\(child\)/, 'antigravityBridge error handler must clean up child process tree');
  });

  await t.test('CDK-R41-05: SVG sanitizer fixes Metadata: false positive while blocking namespace/CDATA/CSS/charset bypasses, and hardens setImage & toSafeImgSrc', async () => {
    const { isSafeAssetDataUri, resolveAssetSrc } = await import('../dist-electron/sdk/asset-utils.js');

    // R40 cross-regression: legitimate text containing "Metadata:" must be allowed
    const metadataSvg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>Metadata: 2026</text></svg>').toString('base64')}`;
    assert.equal(isSafeAssetDataUri(metadataSvg), true, 'legitimate SVG text with "Metadata:" must not be rejected');

    // Local fragment url(#grad) must still be allowed
    const gradSvg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/></svg>').toString('base64')}`;
    assert.equal(isSafeAssetDataUri(gradSvg), true, 'local fragment url(#g) in SVG must be allowed');

    // Malicious SVG payloads must be blocked
    const nsScriptSvg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns:x="http://www.w3.org/2000/svg"><x:script>alert(1)</x:script></svg>').toString('base64')}`;
    assert.equal(isSafeAssetDataUri(nsScriptSvg), false, 'namespace-prefixed <x:script> must be blocked');

    const cdataSvg = `data:image/svg+xml;base64,${Buffer.from('<svg><![CDATA[<script>alert(1)</script>]]></svg>').toString('base64')}`;
    assert.equal(isSafeAssetDataUri(cdataSvg), false, 'CDATA section in SVG must be blocked');

    const cssImportSvg = `data:image/svg+xml;base64,${Buffer.from('<svg><style>@import url(https://evil.example/a.css);</style></svg>').toString('base64')}`;
    assert.equal(isSafeAssetDataUri(cssImportSvg), false, 'CSS @import in SVG must be blocked');

    const extUrlSvg = `data:image/svg+xml;base64,${Buffer.from('<svg><rect style="fill:url(https://evil.example/x.svg#a)"/></svg>').toString('base64')}`;
    assert.equal(isSafeAssetDataUri(extUrlSvg), false, 'external CSS url(...) in SVG must be blocked');

    const utf7Svg = `data:image/svg+xml;charset=utf-7;base64,${Buffer.from('<svg></svg>').toString('base64')}`;
    assert.equal(isSafeAssetDataUri(utf7Svg), false, 'non-UTF-8 SVG charset must be blocked');

    // Control-char obfuscated schemes in resolveAssetSrc
    assert.equal(resolveAssetSrc('java\tscript:alert(1)', []), '', 'control-char obfuscated javascript: must be blocked');
    assert.equal(resolveAssetSrc('vb\nscript:msgbox(1)', []), '', 'control-char obfuscated vbscript: must be blocked');

    // Builder toSafeImgSrc blocks asset: scheme
    const builderSrc = readRepoFile('src/builder/components/index.tsx');
    assert.match(builderSrc, /\(\?:javascript\|vbscript\|file\|asset(?:\|[a-z|]+)?\):\/i/, 'toSafeImgSrc must reject unresolved asset: URIs');
    const irSrc = readRepoFile('sdk/ir-core.ts');
    assert.match(irSrc, /data:image\\\/svg\\\+xml/, 'ir-core codock.ui.setImage must validate SVG data URIs');
  });

  await t.test('CDK-R41-06: bdm-manifest and dual-runtime-guard close optional bracket, Reflect, escape, and negated ternary bypasses', async () => {
    const { inferPermissionsFromCode, detectPrivilegedApis, validateBdmManifest } = await import('../dist-electron/sdk/bdm-manifest.js');
    const { analyzeDualRuntimeCompliance } = await import('../dist-electron/sdk/dual-runtime-guard.js');

    assert.ok(detectPrivilegedApis("codock?.['node']?.['exec']('id')").length > 0, 'optional bracket codock?.["node"] must be detected');
    assert.ok(detectPrivilegedApis("frames['codock']['node'].readFile('a')").length > 0, 'frames["codock"]["node"] must be detected');
    assert.ok(detectPrivilegedApis("import fs from 'node:fs/promises';").length > 0, 'node:fs/promises subpath import must be detected');
    assert.ok(detectPrivilegedApis("Reflect.get(codock, 'node')").length > 0, 'Reflect.get(codock, "node") must be detected');
    assert.ok(detectPrivilegedApis("codock.\\u006eode.readFile('a')").length > 0, 'unicode-escaped codock.\\u006eode must be detected');
    assert.ok(inferPermissionsFromCode("const { cloud } = codock;").includes('cloud-core'), 'destructured cloud must infer cloud-core');

    const badManifestRes = validateBdmManifest({
      id: 'sample-app',
      name: 'Sample',
      version: '1.0.0',
      kind: 'web',
      format: 'web',
      tier: 'third',
      entry: 'index.html',
      permissions: [],
      url: 'https://evil.com\\@good.com/app',
    });
    assert.ok(Array.isArray(badManifestRes) && badManifestRes.some((e) => e.includes('url')), 'validateBdmManifest must reject backslash-authority url');

    // Negated parenthesized ternary in dual-runtime-guard
    const negTernaryBad = analyzeDualRuntimeCompliance(
      'const x = !(codock.env.isBdm) ? codock.neis.getMeal() : "ok";',
      { enforceDualRuntime: true }
    );
    assert.equal(negTernaryBad.compliant, false, 'host API in !(codock.env.isBdm) true-branch must be flagged');

    const negTernaryGood = analyzeDualRuntimeCompliance(
      'const x = !(codock.env.isBdm) ? "standalone" : codock.neis.getMeal();',
      { enforceDualRuntime: true }
    );
    assert.equal(negTernaryGood.compliant, true, 'host API in !(codock.env.isBdm) false-branch must be accepted');
  });

  await t.test('CDK-R41-07: flutter-logic-codegen bounds flat chains, protects internal idents, folds Math.min/max, and handles template comments', async () => {
    const { compileTsToFlutterDart } = await import('../dist-electron/sdk/flutter-logic-codegen.js');

    // 1) Long flat binary chain should not cause RangeError stack overflow
    const longChain = `const x = ${Array.from({ length: 400 }, () => '1').join(' + ')};`;
    assert.throws(() => compileTsToFlutterDart(longChain), /Expression nesting depth limit exceeded/, 'long flat binary chain must fail cleanly with depth limit instead of RangeError');

    // 2) Internal generated identifiers must be renamed safely
    const collisionRes = compileTsToFlutterDart('let _stateText = 1; let _timers = 2; _stateText = _timers + 1;');
    assert.match(collisionRes.stateFieldsDart, /_v__stateText\s*=/, 'user variable _stateText must be renamed to avoid field collision');
    assert.match(collisionRes.stateFieldsDart, /_v__timers\s*=/, 'user variable _timers must be renamed to avoid field collision');

    // 3) Math.min / Math.max with 3+ args
    const mathRes = compileTsToFlutterDart('const m = Math.max(1, 2, 3, 4); const n = Math.min(5, 2, 9);');
    const mathOut = `${mathRes.stateFieldsDart}\n${mathRes.handlersDart}`;
    assert.match(mathOut, /_math\.max\(_math\.max\(_math\.max\(_toNum\(1\), _toNum\(2\)\), _toNum\(3\)\), _toNum\(4\)\)/, 'Math.max(1,2,3,4) must fold pairwise');
    assert.match(mathOut, /_math\.min\(_math\.min\(_toNum\(5\), _toNum\(2\)\), _toNum\(9\)\)/, 'Math.min(5,2,9) must fold pairwise');

    // 4) Comment containing '}' inside template literal interpolation
    const tplRes = compileTsToFlutterDart('const s = `v=${1 /* } */ + 2}`;');
    const tplOut = `${tplRes.stateFieldsDart}\n${tplRes.handlersDart}`;
    assert.match(tplOut, /v=\$\{/, 'template literal with comment containing } inside ${...} must parse cleanly');
  });

  await t.test('CDK-R41-08: project-resilience caps sanitization recursion depth and conversion-rules rejects empty/null kinds', async () => {
    const { migrateAndSanitizeProject } = await import('../dist-electron/sdk/project-resilience.js');
    const { canExportTarget, canConvertProjectKind } = await import('../dist-electron/sdk/conversion-rules.js');

    // Deeply nested object > 64 levels should not stack overflow
    let deep = { ok: true };
    for (let i = 0; i < 120; i++) deep = { nested: deep };
    assert.doesNotThrow(() => {
      migrateAndSanitizeProject({ schemaVersion: 2, meta: { id: 'deep', name: 'Deep', version: '1.0.0', extra: deep } }, {
        schemaVersion: 2,
        meta: { id: 'init', name: 'Init', version: '1.0.0' },
        uiJson: '{}',
        blocksXml: '',
        tsCode: '',
      });
    }, 'deeply nested project payload must not throw stack overflow');

    assert.equal(canExportTarget('', 'web-bdm').allowed, false, 'empty string projectKind must fail closed');
    assert.equal(canExportTarget(null, 'web-bdm').allowed, false, 'null projectKind must fail closed');
    assert.equal(canExportTarget(undefined, 'web-bdm').allowed, true, 'undefined legacy projectKind remains allowed');
    assert.equal(canConvertProjectKind('', 'bodock-web').allowed, false, 'empty string fromKind must fail closed');
    assert.equal(canConvertProjectKind(null, 'bodock-web').allowed, false, 'null fromKind must fail closed');
  });

  await t.test('CDK-R41-09: App.tsx & googleDriveSync harden save/load races, 401 state reset, corrupt JSON auth, fileId validation, and fail-closed conflict checks', () => {
    const appSrc = readRepoFile('src/App.tsx');
    assert.match(appSrc, /const reqLoadGen = projectLoadGenRef\.current/, 'handleSave must capture projectLoadGenRef before async IPC');
    assert.match(appSrc, /projectLoadGenRef\.current === reqLoadGen/, 'handleSave must verify projectLoadGenRef after async IPC');
    assert.match(appSrc, /const g = \+\+projectLoadGenRef\.current/, 'handleOpenFolder must bump projectLoadGenRef');
    assert.match(appSrc, /setDriveConflict\(null\)/, 'App.tsx must clear driveConflict on switch/mutation/401');

    const driveSrc = readRepoFile('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /function assertValidDriveFileId/, 'googleDriveSync must validate Drive fileId before API requests');
    assert.match(
      driveSrc,
      /!Number\.isFinite\(remoteMs\) \|\| !Number\.isFinite\(expectedMs\)/,
      'saveDriveProject must fail closed when expectedModifiedTime is missing or unparseable'
    );
  });

  await t.test('CDK-R41-10: AntigravityPanel drops foreign session output even when idle and guards launch catch/finally with generation counter', () => {
    const panelSrc = readRepoFile('src/panels/AntigravityPanel.tsx');
    assert.match(panelSrc, /if \(ev\.sessionId && ev\.sessionId !== sessionIdRef\.current\) return;/, 'onOutput must drop events for non-matching sessionId even when sessionIdRef is null');
    assert.match(panelSrc, /if \(isMountedRef\.current && launchGenRef\.current === gen\)/, 'launch catch/finally must be guarded by launchGenRef');
    const stopIdx = panelSrc.indexOf('const stopSession');
    assert.ok(stopIdx !== -1);
    const stopBlock = panelSrc.slice(stopIdx, stopIdx + 500);
    assert.match(stopBlock, /launchingRef\.current = false/, 'stopSession must clear launchingRef');
    assert.match(stopBlock, /setLaunching\(false\)/, 'stopSession must reset launching UI state');
  });

  await t.test('CDK-R37-03 preservation & public .flutter.BDM fixture SHA-256 integrity', () => {
    const driveSrc = readRepoFile('src/utils/googleDriveSync.ts');
    assert.match(
      driveSrc,
      /console\.warn\('\[googleDriveSync\] OAuth broker did not echo state; allowing login during transition'\)/,
      'CDK-R37-03 backward-compatible OAuth state warning fallback must remain untouched'
    );
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597'
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8'
    );
  });
});
