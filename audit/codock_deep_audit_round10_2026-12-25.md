# Codock 10차 심층 감사 리포트 (2026-12-25)

기준 커밋: `main` @ `9711b31` (PR #151 머지 후)
환경: Flutter `3.50.0` (stable), Dart `3.14.0`, `tools/evc_compiler` (`dart_eval` 1.0.1 / `flutter_eval` 1.0.1)
제약: `hiJiwho/Codock` 전담 작업 (`~/Bodock` 수정 없음, `meet.google.com` 미접속).

## 1. 10차 코드 재점검 결과

| 영역 | 점검 내용 | 상태 / 조치 |
|---|---|---|
| `electron/mcp/mcpServer.ts` | `Content-Length` 비정수·음수 헤더 검증 부재, JSON-RPC `id` 비스칼라(객체/불리언) 통과, `keepAliveTimeout`/`maxConnections` 미설정 | **CDK-R10-01 수정**: 잘못된 `Content-Length`는 `400` + 소켓 종료, 비스칼라/비유한 `rpc.id`는 `null` 정규화, `keepAliveTimeout = 5_000`, `maxConnections = 64` |
| `sdk/flutter-logic-codegen.ts` | 비상수 `switch case`, fallthrough `case`, 미지원 `codock.ui.*`(`setBg`/`setImage`/`setStyle`), 직접 `bodockCallSync`/`bodockCall` 호출 실컴파일 | **6 / 6 PASS** (`XVC\0`) — `setBg`/`setImage`/`setStyle`는 `debugPrint` no-op 유지(관찰) |
| `sdk/flutter-logic-codegen.ts` | 레거시 2인자 `codock.sysApi.<method>(params)`의 `sysApi.` 접두사 잔존 | 하위 호환 의도적 유지(`tests/flutter-logic-codegen.test.mjs:215`), 공식 3인자 `codock.sysApi.call(sysModId, action, payload)`는 `_bodockSysApiDirectCall`로 접두사 없이 직접 라우팅(PR #151) |
| `sdk/web-bdm-browser.ts` / `ts-transpiler-browser.ts` / `dual-runtime-guard.ts` / `asset-utils.ts` / `project-resilience.ts` | LRU 캐시, Abort/try-catch, 스키마 마이그레이션·격리 | 양호 (신규 P1/P2 없음) |
| `electron/exporters/*` / `src/panels/*` | 8~9차 보완(다운로드 차단, 미리보기 창 정리 레이스, URL 가드, `status.token` 가드, stale `kill`/입력 복원) 회귀 점검 | 양호 (신규 P1/P2 없음) |

## 2. EVC 실컴파일 매트릭스 (`tools/evc_compiler`)

| 시나리오 | 결과 | `.evc` 크기 | 매직 |
|---|---|---|---|
| `r10_direct_bodock_bridge` (`bodockCallSync` + `bodockCall`) | PASS | 783,224 B | `58 56 43 00` |
| `r10_neis_sysapi_direct` (`codock.sysApi.call('neis', 'getMeal', ...)`) | PASS | 785,490 B | `58 56 43 00` |
| `r10_now_kokr` (`codock.now()` ko-KR 포맷) | PASS | 783,064 B | `58 56 43 00` |
| `r10_switch_fallthrough` | PASS | 781,721 B | `58 56 43 00` |
| `r10_switch_nonconst_case` | PASS | 781,911 B | `58 56 43 00` |
| `r10_unsupported_ui_action` (`setBg`/`setImage`/`setStyle`) | PASS | 781,161 B | `58 56 43 00` |

**결과: 6 / 6 PASS**

## 3. 티켓 요약 (`CDK-R10-xx`)

| ID | 우선순위 | 위치 | 조치 |
|---|---|---|---|
| **CDK-R10-01** | P2 | `electron/mcp/mcpServer.ts` | 비정상 `Content-Length` `400` 차단, 비스칼라 JSON-RPC `id` `null` 정규화, `keepAliveTimeout`/`maxConnections` 설정 |
| **CDK-R10-02** | P3 | `sdk/flutter-logic-codegen.ts` | `codock.ui.setBg`/`setImage`/`setStyle`는 Dart에서 `debugPrint`로 안전 축소(실컴파일 통과, 관찰 기록) |
| **CDK-R10-03** | P3 | `sdk/flutter-logic-codegen.ts` | 레거시 2인자 `codock.sysApi.<method>`는 기존 테스트 호환을 위해 유지, 3인자 `codock.sysApi.call`은 무접두사 직접 호출(관찰 기록) |

## 4. Sp10 실기용 Bridge E2E Fixture

- 경로: `tests/fixtures/bridge-e2e-app.flutter.BDM`
- 공개 raw URL: `https://raw.githubusercontent.com/hiJiwho/Codock/main/tests/fixtures/bridge-e2e-app.flutter.BDM`
- 파일 크기: `145,196` bytes
- SHA-256: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
- ZIP 구성: `manifest.json`, `module.evc`, `lib/main.dart`, `ui_ir.json`, `widget_ir.json`
- `module.evc`: `793,164` bytes, 매직 `58 56 43 00` (`XVC\0`)
- 정식 `CodockButton`(4개, `ElevatedButton(` 4개 렌더) + `CodockText`(`statusText`) 구성. Standalone(`hostMode='standalone'`)에서도 브리지를 직접 호출:
  - `btnClip`: `bodockCallSync('clipboard.write', '{"text":"Codock Bridge E2E OK"}')`
  - `btnKv`: `await bodockCall('ipc.call', '{"channel":"kv.set",...}')`, `kv.get`, `kv.remove`
  - `btnToast`: `bodockCallSync('toast.show', '{"message":"Codock Bridge E2E Toast","level":"info"}')`
  - `btnOpen`: `bodockCallSync('module.open', '{"moduleId":"store"}')`
- **PR #152 리뷰 동반 보완**: `sdk/ir-core.ts`의 `getTypeName`에 레거시 별칭(`Button`→`CodockButton`, `Text`→`CodockText`) 매핑 추가 및 `tests/fixtures/smoke-app.flutter.BDM` 재생성(`144,627` bytes, SHA-256 `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`, `module.evc` `790,567` bytes, 매직 `58 56 43 00`, `ElevatedButton(` 1개).
- 회귀 테스트: `tests/codock-round10-audit.test.mjs`, `tests/codock-round8-audit.test.mjs` 렌더 검증 포함 완료.
