# Codock Deep Audit — Round 45 (2026-12-25)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `ee6d65f1bad1da43d3c3119d8a461f276ed5d25d` (PR #186 / Round 44 squash merge)
- **Audit Branch**: `feat/codock-round45-audit`
- **Scope**: 10-track deep security/correctness/resilience audit (`CDK-R45-01..11`), including **실기 17차 관찰 2건** (`flutter-logic-codegen` bare optional call `fn?.()` / `obj.fn?.()` 및 `writeBufferAtomic` / `writeFileAtomic*` `EEXIST` cleanup 전수 수정)

---

## 1. Round 44 Re-Verification Summary

| Round 44 ID | Status | Notes |
|---|---|---|
| `CDK-R44-01..10` | Preserved & Hardened | All 831 baseline tests pass; additional bypasses and edge cases closed in Round 45 (`CDK-R45-01..10`). |
| `CDK-R44-11` (`CDK-R37-03` & Fixtures) | Preserved | `src/utils/googleDriveSync.ts` untouched (`git diff` empty); both public `.flutter.BDM` fixtures match exact SHA-256. |

---

## 2. Round 45 Findings & Fixes (`CDK-R45-01..11`)

### `CDK-R45-01` (P1) — `sdk/asset-utils.ts` SVG/CSS/Data-URI Sanitizer Hardening
- **Finding**: Residual SVG active element/attribute, external reference, and CSS/entity obfuscation edge cases in `isSafeAssetDataUri` and `resolveAssetSrc`.
- **Fix**: Strengthened SVG XML/CSS inspection and scheme normalization in `sdk/asset-utils.ts` while preserving valid raster and safe classroom SVG data URIs.

### `CDK-R45-02` (P1) — `sdk/bdm-manifest.ts` & `sdk/dual-runtime-guard.ts` Privilege & Dual-Runtime Bypass Hardening
- **Finding**: Additional dynamic/bracket/parenthesized receiver bypass patterns in permission inference and dual-runtime compliance detection; `SDK_RECEIVER` regex had to avoid capturing leading whitespace.
- **Fix**: Tightened `sdk/bdm-manifest.ts` privilege detection and `sdk/dual-runtime-guard.ts` `SDK_RECEIVER` matching so parenthesized/global receivers are accurately detected without span drift.

### `CDK-R45-03` (P1) — `electron/securityGuards.ts` & `electron/main.ts` CSP / URL / Path Hardening
- **Finding**: Edge cases in HTML5 CSP meta injection masking, Windows path/System32 validation, and `shell.openExternal` URL canonicalization.
- **Fix**: Hardened `injectCspMetaSafe` and path/URL guards in `electron/securityGuards.ts`; canonicalized `url = new URL(url).href` in `electron/main.ts` `setWindowOpenHandler` prior to `shell.openExternal`.

### `CDK-R45-04` (P1, 실기 17차 관찰 #2 반영) — `flag: 'wx'` `EEXIST` Cleanup 전수 수정 & Exporter Safety
- **Finding (실기 17차 관찰 #2)**: `flag: 'wx'`로 임시 파일을 생성할 때 이미 동일 경로의 `tmpPath`가 존재해 `EEXIST`로 실패하면, `catch` 블록이 기존 `tmpPath`까지 `fs.unlinkSync(tmpPath)`로 삭제하는 결함이 `electron/mcp/mcpServer.ts`의 `writeFileAtomicSync` 등에 잔존. 또한 `scripts/pack-self-bdm.mjs`가 비암호학적 `Math.random()` 접미사를 사용하고, Windows 예약 장치명(`clock$`, 위첨자 숫자 등) 검사가 보강 필요.
- **Fix**:
  - `electron/exporters/exportSafety.ts` (`writeBufferAtomic`): `createdTmp` 플래그와 `errCode !== 'EEXIST'` 가드로 `EEXIST` 시 기존 파일 삭제 원천 차단 + 실 런타임 충돌 회귀 테스트 추가.
  - `electron/mcp/mcpServer.ts` (`writeFileAtomicSync`): `let createdTmp = false` 및 `errCode !== 'EEXIST'` 조건 추가, CSPRNG 접미사 6바이트로 확장.
  - `scripts/pack-self-bdm.mjs` (`writeBufferAtomic`): `crypto.randomBytes(6).toString('hex')` 전환 및 `createdTmp` + `code !== 'EEXIST'` 가드 적용.
  - `electron/exporters/electronExporter.ts` (`writeFileAtomic`, `safePath`, `extractZipFileToDir`): `createdTmp` 기반 `EEXIST`-safe 정리 확인 및 확장 Windows 예약어 차단 유지.

### `CDK-R45-05` (P2) — `sdk/web-bdm-browser.ts`, `electron/exporters/webBdmExporter.ts`, `electron/exporters/flutterBdmExporter.ts`, `sdk/flutter-pubspec.ts`
- **Finding**: Shell double-quoted sanitization missed additional metacharacters/smart quotes; `webBdmExporter` staging cleanup did not track `createdStagingDir` or symlink-safe rollback checks; `flutterBdmExporter` lacked `outDir` symlink check and used prefix-based `LC_*` env allowlist; `flutter-pubspec` lacked 64-char package name bound and full C1 control escaping.
- **Fix**: Hardened `sanitizeShellDoubleQuoted`, added `createdStagingDir` + `pathPresentNoFollow` rollback reporting in `webBdmExporter.ts`, added `fs.lstatSync(outDir).isSymbolicLink()` + explicit `SAFE_LC_ENV_KEYS` in `flutterBdmExporter.ts`, and bounded `sanitizeDartPackageName` to 64 chars with `[\x7f\u0080-\u009f]` YAML escaping in `sdk/flutter-pubspec.ts`.

### `CDK-R45-06` (P1) — `electron/cli/antigravityBridge.ts`, `electron/mcp/tunnelManager.ts`, `electron/mcp/mcpServer.ts`, `sdk/codock-cli.mjs`
- **Finding**: Additional dangerous interpreter/proxy/TLS env vars (`NODE_TLS_REJECT_UNAUTHORIZED`, `JAVA_TOOL_OPTIONS`, `BASH_FUNC_*`, `HTTP_PROXY`, etc.) in `antigravityBridge.ts`; mixed stdout/stderr rolling buffer and symlink binary acceptance in `tunnelManager.ts`; empty `--platforms` and non-strict numeric `--port` parsing in `sdk/codock-cli.mjs`.
- **Fix**: Expanded env blocklist in `antigravityBridge.ts`, separated `rollingStdout`/`rollingStderr` + added `isRegularFileNoSymlink` in `tunnelManager.ts`, and enforced non-empty `platforms` + `/^\d+$/` port check in `sdk/codock-cli.mjs`.

### `CDK-R45-07` (P2) — `sdk/ir-core.ts`, `sdk/codock-sdk.ts`, `sdk/project-resilience.ts`
- **Finding**: CSS comment-obfuscated function/scheme bypasses (`cross-fade`, `element`, `paint`, `behavior`, `-moz-binding`) in `ir-core.ts`; missing `cleanModId.length > 63` / prototype key checks in `codock-sdk.ts` and `ir-core.ts`; unbounded aggregate node budget across fields in `project-resilience.ts`.
- **Fix**: Stripped CSS comments before checking blocked CSS functions/schemes, enforced 63-char & banned-key validation on `sysApi`/`tbp`, and added `MAX_TOTAL_SANITIZE_NODES = 100_000` global budget in `project-resilience.ts`.

### `CDK-R45-08` (P1, 실기 17차 관찰 #1 반영) — `sdk/flutter-logic-codegen.ts` Bare Optional Call & `sdk/ts-transpiler-browser.ts` Cache Cap
- **Finding (실기 17차 관찰 #1)**: `fn?.()` 및 `obj.fn?.()` 호출이 R42 이후 `_o.()`로 출력되어 유효한 Dart 구문이 아니었음 (`obj?.fn()`, `a?.[i]`는 정상). 또한 `ts-transpiler-browser.ts` LRU 캐시에 단일 초대형 엔트리 상한이 없었음.
- **Fix**:
  - `sdk/flutter-logic-codegen.ts`: 멤버 optional call(`obj.fn?.(...)`, `obj?.fn?.(...)`)을 `((dynamic _fn) => _fn == null ? null : _fn(...))(obj.fn)`으로, bare optional call(`fn?.(...)`, `a?.[0]?.()`, `getFn()?.(...)`)을 `((dynamic _o) => _o == null ? null : _o(...))(fn)`으로 변환하도록 수정하여 `_o.()` 출력 완전 제거.
  - `sdk/ts-transpiler-browser.ts`: `MAX_TRANSPILE_CACHE_ENTRY_CHARS = 256 * 1024` 추가하여 초대형 입력의 캐시 점유 방지.

### `CDK-R45-09` (P2) — `src/App.tsx`, `src/logic/BlocklyWorkspace.tsx`, `src/panels/McpPanel.tsx`
- **Finding**: Sandboxed `localStorage` `SecurityError` paths and `StorageEvent` `e.key === null` (`localStorage.clear()`) handling in `App.tsx`; UTF-16 code unit vs UTF-8 byte length check for `MAX_BLOCKS_XML_BYTES` in `BlocklyWorkspace.tsx`; unprintable object coercion in `McpPanel.tsx` `onLog`.
- **Fix**: Guarded `clearLocalDraftStorage` against `SecurityError` and handled `e.key === null` auth reset in `App.tsx`; switched `BlocklyWorkspace.tsx` size checks to `new TextEncoder().encode(...).length`; wrapped `McpPanel.tsx` log stringification in `try/catch` with `'[unprintable log]'` fallback.

### `CDK-R45-10` (P1) — `.github/workflows/build.yml` CI Supply-Chain & Injection Hardening
- **Finding**: `cloudflared` download and SHA-256 lookup performed two separate `releases/latest` fetches (TOCTOU + fail-open when digest empty); matrix expressions interpolated directly in `run:`; predictable `/tmp/cf.tgz` on macOS; loose `release_tag` regex; unpinned `firebase-tools` with `--token` on argv.
- **Fix**: Atomic single-fetch `download_and_verify()` with fail-closed SHA-256 verification and download URL allowlist; bound `CF_TARGET` and `NPM_SCRIPT` via `env:`; used `mktemp` + `trap 'rm -f "$tmp"' EXIT` on macOS; tightened SemVer `release_tag` regex; pinned `firebase-tools@13.31.1` using env `FIREBASE_TOKEN` without `--token` argv exposure.

### `CDK-R45-11` (Preservation) — `CDK-R37-03` & Public Fixture Integrity
- `git diff src/utils/googleDriveSync.ts`: **Empty** (unmodified).
- Public `.flutter.BDM` fixtures SHA-256 verified identical:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`

---

## 3. Verification Results

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: **PASS**
- `npm test`: **842 / 842 PASS** (`144` suites, `0` failures — baseline `831` + `11` new Round 45 regression tests in `tests/codock-round45-audit.test.mjs`)
- `git diff src/utils/googleDriveSync.ts`: **Empty**
- Fixture SHA-256: **Match**
