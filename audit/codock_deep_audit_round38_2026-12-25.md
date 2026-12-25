# Codock Deep Audit Report — Round 38 (2026-12-25)

- **대상 저장소**: `hiJiwho/Codock`
- **작업 브랜치**: `feat/codock-round38-audit`
- **감사 기준 커밋**: `259f3cc9581480f973c0bcb4c50e8828de0ab04f` (PR #179, R37 스쿼시 머지 후 `main`)
- **유지 제약**: `CDK-R37-03` (`src/utils/googleDriveSync.ts`) OAuth `state` 브로커 전환 하위호환 동작(`state` 미에코 시 `console.warn` 후 계속 진행)은 Bodock PR #333 배포 전까지 **변경 없이 그대로 유지**.
- **감사 범위**:
  1. `src/builder/`, `src/components/`, `src/App.tsx`: React 상태 경합, ErrorBoundary 격리, 잘못된 Craft JSON 방어, 비동기 Drive/IPC 언마운트·세대 가드
  2. `src/panels/`: `AntigravityPanel`, `AssetStudioPanel`, `McpPanel`, `ExportModal` 경합·페이로드 검증·IME·예외 복구
  3. `electron/`: IPC `senderFrame` fail-closed 검증, 독립 실행 Electron 앱 보안(CSP/`will-redirect`/`will-frame-navigate`/dangling symlink `safePath`), SHASUMS256 스트리밍 크기 제한, Flutter 컴파일러 타임아웃 폴백, Windows `cmd.exe` 따옴표 차단
  4. `sdk/` 및 `tests/`: `codock-cli` 심링크 선제 검증 및 Windows 대소문자 정규화, 프로토타입 오염 차단, Dart 코드젠 `NaN`/`Infinity` 및 파서 재귀 깊이 제한, 크로스플랫폼 회귀 테스트 보강

---

## 1. Round 38 수정 내역 (`CDK-R38-01` ~ `CDK-R38-12`)

| ID | 심각도 | 영역 | 대상 파일 | 핵심 수정 내용 |
|---|---|---|---|---|
| **CDK-R38-01** | P1 | SDK / CLI | `sdk/codock-cli.mjs` | `pack-web-deploy`에서 `fs.mkdirSync(path.dirname(dest), { recursive: true })` 실행 **이전**에 기존 상위 경로 세그먼트를 순회하며 심링크 및 `realOut` 이탈 여부를 선제 검증하여 심링크를 통한 루트 외부 디렉터리 생성 차단. Windows 경로 대소문자 차이를 고려한 `isWithinRealOut` 정규화 추가. |
| **CDK-R38-02** | P2 | Electron Exporter | `electron/exporters/electronExporter.ts` | 생성되는 독립 실행 Electron 앱(`buildStandaloneMainJs`)의 `requireMainSender`에 `event.senderFrame === event.sender.mainFrame` fail-closed 검증 추가. `createWindow()`에 `will-redirect`, `will-frame-navigate`, `session.webRequest.onHeadersReceived` CSP 헤더 주입 추가. `safePath()`의 `ENOENT` 상위 탐색 중 `lstatSync(probe).isSymbolicLink()`로 dangling symlink 조상 경로 탈출 차단. |
| **CDK-R38-03** | P2 | Electron Exporter | `electron/exporters/electronExporter.ts` | `fetchExpectedElectronSha256`에서 전체 본문을 `resp.text()`로 메모리에 버퍼링하기 전에 `Content-Length` 상한(`MAX_SHASUMS256_BYTES`) 선제 검사 및 `resp.body.getReader()` 스트리밍 바이트 상한 적용(초과 시 즉시 `reader.cancel()` 후 거부). |
| **CDK-R38-04** | P2 | Electron Exporter | `electron/exporters/flutterBdmExporter.ts` | `runCompilerProcessAsync`의 `stdio`를 `['ignore', 'pipe', 'pipe']`로 변경하여 stdin EOF 대기 행 방지. 타임아웃 경로에도 `abortFallbackTimer`와 동일한 `timeoutFallbackTimer`(1500ms, `cleanup()`에서 해제)를 추가해 자식/손자 프로세스가 파이프를 열어둔 채 종료되지 않아도 영구 행 없이 `ETIMEDOUT`으로 거부. |
| **CDK-R38-05** | P2 | Electron Main / Guards | `electron/main.ts`, `electron/securityGuards.ts` | `main.ts`의 `requireMainSender` 및 `window-controls`에서 `event.senderFrame`/`event.sender.mainFrame` 누락 시 fail-open 되던 조건을 fail-closed로 전환. `securityGuards.ts`의 `quoteWindowsCmdArg`가 `cmd.exe`에서 무효한 `""` 이스케이프 대신 `"` 문자를 명시적으로 거부하도록 보강. |
| **CDK-R38-06** | P2 | SDK / Runtime | `sdk/codock-sdk.ts`, `sdk/ir-core.ts` | `normalizeCapabilities` 및 런타임 심 `hostCapabilities`에서 `__proto__`, `constructor`, `prototype` 키를 필터링하고 `Object.create(null)`로 생성하여 프로토타입 오염·섀도잉 차단. `ir-core.ts`의 `codock-preview-control` 메시지 리스너에 `window.parent === window` 차단 추가. |
| **CDK-R38-07** | P2 | SDK / Dart Codegen | `sdk/flutter-logic-codegen.ts`, `tests/codock-round8-audit.test.mjs` | Dart 코드젠에 `_toSafeInt` 헬퍼를 도입해 `parseInt` 기수(2..36 클램프), `codock.delay`, `Timer.periodic`, `_startInterval`의 `NaN`/`Infinity`/음수 `.toInt()` 런타임 크래시(`UnsupportedError`) 방지 및 `_setProgress`의 `isFinite` 가드 추가. `Parser`에 `MAX_PARSE_DEPTH = 128` 중첩 깊이 제한(중첩 괄호·블록·단항 연산·템플릿 리터럴 `subParser` 공유)을 도입해 `RangeError` 스택 오버플로 차단. |
| **CDK-R38-08** | P2 | App / State | `src/App.tsx`, `tests/ts-divergence-confirm-guard.test.mjs` | 분할 보기(`mode === 'split'`)의 `CraftCanvas`와 `CodeEditor`를 `PanelErrorBoundary`로 감싸 렌더링 예외 격리. `api.onProjectMutated` 외부 MCP 페이로드에 `migrateAndSanitizeProject` 적용. `isMountedRef`, `authGenRef`, `projectLoadGenRef` 도입으로 Google Drive 비동기 요청(`refreshDriveFiles`, `handleOpenDriveProject`, `handleSyncToDrive`)의 로그아웃/프로젝트 전환/언마운트 경합 차단. `ws.getDefaultDir()`에 언마운트 가드 및 `.catch()` 추가. `handleSave`에서 `handleSyncToDrive` 반환값(`synced`)이 `true`일 때만 저장 완료 체크 표시. |
| **CDK-R38-09** | P2 | Builder | `src/builder/CraftCanvas.tsx` | `<Frame data={activeJson}>` 전달 전 `MAX_CRAFT_UI_JSON_BYTES` 및 `isValidCraftUiJson` 검증을 `useMemo`로 적용해 손상/초대형 JSON 마운트·서피스 전환 시 안전한 폴백 렌더링 보장. `StageAssetDropWrapper.onDrop`에서 `parsed.id`/`parsed.name` 타입 및 공백 검증 강화. |
| **CDK-R38-10** | P2 | Panels | `src/panels/AntigravityPanel.tsx` | `launchGenRef`를 도입해 `launch()` 진행 중 `stopSession()` 호출 시 늦게 완료된 `cli.start()` 세션을 즉시 `cli.kill()`로 회수하여 고아 CLI 세션 방지. `appendCappedTerminalLine` 및 `cli.onOutput`의 비객체/비문자열 페이로드 방어와 `typeof unsubscribe === 'function'` 클린업 가드 추가. `#antigravity-terminal-stdin` 입력창에 한글 IME 조합 중(`isComposing || keyCode === 229`) `Enter` 제출 방지 추가. |
| **CDK-R38-11** | P2 | Panels | `src/panels/AssetStudioPanel.tsx` | `uploadChainRef` 프로미스 체인으로 동시 `handleFiles` 파일 드롭/업로드 배치를 직렬화하여 용량/개수 검증 우회 및 오류 상태 덮어쓰기 방지. |
| **CDK-R38-12** | P2 | Panels | `src/panels/McpPanel.tsx`, `src/panels/ExportModal.tsx` | `McpPanel`의 `api.onLog`에서 비문자열 페이로드 정규화 및 단일 로그 라인 상한(`8,192`자) 적용. `ExportModal`의 `workspace.openPath` 호출에 `.catch()` 핸들러를 추가해 폴더 열기 실패 시 미처리 프로미스 거부 방지 및 사용자 알림 제공. |

---

## 2. 검증 결과

- `npm ci`: **PASS**
- `npm run typecheck`: **PASS**
- `npm run build:electron`: **PASS**
- `npm test`: **PASS** (762/762 pass, 138 suites, 0 fail, 0 skipped — `tests/codock-round38-audit.test.mjs` 12개 회귀 테스트 포함)
- **공개 `.flutter.BDM` 픽스처 무결성 (SHA-256 유지)**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- **CDK-R37-03 OAuth 전환 하위호환 확인**: `src/utils/googleDriveSync.ts` 미수정 (`git diff` 0줄).
