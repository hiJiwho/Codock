import { ChildProcess, execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * Shell metacharacters rejected in CLI arguments to prevent cmd.exe / shell
 * command injection (CDK-R2-02).
 */
export const WINDOWS_SHELL_META_RE = /[&|<>^%()!\r\n"\0]/;

export const MAX_CLI_ARGS = 64;
export const MAX_CLI_ARG_LENGTH = 4096;

/**
 * Validates and sanitizes CLI argument arrays for `cli:start` and `AntigravityCliBridge`.
 * Rejects non-string items, NUL bytes, control/newline characters, and Windows cmd.exe
 * metacharacters (& | < > ^ % ( ) ! \r \n ").
 */
export function validateCliArgs(args: unknown): string[] {
  if (args === undefined || args === null) return [];
  if (!Array.isArray(args)) {
    throw new Error('CLI 인자 목록은 문자열 배열이어야 합니다.');
  }
  if (args.length > MAX_CLI_ARGS) {
    throw new Error(`CLI 인자 개수가 허용 한도(${MAX_CLI_ARGS})를 초과했습니다.`);
  }
  const validated: string[] = [];
  for (const raw of args) {
    if (typeof raw !== 'string') {
      throw new Error('CLI 인자는 모두 문자열이어야 합니다.');
    }
    if (raw.length > MAX_CLI_ARG_LENGTH) {
      throw new Error(`CLI 인자 길이가 허용 한도(${MAX_CLI_ARG_LENGTH})를 초과했습니다.`);
    }
    if (WINDOWS_SHELL_META_RE.test(raw)) {
      throw new Error(`CLI 인자에 허용되지 않은 셸 메타문자가 포함되어 있습니다: ${raw.slice(0, 40)}`);
    }
    validated.push(raw);
  }
  return validated;
}

/**
 * Quotes a single Windows command/argument safely for `cmd.exe /d /s /c "..."`
 * executed with `windowsVerbatimArguments: true`.
 */
export const WINDOWS_CMD_UNSAFE_EXPANSION_RE = /[\r\n\0"%!&|<>^]/;

export function quoteWindowsCmdArg(value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error('Windows 명령 인자에 제어 문자를 포함할 수 없습니다.');
  }
  if (WINDOWS_CMD_UNSAFE_EXPANSION_RE.test(value)) {
    throw new Error('Windows 명령 인자에 따옴표("), 환경변수 확장(%) 또는 셸 메타문자를 포함할 수 없습니다.');
  }
  const escaped = value.replace(/(\\+)$/, '$1$1');
  return `"${escaped}"`;
}

/**
 * Terminates a child process and its descendant process tree safely:
 * - Windows: invokes `taskkill /T /F /PID <pid>` (with `child.kill('SIGKILL')` fallback)
 * - POSIX: sends `SIGTERM` to process group `-pid` (falling back to `child.kill('SIGTERM')`)
 *   and escalates to `SIGKILL` after `graceMs` if still alive.
 */
const activeEscalationTimers = new WeakMap<ChildProcess, ReturnType<typeof setTimeout>>();

export function terminateProcessTree(child: ChildProcess | null | undefined, graceMs = 2000): void {
  if (!child) return;
  const pid = child.pid;
  if (!Number.isInteger(pid) || !pid || pid <= 0) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
    return;
  }

  if (process.platform === 'win32') {
    try {
      const killer = execFile(
        resolveWindowsSystem32Exe('taskkill.exe'),
        ['/T', '/F', '/PID', String(pid)],
        { windowsHide: true },
        (err) => {
          if (err && child.exitCode === null && child.signalCode === null) {
            try {
              child.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
        }
      );
      killer.on('error', () => {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
      });
    } catch {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    return;
  }

  const sendPosixSignal = (sig: NodeJS.Signals) => {
    try {
      process.kill(-pid, sig);
    } catch {
      try {
        child.kill(sig);
      } catch {
        // ignore ESRCH / already exited
      }
    }
  };

  sendPosixSignal('SIGTERM');

  if (child.exitCode !== null || child.signalCode !== null) return;
  if (activeEscalationTimers.has(child)) return;

  const safeGrace = Number.isFinite(graceMs) ? Math.max(50, graceMs) : 2000;
  const escalationTimer = setTimeout(() => {
    activeEscalationTimers.delete(child);
    if (child.exitCode === null && child.signalCode === null) {
      sendPosixSignal('SIGKILL');
    }
  }, safeGrace);
  escalationTimer.unref?.();
  activeEscalationTimers.set(child, escalationTimer);
  child.once('exit', () => {
    const existing = activeEscalationTimers.get(child);
    if (existing !== undefined) {
      clearTimeout(existing);
      activeEscalationTimers.delete(child);
    }
  });
}

/**
 * Builds a complete `cmd.exe /d /s /c` command line with outer quotes so `/s`
 * strips only the outer pair and preserves inner quotes verbatim.
 */
export function buildWindowsCmdCommandLine(bin: string, args: readonly string[]): string {
  const parts = [quoteWindowsCmdArg(bin), ...args.map((a) => quoteWindowsCmdArg(a))];
  return `"${parts.join(' ')}"`;
}

function normalizeForPlatform(targetPath: string, platform: NodeJS.Platform): string {
  const resolved = path.resolve(targetPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

const MAX_SYMLINK_HOPS = 40;

function resolveExistingRealPath(targetPath: string, depth = 0): string | null {
  if (depth > MAX_SYMLINK_HOPS) return null;
  const resolved = path.resolve(targetPath);
  let cursor = resolved;
  const suffix: string[] = [];
  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return suffix.length > 0 ? path.join(real, ...suffix.reverse()) : real;
    } catch {
      try {
        const lstat = fs.lstatSync(cursor);
        if (lstat.isSymbolicLink()) {
          const linkTarget = fs.readlinkSync(cursor);
          const resolvedLink = path.resolve(path.dirname(cursor), linkTarget);
          const nextPath = suffix.length > 0 ? path.join(resolvedLink, ...suffix.reverse()) : resolvedLink;
          return resolveExistingRealPath(nextPath, depth + 1);
        }
      } catch (lstatErr) {
        const code = (lstatErr as NodeJS.ErrnoException)?.code;
        if (code && code !== 'ENOENT' && code !== 'ENOTDIR') {
          return null;
        }
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) return null;
      suffix.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

/**
 * Checks whether `candidatePath` is equal to or strictly inside one of `allowedRoots`.
 * Resolves symlinks (including dangling symlinks) on path prefixes to prevent symlink escapes (CDK-R2-03, CDK-R35-02).
 */
export function isPathWithinAllowedRoots(
  candidatePath: string,
  allowedRoots: Iterable<string>,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (typeof candidatePath !== 'string' || !candidatePath.trim() || candidatePath.includes('\0')) {
    return false;
  }
  if (allowedRoots == null || typeof (allowedRoots as Iterable<string>)[Symbol.iterator] !== 'function') {
    return false;
  }
  const sep = platform === 'win32' ? '\\' : path.sep;
  const resolvedCandidate = resolveExistingRealPath(candidatePath);
  if (!resolvedCandidate) return false;
  const normalizedCandidate = normalizeForPlatform(resolvedCandidate, platform);

  for (const rawRoot of allowedRoots) {
    if (typeof rawRoot !== 'string' || !rawRoot.trim() || rawRoot.includes('\0')) continue;
    const resolvedRoot = resolveExistingRealPath(rawRoot);
    if (!resolvedRoot) continue;
    const normalizedRoot = normalizeForPlatform(resolvedRoot, platform);
    const rootWithSep = normalizedRoot.endsWith(sep) ? normalizedRoot : `${normalizedRoot}${sep}`;
    if (normalizedCandidate === normalizedRoot || normalizedCandidate.startsWith(rootWithSep)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a `file://` URL points to a file inside `allowedDir` (CDK-R2-01).
 */
export function isFileUrlWithinDir(
  rawUrl: string,
  allowedDir: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.toLowerCase().startsWith('file://')) {
    return false;
  }
  try {
    const filePath = fileURLToPath(rawUrl);
    return isPathWithinAllowedRoots(filePath, [allowedDir], platform);
  } catch {
    return false;
  }
}

export const ALLOWED_ARCHIVE_EXTENSIONS = new Set([
  '.zip',
  '.bdm',
  '.web.bdm',
  '.flutter.bdm',
]);

/**
 * Returns the canonical archive extension if `rawName` ends with an allowlisted
 * Codock export extension (case-insensitive), otherwise `null` (CDK-R5-01).
 */
export function extractAllowedArchiveExt(rawName: string): { baseRaw: string; ext: string } | null {
  const cleaned = String(rawName ?? '').trim().replace(/[\\/:*?"<>|\0]+/g, '-');
  if (!cleaned) return null;
  const m = /^(.+?)(\.[A-Za-z0-9]{1,8}(?:\.[A-Za-z0-9]{1,8})?)$/.exec(cleaned);
  if (!m) return null;
  const rawExt = m[2];
  if (ALLOWED_ARCHIVE_EXTENSIONS.has(rawExt.toLowerCase())) {
    return { baseRaw: m[1], ext: rawExt };
  }
  // Check single trailing extension for names containing dots (e.g. my.app.zip)
  const single = /^(.+?)(\.[A-Za-z0-9]{1,8})$/.exec(cleaned);
  if (single && ALLOWED_ARCHIVE_EXTENSIONS.has(single[2].toLowerCase())) {
    return { baseRaw: single[1], ext: single[2] };
  }
  return null;
}

/**
 * Validates that a URL is a safe external HTTP/HTTPS URL with no control chars
 * or embedded userinfo credentials before passing to `shell.openExternal` (CDK-R5-02).
 */
export function isSafeExternalHttpUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim() || /[\u0000-\u001f\u007f]/.test(rawUrl)) {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed) || /^https?:[\\/]{2}[^/?#]*@/i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (!parsed.hostname) return false;
    if (parsed.username || parsed.password) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves a Windows System32 executable path anchored to SystemRoot to avoid
 * PATH/CWD/ComSpec binary hijacking (CDK-R43-06).
 */
export function resolveWindowsSystem32Exe(exeName: string): string {
  const sysRoot =
    typeof process.env.SystemRoot === 'string' && process.env.SystemRoot.trim()
      ? process.env.SystemRoot.trim()
      : 'C:\\Windows';
  return path.win32.join(sysRoot, 'System32', exeName);
}

const RAW_OR_IGNORED_CSP_TAGS = new Set([
  'script',
  'style',
  'textarea',
  'title',
  'xmp',
  'noembed',
  'noframes',
  'noscript',
  'iframe',
  'plaintext',
]);

/**
 * Single-pass, quote-aware HTML masker for CSP meta tag injection (CDK-R43-02).
 * Masks HTML comments (standard, abbreviated, unclosed), raw-text/ignored elements
 * (script, style, textarea, title, xmp, noembed, noframes, noscript, iframe, plaintext),
 * and quoted attribute values while preserving exact string length/offsets.
 */
export function maskHtmlForCspInjection(docHtml: string): string {
  const len = docHtml.length;
  const out = docHtml.split('');
  let i = 0;

  const maskRange = (start: number, end: number) => {
    for (let k = start; k < end && k < len; k += 1) {
      out[k] = ' ';
    }
  };

  while (i < len) {
    if (docHtml[i] !== '<') {
      i += 1;
      continue;
    }

    // HTML comments: <!-- ... -->, abbreviated <!--> / <!--->, or unclosed <!-- to EOF
    if (docHtml.startsWith('<!--', i)) {
      if (docHtml.startsWith('<!-->', i)) {
        maskRange(i, i + 5);
        i += 5;
        continue;
      }
      if (docHtml.startsWith('<!--->', i)) {
        maskRange(i, i + 6);
        i += 6;
        continue;
      }
      const closeIdx = docHtml.indexOf('-->', i + 4);
      const end = closeIdx === -1 ? len : closeIdx + 3;
      maskRange(i, end);
      i = end;
      continue;
    }

    // Other declarations / processing instructions (e.g., <!doctype ...>, <?xml ...>)
    if (docHtml[i + 1] === '!' || docHtml[i + 1] === '?') {
      let j = i + 2;
      let quote: string | null = null;
      while (j < len) {
        const ch = docHtml[j];
        if (quote) {
          out[j] = ' ';
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
          out[j] = ' ';
        } else if (ch === '>') {
          j += 1;
          break;
        }
        j += 1;
      }
      i = j;
      continue;
    }

    // Opening or closing tag: parse tag name and scan attributes quote-aware
    const tagMatch = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(docHtml.slice(i, i + 64));
    if (!tagMatch) {
      i += 1;
      continue;
    }

    const isClosing = tagMatch[1] === '/';
    const tagName = tagMatch[2].toLowerCase();
    let j = i + tagMatch[0].length;
    let quote: string | null = null;
    while (j < len) {
      const ch = docHtml[j];
      if (quote) {
        out[j] = ' ';
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        out[j] = ' ';
      } else if (ch === '>') {
        j += 1;
        break;
      }
      j += 1;
    }

    if (!isClosing && RAW_OR_IGNORED_CSP_TAGS.has(tagName)) {
      if (tagName === 'plaintext') {
        maskRange(i, len);
        break;
      }
      // Find matching closing tag </tagName ...>
      const closeRe = new RegExp(`</${tagName}\\s*>`, 'gi');
      closeRe.lastIndex = j;
      const closeMatch = closeRe.exec(docHtml);
      const end = closeMatch ? closeMatch.index + closeMatch[0].length : len;
      maskRange(i, end);
      i = end;
      continue;
    }

    i = j;
  }

  return out.join('');
}

/**
 * Safely injects a `<meta http-equiv="Content-Security-Policy">` tag at the first
 * real document `<head>`, `<html>`, or `<!doctype>` boundary outside comments,
 * raw-text/ignored tags, and quoted attribute values.
 */
export function injectCspMetaSafe(docHtml: string, csp: string): string {
  const masked = maskHtmlForCspInjection(docHtml);
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${csp}" />`;
  const headMatch = /<head\b[^>]*>/i.exec(masked);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return `${docHtml.slice(0, idx)}${metaTag}${docHtml.slice(idx)}`;
  }
  const htmlMatch = /<html\b[^>]*>/i.exec(masked);
  if (htmlMatch) {
    const idx = htmlMatch.index + htmlMatch[0].length;
    return `${docHtml.slice(0, idx)}<head>${metaTag}</head>${docHtml.slice(idx)}`;
  }
  const doctypeMatch = /^\s*<!doctype\b[^>]*>/i.exec(masked);
  if (doctypeMatch) {
    const idx = doctypeMatch.index + doctypeMatch[0].length;
    return `${docHtml.slice(0, idx)}${metaTag}${docHtml.slice(idx)}`;
  }
  return `${metaTag}${docHtml}`;
}
