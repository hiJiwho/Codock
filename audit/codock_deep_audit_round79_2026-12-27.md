# Codock Studio Round 79 — 공식 SDK 규격 확정 · Web/Flutter 스튜디오 분리 · 라이브러리 즉석 블록화 (`CDK-R79-01..08`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@09258d32219503d191a227e570a4f0d33396be96` (PR #222, Round 78, **`1,636/1,636 PASS` · 174 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round79-sdk-studio` → PR (Round 79)
- **Test Baseline → Result**: `1,636 / 1,636` PASS (174 suites) → **`1,676` PASS** (`+40` 신규 — `tests/codock-round79-sdk-studio.test.mjs`, **182 suites**) — **1,660+ 테스트 돌파**
- **Inputs**: 2026-12-27 08:58~09:17 KST 사용자 확정 제품 스펙 — ① 공식 SDK 규격 확정 문서 + 코독 SDK 샘플, ② `sdks.codock.753210.xyz/registry.json` PR 제출 스키마(공식 `bodock-sdk` · `microbit` · `spike-prime` · `arduino` 로드맵), ③ Web/Flutter 스튜디오 분리 + 공통/전용 블록 규칙, ④ 에디터 레이아웃(classic 3분할 ↔ figma 자유 캔버스), ⑤ 라이브러리 즉석 블록화(오프라인 npm/pub.dev 카탈로그), ⑥ 「코독 호환 SDK 만드는 방법」 가이드

---

## 1. Round 79 결과 요약 (`CDK-R79-01..08`)

| ID | 영역 | 핵심 구현 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R79-01` | 스튜디오 모드/레이아웃 모델 (`sdk/studio-mode.ts`) | Web(React/TypeScript/npm) ↔ Flutter(Flutter/Dart/pub.dev) 스튜디오 모드와 classic(3분할) ↔ figma(자유 캔버스·레이어 트리·우측 인스펙터·프로토타입 토글) 레이아웃을 순수 모델로 정의한다. | `STUDIO_MODES`·`EDITOR_LAYOUT_MODES`·`STUDIO_MODE_DESCRIPTORS`·`EDITOR_LAYOUT_DESCRIPTORS`·`normalizeStudioMode`(별칭 `dart/pub/react/npm` 허용·미지 값 → `web`)·`normalizeEditorLayout`(`canvas/free/split/3-pane` 별칭)·`toggleStudioMode`·`toggleEditorLayout`·`getStudioTargetPlatform`·`getStudioLanguage`·`getStudioPackageManager`·`describeStudioState`·`parseStudioPreferences`/`serializeStudioPreferences`(localStorage 키 `codock.studio.preferences.v1`, 손상 JSON/비객체는 필드별 기본값 폴백). 순수 모듈(Node/DOM import 0). |
| `CDK-R79-02` | 블록 플랫폼 분류·필터링 (`sdk/studio-mode.ts` + `BlocklyWorkspace.tsx`) | 블록 정의의 `platform: "common" \| "web" \| "flutter"`(또는 `platforms[]`)를 해석해 Web 전용 블록은 Flutter 스튜디오에서, Flutter 전용 블록은 Web 스튜디오에서 **숨긴다.** 공통 블록은 양쪽 모두에 보인다. | `resolveBlockPlatform`(`common/all/both` → common, `web/react/npm` → web, `flutter/dart/pub` → flutter, `platforms[]` 조합 해석, 생략/미지 값 → common)·`isBlockAvailableInStudio`·`filterBlocksForStudio`·`hiddenBlocksForStudio`·`countStudioBlocks`·`filterManifestForStudio`(원본 불변 사본)·`filterExtensionsForStudio`(mode 미지정 시 레거시 그대로, 상대 스튜디오 전용 확장은 목록에서 제외, null/비배열 내성). `src/logic/BlocklyWorkspace.tsx`에 선택 prop `studioMode?: StudioMode`를 추가하고 `sdkExtensions = useMemo(() => filterExtensionsForStudio(installedSdkExtensions, studioMode))`로 툴박스(`getCodockToolbox`)·`syncDynamicSdkExtensions`·`inject toolbox`가 모두 필터된 목록을 쓰게 했다. R70/R71의 `ws.updateToolbox(getCodockToolbox(projectKind, sdkExtensions))`·`[projectKind, sdkExtensions, compIdSignature]` 소스 계약 문자열은 그대로 유지(기존 테스트 0건 수정). |
| `CDK-R79-03` | 공통 블록 자동 변환 렌더러 + 플랫폼 일관성 검증 (`sdk/studio-mode.ts`) | 공통 블록의 코드를 스튜디오 모드에 따라 eval 없이 TS ↔ Dart로 자동 변환한다. | `renderBlockCodeForStudio(block, mode, argValues?)`: Web → `codeTemplate`(문자열은 `JSON.stringify` + `<`/`>`/U+2028·2029/제어·BiDi 이스케이프, 숫자는 유한 리터럴 아니면 `0`, 불리언 `true/false`, `value`/`statement` 원문), Flutter → `dartCodeTemplate`(없으면 `irHint.dartEquivalent` 폴백; 문자열은 작은따옴표 Dart 리터럴로 `\`, `'`, `$`, 개행 이스케이프, `${{ARG}}`처럼 `$` 뒤면 보간 본문으로만 이스케이프). 미선언 플레이스홀더는 `ok:false` + `unknownArgs`, 템플릿 없음/비객체 블록은 예외 없이 `ok:false`. `validateBlockPlatformConsistency(block)`이 `WEB_BLOCK_MISSING_WEB_TEMPLATE` · `WEB_BLOCK_HAS_DART_TEMPLATE` · `FLUTTER_BLOCK_MISSING_DART_TEMPLATE` · `FLUTTER_BLOCK_HAS_WEB_TEMPLATE` · `COMMON_BLOCK_MISSING_WEB_TEMPLATE` · `COMMON_BLOCK_MISSING_DART_TEMPLATE` · `INVALID_BLOCK`을 판정(레거시 무선언 블록은 `declared:false`·통과). |
| `CDK-R79-04` | 매니페스트 검증기 확장 (`sdk/codock-sdk-extension.ts`) | `codock-sdk.json` schema v1에 `platform` · `dartCodeTemplate`을 추가하고 플랫폼↔템플릿 조합을 검증한다. | `CodockSdkBlockPlatform = 'common' \| 'web' \| 'flutter'` · `CodockSdkBlockDef.platform?` · `CodockSdkBlockDef.dartCodeTemplate?` 타입 추가. `validateCodockSdkManifest`가 ① `platform` 허용값 검사 ② `dartCodeTemplate` 전용 검증(`validateDartCodeTemplate`: ≤512자, 제어문자 거부, 선언된 인자만 참조, 따옴표로 감싼 플레이스홀더 금지, `import` 문 · `dart:`/`package:` URI · `dart:io`/`ffi`/`mirrors`/`isolate`/`html`/`js`/`cli` 접근 · `eval(` · `Function(` · `window.`/`document.`/`process.` · `<script` · `javascript:` · `__proto__`/`constructor`/`prototype` · 백틱 차단) ③ 명시 `platform`별 조합 검사(web은 Dart 템플릿 금지, flutter는 Dart 템플릿 필수 + `codeTemplate` 금지, common은 `codeTemplate` + Dart 템플릿 필수). `platform`을 생략한 기존 매니페스트(`examples/bodock-sdk/codock-sdk.json` 포함)는 그대로 유효하며 sanitize 출력에 `platform`이 없을 때 키가 생기지 않는다. |
| `CDK-R79-05` | 공식 규격 문서 + 작동 샘플 (`docs/CODOCK_SDK_SPEC.md`, `samples/codock-sdk-sample/`) | 「코독 호환 SDK 만드는 방법」을 포함한 공식 SDK 규격 확정 문서와 최소 동작 샘플을 추가했다. | `docs/CODOCK_SDK_SPEC.md` (9개 절): 매니페스트·블록 정의·템플릿 문법·**공통 블록 vs 전용 블록(Web-only / Flutter-only) 규칙**·**출력물/익스포터 추가 규칙**(`exportTarget`, 새 익스포터 6단계, 타깃별 호환표)·**디바이스/프로토콜 확장**(`bridgeProtocol`, `device.*` 권한, 공식 하드웨어 로드맵)·**`sdks.codock.753210.xyz/registry.json` PR 제출 스키마**(인덱스+엔트리 18필드, 공식 시드 `bodock-sdk`·`microbit`·`spike-prime`·`arduino`, PR 절차 7단계)·**「코독 호환 SDK 만드는 방법」 가이드**(최소 저장소 구조, 5단계 제작, 즉석 블록화, 스튜디오 모드/레이아웃 API)·보안 체크리스트. `samples/codock-sdk-sample/`: `codock-sdk.json`(공통 1 + Web 전용 1) · `registry-entry.json`(제출 스키마 예시) · `README.md`. `docs/codock_sdk_guide.md`에 Round 79 절 추가(Round 69 URL 매핑 절 유지). |
| `CDK-R79-06` | 스토어 레지스트리 모델 (`sdk/sdk-registry.ts`) | `sdks.codock.753210.xyz/registry.json` PR 제출 스키마를 순수 모델로 구현했다. | `CODOCK_SDK_REGISTRY_URL` · `CODOCK_SDK_REGISTRY_SCHEMA_VERSION = 1` · `OFFICIAL_SDK_REGISTRY_SEEDS`(bodock-sdk `available` / microbit·spike-prime·arduino `roadmap`, 모두 `official:true`, `platforms:['web','flutter']`) · `parseGitHubRepoUrl`(https·`github.com`·2세그먼트만, 자격증명/포트/쿼리/해시/`.`·`..` 거부) · `buildSdkManifestRawUrl`(ref 검증, 잘못된 ref는 `HEAD` 폴백) · `validateSdkRegistryEntry`(id/name/version/description/repoUrl/ref/manifestUrl 일치/homepage/category/status/official/platforms/exportTargets/blockCount/iconColor/tags/submittedBy/submittedAt) · `validateSdkRegistryIndex`(schemaVersion·updatedAt·최대 200·id 중복·repoUrl 중복) · `buildSdkRegistryEntryFromManifest`(블록 플랫폼에서 `platforms` 유도) · `filterSdkRegistryEntries`(스튜디오/공식/로드맵/검색어). |
| `CDK-R79-07` | 라이브러리 즉석 블록화 (`sdk/library-blockify.ts`) | npm/React · pub.dev/Flutter 라이브러리를 검색·입력해 **즉석 블록 정의(JSON) + 대응 코드 스니펫**을 만든다(순수 함수, 오프라인 카탈로그 내장). | `LIBRARY_CATALOG` 13종(Web 7: react-router-dom·date-fns·axios·lodash-es·@tanstack/react-query·clsx·idb-keyval / Flutter 6: http·shared_preferences×2·intl·go_router·url_launcher) · `LIBRARY_COMMON_PAIRS` 3종(`format-date`·`http-get-text`·`kv-get-string` → Web+Flutter 라이브러리를 하나의 **공통 블록**으로) · `listLibraryCatalog` · `searchLibraryCatalog`(모드 필터·토큰 AND·limit) · `parseLibraryQuery`(`npm:`/`pub.dev:`/`pub:`/`flutter:`/npmjs·pub.dev URL) · `normalizePackageName`(스코프 패키지·버전 접미사 제거, `..`/역슬래시/공백/`__proto__`/`constructor` 거부) · `blockifyCatalogItem`(전용 블록 + 매니페스트 + 스니펫, sdkId 예약어/과길이 거부) · `buildCommonPairBlockify`(공통 블록 + TS/Dart 스니펫 2종) · `blockifyCustomSpec`(미등록 `npm:<pkg>`/`pub.dev:<pkg>` → 일반 호출 블록) · `blockifyFromQuery`(정확한 카탈로그 id → 공통 쌍 → 패키지 지정 → 자유 검색 → 후보/오류) · `formatBlockJson`. 결정론적(`Date.now`/`Math.random`/`fetch` 0)이며 모든 생성 매니페스트가 `validateCodockSdkManifest`를 통과한다. |
| `CDK-R79-08` | 스튜디오 UI 기반 + 테스트·문서 | 스튜디오 모드/레이아웃 전환 바, 즉석 블록화 패널, 감사 보고서, 리뷰 가이드를 추가했다. | `src/panels/StudioModeBar.tsx`(Web/Flutter `aria-pressed` 토글, 클래식/Figma 토글, Figma에서만 프로토타입 ON/OFF, 「라이브러리 → 블록」 버튼) · `src/panels/LibraryBlockifyPanel.tsx`(검색/입력, 카탈로그·공통 쌍 빠른 선택, 후보 선택, 블록 JSON·매니페스트 JSON·스니펫 복사, `useModalA11y`+`useBackdropDismiss`, 입력 필드 `id`/`name` 부여) · `src/App.tsx`(studioPrefs 상태 + localStorage 영속, `studio-shell--layout-*`·`data-studio-mode`·`data-editor-layout`·`data-prototype-preview` 속성, 두 `BlocklyWorkspace`에 `studioMode` 전달, 커맨드 팔레트 3개 명령 추가) · `src/styles/studio.css`(바·칩·Figma 프로토타입 강조·패널 스타일 + `<=960px` 모바일 폴백). `tests/codock-round79-sdk-studio.test.mjs` 신규 **40개** → **`1,676 tests · 182 suites`**. `audit/codock_deep_audit_round79_2026-12-27.md` 신규, `docs/codock_user_review_guide_2026-12-26.md` `## ⑰ Round 79` 절 추가. 기존 테스트 수정 없음(추가만). |

### Round 79 설계 판단 기록

- **레거시 매니페스트 호환**: `platform`을 생략한 기존 블록은 `common`으로 해석하되, 새 규칙을 강제하지 않는다(기존 `bodock-sdk` 샘플·회귀 테스트 0건 수정).
- **Dart 템플릿의 `${{ARG}}` 보간**: JS 템플릿과 달리 Dart는 문자열 보간(`$name`)이 언어 기능이므로 `$` 바로 뒤 플레이스홀더만 본문 이스케이프(따옴표 없이)로 삽입한다. `'{{ARG}}'`처럼 따옴표로 감싼 플레이스홀더는 두 언어 모두 금지한다.
- **즉석 블록화 결과의 적용 경로**: 생성된 매니페스트를 프로젝트 `sdkExtensions`에 직접 주입하지 않는다. `sanitizeInstalledSdkExtensions`가 GitHub URL만 허용하므로 로컬 블록화 확장의 영속화(`source: 'local-blockify'` 스키마)는 2단계로 남기고, 1단계에서는 JSON/스니펫 복사로 `codock-sdk.json`에 붙여 쓰게 했다.
- **Dart 코드젠 연동 범위**: 렌더러(`renderBlockCodeForStudio`)와 매니페스트 검증까지 1단계에 포함했고, Blockly의 `javascriptGenerator`(TS 코드 생성)에 Dart 생성기를 추가하는 작업은 2단계다. 현재 Flutter 스튜디오는 전용 블록 필터링이 즉시 동작한다.
- **스토어 저장소**: `hiJiwho/Codock-sdk-store`의 실제 PR/배포는 슬롯 3(18차) 소관이며, 이번 라운드는 그 PR 검증기가 사용할 스키마·공식 시드·샘플 엔트리를 확정한 것이다.

### R79에서 다루지 않은 운영 항목 (변동 없음)

- `R75-CAND-07`: `Deploy Codock Web (Firebase Hosting)` 워크플로우 skipped 지속 — 실사이트 구빌드. `.github/workflows/*`는 안전선(무수정) → 배포 트리거는 사용자 결정.
- 보독 `deploy-web.yml` 정리, `bodock-sdk` 공개 리포 생성, 스토어 registry 동기화, `jiwhosboardest` 라이브 배포, Codock `v0.5.1` vs `0.9.8` 태그 — 사용자 결정 대기.

---

## 2. 검증 (로컬 + CI)

- `tsc --noEmit`(웹) · `tsc -p tsconfig.electron.json --noEmit`: PASS
- `tsc -p tsconfig.electron.json` (`npm run build:electron`): PASS
- `node --test tests/*.test.mjs` (Node v22.15.0): **PASS · 0 fail** — **1,676 tests · 182 suites** (신규 `tests/codock-round79-sdk-studio.test.mjs` 40개 포함, 기존 1,636개 회귀 없음 — `evidence/codock_slot1_gemini_r79_2026-12-27/SUMMARY.md`)
- `node scripts/run-vite-build.mjs`(Vite 웹 번들): 로컬 샌드박스는 메모리 상한으로 Vite 단계 불가(OOM SIGABRT) → CI `Typecheck & Web BDM` 잡이 검증
- PR CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot1_gemini_r79_2026-12-27/SUMMARY.md`

### 실측 스모크 (수정 후)

| 시나리오 | 결과 |
| --- | --- |
| `validateCodockSdkManifest(samples/codock-sdk-sample/codock-sdk.json)` | `{ valid: true, errors: [] }` — 공통 1(`platform:'common'`, `codeTemplate`+`dartCodeTemplate`) + Web 전용 1(`platform:'web'`) |
| `filterBlocksForStudio(sample.blocks, 'web')` | 2개 (`..._show_toast`, `..._web_copy_text`) |
| `filterBlocksForStudio(sample.blocks, 'flutter')` | 1개 (`..._show_toast`) — Web 전용 블록 숨김 |
| `renderBlockCodeForStudio(common, 'web')` | `codock.toast("안녕하세요, 코독 SDK!", "info");\n` |
| `renderBlockCodeForStudio(common, 'flutter')` | `codock.toast('안녕하세요, 코독 SDK!', 'info');\n` |
| `renderBlockCodeForStudio(webOnly, 'flutter')` | `{ ok: false }` (Dart 템플릿 없음) |
| `blockifyFromQuery('common:format-date')` | `ext_common_format_date_format_date` · `platform:'common'` · TS 스니펫 + Dart 스니펫 2종 |
| `blockifyFromQuery('npm:axios')` | `ext_axios_get_text` · `platform:'web'` · `import axios from 'axios'; (await axios.get("https://example.com")).data` |
| `blockifyFromQuery('pub.dev:http')` | `ext_http_get_text` · `platform:'flutter'` · `(await http.get(Uri.parse('https://example.com'))).body` |
| `blockifyFromQuery('pub.dev:shared_preferences')` | 후보 2개(`get_string`, `set_string`) 안내 |
| `blockifyFromQuery('npm:my-cool-lib')` | 사용자 지정 블록 `ext_my_cool_lib_my_cool_lib` (매니페스트 검증 통과) |
| `validateSdkRegistryIndex(OFFICIAL_SDK_REGISTRY_SEEDS + updatedAt)` | 오류 0건 — `bodock-sdk` available, `microbit`·`spike-prime`·`arduino` roadmap |
| `validateSdkRegistryEntry(samples/codock-sdk-sample/registry-entry.json)` | 오류 0건 (`manifestUrl` = `https://raw.githubusercontent.com/hiJiwho/codock-sdk-sample/HEAD/codock-sdk.json`) |
| 카탈로그 13종 전수 `blockifyCatalogItem` → `validateCodockSdkManifest` | 13/13 PASS, 전부 `validateBlockPlatformConsistency` PASS |
| `validateCodockSdkManifest(examples/bodock-sdk/codock-sdk.json)` (레거시 회귀) | `{ valid: true }` · `platform` 키 미생성 |

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` 134·402행 `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변 (`bridge-e2e-app.flutter.BDM` `82293af8…3597`, `smoke-app.flutter.BDM` `afeb5ee3…fbfb8`)
- `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS(macOS·Linux·Windows) 유지, `package.json` 버전 `0.9.8` 불변
- 추가 라인 새 빈 `catch` 0건(신규 파일 전수 검사) · lookbehind 0건 · 새 SDK 모듈(`studio-mode`·`library-blockify`·`sdk-registry`)은 순수 모듈(Node/DOM import 없음, `Date.now`/`Math.random`/`fetch` 0)
- 기존 테스트 수정 0건(추가만) — R70-06c / R71-02b 소스 계약 문자열 유지
- 터널 세션 토큰은 메모리 전용(`tunnelTokenRef`) 유지, 저장소 접근 라인과 무관

## 4. 변경 파일

- 신규: `sdk/studio-mode.ts`, `sdk/library-blockify.ts`, `sdk/sdk-registry.ts`, `src/panels/StudioModeBar.tsx`, `src/panels/LibraryBlockifyPanel.tsx`, `docs/CODOCK_SDK_SPEC.md`, `samples/codock-sdk-sample/codock-sdk.json`, `samples/codock-sdk-sample/registry-entry.json`, `samples/codock-sdk-sample/README.md`, `tests/codock-round79-sdk-studio.test.mjs`, `audit/codock_deep_audit_round79_2026-12-27.md`
- 수정: `sdk/codock-sdk-extension.ts`, `src/logic/BlocklyWorkspace.tsx`, `src/App.tsx`, `src/styles/studio.css`, `docs/codock_sdk_guide.md`, `docs/codock_user_review_guide_2026-12-26.md`
- 증거(작업공간): `evidence/codock_slot1_gemini_r79_2026-12-27/`
