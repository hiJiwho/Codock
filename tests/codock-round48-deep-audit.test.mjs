import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const p2p = require(path.join(ROOT, 'dist-electron/sdk/p2p-mcp-protocol.js'));
const p2pTransport = require(path.join(ROOT, 'dist-electron/sdk/p2p-mcp-transport.js'));
const namedTunnel = require(path.join(ROOT, 'dist-electron/sdk/named-tunnel-config.js'));
const electronNamedTunnel = require(path.join(ROOT, 'dist-electron/electron/mcp/namedTunnelConfig.js'));
const tunnelMgr = require(path.join(ROOT, 'dist-electron/electron/mcp/tunnelManager.js'));
const sdkExt = require(path.join(ROOT, 'dist-electron/sdk/codock-sdk-extension.js'));
const bdmManifest = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
const resilience = require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));
const convRules = require(path.join(ROOT, 'dist-electron/sdk/conversion-rules.js'));
const starterTemplates = require(path.join(ROOT, 'dist-electron/sdk/starter-templates.js'));
const secGuards = require(path.join(ROOT, 'dist-electron/electron/securityGuards.js'));

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  return crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, relPath))).digest('hex');
}

const SAMPLE_SDP_OFFER = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=ice-ufrag:abcd',
  'a=ice-pwd:abcdefghijklmnopqrstuvwx',
  'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
].join('\r\n') + '\r\n';

const SAMPLE_SDP_ANSWER = SAMPLE_SDP_OFFER.replace('a=setup:actpass', 'a=setup:active');

function makePayload(nowMs, overrides = {}) {
  return {
    v: 1,
    role: 'offer',
    sessionId: 'sess_r48audit01',
    nonce: 'AbCdEfGhIjKlMnOpQrStUvWx',
    createdAt: nowMs - 1000,
    expiresAt: nowMs + 120_000,
    origin: 'https://codock-edit-753210.web.app',
    sdp: SAMPLE_SDP_OFFER,
    iceCandidates: [
      { candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host', sdpMid: '0', sdpMLineIndex: 0 },
    ],
    ...overrides,
  };
}

// =========================================================================
// CDK-R48-01: P2P Codec — Canonical Base64url, Duplicate JSON Keys, Fuzz
// =========================================================================
test('CDK-R48-01: rejects non-canonical base64url trailing bits, duplicate JSON keys, oversized whitespace, null opts, lone surrogates, and fuzz inputs without throwing', () => {
  const nowMs = 1_800_000_000_000;
  const payload = makePayload(nowMs);
  const enc = p2p.encodeP2pSignalingCode(payload, { nowMs });
  assert.equal(enc.ok, true);

  // Non-canonical base64url trailing bits (rem === 2 and rem === 3)
  const makeBodyWithRem = (targetRem) => {
    for (let pad = 0; pad < 6; pad += 1) {
      const p = makePayload(nowMs, { nonce: 'AbCdEfGhIjKlMnOpQrStUv' + 'a'.repeat(pad) });
      const e = p2p.encodeP2pSignalingCode(p, { nowMs });
      assert.equal(e.ok, true);
      const body = e.code.slice(p2p.P2P_SIGNALING_PREFIX.length);
      if (body.length % 4 === targetRem) return body;
    }
    return null;
  };
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (const rem of [2, 3]) {
    const body = makeBodyWithRem(rem);
    assert.ok(body, `expected body with rem=${rem}`);
    const lastIdx = alphabet.indexOf(body[body.length - 1]);
    const flipped = body.slice(0, -1) + alphabet[lastIdx ^ 1];
    const dec = p2p.decodeP2pSignalingCode(p2p.P2P_SIGNALING_PREFIX + flipped, { nowMs });
    assert.equal(dec.ok, false, `non-canonical trailing bits for rem=${rem} must be rejected`);
  }

  // Duplicate JSON keys (plain & Unicode-escaped & nested)
  const dupJson = JSON.stringify(payload).replace(
    '"origin":"https://codock-edit-753210.web.app"',
    '"origin":"https://evil.example.com","origin":"https://codock-edit-753210.web.app"',
  );
  const dupCode = p2p.P2P_SIGNALING_PREFIX + Buffer.from(dupJson, 'utf8').toString('base64url');
  assert.equal(p2p.decodeP2pSignalingCode(dupCode, { nowMs }).ok, false);

  const escDupJson = JSON.stringify(payload).replace(
    '"origin":"https://codock-edit-753210.web.app"',
    '"\\u006frig\\u0069n":"https://evil.example.com","origin":"https://codock-edit-753210.web.app"',
  );
  const escDupCode = p2p.P2P_SIGNALING_PREFIX + Buffer.from(escDupJson, 'utf8').toString('base64url');
  assert.equal(p2p.decodeP2pSignalingCode(escDupCode, { nowMs }).ok, false);

  // Pre-trim oversized whitespace rejected
  assert.equal(p2p.decodeP2pSignalingCode(' '.repeat(p2p.P2P_MAX_CODE_BYTES + 10) + enc.code, { nowMs }).ok, false);

  // opts = null does not throw
  assert.equal(p2p.validateP2pSignalingPayload(payload, null).ok, false); // expired vs Date.now() or ok, must not throw
  assert.equal(typeof p2p.decodeP2pSignalingCode(enc.code, null).ok, 'boolean');

  // Lone UTF-16 surrogate rejected
  const surrogateJson = JSON.stringify(payload).replace('s=-', 's=-\\ud800');
  const surrogateCode = p2p.P2P_SIGNALING_PREFIX + Buffer.from(surrogateJson, 'utf8').toString('base64url');
  assert.equal(p2p.decodeP2pSignalingCode(surrogateCode, { nowMs }).ok, false);

  // Fuzz inputs never throw
  const fuzzInputs = [
    '',
    'codock-p2p:v1:',
    'codock-p2p:v1:===',
    'codock-p2p:v1:A',
    'codock-p2p:v1:++++////',
    'codock-p2p:v1:' + Buffer.from('{"a":1,"a":2}').toString('base64url'),
    'codock-p2p:v1:' + Buffer.from('{"__proto__":{}}').toString('base64url'),
    'codock-p2p:v1:' + Buffer.from('null').toString('base64url'),
    'codock-p2p:v1:' + Buffer.from('[]').toString('base64url'),
    null,
    undefined,
    12345,
    {},
  ];
  for (const sample of fuzzInputs) {
    const res = p2p.decodeP2pSignalingCode(sample, { nowMs });
    assert.equal(res.ok, false);
  }
});

// =========================================================================
// CDK-R48-02: P2P SDP, ICE, Origin, Role & TTL Hardening
// =========================================================================
test('CDK-R48-02: enforces strict SDP structure, ICE syntax, origin canonicalization, a=setup rules, and TTL/skew caps', () => {
  const nowMs = 1_800_000_000_000;

  // Bare CR injection in SDP rejected
  assert.equal(p2p.validateSdpStructure(SAMPLE_SDP_OFFER.replace('s=-', 's=-\ra=evil:1'), 'offer').ok, false);
  // Non-ASCII / Unicode line separator rejected
  assert.equal(p2p.validateSdpStructure(SAMPLE_SDP_OFFER.replace('s=-', 's=안녕'), 'offer').ok, false);
  assert.equal(p2p.validateSdpStructure(SAMPLE_SDP_OFFER.replace('s=-', 's=-\u2028x'), 'offer').ok, false);
  // Interior blank line rejected
  assert.equal(p2p.validateSdpStructure(SAMPLE_SDP_OFFER.replace('s=-', 's=-\r\n'), 'offer').ok, false);
  // Non-application m= line rejected
  assert.equal(
    p2p.validateSdpStructure(
      SAMPLE_SDP_OFFER.replace('m=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'm=audio 9 UDP/TLS/RTP/SAVPF 111'),
      'offer',
    ).ok,
    false,
  );
  // Missing or duplicate a=setup rejected
  assert.equal(p2p.validateSdpStructure(SAMPLE_SDP_OFFER.replace('a=setup:actpass\r\n', ''), 'offer').ok, false);
  assert.equal(
    p2p.validateSdpStructure(SAMPLE_SDP_ANSWER + 'a=setup:passive\r\n', 'answer').ok,
    false,
  );
  // Answer cannot use actpass; active passes
  assert.equal(p2p.validateSdpStructure(SAMPLE_SDP_OFFER, 'answer').ok, false);
  assert.equal(p2p.validateSdpStructure(SAMPLE_SDP_ANSWER, 'answer').ok, true);

  // Garbage / empty / non-ASCII ICE candidates & empty sdpMid rejected
  assert.equal(
    p2p.validateP2pSignalingPayload(makePayload(nowMs, { iceCandidates: [{ candidate: 'candidate:' }] }), { nowMs }).ok,
    false,
  );
  assert.equal(
    p2p.validateP2pSignalingPayload(
      makePayload(nowMs, {
        iceCandidates: [{ candidate: 'candidate:1 1 udp 1 127.0.0.1 1234 typ host', sdpMid: '   ' }],
      }),
      { nowMs },
    ).ok,
    false,
  );

  // Non-string origin (array, null-proto object) rejected without throwing
  assert.equal(
    p2p.validateP2pSignalingPayload(makePayload(nowMs, { origin: ['https://codock-edit-753210.web.app'] }), { nowMs }).ok,
    false,
  );
  assert.equal(
    p2p.validateP2pSignalingPayload(makePayload(nowMs, { origin: Object.create(null) }), { nowMs }).ok,
    false,
  );

  // Trailing-dot and empty userinfo/query/hash origins rejected
  for (const badOrigin of [
    'https://example.com.',
    'http://localhost.:8080',
    'https://@example.com',
    'https://example.com?',
    'https://example.com#',
  ]) {
    assert.equal(p2p.canonicalizeP2pOrigin(badOrigin).ok, false, `Expected reject for ${badOrigin}`);
  }

  // Excessive maxClockSkewMs rejected
  assert.equal(
    p2p.validateP2pSignalingPayload(makePayload(nowMs), { nowMs, maxClockSkewMs: p2p.P2P_MAX_CLOCK_SKEW_MS + 1 }).ok,
    false,
  );
});

// =========================================================================
// CDK-R48-03: Named Tunnel Config Edge Cases & tunnelManager Integrity
// =========================================================================
test('CDK-R48-03: namedTunnelConfig handles FQDN/punycode/Unicode-dot/private-domain/token/redaction edges and tunnelManager spawn remains untouched', () => {
  const validToken = 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWZnaCIsInMiOiJzdXBlcnNlY3JldHRva2VuMTIzNDU2In0=';

  // Shared re-export identity
  assert.equal(namedTunnel.validateNamedTunnelConfig, electronNamedTunnel.validateNamedTunnelConfig);
  assert.equal(tunnelMgr.validateNamedTunnelConfig, electronNamedTunnel.validateNamedTunnelConfig);

  // Uppercase, 63-char label, punycode TLD pass
  assert.equal(namedTunnel.validateNamedTunnelHostname('MCP.EXAMPLE.COM').hostname, 'mcp.example.com');
  assert.equal(namedTunnel.validateNamedTunnelHostname(`${'a'.repeat(63)}.example.com`).ok, true);
  assert.equal(namedTunnel.validateNamedTunnelHostname('mcp.xn--p1ai').ok, true);

  // Rejects 64-char label, >253 total, leading/trailing '-', trailing dot, Unicode dots, private/arpa, trycloudflare variants
  for (const badHost of [
    `${'a'.repeat(64)}.example.com`,
    `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.example.com`,
    '-mcp.example.com',
    'mcp-.example.com',
    'mcp.example.com.',
    'https://mcp.example.com./',
    'https://mcp\uff0eexample\uff0ecom/',
    'foo\u3002trycloudflare\u3002com',
    'FOO.TRYCLOUDFLARE.COM',
    'mcp.home.arpa',
    '1.0.0.127.in-addr.arpa',
    'mcp.lan',
    'mcp.corp',
  ]) {
    assert.equal(namedTunnel.validateNamedTunnelHostname(badHost).ok, false, `Expected reject for ${badHost}`);
  }

  // Token boundaries, leading hyphen, degenerate symbols
  assert.equal(namedTunnel.validateNamedTunnelToken('a'.repeat(31)).ok, false);
  assert.equal(namedTunnel.validateNamedTunnelToken('a'.repeat(32)).ok, true);
  assert.equal(namedTunnel.validateNamedTunnelToken('a'.repeat(4096)).ok, true);
  assert.equal(namedTunnel.validateNamedTunnelToken('a'.repeat(4097)).ok, false);
  assert.equal(namedTunnel.validateNamedTunnelToken('--url=http://evil.example/1234567890').ok, false);
  assert.equal(namedTunnel.validateNamedTunnelToken('='.repeat(32)).ok, false);
  assert.equal(namedTunnel.validateNamedTunnelToken('a'.repeat(31) + 'é').ok, false);

  // Redaction handles regex metacharacters, duplicates, and URL-encoded variants
  const metaToken = 'tok_$.*+[\\]_1234567890abcdefghij';
  assert.equal(
    namedTunnel.redactNamedTunnelTokenInText(`a=${metaToken} b=${metaToken}`, metaToken),
    'a=[REDACTED_TUNNEL_TOKEN] b=[REDACTED_TUNNEL_TOKEN]',
  );
  const plusToken = 'abcd+efg/hij=klmnopqrstuvwxyz0123';
  const encodedLog = `err token=${encodeURIComponent(plusToken)}`;
  assert.ok(!namedTunnel.redactNamedTunnelTokenInText(encodedLog, plusToken).includes(encodeURIComponent(plusToken)));

  // Non-string config props rejected without String() coercion
  assert.equal(namedTunnel.validateNamedTunnelConfig({ hostname: { toString: () => 'mcp.example.com' }, token: validToken }).ok, false);
  assert.equal(namedTunnel.validateNamedTunnelConfig({ hostname: 'mcp.example.com', token: 12345 }).ok, false);

  // tunnelManager.ts does not spawn login or --token
  const tmSrc = readText('electron/mcp/tunnelManager.ts');
  assert.doesNotMatch(tmSrc, /--token|tunnel['"],\s*['"]login/);
});

// =========================================================================
// CDK-R48-04 & CDK-R48-05: Lazy Chunk Error Boundaries & PreviewPane Fix
// =========================================================================
test('CDK-R48-04 & CDK-R48-05: App.tsx wraps all R47 lazy chunks in PanelErrorBoundary with accessible fallbacks and PreviewPane guards widget titlebar', () => {
  const appSrc = readText('src/App.tsx');
  assert.match(appSrc, /retryDynamicImport/);
  assert.match(appSrc, /panelName="온보딩"/);
  assert.match(appSrc, /panelName="에셋 스튜디오"/);
  assert.match(appSrc, /panelName=\{aiTab === 'mcp' \? 'MCP \+ 클플' : 'Antigravity CLI'\}/);
  assert.match(appSrc, /panelName="프로젝트 설정"/);
  assert.match(appSrc, /panelName="내보내기"/);
  assert.match(appSrc, /PanelLoadingFallback/);
  assert.match(appSrc, /ModalLoadingFallback/);
  assert.doesNotMatch(appSrc, /<Suspense fallback=\{null\}>/);

  const pebSrc = readText('src/components/PanelErrorBoundary.tsx');
  assert.match(pebSrc, /isChunkLoadError/);
  assert.match(pebSrc, /페이지 새로고침/);

  const previewSrc = readText('src/panels/PreviewPane.tsx');
  assert.match(previewSrc, /if \(!useWidgetUi && project\.customHtml\?\.trim\(\) && !doc\.includes\('data-codock-titlebar='\)\)/);
});

// =========================================================================
// CDK-R48-06..10: SDK, UI, and Electron Hardening Regressions
// =========================================================================
test('CDK-R48-06..10: SDK/Manifest/Resilience/Conversion/Electron security fixes hold', () => {
  // CDK-R48-06: global control char stripping in AI context summary
  const summary = sdkExt.buildSdkAiContextSummary([
    {
      sourceUrl: 'https://raw.githubusercontent.com/a/b/main/codock-sdk.json',
      manifest: {
        schemaVersion: 1,
        id: 'test-ext',
        name: 'Test\u202eExt\u200bName\u202eEnd',
        version: '1.0.0',
        blocks: [],
      },
    },
  ]);
  assert.ok(!summary.includes('\u202e') && !summary.includes('\u200b'));

  // CDK-R48-07: leading whitespace entry path rejected & CRLF string continuation in stripCodeComments
  const badManifestErrors = bdmManifest.validateBdmManifest({
    id: 'my-app',
    name: 'My App',
    version: '1.0.0',
    tier: 'third',
    runtime: 'web',
    entry: '  /etc/passwd',
  });
  assert.ok(badManifestErrors.length > 0);
  assert.ok(bdmManifest.validateBdmManifest(null).length > 0);
  const stripped = bdmManifest.stripCodeComments('const s = "hello \\\r\nworld"; // comment\n');
  assert.ok(!stripped.includes('// comment'));
  assert.ok(stripped.includes('hello'));

  // CDK-R48-07: sanitized uiJson with stripped __proto__ is NOT classified as wasCorrupt
  const validWithProto = '{"ROOT":{"type":{"resolvedName":"Container"},"isCanvas":true,"props":{},"nodes":[],"__proto__":{"polluted":1}}}';
  const fallback = {
    meta: { id: 'p1', name: 'P1', version: '1.0.0' },
    uiJson: '{"ROOT":{"type":{"resolvedName":"Container"},"isCanvas":true,"props":{},"nodes":[]}}',
  };
  const mig = resilience.migrateAndSanitizeProject({ meta: { id: 'p1', name: 'P1', version: '1.0.0' }, uiJson: validWithProto }, fallback);
  assert.equal(mig.wasCorrupt, false);
  assert.ok(!mig.project.uiJson.includes('__proto__'));

  // CDK-R48-08: canConvertProjectKind enforces useNodeJs lock even when fromKind === undefined
  const convBlocked = convRules.canConvertProjectKind(undefined, 'bodock-web', { useNodeJs: true });
  assert.equal(convBlocked.allowed, false);

  // CDK-R48-08: toStarterProjectInput preserves useNodeJs
  const presetSample = starterTemplates.CLASSROOM_EXTRA_PRESETS[0];
  const withNode = starterTemplates.toStarterProjectInput({
    ...presetSample,
    meta: { ...presetSample.meta, useNodeJs: true },
  });
  assert.equal(withNode.meta.useNodeJs, true);

  // CDK-R48-10: HTML5 <script/> is not self-closing outside foreign content in CSP injection
  const trickyHtml = '<html><script/>foo<head></script><head><title>x</title></head><body>ok</body></html>';
  const injected = secGuards.injectCspMetaSafe(trickyHtml, "default-src 'self'");
  const scriptCloseIdx = injected.indexOf('</script>');
  const cspIdx = injected.indexOf('Content-Security-Policy');
  assert.ok(cspIdx > scriptCloseIdx, 'CSP meta must be injected into real <head> after </script>');
});

// =========================================================================
// Track E: Pure WebRTC P2P + DataChannel MCP JSON-RPC Transport
// =========================================================================
function createMockPeerPair() {
  const peers = [];
  const createPc = () => {
    const pc = {
      iceGatheringState: 'new',
      connectionState: 'new',
      iceConnectionState: 'new',
      localDescription: null,
      remoteDescription: null,
      onicecandidate: null,
      onicegatheringstatechange: null,
      onconnectionstatechange: null,
      oniceconnectionstatechange: null,
      ondatachannel: null,
      _channels: [],
      _peer: null,
      createDataChannel(label) {
        const dc = {
          label,
          readyState: 'connecting',
          onopen: null,
          onclose: null,
          onerror: null,
          onmessage: null,
          _remote: null,
          send(data) {
            if (this.readyState !== 'open') throw new Error('channel not open');
            queueMicrotask(() => this._remote?.onmessage?.({ data }));
          },
          close() {
            this.readyState = 'closed';
            this.onclose?.();
          },
        };
        pc._channels.push(dc);
        return dc;
      },
      async createOffer() {
        return { type: 'offer', sdp: SAMPLE_SDP_OFFER };
      },
      async createAnswer() {
        return { type: 'answer', sdp: SAMPLE_SDP_ANSWER };
      },
      async setLocalDescription(desc) {
        pc.localDescription = desc;
        queueMicrotask(() => {
          pc.onicecandidate?.({
            candidate: {
              candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host',
              sdpMid: '0',
              sdpMLineIndex: 0,
            },
          });
          pc.iceGatheringState = 'complete';
          pc.onicecandidate?.({ candidate: null });
          pc.onicegatheringstatechange?.();
        });
      },
      async setRemoteDescription(desc) {
        pc.remoteDescription = desc;
        if (desc.type === 'answer' && pc._peer) {
          // Connect the offerer's DataChannel to the answerer
          const hostDc = pc._channels[0];
          const guestDc = {
            label: hostDc.label,
            readyState: 'open',
            onopen: null,
            onclose: null,
            onerror: null,
            onmessage: null,
            _remote: hostDc,
            send(data) {
              if (this.readyState !== 'open') throw new Error('channel not open');
              queueMicrotask(() => this._remote?.onmessage?.({ data }));
            },
            close() {
              this.readyState = 'closed';
              this.onclose?.();
            },
          };
          hostDc._remote = guestDc;
          queueMicrotask(() => {
            pc._peer.ondatachannel?.({ channel: guestDc });
            hostDc.readyState = 'open';
            hostDc.onopen?.();
            guestDc.onopen?.();
          });
        }
      },
      async addIceCandidate() {},
      close() {
        pc.connectionState = 'closed';
      },
    };
    peers.push(pc);
    if (peers.length === 2) {
      peers[0]._peer = peers[1];
      peers[1]._peer = peers[0];
    }
    return pc;
  };
  return { createPc };
}

test('Track E: P2pMcpTransport completes Offer→Answer→DataChannel handshake and exchanges MCP JSON-RPC 2.0 requests', async () => {
  const nowMs = 1_800_000_000_000;
  const { createPc } = createMockPeerPair();
  const hostStates = [];
  const guestStates = [];

  const host = p2pTransport.createP2pMcpSession({
    createPeerConnection: createPc,
    now: () => nowMs,
    origin: 'https://codock-edit-753210.web.app',
    onStateChange: (s) => hostStates.push(s),
    requestHandler: p2pTransport.createGuestMcpRequestHandler(() => ({
      id: 'demo-p2p',
      name: 'P2P Demo App',
      version: '1.2.3',
      projectKind: 'bodock-web',
      uiJson: '{"ROOT":{"nodes":[]}}',
      tsCode: 'console.log("hi");',
    })),
  });

  const guest = p2pTransport.createP2pMcpSession({
    createPeerConnection: createPc,
    now: () => nowMs,
    origin: 'https://codock-edit-753210.web.app',
    onStateChange: (s) => guestStates.push(s),
  });

  // 1. Host creates Offer
  const offerRes = await host.createOffer();
  assert.equal(offerRes.ok, true);
  assert.ok(offerRes.code.startsWith(p2p.P2P_SIGNALING_PREFIX));
  assert.equal(host.getState(), 'awaiting-answer');

  // Invalid code rejected before touching RTCPeerConnection
  const badRes = await guest.acceptOfferAndCreateAnswer('not-a-valid-code');
  assert.equal(badRes.ok, false);

  // 2. Guest accepts Offer and creates Answer
  const answerRes = await guest.acceptOfferAndCreateAnswer(offerRes.code);
  assert.equal(answerRes.ok, true);
  assert.equal(answerRes.sessionId, offerRes.sessionId);

  // Wrong role rejected by host.acceptAnswer
  const wrongRole = await host.acceptAnswer(offerRes.code);
  assert.equal(wrongRole.ok, false);

  // 3. Host accepts Answer → DataChannel opens
  const connectRes = await host.acceptAnswer(answerRes.code);
  assert.equal(connectRes.ok, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(host.getState(), 'connected');
  assert.equal(guest.getState(), 'connected');

  // 4. Guest sends MCP JSON-RPC 2.0 requests over DataChannel to Host
  const initRes = await guest.sendRequest('initialize', {});
  assert.equal(initRes.serverInfo.name, 'codock-p2p-guest-mcp');

  const toolsRes = await guest.sendRequest('tools/list', {});
  assert.ok(Array.isArray(toolsRes.tools) && toolsRes.tools.length === 4);

  const infoRes = await guest.sendRequest('tools/call', { name: 'get_project_info', arguments: {} });
  assert.match(infoRes.content[0].text, /P2P Demo App/);

  const codeRes = await guest.sendRequest('tools/call', { name: 'read_code', arguments: { language: 'ts' } });
  assert.equal(codeRes.content[0].text, 'console.log("hi");');

  // Unsupported tool returns JSON-RPC error cleanly
  await assert.rejects(() => guest.sendRequest('tools/call', { name: 'export_electron', arguments: {} }), /RPC -32000/);

  // Clean close
  host.close();
  guest.close();
  assert.equal(host.getState(), 'closed');
  assert.equal(guest.getState(), 'closed');
});

// =========================================================================
// Track F & G: McpPanel 4-Mode UI, Named Tunnel Validation UI & Invariants
// =========================================================================
test('Track F & G: McpPanel renders 4-mode badges, P2P flow, Named Tunnel validation UI (no execution), a11y, and preserves R48 invariants', () => {
  const mcpSrc = readText('src/panels/McpPanel.tsx');
  assert.match(mcpSrc, /mcp-connection-modes/);
  assert.match(mcpSrc, /badge-p2p/);
  assert.match(mcpSrc, /badge-local-mcp/);
  assert.match(mcpSrc, /badge-quick-tunnel/);
  assert.match(mcpSrc, /badge-named-tunnel/);
  assert.match(mcpSrc, /validateNamedTunnelConfig/);
  assert.match(mcpSrc, /maskNamedTunnelToken/);
  assert.match(mcpSrc, /P2pMcpTransport/);
  assert.match(mcpSrc, /inspectP2pSignalingCode/);
  assert.match(mcpSrc, /aria-live="polite"/);
  assert.match(mcpSrc, /isEscapeKey/);
  // Must NOT spawn or call cloudflared Named Tunnel execution/login
  assert.doesNotMatch(mcpSrc, /tunnel\s+login|tunnel\s+run|--token/);

  const matrixDoc = readText('docs/mcp_connection_matrix.md');
  assert.match(matrixDoc, /p2p-mcp-transport\.ts/);
  assert.match(matrixDoc, /named-tunnel-config\.ts/);

  // Invariants: CDK-R37-03 & both .flutter.BDM fixture SHA-256
  const driveSrc = readText('src/utils/googleDriveSync.ts');
  assert.match(driveSrc, /OAuth broker did not echo state; allowing login during transition/);
  assert.equal(
    sha256File('tests/fixtures/bridge-e2e-app.flutter.BDM'),
    '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
  );
  assert.equal(
    sha256File('tests/fixtures/smoke-app.flutter.BDM'),
    'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
  );
});

// =========================================================================
// CDK-R48-11 (R47-AK9): Broad import.meta Guard & Valid-Type SDK Regression
// =========================================================================
test('CDK-R48-11: detectPrivilegedApis and validateCodockSdkManifest block all import.meta forms and bypass variants', () => {
  const blockedSnippets = [
    'import.meta.url; codock.toast("x");',
    'const e = import.meta.env.MODE;',
    'const mods = import.meta.glob("./*.ts");',
    'import.meta.resolve("fs");',
    'const u = import.meta["url"];',
    'const m = import.meta;',
    'import   .   meta . url;',
    'import/*comment*/.meta.url;',
    'import./*comment*/meta.env;',
    'import//line-comment\n.meta.url;',
    '\\u0069mport.meta.url;',
    'import.\\u006deta.env;',
    '\\u{69}mport/*c*/.\\u{6d}eta.glob("./*.ts");',
  ];
  for (const snippet of blockedSnippets) {
    const apis = bdmManifest.detectPrivilegedApis(snippet);
    assert.ok(apis.length > 0, `Expected detectPrivilegedApis to block: ${snippet}`);
  }

  // Benign code and similarly named identifiers must remain allowed
  assert.deepEqual(bdmManifest.detectPrivilegedApis('codock.toast("ok");'), []);
  assert.deepEqual(bdmManifest.detectPrivilegedApis('const myimport = { meta: 1 }; myimport.meta;'), []);

  // End-to-end validateCodockSdkManifest with valid block type (no false type-prefix rejection)
  const makeManifest = (codeTemplate, extra = {}) => ({
    schemaVersion: 1,
    id: 'r48-meta-guard',
    name: 'R48 Meta Guard',
    version: '1.0.0',
    blocks: [
      {
        type: 'ext_r48_meta_guard_probe',
        label: 'Probe',
        shape: 'statement',
        codeTemplate,
      },
    ],
    ...extra,
  });

  const okRes = sdkExt.validateCodockSdkManifest(makeManifest('codock.toast("ok");'));
  assert.equal(okRes.valid, true, `Baseline should pass: ${okRes.errors.join('; ')}`);

  for (const tpl of [
    'import.meta.url; codock.toast("x");',
    'import.meta.env; codock.toast("x");',
    'import.meta.glob("./*");',
    'import/*x*/.meta.url; codock.toast("x");',
    '\\u0069mport.meta.url; codock.toast("x");',
    'import.\\u006deta.url; codock.toast("x");',
  ]) {
    const res = sdkExt.validateCodockSdkManifest(makeManifest(tpl));
    assert.equal(res.valid, false, `Expected manifest rejection for: ${tpl}`);
    assert.equal(res.errors.some((e) => /\.type\(/.test(e)), false, `Must not fail on type prefix: ${res.errors.join('; ')}`);
    assert.equal(
      res.errors.some((e) => /import\.meta|특권 API/.test(e)),
      true,
      `Expected import.meta / privileged API error, got: ${res.errors.join('; ')}`,
    );
  }

  // Even for Electron-only SDK extensions, import.meta must remain blocked
  const electronRes = sdkExt.validateCodockSdkManifest(
    makeManifest('import.meta.url; codock.toast("x");', {
      exportTarget: { targets: ['electron'] },
    }),
  );
  assert.equal(electronRes.valid, false);
  assert.equal(electronRes.errors.some((e) => /import\.meta|특권 API/.test(e)), true);
});
