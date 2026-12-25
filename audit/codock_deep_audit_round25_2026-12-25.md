# Codock 25차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `af20042` (PR #165 머지 직후)
- **브랜치**: `feat/codock-round25-audit`
- **범위**: Electron 메인 IPC/다운로드·Cloudflare 터널·MCP 패널·에셋 스튜디오 (`electron/main.ts`, `electron/mcp/tunnelManager.ts`, `src/panels/McpPanel.tsx`, `src/panels/AssetStudioPanel.tsx`) + 확인 완료 (`electron/preload.ts`, `electron/preload-preview.ts`, `electron/exporters/exportCancelRegistry.ts`, `src/panels/OnboardingOverlay.tsx`, `src/panels/ProjectSettingsModal.tsx`, `src/utils/uiTreeUtils.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R25-01` | `electron/main.ts` (`resolveSafeWorkspaceDir`) | **P2** | **수정 완료** | `dir`이 비문자열이거나 NUL 문자(`\0`)를 포함한 경우 즉시 예외로 거부하도록 보강했습니다. |
| `CDK-R25-02` | `electron/main.ts` (`attachMainDownloadHandler`) | **P2** | **수정 완료** | `will-download` 핸들러의 안전 경로 설정 블록에서 예외 발생 시 `event.preventDefault()`를 호출하지 않아 미정규화 파일명 다운로드가 진행될 수 있던 문제를 차단했습니다. |
| `CDK-R25-03` | `electron/mcp/tunnelManager.ts` (`handleChunk`) | **P2** | **수정 완료** | `rollingOutput`을 2048자로 절단한 뒤 `TRY_CF_REGEX`를 매치해 2KB를 넘는 단일 청크 앞쪽의 `trycloudflare.com` URL을 놓칠 수 있던 버그를 `combinedOutput` 기준 매치 후 절단으로 수정했습니다. |
| `CDK-R25-04` | `src/panels/McpPanel.tsx` (`toggleServer`) | **P2** | **수정 완료** | `api.start(...)`가 `{ running: false, lastError }`를 반환해도 무조건 '로컬 MCP 서버 시작 완료' 토스트를 띄우던 버그를 `next.running` 검사 후 실패 알림을 표시하도록 수정했습니다. |
| `CDK-R25-05` | `src/panels/AssetStudioPanel.tsx` (`handleFiles`, 카드 썸네일) | **P2** | **수정 완료** | 업로드된 `FileReader` 결과 `dataUri`에 `isSafeAssetDataUri` 검증을 추가하고, 에셋 목록 썸네일 `<img src>`도 `isSafeAssetDataUri` 통과 시에만 렌더링하도록(차단 시 폴백 아이콘 표시) 강화했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `electron/preload.ts` / `electron/preload-preview.ts`: 프리뷰 팝업 창에 최소 `windowControls`만 노출하는 격리 정책 정상 유지.
- `electron/exporters/exportCancelRegistry.ts`: 익명 요청 ID 발급, 중복 ID abort 및 `cleanup` 소유권 확인 정상 유지.
- `src/panels/OnboardingOverlay.tsx`: `settledRef` 중복 종료 방지, 탭 키보드 이동(`ArrowLeft`/`ArrowRight`/`Home`/`End`), `useModalA11y` 정상 유지.
- `src/panels/ProjectSettingsModal.tsx`: `clampSpan` 1~6 클램핑, `canConvertProjectKind` 전환 차단 정상 유지.
- `src/utils/uiTreeUtils.ts`: 비객체/배열/잘못된 JSON 안전 폴백 정상 유지.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **654 / 654 pass** (`124 suites`, `0 fail`, `0 skipped`, `52.6s`)
  - 신규 회귀 테스트: [codock-round25-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round25-audit.test.mjs) (6개 테스트, CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
