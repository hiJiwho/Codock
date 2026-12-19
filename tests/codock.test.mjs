import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validateForStorePr, inferPermissionsFromCode, resolveBodockWebModuleUrl } = require('../dist-electron/sdk/bdm-manifest.js');
const {
  buildWebBundleFiles,
  buildFlutterDartSource,
} = require('../dist-electron/electron/exporters/irTranspiler.js');

function makeBaseManifest(overrides = {}) {
  return {
    schemaVersion: 3,
    id: 'sample-widget',
    name: 'Sample Widget',
    version: '1.0.0',
    tier: 'third',
    kind: 'web',
    category: 'utility',
    description: 'A sample Bo-dock module for unit testing',
    author: 'codock-test',
    entry: 'index.html',
    permissions: [],
    ...overrides,
  };
}

describe('validateForStorePr', () => {
  it('returns auto-merge for Tier-3 manifest with safe permissions (toast, theme, storage)', () => {
    const result = validateForStorePr(
      makeBaseManifest({
        tier: 'third',
        permissions: ['toast', 'theme', 'storage'],
      })
    );
    assert.equal(result.valid, true);
    assert.equal(result.reviewPolicy, 'auto-merge');
    assert.deepEqual(result.errors, []);
  });

  for (const perm of ['neis', 'school', 'timetable', 'kv']) {
    it(`returns needs-maintainer-review for Tier-3 manifest with public API permission "${perm}"`, () => {
      const result = validateForStorePr(
        makeBaseManifest({
          tier: 'third',
          permissions: ['toast', perm],
        })
      );
      assert.equal(result.valid, true);
      assert.equal(result.reviewPolicy, 'needs-maintainer-review');
      assert.deepEqual(result.errors, []);
      assert.ok(result.warnings.length > 0);
    });
  }

  it('returns needs-maintainer-review for Tier-2 (second) manifest', () => {
    const result = validateForStorePr(
      makeBaseManifest({
        tier: 'second',
        kind: 'flutter',
        entry: 'main.dart',
        permissions: ['toast'],
      })
    );
    assert.equal(result.valid, true);
    assert.equal(result.reviewPolicy, 'needs-maintainer-review');
    assert.deepEqual(result.errors, []);
    assert.ok(result.warnings.length > 0);
  });

  for (const perm of ['fs', 'net', 'os', 'os.process']) {
    it(`rejects manifest with forbidden permission "${perm}"`, () => {
      const result = validateForStorePr(
        makeBaseManifest({
          tier: 'third',
          permissions: [perm],
        })
      );
      assert.equal(result.valid, false);
      assert.equal(result.reviewPolicy, 'rejected');
      assert.ok(result.errors.length > 0);
    });
  }

  for (const tier of ['system', 'first']) {
    it(`rejects manifest with restricted tier "${tier}"`, () => {
      const result = validateForStorePr(
        makeBaseManifest({
          tier,
          kind: tier === 'system' ? 'sys' : 'flutter',
        })
      );
      assert.equal(result.valid, false);
      assert.equal(result.reviewPolicy, 'rejected');
      assert.ok(result.errors.length > 0);
    });
  }

  for (const prefix of ['sys-', 'mod-']) {
    it(`rejects manifest with reserved id prefix "${prefix}"`, () => {
      const result = validateForStorePr(
        makeBaseManifest({
          id: `${prefix}custom-app`,
        })
      );
      assert.equal(result.valid, false);
      assert.equal(result.reviewPolicy, 'rejected');
      assert.ok(result.errors.length > 0);
    });
  }

  it('rejects manifest with required: true', () => {
    const result = validateForStorePr(
      makeBaseManifest({
        required: true,
      })
    );
    assert.equal(result.valid, false);
    assert.equal(result.reviewPolicy, 'rejected');
    assert.ok(result.errors.length > 0);
  });

  it('inferPermissionsFromCode flags codock.node.*, codock.net.*, codock.os.* so Store PR rejects them', () => {
    const perms = inferPermissionsFromCode(
      'codock.toast("hi"); codock.node.readFile("a"); codock.net.fetch("x"); codock.os.platform();'
    );
    assert.ok(perms.includes('toast'));
    assert.ok(perms.includes('fs'));
    assert.ok(perms.includes('net'));
    assert.ok(perms.includes('os'));
    const res = validateForStorePr(makeBaseManifest({ permissions: perms }));
    assert.equal(res.valid, false);
    assert.equal(res.reviewPolicy, 'rejected');
  });

  it('rejects standalone codock.os.* usage (bare "os" permission) instead of marking needs-maintainer-review', () => {
    const perms = inferPermissionsFromCode('await codock.os.clipboardSet("hi");');
    assert.deepEqual(perms, ['os']);
    const res = validateForStorePr(makeBaseManifest({ permissions: perms }));
    assert.equal(res.valid, false);
    assert.equal(res.reviewPolicy, 'rejected');
  });

  it('default STARTER_TS_CODE in App.tsx uses only safe permissions and passes Store PR auto-merge', async () => {
    const fs = await import('node:fs');
    const appSrc = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
    const match = appSrc.match(/const STARTER_TS_CODE = `([\s\S]*?)`;/);
    assert.ok(match, 'STARTER_TS_CODE should exist in src/App.tsx');
    const perms = inferPermissionsFromCode(match[1]);
    assert.ok(!perms.includes('kv'), 'starter code must not trigger kv permission');
    assert.ok(!perms.includes('os'), 'starter code must not trigger os permission');
    const res = validateForStorePr(makeBaseManifest({ permissions: perms }));
    assert.equal(res.valid, true);
    assert.equal(res.reviewPolicy, 'auto-merge');
  });
});

describe('irTranspiler', () => {
  const freeCanvasTree = JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      props: { background: '#0A0D14', padding: 20, gap: 12 },
      nodes: ['canvas_1'],
    },
    canvas_1: {
      type: { resolvedName: 'FreeCanvas' },
      props: { compId: 'board_main', height: 420, background: '#0B1220', radius: 14 },
      nodes: ['item_text', 'item_btn'],
    },
    item_text: {
      type: { resolvedName: 'FreeItem' },
      props: {
        compId: 'lbl_hello',
        kind: 'text',
        x: 24,
        y: 36,
        width: 200,
        height: 44,
        text: 'Hello FreeCanvas',
      },
    },
    item_btn: {
      type: { resolvedName: 'FreeItem' },
      props: {
        compId: 'btn_go',
        kind: 'button',
        x: 120,
        y: 160,
        width: 140,
        height: 48,
        text: 'Run Action',
      },
    },
  });

  const widgetTree = JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      props: { background: '#111827', padding: 12, gap: 8 },
      nodes: ['w_text'],
    },
    w_text: {
      type: { resolvedName: 'CodockText' },
      props: { compId: 'widget_title', text: 'Home Widget Summary', fontSize: 16, bold: true },
    },
  });

  it('buildWebBundleFiles renders FreeCanvas with position:relative and FreeItem with position:absolute', () => {
    const bundle = buildWebBundleFiles({
      id: 'free-canvas-demo',
      name: 'Free Canvas Demo',
      projectKind: 'bodock-web',
      uiJson: freeCanvasTree,
      tsCode: 'codock.toast("ready");',
    });

    assert.match(bundle.html, /id="board_main"[^>]*style="[^"]*position:relative;/);
    assert.match(bundle.html, /id="lbl_hello"[^>]*style="[^"]*position:absolute;left:24px;top:36px;width:200px;height:44px;/);
    assert.match(bundle.html, /<button id="btn_go"[^>]*style="[^"]*position:absolute;left:120px;top:160px;width:140px;height:48px;/);
    assert.ok(bundle.html.includes('Hello FreeCanvas'));
    assert.ok(bundle.html.includes('Run Action'));
  });

  it('buildFlutterDartSource renders FreeCanvas/FreeItem as Stack/Positioned', () => {
    const dart = buildFlutterDartSource({
      id: 'free-canvas-flutter',
      name: 'Free Canvas Flutter',
      projectKind: 'bodock-flutter',
      uiJson: freeCanvasTree,
      tsCode: '',
    });

    assert.ok(dart.includes('child: Stack('));
    assert.ok(dart.includes('Positioned(left: 24.0, top: 36.0, width: 200.0, height: 44.0,'));
    assert.ok(dart.includes('Positioned(left: 120.0, top: 160.0, width: 140.0, height: 48.0,'));
    assert.ok(dart.includes('Widget buildWidget([Map<String, dynamic> params = const <String, dynamic>{}]) => const _CodockGeneratedApp();'));
    assert.ok(!dart.includes('class _CodockGeneratedWidget'));
  });

  it('buildFlutterDartSource generates _CodockGeneratedWidget and buildWidget when widgetUiJson is passed', () => {
    const dart = buildFlutterDartSource({
      id: 'widget-flutter',
      name: 'Widget Flutter',
      projectKind: 'bodock-flutter',
      uiJson: freeCanvasTree,
      widgetUiJson: widgetTree,
      tsCode: '',
    });

    assert.ok(dart.includes('class _CodockGeneratedWidget extends StatefulWidget'));
    assert.ok(dart.includes('Widget buildWidget([Map<String, dynamic> params = const <String, dynamic>{}]) => const _CodockGeneratedWidget();'));
    assert.ok(dart.includes('Home Widget Summary'));
  });

  it('ExportModal.tsx includes widget_ir.json in browser .flutter.BDM export when widgetEnabled is true', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/panels/ExportModal.tsx'), 'utf8');
    assert.ok(src.includes("zip.file('widget_ir.json', project.widgetUiJson)"));
  });
});

describe('resolveBodockWebModuleUrl (Architecture Unification)', () => {
  it('routes system modules exclusively to *.sys.mod.bodock.753210.xyz', () => {
    assert.equal(
      resolveBodockWebModuleUrl('sys-webview', 'system'),
      'https://webview.sys.mod.bodock.753210.xyz'
    );
    assert.equal(
      resolveBodockWebModuleUrl('auth', 'system'),
      'https://auth.sys.mod.bodock.753210.xyz'
    );
  });

  it('routes first-party and user modules to https://fast.bodock.753210.xyz/?module=<id>', () => {
    assert.equal(
      resolveBodockWebModuleUrl('meal-notifier', 'first'),
      'https://fast.bodock.753210.xyz/?module=meal-notifier'
    );
    assert.equal(
      resolveBodockWebModuleUrl('class.basic.timer', 'first'),
      'https://fast.bodock.753210.xyz/?module=class.basic.timer'
    );
    assert.equal(
      resolveBodockWebModuleUrl('class-timer', 'second'),
      'https://fast.bodock.753210.xyz/?module=class-timer'
    );
    assert.equal(
      resolveBodockWebModuleUrl('community-board', 'third'),
      'https://fast.bodock.753210.xyz/?module=community-board'
    );
  });
});
