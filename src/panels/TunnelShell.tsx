import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS,
  TUNNEL_IFRAME_LOAD_TIMEOUT_MS,
  TUNNEL_IFRAME_SANDBOX,
  TUNNEL_SESSION_CHECK_TIMEOUT_MS,
  buildTunnelSessionAuthHeader,
  classifyTunnelSessionResponse,
  classifyTunnelShellParseFailure,
  classifyTunnelDisconnectedRetry,
  presentTunnelShell,
  parseTunnelShellLocation,
  redactTunnelSecret,
  type TunnelShellLocation,
  type TunnelShellSessionState,
} from '../../sdk/tunnel-shell';

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** AbortController + timer fallback (AbortSignal.timeout is missing in older mobile WebViews). */
function createTimeoutSignal(timeoutMs: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    clear: () => window.clearTimeout(timer),
  };
}

function readShellLocation(): TunnelShellLocation {
  return parseTunnelShellLocation(
    typeof window !== 'undefined' && window.location ? window.location.search : '',
    typeof window !== 'undefined' && window.location ? window.location.hash : '',
  );
}

const SHELL_FONT = "'Pretendard', system-ui, -apple-system, sans-serif";

const touchButtonStyle: React.CSSProperties = {
  minHeight: 44,
  minWidth: 44,
  padding: '0 12px',
  borderRadius: 10,
  border: '1px solid #334155',
  background: '#1F2937',
  color: '#E2E8F0',
  fontSize: 12.5,
  fontWeight: 700,
  cursor: 'pointer',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
};

const primaryButtonStyle: React.CSSProperties = {
  ...touchButtonStyle,
  background: '#2563EB',
  borderColor: '#3B82F6',
  color: '#FFFFFF',
};

function ShellCard(props: {
  title: string;
  body: React.ReactNode;
  hint?: React.ReactNode;
  errorText?: string;
  actionLabel?: string;
  onAction?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div
      role="alert"
      data-testid="codock-tunnel-shell-error"
      style={{
        width: '100%',
        maxWidth: 520,
        background: '#111827',
        border: '1px solid #7F1D1D',
        borderRadius: 16,
        padding: '20px 18px',
        boxSizing: 'border-box',
      }}
    >
      <h1 style={{ fontSize: 17, fontWeight: 800, margin: 0, color: '#FCA5A5' }}>{props.title}</h1>
      <div style={{ fontSize: 13.5, color: '#E2E8F0', lineHeight: 1.65, margin: '10px 0 0' }}>{props.body}</div>
      {props.errorText ? (
        <p
          data-testid="codock-tunnel-shell-error-message"
          style={{ fontSize: 12.5, color: '#94A3B8', lineHeight: 1.6, margin: '8px 0 0', wordBreak: 'break-word' }}
        >
          {props.errorText}
        </p>
      ) : null}
      {props.children}
      {props.hint ? (
        <div style={{ fontSize: 12.5, color: '#94A3B8', lineHeight: 1.7, marginTop: 12 }}>{props.hint}</div>
      ) : null}
      {props.actionLabel && props.onAction ? (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
          <button type="button" onClick={props.onAction} style={primaryButtonStyle}>
            {props.actionLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Codock site shell for CLI reverse-tunnel links:
 *   https://codock.753210.xyz/?tunnel=<encoded-trycloudflare-url>#token=<session-token>
 *
 * CDK-R69-03 + CDK-R70-03:
 * - Validates the `tunnel` query parameter (single-label *.trycloudflare.com only) and the `#token=` fragment.
 * - Shows one of 7 clear Korean states: ① 주소 오류 ② 토큰 없음 ③ 세션 만료 ④ PC 꺼짐/터널 끊김
 *   ⑤ 연결 중 ⑥ 연결됨 ⑦ iframe 연결 끊김. No polling while connected — only a light re-check on focus/visibility.
 * - The session token is never rendered, logged or echoed (all messages pass through `redactTunnelSecret`).
 * - Embeds the tunnel-served web editor in a least-privilege sandboxed iframe (no top-navigation).
 * - The web shell exposes NO MCP: MCP/AI access exists only through the local CLI tunnel.
 */
export const TunnelShell: React.FC = () => {
  const [location, setLocation] = useState<TunnelShellLocation>(readShellLocation);
  const [sessionState, setSessionState] = useState<TunnelShellSessionState>('checking');
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [frameError, setFrameError] = useState(false);
  const [frameTimedOut, setFrameTimedOut] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [infoOpen, setInfoOpen] = useState(false);
  const checkSeqRef = useRef(0);
  const lastCheckAtRef = useRef(0);
  // CDK-R75-02: the disconnected banner's 「다시 연결」 first re-probes the session without
  // recreating a loaded iframe; this remembers that attempt for the current frame error.
  const disconnectedRetryRef = useRef(false);

  // Re-validate when the link fragment/query changes (new link pasted/opened in the same tab).
  useEffect(() => {
    const onUrlChange = () => setLocation(readShellLocation());
    window.addEventListener('hashchange', onUrlChange);
    window.addEventListener('popstate', onUrlChange);
    return () => {
      window.removeEventListener('hashchange', onUrlChange);
      window.removeEventListener('popstate', onUrlChange);
    };
  }, []);

  const okLocation = location.active && location.ok ? location : null;
  const iframeSrc = okLocation ? okLocation.iframeSrc : '';

  const runSessionCheck = useCallback((url: string, sessionToken: string) => {
    const seq = ++checkSeqRef.current;
    lastCheckAtRef.current = Date.now();
    let authHeader: string;
    try {
      authHeader = buildTunnelSessionAuthHeader(sessionToken);
    } catch {
      // An invalid token can never authenticate — treat as an expired session card (no echo).
      setSessionState('expired');
      return;
    }
    const timeout = createTimeoutSignal(TUNNEL_SESSION_CHECK_TIMEOUT_MS);
    let request: Promise<Response>;
    try {
      request = fetch(`${url}/api/session`, {
        method: 'GET',
        headers: { Authorization: authHeader, Accept: 'application/json' },
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: timeout.signal,
      });
    } catch {
      // CDK-R76-05: a synchronous fetch failure (malformed URL / blocked transport) must not leak
      // the abort timer or escape the event handler — treat it as an offline session probe.
      timeout.clear();
      setSessionState('offline');
      return;
    }
    request
      .then((res) => {
        if (checkSeqRef.current !== seq) return;
        try {
          void res.body?.cancel?.();
        } catch {
          // ignore stream cleanup failure — the probe only needs the status code
        }
        setSessionState(classifyTunnelSessionResponse(res.status));
      })
      .catch(() => {
        if (checkSeqRef.current === seq) setSessionState('offline');
      })
      .finally(() => timeout.clear());
  }, []);

  const handleRetry = useCallback(() => {
    // Explicit 새로고침 / 다시 연결 before the editor loaded: recreate the iframe (fresh reload).
    setReloadKey((k) => k + 1);
  }, []);

  // CDK-R74-01: after the editor iframe loaded, a transient offline/expired re-check must NOT
  // recreate the iframe (that would wipe in-memory edits). Re-probe `/api/session` only.
  const handleReconnect = useCallback(() => {
    if (!okLocation) return;
    if (!frameLoaded) {
      handleRetry();
      return;
    }
    setSessionState('checking');
    runSessionCheck(okLocation.tunnelUrl, okLocation.token);
  }, [frameLoaded, handleRetry, okLocation, runSessionCheck]);

  // CDK-R75-02: the `disconnected` (frameError) banner's 「다시 연결」 — if the iframe had loaded,
  // re-check the session first instead of recreating the iframe (in-memory edits survive). Only
  // when the frame error persists after that attempt does it fall back to recreating the iframe.
  const handleDisconnectedRetry = useCallback(() => {
    const action = classifyTunnelDisconnectedRetry({
      frameLoaded,
      reconnectAttempted: disconnectedRetryRef.current,
    });
    if (action === 'reconnect') {
      disconnectedRetryRef.current = true;
      setSessionState('checking');
      if (okLocation) runSessionCheck(okLocation.tunnelUrl, okLocation.token);
      return;
    }
    disconnectedRetryRef.current = false;
    setFrameError(false);
    handleRetry();
  }, [frameLoaded, handleRetry, okLocation, runSessionCheck]);

  // Probe the session and start the iframe-load watchdog whenever a validated link (re)loads.
  useEffect(() => {
    if (!okLocation) return;
    const url = okLocation.tunnelUrl;
    const sessionToken = okLocation.token;
    setSessionState('checking');
    setFrameLoaded(false);
    setFrameError(false);
    setFrameTimedOut(false);
    disconnectedRetryRef.current = false;
    runSessionCheck(url, sessionToken);
    const watchdog = window.setTimeout(() => setFrameTimedOut(true), TUNNEL_IFRAME_LOAD_TIMEOUT_MS);
    return () => window.clearTimeout(watchdog);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iframeSrc, reloadKey, runSessionCheck]);

  // While connected: no periodic polling. Only a light probe when the user returns to the tab/window.
  // CDK-R74-01: when the browser reports `online` after an outage, re-probe right away so the
  // reconnect overlay over the kept iframe clears itself without any user action.
  useEffect(() => {
    if (!okLocation) return;
    const recheckOnReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (Date.now() - lastCheckAtRef.current < TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS) return;
      runSessionCheck(okLocation.tunnelUrl, okLocation.token);
    };
    const recheckOnOnline = () => {
      if (Date.now() - lastCheckAtRef.current < TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS) return;
      runSessionCheck(okLocation.tunnelUrl, okLocation.token);
    };
    window.addEventListener('focus', recheckOnReturn);
    document.addEventListener('visibilitychange', recheckOnReturn);
    window.addEventListener('online', recheckOnOnline);
    return () => {
      window.removeEventListener('focus', recheckOnReturn);
      document.removeEventListener('visibilitychange', recheckOnReturn);
      window.removeEventListener('online', recheckOnOnline);
    };
  }, [iframeSrc, okLocation, runSessionCheck]);

  if (!location.active) {
    return null;
  }

  if (!location.ok) {
    const cardKind = classifyTunnelShellParseFailure(location.code);
    const isAddressCard = cardKind === 'invalid-address';
    return (
      <div
        data-testid="codock-tunnel-shell"
        style={{
          position: 'fixed',
          inset: 0,
          background: '#0B1020',
          color: '#F8FAFC',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
          fontFamily: SHELL_FONT,
        }}
      >
        <ShellCard
          title={isAddressCard ? '터널 주소가 올바르지 않습니다' : '터널 토큰이 없습니다'}
          body={
            isAddressCard
              ? 'PC 터미널에 표시된 링크 전체를 복사해 다시 열어 주세요.'
              : '링크의 #token= 부분까지 포함해 그대로 여세요.'
          }
          errorText={redactTunnelSecret(location.error)}
          hint={
            <>
              <code
                style={{
                  display: 'block',
                  background: '#0B1020',
                  border: '1px solid #1F2937',
                  borderRadius: 8,
                  padding: '8px 10px',
                  color: '#93C5FD',
                  fontSize: 12.5,
                  marginBottom: 8,
                  overflowX: 'auto',
                }}
              >
                codock edit . --tunnel
              </code>
              <div>터미널에 출력된 주소는 https://codock.753210.xyz/?tunnel=…#token=… 형식이어야 합니다.</div>
              <div>토큰은 # 뒤에만 올 수 있으며 쿼리(?token=)로는 전달되지 않습니다.</div>
            </>
          }
        />
      </div>
    );
  }

  const host = safeHostname(location.tunnelUrl);
  // CDK-R74-01: after the editor iframe loaded, keep it mounted for every session state —
  // `offline`/`expired` only cover it with a reconnect overlay so in-memory edits survive.
  const presentation = presentTunnelShell({
    sessionState,
    frameLoaded,
    frameError,
    frameTimedOut,
  });
  const phase = presentation.phase;
  const iframeMounted = presentation.iframeMounted;
  const keepAliveOverlay = presentation.overlay === 'reconnect-overlay';
  const statusLabel =
    phase === 'connected'
      ? '연결됨'
      : phase === 'connecting'
        ? '연결 중…'
        : phase === 'expired'
          ? '세션 만료'
          : phase === 'offline'
            ? '연결 안 됨'
            : '연결 오류';
  const statusColor =
    phase === 'connected' ? '#34D399' : phase === 'connecting' ? '#94A3B8' : '#FCA5A5';
  const statusDot = phase === 'connected' ? '#34D399' : phase === 'connecting' ? '#94A3B8' : '#F87171';

  return (
    <div
      data-testid="codock-tunnel-shell"
      style={{
        position: 'fixed',
        inset: 0,
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        background: '#0B1020',
        color: '#E2E8F0',
        fontFamily: SHELL_FONT,
        overscrollBehavior: 'none',
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          padding: '4px 10px',
          paddingTop: 'max(4px, env(safe-area-inset-top))',
          background: '#111827',
          borderBottom: '1px solid #1F2937',
          minHeight: 48,
          boxSizing: 'border-box',
        }}
      >
        <span
          aria-hidden="true"
          style={{ width: 9, height: 9, borderRadius: '50%', background: statusDot, flex: '0 0 auto' }}
        />
        <strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>Codock 터널 편집기</strong>
        <span
          data-testid="codock-tunnel-shell-status"
          aria-live="polite"
          style={{ fontSize: 12, fontWeight: 700, color: statusColor, whiteSpace: 'nowrap' }}
        >
          {statusLabel}
        </span>
        <span
          title={host}
          style={{
            fontSize: 12,
            color: '#94A3B8',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            flex: '1 1 80px',
            minWidth: 0,
          }}
        >
          {host}
        </span>
        <button
          type="button"
          data-testid="codock-tunnel-shell-refresh"
          onClick={handleRetry}
          aria-label="새로고침 (편집기 화면만 다시 불러오기)"
          title="편집기 화면을 다시 불러와 PC의 codock.project.json을 다시 읽습니다 · 저장하지 않은 드래프트가 다르면 선택 배너가 표시됩니다"
          style={touchButtonStyle}
        >
          새로고침
        </button>
        <button
          type="button"
          data-testid="codock-tunnel-shell-info-btn"
          onClick={() => setInfoOpen((v) => !v)}
          aria-expanded={infoOpen}
          aria-label="터널 정보"
          title="터널 정보"
          style={touchButtonStyle}
        >
          정보
        </button>
      </header>

      {infoOpen && (
        <div
          data-testid="codock-tunnel-shell-info"
          role="note"
          style={{
            background: '#0F172A',
            borderBottom: '1px solid #1F2937',
            padding: '10px 14px',
            fontSize: 12.5,
            lineHeight: 1.65,
            color: '#CBD5E1',
          }}
        >
          <div>
            이 페이지는 내 PC에서 실행 중인 Codock CLI(<code>codock edit --tunnel</code>)의 편집기를 불러옵니다.
            웹 셸에는 MCP가 없습니다. 링크를 아는 사람은 이 세션을 열 수 있으니 공유하지 마세요.
          </div>
          <div style={{ color: '#94A3B8' }}>
            터널은 이 세션 동안만 열려 있고 CLI를 끄면 바로 닫힙니다 · 이전에 받은 링크는 다시 켜면 새 주소로 바뀝니다 ·
            새로고침은 편집기 화면을 다시 불러와 내 PC의 codock.project.json을 다시 읽습니다.
            저장하지 않은 로컬 드래프트가 PC 파일과 다르면 덮어쓰지 않고 선택 배너를 표시합니다.
          </div>
        </div>
      )}

      <div
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          background: '#FFFFFF',
          overscrollBehavior: 'none',
        }}
      >
        {iframeMounted && (
          <iframe
            key={reloadKey}
            data-testid="codock-tunnel-shell-iframe"
            title="Codock 웹 에디터 (로컬 CLI 터널)"
            src={location.iframeSrc}
            referrerPolicy="no-referrer"
            sandbox={TUNNEL_IFRAME_SANDBOX}
            allow="clipboard-read; clipboard-write; fullscreen"
            onLoad={() => {
              setFrameLoaded(true);
              setFrameError(false);
              disconnectedRetryRef.current = false;
            }}
            onError={() => setFrameError(true)}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              border: 'none',
              display: 'block',
            }}
          />
        )}

        {phase === 'connecting' && (
          <div
            role="status"
            aria-live="polite"
            data-testid="codock-tunnel-shell-connecting"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              background: iframeMounted ? 'rgba(11,16,32,0.55)' : '#0B1020',
              color: '#E2E8F0',
              padding: 24,
              textAlign: 'center',
            }}
          >
            <div
              aria-hidden="true"
              style={{
                width: 26,
                height: 26,
                borderRadius: '50%',
                border: '3px solid #334155',
                borderTopColor: '#60A5FA',
                animation: 'codock-tunnel-spin 0.9s linear infinite',
              }}
            />
            <style>{'@keyframes codock-tunnel-spin{to{transform:rotate(360deg)}}'}</style>
            <div style={{ fontSize: 14, fontWeight: 700 }}>PC의 Codock 에 연결하는 중…</div>
            <div style={{ fontSize: 12, color: '#94A3B8' }}>{host}</div>
          </div>
        )}

        {phase === 'expired' && (
          <div
            data-testid={keepAliveOverlay ? 'codock-tunnel-shell-reconnect-overlay' : 'codock-tunnel-shell-expired-overlay'}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: keepAliveOverlay ? 'rgba(11,16,32,0.9)' : '#0B1020',
              padding: 16,
              boxSizing: 'border-box',
            }}
          >
            <ShellCard
              title="터널 세션이 만료되었습니다"
              body="CLI를 다시 실행하면 새 링크가 출력됩니다. 터미널의 최신 링크를 여세요."
              hint={
                keepAliveOverlay
                  ? '편집 중이던 화면과 메모리 내용은 이 탭에 그대로 유지되어 있습니다. 터미널의 새 링크를 열면 새 세션으로 다시 연결됩니다 · 이전에 받은 링크는 다시 켜면 새 주소로 바뀝니다.'
                  : '이전에 받은 링크는 다시 켜면 새 주소로 바뀝니다 · 같은 링크라도 세션이 새로 만들어지면 토큰이 달라집니다.'
              }
              actionLabel="그래도 다시 시도"
              onAction={handleReconnect}
            />
          </div>
        )}

        {phase === 'offline' && (
          <div
            role="alert"
            data-testid={keepAliveOverlay ? 'codock-tunnel-shell-reconnect-overlay' : 'codock-tunnel-shell-offline-overlay'}
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: keepAliveOverlay ? 'rgba(11,16,32,0.88)' : '#0B1020',
              padding: 16,
              boxSizing: 'border-box',
            }}
          >
            <ShellCard
              title={keepAliveOverlay ? 'PC의 Codock 과의 연결이 잠시 끊겼습니다' : 'PC의 Codock 에 연결할 수 없습니다'}
              body={
                <>
                  {keepAliveOverlay ? (
                    <div data-testid="codock-tunnel-shell-reconnect-notice" style={{ marginBottom: 6 }}>
                      편집 중인 내용은 이 화면에 그대로 유지되어 있습니다. 다시 연결되면 하던 곳에서 그대로 이어서 편집할 수 있습니다.
                    </div>
                  ) : null}
                  <ol style={{ margin: '4px 0 0', paddingLeft: 20 }}>
                    <li>
                      PC에서 <code>codock edit --tunnel</code> 이 실행 중인지 확인하세요.
                    </li>
                    <li>Quick Tunnel 이 끊기지 않았는지 확인하세요.</li>
                  </ol>
                </>
              }
              hint={
                keepAliveOverlay
                  ? '네트워크가 돌아오면 자동으로 다시 연결됩니다 · 바로 시도하려면 「다시 연결」을 눌러 주세요(편집 내용은 그대로 유지됩니다).'
                  : '이전에 받은 링크는 다시 켜면 새 주소로 바뀝니다 · 확인 후 「다시 연결」을 눌러 주세요.'
              }
              actionLabel="다시 연결"
              onAction={handleReconnect}
            />
          </div>
        )}

        {phase === 'disconnected' && (
          <div
            role="alert"
            data-testid="codock-tunnel-shell-error"
            style={{
              position: 'absolute',
              left: 12,
              right: 12,
              top: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              background: '#111827',
              border: '1px solid #7F1D1D',
              borderRadius: 12,
              padding: '10px 12px',
              boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
            }}
          >
            <div style={{ fontSize: 13, color: '#FCA5A5', fontWeight: 700, lineHeight: 1.5 }}>
              연결이 끊겼습니다 — 터널이 재시작되었을 수 있습니다. 새 링크로 다시 여세요.
            </div>
            <button type="button" onClick={handleDisconnectedRetry} style={primaryButtonStyle}>
              다시 연결
            </button>
          </div>
        )}
      </div>

      <footer
        style={{
          padding: '5px 12px',
          paddingBottom: 'max(5px, env(safe-area-inset-bottom))',
          fontSize: 10.5,
          color: '#64748B',
          background: '#111827',
          borderTop: '1px solid #1F2937',
          textAlign: 'center',
        }}
      >
        웹 셸에는 MCP가 없습니다 · AI/MCP는 로컬 CLI가 띄운 터널로만 연결됩니다.
      </footer>
    </div>
  );
};
