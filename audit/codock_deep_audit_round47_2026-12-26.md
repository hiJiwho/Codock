# Codock Deep Audit — Round 47 (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `db89d5e114d5b7fd19877a6911c4f5430b55f7f5` (`main` after PR #188 R46 squash merge)
- **Branch**: `feat/codock-round47-deep-audit`
- **Scope**:
  1. 10-parallel deep security & stability audit of R46 deliverables (`CDK-R47-01..09`)
  2. Next-stage safe features:
     - **Feature F**: Guest-mode WebRTC P2P MCP signaling codec & validator (`sdk/p2p-mcp-protocol.ts` + `docs/mcp_connection_matrix.md`)
     - **Feature G**: Cloudflare Named Tunnel config validation & token redaction (`electron/mcp/namedTunnelConfig.ts` + re-exports in `electron/mcp/tunnelManager.ts`)
     - **Feature H**: Web bundle diet (lazy-splitting heavy panels/transpiler & removing `vendor-craft` from initial HTML preload)

---

## 1. Deep Audit Findings & Fixes (`CDK-R47-01` ~ `CDK-R47-09`)

| ID | Severity | Area | Finding & Remediation |
| :--- | :---: | :--- | :--- |
| **CDK-R47-01** | P1 | `sdk/codock-sdk-extension.ts` | **GitHub SDK URL normalization hardening**: Rejected credentialed URLs (`user:pass@`), explicit ports, percent-encoded traversal (`%2e%2e`), non-`.json` raw paths, query/fragment smuggling, and URLs exceeding `MAX_SDK_URL_LENGTH` (512). |
| **CDK-R47-02** | P1 | `sdk/codock-sdk-extension.ts` | **SDK fetch transport hardening**: Enforced `redirect: 'error'` (blocks 3xx open-redirect SSRF), strict JSON/text `Content-Type` allowlist (rejects `text/html`), raw-text `"__proto__"` key detection before `JSON.parse`, streaming byte cap (`128 KiB`), and `SDK_FETCH_TIMEOUT_MS` (10s) timeout guard. |
| **CDK-R47-03** | P1 | `sdk/codock-sdk-extension.ts`, `src/logic/codockBlocks.ts` | **`codeTemplate` injection, persistence caps & AI prompt fencing**: Added comment-stripping before security scan, blocked `globalThis`/`import.meta`/Unicode escape obfuscation, enforced `MAX_TOTAL_SDK_EXTENSIONS_BYTES` (256 KiB) and `MAX_TOTAL_DYNAMIC_BLOCKS` (128) with cross-extension block/URL deduplication, fenced AI summaries with `[UNTRUSTED_SDK_DATA_START ... END]` and stripped backticks, and hardened `codockBlocks.ts` via `escapeJsStringLiteral` and `ext_<id>_` prefix enforcement. |
| **CDK-R47-04** | P1 | `sdk/conversion-rules.ts`, `sdk/web-bdm-browser.ts`, `electron/exporters/*`, `electron/mcp/mcpServer.ts`, `electron/main.ts`, `src/panels/*`, `src/App.tsx` | **End-to-end `useNodeJs` gating**: Propagated `meta.useNodeJs` consistently across conversion rules, browser/desktop exporters, MCP export tools, IPC handlers, `HomeScreen`, `ExportModal`, `ProjectSettingsModal`, and `App.tsx` so JS/TS projects with `useNodeJs: true` are strictly restricted to Electron standalone while Flutter targets remain unaffected. |
| **CDK-R47-05** | P2 | `src/utils/useModalA11y.ts`, `src/App.tsx` | **`CDK-R46-10` Escape & modal stack follow-up**: Pruned disconnected modal nodes (`isConnected`) from the active modal stack, dismissed competing overlays when opening ExportModal/shortcuts, added IME composition guards on `Ctrl+S`, and unified `isEscapeKey` handling in Command Palette. |
| **CDK-R47-06** | P2 | `src/logic/BlocklyWorkspace.tsx`, `src/App.tsx` | **`tsDivergenceGuard` false-positive confirm elimination**: Synced `lastEmittedXmlRef` cleanly on workspace load and seeded `lastBlockGeneratedTsRef` on `blocks`/`ai` project creation so opening Split View (which defaults to Blockly) on fresh/template projects no longer triggers spurious `window.confirm` dialogs. |
| **CDK-R47-07** | P1 | `sdk/bdm-manifest.ts` | **BDM manifest `sdkExtensions` provenance & Store PR review**: Validated `sdkExtensions` array caps, prototype keys, reserved ID prefixes, duplicate IDs, and GitHub HTTPS provenance URLs in both `buildBdmManifest` and `validateBdmManifest`; elevated Tier-3 manifests declaring third-party `sdkExtensions` to `needs-maintainer-review` in `validateForStorePr`. |
| **CDK-R47-08** | P2 | `sdk/project-resilience.ts`, `electron/securityGuards.ts`, `electron/mcp/tunnelManager.ts` | **Resilience & OS boundary hardening**: Failed closed on non-boolean `useNodeJs` in `migrateAndSanitizeProject`, preserved Korean `\uXXXX` escapes in Craft JSON sanitization, blocked Windows NT object-manager prefixes (`\??\`, `/??/`) in `securityGuards.ts`, and hardened process-tree teardown in `tunnelManager.ts`. |
| **CDK-R47-09** | P2 | `src/builder/CraftCanvas.tsx`, `src/panels/PreviewPane.tsx` | **Editor & preview hardening**: Enforced UTF-8 byte-length cap (`TextEncoder`) alongside string length in `CraftCanvas.tsx` and used `Object.prototype.hasOwnProperty.call` for node lookups; added widget preview viewport reset on project switch and message rate-limiting in `PreviewPane.tsx`. |

---

## 2. Next-Stage Safe Features (Features F, G, H)

### Feature F — Guest-Mode WebRTC P2P MCP Signaling Codec (`sdk/p2p-mcp-protocol.ts`)
- Pure ES2022 deterministic signaling code encoder/decoder and payload validator (`codock-p2p:v1:<base64url>`).
- Enforces strict size limits (`P2P_MAX_CODE_BYTES = 16 KiB`, `P2P_MAX_PAYLOAD_JSON_BYTES = 12 KiB`, `P2P_MAX_SDP_BYTES = 8 KiB`), ICE candidate count/length caps (`32` / `512` chars), SDP structural checks (`v=0`, `o=`, `s=`, `t=`, `m=`, `ice-ufrag`, `ice-pwd`, `fingerprint`, `a=setup` role rules), TTL bounds (`10s`..`30m`) + clock-skew guard (`60s`), canonical HTTPS/loopback origin allowlist, and raw prototype-key blocking.
- Zero runtime `RTCPeerConnection` instantiation or network calls; documented in `docs/mcp_connection_matrix.md`.

### Feature G — Cloudflare Named Tunnel Config Validation (`electron/mcp/namedTunnelConfig.ts`)
- Pure config validator & secret-redaction helper (`validateNamedTunnelHostname`, `validateNamedTunnelToken`, `validateNamedTunnelConfig`, `maskNamedTunnelToken`, `redactNamedTunnelTokenInText`, `redactNamedTunnelConfig`), re-exported from `electron/mcp/tunnelManager.ts`.
- Rejects wildcards (`*.example.com`), IP literals (`127.0.0.1`, `[::1]`), `localhost`, ephemeral `*.trycloudflare.com` hosts, ports/paths, and malformed/whitespace tokens.
- Existing `cloudflared` spawn/args/login paths remain completely untouched.

### Feature H — Web Bundle Diet (`npm run build:web` `dist/assets`)
- Extracted `STARTER_UI_JSON` (`src/builder/starterUiJson.ts`) and onboarding storage helpers (`src/panels/onboardingStorage.ts`) to break static entry-chunk retention of `CraftCanvas`/`vendor-craft` and `OnboardingOverlay`.
- Lazy-loaded `PreviewPane`, `ProjectSettingsModal`, `AssetStudioPanel`, `McpPanel`, `AntigravityPanel`, and `OnboardingOverlay` behind `<Suspense fallback={null}>`, and dynamically imported `./utils/liveTranspiler` in `handleRunPopup`.

| Asset (`dist/`) | Before (Raw / Gzip) | After (Raw / Gzip) | Delta |
| :--- | :---: | :---: | :---: |
| `dist/index.html` | `1.01 kB` / `0.54 kB` | `0.93 kB` / `0.52 kB` | Dropped `vendor-craft` modulepreload |
| Main entry `index-*.js` | `480.08 kB` / `132.62 kB` | `277.46 kB` / `76.05 kB` | **-202.62 kB (-42.2%) raw / -56.57 kB (-42.7%) gzip** |
| `vendor-craft-*.js` | `92.08 kB` / `29.56 kB` (preloaded) | `92.08 kB` / `29.56 kB` (lazy) | Deferred until Studio CraftCanvas opens |
| Newly split lazy chunks | — | `ir-core` (`128.25 kB`), `PreviewPane` (`14.81 kB`), `AssetStudioPanel` (`13.44 kB`), `ProjectSettingsModal` (`9.72 kB`), `McpPanel` (`7.46 kB`), `OnboardingOverlay` (`7.23 kB`), `AntigravityPanel` (`7.20 kB`), `liveTranspiler` (`2.08 kB`) | Loaded strictly on demand |

---

## 3. Verification & Immutable Invariants

- **`npm run typecheck`**: PASS (0 errors)
- **`npm run build:electron`**: PASS
- **`npm run build:web`**: PASS (verified with `NODE_OPTIONS=--max-old-space-size=4096`; `dist/index.html` verified free of `vendor-craft` modulepreload)
- **`npm test`**: **873 / 873 PASS** (baseline 862 + 11 new Round 47 tests in `tests/codock-round47-deep-audit.test.mjs`, 0 regressions)
- **Headless Chromium Note**: Local sandbox VM Chromium blocks loopback navigation via managed URL policy; modal Escape stack, `ExportModal` integration, and lazy chunk splits are covered by unit/integration tests and Vite production build verification.
- **`CDK-R37-03` Preservation**: `src/utils/googleDriveSync.ts` OAuth state transition warning fallback preserved verbatim.
- **Immutable `.flutter.BDM` Fixture SHA-256**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
