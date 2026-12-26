# Codock Studio Round 61 Deep Cross-Audit Report (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@154aece8c951b565232ff5766efbca0cf0ca151a` (PR #202 / Round 60 squash merge, CI run `51923723223` 3/3 PASS)
- **Working Branch**: `feat/codock-round61-deep-audit`
- **Test Baseline → Target**: `1,113 / 1,113` PASS (156 suites) → **`1,139 / 1,139` PASS** (157 suites, +26 new tests, **1,135+ 돌파 달성**, 0 regressions)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 60 교차검증, (2) Build/Packaging/CI, (3) Core Security/ReDoS, (4) Electron/Exporters/Guards/Updater, (5) Network/Tunnel/MCP/P2P, (6) Editor/Canvas, (7) UI A11y/Modals/ErrorBoundary, (8) SDK/Drive Sync/Autosave/Resilience, (9) Tests/Fixtures, (10) Docs/Review Guide.

---

## 1. Round 60 교차검증 (`CDK-R60-01..09`)

| ID | 대상 영역 | R60 수정 유지 여부 | R60 교차검증 발견 및 R61 후속 조치 |
|---|---|---|---|
| `CDK-R60-01` | `pack-self-bdm.mjs`, `build-flutter-local.mjs`, `run-vite-build.mjs`, `build.yml` | **잔여 결함 발견 및 보완** | `build-flutter-local.mjs:14`에서 `statSync` 전환 시 `existsSync` import가 누락되어 `detectWindowsVsCpp`/`detectAndroidSdk`에서 `ReferenceError` 발생 → R61-01에서 복원. `run-vite-build.mjs` 불균형 따옴표·빈 `node_options` 우선순위, `pack-self-bdm.mjs` 대소문자 ZIP 충돌, `build.yml` 64-hex 검증·단일 tar 멤버 추출 보완. |
| `CDK-R60-02` | `sdk/ir-core.ts`, `sdk/asset-utils.ts`, `sdk/bdm-manifest.ts` | 유지 확인 | R60 수정 사항 정상 유지. 심층 감사에서 미닫힘 `/*` CSS 주석 정규식(`/\/\*[\s\S]*?\*\//g`)의 O(N²) ReDoS, 런타임 `setStyle`/`setImage` 패리티 누락, 매니페스트 C1/Bidi/서로게이트 및 Dart raw string 스캐너 엣지 추가 발견 → R61-02에서 보완. |
| `CDK-R60-03` | `electronExporter.ts`, `securityGuards.ts`, `main.ts`, `updater.ts` | **잔여 엣지 보완** | `extractZipFileToDir`의 `seenLowerDirs`가 암묵적 상위 디렉터리(`dir/sub/file.txt`의 `dir`, `dir/sub`)와 슬래시 없는 디렉터리 엔트리를 선행 분류하지 못하던 엣지 보완. `validateElectronRuntimeDir` 심볼릭 링크 거부, `cleanupStaleStagingEntries` 동일 프로세스 활성 엔트리 보호, `injectCspMetaSafe` 이스케이프 추가 → R61-03. |
| `CDK-R60-04` | `named-tunnel-config.ts`, `mcpServer.ts`, `tunnelManager.ts` | **잔여 엣지 보완** | `tunnelManager.ts`의 미닫힘 따옴표 `--token`·`TUNNEL_TOKEN=` 및 청크 분할 stderr(`Bearer ` + 토큰) 마스킹 누락, `named-tunnel-config.ts` C0/C1·JSON 이스케이프 공백(`\n`/`\t`), `mcpServer.ts` `stopInternal` 토큰 선행 폐기·C1 제거 일관화 보완 → R61-04. |
| `CDK-R60-05` | `FreeCanvas.tsx`, `CraftCanvas.tsx`, `App.tsx` | 유지 확인 | R60 클램프 no-op Undo 오염 방지 및 조상 가시성 순회 정상 유지. 추가 감사에서 `Ctrl/Cmd+S` 지연 로딩 모달 가드 및 `inert`/`aria-hidden="true"` 조상 모달 판정 보완 → R61-05. |
| `CDK-R60-06` | `useModalA11y.ts`, `McpPanel.tsx`, `main.tsx` | **잔여 엣지 보완** | `main.tsx` ErrorBoundary에 URL 자격 증명/쿼리 토큰/점 없는 Cloudflare `eyJ` 토큰 마스킹 누락 보완. `useModalA11y.ts` `tabindex="-1"` 제외·조상 가시성 순회, `McpPanel.tsx` 범용 시크릿 스크러빙·`aria-invalid`, `ExportModal.tsx` 언마운트 세대 카운터·에러 토큰 마스킹 추가 → R61-06. |
| `CDK-R60-07` | `codock-sdk.ts`, `googleDriveSync.ts`, `autosaveHelper.ts`, `project-resilience.ts` | 유지 확인 | R60 `hasBodock`·`primaryWritten`·boundary 충돌 재생성 정상 유지. `ir-core.ts` `__safeStorage` 단발 `QuotaExceededError` 영구 비활성화 방지·`cloud.get`/`cloud.set`/`storage.set` 직렬화 정합성, `safeWriteLocalDraft` `backupFailed` 전파, `listDriveProjects` 페이지 상한 경고 보완 → R61-07. |
| `CDK-R60-08` | `tests/codock-round60-deep-audit.test.mjs`, R60 보고서 | 유지 확인 | 26개 테스트 전수 PASS 유지. R61에서 신규 26개 테스트 추가(총 1,139개) 및 R52~R60 문서 동기화 정규식 정렬. |
| `CDK-R60-09` | 불변 계약 (`googleDriveSync.ts` 134·402행, `.flutter.BDM` SHA-256) | **완전 유지** | 134행·402행 원형 및 픽스처 2종 SHA-256 완전 일치, 금지 파일 무수정 확인. |

---

## 2. Round 61 Findings & Fixes (`CDK-R61-01..09`)

| ID | 심각도 | 대상 파일 | 발견된 결함 / 엣지 케이스 | 조치 내용 |
|---|---|---|---|---|
| `CDK-R61-01` | **P0/P1** | `scripts/build-flutter-local.mjs`, `scripts/pack-self-bdm.mjs`, `scripts/run-vite-build.mjs`, `.github/workflows/build.yml` | ① `build-flutter-local.mjs:14`에 `existsSync` import 누락으로 `detectWindowsVsCpp`/`detectAndroidSdk`에서 `ReferenceError` 크래시 ② `pack-self-bdm.mjs` 대소문자 구분 ZIP 충돌 검사로 Windows/macOS 충돌 허용 ③ `run-vite-build.mjs` 불균형 따옴표 힙 플래그 오매칭 및 빈 `node_options` 키 우선 선택 ④ `build.yml` `cloudflared` SHA-256 64-hex 형식 미검증·macOS 전체 tarball 추출 | ① `import { existsSync, statSync } from 'node:fs'` 복원 ② `seenZipPathsLower` 대소문자 무시 충돌 차단 추가 ③ `MAX_OLD_SPACE_FLAG_RE` 균형 따옴표·양수 검증 및 비어 있지 않은 `NODE_OPTIONS` 키 우선 선택 ④ `build.yml` 64-hex 소문자 검증 및 `tar -xzf "$tmp" -C vendor/bin cloudflared` 단일 멤버 추출 적용 |
| `CDK-R61-02` | **P1** | `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `sdk/bdm-manifest.ts` | ① `asset-utils.ts`/`ir-core.ts` CSS 주석 제거 정규식(`/\/\*[\s\S]*?\*\//g`)이 미닫힘 `/*` 반복 입력에서 O(N²) ReDoS 발생 ② `asset-utils.ts` base64 SVG 디코더 미지원 환경에서 fail-open ③ 런타임 `ui.setStyle` C1/Bidi/서로게이트 누락 및 `ui.setImage` 비-base64 SVG 문자 검사·href Bidi/C1 제거·`url(#...)` 따옴표/공백 패리티 불일치 ④ `bdm-manifest.ts` URL/메타데이터 C1/Bidi/서로게이트 누락 및 `stripCodeComments` Dart raw string(`r'...'`) 백슬래시 오이스케이프 | ① `indexOf('/*')`/`indexOf('*/')` 기반 O(N) 선형 CSS 주석 제거기로 전면 교체 ② `Buffer`/`atob` 부재 시 `return false` fail-closed ③ 런타임 `ui.setStyle`/`ui.setImage`를 `safeCssDeclValue`/`asset-utils.ts`와 완전 동등 수준으로 정렬 ④ `MANIFEST_UNSAFE_CTRL_OR_BIDI_RE` 일괄 적용 및 Dart raw string(`r'...'`/`r"..."`/`r'''...'''`) literal 백슬래시 처리 추가 |
| `CDK-R61-03` | **P1/P2** | `electron/exporters/electronExporter.ts`, `electron/securityGuards.ts` | ① `cleanupStaleStagingEntries`가 동일 프로세스 동시 실행 중 스테이징/다운로드 항목을 삭제할 수 있음 ② `validateElectronRuntimeDir`가 심볼릭 링크 런타임 캐시 디렉터리를 허용 ③ `extractZipFileToDir`가 슬래시 없는 디렉터리 엔트리와 암묵적 상위 디렉터리 대소문자 충돌(`dir/sub/file.txt` vs `DIR`)을 누락 ④ `injectCspMetaSafe` `"`/`&` 미이스케이프 | ① `registerActiveStagingEntry` 모듈 레지스트리 도입 및 `finally` 해제 ② `fs.lstatSync(runtimeDir).isSymbolicLink()` fail-closed 검사 추가 ③ `unixFileType`/`isDirectory` 선행 계산 및 모든 암묵적 상위 디렉터리 `seenLowerDirs` 기록·`seenLowerFiles` 대조 ④ `safeCsp` `&`/`"` HTML 속성 이스케이프 추가 |
| `CDK-R61-04` | **P1/P2** | `sdk/named-tunnel-config.ts`, `electron/mcp/tunnelManager.ts`, `electron/mcp/mcpServer.ts` | ① `named-tunnel-config.ts` `isIgnorableGapCode` C0/C1 제어문자 및 Pass 1/2 JSON 이스케이프 공백(`\n`/`\r`/`\t`/`\f`/`\v`) 미제거 ② `tunnelManager.ts` 미닫힘 따옴표 `--token`/`TUNNEL_TOKEN=` 미마스킹 및 청크 경계 분할 stderr(`Bearer ` + 토큰) 마스킹 우회 ③ `mcpServer.ts` `stopInternal`이 `tunnel.stopAsync` 대기 중 토큰 유지 및 일부 오류/로그 C1 제어문자 미제거 | ① `isIgnorableGapCode`에 `0x00-0x1f`, `0x7f-0x9f` 추가 및 Pass 1/2 JSON 이스케이프 공백 스킵 ② 미닫힘 따옴표 매칭 확장 및 `combinedOutput` 누적 줄 기준 `sanitizeTunnelStderrLine` 적용 ③ `stopInternal` 진입 시 `this.token = null` 선행 폐기 및 C1 제거(`/[\u0000-\u001f\u007f-\u009f]/g`) 통일 |
| `CDK-R61-05` | **P2** | `src/App.tsx`, `src/builder/CraftCanvas.tsx`, `src/builder/components/FreeCanvas.tsx` | ① `App.tsx` `Ctrl/Cmd+S` 핸들러가 지연 로딩 React 모달(`showExport` 등) 상태를 확인하지 않아 Suspense 중 저장 실행 가능 ② `App.tsx`/`CraftCanvas.tsx`/`FreeCanvas.tsx` 조상 모달 가시성 순회가 `inert`/`aria-hidden="true"` 비활성 컨테이너를 차단 모달로 오판 | ① `Ctrl/Cmd+S` 가드에 `showExport`, `showSettings`, `showShortcutHelp`, `showPalette`, `showOnboarding` 포함 ② 4곳의 `[aria-modal="true"]` 조상 순회에 `inert` 및 `aria-hidden="true"` 제외 조건 일괄 추가 |
| `CDK-R61-06` | **P2** | `src/utils/useModalA11y.ts`, `src/main.tsx`, `src/panels/McpPanel.tsx`, `src/panels/ExportModal.tsx` | ① `useModalA11y.ts` `getVisibleFocusables`가 `<button tabindex="-1">`을 포커스 트랩에 포함하고 숨김 조상 내 `position: fixed` 요소를 오포함 ② `main.tsx` ErrorBoundary가 URL 자격 증명/쿼리 토큰/`TUNNEL_TOKEN=`/점 없는 Cloudflare `eyJ` 토큰/`Bearer%20` 미마스킹 ③ `McpPanel.tsx` ref 초기화 전/후 범용 토큰 패턴 미마스킹 및 원격 코드 textarea `aria-invalid` 누락 ④ `ExportModal.tsx` 언마운트 시 `runGenerationRef` 미증가 및 에러 토스트/결과창 토큰 미마스킹 | ① `tabIndex < 0` 제외 및 `getVisibleFocusables` 조상 `display:none`/`visibility:hidden` 순회 추가 ② `main.tsx` ErrorBoundary에 URL 자격 증명/쿼리/프래그먼트/`TUNNEL_TOKEN=`/`Bearer%20`/점 없는 `eyJ` 마스킹 추가 ③ `McpPanel.tsx` `scrubGenericSecrets` 적용 및 `aria-invalid` 속성 추가 ④ `ExportModal.tsx` 언마운트 `runGenerationRef.current += 1` 및 `sanitizeExportErrorText` 적용 |
| `CDK-R61-07` | **P2** | `sdk/ir-core.ts`, `sdk/project-resilience.ts`, `src/utils/autosaveHelper.ts`, `src/utils/googleDriveSync.ts` (402행 하단) | ① `ir-core.ts` `__safeStorage`가 단발 `QuotaExceededError`로 `__nativeStorage = null` 영구 비활성화, `storage.set`/`cloud.set` `undefined` 직렬화 및 `cloud.get` JSON 파싱 비대칭 ② `safeWriteLocalDraft` 백업 크기 초과(`>=750KB`)/실패 시에도 `autosaveHelper`가 `backedUp: true` 과대 보고 ③ `googleDriveSync.ts` `listDriveProjects` 50페이지 상한 도달 시 무음 절단 | ① `__safeStorage` `SecurityError` 시에만 네이티브 스토리지 해제하고 `QuotaExceededError`는 실패 키만 `__memoryStore` 섀도잉, `storage.set`/`cloud.set` `try/catch`+`?? 'null'` 및 `cloud.get` `JSON.parse` 폴백 적용 ② `safeWriteLocalDraft` `backupFailed` 반환 및 `autosaveHelper` `backedUp`/`lastBackupAt` 반영 ③ `listDriveProjects`(402행 하단) 상한 도달 시 명시적 `console.warn` 출력 |
| `CDK-R61-08` | **P2** | `tests/codock-round61-deep-audit.test.mjs`, `tests/codock-round52..60-deep-audit.test.mjs`, `audit/codock_deep_audit_round61_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md` | R61 감사 항목 회귀 방지 테스트 26건 신규 추가(총 1,139개, 1,135+ 달성) 및 R52~R60 리뷰 가이드 동기화 정규식 정렬 | `tests/codock-round61-deep-audit.test.mjs` 신규 작성, 감사 보고서 생성, 리뷰 가이드 및 R52~R60 정규식 동기화 완료 |
| `CDK-R61-09` | **Invariant** | `src/utils/googleDriveSync.ts` (134·402행), `tests/fixtures/*.flutter.BDM`, 금지 파일 일체 | 불변 계약 및 보독(Bodock) 분리 경계 유지 검증 | `googleDriveSync.ts` 134·402행 원형·행번호 유지, 픽스처 2종 SHA-256 일치, `firebase*.json`/`.firebaserc`/`deploy-web.yml`/`apps/bodock_tools/` 무수정 확인 |

---

## 3. Verified Clean 영역

- **WebRTC P2P 시그널링 & 프로토콜 (`sdk/p2p-mcp-protocol.ts`, `sdk/p2p-mcp-transport.ts`)**: Base64url canonical trailing-bit 검증, 선형 중복 키/깊이 스캐너, `P2P_FORBIDDEN_KEYS` reviver, SDP/ICE 엄격 검증, 슬라이딩 윈도우 레이트 리밋(NTP 역행 복구 포함), `seenNonces` 포화 fail-closed 정상 동작 확인.
- **Electron IPC & Preload 격리 (`electron/main.ts`, `electron/preload.ts`, `electron/preload-preview.ts`, `electron/updater.ts`)**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `requireMainSender` 프레임/오리진 검증, `autoUpdater` 누락 fail-closed(`'dependency-missing'`), `before-quit` 동기 정리 정상 동작 확인.
- **GitHub SDK 확장 로더 (`sdk/codock-sdk-extension.ts`)**: HTTPS-only `github.com`/`raw.githubusercontent.com` 허용 목록, `redirect: 'error'`, 10초 `AbortController`, 128 KiB 스트리밍 상한, 프로토타입 오염 차단 정상 동작 확인.
- **IME 조합 및 캔버스 Undo 스로틀 (`FreeCanvas.tsx`, `CraftCanvas.tsx`, `CodeEditor.tsx`)**: 전 파일 `isComposing || keyCode === 229` 가드 및 클램프 no-op Undo 오염 방지 정상 유지.

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: **PASS** (웹 + Electron `tsc --noEmit` 오류 0건)
- `npm test`: **1,139 / 1,139 PASS** (157 suites, 기존 1,113 + R61 신규 26, 회귀 0건, **1,135+ 목표 달성**)
- `npm run build:web` & `npm run build` (환경변수 없이): **PASS** (`release/codock.web.BDM` 포함 전체 산출물 정상 생성)

---

## 5. 불변 계약(Immutable Contracts) 검증

1. `src/utils/googleDriveSync.ts` **134행 & 402행** 원형 유지 (`CDK-R37-03`):
   `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` — 일치 확인.
2. 공개 픽스처 SHA-256 불변:
   - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` — 일치.
   - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` — 일치.
3. 금지 파일 무수정:
   - `firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/` 및 Bodock 관련 파일·워크플로 일체 변경 없음 (`0` diff).
