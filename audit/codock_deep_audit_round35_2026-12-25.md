# Codock 35차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `ccf57cef28ff359f806b7fcd70e565e0fe143450` (PR #176 머지 직후)
- **브랜치**: `feat/codock-round35-audit`
- **범위**: 전방위 병렬 심층 감사 — Electron 메인/프리로드/보안가드/IPC, 내보내기(Electron·Web BDM·Flutter BDM·안전/취소 레지스트리), MCP 서버·터널·CLI 브리지·업데이터/서명, SDK(`ir-core`, `bdm-manifest`, `asset-utils`, `flutter-logic-codegen`, `flutter-pubspec`), 렌더러/OAuth(`googleDriveSync`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R35-01` | `electron/preload.ts`, `electron/preload-preview.ts` | **P1** | **수정 완료** | 이벤트 구독 해제 화살표 함수가 `ipcRenderer.removeListener(...)`의 반환값(`ipcRenderer` 인스턴스)을 `contextBridge` 너머로 반환하던 문제를 `{ ... }` 블록 래핑(`void` 반환)으로 차단하고, 비함수 콜백 전달 시 `typeof cb !== 'function'` 가드로 no-op 해제 함수를 반환하도록 보강했습니다. |
| `CDK-R35-02` | `electron/securityGuards.ts` | **P1** | **수정 완료** | `resolveExistingRealPath`가 깨진(dangling) 심볼릭 링크를 만나면 링크 대상을 해석하지 않고 허용 루트 내부로 오판하던 우회를 `lstatSync`/`readlinkSync`(최대 40홉, 순환/오류 시 fail-closed `null`)로 차단했습니다. 또한 `isPathWithinAllowedRoots`의 비이터러블 `allowedRoots` 방어와 `isSafeExternalHttpUrl`의 C0/DEL 제어문자(`[\u0000-\u001f\u007f]`) 및 빈 userinfo(`https://@host`) 거부를 추가했습니다. |
| `CDK-R35-03` | `electron/main.ts` | **P1** | **수정 완료** | `isAppUrl` 개발 모드 검증을 `startsWith`에서 정확한 `URL.origin` 일치로 강화하고, `win.once('closed')` 시 `will-download` 리스너를 해제하도록 정리했습니다. `window-controls`의 `?? mainWindow` 폴백 제거, `requireMainSender`의 `senderFrame === mainFrame` 검증 추가, `sanitizeProjectId` 강화(비문자열/Windows 예약어/64자 상한/끝 점·하이픈 제거), `shell:openPath`의 `realpathSync` 선행 및 `openPath` 반환 오류 문자열 로깅을 적용했습니다. |
| `CDK-R35-04` | `electron/exporters/electronExporter.ts` | **P1** | **수정 완료** | `readZipCentralDirectory`에 Zip64 범위·안전 정수·시그니처·32MB CD 상한·NUL 파일명·`bytesRead` 검증을 추가했습니다. `extractZipFileToDir`에서 선행 `/`·드라이브 문자·NUL·ZipSlip·조상 심볼릭 링크를 차단하고, 심볼릭 링크 대상 크기(4KB)·`maxOutputLength` 및 `stagingDir` 내부 경계 검증을 적용했습니다. `parseNpmDependencies`는 `Object.create(null)`을 사용하고 `__proto__`/`constructor`/`prototype` 키, 비정상 패키지명, `file:`/`git+`/`http:`/`https:`/제어문자를 거부합니다. |
| `CDK-R35-05` | `electron/exporters/webBdmExporter.ts`, `sdk/bdm-manifest.ts` | **P1** | **수정 완료** | `webBdmExporter.ts`에서 `storePrRoot`/`storePrDir` 생성·교체 전 `lstatSync`로 심볼릭 링크를 거부하고 `resolveCollisionSafePath` 경로 검증을 강화했습니다. `bdm-manifest.ts`는 `hasUnsafeRelativeEntryPath`에 최대 5회 반복 디코드 및 디코드 후 드라이브 문자 검증을 추가하고, 비문자열 `icon`/`accentColor`/`entry` 거부 및 `validateForStorePr`의 전 티어 `url` 검증을 적용했습니다. |
| `CDK-R35-06` | `sdk/asset-utils.ts` | **P1** | **수정 완료** | `isSafeAssetDataUri`에서 `;base64,` 페이로드에 `/^[A-Za-z0-9+/=\s]*$/` 문자셋 검증을 강제해 비정상 Base64/주입 페이로드를 차단했습니다. |
| `CDK-R35-07` | `sdk/flutter-logic-codegen.ts`, `sdk/flutter-pubspec.ts` | **P1** | **수정 완료** | `flutter-logic-codegen.ts`에서 `parseVarDecl`의 `nameTok.kind === 'ident'` 검증, `parsePrimary`의 객체 단축 프로퍼티 `ident` 제한, `safeDartIdent`의 비식별자 문자·선행 숫자 치환, `escapeDartStr`의 `\u2028`/`\u2029`/C0/DEL 이스케이프를 보강했습니다. `flutter-pubspec.ts`의 `FLUTTER_SDK_RESERVED_PACKAGES`에 `'http'`를 추가했습니다. |
| `CDK-R35-08` | `sdk/ir-core.ts` | **P2** | **수정 완료** | `renderNodeToHtml` 인라인 스타일 속성에 `safeCssDeclValue`를 적용해 CSS 선언 주입을 차단하고, `escapeInlineScript`에서 `<!--` 시퀀스를 이스케이프했습니다. `codock.ui.setImage`에서 대상 요소 `tagName === 'IMG'` 검증을 추가하고, `LEGACY_TYPE_ALIASES`·`tree[nodeId]`·`canHostFeature`·`jsonPick`에 `hasOwnProperty` 가드 및 `renderNodeToDart`의 `Array.isArray(node.nodes)` 검사를 추가했습니다. |
| `CDK-R35-09` | `electron/exporters/exportSafety.ts`, `electron/exporters/exportCancelRegistry.ts`, `electron/mcp/mcpServer.ts`, `src/utils/googleDriveSync.ts` | **P2** | **수정 완료** | `exportSafety.ts`의 `safeExt`에서 제어문자(`[\x00-\x1f\x7f]`)와 끝 공백/점을 차단하고, `lstatSync` 기반 `pathExistsNoFollow` 및 타임스탬프 폴백 랜덤 접미사를 적용했습니다. `exportCancelRegistry.ts`는 `existing.abort()` 전 맵을 먼저 갱신하고 `abort()` 예외를 격리합니다. `mcpServer.ts`는 `startSeq` 세대 가드와 `stopInternal()`을 도입하고 종료/오류 시 `token`/`workspaceDir`을 초기화합니다. `googleDriveSync.ts`는 `isAllowedOAuthOrigin`에서 빈 문자열 및 `'null'` origin을 명시적으로 거부합니다. |

## 2. 후속 라운드 이월 백로그 (P2/P3 관찰 사항)

이번 병렬 감사에서 확인되었으나 현 PR 범위를 넘어 후속 라운드에서 별도 설계·검증할 항목입니다.

- `electron/exporters/electronExporter.ts`: Electron 런타임 다운로드 아카이브의 고정 SHA-256 무결성 검증, 스트리밍 inflate 바이트 상한, `exportElectronApp` 백업-롤백 원자적 교체 및 `verbatimSymlinks: true`, `buildStandaloneMainJs`의 `safePath` realpath/크기 상한 강화
- `electron/mcp/tunnelManager.ts`, `electron/cli/antigravityBridge.ts`, `src/panels/AntigravityPanel.tsx`: Windows 프로세스 트리 종료(`taskkill /T /F`) 및 POSIX `SIGKILL` 에스컬레이션, Windows `%VAR%` 환경변수 확장 방어, `TRY_CF_REGEX` 경계 강화, 패널 탭 전환 시 세션 누수·출력 바이트 상한 관리
- `electron/mcp/mcpServer.ts`: 비-`OPTIONS` 요청 `Host`/`Origin`·`Content-Type`·`jsonrpc: '2.0'` 엄격 검증, 손상 파일 격리(quarantine) 개수 상한
- `scripts/electron-signing-config.cjs`, `electron/updater.ts`: `CODOCK_UPDATE_GITHUB_OWNER`/`REPO`·`WIN_CERTIFICATE_SHA1`·`CSC_NAME`/`WIN_PUBLISHER_NAME` 형식 검증, HTTPS 기본 타임스탬프 서버 전환
- `electron/main.ts`, `src/App.tsx`: `previewWindow` 비영구 격리 `partition` 및 `will-redirect`/`will-frame-navigate` 차단, `isQuitting` 중 신규 작업 시작 차단, `handleMigrateDraftToDrive`의 `migrateAndSanitizeProject` 선행 및 동기화 성공 후 플래그 기록

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **724 / 724 pass** (`135 suites`, `0 fail`, `0 skipped`, `63.9s`)
  - 신규 회귀 테스트: `tests/codock-round35-audit.test.mjs` (10개 테스트, `CDK-R35-01`~`09` 및 픽스처 SHA-256 검증)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
