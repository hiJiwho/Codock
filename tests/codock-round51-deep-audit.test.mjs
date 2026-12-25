import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function readLf(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

describe('Codock Round 51 Final Polish Deep Audit (CDK-R51-01..09)', () => {
  it('CDK-R51-01a: HomeScreen Linux download card, README, build.yml, and review guide align on .AppImage / .tar.gz (no stale .deb)', () => {
    const home = readLf('src/panels/HomeScreen.tsx');
    assert.match(home, /Linux · \.AppImage \/ \.tar\.gz/);
    assert.match(home, /Linux \.AppImage \/ \.tar\.gz 다운로드/);
    assert.doesNotMatch(home, /Linux · \.AppImage \/ \.deb/);
    assert.doesNotMatch(home, /Linux \.AppImage \/ \.deb 다운로드/);

    const signingCfg = readLf('scripts/electron-signing-config.cjs');
    assert.match(signingCfg, /target:\s*'AppImage'/);
    assert.match(signingCfg, /target:\s*'tar\.gz'/);

    const buildYml = readLf('.github/workflows/build.yml');
    assert.match(buildYml, /release\/\*\.AppImage/);
    assert.match(buildYml, /release\/\*\.tar\.gz/);
    assert.match(buildYml, /e\.g\. v0\.9\.7/);

    const readme = readLf('README.md');
    assert.match(readme, /codock-Windows-x64.*`\.exe` \/ `\.zip`/);
    assert.match(readme, /codock-Linux-x64.*`\.AppImage` \/ `\.tar\.gz`/);
    assert.match(readme, /workflow_dispatch/);

    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /Linux `\.AppImage`·`\.tar\.gz`/);
    assert.match(guide, /Quick 전체 \/ Named UI만/);
  });

  it('CDK-R51-01b: CODOCK_API_REFERENCE.md documents all 14 real MCP tools matching mcpServer.ts (no stale export_target)', () => {
    const apiRef = readLf('docs/CODOCK_API_REFERENCE.md');
    assert.doesNotMatch(apiRef, /`export_target`/);
    for (const toolName of [
      'get_project_info',
      'read_ui_tree',
      'update_ui_tree',
      'read_widget_ui_tree',
      'update_widget_ui_tree',
      'read_code',
      'write_code',
      'list_components',
      'get_api_reference',
      'validate_store_pr',
      'update_manifest',
      'export_bdm',
      'export_electron',
      'get_cloud_status',
    ]) {
      assert.ok(apiRef.includes(`\`${toolName}\``), `Missing MCP tool in API reference: ${toolName}`);
    }

    const matrix = readLf('docs/mcp_connection_matrix.md');
    assert.match(matrix, /중지됨/);
    assert.match(matrix, /터널 오류/);
    assert.match(matrix, /codock mcp/);
  });

  it('CDK-R51-02a: encodeP2pQrMatrix exercises all 8 masks (0..7) with identical Copy 1 & Copy 2 BCH format info', () => {
    const { encodeP2pQrMatrix } = require('../dist-electron/sdk/p2p-qr-code.js');
    const EXPECTED_L_FORMAT = [
      0x77c4, 0x72f3, 0x7daa, 0x789d,
      0x662f, 0x6318, 0x6c41, 0x6976,
    ];
    const vectors = [
      ['vec-0', 0],
      ['vec-12', 1],
      ['vec-3', 2],
      ['vec-4', 3],
      ['vec-71', 4],
      ['vec-191', 5],
      ['vec-14', 6],
      ['vec-2', 7],
    ];

    const readCopy1 = (m) => {
      const coords = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
      ];
      let bits = 0;
      for (const [r, c] of coords) {
        bits = (bits << 1) | m.modules[r * m.size + c];
      }
      return bits;
    };

    const readCopy2 = (m) => {
      const s = m.size;
      const coords = [
        [s - 1, 8], [s - 2, 8], [s - 3, 8], [s - 4, 8], [s - 5, 8], [s - 6, 8], [s - 7, 8],
        [8, s - 8], [8, s - 7], [8, s - 6], [8, s - 5], [8, s - 4], [8, s - 3], [8, s - 2], [8, s - 1],
      ];
      let bits = 0;
      for (const [r, c] of coords) {
        bits = (bits << 1) | m.modules[r * s + c];
      }
      return bits;
    };

    for (const [input, expectedMask] of vectors) {
      const matrix = encodeP2pQrMatrix(input);
      assert.equal(matrix.size, 21);
      const c1 = readCopy1(matrix);
      const c2 = readCopy2(matrix);
      assert.equal(c1, c2, `Format Copy 1/2 mismatch for ${input}`);
      assert.equal(c1, EXPECTED_L_FORMAT[expectedMask], `Unexpected BCH format bits for ${input} (mask ${expectedMask})`);
    }
  });

  it('CDK-R51-02b: renderP2pQrSvgPath rejects null/undefined, non-QR-version sizes (22..24, 176), and oversized modules with RangeError', () => {
    const { renderP2pQrSvgPath } = require('../dist-electron/sdk/p2p-qr-code.js');
    assert.throws(() => renderP2pQrSvgPath(null), RangeError);
    assert.throws(() => renderP2pQrSvgPath(undefined), RangeError);
    for (const badSize of [0, 20, 22, 23, 24, 176, 181, 21.5]) {
      const len = Number.isInteger(badSize) && badSize > 0 ? badSize * badSize : 0;
      assert.throws(
        () => renderP2pQrSvgPath({ version: 1, size: badSize, byteLength: 1, denseWarning: false, modules: new Uint8Array(len) }),
        RangeError,
        `Expected RangeError for invalid QR size ${badSize}`,
      );
    }
    // Non-square / oversized modules buffer
    assert.throws(
      () => renderP2pQrSvgPath({ version: 1, size: 21, byteLength: 1, denseWarning: false, modules: new Uint8Array(500) }),
      RangeError,
    );
  });

  it('CDK-R51-02c: renderP2pQrSvgPath handles quietZone edge values (NaN/Infinity/negative/float/>32) and run-length merging boundaries', () => {
    const { encodeP2pQrMatrix, renderP2pQrSvgPath } = require('../dist-electron/sdk/p2p-qr-code.js');
    const hello = encodeP2pQrMatrix('HELLO');
    assert.equal(renderP2pQrSvgPath(hello, undefined).totalSize, 29);
    assert.equal(renderP2pQrSvgPath(hello, Number.NaN).totalSize, 29);
    assert.equal(renderP2pQrSvgPath(hello, Number.POSITIVE_INFINITY).totalSize, 29);
    assert.equal(renderP2pQrSvgPath(hello, -5).totalSize, 21);
    assert.equal(renderP2pQrSvgPath(hello, 0.9).totalSize, 21);
    assert.equal(renderP2pQrSvgPath(hello, 4.9).totalSize, 29);
    assert.equal(renderP2pQrSvgPath(hello, 32.9).totalSize, 85);
    assert.equal(renderP2pQrSvgPath(hello, 100).totalSize, 85);

    // Run-length merging boundaries: full-dark row 0, full-light row 1, singletons at col 0 & 20 on row 2, trailing 3-run on row 20
    const modules = new Uint8Array(21 * 21);
    for (let c = 0; c < 21; c += 1) modules[c] = 1;
    modules[2 * 21 + 0] = 1;
    modules[2 * 21 + 20] = 1;
    modules[20 * 21 + 18] = 1;
    modules[20 * 21 + 19] = 1;
    modules[20 * 21 + 20] = 1;
    const svg = renderP2pQrSvgPath({ version: 1, size: 21, byteLength: 1, denseWarning: false, modules }, 0);
    assert.equal(svg.viewBox, '0 0 21 21');
    assert.equal(svg.pathD, 'M0,0h21v1h-21zM0,2h1v1h-1zM20,2h1v1h-1zM18,20h3v1h-3z');
  });

  it('CDK-R51-03a: lazyWithRetry uses .then(cleanup, cleanup), per-key generations, no-op on empty/whitespace clear, and LRU cap 64', () => {
    const src = readLf('src/utils/lazyWithRetry.ts');
    assert.doesNotMatch(src, /void\s+runPromise\.finally\(/);
    assert.match(src, /runPromise\.then\(cleanup,\s*cleanup\)/);
    assert.match(src, /keyCacheGenerations/);
    assert.match(src, /function normalizeCacheKey/);
    assert.match(src, /failedChunkCooldown\.delete\(normalizedKey\);\s*\n\s*if \(failedChunkCooldown\.size >= MAX_FAILED_CHUNK_CACHE_ENTRIES\)/);
    assert.match(src, /if \(normalizedKey && !isCurrentGen\(\)\)/);
  });

  it('CDK-R51-04: PanelErrorBoundary gates resetFailedLazyModules on chunk errors, resets retryInFlight on bailout, and guards focus restoration', () => {
    const src = readLf('src/components/PanelErrorBoundary.tsx');
    const cduIdx = src.indexOf('componentDidUpdate(');
    const hrIdx = src.indexOf('private handleRetry');
    assert.ok(cduIdx > 0 && hrIdx > cduIdx);
    const cduSlice = src.slice(cduIdx, hrIdx);
    assert.match(cduSlice, /if \(isChunkLoadError\(this\.state\.error\)\)\s*\{\s*resetFailedLazyModules\(\);/s);

    const hrSlice = src.slice(hrIdx, src.indexOf('private handleReload'));
    assert.match(hrSlice, /if \(this\.state\.error && isChunkLoadError\(this\.state\.error\)\)\s*\{\s*resetFailedLazyModules\(\);/s);
    assert.match(hrSlice, /this\.retryInFlight = false;\s*\n\s*return prev;/);

    // InlineErrorAlert focus restoration avoids stealing focus from newly focused elements or document.body
    assert.match(src, /prevFocus !== document\.body/);
    assert.match(src, /shouldRestore/);
  });

  it('CDK-R51-05a: redactNamedTunnelTokenInText handles >512-char tokens, 4x percent-encoding, double JSON escapes, multi-space wrap, and ZWSP', () => {
    const { redactNamedTunnelTokenInText } = require('../dist-electron/sdk/named-tunnel-config.js');
    const token = 'AbCd+Ef/Gh~IjKlMnOpQrStUvWxYz012345';

    // 4-layer percent encoding (%2525252B) & nested %25%32%42 & hybrid \u00252b
    const quad = token.replace('+', '%2525252B');
    const nested = token.replace('+', '%25%32%42');
    const hybrid = token.replace('+', '\\u00252b');
    const doubleJson = token.replace('/', '\\\\/').replace('+', '\\\\u002b');
    const wrapped = `${token.slice(0, 10)}\n    ${token.slice(10, 20)}\r\n ${token.slice(20)}`;
    const zwsp = `${token.slice(0, 12)}\u200b${token.slice(12)}`;

    for (const [label, sample] of [
      ['quad', `log=${quad}`],
      ['nested', `log=${nested}`],
      ['hybrid', `log=${hybrid}`],
      ['doubleJson', `log=${doubleJson}`],
      ['wrapped', `log=${wrapped}`],
      ['zwsp', `log=${zwsp}`],
    ]) {
      const out = redactNamedTunnelTokenInText(sample, token);
      assert.equal(out, 'log=[REDACTED_TUNNEL_TOKEN]', `Failed to redact ${label} variant`);
    }

    // Long token (600 chars > old 512 regex cliff) with JSON slash, unicode escape, and newline split
    const longToken = `${'A'.repeat(290)}+/${'B'.repeat(308)}`;
    const obfuscatedLong = `${'A'.repeat(290)}\\u002b\\/\n  ${'B'.repeat(308)}`;
    const outLong = redactNamedTunnelTokenInText(`prefix ${obfuscatedLong} suffix`, longToken);
    assert.equal(outLong, 'prefix [REDACTED_TUNNEL_TOKEN] suffix');
  });

  it('CDK-R51-05b: McpPanel appendLogLine redacts active Named Tunnel token BEFORE slicing at 8,192 chars', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    const fnIdx = src.indexOf('const appendLogLine');
    assert.ok(fnIdx > 0);
    const body = src.slice(fnIdx, fnIdx + 700);
    const redactIdx = body.indexOf('redactNamedTunnelTokenInText');
    const sliceIdx = body.indexOf('preRedacted.slice(0, MAX_MCP_LOG_LINE_CHARS)');
    assert.ok(redactIdx > 0 && sliceIdx > redactIdx, 'Redaction must run before truncation');
  });

  it('CDK-R51-06: P2pMcpTransport seenNonces prunes exact TTL boundary (<=) and non-finite entries, and fails closed when saturated with active nonces', () => {
    const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
    let fakeNow = 1_000_000;
    const transport = new P2pMcpTransport({
      now: () => fakeNow,
      codecOptions: { maxClockSkewMs: 60_000 },
    });

    // Seed 255 entries at exact boundary (exp === now - skew = 940_000) + 1 fresh entry
    for (let i = 0; i < 255; i += 1) {
      assert.equal(transport.recordNonceOrReject(`boundary-${i}`, 940_000), true);
    }
    assert.equal(transport.recordNonceOrReject('fresh-active', 1_200_000), true);
    // Next insert triggers cleanup: all 255 boundary entries must be pruned, fresh-active preserved
    assert.equal(transport.recordNonceOrReject('after-boundary', 1_200_000), true);
    assert.equal(transport.seenNonces.size, 2);
    assert.equal(transport.recordNonceOrReject('fresh-active', 1_200_000), false, 'Active nonce replay must be blocked');

    // Non-finite expiresAt entry is sanitized/pruned cleanly
    transport.seenNonces.set('corrupt-nan', Number.NaN);
    for (let i = 0; i < 254; i += 1) {
      assert.equal(transport.recordNonceOrReject(`active-${i}`, 1_300_000), true);
    }
    // Size is now 257? Wait: 2 + 1 (nan) + 253 = 256; next insert prunes corrupt-nan and succeeds
    assert.equal(transport.seenNonces.has('corrupt-nan'), false);

    // Saturate all 256 slots with active unexpired nonces -> 257th must fail-closed (return false)
    while (transport.seenNonces.size < 256) {
      assert.equal(transport.recordNonceOrReject(`fill-${transport.seenNonces.size}`, 1_400_000), true);
    }
    assert.equal(transport.recordNonceOrReject('overflow-257', 1_400_000), false);
    assert.equal(transport.recordNonceOrReject('fresh-active', 1_400_000), false);
  });

  it('CDK-R51-07a: McpPanel guards handlePingP2pMcp with p2pOpGenRef & p2pRpcBusyRef, blocks handleCreateP2pOffer when connected, and prevents default on Esc', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    const offerIdx = src.indexOf('const handleCreateP2pOffer');
    const offerSlice = src.slice(offerIdx, offerIdx + 500);
    assert.match(offerSlice, /if \(p2pState === 'connected'\)/);
    assert.match(offerSlice, /p2pBusyRef\.current/);

    const pingIdx = src.indexOf('const handlePingP2pMcp');
    const pingSlice = src.slice(pingIdx, pingIdx + 950);
    assert.match(pingSlice, /const opGen = p2pOpGenRef\.current;/);
    assert.match(pingSlice, /opGen !== p2pOpGenRef\.current/);
    assert.match(pingSlice, /p2pRpcBusyRef\.current/);

    assert.match(src, /if \(isEscapeKey\(e\) && namedTunnelOpen\) \{\s*e\.preventDefault\(\);\s*e\.stopPropagation\(\);/s);
  });

  it('CDK-R51-07b: bdm-manifest detectPrivilegedApis catches non-zero comma/logical/ternary indirect eval, global destructuring, and Function.prototype.call', () => {
    const { detectPrivilegedApis } = require('../dist-electron/sdk/bdm-manifest.js');
    const bypassSamples = [
      '(1, eval)("1")',
      '(true && eval)("1")',
      '(true ? eval : 0)("1")',
      '(0, eval)?.call(null, "1")',
      'const { eval: e } = globalThis; e("1")',
      'Function.prototype.call.call(eval, null, "1")',
    ];
    for (const sample of bypassSamples) {
      const hits = detectPrivilegedApis(sample);
      assert.ok(hits.length > 0, `Expected detectPrivilegedApis to catch: ${sample}`);
    }
  });

  it('CDK-R51-07c: BlocklyWorkspace preserves raw blocksXml on initial mount error and guards mounted state on raw XML copy', () => {
    const src = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(src, /setFailedRawXml\(blocksXml \|\| initialXml\);/);
    assert.match(src, /if \(copied && isMountedRef\.current\)/);
    assert.match(src, /Node\.js 파일\/셸 API/);
  });

  it('CDK-R51-08: App, ExportModal, OnboardingOverlay, ProjectSettingsModal polish platform shortcuts, disabled reasons, and Korean copy', () => {
    const app = readLf('src/App.tsx');
    assert.doesNotMatch(app, /notify\('프리뷰 재시작 \(⌘R\)'\)/);
    assert.doesNotMatch(app, /aria-label="IDE Activity Bar"/);
    assert.doesNotMatch(app, /기존 초안이 덮어쓰여집니다\./);
    assert.doesNotMatch(app, /자동저장을/);
    assert.match(app, /aria-label="IDE 작업 표시줄"/);
    assert.match(app, /aria-label="프로젝트 이름"/);

    const exp = readLf('src/panels/ExportModal.tsx');
    assert.match(exp, /!storeValidation\.result\.valid/);

    const onb = readLf('src/panels/OnboardingOverlay.tsx');
    assert.match(onb, /<strong>팁:<\/strong>/);
    assert.match(onb, /첫 번째 단계입니다\./);

    const settings = readLf('src/panels/ProjectSettingsModal.tsx');
    assert.match(settings, /위젯 지원을 먼저 활성화해 주세요\./);
  });

  it('CDK-R51-09: CodeEditor, PreviewPane, AntigravityPanel, AssetStudioPanel, BlocklyWorkspace fix tooltips, copy feedback, and Korean consistency', () => {
    const ce = readLf('src/editor/CodeEditor.tsx');
    assert.match(ce, /useFallback \? 'Monaco 에디터로 다시 전환'/);

    const preview = readLf('src/panels/PreviewPane.tsx');
    assert.match(preview, /Codock 위젯 프레임 미리보기/);
    assert.match(preview, /Codock 라이브 미리보기/);

    const ag = readLf('src/panels/AntigravityPanel.tsx');
    assert.match(ag, /추가해 주세요/);
    assert.doesNotMatch(ag, /추가해줘/);
    assert.match(ag, /먼저 위에서 Antigravity CLI 또는 Shell을 실행하세요\./);

    const assets = readLf('src/panels/AssetStudioPanel.tsx');
    assert.match(assets, /썸네일을 클릭하거나 캔버스 이미지\/버튼으로 드래그하여 적용/);
    assert.match(assets, /copiedId === asset\.id \? '복사됨' : '참조 복사'/);

    const bw = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(bw, /disabled=\{extLoading\}/);
  });

  it('R51 Invariants: both Flutter BDM fixtures SHA-256 and CDK-R37-03 googleDriveSync.ts lines 134 & 402 remain intact', () => {
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );

    const lines = readLf('src/utils/googleDriveSync.ts').split('\n');
    const warnLine = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.ok(lines[133]?.includes(warnLine), 'Line 134 CDK-R37-03 fallback must remain intact');
    assert.ok(lines[401]?.includes(warnLine), 'Line 402 CDK-R37-03 fallback must remain intact');
  });
});
