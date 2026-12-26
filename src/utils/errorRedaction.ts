/**
 * Shared error/log secret redaction utility (CDK-R63-06 / R63-CAND-02, R63-CAND-03).
 * Uses capture-group prefixes (zero lookbehind) for Safari/WebKit compatibility.
 */
export function redactErrorText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/((?:https?|wss?|socks5h?):\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(
      /([?&#](?:(?:access_|refresh_|id_)?token|api[_-]?key|client_secret|secret|password)=)[^&\s#]+/gi,
      '$1[REDACTED]'
    )
    .replace(
      /(\bTUNNEL_TOKEN\s*=\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"']+)/gi,
      '$1[REDACTED]'
    )
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]')
    .replace(/\bBearer(?:%20|\s+)(?:[A-Za-z0-9._~+/-]|%[0-9A-Fa-f]{2})+=*/gi, 'Bearer [REDACTED]')
    .replace(
      /(^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?![A-Za-z0-9_=-])/g,
      '$1[JWT_REDACTED]'
    )
    .replace(
      /(^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{24,}={0,2}(?![A-Za-z0-9_=-])/g,
      '$1[TOKEN_REDACTED]'
    )
    .replace(/(^|[^A-Za-z0-9])cdk_[A-Za-z0-9_-]{8,}/g, '$1cdk_[REDACTED]');
}
