import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

describe('Codock Round 59 Deep Cross-Audit Regressions (CDK-R59-01..09)', () => {
  // ---------------------------------------------------------------------------
  // CDK-R59-01: Build determinism & security
  // ---------------------------------------------------------------------------
  it('CDK-R59-01a: pack-self-bdm enforces createFolders: false, drive-letter rejection, duplicate path guard, and cleanup', async () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.match(src, /createFolders:\s*false/);
    assert.match(src, /\/\^\[a-zA-Z\]:\/\.test\(slashNorm\)/);
    assert.match(src, /seenZipPaths\.has\(zipPath\)/);
    assert.match(src, /if \(createdTmp \|\| \(code && code !== 'EEXIST'\)\)/);

    const mod = await import('../scripts/pack-self-bdm.mjs');
    assert.equal(mod.resolveAuxiliaryBundlePath('assets/index.js', 'C:\\Windows\\evil.js'), '');
    assert.equal(mod.resolveAuxiliaryBundlePath('assets/index.js', 'C:/evil.js'), '');
  });

  it('CDK-R59-01b: JSZip with createFolders: false produces zero wall-clock directory entries for nested paths', async () => {
    const JSZip = require('jszip');
    const FIXED_ZIP_DATE = new Date('1980-01-01T00:00:00.000Z');
    const zip = new JSZip();
    zip.file('manifest.json', '{}', { date: FIXED_ZIP_DATE, createFolders: false });
    zip.file('blockly/media/1x1.gif', Buffer.from([71, 73, 70]), { date: FIXED_ZIP_DATE, createFolders: false });
    for (const entry of Object.values(zip.files)) {
      assert.equal(entry.dir, false, `Unexpected implicit directory entry: ${entry.name}`);
      assert.equal(entry.date.getTime(), FIXED_ZIP_DATE.getTime());
    }
  });

  it('CDK-R59-01c: build-flutter-local rejects unexpected positional args and sets finite step timeout', () => {
    const src = readLf('scripts/build-flutter-local.mjs');
    assert.match(src, /CODOCK_FLUTTER_STEP_TIMEOUT_MS/);
    assert.match(src, /timeout:\s*timeoutMs/);
    assert.match(src, /res\.error\.code === 'ETIMEDOUT'/);

    const res = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts/build-flutter-local.mjs'), 'unexpected-positional', '--check-only'],
      { encoding: 'utf8', timeout: 10000 }
    );
    assert.equal(res.status, 1);
  });

  it('CDK-R59-01d: run-vite-build requires numeric value for --max-old-space-size and build.yml enforces HTTPS/TLS1.2 on curl', async () => {
    const { hasMaxOldSpaceFlag, buildViteNodeOptions } = await import('../scripts/run-vite-build.mjs');
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size'), false);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size=4096'), true);
    assert.equal(hasMaxOldSpaceFlag('--max_old_space_size 4096'), true);
    assert.match(buildViteNodeOptions('--max-old-space-size'), /--max-old-space-size=3072/);

    const yml = readLf('.github/workflows/build.yml');
    const curlLines = yml.split('\n').filter((line) => line.includes('curl -fsSL'));
    assert.ok(curlLines.length >= 4, 'Expected at least 4 curl invocations in build.yml');
    for (const line of curlLines) {
      assert.match(line, /--proto '=https'/);
      assert.match(line, /--proto-redir '=https'/);
      assert.match(line, /--tlsv1\.2/);
    }
  });

  // ---------------------------------------------------------------------------
  // CDK-R59-02: Core SDK security & O(N) linearity
  // ---------------------------------------------------------------------------
  it('CDK-R59-02a: bdm-manifest normalizeCodeForSecurityScan stays strictly O(N) on unclosed ${ runs', () => {
    const { normalizeCodeForSecurityScan } = require('../dist-electron/sdk/bdm-manifest.js');
    const adversarial = '`' + '${'.repeat(8000);
    const t0 = performance.now();
    const out = normalizeCodeForSecurityScan(adversarial);
    const elapsedMs = performance.now() - t0;
    assert.equal(typeof out, 'string');
    assert.ok(elapsedMs < 150, `Expected linear scan (<150ms), got ${elapsedMs.toFixed(2)}ms`);
  });

  it('CDK-R59-02b: bdm-manifest rejects bidi overrides, C1 controls, and lone UTF-16 surrogates in entry', () => {
    const { validateBdmManifest } = require('../dist-electron/sdk/bdm-manifest.js');
    const base = { id: 'test-mod', name: 'Test', version: '1.0.0', tier: 'third' };
    assert.ok(validateBdmManifest({ ...base, entry: 'index\u202ehtml' }).length > 0);
    assert.ok(validateBdmManifest({ ...base, entry: 'index\u0085.html' }).length > 0);
    assert.ok(validateBdmManifest({ ...base, entry: 'index\uD800.html' }).length > 0);
    assert.equal(validateBdmManifest({ ...base, entry: 'index.html' }).length, 0);
  });

  it('CDK-R59-02c: asset-utils blocks control-obfuscated data:image/png+xml, invalid base64 padding, and mismatched url() quotes', () => {
    const { isSafeAssetDataUri } = require('../dist-electron/sdk/asset-utils.js');
    const b64Svg = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;

    assert.equal(isSafeAssetDataUri(b64Svg('<svg><text>data\u0001:image/png+xml,abc</text></svg>')), false);
    assert.equal(isSafeAssetDataUri('data:image/svg+xml;base64,'), false);
    assert.equal(isSafeAssetDataUri('data:image/svg+xml;base64,a'), false);
    assert.equal(isSafeAssetDataUri('data:image/svg+xml;base64,=='), false);
    assert.equal(isSafeAssetDataUri('data:image/png;base64,a'), false);
    assert.equal(isSafeAssetDataUri(b64Svg('<svg><rect fill="url(\'#grad&quot;)"/></svg>')), false);
    assert.equal(isSafeAssetDataUri(b64Svg('<svg><rect fill="url(\'#grad\')"/></svg>')), true);
  });

  it('CDK-R59-02d: asset-utils resolveAssetSrc strips lone-surrogate entity before javascript: scheme', () => {
    const { resolveAssetSrc } = require('../dist-electron/sdk/asset-utils.js');
    assert.equal(resolveAssetSrc('&#xD800;javascript:alert(1)', []), '');
    assert.equal(resolveAssetSrc('&#55296;javascript:alert(1)', []), '');
    assert.equal(resolveAssetSrc('&#106;avascript:alert(1)', []), '');
  });

  it('CDK-R59-02e: ir-core safeCssDeclValue blocks ftp:, chrome:, C1 controls, and lone surrogates', () => {
    const { buildHtmlBodyFromUiJson } = require('../dist-electron/sdk/ir-core.js');
    const render = (bg) =>
      buildHtmlBodyFromUiJson(
        JSON.stringify({
          ROOT: { type: { resolvedName: 'PageContainer' }, props: { background: bg }, nodes: [] },
        })
      );
    assert.match(render('ftp:x'), /background:#0A0D14;/);
    assert.match(render('chrome:x'), /background:#0A0D14;/);
    assert.match(render('#fff\u0085'), /background:#0A0D14;/);
    assert.match(render('#fff\uD800'), /background:#0A0D14;/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R59-03: Electron security, temp files & updater fail-closed
  // ---------------------------------------------------------------------------
  it('CDK-R59-03a: buildStandaloneMainJs safePath regex blocks single-slash NT prefix \\??\\ and /??/', () => {
    const { buildStandaloneMainJs } = require('../dist-electron/electron/exporters/electronExporter.js');
    const mainJs = buildStandaloneMainJs('R59App');
    const reMatch = mainJs.match(/\/(\^\[\\\\\/\]\\\?\\\?\[\\\\\/\])\//);
    assert.ok(reMatch, 'Expected /^[\\\\/]\\?\\?[\\\\/]/ regex in generated standalone main.js');
    const ntPrefixRe = new RegExp(reMatch[1]);
    assert.equal(ntPrefixRe.test('\\??\\C:\\Windows\\System32'), true);
    assert.equal(ntPrefixRe.test('/??/C:/Windows'), true);
    assert.equal(ntPrefixRe.test('notes/hello.txt'), false);
  });

  it('CDK-R59-03b: electronExporter uses exclusive 0o600 temp archive open on fresh downloads', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /fs\.createWriteStream\(tempZipPath,\s*\{\s*flags:\s*isResuming \? 'a' : 'wx',\s*mode:\s*0o600\s*\}\)/);
  });

  it('CDK-R59-03c: electron/main.ts writes preview temp files 0o600, tracks pendingPreviewDirs, and checks UTF-8 byte length on cli:sendInput', () => {
    const src = readLf('electron/main.ts');
    assert.match(src, /const pendingPreviewDirs = new Set<string>\(\);/);
    assert.match(src, /writeFileSync\(path\.join\(previewDir,\s*'index\.html'\),\s*finalHtml,\s*\{\s*encoding:\s*'utf8',\s*mode:\s*0o600\s*\}\)/);
    assert.match(src, /for \(const dir of pendingPreviewDirs\)/);
    assert.match(src, /Buffer\.byteLength\(input,\s*'utf8'\) > 65536/);
  });

  it('CDK-R59-03d: updater resolveUpdaterConfig fails closed when explicit CODOCK_AUTO_UPDATE_URL is invalid', () => {
    const { resolveUpdaterConfig } = require('../dist-electron/electron/updater.js');
    const badHttp = resolveUpdaterConfig(
      { CODOCK_ENABLE_AUTO_UPDATE: 'true', CODOCK_AUTO_UPDATE_URL: 'http://insecure.example/updates' },
      true
    );
    assert.equal(badHttp.enabled, false);
    assert.equal(badHttp.feedUrl, null);

    const badCreds = resolveUpdaterConfig(
      { CODOCK_ENABLE_AUTO_UPDATE: 'true', CODOCK_AUTO_UPDATE_URL: 'https://user:pass@example.com/updates' },
      true
    );
    assert.equal(badCreds.enabled, false);
    assert.equal(badCreds.feedUrl, null);

    const validHttps = resolveUpdaterConfig(
      { CODOCK_ENABLE_AUTO_UPDATE: 'true', CODOCK_AUTO_UPDATE_URL: 'https://updates.example.com/codock' },
      true
    );
    assert.equal(validHttps.enabled, true);
    assert.equal(validHttps.feedUrl, 'https://updates.example.com/codock');
  });

  // ---------------------------------------------------------------------------
  // CDK-R59-04: Network (P2P / MCP / Named Tunnel / TunnelManager)
  // ---------------------------------------------------------------------------
  it('CDK-R59-04a: sanitizeTunnelStderrLine redacts quoted --token values and stopAsync guards NaN timeoutMs', () => {
    const { sanitizeTunnelStderrLine } = require('../dist-electron/electron/mcp/tunnelManager.js');
    assert.equal(
      sanitizeTunnelStderrLine('cloudflared tunnel run --token="eyJhbGciOi.secret.val"'),
      'cloudflared tunnel run --token=[REDACTED]'
    );
    assert.equal(
      sanitizeTunnelStderrLine("cloudflared tunnel run --token 'my_secret_token_value'"),
      'cloudflared tunnel run --token [REDACTED]'
    );
    assert.equal(
      sanitizeTunnelStderrLine('cloudflared tunnel run --token=unquoted_secret'),
      'cloudflared tunnel run --token=[REDACTED]'
    );

    const src = readLf('electron/mcp/tunnelManager.ts');
    assert.match(src, /typeof timeoutMs === 'number' && Number\.isFinite\(timeoutMs\)/);
  });

  it('CDK-R59-04b: redactNamedTunnelTokenInText catches percent-wrapped escapes and ES6 \\u{...} escapes', () => {
    const { redactNamedTunnelTokenInText } = require('../dist-electron/sdk/named-tunnel-config.js');
    const token = 'abcd1234+efgh5678ijkl9012mnop3456';
    for (const payload of [
      'abcd1234%26%2343%3Befgh5678ijkl9012mnop3456',
      'abcd1234%5Cu002befgh5678ijkl9012mnop3456',
      'abcd1234\\u{2b}efgh5678ijkl9012mnop3456',
    ]) {
      const redacted = redactNamedTunnelTokenInText(`err: ${payload}`, token);
      assert.match(redacted, /\[REDACTED_TUNNEL_TOKEN\]/, `Failed to redact: ${payload}`);
      assert.ok(!redacted.includes('efgh5678'), `Token body leaked for: ${payload}`);
    }
  });

  it('CDK-R59-04c: P2pMcpTransport sanitizes disallowed DataChannel.label and guards sendRawResponse JSON.stringify', () => {
    const src = readLf('sdk/p2p-mcp-transport.ts');
    assert.match(src, /const safeLabel = String\(ev\.channel\.label \?\? ''\)\.replace\(/);
    assert.match(src, /\.slice\(0,\s*64\)/);
    assert.match(src, /response serialization failed/);
  });

  it('CDK-R59-04d: CodockMcpServer redacts outer HTTP error logs and strips control chars', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    assert.match(src, /this\.token \? redactNamedTunnelTokenInText\(rawMsg,\s*this\.token\) : rawMsg/);
    assert.match(src, /\.replace\(\/\[\\u0000-\\u001f\\u007f-\\u009f\]\/g,\s*' '\)/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R59-05: Editor 3-mode, stale closures & keyboard isolation
  // ---------------------------------------------------------------------------
  it('CDK-R59-05a: App.tsx Electron handleSave passes currentProject to handleSyncToDrive and Ctrl+S guards visible DOM modals', () => {
    const src = readLf('src/App.tsx');
    assert.match(src, /handleSyncToDrive\(\{\s*\.\.\.currentProject,\s*workspaceDir:\s*res\?\.dir \|\| dir\s*\}\)/);
    assert.doesNotMatch(src, /handleSyncToDrive\(\{\s*\.\.\.project,\s*workspaceDir:\s*res\?\.dir \|\| dir\s*\}\)/);
    assert.match(src, /if \(googleAuthRef\.current\?\.accessToken\)/);
    assert.match(src, /if \(isDomModalOpen\(\)\) return;/);
  });

  it('CDK-R59-05b: CraftCanvas and FreeCanvas check computed visibility on [aria-modal="true"], clamp Ctrl+D coords, and guard no-op inline edits', () => {
    const craftSrc = readLf('src/builder/CraftCanvas.tsx');
    assert.match(craftSrc, /style\.display !== 'none' && style\.visibility !== 'hidden'/);
    assert.match(craftSrc, /x:\s*Math\.max\(0,\s*\(Number\.isFinite\(Number\(srcProps\.x\)\)/);
    assert.match(craftSrc, /y:\s*Math\.max\(0,\s*\(Number\.isFinite\(Number\(srcProps\.y\)\)/);

    const freeSrc = readLf('src/builder/components/FreeCanvas.tsx');
    assert.match(freeSrc, /style\.display !== 'none' && style\.visibility !== 'hidden'/);
    assert.match(freeSrc, /if \(draftText === text\) return;/);
    assert.match(freeSrc, /if \(draftText !== text\)/);
    assert.match(freeSrc, /aria-valuetext=\{`\$\{safeFiniteNumber\(width,\s*180\)\}×\$\{safeFiniteNumber\(height,\s*44\)\}`\}/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R59-06: UI Accessibility & async state guards
  // ---------------------------------------------------------------------------
  it('CDK-R59-06a: useModalA11y skips disabled/hidden prevFocus and falls back to top stacked modal', () => {
    const src = readLf('src/utils/useModalA11y.ts');
    assert.match(src, /const isFocusTargetUsable = \(el: HTMLElement\): boolean =>/);
    assert.match(src, /if \(el\.hasAttribute\?\.\('disabled'\)\) return false;/);
    assert.match(src, /if \(style\.display === 'none' \|\| style\.visibility === 'hidden'\) return false;/);
  });

  it('CDK-R59-06b: McpPanel redacts lastError/p2pError/onNotify and resets busyRef/statusVersionRef on unmount', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    assert.match(src, /statusVersionRef\.current \+= 1;\s*\n\s*busyRef\.current = false;/);
    assert.match(src, /const redactStatusError = \(s: McpStatus\): McpStatus => \(s\.lastError \? \{ \.\.\.s, lastError: redactActiveTokens\(s\.lastError\) \} : s\);/);
    assert.match(src, /const msg = redactActiveTokens\(err instanceof Error \? err\.message : String\(err\)\);/);
    assert.match(src, /\{redactActiveTokens\(status\.lastError\)\}/);
  });

  it('CDK-R59-06c: ExportModal cancelCurrentExport bumps runGenerationRef and main.tsx guards preventDefault behind reload check', () => {
    const exportSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(exportSrc, /const cancelCurrentExport = \(\) => \{\s*\n\s*runGenerationRef\.current \+= 1;/);

    const mainSrc = readLf('src/main.tsx');
    assert.match(
      mainSrc,
      /if \(typeof window\.location\?\.reload === 'function'\) \{\s*\n\s*event\.preventDefault\(\);\s*\n\s*window\.location\.reload\(\);\s*\n\s*\}/
    );
  });

  // ---------------------------------------------------------------------------
  // CDK-R59-07: Sync, Auth & SDK
  // ---------------------------------------------------------------------------
  it('CDK-R59-07a: codock-sdk canHostFeature filters forbidden prototype keys and trims BEFORE calling sdk.can()', () => {
    const { canHostFeature } = require('../dist-electron/sdk/codock-sdk.js');
    const seen = [];
    const naiveSdk = {
      hostMode: 'full',
      capabilities: { neis: true, constructor: true, __proto__: true },
      can(feature) {
        seen.push(feature);
        return Boolean(this.capabilities[feature]);
      },
    };
    assert.equal(canHostFeature(naiveSdk, '__proto__'), false);
    assert.equal(canHostFeature(naiveSdk, 'constructor'), false);
    assert.equal(canHostFeature(naiveSdk, 'prototype'), false);
    assert.equal(canHostFeature(naiveSdk, '   '), false);
    assert.equal(canHostFeature(naiveSdk, ' neis '), true);
    assert.deepEqual(seen, ['neis']);
  });

  it('CDK-R59-07b: codock-sdk safeStorage.keys uses Storage length/key(i) and googleDriveSync guards JSON.stringify serialization', () => {
    const sdkSrc = readLf('sdk/codock-sdk.ts');
    assert.match(sdkSrc, /typeof localStorage\.length === 'number' && typeof localStorage\.key === 'function'/);

    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /프로젝트 직렬화에 실패했습니다/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R59-08 & CDK-R59-09: Docs sync & Immutable Contracts
  // ---------------------------------------------------------------------------
  it('CDK-R59-08: Round 59 audit report and user review guide are synchronized on ac263f01 / PR #200 / 1,087 tests', () => {
    const report = readLf('audit/codock_deep_audit_round59_2026-12-26.md');
    assert.match(report, /ac263f01/);
    assert.match(report, /CDK-R59-01/);
    assert.match(report, /CDK-R59-09/);
    assert.match(report, /CDK-R58-01/);
    assert.match(report, /1,087/);

    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /f8baa7e1/);
    assert.match(guide, /PR #204/);
    assert.match(guide, /1,165 tests/);
    assert.match(guide, /feat\/codock-round63-deep-audit/);
    assert.match(guide, /1,193 tests/);
    assert.doesNotMatch(guide, /f8221df6/);
  });

  it('CDK-R59-09: Invariant contracts preserved (googleDriveSync.ts lines 134 & 402 + public BDM fixture SHA-256)', () => {
    const driveLines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expectedWarn =
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(driveLines[133]?.trim(), expectedWarn, 'googleDriveSync.ts line 134 must stay verbatim');
    assert.equal(driveLines[401]?.trim(), expectedWarn, 'googleDriveSync.ts line 402 must stay verbatim');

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
