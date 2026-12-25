# Codock Deep Audit & Architecture — Round 46 (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `027075d98dcfc098db7b3eea53bebec9e2c0e5d1` (`main` after PR #187 / R45 squash merge)
- **Branch**: `feat/codock-round46-architecture`
- **Scope**: 10-track parallel architecture verification & post-R45 security/regression audit (`CDK-R46-01` .. `CDK-R46-10`)
  - 3-Mode Independence (Vibe Coding AI / Block Coding Only / Direct Code Only)
  - New Project Target Branching (JS/TS `Node.js 사용` Electron-only toggle & Flutter export-stage branching + backward compatibility)
  - Scratch-style Declarative `+ 확장(SDK) 추가` (`codock-sdk.json` GitHub URL import, NO store/marketplace UI) + `docs/codock_sdk_guide.md` + `examples/bodock-sdk/codock-sdk.json`
  - MCP Connection Matrix (`docs/mcp_connection_matrix.md`) verified against live code
  - `.BDM` Widget Preview Frame (`defaultSpanX × defaultSpanY` aspect-ratio frame & Bodock host runtime gap documentation)
  - Post-R45 Deep Security & Regression Audit (`CDK-R46-01` .. `CDK-R46-10`)

---

## 1. User-Confirmed Architecture Deliverables

### 1.1 Three-Mode First-Class Independence
- **Audit result**: Core project creation, UI editing (`CraftCanvas`), Block coding (`BlocklyWorkspace`), Direct code editing (`CodeEditor` with Monaco + automatic `<textarea>` fallback), live preview (`PreviewPane`), local/Electron saving, and local/browser export all operate with **zero AI dependency** (no API key, no MCP, no Antigravity CLI required).
- **Gaps resolved**:
  - `src/types/project.ts`: Extended `CodingPreference` to `'blocks' | 'typescript' | 'ai'` (additive, backward-compatible).
  - `src/panels/HomeScreen.tsx`: Added 3-way selector (`블록 코딩` / `직접 코드` / `바이브 코딩(AI)`) with explicit copy clarifying AI-free independent operation; default remains `'blocks'`.
  - `src/App.tsx`: `applyCreateProject` now honors the chosen mode (`typescript` opens directly into `code` mode with AI dock closed; `ai` opens `split` + AI dock; `blocks` opens cleanly and syncs `lastBlockGeneratedTsRef` to avoid a false-positive TS divergence warning on brand-new blocks-only projects). Added Command Palette entry `UI + 직접 코드 + 도킹 프리뷰 분할 뷰`.
  - `src/panels/AntigravityPanel.tsx` & `src/panels/OnboardingOverlay.tsx`: Added clear non-Electron independence note in `AntigravityPanel` and updated onboarding step 2 tip to reflect all 3 independent modes.

### 1.2 New Project Target Branching & Backward Compatibility
- **JS/TS `Node.js 사용` toggle**:
  - Added optional `useNodeJs?: boolean` to `CodockProjectMeta` (`src/types/project.ts`) and `boolKeys` in `sdk/project-resilience.ts` (prevents silent stripping on reload/sync, repairs corrupt non-boolean values).
  - Updated `resolveProjectBranch()` (`src/types/project.ts`), `isNodeJsElectronOnly()`, `canExportTarget()`, `assertExportTargetAllowed()`, and `canConvertProjectKind()` (`sdk/conversion-rules.ts`).
  - **When `useNodeJs === true`**: JS/TS projects lock to `Electron 전용` (`electron-app` / `standalone-app`), disabling Web/Module targets (`web-bdm`, `web-deploy`, Store PR) in `HomeScreen.tsx`, `ProjectSettingsModal.tsx`, `ExportModal.tsx`, `electron/exporters/webBdmExporter.ts`, and `sdk/web-bdm-browser.ts` with clear Korean guidance.
  - **When `useNodeJs === false` (or `undefined` on legacy projects)**: Web, Module (`.web.BDM`), and Electron targets all remain enabled (100% backward-compatible).
- **Flutter target branching**:
  - Code generation remains identical regardless of `useNodeJs`; `useNodeJs` is ignored for `bodock-flutter`. Branching between `모듈(.flutter.BDM / 소스)` and `앱 빌드(*-flutter-app.zip)` occurs strictly at the export stage.
- **Bonus bug fixed**: `ProjectSettingsModal.tsx` now synchronizes `runtimeEngine`, `distributionMode`, `packagingMode`, and `permissionScope` when switching `bodock-web ↔ electron-app`.

### 1.3 Scratch-Style `+ 확장(SDK) 추가` (Declarative GitHub URL Import Only)
- **Strict Scope**: Zero store, marketplace, or community browse UI. Only a Scratch-style `+ 확장(SDK) 추가` button at the bottom of the Blockly toolbox opening a minimal GitHub URL import modal.
- **Implementation**:
  - `sdk/codock-sdk-extension.ts`: Declarative `codock-sdk.json` schema v1 validator, GitHub URL normalizer (`github.com` / `raw.githubusercontent.com` HTTPS-only), byte-capped streaming fetcher (`128 KiB`, `redirect: 'error'`, `credentials: 'omit'`, 10s timeout), recursive prototype-pollution & executable-key blocker, static `codeTemplate` safety scanner, AI context summary builder (`<= 4 KiB`), and non-executable export metadata extractor.
  - `src/logic/codockBlocks.ts` & `src/logic/BlocklyWorkspace.tsx` & `src/styles/blockly-entry.css`: Safe declarative Blockly block registration (`registerDynamicSdkExtension`, `unregisterDynamicSdkExtension`, `syncDynamicSdkExtensions` — zero `eval`/`Function`, built-in block collision protection, dynamic `ws.updateToolbox(...)`) and bottom-left `+ 확장(SDK) 추가` button + modal.
  - `src/panels/AntigravityPanel.tsx` & `sdk/bdm-manifest.ts`: Surfaces loaded extensions in AI prompt context and optional `manifest.sdkExtensions` provenance metadata.
  - Documentation & Sample: `docs/codock_sdk_guide.md` and `examples/bodock-sdk/codock-sdk.json` (ready to publish to `hiJiwho/bodock-sdk`; no new GitHub repo created).

### 1.4 MCP Connection Matrix (`docs/mcp_connection_matrix.md`)
- Verified every connection path directly against `src/panels/McpPanel.tsx`, `electron/mcp/mcpServer.ts`, `electron/mcp/tunnelManager.ts`, `electron/main.ts`, and `electron/preload.ts`.
- Explicitly distinguishes implemented paths (**Desktop Local MCP**, **Desktop `*.trycloudflare.com` Quick Tunnel**, **CLI Standalone MCP**) from architecture/planned paths (**Web WebRTC P2P**, **Desktop WebRTC P2P**, **Advanced Cloudflare Direct Login Named Tunnel**), documenting exact ports, IPC channels, auth tokens, and security boundaries.

### 1.5 `.BDM` Widget Preview Improvement & Host Runtime Gap
- **Implemented (`src/panels/PreviewPane.tsx`, `src/styles/studio.css`)**:
  - Added a safe **`위젯 {spanX}×{spanY}`** viewport toggle (`data-testid="codock-preview-vp-widget"`) in `.preview-viewport-bar`.
  - Wraps the existing opaque-origin `<iframe sandbox="allow-scripts">` (without `allow-same-origin`) in a scaled widget surface container preserving the exact `defaultSpanX / defaultSpanY` grid ratio (`1..6` clamped), paired with a metadata header badge (`위젯 ON/OFF`, grid span, export entry `widget.html` / `index.html` / `buildWidget`, `300s` refresh, and explicit simulation notice).
- **Documented Gap (Requires External Bodock Host Runtime)**:
  - Actual Bodock home dashboard cell pixel sizing, gutter spacing, DPR scaling, and interactive drag/resize snapping (`minSpan*`..`maxSpan*`).
  - Native widget lifecycle & background `refreshSec` scheduler.
  - Live host bridge APIs (`codock.widget.openApp({ moduleId })`, parent `postMessage` host contract, cross-view `storage`/`kv` sync, real NEIS/school OAuth data).
  - Flutter `dart_eval` (`module.evc`) `buildWidget` execution (cannot run inside the web preview iframe).

---

## 2. Post-R45 Deep Security & Regression Findings (`CDK-R46-01` .. `CDK-R46-10`)

### `CDK-R46-01` (Medium-High) — `electron/securityGuards.ts` Win32 Device Namespace & Control-Char Hardening
- **Finding**: `isPathWithinAllowedRoots()` only matched strict backslashes `/^\\\\[?.]\\/` on Windows, allowing forward/mixed-slash device paths (`//?/UNC/server/share`, `\/?/UNC/...`, `\??\UNC\...`) and unapproved UNC paths to reach `resolveExistingRealPath()` before root rejection. `WINDOWS_SHELL_META_RE` and `WINDOWS_CMD_UNSAFE_EXPANSION_RE` also permitted non-CR/LF/NUL ASCII control characters (e.g., `\x1a`).
- **Fix**: Normalized leading slash checks to `/^[\\/]{2}[?.][\\/]/` and `/^\\\?\?[\\/]/`, blocked unapproved UNC paths (`^[\\/]{2}[^\\/]`) before filesystem resolution when no allowed root is UNC, and rejected all ASCII control chars `[\u0000-\u001f\u007f]` in both Windows shell/cmd regexes.

### `CDK-R46-02` (Medium) — `electron/cli/antigravityBridge.ts` System32 `where.exe` & Symlink Guard
- **Finding**: `commandExists()` executed bare `'where'` on Windows instead of `resolveWindowsSystem32Exe('where.exe')`, and `resolveAntigravityBinary()` used `fs.statSync()` without rejecting symlinks.
- **Fix**: Switched Windows lookup to `resolveWindowsSystem32Exe('where.exe')` and guarded `resolveAntigravityBinary()` with `!fs.lstatSync(c).isSymbolicLink() && fs.statSync(c).isFile()`.

### `CDK-R46-03` (Medium) — `electron/main.ts` Download TOCTOU Race, `com0`/`lpt0`, & `will-frame-navigate` Main-Frame Guard
- **Finding**: Concurrent downloads with the same base filename could collide on `savePath` and delete another completed download on cancel; `WINDOWS_RESERVED_PROJECT_ID_RE` missed `com0`/`lpt0`; `will-frame-navigate` allowed `about:blank`/`about:srcdoc` without checking `!details.isMainFrame`.
- **Fix**: Extracted `claimMainDownloadPath()` with `activeMainDownloadPaths` tracking + `existedBefore` guard inside `attachMainDownloadHandler()`, expanded `WINDOWS_RESERVED_PROJECT_ID_RE` to `com[0-9]|lpt[0-9]`, and restricted `about:blank`/`about:srcdoc` early-return to `!details.isMainFrame`.

### `CDK-R46-04` (Medium) — `electron/mcp/tunnelManager.ts` Minimal `env` Allowlist & Async Process-Tree Stop
- **Finding**: `spawn()` for `cloudflared` inherited the full parent `process.env` (risking proxy/preload/secret exposure), and synchronous `stop()` did not wait for child exit before Electron/CLI shutdown.
- **Fix**: Constructed a minimal platform-specific `safeTunnelEnv` allowlist for both `spawn()` branches and added `stopAsync(onLog?, timeoutMs?)` awaited by `CodockMcpServer.stopInternal()`.

### `CDK-R46-05` (Low-Medium) — `electron/mcp/mcpServer.ts` & `src/panels/McpPanel.tsx` Canonical CORS Origin, Log Sanitization & Token Mask Reset
- **Finding**: `resolveAllowedCorsOrigin` accepted non-canonical `Origin` strings (credentials/path/query/fragment or non-HTTP schemes); `rpc.method` was logged without control-char stripping; `McpPanel` `showToken` state persisted if server stopped/rotated externally.
- **Fix**: Enforced strict canonical `http:`/`https:` origin validation via `parseCanonicalHttpOrigin()` (preserving exact allowlist-matched header casing for `CDK-R37-09`), sanitized/truncated `rpc.method` in logs, and reset `showToken` via `useEffect` on `[status.running, status.token]`.

### `CDK-R46-06` (Medium) — `electron/exporters/electronExporter.ts` Symlink Guards on `outDir` & `targetDir`
- **Finding**: `exportElectronApp` lacked `lstatSync` symlink checks on `outDir` and `targetDir` before writing output artifacts (while `electron/exporters/exportSafety.ts` Round 45 atomic write & ZIP guards remained verified intact).
- **Fix**: Added `lstatSync` symlink rejection on `outDir` and `targetDir` in `electron/exporters/electronExporter.ts`.

### `CDK-R46-07` (Low-Medium) — `electron/exporters/webBdmExporter.ts`, `sdk/web-bdm-browser.ts`, & `sdk/bdm-manifest.ts`
- **Finding**: Server-side and browser BDM exporters did not enforce `useNodeJs` Electron-only gating; `buildWebDeployBundleFiles` emitted unvalidated `project.meta.id` into `wrangler.toml`; `hasUnsafeRelativeEntryPath` missed `\x01-\x1f`/`\x7f` and failed open after 5 percent-decoding passes.
- **Fix**: Passed `{ useNodeJs }` into all `canExportTarget` calls, rejected empty/control-char `project.meta.id` before emitting `wrangler.toml`, and hardened `hasUnsafeRelativeEntryPath` to reject all ASCII control chars and fail closed if still percent-encoded after 5 passes.

### `CDK-R46-08` (P2) — `src/utils/googleDriveSync.ts` & `src/App.tsx`
- **Finding**: `consumeAndVerifyOAuthState` crashed with `TypeError` if `sessionStorage` contained `"null"`; `App.tsx` `StorageEvent` `e.key === null` (`localStorage.clear()`) omitted `setDriveFiles([])`.
- **Fix**: Guarded `parsed` against `null`/non-object in `consumeAndVerifyOAuthState` (**while preserving `CDK-R37-03` `console.warn` fallback 100% untouched**) and added `setDriveFiles([])` in `App.tsx`.

### `CDK-R46-09` (P3) — `src/builder/CraftCanvas.tsx` & `src/builder/components/index.tsx`
- **Finding**: `collapsedIds[id]` traversed `Object.prototype`; `MAX_CRAFT_UI_JSON_BYTES` checked only UTF-16 `.length` instead of UTF-8 byte length; `toSafeCssBgUrl`/`toSafeImgSrc` relied solely on a scheme blocklist rather than an allowlist.
- **Fix**: Guarded `collapsedIds` with `Object.prototype.hasOwnProperty.call`, added `TextEncoder` UTF-8 byte checks alongside the existing `.length` fast path, and enforced a strict `http:`/`https:`/`data:`/relative URL allowlist after the explicit dangerous-scheme check.

### `CDK-R46-10` (P1, 실기 19차 발견) — `src/App.tsx`, `src/panels/ExportModal.tsx`, & `src/utils/useModalA11y.ts` Real-App `ExportModal` Escape Close Hardening
- **Finding (실기 19차, Chrome 159 / PR #187)**: Standalone `export.html` closed `ExportModal` on `Escape`, but in the full `App` build (`dist`), opening `ExportModal` and sending `Escape` could leave `.modal-backdrop` open (`closed: false`):
  1. `App.tsx` entry points (`Ctrl+E`, Header/Activity Bar Export buttons, Command Palette) called raw `setShowExport(true)` without dismissing competing overlays (`showOnboarding`, `showSettings`, `showShortcutHelp`, `showPalette`). On fresh profiles where `OnboardingOverlay` (`z-index: 1300`, `.modal-backdrop`) remained mounted or when another modal was open, pressing `Escape` closed `ExportModal` while leaving the competing `.modal-backdrop` open in the DOM.
  2. `ExportModal`'s capture `handleEscapeKeyDown` checked `e.defaultPrevented`, allowing non-modal `preventDefault()` listeners to block Escape, and `useModalA11y` did not prune stale disconnected modal refs from `activeModalStack` or accept `Esc`/`code === 'Escape'`/`keyCode === 27` fallback properties.
  3. During `React.lazy` `<Suspense>` mount of `ExportModal`, `App.tsx`'s global capture `keydown` did not close `showExport` on `Escape`.
- **Fix**:
  - `src/App.tsx`: Added `openExportModal()` (dismisses `showPalette`, `showSettings`, `showShortcutHelp`, and `showOnboarding` with `markOnboardingCompleted()` before `setShowExport(true)`) and routed all 4 Export entry points through it; added App-level capture `Escape` close for `showExport` when no higher-priority conflict/overwrite dialog is active.
  - `src/utils/useModalA11y.ts`: Exported `isEscapeKey()` and `isTopActiveModal()`, and added `pruneDisconnectedModals()` so detached/stale refs never block Escape on the visible top modal.
  - `src/panels/ExportModal.tsx`: Replaced `e.defaultPrevented` short-circuit with `isEscapeKey(e)` + `isTopActiveModal(dialogRef)` (preserving IME `isComposing || keyCode === 229` guard) and added `data-testid="codock-export-modal-backdrop"`.
  - Verified in real headless Chrome against `dist/` across 7 scenarios (fresh onboarding-active + Monaco Code mode, Blockly mode, Split mode + iframe, `body.focus()`, synthetic `document.dispatchEvent`, Command Palette, and Settings + `Ctrl+E` — all 7/7 `backdrops: 1 → 0`, `exportOpen: true → false`), plus added App/runtime regression test in `tests/codock-round46-architecture.test.mjs`.

---

## 3. Invariants & Verification

- **Local Verification (100% PASS)**:
  - `npm run typecheck`: **PASS** (0 errors)
  - `npm run build`: **PASS** (Web production bundle + Electron main/preload build)
  - `npm test`: **862 / 862 PASS** (144 suites, 0 failures, 0 skipped — +16 new Round 46 tests in `tests/codock-round46-architecture.test.mjs`)
- **`CDK-R37-03` Preservation**: `src/utils/googleDriveSync.ts` `console.warn` fallback (allowing login when OAuth broker does not echo `state`) verified 100% intact.
- **Public Fixtures SHA-256 Immutability**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- **Windows CRLF Safety**: All new tests in `tests/codock-round46-architecture.test.mjs` use `readLf()` normalization (`\r\n` → `\n`) and platform-safe path handling.
