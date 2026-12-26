import React, { useMemo, useState } from 'react';
import { parseTunnelShellLocation } from '../../sdk/tunnel-shell';

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * Codock site shell for CLI reverse-tunnel links:
 *   https://codock.753210.xyz/?tunnel=<encoded-trycloudflare-url>#token=<session-token>
 *
 * - Validates the `tunnel` query parameter (single-label *.trycloudflare.com only).
 * - Embeds the tunnel-served web editor in a full-viewport iframe with a mobile-friendly top bar.
 * - The web shell exposes NO MCP: MCP/AI access exists only through the local CLI tunnel.
 */
export const TunnelShell: React.FC = () => {
  const location = useMemo(
    () =>
      parseTunnelShellLocation(
        typeof window !== 'undefined' && window.location ? window.location.search : '',
        typeof window !== 'undefined' && window.location ? window.location.hash : '',
      ),
    [],
  );
  const [loaded, setLoaded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [frameError, setFrameError] = useState(false);

  if (!location.active) {
    return null;
  }

  if (!location.ok) {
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
          fontFamily: "'Pretendard', system-ui, -apple-system, sans-serif",
        }}
      >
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
          }}
        >
          <h1 style={{ fontSize: 17, fontWeight: 800, margin: 0, color: '#FCA5A5' }}>
            Codock 터널 연결 오류
          </h1>
          <p
            data-testid="codock-tunnel-shell-error-message"
            style={{ fontSize: 13.5, color: '#E2E8F0', lineHeight: 1.6, margin: '10px 0 14px', wordBreak: 'break-word' }}
          >
            {location.error}
          </p>
          <ul style={{ fontSize: 12.5, color: '#94A3B8', lineHeight: 1.7, margin: 0, paddingLeft: 18 }}>
            <li>로컬 터미널에서 <code>codock edit --tunnel</code>을 다시 실행해 새 주소를 받으세요.</li>
            <li>주소의 <code>?tunnel=...</code> 값과 <code>#token=...</code> 조각을 통째로 복사해야 합니다.</li>
            <li>토큰은 <code>#</code> 뒤에만 올 수 있으며 쿼리(<code>?token=</code>)로는 전달되지 않습니다.</li>
          </ul>
        </div>
      </div>
    );
  }

  const host = safeHostname(location.tunnelUrl);
  const statusLabel = frameError ? '연결 오류' : loaded ? '연결됨' : '연결 중…';

  return (
    <div
      data-testid="codock-tunnel-shell"
      style={{
        position: 'fixed',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        background: '#0B1020',
        color: '#E2E8F0',
        fontFamily: "'Pretendard', system-ui, -apple-system, sans-serif",
      }}
    >
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          padding: '8px 12px',
          paddingTop: 'max(8px, env(safe-area-inset-top))',
          background: '#111827',
          borderBottom: '1px solid #1F2937',
          minHeight: 44,
          boxSizing: 'border-box',
        }}
      >
        <strong style={{ fontSize: 13.5, whiteSpace: 'nowrap' }}>Codock 터널 편집기</strong>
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
        <span
          data-testid="codock-tunnel-shell-status"
          aria-live="polite"
          style={{
            fontSize: 11.5,
            fontWeight: 700,
            color: frameError ? '#FCA5A5' : loaded ? '#34D399' : '#FBBF24',
            whiteSpace: 'nowrap',
          }}
        >
          {statusLabel}
        </span>
        <button
          type="button"
          onClick={() => {
            setFrameError(false);
            setLoaded(false);
            setReloadKey((k) => k + 1);
          }}
          style={{
            fontSize: 11.5,
            fontWeight: 700,
            color: '#E2E8F0',
            background: '#1F2937',
            border: '1px solid #334155',
            borderRadius: 8,
            padding: '5px 10px',
            cursor: 'pointer',
          }}
        >
          새로고침
        </button>
      </header>
      <div style={{ position: 'relative', flex: 1, minHeight: 0, background: '#fff' }}>
        <iframe
          key={reloadKey}
          data-testid="codock-tunnel-shell-iframe"
          title="Codock 웹 에디터 (로컬 CLI 터널)"
          src={location.iframeSrc}
          referrerPolicy="no-referrer"
          allow="clipboard-read; clipboard-write; fullscreen"
          onLoad={() => setLoaded(true)}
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
