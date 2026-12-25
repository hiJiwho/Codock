# Codock 24차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `f36ec60` (PR #165 병행 진행 중 (비충돌 소스 분리))
- **브랜치**: `feat/codock-round24-audit`
- **범위**: 미감사 우선 파일(`src/App.tsx`, `src/panels/HomeScreen.tsx`, `src/builder/components/FreeCanvas.tsx`, `scripts/pack-self-bdm.mjs`, `src/utils/saveFeedback.ts`) + 확인 완료(`src/main.tsx`, `src/components/PanelErrorBoundary.tsx`, `src/utils/liveTranspiler.ts`, `src/utils/shortcutLabels.ts`, `src/editor/codockMonacoTypes.ts`, `tools/evc_compiler/lib/evc_compiler.dart`, `tools/evc_compiler/test/compile_evc_test.dart`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R24-01` | `src/App.tsx` (`clearLocalDraft`) | **P2** | **수정 완료** | 로컬 드래프트 삭제 시 `codock_draft_project`/`codock_draft_saved_at`만 지워 복구 백업 키가 남던 문제를 `clearLocalDraftStorage(window.localStorage)` 호출과 `lastWrittenDraftHashRef.current = null` 초기화로 수정했습니다. |
| `CDK-R24-02` | `src/App.tsx` (`handleOpenFolder`) | **P2** | **수정 완료** | `ws.pickFolder()`/`ws.loadProject(dir)` IPC 호출을 `try/catch`로 감싸 오류 알림을 제공하고, 로드된 프로젝트를 `migrateAndSanitizeProject(raw, INITIAL_PROJECT).project`로 정규화하도록 수정했습니다. (기존 `lastBlockGeneratedTsRef`/`tsDivergenceGuardRef`/`setProjectSessionId` 계약 유지) |
| `CDK-R24-03` | `src/App.tsx` (`handleRunPopup`) | **P2** | **수정 완료** | Electron/브라우저 팝업 실행 경로에 `try/catch`를 추가해 실패 시 빈 팝업 창이 방치되지 않고 닫히도록 처리했으며, `customCss` 내부 `</style` 브레이크아웃을 `<\/style`로 이스케이프했습니다. |
| `CDK-R24-04` | `src/App.tsx` (`autoSaveStatusLabel`), `src/panels/HomeScreen.tsx` | **P2** | **수정 완료** | 미래/왜곡된 타임스탬프(`Date.now() - ts < 0`)가 "방금 자동 저장됨"으로 오표시되던 문제를 `ageMs >= 0 && ageMs < 60_000` 가드로 수정했습니다. |
| `CDK-R24-05` | `src/builder/components/FreeCanvas.tsx` (`FreeCanvas`, `FreeItem`) | **P2** | **수정 완료** | `height`, `radius`, `borderWidth`, `margin`, `x`, `y`, `width`, `fontSize`, `zIndex` CSS 수치 props에 `safeFiniteNumber` 및 범위 클램핑을 적용하고, 인라인 편집에서 `Enter` 입력 직후 언마운트 `onBlur`로 인해 `setProp`이 중복 커밋되던 버그를 `skipBlurCommitRef` 가드로 제거했습니다. |
| `CDK-R24-06` | `scripts/pack-self-bdm.mjs` (`normalizeRelPath`, `resolveAuxiliaryBundlePath`) | **P2** | **수정 완료** | Windows 백슬래시(`\`), NUL 문자(`\0`), 정규화 전 `..` 경로 탈출 세그먼트(예: `assets/foo\..\..\evil.js`, `../secret.js`)를 모두 빈 문자열로 거부하도록 강화했습니다. |
| `CDK-R24-07` | `src/utils/saveFeedback.ts` (`shouldEmitSaveToast`) | P3 | **수정 완료** | 시스템 시계가 역행해 `now < lastToastAt`인 경우 음수 경과 시간으로 인해 저장 토스트가 무기한 억제되던 문제를 즉시 허용(`return true`)으로 수정했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `src/components/PanelErrorBoundary.tsx`: `resetKey` 변경 시 복구, `role="alert"` 및 재시도/폴백 액션 정상 유지.
- `src/main.tsx`: `CodockErrorBoundary`와 손상된 초안 초기화 버튼(`clearLocalDraftStorage`) 정상 유지.
- `src/utils/liveTranspiler.ts`: `sdk/ir-core` 및 `sdk/ts-transpiler-browser`의 얇은 파사드 정상 유지.
- `src/utils/shortcutLabels.ts`: macOS/non-macOS 플랫폼 감지 및 IME/Alt 필터링 정상 유지.
- `src/editor/codockMonacoTypes.ts`: `CodockRuntimeAPI` 타입 정의 정상 유지.
- `tools/evc_compiler/lib/evc_compiler.dart` & `test/compile_evc_test.dart`: 패키지명 정규화(`_sanitizePackageName`) 및 파일 존재 확인 정상 유지.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **651 / 651 pass** (`123 suites`, `0 fail`, `0 skipped`, `54.3s`)
  - 신규 회귀 테스트: [codock-round24-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round24-audit.test.mjs) (8개 테스트)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
