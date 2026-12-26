import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { TunnelShell } from './panels/TunnelShell';
import { isTunnelShellRequest } from '../sdk/tunnel-shell';
import { clearLocalDraftStorage } from '../sdk/project-resilience';
import { redactErrorText } from './utils/errorRedaction';
import './styles/studio.css';

interface ErrorBoundaryState {
  error: Error | null;
}

class CodockErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    if (error instanceof Error) return { error: CodockErrorBoundary.redactErrorInstance(error) };
    let msg = '예기치 않은 렌더링 오류가 발생했습니다.';
    if (typeof error === 'string' && error.trim()) {
      msg = error;
    } else if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
      msg = (error as { message: string }).message || msg;
    } else if (error !== null && error !== undefined) {
      try {
        const s = String(error);
        if (s && s !== '[object Object]') msg = s;
      } catch {
        // null-prototype object
      }
    }
    msg = redactErrorText(msg);
    if (error && typeof error === 'object' && typeof (error as { name?: unknown }).name === 'string') {
      const rawName = (error as { name: string }).name.trim();
      if (rawName) {
        const normalized = new Error(msg);
        normalized.name = rawName;
        return { error: normalized };
      }
    }
    return { error: new Error(msg) };
  }

  private static redactErrorText(raw: string): string {
    return redactErrorText(raw);
  }

  private static redactErrorInstance(err: Error): Error {
    const safeMsg = redactErrorText(err.message || '예기치 않은 렌더링 오류가 발생했습니다.');
    if (safeMsg === err.message) return err;
    const redacted = new Error(safeMsg);
    redacted.name = err.name;
    return redacted;
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // CDK-R62-06 / CDK-R67-05: redact secrets & guard non-Error thrown values (e.g. Object.create(null))
    try {
      const msg = error?.message || String(error);
      console.error('[CodockErrorBoundary]', CodockErrorBoundary.redactErrorText(msg), info?.componentStack);
    } catch {
      try {
        console.error('[CodockErrorBoundary]', '알 수 없는 오류', info?.componentStack);
      } catch {
        // ignore console failure
      }
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            minHeight: '100vh',
            background: '#0B1020',
            color: '#F8FAFC',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            fontFamily: "'Pretendard', system-ui, sans-serif",
          }}
        >
          <div
            role="alert"
            style={{
              maxWidth: 520,
              width: '100%',
              background: '#111827',
              border: '1px solid #334155',
              borderRadius: 18,
              padding: 24,
            }}
          >
            <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 8, color: '#FCA5A5' }}>
              화면 렌더링 중 오류가 발생했습니다
            </h2>
            <p style={{ fontSize: 13, color: '#94A3B8', marginBottom: 14, lineHeight: 1.5 }}>
              {CodockErrorBoundary.redactErrorText(String(this.state.error.message || '예기치 않은 렌더링 오류가 발생했습니다.'))}
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
                    window.location.reload();
                  }
                }}
                style={{
                  background: '#3B82F6',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 10,
                  padding: '10px 18px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                스튜디오 다시 불러오기
              </button>
              <button
                type="button"
                data-testid="codock-reset-corrupt-draft-btn"
                onClick={() => {
                  try {
                    clearLocalDraftStorage(window.localStorage);
                  } catch {
                    // ignore
                  }
                  if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
                    window.location.reload();
                  }
                }}
                style={{
                  background: 'transparent',
                  color: '#FCA5A5',
                  border: '1px solid #EF4444',
                  borderRadius: 10,
                  padding: '10px 16px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                손상된 로컬 초안 초기화 후 다시 불러오기
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// CDK-R56-08 / CDK-R57-06: cooldown-guarded reload on Vite stale-chunk preload error (safe when sessionStorage throws)
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const PRELOAD_RELOAD_KEY = 'codock_vite_preload_reloaded';
  const PRELOAD_RELOAD_COOLDOWN_MS = 60_000;
  window.addEventListener('vite:preloadError', (event) => {
    try {
      // CDK-R58-06: abort reload when sessionStorage is undefined/null so cooldown cannot be bypassed
      const storage = window.sessionStorage;
      if (!storage) {
        return;
      }
      const now = Date.now();
      const raw = storage.getItem(PRELOAD_RELOAD_KEY);
      if (raw === '1') {
        return;
      }
      const prevTs = raw ? Number(raw) : NaN;
      // CDK-R60-06: also guard against backward system clock jumps (now < prevTs)
      if (Number.isFinite(prevTs) && (now < prevTs || now - prevTs < PRELOAD_RELOAD_COOLDOWN_MS)) {
        return;
      }
      storage.setItem(PRELOAD_RELOAD_KEY, String(now));
    } catch {
      // Restricted storage / Safari Private Mode: avoid infinite reload loop
      return;
    }
    if (typeof window.location?.reload === 'function') {
      event.preventDefault();
      window.location.reload();
    }
  });
}

// CDK-R69: `?tunnel=...#token=...` links from `codock edit --tunnel` render the site shell instead of the app.
const isTunnelShellPage =
  typeof window !== 'undefined' && isTunnelShellRequest(typeof window.location?.search === 'string' ? window.location.search : '');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <CodockErrorBoundary>
      {isTunnelShellPage ? <TunnelShell /> : <App />}
    </CodockErrorBoundary>
  </React.StrictMode>
);
