# Codock 33차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `3145963` (PR #174 머지 직후)
- **브랜치**: `feat/codock-round33-audit`
- **범위**: Flutter BDM 익스포터·내보내기 안전 유틸·프리뷰 패널 (`electron/exporters/flutterBdmExporter.ts`, `electron/exporters/exportSafety.ts`, `src/panels/PreviewPane.tsx`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R33-01` | `electron/exporters/flutterBdmExporter.ts` (`findBuiltinEvcCompilerDir`, `findFlutterExecutable`) | **P2** | **수정 완료** | `resourcesPath`, `flutterRoot`, `PATH` 항목에 NUL 문자(`\0`)가 포함된 경우 `path.join`/FS 조회 전에 건너뛰도록 가드했습니다. |
| `CDK-R33-02` | `electron/exporters/flutterBdmExporter.ts` (`exportFlutterBdm`) | **P2** | **수정 완료** | 컴파일된 `module.evc`가 디렉터리이거나 0바이트 빈 파일인 경우 `EISDIR` 또는 빈 아카이브로 진행되던 문제를 `safeIsFile` 및 `evcBytes.length === 0` 검증(`EVC_MISSING`)으로 차단했습니다. |
| `CDK-R33-03` | `electron/exporters/exportSafety.ts` (`resolveCollisionSafePath`) | **P2** | **수정 완료** | `dir`이 비문자열, 공백, 또는 `\0` 포함 문자열일 경우 `UNSAFE_PATH` 오류로 명시적으로 거부합니다. |
| `CDK-R33-04` | `src/panels/PreviewPane.tsx` (`onMsg`, `codock-log-clear`) | P3 | **수정 완료** | `postMessage` 로그 수신부에서 `Symbol` 또는 예외를 던지는 `toString()` 페이로드에 의해 크래시하지 않도록 `safeText` 헬퍼를 도입하고, 로그 지우기 버튼 클릭 시 `autoScrollLogsRef.current = true`로 초기화했습니다. |

## 2. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **709 / 709 pass** (`133 suites`, `0 fail`, `0 skipped`, `57.4s`)
  - 신규 회귀 테스트: [codock-round33-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round33-audit.test.mjs) (5개 테스트, `dist-electron` 모듈 실동작 검증 및 CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
