# Codock 26차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `55ad9e9` (PR #167 머지 직후)
- **브랜치**: `feat/codock-round26-audit`
- **범위**: TS 분기 가드·Antigravity 패널·내보내기 결과 헬퍼·Flutter pubspec·전환 규칙 (`src/logic/tsDivergenceGuard.ts`, `src/panels/AntigravityPanel.tsx`, `src/panels/exportResultHelpers.ts`, `sdk/flutter-pubspec.ts`, `sdk/conversion-rules.ts`) + 확인 완료 (`sdk/dual-runtime-guard.ts`, `sdk/preview-scenarios.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R26-01` | `src/logic/tsDivergenceGuard.ts` (`createTsDivergenceGuard`) | **P2** | **수정 완료** | `burstWindowMs`가 `NaN`/`Infinity`일 때 기본값으로 정규화하고, 시계 역행(`currentTime < lastDecisionAt`) 또는 비유한 시각에서 이전 확인 결정이 무기한 고정되던 문제를 수정했습니다. |
| `CDK-R26-02` | `src/panels/AntigravityPanel.tsx` (`launch`) | **P2** | **수정 완료** | `cli.start` 응답에 유효한 문자열 `sessionId`가 없으면 오류 알림 후 `false`를 반환해 잘못된 활성 세션 상태를 방지했습니다. |
| `CDK-R26-03` | `src/panels/exportResultHelpers.ts` (`extractElectronPlatformFromMessage`) | P3 | **수정 완료** | 런타임 `message`가 문자열이 아닐 때 `.match()`가 `TypeError`를 던지지 않도록 `typeof message !== 'string'` 가드를 추가했습니다. |
| `CDK-R26-04` | `sdk/flutter-pubspec.ts` (`buildFlutterStandalonePubspecYaml`) | **P2** | **수정 완료** | `options.sdkConstraint`가 빈 문자열 또는 공백만 있는 경우 `sdk: ""`가 출력되던 문제를 기본값 `>=3.0.0 <4.0.0` 폴백으로 수정했습니다. |
| `CDK-R26-05` | `sdk/conversion-rules.ts` (`canExportTarget`) | **P2** | **수정 완료** | 비신뢰 JSON에서 `projectKind`로 `'toString'`/`'constructor'` 등 프로토타입 키가 들어올 때 `allowedSet.has(...)` `TypeError`가 발생하던 문제를 `Object.prototype.hasOwnProperty.call`로 차단했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `sdk/dual-runtime-guard.ts`: `stripCodeComments` + 문자열/템플릿 마스킹, `re.lastIndex = 0`, 괄호/중괄호 매칭 및 `else if`/삼항 분기 분석 정상 유지.
- `sdk/preview-scenarios.ts`: 미등록 ID 조회 시 기본 시나리오 폴백 정상 유지.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **668 / 668 pass** (`126 suites`, `0 fail`, `0 skipped`, `55.1s`)
  - 신규 회귀 테스트: [codock-round26-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round26-audit.test.mjs) (6개 테스트, CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
