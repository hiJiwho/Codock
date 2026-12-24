# Codock 16차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `8a1000b` (PR #157 머지 직후)
- **브랜치**: `feat/codock-round16-audit`
- **범위**: 15차 관찰 항목 P3 5건 전수 재점검 및 안전 개선

## 1. P3 5건 점검 및 조치 내역

| ID | 대상 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R16-01` | `sdk/flutter-logic-codegen.ts` (`codock.ui.setBg/setImage/setStyle`) | P3 | **안전 보강 (진단 로그 개선)** | `flutter_eval` 1.0.1에서 임의 CSS/DOM 스타일 주입은 미지원이며 모든 위젯에 반응형 스타일 Map 3종을 추가하면 EVC 바이트코드가 불필요하게 비대해집니다. 기존 안전 축소(no-op) 전략을 유지하되, 대상 값(`_toText(valArg)`, `setStyle`은 `prop=value`)까지 `print(...)` 진단 로그로 출력하도록 보강했습니다. `tools/evc_compiler` 실컴파일 통과 확인(`783,823` B, 매직 `58 56 43 00`). |
| `CDK-R16-02` | `sdk/flutter-logic-codegen.ts` (레거시 2인자 `codock.sysApi.<method>(params)`) | P3 | **관찰 유지 (하위 호환)** | `tests/flutter-logic-codegen.test.mjs:215`가 `_bodockIpcCall('sysApi.$method'` 계약을 검증하고 있으므로 기존 2인자 호출의 접두사는 의도적으로 유지합니다. 신규 3인자 `codock.sysApi.call(sysModId, action, payload)`는 `_bodockSysApiDirectCall('<sysModId>.<action>', ...)`로 직접 라우팅됨을 회귀 테스트로 재확인했습니다. |
| `CDK-R16-03` | `electron/exporters/electronExporter.ts` (`writeKv`, `codock:nodeWriteFile`) | P3 | **수정 완료** | 독립 Electron 앱 템플릿에 `writeFileAtomic(targetPath, data)`(동일 디렉터리 임시 파일 기록 → `renameSync` 원자적 교체 → 실패 시 임시 파일 정리) 및 바이트 상한(`MAX_KV_BYTES = 1MB`, `MAX_NODE_FILE_BYTES = 5MB`)을 추가했습니다. 기존 `safePath(p)` 및 `requireMainSender(event)` 가드는 그대로 유지됩니다. |
| `CDK-R16-04` | `docs/CODOCK_API_REFERENCE.md` (원시 JS `fetch()` 미변환) | P3 | **문서 보강 완료** | 3개 타깃(`electron-app`, `.web.BDM`, `.flutter.BDM`) 호환성을 위해 원시 JS `fetch()` 대신 `codock.net.fetchJson` / `codock.net.fetchText` 또는 `codock.dual` 패턴을 사용하도록 권장 안내를 추가했습니다. 아울러 `setBg`/`setImage`/`setStyle`의 `.flutter.BDM` `print(...)` no-op 동작을 명시했습니다. |
| `CDK-R16-05` | `electron/exporters/flutterBdmExporter.ts` (인라인 바이너리 에셋 미번들) | P3 | **경고·문서 보강 완료** | 기존 경고 문구를 유지하면서 제외된 에셋명 목록(최대 5개, 제어문자 제거 및 40자 절단)과 `외부 HTTPS URL을 사용해 주세요.` 안내를 추가했습니다. `docs/CODOCK_API_REFERENCE.md` 4절에도 제한 사항을 명시했습니다. |

## 2. 검증 결과

### 2.1 정적 타입체크 및 전체 테스트
- `npm run typecheck`: **pass**
- `npm test`: **605 / 605 pass** (`116 suites`, `0 fail`, `0 skipped`, `49.6s`)
  - 신규 회귀 테스트: [codock-round16-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round16-audit.test.mjs) (5개 테스트)

### 2.2 EVC 실컴파일 매트릭스 (`tools/evc_compiler`)
- 케이스: `codock.ui.setBg`/`setImage`/`setStyle` 진단 로그 + 레거시 2인자 `codock.sysApi.ping` + 3인자 `codock.sysApi.call('neis', 'getMeal', ...)`
- 결과: **1 / 1 pass** (`783,823` B, 매직 `58 56 43 00` = `XVC\0`)
- 1~16차 누적 EVC 실컴파일: **83 / 83 pass**

### 2.3 공개 픽스처 무결성 (재생성 없음)
- `tests/fixtures/bridge-e2e-app.flutter.BDM`: SHA-256 `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (유지)
- `tests/fixtures/smoke-app.flutter.BDM`: SHA-256 `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (유지)
