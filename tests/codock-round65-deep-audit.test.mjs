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

describe('Codock Round 65 Deep Cross-Audit Regressions (CDK-R65-01..09)', () => {
  it('CDK-R65-01a: validateProjectId rejects invalid/reserved/self IDs and accepts valid kebab-case IDs', () => {
    const { validateProjectId } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));

    for (const badFormat of ['', 'a', 'my_app', 'my.app', '-dash', '.hidden', 'My-App', 'a'.repeat(70), 'my app']) {
      const res = validateProjectId(badFormat);
      assert.equal(res.valid, false, `Expected format reject for ${JSON.stringify(badFormat)}`);
      assert.equal(res.reason, 'format', `Expected reason=format for ${JSON.stringify(badFormat)}`);
    }

    for (const reserved of ['sys-app', 'mod-app', 'sys-auth', 'mod-timer']) {
      const res = validateProjectId(reserved);
      assert.equal(res.valid, false, `Expected reserved reject for ${reserved}`);
      assert.equal(res.reason, 'reserved_prefix');
    }

    for (const selfId of ['codock', 'codock-app', 'co-dock', 'my-codock-1']) {
      const res = validateProjectId(selfId);
      assert.equal(res.valid, false, `Expected codock_self reject for ${selfId}`);
      assert.equal(res.reason, 'codock_self');
    }

    for (const good of ['my-app', 'app-1', 'class-quiz-2026', 'p1', 'a'.repeat(64)]) {
      const res = validateProjectId(good);
      assert.deepEqual(res, { valid: true, reason: null }, `Expected valid for ${good}`);
    }
  });

  it('CDK-R65-01b: ProjectSettingsModal.tsx unifies ID validation via validateProjectId and kebab-case onChange filter', () => {
    const src = readLf('src/panels/ProjectSettingsModal.tsx');
    assert.doesNotMatch(src, /const MODULE_ID_RE\s*=/);
    assert.match(src, /import\s*\{[^}]*validateProjectId[^}]*\}\s*from\s*'\.\.\/\.\.\/sdk\/bdm-manifest'/);
    assert.match(src, /const idValidation = validateProjectId\(trimmedId\);/);
    assert.match(src, /idValidation\.reason === 'reserved_prefix'/);
    assert.match(src, /idValidation\.reason === 'codock_self'/);
    assert.match(src, /onChange=\{\(e\) => patch\('id', e\.target\.value\.toLowerCase\(\)\.replace\(\/\[\^a-z0-9-\]\/g, '-'\)\)\}/);
  });

  it('CDK-R65-01c: ProjectSettingsModal.tsx wires aria-invalid/aria-describedby and places hints outside <label>', () => {
    const src = readLf('src/panels/ProjectSettingsModal.tsx');
    assert.match(src, /aria-invalid=\{!idValid\}/);
    assert.match(src, /aria-describedby=\{!idValid \? 'settings-module-id-hint' : undefined\}/);
    assert.match(src, /<div id="settings-module-id-hint" role="alert"/);
    assert.match(src, /<div id="settings-module-version-hint" role="alert"/);
    const idLabel = src.match(/<label htmlFor="settings-module-id"[\s\S]*?<\/label>/);
    assert.ok(idLabel && !idLabel[0].includes('settings-module-id-hint'), 'ID hint must be outside <label>');
    const verLabel = src.match(/<label htmlFor="settings-module-version"[\s\S]*?<\/label>/);
    assert.ok(verLabel && !verLabel[0].includes('settings-module-version-hint'), 'Version hint must be outside <label>');
  });

  it('CDK-R65-02a: migrateAndSanitizeProject normalizes invalid/reserved/self meta.id and records meta.id in repairedFields', () => {
    const { migrateAndSanitizeProject } = require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));
    const { BDM_ID_REGEX, isCodockSelfModule } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));

    const fallback = {
      schemaVersion: 2,
      meta: { id: 'my-classroom-app', name: '새 앱', version: '0.3.0.0' },
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'AppRoot' }, nodes: [] } }),
      blocksXml: '',
      tsCode: '',
    };

    const badIds = ['My_App', 'a', 'a'.repeat(70), 'sys-app', 'mod-app', 'codock', 'my app', '급식앱', 'my.app', '   '];
    for (const badId of badIds) {
      const res = migrateAndSanitizeProject(
        { ...fallback, meta: { ...fallback.meta, id: badId } },
        fallback,
      );
      const outId = res.project.meta.id;
      assert.match(outId, BDM_ID_REGEX, `Repaired ID for ${JSON.stringify(badId)} must match BDM_ID_REGEX: ${outId}`);
      assert.equal(/^(?:sys|mod)-/.test(outId), false, `Repaired ID must not use reserved prefix: ${outId}`);
      assert.equal(isCodockSelfModule({ id: outId }), false, `Repaired ID must not be Codock self-module: ${outId}`);
      assert.ok(res.repairedFields.includes('meta.id'), `repairedFields must include meta.id for ${JSON.stringify(badId)}`);
    }
  });

  it('CDK-R65-02b: migrateAndSanitizeProject preserves valid meta.id unchanged and passes validateBdmManifest', () => {
    const { migrateAndSanitizeProject } = require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));
    const { buildBdmManifest, validateBdmManifest } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));

    const fallback = {
      schemaVersion: 2,
      meta: { id: 'my-classroom-app', name: '학급 앱', version: '0.3.0.0' },
      uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'AppRoot' }, nodes: [] } }),
      blocksXml: '',
      tsCode: '',
    };

    for (const goodId of ['my-app', 'app-1', 'custom-widget-app']) {
      const res = migrateAndSanitizeProject(
        { ...fallback, meta: { ...fallback.meta, id: goodId } },
        fallback,
      );
      assert.equal(res.project.meta.id, goodId);
      assert.equal(res.repairedFields.includes('meta.id'), false);
      const manifest = buildBdmManifest(res.project, { target: 'web-bdm' });
      assert.deepEqual(validateBdmManifest(manifest), []);
    }
  });

  it('CDK-R65-02c: normalizeProjectId falls back cleanly on repeated self-module tokens (codock-codock-codock)', () => {
    const { normalizeProjectId, BDM_ID_REGEX, isCodockSelfModule } = require(
      path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'),
    );
    for (const raw of ['codock', 'codock-codock', 'codock-codock-codock', 'co-dock-co-dock-co-dock']) {
      const out = normalizeProjectId(raw, { fallback: 'class-app' });
      assert.equal(out, 'class-app', `Expected fallback for ${raw}, got ${out}`);
      assert.match(out, BDM_ID_REGEX);
      assert.equal(isCodockSelfModule({ id: out }), false);
    }
  });

  it('CDK-R65-02d: bdm-manifest rejects zero-width/BOM/LS/PS controls and guards lone surrogates in \\u{...} scanner', () => {
    const { validateBdmManifest, normalizeCodeForSecurityScan } = require(
      path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'),
    );
    const base = {
      id: 'valid-app',
      name: 'Valid App',
      version: '1.0.0',
      entry: 'index.html',
      manifestVersion: 2,
    };
    for (const ch of ['\u200b', '\ufeff', '\u2028', '\u2029']) {
      const errs = validateBdmManifest({ ...base, name: `App${ch}Name` });
      assert.ok(errs.length > 0, `Expected rejection for U+${ch.charCodeAt(0).toString(16)}`);
    }
    const scanned = normalizeCodeForSecurityScan('const s = "\\u{d800}\\u{dfff}\\u{41}";');
    assert.ok(scanned.includes('A'));
    assert.equal(/[\uD800-\uDFFF]/.test(scanned), false);
  });

  it('CDK-R65-02e: zero regex lookbehinds across core SDK and errorRedaction.ts (Safari/WebKit parity)', () => {
    for (const rel of ['sdk/bdm-manifest.ts', 'sdk/asset-utils.ts', 'sdk/ir-core.ts', 'sdk/project-resilience.ts', 'src/utils/errorRedaction.ts']) {
      const src = readLf(rel);
      assert.equal(/\(\?<[=!]/.test(src), false, `Lookbehind regex found in ${rel}`);
    }
  });

  it('CDK-R65-03a: ir-core escapeDart escapes Bidi override and isolate controls in generated Dart source', () => {
    const src = readLf('sdk/ir-core.ts');
    const fnIdx = src.indexOf('function escapeDart(');
    assert.ok(fnIdx > 0);
    const fnSlice = src.slice(fnIdx, fnIdx + 500);
    assert.match(fnSlice, /\\u202a-\\u202e\\u2066-\\u2069/);
  });

  it('CDK-R65-03b: ir-core __safeStorage.clearByPrefix only disables __nativeStorage on SecurityError', () => {
    const src = readLf('sdk/ir-core.ts');
    const idx = src.indexOf('clearByPrefix(');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 900);
    assert.match(slice, /err\.name === 'SecurityError'/);
  });

  it('CDK-R65-03c: App.tsx Drive copy ID caps base ID to <=54 chars so total stays within 64 chars', () => {
    const src = readLf('src/App.tsx');
    assert.match(src, /\.slice\(0,\s*54\)\.replace\(\/-\+\$\/g,\s*''\)\s*\|\|\s*'class-app'\}-copy-/);
  });

  it('CDK-R65-04a: electronExporter validates default_app.asar without following symlinks and reuses pathPresentNoFollow', () => {
    const { validateElectronRuntimeDir } = require(path.join(ROOT, 'dist-electron/electron/exporters/electronExporter.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r65-asar-'));
    try {
      const resDir = path.join(tmpDir, 'resources');
      fs.mkdirSync(resDir, { recursive: true });
      const exeName = process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron';
      const exePath = path.join(tmpDir, exeName);
      fs.mkdirSync(path.dirname(exePath), { recursive: true });
      fs.writeFileSync(exePath, 'stub-exe');

      const realAsar = path.join(tmpDir, 'real.asar');
      const validHeader = Buffer.alloc(24);
      validHeader.writeUInt32LE(4, 0);
      validHeader.writeUInt32LE(8, 4);
      fs.writeFileSync(realAsar, validHeader);

      const asarRel = process.platform === 'darwin' ? 'Electron.app/Contents/Resources/default_app.asar' : 'resources/default_app.asar';
      const asarTarget = path.join(tmpDir, asarRel);
      fs.mkdirSync(path.dirname(asarTarget), { recursive: true });
      try {
        fs.symlinkSync(realAsar, asarTarget);
        const platform = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
        const res = validateElectronRuntimeDir(tmpDir, platform);
        assert.equal(res.valid, false, 'Symlinked default_app.asar must be rejected');
      } catch (e) {
        if (process.platform === 'win32' && (e?.code === 'EPERM' || e?.code === 'EACCES')) {
          // Symlink creation may require elevation on Windows
        } else {
          throw e;
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const src = readLf('electron/exporters/electronExporter.ts');
    assert.match(src, /const targetPresentNoFollow = pathPresentNoFollow\(targetDir\);/);
    assert.match(src, /if \(!pathPresentNoFollow\(asarPath\)\)/);
  });

  it('CDK-R65-04b: electron/main.ts shell:openPath uses pathPresentNoFollow instead of fs.existsSync', () => {
    const src = readLf('electron/main.ts');
    const idx = src.indexOf("'shell:openPath'");
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 1000);
    assert.match(slice, /if \(!pathPresentNoFollow\(resolvedTarget\)\) return;/);
    assert.doesNotMatch(slice, /fs\.existsSync\(resolvedTarget\)/);
  });

  it('CDK-R65-04c: flutterBdmExporter buildEvcPkgName delegates to sanitizeDartPackageName with reserved/long guards', () => {
    const { buildEvcPkgName } = require(path.join(ROOT, 'dist-electron/electron/exporters/flutterBdmExporter.js'));
    assert.equal(buildEvcPkgName('my-app'), 'my_app');
    assert.equal(buildEvcPkgName('123app'), 'app_123app');
    assert.equal(buildEvcPkgName('class'), 'codock_class');
    assert.ok(buildEvcPkgName('a'.repeat(100)).length <= 64);
  });

  it('CDK-R65-05a: tunnelManager sanitizeTunnelStderrLine masks zero-width Bearer, CLOUDFLARE_API_TOKEN, tunnel_token, and @-in-password URLs', () => {
    const { sanitizeTunnelStderrLine } = require(path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js'));
    const s1 = sanitizeTunnelStderrLine('CLOUDFLARE_API_TOKEN=cf_secret_12345 CF_API_TOKEN="cf_tok_999"');
    assert.ok(!s1.includes('cf_secret_12345'));
    assert.ok(!s1.includes('cf_tok_999'));

    const s2 = sanitizeTunnelStderrLine('{"tunnel_token": "tun_secret_abc", "apiKey": "key_xyz_987"}');
    assert.ok(!s2.includes('tun_secret_abc'));
    assert.ok(!s2.includes('key_xyz_987'));

    const s3 = sanitizeTunnelStderrLine('Authorization: Be\u200barer "quoted_secret_tok" and Bearer+plus_tok_123');
    assert.ok(!s3.includes('quoted_secret_tok'));
    assert.ok(!s3.includes('plus_tok_123'));

    const s4 = sanitizeTunnelStderrLine('proxy https://user:p@ssword123@proxy.example.com/path');
    assert.ok(!s4.includes('ssword123'));
    assert.ok(s4.includes('https://[REDACTED]@proxy.example.com/path'));
  });

  it('CDK-R65-05b: googleDriveSync sanitizeDriveErrorDetail redacts truncated/unclosed JSON secret values', () => {
    const src = readLf('src/utils/googleDriveSync.ts');
    const lines = src.split('\n');
    const fnIdx = lines.findIndex((l) => l.includes('function sanitizeDriveErrorDetail('));
    assert.ok(fnIdx > 402);
    const fnSlice = lines.slice(fnIdx, fnIdx + 15).join('\n');
    assert.match(fnSlice, /\(\?:"\|\$\)/);
  });

  it('CDK-R65-05c: src/main.tsx CodockErrorBoundary redacts Error instances before state commit with non-empty fallback', () => {
    const src = readLf('src/main.tsx');
    assert.match(src, /if \(error instanceof Error\) return \{ error: CodockErrorBoundary\.redactErrorInstance\(error\) \};/);
    assert.match(src, /private static redactErrorInstance\(err: Error\): Error/);
    assert.match(src, /this\.state\.error\.message \|\| '예기치 않은 렌더링 오류가 발생했습니다\.'/);
  });

  it('CDK-R65-05d: McpPanel and ExportModal redact P2P detail/error/RPC summary and DUAL_RUNTIME_REQUIRED errors', () => {
    const mcp = readLf('src/panels/McpPanel.tsx');
    assert.match(mcp, /setP2pDetail\(redactActiveTokens\(detail\)\)/);
    assert.match(mcp, /redactActiveTokens\(inspected\.error\)/);
    assert.match(mcp, /setP2pRpcResult\(redactActiveTokens\(summary\)\)/);

    const exp = readLf('src/panels/ExportModal.tsx');
    assert.match(exp, /errorCode === 'DUAL_RUNTIME_REQUIRED' && e instanceof Error\s*\?\s*sanitizeExportErrorText\(e\)/);
  });

  it('CDK-R65-06a: App.tsx registers Ctrl+S listener in capture phase and guards window.getComputedStyle in isDomModalOpen', () => {
    const src = readLf('src/App.tsx');
    const idx = src.indexOf('// Ctrl+S / Cmd+S keyboard shortcut');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 1800);
    assert.match(slice, /typeof window\.getComputedStyle !== 'function'/);
    assert.match(slice, /window\.addEventListener\('keydown', onKeyDown, true\);/);
    assert.match(slice, /window\.removeEventListener\('keydown', onKeyDown, true\);/);
  });

  it('CDK-R65-06b: zero unmigrated raw modal backdrop click handlers remain outside useBackdropDismiss.ts', () => {
    const srcDir = path.join(ROOT, 'src');
    const hits = [];
    const walk = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(ent.name)) {
          const rel = path.relative(ROOT, full).replace(/\\/g, '/');
          if (rel === 'src/utils/useBackdropDismiss.ts') continue;
          const text = fs.readFileSync(full, 'utf8');
          if (/onClick=\{\([^)]*\)\s*=>\s*\{?[^}]*target\s*===\s*[^}]*currentTarget/.test(text)) {
            hits.push(rel);
          }
        }
      }
    };
    walk(srcDir);
    assert.deepEqual(hits, []);
  });

  it('CDK-R65-07a: pack-self-bdm.mjs normalizes auxiliary zipPath & blockly/media sort order to NFC, guards realpathSync TOCTOU, and passes node --check', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.match(src, /const zipPath = rawZipPath\.normalize\('NFC'\);/);
    assert.match(src, /codeUnitCompare\(a\.normalize\('NFC'\), b\.normalize\('NFC'\)\)/);
    assert.match(src, /realFull = fs\.realpathSync\(full\);/);
    const check = spawnSync(process.execPath, ['--check', path.join(ROOT, 'scripts/pack-self-bdm.mjs')], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(check.status, 0, check.stderr);
  });

  it('CDK-R65-07b: run-vite-build.mjs and build-flutter-local.mjs pass node --check with timeout', () => {
    for (const rel of ['scripts/run-vite-build.mjs', 'scripts/build-flutter-local.mjs']) {
      const check = spawnSync(process.execPath, ['--check', path.join(ROOT, rel)], {
        encoding: 'utf8',
        timeout: 10_000,
      });
      assert.equal(check.status, 0, `${rel}: ${check.stderr}`);
    }
  });

  it('CDK-R65-07c: R64 cross-audit invariants remain intact across HomeScreen, BlocklyWorkspace, web-bdm-browser, and mcpServer', () => {
    assert.match(readLf('src/panels/HomeScreen.tsx'), /normalizeProjectId\(rawName,\s*\{\s*fallback:\s*'class-app'\s*\}\)/);
    assert.match(readLf('src/logic/BlocklyWorkspace.tsx'), /useBackdropDismiss/);
    assert.match(readLf('sdk/web-bdm-browser.ts'), /export function sanitizeWranglerWorkerName\(/);
    assert.match(readLf('electron/mcp/mcpServer.ts'), /\\u2028/);
  });

  it('CDK-R65-08a: Round 65 audit report exists with R64 cross-audit table, CDK-R65-01..09, and 1,247 test count', () => {
    const report = readLf('audit/codock_deep_audit_round65_2026-12-26.md');
    assert.match(report, /7feda980/);
    assert.match(report, /PR #206/);
    assert.match(report, /CDK-R64-01/);
    assert.match(report, /CDK-R64-09/);
    assert.match(report, /CDK-R65-01/);
    assert.match(report, /CDK-R65-09/);
    assert.match(report, /1,247/);
  });

  it('CDK-R65-08b: docs/codock_user_review_guide_2026-12-26.md reflects Round 65 baseline, branch, and 1,247 tests', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /7feda980/);
    assert.match(guide, /PR #206/);
    assert.match(guide, /1,220 tests/);
    assert.match(guide, /feat\/codock-round65-deep-audit/);
    assert.match(guide, /1,247 tests/);
    assert.doesNotMatch(guide, /feat\/codock-round64-deep-audit/);
  });

  it('CDK-R65-09a: Immutable contract — googleDriveSync.ts lines 134 & 402 verbatim warning preserved', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133].trim(), expected, 'Line 134 must remain verbatim');
    assert.equal(lines[401].trim(), expected, 'Line 402 must remain verbatim');
  });

  it('CDK-R65-09b: Immutable contract — public .flutter.BDM fixture SHA-256 hashes unchanged', () => {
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
