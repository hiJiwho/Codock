import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const exportModalPath = path.resolve(process.cwd(), 'src/panels/ExportModal.tsx');
const src = fs.readFileSync(exportModalPath, 'utf8');

test('ExportModal locks Electron platform and autoDownloadRuntime checkboxes while busy', () => {
  const platformIdx = src.indexOf('name={`export-platform-${p.id}`}');
  assert.ok(platformIdx >= 0, 'platform checkbox should exist');
  const platformSlice = src.slice(platformIdx, platformIdx + 200);
  assert.match(platformSlice, /disabled=\{busy \|\| !electronCheck\.allowed\}/);

  const runtimeIdx = src.indexOf('name="autoDownloadRuntime"');
  assert.ok(runtimeIdx >= 0, 'autoDownloadRuntime checkbox should exist');
  const runtimeSlice = src.slice(runtimeIdx, runtimeIdx + 200);
  assert.match(runtimeSlice, /disabled=\{busy \|\| !electronCheck\.allowed\}/);
});

test('ExportModal exposes aria-busy on all 6 export action buttons', () => {
  const handlers = [
    'onClick={runWebBdm}',
    'onClick={runFlutterBdm}',
    'onClick={() => void runElectronExport()}',
    'onClick={runFlutterStandaloneApp}',
    'onClick={runWebDeployBundle}',
    'onClick={runStorePrFolder}',
  ];

  for (const handler of handlers) {
    const idx = src.indexOf(handler);
    assert.ok(idx >= 0, `expected handler ${handler}`);
    const buttonSlice = src.slice(Math.max(0, idx - 420), idx + handler.length);
    assert.match(buttonSlice, /aria-busy=\{busy\}/, `button for ${handler} should expose aria-busy={busy}`);
  }
});

test('ExportModal guards copyStorePrCmd against post-unmount notify and marks store validation errors with role="alert"', () => {
  const copyIdx = src.indexOf('const copyStorePrCmd = async () =>');
  assert.ok(copyIdx >= 0, 'copyStorePrCmd should exist');
  const copySlice = src.slice(copyIdx, copyIdx + 550);
  assert.match(copySlice, /const copied = await copyTextToClipboard\(cmd\);\s*if \(!isMountedRef\.current\) return;/);

  const errIdx = src.indexOf('storeValidation.result.errors.map');
  assert.ok(errIdx >= 0, 'storeValidation errors block should exist');
  const errSlice = src.slice(errIdx, errIdx + 200);
  assert.match(errSlice, /role="alert"/);
});
