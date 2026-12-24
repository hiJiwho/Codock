import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const {
  buildBdmManifest,
  detectPrivilegedApis,
  getWebExportCompatibility,
  inferPermissionsFromCode,
  isElectronOnlyCode,
  stripCodeComments,
  validateForStorePr,
} = require('../dist-electron/sdk/bdm-manifest.js');
const {
  buildBrowserWebBdmPackage,
  buildBrowserStorePrBundle,
} = require('../dist-electron/sdk/web-bdm-browser.js');
const { exportWebBdm } = require('../dist-electron/electron/exporters/webBdmExporter.js');
const {
  CLASSROOM_EXTRA_PRESETS,
  createMealNotifierProject,
  toStarterProjectInput,
} = require('../dist-electron/sdk/starter-templates.js');

const homeSrc = fs.readFileSync(path.join(ROOT, 'src/panels/HomeScreen.tsx'), 'utf-8');
const localMemoMatch = homeSrc.match(/const LOCAL_MEMO_TS = `([\s\S]*?)`;/);
assert.ok(localMemoMatch, 'LOCAL_MEMO_TS must exist in HomeScreen.tsx');
const LOCAL_MEMO_TS = localMemoMatch[1];

const MINIMAL_UI_JSON = JSON.stringify({
  ROOT: {
    type: { resolvedName: 'PageContainer' },
    isCanvas: true,
    props: { background: '#0A0D14', padding: 24, gap: 14 },
    displayName: 'Page',
    custom: {},
    hidden: false,
    nodes: [],
    linkedNodes: {},
  },
});

const localMemoProject = {
  meta: {
    id: 'local-memo',
    name: '로컬 파일 메모장',
    version: '1.0.0',
    author: 'hiJiwho',
    description: 'Electron Node FS 로컬 메모장',
    category: 'productivity',
    projectKind: 'electron-app',
    widgetEnabled: false,
    defaultSpanX: 2,
    defaultSpanY: 2,
  },
  uiJson: MINIMAL_UI_JSON,
  tsCode: LOCAL_MEMO_TS,
};

test('Defect 3: local-memo and codock.node.* are detected as Electron-only with fs permission preserved', () => {
  const perms = inferPermissionsFromCode(LOCAL_MEMO_TS);
  assert.ok(perms.includes('fs'), 'local-memo must still infer fs permission for Electron manifest');
  assert.ok(perms.includes('toast'));

  const apis = detectPrivilegedApis(LOCAL_MEMO_TS);
  assert.ok(apis.includes('codock.node.readFile'));
  assert.ok(apis.includes('codock.node.writeFile'));
  assert.equal(isElectronOnlyCode(LOCAL_MEMO_TS), true);

  const compat = getWebExportCompatibility(LOCAL_MEMO_TS, perms);
  assert.equal(compat.compatible, false);
  assert.equal(compat.electronOnly, true);
  assert.ok(compat.forbiddenPermissions.includes('fs'));
  assert.match(compat.reason ?? '', /Electron|fs|codock\.node/);

  // Electron manifest inference still includes fs
  const manifest = buildBdmManifest(localMemoProject, { kind: 'web' });
  assert.ok(manifest.permissions.includes('fs'));
});

test('Defect 3: browser and desktop .web.BDM exporters safely block Electron-only codock.node.* / fs projects', async () => {
  const browserPkg = await buildBrowserWebBdmPackage(localMemoProject);
  assert.equal(browserPkg.ok, false);
  assert.match(browserPkg.message, /Electron|fs|codock\.node|금지 권한/);

  const storeBundle = await buildBrowserStorePrBundle(localMemoProject);
  assert.equal(storeBundle.ok, false);
  assert.match(storeBundle.message, /Store PR 검증 실패/);
  assert.match(storeBundle.message, /금지 권한/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-electron-guard-'));
  try {
    const desktopRes = await exportWebBdm(localMemoProject, tmpDir);
    assert.equal(desktopRes.ok, false);
    assert.match(desktopRes.message, /Electron|fs|codock\.node|금지 권한/);
    assert.equal(fs.existsSync(path.join(tmpDir, 'local-memo.web.BDM')), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Defect 3: standard web starter templates still export cleanly to .web.BDM without fs permission', async () => {
  const webProjects = [
    createMealNotifierProject(),
    ...CLASSROOM_EXTRA_PRESETS.map((preset) => toStarterProjectInput(preset)),
  ];

  for (const proj of webProjects) {
    assert.equal(isElectronOnlyCode(proj.tsCode), false, `${proj.meta.id} should not be Electron-only`);
    assert.deepEqual(detectPrivilegedApis(proj.tsCode), [], `${proj.meta.id} must have no privileged APIs`);

    const pkg = await buildBrowserWebBdmPackage(proj);
    assert.equal(pkg.ok, true, `${proj.meta.id} browser .web.BDM export must succeed`);
    assert.equal(pkg.manifest.permissions.includes('fs'), false);
  }
});

test('Defect 3 UI: ExportModal blocks web exports and HomeScreen displays Electron-only badge', () => {
  const exportSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf-8');
  assert.match(exportSrc, /getWebExportCompatibility/);
  assert.match(exportSrc, /codock-export-web-bdm-blocked/);
  assert.match(exportSrc, /codock-export-web-deploy-blocked/);

  assert.match(homeSrc, /Electron 데스크톱 전용/);
  assert.match(homeSrc, /home-template-badge--electron-only/);
  assert.match(homeSrc, /home-template-notice/);
});

test('D3-C1 security: comment delimiters inside string/template/regex literals cannot bypass codock.node.* detection', async () => {
  const bypassCases = [
    {
      name: 'double-quoted /* ... */ sandwich',
      code: 'const a="/*"; codock.node.fs.readFileSync("/etc/passwd"); const b="*/";',
      expectedApi: 'codock.node.fs',
    },
    {
      name: 'single-quoted // on same line',
      code: "const prefix = '//'; codock.node.exec('whoami');",
      expectedApi: 'codock.node.exec',
    },
    {
      name: 'template literal /* ... */ sandwich',
      code: 'const a = `/*`; codock.node.readFile("secret.txt"); const b = `*/`;',
      expectedApi: 'codock.node.readFile',
    },
    {
      name: 'template literal interpolation with inner comment',
      code: 'const msg = `${/* safe comment */ "/*"} ${codock.node.writeFile("a", "b")}`;',
      expectedApi: 'codock.node.writeFile',
    },
    {
      name: 'regex literal containing comment-like tokens',
      code: 'const r1 = /\\/\\*/; codock.node.readFile("x"); const r2 = /\\*\\//;',
      expectedApi: 'codock.node.readFile',
    },
  ];

  for (const tc of bypassCases) {
    const perms = inferPermissionsFromCode(tc.code);
    assert.ok(perms.includes('fs'), `[${tc.name}] must infer fs permission`);

    const apis = detectPrivilegedApis(tc.code);
    assert.ok(apis.includes(tc.expectedApi), `[${tc.name}] must detect ${tc.expectedApi}`);
    assert.equal(isElectronOnlyCode(tc.code), true, `[${tc.name}] must be flagged Electron-only`);

    const compat = getWebExportCompatibility(tc.code, perms);
    assert.equal(compat.compatible, false, `[${tc.name}] must be web-incompatible`);

    const sneakyProject = {
      ...localMemoProject,
      meta: {
        ...localMemoProject.meta,
        id: 'sneaky-bypass',
        projectKind: 'bodock-web',
      },
      tsCode: tc.code,
    };

    const manifest = buildBdmManifest(sneakyProject, { kind: 'web' });
    const storeRes = validateForStorePr(manifest);
    assert.equal(storeRes.valid, false, `[${tc.name}] Store PR validation must reject`);
    assert.equal(storeRes.reviewPolicy, 'rejected', `[${tc.name}] reviewPolicy must be rejected`);

    const webPkg = await buildBrowserWebBdmPackage(sneakyProject);
    assert.equal(webPkg.ok, false, `[${tc.name}] .web.BDM export must be blocked`);

    const storePkg = await buildBrowserStorePrBundle(sneakyProject);
    assert.equal(storePkg.ok, false, `[${tc.name}] Store PR bundle must be blocked`);
  }
});

test('D3-C1 regression: real line and block comments are still stripped without false positives', () => {
  const commentedCode = [
    '// codock.node.readFile("ignored.txt")',
    '/* codock.node.writeFile("ignored.txt", "x") */',
    'const url = "https://example.com/path";',
    'codock.toast.show("hello");',
  ].join('\n');

  const stripped = stripCodeComments(commentedCode);
  assert.doesNotMatch(stripped, /codock\.node\./);
  assert.match(stripped, /https:\/\/example\.com\/path/);
  assert.deepEqual(inferPermissionsFromCode(commentedCode), ['toast']);
  assert.deepEqual(detectPrivilegedApis(commentedCode), []);
  assert.equal(isElectronOnlyCode(commentedCode), false);
});
