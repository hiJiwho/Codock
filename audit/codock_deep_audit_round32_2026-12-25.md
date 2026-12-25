# Codock 32차 심층 감사 보고서 (2026-12-25)

- **기준 `main` 해시**: `534d223` (PR #173 머지 직후)
- **브랜치**: `feat/codock-round32-audit`
- **범위**: 매니페스트·에셋·웹 번들·Google Drive OAuth·TS 트랜스파일러 캐시 (`sdk/bdm-manifest.ts`, `sdk/asset-utils.ts`, `sdk/web-bdm-browser.ts`, `src/utils/googleDriveSync.ts`, `sdk/ts-transpiler-browser.ts`)

## 1. 발굴 결함 및 조치 내역

| ID | 파일 | 심각도 | 조치 | 상세 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R32-01` | `sdk/bdm-manifest.ts` (`isCodockSelfModule`, `validateBdmManifest`, `validateForStorePr`) | **P2** | **수정 완료** | 비문자열 `id`/`name`/`version`/`entry`/`url`/`minKernelVersion`/`category`와 비객체(`null`/원시값/배열) `widget` 및 `widgets[i]` 입력 시 `TypeError` 크래시 또는 암묵적 형변환을 일으키던 결함을 타입·객체 가드로 차단했습니다. |
| `CDK-R32-02` | `sdk/asset-utils.ts` (`isSafeAssetDataUri`) | **P2** | **수정 완료** | 비-base64 `data:` URI 페이로드 내 `"`, `'`, `)` 문자를 거부하여 `inlineAssetDataUris` 치환 시 HTML 속성 또는 CSS `url(...)` 브레이크아웃이 발생하지 않도록 차단했습니다. |
| `CDK-R32-03` | `sdk/web-bdm-browser.ts` (`buildBrowserWebBdmPackage`) | **P2** | **수정 완료** | `options.maxBundleBytes`가 `0`, 음수, `NaN`, `Infinity` 등으로 전달되면 크기 한도 검사가 무력화되거나 항상 실패하던 문제를 양의 유한수 검증(`MAX_BROWSER_BUNDLE_BYTES` 폴백)으로 수정했습니다. |
| `CDK-R32-04` | `src/utils/googleDriveSync.ts` (`isGoogleAuthExpired`, `startGoogleOAuthLogin`) | **P2** | **수정 완료** | `skewMs`가 `NaN`/`Infinity`일 때 만료 검사가 항상 `false`가 되던 문제를 `DEFAULT_EXPIRY_SKEW_MS` 폴백으로 수정하고, OAuth `postMessage`의 `accessToken`/`email` 후보를 문자열 타입만 허용하도록 강화했습니다. |
| `CDK-R32-05` | `sdk/ts-transpiler-browser.ts` (`transpileCodockTsAsync`) | P3 | **수정 완료** | 외부 트랜스파일러 교체·해제(`registerExternalTsTranspiler`) 이후 지연 완료된 이전 요청이 초기화된 `transpileCache`를 다시 오염시키지 않도록 `transpilerGeneration` 세대 검증을 추가했습니다. |

## 2. 검증 결과
- `npm run typecheck`: **pass**
- `npm run build:electron`: **pass** (`npm test` 포함)
- `npm test`: **704 / 704 pass** (`132 suites`, `0 fail`, `0 skipped`, `57.0s`)
  - 신규 회귀 테스트: [codock-round32-audit.test.mjs](file:///home/antigravity/hiJiwho/Codock/tests/codock-round32-audit.test.mjs) (6개 테스트, 실제 런타임 검증 및 CRLF 정규화 포함)
- 공개 픽스처 2종 (재생성 없음, SHA-256 동일 유지):
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
