# Codock Deep Audit Report — Round 39 (2026-12-25)

- **대상 저장소**: `hiJiwho/Codock`
- **작업 브랜치**: `feat/codock-round39-audit`
- **감사 기준 커밋**: `e5638ebd9632d2d1132090f6c53c1b023ed51133` (PR #180, R38 스쿼시 머지 후 `main`)
- **유지 제약**: `CDK-R37-03` (`src/utils/googleDriveSync.ts`) OAuth `state` 브로커 전환 하위호환 동작(`state` 미에코 시 `console.warn` 후 계속 진행)은 Bodock PR #333 배포 전까지 **변경 없이 그대로 유지**.
- **감사 범위**:
  1. `audit/codock_deep_audit_round38_2026-12-25.md` 이월 항목 및 R38 PR #180 18개 파일 교차 회귀 점검
  2. `sdk/`: Dart 코드젠 파서 재귀 깊이 우회·비유한 수치/반올림 가드, 권한·특권 API 탐지 우회, SVG 활성 마크업 차단, 프로젝트 마이그레이션 프로토타입 키·에셋 정제, CLI 빈 `--out=` 검증
  3. `electron/`: 독립 실행 Electron 앱 `safePath` 격리·메타 CSP·`realpathSync`·`will-redirect` 보안, 익스포터 스트림/심링크/다운로드 락/취소 키 네임스페이스, Windows `cmd.exe` 끝 백슬래시 이스케이프, MCP 서버 심링크·크기 제한·익스포트 직렬화/취소, CLI 브리지 `close` 정리·UTF-8 `StringDecoder`·세션/stdin 상한, 터널 리스너 해제
  4. `src/App.tsx`, `src/logic/`, `src/builder/`, `src/editor/`, `src/panels/`: 프로젝트 전환 경합(Blockly/Drive/AssetStudio/ExportModal/PreviewPane/AntigravityPanel), Craft JSON 프로토타입/노드 검증, `INITIAL_PROJECT` 스키마 버전 정규화

---

## 1. Round 39 수정 내역 (`CDK-R39-01` ~ `CDK-R39-11`)

| ID | 심각도 | 영역 | 대상 파일 | 핵심 수정 내용 |
|---|---|---|---|---|
| **CDK-R39-01** | P1 | SDK / Dart Codegen | `sdk/flutter-logic-codegen.ts` | R38-07 파서 재귀 깊이 제한을 우회하던 `parseAssignment()`(연쇄 `=`, `=>`, `?:`)에 `enterDepth()`/`leaveDepth()` 가드를 적용해 `RangeError` 스택 오버플로 차단. `Math.floor`/`ceil`/`round`에 `_safeMathRound` 헬퍼를 도입해 `NaN`/`Infinity`의 `.floor()`/`.ceil()`/`.round()` 런타임 `UnsupportedError` 방지. 비유한 숫자 리터럴에 `double.nan`/`double.infinity`/`double.negativeInfinity` 방출. |
| **CDK-R39-02** | P1 | Logic / App | `src/logic/BlocklyWorkspace.tsx`, `src/App.tsx` | `App.tsx`에 프로젝트 전환 시 즉시 갱신되는 `activeProjectSessionIdRef`를 추가하고 `BlocklyWorkspace`에 `projectSessionId`/`activeSessionIdRef`를 전달해, 언마운트 플러시 또는 마이크로태스크 지연 동기화가 새로 열린 프로젝트의 블록/TS 코드를 덮어쓰는 교차 프로젝트 오염 경합 차단. |
| **CDK-R39-03** | P1 | Builder / Editor | `src/builder/CraftCanvas.tsx`, `src/editor/CodeEditor.tsx` | `PaletteAndLayers`의 `walk()`에 `Object.prototype.hasOwnProperty` 및 `Array.isArray(node.data.nodes)` 가드를 추가해 손상된 Craft JSON이나 프로토타입 키 참조 크래시 방지. `Inspector.updateProp` 및 `extraPropEntries`에서 `__proto__`/`constructor`/`prototype` 키 차단. `CodeEditor.isValidUiJsonObject`를 `isValidCraftUiJson`과 정합(`parsed.ROOT.nodes === undefined || Array.isArray(parsed.ROOT.nodes)`). |
| **CDK-R39-04** | P1 | Electron Exporter | `electron/exporters/electronExporter.ts` | 생성되는 독립 실행 Electron 앱(`buildStandaloneMainJs`)의 `safePath` 루트를 `path.resolve(app.getPath('userData'), 'app-data')`로 격리해 `codock-kv.json` 및 Chromium 프로필 파일 노출 차단. `file://` 로드 시 `onHeadersReceived`가 우회되는 경로를 보강하기 위해 `index.html`에 `<meta http-equiv="Content-Security-Policy">` 주입 및 헤더 검사를 대소문자 무시로 보강. `APP_DIR`·`isAppFileUrl`에 `fs.realpathSync` 적용, `will-redirect`에서 자동 `shell.openExternal` 제거. |
| **CDK-R39-05** | P2 | Electron Exporters | `electron/exporters/electronExporter.ts`, `electron/exporters/flutterBdmExporter.ts`, `electron/exporters/exportCancelRegistry.ts` | `fetchExpectedElectronSha256`에서 중단/오류 시 `finally`에서 `reader.cancel()` 호출 보장. `extractZipFileToDir`에 `realpathSync` 심링크 체인 검증과 `pipeline(..., { signal })` 취소 전파 추가. `ensureCachedRuntime`에 플랫폼별 `inFlightRuntimeDownloads` 중복 다운로드 직렬화 락 추가. `exportFlutterBdm`에서 `fs.readFileSync(outEvc)` 전 `fs.lstatSync` 및 `assertWithinBundleSizeLimit` 검증 추가. `ExportCancelRegistry`의 내부 키를 `req:` / `anon:`으로 네임스페이스 분리해 호출자의 `__anon_export_*` 충돌·스푸핑 취소 방지. |
| **CDK-R39-06** | P2 | Electron Guards | `electron/securityGuards.ts` | `quoteWindowsCmdArg`에서 닫는 큰따옴표(`"`) 직전의 연속 백슬래시(`\`)를 두 배로 이스케이프해 Windows `CommandLineToArgvW` 따옴표 탈출 방지. |
| **CDK-R39-07** | P2 | Electron MCP | `electron/mcp/mcpServer.ts` | `readRegularFileUtf8` 헬퍼(심링크·비정규 파일 거부 및 `20 MiB` 상한)를 `loadProjectFromDir`, `saveProjectToDir`, `loadRecoverySnapshotFromDir`에 적용하고 심링크를 따라가는 `fs.copyFileSync`를 `writeFileAtomicSync`로 대체. MCP `export_bdm`/`export_electron`을 `exportQueue`로 직렬화하고 `stopInternal()` 시 `exportAbortController`로 진행 중 익스포트 취소. |
| **CDK-R39-08** | P2 | Electron CLI / Tunnel | `electron/cli/antigravityBridge.ts`, `electron/mcp/tunnelManager.ts` | `AntigravityCliBridge`의 리스너 정리 및 `[세션 종료:]` 방출을 `'exit'`에서 `'close'`로 이동해 잔여 출력 유실 방지, 스트림별 `StringDecoder('utf8')`로 멀티바이트 한글 깨짐 방지, `MAX_CLI_SESSIONS = 16` 및 `MAX_STDIN_BUFFER_BYTES = 1MB` 상한 추가. `tunnelManager`에서 터널 URL 캡처 후 및 `stop()` 시 `data` 리스너 해제와 `.resume()` 호출로 파이프 백프레셔·리스너 누수 방지. |
| **CDK-R39-09** | P2 | SDK / CLI | `sdk/bdm-manifest.ts`, `sdk/asset-utils.ts`, `sdk/project-resilience.ts`, `sdk/codock-cli.mjs` | `inferPermissionsFromCode`, `detectPrivilegedApis`, `isElectronOnlyCode`에서 옵셔널 체이닝(`?.`), 대괄호 접근(`["node"]`), `node:` 프리픽스, `codockDesktop` 우회 탐지 보강. `isSafeAssetDataUri`에서 비-base64 페이로드의 `<`, `>`, `\`, `;` 및 base64/퍼센트 인코딩 SVG의 `<script>`/`<foreignObject>`/`on*=`/`javascript:` 활성 마크업 차단(안전한 인코딩 SVG 유지). `migrateAndSanitizeProject`에서 최상위 프로토타입 키 제거 및 `assets[]` 항목(`isSafeAssetDataUri`, `kind`, `sizeBytes`) 검증. `codock-cli.mjs`에서 빈 `--out=` 거부. |
| **CDK-R39-10** | P2 | App / State | `src/App.tsx` | `handleSyncToDrive`에 `syncGenRef`를 도입해 `finally`·상태 갱신이 로그아웃/프로젝트 전환/언마운트 이후 stale 세대를 덮어쓰지 않도록 보호. `api.onProjectMutated`·`applySelectTemplate`에서 `projectLoadGenRef` 증가. `handleGoogleLogout` 및 타 탭 `codock_google_auth` storage 이벤트에서 `syncInFlightRef`/`lastDriveModifiedTimeRef`/`driveConflict` 초기화. OAuth 마운트 이펙트 및 `handleGoogleLogin`에 `cancelled`/`isMountedRef`/`authGenRef` 가드 추가. `INITIAL_PROJECT`에 `schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION` 명시 및 `onStorage` 해시 비교 정규화. |
| **CDK-R39-11** | P2 | Panels | `src/panels/AssetStudioPanel.tsx`, `src/panels/AntigravityPanel.tsx`, `src/panels/PreviewPane.tsx`, `src/panels/ExportModal.tsx`, `src/panels/ProjectSettingsModal.tsx` | `AssetStudioPanel`에 `projectId`/`projectGenRef` 가드를 추가해 프로젝트 전환 중 비동기 파일 업로드가 새 프로젝트 에셋을 오염시키지 않도록 보호. `AntigravityPanel`의 `onOutput`에서 활성 `sessionIdRef` 필터링 및 `stream` 화이트리스트 적용. `PreviewPane`의 `handleRestart`/`handleScenarioChange`에서 `activeBuildVersionRef` 동기 증가. `ExportModal`에서 `project.meta.id` 변경 시 `results`/`lastActionRef`/`busy` 초기화 및 `sanitizeDownloadName`에 Windows 예약 장치명·끝 점/공백 방어 추가. `ProjectSettingsModal`에서 프로젝트 변경 시 `conversionError` 초기화. |

---

## 2. 검증 결과

- `npm ci`: **PASS**
- `npm run typecheck`: **PASS**
- `npm run build:electron`: **PASS**
- `npm test`: **PASS** (774/774 pass, 139 suites, 0 fail, 0 skipped — `tests/codock-round39-audit.test.mjs` 12개 회귀 테스트 포함)
- **공개 `.flutter.BDM` 픽스처 무결성 (SHA-256 유지)**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- **CDK-R37-03 OAuth 전환 하위호환 확인**: `src/utils/googleDriveSync.ts` 미수정 (`git diff` 0줄).
