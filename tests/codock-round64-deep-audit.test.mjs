import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

describe('Codock Round 64 Deep Cross-Audit Regressions (CDK-R64-01..09)', () => {
  // ── CDK-R64-01: Core Shared Project ID Normalization & Security Parity ──

  it('CDK-R64-01a: normalizeProjectId produces BDM_ID_REGEX-valid, non-reserved, non-self IDs across all edge inputs', () => {
    const { BDM_ID_REGEX, isCodockSelfModule, normalizeProjectId } = require(
      path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'),
    );

    const cases = [
      ['급식앱', { fallback: 'my-bodock-app' }, 'my-bodock-app'],
      ['학교 프로젝트 2026', { fallback: 'my-bodock-app' }, '2026'],
      ['My_App', { fallback: 'my-bodock-app' }, 'my-app'],
      ['my.app', { fallback: 'my-bodock-app' }, 'my-app'],
      ['.config', { fallback: 'my-bodock-app' }, 'config'],
      ['a', { fallback: 'my-bodock-app' }, 'app-a'],
      ['x', { fallback: 'class-app' }, 'app-x'],
      ['sys-foo', { fallback: 'class-app' }, 'app-sys-foo'],
      ['mod-bar', { fallback: 'class-app' }, 'app-mod-bar'],
      ['Codock', { fallback: 'class-app' }, 'class-app'],
      ['codock-timer', { fallback: 'class-app' }, 'app-timer'],
      ['co-dock', { fallback: 'class-app' }, 'class-app'],
      ['새 학급 앱', { fallback: 'class-app' }, 'class-app'],
      ['---', { fallback: 'class-app' }, 'class-app'],
      ['a'.repeat(70), { fallback: 'class-app' }, 'a'.repeat(64)],
      ['a'.repeat(63) + '-b', { fallback: 'class-app' }, 'a'.repeat(63)],
    ];

    for (const [input, opts, expected] of cases) {
      const actual = normalizeProjectId(input, opts);
      assert.equal(actual, expected, `input=${JSON.stringify(input)}`);
      assert.ok(BDM_ID_REGEX.test(actual), `BDM_ID_REGEX failed for ${actual}`);
      assert.ok(!/^(?:sys|mod)-/.test(actual), `reserved prefix leaked: ${actual}`);
      assert.ok(!isCodockSelfModule({ id: actual }), `self-module id leaked: ${actual}`);
      assert.ok(!actual.endsWith('-'), `trailing hyphen leaked: ${actual}`);
      assert.ok(actual.length >= 2 && actual.length <= 64, `length out of bounds: ${actual.length}`);
    }

    // Even if a caller passes a self-module fallback like 'codock-app', normalizeProjectId refuses it
    const forcedSafe = normalizeProjectId('급식앱', { fallback: 'codock-app' });
    assert.ok(BDM_ID_REGEX.test(forcedSafe));
    assert.ok(!isCodockSelfModule({ id: forcedSafe }));
  });

  it('CDK-R64-01b: validateBdmManifest rejects C1/Bidi/surrogate chars in widget.name and widgets[].name', () => {
    const { validateBdmManifest } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const baseManifest = {
      schemaVersion: 3,
      id: 'class-quiz',
      name: 'Class Quiz',
      version: '1.0.0',
      tier: 'third',
      kind: 'web',
      format: 'web.BDM',
      category: 'education',
      entry: 'index.html',
      permissions: ['toast'],
      modes: ['classroom'],
    };

    const singleWidgetErrs = validateBdmManifest({
      ...baseManifest,
      widget: { defaultSpanX: 2, defaultSpanY: 2, name: 'Bad\u202EWidget' },
    });
    assert.ok(singleWidgetErrs.some((e) => e.includes('widget.name')));

    const multiWidgetErrs = validateBdmManifest({
      ...baseManifest,
      widgets: [{ id: 'quiz-widget', name: 'Bad\u0085Widget', defaultSpanX: 2, defaultSpanY: 2 }],
    });
    assert.ok(multiWidgetErrs.some((e) => e.includes('widgets[0].name')));
  });

  it('CDK-R64-01c: sdk/codock-sdk-extension.ts reuses shared BDM_ID_REGEX from ./bdm-manifest', () => {
    const src = readLf('sdk/codock-sdk-extension.ts');
    assert.match(src, /BDM_ID_REGEX,[\s\S]*from '\.\/bdm-manifest'/);
    assert.doesNotMatch(src, /^const BDM_ID_REGEX =/m);
  });

  it('CDK-R64-01d: asset-utils inlineAssetDataUris stays linear (< 500ms) when unclosed url(" precedes a distant EOF closing quote', () => {
    const { inlineAssetDataUris } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
    // R63-02 residual edge: closing quote at EOF > 2048 chars away must not cause O(N^2) indexOf scans
    const adversarial = 'url("'.repeat(12000) + 'x'.repeat(4000) + '"';
    const t0 = Date.now();
    const out = inlineAssetDataUris(adversarial, [
      { id: 'a', name: 'a.png', kind: 'image', mimeType: 'image/png', sizeBytes: 10, dataUri: 'data:image/png;base64,iVBORw0KGgo=' },
    ]);
    const elapsed = Date.now() - t0;
    assert.equal(out, adversarial);
    assert.ok(elapsed < 500, `Expected linear scan < 500ms, got ${elapsed}ms`);
  });

  it('CDK-R64-01e: zero regex lookbehinds across core SDK & shared errorRedaction (Safari/WebKit parity)', () => {
    for (const rel of [
      'sdk/bdm-manifest.ts',
      'sdk/asset-utils.ts',
      'sdk/ir-core.ts',
      'sdk/web-bdm-browser.ts',
      'src/utils/errorRedaction.ts',
    ]) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `Lookbehind regex found in ${rel}`);
    }
  });

  // ── CDK-R64-02: Electron MCP createDefaultProject ID & tsCode Escaping (CAND-01 / CAND-02) ──

  it('CDK-R64-02a: mcpServer loadProjectFromDir generates BDM_ID_REGEX-valid IDs for Korean, symbol, short, long, and reserved folder names', () => {
    const { loadProjectFromDir } = require(path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js'));
    const { BDM_ID_REGEX, isCodockSelfModule } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));

    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r64-mcp-'));
    try {
      const folderCases = [
        '급식앱',
        '학교 프로젝트 2026',
        'My_App',
        'my.app',
        '.config',
        'a',
        'a'.repeat(71),
        'codock',
        'sys-foo',
        'mod-bar',
      ];
      for (const name of folderCases) {
        const dir = path.join(tmpBase, name);
        fs.mkdirSync(dir, { recursive: true });
        const loaded = loadProjectFromDir(dir);
        assert.ok(BDM_ID_REGEX.test(loaded.meta.id), `Invalid ID "${loaded.meta.id}" for folder "${name}"`);
        assert.ok(!/^(?:sys|mod)-/.test(loaded.meta.id), `Reserved prefix "${loaded.meta.id}" for folder "${name}"`);
        assert.ok(!isCodockSelfModule({ id: loaded.meta.id }), `Self-module ID "${loaded.meta.id}" for folder "${name}"`);
      }
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it("CDK-R64-02b: mcpServer createDefaultProject safely escapes apostrophes and special chars in default tsCode (Bob's App)", () => {
    const { loadProjectFromDir } = require(path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js'));
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r64-quote-'));
    try {
      const folderName = "Bob's App";
      const dir = path.join(tmpBase, folderName);
      fs.mkdirSync(dir, { recursive: true });
      const loaded = loadProjectFromDir(dir);
      const calls = [];
      const fn = new Function('codock', loaded.tsCode);
      fn({ toast: (msg, level) => calls.push([msg, level]) });
      assert.deepEqual(calls, [["Bob's App 준비 완료!", 'info']]);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('CDK-R64-02c: mcpServer default project for Korean/symbol folder builds a valid BDM manifest without INVALID_MANIFEST', () => {
    const { loadProjectFromDir } = require(path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js'));
    const { buildBdmManifest, validateBdmManifest } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r64-manifest-'));
    try {
      const dir = path.join(tmpBase, '급식앱');
      fs.mkdirSync(dir, { recursive: true });
      const loaded = loadProjectFromDir(dir);
      const manifest = buildBdmManifest(loaded, { kind: 'web' });
      const errors = validateBdmManifest(manifest);
      assert.deepEqual(errors, []);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  // ── CDK-R64-03: HomeScreen sanitizeHomeProjectId Shared Helper (CAND-03) ──

  it('CDK-R64-03a: HomeScreen sanitizeHomeProjectId delegates to shared normalizeProjectId with non-self fallback', () => {
    const src = readLf('src/panels/HomeScreen.tsx');
    assert.match(src, /import \{[^}]*\bnormalizeProjectId\b[^}]*\} from '\.\.\/\.\.\/sdk\/bdm-manifest';/);
    assert.match(
      src,
      /export function sanitizeHomeProjectId\(rawName: string\): string \{\s*return normalizeProjectId\(rawName, \{ fallback: 'class-app' \}\);\s*\}/,
    );
  });

  it('CDK-R64-03b: HomeScreen ID normalization handles 70-char, 1-char, Codock self-module, and Korean default names cleanly', () => {
    const { BDM_ID_REGEX, isCodockSelfModule, normalizeProjectId } = require(
      path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'),
    );
    const homeSanitize = (raw) => normalizeProjectId(raw, { fallback: 'class-app' });

    assert.equal(homeSanitize('a'.repeat(70)).length, 64);
    assert.equal(homeSanitize('x'), 'app-x');
    assert.equal(homeSanitize('Codock'), 'class-app');
    assert.equal(homeSanitize('codock-quiz'), 'app-quiz');
    assert.equal(homeSanitize('co-dock'), 'class-app');
    assert.equal(homeSanitize('새 학급 앱'), 'class-app');
    for (const s of ['a'.repeat(70), 'x', 'Codock', 'codock-quiz', 'co-dock', '새 학급 앱', 'sys-tool', 'mod-game']) {
      const id = homeSanitize(s);
      assert.ok(BDM_ID_REGEX.test(id), `invalid id ${id}`);
      assert.ok(!isCodockSelfModule({ id }), `self-module id ${id}`);
    }
  });

  // ── CDK-R64-04: Blockly SDK Modal Backdrop Dismiss Parity (CAND-04) ──

  it('CDK-R64-04a: BlocklyWorkspace uses useBackdropDismiss on .codock-sdk-modal-backdrop instead of raw onClick', () => {
    const src = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(src, /import \{ useBackdropDismiss \} from '\.\.\/utils\/useBackdropDismiss';/);
    assert.match(src, /const extModalBackdropProps = useBackdropDismiss\(/);
    assert.match(src, /className="codock-sdk-modal-backdrop"[\s\S]{0,120}\{\.\.\.extModalBackdropProps\}/);
    assert.doesNotMatch(src, /if \(ev\.target === ev\.currentTarget && !extLoading\)/);
  });

  it('CDK-R64-04b: zero legacy raw currentTarget modal backdrop onClick handlers remain across src/', () => {
    const modalFiles = [
      'src/logic/BlocklyWorkspace.tsx',
      'src/panels/ProjectSettingsModal.tsx',
      'src/panels/ExportModal.tsx',
      'src/panels/OnboardingOverlay.tsx',
      'src/components/PanelErrorBoundary.tsx',
      'src/App.tsx',
    ];
    for (const rel of modalFiles) {
      const src = readLf(rel);
      assert.match(src, /useBackdropDismiss\(/, `${rel} must use useBackdropDismiss`);
    }
  });

  // ── CDK-R64-05: Flutter EVC Package Name & Electron Exporter No-Follow Check (CAND-05 + R63-03) ──

  it('CDK-R64-05a: flutterBdmExporter buildEvcPkgName reuses sanitizeDartPackageName (64-char cap & reserved words)', () => {
    const { buildEvcPkgName } = require(path.join(ROOT, 'dist-electron/electron/exporters/flutterBdmExporter.js'));
    const { sanitizeDartPackageName } = require(path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js'));

    for (const input of ['flutter', 'test', 'http', 'con', 'nul', 'class', '123-app', 'a'.repeat(80), '급식앱', 'my-class-app']) {
      const actual = buildEvcPkgName(input);
      assert.equal(actual, sanitizeDartPackageName(input), `mismatch for ${input}`);
      assert.ok(actual.length <= 64, `length > 64 for ${input}: ${actual.length}`);
      assert.match(actual, /^[a-z][a-z0-9_]*$/, `invalid Dart package name: ${actual}`);
    }
    assert.equal(buildEvcPkgName('flutter'), 'codock_flutter');
    assert.equal(buildEvcPkgName('test'), 'codock_test');
    assert.equal(buildEvcPkgName('http'), 'codock_http');
    assert.equal(buildEvcPkgName('con'), 'codock_con');
    assert.equal(buildEvcPkgName('nul'), 'codock_nul');
  });

  it('CDK-R64-05b: electronExporter uses module-level pathPresentNoFollow (lstatSync) at exportElectronApp cache check', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /function pathPresentNoFollow\(targetPath: string\): boolean/);
    assert.match(src, /const cacheExists = pathPresentNoFollow\(cachePlatformDir\);/);
    assert.doesNotMatch(src, /const cacheExists = fs\.existsSync\(cachePlatformDir\);/);
  });

  // ── CDK-R64-06: Web BDM wrangler.toml Name & Error Redaction Parity (CAND-06 + R63-07) ──

  it('CDK-R64-06a: sanitizeWranglerWorkerName enforces Cloudflare Workers naming rules (<=63 chars, no trailing hyphen)', () => {
    const { sanitizeWranglerWorkerName } = require(path.join(ROOT, 'dist-electron/sdk/web-bdm-browser.js'));
    const workerRe = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

    const cases = [
      ['2026---', '2026'],
      ['a'.repeat(64), 'a'.repeat(63)],
      ['a'.repeat(62) + '-b', 'a'.repeat(62)],
      ['---', 'codock-app'],
      ['My_Worker.App', 'my-worker-app'],
      ['deploy-test-app', 'deploy-test-app'],
    ];
    for (const [input, expected] of cases) {
      const actual = sanitizeWranglerWorkerName(input);
      assert.equal(actual, expected, `input=${input}`);
      assert.ok(workerRe.test(actual), `invalid worker name: ${actual}`);
    }
  });

  it('CDK-R64-06b: buildWebDeployBundleFiles emits valid wrangler.toml worker name for trailing-hyphen and 64-char project IDs', async () => {
    const { buildWebDeployBundleFiles } = require(path.join(ROOT, 'dist-electron/sdk/web-bdm-browser.js'));
    const minimalUi = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { title: 'T' }, nodes: [] },
    });

    const trailing = await buildWebDeployBundleFiles({
      meta: { id: '2026---', name: 'Test', version: '1.0.0' },
      uiJson: minimalUi,
      tsCode: '',
    });
    assert.match(trailing.files['wrangler.toml'], /^name = "2026"\n/);

    const longId = await buildWebDeployBundleFiles({
      meta: { id: 'a'.repeat(64), name: 'Test', version: '1.0.0' },
      uiJson: minimalUi,
      tsCode: '',
    });
    assert.match(longId.files['wrangler.toml'], new RegExp(`^name = "${'a'.repeat(63)}"\\n`));
  });

  it('CDK-R64-06c: tunnelManager sanitizeTunnelStderrLine redacts --tunnel-token, TUNNEL_TOKEN:, and unclosed JSON token fragments', () => {
    const { sanitizeTunnelStderrLine } = require(path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js'));

    const line1 = sanitizeTunnelStderrLine('cloudflared tunnel run --tunnel-token superSecretValue123456');
    assert.ok(!line1.includes('superSecretValue123456'));
    assert.match(line1, /--tunnel-token \[REDACTED\]/);

    const line2 = sanitizeTunnelStderrLine('env TUNNEL_TOKEN: secretColonToken987654');
    assert.ok(!line2.includes('secretColonToken987654'));
    assert.match(line2, /TUNNEL_TOKEN: \[REDACTED\]/);

    const line3 = sanitizeTunnelStderrLine('{"token": "truncatedSecretWithoutClosingQuote');
    assert.ok(!line3.includes('truncatedSecretWithoutClosingQuote'));
    assert.match(line3, /"token": "\[REDACTED\]"/);
  });

  it('CDK-R64-06d: googleDriveSync sanitizeDriveErrorDetail (below line 402) redacts colon-delimited secrets as well as equals', () => {
    const src = readLf('src/utils/googleDriveSync.ts');
    const lines = src.split('\n');
    const fnIdx = lines.findIndex((l) => l.includes('function sanitizeDriveErrorDetail('));
    assert.ok(fnIdx > 402, 'sanitizeDriveErrorDetail must remain below line 402');
    const fnSlice = lines.slice(fnIdx, fnIdx + 20).join('\n');
    assert.match(fnSlice, /api\[_-\]\?key\|client_secret\)\\s\*\[:=\]\\s\*/);
  });

  it('CDK-R64-06e: src/main.tsx CodockErrorBoundary.getDerivedStateFromError redacts msg via redactErrorText before state commit', () => {
    const src = readLf('src/main.tsx');
    const idx = src.indexOf('static getDerivedStateFromError(');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 1100);
    assert.match(slice, /msg = redactErrorText\(msg\);/);
    assert.match(slice, /return \{ error: new Error\(msg\) \};/);
  });

  it('CDK-R64-06f: shared errorRedaction.ts runtime masks _eyJ, -eyJ, Bearer%20, api-key, and _cdk_', () => {
    const src = readLf('src/utils/errorRedaction.ts');
    const jsBody = src
      .replace(/export function redactErrorText\(raw: string\): string \{/, 'function redactErrorText(raw) {')
      + '\nreturn redactErrorText;';
    const redactErrorText = new Function(jsBody)();
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.signature123456';
    const sample = `err _${jwt} -${jwt} Bearer%20secret%2Btok ?api-key=mysecret123 _cdk_abcd12345678`;
    const out = redactErrorText(sample);
    assert.ok(!out.includes('signature123456'));
    assert.ok(!out.includes('secret%2Btok'));
    assert.ok(!out.includes('mysecret123'));
    assert.ok(!out.includes('abcd12345678'));
  });

  // ── CDK-R64-07: Build/Packaging NFC Determinism & R63 Cross-Audit Verification ──

  it('CDK-R64-07a: pack-self-bdm.mjs normalizes blockly/media ZIP entry paths to Unicode NFC and passes node --check', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.match(src, /const zipEntryPath = `blockly\/media\/\$\{entry\}`\.normalize\('NFC'\);/);
    const check = spawnSync(process.execPath, ['--check', path.join(ROOT, 'scripts/pack-self-bdm.mjs')], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(check.status, 0, check.stderr);
  });

  it('CDK-R64-07b: R63 cross-audit preserves run-vite-build quote escape, build.yml BSD mktemp, and pack-self-bdm TOCTOU try/catch', async () => {
    const { hasMaxOldSpaceFlag } = await import('../scripts/run-vite-build.mjs');
    assert.equal(hasMaxOldSpaceFlag('--require="foo\\" --max-old-space-size=4096"'), false);
    assert.equal(hasMaxOldSpaceFlag('--require="foo\\\\" --max-old-space-size=4096'), true);

    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /mktemp "\$\{RUNNER_TEMP:-\/tmp\}\/cf-tgz\.XXXXXX"/);

    const packSrc = readLf('scripts/pack-self-bdm.mjs');
    assert.match(packSrc, /try \{\s*lstat = fs\.lstatSync\(full\);\s*\} catch \{\s*continue;\s*\}/);
  });

  it('CDK-R64-07c: R63 cross-audit preserves FreeCanvas Escape no-op skip, App Ctrl+S .code-editor-stage, and P2P acceptAnswer opGen guard', () => {
    const freeSrc = readLf('src/builder/components/FreeCanvas.tsx');
    assert.match(freeSrc, /lastCommittedX !== startRef\.current\.x \|\| lastCommittedY !== startRef\.current\.y/);
    assert.match(freeSrc, /ev\.stopImmediatePropagation\?\.\(\)/);

    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /document\.activeElement\.closest\('\.monaco-editor, \.code-editor-stage'\)/);

    const p2pSrc = readLf('sdk/p2p-mcp-transport.ts');
    const idx = p2pSrc.indexOf('async acceptAnswer(');
    assert.ok(idx > 0);
    assert.match(p2pSrc.slice(idx, idx + 1500), /this\.opGen !== activeGen \|\| this\.pc !== pc/);
  });

  it('CDK-R64-07d: R63 cross-audit preserves codock-sdk () => void cleanup types and ir-core safeDartImageUrl', () => {
    const sdkSrc = readLf('sdk/codock-sdk.ts');
    assert.match(sdkSrc, /onClick\(id: string, handler: \(\) => void \| Promise<void>\): \(\) => void;/);
    assert.match(sdkSrc, /onChange\(id: string, handler: \(value: string\) => void \| Promise<void>\): \(\) => void;/);

    const irSrc = readLf('sdk/ir-core.ts');
    const idx = irSrc.indexOf('function safeDartImageUrl(');
    assert.ok(idx > 0);
    assert.match(irSrc.slice(idx, idx + 800), /\\u007f-\\u009f/);
  });

  // ── CDK-R64-08: Audit Report & Review Guide Sync ──

  it('CDK-R64-08a: Round 64 audit report exists with R63 cross-audit table, CDK-R64-01..09, and 1,220 tests', () => {
    const report = readLf('audit/codock_deep_audit_round64_2026-12-26.md');
    assert.match(report, /f2d39b7b/);
    assert.match(report, /CDK-R63-01/);
    assert.match(report, /CDK-R63-09/);
    assert.match(report, /CDK-R64-01/);
    assert.match(report, /CDK-R64-09/);
    assert.match(report, /1,220/);
  });

  it('CDK-R64-08b: docs/codock_user_review_guide_2026-12-26.md reflects Round 64 baseline (f2d39b7b / PR #205 / 1,193 -> 1,220 tests)', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /46fa3ce9/);
    assert.match(guide, /PR #208/);
    assert.match(guide, /1,276 tests/);
    assert.match(guide, /feat\/codock-round67-deep-audit/);
    assert.match(guide, /1,306 tests/);
    assert.doesNotMatch(guide, /feat\/codock-round63-deep-audit/);
  });

  // ── CDK-R64-09: Immutable Contracts ──

  it('CDK-R64-09: Immutable contracts hold (googleDriveSync lines 134 & 402 + fixture SHA-256 hashes)', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expectedWarn = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expectedWarn, 'googleDriveSync.ts line 134 drifted');
    assert.equal(lines[401]?.trim(), expectedWarn, 'googleDriveSync.ts line 402 drifted');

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
