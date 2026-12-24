# Codock 6차 심층 감사 & EVC 호환성 전수 점검 (2026-12-25)

기준 커밋: `main` @ `31d0e0e` (PR #146·#147 머지 후)
검증 환경: macOS, Flutter 3.50.1 / Dart 3.14.0, `dart_eval` 1.0.1, `flutter_eval` 1.0.1, Electron 35.7.5

## 1. 점검 범위
1. `sdk/ir-core.ts` (`renderNodeToDart`, `buildFlutterDartSource`, `buildFlutterStandaloneDartSource`)
2. `sdk/flutter-logic-codegen.ts` (이벤트, 상태, 타이머, `onStart`, `dual`, 클립보드, 토스트, 호스트 호출)
3. `sdk/titlebar-spec.ts` (`_CodockTitleBar`)
4. `tools/evc_compiler/lib/bodock_eval_plugin.dart` ↔ `~/Bodock/packages/bodock_kernel/lib/src/evc/bodock_evc_runtime.dart` (`BodockEvalPlugin`, 11개 브리지 함수)
5. Sp11 실기 잔여 관찰 항목 (`electron/main.ts` `will-download`, `src/panels/ExportModal.tsx` 결과 박스)

## 2. `BodockEvalPlugin` 브리지 시그니처 대조 (`package:bodock_root/bridge.dart`)

| 브리지 함수 | 시그니처 | `tools/evc_compiler` 일치 여부 |
|---|---|---|
| `bodockCall` | `(String action, String payloadJson) -> Future<String>` | 일치 |
| `bodockCallSync` | `(String action, String payloadJson) -> String` | 일치 |
| `bodockModuleId` | `() -> String` | 일치 |
| `bodockModuleTier` | `() -> String` | 일치 |
| `bodockNativePenCanvas` | `(String controllerId, int backgroundColorValue) -> Widget` | 일치 |
| `bodockNativeWebView` | `(String controllerId, String initialUrl, String initialHtml, String jsChannelName) -> Widget` | 일치 |
| `bodockEmbedModule` | `(String targetModuleId, bool widgetMode, String paramsJson) -> Widget` | 일치 |
| `bodockContainer` | `(int colorValue, double padding, double borderRadius, Widget child) -> Widget` | 일치 |
| `bodockIcon` | `(int codePoint, double size, int colorValue) -> Widget` | 일치 |
| `bodockMaterial` | `(int colorValue, double elevation, double borderRadius, Widget child) -> Widget` | 일치 |
| `bodockStyledText` | `(String text, double fontSize, int colorValue, bool bold) -> Widget` | 일치 |

## 3. 생성 Dart → `dart_eval` / `flutter_eval` 1.0.1 실컴파일 매트릭스 (29건)

| 항목 | 생성 코드(주요 위젯/API) | 초기 결과 | 수정 후 결과 | 바이트코드 크기 |
|---|---|---|---|---|
| `PageContainer` | `Container` + `ListView` | PASS | PASS | 781,567 B |
| `RowBox` | `Row` | PASS | PASS | 780,999 B |
| `ColumnBox` | `Column` | PASS | PASS | 781,365 B |
| `CardBox` | `Card` + `Padding` + `Column` | PASS | PASS | 781,698 B |
| `DividerBox` | `Container(height: 1.0)` | PASS | PASS | 781,519 B |
| `SpacerBox` | `SizedBox` | PASS | PASS | 781,361 B |
| `CodockText` | `Text` + `_isVisible ? ...` | PASS | PASS | 781,730 B |
| `CodockButton` | `ElevatedButton` | PASS | PASS | 782,320 B |
| `CodockInput` | `TextField` | PASS | PASS | 782,224 B |
| `CodockTextarea` | `TextField(maxLines: ...)` | PASS | PASS | 782,591 B |
| `CodockSwitch` | `SwitchListTile` | PASS | PASS | 782,436 B |
| `CodockSelect` | `DropdownButton` → `ElevatedButton` 순환 선택 | **FAIL** | **PASS** | 782,616 B |
| `CodockBadge` | `Container` (둥근 배지) | PASS | PASS | 782,081 B |
| `CodockAlert` | `Container` + `BoxDecoration` | PASS | PASS | 782,019 B |
| `CodockImage` | `ClipRRect` + `Image.network` | PASS | PASS | 781,859 B |
| `CodockStat` | `Card` + `Column` + `Text` | PASS | PASS | 782,202 B |
| `CodockProgress` | `Row` + `Expanded` flex 바 | PASS | PASS | 782,590 B |
| `FreeCanvas` | `SizedBox` + `Container` + `Stack` | PASS | PASS | 781,723 B |
| `FreeItem_text` | `Positioned` + 삼항 가시성 | PASS | PASS | 782,744 B |
| `FreeItem_button` | `Positioned` + `ElevatedButton` | PASS | PASS | 783,210 B |
| `Logic_counter` | `onClick` + `setState` | PASS | PASS | 783,348 B |
| `Logic_onStart_storage_toast` | `codock.ui.onStart(async ...)` | **FAIL** | **PASS** | 789,620 B |
| `Logic_interval_timer` | `setInterval` + `Timer.periodic` | PASS | PASS | 786,600 B |
| `Logic_dual_school` | `codock.onStart` + `codock.dual` | **FAIL** | **PASS** | 787,203 B |
| `Logic_clipboard` | `bodockCallSync('clipboard.write', ...)` | PASS | PASS | 783,700 B |
| `Logic_control_flow_math` | `for..of`, `if`, `Math.max` | PASS | PASS | 786,256 B |
| `Logic_void_init` | `void initApp();` | PASS | PASS | 786,754 B |
| `Logic_unsupported_popup` | `codock.onStart` + `neis.getMeals` | **FAIL** | **PASS** | 785,949 B |
| `Widget_IR` | `widgetUiJson` + `_CodockGeneratedWidget` | PASS | PASS | 788,036 B |

**최종 결과: 29 / 29 PASS (0 FAIL)**

## 4. 발견 결함 (`CDK-R6-xx`) 및 조치

| ID | 우선순위 | 위치 | 근거 / 증상 | 조치 및 반영 |
|---|---|---|---|---|
| **CDK-R6-01** | **P1** | `sdk/ir-core.ts` (`CodockSelect`) | `flutter_eval` 1.0.1에 `DropdownButton`·`DropdownMenuItem` 미브리지 → `CompileError: Could not find declaration "DropdownButton"` | 순환 선택 `ElevatedButton`으로 대체 (`_inputValues` 갱신 + `_handleChange` 호출). 반영 완료 |
| **CDK-R6-02** | **P1** | `sdk/flutter-logic-codegen.ts` | 최상위 `codock.onStart(...)` / `codock.ui.onStart(...)`를 인식하지 못해 `_onStart()` 내부에 그대로 중첩 출력 → `CompileError: Could not find declaration "codock"` | 최상위 호출 매칭 추가(`codock.onStart`, `codock.ui.onStart`)로 `startBlocks`에 직접 병합. 반영 완료 |
| **CDK-R6-03** | **P2** | `electron/main.ts` (`will-download`) | Sp11 관찰: 다운로드 취소/실패 시 `state !== 'completed'` 경고만 출력하고 잔여 파일 정리 없음 | `state !== 'completed'`일 때 `try/catch`로 `savePath` best-effort 삭제 추가. 반영 완료 |
| **CDK-R6-04** | **P3** | `src/panels/ExportModal.tsx` (`codock-export-results-box`) | Sp11 관찰: 긴 Windows 경로·컴파일 오류 메시지 출력 시 결과 박스 가로 넘침/잘림 우려 | 기존 `flexShrink: 0, minHeight: 84, maxHeight: 220, overflowY: 'auto'`에 `wordBreak: 'break-word'` 추가. 반영 완료 |

## 5. 비고
- `audit/codock_sp_ip_log_2026-12-24.md`는 현재 저장소에 존재하지 않아(`audit/` 내 `deep_audit_round5_2026-12-24.md`만 확인), 이전 Sp11 잔여 관찰 항목(다운로드 `.tmp`/미완료 정리, `ExportModal` 결과 박스 잘림)을 기준으로 점검·보완함.
- `~/Bodock` 저장소는 읽기 참고만 하고 수정하지 않음.
