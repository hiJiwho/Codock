# Codock 12차 심층 감사 리포트 (2026-12-25)

기준 커밋: `main` @ `1e8f031` (PR #153 머지 후)
환경: Flutter `3.50.0` (stable), Dart `3.14.0`, `tools/evc_compiler` (`dart_eval` 1.0.1 / `flutter_eval` 1.0.1)
제약: `hiJiwho/Codock` 전담 작업 (`~/Bodock` 수정 없음, `meet.google.com` 미접속).

## 1. 중점 영역 점검 요약

1. **`src/panels/*` (UX/보안/레이스/오류 처리)**
   - `previewState.ts`, `exportResultHelpers.ts`, `McpPanel.tsx`, `AntigravityPanel.tsx`, `AssetStudioPanel.tsx` 등 8~11차 보완 이후 신규 P1/P2 없음.
2. **`src/logic/codockBlocks.ts` ↔ `sdk/flutter-logic-codegen.ts` / `sdk/ir-core.ts` 드리프트**
   - Blockly가 생성하는 46종 `codock.*` API 전수 대조 완료.
   - `codock.env.*` / `codock.runtime.*` 중 `codock.runtime.*`가 Dart 코드젠에서 누락되어 `CompileError: Could not find declaration "codock"`가 발생하던 결함 발견 및 수정 (**CDK-R12-02**).
   - `codock.net.*` / `codock.node.*` / `codock.theme.*` / `codock.widget.*`는 의도적 웹·Electron 전용 또는 `codock.dual` 대상(관찰).
3. **`sdk/ts-transpiler-browser.ts` & `sdk/dual-runtime-guard.ts`**
   - LRU 캐시·worker 폴백·2갈래 API 가드 양호(신규 P1/P2 없음).
4. **`electron/exporters/webBdmExporter.ts`**
   - **CDK-R12-03 (P2)**: `storePrDir` 경로 경계 검사를 `resolvedOut`이 아닌 `storePrRoot = path.resolve(resolvedOut, 'store-pr')` 기준으로 강화.
5. **EVC 복합 루프/비동기/맵/배열 실컴파일 매트릭스 (`tools/evc_compiler`)**
   - **CDK-R12-01 (P1)**: `Object.keys(obj)` / `Object.values(obj)` / `Object.entries(obj)`가 `dart_eval`에서 `Unknown method Type.keys`로 실패하던 결함을 `Map` 연산으로 변환하도록 수정.

## 2. EVC 실컴파일 매트릭스 결과 (`tools/evc_compiler`)

| 시나리오 | 수정 전 | 수정 후 | `.evc` 크기 | 매직 |
|---|---|---|---|---|
| `r12_array_higher_order` (`map`/`filter`/`forEach`) | PASS | PASS | 784,301 B | `58 56 43 00` |
| `r12_map_bracket_access` (`m['c'] = ...`) | PASS | PASS | 783,736 B | `58 56 43 00` |
| `r12_nested_for_while_await` (중첩 루프 + `await codock.delay`) | PASS | PASS | 785,305 B | `58 56 43 00` |
| `r12_object_keys_values_entries` (`Object.keys/values/entries`) | **FAIL** (`Unknown method Type.keys`) | **PASS** | 786,220 B | `58 56 43 00` |
| `r12_runtime_is_bdm` (`codock.runtime.isBdm`/`mode`) | **FAIL** (`Could not find declaration "codock"`) | **PASS** | 783,154 B | `58 56 43 00` |

**결과: 5 / 5 PASS**

## 3. 티켓 요약 (`CDK-R12-xx`)

| ID | 우선순위 | 위치 | 조치 |
|---|---|---|---|
| **CDK-R12-01** | P1 | `sdk/flutter-logic-codegen.ts` | `Object.keys`/`values`/`entries`를 `dart_eval` 호환 `Map` 연산(`.keys.toList()`, `.values.toList()`, `.entries.map(...)`)으로 변환 |
| **CDK-R12-02** | P1 | `sdk/flutter-logic-codegen.ts` | `codock.runtime.*`를 `codock.env.*`와 동일하게 매핑 |
| **CDK-R12-03** | P2 | `electron/exporters/webBdmExporter.ts` | `storePrDir` 경로 경계 검사를 `storePrRoot` 기준으로 강화 |

## 4. 회귀 테스트
- `tests/codock-round12-audit.test.mjs` 추가 완료.
