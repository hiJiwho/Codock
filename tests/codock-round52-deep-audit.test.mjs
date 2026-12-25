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

describe('Codock Round 52 Pre-Review Cross-Audit (CDK-R52-01..07)', () => {
  it('CDK-R52-01a: redactNamedTunnelTokenInText blocks 6-layer percent-encoding, post-decode whitespace, extended Unicode gaps, fullwidth ASCII, \\x2b, HTML entities, and 3-4x backslash escapes', () => {
    const { redactNamedTunnelTokenInText } = require('../dist-electron/sdk/named-tunnel-config.js');
    const token = 'AbCd+Ef/Gh~IjKlMnOpQrStUvWxYz012345';

    const cases = [
      ['6-layer %25', `log=${token.replace('+', '%25252525252B')}`],
      ['post-decode %20', `log=${token.slice(0, 12)}%20${token.slice(12)}`],
      ['post-decode %09', `log=${token.slice(0, 12)}%09${token.slice(12)}`],
      ['post-decode %0d%0a', `log=${token.slice(0, 12)}%0d%0a${token.slice(12)}`],
      ['double-enc %2520', `log=${token.slice(0, 12)}%2520${token.slice(12)}`],
      ['escaped \\u0020', `log=${token.slice(0, 12)}\\u0020${token.slice(12)}`],
      ['escaped \\u200b', `log=${token.slice(0, 12)}\\u200b${token.slice(12)}`],
      ['ZWNJ \\u200c', `log=${token.slice(0, 12)}\u200c${token.slice(12)}`],
      ['ZWJ \\u200d', `log=${token.slice(0, 12)}\u200d${token.slice(12)}`],
      ['Word Joiner \\u2060', `log=${token.slice(0, 12)}\u2060${token.slice(12)}`],
      ['Soft Hyphen \\u00ad', `log=${token.slice(0, 12)}\u00ad${token.slice(12)}`],
      ['NBSP \\u00a0', `log=${token.slice(0, 12)}\u00a0${token.slice(12)}`],
      ['Fullwidth + and /', `log=${token.replace('+', '\uff0b').replace('/', '\uff0f')}`],
      ['Hex escape \\x2b', `log=${token.replace('+', '\\x2b')}`],
      ['HTML dec &#43;', `log=${token.replace('+', '&#43;')}`],
      ['HTML hex &#x2b;', `log=${token.replace('+', '&#x2b;')}`],
      ['Triple backslash \\\\\\/', `log=${token.replace('/', '\\\\\\/')}`],
      ['Quad backslash \\\\\\\\/', `log=${token.replace('/', '\\\\\\\\/')}`],
    ];

    for (const [label, sample] of cases) {
      const out = redactNamedTunnelTokenInText(sample, token);
      assert.equal(out, 'log=[REDACTED_TUNNEL_TOKEN]', `Failed to redact ${label}: ${out}`);
    }
  });

  it('CDK-R52-01b: redactNamedTunnelTokenInText avoids Unicode case-expansion index shift (U+0130), respects length/boundary limits, stays O(N) on 256KB, and maskNamedTunnelToken trims whitespace', () => {
    const {
      redactNamedTunnelTokenInText,
      maskNamedTunnelToken,
    } = require('../dist-electron/sdk/named-tunnel-config.js');

    const token = 'SecretToken12345678901234567890AB';
    // Turkish capital I with dot above (U+0130) expands to 2 code units under String.toLowerCase()
    const turkishInput = `\u0130\u0130\u0130\u0130 prefix Secret\u200bToken12345678901234567890AB suffix`;
    const turkishOut = redactNamedTunnelTokenInText(turkishInput, token);
    assert.equal(turkishOut, '\u0130\u0130\u0130\u0130 prefix [REDACTED_TUNNEL_TOKEN] suffix');

    // Partial 31-char fragment is not redacted; full 32-char token at start/end/adjacent is redacted
    const tok32 = 'A'.repeat(16) + 'B'.repeat(16);
    assert.equal(redactNamedTunnelTokenInText(tok32.slice(0, 31), tok32), tok32.slice(0, 31));
    assert.equal(redactNamedTunnelTokenInText(`${tok32}${tok32}`, tok32), '[REDACTED_TUNNEL_TOKEN][REDACTED_TUNNEL_TOKEN]');
    assert.equal(redactNamedTunnelTokenInText(`${tok32}tail`, tok32), '[REDACTED_TUNNEL_TOKEN]tail');
    assert.equal(redactNamedTunnelTokenInText(`head${tok32}`, tok32), 'head[REDACTED_TUNNEL_TOKEN]');

    // Short threshold: 7 ignored, 8 redacted; long boundaries: 512, 513, 4096
    assert.equal(redactNamedTunnelTokenInText('x 1234567 y', '1234567'), 'x 1234567 y');
    assert.equal(redactNamedTunnelTokenInText('x 12345678 y', '12345678'), 'x [REDACTED_TUNNEL_TOKEN] y');
    for (const len of [512, 513, 4096]) {
      const longTok = 'X'.repeat(len - 2) + '+/';
      const out = redactNamedTunnelTokenInText(`p ${'X'.repeat(len - 2)}\\u002b\\/ s`, longTok);
      assert.equal(out, 'p [REDACTED_TUNNEL_TOKEN] s', `Failed at length ${len}`);
    }

    // 256KB linear scan safety (must finish cleanly without stack overflow or quadratic stall)
    const bigInput = `${'z'.repeat(128 * 1024)}${token}${'z'.repeat(128 * 1024)}`;
    const bigOut = redactNamedTunnelTokenInText(bigInput, token);
    assert.equal(bigOut.includes(token), false);
    assert.equal(bigOut.includes('[REDACTED_TUNNEL_TOKEN]'), true);

    // maskNamedTunnelToken trims surrounding whitespace
    assert.equal(maskNamedTunnelToken('   AbCdEfGhIjKl   '), 'AbCd...IjKl');
    assert.equal(maskNamedTunnelToken('   short   '), '***');
  });

  it('CDK-R52-01c: redactNamedTunnelConfig returns immutable allowlisted projection and McpPanel skips redundant second redaction on non-truncated lines', () => {
    const { redactNamedTunnelConfig } = require('../dist-electron/sdk/named-tunnel-config.js');
    const input = {
      hostname: 'mcp.example.com',
      endpointUrl: 'https://mcp.example.com/mcp',
      token: 'AbCdEfGhIjKlMnOpQrStUvWxYz012345',
      enabled: true,
      extraSecret: 'must-not-leak',
    };
    const redacted = redactNamedTunnelConfig(input);
    assert.deepEqual(Object.keys(redacted).sort(), ['enabled', 'endpointUrl', 'hostname', 'tokenMasked']);
    assert.equal(redacted.tokenMasked, 'AbCd...2345');
    assert.equal('token' in redacted, false);
    assert.equal('extraSecret' in redacted, false);

    const mcpSrc = readLf('src/panels/McpPanel.tsx');
    assert.match(
      mcpSrc,
      /preRedacted\.length > MAX_MCP_LOG_LINE_CHARS && activeNamedToken\.length >= 8\s*\?\s*redactNamedTunnelTokenInText\(truncated, activeNamedToken\)/,
    );
  });

  it('CDK-R52-02a: lazyWithRetry unifies lookup/store/delete on trimmed normalizedKey, refreshes LRU on hit, and caps cooldownMs', () => {
    const src = readLf('src/utils/lazyWithRetry.ts');
    assert.match(src, /export const MAX_FAILURE_COOLDOWN_MS = 60_000;/);
    assert.match(src, /const trimmed = cacheKey\.trim\(\);\s*\n\s*return trimmed\.length > 0 \? trimmed : undefined;/);
    assert.match(src, /if \(normalizedKey\) \{\s*\n\s*const cached = failedChunkCooldown\.get\(normalizedKey\);/);
    assert.match(src, /failedChunkCooldown\.delete\(normalizedKey\);\s*\n\s*failedChunkCooldown\.set\(normalizedKey, cached\);\s*\n\s*throw cached\.error;/);
    assert.match(src, /inFlightImports\.get\(normalizedKey\)/);
    assert.doesNotMatch(src, /failedChunkCooldown\.get\(opts\.cacheKey\)/);
    assert.doesNotMatch(src, /inFlightImports\.get\(opts\.cacheKey\)/);
    assert.match(src, /Math\.min\(MAX_FAILURE_COOLDOWN_MS, Math\.floor\(opts\.cooldownMs\)\)/);
  });

  it('CDK-R52-02b: lazyWithRetry cancels pending backoff timers on reset, aborts keyless runs on global reset, and clears failedLazyResetters on success', () => {
    const src = readLf('src/utils/lazyWithRetry.ts');
    assert.match(src, /const activeBackoffCancels = new Set<\{ key\?: string; cancel: \(\) => void \}>\(\);/);
    assert.match(src, /function cancelPendingBackoffs\(key\?: string\): void/);
    assert.match(src, /cancelPendingBackoffs\(normalized\);/);
    assert.match(src, /cancelPendingBackoffs\(\);/);
    assert.match(src, /clearTimeout\(timer\);\s*\n\s*activeBackoffCancels\.delete\(entry\);/);
    assert.match(src, /if \(!isChunkLoadError\(err\) \|\| attempt \+ 1 >= maxAttempts \|\| !isCurrentGen\(\)\)/);
    assert.match(src, /if \(myGen === generation\) \{\s*\n\s*failedLazyResetters\.delete\(resetLazy\);/);
  });

  it('CDK-R52-03a: renderP2pQrSvgPath rejects non-Uint8Array/Array containers and produces safe bounded SVG pathD for V40 and non-0/1 values', () => {
    const { encodeP2pQrMatrix, renderP2pQrSvgPath } = require('../dist-electron/sdk/p2p-qr-code.js');

    // Non-array containers with matching .length must throw RangeError
    for (const badModules of ['1'.repeat(441), { length: 441 }, null, undefined, 441]) {
      assert.throws(
        () => renderP2pQrSvgPath({ version: 1, size: 21, byteLength: 1, denseWarning: false, modules: badModules }),
        RangeError,
      );
    }

    // Plain array with non-0/1 values only renders strict === 1 safely with no NaN/injection
    const mixed = new Array(21 * 21).fill(0);
    mixed[0] = 2;
    mixed[1] = true;
    mixed[2] = '1';
    mixed[3] = Number.NaN;
    mixed[4] = 1;
    const mixedSvg = renderP2pQrSvgPath({ version: 1, size: 21, byteLength: 1, denseWarning: false, modules: mixed }, 0);
    assert.equal(mixedSvg.pathD, 'M4,0h1v1h-1z');

    // V40 quietZone 0/32/33 boundary & pathD strict grammar
    const v40 = encodeP2pQrMatrix('Q'.repeat(2953));
    assert.ok(v40);
    assert.equal(renderP2pQrSvgPath(v40, 0).viewBox, '0 0 177 177');
    assert.equal(renderP2pQrSvgPath(v40, 32).viewBox, '0 0 241 241');
    assert.equal(renderP2pQrSvgPath(v40, 33).viewBox, '0 0 241 241');
    const v40Svg = renderP2pQrSvgPath(v40, 4);
    assert.match(v40Svg.pathD, /^(M\d+,\d+h\d+v1h-\d+z)+$/);
  });

  it('CDK-R52-03b: encodeP2pQrMatrix handles empty string, surrogate pair UTF-8 bytes, 1600/1601 denseWarning, and 2953/2954 capacity boundary', () => {
    const { encodeP2pQrMatrix } = require('../dist-electron/sdk/p2p-qr-code.js');

    assert.equal(encodeP2pQrMatrix(''), null);
    const emoji = encodeP2pQrMatrix('😀');
    assert.ok(emoji);
    assert.equal(emoji.byteLength, 4);
    assert.equal(emoji.version, 1);
    assert.equal(emoji.denseWarning, false);

    // Exact denseWarning 1600 / 1601 boundary
    const at1600 = encodeP2pQrMatrix('a'.repeat(1600));
    const at1601 = encodeP2pQrMatrix('a'.repeat(1601));
    assert.equal(at1600?.denseWarning, false);
    assert.equal(at1601?.denseWarning, true);

    // Surrogate-pair UTF-8 boundary: 738 * 4 + 1 = 2953 OK, 739 * 4 = 2956 -> null
    const maxEmoji = encodeP2pQrMatrix(`${'😀'.repeat(738)}a`);
    assert.ok(maxEmoji);
    assert.equal(maxEmoji.version, 40);
    assert.equal(maxEmoji.byteLength, 2953);
    assert.equal(encodeP2pQrMatrix('😀'.repeat(739)), null);
    assert.equal(encodeP2pQrMatrix('a'.repeat(2954)), null);
  });

  it('CDK-R52-04a: P2pMcpTransport seenNonces fails closed at 256 active nonces, recovers after reset()/close(), and recovers after expiry', () => {
    const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
    let fakeNow = 2_000_000;
    const transport = new P2pMcpTransport({
      now: () => fakeNow,
      codecOptions: { maxClockSkewMs: 60_000 },
    });

    // Fill 256 active nonces
    for (let i = 0; i < 256; i += 1) {
      assert.equal(transport.recordNonceOrReject(`sess1-${i}`, fakeNow + 300_000), true);
    }
    // Fail-closed while active session is saturated
    assert.equal(transport.recordNonceOrReject('sess1-overflow', fakeNow + 300_000), false);

    // Explicit reset() clears session-scoped seenNonces so reconnection is not locked out for 5 minutes
    transport.reset();
    assert.equal(transport.seenNonces.size, 0);
    assert.equal(transport.recordNonceOrReject('sess2-first', fakeNow + 300_000), true);

    // Explicit close() also clears seenNonces cleanly
    transport.close();
    assert.equal(transport.seenNonces.size, 0);
    assert.equal(transport.recordNonceOrReject('sess3-first', fakeNow + 300_000), true);

    // Expiry recovery: fill 255 more, verify saturated, advance fakeNow past exp + skew, verify recovery
    for (let i = 0; i < 255; i += 1) {
      assert.equal(transport.recordNonceOrReject(`sess3-fill-${i}`, fakeNow + 300_000), true);
    }
    assert.equal(transport.recordNonceOrReject('sess3-blocked', fakeNow + 300_000), false);
    fakeNow += 360_001; // > 300_000 (ttl) + 60_000 (skew)
    assert.equal(transport.recordNonceOrReject('sess3-recovered', fakeNow + 300_000), true);
    assert.equal(transport.seenNonces.size, 1);
  });

  it('CDK-R52-04b: P2pMcpTransport sanitizes invalid ttlMs, clamps maxClockSkewMs, and guards NaN/Infinity/negative now & expiresAt', () => {
    const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
    const {
      P2P_DEFAULT_TTL_MS,
      P2P_MIN_TTL_MS,
      P2P_MAX_TTL_MS,
      P2P_MAX_CLOCK_SKEW_MS,
    } = require('../dist-electron/sdk/p2p-mcp-protocol.js');

    assert.equal(new P2pMcpTransport({ ttlMs: Number.NaN }).ttlMs, P2P_DEFAULT_TTL_MS);
    assert.equal(new P2pMcpTransport({ ttlMs: Number.POSITIVE_INFINITY }).ttlMs, P2P_DEFAULT_TTL_MS);
    assert.equal(new P2pMcpTransport({ ttlMs: -5000 }).ttlMs, P2P_DEFAULT_TTL_MS);
    assert.equal(new P2pMcpTransport({ ttlMs: 1 }).ttlMs, P2P_MIN_TTL_MS);
    assert.equal(new P2pMcpTransport({ ttlMs: 99_999_999 }).ttlMs, P2P_MAX_TTL_MS);

    // Oversized skew is clamped to P2P_MAX_CLOCK_SKEW_MS; safeExp is capped at now + ttl + skew
    const nowVal = 5_000_000;
    const t = new P2pMcpTransport({
      now: () => nowVal,
      ttlMs: 300_000,
      codecOptions: { maxClockSkewMs: 999_999_999 },
    });
    assert.equal(t.recordNonceOrReject('far-future', nowVal + 99_999_999), true);
    assert.equal(t.seenNonces.get('far-future'), nowVal + 300_000 + P2P_MAX_CLOCK_SKEW_MS);

    // NaN / Infinity expiresAt falls back safely to now + ttlMs
    assert.equal(t.recordNonceOrReject('nan-exp', Number.NaN), true);
    assert.equal(t.seenNonces.get('nan-exp'), nowVal + 300_000);
    assert.equal(t.recordNonceOrReject('inf-exp', Number.POSITIVE_INFINITY), true);
    assert.equal(t.seenNonces.get('inf-exp'), nowVal + 300_000);
  });

  it('CDK-R52-05: PanelErrorBoundary, McpPanel, App.tsx, and ExportModal close R51 regression/a11y edge gaps', () => {
    const peb = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(peb, /this\.retryInFlight = true;\s*\n\s*try \{/);
    assert.match(peb, /\} catch \(err\) \{\s*\n\s*this\.retryInFlight = false;\s*\n\s*throw err;/);

    const mcp = readLf('src/panels/McpPanel.tsx');
    assert.match(mcp, /isMountedRef\.current = false;\s*\n\s*p2pOpGenRef\.current \+= 1;\s*\n\s*p2pBusyRef\.current = false;\s*\n\s*p2pRpcBusyRef\.current = false;/);
    assert.match(mcp, /setP2pError\(`P2P Offer 생성 오류: \$\{msg\}`\)/);
    assert.match(mcp, /setP2pError\(`P2P 시그널링 처리 오류: \$\{msg\}`\)/);
    assert.match(mcp, /const handlePasteRemoteP2pCode = async \(\) => \{\s*\n\s*if \(p2pBusy \|\| p2pBusyRef\.current\) return;/);

    const app = readLf('src/App.tsx');
    assert.doesNotMatch(app, /title="UI 설계 \(⌘1\)"/);
    assert.match(app, /title=\{`커맨드 팔레트 \(\$\{getCommandPaletteShortcutTooltip\(isMac\)\}\)`\}/);
    assert.doesNotMatch(app, /title="AI · MCP 패널 토글 \(⌘B\)"/);

    const exp = readLf('src/panels/ExportModal.tsx');
    assert.match(exp, /err === storePrBlockedReason \? null :/);
  });

  it('CDK-R52-06: bdm-manifest catches assignment, tagged-template, TS-assertion, and nested indirect eval while BlocklyWorkspace includes BLOCK_CREATE in empty-code sync', () => {
    const { detectPrivilegedApis } = require('../dist-electron/sdk/bdm-manifest.js');

    for (const sample of [
      '(x = eval)("1")',
      '(0, eval)`1`',
      '(eval!)("1")',
      '(0, eval!)("1")',
      '(eval as any)("1")',
      '(0, (eval))("1")',
    ]) {
      const hits = detectPrivilegedApis(sample);
      assert.ok(hits.length > 0, `Expected detectPrivilegedApis to catch: ${sample}`);
    }

    // Benign identifiers containing eval remain clean
    for (const benign of [
      'const result = evaluate(123);',
      'const interval = setInterval(() => {}, 1000);',
      'const retrieval = myEvalHelper("ok");',
    ]) {
      assert.deepEqual(detectPrivilegedApis(benign), [], `Unexpected false positive for: ${benign}`);
    }

    const bw = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(
      bw,
      /ev\.type === Blockly\.Events\.BLOCK_CREATE \|\| ev\.type === Blockly\.Events\.BLOCK_DELETE \|\| ev\.type === Blockly\.Events\.BLOCK_MOVE \|\| ev\.type === Blockly\.Events\.BLOCK_CHANGE/,
    );
  });

  it('CDK-R52-07a: CodeEditor preserves invalid ui.json draft across tab switches and wires the revert button (Review Guide Scenario 1)', () => {
    const ce = readLf('src/editor/CodeEditor.tsx');
    assert.match(ce, /uiJsonDraft/);
    assert.match(ce, /유효한 ui\.json으로 되돌리기/);
    assert.match(ce, /MONACO_LOAD_TIMEOUT_MS = 18000/);
    assert.match(ce, /Monaco 다시 시도/);
  });

  it('CDK-R52-07b: Review guide aligns with latest main (5f9243be, PR #193, 0.9.7), cross-OS shortcuts, and 8,192-char log redaction note', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.doesNotMatch(guide, /feat\/codock-round51-final-polish/);
    assert.doesNotMatch(guide, /Round 51 머지 후/);
    assert.match(guide, /5f9243be/);
    assert.match(guide, /PR #193/);
    assert.match(guide, /`⌘1` \/ `Ctrl\+1`/);
    assert.match(guide, /`⌘E` \/ `Ctrl\+E`/);
    assert.match(guide, /8,192자 로그 절단 전 마스킹 선행/);
    // Preserve R50/R51 invariants
    assert.match(guide, /Linux `\.AppImage`·`\.tar\.gz`/);
    assert.match(guide, /Quick 전체 \/ Named UI만/);
  });

  it('R52 Invariants: both public Flutter BDM fixtures SHA-256 and CDK-R37-03 googleDriveSync.ts lines 134 & 402 remain intact', () => {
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
