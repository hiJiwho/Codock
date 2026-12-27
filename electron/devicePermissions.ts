/**
 * electron/devicePermissions.ts
 * Track 64 (CDK-R94-01) — mainWindow hardware permission whitelist.
 *
 * Before this module `createMainWindow()` installed deny-all permission handlers on
 * `mainWindow.webContents.session` (`setPermissionRequestHandler(() => false)` /
 * `setPermissionCheckHandler(() => false)`), so Chromium rejected every `serial`, `usb`,
 * `bluetooth` and `hid` request from the Codock Studio renderer (`navigator.serial.requestPort`,
 * `navigator.usb.requestDevice`, `navigator.bluetooth.requestDevice`, `navigator.hid.requestDevice`).
 * The `codock-device-v1` adapter (`src/services/device/codock-studio-device-adapter.mjs`) needs
 * `device.serial`, `device.usb` and `device.ble` to reach micro:bit / SPIKE Prime / Arduino.
 *
 * This module opens ONLY the four hardware permissions as a whitelist, and ONLY for the
 * mainWindow's own trusted app origin:
 *   - `file://` documents inside `prodDistDir` (`loadFile(dist/index.html)`)
 *   - the trusted loopback dev-server origin (`VITE_DEV_SERVER_URL`, non-packaged only)
 *   - `app://<host>` origins explicitly registered in `policy.appOrigins` (empty by default)
 *
 * Everything else stays denied:
 *   - every other permission (`geolocation`, `media`, `notifications`, `clipboard-read`, ...)
 *   - every other origin (external http(s), other file paths, unknown `app://` hosts, opaque null)
 *   - sub-frames (`isMainFrame !== true`) and every webContents other than the mainWindow's
 *   - the preview window keeps its isolated `codock-preview-isolated` partition with deny-all
 *     handlers (untouched in `electron/main.ts`), so user-authored preview HTML never gets
 *     direct WebSerial/USB/BLE/HID access — it keeps going through the studio postMessage proxy.
 *
 * Device selection is fail-closed as well: the `select-serial-port` / `select-usb-device` /
 * `select-hid-device` / `select-bluetooth-device` listeners always call `event.preventDefault()`
 * (never auto-select the first device), delegate to an explicit user picker when one is wired
 * (`pickDevice`), and otherwise cancel immediately (`callback('')` / `callback()`) so
 * `requestPort()`/`requestDevice()` can never hang in a pending state. Only a device the picker
 * actually chose is remembered in an in-memory (never persisted) session allowlist that
 * `setDevicePermissionHandler` checks.
 *
 * Dependency-free at runtime except `./securityGuards` (Node 22 unit-testable).
 */
import type { BrowserWindow } from 'electron';
import { isFileUrlWithinDir } from './securityGuards';

/** Hardware permissions the mainWindow origin may ever be granted. Order is stable for tests. */
export const HARDWARE_PERMISSION_WHITELIST = Object.freeze([
  'serial',
  'usb',
  'bluetooth',
  'hid',
] as const);
export type HardwarePermission = (typeof HARDWARE_PERMISSION_WHITELIST)[number];
const HARDWARE_PERMISSION_SET: ReadonlySet<string> = new Set<string>(HARDWARE_PERMISSION_WHITELIST);

/** `setDevicePermissionHandler` device types (Electron 35 union: hid | serial | usb). */
const DEVICE_PERMISSION_TYPES: ReadonlySet<string> = new Set<string>(['serial', 'usb', 'hid']);

/**
 * codock-device-v1 adapter permissions → the Electron hardware permission each one needs.
 * `ADAPTER_PERMISSIONS` = ['device.ble', 'device.serial', 'device.usb'] and
 * `LINK_PERMISSIONS` = { ble: 'device.ble', serial: 'device.serial', usb: 'device.usb' }.
 */
export const ADAPTER_TO_ELECTRON_PERMISSION: Readonly<Record<string, HardwarePermission>> = Object.freeze({
  'device.ble': 'bluetooth',
  'device.serial': 'serial',
  'device.usb': 'usb',
});

const LOOPBACK_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const MAX_GRANTED_DEVICES = 64;

export interface HardwareOriginPolicy {
  /** Trusted loopback dev-server origin (e.g. `http://localhost:5173`) or null when packaged. */
  readonly devServerUrl: string | null;
  /** Absolute production dist directory served through `file://` by `loadFile`. */
  readonly prodDistDir: string;
  /** Registered local custom-scheme origins (e.g. `app://codock`). Empty unless registered. */
  readonly appOrigins?: readonly string[];
}

export interface HardwareDecision {
  stage: 'permission-request' | 'permission-check' | 'device-permission' | 'select';
  permission: string;
  allowed: boolean;
  reason: string;
}

export interface HardwareSelectRequest {
  kind: 'serial' | 'usb' | 'hid' | 'bluetooth';
  /** Device identifiers offered by Electron (portId / deviceId), in chooser order. */
  deviceIds: readonly string[];
  /** URL of the frame that initiated the request (already verified as trusted). */
  sourceUrl: string;
}

export interface InstallHardwarePermissionsOptions {
  policy: HardwareOriginPolicy;
  /**
   * Explicit user-driven device picker. Return one of `request.deviceIds` to allow that
   * device for this session, or null/undefined/'' to cancel. Omitted → every selection is
   * cancelled (fail-closed, and the pending promise is rejected instead of deadlocking).
   */
  pickDevice?: (request: HardwareSelectRequest) => string | null | undefined;
  /** Diagnostics hook — only strings/booleans, never raw device objects. */
  onDecision?: (decision: HardwareDecision) => void;
}

export interface InstalledHardwarePermissions {
  /** Removes webContents listeners and clears the in-memory device allowlist. */
  dispose: () => void;
  /** Number of devices explicitly picked in this session (memory only, never persisted). */
  grantedDeviceCount: () => number;
  /** Direct references to the installed handlers (unit tests / diagnostics). */
  handlers: {
    permissionRequest: (
      webContents: unknown,
      permission: unknown,
      callback: (granted: boolean) => void,
      details?: unknown
    ) => void;
    permissionCheck: (
      webContents: unknown,
      permission: unknown,
      requestingOrigin: unknown,
      details?: unknown
    ) => boolean;
    devicePermission: (details: unknown) => boolean;
  };
}

/* ───────────────────────────── origin helpers ───────────────────────────── */

/** True only for `serial` / `usb` / `bluetooth` / `hid`. */
export function isAllowedHardwarePermission(permission: unknown): permission is HardwarePermission {
  return typeof permission === 'string' && HARDWARE_PERMISSION_SET.has(permission);
}

/** True only for the device types Electron reports to `setDevicePermissionHandler`. */
export function isAllowedDeviceType(deviceType: unknown): boolean {
  return typeof deviceType === 'string' && DEVICE_PERMISSION_TYPES.has(deviceType);
}

/** Parses a non-packaged loopback `VITE_DEV_SERVER_URL` into its origin, or null. */
export function parseTrustedDevOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!LOOPBACK_DEV_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (parsed.origin === 'null') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Normalizes a registered `app://<host>` origin (`app://host`), or null when invalid. */
export function normalizeAppOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'app:') return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.host || parsed.host.includes('/')) return null;
    return `app://${parsed.host.toLowerCase()}`;
  } catch {
    return null;
  }
}

function allowedAppOrigins(policy: HardwareOriginPolicy): string[] {
  const raw = Array.isArray(policy?.appOrigins) ? policy.appOrigins : [];
  const out: string[] = [];
  for (const item of raw) {
    const normalized = normalizeAppOrigin(item);
    if (normalized && !out.includes(normalized)) out.push(normalized);
  }
  return out;
}

/** True when `rawUrl` is the Codock app's own renderer document (dist file / dev origin / app origin). */
export function isTrustedHardwareUrl(rawUrl: unknown, policy: HardwareOriginPolicy): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || rawUrl.includes('\0')) return false;
  if (!policy || typeof policy !== 'object') return false;
  const lower = rawUrl.toLowerCase();
  if (lower.startsWith('file://')) {
    return isFileUrlWithinDir(rawUrl, policy.prodDistDir);
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.username || parsed.password) return false;
  if (parsed.protocol === 'app:') {
    const appOrigin = normalizeAppOrigin(rawUrl);
    if (!appOrigin) return false;
    return allowedAppOrigins(policy).includes(appOrigin);
  }
  const devOrigin = parseTrustedDevOrigin(policy.devServerUrl);
  if (devOrigin && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    return parsed.origin === devOrigin;
  }
  return false;
}

/** Canonical origin string for a trusted URL (`file://` / dev origin / `app://host`), else null. */
export function trustedOriginOfUrl(rawUrl: unknown, policy: HardwareOriginPolicy): string | null {
  if (!isTrustedHardwareUrl(rawUrl, policy)) return null;
  const lower = String(rawUrl).toLowerCase();
  if (lower.startsWith('file://')) return 'file://';
  try {
    const parsed = new URL(String(rawUrl));
    if (parsed.protocol === 'app:') return normalizeAppOrigin(rawUrl);
    const devOrigin = parseTrustedDevOrigin(policy.devServerUrl);
    return devOrigin && parsed.origin === devOrigin ? devOrigin : null;
  } catch {
    return null;
  }
}

/**
 * Verifies the requesting document of a permission check/request:
 *  - full URL (details.requestingUrl) verified against the trusted app origins, and when the
 *    origin string is also supplied it must agree (guards against mismatched pairings);
 *  - without a full URL, only an exact trusted dev origin or registered `app://` origin is
 *    accepted — opaque/none origins (`''`, `'null'`, `'file://'`) are rejected (fail-closed).
 */
export function isTrustedHardwareRequest(args: {
  url?: unknown;
  origin?: unknown;
  policy: HardwareOriginPolicy;
}): boolean {
  const { url, origin, policy } = args;
  const hasUrl = typeof url === 'string' && url.trim().length > 0;
  if (hasUrl) {
    if (!isTrustedHardwareUrl(url, policy)) return false;
    if (typeof origin === 'string' && origin.trim()) {
      const trimmedOrigin = origin.trim();
      const opaque = trimmedOrigin === 'null' || trimmedOrigin.toLowerCase() === 'file://' || trimmedOrigin === '';
      if (!opaque) {
        const expected = trustedOriginOfUrl(url, policy);
        if (!expected || trimmedOrigin !== expected) return false;
      }
    }
    return true;
  }
  if (typeof origin !== 'string') return false;
  const trimmed = origin.trim();
  if (!trimmed || trimmed === 'null' || trimmed.toLowerCase().startsWith('file://')) return false;
  const devOrigin = parseTrustedDevOrigin(policy.devServerUrl);
  if (devOrigin && trimmed === devOrigin) return true;
  const appOrigin = normalizeAppOrigin(trimmed);
  if (appOrigin) return allowedAppOrigins(policy).includes(appOrigin);
  return false;
}

/**
 * `setDevicePermissionHandler` receives only an origin string. Electron reports the origin of
 * `file://` documents as `'file://'` (opaque). That is accepted because the handler is installed
 * on the mainWindow session only and the mainWindow can only load `prodDistDir/index.html`
 * (navigation outside the trusted app URL is blocked by the isAppUrl guards).
 */
export function isTrustedDeviceOrigin(origin: unknown, policy: HardwareOriginPolicy): boolean {
  if (typeof origin !== 'string' || !origin.trim()) return false;
  const trimmed = origin.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'file://' || lower === 'file:///') return true;
  if (lower.startsWith('file://')) return isTrustedHardwareUrl(trimmed, policy);
  return isTrustedHardwareRequest({ url: undefined, origin: trimmed, policy });
}

/** Decision for a permission request/check. Whitelist + mainWindow + main frame + trusted origin. */
export function isHardwarePermissionGranted(args: {
  permission: unknown;
  isMainWindow: boolean;
  isMainFrame: unknown;
  url?: unknown;
  origin?: unknown;
  policy: HardwareOriginPolicy;
}): boolean {
  if (args.isMainWindow !== true) return false;
  if (!isAllowedHardwarePermission(args.permission)) return false;
  if (args.isMainFrame !== true) return false;
  return isTrustedHardwareRequest({ url: args.url, origin: args.origin, policy: args.policy });
}

/** Stable key for a device object across serial / usb / hid selections. */
export function deviceKeyOf(device: unknown, deviceType: string): string | null {
  if (!device || typeof device !== 'object') return null;
  const d = device as Record<string, unknown>;
  const clean = (value: unknown): string => {
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return '';
  };
  const id = clean(d.portId) || clean(d.deviceId) || clean(d.portName) || clean(d.deviceInstanceId);
  if (id) return `${deviceType}:${id}`;
  const vid = clean(d.vendorId);
  const pid = clean(d.productId);
  const serial = clean(d.serialNumber);
  if (vid || pid || serial) return `${deviceType}:${vid}:${pid}:${serial}`;
  return null;
}

/* ───────────────────────────── window installer ───────────────────────────── */

type WebContentsLike = {
  getURL?: () => unknown;
  mainFrame?: { url?: unknown } | null;
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  off?: (event: string, listener: (...args: unknown[]) => void) => unknown;
};

function currentSourceUrl(webContents: unknown): string {
  if (!webContents || typeof webContents !== 'object') return '';
  const wc = webContents as WebContentsLike;
  try {
    if (typeof wc.getURL === 'function') {
      const value = wc.getURL();
      if (typeof value === 'string' && value) return value;
    }
  } catch {
    // fall through to mainFrame.url
  }
  try {
    if (wc.mainFrame && typeof wc.mainFrame.url === 'string') return wc.mainFrame.url;
  } catch {
    // ignore
  }
  return '';
}

function safePreventDefault(event: unknown): void {
  if (event && typeof event === 'object') {
    const ev = event as { preventDefault?: () => void };
    if (typeof ev.preventDefault === 'function') {
      try {
        ev.preventDefault();
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Installs the hardware permission whitelist on the mainWindow session and fail-closed device
 * selection handlers on its webContents. Preview windows must NOT use this installer — they
 * keep their own isolated partition with deny-all handlers.
 */
export function installMainWindowHardwarePermissions(
  win: BrowserWindow,
  options: InstallHardwarePermissionsOptions
): InstalledHardwarePermissions {
  const policy = options.policy;
  const pickDevice = options.pickDevice;
  const onDecision = options.onDecision;
  const grantedDevices = new Set<string>();
  const mainWindow = win as unknown as {
    isDestroyed?: () => boolean;
    webContents: WebContentsLike & {
      session: {
        setPermissionRequestHandler: (handler: unknown) => void;
        setPermissionCheckHandler: (handler: unknown) => void;
        setDevicePermissionHandler: (handler: unknown) => void;
      };
    };
  };

  const emit = (decision: HardwareDecision): void => {
    if (!onDecision) return;
    try {
      onDecision(decision);
    } catch {
      // diagnostics must never break permission handling
    }
  };

  const isMainWindowContents = (webContents: unknown): boolean => {
    if (!webContents) return false;
    try {
      if (typeof mainWindow.isDestroyed === 'function' && mainWindow.isDestroyed()) return false;
    } catch {
      return false;
    }
    return webContents === mainWindow.webContents;
  };

  const rememberDevice = (key: string): void => {
    if (grantedDevices.size >= MAX_GRANTED_DEVICES) {
      const oldest = grantedDevices.values().next().value;
      if (typeof oldest === 'string') grantedDevices.delete(oldest);
    }
    grantedDevices.add(key);
  };

  const permissionRequest = (
    webContents: unknown,
    permission: unknown,
    callback: (granted: boolean) => void,
    details?: unknown
  ): void => {
    const d = (details && typeof details === 'object' ? details : {}) as {
      isMainFrame?: unknown;
      requestingUrl?: unknown;
      requestingOrigin?: unknown;
      securityOrigin?: unknown;
    };
    const isMain = isMainWindowContents(webContents);
    const permissionName = typeof permission === 'string' ? permission : String(permission);
    const requestUrl = typeof d.requestingUrl === 'string' ? d.requestingUrl : undefined;
    const requestOrigin =
      typeof d.requestingOrigin === 'string'
        ? d.requestingOrigin
        : typeof d.securityOrigin === 'string'
          ? d.securityOrigin
          : undefined;
    const granted = isHardwarePermissionGranted({
      permission,
      isMainWindow: isMain,
      isMainFrame: d.isMainFrame,
      url: requestUrl,
      origin: requestOrigin,
      policy,
    });
    emit({
      stage: 'permission-request',
      permission: permissionName,
      allowed: granted,
      reason: granted ? 'whitelisted-hardware-main-origin' : describeDeny('permission-request', {
        permission,
        isMainWindow: isMain,
        isMainFrame: d.isMainFrame,
        url: requestUrl,
        origin: requestOrigin,
        policy,
      }),
    });
    callback(granted);
  };

  const permissionCheck = (
    webContents: unknown,
    permission: unknown,
    requestingOrigin: unknown,
    details?: unknown
  ): boolean => {
    const d = (details && typeof details === 'object' ? details : {}) as {
      isMainFrame?: unknown;
      requestingUrl?: unknown;
      securityOrigin?: unknown;
    };
    const isMain = isMainWindowContents(webContents);
    const permissionName = typeof permission === 'string' ? permission : String(permission);
    const url = typeof d.requestingUrl === 'string' && d.requestingUrl ? d.requestingUrl : undefined;
    const origin = typeof requestingOrigin === 'string' && requestingOrigin ? requestingOrigin : d.securityOrigin;
    const granted = isHardwarePermissionGranted({
      permission,
      isMainWindow: isMain,
      isMainFrame: d.isMainFrame,
      url,
      origin,
      policy,
    });
    emit({
      stage: 'permission-check',
      permission: permissionName,
      allowed: granted,
      reason: granted ? 'whitelisted-hardware-main-origin' : describeDeny('permission-check', {
        permission,
        isMainWindow: isMain,
        isMainFrame: d.isMainFrame,
        url,
        origin,
        policy,
      }),
    });
    return granted;
  };

  const devicePermission = (details: unknown): boolean => {
    const d = (details && typeof details === 'object' ? details : {}) as {
      deviceType?: unknown;
      origin?: unknown;
      device?: unknown;
    };
    const deviceType = typeof d.deviceType === 'string' ? d.deviceType : '';
    if (!isAllowedDeviceType(deviceType)) {
      emit({ stage: 'device-permission', permission: deviceType || 'unknown', allowed: false, reason: 'device-type-not-whitelisted' });
      return false;
    }
    if (!isTrustedDeviceOrigin(d.origin, policy)) {
      emit({ stage: 'device-permission', permission: deviceType, allowed: false, reason: 'origin-not-trusted' });
      return false;
    }
    const key = deviceKeyOf(d.device, deviceType);
    if (!key || !grantedDevices.has(key)) {
      emit({ stage: 'device-permission', permission: deviceType, allowed: false, reason: 'device-not-selected' });
      return false;
    }
    emit({ stage: 'device-permission', permission: deviceType, allowed: true, reason: 'selected-device-main-origin' });
    return true;
  };

  mainWindow.webContents.session.setPermissionRequestHandler(permissionRequest);
  mainWindow.webContents.session.setPermissionCheckHandler(permissionCheck);
  mainWindow.webContents.session.setDevicePermissionHandler(devicePermission);

  const grantSelectedDevice = (
    kind: HardwareSelectRequest['kind'],
    offered: readonly unknown[],
    idOf: (device: unknown) => string,
    deviceType: string,
    sourceUrl: string,
    frameAllowed: boolean
  ): string => {
    const trusted = frameAllowed && isMainWindowContents(mainWindow.webContents) && isTrustedHardwareUrl(sourceUrl, policy);
    if (!trusted) {
      emit({ stage: 'select', permission: kind, allowed: false, reason: 'origin-not-trusted' });
      return '';
    }
    const list = Array.isArray(offered) ? offered : [];
    const ids = list.map((device) => idOf(device)).filter((id) => typeof id === 'string' && id.length > 0);
    const request: HardwareSelectRequest = { kind, deviceIds: ids, sourceUrl };
    let picked: string | null | undefined = null;
    if (typeof pickDevice === 'function' && ids.length > 0) {
      try {
        picked = pickDevice(request);
      } catch {
        picked = null;
      }
    }
    if (typeof picked === 'string' && picked && ids.includes(picked)) {
      const chosen = list.find((device) => idOf(device) === picked);
      const key = deviceKeyOf(chosen, deviceType);
      if (key) rememberDevice(key);
      emit({ stage: 'select', permission: kind, allowed: true, reason: 'user-selected-device' });
      return picked;
    }
    emit({ stage: 'select', permission: kind, allowed: false, reason: ids.length === 0 ? 'no-devices' : 'selection-cancelled' });
    return '';
  };

  // Every select listener always calls event.preventDefault() first → Chromium never
  // auto-selects the first device, and every path calls the callback exactly once → no
  // dangling requestPort()/requestDevice() promise (Gemini Track-64 failure mode #1).
  const onSelectSerialPort = (
    event: unknown,
    portList: unknown,
    webContents: unknown,
    callback: (portId: string) => void
  ): void => {
    safePreventDefault(event);
    const callerAllowed = isMainWindowContents(webContents);
    const sourceUrl = currentSourceUrl(webContents);
    const portId = grantSelectedDevice(
      'serial',
      Array.isArray(portList) ? portList : [],
      (device) => (device && typeof device === 'object' ? String((device as { portId?: unknown }).portId ?? '') : ''),
      'serial',
      sourceUrl,
      callerAllowed
    );
    callback(portId);
  };

  const onSelectUsbDevice = (event: unknown, details: unknown, callback: (deviceId?: string) => void): void => {
    safePreventDefault(event);
    const d = (details && typeof details === 'object' ? details : {}) as {
      deviceList?: unknown;
      frame?: { url?: unknown } | null;
    };
    const frameUrl = d.frame && typeof d.frame.url === 'string' ? d.frame.url : '';
    const sourceUrl = frameUrl || currentSourceUrl(mainWindow.webContents);
    const frameOk = !d.frame || !mainWindow.webContents.mainFrame || d.frame === mainWindow.webContents.mainFrame;
    const deviceId = grantSelectedDevice(
      'usb',
      Array.isArray(d.deviceList) ? d.deviceList : [],
      (device) => (device && typeof device === 'object' ? String((device as { deviceId?: unknown }).deviceId ?? '') : ''),
      'usb',
      sourceUrl,
      frameOk && isMainWindowContents(mainWindow.webContents)
    );
    if (deviceId) callback(deviceId);
    else callback();
  };

  const onSelectHidDevice = (
    event: unknown,
    details: unknown,
    callback: (deviceId?: string | null) => void
  ): void => {
    safePreventDefault(event);
    const d = (details && typeof details === 'object' ? details : {}) as {
      deviceList?: unknown;
      frame?: { url?: unknown } | null;
    };
    const frameUrl = d.frame && typeof d.frame.url === 'string' ? d.frame.url : '';
    const sourceUrl = frameUrl || currentSourceUrl(mainWindow.webContents);
    const frameOk = !d.frame || !mainWindow.webContents.mainFrame || d.frame === mainWindow.webContents.mainFrame;
    const deviceId = grantSelectedDevice(
      'hid',
      Array.isArray(d.deviceList) ? d.deviceList : [],
      (device) => (device && typeof device === 'object' ? String((device as { deviceId?: unknown }).deviceId ?? '') : ''),
      'hid',
      sourceUrl,
      frameOk && isMainWindowContents(mainWindow.webContents)
    );
    if (deviceId) callback(deviceId);
    else callback();
  };

  const onSelectBluetoothDevice = (
    event: unknown,
    devices: unknown,
    callback: (deviceId: string) => void
  ): void => {
    safePreventDefault(event);
    const sourceUrl = currentSourceUrl(mainWindow.webContents);
    const deviceId = grantSelectedDevice(
      'bluetooth',
      Array.isArray(devices) ? devices : [],
      (device) => (device && typeof device === 'object' ? String((device as { deviceId?: unknown }).deviceId ?? '') : ''),
      'bluetooth',
      sourceUrl,
      isMainWindowContents(mainWindow.webContents)
    );
    callback(deviceId);
  };

  const wc = mainWindow.webContents as unknown as {
    on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    removeListener?: (event: string, listener: (...args: unknown[]) => void) => unknown;
    off?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  };
  if (typeof wc.on === 'function') {
    wc.on('select-serial-port', onSelectSerialPort as (...args: unknown[]) => void);
    wc.on('select-usb-device', onSelectUsbDevice as (...args: unknown[]) => void);
    wc.on('select-hid-device', onSelectHidDevice as (...args: unknown[]) => void);
    wc.on('select-bluetooth-device', onSelectBluetoothDevice as (...args: unknown[]) => void);
  }

  return {
    dispose: () => {
      grantedDevices.clear();
      const remove = typeof wc.removeListener === 'function' ? wc.removeListener : wc.off;
      if (typeof remove === 'function') {
        remove.call(wc, 'select-serial-port', onSelectSerialPort as (...args: unknown[]) => void);
        remove.call(wc, 'select-usb-device', onSelectUsbDevice as (...args: unknown[]) => void);
        remove.call(wc, 'select-hid-device', onSelectHidDevice as (...args: unknown[]) => void);
        remove.call(wc, 'select-bluetooth-device', onSelectBluetoothDevice as (...args: unknown[]) => void);
      }
    },
    grantedDeviceCount: () => grantedDevices.size,
    handlers: {
      permissionRequest,
      permissionCheck,
      devicePermission,
    },
  };
}

function describeDeny(
  stage: 'permission-request' | 'permission-check',
  ctx: {
    permission: unknown;
    isMainWindow: boolean;
    isMainFrame: unknown;
    url?: unknown;
    origin?: unknown;
    policy: HardwareOriginPolicy;
  }
): string {
  if (!isAllowedHardwarePermission(ctx.permission)) return 'permission-not-whitelisted';
  if (ctx.isMainWindow !== true) return 'not-main-window';
  if (ctx.isMainFrame !== true) return 'not-main-frame';
  if (!isTrustedHardwareRequest({ url: ctx.url, origin: ctx.origin, policy: ctx.policy })) return 'origin-not-trusted';
  return 'denied';
}
