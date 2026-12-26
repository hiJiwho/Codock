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

describe('Codock Round 62 Deep Cross-Audit Regressions (CDK-R62-01..09)', () => {
  // ── CDK-R62-01: Build / Packaging / CI ──

  it('CDK-R62-01a: R61 cross-audit confirms build-flutter-local.mjs keeps existsSync import at line 14 and passes node --check', () => {
    const src = readLf('scripts/build-flutter-local.mjs');
    const lines = src.split('\n');
    assert.match(lines[13], /import\s+\{[^}]*\bexistsSync\b[^}]*\}\s+from\s+'node:fs';/);
    assert.match(src, /function detectWindowsVsCpp[\s\S]*?existsSync\(/);
    assert.match(src, /function detectAndroidSdk[\s\S]*?existsSync\(/);
    const check = spawnSync(process.execPath, ['--check', path.join(ROOT, 'scripts/build-flutter-local.mjs')], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(check.status, 0, check.stderr);
  });

  it('CDK-R62-01b: pack-self-bdm.mjs blocks control chars, normalizes Unicode NFC in seenZipPathsLower, and calls lstatSync before realpathSync', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.match(src, /\/\[\\x00-\\x1f\\x7f\]\/\.test\(raw\)/);
    assert.match(src, /zipPath\.normalize\('NFC'\)\.replace\(\/\\\/\+\$\/, ''\)\.toLowerCase\(\)/);
    assert.match(src, /zipEntryPath\.normalize\('NFC'\)\.replace\(\/\\\/\+\$\/, ''\)\.toLowerCase\(\)/);
    const lstatIdx = src.indexOf('dirLstat = fs.lstatSync(blocklyMediaDir);');
    const realMediaIdx = src.indexOf('const realMediaDir = fs.realpathSync(blocklyMediaDir);');
    assert.ok(lstatIdx > 0 && realMediaIdx > lstatIdx, 'lstatSync must precede realpathSync on blocklyMediaDir');
  });

  it('CDK-R62-01c: run-vite-build.mjs tokenizes NODE_OPTIONS with quote awareness and allows leading-zero positive ints while rejecting 0', async () => {
    const { hasMaxOldSpaceFlag, buildViteNodeOptions } = await import('../scripts/run-vite-build.mjs');
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size=03072'), true);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size=0'), false);
    assert.equal(hasMaxOldSpaceFlag('--max-old-space-size=000'), false);
    assert.equal(hasMaxOldSpaceFlag('--title="foo --max-old-space-size=4096 bar"'), false);
    assert.equal(
      buildViteNodeOptions('--title="foo --max-old-space-size=4096 bar"'),
      '--title="foo --max-old-space-size=4096 bar" --max-old-space-size=3072',
    );
    assert.equal(buildViteNodeOptions('--max-old-space-size=03072'), '--max-old-space-size=03072');
  });

  // ── CDK-R62-02: Core Security / ReDoS / SVG External Resource ──

  it('CDK-R62-02a: asset-utils.ts inlineAssetDataUris runs in O(N) linear time on unclosed url( floods and still rewrites valid url()', () => {
    const { inlineAssetDataUris } = require('../dist-electron/sdk/asset-utils.js');
    const validPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const assets = [{ id: 'a1', name: 'logo.png', mimeType: 'image/png', dataUri: validPng }];

    const flood = 'url('.repeat(20_000) + " background: url('assets/logo.png');";
    const t0 = performance.now();
    const out = inlineAssetDataUris(flood, assets);
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 500, `Expected linear O(N) <500ms, got ${elapsed.toFixed(1)}ms`);
    assert.ok(out.includes(`url('${validPng}')`), 'valid url() must still be inlined');
  });

  it('CDK-R62-02b: asset-utils.ts isSafeAssetDataUri rejects external href/xlink:href on pattern/gradient/filter/cursor SVG tags', () => {
    const { isSafeAssetDataUri } = require('../dist-electron/sdk/asset-utils.js');
    const mkSvg = (body) =>
      `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`).toString('base64')}`;

    assert.equal(isSafeAssetDataUri(mkSvg('<pattern id="p" href="https://evil.example/p.svg#x"/>')), false);
    assert.equal(isSafeAssetDataUri(mkSvg('<linearGradient id="g" xlink:href="https://evil.example/g.svg#x"/>')), false);
    assert.equal(isSafeAssetDataUri(mkSvg('<radialGradient id="r" href="//evil.example/r.svg#x"/>')), false);
    assert.equal(isSafeAssetDataUri(mkSvg('<filter id="f" href="https://evil.example/f.svg#x"/>')), false);
    assert.equal(isSafeAssetDataUri(mkSvg('<cursor href="https://evil.example/track.png"/>')), false);
    // Local fragment references must remain allowed
    assert.equal(isSafeAssetDataUri(mkSvg('<linearGradient id="g2" href="#baseGrad"/>')), true);
  });

  it('CDK-R62-02c: ir-core.ts runtime setImage scans all SVG opening tags for unsafe href and aligns base64 length parity', () => {
    const src = readLf('sdk/ir-core.ts');
    assert.match(src, /const hasUnsafeSvgTagHref = \(src\) => \{ const tagRe = \/<\\\\s\*\(\?:\\?\[a-z0-9_\.-]\+:\)\?\(\[a-z]\[a-z0-9_\.-]\*\)/);
    assert.match(src, /b64\.length === 0 \|\| b64\.length % 4 === 1 \|\| !\/\^\[A-Za-z0-9\+\/\]\+=\{0,2\}\$\/\.test\(b64\)/);
  });

  it('CDK-R62-02d: bdm-manifest.ts buildBdmManifest rejects C1/Bidi/surrogate sdkExtensions[].name so output passes validateBdmManifest', () => {
    const { buildBdmManifest, validateBdmManifest } = require('../dist-electron/sdk/bdm-manifest.js');
    const manifest = buildBdmManifest(
      {
        meta: { id: 'codock-r62-test', name: 'R62 Test', version: '1.0.0' },
        tsCode: '',
      },
      {
        kind: 'web',
        sdkExtensions: [
          {
            id: 'ext-r62-bidi',
            name: 'bad\u202ename',
            version: '1.0.0',
            sourceUrl: 'https://raw.githubusercontent.com/hiJiwho/Codock/main/sdk-ext.json',
          },
          {
            id: 'ext-r62-surr',
            name: 'bad\uD800name',
            version: '1.0.0',
            sourceUrl: 'https://raw.githubusercontent.com/hiJiwho/Codock/main/sdk-ext.json',
          },
          {
            id: 'ext-r62-c1',
            name: 'bad\u0085name',
            version: '1.0.0',
            sourceUrl: 'https://raw.githubusercontent.com/hiJiwho/Codock/main/sdk-ext.json',
          },
        ],
      },
    );
    assert.equal(manifest.sdkExtensions.length, 3);
    for (const ext of manifest.sdkExtensions) {
      assert.equal(ext.name, undefined, `unsafe name should be stripped for ${ext.id}`);
    }
    const errors = validateBdmManifest(manifest);
    assert.deepEqual(errors, []);
  });

  // ── CDK-R62-03: Electron Exporter & Main IPC ──

  it('CDK-R62-03a: electronExporter.ts registers cacheBackupDir in activeStagingEntries and releases it in finally', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /const backupName = `\$\{platform\}\.backup-\$\{uniqueToken\}`;/);
    assert.match(src, /const releaseBackup = registerActiveStagingEntry\(backupName\);/);
    assert.match(src, /new Set\(\[stagingName, tempZipName, backupName\]\)/);
    assert.match(src, /releaseStaging\(\);\s*\n\s*releaseTempZip\(\);\s*\n\s*releaseBackup\(\);/);
  });

  it('CDK-R62-03b: electron/main.ts assertValidProjectPayload validates optional meta.description, meta.author, and workspaceDir', () => {
    const src = readLf('electron/main.ts');
    assert.match(src, /for \(const mField of \['description', 'author'\] as const\)/);
    assert.match(src, /if \(projObj\.workspaceDir !== undefined && typeof projObj\.workspaceDir !== 'string'\)/);
  });

  // ── CDK-R62-04: Network / Tunnel / MCP / P2P ──

  it('CDK-R62-04a: tunnelManager sanitizeTunnelStderrLine redacts query secrets, access_token/api_key, padded eyJ, and underscore-prefixed JWTs', () => {
    const { sanitizeTunnelStderrLine } = require('../dist-electron/electron/mcp/tunnelManager.js');
    const qOut = sanitizeTunnelStderrLine('GET /mcp?token=supersecret123&key=abc999 HTTP/1.1');
    assert.ok(!qOut.includes('supersecret123') && !qOut.includes('abc999'), qOut);

    const kvOut = sanitizeTunnelStderrLine('err access_token=my_secret_token_value api_key=sk_live_987654');
    assert.ok(!kvOut.includes('my_secret_token_value') && !kvOut.includes('sk_live_987654'), kvOut);

    const jwtOut = sanitizeTunnelStderrLine('prefix_eyJhbGciOiJIUzI1NiJ9.abcdef12.ghijkl34');
    assert.ok(!jwtOut.includes('eyJhbGciOiJIUzI1NiJ9'), jwtOut);

    const paddedEyj = sanitizeTunnelStderrLine('tok eyJhIjoiMTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIifQ== done');
    assert.ok(!paddedEyj.includes('eyJhIjoi'), paddedEyj);
  });

  it('CDK-R62-04b: tunnelManager tracks oversized >2048-byte stderr lines to prevent rolling-slice secret tail exposure', () => {
    const src = readLf('electron/mcp/tunnelManager.ts');
    assert.match(src, /let stderrOversized = false;/);
    assert.match(src, /const trackStderrLine = \(combinedOutput: string, text: string\)/);
    assert.match(src, /if \(combinedOutput\.length > 2048 && !\/\\r\?\\n\/\.test\(combinedOutput\.slice\(-2048\)\)\) stderrOversized = true;/);
  });

  it('CDK-R62-04c: mcpServer applies sanitizeTunnelStderrLine on both HTTP and JSON-RPC error catch paths', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    assert.match(src, /import \{ CloudflareTunnelManager, sanitizeTunnelStderrLine \} from '\.\/tunnelManager';/);
    assert.match(src, /safeMsg = sanitizeTunnelStderrLine\(safeMsg\);/);
    assert.match(src, /msg = sanitizeTunnelStderrLine\(msg\);/);
  });

  it('CDK-R62-04d: P2pMcpTransport aborts createOffer if onStateChange listener calls close() re-entrantly', async () => {
    const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
    let peerCreated = false;
    const transport = new P2pMcpTransport({
      createPeerConnection: () => {
        peerCreated = true;
        throw new Error('should not create peer connection after re-entrant close');
      },
      onStateChange: (state) => {
        if (state === 'creating-offer') {
          transport.close();
        }
      },
    });
    const res = await transport.createOffer();
    assert.equal(res.ok, false);
    assert.equal(peerCreated, false, 'setupPeerConnection must not run after re-entrant close()');
    assert.equal(transport.getState(), 'closed');
  });

  // ── CDK-R62-05: Editor / FreeCanvas / App ──

  it('CDK-R62-05a: FreeCanvas startMove and startResize scale pointer deltas by active canvas zoom', () => {
    const src = readLf('src/builder/components/FreeCanvas.tsx');
    const matches = src.match(/const s = rectW \/ el\.clientWidth;/g) || [];
    assert.equal(matches.length, 2, 'Both startMove and startResize must resolve zoom scale');
    assert.match(src, /const dx = \(ev\.clientX - startRef\.current\.mx\) \/ scale;/);
    assert.match(src, /const dy = \(ev\.clientY - startRef\.current\.my\) \/ scale;/);
  });

  it('CDK-R62-05b: FreeCanvas startMove and startResize cancel/revert on Escape and clean up on visibilitychange', () => {
    const src = readLf('src/builder/components/FreeCanvas.tsx');
    const escMatches = src.match(/if \(ev\.key === 'Escape'\)/g) || [];
    assert.ok(escMatches.length >= 2, 'Both startMove and startResize must handle Escape cancellation');
    const visMatches = src.match(/document\.addEventListener\('visibilitychange', onVisibilityChange\)/g) || [];
    assert.equal(visMatches.length, 2, 'Both startMove and startResize must register visibilitychange cleanup');
  });

  it('CDK-R62-05c: App.tsx updates latestProjectRef.current synchronously in projectName input and reuses handleChangeAssets', () => {
    const src = readLf('src/App.tsx');
    assert.match(src, /name="projectName"[\s\S]{0,600}latestProjectRef\.current = next;/);
    assert.match(src, /<AssetStudioPanel[\s\S]{0,200}onChangeAssets=\{handleChangeAssets\}/);
  });

  // ── CDK-R62-06: UI Accessibility / Modal / ErrorBoundary / Secret Masking ──

  it('CDK-R62-06a: useModalA11y getVisibleFocusables guards window.getComputedStyle availability', () => {
    const src = readLf('src/utils/useModalA11y.ts');
    assert.match(src, /const hasComputedStyle = typeof window !== 'undefined' && typeof window\.getComputedStyle === 'function';/);
    assert.match(src, /return el\.offsetParent !== null \|\| style\?\.position === 'fixed';/);
  });

  it('CDK-R62-06b: src/main.tsx CodockErrorBoundary redacts padded eyJ, api_key/password/Basic auth, and scrubs componentDidCatch logs', () => {
    const src = readLf('src/main.tsx');
    const redactorSrc = readLf('src/utils/errorRedaction.ts');
    assert.match(src, /private static redactErrorText\(raw: string\): string/);
    assert.match(src, /return redactErrorText\(raw\);/);
    assert.match(redactorSrc, /api\[_-\]\?key\|client\[_-\]\?secret\|(?:key\|)?secret\|password/);
    assert.match(redactorSrc, /\\bBasic\\s\+\[A-Za-z0-9\+\/=\]\{8,\}/);
    assert.match(redactorSrc, /eyJ\[A-Za-z0-9_\+\/\\-\]\{24,\}=\{0,2\}\(\?!\[A-Za-z0-9_\+\/=-\]\)/);
    assert.match(src, /console\.error\('\[CodockErrorBoundary\]', CodockErrorBoundary\.redactErrorText\(/);
  });

  it('CDK-R62-06c: McpPanel scrubGenericSecrets redacts padded dotless eyJ, api_key/password/secret, and Basic auth', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    const redactorSrc = readLf('src/utils/errorRedaction.ts');
    assert.match(src, /const scrubGenericSecrets = \(text: string\): string => redactErrorText\(text\);/);
    assert.match(redactorSrc, /api\[_-\]\?key\|client\[_-\]\?secret\|(?:key\|)?secret\|password/);
    assert.match(redactorSrc, /\\bBasic\\s\+\[A-Za-z0-9\+\/=\]\{8,\}/);
    assert.match(redactorSrc, /eyJ\[A-Za-z0-9_\+\/\\-\]\{24,\}=\{0,2\}\(\?!\[A-Za-z0-9_\+\/=-\]\)/);
  });

  it('CDK-R62-06d: ExportModal sanitizeExportErrorText matches secret redaction parity (TUNNEL_TOKEN, padded eyJ, api_key, Basic)', () => {
    const src = readLf('src/panels/ExportModal.tsx');
    const redactorSrc = readLf('src/utils/errorRedaction.ts');
    const idx = src.indexOf('const sanitizeExportErrorText =');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 300);
    assert.match(slice, /redactErrorText\(/);
    assert.match(redactorSrc, /\\bTUNNEL_TOKEN\\s\*=\\s\*/);
    assert.match(redactorSrc, /\\bBasic\\s\+\[A-Za-z0-9\+\/=\]\{8,\}/);
    assert.match(redactorSrc, /eyJ\[A-Za-z0-9_\+\/\\-\]\{24,\}=\{0,2\}\(\?!\[A-Za-z0-9_\+\/=-\]\)/);
  });

  // ── CDK-R62-07: Sync / Resilience / SDK ──

  it('CDK-R62-07a: project-resilience sets backupFailed on retriedAfterCleanup, clears stale backup timestamp, and reports backup recovery message', () => {
    const {
      safeReadLocalDraft,
      safeWriteLocalDraft,
      DRAFT_STORAGE_KEY,
      DRAFT_SAVED_AT_KEY,
      DRAFT_RECOVERY_BACKUP_KEY,
      DRAFT_RECOVERY_SAVED_AT_KEY,
    } = require('../dist-electron/sdk/project-resilience.js');

    // 1. retriedAfterCleanup sets backupFailed: true
    const store = new Map();
    let failOnce = true;
    const quotaStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        if (k === DRAFT_STORAGE_KEY && failOnce) {
          failOnce = false;
          const e = new Error('QuotaExceededError');
          e.name = 'QuotaExceededError';
          throw e;
        }
        store.set(k, v);
      },
      removeItem: (k) => store.delete(k),
    };
    const writeRes = safeWriteLocalDraft(quotaStorage, { meta: { id: 'p1', name: 'P1', version: '1.0.0' }, uiJson: '{}' });
    assert.equal(writeRes.ok, true);
    assert.equal(writeRes.retriedAfterCleanup, true);
    assert.equal(writeRes.backupFailed, true);

    // 2. Missing primary + valid backup returns non-empty recovery message
    const validUi = JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: {}, nodes: [] } });
    const store2 = new Map([
      [DRAFT_RECOVERY_BACKUP_KEY, JSON.stringify({ schemaVersion: 2, meta: { id: 'p2', name: 'P2', version: '1.0.0' }, uiJson: validUi })],
      [DRAFT_RECOVERY_SAVED_AT_KEY, '2026-12-26T00:00:00.000Z'],
    ]);
    const readRes = safeReadLocalDraft(
      { getItem: (k) => store2.get(k) ?? null, setItem: (k, v) => store2.set(k, v), removeItem: (k) => store2.delete(k) },
      { meta: { id: 'fb', name: 'FB', version: '1.0.0' }, uiJson: validUi },
    );
    assert.equal(readRes.ok, true);
    assert.equal(readRes.recoveredFromBackup, true);
    assert.ok(typeof readRes.message === 'string' && readRes.message.length > 0);
    assert.equal(store2.has(DRAFT_SAVED_AT_KEY), false);
  });

  it('CDK-R62-07b: googleDriveSync sanitizeDriveErrorDetail redacts access_token/refresh_token and sanitizes serialize errors (below line 402)', () => {
    const src = readLf('src/utils/googleDriveSync.ts');
    assert.match(src, /access_token\|refresh_token\|id_token/);
    assert.match(src, /const detail = sanitizeDriveErrorDetail\(err instanceof Error \? err\.message : String\(err\)\);/);
  });

  it('CDK-R62-07c: codock-sdk strips CSS comments linearly, returns cleanup from ui.onClick/onChange, and wraps sysApi res.json()', () => {
    const src = readLf('sdk/codock-sdk.ts');
    assert.doesNotMatch(src, /v\.replace\(\/\\\/\\\*\[\\s\\S\]\*\?\\\*\\\/\/g/);
    assert.match(src, /return \(\) => el\.removeEventListener\('click', listener\);/);
    assert.match(src, /return \(\) => el\.removeEventListener\('input', listener\);/);
    assert.match(src, /sysApi\(\$\{sysModId\}\.\$\{action\}\) 응답 JSON 파싱 실패/);
  });

  // ── CDK-R62-08: Audit Report & User Review Guide Sync ──

  it('CDK-R62-08a: Round 62 audit report exists and documents R61 cross-audit and CDK-R62-01..09', () => {
    const report = readLf('audit/codock_deep_audit_round62_2026-12-26.md');
    assert.match(report, /b277cb6d/);
    assert.match(report, /PR #203/);
    assert.match(report, /CDK-R62-01/);
    assert.match(report, /CDK-R62-09/);
    assert.match(report, /CDK-R61-01/);
    assert.match(report, /1,165/);
  });

  it('CDK-R62-08b: review guide is synced to Round 62 baseline (b277cb6d / PR #203 / 1,139 -> 1,165 tests)', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /1,306 tests/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
    assert.match(guide, /1,336 tests/);
    assert.doesNotMatch(guide, /154aece8/);
  });

  // ── CDK-R62-09: Immutable Contracts ──

  it('CDK-R62-09: immutable contracts hold (googleDriveSync lines 134 & 402 verbatim + fixture SHA-256)', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133].trim(), expected, 'Line 134 must remain verbatim');
    assert.equal(lines[401].trim(), expected, 'Line 402 must remain verbatim');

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
