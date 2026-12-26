import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Copy,
  Link2,
  Play,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Square,
  Unplug,
} from 'lucide-react';
import type { CodockProject, McpStatus } from '../types/project';
import {
  maskNamedTunnelToken,
  redactNamedTunnelTokenInText,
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
import {
  P2P_QR_MAX_BYTES,
  encodeP2pQrMatrix,
  renderP2pQrSvgPath,
} from '../../sdk/p2p-qr-code';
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

function localizeNamedTunnelError(err: string): string {
  if (!err) return err;
  if (/[\uAC00-\uD7A3]/.test(err)) return err;
  if (err.includes('whitespace or control')) return '공백이나 제어 문자를 포함할 수 없습니다.';
  if (err.includes('ASCII characters')) return 'ASCII 도메인만 입력할 수 있습니다 (한글 도메인은 punycode xn-- 형식 사용).';
  if (err.includes('wildcards')) return '와일드카드(*), 인증 정보(@), 역슬래시 등은 사용할 수 없습니다.';
  if (err.includes('must use https://')) return 'Named Tunnel 주소는 반드시 https:// 프로토콜을 사용해야 합니다.';
  if (err.includes('credentials')) return '도메인 주소에 사용자 인증 정보(@)를 포함할 수 없습니다.';
  if (err.includes('query or fragment')) return '도메인 주소에 쿼리(?)나 프래그먼트(#)를 포함할 수 없습니다.';
  if (err.includes('must not include a path') || err.includes('bare host')) return '도메인만 입력해 주세요 (경로·포트·쿼리는 제외).';
  if (err.includes('leading, trailing, or consecutive dots')) return '도메인 앞뒤 또는 연속된 점(.)은 사용할 수 없습니다.';
  if (err.includes('non-443 port')) return 'Named Tunnel 주소에는 기본 포트(443) 외의 포트를 지정할 수 없습니다.';
  if (err.includes('IP literals')) return 'IP 주소가 아닌 고정 도메인(FQDN)을 입력해 주세요.';
  if (err.includes('trycloudflare.com')) return 'localhost·내부 도메인·trycloudflare.com 주소는 Named Tunnel로 사용할 수 없습니다.';
  if (err.includes('valid FQDN')) return '최소 두 단계 이상의 유효한 도메인(예: mcp.example.com)을 입력해 주세요.';
  if (err.includes('DNS label') || err.includes('punycode TLD')) return '도메인 형식이 올바르지 않습니다.';
  if (err.includes('token length')) return 'Tunnel 토큰은 32자 이상 4,096자 이하로 입력해 주세요.';
  if (err.includes('start with a hyphen')) return 'Tunnel 토큰은 하이픈(-)으로 시작할 수 없습니다.';
  if (err.includes('disallowed characters')) return 'Tunnel 토큰에 허용되지 않은 문자가 포함되어 있습니다.';
  return `입력 형식 오류: ${err}`;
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
  const [p2pSessionId, setP2pSessionId] = useState<string | null>(null);
  const [p2pRemoteCode, setP2pRemoteCode] = useState<string>('');
  const [p2pError, setP2pError] = useState<string | null>(null);
  const [p2pBusy, setP2pBusy] = useState(false);
  const [p2pRpcBusy, setP2pRpcBusy] = useState(false);
  const [p2pRpcResult, setP2pRpcResult] = useState<string>('');
  const [p2pShowQr, setP2pShowQr] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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
  const p2pOpGenRef = useRef(0);
  const p2pBusyRef = useRef(false);
  const p2pRpcBusyRef = useRef(false);
  const p2pLocalCodeRef = useRef<HTMLDivElement | null>(null);
  const p2pSectionRef = useRef<HTMLDivElement | null>(null);
  const namedAccordionBtnRef = useRef<HTMLButtonElement | null>(null);
  const namedHostnameInputRef = useRef<HTMLInputElement | null>(null);
  const namedTokenRef = useRef('');
  namedTokenRef.current = namedToken;
  const sessionTokenRef = useRef('');
  sessionTokenRef.current = status.token ?? '';
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // CDK-R61-06: generic secret pattern scrubber so tokens in early errors/logs (before refs populate or after clear) are still redacted
  const scrubGenericSecrets = (text: string): string =>
    text
      .replace(/((?:https?|wss?|socks5h?):\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
      .replace(/([?&#](?:(?:access_|refresh_|id_)?token|api_?key|client_secret|secret|password)=)[^&\s#]+/gi, '$1[REDACTED]')
      .replace(/(\bTUNNEL_TOKEN\s*=\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"']+)/gi, '$1[REDACTED]')
      .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]')
      .replace(/\bBearer(?:%20|\s+)[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?![A-Za-z0-9_=-])/g, '[JWT_REDACTED]')
      .replace(/\beyJ[A-Za-z0-9_-]{24,}={0,2}(?![A-Za-z0-9_=-])/g, '[TOKEN_REDACTED]')
      .replace(/\bcdk_[A-Za-z0-9_-]{8,}/g, 'cdk_[REDACTED]');

  const redactActiveTokens = (text: string): string => {
    const activeNamedToken = namedTokenRef.current.trim();
    const activeSessionToken = sessionTokenRef.current.trim();
    let out =
      activeNamedToken.length >= 8
        ? redactNamedTunnelTokenInText(text, activeNamedToken)
        : text;
    if (activeSessionToken.length >= 8) {
      out = redactNamedTunnelTokenInText(out, activeSessionToken);
    }
    return scrubGenericSecrets(out);
  };

  const redactWithExtraTokens = (text: string, ...extraTokens: Array<string | null | undefined>): string => {
    let out = redactActiveTokens(text);
    for (const rawTok of extraTokens) {
      const tok = typeof rawTok === 'string' ? rawTok.trim() : '';
      if (tok.length >= 8) {
        out = redactNamedTunnelTokenInText(out, tok);
      }
    }
    return out;
  };

  const appendLogLine = (line: string) => {
    // CDK-R51-05 / CDK-R54-02: redact active Named Tunnel & session Bearer tokens BEFORE slicing
    const MAX_MCP_LOG_LINE_CHARS = 8_192;
    const activeNamedToken = namedTokenRef.current.trim();
    const activeSessionToken = sessionTokenRef.current.trim();
    let preRedacted =
      activeNamedToken.length >= 8
        ? redactNamedTunnelTokenInText(line, activeNamedToken)
        : line;
    if (activeSessionToken.length >= 8) {
      preRedacted = redactNamedTunnelTokenInText(preRedacted, activeSessionToken);
    }
    const truncated =
      preRedacted.length > MAX_MCP_LOG_LINE_CHARS
        ? `${preRedacted.slice(0, MAX_MCP_LOG_LINE_CHARS)}...[생략됨]`
        : preRedacted;
    let safeLine =
      preRedacted.length > MAX_MCP_LOG_LINE_CHARS && activeNamedToken.length >= 8
        ? redactNamedTunnelTokenInText(truncated, activeNamedToken)
        : truncated;
    if (preRedacted.length > MAX_MCP_LOG_LINE_CHARS && activeSessionToken.length >= 8) {
      safeLine = redactNamedTunnelTokenInText(safeLine, activeSessionToken);
    }
    setLogs((prev) => [...prev.slice(-80), scrubGenericSecrets(safeLine)]);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      p2pOpGenRef.current += 1;
      p2pBusyRef.current = false;
      p2pRpcBusyRef.current = false;
      statusVersionRef.current += 1;
      busyRef.current = false;
      if (copyFeedbackTimerRef.current) {
        clearTimeout(copyFeedbackTimerRef.current);
        copyFeedbackTimerRef.current = null;
      }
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
          setStatus(s.lastError ? { ...s, lastError: redactWithExtraTokens(s.lastError, s.token) } : s);
        }
      })
      .catch((err) => {
        if (cancelled || statusVersionRef.current !== reqVersion) return;
        const msg = err instanceof Error ? err.message : String(err);
        setStatus((prev) => ({ ...prev, lastError: redactActiveTokens(`MCP 상태 조회 실패: ${msg}`) }));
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

  const p2pOrigin = useMemo(
    () =>
      typeof window !== 'undefined' &&
      window.location?.origin &&
      window.location.origin !== 'null' &&
      (window.location.origin.startsWith('https://') ||
        window.location.origin.startsWith('http://localhost') ||
        window.location.origin.startsWith('http://127.0.0.1'))
        ? window.location.origin
        : undefined,
    []
  );
  const p2pInspectOpts = useMemo(
    () => (p2pOrigin ? { allowedOrigins: [p2pOrigin] } : undefined),
    [p2pOrigin]
  );

  const ensureP2pTransport = (): P2pMcpTransport => {
    if (!p2pRef.current) {
      const origin = p2pOrigin;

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
    if (p2pBusy || p2pBusyRef.current) return;
    if (p2pState === 'connected') {
      setP2pError('이미 연결되어 있습니다. 새 Offer를 생성하려면 먼저 연결 해제 또는 초기화를 눌러 주세요.');
      return;
    }
    const opGen = ++p2pOpGenRef.current;
    p2pBusyRef.current = true;
    setP2pBusy(true);
    setP2pError(null);
    setP2pRpcResult('');
    setP2pShowQr(false);
    setP2pLocalCode('');
    setP2pLocalRole(null);
    setP2pSessionId(null);
    try {
      const transport = ensureP2pTransport();
      const res = await transport.createOffer();
      if (!isMountedRef.current || opGen !== p2pOpGenRef.current) return;
      if (!res.ok) {
        const safeErr = redactActiveTokens(res.error);
        setP2pError(safeErr);
        onNotify(`P2P Offer 생성 실패: ${safeErr}`);
        return;
      }
      setP2pLocalCode(res.code);
      setP2pLocalRole('offer');
      setP2pSessionId(res.sessionId);
      onNotify(`P2P Offer 코드 생성 완료 (ICE ${res.iceCandidateCount}건) — 코드를 복사해 상대방에게 전달해 주세요.`);
    } catch (err) {
      if (isMountedRef.current && opGen === p2pOpGenRef.current) {
        const msg = redactActiveTokens(err instanceof Error ? err.message : String(err));
        setP2pError(`P2P Offer 생성 오류: ${msg}`);
      }
    } finally {
      if (opGen === p2pOpGenRef.current) {
        p2pBusyRef.current = false;
        if (isMountedRef.current) setP2pBusy(false);
      }
    }
  };

  const handleApplyRemoteP2pCode = async () => {
    if (p2pBusy || p2pBusyRef.current) return;
    const raw = p2pRemoteCode.trim();
    if (!raw) {
      setP2pError('상대방의 codock-p2p:v1:... 코드를 붙여넣어 주세요.');
      return;
    }
    const inspected = inspectP2pSignalingCode(raw, p2pInspectOpts);
    if (!inspected.ok) {
      setP2pError(`시그널링 코드 검증 실패: ${inspected.error}`);
      return;
    }
    if (inspected.role === 'offer' && p2pState === 'connected') {
      setP2pError('이미 연결되어 있습니다. 새 Offer를 수락하려면 먼저 연결 해제 또는 초기화를 눌러 주세요.');
      return;
    }
    if (inspected.role === 'answer' && (p2pLocalRole !== 'offer' || p2pState !== 'awaiting-answer')) {
      setP2pError('Answer 코드를 적용하려면 먼저 [세션 시작 (Offer 생성)]으로 Offer를 생성해 주세요.');
      return;
    }
    if (inspected.role === 'answer' && p2pSessionId && inspected.payload.sessionId !== p2pSessionId) {
      setP2pError('입력한 Answer 코드의 세션 ID가 현재 Offer와 일치하지 않습니다.');
      return;
    }

    const opGen = ++p2pOpGenRef.current;
    p2pBusyRef.current = true;
    setP2pBusy(true);
    setP2pError(null);
    try {
      const transport = ensureP2pTransport();
      if (inspected.role === 'offer') {
        const res = await transport.acceptOfferAndCreateAnswer(raw);
        if (!isMountedRef.current || opGen !== p2pOpGenRef.current) return;
        if (!res.ok) {
          const safeErr = redactActiveTokens(res.error);
          setP2pError(safeErr);
          onNotify(`P2P Answer 생성 실패: ${safeErr}`);
          return;
        }
        setP2pLocalCode(res.code);
        setP2pLocalRole('answer');
        setP2pSessionId(res.sessionId);
        setP2pRemoteCode('');
        setP2pShowQr(false);
        onNotify('P2P Answer 코드 생성 완료 — 복사해 상대방에게 전달해 주세요.');
      } else {
        const res = await transport.acceptAnswer(raw);
        if (!isMountedRef.current || opGen !== p2pOpGenRef.current) return;
        if (!res.ok) {
          const safeErr = redactActiveTokens(res.error);
          setP2pError(safeErr);
          onNotify(`P2P Answer 적용 실패: ${safeErr}`);
          return;
        }
        setP2pRemoteCode('');
        onNotify('P2P Answer 적용 완료 — DataChannel 연결을 수립 중입니다.');
      }
    } catch (err) {
      if (isMountedRef.current && opGen === p2pOpGenRef.current) {
        const msg = redactActiveTokens(err instanceof Error ? err.message : String(err));
        setP2pError(`P2P 시그널링 처리 오류: ${msg}`);
      }
    } finally {
      if (opGen === p2pOpGenRef.current) {
        p2pBusyRef.current = false;
        if (isMountedRef.current) setP2pBusy(false);
      }
    }
  };

  const handleDisconnectP2p = () => {
    p2pOpGenRef.current += 1;
    p2pBusyRef.current = false;
    p2pRpcBusyRef.current = false;
    p2pRef.current?.close();
    setP2pState('closed');
    setP2pDetail('사용자가 P2P 연결을 해제했습니다.');
    setP2pLocalCode('');
    setP2pLocalRole(null);
    setP2pSessionId(null);
    setP2pError(null);
    setP2pShowQr(false);
    setP2pRpcResult('');
    setP2pBusy(false);
    setP2pRpcBusy(false);
    appendLogLine('[P2P] 연결 해제됨');
    onNotify('P2P 연결을 해제했습니다.');
  };

  const handleResetP2p = () => {
    p2pOpGenRef.current += 1;
    p2pBusyRef.current = false;
    p2pRpcBusyRef.current = false;
    p2pRef.current?.reset();
    setP2pState('idle');
    setP2pDetail('');
    setP2pLocalCode('');
    setP2pLocalRole(null);
    setP2pSessionId(null);
    setP2pRemoteCode('');
    setP2pError(null);
    setP2pRpcResult('');
    setP2pShowQr(false);
    setP2pBusy(false);
    setP2pRpcBusy(false);
    appendLogLine('[P2P] 세션 초기화됨');
  };

  const handlePingP2pMcp = async () => {
    // CDK-R51-07: guard against stale RPC response after disconnect/reset & rapid double-clicks
    if (!p2pRef.current || p2pState !== 'connected' || p2pRpcBusy || p2pRpcBusyRef.current) return;
    const opGen = p2pOpGenRef.current;
    p2pRpcBusyRef.current = true;
    setP2pRpcBusy(true);
    setP2pError(null);
    try {
      const initRes = await p2pRef.current.sendRequest('initialize', {});
      if (!isMountedRef.current || opGen !== p2pOpGenRef.current) return;
      const toolsRes = await p2pRef.current.sendRequest('tools/list', {});
      if (!isMountedRef.current || opGen !== p2pOpGenRef.current) return;
      const summary = JSON.stringify({ initialize: initRes, tools: toolsRes }, null, 2);
      setP2pRpcResult(summary);
      appendLogLine('[P2P] MCP JSON-RPC initialize + tools/list 응답 수신 완료');
      onNotify('P2P MCP JSON-RPC 연결 확인 완료');
    } catch (err) {
      if (!isMountedRef.current || opGen !== p2pOpGenRef.current) return;
      const msg = redactActiveTokens(err instanceof Error ? err.message : String(err));
      setP2pError(`P2P JSON-RPC 오류: ${msg}`);
      appendLogLine(`[P2P] JSON-RPC 오류: ${msg}`);
    } finally {
      if (opGen === p2pOpGenRef.current) {
        p2pRpcBusyRef.current = false;
        if (isMountedRef.current) setP2pRpcBusy(false);
      }
    }
  };

  const handlePasteRemoteP2pCode = async () => {
    if (p2pBusy || p2pBusyRef.current) return;
    if (!navigator.clipboard?.readText) {
      setP2pError('이 브라우저에서는 자동 붙여넣기를 지원하지 않습니다. 입력란에서 Ctrl+V / Cmd+V로 붙여넣어 주세요.');
      return;
    }
    const opGen = p2pOpGenRef.current;
    try {
      const text = await navigator.clipboard.readText();
      if (!isMountedRef.current || opGen !== p2pOpGenRef.current || p2pBusyRef.current) return;
      if (!text.trim()) {
        onNotify('클립보드가 비어 있습니다.');
        return;
      }
      setP2pRemoteCode(text.trim());
      setP2pError(null);
      onNotify('클립보드에서 시그널링 코드를 불러왔습니다.');
    } catch {
      if (isMountedRef.current && opGen === p2pOpGenRef.current && !p2pBusyRef.current) {
        setP2pError('클립보드 읽기 권한이 거부되었습니다. 입력란에서 직접 Ctrl+V / Cmd+V로 붙여넣어 주세요.');
      }
    }
  };

  const redactStatusError = (s: McpStatus): McpStatus => (s.lastError ? { ...s, lastError: redactActiveTokens(s.lastError) } : s);

  const redactStatusErrorWithToken = (s: McpStatus, extraToken?: string | null): McpStatus =>
    s.lastError ? { ...s, lastError: redactWithExtraTokens(s.lastError, s.token, extraToken) } : s;

  const toggleServer = async () => {
    if (busyRef.current) return;
    const api = window.codockElectron?.mcp;
    if (!api) {
      onNotify('MCP 서버와 Cloudflare 터널은 Electron 데스크톱 앱에서 실행됩니다. 웹에서는 위의 WebRTC P2P 게스트 모드를 이용해 주세요.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    const actionVersion = ++statusVersionRef.current;
    try {
      if (status.running) {
        const next = redactStatusErrorWithToken(await api.stop(), sessionTokenRef.current);
        if (!isMountedRef.current || statusVersionRef.current !== actionVersion) return;
        setShowToken(false);
        setStatus(next);
      } else {
        const next = redactStatusErrorWithToken(await api.start(workspaceDir, withTunnel, project));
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
      const msg = redactActiveTokens(err instanceof Error ? err.message : String(err));
      setStatus((prev) => ({ ...prev, lastError: msg }));
      onNotify(`MCP 서버 오류: ${msg}`);
    } finally {
      if (statusVersionRef.current === actionVersion) {
        busyRef.current = false;
        if (isMountedRef.current) {
          setBusy(false);
        }
      }
    }
  };

  const markCopied = (key: string) => {
    setCopiedKey(key);
    if (copyFeedbackTimerRef.current) clearTimeout(copyFeedbackTimerRef.current);
    copyFeedbackTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setCopiedKey(null);
    }, 1_800);
  };

  const copyText = async (text: string, label: string, feedbackKey?: string, selectEl?: HTMLElement | null) => {
    if (!text) {
      onNotify(`복사할 ${label} 값이 없습니다.`);
      return;
    }
    let copied = false;
    if (!navigator.clipboard?.writeText) {
      copied = false;
    } else {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (!copied && typeof document !== 'undefined') {
      let ta: HTMLTextAreaElement | null = null;
      try {
        ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', 'true');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        if (ta && ta.parentNode) {
          ta.parentNode.removeChild(ta);
        }
      }
    }
    if (!isMountedRef.current) return;
    if (copied) {
      if (feedbackKey) markCopied(feedbackKey);
      if (isMountedRef.current) onNotify(`${label} 복사됨`);
      return;
    }
    if (selectEl && typeof window !== 'undefined' && window.getSelection) {
      try {
        const range = document.createRange();
        range.selectNodeContents(selectEl);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      } catch {
        // Ignore selection failure
      }
    }
    onNotify(`${label} 자동 복사에 실패했습니다. 선택된 텍스트를 Ctrl+C / Cmd+C로 복사해 주세요.`);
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
        hostError: localizeNamedTunnelError(fullRes.error),
        tokenError: null,
        endpointUrl: null,
        maskedToken: null,
      };
    }
    return {
      status: 'error' as const,
      badgeLabel: '오류',
      badgeTone: 'err' as BadgeTone,
      hostError: hostRes.ok ? null : localizeNamedTunnelError(hostRes.error),
      tokenError: tokenRes.ok ? null : localizeNamedTunnelError(tokenRes.error),
      endpointUrl: hostRes.ok ? hostRes.endpointUrl : null,
      maskedToken: hasTok ? maskNamedTunnelToken(namedToken) : null,
    };
  }, [namedHostname, namedToken]);

  const p2pBadge = getP2pStateBadge(p2pState);
  const quickTunnelActive = Boolean(status.tunnelRunning || status.tunnelUrl);
  const quickTunnelDegraded = Boolean(status.running && withTunnel && !quickTunnelActive && status.lastError);
  const quickTunnelBadge: { label: string; tone: BadgeTone } = !isElectronMcpAvailable
    ? { label: '데스크톱 전용', tone: 'muted' }
    : quickTunnelActive
      ? { label: '실행 중', tone: 'ok' }
      : quickTunnelDegraded
        ? { label: '터널 오류', tone: 'err' }
        : { label: '중지됨', tone: 'muted' };
  const localMcpBadge: { label: string; tone: BadgeTone } = !isElectronMcpAvailable
    ? { label: '데스크톱 전용', tone: 'muted' }
    : status.running
      ? { label: status.port ? `실행 중 :${status.port}` : '실행 중', tone: 'ok' }
      : { label: '중지됨', tone: 'muted' };

  const remotePreview = useMemo(() => {
    const trimmed = p2pRemoteCode.trim();
    if (!trimmed) return null;
    return inspectP2pSignalingCode(trimmed, p2pInspectOpts);
  }, [p2pRemoteCode, p2pInspectOpts]);

  const remoteApplyDisabledReason = useMemo(() => {
    if (p2pBusy) return '시그널링 코드를 처리 중입니다.';
    if (!p2pRemoteCode.trim()) return '상대방 시그널링 코드를 먼저 붙여넣어 주세요.';
    if (!remotePreview || !remotePreview.ok) return '유효한 codock-p2p:v1:... 코드를 입력해 주세요.';
    if (remotePreview.role === 'offer' && p2pState === 'connected') {
      return '이미 연결되어 있습니다. 새 Offer를 수락하려면 먼저 연결 해제 또는 초기화를 눌러 주세요.';
    }
    if (remotePreview.role === 'answer' && (p2pLocalRole !== 'offer' || p2pState !== 'awaiting-answer')) {
      return 'Answer 코드는 먼저 [세션 시작 (Offer 생성)] 후 적용할 수 있습니다.';
    }
    if (remotePreview.role === 'answer' && p2pSessionId && remotePreview.payload.sessionId !== p2pSessionId) {
      return 'Answer 코드의 세션 ID가 현재 Offer와 다릅니다.';
    }
    return null;
  }, [p2pBusy, p2pRemoteCode, remotePreview, p2pLocalRole, p2pState, p2pSessionId]);

  const p2pQrData = useMemo(() => {
    if (!p2pShowQr || !p2pLocalCode) return null;
    try {
      const matrix = encodeP2pQrMatrix(p2pLocalCode);
      if (!matrix) return { overflow: true as const, byteLength: new TextEncoder().encode(p2pLocalCode).byteLength };
      return {
        overflow: false as const,
        matrix,
        svg: renderP2pQrSvgPath(matrix, 4),
      };
    } catch {
      return { overflow: true as const, byteLength: new TextEncoder().encode(p2pLocalCode).byteLength };
    }
  }, [p2pShowQr, p2pLocalCode]);

  const p2pNextStepHint = useMemo(() => {
    if (p2pState === 'connected') {
      return '연결 완료 — [JSON-RPC 확인]으로 읽기 전용 게스트 MCP(4종) 응답을 확인하거나 [연결 해제]로 종료할 수 있습니다.';
    }
    if (p2pState === 'awaiting-answer') {
      return '다음 단계: 위 Offer 코드를 복사해 상대방에게 전달하고, 상대방이 보낸 Answer 코드를 아래에 붙여넣어 연결하세요.';
    }
    if (p2pLocalRole === 'answer' && p2pState === 'connecting') {
      return '다음 단계: 위 Answer 코드를 복사해 Offer 생성자에게 전달하면 자동으로 연결됩니다.';
    }
    if (p2pState === 'closed') {
      return 'P2P 연결이 종료되었습니다. 다시 연결하려면 [세션 시작 (Offer 생성)]을 누르거나 새 Offer 코드를 붙여넣어 주세요.';
    }
    if (p2pState === 'failed') {
      return '연결에 실패했습니다. [재시도]로 새 Offer를 생성하거나 네트워크/방화벽 상태를 확인해 주세요.';
    }
    return '1단계: 한쪽이 [세션 시작 (Offer 생성)]을 누르고 코드를 복사합니다 → 2단계: 상대방이 붙여넣어 Answer를 생성·전달합니다 → 3단계: Answer를 붙여넣으면 연결됩니다.';
  }, [p2pState, p2pLocalRole]);

  return (
    <div
      className="dock-content mcp-panel-root"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (isEscapeKey(e) && namedTunnelOpen) {
          e.preventDefault();
          e.stopPropagation();
          setNamedTunnelOpen(false);
          namedAccordionBtnRef.current?.focus();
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
              role="status"
              aria-live="polite"
              className={`mcp-status-badge mcp-status-badge--${namedTunnelEvaluation.badgeTone}`}
              data-testid="badge-named-tunnel"
            >
              {namedTunnelEvaluation.badgeLabel}
            </span>
          </div>
        </div>
      </div>

      {/* Track E: WebRTC P2P (무로그인·게스트, 웹+데스크톱) */}
      <div className="status-card" ref={p2pSectionRef} tabIndex={-1} data-testid="mcp-p2p-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5 }}>
            <Link2 size={14} color="var(--cyan)" aria-hidden="true" />
            <span>WebRTC P2P (무로그인 · 게스트)</span>
          </div>
          <span role="status" aria-live="polite" className={`mcp-status-badge mcp-status-badge--${p2pBadge.tone}`}>
            {p2pBadge.label}
          </span>
        </div>

        <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
          서버·로그인 없이 브라우저/데스크톱 간 <code>codock-p2p:v1:...</code> 코드를 교환해 DataChannel로 읽기 전용 게스트 MCP(4종) JSON-RPC를 직접 주고받습니다.
        </div>

        <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.45 }} data-testid="p2p-next-step-hint">
          {p2pNextStepHint}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {p2pState === 'failed' ? (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={p2pBusy}
              aria-busy={p2pBusy}
              onClick={() => void handleCreateP2pOffer()}
              data-testid="p2p-retry-btn"
            >
              <RefreshCw size={12} /> 재시도 (Offer 재생성)
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={p2pBusy || p2pState === 'connected'}
              aria-busy={p2pBusy}
              title={p2pState === 'connected' ? '이미 연결되어 있습니다. 새 세션을 시작하려면 먼저 연결 해제 또는 초기화를 눌러 주세요.' : '새 P2P Offer 시그널링 코드를 생성합니다.'}
              onClick={() => void handleCreateP2pOffer()}
              data-testid="p2p-create-offer-btn"
            >
              <Play size={12} /> 세션 시작 (Offer 생성)
            </button>
          )}
          {p2pState === 'connected' && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-cyan"
                disabled={p2pRpcBusy}
                aria-busy={p2pRpcBusy}
                onClick={() => void handlePingP2pMcp()}
                data-testid="p2p-rpc-ping-btn"
              >
                {p2pRpcBusy ? '확인 중...' : 'JSON-RPC 확인'}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={handleDisconnectP2p}
                data-testid="p2p-disconnect-btn"
              >
                <Unplug size={12} /> 연결 해제
              </button>
            </>
          )}
          {(p2pBusy || p2pState !== 'idle' || p2pLocalCode || p2pRemoteCode || p2pError) && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleResetP2p}
              data-testid="p2p-reset-btn"
            >
              <RefreshCw size={12} /> {p2pBusy ? '취소' : '초기화'}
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="field-label">
                내 {p2pLocalRole === 'answer' ? 'Answer' : 'Offer'} 코드 ({p2pLocalCode.length}자 · 유효 5분)
              </span>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-pressed={p2pShowQr}
                  onClick={() => setP2pShowQr((prev) => !prev)}
                  data-testid="p2p-qr-toggle-btn"
                >
                  <QrCode size={11} /> {p2pShowQr ? 'QR 숨기기' : 'QR 표시'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void copyText(
                      p2pLocalCode,
                      p2pLocalRole === 'answer' ? 'P2P Answer 코드' : 'P2P Offer 코드',
                      'p2p-local',
                      p2pLocalCodeRef.current,
                    )
                  }
                  aria-label="내 P2P 시그널링 코드 복사"
                  data-testid="p2p-copy-local-btn"
                >
                  {copiedKey === 'p2p-local' ? <Check size={11} /> : <Copy size={11} />}{' '}
                  {copiedKey === 'p2p-local' ? '복사됨' : '복사'}
                </button>
              </div>
            </div>
            <div
              ref={p2pLocalCodeRef}
              className="mono-box mcp-p2p-code"
              tabIndex={0}
              aria-label="생성된 P2P 시그널링 코드"
              data-testid="p2p-local-code"
            >
              {p2pLocalCode}
            </div>
            {p2pShowQr && p2pQrData && (
              <div className="mcp-p2p-qr-box" data-testid="p2p-qr-box">
                {p2pQrData.overflow ? (
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                    시그널링 코드 길이({p2pQrData.byteLength}바이트)가 QR 최대 용량({P2P_QR_MAX_BYTES}바이트)을 초과했습니다. 위의 <strong>복사</strong> 버튼을 사용해 텍스트로 전달해 주세요.
                  </div>
                ) : (
                  <>
                    <svg
                      className="mcp-p2p-qr-svg"
                      viewBox={p2pQrData.svg.viewBox}
                      shapeRendering="crispEdges"
                      role="img"
                      aria-label={`P2P ${p2pLocalRole === 'answer' ? 'Answer' : 'Offer'} QR 코드`}
                      style={{ background: '#FFFFFF', borderRadius: 6 }}
                    >
                      <rect width="100%" height="100%" fill="#FFFFFF" />
                      <path d={p2pQrData.svg.pathD} fill="#0F172A" />
                    </svg>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 4 }}>
                      QR v{p2pQrData.matrix.version} ({p2pQrData.matrix.size}×{p2pQrData.matrix.size})
                      {p2pQrData.matrix.denseWarning ? ' · 코드가 밀집되어 스캔이 어려우면 텍스트 복사를 권장합니다.' : ''}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <label htmlFor="mcp-p2p-remote-code" className="field-label">
              상대방 시그널링 코드 붙여넣기 (Offer → Answer 생성, 또는 Answer → 연결)
            </label>
            <button
              type="button"
              className="btn btn-sm"
              disabled={p2pBusy}
              onClick={() => void handlePasteRemoteP2pCode()}
              data-testid="p2p-paste-remote-btn"
            >
              <ClipboardPaste size={11} /> 붙여넣기
            </button>
          </div>
          <textarea
            id="mcp-p2p-remote-code"
            className="field-input mcp-p2p-textarea"
            rows={3}
            value={p2pRemoteCode}
            onChange={(e) => {
              setP2pRemoteCode(e.target.value);
              if (p2pError) setP2pError(null);
            }}
            placeholder="codock-p2p:v1:..."
            spellCheck={false}
            autoComplete="off"
            aria-invalid={Boolean(remotePreview && !remotePreview.ok)}
            aria-describedby="mcp-p2p-remote-status"
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
            <span
              id="mcp-p2p-remote-status"
              role="status"
              aria-live="polite"
              style={{
                fontSize: 11,
                color: remoteApplyDisabledReason && p2pRemoteCode.trim()
                  ? 'var(--red)'
                  : remotePreview?.ok
                    ? 'var(--green)'
                    : 'var(--text-muted)',
              }}
            >
              {remotePreview
                ? remotePreview.ok
                  ? remoteApplyDisabledReason
                    ? remoteApplyDisabledReason
                    : `검증 통과: ${remotePreview.role.toUpperCase()} (${remotePreview.payload.sessionId})`
                  : `코드 오류: ${remotePreview.error}`
                : '검증을 통과한 P2P 시그널링 코드만 입력할 수 있습니다.'}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-cyan"
              disabled={Boolean(remoteApplyDisabledReason)}
              title={remoteApplyDisabledReason ?? '검증된 시그널링 코드를 적용합니다.'}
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
            <pre className="mono-box mcp-p2p-code" style={{ maxHeight: 120 }} tabIndex={0} aria-label="DataChannel MCP JSON-RPC 응답">
              {p2pRpcResult}
            </pre>
          </div>
        )}
      </div>

      {/* 데스크톱 로컬 MCP + Quick Tunnel */}
      <div className="status-card" data-testid="mcp-desktop-server-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
            <span className={`status-dot ${status.running ? 'on' : 'off'}`} aria-hidden="true" />
            <span>로컬 MCP 서버 {status.running ? '실행 중' : '중지됨'}</span>
          </div>
          {isElectronMcpAvailable ? (
            <button
              type="button"
              className={`btn btn-sm ${status.running ? 'btn-danger' : 'btn-primary'}`}
              disabled={busy}
              aria-busy={busy}
              onClick={toggleServer}
              aria-label={status.running ? 'MCP 서버 중지' : 'MCP 서버 시작'}
              data-testid="mcp-server-toggle-btn"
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
          ) : (
            <button
              type="button"
              className="btn btn-sm"
              disabled
              aria-describedby="mcp-desktop-only-reason"
              title="로컬 MCP 서버와 Quick Tunnel은 Electron 데스크톱 앱에서만 실행할 수 있습니다."
              aria-label="MCP 서버 시작 (데스크톱 앱 전용)"
              data-testid="mcp-server-toggle-btn"
            >
              <Play size={12} /> 데스크톱 전용
            </button>
          )}
        </div>

        {!isElectronMcpAvailable && (
          <div
            id="mcp-desktop-only-reason"
            style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.45 }}
            data-testid="mcp-web-unavailable-notice"
          >
            브라우저 환경에서는 로컬 MCP 서버와 <code>cloudflared</code> Quick Tunnel을 실행할 수 없습니다. Electron 데스크톱 앱을 사용하거나, 위의{' '}
            <button
              type="button"
              className="btn-link"
              style={{ fontSize: 11, padding: 0, textDecoration: 'underline', background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer' }}
              onClick={() => {
                p2pSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                p2pSectionRef.current?.focus();
              }}
            >
              WebRTC P2P 게스트 모드
            </button>
            를 이용해 주세요.
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          {isElectronMcpAvailable ? (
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
              <span>Quick Tunnel (*.trycloudflare.com) 함께 열기</span>
            </label>
          ) : (
            <label className="checkbox-pill" style={{ width: 'fit-content', opacity: 0.65, cursor: 'not-allowed' }}>
              <input
                id="mcp-with-tunnel"
                name="withTunnel"
                type="checkbox"
                checked={false}
                disabled
                aria-describedby="mcp-desktop-only-reason"
                readOnly
              />
              <Cloud size={13} color="#94A3B8" />
              <span>Quick Tunnel (*.trycloudflare.com · 데스크톱 전용)</span>
            </label>
          )}
          <span className={`mcp-status-badge mcp-status-badge--${quickTunnelBadge.tone}`}>
            Quick Tunnel: {quickTunnelBadge.label}
          </span>
        </div>

        {status.lastError && (
          <div role="alert" style={{ fontSize: 11.5, color: '#B45309', lineHeight: 1.4 }}>{redactActiveTokens(status.lastError)}</div>
        )}
      </div>

      {/* Track F: 고급 설정 — Cloudflare 직접 로그인 Named Tunnel (고정 도메인, 검증/마스킹/상태 전용) */}
      <div className="status-card" data-testid="mcp-named-tunnel-section">
        <button
          ref={namedAccordionBtnRef}
          type="button"
          className="mcp-accordion-btn"
          aria-expanded={namedTunnelOpen}
          aria-controls="mcp-named-tunnel-body"
          onClick={() => setNamedTunnelOpen((prev) => !prev)}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12, minWidth: 0 }}>
            {namedTunnelOpen ? <ChevronDown size={14} style={{ flexShrink: 0 }} /> : <ChevronRight size={14} style={{ flexShrink: 0 }} />}
            <ShieldCheck size={14} color="var(--accent)" aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>고급: Cloudflare 직접 로그인 Named Tunnel</span>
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
                ref={namedHostnameInputRef}
                id="named-tunnel-hostname"
                type="text"
                className="field-input"
                value={namedHostname}
                onChange={(e) => setNamedHostname(e.target.value)}
                placeholder="예: mcp.my-domain.com"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={Boolean(namedTunnelEvaluation.hostError)}
                aria-describedby={namedTunnelEvaluation.hostError ? 'named-tunnel-hostname-error' : undefined}
              />
              {namedTunnelEvaluation.hostError && (
                <div id="named-tunnel-hostname-error" role="alert" style={{ fontSize: 11, color: 'var(--red)', marginTop: 3 }}>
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
                autoComplete="new-password"
                aria-invalid={Boolean(namedTunnelEvaluation.tokenError)}
                aria-describedby={namedTunnelEvaluation.tokenError ? 'named-tunnel-token-error' : undefined}
              />
              {namedTunnelEvaluation.tokenError && (
                <div id="named-tunnel-token-error" role="alert" style={{ fontSize: 11, color: 'var(--red)', marginTop: 3 }}>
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
                    namedHostnameInputRef.current?.focus();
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
        <div className="panel-heading">연동 시 사용 가능한 MCP API (데스크톱 14종 · P2P 게스트 읽기 전용 4종)</div>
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
            <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
              <div className="mono-box" style={{ flex: '1 1 180px', minWidth: 0 }}>
                {activeEndpoint}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!activeEndpoint}
                onClick={() => void copyText(activeEndpoint, 'MCP URL', 'mcp-url')}
                title="MCP URL 복사"
                aria-label="MCP URL 복사"
              >
                {copiedKey === 'mcp-url' ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
          </div>

          <div>
            <div className="field-label">세션 Bearer Token</div>
            <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
              <div className="mono-box" style={{ flex: '1 1 160px', minWidth: 0 }}>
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
                onClick={() => void copyText(status.token || '', 'Bearer Token', 'mcp-token')}
                title="Bearer Token 복사"
                aria-label="Bearer Token 복사"
              >
                {copiedKey === 'mcp-token' ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="field-label">MCP 설정 JSON</span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!clientConfigSnippet}
                onClick={() => void copyText(clientConfigSnippet, 'MCP 설정 JSON', 'mcp-json')}
                title="MCP 설정 JSON 복사"
                aria-label="MCP 설정 JSON 복사"
              >
                {copiedKey === 'mcp-json' ? <Check size={11} /> : <Copy size={11} />}{' '}
                {copiedKey === 'mcp-json' ? '복사됨' : '복사'}
              </button>
            </div>
            <pre className="mono-box" style={{ marginTop: 4, maxHeight: 120, overflow: 'auto' }} tabIndex={0} aria-label="MCP 클라이언트 설정 JSON">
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
