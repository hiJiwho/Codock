import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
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

describe('Codock Round 61 Deep Cross-Audit Regressions (CDK-R61-01..09)', () => {
  // ── CDK-R61-01: Build / Packaging / CI ──

  it('CDK-R61-01a: build-flutter-local.mjs imports existsSync and does not crash with ReferenceError when ANDROID_HOME is set', () => {
    const src = readLf('scripts/build-flutter-local.mjs');
    assert.match(src, /import\s*\{[^}]*\bexistsSync\b[^}]*\bstatSync\b[^}]*\}\s*from\s*'node:fs'/);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r61-android-'));
    try {
      const res = spawnSync(
        process.execPath,
        [path.join(ROOT, 'scripts/build-flutter-local.mjs'), '--target', 'apk', '--check-only'],
        {
          cwd: ROOT,
          env: { ...process.env, ANDROID_HOME: tmpDir },
          encoding: 'utf8',
          timeout: 15000,
        },
      );
      const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
      assert.doesNotMatch(combined, /ReferenceError:\s*existsSync is not defined/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R61-01b: pack-self-bdm.mjs enforces cross-OS case-insensitive ZIP path collision guard (seenZipPathsLower)', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.match(src, /const seenZipPathsLower = new Set\(\['index\.html', 'manifest\.json'\]\);/);
    assert.match(src, /seenZipPaths\.has\(zipPath\)\s*\|\|\s*seenZipPathsLower\.has\(zipPathLower\)/);
    assert.match(src, /seenZipPaths\.has\(zipEntryPath\)\s*\|\|\s*seenZipPathsLower\.has\(zipEntryPathLower\)/);
  });

  it('CDK-R61-01c: run-vite-build.mjs rejects mismatched/unbalanced quotes in heap flag and prefers non-empty case-insensitive NODE_OPTIONS', async () => {
    const { hasMaxOldSpaceFlag, buildViteNodeOptions } = await import('../scripts/run-vite-build.mjs');
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size=4096'), true);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size="4096"'), true);
    assert.equal(hasMaxOldSpaceFlag("--max-old-space-size='4096'"), true);
    assert.equal(hasMaxOldSpaceFlag('"--max-old-space-size=4096"'), true);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size="4096'), false);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size="4096\''), false);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size=0'), false);
    assert.match(buildViteNodeOptions('--max-old-space-size="4096'), /--max-old-space-size=3072/);
    const src = readLf('scripts/run-vite-build.mjs');
    assert.match(src, /nodeOptionsKeys\.find\(\(k\) => typeof env\[k\] === 'string' && env\[k\]\.trim\(\)\.length > 0\)/);
  });

  it('CDK-R61-01d: build.yml enforces lowercase 64-hex cloudflared digest and single-member macOS tar extraction', () => {
    const yml = readLf('.github/workflows/build.yml');
    assert.match(yml, /\^\[0-9a-f\]\{64\}\$/);
    assert.match(yml, /replace\(\/\^sha256:\/i, ''\)\.trim\(\)\.toLowerCase\(\)/);
    const tarMatches = yml.match(/tar -xzf "\$tmp" -C vendor\/bin cloudflared/g) || [];
    assert.equal(tarMatches.length, 2, 'both macOS arm64 and amd64 jobs must extract only cloudflared member');
  });

  // ── CDK-R61-02: Core Security & ReDoS ──

  it('CDK-R61-02a: asset-utils.ts CSS comment stripping is O(N) linear on unclosed /* markers and fails closed without base64 decoder', () => {
    const { isSafeAssetDataUri } = require('../dist-electron/sdk/asset-utils.js');
    const adversarialSvg = `<svg xmlns="http://www.w3.org/2000/svg"><style>${'/* '.repeat(30_000)}</style></svg>`;
    const dataUri = `data:image/svg+xml;base64,${Buffer.from(adversarialSvg, 'utf8').toString('base64')}`;
    const t0 = Date.now();
    const res = isSafeAssetDataUri(dataUri);
    const elapsed = Date.now() - t0;
    assert.equal(typeof res, 'boolean');
    assert.ok(elapsed < 1000, `expected O(N) < 1000ms, got ${elapsed}ms`);
    const src = readLf('sdk/asset-utils.ts');
    assert.doesNotMatch(src, /input\.replace\(\/\\\/\\\*\[\\s\\S\]\*\?\\\*\\\/\/g,\s*''\)/);
    assert.match(src, /fail closed if neither Buffer nor atob is available/);
  });

  it('CDK-R61-02b: ir-core.ts removes quadratic CSS comment regex and aligns runtime setStyle/setImage security parity', () => {
    const src = readLf('sdk/ir-core.ts');
    assert.doesNotMatch(src, /\.replace\(\/\\\/\\\*\[\\s\\S\]\*\?\\\*\\\/\/g/);
    assert.doesNotMatch(src, /\.replace\(\/\\\\\/\\\\\*\[\\\\s\\\\S\]\*\?\\\\\*\\\\\/\/g/);
    const setStyleIdx = src.indexOf('setStyle: (id, prop, val) => {');
    const setStyleSlice = src.slice(setStyleIdx, setStyleIdx + 950);
    assert.match(setStyleSlice, /\\\\u007f-\\\\u009f\\\\u202a-\\\\u202e\\\\u2066-\\\\u2069\\\\uD800-\\\\uDFFF/);
    const setImgIdx = src.indexOf('setImage: (id, url) => {');
    const setImgSlice = src.slice(setImgIdx, setImgIdx + 5600);
    assert.match(setImgSlice, /rawPayload\)\) return; svgDecoded = decodeURIComponent\(rawPayload\)/);
    assert.match(setImgSlice, /\\\\u0000-\\\\u0020\\\\u007f-\\\\u009f\\\\u202a-\\\\u202e\\\\u2066-\\\\u2069\\\\uD800-\\\\uDFFF/);
    assert.match(setImgSlice, /url\\\\s\*\\\\\(\\\\s\*\(\?!\(\?:#\[\^\)'"\\\\s\]\+\|'#\[\^\)'"\]\+'\|"#\[\^\)"\]\+"\)\\\\s\*\\\\\)\)/);
  });

  it('CDK-R61-02c: bdm-manifest.ts rejects C1, Bidi override, and lone UTF-16 surrogates in developer & sdkExtensions metadata', () => {
    const { validateBdmManifest } = require('../dist-electron/sdk/bdm-manifest.js');
    const base = {
      id: 'com.codock.r61test',
      name: 'R61 Test',
      version: '1.0.0',
      entry: 'index.html',
      permissions: [],
    };
    const bidiErrs = validateBdmManifest({ ...base, developer: { name: 'Dev\u202eName' } });
    assert.ok(bidiErrs.length > 0, 'Bidi in developer.name must be rejected');
    const c1Errs = validateBdmManifest({ ...base, developer: { contact: 'dev\u0085@example.com' } });
    assert.ok(c1Errs.length > 0, 'C1 in developer.contact must be rejected');
    const surrErrs = validateBdmManifest({
      ...base,
      sdkExtensions: [{ id: 'com.codock.ext1', name: 'Ext\uD800', version: '1.0.0', sourceUrl: 'https://raw.githubusercontent.com/org/repo/main/sdk.json' }],
    });
    assert.ok(surrErrs.length > 0, 'lone surrogate in sdkExtensions[0].name must be rejected');
  });

  it('CDK-R61-02d: bdm-manifest.ts handles Dart raw strings without masking subsequent privileged API calls', () => {
    const { detectPrivilegedApis } = require('../dist-electron/sdk/bdm-manifest.js');
    const hits = detectPrivilegedApis("final s = r'foo\\'; eval('x');");
    assert.ok(hits.some((h) => /eval/i.test(h)), `expected eval detection after Dart raw string, got ${JSON.stringify(hits)}`);
  });

  // ── CDK-R61-03: Electron Runtime / Exporter / Security Guards ──

  it('CDK-R61-03a: cleanupStaleStagingEntries preserves active in-process entries registered via registerActiveStagingEntry even at staleAgeMs=0', async () => {
    const { cleanupStaleStagingEntries, registerActiveStagingEntry } = require('../dist-electron/electron/exporters/electronExporter.js');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r61-staging-'));
    const activeName = `linux-x64.staging-${process.pid}-active`;
    const staleName = 'linux-x64.staging-999999-dead';
    fs.mkdirSync(path.join(tmpDir, activeName));
    fs.mkdirSync(path.join(tmpDir, staleName));
    const release = registerActiveStagingEntry(activeName);
    try {
      await cleanupStaleStagingEntries(tmpDir, 'linux-x64', new Set(), undefined, 0);
      assert.equal(fs.existsSync(path.join(tmpDir, activeName)), true, 'active registered entry must be preserved');
      assert.equal(fs.existsSync(path.join(tmpDir, staleName)), false, 'unregistered dead-PID entry must be removed');
    } finally {
      release();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R61-03b: validateElectronRuntimeDir rejects symlinked cache dirs', () => {
    const { validateElectronRuntimeDir, buildStandaloneMainJs } = require('../dist-electron/electron/exporters/electronExporter.js');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r61-sym-'));
    try {
      const targetDir = path.join(tmpDir, 'real-runtime');
      const linkDir = path.join(tmpDir, 'link-runtime');
      fs.mkdirSync(targetDir);
      fs.writeFileSync(path.join(targetDir, 'dummy'), 'x');
      fs.symlinkSync(targetDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
      const check = validateElectronRuntimeDir(linkDir, 'linux-x64');
      assert.equal(check.valid, false);
      assert.match(check.reason || '', /심볼릭 링크/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const mainJs = buildStandaloneMainJs('R61App');
    assert.match(mainJs, /isSafeExternalHttpUrl/);
  });

  it('CDK-R61-03c: extractZipFileToDir computes isDirectory before collision checks and tracks implicit ancestor dirs', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    const idxIsDir = src.indexOf('const isDirectory =');
    const idxCanonical = src.indexOf('const canonicalSegments = canonicalRel.split');
    assert.ok(idxIsDir > 0 && idxCanonical > idxIsDir, 'isDirectory must be computed before canonicalRel collision check');
    assert.match(src, /for \(let segIdx = 0; segIdx < canonicalSegments\.length - 1; segIdx \+= 1\)/);
    assert.match(src, /if \(seenLowerFiles\.has\(ancestorRel\)\)/);
  });

  it('CDK-R61-03d: injectCspMetaSafe escapes double quotes and ampersands in CSP attribute value', () => {
    const { injectCspMetaSafe } = require('../dist-electron/electron/securityGuards.js');
    const html = injectCspMetaSafe('<html><head></head><body>ok</body></html>', 'default-src "self" & https://example.com');
    assert.match(html, /content="default-src &quot;self&quot; &amp; https:\/\/example\.com"/);
  });

  // ── CDK-R61-04: Network / Tunnel / MCP ──

  it('CDK-R61-04a: named-tunnel-config strips C0/C1 control chars and JSON-escaped whitespace inside tokens in O(N) time', () => {
    const { redactNamedTunnelTokenInText } = require('../dist-electron/sdk/named-tunnel-config.js');
    const tok = 'eyJhIjoiMTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTYifQ';
    const withC0C1 = `err ${tok.slice(0, 12)}\u0000\u0085${tok.slice(12)} end`;
    assert.equal(redactNamedTunnelTokenInText(withC0C1, tok), 'err [REDACTED_TUNNEL_TOKEN] end');
    const withJsonEsc = `err ${tok.slice(0, 12)}\\n\\t${tok.slice(12)} end`;
    assert.equal(redactNamedTunnelTokenInText(withJsonEsc, tok), 'err [REDACTED_TUNNEL_TOKEN] end');
    const t0 = Date.now();
    const big = `${'\\n'.repeat(25_000)}${tok}`;
    const redacted = redactNamedTunnelTokenInText(big, tok);
    const elapsed = Date.now() - t0;
    assert.ok(!redacted.includes(tok));
    assert.ok(elapsed < 1000, `expected O(N) < 1000ms, got ${elapsed}ms`);
  });

  it('CDK-R61-04b: tunnelManager redacts unterminated quoted tokens and sanitizes split-chunk stderr lines from combinedOutput', () => {
    const { sanitizeTunnelStderrLine } = require('../dist-electron/electron/mcp/tunnelManager.js');
    assert.equal(sanitizeTunnelStderrLine('err --token "eyJhbGciOiJIUzI1NiJ9truncated'), 'err --token [REDACTED]');
    assert.equal(sanitizeTunnelStderrLine("err TUNNEL_TOKEN='secret_value_unclosed"), 'err TUNNEL_TOKEN=[REDACTED]');
    const src = readLf('electron/mcp/tunnelManager.ts');
    assert.match(src, /const lines = combinedOutput\.split\(\/\\r\?\\n\/\)/);
  });

  it('CDK-R61-04c: mcpServer revokes token before awaiting tunnel.stopAsync and strips C1 controls consistently', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    const stopIdx = src.indexOf('private async stopInternal(): Promise<void> {');
    const stopSlice = src.slice(stopIdx, stopIdx + 500);
    const tokenNullPos = stopSlice.indexOf('this.token = null;');
    const tunnelStopPos = stopSlice.indexOf('await this.tunnel.stopAsync(this.onLog);');
    assert.ok(tokenNullPos > 0 && tunnelStopPos > tokenNullPos, 'this.token must be cleared before awaiting tunnel.stopAsync');
    assert.doesNotMatch(src, /replace\(\/\[\\u0000-\\u001f\\u007f\]\/g/);
  });

  // ── CDK-R61-05: Editor / Shortcuts / Modal Isolation ──

  it('CDK-R61-05a: App.tsx Ctrl/Cmd+S blocks saving while non-blocking/lazy React modals are open', () => {
    const src = readLf('src/App.tsx');
    const idx = src.indexOf('// Ctrl+S / Cmd+S keyboard shortcut');
    const slice = src.slice(idx, idx + 1500);
    assert.match(slice, /const isModalStateOpen = showExport \|\| showSettings \|\| showShortcutHelp \|\| showPalette \|\| showOnboarding;/);
    assert.match(slice, /if \(isDomModalOpen\(\)\) return;/);
    assert.match(slice, /if \(isModalStateOpen\) return;/);
  });

  it('CDK-R61-05b: App.tsx, CraftCanvas.tsx, and FreeCanvas.tsx ignore inert or aria-hidden="true" ancestor modal containers', () => {
    for (const rel of ['src/App.tsx', 'src/builder/CraftCanvas.tsx', 'src/builder/components/FreeCanvas.tsx']) {
      const src = readLf(rel);
      assert.match(
        src,
        /cur\.hasAttribute\('inert'\)\s*\|\|\s*cur\.getAttribute\('aria-hidden'\)\s*===\s*'true'/,
        `${rel} must skip inert/aria-hidden="true" ancestors in modal visibility walk`,
      );
    }
  });

  // ── CDK-R61-06: UI A11y / Modals / Token Redaction ──

  it('CDK-R61-06a: useModalA11y getVisibleFocusables skips negative-tabindex controls and walks ancestors for display:none/visibility:hidden', () => {
    const src = readLf('src/utils/useModalA11y.ts');
    const idx = src.indexOf('function getVisibleFocusables(');
    const slice = src.slice(idx, idx + 1200);
    assert.match(slice, /el\.getAttribute\('tabindex'\) === '-1' \|\| \(typeof el\.tabIndex === 'number' && el\.tabIndex < 0\)/);
    assert.match(slice, /while \(cur\)/);
    assert.match(slice, /st\.display === 'none' \|\| st\.visibility === 'hidden'/);
  });

  it('CDK-R61-06b: src/main.tsx ErrorBoundary redacts URL credentials, query/fragment tokens, TUNNEL_TOKEN, Bearer%20, and dotless eyJ tokens', () => {
    const src = readLf('src/main.tsx');
    const redactorSrc = readLf('src/utils/errorRedaction.ts');
    assert.match(src, /redactErrorText\(raw\)/);
    assert.match(redactorSrc, /socks5h\?\):\\\/\\\/\)\[\^\\s\/\]\+@/);
    assert.match(redactorSrc, /\(\[\?&#\]\(\?:\(\?:access_\|refresh_\|id_\)\?token\|api\[_-\]\?key/);
    assert.match(redactorSrc, /\\bTUNNEL_TOKEN\\s\*=\\s\*/);
    assert.match(redactorSrc, /\\bBearer\(\?:%20\|\\s\+\)/);
    assert.match(redactorSrc, /eyJ\[A-Za-z0-9_\+\/\\-\]\{24,\}=\{0,2\}\(\?!\[A-Za-z0-9_\+\/=-\]\)/);
  });

  it('CDK-R61-06c: McpPanel scrubs generic secrets + sets aria-invalid, and ExportModal bumps runGenerationRef on unmount + sanitizes errors', () => {
    const mcp = readLf('src/panels/McpPanel.tsx');
    assert.match(mcp, /const scrubGenericSecrets =/);
    assert.match(mcp, /return scrubGenericSecrets\(out\);/);
    assert.match(mcp, /aria-invalid=\{Boolean\(remotePreview && !remotePreview\.ok\)\}/);
    const exp = readLf('src/panels/ExportModal.tsx');
    assert.match(exp, /const sanitizeExportErrorText =/);
    const unmountIdx = exp.indexOf('isMountedRef.current = false;');
    const unmountSlice = exp.slice(unmountIdx, unmountIdx + 260);
    assert.match(unmountSlice, /runGenerationRef\.current \+= 1;/);
  });

  // ── CDK-R61-07: Sync / SDK / Storage Resilience ──

  it('CDK-R61-07a: ir-core.ts __safeStorage survives single-key QuotaExceededError and cloud/storage serialize safely', () => {
    const src = readLf('sdk/ir-core.ts');
    assert.match(src, /const isSecurityErr = err && typeof err === 'object' && err\.name === 'SecurityError';/);
    assert.match(src, /if \(__memoryStore\.has\(k\)\) return __memoryStore\.get\(k\);/);
    assert.match(src, /serialized = JSON\.stringify\(v\) \?\? 'null';/);
    assert.match(src, /serialized = JSON\.stringify\(value\) \?\? 'null';/);
    const cloudIdx = src.indexOf('cloud: {');
    const cloudSlice = src.slice(cloudIdx, cloudIdx + 600);
    assert.match(cloudSlice, /try \{ return JSON\.parse\(raw\); \} catch \{ return raw; \}/);
  });

  it('CDK-R61-07b: safeWriteLocalDraft and autosaveHelper report backedUp=false when >=750KB prior draft skips backup', () => {
    const { DRAFT_STORAGE_KEY } = require('../dist-electron/sdk/project-resilience.js');
    const { writeLocalDraftThrottled } = require('../dist-electron/src/utils/autosaveHelper.js');
    const map = new Map();
    const storage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); },
      removeItem: (k) => { map.delete(k); },
    };
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ meta: { id: 'p1', name: 'Big' }, tsCode: 'a'.repeat(760_000) }));
    const tracker = { lastBackupAt: 0 };
    const res = writeLocalDraftThrottled(storage, { meta: { id: 'p1', name: 'Next' }, tsCode: 'ok' }, tracker, { now: 100_000 });
    assert.equal(res.ok, true);
    assert.equal(res.backedUp, false, 'skipped >=750KB backup must not report backedUp=true');
    assert.equal(tracker.lastBackupAt, 0, 'lastBackupAt must not advance when backup was skipped');
  });

  it('CDK-R61-07c: googleDriveSync listDriveProjects warns explicitly when MAX_DRIVE_LIST_PAGES cap is reached', () => {
    const src = readLf('src/utils/googleDriveSync.ts');
    assert.match(src, /if \(page === MAX_DRIVE_LIST_PAGES - 1\)/);
    assert.match(src, /listDriveProjects reached page limit/);
  });

  // ── CDK-R61-08: Docs & Review Guide Sync ──

  it('CDK-R61-08a: Round 61 audit report exists and documents R60 cross-audit and CDK-R61-01..09', () => {
    const report = readLf('audit/codock_deep_audit_round61_2026-12-26.md');
    assert.match(report, /154aece8/);
    assert.match(report, /PR #202/);
    assert.match(report, /CDK-R61-01/);
    assert.match(report, /CDK-R61-09/);
    assert.match(report, /CDK-R60-01/);
    assert.match(report, /1,139/);
  });

  it('CDK-R61-08b: review guide is synced to Round 61 baseline (154aece8 / PR #202 / 1,113 -> 1,139 tests)', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /1,306 tests/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
    assert.match(guide, /1,336 tests/);
    assert.doesNotMatch(guide, /964f5382/);
  });

  // ── CDK-R61-09: Immutable Contracts ──

  it('CDK-R61-09: immutable contracts hold (googleDriveSync lines 134 & 402 verbatim + fixture SHA-256)', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expectedWarn = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133].trim(), expectedWarn, 'line 134 must stay verbatim');
    assert.equal(lines[401].trim(), expectedWarn, 'line 402 must stay verbatim');
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );
  });
});
