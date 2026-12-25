import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, Copy, Play, Square } from 'lucide-react';
import type { CodockProject, McpStatus } from '../types/project';

interface McpPanelProps {
  project: CodockProject;
  workspaceDir: string;
  onNotify: (msg: string) => void;
}

const LOG_AUTOSCROLL_THRESHOLD_PX = 24;

const INITIAL_STATUS: McpStatus = {
  running: false,
  port: null,
  localUrl: null,
  tunnelUrl: null,
  tunnelRunning: false,
  token: null,
  workspaceDir: null,
  lastError: null,
};

export const McpPanel: React.FC<McpPanelProps> = ({ project, workspaceDir, onNotify }) => {
  const [status, setStatus] = useState<McpStatus>(INITIAL_STATUS);
  const [withTunnel, setWithTunnel] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showToken, setShowToken] = useState(false);

  useEffect(() => {
    setShowToken(false);
  }, [status.running, status.token]);
  const [logs, setLogs] = useState<string[]>([
    '[MCP] 대기 중 — 내장된 cloudflared로 클릭 한 번에 외부 AI(Gemini/Claude/Cursor)를 연결할 수 있습니다.',
  ]);
  const isMountedRef = useRef(true);
  const busyRef = useRef(false);
  const statusVersionRef = useRef(0);
  const logRef = useRef<HTMLDivElement | null>(null);
  const autoScrollLogsRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const api = window.codockElectron?.mcp;
    if (!api) return;
    let cancelled = false;
    const reqVersion = ++statusVersionRef.current;
    void api
      .status()
      .then((s) => {
        if (!cancelled && statusVersionRef.current === reqVersion) {
          setStatus(s);
        }
      })
      .catch((err) => {
        if (cancelled || statusVersionRef.current !== reqVersion) return;
        const msg = err instanceof Error ? err.message : String(err);
        setStatus((prev) => ({ ...prev, lastError: `MCP 상태 조회 실패: ${msg}` }));
      });
    const MAX_MCP_LOG_LINE_CHARS = 8_192;
    const unsubscribe = api.onLog((msg) => {
      if (cancelled) return;
      let raw = '';
      try {
        raw = typeof msg === 'string' ? msg : String(msg ?? '');
      } catch {
        raw = '[unprintable log]';
      }
      const safeLine =
        raw.length > MAX_MCP_LOG_LINE_CHARS
          ? `${raw.slice(0, MAX_MCP_LOG_LINE_CHARS)}...[생략됨]`
          : raw;
      setLogs((prev) => [...prev.slice(-80), safeLine]);
    });
    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  useEffect(() => {
    const el = logRef.current;
    if (!el || !autoScrollLogsRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [logs]);

  const handleLogScroll = () => {
    const el = logRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    autoScrollLogsRef.current = distanceFromBottom <= LOG_AUTOSCROLL_THRESHOLD_PX;
  };

  const toggleServer = async () => {
    if (busyRef.current) return;
    const api = window.codockElectron?.mcp;
    if (!api) {
      onNotify('MCP 서버와 Cloudflare 터널은 Electron 데스크톱 앱에서 실행됩니다.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    const actionVersion = ++statusVersionRef.current;
    try {
      if (status.running) {
        const next = await api.stop();
        if (!isMountedRef.current || statusVersionRef.current !== actionVersion) return;
        setShowToken(false);
        setStatus(next);
      } else {
        const next = await api.start(workspaceDir, withTunnel, project);
        if (!isMountedRef.current || statusVersionRef.current !== actionVersion) return;
        setStatus(next);
        if (!next.running) {
          onNotify(next.lastError ? `MCP 서버 시작 실패: ${next.lastError}` : 'MCP 서버를 시작하지 못했습니다.');
        } else if (next.tunnelUrl) {
          onNotify('MCP + Cloudflare 터널 연결 완료');
        } else if (withTunnel && next.lastError) {
          onNotify(`로컬 MCP 서버 시작 완료 (터널 실패: ${next.lastError})`);
        } else {
          onNotify('로컬 MCP 서버 시작 완료');
        }
      }
    } catch (err) {
      if (!isMountedRef.current || statusVersionRef.current !== actionVersion) return;
      const msg = err instanceof Error ? err.message : String(err);
      setStatus((prev) => ({ ...prev, lastError: msg }));
      onNotify(`MCP 서버 오류: ${msg}`);
    } finally {
      busyRef.current = false;
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  };

  const copyText = async (text: string, label: string) => {
    if (!text) {
      onNotify(`복사할 ${label} 값이 없습니다.`);
      return;
    }
    if (!navigator.clipboard?.writeText) {
      onNotify(`${label} 복사에 실패했습니다.`);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      if (isMountedRef.current) onNotify(`${label} 복사됨`);
    } catch {
      if (isMountedRef.current) onNotify(`${label} 복사에 실패했습니다.`);
    }
  };

  const activeEndpoint = status.tunnelUrl || status.localUrl || '';
  const clientConfigSnippet = useMemo(
    () =>
      activeEndpoint && status.token
        ? JSON.stringify(
            {
              mcpServers: {
                codock: {
                  url: activeEndpoint,
                  headers: {
                    Authorization: `Bearer ${status.token}`,
                  },
                },
              },
            },
            null,
            2
          )
        : '',
    [activeEndpoint, status.token]
  );

  const maskedToken = useMemo(() => {
    const tok = status.token?.trim() ?? '';
    if (!tok) return '';
    return tok.length >= 16 ? `${'•'.repeat(12)}${tok.slice(-4)}` : '••••••••';
  }, [status.token]);

  const displayedConfigSnippet = useMemo(() => {
    if (!activeEndpoint || !status.token) return '';
    if (showToken) return clientConfigSnippet;
    return JSON.stringify(
      {
        mcpServers: {
          codock: {
            url: activeEndpoint,
            headers: {
              Authorization: `Bearer ${maskedToken}`,
            },
          },
        },
      },
      null,
      2
    );
  }, [activeEndpoint, clientConfigSnippet, showToken, status.token, maskedToken]);

  return (
    <div className="dock-content">
      <div className="status-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
            <span className={`status-dot ${status.running ? 'on' : 'off'}`} aria-hidden="true" />
            <span>MCP 서버 {status.running ? '실행 중' : '정지됨'}</span>
          </div>
          <button
            type="button"
            className={`btn btn-sm ${status.running ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy}
            aria-busy={busy}
            onClick={toggleServer}
            aria-label={status.running ? 'MCP 서버 중지' : 'MCP 서버 시작'}
          >
            {status.running ? (
              <>
                <Square size={12} /> 중지
              </>
            ) : (
              <>
                <Play size={12} /> 시작
              </>
            )}
          </button>
        </div>

        <label className="checkbox-pill" style={{ width: 'fit-content' }}>
          <input
            id="mcp-with-tunnel"
            name="withTunnel"
            type="checkbox"
            checked={withTunnel}
            disabled={status.running || busy}
            onChange={(e) => setWithTunnel(e.target.checked)}
          />
          <Cloud size={13} color="#22D3EE" />
          <span>내장 Cloudflare Tunnel (cloudflared) 함께 열기</span>
        </label>

        {status.lastError && (
          <div role="alert" style={{ fontSize: 11.5, color: '#B45309', lineHeight: 1.4 }}>{status.lastError}</div>
        )}
      </div>

      <div className="status-card">
        <div className="panel-heading">연동 시 사용 가능한 MCP API (14종)</div>
        <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          <code>get_project_info</code> · <code>get_cloud_status</code> · <code>list_components</code> ·{' '}
          <code>read_ui_tree</code> · <code>update_ui_tree</code> · <code>read_widget_ui_tree</code> ·{' '}
          <code>update_widget_ui_tree</code> · <code>read_code</code>(ts/dart/html/css) · <code>write_code</code> ·{' '}
          <code>update_manifest</code> · <code>get_api_reference</code> · <code>validate_store_pr</code> ·{' '}
          <code>export_bdm</code> · <code>export_electron</code>
        </div>
      </div>

      {status.running && (
        <div className="status-card">
          <div className="panel-heading">외부 AI 연결 정보</div>
          <div>
            <div className="field-label">엔드포인트 URL</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              <div className="mono-box" style={{ flex: 1 }}>
                {activeEndpoint}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!activeEndpoint}
                onClick={() => copyText(activeEndpoint, 'MCP URL')}
                title="MCP URL 복사"
                aria-label="MCP URL 복사"
              >
                <Copy size={12} />
              </button>
            </div>
          </div>

          <div>
            <div className="field-label">세션 Bearer Token</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
              <div className="mono-box" style={{ flex: 1 }}>
                {showToken ? status.token : maskedToken}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!status.token}
                aria-pressed={showToken}
                onClick={() => setShowToken((prev) => !prev)}
                title={showToken ? 'Bearer Token 숨기기' : 'Bearer Token 표시'}
                aria-label={showToken ? 'Bearer Token 숨기기' : 'Bearer Token 표시'}
              >
                {showToken ? '숨기기' : '표시'}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!status.token}
                onClick={() => copyText(status.token || '', 'Bearer Token')}
                title="Bearer Token 복사"
                aria-label="Bearer Token 복사"
              >
                <Copy size={12} />
              </button>
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="field-label">MCP 설정 JSON</span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!clientConfigSnippet}
                onClick={() => copyText(clientConfigSnippet, 'MCP 설정 JSON')}
                title="MCP 설정 JSON 복사"
                aria-label="MCP 설정 JSON 복사"
              >
                <Copy size={11} /> 복사
              </button>
            </div>
            <pre className="mono-box" style={{ marginTop: 4, maxHeight: 120, overflow: 'auto' }}>
              {displayedConfigSnippet}
            </pre>
          </div>
        </div>
      )}

      <div className="panel-heading">MCP 실시간 로그</div>
      <div
        ref={logRef}
        onScroll={handleLogScroll}
        className="terminal-output"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="MCP 실시간 로그"
        style={{ minHeight: 140 }}
      >
        {logs.map((line, idx) => (
          <div key={idx} className="term-system">
            {line}
          </div>
        ))}
      </div>
    </div>
  );
};
