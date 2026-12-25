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

const FORBIDDEN_CONFIG_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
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
  if (typeof token !== 'string' || token.length < 12) {
    return '***';
  }
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildFlexibleTokenRegex(token: string): RegExp | null {
  if (token.length < 8 || token.length > 512) return null;
  const parts: string[] = [];
  for (let i = 0; i < token.length; i += 1) {
    const ch = token[i];
    const hex = ch.charCodeAt(0).toString(16).padStart(2, '0');
    const alts = [escapeRegExpChar(ch)];
    // Match single/double/triple percent-encoding (any hex case) and \u00xx escapes
    alts.push(`%(?:25){0,2}${hex}`);
    alts.push(`\\\\u00${hex}`);
    if (ch === '/') {
      alts.push('\\\\/');
    }
    const piece = `(?:${alts.join('|')})`;
    parts.push(i > 0 ? `(?:[\\r\\n\\s]{0,2})${piece}` : piece);
  }
  try {
    return new RegExp(parts.join(''), 'gi');
  } catch {
    return null;
  }
}

export function redactNamedTunnelTokenInText(text: string, token: string): string {
  if (typeof text !== 'string' || !text) return '';
  if (typeof token !== 'string' || token.length < 8) return text;

  const variants = new Set<string>();
  const addEncodedVariants = (raw: string) => {
    if (raw.length < 8) return;
    variants.add(raw);
    const encUpper = encodeURIComponent(raw);
    const encLower = encUpper.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    variants.add(encUpper);
    variants.add(encLower);
    const dblUpper = encodeURIComponent(encUpper);
    const dblLower = dblUpper.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
    variants.add(dblUpper);
    variants.add(dblLower);
    const triUpper = encodeURIComponent(dblUpper);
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

  // CDK-R50-05: also catch mixed-case percent-encoding, %7E, JSON \/, \u00xx, and newline-wrapped tokens
  const flexRe = buildFlexibleTokenRegex(token);
  if (flexRe) {
    redacted = redacted.replace(flexRe, '[REDACTED_TUNNEL_TOKEN]');
  }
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
  for (const key of Object.keys(rec)) {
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
