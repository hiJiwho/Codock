import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildWebTitlebarHtml } = require('../dist-electron/sdk/titlebar-spec.js');

const ROOT = path.resolve(import.meta.dirname, '..');

describe('Codock Round 18 UI core, utils & SDK audit regressions', () => {
  it('CDK-R18-01: titlebar escapeHtmlText escapes single quotes and coerces null/undefined safely', () => {
    const html = buildWebTitlebarHtml("Kim's <App> & \"Title\"");
    assert.ok(html.includes('Kim&#39;s &lt;App&gt; &amp; &quot;Title&quot;'));
    assert.ok(!html.includes("Kim's"));
  });

  it('CDK-R18-02 & 03: googleDriveSync guards OAuth URL parsing, validates plain-object meta, and clamps safeId', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/googleDriveSync.ts'), 'utf8');
    assert.ok(src.includes('url = new URL(window.location.href);'));
    assert.ok(src.includes('Array.isArray(parsed)'));
    assert.ok(src.includes('Array.isArray(parsed.meta)'));
    assert.ok(src.includes(".replace(/^-+|-+$/g, '')"));
    assert.ok(src.includes('.slice(0, 64)'));
  });

  it('CDK-R18-04: useModalA11y guards empty-focusable dialog.focus() in try/catch', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/useModalA11y.ts'), 'utf8');
    assert.match(src, /if \(focusables\.length === 0\)[\s\S]*?try\s*\{\s*dialogRef\.current\.focus\(\);\s*\}\s*catch/);
  });

  it('CDK-R18-05: uiTreeUtils validates type.resolvedName and displayName are strings', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/uiTreeUtils.ts'), 'utf8');
    assert.ok(src.includes("typeof node.type.resolvedName === 'string'"));
    assert.ok(src.includes("typeof node.displayName === 'string'"));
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
