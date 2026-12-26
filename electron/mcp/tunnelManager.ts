import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { StringDecoder } from 'string_decoder';
import { buildWindowsCmdCommandLine, resolveWindowsSystem32Exe, terminateProcessTree } from '../securityGuards';

export function sanitizeTunnelStderrLine(raw: string): string {
  if (typeof raw !== 'string' || !raw) return '';
  // CDK-R67-05: strip ANSI CSI/OSC/8-bit CSI, fold fullwidth ASCII, normalize NBSP, and redact auth/cookie/password/secret headers & keys
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/(?:\x1b\[|\x9b)[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u00a0/g, ' ')
    .replace(/[\u00ad\u0300-\u036f\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u2000-\u200f\u2028-\u202f\u205f\u2060-\u206f\u3000\u3164\ufeff\uffa0]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
    .replace(/[\t\r\n]/g, ' ')
    .replace(/((?:https?|wss?|ftps?|socks5h?):\/\/)[^\s/]+@/gi, '$1[REDACTED]@')
    .replace(/((?:https?|wss?|ftps?|socks5h?):\/\/[^\s?#]+)\?[^\s#]*/gi, '$1?[REDACTED]')
    .replace(/((?:https?|wss?|ftps?|socks5h?):\/\/[^\s#]+)#[^\s]*/gi, '$1#[REDACTED]')
    .replace(/(\b(?:x-api-key|x-auth-token|x-cf-access-client-secret|set-cookie|cookie)\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/(--?(?:tunnel-)?tok[e]n(?:\s*=\s*|\s+))(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"']+)/gi, '$1[REDACTED]')
    .replace(/(\b(?:TUNNEL_TOKEN|CLOUDFLARE_API_TOKEN|CF_API_TOKEN)\s*[:=]\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"']+)/gi, '$1[REDACTED]')
    .replace(/(\\?["'](?:token|tunnel[_-]?token|cloudflare_api_token|cf_api_token|api[_-]?token|auth[_-]?token|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|client[_-]?secret|password|passwd|secret|accessToken|refreshToken|clientSecret|apiKey)\\?["']\s*:\s*)(?:\\?"(?:\\[^"]|[^"\\])*(?:\\?"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"'&,}\]]+)/gi, '$1"[REDACTED]"')
    .replace(/([?&#](?:(?:access_|refresh_|id_)?token|api[_-]?key|client[_-]?secret|key|secret|password)=)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^&\s"'#]+)/gi, '$1[REDACTED]')
    .replace(/(\b(?:token|access_token|refresh_token|id_token|api[_-]?key|client[_-]?secret|password|passwd|secret|tunnel[_-]?token|cloudflare_api_token|cf_api_token|api[_-]?token|auth[_-]?token|accessToken|refreshToken|clientSecret|apiKey)\s*[:=]\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"'&,]+)/gi, '$1[REDACTED]')
    .replace(/\b(Bearer|Basic)(?:\s*[:=]\s*|\s+|(?:%20)+|\+)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|(?:[A-Za-z0-9._~+/-]|%[0-9A-Fa-f]{2})+=*)/gi, '$1 [REDACTED]')
    .replace(/(\b(?:proxy-)?authorization\s*[:=]\s*)(?!\s*(?:Bearer|Basic)\s+\[REDACTED\]\s*(?:\r?\n|$))[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/(^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?![A-Za-z0-9_=-])/g, '$1[JWT_REDACTED]')
    .replace(/(^|[^A-Za-z0-9])eyJ[A-Za-z0-9_+/\-]{24,}={0,2}(?![A-Za-z0-9_+/=-])/g, '$1[JWT_REDACTED]')
    .replace(/(^|[^A-Za-z0-9])cdk_[A-Za-z0-9_-]{8,}/g, '$1cdk_[REDACTED]')
    .trim()
    .slice(0, 512);
}

export interface TunnelState {
  running: boolean;
  url: string | null;
  error: string | null;
  bundled: boolean;
}

const TRY_CF_REGEX =
  /(?:^|[\s"'(|\[<])(https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)(?=[\s"'|)\]>])/i;

export function extractValidTryCloudflareUrl(text: string): string | null {
  if (typeof text !== 'string' || !text) return null;
  const match = text.match(TRY_CF_REGEX);
  if (!match || !match[1]) return null;
  try {
    const parsed = new URL(match[1]);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/i.test(parsed.hostname)) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the bundled `cloudflared` binary inside the packaged Electron app (`resources/bin/`)
 * or local dev `vendor/bin/`, falling back to system PATH.
 */
function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isRegularFileNoSymlink(filePath: string): boolean {
  try {
    const st = fs.lstatSync(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

export function resolveCloudflaredBinary(): { bin: string; bundled: boolean } {
  const exeName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  const envBin = (process.env.CLOUDFLARED_BIN || '').trim();
  if (
    envBin &&
    path.isAbsolute(envBin) &&
    !/[\u0000-\u001f\u007f]/.test(envBin) &&
    isRegularFileNoSymlink(envBin)
  ) {
    return { bin: envBin, bundled: true };
  }
  const bundledCandidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'bin', exeName) : '',
    path.resolve(__dirname, '..', '..', '..', 'vendor', 'bin', exeName),
  ].filter(Boolean);

  for (const c of bundledCandidates) {
    if (isRegularFileNoSymlink(c)) {
      return { bin: c, bundled: true };
    }
  }

  // Fallback to common system install locations (macOS Apple Silicon + Intel Homebrew, Linux)
  // because GUI Electron apps on macOS often lack Homebrew paths in process.env.PATH.
  if (process.platform !== 'win32') {
    const systemCandidates = [
      '/opt/homebrew/bin/cloudflared',
      '/usr/local/bin/cloudflared',
      '/usr/bin/cloudflared',
    ];
    for (const c of systemCandidates) {
      if (isRegularFile(c)) {
        return { bin: c, bundled: false };
      }
    }
  }

  return { bin: 'cloudflared', bundled: false };
}

/**
 * Manages a Cloudflare Quick Tunnel (`cloudflared tunnel --url http://127.0.0.1:<port>`)
 * using Codock's bundled cloudflared binary so external AI services can reach MCP with zero setup.
 */
export class CloudflareTunnelManager {
  private proc: ChildProcess | null = null;
  private url: string | null = null;
  private error: string | null = null;
  private startSeq = 0;
  private cancelPendingStart: (() => void) | null = null;

  getUrl(): string | null {
    return this.url;
  }

  getState(): TunnelState {
    const { bundled } = resolveCloudflaredBinary();
    return {
      running: this.proc !== null && !this.proc.killed && this.proc.exitCode === null && this.proc.signalCode === null,
      url: this.url,
      error: this.error,
      bundled,
    };
  }

  async start(localPort: number, onLog?: (msg: string) => void): Promise<TunnelState> {
    this.stop();
    const seq = ++this.startSeq;
    this.error = null;
    this.url = null;

    if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) {
      this.error = `올바르지 않은 로컬 MCP 포트입니다: ${String(localPort)} (1~65535 정수 필요)`;
      onLog?.(`[Tunnel] ${this.error}`);
      return this.getState();
    }

    const { bin, bundled } = resolveCloudflaredBinary();
    const targetUrl = `http://127.0.0.1:${localPort}`;
    onLog?.(
      `[Tunnel] ${bundled ? '내장된 cloudflared' : '시스템 cloudflared'} 터널 시작 중 -> ${targetUrl}`
    );

    if (seq !== this.startSeq) {
      return this.getState();
    }

    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (!settled) {
          settled = true;
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          if (this.cancelPendingStart === finish) {
            this.cancelPendingStart = null;
          }
          resolve(this.getState());
        }
      };
      this.cancelPendingStart = finish;

      const allowedEnvKeys =
        process.platform === 'win32'
          ? ['PATH', 'Path', 'HOME', 'USERPROFILE', 'TMP', 'TEMP', 'SystemRoot', 'WINDIR', 'PATHEXT', 'ComSpec']
          : ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL'];
      const safeTunnelEnv: NodeJS.ProcessEnv = {};
      for (const key of allowedEnvKeys) {
        if (typeof process.env[key] === 'string') {
          safeTunnelEnv[key] = process.env[key];
        }
      }

      let child: ChildProcess;
      try {
        if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(bin)) {
          const cmdLine = buildWindowsCmdCommandLine(bin, ['tunnel', '--no-autoupdate', '--url', targetUrl]);
          child = spawn(resolveWindowsSystem32Exe('cmd.exe'), ['/d', '/s', '/c', cmdLine], {
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            windowsVerbatimArguments: true,
            env: safeTunnelEnv,
          });
        } else {
          child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', targetUrl], {
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            detached: process.platform !== 'win32',
            env: safeTunnelEnv,
          });
        }
      } catch (err) {
        this.error = `cloudflared 실행 실패: ${sanitizeTunnelStderrLine(err instanceof Error ? err.message : String(err))}`;
        onLog?.(`[Tunnel] ${this.error}`);
        finish();
        return;
      }

      this.proc = child;
      let lastStderrLine = '';
      let rollingStdout = '';
      let rollingStderr = '';
      let stderrOversized = false;
      const trackStderrLine = (combinedOutput: string, text: string) => {
        const wasOversized = stderrOversized;
        const hasNl = /\r?\n/.test(text);
        if (hasNl) stderrOversized = false;
        const lines = combinedOutput.split(/\r?\n/);
        const candidateLines = (wasOversized && hasNl ? lines.slice(1) : lines)
          .map((l) => l.trim())
          .filter(Boolean);
        if (candidateLines.length > 0 && (!wasOversized || hasNl)) {
          lastStderrLine = sanitizeTunnelStderrLine(candidateLines[candidateLines.length - 1]).slice(0, 512);
        }
        if (combinedOutput.length > 2048 && !/\r?\n/.test(combinedOutput.slice(-2048))) stderrOversized = true;
      };

      const stdoutDecoder = new StringDecoder('utf8');
      const stderrDecoder = new StringDecoder('utf8');
      const handleChunk = (buf: Buffer, isStderr: boolean) => {
        if (seq !== this.startSeq || this.proc !== child) return;
        // CDK-R67-05: preserve split multi-byte UTF-8 sequences across stderr/stdout chunks
        const text = (isStderr ? stderrDecoder : stdoutDecoder).write(buf);
        let rollingOutput = isStderr ? rollingStderr : rollingStdout;
        const combinedOutput = rollingOutput + text;
        rollingOutput = combinedOutput.slice(-2048);
        if (isStderr) {
          rollingStderr = rollingOutput;
          trackStderrLine(combinedOutput, text);
        } else {
          rollingStdout = rollingOutput;
        }
        const match = combinedOutput.match(TRY_CF_REGEX);
        const validUrl = match ? extractValidTryCloudflareUrl(combinedOutput) : null;
        if (validUrl && !this.url && this.proc === child) {
          this.url = validUrl;
          lastStderrLine = '';
          child.stdout?.removeListener('data', onStdoutData);
          child.stderr?.removeListener('data', onStderrData);
          child.stdout?.resume();
          child.stderr?.resume();
          onLog?.(`[Tunnel] Cloudflare 터널 연결 완료: ${this.url}`);
          finish();
        }
      };

      const onStdoutData = (buf: Buffer) => handleChunk(buf, false);
      const onStderrData = (buf: Buffer) => handleChunk(buf, true);
      child.stdout?.on('error', () => {});
      child.stderr?.on('error', () => {});
      child.stdout?.on('data', onStdoutData);
      child.stderr?.on('data', onStderrData);

      child.on('error', (err: NodeJS.ErrnoException) => {
        child.stdout?.removeListener('data', onStdoutData);
        child.stderr?.removeListener('data', onStderrData);
        if (seq !== this.startSeq || this.proc !== child) {
          finish();
          return;
        }
        if (err.code === 'ENOENT') {
          this.error =
            'cloudflared 바이너리를 찾을 수 없습니다. (Release 앱에 내장되어 있거나 Homebrew/PATH에 설치되어 있어야 합니다.)';
        } else {
          this.error = `cloudflared 오류: ${sanitizeTunnelStderrLine(err.message || '')}`;
        }
        if (this.proc === child) {
          this.proc = null;
          this.url = null;
        }
        onLog?.(`[Tunnel] ${this.error}`);
        finish();
      });

      child.on('exit', (code, signal) => {
        child.stdout?.removeListener('data', onStdoutData);
        child.stderr?.removeListener('data', onStderrData);
        // CDK-R68-05: flush trailing UTF-8 bytes from StringDecoder on exit
        const tailStderr = stderrDecoder.end();
        if (tailStderr && !stderrOversized) {
          const flushed = sanitizeTunnelStderrLine(rollingStderr + tailStderr);
          if (flushed) lastStderrLine = flushed;
        }
        stdoutDecoder.end();
        if (seq !== this.startSeq) {
          finish();
          return;
        }
        if (!settled && !this.url) {
          const detail = lastStderrLine ? ` (${lastStderrLine})` : '';
          this.error = `cloudflared가 URL 생성 전 종료되었습니다 (exit ${code ?? signal ?? 'unknown'})${detail}`;
          onLog?.(`[Tunnel] ${this.error}`);
        } else if (settled && this.proc === child) {
          const detail = lastStderrLine ? ` (${lastStderrLine})` : '';
          this.error = `cloudflared 터널이 예기치 않게 종료되었습니다 (exit ${code ?? signal ?? 'unknown'})${detail}`;
          onLog?.(`[Tunnel] ${this.error}`);
        }
        if (this.proc === child) {
          this.proc = null;
          this.url = null;
        }
        finish();
      });

      timer = setTimeout(() => {
        if (!settled && seq === this.startSeq) {
          this.error = 'cloudflared URL 응답 대기 시간(15초) 초과 — 로컬 MCP URL을 사용하세요.';
          onLog?.(`[Tunnel] ${this.error}`);
          if (this.proc === child) {
            child.stdout?.removeListener('data', onStdoutData);
            child.stderr?.removeListener('data', onStderrData);
            terminateProcessTree(child);
            this.proc = null;
            this.url = null;
          }
          finish();
        }
      }, 15000);
      timer.unref?.();
    });
  }

  stop(onLog?: (msg: string) => void): void {
    this.startSeq += 1;
    this.error = null;
    if (this.proc) {
      this.proc.stdout?.removeAllListeners('data');
      this.proc.stderr?.removeAllListeners('data');
      this.proc.stdout?.resume();
      this.proc.stderr?.resume();
      terminateProcessTree(this.proc);
      this.proc = null;
      this.url = null;
      onLog?.('[Tunnel] Cloudflare 터널을 종료했습니다.');
    }
    const cancel = this.cancelPendingStart;
    this.cancelPendingStart = null;
    cancel?.();
  }

  async stopAsync(onLog?: (msg: string) => void, timeoutMs = 2000): Promise<void> {
    const procToWait = this.proc;
    this.stop(onLog);
    if (!procToWait || procToWait.exitCode !== null || procToWait.signalCode !== null) {
      return;
    }
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        procToWait.removeListener('exit', finish);
        procToWait.removeListener('close', finish);
        resolve();
      };
      const timer = setTimeout(() => {
        try {
          if (process.platform === 'win32') {
            terminateProcessTree(procToWait, 0);
          } else if (typeof procToWait.pid === 'number' && procToWait.pid > 1 && procToWait.pid !== process.pid) {
            try {
              process.kill(-procToWait.pid, 'SIGKILL');
            } catch {
              procToWait.kill('SIGKILL');
            }
          } else {
            procToWait.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
        finish();
      }, typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) ? Math.min(30_000, Math.max(100, Math.floor(timeoutMs))) : 2000);
      timer.unref?.();
      procToWait.once('exit', finish);
      procToWait.once('close', finish);
    });
  }
}

export {
  NAMED_TUNNEL_MIN_TOKEN_LEN,
  NAMED_TUNNEL_MAX_TOKEN_LEN,
  NAMED_TUNNEL_MAX_HOSTNAME_LEN,
  validateNamedTunnelHostname,
  validateNamedTunnelToken,
  validateNamedTunnelConfig,
  maskNamedTunnelToken,
  redactNamedTunnelTokenInText,
  redactNamedTunnelConfig,
} from './namedTunnelConfig';
export type {
  NamedTunnelConfigInput,
  ValidatedNamedTunnelConfig,
  RedactedNamedTunnelConfig,
  NamedTunnelHostnameResult,
  NamedTunnelTokenResult,
  NamedTunnelValidationResult,
} from './namedTunnelConfig';
