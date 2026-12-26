import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  const buf = fs.readFileSync(path.join(ROOT, relPath));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('Codock Round 58 Deep Cross-Audit Regressions (CDK-R58-01..09)', () => {
  // ── CDK-R58-01: Build Determinism & CI Hygiene ──
  it('CDK-R58-01a: pack-self-bdm.mjs uses fixed ZIP timestamps and deterministic entry sorting', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.match(src, /FIXED_ZIP_DATE\s*=\s*new Date\('1980-01-01T00:00:00\.000Z'\)/);
    assert.match(src, /zip\.file\('manifest\.json',\s*manifestJson,\s*\{\s*date:\s*FIXED_ZIP_DATE\s*\}\)/);
    assert.match(src, /zip\.file\('index\.html',\s*htmlBuffer,\s*\{\s*date:\s*FIXED_ZIP_DATE\s*\}\)/);
    assert.match(src, /fs\.readdirSync\(blocklyMediaDir\)\.sort\([\s\S]{0,120}codeUnitCompare/);
  });

  it('CDK-R58-01b: build-flutter-local.mjs bounds vswhere timeout, handles error/signal exit codes, and guards direct execution', () => {
    const src = readLf('scripts/build-flutter-local.mjs');
    assert.match(src, /vswhere[\s\S]{0,260}timeout:\s*10000/);
    assert.match(src, /if\s*\(res\.error\)/);
    assert.match(src, /if\s*\(res\.signal\)[\s\S]{0,160}128\s*\+\s*sigNum/);
    assert.match(src, /isDirectExecution[\s\S]{0,160}pathToFileURL/);
  });

  it('CDK-R58-01c: .github/workflows/build.yml uses curl --retry/--max-time and build-macos if-no-files-found: error', () => {
    const yml = readLf('.github/workflows/build.yml');
    const retryMetaMatches = yml.match(/curl -fsSL --retry 3 --retry-delay 2 --max-time 60/g) || [];
    const retryBinMatches = yml.match(/curl -fsSL --retry 3 --retry-delay 2 --max-time 180/g) || [];
    assert.equal(retryMetaMatches.length, 2, 'desktop and macOS cloudflared metadata curl must use retry & timeout');
    assert.equal(retryBinMatches.length, 2, 'desktop and macOS cloudflared binary curl must use retry & timeout');
    const macIdx = yml.indexOf('  build-macos:');
    const relIdx = yml.indexOf('  release:');
    assert.ok(macIdx > 0 && relIdx > macIdx);
    const macBlock = yml.slice(macIdx, relIdx);
    assert.match(macBlock, /if-no-files-found:\s*error/);
  });

  // ── CDK-R58-02: Core Security (SVG href, ir-core parity, foldSingleLineTemplates) ──
  it('CDK-R58-02a: isSafeAssetDataUri blocks control-char obfuscated SVG <a> href and non-raster data: URIs', () => {
    const { isSafeAssetDataUri } = require('../dist-electron/sdk/asset-utils.js');
    const tabHttp = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><a href="ht\ttps://evil.com">x</a></svg>');
    const nlFile = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><a href="fi\nle:///etc/passwd">x</a></svg>');
    const dataHtml = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><a href="data:text/html,<script>alert(1)</script>">x</a></svg>');
    const safeLocal = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><a href="#section-1">ok</a></svg>');
    assert.equal(isSafeAssetDataUri(tabHttp), false, 'tab-obfuscated https href must be blocked');
    assert.equal(isSafeAssetDataUri(nlFile), false, 'newline-obfuscated file href must be blocked');
    assert.equal(isSafeAssetDataUri(dataHtml), false, 'non-raster data: href must be blocked');
    assert.equal(isSafeAssetDataUri(safeLocal), true, 'safe local fragment #section-1 must remain allowed');
  });

  it('CDK-R58-02b: ir-core.ts rejects control chars in image/bg URLs and aligns SVG/CSS decoders with asset-utils.ts', () => {
    const { formatBgImageCss } = require('../dist-electron/sdk/ir-core.js');
    assert.equal(formatBgImageCss('https://example.com\n/img.png'), '', 'embedded newline in bg URL must be rejected');
    assert.equal(formatBgImageCss('ftp://example.com/a.png'), '', 'ftp: scheme must be blocked');
    assert.equal(formatBgImageCss('chrome://settings/icon.png'), '', 'chrome: scheme must be blocked');
    assert.ok(formatBgImageCss('https://example.com/ok.png').includes("url('https://example.com/ok.png')"));

    const irSrc = readLf('sdk/ir-core.ts');
    assert.match(irSrc, /cp < 0xd800 \|\| cp > 0xdfff/);
    assert.match(irSrc, /decodeCssSinglePass\(entSvg\)\.replace\(\/\\\\u0000\+\/g,\s*''\)/);
    assert.match(irSrc, /\(\?:\^\|\[(?:\^a-z0-9-)\]\)\(\?:-?\[a-z\]\{1,16\}-\)\?image-set/i);
  });

  it('CDK-R58-02c: foldSingleLineTemplates handles escaped backticks and nested braces in linear time', () => {
    const { normalizeCodeForSecurityScan } = require('../dist-electron/sdk/bdm-manifest.js');
    const escapedBacktickSample = "const x = `\\`${'no'}${'de'}`;";
    const folded1 = normalizeCodeForSecurityScan(escapedBacktickSample);
    assert.ok(folded1.includes('node'), `Expected escaped backtick template to fold 'node', got: ${folded1}`);

    const nestedBraceSample = "const y = `${\"}\"} ${'no'}${'de'}`;";
    const folded2 = normalizeCodeForSecurityScan(nestedBraceSample);
    assert.ok(folded2.includes('node'), `Expected nested brace template to fold 'node', got: ${folded2}`);

    const t0 = performance.now();
    const adv = '`' + '${'.repeat(4000) + '`';
    normalizeCodeForSecurityScan(adv);
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 1000, `Expected linear-time folding (<1000ms), took ${elapsedMs.toFixed(1)}ms`);
  });

  // ── CDK-R58-03: Electron Process Tree, Standalone App & Download Safety ──
  it('CDK-R58-03a: terminateProcessTree refuses pid <= 1 and process.pid without calling process.kill(-1)', () => {
    const { terminateProcessTree } = require('../dist-electron/electron/securityGuards.js');
    const origKill = process.kill;
    const groupKillPids = [];
    process.kill = (pid, sig) => {
      groupKillPids.push({ pid, sig });
      return true;
    };
    try {
      for (const badPid of [1, 0, -5, process.pid]) {
        const fakeChild = {
          pid: badPid,
          exitCode: null,
          signalCode: null,
          kill: () => true,
          once: () => {},
        };
        terminateProcessTree(fakeChild, 50);
      }
    } finally {
      process.kill = origKill;
    }
    assert.equal(groupKillPids.length, 0, `process.kill must never be called for invalid/init/self PIDs: ${JSON.stringify(groupKillPids)}`);
  });

  it('CDK-R58-03b: isFileUrlWithinDir honors explicit win32 platform parameter across OSes', () => {
    const { isFileUrlWithinDir } = require('../dist-electron/electron/securityGuards.js');
    assert.equal(isFileUrlWithinDir('file:///C:/Users/app/index.html', 'C:\\Users\\app', 'win32'), true);
    assert.equal(isFileUrlWithinDir('file:///C:/Users/app-evil/index.html', 'C:\\Users\\app', 'win32'), false);
    assert.equal(isFileUrlWithinDir('file://evil/share/index.html', 'C:\\Users\\app', 'win32'), false);
  });

  it('CDK-R58-03c: electronExporter.ts hardens standalone main.js (0o600, non-EEXIST cleanup, openExternal catch, toast sanitize, safePath, no-follow rollback)', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /fs\.writeFileSync\(tmpPath,\s*data,\s*\{\s*encoding:\s*'utf8',\s*flag:\s*'wx',\s*mode:\s*0o600\s*\}\)/);
    assert.match(src, /else if\s*\(code\s*&&\s*code\s*!==\s*'EEXIST'\)/);
    assert.match(src, /shell\.openExternal\(new URL\(String\(url\)\)\.href\)\.catch\(\(\)\s*=>\s*\{\}\)/);
    assert.match(src, /safeLevel\s*=\s*String\(level \?\? 'info'\)/);
    assert.match(src, /targetPresentNoFollow/);
  });

  it('CDK-R58-03d: electron/main.ts claimMainDownloadPath uses crypto.randomBytes, fails closed on exhaustion, and checks lstatSync before unlink', () => {
    const src = readLf('electron/main.ts');
    assert.match(src, /crypto\.randomBytes\(6\)\.toString\('hex'\)/);
    assert.match(src, /Could not allocate unique download path after 16 attempts/);
    assert.match(src, /if \(fs\.lstatSync\(savePath\)\.isFile\(\)\) fs\.unlinkSync\(savePath\);/);
  });

  // ── CDK-R58-04: Network (P2P / MCP / Named Tunnel) ──
  it('CDK-R58-04a: p2p-mcp-transport.ts prevents unhandled late handler rejections and detaches previous DataChannel handlers', () => {
    const src = readLf('sdk/p2p-mcp-transport.ts');
    assert.match(src, /handlerPromise\.catch\(\(\)\s*=>\s*\{\}\);/);
    assert.match(src, /if\s*\(this\.dc && this\.dc !== channel\)[\s\S]{0,180}this\.dc\.onmessage = null;/);
  });

  it('CDK-R58-04b: validateNamedTunnelConfig rejects non-enumerable __proto__ and prototype-method own keys', () => {
    const { validateNamedTunnelConfig } = require('../dist-electron/sdk/named-tunnel-config.js');
    const nonEnumProto = { hostname: 'mcp.example.com', token: 'a'.repeat(48) };
    Object.defineProperty(nonEnumProto, '__proto__', { value: { polluted: true }, enumerable: false });
    assert.equal(validateNamedTunnelConfig(nonEnumProto).ok, false);

    const ownToString = { hostname: 'mcp.example.com', token: 'a'.repeat(48), toString: 'evil' };
    assert.equal(validateNamedTunnelConfig(ownToString).ok, false);

    const ownHasOwn = { hostname: 'mcp.example.com', token: 'a'.repeat(48), hasOwnProperty: 'evil' };
    assert.equal(validateNamedTunnelConfig(ownHasOwn).ok, false);

    const valid = { hostname: 'mcp.example.com', token: 'a'.repeat(48) };
    assert.equal(validateNamedTunnelConfig(valid).ok, true);
  });

  it('CDK-R58-04c: mcpServer.ts captures per-request authToken, enforces safe integer JSON-RPC id, and sanitizes export errors', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    assert.match(src, /const authToken = this\.token;/);
    assert.match(src, /Number\.isSafeInteger\(rpc\.id\)/);
    assert.match(src, /redactNamedTunnelTokenInText\(msg,\s*authToken\)/);
    assert.match(src, /const safeKind = String\(rawKind\)\.replace\(/);
    assert.match(src, /const safeInvalid = invalid/);
  });

  it('CDK-R58-04d: sanitizeTunnelStderrLine redacts wss/fragment/--token/JWT and tunnelManager guards pid > 1', () => {
    const { sanitizeTunnelStderrLine } = require('../dist-electron/electron/mcp/tunnelManager.js');
    const sample = 'ERR wss://user:pass@relay.example.com/ws?secret=1#frag --token mySecretToken123 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
    const masked = sanitizeTunnelStderrLine(sample);
    assert.ok(!masked.includes('user:pass'), 'wss userinfo must be redacted');
    assert.ok(!masked.includes('secret=1'), 'wss query must be redacted');
    assert.ok(!masked.includes('#frag'), 'URL fragment must be redacted');
    assert.ok(!masked.includes('mySecretToken123'), '--token value must be redacted');
    assert.ok(!masked.includes('eyJhbGciOiJIUzI1NiJ9'), 'JWT must be redacted');

    const src = readLf('electron/mcp/tunnelManager.ts');
    assert.match(src, /procToWait\.pid > 1 && procToWait\.pid !== process\.pid/);
  });

  // ── CDK-R58-05: Editor 3-Mode, Shortcuts & Focus Isolation ──
  it('CDK-R58-05a: App.tsx detects visible child aria-modal dialogs, uses latestProjectRef in handleSave, and removes hardcoded OS aria-labels', () => {
    const src = readLf('src/App.tsx');
    assert.match(src, /hasVisibleDomModal/);
    assert.match(src, /const currentProject = latestProjectRef\.current;/);
    assert.match(src, /if\s*\(screen === 'studio' && !driveConflict && !pendingDraftOverwrite\)/);
    assert.match(src, /title=\{`커맨드 팔레트 \(\$\{getCommandPaletteShortcutTooltip\(isMac\)\}\)`\}/);
    assert.match(src, /title=\{`AI · MCP 패널 토글 \(\$\{formatModShortcut\('B', isMac\)\}\)`\}/);
  });

  it('CDK-R58-05b: CraftCanvas and FreeCanvas ignore keyboard events originating from .codock-blockly-shell', () => {
    const craftSrc = readLf('src/builder/CraftCanvas.tsx');
    const freeSrc = readLf('src/builder/components/FreeCanvas.tsx');
    assert.match(craftSrc, /\.closest\?\.\('\.codock-blockly-shell'\)/);
    assert.match(freeSrc, /\.codock-blockly-shell/);
  });

  it('CDK-R58-05c: CodeEditor.tsx guards ui.json handleChange with normalizeLineEndings no-op check', () => {
    const src = readLf('src/editor/CodeEditor.tsx');
    assert.match(src, /if\s*\(normalizeLineEndings\(next\)\s*===\s*normalizeLineEndings\(uiJson\)\)/);
  });

  // ── CDK-R58-06: UI A11y & State Guards ──
  it('CDK-R58-06a: main.tsx aborts vite:preloadError reload when window.sessionStorage is undefined/null', () => {
    const src = readLf('src/main.tsx');
    assert.match(src, /const storage = window\.sessionStorage;\s*if \(!storage\) \{\s*return;\s*\}/);
  });

  it('CDK-R58-06b: useModalA11y calls stopImmediatePropagation on Escape and excludes document.body from prevFocus restoration', () => {
    const src = readLf('src/utils/useModalA11y.ts');
    assert.match(src, /e\.stopImmediatePropagation\?\.\(\);/);
    assert.match(src, /prevFocus !== document\.body && !prevFocus\.closest\?\.\('\[inert\], \[aria-hidden="true"\]'\)/);
    assert.match(src, /const firstFocusable = getVisibleFocusables\(fallbackTop\)\[0\];/);
  });

  it('CDK-R58-06c: McpPanel gates toggleServer finally & redacts P2P catch errors; App.tsx exposes aria-expanded & aria-describedby', () => {
    const mcpSrc = readLf('src/panels/McpPanel.tsx');
    assert.match(mcpSrc, /if\s*\(statusVersionRef\.current === actionVersion\)\s*\{\s*busyRef\.current = false;/);
    assert.match(mcpSrc, /const msg = redactActiveTokens\(err instanceof Error \? err\.message : String\(err\)\);/);

    const appSrc = readLf('src/App.tsx');
    const expandedMatches = appSrc.match(/aria-expanded=\{aiDockOpen\}/g) || [];
    assert.ok(expandedMatches.length >= 2, 'Both topbar and activity bar AI dock buttons must expose aria-expanded={aiDockOpen}');
    assert.match(appSrc, /aria-describedby="draft-overwrite-desc"/);
  });

  // ── CDK-R58-07: Sync, Auth & SDK ──
  it('CDK-R58-07a: codock-sdk canHostFeature trims feature names and blocks forbidden prototype keys', () => {
    const { canHostFeature } = require('../dist-electron/sdk/codock-sdk.js');
    const objSdk = { capabilities: JSON.parse('{"__proto__":true,"storage":true}') };
    assert.equal(canHostFeature(objSdk, '__proto__'), false);
    assert.equal(canHostFeature(objSdk, 'constructor'), false);
    assert.equal(canHostFeature(objSdk, '  storage  '), true);

    const arrSdk = { capabilities: ['  storage  '] };
    assert.equal(canHostFeature(arrSdk, '  storage  '), true);
    assert.equal(canHostFeature(arrSdk, '__proto__'), false);
  });

  it('CDK-R58-07b: codock-sdk safeStorage prioritizes memStorage on quota fallback and merges keys()', () => {
    const src = readLf('sdk/codock-sdk.ts');
    assert.match(src, /if\s*\(memStorage\.has\(key\)\)\s*\{\s*return memStorage\.get\(key\) \?\? null;\s*\}/);
    assert.match(src, /localStorage\.setItem\(key,\s*value\);\s*memStorage\.delete\(key\);/);
    assert.match(src, /const merged = new Set<string>\(memStorage\.keys\(\)\);/);
  });

  it('CDK-R58-07c: googleDriveSync clears legacy auth keys on empty accessToken JSON without shifting lines 134/402', () => {
    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /\} else \{ clearGoogleAuth\(\); return null; \}/);
  });

  // ── CDK-R58-08: Documentation & Review Guide Synchronization ──
  it('CDK-R58-08: Round 58 audit report and review guide align on base commit, R57 cross-audit, and 1,061 tests', () => {
    const report = readLf('audit/codock_deep_audit_round58_2026-12-26.md');
    assert.match(report, /f8221df6/);
    assert.match(report, /CDK-R58-01/);
    assert.match(report, /CDK-R58-09/);
    assert.match(report, /CDK-R57-01/);
    assert.match(report, /1,061/);

    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /1,306 tests/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
    assert.match(guide, /1,336 tests/);
    assert.doesNotMatch(guide, /04c6427b/);
  });

  // ── CDK-R58-09: Invariant Contracts (Drive 134/402 & Fixture SHA-256) ──
  it('CDK-R58-09: preserves CDK-R37-03 Drive warning at exact lines 134 & 402 and public BDM fixture SHA-256 hashes', () => {
    const driveLines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expectedWarn = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(driveLines[133]?.trim(), expectedWarn, 'Line 134 of googleDriveSync.ts must remain verbatim');
    assert.equal(driveLines[401]?.trim(), expectedWarn, 'Line 402 of googleDriveSync.ts must remain verbatim');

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
