import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const source = fs.readFileSync(path.resolve('electron/main.ts'), 'utf8');

test('electron/main.ts cancels in-flight exports and clears shutdown timer on before-quit', () => {
  const quitIdx = source.indexOf("app.on('before-quit'");
  assert.ok(quitIdx >= 0);
  const quitBlock = source.slice(quitIdx, source.indexOf("app.on('window-all-closed'", quitIdx));
  assert.match(quitBlock, /exportCancelRegistry\.cancelAll\(\);/);
  assert.match(quitBlock, /shutdownTimer\.unref\?\.\(\);/);
  assert.match(quitBlock, /clearTimeout\(shutdownTimer\);/);
});

test('electron/main.ts checks webContents.isDestroyed before IPC sends and catches openPreviewPopup errors', () => {
  assert.match(
    source,
    /function canSendToWindow\(win: BrowserWindow \| null\): win is BrowserWindow \{\s*return Boolean\(win && !win\.isDestroyed\(\) && !win\.webContents\.isDestroyed\(\)\);\s*\}/
  );

  const previewIdx = source.indexOf('function openPreviewPopup(');
  const previewEnd = source.indexOf('function registerIpcHandlers(', previewIdx);
  const previewBlock = source.slice(previewIdx, previewEnd);
  assert.match(previewBlock, /return \{ ok: false, error: msg \};/);
});
