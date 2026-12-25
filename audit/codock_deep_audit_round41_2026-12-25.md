# Codock Deep Audit — Round 41 (2026-12-25)

- **기준 커밋**: `main` = `e50273d481fd29c416d3a6e61b2fe8cb7555a4c5` (PR #182, Round 40 스쿼시 머지)
- **작업 브랜치**: `feat/codock-round41-audit`
- **감사 방식**: 8개 병렬 읽기 전용 서브에이전트(R40 23파일 교차 회귀, `electron/main.ts`·`updater.ts`, `electron/exporters/`, `electron/mcp/`·`cli/`, `sdk/` 코드젠·IR, `sdk/` 보안·매니페스트, `src/` App·Drive Sync, `src/panels/`·`builder/`) 심층 감사 후 일괄 수정 및 회귀 테스트 작성.
- **중요 보존 사항 (`CDK-R37-03`)**: 라이브 OAuth 브로커 `login.bodock.753210.xyz` 가 아직 `state` 를 에코하지 않으므로(Bodock PR #333 미배포, `FIREBASE_SERVICE_ACCOUNT_JIWHOSBOARDEST` 미설정), `src/utils/googleDriveSync.ts` 의 하위호환 OAuth `state` 처리(`console.warn` 후 계속 진행)는 **일절 변경 없이 그대로 유지**함.

---

## 1. Round 40 (PR #182) 이월 항목 및 교차 회귀 점검 결과

| 구분 | 대상 | 점검 결과 및 Round 41 조치 |
|---|---|---|
| R40 교차 회귀 #1 | `electron/exporters/electronExporter.ts` (`ensureCachedRuntime`) | 마지막 대기자 취소 시 `record.controller.abort()` 호출 이후 비동기 임시파일 정리 도중 후발 대기자가 이미 중단된 `record` 에 합류하는 경합 확인 → `CDK-R41-02` 에서 `abort()` 직전 `inFlightRuntimeDownloads.delete(key)` 즉시 제거로 수정 |
| R40 교차 회귀 #2 | `sdk/asset-utils.ts` (`UNSAFE_SVG_MARKUP_RE`) | `data:` 탐지 정규식에 단어 경계(`\b`)가 없어 `<text>Metadata: 2026</text>` 같은 정상 SVG 텍스트가 오탐 차단됨 → `CDK-R41-05` 에서 `\bdata\s*:` 단어 경계 적용으로 해소 |
| R40 미완 보완 #1 | `electron/main.ts` / `electronExporter.ts` CSP 메타 삽입 | `<!-- <head> -->` 주석 내부 삽입 또는 신뢰할 수 없는 `customHtml` 내 `<meta>` CSP 로 인한 프리뷰 CSP 우회 가능 → `CDK-R41-01` / `CDK-R41-02` 에서 주석 마스킹 오프셋 매칭 및 무조건 `PREVIEW_CSP` 삽입으로 마감 |
| R40 미완 보완 #2 | `electron/exporters/electronExporter.ts` (`extractZipFileToDir`) | 사후 `createdSymlinks` 검증이 깨진(dangling) 심볼릭 링크(`ENOENT`)의 외부 탈출 체인을 추적하지 못함 → `CDK-R41-02` 에서 최대 40홉 체인 추적 + 최심부 실존 조상 `realpathSync` 경계 검증 추가 |
| R40 이월 유지 | `CDK-R37-03` (`src/utils/googleDriveSync.ts`) | Bodock PR #333 라이브 배포 전까지 하위호환 유지 필수 — 변경 없음 확인 완료 |

---

## 2. 발견 및 수정 항목 (`CDK-R41-01` .. `CDK-R41-10`)

| ID | 심각도 | 수정 파일 | 내용 요약 |
|---|---|---|---|
| **CDK-R41-01** | P1 | `electron/main.ts`, `electron/updater.ts` | `injectPreviewCspMeta` HTML 주석 마스킹 및 `PREVIEW_CSP` 무조건 삽입; `isAppUrl` 비-http(s) 개발 URL 및 opaque `'null'` origin 차단; `mainWindow` 기존 대소문자 무관 `Content-Security-Policy` 헤더 제거 후 단일 CSP 강제, `setPermissionRequestHandler`/`setPermissionCheckHandler` 전면 거부, `mainWindow`/`previewWindow` 모두 `will-attach-webview` 차단, `mainWindow` `will-navigate` 자동 `shell.openExternal` 제거; `sanitizeUpdaterFeedUrl` 백슬래시 authority(`https://evil.com\@good.com`), 빈 userinfo(`https://@good.com`), 빈 hostname 차단 |
| **CDK-R41-02** | P1 | `electron/exporters/electronExporter.ts` | **[R40 교차 회귀]** `detachWaiter` 에서 `record.controller.abort()` 호출 전에 `inFlightRuntimeDownloads.delete(key)` 수행; `injectStandaloneCspMeta` HTML 주석 마스킹 오프셋 매칭 적용; `extractZipFileToDir` 사후 심볼릭 링크 검증 시 `ENOENT` dangling 심볼릭 링크 체인을 최대 40홉까지 추적하고 최심부 실존 조상 `realpathSync` 로 탈출 차단 |
| **CDK-R41-03** | P1 | `electron/exporters/electronExporter.ts` (`buildStandaloneMainJs`) | 내보낸 Standalone Electron `main.js` 의 `requireMainSender` 에 `isAppFileUrl(frameUrl)` 검증 추가; `isSafeExternalHttpUrl` 에 trim·백슬래시 authority·빈 userinfo·hostname 검증 추가; `readKv` (`readRegularUtf8Bounded`) 및 `codock:nodeReadFile` 에 `O_NOFOLLOW` + `fstatSync(fd)` + UTF-8 바이트 상한 적용으로 symlink/TOCTOU 차단 |
| **CDK-R41-04** | P1 | `electron/mcp/mcpServer.ts`, `electron/mcp/tunnelManager.ts`, `electron/cli/antigravityBridge.ts` | `mcpServer`: 내보내기 대기열 상한(`maxQueuedExports = 4`), `loadProjectFromDir` 직렬 큐 내부 지연 로드, `res.once('close')` 요청 단위 `AbortSignal` 연동, `tunnel.start()` 이후 `seq !== this.startSeq` 재검증으로 교체된 세션 Bearer 토큰 노출 차단, `resolveAllowedCorsOrigin` 포트 `1..65535` 검증, `writeFileAtomicSync` `flag: 'wx', mode: 0o600` 적용. `tunnelManager`: `spawn()` 직전 `seq !== this.startSeq` 재검증, `lastStderrLine` 512자 상한. `antigravityBridge`: `command.trim()` 적용 및 `child.on('error')` 시 `stdin.end()`·`terminateProcessTree(child)`·`[세션 종료: error=...]` 방출 |
| **CDK-R41-05** | P1 | `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `src/builder/components/index.tsx` | **[R40 교차 회귀]** SVG `data:` 탐지에 단어 경계(`\bdata\s*:`) 적용하여 `<text>Metadata: 2026</text>` 오탐 해소; SVG `charset` UTF-8 외 차단, NUL 제거, 네임스페이스 접두 능동 태그(`<x:script>` 등), `<![CDATA[`, CSS `@import`, 외부 `url(...)` 차단(로컬 `#fragment` 허용); `resolveAssetSrc` 제어문자 난독화 스킴 차단; `sdk/ir-core.ts` (`codock.ui.setImage`) SVG data URI 검증 추가; `src/builder/components/index.tsx` (`toSafeImgSrc`) 미해석 `asset:` 스킴 차단 및 SVG 검증 보강 |
| **CDK-R41-06** | P1 | `sdk/bdm-manifest.ts`, `sdk/dual-runtime-guard.ts` | `isSafeHttpsUrlNoCredentials` 백슬래시 authority·빈 userinfo 차단; `inferPermissionsFromCode`/`detectPrivilegedApis`/`isElectronOnlyCode` 에 옵셔널 브래킷 체이닝(`?.[...]`), `frames`/`top`/`parent`/`global` 별칭, Node 서브패스 import(`node:fs/promises`), `cloud`/`tbp`/`sysApi` 구조 분해, `Reflect.get`, JS `\uXXXX`/`\u{X}`/`\xXX` 이스케이프 디코딩 스캔 추가; `dual-runtime-guard` 부정 괄호 삼항식(`!(codock.env.isBdm) ? ... : ...`) 및 옵셔널 브래킷 체이닝 탐지 보강 |
| **CDK-R41-07** | P1 | `sdk/flutter-logic-codegen.ts` | 평탄 이항/논리/후위 연산 체인 루프에 `MAX_PARSE_DEPTH` 상한 적용(`RangeError` 스택 오버플로우 방지); `DART_RESERVED`/`safeDartIdent` 확장으로 내부 생성 심볼(`_stateText`, `_timers`, `_onStart`, `_bodock*`, `_codock*` 등) 충돌 방지; `Math.min`/`Math.max` 0·1·3개 이상 인자 쌍별 폴딩; 템플릿 리터럴 `${...}` 보간 내부의 `//`·`/* ... */` 주석 처리 |
| **CDK-R41-08** | P2 | `sdk/project-resilience.ts`, `sdk/conversion-rules.ts` | `stripForbiddenKeysDeep` 에 `MAX_SANITIZE_DEPTH = 64` 재귀 상한 및 unwind 시 `seen.delete` 적용; `canExportTarget`/`canConvertProjectKind` 에서 `""`·`null` 을 `undefined` 와 분리하여 fail-closed 처리(레거시 `undefined` 하위호환 유지) |
| **CDK-R41-09** | P1 | `src/App.tsx`, `src/utils/googleDriveSync.ts` | `App.tsx`: `handleSave`(Electron) 및 `handleOpenFolder` 에 `projectLoadGenRef` 세대 가드 적용; `GOOGLE_AUTH_EXPIRED`(401) 3개 분기에서 Drive 상태(`driveBusy`, `driveFiles`, `activeDriveFileId`, `driveConflict`, `lastDriveModifiedTimeRef`, `driveSyncStatus`) 일괄 초기화; `asNewCopy` 저장 시 `project.meta.id` 동기화; `handleOpenDriveProject`·`onProjectMutated` 에서 `driveConflict` 초기화. `googleDriveSync.ts`: `loadGoogleAuth` 손상 JSON 자체 `try/catch` 복구 및 레거시 키 폴백; `assertValidDriveFileId` 검증 추가; `saveDriveProject` 의 `expectedModifiedTime` 누락·파싱 불가 시 fail-closed `DriveConflictError` 발생 (**`CDK-R37-03` 하위호환 OAuth `state` 로직은 변경 없음**) |
| **CDK-R41-10** | P2 | `src/panels/AntigravityPanel.tsx` | `onOutput` 에서 `sessionIdRef.current === null` 인 유휴 상태에서도 타 세션 출력(`ev.sessionId !== sessionIdRef.current`) 드롭; `launch()` 의 `catch`/`finally` 에 `launchGenRef.current === gen` 가드 적용; `stopSession()` 진입 시 `launchingRef.current = false` 및 `setLaunching(false)` 즉시 초기화 |

---

## 3. 검증 결과

- `npm ci`: 통과 (502 packages)
- `npm run typecheck`: 통과 (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: 통과
- `npm test`: 전체 통과 (**797 / 797 pass**, 140 suites, `tests/codock-round41-audit.test.mjs` 신규 12개 테스트 포함)
- 공개 `.flutter.BDM` 픽스처 SHA-256 무결성 확인:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM` = `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (일치)
  - `tests/fixtures/smoke-app.flutter.BDM` = `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (일치)
