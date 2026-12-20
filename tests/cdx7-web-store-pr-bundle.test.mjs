import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const ROOT = path.resolve(import.meta.dirname, '..');

const {
  buildBrowserStorePrBundle,
  buildStorePrCommand,
} = require('../dist-electron/sdk/web-bdm-browser.js');
const { exportWebBdm } = require('../dist-electron/electron/exporters/webBdmExporter.js');
const { createMealNotifierProject } = require('../dist-electron/sdk/starter-templates.js');
const { validateForStorePr } = require('../dist-electron/sdk/bdm-manifest.js');

describe('CDX-7: Web Store PR bundle ZIP (third/<id>/manifest.json + index.html) & PR command copy', () => {
  it('builds a valid third/<id>/ ZIP containing manifest.json, index.html, styles.css, app.js, and widget files', async () => {
    const project = createMealNotifierProject();
    const res = await buildBrowserStorePrBundle(project);

    assert.equal(res.ok, true, res.ok ? '' : res.message);
    assert.equal(res.bundleDir, `third/${project.meta.id}`);
    assert.equal(res.filename, `${project.meta.id}-store-pr.zip`);
    assert.equal(res.manifest.tier, 'third');
    assert.equal(res.manifest.schemaVersion, 3);
    assert.equal(validateForStorePr(res.manifest).valid, true);

    const buf = await res.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const loaded = await JSZip.loadAsync(buf);
    const entryNames = Object.keys(loaded.files)
      .filter((k) => !loaded.files[k].dir)
      .sort();

    assert.ok(entryNames.includes(`third/${project.meta.id}/manifest.json`));
    assert.ok(entryNames.includes(`third/${project.meta.id}/index.html`));
    assert.ok(entryNames.includes(`third/${project.meta.id}/styles.css`));
    assert.ok(entryNames.includes(`third/${project.meta.id}/app.js`));
    assert.ok(entryNames.includes(`third/${project.meta.id}/widget.html`));
    assert.ok(entryNames.includes(`third/${project.meta.id}/widget.css`));

    for (const name of entryNames) {
      assert.ok(
        name.startsWith(`third/${project.meta.id}/`),
        `Unexpected root entry outside third/<id>/: ${name}`
      );
    }

    const manifestText = await loaded.file(`third/${project.meta.id}/manifest.json`).async('string');
    const parsedManifest = JSON.parse(manifestText);
    assert.equal(parsedManifest.id, project.meta.id);
    assert.equal(parsedManifest.entry, 'index.html');

    const indexHtml = await loaded.file(`third/${project.meta.id}/index.html`).async('string');
    assert.match(indexHtml, /<!DOCTYPE html>/i);
    assert.ok(indexHtml.includes(project.meta.name));
  });

  it('matches desktop storePrFolder file contents byte-for-byte under third/<id>/', async () => {
    const project = createMealNotifierProject();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-cdx7-'));
    try {
      const desktopRes = await exportWebBdm(project, tmpDir, { storePrFolder: true });
      assert.equal(desktopRes.ok, true, desktopRes.message);
      const desktopStoreDir = desktopRes.outputPath;
      assert.ok(desktopStoreDir && fs.existsSync(desktopStoreDir));

      const webRes = await buildBrowserStorePrBundle(project);
      assert.equal(webRes.ok, true, webRes.ok ? '' : webRes.message);
      const webZip = await JSZip.loadAsync(
        await webRes.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
      );

      for (const relFile of ['manifest.json', 'index.html', 'styles.css', 'app.js', 'widget.html', 'widget.css']) {
        const desktopContent = fs.readFileSync(path.join(desktopStoreDir, relFile), 'utf8');
        const webEntry = webZip.file(`third/${project.meta.id}/${relFile}`);
        assert.ok(webEntry, `Missing ${relFile} in web Store PR ZIP`);
        const webContent = await webEntry.async('string');
        assert.equal(webContent, desktopContent, `Mismatch on ${relFile}`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects forbidden Store PR permissions (codock.node / codock.net / codock.os) and flutter projects', async () => {
    const base = createMealNotifierProject();

    const forbiddenRes = await buildBrowserStorePrBundle({
      ...base,
      tsCode: `${base.tsCode}\nawait codock.node.readFile('/etc/passwd');`,
    });
    assert.equal(forbiddenRes.ok, false);
    assert.match(forbiddenRes.message, /Store PR 검증 실패/);
    assert.match(forbiddenRes.message, /금지 권한/);

    const flutterRes = await buildBrowserStorePrBundle({
      ...base,
      meta: { ...base.meta, projectKind: 'bodock-flutter' },
    });
    assert.equal(flutterRes.ok, false);
    assert.match(flutterRes.message, /Flutter/);
  });

  it('builds deterministic gh pr create commands for web.BDM and flutter.BDM targets', () => {
    const webCmd = buildStorePrCommand({
      id: 'class-meal-alarm',
      version: '1.2.0',
      projectKind: 'bodock-web',
    });
    assert.equal(
      webCmd,
      'gh pr create --repo hiJiwho/Bodock-store --title "feat(store): add class-meal-alarm (1.2.0)" --body "Submitted via Codock Studio (web.BDM)"'
    );

    const flutterCmd = buildStorePrCommand({
      id: 'class-timer',
      version: '0.5.0',
      projectKind: 'bodock-flutter',
    });
    assert.equal(
      flutterCmd,
      'gh pr create --repo hiJiwho/Bodock-store --title "feat(store): add class-timer (0.5.0)" --body "Submitted via Codock Studio (flutter.BDM)"'
    );
  });

  it('enables Store PR bundle ZIP download and PR command copy on web in ExportModal without desktop-only block', () => {
    const exportSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8');

    assert.doesNotMatch(
      exportSrc,
      /Store PR 폴더 내보내기는 데스크톱 앱에서만 가능합니다\./,
      'Web Store PR bundle export must no longer be blocked as desktop-only'
    );
    assert.match(exportSrc, /buildBrowserStorePrBundle\(/);
    assert.match(exportSrc, /buildStorePrCommand\(/);
    assert.match(exportSrc, /data-testid="codock-export-store-pr-bundle-btn"/);
    assert.match(exportSrc, /data-testid="codock-export-store-pr-cmd-btn"/);
    assert.match(exportSrc, /Store PR 번들 \(\.zip\)/);
    assert.match(exportSrc, /third\/<id>\/manifest\.json \+ index\.html Store PR 번들 ZIP 다운로드/);
    // Login gate from CDX-1 must remain intact
    assert.match(exportSrc, /Bo-dock Store PR 제출은 Google 로그인 후 이용할 수 있습니다\./);
  });
});
