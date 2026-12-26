/**
 * CDX-11: Electron Auto-Updater Scaffold (Disabled by Default)
 *
 * IMPORTANT:
 * - Automatic update checks and downloads MUST remain disabled until signing
 *   certificates and an update distribution server are decided and configured.
 * - Do NOT enable `autoDownload` or invoke `checkForUpdatesAndNotify()` without
 *   completing the activation decisions tracked in `docs/SIGNING_AND_UPDATES.md`.
 *
 * TODO(CDX-11) — 지후 결정 필요 사항 (업데이트 서버 · 서명 인증서 확보 후 활성화):
 * 1. Apple Developer 계정 및 macOS Developer ID 서명·공증 완료 (macOS Squirrel.Mac은 서명 필수)
 * 2. Windows 코드서명 인증서 확보 (SmartScreen 경고 해소 및 서명 검증)
 * 3. 업데이트 서버 / 배포 채널 결정 (GitHub Releases vs 자체 HTTPS 서버)
 * 4. `npm install electron-updater` 추가 후 아래 opt-in 경로에 수동 확인/사용자 승인 UI 연결
 */

export const AUTO_UPDATE_FLAG_ENV = 'CODOCK_ENABLE_AUTO_UPDATE';
export const AUTO_UPDATE_URL_ENV = 'CODOCK_AUTO_UPDATE_URL';
export const AUTO_UPDATE_CHANNEL_ENV = 'CODOCK_AUTO_UPDATE_CHANNEL';

export type UpdaterStatusCode =
  | 'disabled'
  | 'unpackaged-dev'
  | 'dependency-missing'
  | 'scaffold-ready';

export interface UpdaterConfig {
  enabled: boolean;
  /** Strictly false in CDX-11 scaffold: never auto-download updates silently. */
  allowAutoDownload: false;
  /** Strictly false in CDX-11 scaffold: never auto-install on quit without consent. */
  allowAutoInstallOnQuit: false;
  feedUrl: string | null;
  channel: string;
  reason: string;
  decisionRequired: string;
}

export interface UpdaterScaffoldResult {
  active: boolean;
  status: UpdaterStatusCode;
  config: UpdaterConfig;
}

export interface UpdaterInitOptions {
  env?: Record<string, string | undefined>;
  isPackaged?: boolean;
  loadElectronUpdater?: () => unknown;
  logger?: Pick<Console, 'info' | 'warn'>;
}

function isTruthy(value?: string): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function sanitizeUpdaterFeedUrl(raw?: string): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (!/^https:\/\//i.test(trimmed)) return null;
  if (/^https:[\\/]{2}[^/?#]*@/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeUpdaterChannel(raw?: string): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return (
    /^[a-zA-Z0-9._-]{1,64}$/.test(trimmed) &&
    trimmed !== '.' &&
    !trimmed.includes('..') &&
    !trimmed.startsWith('-') &&
    !trimmed.endsWith('.')
  )
    ? trimmed
    : 'latest';
}

export function resolveUpdaterConfig(
  env: Record<string, string | undefined> = process.env,
  isPackaged = false
): UpdaterConfig {
  const flagEnabled = isTruthy(env[AUTO_UPDATE_FLAG_ENV]);
  const rawFeedUrl = env[AUTO_UPDATE_URL_ENV];
  const hasExplicitFeedUrl = typeof rawFeedUrl === 'string' && rawFeedUrl.trim().length > 0;
  const feedUrl = sanitizeUpdaterFeedUrl(rawFeedUrl);
  const channel = sanitizeUpdaterChannel(env[AUTO_UPDATE_CHANNEL_ENV]);
  const decisionRequired =
    '업데이트 서버·서명 인증서 확보 후 활성화 필요 (docs/SIGNING_AND_UPDATES.md 참고)';

  if (!flagEnabled) {
    return {
      enabled: false,
      allowAutoDownload: false,
      allowAutoInstallOnQuit: false,
      feedUrl,
      channel,
      reason: `${AUTO_UPDATE_FLAG_ENV} 미설정 — 자동 업데이트 비활성화(기본값)`,
      decisionRequired,
    };
  }

  if (!isPackaged) {
    return {
      enabled: false,
      allowAutoDownload: false,
      allowAutoInstallOnQuit: false,
      feedUrl,
      channel,
      reason: '개발(미패키징) 환경에서는 자동 업데이트를 실행하지 않습니다.',
      decisionRequired,
    };
  }

  if (hasExplicitFeedUrl && feedUrl === null) {
    return {
      enabled: false,
      allowAutoDownload: false,
      allowAutoInstallOnQuit: false,
      feedUrl: null,
      channel,
      reason: `${AUTO_UPDATE_URL_ENV} 값이 유효한 HTTPS URL이 아니므로 자동 업데이트를 비활성화했습니다.`,
      decisionRequired,
    };
  }

  return {
    enabled: true,
    allowAutoDownload: false,
    allowAutoInstallOnQuit: false,
    feedUrl,
    channel,
    reason:
      '옵션 플래그가 감지되었으나 CDX-11 뼈대 단계에서는 자동 다운로드/설치를 수행하지 않습니다.',
    decisionRequired,
  };
}

function defaultLoadElectronUpdater(): unknown {
  // Dynamic require keeps electron-updater optional until activation decision is finalized.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('electron-updater');
}

/**
 * Safe initialization hook for Electron main process.
 * - Never performs network requests or downloads when disabled (default).
 * - Never throws even if `electron-updater` is not installed yet.
 */
export function initAutoUpdaterScaffold(
  options: UpdaterInitOptions = {}
): UpdaterScaffoldResult {
  const env = options.env ?? process.env;
  const isPackaged = options.isPackaged ?? false;
  const logger = options.logger ?? console;
  const config = resolveUpdaterConfig(env, isPackaged);

  if (!config.enabled) {
    return {
      active: false,
      status: isTruthy(env[AUTO_UPDATE_FLAG_ENV]) && !isPackaged ? 'unpackaged-dev' : 'disabled',
      config,
    };
  }

  const loader = options.loadElectronUpdater ?? defaultLoadElectronUpdater;
  let updaterModule: unknown;
  try {
    updaterModule = loader();
  } catch {
    logger.info(
      `[Codock Updater] electron-updater 패키지가 아직 설치되지 않았습니다. ${config.decisionRequired}`
    );
    return {
      active: false,
      status: 'dependency-missing',
      config,
    };
  }

  const autoUpdater =
    updaterModule && typeof updaterModule === 'object' && 'autoUpdater' in updaterModule
      ? (updaterModule as { autoUpdater?: Record<string, unknown> }).autoUpdater
      : undefined;

  if (!autoUpdater || typeof autoUpdater !== 'object') {
    logger.warn('[Codock Updater] electron-updater module loaded without autoUpdater export; staying disabled.');
    return {
      active: false,
      status: 'dependency-missing',
      config,
    };
  }

  // Enforce safe defaults: never silently download, install, or downgrade updates.
  try {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
  } catch (err) {
    logger.warn(
      `[Codock Updater] Failed to configure autoUpdater defaults: ${err instanceof Error ? err.message : String(err)}`
    );
    return {
      active: false,
      status: 'dependency-missing',
      config,
    };
  }

  // TODO(CDX-11): 업데이트 서버·서명 인증서 확보 후 아래에 사용자 승인 기반
  // checkForUpdates() 및 IPC 알림 흐름을 연결합니다.
  logger.info(
    `[Codock Updater] Scaffold initialized (autoDownload=false, channel=${config.channel}). ${config.decisionRequired}`
  );

  return {
    active: false,
    status: 'scaffold-ready',
    config,
  };
}
