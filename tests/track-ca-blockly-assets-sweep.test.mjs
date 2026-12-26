import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import JSZip from 'jszip';

import {
  validateBdmManifest,
  validateForStorePr,
} from '../dist-electron/sdk/bdm-manifest.js';
import {
  CODOCK_BASE_CSS,
} from '../dist-electron/sdk/ir-core.js';
import {
  DRAFT_RECOVERY_BACKUP_KEY,
  DRAFT_STORAGE_KEY,
  safeWriteLocalDraft,
} from '../dist-electron/sdk/project-resilience.js';
import {
  exportElectronApp,
} from '../dist-electron/electron/exporters/electronExporter.js';

const repoRoot = path.resolve(import.meta.dirname, '..');

const REQUIRED_BLOCKLY_MEDIA = [
  'sprites.png',
  'sprites.svg',
  'handclosed.cur',
  'handdelete.cur',
  'handopen.cur',
  'delete-icon.svg',
  'foldout-icon.svg',
  'resize-handle.svg',
  'dropdown-arrow.svg',
  'click.mp3',
  'delete.mp3',
  'disconnect.mp3',
  '1x1.gif',
];

function walkSourceFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const st = fs.statSync(dir);
  if (st.isDirectory()) {
    for (const entry of fs.readdirSync(dir)) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'dist-electron' || entry === '.git') continue;
      walkSourceFiles(path.join(dir, entry), out);
    }
  } else if (/\.(tsx?|mjs|cjs|js|css|html|json)$/.test(dir)) {
    out.push(dir);
  }
  return out;
}

test('CA-1: public/blockly/media bundles sprites.png and all Blockly media assets', () => {
  const publicMedia = path.join(repoRoot, 'public', 'blockly', 'media');
  const nodeMedia = path.join(repoRoot, 'node_modules', 'blockly', 'media');
  assert.ok(fs.existsSync(publicMedia), 'public/blockly/media directory must exist');

  for (const file of REQUIRED_BLOCKLY_MEDIA) {
    const pubFile = path.join(publicMedia, file);
    assert.ok(fs.existsSync(pubFile), `Missing bundled Blockly media file: ${file}`);
    const pubBuf = fs.readFileSync(pubFile);
    assert.ok(pubBuf.length > 0, `Empty Blockly media file: ${file}`);
    const srcFile = path.join(nodeMedia, file);
    if (fs.existsSync(srcFile)) {
      if (file.endsWith('.svg')) {
        assert.equal(
          pubBuf.toString('utf8').replace(/\r\n/g, '\n'),
          fs.readFileSync(srcFile, 'utf8').replace(/\r\n/g, '\n'),
          `Drift detected in public/blockly/media/${file}`
        );
      } else {
        assert.deepEqual(pubBuf, fs.readFileSync(srcFile), `Drift detected in public/blockly/media/${file}`);
      }
    }
  }

  // If dist/ is already built, also verify dist/blockly/media/sprites.png exists
  const distDir = path.join(repoRoot, 'dist');
  if (fs.existsSync(distDir)) {
    for (const file of REQUIRED_BLOCKLY_MEDIA) {
      const distFile = path.join(distDir, 'blockly', 'media', file);
      assert.ok(fs.existsSync(distFile), `Missing built dist/blockly/media/${file}`);
    }
  }
});

test('CA-1: zero occurrences of blockly-demo.appspot.com across source, config, and scripts', () => {
  const targets = ['src', 'sdk', 'electron', 'public', 'scripts', 'index.html', 'vite.config.ts', 'package.json'];
  for (const t of targets) {
    const files = walkSourceFiles(path.join(repoRoot, t));
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(
        content,
        /blockly-demo\.appspot\.com/i,
        `Forbidden external Blockly demo URL found in ${path.relative(repoRoot, file)}`,
      );
    }
  }
});

test('CA-1: BlocklyWorkspace configures local media path and pack-self-bdm bundles blockly/media', () => {
  const wsSrc = fs.readFileSync(path.join(repoRoot, 'src', 'logic', 'BlocklyWorkspace.tsx'), 'utf8');
  assert.match(wsSrc, /BLOCKLY_LOCAL_MEDIA_PATH\s*=\s*'\.\/blockly\/media\/'/);
  assert.match(wsSrc, /media:\s*BLOCKLY_LOCAL_MEDIA_PATH/);

  const packSrc = fs.readFileSync(path.join(repoRoot, 'scripts', 'pack-self-bdm.mjs'), 'utf8');
  assert.match(packSrc, /blockly\/media\/\$\{entry\}/);

  const compSrc = fs.readFileSync(path.join(repoRoot, 'src', 'builder', 'components', 'index.tsx'), 'utf8');
  assert.doesNotMatch(compSrc, /placehold\.co/i);
});

test('CA-2: 3-way tab sync guards (Blockly dispose/external sync, Monaco model isolation & ui.json guard, PreviewPane reset)', () => {
  const wsSrc = fs.readFileSync(path.join(repoRoot, 'src', 'logic', 'BlocklyWorkspace.tsx'), 'utf8');
  assert.match(wsSrc, /!disposed && workspaceRef\.current === ws/);
  assert.match(wsSrc, /lastEmittedXmlRef/);
  assert.match(wsSrc, /copyTimerRef/);

  const ceSrc = fs.readFileSync(path.join(repoRoot, 'src', 'editor', 'CodeEditor.tsx'), 'utf8');
  assert.match(ceSrc, /path=\{modelPath\}/);
  assert.match(ceSrc, /codockExtraLibRegistered/);
  assert.match(ceSrc, /isValidUiJsonObject/);

  const appSrc = fs.readFileSync(path.join(repoRoot, 'src', 'App.tsx'), 'utf8');
  assert.match(appSrc, /<PreviewPane\s+key=\{(?:projectSessionId|project\.meta\.id)\}/);
  assert.match(appSrc, /projectId=\{project\.meta\.id\}/);
  assert.match(appSrc, /migrateAndSanitizeProject\(loaded,\s*INITIAL_PROJECT\)/);
});

test('CA-2: multi-line starter preset text preserves newlines via .cd-text white-space: pre-line', () => {
  assert.match(CODOCK_BASE_CSS, /\.cd-text\s*\{[^}]*white-space:\s*pre-line/);
});

test('CA-2: validateBdmManifest & validateForStorePr harden schemaVersion, permissions, percent-encoded traversal, and widgets[]', () => {
  const baseValid = {
    schemaVersion: 3,
    id: 'demo-app',
    name: 'Demo App',
    version: '1.0.0',
    tier: 'third',
    entry: 'index.html',
    permissions: ['storage'],
  };

  assert.equal(validateBdmManifest(baseValid).length, 0);

  // Invalid schemaVersion
  assert.ok(validateBdmManifest({ ...baseValid, schemaVersion: 2 }).length > 0);

  // Percent-encoded traversal
  assert.ok(validateBdmManifest({ ...baseValid, entry: '%2e%2e/secret.html' }).length > 0);

  // widgets[] traversal & invalid span ordering & negative refreshSec
  const badWidgetsErrors = validateBdmManifest({
    ...baseValid,
    widgets: [
      {
        id: 'w-main',
        name: 'Widget',
        entry: '../escape.html',
        minSpanX: 4,
        maxSpanX: 2,
        refreshSec: -5,
      },
    ],
  });
  assert.ok(badWidgetsErrors.some((e) => e.includes('entry')));
  assert.ok(badWidgetsErrors.some((e) => e.includes('minSpanX')));
  assert.ok(badWidgetsErrors.some((e) => e.includes('refreshSec')));

  // Non-array permissions should not throw in validateForStorePr
  const nonArrayPerms = validateForStorePr({
    ...baseValid,
    permissions: 'storage',
  });
  assert.equal(nonArrayPerms.valid, false);

  // Bo-dock / Codock separation guard
  const codockRes = validateForStorePr({ ...baseValid, id: 'codock-studio' });
  assert.equal(codockRes.valid, false);
});

test('CA-2: exportElectronApp preserves full-document customHtml without double-wrapping and inlines asset: URIs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-ca-electron-'));
  try {
    const svgDataUri = 'data:image/svg+xml;base64,PHN2Zy8+';
    const results = await exportElectronApp(
      {
        meta: {
          id: 'custom-html-app',
          name: 'Custom HTML App',
          version: '1.0.0',
          projectKind: 'electron-app',
        },
        uiJson: '{}',
        tsCode: '',
        customHtml: '<!DOCTYPE html><html lang="ko"><head><title>Hi</title></head><body><img src="asset:hero-1" /></body></html>',
        assets: [
          {
            id: 'hero-1',
            name: 'hero.svg',
            kind: 'image',
            mimeType: 'image/svg+xml',
            dataUri: svgDataUri,
            sizeBytes: 8,
            createdAt: new Date().toISOString(),
          },
        ],
      },
      ['linux-x64'],
      tmpDir,
      false,
    );
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, true);
    const zip = await JSZip.loadAsync(fs.readFileSync(results[0].outputPath));
    const html = await zip.file('app/index.html').async('string');
    const doctypeCount = (html.match(/<!doctype html>/gi) || []).length;
    assert.equal(doctypeCount, 1, 'Full-document customHtml must not be double-wrapped');
    assert.ok(html.includes(svgDataUri), 'asset:hero-1 must be inlined into Electron index.html');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CA-2: safeWriteLocalDraft handles circular objects safely and preserves valid backup when primary is corrupt', () => {
  const map = new Map();
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };

  // Circular object must return error result rather than throwing
  const circular = { meta: { id: 'a' } };
  circular.self = circular;
  const circRes = safeWriteLocalDraft(storage, circular);
  assert.equal(circRes.ok, false);
  assert.equal(circRes.code, 'UNKNOWN');

  // Corrupt primary must NOT overwrite existing valid backup
  const goodBackup = JSON.stringify({ meta: { id: 'good', name: 'Good' } });
  storage.setItem(DRAFT_RECOVERY_BACKUP_KEY, goodBackup);
  storage.setItem(DRAFT_STORAGE_KEY, '{corrupt json!!!');

  const okRes = safeWriteLocalDraft(storage, { meta: { id: 'next', name: 'Next' } });
  assert.equal(okRes.ok, true);
  assert.equal(storage.getItem(DRAFT_RECOVERY_BACKUP_KEY), goodBackup);
});

test('CA-2: mobile/tablet responsive CSS (360~768px) enforces 44px touch targets and non-zero Blockly/Monaco height', () => {
  const studioCss = fs.readFileSync(path.join(repoRoot, 'src', 'styles', 'studio.css'), 'utf8');
  assert.match(studioCss, /\.ai-dock-tabs\s*\{[^}]*grid-template-columns:\s*1fr 1fr auto/);
  assert.match(studioCss, /\.code-editor-stage\s*\{\s*min-height:\s*280px/);
  assert.match(studioCss, /min-height:\s*44px/);

  const blocklyCss = fs.readFileSync(path.join(repoRoot, 'src', 'styles', 'blockly-entry.css'), 'utf8');
  assert.match(blocklyCss, /\.codock-blockly-stage\s*\{\s*min-height:\s*280px/);
  assert.match(blocklyCss, /\.codock-entry-cat-row[\s\S]*min-height:\s*44px/);

  const figmaCss = fs.readFileSync(path.join(repoRoot, 'src', 'styles', 'figma-builder.css'), 'utf8');
  assert.match(figmaCss, /\.fb-layer-row\.selected\s+\.fb-layer-del/);
  assert.match(figmaCss, /min-height:\s*44px/);
});

test('CA-2: Electron main, tunnelManager, ExportModal, and panels include defensive guards', () => {
  const mainSrc = fs.readFileSync(path.join(repoRoot, 'electron', 'main.ts'), 'utf8');
  assert.match(mainSrc, /previewWindow\.webContents\.setWindowOpenHandler/);
  assert.match(mainSrc, /previewWindow\.webContents\.on\('will-navigate'/);
  assert.match(mainSrc, /dialog\.showOpenDialog\(mainWindow,\s*opts\)/);
  assert.match(mainSrc, /Promise\.race\(\[\s*mcpServer\.stop/);

  const tunnelSrc = fs.readFileSync(path.join(repoRoot, 'electron', 'mcp', 'tunnelManager.ts'), 'utf8');
  assert.match(tunnelSrc, /rollingOutput/);

  const exportSrc = fs.readFileSync(path.join(repoRoot, 'src', 'panels', 'ExportModal.tsx'), 'utf8');
  const webBdmBrowserSrc = fs.readFileSync(path.join(repoRoot, 'sdk', 'web-bdm-browser.ts'), 'utf8');
  assert.match(exportSrc, /buildWebDeployBundleFiles\(project(?:,\s*\{[^}]*\})?\)/);
  assert.match(webBdmBrowserSrc, /name = \$\{JSON\.stringify\(sanitizeWranglerWorkerName\(project\.meta\.id\)\)\}/);
  assert.match(exportSrc, /!webCompat\.compatible/);
});
