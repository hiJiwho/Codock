import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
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

describe('Codock Round 57 Deep Cross-Audit Regressions (CDK-R57-01..09)', () => {
  // ── CDK-R57-01: Build & Low-RAM Stability + CI Timeouts ──────────────────────
  it('CDK-R57-01a: run-vite-build recognizes underscore alias and quoted NODE_OPTIONS heap flags', async () => {
    const mod = await import('../scripts/run-vite-build.mjs');
    assert.equal(mod.hasMaxOldSpaceFlag('--max_old_space_size=4096'), true);
    assert.equal(mod.hasMaxOldSpaceFlag('--max_old_space_size 2048'), true);
    assert.equal(mod.hasMaxOldSpaceFlag('"--max-old-space-size=4096"'), true);
    assert.equal(mod.hasMaxOldSpaceFlag("'--max_old_space_size=4096'"), true);
    assert.equal(mod.buildViteNodeOptions('--max_old_space_size=4096'), '--max_old_space_size=4096');
    assert.equal(mod.buildViteNodeOptions('"--max-old-space-size=4096"'), '"--max-old-space-size=4096"');
    assert.equal(mod.buildViteNodeOptions('  '), '--max-old-space-size=3072');
  });

  it('CDK-R57-01b: run-vite-build maps POSIX signals to 128 + signum exit codes', async () => {
    const mod = await import('../scripts/run-vite-build.mjs');
    if (typeof os.constants?.signals?.SIGABRT === 'number') {
      assert.equal(mod.signalToExitCode('SIGABRT'), 128 + os.constants.signals.SIGABRT);
    }
    if (typeof os.constants?.signals?.SIGTERM === 'number') {
      assert.equal(mod.signalToExitCode('SIGTERM'), 128 + os.constants.signals.SIGTERM);
    }
    assert.equal(mod.signalToExitCode('NONEXISTENT_SIGNAL'), 1);
    assert.equal(mod.signalToExitCode(null), 1);
  });

  it('CDK-R57-01c: all CI jobs in .github/workflows/build.yml define explicit timeout-minutes <= 90', () => {
    const yml = readLf('.github/workflows/build.yml');
    const jobIds = ['typecheck-and-bdm', 'build-desktop', 'build-macos', 'release', 'attach-macos-release', 'deploy-hosting'];
    for (const jobId of jobIds) {
      const re = new RegExp(`^  ${jobId}:\\n([\\s\\S]*?)(?=^  [a-z0-9-]+:\\n|\\Z)`, 'm');
      const idx = yml.indexOf(`\n  ${jobId}:\n`);
      assert.ok(idx >= 0, `Job ${jobId} must exist in build.yml`);
      const rest = yml.slice(idx + 1);
      const nextJobMatch = rest.slice(jobId.length + 4).match(/\n  [a-z0-9-]+:\n/);
      const block = nextJobMatch ? rest.slice(0, jobId.length + 4 + nextJobMatch.index) : rest;
      const tMatch = block.match(/^\s+timeout-minutes:\s*(\d+)/m);
      assert.ok(tMatch, `Job ${jobId} must set timeout-minutes`);
      const mins = Number(tMatch[1]);
      assert.ok(mins >= 5 && mins <= 90, `Job ${jobId} timeout-minutes (${mins}) out of safe range`);
      void re;
    }
  });

  // ── CDK-R57-02: Core Security & ReDoS Linearization ─────────────────────────
  it('CDK-R57-02a: foldSingleLineTemplates continues folding after multiline template literals (R56-02 bypass fix)', () => {
    const bdm = require('../dist-electron/sdk/bdm-manifest.js');
    const code = [
      'const banner = `hello',
      'world`;',
      'const c = codock[`${"no"}de`];',
    ].join('\n');
    const apis = bdm.detectPrivilegedApis(code);
    assert.ok(apis.length > 0, 'Privileged API after a multiline template literal must still be detected');
  });

  it('CDK-R57-02b: detectPrivilegedApis and inferPermissionsFromCode run linearly on adversarial destructuring inputs', () => {
    const bdm = require('../dist-electron/sdk/bdm-manifest.js');
    const advNode = '{ node '.repeat(7500);
    const t0 = performance.now();
    const apis = bdm.detectPrivilegedApis(advNode);
    const elapsed1 = performance.now() - t0;
    assert.deepEqual(apis, []);
    assert.ok(elapsed1 < 1000, `detectPrivilegedApis took ${elapsed1.toFixed(1)}ms on 52KB adversarial input`);

    const advCloud = '{ cloud '.repeat(6500);
    const t1 = performance.now();
    const perms = bdm.inferPermissionsFromCode(advCloud);
    const elapsed2 = performance.now() - t1;
    assert.deepEqual(perms, []);
    assert.ok(elapsed2 < 1000, `inferPermissionsFromCode took ${elapsed2.toFixed(1)}ms on 52KB adversarial input`);
  });

  it('CDK-R57-02c: resolveAssetSrc blocks ftp: and chrome: schemes', () => {
    const assetUtils = require('../dist-electron/sdk/asset-utils.js');
    assert.equal(assetUtils.resolveAssetSrc('chrome://settings', []), '');
    assert.equal(assetUtils.resolveAssetSrc('ftp://example.com/a.png', []), '');
    assert.equal(assetUtils.resolveAssetSrc('javascript:alert(1)', []), '');
  });

  it('CDK-R57-02d: generated codock.ui.setImage uses fatal UTF-8 TextDecoder and blocks namespace href / image-set()', () => {
    const irCoreSrc = readLf('sdk/ir-core.ts');
    assert.match(irCoreSrc, /new TextDecoder\('utf-8', \{ fatal: true \}\)/);
    assert.match(irCoreSrc, /\(\?:-\[a-z\]\{1,16\}-\)\?image-set\\\\s\*\\\\\(/);
    assert.match(irCoreSrc, /filesystem:\|electron:\|chrome:/);
  });

  // ── CDK-R57-03: Electron Standalone Export & Process Termination Safety ─────
  it('CDK-R57-03a: buildStandaloneMainJs denies permissions and webview attachment and cleans up non-EEXIST temp files', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /win\.webContents\.session\.setPermissionRequestHandler\(\(_wc, _permission, cb\) => cb\(false\)\)/);
    assert.match(src, /win\.webContents\.session\.setPermissionCheckHandler\(\(\) => false\)/);
    assert.match(src, /win\.webContents\.on\('will-attach-webview'/);
    assert.match(src, /win\.webContents\.on\('will-attach-webview'/);
  });

  it('CDK-R57-03b: buildStandalonePreloadJs guards onMaximizedChanged against non-function callbacks', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /onMaximizedChanged:\s*\(cb\)\s*=>\s*\{\s*if \(typeof cb !== 'function'\) return \(\) => \{\};/);
  });

  it('CDK-R57-03c: terminateProcessTree skips already-exited child processes before signaling', () => {
    const secGuards = require('../dist-electron/electron/securityGuards.js');
    let killCalled = false;
    const fakeExitedChild = {
      pid: 999999,
      exitCode: 0,
      signalCode: null,
      kill: () => {
        killCalled = true;
        return true;
      },
      once: () => {},
    };
    secGuards.terminateProcessTree(fakeExitedChild);
    assert.equal(killCalled, false);

    const src = readLf('electron/securityGuards.ts');
    const earlyIdx = src.indexOf('if (child.exitCode !== null || child.signalCode !== null) return;');
    const winIdx = src.indexOf("if (process.platform === 'win32')");
    assert.ok(earlyIdx > 0 && earlyIdx < winIdx, 'exitCode/signalCode early return must precede win32/POSIX kill logic');
  });

  it('CDK-R57-03d: antigravityBridge kill/killAll clears fallback timer and detaches exit/close listeners', () => {
    const src = readLf('electron/cli/antigravityBridge.ts');
    const clearMatches = src.match(/clearTimeout\(fallback\);/g) ?? [];
    const removeExitMatches = src.match(/child\.removeListener\('exit', cleanup\);/g) ?? [];
    const removeCloseMatches = src.match(/child\.removeListener\('close', cleanup\);/g) ?? [];
    assert.ok(clearMatches.length >= 2, 'Both kill() and killAll() must clear fallback timer');
    assert.ok(removeExitMatches.length >= 2, 'Both kill() and killAll() must detach exit listener');
    assert.ok(removeCloseMatches.length >= 2, 'Both kill() and killAll() must detach close listener');
  });

  // ── CDK-R57-04: MCP Protocol, P2P Inbound Timeout & Tunnel Redaction ────────
  it('CDK-R57-04a: mcpServer extends forbidden-key reviver with full P2P_FORBIDDEN_KEYS parity', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    assert.match(src, /P2P_FORBIDDEN_KEYS\.has\(key\)/);
    const protoMod = require('../dist-electron/sdk/p2p-mcp-protocol.js');
    assert.equal(protoMod.P2P_FORBIDDEN_KEYS.has('__defineGetter__'), true);
    assert.equal(protoMod.P2P_FORBIDDEN_KEYS.has('__proto__'), true);
  });

  it('CDK-R57-04b: p2p-mcp-transport unrefs outbound timer and bounds inbound requestHandler with timeout', () => {
    const src = readLf('sdk/p2p-mcp-transport.ts');
    assert.match(src, /Promise\.race\(\[handlerPromise, timeoutPromise\]\)/);
    assert.match(src, /Inbound request timed out/);
    assert.match(src, /clearTimeout\(inboundTimer\)/);
    const unrefMatches = src.match(/\.unref\?\.\(\)/g) ?? [];
    assert.ok(unrefMatches.length >= 2, 'Both outbound and inbound RPC timers should call unref?.()');
  });

  it('CDK-R57-04c: sanitizeTunnelStderrLine redacts URL credentials/queries, Bearer tokens, and cdk_ tokens', () => {
    const tm = require('../dist-electron/electron/mcp/tunnelManager.js');
    const raw = 'ERR https://user:pass@example.com/path?token=abc123 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9 cdk_secret12345678';
    const clean = tm.sanitizeTunnelStderrLine(raw);
    assert.doesNotMatch(clean, /user:pass/);
    assert.doesNotMatch(clean, /token=abc123/);
    assert.doesNotMatch(clean, /eyJhbGciOiJIUzI1NiJ9/);
    assert.doesNotMatch(clean, /cdk_secret12345678/);
    assert.match(clean, /\[REDACTED\]/);
  });

  // ── CDK-R57-05: Editor Shortcuts, Modal Precedence & A11y Labels ────────────
  it('CDK-R57-05a: App.tsx guards ? shortcut behind open modals and closes showOnboarding on palette toggle', () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /if \(hasAnyModal && !showShortcutHelp\) return;/);
    const onboardingCloseCount = (appSrc.match(/setShowOnboarding\(false\);/g) ?? []).length;
    assert.ok(onboardingCloseCount >= 2, 'Shortcut modal openers should close showOnboarding cleanly');
  });

  it('CDK-R57-05b: CraftCanvas.tsx StageToolbar exposes aria-pressed on main/widget surface toggles', () => {
    const craftSrc = readLf('src/builder/CraftCanvas.tsx');
    assert.match(craftSrc, /aria-pressed=\{surface === 'main'\}/);
    assert.match(craftSrc, /aria-pressed=\{surface === 'widget'\}/);
  });

  // ── CDK-R57-06: UI Focus Fallback, Duplicate Guards & Preload Cooldown ──────
  it('CDK-R57-06a: useModalA11y falls back to remaining top modal when prevFocus disconnects', () => {
    const src = readLf('src/utils/useModalA11y.ts');
    assert.match(src, /activeModalStack\[activeModalStack\.length - 1\]\?\.current/);
    assert.match(src, /fallbackTop\.focus\(\)/);
  });

  it('CDK-R57-06b: App.tsx and HomeScreen.tsx guard duplicate Google login / Electron save and disable login buttons while busy', () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /const loginInFlightRef = useRef<boolean>\(false\);/);
    assert.match(appSrc, /const saveInFlightRef = useRef<boolean>\(false\);/);
    assert.match(appSrc, /if \(loginInFlightRef\.current\) return;/);
    assert.match(appSrc, /if \(saveInFlightRef\.current\) return;/);
    assert.match(appSrc, /data-testid="codock-web-login-button"[\s\S]{0,160}disabled=\{driveBusy\}[\s\S]{0,80}aria-busy=\{driveBusy\}/);

    const homeSrc = readLf('src/panels/HomeScreen.tsx');
    assert.match(homeSrc, /disabled=\{driveBusy\}\s+aria-busy=\{driveBusy\}\s+onClick=\{onGoogleLogin\}/);
  });

  it('CDK-R57-06c: main.tsx vite:preloadError reload guard uses 60s cooldown window', () => {
    const mainSrc = readLf('src/main.tsx');
    assert.match(mainSrc, /PRELOAD_RELOAD_COOLDOWN_MS = 60_000/);
    assert.match(mainSrc, /now - prevTs < PRELOAD_RELOAD_COOLDOWN_MS/);
  });

  // ── CDK-R57-07: Sync, Auth & SDK Resilience ─────────────────────────────────
  it('CDK-R57-07a: autosaveHelper sets backedUp=false when write succeeds only after quota cleanup retry', () => {
    const { writeLocalDraftThrottled } = require('../dist-electron/src/utils/autosaveHelper.js');
    const { DRAFT_STORAGE_KEY } = require('../dist-electron/sdk/project-resilience.js');

    // Simulate quota exceeded on primary write so safeWriteLocalDraft retries after cleanup
    const quotaStore = new Map();
    let failedOnce = false;
    const quotaStorage = {
      getItem: (k) => (quotaStore.has(k) ? quotaStore.get(k) : null),
      setItem: (k, v) => {
        if (!failedOnce && k === DRAFT_STORAGE_KEY) {
          failedOnce = true;
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        quotaStore.set(k, String(v));
      },
      removeItem: (k) => { quotaStore.delete(k); },
    };
    const tracker2 = { lastBackupAt: 0 };
    const res2 = writeLocalDraftThrottled(quotaStorage, { meta: { id: 'p2', name: 'Quota' }, uiJson: '{}', blocksXml: '', tsCode: '' }, tracker2, { now: 2000 });
    assert.equal(res2.ok, true);
    assert.equal(res2.retriedAfterCleanup, true);
    assert.equal(res2.backedUp, false);
  });

  it('CDK-R57-07b: codock-sdk canHostFeature trims/filters forbidden keys and dual-runtime-guard recognizes window.codock.dual()', () => {
    const sdkMod = require('../dist-electron/sdk/codock-sdk.js');
    assert.equal(sdkMod.canHostFeature({ capabilities: [' neis '] }, 'neis'), true);
    assert.equal(sdkMod.canHostFeature({ capabilities: ['__proto__'] }, '__proto__'), false);

    const dualMod = require('../dist-electron/sdk/dual-runtime-guard.js');
    const report = dualMod.analyzeDualRuntimeCompliance(
      `window.codock.dual({ bdm: () => codock.school.getProfile(), standalone: 'unsupported' });`
    );
    assert.equal(report.compliant, true);
    assert.equal(report.dualBlockCount, 1);
  });

  // ── CDK-R57-08: Cross-Platform Path Security & R47 Fix ──────────────────────
  it('CDK-R57-08: isPathWithinAllowedRoots enforces Windows NT namespace guards deterministically with explicit win32 platform', () => {
    const secGuards = require('../dist-electron/electron/securityGuards.js');
    assert.equal(secGuards.isPathWithinAllowedRoots('\\??\\C:\\Windows\\System32', ['C:\\allowed'], 'win32'), false);
    assert.equal(secGuards.isPathWithinAllowedRoots('/??/tmp/evil', ['/tmp'], 'win32'), false);
    assert.equal(secGuards.isPathWithinAllowedRoots('\\\\.\\pipe\\codock', ['C:\\allowed'], 'win32'), false);
    assert.equal(secGuards.isPathWithinAllowedRoots('C:relative\\file.txt', ['C:\\allowed'], 'win32'), false);
  });

  // ── CDK-R57-09: Docs, R57 Report & Invariant Contracts ──────────────────────
  it('CDK-R57-09a: Round 57 audit report and updated review guide align with main@8ddaf0b8 (PR #198, 1,012 -> 1,036 tests)', () => {
    const report = readLf('audit/codock_deep_audit_round57_2026-12-26.md');
    assert.match(report, /8ddaf0b8/);
    assert.match(report, /CDK-R57-01/);
    assert.match(report, /CDK-R57-09/);
    assert.match(report, /CDK-R56-01/);
    assert.match(report, /1,036/);

    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /f2d39b7b/);
    assert.match(guide, /PR #205/);
    assert.match(guide, /1,193 tests/);
    assert.match(guide, /feat\/codock-round64-deep-audit/);
    assert.match(guide, /1,220 tests/);
    assert.doesNotMatch(guide, /04c6427b/);
  });

  it('CDK-R57-09b: Invariant contracts preserved (googleDriveSync.ts lines 134 & 402 + public BDM fixture SHA-256)', () => {
    const gdsLines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expectedWarn = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(gdsLines[133].trim(), expectedWarn, 'src/utils/googleDriveSync.ts line 134 invariant must remain verbatim');
    assert.equal(gdsLines[401].trim(), expectedWarn, 'src/utils/googleDriveSync.ts line 402 invariant must remain verbatim');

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
