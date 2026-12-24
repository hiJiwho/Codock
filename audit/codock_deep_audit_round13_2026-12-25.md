# Codock 13차 심층 감사 리포트 (2026-12-25)

기준 커밋: `main` @ `e239ab7` (PR #154 머지 후)
환경: Flutter `3.50.0` (stable), Dart `3.14.0`, `tools/evc_compiler` (`dart_eval` 1.0.1 / `flutter_eval` 1.0.1)
제약: `hiJiwho/Codock` 전담 작업 (`~/Bodock` 수정 없음, `meet.google.com` 미접속).

## 1. 중점 영역 점검 요약

1. **`sdk/ir-core.ts` 스타일/레이아웃 props EVC 호환성 엣지 케이스 (`renderNodeToDart`)**
   - **CDK-R13-01 (P1)**: 기존 `Number(p.foo ?? default).0` 및 `Math.round(Number(p.value ?? 60))` 패턴이 소수점(`12.5` → `12.5.0`), `NaN`(`'abc'` → `NaN.0`, `flex: NaN`), 음수(`-10.5` → `SizedBox(height: -10.5)`, `Positioned(width: -50.0)`)에서 **`dart_eval` 1.0.1 파싱/컴파일 오류** 및 Flutter 런타임 assert 크래시를 유발함을 실컴파일 매트릭스로 재현(3 / 4 FAIL).
   - 조치: `safeDartDouble(raw, fallback, min, max)` / `safeDartInt(raw, fallback, min, max)` 헬퍼를 도입해 모든 위젯 props(`padding`, `height`, `width`, `fontSize`, `radius`, `rows`, `progress`, `FreeItem` 좌표/크기)를 안전하게 클램핑·포맷(`FreeItem` `x`/`y`는 음수 허용, `width`/`height`는 `>= 1.0`).
   - **CDK-R13-02 (P2)**: `escapeDart`에 NUL 문자(`\0`) 제거 및 `U+2028`/`U+2029` 라인 구분자 이스케이프 추가.
2. **`electron/exporters/electronExporter.ts`**
   - **CDK-R13-03 (P3)**: 생성되는 독립 Electron 앱 `main.js`의 `win.loadFile(path.join(__dirname, 'index.html'))`에 `.catch(...)` 오류 로깅 핸들러 추가.
   - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `isSafeExternalHttpUrl`, `safePath`, `nodeExec` 차단(code 126) 모두 양호.
3. **Sp11+Ip 실기 대비**: 기존 `bridge-e2e-app.flutter.BDM`·`smoke-app.flutter.BDM` 회귀 이상 없음.

## 2. EVC 실컴파일 매트릭스 결과 (`tools/evc_compiler`)

| 시나리오 | 수정 전 | 수정 후 | `.evc` 크기 | 매직 |
|---|---|---|---|---|
| `r13_float_and_nan_props` (`12.5`, `'abc'`, `-10.5`, invalid color) | **FAIL** (`Expected to find ','`) | **PASS** | 784,584 B | `58 56 43 00` |
| `r13_free_canvas_stack` (`FreeCanvas`/`FreeItem` 소수·음수 좌표/크기) | **FAIL** (`Expected to find ','`) | **PASS** | 784,220 B | `58 56 43 00` |
| `r13_progress_bounds` (`value: 0 / 50 / 100`) | PASS | PASS | 784,166 B | `58 56 43 00` |
| `r13_special_chars_labels` (`'`, `$`, `\`, `\n`, 소수 `radius`/`height`) | **FAIL** (`Expected to find ','`) | **PASS** | 785,319 B | `58 56 43 00` |

**결과: 4 / 4 PASS**

## 3. 티켓 요약 (`CDK-R13-xx`)

| ID | 우선순위 | 위치 | 조치 |
|---|---|---|---|
| **CDK-R13-01** | P1 | `sdk/ir-core.ts` | `safeDartDouble`/`safeDartInt` 도입으로 소수·`NaN`·음수 props의 Dart 컴파일/런타임 오류 차단 |
| **CDK-R13-02** | P2 | `sdk/ir-core.ts` | `escapeDart`에 NUL 제거 및 `U+2028`/`U+2029` 이스케이프 추가 |
| **CDK-R13-03** | P3 | `electron/exporters/electronExporter.ts` | 생성 독립 앱 `main.js` `win.loadFile()`에 `.catch()` 추가 |

## 4. 회귀 테스트
- `tests/codock-round13-audit.test.mjs` 추가 완료.
