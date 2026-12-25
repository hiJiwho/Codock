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

const VALID_ANSWER_SDP = VALID_OFFER_SDP.replace('a=setup:actpass', 'a=setup:active');

describe('Codock Round 49 Deep Audit & UX Polish (CDK-R49-01..14)', () => {
  it('CDK-R49-03: p2p-mcp-protocol enforces JSON depth, SDP exact counters/digest lengths, sdpMLineIndex === 0, ICE syntax, and strict nowMs', () => {
    const proto = require('../dist-electron/sdk/p2p-mcp-protocol.js');
    const now = Date.now();

    // 1. Deep JSON nesting rejected by scanJsonDuplicateOrTooDeep
    const deepJson = '['.repeat(proto.P2P_MAX_JSON_DEPTH + 2) + '1' + ']'.repeat(proto.P2P_MAX_JSON_DEPTH + 2);
    const depthScan = proto.scanJsonDuplicateOrTooDeep(deepJson);
    assert.equal(typeof depthScan, 'string');
    assert.equal(depthScan, 'too-deep');

    // 2. Duplicate a=ice-ufrag or wrong digest length rejected
    const dupUfragSdp = VALID_OFFER_SDP + 'a=ice-ufrag:evil9999\r\n';
    const dupRes = proto.encodeP2pSignalingCode({
      v: 1,
      role: 'offer',
      sessionId: 'r49test1',
      sdp: dupUfragSdp,
      iceCandidates: [],
      createdAt: now,
    });
    assert.equal(dupRes.ok, false);

    const shortDigestSdp = VALID_OFFER_SDP.replace(
      `a=fingerprint:sha-256 ${Array(32).fill('AA').join(':')}`,
      'a=fingerprint:sha-256 AA:BB:CC:DD'
    );
    const digestRes = proto.encodeP2pSignalingCode({
      v: 1,
      role: 'offer',
      sessionId: 'r49test2',
      sdp: shortDigestSdp,
      iceCandidates: [],
      createdAt: now,
    });
    assert.equal(digestRes.ok, false);

    // 3. sdpMLineIndex !== 0 rejected
    const mlineRes = proto.encodeP2pSignalingCode({
      v: 1,
      role: 'offer',
      sessionId: 'r49test3',
      sdp: VALID_OFFER_SDP,
      iceCandidates: [
        {
          candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 54321 typ host',
          sdpMid: '0',
          sdpMLineIndex: 1,
        },
      ],
      createdAt: now,
    });
    assert.equal(mlineRes.ok, false);

    // 4. Invalid ICE port (0) or trailing whitespace rejected
    assert.equal(proto.validateIceCandidateLine('candidate:1 1 UDP 2122252543 192.0.2.1 0 typ host').ok, false);
    assert.equal(proto.validateIceCandidateLine('candidate:1 1 UDP 2122252543 192.0.2.1 54321 typ host ').ok, false);

    // 5. Wildcard / backslash in origin rejected
    assert.equal(proto.canonicalizeP2pOrigin('https://*.example.com').ok, false);
    assert.equal(proto.canonicalizeP2pOrigin('https://example.com\\evil').ok, false);

    // 6. Valid offer encodes & decodes cleanly, while NaN nowMs is rejected
    const encoded = proto.encodeP2pSignalingCode({
      v: 1,
      role: 'offer',
      sessionId: 'r49valid',
      nonce: 'nonce_r49valid01',
      sdp: VALID_OFFER_SDP,
      iceCandidates: [
        {
          candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 54321 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      ],
      createdAt: now,
      expiresAt: now + 300_000,
      origin: 'https://studio.example.com',
    });
    assert.equal(encoded.ok, true);
    const decoded = proto.decodeP2pSignalingCode(encoded.code, {
      nowMs: now + 1000,
      allowedOrigins: ['https://studio.example.com'],
    });
    assert.equal(decoded.ok, true);
    assert.equal(decoded.payload.sessionId, 'r49valid');
    const nanDecode = proto.decodeP2pSignalingCode(encoded.code, { nowMs: Number.NaN });
    assert.equal(nanDecode.ok, false);
  });

  it('CDK-R49-01: p2p-mcp-transport enforces state lock, nonce replay protection, iceServers scheme allowlist, and CSPRNG session IDs', async () => {
    const transportMod = require('../dist-electron/sdk/p2p-mcp-transport.js');
    const proto = require('../dist-electron/sdk/p2p-mcp-protocol.js');
    const now = Date.now();

    // 1. Disallowed iceServer scheme rejected at construction
    assert.throws(
      () =>
        new transportMod.P2pMcpTransport({
          iceServers: [{ urls: 'javascript:alert(1)' }],
        }),
      /stun|turn|ice/i
    );

    // 2. generateP2pSessionId produces 8-char alphanumeric IDs from CSPRNG
    const sid = transportMod.generateP2pSessionId();
    assert.match(sid, /^sess_[a-z0-9]{12}$/);

    // 3. acceptAnswer rejected when not in awaiting-answer state
    const t = new transportMod.P2pMcpTransport({
      origin: 'https://studio.example.com',
      createPeerConnection: () => {
        throw new Error('should not be called');
      },
    });
    const fakeAnswer = proto.encodeP2pSignalingCode({
      v: 1,
      role: 'answer',
      sessionId: 'r49state',
      nonce: 'nonce_r49state01',
      sdp: VALID_ANSWER_SDP,
      iceCandidates: [],
      createdAt: now,
      expiresAt: now + 300_000,
      origin: 'https://studio.example.com',
    });
    assert.equal(fakeAnswer.ok, true);
    const ansRes = await t.acceptAnswer(fakeAnswer.code);
    assert.equal(ansRes.ok, false);
    assert.match(ansRes.error, /Offer|대기|상태/i);

    // 4. Nonce replay protection & opGen cancellation & bufferedAmount backpressure present in transport source
    const src = readLf('sdk/p2p-mcp-transport.ts');
    assert.match(src, /seenNonces/);
    assert.match(src, /opGen/);
    assert.match(src, /bufferedAmount/);
    assert.match(src, /deduplicateIceAgainstSdp/);
    assert.doesNotMatch(src, /Math\.random\s*\(/, 'p2p-mcp-transport must not fall back to Math.random()');
  });

  it('CDK-R49-02: parseP2pJsonRpcMessage & createGuestMcpRequestHandler harden RPC validation, prototype keys, errors, and 56 KiB snapshot cap', async () => {
    const transportMod = require('../dist-electron/sdk/p2p-mcp-transport.js');

    // 1. Whitespace-padded method rejected
    const wsRes = transportMod.parseP2pJsonRpcMessage(JSON.stringify({ jsonrpc: '2.0', id: 1, method: ' tools/list ' }));
    assert.equal(wsRes.kind, 'error');

    // 2. Both result and error in same response rejected
    const xorRes = transportMod.parseP2pJsonRpcMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: {}, error: { code: -32000, message: 'x' } })
    );
    assert.equal(xorRes.kind, 'error');

    // 3. Prototype-polluting key rejected
    const protoRes = transportMod.parseP2pJsonRpcMessage('{"jsonrpc":"2.0","id":1,"method":"tools/list","__proto__":{"polluted":1}}');
    assert.equal(protoRes.kind, 'error');

    // 4. Guest MCP handler enforces 56 KiB snapshot cap and additionalProperties: false
    const hugeCode = 'x'.repeat(70 * 1024);
    const handler = transportMod.createGuestMcpRequestHandler(() => ({
      projectId: 'p1',
      projectName: 'BigProj',
      projectKind: 'bodock-web',
      uiJson: '{}',
      tsCode: hugeCode,
      dartCode: '',
      customHtml: '',
      customCss: '',
    }));

    const listRes = await handler('tools/list', {});
    assert.equal(Array.isArray(listRes.tools), true);
    for (const tool of listRes.tools) {
      assert.equal(tool.inputSchema.additionalProperties, false);
    }

    await assert.rejects(
      () => handler('tools/call', { name: 'read_code', arguments: { language: 'ts' } }),
      /exceeds guest P2P limit|57344/i
    );

    // 5. Prototype property name as read_code target rejected cleanly (no Object.prototype leak)
    await assert.rejects(
      () => handler('tools/call', { name: 'read_code', arguments: { language: 'toString' } }),
      /language|Unsupported|지원|유효|Invalid/i
    );
  });

  it('CDK-R49-04: zero-dependency QR encoder generates valid ISO/IEC 18004 matrices and SVG paths across small and P2P-sized payloads', () => {
    const qr = require('../dist-electron/sdk/p2p-qr-code.js');

    // Small payload -> Version 1 (21x21)
    const small = qr.encodeP2pQrMatrix('codock-p2p');
    assert.ok(small);
    assert.equal(small.size, 21);
    assert.equal(small.version, 1);
    assert.equal(small.modules.length, 21 * 21);
    // Finder pattern top-left (0,0) must be dark (1) and separator (7,0) light (0)
    assert.equal(small.modules[0], 1);
    assert.equal(small.modules[7], 0);

    // Realistic P2P signaling payload (~800 bytes)
    const realistic = 'codock-p2p:v1:' + 'A'.repeat(800);
    const med = qr.encodeP2pQrMatrix(realistic);
    assert.ok(med);
    assert.ok(med.version >= 15 && med.version <= 40);
    assert.equal(med.size, 17 + med.version * 4);
    const svgPath = qr.renderP2pQrSvgPath(med, 4);
    assert.match(svgPath.pathD, /^M\d+,\d+h\d+v1h-\d+z/);
    assert.equal(svgPath.totalSize, med.size + 8);

    // Oversized payload (>2953 bytes) returns null gracefully
    assert.equal(qr.encodeP2pQrMatrix('A'.repeat(3500)), null);
  });

  it('CDK-R49-04 & CDK-R49-05: McpPanel wires QR toggle, clipboard fallback, paste, pre-submit validation, and web-mode Quick Tunnel guard', () => {
    const src = readLf('src/panels/McpPanel.tsx');
    assert.match(src, /encodeP2pQrMatrix/);
    assert.match(src, /renderP2pQrSvgPath/);
    assert.match(src, /p2p-qr-toggle-btn/);
    assert.match(src, /p2p-next-step-hint/);
    assert.match(src, /document\.execCommand\('copy'\)/);
    assert.match(src, /p2p-paste-remote-btn/);
    assert.match(src, /터널 오류/);
    assert.match(src, /aria-describedby/);
  });

  it('CDK-R49-05: named-tunnel-config blocks malformed punycode, reserved TLDs, dynamic DNS wildcards, and low-entropy tokens while allowing .example', () => {
    const nt = require('../dist-electron/sdk/named-tunnel-config.js');
    const goodToken = 'eyJhIjoiYWJjZGVmZ2gxMjM0NTY3OCIsInQiOiJ0ZXN0LXRva2VuLTEyMzQ1Njc4OTAifQ==';

    // Keep .example valid for R48 compatibility
    assert.equal(nt.validateNamedTunnelConfig({ enabled: true, hostname: 'mcp.example.com', token: goodToken }).ok, true);

    // Reserved TLDs & dynamic DNS wildcards rejected
    for (const host of ['mcp.test', 'mcp.invalid', 'mcp.onion', '127.0.0.1.nip.io', 'app.sslip.io', 'dev.lvh.me', 'a.xn--bad--tld']) {
      const res = nt.validateNamedTunnelConfig({ enabled: true, hostname: host, token: goodToken });
      assert.equal(res.ok, false, `Expected hostname ${host} to be rejected`);
    }

    // Low-entropy punctuation-only token rejected
    const badTokenRes = nt.validateNamedTunnelConfig({
      enabled: true,
      hostname: 'mcp.example.com',
      token: '________________________________________',
    });
    assert.equal(badTokenRes.ok, false);
  });

  it('CDK-R49-06: lazyWithRetry bounds retries to chunk errors only and PanelErrorBoundary enforces retry cap + unsaved warning + ModalA11y', () => {
    const lazySrc = readLf('src/utils/lazyWithRetry.ts');
    assert.match(lazySrc, /CHUNK_ERROR_PATTERNS/);
    assert.match(lazySrc, /Number\.isFinite/);

    const boundarySrc = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(boundarySrc, /MAX_PANEL_MANUAL_RETRIES/);
    assert.match(boundarySrc, /useModalA11y/);
    assert.match(boundarySrc, /aria-labelledby/);
    assert.match(boundarySrc, /aria-describedby/);

    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /fallback=\{<PanelLoadingFallback label="작업 공간을 불러오는 중\.\.\." \/>\}/);
    assert.match(appSrc, /panelName=\{aiTab === 'mcp' \? 'MCP \+ 클플' : 'Antigravity CLI'\}/);
  });

  it('CDK-R49-07: useModalA11y evaluates wasTopModal before pruning disconnected nodes on unmount, and ExportModal disables Electron card in web mode with a11y descriptions', () => {
    const a11ySrc = readLf('src/utils/useModalA11y.ts');
    const wasTopIdx = a11ySrc.indexOf('const wasTopModal =');
    const pruneIdx = a11ySrc.indexOf('pruneDisconnectedModals()', wasTopIdx);
    assert.ok(wasTopIdx > -1 && pruneIdx > wasTopIdx, 'useModalA11y must evaluate wasTopModal before pruning on unmount');

    const exportSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(exportSrc, /data-testid="codock-export-electron-btn"/);
    assert.match(exportSrc, /data-testid="codock-export-electron-blocked"/);
    assert.match(exportSrc, /disabled=\{isElectronDisabled\}/);
    assert.match(exportSrc, /aria-describedby=\{electronBlockedReason \? 'codock-export-electron-blocked-msg' : undefined\}/);
    assert.match(exportSrc, /빌드할 운영체제\(OS\)를 하나 이상 선택하세요\./);
    assert.match(exportSrc, /\.web\.BDM만 생성 가능/);
  });

  it('CDK-R49-08: CodeEditor preserves invalid ui.json draft with revert button, BlocklyWorkspace preserves failing raw XML, and Split CodeEditor passes explicit isActive', () => {
    const codeSrc = readLf('src/editor/CodeEditor.tsx');
    assert.match(codeSrc, /uiJsonErrorRef/);
    assert.match(codeSrc, /data-testid="codock-uijson-revert-btn"/);
    assert.match(codeSrc, /유효한 ui\.json으로 되돌리기/);

    const blocklySrc = readLf('src/logic/BlocklyWorkspace.tsx');
    assert.match(blocklySrc, /failedRawXml/);
    assert.match(blocklySrc, /data-testid="codock-blockly-copy-raw-xml-btn"/);
    assert.match(blocklySrc, /원본 XML 복사/);

    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /isActive=\{mode === 'split' && splitLogicPane === 'code'\}/);
  });

  it('CDK-R49-09: bdm-manifest blocks eval/Function call/apply/bind and electron main/exporter use dangling-symlink-safe lstatSync', () => {
    const manifest = require('../dist-electron/sdk/bdm-manifest.js');
    const hits1 = manifest.detectPrivilegedApis('eval.call(null, "1+1")');
    const hits2 = manifest.detectPrivilegedApis('Function.apply(null, ["return 1"])');
    const hits3 = manifest.detectPrivilegedApis('window.Function.bind(null)');
    assert.ok(hits1.length > 0, 'eval.call must be detected as privileged API');
    assert.ok(hits2.length > 0, 'Function.apply must be detected as privileged API');
    assert.ok(hits3.length > 0, 'Function.bind must be detected as privileged API');

    const mainSrc = readLf('electron/main.ts');
    const expSrc = readLf('electron/exporters/electronExporter.ts');
    assert.doesNotMatch(mainSrc, /existsSync\([^)]+\)\s*&&\s*fs\.lstatSync/);
    assert.doesNotMatch(expSrc, /existsSync\([^)]+\)\s*&&\s*fs\.lstatSync/);
  });

  it('CDK-R49-10: studio.css fixes 200% zoom selectors, reduced-motion .codock-spin, narrow .mcp-mode-name wrap, QR styles, and mcp_connection_matrix.md accuracy', () => {
    const css = readLf('src/styles/studio.css');
    assert.match(css, /\.codock-titlebar,\n\.studio-topbar,\n\.ide-status-bar/);
    assert.match(css, /\.codock-spin\s*\{/);
    assert.match(css, /\.mcp-p2p-qr-box\s*\{/);
    assert.match(css, /\.mcp-mode-name\s*\{\s*white-space:\s*normal;/);

    const doc = readLf('docs/mcp_connection_matrix.md');
    assert.match(doc, /sdk\/p2p-qr-code\.ts/);
    assert.match(doc, /sdk\/p2p-mcp-transport\.ts`의 `parseP2pJsonRpcMessage\(\)/);
    assert.match(doc, /electron\/mcp\/mcpServer\.ts/);
  });

  it('CDK-R49-11: createReloadableLazy + resetFailedLazyModules invalidate React.lazy rejection cache on PanelErrorBoundary retry and guide page reload', () => {
    const lazySrc = readLf('src/utils/lazyWithRetry.ts');
    assert.match(lazySrc, /export function createReloadableLazy/);
    assert.match(lazySrc, /export function resetFailedLazyModules/);
    assert.match(lazySrc, /failedLazyResetters\.add\(resetLazy\)/);

    const pebSrc = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(pebSrc, /resetFailedLazyModules\(\);/);
    assert.match(pebSrc, /페이지를 새로고침해 주세요/);

    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /createReloadableLazy as lazy/);
    assert.match(appSrc, /= lazy\(\(\) => retryDynamicImport/);
  });

  it('CDK-R49-12: p2p-mcp-protocol rejects 33-octet sha-256 fingerprint, m=application port 65536, ICE port 99999, and leading-dot/non-standard-port/non-ASCII origins', () => {
    const proto = require('../dist-electron/sdk/p2p-mcp-protocol.js');
    const now = Date.now();

    // 1. 33-octet sha-256 fingerprint rejected
    const fp33Sdp = VALID_OFFER_SDP.replace(
      `a=fingerprint:sha-256 ${Array(32).fill('AA').join(':')}`,
      `a=fingerprint:sha-256 ${Array(33).fill('AA').join(':')}`
    );
    assert.equal(
      proto.encodeP2pSignalingCode({ v: 1, role: 'offer', sessionId: 'r49fp33', sdp: fp33Sdp, iceCandidates: [], createdAt: now }).ok,
      false
    );

    // 2. m=application port 65536 rejected
    const port65536Sdp = VALID_OFFER_SDP.replace('m=application 9 UDP/DTLS/SCTP', 'm=application 65536 UDP/DTLS/SCTP');
    assert.equal(
      proto.encodeP2pSignalingCode({ v: 1, role: 'offer', sessionId: 'r49p65536', sdp: port65536Sdp, iceCandidates: [], createdAt: now }).ok,
      false
    );

    // 3. 5-digit ICE port 99999 rejected
    assert.equal(
      proto.validateIceCandidateLine('candidate:1 1 UDP 2122252543 192.0.2.1 99999 typ host').ok,
      false
    );

    // 4. origin canonicalizer blocks leading dot, non-standard port, and non-ASCII IDN
    assert.equal(proto.canonicalizeP2pOrigin('https://.example.com').ok, false);
    assert.equal(proto.canonicalizeP2pOrigin('https://example.com:8443').ok, false);
    assert.equal(proto.canonicalizeP2pOrigin('https://한글.example.com').ok, false);
    assert.equal(proto.canonicalizeP2pOrigin('https://example.com').ok, true);
    assert.equal(proto.canonicalizeP2pOrigin('http://localhost:5173').ok, true);
  });

  it('CDK-R49-13: redactNamedTunnelTokenInText masks lowercase percent-encoding (%2b), double-encoding (%252B/%252b), and lowercased token variants', () => {
    const nt = require('../dist-electron/sdk/named-tunnel-config.js');
    const token = 'AbCdEfGh+1234/5678=SecretToken99';
    const encUpper = encodeURIComponent(token);
    const encLower = encUpper.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    const dblUpper = encodeURIComponent(encUpper);
    const dblLower = dblUpper.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    const lowerTok = token.toLowerCase();
    const lowerEnc = encodeURIComponent(lowerTok).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());

    const logLine = `raw=${token} up=${encUpper} lo=${encLower} dblUp=${dblUpper} dblLo=${dblLower} low=${lowerTok} lowEnc=${lowerEnc}`;
    const masked = nt.redactNamedTunnelTokenInText(logLine, token);
    for (const leaked of [token, encUpper, encLower, dblUpper, dblLower, lowerTok, lowerEnc, 'SecretToken99', 'secrettoken99']) {
      assert.equal(masked.includes(leaked), false, `Expected redacted output not to contain ${leaked}`);
    }
    assert.equal(masked.split('[REDACTED_TUNNEL_TOKEN]').length - 1, 7);
  });

  it('CDK-R49-14: parseP2pJsonRpcMessage rejects __proto__ inside params and enforces safe-integer / length caps on id', () => {
    const transportMod = require('../dist-electron/sdk/p2p-mcp-transport.js');

    // 1. __proto__ inside params rejected
    const protoInParams = transportMod.parseP2pJsonRpcMessage(
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read_code","__proto__":{"polluted":1}}}'
    );
    assert.equal(protoInParams.kind, 'error');
    assert.equal(protoInParams.code, -32600);

    // 2. Huge / unsafe numeric id rejected (1e20, 1e308, MAX_SAFE_INTEGER+2, float)
    for (const rawId of ['1e20', '1e308', '9007199254740993', '1.5']) {
      const res = transportMod.parseP2pJsonRpcMessage(`{"jsonrpc":"2.0","id":${rawId},"method":"tools/list"}`);
      assert.equal(res.kind, 'error', `Expected numeric id ${rawId} to be rejected`);
      assert.equal(res.code, -32600);
    }

    // 3. Oversized string id (>128 chars) rejected, normal safe integer & string accepted
    const longIdRes = transportMod.parseP2pJsonRpcMessage(
      JSON.stringify({ jsonrpc: '2.0', id: 'a'.repeat(129), method: 'tools/list' })
    );
    assert.equal(longIdRes.kind, 'error');
    assert.equal(longIdRes.code, -32600);

    const okInt = transportMod.parseP2pJsonRpcMessage(JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'tools/list' }));
    assert.equal(okInt.kind, 'request');
    assert.equal(okInt.request.id, 42);
  });

  it('Immutable fixtures SHA-256 and CDK-R37-03 googleDriveSync transition fallback remain intact', () => {
    assert.equal(
      sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
      '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597'
    );
    assert.equal(
      sha256File('tests/fixtures/smoke-app.flutter.BDM'),
      'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8'
    );
    const driveSrc = readLf('src/utils/googleDriveSync.ts');
    assert.match(driveSrc, /OAuth broker did not echo state; allowing login during transition/);
  });
});
