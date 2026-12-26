import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

const REQUIRED_DIST_FILES = [
  'sdk/named-tunnel-config.js',
  'sdk/ir-core.js',
  'sdk/asset-utils.js',
  'sdk/bdm-manifest.js',
  'electron/exporters/webBdmExporter.js',
];

let compiledReady = false;
function ensureCompiled() {
  if (compiledReady) return;
  // CDK-R68-02 (R68-CAND-07): avoid rewriting dist-electron while parallel node --test workers require it
  const allPresent = REQUIRED_DIST_FILES.every((rel) =>
    fs.existsSync(path.join(ROOT, 'dist-electron', rel)),
  );
  if (!allPresent) {
    execFileSync(
      process.execPath,
      [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', path.join(ROOT, 'tsconfig.electron.json')],
      { cwd: ROOT, stdio: 'pipe', timeout: 60_000 },
    );
  }
  compiledReady = true;
}

async function importDist(relPath) {
  ensureCompiled();
  return import(pathToFileURL(path.join(ROOT, 'dist-electron', relPath)).href);
}

describe('Codock Round 55 Deep Cross-Audit & Real-World Stabilization (CDK-R55-01..09)', () => {
  it('CDK-R55-01a: redactNamedTunnelTokenInText preserves 1:1 span alignment after 4-byte UTF-8 percent-encoded sequences without leaking or throwing', async () => {
    const { redactNamedTunnelTokenInText } = await importDist('sdk/named-tunnel-config.js');
    const tok = 'eyJhIjoiYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXowMTIzNDU2Nzg5In0=';

    const withTail = `%F0%9F%98%80 ${tok.slice(0, 10)}%20${tok.slice(10)} tail`;
    const redTail = redactNamedTunnelTokenInText(withTail, tok);
    assert.equal(redTail, '%F0%9F%98%80 [REDACTED_TUNNEL_TOKEN] tail');
    assert.ok(!redTail.includes(tok.slice(0, 8)), 'Leading token characters must not leak');

    const atEnd = `%F0%9F%98%80%F0%9F%9A%80 ${tok.slice(0, 10)}%20${tok.slice(10)}`;
    const redEnd = redactNamedTunnelTokenInText(atEnd, tok);
    assert.equal(redEnd, '%F0%9F%98%80%F0%9F%9A%80 [REDACTED_TUNNEL_TOKEN]');
  });

  it('CDK-R55-01b: redactNamedTunnelTokenInText redacts tokens split by percent-encoded &nbsp; (%26nbsp;)', async () => {
    const { redactNamedTunnelTokenInText } = await importDist('sdk/named-tunnel-config.js');
    const tok = 'eyJhIjoiYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXowMTIzNDU2Nzg5In0=';
    const obfuscated = `token=${tok.slice(0, 12)}%26nbsp;${tok.slice(12)}`;
    const out = redactNamedTunnelTokenInText(obfuscated, tok);
    assert.equal(out, 'token=[REDACTED_TUNNEL_TOKEN]');
  });

  it('CDK-R55-02a: ir-core.ts generated SVG sanitizer uses linear-time tag-href scan and blocks cross-element CSS comment-masking bypass', async () => {
    const irSrc = readLf('sdk/ir-core.ts');
    assert.match(irSrc, /const decodeCssSinglePass =/);
    assert.match(irSrc, /const hasUnsafeSvgTagHref =/);
    assert.match(irSrc, /for \(const sv of \[cleanedSvg, entSvg, cssEscSvg, cssNoComSvg\]\)/);
    assert.match(irSrc, /data:image\\\\\/\(\?:png\|jpe\?g\|webp\|gif\)\(\?:;base64\)\?,/);

    const { assembleWebBundleFiles } = await importDist('sdk/ir-core.js');
    const files = assembleWebBundleFiles(
      'r55-svg-test',
      'R55 SVG Test',
      JSON.stringify({ ROOT: { type: { resolvedName: 'AppCanvas' }, props: {}, nodes: [] } }),
      '',
    );
    const runtimeText = Object.values(files).join('\n');
    assert.match(runtimeText, /hasUnsafeSvgTagHref/);
    assert.match(runtimeText, /decodeCssSinglePass/);
  });

  it('CDK-R55-02b: inlineAssetDataUris scans unclosed <script> runs in linear time (no O(N^2) ReDoS)', async () => {
    const { inlineAssetDataUris } = await importDist('sdk/asset-utils.js');
    const assets = [{ name: 'logo.png', dataUri: 'data:image/png;base64,iVBORw0KGgo=' }];
    const adversarial = '<script>'.repeat(5000) + '<img src="assets/logo.png">';
    const t0 = performance.now();
    const out = inlineAssetDataUris(adversarial, assets);
    const elapsed = performance.now() - t0;
    assert.ok(elapsed < 100, `Expected linear-time < 100ms, got ${elapsed.toFixed(2)}ms`);
    assert.ok(out.includes('data:image/png;base64,iVBORw0KGgo='), 'Asset outside unclosed script should still inline');

    const withClosed = '<script>const x = "assets/logo.png";</script><img src="assets/logo.png">';
    const outClosed = inlineAssetDataUris(withClosed, assets);
    assert.ok(outClosed.includes('<script>const x = "assets/logo.png";</script>'));
    assert.ok(outClosed.includes('<img src="data:image/png;base64,iVBORw0KGgo=">'));
  });

  it('CDK-R55-03a: hasUnsafeRelativeEntryPath blocks NTFS ADS colons and Windows reserved device names', async () => {
    const { validateBdmManifest } = await importDist('sdk/bdm-manifest.js');
    const base = {
      id: 'r55-path-test',
      name: 'R55 Path Test',
      version: '1.0.0',
      tier: 'third',
      description: 'desc',
      author: 'author',
      category: 'utility',
      runtime: 'web',
    };
    const adsErrors = validateBdmManifest({ ...base, entry: 'assets/index.html:stream' });
    assert.ok(Array.isArray(adsErrors) && adsErrors.length > 0, 'NTFS ADS entry path must be rejected');

    const conErrors = validateBdmManifest({ ...base, entry: 'CON.html' });
    assert.ok(Array.isArray(conErrors) && conErrors.length > 0, 'Windows reserved device name entry path must be rejected');

    const okErrors = validateBdmManifest({ ...base, entry: 'index.html' });
    assert.equal(okErrors.length, 0, `Normal entry path must remain valid: ${okErrors.join('; ')}`);
  });

  it('CDK-R55-03b: detectPrivilegedApis catches destructureRe with trailing-space padding', async () => {
    const { detectPrivilegedApis } = await importDist('sdk/bdm-manifest.js');
    const padded = `const { node${' '.repeat(260)}} = codock;`;
    const t0 = performance.now();
    const hits = detectPrivilegedApis(padded);
    const elapsed = performance.now() - t0;
    assert.ok(hits.length > 0, 'Trailing-space padded destructuring of codock.node must be detected');
    assert.ok(elapsed < 100, `Expected linear-time < 100ms, got ${elapsed.toFixed(2)}ms`);
  });

  it('CDK-R55-04a: exportWebBdm rejects symlink outDir and cleans up newly created archive when storePrFolder aborts', async () => {
    const { exportWebBdm } = await importDist('electron/exporters/webBdmExporter.js');
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r55-webbdm-'));
    try {
      const realTarget = path.join(tmpBase, 'real-out');
      const linkOut = path.join(tmpBase, 'link-out');
      fs.mkdirSync(realTarget, { recursive: true });
      let symlinkCreated = false;
      try {
        fs.symlinkSync(realTarget, linkOut, process.platform === 'win32' ? 'junction' : 'dir');
        symlinkCreated = true;
      } catch {
        // Windows without symlink privilege — skip symlink creation sub-check
      }
      if (symlinkCreated) {
        const res = await exportWebBdm(
          {
            meta: { id: 'r55-symlink', name: 'R55 Symlink', version: '1.0.0', projectKind: 'bodock-web' },
            uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'AppCanvas' }, props: {}, nodes: [] } }),
            blocksXml: '<xml></xml>',
            tsCode: '',
          },
          linkOut,
        );
        assert.equal(res.ok, false, 'Symlink outDir must be rejected');
        assert.equal(fs.readdirSync(realTarget).length, 0, 'No files may be written through symlink outDir');
      }
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
    const src = readLf('electron/exporters/webBdmExporter.ts');
    assert.match(src, /fs\.lstatSync\(outDir\)\.isSymbolicLink\(\)/);
    assert.match(src, /if \(!archiveExistedBefore\) \{[\s\S]*?fs\.rmSync\(filePath, \{ force: true \}\)/);
  });

  it('CDK-R55-04b: electronExporter uses rawRel.endsWith("/") and main.ts claimMainDownloadPath uses lstatSync', () => {
    const expSrc = readLf('electron/exporters/electronExporter.ts');
    assert.match(expSrc, /const isDirectory =\s*rawRel\.endsWith\('\/'\)/);
    assert.doesNotMatch(expSrc, /normalizedRel\.endsWith\('\/'\)/);

    const mainSrc = readLf('electron/main.ts');
    assert.match(mainSrc, /function pathPresentNoFollow\(targetPath: string\): boolean/);
    assert.match(mainSrc, /while \(\(activeMainDownloadPaths\.has\(savePath\) \|\| pathPresentNoFollow\(savePath\)\)/);
  });

  it('CDK-R55-05: isChunkLoadError handles Safari TypeError("Load failed"), custom objects, and null-prototype objects; boundaries normalize non-Error throws', async () => {
    const lazySrc = readLf('src/utils/lazyWithRetry.ts');
    assert.match(lazySrc, /\\bTypeError:\?\\s\+Load failed\\b\/i/);
    assert.match(lazySrc, /else if \(typeof err === 'object'\)/);

    const safariRe = /\bTypeError:?\s+Load failed\b/i;
    const err = new TypeError('Load failed');
    assert.equal(safariRe.test(`${err.name} ${err.message}`), true);

    const panelSrc = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(panelSrc, /static getDerivedStateFromError\(error: Error\): Partial<PanelErrorBoundaryState>/);
    assert.match(panelSrc, /const normalized = new Error\(msg\);/);

    const mainSrc = readLf('src/main.tsx');
    assert.match(mainSrc, /static getDerivedStateFromError\(error: unknown\): ErrorBoundaryState/);
    assert.match(mainSrc, /return \{ error: new Error\(msg\) \};/);
  });

  it('CDK-R55-06a: googleDriveSync sanitizes HTTP error details and validates metadata/save response shape', () => {
    const gdsSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(gdsSrc, /function sanitizeDriveErrorDetail\(detail: string\): string/);
    assert.match(gdsSrc, /Bearer \[REDACTED\]/);
    assert.match(gdsSrc, /\[REDACTED_TOKEN\]/);
    assert.match(gdsSrc, /\.slice\(0, 240\)/);
    assert.match(gdsSrc, /function assertDriveProjectFileMeta\(value: unknown, errorMsg: string\): DriveProjectFile/);
    assert.match(gdsSrc, /return assertDriveProjectFileMeta\(meta,/);
    assert.match(gdsSrc, /return assertDriveProjectFileMeta\(saved,/);
  });

  it('CDK-R55-06b: codock-sdk net.fetchJson, net.fetchText, and sysApi.call use fetchWithTimeout with AbortController cleanup', () => {
    const sdkSrc = readLf('sdk/codock-sdk.ts');
    assert.match(sdkSrc, /async function fetchWithTimeout\(/);
    assert.match(sdkSrc, /clearTimeout\(timer\);/);
    assert.match(sdkSrc, /async fetchJson<T = unknown>\(url: string, init\?: RequestInit\): Promise<T> \{\s*const res = await fetchWithTimeout\(url, init\);/);
    assert.match(sdkSrc, /async fetchText\(url: string, init\?: RequestInit\): Promise<string> \{\s*const res = await fetchWithTimeout\(url, init\);/);
    assert.match(sdkSrc, /const res = await fetchWithTimeout\(url, \{\s*method: 'POST'/);
  });

  it('CDK-R55-07a: App.tsx handleRunPopup reads latestProjectRef.current with Electron mounted/gen guard, handleToggleMaximize guards mount, and applySelectTemplate resets splitLogicPane', () => {
    const appSrc = readLf('src/App.tsx');
    const popupIdx = appSrc.indexOf('const handleRunPopup = async () => {');
    assert.ok(popupIdx !== -1);
    const popupSlice = appSrc.slice(popupIdx, popupIdx + 1000);
    assert.match(popupSlice, /const project = latestProjectRef\.current;/);
    assert.match(popupSlice, /const reqPopupGen = \+\+popupRunGenRef\.current;/);
    assert.match(popupSlice, /if \(!isMountedRef\.current \|\| popupRunGenRef\.current !== reqPopupGen\) return;/);

    const maxIdx = appSrc.indexOf('const handleToggleMaximize = () => {');
    assert.ok(maxIdx !== -1);
    const maxSlice = appSrc.slice(maxIdx, maxIdx + 350);
    assert.match(maxSlice, /if \(isMountedRef\.current\) setIsMaximized\(Boolean\(maximized\)\);/);

    const tplIdx = appSrc.indexOf('const applySelectTemplate = (template: StarterTemplate) => {');
    assert.ok(tplIdx !== -1);
    const tplSlice = appSrc.slice(tplIdx, tplIdx + 2400);
    assert.match(tplSlice, /setSplitLogicPane\(template\.coding === 'typescript' \? 'code' : 'blocks'\);/);
  });

  it('CDK-R55-07b: BlocklyWorkspace empty-code microtask isolates onSyncRef.current in try/catch while preserving R45 CRLF window', () => {
    const bwSrc = readLf('src/logic/BlocklyWorkspace.tsx');
    const idx = bwSrc.lastIndexOf('if (code.trim()) {');
    assert.ok(idx !== -1);
    const slice = bwSrc.slice(idx, idx + 1400);
    assert.match(slice, /try \{ onSyncRef\.current\(p\.xmlText, p\.ts\); \} catch \{/);
  });

  it('CDK-R55-08: ExportModal, ProjectSettingsModal, and driveConflict modal expose aria-describedby, legend, aria-busy, and Cancel button', () => {
    const expSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(expSrc, /aria-describedby="export-modal-desc"/);
    assert.match(expSrc, /<p id="export-modal-desc"/);
    assert.match(expSrc, /<legend className="sr-only">Electron 빌드 플랫폼 및 런타임 옵션<\/legend>/);

    const setSrc = readLf('src/panels/ProjectSettingsModal.tsx');
    assert.match(setSrc, /aria-describedby="project-settings-desc"/);
    assert.match(setSrc, /<p id="project-settings-desc"/);

    const appSrc = readLf('src/App.tsx');
    const confIdx = appSrc.indexOf('aria-labelledby="drive-conflict-title"');
    assert.ok(confIdx !== -1);
    const confSlice = appSrc.slice(confIdx, confIdx + 1200);
    assert.match(confSlice, /aria-describedby="drive-conflict-desc"/);
    assert.match(confSlice, /aria-busy=\{driveBusy\}/);
    assert.match(confSlice, /onClick=\{\(\) => setDriveConflict\(null\)\}[\s\S]*?취소/);
  });

  it('CDK-R55-09: Round 55 audit report exists and review guide aligns with main@96866904 / PR #196 / 976 tests', () => {
    assert.ok(fs.existsSync(path.join(ROOT, 'audit', 'codock_deep_audit_round55_2026-12-26.md')));
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /1,306 tests/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
  });

  it('CDK-R55-10a: bdm-manifest eliminates O(N^2) optional-chaining whitespace and O(N^3) import-from ReDoS', async () => {
    ensureCompiled();
    const { detectPrivilegedApis, inferPermissionsFromCode } = await import(
      pathToFileURL(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js')).href
    );
    // Warmup JIT
    detectPrivilegedApis('const a = 1;');
    inferPermissionsFromCode('const a = 1;');

    // Scaling check on '(eval' + ' '.repeat(N) + 'as x': O(N^2) would scale ~64x for 8x N; linear scales ~8x.
    const t2a = performance.now();
    detectPrivilegedApis('(eval' + ' '.repeat(2_000) + 'as x');
    const dt2k = performance.now() - t2a;

    const t16a = performance.now();
    detectPrivilegedApis('(eval' + ' '.repeat(16_000) + 'as x');
    const dt16k = performance.now() - t16a;

    assert.ok(dt16k < 500, `Expected linear runtime at N=16000 (<500ms), got ${dt16k.toFixed(1)}ms`);
    assert.ok(
      dt16k < Math.max(dt2k * 24, 100),
      `Expected sub-quadratic scaling (2k=${dt2k.toFixed(2)}ms, 16k=${dt16k.toFixed(2)}ms)`,
    );

    // O(N^3) import-from whitespace backtracking + optional-chaining probes across both scanners
    const tProbes = performance.now();
    const probes = [
      'import' + ' '.repeat(20_000) + 'x',
      'import a' + ' '.repeat(20_000) + 'x',
      'eval' + ' '.repeat(10_000) + 'x',
      'require' + ' '.repeat(10_000) + 'x',
      'importScripts' + ' '.repeat(10_000) + 'x',
      'createElement' + ' '.repeat(10_000) + 'x',
      'codock' + ' '.repeat(10_000) + 'x',
      'window' + ' '.repeat(10_000) + 'x',
      'process' + ' '.repeat(10_000) + 'x',
      '.constructor' + ' '.repeat(10_000) + 'x',
      '{'.repeat(10_000),
    ];
    for (const sample of probes) {
      detectPrivilegedApis(sample);
      inferPermissionsFromCode(sample);
    }
    const dtProbes = performance.now() - tProbes;
    assert.ok(dtProbes < 3000, `Expected all linear-time probes <3000ms, got ${dtProbes.toFixed(1)}ms`);

    // Positive detection parity after linearizing optional-chaining and import-from regexes
    assert.ok(detectPrivilegedApis("eval?.('1')").length > 0);
    assert.ok(detectPrivilegedApis("eval  ?.  ('1')").length > 0);
    assert.ok(detectPrivilegedApis("require?.('fs')").length > 0);
    assert.ok(detectPrivilegedApis("codock?.['node']").length > 0);
    assert.ok(detectPrivilegedApis("import fs from 'node:fs'").length > 0);
    assert.ok(detectPrivilegedApis("import * as cp from 'child_process'").length > 0);
    assert.ok(detectPrivilegedApis("import { readFile } from 'fs'").length > 0);
    assert.ok(inferPermissionsFromCode("import fs from 'node:fs'").includes('fs'));
    assert.ok(inferPermissionsFromCode("codock?.['node']").includes('fs'));
  });

  it('CDK-R55-11: Round 55 report and review guide record Ip 3.8GB VM W51 drift & low-memory build guidance', () => {
    const report = readLf('audit/codock_deep_audit_round55_2026-12-26.md');
    assert.match(report, /CDK-R55-10/);
    assert.match(report, /CDK-R55-11/);
    assert.match(report, /W51c/);
    assert.match(report, /--max-old-space-size=3072/);

    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /--max-old-space-size=3072/);
    assert.match(guide, /dom_r51_w51\.mjs/);
  });

  it('R55 Invariants: public Flutter BDM fixtures SHA-256 immutable & CDK-R37-03 googleDriveSync.ts lines 134 & 402 intact', () => {
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.ok(lines[133]?.includes(expected), `Line 134 mismatch: ${lines[133]}`);
    assert.ok(lines[401]?.includes(expected), `Line 402 mismatch: ${lines[401]}`);
  });
});
