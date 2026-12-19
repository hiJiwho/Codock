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
  escapeInlineStyle,
  escapeInlineScript,
  inlineHtmlAssets,
  buildWebBdmIndexHtml,
  buildWebBdmWidgetHtml,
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

const RELATIVE_ASSET_REF_RE = /\b(?:href|src)\s*=\s*["']\.\/[^"']*["']/i;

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

  it('produces identical manifest.json and archive files byte-for-byte across browser and desktop .web.BDM exporters (widget enabled)', async () => {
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

      // Byte-for-byte equality across all package files
      for (const fileName of ['manifest.json', 'index.html', 'widget.html', 'styles.css', 'app.js', 'widget.css']) {
        const desktopEntry = desktopZip.file(fileName);
        const browserEntry = browserZip.file(fileName);
        assert.ok(desktopEntry, `Desktop archive missing ${fileName}`);
        assert.ok(browserEntry, `Browser archive missing ${fileName}`);
        const desktopBytes = await desktopEntry.async('nodebuffer');
        const browserBytes = await browserEntry.async('nodebuffer');
        assert.equal(
          Buffer.compare(browserBytes, desktopBytes),
          0,
          `Browser and desktop ${fileName} must be byte-for-byte identical`
        );
      }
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

describe('Self-contained inlined HTML in .web.BDM packages', () => {
  it('inlines styles.css and app.js into index.html, and widget.css and app.js into widget.html, while keeping separate asset files in ZIP', async () => {
    const project = createMealNotifierProject();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-inline-bdm-'));

    try {
      const desktopRes = await exportWebBdm(project, tmpDir);
      assert.equal(desktopRes.ok, true, desktopRes.message);
      const desktopZip = await JSZip.loadAsync(fs.readFileSync(desktopRes.outputPath));

      const browserPkg = await buildBrowserWebBdmPackage(project);
      assert.equal(browserPkg.ok, true);
      const browserZip = await JSZip.loadAsync(
        await browserPkg.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
      );

      for (const [label, zip] of [
        ['desktop', desktopZip],
        ['browser', browserZip],
      ]) {
        // Backwards-compatible separated files must still be present
        assert.ok(zip.file('styles.css'), `${label} ZIP must retain styles.css`);
        assert.ok(zip.file('app.js'), `${label} ZIP must retain app.js`);
        assert.ok(zip.file('widget.css'), `${label} ZIP must retain widget.css`);

        const indexHtml = await zip.file('index.html').async('string');
        const stylesCss = await zip.file('styles.css').async('string');
        const appJs = await zip.file('app.js').async('string');
        const widgetHtml = await zip.file('widget.html').async('string');
        const widgetCss = await zip.file('widget.css').async('string');

        // index.html has inline <style> with styles.css content and inline <script> with app.js content
        assert.ok(
          indexHtml.includes(`<style>\n${escapeInlineStyle(stylesCss)}\n</style>`),
          `${label} index.html must inline styles.css inside <style>`
        );
        assert.ok(
          indexHtml.includes(`<script>\n${escapeInlineScript(appJs)}\n</script>`),
          `${label} index.html must inline app.js inside <script>`
        );
        assert.equal(
          RELATIVE_ASSET_REF_RE.test(indexHtml),
          false,
          `${label} index.html must have zero relative ./ href/src references`
        );

        // widget.html has widget mode marker, inline <style> with widget.css, and inline <script> with app.js
        assert.ok(
          widgetHtml.includes('window.__BODOCK_WIDGET_MODE__=true;'),
          `${label} widget.html must inject widget mode flag`
        );
        assert.ok(
          widgetHtml.includes(`<style>\n${escapeInlineStyle(widgetCss)}\n</style>`),
          `${label} widget.html must inline widget.css inside <style>`
        );
        assert.ok(
          widgetHtml.includes(`<script>\n${escapeInlineScript(appJs)}\n</script>`),
          `${label} widget.html must inline app.js inside <script>`
        );
        assert.equal(
          RELATIVE_ASSET_REF_RE.test(widgetHtml),
          false,
          `${label} widget.html must have zero relative ./ href/src references`
        );
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('produces self-contained inlined index.html for both fragment and full-document customHtml with zero relative ./ references', async () => {
    const base = createMealNotifierProject();
    const customCss = '.custom-box { color: #22d3ee; /* $& </style> */ }';

    const fragmentProject = {
      ...base,
      customHtml: '<div class="custom-box">Fragment Content</div>',
      customCss,
    };

    const fullDocProject = {
      ...base,
      customHtml: `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>Custom Full Doc</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <section class="custom-box">Full Doc Content</section>
  <script src="./app.js"></script>
</body>
</html>`,
      customCss,
    };

    const fullDocNoLinksProject = {
      ...base,
      customHtml: `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>Standalone Full Doc</title>
</head>
<body>
  <section class="custom-box">No External Links</section>
</body>
</html>`,
      customCss,
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-custom-html-'));
    try {
      for (const [name, proj, expectScript] of [
        ['fragment customHtml', fragmentProject, true],
        ['full-document customHtml with links', fullDocProject, true],
        ['full-document customHtml without links', fullDocNoLinksProject, false],
      ]) {
        const subDir = path.join(tmpDir, name.replace(/\s+/g, '-'));
        const desktopRes = await exportWebBdm(proj, subDir);
        assert.equal(desktopRes.ok, true, desktopRes.message);
        const desktopZip = await JSZip.loadAsync(fs.readFileSync(desktopRes.outputPath));

        const browserPkg = await buildBrowserWebBdmPackage(proj);
        assert.equal(browserPkg.ok, true);
        const browserZip = await JSZip.loadAsync(
          await browserPkg.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
        );

        const desktopIndex = await desktopZip.file('index.html').async('string');
        const browserIndex = await browserZip.file('index.html').async('string');
        const appJs = await desktopZip.file('app.js').async('string');

        assert.equal(browserIndex, desktopIndex, `${name}: browser and desktop index.html must match`);
        assert.equal(
          RELATIVE_ASSET_REF_RE.test(desktopIndex),
          false,
          `${name}: index.html must have zero relative ./ references`
        );
        assert.ok(
          desktopIndex.includes(`<style>\n${escapeInlineStyle(customCss)}\n</style>`),
          `${name}: index.html must inline escaped customCss (preserving $& and escaping </style>)`
        );
        if (expectScript) {
          assert.ok(
            desktopIndex.includes(`<script>\n${escapeInlineScript(appJs)}\n</script>`),
            `${name}: index.html must inline app.js`
          );
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('exports and runs helper functions safely with special replacement patterns and closing tags', () => {
    assert.equal(escapeInlineStyle('body { content: "</STYLE>"; }'), 'body { content: "<\\/style>"; }');
    assert.equal(escapeInlineScript('const s = "</SCRIPT>";'), 'const s = "<\\/script>";');

    const inlined = inlineHtmlAssets(
      '<html><head><link rel="stylesheet" href="./widget.css"></head><body><script src="./app.js"></script></body></html>',
      { css: 'a::after { content: "$&"; }', js: 'const price = "$$100</script>";' }
    );
    assert.ok(inlined.includes('content: "$&";'));
    assert.ok(inlined.includes('const price = "$$100<\\/script>";'));
    assert.equal(RELATIVE_ASSET_REF_RE.test(inlined), false);

    const directIndex = buildWebBdmIndexHtml({
      name: 'Test',
      bundleHtml: '<!doctype html><html><head></head><body></body></html>',
      finalCss: 'body{color:red}',
      js: 'console.log(1);',
    });
    assert.ok(directIndex.includes('<style>\nbody{color:red}\n</style>'));
    assert.ok(directIndex.includes('<script>\nconsole.log(1);\n</script>'));

    const directWidget = buildWebBdmWidgetHtml({
      moduleId: 'mod-1',
      widgetBundleHtml: '<!doctype html><html><head><link href="./styles.css" rel="stylesheet"></head><body><script src="./app.js"></script></body></html>',
      widgetCss: '.w{display:flex}',
      mainJs: 'console.log("w");',
    });
    assert.ok(directWidget.includes('window.__BODOCK_WIDGET_MODE__=true;window.__BODOCK_MODULE_ID__="mod-1";'));
    assert.ok(directWidget.includes('<style>\n.w{display:flex}\n</style>'));
    assert.ok(directWidget.includes('<script>\nconsole.log("w");\n</script>'));
    assert.equal(RELATIVE_ASSET_REF_RE.test(directWidget), false);
  });
});

describe('web.BDM widget export parity & empty widgetUiJson warning', () => {
  it('buildBrowserWebBdmPackage emits widget.html when widgetUiJson exists and warns when empty', async () => {
    const { buildBrowserWebBdmPackage } = require('../dist-electron/sdk/web-bdm-browser.js');
    const baseProject = createMealNotifierProject();

    const withWidget = await buildBrowserWebBdmPackage(baseProject);
    assert.equal(withWidget.ok, true, withWidget.message);
    assert.equal(withWidget.manifest.hasWidget, true);
    assert.equal(withWidget.manifest.widget?.entry, 'widget.html');
    assert.ok(withWidget.zip.file('widget.html'), 'widget.html must exist in ZIP');
    const widgetHtml = await withWidget.zip.file('widget.html').async('string');
    assert.match(widgetHtml, /__BODOCK_WIDGET_MODE__/);

    const emptyWidget = await buildBrowserWebBdmPackage({
      ...baseProject,
      widgetUiJson: '   ',
    });
    assert.equal(emptyWidget.ok, true, emptyWidget.message);
    assert.equal(emptyWidget.manifest.hasWidget, true);
    assert.equal(emptyWidget.manifest.widget?.entry, 'index.html');
    assert.equal(emptyWidget.zip.file('widget.html'), null);
    assert.ok(
      emptyWidget.warnings.some((w) => w.includes('widgetUiJson이 비어 있어')),
      'expected explicit warning when widgetUiJson is empty',
    );
  });
});
