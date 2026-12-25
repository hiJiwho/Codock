# Codock Deep Audit — Round 42 (2026-12-25)

- **기준 커밋**: `main` = `4dca264d8ea6c51f24f18b571f3ff1de8ce152d8` (PR #183, Round 41 스쿼시 머지)
- **작업 브랜치**: `feat/codock-round42-audit`
- **감사 방식**: 8개 병렬 읽기 전용 서브에이전트(R41 19파일 교차 회귀, `electron/main.ts`·`updater.ts`, `electron/exporters/`, `electron/mcp/`·`cli/`, `sdk/` 코드젠·IR·CLI, `sdk/` 보안·매니페스트·복원력, `src/` App·Drive Sync·프리뷰, `src/panels/`·`builder/`·`tests/` CRLF) 심층 감사 + 실기 Windows 검증 피드백(`CDK-R42-11`) 반영.
- **중요 보존 사항 (`CDK-R37-03`)**: 라이브 OAuth 브로커 `login.bodock.753210.xyz` 가 아직 `state` 를 에코하지 않으므로(Bodock PR #333 미배포, `FIREBASE_SERVICE_ACCOUNT_JIWHOSBOARDEST` 미설정), `src/utils/googleDriveSync.ts` 의 하위호환 OAuth `state` 처리(`console.warn` 후 계속 진행)는 **일절 변경 없이 그대로 유지**함.

---

## 1. Round 41 (PR #183) 이월 항목 및 교차 회귀 점검 결과

| 구분 | 대상 | 점검 결과 및 Round 42 조치 |
|---|---|---|
| R41 미완 보완 #1 | `electron/main.ts` (`injectPreviewCspMeta`), `electron/exporters/electronExporter.ts` (`injectStandaloneCspMeta`) | `<!-- <head> --><html>...` 주석 내부 삽입은 R41/R42 에서 차단되었으나, `injectStandaloneCspMeta` 의 `<meta http-equiv="Content-Security-Policy">` 조기 반환과 `injectPreviewCspMeta` 의 `<script>`/`<style>`/`<textarea>`/`<title>`·약식/미닫힘 주석 마스킹 누락이 확인 → `CDK-R42-02`·`CDK-R42-11` 에서 양쪽 함수 모두 표준/약식/미닫힘 주석 및 Raw-text 태그 마스킹으로 통일 |
| R41 미완 보완 #2 | `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `src/builder/components/index.tsx` | R41 SVG 살균 이후에도 `<!DOCTYPE>`/`<!ENTITY>`/`<?xml-stylesheet>`/외부 `<image href="https://...">`/CSS 주석·16진수 이스케이프/잘못된 UTF-8 바이트/엔티티 인코딩 스킴 우회가 가능하고, `ir-core` `setImage` 에 엔티티·CSS 디코딩이 누락 → `CDK-R42-04` 에서 일괄 마감 |
| R41 미완 보완 #3 | `sdk/bdm-manifest.ts`, `sdk/dual-runtime-guard.ts` | R41 에서 `Reflect.get` 을 추가했으나 `window['codock']` 브래킷 대상·`Object.getOwnPropertyDescriptor`·문자열 연결(`'n' + 'ode'`)·줄바꿈 이스케이프·확장 Node 내장 모듈(`worker_threads`/`vm`/`dns`/`http2` 등)이 미탐지이며, `dual-runtime-guard` 에 후위 `++`/`--` 뒤 나눗셈(`/`)이 정규식 리터럴로 오인되는 버그 존재 → `CDK-R42-05` 에서 수정 |
| R41 실기 Windows 결함 | `electron/mcp/mcpServer.ts`, `electron/exporters/electronExporter.ts`, `electron/exporters/flutterBdmExporter.ts` | Windows Node(v22.24.0 등)에는 `fs.constants.O_NOFOLLOW` 가 정의되지 않아 `?? 0` 으로 평가되고 심볼릭 링크를 그대로 추적함 → `CDK-R42-11` 에서 열기 전 `fs.lstatSync` 심볼릭 링크 거부 + `fs.realpathSync` 경계 검증(Windows 대소문자 정규화) + 열기 후 `fstatSync` `dev`/`ino` 일치 검증을 전수 적용 |
| R41 교차/CI 회귀 | `tests/studio-sync-undo-widget-fixes.test.mjs`, `tests/codock-round24-audit.test.mjs` | 고정 길이 슬라이스가 Windows CRLF 체크아웃에서 경계 밖으로 밀려 실패 → `CDK-R42-10` 에서 `\r\n` 정규화 + 구조적 경계 슬라이스로 교체 |
| R41 이월 유지 | `CDK-R37-03` (`src/utils/googleDriveSync.ts`) | Bodock PR #333 라이브 배포 전까지 하위호환 유지 필수 — `git diff src/utils/googleDriveSync.ts` 빈 diff 확인 완료 |

---

## 2. 발견 및 수정 항목 (`CDK-R42-01` .. `CDK-R42-11`)

| ID | 심각도 | 수정 파일 | 내용 요약 |
|---|---|---|---|
| **CDK-R42-01** | P1 | `electron/main.ts`, `electron/updater.ts` | `shell:openPath` 에서 macOS `.app`/`.bundle` 등 번들 디렉터리를 `shell.openPath` 대신 `shell.showItemInFolder` 로 안전하게 표시; `setWindowOpenHandler` 의 `shell.openExternal(url)` 에 `.catch()` 추가; `resolveSafeWorkspaceDir` 에서 `fs.mkdirSync` 직후 `fs.realpathSync` 경계 재검증; `workspace:saveProject`, `workspace:saveRecoverySnapshot`, `export:electronApp`, `mcp:start` IPC 인자 엄격화; `updater.ts` 에 `autoUpdater.allowDowngrade = false` 명시 |
| **CDK-R42-02** | P1 | `electron/exporters/electronExporter.ts`, `electron/exporters/flutterBdmExporter.ts` | **[R41 미완 보완]** `injectStandaloneCspMeta` 조기 반환 제거 및 `<script>`/`<style>`/`<textarea>`/`<title>`·약식/미닫힘 주석 마스킹; 런타임 및 `SHASUMS256.txt` 다운로드 시 최종 리디렉트 `https:` 강제; `parseContentRange` 범위 검증(`end >= start`, `end < total`) 및 HTTP `206` 의 `Content-Range` 누락 시 초기화·재시도; `extractZipFileToDir` 및 생성 `main.js` `safePath` 에 Windows 예약 장치명/ADS(`:`)/후행 점·공백 차단; 생성 `main.js` `readKv()` `ENOENT` 외 에러 전파, `writeFileAtomic` `crypto.randomBytes(8)` + `flag: 'wx'`, `onHeadersReceived` 비어 있지 않은 CSP 값 검증; `flutterBdmExporter.ts` 에서 `if (opts.signal?.aborted)` 조기 반환 이전에 `child.once('error')` 등록 |
| **CDK-R42-03** | P1 | `electron/mcp/mcpServer.ts`, `electron/mcp/tunnelManager.ts`, `electron/cli/antigravityBridge.ts` | `mcpServer`: 인증 시점 `authSeq`/`authWorkspace` 캡처 후 `dispatchRpc` 직전 재검증으로 비동기 바디 수신 중 폐기 토큰/교체 워크스페이스 TOCTOU 차단, `saveProjectToDir` 에 `MAX_WORKSPACE_PROJECT_BYTES` 상한 적용, `handleHttp` 동기 `fs.statSync` 제거(`tunnel.getUrl()`). `tunnelManager`: `getUrl()` 캐시 메서드 추가 및 `stdout`/`stderr` error 리스너 등록. `antigravityBridge`: 민감 환경변수(`CODOCK_*`, `NODE_OPTIONS`, `ELECTRON_RUN_AS_NODE`, `CLOUDFLARED_BIN`) 제거, 종료 중 프로세스(`terminating`) 세션 한도 합산, `stdout`/`stderr` error 리스너 등록, 비-셸 명령 인자의 `CR`/`LF`/`NUL` 차단 및 개수/길이 상한 적용 |
| **CDK-R42-04** | P1 | `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `src/builder/components/index.tsx` | **[R41 미완 보완]** `isSafeAssetDataUri`: `<!doctype`, `<!entity`, `<?xml-stylesheet`, 외부 `<image href="https://...">`, CSS `/*...*/` 주석·16진수 이스케이프, 중간 `=` 패딩 Base64, Node 측 fatal UTF-8 `TextDecoder` 검증 추가; `resolveAssetSrc`: 엔티티 인코딩 `javascript:` 및 `file:`/`blob:`/`filesystem:`/`electron:` 스킴 차단; `ir-core.ts` (`codock.ui.setImage`): 3패스 XML 엔티티 + CSS 이스케이프 디코딩 및 compact 스킴 검증 보강; `toSafeCssBgUrl`: 미해석 `asset:` 차단 및 `isSafeAssetDataUri` 통과 안전한 SVG 허용 |
| **CDK-R42-05** | P1 | `sdk/bdm-manifest.ts`, `sdk/dual-runtime-guard.ts` | **[R41 미완 보완]** `bdm-manifest.ts`: 브래킷 전역 대상 `Reflect.get`/`Object.getOwnPropertyDescriptor` 탐지, `normalizeCodeForSecurityScan` 줄바꿈 이스케이프·유니코드/16진수/8진수 이스케이프·문자열 연결 폴딩(`'n' + 'ode'`) 추가, Node 내장 모듈 차단 목록 확장(`http2`/`dgram`/`dns`/`tls`/`worker_threads`/`cluster`/`vm`/`inspector`/`module`); `dual-runtime-guard.ts`: `buildMaskedCode` 후위 `++`/`--` 뒤 나눗셈(`/`) 정규식 오탐 해소, `Reflect.get`/`Object.getOwnPropertyDescriptor`/`codockDesktop` 및 단면 `if (codock.env.isBdm)` 내부 브래킷 호스트 API 탐지 추가 |
| **CDK-R42-06** | P2 | `sdk/flutter-logic-codegen.ts`, `sdk/ir-core.ts`, `sdk/codock-sdk.ts`, `sdk/codock-cli.mjs` | `flutter-logic-codegen.ts`: `?.` 옵셔널 체이닝 `MemberExpr` 에 `optional: true` 보존하여 null-safe Dart 방출 및 동적 `_startInterval` 최소 간격 `16ms` 클램프; `ir-core.ts`: `codock.event.on` 이 해제 함수 반환; `codock-sdk.ts`: `sysApi.call` `action` 의 `.`/`..`/슬래시/제어문자 차단; `codock-cli.mjs`: `--platforms` 생략 시에도 위치 인자 `outDir` 반영 |
| **CDK-R42-07** | P2 | `sdk/project-resilience.ts`, `sdk/conversion-rules.ts` | `project-resilience.ts`: 파싱된 `uiJson`/`widgetUiJson` 내부 `__proto__`/`constructor`/`prototype` 키 제거 및 `stripForbiddenKeysDeep` 에 `MAX_SANITIZE_NODES = 10_000` DAG 노드 예산 도입; `conversion-rules.ts`: 레거시 `projectKind === undefined` 조기 반환 이전에 `target` 허용 목록(`VALID_EXPORT_TARGETS`) 검증 |
| **CDK-R42-08** | P1 | `src/App.tsx`, `src/utils/sandboxedPopupPreview.ts` | `App.tsx`: `handleOpenDriveProject` 에서 `syncInFlightRef`/`syncGenRef` 초기화 및 `catch` 의 `projectLoadGenRef` 가드, `handleSyncToDrive`·`handleSave` 에 `projectLoadGenRef` 가드 및 `handleSave` 의 `lastWrittenDraftHashRef` 동기화, `handleRunPopup` 에 `popupRunGenRef` 경합 가드, MCP `onProjectMutated` 에서 `projectSessionId`/`activeProjectSessionIdRef` 증가; `sandboxedPopupPreview.ts`: 방어 심층 `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />` 삽입 |
| **CDK-R42-09** | P2 | `src/builder/CraftCanvas.tsx`, `src/panels/ExportModal.tsx`, `src/utils/uiTreeUtils.ts` | `CraftCanvas.tsx`: `NumInput` 유한 `[min, max]` 클램프 및 `Ctrl+D` `FreeItem` `x`/`y` `Number.isFinite` 가드; `ExportModal.tsx`: 모든 비동기 내보내기 분기 및 `catch` 에 `isRunCurrent(requestId, signal, gen)` 일관 적용; `uiTreeUtils.ts`: `uiJson` 크기(5MB), 엔트리 수(2000), `typeName` 길이(64자) 상한 추가 |
| **CDK-R42-10** | P2 | `tests/studio-sync-undo-widget-fixes.test.mjs`, `tests/codock-round24-audit.test.mjs` | Windows CRLF 체크아웃에 취약한 고정 길이 슬라이스(`openFolderIdx + 600`, `start + 1800` 등)를 `\r\n` 정규화 + 구조 경계 슬라이스로 교체 |
| **CDK-R42-11** | P1 | `electron/mcp/mcpServer.ts`, `electron/exporters/electronExporter.ts`, `electron/exporters/flutterBdmExporter.ts`, `electron/main.ts` | **[실기 Windows 검증]** Windows Node(`O_NOFOLLOW` 미정의 → `0`)에서 심볼릭 링크를 추적하는 결함 수정: `mcpServer.ts` `readRegularFileUtf8`, `electronExporter.ts` `readRegularUtf8Bounded`(`readKv`·`codock:nodeReadFile`), `flutterBdmExporter.ts` `outEvc` 읽기에 열기 전 `fs.lstatSync` 심볼릭 링크 거부 + `fs.realpathSync` 루트 경계 검증(Windows 대소문자 정규화) + 열기 후 `fstatSync` `dev`/`ino` 일치 검증 적용; `main.ts` `injectPreviewCspMeta` 및 `electronExporter.ts` `injectStandaloneCspMeta` 모두 표준/약식/미닫힘 주석과 Raw-text(`<script>`/`<style>`/`<textarea>`/`<title>`) 마스킹으로 정합화 |

---

## 3. 검증 결과

- `npm ci`: 통과 (502 packages)
- `npm run typecheck`: 통과 (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: 통과
- `npm test`: 전체 통과 (**810 / 810 pass**, 141 suites, `tests/codock-round42-audit.test.mjs` 신규 13개 테스트 포함 — **800+ 테스트 돌파**)
- 공개 `.flutter.BDM` 픽스처 SHA-256 무결성 확인:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM` = `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (일치)
  - `tests/fixtures/smoke-app.flutter.BDM` = `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (일치)
- `CDK-R37-03` 보존 확인: `git diff src/utils/googleDriveSync.ts` 비어 있음 (변경 없음)
