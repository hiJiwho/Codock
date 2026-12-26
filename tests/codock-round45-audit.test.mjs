import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  const buf = fs.readFileSync(path.join(ROOT, relPath));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function safeRmDir(dirPath) {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // ignore Windows transient lock cleanup
  }
}

describe('Codock Round 45 deep audit regressions (CDK-R45-01..17)', () => {
  it('CDK-R45-01: asset-utils hardens SVG/CSS/data-URI sanitizer against active elements, external refs, and obfuscated schemes', () => {
    const { isSafeAssetDataUri, resolveAssetSrc } = require(path.join(ROOT, 'dist-electron/sdk/asset-utils.js'));

    // Safe SVG & PNG data URIs still pass
    const safeSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="8" fill="#2563eb"/></svg>').toString('base64');
    assert.equal(isSafeAssetDataUri(safeSvg), true);

    // Unsafe active SVG payloads are rejected
    const foreignObjSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><body onload="alert(1)"/></foreignObject></svg>').toString('base64');
    assert.equal(isSafeAssetDataUri(foreignObjSvg), false);

    const scriptSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    assert.equal(isSafeAssetDataUri(scriptSvg), false);

    const cssImportSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><style>@import url("https://evil.example/a.css");</style></svg>').toString('base64');
    assert.equal(isSafeAssetDataUri(cssImportSvg), false);

    const externalUseSvg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example/x.svg#id"/></svg>').toString('base64');
    assert.equal(isSafeAssetDataUri(externalUseSvg), false);

    // resolveAssetSrc blocks unsafe direct data: URIs
    assert.equal(resolveAssetSrc(scriptSvg, []), '');
    assert.equal(resolveAssetSrc('javascript:alert(1)', []), '');
  });

  it('CDK-R45-02: bdm-manifest & dual-runtime-guard close privilege bypasses and keep SDK_RECEIVER match spans exact', () => {
    const { getWebExportCompatibility } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const { analyzeDualRuntimeCompliance } = require(path.join(ROOT, 'dist-electron/sdk/dual-runtime-guard.js'));

    // Privileged Node/process/dynamic-import patterns are flagged
    const compatNode = getWebExportCompatibility(`const x = process['mainModule'];`);
    assert.equal(compatNode.compatible, false);
    assert.ok(compatNode.privilegedApis.length >= 1);

    const compatDyn = getWebExportCompatibility(`const m = await (import)('fs');`);
    assert.equal(compatDyn.compatible, false);
    assert.ok(compatDyn.privilegedApis.length >= 1);

    // Dual-runtime guard detects unbranched parenthesized / globalThis receivers accurately without leading whitespace capture
    const unbranched = analyzeDualRuntimeCompliance(`  (window.codock).neis.getMeal({ offsetDays: 0 });`);
    assert.equal(unbranched.compliant, false);
    assert.ok(unbranched.violations.length >= 1);

    const branched = analyzeDualRuntimeCompliance(`
      if (codock.env.isBdm) {
        await (window.codock).neis.getMeal({ offsetDays: 0 });
      } else {
        codock.toast('standalone');
      }
    `);
    assert.equal(branched.compliant, true);
  });

  it('CDK-R45-03: securityGuards & main.ts harden CSP masking, external URL canonicalization, and Windows path/System32 checks', () => {
    const { injectCspMetaSafe, isSafeExternalHttpUrl, isPathWithinAllowedRoots } = require(
      path.join(ROOT, 'dist-electron/electron/securityGuards.js'),
    );

    const csp = "default-src 'self'";
    const spoofed = `<html><head><title><meta http-equiv="Content-Security-Policy"></title></head><body>ok</body></html>`;
    const injected = injectCspMetaSafe(spoofed, csp);
    assert.ok(injected.includes(`<meta http-equiv="Content-Security-Policy" content="${csp}" />`));

    assert.equal(isSafeExternalHttpUrl('https://example.com/path?a=1'), true);
    assert.equal(isSafeExternalHttpUrl('https://user@example.com/'), false);
    assert.equal(isSafeExternalHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeExternalHttpUrl('https://evil.example\\@good.example'), false);

    const mainSrc = readLf('electron/main.ts');
    assert.match(mainSrc, /if \(isSafeExternalHttpUrl\(url\)\) \{\s*url = new URL\(url\)\.href;/);
    assert.equal(isPathWithinAllowedRoots('/tmp/nope', []), false);
  });

  it('CDK-R45-04: writeBufferAtomic, electronExporter writeFileAtomic, pack-self-bdm, and mcpServer writeFileAtomicSync preserve pre-existing tmpPath on EEXIST', () => {
    const { writeBufferAtomic } = require(path.join(ROOT, 'dist-electron/electron/exporters/exportSafety.js'));

    // Real runtime EEXIST collision test on writeBufferAtomic
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r45-eexist-'));
    const origRandomBytes = crypto.randomBytes;
    const origDateNow = Date.now;
    try {
      const targetFile = path.join(tmpDir, 'out.bin');
      const fixedNow = 1700000000000;
      const fixedBuf = Buffer.from('aabbccddeeff', 'hex');
      const collidingTmp = `${targetFile}.tmp-${process.pid}-${fixedNow}-aabbccddeeff`;
      fs.writeFileSync(collidingTmp, 'PRE_EXISTING_SENTINEL', 'utf8');

      crypto.randomBytes = () => fixedBuf;
      Date.now = () => fixedNow;

      assert.throws(
        () => writeBufferAtomic(targetFile, Buffer.from('NEW_DATA', 'utf8')),
        (err) => err && err.code === 'EEXIST',
        'writeBufferAtomic must throw EEXIST on colliding tmpPath',
      );
      assert.equal(
        fs.existsSync(collidingTmp),
        true,
        'pre-existing tmpPath must NOT be unlinked when flag: wx fails with EEXIST',
      );
      assert.equal(fs.readFileSync(collidingTmp, 'utf8'), 'PRE_EXISTING_SENTINEL');
    } finally {
      crypto.randomBytes = origRandomBytes;
      Date.now = origDateNow;
      safeRmDir(tmpDir);
    }

    // Source verification across all 4 atomic wx writers in the repo
    const safetySrc = readLf('electron/exporters/exportSafety.ts');
    assert.match(safetySrc, /let createdTmp = false;/);
    assert.match(safetySrc, /if \(createdTmp \|\| \(errCode && errCode !== 'EEXIST'/);

    const expSrc = readLf('electron/exporters/electronExporter.ts');
    assert.match(expSrc, /let createdTmp = false;/);
    assert.match(expSrc, /if \(createdTmp \|\| code === 'ENOSPC' \|\| code === 'EIO'\)/);
    assert.match(expSrc, /clock\\\$/);

    const packSrc = readLf('scripts/pack-self-bdm.mjs');
    assert.match(packSrc, /crypto\.randomBytes\(6\)\.toString\('hex'\)/);
    assert.match(packSrc, /let createdTmp = false;/);
    assert.match(packSrc, /code !== 'EEXIST'/);

    const mcpSrc = readLf('electron/mcp/mcpServer.ts');
    const atomicIdx = mcpSrc.indexOf('function writeFileAtomicSync(');
    assert.ok(atomicIdx > -1);
    const atomicSlice = mcpSrc.slice(atomicIdx, atomicIdx + 700);
    assert.match(atomicSlice, /let createdTmp = false;/);
    assert.match(atomicSlice, /errCode !== 'EEXIST'/);
  });

  it('CDK-R45-05: web-bdm-browser, webBdmExporter, flutterBdmExporter, and flutter-pubspec harden shell/YAML/symlink/staging/env safety', () => {
    const { sanitizeDartPackageName, formatYamlScalar } = require(path.join(ROOT, 'dist-electron/sdk/flutter-pubspec.js'));
    const { buildSafeCompilerEnv } = require(path.join(ROOT, 'dist-electron/electron/exporters/flutterBdmExporter.js'));

    // Dart package name bounded to 64 chars & YAML control chars escaped
    const longPkg = sanitizeDartPackageName('a'.repeat(100));
    assert.ok(longPkg.length <= 64);
    const yamlEscaped = formatYamlScalar('hi\x7f\u0085\u009f');
    assert.ok(yamlEscaped.includes('\\u007f') && yamlEscaped.includes('\\u0085') && yamlEscaped.includes('\\u009f'));

    // Safe LC_* allowlist blocks arbitrary LC_MALICIOUS
    const safeEnv = buildSafeCompilerEnv(undefined, true, { PATH: '/usr/bin', LC_ALL: 'C.UTF-8', LC_EVIL: 'bad' });
    assert.equal(safeEnv.LC_ALL, 'C.UTF-8');
    assert.equal(safeEnv.LC_EVIL, undefined);

    const webBrowserSrc = readLf('sdk/web-bdm-browser.ts');
    assert.match(webBrowserSrc, /\\u2018-\\u201f\\u2028\\u2029/);

    const webExpSrc = readLf('electron/exporters/webBdmExporter.ts');
    assert.match(webExpSrc, /let createdStagingDir = false;/);
    assert.match(webExpSrc, /pathPresentNoFollow/);

    const flutterExpSrc = readLf('electron/exporters/flutterBdmExporter.ts');
    assert.match(flutterExpSrc, /fs\.lstatSync\(outDir\)\.isSymbolicLink\(\)/);
  });

  it('CDK-R45-06: antigravityBridge, tunnelManager, mcpServer, and codock-cli harden env/streams/Origin/port validation', () => {
    const agSrc = readLf('electron/cli/antigravityBridge.ts');
    assert.match(agSrc, /'NODE_TLS_REJECT_UNAUTHORIZED'/);
    assert.match(agSrc, /'JAVA_TOOL_OPTIONS'/);
    assert.match(agSrc, /upper\.startsWith\('BASH_FUNC_'\)/);

    const tunnelSrc = readLf('electron/mcp/tunnelManager.ts');
    assert.match(tunnelSrc, /let rollingStdout = '';/);
    assert.match(tunnelSrc, /let rollingStderr = '';/);
    assert.match(tunnelSrc, /isRegularFileNoSymlink/);

    const cliSrc = readLf('sdk/codock-cli.mjs');
    assert.match(cliSrc, /if \(platforms\.length === 0\)/);
    assert.match(cliSrc, /\/\^\\d\+\$\/\.test\(rawPort\)/);
  });

  it('CDK-R45-07: ir-core, codock-sdk, and project-resilience harden CSS comment bypass, prototype keys, and total sanitize budget', () => {
    const { escapeHtml } = require(path.join(ROOT, 'dist-electron/sdk/ir-core.js'));
    assert.equal(escapeHtml('<b>x</b>'), '&lt;b&gt;x&lt;/b&gt;');

    const irSrc = readLf('sdk/ir-core.ts');
    assert.match(irSrc, /cross-fade\|element\|paint\|expression\|@import/);
    assert.match(irSrc, /p === 'behavior' \|\| p === '-moz-binding'/);

    const sdkSrc = readLf('sdk/codock-sdk.ts');
    assert.match(sdkSrc, /cleanModId\.length > 63/);
    assert.match(sdkSrc, /bannedKeys\.test\(cleanModId\)/);

    const resSrc = readLf('sdk/project-resilience.ts');
    assert.match(resSrc, /MAX_TOTAL_SANITIZE_NODES = 100_000/);
  });

  it('CDK-R45-08: flutter-logic-codegen emits valid Dart for bare optional calls (fn?.() & obj.fn?.()) with zero _o.() and ts-transpiler-browser caps cache entry size', () => {
    const { compileTsToFlutterDart } = require(path.join(ROOT, 'dist-electron/sdk/flutter-logic-codegen.js'));

    const cases = [
      {
        label: 'bare fn?.()',
        src: 'codock.onStart(() => { const fn = () => 1; fn?.(); });',
        expectSubstr: '((dynamic _o) => _o == null ? null : _o())(fn)',
      },
      {
        label: 'bare fn?.(42)',
        src: 'codock.onStart(() => { const fn = (x) => x; fn?.(42); });',
        expectSubstr: '((dynamic _o) => _o == null ? null : _o(42))(fn)',
      },
      {
        label: 'member obj.fn?.()',
        src: 'codock.onStart(() => { obj.fn?.(); });',
        expectSubstr: '((dynamic _fn) => _fn == null ? null : _fn())(obj.fn)',
      },
      {
        label: 'member obj.fn?.(1, "a")',
        src: 'codock.onStart(() => { obj.fn?.(1, "a"); });',
        expectSubstr: "((dynamic _fn) => _fn == null ? null : _fn(1, 'a'))(obj.fn)",
      },
      {
        label: 'chained obj?.fn?.(1)',
        src: 'codock.onStart(() => { obj?.fn?.(1); });',
        expectSubstr: '((dynamic _o) => _o == null ? null : ((dynamic _fn) => _fn == null ? null : _fn(1))(_o.fn))(obj)',
      },
      {
        label: 'computed a?.[0]?.()',
        src: 'codock.onStart(() => { a?.[0]?.(); });',
        expectSubstr: '((dynamic _o) => _o == null ? null : _o())(((dynamic _o) => _o == null ? null : _o[0])(a))',
      },
      {
        label: 'call result getFn()?.(3)',
        src: 'codock.onStart(() => { getFn()?.(3); });',
        expectSubstr: '((dynamic _o) => _o == null ? null : _o(3))(getFn())',
      },
    ];

    for (const tc of cases) {
      const out = compileTsToFlutterDart(tc.src, { mode: 'bdm', compIds: [] });
      assert.equal(out.handlersDart.includes('_o.('), false, `${tc.label} must never emit invalid _o.() Dart`);
      assert.equal(
        out.handlersDart.includes(tc.expectSubstr),
        true,
        `${tc.label} expected valid Dart "${tc.expectSubstr}", got:\n${out.handlersDart}`,
      );
    }

    // ts-transpiler-browser caps huge cache entries
    const transpilerSrc = readLf('sdk/ts-transpiler-browser.ts');
    assert.match(transpilerSrc, /MAX_TRANSPILE_CACHE_ENTRY_CHARS = 256 \* 1024/);
  });

  it('CDK-R45-09: Studio App.tsx, BlocklyWorkspace.tsx, and McpPanel.tsx harden storage SecurityError, UTF-8 XML cap, and unprintable logs', () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /else if \(e\.key === null\)/);
    assert.match(appSrc, /try \{ clearLocalDraftStorage\(window\.localStorage\); \} catch \{\}/);

    const blocklySrc = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(blocklySrc, /new TextEncoder\(\)\.encode\(initialXml\)/);
    assert.match(blocklySrc, /new TextEncoder\(\)\.encode\(nextXml\)/);

    const mcpPanelSrc = readLf('src/panels/McpPanel.tsx');
    assert.match(mcpPanelSrc, /\[unprintable log\]/);
  });

  it('CDK-R45-10: CI build.yml uses atomic single-fetch cloudflared SHA-256 verification, env-bound matrix vars, mktemp+trap, strict SemVer tag, and pinned firebase-tools', () => {
    const yml = readLf('.github/workflows/build.yml');
    assert.match(yml, /download_and_verify\(\)/);
    assert.match(yml, /Missing SHA-256 digest in GitHub release metadata/);
    assert.match(yml, /CF_TARGET: \$\{\{ matrix\.cf_target \}\}/);
    assert.match(yml, /Build & Package Electron App\n\s+shell: bash\n\s+env:\n\s+NPM_SCRIPT: \$\{\{ matrix\.script \}\}/);
    assert.match(yml, /tmp="\$\(mktemp "\$\{RUNNER_TEMP:-\/tmp\}\/cf(?:-tgz\.XXXXXX|\.XXXXXX\.tgz)"\)"/);
    assert.match(yml, /trap 'rm -f "\$tmp"' EXIT/);
    assert.match(yml, /firebase-tools@13\.31\.1/);
    assert.doesNotMatch(yml, /--token "\$FIREBASE_TOKEN"/);
  });

  it('CDK-R45-11: preserves CDK-R37-03 OAuth state transition compatibility and public .flutter.BDM fixture SHA-256 integrity', () => {
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );

    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /OAuth broker did not echo state; allowing login during transition/);
  });

  it('CDK-R45-12 & CDK-R45-15: Split View defaults to UI + BlocklyWorkspace with toggle to TS Code and updated tooltips/palette labels', () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /useState<'blocks' \| 'code'>\('blocks'\)/, 'splitLogicPane must default to blocks');
    assert.match(appSrc, /data-testid="codock-split-logic-tabs"/, 'split logic tabs bar must exist');
    assert.match(appSrc, /data-testid="codock-split-tab-blocks"/, 'split blocks tab must exist');
    assert.match(appSrc, /data-testid="codock-split-tab-code"/, 'split code tab must exist');
    assert.match(appSrc, /splitLogicPane === 'blocks' \?[\s\S]*?<BlocklyWorkspace/, 'split view must render BlocklyWorkspace when blocks tab is active');
    assert.match(appSrc, /setSplitLogicPane\('code'\);\s*setMode\('split'\);/, 'handleJumpToCode must switch split logic pane to code');
    assert.match(appSrc, /UI \+ 블록 코딩 \+ 도킹 프리뷰 분할 뷰/, 'command palette label must reflect UI + Blockly default');

    // Verify BlocklyWorkspace listener stays safely within 2200-char slice even on Windows CRLF
    const blocklyCrlf = readLf('src/logic/BlocklyWorkspace.tsx').replace(/\n/g, '\r\n');
    const listenerStart = blocklyCrlf.indexOf('const listener =');
    const onSyncIdx = blocklyCrlf.indexOf('onSyncRef.current(', listenerStart);
    assert.ok(listenerStart >= 0 && onSyncIdx > listenerStart, 'listener and onSyncRef.current must exist');
    assert.ok(onSyncIdx - listenerStart < 2150, `BlocklyWorkspace CRLF listener delta (${onSyncIdx - listenerStart}) must stay under 2150 chars`);
  });

  it('CDK-R45-13 & CDK-R45-16: HomeScreen clarifies Flutter standalone vs .flutter.BDM on web and renders responsive Download & Web Editor section', () => {
    const homeSrc = readLf('src/panels/HomeScreen.tsx');
    assert.match(homeSrc, /data-testid="codock-home-branch-flutter-app-web-hint"/);
    assert.match(homeSrc, /웹에선 Dart 소스 내보내기 · 데스크톱에서 빌드/);
    assert.match(homeSrc, /데스크톱 앱 전용 \(\.flutter\.BDM\)/);

    assert.match(homeSrc, /data-testid="codock-home-download-section"/);
    assert.match(homeSrc, /data-testid="codock-download-windows"/);
    assert.match(homeSrc, /data-testid="codock-download-linux"/);
    assert.match(homeSrc, /data-testid="codock-download-web-editor"/);
    assert.match(homeSrc, /https:\/\/github\.com\/hiJiwho\/Codock\/releases\/latest/);
    assert.match(homeSrc, /https:\/\/edit\.codock\.753210\.xyz\//);

    // Every target="_blank" anchor in HomeScreen must include rel="noopener noreferrer"
    const blankAnchors = homeSrc.match(/<a\b[^>]*target="_blank"[^>]*>/g) || [];
    assert.ok(blankAnchors.length >= 3, 'expected at least 3 external download/web-editor links');
    for (const tag of blankAnchors) {
      assert.match(tag, /rel="noopener noreferrer"/, `external link missing noopener noreferrer: ${tag}`);
    }
  });

  it('CDK-R45-14: ExportModal closes reliably on Escape key (window capture listener + modal-card onKeyDown, IME-safe)', () => {
    const exportSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(exportSrc, /useModalA11y\(dialogRef, onClose\)/);
    assert.match(exportSrc, /window\.addEventListener\('keydown', handleEscapeKeyDown, true\)/);
    assert.match(exportSrc, /if \(e\.isComposing \|\| e\.keyCode === 229\) return;/);
    assert.match(exportSrc, /data-testid="codock-export-modal-close"/);
    assert.match(exportSrc, /title="닫기 \(Esc\)"/);
  });

  it('CDK-R45-17: startGoogleOAuthLogin is popup-only (no page redirect fallback on popup block) while preserving CDK-R37-03', async () => {
    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    assert.doesNotMatch(driveSrc, /window\.location\.href\s*=/, 'googleDriveSync must never redirect window.location.href');
    assert.match(driveSrc, /OAuth broker did not echo state; allowing login during transition/, 'CDK-R37-03 transition warning must remain intact');

    // Real runtime test: when window.open returns null (popup blocked), reject with guidance error and do not mutate location.href
    const transpiled = ts.transpileModule(driveSrc, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const store = new Map();
    const loc = {
      origin: 'https://edit.codock.753210.xyz',
      pathname: '/',
      href: 'https://edit.codock.753210.xyz/',
    };
    const mockWin = {
      location: loc,
      sessionStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
      },
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      open: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
    };
    const mod = { exports: {} };
    const fn = new Function('exports', 'require', 'module', 'window', 'document', 'fetch', transpiled);
    fn(mod.exports, () => { throw new Error('unexpected require'); }, mod, mockWin, { title: 'Codock' }, async () => { throw new Error('unexpected fetch'); });

    await assert.rejects(
      mod.exports.startGoogleOAuthLogin(),
      /팝업이 차단되었습니다/,
      'popup block must reject with clear Korean guidance error',
    );
    assert.equal(loc.href, 'https://edit.codock.753210.xyz/', 'window.location.href must remain untouched when popup is blocked');
    assert.equal(store.size, 0, 'persisted OAuth state must be cleared on popup block');
  });
});
