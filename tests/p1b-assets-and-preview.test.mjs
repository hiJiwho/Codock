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
  inlineAssetDataUris,
  getAssetUsageSummary,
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
import { exportWebBdm } from '../dist-electron/electron/exporters/webBdmExporter.js';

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
  it('keeps package.json version at 0.9.7', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '0.9.7');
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
