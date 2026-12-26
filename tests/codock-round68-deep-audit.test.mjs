import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });
  const mod = { exports: {} };
  const localRequire = createRequire(fullPath);
  const fn = new Function('require', 'module', 'exports', '__filename', '__dirname', transpiled.outputText);
  fn(localRequire, mod, mod.exports, fullPath, path.dirname(fullPath));
  return mod.exports;
}

describe('Codock Round 68 Deep Cross-Audit & Regression Suite (CDK-R68-01..09)', () => {
  // ── CDK-R68-01: macOS realpathSync before pathToFileURL (R68-CAND-05/06) ──
  it('CDK-R68-01a: round43 and round44 normalize index.html with fs.realpathSync before pathToFileURL', () => {
    const r43 = readLf('tests/codock-round43-audit.test.mjs');
    const r44 = readLf('tests/codock-round44-audit.test.mjs');
    assert.match(r43, /pathToFileURL\(fs\.realpathSync\(indexHtmlPath\)\)\.href/);
    assert.match(r44, /pathToFileURL\(fs\.realpathSync\(path\.join\(tmpDir,\s*'index\.html'\)\)\)\.href/);
  });

  it('CDK-R68-01b: realpathSync round-trip matches APP_DIR even when accessed through a symlinked temp root', () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r68-realpath-'));
    try {
      const realAppDir = path.join(tmpBase, 'real-app');
      fs.mkdirSync(realAppDir, { recursive: true });
      const realIndex = path.join(realAppDir, 'index.html');
      fs.writeFileSync(realIndex, '<!doctype html><title>ok</title>', 'utf8');

      const canonicalDir = fs.realpathSync(realAppDir);
      const canonicalUrl = pathToFileURL(fs.realpathSync(realIndex)).href;
      assert.ok(canonicalUrl.startsWith('file://'));

      const { isFileUrlWithinDir } = require(path.join(ROOT, 'dist-electron/electron/securityGuards.js'));
      assert.equal(isFileUrlWithinDir(canonicalUrl, canonicalDir), true);

      if (process.platform !== 'win32') {
        const symLinkDir = path.join(tmpBase, 'sym-app');
        fs.symlinkSync(realAppDir, symLinkDir, 'dir');
        const symIndex = path.join(symLinkDir, 'index.html');
        const normalizedFromSym = pathToFileURL(fs.realpathSync(symIndex)).href;
        assert.equal(normalizedFromSym, canonicalUrl);
        assert.equal(isFileUrlWithinDir(normalizedFromSym, canonicalDir), true);
      }
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  it('CDK-R68-01c: securityGuards.isFileUrlWithinDir rejects outside sibling prefix and non-file schemes', () => {
    const { isFileUrlWithinDir } = require(path.join(ROOT, 'dist-electron/electron/securityGuards.js'));
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r68-urlguard-'));
    try {
      const appDir = fs.realpathSync(tmpBase);
      const evilSibling = `${appDir}-evil`;
      assert.equal(isFileUrlWithinDir(pathToFileURL(path.join(evilSibling, 'index.html')).href, appDir), false);
      assert.equal(isFileUrlWithinDir('https://example.com/index.html', appDir), false);
      assert.equal(isFileUrlWithinDir('javascript:alert(1)', appDir), false);
      assert.equal(isFileUrlWithinDir('file:///invalid%ZZpath', appDir), false);
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }
  });

  // ── CDK-R68-02: CI parallel test race fix (R68-CAND-07) & pack-self-bdm sort ──
  it('CDK-R68-02a: round55 ensureCompiled checks REQUIRED_DIST_FILES before invoking tsc (no parallel dist-electron rewrite)', () => {
    const r55 = readLf('tests/codock-round55-deep-audit.test.mjs');
    assert.match(r55, /const REQUIRED_DIST_FILES = \[/);
    assert.match(r55, /REQUIRED_DIST_FILES\.every\(\(rel\) =>/);
    assert.match(r55, /if \(!allPresent\)/);
    assert.match(r55, /timeout:\s*60_000/);
  });

  it('CDK-R68-02b: all dist-electron files required by round55 are already produced by npm run build:electron', () => {
    for (const rel of [
      'sdk/named-tunnel-config.js',
      'sdk/ir-core.js',
      'sdk/asset-utils.js',
      'sdk/bdm-manifest.js',
      'electron/exporters/webBdmExporter.js',
    ]) {
      assert.equal(
        fs.existsSync(path.join(ROOT, 'dist-electron', rel)),
        true,
        `dist-electron/${rel} must exist after build:electron`,
      );
    }
  });

  it('CDK-R68-02c: scripts/pack-self-bdm.mjs removes duplicate .sort(codeUnitCompare) pre-sort', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    assert.doesNotMatch(src, /readdirSync\(blocklyMediaDir\)\.sort\(codeUnitCompare\)\.sort\(/);
    assert.match(src, /readdirSync\(blocklyMediaDir\)\.sort\(\s*\(a, b\) => codeUnitCompare\(a\.normalize\('NFC'\), b\.normalize\('NFC'\)\)/);
  });

  // ── CDK-R68-03: Core inline script / widgetModeScript / escapeDart / SVG parity ──
  it('CDK-R68-03a: buildWebBdmWidgetHtml escapes Bidi (U+202E/U+2066), zero-width, C1, and --> in widgetModeScript', () => {
    const { buildWebBdmWidgetHtml } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const evilId = 'mod-\u202e\u2066\u200b\ufeff\u0085--> </script>';
    const html = buildWebBdmWidgetHtml({
      moduleId: evilId,
      widgetBundleHtml: '<!doctype html><html><head></head><body></body></html>',
      widgetCss: '',
      mainJs: '',
    });
    assert.ok(!html.includes('\u202e'), 'raw U+202E must not appear in widget HTML');
    assert.ok(!html.includes('\u2066'), 'raw U+2066 must not appear in widget HTML');
    assert.ok(!html.includes('\u200b'), 'raw U+200B must not appear in widget HTML');
    assert.ok(!html.includes('\ufeff'), 'raw BOM must not appear in widget HTML');
    assert.ok(!html.includes('\u0085'), 'raw C1 U+0085 must not appear in widget HTML');
    assert.ok(!html.includes('-->'), 'raw --> must not appear in widgetModeScript');
    assert.ok(html.includes('\\u202e'), 'escaped \\u202e must be present');
    assert.ok(html.includes('--\\u003e'), 'escaped --\\u003e must be present');
    assert.ok(html.includes('\\u003c/script>'), 'CDK-R11-03 \\u003c/script> compatibility preserved');
  });

  it('CDK-R68-03b: escapeInlineScript escapes Bidi, zero-width, BOM, NNBSP, and DEL/C1 controls', () => {
    const { escapeInlineScript } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const input = 'const x = "a\u202eb\u2066c\u200bd\u202fe\ufeff\u007f\u009f-->";';
    const out = escapeInlineScript(input);
    for (const ch of ['\u202e', '\u2066', '\u200b', '\u202f', '\ufeff', '\u007f', '\u009f', '-->']) {
      assert.ok(!out.includes(ch), `escaped inline script must not contain raw ${JSON.stringify(ch)}`);
    }
    assert.ok(out.includes('\\u202e'));
    assert.ok(out.includes('\\u2066'));
    assert.ok(out.includes('\\u200b'));
    assert.ok(out.includes('\\u007f'));
    assert.ok(out.includes('--\\>'));
  });

  it('CDK-R68-03c: ir-core escapeDart escapes DEL/C1, zero-width, NNBSP, and BOM in generated Dart output', () => {
    const { buildFlutterDartSource } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const dart = buildFlutterDartSource({
      meta: { id: 'test-app', name: 'App\u202e\u200b\u0085\ufeff', version: '1.0.0' },
      uiJson: '',
      logicTs: '',
      assets: [],
    });
    for (const ch of ['\u202e', '\u200b', '\u0085', '\ufeff']) {
      assert.ok(!dart.includes(ch), `generated Dart must not contain raw ${JSON.stringify(ch)}`);
    }
  });

  it('CDK-R68-03d: asset-utils blocks base64 SVG containing javascript: split by Bidi or zero-width characters', () => {
    const { isSafeAssetDataUri } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><a href="java\u200b\u202escript:alert(1)"><rect width="10" height="10"/></a></svg>';
    const uri = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    assert.equal(isSafeAssetDataUri(uri), false);
  });

  it('CDK-R68-03e: zero regex lookbehinds across core SDK and src/utils/errorRedaction.ts (Safari/WebKit)', () => {
    for (const rel of ['sdk/ir-core.ts', 'sdk/asset-utils.ts', 'sdk/bdm-manifest.ts', 'src/utils/errorRedaction.ts', 'electron/mcp/tunnelManager.ts']) {
      const src = readLf(rel);
      assert.doesNotMatch(src, /\(\?<[=!]/, `${rel} must contain zero lookbehind assertions`);
    }
  });

  // ── CDK-R68-04: Electron exporters TOCTOU hardening (R68-CAND-02 & R68-CAND-03) ──
  it('CDK-R68-04a: flutterBdmExporter outEvc uses single-pass lstatSync + O_RDONLY|O_NOFOLLOW + fstatSync(dev/ino/size) without redundant existsSync/statSync', () => {
    const src = readLf('electron/exporters/flutterBdmExporter.ts');
    assert.doesNotMatch(src, /safeExists\(fs\.existsSync,\s*outEvc\)/);
    assert.doesNotMatch(src, /safeIsFile\(fs\.statSync,\s*outEvc\)/);
    assert.match(src, /fs\.lstatSync\(outEvc,\s*\{\s*bigint:\s*true\s*\}\)/);
    assert.match(src, /fs\.constants\.O_RDONLY \| \(fs\.constants\.O_NOFOLLOW \?\? 0\)/);
    assert.match(src, /evcStat\.size !== outEvcLstat\.size/);
    assert.match(src, /openCode === 'ENOENT' \|\| openCode === 'ELOOP' \|\| openCode === 'ENOTDIR'/);
  });

  it('CDK-R68-04b: electronExporter downloadRuntimeArchiveToFile resume branch uses O_WRONLY|O_APPEND|O_NOFOLLOW + fstatSync(dev/ino/size)', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    const idx = src.indexOf('async function downloadRuntimeArchiveToFile');
    assert.ok(idx > 0, 'downloadRuntimeArchiveToFile must exist');
    const slice = src.slice(idx, idx + 9000);
    assert.doesNotMatch(slice, /flags:\s*isResuming\s*\?\s*'a'\s*:\s*'wx'/);
    assert.match(slice, /fs\.createWriteStream\(tempZipPath,\s*\{\s*flags:\s*'wx',\s*mode:\s*0o600\s*\}\)/);
    assert.match(slice, /fs\.constants\.O_WRONLY \| fs\.constants\.O_APPEND \| \(fs\.constants\.O_NOFOLLOW \?\? 0\)/);
    assert.match(slice, /fs\.fstatSync\(fd,\s*\{\s*bigint:\s*true\s*\}\)/);
    assert.match(slice, /postStat\.dev !== preStat\.dev/);
    assert.match(slice, /postStat\.size !== preStat\.size/);
    assert.match(slice, /fs\.createWriteStream\('',\s*\{\s*fd,\s*autoClose:\s*true\s*\}\)/);
  });

  // ── CDK-R68-05: Network & errorRedaction parity ──
  it('CDK-R68-05a: sanitizeTunnelStderrLine masks standard-Base64 (+/) eyJ tokens without tail leak', () => {
    const { sanitizeTunnelStderrLine } = require(path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js'));
    const outPlus = sanitizeTunnelStderrLine('cf err eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9+SUPERSECRETPART123456');
    const outSlash = sanitizeTunnelStderrLine('cf err eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9/SUPERSECRETPART123456');
    assert.ok(!outPlus.includes('SUPERSECRETPART'), `leaked tail: ${outPlus}`);
    assert.ok(!outSlash.includes('SUPERSECRETPART'), `leaked tail: ${outSlash}`);
  });

  it('CDK-R68-05b: sanitizeTunnelStderrLine masks escaped JSON secret pairs and C0/Unicode-space split keys', () => {
    const { sanitizeTunnelStderrLine } = require(path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js'));
    const escapedJson = sanitizeTunnelStderrLine('err: "{\\"token\\":\\"mySecretValue12345\\"}"');
    assert.ok(!escapedJson.includes('mySecretValue12345'), `escaped JSON leaked: ${escapedJson}`);
    const c0Split = sanitizeTunnelStderrLine('to\x00ken=mySecretC0Value999');
    assert.ok(!c0Split.includes('mySecretC0Value999'), `C0 split leaked: ${c0Split}`);
    const unicodeSpaceSplit = sanitizeTunnelStderrLine('to\u3000ken=mySecretUniSpace888');
    assert.ok(!unicodeSpaceSplit.includes('mySecretUniSpace888'), `U+3000 split leaked: ${unicodeSpaceSplit}`);
  });

  it('CDK-R68-05c: redactErrorText matches tunnelManager on +/ eyJ, escaped JSON, C0/U+3000, and @-in-password URL userinfo', () => {
    const { redactErrorText } = loadTsModule('src/utils/errorRedaction.ts');
    const outPlus = redactErrorText('err eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9+TAILSECRET999');
    assert.ok(!outPlus.includes('TAILSECRET999'), `leaked + tail: ${outPlus}`);
    const outJson = redactErrorText('payload "{\\"token\\":\\"escapedSecret777\\"}"');
    assert.ok(!outJson.includes('escapedSecret777'), `leaked escaped JSON: ${outJson}`);
    const outC0 = redactErrorText('to\u0000ken=c0Secret666');
    assert.ok(!outC0.includes('c0Secret666'), `leaked C0 split: ${outC0}`);
    const outUni = redactErrorText('to\u3000ken=uniSecret555');
    assert.ok(!outUni.includes('uniSecret555'), `leaked U+3000 split: ${outUni}`);
    const outAt = redactErrorText('https://user:p@sswordTail@example.com/path');
    assert.ok(!outAt.includes('sswordTail'), `leaked @ password tail: ${outAt}`);
    const outQuotedQuery = redactErrorText('/mcp?token="quoted secret value"');
    assert.ok(!outQuotedQuery.includes('quoted') && !outQuotedQuery.includes('secret'), `leaked quoted query: ${outQuotedQuery}`);
  });

  it('CDK-R68-05d: tunnelManager flushes stderrDecoder and stdoutDecoder on child exit', () => {
    const src = readLf('electron/mcp/tunnelManager.ts');
    assert.match(src, /const tailStderr = stderrDecoder\.end\(\);/);
    assert.match(src, /stdoutDecoder\.end\(\);/);
  });

  // ── CDK-R68-06: Editor split-view single-mount & Escape propagation ──
  it('CDK-R68-06a: App.tsx guards both hidden BlocklyWorkspace and CodeEditor with mode !== "split"', () => {
    const src = readLf('src/App.tsx');
    assert.match(src, /\{hasMountedBlocks && mode !== 'split' && \(/);
    assert.match(src, /\{hasMountedCode && mode !== 'split' && \(/);
  });

  it('CDK-R68-06b: CraftCanvas Escape deselect calls e.stopPropagation() after e.preventDefault()', () => {
    const src = readLf('src/builder/CraftCanvas.tsx');
    assert.match(src, /if \(e\.key === 'Escape' && selectedId\) \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);/);
  });

  it('CDK-R68-06c: zero raw backdrop target === currentTarget handlers exist outside src/utils/useBackdropDismiss.ts', () => {
    const walk = (dir) => {
      const results = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) results.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) results.push(full);
      }
      return results;
    };
    const rawHits = [];
    for (const file of walk(path.join(ROOT, 'src'))) {
      const rel = path.relative(ROOT, file).replace(/\\/g, '/');
      if (rel === 'src/utils/useBackdropDismiss.ts') continue;
      const content = fs.readFileSync(file, 'utf8');
      if (/target\s*===.*currentTarget|currentTarget\s*===.*target/.test(content)) {
        rawHits.push(rel);
      }
    }
    assert.deepEqual(rawHits, []);
  });

  // ── CDK-R68-07: McpPanel prevSessionToken pre-capture before await ──
  it('CDK-R68-07a: McpPanel pre-captures prevSessionToken before await api.stop() and api.start() and uses it in catch', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    const idx = src.indexOf('const toggleServer = async');
    assert.ok(idx > 0);
    const slice = src.slice(idx, idx + 1800);
    assert.match(slice, /const prevSessionToken = sessionTokenRef\.current;/);
    assert.match(slice, /redactStatusErrorWithToken\(await api\.stop\(\),\s*prevSessionToken\)/);
    assert.match(slice, /redactStatusErrorWithToken\(await api\.start\(workspaceDir, withTunnel, project\),\s*prevSessionToken\)/);
    assert.match(slice, /redactWithExtraTokens\(err instanceof Error \? err\.message : String\(err\),\s*prevSessionToken\)/);
  });

  // ── CDK-R68-08: Cross-platform preservation & report/guide accuracy ──
  it('CDK-R68-08a: macOS/Linux/Windows cross-platform CI, signing, exporter, and UI targets remain intact', () => {
    const buildYml = readLf('.github/workflows/build.yml');
    const signingCfg = readLf('scripts/electron-signing-config.cjs');
    const exporter = readLf('electron/exporters/electronExporter.ts');
    const exportModal = readLf('src/panels/ExportModal.tsx');
    assert.match(buildYml, /build-macos:/);
    assert.match(buildYml, /attach-macos-release:/);
    assert.match(signingCfg, /macConfig/);
    assert.match(exporter, /'darwin-arm64'/);
    assert.match(exportModal, /ALL_PLATFORMS/);
    assert.match(exportModal, /darwin-arm64/);
  });

  it('CDK-R68-08b: Round 68 audit report exists with R67 cross-audit table and CDK-R68-01..09', () => {
    const report = readLf('audit/codock_deep_audit_round68_2026-12-27.md');
    assert.match(report, /cbeb68ed/);
    assert.match(report, /PR #209/);
    assert.match(report, /CDK-R67-01/);
    assert.match(report, /CDK-R67-09/);
    assert.match(report, /CDK-R68-01/);
    assert.match(report, /CDK-R68-09/);
    assert.match(report, /1,336/);
  });

  it('CDK-R68-08c: Round 68 audit report symbol accuracy — every claimed symbol exists in actual source', () => {
    const checks = [
      ['tests/codock-round43-audit.test.mjs', 'fs.realpathSync(indexHtmlPath)'],
      ['tests/codock-round44-audit.test.mjs', "fs.realpathSync(path.join(tmpDir, 'index.html'))"],
      ['tests/codock-round55-deep-audit.test.mjs', 'REQUIRED_DIST_FILES'],
      ['sdk/ir-core.ts', 'widgetModeScript'],
      ['electron/exporters/flutterBdmExporter.ts', 'evcStat.size !== outEvcLstat.size'],
      ['electron/exporters/electronExporter.ts', 'fs.constants.O_WRONLY | fs.constants.O_APPEND'],
      ['electron/mcp/tunnelManager.ts', 'stderrDecoder.end()'],
      ['src/App.tsx', "hasMountedBlocks && mode !== 'split'"],
      ['src/App.tsx', "hasMountedCode && mode !== 'split'"],
      ['src/panels/McpPanel.tsx', 'const prevSessionToken = sessionTokenRef.current;'],
    ];
    for (const [rel, needle] of checks) {
      assert.ok(readLf(rel).includes(needle), `${rel} must contain ${needle}`);
    }
  });

  it('CDK-R68-08d: docs/codock_user_review_guide_2026-12-26.md is synced to Round 68 baseline and test count', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /1,306 tests/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
    assert.match(guide, /1,336 tests/);
    assert.doesNotMatch(guide, /feat\/codock-round67-deep-audit/);
  });

  // ── CDK-R68-09: Invariant contracts & baseline stability ──
  it('CDK-R68-09a: googleDriveSync.ts lines 134 and 402 preserve transitional OAuth state warning verbatim', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133].trim(), expected, 'line 134 must preserve exact OAuth transition warning');
    assert.equal(lines[401].trim(), expected, 'line 402 must preserve exact OAuth transition warning');
  });

  it('CDK-R68-09b: public fixture tests/fixtures/bridge-e2e-app.flutter.BDM SHA-256 is unchanged', () => {
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
  });

  it('CDK-R68-09c: public fixture tests/fixtures/smoke-app.flutter.BDM SHA-256 is unchanged', () => {
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );
  });

  it('CDK-R68-09d: round68 test count meets 1,330+ target (30 new tests in suite)', () => {
    const src = readLf('tests/codock-round68-deep-audit.test.mjs');
    const count = (src.match(/^\s*it\(/gm) || []).length;
    assert.ok(count >= 30, `expected >= 30 tests in round68 suite, got ${count}`);
  });

  it('CDK-R68-09e: buildWebBdmWidgetHtml and escapeInlineScript handle malformed/long inputs linearly without ReDoS', () => {
    const { buildWebBdmWidgetHtml, escapeInlineScript } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const longPayload = 'a'.repeat(40_000) + '\u202e-->' + '</script>'.repeat(100);
    const t0 = performance.now();
    const esc = escapeInlineScript(longPayload);
    const html = buildWebBdmWidgetHtml({
      moduleId: 'm-' + '\u202e'.repeat(1000) + '-->',
      widgetBundleHtml: '<!doctype html><html><head></head><body></body></html>',
      widgetCss: '',
      mainJs: esc,
    });
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 500, `expected linear execution < 500ms, got ${elapsedMs.toFixed(1)}ms`);
    assert.ok(!html.includes('\u202e'));
  });
});
