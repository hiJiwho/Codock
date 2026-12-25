# Codock 18차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `e36ee22` (PR #159 머지 직후)
- **브랜치**: `feat/codock-round18-audit`
- **범위**: UI 코어·에디터/로직·유틸·IPC 잔여분 (`src/utils/*`, `src/editor/monacoSetup.ts`, `src/logic/tsDivergenceGuard.ts`, `src/builder/CraftCanvas.tsx`, `sdk/titlebar-spec.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R18-01` | `sdk/titlebar-spec.ts` (`escapeHtmlText`) | P3 | **수정 완료** | 단일 따옴표(`'` → `&#39;`) 이스케이프와 `String(value ?? '')` 방어 변환을 추가해 HTML 타이틀바 이스케이프를 보강했습니다. |
| `CDK-R18-02` | `src/utils/googleDriveSync.ts` (`loadDriveProject`, `saveDriveProject`) | **P2** | **수정 완료** | `loadDriveProject`가 배열 JSON 및 비객체 `meta`를 통과시키지 않도록 평면 객체 검증(`!Array.isArray(parsed)`, `!Array.isArray(parsed.meta)`)을 추가했습니다. `saveDriveProject`의 `safeId`에는 선/후행 하이픈 제거 및 `64`자 상한을 적용했습니다. |
| `CDK-R18-03` | `src/utils/googleDriveSync.ts` (`consumeOAuthRedirectCallback`) | **P2** | **수정 완료** | 제한된 WebView에서 `new URL(window.location.href)` 예외가 앱 초기화를 중단시키지 않도록 `try/catch`로 감싸 `null`을 반환하게 수정했습니다. |
| `CDK-R18-04` | `src/utils/useModalA11y.ts` | P3 | **수정 완료** | 포커스 가능 요소가 없는 모달에서 `Tab` 입력 시 호출되는 `dialogRef.current.focus()` 폴백을 `try/catch`로 감싸 헤드리스/예외 환경 안전성을 일관화했습니다. |
| `CDK-R18-05` | `src/utils/uiTreeUtils.ts` (`extractCompIdsFromUiJson`) | P3 | **수정 완료** | 손상된 Craft.js JSON에서 `node.type.resolvedName` 또는 `node.displayName`이 비문자열인 경우에도 `typeName`이 항상 비어 있지 않은 문자열이 되도록 TypeScript 내로잉 기반 검증을 추가했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `src/editor/monacoSetup.ts`: 로컬 워커 매핑, 타임아웃(`2500ms`) 시 `disposeModel` 지연 정리 및 `import('typescript')` 폴백 정상 유지.
- `src/utils/sandboxedPopupPreview.ts`: `allow-same-origin`을 제외한 `iframe[sandbox]` 격리 및 HTML 이스케이프 정상 유지.
- `src/utils/autosaveHelper.ts`: 15초 백업 스로틀링 및 `QuotaExceededError` 시 `safeWriteLocalDraft` 폴백 정상 유지.
- `src/logic/tsDivergenceGuard.ts`: 버스트 디바운스·개행 정규화·동기 상태 컨트롤러 정상 유지.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm test`: **616 / 616 pass** (`118 suites`, `0 fail`, `0 skipped`, `50.9s`)
  - 신규 회귀 테스트: [codock-round18-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round18-audit.test.mjs) (5개 테스트)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
