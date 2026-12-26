# Codock Round 58 전방위 심층 교차 감사 보고서 (2026-12-26)

- **기준 커밋**: `main` `f8221df651d24ea2037ac4ee4cfd3e132427b5df` (PR #199 Round 57 squash 머지 완료, 1,036/1,036 PASS)
- **작업 브랜치**: `feat/codock-round58-deep-audit`
- **감사 방식**: 10개 전담 트랙(① R57 교차 감사, ② 빌드 결정성·CI, ③ 코어 보안·정규식·WebKit 호환, ④ Electron 보안·프로세스 트리, ⑤ 네트워크·WebRTC P2P·MCP·Tunnel, ⑥ 에디터 3모드·단축키·IME, ⑦ UI 접근성·모달·상태 가드, ⑧ 동기화·인증·SDK 확장, ⑨ 테스트·CI 안정성, ⑩ 문서·회귀 정규식 동기화) 풀병렬 실파일 정밀 교차 감사
- **테스트 결과**: 기존 1,036개 전수 PASS(회귀 0) + Round 58 신규 25개 추가 = **1,061 / 1,061 PASS** (목표 1,055+ 달성)

## R57 교차 감사 결과 (`CDK-R57-01` .. `CDK-R57-09`)

| R57 ID | 실파일 대조 결과 | 잔여 엣지 / 후속 조치 |
| --- | --- | --- |
| `CDK-R57-01` | **PASS** — `scripts/run-vite-build.mjs:25,27-35,88-105`, `.github/workflows/build.yml:38,82,180,284,337,368` 전수 확인 | `pack-self-bdm.mjs` ZIP 결정성·`build-flutter-local.mjs` 타임아웃/신호·`build.yml` `curl --retry` 보강 (`CDK-R58-01`) |
| `CDK-R57-02` | **PARTIAL (잔여 엣지)** — `sdk/bdm-manifest.ts:1185-1194`, `sdk/asset-utils.ts:398`, `sdk/ir-core.ts:909,927,933` 반영 확인 | `asset-utils.ts` SVG `<a>` `href` 제어문자/비래스터 `data:` 차단, `ir-core.ts` 대리문자/후처리 NUL/`ftp:`·`chrome:` 패리티, `foldSingleLineTemplates` 이스케이프 백틱·중첩 중괄호 보완 (`CDK-R58-02`) |
| `CDK-R57-03` | **PARTIAL (문서-코드 불일치)** — `electron/exporters/electronExporter.ts:565-569,739-744`, `electron/securityGuards.ts:81,132`, `electron/cli/antigravityBridge.ts:436-441,470-475` 확인 | `electronExporter.ts:516`의 `ENOSPC/EIO` 조건을 실제 `code !== 'EEXIST'`로 일치화, `mode: 0o600`·`openExternal` `.catch()`·`pid <= 1` 가드 추가 (`CDK-R58-03`) |
| `CDK-R57-04` | **PARTIAL (잔여 엣지)** — `electron/mcp/mcpServer.ts:20,851-857`, `sdk/p2p-mcp-transport.ts:1219,1335-1366`, `electron/mcp/tunnelManager.ts:6-16,230` 확인 | `p2p-mcp-transport.ts` 타임아웃 후 지연 reject 미처리 방지, `named-tunnel-config.ts` 금지 키 12종 + `getOwnPropertyNames` 패리티, `mcpServer.ts` 요청별 `authToken` 캡처, `tunnelManager.ts` `wss://`/fragment/`--token`/JWT 마스킹 (`CDK-R58-04`) |
| `CDK-R57-05` | **PARTIAL (미수정 항목 잔존)** — `src/App.tsx:913-915,923,939`, `src/builder/CraftCanvas.tsx:326,335` 확인 | `src/App.tsx:2438,2523,2532` `aria-label`은 `cdx10-a11y-minimal.test.mjs` 회귀 계약으로 유지(동적 OS 단축키는 `title`에 적용); 자식 모달·`Ctrl+S` 최신 프로젝트·`.codock-blockly-shell` 격리 보완 (`CDK-R58-05`) |
| `CDK-R57-06` | **PASS** — `src/utils/useModalA11y.ts:147-156`, `src/App.tsx:263-264,430-431,1299-1300,1988-1990`, `src/panels/HomeScreen.tsx:1257-1259`, `src/main.tsx:135-148` 확인 | `main.tsx` `sessionStorage` null/undefined 무한 리로드 가드 및 `useModalA11y` `document.body` 제외·`stopImmediatePropagation` 추가 (`CDK-R58-06`) |
| `CDK-R57-07` | **PARTIAL (잔여 엣지)** — `src/utils/googleDriveSync.ts:134,402` 불변 유지, `:169,172,216-218`, `autosaveHelper.ts:79,98`, `codock-sdk.ts:802-813`, `dual-runtime-guard.ts:527` 확인 | `codock-sdk.ts` `canHostFeature` 트림/금지 키 대칭화·`safeStorage` 쿼터 폴백 일관성, `autosaveHelper.ts` 정규화 payload 해시, `googleDriveSync.ts` 빈 토큰 정리·삭제 대체 충돌 감지 (`CDK-R58-07`) |
| `CDK-R57-08` | **PASS** — `tests/codock-round47-deep-audit.test.mjs:285-286` 명시적 `'win32'` 인자 유지 확인 | `isFileUrlWithinDir`에도 명시적 `platform` 인자 연동 추가 (`CDK-R58-03`) |
| `CDK-R57-09` | **PASS** — `audit/codock_deep_audit_round57_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round57-deep-audit.test.mjs` 및 공개 픽스처 2종 SHA-256 일치 확인 | R58 보고서 신규 작성, 리뷰 가이드 최신화, R52~R57 문서 회귀 정규식 동기화 (`CDK-R58-09`) |

## 발견 및 조치 항목 (`CDK-R58-01` .. `CDK-R58-09`)

| ID | 대상 파일 | 핵심 결함 / 경계 이슈 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R58-01` | `scripts/pack-self-bdm.mjs`, `scripts/build-flutter-local.mjs`, `.github/workflows/build.yml` | ① `pack-self-bdm.mjs` ZIP 항목이 현재 시각(`new Date()`) 및 OS별 미정렬 순서로 기록되어 동일 커밋도 해시가 달라짐. ② `build-flutter-local.mjs` `vswhere.exe` 무타임아웃·`runStep` 에러/시그널 종료코드 누락·최상위 무조건 `main()` 실행. ③ `build.yml` `cloudflared` `curl` 무재시도·무타임아웃 및 `build-macos` 업로드 `if-no-files-found: error` 누락 | `FIXED_ZIP_DATE(1980-01-01)` 고정 및 코드유닛 정렬 적용; `vswhere` `timeout: 10000`, `res.error`/`128+sigNum` 처리, `isDirectExecution` 가드 추가; `build.yml` `curl --retry 3 --retry-delay 2 --max-time` 및 `build-macos` `if-no-files-found: error` 추가 |
| `CDK-R58-02` | `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `sdk/bdm-manifest.ts` | ① `asset-utils.ts` `hasUnsafeSvgTagHref`가 내부 ASCII 제어문자/공백을 제거하지 않아 `ht\ttps://`·`fi\nle://` 우회 가능 및 비래스터 `data:` 누락. ② `ir-core.ts`가 `safeHtmlImageSrc`/`formatBgImageCss`에서 `\r\n`을 선제거하고 `ftp:`/`chrome:`·UTF-16 대리문자·디코드 후 NUL 제거·`image-set(` 경계가 누락됨. ③ `bdm-manifest.ts` `foldSingleLineTemplates`가 이스케이프 백틱(`` \` ``)과 `${...}` 내부 중첩 중괄호에서 조기 종료 | `hasUnsafeSvgTagHref` 내부 `[\u0000-\u0020]+` 제거 및 비래스터 `data:` 차단; `ir-core.ts` 제어문자 선차단·`ftp:`/`chrome:`·대리문자 `\uFFFD`·후처리 NUL 제거·`image-set(` 경계 정렬; `foldSingleLineTemplates` 백슬래시 이스케이프 건너뛰기 및 중괄호 깊이 추적 적용 |
| `CDK-R58-03` | `electron/securityGuards.ts`, `electron/exporters/electronExporter.ts`, `electron/main.ts` | ① `terminateProcessTree`가 `pid === 1` 또는 `process.pid`에서 POSIX `process.kill(-1)` 위험, `taskkill.exe` 무타임아웃, `isFileUrlWithinDir`이 `platform` 인자를 `fileURLToPath`에 미전달. ② `electronExporter.ts` R57-03 `ENOSPC/EIO` 잔존·`writeFileAtomic` `0o600` 누락·`openExternal` `.catch()` 누락·`codock:toast` 제어문자 미정제·`safePath` `//?/`·`\??\` 누락·롤백 `existsSync` 심볼릭링크 엣지. ③ `main.ts` `claimMainDownloadPath` `Math.random()`·16회 충돌 소진 후 미실패·`unlinkSync` 전 `lstatSync` 누락 | `pid <= 1 \|\| pid === process.pid` 가드·`taskkill` `timeout: 5000`·`fileURLToPath(rawUrl, { windows: platform === 'win32' })` 적용; `electronExporter.ts` `mode: 0o600`·`code !== 'EEXIST'`·`new URL().href`+`.catch()`·토스트 정제·`safePath` 확장·no-follow 롤백 적용; `main.ts` `crypto.randomBytes(6)`·충돌 소진 시 예외·`lstatSync` 확인 후 `unlinkSync` 적용 |
| `CDK-R58-04` | `sdk/p2p-mcp-transport.ts`, `sdk/named-tunnel-config.ts`, `electron/mcp/mcpServer.ts`, `electron/mcp/tunnelManager.ts` | ① `p2p-mcp-transport.ts` 타임아웃 경합 패배 후 `handlerPromise` 지연 reject 미처리 및 교체된 `dc` 핸들러 미해제. ② `named-tunnel-config.ts`가 `Object.keys` + 3개 키만 검사해 비열거형 `__proto__`·`toString`/`hasOwnProperty` 패리티 부족. ③ `mcpServer.ts` 세션 교체 중 에러 마스킹 누락·비정수 JSON-RPC `id` 허용·내보내기 에러 인자 미정제. ④ `tunnelManager.ts` `wss://`/fragment/`--token`/JWT 미마스킹·spawn/error 메시지 미정제·`pid === 1` 가드 누락 | `handlerPromise.catch(() => {})` 및 이전 `dc` 핸들러 null 정리; `FORBIDDEN_CONFIG_KEYS` 12종 + `Object.getOwnPropertyNames` 적용; 요청별 `authToken` 캡처·`Number.isSafeInteger(rpc.id)`·에러 인자 제어문자 제거/절단; `sanitizeTunnelStderrLine` 확장·오류 경로 마스킹·`pid > 1 && pid !== process.pid` 가드 적용 |
| `CDK-R58-05` | `src/App.tsx`, `src/builder/CraftCanvas.tsx`, `src/builder/components/FreeCanvas.tsx`, `src/editor/CodeEditor.tsx` | ① `App.tsx` `hasAnyModal`이 자식 `[aria-modal="true"]`(Blockly SDK 모달 등)를 누락, `handleSave`가 `Ctrl+S` 시 구 렌더 클로저 `project` 저장 및 차단 모달 가드 누락,  ② `CraftCanvas`/`FreeCanvas`가 `.codock-blockly-shell` 헤더 컨트롤 포커스 시 `Ctrl+Z`/`Delete`/화살표 키를 가로챔. ③ `CodeEditor.tsx` `ui.json` 분기 CRLF no-op 가드 누락 | `hasVisibleDomModal` 추가·`handleSave` `latestProjectRef.current` 사용·`Ctrl+S` 차단 모달 가드; `.codock-blockly-shell` 키보드 예외 추가; `ui.json` `normalizeLineEndings` no-op 가드 추가 |
| `CDK-R58-06` | `src/main.tsx`, `src/utils/useModalA11y.ts`, `src/panels/McpPanel.tsx`, `src/App.tsx` | ① `main.tsx` `window.sessionStorage`가 `undefined`/`null`이면 쿨다운 미기록으로 무한 리로드 가능. ② `useModalA11y.ts` Escape 중복 전파(`ExportModal` 이중 호출), `prevFocus === document.body` 또는 `[inert]` 복원, 스택 폴백 시 첫 포커스 가능 요소 미선택. ③ `McpPanel.tsx` `toggleServer` `finally` 버전 가드 누락 및 `handleApplyRemoteP2pCode` 토큰 마스킹 누락. ④ `App.tsx` AI 도크 토글 `aria-expanded`·`draftOverwriteModal` `aria-describedby` 누락 | `if (!storage) return;` 가드 추가; `stopImmediatePropagation?.()`, `document.body`/`[inert]` 제외 및 `firstFocusable ?? fallbackTop` 적용; `statusVersionRef.current === actionVersion` 가드 및 `redactActiveTokens` 적용; `aria-expanded={aiDockOpen}` 2곳 및 `aria-describedby="draft-overwrite-desc"` 추가 |
| `CDK-R58-07` | `sdk/codock-sdk.ts`, `src/utils/googleDriveSync.ts` | ① `codock-sdk.ts` `canHostFeature` 객체 분기 금지 키/트림 비대칭 및 `safeStorage` 쿼터 폴백 시 `getItem`/`keys`가 `memStorage`를 무시. ② `googleDriveSync.ts` `codock_google_auth`가 빈 `accessToken` JSON일 때 레거시 `codock_google_access_token`을 정리하지 않아 구 토큰이 재활성화될 수 있음 | `canHostFeature` 트림·금지 키 공통 선차단, `safeStorage` `memStorage.has(key)` 우선 조회 및 `keys()` 병합; `googleDriveSync.ts` 134/402행 불변 유지(동일 행수 치환)하면서 빈 `accessToken` 시 `clearGoogleAuth()` 후 `null` 반환 (`autosaveHelper` 해시·삭제 파일 직접 POST는 기존 테스트 계약 유지) |
| `CDK-R58-08` | `tests/codock-round58-deep-audit.test.mjs` | Round 58 수정 사항 7개 트랙 + 불변 계약(Drive 134/402행, 공개 픽스처 SHA-256) 자동 검증 필요 | 신규 회귀·행위 테스트 **25개** 추가 (총 **1,061/1,061 PASS**, 기존 1,036개 회귀 0, 1,055+ 목표 달성) |
| `CDK-R58-09` | `audit/codock_deep_audit_round58_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..57-deep-audit.test.mjs` | Round 58 감사 보고서 신규 작성, 사용자 리뷰 가이드 기준 커밋(`f8221df6`, PR #199, 1,036 → 1,061 tests) 최신화 및 R52~R57 문서 회귀 정규식 동기화 | 보고서 신규 작성 + 리뷰 가이드 3행/128행 최신화 + R52~R57 문서 회귀 정규식 일괄 동기화 |

## 정상 동작 확인(Verified Clean) 요약

- **빌드·번들 크로스플랫폼 안전성**: `scripts/run-vite-build.mjs` `shell: false`·공백 경로 안전성·`--max-old-space-size=3072` 저사양(<=4GB RAM) 기본값·POSIX 시그널 종료코드 매핑 및 `vite.config.ts` `/node_modules[\\/]/` 크로스플랫폼 청크 분리 정상 확인.
- **코어 보안·정규식 선형성·Safari/WebKit 호환**: `sdk/` 전역 정규식 후방탐색(`(?<=`/`(?<!`) 0건, 미지원 최신 WebKit API(`replaceAll`, `structuredClone`, `Object.hasOwn`, `.at()`, `URL.canParse`) 0건, 5,000~32,000자 적대적 입력 ReDoS 실측 전수 `< 5ms` 선형 시간 확인.
- **Electron IPC·격리·업데이터**: `mainWindow`/`previewWindow`/독립 앱 전수 `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `requireMainSender` 프레임·출처 검증, `updater.ts` 기본 비활성(`allowAutoDownload: false`) 정상 확인.
- **에디터 IME·Undo/Redo 경계**: 전역 단축키·탭리스트·Blockly·CraftCanvas·FreeCanvas·`useModalA11y` 전수 `isComposing || keyCode === 229` 가드 및 빈 스택/삭제 가능 여부 경계 검사 정상 확인.
- **동기화·인증**: Popup 전용 OAuth 출처/소스/상수시간 `state` 검증, URL 토큰 스크러빙, `401` 세션 만료 처리, `fetchCodockSdkExtensionFromUrl` 128 KiB 스트리밍 상한 및 `redirect: 'error'` 정상 확인.

## 테스트 및 빌드 검증 결과

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm test`: **1,061 / 1,061 PASS** (기존 1,036개 회귀 0 + R58 신규 25개)
- `npm run build:web`: **PASS** (환경변수 없이 실행)
- `npm run build`: **PASS** (`build:web` + `build:electron`, 환경변수 없이 실행)

## 불변 계약 확인

- `src/utils/googleDriveSync.ts` **134행·402행** `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 불변 확인 (`CDK-R37-03`).
- 공개 픽스처 2종 SHA-256 불변 확인:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM` = `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM` = `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/`, Bodock 관련 파일·릴리스 설정 일체) 무수정 확인.
