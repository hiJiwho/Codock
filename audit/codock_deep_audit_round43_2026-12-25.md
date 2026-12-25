# Codock Round 43 Deep Audit Report (2026-12-25)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `60a2a5a5be330211f462016a2372b632e7cd6a5c` (PR #184, Round 42 squash merge)
- **Audit Branch**: `feat/codock-round43-audit`
- **Scope**: 8개 병렬 심층 감사 트랙 + 실기 Sp11 15차 긴급 P1 회귀(`appDataRoot`) 최우선 복구 + R42 항목 교차 회귀 재검증 + 전수 템플릿 AST 미정의 식별자 스캔 + 런타임 Electron 스텁 회귀 테스트
- **CDK-R37-03 Preservation**: `src/utils/googleDriveSync.ts` 무변경 유지 (`git diff src/utils/googleDriveSync.ts` empty; live OAuth 브로커 `login.bodock.753210.xyz`의 `state` 미에코 호환 `console.warn` 폴백 그대로 유지)

---

## 🚨 최우선 P1 긴급 회귀 (실기 Sp11 15차 발견)

### `CDK-R43-01` [P1 / Critical] Standalone `main.js` `codock:nodeReadFile` `ReferenceError: appDataRoot is not defined` + 전수 템플릿 AST 미정의 식별자 스캔 + Electron 스텁 런타임 실행 회귀 테스트

- **현상 (Root Cause)**:
  - R42(`60a2a5a5`)에서 `electron/exporters/electronExporter.ts`의 `buildStandaloneMainJs` 템플릿 안 `codock:nodeReadFile` 핸들러에 `const realRoot = fs.realpathSync(appDataRoot);`가 추가되었으나, 생성된 standalone `main.js` 스코프에는 `ROOT` / `ROOT_RESOLVED`만 존재하고 `appDataRoot`가 선언되어 있지 않았음.
  - 그 결과 Linux·Windows 모두에서 내보낸 standalone 앱의 `codockDesktop.nodeReadFile` 정상 읽기가 `ReferenceError: appDataRoot is not defined`로 100% 실패.
  - 기존 `npm test`는 소스 문자열 패턴 검사만 수행해 런타임 미정의 식별자를 탐지하지 못함.
- **조치 (`electron/exporters/electronExporter.ts`)**:
  1. `buildStandaloneMainJs`의 `codock:nodeReadFile`에서 미정의 `appDataRoot` 제거 및 `ROOT` 기반 `readRegularUtf8Bounded(f, MAX_NODE_FILE_BYTES, ..., ROOT)` 호출로 단일화 (O_NOFOLLOW + `{ bigint: true }` `lstatSync`/`fstatSync` dev/ino 일치 검증 + 4 MB bounded read + `ROOT` realpath 경계 검증 포함).
  2. 생성되는 전체 JS 템플릿 산출물(`electron-zip/app/main.js`, `preload.js`, `app.js`, `web-bundle/js`, `web-bundle/html#script1`)에 대해 TypeScript AST 파서 기반 구문·미정의 식별자 전수 스캔 수행:
     - `electron-zip/app/main.js`: `syntaxErrors=0, undefs=0`
     - `electron-zip/app/preload.js`: `syntaxErrors=0, undefs=0`
     - `electron-zip/app/app.js`: `syntaxErrors=0, undefs=0`
     - `web-bundle/js`: `syntaxErrors=0, undefs=0`
     - `web-bundle/html#script1`: `syntaxErrors=0, undefs=0`
  3. **런타임 Electron 스텁 회귀 테스트 추가** (`tests/codock-round43-audit.test.mjs`, `CDK-R43-01`):
     - `exportElectronZip`으로 실제 생성된 standalone `main.js`를 임시 `userData` 디렉터리와 가짜 Electron 런타임 스텁(`app`, `BrowserWindow`, `ipcMain.handle` 수집기, `shell`, `dialog`, `protocol`, `session` 등)으로 `vm.Script` 실실행.
     - `codock:nodeWriteFile` → `codock:nodeReadFile` 정상 읽기 PASS (`ReferenceError` 0건), KV write/read PASS, 경로 탈출(`../outside.txt`) 거부 PASS, 심볼릭링크 읽기 거부 PASS를 런타임으로 검증.

---

## R42 교차 회귀 재검증 요약

- **완전 종결 확인 (7건)**: `CDK-R42-01`, `CDK-R42-03`, `CDK-R42-06`, `CDK-R42-07`, `CDK-R42-08`, `CDK-R42-09`, `CDK-R42-10`
- **우회/잔여 취약점 보강 (3건)**:
  - `CDK-R42-02` → `injectCspMetaSafe`의 따옴표 내 `>` / `<noscript>`·`<xmp>`·`<iframe>` 스푸핑 차단 (`CDK-R43-02`)
  - `CDK-R42-04` → SVG `<image>` 따옴표 절단 및 CSS 비-hex 이스케이프·줄바꿈 연속 우회 차단 (`CDK-R43-05`)
  - `CDK-R42-05` → `dual-runtime-guard` 문자열 치환 오프셋 이동 및 혼합 dot+bracket 접근 우회 차단 (`CDK-R43-06`)
- **신규 P1 회귀 (1건)**: `CDK-R42-11` (`appDataRoot` 미정의) → `CDK-R43-01`에서 완전 복구 및 런타임 실행 회귀 테스트 고정.

---

## Round 43 감사 항목 전체 목록 (`CDK-R43-01..10`)

| ID | 심각도 | 대상 파일 | 핵심 취약점 / 결함 및 수정 내용 |
|---|---|---|---|
| **CDK-R43-01** | **P1 (Critical)** | `electron/exporters/electronExporter.ts` | `buildStandaloneMainJs` `codock:nodeReadFile`의 `appDataRoot` 미정의 `ReferenceError` 수정(`ROOT` 전달), 전수 템플릿 AST 미정의 식별자 스캔(0건), 실제 Electron 스텁 런타임 실행 회귀 테스트 추가 |
| **CDK-R43-02** | **P1 (High)** | `electron/securityGuards.ts`, `electron/main.ts`, `electron/updater.ts` | `injectCspMetaSafe` 따옴표 속성 내 `>` 및 `<noscript>`/`<xmp>`/`<iframe>` 마스킹(및 정규식 `\b` 경계 복구), `main.ts` Dev URL 및 번들 경계 강화, `updater.ts` Windows `System32` 고정 경로 실행 |
| **CDK-R43-03** | **P1 (High)** | `electron/exporters/exportSafety.ts`, `electron/exporters/electronExporter.ts`, `electron/exporters/flutterBdmExporter.ts` | `writeBufferAtomic` `{ flag: 'wx' }` 배타적 임시파일 생성, `{ bigint: true }` `lstatSync`/`fstatSync` 64비트 ino/dev 비교, 지속적 `writeStream` error 리스너, HTTP 206 `If-Range` 검증, `buildSafeCompilerEnv` 화이트리스트 기반 컴파일러 환경변수 전달 |
| **CDK-R43-04** | **P1 (High)** | `electron/mcp/mcpServer.ts`, `electron/mcp/tunnelManager.ts`, `electron/cli/antigravityBridge.ts` | `mcpServer` `activeWorkspace` 및 `authSeq` 세션 시퀀스 검증, `tunnelManager` post-settle 오류 처리 및 Windows `System32\cmd.exe` 고정, `antigravityBridge` `BLOCKED_CLI_ENV_EXACT` 시크릿 환경변수 제거 |
| **CDK-R43-05** | **P2 (High)** | `sdk/asset-utils.ts` | `isSafeAssetDataUri` SVG 보안 검사 강화: 비-hex CSS 이스케이프·백슬래시 줄바꿈 연속 디코딩, 따옴표 인식 `<image>` `href` 검사(안전한 인라인 `data:image/png;base64,...` 허용 유지 + `title="a>b"` 절단 우회 차단), `<a>`/`<mpath>`/`<textPath>` 외부 `href` 차단 |
| **CDK-R43-06** | **P2 (Medium-High)** | `sdk/bdm-manifest.ts`, `sdk/dual-runtime-guard.ts` | `import('fs', { with: ... })` 옵션 객체, `process.getBuiltinModule`, `diagnostics_channel` 등 Node 위험 모듈·템플릿 보간 탐지 강화; `dual-runtime-guard` 혼합 dot+bracket(`codock.school['getInfo']`) 탐지 및 길이 보존 치환으로 분기 오프셋 이동 제거 |
| **CDK-R43-07** | **P2 (Medium)** | `sdk/project-resilience.ts`, `sdk/codock-sdk.ts`, `sdk/ir-core.ts` | Unicode 이스케이프 프로토타입 오염 키 차단, `sysApi.call` `bodockCall` 호출 전 `sysModId`/`action` 선검증, `setStyle`/`setBg`/`setImage` 및 `escapeInlineScript` 방어 강화 |
| **CDK-R43-08** | **P2 (Medium)** | `sdk/flutter-logic-codegen.ts` | 선택적 계산 인덱싱(`?.[]`), 선택적 호출(`?.()`), 선언형 `async` 함수(`Future<dynamic>`), `_startInterval` + `dispose()` 내 `_timers.clear()` 타이머 누수 방지 |
| **CDK-R43-09** | **P2 (Medium)** | `src/App.tsx`, `src/utils/uiTreeUtils.ts`, `src/panels/ExportModal.tsx`, `src/panels/McpPanel.tsx`, `src/builder/CraftCanvas.tsx`, `src/builder/components/index.tsx`, `src/logic/BlocklyWorkspace.tsx`, `src/logic/codockBlocks.ts` | 크로스 계정 동기화 방어(`autosaveBackupTrackerRef` 순서 보장), MCP 토큰 마스킹, 캔버스 정렬 `Number.isFinite` 가드, Blockly 지연 XML 동기화 및 엄격한 npm 패키지명 검증 |
| **CDK-R43-10** | **P3 (Integrity)** | `src/utils/googleDriveSync.ts`, `tests/fixtures/*.flutter.BDM` | `CDK-R37-03` OAuth `state` 하위호환 `console.warn` 폴백 유지 검증 및 공개 `.flutter.BDM` 픽스처 2종 SHA-256 무결성 검증 |

---

## 검증 결과

- **Typecheck**: `npm run typecheck` PASS
- **Electron Build**: `npm run build:electron` PASS
- **Unit & Regression Tests**: `npm test` **820 / 820 PASS** (142 suites, 기존 810 + 신규 `tests/codock-round43-audit.test.mjs` 10건, Windows CRLF-safe)
- **Public Fixture SHA-256 무결성**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (일치)
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (일치)
- **CDK-R37-03 유지 확인**: `git diff src/utils/googleDriveSync.ts` 출력 없음(0줄 변경).
