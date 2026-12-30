import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const CLI_PATH = path.join(ROOT, 'cli', 'codock-cli.mjs');

const readLf = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const surfacesMod = () => require(path.join(ROOT, 'dist-electron/sdk/surfaces.js'));
const resilienceMod = () => require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));
const irMod = () => require(path.join(ROOT, 'dist-electron/electron/exporters/irTranspiler.js'));
const webBdmMod = () => require(path.join(ROOT, 'dist-electron/electron/exporters/webBdmExporter.js'));
const browserBdmMod = () => require(path.join(ROOT, 'dist-electron/sdk/web-bdm-browser.js'));
const trustMod = () => require(path.join(ROOT, 'dist-electron/sdk/sdk-trust-policy.js'));
const JSZip = require('jszip');

function makeCraftUi(compId, text, extraNodes = {}) {
  return JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      isCanvas: true,
      props: { compId: `${compId}_root`, padding: 16, gap: 10, background: '#ffffff' },
      displayName: 'PageContainer',
      custom: {},
      hidden: false,
      nodes: [compId, ...Object.keys(extraNodes)],
      linkedNodes: {},
    },
    [compId]: {
      type: { resolvedName: 'CodockText' },
      isCanvas: false,
      props: { compId, text, fontSize: 18, bold: true, color: '#0f172a' },
      displayName: 'CodockText',
      custom: {},
      parent: 'ROOT',
      hidden: false,
      nodes: [],
      linkedNodes: {},
    },
    ...extraNodes,
  });
}

function makeSeparatedV2Project() {
  const { ensureProjectSurfaces, addProjectScreen, updateProjectSurface } = surfacesMod();
  const base = ensureProjectSurfaces({
    schemaVersion: 3,
    meta: {
      id: 'v2-separated-demo',
      name: 'V2 분리 데모 앱',
      version: '1.0.0.0',
      author: 'hiJiwho',
      description: '위젯/메인/멀티 화면 분리 테스트 프로젝트',
      category: 'education',
      projectKind: 'bodock-web',
      widgetEnabled: true,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: makeCraftUi('main_heading', 'MAIN_ONLY_HEADING', {
      btn_go_settings: {
        type: { resolvedName: 'CodockButton' },
        isCanvas: false,
        props: { compId: 'btn_go_settings', label: '설정으로 이동', navigateScreen: 'settings' },
        displayName: 'CodockButton',
        custom: {},
        parent: 'ROOT',
        hidden: false,
        nodes: [],
        linkedNodes: {},
      },
    }),
    widgetUiJson: makeCraftUi('widget_heading', 'WIDGET_ONLY_HEADING'),
    tsCode: 'console.log("MAIN_ONLY_SECRET_LOGIC");\n',
    blocksXml: '<xml></xml>',
    dartCode: '',
  });
  const withWidgetCode = updateProjectSurface(base, 'widget', {
    tsCode: 'console.log("WIDGET_ONLY_ISOLATED_LOGIC");\n',
  });
  const { project } = addProjectScreen(withWidgetCode, {
    id: 'settings',
    name: '설정 화면',
    uiJson: makeCraftUi('settings_heading', 'SETTINGS_SUBSCREEN_HEADING'),
  });
  return project;
}

describe('Codock v2 W1 — Unified Left Navigation & Topbar Removal', () => {
  it('removes <header className="studio-topbar"> while keeping Electron customTitleBar and all controls in left nav', () => {
    const app = readLf('src/App.tsx');
    assert.doesNotMatch(app, /<header className="studio-topbar">/, 'studio-topbar must be removed');
    assert.match(app, /\{isElectron && customTitleBar\}/, 'Electron customTitleBar must remain intact');
    assert.match(app, /data-testid="codock-left-nav"/);
    assert.match(app, /data-testid="codock-left-drawer"/);
    assert.match(app, /data-testid="codock-left-drawer-toggle"/);
    assert.match(app, /aria-orientation="vertical"/);
    assert.match(app, /if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/);
    assert.match(app, /<StudioModeBar/);
    assert.match(app, /<ScreenManagerPanel/);
  });

  it('provides responsive 1000~1280px and mobile CSS rules preventing 3-pane + left-rail overlap', () => {
    const studioCss = readLf('src/styles/studio.css');
    const figmaCss = readLf('src/styles/figma-builder.css');
    assert.match(studioCss, /\.codock-left-nav\s*\{/);
    assert.match(studioCss, /\.codock-left-drawer\s*\{/);
    assert.match(studioCss, /@media \(max-width: 1280px\)\s*\{[\s\S]*?\.codock-left-drawer/);
    assert.match(figmaCss, /\.fb-node-selected\s*\{/);
    assert.match(figmaCss, /@media \(max-width: 1280px\)\s*\{[\s\S]*?\.fb-left-panel/);
  });
});

describe('Codock v2 W2 — Widget vs Main Model, Migration & Build Isolation', () => {
  it('auto-migrates legacy v1/v2 projects to schemaVersion 3 with normalized surfaces and backward-compatible fields', () => {
    const { migrateAndSanitizeProject, CODOCK_PROJECT_SCHEMA_VERSION } = resilienceMod();
    assert.equal(CODOCK_PROJECT_SCHEMA_VERSION, 3);
    const legacyV2 = {
      schemaVersion: 2,
      meta: {
        id: 'legacy-app',
        name: '레거시 앱',
        version: '0.9.0.0',
        author: 'hiJiwho',
        description: 'v2 프로젝트',
        category: 'education',
        projectKind: 'bodock-web',
        widgetEnabled: true,
        defaultSpanX: 2,
        defaultSpanY: 2,
      },
      uiJson: makeCraftUi('legacy_main', '레거시 메인'),
      widgetUiJson: makeCraftUi('legacy_widget', '레거시 위젯'),
      tsCode: 'console.log("LEGACY_MAIN_TS");\n',
      blocksXml: '<xml></xml>',
      dartCode: '',
    };
    const { project, migratedFrom } = migrateAndSanitizeProject(legacyV2, legacyV2);
    assert.equal(migratedFrom, 2);
    assert.equal(project.schemaVersion, 3);
    assert.ok(project.surfaces, 'surfaces must be created during migration');
    assert.equal(project.surfaces.main.id, 'main');
    assert.equal(project.surfaces.main.tsCode, 'console.log("LEGACY_MAIN_TS");\n');
    assert.ok(project.surfaces.widget, 'widget surface must be created when widgetEnabled=true');
    assert.equal(project.surfaces.widget.tsCode, '', 'migrated widget must NOT inherit main tsCode');
    assert.deepEqual(project.surfaces.screens, []);
    // Backward compatibility: top-level fields remain intact
    assert.equal(project.uiJson, project.surfaces.main.uiJson);
    assert.equal(project.widgetUiJson, project.surfaces.widget.uiJson);
  });

  it('strictly isolates main and widget bundles in both desktop exportWebBdm and browser buildBrowserWebBdmPackage', async () => {
    const project = makeSeparatedV2Project();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-v2-sep-'));
    try {
      const desktopRes = await webBdmMod().exportWebBdm(project, tmpDir, { enforceDualRuntime: false });
      assert.equal(desktopRes.ok, true, desktopRes.message);
      const desktopZip = await JSZip.loadAsync(fs.readFileSync(desktopRes.outputPath));

      const browserRes = await browserBdmMod().buildBrowserWebBdmPackage(project, { enforceDualRuntime: false });
      assert.equal(browserRes.ok, true, browserRes.message);
      const browserZip = await JSZip.loadAsync(
        await browserRes.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
      );

      for (const [label, zip] of [['desktop', desktopZip], ['browser', browserZip]]) {
        const indexHtml = await zip.file('index.html').async('string');
        const appJs = await zip.file('app.js').async('string');
        const widgetHtml = await zip.file('widget.html').async('string');
        const widgetJs = await zip.file('widget.js').async('string');

        assert.ok(indexHtml.includes('MAIN_ONLY_HEADING'), `${label}: index.html must include main UI`);
        assert.ok(!indexHtml.includes('WIDGET_ONLY_HEADING'), `${label}: index.html must NOT leak widget UI`);
        assert.ok(appJs.includes('MAIN_ONLY_SECRET_LOGIC'), `${label}: app.js must include main logic`);
        assert.ok(!appJs.includes('WIDGET_ONLY_ISOLATED_LOGIC'), `${label}: app.js must NOT leak widget logic`);

        assert.ok(widgetHtml.includes('WIDGET_ONLY_HEADING'), `${label}: widget.html must include widget UI`);
        assert.ok(!widgetHtml.includes('MAIN_ONLY_HEADING'), `${label}: widget.html must NOT leak main UI`);
        assert.ok(widgetJs.includes('WIDGET_ONLY_ISOLATED_LOGIC'), `${label}: widget.js must include widget logic`);
        assert.ok(!widgetJs.includes('MAIN_ONLY_SECRET_LOGIC'), `${label}: widget.js must NOT leak main logic`);
        assert.ok(!widgetHtml.includes('MAIN_ONLY_SECRET_LOGIC'), `${label}: widget.html must NOT inline main logic`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Codock v2 W3 — Multi-Screen CRUD & Navigation Runtime', () => {
  it('supports add, rename, duplicate, switch, and blocks deleting main screen', () => {
    const {
      addProjectScreen,
      renameProjectScreen,
      duplicateProjectScreen,
      deleteProjectScreen,
      MAIN_SURFACE_ID,
    } = surfacesMod();
    let proj = makeSeparatedV2Project();
    assert.equal(proj.surfaces.screens.length, 1);

    const added = addProjectScreen(proj, { name: '상세 화면' });
    proj = added.project;
    assert.equal(proj.surfaces.screens.length, 2);
    assert.equal(added.screen.name, '상세 화면');

    const renamed = renameProjectScreen(proj, added.screen.id, '프로필 상세');
    assert.equal(renamed.ok, true);
    proj = renamed.project;
    assert.equal(proj.surfaces.screens.find((s) => s.id === added.screen.id).name, '프로필 상세');

    const dup = duplicateProjectScreen(proj, added.screen.id);
    assert.equal(dup.ok, true);
    proj = dup.project;
    assert.equal(proj.surfaces.screens.length, 3);
    assert.notEqual(dup.screen.id, added.screen.id);

    const delMain = deleteProjectScreen(proj, MAIN_SURFACE_ID);
    assert.equal(delMain.ok, false, 'main screen MUST NOT be deletable');
    assert.match(delMain.error, /메인 화면/);

    const delSub = deleteProjectScreen(proj, dup.screen.id);
    assert.equal(delSub.ok, true);
    assert.equal(delSub.project.surfaces.screens.length, 2);
  });

  it('renders multi-screen containers, data-navigate-screen buttons, and safe navigateScreen runtime', () => {
    const project = makeSeparatedV2Project();
    const bundle = irMod().buildWebBundleFiles({
      id: project.meta.id,
      name: project.meta.name,
      projectKind: 'bodock-web',
      uiJson: project.surfaces.main.uiJson,
      tsCode: project.surfaces.main.tsCode,
      screens: project.surfaces.screens,
    });
    assert.match(bundle.html, /data-codock-screen="main"/);
    assert.match(bundle.html, /data-codock-screen="settings"/);
    assert.match(bundle.html, /data-navigate-screen="settings"/);
    assert.match(bundle.js, /function navigateScreen\(id\)/);
    assert.doesNotMatch(bundle.js, /innerHTML\s*=/, 'navigation runtime must not use innerHTML');

    const blocksSrc = readLf('src/logic/codockBlocks.ts');
    assert.match(blocksSrc, /type:\s*'codock_navigate_screen'/);
    assert.match(blocksSrc, /codock\.navigateScreen\?\./);

    const canvasSrc = readLf('src/builder/CraftCanvas.tsx');
    assert.match(canvasSrc, /data-testid="codock-inspector-navigate-screen"/);
    assert.match(canvasSrc, /data-testid="codock-builder-shortcut-hint"/);
  });
});

describe('Codock v2 W5 — Codock CLI (init / validate / build / pack / sdk list & exit codes)', () => {
  it('package.json bin.codock points to ./cli/codock-cli.mjs and legacy sdk/codock-cli.mjs stays intact', () => {
    const pkg = JSON.parse(readLf('package.json'));
    assert.equal(pkg.bin.codock, './cli/codock-cli.mjs');
    assert.equal(fs.existsSync(path.join(ROOT, 'sdk', 'codock-cli.mjs')), true);
  });

  it('runs init, validate (0 & 2), build (separated main/widget), and pack (web-bdm, web-deploy, invalid target -> 1)', () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-v2-cli-'));
    try {
      // 1. init
      const initRun = spawnSync(process.execPath, [CLI_PATH, 'init', workDir, '--json'], { encoding: 'utf8' });
      assert.equal(initRun.status, 0, initRun.stderr);
      const initJson = JSON.parse(initRun.stdout);
      assert.equal(initJson.ok, true);
      assert.equal(initJson.schemaVersion, 3);
      assert.equal(initJson.surfaces.main, 'main');
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(workDir, 'codock.project.json'), 'utf8')).meta.category,
        'tool',
        'CLI init must scaffold the canonical Bo-dock store category (B5)'
      );

      // 2. validate (valid -> exit 0)
      const valOk = spawnSync(process.execPath, [CLI_PATH, 'validate', workDir, '--json'], { encoding: 'utf8' });
      assert.equal(valOk.status, 0, valOk.stderr);
      assert.equal(JSON.parse(valOk.stdout).ok, true);

      // 3. write separated v2 project & build -> exit 0 with isolated main/ and widget/
      const sepProject = makeSeparatedV2Project();
      fs.writeFileSync(path.join(workDir, 'codock.project.json'), JSON.stringify(sepProject, null, 2), 'utf8');
      const buildOut = path.join(workDir, 'out-build');
      const buildRun = spawnSync(process.execPath, [CLI_PATH, 'build', workDir, '--out', buildOut, '--json'], { encoding: 'utf8' });
      assert.equal(buildRun.status, 0, buildRun.stderr);
      const buildJson = JSON.parse(buildRun.stdout);
      assert.equal(buildJson.ok, true);
      assert.equal(buildJson.separatedSurfaces, true);
      assert.ok(fs.readFileSync(path.join(buildOut, 'main', 'app.js'), 'utf8').includes('MAIN_ONLY_SECRET_LOGIC'));
      assert.ok(!fs.readFileSync(path.join(buildOut, 'main', 'app.js'), 'utf8').includes('WIDGET_ONLY_ISOLATED_LOGIC'));
      assert.ok(fs.readFileSync(path.join(buildOut, 'widget', 'widget.js'), 'utf8').includes('WIDGET_ONLY_ISOLATED_LOGIC'));
      assert.ok(!fs.readFileSync(path.join(buildOut, 'widget', 'widget.js'), 'utf8').includes('MAIN_ONLY_SECRET_LOGIC'));

      // 4. pack --target web-bdm & --target web-deploy -> exit 0
      const packOut = path.join(workDir, 'out-pack');
      const packBdm = spawnSync(
        process.execPath,
        [CLI_PATH, 'pack', workDir, '--target', 'web-bdm', '--out', packOut, '--no-enforce-dual-runtime', '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(packBdm.status, 0, packBdm.stderr);
      const packBdmJson = JSON.parse(packBdm.stdout);
      assert.equal(packBdmJson.ok, true);
      assert.equal(
        packBdmJson.warnings.some((w) => w.includes('표준 스토어 카테고리')),
        false,
        'CLI init + pack must not emit a non-standard category warning (B5)'
      );

      const packDeploy = spawnSync(
        process.execPath,
        [CLI_PATH, 'pack', workDir, '--target', 'web-deploy', '--out', path.join(workDir, 'out-deploy'), '--no-enforce-dual-runtime', '--json'],
        { encoding: 'utf8' }
      );
      assert.equal(packDeploy.status, 0, packDeploy.stderr);
      assert.equal(JSON.parse(packDeploy.stdout).ok, true);

      // 5. pack invalid target -> exit 1
      const badTarget = spawnSync(process.execPath, [CLI_PATH, 'pack', workDir, '--target', 'invalid-xyz'], { encoding: 'utf8' });
      assert.equal(badTarget.status, 1);

      // 6. validate corrupt project -> exit 2
      const badDir = path.join(workDir, 'bad-project');
      fs.mkdirSync(badDir, { recursive: true });
      fs.writeFileSync(path.join(badDir, 'codock.project.json'), JSON.stringify({ meta: { id: 'bad' }, uiJson: '{not-valid-craft' }), 'utf8');
      const valFail = spawnSync(process.execPath, [CLI_PATH, 'validate', badDir, '--json'], { encoding: 'utf8' });
      assert.equal(valFail.status, 2);
      assert.equal(JSON.parse(valFail.stdout).ok, false);
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });

  it('sdk list reads offline/fixture registries with verification badges, boundary labels, filters, and exit 3 on registry error', () => {
    const offlineAll = spawnSync(process.execPath, [CLI_PATH, 'sdk', 'list', '--offline', '--json'], { encoding: 'utf8' });
    assert.equal(offlineAll.status, 0, offlineAll.stderr);
    const data = JSON.parse(offlineAll.stdout);
    assert.equal(data.ok, true);
    const langs = data.packages.filter((p) => p.kind === 'lang');
    const exts = data.packages.filter((p) => p.kind === 'ext');
    assert.equal(langs.length, 5, 'must list 5 official lang SDKs');
    assert.equal(exts.length, 2, 'must list 2 official ext SDKs');
    for (const l of langs) {
      assert.equal(l.badge, '공식 검증됨');
      assert.equal(l.requiresBodockSdk, false);
      assert.equal(l.boundaryLabel, '독립 앱 · BodockSDK 미사용');
    }
    for (const e of exts) {
      assert.equal(e.badge, '공식 검증됨');
      assert.equal(e.requiresBodockSdk, true);
      assert.equal(e.boundaryLabel, '보독 모듈 · BodockSDK 사용');
    }

    // --lang filter
    const onlyLang = spawnSync(process.execPath, [CLI_PATH, 'sdk', 'list', '--lang', '--offline', '--json'], { encoding: 'utf8' });
    assert.equal(onlyLang.status, 0);
    assert.ok(JSON.parse(onlyLang.stdout).packages.every((p) => p.kind === 'lang'));

    // --ext filter
    const onlyExt = spawnSync(process.execPath, [CLI_PATH, 'sdk', 'list', '--ext', '--offline', '--json'], { encoding: 'utf8' });
    assert.equal(onlyExt.status, 0);
    assert.ok(JSON.parse(onlyExt.stdout).packages.every((p) => p.kind === 'ext'));

    // Missing fixture file -> exit 3 (registry/network error)
    const missingFile = spawnSync(
      process.execPath,
      [CLI_PATH, 'sdk', 'list', '--lang-registry-file', '/nonexistent/codock-registry-missing.json'],
      { encoding: 'utf8' }
    );
    assert.equal(missingFile.status, 3);
  });
});

describe('Codock v2 W6 — SdkStorePanel App Wiring & Platform Boundary Invariant', () => {
  it('wires SdkStorePanel into App.tsx via left nav tab using createSdkRegistryClient with zero innerHTML', () => {
    const app = readLf('src/App.tsx');
    const panel = readLf('src/panels/SdkStorePanel.tsx');
    assert.match(app, /import \{ SdkStorePanel \} from '\.\/panels\/SdkStorePanel';/);
    assert.match(app, /createSdkRegistryClient/);
    assert.match(app, /data-testid="codock-left-nav-sdk-store"/);
    assert.match(app, /<SdkStorePanel/);
    assert.match(app, /onRefresh=\{\(\) => void loadSdkStorePackages\(true\)\}/);
    assert.doesNotMatch(panel, /dangerouslySetInnerHTML|innerHTML/);

    const { getSdkPlatformBoundaryInfo } = trustMod();
    assert.equal(getSdkPlatformBoundaryInfo('lang').requiresBodockSdk, false);
    assert.equal(getSdkPlatformBoundaryInfo('lang').label, '독립 앱 · BodockSDK 미사용');
    assert.equal(getSdkPlatformBoundaryInfo('ext').requiresBodockSdk, true);
    assert.equal(getSdkPlatformBoundaryInfo('ext').label, '보독 모듈 · BodockSDK 사용');
  });
});
