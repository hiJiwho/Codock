# Codock 22차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `ab1e0f6` (PR #163 머지 직후)
- **브랜치**: `feat/codock-round22-audit`
- **범위**: 클립보드 안전성·CSS 배경 URL 검증·EVC 경로 검증·Store PR CLI 명령 이스케이프 (`src/logic/BlocklyWorkspace.tsx`, `src/builder/CraftCanvas.tsx`, `src/builder/components/index.tsx`, `electron/exporters/flutterBdmExporter.ts`, `sdk/web-bdm-browser.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R22-01` | `src/logic/BlocklyWorkspace.tsx` (`handleCopyCompId`) | **P2** | **수정 완료** | `navigator.clipboard?.writeText`가 없거나 실패해도 무조건 `copiedCompId`를 설정해 거짓 성공(`✓`)을 표시하던 버그를 `async/await` + `try/catch` 검증 후에만 표시하도록 수정했습니다. |
| `CDK-R22-02` | `src/builder/CraftCanvas.tsx` (`compId` 복사 버튼) | **P2** | **수정 완료** | `compIdStr`가 비어 있을 때 복사 버튼을 `disabled` 처리하고, 미가드 `navigator.clipboard.writeText(compIdStr)`를 optional chaining + `.catch(() => {})`로 감싸 런타임 `TypeError`/unhandled rejection을 차단했습니다. |
| `CDK-R22-03` | `src/builder/components/index.tsx` (`toSafeCssBgUrl`) | **P2** | **수정 완료** | `javascript:`, `vbscript:`, `file:` 스킴, NUL 문자(`\0`), 비래스터 `data:` URI(`data:image/svg+xml` 포함)를 차단하도록 강화했습니다. |
| `CDK-R22-04` | `electron/exporters/flutterBdmExporter.ts` (`resolveEvcCompilerStatus`) | P3 | **수정 완료** | `CODOCK_EVC_COMPILER` 환경변수 값에 NUL 문자(`\0`)가 포함된 경우 즉시 `unset`으로 안전 처리했습니다. |
| `CDK-R22-05` | `sdk/web-bdm-browser.ts` (`sanitizeShellDoubleQuoted`) | P3 | **수정 완료** | `buildStorePrCommand`에서 사용하는 더블쿼트 셸 이스케이프에 NUL 문자(`\0`) 제거를 추가했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `src/panels/PreviewPane.tsx`: `stoppedRef`, `activeBuildVersionRef`, `ev.source !== cw` 메시지 출처 검증, `sandbox="allow-scripts"`, `formatLogTime` `Number.isFinite` 정상 유지.
- `src/editor/CodeEditor.tsx`: UI ID 복사 버튼 optional chaining + `.catch(() => {})` 정상 유지.
- `src/panels/ExportModal.tsx`: `URL.revokeObjectURL` 정리 및 `saveArchive` 오류 처리 정상 유지.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass**
- `npm test`: **643 / 643 pass** (`122 suites`, `0 fail`, `0 skipped`, `42.2s`)
  - 신규 회귀 테스트: [codock-round22-audit.test.mjs](file:///Users/jiwho/Codock/tests/codock-round22-audit.test.mjs) (6개 테스트)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
