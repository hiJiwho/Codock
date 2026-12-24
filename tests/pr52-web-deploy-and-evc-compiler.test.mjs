import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const { buildWebDeployBundleFiles } = require('../dist-electron/sdk/web-bdm-browser.js');
const { CODOCK_BASE_CSS } = require('../dist-electron/sdk/ir-core.js');
const {
  FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
  getFlutterBdmAvailability,
} = require('../dist-electron/sdk/conversion-rules.js');
const {
  resolveEvcCompilerStatus,
  exportFlutterBdm,
} = require('../dist-electron/electron/exporters/flutterBdmExporter.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeWebProject(overrides = {}) {
  return {
    meta: {
      id: 'deploy-test-app',
      name: '웹 배포 테스트 앱',
      version: '1.0.0',
      author: 'tester',
      description: 'Web deploy bundle test',
      category: 'tools',
      projectKind: 'bodock-web',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
      ...(overrides.meta || {}),
    },
    uiJson: JSON.stringify({
      ROOT: {
        type: { resolvedName: 'Container' },
        isCanvas: true,
        props: {},
        displayName: 'Container',
        custom: {},
        hidden: false,
        nodes: ['t1'],
        linkedNodes: {},
      },
      t1: {
        type: { resolvedName: 'Text' },
        isCanvas: false,
        props: { text: '안녕하세요' },
        displayName: 'Text',
        custom: {},
        hidden: false,
        parent: 'ROOT',
        nodes: [],
        linkedNodes: {},
      },
    }),
    tsCode: 'codock.ui.onStart(() => { codock.toast("ok"); });',
    ...overrides,
  };
}

function makeFlutterProject() {
  return {
    meta: {
      id: 'flutter-evc-check',
      name: '플러터 컴파일러 검증',
      version: '1.0.0',
      author: 'tester',
      description: 'Flutter EVC path validation test',
      category: 'tools',
      projectKind: 'bodock-flutter',
      widgetEnabled: false,
      defaultSpanX: 2,
      defaultSpanY: 2,
    },
    uiJson: JSON.stringify({
      ROOT: {
        type: { resolvedName: 'Container' },
        isCanvas: true,
        props: {},
        displayName: 'Container',
        custom: {},
        hidden: false,
        nodes: ['t1'],
        linkedNodes: {},
      },
      t1: {
        type: { resolvedName: 'Text' },
        isCanvas: false,
        props: { text: 'Hello Flutter' },
        displayName: 'Text',
        custom: {},
        hidden: false,
        parent: 'ROOT',
        nodes: [],
        linkedNodes: {},
      },
    }),
    tsCode: '',
  };
}

describe('PR #52 Task 1: Web deploy bundle (HTML/JS/CSS separation & customHtml wrapping)', () => {
  it('(a) default project emits index.html, app.js, styles.css (with CODOCK_BASE_CSS), and wrangler.toml', async () => {
    const { files } = await buildWebDeployBundleFiles(makeWebProject());
    assert.deepEqual(
      Object.keys(files).sort(),
      ['app.js', 'index.html', 'styles.css', 'wrangler.toml']
    );
    assert.match(files['index.html'], /href="\.\/styles\.css"/);
    assert.match(files['index.html'], /src="\.\/app\.js"/);
    assert.ok(files['styles.css'].includes(CODOCK_BASE_CSS.trim().slice(0, 60)), 'styles.css must include CODOCK_BASE_CSS');
    assert.match(files['wrangler.toml'], /name = "deploy-test-app"/);

    // Also verify ZIP packaging contains all 4 files
    const zip = new JSZip();
    for (const [name, content] of Object.entries(files)) {
      zip.file(name, content);
    }
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    const parsed = await JSZip.loadAsync(buf);
    assert.ok(parsed.file('index.html'));
    assert.ok(parsed.file('app.js'));
    assert.ok(parsed.file('styles.css'));
    assert.ok(parsed.file('wrangler.toml'));
  });

  it('(b) customCss overrides default styles.css content', async () => {
    const customCss = 'body { background: #123456; color: #fafafa; }';
    const { files } = await buildWebDeployBundleFiles(makeWebProject({ customCss }));
    assert.equal(files['styles.css'], customCss);
  });

  it('(c) wraps fragment customHtml in a full HTML document with styles.css, app.js, and titlebar', async () => {
    const { files } = await buildWebDeployBundleFiles(
      makeWebProject({
        customHtml: '<main id="custom-frag"><h1>조각 HTML</h1></main>',
      })
    );
    const html = files['index.html'];
    assert.match(html, /^<!DOCTYPE html>/i);
    assert.match(html, /<html\b/i);
    assert.match(html, /<head>/i);
    assert.match(html, /<link rel="stylesheet" href="\.\/styles\.css" \/>/);
    assert.match(html, /<script src="\.\/app\.js"><\/script>/);
    assert.ok(html.includes('<main id="custom-frag"><h1>조각 HTML</h1></main>'));
    assert.match(html, /codock-titlebar/);

    // Full-document customHtml should not be double-wrapped
    const { files: fullDocFiles } = await buildWebDeployBundleFiles(
      makeWebProject({
        customHtml: '<!DOCTYPE html><html><head><title>Full</title></head><body><p>Full Doc</p></body></html>',
      })
    );
    const fullHtml = fullDocFiles['index.html'];
    assert.equal((fullHtml.match(/<!DOCTYPE html>/gi) || []).length, 1);
    assert.ok(fullHtml.includes('<p>Full Doc</p>'));
    assert.match(fullHtml, /codock-titlebar/);
  });

  it('(d) inlines asset:<id> data URIs in both index.html and styles.css', async () => {
    const pngDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const { files } = await buildWebDeployBundleFiles(
      makeWebProject({
        customHtml: '<img src="asset:logo-1" alt="logo" />',
        customCss: '.hero { background-image: url("asset:logo-1"); }',
        assets: [
          {
            id: 'logo-1',
            name: 'logo.png',
            kind: 'image',
            mimeType: 'image/png',
            dataUri: pngDataUri,
            sizeBytes: 68,
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      })
    );
    assert.ok(files['index.html'].includes(pngDataUri), 'index.html should inline asset data URI');
    assert.ok(!files['index.html'].includes('asset:logo-1'));
    assert.ok(files['styles.css'].includes(pngDataUri), 'styles.css should inline asset data URI');
    assert.ok(!files['styles.css'].includes('asset:logo-1'));
  });

  it('(e) ExportModal.tsx wires buildWebDeployBundleFiles and always writes styles.css to ZIP', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.match(src, /buildWebDeployBundleFiles\(project, \{ enforceDualRuntime \}\)/);
    assert.match(src, /zip\.file\('styles\.css',\s*files\['styles\.css'\]\)/);
    assert.match(src, /zip\.file\('index\.html',\s*files\['index\.html'\]\)/);
    assert.match(src, /zip\.file\('app\.js',\s*files\['app\.js'\]\)/);
    assert.match(src, /zip\.file\('wrangler\.toml',\s*files\['wrangler\.toml'\]\)/);
  });
});

describe('PR #52 Task 2: Flutter BDM CODOCK_EVC_COMPILER path verification', () => {
  it('resolveEvcCompilerStatus distinguishes unset, missing path, directory, and valid file', () => {
    // 1) Unset / blank
    for (const val of [undefined, null, '', '   ']) {
      const res = resolveEvcCompilerStatus(val);
      assert.equal(res.configured, false);
      assert.equal(res.status, 'unset');
      assert.equal(res.reason, FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON);
    }

    // 2) Missing path
    const missing = resolveEvcCompilerStatus('/nonexistent/evc-compiler', {
      existsSync: () => false,
      statSync: () => {
        throw new Error('should not stat missing path');
      },
    });
    assert.equal(missing.configured, false);
    assert.equal(missing.status, 'not-found');
    assert.equal(missing.path, '/nonexistent/evc-compiler');
    assert.match(missing.reason, /경로를 찾을 수 없습니다/);
    assert.ok(missing.reason.includes('/nonexistent/evc-compiler'));
    assert.match(missing.reason, /setx CODOCK_EVC_COMPILER/);

    // 3) Directory (not a file)
    const dirRes = resolveEvcCompilerStatus('/some/compiler-dir', {
      existsSync: () => true,
      statSync: () => ({ isFile: () => false }),
    });
    assert.equal(dirRes.configured, false);
    assert.equal(dirRes.status, 'not-file');
    assert.equal(dirRes.path, '/some/compiler-dir');
    assert.match(dirRes.reason, /실행 파일이 아닙니다/);
    assert.ok(dirRes.reason.includes('/some/compiler-dir'));
    assert.match(dirRes.reason, /setx CODOCK_EVC_COMPILER/);

    // 4) Valid file
    const okRes = resolveEvcCompilerStatus('  /usr/local/bin/evc-compiler  ', {
      existsSync: (p) => p === '/usr/local/bin/evc-compiler',
      statSync: () => ({ isFile: () => true }),
    });
    assert.equal(okRes.configured, true);
    assert.equal(okRes.status, 'ready');
    assert.equal(okRes.path, '/usr/local/bin/evc-compiler');
    assert.equal(okRes.reason, undefined);
  });

  it('exportFlutterBdm returns COMPILER_NOT_CONFIGURED (not EVC_COMPILE_FAILED) when path is missing or a directory', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-evc-path-test-'));
    const prev = process.env.CODOCK_EVC_COMPILER;
    try {
      // Missing path
      const missingBin = path.join(tmpDir, 'does-not-exist-evc');
      process.env.CODOCK_EVC_COMPILER = missingBin;
      const missingRes = await exportFlutterBdm(makeFlutterProject(), tmpDir);
      assert.equal(missingRes.ok, false);
      assert.equal(missingRes.errorCode, 'COMPILER_NOT_CONFIGURED');
      assert.match(missingRes.message, /경로를 찾을 수 없습니다/);
      assert.ok(missingRes.message.includes(missingBin));

      // Directory path
      process.env.CODOCK_EVC_COMPILER = tmpDir;
      const dirRes = await exportFlutterBdm(makeFlutterProject(), tmpDir);
      assert.equal(dirRes.ok, false);
      assert.equal(dirRes.errorCode, 'COMPILER_NOT_CONFIGURED');
      assert.match(dirRes.message, /실행 파일이 아닙니다/);
      assert.ok(dirRes.message.includes(tmpDir));
    } finally {
      if (prev === undefined) delete process.env.CODOCK_EVC_COMPILER;
      else process.env.CODOCK_EVC_COMPILER = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('getFlutterBdmAvailability surfaces custom evcCompilerReason while preserving default PR #48 guidance', () => {
    const customReason = `CODOCK_EVC_COMPILER 경로를 찾을 수 없습니다: /bad/path — ${FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON}`;
    const badPathAvail = getFlutterBdmAvailability({
      projectKind: 'bodock-flutter',
      isElectronEnv: true,
      evcCompilerConfigured: false,
      evcCompilerReason: customReason,
    });
    assert.equal(badPathAvail.available, false);
    assert.equal(badPathAvail.status, 'coming-soon-compiler');
    assert.equal(badPathAvail.badgeLabel, '준비 중');
    assert.equal(badPathAvail.reason, customReason);

    const defaultAvail = getFlutterBdmAvailability({
      projectKind: 'bodock-flutter',
      isElectronEnv: true,
      evcCompilerConfigured: false,
    });
    assert.equal(defaultAvail.reason, FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON);

    // Static wiring check in main.ts & ExportModal.tsx
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');
    assert.match(mainSrc, /evcCompilerReason:/);
    assert.match(modalSrc, /evcCompilerReason/);
  });
});
