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

const VALID_OFFER_SDP = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=ice-ufrag:abcd1234',
  'a=ice-pwd:abcdefghijklmnopqrstuvwx',
  `a=fingerprint:sha-256 ${Array(32).fill('AA').join(':')}`,
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  '',
].join('\r\n');

function extractQrFormatMask(matrix) {
  // Read primary 15-bit format info from row 8 / col 8 and unmask with 0x5412
  const { size, modules } = matrix;
  let bits = 0;
  const coords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5],
    [8, 7], [8, 8], [7, 8],
    [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (const [r, c] of coords) {
    bits = (bits << 1) | (modules[r * size + c] & 1);
  }
  const unmasked = bits ^ 0x5412;
  const data5 = (unmasked >>> 10) & 0x1f;
  const eccLevel = (data5 >>> 3) & 0x3;
  const mask = data5 & 0x7;
  return { eccLevel, mask, rawBits: bits };
}

describe('Codock Round 50 Milestone Deep Audit & User Review Readiness (CDK-R50-01..09)', () => {
  it('CDK-R50-01a: QR encoder selects optimal ISO mask (0..7) with valid ECC-L format bits, finder/dark module, and exact version boundaries', () => {
    const qr = require('../dist-electron/sdk/p2p-qr-code.js');

    // Known short vector "HELLO" -> V1 (21x21)
    const hello = qr.encodeP2pQrMatrix('HELLO');
    assert.ok(hello);
    assert.equal(hello.version, 1);
    assert.equal(hello.size, 21);
    assert.equal(hello.byteLength, 5);
    assert.equal(hello.denseWarning, false);
    // Dark module at (4*V+9, 8) = (13, 8)
    assert.equal(hello.modules[13 * 21 + 8], 1);
    // Top-left finder corners (0,0), (0,6), (6,0), (6,6) are dark; separator (7,0..7) is light
    assert.equal(hello.modules[0], 1);
    assert.equal(hello.modules[6], 1);
    assert.equal(hello.modules[6 * 21], 1);
    assert.equal(hello.modules[7 * 21], 0);
    // Format info ECC level = 0b01 (L) and mask in 0..7
    const fmt = extractQrFormatMask(hello);
    assert.equal(fmt.eccLevel, 0b01);
    assert.ok(fmt.mask >= 0 && fmt.mask <= 7);

    // URL vector -> V2 (25x25)
    const urlQr = qr.encodeP2pQrMatrix('https://example.com');
    assert.ok(urlQr);
    assert.equal(urlQr.version, 2);
    assert.equal(urlQr.size, 25);

    // Version capacity boundaries: V1-L=17B, V9-L=230B, V10-L=271B, V40-L=2953B (+/-1 byte)
    assert.equal(qr.encodeP2pQrMatrix('A'.repeat(17))?.version, 1);
    assert.equal(qr.encodeP2pQrMatrix('A'.repeat(18))?.version, 2);
    assert.equal(qr.encodeP2pQrMatrix('A'.repeat(230))?.version, 9);
    assert.equal(qr.encodeP2pQrMatrix('A'.repeat(231))?.version, 10);
    assert.equal(qr.encodeP2pQrMatrix('A'.repeat(271))?.version, 10);
    assert.equal(qr.encodeP2pQrMatrix('A'.repeat(272))?.version, 11);
    const maxV40 = qr.encodeP2pQrMatrix('A'.repeat(2953));
    assert.ok(maxV40);
    assert.equal(maxV40.version, 40);
    assert.equal(maxV40.size, 177);
    assert.equal(maxV40.denseWarning, true);
    // Overflow: +1 byte returns null cleanly without silent truncation
    assert.equal(qr.encodeP2pQrMatrix('A'.repeat(2954)), null);
    assert.equal(qr.encodeP2pQrMatrix(''), null);
  });

  it('CDK-R50-01b: QR SVG renderer resists XSS payloads, clamps invalid quietZone, rejects invalid matrices, and bounds V40 SVG size', () => {
    const qr = require('../dist-electron/sdk/p2p-qr-code.js');

    // Malicious XSS payload never leaks into SVG pathD or viewBox
    const xss = '"><script>alert(1)</script>&\'<]]>';
    const m = qr.encodeP2pQrMatrix(xss);
    assert.ok(m);
    const svg = qr.renderP2pQrSvgPath(m, 4);
    assert.match(svg.viewBox, /^0 0 \d+ \d+$/);
    assert.match(svg.pathD, /^[M\d,hv\-z]+$/);
    assert.equal(svg.pathD.includes('<'), false);
    assert.equal(svg.pathD.includes('script'), false);

    // Invalid quietZone options (negative, NaN, Infinity, huge, fractional) are safely clamped
    assert.equal(qr.renderP2pQrSvgPath(m, -100).totalSize, m.size);
    assert.equal(qr.renderP2pQrSvgPath(m, Number.NaN).totalSize, m.size + 8);
    assert.equal(qr.renderP2pQrSvgPath(m, Number.POSITIVE_INFINITY).totalSize, m.size + 8);
    assert.equal(qr.renderP2pQrSvgPath(m, 1e9).totalSize, m.size + 64);
    assert.equal(qr.renderP2pQrSvgPath(m, 4.9).totalSize, m.size + 8);

    // Invalid matrix dimensions throw RangeError instead of unbounded looping
    assert.throws(() => qr.renderP2pQrSvgPath({ version: 1, size: 9999, byteLength: 1, denseWarning: false, modules: new Uint8Array(1) }), RangeError);
    assert.throws(() => qr.renderP2pQrSvgPath({ version: 1, size: 21, byteLength: 1, denseWarning: false, modules: new Uint8Array(10) }), RangeError);

    // V40 SVG path length is strictly bounded (< 250 KiB)
    const v40 = qr.encodeP2pQrMatrix('B'.repeat(2953));
    assert.ok(v40);
    const v40Svg = qr.renderP2pQrSvgPath(v40, 4);
    assert.equal(v40Svg.viewBox, '0 0 185 185');
    assert.ok(v40Svg.pathD.length > 0 && v40Svg.pathD.length < 250_000);
  });

  it('CDK-R50-02: lazyWithRetry tracks generation counter, deduplicates in-flight cacheKey imports, caps failure cache, and handles empty-string cacheKey', () => {
    const src = readLf('src/utils/lazyWithRetry.ts');
    assert.match(src, /let generation = 0;/);
    assert.match(src, /if \(myGen === generation\)\s*\{\s*failedLazyResetters\.add\(resetLazy\);/s);
    assert.match(src, /generation \+= 1;/);
    assert.match(src, /if \(cacheKey !== undefined\)/);
    assert.match(src, /MAX_FAILED_CHUNK_CACHE_ENTRIES = 64/);
    assert.match(src, /inFlightImports\.get\(opts\.cacheKey\)/);
  });

  it('CDK-R50-03: PanelErrorBoundary guards rapid retry double-clicks, checks retry cap before resetFailedLazyModules, resets retryCount on healthy resetKey change, and restores inline focus', () => {
    const src = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(src, /private retryInFlight = false;/);
    assert.match(src, /if \(this\.retryInFlight \|\| this\.state\.retryCount >= MAX_PANEL_MANUAL_RETRIES\) return;/);
    // Retry cap check precedes resetFailedLazyModules() inside handleRetry
    const handleRetryIdx = src.indexOf('private handleRetry');
    const guardIdx = src.indexOf('this.state.retryCount >= MAX_PANEL_MANUAL_RETRIES', handleRetryIdx);
    const resetIdx = src.indexOf('resetFailedLazyModules()', handleRetryIdx);
    assert.ok(handleRetryIdx > 0 && guardIdx > handleRetryIdx && resetIdx > guardIdx);
    // Healthy resetKey change resets retryCount
    assert.match(src, /else if \(this\.state\.retryCount > 0\)\s*\{\s*this\.setState\(\{ retryCount: 0 \}\);/s);
    // Fallback action resets failed lazy modules on chunk errors
    assert.match(src, /if \(this\.state\.error && isChunkLoadError\(this\.state\.error\)\)\s*\{\s*resetFailedLazyModules\(\);/s);
    // InlineErrorAlert restores focus on unmount
    assert.match(src, /prevFocus\.isConnected && prevFocus !== alertRef\.current/);
  });

  it('CDK-R50-04: McpPanel prevents P2P cancel/reset race (p2pOpGenRef), clears consumed remote code, blocks offer while connected, cleans up on disconnect, and wires crispEdges + focus', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    assert.match(src, /const p2pOpGenRef = useRef\(0\);/);
    assert.match(src, /if \(!isMountedRef\.current \|\| opGen !== p2pOpGenRef\.current\) return;/);
    assert.match(src, /if \(remotePreview\.role === 'offer' && p2pState === 'connected'\)/);
    assert.match(src, /if \(inspected\.role === 'offer' && p2pState === 'connected'\)/);
    assert.match(src, /if \(p2pState === 'closed'\)/);
    assert.match(src, /className="mcp-p2p-qr-svg"/);
    assert.match(src, /shapeRendering="crispEdges"/);
    assert.match(src, /ref=\{p2pSectionRef\} tabIndex=\{-1\}/);
    assert.match(src, /p2pSectionRef\.current\?\.focus\(\)/);
    // copyText cleans up temporary textarea in finally
    assert.match(src, /finally\s*\{\s*if \(ta && ta\.parentNode\)\s*\{\s*ta\.parentNode\.removeChild\(ta\);/s);
  });

  it('CDK-R50-05a: redactNamedTunnelTokenInText blocks mixed-case/triple percent-encoding, %7E, uppercase folding, JSON escaped slash, unicode escapes, and newline-wrapped tokens', () => {
    const nt = require('../dist-electron/sdk/named-tunnel-config.js');
    const tok = 'AbCdEfGh+IjKl/MnOp=QrSt~UvWx1234';

    const cases = [
      `raw=${tok}`,
      `mixedSingle=AbCdEfGh%2bIjKl%2FMnOp%3dQrSt~UvWx1234`,
      `mixedDouble=AbCdEfGh%252BIjKl%252fMnOp%253DQrSt~UvWx1234`,
      `triple=AbCdEfGh%25252BIjKl%25252FMnOp%25253DQrSt~UvWx1234`,
      `tildeEnc=AbCdEfGh%2BIjKl%2FMnOp%3DQrSt%7EUvWx1234`,
      `upper=${tok.toUpperCase()}`,
      `jsonSlash={"token":"AbCdEfGh+IjKl\\/MnOp=QrSt~UvWx1234"}`,
      `unicodeEsc=AbCdEfGh\\u002bIjKl/MnOp=QrSt~UvWx1234`,
      `newlineSplit=AbCdEfGh+IjKl/Mn\nOp=QrSt~UvWx1234`,
    ];

    for (const sample of cases) {
      const out = nt.redactNamedTunnelTokenInText(sample, tok);
      assert.ok(out.includes('[REDACTED_TUNNEL_TOKEN]'), `Failed to redact: ${sample}`);
      assert.equal(out.includes('AbCdEfGh'), false, `Leaked prefix in: ${out}`);
      assert.equal(out.includes('UvWx1234'), false, `Leaked suffix in: ${out}`);
    }
  });

  it('CDK-R50-05b: McpPanel wires redactNamedTunnelTokenInText into logs, uses autoComplete=new-password, live status badge, and contains zero cloudflared execution/login code', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    assert.match(src, /redactNamedTunnelTokenInText\(truncated, activeNamedToken\)/);
    assert.match(src, /autoComplete="new-password"/);
    assert.match(src, /role="status"\s+aria-live="polite"\s+className=\{`mcp-status-badge[\s\S]{0,120}data-testid="badge-named-tunnel"/);
    assert.match(src, /namedHostnameInputRef\.current\?\.focus\(\)/);
    // Zero real cloudflared execution or Cloudflare login code in McpPanel
    assert.equal(/\b(?:spawn|execFile|child_process)\b/.test(src), false);
  });

  it('CDK-R50-06a: p2p-mcp-protocol rejects ASCII punycode (xn--) origins and returns invalid-json on malformed JSON keys', () => {
    const proto = require('../dist-electron/sdk/p2p-mcp-protocol.js');

    const puny = proto.canonicalizeP2pOrigin('https://xn--bcher-kva.example');
    assert.equal(puny.ok, false);
    assert.match(puny.error, /punycode|IDN/i);

    const subPuny = proto.canonicalizeP2pOrigin('https://sub.xn--80ak6aa92e.com');
    assert.equal(subPuny.ok, false);

    // Valid ASCII HTTPS and loopback still accepted
    assert.equal(proto.canonicalizeP2pOrigin('https://edit.codock.753210.xyz').ok, true);
    assert.equal(proto.canonicalizeP2pOrigin('http://localhost:5173').ok, true);

    // Malformed key escape returns 'invalid-json' instead of 'ok'
    assert.equal(proto.scanJsonDuplicateOrTooDeep('{"\\x":1}'), 'invalid-json');
  });

  it('CDK-R50-06b: P2pMcpTransport prunes expired seenNonces before evicting unexpired entries, rejects circular sendRequest params as Promise rejection, and sanitizes rate-limit options', async () => {
    const transportMod = require('../dist-electron/sdk/p2p-mcp-transport.js');
    const proto = require('../dist-electron/sdk/p2p-mcp-protocol.js');
    const src = readLf('sdk/p2p-mcp-transport.ts');

    // seenNonces upgraded to Map with expiry pruning
    assert.match(src, /private seenNonces = new Map<string, number>\(\);/);
    assert.match(src, /if \(exp < now - skew\)/);

    // Non-positive / NaN rate-limit options sanitized without breaking transport
    const t = new transportMod.P2pMcpTransport({
      maxMessagesPerSecond: Number.NaN,
      maxInvalidMessagesPerSecond: 0,
      maxConcurrentInboundRequests: -5,
    });
    assert.equal(t.getState(), 'idle');

    // sendRequest rejects asynchronously (does not throw synchronously) on circular params when channel is open
    const fakeChannel = { readyState: 'open', bufferedAmount: 0, send() {}, close() {} };
    t.dc = fakeChannel;
    const cyclic = {};
    cyclic.self = cyclic;
    await assert.rejects(() => t.sendRequest('tools/list', cyclic), TypeError);

    // Valid offer code structure still encodes cleanly
    const encoded = proto.encodeP2pSignalingCode({
      v: 1,
      role: 'offer',
      sessionId: 'r50sess1',
      nonce: 'a1b2c3d4e5f60718293a4b5c',
      sdp: VALID_OFFER_SDP,
      iceCandidates: [],
      createdAt: 1_700_000_000_000,
      expiresAt: 1_700_000_300_000,
    }, { nowMs: 1_700_000_000_000 });
    assert.equal(encoded.ok, true);
  });

  it('CDK-R50-07: detectPrivilegedApis catches eval?.call, Function?.bind, bracket call/apply/bind, and Reflect?.apply / Reflect["apply"]', () => {
    const manifest = require('../dist-electron/sdk/bdm-manifest.js');
    const payloads = [
      'eval?.call(null, "1+1")',
      'eval?.apply(null, ["1+1"])',
      'Function?.bind(null)("return 1")',
      'eval["call"](null, "1+1")',
      "Function['apply'](null, ['return 1'])",
      'eval?.["bind"](null)("1+1")',
      'Reflect?.apply(eval, null, ["1+1"])',
      "Reflect['apply'](Function, null, ['return 1'])",
    ];
    for (const code of payloads) {
      const hits = manifest.detectPrivilegedApis(code);
      assert.ok(hits.length > 0, `Expected privileged API hit for: ${code}`);
    }
  });

  it('CDK-R50-08: BlocklyWorkspace displays dynamic 2 MB XML limit notice (not 1 MB) and preserves raw blocksXml prop on external sync failure', () => {
    const src = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.equal(src.includes('안전 한도(1 MB)'), false);
    assert.match(src, /const limitMb = Math\.round\(MAX_BLOCKS_XML_BYTES \/ \(1024 \* 1024\)\);/);
    assert.match(src, /안전 한도\(\$\{limitMb\} MB\)/);
    assert.match(src, /setFailedRawXml\(blocksXml \|\| nextXml\);/);
  });

  it('CDK-R50-09: ExportModal disables Store PR command button during busy, guards onKeyDown with isTopActiveModal, and studio.css uses dvh modal cap', () => {
    const exportSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(exportSrc, /data-testid="codock-export-store-pr-cmd-btn"[\s\S]{0,200}disabled=\{busy \|\| !storeValidation\.result\.valid/);
    assert.match(exportSrc, /isEscapeKey\(e\) && !e\.nativeEvent\?\.isComposing && e\.keyCode !== 229 && isTopActiveModal\(dialogRef\)/);

    const cssSrc = readLf('src/styles/studio.css');
    assert.match(cssSrc, /\.modal-card\s*\{[\s\S]{0,160}max-height:\s*min\(90dvh,\s*calc\(var\(--vvh,\s*100dvh\) - 24px\)\);/);

    const matrixDoc = readLf('docs/mcp_connection_matrix.md');
    assert.match(matrixDoc, /2,953바이트/);
    assert.match(matrixDoc, /ISO 8종 마스크/);
  });

  it('Invariants: public Flutter BDM fixtures SHA-256 unchanged and CDK-R37-03 console.warn fallbacks preserved', () => {
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );
    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    const lines = driveSrc.split('\n');
    const warnLine = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.ok(lines[133]?.includes(warnLine), 'Line 134 CDK-R37-03 fallback must remain intact');
    assert.ok(lines[401]?.includes(warnLine), 'Line 402 CDK-R37-03 fallback must remain intact');
  });

  it('Release Guide: docs/codock_user_review_guide_2026-12-26.md covers all 7 user review scenarios with verification tags', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    for (const marker of [
      '3모드',
      'Node.js 사용',
      '확장(SDK) 추가',
      'WebRTC P2P',
      'Named Tunnel',
      'ExportModal',
      '홈 다운로드',
      '검증됨(테스트/코드 근거)',
      '실기 확인 필요',
      'CDK-R37-03',
    ]) {
      assert.ok(guide.includes(marker), `User review guide missing section/marker: ${marker}`);
    }
  });
});
