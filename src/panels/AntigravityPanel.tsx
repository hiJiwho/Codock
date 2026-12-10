import React, { useEffect, useRef, useState } from 'react';
import { Send, Square, Terminal } from 'lucide-react';
import type { CliOutputEvent } from '../types/project';

interface AntigravityPanelProps {
  workspaceDir: string;
  onNotify: (msg: string) => void;
}

export const AntigravityPanel: React.FC<AntigravityPanelProps> = ({ workspaceDir, onNotify }) => {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [lines, setLines] = useState<CliOutputEvent[]>([
    {
      sessionId: 'init',
      stream: 'system',
      data: 'Antigravity / Gemini / Shell 임베드 CLI 터미널 준비 완료.\n위 버튼으로 CLI 세션을 바로 실행하세요.\n',
      timestamp: Date.now(),
    },
  ]);
  const [tools, setTools] = useState({
    antigravity: false,
    gemini: false,
    cloudflared: false,
    dart: false,
  });
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const cli = window.codockElectron?.cli;
    if (!cli) return;
    void cli.detectTools().then(setTools);
    return cli.onOutput((ev) => {
      setLines((prev) => [...prev.slice(-300), ev]);
    });
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lines]);

  const launch = async (command: string, args: string[] = []) => {
    const cli = window.codockElectron?.cli;
    if (!cli) {
      onNotify('임베드 Antigravity CLI는 Electron 데스크톱 앱에서 실행됩니다.');
      return;
    }
    if (sessionId) {
      await cli.kill(sessionId);
    }
    const res = await cli.start(command, args, workspaceDir || '.');
    setSessionId(res.sessionId);
  };

  const stopSession = async () => {
    if (!sessionId || !window.codockElectron?.cli) return;
    await window.codockElectron.cli.kill(sessionId);
    setSessionId(null);
  };

  const sendLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || !sessionId || !window.codockElectron?.cli) return;
    const text = input;
    setInput('');
    setLines((prev) => [
      ...prev,
      { sessionId, stream: 'system', data: `> ${text}\n`, timestamp: Date.now() },
    ]);
    await window.codockElectron.cli.sendInput(sessionId, text);
  };

  return (
    <div className="dock-content">
      <div className="status-card">
        <div className="panel-heading">
          <span>임베드 Antigravity CLI</span>
          {sessionId && (
            <button type="button" className="btn btn-danger btn-sm" onClick={stopSession}>
              <Square size={11} /> 종료
            </button>
          )}
        </div>

        <div className="pill-row">
          <button type="button" className="btn btn-cyan btn-sm" onClick={() => launch('antigravity')}>
            <Terminal size={12} /> Antigravity {tools.antigravity ? '●' : ''}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => launch('gemini')}>
            Gemini CLI {tools.gemini ? '●' : ''}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => launch('shell')}>
            Shell
          </button>
        </div>

        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          감지됨: antigravity({tools.antigravity ? 'O' : 'X'}) · gemini({tools.gemini ? 'O' : 'X'}) ·
          cloudflared({tools.cloudflared ? 'O' : 'X'}) · dart({tools.dart ? 'O' : 'X'})
        </div>
      </div>

      <div className="terminal-output">
        {lines.map((l, idx) => (
          <span key={idx} className={`term-${l.stream}`}>
            {l.data}
          </span>
        ))}
        <div ref={endRef} />
      </div>

      <form className="terminal-input-row" onSubmit={sendLine}>
        <input
          type="text"
          className="field-input"
          placeholder={sessionId ? 'CLI에 명령 또는 프롬프트 입력...' : '먼저 위에서 CLI를 실행하세요'}
          value={input}
          disabled={!sessionId}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={!sessionId}>
          <Send size={13} />
        </button>
      </form>
    </div>
  );
};
