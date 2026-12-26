import React, { useEffect, useRef, useState } from 'react';
import { Send, Sparkles, Square, Terminal } from 'lucide-react';
import type { CliOutputEvent, InstalledCodockSdkExtension } from '../types/project';
import { buildSdkAiContextSummary } from '../../sdk/codock-sdk-extension';

interface AntigravityPanelProps {
  workspaceDir: string;
  onNotify: (msg: string) => void;
  sdkExtensions?: InstalledCodockSdkExtension[];
}

const TERMINAL_AUTOSCROLL_THRESHOLD_PX = 24;
const MAX_TERMINAL_LINES = 300;
const MAX_TERMINAL_CHARS = 256_000;
const MAX_TERMINAL_CHUNK_CHARS = 32_768;

export function appendCappedTerminalLine(prev: CliOutputEvent[], ev: CliOutputEvent): CliOutputEvent[] {
  const rawData = typeof ev?.data === 'string' ? ev.data : String(ev?.data ?? '');
  const safeData =
    rawData.length > MAX_TERMINAL_CHUNK_CHARS
      ? `${rawData.slice(0, MAX_TERMINAL_CHUNK_CHARS)}\n...[출력 길이 초과로 생략됨]\n`
      : rawData;
  const next = [...prev, { ...ev, data: safeData }];
  while (next.length > MAX_TERMINAL_LINES) {
    next.shift();
  }
  let totalChars = 0;
  for (let i = next.length - 1; i >= 0; i -= 1) {
    // CDK-R76-04: narrow the per-line payload — a queued/IPC event could carry a non-string `data`.
    const lineData = typeof next[i]?.data === 'string' ? next[i].data : String(next[i]?.data ?? '');
    totalChars += lineData.length;
    if (totalChars > MAX_TERMINAL_CHARS && i > 0) {
      return next.slice(i);
    }
  }
  return next;
}

export const AntigravityPanel: React.FC<AntigravityPanelProps> = ({
  workspaceDir,
  onNotify,
  sdkExtensions = [],
}) => {
  const isElectronCliAvailable = typeof window !== 'undefined' && Boolean(window.codockElectron?.cli);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [promptText, setPromptText] = useState('');
  const [stdinInput, setStdinInput] = useState('');
  const [lines, setLines] = useState<CliOutputEvent[]>([
    {
      sessionId: 'init',
      stream: 'system',
      data: '임베드 Antigravity CLI / UTF-8 Shell 준비 완료.\n프롬프트를 바로 보내거나 Antigravity CLI 세션을 시작하세요.\n',
      timestamp: Date.now(),
    },
  ]);
  const [tools, setTools] = useState({
    antigravity: false,
    cloudflared: false,
    dart: false,
  });
  const terminalRef = useRef<HTMLDivElement | null>(null);
  const autoScrollRef = useRef(true);
  const sessionIdRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);
  const launchingRef = useRef(false);
  const launchGenRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      const activeId = sessionIdRef.current;
      sessionIdRef.current = null;
      if (activeId) {
        void window.codockElectron?.cli?.kill(activeId).catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useEffect(() => {
    const cli = window.codockElectron?.cli;
    if (!cli) return;
    let cancelled = false;
    void cli.detectTools().then((detected) => {
      if (!cancelled) setTools(detected);
    }).catch(() => {});
    const unsubscribe = cli.onOutput((ev) => {
      if (cancelled) return;
      if (!ev || typeof ev !== 'object') return;
      if (ev.sessionId && ev.sessionId !== sessionIdRef.current) return;
      const safeStream: 'stdout' | 'stderr' | 'system' =
        ev.stream === 'stdout' || ev.stream === 'stderr' || ev.stream === 'system' ? ev.stream : 'stdout';
      const evData = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
      setLines((prev) => appendCappedTerminalLine(prev, { ...ev, stream: safeStream, data: evData }));
      if (
        ev.sessionId === sessionIdRef.current &&
        ((ev.stream === 'system' && evData.includes('[세션 종료:')) ||
          (ev.stream === 'stderr' && evData.includes('CLI를 찾을 수 없습니다')))
      ) {
        sessionIdRef.current = null;
        setSessionId(null);
      }
    });
    return () => {
      cancelled = true;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, []);

  useEffect(() => {
    const el = terminalRef.current;
    if (!el || !autoScrollRef.current) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: reduceMotion ? 'auto' : 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
  }, [lines]);

  const handleTerminalScroll = () => {
    const el = terminalRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    autoScrollRef.current = distanceFromBottom <= TERMINAL_AUTOSCROLL_THRESHOLD_PX;
  };

  const launch = async (command: string, args: string[] = []): Promise<boolean> => {
    if (launchingRef.current) return false;
    const cli = window.codockElectron?.cli;
    if (!cli) {
      onNotify('임베드 Antigravity CLI는 Electron 데스크톱 앱에서 실행됩니다.');
      return false;
    }
    const gen = ++launchGenRef.current;
    launchingRef.current = true;
    setLaunching(true);
    autoScrollRef.current = true;
    try {
      const prevSessionId = sessionIdRef.current;
      if (prevSessionId) {
        try {
          await cli.kill(prevSessionId);
        } catch {
          // ignore stale session kill error before launching a new session
        }
      }
      if (!isMountedRef.current || launchGenRef.current !== gen) return false;
      const res = await cli.start(command, args, workspaceDir);
      if (!res?.sessionId || typeof res.sessionId !== 'string') {
        if (isMountedRef.current && launchGenRef.current === gen) {
          onNotify('CLI 실행 오류: 세션 ID를 받지 못했습니다.');
        }
        return false;
      }
      if (!isMountedRef.current || launchGenRef.current !== gen) {
        void cli.kill(res.sessionId).catch(() => {});
        return false;
      }
      sessionIdRef.current = res.sessionId;
      setSessionId(res.sessionId);
      return true;
    } catch (err) {
      if (isMountedRef.current && launchGenRef.current === gen) {
        onNotify(`CLI 실행 오류: ${err instanceof Error ? err.message : String(err)}`);
      }
      return false;
    } finally {
      if (launchGenRef.current === gen) {
        launchingRef.current = false;
        if (isMountedRef.current) setLaunching(false);
      }
    }
  };

  const runAntigravityPrompt = async () => {
    const text = promptText.trim();
    if (!text) {
      onNotify('Antigravity CLI에 전달할 프롬프트를 입력하세요.');
      return;
    }
    const sdkContext = buildSdkAiContextSummary(sdkExtensions);
    const fullPrompt = sdkContext ? `${sdkContext}\n\n${text}` : text;
    const started = await launch('antigravity', [fullPrompt]);
    if (started && isMountedRef.current) setPromptText('');
  };

  const stopSession = async () => {
    launchGenRef.current += 1;
    launchingRef.current = false;
    if (isMountedRef.current) setLaunching(false);
    const activeSessionId = sessionIdRef.current;
    if (!activeSessionId || !window.codockElectron?.cli) return;
    try {
      await window.codockElectron.cli.kill(activeSessionId);
    } catch {
      // ignore kill errors
    } finally {
      if (sessionIdRef.current === activeSessionId) {
        sessionIdRef.current = null;
        if (isMountedRef.current) setSessionId(null);
      }
    }
  };

  const sendLine = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeSessionId = sessionIdRef.current;
    if (!stdinInput.trim() || !activeSessionId || !window.codockElectron?.cli) return;
    const text = stdinInput;
    setStdinInput('');
    autoScrollRef.current = true;
    setLines((prev) =>
      appendCappedTerminalLine(prev, {
        sessionId: activeSessionId,
        stream: 'system',
        data: `> ${text}\n`,
        timestamp: Date.now(),
      })
    );
    try {
      await window.codockElectron.cli.sendInput(activeSessionId, text);
    } catch (err) {
      if (isMountedRef.current) {
        setStdinInput((cur) => cur || text);
        onNotify(`CLI 입력 전송 오류: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };

  return (
    <div className="dock-content">
      <div className="status-card">
        <div className="panel-heading">
          <span>임베드 Antigravity CLI</span>
          {sessionId && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={stopSession}
              aria-label="터미널 세션 종료"
            >
              <Square size={11} /> 종료
            </button>
          )}
        </div>

        <div className="pill-row">
          <button
            type="button"
            className="btn btn-cyan btn-sm"
            disabled={launching}
            aria-busy={launching}
            onClick={() => void launch('antigravity')}
          >
            <Terminal size={12} /> Antigravity CLI {tools.antigravity ? '●' : ''}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={launching}
            aria-busy={launching}
            onClick={() => void launch('shell')}
          >
            Shell (UTF-8)
          </button>
        </div>

        <div role="status" aria-live="polite" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          상태: antigravity({tools.antigravity ? '준비됨' : '미설치'}) · cloudflared(
          {tools.cloudflared ? '내장/준비됨' : '미감지'})
        </div>
        {!isElectronCliAvailable && (
          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }} data-testid="codock-ai-web-independence-note">
            AI 바이브 코딩/임베드 CLI는 Electron 데스크톱 앱에서 실행됩니다. 웹에서도 AI 없이 블록 코딩 · 직접 코드 편집 · .web.BDM 내보내기가 모두 독립 동작합니다.
          </div>
        )}
      </div>

      <div className="status-card">
        <div className="panel-heading">
          <span>Antigravity 프롬프트 실행</span>
          {sdkExtensions.length > 0 && (
            <span
              data-testid="codock-ai-sdk-context-badge"
              style={{ fontSize: 10.5, padding: '2px 6px', borderRadius: 999, background: 'rgba(99, 102, 241, 0.2)', color: '#A5B4FC' }}
            >
              SDK 확장 {sdkExtensions.length}개 반영
            </span>
          )}
          <Sparkles size={12} color="#22D3EE" />
        </div>
        <textarea
          id="antigravity-prompt-input"
          name="antigravityPrompt"
          aria-label="Antigravity 프롬프트"
          className="field-input"
          rows={2}
          placeholder="예: codock.project.json에 급식 조회 버튼과 로직을 추가해 주세요"
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
          style={{ resize: 'none' }}
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          style={{ width: 'fit-content' }}
          disabled={launching}
          aria-busy={launching}
          onClick={() => void runAntigravityPrompt()}
        >
          <Sparkles size={12} /> Antigravity로 실행
        </button>
      </div>

      <div
        ref={terminalRef}
        onScroll={handleTerminalScroll}
        className="terminal-output"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Antigravity CLI 출력"
      >
        {lines.map((l, idx) => (
          <span key={idx} className={`term-${l.stream}`}>
            {l.data}
          </span>
        ))}
      </div>

      <form className="terminal-input-row" onSubmit={sendLine}>
        <input
          id="antigravity-terminal-stdin"
          name="terminalStdin"
          type="text"
          aria-label="터미널 명령 입력"
          className="field-input"
          placeholder={sessionId ? '실행 중인 CLI에 입력...' : '먼저 위에서 Antigravity CLI 또는 Shell을 실행하세요'}
          value={stdinInput}
          disabled={!sessionId}
          onChange={(e) => setStdinInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
              e.preventDefault();
            }
          }}
        />
        <button
          type="submit"
          className="btn btn-primary btn-sm"
          disabled={!sessionId}
          title={!sessionId ? '먼저 위에서 Antigravity CLI 또는 Shell을 실행하세요.' : '명령 전송'}
          aria-label="명령 전송"
        >
          <Send size={13} />
        </button>
      </form>
    </div>
  );
};
