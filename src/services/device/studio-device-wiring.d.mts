/**
 * studio-device-wiring.d.mts — 타입 선언 (구현: ./studio-device-wiring.mjs)
 * Round 82 (Track 25) — 스튜디오 ↔ codock-device-v1 브리지/어댑터 옵트인 배선.
 */

export type StudioDeviceMode = 'web' | 'flutter';
export type StudioDevicePermission = 'device.ble' | 'device.serial' | 'device.usb';
export type StudioDevicePermissionState = 'prompt' | 'granted' | 'denied' | 'revoked';

export interface StudioDeviceModeResult {
  readonly from: StudioDeviceMode;
  readonly to: StudioDeviceMode;
  readonly changed: boolean;
  readonly sessionPreserved: boolean;
  readonly sessionId: string;
  readonly connectedBoards: readonly string[];
  readonly grantedPermissions?: readonly string[];
  readonly impact?: unknown;
}

export interface StudioDeviceRunClient {
  readonly device: Readonly<Record<string, Readonly<Record<string, (...args: unknown[]) => Promise<unknown>>>>>;
}

export interface StudioDeviceAdapterHandle {
  readonly studioMode: StudioDeviceMode;
  subscribe(listener: (event: unknown) => void): () => void;
  permissionState(permission: string): StudioDevicePermissionState;
  getPermissionSnapshot(): Readonly<Record<string, StudioDevicePermissionState>>;
  setStudioMode(next: string): StudioDeviceModeResult;
  createClient(options?: { signal?: AbortSignal; timeoutMs?: number }): StudioDeviceRunClient;
  dispose(): void;
}

export interface StudioDeviceRunSession {
  readonly runId: string;
  readonly controller: AbortController;
  readonly client: StudioDeviceRunClient;
  readonly runtime: StudioDeviceRunClient;
  abort(): void;
  readonly aborted: boolean;
}

export interface StudioDeviceWiringOptions {
  studioMode?: string;
  promptHandlers?: Record<string, unknown>;
  transportFactory?: (board: string, link: string | null) => unknown;
  reconnectPolicy?: { maxAttempts?: number; windowMs?: number; cooldownMs?: number };
  now?: () => number;
  assessModeSwitch?: (from: StudioDeviceMode, to: StudioDeviceMode) => unknown;
  disposeBridge?: boolean;
}

export interface StudioDeviceRunBindingOptions {
  hostWindow?: unknown;
  popup?: unknown;
  pollMs?: number;
}

export interface StudioDeviceUserMessage {
  readonly code: string;
  readonly message: string;
  readonly retryable?: boolean;
  readonly details?: Record<string, unknown>;
}

export const DEVICE_WIRING_PROTOCOL: string;
export const DEVICE_CALL_MESSAGE_TYPE: string;
export const DEVICE_RESULT_MESSAGE_TYPE: string;
export const DEVICE_PROXY_SCRIPT_ATTR: string;
export const DEVICE_PERMISSION_BADGES: Readonly<{ granted: string; required: string; denied: string }>;
export const DEVICE_NAMESPACE_METHODS: Readonly<Record<string, readonly string[]>>;

export function isStudioDeviceBridgeInjected(): boolean;
export function getStudioDeviceAdapter(): StudioDeviceAdapterHandle | null;
export function injectStudioDeviceBridge(bridge: unknown, options?: StudioDeviceWiringOptions): StudioDeviceAdapterHandle;
export function clearStudioDeviceBridge(): void;
export function subscribeStudioDeviceWiring(listener: () => void): () => void;
export function getStudioDeviceWiringListenerErrorCount(): number;
export function syncStudioDeviceMode(next: string): StudioDeviceModeResult | null;
export function beginStudioDeviceRun(options?: { timeoutMs?: number }): StudioDeviceRunSession | null;
export function injectStudioDeviceProxyScript(html: string, runId: string): string;
export function bindStudioDeviceRun(session: StudioDeviceRunSession | null, options?: StudioDeviceRunBindingOptions): () => void;
export function collectStudioDevicePermissionBadges(extensions: unknown): Record<string, string> | null;
export function applyStudioDevicePermissionBadges<T>(toolbox: T, badges: Record<string, string> | null | undefined): T;
