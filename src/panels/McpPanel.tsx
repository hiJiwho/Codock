import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Link2,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import type { CodockProject, McpStatus } from '../types/project';
import {
  maskNamedTunnelToken,
  validateNamedTunnelConfig,
  validateNamedTunnelHostname,
  validateNamedTunnelToken,
} from '../../sdk/named-tunnel-config';
import {
  P2pMcpTransport,
  createGuestMcpRequestHandler,
  inspectP2pSignalingCode,
  type P2pConnectionState,
} from '../../sdk/p2p-mcp-transport';
import { isEscapeKey } from '../utils/useModalA11y';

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

type BadgeTone = 'ok' | 'warn' | 'err' | 'muted';

function getP2pStateBadge(state: P2pConnectionState): { label: string; tone: BadgeTone } {
  switch (state) {
    case 'connected':
      return { label: '연결됨', tone: 'ok' };
    case 'creating-offer':
    case 'creating-answer':
    case 'connecting':
    case 'awaiting-answer':
      return { label: state === 'awaiting-answer' ? 'Answer 대기' : '연결 중', tone: 'warn' };
    case 'failed':
      return { label: '실패', tone: 'err' };
    case 'closed':
      return { label: '종료됨', tone: 'muted' };
    case 'idle':
    default:
      return { label: '대기', tone: 'muted' };
  }
}

export const McpPanel: React.FC<McpPanelProps> = ({ project, workspaceDir, onNotify }) => {
  const isElectronMcpAvailable =
    typeof window !== 'undefined' && Boolean(window.codockElectron?.mcp);

  const [status, setStatus] = useState<McpStatus>(INITIAL_STATUS);
  const [withTunnel, setWithTunnel] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showToken, setShowToken] = useState(false);

  // WebRTC P2P (무로그인·게스트, 웹+데스크톱) 상태
  const [p2pState, setP2pState] = useState<P2pConnectionState>('idle');
  const [p2pDetail, setP2pDetail] = useState<string>('');
  const [p2pLocalCode, setP2pLocalCode] = useState<string>('');
  const [p2pLocalRole, setP2pLocalRole] = useState<'offer' | 'answer' | null>(null);
  const [p2pRemoteCode, setP2pRemoteCode] = useState<string>('');
  const [p2pError, setP2pError] = useState<string | null>(null);
  const [p2pBusy, setP2pBusy] = useState(false);
  const [p2pRpcResult, setP2pRpcResult] = useState<string>('');

  // 고급 설정: Cloudflare 직접 로그인 Named Tunnel (스키마 검증·마스킹 UI 전용, 실행/로그인 미수행)
  const [namedTunnelOpen, setNamedTunnelOpen] = useState(false);
  const [namedHostname, setNamedHostname] = useState('');
  const [namedToken, setNamedToken] = useState('');

  useEffect(() => {
    setShowToken(false);
  }, [status.running, status.token]);

  const [logs, setLogs] = useState<string[]>([
    '[MCP] 대기 중 — 웹/데스크톱 WebRTC P2P(게스트) 또는 데스크톱 로컬 MCP·Cloudflare 터널로 외부 AI를 연결할 수 있습니다.',
  ]);
  const isMountedRef = useRef(true);
  const busyRef = useRef(false);
  const statusVersionRef = useRef(0);
  const logRef = useRef<HTMLDivElement | null>(null);
  const autoScrollLogsRef = useRef(true);
  const projectRef = useRef<CodockProject>(project);
  projectRef.current = project;
  const p2pRef = useRef<P2pMcpTransport | null>(null);

  const appendLogLine = (line: string) => {
    const MAX_MCP_LOG_LINE_CHARS = 8_192;
    const safeLine =
      line.length > MAX_MCP_LOG_LINE_CHARS
        ? `${line.slice(0, MAX_MCP_LOG_LINE_CHARS)}...[생략됨]`
        : line;
    setLogs((prev) => [...prev.slice(-80), safeLine]);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      p2pRef.current?.close();
      p2pRef.current = null;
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
    const unsubscribe = api.onLog((msg) => {
      if (cancelled) return;
      let raw = '';
      try {
        raw = typeof msg === 'string' ? msg : String(msg ?? '');
      } catch {
        raw = '[unprintable log]';
      }
      appendLogLine(raw);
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

  const ensureP2pTransport = (): P2pMcpTransport => {
    if (!p2pRef.current) {
      const origin =
        typeof window !== 'undefined' &&
        window.location?.origin &&
        window.location.origin !== 'null' &&
        (window.location.origin.startsWith('https://') ||
          window.location.origin.startsWith('http://localhost') ||
          window.location.origin.startsWith('http://127.0.0.1'))
          ? window.location.origin
          : undefined;

      p2pRef.current = new P2pMcpTransport({
        origin,
        onStateChange: (nextState, detail) => {
          if (!isMountedRef.current) return;
          setP2pState(nextState);
          if (detail !== undefined) setP2pDetail(detail);
        },
        onLog: (msg) => {
          if (!isMountedRef.current) return;
          appendLogLine(msg);
        },
        requestHandler: createGuestMcpRequestHandler(() => {
          const cur = projectRef.current;
          return {
            id: cur.meta.id,
            name: cur.meta.name,
            version: cur.meta.version,
            projectKind: cur.meta.projectKind,
            uiJson: cur.uiJson,
            tsCode: cur.tsCode,
            dartCode: cur.dartCode,
            customHtml: cur.customHtml,
            customCss: cur.customCss,
          };
        }),
      });
    }
    return p2pRef.current;
  };

  const handleCreateP2pOffer = async () => {
    if (p2pBusy) return;
    setP2pBusy(true);
    setP2pError(null);
    setP2pRpcResult('');
    try {
      const transport = ensureP2pTransport();
      const res = await transport.createOffer();
      if (!isMountedRef.current) return;
      if (!res.ok) {
        setP2pError(res.error);
        onNotify(`P2P Offer 생성 실패: ${res.error}`);
        return;
      }
      setP2pLocalCode(res.code);
      setP2pLocalRole('offer');
      onNotify(`P2P Offer 코드 생성 완료 (ICE ${res.iceCandidateCount}건)`);
    } finally {
      if (isMountedRef.current) setP2pBusy(false);
    }
  };

  const handleApplyRemoteP2pCode = async () => {
    if (p2pBusy) return;
    const raw = p2pRemoteCode.trim();
    if (!raw) {
      setP2pError('상대방의 codock-p2p:v1:... 코드를 붙여넣어 주세요.');
      return;
    }
    const inspected = inspectP2pSignalingCode(raw);
    if (!inspected.ok) {
      setP2pError(`시그널링 코드 검증 실패: ${inspected.error}`);
      return;
    }

    setP2pBusy(true);
    setP2pError(null);
    try {
      const transport = ensureP2pTransport();
      if (inspected.role === 'offer') {
        const res = await transport.acceptOfferAndCreateAnswer(raw);
        if (!isMountedRef.current) return;
        if (!res.ok) {
          setP2pError(res.error);
          onNotify(`P2P Answer 생성 실패: ${res.error}`);
          return;
        }
        setP2pLocalCode(res.code);
        setP2pLocalRole('answer');
        onNotify('P2P Answer 코드 생성 완료 — 상대방에게 전달해 주세요.');
      } else {
        const res = await transport.acceptAnswer(raw);
        if (!isMountedRef.current) return;
        if (!res.ok) {
          setP2pError(res.error);
          onNotify(`P2P Answer 적용 실패: ${res.error}`);
          return;
        }
        onNotify('P2P Answer 적용 완료 — DataChannel 연결을 대기 중입니다.');
      }
    } finally {
      if (isMountedRef.current) setP2pBusy(false);
    }
  };

  const handleResetP2p = () => {
    p2pRef.current?.reset();
    setP2pState('idle');
    setP2pDetail('');
    setP2pLocalCode('');
    setP2pLocalRole(null);
    setP2pRemoteCode('');
    setP2pError(null);
    setP2pRpcResult('');
    appendLogLine('[P2P] 세션 초기화됨');
  };

  const handlePingP2pMcp = async () => {
    if (!p2pRef.current || p2pState !== 'connected') return;
    setP2pError(null);
    try {
      const initRes = await p2pRef.current.sendRequest('initialize', {});
      const toolsRes = await p2pRef.current.sendRequest('tools/list', {});
      if (!isMountedRef.current) return;
      const summary = JSON.stringify({ initialize: initRes, tools: toolsRes }, null, 2);
      setP2pRpcResult(summary);
      appendLogLine('[P2P] MCP JSON-RPC initialize + tools/list 응답 수신 완료');
      onNotify('P2P MCP JSON-RPC 연결 확인 완료');
    } catch (err) {
      if (!isMountedRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      setP2pError(`P2P JSON-RPC 오류: ${msg}`);
      appendLogLine(`[P2P] JSON-RPC 오류: ${msg}`);
    }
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
            2,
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
      2,
    );
  }, [activeEndpoint, clientConfigSnippet, showToken, status.token, maskedToken]);

  // Named Tunnel live validation (schema/UI only — zero execution/login)
  const namedTunnelEvaluation = useMemo(() => {
    const hasHost = namedHostname.length > 0;
    const hasTok = namedToken.length > 0;
    if (!hasHost && !hasTok) {
      return {
        status: 'unconfigured' as const,
        badgeLabel: '미설정',
        badgeTone: 'muted' as BadgeTone,
        hostError: null as string | null,
        tokenError: null as string | null,
        endpointUrl: null as string | null,
        maskedToken: null as string | null,
      };
    }
    const hostRes = hasHost ? validateNamedTunnelHostname(namedHostname) : { ok: false as const, error: '고정 HTTPS 도메인을 입력해 주세요.' };
    const tokenRes = hasTok ? validateNamedTunnelToken(namedToken) : { ok: false as const, error: 'Cloudflare Named Tunnel 토큰을 입력해 주세요.' };
    if (hostRes.ok && tokenRes.ok) {
      const fullRes = validateNamedTunnelConfig({ hostname: namedHostname, token: namedToken, enabled: true });
      if (fullRes.ok) {
        return {
          status: 'verified' as const,
          badgeLabel: '검증됨',
          badgeTone: 'ok' as BadgeTone,
          hostError: null,
          tokenError: null,
          endpointUrl: fullRes.config.endpointUrl,
          maskedToken: fullRes.redacted.tokenMasked,
        };
      }
      return {
        status: 'error' as const,
        badgeLabel: '오류',
        badgeTone: 'err' as BadgeTone,
        hostError: fullRes.error,
        tokenError: null,
        endpointUrl: null,
        maskedToken: null,
      };
    }
    return {
      status: 'error' as const,
      badgeLabel: '오류',
      badgeTone: 'err' as BadgeTone,
      hostError: hostRes.ok ? null : hostRes.error,
      tokenError: tokenRes.ok ? null : tokenRes.error,
      endpointUrl: hostRes.ok ? hostRes.endpointUrl : null,
      maskedToken: hasTok ? maskNamedTunnelToken(namedToken) : null,
    };
  }, [namedHostname, namedToken]);

  const p2pBadge = getP2pStateBadge(p2pState);
  const quickTunnelActive = Boolean(status.tunnelRunning || status.tunnelUrl);
  const quickTunnelBadge: { label: string; tone: BadgeTone } = !isElectronMcpAvailable
    ? { label: '데스크톱 전용', tone: 'muted' }
    : quickTunnelActive
      ? { label: '실행 중', tone: 'ok' }
      : { label: '중지', tone: 'muted' };
  const localMcpBadge: { label: string; tone: BadgeTone } = !isElectronMcpAvailable
    ? { label: '데스크톱 전용', tone: 'muted' }
    : status.running
      ? { label: status.port ? `실행 중 :${status.port}` : '실행 중', tone: 'ok' }
      : { label: '중지', tone: 'muted' };

  const remotePreview = useMemo(() => {
    const trimmed = p2pRemoteCode.trim();
    if (!trimmed) return null;
    return inspectP2pSignalingCode(trimmed);
  }, [p2pRemoteCode]);

  return (
    <div
      className="dock-content mcp-panel-root"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (isEscapeKey(e) && namedTunnelOpen) {
          e.stopPropagation();
          setNamedTunnelOpen(false);
        }
      }}
    >
      {/* 4경로 MCP 연결 모드 한눈에 보기 */}
      <div className="status-card" data-testid="mcp-connection-modes">
        <div className="panel-heading">MCP 연결 경로 (4모드)</div>
        <div className="mcp-mode-grid" role="list" aria-label="MCP 연결 경로 상태 목록">
          <div className="mcp-mode-row" role="listitem">
            <span className="mcp-mode-name">WebRTC P2P (게스트 · 웹+데스크톱)</span>
            <span className={`mcp-status-badge mcp-status-badge--${p2pBadge.tone}`} data-testid="badge-p2p">
              {p2pBadge.label}
            </span>
          </div>
          <div className="mcp-mode-row" role="listitem">
            <span className="mcp-mode-name">로컬 MCP (데스크톱)</span>
            <span className={`mcp-status-badge mcp-status-badge--${localMcpBadge.tone}`} data-testid="badge-local-mcp">
              {localMcpBadge.label}
            </span>
          </div>
          <div className="mcp-mode-row" role="listitem">
            <span className="mcp-mode-name">Quick Tunnel (*.trycloudflare.com)</span>
            <span className={`mcp-status-badge mcp-status-badge--${quickTunnelBadge.tone}`} data-testid="badge-quick-tunnel">
              {quickTunnelBadge.label}
            </span>
          </div>
          <div className="mcp-mode-row" role="listitem">
            <span className="mcp-mode-name">고급: Cloudflare Named Tunnel</span>
            <span
              className={`mcp-status-badge mcp-status-badge--${namedTunnelEvaluation.badgeTone}`}
              data-testid="badge-named-tunnel"
            >
              {namedTunnelEvaluation.badgeLabel}
            </span>
          </div>
        </div>
      </div>

      {/* Track E: WebRTC P2P (무로그인·게스트, 웹+데스크톱) */}
      <div className="status-card" data-testid="mcp-p2p-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5 }}>
            <Link2 size={14} color="var(--cyan)" aria-hidden="true" />
            <span>WebRTC P2P (무로그인 · 게스트)</span>
          </div>
          <span className={`mcp-status-badge mcp-status-badge--${p2pBadge.tone}`}>
            {p2pBadge.label}
          </span>
        </div>

        <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
          서버·로그인 없이 브라우저/데스크톱 간 <code>codock-p2p:v1:...</code> 코드를 교환해 DataChannel로 MCP JSON-RPC를 직접 주고받습니다.
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={p2pBusy}
            aria-busy={p2pBusy}
            onClick={() => void handleCreateP2pOffer()}
            data-testid="p2p-create-offer-btn"
          >
            <Play size={12} /> 세션 시작 (Offer 생성)
          </button>
          {(p2pState !== 'idle' || p2pLocalCode || p2pRemoteCode || p2pError) && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={p2pBusy}
              onClick={handleResetP2p}
              data-testid="p2p-reset-btn"
            >
              <RefreshCw size={12} /> 초기화
            </button>
          )}
          {p2pState === 'connected' && (
            <button
              type="button"
              className="btn btn-sm btn-cyan"
              onClick={() => void handlePingP2pMcp()}
              data-testid="p2p-rpc-ping-btn"
            >
              JSON-RPC 확인
            </button>
          )}
        </div>

        {p2pDetail && (
          <div role="status" aria-live="polite" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {p2pDetail}
          </div>
        )}

        {p2pLocalCode && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span className="field-label">
                내 {p2pLocalRole === 'answer' ? 'Answer' : 'Offer'} 코드 (상대방에게 복사 전달)
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void copyText(p2pLocalCode, p2pLocalRole === 'answer' ? 'P2P Answer 코드' : 'P2P Offer 코드')}
                aria-label="내 P2P 시그널링 코드 복사"
              >
                <Copy size={11} /> 복사
              </button>
            </div>
            <div
              className="mono-box mcp-p2p-code"
              tabIndex={0}
              aria-label="생성된 P2P 시그널링 코드"
              data-testid="p2p-local-code"
            >
              {p2pLocalCode}
            </div>
          </div>
        )}

        <div>
          <label htmlFor="mcp-p2p-remote-code" className="field-label">
            상대 시그널링 코드 붙여넣기 (Offer → Answer 생성, 또는 Answer → 연결)
          </label>
          <textarea
            id="mcp-p2p-remote-code"
            className="field-input mcp-p2p-textarea"
            rows={2}
            value={p2pRemoteCode}
            onChange={(e) => {
              setP2pRemoteCode(e.target.value);
              if (p2pError) setP2pError(null);
            }}
            placeholder="codock-p2p:v1:..."
            spellCheck={false}
            autoComplete="off"
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, color: remotePreview ? (remotePreview.ok ? 'var(--green)' : 'var(--red)') : 'var(--text-muted)' }}>
              {remotePreview
                ? remotePreview.ok
                  ? `검증 통과: ${remotePreview.role.toUpperCase()} (${remotePreview.payload.sessionId})`
                  : `코드 오류: ${remotePreview.error}`
                : 'sdk/p2p-mcp-protocol.ts 검증 통과 코드만 수용'}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-cyan"
              disabled={p2pBusy || !p2pRemoteCode.trim()}
              onClick={() => void handleApplyRemoteP2pCode()}
              data-testid="p2p-apply-remote-btn"
            >
              {remotePreview?.ok && remotePreview.role === 'offer'
                ? 'Offer 수락 · Answer 생성'
                : remotePreview?.ok && remotePreview.role === 'answer'
                  ? 'Answer 적용 · 연결'
                  : '코드 검증 및 연결'}
            </button>
          </div>
        </div>

        {p2pError && (
          <div role="alert" style={{ fontSize: 11.5, color: 'var(--red)', lineHeight: 1.45 }}>
            {p2pError}
          </div>
        )}

        {p2pRpcResult && (
          <div>
            <div className="field-label">DataChannel MCP JSON-RPC 응답</div>
            <pre className="mono-box mcp-p2p-code" style={{ maxHeight: 120 }}>
              {p2pRpcResult}
            </pre>
          </div>
        )}
      </div>

      {/* 데스크톱 로컬 MCP + Quick Tunnel */}
      <div className="status-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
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

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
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
            <span>내장 Cloudflare Quick Tunnel 함께 열기</span>
          </label>
          <span className={`mcp-status-badge mcp-status-badge--${quickTunnelBadge.tone}`}>
            Quick Tunnel: {quickTunnelBadge.label}
          </span>
        </div>

        {status.lastError && (
          <div role="alert" style={{ fontSize: 11.5, color: '#B45309', lineHeight: 1.4 }}>{status.lastError}</div>
        )}
      </div>

      {/* Track F: 고급 설정 — Cloudflare 직접 로그인 Named Tunnel (고정 도메인, 검증/마스킹/상태 전용) */}
      <div className="status-card" data-testid="mcp-named-tunnel-section">
        <button
          type="button"
          className="mcp-accordion-btn"
          aria-expanded={namedTunnelOpen}
          aria-controls="mcp-named-tunnel-body"
          onClick={() => setNamedTunnelOpen((prev) => !prev)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12 }}>
            {namedTunnelOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <ShieldCheck size={14} color="var(--accent)" aria-hidden="true" />
            고급: Cloudflare 직접 로그인 Named Tunnel
          </span>
          <span className={`mcp-status-badge mcp-status-badge--${namedTunnelEvaluation.badgeTone}`}>
            {namedTunnelEvaluation.badgeLabel}
          </span>
        </button>

        {namedTunnelOpen && (
          <div id="mcp-named-tunnel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
            <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
              고정 도메인(HTTPS FQDN)과 Tunnel 토큰 형식을 검증합니다. 현재 단계에서는 <strong>스키마 검증·마스킹·상태 확인만</strong> 제공하며 실제 <code>cloudflared</code> Named Tunnel 로그인·실행은 수행하지 않습니다.
            </div>

            <div>
              <label htmlFor="named-tunnel-hostname" className="field-label">
                고정 HTTPS 도메인 (FQDN)
              </label>
              <input
                id="named-tunnel-hostname"
                type="text"
                className="field-input"
                value={namedHostname}
                onChange={(e) => setNamedHostname(e.target.value)}
                placeholder="예: mcp.my-domain.com"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={Boolean(namedTunnelEvaluation.hostError)}
              />
              {namedTunnelEvaluation.hostError && (
                <div role="alert" style={{ fontSize: 11, color: 'var(--red)', marginTop: 3 }}>
                  {namedTunnelEvaluation.hostError}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="named-tunnel-token" className="field-label">
                Cloudflare Tunnel 토큰 (마스킹 표시 · 저장 안 함)
              </label>
              <input
                id="named-tunnel-token"
                type="password"
                className="field-input"
                value={namedToken}
                onChange={(e) => setNamedToken(e.target.value)}
                placeholder="32자 이상의 Named Tunnel 토큰"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={Boolean(namedTunnelEvaluation.tokenError)}
              />
              {namedTunnelEvaluation.tokenError && (
                <div role="alert" style={{ fontSize: 11, color: 'var(--red)', marginTop: 3 }}>
                  {namedTunnelEvaluation.tokenError}
                </div>
              )}
            </div>

            {namedTunnelEvaluation.status === 'verified' && (
              <div
                role="status"
                aria-live="polite"
                className="mono-box"
                style={{ fontSize: 11, background: '#ECFDF5', borderColor: '#A7F3D0', color: '#065F46' }}
              >
                <div>엔드포인트: {namedTunnelEvaluation.endpointUrl}</div>
                <div>마스킹 토큰: {namedTunnelEvaluation.maskedToken}</div>
              </div>
            )}

            {(namedHostname || namedToken) && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setNamedHostname('');
                    setNamedToken('');
                  }}
                >
                  입력 지우기
                </button>
              </div>
            )}
          </div>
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
