# Codock Studio Round 62 Deep Cross-Audit Report (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@b277cb6d9d66c23095d2b33ebf1eb336fa21f01f` (PR #203 / Round 61 squash merge, CI run `51929891452` 3/3 PASS)
- **Working Branch**: `feat/codock-round62-deep-audit`
- **Test Baseline → Target**: `1,139 / 1,139` PASS (157 suites) → **`1,165 / 1,165` PASS** (158 suites, `+26` new tests, `0` regressions)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 61 교차검증, (2) Build/Packaging/CI, (3) Core Security/ReDoS, (4) Electron/Exporters/Guards/Updater, (5) Network/Tunnel/MCP/P2P, (6) Editor/Canvas, (7) UI A11y/Modals/ErrorBoundary, (8) SDK/Drive Sync/Autosave/Resilience, (9) Tests/Fixtures, (10) Docs/Review Guide.

---

## 1. Round 61 교차검증 (`CDK-R61-01..09`)

| ID | 대상 영역 | R61 수정 유지 여부 | R61 교차검증 발견 및 R62 후속 조치 |
|---|---|---|---|
| `CDK-R61-01` | `scripts/build-flutter-local.mjs`, `pack-self-bdm.mjs`, `run-vite-build.mjs`, `.github/workflows/build.yml` | **유지 확인 + 잔여 엣지 보완** | `build-flutter-local.mjs:14` `existsSync` import 및 `detectWindowsVsCpp`/`detectAndroidSdk` 사용 + `node --check` 0종료 확인. `pack-self-bdm.mjs`의 Unicode NFC 대소문자 충돌·제어문자·`lstatSync` 선행과 `run-vite-build.mjs` 따옴표 인식 토크나이저를 `CDK-R62-01`에서 보완. |
| `CDK-R61-02` | `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `sdk/bdm-manifest.ts` | **유지 확인 + 잔여 결함 보완** | O(N) CSS 주석 제거기·base64 fail-closed·Dart raw string 스캐너 유지 확인. 교차감사에서 `inlineAssetDataUris` `url(...)` 2차 ReDoS(20k 입력 2.1초), SVG `<pattern>`/`<linearGradient>`/`<filter>`/`<cursor>` 외부 `href` 우회, `buildBdmManifest` `sdkExtensions[].name` C1/Bidi 누락, 런타임 `setImage` `% 4` 패리티 차이를 발견해 `CDK-R62-02`에서 수정. |
| `CDK-R61-03` | `electron/exporters/electronExporter.ts`, `electron/securityGuards.ts` | **유지 확인 + 잔여 엣지 보완** | `registerActiveStagingEntry`·`validateElectronRuntimeDir` 심볼릭 링크 거부·`extractZipFileToDir` 암묵적 상위 디렉터리 `seenLowerDirs`·`injectCspMetaSafe` 이스케이프 유지 확인. `cacheBackupDir` 미등록 경합을 `CDK-R62-03`에서 보완. |
| `CDK-R61-04` | `sdk/named-tunnel-config.ts`, `electron/mcp/tunnelManager.ts`, `electron/mcp/mcpServer.ts` | **유지 확인 + 잔여 엣지 보완** | C0/C1·JSON 이스케이프 공백·미닫힘 따옴표·`stopInternal` 선행 폐기 유지 확인. `tunnelManager` 쿼리/키값/`_eyJ` 마스킹 및 >2048B 단일 행 tail 노출, `mcpServer` catch 일반 시크릿 마스킹을 `CDK-R62-04`에서 보완. |
| `CDK-R61-05` | `src/App.tsx`, `CraftCanvas.tsx`, `FreeCanvas.tsx` | **유지 확인 + 잔여 엣지 보완** | `Ctrl/Cmd+S` 모달 가드 및 `inert`/`aria-hidden` 조상 제외 유지 확인. `FreeItem` 줌 배율 보정·`Escape` 취소·`App.tsx` `latestProjectRef` 동기화를 `CDK-R62-05`에서 보완. |
| `CDK-R61-06` | `useModalA11y.ts`, `main.tsx`, `McpPanel.tsx`, `ExportModal.tsx` | **유지 확인 + 잔여 엣지 보완** | `tabIndex < 0`·조상 가시성·`scrubGenericSecrets`·`runGenerationRef` 언마운트 가드 유지 확인. 패딩 `eyJ...==` `\b` 경계 누락, `ExportModal` `TUNNEL_TOKEN=`/dotless `eyJ` 누락, `componentDidCatch` 콘솔 마스킹, `getComputedStyle` 가드를 `CDK-R62-06`에서 보완. |
| `CDK-R61-07` | `sdk/ir-core.ts`, `project-resilience.ts`, `autosaveHelper.ts`, `googleDriveSync.ts` | **유지 확인 + 잔여 엣지 보완** | `__safeStorage` 실패 키 섀도잉·`backupFailed` 전파·`listDriveProjects` 페이지 상한 경고 유지 확인. `retriedAfterCleanup` `backupFailed: true` 명시, 백업 타임스탬프 정리, `googleDriveSync` `access_token` 마스킹, `codock-sdk.ts` O(N) CSS 주석/리스너 정리/`sysApi.call` JSON 파싱 가드를 `CDK-R62-07`에서 보완. |
| `CDK-R61-08` | `tests/codock-round61-deep-audit.test.mjs`, `audit/codock_deep_audit_round61_2026-12-26.md` | **유지 확인** | 기존 1,139/1,139 테스트 회귀 0 확인 후 R62 신규 26건 추가(1,165 tests) 및 리뷰 가이드·R52~R61 문서 테스트 동기화(`CDK-R62-08`). |
| `CDK-R61-09` | `src/utils/googleDriveSync.ts`(134/402행), 픽스처 2종, 금지 파일 | **완전 유지** | 134행·402행 원형 및 픽스처 2종 SHA-256 불변, 금지 파일 0 diff 확인(`CDK-R62-09`). |

---

## 2. Round 62 Findings & Fixes (`CDK-R62-01..09`)

| ID | 심각도 | 대상 파일 | 발견된 결함 / 엣지 케이스 | 조치 내용 |
|---|---|---|---|---|
| `CDK-R62-01` | **P1/P2** | `scripts/pack-self-bdm.mjs`, `scripts/run-vite-build.mjs` | (a) `pack-self-bdm.mjs` `normalizeRelPath`가 ASCII 제어문자(`\x01-\x1f`, `\x7f`)를 허용하고, `seenZipPathsLower`가 macOS APFS/HFS+ NFC/NFD 정규화 충돌을 미차단하며, `public/blockly/media`에 `lstatSync`보다 `existsSync`/`realpathSync`를 먼저 호출함. (b) `run-vite-build.mjs` `MAX_OLD_SPACE_FLAG_RE`가 Node가 허용하는 선행 0 양수(`--max-old-space-size=03072`)를 미탐지하고, 다른 인용 옵션 내부 문자열(`--title="foo --max-old-space-size=4096 bar"`)을 오탐함. *(참고: `.github/workflows/build.yml`의 macOS BSD `mktemp` `.tgz` 접미사는 `CDK-R45-10` 회귀 계약 유지를 위해 현행 유지 및 관찰 기록.)* | (a) 제어문자 차단(`/[\x00-\x1f\x7f]/`), `normalize('NFC').replace(/\/+$/, '').toLowerCase()` 충돌 차단, `lstatSync` 선행 검사로 정비. (b) 따옴표 인식 `tokenizeNodeOptions()` + `0*[1-9]\d*` 양수 검증으로 교체. |
| `CDK-R62-02` | **P0/P1** | `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `sdk/bdm-manifest.ts` | (a) `asset-utils.ts` `inlineAssetDataUris`의 `/url\(\s*(["']?)([^"')]+)\1\s*\)/gi`가 닫히지 않은 `"url(".repeat(20000)` 입력에서 2,137ms의 2차 O(N²) ReDoS 발생. (b) `hasUnsafeSvgTagHref` 및 `ir-core.ts` 런타임 `setImage`가 `image/a/mpath/textpath` 4개 태그만 검사해 `<pattern>`, `<linearGradient>`, `<radialGradient>`, `<filter>`, `<cursor>`의 외부 `href`/`xlink:href`를 통과시킴. (c) `ir-core.ts` 런타임 `setImage`가 `b64.length % 4 !== 0`으로 `asset-utils.ts`(`% 4 !== 1`)와 불일치. (d) `bdm-manifest.ts` `buildBdmManifest`가 `sdkExtensions[].name`에서 C1/Bidi/단독 서로게이트를 걸러내지 않아 `validateBdmManifest`와 불일치. | (a) `rewriteNonScriptChunk`의 CSS `url(...)` 치환을 선형 O(N) 스캐너로 교체. (b) `hasUnsafeSvgTagHref` 및 `ir-core.ts` 런타임 `setImage`가 모든 SVG 여는 태그의 `href`/`xlink:href`를 검사하도록 확장(`#localId` 유지). (c) `setImage` base64 길이 검사를 `% 4 === 1`로 패리티 정렬. (d) `buildBdmManifest`에서 `MANIFEST_UNSAFE_CTRL_OR_BIDI_RE` 재사용. |
| `CDK-R62-03` | **P1/P2** | `electron/exporters/electronExporter.ts`, `electron/main.ts` | (a) `ensureCachedRuntimeInner`가 `cacheBackupDir`를 `activeStagingEntries`에 등록하지 않아 기존 캐시 `mtimeMs`가 15분 초과 시 동시 `cleanupStaleStagingEntries`가 롤백 백업을 삭제할 경합 가능. (b) `assertValidProjectPayload`가 선택 필드 `meta.description`, `meta.author`, `workspaceDir`의 문자열 타입을 검증하지 않음. | (a) `backupName`을 `registerActiveStagingEntry(backupName)` 및 `excludeNames`에 등록하고 `finally`에서 해제. (b) `assertValidProjectPayload`에 `meta.description`, `meta.author`, `workspaceDir` 타입 검증 추가(`CDK-R60-03c` 호환 유지). |
| `CDK-R62-04` | **P1** | `electron/mcp/tunnelManager.ts`, `electron/mcp/mcpServer.ts`, `sdk/p2p-mcp-transport.ts` | (a) `sanitizeTunnelStderrLine`이 상대 URL 쿼리(`?token=`, `&key=`), `access_token=`/`api_key=`, `_eyJ...` 접두 JWT, `=` 패딩 dotless `eyJ`를 누락. (b) `handleChunk`가 2048B 초과 단일 stderr 행에서 접두 시크릿이 잘린 tail을 노출할 수 있음. (c) `mcpServer.ts` HTTP/RPC catch 블록이 활성 MCP 토큰 외 일반 `Bearer`/`TUNNEL_TOKEN=`/JWT를 마스킹하지 않음. (d) `p2p-mcp-transport.ts` `createOffer`/`acceptOfferAndCreateAnswer`에서 `onStateChange` 리스너가 재진입 `close()`/`reset()` 호출 시 `setupPeerConnection()`이 계속 실행됨. | (a) `sanitizeTunnelStderrLine`에 쿼리/키값/`Bearer%20`/경계 보정 JWT·dotless `eyJ` 마스킹 추가. (b) `trackStderrLine`으로 >2048B 단일 행 tail 노출 차단(`CDK-R25-03`/`CDK-R61-04b` 호환 유지). (c) `mcpServer.ts` catch 경로에 `sanitizeTunnelStderrLine` 연계 적용. (d) `this.transition(...)` 직후 `if (this.opGen !== gen)` 재진입 가드 추가. |
| `CDK-R62-05` | **P1/P2** | `src/builder/components/FreeCanvas.tsx`, `src/App.tsx` | (a) `FreeItem` `startMove`/`startResize`가 캔버스 줌 배율(`0.5x~1.5x`)을 나누지 않고 원시 픽셀 델타를 적용함. (b) 드래그/리사이즈 중 `Escape` 취소·복원 및 `visibilitychange` 정리가 없음. (c) `App.tsx` 프로젝트 이름 입력과 비-비주얼 `AssetStudioPanel` 드로어가 `latestProjectRef.current`를 즉시 동기화하지 않아 직후 `Ctrl/Cmd+S` 시 이전 스냅샷 저장 가능. | (a) `rectW / el.clientWidth` 실효 줌 배율로 `dx`/`dy` 보정. (b) `Escape` 시 `startRef` 원복+정리 및 `visibilitychange`(`document.hidden`) 정리 추가. (c) `projectName` 입력에서 `latestProjectRef.current` 즉시 갱신, 드로어 `AssetStudioPanel`에 `handleChangeAssets` 재사용. |
| `CDK-R62-06` | **P1/P2** | `src/utils/useModalA11y.ts`, `src/main.tsx`, `src/panels/McpPanel.tsx`, `src/panels/ExportModal.tsx` | (a) `useModalA11y.ts` `getVisibleFocusables`가 `window.getComputedStyle` 존재 여부 가드를 누락. (b) `main.tsx`·`McpPanel.tsx`의 `/\beyJ[A-Za-z0-9_-]{24,}={0,2}\b/g`가 `=` 패딩 끝 토큰에서 `\b` 불일치로 마스킹 실패, `api_key=`/`password=`/`Basic ` 미마스킹, `main.tsx` `componentDidCatch` 콘솔 로그 미마스킹. (c) `ExportModal.tsx` `sanitizeExportErrorText`에 `TUNNEL_TOKEN=` 및 dotless `eyJ` 누락. | (a) `hasComputedStyle` 가드 추가. (b) `main.tsx` `CodockErrorBoundary.redactErrorText` 도입 및 `componentDidCatch` 마스킹, `(?![A-Za-z0-9_=-])` 경계 보정 + `api_key=`/`password=`/`secret=`/`Basic ` 추가(`CDK-R60-06c`/`CDK-R61-06b` 호환 유지). (c) `McpPanel.tsx`·`ExportModal.tsx` 시크릿 마스킹 패리티 정렬. |
| `CDK-R62-07` | **P1/P2** | `sdk/project-resilience.ts`, `src/utils/googleDriveSync.ts`, `sdk/codock-sdk.ts` | (a) `safeWriteLocalDraft`가 `retriedAfterCleanup` 시 `backupFailed: true`를 생략하고, `DRAFT_RECOVERY_SAVED_AT_KEY` 쓰기 실패/부재 시 이전 타임스탬프가 잔류하며, `safeReadLocalDraft`가 primary 부재+백업 복구 시 `message: undefined`를 반환함. (b) `googleDriveSync.ts` `sanitizeDriveErrorDetail`이 `access_token`/`refresh_token`/`id_token` 키·값과 C1 제어를 미마스킹하고 직렬화 에러 detail을 미경유(402행 하단). (c) `codock-sdk.ts`가 `ui.setBg`/`ui.setStyle`에서 정규식 CSS 주석 제거를 사용하고, `ui.onClick`/`ui.onChange`가 cleanup 함수를 반환하지 않으며, `sysApi.call` `res.json()` 예외 문맥이 누락됨. | (a) `retriedAfterCleanup`에 `backupFailed: true` 추가, `DRAFT_RECOVERY_SAVED_AT_KEY` 정리, 백업 복구 안내 메시지 반환. (b) 402행 하단 `sanitizeDriveErrorDetail` 확장 및 직렬화 에러 마스킹 적용. (c) `codock-sdk.ts` O(N) CSS 주석 제거기, `onClick`/`onChange` removeEventListener 반환, `sysApi.call` `res.json()` `try/catch` 문맥 오류 추가. |
| `CDK-R62-08` | **P2** | `tests/codock-round62-deep-audit.test.mjs`, `audit/codock_deep_audit_round62_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..61-deep-audit.test.mjs` | Round 62 신규 회귀 테스트(1,160+ 돌파 목표) 및 감사 보고서·리뷰 가이드·R52~R61 문서 테스트 기준 동기화 필요. | `tests/codock-round62-deep-audit.test.mjs` 26건 신규 추가(`1,139 → 1,165` tests, 158 suites), R62 감사 보고서 작성, 리뷰 가이드 최신화 및 R52~R61 문서 정규식 동기화. |
| `CDK-R62-09` | **Invariant** | `src/utils/googleDriveSync.ts`, `tests/fixtures/*.flutter.BDM`, 금지 파일 | 불변 계약(`CDK-R37-03` 134/402행 원형, 픽스처 SHA-256 2종, 금지 파일 무수정) 유지 검증 필요. | 134/402행 원형·픽스처 SHA-256 2종·금지 파일 0 diff 검증 및 자동화 테스트(`CDK-R62-09`) 고정. |

---

## 3. Verified Clean 영역

- **Prototype Pollution 방어 (`sdk/bdm-manifest.ts`, `sdk/ir-core.ts`, `sdk/project-resilience.ts`, `sdk/p2p-mcp-protocol.ts`)**: `Object.getOwnPropertyNames` + `MANIFEST_FORBIDDEN_PROTO_KEYS` / `Object.create(null)` / `hasOwnProperty.call` / `P2P_FORBIDDEN_KEYS` 일관 적용 확인.
- **Electron IPC·Preload·BrowserWindow 격리 (`electron/main.ts`, `preload.ts`, `preload-preview.ts`, `securityGuards.ts`, `updater.ts`)**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `requireMainSender` 프레임/오리진 검증, `preload-preview.ts` 최소 표면, ZIP64/스트림 바이트 상한 및 사후 심볼릭 링크 체인 검증 정상.
- **Safari/WebKit 정규식 호환성 (`sdk/bdm-manifest.ts`, `sdk/asset-utils.ts`, `sdk/ir-core.ts`)**: 후방 탐색(`(?<=`/`(?<!`) 0건 확인.
- **IME 조합 가드 (`src/App.tsx`, `CraftCanvas.tsx`, `FreeCanvas.tsx`, `CodeEditor.tsx`, `useModalA11y.ts`)**: 전역·컴포넌트 키보드 핸들러 전반 `isComposing || keyCode === 229` 가드 정상 유지.

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm test`: **1,165 / 1,165 PASS** (158 suites, 기존 1,139 + R62 신규 26, **0 fail / 0 regression**)
- `npm run build:web`: **PASS** (환경변수 없이 실행)
- `npm run build`: **PASS** (환경변수 없이 실행, `release/codock.web.BDM` 생성 확인)

---

## 5. 불변 계약(Immutable Contracts) 검증

1. `src/utils/googleDriveSync.ts` **134행 & 402행** 원형 유지 (`CDK-R37-03`):
   `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');`
2. 공개 픽스처 SHA-256 불변:
   - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
   - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
3. 금지 파일 무수정:
   - `firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/` 및 Bodock 관련 파일·워크플로 일체 변경 없음 (`0` diff).
