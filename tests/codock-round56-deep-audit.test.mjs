import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  DEFAULT_VITE_MAX_OLD_SPACE_MB,
  buildViteNodeOptions,
  hasMaxOldSpaceFlag,
  resolveViteCliPath,
} from '../scripts/run-vite-build.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const readLf = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('Codock Round 56 Deep Cross-Audit & Low-RAM Build Stabilization (CDK-R56-01..09)', () => {
  it('CDK-R56-01a: package.json build:web uses cross-platform scripts/run-vite-build.mjs without POSIX-only env syntax', () => {
    const pkg = JSON.parse(readLf('package.json'));
    assert.equal(pkg.scripts['build:web'], 'node scripts/run-vite-build.mjs');
    assert.equal(pkg.scripts.build, 'npm run build:web && npm run build:electron');
    assert.doesNotMatch(pkg.scripts['build:web'], /NODE_OPTIONS=/, 'must not use POSIX-only VAR=... syntax');
    assert.doesNotMatch(pkg.scripts.build, /NODE_OPTIONS=/, 'must not use POSIX-only VAR=... syntax');

    const helperSrc = readLf('scripts/run-vite-build.mjs');
    assert.match(helperSrc, /DEFAULT_VITE_MAX_OLD_SPACE_MB\s*=\s*3072/);
    assert.match(helperSrc, /shell:\s*false/);
    assert.ok(fs.existsSync(resolveViteCliPath(ROOT)), 'vite CLI entrypoint must exist in node_modules');
  });

  it('CDK-R56-01b: run-vite-build.mjs merges default --max-old-space-size=3072 while respecting user NODE_OPTIONS', () => {
    assert.equal(DEFAULT_VITE_MAX_OLD_SPACE_MB, 3072);
    assert.equal(hasMaxOldSpaceFlag(''), false);
    assert.equal(hasMaxOldSpaceFlag('--trace-warnings'), false);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size=4096'), true);
    assert.equal(hasMaxOldSpaceFlag('--trace-warnings --max-old-space-size=2048'), true);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size 2560 --enable-source-maps'), true);

    assert.equal(buildViteNodeOptions(''), '--max-old-space-size=3072');
    assert.equal(buildViteNodeOptions(undefined), '--max-old-space-size=3072');
    assert.equal(
      buildViteNodeOptions('--trace-warnings'),
      '--trace-warnings --max-old-space-size=3072'
    );
    assert.equal(
      buildViteNodeOptions('--max-old-space-size=4096'),
      '--max-old-space-size=4096'
    );
    assert.equal(
      buildViteNodeOptions('--trace-warnings --max-old-space-size 2048'),
      '--trace-warnings --max-old-space-size 2048'
    );
  });

  it('CDK-R56-02a: asset-utils UNSAFE_SVG_MARKUP_RE stays linear O(N) on 80KB hyphenated SVG while blocking image-set()', () => {
    const { isSafeAssetDataUri } = require('../dist-electron/sdk/asset-utils.js');
    const toSvgB64 = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    const benignLongSvg = toSvgB64(`<svg xmlns="http://www.w3.org/2000/svg"><text>${'-' + 'a-'.repeat(40000)}</text></svg>`);
    const t0 = performance.now();
    const ok = isSafeAssetDataUri(benignLongSvg);
    const elapsed = performance.now() - t0;
    assert.equal(ok, true);
    assert.ok(elapsed < 500, `Expected linear-time SVG check (<500ms), got ${elapsed.toFixed(1)}ms`);

    const unsafe1 = toSvgB64('<svg xmlns="http://www.w3.org/2000/svg"><style>.x{background:image-set("a.png" 1x)}</style></svg>');
    const unsafe2 = toSvgB64('<svg xmlns="http://www.w3.org/2000/svg"><style>.x{background:-webkit-image-set("a.png" 1x)}</style></svg>');
    assert.equal(isSafeAssetDataUri(unsafe1), false);
    assert.equal(isSafeAssetDataUri(unsafe2), false);
  });

  it('CDK-R56-02b: asset-utils synthesizeWavDataUri clamps extreme sampleRate and notes length without OOM', () => {
    const { synthesizeWavDataUri } = require('../dist-electron/sdk/asset-utils.js');
    const uri1 = synthesizeWavDataUri([{ freq: 440, durationSec: 0.05 }], 1e9);
    assert.ok(uri1.startsWith('data:audio/wav;base64,'));
    const raw1 = Buffer.from(uri1.slice('data:audio/wav;base64,'.length), 'base64');
    assert.equal(raw1.readUInt32LE(24), 96000, 'sampleRate must be clamped to 96000 Hz');

    const manyNotes = Array.from({ length: 5000 }, () => ({ freq: 440, durationSec: 0.01 }));
    const uri2 = synthesizeWavDataUri(manyNotes, 16000);
    assert.ok(uri2.startsWith('data:audio/wav;base64,'));
    const raw2 = Buffer.from(uri2.slice('data:audio/wav;base64,'.length), 'base64');
    assert.ok(raw2.length <= 44 + 16000 * 60 * 2, 'WAV byte allocation must be bounded');
  });

  it('CDK-R56-02c: ir-core inlineHtmlAssets stays linear O(N) on unclosed <link/<script tags while inlining valid assets', () => {
    const { inlineHtmlAssets } = require('../dist-electron/sdk/ir-core.js');
    const evilLink = '<link href="a'.repeat(8000);
    const evilScript = '<script src="a'.repeat(8000);
    const t0 = performance.now();
    inlineHtmlAssets(evilLink, { css: 'body{color:red}' });
    inlineHtmlAssets(evilScript, { js: 'console.log(1)' });
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 500, `Expected linear-time inlineHtmlAssets (<500ms), got ${elapsed.toFixed(1)}ms`);

    const normal = inlineHtmlAssets(
      '<html><head><link rel="stylesheet" href="./styles.css"></head><body><script src="./app.js"></script></body></html>',
      { css: 'body{margin:0}', js: 'window.x=1;' }
    );
    assert.match(normal, /<style>\nbody\{margin:0\}\n<\/style>/);
    assert.match(normal, /<script>\nwindow\.x=1;\n<\/script>/);
  });

  it('CDK-R56-02d: bdm-manifest security scanners stay linear O(N) and contain zero regex lookbehind for Safari < 16.4 compatibility', () => {
    const {
      normalizeCodeForSecurityScan,
      inferPermissionsFromCode,
      detectPrivilegedApis,
    } = require('../dist-electron/sdk/bdm-manifest.js');

    const unclosedTpl = '`' + 'a${"b"}'.repeat(12000);
    const repeatedBracket = 'codock['.repeat(8000);
    const repeatedBrace = '{env '.repeat(4000);

    const t0 = performance.now();
    normalizeCodeForSecurityScan(unclosedTpl);
    inferPermissionsFromCode(repeatedBracket);
    detectPrivilegedApis(repeatedBracket);
    detectPrivilegedApis(repeatedBrace);
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 1000, `Expected linear-time bdm-manifest scans (<1000ms), got ${elapsed.toFixed(1)}ms`);

    // Positive detection parity
    assert.equal(normalizeCodeForSecurityScan('const k = `no${"d"}e`;'), 'const k = `node`;');
    assert.ok(detectPrivilegedApis('const { env } = process;').length > 0);
    assert.ok(detectPrivilegedApis('(a = eval)("1")').length > 0);

    // Safari < 16.4 compatibility: no negative lookbehind in sdk/bdm-manifest.ts
    const manifestSrc = readLf('sdk/bdm-manifest.ts');
    assert.doesNotMatch(manifestSrc, /\(\?<[=!]/, 'sdk/bdm-manifest.ts must not contain regex lookbehind');
  });

  it('CDK-R56-03a: exportSafety isStrictChildPath handles filesystem roots, rejects traversal, and allows ..notes.txt', () => {
    const { isStrictChildPath } = require('../dist-electron/electron/exporters/exportSafety.js');
    const rootDir = path.parse(ROOT).root;
    assert.equal(isStrictChildPath(rootDir, path.join(rootDir, 'codock-child')), true);
    assert.equal(isStrictChildPath(rootDir, rootDir), false);
    assert.equal(isStrictChildPath(ROOT, path.join(ROOT, '..notes.txt')), true);
    assert.equal(isStrictChildPath(ROOT, path.resolve(ROOT, '..')), false);
    assert.equal(isStrictChildPath(ROOT, path.resolve(ROOT, '..', 'escape.txt')), false);
  });

  it('CDK-R56-03b: electronExporter guards syncMaximized webContents.isDestroyed(), ZIP dir leaf symlinks, and isStrictChildPath', () => {
    const expSrc = readLf('electron/exporters/electronExporter.ts');
    assert.match(expSrc, /!win\.isDestroyed\(\) && !win\.webContents\.isDestroyed\(\)/);
    assert.match(expSrc, /ZIP 심볼릭 링크 디렉터리 충돌이 감지되었습니다/);
    assert.match(expSrc, /isStrictChildPath\(resolvedStaging, dest\)/);
    assert.match(expSrc, /isStrictChildPath\(resolvedOut, targetDir\)/);
    assert.match(expSrc, /rel !== '\.\.' && !rel\.startsWith\('\.\.' \+ path\.sep\)/);
  });

  it('CDK-R56-04a: mcpServer rejects duplicate-key/deep JSON-RPC, caps id/method length, and redacts token in errors', () => {
    const mcpSrc = readLf('electron/mcp/mcpServer.ts');
    assert.match(mcpSrc, /scanJsonDuplicateOrTooDeep\(rawBody,\s*64\)/);
    assert.match(mcpSrc, /typeof rpc\.id === 'string' && rpc\.id\.length > 128/);
    assert.match(mcpSrc, /rpc\.method !== rpc\.method\.trim\(\)\s*\|\|\s*rpc\.method\.length > 128/);
    assert.match(mcpSrc, /this\.token \? redactNamedTunnelTokenInText\(rawMsg, this\.token\) : rawMsg/);
  });

  it('CDK-R56-04b: P2pMcpTransport checkSlidingWindow recovers cleanly after a backwards wall-clock jump', () => {
    const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
    let fakeNow = 2_000_000;
    const transport = new P2pMcpTransport({ now: () => fakeNow });
    const timestamps = [];
    assert.equal(transport.checkSlidingWindow(timestamps, 2), true);
    assert.equal(transport.checkSlidingWindow(timestamps, 2), true);
    assert.equal(transport.checkSlidingWindow(timestamps, 2), false);

    // Simulate NTP backwards jump by 60 seconds
    fakeNow -= 60_000;
    assert.equal(transport.checkSlidingWindow(timestamps, 2), true, 'must not lock out after backwards clock jump');
    transport.close();
  });

  it('CDK-R56-04c: McpPanel redacts tokens in error state, aligns P2P allowedOrigins preview, and adds keyboard focus to scrollable <pre>', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    assert.match(src, /const redactActiveTokens = \(text: string\): string =>/);
    assert.match(src, /lastError:\s*redactActiveTokens\(/);
    assert.match(src, /const msg = redactActiveTokens\(/);
    assert.match(src, /const p2pInspectOpts = useMemo\(/);
    assert.match(src, /inspectP2pSignalingCode\(raw, p2pInspectOpts\)/);
    assert.match(src, /inspectP2pSignalingCode\(trimmed, p2pInspectOpts\)/);
    assert.match(src, /aria-label="DataChannel MCP JSON-RPC 응답"/);
    assert.match(src, /aria-label="MCP 클라이언트 설정 JSON"/);
  });

  it('CDK-R56-05a: App.tsx guards global shortcuts behind modals, includes .blocklyWorkspace in isEditable, and syncs latestProjectRef in all handleChange*', () => {
    const src = readLf('src/App.tsx');
    assert.match(src, /const hasBlockingModal = Boolean\(driveConflict \|\| pendingDraftOverwrite\);/);
    assert.match(src, /if \(hasBlockingModal\) return;/);
    assert.match(src, /if \(hasAnyModal\) return;/);
    assert.match(src, /target\.closest\?\.\('\.monaco-editor, \.blocklyWorkspace'\)/);
    for (const field of ['assets', 'uiJson', 'widgetUiJson', 'dartCode', 'customHtml', 'customCss']) {
      assert.match(
        src,
        new RegExp(`latestProjectRef\\.current = \\{ \\.\\.\\.latestProjectRef\\.current, ${field} \\};`),
        `handleChange for ${field} must synchronously update latestProjectRef.current`
      );
    }
  });

  it('CDK-R56-05b: CraftCanvas and FreeCanvas block keyboard shortcuts/nudging when alertdialog/aria-modal/Monaco/Blockly is active', () => {
    const craftSrc = readLf('src/builder/CraftCanvas.tsx');
    const freeSrc = readLf('src/builder/components/FreeCanvas.tsx');
    assert.match(craftSrc, /target\.closest\?\.\('\[role="alertdialog"\]'\)/);
    assert.match(craftSrc, /document\.querySelector\('\[aria-modal="true"\]'\)/);
    assert.match(freeSrc, /\.monaco-editor, \.blocklyWorkspace, \[role="dialog"\], \[role="alertdialog"\]/);
    assert.match(freeSrc, /document\.querySelector\('\[aria-modal="true"\]'\)/);
  });

  it('CDK-R56-06: ExportModal busyRef guards all 6 run* handlers + try/finally download; App.tsx guards driveConflict close on driveBusy & split tabs arrow nav', () => {
    const expSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(expSrc, /const busyRef = useRef\(false\);/);
    const guardMatches = expSrc.match(/if \(busyRef\.current\) return;/g) ?? [];
    assert.ok(guardMatches.length >= 6, `Expected >=6 busyRef guards, got ${guardMatches.length}`);
    assert.match(expSrc, /try \{\s*a\.click\(\);\s*\} finally \{/);

    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /useModalA11y\(driveConflictRef, \(\) => \{ if \(!driveBusy\) setDriveConflict\(null\); \}, Boolean\(driveConflict\)\);/);
    assert.match(appSrc, /(?:onClick=\{|useBackdropDismiss\()\(\) => \{ if \(!driveBusy\) setDriveConflict\(null\); \}/);
    assert.match(appSrc, /data-testid="codock-split-tab-blocks"[\s\S]{0,200}tabIndex=\{splitLogicPane === 'blocks' \? 0 : -1\}/);
    assert.match(appSrc, /data-testid="codock-split-tab-code"[\s\S]{0,200}tabIndex=\{splitLogicPane === 'code' \? 0 : -1\}/);
  });

  it('CDK-R56-07: driveConflict remote reload propagates remoteModifiedTime, googleDriveSync guards sessionStorage inside try, and GitHub SDK loader surfaces 429/403 rate limits', () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /modifiedTime: driveConflict\.remoteModifiedTime,/);

    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /export function persistOAuthState[\s\S]{0,120}try \{\s*if \(typeof window === 'undefined' \|\| !window\.sessionStorage\) return;/);
    assert.match(driveSrc, /function clearPersistedOAuthState[\s\S]{0,120}try \{\s*if \(typeof window === 'undefined' \|\| !window\.sessionStorage\) return;/);

    const extSrc = readLf('sdk/codock-sdk-extension.ts');
    assert.match(extSrc, /res\.status === 429 \|\| \(res\.status === 403 && rateRemaining === '0'\)/);
  });

  it('CDK-R56-08: main.tsx preserves rawName & installs guarded vite:preloadError reload; App.tsx routes liveTranspiler through retryDynamicImport', () => {
    const mainSrc = readLf('src/main.tsx');
    assert.match(mainSrc, /normalized\.name = rawName;/);
    assert.match(mainSrc, /window\.addEventListener\('vite:preloadError'/);
    assert.match(mainSrc, /codock_vite_preload_reloaded/);

    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /retryDynamicImport\(\(\) => import\('\.\/utils\/liveTranspiler'\), \{ cacheKey: 'liveTranspiler' \}\)/);
  });

  it('CDK-R56-09: Round 56 audit report and updated review guide align with main@0612a5d2 (PR #197, 994 -> 1,012 tests)', () => {
    const reportPath = path.join(ROOT, 'audit/codock_deep_audit_round56_2026-12-26.md');
    assert.ok(fs.existsSync(reportPath), 'Round 56 audit report must exist');
    const report = readLf('audit/codock_deep_audit_round56_2026-12-26.md');
    assert.match(report, /0612a5d2/);
    assert.match(report, /CDK-R56-01/);
    assert.match(report, /CDK-R56-09/);
    assert.match(report, /scripts\/run-vite-build\.mjs/);
    assert.match(report, /1,012/);

    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /46fa3ce9/);
    assert.match(guide, /PR #208/);
    assert.match(guide, /1,276 tests/);
    assert.match(guide, /feat\/codock-round67-deep-audit/);
    assert.match(guide, /scripts\/run-vite-build\.mjs/);
    assert.match(guide, /--max-old-space-size=3072/);
    assert.match(guide, /dom_r51_w51\.mjs/);
  });

  it('R56 Invariants: googleDriveSync.ts lines 134 & 402 (CDK-R37-03) and both Flutter BDM fixtures SHA-256 remain intact', () => {
    const driveLines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expectedWarn = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(driveLines[133].trim(), expectedWarn, 'googleDriveSync.ts line 134 must stay verbatim');
    assert.equal(driveLines[401].trim(), expectedWarn, 'googleDriveSync.ts line 402 must stay verbatim');

    const sha256 = (rel) =>
      crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    assert.equal(
      sha256('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597'
    );
    assert.equal(
      sha256('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8'
    );
  });
});
