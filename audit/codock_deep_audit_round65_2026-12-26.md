# Codock Studio Round 65 Deep Cross-Audit Report (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@7feda980110d29e6c0e08b96018534a65e25cbfa` (PR #206 / Round 64 squash merge, `1,220/1,220 PASS`, 160 suites, CI run `51946383920` 3/3 PASS)
- **Working Branch**: `feat/codock-round65-deep-audit`
- **Test Baseline → Target**: `1,220 / 1,220` PASS (160 suites) → **`1,247 / 1,247` PASS** (161 suites, `+27` new tests, `0` regressions)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 64 교차검증, (2) Build/Packaging/CI, (3) Core Security/ReDoS (`R65-CAND-01`), (4) Electron Main/Exporters/Guards, (5) Network/WebRTC/MCP/Tunnel, (6) Editor/Canvas/Focus/Shortcuts, (7) UI A11y/Modals/Error Redaction, (8) Sync/SDK/Resilience (`R65-CAND-02`), (9) Test Suite/Regression, (10) Docs/Review Guide Sync.

---

## 1. Round 64 교차검증 (`CDK-R64-01..09`)

| ID | 대상 영역 | R64 수정 유지 여부 | R64 교차검증 발견 및 R65 후속 조치 |
| --- | --- | --- | --- |
| `CDK-R64-01` | `sdk/bdm-manifest.ts`, `sdk/codock-sdk-extension.ts`, `sdk/asset-utils.ts` | 유지 (`BDM_ID_REGEX`, `normalizeProjectId`, `MANIFEST_UNSAFE_CTRL_OR_BIDI_RE`, `valStart + 2049`) | 3중 반복 토큰(`codock-codock-codock`), zero-width/BOM/LS/PS 제어문자 및 `\u{d800}` 서로게이트 디코딩 엣지 확인 → `CDK-R65-02`에서 보완 |
| `CDK-R64-02` | `electron/mcp/mcpServer.ts` | 유지 (`normalizeProjectId`, `JSON.stringify` + `\u2028`/`\u2029` 이스케이프) | 추가 실행 코드 문자열 삽입 없음 확인 (PASS) |
| `CDK-R64-03` | `src/panels/HomeScreen.tsx` | 유지 (`sanitizeHomeProjectId` → `normalizeProjectId(..., { fallback: 'class-app' })`) | 정상 동작 확인 (PASS) |
| `CDK-R64-04` | `src/logic/BlocklyWorkspace.tsx` | 유지 (`.codock-sdk-modal-backdrop` `useBackdropDismiss`) | `src/` 전역 원시 백드롭 핸들러 0건 확인 (PASS) |
| `CDK-R64-05` | `electron/exporters/flutterBdmExporter.ts`, `electron/exporters/electronExporter.ts` | 유지 (`buildEvcPkgName` → `sanitizeDartPackageName`, `pathPresentNoFollow` 승격) | `electronExporter.ts`의 `asarPath` `existsSync`·`validateAsarHeader` `O_NOFOLLOW` 미적용 및 롤백 IIFE 중복 확인 → `CDK-R65-04`에서 보완 |
| `CDK-R64-06` | `sdk/web-bdm-browser.ts`, `electron/mcp/tunnelManager.ts`, `src/utils/googleDriveSync.ts`, `src/main.tsx` | 유지 (`sanitizeWranglerWorkerName`, stderr/Drive 마스킹, `CodockErrorBoundary`) | `Error` 인스턴스 state 미마스킹(`src/main.tsx:19`), 미닫힘 JSON 시크릿(`googleDriveSync.ts:499`), zero-width/다중 토큰(`tunnelManager.ts`) 확인 → `CDK-R65-05`에서 보완 |
| `CDK-R64-07` | `scripts/pack-self-bdm.mjs` | 유지 (`blockly/media/${entry}` NFC 정규화, 기존 테스트 충돌 없음) | `readdirSync` 정렬이 NFC 정규화 전에 수행되고 `realpathSync(full)` TOCTOU `try/catch` 누락 확인 → `CDK-R65-07`에서 보완 |
| `CDK-R64-08` | `audit/codock_deep_audit_round64_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md` | 유지 | R65 신규 보고서 작성 및 리뷰 가이드/회귀 정규식 동기화 (`CDK-R65-08`) |
| `CDK-R64-09` | `tests/codock-round64-deep-audit.test.mjs`, 불변 계약 | 유지 (`googleDriveSync.ts` 134/402행 및 픽스처 2종 SHA-256 일치) | R65 신규 27개 테스트 추가 (`1,220 + 27 = 1,247`, `CDK-R65-09`) |

---

## 2. Round 65 Findings & Fixes (`CDK-R65-01..09`)

| ID | 심각도 | 대상 파일 | 발견된 결함 / 엣지 케이스 | 조치 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R65-01` | P3 (`R65-CAND-01`) | `sdk/bdm-manifest.ts`, `src/panels/ProjectSettingsModal.tsx`, `tests/project-settings-validation-a11y.test.mjs` | `ProjectSettingsModal.tsx`의 로컬 `MODULE_ID_RE`가 `BDM_ID_REGEX`보다 넓어 `my_app`/`my.app`/`a`/70자/`sys-app`/`mod-app`/`codock`을 유효로 표시하고 `onChange`가 `.`/`_`를 보존하며, 힌트 `<span>`이 `<label>` 내부에 중첩되어 스크린리더 이중 낭독 발생 | 공용 `validateProjectId()` 도입 및 모달 검증 통일, `onChange` 필터를 kebab-case(`[^a-z0-9-]` → `-`)로 축소, 예약 접두사·자체 모듈 ID별 오류 힌트 표시, 힌트 `<div role="alert">`를 `<label>` 밖으로 이동 및 기존 테스트 동기화 |
| `CDK-R65-02` | P3 (`R65-CAND-02`) | `sdk/project-resilience.ts`, `sdk/bdm-manifest.ts` | `migrateAndSanitizeProject`가 빈 `meta.id`만 보정하고 형식·예약 접두사·`codock` 자체 모듈 ID를 정규화하지 않아 손상 프로젝트가 내보내기 실패 상태로 남음; `normalizeProjectId` 3중 반복 토큰(`codock-codock-codock`), `MANIFEST_UNSAFE_CTRL_OR_BIDI_RE` zero-width/BOM/LS/PS 누락, `normalizeCodeForSecurityScan` `\u{d800}` 서로게이트 허용 | `migrateAndSanitizeProject`에 `normalizeProjectId` 적용 및 변경 시 `repairedFields.push('meta.id')` 기록; `normalizeProjectId` `/^app(?:-app)*$/` 보강, `MANIFEST_UNSAFE_CTRL_OR_BIDI_RE` 확장, `\u{...}` 서로게이트 범위 차단 |
| `CDK-R65-03` | P3 | `sdk/ir-core.ts`, `src/App.tsx` | `escapeDart`가 Bidi override/isolate 제어문자를 이스케이프하지 않음; `__safeStorage.clearByPrefix`가 모든 예외에서 `__nativeStorage = null` 처리; `App.tsx` Drive 사본 생성(`asNewCopy`)이 64자 상한을 초과할 수 있음 | `escapeDart`에 `\u202a-\u202e`/`\u2066-\u2069` 이스케이프 추가; `clearByPrefix`를 `SecurityError` 한정 비활성화로 정렬; Drive 사본 기본 ID를 ≤54자로 절단 후 `-copy-xxxx` 결합 |
| `CDK-R65-04` | P3 | `electron/exporters/electronExporter.ts`, `electron/main.ts` | `validateElectronRuntimeDir`의 `asarPath` 존재 확인이 `fs.existsSync`를 사용하고 `validateAsarHeader`가 `lstatSync`/`O_NOFOLLOW` 없이 열기 수행; 롤백 블록에 `targetPresentNoFollow` 인라인 IIFE 중복 잔존; `electron/main.ts` `shell:openPath`의 `fs.existsSync` 사용 | `asarPath` 확인을 `pathPresentNoFollow` + `lstatSync` + `O_NOFOLLOW`로 강화, 롤백 `targetPresentNoFollow`를 `pathPresentNoFollow(targetDir)`로 통합, `shell:openPath`를 `pathPresentNoFollow(resolvedTarget)`로 교체 |
| `CDK-R65-05` | P3 | `electron/mcp/tunnelManager.ts`, `src/utils/googleDriveSync.ts`, `src/main.tsx`, `src/panels/McpPanel.tsx`, `src/panels/ExportModal.tsx` | `tunnelManager.ts` 마스킹이 zero-width 문자·`CLOUDFLARE_API_TOKEN`/`CF_API_TOKEN`/`tunnel_token`/따옴표 `Bearer`/비밀번호 내 `@` URL을 우회; `googleDriveSync.ts:499` 미닫힘 JSON 시크릿 누락; `CodockErrorBoundary`가 `Error` 인스턴스를 state에 원문 보관; `McpPanel` P2P detail/error/RPC 요약 및 `ExportModal` `DUAL_RUNTIME_REQUIRED` 오류 미마스킹 | `sanitizeTunnelStderrLine` zero-width 제거·토큰 키/따옴표 `Bearer`/URL userinfo 보강, `googleDriveSync.ts:499` `(?:"|$)` 적용(134·402행 불변), `CodockErrorBoundary.redactErrorInstance` 및 빈 메시지 폴백 추가, `McpPanel`/`ExportModal` 마스킹 적용 |
| `CDK-R65-06` | P3 | `src/App.tsx` | `Ctrl+S`/`Cmd+S` 리스너가 bubble 단계에 등록되어 `FreeItem` 인라인 입력의 `stopPropagation()`에 삼켜질 수 있고, `isDomModalOpen`이 `window.getComputedStyle` 존재 가드 누락 | `Ctrl+S` 리스너를 capture 단계(`true`)로 등록하고 `isDomModalOpen`에 `typeof window.getComputedStyle !== 'function'` 가드 추가 |
| `CDK-R65-07` | P3 | `scripts/pack-self-bdm.mjs` | Vite 보조 엔트리 및 `blockly/media` 정렬이 NFC 정규화 전에 수행되어 macOS(NFD) vs Linux/Windows(NFC) 간 ZIP 중앙 디렉터리 정렬 차이 가능성, `fs.realpathSync(full)` TOCTOU 예외 미처리 | 보조 엔트리 `zipPath` 및 `blockly/media` 정렬 키를 NFC 기준으로 통일하고 `fs.realpathSync(full)`에 `try/catch` TOCTOU 가드 추가 |
| `CDK-R65-08` | Docs | `audit/codock_deep_audit_round65_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..64-deep-audit.test.mjs` | R65 감사 보고서·리뷰 가이드 및 R52~R64 문서 회귀 정규식 최신화 필요 | Round 65 보고서 작성, 리뷰 가이드 기준 커밋(`7feda980`, PR #206, 1,220→1,247 tests) 갱신, R52~R64 13개 회귀 테스트 동기화 |
| `CDK-R65-09` | Test | `tests/codock-round65-deep-audit.test.mjs` | R65 신규 결함·엣지(`R65-CAND-01`, `R65-CAND-02` 포함) 및 불변 계약 회귀 보호 필요 | 실행 가능한 회귀 테스트 27건 추가 (`1,220 + 27 = 1,247` PASS, 회귀 0) |

---

## 3. Verified Clean 영역

- **R64 `buildEvcPkgName` → `sanitizeDartPackageName` 회귀**: 다른 익스포터 호출처 없음(`flutterBdmExporter.ts:618` 단독 사용), 예약어·숫자 선두·64자 상한 정상.
- **원시 모달 백드롭 클릭 핸들러**: `src/` 전역 감사 결과 `src/utils/useBackdropDismiss.ts` 외 미전환 원시 `target === currentTarget` 백드롭 핸들러 0건.
- **Safari/WebKit 정규식 호환성**: `sdk/`·`src/`·`electron/`·`scripts/` 전역 lookbehind(`(?<=`/`(?<!`) 0건.
- **Electron IPC / Preload / Security Guards**: `requireMainSender`, `export:saveArchive` 100MB/확장자/`writeBufferAtomic`, `terminateProcessTree` `pid <= 1`/`process.pid` 가드, `electron/updater.ts` 기본 비활성 상태 정상.
- **P2P MCP 프로토콜 (`sdk/p2p-mcp-protocol.ts`, `sdk/p2p-mcp-transport.ts`)**: 중복 키/깊이 16 선형 스캐너, base64url 캐노니컬 검증, `opGen` 재진입 가드, `seenNonces` 상한(256), 슬라이딩 윈도 속도 제한 정상.
- **Sync / SDK (`sdk/codock-sdk.ts`, `sdk/flutter-pubspec.ts`, `sdk/conversion-rules.ts`, `sdk/starter-templates.ts`)**: 프로토타입 오염 가드, 15초 fetch 타임아웃 리스너 정리, 5종 스타터 템플릿 kebab-case ID 정상.

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: PASS
- `npm test`: **1,247 / 1,247 PASS** (161 suites, `0` fail, 기존 1,220건 회귀 0 + 신규 27건)
- `npm run build:web`: PASS
- `npm run build` (환경변수 없이): PASS

---

## 5. 불변 계약(Immutable Contracts) 검증

- `src/utils/googleDriveSync.ts` **134행 & 402행** 원형 유지 (`CDK-R37-03`):
  `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` — **일치**
- 공개 픽스처 2종 SHA-256 불변:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` — **일치**
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` — **일치**
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/` 등) 무수정: `git diff` **0건**
