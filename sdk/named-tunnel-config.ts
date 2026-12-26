/**
 * Cloudflare Named Tunnel Advanced Config Schema & Validation Guard (Pure ES2022)
 *
 * Shared pure schema validation and secret-redaction helpers for user-managed
 * Cloudflare Named Tunnels (fixed single HTTPS FQDN + tunnel token).
 * Intentionally does NOT spawn cloudflared, alter CLI flags, or store secrets.
 */

export const NAMED_TUNNEL_MIN_TOKEN_LEN = 32;
export const NAMED_TUNNEL_MAX_TOKEN_LEN = 4096;
export const NAMED_TUNNEL_MAX_HOSTNAME_LEN = 253;

const NAMED_TUNNEL_TOKEN_RE = /^[A-Za-z0-9._~+/=-]+$/;
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_LABEL_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9](?:[a-z0-9]|-(?!-)){0,57}[a-z0-9])$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const CONTROL_OR_WS_RE = /[\s\u0000-\u001f\u007f-\u009f]/;
const PRINTABLE_ASCII_RE = /^[\x20-\x7e]+$/;

const FORBIDDEN_HOST_SUFFIXES = [
  '.trycloudflare.com',
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.in-addr.arpa',
  '.ip6.arpa',
  '.lan',
  '.corp',
  '.intranet',
  '.test',
  '.invalid',
  '.onion',
  '.nip.io',
  '.sslip.io',
  '.xip.io',
  '.lvh.me',
];

const FORBIDDEN_EXACT_HOSTS = new Set([
  'localhost',
  'trycloudflare.com',
]);

// CDK-R58-04: full prototype-pollution forbidden-key parity with P2P_FORBIDDEN_KEYS
const FORBIDDEN_CONFIG_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'toLocaleString',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

export interface NamedTunnelConfigInput {
  hostname: string;
  token: string;
  enabled?: boolean;
}

export interface ValidatedNamedTunnelConfig {
  hostname: string;
  endpointUrl: string;
  token: string;
  enabled: boolean;
}

export interface RedactedNamedTunnelConfig {
  hostname: string;
  endpointUrl: string;
  tokenMasked: string;
  enabled: boolean;
}

export type NamedTunnelHostnameResult =
  | { ok: true; hostname: string; endpointUrl: string }
  | { ok: false; error: string };

export type NamedTunnelTokenResult =
  | { ok: true; token: string }
  | { ok: false; error: string };

export type NamedTunnelValidationResult =
  | {
      ok: true;
      config: ValidatedNamedTunnelConfig;
      redacted: RedactedNamedTunnelConfig;
    }
  | { ok: false; error: string };

export function validateNamedTunnelHostname(raw: string): NamedTunnelHostnameResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'hostname must be a string' };
  }
  if (!raw || raw !== raw.trim() || CONTROL_OR_WS_RE.test(raw)) {
    return { ok: false, error: 'hostname must not contain whitespace or control characters' };
  }
  // CDK-R48-03: enforce ASCII-only raw hostname/URL input (blocks Unicode dots, bidi overrides, bare-vs-URL IDN asymmetry)
  if (!PRINTABLE_ASCII_RE.test(raw)) {
    return { ok: false, error: 'hostname must contain only ASCII characters (use punycode xn-- for IDN)' };
  }
  if (raw.includes('*') || raw.includes('\\') || raw.includes('%') || raw.includes('@')) {
    return { ok: false, error: 'hostname must not contain wildcards, credentials, or escape characters' };
  }

  let candidate = raw;
  if (raw.includes('://')) {
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return { ok: false, error: 'hostname URL is invalid' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Named Tunnel URL must use https://' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'Named Tunnel URL must not include credentials' };
    }
    if (parsed.search || parsed.hash || raw.includes('?') || raw.includes('#')) {
      return { ok: false, error: 'Named Tunnel URL must not include query or fragment' };
    }
    if (parsed.pathname !== '/' && parsed.pathname !== '') {
      return { ok: false, error: 'Named Tunnel URL must not include a path' };
    }
    if (parsed.port && parsed.port !== '443') {
      return { ok: false, error: 'Named Tunnel URL must not specify a non-443 port' };
    }
    candidate = parsed.hostname;
  } else if (raw.includes('/') || raw.includes('?') || raw.includes('#') || raw.includes(':')) {
    return { ok: false, error: 'bare hostname must not include path, port, query, or fragment' };
  }

  const hostname = candidate.toLowerCase();
  if (!hostname || hostname.length > NAMED_TUNNEL_MAX_HOSTNAME_LEN) {
    return { ok: false, error: `hostname length must be 1..${NAMED_TUNNEL_MAX_HOSTNAME_LEN}` };
  }
  if (hostname.startsWith('.') || hostname.endsWith('.') || hostname.includes('..')) {
    return { ok: false, error: 'hostname must not have leading, trailing, or consecutive dots' };
  }
  if (IPV4_RE.test(hostname) || hostname.startsWith('[') || hostname.includes(':')) {
    return { ok: false, error: 'IP literals are not allowed for Named Tunnel hostnames' };
  }
  if (
    FORBIDDEN_EXACT_HOSTS.has(hostname) ||
    FORBIDDEN_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    return { ok: false, error: 'localhost, internal, and trycloudflare.com domains are not allowed' };
  }

  const labels = hostname.split('.');
  if (labels.length < 2) {
    return { ok: false, error: 'hostname must be a valid FQDN with at least two labels' };
  }
  for (const label of labels) {
    if (!HOST_LABEL_RE.test(label)) {
      return { ok: false, error: 'hostname contains an invalid DNS label' };
    }
  }
  const tld = labels[labels.length - 1];
  if (!TLD_LABEL_RE.test(tld)) {
    return { ok: false, error: 'hostname must end with a valid alphabetic or punycode TLD' };
  }

  return {
    ok: true,
    hostname,
    endpointUrl: `https://${hostname}/mcp`,
  };
}

export function validateNamedTunnelToken(raw: string): NamedTunnelTokenResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'token must be a string' };
  }
  if (!raw || raw !== raw.trim() || CONTROL_OR_WS_RE.test(raw)) {
    return { ok: false, error: 'token must not contain whitespace or control characters' };
  }
  if (raw.length < NAMED_TUNNEL_MIN_TOKEN_LEN || raw.length > NAMED_TUNNEL_MAX_TOKEN_LEN) {
    return {
      ok: false,
      error: `token length must be between ${NAMED_TUNNEL_MIN_TOKEN_LEN} and ${NAMED_TUNNEL_MAX_TOKEN_LEN} characters`,
    };
  }
  // CDK-R48-03: reject leading hyphen (prevents CLI flag injection) and non-alphanumeric degenerate tokens
  if (raw.startsWith('-')) {
    return { ok: false, error: 'token must not start with a hyphen' };
  }
  const alnumCount = (raw.match(/[A-Za-z0-9]/g) || []).length;
  if (!NAMED_TUNNEL_TOKEN_RE.test(raw) || alnumCount < 8) {
    return { ok: false, error: 'token contains disallowed characters' };
  }
  return { ok: true, token: raw };
}

export function maskNamedTunnelToken(token: string): string {
  if (typeof token !== 'string') {
    return '***';
  }
  const trimmed = token.trim();
  if (trimmed.length < 12) {
    return '***';
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

interface NormalizedSpanChar {
  ch: string;
  start: number;
  end: number;
}

function isHexDigitCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

function isIgnorableGapCode(code: number): boolean {
  // CDK-R52-01 / CDK-R53-01: strip ASCII/Unicode whitespace & invisible format/bidi/filler chars
  // while preserving all valid token characters (A-Za-z0-9._~+/=-).
  // CDK-R61-04: also strip C0 (0x00-0x1f) and DEL/C1 (0x7f-0x9f) control characters
  return (
    (code >= 0x00 && code <= 0x1f) ||
    code === 32 ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x00a0 ||
    code === 0x00ad ||
    code === 0x034f ||
    code === 0x061c ||
    code === 0x115f ||
    code === 0x1160 ||
    code === 0x1680 ||
    code === 0x17b4 ||
    code === 0x17b5 ||
    code === 0x180e ||
    (code >= 0x2000 && code <= 0x200f) ||
    (code >= 0x2028 && code <= 0x202f) ||
    code === 0x205f ||
    (code >= 0x2060 && code <= 0x206f) ||
    code === 0x3000 ||
    code === 0x3164 ||
    code === 0xfeff ||
    code === 0xffa0
  );
}

function normalizeDecodedCodePoint(code: number): string | null {
  if (isIgnorableGapCode(code)) return null;
  // Fold fullwidth ASCII (U+FF01..U+FF5E) to standard ASCII 1:1
  if (code >= 0xff01 && code <= 0xff5e) {
    return String.fromCharCode(code - 0xfee0);
  }
  return String.fromCharCode(code);
}

function toAsciiLowerChar(ch: string): string {
  if (ch.length === 1) {
    const code = ch.charCodeAt(0);
    if (code >= 65 && code <= 90) {
      return String.fromCharCode(code + 32);
    }
  }
  return ch;
}

// CDK-R51-05 / CDK-R52-01: linear span-mapped decoder for arbitrary token lengths (up to NAMED_TUNNEL_MAX_TOKEN_LEN),
// multi-layer percent-encoding (up to 16 passes), JSON/hex/HTML escapes (\/, \\/, \uXXXX, \xXX, &#43;, &#x2b;),
// post-decode whitespace/zero-width/NBSP/fullwidth normalization, and 1:1 ASCII-only case folding without regex backtracking.
function redactNormalizedTokenSpans(text: string, token: string): string {
  const needle = token.toLowerCase();
  if (needle.length < 8) return text;

  // Pass 1: tokenize text into chars with [start, end) spans, stripping invisible gaps & decoding escapes/entities
  let units: NormalizedSpanChar[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const code = text.charCodeAt(i);
    if (isIgnorableGapCode(code)) {
      i += 1;
      continue;
    }
    if (code === 92) {
      // Collapse up to 8 consecutive backslashes before /, uXXXX, or xXX
      let slashEnd = i + 1;
      while (slashEnd < n && slashEnd - i < 8 && text.charCodeAt(slashEnd) === 92) {
        slashEnd += 1;
      }
      const nextIdx = slashEnd;
      if (nextIdx < n) {
        const nextCode = text.charCodeAt(nextIdx);
        if (nextCode === 47) {
          units.push({ ch: '/', start: i, end: nextIdx + 1 });
          i = nextIdx + 1;
          continue;
        }
        // CDK-R61-04: treat JSON-escaped whitespace (\n, \r, \t, \f, \v) as ignorable gap
        if (nextCode === 110 || nextCode === 114 || nextCode === 116 || nextCode === 102 || nextCode === 118) {
          i = nextIdx + 1;
          continue;
        }
      }
      if (
        nextIdx + 3 < n &&
        (text.charCodeAt(nextIdx) === 117 || text.charCodeAt(nextIdx) === 85) &&
        text.charCodeAt(nextIdx + 1) === 123
      ) {
        const braceEndLimit = Math.min(n, nextIdx + 9);
        let closeIdx = -1;
        for (let k = nextIdx + 2; k < braceEndLimit; k += 1) {
          if (text.charCodeAt(k) === 125) {
            closeIdx = k;
            break;
          }
        }
        if (closeIdx > nextIdx + 2) {
          const hexBody = text.slice(nextIdx + 2, closeIdx);
          if (/^[0-9a-fA-F]{1,6}$/.test(hexBody)) {
            const val = parseInt(hexBody, 16);
            if (val >= 0 && val <= 0x10ffff) {
              const norm = val <= 0xffff ? normalizeDecodedCodePoint(val) : String.fromCodePoint(val);
              if (norm !== null) {
                for (let u = 0; u < norm.length; u += 1) {
                  units.push({ ch: norm[u], start: i, end: closeIdx + 1 });
                }
              }
              i = closeIdx + 1;
              continue;
            }
          }
        }
      }
      if (
        nextIdx + 4 < n &&
        (text.charCodeAt(nextIdx) === 117 || text.charCodeAt(nextIdx) === 85) &&
        isHexDigitCode(text.charCodeAt(nextIdx + 1)) &&
        isHexDigitCode(text.charCodeAt(nextIdx + 2)) &&
        isHexDigitCode(text.charCodeAt(nextIdx + 3)) &&
        isHexDigitCode(text.charCodeAt(nextIdx + 4))
      ) {
        const val = parseInt(text.slice(nextIdx + 1, nextIdx + 5), 16);
        const norm = normalizeDecodedCodePoint(val);
        if (norm !== null) {
          units.push({ ch: norm, start: i, end: nextIdx + 5 });
        }
        i = nextIdx + 5;
        continue;
      }
      if (
        nextIdx + 2 < n &&
        (text.charCodeAt(nextIdx) === 120 || text.charCodeAt(nextIdx) === 88) &&
        isHexDigitCode(text.charCodeAt(nextIdx + 1)) &&
        isHexDigitCode(text.charCodeAt(nextIdx + 2))
      ) {
        const val = parseInt(text.slice(nextIdx + 1, nextIdx + 3), 16);
        const norm = normalizeDecodedCodePoint(val);
        if (norm !== null) {
          units.push({ ch: norm, start: i, end: nextIdx + 3 });
        }
        i = nextIdx + 3;
        continue;
      }
    }
    if (code === 38 && i + 5 < n && text.slice(i, i + 6).toLowerCase() === '&nbsp;') {
      // CDK-R54-02: treat named &nbsp; entity as ignorable gap
      i += 6;
      continue;
    }
    if (code === 38 && i + 3 < n && text.charCodeAt(i + 1) === 35) {
      // CDK-R53-01: O(1) bounded forward scan (max 10 chars) to prevent O(N^2) DoS on unclosed "&#" runs
      const searchEnd = Math.min(n, i + 11);
      let semiIdx = -1;
      for (let k = i + 3; k < searchEnd; k += 1) {
        if (text.charCodeAt(k) === 59) {
          semiIdx = k;
          break;
        }
      }
      if (semiIdx > i + 2) {
        const body = text.slice(i + 2, semiIdx);
        let val = Number.NaN;
        if ((body[0] === 'x' || body[0] === 'X') && /^[0-9a-fA-F]{1,6}$/.test(body.slice(1))) {
          val = parseInt(body.slice(1), 16);
        } else if (/^[0-9]{1,7}$/.test(body)) {
          val = parseInt(body, 10);
        }
        if (Number.isInteger(val) && val >= 0 && val <= 0xffff) {
          const norm = normalizeDecodedCodePoint(val);
          if (norm !== null) {
            units.push({ ch: norm, start: i, end: semiIdx + 1 });
          }
          i = semiIdx + 1;
          continue;
        }
      }
    }
    const norm = normalizeDecodedCodePoint(code);
    if (norm !== null) {
      units.push({ ch: norm, start: i, end: i + 1 });
    }
    i += 1;
  }

  // Pass 2: iteratively decode percent-encoding (%XX) up to 16 layers while preserving original spans,
  // assembling multi-byte UTF-8 sequences (%E2%80%8B, %C2%A0, %EF%BB%BF, %EF%BD%85) so invisible/fullwidth
  // percent-encoded code points are stripped/folded cleanly (CDK-R54-02).
  const readPercentByteAt = (arr: NormalizedSpanChar[], idx: number): number => {
    if (
      idx + 2 < arr.length &&
      arr[idx].ch === '%' &&
      arr[idx + 1].ch.length === 1 &&
      arr[idx + 2].ch.length === 1 &&
      isHexDigitCode(arr[idx + 1].ch.charCodeAt(0)) &&
      isHexDigitCode(arr[idx + 2].ch.charCodeAt(0))
    ) {
      return parseInt(arr[idx + 1].ch + arr[idx + 2].ch, 16);
    }
    return -1;
  };
  for (let pass = 0; pass < 16; pass += 1) {
    let changed = false;
    const nextUnits: NormalizedSpanChar[] = [];
    let j = 0;
    while (j < units.length) {
      const b0 = readPercentByteAt(units, j);
      if (b0 >= 0) {
        let cp = b0;
        let consumed = 3;
        if (b0 >= 0xc2 && b0 <= 0xdf) {
          const b1 = readPercentByteAt(units, j + 3);
          if (b1 >= 0x80 && b1 <= 0xbf) {
            cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
            consumed = 6;
          }
        } else if (b0 >= 0xe0 && b0 <= 0xef) {
          const b1 = readPercentByteAt(units, j + 3);
          const b2 = readPercentByteAt(units, j + 6);
          if (
            b1 >= 0x80 && b1 <= 0xbf &&
            b2 >= 0x80 && b2 <= 0xbf &&
            !(b0 === 0xe0 && b1 < 0xa0) &&
            !(b0 === 0xed && b1 >= 0xa0)
          ) {
            cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
            consumed = 9;
          }
        } else if (b0 >= 0xf0 && b0 <= 0xf4) {
          const b1 = readPercentByteAt(units, j + 3);
          const b2 = readPercentByteAt(units, j + 6);
          const b3 = readPercentByteAt(units, j + 9);
          if (
            b1 >= 0x80 && b1 <= 0xbf &&
            b2 >= 0x80 && b2 <= 0xbf &&
            b3 >= 0x80 && b3 <= 0xbf &&
            !(b0 === 0xf0 && b1 < 0x90) &&
            !(b0 === 0xf4 && b1 >= 0x90)
          ) {
            cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
            consumed = 12;
          }
        }
        const norm = cp <= 0xffff ? normalizeDecodedCodePoint(cp) : String.fromCodePoint(cp);
        if (norm !== null) {
          const spanStart = units[j].start;
          const spanEnd = units[j + consumed - 1].end;
          // CDK-R55-01: push each UTF-16 code unit individually so units.length === normalizedLower.length
          for (let u = 0; u < norm.length; u += 1) {
            nextUnits.push({ ch: norm[u], start: spanStart, end: spanEnd });
          }
        }
        j += consumed;
        changed = true;
      } else if (
        j + 5 < units.length &&
        units[j].ch === '&' &&
        (units[j + 1].ch === 'n' || units[j + 1].ch === 'N') &&
        (units[j + 2].ch === 'b' || units[j + 2].ch === 'B') &&
        (units[j + 3].ch === 's' || units[j + 3].ch === 'S') &&
        (units[j + 4].ch === 'p' || units[j + 4].ch === 'P') &&
        units[j + 5].ch === ';'
      ) {
        // CDK-R55-01: strip &nbsp; decoded via percent-encoding (e.g. %26nbsp;)
        j += 6;
        changed = true;
      } else if (units[j].ch === '\\') {
        // CDK-R59-04: decode \uXXXX / \u{...} / \xXX / \/ exposed after percent-decoding
        let slashEnd = j + 1;
        while (slashEnd < units.length && units[slashEnd].ch === '\\') slashEnd += 1;
        let handled = false;
        if (slashEnd < units.length && units[slashEnd].ch === '/') {
          nextUnits.push({ ch: '/', start: units[j].start, end: units[slashEnd].end });
          j = slashEnd + 1;
          changed = true;
          handled = true;
        } else if (
          slashEnd < units.length &&
          (units[slashEnd].ch === 'n' || units[slashEnd].ch === 'r' || units[slashEnd].ch === 't' || units[slashEnd].ch === 'f' || units[slashEnd].ch === 'v')
        ) {
          j = slashEnd + 1;
          changed = true;
          handled = true;
        } else if (
          slashEnd + 3 < units.length &&
          (units[slashEnd].ch === 'u' || units[slashEnd].ch === 'U') &&
          units[slashEnd + 1].ch === '{'
        ) {
          const limit = Math.min(units.length, slashEnd + 9);
          let closeIdx = -1;
          for (let k = slashEnd + 2; k < limit; k += 1) {
            if (units[k].ch === '}') { closeIdx = k; break; }
          }
          if (closeIdx > slashEnd + 2) {
            let hexBody = '';
            for (let k = slashEnd + 2; k < closeIdx; k += 1) hexBody += units[k].ch;
            if (/^[0-9a-fA-F]{1,6}$/.test(hexBody)) {
              const val = parseInt(hexBody, 16);
              if (val >= 0 && val <= 0x10ffff) {
                const norm = val <= 0xffff ? normalizeDecodedCodePoint(val) : String.fromCodePoint(val);
                if (norm !== null) {
                  for (let u = 0; u < norm.length; u += 1) {
                    nextUnits.push({ ch: norm[u], start: units[j].start, end: units[closeIdx].end });
                  }
                }
                j = closeIdx + 1;
                changed = true;
                handled = true;
              }
            }
          }
        } else if (
          slashEnd + 4 < units.length &&
          (units[slashEnd].ch === 'u' || units[slashEnd].ch === 'U') &&
          units[slashEnd + 1].ch.length === 1 && isHexDigitCode(units[slashEnd + 1].ch.charCodeAt(0)) &&
          units[slashEnd + 2].ch.length === 1 && isHexDigitCode(units[slashEnd + 2].ch.charCodeAt(0)) &&
          units[slashEnd + 3].ch.length === 1 && isHexDigitCode(units[slashEnd + 3].ch.charCodeAt(0)) &&
          units[slashEnd + 4].ch.length === 1 && isHexDigitCode(units[slashEnd + 4].ch.charCodeAt(0))
        ) {
          const val = parseInt(units[slashEnd + 1].ch + units[slashEnd + 2].ch + units[slashEnd + 3].ch + units[slashEnd + 4].ch, 16);
          const norm = normalizeDecodedCodePoint(val);
          if (norm !== null) {
            nextUnits.push({ ch: norm, start: units[j].start, end: units[slashEnd + 4].end });
          }
          j = slashEnd + 5;
          changed = true;
          handled = true;
        } else if (
          slashEnd + 2 < units.length &&
          (units[slashEnd].ch === 'x' || units[slashEnd].ch === 'X') &&
          units[slashEnd + 1].ch.length === 1 && isHexDigitCode(units[slashEnd + 1].ch.charCodeAt(0)) &&
          units[slashEnd + 2].ch.length === 1 && isHexDigitCode(units[slashEnd + 2].ch.charCodeAt(0))
        ) {
          const val = parseInt(units[slashEnd + 1].ch + units[slashEnd + 2].ch, 16);
          const norm = normalizeDecodedCodePoint(val);
          if (norm !== null) {
            nextUnits.push({ ch: norm, start: units[j].start, end: units[slashEnd + 2].end });
          }
          j = slashEnd + 3;
          changed = true;
          handled = true;
        }
        if (!handled) {
          // CDK-R60-04: emit the whole scanned backslash run at once to keep O(N) linear time
          for (let k = j; k < slashEnd; k += 1) {
            nextUnits.push(units[k]);
          }
          j = slashEnd;
        }
      } else if (j + 3 < units.length && units[j].ch === '&' && units[j + 1].ch === '#') {
        const searchEnd = Math.min(units.length, j + 11);
        let semiIdx = -1;
        for (let k = j + 3; k < searchEnd; k += 1) {
          if (units[k].ch === ';') { semiIdx = k; break; }
        }
        let handled = false;
        if (semiIdx > j + 2) {
          let body = '';
          for (let k = j + 2; k < semiIdx; k += 1) body += units[k].ch;
          let val = Number.NaN;
          if ((body[0] === 'x' || body[0] === 'X') && /^[0-9a-fA-F]{1,6}$/.test(body.slice(1))) {
            val = parseInt(body.slice(1), 16);
          } else if (/^[0-9]{1,7}$/.test(body)) {
            val = parseInt(body, 10);
          }
          if (Number.isInteger(val) && val >= 0 && val <= 0xffff) {
            const norm = normalizeDecodedCodePoint(val);
            if (norm !== null) {
              nextUnits.push({ ch: norm, start: units[j].start, end: units[semiIdx].end });
            }
            j = semiIdx + 1;
            changed = true;
            handled = true;
          }
        }
        if (!handled) {
          nextUnits.push(units[j]);
          j += 1;
        }
      } else {
        nextUnits.push(units[j]);
        j += 1;
      }
    }
    units = nextUnits;
    if (!changed) break;
  }

  if (units.length < needle.length) return text;
  // CDK-R52-01: ASCII-only lowercase preserves strict 1:1 index alignment with units[] (avoids U+0130 expansion shift)
  const normalizedLower = units.map((u) => toAsciiLowerChar(u.ch)).join('');
  let searchFrom = 0;
  const ranges: Array<[number, number]> = [];
  while (searchFrom <= normalizedLower.length - needle.length) {
    const idx = normalizedLower.indexOf(needle, searchFrom);
    if (idx === -1) break;
    const origStart = units[idx].start;
    const origEnd = units[idx + needle.length - 1].end;
    ranges.push([origStart, origEnd]);
    searchFrom = idx + needle.length;
  }
  if (ranges.length === 0) return text;

  let out = '';
  let cursor = 0;
  for (const [s, e] of ranges) {
    if (s < cursor) continue;
    out += text.slice(cursor, s) + '[REDACTED_TUNNEL_TOKEN]';
    cursor = e;
  }
  out += text.slice(cursor);
  return out;
}

export function redactNamedTunnelTokenInText(text: string, token: string): string {
  if (typeof text !== 'string' || !text) return '';
  if (typeof token !== 'string' || token.length < 8) return text;

  const variants = new Set<string>();
  // CDK-R78-01: `encodeURIComponent` throws `URIError: URI malformed` for an unpaired UTF-16
  // surrogate. The Named Tunnel token field in McpPanel calls this redactor on the raw input
  // (any 8+ chars, before validation), so a pasted/truncated emoji there crashed every log line.
  // Encode only when well-formed; the literal variant is still registered so plain matches mask.
  const safeEncodeUriComponent = (value: string): string | null => {
    try {
      return encodeURIComponent(value);
    } catch {
      return null;
    }
  };
  const addEncodedVariants = (raw: string) => {
    if (raw.length < 8) return;
    variants.add(raw);
    const encUpper = safeEncodeUriComponent(raw);
    if (encUpper === null) return;
    const encLower = encUpper.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    variants.add(encUpper);
    variants.add(encLower);
    const dblUpper = safeEncodeUriComponent(encUpper);
    if (dblUpper === null) return;
    const dblLower = dblUpper.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    variants.add(dblUpper);
    variants.add(dblLower);
    const triUpper = safeEncodeUriComponent(dblUpper);
    if (triUpper === null) return;
    variants.add(triUpper);
    variants.add(triUpper.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()));
  };

  addEncodedVariants(token);
  const lowerToken = token.toLowerCase();
  if (lowerToken !== token) addEncodedVariants(lowerToken);
  const upperToken = token.toUpperCase();
  if (upperToken !== token) addEncodedVariants(upperToken);

  // Replace longest literal variants first so double/triple-encoded forms are masked cleanly
  const ordered = Array.from(variants).sort((a, b) => b.length - a.length);
  let redacted = text;
  for (const needle of ordered) {
    if (redacted.includes(needle)) {
      redacted = redacted.split(needle).join('[REDACTED_TUNNEL_TOKEN]');
    }
  }

  // CDK-R50-05 / CDK-R51-05: catch mixed-case/multi-layer percent-encoding, %7E, JSON \//\u00xx,
  // whitespace/ZWSP-split tokens, and long tokens (>512 chars up to 4096) in O(N) linear time
  redacted = redactNormalizedTokenSpans(redacted, token);
  return redacted;
}

export function redactNamedTunnelConfig(
  config: ValidatedNamedTunnelConfig,
): RedactedNamedTunnelConfig {
  return {
    hostname: config.hostname,
    endpointUrl: config.endpointUrl,
    tokenMasked: maskNamedTunnelToken(config.token),
    enabled: config.enabled,
  };
}

export function validateNamedTunnelConfig(input: unknown): NamedTunnelValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Named Tunnel config must be a plain object' };
  }
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, error: 'Named Tunnel config must be a plain object' };
  }
  const rec = input as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(rec)) {
    if (FORBIDDEN_CONFIG_KEYS.has(key)) {
      return { ok: false, error: 'Named Tunnel config contains forbidden prototype key' };
    }
  }

  // CDK-R48-03: reject non-string hostname/token directly without String() coercion
  if (typeof rec.hostname !== 'string') {
    return { ok: false, error: 'hostname must be a string' };
  }
  const hostRes = validateNamedTunnelHostname(rec.hostname);
  if (!hostRes.ok) return hostRes;

  if (typeof rec.token !== 'string') {
    return { ok: false, error: 'token must be a string' };
  }
  const tokenRes = validateNamedTunnelToken(rec.token);
  if (!tokenRes.ok) return tokenRes;

  if (rec.enabled !== undefined && typeof rec.enabled !== 'boolean') {
    return { ok: false, error: 'enabled must be a boolean when provided' };
  }

  const config: ValidatedNamedTunnelConfig = {
    hostname: hostRes.hostname,
    endpointUrl: hostRes.endpointUrl,
    token: tokenRes.token,
    enabled: rec.enabled ?? true,
  };
  return {
    ok: true,
    config,
    redacted: redactNamedTunnelConfig(config),
  };
}
