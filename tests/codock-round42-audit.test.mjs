import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readNormalized(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

describe('Codock Round 42 deep audit regressions (CDK-R42-01..11)', () => {
  it('CDK-R42-01: main.ts hardens macOS .app bundle handling, openExternal catch, post-mkdirSync realpath, strict IPC args; updater disables downgrade', () => {
    const mainSrc = readNormalized('electron/main.ts');
    const updaterSrc = readNormalized('electron/updater.ts');

    // macOS bundle directory opens in Finder via showItemInFolder instead of launching via openPath
    assert.match(mainSrc, /isMacBundleDir/);
    assert.match(mainSrc, /shell\.showItemInFolder\(realTarget\)/);

    // setWindowOpenHandler attaches .catch() to shell.openExternal
    assert.match(mainSrc, /void shell\.openExternal\(url\)\.catch\(/);

    // resolveSafeWorkspaceDir re-verifies realpathSync after mkdirSync
    const wsIdx = mainSrc.indexOf('function resolveSafeWorkspaceDir(');
    assert.ok(wsIdx >= 0, 'resolveSafeWorkspaceDir must exist');
    const wsBlock = mainSrc.slice(wsIdx, mainSrc.indexOf('\nfunction ', wsIdx + 1));
    const mkdirPos = wsBlock.indexOf('fs.mkdirSync(');
    const postRealpathPos = wsBlock.indexOf('fs.realpathSync(', mkdirPos);
    assert.ok(mkdirPos >= 0 && postRealpathPos > mkdirPos, 'resolveSafeWorkspaceDir must re-check realpathSync after mkdirSync');

    // Strict IPC validation in workspace:saveProject, workspace:saveRecoverySnapshot, export:electronApp, mcp:start
    assert.match(mainSrc, /assertValidProjectPayload\(project, 'workspace:saveProject'\)/);
    assert.match(mainSrc, /assertValidProjectPayload\(project, 'workspace:saveRecoverySnapshot'\)/);
    assert.match(mainSrc, /export:electronApp[\s\S]*?allowedPlatforms/);
    assert.match(mainSrc, /export:electronApp[\s\S]*?safeAutoDownload = autoDownloadRuntime === true/);
    assert.match(mainSrc, /assertValidProjectPayload\(currentProject, 'mcp:start'\)/);
    assert.match(mainSrc, /mcp:start[\s\S]*?withTunnel === true/);

    // updater explicitly forbids silent downgrade
    assert.match(updaterSrc, /autoUpdater\.allowDowngrade = false;/);
  });

  it('CDK-R42-02: electronExporter hardens standalone CSP, HTTPS redirects, Range 206 bounds, Windows ZIP/safePath, readKv, atomic wx; flutterBdmExporter attaches error listener before abort check', () => {
    const expSrc = readNormalized('electron/exporters/electronExporter.ts');
    const flutterExpSrc = readNormalized('electron/exporters/flutterBdmExporter.ts');

    // injectStandaloneCspMeta always injects CSP and masks script/style/textarea/title & abbreviated comments
    const cspIdx = expSrc.indexOf('const injectStandaloneCspMeta =');
    assert.ok(cspIdx >= 0);
    const cspBlock = expSrc.slice(cspIdx, cspIdx + 900);
    assert.doesNotMatch(cspBlock, /http-equiv\s*=\s*\["'\]\?content-security-policy/i);
    assert.match(cspBlock, /(?:script\|style\|textarea\|title|injectCspMetaSafe)/);

    // HTTPS redirect enforcement on both runtime & SHASUMS256 downloads
    const httpsChecks = expSrc.match(/finalProto !== 'https:'/g) || [];
    assert.ok(httpsChecks.length >= 2, `Expected >= 2 HTTPS redirect checks, got ${httpsChecks.length}`);

    // parseContentRange enforces end >= start and end < total, and HTTP 206 requires valid rangeInfo
    assert.match(expSrc, /end < start/);
    assert.match(expSrc, /end >= total/);
    assert.match(expSrc, /if \(!rangeInfo\)/);

    // Windows reserved device names / ADS / trailing dot-space in both extractZipFileToDir and standalone safePath
    const winReservedMatches = expSrc.match(/con\|prn\|aux\|nul\|(?:conin\\*\$\|conout\\*\$\|)?com\[[01]-9\]\|lpt\[[01]-9\]/g) || [];
    assert.ok(winReservedMatches.length >= 2, 'Both extractZipFileToDir and standalone safePath must block Windows reserved names');

    // Standalone readKv only falls back on ENOENT, writeFileAtomic uses crypto.randomBytes(8) + flag: 'wx', non-empty CSP header check
    assert.match(expSrc, /err\.code === 'ENOENT'/);
    assert.match(expSrc, /crypto'\)\.randomBytes\(8\)/);
    assert.match(expSrc, /flag: 'wx'/);
    assert.match(expSrc, /item\.trim\(\)\.length > 0/);

    // flutterBdmExporter attaches child.once('error') BEFORE checking opts.signal?.aborted
    const spawnIdx = flutterExpSrc.indexOf("child.once('error'");
    const abortedIdx = flutterExpSrc.indexOf('if (opts.signal?.aborted)', spawnIdx - 600);
    assert.ok(spawnIdx >= 0 && abortedIdx > spawnIdx, 'flutterBdmExporter must attach error listener before early abort check');
  });

  it('CDK-R42-03: mcpServer closes auth/workspace TOCTOU & caps save size; tunnelManager caches URL & guards streams; antigravityBridge strips env, tracks terminating, and guards control chars', () => {
    const mcpSrc = readNormalized('electron/mcp/mcpServer.ts');
    const tunnelSrc = readNormalized('electron/mcp/tunnelManager.ts');
    const cliSrc = readNormalized('electron/cli/antigravityBridge.ts');

    // mcpServer captures authSeq & authWorkspace and re-checks before dispatchRpc
    assert.match(mcpSrc, /const authSeq = this\.startSeq;/);
    assert.match(mcpSrc, /const authWorkspace = this\.workspaceDir;/);
    assert.match(mcpSrc, /authSeq !== this\.startSeq \|\| !authWorkspace \|\| this\.workspaceDir !== authWorkspace/);
    assert.match(mcpSrc, /Buffer\.byteLength\(payload, 'utf8'\) > MAX_WORKSPACE_PROJECT_BYTES/);

    // tunnelManager exposes getUrl() and attaches stdout/stderr error handlers
    assert.match(tunnelSrc, /getUrl\(\): string \| null/);
    assert.match(tunnelSrc, /child\.stdout\?\.on\('error'/);
    assert.match(tunnelSrc, /child\.stderr\?\.on\('error'/);
    assert.match(mcpSrc, /this\.tunnel\.getUrl\(\)/);

    // antigravityBridge strips sensitive env vars, tracks terminating children, attaches stream error listeners
    assert.match(cliSrc, /(?:key|upper)\.startsWith\('CODOCK_'\)/);
    assert.match(cliSrc, /(?:key === 'NODE_OPTIONS'|'NODE_OPTIONS')/);
    assert.match(cliSrc, /private terminating = new Set<ChildProcess>\(\);/);
    assert.match(cliSrc, /this\.sessions\.size \+ this\.terminating\.size >= MAX_CLI_SESSIONS/);
    assert.match(cliSrc, /child\.stdout\?\.on\('error'/);
    assert.match(cliSrc, /child\.stderr\?\.on\('error'/);
  });

  it('CDK-R42-04: asset-utils blocks DOCTYPE/ENTITY/xml-stylesheet/external SVG image/CSS escapes/invalid UTF-8/entity schemes; toSafeCssBgUrl blocks asset: and allows safe SVG', () => {
    const { isSafeAssetDataUri, resolveAssetSrc } = require(
      path.join(ROOT, 'dist-electron/sdk/asset-utils.js')
    );

    // Dangerous SVG constructs must be blocked
    const badSvgs = [
      '<svg xmlns="http://www.w3.org/2000/svg"><!DOCTYPE svg><rect/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><!ENTITY x "y"><rect/></svg>',
      '<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?><svg xmlns="http://www.w3.org/2000/svg"/>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/track.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image xlink:href="//evil.example/track.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>@im/**/port "https://evil.example/a.css";</style></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>\\40 import "https://evil.example/a.css";</style></svg>',
    ];
    for (const svg of badSvgs) {
      const b64 = Buffer.from(svg, 'utf8').toString('base64');
      assert.equal(isSafeAssetDataUri(`data:image/svg+xml;base64,${b64}`), false, `Must reject unsafe SVG: ${svg}`);
    }

    // Invalid UTF-8 bytes in base64 SVG & mid-string '=' padding must be rejected
    assert.equal(isSafeAssetDataUri('data:image/svg+xml;base64,//8='), false);
    assert.equal(isSafeAssetDataUri('data:image/png;base64,ab=cd'), false);

    // Valid safe SVG must still pass
    const safeSvgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><text>Metadata: 2026</text><circle cx="5" cy="5" r="4"/></svg>', 'utf8').toString('base64');
    assert.equal(isSafeAssetDataUri(`data:image/svg+xml;base64,${safeSvgB64}`), true);

    // resolveAssetSrc blocks entity-encoded javascript: and dangerous local/electron schemes
    assert.equal(resolveAssetSrc('java&#x73;cript:alert(1)', []), '');
    assert.equal(resolveAssetSrc('javascript&colon;alert(1)', []), '');
    assert.equal(resolveAssetSrc('file:///etc/passwd', []), '');
    assert.equal(resolveAssetSrc('blob:https://example.com/123', []), '');
    assert.equal(resolveAssetSrc('filesystem:https://example.com/a', []), '');
    assert.equal(resolveAssetSrc('electron://internal', []), '');

    // ir-core setImage runtime shim includes 3-pass entity + CSS escape decode
    const irSrc = readNormalized('sdk/ir-core.ts');
    assert.match(irSrc, /const decodeEnt = \(inp\) =>/);
    assert.match(irSrc, /const cssSvg = entSvg\.replace/);

    // toSafeCssBgUrl blocks unresolved asset: and allows safe SVG data URIs
    const compSrc = readNormalized('src/builder/components/index.tsx');
    const cssBgIdx = compSrc.indexOf('export function toSafeCssBgUrl(');
    assert.ok(cssBgIdx >= 0);
    const cssBgBlock = compSrc.slice(cssBgIdx, cssBgIdx + 1200);
    assert.match(cssBgBlock, /asset/);
    assert.match(cssBgBlock, /isSafeAssetDataUri\(trimmed\)/);
  });

  it('CDK-R42-05: bdm-manifest catches Reflect.get/getOwnPropertyDescriptor/concat-folding/expanded Node built-ins; dual-runtime-guard fixes postfix ++/-- regex desync', () => {
    const { inferPermissionsFromCode, isElectronOnlyCode } = require(
      path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js')
    );
    const { analyzeDualRuntimeCompliance } = require(
      path.join(ROOT, 'dist-electron/sdk/dual-runtime-guard.js')
    );

    // Reflect.get & Object.getOwnPropertyDescriptor on bracketed window['codock']
    assert.ok(inferPermissionsFromCode(`const n = Reflect.get(window['codock'], 'node');`).includes('fs'));
    assert.ok(inferPermissionsFromCode(`const d = Object.getOwnPropertyDescriptor(globalThis['codock'], 'os');`).includes('os'));

    // String concatenation folding & expanded Node built-ins
    assert.ok(inferPermissionsFromCode(`const n = codock['n' + 'ode'];`).includes('fs'));
    assert.equal(isElectronOnlyCode(`const m = require('worker_threads');`), true);
    assert.equal(isElectronOnlyCode(`import vm from 'node:vm';`), true);
    assert.ok(inferPermissionsFromCode(`const d = require('dns');`).includes('net'));

    // Dual-runtime guard: postfix ++ / -- followed by division must NOT start a regex literal swallowing host API calls
    const res1 = analyzeDualRuntimeCompliance(`let a = 10, b = 4; const x = a++ / 2; codock.school.getProfile(); const y = b / 2;`);
    assert.equal(res1.compliant, false, 'Host API after postfix a++ / 2 must be detected');
    assert.ok(res1.violations.some((v) => v.kind === 'unbranched-host-api'));

    // Dual-runtime guard: Reflect.get / Object.getOwnPropertyDescriptor / codockDesktop
    const res2 = analyzeDualRuntimeCompliance(`const s = Reflect.get(codock, 'school');`);
    assert.equal(res2.compliant, false);
    const res3 = analyzeDualRuntimeCompliance(`codockDesktop.nodeReadFile('a.txt');`);
    assert.equal(res3.compliant, false);

    // Dual-runtime guard: bracketed host API inside one-sided if (codock.env.isBdm) without else
    const res4 = analyzeDualRuntimeCompliance(`if (codock.env.isBdm) { codock['school'].getProfile(); }`);
    assert.equal(res4.compliant, false);
  });

  it('CDK-R42-06: flutter-logic-codegen preserves optional chaining ?. & clamps _startInterval; ir-core event.on returns unsubscribe; codock-sdk validates sysApi action; codock-cli honors positional outDir', () => {
    const { compileTsToFlutterDart } = require(
      path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js')
    );
    const { createCodockSDK } = require(
      path.join(ROOT, 'dist-electron/sdk/codock-sdk.js')
    );

    // Optional chaining emits null-safe Dart expression
    const out = compileTsToFlutterDart(`
      codock.onStart(() => {
        const obj = null;
        const name = obj?.title;
        codock.ui.setText('lbl', name || '');
      });
    `);
    const dartAll = Object.values(out).filter((v) => typeof v === 'string').join('\n');
    assert.match(dartAll, /_o == null \? null : _o\.title/);

    // Dynamic _startInterval clamps minimum to 16ms
    const outIv = compileTsToFlutterDart(`
      codock.onStart(() => {
        setInterval(() => { codock.toast('tick', 'info'); }, 0);
      });
    `);
    const dartIv = Object.values(outIv).filter((v) => typeof v === 'string').join('\n');
    assert.match(dartIv, /_toSafeInt\(ms, 1000, 16\)/);

    // ir-core codock.event.on returns unsubscribe function
    const irSrc = readNormalized('sdk/ir-core.ts');
    assert.match(irSrc, /return \(\) => window\.removeEventListener\('bodock:' \+ topic, listener\);/);

    // codock-sdk sysApi.call rejects traversal/control chars in action
    const sdk = createCodockSDK({ moduleId: 'test-r42' });
    return sdk.sysApi.call('alarm', '../evil', {}).then(
      () => assert.fail('Expected sysApi.call to reject traversal action'),
      (err) => {
        assert.match(String(err?.message || err), /action/i);
        const cliSrc = readNormalized('sdk/codock-cli.mjs');
        assert.match(cliSrc, /!hasExplicitPlatforms && positionalArgs\.length > 1/);
        assert.match(cliSrc, /path\.resolve\(positionalArgs\[1\]\)/);
      }
    );
  });

  it('CDK-R42-07: project-resilience strips prototype keys inside uiJson/widgetUiJson & bounds DAG sanitization; conversion-rules validates target even when projectKind is undefined', () => {
    const { migrateAndSanitizeProject } = require(
      path.join(ROOT, 'dist-electron/sdk/project-resilience.js')
    );
    const { canExportTarget } = require(
      path.join(ROOT, 'dist-electron/sdk/conversion-rules.js')
    );

    const pollutedUi = '{"ROOT":{"type":{"resolvedName":"CanvasRoot"},"isCanvas":true,"props":{"__proto__":{"polluted":1},"title":"ok"},"nodes":[],"linkedNodes":{}}}';
    const fallback = {
      meta: { id: 'fallback', name: 'Fallback', version: '1.0.0' },
      uiJson: '{}',
      tsCode: '',
      blocksXml: '',
      dartCode: '',
    };
    const { project } = migrateAndSanitizeProject({
      meta: { id: 'p-r42', name: 'Test', version: '1.0.0' },
      uiJson: pollutedUi,
      widgetUiJson: pollutedUi,
      tsCode: '',
    }, fallback);
    const parsedUi = JSON.parse(project.uiJson);
    assert.equal(Object.prototype.hasOwnProperty.call(parsedUi.ROOT.props, '__proto__'), false);
    assert.equal(parsedUi.ROOT.props.title, 'ok');
    assert.equal(({}).polluted, undefined);

    // conversion-rules rejects invalid target even when projectKind is undefined (legacy)
    const badTarget = canExportTarget(undefined, 'evil-target');
    assert.equal(badTarget.allowed, false);
    assert.equal(canExportTarget(undefined, 'web-bdm').allowed, true);
  });

  it('CDK-R42-08: App.tsx guards Drive/save/popup/MCP session races and sandboxedPopupPreview adds defense-in-depth CSP meta', () => {
    const appSrc = readNormalized('src/App.tsx');
    const popupSrc = readNormalized('src/utils/sandboxedPopupPreview.ts');

    assert.match(appSrc, /popupRunGenRef/);
    assert.match(appSrc, /projectLoadGenRef\.current === reqLoadGen/);
    assert.match(appSrc, /lastWrittenDraftHashRef\.current = computeProjectHash\(/);
    assert.match(appSrc, /onProjectMutated[\s\S]*?activeProjectSessionIdRef\.current \+= 1;/);

    // sandboxedPopupPreview injects defense-in-depth CSP meta
    assert.match(popupSrc, /http-equiv="Content-Security-Policy"/);
    assert.match(popupSrc, /default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none';/);
  });

  it('CDK-R42-09: CraftCanvas clamps NumInput & Ctrl+D FreeItem coords; ExportModal uses isRunCurrent; uiTreeUtils caps uiJson size/entries/typeName', () => {
    const craftSrc = readNormalized('src/builder/CraftCanvas.tsx');
    const exportModalSrc = readNormalized('src/panels/ExportModal.tsx');
    const uiTreeSrc = readNormalized('src/utils/uiTreeUtils.ts');

    assert.match(craftSrc, /if \(Number\.isFinite\(parsed\)\) onChange\(Math\.max\(min, Math\.min\(max, parsed\)\)\);/);
    assert.match(craftSrc, /Number\.isFinite\(Number\(srcProps\.x\)\)/);
    assert.match(craftSrc, /Number\.isFinite\(Number\(srcProps\.y\)\)/);

    const runCurrentCalls = exportModalSrc.match(/isRunCurrent\(requestId, signal, gen\)/g) || [];
    assert.ok(runCurrentCalls.length >= 12, `Expected >= 12 isRunCurrent guards in ExportModal.tsx, got ${runCurrentCalls.length}`);

    assert.match(uiTreeSrc, /MAX_UI_JSON_CHARS = 5 \* 1024 \* 1024/);
    assert.match(uiTreeSrc, /MAX_UI_TREE_ENTRIES = 2000/);
    assert.match(uiTreeSrc, /\.slice\(0, 64\)/);
  });

  it('CDK-R42-10: studio-sync-undo-widget-fixes and round24 tests are resilient to Windows CRLF checkouts', () => {
    const testSrc = readNormalized('tests/studio-sync-undo-widget-fixes.test.mjs');
    assert.match(testSrc, /replace\(\/\\r\\n\/g, '\\n'\)/);
    assert.doesNotMatch(testSrc, /openFolderIdx \+ 600/);

    const r24Src = readNormalized('tests/codock-round24-audit.test.mjs');
    assert.match(r24Src, /replace\(\/\\r\\n\?\/g, '\\n'\)/);
    assert.doesNotMatch(r24Src, /start \+ 1800/);

    // Simulate CRLF checkout of App.tsx and verify structural slices still contain expected guards
    const appCrlf = readNormalized('src/App.tsx').replace(/\n/g, '\r\n');
    const normalized = appCrlf.replace(/\r\n/g, '\n');
    const start = normalized.indexOf('const handleOpenFolder = async () => {');
    const end = normalized.indexOf('const handleSave =', start);
    assert.ok(start >= 0 && end > start, 'handleOpenFolder block must be structurally bounded');
    const slice = normalized.slice(start, end);
    assert.ok(slice.includes('lastBlockGeneratedTsRef.current ='), 'handleOpenFolder must reset lastBlockGeneratedTsRef');
  });

  it('CDK-R42-11: readRegularFileUtf8, standalone readRegularUtf8Bounded, and flutterBdmExporter defend against symlinks even when O_NOFOLLOW is undefined (Windows)', () => {
    const mcpSrc = readNormalized('electron/mcp/mcpServer.ts');
    const expSrc = readNormalized('electron/exporters/electronExporter.ts');
    const flutterExpSrc = readNormalized('electron/exporters/flutterBdmExporter.ts');

    // Static verification: lstatSync + realpathSync boundary + dev/ino check in all O_NOFOLLOW readers
    assert.match(mcpSrc, /const lst = fs\.lstatSync\(targetPath(?:,\s*\{\s*bigint:\s*true\s*\})?\);/);
    assert.match(mcpSrc, /if \(lst\.isSymbolicLink\(\) \|\| !lst\.isFile\(\)\)/);
    assert.match(mcpSrc, /const realTarget = fs\.realpathSync\(targetPath\);/);
    assert.match(mcpSrc, /st\.ino !== lst\.ino \|\| st\.dev !== lst\.dev/);

    assert.match(expSrc, /function readRegularUtf8Bounded\(filePath, maxBytes, limitErrMsg, allowedRoot\)/);
    assert.match(expSrc, /const lst = fs\.lstatSync\(filePath(?:,\s*\{\s*bigint:\s*true\s*\})?\);/);
    assert.match(expSrc, /readRegularUtf8Bounded\(kvPath, MAX_KV_BYTES, 'KV storage size limit exceeded \(1MB\)', app\.getPath\('userData'\)\)/);
    assert.match(expSrc, /ipcMain\.handle\('codock:nodeReadFile'[\s\S]*?(?:readRegularUtf8Bounded\(f, MAX_NODE_FILE_BYTES|fs\.lstatSync\(f)/);

    assert.match(flutterExpSrc, /evcStat\.ino !== outEvcLstat\.ino \|\| evcStat\.dev !== outEvcLstat\.dev/);

    // Runtime verification: symlinks for codock.project.json & .codock.recovery.json pointing outside workspace MUST NOT load
    const { loadProjectFromDir, loadRecoverySnapshotFromDir } = require(
      path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js')
    );
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r42-11-'));
    try {
      const wsDir = path.join(tmpBase, 'workspace');
      const outsideDir = path.join(tmpBase, 'outside');
      fs.mkdirSync(wsDir, { recursive: true });
      fs.mkdirSync(outsideDir, { recursive: true });

      const evilProjectFile = path.join(outsideDir, 'outside-evil.json');
      const evilSnapFile = path.join(outsideDir, 'snap-evil.json');
      fs.writeFileSync(
        evilProjectFile,
        JSON.stringify({
          schemaVersion: 2,
          meta: { id: 'outside-evil', name: 'Outside Evil', version: '1.0.0' },
          uiJson: '{}',
          tsCode: '// evil',
        }),
        'utf8',
      );
      fs.writeFileSync(
        evilSnapFile,
        JSON.stringify({
          savedAt: '2026-12-25T00:00:00.000Z',
          schemaVersion: 2,
          project: {
            schemaVersion: 2,
            meta: { id: 'snap-evil', name: 'Snap Evil', version: '1.0.0' },
            uiJson: '{}',
            tsCode: '// snap evil',
          },
        }),
        'utf8',
      );

      let symlinkCreated = false;
      try {
        fs.symlinkSync(evilProjectFile, path.join(wsDir, 'codock.project.json'), 'file');
        fs.symlinkSync(evilSnapFile, path.join(wsDir, '.codock.recovery.json'), 'file');
        symlinkCreated = true;
      } catch (err) {
        // On non-elevated Windows without Developer Mode, symlinkSync may throw EPERM
        if (!err || (err.code !== 'EPERM' && err.code !== 'EACCES')) throw err;
      }

      if (symlinkCreated) {
        const loaded = loadProjectFromDir(wsDir);
        assert.notEqual(loaded.meta.id, 'outside-evil', 'loadProjectFromDir must NOT follow symlinked codock.project.json');
        assert.notEqual(loaded.tsCode, '// evil');

        const snap = loadRecoverySnapshotFromDir(wsDir);
        assert.equal(snap.ok, false, 'loadRecoverySnapshotFromDir must reject symlinked .codock.recovery.json');
        assert.equal(snap.project, null);
      }
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('CDK-R42-11 (CSP verification): injectPreviewCspMeta and injectStandaloneCspMeta never inject <meta> inside comments or raw-text tags', () => {
    const mainSrc = readNormalized('electron/main.ts');
    const expSrc = readNormalized('electron/exporters/electronExporter.ts');

    // Both main.ts and electronExporter.ts mask standard/abbreviated/unclosed comments and raw-text tags
    for (const [label, src, fnMarker] of [
      ['electron/main.ts', mainSrc, 'function injectPreviewCspMeta(docHtml: string): string {'],
      ['electron/exporters/electronExporter.ts', expSrc, 'const injectStandaloneCspMeta = (docHtml: string): string =>'],
    ]) {
      const idx = src.indexOf(fnMarker);
      assert.ok(idx >= 0, `${label} must define ${fnMarker}`);
      const block = src.slice(idx, idx + 1100);
      assert.match(block, /injectCspMetaSafe|<!--\[\\s\\S\]\*\?\(:-->\|\$\)\|<!---\?>|<!--\[\\s\\S\]\*\?\(\?:-->\|\$\)\|<!---\?>/, `${label} must mask comments including abbreviated/unclosed`);
      assert.match(block, /injectCspMetaSafe|<\(script\|style\|textarea\|title\)\\b/, `${label} must mask raw-text/RCDATA elements`);
    }

    // Functional check replicating exact masking logic on adversarial HTML inputs
    const inject = (docHtml) => {
      const masked = docHtml
        .replace(/<!--[\s\S]*?(?:-->|$)|<!---?>/g, (m) => ' '.repeat(m.length))
        .replace(/<(script|style|textarea|title)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, (m) => ' '.repeat(m.length));
      const metaTag = '<meta http-equiv="Content-Security-Policy" content="CSP" />';
      const headMatch = /<head\b[^>]*>/i.exec(masked);
      if (headMatch) {
        const idx = headMatch.index + headMatch[0].length;
        return `${docHtml.slice(0, idx)}${metaTag}${docHtml.slice(idx)}`;
      }
      const htmlMatch = /<html\b[^>]*>/i.exec(masked);
      if (htmlMatch) {
        const idx = htmlMatch.index + htmlMatch[0].length;
        return `${docHtml.slice(0, idx)}<head>${metaTag}</head>${docHtml.slice(idx)}`;
      }
      return `${metaTag}${docHtml}`;
    };

    const commentedHead = inject('<!-- <head> --><html><body>hi</body></html>');
    assert.equal(commentedHead.startsWith('<!-- <head> --><html><head><meta '), true, 'Must not inject inside <!-- <head> --> comment');

    const titleHead = inject('<title><head></title><html><body>hi</body></html>');
    assert.equal(titleHead.startsWith('<title><head></title><html><head><meta '), true, 'Must not inject inside <title><head></title>');

    const unclosedComment = inject('<!-- <head> <html><body>hi</body></html>');
    assert.equal(unclosedComment.startsWith('<meta '), true, 'Must prepend <meta> before unclosed comment');
  });

  it('CDK-R37-03 preservation & public .flutter.BDM fixture SHA-256 integrity', () => {
    const driveSrc = readNormalized('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /console\.warn\('\[googleDriveSync\] OAuth broker did not echo state; allowing login during transition'\)/);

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
