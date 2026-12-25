import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 21 manifest URI, sync, autosave, preview, palette & Blockly audit regressions', () => {
  it('CDK-R21-01: validateBdmManifest and validateForStorePr reject unsafe icon/screenshot/url URIs', () => {
    const { validateBdmManifest, validateForStorePr } = require(path.join(ROOT, 'dist-electron/sdk/bdm-manifest.js'));
    const base = {
      schemaVersion: 3,
      id: 'safe-app',
      name: 'Safe App',
      version: '1.0.0',
      tier: 'third',
      kind: 'web',
      format: 'web.BDM',
      entry: 'index.html',
      permissions: ['toast'],
    };

    assert.deepEqual(
      validateBdmManifest({
        ...base,
        icon: 'https://example.com/icon.png',
        screenshots: ['assets/shot1.png', 'data:image/png;base64,AAAA'],
      }),
      []
    );

    for (const bad of [
      'javascript:alert(1)',
      'http://example.com/icon.png',
      'https://user:pass@example.com/icon.png',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'file:///etc/passwd',
      '../evil.png',
    ]) {
      const iconErrs = validateBdmManifest({ ...base, icon: bad });
      assert.ok(iconErrs.some((e) => e.includes('icon')), `must reject unsafe icon: ${bad}`);
      const shotErrs = validateBdmManifest({ ...base, screenshots: [bad] });
      assert.ok(shotErrs.some((e) => e.includes('screenshots[0]')), `must reject unsafe screenshot: ${bad}`);
    }

    const badUrl = validateForStorePr({ ...base, url: 'https://user:pass@example.com/app' });
    assert.equal(badUrl.valid, false);
    assert.ok(badUrl.errors.some((e) => e.includes('url')));
  });

  it('CDK-R21-02: compareSyncVersions guards non-finite timestamps', () => {
    const { compareSyncVersions } = require(path.join(ROOT, 'dist-electron/sdk/project-resilience.js'));
    assert.equal(
      compareSyncVersions({
        localHash: 'aaa',
        remoteHash: 'bbb',
        localSavedAtMs: Number.NaN,
        remoteModifiedAtMs: 2000,
      }),
      'in_sync'
    );
    assert.equal(
      compareSyncVersions({
        localHash: 'aaa',
        remoteHash: 'bbb',
        localSavedAtMs: 1000,
        remoteModifiedAtMs: Number.POSITIVE_INFINITY,
      }),
      'in_sync'
    );
  });

  it('CDK-R21-03: writeLocalDraftThrottled guards non-finite options.now', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/autosaveHelper.ts'), 'utf8');
    assert.ok(src.includes("typeof options?.now === 'number' && Number.isFinite(options.now)"));
  });

  it('CDK-R21-04: renderSandboxedPopupPreview rejects non-string previewHtml', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/sandboxedPopupPreview.ts'), 'utf8');
    assert.ok(src.includes("if (!popup || typeof previewHtml !== 'string') return false;"));
  });

  it('CDK-R21-05: computePaletteScrollTop guards non-finite padding', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/commandPaletteScroll.ts'), 'utf8');
    assert.ok(src.includes("typeof geo.padding === 'number' && Number.isFinite(geo.padding)"));
  });

  it('CDK-R21-06: blocklyAutoConnect guards non-finite bounding rectangles and overlap margin', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/logic/blocklyAutoConnect.ts'), 'utf8');
    assert.ok(src.includes('Number.isFinite(rect.left)'));
    assert.ok(src.includes('const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : DEFAULT_PLACEMENT_MARGIN;'));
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
