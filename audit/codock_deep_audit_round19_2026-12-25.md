# Codock 19차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `8154bb9` (PR #160 머지 직후)
- **브랜치**: `feat/codock-round19-audit`
- **범위**: 패널·캔버스·로직·에디터·IPC 잔여분 (`src/panels/*`, `src/editor/CodeEditor.tsx`, `electron/main.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R19-01` | `src/panels/AssetStudioPanel.tsx` (`togglePlayAudio`) | **P2** | **수정 완료** | 외부/손상 프로젝트 JSON의 `asset.dataUri`를 `new Audio(asset.dataUri)`로 바로 전달하던 경로를 `isSafeAssetDataUri`로 가드하여 비정상 URI에 의한 예기치 않은 네트워크 요청/재생 시도를 차단했습니다. |
| `CDK-R19-02` | `src/panels/McpPanel.tsx` (`copyText`, 복사 버튼) | **P2** | **수정 완료** | `activeEndpoint`/`status.token`/`clientConfigSnippet`이 비어 있을 때 복사 버튼이 활성 상태로 남아 빈 문자열을 복사하고 성공 토스트를 띄우던 UX 결함을 수정했습니다(`copyText` 빈 값 가드 + 버튼 `disabled`). |
| `CDK-R19-03` | `electron/main.ts` (`shell:openPath`) | **P2** | **수정 완료** | `targetPath`의 NUL 문자(`\0`)를 차단하고, 대상이 존재할 경우 `fs.realpathSync(resolvedTarget)`를 허용 루트 목록과 재검증하여 심볼릭 링크를 통한 허용 경로 탈출을 방지했습니다. |
| `CDK-R19-04` | `src/panels/ProjectSettingsModal.tsx` (`clampSpan`) | P3 | **수정 완료** | `clampSpan`에 `Number.isFinite(v)` 검사를 추가해 `Infinity`/`-Infinity`가 `6`으로 클램프되는 엣지 케이스를 안전하게 `1`로 정규화했습니다. |
| `CDK-R19-05` | `src/panels/exportResultHelpers.ts` (`getElectronRuntimeFallbackAction`) | P3 | **수정 완료** | 런타임 JS 호출 시 `result`가 falsy인 경우에도 예외 없이 `{ showFallback: false }`를 반환하도록 가드했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `src/panels/previewState.ts`: 상태 전이(`stopped`/`paused`/`docVersion`/`scenario`) 일관성 및 stale commit 무시 정상 유지.
- `src/panels/OnboardingOverlay.tsx`: `settledRef` 중복 종료 가드, `useModalA11y` 트랩·ESC·포커스 복원 정상 유지.
- `src/panels/AntigravityPanel.tsx`: `launchingRef` 직렬화, 언마운트 시 `kill` 정리, `stdinInput` 복구 정상 유지.
- `src/editor/CodeEditor.tsx`: 세션 전환 시 이전 Monaco model dispose, 18초 자동 경량 모드 전환 및 재시도 정상 유지.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm test`: **622 / 622 pass** (`119 suites`, `0 fail`, `0 skipped`, `50.1s`)
  - 신규 회귀 테스트: [codock-round19-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round19-audit.test.mjs) (6개 테스트)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
