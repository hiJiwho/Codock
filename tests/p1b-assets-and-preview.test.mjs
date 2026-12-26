import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import JSZip from 'jszip';
import {
  ASSET_MAX_FILE_BYTES,
  ASSET_RECOMMENDED_TOTAL_BYTES,
  BUILTIN_CODOCK_ASSETS,
  encodeSvgDataUri,
  inlineAssetDataUris,
  getAssetUsageSummary,
  makeAssetRef,
  validateAssetFile,
  resolveAssetSrc,
  synthesizeWavDataUri,
} from '../dist-electron/sdk/asset-utils.js';
import {
  PREVIEW_SCENARIOS,
  getPreviewScenarioById,
} from '../dist-electron/sdk/preview-scenarios.js';
import {
  assembleLivePreviewHtml,
  buildWebBdmIndexHtml,
  renderNodeToHtml,
  parseCraftTree,
} from '../dist-electron/sdk/ir-core.js';
import { buildLivePreviewHtml } from '../dist-electron/electron/exporters/irTranspiler.js';
import { buildLivePreviewHtmlAsync } from '../dist-electron/sdk/ts-transpiler-browser.js';
import { exportWebBdm } from '../dist-electron/electron/exporters/webBdmExporter.js';
import { buildBrowserWebBdmPackage } from '../dist-electron/sdk/web-bdm-browser.js';
import {
  loadProjectFromDir,
  saveProjectToDir,
} from '../dist-electron/electron/mcp/mcpServer.js';

const ROOT = process.cwd();

function runPreviewShimInVm(previewHtml, { onMessage, sandboxedStorage = false, localStorageOverride } = {}) {
  const scripts = [...previewHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 1, 'Expected runtime script in preview HTML');
  const runtimeScript = scripts.find((m) => m[1].includes('const codock ='))?.[1];
  assert.ok(runtimeScript, 'Expected codock runtime shim script');

  const messages = [];
  let domContentLoadedHandler = null;
  const listeners = new Map();
  const mockWindow = {
    addEventListener(evt, fn) {
      if (evt === 'DOMContentLoaded') domContentLoadedHandler = fn;
      if (!listeners.has(evt)) listeners.set(evt, []);
      listeners.get(evt).push(fn);
    },
    parent: {
      postMessage(data) {
        messages.push(data);
        onMessage?.(data);
      },
    },
    alert() {},
    open() {},
    dispatchEvent() {},
    __dispatch(evt, payload) {
      for (const fn of listeners.get(evt) || []) fn(payload);
    },
  };

  const sandbox = {
    window: mockWindow,
    document: {
      getElementById: () => null,
      createElement: () => ({ style: {} }),
      body: { appendChild: () => {} },
    },
    navigator: {},
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout,
    clearTimeout,
    Date,
    JSON,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    Math,
    Object,
  };

  if (sandboxedStorage) {
    const throwSandboxedStorageError = () => {
      const err = new Error(
        "Failed to read the 'localStorage' property from 'Window': The document is sandboxed and lacks the 'allow-same-origin' flag."
      );
      err.name = 'SecurityError';
      throw err;
    };
    Object.defineProperty(mockWindow, 'localStorage', {
      configurable: true,
      enumerable: true,
      get: throwSandboxedStorageError,
    });
    Object.defineProperty(sandbox, 'localStorage', {
      configurable: true,
      enumerable: true,
      get: throwSandboxedStorageError,
    });
  } else {
    sandbox.localStorage = localStorageOverride ?? {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
      keys: [],
    };
  }

  vm.runInNewContext(runtimeScript, sandbox);
  return { mockWindow, messages, domContentLoadedHandler };
}

describe('P1b Version Guard', () => {
  it('keeps package.json version at 0.9.8', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '0.9.8');
  });
});

describe('CDX-8: Asset Studio (upload validation, presets, data URI inlining)', () => {
  it('enforces supported formats, 512KB per-file limit, and 2MB total warning threshold', () => {
    assert.equal(ASSET_MAX_FILE_BYTES, 512 * 1024);
    assert.equal(ASSET_RECOMMENDED_TOTAL_BYTES, 2 * 1024 * 1024);

    assert.equal(validateAssetFile({ name: 'icon.svg', mimeType: 'image/svg+xml', sizeBytes: 1024 }).ok, true);
    assert.equal(validateAssetFile({ name: 'photo.png', mimeType: 'image/png', sizeBytes: 512 * 1024 }).ok, true);
    assert.equal(validateAssetFile({ name: 'chime.wav', mimeType: 'audio/wav', sizeBytes: 12000 }).ok, true);
    assert.equal(validateAssetFile({ name: 'bgm.mp3', mimeType: 'audio/mpeg', sizeBytes: 50000 }).ok, true);

    const badExt = validateAssetFile({ name: 'malware.exe', mimeType: 'application/octet-stream', sizeBytes: 100 });
    assert.equal(badExt.ok, false);
    assert.match(badExt.error, /지원하지 않는 파일 형식/);

    const oversized = validateAssetFile({ name: 'huge.png', mimeType: 'image/png', sizeBytes: 512 * 1024 + 1 });
    assert.equal(oversized.ok, false);
    assert.match(oversized.error, /512\.0 KB/);

    const nearLimit = [
      {
        id: 'a1',
        name: 'big.png',
        kind: 'image',
        mimeType: 'image/png',
        dataUri: 'data:image/png;base64,AA==',
        sizeBytes: 1900 * 1024,
        createdAt: 0,
      },
    ];
    const warnsWhenOver2Mb = validateAssetFile({
      name: 'more.png',
      mimeType: 'image/png',
      sizeBytes: 300 * 1024,
      existingAssets: nearLimit,
    });
    assert.equal(warnsWhenOver2Mb.ok, true);
    assert.match(warnsWhenOver2Mb.warning || '', /2\.00 MB/);

    const summary = getAssetUsageSummary([
      ...nearLimit,
      { ...nearLimit[0], id: 'a2', sizeBytes: 300 * 1024 },
    ]);
    assert.equal(summary.exceedsRecommendedTotal, true);
    assert.ok(summary.warnings.some((w) => w.includes('2.00 MB')));
  });

  it('provides built-in classroom icons (SVG), synthesized tones (valid RIFF/WAVE), and chalkboard/grid backgrounds', () => {
    const images = BUILTIN_CODOCK_ASSETS.filter((a) => a.kind === 'image');
    const audios = BUILTIN_CODOCK_ASSETS.filter((a) => a.kind === 'audio');
    const backgrounds = BUILTIN_CODOCK_ASSETS.filter((a) => a.kind === 'background');

    assert.ok(images.length >= 4, 'Expected built-in classroom SVG icons');
    assert.ok(audios.length >= 3, 'Expected built-in synthesized WAV tones');
    assert.ok(backgrounds.length >= 3, 'Expected built-in chalkboard/grid SVG backgrounds');

    for (const img of [...images, ...backgrounds]) {
      assert.match(img.dataUri, /^data:image\/svg\+xml;base64,/);
      assert.ok(img.sizeBytes <= ASSET_MAX_FILE_BYTES);
    }

    for (const sfx of audios) {
      assert.match(sfx.dataUri, /^data:audio\/wav;base64,/);
      const raw = Buffer.from(sfx.dataUri.split(',')[1], 'base64');
      assert.equal(raw.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.equal(raw.subarray(8, 12).toString('ascii'), 'WAVE');
      assert.ok(raw.length > 44);
    }

    assert.ok(backgrounds.some((b) => b.name.includes('칠판')));
    assert.ok(backgrounds.some((b) => b.name.includes('모눈')));

    const synth = synthesizeWavDataUri([{ freq: 440, durationSec: 0.1 }]);
    assert.match(synth, /^data:audio\/wav;base64,/);
  });

  it('inlines img src, audio src, CSS url(), and asset:<id> references as data URIs in HTML & .web.BDM export', async () => {
    const icon = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-icon-book');
    const bg = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-bg-chalkboard-green');
    const sfx = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-sfx-chime');
    assert.ok(icon && bg && sfx);

    assert.equal(resolveAssetSrc(`asset:${icon.id}`, [icon]), icon.dataUri);
    assert.equal(resolveAssetSrc(`./assets/${icon.name}`, [icon]), icon.dataUri);

    const sampleHtml = `
      <style>.hero { background-image: url('./assets/${bg.name}'); }</style>
      <img src="asset:${icon.id}" alt="book" />
      <img src="./assets/${icon.name}" alt="book2" />
      <audio src="asset:${sfx.id}"></audio>
    `;
    const inlined = inlineAssetDataUris(sampleHtml, [icon, bg, sfx]);
    assert.equal(inlined.includes(`asset:${icon.id}`), false);
    assert.equal(inlined.includes(`asset:${sfx.id}`), false);
    assert.equal(inlined.includes(`./assets/${bg.name}`), false);
    assert.ok(inlined.includes(icon.dataUri));
    assert.ok(inlined.includes(bg.dataUri));
    assert.ok(inlined.includes(sfx.dataUri));

    const indexHtml = buildWebBdmIndexHtml({
      name: '에셋 테스트',
      bundleHtml: `<!doctype html><html><head><link rel="stylesheet" href="./styles.css" /></head><body><img src="asset:${icon.id}" /><script src="./app.js"></script></body></html>`,
      finalCss: `.cd-page { background-image: url(asset:${bg.id}); }`,
      js: 'console.log("ok");',
      assets: [icon, bg],
    });
    assert.ok(indexHtml.includes(icon.dataUri));
    assert.ok(indexHtml.includes(bg.dataUri));
    assert.equal(indexHtml.includes(`asset:${icon.id}`), false);
    assert.equal(indexHtml.includes(`asset:${bg.id}`), false);

    // End-to-end exportWebBdm check
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-p1b-export-'));
    try {
      const uiJson = JSON.stringify({
        ROOT: {
          type: { resolvedName: 'PageContainer' },
          props: { background: '#0A0D14', backgroundImage: `asset:${bg.id}`, padding: 16, gap: 10 },
          nodes: ['img1', 'btn1'],
        },
        img1: {
          type: { resolvedName: 'CodockImage' },
          props: { compId: 'img_1', src: `asset:${icon.id}`, alt: 'book', height: 120, radius: 10 },
          nodes: [],
        },
        btn1: {
          type: { resolvedName: 'CodockButton' },
          props: { compId: 'btn_1', label: '확인', backgroundImage: `asset:${bg.id}` },
          nodes: [],
        },
      });
      const res = await exportWebBdm(
        {
          meta: {
            id: 'asset-demo',
            name: '에셋 데모',
            version: '1.0.0',
            author: 'tester',
            description: '에셋 인라인 검증 모듈',
            category: 'classroom',
            widgetEnabled: false,
            defaultSpanX: 2,
            defaultSpanY: 2,
          },
          uiJson,
          tsCode: "codock.toast('ready', 'info');",
          assets: [icon, bg, sfx],
        },
        tmpDir
      );
      assert.equal(res.ok, true, res.message);
      const buf = fs.readFileSync(res.outputPath);
      const zip = await JSZip.loadAsync(buf);
      const exportedIndex = await zip.file('index.html').async('string');
      assert.ok(exportedIndex.includes(icon.dataUri), 'img src must be inlined as data URI in index.html');
      assert.ok(exportedIndex.includes(bg.dataUri), 'button/page backgroundImage must be inlined as data URI');
      assert.equal(exportedIndex.includes(`asset:${icon.id}`), false);
      assert.equal(exportedIndex.includes(`asset:${bg.id}`), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('renders backgroundImage CSS on CodockButton, CardBox, and PageContainer', () => {
    const html = renderNodeToHtml(
      parseCraftTree(
        JSON.stringify({
          ROOT: {
            type: { resolvedName: 'PageContainer' },
            props: { backgroundImage: 'asset:bg1' },
            nodes: ['btn1'],
          },
          btn1: {
            type: { resolvedName: 'CodockButton' },
            props: { compId: 'btn_1', label: '배경 버튼', backgroundImage: 'asset:img1' },
            nodes: [],
          },
        })
      ),
      'ROOT'
    );
    assert.match(html, /background-image:url\('asset:bg1'\)/);
    assert.match(html, /background-image:url\('asset:img1'\)/);
  });

  it('wires Asset Studio tab/panel, audio preview, apply controls, and size limit UI', () => {
    const panelSrc = fs.readFileSync(path.join(ROOT, 'src/panels/AssetStudioPanel.tsx'), 'utf8');
    const craftSrc = fs.readFileSync(path.join(ROOT, 'src/builder/CraftCanvas.tsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

    assert.match(panelSrc, /data-testid="codock-asset-panel"/);
    assert.match(panelSrc, /data-testid="codock-asset-file-input"/);
    assert.match(panelSrc, /data-testid="codock-asset-presets"/);
    assert.match(panelSrc, /data-testid="codock-asset-size-warning"/);
    assert.match(panelSrc, /new Audio\(asset\.dataUri\)/);
    assert.match(panelSrc, /Image 적용/);
    assert.match(panelSrc, /버튼 배경/);
    assert.match(panelSrc, /미리듣기/);

    assert.match(craftSrc, /data-testid="codock-assets-tab"/);
    assert.match(craftSrc, /<span>에셋<\/span>/);
    assert.match(craftSrc, /<AssetStudioPanel/);
    assert.match(craftSrc, /CodockAssetsContext\.Provider/);

    assert.match(appSrc, /data-testid="codock-activity-assets"/);
    assert.match(appSrc, /data-testid="codock-asset-drawer"/);
  });
});

describe('CDX-9: Docked Preview + Scenario Switcher + Execution Logs + F5/Shift+F5', () => {
  it('defines expected classroom preview scenarios', () => {
    const ids = PREVIEW_SCENARIOS.map((s) => s.id);
    assert.ok(ids.includes('meal-ok'));
    assert.ok(ids.includes('meal-empty'));
    assert.ok(ids.includes('meal-error'));
    assert.ok(ids.includes('no-school-profile'));
    assert.equal(getPreviewScenarioById('meal-empty').shortLabel, '급식 없음');
  });

  it('executes runtime scenarios accurately and emits structured SDK / toast / error logs', async () => {
    // 1. meal-ok
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-ok', name: 'OK', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-ok' },
        'window.__c = codock;'
      );
      const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      const meal = await mockWindow.__c.neis.getMeal({ offsetDays: 0 });
      assert.ok(meal.dishes.length > 0);
      const profile = await mockWindow.__c.school.getProfile();
      assert.equal(profile.schoolName, '보독샘플고등학교');
      mockWindow.__c.toast('테스트 토스트', 'success');

      assert.ok(messages.some((m) => m.kind === 'sdk' && m.source === 'neis.getMeal'));
      assert.ok(messages.some((m) => m.kind === 'sdk' && m.source === 'school.getProfile'));
      assert.ok(messages.some((m) => m.kind === 'toast' && m.msg === '테스트 토스트'));
    }

    // 2. meal-empty
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-empty', name: 'Empty', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-empty' },
        'window.__c = codock;'
      );
      const { mockWindow, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      const meal = await mockWindow.__c.neis.getMeal({ offsetDays: 0 });
      assert.deepEqual(Array.from(meal.dishes), []);
      const todayDishes = await mockWindow.__c.neis.getTodayMeals();
      assert.deepEqual(Array.from(todayDishes), []);
    }

    // 3. meal-error
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-err', name: 'Err', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-error' },
        'window.__c = codock;'
      );
      const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      await assert.rejects(() => mockWindow.__c.neis.getMeal({ offsetDays: 0 }), /NEIS 급식 정보를 불러오지 못했습니다/);
      assert.ok(messages.some((m) => m.kind === 'error' && m.source === 'neis.getMeal'));
    }

    // 4. no-school-profile
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-noprof', name: 'NoProf', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'no-school-profile' },
        'window.__c = codock;'
      );
      const { mockWindow, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      const profile = await mockWindow.__c.school.getProfile();
      assert.equal(profile, null);
      const tt = await mockWindow.__c.timetable.getToday();
      assert.deepEqual(Array.from(tt.periods), []);
    }
  });

  it('supports runtime error logging and pause/resume control messages in preview shim', async () => {
    const html = assembleLivePreviewHtml(
      { id: 'sc-ctrl', name: 'Ctrl', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-ok' },
      'throw new Error("boom test error");'
    );
    const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(html);
    await domContentLoadedHandler();

    assert.ok(
      messages.some((m) => m.kind === 'error' && m.source === 'runtime' && m.msg.includes('boom test error')),
      'Expected structured runtime error log'
    );

    mockWindow.__dispatch('message', { data: { type: 'codock-preview-control', action: 'pause' } });
    mockWindow.__dispatch('message', { data: { type: 'codock-preview-control', action: 'resume' } });
    assert.ok(messages.some((m) => m.kind === 'system' && m.msg.includes('일시정지')));
    assert.ok(messages.some((m) => m.kind === 'system' && m.msg.includes('재개')));
  });

  it('docks PreviewPane in split view (⌘4) with controls, scenario switcher, log filters, and F5/Shift+F5', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    const previewSrc = fs.readFileSync(path.join(ROOT, 'src/panels/PreviewPane.tsx'), 'utf8');

    assert.match(appSrc, /data-testid="codock-split-docked"/);
    assert.match(appSrc, /<PreviewPane[\s\S]*?docked/);
    assert.match(appSrc, /e\.key === 'F5'/);
    assert.match(appSrc, /if \(e\.shiftKey\)[\s\S]*?setPreviewStopSignal/);
    assert.match(appSrc, /setPreviewRestartSignal/);

    assert.match(previewSrc, /sandbox="allow-scripts"/);
    assert.match(previewSrc, /srcDoc=\{srcDoc\}/);
    assert.match(previewSrc, /data-testid="codock-preview-controls"/);
    assert.match(previewSrc, /data-testid="codock-preview-restart"/);
    assert.match(previewSrc, /data-testid="codock-preview-toggle-pause"/);
    assert.match(previewSrc, /data-testid="codock-preview-stop"/);
    assert.match(previewSrc, /data-testid="codock-preview-scenario"/);
    assert.match(previewSrc, /data-testid="codock-execution-log"/);
    assert.match(previewSrc, /codock-log-filter-\$\{f\.id\}/);
    assert.match(previewSrc, /formatLogTime/);
  });

  it('falls back to in-memory Map when sandboxed iframe blocks localStorage (no unhandledrejection)', async () => {
    const html = assembleLivePreviewHtml(
      { id: 'sc-sandbox', name: 'Sandbox Storage', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-ok' },
      `
        window.__c = codock;
        async function initApp() {
          window.__initialNotice = await codock.storage.get('latest_notice');
        }
        window.__initPromise = initApp();
      `
    );

    const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(html, {
      sandboxedStorage: true,
    });

    await domContentLoadedHandler();
    await mockWindow.__initPromise;

    assert.equal(mockWindow.__initialNotice, null);

    // codock.storage get/set/remove/clear via in-memory Map fallback
    await mockWindow.__c.storage.set('latest_notice', '오늘 급식 돈까스');
    assert.equal(await mockWindow.__c.storage.get('latest_notice'), '오늘 급식 돈까스');

    await mockWindow.__c.storage.set('meta', { count: 2, tags: ['a', 'b'] });
    assert.deepEqual(
      JSON.parse(JSON.stringify(await mockWindow.__c.storage.get('meta'))),
      { count: 2, tags: ['a', 'b'] }
    );

    // codock.kv get/set/remove via in-memory Map fallback
    assert.equal(await mockWindow.__c.kv.get('theme'), null);
    await mockWindow.__c.kv.set('theme', 'dark');
    assert.equal(await mockWindow.__c.kv.get('theme'), 'dark');

    // remove single storage key
    await mockWindow.__c.storage.remove('latest_notice');
    assert.equal(await mockWindow.__c.storage.get('latest_notice'), null);
    assert.notEqual(await mockWindow.__c.storage.get('meta'), null);

    // clear() clears storage keys only, preserving kv keys
    await mockWindow.__c.storage.clear();
    assert.equal(await mockWindow.__c.storage.get('meta'), null);
    assert.equal(await mockWindow.__c.kv.get('theme'), 'dark');

    // kv.remove
    await mockWindow.__c.kv.remove('theme');
    assert.equal(await mockWindow.__c.kv.get('theme'), null);

    // Zero error logs (no unhandledrejection or runtime error)
    const errorLogs = messages.filter((m) => m.kind === 'error');
    assert.deepEqual(errorLogs, []);
  });

  it('gracefully falls back to in-memory Map if localStorage throws at runtime (e.g. QuotaExceededError)', async () => {
    let probeDone = false;
    const throwingStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: (k) => {
        if (k === '__codock_storage_probe__') {
          probeDone = true;
          return;
        }
        throw new Error('QuotaExceededError');
      },
      removeItem: (k) => {
        if (k === '__codock_storage_probe__') return;
        throw new Error('SecurityError');
      },
    };

    const html = assembleLivePreviewHtml(
      { id: 'sc-quota', name: 'Quota Fallback', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-ok' },
      'window.__c = codock;'
    );

    const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(html, {
      localStorageOverride: throwingStorage,
    });
    assert.equal(probeDone, true);

    await domContentLoadedHandler();
    await mockWindow.__c.storage.set('k', 'fallback-ok');
    assert.equal(await mockWindow.__c.storage.get('k'), 'fallback-ok');
    await mockWindow.__c.kv.set('kv1', 'v1');
    assert.equal(await mockWindow.__c.kv.get('kv1'), 'v1');

    const errorLogs = messages.filter((m) => m.kind === 'error');
    assert.deepEqual(errorLogs, []);
  });
});

describe('P1b Integration Selftest: ⌘3 Code Edit -> ⌘4 Docked Preview + Asset Studio', () => {
  it('1) preserves uploaded/preset SVG, PNG, and synthesized WAV assets & asset: refs across project save/restore round-trip', () => {
    const presetIcon = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-icon-book');
    const presetBg = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-bg-chalkboard-green');
    assert.ok(presetIcon && presetBg);

    // Uploaded SVG & PNG + synthesized WAV
    const uploadedSvgContent = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#22D3EE"/></svg>';
    const svgCheck = validateAssetFile({
      name: 'badge-custom.svg',
      mimeType: 'image/svg+xml',
      sizeBytes: Buffer.byteLength(uploadedSvgContent, 'utf8'),
    });
    assert.equal(svgCheck.ok, true);
    const uploadedSvg = {
      id: 'img-upload-svg',
      name: 'badge-custom.svg',
      kind: svgCheck.kind,
      mimeType: svgCheck.normalizedMime,
      dataUri: encodeSvgDataUri(uploadedSvgContent),
      sizeBytes: Buffer.byteLength(uploadedSvgContent, 'utf8'),
      createdAt: 1700000000001,
    };

    // 1x1 transparent PNG
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const pngBytes = Buffer.from(pngBase64, 'base64').length;
    const pngCheck = validateAssetFile({
      name: 'pixel.png',
      mimeType: 'image/png',
      sizeBytes: pngBytes,
      existingAssets: [presetIcon, presetBg, uploadedSvg],
    });
    assert.equal(pngCheck.ok, true);
    const uploadedPng = {
      id: 'img-upload-png',
      name: 'pixel.png',
      kind: pngCheck.kind,
      mimeType: pngCheck.normalizedMime,
      dataUri: `data:image/png;base64,${pngBase64}`,
      sizeBytes: pngBytes,
      createdAt: 1700000000002,
    };

    const synthWavUri = synthesizeWavDataUri([
      { freq: 523.25, durationSec: 0.08 },
      { freq: 659.25, durationSec: 0.1 },
    ]);
    const synthWav = {
      id: 'sfx-synth-bell',
      name: 'custom-bell.wav',
      kind: 'audio',
      mimeType: 'audio/wav',
      dataUri: synthWavUri,
      sizeBytes: Buffer.from(synthWavUri.split(',')[1], 'base64').length,
      createdAt: 1700000000003,
    };

    const assets = [presetIcon, presetBg, uploadedSvg, uploadedPng, synthWav];
    const uiJson = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        props: { background: '#0A0D14', backgroundImage: makeAssetRef(presetBg.id), padding: 20, gap: 12 },
        nodes: ['card1', 'img1', 'btn1'],
      },
      card1: {
        type: { resolvedName: 'CardBox' },
        props: { compId: 'card_1', title: '에셋 카드', backgroundImage: makeAssetRef(uploadedSvg.id) },
        nodes: [],
      },
      img1: {
        type: { resolvedName: 'CodockImage' },
        props: { compId: 'img_1', src: makeAssetRef(uploadedPng.id), alt: 'pixel', height: 120, radius: 8 },
        nodes: [],
      },
      btn1: {
        type: { resolvedName: 'CodockButton' },
        props: { compId: 'btn_1', label: '알림음 재생', backgroundImage: makeAssetRef(presetIcon.id) },
        nodes: [],
      },
    });

    const project = {
      meta: {
        id: 'p1b-roundtrip-demo',
        name: '에셋 왕복 테스트',
        version: '0.1.0.0',
        author: 'selftest',
        description: '에셋 저장/복원 검증',
        category: 'classroom',
        widgetEnabled: false,
        defaultSpanX: 2,
        defaultSpanY: 2,
      },
      uiJson,
      blocksXml: '',
      tsCode: "codock.toast('roundtrip', 'info');",
      dartCode: '',
      customHtml: '',
      customCss: `.hero-bg { background-image: url('${makeAssetRef(presetBg.id)}'); }`,
      assets,
    };

    // (a) Electron workspace directory save/load round-trip
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-p1b-roundtrip-'));
    try {
      saveProjectToDir(tmpDir, project);
      const restored = loadProjectFromDir(tmpDir);
      assert.equal(restored.assets?.length, assets.length);
      assert.deepEqual(restored.assets, assets);
      const tree = parseCraftTree(restored.uiJson);
      assert.equal(tree.ROOT.props.backgroundImage, `asset:${presetBg.id}`);
      assert.equal(tree.card1.props.backgroundImage, `asset:${uploadedSvg.id}`);
      assert.equal(tree.img1.props.src, `asset:${uploadedPng.id}`);
      assert.equal(tree.btn1.props.backgroundImage, `asset:${presetIcon.id}`);
      assert.equal(resolveAssetSrc(tree.ROOT.props.backgroundImage, restored.assets), presetBg.dataUri);
      assert.equal(resolveAssetSrc(tree.card1.props.backgroundImage, restored.assets), uploadedSvg.dataUri);
      assert.equal(resolveAssetSrc(tree.img1.props.src, restored.assets), uploadedPng.dataUri);
      assert.equal(resolveAssetSrc(tree.btn1.props.backgroundImage, restored.assets), presetIcon.dataUri);
      assert.equal(resolveAssetSrc(`asset:${synthWav.id}`, restored.assets), synthWav.dataUri);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // (b) Browser localStorage draft JSON round-trip
    const draftRestored = JSON.parse(JSON.stringify(project));
    assert.deepEqual(draftRestored.assets, assets);
    assert.equal(draftRestored.uiJson, uiJson);
    assert.equal(draftRestored.customCss, project.customCss);
  });

  it('2) inlines assets in desktop & browser .web.BDM exports (including widget) and reports 512KB/2MB size warnings', async () => {
    const icon = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-icon-book');
    const bg = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-bg-grid-paper');
    const sfx = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-sfx-success');
    assert.ok(icon && bg && sfx);

    const oversizedAsset = {
      id: 'oversized-banner',
      name: 'huge-banner.png',
      kind: 'image',
      mimeType: 'image/png',
      dataUri: 'data:image/png;base64,iVBORw0KGgo=',
      sizeBytes: ASSET_MAX_FILE_BYTES + 1024, // > 512 KB
      createdAt: 1700000000010,
    };
    const heavyAssets = [
      icon,
      bg,
      sfx,
      oversizedAsset,
      { ...oversizedAsset, id: 'heavy-2', name: 'heavy-2.png', sizeBytes: 900 * 1024 },
      { ...oversizedAsset, id: 'heavy-3', name: 'heavy-3.png', sizeBytes: 900 * 1024 },
    ];

    const uiJson = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        props: { background: '#0A0D14', backgroundImage: `asset:${bg.id}` },
        nodes: ['img1', 'btn1'],
      },
      img1: {
        type: { resolvedName: 'CodockImage' },
        props: { compId: 'img_1', src: `asset:${icon.id}`, alt: 'book' },
        nodes: [],
      },
      btn1: {
        type: { resolvedName: 'CodockButton' },
        props: { compId: 'btn_1', label: '확인', backgroundImage: `asset:${oversizedAsset.id}` },
        nodes: [],
      },
    });
    const widgetUiJson = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        props: { background: '#0A0D14', backgroundImage: `asset:${bg.id}` },
        nodes: ['wimg1'],
      },
      wimg1: {
        type: { resolvedName: 'CodockImage' },
        props: { compId: 'w_img', src: `asset:${icon.id}`, alt: 'widget-book' },
        nodes: [],
      },
    });

    const projectInput = {
      meta: {
        id: 'p1b-export-warn',
        name: '에셋 내보내기 경고 검증',
        version: '1.0.0',
        author: 'selftest',
        description: '에셋 인라인 + 512KB/2MB 경고 검증',
        category: 'classroom',
        projectKind: 'bodock-web',
        widgetEnabled: true,
        defaultSpanX: 2,
        defaultSpanY: 2,
      },
      uiJson,
      widgetUiJson,
      customCss: `.sfx-banner { background-image: url('asset:${bg.id}'); }`,
      tsCode: "codock.toast('export ok', 'success');",
      assets: heavyAssets,
    };

    // Desktop exporter
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-p1b-warn-'));
    try {
      const desktopRes = await exportWebBdm(projectInput, tmpDir);
      assert.equal(desktopRes.ok, true, desktopRes.message);
      assert.ok(desktopRes.warnings.some((w) => w.includes('512.0 KB') && w.includes('huge-banner.png')));
      assert.ok(desktopRes.warnings.some((w) => w.includes('2.00 MB')));

      const desktopZip = await JSZip.loadAsync(fs.readFileSync(desktopRes.outputPath));
      const desktopIndex = await desktopZip.file('index.html').async('string');
      const desktopWidget = await desktopZip.file('widget.html').async('string');
      assert.ok(desktopIndex.includes(icon.dataUri));
      assert.ok(desktopIndex.includes(bg.dataUri));
      assert.ok(desktopIndex.includes(oversizedAsset.dataUri));
      assert.equal(desktopIndex.includes(`asset:${icon.id}`), false);
      assert.equal(desktopIndex.includes(`asset:${bg.id}`), false);
      assert.ok(desktopWidget.includes(icon.dataUri));
      assert.ok(desktopWidget.includes(bg.dataUri));
      assert.equal(desktopWidget.includes(`asset:${icon.id}`), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Browser exporter parity
    const browserRes = await buildBrowserWebBdmPackage(projectInput);
    assert.equal(browserRes.ok, true);
    assert.ok(browserRes.warnings.some((w) => w.includes('512.0 KB')));
    assert.ok(browserRes.warnings.some((w) => w.includes('2.00 MB')));
    const browserIndex = await browserRes.zip.file('index.html').async('string');
    const browserWidget = await browserRes.zip.file('widget.html').async('string');
    assert.ok(browserIndex.includes(icon.dataUri));
    assert.ok(browserIndex.includes(bg.dataUri));
    assert.equal(browserIndex.includes(`asset:${icon.id}`), false);
    assert.ok(browserWidget.includes(icon.dataUri));
  });

  it('3) reflects latest ⌘3 edits (app.ts, index.html fragment & full-doc, styles.css with $&, ui.json) in ⌘4 preview build pipeline', async () => {
    const icon = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-icon-bell');
    assert.ok(icon);

    // Step A: initial ui.json + app.ts
    const uiV1 = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        props: { background: '#0A0D14' },
        nodes: ['t1'],
      },
      t1: {
        type: { resolvedName: 'CodockText' },
        props: { compId: 'txt_title', text: '초기 제목 v1' },
        nodes: [],
      },
    });
    const tsV1 = `
      const label: string = 'v1-run';
      window.__ver = label;
      codock.toast(label, 'info');
    `;
    const htmlV1 = await buildLivePreviewHtmlAsync({
      id: 'p1b-code-sync',
      name: '코드 동기화',
      projectKind: 'bodock-web',
      uiJson: uiV1,
      tsCode: tsV1,
      assets: [icon],
      previewScenario: 'meal-ok',
    });
    assert.ok(htmlV1.includes('초기 제목 v1'));
    {
      const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(htmlV1);
      await domContentLoadedHandler();
      assert.equal(mockWindow.__ver, 'v1-run');
      assert.ok(messages.some((m) => m.kind === 'toast' && m.msg === 'v1-run'));
    }

    // Step B: edit ui.json + app.ts + styles.css (including $& special replacement token)
    const uiV2 = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        props: { background: '#111827' },
        nodes: ['t1'],
      },
      t1: {
        type: { resolvedName: 'CodockText' },
        props: { compId: 'txt_title', text: '수정된 제목 v2' },
        nodes: [],
      },
    });
    const tsV2 = `
      const label: string = 'v2-restarted';
      window.__ver = label;
      codock.toast(label, 'success');
    `;
    const customCss = `.custom-card::after { content: "$&"; background-image: url('asset:${icon.id}'); }`;

    const htmlV2Async = await buildLivePreviewHtmlAsync({
      id: 'p1b-code-sync',
      name: '코드 동기화',
      projectKind: 'bodock-web',
      uiJson: uiV2,
      tsCode: tsV2,
      customCss,
      assets: [icon],
      previewScenario: 'meal-ok',
    });
    const htmlV2Sync = buildLivePreviewHtml({
      id: 'p1b-code-sync',
      name: '코드 동기화',
      projectKind: 'bodock-web',
      uiJson: uiV2,
      tsCode: tsV2,
      customCss,
      assets: [icon],
      previewScenario: 'meal-ok',
    });
    assert.equal(htmlV2Async, htmlV2Sync, 'Async browser preview builder and sync builder must match');
    assert.ok(htmlV2Async.includes('수정된 제목 v2'));
    assert.equal(htmlV2Async.includes('초기 제목 v1'), false);
    assert.ok(htmlV2Async.includes('data-codock-custom-css'));
    assert.ok(htmlV2Async.includes('content: "$&"'), '$& in customCss must not corrupt </head>');
    assert.ok(htmlV2Async.includes(icon.dataUri), 'asset: ref in customCss must be inlined');
    assert.equal(htmlV2Async.includes(`asset:${icon.id}`), false);
    {
      const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(htmlV2Async);
      await domContentLoadedHandler();
      assert.equal(mockWindow.__ver, 'v2-restarted');
      assert.ok(messages.some((m) => m.kind === 'toast' && m.msg === 'v2-restarted'));
    }

    // Step C: edit index.html (fragment) -> replaces uiJson body, keeps runtime & inlines assets
    const htmlFrag = await buildLivePreviewHtmlAsync({
      id: 'p1b-code-sync',
      name: '코드 동기화',
      projectKind: 'bodock-web',
      uiJson: uiV2,
      tsCode: tsV2,
      customHtml: `<main id="custom_frag"><img src="asset:${icon.id}" /><span>커스텀 프래그먼트</span></main>`,
      customCss,
      assets: [icon],
      previewScenario: 'meal-ok',
    });
    assert.ok(htmlFrag.includes('커스텀 프래그먼트'));
    assert.equal(htmlFrag.includes('수정된 제목 v2'), false);
    assert.ok(htmlFrag.includes(icon.dataUri));
    assert.equal(htmlFrag.includes(`asset:${icon.id}`), false);
    assert.ok(htmlFrag.includes('id="codock-app-titlebar"'));
    {
      const { mockWindow, domContentLoadedHandler } = runPreviewShimInVm(htmlFrag);
      await domContentLoadedHandler();
      assert.equal(mockWindow.__ver, 'v2-restarted');
    }

    // Step D: edit index.html (full HTML document) -> no nested <html>, keeps runtime, customCss & inlines assets
    const fullDoc = `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>Full</title></head><body><section id="full_doc_root"><img src="asset:${icon.id}" /></section></body></html>`;
    const htmlFull = await buildLivePreviewHtmlAsync({
      id: 'p1b-code-sync',
      name: '코드 동기화',
      projectKind: 'bodock-web',
      uiJson: uiV2,
      tsCode: tsV2,
      customHtml: fullDoc,
      customCss,
      assets: [icon],
      previewScenario: 'meal-ok',
    });
    assert.equal((htmlFull.match(/<html\b/gi) || []).length, 1, 'Full-document customHtml must not produce nested <html>');
    assert.ok(htmlFull.includes('id="full_doc_root"'));
    assert.ok(htmlFull.includes('id="__codock_toast"'));
    assert.ok(htmlFull.includes('id="codock-app-titlebar"'));
    assert.ok(htmlFull.includes(icon.dataUri));
    assert.equal(htmlFull.includes(`asset:${icon.id}`), false);
    {
      const { mockWindow, domContentLoadedHandler } = runPreviewShimInVm(htmlFull);
      await domContentLoadedHandler();
      assert.equal(mockWindow.__ver, 'v2-restarted');
    }
  });

  it('4) runs assets + codock.storage.get/set flow inside sandboxed iframe (localStorage SecurityError) with zero unhandledrejection (PR #31 regression)', async () => {
    const icon = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-icon-star');
    const bg = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-bg-chalkboard-dark');
    const sfx = BUILTIN_CODOCK_ASSETS.find((a) => a.id === 'preset-sfx-chime');
    assert.ok(icon && bg && sfx);

    const uiJson = JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        props: { background: '#0A0D14', backgroundImage: `asset:${bg.id}` },
        nodes: ['img1', 'txt1'],
      },
      img1: {
        type: { resolvedName: 'CodockImage' },
        props: { compId: 'img_star', src: `asset:${icon.id}`, alt: 'star' },
        nodes: [],
      },
      txt1: {
        type: { resolvedName: 'CodockText' },
        props: { compId: 'txt_status', text: '대기 중' },
        nodes: [],
      },
    });

    const html = await buildLivePreviewHtmlAsync({
      id: 'p1b-sandbox-assets',
      name: '샌드박스 에셋+스토리지',
      projectKind: 'bodock-web',
      uiJson,
      customHtml: `<div style="background-image:url('asset:${bg.id}')"><img src="asset:${icon.id}" /><audio src="asset:${sfx.id}"></audio><p id="txt_status">대기 중</p></div>`,
      tsCode: `
        window.__c = codock;
        async function boot(): Promise<void> {
          const prev = await codock.storage.get('notice_key');
          window.__prevNotice = prev;
          await codock.storage.set('notice_key', { text: '샌드박스 저장 성공', count: 1 });
          window.__savedNotice = await codock.storage.get('notice_key');
          codock.toast('샌드박스 OK', 'success');
        }
        window.__bootPromise = boot();
      `,
      assets: [icon, bg, sfx],
      previewScenario: 'meal-ok',
    });

    // All asset references inlined
    assert.ok(html.includes(icon.dataUri));
    assert.ok(html.includes(bg.dataUri));
    assert.ok(html.includes(sfx.dataUri));
    assert.equal(html.includes(`asset:${icon.id}`), false);
    assert.equal(html.includes(`asset:${bg.id}`), false);
    assert.equal(html.includes(`asset:${sfx.id}`), false);

    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(html, {
        sandboxedStorage: true,
      });
      await domContentLoadedHandler();
      await mockWindow.__bootPromise;

      assert.equal(mockWindow.__prevNotice, null);
      assert.deepEqual(JSON.parse(JSON.stringify(mockWindow.__savedNotice)), {
        text: '샌드박스 저장 성공',
        count: 1,
      });
      assert.ok(messages.some((m) => m.kind === 'toast' && m.msg === '샌드박스 OK'));
      assert.deepEqual(
        messages.filter((m) => m.kind === 'error'),
        []
      );
      assert.deepEqual(unhandled, []);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('5) delivers all 5 preview scenario switcher datasets (meal-ok, meal-empty, meal-error, no-school-profile, timetable-empty) to runtime shim', async () => {
    const expectedIds = ['meal-ok', 'meal-empty', 'meal-error', 'no-school-profile', 'timetable-empty'];
    assert.deepEqual(
      PREVIEW_SCENARIOS.map((s) => s.id),
      expectedIds
    );

    // 1) meal-ok: profile present, dishes present, timetable periods present, schedule events present
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-all-1', name: 'Sc1', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-ok' },
        'window.__c = codock;'
      );
      const { mockWindow, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      const profile = await mockWindow.__c.school.getProfile();
      const meal = await mockWindow.__c.neis.getMeal({ offsetDays: 0 });
      const tt = await mockWindow.__c.timetable.getToday();
      const sched = await mockWindow.__c.neis.getSchedule();
      assert.equal(profile.schoolName, '보독샘플고등학교');
      assert.ok(meal.dishes.length > 0);
      assert.ok(tt.periods.length > 0);
      assert.ok(sched.events.length > 0);
    }

    // 2) meal-empty: profile present, dishes empty, timetable still present
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-all-2', name: 'Sc2', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-empty' },
        'window.__c = codock;'
      );
      const { mockWindow, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      const profile = await mockWindow.__c.school.getProfile();
      const meal = await mockWindow.__c.neis.getMeal({ offsetDays: 0 });
      const tt = await mockWindow.__c.timetable.getToday();
      assert.equal(profile.schoolName, '보독샘플고등학교');
      assert.deepEqual(Array.from(meal.dishes), []);
      assert.ok(tt.periods.length > 0);
    }

    // 3) meal-error: neis.getMeal & neis.getTodayMeals both reject and log error
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-all-3', name: 'Sc3', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'meal-error' },
        'window.__c = codock;'
      );
      const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      await assert.rejects(() => mockWindow.__c.neis.getMeal({ offsetDays: 0 }), /NEIS 급식 정보/);
      await assert.rejects(() => mockWindow.__c.neis.getTodayMeals(), /NEIS 급식 정보/);
      assert.ok(messages.some((m) => m.kind === 'error' && m.source === 'neis.getMeal'));
    }

    // 4) no-school-profile: profile null, meals empty, timetable empty, schedule empty
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-all-4', name: 'Sc4', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'no-school-profile' },
        'window.__c = codock;'
      );
      const { mockWindow, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      assert.equal(await mockWindow.__c.school.getProfile(), null);
      assert.deepEqual(Array.from((await mockWindow.__c.neis.getMeal()).dishes), []);
      assert.deepEqual(Array.from((await mockWindow.__c.timetable.getToday()).periods), []);
      assert.deepEqual(Array.from((await mockWindow.__c.neis.getSchedule()).events), []);
    }

    // 5) timetable-empty: profile present, meals present, timetable today/week & neis.getTimetable empty
    {
      const html = assembleLivePreviewHtml(
        { id: 'sc-all-5', name: 'Sc5', uiJson: '{}', projectKind: 'bodock-web', previewScenario: 'timetable-empty' },
        'window.__c = codock;'
      );
      const { mockWindow, messages, domContentLoadedHandler } = runPreviewShimInVm(html);
      await domContentLoadedHandler();
      const profile = await mockWindow.__c.school.getProfile();
      const meal = await mockWindow.__c.neis.getMeal({ offsetDays: 0 });
      const ttToday = await mockWindow.__c.timetable.getToday();
      const ttWeek = await mockWindow.__c.timetable.getWeek();
      const neisTt = await mockWindow.__c.neis.getTimetable();
      assert.equal(profile.schoolName, '보독샘플고등학교');
      assert.ok(meal.dishes.length > 0);
      assert.equal(ttToday.schoolName, '보독샘플고등학교');
      assert.deepEqual(Array.from(ttToday.periods), []);
      assert.equal(ttWeek.days.length, 5);
      assert.ok(ttWeek.days.every((d) => d.length === 0));
      assert.deepEqual(Array.from(neisTt), []);
      assert.ok(messages.some((m) => m.kind === 'sdk' && m.source === 'timetable.getToday' && m.msg.includes('timetable-empty')));
    }
  });
});
