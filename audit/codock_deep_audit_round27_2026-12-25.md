# Codock 27차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `7026350` (PR #168 머지 직후)
- **브랜치**: `feat/codock-round27-audit`
- **범위**: 내보내기 안전·보안 가드·CLI 브릿지·업데이터·모달 접근성 (`electron/exporters/exportSafety.ts`, `electron/securityGuards.ts`, `electron/cli/antigravityBridge.ts`, `electron/updater.ts`, `src/utils/useModalA11y.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R27-01` | `electron/exporters/exportSafety.ts` (`assertWithinBundleSizeLimit`) | **P2** | **수정 완료** | `maxBytes`가 `NaN`이나 음수일 때 `bytes > NaN`이 항상 `false`가 되어 용량 상한이 우회되던 문제를 `MAX_EXPORT_BUNDLE_BYTES` 폴백으로 수정했습니다. |
| `CDK-R27-02` | `electron/securityGuards.ts` (`isPathWithinAllowedRoots`) | **P2** | **수정 완료** | `allowedRoots` 배열 내 비문자열 또는 NUL 문자(`\0`) 항목이 들어올 때 `path.resolve`/`realpathSync` 예외가 발생하던 문제를 안전 건너뛰기로 수정했습니다. |
| `CDK-R27-03` | `electron/cli/antigravityBridge.ts` (`startSession`) | **P2** | **수정 완료** | `spawn(...)`이 동기적으로 예외를 던질 때 `[세션 종료: spawn 실패]` 시스템 마커를 함께 보내 UI(`AntigravityPanel`)가 죽은 세션을 활성 상태로 방치하지 않도록 수정했습니다. |
| `CDK-R27-04` | `electron/updater.ts` (`sanitizeUpdaterChannel`) | P3 | **수정 완료** | `.` 및 `..` 세그먼트가 채널명 정규식을 통과하던 엣지 케이스를 차단하고 `'latest'`로 폴백했습니다. |
| `CDK-R27-05` | `src/utils/useModalA11y.ts` | P3 | **수정 완료** | Tab 트랩 내부 `first.focus()`/`last.focus()` 호출을 `try/catch`로 감싸 분리된/테스트 DOM에서의 예외를 방지했습니다. |

## 2. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **674 / 674 pass** (`127 suites`, `0 fail`, `0 skipped`, `56.9s`)
  - 신규 회귀 테스트: [codock-round27-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round27-audit.test.mjs) (6개 테스트, CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
