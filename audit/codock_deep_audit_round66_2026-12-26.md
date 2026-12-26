# Codock Studio Round 66 Deep Cross-Audit Report (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@b1cbcf748c6ee738f68ddc1d4802438436b29db9` (PR #207 / Round 65 squash merge, `1,247/1,247 PASS`, 161 suites, main CI run `51951512091` 3/3 PASS)
- **Working Branch**: `feat/codock-round66-deep-audit`
- **Test Baseline → Target**: `1,247 / 1,247` PASS (161 suites) → **`1,276 / 1,276` PASS** (162 suites, `+29` new tests, `0` regressions)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 65 교차검증, (2) Build/Packaging/CI, (3) Core Security/ReDoS (`R66-CAND-01`, `R66-CAND-03`), (4) Electron Main/Exporters/Security Guards, (5) Network/WebRTC P2P/MCP/Tunnel, (6) Editor/Canvas/Popup Preview, (7) UI A11y/Modals/Error Masking, (8) Sync/SDK (`R66-CAND-02`), (9) Test Suite & Regression Stability, (10) Docs/Review Guide Sync.

---

## 1. Round 65 교차검증 (`CDK-R65-01..09`)

| ID | 대상 영역 | R65 수정 유지 여부 | R65 교차검증 발견 및 R66 후속 조치 |
| --- | --- | --- | --- |
| `CDK-R65-01` | `sdk/bdm-manifest.ts` `validateProjectId()` · `src/panels/ProjectSettingsModal.tsx` | 유지 | `MODULE_ID_RE` 제거, `onChange` 필터, 사유별 힌트, `<div role="alert">` `<label>` 외부 분리 확인. 단 `validateProjectId`/`validateBdmManifest`는 `sys-`/`mod-` 접두만 검사하고 `normalizeProjectId`는 `/^(?:sys\|mod)(?:-|$)/`로 단독 `sys`/`mod`까지 예약 처리하는 불일치 발견 → **`CDK-R66-03`로 통일** |
| `CDK-R65-02` | `sdk/bdm-manifest.ts` `normalizeProjectId()`·`MANIFEST_UNSAFE_CTRL_OR_BIDI_RE`·`normalizeCodeForSecurityScan` · `sdk/project-resilience.ts` | 유지 | `migrateAndSanitizeProject`의 조건부 `repairedFields.push('meta.id')` 및 `\u{...}` 서로게이트 차단 확인. `\uXXXX` 경로에서 단독 서로게이트(`0xd800..0xdfff`) 미차단 잔여 엣지 발견 → **`CDK-R66-03`에서 보완** |
| `CDK-R65-03` | `sdk/ir-core.ts` `escapeDart` Bidi·`__safeStorage.clearByPrefix` · `src/App.tsx` Drive `asNewCopy` 54자 상한 | 유지 | `escapeDart` Bidi 이스케이프와 `clearByPrefix` `SecurityError` 가드 정상. 단 `asNewCopy`가 `normalizeProjectId()`를 거치지 않아 비정규/예약/자체 모듈 ID가 그대로 복사되는 잔여 결함(`R66-CAND-02`) 및 `__safeStorage.getItem` 비-SecurityError 무효화 엣지 발견 → **`CDK-R66-02`·`CDK-R66-06`에서 수정** |
| `CDK-R65-04` | `electron/exporters/electronExporter.ts` `validateAsarHeader`·`pathPresentNoFollow` · `electron/main.ts` `shell:openPath` | 유지 | `lstatSync`+`O_NOFOLLOW`(win32 안전 가드 포함) 및 `pathPresentNoFollow` 정상 유지. 단 `validateElectronRuntimeDir`의 `exePath` `statSync`(심볼릭 링크 추적)와 `validateAsarHeader`의 open 후 `fstatSync(fd)` 검증 부재 발견 → **`CDK-R66-04`에서 보완** |
| `CDK-R65-05` | `electron/mcp/tunnelManager.ts` · `src/utils/googleDriveSync.ts` · `src/main.tsx` · `src/panels/McpPanel.tsx` · `src/panels/ExportModal.tsx` | 유지 | 5개 파일 모두 R65 마스킹 유지. 추가 감사에서 `tunnelManager.ts` `--token =` 공백/ANSI 이스케이프/bare `token:`/`Basic`/결합 유니코드 우회, `McpPanel.tsx` 8,192자 절단 후 `scrubGenericSecrets` 실행 및 `remotePreview.error` 미마스킹, `ExportModal.tsx` resolved `res.message`/`warnings` 미마스킹 발견 → **`CDK-R66-05`에서 일괄 보강** |
| `CDK-R65-06` | `src/App.tsx` Ctrl+S/Cmd+S 캡처 단계 · `isDomModalOpen` `getComputedStyle` 가드 | 유지 | 캡처 단계 등록/해제 및 `getComputedStyle` 함수 존재 가드 회귀 없음 확인 |
| `CDK-R65-07` | `scripts/pack-self-bdm.mjs` ZIP/Blockly media NFC 정렬 · `realpathSync` try/catch | 유지 | 기존 ZIP 엔트리 및 `pack-self-bdm-worker-assets`/`track-ca-blockly-assets-sweep`와 충돌 없음 확인. `realRoot`/`realMediaDir`/`readdirSync` try/catch 누락, 중복 `.sort()`, `findMissingReferencedAssets` NFC 미정규화 잔여 엣지 발견 → **`CDK-R66-07`에서 보완** |
| `CDK-R65-08` | R65 감사 보고서 · 사용자 리뷰 가이드 | 유지 | R65 보고서·가이드 및 R52~R65 문서 회귀 정규식 정상 확인 → **`CDK-R66-08`에서 R66 동기화** |
| `CDK-R65-09` | 불변 계약 (`googleDriveSync.ts` 134/402행, 공개 `.flutter.BDM` 픽스처 2종 SHA-256) | 유지 | 모두 원형 유지 확인 (`CDK-R66-09`로 지속 고정) |

---

## 2. Round 66 Findings & Fixes (`CDK-R66-01..09`)

| ID | 심각도 | 대상 파일 | 발견된 결함 / 엣지 케이스 | 조치 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R66-01` | P2 (`R66-CAND-01`) | `src/utils/sandboxedPopupPreview.ts`, `tests/codock-round42-audit.test.mjs`, `tests/security-r3-popup-sandbox-and-mkdtemp.test.mjs` | `buildSandboxedPopupWrapperHtml`의 래퍼 `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';" />`가 CSP3 상속 규칙으로 `<iframe srcdoc>` 내부 인라인 스크립트·`data:`/`blob:` 이미지·미디어·폰트까지 전부 차단함 | `POPUP_PREVIEW_WRAPPER_CSP` 상수를 도입해 `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none';` 최소 권한 정책으로 정비(`sandbox`의 `allow-same-origin` 미포함 opaque origin 경계 유지) 및 `CDK-R42-08`·`security-r3` 테스트 동기화 |
| `CDK-R66-02` | P3 (`R66-CAND-02`) | `sdk/bdm-manifest.ts`, `src/App.tsx`, `tests/codock-round65-deep-audit.test.mjs` | Drive `asNewCopy` ID가 raw `meta.id`를 54자로 절단만 하고 `normalizeProjectId()`를 거치지 않아 `My_App`/`my app`/`codock`/`codock-x`/`sys-app`/`mod`/64자+ 입력 시 유효하지 않거나 예약/자체 모듈 ID를 생성함 | 공용 순수 함수 `buildDriveCopyProjectId(rawId, rawSuffix?)`를 `sdk/bdm-manifest.ts`에 추가(`normalizeProjectId` + 안전한 접미 정제 + 64자 상한 보장)하고 `src/App.tsx`에서 호출하도록 교체, `CDK-R65-03c` 동기화 |
| `CDK-R66-03` | P3 (`R66-CAND-03`) | `sdk/bdm-manifest.ts` | `validateProjectId`·`validateBdmManifest`·`buildBdmManifest`는 `sys-`/`mod-` 접두만 검사하고 `normalizeProjectId`는 `/^(?:sys\|mod)(?:-|$)/`로 단독 `sys`/`mod`도 예약 처리해 정책 불일치 발생. `normalizeCodeForSecurityScan`의 `\uXXXX` 경로에서 단독 서로게이트(`0xd800..0xdfff`) 미차단 | `BODOCK_RESERVED_ID_REGEX = /^(?:sys\|mod)(?:-|$)/` 및 `isReservedProjectId()`를 export하여 `validateProjectId`, `normalizeProjectId`, `validateBdmManifest`(top-level 및 `sdkExtensions[].id`), `buildBdmManifest` 전체를 단일 규칙으로 통일. `\uXXXX` 단독 서로게이트 필터 추가 |
| `CDK-R66-04` | P2 | `electron/exporters/electronExporter.ts`, `electron/mcp/mcpServer.ts` | `validateElectronRuntimeDir`의 `exePath` 검사가 `fs.statSync`(심볼릭 링크 추적)를 사용하고, `validateAsarHeader`가 `openSync` 후 `fstatSync(fd)`로 `dev`/`ino`·크기를 재확인하지 않음. `mcpServer.ts` `clearRecoverySnapshotFromDir`가 `fs.existsSync` 전치로 dangling symlink 삭제를 건너뜀 | `exePath` 검사를 `fs.lstatSync`+심볼릭 링크 거부로 변경, `validateAsarHeader`에 `fstatSync(fd, { bigint: true })` 동일성·크기 검증 추가, `clearRecoverySnapshotFromDir`에서 `fs.unlinkSync` 직접 호출(`ENOENT` 무시) |
| `CDK-R66-05` | P2 | `electron/mcp/tunnelManager.ts`, `src/panels/McpPanel.tsx`, `src/panels/ExportModal.tsx` | `tunnelManager.ts` stderr 마스킹에서 `--token =` 공백, ANSI CSI 이스케이프, bare `token=`/`token:`, `Authorization: Basic`, 결합/무시 유니코드(`\u034f`, `\u061c`, `\u0300-\u036f`) 우회 가능. `McpPanel.tsx`가 8,192자 절단 후 `scrubGenericSecrets`를 실행하고 `remotePreview.error`를 미마스킹. `ExportModal.tsx`가 resolved IPC/번들 `res.message`/`warnings`와 `resolveSafeStorePrCmd` catch 오류를 미마스킹 | `tunnelManager.ts` ANSI 선제 제거·결합/무시 유니코드 확장·`(?:\s*=\s*\|\s+)`·bare `token`·`Basic` 마스킹 추가. `McpPanel.tsx` 절단 전 `scrubGenericSecrets` 선행 및 `redactActiveTokens(remotePreview.error)` 적용. `ExportModal.tsx` `redactExportResult` 헬퍼 및 `sanitizeExportErrorText` 적용 |
| `CDK-R66-06` | P2/P3 | `src/App.tsx`, `src/builder/components/FreeCanvas.tsx`, `sdk/ir-core.ts`, `sdk/asset-utils.ts` | `handleRunPopup` catch 블록이 `popupRunGenRef` 세대 확인 전 `popup.close()`를 호출해 재사용된 최신 팝업을 닫을 수 있음. `FreeCanvas` 드래그/리사이즈 Escape 리스너의 IME(`isComposing`/`keyCode === 229`) 가드 누락. `__safeStorage.getItem`이 비-`SecurityError`에도 `__nativeStorage`를 해제. `resolveAssetSrc`/`ir-core` 스킴 차단 목록에 `chrome-extension:`/`moz-extension:`/`ms-appx:`/`view-source:`/`resource:`/`about:` 누락 | `handleRunPopup` 세대 가드를 `popup.close()` 이전으로 이동, `FreeCanvas` 드래그/리사이즈 Escape 핸들러에 IME 가드 추가, `__safeStorage.getItem` `SecurityError` 한정 가드 적용, `asset-utils.ts`·`ir-core.ts` 스킴 차단 목록 확장 |
| `CDK-R66-07` | P3 | `scripts/pack-self-bdm.mjs`, `src/components/PanelErrorBoundary.tsx`, `tests/codock-round62-deep-audit.test.mjs` | `pack-self-bdm.mjs`의 `realRoot`/`realMediaDir`/`readdirSync`가 `try/catch` 밖에 있고 중복 `.sort()` 존재하며 `findMissingReferencedAssets`가 NFC 정규화를 누락. `PanelErrorBoundary.componentDidCatch`가 `Object.create(null)` 예외 시 `String(error)`에서 2차 throw 가능. `codock-round62` `spawnSync` 타임아웃 미지정 | `pack-self-bdm.mjs` `realpathSync`/`readdirSync` `try/catch` 보호·중복 정렬 제거·`findMissingReferencedAssets` NFC 정규화, `PanelErrorBoundary.componentDidCatch` `String(error)` `try/catch` 가드, `codock-round62` `spawnSync` `timeout: 10_000` 추가 |
| `CDK-R66-08` | Docs | `audit/codock_deep_audit_round66_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..65-deep-audit.test.mjs` | Round 66 감사 보고서 신규 작성, 사용자 리뷰 가이드 최신화(`b1cbcf74`, `PR #207`, `1,247 → 1,276 tests`), R52~R65 문서 회귀 정규식 동기화 필요 | R66 감사 보고서(R65 교차검증 표 포함) 작성, 리뷰 가이드 3행/128행 갱신 및 14개 문서 회귀 테스트 파일 일괄 동기화 |
| `CDK-R66-09` | Test | `tests/codock-round66-deep-audit.test.mjs` | R66 수정 항목 전체와 `R66-CAND-01..03` 및 불변 계약의 실행 가능한 회귀 테스트 확보 필요 (목표 1,270+ tests) | 신규 감사 회귀 테스트 **29개** 추가 (`1,247 + 29 = 1,276` PASS, 회귀 `0`, Safari lookbehind 금지·불변 계약 포함) |

---

## 3. Verified Clean 영역

- **원시 백드롭 닫기 전수 점검 (`src/`)**: `useBackdropDismiss` 미적용 원시 `target === currentTarget` 모달 백드롭 핸들러 `0건` 확인.
- **ReDoS 및 Safari/WebKit 정규식 호환성**: `sdk/bdm-manifest.ts`, `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `sdk/project-resilience.ts`, `sdk/p2p-mcp-*.ts`, `sdk/named-tunnel-config.ts`, `src/utils/sandboxedPopupPreview.ts`, `src/utils/errorRedaction.ts` 전체에서 lookbehind(`(?<=`/`(?<!`) `0건` 및 적대적 입력 선형 시간(`<20ms`) 확인.
- **Electron IPC & 격리**: `requireMainSender`, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `updater.ts` 기본 비활성/HTTPS/downgrade 차단, `terminateProcessTree` PID `<= 1` 가드 정상 확인.
- **ZIP 결정성 및 Blockly 에셋**: `FIXED_ZIP_DATE = 1980-01-01T00:00:00.000Z`, NFC 정렬, `public/blockly/media/` 16개 파일 순수 ASCII 엔트리 충돌 없음 확인.

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm test`: **1,276 / 1,276 PASS** (`162` suites, `0` fail — 기존 `1,247` + R66 신규 `28`, `1,270+` 목표 달성)
- `npm run build:web`: **PASS** (환경변수 없이)
- `npm run build`: **PASS** (환경변수 없이)

---

## 5. 불변 계약(Immutable Contracts) 검증

- `src/utils/googleDriveSync.ts` **134행 & 402행** 원형 유지 (`CDK-R37-03`):
  `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` — **일치**
- 공개 픽스처 2종 SHA-256 불변:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` — **일치**
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` — **일치**
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/` 등) 무수정: `git diff` **0건**
