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

describe('Codock Round 63 Deep Cross-Audit Regressions (CDK-R63-01..09)', () => {
  // ── CDK-R63-01: Build / Packaging / CI ──

  it('CDK-R63-01a: run-vite-build tokenizeNodeOptions handles backslash-escaped quotes inside double-quoted values', async () => {
    const { hasMaxOldSpaceFlag, buildViteNodeOptions } = await import('../scripts/run-vite-build.mjs');
    const escaped = '--title="foo \\" --max-old-space-size=4096 bar"';
    assert.equal(hasMaxOldSpaceFlag(escaped), false);
    assert.match(buildViteNodeOptions(escaped, '3072'), /--max-old-space-size=3072$/);

    const escapedSpace = '--title="a \\" --max-old-space-size 4096 b"';
    assert.equal(hasMaxOldSpaceFlag(escapedSpace), false);

    // Legitimate flag after escaped quote string is still detected
    assert.equal(hasMaxOldSpaceFlag('--title="foo \\" bar" --max-old-space-size=4096'), true);
  });

  it('CDK-R63-01b: build.yml uses portable macOS BSD mktemp template (trailing XXXXXX) and keeps fail-closed SHA-256 + single tar member', () => {
    const yml = readLf('.github/workflows/build.yml');
    assert.match(yml, /tmp="\$\(mktemp "\$\{RUNNER_TEMP:-\/tmp\}\/cf-tgz\.XXXXXX"\)"/);
    assert.doesNotMatch(yml, /mktemp "\$\{RUNNER_TEMP:-\/tmp\}\/cf\.XXXXXX\.tgz"/);
    assert.match(yml, /\/\^\[0-9a-f\]\{64\}\$\/\.test\(d\)/);
    assert.match(yml, /tar -xzf "\$tmp" -C vendor\/bin cloudflared/);
  });

  it('CDK-R63-01c: pack-self-bdm.mjs guards blockly media lstatSync against TOCTOU ENOENT and passes syntax check', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    const idx = src.indexOf('for (const entry of sortedEntries)');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 420);
    assert.match(slice, /try\s*\{\s*lstat = fs\.lstatSync\(full\);\s*\}\s*catch\s*\{\s*continue;\s*\}/);
    const res = spawnSync(process.execPath, ['--check', path.join(ROOT, 'scripts', 'pack-self-bdm.mjs')], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(res.status, 0, res.stderr);
  });

  // ── CDK-R63-02: Core Security / Unicode Length-Preserving Folding / ReDoS ──

  it('CDK-R63-02a: foldAsciiLower preserves exact UTF-16 code-unit length for expanding Unicode chars (İ, ẞ, surrogates)', () => {
    const { foldAsciiLower } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
    for (const sample of ['İ', 'İİİ', 'ẞ', 'İ<SCRIPT>URL(asset:A)</SCRIPT>', 'a\uD83D\uDE00Z']) {
      const folded = foldAsciiLower(sample);
      assert.equal(folded.length, sample.length, `length changed for ${sample}`);
    }
    assert.equal(foldAsciiLower('İ<SCRIPT>URL(A)</SCRIPT>'), 'İ<script>url(a)</script>');
  });

  it('CDK-R63-02b: inlineAssetDataUris preserves <script> blocks untouched even with 1x and 3x leading İ (U+0130)', () => {
    const { inlineAssetDataUris } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
    const assets = [
      { id: 'a', name: 'a.png', dataUri: 'data:image/png;base64,iVBORw0KGgo=' },
    ];
    const oneLead = 'İ<script>const u="url(asset:a)";</script>';
    assert.equal(inlineAssetDataUris(oneLead, assets), oneLead);

    const threeLead = 'İİİ<script>const x = 1 > 0; const u="url(asset:a)";</script>';
    assert.equal(inlineAssetDataUris(threeLead, assets), threeLead);
  });

  it('CDK-R63-02c: inlineAssetDataUris replaces url(asset:a) accurately after 1x and 3x leading İ and mixed-case tags', () => {
    const { inlineAssetDataUris } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
    const dataUri = 'data:image/png;base64,iVBORw0KGgo=';
    const assets = [{ id: 'a', name: 'a.png', dataUri }];

    const out1 = inlineAssetDataUris('İ<div style="background:url(asset:a)">', assets);
    assert.equal(out1, `İ<div style="background:url('${dataUri}')">`);

    const out3 = inlineAssetDataUris('İİİ<div style="background:url(asset:a)">', assets);
    assert.equal(out3, `İİİ<div style="background:url('${dataUri}')">`);

    const mixed = 'İ<SCRIPT>const u="URL(asset:a)";</SCRIPT><DIV style="background:URL(asset:a)"></DIV>';
    const outMixed = inlineAssetDataUris(mixed, assets);
    assert.equal(
      outMixed,
      `İ<SCRIPT>const u="URL(asset:a)";</SCRIPT><DIV style="background:url('${dataUri}')"></DIV>`
    );
  });

  it('CDK-R63-02d: inlineAssetDataUris stays linear-time (< 500ms) on unclosed quoted url(" floods', () => {
    const { inlineAssetDataUris } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
    const assets = [{ id: 'a', name: 'a.png', dataUri: 'data:image/png;base64,iVBORw0KGgo=' }];
    const evil = 'url("'.repeat(20_000);
    const t0 = performance.now();
    const out = inlineAssetDataUris(evil, assets);
    const elapsed = performance.now() - t0;
    assert.equal(out, evil);
    assert.ok(elapsed < 500, `unclosed quoted url(" flood took ${elapsed.toFixed(1)}ms`);
  });

  it('CDK-R63-02e: bdm-manifest rejects malformed base64 icon padding and control/Bidi chars in name & string developer', () => {
    const { validateBdmManifest } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const base = {
      schemaVersion: 3,
      id: 'sample-app',
      name: 'Sample App',
      version: '1.0.0',
      tier: 'third',
      runtime: 'web',
      entry: 'index.html',
      permissions: [],
    };
    const badIcon = validateBdmManifest({ ...base, icon: 'data:image/png;base64,===' });
    assert.ok(Array.isArray(badIcon) && badIcon.length > 0);

    const badName = validateBdmManifest({ ...base, name: 'App\u202Eevil' });
    assert.ok(Array.isArray(badName) && badName.length > 0);

    const badDev = validateBdmManifest({ ...base, developer: 'Dev\u0007Name' });
    assert.ok(Array.isArray(badDev) && badDev.length > 0);

    const good = validateBdmManifest({
      ...base,
      icon: 'data:image/png;base64,iVBORw0KGgo=',
      developer: 'Codock Team',
    });
    assert.deepEqual(good, []);
  });

  it('CDK-R63-02f: zero lookbehind regexes across core SDK & shared errorRedaction (Safari/WebKit parity)', () => {
    for (const rel of [
      'sdk/asset-utils.ts',
      'sdk/bdm-manifest.ts',
      'sdk/ir-core.ts',
      'src/utils/errorRedaction.ts',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must not contain lookbehind regex`);
    }
  });

  // ── CDK-R63-03: Electron Main & Exporter Security ──

  it('CDK-R63-03a: electron/main.ts validates raw paths with isPathWithinAllowedRoots before path.resolve', () => {
    const src = readLf('electron/main.ts');
    const wsIdx = src.indexOf('function resolveSafeWorkspaceDir');
    const wsSlice = src.slice(wsIdx, wsIdx + 520);
    assert.ok(
      wsSlice.indexOf('isPathWithinAllowedRoots(dir, allowedWorkspaceRoots)') <
        wsSlice.indexOf('const resolved = path.resolve(dir);'),
      'resolveSafeWorkspaceDir must check raw dir before path.resolve'
    );

    const openIdx = src.indexOf("ipcMain.handle('shell:openPath'");
    const openSlice = src.slice(openIdx, openIdx + 620);
    assert.ok(
      openSlice.indexOf('isPathWithinAllowedRoots(targetPath, allowedRoots)') <
        openSlice.indexOf('const resolvedTarget = path.resolve(targetPath);'),
      'shell:openPath must check raw targetPath before path.resolve'
    );
  });

  it('CDK-R63-03b: electronExporter ensureCachedRuntimeInner uses no-follow lstatSync helper for dangling symlink safety', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    const idx = src.indexOf('function pathPresentNoFollow(');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 1500);
    assert.match(slice, /fs\.lstatSync\(targetPath\)/);
    assert.match(slice, /if \(pathPresentNoFollow\(cachePlatformDir\)\)/);
  });

  // ── CDK-R63-04: Network / Tunnel / MCP / P2P ──

  it('CDK-R63-04a: tunnelManager sanitizeTunnelStderrLine masks _eyJ, -eyJ, padded eyJ, X-Api-Key, percent-encoded Bearer, and _cdk_', () => {
    const { sanitizeTunnelStderrLine } = require(path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js'));
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.signature123456';
    const dotless = 'eyJ' + 'A'.repeat(28) + '==';

    assert.equal(sanitizeTunnelStderrLine(`tok_${jwt}`), 'tok_[JWT_REDACTED]');
    assert.equal(sanitizeTunnelStderrLine(`tok-${jwt}`), 'tok-[JWT_REDACTED]');
    assert.equal(sanitizeTunnelStderrLine(`pre_${dotless}`), 'pre_[JWT_REDACTED]');
    assert.equal(sanitizeTunnelStderrLine(`pre-${dotless}`), 'pre-[JWT_REDACTED]');
    assert.equal(sanitizeTunnelStderrLine('X-Api-Key: supersecret123'), 'X-Api-Key: [REDACTED]');
    assert.equal(sanitizeTunnelStderrLine('Authorization: Bearer%20abc%2Bdef%3D'), 'Authorization: Bearer [REDACTED]');
    assert.equal(sanitizeTunnelStderrLine('err _cdk_1234567890ab'), 'err _cdk_[REDACTED]');
  });

  it('CDK-R63-04b: tunnelManager trackStderrLine discards truncated >2048B line tail when terminating newline arrives', () => {
    const src = readLf('electron/mcp/tunnelManager.ts');
    const idx = src.indexOf('const trackStderrLine =');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 560);
    assert.match(slice, /const wasOversized = stderrOversized;/);
    assert.match(slice, /wasOversized && hasNl \? lines\.slice\(1\) : lines/);
  });

  it('CDK-R63-04c: mcpServer masks caught start() listen-failure errors via sanitizeTunnelStderrLine', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    const idx = src.indexOf('const safeStartErr = sanitizeTunnelStderrLine(');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 280);
    assert.match(slice, /this\.lastError = `MCP 서버 시작 실패: \$\{safeStartErr\}`;/);
  });

  it('CDK-R63-04d: p2p-mcp-transport acceptAnswer guards opGen right after transition("connecting")', () => {
    const src = readLf('sdk/p2p-mcp-transport.ts');
    const idx = src.indexOf("this.transition('connecting', 'Answer 적용 및 P2P 연결 수립 중...');");
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 260);
    assert.ok(
      slice.indexOf('if (this.opGen !== activeGen || this.pc !== pc)') <
        slice.indexOf('await pc.setRemoteDescription('),
      'acceptAnswer must check opGen before setRemoteDescription'
    );
  });

  // ── CDK-R63-05: Editor / FreeCanvas (R63-CAND-05) ──

  it('CDK-R63-05a: FreeCanvas Escape cancel stops propagation and skips no-op setProp to prevent Undo pollution', () => {
    const src = readLf('src/builder/components/FreeCanvas.tsx');
    const moveIdx = src.indexOf('const startMove =');
    const resizeIdx = src.indexOf('const startResize =');
    assert.ok(moveIdx > 0 && resizeIdx > moveIdx);

    const moveSlice = src.slice(moveIdx, resizeIdx);
    assert.match(moveSlice, /ev\.stopPropagation\(\);/);
    assert.match(moveSlice, /ev\.stopImmediatePropagation\?\.\(\);/);
    assert.match(
      moveSlice,
      /if \(lastCommittedX !== startRef\.current\.x \|\| lastCommittedY !== startRef\.current\.y\)/
    );

    const resizeSlice = src.slice(resizeIdx, resizeIdx + 2400);
    assert.match(resizeSlice, /ev\.stopPropagation\(\);/);
    assert.match(resizeSlice, /ev\.stopImmediatePropagation\?\.\(\);/);
    assert.match(resizeSlice, /const widthChanged = dir !== 's' && lastCommittedW !== startRef\.current\.w;/);
    assert.match(resizeSlice, /const heightChanged = dir !== 'e' && lastCommittedH !== startRef\.current\.h;/);
    assert.match(resizeSlice, /if \(widthChanged \|\| heightChanged\)/);
  });

  it('CDK-R63-05b: FreeCanvas visibilitychange policy commits current geometry & detaches listeners without reverting', () => {
    const src = readLf('src/builder/components/FreeCanvas.tsx');
    const visMatches = src.match(/const onVisibilityChange = \(\) => \{\s*if \(document\.hidden\) cleanup\(\);\s*\};/g) || [];
    assert.equal(visMatches.length, 2, 'Both startMove and startResize commit on document.hidden via cleanup()');
    const scaleMatches = src.match(/const s = rectW \/ el\.clientWidth;/g) || [];
    assert.equal(scaleMatches.length, 2);
  });

  it('CDK-R63-05c: App.tsx Ctrl+S blur guard excludes fallback .code-editor-stage alongside .monaco-editor', () => {
    const src = readLf('src/App.tsx');
    assert.match(src, /!document\.activeElement\.closest\('\.monaco-editor, \.code-editor-stage'\)/);
  });

  // ── CDK-R63-06: UI Error Masking Parity & Modal Backdrop Dismiss (R63-CAND-02/03/04) ──

  it('CDK-R63-06a: shared errorRedaction.ts masks _eyJ, -eyJ, padded eyJ, Bearer%20, Basic, TUNNEL_TOKEN, api-key, URL creds, _cdk_', () => {
    const src = readLf('src/utils/errorRedaction.ts');
    // Extract function body and execute directly in JS to verify runtime behavior
    const fnBody = src
      .replace(/export function redactErrorText\(raw: string\): string \{/, 'return function redactErrorText(raw) {')
      .trim();
    const redactErrorText = new Function(fnBody)();
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.signature123456';
    const dotless = 'eyJ' + 'A'.repeat(28) + '==';

    assert.equal(redactErrorText(`foo_${jwt}`), 'foo_[JWT_REDACTED]');
    assert.equal(redactErrorText(`foo-${jwt}`), 'foo-[JWT_REDACTED]');
    assert.equal(redactErrorText(`prefix${jwt}`), `prefix${jwt}`);
    assert.equal(redactErrorText(`a_${dotless}`), 'a_[TOKEN_REDACTED]');
    assert.equal(redactErrorText(`a-${dotless}`), 'a-[TOKEN_REDACTED]');
    assert.equal(redactErrorText('https://user:pass@host.test/p?api-key=secret123'), 'https://[REDACTED]@host.test/p?api-key=[REDACTED]');
    assert.equal(redactErrorText('Bearer%20tok%2B123%3D'), 'Bearer [REDACTED]');
    assert.equal(redactErrorText('Basic dXNlcjpwYXNz'), 'Basic [REDACTED]');
    assert.equal(redactErrorText('TUNNEL_TOKEN="abc123"'), 'TUNNEL_TOKEN=[REDACTED]');
    assert.equal(redactErrorText('x _cdk_1234567890ab'), 'x _cdk_[REDACTED]');
    assert.equal(redactErrorText('plain error message'), 'plain error message');
  });

  it('CDK-R63-06b: PanelErrorBoundary redacts secrets in getDerivedStateFromError, componentDidCatch, and render', () => {
    const src = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(src, /import \{ redactErrorText \} from '\.\.\/utils\/errorRedaction';/);
    assert.match(src, /redactErrorText\(String\(error\.message \|\| ''\)\)/);
    assert.match(src, /const safeMsg = redactErrorText\(String\(raw\.message \|\| ''\)\);/);
    assert.match(src, /msg = redactErrorText\(msg\)/);
    assert.match(src, /redactErrorText\(error\?\.message \|\| String\(error\)\)/);
    assert.doesNotMatch(src, /console\.error\(`\[PanelErrorBoundary:\$\{this\.props\.panelName\}\]`, error,/);
  });

  it('CDK-R63-06c: main.tsx, McpPanel.tsx, and ExportModal.tsx share errorRedaction.ts with zero \\beyJ or dead padded pattern', () => {
    for (const rel of ['src/main.tsx', 'src/panels/McpPanel.tsx', 'src/panels/ExportModal.tsx']) {
      const src = readLf(rel);
      assert.match(src, /import \{ redactErrorText \} from '.*utils\/errorRedaction';/, `${rel} must import redactErrorText`);
      assert.doesNotMatch(src, /\\beyJ/, `${rel} must not use \\beyJ`);
    }
  });

  it('CDK-R63-06d: useBackdropDismiss tracks pointerdown target and is wired across all target modal backdrops', () => {
    const hookSrc = readLf('src/utils/useBackdropDismiss.ts');
    assert.match(hookSrc, /startedOnBackdropRef\.current = e\.target === e\.currentTarget;/);
    assert.match(hookSrc, /enabled && startedOnBackdropRef\.current && e\.target === e\.currentTarget/);
    assert.match(hookSrc, /onPointerCancel/);

    for (const rel of [
      'src/panels/ProjectSettingsModal.tsx',
      'src/panels/ExportModal.tsx',
      'src/panels/OnboardingOverlay.tsx',
      'src/components/PanelErrorBoundary.tsx',
      'src/App.tsx',
    ]) {
      const src = readLf(rel);
      assert.match(src, /useBackdropDismiss\(/, `${rel} must use useBackdropDismiss`);
    }
  });

  // ── CDK-R63-07: SDK & Google Drive Sync Parity ──

  it('CDK-R63-07a: codock-sdk declares () => void cleanup types on ui.onClick/onChange and aligns CSS/image security checks', () => {
    const src = readLf('sdk/codock-sdk.ts');
    assert.match(src, /onClick\(id: string, handler: \(\) => void \| Promise<void>\): \(\) => void;/);
    assert.match(src, /onChange\(id: string, handler: \(value: string\) => void \| Promise<void>\): \(\) => void;/);
    assert.match(src, /\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069\\uD800-\\uDFFF/);
    assert.match(src, /electron\|ftp\|chrome/);
    assert.match(src, /if \(\/\^\[\\\\\/\]\{2\}\/\.test\(trimmed\)\) return;/);
  });

  it('CDK-R63-07b: sdk/ir-core.ts safeDartImageUrl rejects C0/C1/Bidi/surrogate characters', () => {
    const src = readLf('sdk/ir-core.ts');
    const idx = src.indexOf('function safeDartImageUrl');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 280);
    assert.match(slice, /\\u0000-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069\\uD800-\\uDFFF/);
  });

  it('CDK-R63-07c: googleDriveSync sanitizeDriveErrorDetail (below line 402) redacts URL creds, Basic, Bearer%20, and eyJ', () => {
    const src = readLf('src/utils/googleDriveSync.ts');
    const idx = src.indexOf('function sanitizeDriveErrorDetail');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 1100);
    assert.match(slice, /socks5h\?\):\\\/\\\/\)\[\^\\s\/@\]\+@/);
    assert.match(slice, /\\bBasic\\s\+\[A-Za-z0-9\+\/=\]\{8,\}/);
    assert.match(slice, /Bearer\(\?:%20\|\\s\+\)/);
    assert.match(slice, /eyJ\[A-Za-z0-9_-\]\{24,\}=\{0,2\}\(\?!\[A-Za-z0-9_=-\]\)/);
  });

  // ── CDK-R63-08: Audit Report & User Review Guide Sync ──

  it('CDK-R63-08a: Round 63 audit report exists with R62 cross-audit, CDK-R63-01..09 table, and 1,193 tests', () => {
    const report = readLf('audit/codock_deep_audit_round63_2026-12-26.md');
    assert.match(report, /f8baa7e1/);
    assert.match(report, /PR #204/);
    assert.match(report, /CDK-R62-01/);
    assert.match(report, /CDK-R63-01/);
    assert.match(report, /CDK-R63-09/);
    assert.match(report, /1,193/);
  });

  it('CDK-R63-08b: docs/codock_user_review_guide_2026-12-26.md reflects Round 63 baseline (f8baa7e1 / PR #204 / 1,193 tests)', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /7feda980/);
    assert.match(guide, /PR #206/);
    assert.match(guide, /1,220 tests/);
    assert.match(guide, /feat\/codock-round65-deep-audit/);
    assert.match(guide, /1,247 tests/);
    assert.doesNotMatch(guide, /b277cb6d/);
  });

  // ── CDK-R63-09: Immutable Contracts Verification ──

  it('CDK-R63-09: Immutable contracts hold (googleDriveSync lines 134 & 402 + fixture SHA-256 hashes)', () => {
    const driveLines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expectedWarn =
      "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(driveLines[133].trim(), expectedWarn, 'googleDriveSync.ts line 134 must remain immutable');
    assert.equal(driveLines[401].trim(), expectedWarn, 'googleDriveSync.ts line 402 must remain immutable');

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
