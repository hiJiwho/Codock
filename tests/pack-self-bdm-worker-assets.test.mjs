import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import {
  resolveAuxiliaryBundlePath,
  extractReferencedRelativeAssets,
  findMissingReferencedAssets,
} from '../scripts/pack-self-bdm.mjs';

const ROOT = process.cwd();

describe('pack-self-bdm: Monaco Web Worker packaging & relative asset integrity', () => {
  it('resolves Vite auxiliary worker outputs relative to the inlined entry chunk directory', () => {
    assert.equal(
      resolveAuxiliaryBundlePath('assets/index-abc123.js', 'assets/ts.worker-def456.js'),
      'ts.worker-def456.js',
    );
    assert.equal(
      resolveAuxiliaryBundlePath('assets/index-abc123.js', 'assets/editor.worker-xyz.js'),
      'editor.worker-xyz.js',
    );
    assert.equal(
      resolveAuxiliaryBundlePath('assets/index-abc123.js', 'assets/nested/helper.wasm'),
      'nested/helper.wasm',
    );
    assert.equal(
      resolveAuxiliaryBundlePath('index-abc123.js', 'ts.worker-def456.js'),
      'ts.worker-def456.js',
    );
  });

  it('extracts relative asset references from HTML markup and inline script new URL() calls', () => {
    const sampleHtml = `<!doctype html>
<html>
<head>
  <link rel="icon" href="data:image/png;base64,AAAA" />
  <link rel="stylesheet" href="https://example.com/ext.css" />
  <img src="./blockly/media/sprites.png" />
</head>
<body>
  <script>
    const selfUrl = new URL("assets/index-C-Fjrk5C.js", document.baseURI).href;
    new Worker("" + new URL("editor.worker-BahPtb1w.js", document.baseURI).href);
    new Worker("" + new URL("ts.worker-ZsO55BPK.js", document.baseURI).href);
    new URL("https://cdn.example.com/ignored.js", document.baseURI);
  </script>
</body>
</html>`;

    const refs = extractReferencedRelativeAssets(sampleHtml, {
      ignoredPaths: ['assets/index-C-Fjrk5C.js'],
    });
    assert.deepEqual(refs, [
      'blockly/media/sprites.png',
      'editor.worker-BahPtb1w.js',
      'ts.worker-ZsO55BPK.js',
    ]);

    const missingBefore = findMissingReferencedAssets(
      sampleHtml,
      ['manifest.json', 'index.html', 'blockly/media/sprites.png'],
      { ignoredPaths: ['assets/index-C-Fjrk5C.js'] },
    );
    assert.deepEqual(missingBefore, [
      'editor.worker-BahPtb1w.js',
      'ts.worker-ZsO55BPK.js',
    ]);

    const missingAfter = findMissingReferencedAssets(
      sampleHtml,
      [
        'manifest.json',
        'index.html',
        'blockly/media/sprites.png',
        'editor.worker-BahPtb1w.js',
        'ts.worker-ZsO55BPK.js',
      ],
      { ignoredPaths: ['assets/index-C-Fjrk5C.js'] },
    );
    assert.deepEqual(missingAfter, []);
  });

  it('verifies release/codock.web.BDM (when built) contains all 5 Monaco workers and zero missing referenced assets', async () => {
    const bdmPath = path.join(ROOT, 'release', 'codock.web.BDM');
    if (!fs.existsSync(bdmPath)) {
      return;
    }

    const zip = await JSZip.loadAsync(fs.readFileSync(bdmPath));
    const entries = Object.keys(zip.files);
    const htmlEntry = zip.file('index.html');
    assert.ok(htmlEntry, 'codock.web.BDM must contain index.html');
    const html = await htmlEntry.async('string');

    // Ignore Vite's self-referential IIFE entry chunk polyfill (assets/index-*.js)
    const entryPolyfillMatches = Array.from(
      html.matchAll(/\bnew\s+URL\(\s*["'](assets\/index-[^"']+\.js)["']\s*,/g),
      (m) => m[1],
    );

    const missing = findMissingReferencedAssets(html, entries, {
      ignoredPaths: entryPolyfillMatches,
    });
    assert.deepEqual(
      missing,
      [],
      `codock.web.BDM index.html references missing asset(s): ${missing.join(', ')}`,
    );

    for (const workerPrefix of ['editor.worker-', 'json.worker-', 'css.worker-', 'html.worker-', 'ts.worker-']) {
      const matched = entries.find((e) => e.startsWith(workerPrefix) && e.endsWith('.js'));
      assert.ok(matched, `codock.web.BDM must bundle Monaco worker matching ${workerPrefix}*.js`);
      const content = await zip.file(matched).async('nodebuffer');
      assert.ok(content.length > 0, `Bundled worker ${matched} must be non-empty`);
    }
  });
});
