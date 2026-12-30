/**
 * Codock Unified Runtime SDK v2.0.0
 * Fully aligned with Bo-dock Third-Party Module SDK v2.0.0 (webview.sys.BDM).
 *
 * Works seamlessly across:
 *   1. Bo-dock .web.BDM (delegates to window.BodockSDK / webview.sys.BDM)
 *   2. Electron standalone apps (delegates to window.codockDesktop + Node.js bridge)
 *   3. Local browser preview (automatic localStorage & realistic classroom mock fallback)
 */

import type { BodockMode, BodockWidgetSizeClass } from './bdm-manifest';

export interface SchoolProfile {
  schoolId: string;
  schoolName: string;
  grade: number;
  classNo: number;
  mode: BodockMode | string;
  role?: string;
  schoolKind?: string;
  atptCode?: string;
  sdSchulCode?: string;
  roomId?: string;
}

export interface MealOptions {
  /** Day offset from today (0 = today, 1 = tomorrow, -1 = yesterday). */
  offsetDays?: number;
  /** Optional explicit YYYYMMDD date string. */
  ymd?: string;
}

export interface MealResult {
  ymd: string;
  requestedYmd: string;
  isExactDate: boolean;
  dateLabel: string;
  offsetDays: number;
  schoolName: string;
  dishes: string[];
  calories: string;
  allergies?: string[];
  origin: 'neis' | 'cache' | 'fallback' | 'mock' | string;
  updatedAt?: number;
}

export interface MonthMealsOptions {
  year?: number;
  month?: number;
}

export interface MonthMealsResult {
  year: number;
  month: number;
  schoolName: string;
  days: MealResult[];
  origin: 'neis' | 'cache' | 'mock' | string;
  updatedAt?: number;
}

export interface ScheduleOptions {
  year?: number;
  month?: number;
}

export interface AcademicEvent {
  ymd: string;
  title: string;
  gradeScopes?: number[];
  isHoliday?: boolean;
}

export interface ScheduleResult {
  year: number;
  month: number;
  schoolName: string;
  events: AcademicEvent[];
  origin: 'neis' | 'cache' | 'mock' | string;
  updatedAt?: number;
}

export interface TimetablePeriod {
  period: number;
  subject: string;
  teacher?: string;
  room?: string;
  changed?: boolean;
}

export interface TimetableOptions {
  offset?: number;
  grade?: number;
  classNo?: number;
  weekday?: number;
}

export interface TimetableDayResult {
  grade: number;
  classNo: number;
  weekday: number;
  isWeekend: boolean;
  schoolName: string;
  periods: TimetablePeriod[];
  origin: 'comcigan' | 'neis' | 'cache' | 'mock' | string;
  updatedAt?: number;
}

export interface TimetableWeekResult extends TimetableDayResult {
  offset: number;
  days: TimetablePeriod[][];
}

export interface BodockTheme {
  mode: 'dark' | 'light';
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  cardColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
}

export interface BodockWidgetSize {
  spanX: number;
  spanY: number;
  sizeClass: BodockWidgetSizeClass;
}

export interface NativeBodockSDK {
  readonly version: string;
  readonly isNative: boolean;
  readonly hostMode?: 'full' | 'standalone';
  readonly capabilities?: Record<string, boolean> | string[];
  can?(feature: string): boolean;
  school?: {
    getProfile(): Promise<SchoolProfile>;
  };
  neis?: {
    getMeal?(options?: MealOptions): Promise<MealResult>;
    getMonthMeals?(options?: MonthMealsOptions): Promise<MonthMealsResult>;
    getSchedule?(options?: ScheduleOptions): Promise<ScheduleResult>;
  };
  timetable?: {
    getToday(options?: TimetableOptions): Promise<TimetableDayResult>;
    getWeek(options?: TimetableOptions): Promise<TimetableWeekResult>;
  };
  kv?: {
    get<T = unknown>(key: string): Promise<T | null>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    remove(key: string): Promise<void>;
  };
  storage?: {
    get<T = unknown>(key: string): Promise<T | null>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    remove(key: string): Promise<void>;
    clear(): Promise<void>;
  };
  toast?: {
    show(message: string): Promise<void>;
  } | ((message: string, level?: string) => void);
  theme?: {
    get(): Promise<BodockTheme>;
  };
  widget?: {
    readonly id: string;
    readonly isWidgetMode: boolean;
    getSize(): BodockWidgetSize;
    onResize(listener: (size: BodockWidgetSize) => void): () => void;
    openApp(params?: Record<string, unknown>): Promise<void>;
    requestRefresh(): Promise<void>;
  };
  ui?: {
    toast(message: string): Promise<void>;
    close(): Promise<void>;
  };
}

export interface CodockDualHandlers<T = unknown> {
  /** Bo-dock BDM 호스트 환경에서 실행할 함수 */
  bdm: () => T | Promise<T>;
  /** Standalone(독립 실행) 환경에서 실행할 대체/Node.js 함수 또는 미지원 팝업('unsupported') */
  standalone: (() => T | Promise<T>) | 'unsupported';
  /** 미지원 팝업에 표시할 기능 이름 (선택) */
  feature?: string;
}

export interface CodockRuntimeAPI {
  readonly version: '2.0.0';
  readonly runtime: 'bodock-web' | 'electron' | 'browser-mock';
  readonly env: {
    readonly mode: 'bdm' | 'standalone';
    readonly hostMode: 'full' | 'standalone';
    readonly isBdm: boolean;
    readonly isStandalone: boolean;
    readonly track: 'web';
    readonly capabilities: Record<string, boolean>;
    can(feature: string): boolean;
  };
  /** Standalone 환경에서 Bo-dock 호스트 전용 기능을 호출했을 때 안내 팝업을 표시합니다. */
  showUnsupportedPopup(feature?: string): void;
  /** BDM용 함수와 Standalone용 함수(또는 'unsupported')를 2갈래로 분기 실행합니다. */
  dual<T = unknown>(handlers: CodockDualHandlers<T>): Promise<T | null>;
  toast(message: string, level?: 'info' | 'success' | 'warn' | 'error'): void;
  /** Codock v2 W3: switch active screen in multi-screen apps */
  navigateScreen?(screenId: string): boolean;
  /** Codock v2 W3: return currently active screen id */
  getCurrentScreen?(): string;
  alert(message: string): void;
  delay(ms: number): Promise<void>;
  now(format?: 'time' | 'date' | 'datetime' | 'iso'): string;
  kv: {
    get<T = string>(key: string): Promise<T | null>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    remove(key: string): Promise<void>;
  };
  storage: {
    get<T = unknown>(key: string): Promise<T | null>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    remove(key: string): Promise<void>;
    clear(): Promise<void>;
  };
  theme: {
    get(): Promise<BodockTheme>;
  };
  ui: {
    getText(id: string): string;
    setText(id: string, text: string): void;
    getValue(id: string): string;
    setValue(id: string, value: string): void;
    setVisible(id: string, visible: boolean): void;
    setProgress(id: string, pct: number): void;
    setBg(id: string, color: string): void;
    setImage(id: string, url: string): void;
    setStyle(id: string, prop: string, value: string): void;
    addClass(id: string, className: string): void;
    removeClass(id: string, className: string): void;
    onClick(id: string, handler: () => void | Promise<void>): () => void;
    onChange(id: string, handler: (value: string) => void | Promise<void>): () => void;
    close(): Promise<void>;
  };
  net: {
    fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T>;
    fetchText(url: string, init?: RequestInit): Promise<string>;
    jsonPick(jsonOrObj: unknown, key: string): string;
  };
  os: {
    clipboardSet(text: string): Promise<void>;
    clipboardGet(): Promise<string>;
    openUrl(url: string): void;
  };
  module: {
    open(moduleId: string, params?: Record<string, unknown>): Promise<void>;
  };
  event: {
    emit(topic: string, payload?: unknown): void;
    on(topic: string, handler: (payload: unknown) => void | Promise<void>): () => void;
  };
  /** Electron-only Node.js bridge (gracefully falls back in browser preview). */
  node: {
    readFile(filePath: string): Promise<string>;
    writeFile(filePath: string, content: string): Promise<void>;
    exec(command: string): Promise<{ stdout: string; stderr: string; code: number }>;
    platform(): string;
  };
  school: {
    getProfile(): Promise<SchoolProfile>;
  };
  neis: {
    getMeal(options?: MealOptions): Promise<MealResult>;
    getTodayMeals(): Promise<string[]>;
    getMonthMeals(options?: MonthMealsOptions): Promise<MonthMealsResult>;
    getSchedule(options?: ScheduleOptions): Promise<ScheduleResult>;
  };
  timetable: {
    getToday(options?: TimetableOptions): Promise<TimetableDayResult>;
    getWeek(options?: TimetableOptions): Promise<TimetableWeekResult>;
  };
  widget: {
    readonly id: string;
    readonly isWidgetMode: boolean;
    getSize(): BodockWidgetSize;
    onResize(listener: (size: BodockWidgetSize) => void): () => void;
    openApp(params?: Record<string, unknown>): Promise<void>;
    requestRefresh(): Promise<void>;
  };
  cloud: {
    get<T = unknown>(key: string): Promise<T | null>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    remove(key: string): Promise<void>;
  };
  tbp: {
    call<T = unknown>(action: string, payload?: Record<string, unknown>): Promise<T>;
  };
  sysApi: {
    getModuleUrl(sysModId: string): string;
    call<T = unknown>(sysModId: string, action: string, payload?: Record<string, unknown>): Promise<T>;
  };
}

declare global {
  interface Window {
    BodockSDK?: NativeBodockSDK;
    codockDesktop?: {
      toast?: (msg: string, level?: string) => void;
      kvGet?: (k: string) => Promise<string | null>;
      kvSet?: (k: string, v: string) => Promise<void>;
      kvRemove?: (k: string) => Promise<void>;
      nodeReadFile?: (p: string) => Promise<string>;
      nodeWriteFile?: (p: string, content: string) => Promise<void>;
      nodeExec?: (cmd: string) => Promise<{ stdout: string; stderr: string; code: number }>;
      platform?: string;
    };
  }
}

function formatYmd(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

const DEFAULT_DARK_THEME: BodockTheme = {
  mode: 'dark',
  accentColor: '#3B82F6',
  backgroundColor: '#0A0D14',
  surfaceColor: '#111827',
  cardColor: '#1E293B',
  textColor: '#F8FAFC',
  mutedTextColor: '#94A3B8',
  borderColor: '#334155',
};

const FORBIDDEN_CAPABILITY_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function normalizeCapabilities(
  caps: NativeBodockSDK['capabilities']
): Record<string, boolean> {
  if (!caps) return Object.create(null) as Record<string, boolean>;
  if (Array.isArray(caps)) {
    const out = Object.create(null) as Record<string, boolean>;
    for (const item of caps) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      if (trimmed && !FORBIDDEN_CAPABILITY_KEYS.has(trimmed)) out[trimmed] = true;
    }
    return out;
  }
  if (typeof caps === 'object') {
    const out = Object.create(null) as Record<string, boolean>;
    for (const [k, v] of Object.entries(caps)) {
      if (!FORBIDDEN_CAPABILITY_KEYS.has(k)) out[k] = Boolean(v);
    }
    return out;
  }
  return Object.create(null) as Record<string, boolean>;
}

export function resolveBodockHostMode(
  sdk: NativeBodockSDK | undefined | null
): 'full' | 'standalone' {
  if (!sdk) return 'standalone';
  if (sdk.hostMode === 'standalone') return 'standalone';
  if (sdk.hostMode === 'full') return 'full';
  // Legacy kernel without hostMode field defaults to 'full'
  return 'full';
}

export function canHostFeature(
  sdk: NativeBodockSDK | undefined | null,
  feature: string
): boolean {
  if (!sdk) return false;
  const normalizedFeature = typeof feature === 'string' ? feature.trim() : '';
  if (!normalizedFeature || FORBIDDEN_CAPABILITY_KEYS.has(normalizedFeature)) {
    return false;
  }
  if (typeof sdk.can === 'function') {
    try {
      return Boolean(sdk.can(normalizedFeature));
    } catch {
      return false;
    }
  }
  if (Array.isArray(sdk.capabilities)) {
    return sdk.capabilities.some(
      (c) => typeof c === 'string' && c.trim() === normalizedFeature && !FORBIDDEN_CAPABILITY_KEYS.has(c.trim())
    );
  }
  if (sdk.capabilities && typeof sdk.capabilities === 'object') {
    return (
      Object.prototype.hasOwnProperty.call(sdk.capabilities, normalizedFeature) &&
      Boolean(sdk.capabilities[normalizedFeature])
    );
  }
  // Legacy kernel without capabilities/can assumes full host capabilities only when hostMode === 'full'
  return resolveBodockHostMode(sdk) === 'full';
}

const DEFAULT_SDK_FETCH_TIMEOUT_MS = 15_000;

// CDK-R90-02 (U4): <input type="checkbox"> keeps its form-submission string in `.value`
// (unrelated to the checked state). Match the Web runtime contract: getValue → String(checked),
// setValue → only true/'true'/1/'1'/on switches the box on (everything else switches it off).
const TRUTHY_SWITCH_VALUES = new Set(['true', '1', 'on']);

function isTruthySwitchValue(value: unknown): boolean {
  return TRUTHY_SWITCH_VALUES.has(String(value ?? '').trim().toLowerCase());
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = DEFAULT_SDK_FETCH_TIMEOUT_MS
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const callerSignal = init?.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export function createCodockSDK(): CodockRuntimeAPI {
  const rawBodock = typeof window !== 'undefined' ? window.BodockSDK : undefined;
  const hasBodockBridge = Boolean(rawBodock);
  const hostMode = resolveBodockHostMode(rawBodock);
  const hasBodock = hostMode === 'full';
  const hostCapabilities = normalizeCapabilities(rawBodock?.capabilities);
  const hasElectron = typeof window !== 'undefined' && !!window.codockDesktop;
  const runtime: CodockRuntimeAPI['runtime'] = hasBodock
    ? 'bodock-web'
    : hasElectron
      ? 'electron'
      : 'browser-mock';

  const KV_PREFIX = 'codock_kv_';
  const STORAGE_PREFIX = 'codock_storage_';
  const eventListeners = new Map<string, Set<(payload: unknown) => void | Promise<void>>>();

  const win = typeof window !== 'undefined' ? window : undefined;
  const searchParams = win ? new URLSearchParams(win.location?.search ?? '') : null;
  const hashQuery = (() => {
    const h = win?.location?.hash ?? '';
    const qIdx = h.indexOf('?');
    return qIdx >= 0 ? new URLSearchParams(h.slice(qIdx + 1)) : null;
  })();
  const memStorage = new Map<string, string>();
  const safeStorage = {
    getItem(key: string): string | null {
      if (memStorage.has(key)) {
        return memStorage.get(key) ?? null;
      }
      try {
        return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
      } catch {
        return memStorage.get(key) ?? null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(key, value);
          memStorage.delete(key);
          return;
        }
      } catch {
        // opaque origin / sandboxed iframe / quota fallback
      }
      memStorage.set(key, value);
    },
    removeItem(key: string): void {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(key);
        }
      } catch {
        // ignore
      }
      memStorage.delete(key);
    },
    keys(): string[] {
      const merged = new Set<string>(memStorage.keys());
      try {
        if (typeof localStorage !== 'undefined') {
          if (typeof localStorage.length === 'number' && typeof localStorage.key === 'function') {
            for (let i = 0; i < localStorage.length; i += 1) {
              const k = localStorage.key(i);
              if (k !== null) merged.add(k);
            }
          } else {
            for (const k of Object.keys(localStorage)) merged.add(k);
          }
        }
      } catch {
        // ignore
      }
      return Array.from(merged);
    },
  };
  const widgetId =
    (hasBodock ? win?.BodockSDK?.widget?.id : undefined) ??
    searchParams?.get('widget') ??
    hashQuery?.get('widget') ??
    'default';
  const isWidgetMode =
    (hasBodock ? win?.BodockSDK?.widget?.isWidgetMode : undefined) ??
    (Boolean((win as unknown as { __BODOCK_WIDGET_MODE__?: unknown })?.__BODOCK_WIDGET_MODE__) ||
      searchParams?.get('mode') === 'widget' ||
      searchParams?.get('bodock_mode') === 'widget' ||
      hashQuery?.get('mode') === 'widget' ||
      hashQuery?.get('bodock_mode') === 'widget');

  const getMealImpl = async (options?: MealOptions): Promise<MealResult> => {
    if (hasBodock && window.BodockSDK?.neis?.getMeal) {
      return window.BodockSDK.neis.getMeal(options);
    }
    const offset = options?.offsetDays ?? 0;
    const ymd = options?.ymd ?? formatYmd(offset);
    return {
      ymd,
      requestedYmd: ymd,
      isExactDate: true,
      dateLabel: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`,
      offsetDays: offset,
      schoolName: '보독샘플고등학교',
      dishes: ['친환경쌀밥', '소고기미역국', '수제등심돈까스', '배추김치', '샤인머스캣'],
      calories: '785.4 Kcal',
      origin: 'mock',
      updatedAt: Date.now(),
    };
  };

  const warnUnsupportedInBodock = (apiName: string): void => {
    const msg = `[${apiName}] 보독 컨테이너에서 지원되지 않음`;
    console.warn(`[Codock] ${msg}`);
    if (hasBodock && window.BodockSDK?.toast) {
      if (typeof window.BodockSDK.toast === 'function') {
        window.BodockSDK.toast(msg, 'warn');
      } else {
        void window.BodockSDK.toast.show(msg);
      }
    }
  };

  const showUnsupportedPopupImpl = (feature?: string): void => {
    const label = feature && String(feature).trim() ? `${String(feature).trim()} 기능은 ` : '이 기능은 ';
    const msg = `${label}Bo-dock BDM 환경 전용입니다. 독립 실행(Standalone) 앱에서는 지원되지 않습니다.`;
    if (typeof document !== 'undefined' && document.body) {
      const existing = document.getElementById('codock-unsupported-dialog');
      if (existing) existing.remove();
      const backdrop = document.createElement('div');
      backdrop.id = 'codock-unsupported-dialog';
      backdrop.setAttribute('role', 'alertdialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.style.cssText =
        'position:fixed;inset:0;z-index:999999;background:rgba(15,23,42,0.55);display:flex;align-items:center;justify-content:center;padding:16px;';
      const card = document.createElement('div');
      card.style.cssText =
        'max-width:380px;width:100%;background:#0F172A;color:#F8FAFC;border:1px solid #334155;border-radius:14px;padding:18px;box-shadow:0 16px 40px rgba(0,0,0,0.45);font-family:system-ui,-apple-system,sans-serif;';
      const title = document.createElement('div');
      title.textContent = '지원되지 않는 기능 (Standalone)';
      title.style.cssText = 'font-size:15px;font-weight:700;margin-bottom:8px;color:#FBBF24;';
      const body = document.createElement('div');
      body.textContent = msg;
      body.style.cssText = 'font-size:13px;line-height:1.5;color:#CBD5E1;margin-bottom:14px;';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '확인';
      btn.style.cssText =
        'width:100%;padding:9px 12px;border-radius:8px;border:none;background:#2563EB;color:#FFFFFF;font-weight:700;cursor:pointer;';
      const close = () => backdrop.remove();
      btn.onclick = close;
      backdrop.onclick = (e) => {
        if (e.target === backdrop) close();
      };
      card.append(title, body, btn);
      backdrop.appendChild(card);
      document.body.appendChild(backdrop);
      btn.focus?.();
      return;
    }
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(msg);
      return;
    }
    console.warn('[Codock:unsupported]', msg);
  };

  const sdk: CodockRuntimeAPI = {
    version: '2.0.0',
    runtime,
    env: {
      mode: hasBodock ? 'bdm' : 'standalone',
      hostMode,
      isBdm: hasBodock,
      isStandalone: !hasBodock,
      track: 'web',
      capabilities: hostCapabilities,
      can(feature: string): boolean {
        return canHostFeature(rawBodock, feature);
      },
    },
    showUnsupportedPopup: showUnsupportedPopupImpl,
    async dual<T = unknown>(handlers: CodockDualHandlers<T>): Promise<T | null> {
      if (!handlers || typeof handlers.bdm !== 'function') {
        throw new Error('codock.dual({ bdm, standalone })에는 BDM 실행용 bdm 함수가 필요합니다.');
      }
      if (handlers.standalone !== 'unsupported' && typeof handlers.standalone !== 'function') {
        throw new Error(
          'codock.dual({ bdm, standalone })에는 Standalone 실행용 함수 또는 "unsupported"가 필요합니다.'
        );
      }
      if (hasBodock) {
        return await handlers.bdm();
      }
      if (handlers.standalone === 'unsupported') {
        showUnsupportedPopupImpl(handlers.feature);
        return null;
      }
      return await handlers.standalone();
    },
    toast(message, level = 'info') {
      if (hasBodockBridge && window.BodockSDK?.toast) {
        if (typeof window.BodockSDK.toast === 'function') {
          window.BodockSDK.toast(message, level);
        } else {
          void window.BodockSDK.toast.show(message);
        }
        return;
      }
      if (hasElectron && window.codockDesktop?.toast) {
        window.codockDesktop.toast(message, level);
        return;
      }
      console.log(`[Codock:${level}] ${message}`);
    },
    alert(message) {
      if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(message);
        return;
      }
      console.warn(`[Codock:alert] ${message}`);
    },
    delay(ms) {
      const numericMs = Number(ms);
      const safeMs = Number.isFinite(numericMs) ? Math.max(0, numericMs) : 0;
      return new Promise((resolve) => setTimeout(resolve, safeMs));
    },
    now(format = 'datetime') {
      const d = new Date();
      if (format === 'iso') return d.toISOString();
      if (format === 'date') return d.toLocaleDateString('ko-KR');
      if (format === 'time') return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      return d.toLocaleString('ko-KR');
    },
    kv: {
      async get<T = string>(key: string): Promise<T | null> {
        if (hasBodockBridge && window.BodockSDK?.kv) return window.BodockSDK.kv.get<T>(key);
        if (hasElectron && window.codockDesktop?.kvGet) {
          return (await window.codockDesktop.kvGet(key)) as T | null;
        }
        const raw = safeStorage.getItem(KV_PREFIX + key);
        if (raw === null) return null;
        try {
          return JSON.parse(raw) as T;
        } catch {
          return raw as unknown as T;
        }
      },
      async set<T = unknown>(key: string, value: T): Promise<void> {
        if (hasBodockBridge && window.BodockSDK?.kv) return window.BodockSDK.kv.set(key, value);
        let serialized: string;
        try {
          serialized = typeof value === 'string' ? value : (JSON.stringify(value) ?? 'null');
        } catch {
          return;
        }
        if (hasElectron && window.codockDesktop?.kvSet) {
          return window.codockDesktop.kvSet(key, serialized);
        }
        safeStorage.setItem(KV_PREFIX + key, serialized);
      },
      async remove(key: string): Promise<void> {
        if (hasBodockBridge && window.BodockSDK?.kv) return window.BodockSDK.kv.remove(key);
        if (hasElectron && window.codockDesktop?.kvRemove) return window.codockDesktop.kvRemove(key);
        safeStorage.removeItem(KV_PREFIX + key);
      },
    },
    storage: {
      async get<T = unknown>(key: string): Promise<T | null> {
        if (hasBodock && window.BodockSDK?.storage) return window.BodockSDK.storage.get<T>(key);
        const raw = safeStorage.getItem(STORAGE_PREFIX + key);
        if (raw === null) return null;
        try {
          return JSON.parse(raw) as T;
        } catch {
          return raw as unknown as T;
        }
      },
      async set<T = unknown>(key: string, value: T): Promise<void> {
        if (hasBodock && window.BodockSDK?.storage) return window.BodockSDK.storage.set(key, value);
        try {
          safeStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value) ?? 'null');
        } catch {
          // ignore non-serializable values
        }
      },
      async remove(key: string): Promise<void> {
        if (hasBodock && window.BodockSDK?.storage) return window.BodockSDK.storage.remove(key);
        safeStorage.removeItem(STORAGE_PREFIX + key);
      },
      async clear(): Promise<void> {
        if (hasBodock && window.BodockSDK?.storage) return window.BodockSDK.storage.clear();
        safeStorage.keys()
          .filter((k) => k.startsWith(STORAGE_PREFIX))
          .forEach((k) => safeStorage.removeItem(k));
      },
    },
    theme: {
      async get(): Promise<BodockTheme> {
        if (hasBodock && window.BodockSDK?.theme) return window.BodockSDK.theme.get();
        return DEFAULT_DARK_THEME;
      },
    },
    ui: {
      getText(id) {
        return (typeof document !== 'undefined' ? document.getElementById(id)?.textContent : null) ?? '';
      },
      setText(id, text) {
        const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
        if (el) el.textContent = text;
      },
      getValue(id) {
        const el = (typeof document !== 'undefined' ? document.getElementById(id) : null) as HTMLInputElement | HTMLTextAreaElement | null;
        if (!el) return '';
        return el.type === 'checkbox' ? String((el as HTMLInputElement).checked) : (el.value ?? '');
      },
      setValue(id, value) {
        const el = (typeof document !== 'undefined' ? document.getElementById(id) : null) as HTMLInputElement | HTMLTextAreaElement | null;
        if (!el) return;
        if (el.type === 'checkbox') {
          (el as HTMLInputElement).checked = isTruthySwitchValue(value);
          return;
        }
        el.value = value;
      },
      setVisible(id, visible) {
        const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
        if (el) el.style.display = visible ? '' : 'none';
      },
      setProgress(id, pct) {
        const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
        if (!el) return;
        const numericPct = Number(pct);
        const clamped = Number.isFinite(numericPct) ? Math.max(0, Math.min(100, numericPct)) : 0;
        if (el instanceof HTMLProgressElement) {
          el.max = 100;
          el.value = clamped;
        } else {
          el.style.width = `${clamped}%`;
        }
        el.setAttribute('aria-valuenow', String(clamped));
        el.setAttribute('data-progress', String(clamped));
      },
      setBg(id, color) {
        const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
        const v = String(color ?? '').trim();
        const vu = (() => {
          if (!v.includes('/*')) return v;
          let out = '';
          let i = 0;
          while (i < v.length) {
            const st = v.indexOf('/*', i);
            if (st === -1) { out += v.slice(i); break; }
            out += v.slice(i, st);
            const en = v.indexOf('*/', st + 2);
            if (en === -1) break;
            i = en + 2;
          }
          return out;
        })();
        if (
          !el ||
          !v ||
          /[;{}\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(v) ||
          /(?:url|image-set|-webkit-image-set|src|cross-fade|element|paint|expression|@import)\s*\(?/i.test(vu) ||
          /(?:javascript|vbscript|data|blob|filesystem|electron|ftp|chrome)\s*:/i.test(vu)
        ) {
          return;
        }
        el.style.backgroundColor = v;
      },
      setImage(id, url) {
        const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
        if (!el || typeof url !== 'string') return;
        const trimmed = url.trim();
        if (!trimmed || /[\r\n\0]/.test(trimmed)) return;
        if (/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(trimmed)) return;
        if (/^[\\/]{2}/.test(trimmed)) return;
        if (/^(?:javascript|vbscript|file|blob|filesystem|electron|ftp|chrome):/i.test(trimmed)) return;
        if (
          /^data:/i.test(trimmed) &&
          !/^data:image\/(?:png|jpe?g|webp|gif|bmp|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
        ) {
          return;
        }
        if (el instanceof HTMLImageElement) {
          el.src = trimmed;
        } else {
          el.style.backgroundImage = `url(${JSON.stringify(trimmed)})`;
        }
      },
      setStyle(id, prop, value) {
        const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
        const p = String(prop ?? '').trim().toLowerCase();
        const v = String(value ?? '').trim();
        const vu = (() => {
          if (!v.includes('/*')) return v;
          let out = '';
          let i = 0;
          while (i < v.length) {
            const st = v.indexOf('/*', i);
            if (st === -1) { out += v.slice(i); break; }
            out += v.slice(i, st);
            const en = v.indexOf('*/', st + 2);
            if (en === -1) break;
            i = en + 2;
          }
          return out;
        })();
        if (
          !el ||
          !/^[a-z-]+$/.test(p) ||
          p === 'behavior' ||
          p === '-moz-binding' ||
          !v ||
          /[;{}\\\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\uD800-\uDFFF]/.test(v) ||
          /(?:url|image-set|-webkit-image-set|src|cross-fade|element|paint|expression|@import)\s*\(?/i.test(vu) ||
          /(?:javascript|vbscript|data|blob|filesystem|electron|ftp|chrome)\s*:/i.test(vu)
        ) {
          return;
        }
        el.style.setProperty(p, v);
      },
      addClass(id, className) {
        if (typeof document === 'undefined' || typeof className !== 'string') return;
        const token = className.trim();
        if (!token || /\s/.test(token)) return;
        document.getElementById(id)?.classList.add(token);
      },
      removeClass(id, className) {
        if (typeof document === 'undefined' || typeof className !== 'string') return;
        const token = className.trim();
        if (!token || /\s/.test(token)) return;
        document.getElementById(id)?.classList.remove(token);
      },
      onClick(id, handler) {
        if (typeof document === 'undefined') return () => {};
        const el = document.getElementById(id);
        if (!el) return () => {};
        const listener = () => {
          void Promise.resolve().then(() => handler()).catch(() => {
            // prevent unhandled rejection from async click handlers (CDK-R60-07)
          });
        };
        el.addEventListener('click', listener);
        return () => el.removeEventListener('click', listener);
      },
      onChange(id, handler) {
        const el = (typeof document !== 'undefined' ? document.getElementById(id) : null) as HTMLInputElement | HTMLTextAreaElement | null;
        if (!el) return () => {};
        const listener = () => {
          // CDK-R91-03: a checkbox reports String(el.checked) ('true'/'false') — the same value as
          // ui.getValue() (CDK-R90-02) and the Web runtime readVal() — instead of the HTML default
          // el.value ('on'). Non-checkbox elements keep the exact R90 line below untouched.
          if (el.type === 'checkbox') {
            const checked = String((el as HTMLInputElement).checked);
            void Promise.resolve().then(() => handler(checked)).catch(() => {
              // prevent unhandled rejection from async change handlers (CDK-R60-07)
            });
            return;
          }
          void Promise.resolve().then(() => handler(el.value)).catch(() => {
            // prevent unhandled rejection from async change handlers (CDK-R60-07)
          });
        };
        el.addEventListener('input', listener);
        return () => el.removeEventListener('input', listener);
      },
      async close() {
        if (hasBodock && window.BodockSDK?.ui?.close) {
          return window.BodockSDK.ui.close();
        }
        console.log('[Codock:ui.close]');
      },
    },
    net: {
      async fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
        const res = await fetchWithTimeout(url, init);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as T;
      },
      async fetchText(url: string, init?: RequestInit): Promise<string> {
        const res = await fetchWithTimeout(url, init);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      },
      jsonPick(jsonOrObj: unknown, key: string): string {
        const trimmedKey = String(key ?? '').trim();
        if (!trimmedKey) return '';
        let data: unknown = jsonOrObj;
        if (typeof data === 'string') {
          try {
            data = JSON.parse(data);
          } catch {
            return '';
          }
        }
        if (data == null || typeof data !== 'object') return '';
        let current: unknown = data;
        for (const segment of trimmedKey.split('.')) {
          if (
            !segment ||
            segment === '__proto__' ||
            segment === 'constructor' ||
            segment === 'prototype' ||
            current == null ||
            typeof current !== 'object'
          ) {
            return '';
          }
          if (!Object.prototype.hasOwnProperty.call(current, segment)) return '';
          current = (current as Record<string, unknown>)[segment];
        }
        if (current == null) return '';
        return typeof current === 'object' ? JSON.stringify(current) : String(current);
      },
    },
    os: {
      async clipboardSet(text: string): Promise<void> {
        if (hasBodock) {
          warnUnsupportedInBodock('os.clipboardSet');
          return;
        }
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard) {
            await navigator.clipboard.writeText(text);
          }
        } catch {
          console.warn('[Codock] 클립보드 쓰기 권한이 거부되었거나 지원되지 않습니다.');
        }
      },
      async clipboardGet(): Promise<string> {
        if (hasBodock) {
          warnUnsupportedInBodock('os.clipboardGet');
          return '';
        }
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard) {
            return await navigator.clipboard.readText();
          }
        } catch {
          console.warn('[Codock] 클립보드 읽기 권한이 거부되었거나 지원되지 않습니다.');
        }
        return '';
      },
      openUrl(url: string): void {
        if (hasBodock) {
          warnUnsupportedInBodock('os.openUrl');
          return;
        }
        try {
          const parsed = new URL(String(url));
          if (!['https:', 'http:', 'mailto:', 'bodock:', 'boardest:'].includes(parsed.protocol)) {
            console.warn(`[Codock] 허용되지 않은 URL 스킴입니다: ${parsed.protocol}`);
            return;
          }
          if (typeof window !== 'undefined' && typeof window.open === 'function') {
            const opened = window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
            if (!opened) {
              console.warn('[Codock] 팝업이 차단되었습니다. 브라우저 팝업 설정을 확인해 주세요.');
            }
          }
        } catch {
          console.warn(`[Codock] 유효하지 않은 URL입니다: ${url}`);
        }
      },
    },
    module: {
      async open(moduleId: string, params?: Record<string, unknown>): Promise<void> {
        if (hasBodock) {
          warnUnsupportedInBodock(`module.open(${moduleId})`);
          return;
        }
        console.log('[Codock:module.open]', moduleId, params ?? {});
      },
    },
    event: {
      emit(topic: string, payload?: unknown): void {
        if (hasBodock) {
          warnUnsupportedInBodock('event.emit');
          return;
        }
        const listeners = eventListeners.get(topic);
        if (listeners) {
          for (const fn of Array.from(listeners)) {
            try {
              void Promise.resolve(fn(payload)).catch(() => {
                // ignore async listener errors (CDK-R60-07)
              });
            } catch {
              // ignore listener errors
            }
          }
        }
        if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent(`codock:event:${topic}`, { detail: payload }));
        }
      },
      on(topic: string, handler: (payload: unknown) => void | Promise<void>): () => void {
        if (hasBodock) {
          warnUnsupportedInBodock('event.on');
          return () => undefined;
        }
        let listeners = eventListeners.get(topic);
        if (!listeners) {
          listeners = new Set();
          eventListeners.set(topic, listeners);
        }
        listeners.add(handler);
        return () => {
          listeners?.delete(handler);
          if (listeners && listeners.size === 0) {
            eventListeners.delete(topic);
          }
        };
      },
    },
    node: {
      async readFile(filePath: string): Promise<string> {
        if (hasElectron && window.codockDesktop?.nodeReadFile) {
          return window.codockDesktop.nodeReadFile(filePath);
        }
        throw new Error('codock.node.readFile은 Electron 데스크톱 앱에서만 사용할 수 있습니다.');
      },
      async writeFile(filePath: string, content: string): Promise<void> {
        if (hasElectron && window.codockDesktop?.nodeWriteFile) {
          return window.codockDesktop.nodeWriteFile(filePath, content);
        }
        throw new Error('codock.node.writeFile은 Electron 데스크톱 앱에서만 사용할 수 있습니다.');
      },
      async exec(command: string): Promise<{ stdout: string; stderr: string; code: number }> {
        if (hasElectron && window.codockDesktop?.nodeExec) {
          return window.codockDesktop.nodeExec(command);
        }
        throw new Error('codock.node.exec는 Electron 데스크톱 앱에서만 사용할 수 있습니다.');
      },
      platform(): string {
        if (hasElectron && window.codockDesktop?.platform) return window.codockDesktop.platform;
        return typeof navigator !== 'undefined' ? navigator.platform : 'web';
      },
    },
    school: {
      async getProfile(): Promise<SchoolProfile> {
        if (hasBodock && window.BodockSDK?.school) return window.BodockSDK.school.getProfile();
        return {
          schoolId: 'mock-school-01',
          schoolName: '보독샘플고등학교',
          grade: 2,
          classNo: 3,
          mode: 'classroom',
          role: 'teacher',
          schoolKind: '고등학교',
        };
      },
    },
    neis: {
      getMeal: getMealImpl,
      async getTodayMeals(): Promise<string[]> {
        const meal = await getMealImpl({ offsetDays: 0 });
        return meal.dishes;
      },
      async getMonthMeals(options?: MonthMealsOptions): Promise<MonthMealsResult> {
        if (hasBodock && window.BodockSDK?.neis?.getMonthMeals) {
          return window.BodockSDK.neis.getMonthMeals(options);
        }
        const now = new Date();
        const today = await getMealImpl({ offsetDays: 0 });
        return {
          year: options?.year ?? now.getFullYear(),
          month: options?.month ?? now.getMonth() + 1,
          schoolName: today.schoolName,
          days: [today],
          origin: 'mock',
          updatedAt: Date.now(),
        };
      },
      async getSchedule(options?: ScheduleOptions): Promise<ScheduleResult> {
        if (hasBodock && window.BodockSDK?.neis?.getSchedule) {
          return window.BodockSDK.neis.getSchedule(options);
        }
        const now = new Date();
        return {
          year: options?.year ?? now.getFullYear(),
          month: options?.month ?? now.getMonth() + 1,
          schoolName: '보독샘플고등학교',
          events: [
            { ymd: formatYmd(0), title: '학급 자치회 (Mock)', isHoliday: false },
            { ymd: formatYmd(3), title: '수행평가 마감 (Mock)', isHoliday: false },
          ],
          origin: 'mock',
          updatedAt: Date.now(),
        };
      },
    },
    timetable: {
      async getToday(options?: TimetableOptions): Promise<TimetableDayResult> {
        if (hasBodock && window.BodockSDK?.timetable) {
          return window.BodockSDK.timetable.getToday(options);
        }
        return {
          grade: options?.grade ?? 2,
          classNo: options?.classNo ?? 3,
          weekday: options?.weekday ?? Math.min(Math.max(new Date().getDay(), 1), 5),
          isWeekend: false,
          schoolName: '보독샘플고등학교',
          periods: [
            { period: 1, subject: '국어', teacher: '김교사' },
            { period: 2, subject: '수학', teacher: '이교사' },
            { period: 3, subject: '영어', teacher: '박교사' },
            { period: 4, subject: '정보', teacher: '최교사' },
          ],
          origin: 'mock',
          updatedAt: Date.now(),
        };
      },
      async getWeek(options?: TimetableOptions): Promise<TimetableWeekResult> {
        if (hasBodock && window.BodockSDK?.timetable) {
          return window.BodockSDK.timetable.getWeek(options);
        }
        const today = await this.getToday(options);
        return {
          ...today,
          offset: options?.offset ?? 0,
          days: [today.periods, today.periods, today.periods, today.periods, today.periods],
        };
      },
    },
    widget: {
      id: widgetId,
      isWidgetMode,
      getSize(): BodockWidgetSize {
        if (hasBodock && window.BodockSDK?.widget) return window.BodockSDK.widget.getSize();
        return { spanX: 2, spanY: 2, sizeClass: 'medium' };
      },
      onResize(listener: (size: BodockWidgetSize) => void): () => void {
        if (hasBodock && window.BodockSDK?.widget) return window.BodockSDK.widget.onResize(listener);
        return () => undefined;
      },
      async openApp(params?: Record<string, unknown>): Promise<void> {
        if (hasBodock && window.BodockSDK?.widget) return window.BodockSDK.widget.openApp(params);
        console.log('[Codock:widget.openApp]', params ?? {});
      },
      async requestRefresh(): Promise<void> {
        if (hasBodock && window.BodockSDK?.widget) return window.BodockSDK.widget.requestRefresh();
        console.log('[Codock:widget.requestRefresh]');
      },
    },
    cloud: {
      async get<T = unknown>(key: string): Promise<T | null> {
        return await sdk.sysApi.call<T | null>('cloud-core', 'get', { key });
      },
      async set<T = unknown>(key: string, value: T): Promise<void> {
        await sdk.sysApi.call('cloud-core', 'set', { key, value });
      },
      async remove(key: string): Promise<void> {
        await sdk.sysApi.call('cloud-core', 'remove', { key });
      },
    },
    tbp: {
      async call<T = unknown>(action: string, payload?: Record<string, unknown>): Promise<T> {
        return await sdk.sysApi.call<T>('sys-tbp', action, payload);
      },
    },
    sysApi: {
      /**
       * 외부 독립 앱(Electron/Web)에서도 Bo-dock sys-* 모듈 API를 호출할 수 있는 표준 브리지.
       * @param sysModId 예: 'neis' | 'auth' | 'class-messaging' | 'cloud-core' | 'sys-tbp' | 'timetable' | 'store'
       */
      getModuleUrl(sysModId: string): string {
        if (sysModId === 'store') return 'https://store.753210.xyz';
        const clean = String(sysModId ?? '').trim().toLowerCase();
        if (clean === 'store') return 'https://store.753210.xyz';
        if (
          clean.length > 63 ||
          !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(clean) ||
          /^(?:constructor|prototype|tostring|valueof|hasownproperty)$/.test(clean)
        ) {
          throw new Error(`유효하지 않은 sysModId입니다: ${sysModId}`);
        }
        return `https://${clean}.sys.mod.bodock.753210.xyz`;
      },
      async call<T = unknown>(sysModId: string, action: string, payload?: Record<string, unknown>): Promise<T> {
        const cleanModId = String(sysModId ?? '').trim().toLowerCase();
        const bannedKeys = /^(?:__proto__|constructor|prototype|tostring|valueof|hasownproperty)$/i;
        if (!cleanModId || cleanModId.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(cleanModId) || bannedKeys.test(cleanModId)) {
          throw new Error(`유효하지 않은 sysModId입니다: ${sysModId}`);
        }
        const cleanAction = String(action ?? '').trim();
        if (!cleanAction || !/^[a-zA-Z0-9_-]+$/.test(cleanAction) || bannedKeys.test(cleanAction)) {
          throw new Error(`유효하지 않은 sysApi action입니다: ${action}`);
        }
        const channel = `${cleanModId}.${cleanAction}`;
        if (hasBodock && (window as unknown as { bodockCall?: (a: string, p: string) => Promise<string> }).bodockCall) {
          const raw = await (window as unknown as { bodockCall: (a: string, p: string) => Promise<string> }).bodockCall(
            'ipc.call',
            JSON.stringify({ channel, payload: payload ?? {} }),
          );
          if (raw === null || raw === undefined || raw === '') {
            return null as T;
          }
          let parsed: unknown = raw;
          if (typeof raw === 'string') {
            try {
              parsed = JSON.parse(raw);
            } catch {
              return raw as unknown as T;
            }
          }
          if (parsed && typeof parsed === 'object') {
            const obj = parsed as { ok?: unknown; code?: unknown; data?: T };
            if (obj.ok === false) {
              if (obj.code === 'E_HOST_API_UNAVAILABLE') {
                showUnsupportedPopupImpl(channel);
              }
              return null as T;
            }
            if ('data' in obj) {
              return obj.data as T;
            }
          }
          return parsed as T;
        }
        const url = `${this.getModuleUrl(cleanModId)}/api/${encodeURIComponent(cleanAction)}`;
        const res = await fetchWithTimeout(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload ?? {}),
        });
        if (!res.ok) throw new Error(`sysApi(${sysModId}.${action}) HTTP ${res.status}`);
        try {
          return (await res.json()) as T;
        } catch {
          throw new Error(`sysApi(${sysModId}.${action}) 응답 JSON 파싱 실패`);
        }
      },
    },
  };
  return sdk;
}
