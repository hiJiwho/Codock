# Codock Deep Audit — Round 45 (2026-12-25)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `ee6d65f1bad1da43d3c3119d8a461f276ed5d25d` (PR #186 / Round 44 squash merge)
- **Audit Branch**: `feat/codock-round45-audit`
- **Scope**: 10-track deep security/correctness/resilience audit (`CDK-R45-01..11`), **실기 17차 관찰 2건** (`CDK-R45-04`, `CDK-R45-08`), **사용자 UX·다운로드·팝업 전용 로그인 요청 6건** (`CDK-R45-12..17`), 및 Windows-x64 CRLF CI 회귀 수정

---

## 1. Round 44 Re-Verification Summary

| Round 44 ID | Status | Notes |
|---|---|---|
| `CDK-R44-01..10` | Preserved & Hardened | All 831 baseline tests pass; additional bypasses and edge cases closed in Round 45 (`CDK-R45-01..10`). |
| `CDK-R44-11` (`CDK-R37-03` & Fixtures) | Preserved | `CDK-R37-03` OAuth state transition compatibility (`console.warn` + continue when broker omits `state`) preserved verbatim in `src/utils/googleDriveSync.ts` while removing the popup-blocked page-redirect fallback per `CDK-R45-17`; both public `.flutter.BDM` fixtures match exact SHA-256. |

---

## 2. Round 45 Findings & Fixes (`CDK-R45-01..17`)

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
- `CDK-R37-03` (`consumeAndVerifyOAuthState` 및 팝업 state 미에코 시 `console.warn` 후 계속 진행하는 과도기 하위호환): 원형 유지 (`src/utils/googleDriveSync.ts`에는 사용자 요청 `CDK-R45-17` 팝업 전용화 변경만 적용).
- Public `.flutter.BDM` fixtures SHA-256 verified identical:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`


### `CDK-R45-12` (UX, 사용자 요청) — 분할 뷰(Split View, ⌘4/Ctrl+4) 기본값을 `UI + 블록 코딩`으로 전환
- **Finding**: 분할 뷰(`mode === 'split'`)가 `CraftCanvas + CodeEditor + 도킹 PreviewPane`으로 고정되어 있어 블록 코딩 중심 사용자가 분할 뷰 진입 시 즉시 UI와 블록을 함께 보지 못했음.
- **Fix**: `src/App.tsx`에 `splitLogicPane` 상태(기본값 `'blocks'`)와 중앙 패널 상단 전환 탭(`블록 코딩` | `TS 코드`, `data-testid="codock-split-logic-tabs"`)을 추가해 분할 뷰 진입 시 `UI + BlocklyWorkspace + 도킹 PreviewPane`가 기본 표시되도록 변경. `handleJumpToCode` 호출 시에는 자동으로 `'code'` 탭으로 전환하며, 3개 분할 패널 모두 `<PanelErrorBoundary>` 보호 유지.
- **CI (Windows-x64 CRLF) Fix**: `src/logic/BlocklyWorkspace.tsx`의 `listener` 본문을 간결화해 Windows CRLF 체크아웃에서도 `tests/blockly-toast-intermediate-change.test.mjs`(2200자 슬라이스) 및 `tests/blockly-undo-button-state.test.mjs`(1600자 슬라이스)를 모두 안정적으로 통과하도록 수정.

### `CDK-R45-13` (UX, 사용자 요청) — 홈 화면 `Flutter 독립 앱` vs `.flutter.BDM` 카드 문구 명확화
- **Finding**: 웹 환경에서 `Flutter 독립 앱` 카드는 활성, `Flutter 보독 모듈 (.flutter.BDM)` 카드만 비활성이라 사용자가 두 카드의 차이를 혼동함.
- **Fix**: `src/panels/HomeScreen.tsx`의 `Flutter 독립 앱` 카드 부제·설명을 명확히 다듬고, 웹 환경에서 안내 힌트(`웹에선 Dart 소스 내보내기 · 데스크톱에서 빌드`, `data-testid="codock-home-branch-flutter-app-web-hint"`)를 표시. `Flutter 보독 모듈` 비활성 CTA도 웹 환경에서는 `데스크톱 앱 전용 (.flutter.BDM)`으로 구분 표시.

### `CDK-R45-14` (UX, 실기 16·17차 OBS) — `ExportModal` `Escape` 키 닫기 보장
- **Finding**: `ExportModal`에서 포커스 위치에 따라 `Escape` 키로 모달이 닫히지 않는 현상이 실기 16·17차에서 관찰됨.
- **Fix**: `src/panels/ExportModal.tsx`에서 기존 `useModalA11y(dialogRef, onClose)`를 유지하면서, IME 조합 중(`isComposing || keyCode === 229`)을 제외한 capture-phase `window` `Escape` keydown 리스너와 `.modal-card` `onKeyDown` 방어 핸들러를 추가. 닫기 버튼에 `title="닫기 (Esc)"` 및 `data-testid="codock-export-modal-close"` 부여.

### `CDK-R45-15` (UX Polish) — 분할 뷰 툴팁 및 커맨드 팔레트 문구 정합성
- **Fix**: `src/App.tsx`의 상단 탭·사이드 액티비티 바 툴팁과 커맨드 팔레트 항목을 `UI + 블록 코딩 + 도킹 프리뷰 분할 뷰`로 통일.

### `CDK-R45-16` (UX, 사용자 요청) — 홈 화면 하단 Codock 데스크톱 다운로드 & 웹 에디터 섹션 추가
- **Fix**: `src/panels/HomeScreen.tsx` 하단에 반응형 3열 다운로드 섹션(`data-testid="codock-home-download-section"`)을 추가:
  - **Windows (`.exe`)**: `https://github.com/hiJiwho/Codock/releases/latest`
  - **Linux (`.AppImage` / `.deb`)**: `https://github.com/hiJiwho/Codock/releases/latest`
  - **웹 에디터 바로가기**: `https://edit.codock.753210.xyz/`
  - 모든 외부 링크에 `target="_blank" rel="noopener noreferrer"` 적용 (라이브 배포·DNS 변경 없음).

### `CDK-R45-17` (UX/Security, 사용자 요청) — Google 로그인 팝업 전용 유지 (리다이렉트 폴백 제거)
- **Finding**: `src/utils/googleDriveSync.ts`의 `startGoogleOAuthLogin`이 팝업 차단(`!popup`) 시 `window.location.href = loginUrl`로 메인 페이지를 리다이렉트하여 사용자가 입력 중이던 작업/가입 정보가 유실됨.
- **Fix**: `window.location.href = loginUrl` 리다이렉트 폴백을 제거하고, 팝업 차단 시 `clearPersistedOAuthState()` 후 명확한 안내 오류(`브라우저에서 Google 로그인 팝업이 차단되었습니다. 주소창의 팝업 차단을 해제한 뒤 다시 로그인해 주세요. (입력 중인 작업은 유지됩니다)`)로 reject하여 `App.tsx` 토스트로 안내. `CDK-R37-03` 하위호환(`state` 미에코 시 `console.warn` 후 계속)은 그대로 유지.

---

## 3. Verification Results

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: **PASS**
- `npm test`: **846 / 846 PASS** (`144` suites, `0` failures — baseline `831` + `15` new Round 45 regression tests in `tests/codock-round45-audit.test.mjs`)
- `CDK-R37-03` OAuth state transition compatibility: **Preserved** (`state` 미에코 시 `console.warn` 후 계속)
- Fixture SHA-256: **Match**
---

## 4. R46 Architecture Backlog — Codock 완전 독립 & Bodock SDK 익스텐션화

> 사용자 방향: *"코독을 아예 별도 프로젝트로 떼고 싶다. 별개 앱이지만 보독 SDK를 VS Code 익스텐션처럼 추가적으로 불러오는 느낌"*
> (이번 R45에서는 대규모 리팩터링 없이 결합 지점·분리 경계·위젯 지원 현황만 기록하며, 이후 설계에서 Codock 코어 ↔ Bodock SDK 강결합을 늘리지 않도록 기준선으로 삼습니다.)

### 4.1 현재 Codock 코어 ↔ Bodock SDK 결합 지점 (코드 기준)
1. **매니페스트 · 스토어 정책**: `sdk/bdm-manifest.ts` (`.web.BDM`/`.flutter.BDM` 매니페스트 스키마, 권한 추론, Bo-dock Store PR 검증·자체 제출 차단), `sdk/conversion-rules.ts` (`bodock-web` / `bodock-flutter` / `electron-app` 2×2 분기 규칙).
2. **듀얼 런타임 가드**: `sdk/dual-runtime-guard.ts` (`BodockSDK` 호스트 전용 API인 `school`/`neis`/`timetable`/`cloud`/`tbp`/`sysApi`/`widget`/`module.open` 분기 정적 검사).
3. **웹 IR · 런타임 심 · 블록 · Monaco 타입**: `sdk/ir-core.ts`, `sdk/codock-sdk.ts`, `src/logic/codockBlocks.ts` (`codock_bodock_*` / `codock_neis_*` 블록 정의), `src/editor/codockMonacoTypes.ts` (`BodockSDK` / `codock.neis` / `codock.sysApi` 타입 선언).
4. **Flutter 코드젠**: `sdk/flutter-logic-codegen.ts` (`_bodockSync` / `_bodockIpcCall` 브리지 호출, `codock.neis`/`sysApi`/`kv`/`toast` Dart 변환).
5. **패키징 · 익스포터**: `electron/exporters/webBdmExporter.ts`, `electron/exporters/flutterBdmExporter.ts`, `sdk/web-bdm-browser.ts`, `src/panels/ExportModal.tsx` (Store PR 번들, `.web.BDM` / `.flutter.BDM` 타깃).
6. **인증 · 타이틀바 · 프리셋**: `src/utils/googleDriveSync.ts` (`login.bodock.753210.xyz` OAuth 브로커), `sdk/titlebar-spec.ts` (Bo-dock 임베드 시 타이틀바 자동 숨김), `src/panels/HomeScreen.tsx` & `sdk/starter-templates.ts` (교실/Bo-dock 특화 프리셋).

### 4.2 선택형 익스텐션 경계(VS Code Extension 스타일) 분리 제안
- **Core (`codock-core`)**: UI 캔버스(Craft.js), 범용 Blockly/Monaco 에디터, 범용 웹/Electron/Flutter 독립 앱 코드젠 및 로컬/클라우드 프로젝트 저장소.
- **Extension Manifest & Registry (`CodockExtension`)**:
  1. `targets` / `exporters`: `.web.BDM`, `.flutter.BDM`, Store PR 번들러를 코어 하드코딩 대신 플러그인 타깃 레지스트리로 등록.
  2. `blocks` / `toolbox`: `codock_bodock_*`, `codock_neis_*` 블록 및 툴박스 카테고리를 익스텐션 기여(contribution)로 주입.
  3. `runtimeShims` & `typeDefs`: `BodockSDK` 웹 심(`ir-core`), Flutter 브리지 코드젠 훅(`flutter-logic-codegen`), Monaco `.d.ts`를 익스텐션 프로바이더로 분리.
  4. `validators`: `bdm-manifest` 및 `dual-runtime-guard` 정적 검사를 익스텐션 사전 빌드 훅(`beforeExport`)으로 연결.
  5. `authProvider` / `templates`: OAuth 브로커 URL 및 Bo-dock 전용 스타터 프리셋을 익스텐션 설정으로 주입.

### 4.3 `.BDM` 위젯(크기 / 미니 뷰 엔트리) 설정·미리보기 현재 지원 현황
- **위젯 활성화 · 크기(Span) 설정**: **지원됨** — `src/panels/ProjectSettingsModal.tsx`에서 `widgetEnabled` 토글과 `defaultSpanX` × `defaultSpanY` 그리드 크기 설정 및 시각적 그리드 배치를 지원하며, `sdk/bdm-manifest.ts`가 `hasWidget`, `widget.entry`(`widget.html` / `widget_ir.json`), `widget.defaultSpan`을 생성·검증.
- **미니 뷰 UI 편집 · 내보내기**: **지원됨** — `src/builder/CraftCanvas.tsx`에서 `main` ↔ `widget` 서피스 전환으로 별도 위젯 UI 트리(`widgetUiJson`)를 편집하고, `.web.BDM`(`widget.html`) 및 `.flutter.BDM`(`widget_ir.json` + `buildWidget()`)으로 내보내기 가능.
- **실행 미리보기 (`src/panels/PreviewPane.tsx`)**: **미지원(부분 지원)** — 현재 `PreviewPane.tsx`는 메인 앱(`uiJson`) 기준 `desktop / tablet / mobile` 뷰포트 프리셋만 제공하며, 위젯 미니 뷰(`widget.html` / `defaultSpanX×defaultSpanY` 타일 비율) 전용 실행 미리보기 전환은 미구현 → R46 UX/익스텐션 백로그에 포함.
### 4.4 사용자 확정 R46 설계 백로그 (코드 범위 확장 없음)
1. **새 프로젝트 타깃 분기 단순화**: `JS/TS` (`Node.js 사용` 토글 ON = Electron 전용으로 웹/모듈 잠금, OFF = 웹·모듈·Electron 가능) / `Flutter` (내보내기 단계에서만 `모듈(.BDM/소스)` vs `앱 빌드` 분기).
2. **웹 코독 ↔ AI 리눅스 터미널 MCP 연결 설계**: `Cloudflare Worker + Durable Object` 기반 1회용 세션 중계(Relay) + 만료 토큰 + diff 확인/자동 반영 + 1줄 연결 커맨드(`read_file` / `patch_file` / `run_test`).
