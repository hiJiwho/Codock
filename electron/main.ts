import {
  buildElectronOAuthPopupWindowOptions,
  createLoopbackOAuthServer,
  isAllowedOAuthNavigationUrl,
  isAllowedOAuthPopupOpenUrl,
  type LoopbackOAuthServerHandle,
} from './oauthPopup';
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage, shell } from 'electron';
import crypto from 'crypto';
import path from 'path';
import os from 'os';
import fs from 'fs';
import {
  CodockMcpServer,
  loadProjectFromDir,
  saveProjectToDir,
  saveRecoverySnapshotToDir,
  loadRecoverySnapshotFromDir,
  clearRecoverySnapshotFromDir,
  type StoredCodockProject,
} from './mcp/mcpServer';
import { classifyStorageError, formatStorageErrorKo } from '../sdk/project-resilience';
import { AntigravityCliBridge } from './cli/antigravityBridge';
import { exportWebBdm } from './exporters/webBdmExporter';
import { exportFlutterBdm, resolveEvcCompiler } from './exporters/flutterBdmExporter';
import { exportElectronApp, type ElectronTargetPlatform } from './exporters/electronExporter';
import { ExportCancelRegistry } from './exporters/exportCancelRegistry';
import {
  resolveCollisionSafePath,
  sanitizeExportFilename,
  writeBufferAtomic,
} from './exporters/exportSafety';
import { buildWebBundleFiles, inlineAssetDataUris } from './exporters/irTranspiler';
import { injectWebTitlebar } from '../sdk/titlebar-spec';
import { initAutoUpdaterScaffold } from './updater';
import { extractAllowedArchiveExt, injectCspMetaSafe, isFileUrlWithinDir, isPathWithinAllowedRoots, isSafeExternalHttpUrl, validateCliArgs } from './securityGuards';
import { installMainWindowHardwarePermissions, isAllowedHardwarePermission } from './devicePermissions';
import {
  createDevicePickerService,
  describeDeviceCandidate,
  registerDevicePickerIpc,
} from './devicePicker';
import {
  createGitHubUploadService,
  DEFAULT_GITHUB_CLIENT_ID,
  GITHUB_TOKEN_FILE_NAME,
  registerGitHubUploadIpc,
  type GitHubUploadService,
} from './githubUpload';

let mainWindow: BrowserWindow | null = null;
let activeOAuthLoopback: LoopbackOAuthServerHandle | null = null;
let previewWindow: BrowserWindow | null = null;
let activePreviewDir: string | null = null;
const pendingPreviewDirs = new Set<string>();
let isQuitting = false;

function assertNotQuitting(channel: string): void {
  if (isQuitting) {
    throw new Error(`애플리케이션 종료 중에는 새 작업을 시작할 수 없습니다 (${channel}).`);
  }
}

function cleanupPreviewDir(dir: string | null): void {
  if (!dir) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors on exit or locked files
  }
}
const mcpServer = new CodockMcpServer();
const cliBridge = new AntigravityCliBridge();
const exportCancelRegistry = new ExportCancelRegistry();

// Track 68 (CDK-R95-01): user-driven device picker (serial/usb/bluetooth/hid chooser modal).
// One active request at a time, 30s hard deadline → pending requestPort()/requestDevice() can
// never hang; select/cancel answers are validated & serialized by the service.
const devicePicker = createDevicePickerService({
  timeoutMs: 30000,
  sendOpen: (payload) => {
    if (canSendToWindow(mainWindow)) {
      mainWindow.webContents.send('device:pickerOpen', payload);
    }
  },
  onEvent: (event) => {
    if (event.type === 'timeout' || event.type === 'send-failed' || event.type === 'rejected') {
      console.warn(
        `[Codock] device picker ${event.type}${event.kind ? ` (${event.kind})` : ''}${event.reason ? `: ${event.reason}` : ''}`
      );
    }
  },
});

const allowedWorkspaceRoots = new Set<string>([path.resolve(os.homedir())]);

// Track 70 (CDK-R96-01): GitHub one-click upload service. Created once inside registerIpcHandlers()
// (after app ready, so app.getPath('userData') is valid). The token vault uses Electron
// safeStorage and silently falls back to memory-only when encryption is unavailable — the access
// token never reaches the renderer and is never written to disk as plaintext.
let githubUpload: GitHubUploadService | null = null;

function getDefaultWorkspaceDir(): string {
  const dir = path.join(os.homedir(), 'CodockProjects', 'default-workspace');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveSafeWorkspaceDir(dir?: string): string {
  if (!dir || dir === '.' || (typeof dir === 'string' && dir.trim() === '')) {
    return getDefaultWorkspaceDir();
  }
  if (typeof dir !== 'string' || dir.includes('\0')) {
    throw new Error('허용되지 않은 작업 폴더 경로입니다.');
  }
  if (!isPathWithinAllowedRoots(dir, allowedWorkspaceRoots)) {
    throw new Error(`허용된 작업 폴더 범위를 벗어난 경로입니다: ${dir}`);
  }
  const resolved = path.resolve(dir);
  if (!isPathWithinAllowedRoots(resolved, allowedWorkspaceRoots)) {
    throw new Error(`허용된 작업 폴더 범위를 벗어난 경로입니다: ${resolved}`);
  }
  fs.mkdirSync(resolved, { recursive: true });
  const realResolved = fs.realpathSync(resolved);
  if (!isPathWithinAllowedRoots(realResolved, allowedWorkspaceRoots)) {
    throw new Error(`허용된 작업 폴더 범위를 벗어난 경로입니다: ${realResolved}`);
  }
  return realResolved;
}

const WINDOWS_RESERVED_PROJECT_ID_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

function sanitizeProjectId(raw?: string): string {
  const input = typeof raw === 'string' ? raw : '';
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/^\.+/, '')
    .replace(/\.{2,}/g, '-')
    .slice(0, 64)
    .replace(/[.-]+$/, '');
  if (!cleaned || WINDOWS_RESERVED_PROJECT_ID_RE.test(cleaned)) {
    return 'codock-app';
  }
  return cleaned;
}

function assertValidProjectPayload(project: unknown, context: string): StoredCodockProject {
  if (
    !project ||
    typeof project !== 'object' ||
    Array.isArray(project) ||
    !(project as { meta?: unknown }).meta ||
    typeof (project as { meta?: unknown }).meta !== 'object' ||
    Array.isArray((project as { meta?: unknown }).meta)
  ) {
    throw new Error(`유효하지 않은 프로젝트 페이로드입니다 (${context}).`);
  }
  const meta = (project as { meta: Record<string, unknown> }).meta;
  if (typeof meta.id !== 'string' || typeof meta.name !== 'string') {
    throw new Error(`유효하지 않은 프로젝트 페이로드입니다 (${context}: meta.id/meta.name은 문자열이어야 합니다).`);
  }
  if (meta.version !== undefined && typeof meta.version !== 'string') {
    throw new Error(`유효하지 않은 프로젝트 페이로드입니다 (${context}: meta.version은 문자열이어야 합니다).`);
  }
  if (meta.useNodeJs !== undefined && typeof meta.useNodeJs !== 'boolean') {
    throw new Error(`유효하지 않은 프로젝트 페이로드입니다 (${context}: meta.useNodeJs는 boolean이어야 합니다).`);
  }
  // CDK-R62-03: validate optional meta.description / meta.author / workspaceDir string types
  for (const mField of ['description', 'author'] as const) {
    if (meta[mField] !== undefined && typeof meta[mField] !== 'string') {
      throw new Error(`유효하지 않은 프로젝트 페이로드입니다 (${context}: meta.${mField}는 문자열이어야 합니다).`);
    }
  }
  const projObj = project as Record<string, unknown>;
  if (projObj.workspaceDir !== undefined && typeof projObj.workspaceDir !== 'string') {
    throw new Error(`유효하지 않은 프로젝트 페이로드입니다 (${context}: workspaceDir는 문자열이어야 합니다).`);
  }
  for (const field of ['customHtml', 'customCss', 'tsCode'] as const) {
    if (projObj[field] !== undefined && typeof projObj[field] !== 'string') {
      throw new Error(`유효하지 않은 프로젝트 페이로드입니다 (${context}: ${field}는 문자열이어야 합니다).`);
    }
  }
  return project as StoredCodockProject;
}

function getDefaultOutDir(project: StoredCodockProject): string {
  assertValidProjectPayload(project, 'getDefaultOutDir');
  if (project.workspaceDir && project.workspaceDir !== '.') {
    return path.join(resolveSafeWorkspaceDir(project.workspaceDir), 'dist-export');
  }
  return path.join(os.homedir(), 'CodockExports', sanitizeProjectId(project.meta.id));
}

const ALLOWED_CLI_COMMANDS = new Set(['antigravity', 'shell']);

const CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' ws://localhost:* http://localhost:* http://127.0.0.1:*";

const PREVIEW_CSP =
  "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: https: http:; media-src 'self' data: blob:; font-src 'self' data:; " +
  "connect-src 'self' https: http: ws: wss:; object-src 'none'; base-uri 'self'";

function injectPreviewCspMeta(docHtml: string): string {
  // Single-pass quote-aware CSP injection (CDK-R43-02): masks comments,
  // raw-text/ignored tags, and quoted attributes before inserting PREVIEW_CSP.
  return injectCspMetaSafe(docHtml, PREVIEW_CSP);
}

const LOOPBACK_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function getTrustedDevServerUrl(): string | null {
  if (app.isPackaged) return null;
  const raw = process.env.VITE_DEV_SERVER_URL;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!LOOPBACK_DEV_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

const PROD_DIST_DIR = path.resolve(__dirname, '..', '..', 'dist');

function isAppUrl(url: string): boolean {
  const devUrl = getTrustedDevServerUrl();
  if (devUrl) {
    try {
      const parsedTarget = new URL(url);
      const parsedDev = new URL(devUrl);
      if (
        (parsedDev.protocol !== 'http:' && parsedDev.protocol !== 'https:') ||
        parsedDev.origin === 'null' ||
        parsedTarget.origin === 'null'
      ) {
        return false;
      }
      return parsedTarget.origin === parsedDev.origin;
    } catch {
      return false;
    }
  }
  return isFileUrlWithinDir(url, PROD_DIST_DIR);
}

function requireMainSender(event: Electron.IpcMainInvokeEvent, channel: string): void {
  const frameUrl = event.senderFrame?.url;
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event.sender !== mainWindow.webContents ||
    !event.senderFrame ||
    !event.sender.mainFrame ||
    event.senderFrame !== event.sender.mainFrame ||
    typeof frameUrl !== 'string' ||
    !isAppUrl(frameUrl)
  ) {
    throw new Error(`허용되지 않은 IPC 호출 출처입니다 (${channel}).`);
  }
}

function canSendToWindow(win: BrowserWindow | null): win is BrowserWindow {
  return Boolean(win && !win.isDestroyed() && !win.webContents.isDestroyed());
}

function attachMaximizedStateSync(win: BrowserWindow): void {
  const sendState = () => {
    if (canSendToWindow(win)) {
      win.webContents.send('window-controls:maximized-changed', win.isMaximized());
    }
  };
  win.on('maximize', sendState);
  win.on('unmaximize', sendState);
  win.webContents.on('did-finish-load', sendState);
}

function createMainWindow(): void {
  Menu.setApplicationMenu(null);

  const isMac = process.platform === 'darwin';

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: 'Codock Studio — SDK & Builder',
    backgroundColor: '#F8FAFC',
    autoHideMenuBar: true,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 14, y: 12 },
        }
      : {
          frame: false,
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.session.webRequest.onHeadersReceived((details, cb) => {
    const responseHeaders = { ...(details.responseHeaders || {}) };
    for (const key of Object.keys(responseHeaders)) {
      if (key.toLowerCase() === 'content-security-policy') {
        delete responseHeaders[key];
      }
    }
    responseHeaders['Content-Security-Policy'] = [CSP];
    cb({ responseHeaders });
  });
  // Track 64 (CDK-R94-01): whitelist serial / usb / bluetooth / hid for the mainWindow's own
  // trusted app origin (file:// dist · trusted loopback dev origin · registered app:// origin).
  // Everything else (other permissions, external origins, sub-frames, other webContents) stays
  // denied, and device selection is fail-closed (never auto-selects the first device).
  // The preview window keeps its isolated partition with deny-all handlers below.
  installMainWindowHardwarePermissions(mainWindow, {
    policy: {
      devServerUrl: getTrustedDevServerUrl(),
      prodDistDir: PROD_DIST_DIR,
      appOrigins: [],
    },
    // Track 68 (CDK-R95-02): connect the fail-closed `pickDevice` hook to the renderer modal.
    pickDevice: (request) => devicePicker.pickDevice(request),
    describeDevice: (device, context) => describeDeviceCandidate(device, context),
    onDecision: (decision) => {
      if (decision.allowed) return;
      // Chromium also runs permission *checks* for non-hardware permissions (media, geolocation,
      // background-sync, ...) from the renderer or the shared OAuth popup session. Those are
      // denied by design (fail-closed) and are not hardware-device denials, so do not emit the
      // misleading "hardware permission denied" warning for them.
      if (!isAllowedHardwarePermission(decision.permission)) return;
      console.warn(`[Codock] hardware permission denied (${decision.stage}/${decision.permission}): ${decision.reason}`);
    },
  });
  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
    }
  });
  mainWindow.webContents.on('will-redirect', (details) => {
    if (!isAppUrl(details.url)) {
      details.preventDefault();
    }
  });
  mainWindow.webContents.on('will-frame-navigate', (details) => {
    if (!details.isMainFrame && (details.url === 'about:blank' || details.url === 'about:srcdoc')) return;
    if (!isAppUrl(details.url)) {
      details.preventDefault();
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedOAuthPopupOpenUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: buildElectronOAuthPopupWindowOptions(),
      };
    }
    if (isSafeExternalHttpUrl(url)) {
      url = new URL(url).href;
      void shell.openExternal(url).catch((err) => {
        console.error('[Codock] shell.openExternal failed:', err);
      });
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('did-create-window', (childWindow) => {
    childWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalHttpUrl(url)) {
        void shell.openExternal(new URL(url).href).catch(() => undefined);
      }
      return { action: 'deny' };
    });
    childWindow.webContents.on('will-navigate', (event, targetUrl) => {
      if (!isAllowedOAuthNavigationUrl(targetUrl)) {
        event.preventDefault();
      }
    });
    childWindow.webContents.on('will-redirect', (details) => {
      if (!isAllowedOAuthNavigationUrl(details.url)) {
        details.preventDefault();
      }
    });
    childWindow.webContents.on('will-frame-navigate', (details) => {
      if (!details.isMainFrame && (details.url === 'about:blank' || details.url === 'about:srcdoc')) return;
      if (!isAllowedOAuthNavigationUrl(details.url)) {
        details.preventDefault();
      }
    });
  });

  attachMaximizedStateSync(mainWindow);
  attachMainDownloadHandler(mainWindow);

  const devUrl = getTrustedDevServerUrl();
  if (devUrl) {
    void mainWindow.loadURL(devUrl).catch((err) => {
      console.error('[Codock] Failed to load dev URL:', err);
    });
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html')).catch((err) => {
      console.error('[Codock] Failed to load dist/index.html:', err);
    });
  }

  mainWindow.maximize();

  mainWindow.on('closed', () => {
    devicePicker.cancelAll();
    githubUpload?.cancelDeviceFlow();
    activeOAuthLoopback?.close();
    activeOAuthLoopback = null;
    mainWindow = null;
    if (previewWindow && !previewWindow.isDestroyed()) {
      previewWindow.close();
    }
  });
}

function splitSafeArchiveFilename(rawName: string): { base: string; ext: string } {
  const allowed = extractAllowedArchiveExt(rawName);
  if (allowed) {
    return {
      base: sanitizeExportFilename(allowed.baseRaw, 'codock-export'),
      ext: allowed.ext,
    };
  }
  const cleaned = String(rawName ?? '').trim().replace(/[\\/:*?"<>|\0]+/g, '-');
  return {
    base: sanitizeExportFilename(cleaned, 'codock-export'),
    ext: '.zip',
  };
}

const activeMainDownloadPaths = new Set<string>();

function pathPresentNoFollow(targetPath: string): boolean {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code !== 'ENOENT';
  }
}

function claimMainDownloadPath(downloadsDir: string, base: string, ext: string): { savePath: string; existedBefore: boolean } {
  let { filePath: savePath } = resolveCollisionSafePath(downloadsDir, base, ext, { avoidCollision: true });
  let attempts = 0;
  while ((activeMainDownloadPaths.has(savePath) || pathPresentNoFollow(savePath)) && attempts < 16) {
    attempts += 1;
    savePath = path.join(downloadsDir, `${base}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
  }
  if (activeMainDownloadPaths.has(savePath) || pathPresentNoFollow(savePath)) {
    throw new Error('Could not allocate unique download path after 16 attempts');
  }
  const existedBefore = false;
  activeMainDownloadPaths.add(savePath);
  return { savePath, existedBefore };
}

function attachMainDownloadHandler(win: BrowserWindow): void {
  const sess = win.webContents.session;
  const onWillDownload = (event: Electron.Event, item: Electron.DownloadItem, webContents: Electron.WebContents) => {
    if (!mainWindow || mainWindow.isDestroyed() || webContents !== mainWindow.webContents) {
      event.preventDefault();
      return;
    }
    try {
      const downloadsDir = app.getPath('downloads');
      fs.mkdirSync(downloadsDir, { recursive: true });
      const { base, ext } = splitSafeArchiveFilename(item.getFilename() || 'codock-export.zip');
      const { savePath, existedBefore } = claimMainDownloadPath(downloadsDir, base, ext);
      try {
        item.setSavePath(savePath);
      } catch (setErr) {
        activeMainDownloadPaths.delete(savePath);
        throw setErr;
      }
      item.once('done', (_doneEvent, state) => {
        activeMainDownloadPaths.delete(savePath);
        if (state !== 'completed') {
          console.warn(`[Codock] Download did not complete (${state}): ${savePath}`);
          if (!existedBefore) {
            try {
              if (fs.lstatSync(savePath).isFile()) fs.unlinkSync(savePath);
            } catch {}
          }
        }
      });
    } catch (err) {
      event.preventDefault();
      console.error('[Codock] will-download setup failed:', err);
    }
  };
  sess.on('will-download', onWillDownload);
  win.once('closed', () => {
    sess.removeListener('will-download', onWillDownload);
  });
}

function escapeHtmlTitle(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function openPreviewPopup(project: StoredCodockProject): { ok: boolean; error?: string } {
  if (isQuitting) {
    return { ok: false, error: '애플리케이션 종료 중에는 미리보기 창을 열 수 없습니다.' };
  }
  let createdPreviewDir: string | null = null;
  try {
  assertValidProjectPayload(project, 'preview:open');
  const previewDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `codock-preview-${sanitizeProjectId(project.meta.id)}-`)
  );
  createdPreviewDir = previewDir;
  const prevPreviewDir = activePreviewDir;

  const { html, css, js } = buildWebBundleFiles({
    id: project.meta.id,
    name: project.meta.name,
    projectKind: (project.meta as { projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web' }).projectKind,
    uiJson: project.uiJson,
    tsCode: project.tsCode,
    assets: project.assets,
  });

  const trimmedCustomHtml = project.customHtml?.trim();
  const rawHtml = trimmedCustomHtml
    ? /^<!doctype\s+html|^<html[\s>]/i.test(trimmedCustomHtml)
      ? trimmedCustomHtml
      : `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeHtmlTitle(project.meta.name)}</title><link rel="stylesheet" href="./styles.css" /></head><body>${trimmedCustomHtml}<script src="./app.js"></script></body></html>`
    : html;
  const finalHtml = injectPreviewCspMeta(
    inlineAssetDataUris(
      injectWebTitlebar(rawHtml, project.meta.name, { isPreview: true }),
      project.assets
    )
  );
  const finalCss = inlineAssetDataUris(
    project.customCss?.trim() ? project.customCss : css,
    project.assets
  );

  fs.writeFileSync(path.join(previewDir, 'index.html'), finalHtml, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(path.join(previewDir, 'styles.css'), finalCss, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(path.join(previewDir, 'app.js'), js, { encoding: 'utf8', mode: 0o600 });

  if (!previewWindow || previewWindow.isDestroyed()) {
    const isMac = process.platform === 'darwin';
    previewWindow = new BrowserWindow({
      width: 960,
      height: 680,
      title: `실행 중 — ${project.meta.name}`,
      backgroundColor: '#0A0D14',
      autoHideMenuBar: true,
      parent: mainWindow ?? undefined,
      ...(isMac
        ? {
            titleBarStyle: 'hiddenInset' as const,
            trafficLightPosition: { x: 14, y: 12 },
          }
        : {
            frame: false,
          }),
      webPreferences: {
        preload: path.join(__dirname, 'preload-preview.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: 'codock-preview-isolated',
      },
    });
    const createdPreviewWin = previewWindow;
    const previewSession = previewWindow.webContents.session;
    previewSession.webRequest.onHeadersReceived((details, cb) => {
      const responseHeaders = { ...(details.responseHeaders || {}) };
      for (const key of Object.keys(responseHeaders)) {
        if (key.toLowerCase() === 'content-security-policy') {
          delete responseHeaders[key];
        }
      }
      responseHeaders['Content-Security-Policy'] = [`${PREVIEW_CSP}; frame-ancestors 'none'`];
      cb({ responseHeaders });
    });
    const denyPreviewDownload = (event: Electron.Event) => {
      event.preventDefault();
    };
    previewSession.on('will-download', denyPreviewDownload);
    previewSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    previewSession.setPermissionCheckHandler(() => false);
    previewWindow.webContents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
    previewWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    previewWindow.webContents.on('will-navigate', (event, targetUrl) => {
      if (!activePreviewDir || !isFileUrlWithinDir(targetUrl, activePreviewDir)) {
        event.preventDefault();
      }
    });
    previewWindow.webContents.on('will-redirect', (details) => {
      if (!activePreviewDir || !isFileUrlWithinDir(details.url, activePreviewDir)) {
        details.preventDefault();
      }
    });
    previewWindow.webContents.on('will-frame-navigate', (details) => {
      if (!activePreviewDir || !isFileUrlWithinDir(details.url, activePreviewDir)) {
        details.preventDefault();
      }
    });
    attachMaximizedStateSync(previewWindow);
    previewWindow.maximize();
    previewWindow.on('closed', () => {
      previewSession.removeListener('will-download', denyPreviewDownload);
      void previewSession.clearStorageData().catch(() => {});
      if (previewWindow === createdPreviewWin) {
        previewWindow = null;
        cleanupPreviewDir(activePreviewDir);
        activePreviewDir = null;
      }
    });
  } else {
    previewWindow.setTitle(`실행 중 — ${project.meta.name}`);
    previewWindow.focus();
  }

  const targetWindow = previewWindow;
  activePreviewDir = previewDir;
  if (!targetWindow || targetWindow.isDestroyed()) {
    cleanupPreviewDir(previewDir);
    if (activePreviewDir === previewDir) activePreviewDir = null;
    if (prevPreviewDir && prevPreviewDir !== previewDir) {
      cleanupPreviewDir(prevPreviewDir);
    }
    return { ok: false, error: '미리보기 창이 이미 닫혔습니다.' };
  }
  if (prevPreviewDir && prevPreviewDir !== previewDir) {
    pendingPreviewDirs.add(prevPreviewDir);
  }
  void targetWindow
    .loadFile(path.join(previewDir, 'index.html'))
    .catch((err) => {
      console.error('[Codock] Failed to load preview index.html:', err);
    })
    .finally(() => {
      if (prevPreviewDir && prevPreviewDir !== previewDir && prevPreviewDir !== activePreviewDir) {
        cleanupPreviewDir(prevPreviewDir);
      }
      if (prevPreviewDir) pendingPreviewDirs.delete(prevPreviewDir);
    });
  return { ok: true };
  } catch (err) {
    if (createdPreviewDir && createdPreviewDir !== activePreviewDir) {
      cleanupPreviewDir(createdPreviewDir);
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[Codock] Failed to open preview popup:', err);
    return { ok: false, error: msg };
  }
}

function registerIpcHandlers(): void {
  mcpServer.setCallbacks({
    onLog: (msg) => {
      if (canSendToWindow(mainWindow)) {
        mainWindow.webContents.send('mcp:log', msg);
      }
    },
    onProjectMutated: (project) => {
      if (canSendToWindow(mainWindow)) {
        mainWindow.webContents.send('mcp:projectMutated', project);
      }
    },
  });

  cliBridge.setOutputHandler((ev) => {
    if (canSendToWindow(mainWindow)) {
      mainWindow.webContents.send('cli:output', ev);
    }
  });

  // GitHub one-click upload (Track 70, CDK-R96-01): 6 renderer → main invokes, each authorizing
  // the sender FIRST via requireMainSender. `github:state` is main → renderer only (no handler).
  githubUpload = createGitHubUploadService({
    clientId: (process.env.CODOCK_GITHUB_CLIENT_ID || DEFAULT_GITHUB_CLIENT_ID).trim(),
    safeStorage: {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      encryptString: (plainText) => safeStorage.encryptString(plainText),
      decryptString: (encrypted) => safeStorage.decryptString(encrypted),
      getSelectedStorageBackend: () =>
        typeof safeStorage.getSelectedStorageBackend === 'function'
          ? safeStorage.getSelectedStorageBackend()
          : undefined,
    },
    tokenFilePath: path.join(app.getPath('userData'), GITHUB_TOKEN_FILE_NAME),
    sendState: (snapshot) => {
      if (canSendToWindow(mainWindow)) {
        mainWindow.webContents.send('github:state', snapshot);
      }
    },
    openExternal: (url) => shell.openExternal(url),
    isAllowedSourcePath: (candidate) =>
      isPathWithinAllowedRoots(path.resolve(candidate), [
        ...allowedWorkspaceRoots,
        path.resolve(app.getPath('downloads')),
        path.resolve(os.tmpdir()),
      ]),
    logger: (line) => console.warn(line),
  });
  registerGitHubUploadIpc({
    ipcMain: {
      handle: (channel, listener) => {
        ipcMain.handle(channel, listener as (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown);
      },
    },
    service: githubUpload,
    authorize: (event, channel) => requireMainSender(event as Electron.IpcMainInvokeEvent, channel),
  });

  // Device picker (Track 68, CDK-R95-01): renderer answers the device:pickerOpen modal with
  // device:pickerSelect / device:pickerCancel. Both handlers verify the sender FIRST
  // (mainWindow webContents + main frame + trusted app URL) via requireMainSender.
  registerDevicePickerIpc({
    ipcMain: {
      handle: (channel, listener) => {
        ipcMain.handle(channel, listener as (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown);
      },
    },
    service: devicePicker,
    authorize: (event, channel) => requireMainSender(event as Electron.IpcMainInvokeEvent, channel),
  });

  // Window Controls (Maximize/Restore + Close ONLY — NO minimize)
  ipcMain.handle(
    'window-controls',
    async (event, action: 'toggleMaximize' | 'isMaximized' | 'close') => {
      const isMain = Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
      const isPreview = Boolean(previewWindow && !previewWindow.isDestroyed() && event.sender === previewWindow.webContents);
      const isMainFrame = Boolean(
        event.senderFrame && event.sender.mainFrame && event.senderFrame === event.sender.mainFrame
      );
      const frameUrl = typeof event.senderFrame?.url === 'string' ? event.senderFrame.url : '';
      const isAllowedOrigin = isMain
        ? isAppUrl(frameUrl)
        : isPreview && Boolean(activePreviewDir && isFileUrlWithinDir(frameUrl, activePreviewDir));
      if ((!isMain && !isPreview) || !isMainFrame || !isAllowedOrigin) {
        throw new Error('허용되지 않은 IPC 호출 출처입니다 (window-controls).');
      }
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return false;
      if (action === 'toggleMaximize') {
        if (win.isMaximized()) {
          win.unmaximize();
        } else {
          win.maximize();
        }
        return win.isMaximized();
      }
      if (action === 'isMaximized') {
        return win.isMaximized();
      }
      if (action === 'close') {
        win.close();
        return true;
      }
      throw new Error(`Unsupported window-controls action: ${String(action)}`);
    }
  );

  // Native Preview Popup Window
  ipcMain.handle('preview:open', async (event, project: StoredCodockProject) => {
    requireMainSender(event, 'preview:open');
    assertNotQuitting('preview:open');
    return openPreviewPopup(project);
  });

  // Workspace
  ipcMain.handle('workspace:getDefaultDir', async (event) => {
    requireMainSender(event, 'workspace:getDefaultDir');
    return getDefaultWorkspaceDir();
  });

  ipcMain.handle('workspace:pickFolder', async (event) => {
    requireMainSender(event, 'workspace:pickFolder');
    assertNotQuitting('workspace:pickFolder');
    const opts: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Codock 프로젝트 폴더 선택',
    };
    const res =
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showOpenDialog(mainWindow, opts)
        : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    const picked = path.resolve(res.filePaths[0]);
    allowedWorkspaceRoots.add(picked);
    return picked;
  });

  ipcMain.handle('workspace:loadProject', async (event, dir: string) => {
    requireMainSender(event, 'workspace:loadProject');
    return loadProjectFromDir(resolveSafeWorkspaceDir(dir));
  });

  ipcMain.handle('workspace:saveProject', async (event, dir: string, project: StoredCodockProject) => {
    requireMainSender(event, 'workspace:saveProject');
    assertNotQuitting('workspace:saveProject');
    try {
      assertValidProjectPayload(project, 'workspace:saveProject');
      const safeDir = resolveSafeWorkspaceDir(dir);
      const savedPath = saveProjectToDir(safeDir, project);
      clearRecoverySnapshotFromDir(safeDir);
      return { ok: true, path: savedPath, dir: safeDir };
    } catch (err) {
      const errorCode = classifyStorageError(err);
      return {
        ok: false,
        errorCode,
        message: formatStorageErrorKo(errorCode, err instanceof Error ? err.message : String(err)),
      };
    }
  });

  ipcMain.handle('workspace:saveRecoverySnapshot', async (event, dir: string, project: StoredCodockProject) => {
    requireMainSender(event, 'workspace:saveRecoverySnapshot');
    assertNotQuitting('workspace:saveRecoverySnapshot');
    try {
      assertValidProjectPayload(project, 'workspace:saveRecoverySnapshot');
      const safeDir = resolveSafeWorkspaceDir(dir);
      return saveRecoverySnapshotToDir(safeDir, project);
    } catch (err) {
      const errorCode = classifyStorageError(err);
      return { ok: false, errorCode, error: formatStorageErrorKo(errorCode) };
    }
  });

  ipcMain.handle('workspace:loadRecoverySnapshot', async (event, dir: string) => {
    requireMainSender(event, 'workspace:loadRecoverySnapshot');
    try {
      const safeDir = resolveSafeWorkspaceDir(dir);
      return loadRecoverySnapshotFromDir(safeDir);
    } catch {
      return { ok: false, savedAt: null, project: null };
    }
  });

  ipcMain.handle('workspace:clearRecoverySnapshot', async (event, dir: string) => {
    requireMainSender(event, 'workspace:clearRecoverySnapshot');
    assertNotQuitting('workspace:clearRecoverySnapshot');
    try {
      const safeDir = resolveSafeWorkspaceDir(dir);
      clearRecoverySnapshotFromDir(safeDir);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('shell:openPath', async (event, targetPath: string) => {
    requireMainSender(event, 'shell:openPath');
    assertNotQuitting('shell:openPath');
    if (typeof targetPath !== 'string' || !targetPath.trim() || targetPath.includes('\0')) return;
    const allowedRoots = [...allowedWorkspaceRoots, path.resolve(os.tmpdir()), path.resolve(app.getPath('downloads'))];
    if (!isPathWithinAllowedRoots(targetPath, allowedRoots)) {
      throw new Error(`허용된 경로 범위를 벗어난 열기 요청입니다: ${targetPath}`);
    }
    const resolvedTarget = path.resolve(targetPath);
    if (!isPathWithinAllowedRoots(resolvedTarget, allowedRoots)) {
      throw new Error(`허용된 경로 범위를 벗어난 열기 요청입니다: ${resolvedTarget}`);
    }
    try {
      if (!pathPresentNoFollow(resolvedTarget)) return;
      const realTarget = fs.realpathSync(resolvedTarget);
      if (!isPathWithinAllowedRoots(realTarget, allowedRoots)) {
        throw new Error(`허용된 경로 범위를 벗어난 심볼릭 링크입니다: ${realTarget}`);
      }
      const stat = fs.statSync(realTarget);
      const isMacBundleDir =
        process.platform === 'darwin' &&
        /\.(app|action|appex|bundle|framework|kext|mdimporter|mpkg|pkg|plugin|prefpane|qlgenerator|saver|service|systemextension|wdgt|workflow|xpc)$/i.test(realTarget);
      if (stat.isFile() || isMacBundleDir) {
        shell.showItemInFolder(realTarget);
      } else if (stat.isDirectory()) {
        const openErr = await shell.openPath(realTarget);
        if (openErr) {
          console.error('[Codock] shell:openPath error:', openErr);
        }
      }
    } catch (err) {
      console.error('[Codock] shell:openPath failed:', err);
      if (err instanceof Error && err.message.includes('심볼릭 링크')) {
        throw err;
      }
    }
  });

  // Exporters (3 targets)
  ipcMain.handle('export:getCapabilities', async (event) => {
    requireMainSender(event, 'export:getCapabilities');
    const evcStatus = resolveEvcCompiler();
    return {
      evcCompilerConfigured: evcStatus.configured,
      evcCompilerReason: evcStatus.configured ? undefined : evcStatus.reason,
      evcCompilerMode: evcStatus.mode,
    };
  });

  ipcMain.handle(
    'export:webBdm',
    async (
      event,
      project: StoredCodockProject,
      outDir?: string,
      opts?: { storePrFolder?: boolean; enforceDualRuntime?: boolean },
      requestId?: string
    ) => {
      requireMainSender(event, 'export:webBdm');
      assertNotQuitting('export:webBdm');
      assertValidProjectPayload(project, 'export:webBdm');
      const { signal, cleanup } = exportCancelRegistry.register(requestId);
      try {
        const safeOutDir = typeof outDir === 'string' && outDir.trim() ? resolveSafeWorkspaceDir(outDir) : getDefaultOutDir(project);
        return await exportWebBdm(project, safeOutDir, {
          ...(opts || {}),
          enforceDualRuntime: opts?.enforceDualRuntime !== false,
          signal,
        });
      } finally {
        cleanup();
      }
    }
  );

  ipcMain.handle(
    'export:flutterBdm',
    async (
      event,
      project: StoredCodockProject,
      outDir?: string,
      requestId?: string,
      opts?: { enforceDualRuntime?: boolean }
    ) => {
      requireMainSender(event, 'export:flutterBdm');
      assertNotQuitting('export:flutterBdm');
      assertValidProjectPayload(project, 'export:flutterBdm');
      const { signal, cleanup } = exportCancelRegistry.register(requestId);
      try {
        const safeOutDir = typeof outDir === 'string' && outDir.trim() ? resolveSafeWorkspaceDir(outDir) : getDefaultOutDir(project);
        return await exportFlutterBdm(project, safeOutDir, {
          enforceDualRuntime: opts?.enforceDualRuntime !== false,
          signal,
        });
      } finally {
        cleanup();
      }
    }
  );

  ipcMain.handle(
    'export:electronApp',
    async (
      event,
      project: StoredCodockProject,
      platforms: ElectronTargetPlatform[],
      autoDownloadRuntime = false,
      outDir?: string,
      requestId?: string,
      opts?: { enforceDualRuntime?: boolean }
    ) => {
      requireMainSender(event, 'export:electronApp');
      assertNotQuitting('export:electronApp');
      assertValidProjectPayload(project, 'export:electronApp');
      const allowedPlatforms = new Set<ElectronTargetPlatform>(['win32-x64', 'darwin-arm64', 'linux-x64']);
      if (!Array.isArray(platforms) || platforms.length === 0 || platforms.some((p) => typeof p !== 'string' || !allowedPlatforms.has(p as ElectronTargetPlatform))) {
        throw new Error('유효하지 않은 Electron 대상 플랫폼 목록입니다.');
      }
      const safeAutoDownload = autoDownloadRuntime === true;
      const { signal, cleanup } = exportCancelRegistry.register(requestId);
      try {
        return await exportElectronApp(
          project,
          platforms,
          typeof outDir === 'string' && outDir.trim() ? resolveSafeWorkspaceDir(outDir) : getDefaultOutDir(project),
          safeAutoDownload,
          {
            enforceDualRuntime: opts?.enforceDualRuntime !== false,
            signal,
          }
        );
      } finally {
        cleanup();
      }
    }
  );

  ipcMain.handle('export:cancel', async (event, requestId: string) => {
    requireMainSender(event, 'export:cancel');
    if (typeof requestId !== 'string' || !requestId.trim()) return false;
    return exportCancelRegistry.cancel(requestId);
  });

  ipcMain.handle(
    'export:saveArchive',
    async (event, filename: string, data: Uint8Array, outDir?: string) => {
      requireMainSender(event, 'export:saveArchive');
      if (isQuitting) {
        return { ok: false, message: '애플리케이션 종료 중에는 아카이브를 저장할 수 없습니다.' };
      }
      try {
        if (!ArrayBuffer.isView(data) && !Buffer.isBuffer(data)) {
          return { ok: false, message: '저장할 아카이브 데이터가 올바르지 않습니다.' };
        }
        const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
        const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
        if (buf.byteLength === 0 || buf.byteLength > MAX_ARCHIVE_BYTES) {
          return { ok: false, message: '아카이브 크기가 허용 범위(1B~100MB)를 벗어났습니다.' };
        }
        if (typeof filename !== 'string' || !filename.trim()) {
          return { ok: false, message: '저장할 아카이브 파일명이 올바르지 않습니다.' };
        }
        const allowedExt = extractAllowedArchiveExt(filename);
        if (!allowedExt) {
          return { ok: false, message: '허용되지 않은 아카이브 확장자입니다(.zip, .bdm, .web.BDM, .flutter.BDM만 가능).' };
        }
        const safeOutDir = typeof outDir === 'string' && outDir.trim() ? resolveSafeWorkspaceDir(outDir) : app.getPath('downloads');
        const targetDir = safeOutDir;
        try {
          if (fs.lstatSync(targetDir).isSymbolicLink()) {
            return { ok: false, message: '심볼릭 링크 디렉터리에는 아카이브를 저장할 수 없습니다.' };
          }
        } catch (lstatErr: unknown) {
          if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') throw lstatErr;
        }
        fs.mkdirSync(targetDir, { recursive: true });
        const base = sanitizeExportFilename(allowedExt.baseRaw, 'codock-export');
        const ext = allowedExt.ext;
        const { filePath: outputPath } = resolveCollisionSafePath(targetDir, base, ext, { avoidCollision: true });
        writeBufferAtomic(outputPath, buf);
        return { ok: true, outputPath, bytes: buf.byteLength };
      } catch (err) {
        return {
          ok: false,
          message: `아카이브 저장 실패: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
  );

  // MCP + Cloudflare Tunnel
  ipcMain.handle(
    'mcp:start',
    async (event, workspaceDir: string, withTunnel: boolean, currentProject?: StoredCodockProject) => {
      requireMainSender(event, 'mcp:start');
      assertNotQuitting('mcp:start');
      const safeDir = resolveSafeWorkspaceDir(workspaceDir);
      if (currentProject !== undefined && currentProject !== null) {
        assertValidProjectPayload(currentProject, 'mcp:start');
        saveProjectToDir(safeDir, currentProject);
      }
      return mcpServer.start(safeDir, withTunnel === true);
    }
  );

  ipcMain.handle('mcp:stop', async (event) => {
    requireMainSender(event, 'mcp:stop');
    return mcpServer.stop();
  });

  ipcMain.handle('mcp:status', async (event) => {
    requireMainSender(event, 'mcp:status');
    return mcpServer.getStatus();
  });

  // Embedded Antigravity CLI & Shell
  ipcMain.handle('cli:start', async (event, command: string, args: string[], cwd: string) => {
    requireMainSender(event, 'cli:start');
    assertNotQuitting('cli:start');
    if (typeof command !== 'string' || !ALLOWED_CLI_COMMANDS.has(command)) {
      throw new Error(`허용되지 않은 CLI 명령입니다: ${String(command)}`);
    }
    const safeArgs = command === 'shell' ? [] : validateCliArgs(args);
    return cliBridge.startSession(command, safeArgs, resolveSafeWorkspaceDir(cwd));
  });

  ipcMain.handle('cli:sendInput', async (event, sessionId: string, input: string) => {
    requireMainSender(event, 'cli:sendInput');
    assertNotQuitting('cli:sendInput');
    if (typeof sessionId !== 'string' || !sessionId.trim()) return;
    if (typeof input !== 'string' || input.length > 65536) {
      throw new Error('CLI 입력값이 허용 범위(64KB)를 벗어났습니다.');
    }
    if (Buffer.byteLength(input, 'utf8') > 65536) {
      throw new Error('CLI 입력값이 허용 범위(64KB)를 벗어났습니다.');
    }
    cliBridge.sendInput(sessionId, input);
  });

  ipcMain.handle('cli:kill', async (event, sessionId: string) => {
    requireMainSender(event, 'cli:kill');
    if (typeof sessionId !== 'string' || !sessionId.trim()) return;
    cliBridge.kill(sessionId);
  });

  ipcMain.handle('cli:detectTools', async (event) => {
    requireMainSender(event, 'cli:detectTools');
    return cliBridge.detectTools();
  });

  // S12: Google OAuth loopback callback server for packaged Electron (file:// origin)
  ipcMain.handle('oauth:startLoopbackLogin', async (event, opts?: { scope?: string; expectedState?: string }) => {
    requireMainSender(event, 'oauth:startLoopbackLogin');
    activeOAuthLoopback?.close();
    activeOAuthLoopback = null;
    const scope = typeof opts?.scope === 'string' && opts.scope.trim() ? opts.scope.trim() : 'drive.appdata';
    const expectedState =
      typeof opts?.expectedState === 'string' && opts.expectedState.trim() ? opts.expectedState.trim() : undefined;
    const handle = await createLoopbackOAuthServer({
      scope,
      expectedState,
      target: 'desktop',
    });
    activeOAuthLoopback = handle;

    const popupWin = new BrowserWindow(buildElectronOAuthPopupWindowOptions());
    popupWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    popupWin.webContents.on('will-navigate', (navEvent, targetUrl) => {
      if (targetUrl.startsWith(handle.redirectUrl)) return;
      if (!isAllowedOAuthNavigationUrl(targetUrl)) {
        navEvent.preventDefault();
      }
    });
    popupWin.webContents.on('will-redirect', (details) => {
      if (details.url.startsWith(handle.redirectUrl)) return;
      if (!isAllowedOAuthNavigationUrl(details.url)) {
        details.preventDefault();
      }
    });
    popupWin.on('closed', () => {
      if (activeOAuthLoopback === handle) {
        handle.close();
      }
    });

    void popupWin.loadURL(handle.loginUrl).catch((err) => {
      console.error('[Codock] Failed to load OAuth popup URL:', err);
      handle.close();
    });

    try {
      return await handle.waitForResult();
    } finally {
      if (activeOAuthLoopback === handle) {
        activeOAuthLoopback = null;
      }
      if (!popupWin.isDestroyed()) {
        try {
          popupWin.close();
        } catch {
          // ignore close error
        }
      }
    }
  });

  ipcMain.handle('oauth:cancelLoopbackLogin', async (event) => {
    requireMainSender(event, 'oauth:cancelLoopbackLogin');
    activeOAuthLoopback?.close();
    activeOAuthLoopback = null;
  });
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createMainWindow();
  // CDX-11: Auto-updater scaffold (disabled by default; no network/download unless opted in after activation)
  initAutoUpdaterScaffold({ isPackaged: app.isPackaged });
  app.on('activate', () => {
    if (isQuitting) return;
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', (event) => {
  if (previewWindow && !previewWindow.isDestroyed()) {
    try {
      previewWindow.close();
    } catch {
      // ignore close errors during shutdown
    }
  }
  cleanupPreviewDir(activePreviewDir);
  activePreviewDir = null;
  for (const dir of pendingPreviewDirs) {
    cleanupPreviewDir(dir);
  }
  pendingPreviewDirs.clear();
  if (isQuitting) return;
  isQuitting = true;
  event.preventDefault();
  exportCancelRegistry.cancelAll();
  devicePicker.cancelAll();
  githubUpload?.dispose();
  activeOAuthLoopback?.close();
  activeOAuthLoopback = null;
  cliBridge.killAll();
  let shutdownTimer: ReturnType<typeof setTimeout> | null = null;
  void Promise.race([
    mcpServer.stop().catch(() => undefined),
    new Promise<void>((resolve) => {
      shutdownTimer = setTimeout(resolve, 3000);
      shutdownTimer.unref?.();
    }),
  ]).finally(() => {
    if (shutdownTimer !== null) {
      clearTimeout(shutdownTimer);
      shutdownTimer = null;
    }
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
