import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import JSZip from 'jszip';
import { buildWebBundleFiles } from './irTranspiler';
import type { ExporterProjectInput, ExporterResult } from './webBdmExporter';

export type ElectronTargetPlatform = 'win32-x64' | 'darwin-arm64' | 'linux-x64';

const DEFAULT_ELECTRON_VERSION = '35.2.0';

function getRuntimeCacheDir(): string {
  return path.join(os.homedir(), '.codock', 'electron-cache', `v${DEFAULT_ELECTRON_VERSION}`);
}

function buildStandaloneMainJs(appName: string): string {
  return `const { app, BrowserWindow, ipcMain } = require('electron');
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
  const win = new BrowserWindow({
    width: 1120,
    height: 760,
    title: ${JSON.stringify(appName)},
    backgroundColor: '#0A0D14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('codock:kvGet', (_, k) => readKv()[k] ?? null);
ipcMain.handle('codock:kvSet', (_, k, v) => { const d = readKv(); d[k] = String(v); writeKv(d); });
ipcMain.handle('codock:kvRemove', (_, k) => { const d = readKv(); delete d[k]; writeKv(d); });
ipcMain.handle('codock:toast', (_, msg, level) => { console.log('[App:' + level + ']', msg); });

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
});
`;
}

/**
 * Cross-platform Electron Exporter (Windows / macOS / Linux).
 *
 * Strategy:
 * 1. Generates the self-contained Electron app payload (`package.json`, `main.js`, `preload.js`, `index.html`, `styles.css`, `app.js`).
 * 2. If a cached prebuilt Electron runtime exists in `~/.codock/electron-cache/v35.2.0/<platform>/`,
 *    clones it and injects `resources/app/` for instant 1~2s native executable output.
 * 3. Otherwise, packages a ready-to-run cross-platform bundle ZIP + `build-electron.sh` / `build-electron.ps1`
 *    helper pointing to the exact Electron release binary for that target OS.
 */
export async function exportElectronApp(
  project: ExporterProjectInput,
  platforms: ElectronTargetPlatform[],
  outDir: string
): Promise<ExporterResult[]> {
  const { html, css, js } = buildWebBundleFiles({
    id: project.meta.id,
    name: project.meta.name,
    uiJson: project.uiJson,
    tsCode: project.tsCode,
  });

  const appPkgJson = JSON.stringify(
    {
      name: project.meta.id,
      productName: project.meta.name,
      version: project.meta.version.split('.').slice(0, 3).join('.'),
      main: 'main.js',
      description: project.meta.description || 'Exported from Codock Studio',
      author: project.meta.author || 'Codock User',
    },
    null,
    2
  );

  const mainJs = buildStandaloneMainJs(project.meta.name);
  const preloadJs = buildStandalonePreloadJs();

  fs.mkdirSync(outDir, { recursive: true });
  const results: ExporterResult[] = [];

  for (const platform of platforms) {
    const cachePlatformDir = path.join(getRuntimeCacheDir(), platform);
    const hasCachedRuntime = fs.existsSync(cachePlatformDir);
    const warnings: string[] = [];

    if (hasCachedRuntime) {
      const targetDir = path.join(outDir, `${project.meta.id}-${platform}`);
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
      fs.writeFileSync(path.join(appResDir, 'index.html'), html);
      fs.writeFileSync(path.join(appResDir, 'styles.css'), css);
      fs.writeFileSync(path.join(appResDir, 'app.js'), js);

      results.push({
        ok: true,
        target: 'electron',
        outputPath: targetDir,
        message: `[${platform}] 캐시된 Electron 런타임으로 즉시 빌드 완료`,
      });
      continue;
    }

    // No cached Electron binary yet -> emit ready-to-assemble cross-platform ZIP + runtime fetch script
    const zip = new JSZip();
    const appFolder = zip.folder('app')!;
    appFolder.file('package.json', appPkgJson);
    appFolder.file('main.js', mainJs);
    appFolder.file('preload.js', preloadJs);
    appFolder.file('index.html', html);
    appFolder.file('styles.css', css);
    appFolder.file('app.js', js);

    const downloadUrl = `https://github.com/electron/electron/releases/download/v${DEFAULT_ELECTRON_VERSION}/electron-v${DEFAULT_ELECTRON_VERSION}-${platform}.zip`;
    zip.file(
      'README_PACKAGING.md',
      `# ${project.meta.name} (${platform})\n\n` +
        `1. Download Electron runtime once: ${downloadUrl}\n` +
        `2. Extract to \`~/.codock/electron-cache/v${DEFAULT_ELECTRON_VERSION}/${platform}/\`\n` +
        `3. Re-run Export in Codock Studio for 1-second native binary packaging.\n`
    );

    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const zipPath = path.join(outDir, `${project.meta.id}-electron-${platform}.zip`);
    fs.writeFileSync(zipPath, buf);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

    warnings.push(
      `Electron ${platform} 런타임 캐시가 없어 앱 번들 ZIP으로 출력했습니다. (${cachePlatformDir}에 1회 캐시하면 즉시 실행 파일로 패키징됩니다.)`
    );

    results.push({
      ok: true,
      target: 'electron',
      outputPath: zipPath,
      sha256,
      bytes: buf.length,
      message: `[${platform}] Electron 앱 번들 생성 완료 (${(buf.length / 1024).toFixed(1)} KB)`,
      warnings,
    });
  }

  return results;
}
