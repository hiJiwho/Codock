import { ChildProcess, spawn, execFile } from 'child_process';
import crypto from 'crypto';
import { StringDecoder } from 'string_decoder';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveCloudflaredBinary } from '../mcp/tunnelManager';
import { buildWindowsCmdCommandLine, resolveWindowsSystem32Exe, terminateProcessTree, validateCliArgs } from '../securityGuards';

export interface CliOutputPayload {
  sessionId: string;
  stream: 'stdout' | 'stderr' | 'system';
  data: string;
  timestamp: number;
}

export interface DetectedTools {
  antigravity: boolean;
  cloudflared: boolean;
  dart: boolean;
}

const ANSI_REGEX =
  // eslint-disable-next-line no-control-regex
  /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g;

function cleanAnsi(text: string): string {
  return text.replace(ANSI_REGEX, '').replace(/\r\n/g, '\n');
}

const BLOCKED_CLI_ENV_EXACT = new Set([
  'NODE_OPTIONS',
  'NODE_PATH',
  'NODE_REPL_EXTERNAL_MODULE',
  'NODE_EXTRA_CA_CERTS',
  'NODE_V8_COVERAGE',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'NODE_COMPILE_CACHE',
  'ELECTRON_RUN_AS_NODE',
  'CLOUDFLARED_BIN',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'LD_CONFIG',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FORCE_FLAT_NAMESPACE',
  'DYLD_FRAMEWORK_PATH',
  'DYLD_FALLBACK_LIBRARY_PATH',
  'PYTHONPATH',
  'PYTHONSTARTUP',
  'PYTHONHOME',
  'PYTHONINSPECT',
  'PYTHONUSERBASE',
  'PYTHONEXECUTABLE',
  'PYTHONBREAKPOINT',
  'PYTHONWARNINGS',
  'JAVA_TOOL_OPTIONS',
  '_JAVA_OPTIONS',
  'JDK_JAVA_OPTIONS',
  'PERL5OPT',
  'PERL5LIB',
  'PERL5DB',
  'PERL5DB_CMD',
  'PERLOPT',
  'RUBYOPT',
  'RUBYLIB',
  'GEM_PATH',
  'GEM_HOME',
  'GCONV_PATH',
  'LOCPATH',
  'BASH_ENV',
  'ENV',
  'IFS',
  'ZDOTDIR',
  'PROMPT_COMMAND',
  'SHELLOPTS',
  'BASHOPTS',
  'PS4',
  'CDPATH',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'REQUESTS_CA_BUNDLE',
  'CURL_CA_BUNDLE',
  'CURL_HOME',
  'WGETRC',
  'NPM_TOKEN',
  'GITHUB_TOKEN',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'DATABASE_URL',
  'REDIS_URL',
  'SSH_AUTH_SOCK',
  'KUBECONFIG',
  'DOCKER_AUTH_CONFIG',
]);

function buildAugmentedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase();
    if (
      key.startsWith('=') ||
      upper.startsWith('CODOCK_') ||
      BLOCKED_CLI_ENV_EXACT.has(key) ||
      BLOCKED_CLI_ENV_EXACT.has(upper) ||
      upper.startsWith('AWS_') ||
      upper.startsWith('FIREBASE_') ||
      upper.startsWith('LD_') ||
      upper.startsWith('DYLD_') ||
      upper.startsWith('NPM_CONFIG_') ||
      upper.startsWith('GIT_') ||
      upper.startsWith('BASH_FUNC_') ||
      upper.startsWith('XDG_') ||
      upper.endsWith('_SECRET') ||
      upper.endsWith('_SECRET_KEY') ||
      upper.endsWith('_API_KEY') ||
      upper.endsWith('_TOKEN') ||
      upper.endsWith('_PASSWORD') ||
      upper.endsWith('_PRIVATE_KEY')
    ) {
      delete env[key];
    }
  }
  if (process.platform !== 'win32') {
    const home = os.homedir();
    const extraDirs = [
      '/opt/homebrew/bin',
      '/opt/homebrew/sbin',
      '/usr/local/bin',
      path.join(home, '.antigravity', 'bin'),
      path.join(home, '.local', 'bin'),
      path.join(home, '.pub-cache', 'bin'),
    ];
    const current = (env.PATH || '')
      .split(':')
      .filter((entry) => entry.length > 0 && path.isAbsolute(entry));
    const merged = [...current];
    for (const dir of extraDirs) {
      if (!merged.includes(dir)) {
        merged.push(dir);
      }
    }
    env.PATH = merged.join(':');
  }
  return env;
}

function commandExists(cmd: string): Promise<boolean> {
  const lookup = process.platform === 'win32' ? resolveWindowsSystem32Exe('where.exe') : 'which';
  return new Promise((resolve) => {
    execFile(lookup, [cmd], { timeout: 2500, env: buildAugmentedEnv() }, (err) => resolve(!err));
  });
}

function resolveAntigravityBinary(): string | null {
  const home = os.homedir();
  const isWin = process.platform === 'win32';
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const resBin = process.resourcesPath ? path.join(process.resourcesPath, 'bin') : '';
  const candidates = isWin
    ? [
        resBin ? path.join(resBin, 'antigravity.exe') : '',
        resBin ? path.join(resBin, 'antigravity.cmd') : '',
        path.join(localAppData, 'Programs', 'Antigravity', 'bin', 'antigravity.cmd'),
        path.join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
        path.join(home, '.antigravity', 'bin', 'antigravity.cmd'),
      ]
    : [
        resBin ? path.join(resBin, 'antigravity') : '',
        path.join(home, '.antigravity', 'bin', 'antigravity'),
        '/opt/homebrew/bin/antigravity',
        '/usr/local/bin/antigravity',
      ];
  for (const c of candidates) {
    if (!c) continue;
    try {
      if (!fs.lstatSync(c).isSymbolicLink() && fs.statSync(c).isFile()) return c;
    } catch {
      // ignore missing/inaccessible candidate
    }
  }
  return null;
}

/**
 * Embedded Antigravity CLI & UTF-8 Shell session manager.
 * Auto-resolves bundled/installed `antigravity` CLI and `cloudflared`.
 */
const MAX_CLI_SESSIONS = 16;
const MAX_STDIN_BUFFER_BYTES = 1024 * 1024;

export class AntigravityCliBridge {
  private sessions = new Map<string, ChildProcess>();
  private terminating = new Set<ChildProcess>();
  private onOutput?: (ev: CliOutputPayload) => void;

  setOutputHandler(cb: (ev: CliOutputPayload) => void): void {
    this.onOutput = cb;
  }

  async detectTools(): Promise<DetectedTools> {
    const cf = resolveCloudflaredBinary();
    const [antiPath, cfPath, dart] = await Promise.all([
      commandExists('antigravity'),
      cf.bundled ? Promise.resolve(true) : commandExists('cloudflared'),
      commandExists('dart'),
    ]);
    return {
      antigravity: antiPath || resolveAntigravityBinary() !== null,
      cloudflared: cf.bundled || cfPath,
      dart,
    };
  }

  startSession(command: string, args: string[], cwd: string): { sessionId: string } {
    if (typeof command !== 'string' || !command.trim() || /[\r\n\0]/.test(command)) {
      throw new Error('실행할 CLI 명령어는 제어 문자가 없는 비어 있지 않은 문자열이어야 합니다.');
    }
    if (this.sessions.size + this.terminating.size >= MAX_CLI_SESSIONS) {
      throw new Error(`동시 실행 가능한 CLI 세션 한도(${MAX_CLI_SESSIONS}개)를 초과했습니다.`);
    }
    const sessionId = `cli_${crypto.randomBytes(6).toString('hex')}`;
    let safeCwd = process.cwd();
    if (typeof cwd === 'string' && cwd.trim() && !cwd.includes('\0')) {
      try {
        if (fs.statSync(cwd).isDirectory()) {
          safeCwd = cwd;
        }
      } catch {
        // fall back to process.cwd() when target directory is missing/inaccessible
      }
    }
    const trimmedCommand = command.trim();
    const isWin = process.platform === 'win32';
    const rawArgsList = Array.isArray(args) ? args : [];
    const needsShellSafeArgs = trimmedCommand === 'antigravity';
    const safeRawArgs =
      trimmedCommand === 'shell'
        ? []
        : needsShellSafeArgs
          ? validateCliArgs(rawArgsList)
          : (() => {
              if (rawArgsList.length > 64) {
                throw new Error('CLI 인자는 최대 64개까지 허용됩니다.');
              }
              return rawArgsList.map((a) => {
                if (typeof a !== 'string' || a.length > 4096 || /[\r\n\0]/.test(a)) {
                  throw new Error('CLI 인자는 제어 문자(CR/LF/NUL)가 없는 4096자 이하 문자열이어야 합니다.');
                }
                return a;
              });
            })();

    let actualCmd = trimmedCommand;
    let actualArgs = safeRawArgs;
    let windowsVerbatimArguments = false;

    if (trimmedCommand === 'antigravity') {
      const validatedArgs = validateCliArgs(safeRawArgs);
      actualArgs = validatedArgs;
      const found = resolveAntigravityBinary();
      if (found) actualCmd = found;
      if (isWin && !/\.exe$/i.test(actualCmd)) {
        const cmdLine = buildWindowsCmdCommandLine(actualCmd, validatedArgs);
        actualCmd = resolveWindowsSystem32Exe('cmd.exe');
        actualArgs = ['/d', '/s', '/c', cmdLine];
        windowsVerbatimArguments = true;
      }
    } else if (trimmedCommand === 'shell') {
      if (isWin) {
        actualCmd = resolveWindowsSystem32Exe('cmd.exe');
        actualArgs = ['/K', 'chcp 65001 >nul'];
      } else {
        actualCmd = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
        actualArgs = [];
      }
    } else if (isWin && !/\.exe$/i.test(actualCmd)) {
      const validatedArgs = validateCliArgs(safeRawArgs);
      const cmdLine = buildWindowsCmdCommandLine(actualCmd, validatedArgs);
      actualCmd = resolveWindowsSystem32Exe('cmd.exe');
      actualArgs = ['/d', '/s', '/c', cmdLine];
      windowsVerbatimArguments = true;
    } else if (safeRawArgs.length > 64 || safeRawArgs.some((a) => a.length > 4096)) {
      throw new Error('CLI 인자 개수 또는 길이가 허용 한도를 초과했습니다.');
    }

    const displayCmd =
      trimmedCommand === 'shell'
        ? isWin
          ? 'cmd.exe (UTF-8)'
          : actualCmd
        : `${trimmedCommand} ${safeRawArgs.join(' ')}`.trim();

    this.emit(sessionId, 'system', `$ ${displayCmd}\n[작업 폴더: ${safeCwd}]\n`);

    let child: ChildProcess;
    try {
      child = spawn(actualCmd, actualArgs, {
        cwd: safeCwd,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        ...(windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
        env: {
          ...buildAugmentedEnv(),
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
      this.emit(sessionId, 'system', '\n[세션 종료: spawn 실패]\n');
      return { sessionId };
    }

    this.sessions.set(sessionId, child);

    child.stdin?.on('error', () => {
      // Prevent unhandled EPIPE error events if child exits before stdin flush
    });
    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});

    const stdoutDecoder = new StringDecoder('utf8');
    const stderrDecoder = new StringDecoder('utf8');

    child.stdout?.on('data', (chunk: Buffer) => {
      if (this.sessions.get(sessionId) !== child) return;
      const decoded = stdoutDecoder.write(chunk);
      if (decoded) this.emit(sessionId, 'stdout', cleanAnsi(decoded));
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (this.sessions.get(sessionId) !== child) return;
      const decoded = stderrDecoder.write(chunk);
      if (decoded) this.emit(sessionId, 'stderr', cleanAnsi(decoded));
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (this.sessions.get(sessionId) !== child) return;
      if (err.code === 'ENOENT') {
        this.emit(
          sessionId,
          'stderr',
          `'${command}' CLI를 찾을 수 없습니다. Antigravity가 설치되고 PATH에 등록되어 있는지 확인하세요.\n`
        );
      } else {
        this.emit(sessionId, 'stderr', `실행 오류: ${err.message}\n`);
      }
      this.sessions.delete(sessionId);
      try {
        child.stdin?.end();
      } catch {
        // ignore stdin close error
      }
      child.stdout?.removeAllListeners('data');
      child.stderr?.removeAllListeners('data');
      child.stdout?.resume();
      child.stderr?.resume();
      if (child.pid) {
        terminateProcessTree(child);
      }
      this.emit(sessionId, 'system', `\n[세션 종료: error=${err.code ?? err.message}]\n`);
    });

    child.on('close', (code, signal) => {
      if (this.sessions.get(sessionId) !== child) return;
      const tailOut = stdoutDecoder.end();
      if (tailOut) this.emit(sessionId, 'stdout', cleanAnsi(tailOut));
      const tailErr = stderrDecoder.end();
      if (tailErr) this.emit(sessionId, 'stderr', cleanAnsi(tailErr));
      this.sessions.delete(sessionId);
      child.stdout?.removeAllListeners('data');
      child.stderr?.removeAllListeners('data');
      this.emit(
        sessionId,
        'system',
        `\n[세션 종료: code=${code ?? 'null'}, signal=${signal ?? 'none'}]\n`
      );
    });

    return { sessionId };
  }

  sendInput(sessionId: string, input: string): void {
    if (typeof input !== 'string' || input.includes('\0')) {
      this.emit(sessionId, 'stderr', '[입력 값은 NUL 문자가 없는 문자열이어야 합니다.]\n');
      return;
    }
    const child = this.sessions.get(sessionId);
    if (!child || !child.stdin || child.killed || !child.stdin.writable) {
      this.emit(sessionId, 'stderr', '[실행 중인 세션이 없습니다. 먼저 Antigravity CLI 또는 Shell을 시작하세요.]\n');
      return;
    }
    const line = input.endsWith('\n') ? input : `${input}\n`;
    if (
      typeof child.stdin.writableLength === 'number' &&
      child.stdin.writableLength + Buffer.byteLength(line, 'utf8') > MAX_STDIN_BUFFER_BYTES
    ) {
      this.emit(sessionId, 'stderr', '[입력 버퍼 한도(1MB)를 초과했습니다. 프로세스가 입력을 소비한 뒤 다시 시도하세요.]\n');
      return;
    }
    try {
      child.stdin.write(line);
    } catch (err) {
      this.emit(
        sessionId,
        'stderr',
        `입력 전송 실패: ${err instanceof Error ? err.message : String(err)}\n`
      );
    }
  }

  kill(sessionId: string): void {
    const child = this.sessions.get(sessionId);
    if (child) {
      this.sessions.delete(sessionId);
      if (child.exitCode === null && child.signalCode === null) {
        this.terminating.add(child);
        let fallback: ReturnType<typeof setTimeout> | null = null;
        const cleanup = () => {
          this.terminating.delete(child);
          if (fallback !== null) {
            clearTimeout(fallback);
            fallback = null;
          }
          child.removeListener('exit', cleanup);
          child.removeListener('close', cleanup);
        };
        child.once('exit', cleanup);
        child.once('close', cleanup);
        fallback = setTimeout(cleanup, 10_000);
        fallback.unref?.();
      }
      child.stdout?.removeAllListeners('data');
      child.stderr?.removeAllListeners('data');
      child.stdout?.resume();
      child.stderr?.resume();
      try {
        child.stdin?.end();
      } catch {
        // ignore
      }
      terminateProcessTree(child);
      this.emit(sessionId, 'system', '[사용자가 세션을 종료했습니다]\n');
    }
  }

  killAll(): void {
    for (const [id, child] of this.sessions.entries()) {
      this.sessions.delete(id);
      if (child.exitCode === null && child.signalCode === null) {
        this.terminating.add(child);
        let fallback: ReturnType<typeof setTimeout> | null = null;
        const cleanup = () => {
          this.terminating.delete(child);
          if (fallback !== null) {
            clearTimeout(fallback);
            fallback = null;
          }
          child.removeListener('exit', cleanup);
          child.removeListener('close', cleanup);
        };
        child.once('exit', cleanup);
        child.once('close', cleanup);
        fallback = setTimeout(cleanup, 10_000);
        fallback.unref?.();
      }
      child.stdout?.removeAllListeners('data');
      child.stderr?.removeAllListeners('data');
      child.stdout?.resume();
      child.stderr?.resume();
      try {
        child.stdin?.end();
      } catch {
        // ignore
      }
      terminateProcessTree(child);
    }
  }

  private emit(sessionId: string, stream: 'stdout' | 'stderr' | 'system', data: string): void {
    this.onOutput?.({ sessionId, stream, data, timestamp: Date.now() });
  }
}
