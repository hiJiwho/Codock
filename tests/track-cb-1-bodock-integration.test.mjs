import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

import {
  BODOCK_VALID_CATEGORIES,
  buildBdmManifest,
  getWebExportCompatibility,
  isCodockSelfModule,
  validateBdmManifest,
  validateForStorePr,
} from '../dist-electron/sdk/bdm-manifest.js';
import {
  buildBrowserStorePrBundle,
  buildBrowserWebBdmPackage,
  buildStorePrCommand,
} from '../dist-electron/sdk/web-bdm-browser.js';
import { getAssetUsageSummary, inlineAssetDataUris } from '../dist-electron/sdk/asset-utils.js';
import { sanitizeExportFilename } from '../dist-electron/electron/exporters/exportSafety.js';
import { assembleLivePreviewHtml } from '../dist-electron/sdk/ir-core.js';

const ROOT = process.cwd();

test('CB-1: validateBdmManifest checks kind/format/tier consistency, icon/screenshots traversal, accentColor, and indexed widgets[]', () => {
  const errors = validateBdmManifest({
    schemaVersion: 3,
    id: 'sample-classroom-app',
    name: '수업 도우미',
    version: '1.0.0',
    tier: 'third',
    kind: 'flutter',
    format: 'web.BDM',
    entry: 'index.html',
    icon: '../evil.png',
    accentColor: 'not-a-hex',
    screenshots: ['https://example.com/ok.png', '../../secret.png'],
    permissions: ['toast'],
    widgets: [
      { id: '', name: '', minSpanX: 4, maxSpanX: 2, entry: '../bad.html', refreshSec: -1 },
    ],
  });

  assert.ok(errors.some((e) => e.includes('tier("third")') && e.includes('kind("flutter")')));
  assert.ok(errors.some((e) => e.includes('icon')));
  assert.ok(errors.some((e) => e.includes('accentColor')));
  assert.ok(errors.some((e) => e.includes('screenshots[1]')));
  assert.ok(errors.some((e) => e.includes('widgets[0].id')));
  assert.ok(errors.some((e) => e.includes('widgets[0].name')));
  assert.ok(errors.some((e) => e.includes('minSpanX')));
  assert.ok(errors.some((e) => e.includes('entry')));
  assert.ok(errors.some((e) => e.includes('refreshSec')));
});

test('CB-1: Bo-dock Store PR strictly blocks Codock self-submission variants (Bo-dock/Codock separation)', () => {
  const variants = [
    { id: 'codock', name: 'My App' },
    { id: 'codock-studio', name: 'My App' },
    { id: 'codock_studio', name: 'My App' },
    { id: 'co-dock', name: 'My App' },
    { id: 'my-codock', name: 'My App' },
    { id: 'valid-app', name: 'Codock Studio' },
    { id: 'valid-app', name: 'Codock' },
  ];
  for (const v of variants) {
    assert.equal(isCodockSelfModule(v), true, `Expected ${JSON.stringify(v)} to be blocked`);
    const res = validateForStorePr({
      schemaVersion: 3,
      id: v.id,
      name: v.name,
      version: '1.0.0',
      tier: 'third',
      kind: 'web',
      entry: 'index.html',
      permissions: ['toast'],
    });
    assert.equal(res.valid, false);
    assert.equal(res.reviewPolicy, 'rejected');
    assert.throws(() => buildStorePrCommand({ id: v.id, name: v.name, version: '1.0.0' }));
  }

  assert.equal(isCodockSelfModule({ id: 'class-timer', name: '학급 타이머' }), false);
  assert.ok(BODOCK_VALID_CATEGORIES.includes('education'));
  const cmd = buildStorePrCommand({ id: 'class-timer', name: '학급 타이머', version: '1.0.0' });
  assert.ok(cmd.includes('hiJiwho/Bodock-store'));
});

test('CB-1: getWebExportCompatibility detects direct Node globals and handles non-array permissions safely', () => {
  const compat = getWebExportCompatibility(`
    const fs = require('fs');
    console.log(process.env.SECRET);
  `, null);
  assert.equal(compat.compatible, false);
  assert.ok(compat.privilegedApis.some((a) => a.includes("require('fs')")));
  assert.ok(compat.privilegedApis.some((a) => a.includes('process.env')));
});

test('CB-1: IR runtime & SDK harden postMessage source, deep links (bodock://, boardest://), safeStorage, and hash widget mode', () => {
  const html = assembleLivePreviewHtml({
    id: 'join-test-app',
    name: '학생 참여 앱',
    uiJson: JSON.stringify({ ROOT: { type: { resolvedName: 'PageContainer' }, nodes: [] } }),
    tsCode: `codock.os.openDeepLink('bodock://join/ABC123', 'https://fast.bodock.753210.xyz');`,
  }, "codock.os.openDeepLink('bodock://join/ABC123', 'https://fast.bodock.753210.xyz');");
  assert.ok(html.includes('openDeepLink('));
  assert.ok(html.includes("'bodock:'") && html.includes("'boardest:'"));
  assert.ok(html.includes('ev.source !== window.parent'));
  assert.ok(html.includes('console.error ='));

  const sdkSrc = fs.readFileSync(path.join(ROOT, 'sdk/codock-sdk.ts'), 'utf8');
  assert.ok(sdkSrc.includes('safeStorage'));
  assert.ok(sdkSrc.includes('hashQuery'));
  assert.ok(sdkSrc.includes('__BODOCK_WIDGET_MODE__'));
  assert.ok(sdkSrc.includes("'bodock:'") && sdkSrc.includes("'boardest:'"));
});

test('CB-1: round-trip .web.BDM & Store PR bundle handles Korean names, SVG href assets, and falsified sizeBytes', async () => {
  // Korean filename collision-safety
  const a = sanitizeExportFilename('학급 타이머');
  const b = sanitizeExportFilename('급식 알림이');
  assert.notEqual(a, b);
  assert.ok(a.startsWith('codock-app-'));
  assert.ok(b.startsWith('codock-app-'));

  // Falsified tiny sizeBytes cannot bypass ASSET_MAX_FILE_BYTES
  const hugeDataUri = `data:image/png;base64,${'A'.repeat(900_000)}`;
  const summary = getAssetUsageSummary([
    { id: 'big1', name: 'big.png', kind: 'image', mimeType: 'image/png', sizeBytes: 1, dataUri: hugeDataUri },
  ]);
  assert.equal(summary.oversizedAssets.length, 1);

  // SVG href inlining
  const svgHtml = '<svg><image href="asset:logo1" /></svg>';
  const inlined = inlineAssetDataUris(svgHtml, [
    { id: 'logo1', name: 'logo.svg', kind: 'image', mimeType: 'image/svg+xml', sizeBytes: 40, dataUri: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
  ]);
  assert.ok(inlined.includes('data:image/svg+xml;base64,'));

  // Full round-trip browser .web.BDM + Store PR bundle
  const project = {
    meta: {
      id: 'korean-class-helper',
      name: '우리반 도우미',
      version: '1.0.0',
      author: '김선생',
      description: '교실 수업용 웹앱',
      category: 'education',
      projectKind: 'bodock-web',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: JSON.stringify({
      ROOT: {
        type: { resolvedName: 'PageContainer' },
        isCanvas: true,
        props: {},
        nodes: ['t1'],
      },
      t1: {
        type: { resolvedName: 'CodockText' },
        props: { compId: 'txt_hello', text: '안녕하세요\n학생 여러분' },
        parent: 'ROOT',
        nodes: [],
      },
    }),
    widgetUiJson: '{broken-json',
    tsCode: `codock.ui.onStart(async () => { codock.toast('준비 완료', 'info'); });`,
  };

  const pkg = await buildBrowserWebBdmPackage(project);
  assert.equal(pkg.ok, true);
  if (pkg.ok) {
    const zipBytes = await pkg.zip.generateAsync({ type: 'nodebuffer' });
    const reopened = await JSZip.loadAsync(zipBytes);
    const parsedManifest = JSON.parse(await reopened.file('manifest.json').async('string'));
    assert.deepEqual(validateBdmManifest(parsedManifest), []);
    assert.equal(parsedManifest.widget.entry, 'index.html');
  }

  const pr = await buildBrowserStorePrBundle(project);
  assert.equal(pr.ok, true);
  if (pr.ok) {
    assert.equal(pr.bundleDir, 'third/korean-class-helper');
    assert.ok(pr.zip.file('third/korean-class-helper/manifest.json'));
    assert.ok(pr.zip.file('third/korean-class-helper/index.html'));
  }
});
