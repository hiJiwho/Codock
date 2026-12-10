/**
 * Codock Unified Runtime SDK v1.0.0
 * Works seamlessly across:
 *   1. Bo-dock .web.BDM (delegates to window.BodockSDK / webview.sys.BDM)
 *   2. Electron standalone apps (delegates to window.codockDesktop)
 *   3. Local browser preview (automatic localStorage mock fallback)
 */

export interface CodockRuntimeAPI {
  readonly runtime: 'bodock-web' | 'electron' | 'browser-mock';
  toast(message: string, level?: 'info' | 'success' | 'warn' | 'error'): void;
  kv: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
    remove(key: string): Promise<void>;
  };
  ui: {
    getText(id: string): string;
    setText(id: string, text: string): void;
    getValue(id: string): string;
    setValue(id: string, value: string): void;
    setVisible(id: string, visible: boolean): void;
    onClick(id: string, handler: () => void | Promise<void>): void;
  };
  net: {
    fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T>;
  };
  neis: {
    getTodayMeals(): Promise<string[]>;
  };
}

declare global {
  interface Window {
    BodockSDK?: {
      toast?: (msg: string, level?: string) => void;
      kv?: {
        get: (k: string) => Promise<string | null>;
        set: (k: string, v: string) => Promise<void>;
        remove: (k: string) => Promise<void>;
      };
      neis?: {
        getTodayMeals?: () => Promise<string[]>;
      };
    };
    codockDesktop?: {
      toast?: (msg: string, level?: string) => void;
      kvGet?: (k: string) => Promise<string | null>;
      kvSet?: (k: string, v: string) => Promise<void>;
      kvRemove?: (k: string) => Promise<void>;
    };
  }
}

export function createCodockSDK(): CodockRuntimeAPI {
  const hasBodock = typeof window !== 'undefined' && !!window.BodockSDK;
  const hasElectron = typeof window !== 'undefined' && !!window.codockDesktop;
  const runtime: CodockRuntimeAPI['runtime'] = hasBodock
    ? 'bodock-web'
    : hasElectron
      ? 'electron'
      : 'browser-mock';

  const KV_PREFIX = 'codock_kv_';

  return {
    runtime,
    toast(message, level = 'info') {
      if (hasBodock && window.BodockSDK?.toast) {
        window.BodockSDK.toast(message, level);
        return;
      }
      if (hasElectron && window.codockDesktop?.toast) {
        window.codockDesktop.toast(message, level);
        return;
      }
      console.log(`[Codock:${level}] ${message}`);
    },
    kv: {
      async get(key) {
        if (hasBodock && window.BodockSDK?.kv) return window.BodockSDK.kv.get(key);
        if (hasElectron && window.codockDesktop?.kvGet) return window.codockDesktop.kvGet(key);
        return localStorage.getItem(KV_PREFIX + key);
      },
      async set(key, value) {
        if (hasBodock && window.BodockSDK?.kv) return window.BodockSDK.kv.set(key, value);
        if (hasElectron && window.codockDesktop?.kvSet) return window.codockDesktop.kvSet(key, value);
        localStorage.setItem(KV_PREFIX + key, value);
      },
      async remove(key) {
        if (hasBodock && window.BodockSDK?.kv) return window.BodockSDK.kv.remove(key);
        if (hasElectron && window.codockDesktop?.kvRemove) return window.codockDesktop.kvRemove(key);
        localStorage.removeItem(KV_PREFIX + key);
      },
    },
    ui: {
      getText(id) {
        return document.getElementById(id)?.textContent ?? '';
      },
      setText(id, text) {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
      },
      getValue(id) {
        const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
        return el?.value ?? '';
      },
      setValue(id, value) {
        const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
        if (el) el.value = value;
      },
      setVisible(id, visible) {
        const el = document.getElementById(id);
        if (el) el.style.display = visible ? '' : 'none';
      },
      onClick(id, handler) {
        document.getElementById(id)?.addEventListener('click', () => {
          void handler();
        });
      },
    },
    net: {
      async fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
        const res = await fetch(url, init);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as T;
      },
    },
    neis: {
      async getTodayMeals() {
        if (hasBodock && window.BodockSDK?.neis?.getTodayMeals) {
          return window.BodockSDK.neis.getTodayMeals();
        }
        return ['친환경쌀밥', '미역국', '돈까스', '배추김치 (Mock)'];
      },
    },
  };
}
