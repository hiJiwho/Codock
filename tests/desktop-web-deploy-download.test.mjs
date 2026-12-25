import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf8').replace(/\r\n/g, '\n');
const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron/preload.ts'), 'utf8').replace(/\r\n/g, '\n');
const exportModalSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf8').replace(/\r\n/g, '\n');

const {
  resolveCollisionSafePath,
  sanitizeExportFilename,
  writeBufferAtomic,
} = require('../dist-electron/electron/exporters/exportSafety.js');

describe('Desktop web-deploy / archive atomic download fix (Sp11 .tmp regression)', () => {
  it('registers Electron will-download with collision-safe setSavePath and done listener in main.ts', () => {
    assert.match(mainSrc, /function attachMainDownloadHandler\(win:\s*BrowserWindow\)/);
    assert.match(mainSrc, /sess\.on\('will-download'/);
    assert.match(mainSrc, /item\.setSavePath\(savePath\)/);
    assert.match(mainSrc, /item\.once\('done'/);
    assert.match(mainSrc, /attachMainDownloadHandler\(mainWindow\)/);
  });

  it('exposes privileged export:saveArchive IPC using writeBufferAtomic and requireMainSender', () => {
    assert.match(mainSrc, /ipcMain\.handle\(\s*'export:saveArchive'/);
    assert.match(mainSrc, /requireMainSender\(event,\s*'export:saveArchive'\)/);
    assert.match(mainSrc, /writeBufferAtomic\(outputPath,\s*buf\)/);
    assert.match(mainSrc, /app\.getPath\('downloads'\)/);
    assert.match(preloadSrc, /saveArchive:\s*\(filename:\s*string,\s*data:\s*Uint8Array,\s*outDir\?:\s*string\)/);
  });

  it('awaits downloadBlob via saveArchive in ExportModal before reporting completion and extends browser revoke delay', () => {
    assert.match(exportModalSrc, /window\.codockElectron\?\.export\?\.saveArchive/);
    assert.match(exportModalSrc, /await downloadBlob\(blob,\s*`\$\{project\.meta\.id\}-web-deploy\.zip`(?:,\s*[^)]+)?\)/);
    assert.match(exportModalSrc, /await downloadBlob\(blob,\s*`\$\{project\.meta\.id\}-flutter-app\.zip`(?:,\s*[^)]+)?\)/);
    assert.match(exportModalSrc, /URL\.revokeObjectURL\(url\),\s*60_000/);
    assert.ok(!/URL\.revokeObjectURL\(url\),\s*1000\)/.test(exportModalSrc));
  });

  it('writes a 50KB ZIP atomically into Downloads without leaving any .tmp file behind', () => {
    const tmpDownloads = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-sp11-dl-'));
    try {
      const payload = Buffer.alloc(50 * 1024, 0x50);
      const base = sanitizeExportFilename('my-app-web-deploy', 'codock-export');
      const target1 = resolveCollisionSafePath(tmpDownloads, base, '.zip', { avoidCollision: true }).filePath;
      writeBufferAtomic(target1, payload);

      const target2 = resolveCollisionSafePath(tmpDownloads, base, '.zip', { avoidCollision: true }).filePath;
      writeBufferAtomic(target2, payload);

      const entries = fs.readdirSync(tmpDownloads);
      assert.equal(entries.some((f) => f.endsWith('.tmp')), false, 'must leave zero .tmp files');
      assert.equal(entries.filter((f) => f.endsWith('.zip')).length, 2);
      assert.equal(fs.statSync(target1).size, payload.byteLength);
      assert.equal(fs.statSync(target2).size, payload.byteLength);
    } finally {
      fs.rmSync(tmpDownloads, { recursive: true, force: true });
    }
  });
});
