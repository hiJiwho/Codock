import { ChildProcess, spawn, execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';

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

function commandExists(cmd: string): Promise<boolean> {
  const lookup = process.platform === 'win32' ? 'where' : 'which';
  return new Promise((resolve) => {
    execFile(lookup, [cmd], { timeout: 2000 }, (err) => resolve(!err));
  });
}

/**
 * Embedded Antigravity / Gemini / Shell CLI session manager.
 * Spawns CLI processes directly inside Codock's Electron backend and streams stdout/stderr to the UI.
 */
export class AntigravityCliBridge {
  private sessions = new Map<string, ChildProcess>();
  private onOutput?: (ev: CliOutputPayload) => void;

  setOutputHandler(cb: (ev: CliOutputPayload) => void): void {
    this.onOutput = cb;
  }

  async detectTools(): Promise<DetectedTools> {
    const [antigravity, gemini, cloudflared, dart] = await Promise.all([
      commandExists('antigravity'),
      commandExists('gemini'),
      commandExists('cloudflared'),
      commandExists('dart'),
    ]);
    return { antigravity, gemini, cloudflared, dart };
  }

  startSession(command: string, args: string[], cwd: string): { sessionId: string } {
    const sessionId = `cli_${crypto.randomBytes(6).toString('hex')}`;
    const safeCwd = cwd && fs.existsSync(cwd) ? cwd : process.cwd();

    this.emit(sessionId, 'system', `$ ${command} ${args.join(' ')}\n`);

    const useShell = process.platform === 'win32' || command === 'shell';
    const actualCmd =
      command === 'shell'
        ? process.platform === 'win32'
          ? process.env.COMSPEC || 'cmd.exe'
          : process.env.SHELL || '/bin/bash'
        : command;

    let child: ChildProcess;
    try {
      child = spawn(actualCmd, command === 'shell' ? [] : args, {
        cwd: safeCwd,
        shell: useShell && command !== 'shell',
        env: { ...process.env, FORCE_COLOR: '0' },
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
      this.emit(sessionId, 'stdout', chunk.toString('utf8'));
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      this.emit(sessionId, 'stderr', chunk.toString('utf8'));
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') {
        this.emit(
          sessionId,
          'stderr',
          `'${actualCmd}' 명령을 찾을 수 없습니다. PATH에 설치되어 있는지 확인하세요.\n`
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
      this.emit(sessionId, 'stderr', '[세션이 실행 중이 아닙니다]\n');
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
