import { ChildProcess, spawn } from 'child_process';

export interface TunnelState {
  running: boolean;
  url: string | null;
  error: string | null;
}

const TRY_CF_REGEX = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

/**
 * Manages a Cloudflare Quick Tunnel (`cloudflared tunnel --url http://127.0.0.1:<port>`)
 * so external AI clients (Gemini, Claude, Cursor, etc.) can securely reach Codock's local MCP server.
 */
export class CloudflareTunnelManager {
  private proc: ChildProcess | null = null;
  private url: string | null = null;
  private error: string | null = null;

  getState(): TunnelState {
    return {
      running: this.proc !== null && !this.proc.killed,
      url: this.url,
      error: this.error,
    };
  }

  async start(localPort: number, onLog?: (msg: string) => void): Promise<TunnelState> {
    this.stop();
    this.error = null;
    this.url = null;

    const targetUrl = `http://127.0.0.1:${localPort}`;
    onLog?.(`[Tunnel] cloudflared 터널 시작 중 -> ${targetUrl}`);

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          resolve(this.getState());
        }
      };

      const bin = process.env.CLOUDFLARED_BIN || 'cloudflared';
      let child: ChildProcess;
      try {
        child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', targetUrl], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } catch (err) {
        this.error = `cloudflared 실행 실패: ${err instanceof Error ? err.message : String(err)}`;
        onLog?.(`[Tunnel] ${this.error}`);
        finish();
        return;
      }

      this.proc = child;

      const handleChunk = (buf: Buffer) => {
        const text = buf.toString('utf8');
        const match = text.match(TRY_CF_REGEX);
        if (match && !this.url) {
          this.url = match[0];
          onLog?.(`[Tunnel] Cloudflare 터널 연결 완료: ${this.url}`);
          finish();
        }
      };

      child.stdout?.on('data', handleChunk);
      child.stderr?.on('data', handleChunk);

      child.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') {
          this.error =
            'cloudflared가 설치되어 있지 않습니다. (brew install cloudflared / winget install Cloudflare.cloudflared)';
        } else {
          this.error = `cloudflared 오류: ${err.message}`;
        }
        this.proc = null;
        onLog?.(`[Tunnel] ${this.error}`);
        finish();
      });

      child.on('exit', (code) => {
        if (!settled && !this.url) {
          this.error = `cloudflared가 URL 생성 전 종료되었습니다 (exit ${code ?? 'unknown'}).`;
          onLog?.(`[Tunnel] ${this.error}`);
        }
        this.proc = null;
        this.url = null;
        finish();
      });

      // Fallback timeout so UI never hangs if network is offline
      setTimeout(() => {
        if (!settled) {
          this.error = 'cloudflared URL 응답 대기 시간(12초) 초과 — 로컬 MCP URL을 사용하세요.';
          onLog?.(`[Tunnel] ${this.error}`);
          finish();
        }
      }, 12000);
    });
  }

  stop(onLog?: (msg: string) => void): void {
    if (this.proc) {
      try {
        this.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.proc = null;
      this.url = null;
      onLog?.('[Tunnel] Cloudflare 터널을 종료했습니다.');
    }
  }
}
