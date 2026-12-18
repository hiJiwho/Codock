import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');

const {
  buildBdmManifest,
  serializeBdmManifest,
} = require('../dist-electron/sdk/bdm-manifest.js');
const {
  transpileCodockTs,
  buildWebBundleFiles,
  buildLivePreviewHtml,
} = require('../dist-electron/electron/exporters/irTranspiler.js');
const {
  transpileCodockTsAsync,
  buildWebBundleFilesAsync,
  buildLivePreviewHtmlAsync,
} = require('../dist-electron/sdk/ts-transpiler-browser.js');
const {
  buildBrowserWebBdmPackage,
} = require('../dist-electron/sdk/web-bdm-browser.js');
const {
  exportWebBdm,
} = require('../dist-electron/electron/exporters/webBdmExporter.js');
const {
  createMealNotifierProject,
} = require('../dist-electron/sdk/starter-templates.js');

function extractInlineScript(html) {
  const match = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(match, 'Preview HTML must contain an inline <script> block');
  return match[1].replace(/<\\\/script>/gi, '</script>');
}

function extractUserJsSection(runtimeScript) {
  const markerStart = "window.addEventListener('DOMContentLoaded', async () => {\n  try {\n";
  const markerEnd = "\n  } catch (err) {";
  const startIdx = runtimeScript.indexOf(markerStart);
  assert.ok(startIdx >= 0, 'Runtime script must contain DOMContentLoaded try block');
  const bodyStart = startIdx + markerStart.length;
  const endIdx = runtimeScript.indexOf(markerEnd, bodyStart);
  assert.ok(endIdx >= 0, 'Runtime script must contain catch block');
  return runtimeScript
    .slice(bodyStart, endIdx)
    .split('\n')
    .map((line) => (line.startsWith('    ') ? line.slice(4) : line))
    .join('\n');
}

function assertValidJavaScript(jsCode, label) {
  assert.doesNotThrow(
    () => new vm.Script(jsCode, { filename: `${label}.js` }),
    `Expected valid JS for ${label}`
  );
}

const MINIMAL_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { padding: 16, gap: 8 },
    nodes: [],
  },
});

describe('D1 Regression: Preview vs Export Transpiler Parity (enum / generics / multi-line interface)', () => {
  const cases = [
    {
      name: 'enum declaration',
      tsCode: `
enum MealPeriod {
  Breakfast = '조식',
  Lunch = '중식',
  Dinner = '석식',
}
const currentPeriod: MealPeriod = MealPeriod.Lunch;
codock.toast('현재 시간: ' + currentPeriod);
`,
    },
    {
      name: 'generic functions, nested generics, and generic calls',
      tsCode: `
function pickFirst<T extends { id: number }>(items: Array<T>): T | undefined {
  return items[0];
}
const cache = new Map<string, Record<string, Array<number>>>();
cache.set('k', { a: [1, 2, 3] });
const picked = pickFirst<{ id: number; label: string }>([{ id: 1, label: 'ok' }]);
if (picked) codock.toast(picked.label);
`,
    },
    {
      name: 'multi-line interface with nested object and optional fields',
      tsCode: `
export interface MealSchedule {
  school: {
    officeCode: string;
    schoolCode: string;
  };
  date: string;
  items: string[];
  allergyNotes?: {
    level: 'low' | 'high';
    codes: number[];
  };
}
const schedule: MealSchedule = {
  school: { officeCode: 'B10', schoolCode: '7010057' },
  date: '20261218',
  items: ['현미밥', '미역국'],
};
codock.toast(schedule.items.join(', '));
`,
    },
  ];

  for (const tc of cases) {
    it(`produces valid and identical transpiled JS for ${tc.name} across preview and export`, async () => {
      const input = {
        id: 'regression-test',
        name: 'Regression Test',
        projectKind: 'bodock-web',
        uiJson: MINIMAL_UI_JSON,
        tsCode: tc.tsCode,
      };

      const syncTs = transpileCodockTs(tc.tsCode);
      const asyncTs = await transpileCodockTsAsync(tc.tsCode);
      assert.equal(asyncTs, syncTs, 'Lazy browser transpiler and sync Node transpiler must match identically');
      assertValidJavaScript(syncTs, `${tc.name}-transpiled`);

      const exportSync = buildWebBundleFiles(input);
      const exportAsync = await buildWebBundleFilesAsync(input);
      assert.equal(exportAsync.js, exportSync.js, 'Async and sync export bundle JS must be identical');
      assert.equal(exportAsync.html, exportSync.html, 'Async and sync export bundle HTML must be identical');
      assert.equal(exportAsync.css, exportSync.css, 'Async and sync export bundle CSS must be identical');
      assertValidJavaScript(exportSync.js, `${tc.name}-export`);

      const previewSyncHtml = buildLivePreviewHtml(input);
      const previewAsyncHtml = await buildLivePreviewHtmlAsync(input);
      assert.equal(previewAsyncHtml, previewSyncHtml, 'Async and sync preview HTML must be identical');

      const previewJs = extractInlineScript(previewAsyncHtml);
      assertValidJavaScript(previewJs, `${tc.name}-preview`);

      // Extract transpiled user JS embedded in preview and export and verify exact identity
      const exportUserJs = extractUserJsSection(exportSync.js);
      const previewUserJs = extractUserJsSection(previewJs);
      assert.equal(previewUserJs, exportUserJs, 'Preview and export must embed identical transpiled JS');
      assert.equal(previewUserJs, syncTs, 'Embedded user JS must match ts.transpileModule output verbatim');
    });
  }
});

describe('D5 Regression: Browser vs Desktop Manifest Builder Parity & Determinism', () => {
  const REQUIRED_KEYS = [
    'schemaVersion',
    'id',
    'name',
    'version',
    'tier',
    'format',
    'kind',
    'category',
    'description',
    'author',
    'developer',
    'entry',
    'permissions',
    'modes',
    'minKernelVersion',
  ];

  it('produces identical manifest.json field set and exact JSON across browser and desktop .web.BDM exporters (widget enabled)', async () => {
    const project = createMealNotifierProject();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-manifest-parity-'));

    try {
      const desktopRes = await exportWebBdm(project, tmpDir);
      assert.equal(desktopRes.ok, true, desktopRes.message);
      assert.ok(desktopRes.outputPath);

      const desktopZip = await JSZip.loadAsync(fs.readFileSync(desktopRes.outputPath));
      const desktopManifestText = await desktopZip.file('manifest.json').async('string');
      const desktopManifest = JSON.parse(desktopManifestText);

      const browserPkg = await buildBrowserWebBdmPackage(project);
      assert.equal(browserPkg.ok, true);
      const browserBuf = await browserPkg.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const browserZip = await JSZip.loadAsync(browserBuf);
      const browserManifestText = await browserZip.file('manifest.json').async('string');
      const browserManifest = JSON.parse(browserManifestText);

      // Exact same field set and exact same JSON string
      assert.deepEqual(Object.keys(browserManifest), Object.keys(desktopManifest));
      assert.deepEqual(browserManifest, desktopManifest);
      assert.equal(browserManifestText, desktopManifestText);

      // All required fields present
      for (const key of REQUIRED_KEYS) {
        assert.ok(key in browserManifest, `Missing required manifest key: ${key}`);
      }
      assert.equal(browserManifest.tier, 'third');
      assert.equal(browserManifest.format, 'web.BDM');
      assert.equal(browserManifest.kind, 'web');
      assert.equal(browserManifest.entry, 'index.html');
      assert.deepEqual(browserManifest.developer, { name: project.meta.author });
      assert.ok(browserManifest.permissions.includes('neis'));
      assert.ok(browserManifest.permissions.includes('toast'));
      assert.ok(browserManifest.widget, 'Widget metadata must be preserved');
      assert.equal(browserManifest.widget.entry, 'widget.html');

      // Same archive file list
      const desktopFiles = Object.keys(desktopZip.files).sort();
      const browserFiles = Object.keys(browserZip.files).sort();
      assert.deepEqual(browserFiles, desktopFiles);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('produces deterministic identical JSON across repeated buildBdmManifest calls (with and without widget)', () => {
    const projectWithWidget = createMealNotifierProject();
    const projectNoWidget = {
      ...projectWithWidget,
      meta: { ...projectWithWidget.meta, widgetEnabled: false },
      widgetUiJson: '',
    };

    const m1 = serializeBdmManifest(buildBdmManifest(projectWithWidget));
    const m2 = serializeBdmManifest(buildBdmManifest(projectWithWidget));
    assert.equal(m1, m2);

    const n1 = buildBdmManifest(projectNoWidget);
    const n2 = buildBdmManifest(projectNoWidget);
    assert.equal(serializeBdmManifest(n1), serializeBdmManifest(n2));
    assert.equal('widget' in n1, false);
  });
});
