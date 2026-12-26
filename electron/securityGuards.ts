import { ChildProcess, execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * Shell metacharacters rejected in CLI arguments to prevent cmd.exe / shell
 * command injection (CDK-R2-02).
 */
export const WINDOWS_SHELL_META_RE = /[&|<>^%()!"\u0000-\u001f\u007f]/;

export const MAX_CLI_ARGS = 64;
export const MAX_CLI_ARG_LENGTH = 4096;
export const MAX_CLI_TOTAL_LENGTH = 30000;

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
  let totalLength = 0;
  for (const raw of args) {
    if (typeof raw !== 'string') {
      throw new Error('CLI 인자는 모두 문자열이어야 합니다.');
    }
    if (raw.length > MAX_CLI_ARG_LENGTH) {
      throw new Error(`CLI 인자 길이가 허용 한도(${MAX_CLI_ARG_LENGTH})를 초과했습니다.`);
    }
    totalLength += raw.length;
    if (totalLength > MAX_CLI_TOTAL_LENGTH) {
      throw new Error(`CLI 인자 전체 길이가 허용 한도(${MAX_CLI_TOTAL_LENGTH})를 초과했습니다.`);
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
export const WINDOWS_CMD_UNSAFE_EXPANSION_RE = /[\u0000-\u001f\u007f"%!&|<>^]/;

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
  // CDK-R58-03: guard against pid <= 1 (kill(-1) signals all user processes on POSIX) and self PID
  if (!Number.isInteger(pid) || !pid || pid <= 1 || pid === process.pid) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
    return;
  }

  if (child.exitCode !== null || child.signalCode !== null) return;

  if (process.platform === 'win32') {
    try {
      const killer = execFile(
        resolveWindowsSystem32Exe('taskkill.exe'),
        ['/T', '/F', '/PID', String(pid)],
        { windowsHide: true, timeout: 5000 },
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

const WIN_RESERVED_SEGMENT_RE =
  /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])[\s.]*(?:\.|$)/i;

function hasUnsafeWin32PathSegment(rawPath: string): boolean {
  const withoutDrive = rawPath.replace(/^[a-zA-Z]:/, '');
  const segments = withoutDrive.split(/[\\/]+/).filter(Boolean);
  for (const seg of segments) {
    if (seg.includes(':') || WIN_RESERVED_SEGMENT_RE.test(seg) || /[ .]$/.test(seg)) {
      return true;
    }
  }
  return false;
}

function normalizeForPlatform(targetPath: string, platform: NodeJS.Platform): string {
  const resolved = platform === 'win32' ? path.win32.resolve(targetPath) : path.resolve(targetPath);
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
  if (
    platform === 'win32' &&
    (/^[\\/]{2}[?.][\\/]/.test(candidatePath) ||
      /^[\\/]\?\?[\\/]/.test(candidatePath) ||
      /^[a-zA-Z]:(?![\\/])/.test(candidatePath) ||
      hasUnsafeWin32PathSegment(candidatePath))
  ) {
    return false;
  }
  const rootsList: string[] = [];
  for (const rawRoot of allowedRoots) {
    if (typeof rawRoot === 'string' && rawRoot.trim() && !rawRoot.includes('\0')) {
      rootsList.push(rawRoot);
    }
  }
  if (
    platform === 'win32' &&
    /^[\\/]{2}[^\\/]/.test(candidatePath) &&
    !rootsList.some((r) => /^[\\/]{2}[^\\/]/.test(r))
  ) {
    return false;
  }
  const sep = platform === 'win32' ? '\\' : path.sep;
  // CDK-R60-03: strip trusted fs.realpathSync extended-length \\?\ prefix on win32 (untrusted input already rejected above)
  const stripTrustedWin32ExtendedPrefix = (p: string): string => {
    if (platform !== 'win32') return p;
    if (/^\\\\\?\\UNC\\/i.test(p)) return '\\\\' + p.slice(8);
    if (p.startsWith('\\\\?\\')) return p.slice(4);
    return p;
  };
  const rawResolvedCandidate =
    platform === 'win32' && process.platform !== 'win32'
      ? path.win32.resolve(candidatePath)
      : resolveExistingRealPath(candidatePath);
  if (!rawResolvedCandidate) return false;
  const resolvedCandidate = stripTrustedWin32ExtendedPrefix(rawResolvedCandidate);
  if (platform === 'win32' && hasUnsafeWin32PathSegment(resolvedCandidate)) {
    return false;
  }
  const normalizedCandidate = normalizeForPlatform(resolvedCandidate, platform);

  for (const rawRoot of rootsList) {
    const rawResolvedRoot =
      platform === 'win32' && process.platform !== 'win32'
        ? path.win32.resolve(rawRoot)
        : resolveExistingRealPath(rawRoot);
    if (!rawResolvedRoot) continue;
    const resolvedRoot = stripTrustedWin32ExtendedPrefix(rawResolvedRoot);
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
    // CDK-R58-03: honor explicit platform when converting file:// URLs across POSIX/Windows
    const filePath = fileURLToPath(rawUrl, { windows: platform === 'win32' });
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
  const cleanExe = typeof exeName === 'string' ? exeName.trim() : '';
  if (
    !/^[A-Za-z0-9._-]+$/.test(cleanExe) ||
    cleanExe === '.' ||
    cleanExe === '..' ||
    hasUnsafeWin32PathSegment(cleanExe)
  ) {
    throw new Error(`Unsafe Windows executable name: ${exeName}`);
  }
  const rawRoot =
    typeof process.env.SystemRoot === 'string' && process.env.SystemRoot.trim()
      ? process.env.SystemRoot.trim()
      : typeof process.env.SYSTEMROOT === 'string' && process.env.SYSTEMROOT.trim()
        ? process.env.SYSTEMROOT.trim()
        : '';
  const hasValidWinRoot =
    /^[A-Za-z]:\\/.test(rawRoot) &&
    !/[\u0000-\u001f\u007f]/.test(rawRoot) &&
    !rawRoot.includes('..') &&
    !rawRoot.includes('/') &&
    !rawRoot.startsWith('\\\\') &&
    !hasUnsafeWin32PathSegment(rawRoot);
  const sysRoot = hasValidWinRoot ? rawRoot : 'C:\\Windows';
  return path.win32.join(sysRoot, 'System32', cleanExe);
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
  'template',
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
  let templateDepth = 0;
  let foreignDepth = 0;

  const maskRange = (start: number, end: number) => {
    for (let k = start; k < end && k < len; k += 1) {
      out[k] = ' ';
    }
  };

  while (i < len) {
    if (docHtml[i] !== '<') {
      if (templateDepth > 0) out[i] = ' ';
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
      const closeStd = docHtml.indexOf('-->', i + 4);
      const closeBang = docHtml.indexOf('--!>', i + 4);
      let end = len;
      if (closeStd !== -1 && (closeBang === -1 || closeStd < closeBang)) {
        end = closeStd + 3;
      } else if (closeBang !== -1) {
        end = closeBang + 4;
      }
      maskRange(i, end);
      i = end;
      continue;
    }

    // Foreign content CDATA section: <![CDATA[ ... ]]>
    if (foreignDepth > 0 && docHtml.startsWith('<![CDATA[', i)) {
      const cdataClose = docHtml.indexOf(']]>', i + 9);
      const end = cdataClose === -1 ? len : cdataClose + 3;
      maskRange(i, end);
      i = end;
      continue;
    }

    // Other declarations / processing instructions (e.g., <!doctype ...>, <?xml ...>, bogus <!foo ">)
    // Per HTML5 tokenization, bogus comments & PIs terminate at the first '>'.
    if (docHtml[i + 1] === '!' || docHtml[i + 1] === '?') {
      const isDoctype = templateDepth === 0 && /^<!doctype\b/i.test(docHtml.slice(i, i + 16));
      let j = i + 2;
      while (j < len) {
        if (docHtml[j] === '>') {
          j += 1;
          break;
        }
        j += 1;
      }
      if (!isDoctype) {
        maskRange(i, j);
      }
      i = j;
      continue;
    }

    // Opening or closing tag: parse tag name and scan attributes with HTML5 quote state
    const tagMatch = /^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)/.exec(docHtml.slice(i, i + 64));
    if (!tagMatch) {
      // HTML5 bogus comment: `</` followed by non-ASCII-alpha (e.g. `</ <head>>`) consumes through `>`
      if (docHtml[i + 1] === '/') {
        let j = i + 2;
        while (j < len) {
          if (docHtml[j] === '>') {
            j += 1;
            break;
          }
          j += 1;
        }
        maskRange(i, j);
        i = j;
        continue;
      }
      if (templateDepth > 0) out[i] = ' ';
      i += 1;
      continue;
    }

    const isClosing = tagMatch[1] === '/';
    const tagName = tagMatch[2].toLowerCase();
    let j = i + tagMatch[0].length;
    // HTML5 attribute state machine: mask ALL attribute bytes (quoted, unquoted, and attr names)
    // between the tag name and closing '>' so `<div a=x<head>>` or `<div data-x"<head>">` cannot
    // expose a fake `<head>` token.
    let state: 'attr' | 'beforeVal' | 'unquotedVal' | 'quotedVal' = 'attr';
    let quote = '';
    while (j < len) {
      const ch = docHtml[j];
      if (state === 'quotedVal') {
        out[j] = ' ';
        if (ch === quote) {
          state = 'attr';
          quote = '';
        }
      } else if (state === 'beforeVal') {
        if (ch === '"' || ch === "'") {
          state = 'quotedVal';
          quote = ch;
          out[j] = ' ';
        } else if (ch === '>') {
          j += 1;
          break;
        } else if (!/\s/.test(ch)) {
          state = 'unquotedVal';
          out[j] = ' ';
        } else {
          out[j] = ' ';
        }
      } else if (state === 'unquotedVal') {
        if (ch === '>') {
          j += 1;
          break;
        }
        out[j] = ' ';
        if (/\s/.test(ch)) {
          state = 'attr';
        }
      } else {
        if (ch === '>') {
          j += 1;
          break;
        }
        out[j] = ' ';
        if (ch === '=') {
          state = 'beforeVal';
        }
      }
      j += 1;
    }

    const isSelfClosing = !isClosing && j >= 2 && docHtml[j - 2] === '/';

    // Track <template>...</template> inside the main single-pass tokenizer so comments/attrs/scripts
    // containing `</template>` cannot desync nesting depth.
    if (tagName === 'template') {
      maskRange(i, j);
      if (!isClosing && !isSelfClosing) {
        templateDepth += 1;
      } else if (isClosing && templateDepth > 0) {
        templateDepth -= 1;
      }
      i = j;
      continue;
    }

    // Track SVG / MathML foreign content depth (where `<![CDATA[...]]>` is valid)
    if (tagName === 'svg' || tagName === 'math') {
      if (!isClosing && !isSelfClosing) {
        foreignDepth += 1;
      } else if (isClosing && foreignDepth > 0) {
        foreignDepth -= 1;
      }
    }

    if (templateDepth > 0) {
      maskRange(i, j);
    }

    if (!isClosing && !(isSelfClosing && foreignDepth > 0) && RAW_OR_IGNORED_CSP_TAGS.has(tagName)) {
      if (tagName === 'plaintext') {
        maskRange(i, len);
        break;
      }
      // HTML5 raw-text / script end tag: </tagName followed by whitespace, '/', or '>'
      // For <script>, also track script data double-escaped state (<!-- ... <script> ... </script> ... -->).
      // Inside foreign content (<svg>/<math>), skip <![CDATA[...]]> blocks so `</script>` inside CDATA
      // does not prematurely terminate masking.
      let k = j;
      let scriptEscaped = false;
      let scriptDoubleEscaped = false;
      let end = len;
      while (k < len) {
        if (foreignDepth > 0 && docHtml.startsWith('<![CDATA[', k)) {
          const cdataClose = docHtml.indexOf(']]>', k + 9);
          k = cdataClose === -1 ? len : cdataClose + 3;
          continue;
        }
        if (tagName === 'script') {
          if (!scriptEscaped && docHtml.startsWith('<!--', k)) {
            scriptEscaped = true;
            k += 4;
            continue;
          }
          if (scriptEscaped && docHtml.startsWith('-->', k)) {
            scriptEscaped = false;
            scriptDoubleEscaped = false;
            k += 3;
            continue;
          }
          if (scriptEscaped && !scriptDoubleEscaped && /^<script(?=[\s/>])/i.test(docHtml.slice(k, k + 10))) {
            scriptDoubleEscaped = true;
            k += 7;
            continue;
          }
        }
        if (docHtml[k] === '<' && docHtml[k + 1] === '/') {
          const rest = docHtml.slice(k + 2, k + 2 + tagName.length + 1);
          if (
            rest.slice(0, tagName.length).toLowerCase() === tagName &&
            (rest.length === tagName.length || /[\s/>]/.test(rest[tagName.length]))
          ) {
            if (tagName === 'script' && scriptDoubleEscaped) {
              scriptDoubleEscaped = false;
              k += 2 + tagName.length;
              continue;
            }
            // Quote-aware scan to closing '>' of the end tag (handles `</script a=">">`)
            let closeEnd = k + 2 + tagName.length;
            let closeQuote = '';
            while (closeEnd < len) {
              const c = docHtml[closeEnd];
              if (closeQuote) {
                if (c === closeQuote) closeQuote = '';
              } else if (c === '"' || c === "'") {
                closeQuote = c;
              } else if (c === '>') {
                break;
              }
              closeEnd += 1;
            }
            end = closeEnd < len ? closeEnd + 1 : len;
            break;
          }
        }
        k += 1;
      }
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
  // CDK-R61-03: escape attribute-breaking characters in CSP value
  const safeCsp = String(csp).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${safeCsp}" />`;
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
