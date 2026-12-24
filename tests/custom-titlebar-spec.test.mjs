import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  TITLEBAR_HEIGHT,
  TITLEBAR_TITLE_FONT_SIZE,
  TITLEBAR_TITLE_FONT_WEIGHT,
  TITLEBAR_ICON_SIZE,
  TITLEBAR_CLOSE_HOVER_BG,
  TITLEBAR_TOOLTIPS,
  TITLEBAR_CONTROLS,
  TITLEBAR_ALLOW_MINIMIZE,
  TITLEBAR_SPEC,
  buildWebTitlebarCss,
  buildWebTitlebarHtml,
  buildWebTitlebarScript,
  buildFlutterTitlebarDartSource,
} = require('../dist-electron/sdk/titlebar-spec.js');

const {
  buildWebBundleFiles,
  buildLivePreviewHtml,
  buildWebBdmIndexHtml,
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
} = require('../dist-electron/electron/exporters/irTranspiler.js');

const { buildBrowserWebBdmPackage } = require('../dist-electron/sdk/web-bdm-browser.js');
const { createMealNotifierProject } = require('../dist-electron/sdk/starter-templates.js');

const SAMPLE_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    props: { background: '#0A0D14', padding: 16, gap: 10 },
    nodes: ['txt1'],
  },
  txt1: {
    type: { resolvedName: 'CodockText' },
    props: { compId: 'txt_hello', text: 'Titlebar Test', fontSize: 16, bold: true },
  },
});

describe('Single-Spec Custom Titlebar Helper (sdk/titlebar-spec.ts)', () => {
  it('enforces exact dimensions, typography, close hover color, tooltips, and NO minimize button', () => {
    assert.equal(TITLEBAR_HEIGHT, 40);
    assert.equal(TITLEBAR_TITLE_FONT_SIZE, 13);
    assert.equal(TITLEBAR_TITLE_FONT_WEIGHT, 600);
    assert.equal(TITLEBAR_ICON_SIZE, 16);
    assert.equal(TITLEBAR_CLOSE_HOVER_BG, '#e81123');
    assert.deepEqual(TITLEBAR_TOOLTIPS, {
      maximize: '최대화',
      restore: '복원',
      close: '닫기 (Esc)',
    });
    assert.deepEqual([...TITLEBAR_CONTROLS], ['maximize', 'close']);
    assert.equal(TITLEBAR_ALLOW_MINIMIZE, false);
    assert.equal(TITLEBAR_SPEC.height, 40);
    assert.equal(TITLEBAR_SPEC.allowMinimize, false);
  });

  it('generates Web titlebar HTML/CSS/JS with maximize+close ONLY, NO minimize, and Bo-dock embed auto-hide', () => {
    const css = buildWebTitlebarCss();
    const html = buildWebTitlebarHtml('테스트 앱');
    const script = buildWebTitlebarScript({ isPreview: false });

    assert.ok(css.includes('height: 40px;'));
    assert.ok(css.includes('font-size: 13px;'));
    assert.ok(css.includes('font-weight: 600;'));
    assert.ok(css.includes('background: #e81123;'));
    assert.ok(css.includes('-webkit-app-region: drag;'));
    assert.ok(css.includes('-webkit-app-region: no-drag;'));
    assert.ok(css.includes('.codock-app-titlebar--desktop-only'));

    assert.ok(html.includes('id="codock-app-titlebar"'));
    assert.ok(html.includes('codock-app-titlebar--desktop-only'));
    assert.ok(html.includes('data-action="maximize"'));
    assert.ok(html.includes('data-action="close"'));
    assert.ok(html.includes('title="최대화"'));
    assert.ok(html.includes('title="닫기 (Esc)"'));
    assert.ok(!/minimize|최소화/i.test(html), 'Web titlebar HTML must never include a minimize button');

    assert.ok(script.includes('window.self !== window.top'));
    assert.ok(script.includes('bodock_embed'));
    assert.ok(script.includes('window.BodockSDK'));
    assert.ok(script.includes('window.codockElectron && window.codockElectron.windowControls'));
    assert.ok(script.includes('window.codockDesktop && window.codockDesktop.windowControls'));
    assert.ok(script.includes("bar.classList.remove('codock-app-titlebar--desktop-only')"));
    assert.ok(script.includes('requestFullscreen'));
    assert.ok(script.includes('window.close()'));
    assert.ok(script.includes('복원'));
    assert.ok(!/minimize|최소화/i.test(script), 'Web titlebar script must never reference minimize');
  });

  it('generates Flutter Dart _CodockTitleBar with height 40, maximize+close ONLY, NO minimize, and embed-hide', () => {
    const dart = buildFlutterTitlebarDartSource();

    assert.ok(dart.includes('class _CodockTitleBar extends StatefulWidget'));
    assert.ok(dart.includes('height: 40.0'));
    assert.ok(dart.includes('fontSize: 13.0'));
    assert.ok(dart.includes('FontWeight.w600'));
    assert.ok(dart.includes('size: 16.0'));
    assert.ok(dart.includes('0xFFE81123'));
    assert.ok(dart.includes("'최대화'"));
    assert.ok(dart.includes("'복원'"));
    assert.ok(dart.includes("'닫기 (Esc)'"));
    assert.ok(dart.includes('if (widget.embedded)'));
    assert.ok(!/Icons\.minimize|Icons\.remove|최소화/i.test(dart), 'Flutter titlebar must never include minimize');
  });
});

describe('Generated Web / .web.BDM & Flutter Outputs Titlebar Integration', () => {
  it('injects single-spec titlebar with embed-hide into Web bundle, Live Preview, and .web.BDM packages', async () => {
    const bundle = buildWebBundleFiles({
      id: 'tb-web-demo',
      name: 'Titlebar Web Demo',
      projectKind: 'bodock-web',
      uiJson: SAMPLE_UI_JSON,
      tsCode: 'codock.toast("ok");',
    });

    assert.ok(bundle.html.includes('id="codock-app-titlebar"'));
    assert.ok(bundle.html.includes('Titlebar Web Demo'));
    assert.ok(bundle.html.includes('window.self !== window.top'));
    assert.ok(bundle.html.includes('bodock_embed'));
    assert.ok(bundle.css.includes('#e81123'));
    assert.ok(!/data-action="minimize"|최소화/i.test(bundle.html));

    const previewHtml = buildLivePreviewHtml({
      id: 'tb-preview',
      name: 'Titlebar Preview',
      projectKind: 'bodock-web',
      uiJson: SAMPLE_UI_JSON,
      tsCode: 'codock.toast("ok");',
    });
    assert.ok(previewHtml.includes('id="codock-app-titlebar"'));
    assert.ok(previewHtml.includes('Titlebar Preview'));

    const customBdmHtml = buildWebBdmIndexHtml({
      name: 'Custom HTML App',
      bundleHtml: bundle.html,
      finalCss: bundle.css,
      js: bundle.js,
      customHtml: '<div>Custom body</div>',
    });
    assert.ok(customBdmHtml.includes('id="codock-app-titlebar"'));
    assert.ok(customBdmHtml.includes('Custom HTML App'));
    assert.ok(customBdmHtml.includes('bodock_embed'));

    const project = createMealNotifierProject();
    const pkg = await buildBrowserWebBdmPackage(project);
    assert.equal(pkg.ok, true);
    const indexHtml = await pkg.zip.file('index.html').async('string');
    assert.ok(indexHtml.includes('id="codock-app-titlebar"'));
    assert.ok(indexHtml.includes(project.meta.name));
    assert.ok(indexHtml.includes('window.self !== window.top'));
    assert.ok(indexHtml.includes('bodock_embed'));
    assert.ok(!/data-action="minimize"|최소화/i.test(indexHtml));
  });

  it('includes _CodockTitleBar in .flutter.BDM (embedded hidden) and Flutter standalone (visible) with NO minimize', () => {
    const bdmDart = buildFlutterDartSource({
      id: 'tb-flutter',
      name: 'Titlebar Flutter App',
      projectKind: 'bodock-flutter',
      uiJson: SAMPLE_UI_JSON,
      tsCode: '',
    });
    assert.ok(bdmDart.includes('class _CodockTitleBar extends StatefulWidget'));
    assert.ok(!bdmDart.includes('_kCodockEmbeddedHost'));
    assert.ok(bdmDart.includes('bool _codockIsHost()'));
    assert.ok(bdmDart.includes('embedded: _codockIsHost()'));
    assert.ok(bdmDart.includes("title: 'Titlebar Flutter App'"));
    assert.ok(!/Icons\.minimize|최소화/i.test(bdmDart));

    const standaloneDart = buildFlutterStandaloneDartSource({
      id: 'tb-flutter',
      name: 'Titlebar Flutter App',
      projectKind: 'bodock-flutter',
      uiJson: SAMPLE_UI_JSON,
      tsCode: '',
    });
    assert.ok(standaloneDart.includes('class _CodockTitleBar extends StatefulWidget'));
    assert.ok(!standaloneDart.includes('_kCodockEmbeddedHost'));
    assert.ok(standaloneDart.includes('{"ok":true,"hostMode":"standalone"}'));
    assert.ok(standaloneDart.includes('WidgetsFlutterBinding.ensureInitialized();'));
    assert.ok(!/Icons\.minimize|최소화/i.test(standaloneDart));
  });
});

describe('Codock Studio Electron & UI Titlebar Verification', () => {
  it('configures frameless maximized main & preview windows, did-finish-load sync, and window-controls IPC (no minimize)', () => {
    const mainSrc = fs.readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8');
    const preloadSrc = fs.readFileSync(new URL('../electron/preload.ts', import.meta.url), 'utf8');
    const typesSrc = fs.readFileSync(new URL('../src/types/project.ts', import.meta.url), 'utf8');

    assert.ok(mainSrc.includes('frame: false'));
    assert.ok(!mainSrc.includes('titleBarOverlay'), 'must remove native titleBarOverlay');
    assert.ok(mainSrc.includes('mainWindow.maximize()'));
    assert.ok(mainSrc.includes('previewWindow.maximize()'));
    assert.ok(mainSrc.includes('attachMaximizedStateSync(mainWindow)'));
    assert.ok(mainSrc.includes('attachMaximizedStateSync(previewWindow)'));
    assert.ok(mainSrc.includes("win.webContents.on('did-finish-load'"));
    assert.ok(mainSrc.includes("'window-controls'"));
    assert.ok(mainSrc.includes('toggleMaximize'));
    assert.ok(mainSrc.includes('isMaximized'));
    assert.ok(mainSrc.includes('window-controls:maximized-changed'));
    assert.ok(!mainSrc.includes('.minimize()'), 'Electron main must never expose minimize');

    assert.ok(preloadSrc.includes('windowControls'));
    assert.ok(preloadSrc.includes('toggleMaximize'));
    assert.ok(preloadSrc.includes('isMaximized'));
    assert.ok(preloadSrc.includes('close'));
    assert.ok(preloadSrc.includes('onMaximizedChanged'));
    assert.ok(!preloadSrc.includes('minimize'), 'Electron preload must never expose minimize');

    assert.ok(typesSrc.includes('interface CodockWindowControlsAPI'));
    assert.ok(typesSrc.includes('toggleMaximize(): Promise<boolean>'));
    assert.ok(typesSrc.includes('isMaximized(): Promise<boolean>'));
    assert.ok(typesSrc.includes('close(): Promise<void>'));
    assert.ok(typesSrc.includes('onMaximizedChanged(cb: (maximized: boolean) => void): () => void'));
    assert.ok(!/minimize/i.test(typesSrc), 'project.ts types must never expose minimize');
  });

  it('renders customTitleBar on Home & Studio screens, hides controls on Web, and enforces CSS drag/focus/narrow-width polish', () => {
    const appSrc = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const previewPaneSrc = fs.readFileSync(new URL('../src/panels/PreviewPane.tsx', import.meta.url), 'utf8');
    const cssSrc = fs.readFileSync(new URL('../src/styles/studio.css', import.meta.url), 'utf8');

    assert.ok(appSrc.includes('TITLEBAR_HEIGHT'));
    assert.ok(appSrc.includes('TITLEBAR_ICON_SIZE'));
    assert.ok(appSrc.includes('TITLEBAR_TOOLTIPS'));
    assert.ok(appSrc.includes("const showWindowControls = isElectron && electronPlatform !== 'darwin';"));
    assert.ok(appSrc.includes('const customTitleBar = isElectron ? ('));
    assert.ok(appSrc.includes('isMaximized'));
    assert.ok(appSrc.includes("data-maximized={isMaximized ? 'true' : 'false'}"));
    assert.ok(!appSrc.includes('data-action="minimize"'));
    // customTitleBar rendered on both home and studio screens ONLY when isElectron
    const renderCount = (appSrc.match(/\{isElectron && customTitleBar\}/g) || []).length;
    assert.ok(renderCount >= 2, `Expected {isElectron && customTitleBar} on Home and Studio screens, found ${renderCount}`);
    // customHtml popup preview injects single-spec titlebar
    assert.ok(appSrc.includes('injectWebTitlebar('));
    // PreviewPane preserves titlebar when customHtml replaces body
    assert.ok(previewPaneSrc.includes('injectWebTitlebar(doc, project.meta.name'));

    assert.ok(cssSrc.includes('height: 40px;'));
    assert.ok(cssSrc.includes('-webkit-app-region: drag;'));
    assert.ok(cssSrc.includes('-webkit-app-region: no-drag;'));
    assert.ok(cssSrc.includes('.codock-titlebar-winbtn:focus-visible'));
    assert.ok(cssSrc.includes('.codock-titlebar-winbtn--close:hover'));
    assert.ok(cssSrc.includes('#e81123'));
    assert.ok(cssSrc.includes('@media (max-width: 960px)'));
    assert.ok(cssSrc.includes('@media (max-width: 720px)'));
  });

  it('enforces single-spec titlebar across Electron standalone exporter, webBdmExporter, flutterBdmExporter, and ExportModal', () => {
    const electronExpSrc = fs.readFileSync(new URL('../electron/exporters/electronExporter.ts', import.meta.url), 'utf8');
    const webBdmExpSrc = fs.readFileSync(new URL('../electron/exporters/webBdmExporter.ts', import.meta.url), 'utf8');
    const flutterBdmExpSrc = fs.readFileSync(new URL('../electron/exporters/flutterBdmExporter.ts', import.meta.url), 'utf8');
    const exportModalSrc = fs.readFileSync(new URL('../src/panels/ExportModal.tsx', import.meta.url), 'utf8');

    assert.ok(electronExpSrc.includes('frame: false'));
    assert.ok(electronExpSrc.includes('win.maximize()'));
    assert.ok(electronExpSrc.includes("win.webContents.on('did-finish-load'"));
    assert.ok(electronExpSrc.includes('injectWebTitlebar('));
    assert.ok(!electronExpSrc.includes('.minimize()'));

    const webBdmBrowserSrc = fs.readFileSync(new URL('../sdk/web-bdm-browser.ts', import.meta.url), 'utf8');
    assert.ok(webBdmExpSrc.includes('buildWebBdmIndexHtml('));
    assert.ok(flutterBdmExpSrc.includes('buildFlutterDartSource('));
    assert.ok(exportModalSrc.includes('buildWebDeployBundleFiles('));
    assert.ok(webBdmBrowserSrc.includes('injectWebTitlebar('));
  });
});
