import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Blocks,
  CheckCircle2,
  Cloud,
  CloudUpload,
  Code2,
  Columns2,
  Command,
  Copy,
  Download,
  FolderOpen,
  Home,
  Image as ImageIcon,
  Layers,
  Layout,
  LogOut,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Radio,
  Save,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { createReloadableLazy as lazy, retryDynamicImport } from './utils/lazyWithRetry';
import { DevicePickerModal } from './components/DevicePickerModal';
const CraftCanvas = lazy(() => retryDynamicImport(() => import('./builder/CraftCanvas').then((m) => ({ default: m.CraftCanvas })), { cacheKey: 'CraftCanvas' }));
import { buildDriveCopyProjectId } from '../sdk/bdm-manifest';
import { isTunnelEditorEmbedLocation } from '../sdk/tunnel-shell';
import { readTunnelSessionTokenFromHash } from '../sdk/tunnel-shell';
import {
  TUNNEL_PROJECT_SYNC_TIMEOUT_MS,
  buildTunnelProjectAuthHeaders,
  buildTunnelProjectSaveBody,
  classifyTunnelProjectLoadStatus,
  classifyTunnelProjectSaveStatus,
  parseTunnelProjectResponseBody,
  tunnelProjectSyncBadge,
  tunnelProjectSyncBannerText,
  tunnelProjectSyncFromLoad,
  tunnelProjectSyncFromSave,
  buildTunnelProjectSaveHeaders,
  classifyTunnelDraftConflict,
  classifyTunnelHashChange,
  createTunnelTaskQueue,
  parseTunnelProjectConflictBody,
  planTunnelWebSave,
  tunnelDraftConflictCopy,
  tunnelSaveConflictCopy,
  classifyTunnelAutoSave,
  classifyTunnelConflictReloadPc,
  classifyTunnelPcRecheck,
  classifyTunnelReloadGuard,
  computeTunnelProjectContentHash,
  createTunnelProjectHashMemo,
  isTunnelUnloadProjectTooLarge,
  parseTunnelProjectErrorBody,
  planTunnelUnloadFlush,
  rememberTunnelProjectHashMemo,
  resolveTunnelAutoSaveContentChanged,
  resolveTunnelOfflineRetryAttempt,
  resolveTunnelProjectHashAsync,
  resolveTunnelProjectHashSync,
  tunnelConflictReloadPcUnreadableCopy,
  tunnelServerErrorDetail,
  tunnelStorageBlockedNotice,
  type TunnelConflictPcUnreadable,
  type TunnelConflictReloadPcOutcome,
  type TunnelProjectHashMemo,
  type TunnelProjectSyncStatus,
  type TunnelTaskQueue,
} from '../sdk/tunnel-project-sync';
import {
  LOCAL_PROJECT_LIBRARY_KEY,
  createLocalProjectCopy,
  parseLocalProjectLibrary,
  pruneLocalProjectLibraryBySize,
  removeLocalProjectEntry,
  serializeLocalProjectLibrary,
  upsertLocalProjectEntry,
  type LocalProjectLibraryEntry,
} from '../sdk/local-project-library';
import { STARTER_UI_JSON } from './builder/starterUiJson';
const BlocklyWorkspace = lazy(() => retryDynamicImport(() => import('./logic/BlocklyWorkspace').then((m) => ({ default: m.BlocklyWorkspace })), { cacheKey: 'BlocklyWorkspace' }));
import {
  createTsDivergenceGuard,
  isTsCodeDiverged,
  normalizeLineEndings,
} from './logic/tsDivergenceGuard';
const CodeEditor = lazy(() => retryDynamicImport(() => import('./editor/CodeEditor').then((m) => ({ default: m.CodeEditor })), { cacheKey: 'CodeEditor' }));
const ExportModal = lazy(() => retryDynamicImport(() => import('./panels/ExportModal').then((m) => ({ default: m.ExportModal })), { cacheKey: 'ExportModal' }));
const McpPanel = lazy(() => retryDynamicImport(() => import('./panels/McpPanel').then((m) => ({ default: m.McpPanel })), { cacheKey: 'McpPanel' }));
const AntigravityPanel = lazy(() => retryDynamicImport(() => import('./panels/AntigravityPanel').then((m) => ({ default: m.AntigravityPanel })), { cacheKey: 'AntigravityPanel' }));
import { MAX_EXTENSIONS_PER_PROJECT, MAX_TOTAL_DYNAMIC_BLOCKS, normalizeGitHubSdkUrl } from '../sdk/codock-sdk-extension';
import {
  CODOCK_PROJECT_SCHEMA_VERSION,
  DRAFT_MIGRATED_KEY,
  DRAFT_STORAGE_KEY,
  computeProjectHash,
  migrateAndSanitizeProject,
  safeReadLocalDraft,
  safeWriteLocalDraft,
  clearLocalDraftStorage,
} from '../sdk/project-resilience';
import { isEscapeKey, useModalA11y } from './utils/useModalA11y';
import { useBackdropDismiss } from './utils/useBackdropDismiss';
import {
  formatModShortcut,
  getCommandPaletteShortcutLabel,
  getCommandPaletteShortcutTooltip,
  isCommandPaletteShortcut,
  isMacPlatform,
} from './utils/shortcutLabels';
import { syncPaletteScrollToActiveOption } from './utils/commandPaletteScroll';
import { formatAutoSaveStatusLabel, writeLocalDraftThrottled, type AutosaveBackupTracker } from './utils/autosaveHelper';

function getLocalStorageSafe(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function loadStudioPreferencesSafe(): StudioPreferences {
  const storage = getLocalStorageSafe();
  if (!storage) return parseStudioPreferences(null);
  try {
    return parseStudioPreferences(storage.getItem(STUDIO_PREFERENCES_STORAGE_KEY));
  } catch {
    // Blocked storage access — fall back to the default studio preferences.
    return parseStudioPreferences(null);
  }
}
import {
  SAVE_BUTTON_FEEDBACK_MS,
  formatLocalSaveToastMessage,
  shouldEmitSaveToast,
} from './utils/saveFeedback';
import {
  HomeScreen,
  type CreateProjectOptions,
  type StarterTemplate,
} from './panels/HomeScreen';
const ProjectSettingsModal = lazy(() => retryDynamicImport(() => import('./panels/ProjectSettingsModal').then((m) => ({ default: m.ProjectSettingsModal })), { cacheKey: 'ProjectSettingsModal' }));
const PreviewPane = lazy(() => retryDynamicImport(() => import('./panels/PreviewPane').then((m) => ({ default: m.PreviewPane })), { cacheKey: 'PreviewPane' }));
const AssetStudioPanel = lazy(() => retryDynamicImport(() => import('./panels/AssetStudioPanel').then((m) => ({ default: m.AssetStudioPanel })), { cacheKey: 'AssetStudioPanel' }));
import {
  hasCompletedOnboarding,
  markOnboardingCompleted,
} from './panels/onboardingStorage';
const OnboardingOverlay = lazy(() => retryDynamicImport(() => import('./panels/OnboardingOverlay').then((m) => ({ default: m.OnboardingOverlay })), { cacheKey: 'OnboardingOverlay' }));
import { inlineAssetDataUris } from '../sdk/asset-utils';
import { extractCompIdsFromUiJson, STARTER_WIDGET_UI_JSON } from './utils/uiTreeUtils';
import { renderSandboxedPopupPreview } from './utils/sandboxedPopupPreview';
import {
  beginStudioDeviceRun,
  bindStudioDeviceRun,
  collectStudioDevicePermissionBadges,
  injectStudioDeviceBridge,
  injectStudioDeviceProxyScript,
  isStudioDeviceBridgeInjected,
  subscribeStudioDeviceWiring,
  syncStudioDeviceMode,
} from './services/device/studio-device-wiring.mjs';
import { PanelErrorBoundary } from './components/PanelErrorBoundary';
import { ModalLoadingFallback, PanelLoadingFallback } from './components/PanelErrorBoundary';
import {
  DriveConflictError,
  clearGoogleAuth,
  consumeOAuthRedirectCallback,
  listDriveProjects,
  loadDriveProject,
  loadGoogleAuth,
  saveDriveProject,
  startGoogleOAuthLogin,
  type DriveProjectFile,
  type GoogleAuthSession,
} from './utils/googleDriveSync';
import { TITLEBAR_HEIGHT, TITLEBAR_ICON_SIZE, TITLEBAR_TOOLTIPS, injectWebTitlebar } from '../sdk/titlebar-spec';
import { StudioModeBar } from './panels/StudioModeBar';
import { SdkStorePanel } from './panels/SdkStorePanel';
import { ScreenManagerPanel } from './panels/ScreenManagerPanel';
import { createSdkRegistryClient, type RegistryLoadStatus } from '../sdk/sdk-registry-client';
import type { SdkStoreListItemInput } from '../sdk/sdk-trust-policy';
import {
  addProjectScreen,
  deleteProjectScreen,
  duplicateProjectScreen,
  ensureProjectSurfaces,
  getProjectSurface,
  MAIN_SURFACE_ID,
  renameProjectScreen,
  updateProjectSurface,
  WIDGET_SURFACE_ID,
} from '../sdk/surfaces';
import { LibraryBlockifyPanel } from './panels/LibraryBlockifyPanel';
import { FigmaAutoLayoutPanel, FigmaLayerList } from './panels/FigmaLayoutPanes';
import {
  STUDIO_PREFERENCES_STORAGE_KEY,
  parseStudioPreferences,
  serializeStudioPreferences,
  getStudioModeDescriptor,
  getStudioTargetPlatform,
  normalizeStudioMode,
  assessStudioSwitch,
  extractWorkspaceBlockTypes,
  formatStudioSwitchSummary,
  toggleEditorLayout,
  syncProjectMetaForStudioMode,
  toggleStudioMode,
  type StudioMode,
  type StudioPreferences,
  type StudioSwitchImpact,
} from '../sdk/studio-mode';
import type { CodockProject, CodockProjectMeta, EditorMode } from './types/project';

const STARTER_TS_CODE = `// Codock TypeScript — 일반 앱 / Bo-dock 공용 로직 (안전 권한: storage, toast)
let saveCount = 0;

async function initApp(): Promise<void> {
  const saved = await codock.storage.get('latest_notice');
  if (saved) {
    codock.ui.setText('txt_result', '최근 메모: ' + saved);
  }
}

codock.ui.onClick('btn_save', async (): Promise<void> => {
  const notice = codock.ui.getValue('input_notice').trim();
  if (!notice) {
    codock.toast('내용을 먼저 입력해주세요.', 'warn');
    return;
  }
  saveCount += 1;
  await codock.storage.set('latest_notice', notice);
  codock.ui.setText('txt_result', '저장됨: ' + notice);
  codock.ui.setText('stat_count', saveCount + '회');
  codock.ui.setText('stat_time', codock.now('time'));
  codock.toast('저장 완료!', 'success');
});

codock.ui.onClick('btn_copy', async (): Promise<void> => {
  const text = codock.ui.getText('txt_result');
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
  }
  codock.toast('클립보드에 복사했습니다!', 'info');
});

void initApp();
`;

function formatProjectBranchLabel(meta: CodockProjectMeta, activeStudioMode?: StudioMode): string {
  const runtime =
    activeStudioMode ||
    meta.runtimeEngine ||
    (meta.projectKind === 'bodock-flutter' ? 'flutter' : 'web');
  const packaging =
    meta.packagingMode ||
    (meta.distributionMode === 'standalone-app' || meta.projectKind === 'electron-app'
      ? 'app'
      : 'bdm');

  if (runtime === 'web' && meta.useNodeJs) return 'Electron 전용 앱 (Node.js)';
  if (runtime === 'web' && packaging === 'app') return 'Web 독립 앱';
  if (runtime === 'web' && packaging === 'bdm') return 'Web 보독 모듈 (.web.BDM)';
  if (runtime === 'flutter' && packaging === 'app') return 'Flutter 독립 앱';
  return 'Flutter 보독 모듈 (.flutter.BDM)';
}

const INITIAL_PROJECT: CodockProject = {
  schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
  meta: {
    id: 'class-notice',
    name: '학급 알림장',
    version: '0.3.0.0',
    author: 'hiJiwho',
    description: 'Craft.js + TS/Blockly로 만든 Codock 프로젝트',
    category: 'education',
    runtimeEngine: 'web',
    distributionMode: 'standalone-app',
    packagingMode: 'app',
    permissionScope: 'standalone-full',
    projectKind: 'electron-app',
    codingPreference: 'blocks',
    useNodeJs: false,
    widgetEnabled: true,
    defaultSpanX: 2,
    defaultSpanY: 2,
  },
  uiJson: STARTER_UI_JSON,
  widgetUiJson: STARTER_WIDGET_UI_JSON,
  customHtml: '',
  customCss: '',
  npmDependencies: {},
  blocksXml: '',
  tsCode: STARTER_TS_CODE,
  dartCode: '',
  assets: [],
  sdkExtensions: [],
};

type DriveSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export const App: React.FC = () => {
  // CDK-R70-04 / CDK-R72-06: tunnel embed location is a state (not a mount-time memo) so a
  // `hashchange` with a rotated `#token=` fragment re-validates instead of keeping the old decision.
  const [tunnelEmbed, setTunnelEmbed] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location
      ? isTunnelEditorEmbedLocation(window.location.hostname, window.location.hash)
      : false,
  );
  const [screen, setScreen] = useState<'home' | 'studio'>('home');
  const isMac = useMemo(() => isMacPlatform(), []);
  const [project, setProject] = useState<CodockProject>(INITIAL_PROJECT);
  const [projectSessionId, setProjectSessionId] = useState(1);
  const [showShortcutHelp, setShowShortcutHelp] = useState(false);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );
  const [tabConflictRaw, setTabConflictRaw] = useState<string | null>(null);
  const [driveConflict, setDriveConflict] = useState<{
    fileId: string;
    remoteModifiedTime: string;
    targetProject: CodockProject;
  } | null>(null);
  const [mode, setMode] = useState<EditorMode>('visual');
  const [splitLogicPane, setSplitLogicPane] = useState<'blocks' | 'code'>('blocks');
  // Round 79 — studio mode (Web / Flutter) + editor layout (classic / figma) preferences.
  const [studioPrefs, setStudioPrefs] = useState<StudioPreferences>(() => loadStudioPreferencesSafe());
  const studioMode = studioPrefs.studioMode;
  const editorLayout = studioPrefs.editorLayout;
  const prototypePreview = studioPrefs.prototypePreview;
  // CDK-R80-02 / CDK-R80-03: derived studio state for the Figma shell + Export target guide.
  const isFigmaLayout = editorLayout === 'figma';
  const studioTargetPlatform = getStudioTargetPlatform(studioMode);
  // Round 82 (Track 25): opt-in device adapter wiring. Without an injected bridge
  // (window.codockDeviceBridge or injectStudioDeviceBridge()) every hook below is a no-op.
  const [deviceWiringRevision, setDeviceWiringRevision] = useState(0);
  useEffect(() => subscribeStudioDeviceWiring(() => setDeviceWiringRevision((n) => n + 1)), []);
  useEffect(() => {
    if (typeof window === 'undefined' || isStudioDeviceBridgeInjected()) return;
    const bridge = (window as unknown as { codockDeviceBridge?: unknown }).codockDeviceBridge;
    if (!bridge) return;
    injectStudioDeviceBridge(bridge, { studioMode });
  }, [studioMode]);
  const devicePermissionBadges = useMemo(() => {
    if (!isStudioDeviceBridgeInjected()) return null;
    return collectStudioDevicePermissionBadges(project.sdkExtensions ?? []);
  }, [project.sdkExtensions, deviceWiringRevision, studioMode]);
  const [studioSwitchNotice, setStudioSwitchNotice] = useState<StudioSwitchImpact | null>(null);
  // R86 (Track 22 P3-7): a studio-switch notice belongs to the project it was raised for — clear it
  // whenever a different project session is loaded (new / open / duplicate / import) so the
  // previous project's banner can never linger over the next project.
  useEffect(() => {
    setStudioSwitchNotice(null);
  }, [projectSessionId]);
  const [figmaSelectedCompId, setFigmaSelectedCompId] = useState<string | null>(null);
  // Portal hosts for the Craft layer panel / property inspector inside the Figma panes.
  const [figmaLeftPortalTarget, setFigmaLeftPortalTarget] = useState<HTMLDivElement | null>(null);
  const [figmaInspectorPortalTarget, setFigmaInspectorPortalTarget] = useState<HTMLDivElement | null>(null);
  const figmaLayersPaneRef = useRef<HTMLElement | null>(null);
  const figmaCanvasPaneRef = useRef<HTMLElement | null>(null);
  const figmaInspectorPaneRef = useRef<HTMLElement | null>(null);
  const [libraryBlockifyOpen, setLibraryBlockifyOpen] = useState(false);
  useEffect(() => {
    const storage = getLocalStorageSafe();
    if (!storage) return;
    try {
      storage.setItem(STUDIO_PREFERENCES_STORAGE_KEY, serializeStudioPreferences(studioPrefs));
    } catch {
      // Storage quota / private mode — the studio preference simply stays in memory.
    }
  }, [studioPrefs]);
  const [aiDockOpen, setAiDockOpen] = useState(false);
  const [aiTab, setAiTab] = useState<'mcp' | 'antigravity'>('mcp');
  const [assetDrawerOpen, setAssetDrawerOpen] = useState(false);
  const [requestedCraftLeftTab, setRequestedCraftLeftTab] = useState<'layers' | 'palette' | 'assets' | null>(null);
  const [previewRestartSignal, setPreviewRestartSignal] = useState(0);
  const [previewStopSignal, setPreviewStopSignal] = useState(0);
  const [showExport, setShowExport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => (tunnelEmbed ? false : !hasCompletedOnboarding()));
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteActiveIndex, setPaletteActiveIndex] = useState(0);
  const [paletteScrollSeq, setPaletteScrollSeq] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const lastSaveToastAtRef = useRef<number>(0);
  const saveFeedbackTimerRef = useRef<number | null>(null);

  // Real Google Drive OAuth & appDataFolder sync state
  const [googleAuth, setGoogleAuth] = useState<GoogleAuthSession | null>(() => loadGoogleAuth());
  const [driveFiles, setDriveFiles] = useState<DriveProjectFile[]>([]);
  // CDK-R70-02: local project library ("내 프로젝트 — 로컬 사본") kept beside the single working draft.
  const [localProjects, setLocalProjects] = useState<LocalProjectLibraryEntry[]>(() => {
    try {
      const storage = getLocalStorageSafe();
      return parseLocalProjectLibrary(storage ? storage.getItem(LOCAL_PROJECT_LIBRARY_KEY) : null);
    } catch {
      return [];
    }
  });
  const [pendingLibraryDelete, setPendingLibraryDelete] = useState<LocalProjectLibraryEntry | null>(null);
  const [activeDriveFileId, setActiveDriveFileId] = useState<string | undefined>(undefined);
  const [driveSyncStatus, setDriveSyncStatus] = useState<DriveSyncStatus>('idle');
  const [driveBusy, setDriveBusy] = useState(false);
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const oauthAbortControllerRef = useRef<AbortController | null>(null);
  const [showDraftMigrationPrompt, setShowDraftMigrationPrompt] = useState(false);
  const [hasLocalDraft, setHasLocalDraft] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [autoSaveError, setAutoSaveError] = useState<string | null>(null);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<number | null>(null);
  const [autoSaveClockNow, setAutoSaveClockNow] = useState<number>(() => Date.now());
  const [pendingDraftOverwrite, setPendingDraftOverwrite] = useState<{
    label: string;
    onConfirm: () => void;
  } | null>(null);
  const draftHydratedRef = useRef(false);
  // CDK-R71-01: bidirectional tunnel workspace sync (PC codock.project.json ↔ editor iframe).
  // The session token lives in this ref (memory) ONLY — never written to localStorage/sessionStorage.
  const [tunnelSyncStatus, setTunnelSyncStatus] = useState<TunnelProjectSyncStatus>('idle');
  const tunnelTokenRef = useRef<string | null>(null);
  const tunnelSyncAbortRef = useRef<AbortController | null>(null);
  // CDK-R72-04: ETag / mtime baseline of the PC file last loaded or saved (for If-Match → 409).
  const tunnelEtagRef = useRef<string | null>(null);
  const tunnelMtimeMsRef = useRef<number | null>(null);
  // CDK-R72-03: FIFO queue so rapid Ctrl+S saves hit PUT /api/project strictly in order.
  const tunnelSaveQueueRef = useRef<TunnelTaskQueue | null>(null);
  if (tunnelSaveQueueRef.current === null) tunnelSaveQueueRef.current = createTunnelTaskQueue();
  // CDK-R73-01: SHA-256 content hash of the project last confirmed on the PC file (GET 200 / PUT 200).
  // Tunnel auto-save compares the current editor content hash against this baseline after each idle.
  const tunnelLastSyncedHashRef = useRef<string | null>(null);
  // CDK-R73-01: meta.id of the project the PC baseline belongs to (auto-save never overwrites a
  // *different* project the user opened/created in the editor; an explicit Ctrl+S still saves it).
  const tunnelLastSyncedProjectIdRef = useRef<string | null>(null);
  // CDK-R73-01/05: latest sync status for async closures (auto-save error notice dedupe).
  const tunnelSyncStatusRef = useRef<TunnelProjectSyncStatus>('idle');
  tunnelSyncStatusRef.current = tunnelSyncStatus;
  // CDK-R73-05: Korean server error detail for the PC save failure banner (null when none).
  const [tunnelSaveErrorDetail, setTunnelSaveErrorDetail] = useState<string | null>(null);
  // CDK-R72-01: browser draft differs from the PC file → recovery/selection banner (never silent overwrite).
  // CDK-R73-02: `source: 'memory'` = edits still only in memory (inside the 400ms autosave window).
  const [tunnelDraftConflict, setTunnelDraftConflict] = useState<{
    pcProject: CodockProject;
    draftSavedAt: string | null;
    source?: 'draft' | 'memory';
  } | null>(null);
  // CDK-R72-04: PUT /api/project returned 409 Conflict (PC file changed externally) → reload/overwrite banner.
  // CDK-R74-04: `unreadable` is set when the PC file exists but could not be read (over 4MB / corrupt JSON).
  const [tunnelSaveConflict, setTunnelSaveConflict] = useState<{
    pcProject: CodockProject | null;
    exists: boolean;
    unreadable?: TunnelConflictPcUnreadable | null;
  } | null>(null);
  // CDK-R74-03: consecutive offline auto-save retry attempt (0-based → 5s → 15s → 60s backoff).
  // Reset when the browser reports `online` or a tunnel save succeeds.
  const tunnelOfflineRetryAttemptRef = useRef(0);
  // CDK-R75-06: editor snapshot the last offline retry attempt ran for — a newer edit (different object)
  // re-arms the backoff after the attempt cap was spent.
  const tunnelOfflineAttemptProjectRef = useRef<CodockProject | null>(null);
  // CDK-R75-04: untouched studio-entry content in a 404 (`new-project`) folder — auto-save waits for
  // the first real edit before creating `codock.project.json`.
  const tunnelNewProjectSeedRef = useRef<CodockProject | null>(null);
  // CDK-R76-02 (R74-CAND-05): reference-identity memo of the canonical SHA-256 of an editor snapshot —
  // the debounce timer, offline retry backoff and post-save baseline reuse the hash instead of
  // re-running JSON.stringify + SHA-256 on the same project object (4 MB ≈ 76 ms on the main thread).
  const tunnelProjectHashMemoRef = useRef<TunnelProjectHashMemo<CodockProject>>(createTunnelProjectHashMemo());
  // CDK-R76-02: memo of the 404 (`new-project`) studio-entry seed hash — the seed is hashed once.
  const tunnelNewProjectSeedHashMemoRef = useRef<TunnelProjectHashMemo<CodockProject>>(createTunnelProjectHashMemo());
  // CDK-R74-03: bumped by the `online` event while offline so the auto-save effect re-runs immediately.
  const [tunnelOnlineNonce, setTunnelOnlineNonce] = useState(0);
  // CDK-R74-02: handle of the pending 1.5s auto-save debounce timer (cleared by the unload keepalive flush).
  const tunnelAutoSaveTimerRef = useRef<number | null>(null);
  // CDK-R74-02: content hash of the keepalive PUT currently in flight — visibilitychange(hidden) and
  // pagehide can both fire for one tab close; the second one must not send a duplicate PUT with
  // the same (now stale) If-Match ETag.
  const tunnelKeepaliveFlightRef = useRef<string | null>(null);
  // CDK-R72-06: bumped when `#token=` changes on hashchange → re-runs the tunnel load effect.
  const [tunnelTokenNonce, setTunnelTokenNonce] = useState(0);
  const draftOverwriteRef = useRef<HTMLDivElement>(null);
  const paletteDialogRef = useRef<HTMLDivElement>(null);
  const paletteListRef = useRef<HTMLDivElement>(null);
  const paletteNavSourceRef = useRef<'keyboard' | 'pointer'>('keyboard');
  const shortcutHelpRef = useRef<HTMLDivElement>(null);
  const driveConflictRef = useRef<HTMLDivElement>(null);
  const lastBlockGeneratedTsRef = useRef<string>('');
  const [hasMountedCode, setHasMountedCode] = useState(mode === 'code');
  useEffect(() => {
    if (mode === 'code') setHasMountedCode(true);
  }, [mode]);
  const tsDivergenceGuardRef = useRef(createTsDivergenceGuard());
  useEffect(() => {
    tsDivergenceGuardRef.current.reset();
  }, [projectSessionId]);
  const lastDriveModifiedTimeRef = useRef<string | undefined>(undefined);
  const syncInFlightRef = useRef<boolean>(false);
  const loginInFlightRef = useRef<boolean>(false);
  const saveInFlightRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const authGenRef = useRef<number>(0);
  const projectLoadGenRef = useRef<number>(0);
  const syncGenRef = useRef<number>(0);
  const activeProjectSessionIdRef = useRef<number>(1);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const lastWrittenDraftHashRef = useRef<string | null>(null);
  const autosaveBackupTrackerRef = useRef<AutosaveBackupTracker>({ lastBackupAt: 0 });
  const latestProjectRef = useRef<CodockProject>(project);
  latestProjectRef.current = project;
  const googleAuthRef = useRef(googleAuth);
  googleAuthRef.current = googleAuth;
  const tsDivergedFromBlocks = isTsCodeDiverged(
    project.tsCode,
    lastBlockGeneratedTsRef.current
  );

  const missingMetaFields = useMemo(() => {
    const missing: string[] = [];
    if (!project.meta.id?.trim()) missing.push('id');
    if (!project.meta.name?.trim()) missing.push('name');
    if (!project.meta.version?.trim()) missing.push('version');
    if (!project.meta.description?.trim()) missing.push('description');
    if (!project.meta.author?.trim()) missing.push('author');
    if (!project.meta.category?.trim()) missing.push('category');
    return missing;
  }, [project.meta]);

  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const triggerSaveFeedback = useCallback(
    (msg: string) => {
      setJustSaved(true);
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
      }
      saveFeedbackTimerRef.current = window.setTimeout(() => {
        saveFeedbackTimerRef.current = null;
        setJustSaved(false);
      }, SAVE_BUTTON_FEEDBACK_MS);

      const now = Date.now();
      if (shouldEmitSaveToast(lastSaveToastAtRef.current, now)) {
        lastSaveToastAtRef.current = now;
        notify(msg);
      }
    },
    [notify],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (saveFeedbackTimerRef.current !== null) {
        window.clearTimeout(saveFeedbackTimerRef.current);
        saveFeedbackTimerRef.current = null;
      }
    };
  }, []);

  const refreshDriveFiles = useCallback(
    async (sessionOverride?: GoogleAuthSession | null) => {
      const auth = sessionOverride ?? googleAuth;
      if (!auth?.accessToken) return;
      const reqAuthGen = authGenRef.current;
      setDriveBusy(true);
      setDriveSyncStatus('syncing');
      try {
        const files = await listDriveProjects(auth.accessToken);
        if (!isMountedRef.current || authGenRef.current !== reqAuthGen) return;
        setDriveFiles(files);
        setDriveSyncStatus('synced');
      } catch (err) {
        if (!isMountedRef.current || authGenRef.current !== reqAuthGen) return;
        if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
          authGenRef.current += 1;
          lastDriveModifiedTimeRef.current = undefined;
          clearGoogleAuth();
          setGoogleAuth(null);
          setDriveFiles([]);
          setActiveDriveFileId(undefined);
          setDriveConflict(null);
          setDriveBusy(false);
          setDriveSyncStatus('error');
          notify('Google 세션이 만료되었습니다. 다시 로그인해주세요.');
        } else {
          setDriveSyncStatus('error');
          notify(err instanceof Error ? err.message : 'Google Drive 동기화 실패');
        }
      } finally {
        if (isMountedRef.current && authGenRef.current === reqAuthGen) {
          setDriveBusy(false);
        }
      }
    },
    [googleAuth, notify]
  );

  const maybeOfferDraftMigration = useCallback(() => {
    if (typeof window === 'undefined' || window.codockElectron?.workspace) return;
    try {
      const raw = window.localStorage.getItem('codock_draft_project');
      const migrated = window.localStorage.getItem('codock_draft_migrated');
      if (raw && migrated !== '1') {
        setShowDraftMigrationPrompt(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  // Consume OAuth redirect query-param fallback on mount & load Drive files if signed in
  useEffect(() => {
    let cancelled = false;
    const mountAuthGen = authGenRef.current;
    void (async () => {
      const redirected = await consumeOAuthRedirectCallback({
        shouldPersist: () => !cancelled && isMountedRef.current && authGenRef.current === mountAuthGen,
      });
      if (cancelled || !isMountedRef.current || authGenRef.current !== mountAuthGen) return;
      if (redirected) {
        setGoogleAuth(redirected);
        notify(`Google Drive 로그인 완료: ${redirected.email}`);
        await refreshDriveFiles(redirected);
        if (cancelled || !isMountedRef.current || authGenRef.current !== mountAuthGen) return;
        maybeOfferDraftMigration();
      } else {
        const existing = loadGoogleAuth();
        if (existing && !cancelled && isMountedRef.current && authGenRef.current === mountAuthGen) {
          setGoogleAuth(existing);
          await refreshDriveFiles(existing);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCancelGoogleLogin = useCallback(() => {
    const controller = oauthAbortControllerRef.current;
    oauthAbortControllerRef.current = null;
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
    authGenRef.current += 1;
    loginInFlightRef.current = false;
    setOauthWaiting(false);
    setDriveBusy(false);
    notify('Google 로그인을 취소했습니다. 다시 시도하려면 로그인 버튼을 눌러 주세요.');
  }, [notify]);

  const handleGoogleLogin = useCallback(async () => {
    if (loginInFlightRef.current) return;
    loginInFlightRef.current = true;
    const loginAuthGen = ++authGenRef.current;
    const controller = new AbortController();
    oauthAbortControllerRef.current = controller;
    setDriveBusy(true);
    setOauthWaiting(true);
    try {
      const session = await startGoogleOAuthLogin({
        shouldPersist: () => isMountedRef.current && authGenRef.current === loginAuthGen,
        signal: controller.signal,
      });
      if (!session || !isMountedRef.current || authGenRef.current !== loginAuthGen) return;
      setGoogleAuth(session);
      notify(`Google Drive 로그인 완료: ${session.email}`);
      await refreshDriveFiles(session);
      if (!isMountedRef.current || authGenRef.current !== loginAuthGen) return;
      maybeOfferDraftMigration();
    } catch (err) {
      if (!isMountedRef.current || authGenRef.current !== loginAuthGen) return;
      notify(err instanceof Error ? err.message : 'Google Drive 로그인에 실패했습니다.');
    } finally {
      if (oauthAbortControllerRef.current === controller) {
        oauthAbortControllerRef.current = null;
      }
      if (authGenRef.current === loginAuthGen) {
        loginInFlightRef.current = false;
      }
      if (isMountedRef.current && authGenRef.current === loginAuthGen) {
        setOauthWaiting(false);
        setDriveBusy(false);
      }
    }
  }, [maybeOfferDraftMigration, notify, refreshDriveFiles]);

  const handleGoogleLogout = useCallback(() => {
    authGenRef.current += 1;
    syncGenRef.current += 1;
    syncInFlightRef.current = false;
    loginInFlightRef.current = false;
    lastDriveModifiedTimeRef.current = undefined;
    clearGoogleAuth();
    setGoogleAuth(null);
    setDriveFiles([]);
    setActiveDriveFileId(undefined);
    setDriveConflict(null);
    setDriveBusy(false);
    setDriveSyncStatus('idle');
    notify('Google 계정에서 로그아웃했습니다.');
  }, [notify]);

  const popupRunGenRef = useRef(0);

  const handleOpenDriveProject = useCallback(
    async (file: DriveProjectFile) => {
      if (!googleAuth?.accessToken) return;
      const reqAuthGen = authGenRef.current;
      const reqLoadGen = ++projectLoadGenRef.current;
      popupRunGenRef.current += 1;
      syncGenRef.current += 1;
      syncInFlightRef.current = false;
      setTabConflictRaw(null);
      setDriveBusy(true);
      setDriveSyncStatus('syncing');
      try {
        const loaded = await loadDriveProject(googleAuth.accessToken, file.id);
        if (!isMountedRef.current || authGenRef.current !== reqAuthGen || projectLoadGenRef.current !== reqLoadGen) return;
        const sanitized = migrateAndSanitizeProject(loaded, INITIAL_PROJECT);
        lastBlockGeneratedTsRef.current = '';
        tsDivergenceGuardRef.current.reset();
        latestProjectRef.current = sanitized.project;
        setProject(sanitized.project);
        activeProjectSessionIdRef.current += 1;
    setProjectSessionId((n) => n + 1);
        lastDriveModifiedTimeRef.current = file.modifiedTime;
        setActiveDriveFileId(file.id);
        setDriveConflict(null);
        setMode('visual');
        setScreen('studio');
        setDriveSyncStatus('synced');
        notify(`Google Drive에서 '${file.name}' 불러오기 완료`);
      } catch (err) {
        if (!isMountedRef.current || authGenRef.current !== reqAuthGen) return;
        if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
          authGenRef.current += 1;
          lastDriveModifiedTimeRef.current = undefined;
          clearGoogleAuth();
          setGoogleAuth(null);
          setDriveFiles([]);
          setActiveDriveFileId(undefined);
          setDriveConflict(null);
          setDriveBusy(false);
          setDriveSyncStatus('error');
          notify('Google 세션이 만료되었습니다. 다시 로그인해주세요.');
        } else if (projectLoadGenRef.current === reqLoadGen) {
          setDriveSyncStatus('error');
          notify(err instanceof Error ? err.message : 'Drive 프로젝트 불러오기 실패');
        }
      } finally {
        if (isMountedRef.current && authGenRef.current === reqAuthGen && projectLoadGenRef.current === reqLoadGen) {
          setDriveBusy(false);
        }
      }
    },
    [googleAuth, notify]
  );

  const handleSyncToDrive = useCallback(
    async (projToSave?: CodockProject, opts?: { forceOverwrite?: boolean; asNewCopy?: boolean }): Promise<boolean> => {
      if (!googleAuth?.accessToken) {
        await handleGoogleLogin();
        return false;
      }
      if (syncInFlightRef.current) {
        notify('Google Drive 동기화가 이미 진행 중입니다.');
        return false;
      }
      syncInFlightRef.current = true;
      const reqSyncGen = ++syncGenRef.current;
      const reqAuthGen = authGenRef.current;
      const reqLoadGen = projectLoadGenRef.current;
      const target = opts?.asNewCopy
        ? {
            ...(projToSave ?? project),
            meta: {
              ...(projToSave ?? project).meta,
              // CDK-R66-02: normalize Drive copy ID via shared normalizeProjectId + 64-char cap
              id: buildDriveCopyProjectId((projToSave ?? project).meta.id),
            },
          }
        : (projToSave ?? project);
      setDriveBusy(true);
      setDriveSyncStatus('syncing');
      try {
        const saved = await saveDriveProject(
          googleAuth.accessToken,
          target,
          opts?.asNewCopy ? undefined : activeDriveFileId,
          {
            expectedModifiedTime: opts?.asNewCopy ? undefined : lastDriveModifiedTimeRef.current,
            forceOverwrite: opts?.forceOverwrite,
          }
        );
        if (!isMountedRef.current || authGenRef.current !== reqAuthGen) return false;
        if (projectLoadGenRef.current === reqLoadGen) {
          setActiveDriveFileId(saved.id);
          lastDriveModifiedTimeRef.current = saved.modifiedTime;
          setDriveConflict(null);
          if (opts?.asNewCopy) {
            const origId = (projToSave ?? project).meta.id;
            setProject((prev) => {
              if (prev.meta.id !== origId) return prev;
              const nextProj = { ...prev, meta: { ...prev.meta, id: target.meta.id } };
              latestProjectRef.current = nextProj;
              return nextProj;
            });
          }
        }
        setDriveFiles((prev) => {
          const rest = prev.filter((f) => f.id !== saved.id);
          return [saved, ...rest];
        });
        if (projectLoadGenRef.current === reqLoadGen) {
          setDriveSyncStatus('synced');
          notify(`Google Drive 저장 완료: ${saved.name}`);
        }
        return true;
      } catch (err) {
        if (!isMountedRef.current || authGenRef.current !== reqAuthGen) return false;
        if (err instanceof DriveConflictError) {
          if (projectLoadGenRef.current === reqLoadGen) {
            setDriveConflict({
              fileId: err.fileId,
              remoteModifiedTime: err.remoteModifiedTime,
              targetProject: target,
            });
            setDriveSyncStatus('error');
            notify('Google Drive 원격 버전과 충돌이 감지되었습니다. 해결 방식을 선택해 주세요.');
          }
        } else if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
          authGenRef.current += 1;
          lastDriveModifiedTimeRef.current = undefined;
          clearGoogleAuth();
          setGoogleAuth(null);
          setDriveFiles([]);
          setActiveDriveFileId(undefined);
          setDriveConflict(null);
          setDriveBusy(false);
          setDriveSyncStatus('error');
          notify('Google 세션이 만료되었습니다. 다시 로그인해주세요.');
        } else if (projectLoadGenRef.current === reqLoadGen) {
          setDriveSyncStatus('error');
          notify(err instanceof Error ? err.message : 'Google Drive 저장 실패');
        }
        return false;
      } finally {
        if (syncGenRef.current === reqSyncGen) {
          syncInFlightRef.current = false;
        }
        if (isMountedRef.current && authGenRef.current === reqAuthGen && projectLoadGenRef.current === reqLoadGen) {
          setDriveBusy(false);
        }
      }
    },
    [activeDriveFileId, googleAuth, handleGoogleLogin, notify, project]
  );

  // Restore browser draft (non-Electron) on mount
  useEffect(() => {
    if (window.codockElectron?.workspace) {
      draftHydratedRef.current = true;
      return;
    }
    try {
      const readRes = safeReadLocalDraft(window.localStorage, INITIAL_PROJECT);
      if (readRes.project) {
        lastBlockGeneratedTsRef.current = '';
        tsDivergenceGuardRef.current.reset();
        latestProjectRef.current = readRes.project;
        setProject(readRes.project);
        activeProjectSessionIdRef.current += 1;
    setProjectSessionId((n) => n + 1);
        setHasLocalDraft(true);
        const savedAtRaw = readRes.savedAt ?? localStorage.getItem('codock_draft_saved_at');
        const parsedSavedAt = savedAtRaw ? Number(savedAtRaw) || Date.parse(savedAtRaw) : NaN;
        if (Number.isFinite(parsedSavedAt) && parsedSavedAt > 0) {
          setLastAutoSavedAt(parsedSavedAt);
        }
        setAutoSaveStatus('saved');
        if ((readRes.recoveredFromBackup || readRes.wasCorrupt) && readRes.message) {
          setToast(readRes.message);
        }
      }
    } catch {
      /* ignore storage access error */
    } finally {
      draftHydratedRef.current = true;
    }
  }, []);

  // CDK-R71-01: in tunnel embed mode the iframe loads the PC workspace project from the CLI
  // editor server (`GET /api/project`, Bearer from the `#token=` fragment — memory only).
  // 200 → PC project opens in the studio; 404 → guide to start fresh; 401/403 → expired badge;
  // network failure → offline badge while the browser draft keeps working as a local backup.
  // CDK-R72-01: before a 200 response replaces the editor state, the browser draft is compared
  // (canonical content hash) with the PC project. When they differ the PC file is NOT applied
  // silently: a Korean recovery/selection banner asks the user (PC 파일로 열기 / 로컬 드래프트 이어서 편집).
  useEffect(() => {
    if (!tunnelEmbed || typeof window === 'undefined') return;
    let token: string | null = null;
    try {
      token = readTunnelSessionTokenFromHash(window.location.hash);
    } catch {
      token = null;
    }
    if (!token) return;
    tunnelTokenRef.current = token;
    let cancelled = false;
    const controller = new AbortController();
    tunnelSyncAbortRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), TUNNEL_PROJECT_SYNC_TIMEOUT_MS);
    setTunnelSyncStatus('loading');
    void (async () => {
      try {
        const res = await fetch('/api/project', {
          method: 'GET',
          headers: buildTunnelProjectAuthHeaders(token),
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        });
        const bodyText = await res.text();
        if (cancelled || !isMountedRef.current) return;
        const outcome = classifyTunnelProjectLoadStatus(res.status);
        if (outcome === 'ok') {
          const parsed = parseTunnelProjectResponseBody(bodyText);
          if (!parsed.ok) {
            setTunnelSyncStatus(tunnelProjectSyncFromLoad('invalid'));
            notify('PC 프로젝트 파일을 해석하지 못했습니다. 로컬 백업으로 계속합니다.');
            return;
          }
          const loaded = migrateAndSanitizeProject(parsed.project, INITIAL_PROJECT).project;
          tunnelEtagRef.current = parsed.etag;
          tunnelMtimeMsRef.current = parsed.mtimeMs;
          // CDK-R73-01/02: the PC file currently holds `loaded` — that is the auto-save baseline.
          tunnelLastSyncedHashRef.current = computeTunnelProjectContentHash(loaded);
          tunnelLastSyncedProjectIdRef.current = loaded.meta?.id ?? null;
          rememberTunnelProjectHashMemo(tunnelProjectHashMemoRef.current, loaded, tunnelLastSyncedHashRef.current);
          setTunnelSaveErrorDetail(null);
          // CDK-R72-01: never silently overwrite a browser draft that differs from the PC file.
          let draftProject: CodockProject | null = null;
          let draftSavedAt: string | null = null;
          try {
            const storage = getLocalStorageSafe();
            if (storage) {
              const draftRes = safeReadLocalDraft(storage, INITIAL_PROJECT);
              if (draftRes.project) {
                draftProject = draftRes.project;
                draftSavedAt = draftRes.savedAt ?? null;
              }
            }
          } catch {
            draftProject = null;
          }
          const draftCompare = classifyTunnelDraftConflict(draftProject, loaded);
          if (draftCompare.kind === 'different' && draftProject) {
            // The draft restore effect already put the browser draft into the editor.
            // Keep it as-is and let the user choose which side to continue with.
            setTunnelDraftConflict({ pcProject: loaded, draftSavedAt });
            setTunnelSaveConflict(null);
            setTunnelSyncStatus(tunnelProjectSyncFromLoad('ok'));
            setScreen('studio');
            notify('저장하지 않은 로컬 드래프트가 PC 파일과 달라 덮어쓰지 않았습니다. 이어서 편집할 내용을 선택해 주세요.');
            return;
          }
          // CDK-R73-02: also protect edits made inside the 400ms autosave window — they exist only in
          // memory (latestProjectRef.current) and are not in localStorage yet. Never replace them silently.
          const reloadGuard = classifyTunnelReloadGuard({
            draftProject,
            inMemoryProject: latestProjectRef.current,
            pcProject: loaded,
            initialProject: INITIAL_PROJECT,
          });
          if (reloadGuard.kind === 'memory-differs') {
            setTunnelDraftConflict({ pcProject: loaded, draftSavedAt, source: 'memory' });
            setTunnelSaveConflict(null);
            setTunnelSyncStatus(tunnelProjectSyncFromLoad('ok'));
            setScreen('studio');
            notify('아직 로컬 드래프트에 저장되지 않은 편집 내용이 PC 파일과 달라 덮어쓰지 않았습니다. 이어서 편집할 내용을 선택해 주세요.');
            return;
          }
          lastBlockGeneratedTsRef.current = '';
          tsDivergenceGuardRef.current.reset();
          latestProjectRef.current = loaded;
          activeProjectSessionIdRef.current += 1;
          setProject(loaded);
          setProjectSessionId((n) => n + 1);
          setTunnelDraftConflict(null);
          setTunnelSyncStatus(tunnelProjectSyncFromLoad('ok'));
          setScreen('studio');
          notify(`PC 프로젝트를 불러왔습니다: ${loaded.meta?.name || 'PC 프로젝트'}`);
          return;
        }
        setTunnelSyncStatus(tunnelProjectSyncFromLoad(outcome));
        if (outcome === 'not-found') {
          // CDK-R73-01: PC has no codock.project.json — clear the baseline so the first edit can
          // auto-create it (unconditional PUT, no stale If-Match → 409).
          tunnelEtagRef.current = null;
          tunnelMtimeMsRef.current = null;
          tunnelLastSyncedHashRef.current = null;
          tunnelLastSyncedProjectIdRef.current = null;
          notify('이 PC 폴더에는 아직 codock.project.json이 없습니다. 새 프로젝트로 시작하세요.');
        }
      } catch {
        if (cancelled || !isMountedRef.current) return;
        setTunnelSyncStatus(tunnelProjectSyncFromLoad('offline'));
      } finally {
        window.clearTimeout(timer);
        if (tunnelSyncAbortRef.current === controller) tunnelSyncAbortRef.current = null;
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tunnelEmbed, tunnelTokenNonce]);

  // CDK-R72-06: when `#token=` changes inside the iframe (hashchange), re-validate the embed
  // location and re-run the PC project load with the new in-memory token. The token is never
  // written to storage; a hash without a valid token revokes the session (unauthorized).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onHashChange = () => {
      const next = classifyTunnelHashChange(
        tunnelTokenRef.current,
        window.location.hostname,
        window.location.hash,
      );
      setTunnelEmbed(next.embed);
      if (!next.embed) {
        tunnelTokenRef.current = null;
        setTunnelDraftConflict(null);
        setTunnelSaveConflict(null);
        setTunnelSyncStatus('unauthorized');
        return;
      }
      if (!next.changed) return;
      tunnelTokenRef.current = next.token;
      setTunnelTokenNonce((n) => n + 1);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Auto-save browser draft (or Electron crash-recovery snapshot) whenever project changes in studio
  useEffect(() => {
    if (!draftHydratedRef.current || screen !== 'studio') return;
    const ws = window.codockElectron?.workspace;
    if (ws) {
      const saveSnap = (ws as unknown as { saveRecoverySnapshot?: (d: string, p: unknown) => Promise<unknown> }).saveRecoverySnapshot;
      if (!saveSnap || !project.workspaceDir) return;
      const timer = window.setTimeout(() => {
        void saveSnap(project.workspaceDir!, project).catch(() => {});
      }, 800);
      return () => window.clearTimeout(timer);
    }
    if (tabConflictRaw) return;
    setAutoSaveStatus('saving');
    const timer = window.setTimeout(() => {
      const storage = getLocalStorageSafe();
      if (!storage) {
        // CDK-R73-05: tunnel mode keeps the PC file as the source of truth — calm notice instead of a red error.
        setAutoSaveStatus(tunnelEmbed ? 'idle' : 'error');
        setAutoSaveError(tunnelStorageBlockedNotice(tunnelEmbed));
        return;
      }
      const writeRes = writeLocalDraftThrottled(
        storage,
        project,
        autosaveBackupTrackerRef.current
      );
      if (writeRes.ok) {
        lastWrittenDraftHashRef.current = writeRes.hash ?? computeProjectHash(project);
        const savedMs = writeRes.savedAt ? Date.parse(writeRes.savedAt) : Date.now();
        const resolvedSavedMs = Number.isFinite(savedMs) ? savedMs : Date.now();
        setHasLocalDraft(true);
        setLastAutoSavedAt(resolvedSavedMs);
        setAutoSaveClockNow(Date.now());
        setAutoSaveError(null);
        setAutoSaveStatus('saved');
      } else {
        setAutoSaveStatus('error');
        setAutoSaveError(writeRes.message || '자동 저장에 실패했습니다.');
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [project, screen, tabConflictRaw, tunnelEmbed]);

  // Flush pending autosave on pagehide/visibilitychange so edits within 400ms are preserved
  // CDK-R74-02: in tunnel mode, also push a small project (≤64 KiB) to the PC file with
  // `fetch(..., { keepalive: true })` when the 1.5s debounce has not fired yet, so closing the
  // tab inside the debounce window does not leave `codock.project.json` stale.
  useEffect(() => {
    if (window.codockElectron?.workspace || screen !== 'studio') return;
    const flushNow = () => {
      if (!draftHydratedRef.current || tabConflictRaw) return;
      const latest = latestProjectRef.current;
      const storage = getLocalStorageSafe();
      if (!storage) {
        setAutoSaveStatus(tunnelEmbed ? 'idle' : 'error');
        setAutoSaveError(tunnelStorageBlockedNotice(tunnelEmbed));
      } else {
        const res = writeLocalDraftThrottled(
          storage,
          latest,
          autosaveBackupTrackerRef.current,
          { forceBackup: true }
        );
        if (!res.ok) {
          setAutoSaveStatus('error');
          setAutoSaveError(res.message || '자동 저장에 실패했습니다.');
        } else {
          lastWrittenDraftHashRef.current = res.hash ?? computeProjectHash(latest);
          const flushedMs = res.savedAt ? Date.parse(res.savedAt) : Date.now();
          setLastAutoSavedAt(Number.isFinite(flushedMs) ? flushedMs : Date.now());
          setAutoSaveClockNow(Date.now());
          setAutoSaveStatus('saved');
        }
      }
      if (!tunnelEmbed) return;
      // CDK-R75-01: a cheap lower-bound size check — a project whose large string fields already
      // exceed the 64 KiB keepalive cap is too large for keepalive, so skip the expensive
      // JSON.stringify + SHA-256 entirely (the plan could only answer draft-only `too-large`).
      if (isTunnelUnloadProjectTooLarge(latest)) return;
      // CDK-R74-02: keepalive PUT for small projects when the content differs from the PC baseline.
      const body = buildTunnelProjectSaveBody(latest);
      const sentHash = computeTunnelProjectContentHash(latest);
      const plan = planTunnelUnloadFlush({
        tunnelEmbed,
        hydrated: draftHydratedRef.current,
        hasToken: Boolean(tunnelTokenRef.current),
        draftConflictOpen: Boolean(tunnelDraftConflict),
        saveConflictOpen: Boolean(tunnelSaveConflict),
        tabConflict: Boolean(tabConflictRaw),
        status: tunnelSyncStatusRef.current,
        queuePending: tunnelSaveQueueRef.current?.pending() ?? 0,
        sameProjectAsPc:
          tunnelLastSyncedHashRef.current === null ||
          (latest.meta?.id ?? null) === tunnelLastSyncedProjectIdRef.current,
        contentChanged: resolveTunnelAutoSaveContentChanged({
          baselineHash: tunnelLastSyncedHashRef.current,
          newProjectSeed: tunnelNewProjectSeedRef.current,
          currentHash: sentHash,
        }),
        bodyBytes: new Blob([body]).size,
      });
      if (plan.action !== 'keepalive-put') return;
      const token = tunnelTokenRef.current;
      if (!token) return;
      // visibilitychange(hidden) + pagehide can both fire → one keepalive PUT per content hash.
      if (tunnelKeepaliveFlightRef.current === sentHash) return;
      tunnelKeepaliveFlightRef.current = sentHash;
      // The pending 1.5s debounce would race this PUT with the old If-Match → clear it.
      if (tunnelAutoSaveTimerRef.current !== null) {
        window.clearTimeout(tunnelAutoSaveTimerRef.current);
        tunnelAutoSaveTimerRef.current = null;
      }
      const reqLoadGen = projectLoadGenRef.current;
      void fetch('/api/project', {
        method: 'PUT',
        keepalive: true,
        headers: buildTunnelProjectSaveHeaders(token, tunnelEtagRef.current),
        body,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
        .then(async (res) => {
          // The tab can survive (visibilitychange hidden) — keep the ETag/baseline consistent so the
          // next debounced save is not falsely rejected with 409. A dying tab never reaches here.
          if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
          if (classifyTunnelProjectSaveStatus(res.status) === 'saved') {
            let responseEtag: string | null = null;
            let responseMtimeMs: number | null = null;
            try {
              const bodyText = await res.text();
              const parsedBody = bodyText ? (JSON.parse(bodyText) as { etag?: unknown; mtimeMs?: unknown }) : null;
              if (parsedBody && typeof parsedBody.etag === 'string') responseEtag = parsedBody.etag;
              if (parsedBody && typeof parsedBody.mtimeMs === 'number' && Number.isFinite(parsedBody.mtimeMs)) {
                responseMtimeMs = parsedBody.mtimeMs;
              }
            } catch {
              responseEtag = null;
            }
            if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
            tunnelEtagRef.current = responseEtag;
            tunnelMtimeMsRef.current = responseMtimeMs;
            tunnelLastSyncedHashRef.current = sentHash;
            tunnelLastSyncedProjectIdRef.current = latest.meta?.id ?? null;
            tunnelOfflineRetryAttemptRef.current = 0;
            setTunnelSaveConflict(null);
            setTunnelSaveErrorDetail(null);
            setTunnelSyncStatus('saved');
            return;
          }
          // 409 / server error / network failure → run the normal queued save so the existing
          // conflict banner / error banner / offline badge paths handle it.
          void saveTunnelProjectToPc(latest, reqLoadGen, { auto: true });
        })
        .catch(() => {
          if (isMountedRef.current) {
            void saveTunnelProjectToPc(latest, reqLoadGen, { auto: true });
          }
        })
        .finally(() => {
          if (tunnelKeepaliveFlightRef.current === sentHash) tunnelKeepaliveFlightRef.current = null;
        });
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, tabConflictRaw, tunnelEmbed, tunnelDraftConflict, tunnelSaveConflict]);

  // CDK-R73-01: tunnel embed mode — debounced auto-save of the PC workspace file (`PUT /api/project`).
  // - Only after the editor has been idle for TUNNEL_AUTO_SAVE_DEBOUNCE_MS (typing is never interrupted).
  // - Paused while a draft/save conflict banner is open (the user must choose a side first).
  // - Skips hashing on every keystroke: the debounce timer computes the SHA-256 content hash
  //   (`tunnelLastSyncedHashRef`) and only PUTs when the content differs from what the PC file holds.
  // - Shares the FIFO queue + `If-Match` ETag with Ctrl+S, so a 409 still opens the conflict banner.
  // CDK-R74-03: an `offline` status retries by itself with a 5s → 15s → 60s backoff while the
  // browser reports online; the `online` event (tunnelOnlineNonce) restarts the schedule at 5s.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    // CDK-R75-04: in a 404 (`new-project`) folder the content the studio was entered with is the
    // seed — auto-save does not create `codock.project.json` until the user actually edits it.
    if (screen !== 'studio') {
      tunnelNewProjectSeedRef.current = null;
    } else if (
      tunnelSyncStatus === 'new-project' &&
      tunnelLastSyncedHashRef.current === null &&
      tunnelNewProjectSeedRef.current === null
    ) {
      tunnelNewProjectSeedRef.current = latestProjectRef.current;
    }
    // CDK-R75-06: a new edit after the offline backoff attempts were all spent re-arms the retry.
    tunnelOfflineRetryAttemptRef.current = resolveTunnelOfflineRetryAttempt({
      status: tunnelSyncStatus,
      attempt: tunnelOfflineRetryAttemptRef.current,
      editedSinceLastAttempt: latestProjectRef.current !== tunnelOfflineAttemptProjectRef.current,
    });
    const scheduleProbe = classifyTunnelAutoSave({
      tunnelEmbed,
      screen,
      hydrated: draftHydratedRef.current,
      electronWorkspace: Boolean(window.codockElectron?.workspace),
      hasToken: Boolean(tunnelTokenRef.current),
      draftConflictOpen: Boolean(tunnelDraftConflict),
      saveConflictOpen: Boolean(tunnelSaveConflict),
      tabConflict: Boolean(tabConflictRaw),
      status: tunnelSyncStatus,
      queuePending: tunnelSaveQueueRef.current?.pending() ?? 0,
      sameProjectAsPc:
        tunnelLastSyncedHashRef.current === null ||
        (latestProjectRef.current.meta?.id ?? null) === tunnelLastSyncedProjectIdRef.current,
      contentChanged: true,
      online: !isOffline,
      offlineRetryAttempt: tunnelOfflineRetryAttemptRef.current,
    });
    if (scheduleProbe.action !== 'schedule') return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      tunnelAutoSaveTimerRef.current = null;
      const snapshot = latestProjectRef.current;
      void (async () => {
        // CDK-R76-01/02: hash through the reference-identity memo — an unchanged snapshot (offline
        // backoff retry / state-only re-run) is never hashed again, and a large payload goes through
        // async WebCrypto (`crypto.subtle.digest`) instead of blocking the main thread (~76 ms/4 MB).
        const currentHash = await resolveTunnelProjectHashAsync(tunnelProjectHashMemoRef.current, snapshot);
        // CDK-R76-01: the digest may yield to the event loop; a newer edit, timer or effect run
        // supersedes this snapshot — let that newer run decide.
        if (cancelled || !isMountedRef.current || latestProjectRef.current !== snapshot) return;
        // CDK-R75-06: remember which editor snapshot this attempt ran for (next edit → re-arm).
        tunnelOfflineAttemptProjectRef.current = snapshot;
        const seed = tunnelNewProjectSeedRef.current;
        const newProjectSeedHash = seed !== null
          ? resolveTunnelProjectHashSync(tunnelNewProjectSeedHashMemoRef.current, seed)
          : null;
        const decision = classifyTunnelAutoSave({
          tunnelEmbed,
          screen,
          hydrated: draftHydratedRef.current,
          electronWorkspace: Boolean(window.codockElectron?.workspace),
          hasToken: Boolean(tunnelTokenRef.current),
          draftConflictOpen: Boolean(tunnelDraftConflict),
          saveConflictOpen: Boolean(tunnelSaveConflict),
          tabConflict: Boolean(tabConflictRaw),
          status: tunnelSyncStatusRef.current,
          queuePending: tunnelSaveQueueRef.current?.pending() ?? 0,
          sameProjectAsPc:
            tunnelLastSyncedHashRef.current === null ||
            (snapshot.meta?.id ?? null) === tunnelLastSyncedProjectIdRef.current,
          contentChanged: resolveTunnelAutoSaveContentChanged({
            baselineHash: tunnelLastSyncedHashRef.current,
            newProjectSeed: seed,
            newProjectSeedHash,
            currentHash,
          }),
          online: !isOffline,
          offlineRetryAttempt: tunnelOfflineRetryAttemptRef.current,
        });
        if (decision.action !== 'schedule') return;
        if (decision.retry === 'offline') tunnelOfflineRetryAttemptRef.current += 1;
        void saveTunnelProjectToPc(snapshot, projectLoadGenRef.current, { auto: true });
      })();
    }, scheduleProbe.delayMs);
    tunnelAutoSaveTimerRef.current = timer;
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (tunnelAutoSaveTimerRef.current === timer) tunnelAutoSaveTimerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, screen, tunnelEmbed, tunnelSyncStatus, tunnelDraftConflict, tunnelSaveConflict, tabConflictRaw, tunnelOnlineNonce, isOffline]);

  // Online/offline detection, multi-tab storage conflict guard, and mobile visualViewport/orientation sync
  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      // CDK-R74-03: the network is back — restart tunnel auto-save from the first backoff step.
      tunnelOfflineRetryAttemptRef.current = 0;
      if (tunnelSyncStatusRef.current === 'offline') setTunnelOnlineNonce((n) => n + 1);
    };
    const onOffline = () => setIsOffline(true);
    const onStorage = (e: StorageEvent) => {
      if (e.key === DRAFT_STORAGE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          const incomingHash = computeProjectHash(parsed);
          const localSnap =
            latestProjectRef.current.schemaVersion === CODOCK_PROJECT_SCHEMA_VERSION
              ? latestProjectRef.current
              : { ...latestProjectRef.current, schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION };
          const localHash = computeProjectHash(localSnap);
          if (incomingHash !== localHash && incomingHash !== lastWrittenDraftHashRef.current) {
            setTabConflictRaw(e.newValue);
          }
        } catch {
          // ignore malformed external storage payload
        }
      } else if (e.key === LOCAL_PROJECT_LIBRARY_KEY) {
        // CDK-R70-02: keep the local project library in sync when another tab duplicates/deletes a copy.
        setLocalProjects(parseLocalProjectLibrary(e.newValue));
      } else if (e.key === null) {
        const nextAuth = loadGoogleAuth();
        const accountChanged =
          !nextAuth ||
          !googleAuthRef.current ||
          nextAuth.email !== googleAuthRef.current.email;
        authGenRef.current += 1;
        syncGenRef.current += 1;
        syncInFlightRef.current = false;
        lastDriveModifiedTimeRef.current = undefined;
        setDriveConflict(null);
        setDriveBusy(false);
        if (accountChanged) {
          setDriveFiles([]);
          setActiveDriveFileId(undefined);
          setDriveSyncStatus('idle');
        }
        setGoogleAuth(nextAuth);
      } else if (e.key === 'codock_google_auth') {
        const nextAuth = loadGoogleAuth();
        const accountChanged =
          !nextAuth ||
          !googleAuthRef.current ||
          nextAuth.email !== googleAuthRef.current.email;
        authGenRef.current += 1;
        syncGenRef.current += 1;
        syncInFlightRef.current = false;
        lastDriveModifiedTimeRef.current = undefined;
        setDriveConflict(null);
        setDriveBusy(false);
        if (accountChanged) {
          setDriveFiles([]);
          setActiveDriveFileId(undefined);
          setDriveSyncStatus('idle');
        }
        setGoogleAuth(nextAuth);
      }
    };
    const updateViewportVars = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const kbOffset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      document.documentElement.style.setProperty('--kb-offset', `${Math.round(kbOffset)}px`);
    };
    updateViewportVars();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('storage', onStorage);
    window.addEventListener('orientationchange', updateViewportVars);
    window.visualViewport?.addEventListener('resize', updateViewportVars);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('orientationchange', updateViewportVars);
      window.visualViewport?.removeEventListener('resize', updateViewportVars);
    };
  }, []);

  // Auto-initialize writable default workspace in Electron
  useEffect(() => {
    const ws = window.codockElectron?.workspace;
    if (!ws) return;
    let active = true;
    void ws
      .getDefaultDir()
      .then((dir) => {
        if (!active || typeof dir !== 'string' || !dir) return;
        setProject((prev) => (prev.workspaceDir ? prev : { ...prev, workspaceDir: dir }));
      })
      .catch(() => {
        // ignore default workspace resolution errors
      });
    return () => {
      active = false;
    };
  }, []);

  // Live-sync changes mutated by external AI over MCP
  useEffect(() => {
    const api = window.codockElectron?.mcp;
    if (!api) return;
    return api.onProjectMutated((updated) => {
      const sanitized = migrateAndSanitizeProject(updated, INITIAL_PROJECT).project;
      const idChanged = sanitized.meta.id !== latestProjectRef.current.meta.id;
      lastBlockGeneratedTsRef.current = '';
      tsDivergenceGuardRef.current.reset();
      latestProjectRef.current = sanitized;
      projectLoadGenRef.current += 1;
      resetDriveStateOnProjectSwitch(idChanged);
      setDriveConflict(null);
      setProject(sanitized);
      activeProjectSessionIdRef.current += 1;
      setProjectSessionId((n) => n + 1);
      notify('외부 MCP AI가 프로젝트를 업데이트했습니다.');
    });
  }, [notify]);

  // CDK-R46-10: ExportModal 열기 시 경쟁 비필수 모달(팔레트/설정/단축키 도움말/온보딩)을 닫아
  // 중첩 .modal-backdrop 및 activeModalStack 경합으로 Escape 닫기가 막히지 않도록 보장
  const openExportModal = useCallback(() => {
    setShowPalette(false);
    setShowSettings(false);
    setShowShortcutHelp(false);
    setShowOnboarding((open) => {
      if (open) {
        markOnboardingCompleted();
        return false;
      }
      return open;
    });
    setShowExport(true);
  }, []);

  // Global IDE keyboard shortcuts
  useEffect(() => {
    if (screen !== 'studio') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      // CDK-R46-10 / CDK-R47-05: ExportModal lazy 마운트 직후 또는 포커스 이탈 상태에서도
      // 다른 상위 모달이 없을 때만 최상단 ExportModal을 Escape로 즉시 닫음
      if (showExport && !driveConflict && !pendingDraftOverwrite && isEscapeKey(e)) {
        if (showPalette || showShortcutHelp || showSettings || showOnboarding) return;
        e.preventDefault();
        e.stopPropagation();
        setShowExport(false);
        return;
      }
      // CDK-R56-05 / CDK-R58-05 / CDK-R60-05: walk ancestors when checking visible aria-modal dialogs
      const hasVisibleDomModal =
        typeof document !== 'undefined' &&
        Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]')).some((el) => {
          if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return true;
          let cur: Element | null = el;
          while (cur) {
            if (cur.hasAttribute('inert') || cur.getAttribute('aria-hidden') === 'true') return false;
            const style = window.getComputedStyle(cur);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            cur = cur.parentElement;
          }
          return true;
        });
      const hasBlockingModal = Boolean(driveConflict || pendingDraftOverwrite);
      // CDK-R72-01/04: the tunnel draft/save conflict banners also block global shortcuts until resolved.
      const hasTunnelConflictOpen = Boolean(tunnelDraftConflict || tunnelSaveConflict);
      const hasAnyModal = Boolean(
        hasBlockingModal || hasTunnelConflictOpen || showExport || showSettings || showShortcutHelp || showPalette || showOnboarding || hasVisibleDomModal
      );
      if (hasBlockingModal) return;
      if (hasTunnelConflictOpen) return;
      // Split-view docked preview shortcuts: F5 = restart, Shift+F5 = stop
      if (!hasAnyModal && mode === 'split' && e.key === 'F5' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) {
          setPreviewStopSignal((n) => n + 1);
          notify('프리뷰 정지 (Shift+F5)');
        } else {
          setPreviewRestartSignal((n) => n + 1);
          notify('프리뷰 재시작 (F5)');
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable ||
            target.closest?.('.monaco-editor, .blocklyWorkspace'))
      );
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditable) {
        // CDK-R57-05: do not hijack '?' behind open non-blocking modals (allow toggle when only shortcut help is open)
        if (hasAnyModal && !showShortcutHelp) return;
        e.preventDefault();
        setShowShortcutHelp((v) => {
          const next = !v;
          if (next) {
            setShowPalette(false);
            setShowSettings(false);
            setShowExport(false);
            setShowOnboarding(false);
          }
          return next;
        });
        return;
      }
      if (isCommandPaletteShortcut(e)) {
        e.preventDefault();
        e.stopPropagation();
        setPaletteQuery('');
        setShowPalette((v) => {
          const next = !v;
          if (next) {
            setShowShortcutHelp(false);
            setShowSettings(false);
            setShowExport(false);
            setShowOnboarding(false);
          }
          return next;
        });
        return;
      }
      if (hasAnyModal) return;
      // CDK-R80-02: Figma layout — F6 / Shift+F6 cycles keyboard focus across
      // [레이어 트리] → [자유 캔버스] → [Auto Layout · 속성 인스펙터] panes.
      if (editorLayout === 'figma' && e.key === 'F6' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const paneOrder = [figmaLayersPaneRef, figmaCanvasPaneRef, figmaInspectorPaneRef];
        const paneNames = ['레이어 트리', '자유 캔버스', 'Auto Layout · 속성 인스펙터'];
        const activeEl = document.activeElement as Node | null;
        const currentIdx = paneOrder.findIndex((r) => Boolean(r.current && activeEl && r.current.contains(activeEl)));
        const delta = e.shiftKey ? -1 : 1;
        // CDK-R81-audit: from outside all panes F6 → first pane, Shift+F6 → last pane
        // (the old (-1 + -1 + 3) % 3 = 1 put Shift+F6 on the middle pane).
        const nextIdx =
          currentIdx === -1
            ? e.shiftKey
              ? paneOrder.length - 1
              : 0
            : (currentIdx + delta + paneOrder.length) % paneOrder.length;
        const targetPane = paneOrder[nextIdx]?.current;
        if (targetPane) {
          targetPane.focus();
          notify(`패널 포커스: ${paneNames[nextIdx]}`);
        }
        return;
      }
      const mod = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === ',') {
        e.preventDefault();
        setShowPalette(false);
        setShowShortcutHelp(false);
        setShowExport(false);
        setShowSettings(true);
      } else if (key === 'r' && !isEditable) {
        e.preventDefault();
        if (mode === 'split') {
          setPreviewRestartSignal((n) => n + 1);
          notify(`프리뷰 재시작 (${formatModShortcut('R', isMac)})`);
        } else {
          void handleRunPopup();
        }
      } else if (key === '1') {
        e.preventDefault();
        setMode('visual');
      } else if (key === '2') {
        e.preventDefault();
        setMode('blocks');
      } else if (key === '3') {
        e.preventDefault();
        setMode('code');
      } else if (key === '4') {
        e.preventDefault();
        setMode('split');
      } else if (key === 'b') {
        e.preventDefault();
        setAiDockOpen((v) => !v);
      } else if (key === 'e') {
        e.preventDefault();
        openExportModal();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [screen, mode, notify, showExport, driveConflict, pendingDraftOverwrite, showPalette, showShortcutHelp, showSettings, showOnboarding, openExportModal, tunnelDraftConflict, tunnelSaveConflict, editorLayout]);

  const resetDriveStateOnProjectSwitch = useCallback((clearDriveLink = true) => {
    syncGenRef.current += 1;
    syncInFlightRef.current = false;
    popupRunGenRef.current += 1;
    setTabConflictRaw(null);
    setDriveBusy(false);
    setDriveSyncStatus('idle');
    if (clearDriveLink) {
      lastDriveModifiedTimeRef.current = undefined;
      setActiveDriveFileId(undefined);
      setDriveConflict(null);
    }
  }, []);

  const clearLocalDraft = useCallback(() => {
    try { clearLocalDraftStorage(window.localStorage); } catch {}
    lastWrittenDraftHashRef.current = null;
    setHasLocalDraft(false);
    setLastAutoSavedAt(null);
    setAutoSaveStatus('idle');
    projectLoadGenRef.current += 1;
    resetDriveStateOnProjectSwitch();
    activeProjectSessionIdRef.current += 1;
    setProjectSessionId((n) => n + 1);
    lastBlockGeneratedTsRef.current = '';
    tsDivergenceGuardRef.current.reset();
    const nextProject = { ...INITIAL_PROJECT, workspaceDir: latestProjectRef.current.workspaceDir };
    latestProjectRef.current = nextProject;
    setProject(nextProject);
    autosaveBackupTrackerRef.current.lastBackupAt = 0;
  }, []);

  const handleResumeDraft = useCallback(() => {
    setScreen('studio');
    setPendingDraftOverwrite(null);
    notify(`'${project.meta.name || '새 프로젝트'}' 로컬 드래프트를 이어서 엽니다.`);
  }, [notify, project.meta.name]);

  const handleDiscardDraft = useCallback(() => {
    setPendingDraftOverwrite({
      label: '기존 로컬 드래프트 삭제 후 새로 시작',
      onConfirm: () => {
        clearLocalDraft();
        notify('기존 로컬 드래프트를 초기화했습니다. 새 프로젝트를 선택해 시작하세요.');
      },
    });
  }, [clearLocalDraft, notify]);

  const buildCreatedProjectMeta = (opts: CreateProjectOptions): CodockProjectMeta => {
    const useNodeJs = opts.runtimeEngine === 'web' && Boolean(opts.useNodeJs);
    return {
      ...INITIAL_PROJECT.meta,
      id: opts.id,
      name: opts.name,
      runtimeEngine: opts.runtimeEngine,
      distributionMode: useNodeJs ? 'standalone-app' : opts.distributionMode,
      packagingMode: useNodeJs ? 'app' : opts.packagingMode,
      permissionScope: useNodeJs ? 'standalone-full' : opts.permissionScope,
      branchLocked: true,
      projectKind: useNodeJs ? 'electron-app' : opts.kind,
      codingPreference: opts.coding,
      useNodeJs,
      widgetEnabled: !useNodeJs && opts.packagingMode === 'bdm',
    };
  };

  const applyCreateProject = (opts: CreateProjectOptions) => {
    projectLoadGenRef.current += 1;
    setProjectSessionId((n) => n + 1);
    activeProjectSessionIdRef.current += 1;
    lastBlockGeneratedTsRef.current = '';
    tsDivergenceGuardRef.current.reset();
    const nextMeta = buildCreatedProjectMeta(opts);
    setActiveDriveFileId(undefined);
    const nextProject: CodockProject = {
      ...INITIAL_PROJECT,
      workspaceDir: latestProjectRef.current.workspaceDir,
      meta: nextMeta,
      sdkExtensions: [],
    };
    latestProjectRef.current = nextProject;
    setPendingDraftOverwrite(null);
    if (opts.coding === 'blocks' || opts.coding === 'ai') {
      lastBlockGeneratedTsRef.current = nextProject.tsCode;
    }
    resetDriveStateOnProjectSwitch();
    lastDriveModifiedTimeRef.current = undefined;
    setDriveConflict(null);
    setProject(nextProject);
    if (opts.coding === 'typescript') {
      setSplitLogicPane('code');
      setMode('code');
      setAiDockOpen(false);
    } else if (opts.coding === 'ai') {
      setSplitLogicPane('blocks');
      setMode('split');
      setAiTab(window.codockElectron?.cli ? 'antigravity' : 'mcp');
      setAiDockOpen(true);
    } else {
      setSplitLogicPane('blocks');
      setMode('visual');
      setAiDockOpen(false);
    }
    setScreen('studio');
    notify(
      `${formatProjectBranchLabel(nextMeta)} 프로젝트 시작! ${
        opts.coding === 'blocks'
          ? 'AI 없이 블록 코딩으로 바로 작업할 수 있습니다.'
          : opts.coding === 'typescript'
            ? 'AI 없이 직접 코드 에디터에서 바로 작성할 수 있습니다.'
            : 'AI 바이브 코딩 패널과 함께 시작합니다.'
      }`
    );
  };

  const handleAddSdkExtension = useCallback(
    (ext: NonNullable<CodockProject['sdkExtensions']>[number]) => {
      let rejectedReason: string | null = null;
      setProject((prev) => {
        const current = prev.sdkExtensions ?? [];
        const incomingNorm = normalizeGitHubSdkUrl(ext.sourceUrl);
        const incomingCanonUrl = incomingNorm.valid && incomingNorm.rawUrl ? incomingNorm.rawUrl : ext.sourceUrl;
        const filtered = current.filter((item) => {
          if (item.manifest.id === ext.manifest.id) return false;
          const itemNorm = normalizeGitHubSdkUrl(item.sourceUrl);
          const itemCanon = itemNorm.valid && itemNorm.rawUrl ? itemNorm.rawUrl : item.sourceUrl;
          return itemCanon !== incomingCanonUrl;
        });
        if (filtered.length >= MAX_EXTENSIONS_PER_PROJECT) {
          rejectedReason = `프로젝트당 확장(SDK)은 최대 ${MAX_EXTENSIONS_PER_PROJECT}개까지 등록할 수 있습니다.`;
          return prev;
        }
        const totalBlocks =
          filtered.reduce((sum, item) => sum + item.manifest.blocks.length, 0) +
          ext.manifest.blocks.length;
        if (totalBlocks > MAX_TOTAL_DYNAMIC_BLOCKS) {
          rejectedReason = `프로젝트 전체 동적 SDK 블록 상한(${MAX_TOTAL_DYNAMIC_BLOCKS}개)을 초과했습니다.`;
          return prev;
        }
        const nextExtensions = [...filtered, ext];
        const nextProject = { ...prev, sdkExtensions: nextExtensions };
        latestProjectRef.current = nextProject;
        return nextProject;
      });
      if (rejectedReason) {
        notify(rejectedReason);
        return;
      }
      notify(`확장(SDK) '${ext.manifest.name}' (${ext.manifest.blocks.length}개 블록)을 블록함에 추가했습니다.`);
    },
    [notify],
  );

  const handleRemoveSdkExtension = useCallback(
    (extId: string) => {
      setProject((prev) => {
        const nextExtensions = (prev.sdkExtensions ?? []).filter((item) => item.manifest.id !== extId);
        const nextProject = { ...prev, sdkExtensions: nextExtensions };
        latestProjectRef.current = nextProject;
        return nextProject;
      });
      notify(`확장(SDK) '${extId}'을(를) 프로젝트에서 제거했습니다.`);
    },
    [notify],
  );

  const handleCreateProject = (opts: CreateProjectOptions) => {
    if (!window.codockElectron?.workspace && hasLocalDraft) {
      setPendingDraftOverwrite({
        label: `새 프로젝트 '${opts.name}' 시작`,
        onConfirm: () => applyCreateProject(opts),
      });
      return;
    }
    applyCreateProject(opts);
  };

  const applySelectTemplate = (template: StarterTemplate) => {
    projectLoadGenRef.current += 1;
    resetDriveStateOnProjectSwitch();
    activeProjectSessionIdRef.current += 1;
    setProjectSessionId((n) => n + 1);
    lastBlockGeneratedTsRef.current = '';
    const isFlutter = template.kind === 'bodock-flutter';
    const useNodeJs = !isFlutter && Boolean(template.meta.useNodeJs);
    const isApp = template.kind === 'electron-app' || useNodeJs;
    const widgetEnabled = isApp ? false : Boolean(template.meta.widgetEnabled ?? true);
    setActiveDriveFileId(undefined);
    setDriveSyncStatus('idle');
    setAssetDrawerOpen(false);
    setRequestedCraftLeftTab(null);
    tsDivergenceGuardRef.current.reset();
    const nextProject: CodockProject = {
      ...INITIAL_PROJECT,
      workspaceDir: latestProjectRef.current.workspaceDir,
      meta: {
        ...INITIAL_PROJECT.meta,
        ...template.meta,
        id: template.id,
        name: template.name,
        widgetEnabled,
        runtimeEngine: isFlutter ? 'flutter' : 'web',
        distributionMode: isApp ? 'standalone-app' : 'bodock-bdm',
        packagingMode: isApp ? 'app' : 'bdm',
        permissionScope: isApp ? 'standalone-full' : 'bdm-sandbox',
        projectKind: isApp ? 'electron-app' : template.kind,
        useNodeJs,
        codingPreference: template.coding,
        branchLocked: true,
      },
      uiJson: template.uiJson || STARTER_UI_JSON,
      widgetUiJson: widgetEnabled ? (template.widgetUiJson || '') : '',
      tsCode: template.tsCode ?? '',
      dartCode: template.dartCode ?? '',
      npmDependencies: template.npmDependencies ?? {},
    };
    latestProjectRef.current = nextProject;
    setProject(nextProject);
    setShowExport(false);
    setShowSettings(false);
    setShowPalette(false);
    setSplitLogicPane(template.coding === 'typescript' ? 'code' : 'blocks');
    setMode('visual');
    setPendingDraftOverwrite(null);
    setScreen('studio');
    notify(`'${template.name}' 템플릿으로 프로젝트를 시작했습니다.`);
  };

  const handleSelectTemplate = (template: StarterTemplate) => {
    if (!window.codockElectron?.workspace && hasLocalDraft) {
      setPendingDraftOverwrite({
        label: `'${template.name}' 템플릿으로 시작`,
        onConfirm: () => applySelectTemplate(template),
      });
      return;
    }
    applySelectTemplate(template);
  };

  // CDK-R70-02: "사본 만들기" — clone the current project into the browser-local project library
  // with a new id + `(사본)` name, leaving the working project and its draft untouched.
  const persistLocalProjects = useCallback(
    (entries: LocalProjectLibraryEntry[]): boolean => {
      const storage = getLocalStorageSafe();
      if (!storage) {
        notify('브라우저 저장소에 접근할 수 없어 사본을 보관하지 못했습니다.');
        return false;
      }
      const pruned = pruneLocalProjectLibraryBySize(entries);
      if (entries.length > 0 && pruned.length === 0) {
        notify('사본이 너무 커서(3MB 한도) 브라우저 라이브러리에 보관하지 못했습니다.');
        return false;
      }
      try {
        storage.setItem(LOCAL_PROJECT_LIBRARY_KEY, serializeLocalProjectLibrary(pruned));
      } catch (err) {
        const isQuota =
          err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22);
        notify(
          isQuota
            ? '브라우저 저장 공간이 부족해 사본을 저장하지 못했습니다. 오래된 사본을 삭제해 주세요.'
            : '사본을 브라우저 저장소에 보관하지 못했습니다.'
        );
        return false;
      }
      setLocalProjects(pruned);
      return true;
    },
    [notify]
  );

  const libraryExistingNames = useCallback(
    () => [...localProjects.map((e) => e.name), latestProjectRef.current.meta?.name || ''],
    [localProjects]
  );

  const libraryExistingIds = useCallback(
    () => [
      ...localProjects.map((e) => {
        const meta = (e.project as { meta?: Record<string, unknown> } | undefined)?.meta;
        return typeof meta?.id === 'string' ? meta.id : '';
      }),
      latestProjectRef.current.meta?.id || '',
    ],
    [localProjects]
  );

  const handleDuplicateCurrentProject = useCallback(() => {
    let copy: LocalProjectLibraryEntry;
    try {
      copy = createLocalProjectCopy(latestProjectRef.current, {
        existingNames: libraryExistingNames(),
        existingIds: libraryExistingIds(),
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : '사본을 만들지 못했습니다.');
      return;
    }
    if (persistLocalProjects(upsertLocalProjectEntry(localProjects, copy))) {
      notify(`사본을 만들었습니다: '${copy.name}' — 홈의 「내 프로젝트 (로컬 사본)」에서 열 수 있습니다.`);
    }
  }, [libraryExistingIds, libraryExistingNames, localProjects, notify, persistLocalProjects]);

  const handleDuplicateLibraryEntry = useCallback(
    (entry: LocalProjectLibraryEntry) => {
      let copy: LocalProjectLibraryEntry;
      try {
        copy = createLocalProjectCopy(entry.project, {
          existingNames: libraryExistingNames(),
          existingIds: libraryExistingIds(),
        });
      } catch (err) {
        notify(err instanceof Error ? err.message : '사본을 만들지 못했습니다.');
        return;
      }
      if (persistLocalProjects(upsertLocalProjectEntry(localProjects, copy))) {
        notify(`'${entry.name}'의 사본을 만들었습니다: '${copy.name}'`);
      }
    },
    [libraryExistingIds, libraryExistingNames, localProjects, notify, persistLocalProjects]
  );

  const applyOpenLocalProject = (entry: LocalProjectLibraryEntry) => {
    try {
      const loaded = migrateAndSanitizeProject(entry.project as unknown as CodockProject, INITIAL_PROJECT).project;
      projectLoadGenRef.current += 1;
      popupRunGenRef.current += 1;
      resetDriveStateOnProjectSwitch();
      activeProjectSessionIdRef.current += 1;
      setProjectSessionId((n) => n + 1);
      lastBlockGeneratedTsRef.current = '';
      tsDivergenceGuardRef.current.reset();
      latestProjectRef.current = loaded;
      setProject(loaded);
      setPendingDraftOverwrite(null);
      setMode('visual');
      setScreen('studio');
      notify(`'${entry.name}' 프로젝트를 불러왔습니다.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '프로젝트를 불러오지 못했습니다.');
    }
  };

  const handleOpenLocalProject = (entry: LocalProjectLibraryEntry) => {
    if (!window.codockElectron?.workspace && hasLocalDraft && project.meta?.name !== entry.name) {
      setPendingDraftOverwrite({
        label: `'${entry.name}' 사본 열기`,
        onConfirm: () => applyOpenLocalProject(entry),
      });
      return;
    }
    applyOpenLocalProject(entry);
  };

  const handleConfirmDeleteLocalProject = () => {
    const target = pendingLibraryDelete;
    if (!target) return;
    setPendingLibraryDelete(null);
    if (persistLocalProjects(removeLocalProjectEntry(localProjects, target.slotId))) {
      notify(`'${target.name}' 사본을 삭제했습니다.`);
    }
  };

  const handleOpenFolder = async () => {
    const ws = window.codockElectron?.workspace;
    if (!ws) return void notify('폴더 열기는 Electron 데스크톱 앱에서 지원됩니다.');
    try {
      const dir = await ws.pickFolder();
      if (!dir || !isMountedRef.current) return;
      const g = ++projectLoadGenRef.current;
      const raw = await ws.loadProject(dir);
      if (!raw || !isMountedRef.current || projectLoadGenRef.current !== g) return;
      const loaded = migrateAndSanitizeProject(raw, INITIAL_PROJECT).project;
      lastBlockGeneratedTsRef.current = ''; setProjectSessionId((n) => n + 1);
      tsDivergenceGuardRef.current.reset(); latestProjectRef.current = loaded;
      activeProjectSessionIdRef.current += 1; setProject(loaded); resetDriveStateOnProjectSwitch();
      setScreen('studio'); setMode('visual');
      notify(`워크스페이스 열림: ${dir}`);
    } catch (err) {
      if (isMountedRef.current) notify(`워크스페이스 열기 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // CDK-R72-02/03/04: `PUT /api/project` to the PC workspace.
  // - Tunnel embed saves call this even when localStorage is blocked (the PC file is the source of truth).
  // - Every PUT runs through the FIFO queue (`tunnelSaveQueueRef`) so rapid Ctrl+S presses can never
  //   reverse the server's temp→rename order; each queued task saves the snapshot it captured.
  // - Sends `If-Match` with the ETag of the PC file last loaded/saved; `409 Conflict` opens the
  //   reload/overwrite banner instead of silently clobbering an external change.
  const saveTunnelProjectToPc = useCallback(
    async (currentProject: CodockProject, reqLoadGen: number, options?: { force?: boolean; auto?: boolean }): Promise<void> => {
      let token = tunnelTokenRef.current;
      if (!token) {
        try {
          token = readTunnelSessionTokenFromHash(window.location.hash);
        } catch {
          token = null;
        }
        if (token) tunnelTokenRef.current = token;
      }
      if (!token) {
        setTunnelSyncStatus('unauthorized');
        notify('터널 세션 토큰이 없어 PC에 저장하지 못했습니다. 로컬 백업은 저장됨.');
        return;
      }
      const queue = tunnelSaveQueueRef.current ?? (tunnelSaveQueueRef.current = createTunnelTaskQueue());
      const authToken = token;
      const force = options?.force === true;
      // CDK-R73-01: auto-save (debounced) updates the badge silently — no save-button pulse or toast on success.
      const auto = options?.auto === true;
      await queue.enqueue(async () => {
        if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
        const prevStatus = tunnelSyncStatusRef.current;
        const etag = force ? null : tunnelEtagRef.current;
        setTunnelSyncStatus('saving');
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), TUNNEL_PROJECT_SYNC_TIMEOUT_MS);
        try {
          const res = await fetch('/api/project', {
            method: 'PUT',
            headers: buildTunnelProjectSaveHeaders(authToken, etag),
            body: buildTunnelProjectSaveBody(currentProject),
            cache: 'no-store',
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: controller.signal,
          });
          const bodyText = await res.text().catch(() => '');
          if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
          if (res.status === 409) {
            // CDK-R72-04: PC file changed on disk since we loaded it — never overwrite silently.
            const conflict = parseTunnelProjectConflictBody(bodyText);
            const latestPc = conflict?.project
              ? migrateAndSanitizeProject(conflict.project, INITIAL_PROJECT).project
              : null;
            tunnelEtagRef.current = conflict?.etag ?? null;
            tunnelMtimeMsRef.current = conflict?.mtimeMs ?? null;
            // CDK-R74-04: keep `unreadable` so `exists:true, project:null` (over 4MB / corrupt JSON)
            // is never treated as 「PC에서 파일이 사라짐」.
            setTunnelSaveConflict({
              pcProject: latestPc,
              exists: Boolean(conflict?.exists),
              unreadable: conflict?.unreadable ?? null,
            });
            setTunnelSyncStatus(tunnelProjectSyncFromSave('conflict'));
            setTunnelSaveErrorDetail(null);
            // CDK-R73-05: an auto-save that hits the same 409 again does not repeat the toast.
            if (!auto || prevStatus !== 'conflict') {
              notify(
                tunnelSaveConflictCopy({
                  exists: Boolean(conflict?.exists),
                  hasPcProject: Boolean(latestPc),
                  unreadable: conflict?.unreadable ?? null,
                }).title
              );
            }
            return;
          }
          let responseEtag: string | null = null;
          let responseMtimeMs: number | null = null;
          try {
            const parsedBody = bodyText ? (JSON.parse(bodyText) as { etag?: unknown; mtimeMs?: unknown }) : null;
            if (parsedBody && typeof parsedBody.etag === 'string') responseEtag = parsedBody.etag;
            if (parsedBody && typeof parsedBody.mtimeMs === 'number' && Number.isFinite(parsedBody.mtimeMs)) {
              responseMtimeMs = parsedBody.mtimeMs;
            }
          } catch {
            responseEtag = null;
          }
          const saveOutcome = classifyTunnelProjectSaveStatus(res.status);
          const nextStatus = tunnelProjectSyncFromSave(saveOutcome);
          setTunnelSyncStatus(nextStatus);
          if (saveOutcome === 'saved') {
            tunnelEtagRef.current = responseEtag;
            tunnelMtimeMsRef.current = responseMtimeMs;
            // CDK-R73-01: remember the content the PC file now holds (auto-save baseline).
            // CDK-R76-02: reuse the memoized hash of this exact snapshot — the debounce timer already
            // hashed it; a manual Ctrl+S save hashes once and memoizes it for the next timer run.
            tunnelLastSyncedHashRef.current = resolveTunnelProjectHashSync(tunnelProjectHashMemoRef.current, currentProject);
            tunnelLastSyncedProjectIdRef.current = currentProject.meta?.id ?? null;
            // CDK-R74-03: a successful save ends any offline retry backoff.
            tunnelOfflineRetryAttemptRef.current = 0;
            setTunnelSaveConflict(null);
            setTunnelSaveErrorDetail(null);
            if (!auto) {
              setJustSaved(true);
              if (saveFeedbackTimerRef.current !== null) {
                window.clearTimeout(saveFeedbackTimerRef.current);
              }
              saveFeedbackTimerRef.current = window.setTimeout(() => {
                saveFeedbackTimerRef.current = null;
                setJustSaved(false);
              }, SAVE_BUTTON_FEEDBACK_MS);
              triggerSaveFeedback('PC에 저장됨 (codock.project.json) · 로컬 백업 유지');
            }
          } else {
            // CDK-R73-05: clear Korean guidance for the server error (no repeated toast for the same auto failure).
            const detail = tunnelServerErrorDetail(res.status, bodyText);
            setTunnelSaveErrorDetail(detail);
            if (!auto || prevStatus !== nextStatus) notify(detail);
          }
        } catch {
          if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
          setTunnelSyncStatus('offline');
          // CDK-R74-03: offline auto-save retries back off — do not repeat the toast for each retry.
          if (!auto || prevStatus !== 'offline') notify('PC에 연결할 수 없어 로컬 백업에만 저장했습니다.');
        } finally {
          window.clearTimeout(timer);
        }
      });
    },
    [notify, triggerSaveFeedback],
  );

  // CDK-R72-01: resolve the draft ↔ PC conflict banner (PC 파일로 열기 / 로컬 드래프트 이어서 편집).
  const handleTunnelDraftOpenPc = useCallback(() => {
    const conflict = tunnelDraftConflict;
    if (!conflict) return;
    const loaded = conflict.pcProject;
    lastBlockGeneratedTsRef.current = '';
    tsDivergenceGuardRef.current.reset();
    latestProjectRef.current = loaded;
    activeProjectSessionIdRef.current += 1;
    setProject(loaded);
    setProjectSessionId((n) => n + 1);
    tunnelLastSyncedHashRef.current = computeTunnelProjectContentHash(loaded);
    tunnelLastSyncedProjectIdRef.current = loaded.meta?.id ?? null;
    rememberTunnelProjectHashMemo(tunnelProjectHashMemoRef.current, loaded, tunnelLastSyncedHashRef.current);
    setTunnelSaveErrorDetail(null);
    setTunnelDraftConflict(null);
    setTunnelSaveConflict(null);
    setTunnelSyncStatus(tunnelProjectSyncFromLoad('ok'));
    setScreen('studio');
    notify('PC 파일 내용으로 열었습니다.');
  }, [notify, tunnelDraftConflict]);

  const handleTunnelDraftKeepLocal = useCallback(() => {
    if (!tunnelDraftConflict) return;
    // CDK-R73-01: the user chose this draft as the content — auto-save should now sync it to the PC
    // file (baseline id follows the draft, baseline hash still the PC file → immediate auto-save).
    tunnelLastSyncedProjectIdRef.current = latestProjectRef.current.meta?.id ?? null;
    setTunnelDraftConflict(null);
    setTunnelSyncStatus(tunnelProjectSyncFromLoad('ok'));
    setScreen('studio');
    notify('로컬 드래프트로 계속 편집합니다. 잠시 후 PC 파일에 자동 저장됩니다(Ctrl+S로 즉시 저장).');
  }, [notify, tunnelDraftConflict]);

  // CDK-R75-05: 「PC 파일 다시 확인」 — perform a real `GET /api/project` re-check instead of only
  // showing a toast. If the PC file is readable again, its latest content is applied and the
  // conflict banner closes. If it is still unreadable, the banner/baseline stay untouched and the
  // accurate Korean copy is shown. A deleted file takes the existing new-project path.
  const handleTunnelConflictRecheckPc = useCallback(
    async (unreadableOutcome: TunnelConflictReloadPcOutcome) => {
      const token = tunnelTokenRef.current;
      if (!token) {
        notify(tunnelConflictReloadPcUnreadableCopy(unreadableOutcome));
        return;
      }
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), TUNNEL_PROJECT_SYNC_TIMEOUT_MS);
      const reqLoadGen = projectLoadGenRef.current;
      try {
        const res = await fetch('/api/project', {
          method: 'GET',
          headers: buildTunnelProjectAuthHeaders(token),
          cache: 'no-store',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        });
        const bodyText = await res.text().catch(() => '');
        if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
        if (res.status === 200) {
          const parsed = parseTunnelProjectResponseBody(bodyText);
          const kind = classifyTunnelPcRecheck({ status: res.status, parsedOk: parsed.ok, errorCode: null });
          if (kind === 'apply-pc' && parsed.ok) {
            const loaded = migrateAndSanitizeProject(parsed.project, INITIAL_PROJECT).project;
            lastBlockGeneratedTsRef.current = '';
            tsDivergenceGuardRef.current.reset();
            latestProjectRef.current = loaded;
            activeProjectSessionIdRef.current += 1;
            setProject(loaded);
            setProjectSessionId((n) => n + 1);
            tunnelEtagRef.current = parsed.etag;
            tunnelMtimeMsRef.current = parsed.mtimeMs;
            tunnelLastSyncedHashRef.current = computeTunnelProjectContentHash(loaded);
            tunnelLastSyncedProjectIdRef.current = loaded.meta?.id ?? null;
            rememberTunnelProjectHashMemo(tunnelProjectHashMemoRef.current, loaded, tunnelLastSyncedHashRef.current);
            setTunnelSaveConflict(null);
            setTunnelSaveErrorDetail(null);
            setTunnelSyncStatus(tunnelProjectSyncFromLoad('ok'));
            notify('PC 파일을 다시 확인해 최신 내용을 불러왔습니다.');
            return;
          }
          notify(tunnelConflictReloadPcUnreadableCopy('unreadable-not-project-object'));
          return;
        }
        const errorInfo = parseTunnelProjectErrorBody(bodyText);
        const kind = classifyTunnelPcRecheck({ status: res.status, parsedOk: false, errorCode: errorInfo.code });
        if (kind === 'missing') {
          setTunnelSaveConflict(null);
          // PC file was removed on disk — continue as a new project; the next save recreates it.
          tunnelEtagRef.current = null;
          tunnelMtimeMsRef.current = null;
          tunnelLastSyncedHashRef.current = null;
          tunnelLastSyncedProjectIdRef.current = null;
          setTunnelSaveErrorDetail(null);
          setTunnelSyncStatus('new-project');
          notify('PC 작업 폴더에서 codock.project.json이 삭제되어 새 프로젝트로 이어갑니다. 저장(Ctrl+S)하면 다시 만들어집니다.');
          return;
        }
        if (kind === 'unauthorized') {
          setTunnelSyncStatus('unauthorized');
          notify(tunnelProjectSyncBadge('unauthorized').title);
          return;
        }
        if (kind === 'error') {
          notify('PC 파일을 다시 확인하지 못했습니다. PC의 Codock 연결을 확인한 뒤 다시 시도해 주세요.');
          return;
        }
        notify(tunnelConflictReloadPcUnreadableCopy(kind));
      } catch {
        if (isMountedRef.current) {
          notify('PC에 연결할 수 없어 파일을 다시 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
        }
      } finally {
        window.clearTimeout(timer);
      }
    },
    [notify],
  );

  // CDK-R72-04: resolve the 409 stale-save banner (PC 파일 다시 불러오기 / 내 내용으로 덮어쓰기).
  // CDK-R74-04: when the PC file exists but is unreadable (`exists:true, project:null` — over 4MB
  // or corrupt JSON) the banner and baseline stay; never say the file vanished and never clear
  // the baseline silently (that would let the next save overwrite the broken file unnoticed).
  const handleTunnelConflictReloadPc = useCallback(() => {
    const conflict = tunnelSaveConflict;
    if (!conflict) return;
    const outcome = classifyTunnelConflictReloadPc({
      exists: conflict.exists === true,
      hasPcProject: Boolean(conflict.pcProject),
      unreadable: conflict.unreadable ?? null,
    });
    if (outcome === 'apply-pc' && conflict.pcProject) {
      setTunnelSaveConflict(null);
      const loaded = conflict.pcProject;
      lastBlockGeneratedTsRef.current = '';
      tsDivergenceGuardRef.current.reset();
      latestProjectRef.current = loaded;
      activeProjectSessionIdRef.current += 1;
      setProject(loaded);
      setProjectSessionId((n) => n + 1);
      tunnelLastSyncedHashRef.current = computeTunnelProjectContentHash(loaded);
      tunnelLastSyncedProjectIdRef.current = loaded.meta?.id ?? null;
      rememberTunnelProjectHashMemo(tunnelProjectHashMemoRef.current, loaded, tunnelLastSyncedHashRef.current);
      setTunnelSaveErrorDetail(null);
      setTunnelSyncStatus(tunnelProjectSyncFromLoad('ok'));
      notify('PC 파일의 최신 내용을 다시 불러왔습니다.');
      return;
    }
    if (outcome === 'missing') {
      setTunnelSaveConflict(null);
      // PC file was removed on disk — continue as a new project; the next save recreates it.
      tunnelEtagRef.current = null;
      tunnelMtimeMsRef.current = null;
      tunnelLastSyncedHashRef.current = null;
      tunnelLastSyncedProjectIdRef.current = null;
      setTunnelSaveErrorDetail(null);
      setTunnelSyncStatus('new-project');
      notify('PC에서 프로젝트 파일이 사라져 새 프로젝트로 이어갑니다. 저장(Ctrl+S)하면 다시 만들어집니다.');
      return;
    }
    // CDK-R74-04: PC 파일은 그대로 있는데 읽을 수 없음(4MB 초과 또는 JSON 손상).
    setTunnelSaveErrorDetail(null);
    // CDK-R75-05: 「PC 파일 다시 확인」이 실제 GET /api/project 재조회를 수행합니다 — 배너·ETag·기준선은
    // 재조회로 파일을 읽을 수 있게 되기 전까지 그대로 유지합니다.
    void handleTunnelConflictRecheckPc(outcome);
  }, [handleTunnelConflictRecheckPc, notify, tunnelSaveConflict]);

  const handleTunnelConflictOverwrite = useCallback(() => {
    if (!tunnelSaveConflict) return;
    setTunnelSaveConflict(null);
    // Force-overwrite: drop the baseline ETag so the next PUT is unconditional.
    tunnelEtagRef.current = null;
    tunnelMtimeMsRef.current = null;
    void saveTunnelProjectToPc(latestProjectRef.current, projectLoadGenRef.current, { force: true });
  }, [saveTunnelProjectToPc, tunnelSaveConflict]);

  const handleSave = useCallback(async () => {
    // CDK-R58-05: read latestProjectRef.current so Ctrl+S after blur() never saves a stale render closure
    const currentProject = latestProjectRef.current;
    const reqLoadGen = projectLoadGenRef.current;
    const reqAuthGen = authGenRef.current;
    const ws = window.codockElectron?.workspace;
    if (!ws) {
      const storage = getLocalStorageSafe();
      // CDK-R72-02: tunnel embed mode — the PC workspace file is the source of truth, so a blocked
      // localStorage (private mode / SecurityError) must never stop PUT /api/project. The local
      // draft is only a best-effort backup there (planTunnelWebSave).
      const savePlan = planTunnelWebSave({ tunnelEmbed, hasStorage: Boolean(storage) });
      if (savePlan.putPc) {
        if (savePlan.writeLocalDraft && storage) {
          const writeRes = safeWriteLocalDraft(storage, currentProject);
          if (writeRes.ok) {
            lastWrittenDraftHashRef.current = computeProjectHash(
              currentProject.schemaVersion === CODOCK_PROJECT_SCHEMA_VERSION
                ? currentProject
                : { ...currentProject, schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION }
            );
            const now = Date.now();
            const savedAtIso = writeRes.savedAt ?? new Date(now).toISOString();
            const parsedSavedMs = Date.parse(savedAtIso);
            try {
              storage.setItem('codock_draft_saved_at', savedAtIso);
            } catch {
              // ignore
            }
            setHasLocalDraft(true);
            setLastAutoSavedAt(Number.isFinite(parsedSavedMs) ? parsedSavedMs : now);
            setAutoSaveError(null);
            setAutoSaveStatus('saved');
          } else {
            // Local backup failed (quota etc.) — the PC save below must still run.
            setAutoSaveStatus('error');
            setAutoSaveError(writeRes.message || '브라우저 저장에 실패했습니다.');
          }
        } else {
          // CDK-R73-05: tunnel mode — the local backup (localStorage) is skipped, the PC save below still runs.
          setAutoSaveStatus('idle');
          setAutoSaveError(tunnelStorageBlockedNotice(true));
        }
        setTabConflictRaw(null);
        if (googleAuthRef.current?.accessToken) {
          const synced = await handleSyncToDrive(currentProject);
          if (synced && isMountedRef.current && projectLoadGenRef.current === reqLoadGen) {
            setJustSaved(true);
            if (saveFeedbackTimerRef.current !== null) {
              window.clearTimeout(saveFeedbackTimerRef.current);
            }
            saveFeedbackTimerRef.current = window.setTimeout(() => {
              saveFeedbackTimerRef.current = null;
              setJustSaved(false);
            }, SAVE_BUTTON_FEEDBACK_MS);
          }
        }
        await saveTunnelProjectToPc(currentProject, reqLoadGen);
        return;
      }
      if (!storage) {
        setAutoSaveStatus('error');
        setAutoSaveError('브라우저 저장소에 접근할 수 없습니다.');
        notify('브라우저 저장소에 접근할 수 없습니다. 프로젝트 백업을 내보내 주세요.');
        return;
      }
      const writeRes = safeWriteLocalDraft(storage, currentProject);
      if (!writeRes.ok) {
        setAutoSaveStatus('error');
        setAutoSaveError(writeRes.message || '브라우저 저장에 실패했습니다.');
        notify(writeRes.message || '브라우저 저장 공간이 부족합니다. 프로젝트 백업을 내보내 주세요.');
        return;
      }
      lastWrittenDraftHashRef.current = computeProjectHash(
        currentProject.schemaVersion === CODOCK_PROJECT_SCHEMA_VERSION
          ? currentProject
          : { ...currentProject, schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION }
      );
      const now = Date.now();
      const savedAtIso = writeRes.savedAt ?? new Date(now).toISOString();
      const parsedSavedMs = Date.parse(savedAtIso);
      try {
        storage.setItem('codock_draft_saved_at', savedAtIso);
      } catch {
        // ignore
      }
      setTabConflictRaw(null);
      setHasLocalDraft(true);
      setLastAutoSavedAt(Number.isFinite(parsedSavedMs) ? parsedSavedMs : now);
      setAutoSaveError(null);
      setAutoSaveStatus('saved');
      if (googleAuthRef.current?.accessToken) {
        const synced = await handleSyncToDrive(currentProject);
        if (synced && isMountedRef.current && projectLoadGenRef.current === reqLoadGen) {
          setJustSaved(true);
          if (saveFeedbackTimerRef.current !== null) {
            window.clearTimeout(saveFeedbackTimerRef.current);
          }
          saveFeedbackTimerRef.current = window.setTimeout(() => {
            saveFeedbackTimerRef.current = null;
            setJustSaved(false);
          }, SAVE_BUTTON_FEEDBACK_MS);
        }
      } else {
        triggerSaveFeedback(formatLocalSaveToastMessage(writeRes.retriedAfterCleanup));
      }
      return;
    }
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    try {
      const dir = currentProject.workspaceDir || (await ws.getDefaultDir());
      if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
      const res = (await ws.saveProject(dir, { ...currentProject, workspaceDir: dir })) as {
        ok?: boolean;
        path?: string;
        dir?: string;
        message?: string;
      };
      if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
      if (res && res.ok === false) {
        setAutoSaveStatus('error');
        setAutoSaveError(res.message || '워크스페이스 저장에 실패했습니다.');
        notify(res.message || '워크스페이스 저장에 실패했습니다.');
        return;
      }
      const savedNow = Date.now();
      setLastAutoSavedAt(savedNow);
      setAutoSaveClockNow(savedNow);
      setAutoSaveError(null);
      setAutoSaveStatus('saved');
      if (res?.dir) {
        latestProjectRef.current = { ...latestProjectRef.current, workspaceDir: res.dir };
        setProject((prev) => ({ ...prev, workspaceDir: res.dir }));
      }
      if (authGenRef.current === reqAuthGen && googleAuthRef.current?.accessToken) {
        const synced = await handleSyncToDrive({ ...currentProject, workspaceDir: res?.dir || dir });
        if (synced && isMountedRef.current && projectLoadGenRef.current === reqLoadGen) {
          setJustSaved(true);
          if (saveFeedbackTimerRef.current !== null) {
            window.clearTimeout(saveFeedbackTimerRef.current);
          }
          saveFeedbackTimerRef.current = window.setTimeout(() => {
            saveFeedbackTimerRef.current = null;
            setJustSaved(false);
          }, SAVE_BUTTON_FEEDBACK_MS);
        }
      } else {
        triggerSaveFeedback(`저장 완료: ${res?.path || dir}`);
      }
    } catch (err) {
      if (!isMountedRef.current || projectLoadGenRef.current !== reqLoadGen) return;
      const msg = err instanceof Error ? err.message : String(err);
      setAutoSaveStatus('error');
      setAutoSaveError(`저장 실패: ${msg}`);
      notify(`저장 실패: ${msg}`);
    } finally {
      saveInFlightRef.current = false;
    }
  }, [handleSyncToDrive, notify, triggerSaveFeedback, saveTunnelProjectToPc, tunnelEmbed]);

  // Run in a NEW POPUP WINDOW (Native Electron BrowserWindow or browser popup)
  const handleRunPopup = async () => {
    // CDK-R55-07: read latestProjectRef.current so Ctrl/Cmd+R outside split mode never runs a stale closure snapshot
    const project = latestProjectRef.current;
    // Round 82 (Track 25): opt-in device run runtime (no-op without an injected bridge). Electron preview stays untouched.
    const deviceRun = window.codockElectron?.preview ? null : beginStudioDeviceRun();
    if (window.codockElectron?.preview) {
      const reqPopupGen = ++popupRunGenRef.current;
      try {
        await window.codockElectron.preview.open(project);
        if (!isMountedRef.current || popupRunGenRef.current !== reqPopupGen) return;
        notify(`새 팝업 창에서 '${project.meta.name}' 실행됨`);
      } catch (err) {
        if (!isMountedRef.current || popupRunGenRef.current !== reqPopupGen) return;
        const msg = err instanceof Error ? err.message : String(err);
        notify(`팝업 실행 실패: ${msg}`);
      }
      return;
    }
    const popup = window.open('', 'codock_live_popup', 'width=960,height=680,resizable=yes');
    if (!popup) {
      notify('브라우저 팝업 차단을 해제한 뒤 다시 실행해주세요.');
      return;
    }
    const reqPopupGen = ++popupRunGenRef.current;
    try {
      const safeCustomCss = (project.customCss || '').replace(/<\/style/gi, '<\\/style');
      const safeTitle = project.meta.name
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
      let html = project.customHtml?.trim()
        ? inlineAssetDataUris(
            injectWebTitlebar(
              `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><title>${safeTitle}</title><style>${safeCustomCss}</style></head><body>${project.customHtml}</body></html>`,
              project.meta.name,
              { isPreview: true }
            ),
            project.assets
          )
        : await (await retryDynamicImport(() => import('./utils/liveTranspiler'), { cacheKey: 'liveTranspiler' })).buildLivePreviewHtml(
            project.meta.id,
            project.meta.name,
            project.uiJson,
            project.tsCode,
            project.meta.projectKind,
            { assets: project.assets }
          );
      if (!isMountedRef.current || popupRunGenRef.current !== reqPopupGen || popup.closed) {
        if (deviceRun) deviceRun.abort();
        return;
      }
      if (deviceRun) html = injectStudioDeviceProxyScript(html, deviceRun.runId);
      const rendered = renderSandboxedPopupPreview(popup, project.meta.name, html);
      if (rendered && deviceRun) {
        bindStudioDeviceRun(deviceRun, { popup });
      } else if (deviceRun) {
        deviceRun.abort();
      }
      if (!rendered && isMountedRef.current) {
        notify('팝업 미리보기를 렌더링하지 못했습니다. 팝업 창을 닫고 다시 실행해주세요.');
      }
    } catch (err) {
      // CDK-R66-06: verify popup generation before closing reused codock_live_popup window
      if (!isMountedRef.current || popupRunGenRef.current !== reqPopupGen) return;
      if (deviceRun) deviceRun.abort();
      try {
        if (!popup.closed) popup.close();
      } catch {
        // ignore popup close errors
      }
      const msg = err instanceof Error ? err.message : String(err);
      notify(`팝업 미리보기 생성 실패: ${msg}`);
    }
  };

  const handleJumpToCode = useCallback(
    (compId: string, eventType: 'click' | 'change') => {
      if (latestProjectRef.current.meta.projectKind === 'bodock-flutter') {
        setSplitLogicPane('code'); setMode('split'); return notify(`Flutter: main.dart에서 '${compId}' 편집`);
      }
      const fnName = eventType === 'click' ? 'onClick' : 'onChange';
      const escapedId = JSON.stringify(compId);
      const singleMarker = `codock.ui.${fnName}('${compId}'`;
      const doubleMarker = `codock.ui.${fnName}(${escapedId}`;
      const curTs = latestProjectRef.current.tsCode;
      if (!curTs.includes(singleMarker) && !curTs.includes(doubleMarker)) {
        const snippet =
          eventType === 'click'
            ? `\ncodock.ui.onClick(${escapedId}, async (): Promise<void> => {\n  codock.toast(${JSON.stringify(`${compId} 클릭됨!`)}, 'info');\n});\n`
            : `\ncodock.ui.onChange(${escapedId}, async (val: string): Promise<void> => {\n  console.log(${JSON.stringify(`${compId} 변경:`)}, val);\n});\n`;
        tsDivergenceGuardRef.current.reset();
        latestProjectRef.current = { ...latestProjectRef.current, tsCode: curTs + snippet };
        setProject((p) => {
          if (p.tsCode.includes(singleMarker) || p.tsCode.includes(doubleMarker)) return p;
          return { ...p, tsCode: p.tsCode + snippet };
        });
      }
      setSplitLogicPane('code');
      setMode('split');
      notify(`'${compId}'의 ${eventType === 'click' ? '클릭' : '변경'} 이벤트 핸들러로 이동했습니다.`);
    },
    [notify]
  );

  const openAssetStudio = useCallback(() => {
    if (mode === 'visual') {
      setAssetDrawerOpen(false);
      setRequestedCraftLeftTab('assets');
    } else {
      setAssetDrawerOpen((v) => !v);
    }
  }, [mode]);

  const compIds = useMemo(
    () => extractCompIdsFromUiJson(project.uiJson),
    [project.uiJson]
  );

  const [hasMountedBlocks, setHasMountedBlocks] = useState(false);
  useEffect(() => {
    if (mode === 'blocks' && !hasMountedBlocks) {
      setHasMountedBlocks(true);
    }
  }, [mode, hasMountedBlocks]);

  const handleChangeAssets = useCallback((assets: CodockProject['assets']) => {
    latestProjectRef.current = { ...latestProjectRef.current, assets };
    setProject((p) => ({ ...p, assets }));
  }, []);
  const handleChangeUiJson = useCallback((uiJson: string) => {
    latestProjectRef.current = { ...latestProjectRef.current, uiJson };
    setProject((p) => ({ ...p, uiJson }));
  }, []);
  // CDK-R80-03: studio mode switch — never deletes workspace blocks; instead surfaces a
  // non-blocking notice that lists hidden SDK blocks / incompatible workspace blocks.
  const handleStudioModeChange = useCallback(
    (next: StudioMode) => {
      const normalized = normalizeStudioMode(next);
      if (normalized === studioMode) return;
      const impact = assessStudioSwitch(
        project.sdkExtensions ?? [],
        extractWorkspaceBlockTypes(project.blocksXml),
        studioMode,
        normalized,
      );
      setStudioSwitchNotice(impact.hasImpact ? impact : null);
      setStudioPrefs((prev) => ({ ...prev, studioMode: normalized }));
      // Round 82 (Track 25): keep the device session across studio switches (no-op when no bridge injected).
      syncStudioDeviceMode(normalized);
      // Codock v2 QA-1: keep project runtimeEngine/projectKind, editor (TS/Dart), status bar, and export target in sync.
      setProject((prev) => {
        const nextMeta = syncProjectMetaForStudioMode(prev.meta, normalized);
        if (nextMeta === prev.meta) return prev;
        const updated = { ...prev, meta: nextMeta };
        latestProjectRef.current = updated;
        return updated;
      });
      notify(
        normalized === 'flutter'
          ? 'Flutter 스튜디오로 전환했습니다 (Dart 편집기 · Flutter 타깃 동기화)'
          : 'Web 스튜디오로 전환했습니다 (TS 편집기 · Web 타깃 동기화)',
      );
    },
    [project.sdkExtensions, project.blocksXml, studioMode, notify],
  );
  const handleRevertStudioMode = useCallback(() => {
    if (!studioSwitchNotice) return;
    const previousMode = studioSwitchNotice.from;
    setStudioPrefs((prev) => ({ ...prev, studioMode: previousMode }));
    syncStudioDeviceMode(previousMode);
    setProject((prev) => {
      const nextMeta = syncProjectMetaForStudioMode(prev.meta, previousMode);
      if (nextMeta === prev.meta) return prev;
      const updated = { ...prev, meta: nextMeta };
      latestProjectRef.current = updated;
      return updated;
    });
    setStudioSwitchNotice(null);
  }, [studioSwitchNotice]);
  const handlePickFigmaLayer = useCallback(
    (compId: string) => {
      setFigmaSelectedCompId(compId);
      if (mode !== 'visual') {
        setMode('visual');
        // CDK-R81-audit: the fallback layer list unmounts when the mode switches to visual —
        // hand keyboard focus to the canvas pane so keyboard/SR users do not lose their place.
        if (typeof window !== 'undefined') {
          window.requestAnimationFrame(() => figmaCanvasPaneRef.current?.focus());
        }
      }
    },
    [mode],
  );
  const handleChangeWidgetUiJson = useCallback((widgetUiJson: string) => {
    latestProjectRef.current = { ...latestProjectRef.current, widgetUiJson };
    setProject((p) => {
      const next = updateProjectSurface(p, WIDGET_SURFACE_ID, { uiJson: widgetUiJson });
      latestProjectRef.current = next;
      return next;
    });
  }, []);

  // Codock v2 W1/W2/W3/W6: unified left drawer, isolated surfaces/screens, and SDK Store registry state
  const [leftDrawerOpen, setLeftDrawerOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [activeSurfaceId, setActiveSurfaceId] = useState<string>(MAIN_SURFACE_ID);
  const [sdkStoreOpen, setSdkStoreOpen] = useState<boolean>(false);
  const [sdkStorePackages, setSdkStorePackages] = useState<SdkStoreListItemInput[]>([]);
  const [sdkStoreStatus, setSdkStoreStatus] = useState<RegistryLoadStatus>('fresh');
  const [sdkStoreStale, setSdkStoreStale] = useState<boolean>(false);
  const [sdkStoreLoading, setSdkStoreLoading] = useState<boolean>(false);
  const sdkRegistryClientRef = useRef<ReturnType<typeof createSdkRegistryClient> | null>(null);
  if (!sdkRegistryClientRef.current) {
    sdkRegistryClientRef.current = createSdkRegistryClient();
  }

  const loadSdkStorePackages = useCallback(async (forceRefresh = false) => {
    const client = sdkRegistryClientRef.current;
    if (!client) return;
    setSdkStoreLoading(true);
    try {
      const combined = await client.loadAllRegistries({ forceRefresh });
      const merged: SdkStoreListItemInput[] = [
        ...(combined.lang.registry?.packages ?? []),
        ...(combined.ext.registry?.packages ?? []),
      ];
      setSdkStorePackages(merged);
      const nextStatus: RegistryLoadStatus =
        combined.lang.status === 'error' && combined.ext.status === 'error'
          ? 'error'
          : combined.lang.status === 'offline-fallback' || combined.ext.status === 'offline-fallback'
            ? 'offline-fallback'
            : combined.lang.status === 'stale-cache' || combined.ext.status === 'stale-cache'
              ? 'stale-cache'
              : combined.lang.status === 'cache' && combined.ext.status === 'cache'
                ? 'cache'
                : 'fresh';
      setSdkStoreStatus(nextStatus);
      setSdkStoreStale(Boolean(combined.lang.stale || combined.ext.stale));
    } finally {
      setSdkStoreLoading(false);
    }
  }, []);

  useEffect(() => {
    if (sdkStoreOpen && sdkStorePackages.length === 0 && !sdkStoreLoading) {
      void loadSdkStorePackages(false);
    }
  }, [sdkStoreOpen, sdkStorePackages.length, sdkStoreLoading, loadSdkStorePackages]);

  useEffect(() => {
    setActiveSurfaceId(MAIN_SURFACE_ID);
  }, [projectSessionId]);

  const normalizedSurfaces = useMemo(() => ensureProjectSurfaces(project).surfaces, [project]);
  const activeSurface = useMemo(
    () => getProjectSurface(project, activeSurfaceId) ?? normalizedSurfaces.main,
    [project, activeSurfaceId, normalizedSurfaces]
  );
  const availableScreens = useMemo(
    () => [
      { id: MAIN_SURFACE_ID, name: normalizedSurfaces.main.name },
      ...normalizedSurfaces.screens.map((s) => ({ id: s.id, name: s.name })),
    ],
    [normalizedSurfaces]
  );

  const handleChangeActiveUiJson = useCallback(
    (nextUiJson: string) => {
      setProject((p) => {
        const next = updateProjectSurface(p, activeSurfaceId, { uiJson: nextUiJson });
        latestProjectRef.current = next;
        return next;
      });
    },
    [activeSurfaceId]
  );

  const handleAddScreen = useCallback((name?: string) => {
    const res = addProjectScreen(latestProjectRef.current, name ? { name } : {});
    latestProjectRef.current = res.project;
    setProject(res.project);
    setActiveSurfaceId(res.screen.id);
    notify(`새 화면 "${res.screen.name}"(${res.screen.id})을 추가했습니다.`);
  }, [notify]);

  const handleRenameScreen = useCallback((screenId: string, nextName: string) => {
    const res = renameProjectScreen(latestProjectRef.current, screenId, nextName);
    if (!res.ok) {
      notify(res.error || '화면 이름을 변경하지 못했습니다.');
      return;
    }
    latestProjectRef.current = res.project;
    setProject(res.project);
    notify(`화면 이름을 "${nextName}"(으)로 변경했습니다.`);
  }, [notify]);

  const handleDuplicateScreen = useCallback((screenId: string) => {
    const res = duplicateProjectScreen(latestProjectRef.current, screenId);
    if (!res.ok || !res.screen) {
      notify(res.error || '화면을 복제하지 못했습니다.');
      return;
    }
    latestProjectRef.current = res.project;
    setProject(res.project);
    setActiveSurfaceId(res.screen.id);
    notify(`화면 "${res.screen.name}"을 복제했습니다.`);
  }, [notify]);

  const handleDeleteScreen = useCallback((screenId: string) => {
    const res = deleteProjectScreen(latestProjectRef.current, screenId);
    if (!res.ok) {
      notify(res.error || '화면을 삭제할 수 없습니다.');
      return;
    }
    latestProjectRef.current = res.project;
    setProject(res.project);
    setActiveSurfaceId((prev) => (prev === screenId ? MAIN_SURFACE_ID : prev));
    notify('선택한 화면을 삭제했습니다.');
  }, [notify]);
  const handleLeftTabRequestHandled = useCallback(() => {
    setRequestedCraftLeftTab(null);
  }, []);
  const handleChangeDart = useCallback((dartCode: string) => {
    latestProjectRef.current = { ...latestProjectRef.current, dartCode };
    setProject((p) => ({ ...p, dartCode }));
  }, []);
  const handleChangeHtml = useCallback((customHtml: string) => {
    latestProjectRef.current = { ...latestProjectRef.current, customHtml };
    setProject((p) => ({ ...p, customHtml }));
  }, []);
  const handleChangeCss = useCallback((customCss: string) => {
    latestProjectRef.current = { ...latestProjectRef.current, customCss };
    setProject((p) => ({ ...p, customCss }));
  }, []);
  const handleChangeTs = useCallback((tsCode: string) => {
    if (
      normalizeLineEndings(tsCode) ===
      normalizeLineEndings(latestProjectRef.current.tsCode)
    ) {
      return;
    }
    tsDivergenceGuardRef.current.reset();
    latestProjectRef.current = { ...latestProjectRef.current, tsCode };
    setProject((p) => ({ ...p, tsCode }));
  }, []);
  const handleSyncFromBlocks = useCallback((blocksXml: string, tsCode: string) => {
    const currentTs = latestProjectRef.current.tsCode;
    const isDiverged = isTsCodeDiverged(currentTs, lastBlockGeneratedTsRef.current);
    if (isDiverged && isTsCodeDiverged(currentTs, tsCode)) {
      const confirmed = tsDivergenceGuardRef.current.confirmOverwrite(true, () =>
        window.confirm(
          'TS 코드 탭에 직접 수정하거나 템플릿에서 불러온 코드가 있습니다.\n블록 기준으로 TS 코드를 덮어쓰시겠습니까?\n(취소를 누르면 블록만 저장되고 기존 TS 코드는 유지됩니다.)'
        )
      );
      if (!confirmed) {
        latestProjectRef.current = { ...latestProjectRef.current, blocksXml };
        setProject((p) => ({ ...p, blocksXml }));
        return;
      }
    }
    lastBlockGeneratedTsRef.current = tsCode;
    latestProjectRef.current = { ...latestProjectRef.current, blocksXml, tsCode };
    setProject((p) => ({ ...p, blocksXml, tsCode }));
  }, []);

  // Ctrl+S / Cmd+S keyboard shortcut
  useEffect(() => {
    const isDomModalOpen = () => {
      if (tunnelDraftConflict || tunnelSaveConflict) return true;
      return Array.from(document.querySelectorAll('[aria-modal="true"]')).some((el) => {
        let cur: Element | null = el;
        while (cur) {
          if (cur.hasAttribute('inert') || cur.getAttribute('aria-hidden') === 'true') return false;
          if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
            cur = cur.parentElement;
            continue;
          }
          const s = window.getComputedStyle(cur);
          if (s.display === 'none' || s.visibility === 'hidden') return false;
          cur = cur.parentElement;
        }
        return true;
      });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const isModalStateOpen = showExport || showSettings || showShortcutHelp || showPalette || showOnboarding;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (isDomModalOpen()) return;
        if (isModalStateOpen) return;
        if (screen === 'studio' && !driveConflict && !pendingDraftOverwrite) {
          if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.monaco-editor, .code-editor-stage')) {
            document.activeElement.blur();
          }
          queueMicrotask(() => {
            void handleSave();
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [driveConflict, handleSave, pendingDraftOverwrite, screen, showExport, showOnboarding, showPalette, showSettings, showShortcutHelp, tunnelDraftConflict, tunnelSaveConflict]);

  const isElectron = Boolean(window.codockElectron?.isElectron);
  const electronPlatform = window.codockElectron?.platform ?? '';
  const showWindowControls = isElectron && electronPlatform !== 'darwin';
  const [isMaximized, setIsMaximized] = useState(true);
  const [storageMode, setStorageMode] = useState<'cloud' | 'local' | null>(() => {
    if (tunnelEmbed) return 'local';
    try {
      const saved = window.localStorage.getItem('codock_storage_mode');
      return saved === 'cloud' || saved === 'local' ? saved : null;
    } catch {
      return null;
    }
  });
  const handleSelectStorageMode = (mode: 'cloud' | 'local') => {
    setStorageMode(mode);
    try {
      window.localStorage.setItem('codock_storage_mode', mode);
    } catch {
      // ignore storage quota errors
    }
    if (mode === 'cloud' && !googleAuth) {
      void handleGoogleLogin();
    }
  };

  useEffect(() => {
    const wc = window.codockElectron?.windowControls;
    if (!wc) return;
    let active = true;
    void wc
      .isMaximized()
      .then((maximized) => {
        if (active) setIsMaximized(Boolean(maximized));
      })
      .catch(() => undefined);
    const unsubscribe = wc.onMaximizedChanged((maximized) => {
      setIsMaximized(Boolean(maximized));
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const titleBarPlatformClass =
    isElectron && electronPlatform === 'darwin'
      ? 'codock-titlebar--mac'
      : showWindowControls
      ? 'codock-titlebar--frameless'
      : '';

  useEffect(() => {
    if (autoSaveStatus !== 'saved' || lastAutoSavedAt === null) return;
    setAutoSaveClockNow(Date.now());
    const tickId = window.setInterval(() => {
      setAutoSaveClockNow(Date.now());
    }, 30_000);
    return () => window.clearInterval(tickId);
  }, [autoSaveStatus, lastAutoSavedAt]);

  const kindLabel = formatProjectBranchLabel(project.meta, studioMode);
  const autoSaveStatusLabel = (() => {
    if (autoSaveStatus === 'saved' && typeof lastAutoSavedAt === 'number' && Number.isFinite(lastAutoSavedAt)) {
      const ageMs = autoSaveClockNow - lastAutoSavedAt;
      if (ageMs >= 0 && ageMs < 60_000) return '방금 자동 저장됨';
    }
    return formatAutoSaveStatusLabel(autoSaveStatus, lastAutoSavedAt, autoSaveClockNow);
  })();
  const syncStatusLabel =
    driveSyncStatus === 'syncing'
      ? '동기화 중...'
      : driveSyncStatus === 'synced'
      ? 'Drive 동기화됨'
      : driveSyncStatus === 'error'
      ? '동기화 오류'
      : 'Drive 연결됨';
  // CDK-R71-01: Korean status badge + home banner for the PC workspace sync (tunnel embed only).
  const tunnelSyncBadge = tunnelProjectSyncBadge(tunnelSyncStatus);
  const tunnelSyncBanner = tunnelProjectSyncBannerText(tunnelSyncStatus);
  // CDK-R72-01/04: Korean recovery/selection banner copy for tunnel draft and stale-save conflicts.
  // CDK-R73-02: source 'memory' explains that the edits had not reached localStorage yet.
  const tunnelDraftConflictInfo = tunnelDraftConflict
    ? tunnelDraftConflictCopy(tunnelDraftConflict.draftSavedAt, tunnelDraftConflict.source)
    : null;
  const tunnelSaveConflictInfo = tunnelSaveConflict
    ? tunnelSaveConflictCopy({
        exists: tunnelSaveConflict.exists === true,
        hasPcProject: Boolean(tunnelSaveConflict.pcProject),
        unreadable: tunnelSaveConflict.unreadable ?? null,
      })
    : null;

  const handleToggleMaximize = () => {
    const wc = window.codockElectron?.windowControls;
    if (!wc) return;
    void wc
      .toggleMaximize()
      .then((maximized) => {
        if (isMountedRef.current) setIsMaximized(Boolean(maximized));
      })
      .catch(() => undefined);
  };

  const handleCloseWindow = () => {
    const wc = window.codockElectron?.windowControls;
    if (!wc) return;
    void wc.close().catch(() => undefined);
  };

  const customTitleBar = isElectron ? (
    <div
      className={`codock-titlebar ${titleBarPlatformClass}`}
      role="banner"
      style={{ height: TITLEBAR_HEIGHT, minHeight: TITLEBAR_HEIGHT }}
    >
      <div className="codock-titlebar-left">
        <button
          type="button"
          className="codock-titlebar-brand"
          onClick={() => setScreen('home')}
          title="Codock Studio 홈"
          aria-label="Codock Studio 홈"
        >
          <span className="codock-titlebar-badge">CODOCK</span>
          <span className="codock-titlebar-studio">
            {screen === 'studio' ? `Studio · ${project.meta.name || '새 프로젝트'}` : 'Studio'}
          </span>
        </button>
      </div>

      <div className="codock-titlebar-center">
        {screen === 'studio' ? (
          <button
            type="button"
            className="codock-titlebar-pill"
            onClick={() => setShowSettings(true)}
            title="클릭하여 프로젝트 · 매니페스트 설정 열기"
            aria-label="프로젝트 및 매니페스트 설정 열기"
          >
            <span className="codock-titlebar-pill-dot" />
            <span className="codock-titlebar-pill-name">{project.meta.name || '새 프로젝트'}</span>
            <span className="codock-titlebar-pill-sep">·</span>
            <span className="codock-titlebar-pill-kind">{kindLabel}</span>
          </button>
        ) : (
          <div className="codock-titlebar-pill codock-titlebar-pill--home">
            <span className="codock-titlebar-pill-dot" />
            <span className="codock-titlebar-pill-name">홈 · 새 프로젝트 시작</span>
          </div>
        )}
      </div>

      <div className="codock-titlebar-right">
        {screen === 'studio' && (
          <button
            type="button"
            className="codock-titlebar-cmd"
            onClick={() => {
              setPaletteQuery('');
              setShowPalette(true);
            }}
            title={`커맨드 팔레트 열기 (${getCommandPaletteShortcutTooltip(isMac)})`}
            aria-label={`커맨드 팔레트 열기 (${getCommandPaletteShortcutTooltip(isMac)})`}
          >
            <Command size={11} />
            <span>빠른 실행</span>
            <kbd>{getCommandPaletteShortcutLabel(isMac)}</kbd>
          </button>
        )}
        {showWindowControls && (
          <div className="codock-titlebar-wincontrols" role="group" aria-label="창 제어">
            <button
              type="button"
              className="codock-titlebar-winbtn"
              onClick={handleToggleMaximize}
              title={isMaximized ? TITLEBAR_TOOLTIPS.restore : TITLEBAR_TOOLTIPS.maximize}
              aria-label={isMaximized ? TITLEBAR_TOOLTIPS.restore : TITLEBAR_TOOLTIPS.maximize}
              data-action="maximize"
              data-maximized={isMaximized ? 'true' : 'false'}
            >
              {isMaximized ? (
                <Copy size={TITLEBAR_ICON_SIZE} />
              ) : (
                <Square size={TITLEBAR_ICON_SIZE} />
              )}
            </button>
            <button
              type="button"
              className="codock-titlebar-winbtn codock-titlebar-winbtn--close"
              onClick={handleCloseWindow}
              title={TITLEBAR_TOOLTIPS.close}
              aria-label={TITLEBAR_TOOLTIPS.close}
              data-action="close"
            >
              <X size={TITLEBAR_ICON_SIZE} />
            </button>
          </div>
        )}
      </div>
    </div>
  ) : null;

  const handleMigrateDraftToDrive = useCallback(async () => {
    let draftToSync = migrateAndSanitizeProject(project, INITIAL_PROJECT).project;
    try {
      const readRes = safeReadLocalDraft(window.localStorage, INITIAL_PROJECT);
      if (readRes.project && !readRes.wasCorrupt) {
        draftToSync = migrateAndSanitizeProject(readRes.project, INITIAL_PROJECT).project;
      } else {
        const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<CodockProject>;
          if (parsed && typeof parsed === 'object') {
            draftToSync = migrateAndSanitizeProject(parsed, INITIAL_PROJECT).project;
          }
        }
      }
    } catch {
      // fall back to sanitized in-memory project
    }
    const synced = await handleSyncToDrive(draftToSync);
    if (!synced) return;
    setShowDraftMigrationPrompt(false);
    try {
      window.localStorage.setItem(DRAFT_MIGRATED_KEY, '1');
      window.localStorage.setItem('codock_storage_mode', 'cloud');
    } catch {
      // ignore storage errors
    }
    setStorageMode('cloud');
  }, [handleSyncToDrive, project]);

  const draftMigrationBanner =
    showDraftMigrationPrompt && googleAuth ? (
      <div
        data-testid="codock-draft-migration-prompt"
        style={{
          position: 'fixed',
          bottom: 56,
          right: 12,
          left: 12,
          marginLeft: 'auto',
          zIndex: 1200,
          maxWidth: 'min(380px, calc(100vw - 24px))',
          background: '#111827',
          color: '#f8fafc',
          border: '1px solid #3b82f6',
          borderRadius: 14,
          padding: '14px 16px',
          boxShadow: '0 16px 40px rgba(0,0,0,0.45)',
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>
          로컬 드래프트를 Drive로 옮기시겠어요?
        </div>
        <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.5, marginBottom: 12 }}>
          이 브라우저에 저장된 작업 내용을 Google Drive 앱 전용 공간(appDataFolder)으로 백업합니다.
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button
            type="button"
            data-testid="codock-draft-migrate-dismiss"
            onClick={() => setShowDraftMigrationPrompt(false)}
            style={{
              padding: '7px 12px',
              borderRadius: 8,
              border: '1px solid #334155',
              background: 'transparent',
              color: '#cbd5e1',
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            나중에
          </button>
          <button
            type="button"
            data-testid="codock-draft-migrate-confirm"
            disabled={driveBusy}
            onClick={() => void handleMigrateDraftToDrive()}
            style={{
              padding: '7px 12px',
              borderRadius: 8,
              border: 'none',
              background: '#3b82f6',
              color: '#ffffff',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Drive로 옮기기
          </button>
        </div>
      </div>
    ) : null;

  const onboardingOverlay = showOnboarding ? (
    <PanelErrorBoundary
      panelName="온보딩"
      resetKey={`onboarding-${screen}-${String(showOnboarding)}`}
      asModal
      fallbackActionLabel="닫기"
      onFallbackAction={() => setShowOnboarding(false)}
    >
      <Suspense fallback={<ModalLoadingFallback label="온보딩 안내를 불러오는 중..." onClose={() => setShowOnboarding(false)} />}>
        <OnboardingOverlay
          onComplete={() => {
            setShowOnboarding(false);
            notify('온보딩을 완료했습니다! 즐겁게 앱을 만들어 보세요.');
          }}
          onSkip={() => setShowOnboarding(false)}
          onStepChange={(idx) => {
            if (screen !== 'studio') return;
            if (idx === 0) setMode('visual');
            else if (idx === 1) setMode('blocks');
          }}
        />
      </Suspense>
    </PanelErrorBoundary>
  ) : null;

  useModalA11y(
    draftOverwriteRef,
    () => setPendingDraftOverwrite(null),
    Boolean(pendingDraftOverwrite),
  );
  useModalA11y(paletteDialogRef, () => setShowPalette(false), showPalette);
  useEffect(() => {
    if (showPalette) {
      paletteNavSourceRef.current = 'keyboard';
      setPaletteActiveIndex(0);
      if (paletteListRef.current) {
        paletteListRef.current.scrollTop = 0;
      }
    }
  }, [showPalette, paletteQuery]);
  useEffect(() => {
    if (!showPalette || paletteNavSourceRef.current !== 'keyboard') return;
    const listEl = paletteListRef.current;
    if (!listEl) return;
    const activeEl = listEl.querySelector<HTMLElement>('[aria-selected="true"]');
    syncPaletteScrollToActiveOption(listEl, activeEl);
  }, [showPalette, paletteActiveIndex, paletteQuery, paletteScrollSeq]);
  useModalA11y(shortcutHelpRef, () => setShowShortcutHelp(false), showShortcutHelp);
  useModalA11y(driveConflictRef, () => { if (!driveBusy) setDriveConflict(null); }, Boolean(driveConflict));
  const draftOverwriteBackdropProps = useBackdropDismiss(() => setPendingDraftOverwrite(null), Boolean(pendingDraftOverwrite));
  const paletteBackdropProps = useBackdropDismiss(() => setShowPalette(false), showPalette);
  const driveConflictBackdropProps = useBackdropDismiss(() => { if (!driveBusy) setDriveConflict(null); }, Boolean(driveConflict) && !driveBusy);
  const shortcutHelpBackdropProps = useBackdropDismiss(() => setShowShortcutHelp(false), showShortcutHelp);
  const libraryDeleteBackdropProps = useBackdropDismiss(
    () => setPendingLibraryDelete(null),
    Boolean(pendingLibraryDelete)
  );

  const draftOverwriteModal = pendingDraftOverwrite ? (
    <div
      className="modal-backdrop"
      data-testid="codock-draft-overwrite-modal"
      {...draftOverwriteBackdropProps}
    >
      <div
        ref={draftOverwriteRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="draft-overwrite-title"
        aria-describedby="draft-overwrite-desc"
        className="modal-card"
        style={{ maxWidth: 440, gap: 14 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AlertTriangle size={20} color="#D97706" aria-hidden="true" />
          <h2 id="draft-overwrite-title" style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>
            기존 로컬 드래프트를 덮어쓸까요?
          </h2>
        </div>
        <p id="draft-overwrite-desc" style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55, margin: 0 }}>
          이 브라우저에 저장된 <strong>&apos;{project.meta.name || '새 프로젝트'}&apos;</strong> 로컬 드래프트가
          있습니다. <strong>{pendingDraftOverwrite.label}</strong>을(를) 진행하면 기존 초안을 덮어씁니다.
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="codock-draft-overwrite-cancel"
            onClick={() => setPendingDraftOverwrite(null)}
          >
            취소
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ background: '#EFF6FF', borderColor: '#BFDBFE', color: '#1D4ED8', fontWeight: 700 }}
            onClick={() => {
              setPendingDraftOverwrite(null);
              handleResumeDraft();
            }}
          >
            이어서 작업하기
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            data-testid="codock-draft-overwrite-confirm"
            style={{ background: '#DC2626', borderColor: '#B91C1C' }}
            onClick={() => {
              const action = pendingDraftOverwrite.onConfirm;
              setPendingDraftOverwrite(null);
              action();
            }}
          >
            덮어쓰고 새로 시작
          </button>
        </div>
      </div>
    </div>
  ) : null;

  if (!isElectron && !googleAuth && storageMode !== 'local') {
    return (
      <div className="app-frame" data-testid="codock-web-login-gate">
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            background: 'linear-gradient(135deg, #0b1220 0%, #162238 100%)',
            color: '#f8fafc',
          }}
        >
          <div
            style={{
              maxWidth: 460,
              width: '100%',
              background: '#111827',
              border: '1px solid #263248',
              borderRadius: 20,
              padding: '32px 28px',
              boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                display: 'inline-block',
                padding: '4px 12px',
                borderRadius: 999,
                background: 'rgba(59,130,246,0.16)',
                color: '#93c5fd',
                fontSize: 12,
                fontWeight: 700,
                marginBottom: 14,
              }}
            >
              CODOCK WEB STUDIO
            </div>
            <h1 style={{ fontSize: 24, fontWeight: 800, margin: '0 0 10px' }}>
              Codock 웹 스튜디오 시작하기
            </h1>
            <p style={{ fontSize: 14, lineHeight: 1.6, color: '#94a3b8', margin: '0 0 22px' }}>
              Google 로그인을 하면 일반 드라이브에 보이지 않는 앱 전용 공간(<code>appDataFolder</code>)에 자동 백업됩니다.
              로그인 없이도 이 브라우저에서 바로 편집을 시작할 수 있습니다.
            </p>
            <button
              type="button"
              data-testid="codock-web-login-button"
              disabled={driveBusy}
              aria-busy={driveBusy}
              onClick={() => void handleGoogleLogin()}
              style={{
                width: '100%',
                padding: '13px 18px',
                borderRadius: 12,
                border: 'none',
                background: '#3b82f6',
                color: '#ffffff',
                fontSize: 15,
                fontWeight: 700,
                cursor: 'pointer',
                marginBottom: 10,
              }}
            >
              Google 계정으로 로그인 (appDataFolder 전용)
            </button>
            <button
              type="button"
              data-testid="codock-web-guest-button"
              onClick={() => handleSelectStorageMode('local')}
              style={{
                width: '100%',
                padding: '12px 18px',
                borderRadius: 12,
                border: '1px solid #334155',
                background: 'rgba(148,163,184,0.08)',
                color: '#e2e8f0',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              로그인 없이 시작 (이 브라우저에 자동 저장)
            </button>
          </div>
        </div>
        {autoSaveError && screen === 'studio' && (
          <div
            role="alert"
            data-testid="codock-autosave-error-banner"
            style={{
              position: 'fixed',
              bottom: 48,
              right: 12,
              left: 12,
              marginLeft: 'auto',
              zIndex: 1200,
              maxWidth: 'min(420px, calc(100vw - 24px))',
              background: '#FEF2F2',
              border: '1px solid #FCA5A5',
              color: '#991B1B',
              borderRadius: 12,
              padding: '10px 14px',
              boxShadow: '0 8px 24px rgba(15, 23, 42, 0.14)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 12,
            }}
          >
            <div style={{ fontWeight: 700 }}>{autoSaveError}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="codock-autosave-retry-btn"
                onClick={() => void handleSave()}
              >
                저장 재시도
              </button>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="codock-autosave-clear-backup-btn"
                onClick={() => {
                  { const _s = getLocalStorageSafe(); if (_s) clearLocalDraftStorage(_s); }
                  void handleSave();
                }}
              >
                임시 백업 정리 후 저장
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setAutoSaveError(null)}
              >
                닫기
              </button>
            </div>
          </div>
        )}
        {toast && <div className="toast-bar" role="status" aria-live="polite">{toast}</div>}
      </div>
    );
  }

  if (isElectron && storageMode === null) {
    return (
      <div className="app-frame" data-testid="codock-storage-choice">
        {customTitleBar}
        <div
          style={{
            minHeight: 'calc(100vh - 40px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            background: '#0f172a',
            color: '#f8fafc',
          }}
        >
          <div
            style={{
              maxWidth: 520,
              width: '100%',
              background: '#111827',
              border: '1px solid #263248',
              borderRadius: 20,
              padding: '30px 26px',
            }}
          >
            <h1 style={{ fontSize: 22, fontWeight: 800, margin: '0 0 8px' }}>
              프로젝트 저장 위치를 선택하세요
            </h1>
            <p style={{ fontSize: 13.5, color: '#94a3b8', margin: '0 0 20px', lineHeight: 1.55 }}>
              데스크톱 앱에서는 클라우드 동기화 또는 내 PC 로컬 폴더 중 원하는 저장 방식을 선택할 수 있습니다.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <button
                type="button"
                data-testid="codock-storage-cloud"
                onClick={() => handleSelectStorageMode('cloud')}
                style={{
                  padding: '18px 14px',
                  borderRadius: 14,
                  border: '1px solid #3b82f6',
                  background: 'rgba(59,130,246,0.14)',
                  color: '#f8fafc',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 6 }}>클라우드 (Drive)</div>
                <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.45 }}>
                  Google 로그인 후 숨김 앱 전용 공간(appDataFolder)에 동기화
                </div>
              </button>
              <button
                type="button"
                data-testid="codock-storage-local"
                onClick={() => handleSelectStorageMode('local')}
                style={{
                  padding: '18px 14px',
                  borderRadius: 14,
                  border: '1px solid #334155',
                  background: '#1e293b',
                  color: '#f8fafc',
                  textAlign: 'left',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 6 }}>로컬 저장 (내 PC)</div>
                <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.45 }}>
                  로그인 없이 내 컴퓨터 폴더에 직접 프로젝트 저장
                </div>
              </button>
            </div>
          </div>
        </div>
        {toast && <div className="toast-bar" role="status" aria-live="polite">{toast}</div>}
      </div>
    );
  }

  if (screen === 'home') {
    return (
      <div className="app-frame">
        {isElectron && customTitleBar}
        <HomeScreen
          onCreateProject={handleCreateProject}
          onSelectTemplate={handleSelectTemplate}
          onOpenFolder={() => void handleOpenFolder()}
          localDraft={
            !isElectron && hasLocalDraft
              ? {
                  name: project.meta.name || '새 프로젝트',
                  kindLabel,
                  savedAt: lastAutoSavedAt,
                }
              : null
          }
          onResumeDraft={handleResumeDraft}
          onDiscardDraft={handleDiscardDraft}
          googleAuth={googleAuth}
          driveFiles={driveFiles}
          driveBusy={driveBusy}
          onGoogleLogin={() => void handleGoogleLogin()}
          onGoogleLogout={handleGoogleLogout}
          onRefreshDrive={() => void refreshDriveFiles()}
          onOpenDriveProject={(file) => void handleOpenDriveProject(file)}
          localProjects={localProjects}
          onOpenLocalProject={handleOpenLocalProject}
          onDuplicateLocalProject={handleDuplicateLibraryEntry}
          onDeleteLocalProject={(entry) => setPendingLibraryDelete(entry)}
          onDuplicateCurrentProject={hasLocalDraft ? handleDuplicateCurrentProject : undefined}
          tunnelMode={tunnelEmbed}
          tunnelSyncNotice={tunnelEmbed ? tunnelSyncBanner : null}
        />
        {onboardingOverlay}
        {draftOverwriteModal}
        {pendingLibraryDelete && (
          <div
            className="modal-backdrop"
            data-testid="codock-library-delete-modal"
            {...libraryDeleteBackdropProps}
          >
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="library-delete-title"
              className="modal-card"
              style={{ maxWidth: 420, gap: 14 }}
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="library-delete-title" style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>
                이 사본을 삭제할까요?
              </h2>
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55, margin: 0 }}>
                「내 프로젝트 (로컬 사본)」의 <strong>&apos;{pendingLibraryDelete.name}&apos;</strong> 을(를) 브라우저 저장소에서 삭제합니다.
                작업 중인 드래프트와 Google Drive 파일은 그대로 남습니다.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="codock-library-delete-cancel"
                  onClick={() => setPendingLibraryDelete(null)}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="codock-library-delete-confirm"
                  style={{ background: '#DC2626', borderColor: '#B91C1C' }}
                  onClick={handleConfirmDeleteLocalProject}
                >
                  삭제
                </button>
              </div>
            </div>
          </div>
        )}
        {draftMigrationBanner}
        <SdkStorePanel
          open={sdkStoreOpen}
          onClose={() => setSdkStoreOpen(false)}
          packages={sdkStorePackages}
          status={sdkStoreStatus}
          stale={sdkStoreStale}
          loading={sdkStoreLoading}
          onRefresh={() => void loadSdkStorePackages(true)}
          onSelectPackage={(item) => {
            notify(`${item.name} (${item.id}@${item.version}) · ${item.boundaryLabel}`);
          }}
        />
        <DevicePickerModal />
        {toast && <div className="toast-bar" role="status" aria-live="polite">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="app-frame">
      {isElectron && customTitleBar}
      <div className={`studio-shell studio-shell--layout-${editorLayout}`} data-studio-mode={studioMode} data-editor-layout={editorLayout}>
      {/* Codock v2 W1: Top design bar removed — unified into Left Navigation Rail & Drawer */}


      {/* CDK-R80-03: studio switch notice — non-destructive warning about hidden/incompatible blocks */}
      {studioSwitchNotice && (
        <div
          className="studio-switch-notice"
          role="status"
          aria-live="polite"
          data-testid="codock-studio-switch-notice"
          data-from={studioSwitchNotice.from}
          data-to={studioSwitchNotice.to}
        >
          <AlertTriangle size={16} color="#B45309" aria-hidden="true" />
          <div className="studio-switch-notice-body">
            <strong className="studio-switch-notice-title">
              {getStudioModeDescriptor(studioSwitchNotice.to).label}로 전환했습니다
            </strong>
            <span className="studio-switch-notice-desc">{formatStudioSwitchSummary(studioSwitchNotice)}</span>
          </div>
          <div className="studio-switch-notice-actions">
            <button
              type="button"
              className="btn btn-sm"
              data-testid="codock-studio-switch-revert"
              title={`${getStudioModeDescriptor(studioSwitchNotice.from).label}로 되돌리기`}
              onClick={handleRevertStudioMode}
            >
              {getStudioModeDescriptor(studioSwitchNotice.from).shortLabel} 스튜디오로 되돌리기
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="codock-studio-switch-dismiss"
              onClick={() => setStudioSwitchNotice(null)}
            >
              확인
            </button>
          </div>
        </div>
      )}

      {tunnelEmbed && tunnelDraftConflict && tunnelDraftConflictInfo && (
        <div
          role="alert"
          data-testid="codock-tunnel-draft-conflict-banner"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            background: '#FFFBEB',
            borderBottom: '1px solid #FCD34D',
            color: '#92400E',
            fontSize: 12.5,
            lineHeight: 1.55,
          }}
        >
          <AlertTriangle size={18} color="#D97706" aria-hidden="true" />
          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
            <div style={{ fontWeight: 800 }}>{tunnelDraftConflictInfo.title}</div>
            <div>{tunnelDraftConflictInfo.message}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="codock-tunnel-draft-open-pc"
              title={tunnelDraftConflictInfo.openPcTitle}
              onClick={handleTunnelDraftOpenPc}
            >
              {tunnelDraftConflictInfo.openPcLabel}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid="codock-tunnel-draft-keep-local"
              title={tunnelDraftConflictInfo.keepDraftTitle}
              onClick={handleTunnelDraftKeepLocal}
            >
              {tunnelDraftConflictInfo.keepDraftLabel}
            </button>
          </div>
        </div>
      )}
      {tunnelEmbed && tunnelSaveConflict && tunnelSaveConflictInfo && (
        <div
          role="alert"
          data-testid="codock-tunnel-save-conflict-banner"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            background: '#FEF2F2',
            borderBottom: '1px solid #FCA5A5',
            color: '#991B1B',
            fontSize: 12.5,
            lineHeight: 1.55,
          }}
        >
          <AlertTriangle size={18} color="#DC2626" aria-hidden="true" />
          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
            <div style={{ fontWeight: 800 }}>{tunnelSaveConflictInfo.title}</div>
            <div>{tunnelSaveConflictInfo.message}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="codock-tunnel-conflict-reload-pc"
              title={tunnelSaveConflictInfo.reloadPcTitle}
              onClick={handleTunnelConflictReloadPc}
            >
              {tunnelSaveConflictInfo.reloadPcLabel}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid="codock-tunnel-conflict-overwrite"
              title={tunnelSaveConflictInfo.overwriteTitle}
              onClick={handleTunnelConflictOverwrite}
            >
              {tunnelSaveConflictInfo.overwriteLabel}
            </button>
          </div>
        </div>
      )}
      {tunnelEmbed && !tunnelSaveConflict && tunnelSaveErrorDetail && (
        <div
          role="status"
          data-testid="codock-tunnel-save-error-banner"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            background: '#FFFBEB',
            borderBottom: '1px solid #FCD34D',
            color: '#92400E',
            fontSize: 12.5,
            lineHeight: 1.55,
          }}
        >
          <AlertTriangle size={18} color="#D97706" aria-hidden="true" />
          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
            <div style={{ fontWeight: 800 }}>PC 파일에 저장하지 못했습니다</div>
            <div>{tunnelSaveErrorDetail}</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              data-testid="codock-tunnel-save-error-retry"
              onClick={() => void handleSave()}
            >
              다시 저장
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="codock-tunnel-save-error-dismiss"
              onClick={() => setTunnelSaveErrorDetail(null)}
            >
              닫기
            </button>
          </div>
        </div>
      )}

      <div className="studio-body" data-studio-mode={studioMode} data-editor-layout={editorLayout} data-prototype-preview={prototypePreview ? 'on' : 'off'}>
        <aside
          className="ide-activity-bar codock-left-nav"
          data-testid="codock-left-nav"
          aria-label="IDE 작업 표시줄"
        >
          <div className="ide-activity-group">
            <button
              type="button"
              className="ide-activity-btn"
              onClick={() => setScreen('home')}
              title="홈 화면으로 돌아가기"
              aria-label="홈 화면으로 돌아가기"
            >
              <Home size={18} />
            </button>
            <button
              type="button"
              className={`ide-activity-btn ${leftDrawerOpen ? 'active' : ''}`}
              data-testid="codock-left-drawer-toggle"
              onClick={() => setLeftDrawerOpen((v) => !v)}
              title={leftDrawerOpen ? '좌측 프로젝트·화면 패널 접기' : '좌측 프로젝트·화면 패널 펼치기'}
              aria-label={leftDrawerOpen ? '좌측 프로젝트·화면 패널 접기' : '좌측 프로젝트·화면 패널 펼치기'}
              aria-expanded={leftDrawerOpen}
            >
              {leftDrawerOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
            </button>
            <nav
              className="mode-tabs"
              role="tablist"
              aria-orientation="vertical"
              aria-label="에디터 작업 모드"
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                const order: EditorMode[] = ['visual', 'blocks', 'code', 'split'];
                const idx = order.indexOf(mode);
                let nextIdx = -1;
                if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
                  nextIdx = (idx + 1) % order.length;
                } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                  nextIdx = (idx - 1 + order.length) % order.length;
                } else if (e.key === 'Home') {
                  nextIdx = 0;
                } else if (e.key === 'End') {
                  nextIdx = order.length - 1;
                }
                if (nextIdx !== -1) {
                  e.preventDefault();
                  setMode(order[nextIdx]);
                  e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx]?.focus();
                }
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'visual'}
                tabIndex={mode === 'visual' ? 0 : -1}
                className={`ide-activity-btn mode-tab ${mode === 'visual' ? 'active' : ''}`}
                onClick={() => setMode('visual')}
                title={`1. UI 설계 (${formatModShortcut('1', isMac)})`}
                aria-label="1. UI 설계"
              >
                <Layout size={18} />
                <span className="left-nav-tab-label">UI</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'blocks'}
                tabIndex={mode === 'blocks' ? 0 : -1}
                className={`ide-activity-btn mode-tab ${mode === 'blocks' ? 'active' : ''}`}
                onClick={() => setMode('blocks')}
                title={`2. 블록 코딩 (${formatModShortcut('2', isMac)})`}
                aria-label="2. 블록 코딩"
              >
                <Blocks size={18} />
                <span className="left-nav-tab-label">블록</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'code'}
                tabIndex={mode === 'code' ? 0 : -1}
                className={`ide-activity-btn mode-tab ${mode === 'code' ? 'active' : ''}`}
                onClick={() => setMode('code')}
                title={`3. TS 코드 (${formatModShortcut('3', isMac)})`}
                aria-label="3. TS 코드"
              >
                <Code2 size={18} />
                <span className="left-nav-tab-label">코드</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'split'}
                tabIndex={mode === 'split' ? 0 : -1}
                className={`ide-activity-btn mode-tab ${mode === 'split' ? 'active' : ''}`}
                onClick={() => setMode('split')}
                title={`분할 뷰 (${formatModShortcut('4', isMac)})`}
                aria-label="분할 뷰"
              >
                <Columns2 size={18} />
                <span className="left-nav-tab-label">분할</span>
              </button>
            </nav>
            <button
              type="button"
              className={`ide-activity-btn ${assetDrawerOpen ? 'active' : ''}`}
              data-testid="codock-activity-assets"
              onClick={openAssetStudio}
              title="에셋 스튜디오 (이미지 / 효과음 / 프리셋)"
              aria-label="에셋 스튜디오 (이미지 / 효과음 / 프리셋)"
            >
              <ImageIcon size={18} />
            </button>
            <button
              type="button"
              className={`ide-activity-btn ${sdkStoreOpen ? 'active' : ''}`}
              data-testid="codock-left-nav-sdk-store"
              onClick={() => setSdkStoreOpen(true)}
              title="SDK 스토어 (언어 SDK · 확장 SDK)"
              aria-label="SDK 스토어"
            >
              <Package size={18} />
            </button>
          </div>
          <div className="ide-activity-group">
            <button
              type="button"
              className="ide-activity-btn"
              onClick={() => void handleRunPopup()}
              title="새 팝업 창으로 앱 실행"
              aria-label="새 팝업 창으로 앱 실행"
            >
              <Play size={18} />
            </button>
            <button
              type="button"
              className="ide-activity-btn"
              data-saved={justSaved ? 'true' : 'false'}
              onClick={() => void handleSave()}
              title={justSaved ? `저장됨 (${formatModShortcut('S', isMac)})` : `저장 (${formatModShortcut('S', isMac)})`}
              aria-label="저장 (Ctrl+S)"
            >
              {justSaved ? <CheckCircle2 size={18} color="#16a34a" /> : <Save size={18} />}
            </button>
            <button
              type="button"
              className="ide-activity-btn"
              onClick={() => {
                setPaletteQuery('');
                setShowPalette(true);
              }}
              title={`커맨드 팔레트 (${getCommandPaletteShortcutTooltip(isMac)})`}
              aria-label="커맨드 팔레트 (⌘K)"
            >
              <Command size={18} />
            </button>
            <button
              type="button"
              className={`ide-activity-btn ${aiDockOpen ? 'active' : ''}`}
              onClick={() => setAiDockOpen((v) => !v)}
              title={`AI · MCP 패널 토글 (${formatModShortcut('B', isMac)})`}
              aria-label="AI · MCP 패널 토글 (⌘B)"
              aria-expanded={aiDockOpen}
            >
              {aiDockOpen ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
            </button>
            <button
              type="button"
              className="ide-activity-btn"
              onClick={openExportModal}
              title="Export / BDM 패키징"
              aria-label="Export / BDM 패키징"
            >
              <Download size={18} />
            </button>
            <button
              type="button"
              className="ide-activity-btn"
              onClick={() => setShowSettings(true)}
              title="Bo-dock 매니페스트 설정"
              aria-label="Bo-dock 매니페스트 설정"
            >
              <Settings size={18} />
            </button>
          </div>
        </aside>

        {leftDrawerOpen && (
          <aside
            className="codock-left-drawer"
            data-testid="codock-left-drawer"
            aria-label="프로젝트 · 화면 · 스튜디오 내비게이션"
          >
            <div className="brand-group codock-left-brand">
              <div className="brand-logo">
                <span className="brand-badge">CODOCK</span>
                <span
                  className="brand-kind-badge"
                  title={kindLabel}
                  style={{
                    fontSize: 10.5,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: '#EFF6FF',
                    border: '1px solid #BFDBFE',
                    color: '#1D4ED8',
                    fontWeight: 800,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {kindLabel}
                </span>
              </div>
              <input
                id="codock-project-name"
                name="projectName"
                type="text"
                className="project-name-input"
                value={project.meta.name}
                onChange={(e) => {
                  const nextName = e.target.value;
                  setProject((p) => {
                    const next = {
                      ...p,
                      meta: {
                        ...p.meta,
                        name: nextName,
                      },
                    };
                    latestProjectRef.current = next;
                    return next;
                  });
                }}
                title="프로젝트 이름"
                aria-label="프로젝트 이름"
              />
            </div>

            <div className="codock-left-status-section">
              {googleAuth ? (
                <div className="codock-left-drive-row">
                  <span
                    data-testid="codock-storage-status-badge"
                    className={`drive-status-pill ${
                      driveSyncStatus === 'synced'
                        ? 'synced'
                        : driveSyncStatus === 'error'
                        ? 'error'
                        : ''
                    }`}
                    title={`${googleAuth.email} · ${syncStatusLabel}`}
                  >
                    <Cloud size={12} />
                    <span>{googleAuth.email}</span>
                    <span style={{ opacity: 0.75 }}>· {syncStatusLabel}</span>
                  </span>
                  <div className="codock-left-btn-row">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={driveBusy}
                      onClick={() => void handleSyncToDrive()}
                      aria-busy={driveBusy}
                      title={driveBusy ? 'Google Drive 동기화 중...' : 'Google Drive (appDataFolder)에 현재 프로젝트 저장'}
                      aria-label="Google Drive에 현재 프로젝트 저장"
                    >
                      <CloudUpload size={13} /> 동기화
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={handleGoogleLogout}
                      title="Google 로그아웃"
                      aria-label="Google 로그아웃"
                    >
                      <LogOut size={12} />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="codock-left-drive-row">
                  <span
                    data-testid="codock-storage-status-badge"
                    className="drive-status-pill"
                    title={
                      isElectron
                        ? '로컬 PC 저장 모드'
                        : tunnelEmbed
                          ? '내 PC 터널 세션 · 이 브라우저에 자동 저장됨'
                          : `이 브라우저의 로컬 저장소에 자동 저장됨 (${autoSaveStatusLabel})`
                    }
                  >
                    <span>{isElectron ? '로컬(PC)' : tunnelEmbed ? '내 PC 터널' : '로컬(브라우저)'}</span>
                    {!isElectron && (
                      <span
                        data-testid="codock-autosave-status"
                        style={{ opacity: 0.8, fontWeight: 600 }}
                      >
                        · {autoSaveStatusLabel}
                      </span>
                    )}
                  </span>
                  {tunnelEmbed && (
                    <span
                      data-testid="codock-tunnel-project-status"
                      data-status={tunnelSyncStatus}
                      className={`drive-status-pill ${tunnelSyncBadge.tone === 'success' ? 'synced' : tunnelSyncBadge.tone === 'error' ? 'error' : ''}`}
                      title={tunnelSyncBadge.title}
                      aria-live="polite"
                    >
                      <span>PC 파일</span>
                      <span style={{ opacity: 0.8, fontWeight: 600 }}>· {tunnelSyncBadge.label}</span>
                    </span>
                  )}
                  {!tunnelEmbed && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ background: '#EFF6FF', borderColor: '#BFDBFE', color: '#1D4ED8' }}
                      disabled={driveBusy}
                      aria-busy={driveBusy}
                      onClick={() => void handleGoogleLogin()}
                      title={driveBusy ? 'Google Drive 로그인 중...' : 'Google Drive 로그인'}
                      aria-label="Google Drive 로그인"
                    >
                      <Cloud size={13} /> Drive 로그인
                    </button>
                  )}
                </div>
              )}
            </div>

            <ScreenManagerPanel
              surfaces={normalizedSurfaces}
              activeSurfaceId={activeSurfaceId}
              widgetEnabled={Boolean(project.meta.widgetEnabled)}
              onSelectSurface={(sid) => setActiveSurfaceId(sid)}
              onAddScreen={handleAddScreen}
              onRenameScreen={handleRenameScreen}
              onDuplicateScreen={handleDuplicateScreen}
              onDeleteScreen={handleDeleteScreen}
            />

            <div className="codock-left-studio-section">
              <StudioModeBar
                studioMode={studioMode}
                onStudioModeChange={handleStudioModeChange}
                editorLayout={editorLayout}
                onEditorLayoutChange={(next) => setStudioPrefs((prev) => ({ ...prev, editorLayout: next }))}
                prototypePreview={prototypePreview}
                onPrototypePreviewChange={(next) => setStudioPrefs((prev) => ({ ...prev, prototypePreview: next }))}
                onOpenLibraryBlockify={() => setLibraryBlockifyOpen(true)}
              />
            </div>

            <div className="codock-left-actions-grid">
              <button
                type="button"
                className="btn btn-cyan btn-sm"
                onClick={() => void handleRunPopup()}
                title="새 팝업 창으로 앱 실행"
              >
                <Play size={13} /> 실행
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={openExportModal}
                title="Export / BDM 패키징"
              >
                <Download size={13} /> Export
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleOpenFolder()}
                title="폴더 열기"
                aria-label="폴더 열기"
              >
                <FolderOpen size={13} /> 폴더
              </button>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="codock-duplicate-project-btn"
                onClick={handleDuplicateCurrentProject}
                title="현재 프로젝트의 사본을 만들어 「내 프로젝트 (로컬 사본)」에 보관"
                aria-label="프로젝트 사본 만들기"
              >
                <Copy size={13} /> 사본
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSdkStoreOpen(true)}
                title="SDK 스토어 열기"
              >
                <Package size={13} /> SDK 스토어
              </button>
              <button
                type="button"
                className={`btn btn-sm ${aiDockOpen ? 'btn-cyan' : ''}`}
                onClick={() => setAiDockOpen((v) => !v)}
                title="MCP + Cloudflare 터널 / 임베드 Antigravity CLI"
                aria-label="AI · MCP 패널 토글"
                aria-expanded={aiDockOpen}
              >
                <Terminal size={13} /> AI · MCP
              </button>
            </div>
          </aside>
        )}

        {/* CDK-R80-02: Figma layout — left pane (레이어 트리). The real Craft layer/palette panel
            is portaled here while the canvas is mounted; other modes fall back to a layer list. */}
        {isFigmaLayout && (
          <aside
            className="figma-pane figma-pane--layers"
            id="codock-figma-layers-pane"
            role="region"
            aria-labelledby="codock-figma-layers-title"
            aria-keyshortcuts="F6"
            data-testid="codock-figma-layers-pane"
            tabIndex={-1}
            ref={figmaLayersPaneRef}
          >
            <div className="figma-pane-header">
              <h2 id="codock-figma-layers-title" className="figma-pane-title">
                <Layers size={14} aria-hidden="true" /> 레이어 트리
              </h2>
              {/* CDK-R87-P3-5: a bare <span> ignores aria-label on its generic role, so screen readers
                  only heard the number. role="status" exposes the name, and the visible count is
                  aria-hidden to avoid the label being read twice ("레이어 3개 3"). */}
              <span
                className="figma-pane-count"
                role="status"
                aria-label={`레이어 ${compIds.length}개`}
              >
                <span aria-hidden="true">{compIds.length}</span>
              </span>
            </div>
            <p className="figma-pane-desc">레이어를 클릭해 선택하고, 탭에서 팔레트·에셋을 열 수 있습니다.</p>
            <div
              className="figma-portal-slot figma-portal-slot--layers"
              ref={setFigmaLeftPortalTarget}
              data-testid="codock-figma-layers-slot"
            />
            {!(mode === 'visual' && !prototypePreview) && (
              <FigmaLayerList
                entries={compIds}
                activeCompId={figmaSelectedCompId}
                onPick={handlePickFigmaLayer}
              />
            )}
          </aside>
        )}

        <main
          className={`studio-main${isFigmaLayout ? ' studio-main--figma-canvas' : ''}`}
          aria-label={isFigmaLayout ? '자유 캔버스' : undefined}
          aria-keyshortcuts={isFigmaLayout ? 'F6' : undefined}
          data-testid={isFigmaLayout ? 'codock-figma-canvas-pane' : undefined}
          tabIndex={isFigmaLayout ? -1 : undefined}
          ref={figmaCanvasPaneRef}
        >
          <div className="workspace-pane">
            {isFigmaLayout && prototypePreview ? (
              <div
                className="figma-prototype-stage"
                role="region"
                aria-label="프로토타입 미리보기"
                data-testid="codock-figma-prototype-stage"
              >
                <div className="figma-prototype-bar">
                  <span className="figma-prototype-badge">프로토타입 미리보기</span>
                  <span className="figma-prototype-note">
                    디자인 표면을 미리보기 모드로 전환했습니다. 편집을 계속하려면 종료하세요.
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="codock-prototype-preview-exit"
                    onClick={() => setStudioPrefs((prev) => ({ ...prev, prototypePreview: false }))}
                  >
                    편집으로 돌아가기
                  </button>
                </div>
                <Suspense fallback={<PanelLoadingFallback label="프로토타입 미리보기를 불러오는 중..." />}>
                  <PreviewPane
                    key={projectSessionId}
                    docked
                    project={project}
                    activeSurfaceId={activeSurfaceId}
                    restartSignal={previewRestartSignal}
                    stopSignal={previewStopSignal}
                  />
                </Suspense>
              </div>
            ) : (
            <Suspense fallback={<PanelLoadingFallback label="작업 공간을 불러오는 중..." />}>
            {mode === 'visual' && (
              <PanelErrorBoundary
                panelName="디자인 캔버스"
                resetKey={projectSessionId}
                fallbackActionLabel="코드 탭으로 이동"
                onFallbackAction={() => setMode('code')}
              >
                <CraftCanvas
                  key={projectSessionId}
                  projectId={project.meta.id}
                  uiJson={activeSurface.uiJson}
                  widgetUiJson={normalizedSurfaces.widget?.uiJson ?? project.widgetUiJson}
                  activeSurfaceId={activeSurfaceId}
                  onSurfaceChange={setActiveSurfaceId}
                  availableScreens={availableScreens}
                  projectKind={project.meta.projectKind || 'electron-app'}
                  assets={project.assets || []}
                  onChangeAssets={handleChangeAssets}
                  onNotify={notify}
                  requestedLeftTab={requestedCraftLeftTab}
                  onLeftTabRequestHandled={handleLeftTabRequestHandled}
                  onChangeUiJson={handleChangeActiveUiJson}
                  onChangeWidgetUiJson={handleChangeWidgetUiJson}
                  onJumpToCode={handleJumpToCode}
                  leftPanelPortalTarget={isFigmaLayout ? figmaLeftPortalTarget : null}
                  inspectorPortalTarget={isFigmaLayout ? figmaInspectorPortalTarget : null}
                  externalSelectCompId={isFigmaLayout ? figmaSelectedCompId : null}
                />
              </PanelErrorBoundary>
            )}

            <div
              data-testid="codock-blockly-pane"
              style={{
                display: mode === 'blocks' ? 'flex' : 'none',
                flex: 1,
                minWidth: 0,
                minHeight: 0,
                width: '100%',
                height: '100%',
              }}
              aria-hidden={mode !== 'blocks'}
            >
              {hasMountedBlocks && mode !== 'split' && (
                <PanelErrorBoundary
                  panelName="블록 에디터"
                  resetKey={projectSessionId}
                  fallbackActionLabel="코드 탭으로 이동"
                  onFallbackAction={() => setMode('code')}
                >
                  <BlocklyWorkspace
                    key={projectSessionId}
                    projectSessionId={projectSessionId}
                    activeSessionIdRef={activeProjectSessionIdRef}
                    projectKind={project.meta.projectKind || 'electron-app'}
                    blocksXml={project.blocksXml}
                    compIds={compIds}
                    tsDivergedFromBlocks={tsDivergedFromBlocks}
                    onSyncFromBlocks={handleSyncFromBlocks}
                    sdkExtensions={project.sdkExtensions ?? []}
                    studioMode={studioMode}
                    devicePermissionBadges={devicePermissionBadges}
                    onAddSdkExtension={handleAddSdkExtension}
                    onRemoveSdkExtension={handleRemoveSdkExtension}
                  />
                </PanelErrorBoundary>
              )}
            </div>

            {hasMountedCode && mode !== 'split' && (
              <div
                className="workspace-code-host"
                style={{
                  display: mode === 'code' ? 'flex' : 'none',
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  width: '100%',
                  height: '100%',
                }}
                aria-hidden={mode !== 'code'}
              >
                <PanelErrorBoundary
                  panelName="코드 에디터"
                  resetKey={projectSessionId}
                  fallbackActionLabel="디자인 탭으로 이동"
                  onFallbackAction={() => setMode('visual')}
                >
                  <CodeEditor
                    isActive={mode === 'code'}
                    projectId={project.meta.id}
                    projectSessionId={projectSessionId}
                    projectKind={project.meta.projectKind || 'electron-app'}
                    projectName={project.meta.name}
                    tsCode={project.tsCode}
                    dartCode={project.dartCode}
                    uiJson={project.uiJson}
                    customHtml={project.customHtml}
                    customCss={project.customCss}
                    compIds={compIds}
                    onChangeTs={handleChangeTs}
                    onChangeDart={handleChangeDart}
                    onChangeUiJson={handleChangeActiveUiJson}
                    onChangeHtml={handleChangeHtml}
                    onChangeCss={handleChangeCss}
                  />
                </PanelErrorBoundary>
              </div>
            )}

            {mode === 'split' && (
              <div className="split-grid split-grid--docked" data-testid="codock-split-docked">
                <div className="split-pane">
                  <PanelErrorBoundary
                    panelName="디자인"
                    resetKey={projectSessionId}
                    fallbackActionLabel="코드 탭으로 이동"
                    onFallbackAction={() => setMode('code')}
                  >
                    <CraftCanvas
                      key={projectSessionId}
                      projectId={project.meta.id}
                      compact
                      uiJson={activeSurface.uiJson}
                      widgetUiJson={normalizedSurfaces.widget?.uiJson ?? project.widgetUiJson}
                      activeSurfaceId={activeSurfaceId}
                      onSurfaceChange={setActiveSurfaceId}
                      availableScreens={availableScreens}
                      projectKind={project.meta.projectKind || 'electron-app'}
                      assets={project.assets || []}
                      onChangeAssets={handleChangeAssets}
                      onNotify={notify}
                      onChangeUiJson={handleChangeActiveUiJson}
                      onChangeWidgetUiJson={handleChangeWidgetUiJson}
                      onJumpToCode={handleJumpToCode}
                    />
                  </PanelErrorBoundary>
                </div>
                <div className="split-pane" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  <div
                    role="tablist"
                    aria-label="분할 뷰 로직 패널 선택"
                    data-testid="codock-split-logic-tabs"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '6px 8px',
                      borderBottom: '1px solid var(--border)',
                      background: 'var(--bg-surface)',
                      flexShrink: 0,
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      data-testid="codock-split-tab-blocks"
                      aria-selected={splitLogicPane === 'blocks'}
                      tabIndex={splitLogicPane === 'blocks' ? 0 : -1}
                      className={`mode-tab ${splitLogicPane === 'blocks' ? 'active' : ''}`}
                      onClick={() => setSplitLogicPane('blocks')}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'End') {
                          e.preventDefault();
                          setSplitLogicPane('code');
                          e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-testid="codock-split-tab-code"]')?.focus();
                        } else if (e.key === 'Home') {
                          e.preventDefault();
                          setSplitLogicPane('blocks');
                        }
                      }}
                      style={{ padding: '4px 10px', fontSize: 12 }}
                    >
                      <Blocks size={13} /> 블록 코딩
                    </button>
                    <button
                      type="button"
                      role="tab"
                      data-testid="codock-split-tab-code"
                      aria-selected={splitLogicPane === 'code'}
                      tabIndex={splitLogicPane === 'code' ? 0 : -1}
                      className={`mode-tab ${splitLogicPane === 'code' ? 'active' : ''}`}
                      onClick={() => setSplitLogicPane('code')}
                      onKeyDown={(e) => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home') {
                          e.preventDefault();
                          setSplitLogicPane('blocks');
                          e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-testid="codock-split-tab-blocks"]')?.focus();
                        } else if (e.key === 'End') {
                          e.preventDefault();
                          setSplitLogicPane('code');
                        }
                      }}
                      style={{ padding: '4px 10px', fontSize: 12 }}
                    >
                      <Code2 size={13} /> TS 코드
                    </button>
                  </div>
                  <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
                    {splitLogicPane === 'blocks' ? (
                      <PanelErrorBoundary
                        panelName="블록 에디터"
                        resetKey={`${projectSessionId}-blocks`}
                        fallbackActionLabel="TS 코드로 전환"
                        onFallbackAction={() => setSplitLogicPane('code')}
                      >
                        <BlocklyWorkspace
                          key={`split-${projectSessionId}`}
                          projectSessionId={projectSessionId}
                          activeSessionIdRef={activeProjectSessionIdRef}
                          projectKind={project.meta.projectKind || 'electron-app'}
                          blocksXml={project.blocksXml}
                          compIds={compIds}
                          tsDivergedFromBlocks={tsDivergedFromBlocks}
                          onSyncFromBlocks={handleSyncFromBlocks}
                          sdkExtensions={project.sdkExtensions ?? []}
                          studioMode={studioMode}
                          devicePermissionBadges={devicePermissionBadges}
                          onAddSdkExtension={handleAddSdkExtension}
                          onRemoveSdkExtension={handleRemoveSdkExtension}
                        />
                      </PanelErrorBoundary>
                    ) : (
                      <PanelErrorBoundary
                        panelName="코드"
                        resetKey={`${projectSessionId}-code`}
                        fallbackActionLabel="블록 코딩으로 전환"
                        onFallbackAction={() => setSplitLogicPane('blocks')}
                      >
                        <CodeEditor
                          isActive={mode === 'split' && splitLogicPane === 'code'}
                          projectId={project.meta.id}
                          projectSessionId={projectSessionId}
                          projectKind={project.meta.projectKind || 'electron-app'}
                          projectName={project.meta.name}
                          tsCode={project.tsCode}
                          dartCode={project.dartCode}
                          uiJson={project.uiJson}
                          customHtml={project.customHtml}
                          customCss={project.customCss}
                          compIds={compIds}
                          onChangeTs={handleChangeTs}
                          onChangeDart={handleChangeDart}
                          onChangeUiJson={handleChangeActiveUiJson}
                          onChangeHtml={handleChangeHtml}
                          onChangeCss={handleChangeCss}
                        />
                      </PanelErrorBoundary>
                    )}
                  </div>
                </div>
                <div className="split-pane split-pane--preview" style={{ borderRight: 'none' }}>
                  <PanelErrorBoundary panelName="미리보기" resetKey={projectSessionId}>
                    <Suspense fallback={<PanelLoadingFallback label="미리보기를 불러오는 중..." />}>
                      <PreviewPane
                        key={projectSessionId}
                        docked
                        project={project}
                        activeSurfaceId={activeSurfaceId}
                        restartSignal={previewRestartSignal}
                        stopSignal={previewStopSignal}
                      />
                    </Suspense>
                  </PanelErrorBoundary>
                </div>
              </div>
            )}
            </Suspense>
            )}
          </div>
        </main>

        {/* CDK-R80-02: Figma layout — right pane (Auto Layout + portaled 속성 인스펙터). */}
        {isFigmaLayout && (
          <aside
            className="figma-pane figma-pane--inspector"
            id="codock-figma-inspector-pane"
            role="region"
            aria-labelledby="codock-figma-inspector-title"
            aria-keyshortcuts="F6"
            data-testid="codock-figma-inspector-pane"
            tabIndex={-1}
            ref={figmaInspectorPaneRef}
          >
            <div className="figma-pane-header">
              <h2 id="codock-figma-inspector-title" className="figma-pane-title">
                <SlidersHorizontal size={14} aria-hidden="true" /> Auto Layout · 속성 인스펙터
              </h2>
            </div>
            <div className="figma-inspector-scroll">
              <FigmaAutoLayoutPanel uiJson={project.uiJson} onChangeUiJson={handleChangeUiJson} />
              <div
                className="figma-portal-slot figma-portal-slot--inspector"
                ref={setFigmaInspectorPortalTarget}
                data-testid="codock-figma-inspector-slot"
              />
              {!(mode === 'visual' && !prototypePreview) && (
                <p className="figma-pane-empty" data-testid="codock-figma-inspector-empty">
                  UI 설계 모드에서 캔버스 요소를 선택하면 속성 인스펙터가 여기에 표시됩니다.
                </p>
              )}
            </div>
          </aside>
        )}

        {assetDrawerOpen && mode !== 'visual' && (
          <aside className="ai-dock asset-dock" data-testid="codock-asset-drawer">
            <div className="ai-dock-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 12.5 }}>
                <ImageIcon size={14} /> 에셋 스튜디오
              </span>
              <button
                type="button"
                className="fb-icon-btn"
                onClick={() => setAssetDrawerOpen(false)}
                title="에셋 패널 닫기"
                aria-label="에셋 패널 닫기"
              >
                <X size={13} />
              </button>
            </div>
            <div className="dock-content">
              <PanelErrorBoundary
                panelName="에셋 스튜디오"
                resetKey={projectSessionId}
                fallbackActionLabel="닫기"
                onFallbackAction={() => setAssetDrawerOpen(false)}
              >
                <Suspense fallback={<PanelLoadingFallback label="에셋 스튜디오를 불러오는 중..." />}>
                  <AssetStudioPanel
                    projectId={project.meta.id}
                    assets={project.assets || []}
                    onChangeAssets={handleChangeAssets}
                    onNotify={notify}
                    compact
                  />
                </Suspense>
              </PanelErrorBoundary>
            </div>
          </aside>
        )}

        {aiDockOpen && (
          <aside className="ai-dock">
            <div
              className="ai-dock-tabs"
              role="tablist"
              aria-label="AI 연동 도구 탭"
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                const order: Array<'mcp' | 'antigravity'> = ['mcp', 'antigravity'];
                const idx = order.indexOf(aiTab);
                let nextIdx = -1;
                if (e.key === 'ArrowRight') {
                  nextIdx = (idx + 1) % order.length;
                } else if (e.key === 'ArrowLeft') {
                  nextIdx = (idx - 1 + order.length) % order.length;
                } else if (e.key === 'Home') {
                  nextIdx = 0;
                } else if (e.key === 'End') {
                  nextIdx = order.length - 1;
                }
                if (nextIdx !== -1) {
                  e.preventDefault();
                  setAiTab(order[nextIdx]);
                  e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx]?.focus();
                }
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={aiTab === 'mcp'}
                tabIndex={aiTab === 'mcp' ? 0 : -1}
                className={`ai-dock-tab ${aiTab === 'mcp' ? 'active' : ''}`}
                onClick={() => setAiTab('mcp')}
                aria-label="MCP + 클라우드플레어 탭"
              >
                <Radio size={14} /> MCP + 클플
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={aiTab === 'antigravity'}
                tabIndex={aiTab === 'antigravity' ? 0 : -1}
                className={`ai-dock-tab ${aiTab === 'antigravity' ? 'active' : ''}`}
                onClick={() => setAiTab('antigravity')}
                aria-label="Antigravity CLI 탭"
              >
                <Terminal size={14} /> Antigravity CLI
              </button>
              <button
                type="button"
                className="btn btn-sm ai-dock-close-btn"
                onClick={() => setAiDockOpen(false)}
                title="AI 도크 닫기"
                aria-label="AI 도크 닫기"
                style={{ marginLeft: 'auto', flexShrink: 0 }}
              >
                <X size={13} />
              </button>
            </div>

            <PanelErrorBoundary
              panelName={aiTab === 'mcp' ? 'MCP + 클플' : 'Antigravity CLI'}
              resetKey={`${projectSessionId}-${aiTab}`}
              fallbackActionLabel="도크 닫기"
              onFallbackAction={() => setAiDockOpen(false)}
            >
              <Suspense fallback={<PanelLoadingFallback label={aiTab === 'mcp' ? 'MCP 패널을 불러오는 중...' : 'Antigravity CLI를 불러오는 중...'} />}>
                {aiTab === 'mcp' ? (
                  <McpPanel
                    project={project}
                    workspaceDir={project.workspaceDir || ''}
                    onNotify={notify}
                  />
                ) : (
                  <AntigravityPanel workspaceDir={project.workspaceDir || ''} onNotify={notify} sdkExtensions={project.sdkExtensions ?? []} />
                )}
              </Suspense>
            </PanelErrorBoundary>
          </aside>
        )}
      </div>

      {libraryBlockifyOpen && (
        <LibraryBlockifyPanel
          open={libraryBlockifyOpen}
          studioMode={studioMode}
          onClose={() => setLibraryBlockifyOpen(false)}
        />
      )}

      {showSettings && (
        <PanelErrorBoundary
          panelName="프로젝트 설정"
          resetKey={`settings-${projectSessionId}`}
          asModal
          fallbackActionLabel="닫기"
          onFallbackAction={() => setShowSettings(false)}
        >
          <Suspense fallback={<ModalLoadingFallback label="프로젝트 설정을 불러오는 중..." onClose={() => setShowSettings(false)} />}>
            <ProjectSettingsModal
              meta={project.meta}
              onChange={(meta) => setProject((p) => ({ ...p, meta }))}
              onClose={() => setShowSettings(false)}
            />
          </Suspense>
        </PanelErrorBoundary>
      )}

      {showExport && (
        <PanelErrorBoundary
          panelName="내보내기"
          resetKey={`export-${projectSessionId}`}
          asModal
          fallbackActionLabel="닫기"
          onFallbackAction={() => setShowExport(false)}
        >
          <Suspense fallback={<ModalLoadingFallback label="내보내기 창을 불러오는 중..." onClose={() => setShowExport(false)} />}>
            <ExportModal
              project={project}
              onClose={() => setShowExport(false)}
              onNotify={notify}
              isSignedIn={Boolean(googleAuth)}
              onRequireLogin={() => void handleGoogleLogin()}
              studioMode={studioMode}
            />
          </Suspense>
        </PanelErrorBoundary>
      )}

      {showPalette && (() => {
        const filteredPaletteCommands = [
          { label: 'UI 설계 모드로 전환', shortcut: formatModShortcut('1', isMac), run: () => setMode('visual') },
          { label: '블록 코딩 모드로 전환', shortcut: formatModShortcut('2', isMac), run: () => setMode('blocks') },
          { label: '코드 에디터(Monaco)로 전환', shortcut: formatModShortcut('3', isMac), run: () => setMode('code') },
          { label: 'UI + 블록 코딩 + 도킹 프리뷰 분할 뷰', shortcut: formatModShortcut('4', isMac), run: () => { setSplitLogicPane('blocks'); setMode('split'); } },
          { label: 'UI + 직접 코드 + 도킹 프리뷰 분할 뷰', shortcut: '', run: () => { setSplitLogicPane('code'); setMode('split'); } },
          { label: '에셋 스튜디오 열기 (이미지/효과음/프리셋)', shortcut: '', run: () => openAssetStudio() },
          { label: '도킹 프리뷰 다시 시작', shortcut: 'F5', run: () => { setMode('split'); setPreviewRestartSignal((n) => n + 1); } },
          { label: '도킹 프리뷰 정지', shortcut: isMac ? '⇧F5' : 'Shift+F5', run: () => { setMode('split'); setPreviewStopSignal((n) => n + 1); } },
          { label: `스튜디오 모드 전환 (Web ↔ Flutter) — 현재: ${getStudioModeDescriptor(studioMode).shortLabel}`, shortcut: '', run: () => handleStudioModeChange(toggleStudioMode(studioMode)) },
          { label: `에디터 레이아웃 전환 (클래식 ↔ Figma) — 현재: ${editorLayout === 'figma' ? 'Figma' : '클래식'}`, shortcut: '', run: () => setStudioPrefs((prev) => ({ ...prev, editorLayout: toggleEditorLayout(prev.editorLayout) })) },
          { label: '라이브러리 → 블록 (즉석 블록화)', shortcut: '', run: () => setLibraryBlockifyOpen(true) },
          { label: '프로젝트 저장', shortcut: formatModShortcut('S', isMac), run: () => void handleSave() },
          { label: 'Google Drive에 동기화', shortcut: '', run: () => void handleSyncToDrive() },
          { label: '앱 실행 (라이브 팝업)', shortcut: formatModShortcut('R', isMac), run: () => void handleRunPopup() },
          { label: '5종 타겟 Export 열기 (.BDM / 앱 / 웹)', shortcut: formatModShortcut('E', isMac), run: openExportModal },
          { label: '프로젝트 · 매니페스트 설정', shortcut: formatModShortcut(',', isMac), run: () => setShowSettings(true) },
          { label: 'AI · MCP / Antigravity 패널 토글', shortcut: formatModShortcut('B', isMac), run: () => setAiDockOpen((v) => !v) },
          { label: '첫 실행 온보딩 가이드 다시 보기', shortcut: '', run: () => setShowOnboarding(true) },
          { label: '홈 화면으로 이동', shortcut: '', run: () => setScreen('home') },
        ].filter((cmd) =>
          cmd.label.toLowerCase().includes(paletteQuery.trim().toLowerCase())
        );
        const clampedActiveIdx =
          filteredPaletteCommands.length > 0
            ? Math.min(paletteActiveIndex, filteredPaletteCommands.length - 1)
            : -1;
        const activeOptionId =
          clampedActiveIdx >= 0 ? `ide-palette-opt-${clampedActiveIdx}` : undefined;

        return (
          <div className="ide-palette-backdrop" {...paletteBackdropProps}>
            <div
              ref={paletteDialogRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-label="명령 팔레트"
              className="ide-palette-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="ide-palette-input-row">
                <Search size={15} color="#64748B" aria-hidden="true" />
                <input
                  id="ide-palette-search"
                  name="paletteSearch"
                  autoFocus
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="ide-palette-listbox"
                  aria-autocomplete="list"
                  aria-activedescendant={activeOptionId}
                  aria-label="명령 검색"
                  className="ide-palette-input"
                  placeholder="명령 검색... (예: 저장, 실행, Export, Drive, 코드, 블록, 설정)"
                  value={paletteQuery}
                  onChange={(e) => setPaletteQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (isEscapeKey(e.nativeEvent)) {
                      setShowPalette(false);
                      return;
                    }
                    if (filteredPaletteCommands.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      paletteNavSourceRef.current = 'keyboard';
                      setPaletteActiveIndex((idx) => (idx + 1) % filteredPaletteCommands.length);
                      setPaletteScrollSeq((n) => n + 1);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      paletteNavSourceRef.current = 'keyboard';
                      setPaletteActiveIndex((idx) => (idx - 1 + filteredPaletteCommands.length) % filteredPaletteCommands.length);
                      setPaletteScrollSeq((n) => n + 1);
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      paletteNavSourceRef.current = 'keyboard';
                      setPaletteActiveIndex(0);
                      setPaletteScrollSeq((n) => n + 1);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      paletteNavSourceRef.current = 'keyboard';
                      setPaletteActiveIndex(filteredPaletteCommands.length - 1);
                      setPaletteScrollSeq((n) => n + 1);
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      const selected = filteredPaletteCommands[clampedActiveIdx];
                      if (selected) {
                        selected.run();
                        setShowPalette(false);
                      }
                    }
                  }}
                />
                <kbd className="ide-kbd">ESC</kbd>
              </div>
              <div
                ref={paletteListRef}
                id="ide-palette-listbox"
                role="listbox"
                aria-label="명령 목록"
                className="ide-palette-list"
              >
                {filteredPaletteCommands.length === 0 ? (
                  <div className="ide-palette-empty" role="status">
                    일치하는 명령이 없습니다.
                  </div>
                ) : (
                  filteredPaletteCommands.map((cmd, idx) => (
                    <button
                      key={cmd.label}
                      id={`ide-palette-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={idx === clampedActiveIdx}
                      className={`ide-palette-item ${idx === clampedActiveIdx ? 'active' : ''}`}
                      onMouseEnter={() => {
                        paletteNavSourceRef.current = 'pointer';
                        setPaletteActiveIndex(idx);
                      }}
                      onClick={() => {
                        cmd.run();
                        setShowPalette(false);
                      }}
                    >
                      <span>{cmd.label}</span>
                      {cmd.shortcut && <kbd className="ide-kbd">{cmd.shortcut}</kbd>}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        );
      })()}

      <footer className="ide-status-bar">
        <div className="ide-status-left">
          <span className="ide-status-badge">{kindLabel}</span>
          <span className="ide-status-item">
            {project.meta.id || 'no-id'}@{project.meta.version || '0.0.0'}
          </span>
          <button
            type="button"
            className={`ide-status-btn ${missingMetaFields.length > 0 ? 'warn' : 'ok'}`}
            onClick={() => setShowSettings(true)}
            title="클릭하여 매니페스트 필수 항목 편집"
            aria-label="매니페스트 필수 항목 편집"
          >
            {missingMetaFields.length > 0 ? (
              <>
                <AlertTriangle size={12} /> BDM 필수 누락: {missingMetaFields.join(', ')}
              </>
            ) : (
              <>
                <CheckCircle2 size={12} /> BDM 매니페스트 정상
              </>
            )}
          </button>
        </div>
        <div className="ide-status-right">
          {!isElectron && (
            <span className="ide-status-item" data-testid="codock-footer-autosave">
              {autoSaveStatusLabel}
            </span>
          )}
          <span className="ide-status-item">UI 컴포넌트 {compIds.length}개</span>
          <span className="ide-status-item">
            위젯 {project.meta.widgetEnabled ? `${project.meta.defaultSpanX}×${project.meta.defaultSpanY}` : 'OFF'}
          </span>
          <button
            type="button"
            className="ide-status-btn"
            onClick={() => {
              setPaletteQuery('');
              setShowPalette(true);
            }}
            title={`커맨드 팔레트 열기 (${getCommandPaletteShortcutTooltip(isMac)})`}
            aria-label={`커맨드 팔레트 열기 (${getCommandPaletteShortcutTooltip(isMac)})`}
          >
            <Command size={11} /> {getCommandPaletteShortcutLabel(isMac)} 커맨드 팔레트
          </button>
        </div>
      </footer>

        {oauthWaiting && (
          <div
            role="status"
            aria-live="polite"
            data-testid="codock-oauth-waiting-banner"
            style={{
              position: 'fixed',
              bottom: 'calc(44px + var(--kb-offset, 0px))',
              right: 16,
              maxWidth: 'min(420px, calc(100vw - 32px))',
              zIndex: 1185,
              background: '#EFF6FF',
              border: '1px solid #93C5FD',
              color: '#1E3A8A',
              borderRadius: 10,
              padding: '8px 12px',
              fontSize: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              boxShadow: '0 8px 24px rgba(15, 23, 42, 0.14)',
            }}
          >
            <span>Google 인증 창 대기 중… 창을 닫았거나 반응이 없으면 취소 후 다시 시도하세요.</span>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="codock-oauth-cancel-btn"
              onClick={handleCancelGoogleLogin}
              style={{ flexShrink: 0 }}
            >
              취소
            </button>
          </div>
        )}

        {isOffline && (
          <div
            role="status"
            data-testid="codock-offline-banner"
            style={{
              position: 'fixed',
              bottom: 'calc(44px + var(--kb-offset, 0px))',
              left: 12,
              right: 12,
              margin: '0 auto',
              maxWidth: 'min(460px, calc(100vw - 24px))',
              zIndex: 1180,
              background: '#FFFBEB',
              border: '1px solid #FCD34D',
              color: '#92400E',
              borderRadius: 10,
              padding: '8px 12px',
              fontSize: 12,
              fontWeight: 600,
              boxShadow: '0 6px 18px rgba(15, 23, 42, 0.12)',
            }}
          >
            오프라인 모드 — 변경 사항은 브라우저 로컬 저장소에 안전하게 보관됩니다.
          </div>
        )}
        {autoSaveError && (
          <div
            role="alert"
            data-testid="codock-studio-autosave-error-banner"
            style={{
              position: 'fixed',
              bottom: 'calc(48px + var(--kb-offset, 0px))',
              right: 12,
              left: 12,
              marginLeft: 'auto',
              zIndex: 1210,
              maxWidth: 'min(420px, calc(100vw - 24px))',
              background: '#FEF2F2',
              border: '1px solid #FCA5A5',
              color: '#991B1B',
              borderRadius: 12,
              padding: '10px 14px',
              boxShadow: '0 8px 24px rgba(15, 23, 42, 0.14)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 12,
            }}
          >
            <div style={{ fontWeight: 700 }}>{autoSaveError}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sm" onClick={() => void handleSave()}>
                저장 재시도
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  { const _s = getLocalStorageSafe(); if (_s) clearLocalDraftStorage(_s); }
                  void handleSave();
                }}
              >
                임시 백업 정리 후 저장
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setAutoSaveError(null)}>
                닫기
              </button>
            </div>
          </div>
        )}
        {tabConflictRaw && (
          <div
            role="alert"
            data-testid="codock-tab-conflict-banner"
            style={{
              position: 'fixed',
              bottom: 'calc(96px + var(--kb-offset, 0px))',
              right: 12,
              left: 12,
              marginLeft: 'auto',
              zIndex: 1220,
              maxWidth: 'min(440px, calc(100vw - 24px))',
              background: '#EFF6FF',
              border: '1px solid #93C5FD',
              color: '#1E3A8A',
              borderRadius: 12,
              padding: '10px 14px',
              boxShadow: '0 8px 24px rgba(15, 23, 42, 0.16)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 12,
            }}
          >
            <div style={{ fontWeight: 700 }}>
              다른 브라우저 탭에서 프로젝트가 저장되었습니다. 덮어쓰기를 방지하기 위해 자동 저장을 일시 중지했습니다.
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  try {
                    const parsed = JSON.parse(tabConflictRaw);
                    const sanitized = migrateAndSanitizeProject(parsed, INITIAL_PROJECT);
                    tsDivergenceGuardRef.current.reset();
                    latestProjectRef.current = sanitized.project;
                    setProject(sanitized.project);
                    activeProjectSessionIdRef.current += 1;
                    setProjectSessionId((n) => n + 1);
                    lastBlockGeneratedTsRef.current = '';
                    projectLoadGenRef.current += 1;
                    resetDriveStateOnProjectSwitch();
                    lastWrittenDraftHashRef.current = computeProjectHash(sanitized.project);
                  } catch {
                    notify('다른 탭의 데이터를 불러오지 못했습니다.');
                  }
                  setTabConflictRaw(null);
                }}
              >
                다른 탭 최신 불러오기
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setTabConflictRaw(null);
                  notify('현재 탭 내용을 유지합니다.');
                }}
              >
                현재 탭 내용 유지
              </button>
            </div>
          </div>
        )}
        {driveConflict && (
          <div className="modal-backdrop" style={{ zIndex: 1350 }} {...driveConflictBackdropProps}>
            <div
              ref={driveConflictRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="drive-conflict-title"
              aria-describedby="drive-conflict-desc"
              aria-busy={driveBusy}
              tabIndex={-1}
              className="modal-card"
              style={{ maxWidth: 460 }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3 id="drive-conflict-title" style={{ margin: 0, fontSize: 16 }}>
                Google Drive 동기화 충돌
              </h3>
              <p id="drive-conflict-desc" style={{ margin: '8px 0', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                Google Drive에 더 최신 버전({driveConflict.remoteModifiedTime})이 저장되어 있습니다. 어떻게 처리할까요?
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={driveBusy}
                  onClick={() => setDriveConflict(null)}
                >
                  취소
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={driveBusy}
                  aria-busy={driveBusy}
                  onClick={() => {
                    const fileId = driveConflict.fileId;
                    setDriveConflict(null);
                    const cachedFile = driveFiles.find((f) => f.id === fileId);
                    const targetFile = {
                      ...(cachedFile ?? { id: fileId, name: `${project.meta.id}.codock.json` }),
                      modifiedTime: driveConflict.remoteModifiedTime,
                    };
                    void handleOpenDriveProject(targetFile);
                  }}
                >
                  원격 불러오기
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={driveBusy}
                  onClick={() => void handleSyncToDrive(driveConflict.targetProject, { asNewCopy: true })}
                >
                  새 사본으로 저장
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={driveBusy}
                  onClick={() => void handleSyncToDrive(driveConflict.targetProject, { forceOverwrite: true })}
                >
                  로컬로 덮어쓰기
                </button>
              </div>
            </div>
          </div>
        )}
        {showShortcutHelp && (
          <div className="modal-backdrop" style={{ zIndex: 1340 }} {...shortcutHelpBackdropProps}>
            <div
              ref={shortcutHelpRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="shortcut-help-title"
              tabIndex={-1}
              className="modal-card"
              data-testid="codock-shortcut-help-modal"
              style={{ maxWidth: 440 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <h3 id="shortcut-help-title" style={{ margin: 0, fontSize: 16 }}>
                  키보드 단축키 도움말
                </h3>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowShortcutHelp(false)}
                  aria-label="단축키 도움말 닫기"
                  title="단축키 도움말 닫기"
                >
                  <X size={14} />
                </button>
              </div>
              <div style={{ display: 'grid', gap: 6, fontSize: 12.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>UI / 블록 / TS / 분할 전환</span><kbd className="ide-kbd">{formatModShortcut('1~4', isMac)}</kbd></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>커맨드 팔레트 열기</span><kbd className="ide-kbd">{getCommandPaletteShortcutTooltip(isMac)}</kbd></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>프로젝트 설정 열기</span><kbd className="ide-kbd">{formatModShortcut(',', isMac)}</kbd></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>내보내기 모달 열기</span><kbd className="ide-kbd">{formatModShortcut('E', isMac)}</kbd></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>AI 도크 토글</span><kbd className="ide-kbd">{formatModShortcut('B', isMac)}</kbd></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>프리뷰 재시작 / 정지</span><kbd className="ide-kbd">F5 / Shift+F5</kbd></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>실행 취소 / 다시 실행</span><kbd className="ide-kbd">⌘Z / ⌘⇧Z · Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y</kbd></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>단축키 도움말 열기</span><kbd className="ide-kbd">?</kbd></div>
              </div>
            </div>
          </div>
        )}
        {onboardingOverlay}
        {draftMigrationBanner}
        <SdkStorePanel
          open={sdkStoreOpen}
          onClose={() => setSdkStoreOpen(false)}
          packages={sdkStorePackages}
          status={sdkStoreStatus}
          stale={sdkStoreStale}
          loading={sdkStoreLoading}
          onRefresh={() => void loadSdkStorePackages(true)}
          onSelectPackage={(item) => {
            notify(`${item.name} (${item.id}@${item.version}) · ${item.boundaryLabel}`);
          }}
        />
        <DevicePickerModal />
        {toast && <div className="toast-bar" role="status" aria-live="polite">{toast}</div>}
      </div>
    </div>
  );
};
