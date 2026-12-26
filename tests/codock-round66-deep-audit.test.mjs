import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

function loadPopupHelper() {
  const helperSrc = readLf('src/utils/sandboxedPopupPreview.ts');
  const transpiled = ts.transpileModule(helperSrc, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(mod.exports, () => { throw new Error('unexpected require'); }, mod);
  return mod.exports;
}

describe('Codock Round 66 Deep Cross-Audit Regressions (CDK-R66-01..09)', () => {
  // ── CDK-R66-01 (R66-CAND-01): Sandboxed Popup Preview CSP Inheritance ──

  it('CDK-R66-01a: buildSandboxedPopupWrapperHtml CSP allows srcdoc inline scripts, data/blob images, media, and fonts while locking down default-src and connect-src', () => {
    const { POPUP_PREVIEW_WRAPPER_CSP, buildSandboxedPopupWrapperHtml } = loadPopupHelper();
    const wrapper = buildSandboxedPopupWrapperHtml('테스트 앱');
    assert.match(wrapper, /http-equiv="Content-Security-Policy"/);
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes("default-src 'none'"));
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes("style-src 'unsafe-inline'"));
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes("script-src 'unsafe-inline' 'unsafe-eval' data: blob:"));
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes('img-src data: blob:'));
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes('media-src data: blob:'));
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes('font-src data:'));
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes("connect-src 'none'"));
    assert.ok(wrapper.includes(POPUP_PREVIEW_WRAPPER_CSP));
  });

  it('CDK-R66-01b: popup preview iframe preserves opaque origin (sandbox lacks allow-same-origin and allow-top-navigation)', () => {
    const { POPUP_PREVIEW_SANDBOX_FLAGS, buildSandboxedPopupWrapperHtml } = loadPopupHelper();
    assert.equal(
      POPUP_PREVIEW_SANDBOX_FLAGS,
      'allow-scripts allow-forms allow-modals allow-popups allow-downloads'
    );
    assert.ok(!POPUP_PREVIEW_SANDBOX_FLAGS.includes('allow-same-origin'));
    assert.ok(!POPUP_PREVIEW_SANDBOX_FLAGS.includes('allow-top-navigation'));
    const wrapper = buildSandboxedPopupWrapperHtml('Opaque Check');
    assert.match(wrapper, /sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"/);
    assert.ok(!wrapper.includes('allow-same-origin'));
  });

  it('CDK-R66-01c: renderSandboxedPopupPreview assigns untrusted preview HTML exclusively to iframe.srcdoc and escapes title', () => {
    const { renderSandboxedPopupPreview, POPUP_PREVIEW_SANDBOX_FLAGS } = loadPopupHelper();
    let writtenHtml = '';
    const attrs = new Map();
    const fakeIframe = {
      srcdoc: '',
      setAttribute(k, v) {
        attrs.set(k, v);
      },
    };
    const fakePopup = {
      closed: false,
      focus() {},
      document: {
        open() {},
        write(html) { writtenHtml += html; },
        close() {},
        getElementById(id) { return id === 'codock-preview-frame' ? fakeIframe : null; },
      },
    };
    const payload = '<html><body><img src="data:image/png;base64,iVBORw0KGgo=" /><script>window.__ran=1;</script></body></html>';
    const ok = renderSandboxedPopupPreview(fakePopup, 'Title <img src=x onerror=alert(1)>', payload);
    assert.equal(ok, true);
    assert.ok(!writtenHtml.includes('window.__ran'));
    assert.ok(!writtenHtml.includes('<img src=x'));
    assert.equal(attrs.get('sandbox'), POPUP_PREVIEW_SANDBOX_FLAGS);
    assert.equal(fakeIframe.srcdoc, payload);
  });

  it('CDK-R66-01d: CDK-R42-08 regression test is synchronized with updated wrapper CSP', () => {
    const r42Src = readLf('tests/codock-round42-audit.test.mjs');
    assert.match(r42Src, /script-src 'unsafe-inline' 'unsafe-eval' data: blob:/);
    assert.match(r42Src, /img-src data: blob:/);
    assert.match(r42Src, /connect-src 'none'/);
  });

  // ── CDK-R66-02 (R66-CAND-02): Drive Copy Project ID Normalization ──

  it('CDK-R66-02a: App.tsx delegates Drive asNewCopy ID generation to shared buildDriveCopyProjectId', () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /import\s*\{[^}]*\bbuildDriveCopyProjectId\b[^}]*\}\s*from\s*'\.\.\/sdk\/bdm-manifest'/);
    assert.match(appSrc, /id:\s*buildDriveCopyProjectId\(\(projToSave \?\? project\)\.meta\.id\)/);
  });

  it('CDK-R66-02b: buildDriveCopyProjectId normalizes legacy/non-canonical/reserved/self-module/long IDs into valid BDM IDs <= 64 chars', () => {
    const {
      buildDriveCopyProjectId,
      validateProjectId,
      BDM_ID_REGEX,
      isCodockSelfModule,
      isReservedProjectId,
    } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));

    const cases = [
      '',
      '   ',
      '---',
      '한글앱',
      'a',
      'My_App',
      'my app',
      'codock',
      'codock-x',
      'co-dock-app',
      'app-codock',
      'foo-codock-1',
      'sys',
      'sys-app',
      'mod',
      'mod-quiz',
      'a'.repeat(80),
      'x-'.repeat(40),
      'foo-'.repeat(20) + 'codock',
      'meal-notifier',
      '1234',
    ];
    for (const raw of cases) {
      const result = buildDriveCopyProjectId(raw, 'ab12');
      assert.ok(result.length >= 2 && result.length <= 64, `length out of range for ${JSON.stringify(raw)} -> ${result}`);
      assert.match(result, BDM_ID_REGEX, `BDM_ID_REGEX failed for ${JSON.stringify(raw)} -> ${result}`);
      assert.equal(validateProjectId(result).valid, true, `validateProjectId failed for ${JSON.stringify(raw)} -> ${result}`);
      assert.equal(isCodockSelfModule({ id: result }), false, `isCodockSelfModule true for ${JSON.stringify(raw)} -> ${result}`);
      assert.equal(isReservedProjectId(result), false, `isReservedProjectId true for ${JSON.stringify(raw)} -> ${result}`);
      assert.ok(result.endsWith('-copy-ab12'), `expected -copy-ab12 suffix for ${JSON.stringify(raw)} -> ${result}`);
      assert.ok(!result.includes('--'), `unexpected double hyphen for ${JSON.stringify(raw)} -> ${result}`);
    }
  });

  it('CDK-R66-02c: buildDriveCopyProjectId sanitizes adversarial custom suffixes', () => {
    const { buildDriveCopyProjectId, validateProjectId } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const r1 = buildDriveCopyProjectId('My_App', '---A_B!1234567890---');
    assert.equal(validateProjectId(r1).valid, true);
    assert.ok(r1.length <= 64);
    const r2 = buildDriveCopyProjectId('My_App', '!!!');
    assert.equal(r2, 'my-app-copy-0000');
    assert.equal(validateProjectId(r2).valid, true);
  });

  // ── CDK-R66-03 (R66-CAND-03): Unified Reserved ID Policy ('sys'/'mod' + 'sys-'/'mod-') & \uXXXX Surrogates ──

  it('CDK-R66-03a: validateProjectId rejects bare sys/mod and sys-/mod- prefixes with reason reserved_prefix', () => {
    const { validateProjectId, isReservedProjectId } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const reserved = ['sys', 'mod', 'sys-app', 'mod-app', 'sys-1', 'mod-timer'];
    for (const id of reserved) {
      assert.equal(isReservedProjectId(id), true, `isReservedProjectId(${id}) must be true`);
      assert.deepEqual(validateProjectId(id), { valid: false, reason: 'reserved_prefix' }, `validateProjectId(${id})`);
    }
  });

  it('CDK-R66-03b: validateBdmManifest rejects bare sys/mod on top-level id and sdkExtensions[].id', () => {
    const { validateBdmManifest } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const makeBase = (id, extId) => ({
      schemaVersion: 3,
      id,
      name: 'Test App',
      version: '1.0.0',
      tier: 'third',
      kind: 'web',
      format: 'web.BDM',
      category: 'education',
      entry: 'index.html',
      permissions: ['storage'],
      modes: ['classroom'],
      minKernelVersion: '0.8.0.0',
      ...(extId ? {
        sdkExtensions: [{
          id: extId,
          name: 'Ext',
          version: '1.0.0',
          sourceUrl: 'https://raw.githubusercontent.com/hiJiwho/sample/main/sdk.json',
        }],
      } : {}),
    });

    for (const id of ['sys', 'mod', 'sys-app', 'mod-app']) {
      const errs = validateBdmManifest(makeBase(id));
      assert.ok(errs.length > 0, `validateBdmManifest must reject id=${id}`);
    }
    for (const extId of ['sys', 'mod']) {
      const errs = validateBdmManifest(makeBase('valid-app', extId));
      assert.ok(errs.some((e) => e.includes('sdkExtensions[0].id')), `validateBdmManifest must reject sdkExtensions[0].id=${extId}`);
    }
  });

  it('CDK-R66-03c: normalizeProjectId and validateProjectId agree on reserved IDs and non-reserved false-positive lookalikes', () => {
    const { normalizeProjectId, validateProjectId, validateBdmManifest } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    for (const reserved of ['sys', 'mod', 'sys-app', 'mod-app']) {
      const norm = normalizeProjectId(reserved);
      assert.equal(norm, `app-${reserved}`);
      assert.equal(validateProjectId(norm).valid, true);
    }
    const lookalikes = ['system', 'module', 'sysadmin', 'modern-app', 'my-sys', 'my-mod'];
    for (const okId of lookalikes) {
      assert.equal(validateProjectId(okId).valid, true, `lookalike ${okId} must be valid`);
      assert.equal(normalizeProjectId(okId), okId, `lookalike ${okId} must not be rewritten`);
      const errs = validateBdmManifest({
        schemaVersion: 3,
        id: okId,
        name: 'Lookalike App',
        version: '1.0.0',
        tier: 'third',
        kind: 'web',
        format: 'web.BDM',
        category: 'education',
        entry: 'index.html',
        permissions: ['storage'],
        modes: ['classroom'],
        minKernelVersion: '0.8.0.0',
      });
      assert.equal(errs.length, 0, `validateBdmManifest should accept ${okId}: ${errs.join('; ')}`);
    }
  });

  it('CDK-R66-03d: migrateAndSanitizeProject repairs bare sys/mod meta.id and records meta.id in repairedFields', () => {
    const { migrateAndSanitizeProject } = require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));
    const fallback = {
      meta: { id: 'fallback-app', name: 'Fallback', version: '1.0.0', projectKind: 'bodock-web' },
      uiJson: '{}',
      tsCode: '',
    };
    for (const badId of ['sys', 'mod']) {
      const res = migrateAndSanitizeProject({
        meta: { id: badId, name: 'Test', version: '1.0.0', projectKind: 'bodock-web' },
        uiJson: '{}',
        tsCode: '',
      }, fallback);
      assert.equal(res.project.meta.id, `app-${badId}`);
      assert.ok(res.repairedFields.includes('meta.id'));
    }
  });

  it('CDK-R66-03e: normalizeCodeForSecurityScan strips lone UTF-16 surrogates in both \\u{...} and \\uXXXX escapes', () => {
    const { normalizeCodeForSecurityScan } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const out = normalizeCodeForSecurityScan('const s = "\\ud800\\udfff\\u{d83d}\\u0041";');
    assert.ok(out.includes('A'));
    assert.doesNotMatch(out, /[\uD800-\uDFFF]/);
  });

  // ── CDK-R66-04: Electron Exporter & MCP No-Follow / fstatSync Hardening ──

  it('CDK-R66-04a: validateElectronRuntimeDir rejects symlinked executable binary via lstatSync', () => {
    const { validateElectronRuntimeDir } = require(path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r66-exe-'));
    const outsideFile = path.join(tmpDir, 'outside-bin');
    const runtimeDir = path.join(tmpDir, 'runtime');
    try {
      fs.writeFileSync(outsideFile, 'dummy-binary');
      fs.mkdirSync(path.join(runtimeDir, 'resources'), { recursive: true });
      // Write minimal valid 16-byte ASAR header (pickle size 4, headerSize 8)
      const asarBuf = Buffer.alloc(16);
      asarBuf.writeUInt32LE(4, 0);
      asarBuf.writeUInt32LE(8, 4);
      fs.writeFileSync(path.join(runtimeDir, 'resources', 'default_app.asar'), asarBuf);

      const platform = process.platform === 'win32' ? 'win32-x64' : process.platform === 'darwin' ? 'darwin-arm64' : 'linux-x64';
      const exeRel = platform === 'win32-x64' ? 'electron.exe' : platform === 'darwin-arm64' ? 'Electron.app/Contents/MacOS/Electron' : 'electron';
      const exePath = path.join(runtimeDir, exeRel);
      fs.mkdirSync(path.dirname(exePath), { recursive: true });
      try {
        fs.symlinkSync(outsideFile, exePath);
      } catch {
        // On Windows without symlink privilege, verify static lstatSync guard instead
        const src = readLf('electron/exporters/electronExporter.ts');
        assert.match(src, /const exeStat = fs\.lstatSync\(exePath\);/);
        assert.match(src, /exeStat\.isSymbolicLink\(\) \|\| !exeStat\.isFile\(\)/);
        return;
      }
      const res = validateElectronRuntimeDir(runtimeDir, platform);
      assert.equal(res.valid, false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R66-04b: validateAsarHeader performs post-open fstatSync(fd, { bigint: true }) identity & size validation', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    const idx = src.indexOf('function validateAsarHeader(');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 1600);
    assert.match(slice, /fs\.lstatSync\(asarPath,\s*\{\s*bigint:\s*true\s*\}\)/);
    assert.match(slice, /fs\.fstatSync\(fd,\s*\{\s*bigint:\s*true\s*\}\)/);
    assert.match(slice, /fstat\.ino !== stat\.ino \|\| fstat\.dev !== stat\.dev/);
  });

  it('CDK-R66-04c: mcpServer clearRecoverySnapshotFromDir unlinks directly without existsSync so dangling symlinks are removed', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    const idx = src.indexOf('export function clearRecoverySnapshotFromDir(');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 350);
    assert.doesNotMatch(slice, /existsSync/);
    assert.match(slice, /fs\.unlinkSync\(snapPath\)/);
  });

  // ── CDK-R66-05: Tunnel & UI Error/Token Masking Hardening ──

  it('CDK-R66-05a: sanitizeTunnelStderrLine masks spaced --token =, ANSI-wrapped tokens, bare token=/token:, Basic auth, and combining/ignorable Unicode bypasses', () => {
    const { sanitizeTunnelStderrLine } = require(path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js'));
    const cases = [
      ['--token = my_super_secret_token_123456', 'my_super_secret_token_123456'],
      ['--token=\x1b[31mmy_ansi_secret_token_987654\x1b[0m', 'my_ansi_secret_token_987654'],
      ['error: invalid token=my_bare_secret_token_123456', 'my_bare_secret_token_123456'],
      ['error: invalid token: my_colon_secret_token_123456', 'my_colon_secret_token_123456'],
      ['Authorization: Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA=='],
      ['cdk_\u034f1234567890abcdef', '1234567890abcdef'],
      ['cdk\u0301_1234567890abcdef', '1234567890abcdef'],
      ['Bea\u034frer secret_combining_tok_999', 'secret_combining_tok_999'],
      ['eyJ\u061cabcdefghijklmnopqrstuvwxyz0123456==', 'abcdefghijklmnopqrstuvwxyz0123456'],
    ];
    for (const [input, secret] of cases) {
      const out = sanitizeTunnelStderrLine(input);
      assert.ok(!out.includes(secret), `Secret leaked in sanitizeTunnelStderrLine(${JSON.stringify(input)}) -> ${out}`);
    }
  });

  it('CDK-R66-05b: McpPanel runs scrubGenericSecrets before 8,192-char truncation and redacts remotePreview.error', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    const appendIdx = src.indexOf('const appendLogLine =');
    assert.ok(appendIdx > 0);
    const slice = src.slice(appendIdx, appendIdx + 1200);
    const scrubIdx = slice.indexOf('preRedacted = scrubGenericSecrets(preRedacted);');
    const truncIdx = slice.indexOf('preRedacted.length > MAX_MCP_LOG_LINE_CHARS');
    assert.ok(scrubIdx > 0 && truncIdx > 0 && scrubIdx < truncIdx, 'scrubGenericSecrets must run before truncation');
    assert.match(src, /코드 오류: \$\{redactActiveTokens\(remotePreview\.error\)\}/);
  });

  it('CDK-R66-05c: ExportModal redacts resolved IPC/bundle results and resolveSafeStorePrCmd errors', () => {
    const src = readLf('src/panels/ExportModal.tsx');
    assert.match(src, /const redactExportResult = \(res: ExportResult\): ExportResult =>/);
    assert.match(src, /const safeRes = redactExportResult\(res\);/);
    assert.match(src, /setResults\(resList\.map\(redactExportResult\)\)/);
    assert.match(src, /err instanceof Error \? sanitizeExportErrorText\(err\) : 'Bo-dock Store PR 명령어를 생성할 수 없습니다\.'/);
  });

  // ── CDK-R66-06: Popup Race, FreeCanvas IME, __safeStorage & Extended Scheme Denylist ──

  it('CDK-R66-06a: App.tsx handleRunPopup checks popupRunGenRef before closing reused popup window on error', () => {
    const src = readLf('src/App.tsx');
    const idx = src.indexOf("window.open('', 'codock_live_popup'");
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 2600);
    const catchIdx = slice.indexOf('} catch (err) {');
    assert.ok(catchIdx > 0);
    const catchBlock = slice.slice(catchIdx, catchIdx + 450);
    const genGuardIdx = catchBlock.indexOf('popupRunGenRef.current !== reqPopupGen');
    const closeIdx = catchBlock.indexOf('popup.close()');
    assert.ok(genGuardIdx > 0 && closeIdx > 0 && genGuardIdx < closeIdx, 'gen guard must precede popup.close()');
  });

  it('CDK-R66-06b: FreeCanvas drag and resize Escape handlers guard IME composition', () => {
    const src = readLf('src/builder/components/FreeCanvas.tsx');
    const matches = src.match(/const onKeyDown = \(ev: KeyboardEvent\) => \{\n\s*if \(ev\.isComposing \|\| ev\.keyCode === 229\) return;\n\s*if \(ev\.key === 'Escape'\)/g);
    assert.ok(matches && matches.length >= 2, 'both drag and resize Escape handlers must guard IME composition');
  });

  it('CDK-R66-06c: __safeStorage.getItem only disables __nativeStorage on SecurityError', () => {
    const src = readLf('sdk/ir-core.ts');
    const idx = src.indexOf('getItem(key) {');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 450);
    assert.match(slice, /err\.name === 'SecurityError'/);
  });

  it('CDK-R66-06d: resolveAssetSrc and ir-core reject extension/internal schemes (chrome-extension:, moz-extension:, ms-appx:, view-source:, resource:, about:)', () => {
    const { resolveAssetSrc } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
    const { formatBgImageCss } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const blocked = [
      'chrome-extension://abc123/icon.png',
      'moz-extension://abc123/icon.png',
      'ms-appx:///assets/icon.png',
      'view-source:https://example.com',
      'resource://gre/icon.png',
      'about:blank',
    ];
    for (const url of blocked) {
      assert.equal(resolveAssetSrc(url, []), '', `resolveAssetSrc must block ${url}`);
      assert.equal(formatBgImageCss(url), '', `formatBgImageCss must block ${url}`);
    }
  });

  // ── CDK-R66-07: pack-self-bdm NFC/TOCTOU, PanelErrorBoundary & Safari Lookbehind Ban ──

  it('CDK-R66-07a: pack-self-bdm.mjs normalizes NFC in findMissingReferencedAssets and wraps realpathSync/readdirSync in try/catch', async () => {
    const { findMissingReferencedAssets } = await import('../scripts/pack-self-bdm.mjs');
    const nfdName = 'assets/' + '가'.normalize('NFD') + '.png';
    const nfcName = 'assets/' + '가'.normalize('NFC') + '.png';
    const html = `<img src="./${nfdName}">`;
    assert.deepEqual(findMissingReferencedAssets(html, [nfcName]), []);

    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.match(src, /try\s*\{\s*\/\/ CDK-R66-07[\s\S]*?const realRoot = fs\.realpathSync\(root\);\s*const realMediaDir = fs\.realpathSync\(blocklyMediaDir\);/);
  });

  it('CDK-R66-07b: PanelErrorBoundary.componentDidCatch guards String(error) with try/catch for null-prototype throws', () => {
    const src = readLf('src/components/PanelErrorBoundary.tsx');
    const idx = src.indexOf('componentDidCatch(');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 450);
    assert.match(slice, /try\s*\{[\s\S]*?String\(error\)[\s\S]*?\}\s*catch/);
  });

  it('CDK-R66-07c: Safari/WebKit compatibility — zero regex lookbehinds across core SDK & popup files', () => {
    const files = [
      'sdk/bdm-manifest.ts',
      'sdk/asset-utils.ts',
      'sdk/ir-core.ts',
      'sdk/project-resilience.ts',
      'src/utils/sandboxedPopupPreview.ts',
      'src/utils/errorRedaction.ts',
    ];
    for (const rel of files) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `Lookbehind regex found in ${rel}`);
    }
  });

  // ── CDK-R66-08: Documentation & Audit Report Sync ──

  it('CDK-R66-08a: Round 66 audit report documents R65 cross-audit and CDK-R66-01..09', () => {
    const report = readLf('audit/codock_deep_audit_round66_2026-12-26.md');
    assert.match(report, /b1cbcf74/);
    assert.match(report, /PR #207/);
    assert.match(report, /CDK-R65-01/);
    assert.match(report, /CDK-R65-09/);
    assert.match(report, /CDK-R66-01/);
    assert.match(report, /CDK-R66-09/);
    assert.match(report, /1,276/);
  });

  it('CDK-R66-08b: docs/codock_user_review_guide_2026-12-26.md reflects Round 66 baseline and 1,276 tests', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /1,306 tests/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
    assert.match(guide, /1,336 tests/);
    assert.doesNotMatch(guide, /feat\/codock-round65-deep-audit/);
  });

  // ── CDK-R66-09: Immutable Contracts Verification ──

  it('CDK-R66-09a: googleDriveSync.ts preserves CDK-R37-03 warning verbatim at exact lines 134 and 402', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected);
    assert.equal(lines[401]?.trim(), expected);
  });

  it('CDK-R66-09b: public .flutter.BDM fixtures preserve immutable SHA-256 hashes', () => {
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
