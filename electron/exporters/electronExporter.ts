import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import JSZip from 'jszip';
import { buildWebBundleFiles } from './irTranspiler';
import { escapeHtml } from '../../sdk/ir-core';
import { inlineAssetDataUris } from '../../sdk/asset-utils';
import { injectWebTitlebar } from '../../sdk/titlebar-spec';
import type { ExporterProjectInput, ExporterResult } from './webBdmExporter';

export type ElectronTargetPlatform = 'win32-x64' | 'darwin-arm64' | 'linux-x64';

const DEFAULT_ELECTRON_VERSION = '35.2.0';

function getRuntimeCacheDir(): string {
  return path.join(os.homedir(), '.codock', 'electron-cache', `v${DEFAULT_ELECTRON_VERSION}`);
}

function buildStandaloneMainJs(appName: string): string {
  return `const { app, BrowserWindow, ipcMain, Menu } = require('electron');
const path = require('path');
const fs = require('fs');

const kvPath = path.join(app.getPath('userData'), 'codock-kv.json');
function readKv() {
  try { return JSON.parse(fs.readFileSync(kvPath, 'utf8')); } catch { return {}; }
}
function writeKv(obj) {
  fs.mkdirSync(path.dirname(kvPath), { recursive: true });
  fs.writeFileSync(kvPath, JSON.stringify(obj, null, 2));
}

function createWindow() {
  Menu.setApplicationMenu(null);
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1120,
    height: 760,
    title: ${JSON.stringify(appName)},
    backgroundColor: '#0A0D14',
    autoHideMenuBar: true,
    ...(isMac ? { titleBarStyle: 'hiddenInset' } : { frame: false }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const syncMaximized = () => { if (!win.isDestroyed()) win.webContents.send('window-controls:maximized-changed', win.isMaximized()); };
  win.on('maximize', syncMaximized);
  win.on('unmaximize', syncMaximized);
  win.webContents.on('did-finish-load', syncMaximized);
  win.loadFile(path.join(__dirname, 'index.html'));
  win.maximize();
}

ipcMain.handle('window-controls', (event, action) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return false;
  if (action === 'toggleMaximize') {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  }
  if (action === 'isMaximized') return win.isMaximized();
  if (action === 'close') { win.close(); return true; }
  return false;
});

ipcMain.handle('codock:kvGet', (_, k) => readKv()[k] ?? null);
ipcMain.handle('codock:kvSet', (_, k, v) => { const d = readKv(); d[k] = String(v); writeKv(d); });
ipcMain.handle('codock:kvRemove', (_, k) => { const d = readKv(); delete d[k]; writeKv(d); });
ipcMain.handle('codock:toast', (_, msg, level) => { console.log('[App:' + level + ']', msg); });
const ROOT = app.getPath('userData');
function safePath(p) { const r = path.resolve(ROOT, String(p)); if (r !== ROOT && !r.startsWith(ROOT + path.sep)) throw new Error('path not allowed'); return r; }
ipcMain.handle('codock:nodeReadFile', (_, p) => fs.readFileSync(safePath(p), 'utf8'));
ipcMain.handle('codock:nodeWriteFile', (_, p, c) => { const f = safePath(p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(c), 'utf8'); });
ipcMain.handle('codock:nodeExec', async () => ({ stdout: '', stderr: 'nodeExec is disabled for security', code: 126 }));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
`;
}

function buildStandalonePreloadJs(): string {
  return `const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('codockDesktop', {
  toast: (msg, level) => ipcRenderer.invoke('codock:toast', msg, level),
  kvGet: (k) => ipcRenderer.invoke('codock:kvGet', k),
  kvSet: (k, v) => ipcRenderer.invoke('codock:kvSet', k, v),
  kvRemove: (k) => ipcRenderer.invoke('codock:kvRemove', k),
  nodeReadFile: (p) => ipcRenderer.invoke('codock:nodeReadFile', p),
  nodeWriteFile: (p, c) => ipcRenderer.invoke('codock:nodeWriteFile', p, c),
  nodeExec: (cmd) => ipcRenderer.invoke('codock:nodeExec', cmd),
  platform: process.platform,
  windowControls: {
    toggleMaximize: () => ipcRenderer.invoke('window-controls', 'toggleMaximize'),
    isMaximized: () => ipcRenderer.invoke('window-controls', 'isMaximized'),
    close: () => ipcRenderer.invoke('window-controls', 'close'),
    onMaximizedChanged: (cb) => {
      const listener = (_, v) => cb(Boolean(v));
      ipcRenderer.on('window-controls:maximized-changed', listener);
      return () => ipcRenderer.removeListener('window-controls:maximized-changed', listener);
    },
  },
});
`;
}

async function ensureCachedRuntime(platform: ElectronTargetPlatform): Promise<string> {
  const cachePlatformDir = path.join(getRuntimeCacheDir(), platform);
  if (fs.existsSync(cachePlatformDir) && fs.readdirSync(cachePlatformDir).length > 0) {
    return cachePlatformDir;
  }

  const downloadUrl = `https://github.com/electron/electron/releases/download/v${DEFAULT_ELECTRON_VERSION}/electron-v${DEFAULT_ELECTRON_VERSION}-${platform}.zip`;
  const resp = await fetch(downloadUrl);
  if (!resp.ok) {
    throw new Error(`Electron 런타임 다운로드 실패 (${resp.status}): ${downloadUrl}`);
  }
  const arrayBuf = await resp.arrayBuffer();
  const zip = await JSZip.loadAsync(Buffer.from(arrayBuf));

  fs.mkdirSync(cachePlatformDir, { recursive: true });
  for (const [relPath, entry] of Object.entries(zip.files)) {
    const dest = path.join(cachePlatformDir, relPath);
    if (entry.dir) {
      fs.mkdirSync(dest, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const content = await entry.async('nodebuffer');
      fs.writeFileSync(dest, content);
      if (process.platform !== 'win32' && entry.unixPermissions) {
        try {
          fs.chmodSync(dest, Number(entry.unixPermissions) & 0o777);
        } catch {
          // ignore chmod error
        }
      }
    }
  }
  return cachePlatformDir;
}

/**
 * Cross-platform Electron Exporter (Windows / macOS / Linux).
 * Supports both instant cached native binary packaging (with optional on-demand runtime download)
 * and lightweight cross-platform app bundle ZIP output.
 */
function parseNpmDependencies(
  tsCode: string,
  explicit?: Record<string, string>
): Record<string, string> {
  const deps: Record<string, string> = { ...(explicit || {}) };
  const regex = /^\s*\/\/\s*@codock-npm:\s*(@?[a-z0-9._\-/]+)@([^\s]+)\s*$/gim;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(tsCode)) !== null) {
    const pkg = match[1].trim();
    const ver = match[2].trim();
    if (pkg && ver) deps[pkg] = ver;
  }
  return deps;
}

export async function exportElectronApp(
  project: ExporterProjectInput,
  platforms: ElectronTargetPlatform[],
  outDir: string,
  autoDownloadRuntime = false
): Promise<ExporterResult[]> {
  const safeId = (project.meta.id || 'codock-app').trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'codock-app';
  const { html, css, js } = buildWebBundleFiles({
    id: safeId,
    name: project.meta.name,
    projectKind: (project.meta as { projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web' }).projectKind,
    uiJson: project.uiJson,
    tsCode: project.tsCode,
    assets: project.assets,
  });

  const finalHtml = project.customHtml?.trim()
    ? injectWebTitlebar(
        `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeHtml(project.meta.name)}</title><link rel="stylesheet" href="./styles.css" /></head><body>${project.customHtml}<script src="./app.js"></script></body></html>`,
        project.meta.name,
        { isPreview: false }
      )
    : html;
  const finalCss = inlineAssetDataUris(project.customCss?.trim() ? project.customCss : css, project.assets);
  const dependencies = parseNpmDependencies(project.tsCode, project.npmDependencies);
  const safeVersion = (project.meta.version || '0.1.0').split('.').slice(0, 3).join('.');

  const appPkgJson = JSON.stringify(
    {
      name: safeId,
      productName: project.meta.name,
      version: safeVersion,
      main: 'main.js',
      description: project.meta.description || 'Exported from Codock Studio',
      author: project.meta.author || 'Codock User',
      ...(Object.keys(dependencies).length > 0 ? { dependencies } : {}),
    },
    null,
    2
  );

  const mainJs = buildStandaloneMainJs(project.meta.name);
  const preloadJs = buildStandalonePreloadJs();

  fs.mkdirSync(outDir, { recursive: true });
  const results: ExporterResult[] = [];

  for (const platform of platforms) {
    let cachePlatformDir = path.join(getRuntimeCacheDir(), platform);
    let hasCachedRuntime =
      fs.existsSync(cachePlatformDir) && fs.readdirSync(cachePlatformDir).length > 0;
    const warnings: string[] = [];

    if (!hasCachedRuntime && autoDownloadRuntime) {
      try {
        cachePlatformDir = await ensureCachedRuntime(platform);
        hasCachedRuntime = true;
      } catch (err) {
        warnings.push(
          `런타임 자동 다운로드 실패(${err instanceof Error ? err.message : String(err)}) — 번들 ZIP으로 대체 출력합니다.`
        );
      }
    }

    if (hasCachedRuntime) {
      const resolvedOut = path.resolve(outDir);
      const targetDir = path.resolve(resolvedOut, `${safeId}-${platform}`);
      if (!targetDir.startsWith(resolvedOut + path.sep)) {
        throw new Error(`안전하지 않은 출력 경로입니다: ${targetDir}`);
      }
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.cpSync(cachePlatformDir, targetDir, { recursive: true });

      const appResDir =
        platform === 'darwin-arm64'
          ? path.join(targetDir, 'Electron.app', 'Contents', 'Resources', 'app')
          : path.join(targetDir, 'resources', 'app');

      fs.mkdirSync(appResDir, { recursive: true });
      fs.writeFileSync(path.join(appResDir, 'package.json'), appPkgJson);
      fs.writeFileSync(path.join(appResDir, 'main.js'), mainJs);
      fs.writeFileSync(path.join(appResDir, 'preload.js'), preloadJs);
      fs.writeFileSync(path.join(appResDir, 'index.html'), finalHtml);
      fs.writeFileSync(path.join(appResDir, 'styles.css'), finalCss);
      fs.writeFileSync(path.join(appResDir, 'app.js'), js);

      results.push({
        ok: true,
        target: 'electron',
        outputPath: targetDir,
        message: `[${platform}] 실행 가능한 Electron 앱 폴더 빌드 완료`,
      });
      continue;
    }

    const zip = new JSZip();
    const appFolder = zip.folder('app')!;
    appFolder.file('package.json', appPkgJson);
    appFolder.file('main.js', mainJs);
    appFolder.file('preload.js', preloadJs);
    appFolder.file('index.html', finalHtml);
    appFolder.file('styles.css', finalCss);
    appFolder.file('app.js', js);

    const downloadUrl = `https://github.com/electron/electron/releases/download/v${DEFAULT_ELECTRON_VERSION}/electron-v${DEFAULT_ELECTRON_VERSION}-${platform}.zip`;
    zip.file(
      'README_PACKAGING.md',
      `# ${project.meta.name} (${platform})\n\n` +
        `Codock Export 창에서 "Electron 런타임 자동 다운로드" 옵션을 켜면 바로 실행 가능한 앱 폴더를 생성할 수 있습니다.\n` +
        `수동 캐시 경로: ${cachePlatformDir}\n` +
        `런타임 URL: ${downloadUrl}\n`
    );

    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const zipPath = path.join(outDir, `${project.meta.id}-electron-${platform}.zip`);
    fs.writeFileSync(zipPath, buf);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

    warnings.push(
      `Electron ${platform} 런타임 캐시가 없어 앱 번들 ZIP으로 출력했습니다. Export 창에서 '런타임 자동 다운로드'를 체크하면 즉시 실행 가능한 앱으로 패키징됩니다.`
    );

    results.push({
      ok: true,
      target: 'electron',
      outputPath: zipPath,
      sha256,
      bytes: buf.length,
      message: `[${platform}] Electron 앱 번들 ZIP 생성 완료 (${(buf.length / 1024).toFixed(1)} KB)`,
      warnings,
    });
  }

  return results;
}
