import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildBrowserWebBdmPackage } from '../dist-electron/sdk/web-bdm-browser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const VALID_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { title: 'Test App' },
    displayName: 'Page',
    custom: {},
    hidden: false,
    nodes: ['text_1'],
    linkedNodes: {},
  },
  text_1: {
    type: { resolvedName: 'TextBlock' },
    isCanvas: false,
    props: { text: 'Hello' },
    displayName: 'Text',
    custom: {},
    hidden: false,
    nodes: [],
    linkedNodes: {},
    parent: 'ROOT',
  },
});

test('buildBrowserWebBdmPackage guards widget buildWebBundleFilesAsync with abort check and try/catch BUILD_BUNDLE_FAILED', () => {
  const source = fs.readFileSync(path.join(repoRoot, 'sdk/web-bdm-browser.ts'), 'utf8');
  const widgetBlockStart = source.indexOf('if (hasCustomWidget && project.widgetUiJson)');
  assert.notEqual(widgetBlockStart, -1, 'widget bundle block should exist');

  const widgetBlockEnd = source.indexOf('if (totalRawBytes > maxBytes)', widgetBlockStart);
  assert.notEqual(widgetBlockEnd, -1, 'bundle size check should follow widget block');

  const widgetBlock = source.slice(widgetBlockStart, widgetBlockEnd);
  assert.match(
    widgetBlock,
    /if\s*\(\s*options\?\.signal\?\.aborted\s*\)[\s\S]*?errorCode:\s*'EXPORT_ABORTED'[\s\S]*?try\s*\{[\s\S]*?buildWebBundleFilesAsync\(/,
    'widget block should check options?.signal?.aborted before calling buildWebBundleFilesAsync inside try',
  );
  assert.match(
    widgetBlock,
    /catch\s*\(err\)\s*\{[\s\S]*?errorCode:\s*'BUILD_BUNDLE_FAILED'[\s\S]*?위젯 웹 번들 빌드 실패/,
    'widget block should catch errors and return structured BUILD_BUNDLE_FAILED',
  );
});

test('buildBrowserWebBdmPackage returns EXPORT_ABORTED cleanly on pre-aborted signal with widget enabled', async () => {
  const controller = new AbortController();
  controller.abort();

  const res = await buildBrowserWebBdmPackage(
    {
      meta: {
        id: 'widget-abort-test',
        name: 'Widget Abort Test',
        version: '1.0.0',
        author: 'Tester',
        description: 'Abort test',
        projectKind: 'bodock-web',
        widgetEnabled: true,
      },
      uiJson: VALID_UI_JSON,
      widgetUiJson: VALID_UI_JSON,
      tsCode: 'export async function init() {}',
    },
    { signal: controller.signal },
  );

  assert.equal(res.ok, false);
  assert.equal(res.canceled, true);
  assert.equal(res.errorCode, 'EXPORT_ABORTED');
});
