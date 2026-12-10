import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'path';
import os from 'os';
import {
  CodockMcpServer,
  loadProjectFromDir,
  saveProjectToDir,
  type StoredCodockProject,
} from './mcp/mcpServer';
import { AntigravityCliBridge } from './cli/antigravityBridge';
import { exportWebBdm } from './exporters/webBdmExporter';
import { exportFlutterBdm } from './exporters/flutterBdmExporter';
import { exportElectronApp, type ElectronTargetPlatform } from './exporters/electronExporter';

let mainWindow: BrowserWindow | null = null;
const mcpServer = new CodockMcpServer();
const cliBridge = new AntigravityCliBridge();

function getDefaultOutDir(project: StoredCodockProject): string {
  if (project.workspaceDir) {
    return path.join(project.workspaceDir, 'dist-export');
  }
  return path.join(os.homedir(), 'CodockExports', project.meta.id || 'codock-app');
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 700,
    title: 'Codock Studio — Bo-dock SDK & Builder',
    backgroundColor: '#0A0D14',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  mcpServer.setCallbacks({
    onLog: (msg) => mainWindow?.webContents.send('mcp:log', msg),
    onProjectMutated: (project) => mainWindow?.webContents.send('mcp:projectMutated', project),
  });

  cliBridge.setOutputHandler((ev) => {
    mainWindow?.webContents.send('cli:output', ev);
  });

  // Workspace
  ipcMain.handle('workspace:pickFolder', async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openDirectory', 'createDirectory'],
      title: 'Codock 프로젝트 폴더 선택',
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('workspace:loadProject', async (_, dir: string) => {
    return loadProjectFromDir(dir);
  });

  ipcMain.handle('workspace:saveProject', async (_, dir: string, project: StoredCodockProject) => {
    const savedPath = saveProjectToDir(dir, project);
    return { ok: true, path: savedPath };
  });

  // Exporters (3 targets)
  ipcMain.handle('export:webBdm', async (_, project: StoredCodockProject, outDir?: string) => {
    return exportWebBdm(project, outDir || getDefaultOutDir(project));
  });

  ipcMain.handle('export:flutterBdm', async (_, project: StoredCodockProject, outDir?: string) => {
    return exportFlutterBdm(project, outDir || getDefaultOutDir(project));
  });

  ipcMain.handle(
    'export:electronApp',
    async (_, project: StoredCodockProject, platforms: ElectronTargetPlatform[], outDir?: string) => {
      return exportElectronApp(project, platforms, outDir || getDefaultOutDir(project));
    }
  );

  // MCP + Cloudflare Tunnel
  ipcMain.handle('mcp:start', async (_, workspaceDir: string, withTunnel: boolean) => {
    return mcpServer.start(workspaceDir, withTunnel);
  });

  ipcMain.handle('mcp:stop', async () => {
    return mcpServer.stop();
  });

  ipcMain.handle('mcp:status', async () => {
    return mcpServer.getStatus();
  });

  // Embedded Antigravity / Gemini / Shell CLI
  ipcMain.handle('cli:start', async (_, command: string, args: string[], cwd: string) => {
    return cliBridge.startSession(command, args, cwd);
  });

  ipcMain.handle('cli:sendInput', async (_, sessionId: string, input: string) => {
    cliBridge.sendInput(sessionId, input);
  });

  ipcMain.handle('cli:kill', async (_, sessionId: string) => {
    cliBridge.kill(sessionId);
  });

  ipcMain.handle('cli:detectTools', async () => {
    return cliBridge.detectTools();
  });
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', () => {
  cliBridge.killAll();
  void mcpServer.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
