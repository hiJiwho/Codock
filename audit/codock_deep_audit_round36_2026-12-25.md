# Codock Deep Audit Report — Round 36 (2026-12-25)

- **대상 저장소**: `hiJiwho/Codock`
- **작업 브랜치**: `feat/codock-round36-audit`
- **감사 기준 커밋**: `40c4b7a5312b2b22af14658be4bb48874395aa72` (`feat/codock-round35-audit` / PR #177)
- **감사 범위**:
  1. Sp11 5차 검증 보완 항목 2건 (`electronExporter.ts` npm scheme 차단, `exportCancelRegistry.ts` `cancel()` 예외 격리)
  2. PR #177 diff 관찰 항목 2건 계약 판정 및 정합성 정렬 (`sdk/asset-utils.ts` base64url, `sdk/bdm-manifest.ts` cross-tier `url`)
  3. Round 35 P2/P3 이월 백로그 일괄 소화 (`electronExporter`, `tunnelManager`, `antigravityBridge`, `AntigravityPanel`, `mcpServer`, `electron-signing-config`, `updater`, `main.ts`, `App.tsx`, Windows junction 테스트)
  4. 전 모듈 신규 정밀 감사 (`ir-core`, `codock-sdk`, `dual-runtime-guard`, `flutter-logic-codegen`, `flutter-pubspec`, `flutterBdmExporter`, `pack-self-bdm`, `codock-cli`, `ExportModal`)

---

## 1. PR #177 관찰 항목 계약 판정

### 1.1 `sdk/asset-utils.ts` — `isSafeAssetDataUri` Base64 vs base64url (`CDK-R36-03`)
- **판정**: **계약 정합(KEEP — 표준 Base64만 허용, base64url 거부 유지)**
- **근거**:
  - RFC 2397(`data:` URI) 및 RFC 4648 §4는 `;base64,` 페이로드에 표준 Base64 알파벳(`A-Z`, `a-z`, `0-9`, `+`, `/`, `=`)만 허용하며, 브라우저와 `atob()`는 base64url 문자(`-`, `_`)를 거부합니다.
  - 저장소 내 모든 인코더(`sdk/asset-utils.ts`, `sdk/bdm-manifest.ts` `SAFE_IMAGE_DATA_URI_RE`)는 표준 Base64만 생성하며 `base64url` 참조는 0건입니다.
- **보강**: `;base64` 접미사 엄격 검사(`header.endsWith(';base64')`), `estimateDataUriBytes` 대소문자 비구분 처리, `resolveAssetSrc`의 직접 `data:` URI에 `isSafeAssetDataUri` 게이트 적용 및 양방향 회귀 테스트 추가.

### 1.2 `sdk/bdm-manifest.ts` — `validateForStorePr` 전 티어 `url` HTTPS 강제 (`CDK-R36-04`)
- **판정**: **보안 계약 정합(ALIGN — 전 티어에서 미지정 시 선택, 지정 시 엄격한 무자격증명 HTTPS 필수)**
- **근거**:
  - PR #177(`CDK-R35-05`)에서 `tier === 'third'` 한정 검사를 전 티어로 확대한 것은 `tier: 'second'` 매니페스트가 `url: 'javascript:alert(1)'` 등 위험 스킴으로 우회하는 경로를 차단하기 위한 정당한 보안 강화입니다.
  - 다만 `url: ''` vs `url: '   '` 처리 불일치와 `validateBdmManifest`와의 괴리, `docs/CODOCK_API_REFERENCE.md` 문서 설명 누락이 있었습니다.
- **보강**:
  - `isSafeHttpsUrlNoCredentials`에 C0/DEL 제어문자 및 빈 userinfo(`https://@host`) 차단 추가.
  - `validateBdmManifest`와 `validateForStorePr` 모두 `url !== undefined`일 때 빈 문자열·공백·비-HTTPS·자격증명 URL을 일관되게 거부하고 `format`과 `tier` 불일치도 검증.
  - `docs/CODOCK_API_REFERENCE.md`에 `url` 선택/HTTPS 계약 명시.

---

## 2. Round 36 수정 내역 (`CDK-R36-01` ~ `CDK-R36-14`)

| ID | 심각도 | 구분 | 대상 파일 | 핵심 수정 내용 |
|---|---|---|---|---|
| **CDK-R36-01** | P1 | Sp11 보완 | `electron/exporters/electronExporter.ts` | `UNSAFE_NPM_VER_SCHEME_RE`가 `git+:`만 막고 `git+https://`, `git+ssh://`, `git+file://` 등을 놓치던 결함 수정. `git+...`, `github:`, `gitlab:`, `bitbucket:`, `gist:`, `workspace:`, `portal:`, `patch:`, `exec:`, `catalog:`, `npm:`, `jsr:`, `link:`, `file:`, `http:`, `https:`, `ftp:`, `ssh:`, `owner/repo` 축약형·로컬 경로 전면 차단(`isSafeNpmDepEntry`, `parseNpmDependencies` export). |
| **CDK-R36-02** | P1 | Sp11 보완 | `electron/exporters/exportCancelRegistry.ts` | `cancel(id)`가 `register`/`cancelAll`과 달리 `controller.abort()` 예외를 격리하지 않던 문제 수정. 맵 선삭제 후 `try { controller.abort(); } catch {}`로 재진입 및 예외 안전성 확보. |
| **CDK-R36-03** | P2 | PR #177 판정 | `sdk/asset-utils.ts` | RFC 2397 표준 Base64 계약 확정, `header.endsWith(';base64')` 및 `estimateDataUriBytes` 대소문자 정합화, `resolveAssetSrc` 직접 `data:` URI 게이트 추가. |
| **CDK-R36-04** | P2 | PR #177 판정 | `sdk/bdm-manifest.ts`, `docs/CODOCK_API_REFERENCE.md` | 전 티어 `url` HTTPS 무자격증명·무제어문자 일관 검증, `url: ''`/`'   '` 불일치 해소, `format`↔`tier` 검증 및 API 문서 동기화. |
| **CDK-R36-05** | P2 | R35 이월 | `electron/exporters/electronExporter.ts` | Electron 런타임 아카이브 `SHASUMS256.txt` SHA-256 무결성 검증(`computeFileSha256`, `parseElectronShasums256`, `verifyRuntimeArchiveSha256`), 스트리밍 ZIP 전개 엔트리/바이트 상한(`MAX_ZIP_ENTRIES`, `MAX_ZIP_ENTRY_BYTES`, `MAX_ZIP_TOTAL_BYTES`) 및 기존 symlink 선제 unlink, `exportElectronApp`/`ensureCachedRuntime` 백업-롤백 원자적 교체 + `verbatimSymlinks: true` + `crypto.randomBytes(4)`, `buildStandaloneMainJs` `safePath` realpath/symlink 차단 및 `codock:nodeReadFile` `isFile()`/크기 상한, `partialBytes` 오류 메시지 버그 수정. |
| **CDK-R36-06** | P2 | R35 이월 | `electron/securityGuards.ts`, `electron/mcp/tunnelManager.ts`, `electron/cli/antigravityBridge.ts`, `src/panels/AntigravityPanel.tsx` | 프로세스 트리 종료 헬퍼 `terminateProcessTree`(Windows `taskkill /T /F`, POSIX `-pid` `SIGTERM` → `SIGKILL` 에스컬레이션) 및 `detached: process.platform !== 'win32'` 적용, `quoteWindowsCmdArg` `%VAR%` 환경변수 확장 차단, `TRY_CF_REGEX` 경계 강화(`extractValidTryCloudflareUrl`), 리스너/오래된 에러 정리, `AntigravityPanel` 언마운트 시 `cli.kill(activeId)` 및 터미널 출력 라인(300)/문자수(256KB) 상한 적용. |
| **CDK-R36-07** | P2 | R35 이월 | `electron/mcp/mcpServer.ts` | `isAllowedHostHeader`(loopback + 활성 터널 호스트만 허용), 비-OPTIONS `/mcp` 요청 엄격 `Origin` 검증(403, `GET /health` 200 유지), `POST /mcp` `Content-Type: application/json` 강제(415), `jsonrpc: '2.0'` 및 비어 있지 않은 문자열 `method` 엄격 검증(400 / `-32600`), 손상 격리 파일 최대 10개 로테이션(`pruneCorruptQuarantineFiles`). |
| **CDK-R36-08** | P2 | R35 이월 | `scripts/electron-signing-config.cjs`, `electron/updater.ts`, `docs/SIGNING_AND_UPDATES.md`, `tests/cdx11-signing-updater-scaffold.test.mjs` | Windows 타임스탬프 서버 기본값을 `https://timestamp.digicert.com`으로 전환하고 HTTPS만 허용, `GITHUB_OWNER_RE`/`GITHUB_REPO_RE`/`WIN_CERT_SHA1_RE`/`SIGNING_NAME_RE` 형식 검증 추가, `updater.ts` C0/DEL·빈 userinfo·채널 `-`/`.` 가드 강화. |
| **CDK-R36-09** | P2 | R35 이월 | `electron/main.ts` | `previewWindow` 비영구 격리 파티션(`partition: 'codock-preview-isolated'`), `will-redirect`/`will-frame-navigate` 및 격리 세션 다운로드/권한 거부·닫힘 정리, `mainWindow` `will-redirect`/`will-frame-navigate` 차단, `window-controls` `mainFrame` 검사, `isQuitting` 모듈 플래그 및 `assertNotQuitting`으로 종료 중 신규 작업/활성화 차단. |
| **CDK-R36-10** | P2 | R35 이월 | `src/App.tsx` | `handleSyncToDrive`가 `Promise<boolean>` 성공 여부를 반환하도록 변경, `handleMigrateDraftToDrive`에서 `migrateAndSanitizeProject` 선실행 후 동기화 성공(`synced === true`) 시에만 `DRAFT_MIGRATED_KEY`/`codock_storage_mode` 기록. |
| **CDK-R36-11** | P3 | R35 이월 | `tests/codock-round35-audit.test.mjs`, `tests/codock-round36-audit.test.mjs` | `process.platform !== 'win32'` 조건부 스킵 3곳을 Windows `'junction'` / POSIX `'dir'` 헬퍼(`createDirLink`)로 교체하여 Windows CI에서도 심볼릭/정션 탈출 방어 테스트가 항상 실행되도록 보장. |
| **CDK-R36-12** | P2 | 신규 감사 | `sdk/ir-core.ts`, `sdk/codock-sdk.ts`, `sdk/dual-runtime-guard.ts` | `ir-core` 깊은 트리/다이아몬드 DAG 지수 폭발 방지(`MAX_IR_RENDER_DEPTH = 128`, `MAX_IR_RENDER_NODES = 5000`), `codock-sdk` C0/DEL(탭 포함) 스킴 차단 및 `canHostFeature` `Object.prototype.hasOwnProperty` 적용, `dual-runtime-guard` 정규식 리터럴 마스킹으로 호스트 API 탐지 우회 차단. |
| **CDK-R36-13** | P2 | 신규 감사 | `sdk/flutter-logic-codegen.ts`, `sdk/flutter-pubspec.ts` | `switch` `case`/`default` 콜론 토큰(`op` `':'`) 및 `parseStatementListItem` 처리 보완, `onClick`/`onChange` 메서드명 충돌 방지 중복 제거, `flutter-pubspec` 예약 패키지 목록에 `integration_test`, `flutter_goldens` 추가. |
| **CDK-R36-14** | P2 | 신규 감사 | `electron/exporters/flutterBdmExporter.ts`, `scripts/pack-self-bdm.mjs`, `sdk/codock-cli.mjs`, `src/panels/ExportModal.tsx` | `flutterBdmExporter` `outEvc` `lstatSync`/`realpathSync` 심볼릭 링크 및 임시 디렉터리 이탈 차단, `pack-self-bdm` 심볼릭 링크 건너뛰기, `codock-cli` 출력 경로 심볼릭 링크 덮어쓰기 차단 및 이중 종료 가드, `ExportModal` `copyStorePrCmd` `try/catch` 보강. |

---

## 3. 잔여 저우선순위 백로그 (Round 37 후보)

- `electron/exporters/flutterBdmExporter.ts`: 동기 `execFileSync`/`spawnSync`를 비동기 `spawn` + `AbortSignal` 기반 취소 전파로 전환 (장시간 Flutter/EVC 컴파일 중 즉시 취소 지원).
- `src/App.tsx`: 동시 Drive 동기화 뮤텍스(in-flight lock) 및 서버 측 OAuth `state` nonce 연동 검증.
- `src/panels/ExportModal.tsx`: 재시도 버튼 클로저 리팩터링(최신 state 참조 보장).
- `src/panels/McpPanel.tsx` / `src/panels/PreviewPane.tsx`: 초기 마운트 경합 가드 및 `buildError` 전용 상태 표시 개선.

---

## 4. 검증 결과

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: **PASS** (`tsc -p tsconfig.electron.json`)
- `npm test`: **PASS** (737/737 pass, 136 suites, 0 fail, 0 skipped — `tests/codock-round36-audit.test.mjs` 13개 회귀 테스트 포함)
- **공개 `.flutter.BDM` 픽스처 무결성 (SHA-256 유지)**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
