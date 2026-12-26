import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function loadTsModule(relPath) {
  const src = readLf(relPath);
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(mod.exports, () => {
    throw new Error(`Unexpected require in ${relPath}`);
  }, mod);
  return mod.exports;
}

describe('Codock Round 67 Deep Cross-Audit Regressions (CDK-R67-01..09)', () => {
  // ── CDK-R67-01: flutter-logic-codegen escapeDartStr Bidi/zero-width/C1/surrogate parity ──
  it('CDK-R67-01a: escapeDartStr source escapes Bidi, zero-width, C1, and lone surrogates', () => {
    const src = readLf('sdk/flutter-logic-codegen.ts');
    const idx = src.indexOf('function escapeDartStr(');
    assert.ok(idx >= 0, 'escapeDartStr must exist');
    const slice = src.slice(idx, idx + 700);
    assert.match(slice, /\\u202a-\\u202e/);
    assert.match(slice, /\\u2066-\\u2069/);
    assert.match(slice, /\\u200b-\\u200f/);
    assert.match(slice, /\\ufeff/);
  });

  it('CDK-R67-01b: compileTsToFlutterDart escapes raw Bidi chars in string literals, templates, object keys, and toast calls', () => {
    const { compileTsToFlutterDart } = require(path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js'));
    const tsCode = [
      'const label = "hello\\u202eworld";',
      'const tpl = `prefix\u2066${label}\u2069`;',
      'const obj = { "k\\u202b": "v\\u200b" };',
      'codock.ui.toast("msg\\u202e\\ufeff");',
    ].join('\n');
    const res = compileTsToFlutterDart(tsCode);
    assert.equal(typeof res.stateFieldsDart, 'string');
    const combined = `${res.stateFieldsDart}\n${res.lifecycleDart}\n${res.helperMethodsDart}\n${res.userFunctionsDart}\n${res.handlersDart}`;
    assert.ok(!/[\u202a-\u202e\u2066-\u2069\u200b-\u200f\ufeff]/.test(combined), 'generated Dart must not contain raw Bidi or zero-width chars');
    assert.match(combined, /\\u202e/);
    assert.match(combined, /\\u2066/);
    assert.match(combined, /\\u2069/);
  });

  it('CDK-R67-01c: compileTsToFlutterDart escapes Bidi chars in codock.ui.onClick/onChange component IDs and sysApi channels', () => {
    const { compileTsToFlutterDart } = require(path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js'));
    const tsCode = [
      'codock.ui.onClick("btn\\u202e1", () => {',
      '  codock.sysApi.call("ch\\u20671", "act\\u202d1", {});',
      '});',
      'codock.ui.onChange("inp\\u20661", (v) => {',
      '  codock.ui.setText("out\\u202e1", v);',
      '});',
    ].join('\n');
    const res = compileTsToFlutterDart(tsCode);
    const combined = `${res.stateFieldsDart}\n${res.lifecycleDart}\n${res.helperMethodsDart}\n${res.userFunctionsDart}\n${res.handlersDart}`;
    assert.ok(!/[\u202a-\u202e\u2066-\u2069]/.test(combined), 'event/sysApi Dart code must not contain raw Bidi chars');
    assert.match(combined, /\\u202e/);
    assert.match(combined, /\\u2067/);
  });

  // ── CDK-R67-02: flutter-pubspec formatYamlScalar Bidi & zero-width escaping ──
  it('CDK-R67-02a: formatYamlScalar escapes Bidi RLO in Korean text without leaking raw U+202E', () => {
    const { formatYamlScalar } = require(path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js'));
    const out = formatYamlScalar('교실\u202e앱');
    assert.ok(out.startsWith('"') && out.endsWith('"'));
    assert.ok(!out.includes('\u202e'), 'raw U+202E must not appear in YAML scalar');
    assert.ok(out.includes('\\u202e'), 'escaped \\u202e sequence must appear in YAML scalar');
  });

  it('CDK-R67-02b: formatYamlScalar escapes full Bidi range and zero-width/BOM characters', () => {
    const { formatYamlScalar } = require(path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js'));
    const sample = 'a\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069\u200b\u200c\u200d\u200e\u200f\u202f\ufeffb';
    const out = formatYamlScalar(sample);
    assert.ok(!/[\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff]/.test(out));
    assert.ok(out.includes('\\u202e'));
    assert.ok(out.includes('\\u2067'));
    assert.ok(out.includes('\\u200b'));
    assert.ok(out.includes('\\ufeff'));
  });

  it('CDK-R67-02c: buildFlutterStandalonePubspecYaml strips raw Bidi/zero-width from description and sdkConstraint', () => {
    const { buildFlutterStandalonePubspecYaml } = require(path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js'));
    const yaml = buildFlutterStandalonePubspecYaml({
      packageName: 'a-b',
      description: 'x\u2067y\u200bz',
      sdkConstraint: '>=3.0.0\u202e <4.0.0',
    });
    assert.match(yaml, /^name: a_b$/m);
    assert.ok(!/[\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff]/.test(yaml));
    assert.ok(yaml.includes('\\u2067'));
    assert.ok(yaml.includes('\\u200b'));
    assert.ok(yaml.includes('\\u202e'));
  });

  // ── CDK-R67-03: codockBlocks escapeJsStringLiteral + CDK-R65-03a behavioral reinforcement + bdm-manifest message ──
  it('CDK-R67-03a: codockBlocks escapeJsStringLiteral source escapes Bidi, zero-width, BOM, and DEL/C1', () => {
    const src = readLf('src/logic/codockBlocks.ts');
    const idx = src.indexOf('function escapeJsStringLiteral(');
    assert.ok(idx >= 0, 'escapeJsStringLiteral must exist');
    const slice = src.slice(idx, idx + 500);
    assert.match(slice, /\\u202a-\\u202e/);
    assert.match(slice, /\\u2066-\\u2069/);
    assert.match(slice, /\\u200b-\\u200f/);
    assert.match(slice, /\\ufeff/);
  });

  it('CDK-R67-03b: escapeJsStringLiteral behavioral check escapes Bidi, angle brackets, LS/PS, and zero-width', () => {
    const src = readLf('src/logic/codockBlocks.ts');
    const start = src.indexOf('function escapeJsStringLiteral(');
    const end = src.indexOf('\n}', start);
    assert.ok(start >= 0 && end > start);
    const fnSrc = src.slice(start, end + 2);
    const transpiled = ts.transpileModule(`${fnSrc}\nexports.escapeJsStringLiteral = escapeJsStringLiteral;`, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const mod = { exports: {} };
    new Function('exports', transpiled)(mod.exports);
    const out = mod.exports.escapeJsStringLiteral('</script>\u202e\u2067\u200b\ufeff\u2028\u2029');
    assert.ok(!/[<>\u2028\u2029\u202a-\u202e\u2066-\u2069\u200b-\u200f\ufeff]/.test(out));
    assert.ok(out.includes('\\u003c'));
    assert.ok(out.includes('\\u202e'));
    assert.ok(out.includes('\\u2067'));
  });

  it('CDK-R67-03c: CDK-R65-03a behavioral reinforcement — buildFlutterDartSource escapes Bidi in widget props & meta', () => {
    const { buildFlutterDartSource } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { title: '제목\u202e테스트' }, nodes: ['t1', 'b1'] },
      t1: { type: { resolvedName: 'CodockText' }, props: { text: '안내\u202e텍스트\u2066' }, nodes: [] },
      b1: { type: { resolvedName: 'CodockButton' }, props: { label: '클릭\u2067버튼\u2069' }, nodes: [] },
    });
    const dart = buildFlutterDartSource({
      meta: { id: 'demo-bidi', name: '앱\u202e제목', version: '1.0.0' },
      uiJson,
      tsCode: '',
    });
    assert.ok(!/[\u202a-\u202e\u2066-\u2069]/.test(dart), 'buildFlutterDartSource output must not contain raw Bidi chars');
    assert.match(dart, /\\u\{?202e\}?/i);
    assert.match(dart, /\\u\{?2067\}?/i);
  });

  it('CDK-R67-03d: CDK-R65-03a behavioral reinforcement — buildFlutterStandaloneDartSource escapes Bidi', () => {
    const { buildFlutterStandaloneDartSource } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { title: '단독\u202e제목' }, nodes: ['t1'] },
      t1: { type: { resolvedName: 'CodockText' }, props: { text: '단독\u202d앱\u2068' }, nodes: [] },
    });
    const dart = buildFlutterStandaloneDartSource({
      name: '스탠드얼론\u202e',
      meta: { id: 'standalone-bidi', name: '스탠드얼론\u202e', version: '1.0.0' },
      uiJson,
      tsCode: '',
    });
    assert.ok(!/[\u202a-\u202e\u2066-\u2069]/.test(dart), 'buildFlutterStandaloneDartSource output must not contain raw Bidi chars');
    assert.match(dart, /\\u\{?202e\}?/i);
    assert.match(dart, /\\u\{?202d\}?/i);
  });

  it('CDK-R67-03e: validateBdmManifest standalone sys/mod rejection error message mentions sys, mod explicitly', () => {
    const { validateBdmManifest } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const res = validateBdmManifest({
      id: 'sys',
      name: 'System',
      version: '1.0.0',
      tier: 'third',
      kind: 'web',
      schemaVersion: 3,
      entry: 'index.html',
    });
    assert.ok(Array.isArray(res) && res.length > 0, 'validateBdmManifest must return error array');
    assert.ok(res.some((e) => /sys,\s*mod/.test(e)), `Expected error mentioning sys, mod; got: ${res.join(' | ')}`);
  });

  // ── CDK-R67-04: Electron / FS TOCTOU & Dangling Symlink Parity ──
  it('CDK-R67-04a: validateAsarHeader checks fstat.size !== stat.size after O_NOFOLLOW open', () => {
    const src = readLf('electron/exporters/electronExporter.ts');
    const idx = src.indexOf('function validateAsarHeader(');
    assert.ok(idx >= 0);
    const slice = src.slice(idx, idx + 1100);
    assert.match(slice, /fstat\.size !== stat\.size/);
  });

  it('CDK-R67-04b: mcpServer.ts defines pathPresentNoFollow using lstatSync without following symlinks', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    const idx = src.indexOf('function pathPresentNoFollow(');
    assert.ok(idx >= 0, 'pathPresentNoFollow helper must exist');
    const slice = src.slice(idx, idx + 250);
    assert.match(slice, /fs\.lstatSync\(targetPath\)/);
    assert.match(src, /if \(pathPresentNoFollow\(filePath\)\)/);
    assert.match(src, /if \(pathPresentNoFollow\(backupPath\)\)/);
  });

  it('CDK-R67-04c: mcpServer.ts uses pathPresentNoFollow so dangling symlinks trigger backup fallback & snapshot rejection', () => {
    const { loadProjectFromDir, loadRecoverySnapshotFromDir } = require(path.join(ROOT, 'dist-electron/electron/mcp/mcpServer.js'));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r67-mcp-'));
    try {
      const bakPath = path.join(tmpDir, 'codock.project.json.bak');
      fs.writeFileSync(bakPath, JSON.stringify({
        meta: { id: 'recovered-bak', name: 'Recovered Backup', version: '1.0.0' },
        uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { title: 'Recovered' }, nodes: [] } }),
        tsCode: '',
        blocksXml: '',
      }), 'utf8');
      const primaryPath = path.join(tmpDir, 'codock.project.json');
      const snapPath = path.join(tmpDir, '.codock.recovery.json');
      try {
        fs.symlinkSync(path.join(tmpDir, 'nonexistent-target.json'), primaryPath);
        fs.symlinkSync(path.join(tmpDir, 'nonexistent-snap.json'), snapPath);
      } catch (err) {
        if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
          const src = readLf('electron/mcp/mcpServer.ts');
          assert.match(src, /function pathPresentNoFollow\(/);
          return;
        }
        throw err;
      }
      const loaded = loadProjectFromDir(tmpDir);
      assert.equal(loaded.meta.id, 'recovered-bak', 'dangling primary symlink must fall back to valid .bak');
      const snap = loadRecoverySnapshotFromDir(tmpDir);
      assert.equal(snap.ok, false, 'dangling recovery snapshot symlink must return ok: false');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R67-04d: mcpServer.ts loadRecoverySnapshotFromDir uses pathPresentNoFollow for snapshot presence checks', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    const idx = src.indexOf('export function loadRecoverySnapshotFromDir(');
    assert.ok(idx >= 0);
    const slice = src.slice(idx, idx + 500);
    assert.match(slice, /pathPresentNoFollow\(snapPath\)/);
  });

  // ── CDK-R67-05: Tunnel / UI Error Redaction Parity & Boundary Guards ──
  it('CDK-R67-05a: sanitizeTunnelStderrLine redacts OSC/8-bit CSI, fullwidth ASCII, NBSP, auth/cookie headers, and password/secret keys', () => {
    const { sanitizeTunnelStderrLine } = require(path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js'));
    const vectors = [
      ['\x1b]0;title\x07Bearer secret_osc_12345', 'secret_osc_12345'],
      ['\x9b31mBearer secret_csi8_12345', 'secret_csi8_12345'],
      ['Authorization: Token my_secret_value_12345', 'my_secret_value_12345'],
      ['Proxy-Authorization: Token proxy_secret_12345', 'proxy_secret_12345'],
      ['X-CF-Access-Client-Secret: cf_secret_12345', 'cf_secret_12345'],
      ['Cookie: session=abc123def456; token=xyz987', 'abc123def456'],
      ['password=supersecretpass', 'supersecretpass'],
      ['{"secret":"supersecretval"}', 'supersecretval'],
      ['Bearer: my_bearer_secret_12345', 'my_bearer_secret_12345'],
      ['Authorization: Bearer my\u00a0secret_12345', 'secret_12345'],
      ['\uff22\uff45\uff41\uff52\uff45\uff52 fw_secret_12345', 'fw_secret_12345'],
      ['ftps://user:pass@example.com/path', 'user:pass'],
    ];
    for (const [input, secret] of vectors) {
      const out = sanitizeTunnelStderrLine(input);
      assert.ok(!out.includes(secret), `sanitizeTunnelStderrLine leaked "${secret}" in output: ${out}`);
    }
  });

  it('CDK-R67-05b: tunnelManager.ts uses StringDecoder("utf8") for chunked stdout/stderr decoding', () => {
    const src = readLf('electron/mcp/tunnelManager.ts');
    assert.match(src, /import \{ StringDecoder \} from 'string_decoder';/);
    assert.match(src, /new StringDecoder\('utf8'\)/);
    assert.match(src, /stderrDecoder.*stdoutDecoder|stdoutDecoder.*stderrDecoder/s);
  });

  it('CDK-R67-05c: src/utils/errorRedaction.ts maintains secret redaction parity with tunnelManager without lookbehind', () => {
    const src = readLf('src/utils/errorRedaction.ts');
    assert.doesNotMatch(src, /\(\?<[=!]/, 'errorRedaction.ts must not use lookbehind regex for Safari/WebKit');
    const { redactErrorText } = loadTsModule('src/utils/errorRedaction.ts');
    const vectors = [
      ['X-API-Key: sk_live_1234567890abcdef', 'sk_live_1234567890abcdef'],
      ['X-Auth-Token: auth_tok_12345', 'auth_tok_12345'],
      ['X-CF-Access-Client-Secret: cf_ui_secret_123', 'cf_ui_secret_123'],
      ['Authorization: Token ui_tok_secret_12345', 'ui_tok_secret_12345'],
      ['--token="unclosed_secret_12345', 'unclosed_secret_12345'],
      ['CLOUDFLARE_API_TOKEN=cf_api_tok_98765', 'cf_api_tok_98765'],
      ['B\u200be\u200ba\u200br\u200be\u200br secret_after_zwsp', 'secret_after_zwsp'],
      ['password=ui_pass_secret_123', 'ui_pass_secret_123'],
    ];
    for (const [input, secret] of vectors) {
      const out = redactErrorText(input);
      assert.ok(!out.includes(secret), `redactErrorText leaked "${secret}" in output: ${out}`);
    }
  });

  it('CDK-R67-05d: ExportModal runWebDeployBundle wraps results in redactExportResult', () => {
    const src = readLf('src/panels/ExportModal.tsx');
    const idx = src.indexOf('CDK-R67-05: redact warnings/messages in web-deploy');
    assert.ok(idx >= 0);
    const slice = src.slice(idx, idx + 350);
    assert.match(slice, /redactExportResult\(\{/);
    assert.match(slice, /target: 'web-deploy'/);
  });

  it('CDK-R67-05e: main.tsx guards componentDidCatch logging in try/catch so thrown stack/getters never break ErrorBoundary', () => {
    const mainSrc = readLf('src/main.tsx');
    const catchIdx = mainSrc.indexOf('componentDidCatch(');
    assert.ok(catchIdx >= 0);
    const catchSlice = mainSrc.slice(catchIdx, catchIdx + 500);
    assert.match(catchSlice, /try \{[\s\S]*?CodockErrorBoundary\.redactErrorText/);
    assert.match(catchSlice, /catch \{/);
  });

  // ── CDK-R67-06: Popup CSP, Single BlocklyWorkspace in Split Mode, McpPanel A11y ──
  it('CDK-R67-06a: POPUP_PREVIEW_WRAPPER_CSP includes base-uri none and form-action none without allow-same-origin', () => {
    const { POPUP_PREVIEW_WRAPPER_CSP, POPUP_PREVIEW_SANDBOX_FLAGS } = loadTsModule('src/utils/sandboxedPopupPreview.ts');
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes("base-uri 'none';"));
    assert.ok(POPUP_PREVIEW_WRAPPER_CSP.includes("form-action 'none';"));
    assert.ok(!POPUP_PREVIEW_SANDBOX_FLAGS.includes('allow-same-origin'));
  });

  it('CDK-R67-06b: buildSandboxedPopupPreviewHtml embeds base-uri none and form-action none in wrapper CSP meta tag', () => {
    const mod = loadTsModule('src/utils/sandboxedPopupPreview.ts');
    const html = mod.buildSandboxedPopupWrapperHtml('Test');
    assert.match(html, /base-uri 'none'/);
    assert.match(html, /form-action 'none'/);
    assert.doesNotMatch(html, /allow-same-origin/);
  });

  it('CDK-R67-06c: McpPanel guards concurrent clipboard paste and sets aria-busy on paste/apply buttons', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    assert.match(src, /pasteInFlightRef\.current/);
    const pasteIdx = src.indexOf('data-testid="p2p-paste-remote-btn"');
    const applyIdx = src.indexOf('data-testid="p2p-apply-remote-btn"');
    assert.ok(pasteIdx >= 0 && applyIdx >= 0);
    assert.match(src.slice(Math.max(0, pasteIdx - 250), pasteIdx + 50), /aria-busy=\{p2pBusy\}/);
    assert.match(src.slice(Math.max(0, applyIdx - 300), applyIdx + 50), /aria-busy=\{p2pBusy\}/);
  });

  // ── CDK-R67-07: pack-self-bdm.mjs duplicate sort removal & per-file O_NOFOLLOW guard + Safari lookbehind check ──
  it('CDK-R67-07a: pack-self-bdm.mjs guards blockly/media per-file O_NOFOLLOW read with fstatSync identity check', () => {
    const src = readLf('scripts/pack-self-bdm.mjs');
    const idx = src.indexOf('CDK-R67-07: per-file O_NOFOLLOW');
    assert.ok(idx >= 0);
    const slice = src.slice(idx, idx + 700);
    assert.match(slice, /fs\.openSync\(realFull, openFlags\)/);
    assert.match(slice, /fs\.fstatSync\(fd\)/);
    assert.match(slice, /fs\.readFileSync\(fd\)/);
  });

  it('CDK-R67-07b: sdk/ and src/ contain zero lookbehind regexes for Safari/WebKit compatibility', () => {
    const scanDirs = ['sdk', 'src'];
    const offenders = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
          const text = fs.readFileSync(full, 'utf8');
          if (/\(\?<[=!]/.test(text)) {
            offenders.push(path.relative(ROOT, full).replace(/\\/g, '/'));
          }
        }
      }
    };
    for (const d of scanDirs) walk(path.join(ROOT, d));
    assert.deepEqual(offenders, [], `Lookbehind regex found in: ${offenders.join(', ')}`);
  });

  // ── CDK-R67-08: Audit report & user review guide sync ──
  it('CDK-R67-08a: Round 67 deep cross-audit report exists and documents R66 cross-audit and CDK-R67-01..09', () => {
    const report = readLf('audit/codock_deep_audit_round67_2026-12-26.md');
    assert.match(report, /46fa3ce9/);
    assert.match(report, /PR #208/);
    assert.match(report, /CDK-R66-01/);
    assert.match(report, /CDK-R66-09/);
    assert.match(report, /CDK-R67-01/);
    assert.match(report, /CDK-R67-09/);
    assert.match(report, /1,306/);
  });

  it('CDK-R67-08b: docs/codock_user_review_guide_2026-12-26.md is synchronized to Round 67 baseline and 1,306 tests', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /cbeb68ed/);
    assert.match(guide, /PR #209/);
    assert.match(guide, /1,306 tests/);
    assert.match(guide, /feat\/codock-round68-deep-audit/);
    assert.match(guide, /1,336 tests/);
    assert.doesNotMatch(guide, /feat\/codock-round66-deep-audit/);
  });

  // ── CDK-R67-09: Immutable contracts & cross-platform preservation ──
  it('CDK-R67-09a: immutable contract — googleDriveSync.ts lines 134 and 402 preserve CDK-R37-03 transition warning verbatim', () => {
    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const expected = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.equal(lines[133]?.trim(), expected, 'line 134 must match verbatim');
    assert.equal(lines[401]?.trim(), expected, 'line 402 must match verbatim');
  });

  it('CDK-R67-09b: immutable contract — public Flutter BDM fixtures SHA-256 unchanged', () => {
    const sha256 = (rel) => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex');
    assert.equal(
      sha256('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597'
    );
    assert.equal(
      sha256('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8'
    );
  });

  it('CDK-R67-09c: cross-platform contract — macOS build/signing/export paths remain intact', () => {
    const yml = readLf('.github/workflows/build.yml');
    const signCfg = readLf('scripts/electron-signing-config.cjs');
    const exporter = readLf('electron/exporters/electronExporter.ts');
    const modal = readLf('src/panels/ExportModal.tsx');
    assert.match(yml, /^\s*build-macos:/m);
    assert.match(yml, /^\s*attach-macos-release:/m);
    assert.match(signCfg, /macConfig/);
    assert.match(exporter, /darwin-arm64/);
    assert.match(modal, /ALL_PLATFORMS/);
    assert.match(modal, /darwin-arm64/);
  });
});
