/**
 * electron/devicePicker.ts
 * Track 68 (CDK-R95-01) — Electron main-process device picker coordinator + IPC registration.
 *
 * Track 64 (`electron/devicePermissions.ts`) opened the serial / usb / bluetooth / hid whitelist
 * and exposed a `pickDevice` hook, but `main.ts` never wired one, so every WebSerial / WebUSB /
 * WebBluetooth / WebHID chooser was cancelled immediately (`callback('')`). This module is the
 * missing piece:
 *
 *   1. `createDevicePickerService()` turns `pickDevice(request)` into a serialized, timeout-bound
 *      request queue. For the active request it pushes a sanitized `DevicePickerOpenPayload` to
 *      the mainWindow renderer over `device:pickerOpen`; the renderer answers with exactly one of
 *      `device:pickerSelect` (requestId + offered deviceId) or `device:pickerCancel` (requestId).
 *        - Only ONE picker dialog is active at a time (concurrent `requestPort()`/`requestDevice()`
 *          calls wait in FIFO order; a queued request never opens until the active one settles).
 *        - Every request carries a hard deadline (`timeoutMs`, default 30s). A request that is
 *          neither selected nor cancelled — active OR queued — automatically resolves `null`, so
 *          `requestPort()` / `requestDevice()` can never hang in a pending state.
 *        - `select()` / `cancel()` only accept a sanitized requestId that matches the ACTIVE
 *          request, and `select()` only accepts a deviceId that was actually offered. Unknown,
 *          stale (post-timeout), queued or forged ids are rejected without changing state.
 *        - `cancelAll()` settles every pending request with `null` (window closed / app quitting).
 *   2. `registerDevicePickerIpc()` installs the two renderer → main handlers
 *      (`device:pickerSelect`, `device:pickerCancel`). Each handler calls the injected `authorize`
 *      gate FIRST (main.ts passes `requireMainSender`, i.e. `event.sender === mainWindow.webContents`
 *      AND `event.senderFrame === event.sender.mainFrame` AND trusted app URL) so forged IPC from
 *      another webContents / sub-frame / external origin is rejected before anything is read.
 *   3. `describeDeviceCandidate()` builds the short, sanitized strings shown in the picker
 *      (label / detail / boardHint) from Electron's raw device records. Raw device objects never
 *      leave the main process and serial numbers are never copied into the payload.
 *
 * Node 22 unit-testable: imports only `crypto` (request ids), types from `./devicePermissions`
 * (erased) and the dependency-free shared model `../src/components/devicePickerModel`.
 */
import crypto from 'crypto';
import type { HardwareSelectRequest } from './devicePermissions';
import {
  DEVICE_PICKER_LIMITS,
  isDevicePickerKind,
  sanitizeDeviceId,
  sanitizePickerDevices,
  sanitizePickerRequestId,
  type DevicePickerCandidate,
  type DevicePickerKind,
  type DevicePickerOpenPayload,
} from '../src/components/devicePickerModel';

export const DEFAULT_DEVICE_PICKER_TIMEOUT_MS = DEVICE_PICKER_LIMITS.defaultTimeoutMs;

export const DEVICE_PICKER_IPC_CHANNELS = Object.freeze({
  open: 'device:pickerOpen',
  select: 'device:pickerSelect',
  cancel: 'device:pickerCancel',
} as const);

export interface DevicePickerEvent {
  readonly type: 'queued' | 'open' | 'selected' | 'canceled' | 'timeout' | 'rejected' | 'send-failed';
  readonly requestId: string;
  readonly kind?: DevicePickerKind;
  readonly reason?: string;
}

export interface DevicePickerServiceOptions {
  /** Hard deadline per request in milliseconds (default 30 000, capped at 120 000). */
  timeoutMs?: number;
  /** Pushes the sanitized open payload to the mainWindow renderer (`device:pickerOpen`). */
  sendOpen: (payload: DevicePickerOpenPayload) => void;
  now?: () => number;
  createRequestId?: () => string;
  onEvent?: (event: DevicePickerEvent) => void;
}

export interface DevicePickerOutcome {
  ok: boolean;
  requestId?: string;
  deviceId?: string;
  canceled?: boolean;
  reason?: string;
}

export interface DevicePickerService {
  readonly timeoutMs: number;
  /** `pickDevice` hook for `installMainWindowHardwarePermissions()`. Never rejects; `null` = cancel. */
  pickDevice: (request: HardwareSelectRequest) => Promise<string | null>;
  select: (requestId: unknown, deviceId: unknown) => DevicePickerOutcome;
  cancel: (requestId: unknown) => DevicePickerOutcome;
  /** Cancels every active/queued request (resolves `null`). Returns how many were cancelled. */
  cancelAll: () => number;
  activeRequestId: () => string | null;
  pendingCount: () => number;
  dispose: () => void;
}

interface PendingPick {
  requestId: string;
  kind: DevicePickerKind;
  deviceIds: string[];
  devices: DevicePickerCandidate[];
  expiresAt: number;
  resolve: (picked: string | null) => void;
  timer: ReturnType<typeof setTimeout> | null;
  settled: boolean;
}

function defaultRequestId(): string {
  return `dp-${crypto.randomBytes(8).toString('hex')}`;
}

function normalizeTimeoutMs(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return DEFAULT_DEVICE_PICKER_TIMEOUT_MS;
  }
  return Math.max(1, Math.min(Math.round(raw), DEVICE_PICKER_LIMITS.maxTimeoutMs));
}

function buildPickerDevices(
  deviceIds: readonly string[],
  provided: unknown,
): DevicePickerCandidate[] {
  const sanitized = sanitizePickerDevices(provided);
  const byId = new Map<string, DevicePickerCandidate>();
  for (const candidate of sanitized) {
    if (!byId.has(candidate.id)) byId.set(candidate.id, candidate);
  }
  return deviceIds.map((id, index) => {
    const match = byId.get(id);
    if (match) return { ...match, id };
    return { id, label: `기기 ${index + 1}` };
  });
}

export function createDevicePickerService(options: DevicePickerServiceOptions): DevicePickerService {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const createRequestId = typeof options.createRequestId === 'function' ? options.createRequestId : defaultRequestId;
  const timeoutMs = normalizeTimeoutMs(options.timeoutMs);

  let active: PendingPick | null = null;
  const queue: PendingPick[] = [];
  let disposed = false;

  const emit = (event: DevicePickerEvent): void => {
    if (typeof options.onEvent !== 'function') return;
    try {
      options.onEvent(event);
    } catch {
      // diagnostics must never break selection handling
    }
  };

  const isPendingId = (requestId: string): boolean =>
    (active !== null && !active.settled && active.requestId === requestId) ||
    queue.some((entry) => !entry.settled && entry.requestId === requestId);

  const nextRequestId = (): string => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      let candidate: string | null = null;
      try {
        candidate = sanitizePickerRequestId(createRequestId());
      } catch {
        candidate = null;
      }
      if (candidate && !isPendingId(candidate)) return candidate;
    }
    return `dp-${crypto.randomBytes(12).toString('hex')}`;
  };

  const clearEntryTimer = (entry: PendingPick): void => {
    if (entry.timer !== null) {
      try {
        clearTimeout(entry.timer);
      } catch {
        // ignore
      }
      entry.timer = null;
    }
  };

  const settle = (
    entry: PendingPick,
    picked: string | null,
    eventType: 'selected' | 'canceled' | 'timeout',
  ): void => {
    if (entry.settled) return;
    entry.settled = true;
    clearEntryTimer(entry);
    if (active === entry) active = null;
    const queuedIdx = queue.indexOf(entry);
    if (queuedIdx >= 0) queue.splice(queuedIdx, 1);
    emit({ type: eventType, requestId: entry.requestId, kind: entry.kind });
    try {
      entry.resolve(picked);
    } catch {
      // Promise resolvers never throw; guard anyway
    }
    activateNext();
  };

  const activate = (entry: PendingPick): void => {
    active = entry;
    const remaining = Math.max(1, Math.min(DEVICE_PICKER_LIMITS.maxTimeoutMs, entry.expiresAt - now()));
    const payload: DevicePickerOpenPayload = {
      requestId: entry.requestId,
      kind: entry.kind,
      devices: entry.devices.map((device) => ({ ...device })),
      timeoutMs: remaining,
      expiresAt: entry.expiresAt,
    };
    try {
      options.sendOpen(payload);
      emit({ type: 'open', requestId: entry.requestId, kind: entry.kind });
    } catch {
      emit({ type: 'send-failed', requestId: entry.requestId, kind: entry.kind });
      settle(entry, null, 'canceled');
    }
  };

  function activateNext(): void {
    while (!disposed && active === null && queue.length > 0) {
      const next = queue.shift() as PendingPick;
      if (next.settled) continue;
      if (next.expiresAt <= now()) {
        next.settled = true;
        clearEntryTimer(next);
        emit({ type: 'timeout', requestId: next.requestId, kind: next.kind });
        try {
          next.resolve(null);
        } catch {
          // ignore
        }
        continue;
      }
      activate(next);
      if (active === next) break;
    }
  }

  const pickDevice = (request: HardwareSelectRequest): Promise<string | null> =>
    new Promise<string | null>((resolve) => {
      if (disposed) {
        resolve(null);
        return;
      }
      const kind = request && typeof request === 'object' ? request.kind : undefined;
      if (!isDevicePickerKind(kind)) {
        emit({ type: 'rejected', requestId: '', reason: 'invalid-kind' });
        resolve(null);
        return;
      }
      const rawIds = Array.isArray(request.deviceIds) ? request.deviceIds : [];
      const deviceIds: string[] = [];
      for (const rawId of rawIds) {
        const id = sanitizeDeviceId(rawId);
        if (id && !deviceIds.includes(id)) deviceIds.push(id);
        if (deviceIds.length >= DEVICE_PICKER_LIMITS.maxDevices) break;
      }
      const devices = buildPickerDevices(deviceIds, request.devices);
      if (devices.length === 0) {
        emit({ type: 'rejected', requestId: '', kind, reason: 'no-devices' });
        resolve(null);
        return;
      }
      const requestId = nextRequestId();
      const expiresAt = now() + timeoutMs;
      const entry: PendingPick = {
        requestId,
        kind,
        deviceIds: devices.map((device) => device.id),
        devices,
        expiresAt,
        resolve,
        timer: null,
        settled: false,
      };
      // Kept ref'd on purpose: a pending picker deadline is real work that must fire even when
      // no window is left to keep the event loop alive (cleared by settle/cancelAll on close/quit).
      entry.timer = setTimeout(() => {
        if (entry.settled) return;
        settle(entry, null, 'timeout');
      }, timeoutMs);

      if (active === null) {
        activate(entry);
      } else {
        queue.push(entry);
        emit({ type: 'queued', requestId, kind });
      }
    });

  const select = (requestIdRaw: unknown, deviceIdRaw: unknown): DevicePickerOutcome => {
    const requestId = sanitizePickerRequestId(requestIdRaw);
    if (!requestId) return { ok: false, reason: 'invalid-request' };
    if (disposed || !active || active.settled || active.requestId !== requestId) {
      emit({ type: 'rejected', requestId, reason: 'request-not-active' });
      return { ok: false, requestId, reason: 'request-not-active' };
    }
    const deviceId = sanitizeDeviceId(deviceIdRaw);
    if (!deviceId) {
      emit({ type: 'rejected', requestId, reason: 'invalid-device-id' });
      return { ok: false, requestId, reason: 'invalid-device-id' };
    }
    if (!active.deviceIds.includes(deviceId)) {
      emit({ type: 'rejected', requestId, reason: 'device-not-offered' });
      return { ok: false, requestId, reason: 'device-not-offered' };
    }
    settle(active, deviceId, 'selected');
    return { ok: true, requestId, deviceId };
  };

  const cancel = (requestIdRaw: unknown): DevicePickerOutcome => {
    const requestId = sanitizePickerRequestId(requestIdRaw);
    if (!requestId) return { ok: false, reason: 'invalid-request' };
    if (!disposed && active && !active.settled && active.requestId === requestId) {
      settle(active, null, 'canceled');
      return { ok: true, requestId, canceled: true };
    }
    const queued = queue.find((entry) => !entry.settled && entry.requestId === requestId);
    if (!disposed && queued) {
      settle(queued, null, 'canceled');
      return { ok: true, requestId, canceled: true };
    }
    return { ok: false, requestId, canceled: false, reason: 'request-not-active' };
  };

  const cancelAll = (): number => {
    const entries: PendingPick[] = [];
    if (active && !active.settled) entries.push(active);
    for (const entry of queue) if (!entry.settled) entries.push(entry);
    active = null;
    queue.length = 0;
    for (const entry of entries) {
      entry.settled = true;
      clearEntryTimer(entry);
      emit({ type: 'canceled', requestId: entry.requestId, kind: entry.kind, reason: 'cancel-all' });
      try {
        entry.resolve(null);
      } catch {
        // ignore
      }
    }
    return entries.length;
  };

  return {
    timeoutMs,
    pickDevice,
    select,
    cancel,
    cancelAll,
    activeRequestId: () => (active && !active.settled ? active.requestId : null),
    pendingCount: () => (active && !active.settled ? 1 : 0) + queue.filter((entry) => !entry.settled).length,
    dispose: () => {
      disposed = true;
      cancelAll();
    },
  };
}

/* ───────────────────────────── IPC registration ───────────────────────────── */

export interface DevicePickerIpcMainLike {
  handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void;
}

export interface RegisterDevicePickerIpcDeps {
  ipcMain: DevicePickerIpcMainLike;
  service: Pick<DevicePickerService, 'select' | 'cancel'>;
  /**
   * Called BEFORE any argument is inspected. main.ts passes `requireMainSender(event, channel)`,
   * which enforces `event.sender === mainWindow.webContents`, `event.senderFrame ===
   * event.sender.mainFrame` (no sub-frames), and the trusted app URL for the frame. Throwing
   * rejects the invoke.
   */
  authorize: (event: unknown, channel: string) => void;
}

export function registerDevicePickerIpc(deps: RegisterDevicePickerIpcDeps): void {
  deps.ipcMain.handle(
    DEVICE_PICKER_IPC_CHANNELS.select,
    async (event, requestId, deviceId) => {
      deps.authorize(event, DEVICE_PICKER_IPC_CHANNELS.select);
      return deps.service.select(requestId, deviceId);
    },
  );
  deps.ipcMain.handle(
    DEVICE_PICKER_IPC_CHANNELS.cancel,
    async (event, requestId) => {
      deps.authorize(event, DEVICE_PICKER_IPC_CHANNELS.cancel);
      return deps.service.cancel(requestId);
    },
  );
}

/* ───────────────────────────── candidate descriptions ───────────────────────────── */

interface DevicePickerDescription {
  label: string;
  detail?: string;
  boardHint?: string;
}

function rawValue(device: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    const value = device[key];
    if (typeof value === 'string' && value.trim()) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

function textValue(device: Record<string, unknown>, keys: readonly string[]): string {
  const value = rawValue(device, keys);
  return typeof value === 'string' ? value.replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

function hexQuad(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 0xffff) {
    return Math.round(raw).toString(16).toUpperCase().padStart(4, '0');
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^0x[0-9a-f]{1,4}$/i.test(trimmed)) {
      return parseInt(trimmed, 16).toString(16).toUpperCase().padStart(4, '0');
    }
    if (/^[0-9a-f]{1,4}$/i.test(trimmed) && /[a-f]/i.test(trimmed)) {
      return parseInt(trimmed, 16).toString(16).toUpperCase().padStart(4, '0');
    }
  }
  return null;
}

export function guessBoardHint(name: string, vendorHex: string | null, productHex: string | null): string | undefined {
  const lower = name.toLowerCase();
  if (/micro[\s-]*:?bit/.test(lower)) return 'micro:bit';
  if (/spike/.test(lower) || /lego\s*hub/.test(lower)) return 'SPIKE Prime';
  if (/arduino/.test(lower)) return 'Arduino';
  if (vendorHex === '0D28' && productHex === '0204') return 'micro:bit';
  if (vendorHex === '2341' || vendorHex === '2A03') return 'Arduino';
  if (vendorHex === '0694') return 'SPIKE Prime';
  return undefined;
}

/**
 * Builds the display strings for one picker candidate from Electron's raw device record.
 * Returns short strings only — never the raw device object, never `serialNumber`.
 */
export function describeDeviceCandidate(
  device: unknown,
  context: { kind: DevicePickerKind; id: string; index: number },
): DevicePickerDescription {
  const record: Record<string, unknown> =
    device && typeof device === 'object' && !Array.isArray(device) ? (device as Record<string, unknown>) : {};
  const kind = context.kind;
  const fallbackNumber = (typeof context.index === 'number' && Number.isFinite(context.index) ? context.index : 0) + 1;

  if (kind === 'bluetooth') {
    const name = textValue(record, ['deviceName', 'name', 'displayName', 'productName']);
    const hint = guessBoardHint(name, null, null);
    const description: DevicePickerDescription = {
      label: name || `블루투스 기기 ${fallbackNumber}`,
    };
    if (hint) description.boardHint = hint;
    return description;
  }

  const vendorHex = hexQuad(record.vendorId);
  const productHex = hexQuad(record.productId);
  const hardwareId =
    vendorHex || productHex ? `VID ${vendorHex ?? '----'} · PID ${productHex ?? '----'}` : '';

  if (kind === 'serial') {
    const portName = textValue(record, ['portName']);
    const displayName = textValue(record, ['displayName', 'productName', 'name']);
    const label = displayName || portName || `시리얼 포트 ${fallbackNumber}`;
    const detailParts: string[] = [];
    if (portName && portName !== label) detailParts.push(portName);
    if (hardwareId) detailParts.push(hardwareId);
    const hint = guessBoardHint(`${label} ${portName}`, vendorHex, productHex);
    const description: DevicePickerDescription = { label };
    if (detailParts.length > 0) description.detail = detailParts.join(' · ');
    if (hint) description.boardHint = hint;
    return description;
  }

  // usb / hid
  const manufacturer = textValue(record, ['manufacturerName', 'manufacturer']);
  const product = textValue(record, ['productName', 'displayName', 'name', 'deviceName']);
  const fallback = kind === 'usb' ? `USB 장치 ${fallbackNumber}` : `HID 장치 ${fallbackNumber}`;
  const label = product || manufacturer || fallback;
  const detailParts: string[] = [];
  if (manufacturer && manufacturer !== label) detailParts.push(manufacturer);
  if (hardwareId) detailParts.push(hardwareId);
  const hint = guessBoardHint(`${label} ${manufacturer}`, vendorHex, productHex);
  const description: DevicePickerDescription = { label };
  if (detailParts.length > 0) description.detail = detailParts.join(' · ');
  if (hint) description.boardHint = hint;
  return description;
}
