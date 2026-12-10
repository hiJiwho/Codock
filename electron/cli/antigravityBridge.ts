import { ChildProcess, spawn, execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveCloudflaredBinary } from '../mcp/tunnelManager';

export interface CliOutputPayload {
  sessionId: string;
  stream: 'stdout' | 'stderr' | 'system';
  data: string;
  timestamp: number;
}

export interface DetectedTools {
  antigravity: boolean;
  gemini: boolean;
  cloudflared: boolean;
  dart: boolean;
}

const ANSI_REGEX =
  // eslint-disable-next-line no-control-regex
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g;

function cleanAnsi(text: string): string {
  return text.replace(ANSI_REGEX, '').replace(/\r\n/g, '\n');
}

function commandExists(cmd: string): Promise<boolean> {
  const lookup = process.platform === 'win32' ? 'where' : 'which';
  return new Promise((resolve) => {
    execFile(lookup, [cmd], { timeout: 2500 }, (err) => resolve(!err));
  });
}

function resolveAntigravityBinary(): string | null {
  const home = os.homedir();
  const isWin = process.platform === 'win32';
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const candidates = isWin
    ? [
        path.join(process.resourcesPath || '', 'bin', 'antigravity.exe'),
        path.join(process.resourcesPath || '', 'bin', 'antigravity.cmd'),
        path.join(localAppData, 'Programs', 'Antigravity', 'bin', 'antigravity.cmd'),
        path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
        path.join(home, '.antigravity', 'bin', 'antigravity.cmd'),
      ]
    : [
        path.join(process.resourcesPath || '', 'bin', 'antigravity'),
        path.join(home, '.antigravity', 'bin', 'antigravity'),
        '/usr/local/bin/antigravity',
        '/opt/homebrew/bin/antigravity',
      ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function resolveBundledGeminiCli(): string | null {
  const isWin = process.platform === 'win32';
  const candidates = [
    path.join(process.resourcesPath || '', 'gemini-cli', 'node_modules', '.bin', isWin ? 'gemini.cmd' : 'gemini'),
    path.resolve(__dirname, '..', '..', '..', 'vendor', 'gemini-cli', 'node_modules', '.bin', isWin ? 'gemini.cmd' : 'gemini'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

/**
 * Embedded Antigravity / Gemini / Shell CLI session manager.
 * - Auto-resolves bundled `cloudflared`, bundled `@google/gemini-cli`, and installed `antigravity` CLI.
 * - Forces UTF-8 on Windows (`chcp 65001`) and strips ANSI control codes.
 */
export class AntigravityCliBridge {
  private sessions = new Map<string, ChildProcess>();
  private onOutput?: (ev: CliOutputPayload) => void;

  setOutputHandler(cb: (ev: CliOutputPayload) => void): void {
    this.onOutput = cb;
  }

  async detectTools(): Promise<DetectedTools> {
    const cf = resolveCloudflaredBinary();
    const [antiPath, geminiPath, cfPath, dart] = await Promise.all([
      commandExists('antigravity'),
      commandExists('gemini'),
      cf.bundled ? Promise.resolve(true) : commandExists('cloudflared'),
      commandExists('dart'),
    ]);
    return {
      antigravity: antiPath || resolveAntigravityBinary() !== null,
      gemini: geminiPath || resolveBundledGeminiCli() !== null,
      cloudflared: cf.bundled || cfPath,
      dart,
    };
  }

  startSession(command: string, args: string[], cwd: string): { sessionId: string } {
    const sessionId = `cli_${crypto.randomBytes(6).toString('hex')}`;
    const safeCwd = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    const isWin = process.platform === 'win32';

    let actualCmd = command;
    let actualArgs = args;
    let useShell = isWin;

    if (command === 'antigravity') {
      const found = resolveAntigravityBinary();
      if (found) actualCmd = found;
    } else if (command === 'gemini') {
      const bundled = resolveBundledGeminiCli();
      if (bundled) actualCmd = bundled;
    } else if (command === 'shell') {
      if (isWin) {
        actualCmd = process.env.COMSPEC || 'cmd.exe';
        actualArgs = ['/K', 'chcp 65001 >nul'];
        useShell = false;
      } else {
        actualCmd = process.env.SHELL || '/bin/bash';
        actualArgs = [];
        useShell = false;
      }
    }

    const displayCmd =
      command === 'shell'
        ? isWin
          ? 'cmd.exe (UTF-8)'
          : process.env.SHELL || '/bin/bash'
        : `${command} ${args.join(' ')}`.trim();

    this.emit(sessionId, 'system', `$ ${displayCmd}\n[작업 폴더: ${safeCwd}]\n`);

    let child: ChildProcess;
    try {
      child = spawn(actualCmd, actualArgs, {
        cwd: safeCwd,
        shell: useShell,
        windowsHide: true,
        env: {
          ...process.env,
          FORCE_COLOR: '0',
          NO_COLOR: '1',
          LANG: 'ko_KR.UTF-8',
          PYTHONIOENCODING: 'utf-8',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      this.emit(
        sessionId,
        'stderr',
        `프로세스 시작 실패: ${err instanceof Error ? err.message : String(err)}\n`
      );
      return { sessionId };
    }

    this.sessions.set(sessionId, child);

    child.stdout?.on('data', (chunk: Buffer) => {
      this.emit(sessionId, 'stdout', cleanAnsi(chunk.toString('utf8')));
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      this.emit(sessionId, 'stderr', cleanAnsi(chunk.toString('utf8')));
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        this.emit(
          sessionId,
          'stderr',
          `'${command}' CLI가 아직 설치되지 않았습니다. (내장 Gemini CLI를 사용하거나 Antigravity 앱 설치 후 다시 시도하세요.)\n`
        );
      } else {
        this.emit(sessionId, 'stderr', `실행 오류: ${err.message}\n`);
      }
      this.sessions.delete(sessionId);
    });

    child.on('exit', (code, signal) => {
      this.emit(
        sessionId,
        'system',
        `\n[세션 종료: code=${code ?? 'null'}, signal=${signal ?? 'none'}]\n`
      );
      this.sessions.delete(sessionId);
    });

    return { sessionId };
  }

  sendInput(sessionId: string, input: string): void {
    const child = this.sessions.get(sessionId);
    if (!child || !child.stdin || child.killed) {
      this.emit(sessionId, 'stderr', '[실행 중인 세션이 없습니다. 먼저 CLI를 시작하세요.]\n');
      return;
    }
    const line = input.endsWith('\n') ? input : `${input}\n`;
    child.stdin.write(line);
  }

  kill(sessionId: string): void {
    const child = this.sessions.get(sessionId);
    if (child) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.sessions.delete(sessionId);
      this.emit(sessionId, 'system', '[사용자가 세션을 종료했습니다]\n');
    }
  }

  killAll(): void {
    for (const [id, child] of this.sessions.entries()) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.sessions.delete(id);
    }
  }

  private emit(sessionId: string, stream: 'stdout' | 'stderr' | 'system', data: string): void {
    this.onOutput?.({ sessionId, stream, data, timestamp: Date.now() });
  }
}
