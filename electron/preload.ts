import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('codockElectron', {
  isElectron: true,
  platform: process.platform,
  workspace: {
    pickFolder: () => ipcRenderer.invoke('workspace:pickFolder'),
    loadProject: (dir: string) => ipcRenderer.invoke('workspace:loadProject', dir),
    saveProject: (dir: string, project: unknown) =>
      ipcRenderer.invoke('workspace:saveProject', dir, project),
  },
  export: {
    webBdm: (project: unknown, outDir?: string) =>
      ipcRenderer.invoke('export:webBdm', project, outDir),
    flutterBdm: (project: unknown, outDir?: string) =>
      ipcRenderer.invoke('export:flutterBdm', project, outDir),
    electronApp: (project: unknown, platforms: string[], outDir?: string) =>
      ipcRenderer.invoke('export:electronApp', project, platforms, outDir),
  },
  mcp: {
    start: (workspaceDir: string, withTunnel: boolean) =>
      ipcRenderer.invoke('mcp:start', workspaceDir, withTunnel),
    stop: () => ipcRenderer.invoke('mcp:stop'),
    status: () => ipcRenderer.invoke('mcp:status'),
    onLog: (cb: (msg: string) => void) => {
      const listener = (_: unknown, msg: string) => cb(msg);
      ipcRenderer.on('mcp:log', listener);
      return () => ipcRenderer.removeListener('mcp:log', listener);
    },
    onProjectMutated: (cb: (project: unknown) => void) => {
      const listener = (_: unknown, project: unknown) => cb(project);
      ipcRenderer.on('mcp:projectMutated', listener);
      return () => ipcRenderer.removeListener('mcp:projectMutated', listener);
    },
  },
  cli: {
    start: (command: string, args: string[], cwd: string) =>
      ipcRenderer.invoke('cli:start', command, args, cwd),
    sendInput: (sessionId: string, input: string) =>
      ipcRenderer.invoke('cli:sendInput', sessionId, input),
    kill: (sessionId: string) => ipcRenderer.invoke('cli:kill', sessionId),
    detectTools: () => ipcRenderer.invoke('cli:detectTools'),
    onOutput: (cb: (ev: unknown) => void) => {
      const listener = (_: unknown, ev: unknown) => cb(ev);
      ipcRenderer.on('cli:output', listener);
      return () => ipcRenderer.removeListener('cli:output', listener);
    },
  },
});
