# Codock 31차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `fe831f2` (PR #172 머지 직후)
- **브랜치**: `feat/codock-round31-audit`
- **범위**: 교실 스타터 템플릿·빌더/스튜디오 CSS (`sdk/starter-templates.ts`, `src/styles/figma-builder.css`, `src/styles/studio.css`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R31-01` | `sdk/starter-templates.ts` (`GROUP_MAKER_TS`) | **P2** | **수정 완료** | `restoreGroups`의 `codock.storage.get`과 `btn_reset_groups`의 `codock.storage.remove`에 `try/catch`를 추가하고, 복원된 `groups` 행이 비어 있지 않은 문자열 배열인지 및 `groupCount`가 `Number.isFinite && >= 2`인지 검증했습니다. |
| `CDK-R31-02` | `sdk/starter-templates.ts` (`SUPPLIES_CHECK_TS`) | **P2** | **수정 완료** | `saveSupplies`/`initSupplies`에 `try/catch`를 추가해 저장소 오류 시 미처리 거부를 방지하고, 복원 항목의 `name` 문자열 및 `done` 불리언 형태를 검증했습니다. |
| `CDK-R31-03` | `sdk/starter-templates.ts` (`QUIZ_BUZZER_TS`) | **P2** | **수정 완료** | `saveQuiz`/`initQuiz`에 `try/catch`를 추가하고, 복원된 `scoreA`/`scoreB`가 `Number.isFinite`인지 검증하며 음수 점수를 `0` 이상으로 보정했습니다. |
| `CDK-R31-04` | `sdk/starter-templates.ts` (`CLASS_TIMETABLE_TS`) | **P2** | **수정 완료** | `tt?.periods ?? []`를 `Array.isArray(tt?.periods) ? tt.periods : []`로 강화해 비배열 응답에 의한 런타임 예외를 차단했습니다. |
| `CDK-R31-05` | `src/styles/figma-builder.css` (`.fb-layer-del`, `prefers-reduced-motion`) | P3 | **수정 완료** | 키보드 포커스 규칙(`.fb-layer-row:focus-within .fb-layer-del`)이 `opacity: 1`만 지정해 `display: none` 상태가 유지되던 접근성 결함에 `display: inline-flex;`를 추가하고, `prefers-reduced-motion` 대상 컨트롤을 확장했습니다. |
| `CDK-R31-06` | `src/styles/studio.css` (모바일 `--vvh`, `prefers-reduced-motion`) | P3 | **수정 완료** | `max-width: 960px`의 `.app-frame`이 `height: 100dvh`로 `var(--vvh, 100dvh)`를 덮어쓰던 가상 키보드 회귀를 수정하고, `prefers-reduced-motion`에서 오타 셀렉터(`.template-card:hover`)를 `.home-template-card:hover`로 교정하며 `.mode-tab:hover`, `.palette-item:hover`, `.ide-activity-btn:hover`, `.home-branch-card:hover`를 추가했습니다. |

## 2. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **698 / 698 pass** (`131 suites`, `0 fail`, `0 skipped`, `59.6s`)
  - 신규 회귀 테스트: [codock-round31-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round31-audit.test.mjs) (7개 테스트, 스타터 템플릿 TS 4종 트랜스파일 검증 및 CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
