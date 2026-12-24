# Codock 8차 심층 감사 리포트 (2026-12-25)

기준 커밋: `main` @ `3b375bf` (PR #149 머지 후)
환경: Flutter `3.50.0` (stable), Dart `3.14.0`, `tools/evc_compiler` (`dart_eval` 1.0.1 / `flutter_eval` 1.0.1)
비고: `hiJiwho/Codock` 전담 작업 (`~/Bodock` 등 타 저장소 수정 없음).

## 1. `.flutter.BDM` 복합 위젯/이벤트/로직 실컴파일 매트릭스 (`tools/evc_compiler`)

모든 시나리오는 `buildFlutterDartSource` → `tools/evc_compiler` 실컴파일로 `XVC\0` (`58 56 43 00`) 매직을 검증했습니다.

| 시나리오 | 수정 전 | 수정 후 | `.evc` 크기 | 매직 |
|---|---|---|---|---|
| `r8_codock_now` | PASS | PASS | 782,889 B | `58 56 43 00` |
| `r8_parse_int_float` | PASS | PASS | 782,876 B | `58 56 43 00` |
| `r8_parse_int_radix` (`parseInt('ff', 16)`) | radix 무시 | PASS | 782,177 B | `58 56 43 00` |
| `r8_type_coercions` (`String`/`Number`/`Boolean`) | PASS | PASS | 783,187 B | `58 56 43 00` |
| `r8_math_methods` (`random`/`floor`/`ceil`/`round`/`abs`) | PASS | PASS | 782,858 B | `58 56 43 00` |
| `r8_array_methods` (`.push`/`.pop`/`.includes`/`.join`) | PASS | PASS | 782,270 B | `58 56 43 00` |
| `r8_template_literal` | PASS | PASS | 781,402 B | `58 56 43 00` |
| `r8_nullish_coalescing` (`??`) | PASS | PASS | 782,004 B | `58 56 43 00` |
| `r8_try_catch_finally` | PASS | PASS | 781,497 B | `58 56 43 00` |
| `r8_do_while` | PASS | PASS | 781,105 B | `58 56 43 00` |
| `r8_loops_for_forof_while` | PASS | PASS | 783,343 B | `58 56 43 00` |
| `r8_console_log` (다중 인자) | 2번째 인자 유실 | PASS | 781,066 B | `58 56 43 00` |
| `r8_codock_delay` (`await codock.delay(50)`) | PASS | PASS | 781,713 B | `58 56 43 00` |
| `r8_array_object_literals` | PASS | PASS | 782,908 B | `58 56 43 00` |
| `r8_setinterval_onstart` (`codock.ui.onStart` + `setInterval`) | **FAIL** (`Could not find declaration "setInterval"`) | **PASS** | 786,817 B | `58 56 43 00` |
| `r8_smoke_combo` (`onStart` + `clipboard.write` + `toast` + 버튼) | **FAIL** (`Could not find declaration "codock"`) | **PASS** | 783,530 B | `58 56 43 00` |
| `r8_os_clipboard_set` (`codock.os.clipboardSet`) | 미매핑 | **PASS** | 780,987 B | `58 56 43 00` |

**결과: 17 / 17 PASS** (모두 유효 `XVC\0` 바이트코드 생성).

## 2. Electron / MCP / Exporter 보안·UX·오류 처리 점검

| 영역 | 점검 항목 | 조치 |
|---|---|---|
| `electron/mcp/mcpServer.ts` | `Access-Control-Allow-Origin: *` 와일드카드 및 `/health` 무인증 노출 | **CDK-R8-03 수정**: `resolveAllowedCorsOrigin` 도입(루프백 `localhost`/`127.0.0.1`/`[::1]` 또는 `CODOCK_MCP_ALLOWED_ORIGINS`만 허용, `Vary: Origin`, 미허용 `OPTIONS`는 403) |
| `electron/main.ts` | `attachMainDownloadHandler` `will-download`가 타 `webContents`(미리보기 창 등) 다운로드를 취소하지 않고 통과 | **CDK-R8-04 수정**: `event.preventDefault()` 호출 후 반환 |
| `electron/main.ts` | `openPreviewPopup` 창 재사용 시 `prevPreviewDir` 조기 삭제 및 `closed` 레이스 | **CDK-R8-05 수정**: `win` 캡처 + `if (previewWindow === win)` 가드 + `targetWindow.isDestroyed()` 확인 + `loadFile(...).finally(...)`에서 이전 디렉터리 정리 |
| `electron/exporters/electronExporter.ts` | 생성된 독립 앱 `main.js`가 `/^https?:\/\//i`만으로 `shell.openExternal` 허용(userinfo/제어문자 미차단) | **CDK-R8-06 수정**: `isSafeExternalHttpUrl` 헬퍼를 생성된 `main.js`에 포함해 양쪽 핸들러에 적용 |
| `electron/exporters/flutterBdmExporter.ts` | Windows `.cmd`/`.bat` 실패 시 `stderr`/`stdout` 병합·1200자 절단이 POSIX와 불일치 | **CDK-R8-07 수정**: `[stderr, stdout].filter(Boolean).join('\n').slice(0, 1200)` 통일 |

## 3. 발견 티켓 (`CDK-R8-xx`) 요약

| ID | 우선순위 | 위치 | 근거 / 증상 | 조치 |
|---|---|---|---|---|
| **CDK-R8-01** | **P1** | `sdk/flutter-logic-codegen.ts` | `onStart`/이벤트 핸들러 내부의 `setInterval(...)`이 최상위 감지에서 누락되어 Dart에 `setInterval`이 그대로 출력되고 `dart_eval` 컴파일 실패 | `emitCallExpr`에서 `_startInterval(ms, (_) { ... })`로 변환하고 `_timers` 등록 및 `dispose()` 자동 해제 |
| **CDK-R8-02** | **P1** | `sdk/flutter-logic-codegen.ts` | `codock.os.clipboardSet` 및 `codock.clipboard.write`가 코드젠에서 처리되지 않아 `dart_eval` 컴파일 실패 | `_bodockSync('clipboard.write', <String, dynamic>{'text': _toText(...)})`로 매핑 |
| **CDK-R8-03** | **P1** | `electron/mcp/mcpServer.ts` | `Access-Control-Allow-Origin: *`로 임의 웹 출처에서 `/health` 조회 및 `/mcp` CORS 프리플라이트 허용 | 루프백 + `CODOCK_MCP_ALLOWED_ORIGINS` allowlist 적용, 미허용 `OPTIONS`는 403 반환 |
| **CDK-R8-04** | **P1** | `electron/main.ts` | `will-download`가 동일 세션을 공유하는 비-메인 `webContents` 다운로드를 차단하지 않고 통과 | 비-메인 출처에서 `event.preventDefault()` 호출 후 반환 |
| **CDK-R8-05** | **P2** | `electron/main.ts` | `openPreviewPopup`에서 `loadFile` 완료 전 `prevPreviewDir`를 즉시 삭제하고 `closed` 핸들러가 전역 참조를 무조건 초기화 | `win` 참조 가드, `isDestroyed()` 체크, `loadFile().finally()` 이후 `prevPreviewDir` 정리 |
| **CDK-R8-06** | **P2** | `electron/exporters/electronExporter.ts` | 독립 Electron 앱 템플릿이 userinfo/제어문자를 포함한 URL을 `shell.openExternal`에 전달 가능 | `isSafeExternalHttpUrl` 가드를 템플릿에 적용 |
| **CDK-R8-07** | **P3** | `electron/exporters/flutterBdmExporter.ts` | Windows 내장 EVC 컴파일러 실패 오류 메시지가 POSIX와 비일관 | `[stderr, stdout]` 병합 및 1200자 절단 통일 |
| **CDK-R8-08** | **P3** | `sdk/flutter-logic-codegen.ts` | `parseInt(str, radix)`가 두 번째 인자를 무시하고, `console.log(a, b)`가 첫 인자만 출력 | `radix` 전달 및 다중 인자 공백 결합 출력 추가 |

## 4. 실컴파일 `.flutter.BDM` (XVC) 스모크 Fixture

- 경로: `tests/fixtures/smoke-app.flutter.BDM`
- 생성기: `exportFlutterBdm` + 내장 `tools/evc_compiler` (`flutter 3.50.0` / `dart_eval 1.0.1` / `flutter_eval 1.0.1`)
- 공개 raw URL: `https://raw.githubusercontent.com/hiJiwho/Codock/main/tests/fixtures/smoke-app.flutter.BDM`
- 파일 크기: `143,909` bytes
- SHA-256: `7872b94116a02dba4ab63165f2a942f2d08ebf1e3fc793a92f68f705f1b7f2a6`
- ZIP 구성: `manifest.json`, `module.evc`, `lib/main.dart`, `ui_ir.json`, `widget_ir.json`
- `module.evc`: `789,028` bytes, 매직 `58 56 43 00` (`XVC\0`)
- 포함 로직: `codock.ui.onStart` + `codock.os.clipboardSet` (`clipboard.write`) + `codock.toast` + 버튼 클릭 핸들러 + 홈 위젯(`widget_ir.json`)

## 5. 비고
- P0 신규 취약점은 발견되지 않음.
- `tests/codock-round8-audit.test.mjs` 회귀 테스트 추가 완료.
