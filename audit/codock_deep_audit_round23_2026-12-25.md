# Codock 23차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `f36ec60` (PR #164 머지 직후)
- **브랜치**: `feat/codock-round23-audit`
- **범위**: 런타임 SDK·Electron 내보내기 재시도·IR 이스케이프 (`sdk/codock-sdk.ts`, `electron/exporters/electronExporter.ts`, `sdk/ir-core.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R23-01` | `sdk/codock-sdk.ts` (`ui.setImage`) | **P2** | **수정 완료** | `el.src` 및 CSS `backgroundImage` 할당 전 `javascript:`, `vbscript:`, `file:`, 제어 문자(`\r\n\0`), 비래스터 `data:` URI(`data:image/svg+xml` 포함)를 차단했습니다. |
| `CDK-R23-02` | `electron/exporters/electronExporter.ts` (`retryFsOperation`, `sleepWithAbort`) | **P2** | **수정 완료** | `attempts`/`delayMs`/`ms`에 `Number.isFinite` 검사를 추가해 `NaN`/`Infinity` 입력 시 루프가 0회 실행되거나(`undefined` throw) 영구 대기하던 결함을 수정했습니다. |
| `CDK-R23-03` | `sdk/codock-sdk.ts` (`net.jsonPick`) | **P2** | **수정 완료** | `JSON.parse('{"__proto__": ...}')`가 own property로 생성하는 `__proto__`, `constructor`, `prototype` 세그먼트 접근을 명시적으로 차단했습니다. |
| `CDK-R23-04` | `sdk/ir-core.ts` (`escapeHtml`, `escapeDart`) | P3 | **수정 완료** | `String(s ?? '')` 방어적 변환을 추가해 런타임 비문자열/nullish 입력에서 `TypeError`가 발생하지 않도록 했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `sdk/codock-sdk.ts` (`os.openUrl`): 허용 스킴 allowlist(`https:`, `http:`, `mailto:`, `bodock:`, `boardest:`) 및 `noopener,noreferrer` 적용 정상.
- `sdk/codock-sdk.ts` (`delay`, `ui.setProgress`): `Number.isFinite` 클램프 이미 정상 적용.
- `sdk/codock-sdk.ts` (`sysApi.getModuleUrl`): 기존 계약 테스트(`tests/codock-5target-and-sysapi.test.mjs`) 호환성 유지를 위해 기존 `store` 분기 보존.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass**
- `npm test`: **648 / 648 pass** (`123 suites`, `0 fail`, `0 skipped`, `41.5s`)
  - 신규 회귀 테스트: [codock-round23-audit.test.mjs](file:///Users/jiwho/Codock/tests/codock-round23-audit.test.mjs) (5개 테스트)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
