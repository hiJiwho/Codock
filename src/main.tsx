import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { clearLocalDraftStorage } from '../sdk/project-resilience';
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
    if (error instanceof Error) return { error };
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
    return raw
      .replace(/((?:https?|wss?|socks5h?):\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
      .replace(/([?&#](?:access_|refresh_|id_)?token=)[^&\s#]+/gi, '$1[REDACTED]')
      .replace(/([?&#](?:api_?key|client_secret|secret|password)=)[^&\s#]+/gi, '$1[REDACTED]')
      .replace(/(\bTUNNEL_TOKEN\s*=\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"']+)/gi, '$1[REDACTED]')
      .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]')
      .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
      .replace(/\bBearer%20[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g, '[JWT_REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{24,}={0,2}\b/g, '[TOKEN_REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{24,}={0,2}(?![A-Za-z0-9_=-])/g, '[TOKEN_REDACTED]')
      .replace(/\bcdk_[A-Za-z0-9_-]{8,}/g, 'cdk_[REDACTED]');
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // CDK-R62-06: redact secrets before logging boundary errors to console
    console.error('[CodockErrorBoundary]', CodockErrorBoundary.redactErrorText(error?.message || String(error)), info.componentStack);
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
              {CodockErrorBoundary.redactErrorText(String(this.state.error.message || ''))}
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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <CodockErrorBoundary>
      <App />
    </CodockErrorBoundary>
  </React.StrictMode>
);
