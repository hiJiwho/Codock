# Codock Studio Round 68 Deep Cross-Audit Report (2026-12-27)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@cbeb68edfc9cd2e66d7cf03dd03773aa84fb8247` (PR #209 / Round 67 squash merge, `1,306/1,306 PASS`, 163 suites, main CI run `51963348457` attempt 2 `3/3 PASS`)
- **Working Branch**: `feat/codock-round68-deep-audit`
- **Test Baseline → Target**: `1,306 / 1,306` PASS (163 suites) → **`1,336 / 1,336` PASS** (`164` suites, `+30` new tests, `0` regressions, **1,330+ 목표 달성**)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 67 교차검증 및 보고서 정확성, (2) Build/Packaging/CI 안정성, (3) Core Security/ReDoS, (4) Electron Main/Exporters/Guards, (5) Network/P2P/MCP/Tunnel, (6) Editor/Canvas/Popup, (7) UI A11y/Modal/Error Redaction, (8) Sync/SDK/Codegen Parity, (9) Tests/macOS·Windows 크로스플랫폼 안정성, (10) Docs/Review Guide Sync.

---

## 1. Round 67 교차검증 (`CDK-R67-01..09`) 및 미반영 정정 (`R68-CAND-01`)

PR #209(`cbeb68ed`) 실제 diff와 `audit/codock_deep_audit_round67_2026-12-26.md`를 전수 대조한 결과, R67 보고서에 "적용함"으로 기재되었으나 실제 PR #209 diff에 없던 **5건**(사전 후보 4건 + 보너스 1건 `pack-self-bdm.mjs:338` 중복 정렬)을 확인했다. 과거 보고서(`round67`)는 이력 불변 정책을 유지하고, 5건 모두 Round 68 실제 코드 diff로 안전하게 반영 완료했다.

| ID | 대상 영역 | PR #209 실제 diff 반영 여부 | R67 교차검증 결과 및 R68 해소 내역 |
| --- | --- | --- | --- |
| `CDK-R67-01` | `sdk/flutter-logic-codegen.ts` `escapeDartStr` | **반영 확인 (PASS)** | Bidi/제로폭/BOM/C0/DEL/C1/서로게이트 이스케이프 유지 확인 |
| `CDK-R67-02` | `sdk/flutter-pubspec.ts` `formatYamlScalar` | **반영 확인 (PASS)** | DEL/C1/제로폭/BOM/Bidi 이스케이프 유지 확인 |
| `CDK-R67-03` | `src/logic/codockBlocks.ts` `escapeJsStringLiteral`, `sdk/bdm-manifest.ts:475` | **반영 확인 (PASS)** | Bidi/제로폭/C1 이스케이프 및 `sys, mod` 예약어 메시지 유지 확인 |
| `CDK-R67-04` | `electronExporter.ts`, `mcpServer.ts`, `flutterBdmExporter.ts` | **부분 미반영 (2/4 누락)** | `validateAsarHeader` `fstat.size !== stat.size`·`mcpServer.ts` `pathPresentNoFollow`는 반영됨. 단, (a) `downloadRuntimeArchiveToFile` 이어받기 `O_NOFOLLOW`+`fstatSync` 및 (b) `flutterBdmExporter.ts` `outEvc` 중복 `existsSync`/`statSync` 제거는 미반영 → **`CDK-R68-04`에서 실제 코드 반영 완료** |
| `CDK-R67-05` | `tunnelManager.ts`, `errorRedaction.ts`, `ExportModal.tsx`, `McpPanel.tsx`, `main.tsx` | **부분 미반영 (1/5 누락)** | `tunnelManager.ts`/`errorRedaction.ts`/`ExportModal.tsx`/`main.tsx`는 반영됨. 단, (c) `McpPanel.tsx:552` `prevSessionToken` 선행 캡처 미반영 → **`CDK-R68-07`에서 실제 코드 반영 완료** |
| `CDK-R67-06` | `sandboxedPopupPreview.ts`, `App.tsx`, `McpPanel.tsx` | **부분 미반영 (1/3 누락)** | `POPUP_PREVIEW_WRAPPER_CSP`·`McpPanel` `pasteInFlightRef`/`aria-busy`는 반영됨. 단, (d) `src/App.tsx:2646` `hasMountedBlocks && mode !== 'split'` 미반영으로 분할뷰 이중 마운트 잔존(동일 패턴 `<CodeEditor>`도 확인) → **`CDK-R68-06`에서 블록·코드 양쪽 실제 코드 반영 완료** |
| `CDK-R67-07` | `scripts/pack-self-bdm.mjs` | **부분 미반영 (1/2 누락 — 보너스 발견)** | 파일별 `O_NOFOLLOW`+`fstatSync`+`try/catch`는 반영됨. 단, 338행 중복 `.sort(codeUnitCompare).sort(...)`가 주석만 수정되고 실제 코드에 잔존 → **`CDK-R68-02`에서 실제 코드 제거 완료** |
| `CDK-R67-08` | `audit/codock_deep_audit_round67_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `R52..R66` 테스트 | **구조 반영 (내용 정오표 5건)** | 과거 보고서 불변 유지, 본 R68 보고서 표에 정오표 및 실제 반영 내역 기록 |
| `CDK-R67-09` | `tests/codock-round67-deep-audit.test.mjs` (30 tests) | **반영 확인 (PASS)** | 30/30 PASS (`1,276 + 30 = 1,306`); 미반영 5건에 대한 실동작·정적 회귀 테스트를 `tests/codock-round68-deep-audit.test.mjs`에 추가 |

---

## 2. Round 68 Findings & Fixes (`CDK-R68-01..09`)

아래 표의 모든 조치는 이번 PR의 실제 커밋된 diff에 1:1로 존재한다.

| ID | 심각도 | 대상 파일 | 핵심 결함 / 경계 이슈 | 조치 내역 |
| --- | --- | --- | --- | --- |
| `CDK-R68-01` | P1 | `tests/codock-round43-audit.test.mjs`, `tests/codock-round44-audit.test.mjs` | (`R68-CAND-05`/`06`) macOS 실기에서 `os.tmpdir()`(`/var/folders/...`)가 `/private/var/folders/...` 심볼릭 링크라 `fs.realpathSync` 없이 생성한 `file://` URL이 생성 `main.js`의 `APP_DIR = fs.realpathSync(__dirname)`과 불일치해 `Unauthorized IPC sender`로 2건 실패 | `round43:82` (`indexHtmlPath`)와 `round44:47` (`path.join(tmpDir, 'index.html')`)에서 `pathToFileURL(fs.realpathSync(...)).href`로 정규화; 전체 `tests/*.test.mjs`의 `pathToFileURL`/`senderFrame`/`os.tmpdir()` 전수 확인 완료 |
| `CDK-R68-02` | P1 | `tests/codock-round55-deep-audit.test.mjs`, `scripts/pack-self-bdm.mjs` | (`R68-CAND-07`) `round55`의 `ensureCompiled()`가 병렬 `node --test tests/*.test.mjs` 실행 중 `dist-electron/`을 `tsc`로 덮어써 `round8`(`CDK-R8-03`) 등에서 `resolveAllowedCorsOrigin is not a function` CI 간헐 실패 유발; `pack-self-bdm.mjs:338` 중복 `.sort(codeUnitCompare)` 잔존 | `ensureCompiled()`가 필수 산출물 5종(`REQUIRED_DIST_FILES`) 존재 여부를 먼저 확인해 `npm test` 선행 빌드 완료 시 `tsc` 재실행을 생략(미존재 시에만 `timeout: 60_000`으로 컴파일); `pack-self-bdm.mjs:338` 중복 `.sort(codeUnitCompare)` 제거 |
| `CDK-R68-03` | P2 | `sdk/ir-core.ts`, `sdk/asset-utils.ts` | (`R68-CAND-04`) `buildWebBdmWidgetHtml`의 `widgetModeScript`와 `escapeInlineScript`가 Bidi(`\u202a-\u202e`, `\u2066-\u2069`)·제로폭/BOM(`\u200b-\u200f`, `\u202f`, `\ufeff`)·DEL/C1(`\u007f-\u009f`) 및 `widgetModeScript`의 `-->`를 미이스케이프; `escapeDart`도 DEL/C1·제로폭·BOM 누락; `hasUnsafeSvgContent` `compact` 정규식이 Bidi/제로폭/C1 미제거 | `escapeInlineScript`·`widgetModeScript`·`escapeDart`에 `[\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\u202f\ufeff]` `\uXXXX` 이스케이프 및 `widgetModeScript` `-->` → `--\u003e` 추가(`CDK-R11-03`/`CDK-R65-03a` 호환 유지); `asset-utils.ts:292` `compact` 정규식 확장 |
| `CDK-R68-04` | P2 | `electron/exporters/flutterBdmExporter.ts`, `electron/exporters/electronExporter.ts`, `tests/codock-round33-audit.test.mjs` | (`R68-CAND-02`/`03`) `flutterBdmExporter.ts` `outEvc` 검증에 링크 팔로우 `existsSync`/`statSync` 사전·사후 중복 프로브 및 `fstatSync` `size` 대조 누락; `electronExporter.ts` `downloadRuntimeArchiveToFile` 이어받기 분기가 `flags: 'a'`로 심볼릭 링크 팔로우 가능 | `flutterBdmExporter.ts` 중복 `existsSync`/`statSync` 제거 및 `lstatSync`+`realpathSync`→`O_RDONLY\|O_NOFOLLOW`(`ENOENT`/`ELOOP`/`ENOTDIR`→`EVC_MISSING`)→`fstatSync` `dev`/`ino`/`size` 대조로 단일화(`round33` 동기화); `electronExporter.ts` 이어받기 분기를 `O_WRONLY\|O_APPEND\|O_NOFOLLOW`+`fstatSync` `dev`/`ino`/`size` 검증→`createWriteStream('', { fd, autoClose: true })`로 전환 |
| `CDK-R68-05` | P2 | `electron/mcp/tunnelManager.ts`, `src/utils/errorRedaction.ts` | 표준 Base64(`+`, `/`) 포함 `eyJ` 토큰 절단 누출, 이스케이프된 JSON 문자열(`\"token\":\"...\"`) 마스킹 우회, C0/유니코드 공백(`\u2000-\u200a`, `\u205f`, `\u3000`) 삽입 우회, `errorRedaction.ts` URL userinfo 내 `@` 뒤 비밀번호 꼬리 누출, `tunnelManager` `exit` 시 `StringDecoder` 잔여 플러시 누락 | 양 파일에 Base64 `+/`, 이스케이프 JSON `\\?["']`, 비공백 C0/DEL/C1·유니코드 공백 제거, URL userinfo(`[^\s/]+@`)·쿼리/프래그먼트 패리티 적용(lookbehind 0건 유지); `tunnelManager.ts` `exit` 핸들러에 `stderrDecoder.end()`/`stdoutDecoder.end()` 플러시 추가 |
| `CDK-R68-06` | P2 | `src/App.tsx`, `src/builder/CraftCanvas.tsx` | `blocks`/`code` 탭 방문 후 `split` 모드 전환 시 숨김 컨테이너의 `<BlocklyWorkspace>`(`App.tsx:2646`)와 `<CodeEditor>`(`App.tsx:2670`)가 분할뷰 인스턴스와 2개 동시 마운트(Blockly 전역 싱글턴·Monaco 동일 URI 충돌); `CraftCanvas.tsx:1950` Escape 선택 해제 시 `stopPropagation()` 누락 | `App.tsx:2646` `hasMountedBlocks && mode !== 'split'`, `App.tsx:2670` `hasMountedCode && mode !== 'split'` 가드로 분할뷰 단일 마운트 보장; `CraftCanvas.tsx:1951` `e.stopPropagation()` 추가 |
| `CDK-R68-07` | P2 | `src/panels/McpPanel.tsx`, `tests/codock-round60-deep-audit.test.mjs` | `toggleServer`에서 `await api.stop()` / `await api.start(...)` 이후 `sessionTokenRef.current`를 읽어 비동기 경계 중 `status.token`이 비워지면 이전 세션 토큰이 오류 메시지에서 미마스킹될 수 있음 | `try` 진입 전 `const prevSessionToken = sessionTokenRef.current;` 선행 캡처 후 `api.stop()`·`api.start(...)`·`catch`의 `redactStatusErrorWithToken`/`redactWithExtraTokens`에 전달(`round60` 단언 동기화) |
| `CDK-R68-08` | Docs | `audit/codock_deep_audit_round68_2026-12-27.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..67-deep-audit.test.mjs` | Round 68 감사 보고서(R67 교차검증 정오표 포함) 신규 작성 및 리뷰 가이드(`cbeb68ed`, `PR #209`, `1,306`→`1,336 tests`) 최신화 필요 | R68 보고서 작성, 리뷰 가이드 최신화, R52~R67 문서 회귀 정규식 16개 파일 동기화(기존 회귀 `0`) |
| `CDK-R68-09` | Test | `tests/codock-round68-deep-audit.test.mjs` | `CDK-R68-01..08` 실행 가능 회귀 테스트 및 보고서 정확성 자가 감사 테스트 확보(1,330+ 목표) | `tests/codock-round68-deep-audit.test.mjs` **30개** 신규 테스트 추가 (`1,306 + 30 = 1,336`, 회귀 `0`) |

---

## 3. Verified Clean 영역

- **원시 백드롭 핸들러 (`useBackdropDismiss`)**: `src/` 전체 전수 검색 결과 `src/utils/useBackdropDismiss.ts` 외부 원시 `target === currentTarget` 핸들러 **0건**.
- **ReDoS 선형성 & Safari/WebKit 호환성**: `sdk/`·`src/` 전체 lookbehind(`(?<=` / `(?<!`) **0건**; 50KB~80KB 병적 입력 기준 주요 정규식 전부 ≤ 4ms 선형 동작 확인.
- **크로스플랫폼(macOS·Linux·Windows) 유지 확인**: `.github/workflows/build.yml`의 `build-macos`/`attach-macos-release`, `scripts/electron-signing-config.cjs`의 `macConfig`, `electron/exporters/electronExporter.ts`의 `darwin-arm64`, `src/panels/ExportModal.tsx`의 `ALL_PLATFORMS`·macOS 분기 전부 무삭제·무비활성화 유지.
- **Electron 메인/프리로드/보안 가드**: `electron/main.ts`, `electron/securityGuards.ts`, `electron/updater.ts`, `electron/preload.ts`, `electron/preload-preview.ts`의 `requireMainSender`, `terminateProcessTree` PID 가드, `isPathWithinAllowedRoots`, `previewWindow` 샌드박스 격리, `before-quit` 정리 경로 정상 확인.

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: **PASS**
- `npm test`: **`1,336 / 1,336` PASS** (`164` suites, `0` fail — 기존 `1,306` + R68 신규 `30`)
- `npm run build:web`: **PASS**
- `npm run build`: **PASS**

---

## 5. 불변 계약(Immutable Contracts) 검증

- `src/utils/googleDriveSync.ts` **134행 & 402행** 원형 유지 (`CDK-R37-03`):
  `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');`
- 공개 픽스처 2종 SHA-256 불변:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 파일 무수정 (`firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/` 등): `git diff` **0건**
- 크로스플랫폼(macOS·Linux·Windows) 지원 유지: `build-macos`/`attach-macos-release`, `macConfig`, `darwin-arm64`, `ALL_PLATFORMS` 모두 유지.
