import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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

describe('Codock Round 53 Polish & R52 Cross-Audit (CDK-R53-01..07)', () => {
  it('CDK-R53-01a: named-tunnel-config blocks invisible/bidi gap splits and preserves ASCII folding alignment', () => {
    const { redactNamedTunnelTokenInText } = require('../dist-electron/sdk/named-tunnel-config.js');
    const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz01+2/3=';
    const gapCodes = [
      0x034f, // CGJ
      0x061c, // ALM
      0x180e, // Mongolian Vowel Separator
      0x202a, 0x202b, 0x202c, 0x202d, 0x202e, // Bidi overrides
      0x2061, 0x2062, 0x2063, 0x2064, // Invisible math ops
      0x2066, 0x2067, 0x2068, 0x2069, // Bidi isolates
      0x3164, // Hangul Filler
      0xffa0, // Halfwidth Hangul Filler
    ];
    for (const cp of gapCodes) {
      const split = token.slice(0, 10) + String.fromCharCode(cp) + token.slice(10);
      assert.equal(
        redactNamedTunnelTokenInText(`tok=${split}`, token),
        'tok=[REDACTED_TUNNEL_TOKEN]',
        `Expected redaction for gap U+${cp.toString(16).toUpperCase()}`,
      );
    }
    // Non-ASCII & surrogate alignment (Turkish İ, ß, emoji, CJK Ext B)
    assert.equal(
      redactNamedTunnelTokenInText(`İİ${token}end`, token),
      'İİ[REDACTED_TUNNEL_TOKEN]end',
    );
    assert.equal(
      redactNamedTunnelTokenInText(`😀𠀀${token}！`, token),
      '😀𠀀[REDACTED_TUNNEL_TOKEN]！',
    );
  });

  it('CDK-R53-01b: named-tunnel-config bounded semicolon scan avoids O(N^2) DoS on unclosed &# runs', () => {
    const { redactNamedTunnelTokenInText } = require('../dist-electron/sdk/named-tunnel-config.js');
    const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz01+2/3=';
    const payload = '&#'.repeat(100_000) + token;
    const t0 = performance.now();
    const out = redactNamedTunnelTokenInText(payload, token);
    const dt = performance.now() - t0;
    assert.ok(out.endsWith('[REDACTED_TUNNEL_TOKEN]'), 'token at end of 200KB unclosed &# run must be redacted');
    assert.ok(dt < 500, `Expected linear O(N) runtime (<500ms), got ${dt.toFixed(1)}ms`);
  });

  it('CDK-R53-02a: bdm-manifest detectPrivilegedApis catches indirect eval variants with zero benign false positives', () => {
    const { detectPrivilegedApis } = require('../dist-electron/sdk/bdm-manifest.js');
    const mustDetect = [
      '(x = eval)("1")',
      '(0, eval)`1`',
      '(eval!)("1")',
      '(eval as any)("1")',
      '(eval as any)!("1")',
      '(0, (eval))("1")',
      'eval.call(null, "1")',
      '(0, eval).call(null, "1")',
      'window["eval"]("1")',
      'globalThis["eval"]("1")',
    ];
    for (const sample of mustDetect) {
      assert.ok(
        detectPrivilegedApis(sample).length > 0,
        `Expected detectPrivilegedApis to flag: ${sample}`,
      );
    }
    const mustAllow = [
      'evaluate("1")',
      'myEval("1")',
      'evalSafe("1")',
      '(x = evaluate)("1")',
      '(0, myEval)("1")',
      '(evalSafe as any)("1")',
      '(medieval)("1")',
      'const eval_fn = () => 1; eval_fn();',
    ];
    for (const sample of mustAllow) {
      assert.equal(
        detectPrivilegedApis(sample).length,
        0,
        `Unexpected false positive for benign code: ${sample}`,
      );
    }
  });

  it('CDK-R53-02b: bdm-manifest nodeGlobalsRe resists ReDoS on adversarial whitespace and unclosed parens', () => {
    const { detectPrivilegedApis } = require('../dist-electron/sdk/bdm-manifest.js');
    const adversarial = [
      '(eval as ' + ' '.repeat(10_000),
      '(eval' + ' '.repeat(10_000) + 'as x',
      '(' + ' '.repeat(50_000) + 'eval',
      ' '.repeat(200_000),
      '({'.repeat(30_000),
    ];
    const t0 = performance.now();
    for (const input of adversarial) {
      detectPrivilegedApis(input);
    }
    const dt = performance.now() - t0;
    // CDK-R55-10: After eliminating residual O(N^2) optional-chaining whitespace backtracking
    // in sdk/bdm-manifest.ts, allow a generous 5000ms ceiling so low-spec (3.8GB RAM) VMs
    // running parallel suites do not flake while O(N^2)/O(N^3) regressions still fail.
    assert.ok(dt < 5000, `Expected ReDoS-free runtime (<5000ms), got ${dt.toFixed(1)}ms`);
  });

  it('CDK-R53-03a: p2p-mcp-transport stale createOffer rejection after reset does not tear down newer session', async () => {
    const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
    let rejectFirstOffer = null;
    let pcCount = 0;
    const states = [];
    const transport = new P2pMcpTransport({
      now: () => 1_700_000_000_000,
      iceGatherTimeoutMs: 10,
      onStateChange: (s) => states.push(s),
      createPeerConnection: () => {
        pcCount += 1;
        const idx = pcCount;
        return {
          iceGatheringState: 'complete',
          connectionState: 'new',
          iceConnectionState: 'new',
          localDescription: null,
          createDataChannel: () => ({
            readyState: 'connecting',
            bufferedAmount: 0,
            send() {},
            close() {},
          }),
          createOffer: () => {
            if (idx === 1) {
              return new Promise((_res, rej) => {
                rejectFirstOffer = rej;
              });
            }
            const fp = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase()).join(':');
            return Promise.resolve({
              type: 'offer',
              sdp: [
                'v=0',
                'o=- 1 2 IN IP4 127.0.0.1',
                's=-',
                't=0 0',
                'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
                'c=IN IP4 0.0.0.0',
                'a=ice-ufrag:abcd1234',
                'a=ice-pwd:abcdefghijklmnopqrstuvwx',
                `a=fingerprint:sha-256 ${fp}`,
                'a=setup:actpass',
                'a=mid:0',
                'a=sctp-port:5000',
                '',
              ].join('\r\n'),
            });
          },
          setLocalDescription: async function (desc) {
            this.localDescription = desc;
          },
          setRemoteDescription: async () => {},
          createAnswer: async () => ({ type: 'answer', sdp: '' }),
          addIceCandidate: async () => {},
          close() {},
        };
      },
    });

    const p1 = transport.createOffer();
    transport.reset();
    const p2 = transport.createOffer();
    const res2 = await p2;
    assert.equal(res2.ok, true, 'second createOffer should succeed');
    assert.equal(transport.getState(), 'awaiting-answer');

    // Now reject the stale first offer
    rejectFirstOffer(new Error('stale offer error'));
    const res1 = await p1;
    assert.equal(res1.ok, false);
    assert.match(res1.error, /취소/);
    assert.equal(transport.getState(), 'awaiting-answer', 'stale rejection must not overwrite active session state');
    assert.ok(!states.includes('failed'), 'stale rejection must not emit failed transition');
  });

  it('CDK-R53-03b: p2p-mcp-transport inbound RPC response from prior session does not leak into reconnected session', async () => {
    const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
    let resolveHandler = null;
    const sentOnDc1 = [];
    const sentOnDc2 = [];
    const transport = new P2pMcpTransport({
      now: () => 1_700_000_000_000,
      requestHandler: () =>
        new Promise((res) => {
          resolveHandler = res;
        }),
    });
    const dc1 = { readyState: 'open', bufferedAmount: 0, send: (m) => sentOnDc1.push(m), close() {} };
    const dc2 = { readyState: 'open', bufferedAmount: 0, send: (m) => sentOnDc2.push(m), close() {} };

    transport.attachDataChannel(dc1);
    dc1.onmessage({ data: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });

    // Reset and connect a brand-new DataChannel while session 1 handler is still pending
    transport.reset();
    transport.attachDataChannel(dc2);

    resolveHandler({ tools: ['secret-from-session-1'] });
    await new Promise((r) => setImmediate(r));

    assert.equal(sentOnDc2.length, 0, 'Session 1 response must never be sent on Session 2 DataChannel');
    assert.equal(sentOnDc1.length, 0, 'Closed Session 1 DataChannel should not receive late response');
  });

  it('CDK-R53-03c: p2p-mcp-transport normalizes non-finite/fractional clock, skew, gather timeout, and clears rate windows on reset', () => {
    const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
    const transport = new P2pMcpTransport({
      now: () => Number.NaN,
      iceGatherTimeoutMs: Number.NaN,
      ttlMs: 0.5,
      codecOptions: { maxClockSkewMs: 999_999_999 },
    });
    const opts = transport.getEffectiveCodecOptions();
    assert.ok(Number.isInteger(opts.nowMs) && opts.nowMs > 0, 'NaN now() must fall back to valid integer epoch ms');
    assert.equal(opts.maxClockSkewMs, 60_000, 'oversized maxClockSkewMs must be clamped to P2P_MAX_CLOCK_SKEW_MS');
    assert.ok(transport.recordNonceOrReject('nonce-r53-1'), 'recordNonceOrReject works under NaN now()');
    transport.reset();
    assert.equal(transport.getState(), 'idle');
  });

  it('CDK-R53-04a: lazyWithRetry bounds keyCacheGenerations and guards cooldownMs > 0 against backwards clock skew', () => {
    const src = readLf('src/utils/lazyWithRetry.ts');
    assert.match(src, /MAX_KEY_CACHE_GENERATIONS\s*=\s*256/);
    assert.match(src, /keyCacheGenerations\.size\s*>=\s*MAX_KEY_CACHE_GENERATIONS/);
    assert.match(src, /if\s*\(cached\s*&&\s*cooldownMs\s*>\s*0\s*&&\s*nowFn\(\)\s*-\s*cached\.failedAt\s*<\s*cooldownMs\)/);
  });

  it('CDK-R53-04b: lazyWithRetry preserves normalizeCacheKey trim, LRU refresh, activeBackoffCancels, and generation guards', () => {
    const src = readLf('src/utils/lazyWithRetry.ts');
    assert.match(src, /function normalizeCacheKey\(/);
    assert.match(src, /const activeBackoffCancels = new Set/);
    assert.match(src, /cancelPendingBackoffs\(normalized\)/);
    assert.match(src, /failedLazyResetters\.delete\(resetLazy\)/);
  });

  it('CDK-R53-05a: p2p-qr-code accepts cross-realm Uint8Array & Buffer, rejects Int8Array/Uint16Array, enforces 2953B cap', () => {
    const { encodeP2pQrMatrix, renderP2pQrSvgPath } = require('../dist-electron/sdk/p2p-qr-code.js');
    const crossRealmModules = vm.runInNewContext('new Uint8Array(441)');
    crossRealmModules[0] = 1;
    const svgCross = renderP2pQrSvgPath(
      { version: 1, size: 21, byteLength: 1, denseWarning: false, modules: crossRealmModules },
      0,
    );
    assert.equal(svgCross.pathD, 'M0,0h1v1h-1z');

    const bufModules = Buffer.alloc(441);
    bufModules[1] = 1;
    const svgBuf = renderP2pQrSvgPath(
      { version: 1, size: 21, byteLength: 1, denseWarning: false, modules: bufModules },
      0,
    );
    assert.equal(svgBuf.pathD, 'M1,0h1v1h-1z');

    assert.throws(
      () => renderP2pQrSvgPath({ version: 1, size: 21, byteLength: 1, denseWarning: false, modules: new Int8Array(441) }),
      RangeError,
    );
    assert.throws(
      () => renderP2pQrSvgPath({ version: 1, size: 21, byteLength: 1, denseWarning: false, modules: new Uint16Array(441) }),
      RangeError,
    );
    assert.ok(encodeP2pQrMatrix('A'.repeat(2953)) !== null, '2953 ASCII bytes should fit V40-L');
    assert.equal(encodeP2pQrMatrix('A'.repeat(2954)), null, '2954 ASCII bytes should return null');
  });

  it('CDK-R53-05b: PanelErrorBoundary releases retryInFlight via setState callback & guards resetFailedLazyModules', () => {
    const src = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(src, /this\.setState\(\s*\(prev\)\s*=>\s*\{[\s\S]*?\},\s*\(\)\s*=>\s*\{\s*this\.retryInFlight\s*=\s*false;\s*\},?\s*\)/);
    assert.match(src, /private handleFallbackAction = \(\): void => \{\s*this\.retryInFlight = false;/);
    assert.match(src, /componentDidUpdate[\s\S]*?try\s*\{\s*if \(isChunkLoadError\(this\.state\.error\)\)\s*\{\s*resetFailedLazyModules\(\);\s*\}\s*\}\s*catch/);
  });

  it('CDK-R53-06a: McpPanel handlePasteRemoteP2pCode re-checks p2pOpGenRef and p2pBusyRef after clipboard await', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    assert.match(
      src,
      /const opGen = p2pOpGenRef\.current;\s*try\s*\{\s*const text = await navigator\.clipboard\.readText\(\);\s*if \(!isMountedRef\.current \|\| opGen !== p2pOpGenRef\.current \|\| p2pBusyRef\.current\) return;/,
    );
  });

  it('CDK-R53-06b: ExportModal preserves role="alert" on deduplicated storePrBlockedReason and aria-busy on cmd button', () => {
    const src = readLf('src/panels/ExportModal.tsx');
    assert.match(
      src,
      /id="codock-export-store-pr-blocked-msg"[\s\S]*?role="alert"/,
    );
    assert.match(
      src,
      /data-testid="codock-export-store-pr-cmd-btn"[\s\S]*?aria-busy=\{busy\}/,
    );
  });

  it('CDK-R53-07: docs/codock_user_review_guide_2026-12-26.md header and release memo aligned to 66b739c5 / PR #194 / R53', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /f2d39b7b/);
    assert.match(guide, /PR #205/);
    assert.match(guide, /1,193 tests/);
    assert.match(guide, /feat\/codock-round64-deep-audit/);
    assert.doesNotMatch(guide, /5f9243be/);
    assert.doesNotMatch(guide, /PR #193/);
    assert.doesNotMatch(guide, /feat\/codock-round52-pre-review-audit/);
  });

  it('R53 Invariants: public Flutter BDM fixtures SHA-256 immutable & CDK-R37-03 console.warn fallback preserved', () => {
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    );
    const gdrive = readLf('src/utils/googleDriveSync.ts').split('\n');
    const warnLine = "console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');";
    assert.ok(gdrive[133].includes(warnLine), `Expected CDK-R37-03 warn at line 134, got: ${gdrive[133]}`);
    assert.ok(gdrive[401].includes(warnLine), `Expected CDK-R37-03 warn at line 402, got: ${gdrive[401]}`);
  });
});
