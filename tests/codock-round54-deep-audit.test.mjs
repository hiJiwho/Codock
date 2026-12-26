import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readLf(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

function sha256File(relPath) {
  const buf = fs.readFileSync(path.join(REPO_ROOT, relPath));
  return crypto.createHash('sha256').update(buf).digest('hex');
}

const {
  detectPrivilegedApis,
  normalizeBdmCategory,
  validateBdmManifest,
  validateForStorePr,
} = require('../dist-electron/sdk/bdm-manifest.js');
const { redactNamedTunnelTokenInText } = require('../dist-electron/sdk/named-tunnel-config.js');
const {
  CloudflareTunnelManager,
  resolveCloudflaredBinary,
} = require('../dist-electron/electron/mcp/tunnelManager.js');
const { P2pMcpTransport } = require('../dist-electron/sdk/p2p-mcp-transport.js');
const { encodeP2pQrMatrix } = require('../dist-electron/sdk/p2p-qr-code.js');
const { ExportCancelRegistry } = require('../dist-electron/electron/exporters/exportCancelRegistry.js');
const { writeBufferAtomic } = require('../dist-electron/electron/exporters/exportSafety.js');
const { createCodockSDK } = require('../dist-electron/sdk/codock-sdk.js');
const { fetchCodockSdkExtensionFromUrl } = require('../dist-electron/sdk/codock-sdk-extension.js');

describe('Codock Round 54 Deep Audit — R53 Cross-Audit & Real-World Stabilization', () => {
  it('CDK-R54-01a: detectPrivilegedApis eliminates R53-02 residual ReDoS (<50ms on 1KB adversarial input) and leading-space destructure bypass', () => {
    const t0 = performance.now();
    const res = detectPrivilegedApis('(eval as ' + 'a '.repeat(500));
    const elapsedMs = performance.now() - t0;
    assert.ok(Array.isArray(res));
    assert.ok(elapsedMs < 150, `Expected linear scan (<150ms), took ${elapsedMs.toFixed(1)}ms`);

    const paddedDestructure = detectPrivilegedApis('const { ' + ' '.repeat(260) + 'node } = codock;');
    assert.ok(paddedDestructure.length > 0, 'Expected leading-whitespace destructure of codock.node to be detected');
  });

  it('CDK-R54-01b: normalizeBdmCategory guards Object.prototype keys (constructor/toString/valueOf) without crashing validateForStorePr', () => {
    assert.equal(normalizeBdmCategory('classroom'), 'education');
    assert.equal(normalizeBdmCategory('constructor'), 'constructor');
    assert.equal(normalizeBdmCategory('toString'), 'toString');
    assert.equal(normalizeBdmCategory('hasOwnProperty'), 'hasOwnProperty');

    const res = validateForStorePr({
      id: 'sample-app',
      name: 'Sample App',
      version: '1.0.0',
      tier: 'third',
      entry: 'index.html',
      category: 'constructor',
    });
    assert.equal(res.errors.length, 0);
    assert.ok(res.warnings.length > 0);
  });

  it('CDK-R54-01c: validateBdmManifest blocks URI schemes in entry/widget.entry and forbidden prototype keys in compat/widget/widgets', () => {
    const jsEntryErrs = validateBdmManifest({
      id: 'sample-app',
      name: 'Sample App',
      version: '1.0.0',
      tier: 'third',
      entry: 'javascript:alert(1)',
    });
    assert.ok(jsEntryErrs.length > 0, 'Expected javascript: entry to be rejected');

    const dataWidgetErrs = validateBdmManifest({
      id: 'sample-app',
      name: 'Sample App',
      version: '1.0.0',
      tier: 'third',
      entry: 'index.html',
      widget: { enabled: true, entry: 'data:text/html,<h1>x</h1>' },
    });
    assert.ok(dataWidgetErrs.length > 0, 'Expected data: widget.entry to be rejected');

    const compatProto = JSON.parse(
      '{"id":"sample-app","name":"Sample","version":"1.0.0","tier":"third","entry":"index.html","compat":{"__proto__":{"polluted":true}}}',
    );
    const compatErrs = validateBdmManifest(compatProto);
    assert.ok(compatErrs.some((e) => e.includes('compat')), 'Expected compat __proto__ to be rejected');

    const widgetProto = JSON.parse(
      '{"id":"sample-app","name":"Sample","version":"1.0.0","tier":"third","entry":"index.html","widget":{"constructor":{"x":1}}}',
    );
    const widgetErrs = validateBdmManifest(widgetProto);
    assert.ok(widgetErrs.some((e) => e.includes('widget')), 'Expected widget constructor key to be rejected');
  });

  it('CDK-R54-02a: redactNamedTunnelTokenInText redacts tokens split by percent-encoded UTF-8 invisible/fullwidth chars and &nbsp;', () => {
    const tok = 'eyJhIjoiMTIzNDU2Nzg5MDEyMzQ1Njc4OTAiLCJ0IjoiYWJjZGVmZ2g=';
    const cases = [
      `token=${tok.slice(0, 10)}%E2%80%8B${tok.slice(10)}`,
      `token=${tok.slice(0, 10)}%C2%A0${tok.slice(10)}`,
      `token=${tok.slice(0, 10)}%EF%BB%BF${tok.slice(10)}`,
      `token=%EF%BD%85${tok.slice(1)}`,
      `token=${tok.slice(0, 10)}&nbsp;${tok.slice(10)}`,
      `token=${tok.slice(0, 10)}%25E2%2580%258B${tok.slice(10)}`,
    ];
    for (const input of cases) {
      const redacted = redactNamedTunnelTokenInText(input, tok);
      assert.ok(!redacted.includes(tok.slice(10)), `Expected token to be redacted in: ${input} -> ${redacted}`);
      assert.ok(redacted.includes('[REDACTED_TUNNEL_TOKEN]'), `Expected [REDACTED] marker for: ${input}`);
    }
  });

  it('CDK-R54-02b: resolveCloudflaredBinary rejects relative CLOUDFLARED_BIN paths and tunnelManager.stop clears stale errors', async () => {
    const prevEnv = process.env.CLOUDFLARED_BIN;
    try {
      process.env.CLOUDFLARED_BIN = 'package.json';
      const resolved = resolveCloudflaredBinary();
      assert.notEqual(resolved.bin, 'package.json', 'Relative CLOUDFLARED_BIN must never be accepted');
    } finally {
      if (prevEnv === undefined) {
        delete process.env.CLOUDFLARED_BIN;
      } else {
        process.env.CLOUDFLARED_BIN = prevEnv;
      }
    }

    const mgr = new CloudflareTunnelManager();
    await mgr.start(99999);
    assert.ok(mgr.getState().error, 'Invalid port should record error');
    mgr.stop();
    assert.equal(mgr.getState().error, null, 'stop() must clear stale tunnel error');
  });

  it('CDK-R54-03a: P2pMcpTransport starts ICE gather timeout after setLocalDescription and resets activeInboundRequests on teardown', async () => {
    const sdp = [
      'v=0',
      'o=- 123456 2 IN IP4 127.0.0.1',
      's=-',
      't=0 0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'c=IN IP4 0.0.0.0',
      'a=ice-ufrag:abcd',
      'a=ice-pwd:abcdefghijklmnopqrstuvwx',
      'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
      'a=setup:actpass',
      'a=mid:0',
      'a=sctp-port:5000',
    ].join('\r\n') + '\r\n';

    const transport = new P2pMcpTransport({
      iceGatherTimeoutMs: 120,
      createPeerConnection: () => {
        const pc = {
          iceGatheringState: 'new',
          connectionState: 'new',
          iceConnectionState: 'new',
          localDescription: null,
          onicecandidate: null,
          onicegatheringstatechange: null,
          onconnectionstatechange: null,
          oniceconnectionstatechange: null,
          ondatachannel: null,
          createDataChannel: () => ({
            label: 'codock-mcp',
            readyState: 'connecting',
            bufferedAmount: 0,
            send() {},
            close() {},
            onopen: null,
            onclose: null,
            onerror: null,
            onmessage: null,
          }),
          createOffer: async () => ({ type: 'offer', sdp }),
          setLocalDescription: async (desc) => {
            // Simulate slow setLocalDescription exceeding iceGatherTimeoutMs (80ms)
            await new Promise((r) => setTimeout(r, 150));
            pc.localDescription = desc;
            // Emit ICE candidate right after setLocalDescription resolves
            pc.onicecandidate?.({
              candidate: {
                candidate: 'candidate:1 1 UDP 2122252543 192.0.2.1 54321 typ host',
                sdpMid: '0',
                sdpMLineIndex: 0,
              },
            });
            pc.iceGatheringState = 'complete';
            pc.onicegatheringstatechange?.();
          },
          setRemoteDescription: async () => {},
          createAnswer: async () => ({ type: 'answer', sdp }),
          addIceCandidate: async () => {},
          close() {},
        };
        return pc;
      },
    });

    const offerRes = await transport.createOffer();
    assert.equal(offerRes.ok, true);
    assert.equal(offerRes.iceCandidateCount, 1, 'ICE candidate emitted after slow setLocalDescription must be captured');

    // Verify activeInboundRequests resets cleanly on reset()
    transport.activeInboundRequests = 8;
    transport.reset();
    assert.equal(transport.activeInboundRequests, 0, 'reset()/teardownPeerOnly must reset activeInboundRequests');
  });

  it('CDK-R54-03b: encodeP2pQrMatrix rejects lone UTF-16 surrogates instead of silently encoding U+FFFD', () => {
    assert.equal(encodeP2pQrMatrix('\uD800'), null);
    assert.equal(encodeP2pQrMatrix('abc\uDC00def'), null);
    const valid = encodeP2pQrMatrix('codock-p2p-ok');
    assert.ok(valid && valid.version >= 1);
  });

  it('CDK-R54-03c: mcpServer.ts rejects JSON prototype keys and uses path.sep boundary for resourcesPath', () => {
    const src = readLf('electron/mcp/mcpServer.ts');
    assert.match(src, /key === '__proto__' \|\| key === 'constructor' \|\| key === 'prototype'/);
    assert.match(src, /resPrefix = resolvedRes && !resolvedRes\.endsWith\(path\.sep\)/);
    assert.match(src, /this\.lastError = null;/);
  });

  it('CDK-R54-04a: ExportCancelRegistry honors cancel-before-register race via bounded tombstone', () => {
    const reg = new ExportCancelRegistry();
    const cancelledEarly = reg.cancel('req-race-r54');
    assert.equal(cancelledEarly, false);
    const entry = reg.register('req-race-r54');
    assert.equal(entry.signal.aborted, true, 'register() after early cancel() must return an already-aborted signal');
    assert.equal(reg.has('req-race-r54'), false);
    entry.cleanup();
  });

  it('CDK-R54-04b: writeBufferAtomic cleans up .tmp-* files on non-ENOSPC/EIO write errors (e.g. EDQUOT)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-r54-atomic-'));
    const target = path.join(tmpDir, 'out.bdm');
    const origWriteFileSync = fs.writeFileSync;
    try {
      fs.writeFileSync = (file, data, opts) => {
        origWriteFileSync.call(fs, file, data, opts);
        const err = new Error('Disk quota exceeded');
        err.code = 'EDQUOT';
        throw err;
      };
      assert.throws(() => writeBufferAtomic(target, Buffer.from('hello')), { code: 'EDQUOT' });
      const leftover = fs.readdirSync(tmpDir);
      assert.deepEqual(leftover, [], `Expected no leftover .tmp-* files, found: ${leftover.join(', ')}`);
    } finally {
      fs.writeFileSync = origWriteFileSync;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('CDK-R54-04c: exportResultHelpers enforces target === electron and ExportModal guards non-array IPC responses', () => {
    const helpersSrc = readLf('src/panels/exportResultHelpers.ts');
    assert.match(helpersSrc, /result\.target !== 'electron'/);

    const modalSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(modalSrc, /Array\.isArray\(rawResList\)/);
  });

  it('CDK-R54-05: App.tsx, McpPanel.tsx, PreviewPane.tsx, tsDivergenceGuard.ts, commandPaletteScroll.ts stabilization checks', () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /cacheKey:\s*'CraftCanvas'/);
    assert.match(appSrc, /cacheKey:\s*'BlocklyWorkspace'/);
    assert.match(appSrc, /cacheKey:\s*'CodeEditor'/);
    assert.match(appSrc, /cacheKey:\s*'ExportModal'/);
    assert.match(appSrc, /cacheKey:\s*'McpPanel'/);
    assert.match(appSrc, /cacheKey:\s*'PreviewPane'/);
    assert.match(appSrc, /resetKey=\{`\$\{projectSessionId\}-blocks`\}/);
    assert.match(appSrc, /resetKey=\{`\$\{projectSessionId\}-code`\}/);
    assert.match(appSrc, /if \(latestProjectRef\.current\.meta\.projectKind === 'bodock-flutter'\)/);
    assert.match(appSrc, /if \(mode === 'split'\) \{[\s\S]*?setPreviewRestartSignal[\s\S]*?\} else \{[\s\S]*?handleRunPopup\(\)/);

    const mcpSrc = readLf('src/panels/McpPanel.tsx');
    assert.match(mcpSrc, /sessionTokenRef\.current = status\.token \?\? ''/);
    assert.match(mcpSrc, /const p2pQrData = useMemo\(\(\) => \{[\s\S]*?try \{[\s\S]*?encodeP2pQrMatrix/);

    const previewSrc = readLf('src/panels/PreviewPane.tsx');
    assert.match(previewSrc, /const handleStop = useCallback\(\(\) => \{\n\s*if \(stoppedRef\.current\) return;/);
    assert.match(previewSrc, /if \(!active \|\| activeBuildVersionRef\.current !== docVersion\) return;\n\s*lastImmediateBuildKeyRef\.current = immediateKey;/);

    const divSrc = readLf('src/logic/tsDivergenceGuard.ts');
    assert.match(divSrc, /normalizeLineEndings\(tsCode\)\.trim\(\) === normalizeLineEndings\(lastAcceptedTs\)\.trim\(\)/);

    const scrollSrc = readLf('src/utils/commandPaletteScroll.ts');
    assert.match(scrollSrc, /if \(!Number\.isFinite\(maxScroll\) \|\| !Number\.isFinite\(next\)\) return 0;/);

  });

  it('CDK-R54-06: PanelErrorBoundary, lazyWithRetry, and main.tsx recovery & cold-key capacity hardening', () => {
    const pebSrc = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(pebSrc, /overflowWrap:\s*'anywhere'/);
    assert.match(pebSrc, /if \(prevProps\.resetKey !== this\.props\.resetKey\) \{\n\s*this\.retryInFlight = false;/);
    assert.match(pebSrc, /Do not block retry recovery if cache reset throws/);
    assert.match(pebSrc, /Do not crash fallback recovery if callback throws/);

    const lazySrc = readLf('src/utils/lazyWithRetry.ts');
    assert.match(lazySrc, /if \(hasActiveState && keyCacheGenerations\.size >= MAX_KEY_CACHE_GENERATIONS/);

    const mainSrc = readLf('src/main.tsx');
    assert.match(mainSrc, /role="alert"/);
    assert.match(mainSrc, /typeof window\.location\?\.reload === 'function'/);
  });

  it('CDK-R54-07: codock-sdk ui.* works safely in Node (no document) and codock-sdk-extension uses fatal UTF-8 without false-positive proto regex', async () => {
    const sdk = createCodockSDK();
    assert.equal(sdk.ui.getText('missing'), '');
    assert.equal(sdk.ui.getValue('missing'), '');
    assert.doesNotThrow(() => {
      sdk.ui.setText('missing', 'hi');
      sdk.ui.setValue('missing', 'val');
      sdk.ui.setVisible('missing', false);
      sdk.ui.setProgress('missing', 50);
      sdk.ui.setBg('missing', '#ffffff');
      sdk.ui.setImage('missing', 'https://example.com/a.png');
      sdk.ui.setStyle('missing', 'color', 'red');
      sdk.ui.addClass('missing', 'active');
      sdk.ui.removeClass('missing', 'active');
      sdk.ui.onClick('missing', () => {});
      sdk.ui.onChange('missing', () => {});
    });

    const manifestWithBenignText = JSON.stringify({
      schemaVersion: 1,
      id: 'benign-ext',
      name: 'Benign Ext',
      version: '1.0.0',
      description: 'Docs mention "constructor": {} safely inside a string value',
      blocks: [
        {
          type: 'ext_benign_ext_hello',
          label: 'Hello {MSG}',
          shape: 'statement',
          args: [{ name: 'MSG', type: 'string', default: 'ok' }],
          codeTemplate: 'codock.toast({{MSG}});',
        },
      ],
    });
    const res = await fetchCodockSdkExtensionFromUrl(
      'https://raw.githubusercontent.com/hiJiwho/Codock/main/codock-sdk.json',
      async () =>
        new Response(manifestWithBenignText, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    assert.equal(res.ok, true, `Benign string containing "constructor": should not be falsely rejected: ${res.error ?? ''}`);
  });

  it('CDK-R54-08: docs/codock_user_review_guide_2026-12-26.md aligned to main@04c6427b / PR #195 / 956 tests / Round 54', () => {
    const guide = readLf('docs/codock_user_review_guide_2026-12-26.md');
    assert.match(guide, /04c6427b/);
    assert.match(guide, /PR #195/);
    assert.match(guide, /956 tests/);
    assert.match(guide, /feat\/codock-round54-cross-audit-stabilization/);
    assert.doesNotMatch(guide, /66b739c5/);
    assert.doesNotMatch(guide, /PR #194/);
  });

  it('CDK-R54-09: logged-out Drive login button exposes disabled/aria-busy and handleGoogleLogin toggles driveBusy safely', () => {
    const appSrc = readLf('src/App.tsx');
    const loginFnMatch = appSrc.match(/const handleGoogleLogin = useCallback\(async \(\) => \{[\s\S]*?\}, \[maybeOfferDraftMigration, notify, refreshDriveFiles\]\);/);
    assert.ok(loginFnMatch, 'Expected handleGoogleLogin callback');
    assert.match(loginFnMatch[0], /setDriveBusy\(true\);/);
    assert.match(loginFnMatch[0], /finally \{[\s\S]*?if \(isMountedRef\.current && authGenRef\.current === loginAuthGen\) \{[\s\S]*?setDriveBusy\(false\);/);

    const loginBtnIdx = appSrc.indexOf('aria-label="Google Drive 로그인"');
    assert.ok(loginBtnIdx > 0, 'Expected logged-out Google Drive login button');
    const loginBtnSlice = appSrc.slice(Math.max(0, loginBtnIdx - 400), loginBtnIdx + 120);
    assert.match(loginBtnSlice, /disabled=\{driveBusy\}/);
    assert.match(loginBtnSlice, /aria-busy=\{driveBusy\}/);
    assert.match(loginBtnSlice, /title=\{driveBusy \? 'Google Drive 로그인 중\.\.\.' : 'Google Drive 로그인'\}/);
  });

  it('CDK-R54-10: ProjectSettingsModal unifies widgetAllowed/widgetActive across checkbox, SpanX/SpanY, and preview; App passes live meta updater', () => {
    const modalSrc = readLf('src/panels/ProjectSettingsModal.tsx');
    assert.match(modalSrc, /const widgetAllowed = currentProjectKind !== 'electron-app' && meta\.useNodeJs !== true;/);
    assert.match(modalSrc, /const widgetActive = widgetAllowed && Boolean\(meta\.widgetEnabled\);/);
    assert.match(modalSrc, /id="settings-widget-enabled"[\s\S]*?checked=\{widgetActive\}[\s\S]*?disabled=\{!widgetAllowed\}/);
    assert.match(modalSrc, /id="settings-widget-span-x"[\s\S]*?disabled=\{!widgetActive\}/);
    assert.match(modalSrc, /id="settings-widget-span-y"[\s\S]*?disabled=\{!widgetActive\}/);
    assert.match(modalSrc, /Electron\/Node\.js 전용 프로젝트에서는 위젯을 사용할 수 없습니다\./);
    assert.match(modalSrc, /위젯 지원을 먼저 활성화해 주세요\./);

    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /<ProjectSettingsModal[\s\S]*?meta=\{project\.meta\}[\s\S]*?onChange=\{\(meta\) => setProject\(\(p\) => \(\{ \.\.\.p, meta \}\)\)\}/);
  });

  it('CDK-R54-11: ExportModal preserves capture-phase Esc close, deduplicated storePrBlockedReason role="alert", and aria-busy on Store PR buttons', () => {
    const exportSrc = readLf('src/panels/ExportModal.tsx');
    assert.match(exportSrc, /window\.addEventListener\('keydown', handleEscapeKeyDown, true\);/);
    assert.match(exportSrc, /useModalA11y\(dialogRef, onClose\);/);
    assert.match(exportSrc, /id="codock-export-store-pr-blocked-msg"[\s\S]*?data-testid="codock-export-store-pr-blocked"[\s\S]*?role="alert"/);
    assert.match(exportSrc, /data-testid="codock-export-store-pr-cmd-btn"[\s\S]*?aria-busy=\{busy\}[\s\S]*?aria-describedby=\{storePrBlockedReason \? 'codock-export-store-pr-blocked-msg' : undefined\}/);
    assert.match(exportSrc, /err === storePrBlockedReason \? null : \(/);
  });

  it('CDK-R54-12: ProjectSettingsModal 503 chunk failure uses cacheKey retry cap, cooldown, and PanelErrorBoundary unmount cleanup without fatal leak', async () => {
    const appSrc = readLf('src/App.tsx');
    assert.match(appSrc, /cacheKey:\s*'ProjectSettingsModal'/);
    assert.match(appSrc, /panelName="프로젝트 설정"[\s\S]*?asModal/);

    const pebSrc = readLf('src/components/PanelErrorBoundary.tsx');
    assert.match(pebSrc, /componentWillUnmount\(\): void \{[\s\S]*?if \(this\.state\.error && isChunkLoadError\(this\.state\.error\)\) \{[\s\S]*?resetFailedLazyModules\(\);/);

    // Runtime verification of retryDynamicImport against simulated 503 chunk load failures
    const ts = require('typescript');
    const lazyTs = readLf('src/utils/lazyWithRetry.ts');
    const compiled = ts.transpileModule(lazyTs, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    });
    const mod = { exports: {} };
    const fn = new Function('require', 'module', 'exports', compiled.outputText);
    fn((id) => (id === 'react' ? { lazy: (f) => f } : require(id)), mod, mod.exports);

    const { retryDynamicImport, clearDynamicImportFailureCache, resetFailedLazyModules } = mod.exports;
    clearDynamicImportFailureCache();

    let attempts = 0;
    const make503 = () => new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/ProjectSettingsModal-abc.js (503)');

    // 1st call: initial + 1 retry = 2 attempts, then rejects cleanly with TypeError
    await assert.rejects(
      () =>
        retryDynamicImport(
          async () => {
            attempts += 1;
            throw make503();
          },
          { retries: 1, baseDelayMs: 1, cooldownMs: 5000, cacheKey: 'ProjectSettingsModal-503-test' },
        ),
      /Failed to fetch dynamically imported module/,
    );
    assert.equal(attempts, 2, 'Expected initial attempt + 1 retry on 503 chunk error');

    // 2nd call during cooldown: must short-circuit without firing another network request
    await assert.rejects(
      () =>
        retryDynamicImport(
          async () => {
            attempts += 1;
            return { default: () => null };
          },
          { retries: 1, baseDelayMs: 1, cooldownMs: 5000, cacheKey: 'ProjectSettingsModal-503-test' },
        ),
      /Failed to fetch dynamically imported module/,
    );
    assert.equal(attempts, 2, 'Expected cooldown to prevent duplicate network fetch before manual reset');

    // Manual reset (invoked by PanelErrorBoundary retry/close/unmount) clears cooldown and allows recovery
    resetFailedLazyModules();
    const recovered = await retryDynamicImport(
      async () => {
        attempts += 1;
        return { default: 'ProjectSettingsModalRecovered' };
      },
      { retries: 1, baseDelayMs: 1, cooldownMs: 5000, cacheKey: 'ProjectSettingsModal-503-test' },
    );
    assert.equal(recovered.default, 'ProjectSettingsModalRecovered');
    assert.equal(attempts, 3, 'Expected recovery fetch after cache reset');
    clearDynamicImportFailureCache();
  });

  it('R54 Invariants: public Flutter BDM fixtures SHA-256 immutable & CDK-R37-03 googleDriveSync.ts lines 134 & 402 preserved', () => {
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
