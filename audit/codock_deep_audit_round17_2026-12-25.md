# Codock 17차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `cdeab7f` (PR #158 머지 직후)
- **브랜치**: `feat/codock-round17-audit`
- **범위**: 웹 번들·에셋·프로젝트 복원 파이프라인 (`sdk/web-bdm-browser.ts`, `electron/exporters/webBdmExporter.ts`, `sdk/asset-utils.ts`, `sdk/project-resilience.ts`, `sdk/ts-transpiler-browser.ts`, `sdk/conversion-rules.ts`, `src/panels/ExportModal.tsx`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R17-01` | `sdk/project-resilience.ts` (`migrateAndSanitizeProject`) | **P2** | **수정 완료** | `npmDependencies` 병합 시 금지 키(`__proto__`, `constructor`, `prototype`)를 제외하고 `repairedFields`에 기록하도록 보강했습니다. 또한 `...raw` 스프레드 이후 비문자열 `customHtml`/`customCss`(숫자/객체 등)가 결과 프로젝트에 잔존하던 버그를 수정하여 삭제 및 `repairedFields` 기록으로 일관화했습니다. |
| `CDK-R17-02` | `sdk/asset-utils.ts` (`inferAssetMimeType`) | **P2** | **수정 완료** | `image/svg+xml; charset=utf-8`, `audio/wav; codecs=1` 등 파라미터가 붙은 MIME 문자열을 그대로 비교해 업로드가 거부되던 문제를 `;` 앞의 기본 MIME만 추출하도록 수정했습니다. |
| `CDK-R17-03` | `sdk/asset-utils.ts` (`estimateDataUriBytes`) | **P2** | **수정 완료** | base64 페이로드에 공백/줄바꿈이 포함된 경우 용량을 과대 산정하고 후행 패딩(`=`/`==`)을 놓치던 문제를 공백 제거 후 계산하도록 수정했습니다. |
| `CDK-R17-04` | `sdk/asset-utils.ts` (`isSafeAssetDataUri`, `resolveAssetSrc`, `inlineAssetDataUris`) | **P2** | **수정 완료** | 손상·외부 프로젝트 JSON의 `asset.dataUri`에 `javascript:` 또는 `data:text/html` 등 비미디어 URI가 들어 있어도 HTML `src`/`href` 및 CSS `url(...)`에 그대로 인라인되던 결함을 수정했습니다. 안전한 `image/*`·`audio/*` `data:` URI(제어문자 제외)만 허용합니다. |
| `CDK-R17-05` | `src/panels/ExportModal.tsx` (`buildLocalWindowsPs1`, `buildLocalPosixSh`) | **P2** | **수정 완료** | `project.meta.name`을 생성 스크립트 `# ...` 주석 줄에 그대로 보간해 개행(`\r`/`\n`)으로 주석 탈출·명령 주입이 가능했던 문제를 `sanitizeBuildScriptComment`(`\r`/`\n`/`\0` 제거)로 차단했습니다. |

## 2. 점검 후 이상 없음(관찰 유지) 항목
- `sdk/web-bdm-browser.ts` & `electron/exporters/webBdmExporter.ts`: `MAX_BROWSER_BUNDLE_BYTES` 제한, `abort` 체크, `DUAL_RUNTIME_REQUIRED` 검사, `store-pr` 원자적 교체(백업/롤백) 및 경로 포함 검증 정상 유지.
- `sdk/ts-transpiler-browser.ts`: LRU 캐시(`MAX_TRANSPILE_CACHE_ENTRIES = 16`), 외부 워커 실패 시 `typescript` 동적 폴백, 동적 임포트 실패 시 프로미스 초기화 정상 유지.
- `sdk/conversion-rules.ts`: 웹↔Flutter 경계 차단 및 `.flutter.BDM` 가용성 상태 판별 정상 유지.

## 3. 검증 결과
- `npm run typecheck`: **pass**
- `npm test`: **611 / 611 pass** (`117 suites`, `0 fail`, `0 skipped`, `50.9s`)
  - 신규 회귀 테스트: [codock-round17-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round17-audit.test.mjs) (6개 테스트)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
