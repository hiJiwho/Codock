# Codock Studio Round 60 Deep Cross-Audit Report (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@964f5382cff5240f655e3a9f5e364ffb6cf72c3f` (PR #201 / Round 59 squash merge, CI run `51917917092` 3/3 PASS)
- **Working Branch**: `feat/codock-round60-deep-audit`
- **Test Baseline → Target**: `1,087 / 1,087` PASS (155 suites) → **`1,113 / 1,113` PASS** (156 suites, +26 new tests, **1,110+ 달성**, 0 regressions)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 59 교차검증, (2) Build/Packaging/CI, (3) Core Security/ReDoS, (4) Electron/Exporters/Guards/Updater, (5) Network/Tunnel/MCP/P2P, (6) Editor/Canvas, (7) UI A11y/Modals/ErrorBoundary, (8) SDK/Drive Sync/Autosave/Resilience, (9) Tests/Fixtures, (10) Docs/Review Guide.

---

## 1. Round 59 교차검증 (`CDK-R59-01..09`)

| ID | 대상 영역 | R59 수정 유지 여부 | R60 교차검증 발견 및 후속 조치 |
|---|---|---|---|
| `CDK-R59-01` | `pack-self-bdm.mjs`, `build-flutter-local.mjs`, `run-vite-build.mjs`, `build.yml` | 유지됨 | `pack-self-bdm` 번들 정렬 키를 최종 `zipPath`로 통일 및 `blockly/media` 충돌/심볼릭링크 방어(`CDK-R60-01`), `build-flutter-local` 2시간 상한/`isFile()`, `run-vite-build` 따옴표 힙 플래그/Windows 대소문자 `NODE_OPTIONS` 중복 제거, `build.yml` `cloudflared` `mktemp`+`trap` 적용 |
| `CDK-R59-02` | `bdm-manifest.ts`, `asset-utils.ts`, `ir-core.ts` | 유지됨 | `ir-core.ts` `showDialog` 정규식 2차 ReDoS를 O(N) 선형 스캐너로 교체, 프로토콜 상대(`//`)·역슬래시(`\\`)·C1/Bidi/서로게이트·래스터 data URI 페이로드 검증 추가, `bdm-manifest` `inferPermissionsFromCode` 정규화 스캔 및 대소문자 무관 `createElement('SCRIPT')` 탐지(`CDK-R60-02`) |
| `CDK-R59-03` | `electronExporter.ts`, `main.ts`, `securityGuards.ts`, `updater.ts` | 유지됨 | `electronExporter` 재개(resume) 시 `lstatSync` 심볼릭링크 방어·ZIP 파일/디렉터리 대소문자 충돌 검출·`0o700` 임시 디렉터리·standalone `safePath` 타입 검사, `securityGuards` 총 CLI 길이 30KB 상한 및 `\\?\` 접두사 정규화, `main.ts` 프로젝트 문자열 필드 검증, `updater.ts` `autoUpdater` 누락 시 fail-closed(`CDK-R60-03`) |
| `CDK-R59-04` | `named-tunnel-config.ts`, `mcpServer.ts`, `tunnelManager.ts`, `p2p-mcp-transport.ts` | 유지됨 | `named-tunnel-config.ts` Pass 2 역슬래시 연속 런 O(N²) → O(N) 최적화, `mcpServer.ts` Host/CORS 선행 0 포트 거부·요청 시작 시점 `activeToken` 스냅샷·마스킹 전 C0/C1 제거, `tunnelManager.ts` 이스케이프 따옴표 `--token`·`TUNNEL_TOKEN=`·JSON `"token"` 마스킹·C1 제거·`stopAsync` 30s 상한(`CDK-R60-04`) |
| `CDK-R59-05` | `App.tsx`, `CraftCanvas.tsx`, `FreeCanvas.tsx`, `CodeEditor.tsx` | 유지됨 | `App.tsx`/`CraftCanvas.tsx`/`FreeCanvas.tsx` 조상 요소 `display:none`/`visibility:hidden` 순회 및 `Alt`/`Shift` 수식키 가드, `FreeCanvas` 클램프 no-op 넛지/드래그/리사이즈 Undo 오염 방지, `App.tsx` `handleSave` 미사용 deps 정리(`CDK-R60-05`) |
| `CDK-R59-06` | `useModalA11y.ts`, `McpPanel.tsx`, `ExportModal.tsx`, `main.tsx` | 유지됨 | `useModalA11y` 조상 `<fieldset disabled>` (`:disabled`) 및 조상 가시성 순회, `McpPanel` `api.status()`/`api.start()`/`api.stop()` 반환·이전 세션 토큰 및 P2P `!res.ok` 마스킹 보강, `main.tsx` ErrorBoundary 토큰 마스킹 및 `vite:preloadError` 시계 역행 가드(`CDK-R60-06`) |
| `CDK-R59-07` | `codock-sdk.ts`, `googleDriveSync.ts`, `autosaveHelper.ts`, `project-resilience.ts` | 유지됨 | `codock-sdk` `BodockSDK.widget` `hasBodock` 게이트 및 비동기 핸들러 `.catch` 격리, `googleDriveSync`(402행 이후) plain-object 프로젝트 검증·multipart 경계 충돌 재생성, `autosaveHelper` `primaryWritten` 플래그 분리, `project-resilience` `DRAFT_SAVED_AT_KEY` 읽기 `try/catch` 격리(`CDK-R60-07`) |
| `CDK-R59-08` | `audit/codock_deep_audit_round59_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md` | 유지됨 | Round 60 감사 리포트 신설 및 리뷰 가이드·R52~R59 문서 회귀 정규식 동기화(`CDK-R60-08`) |
| `CDK-R59-09` | 불변 계약 (`googleDriveSync.ts` 134/402행, `.flutter.BDM` 2종 SHA-256) | **100% 유지** | Round 60에서도 전 항목 원문·해시 완전 보존 확인(`CDK-R60-09`) |

---

## 2. Round 60 Findings & Fixes (`CDK-R60-01..09`)

| ID | 심각도 | 대상 파일 | 발견된 결함 / 엣지 케이스 | 조치 내용 |
|---|---|---|---|---|
| `CDK-R60-01` | P2 | `scripts/pack-self-bdm.mjs`, `scripts/build-flutter-local.mjs`, `scripts/run-vite-build.mjs`, `.github/workflows/build.yml` | 번들 ZIP 정렬이 최종 `zipPath`가 아닌 원본 `fileName` 기준, `blockly/media` 충돌/심볼릭링크 미검사, `build-flutter-local` 타임아웃 상한 부재, Windows `NODE_OPTIONS` 대소문자 중복, `build.yml` `cloudflared` 직접 경로 다운로드 | `resolvedBundleEntries`를 `zipPath` 기준 정렬 및 `blockly/media` `seenZipPaths`·`realpath` 루트 경계 검증; `MAX_STEP_TIMEOUT_MS = 2h` 및 `statSync(pubspecPath).isFile()`; 따옴표 숫자 힙 플래그 인식 및 `NODE_OPTIONS` 대소문자 중복 제거; `build.yml` `mktemp`+`trap` 후 SHA-256 검증 통과 시 원자적 `mv` |
| `CDK-R60-02` | P1 | `sdk/ir-core.ts`, `sdk/asset-utils.ts`, `sdk/bdm-manifest.ts` | `ir-core.ts` `showDialog` 정규식의 중첩 수량자 2차 ReDoS(n=2,000에서 ~43ms), 프로토콜 상대(`//`)·역슬래시(`\\`) URL 및 래스터 data URI 페이로드 검증 누락, `inferPermissionsFromCode` 주석 내 비특권 API 오탐 가능성 및 대문자 `createElement('SCRIPT')` 미탐지 | O(N) `rewriteShowDialogLinear`로 교체; `safeHtmlImageSrc`·`formatBgImageCss`·`setImage`·`asset-utils`에 프로토콜 상대/역슬래시/C1/Bidi/서로게이트 및 `isValidRasterDataUriPayload` 검증 추가; `inferPermissionsFromCode`를 `scanCode` 기반으로 통일하고 대소문자 무관 `createElement('SCRIPT')` 탐지 추가 |
| `CDK-R60-03` | P2 | `electron/exporters/electronExporter.ts`, `electron/securityGuards.ts`, `electron/main.ts`, `electron/updater.ts` | 런타임 다운로드 재개(`isResuming`) 시 심볼릭링크 검증 누락, ZIP 추출 시 파일 vs 디렉터리 대소문자 충돌 미탐지, CLI 인자 총 길이 상한 부재 및 Windows `\\?\` `realpathSync` 접두사 불일치, `assertValidProjectPayload` 문자열 필드 미검증, `autoUpdater` export 누락 시 비정상 크래시 | 재개 직전 `lstatSync` 정규 파일 확인, `seenLowerFiles`/`seenLowerDirs` 교차 충돌 검사, 임시 캐시 `mode: 0o700`, standalone `safePath` 문자열 타입 가드; `MAX_CLI_TOTAL_LENGTH = 30_000` 및 `stripTrustedWin32VerbatimPrefix`; 프로젝트 문자열 필드 검증; `autoUpdater` 누락 시 `'dependency-missing'` fail-closed 반환 |
| `CDK-R60-04` | P1 | `sdk/named-tunnel-config.ts`, `electron/mcp/mcpServer.ts`, `electron/mcp/tunnelManager.ts` | `named-tunnel-config.ts` Pass 2 연속 역슬래시 런 O(N²) 재스캔, `mcpServer.ts` Host/CORS 선행 0 포트 허용·오류 로깅 시점 토큰 변경 레이스·C0/C1 제거 순서, `tunnelManager.ts` 이스케이프 따옴표 포함 `--token` 조기 절단 및 `TUNNEL_TOKEN=`/JSON `"token"` 미마스킹·`stopAsync` 상한 부재 | Pass 2 `j = slashEnd` 선형 점프(100KB < 50ms); Host/Origin 포트 `[1-9]\d{0,4}` 강제, 요청 시작 시 `activeToken` 스냅샷 및 C0/C1 제거 후 토큰 마스킹; `sanitizeTunnelStderrLine` 이스케이프 따옴표 `--token`·`TUNNEL_TOKEN=`·JSON `"token"` 마스킹 및 C1 제거, `stopAsync` `Math.min(30_000, timeoutMs)` 상한 |
| `CDK-R60-05` | P2 | `src/builder/components/FreeCanvas.tsx`, `src/builder/CraftCanvas.tsx`, `src/App.tsx` | 숨겨진 조상 컨테이너 내부 `[aria-modal="true"]`가 단축키를 오차단, `Alt`/`Shift` 조합 단축키 오동작, `FreeCanvas` 경계 클램프(0px/최소 크기) 상태에서 넛지/드래그/리사이즈 시 no-op Undo 히스토리 오염, `App.tsx` `handleSave` 미사용 deps | 조상 요소 `parentElement` 순회 가시성 확인, `!e.altKey`/`!e.shiftKey` 수식키 가드, `FreeCanvas` 클램프 no-op 조기 반환 및 `lastCommittedX/Y/W/H` 비교, `App.tsx` `handleSave` 의존성 배열 정리 |
| `CDK-R60-06` | P2 | `src/utils/useModalA11y.ts`, `src/panels/McpPanel.tsx`, `src/main.tsx` | `<fieldset disabled>` 내부 컨트롤 포커스 트랩 포함 및 숨겨진 조상 내부 `prevFocus` 복원 실패, `McpPanel` `api.stop()`/`api.status()`/`api.start()` 반환·이전 세션 토큰 및 P2P `!res.ok` 오류 마스킹 누락, `main.tsx` ErrorBoundary 토큰 노출 및 `vite:preloadError` 시계 역행 시 쿨다운 오작동 | `useModalA11y` `el.matches(':disabled')` 및 조상 가시성 순회 추가; `McpPanel` `redactWithExtraTokens`·`redactStatusErrorWithToken`으로 `status`/`start`/`stop` 및 P2P `!res.ok` 경로 마스킹 보강; `main.tsx` ErrorBoundary Bearer/`cdk_`/URL 토큰 마스킹 및 `now >= lastReload` 시계 역행 가드 |
| `CDK-R60-07` | P2 | `sdk/codock-sdk.ts`, `src/utils/googleDriveSync.ts`, `src/utils/autosaveHelper.ts`, `sdk/project-resilience.ts` | `BodockSDK.widget` 호출 시 `hasBodock` 게이트 누락 및 `onClick`/`onChange`/`event.emit` 비동기 핸들러 unhandledRejection 가능, `googleDriveSync` 비객체 project 입력 및 multipart boundary 본문 충돌, `autosaveHelper` `DRAFT_SAVED_AT_KEY` 실패 시 `backedUp: true` 오표기, `project-resilience` `DRAFT_SAVED_AT_KEY` 읽기 예외 전파 | `hasBodock` 게이트 및 `Promise.resolve(...).catch(...)` 격리; `googleDriveSync`(402행 이후) plain-object 검증 및 boundary 충돌 재생성 루프; `autosaveHelper` `primaryWritten` 플래그 분리; `project-resilience` `DRAFT_SAVED_AT_KEY` 읽기 개별 `try/catch` 격리 |
| `CDK-R60-08` | P3 | `audit/codock_deep_audit_round60_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..59-deep-audit.test.mjs`, `tests/codock-round60-deep-audit.test.mjs` | Round 60 감사 리포트, 사용자 리뷰 가이드 및 R52~R59 문서 회귀 테스트 기준 동기화 필요 | Round 60 리포트 신설, 리뷰 가이드 `964f5382` / PR #201 / `1,087 → 1,113 tests` 갱신, R52~R59 문서 회귀 정규식 동기화 및 Round 60 회귀 테스트 26건 추가 |
| `CDK-R60-09` | Invariant | `src/utils/googleDriveSync.ts`, `tests/fixtures/*.flutter.BDM`, 금지 파일 | 불변 계약 및 금지 파일 무결성 검증 | `googleDriveSync.ts` 134/402행 원문 일치, `.flutter.BDM` 2종 SHA-256 일치, `firebase*.json`/`.firebaserc`/`deploy-web.yml`/Bodock 영역 무변경 확인 |

---

## 3. Verified Clean 영역

- `electron/preload.ts` / `electron/preload-preview.ts`: `contextBridge` 최소 권한 노출 및 구독 해제 래퍼(`void` 반환) 정상 유지.
- `sdk/p2p-mcp-protocol.ts` / `sdk/p2p-mcp-transport.ts`: SDP/ICE/Origin/TTL/nonce 재생 방지, `DataChannel.label` 검증, `sendRawResponse` 직렬화 가드 및 타이머 `unref` 정상 유지.
- `src/editor/CodeEditor.tsx`: CRLF/LF 정규화 no-op 가드, 잘못된 `ui.json` 임시 보존 및 되돌리기, `isActive` 기반 배경 트랜스파일 스킵 정상 유지.
- `src/panels/ExportModal.tsx` / `src/panels/ProjectSettingsModal.tsx`: `busyRef` 중복 실행 차단, `runGenerationRef` 취소 격리, `isTopActiveModal` Esc 처리, 위젯 활성 상태 일관성 정상 유지.

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`, 0 errors)
- `npm test`: **`1,113 / 1,113` PASS** (156 suites, 0 fail, 0 regressions; 기존 1,087 + 신규 26 = 1,113)
- `npm run build:web` & `npm run build`: **PASS** (환경변수 없이 정상 완료)

---

## 5. 불변 계약(Immutable Contracts) 검증

1. `src/utils/googleDriveSync.ts` **134행 & 402행**:
   - `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` — **정확한 행 번호 및 원문 일치 확인**
2. 공개 `.flutter.BDM` 픽스처 SHA-256:
   - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (**일치**)
   - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (**일치**)
3. 금지 파일 (`firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/` 등): **변경 0건**
