import type { CodockAsset, CodockAssetKind } from '../../sdk/asset-utils';
import type {
  CodockProjectSurfaces,
  CodockScreen,
  CodockSurface,
  CodockSurfaceKind,
} from '../../sdk/surfaces';
import type { InstalledCodockSdkExtension } from '../../sdk/codock-sdk-extension';
import type {
  DevicePickerOpenPayload,
  DevicePickerSelectionResult,
} from '../components/devicePickerModel';
import type {
  GitHubOpenVerificationResponse,
  GitHubUploadRequest,
  GitHubUploadResponse,
  GitHubUploadSnapshot,
} from '../components/githubUploadModel';
export type {
  CodockAsset,
  CodockAssetKind,
  InstalledCodockSdkExtension,
  CodockProjectSurfaces,
  CodockScreen,
  CodockSurface,
  CodockSurfaceKind,
};

export type RuntimeEngine = 'web' | 'flutter';
export type PackagingMode = 'app' | 'bdm';
export type DistributionMode = 'standalone-app' | 'bodock-bdm';
export type PermissionScope = 'standalone-full' | 'bdm-sandbox';
export type ProjectKind = 'electron-app' | 'bodock-flutter' | 'bodock-web';
export type CodingPreference = 'blocks' | 'typescript' | 'ai';
export type EditorMode = 'visual' | 'blocks' | 'code' | 'split';
export type CodeLanguage = 'typescript' | 'dart' | 'html' | 'css' | 'json';
export type ElectronPlatform = 'win32-x64' | 'darwin-arm64' | 'linux-x64';
export type ExportTarget = 'web-bdm' | 'flutter-bdm' | 'electron' | 'flutter-app' | 'web-deploy';

export function resolveProjectBranch(
  engine: RuntimeEngine,
  distribution: DistributionMode,
  useNodeJs?: boolean,
): {
  runtimeEngine: RuntimeEngine;
  distributionMode: DistributionMode;
  packagingMode: PackagingMode;
  projectKind: ProjectKind;
  permissionScope: PermissionScope;
  useNodeJs: boolean;
  locked: true;
} {
  const effectiveNodeJs = engine === 'web' && useNodeJs === true;
  if (effectiveNodeJs) {
    return {
      runtimeEngine: 'web',
      distributionMode: 'standalone-app',
      packagingMode: 'app',
      projectKind: 'electron-app',
      permissionScope: 'standalone-full',
      useNodeJs: true,
      locked: true,
    };
  }
  if (distribution === 'standalone-app') {
    return {
      runtimeEngine: engine,
      distributionMode: distribution,
      packagingMode: 'app',
      projectKind: engine === 'flutter' ? 'bodock-flutter' : 'electron-app',
      permissionScope: 'standalone-full',
      useNodeJs: false,
      locked: true,
    };
  }
  return {
    runtimeEngine: engine,
    distributionMode: distribution,
    packagingMode: 'bdm',
    projectKind: engine === 'flutter' ? 'bodock-flutter' : 'bodock-web',
    permissionScope: 'bdm-sandbox',
    useNodeJs: false,
    locked: true,
  };
}

export interface CodockProjectMeta {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: string;
  runtimeEngine?: RuntimeEngine;
  distributionMode?: DistributionMode;
  packagingMode?: PackagingMode;
  permissionScope?: PermissionScope;
  branchLocked?: boolean;
  projectKind?: ProjectKind;
  codingPreference?: CodingPreference;
  /** JS/TS projects with Node.js APIs enabled are Electron-only (Web/Module targets disabled) */
  useNodeJs?: boolean;
  widgetEnabled: boolean;
  defaultSpanX: number;
  defaultSpanY: number;
}

export interface CodockProject {
  /** Project persistence schema version (Track P-1 migration support) */
  schemaVersion?: number;
  meta: CodockProjectMeta;
  /** Serialized Craft.js JSON node tree for the main app screen */
  uiJson: string;
  /** Optional serialized Craft.js JSON node tree for Bo-dock Home Screen Widget (BDM 2nd/3rd) */
  widgetUiJson?: string;
  /** Codock v2 isolated surfaces model (widget vs main vs multi-screen sub-screens) */
  surfaces?: CodockProjectSurfaces;
  /** Optional direct HTML override for Electron / BDM 3rd pro editing */
  customHtml?: string;
  /** Optional direct CSS override for Electron / BDM 3rd pro editing */
  customCss?: string;
  /** Optional NPM dependencies for Electron standalone apps */
  npmDependencies?: Record<string, string>;
  /** Serialized Blockly XML state */
  blocksXml: string;
  /** Primary TypeScript logic (auto-generated from blocks or edited directly in Monaco) */
  tsCode: string;
  /** Optional Flutter/dart_eval Dart code override (auto-generated from Craft JSON + TS when empty) */
  dartCode: string;
  /** Project-level assets (images/audio/backgrounds) stored as data URIs */
  assets?: CodockAsset[];
  /** Declarative Codock SDK extensions imported via GitHub URL (codock-sdk.json) */
  sdkExtensions?: InstalledCodockSdkExtension[];
  /** Workspace directory path when opened in Electron */
  workspaceDir?: string;
}

export interface McpStatus {
  running: boolean;
  port: number | null;
  localUrl: string | null;
  tunnelUrl: string | null;
  tunnelRunning: boolean;
  token: string | null;
  workspaceDir: string | null;
  lastError?: string | null;
}

export interface CliOutputEvent {
  sessionId: string;
  stream: 'stdout' | 'stderr' | 'system';
  data: string;
  timestamp: number;
}

export interface ExportResult {
  ok: boolean;
  target: ExportTarget;
  outputPath?: string;
  sha256?: string;
  bytes?: number;
  message: string;
  warnings?: string[];
  canceled?: boolean;
  errorCode?: string;
}

export interface CodockWindowControlsAPI {
  toggleMaximize(): Promise<boolean>;
  isMaximized(): Promise<boolean>;
  close(): Promise<void>;
  onMaximizedChanged(cb: (maximized: boolean) => void): () => void;
}

export interface CodockDevicePickerAPI {
  /** Subscribes to main-process `device:pickerOpen` payloads. Returns an unsubscribe function. */
  onOpen(cb: (payload: DevicePickerOpenPayload) => void): () => void;
  select(requestId: string, deviceId: string): Promise<DevicePickerSelectionResult>;
  cancel(requestId: string): Promise<DevicePickerSelectionResult>;
}

export interface CodockGitHubUploadAPI {
  /** Subscribes to main-process `github:state` snapshots. Returns an unsubscribe function. */
  onState(cb: (snapshot: GitHubUploadSnapshot) => void): () => void;
  getState(): Promise<GitHubUploadSnapshot>;
  startDeviceFlow(): Promise<GitHubUploadSnapshot>;
  cancelDeviceFlow(): Promise<GitHubUploadSnapshot>;
  openVerification(): Promise<GitHubOpenVerificationResponse>;
  upload(request: GitHubUploadRequest): Promise<GitHubUploadResponse>;
  logout(): Promise<GitHubUploadSnapshot>;
}

export interface CodockElectronAPI {
  isElectron: true;
  platform: string;
  windowControls?: CodockWindowControlsAPI;
  preview: {
    open(project: CodockProject): Promise<{ ok: boolean }>;
  };
  /** Track 68: device picker modal bridge (present in Electron mainWindow; absent in web). */
  device?: {
    picker: CodockDevicePickerAPI;
  };
  /** Track 70: GitHub one-click upload bridge (Device Flow + safeStorage; token never crosses IPC). */
  github?: CodockGitHubUploadAPI;
  workspace: {
    getDefaultDir(): Promise<string>;
    pickFolder(): Promise<string | null>;
    loadProject(dir: string): Promise<CodockProject | null>;
    saveProject(
      dir: string,
      project: CodockProject
    ): Promise<{ ok: boolean; path: string; dir: string }>;
    openPath(targetPath: string): Promise<void>;
  };
  export: {
    getCapabilities?(): Promise<{
      evcCompilerConfigured: boolean;
      evcCompilerReason?: string;
      evcCompilerMode?: 'external-bin' | 'builtin-flutter';
    }>;
    webBdm(
      project: CodockProject,
      outDir?: string,
      opts?: { storePrFolder?: boolean; enforceDualRuntime?: boolean },
      requestId?: string
    ): Promise<ExportResult>;
    flutterBdm(
      project: CodockProject,
      outDir?: string,
      requestId?: string,
      opts?: { enforceDualRuntime?: boolean }
    ): Promise<ExportResult>;
    electronApp(
      project: CodockProject,
      platforms: ElectronPlatform[],
      autoDownloadRuntime?: boolean,
      outDir?: string,
      requestId?: string,
      opts?: { enforceDualRuntime?: boolean }
    ): Promise<ExportResult[]>;
    cancel?(requestId: string): Promise<boolean>;
    saveArchive?(
      filename: string,
      data: Uint8Array,
      outDir?: string
    ): Promise<{ ok: boolean; outputPath?: string; bytes?: number; message?: string }>;
  };
  mcp: {
    start(workspaceDir: string, withTunnel: boolean, currentProject?: CodockProject): Promise<McpStatus>;
    stop(): Promise<McpStatus>;
    status(): Promise<McpStatus>;
    onLog(cb: (msg: string) => void): () => void;
    onProjectMutated(cb: (project: CodockProject) => void): () => void;
  };
  oauth?: {
    startLoopbackLogin(opts?: { scope?: string; expectedState?: string }): Promise<{
      ok: boolean;
      accessToken?: string;
      email?: string;
      expiresIn?: number;
      state?: string;
      error?: string;
    }>;
    cancelLoopbackLogin(): Promise<void>;
  };
    cli: {
    start(command: string, args: string[], cwd: string): Promise<{ sessionId: string }>;
    sendInput(sessionId: string, input: string): Promise<void>;
    kill(sessionId: string): Promise<void>;
    detectTools(): Promise<{ antigravity: boolean; cloudflared: boolean; dart: boolean }>;
    onOutput(cb: (ev: CliOutputEvent) => void): () => void;
  };
}

declare global {
  interface Window {
    codockElectron?: CodockElectronAPI;
  }
}
