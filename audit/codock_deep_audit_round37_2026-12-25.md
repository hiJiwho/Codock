# Codock Deep Audit Report — Round 37 (2026-12-25)

- **대상 저장소**: `hiJiwho/Codock`
- **작업 브랜치**: `feat/codock-round37-audit`
- **감사 기준 커밋**: `0896f8ab53adb249966d8eefcb50cb932edd078c` (PR #178 스쿼시 머지 후 새 `main`)
- **감사 범위**:
  1. `electron/exporters/flutterBdmExporter.ts` 비동기 `spawn` + `AbortSignal` 취소 전파 전환 및 리소스/자식 프로세스 정리
  2. `src/App.tsx` Google Drive 동기화 in-flight 뮤텍스 및 `src/utils/googleDriveSync.ts` OAuth `state` nonce CSRF/재사용 방어
  3. `src/panels/ExportModal.tsx` 재시도 버튼 클로저 stale state 리팩터링 및 실패 복구 흐름 개선
  4. `src/panels/McpPanel.tsx` / `src/panels/PreviewPane.tsx` 마운트/언마운트 경합 가드, 리스너/타이머 점검 및 `buildError` 전용 UI
  5. Round 36 대규모 변경 교차 회귀 점검 (`SHASUMS256`, `terminateProcessTree`, `mcpServer`, `previewWindow` 격리)

---

## 1. Round 37 수정 내역 (`CDK-R37-01` ~ `CDK-R37-10`)

| ID | 심각도 | 구분 | 대상 파일 | 핵심 수정 내용 |
|---|---|---|---|---|
| **CDK-R37-01** | P1 | R36 이월 | `electron/exporters/flutterBdmExporter.ts`, `tests/codock-round8-audit.test.mjs` | 동기 `execFileSync`/`spawnSync` 4곳을 비동기 `runCompilerProcessAsync`(`spawn` + `AbortSignal`)로 전면 전환. POSIX `detached: true` + `terminateProcessTree(child, 500)`로 장시간 Flutter/EVC 컴파일 중 즉시 프로세스 트리 종료, `windowsHide: true`, stdout/stderr 256 KiB 상한 버퍼링, 종료 시 `abort` 리스너 및 타임아웃 타이머 전량 정리(누수 0건), 임시 디렉터리/부분 산출물 정리 보장. 취약한 로컬 `quoteWinCmdArg`를 제거하고 `securityGuards.buildWindowsCmdCommandLine`(`%VAR%` 및 셸 메타문자 차단)으로 통합. |
| **CDK-R37-02** | P2 | R36 이월 | `src/App.tsx` | `handleSyncToDrive`에 동기 `syncInFlightRef = useRef<boolean>(false)` 뮤텍스 추가(진행 중 중복 호출 시 즉시 안내 후 `false` 반환, `finally`에서 해제, R36 `CDK-R36-10` 반환 계약 유지). 드래프트 마이그레이션 확인 버튼(`codock-draft-migrate-confirm`) 및 Drive 충돌 모달 액션 버튼 3종에 `disabled={driveBusy}` 추가. |
| **CDK-R37-03** | P1 | R36 이월 | `src/utils/googleDriveSync.ts`, `tests/google-drive-oauth-resilience.test.mjs` | CSPRNG(`crypto.getRandomValues` 32바이트 hex) 기반 OAuth `state` nonce 생성(`generateOAuthState`), `sessionStorage` 10분 TTL 저장 및 일회성 소비(`persistOAuthState`, `consumeAndVerifyOAuthState`), 순수 JS 상수시간 비교(`constantTimeEqualStrings`) 구현. `buildGoogleLoginUrl`에 `state`를 부여하고 `consumeOAuthRedirectCallback`·`startGoogleOAuthLogin`(`postMessage`) 양쪽에서 **state 에코 시 strict fail-closed 검증(불일치·만료·대기 state 부재·재사용 거부), 브로커 미에코 시 `console.warn` 후 허용(하위호환, `bodock-login` state 에코 배포 완료 후 strict 전환 예정)** 방식으로 전환(URL 파라미터는 검증 실패 시에도 `replaceState`로 제거). |
| **CDK-R37-04** | P2 | R36 이월 | `src/panels/ExportModal.tsx` | `lastActionRef`의 stale 클로저 저장 방식을 구조화된 `LastExportAction` 디스크립터 + `latestHandlersRef` 미러(`retryLastAction`)로 리팩터링하여 재시도 시 항상 최신 `project`, `enforceDualRuntime`, `selectedPlatforms`, `autoDownloadRuntime`, 컴파일러 상태를 참조하도록 보장. `runGenerationRef` + `isRunCurrent` 세대 가드 도입, 6개 핸들러 시작 시 `setResults([])`로 이전 오류 배너 초기화, preflight 실패 시 `lastActionRef.current = null` 정리, `codock-export-store-pr-bundle-btn`에 `Boolean(dualRuntimeBlockedReason)` 비활성화 보강, 언마운트 시 `abortControllerRef.current = null` 정리. |
| **CDK-R37-05** | P2 | R36 이월 | `src/panels/McpPanel.tsx` | 단조 증가 `statusVersionRef`를 도입하여 초기 마운트 `api.status()` 지연 응답이 이후 `toggleServer()`(`start`/`stop`) 결과를 덮어쓰는 경합 차단. 초기 `api.status()` 오류의 무음 `.catch(() => {})`를 제거해 `lastError`에 표시하고, 클린업 시 `if (typeof unsubscribe === 'function') unsubscribe();` 방어 추가. |
| **CDK-R37-06** | P2 | R36 이월 | `src/panels/PreviewPane.tsx` | 전용 `buildError` 상태 추가 및 `handleRestart`, `handleStop`, `handleScenarioChange`, 프로젝트 전환, 신규 빌드 시작/커밋 시 초기화(실행 로그 `Clear` 버튼으로는 초기화하지 않아 오류 유지). 빈 HTML(`!doc || !doc.trim()`) 반환을 명시적 빌드 오류로 처리하고, 스테이지에 접근성 `role="alert"` 기반 `data-testid="codock-preview-build-error"` 오류 패널과 `다시 시도 (F5)` 버튼 렌더링(`buildError` 활성 시 로딩 스피너 억제). |
| **CDK-R37-07** | P2 | R36 교차 회귀 | `electron/exporters/electronExporter.ts` | `parseElectronShasums256`에서 동일 파일명의 상충하는 중복 해시 엔트리 시 fail-closed(`null`) 반환. `fetchExpectedElectronSha256` 진입 시 pre-aborted `signal` 즉시 검사, `!resp.ok` 본문 `cancel()`, 1 MiB 응답 크기 상한 적용 및 `ensureCachedRuntime` 내 `overallDeadline`/`maxRetries` 기반 재시도 루프 추가. `computeFileSha256`에 `AbortSignal` 전파 추가. `cleanupStaleStagingEntries`에 PID 생존 확인 + 15분 경과 임계치를 적용하여 동시 실행 중인 다른 내보내기의 staging/download 디렉터리 오삭제(TOCTOU) 방지 및 `.backup-*` 정리 포함. |
| **CDK-R37-08** | P2 | R36 교차 회귀 | `electron/securityGuards.ts` | Windows `taskkill` `execFile` 콜백에서 비정상 종료(`err`) 시 프로세스가 살아있으면 `child.kill('SIGKILL')` 폴백 실행. POSIX `terminateProcessTree` 중복 호출 시 `WeakMap<ChildProcess, Timeout>`으로 `SIGKILL` 에스컬레이션 타이머 및 `exit` 리스너 중복 등록 방지. |
| **CDK-R37-09** | P2 | R36 교차 회귀 | `electron/mcp/mcpServer.ts` | `OPTIONS` 처리보다 앞서 `isAllowedHostHeader` 검증 수행(비허용 `Host`의 `OPTIONS /mcp` 403 차단), 루프백 포트 범위(`1..65535`) 검증 추가, `CODOCK_MCP_ALLOWED_ORIGINS` URL origin 정규화(대소문자·후행 슬래시 내성), 비객체/배열/null `rpc.params` 요청을 HTTP 400 + JSON-RPC `-32602`(`Invalid params`)로 거부, 손상 프로젝트 격리 파일명에 랜덤 hex 접미사(`Date.now()-<hex>`) 추가하여 동일 밀리초 덮어쓰기 방지. |
| **CDK-R37-10** | P2 | R36 교차 회귀 | `electron/main.ts` | `previewWindow` `closed` 이벤트에서 `previewSession.clearStorageData()`를 호출해 동일 비영구 파티션(`codock-preview-isolated`) 재사용 시 프로젝트 간 스토리지 잔존 차단. `before-quit`에서 `activePreviewDir` 삭제 전 열린 `previewWindow`를 먼저 종료. |

---

## 2. R36 교차 회귀 검증 완료 (이상 없음)

- `parseElectronShasums256` CRLF/`*` 바이너리 마커/대문자 hex/`../` 경로 탈출 차단 및 `verifyRuntimeArchiveSha256` `timingSafeEqual` 비교.
- `extractZipFileToDir` 스트리밍 바이트 상한, symlink 선제 검증/unlink, `ensureCachedRuntime` 백업-롤백 원자적 교체.
- `terminateProcessTree` 비유효 PID(`<= 0`, `NaN`) 차단 및 `tunnelManager`/`antigravityBridge` POSIX `detached: true` 설정.
- `mcpServer` `Origin: null` 거부, `Content-Type: application/json; charset=utf-8` 허용 및 비-JSON `415`, 5 MiB 본문 상한, 격리 파일 10개 로테이션.
- `previewWindow` `will-download` 리스너 쌍 해제, `will-navigate`/`will-redirect`/`will-frame-navigate`/`setWindowOpenHandler` 차단, `isQuitting`/`assertNotQuitting` 가드.

---

## 3. 검증 결과

- `npm run typecheck`: **PASS**
- `npm run build:electron`: **PASS**
- `npm test`: **PASS** (748/748 pass, 137 suites, 0 fail, 0 skipped — `tests/codock-round37-audit.test.mjs` 11개 회귀 테스트 포함)
- **공개 `.flutter.BDM` 픽스처 무결성 (SHA-256 유지)**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
