# Codock 21차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `3f0cb72` (PR #162 머지 직후)
- **브랜치**: `feat/codock-round21-audit`
- **범위**: 매니페스트 검증·동기화 비교·자동저장·팝업 프리뷰·커맨드 팔레트·Blockly 자동연결 (`sdk/bdm-manifest.ts`, `sdk/project-resilience.ts`, `src/utils/autosaveHelper.ts`, `src/utils/sandboxedPopupPreview.ts`, `src/utils/commandPaletteScroll.ts`, `src/logic/blocklyAutoConnect.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R21-01` | `sdk/bdm-manifest.ts` (`validateBdmManifest`, `validateForStorePr`) | **P2** | **수정 완료** | `icon`/`screenshots[]` 경로 검증이 `javascript:`, `http://`, `file:///`, `data:image/svg+xml`, userinfo 포함 `https://` URI를 통과시키던 취약점을 차단하고, `validateForStorePr`의 Tier-3 `url`도 credential·제어 문자 없는 유효한 `https://` URL만 허용하도록 강화했습니다. |
| `CDK-R21-02` | `sdk/project-resilience.ts` (`compareSyncVersions`) | **P2** | **수정 완료** | `localSavedAtMs`/`remoteModifiedAtMs`/`lastSyncedRemoteModifiedAtMs`에 `Number.isFinite` 검사를 추가해 `NaN`/`Infinity` 타임스탬프가 충돌/최신 판정을 `'local_newer'`로 오분류하던 버그를 수정했습니다. |
| `CDK-R21-03` | `src/utils/autosaveHelper.ts` (`writeLocalDraftThrottled`) | **P2** | **수정 완료** | `options.now`가 `NaN`/`Infinity`일 때 `new Date(now).toISOString()`이 `RangeError`를 발생시키던 경로를 `Number.isFinite` 가드로 방어했습니다. |
| `CDK-R21-04` | `src/utils/sandboxedPopupPreview.ts` (`renderSandboxedPopupPreview`) | **P2** | **수정 완료** | `previewHtml`이 문자열이 아닐 때(`null`/`undefined` 등) `iframe.srcdoc`에 리터럴 문자열을 렌더링하지 않고 `false`를 반환하도록 가드했습니다. |
| `CDK-R21-05` | `src/utils/commandPaletteScroll.ts` (`computePaletteScrollTop`) | P3 | **수정 완료** | `geo.padding`이 `NaN`/`Infinity`일 때 `scrollTop`이 `0`으로 튀던 문제를 기본값 `6` 폴백으로 수정했습니다. |
| `CDK-R21-06` | `src/logic/blocklyAutoConnect.ts` (`getBlockBoundingBox`, `boxesOverlap`) | P3 | **수정 완료** | 비정상/비유한 `getBoundingRectangle()` 좌표 및 음수/`NaN` `margin`을 안전하게 정규화했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `electron/exporters/webBdmExporter.ts`: `storePrFolder` 원자적 스테이징·롤백 스왑, ZIP 엔트리 경로 탈출 검사, `abort` 신호 처리 정상 유지.
- `electron/exporters/irTranspiler.ts`: `ts.transpileModule` ES2020 변환 및 `sdk/ir-core` 재사용 정상 유지.
- `src/editor/monacoSetup.ts`: Monaco TS 워커 직렬화 큐, 타임아웃 시 모델 정리 지연 처리, 폴백 정상 유지.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass**
- `npm test`: **637 / 637 pass** (`121 suites`, `0 fail`, `0 skipped`, `41.8s`)
  - 신규 회귀 테스트: [codock-round21-audit.test.mjs](file:///Users/jiwho/Codock/tests/codock-round21-audit.test.mjs) (7개 테스트)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
