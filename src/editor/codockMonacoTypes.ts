/**
 * Ambient TypeScript definitions injected into Monaco Editor
 * so users get full autocomplete for `codock.*` and Bo-dock SDK v2.0 APIs.
 */
export const CODOCK_MONACO_DTS = `
interface SchoolProfile {
  schoolId: string;
  schoolName: string;
  grade: number;
  classNo: number;
  mode: 'classroom' | 'teacher' | 'student' | string;
  role?: string;
  schoolKind?: string;
}

interface MealOptions {
  offsetDays?: number;
  ymd?: string;
}

interface MealResult {
  ymd: string;
  dateLabel: string;
  schoolName: string;
  dishes: string[];
  calories: string;
  origin: string;
}

interface TimetablePeriod {
  period: number;
  subject: string;
  teacher?: string;
  room?: string;
  changed?: boolean;
}

interface TimetableDayResult {
  grade: number;
  classNo: number;
  weekday: number;
  isWeekend: boolean;
  schoolName: string;
  periods: TimetablePeriod[];
}

interface TimetableWeekResult extends TimetableDayResult {
  offset: number;
  days: TimetablePeriod[][];
}

interface BodockTheme {
  mode: 'dark' | 'light';
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  cardColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
}

interface BodockWidgetSize {
  spanX: number;
  spanY: number;
  sizeClass: 'micro' | 'small' | 'medium' | 'large';
}

interface CodockDualHandlers<T = unknown> {
  /** Bo-dock BDM 호스트 환경에서 실행할 함수 */
  bdm: () => T | Promise<T>;
  /** Standalone(독립 실행) 환경에서 실행할 대체/Node.js 함수 또는 'unsupported' 미지원 팝업 */
  standalone: (() => T | Promise<T>) | 'unsupported';
  /** 미지원 팝업에 표시할 기능 이름 */
  feature?: string;
}

interface CodockRuntimeAPI {
  readonly version: '2.0.0';
  readonly runtime: 'bodock-web' | 'electron' | 'browser-mock';
  readonly env: {
    readonly mode: 'bdm' | 'standalone';
    readonly hostMode: 'full' | 'standalone';
    readonly isBdm: boolean;
    readonly isStandalone: boolean;
    readonly track: 'web' | 'flutter';
    readonly capabilities: Record<string, boolean>;
    can(feature: string): boolean;
  };
  showUnsupportedPopup(feature?: string): void;
  dual<T = unknown>(handlers: CodockDualHandlers<T>): Promise<T | null>;
  toast(message: string, level?: 'info' | 'success' | 'warn' | 'error'): void;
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
    setStyle(id: string, prop: string, value: string): void;
    addClass(id: string, className: string): void;
    removeClass(id: string, className: string): void;
    onClick(id: string, handler: () => void | Promise<void>): void;
    onChange(id: string, handler: (value: string) => void | Promise<void>): void;
  };
  net: {
    fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T>;
    fetchText(url: string, init?: RequestInit): Promise<string>;
  };
  os: {
    clipboardSet(text: string): Promise<void>;
    clipboardGet(): Promise<string>;
  };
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
    getMonthMeals(options?: { year?: number; month?: number }): Promise<{ days: MealResult[] }>;
    getSchedule(options?: { year?: number; month?: number }): Promise<{ events: Array<{ ymd: string; title: string; isHoliday?: boolean }> }>;
  };
  timetable: {
    getToday(options?: { offset?: number; grade?: number; classNo?: number; weekday?: number }): Promise<TimetableDayResult>;
    getWeek(options?: { offset?: number; grade?: number; classNo?: number }): Promise<TimetableWeekResult>;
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
    /** 외부 앱에서 Bo-dock sys-* 모듈 URL을 조회합니다. (예: 'neis', 'class-messaging', 'cloud-core', 'timetable', 'store') */
    getModuleUrl(sysModId: string): string;
    /** 보독 내부(bodockCall) 또는 외부 앱(HTTPS)에서 sys-* 모듈 액션을 호출합니다. */
    call<T = unknown>(sysModId: string, action: string, payload?: Record<string, unknown>): Promise<T>;
  };
  /** 멀티 화면 프로젝트에서 지정한 화면(surface/screen ID)으로 전환합니다. */
  navigateScreen(screenId: string): boolean;
  /** 현재 활성화된 화면 ID를 반환합니다. */
  getCurrentScreen(): string;
}

declare const codock: CodockRuntimeAPI;
interface Window {
  readonly codock: CodockRuntimeAPI;
}
`;
