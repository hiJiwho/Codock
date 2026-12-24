# Codock 9차 심층 감사 리포트 (2026-12-25)

기준 커밋: `main` @ `b9b5917` (PR #150 머지 후)
환경: Flutter `3.50.0` (stable), Dart `3.14.0`, `tools/evc_compiler` (`dart_eval` 1.0.1 / `flutter_eval` 1.0.1)
제약: `hiJiwho/Codock` 전담 작업 (`~/Bodock` 수정 없음, `meet.google.com` 미접속).

## 1. 중점 영역 점검 요약

1. **`electron/mcp/mcpServer.ts` (인증·응답·스트림·동시성·헤더)**
   - **CDK-R9-01 (P2)**: `isAuthorizedBearer`의 길이 비교 조기 반환 제거 — SHA-256 해시 후 `crypto.timingSafeEqual` 비교로 길이 무관 상수 시간 검증 적용.
   - **CDK-R9-02 (P2)**: `/health` 응답을 `{ ok: true }`로 최소화(서비스/버전 핑거프린팅 제거), 전 응답에 `X-Content-Type-Options: nosniff` + `Cache-Control: no-store` 적용, `405`에 `Allow: POST, OPTIONS` 헤더 추가, `Content-Length` 사전 검사로 초과 요청 즉시 `413` + `Connection: close`/`req.destroy()`, `requestTimeout = 30s` / `headersTimeout = 15s`, 동시 요청 상한 `maxConcurrentRequests = 32` (`429 Too Many Requests`).
2. **`sdk/codock-sdk.ts` ↔ `sdk/ir-core.ts` 드리프트 대조**
   - **CDK-R9-03 (P1)**: `sdk/ir-core.ts` 브라우저 런타임 쉼에 누락되어 있던 `codock.sysApi.call(sysModId, action, payload)` 추가 및 `codock.delay(ms)` 비유한·음수 클램핑(`Number.isFinite` / `Math.max(0, ...)`) 반영.
   - **CDK-R9-04 (P2)**: `codock.now()` 기본 포맷이 `sdk/codock-sdk.ts`(`'time'`)와 `sdk/ir-core.ts`/`sdk/flutter-logic-codegen.ts`(`'datetime'`) 간 불일치하던 드리프트를 `'datetime'`으로 통일.
3. **`src/panels/*` UX/보안 엣지 케이스**
   - **CDK-R9-07 (P2)**: `src/panels/McpPanel.tsx`의 `clientConfigSnippet` 생성 조건을 `activeEndpoint && status.token`으로 강화해 토큰 누락 시 `"Bearer null"` 출력 방지.
   - **CDK-R9-08 (P2)**: `src/panels/AntigravityPanel.tsx` `launch()`에서 이전 세션 `cli.kill(prevSessionId)` 실패를 무시하고 새 세션 시작이 막히지 않도록 보완, `sendLine()` 실패 시 `stdinInput` 복원으로 입력 유실 방지.
4. **EVC 추가 위젯/로직 실컴파일 매트릭스 (`tools/evc_compiler`)**
   - **CDK-R9-05 (P1)** `sdk/flutter-logic-codegen.ts`: `codock.sysApi.call(sysModId, action, payload)` 3인자 호출 시 `sysModId` 문자열이 `Map params`로 전달되던 컴파일 오류 수정.
   - **CDK-R9-06 (P1)** `sdk/flutter-logic-codegen.ts`: `switch`/`case`/`default` 문 파싱(`parseSwitchStmt`), `containsAwaitInStmts` 순회, Dart `switch` 코드젠 추가(기존 `_v_switch`/`_v_case`/`break` 누출 파싱 오류 해결).

## 2. EVC 실컴파일 매트릭스 결과 (`tools/evc_compiler`)

| 시나리오 | 수정 전 | 수정 후 | `.evc` 크기 | 매직 |
|---|---|---|---|---|
| `r9_event_emit_open` | PASS | PASS | 781,154 B | `58 56 43 00` |
| `r9_kv_async_combo` | PASS | PASS | 785,713 B | `58 56 43 00` |
| `r9_math_min_max` | PASS | PASS | 782,472 B | `58 56 43 00` |
| `r9_onchange_state` | PASS | PASS | 783,501 B | `58 56 43 00` |
| `r9_rich_widgets_tree` (`Card`/`Badge`/`Divider`/`Row`/`Input`/`Spacer`/`Button`) | PASS | PASS | 784,632 B | `58 56 43 00` |
| `r9_string_methods` | PASS | PASS | 782,832 B | `58 56 43 00` |
| `r9_switch_stmt` (`switch`/`case`/`default`/`break`) | **FAIL** (파싱 오류) | **PASS** | 780,935 B | `58 56 43 00` |
| `r9_sysapi_call` (`codock.sysApi.call(mod, action, payload)`) | **FAIL** (타입 불일치) | **PASS** | 784,219 B | `58 56 43 00` |
| `r9_ternary_logical` | PASS | PASS | 782,192 B | `58 56 43 00` |
| `r9_visible_progress` (`setVisible`/`setProgress`/`setValue`/`getValue`) | PASS | PASS | 786,300 B | `58 56 43 00` |

**결과: 10 / 10 PASS** (모두 유효 `XVC\0` 바이트코드 생성).

## 3. 티켓 요약 (`CDK-R9-xx`)

| ID | 우선순위 | 위치 | 조치 |
|---|---|---|---|
| **CDK-R9-01** | P2 | `electron/mcp/mcpServer.ts` | Bearer 인증 SHA-256 해시 기반 상수 시간 비교 |
| **CDK-R9-02** | P2 | `electron/mcp/mcpServer.ts` | `/health` 최소화, 보안 헤더, `405 Allow`, `Content-Length` 사전 차단/소켓 종료, 타임아웃·동시성 상한(32) |
| **CDK-R9-03** | P1 | `sdk/ir-core.ts` | 누락된 `codock.sysApi.call` 추가 및 `codock.delay` 음수/NaN 클램핑 |
| **CDK-R9-04** | P2 | `sdk/codock-sdk.ts`, `sdk/flutter-logic-codegen.ts` | `codock.now()` 기본 포맷 `'datetime'`으로 통일 및 Dart `_codockNow` 출력도 JS `ko-KR`(`iso`/`date`/`time`/`datetime`) 포맷과 일치 |
| **CDK-R9-05** | P1 | `sdk/flutter-logic-codegen.ts` | `codock.sysApi.call(sysModId, action, payload)` 3인자 코드젠 수정 및 `_bodockSysApiDirectCall`로 `sysApi.` 접두사 없이 `${sysModId}.${action}` 채널 직접 호출 |
| **CDK-R9-06** | P1 | `sdk/flutter-logic-codegen.ts` | `SwitchStmt` 파싱·`await` 순회·Dart `switch` 출력 구현 |
| **CDK-R9-07** | P2 | `src/panels/McpPanel.tsx` | `clientConfigSnippet`에 `status.token` 가드 추가 |
| **CDK-R9-08** | P2 | `src/panels/AntigravityPanel.tsx` | `launch()` stale `kill` 오류 무시 및 `sendLine()` 실패 시 입력 복원 |

## 4. 회귀 테스트
- `tests/codock-round9-audit.test.mjs` 추가 완료.
