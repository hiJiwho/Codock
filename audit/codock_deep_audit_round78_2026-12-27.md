# Codock Studio Round 78 Deep Fuzz Audit & Hardening Report (2026-12-27) — 고립 서로게이트 URIError · 비배열/문자열 경계 · 타임스탬프 범위 (`CDK-R78-01..08`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@23ee1ff3daf85659f3c505c25734efd0fdd72d5d` (PR #221, Round 77, **`1,602/1,602 PASS` · 173 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round78-fuzz-audit` → PR #222
- **Test Baseline → Result**: `1,602 / 1,602` PASS (173 suites) → **`1,636` PASS** (`+34` 신규 — `tests/codock-round78-deep-audit.test.mjs`) — **1,625 테스트 돌파**
- **Inputs**: R77 잔여 후보 0건 · 슬롯2 심층 퍼징 감사(`sdk/` · `src/utils/` · `electron/` 전 export를 Node 22에서 null/undefined/비배열/NaN/Infinity/1e20/고립 서로게이트/비정상 객체로 호출하는 자동 프로브 + 검증기 심층 변이 퍼징) → 재현된 7개 결함 수정
- **보강 확인(결함 아님)**: `validateCodockSdkManifest`·`validateTunnelProjectPayload`·`validateBdmManifest`·`validateForStorePr`·`migrateAndSanitizeProject`·`sanitizeInstalledSdkExtensions`·`parseLocalProjectLibrary`·`parseP2pJsonRpcMessage`는 필드별 심층 변이(중첩 3~4단계 × null/undefined/0/-1/NaN/Infinity/1e20/빈 문자열/고립 서로게이트/불리언/빈 배열/`[null]`/객체)에서 **크래시 0건** — R70~R77 강화가 유지됨을 실측 확인

---

## 1. Round 78 결과 요약 (`CDK-R78-01..08`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R78-01` | P2 (경계 — 고립 서로게이트) | `sdk/named-tunnel-config.ts` `redactNamedTunnelTokenInText(text, token)`는 `token.length >= 8`이면 `addEncodedVariants(raw)`에서 `encodeURIComponent(raw)`를 호출한다. `encodeURIComponent`는 짝 없는 UTF-16 서로게이트(`\ud800`/`\udc00`)에서 **`URIError: URI malformed`**를 던지므로, 붙여넣은 토큰에 잘린 이모지가 들어가면 로그 마스킹 자체가 죽는다. `src/panels/McpPanel.tsx`는 Named Tunnel 토큰 입력 필드의 **검증 전 원문**(`namedToken` state, `onChange`가 그대로 저장)을 8자 이상이면 매 로그 줄(`appendLogLine`)·오류 문구(`redactActiveTokens`)마다 이 함수에 넘긴다 — 실측(Node 22): `redactNamedTunnelTokenInText('log line', 'abcdefgh\ud800')` → `URIError: URI malformed`. | `safeEncodeUriComponent` 헬퍼(try/catch → 실패 시 `null`)를 추가하고 1·2·3중 퍼센트 인코딩 변형 생성을 모두 이 헬퍼로 통과시킨다. 인코딩 불가 토큰은 **원문 리터럴 변형만** 등록해 그대로 마스킹하고 예외 없이 반환한다. 정상 토큰(이모지 짝 포함)의 리터럴·퍼센트 인코딩 변형 마스킹은 불변. |
| `CDK-R78-02` | P2 (보안 — URL 호스트 주입 + 고립 서로게이트) | `sdk/bdm-manifest.ts` `resolveBodockWebModuleUrl(id, tier)`가 (1) `system` tier에서 `id`를 검증 없이 호스트 라벨로 보간한다 — 실측: `resolveBodockWebModuleUrl('evil.example:8080/x@y', 'system')` → `https://evil.example:8080/x@y.sys.mod.bodock.753210.xyz`, `'foo/../bar'` → `https://foo/../bar.sys.mod.bodock.753210.xyz`(임의 호스트/경로/포트). (2) 그 외 tier는 `encodeURIComponent(cleanId)`가 고립 서로게이트에서 `URIError: URI malformed`(실측: `resolveBodockWebModuleUrl('my-app\ud800', 'third')`). | `toWellFormedUriText(text)` 추가 — 짝 맞는 서로게이트 쌍은 보존, 고립 서로게이트는 U+FFFD로 치환해 `encodeURIComponent`가 절대 던지지 않게 한다. `system` tier는 `SYSTEM_MODULE_HOST_LABEL_RE`(단일 DNS 라벨 `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)를 통과할 때만 `https://<label>.sys.mod.bodock.753210.xyz`를 만들고, 아니면 정규 `https://fast.bodock.753210.xyz/?module=<encoded>`로 폴백한다. 정상 id(`sys-webview`, `auth`, `meal-notifier`, `class.basic.timer`, `class-timer`, `community-board`) 출력 불변. 비문자열 `id`도 크래시 없이 빈 id로 처리. |
| `CDK-R78-03` | P3 (경계 — R77-05 잔여) | `sdk/asset-utils.ts` `inlineAssetDataUris(html, assets)`의 가드는 `if (!html \|\| !assets \|\| assets.length === 0) return html;`뿐이라 **비배열**(숫자·문자열·평범한 객체·`{length:1}`)에서 `for (const asset of assets)`가 `TypeError: assets is not iterable`로 죽는다. R77-05에서 `getAssetUsageSummary`·`resolveAssetSrc`·`validateAssetFile`은 `normalizeAssetList`로 막았지만 `inlineAssetDataUris`는 빠져 있었다(주석에 "이미 가드가 있었다"고 오판). 실측: `inlineAssetDataUris('<div></div>', 5)` → `TypeError: assets is not iterable`. | 함수 첫머리에 `const list = normalizeAssetList(assets);`를 적용하고 `if (typeof html !== 'string' \|\| !html \|\| list.length === 0) return html;`, 두 `for…of` 루프를 `list`로 교체. `null` 항목·유효 에셋 인라인(`asset:<id>`, 파일명, CSS `url(...)`)은 기존 그대로. |
| `CDK-R78-04` | P3 (경계 — NaN/Infinity/0 계열: 범위 밖 유한 시간값) | `new Date(ms).toISOString()`는 **유한하지만 Date 범위(±8.64e15ms)를 벗어난 수**에서 `RangeError: Invalid time value`를 던진다. (1) `sdk/local-project-library.ts` `createLocalProjectCopy(project, { now: 1e20 })` → `savedAt` 계산에서 `RangeError`(실측: `1e20`·`-1e20`·`8.7e15` 모두). (2) `src/utils/autosaveHelper.ts` `writeLocalDraftThrottled(storage, project, tracker, { now: 1e20 })`의 빠른 경로(백업 간격 미경과)에서 `const savedAt = new Date(now).toISOString()`가 같은 `RangeError`(실측: `tracker.lastBackupAt = 1e20` 또는 `now − 1000`, `now = 1e20` → `RangeError`). 두 곳 모두 `Number.isFinite`만 검사해 `1e20`을 통과시켰다. | 두 파일에 `MAX_DATE_MS = 8_640_000_000_000_000`와 범위 검사를 추가 — `Number.isFinite` 그리고 `Math.abs(now) <= MAX_DATE_MS`일 때만 사용하고 아니면 `Date.now()`로 폴백한다(`local-project-library.ts`는 `safeTimestampMs(raw)` 헬퍼). 유효한 `now`(예: `1700000000000`)는 종전과 바이트 단위로 같은 `savedAt`·`slotId`를 만든다. |
| `CDK-R78-05` | P3 (경계 — 검증기 계약) | `sdk/ir-core.ts` `isValidCraftUiJson(uiJson)`은 이름 그대로 **검증기**인데 `if (!uiJson \|\| !uiJson.trim())`이 비문자열 truthy 값에서 `TypeError: uiJson.trim is not a function`을 던진다. 같은 모듈 `findDuplicateCompIds(uiJson)`도 이를 그대로 전파한다. 실측: `isValidCraftUiJson({})`, `isValidCraftUiJson(123)`, `findDuplicateCompIds({})`, `findDuplicateCompIds(123)` 모두 TypeError. `buildBrowserWebBdmPackage`·`electron/exporters/webBdmExporter.ts`는 프로젝트 JSON의 `uiJson`을 그대로 넘기므로 손상된 프로젝트에서 내보내기 전처리가 중단된다. | `if (typeof uiJson !== 'string' \|\| !uiJson.trim()) return false;`와 `if (typeof uiJson !== 'string' \|\| !isValidCraftUiJson(uiJson)) return [];`로 교체. 정상 Craft.js JSON 판정·중복 `compId` 검출 결과는 불변. |
| `CDK-R78-06` | P3 (경계 — 비배열 입력) | `sdk/local-project-library.ts`의 목록 함수 4종이 `entries`를 배열이라고 가정한다 — 실측: `pruneLocalProjectLibraryBySize(null)` → `TypeError: Cannot read properties of null (reading 'slice')`, `serializeLocalProjectLibrary({})` → `TypeError: entries.slice is not a function`, `upsertLocalProjectEntry(null, entry)` / `removeLocalProjectEntry(null, 'a')` → `TypeError: … reading 'filter'`. R76-06/R77-02에서 이름·ID·사본 생성 진입점은 비배열을 견디게 했지만 목록 연산은 남아 있었다. | `serializeLocalProjectLibrary`·`pruneLocalProjectLibraryBySize`는 비배열을 `[]`로 정규화(`Array.isArray(entries) ? entries.slice(...) : []`), `upsertLocalProjectEntry`는 비배열 목록과 `null` 항목을 걸러내고 `entry`가 객체가 아니면 목록만 정규화해 반환, `removeLocalProjectEntry`는 비배열이면 `[]`. 정상 배열의 정렬·병합·삭제·UTF-8 바이트 상한(CDK-R77-03)은 불변. |
| `CDK-R78-07` | P3 (경계 — 문자열 헬퍼 null/비문자열) | `sdk/asset-utils.ts`의 공개 문자열 헬퍼들이 비문자열에서 `TypeError`를 던진다 — 실측: `inferAssetMimeType('a.png', null)` → `… reading 'trim'`, `inferAssetMimeType(null)` → `… reading 'trim'`, `encodeSvgDataUri(null)` → `… reading 'trim'`, `estimateDataUriBytes(null)` → `… reading 'indexOf'`, `foldAsciiLower(null)` → `… reading 'replace'`. `validateAssetFile(opts)`는 `opts`가 `null`/비객체면 `opts.name` 접근에서 `TypeError`(업로드 IPC 페이로드가 비면 검증 결과 `{ok:false}` 대신 예외). | 각 헬퍼에 `typeof === 'string'` 가드(`inferAssetMimeType`는 `fileName`·`providedMime` 모두, `encodeSvgDataUri`는 `String(svg ?? '')`, `estimateDataUriBytes`는 비문자열 → `0`, `foldAsciiLower`는 비문자열 → `''`), `validateAssetFile`은 `!opts \|\| typeof opts !== 'object'`이면 `{ ok: false, error: '에셋 파일 정보가 올바르지 않습니다.' }`. 정상 입력의 MIME 추론·SVG data URI·바이트 추정·대문자→소문자 폴딩·검증 결과는 불변. |
| `CDK-R78-08` | 테스트·문서 | `1,625+` 테스트 돌파 · 감사 보고서 · 리뷰 가이드 | `tests/codock-round78-deep-audit.test.mjs` 신규 **34개** → **1,636 tests · 174 suites**. `audit/codock_deep_audit_round78_2026-12-27.md` 신규, `docs/codock_user_review_guide_2026-12-26.md` `## ⑯ Round 78` 절 추가. 기존 테스트 수정 없음(추가만). |

### R78에서 다루지 않은 운영 항목 (변동 없음)

- `R75-CAND-07`: `Deploy Codock Web (Firebase Hosting)` 워크플로우 skipped 지속 — R66~R78 웹 변경이 실사이트 구빌드에 미반영. `.github/workflows/*`는 슬롯2 안전선(무수정) → 배포 트리거/수동 배포는 사용자 결정.
- 보독 `deploy-web.yml` 정리, `bodock-sdk` 공개 리포, 스토어 registry 동기화, `jiwhosboardest` 라이브 배포, Codock `v0.5.1` vs `0.9.8` 태그 — 사용자 결정 대기.

---

## 2. 검증 (로컬 + CI)

- `npx tsc --noEmit && npx tsc -p tsconfig.electron.json --noEmit`: PASS
- `npm run build:electron`: PASS
- `node --test tests/*.test.mjs` (Node v22.15.0): **PASS · 0 fail** — 신규 `tests/codock-round78-deep-audit.test.mjs` 34개 포함(기존 1,602개 회귀 없음, 세부 수치는 `evidence/codock_slot2_gemini_r78_2026-12-27/SUMMARY.md`)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #222 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r78_2026-12-27/SUMMARY.md`

### 경계 실측 (수정 전 → 후)

| 입력 | 수정 전 | 수정 후 |
| --- | --- | --- |
| `redactNamedTunnelTokenInText('log line', 'abcdefgh\ud800')` | `URIError: URI malformed` | `'log line'` (예외 없음, 리터럴 변형 마스킹 유지) |
| `redactNamedTunnelTokenInText('error: cdk_abcd\ud800efgh1234 leaked', token)` | `URIError` | `'error: [REDACTED_TUNNEL_TOKEN] leaked'` |
| `resolveBodockWebModuleUrl('my-app\ud800', 'third')` | `URIError: URI malformed` | `https://fast.bodock.753210.xyz/?module=my-app%EF%BF%BD` |
| `resolveBodockWebModuleUrl('evil.example:8080/x@y', 'system')` | `https://evil.example:8080/x@y.sys.mod.bodock.753210.xyz` | `https://fast.bodock.753210.xyz/?module=evil.example%3A8080%2Fx%40y` |
| `resolveBodockWebModuleUrl('foo/../bar', 'system')` | `https://foo/../bar.sys.mod.bodock.753210.xyz` | `https://fast.bodock.753210.xyz/?module=foo%2F..%2Fbar` |
| `inlineAssetDataUris('<div></div>', 5)` / `{}` / `{length:1}` | `TypeError: assets is not iterable` | `'<div></div>'` |
| `createLocalProjectCopy(p, { now: 1e20 })` / `-1e20` / `8.7e15` | `RangeError: Invalid time value` | 정상 사본 생성, 유효한 ISO `savedAt` |
| `writeLocalDraftThrottled(storage, p, { lastBackupAt: now-1000 }, { now: 1e20 })` | `RangeError: Invalid time value` | `{ ok: true, backedUp: false, savedAt: <유효 ISO> }` |
| `isValidCraftUiJson({})` / `123` | `TypeError: uiJson.trim is not a function` | `false` |
| `findDuplicateCompIds({})` / `123` | `TypeError` | `[]` |
| `pruneLocalProjectLibraryBySize(null)` / `serializeLocalProjectLibrary({})` | `TypeError: … reading 'slice'` | `[]` / `'[]'` |
| `upsertLocalProjectEntry(null, entry)` / `removeLocalProjectEntry(null, 'a')` | `TypeError: … reading 'filter'` | `[entry]` / `[]` |
| `inferAssetMimeType('a.png', null)` / `inferAssetMimeType(null)` | `TypeError: … reading 'trim'` | `'image/png'` / `''` |
| `encodeSvgDataUri(null)` | `TypeError: … reading 'trim'` | `'data:image/svg+xml;base64,'` |
| `estimateDataUriBytes(null)` | `TypeError: … reading 'indexOf'` | `0` |
| `foldAsciiLower(null)` | `TypeError: … reading 'replace'` | `''` |
| `validateAssetFile(null)` | `TypeError: … reading 'name'` | `{ ok: false, error: '에셋 파일 정보가 올바르지 않습니다.' }` |

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` 134·402행 `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변 (`bridge-e2e-app.flutter.BDM` `82293af8…3597`, `smoke-app.flutter.BDM` `afeb5ee3…fbfb8`)
- `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS(macOS·Linux·Windows) 유지
- 추가 라인 새 빈 `catch` 0건 · lookbehind 0건 · 수정한 SDK 모듈은 계속 순수 모듈(Node/DOM import 없음)
- 터널 세션 토큰은 메모리 전용(`tunnelTokenRef`) 유지, 저장소 접근 라인과 무관

## 4. 변경 파일

- 수정: `sdk/named-tunnel-config.ts`, `sdk/bdm-manifest.ts`, `sdk/asset-utils.ts`, `sdk/local-project-library.ts`, `sdk/ir-core.ts`, `src/utils/autosaveHelper.ts`, `docs/codock_user_review_guide_2026-12-26.md`
- 신규: `tests/codock-round78-deep-audit.test.mjs`, `audit/codock_deep_audit_round78_2026-12-27.md`
- 증거(작업공간): `evidence/codock_slot2_gemini_r78_2026-12-27/`
