import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 19 panels, IPC & helper audit regressions', () => {
  it('CDK-R19-01: AssetStudioPanel guards Audio playback with isSafeAssetDataUri', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/panels/AssetStudioPanel.tsx'), 'utf8');
    assert.ok(src.includes('isSafeAssetDataUri,'));
    assert.ok(src.includes('if (!isSafeAssetDataUri(asset.dataUri))'));
    assert.ok(src.indexOf('if (!isSafeAssetDataUri(asset.dataUri))') < src.indexOf('new Audio(asset.dataUri)'));
  });

  it('CDK-R19-02: McpPanel guards copyText against empty values and disables empty copy buttons', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/panels/McpPanel.tsx'), 'utf8');
    assert.ok(src.includes('if (!text) {'));
    assert.ok(src.includes('disabled={!activeEndpoint}'));
    assert.ok(src.includes('disabled={!status.token}'));
    assert.ok(src.includes('disabled={!clientConfigSnippet}'));
  });

  it('CDK-R19-03: electron/main.ts shell:openPath rejects NUL bytes and checks realpathSync against allowed roots', () => {
    const src = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8');
    assert.ok(src.includes("targetPath.includes('\\0')"));
    assert.ok(src.includes('const realTarget = fs.realpathSync(resolvedTarget);'));
    assert.ok(src.includes('if (!isPathWithinAllowedRoots(realTarget, allowedRoots))'));
    assert.ok(src.includes('shell.showItemInFolder(realTarget);'));
    assert.ok(src.includes('await shell.openPath(realTarget);'));
  });

  it('CDK-R19-04: ProjectSettingsModal clampSpan checks Number.isFinite before Math.min/Math.max', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/panels/ProjectSettingsModal.tsx'), 'utf8');
    assert.ok(src.includes('Number.isFinite(v) ? Math.max(1, Math.min(6, Math.round(v) || 1)) : 1'));
  });

  it('CDK-R19-05: exportResultHelpers guards falsy result in getElectronRuntimeFallbackAction', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/panels/exportResultHelpers.ts'), 'utf8');
    assert.ok(src.includes("if (!result || result.ok || result.errorCode !== 'RUNTIME_DOWNLOAD_FAILED')"));
  });

  it('preserves exact SHA-256 of published Round 10/15 .flutter.BDM fixtures', () => {
    const expected = {
      'bridge-e2e-app.flutter.BDM': '82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597',
      'smoke-app.flutter.BDM': 'afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8',
    };
    for (const [name, hash] of Object.entries(expected)) {
      const buf = fs.readFileSync(path.join(ROOT, 'tests/fixtures', name));
      const actual = crypto.createHash('sha256').update(buf).digest('hex');
      assert.equal(actual, hash, `${name} SHA-256 must remain unchanged`);
    }
  });
});
