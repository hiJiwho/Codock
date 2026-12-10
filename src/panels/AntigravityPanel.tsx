import React, { useEffect, useRef, useState } from 'react';
import { Send, Sparkles, Square, Terminal } from 'lucide-react';
import type { CliOutputEvent } from '../types/project';

interface AntigravityPanelProps {
  workspaceDir: string;
  onNotify: (msg: string) => void;
}

export const AntigravityPanel: React.FC<AntigravityPanelProps> = ({ workspaceDir, onNotify }) => {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [promptText, setPromptText] = useState('');
  const [stdinInput, setStdinInput] = useState('');
  const [lines, setLines] = useState<CliOutputEvent[]>([
    {
      sessionId: 'init',
      stream: 'system',
      data: '내장 Gemini CLI / Antigravity / UTF-8 Shell 준비 완료.\n아래에서 AI 프롬프트를 바로 실행하거나 터미널 세션을 시작하세요.\n',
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
      onNotify('임베드 CLI는 Electron 데스크톱 앱에서 실행됩니다.');
      return;
    }
    if (sessionId) {
      await cli.kill(sessionId);
    }
    const res = await cli.start(command, args, workspaceDir);
    setSessionId(res.sessionId);
  };

  const runAiPrompt = async (tool: 'antigravity' | 'gemini') => {
    const text = promptText.trim();
    if (!text) {
      onNotify('실행할 AI 프롬프트를 먼저 입력하세요.');
      return;
    }
    const args = tool === 'gemini' ? ['-p', text] : [text];
    await launch(tool, args);
    setPromptText('');
  };

  const stopSession = async () => {
    if (!sessionId || !window.codockElectron?.cli) return;
    await window.codockElectron.cli.kill(sessionId);
    setSessionId(null);
  };

  const sendLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stdinInput.trim() || !sessionId || !window.codockElectron?.cli) return;
    const text = stdinInput;
    setStdinInput('');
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
          <span>내장 CLI & AI 에이전트</span>
          {sessionId && (
            <button type="button" className="btn btn-danger btn-sm" onClick={stopSession}>
              <Square size={11} /> 종료
            </button>
          )}
        </div>

        <div className="pill-row">
          <button type="button" className="btn btn-cyan btn-sm" onClick={() => void launch('antigravity')}>
            <Terminal size={12} /> Antigravity {tools.antigravity ? '●' : ''}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void launch('gemini')}>
            Gemini CLI {tools.gemini ? '●' : ''}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void launch('shell')}>
            Shell (UTF-8)
          </button>
        </div>

        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          상태: cloudflared({tools.cloudflared ? '내장/준비됨' : '미감지'}) · gemini(
          {tools.gemini ? '내장/준비됨' : '미감지'}) · antigravity({tools.antigravity ? '감지됨' : '미설치'})
        </div>
      </div>

      <div className="status-card">
        <div className="panel-heading">
          <span>AI 프롬프트 원샷 실행</span>
          <Sparkles size={12} color="#22D3EE" />
        </div>
        <textarea
          className="field-input"
          rows={2}
          placeholder="예: codock.project.json을 읽고 급식 조회 버튼을 추가해줘"
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
          style={{ resize: 'none' }}
        />
        <div className="pill-row">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void runAiPrompt('gemini')}
          >
            Gemini로 실행
          </button>
          <button
            type="button"
            className="btn btn-cyan btn-sm"
            onClick={() => void runAiPrompt('antigravity')}
          >
            Antigravity로 실행
          </button>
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
          placeholder={sessionId ? '실행 중인 터미널에 입력...' : '먼저 위에서 Shell/CLI를 실행하세요'}
          value={stdinInput}
          disabled={!sessionId}
          onChange={(e) => setStdinInput(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={!sessionId}>
          <Send size={13} />
        </button>
      </form>
    </div>
  );
};
