# Codock Round 40 Deep Audit Report (2026-12-25)

- **기준 커밋**: `0ff6b39da891eae976036b73a070c1a90ce1d031` (`main`, PR #181 R39 스쿼시 머지)
- **작업 브랜치**: `feat/codock-round40-audit`
- **감사 방식**: 6개 병렬 서브에이전트 영역별 심층 감사 (`electron/main` & `securityGuards`, `electron/exporters`, `electron/mcp` & `cli`, `sdk` 코드젠/IR, `sdk` 보안/CLI/manifest, `src/` 앱·패널·동기화) + R39(25파일) 이월·교차 회귀 점검
- **CDK-R37-03 보존 확인**: 라이브 OAuth 브로커(`login.bodock.753210.xyz`)가 아직 `state`를 에코하지 않으므로 `src/utils/googleDriveSync.ts`의 하위호환 동작(`state` 미에코 시 `console.warn` 후 계속 진행)을 **변경 없이 그대로 유지**했습니다.

## 1. 감사 발견 및 수정 항목 (`CDK-R40-01` .. `CDK-R40-10`)

| ID | 심각도 | 대상 파일 | 발견 내용 및 수정 요약 |
|---|---|---|---|
| **CDK-R40-01** | **P1** | `electron/main.ts`, `electron/securityGuards.ts` | ① 프리뷰 팝업(`openPreviewPopup`)에 `PREVIEW_CSP` 응답 헤더 및 HTML `<meta>` CSP 주입 추가. ② `mainWindow` `will-redirect`에서 자동 `shell.openExternal` 호출 제거(비앱 리다이렉트 차단만 수행). ③ `requireMainSender` 및 `window-controls` 핸들러에 `event.senderFrame.url` origin(`isAppUrl`) 검증 추가. ④ `getDefaultOutDir`, `openPreviewPopup`, `export:*` IPC 핸들러에 `assertValidProjectPayload` 추가. ⑤ `isSafeExternalHttpUrl`에서 백슬래시 authority / 빈 userinfo 우회(`https:\\@evil.com`) 차단. |
| **CDK-R40-02** | **P1** | `electron/exporters/electronExporter.ts` | ① `extractZipFileToDir`에 압축 해제 후 `createdSymlinks` 대상 `realpathSync` 재검증 패스 추가(선행 참조 심볼릭 링크 체인 탈출 차단). ② **R39 교차 회귀 수정**: `ensureCachedRuntime` 병합 맵 키에 `skipChecksum`/`expectedSha256` 포함, 커스텀 `fetchFn`/`shasumsFetchFn` 주입 시 비병합, 참조 카운트 기반 내부 `AbortController` 도입(대기자 A 취소가 대기자 B를 중단하지 않고, 마지막 대기자 취소 시 임시 다운로드 파일 정리 완료를 대기한 뒤 거부). |
| **CDK-R40-03** | **P2** | `electron/exporters/electronExporter.ts`, `electron/exporters/flutterBdmExporter.ts` | ① `injectStandaloneCspMeta`가 HTML 주석 안 `<head>`를 무시하고 `<!doctype>`/`<html>` 뒤에 안전 삽입. ② `fetchExpectedElectronSha256`에서 `fetchFn`/`reader.read()`/`resp.text()`를 `createAbortRacePromise`와 경쟁시켜 즉시 취소 보장. ③ `readZipCentralDirectory` 조기 `maxEntries` 제한 및 `parseZip64Extra` `Number.MAX_SAFE_INTEGER` 검증. ④ 단독 Electron `main.js`의 `readKv()`에 `MAX_KV_BYTES` 상한 적용 및 `safePath('.')` 루트 디렉터리 자체 접근 거부. ⑤ `flutterBdmExporter`에서 `outEvc`를 `O_RDONLY \| O_NOFOLLOW` + `fstatSync`로 열고 `BUNDLE_TOO_LARGE` 오류를 `EVC_COMPILE_FAILED`로 오분류하지 않도록 재전파. |
| **CDK-R40-04** | **P1** | `electron/mcp/mcpServer.ts`, `electron/cli/antigravityBridge.ts` | ① **R39 교차 회귀 수정**: `mcpServer`의 `export_bdm`/`export_electron` 큐 작업이 등록 시점의 `runSeq = this.startSeq`와 `controller = this.exportAbortController`를 캡처해 `stop()`/`start()` 재시작 시 대기 중이던 구 워크스페이스 내보내기를 즉시 취소. ② `readRegularFileUtf8`를 `O_RDONLY \| O_NOFOLLOW` + `fstatSync` + 바이트 상한 `readSync` 루프로 강화해 TOCTOU 심볼릭 링크 교체 차단. ③ `handleHttp` 응답 쓰기 전 `!res.headersSent && !res.writableEnded && !res.destroyed` 가드 추가. ④ `antigravityBridge`의 `error`/`kill`/`killAll` 정리 경로에서 `removeAllListeners('data')` 후 `stdout?.resume()`/`stderr?.resume()` 호출로 파이프 블로킹 방지. |
| **CDK-R40-05** | **P1** | `sdk/flutter-logic-codegen.ts` | ① `parseSwitchStmt()`에 `enterDepth()`/`leaveDepth()` 추가해 깊게 중첩된 `switch` 문에서의 스택 오버플로 방지. ② **R39 교차 회귀 수정**: `parseExpression()`의 중복 깊이 카운팅(`enterDepth()`/`leaveDepth()`) 제거로 정상 중첩 표현식의 조기 실패 해소. |
| **CDK-R40-06** | **P1** | `sdk/asset-utils.ts` | ① `isSafeAssetDataUri` SVG 검증 강화: 반복 XML 엔티티 디코딩, 제어/공백 문자 정규화, 비래스터 `data:` 차단, 능동 SVG 요소(`animate`, `animateTransform`, `animateMotion`, `set`, `use`, `feimage`, `handler`, `listener`) 차단. ② `resolveAssetSrc`에서 대소문자 무관 `/^data:/i` 및 `javascript:`/`vbscript:` 스킴 차단. |
| **CDK-R40-07** | **P1** | `sdk/bdm-manifest.ts`, `sdk/dual-runtime-guard.ts` | ① 권한 추론·특권 API 탐지 문법 우회 차단: 템플릿 리터럴(`codock[\`node\`]`), 정적 ES import(`import ... from "node:fs"`), 멤버 앞 공백, 구조분해(`const { node } = codock`), `window['codock']['node']`, `cloud`/`tbp`/`sysApi` 대괄호·옵셔널 체이닝. ② `manifest.developer.url`에 `isSafeHttpsUrlNoCredentials` 검증 적용. ③ `dual-runtime-guard`에 옵셔널 체이닝(`?.`), `BodockSDK.module.open`, 대괄호 표기, `&&`로 약화된 삼항 연산자 거부 추가. |
| **CDK-R40-08** | **P1** | `sdk/project-resilience.ts`, `sdk/conversion-rules.ts`, `sdk/codock-cli.mjs`, `sdk/web-bdm-browser.ts` | ① `project-resilience`: 중첩 객체(`raw`, `assets[]`) 재귀 `stripForbiddenKeysDeep` 적용 및 음수/비정상/미래 `schemaVersion`을 `repairedFields`에 기록. ② `conversion-rules`: 미지/프로토타입 `projectKind`에 대해 `canExportTarget`/`canConvertProjectKind` fail-closed 처리(레거시 `undefined` 호환 유지). ③ `codock-cli.mjs`: 값 없는 `--out`/`--platforms` 플래그 거부. ④ `web-bdm-browser.ts`: `sanitizeShellDoubleQuoted`에서 Windows 환경변수 확장 문자 `%` 제거. |
| **CDK-R40-09** | **P2** | `sdk/ir-core.ts` | `safeHtmlImageSrc`와 `formatBgImageCss`에서 `data:image/svg+xml` 입력을 `isSafeAssetDataUri`로 검증해 안전한 내장 SVG 에셋은 유지하고 능동 SVG 페이로드는 차단. |
| **CDK-R40-10** | **P1** | `src/App.tsx`, `src/builder/CraftCanvas.tsx`, `src/utils/googleDriveSync.ts` | ① `resetDriveStateOnProjectSwitch()` 헬퍼로 프로젝트 전환/MCP 변경/초기화/탭 충돌 복원 시 `driveBusy` 고착 및 이전 Drive 파일 링크·충돌 상태 잔존 방지. ② 마운트 시 `consumeOAuthRedirectCallback` 및 `startGoogleOAuthLogin`에 `shouldPersist` + `authGenRef` 가드 적용(로그아웃/언마운트 후 지연 저장 차단; `CDK-R37-03` 하위호환 로직 미변경). ③ `saveDriveProject`에서 `modifiedTime` 누락·파싱 실패 시 충돌 감지 보강. ④ `PreviewPane` `key`를 `projectSessionId`로 교체하고 `CraftCanvas` → 내장 `AssetStudioPanel`에 `projectId` 전달. |

## 2. 검증 결과

- `npm ci`: 통과
- `npm run typecheck`: 통과 (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: 통과
- `npm test`: **785/785 통과** (140 suites, 0 fail — `tests/codock-round40-audit.test.mjs` 11건 포함)
- 공개 픽스처 2종 SHA-256 무결성 확인:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (일치)
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (일치)
