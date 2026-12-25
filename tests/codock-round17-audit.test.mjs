import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  inferAssetMimeType,
  estimateDataUriBytes,
  isSafeAssetDataUri,
  resolveAssetSrc,
  inlineAssetDataUris,
} = require('../dist-electron/sdk/asset-utils.js');
const { migrateAndSanitizeProject } = require('../dist-electron/sdk/project-resilience.js');

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 17 web bundle, asset & resilience audit regressions', () => {
  it('CDK-R17-01: strips prototype-pollution keys from npmDependencies and non-string customHtml/customCss', () => {
    const fallback = {
      meta: { id: 'safe-app', name: 'Safe App', version: '0.1.0.0' },
      uiJson: '',
      widgetUiJson: '',
      tsCode: '',
      blocksXml: '',
      dartCode: '',
      assets: [],
      npmDependencies: {},
    };
    const rawDeps = JSON.parse('{"lodash":"^4.17.21","__proto__":"evil","constructor":"evil","prototype":"evil"}');
    const res = migrateAndSanitizeProject(
      {
        schemaVersion: 1,
        meta: fallback.meta,
        customHtml: 123,
        customCss: { color: 'red' },
        npmDependencies: rawDeps,
      },
      fallback,
    );
    assert.equal(Object.prototype.hasOwnProperty.call(res.project.npmDependencies, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(res.project.npmDependencies, 'constructor'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(res.project.npmDependencies, 'prototype'), false);
    assert.equal(res.project.npmDependencies.lodash, '^4.17.21');
    assert.equal(res.project.customHtml, undefined);
    assert.equal(res.project.customCss, undefined);
    assert.ok(res.repairedFields.includes('customHtml'));
    assert.ok(res.repairedFields.includes('customCss'));
    assert.ok(res.repairedFields.includes('npmDependencies'));
  });

  it('CDK-R17-02: inferAssetMimeType strips MIME parameters before matching', () => {
    assert.equal(inferAssetMimeType('icon', 'image/svg+xml; charset=utf-8'), 'image/svg+xml');
    assert.equal(inferAssetMimeType('sound', 'audio/wav; codecs=1'), 'audio/wav');
    assert.equal(inferAssetMimeType('pic', 'IMAGE/PNG; name=a.png'), 'image/png');
  });

  it('CDK-R17-03: estimateDataUriBytes ignores whitespace inside base64 payload', () => {
    const compact = 'data:image/png;base64,AA==';
    const spaced = 'data:image/png;base64, A A \n = = ';
    assert.equal(estimateDataUriBytes(compact), 1);
    assert.equal(estimateDataUriBytes(spaced), 1);
  });

  it('CDK-R17-04: resolveAssetSrc and inlineAssetDataUris block unsafe non-media data URIs', () => {
    const safeImg = {
      id: 'safe-img',
      name: 'ok.png',
      kind: 'image',
      mimeType: 'image/png',
      dataUri: 'data:image/png;base64,AA==',
      sizeBytes: 1,
      createdAt: 0,
    };
    const evilAsset = {
      id: 'evil-img',
      name: 'evil.svg',
      kind: 'image',
      mimeType: 'image/svg+xml',
      dataUri: 'javascript:alert(1)',
      sizeBytes: 19,
      createdAt: 0,
    };
    assert.equal(isSafeAssetDataUri(safeImg.dataUri), true);
    assert.equal(isSafeAssetDataUri(evilAsset.dataUri), false);
    assert.equal(isSafeAssetDataUri('data:text/html;base64,PHNjcmlwdD4='), false);
    assert.equal(resolveAssetSrc('asset:safe-img', [safeImg, evilAsset]), safeImg.dataUri);
    assert.equal(resolveAssetSrc('asset:evil-img', [safeImg, evilAsset]), 'asset:evil-img');
    const html = '<img src="asset:safe-img"><img src="asset:evil-img">';
    const inlined = inlineAssetDataUris(html, [safeImg, evilAsset]);
    assert.ok(inlined.includes(`src="${safeImg.dataUri}"`));
    assert.ok(!inlined.includes('javascript:alert(1)'));
  });

  it('CDK-R17-05: ExportModal sanitizes newlines and NUL in generated build script comments', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.ok(src.includes('function sanitizeBuildScriptComment(value: string): string'));
    assert.ok(src.includes('const safeAppName = sanitizeBuildScriptComment(appName);'));
    assert.ok(!src.includes('# Minimal Local Flutter Build Script (Windows) — ${appName}'));
    assert.ok(!src.includes('# Minimal Local Flutter Build Script (macOS / Linux) — ${appName}'));
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});
