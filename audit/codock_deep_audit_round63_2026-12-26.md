# Codock Studio Round 63 Deep Cross-Audit Report (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@f8baa7e1806625a934f93e6d4e1f574cf5882542` (PR #204 / Round 62 squash merge, CI run `51934933295` 3/3 PASS)
- **Working Branch**: `feat/codock-round63-deep-audit`
- **Test Baseline → Target**: `1,165 / 1,165` PASS (158 suites) → **`1,193 / 1,193` PASS** (159 suites, `+28` new tests, `0` regressions)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 62 교차검증, (2) Build/Packaging/CI, (3) Core Security/ReDoS (`asset-utils` 유니코드 인덱스 폴딩), (4) Electron/Exporters/Guards/Updater, (5) Network/Tunnel/MCP/P2P, (6) Editor/Canvas (`FreeCanvas` Escape 취소), (7) UI A11y/Modals/ErrorBoundary (`errorRedaction`, `useBackdropDismiss`), (8) SDK/Drive Sync/Autosave/Resilience, (9) Tests/Fixtures, (10) Docs/Review Guide.

---

## 1. Round 62 교차검증 (`CDK-R62-01..09`)

| ID | 대상 영역 | R62 수정 유지 여부 | R62 교차검증 발견 및 R63 후속 조치 |
|---|---|---|---|
| `CDK-R62-01` | `scripts/pack-self-bdm.mjs`, `scripts/run-vite-build.mjs`, `.github/workflows/build.yml` | 유지 (잔여 엣지 보완) | `tokenizeNodeOptions()`의 큰따옴표 내부 백슬래시 이스케이프(`\"`) 미처리, macOS BSD `mktemp` 접미사(`cf.XXXXXX.tgz`), `pack-self-bdm.mjs` `lstatSync` TOCTOU `ENOENT` 확인 → `CDK-R63-01`로 보완. |
| `CDK-R62-02` | `sdk/asset-utils.ts`, `sdk/bdm-manifest.ts` | 유지 (잔여 엣지 보완) | O(N) `url(...)` 스캐너·SVG 전체 태그 `href`·`sdkExtensions[].name` 유지 확인. 단 `out.toLowerCase()`/`html.toLowerCase()`가 `U+0130`(`İ`)에서 코드유닛 길이를 늘려 인덱스 어긋남 발생 및 미닫힘 따옴표 `url("` 스캔 상한 부재 확인 → `CDK-R63-02`로 해결. |
| `CDK-R62-03` | `electron/exporters/electronExporter.ts`, `electron/main.ts` | 유지 (추가 보완) | `cacheBackupDir` 스테이징 보호 및 선택 필드 검증 유지 확인. `main.ts` raw 경로 검증 순서 및 `electronExporter.ts` dangling symlink `lstatSync` 부재 확인 → `CDK-R63-03`로 보완. |
| `CDK-R62-04` | `electron/mcp/tunnelManager.ts`, `electron/mcp/mcpServer.ts`, `sdk/p2p-mcp-transport.ts` | 유지 (잔여 엣지 보완) | `_eyJ`/패딩 `eyJ` 마스킹 및 `opGen` 가드 유지 확인. 단 >2048B 행이 개행 도착 시 잘린 tail로 `lastStderrLine`을 덮어쓰는 엣지, `-eyJ`/하이픈 `api-key`/`%20` Bearer/`_cdk_` 누락, `mcpServer.start()` listen 실패 catch 미마스킹, `acceptAnswer()` 전이 직후 `opGen` 누락 확인 → `CDK-R63-04`로 보완. |
| `CDK-R62-05` | `src/builder/components/FreeCanvas.tsx`, `src/App.tsx` | 유지 (잔여 엣지 보완) | 줌 보정·Escape 취소·`visibilitychange`·`latestProjectRef` 유지 확인. 단 무이동 Escape 시 `setProp` 호출로 Undo 히스토리 오염 및 capture 리스너 `stopPropagation` 누락 확인 → `CDK-R63-05`로 보완. |
| `CDK-R62-06` | `src/utils/useModalA11y.ts`, `src/main.tsx`, `src/panels/McpPanel.tsx`, `src/panels/ExportModal.tsx` | 유지 (공용화·비대칭 해소) | `getComputedStyle` 가드 유지 확인. `PanelErrorBoundary` 미마스킹, `\beyJ`의 `_eyJ`/`-eyJ` 누락 및 `main.tsx:53` 죽은 패턴, 모달 백드롭 드래그아웃 오닫힘 확인 → `CDK-R63-06`로 공용 모듈(`errorRedaction.ts`, `useBackdropDismiss.ts`) 통합. |
| `CDK-R62-07` | `sdk/project-resilience.ts`, `src/utils/autosaveHelper.ts`, `src/utils/googleDriveSync.ts` | 유지 (패리티 보완) | `backupFailed` 전파 및 `sanitizeDriveErrorDetail` 유지 확인(134·402행 불변). Drive 오류 정제에 URL 자격증명·`Basic`·`Bearer%20`·`eyJ` 보강(`CDK-R63-07`). |
| `CDK-R62-08` | `sdk/codock-sdk.ts`, 감사 보고서/가이드 | 유지 (타입·보안 패리티 보완) | O(N) CSS 주석 제거·cleanup 반환 유지 확인. `ui.onClick`/`onChange` 인터페이스 반환 타입(`void` → `() => void`) 불일치 및 `setBg`/`setStyle`/`setImage` 제어문자·스킴 패리티 보강(`CDK-R63-07`). |
| `CDK-R62-09` | 불변 계약 (`googleDriveSync.ts` 134/402행, 공개 픽스처 2종 SHA-256) | 100% PASS | 원형·행번호·SHA-256 해시·금지 파일 무수정 유지 확인. |

---

## 2. Round 63 Findings & Fixes (`CDK-R63-01..09`)

| ID | 심각도 | 대상 파일 | 발견된 결함 / 엣지 케이스 | 조치 내용 |
|---|---|---|---|---|
| `CDK-R63-01` | P1/P2 | `scripts/run-vite-build.mjs`, `.github/workflows/build.yml`, `scripts/pack-self-bdm.mjs` | (1) `tokenizeNodeOptions()`가 큰따옴표 내부 `\"` 이스케이프를 무시해 `--max-old-space-size` 오탐 발생; (2) macOS BSD `mktemp`에서 `cf.XXXXXX.tgz` 중간 템플릿 비치환; (3) `pack-self-bdm.mjs` `lstatSync` TOCTOU `ENOENT` 미처리. | (1) `quote === '"'`에서 `\` 이스케이프 2문자 스킵 추가; (2) `cf-tgz.XXXXXX` 포터블 템플릿으로 교체; (3) `lstatSync(full)`에 `try/catch` 가드 추가. |
| `CDK-R63-02` | P0/P1 | `sdk/asset-utils.ts`, `sdk/bdm-manifest.ts` | (1) **R63-CAND-01/06**: `rewriteNonScriptChunk`(`:494`) 및 `inlineAssetDataUris`(`:560`)의 `.toLowerCase()`가 `U+0130`(`İ` → 2 UTF-16 code units) 등에서 길이를 늘려 `<script>` 보존 우회 및 `url(asset:...)` 치환 누락 발생; (2) 미닫힘 따옴표 `url("` 반복 시 O(N²) 스캔 가능; (3) `bdm-manifest.ts` `SAFE_IMAGE_DATA_URI_RE` 패딩 완화 및 `manifest.name`/문자열 `developer` 제어·Bidi 문자 미검증. | (1) 길이 보존 ASCII 폴딩 `foldAsciiLower()` 도입·적용 및 길이 불변 가드 추가(전 코드베이스 인덱스 기반 `toLowerCase` 전수 스캔 완료); (2) 미닫힘 따옴표 조기 차단(`noCloseDoubleQuote`/`noCloseSingleQuote`) 및 2048자 상한 적용; (3) `SAFE_IMAGE_DATA_URI_RE` 엄격 4문자 블록 패딩 및 `name`/`developer` `MANIFEST_UNSAFE_CTRL_OR_BIDI_RE` 검증 추가. |
| `CDK-R63-03` | P1 | `electron/main.ts`, `electron/exporters/electronExporter.ts` | (1) `resolveSafeWorkspaceDir`·`shell:openPath`가 `path.resolve()` 이후에 `isPathWithinAllowedRoots()`를 호출해 Win32 네임스페이스(`\\?\`)·드라이브 상대경로(`C:foo`) 원본 검증이 무력화됨; (2) `ensureCachedRuntimeInner`가 `fs.existsSync()`를 사용해 dangling symlink를 건너뜀. | (1) `path.resolve()` 호출 전 raw 입력에 `isPathWithinAllowedRoots()` 선행 검증 추가; (2) no-follow `pathPresentNoFollow()` (`fs.lstatSync`) 헬퍼로 4개 지점 교체. |
| `CDK-R63-04` | P1 | `electron/mcp/tunnelManager.ts`, `electron/mcp/mcpServer.ts`, `sdk/p2p-mcp-transport.ts` | (1) >2048B stderr 행에 개행 도착 시 잘린 tail이 시크릿 접두사를 잃은 채 `lastStderrLine`을 덮어씀; (2) `sanitizeTunnelStderrLine`에서 `-eyJ`, `api-key`, 퍼센트 인코딩 `Bearer`, `_cdk_` 누락; (3) `mcpServer.start()` listen 실패 catch 미마스킹; (4) `p2p-mcp-transport` `acceptAnswer()`의 `transition('connecting')` 직후 `opGen` 재검사 누락. | (1) `wasOversized && hasNl` 시 `lines.slice(1)`로 잘린 tail 폐기; (2) `(^\|[^A-Za-z0-9])` 경계·`api[_-]?key`·퍼센트 인코딩 `Bearer`·`_cdk_` 보강; (3) `start()` catch에 `sanitizeTunnelStderrLine` 적용; (4) `setRemoteDescription` 직전 `opGen`/`pc` 가드 추가. |
| `CDK-R63-05` | P1/P2 | `src/builder/components/FreeCanvas.tsx`, `src/App.tsx` | (1) **R63-CAND-05**: `FreeCanvas` 드래그/리사이즈 Escape 취소가 무이동 상태에서도 `setProp`을 호출해 Undo 히스토리를 오염시키고, capture 리스너에 `stopPropagation`이 없어 전역 Escape 핸들러로 전파(선택 해제 유발); (2) `App.tsx` `Ctrl+S` blur 가드가 폴백 코드 에디터(`.code-editor-stage`) 포커스를 해제함. | (1) `lastCommittedX/Y`·`lastCommittedW/H` 변경 시에만 `setProp` 복원 + `ev.stopPropagation()`/`ev.stopImmediatePropagation?.()` 추가(`visibilitychange` 커밋-유지 정책 테스트 문서화); (2) `.monaco-editor, .code-editor-stage`로 blur 제외 확장. |
| `CDK-R63-06` | P1 | `src/utils/errorRedaction.ts`, `src/utils/useBackdropDismiss.ts`, `src/components/PanelErrorBoundary.tsx`, `src/main.tsx`, `src/panels/McpPanel.tsx`, `src/panels/ExportModal.tsx`, `src/panels/ProjectSettingsModal.tsx`, `src/panels/OnboardingOverlay.tsx`, `src/App.tsx` | (1) **R63-CAND-02**: `PanelErrorBoundary`가 오류 메시지 원문 렌더링 및 `console.error` 원문 출력; (2) **R63-CAND-03**: `main.tsx`/`McpPanel`/`ExportModal`의 `\beyJ`가 `_eyJ`/`-eyJ` 누락 및 `main.tsx:53` 죽은 패딩 패턴 존재; (3) **R63-CAND-04**: 모달 백드롭 `onClick`이 내부 드래그→백드롭 릴리스 시 오닫힘 유발. | (1) lookbehind 없는 공용 `src/utils/errorRedaction.ts` 추출 및 `PanelErrorBoundary` (`getDerivedStateFromError`/`componentDidCatch`/`render`)·`main.tsx`·`McpPanel`·`ExportModal` 일원화; (2) `(^\|[^A-Za-z0-9])eyJ` 경계 통일 및 죽은 패턴 제거; (3) `pointerdown` 시작점 추적 훅 `src/utils/useBackdropDismiss.ts` 구현 및 전 대상 모달 적용. |
| `CDK-R63-07` | P2 | `sdk/codock-sdk.ts`, `sdk/ir-core.ts`, `src/utils/googleDriveSync.ts` | (1) `CodockRuntimeAPI.ui.onClick`/`onChange` 반환 타입이 `void`로 선언돼 실제 cleanup 함수 은닉; (2) `setBg`/`setStyle`/`setImage` 및 `safeDartImageUrl`의 C1/Bidi/surrogate·`ftp\|chrome`·`//` 검증 패리티 미흡; (3) `sanitizeDriveErrorDetail`(402행 하단)의 URL 자격증명/`Basic`/`Bearer%20`/`eyJ` 누락. | (1) `() => void` 반환 타입 수정; (2) `ir-core.ts`와 동등한 C1/Bidi/surrogate 및 스킴 검증 적용; (3) 402행 하단 `sanitizeDriveErrorDetail` 마스킹 규칙 확장(134·402행 불변). |
| `CDK-R63-08` | Docs | `audit/codock_deep_audit_round63_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..62-deep-audit.test.mjs` | Round 63 감사 보고서 작성, 리뷰 가이드 최신화(`f8baa7e1` / `PR #204` / `1,193 tests`), R52~R62 문서 회귀 정규식 동기화. | 감사 보고서 신규 작성, 리뷰 가이드 3·128행 갱신, R52~R62 테스트 회귀 정규식 일괄 동기화. |
| `CDK-R63-09` | Invariant | `tests/codock-round63-deep-audit.test.mjs`, `src/utils/googleDriveSync.ts`, `tests/fixtures/*.flutter.BDM` | 불변 계약 검증 및 1,190+ 테스트 돌파(`1,165 + 28 = 1,193`). | 28개 신규 회귀·실행 테스트 추가, `googleDriveSync.ts` 134·402행 원형/행번호 및 공개 픽스처 2종 SHA-256 자동 검증. |

---

## 3. Verified Clean 영역

- **전 코드베이스 인덱스 기반 `toLowerCase()` 스캔**: `sdk/`, `src/`, `electron/`, `scripts/` 전수 점검 결과 `sdk/asset-utils.ts:494, :560` 외 인덱스 교차 사용 취약점 `0`건.
- **Safari / WebKit 호환성**: `sdk/asset-utils.ts`, `sdk/bdm-manifest.ts`, `sdk/ir-core.ts`, `src/utils/errorRedaction.ts` 내 lookbehind 정규식(`(?<=`, `(?<!`) `0`건.
- **Electron 보안 경계**: `preload.ts`/`preload-preview.ts` `contextBridge` 격리, `contextIsolation: true`/`nodeIntegration: false`/`sandbox: true`, PID `<= 1` 보호, ZIP64/심볼릭 링크 경계 검증, `updater.ts` opt-in 가드 정상.
- **스토리지/복구/GitHub 연동**: `sdk/ir-core.ts` `__safeStorage` 단일 키 `QuotaExceededError` 격리, `sdk/project-resilience.ts`/`autosaveHelper.ts` `backupFailed` 전파, `sdk/codock-sdk-extension.ts` HTTPS allowlist·128KiB 스트리밍 상한 정상.

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm test`: **1,193 / 1,193 PASS** (159 suites, 기존 1,165 회귀 0 + 신규 28)
- `npm run build:web`: PASS
- `npm run build` (환경변수 없이): PASS

---

## 5. 불변 계약(Immutable Contracts) 검증

1. `src/utils/googleDriveSync.ts` **134행·402행** `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형 및 행번호 불변 (`CDK-R37-03`).
2. 공개 픽스처 2종 SHA-256 불변:
   - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
   - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
3. 금지 파일 무수정: `firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/`, Bodock 관련 파일/워크플로 `0` diff.
