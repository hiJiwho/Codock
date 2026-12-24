import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import JSZip from 'jszip';

const require = createRequire(import.meta.url);
const { resolveUpdaterConfig } = require('../dist-electron/electron/updater.js');
const { buildWebBdmWidgetHtml, buildFlutterDartSource } = require('../dist-electron/sdk/ir-core.js');

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 11 Deep Audit Regressions', () => {
  it('CDK-R11-01: resolveUpdaterConfig accepts only HTTPS feedUrl without embedded credentials', () => {
    const okCfg = resolveUpdaterConfig(
      { CODOCK_ENABLE_AUTO_UPDATE: 'true', CODOCK_AUTO_UPDATE_URL: 'https://updates.example.com/codock/' },
      true,
    );
    assert.equal(okCfg.feedUrl, 'https://updates.example.com/codock/');

    const httpCfg = resolveUpdaterConfig(
      { CODOCK_ENABLE_AUTO_UPDATE: 'true', CODOCK_AUTO_UPDATE_URL: 'http://insecure.example.com/' },
      true,
    );
    assert.equal(httpCfg.feedUrl, null);

    const fileCfg = resolveUpdaterConfig(
      { CODOCK_ENABLE_AUTO_UPDATE: 'true', CODOCK_AUTO_UPDATE_URL: 'file:///etc/passwd' },
      true,
    );
    assert.equal(fileCfg.feedUrl, null);

    const userInfoCfg = resolveUpdaterConfig(
      { CODOCK_ENABLE_AUTO_UPDATE: 'true', CODOCK_AUTO_UPDATE_URL: 'https://user:pass@updates.example.com/' },
      true,
    );
    assert.equal(userInfoCfg.feedUrl, null);
  });

  it('CDK-R11-02: antigravityBridge checks isFile() when resolving antigravity binary and has no duplicate delete in killAll', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron', 'cli', 'antigravityBridge.ts'), 'utf8');
    assert.ok(src.includes('fs.statSync(c).isFile()'), 'resolveAntigravityBinary must check isFile()');
    const killAllMatch = src.match(/killAll\(\): void \{[\s\S]*?\n  \}/);
    assert.ok(killAllMatch, 'killAll method must exist');
    const deletes = killAllMatch[0].match(/this\.sessions\.delete\(id\)/g) || [];
    assert.equal(deletes.length, 1, 'killAll should delete each session id once');
  });

  it('CDK-R11-03: buildWebBdmWidgetHtml escapes U+2028/U+2029 and < inside inline moduleId script', () => {
    const html = buildWebBdmWidgetHtml({
      moduleId: 'mod</script>\u2028\u2029test',
      widgetBundleHtml: '<!doctype html><html><head></head><body><div>hi</div></body></html>',
      widgetCss: '',
      mainJs: '',
    });
    assert.ok(!html.includes('</script>\u2028'), 'must escape </script> and line separators');
    assert.ok(html.includes('\\u003c/script>'), 'must escape < as \\u003c');
    assert.ok(html.includes('\\u2028\\u2029'), 'must escape U+2028 and U+2029');
  });

  it('EVC widget regression: CodockSelect cycle + Korean/emoji + widget_ir.json emit valid Dart', () => {
    const uiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { background: '#0A0D14', padding: 16 }, nodes: ['sel1', 'txt1'] },
      sel1: { type: { resolvedName: 'CodockSelect' }, props: { compId: 'mealType', options: ['조식', '중식', '석식'] }, parent: 'ROOT', nodes: [] },
      txt1: { type: { resolvedName: 'CodockText' }, props: { compId: 'out', text: '급식 🍱' }, parent: 'ROOT', nodes: [] },
    });
    const widgetUiJson = JSON.stringify({
      ROOT: { type: { resolvedName: 'PageContainer' }, isCanvas: true, props: { background: '#111827', padding: 8 }, nodes: ['wt1'] },
      wt1: { type: { resolvedName: 'CodockText' }, props: { compId: 'wt1', text: '위젯 🍚' }, parent: 'ROOT', nodes: [] },
    });
    const dart = buildFlutterDartSource({
      id: 'r11_select_widget',
      name: 'R11 Select Widget',
      uiJson,
      widgetUiJson,
      tsCode: "codock.ui.onChange('mealType', (v) => { codock.ui.setText('out', '선택: ' + v); });",
    });
    assert.ok(dart.includes('ElevatedButton('), 'CodockSelect renders cycling ElevatedButton');
    assert.ok(dart.includes('_CodockGeneratedWidget'), 'widgetUiJson emits custom widget class');
    assert.ok(dart.includes('조식') && dart.includes('🍱'), 'preserves Korean and emoji strings');
  });

  it('Fixtures regression: both bridge-e2e-app and smoke-app render ElevatedButtons and XVC bytecode', async () => {
    for (const [name, minButtons] of [['bridge-e2e-app.flutter.BDM', 4], ['smoke-app.flutter.BDM', 1]]) {
      const zip = await JSZip.loadAsync(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', name)));
      const evc = await zip.file('module.evc').async('nodebuffer');
      assert.deepEqual(Array.from(evc.subarray(0, 4)), [0x58, 0x56, 0x43, 0x00]);
      const dart = await zip.file('lib/main.dart').async('string');
      const btns = dart.match(/ElevatedButton\(/g) || [];
      assert.ok(btns.length >= minButtons, `${name} must render >= ${minButtons} ElevatedButtons`);
      assert.ok(dart.includes("_stateText['statusText']"), `${name} must render statusText`);
    }
  });
});
