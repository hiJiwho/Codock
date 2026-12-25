import { contextBridge, ipcRenderer } from 'electron';

/**
 * Minimal preload script for the Live Preview popup window (CDK-R2-01).
 * Exposes ONLY window maximize/close controls so untrusted preview code
 * cannot access cli, mcp, workspace, export, or shell APIs.
 */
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
});
