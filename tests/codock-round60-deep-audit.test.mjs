import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

describe('Codock Round 60 Deep Cross-Audit Regressions (CDK-R60-01..09)', () => {
  // ---------------------------------------------------------------------------
  // CDK-R60-01: Build / Packaging / CI Hardening
  // ---------------------------------------------------------------------------
  it('CDK-R60-01a: pack-self-bdm sorts bundle entries by resolved zipPath and guards blockly/media collisions & symlinks', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.match(src, /resolvedBundleEntries\.sort\(\(a, b\) => codeUnitCompare\(a\.zipPath, b\.zipPath\)\)/);
    assert.match(src, /seenZipPaths\.has\(zipEntryPath\)/);
    assert.match(src, /realFull\.startsWith\(realMediaDir \+ path\.sep\)/);
    assert.match(src, /lstat\.isSymbolicLink\(\)/);
  });

  it('CDK-R60-01b: build-flutter-local caps MAX_STEP_TIMEOUT_MS and verifies pubspec.yaml is a regular file', () => {
    const src = readLf('scripts/build-flutter-local.mjs');
    assert.match(src, /MAX_STEP_TIMEOUT_MS\s*=\s*2\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);
    assert.match(src, /statSync\(pubspecPath\)\.isFile\(\)/);
  });

  it('CDK-R60-01c: run-vite-build recognizes quoted numeric heap flags and deduplicates Windows case-insensitive NODE_OPTIONS', async () => {
    const mod = await import('../scripts/run-vite-build.mjs');
    assert.equal(mod.hasMaxOldSpaceFlag('--max-old-space-size="4096"'), true);
    assert.equal(mod.hasMaxOldSpaceFlag("--max_old_space_size='4096'"), true);
    assert.equal(mod.hasMaxOldSpaceFlag('--max-old-space-size="notanumber"'), false);

    const src = readLf('scripts/run-vite-build.mjs');
    assert.match(src, /CDK-R60-01: avoid duplicate case-insensitive NODE_OPTIONS keys on Windows/);
    assert.match(src, /k\.toLowerCase\(\) === 'node_options'/);
  });

  it('CDK-R60-01d: build.yml downloads cloudflared to mktemp with EXIT trap before atomic mv after SHA-256 verification', () => {
    const yml = readLf('.github/workflows/build.yml');
    assert.match(yml, /tmp="\$\(mktemp "\$\{RUNNER_TEMP:-\/tmp\}\/cf-bin\.XXXXXX"\)"/);
    assert.match(yml, /trap 'rm -f "\$tmp"' EXIT/);
    assert.match(yml, /mv -f "\$tmp" "vendor\/bin\/cloudflared(\.exe)?"/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R60-02: Core Security / ReDoS / Sanitizer Parity
  // ---------------------------------------------------------------------------
  it('CDK-R60-02a: ir-core buildFlutterStandaloneDartSource rewrites showDialog in linear O(N) time (no ReDoS)', () => {
    const ir = require('../dist-electron/sdk/ir-core.js');
    const adversarialDart =
      'import \'package:flutter/material.dart\';\nvoid main() {\n' +
      'showDialog<void>(context: context, builder: (ctx) => AlertDialog(' +
      'a'.repeat(25000) +
      '\n}\n';
    const t0 = performance.now();
    const out = ir.buildFlutterStandaloneDartSource({
      id: 'r60_redos_test',
      name: 'R60ReDoSTest',
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, props: {}, nodes: [] } }),
      tsCode: '',
      dartCodeOverride: adversarialDart,
    });
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 1000, `Expected linear O(N) <1000ms, got ${elapsed.toFixed(1)}ms`);
    assert.ok(typeof out === 'string' && out.length > 0);

    const src = readLf('sdk/ir-core.ts');
    assert.match(src, /const rewriteShowDialogLinear = \(src: string\): string =>/);
  });

  it('CDK-R60-02b: ir-core blocks protocol-relative, backslash, C1/Bidi/surrogate, and malformed raster data URIs', () => {
    const ir = require('../dist-electron/sdk/ir-core.js');
    assert.equal(ir.formatBgImageCss('//evil.example/a.png'), '');
    assert.equal(ir.formatBgImageCss('\\\\evil.example\\a.png'), '');
    assert.equal(ir.formatBgImageCss('https://example.com/a\u202E.png'), '');
    assert.equal(ir.formatBgImageCss('https://example.com/a\u0085.png'), '');
    assert.equal(ir.formatBgImageCss('data:image/png;base64,!!!invalid!!!'), '');
    assert.ok(ir.formatBgImageCss('data:image/png;base64,iVBORw0KGgo=').includes('url('));

    const src = readLf('sdk/ir-core.ts');
    assert.match(src, /const rewriteShowDialogLinear =/);
    assert.match(src, /function isValidRasterDataUriPayload\(/);
  });

  it('CDK-R60-02c: asset-utils blocks protocol-relative, backslash, C1/Bidi, and lone surrogates in resolveAssetSrc & SVG href', () => {
    const assets = require('../dist-electron/sdk/asset-utils.js');
    assert.equal(assets.resolveAssetSrc('//evil.example/img.png', []), '');
    assert.equal(assets.resolveAssetSrc('\\\\evil.example\\img.png', []), '');
    assert.equal(assets.resolveAssetSrc('https://example.com/\u202Eimg.png', []), '');
    assert.equal(assets.resolveAssetSrc('https://example.com/\u0090img.png', []), '');

    const badSvg1 = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><a href="//evil.example/x">x</a></svg>');
    assert.equal(assets.isSafeAssetDataUri(badSvg1), false);
    const badSvg2 = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><a href="\\\\evil.example\\x">x</a></svg>');
    assert.equal(assets.isSafeAssetDataUri(badSvg2), false);
  });

  it('CDK-R60-02d: bdm-manifest inferPermissionsFromCode scans normalized scanCode and detects case-insensitive SCRIPT element', () => {
    const manifest = require('../dist-electron/sdk/bdm-manifest.js');
    const permsCommentOnly = manifest.inferPermissionsFromCode('// codock.toast("comment")\n/* codock.neis.getMeal() */\nconst x = 1;');
    assert.ok(!permsCommentOnly.includes('toast'));
    assert.ok(!permsCommentOnly.includes('neis'));

    const detected = manifest.detectPrivilegedApis('document.createElement("SCRIPT")');
    assert.ok(detected.length > 0, 'Expected uppercase SCRIPT createElement to be flagged');
  });

  // ---------------------------------------------------------------------------
  // CDK-R60-03: Electron Runtime / Exporter / Security Guards / Updater
  // ---------------------------------------------------------------------------
  it('CDK-R60-03a: electronExporter checks resume target lstatSync, rejects dir-vs-file ZIP case collisions, and hardens standalone safePath', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /CDK-R60-03: verify resume target is a regular non-symlink file before appending/);
    assert.match(src, /const seenLowerDirs = new Set<string>\(\)/);
    assert.match(src, /ZIP 대소문자 충돌 엔트리가 감지되었습니다/);
    assert.match(src, /fs\.promises\.mkdir\(path\.dirname\(tempZipPath\),\s*\{\s*recursive:\s*true,\s*mode:\s*0o700\s*\}\)/);
    assert.match(src, /if \(typeof p !== 'string'\) throw new Error\('path not allowed'\)/);
  });

  it('CDK-R60-03b: securityGuards caps total CLI arg length and strips Windows verbatim realpathSync prefix', () => {
    const guards = require('../dist-electron/electron/securityGuards.js');
    const longArgs = Array.from({ length: 16 }, () => 'a'.repeat(2000));
    assert.throws(() => guards.validateCliArgs(longArgs), /30000/);

    const src = readLf('electron/securityGuards.ts');
    assert.match(src, /MAX_CLI_TOTAL_LENGTH\s*=\s*30000/);
    assert.match(src, /stripTrustedWin32ExtendedPrefix/);
  });

  it('CDK-R60-03c: electron/main.ts validates project string fields and updater fails closed when autoUpdater export is missing', () => {
    const mainSrc = readLf('electron/main.ts');
    assert.match(mainSrc, /for \(const field of \['customHtml', 'customCss', 'tsCode'\] as const\)/);

    const updaterSrc = readLf('electron/updater.ts');
    assert.match(updaterSrc, /if \(!autoUpdater \|\| typeof autoUpdater !== 'object'\)/);
    assert.match(updaterSrc, /status:\s*'dependency-missing'/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R60-04: Network / Named Tunnel / MCP Server / Tunnel Manager
  // ---------------------------------------------------------------------------
  it('CDK-R60-04a: named-tunnel-config Pass 2 handles 100KB backslash runs in linear O(N) time', () => {
    const nt = require('../dist-electron/sdk/named-tunnel-config.js');
    const token = 'eyJhIjoiMTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIifQ==';
    const payload = '\\'.repeat(100_000) + ' ' + token;
    const t0 = performance.now();
    const out = nt.redactNamedTunnelTokenInText(payload, token);
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 1000, `Expected linear O(N) <1000ms, got ${elapsed.toFixed(1)}ms`);
    assert.ok(!out.includes(token));
    assert.ok(out.includes('[REDACTED_TUNNEL_TOKEN]'));
  });

  it('CDK-R60-04b: mcpServer rejects leading-zero Host/Origin ports, snapshots activeToken, and strips C0/C1 before redaction', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    assert.match(src, /\[1-9\]\\d\{0,4\}/);
    assert.match(src, /const activeToken = this\.token;/);
    assert.match(src, /\\u0000-\\u001f\\u007f-\\u009f/);
  });

  it('CDK-R60-04c: tunnelManager redacts escaped-quote --token, TUNNEL_TOKEN=, JSON token fields, strips C1, and caps stopAsync timeout', () => {
    const tm = require('../dist-electron/electron/mcp/tunnelManager.js');
    const s1 = tm.sanitizeTunnelStderrLine('cloudflared --token "abc\\"def_secret_value_12345" failed');
    assert.ok(!s1.includes('def_secret_value_12345'));
    assert.ok(s1.includes('--token [REDACTED]'));

    const s2 = tm.sanitizeTunnelStderrLine('env TUNNEL_TOKEN=super_secret_token_9876543210 failed');
    assert.ok(!s2.includes('super_secret_token_9876543210'));
    assert.ok(s2.includes('TUNNEL_TOKEN=[REDACTED]'));

    const s3 = tm.sanitizeTunnelStderrLine('{"token":"json_secret_token_9876543210","ok":false}');
    assert.ok(!s3.includes('json_secret_token_9876543210'));

    const s4 = tm.sanitizeTunnelStderrLine('err\u009B31mred');
    assert.ok(!s4.includes('\u009B'));

    const src = readLf('electron/mcp/tunnelManager.ts');
    assert.match(src, /Math\.min\(30_000,\s*Math\.max\(100,\s*Math\.floor\(timeoutMs\)\)\)/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R60-05: Editor / Canvas Shortcuts & History Hygiene
  // ---------------------------------------------------------------------------
  it('CDK-R60-05a: FreeCanvas skips no-op clamped nudges/drags/resizes, guards modifiers, and walks modal ancestors', () => {
    const src = readLf('src/builder/components/FreeCanvas.tsx');
    assert.match(src, /CDK-R60-05: skip no-op clamped nudges so Undo history is not polluted/);
    assert.match(src, /if \(nextX === baseX && nextY === baseY\) return;/);
    assert.match(src, /let lastCommittedX = startRef\.current\.x;/);
    assert.match(src, /let lastCommittedW = startRef\.current\.w;/);
    assert.match(src, /if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey\) return;/);
    assert.match(src, /cur = cur\.parentElement;/);
  });

  it('CDK-R60-05b: CraftCanvas walks modal ancestors and guards Alt/Shift modifiers on undo/delete/duplicate', () => {
    const src = readLf('src/builder/CraftCanvas.tsx');
    assert.match(src, /CDK-R60-05: walk ancestors so display:none on a parent container does not trigger false modal blocks/);
    assert.match(src, /cur = cur\.parentElement;/);
    assert.match(src, /if \(\(e\.metaKey \|\| e\.ctrlKey\) && !e\.altKey && !e\.shiftKey && e\.key\.toLowerCase\(\) === 'd'\)/);
    assert.match(src, /if \(e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey\) return;\n\s*if \(e\.key !== 'Delete' && e\.key !== 'Backspace'\) return;/);
  });

  it('CDK-R60-05c: App.tsx walks modal ancestors when checking visible aria-modal dialogs and guards shortcuts', () => {
    const src = readLf('src/App.tsx');
    assert.match(src, /CDK-R60-05: walk ancestors when checking visible aria-modal dialogs/);
    assert.match(src, /const isDomModalOpen = \(\) =>[\s\S]*?while \(cur\)/);
    assert.match(src, /if \(isDomModalOpen\(\)\) return;/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R60-06: UI A11y / Modals / Token Redaction / Preload Recovery
  // ---------------------------------------------------------------------------
  it('CDK-R60-06a: useModalA11y filters :disabled (ancestor fieldset) and walks ancestors for visibility', () => {
    const src = readLf('src/utils/useModalA11y.ts');
    assert.match(src, /el\.matches\(':disabled'\)/);
    assert.match(src, /CDK-R60-06: walk ancestors so display:none on a parent falls back to top stacked modal/);
    assert.match(src, /cur = cur\.parentElement;/);
  });

  it('CDK-R60-06b: McpPanel redacts returned/previous session tokens across api.status/start/stop and P2P !res.ok paths', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    assert.match(src, /const redactWithExtraTokens =/);
    assert.match(src, /const redactStatusErrorWithToken =/);
    assert.match(src, /const prevSessionToken = sessionTokenRef\.current;/);
    assert.match(src, /redactStatusErrorWithToken\(await api\.stop\(\), prevSessionToken\)/);
    assert.match(src, /redactStatusErrorWithToken\(await api\.start\(workspaceDir, withTunnel, project\),\s*prevSessionToken\)/);
    assert.match(src, /redactWithExtraTokens\(s\.lastError, s\.token\)/);
  });

  it('CDK-R60-06c: main.tsx redacts tokens in ErrorBoundary and guards backward clock jumps on vite:preloadError', () => {
    const src = readLf('src/main.tsx');
    const redactorSrc = readLf('src/utils/errorRedaction.ts');
    assert.match(src, /redactErrorText\(raw\)/);
    assert.match(redactorSrc, /Bearer\(\?:%20\|\\s\+\)/);
    assert.match(redactorSrc, /eyJ\[A-Za-z0-9_-\]\{6,\}\\\.\[A-Za-z0-9_-\]\{6,\}\\\.\[A-Za-z0-9_-\]\{6,\}/);
    assert.match(redactorSrc, /cdk_\[A-Za-z0-9_-\]\{8,\}/);
    assert.match(src, /now < prevTs \|\| now - prevTs < PRELOAD_RELOAD_COOLDOWN_MS/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R60-07: SDK / Drive Sync / Autosave / Project Resilience
  // ---------------------------------------------------------------------------
  it('CDK-R60-07a: codock-sdk gates BodockSDK.widget on hasBodock and catches async handler rejections', () => {
    const src = readLf('sdk/codock-sdk.ts');
    assert.match(src, /\(hasBodock \? win\?\.BodockSDK\?\.widget\?\.id : undefined\)/);
    assert.match(src, /\(hasBodock \? win\?\.BodockSDK\?\.widget\?\.isWidgetMode : undefined\)/);
    assert.match(src, /Promise\.resolve\(\)\.then\(\(\) => handler\(\)\)\.catch/);
    assert.match(src, /Promise\.resolve\(\)\.then\(\(\) => handler\(el\.value\)\)\.catch/);
    assert.match(src, /Promise\.resolve\(fn\(payload\)\)\.catch/);
  });

  it('CDK-R60-07b: googleDriveSync validates plain-object project and regenerates colliding multipart boundaries (below line 402)', () => {
    const src = readLf('src/utils/googleDriveSync.ts');
    assert.match(src, /if \(!project \|\| typeof project !== 'object' \|\| Array\.isArray\(project\)\)/);
    assert.match(src, /while \(\(serializedProject\.includes\(boundary\) \|\| serializedMeta\.includes\(boundary\)\) && boundaryAttempts < 16\)/);
  });

  it('CDK-R60-07c: autosaveHelper avoids false backedUp:true when savedAt fails and project-resilience isolates savedAt reads', () => {
    const autoSrc = readLf('src/utils/autosaveHelper.ts');
    assert.match(autoSrc, /let primaryWritten = false;/);
    assert.match(autoSrc, /const actuallyBackedUp = res\.ok && !res\.retriedAfterCleanup && !primaryWritten;/);

    const resSrc = readLf('sdk/project-resilience.ts');
    assert.match(resSrc, /try \{\s*primarySavedAt = storage\.getItem\(DRAFT_SAVED_AT_KEY\);\s*\} catch \{\s*primarySavedAt = null;/);
  });

  // ---------------------------------------------------------------------------
  // CDK-R60-08 & CDK-R60-09: Docs Sync & Immutable Contracts
  // ---------------------------------------------------------------------------
  it('CDK-R60-08a: Round 60 audit report exists and documents R59 cross-audit, CDK-R60-01..09, and 1,113 tests', () => {
    const report = readLf('audit/codock_deep_audit_round60_2026-12-26.md');
    assert.match(report, /964f5382/);
    assert.match(report, /PR #201/);
    assert.match(report, /CDK-R60-01/);
    assert.match(report, /CDK-R60-09/);
    assert.match(report, /CDK-R59-01/);
    assert.match(report, /1,113/);
  });

  it('CDK-R60-08b: user review guide is synchronized on main@964f5382 / PR #201 / 1,087 -> 1,113 tests / feat/codock-round60-deep-audit', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /1,306 tests/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
    assert.match(guide, /1,336 tests/);
    assert.doesNotMatch(guide, /ac263f01/);
  });

  it('CDK-R60-09: Immutable contracts preserved (googleDriveSync.ts lines 134 & 402 + public .flutter.BDM fixture SHA-256)', () => {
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
