/**
 * Shared error/log secret redaction utility (CDK-R63-06 / R63-CAND-02, R63-CAND-03, CDK-R67-05).
 * Uses capture-group prefixes (zero lookbehind) for Safari/WebKit compatibility.
 */
export function redactErrorText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/(?:\x1b\[|\x9b)[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\uff01-\uff5e]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u00a0/g, ' ')
    .replace(/[\u00ad\u0300-\u036f\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u2000-\u200f\u2028-\u202f\u205f\u2060-\u206f\u3000\u3164\ufeff\uffa0]/g, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
    .replace(/((?:https?|wss?|ftps?|socks5h?):\/\/)[^\s/]+@/gi, '$1[REDACTED]@')
    .replace(/([?&#](?:(?:access_|refresh_|id_)?token|api[_-]?key|client[_-]?secret|key|secret|password)=)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^&\s"'#]+)/gi, '$1[REDACTED]')
    .replace(/\bBearer(?:%20|\s+)[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [REDACTED]')
    .replace(
      /\b(Bearer|Basic)(?:\s*[:=]\s*|\s+|(?:%20)+|\+)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|(?:[A-Za-z0-9._~+/-]|%[0-9A-Fa-f]{2})+=*)/gi,
      '$1 [REDACTED]'
    )
    .replace(/(\b(?:proxy-)?authorization\s*[:=]\s*)(?!\s*(?:Bearer|Basic)\s+\[REDACTED\]\s*(?:\r?\n|$))[^\r\n]+/gi, '$1[REDACTED]')
    .replace(/(\b(?:x-api-key|x-auth-token|x-cf-access-client-secret|set-cookie|cookie)\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(
      /(--?(?:tunnel-)?token(?:\s*=\s*|\s+))(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"']+)/gi,
      '$1[REDACTED]'
    )
    .replace(/\bTUNNEL_TOKEN\s*=\s*[^\s"']+/gi, 'TUNNEL_TOKEN=[REDACTED]')
    .replace(
      /(\b(?:TUNNEL_TOKEN|CLOUDFLARE_API_TOKEN|CF_API_TOKEN)\s*[:=]\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"']+)/gi,
      '$1[REDACTED]'
    )
    .replace(
      /(\\?["'](?:token|tunnel[_-]?token|cloudflare_api_token|cf_api_token|api[_-]?token|auth[_-]?token|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|client[_-]?secret|password|passwd|secret|accessToken|refreshToken|clientSecret|apiKey)\\?["']\s*:\s*)(?:\\?"(?:\\[^"]|[^"\\])*(?:\\?"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"'&,}\]]+)/gi,
      '$1"[REDACTED]"'
    )
    .replace(
      /(\b(?:token|access_token|refresh_token|id_token|api[_-]?key|client[_-]?secret|password|passwd|secret|tunnel[_-]?token|cloudflare_api_token|cf_api_token|api[_-]?token|auth[_-]?token|accessToken|refreshToken|clientSecret|apiKey)\s*[:=]\s*)(?:"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)|[^\s"'&,]+)/gi,
      '$1[REDACTED]'
    )
    .replace(
      /(^|[^A-Za-z0-9])eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?![A-Za-z0-9_=-])/g,
      '$1[JWT_REDACTED]'
    )
    .replace(
      /(^|[^A-Za-z0-9])eyJ[A-Za-z0-9_+/\-]{24,}={0,2}(?![A-Za-z0-9_+/=-])/g,
      '$1[TOKEN_REDACTED]'
    )
    .replace(/(^|[^A-Za-z0-9])cdk_[A-Za-z0-9_-]{8,}/g, '$1cdk_[REDACTED]');
}
