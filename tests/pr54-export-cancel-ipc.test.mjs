import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const { ExportCancelRegistry } = require('../dist-electron/electron/exporters/exportCancelRegistry.js');
const { exportWebBdm } = require('../dist-electron/electron/exporters/webBdmExporter.js');
const { exportFlutterBdm } = require('../dist-electron/electron/exporters/flutterBdmExporter.js');
const { exportElectronApp } = require('../dist-electron/electron/exporters/electronExporter.js');
const { createExportRequestId } = require('../dist-electron/src/panels/exportResultHelpers.js');

const SAMPLE_PROJECT = {
  meta: {
    id: 'pr54-cancel-test',
    name: 'PR54 취소 테스트',
    version: '1.0.0.0',
    author: '테스트',
    description: '취소 전파 테스트 프로젝트',
    category: 'education',
    projectKind: 'bodock-web',
    widgetEnabled: false,
  },
  uiJson: JSON.stringify({
    ROOT: {
      type: { resolvedName: 'PageContainer' },
      isCanvas: true,
      props: { title: '테스트' },
      nodes: [],
    },
  }),
  tsCode: 'codock.toast("ok");',
};

describe('PR #54: Electron IPC export cancellation propagation', () => {
  it('ExportCancelRegistry registers, aborts on cancel, cleans up safely, and handles duplicate cleanup', () => {
    const registry = new ExportCancelRegistry();
    assert.equal(registry.size, 0);
    assert.equal(registry.cancel('missing-id'), false);
    assert.equal(registry.cancel('   '), false);

    // 1) Register -> cancel -> signal aborted & removed
    const reg1 = registry.register('req-1');
    assert.equal(registry.size, 1);
    assert.equal(registry.has('req-1'), true);
    assert.equal(reg1.signal.aborted, false);

    assert.equal(registry.cancel('req-1'), true);
    assert.equal(reg1.signal.aborted, true);
    assert.equal(registry.has('req-1'), false);
    assert.equal(registry.size, 0);
    assert.equal(registry.cancel('req-1'), false);

    // Duplicate cleanup after cancel is safe
    reg1.cleanup();
    reg1.cleanup();
    assert.equal(registry.size, 0);

    // 2) Register -> cleanup -> cancel returns false
    const reg2 = registry.register('req-2');
    assert.equal(registry.size, 1);
    reg2.cleanup();
    reg2.cleanup();
    assert.equal(registry.size, 0);
    assert.equal(registry.cancel('req-2'), false);
    assert.equal(reg2.signal.aborted, false);

    // 3) Re-registering same id aborts old controller; old cleanup does not delete new entry
    const first = registry.register('dup-id');
    const second = registry.register('dup-id');
    assert.equal(first.signal.aborted, true);
    assert.equal(second.signal.aborted, false);
    first.cleanup();
    assert.equal(registry.has('dup-id'), true);
    assert.equal(registry.cancel('dup-id'), true);
    assert.equal(second.signal.aborted, true);

    // 4) Anonymous registration without requestId still cleans up cleanly
    const anon = registry.register();
    assert.equal(registry.size, 1);
    anon.cleanup();
    assert.equal(registry.size, 0);

    // 5) createExportRequestId yields unique non-empty strings
    const idA = createExportRequestId();
    const idB = createExportRequestId();
    assert.ok(idA.length > 0 && idB.length > 0);
    assert.notEqual(idA, idB);
  });

  it('pre-aborted AbortSignal returns EXPORT_ABORTED (ok:false, canceled:true) across webBdm, flutterBdm, and electronApp without writing files', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-pr54-cancel-'));
    try {
      const controller = new AbortController();
      controller.abort();

      const webRes = await exportWebBdm(SAMPLE_PROJECT, tmpDir, { signal: controller.signal });
      assert.equal(webRes.ok, false);
      assert.equal(webRes.canceled, true);
      assert.equal(webRes.errorCode, 'EXPORT_ABORTED');

      const flutterRes = await exportFlutterBdm(
        { ...SAMPLE_PROJECT, meta: { ...SAMPLE_PROJECT.meta, projectKind: 'bodock-flutter' } },
        tmpDir,
        { signal: controller.signal }
      );
      assert.equal(flutterRes.ok, false);
      assert.equal(flutterRes.canceled, true);
      assert.equal(flutterRes.errorCode, 'EXPORT_ABORTED');

      const electronResList = await exportElectronApp(
        { ...SAMPLE_PROJECT, meta: { ...SAMPLE_PROJECT.meta, projectKind: 'electron-app' } },
        ['win32-x64'],
        tmpDir,
        false,
        { signal: controller.signal }
      );
      assert.equal(electronResList.length, 1);
      assert.equal(electronResList[0].ok, false);
      assert.equal(electronResList[0].canceled, true);
      assert.equal(electronResList[0].errorCode, 'EXPORT_ABORTED');

      assert.deepEqual(fs.readdirSync(tmpDir), [], 'aborted exports must not leave output files');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('wires ExportCancelRegistry, requestId, signal forwarding, and export:cancel across main.ts, preload.ts, project.ts, and ExportModal.tsx', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.ts'), 'utf-8');
    assert.match(mainSrc, /ExportCancelRegistry/);
    assert.match(mainSrc, /ipcMain\.handle\(\s*'export:webBdm'[\s\S]*?exportCancelRegistry\.register\(requestId\)[\s\S]*?exportWebBdm\([\s\S]*?signal/);
    assert.match(mainSrc, /ipcMain\.handle\(\s*'export:flutterBdm'[\s\S]*?exportCancelRegistry\.register\(requestId\)[\s\S]*?exportFlutterBdm\([\s\S]*?\{\s*signal\s*\}/);
    assert.match(mainSrc, /ipcMain\.handle\(\s*'export:electronApp'[\s\S]*?exportCancelRegistry\.register\(requestId\)[\s\S]*?exportElectronApp\([\s\S]*?\{\s*signal\s*\}/);
    assert.match(mainSrc, /ipcMain\.handle\(\s*'export:cancel'[\s\S]*?exportCancelRegistry\.cancel\(requestId\)/);

    const preloadSrc = fs.readFileSync(path.join(ROOT, 'electron/preload.ts'), 'utf-8');
    assert.match(preloadSrc, /ipcRenderer\.invoke\('export:webBdm', project, outDir, opts, requestId\)/);
    assert.match(preloadSrc, /ipcRenderer\.invoke\('export:flutterBdm', project, outDir, requestId\)/);
    assert.match(preloadSrc, /ipcRenderer\.invoke\(\s*'export:electronApp'[\s\S]*?requestId\s*\)/);
    assert.match(preloadSrc, /cancel:\s*\(requestId:\s*string\)\s*=>\s*ipcRenderer\.invoke\('export:cancel', requestId\)/);

    const typesSrc = fs.readFileSync(path.join(ROOT, 'src/types/project.ts'), 'utf-8');
    assert.match(typesSrc, /cancel\?\(requestId:\s*string\):\s*Promise<boolean>/);

    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/panels/ExportModal.tsx'), 'utf-8');
    assert.match(modalSrc, /activeRequestIdRef/);
    assert.match(modalSrc, /createExportRequestId\(\)/);
    assert.match(modalSrc, /window\.codockElectron\?\.export\?\.cancel/);
    assert.match(modalSrc, /window\.codockElectron\.export\.webBdm\([\s\S]*?storePrFolder:\s*true[\s\S]*?requestId/);
    assert.match(modalSrc, /window\.codockElectron\.export\.flutterBdm\([\s\S]*?requestId/);
    assert.match(modalSrc, /window\.codockElectron\.export\.electronApp\([\s\S]*?requestId/);
  });
});
