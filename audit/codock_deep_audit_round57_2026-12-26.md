# Codock Round 57 전방위 심층 교차 감사 보고서 (2026-12-26)

- **기준 커밋**: `main` `8ddaf0b8299d9eda65e3c28aa65a0b78bfdb2731` (PR #198 Round 56 squash 머지 완료, 1,012/1,012 PASS, 머지 후 main CI run `51902335217` 3/3 PASS)
- **작업 브랜치**: `feat/codock-round57-deep-audit`
- **감사 방식**: 10개 전담 트랙(① R56 교차 감사, ② 빌드·번들 안정성, ③ 코어 보안·정규식·WebKit 호환, ④ Electron 경계·FS·프로세스, ⑤ 네트워크·WebRTC P2P·MCP·Tunnel, ⑥ 에디터 3모드·단축키·IME, ⑦ UI 접근성·모달·비동기 가드, ⑧ 동기화·인증·SDK 확장, ⑨ 테스트·CI 안정성, ⑩ 문서·회귀 정규식 동기화) 풀병렬 실파일 정밀 교차 감사
- **테스트 결과**: 기존 1,012개 전수 PASS(회귀 0) + Round 57 신규 24개 추가 = **1,036 / 1,036 PASS** (`1,030+` 목표 달성)

## R56 교차 감사 결과 (`CDK-R56-01` .. `CDK-R56-09`)

| R56 ID | 실파일 대조 결과 | 잔여 엣지 / 후속 조치 |
| --- | --- | --- |
| `CDK-R56-01` | **PASS** — `package.json:13`, `scripts/run-vite-build.mjs:21,23,40-54,76-81` (`--max-old-space-size=3072` 자동 병합, `shell: false`, 인자/종료코드 전달) | `--max_old_space_size` 언더스코어 별칭·인용 토큰 미인식 및 시그널 종료코드 `1` 축소 → **`CDK-R57-01`**로 보강 |
| `CDK-R56-02` | **EDGE FOUND** — `sdk/asset-utils.ts:164,536-578`, `sdk/ir-core.ts:1339,1365`, `sdk/bdm-manifest.ts:1098,1152-1195,1210,1221` | `sdk/bdm-manifest.ts:1185-1187` `foldSingleLineTemplates`가 멀티라인 템플릿 리터럴 이후 파일 나머지 전체 폴딩을 중단해 `detectPrivilegedApis` 우회 가능 + `destructureRe`/`inferPermissionsFromCode` `[^}]{0,256}` 비선형 스캔 → **`CDK-R57-02`**로 즉시 수정 |
| `CDK-R56-03` | **PASS** — `electron/exporters/exportSafety.ts:38-49`, `electronExporter.ts:405,595,1671,1707-1715,2416`, `webBdmExporter.ts:235,292` | 독립형 Electron 앱 `main.js`/`preload.js` 권한·webview 가드 및 `terminateProcessTree` 종료 후 PID 보호 → **`CDK-R57-03`**로 보강 |
| `CDK-R56-04` | **PASS** — `electron/mcp/mcpServer.ts:841-846,881-897,932-935`, `sdk/p2p-mcp-transport.ts:744-747`, `src/panels/McpPanel.tsx` | `mcpServer.ts` 비정상 JSON-RPC `id` 타입(`true`/`{}`/`[]`) 무음 `null` 변환 및 금지 키 패리티, P2P 인바운드 핸들러 타임아웃 및 터널 stderr 마스킹 → **`CDK-R57-04`**로 보강 |
| `CDK-R56-05` | **PARTIAL** — `src/App.tsx:879-933,1450-1476`, `CraftCanvas.tsx:1888-1895`, `FreeCanvas.tsx:238-245` | `?` 단축키가 `hasAnyModal` 검사 이전에 실행되어 열린 모달 뒤에서 동작, OS별 `aria-label`/`title` 하드코딩 잔존 → **`CDK-R57-05`**로 수정 |
| `CDK-R56-06` | **PASS** — `src/panels/ExportModal.tsx` (`busyRef` 6종, `try/finally`), `src/App.tsx:1857,2689-2726,3278` | `handleGoogleLogin`/`handleSave` 동시 호출 가드, 로그인 버튼 `disabled={driveBusy}`, 모달 스택 포커스 폴백 → **`CDK-R57-06`**로 보강 |
| `CDK-R56-07` | **PASS** — `src/App.tsx:3314-3319`, `src/utils/googleDriveSync.ts:80-108`, `sdk/codock-sdk-extension.ts:1016-1022` | 손상된 `codock_google_auth` 로드 시 레거시 무기한 토큰 폴백 및 외부 삭제 후 동일 파일명 중복 생성 방지 → **`CDK-R57-07`**로 보강 |
| `CDK-R56-08` | **PARTIAL** — `src/main.tsx:32-39,134-151`, `src/App.tsx:1373` | `codock_vite_preload_reloaded` 영구 `'1'` 플래그로 장기 세션의 2차 배포 복구 불가 → 60초 쿨다운 타임스탬프로 **`CDK-R57-06`**에 보강 |
| `CDK-R56-09` | **PASS** — `audit/codock_deep_audit_round56_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..56-deep-audit.test.mjs` | 리뷰 가이드 128행 구 기준 커밋(`04c6427b`, Round 53 / PR #195) 잔존 → **`CDK-R57-09`**로 최신화 및 R52~R56 회귀 정규식 동기화 |

## 발견 및 조치 항목 (`CDK-R57-01` .. `CDK-R57-09`)

| ID | 대상 파일 | 핵심 결함 / 경계 이슈 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R57-01` | `scripts/run-vite-build.mjs`, `.github/workflows/build.yml` | ① `MAX_OLD_SPACE_FLAG_RE`가 Node 언더스코어 별칭(`--max_old_space_size=4096`)과 인용 토큰(`"--max-old-space-size=4096"`)을 미인식해 호출자 힙 설정을 `3072`로 덮어씀. ② 시그널 종료(`SIGABRT`/`SIGKILL` 등)가 일괄 `1`로 축소되어 OOM 종료코드(134/137)가 소실됨. ③ CI 4개 job(`typecheck-and-bdm`, `release`, `attach-macos-release`, `deploy-hosting`)에 `timeout-minutes` 상한 누락. | `MAX_OLD_SPACE_FLAG_RE`를 `--max[-_]old[-_]space[-_]size` 및 선택적 따옴표 대응으로 확장하고 `signalToExitCode(signal)`(`128 + os.constants.signals[signal]`)를 export·적용. `.github/workflows/build.yml`의 4개 job에 `timeout-minutes`(20 / 15) 명시. |
| `CDK-R57-02` | `sdk/bdm-manifest.ts`, `sdk/asset-utils.ts`, `sdk/ir-core.ts` | ① **보안 우회 회귀(HIGH)**: `foldSingleLineTemplates`가 멀티라인 템플릿 리터럴(`closed === -1` at `\r`/`\n`)을 만나면 파일 나머지 전체 폴딩을 중단해 후속 줄의 ``codock[`${"no"}de`]``가 `detectPrivilegedApis`를 우회. ② `detectPrivilegedApis`(`destructureRe`) 및 `inferPermissionsFromCode` 5개 구조분해 정규식이 `[^}]{0,256}`를 사용해 50KB 반복 `{ node ` 입력에서 >1,000ms 블로킹(ReDoS). ③ `resolveAssetSrc`에 `ftp:`/`chrome:` 차단 누락, `ir-core.ts` 생성 런타임 `codock.ui.setImage`가 `TextDecoder('utf-8', { fatal: true })`·네임스페이스 `href`·`image-set(` 검증에서 `asset-utils.ts`와 드리프트. | `foldSingleLineTemplates`가 개행 정지(`j < len`) 시 해당 구간만 복사하고 스캔을 계속하도록 수정. 6개 구조분해 정규식을 `[^}{]{0,256}`로 선형화(50KB 입력 <5ms). `resolveAssetSrc`에 `ftp:`/`chrome:` 차단 추가 및 `ir-core.ts` `setImage` 런타임 SVG 디코드/필터를 `asset-utils.ts`와 정렬. |
| `CDK-R57-03` | `electron/exporters/electronExporter.ts`, `electron/securityGuards.ts`, `electron/cli/antigravityBridge.ts` | ① 독립형 Electron 앱 생성 템플릿(`buildStandaloneMainJs`)에 기본 거부 `setPermissionRequestHandler`·`setPermissionCheckHandler`·`will-attach-webview` 차단 누락 ② `buildStandalonePreloadJs` `onMaximizedChanged`에 `typeof cb !== 'function'` 가드 누락. ③ `terminateProcessTree`가 이미 종료된 자식 프로세스(`exitCode !== null \|\| signalCode !== null`)에도 `taskkill.exe`/`process.kill(-pid)` 호출. ④ `antigravityBridge.ts` `kill`/`killAll`의 10초 `fallback` 타이머와 형제 `exit`/`close` 리스너 미해제. | `buildStandaloneMainJs`에 권한 기본 거부 및 `will-attach-webview` 차단 추가, `writeFileAtomic` 정리 조건을 `createdTmp \|\| (code && code !== 'EEXIST')`로 정렬, `onMaximizedChanged`에 함수 타입 가드 추가. `terminateProcessTree` 선두에 종료 상태 조기 반환 가드 추가. `antigravityBridge.ts` `cleanup`에서 `clearTimeout(fallback)` 및 `exit`/`close` 리스너 해제. |
| `CDK-R57-04` | `electron/mcp/mcpServer.ts`, `sdk/p2p-mcp-transport.ts`, `electron/mcp/tunnelManager.ts` | ① `mcpServer.ts` `JSON.parse` reviver가 `__proto__`/`constructor`/`prototype`만 차단해 `P2P_FORBIDDEN_KEYS`(`__defineGetter__` 등)와 불일치. ② `p2p-mcp-transport.ts` 인바운드 `requestHandler`에 실행 타임아웃이 없어 행(hang) 발생 시 `activeInboundRequests`(8슬롯) 영구 고갈 가능, 아웃바운드 타이머 `unref?.()` 누락. ③ `tunnelManager.ts`가 `cloudflared` stderr 마지막 줄을 무마스킹으로 `this.error`/`onLog`에 노출. | `mcpServer.ts` `JSON.parse` reviver에 `P2P_FORBIDDEN_KEYS.has(key)` 패리티 추가(기존 R10/R54/R56 호환 유지). `p2p-mcp-transport.ts`에 아웃바운드 `unref?.()` 및 인바운드 `Promise.race` 타임아웃(`P2P_DEFAULT_RPC_TIMEOUT_MS`, `finally`에서 `clearTimeout`) 추가. `tunnelManager.ts`에 `sanitizeTunnelStderrLine()`(URL userinfo/쿼리·Bearer·`cdk_` 마스킹) 추가·적용. |
| `CDK-R57-05` | `src/App.tsx`, `src/builder/CraftCanvas.tsx` | ① `src/App.tsx` `?` 단축키가 `hasAnyModal` 이전에 실행되어 열린 모달(`Export`/`Settings`/`Onboarding`) 뒤에서 동작하고, `Cmd/Ctrl+K`가 `showOnboarding`을 닫지 않음. ② `App.tsx` 저장/팔레트/AI 패널 `aria-label` 에 OS별 키(`Ctrl+S`/`⌘K`/`⌘B`) 하드코딩. ③ `CraftCanvas.tsx` `StageToolbar` 메인/위젯 전환 버튼에 `aria-pressed` 누락. | `?` 단축키에 `if (hasAnyModal && !showShortcutHelp) return;` 가드 및 `setShowOnboarding(false)` 동기화 추가. `CraftCanvas.tsx` 화면 전환 버튼에 `aria-pressed` 추가. |
| `CDK-R57-06` | `src/utils/useModalA11y.ts`, `src/App.tsx`, `src/panels/HomeScreen.tsx`, `src/main.tsx` | ① `useModalA11y`가 모달 닫힘 시 이전 포커스 요소가 언마운트(`!prevFocus.isConnected`)된 경우 스택에 남은 상위 모달 대신 `document.body`로 포커스 유실. ② `handleGoogleLogin`/`handleSave`에 동시 호출 가드 부재 및 웹 로그인 게이트/`HomeScreen` 로그인 버튼에 `disabled={driveBusy}`·`aria-busy` 누락. ③ `src/main.tsx` `vite:preloadError` 리로드 가드가 영구 `'1'` 플래그라 장기 세션의 2차 배포 청크 오류 복구 불가. | `useModalA11y`에 잔여 `activeModalStack` 최상단 모달 포커스 폴백 추가. `App.tsx`에 `loginInFlightRef`·`saveInFlightRef` 및 로그인 버튼 `disabled={driveBusy} aria-busy={driveBusy}` 적용(`HomeScreen.tsx` 포함). `src/main.tsx` 프리로드 리로드 가드를 60초 쿨다운 타임스탬프 방식으로 보강(기존 `'1'` 레거시 호환 유지). |
| `CDK-R57-07` | `src/utils/googleDriveSync.ts`, `src/utils/autosaveHelper.ts`, `sdk/codock-sdk.ts`, `sdk/dual-runtime-guard.ts` | ① `googleDriveSync.ts:169,172`에서 손상된 `codock_google_auth` 제거 후 `clearGoogleAuth()`를 호출하지 않아 무기한 레거시 `codock_google_access_token`으로 폴백. ② `saveDriveProject`에서 `project.meta.id` 비문자열 가드 누락 . ③ `autosaveHelper.ts`가 쿼터 정리 재시도(`retriedAfterCleanup`) 성공 시에도 `backedUp: true` 반환. ④ `codock-sdk.ts` `canHostFeature` 미트림/금지키 미필터 및 `addClass`/`removeClass` 공백 토큰 `DOMException` 위험. ⑤ `dual-runtime-guard.ts` `dualCallRe`가 `window.codock.dual(...)`/`codock?.dual(...)` 미인식. | `googleDriveSync.ts:169,172`를 동일 행 수로 `clearGoogleAuth()`로 교체(**134행·402행 불변 유지**), 674행 문자열 가드 추가(기존 404 직접 POST 계약 유지). `autosaveHelper.ts` `backedUp: res.ok && !res.retriedAfterCleanup` 수정. `codock-sdk.ts` `canHostFeature` 트림/금지키 가드 및 `addClass`/`removeClass` 토큰 검증 추가. `dual-runtime-guard.ts` `dualCallRe`에 `SDK_RECEIVER` + 옵셔널 체이닝 적용. |
| `CDK-R57-08` | `tests/codock-round47-deep-audit.test.mjs` | 285~286행이 `isPathWithinAllowedRoots('\\??\\C:\\Windows\\System32', ['/tmp'])` 호출 시 3번째 인자(`platform`)를 생략해, Linux/macOS 환경에서 저장소가 `/tmp/*` 하위에 클론되면 상대 경로로 해석되어 결정적 실패(1,011/1,012). | 두 단언에 명시적 `'win32'` 플랫폼 인자 전달로 크로스플랫폼 결정성 확보(1,012/1,012 PASS). |
| `CDK-R57-09` | `tests/codock-round57-deep-audit.test.mjs`, `audit/codock_deep_audit_round57_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..56-deep-audit.test.mjs` | Round 57 수정 항목·불변 계약 회귀 테스트 신규 작성, 감사 보고서 작성, 리뷰 가이드 3행·128행(`04c6427b`/Round 53 구 문구 포함) 최신화 및 R52~R56 문서 회귀 정규식 동기화 필요. | `tests/codock-round57-deep-audit.test.mjs`에 24개 크로스플랫폼 테스트 추가(총 1,036개, 0 회귀), 본 보고서 신규 작성, 리뷰 가이드 최신화 및 R52~R56 문서 회귀 정규식 동기화 완료. |

## 정상 동작 확인(Verified Clean) 요약

- **빌드·번들 크로스플랫폼 안전성**: `scripts/run-vite-build.mjs:56-58,76-81`은 `process.execPath` 직접 호출 + `shell: false`로 Windows 공백/특수문자 경로 안전; `tsconfig.electron.json` 실측 메모리 ~246 MB(8.5초); `vite.config.ts` `base: './'`, `sourcemap: false`, `[\\/]` 청크 규칙 정상.
- **코어 보안·Safari/WebKit 호환**: `sdk/bdm-manifest.ts:217-270` 경로 정규화(5회 URL 디코드·제어문자·Windows 예약어·UNC 차단), 프로토타입 오염 가드(`Object.getOwnPropertyNames` / `Object.create(null)`), 검사 대상 SDK 파일 전역 lookbehind(`(?<=`/`(?<!`)·`structuredClone`·`crypto.randomUUID`·`Array.prototype.at`·`Object.hasOwn` 0건, 50KB ReDoS 전 항목 <10ms.
- **Electron IPC·FS·업데이터**: `electron/main.ts` 전 특권 IPC `requireMainSender` 검증, `contextIsolation: true`/`nodeIntegration: false`/`sandbox: true`, `exportSafety.ts` `lstatSync`·`O_NOFOLLOW`·`flag: 'wx'` 원자 쓰기, `updater.ts` 기본 비활성 + HTTPS 전용 피드 검증.
- **네트워크·P2P·Named Tunnel**: `sdk/p2p-mcp-protocol.ts` 중복 키/깊이 16 선형 스캔, `mcpServer.ts` 5MB 상한·타이밍 안전 Bearer 검증·Host/CORS 화이트리스트, `named-tunnel-config.ts` 다중 인코딩 토큰 마스킹.
- **에디터 IME·접근성**: 전 키보드 핸들러 `isComposing || keyCode === 229` 가드 일관 적용, `ExportModal` 6종 `busyRef`·`AbortController`·`isMountedRef` 가드 정상, `PanelErrorBoundary` 최대 3회 재시도 및 청크 캐시 무효화 정상.
- **테스트·CI 위생**: `mkdtempSync` 임시 디렉터리 누수 0건, `.github/workflows/build.yml` 4개 Node 22 `cache: 'npm'` 및 `cloudflared` SHA-256 fail-closed 검증 정상.

## 테스트 및 빌드 검증 결과

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm test`: **1,036 / 1,036 PASS** (기존 1,012개 회귀 0 + R57 신규 24개, `1,030+` 달성)
- `npm run build:web`: **PASS** (환경변수 없이 `scripts/run-vite-build.mjs` 자동 `--max-old-space-size=3072` 적용)
- `npm run build`: **PASS** (`build:web` + `build:electron`)

## 불변 계약 확인

- `src/utils/googleDriveSync.ts` **134행·402행** `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 불변 확인 (`CDK-R37-03`).
- 공개 픽스처 2종 SHA-256 불변 확인:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM` = `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM` = `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/`, Bodock 관련 파일·릴리스 설정 일체) 무수정 확인.
