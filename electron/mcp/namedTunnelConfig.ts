/**
 * Cloudflare Named Tunnel Advanced Config Schema & Validation Guard (Feature G)
 *
 * Re-exports the shared pure ES2022 implementation from sdk/named-tunnel-config.ts
 * so both Electron main/tunnelManager and the React renderer use identical guards.
 * Intentionally does NOT spawn cloudflared, alter CLI flags, or store secrets.
 */

export {
  NAMED_TUNNEL_MIN_TOKEN_LEN,
  NAMED_TUNNEL_MAX_TOKEN_LEN,
  NAMED_TUNNEL_MAX_HOSTNAME_LEN,
  validateNamedTunnelHostname,
  validateNamedTunnelToken,
  maskNamedTunnelToken,
  redactNamedTunnelTokenInText,
  redactNamedTunnelConfig,
  validateNamedTunnelConfig,
} from '../../sdk/named-tunnel-config';

export type {
  NamedTunnelConfigInput,
  ValidatedNamedTunnelConfig,
  RedactedNamedTunnelConfig,
  NamedTunnelHostnameResult,
  NamedTunnelTokenResult,
  NamedTunnelValidationResult,
} from '../../sdk/named-tunnel-config';
