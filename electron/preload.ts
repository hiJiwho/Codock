import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('codockElectron', {
  isElectron: true,
  platform: process.platform,
  windowControls: {
    toggleMaximize: () => ipcRenderer.invoke('window-controls', 'toggleMaximize'),
    isMaximized: () => ipcRenderer.invoke('window-controls', 'isMaximized'),
    close: () => ipcRenderer.invoke('window-controls', 'close'),
    onMaximizedChanged: (cb: (maximized: boolean) => void) => {
      if (typeof cb !== 'function') return () => {};
      const listener = (_: unknown, maximized: boolean) => cb(Boolean(maximized));
      ipcRenderer.on('window-controls:maximized-changed', listener);
      return () => {
        ipcRenderer.removeListener('window-controls:maximized-changed', listener);
      };
    },
  },
  preview: {
    open: (project: unknown) => ipcRenderer.invoke('preview:open', project),
  },
  // Track 68 (CDK-R95-01): Electron device picker bridge (serial / usb / bluetooth / hid).
  // Main → renderer: `device:pickerOpen` payload. Renderer → main: select / cancel invokes.
  device: {
    picker: {
      onOpen: (cb: (payload: unknown) => void) => {
        if (typeof cb !== 'function') return () => {};
        const listener = (_: unknown, payload: unknown) => cb(payload);
        ipcRenderer.on('device:pickerOpen', listener);
        return () => {
          ipcRenderer.removeListener('device:pickerOpen', listener);
        };
      },
      select: (requestId: unknown, deviceId: unknown) =>
        ipcRenderer.invoke(
          'device:pickerSelect',
          typeof requestId === 'string' ? requestId : '',
          typeof deviceId === 'string' ? deviceId : ''
        ),
      cancel: (requestId: unknown) =>
        ipcRenderer.invoke('device:pickerCancel', typeof requestId === 'string' ? requestId : ''),
    },
  },
  // Track 70 (CDK-R96-01): GitHub one-click upload bridge (Device Flow + safeStorage).
  // The renderer only receives sanitized state snapshots — the access token never crosses IPC.
  // S12: Google OAuth loopback callback bridge for packaged Electron (file:// origin).
  oauth: {
    startLoopbackLogin: (opts?: { scope?: string; expectedState?: string }) =>
      ipcRenderer.invoke('oauth:startLoopbackLogin', opts ?? {}),
    cancelLoopbackLogin: () => ipcRenderer.invoke('oauth:cancelLoopbackLogin'),
  },
    github: {
    onState: (cb: (snapshot: unknown) => void) => {
      if (typeof cb !== 'function') return () => {};
      const listener = (_: unknown, snapshot: unknown) => cb(snapshot);
      ipcRenderer.on('github:state', listener);
      return () => {
        ipcRenderer.removeListener('github:state', listener);
      };
    },
    getState: () => ipcRenderer.invoke('github:getState'),
    startDeviceFlow: () => ipcRenderer.invoke('github:startDeviceFlow'),
    cancelDeviceFlow: () => ipcRenderer.invoke('github:cancelDeviceFlow'),
    openVerification: () => ipcRenderer.invoke('github:openVerification'),
    upload: (request: unknown) => ipcRenderer.invoke('github:upload', request ?? null),
    logout: () => ipcRenderer.invoke('github:logout'),
  },
  workspace: {
    getDefaultDir: () => ipcRenderer.invoke('workspace:getDefaultDir'),
    pickFolder: () => ipcRenderer.invoke('workspace:pickFolder'),
    loadProject: (dir: string) => ipcRenderer.invoke('workspace:loadProject', dir),
    saveProject: (dir: string, project: unknown) =>
      ipcRenderer.invoke('workspace:saveProject', dir, project),
    saveRecoverySnapshot: (dir: string, project: unknown) =>
      ipcRenderer.invoke('workspace:saveRecoverySnapshot', dir, project),
    loadRecoverySnapshot: (dir: string) =>
      ipcRenderer.invoke('workspace:loadRecoverySnapshot', dir),
    clearRecoverySnapshot: (dir: string) =>
      ipcRenderer.invoke('workspace:clearRecoverySnapshot', dir),
    openPath: (targetPath: string) => ipcRenderer.invoke('shell:openPath', targetPath),
  },
  export: {
    getCapabilities: () => ipcRenderer.invoke('export:getCapabilities'),
    webBdm: (
      project: unknown,
      outDir?: string,
      opts?: { storePrFolder?: boolean; enforceDualRuntime?: boolean },
      requestId?: string
    ) => ipcRenderer.invoke('export:webBdm', project, outDir, opts, requestId),
    flutterBdm: (
      project: unknown,
      outDir?: string,
      requestId?: string,
      opts?: { enforceDualRuntime?: boolean }
    ) => ipcRenderer.invoke('export:flutterBdm', project, outDir, requestId, opts),
    electronApp: (
      project: unknown,
      platforms: string[],
      autoDownloadRuntime = false,
      outDir?: string,
      requestId?: string,
      opts?: { enforceDualRuntime?: boolean }
    ) =>
      ipcRenderer.invoke(
        'export:electronApp',
        project,
        platforms,
        autoDownloadRuntime,
        outDir,
        requestId,
        opts
      ),
    cancel: (requestId: string) => ipcRenderer.invoke('export:cancel', requestId),
    saveArchive: (filename: string, data: Uint8Array, outDir?: string) =>
      ipcRenderer.invoke('export:saveArchive', filename, data, outDir),
  },
  mcp: {
    start: (workspaceDir: string, withTunnel: boolean, currentProject?: unknown) =>
      ipcRenderer.invoke('mcp:start', workspaceDir, withTunnel, currentProject),
    stop: () => ipcRenderer.invoke('mcp:stop'),
    status: () => ipcRenderer.invoke('mcp:status'),
    onLog: (cb: (msg: string) => void) => {
      if (typeof cb !== 'function') return () => {};
      const listener = (_: unknown, msg: string) => cb(msg);
      ipcRenderer.on('mcp:log', listener);
      return () => {
        ipcRenderer.removeListener('mcp:log', listener);
      };
    },
    onProjectMutated: (cb: (project: unknown) => void) => {
      if (typeof cb !== 'function') return () => {};
      const listener = (_: unknown, project: unknown) => cb(project);
      ipcRenderer.on('mcp:projectMutated', listener);
      return () => {
        ipcRenderer.removeListener('mcp:projectMutated', listener);
      };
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
      if (typeof cb !== 'function') return () => {};
      const listener = (_: unknown, ev: unknown) => cb(ev);
      ipcRenderer.on('cli:output', listener);
      return () => {
        ipcRenderer.removeListener('cli:output', listener);
      };
    },
  },
});
