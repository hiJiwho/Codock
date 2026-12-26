# Codock Studio Round 67 Deep Cross-Audit Report (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@46fa3ce985e1bdaf9a9b768e923775edcf675965` (PR #208 / Round 66 squash merge, `1,276/1,276 PASS`, 162 suites, main CI run `51957001539` 3/3 PASS)
- **Working Branch**: `feat/codock-round67-deep-audit`
- **Test Baseline → Target**: `1,276 / 1,276` PASS (162 suites) → **`1,306 / 1,306` PASS** (`163` suites, `+30` new tests, `0` regressions, **1,300+ 목표 달성**)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 66 교차검증, (2) Build/Packaging/CI, (3) Core Security/ReDoS, (4) Electron Main/Exporters/Guards, (5) Network/P2P/MCP/Tunnel, (6) Editor/Canvas/Popup, (7) UI A11y/Modal/Error Redaction, (8) Sync/SDK/Codegen Parity, (9) Tests/Baseline, (10) Docs/Review Guide Sync.

---

## 1. Round 66 교차검증 (`CDK-R66-01..09`)

| ID | 대상 영역 | R66 수정 유지 여부 | R66 교차검증 발견 및 R67 후속 조치 |
| --- | --- | --- | --- |
| `CDK-R66-01` | `src/utils/sandboxedPopupPreview.ts` `POPUP_PREVIEW_WRAPPER_CSP` | 유지됨 (`allow-same-origin` 미부여, R42/R3 테스트 동기화) | CSP3에서 `base-uri`·`form-action`은 `default-src 'none'` 폴백이 적용되지 않아 `allow-forms`와 결합 시 외부 폼 제출 가능 → **`CDK-R67-06`에서 `base-uri 'none'; form-action 'none';` 추가** |
| `CDK-R66-02` | `sdk/bdm-manifest.ts` `buildDriveCopyProjectId` · `src/App.tsx:551` | 유지됨 (PASS) | 64자 상한 및 `normalizeProjectId` 2회 정규화 정상 동작 확인 |
| `CDK-R66-03` | `sdk/bdm-manifest.ts` `BODOCK_RESERVED_ID_REGEX` · `isReservedProjectId` · `normalizeCodeForSecurityScan` | 유지됨 | `validateBdmManifest:475` 오류 메시지가 `sys-, mod-`만 안내해 단독 `sys`/`mod` 거부 사유 표기 미흡 → **`CDK-R67-03`에서 `sys, mod, sys-, mod-`로 정합화** |
| `CDK-R66-04` | `electron/exporters/electronExporter.ts` `validateAsarHeader` · `validateElectronRuntimeDir` · `mcpServer.ts` `clearRecoverySnapshotFromDir` | 유지됨 | `validateAsarHeader:332` `fstat.size !== stat.size` 대조 누락, `downloadRuntimeArchiveToFile` 이어받기 `O_NOFOLLOW`+`fstatSync` 대칭 누락, `mcpServer.ts` 로드 경로 `existsSync` 비대칭 → **`CDK-R67-04`에서 일괄 보강** |
| `CDK-R66-05` | `electron/mcp/tunnelManager.ts` · `src/panels/McpPanel.tsx` · `src/panels/ExportModal.tsx` | 유지됨 | `tunnelManager.ts` OSC/8-bit CSI/전각/NBSP/HTTP 인증 헤더·멀티바이트 청크 분할 우회, `errorRedaction.ts` 마스킹 패리티 불일치, `ExportModal` `web-deploy` `redactExportResult` 누락, `McpPanel` `stop()` 전 세션 토큰 캡처 타이밍 → **`CDK-R67-05`에서 일괄 보강** |
| `CDK-R66-06` | `src/App.tsx` `handleRunPopup` · `FreeCanvas.tsx` Escape IME · `ir-core.ts` `__safeStorage` · 스킴 denylist | 유지됨 (PASS) | 세대 가드, IME 가드, `SecurityError` 한정 비활성화, 6종 확장/내부 스킴 denylist 정상 동작 확인 |
| `CDK-R66-07` | `scripts/pack-self-bdm.mjs` NFC/TOCTOU · `PanelErrorBoundary.tsx` `componentDidCatch` | 유지됨 | `pack-self-bdm.mjs:338` 중복 `.sort(codeUnitCompare).sort(...)` 잔존 및 `readFileSync` 개별 `O_NOFOLLOW`+`try/catch` 미적용 → **`CDK-R67-07`에서 제거 및 보강** |
| `CDK-R66-08` | `audit/codock_deep_audit_round66_2026-12-26.md` · `docs/codock_user_review_guide_2026-12-26.md` | 유지됨 | R66 보고서 55행 표기(`28` vs 실제 `29`) 확인(과거 보고서 불변 유지, R67 보고서 전 구간 `+30` 일치) |
| `CDK-R66-09` | `tests/codock-round66-deep-audit.test.mjs` (29 tests) | 유지됨 (PASS) | 29/29 PASS 확인 (`1,247 + 29 = 1,276`) |

---

## 2. Round 67 Findings & Fixes (`CDK-R67-01..09`)

| ID | 심각도 | 대상 파일 | 핵심 결함 / 경계 이슈 | 조치 내역 |
| --- | --- | --- | --- | --- |
| `CDK-R67-01` | P3 | `sdk/flutter-logic-codegen.ts` | (`R67-CAND-01`) `escapeDartStr`가 `\u2028`/`\u2029`·C0/DEL만 이스케이프하고 **Bidi 제어문자(`\u202a-\u202e`, `\u2066-\u2069`)·제로폭/BOM·C1·고아 서로게이트**를 미이스케이프해 생성 `main.dart` 문자열 리터럴·템플릿·객체 키·`codock.*` 호출에 원문 Bidi가 유입됨 | `sdk/ir-core.ts` `escapeDart`와 패리티를 맞춰 `escapeDartStr`에 `[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff\uD800-\uDFFF]` `\uXXXX` 이스케이프 적용 |
| `CDK-R67-02` | P3 | `sdk/flutter-pubspec.ts` | (`R67-CAND-02`) `formatYamlScalar`가 `[\x7f\u0080-\u009f]`·`\u2028`·`\u2029`만 이스케이프하고 **Bidi(`\u202a-\u202e`, `\u2066-\u2069`)·제로폭/BOM(`\u200b-\u200f`, `\u202f`, `\ufeff`)** 을 미이스케이프해 `buildFlutterStandalonePubspecYaml`의 `description`/`sdk`에 원문 유출 | `MANIFEST_UNSAFE_CTRL_OR_BIDI_RE`와 동일 문자군을 `\uXXXX`로 이스케이프하도록 `formatYamlScalar` 확장 |
| `CDK-R67-03` | P3 | `src/logic/codockBlocks.ts`, `sdk/bdm-manifest.ts` | (`R67-CAND-03`) `escapeJsStringLiteral`이 `<`/`>`·`\u2028`/`\u2029`만 이스케이프하고 **Bidi·제로폭/BOM·DEL/C1**을 미이스케이프; `validateBdmManifest:475` 오류 메시지에 단독 `sys`/`mod` 표기 누락 | `escapeJsStringLiteral`에 `[\x7f\u0080-\u009f\u200b-\u200f\u202a-\u202e\u202f\u2066-\u2069\ufeff]` `\uXXXX` 이스케이프 추가; `validateBdmManifest` 오류 메시지에 `sys, mod` 명시 |
| `CDK-R67-04` | P2 | `electron/exporters/electronExporter.ts`, `electron/mcp/mcpServer.ts`, `electron/exporters/flutterBdmExporter.ts` | `validateAsarHeader` `fstat.size !== stat.size` 대조 누락; `downloadRuntimeArchiveToFile` 이어받기 분기에 `O_NOFOLLOW`+`fstatSync` 미적용; `mcpServer.ts` 프로젝트/스냅샷 로드가 `fs.existsSync`를 사용해 dangling symlink 미감지; `flutterBdmExporter.ts` `outEvc`에 불필요한 `existsSync`/`statSync` 사전 프로브 잔존 | `validateAsarHeader`에 `fstat.size !== stat.size` 추가; 이어받기 분기에 `lstatSync`→`O_WRONLY\|O_APPEND\|O_NOFOLLOW`→`fstatSync` `dev`/`ino` 대조 적용; `mcpServer.ts`에 `pathPresentNoFollow` 도입; `flutterBdmExporter.ts` `lstatSync` 단독 경로로 단순화 |
| `CDK-R67-05` | P2 | `electron/mcp/tunnelManager.ts`, `src/utils/errorRedaction.ts`, `src/panels/ExportModal.tsx`, `src/panels/McpPanel.tsx`, `src/main.tsx` | `sanitizeTunnelStderrLine`에 OSC/8-bit CSI·전각 ASCII·NBSP·HTTP 인증/쿠키 헤더·`password`/`secret` 키·`StringDecoder` 멀티바이트 청크 경계 처리 누락; `errorRedaction.ts` 마스킹 패리티 불일치; `ExportModal` `web-deploy` 결과 `redactExportResult` 누락; `McpPanel` `stop()` 전 세션 토큰 선행 캡처 누락; `main.tsx` `componentDidCatch` `try/catch` 누락 | `tunnelManager.ts`에 OSC/8-bit CSI 제거·전각 폴딩·NBSP 정규화·인증/쿠키 헤더·`password`/`secret` 마스킹 및 `StringDecoder('utf8')` 도입; `errorRedaction.ts` 패리티 동기화(lookbehind 0건 유지); `ExportModal` `web-deploy`에 `redactExportResult` 적용; `McpPanel` `prevSessionToken` 선행 캡처; `main.tsx` `componentDidCatch` `try/catch` 보호 |
| `CDK-R67-06` | P3 | `src/utils/sandboxedPopupPreview.ts`, `src/App.tsx`, `src/panels/McpPanel.tsx` | `POPUP_PREVIEW_WRAPPER_CSP`에 `base-uri 'none'; form-action 'none';` 누락; `blocks` 방문 후 `split` 전환 시 `<BlocklyWorkspace>` 2개 동시 마운트; `McpPanel` P2P 붙여넣기/적용 버튼 `aria-busy` 및 중복 클립보드 읽기 가드 누락 | `POPUP_PREVIEW_WRAPPER_CSP`에 `base-uri 'none'; form-action 'none';` 추가; `App.tsx`에서 `hasMountedBlocks && mode !== 'split'` 가드로 분할뷰 단일 마운트 보장; `McpPanel`에 `pasteInFlightRef` 및 `aria-busy={p2pBusy}` 추가 |
| `CDK-R67-07` | P3 | `scripts/pack-self-bdm.mjs` | `blockly/media` 정렬에 중복 `.sort(codeUnitCompare).sort(...)` 잔존 및 `fs.readFileSync(realFull)` 단일 파일 실패 시 전체 `blockly/media` 루프 중단·`O_NOFOLLOW` 미적용 | 중복 `.sort(codeUnitCompare)` 제거 및 파일별 `O_NOFOLLOW` + `fstatSync` `dev`/`ino` 검증 + 개별 `try/catch` 적용 |
| `CDK-R67-08` | Docs | `audit/codock_deep_audit_round67_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..66-deep-audit.test.mjs` | Round 67 감사 보고서 신규 작성 및 리뷰 가이드 기준 커밋/브랜치/테스트 수(`1,306 tests`) 동기화 필요 | R67 감사 보고서 작성, 리뷰 가이드 최신화, R52~R66 문서 회귀 정규식 15개 파일 동기화 |
| `CDK-R67-09` | Test | `tests/codock-round67-deep-audit.test.mjs` | `R67-CAND-01..03` 동작·정적 회귀, `CDK-R65-03a` `buildFlutterDartSource`/`buildFlutterStandaloneDartSource` 동작 테스트 보강, `CDK-R67-04..08` 및 불변 계약 회귀 테스트 확보(1,300+ 목표) | `tests/codock-round67-deep-audit.test.mjs` 30개 신규 테스트 추가 (`1,276 + 30 = 1,306`, 회귀 `0`) |

---

## 3. Verified Clean 영역

- **원시 백드롭 핸들러 (`useBackdropDismiss`)**: `src/` 전체 전수 검색 결과 `src/utils/useBackdropDismiss.ts` 외부 원시 `target === currentTarget` 핸들러 **0건**, 모달 10곳 전부 `useBackdropDismiss` 적용 유지.
- **ReDoS 선형성 & Safari/WebKit 호환성**: `sdk/`·`src/` 전체 lookbehind(`(?<=` / `(?<!`) **0건**; 40K~50K 병적 입력 기준 주요 정규식 전부 ≤ 2ms 선형 동작 확인.
- **크로스플랫폼(macOS·Linux·Windows) 유지 확인**: `.github/workflows/build.yml`의 `build-macos`/`attach-macos-release`, `scripts/electron-signing-config.cjs`의 `macConfig`, `electron/exporters/electronExporter.ts`의 `darwin-arm64`, `src/panels/ExportModal.tsx`의 `ALL_PLATFORMS`·macOS 분기 전부 무삭제·무비활성화 유지.
- **P2P/MCP 프로토콜 보안**: `sdk/p2p-mcp-protocol.ts`(깊이/중복 키/비정규 base64url/원본 길이 상한), `sdk/p2p-mcp-transport.ts`(세대 격리/슬라이딩 윈도우 역방향 클럭 방어/nonce 리플레이 방어), `electron/mcp/mcpServer.ts`(SHA-256 `timingSafeEqual`, Host/CORS 검증, 동시 요청 32/본문 5MB 제한) 정상 확인.

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: **PASS**
- `npm test`: **`1,306 / 1,306` PASS** (`163` suites, `0` fail — 기존 `1,276` + R67 신규 `30`)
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
