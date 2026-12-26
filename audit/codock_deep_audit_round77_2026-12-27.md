# Codock Studio Round 77 Deep Audit & Hardening Report (2026-12-27) — SHA-256 서로게이트 일관성 · UTF-8 바이트 상한 · 경계 입력 보강 (`CDK-R77-01..08`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@d22cf32dc2337929d5f2174e9c8c576bd1d00d41` (PR #220, Round 76, **`1,572/1,572 PASS` · 172 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round77-deep-audit-parity-bytes` → PR #221
- **Test Baseline → Result**: `1,572 / 1,572` PASS (172 suites) → **`1,602` PASS** (`+30` 신규 — `tests/codock-round77-deep-audit.test.mjs`) — **1,595 테스트 돌파**
- **Inputs**: `evidence/codock_r76_preaudit_2026-12-27.md` (R76-CAND-01..06은 R76에서 모두 처리 완료 — 잔여는 운영 항목 `R75-CAND-07`뿐) · 슬롯2 심층 정적 감사(`sdk/` · `electron/` · `src/` 재검토 + `dist-electron` 경계 입력 퍼징)

---

## 1. Round 77 결과 요약 (`CDK-R77-01..08`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R77-01` | P2 (경계 — R76 회귀) | `sha256HexAsync`의 WebCrypto 경로가 `TextEncoder`로 UTF-8 인코딩하는데, `TextEncoder`는 고립 서로게이트(lone surrogate: `\ud800`, `\udc00` 등)를 U+FFFD(`EF BF BD`)로 바꾸는 반면 동기 순수 JS `utf8Encode`는 3바이트 WTF-8로 인코딩한다. 그래서 같은 문자열이 동기 `sha256Hex`와 비동기 `sha256HexAsync`에서 **서로 다른 다이제스트**가 나온다(“동기와 바이트 단위 동일” 계약 위반). 실측(Node 22): `'a\ud800b'` 동기 `45e334b6…` vs 비동기 `05087813…`, 1,048,576자+`\ud800`도 불일치. | `sdk/tunnel-project-sync.ts`: `hasLoneSurrogate(text)` 추가(짝 맞는 서로게이트 쌍은 건너뛰고 미짝 서로게이트만 검출). `utf8EncodeForSubtle(text)`가 고립 서로게이트가 있으면 `TextEncoder` 없이 순수 JS `utf8Encode(text)`로 인코딩하고, 그 외에는 기존 네이티브 `TextEncoder` 경로를 그대로 쓴다. WebCrypto 다이제스트 자체는 계속 비동기 — 출력은 동기 `sha256Hex`·서버 ETag와 항상 동일. 정상 문자열(이모지 짝 포함)은 네이티브 경로 성능 그대로. |
| `CDK-R77-02` | P3 (경계 — R76-06 잔여) | `sdk/local-project-library.ts`의 `createLocalProjectCopy(project, options)`가 `...(options.existingNames ?? [])` / `...(options.existingIds ?? [])`로 펼쳐서 **비배열**(숫자·문자열·객체)이 오면 `TypeError: … is not iterable`로 사본 만들기가 죽는다. 같은 모듈에서 R76-06으로 `buildCopyName`·`buildLocalCopyProjectId`를 이미 `Array.isArray`로 감쌌지만 호출자 진입점인 이 함수의 스프레드는 빠져 있었다. `options`가 `null`이면 `options.now` 접근에서도 터진다. 실측 퍼징으로 확인. | `createLocalProjectCopy`: `...(Array.isArray(options?.existingNames) ? options.existingNames : [])`, `...(Array.isArray(options?.existingIds) ? options.existingIds : [])`, `options?.now`, `options?.slotSeed`로 정규화. 정상 배열·기본값·기존 오류 메시지(`사본으로 만들…`)는 동일. |
| `CDK-R77-03` | P2 (용량 경계) | `pruneLocalProjectLibraryBySize`가 `serializeLocalProjectLibrary(list).length > limit`로 **UTF-16 코드 단위 수**를 `LOCAL_PROJECT_LIBRARY_MAX_BYTES`(3 MiB)·호출부 안내문 “사본이 너무 커서(3MB 한도)”와 비교한다. 한글 위주 프로젝트는 UTF-8이 코드 단위의 최대 3배, 이모지는 2배이므로 실제 저장 바이트가 3MB(또는 localStorage 5MB 할당)를 크게 넘겨도 잘리지 않아 저장이 `QuotaExceededError`로 실패한다. 실측: 이름 `한글 사본`·`'나'.repeat(400)` 사본의 직렬화 길이는 UTF-16 470자(한도 300 초과)이자 UTF-8 1,278바이트(한도의 4배 이상). ASCII만 있는 예제(한도 300)로는 구 코드도 잘랐지만, UTF-16 길이가 한도 이하이고 UTF-8만 한도를 넘는 사본(예: 직렬화 270자·UTF-8 700B)은 구 코드가 보존해 버렸다. | `measureUtf8Bytes(text)` 추가: 네이티브 `TextEncoder().encode(text).byteLength` 우선, 미지원·예외 시 코드 포인트 수동 카운트(서로게이트 쌍 4바이트·3바이트·2바이트·1바이트) 폴백. `pruneLocalProjectLibraryBySize` 루프를 `measureUtf8Bytes(serializeLocalProjectLibrary(list)) > limit`로 변경. ASCII 동작(한도 포함 경계)은 그대로. |
| `CDK-R77-04` | P3 (경계) | `sdk/asset-utils.ts` `synthesizeWavDataUri(notes)`가 `notes` 배열 항목이 객체가 아니면(`[null]`, `[undefined]`, 문자열 등) `n.durationSec` 접근에서 `TypeError: Cannot read properties of null (reading 'durationSec')`로 죽는다. `notes` 자체가 비배열인 경우는 이미 `[]`로 막지만 항목 검증은 없었다. 실측 퍼징으로 확인. | `safeNotes`를 `Array.isArray(notes) ? … : []` 뒤 `.filter((n): n is { freq: number; durationSec: number; gain?: number } => Boolean(n) && typeof n === 'object' && !Array.isArray(n))`로 평범한 객체만 남김. 유효 항목 출력은 동일하며 `[null]`은 빈 노트(`[]`)와 같은 WAV가 된다. |
| `CDK-R77-05` | P3 (경계) | `sdk/asset-utils.ts`의 에셋 목록 헬퍼들이 `assets: CodockAsset[] = []` 기본값에만 의존한다. 기본값은 `undefined`에만 적용되므로 `getAssetUsageSummary(null)` → `Cannot read properties of null (reading 'reduce')`, `resolveAssetSrc('asset:x', null)` → `… (reading 'find')`, 목록에 `null` 항목이 섞이면 `a.sizeBytes` 접근에서 터진다. `validateAssetFile`의 `existingAssets`에도 같은 문제. 실측 퍼징으로 확인. | `normalizeAssetList(assets: unknown): CodockAsset[]` 추가(비배열 → `[]`, `Boolean(a) && typeof a === 'object'` 항목만 유지). `getAssetUsageSummary`(`count: list.length`), `resolveAssetSrc`(asset 조회용 `assetList`, `src`도 `typeof src !== 'string'` 가드), `validateAssetFile`(existingAssets 합산)에 적용. `inlineAssetDataUris`는 이미 `!assets`·`asset?.dataUri` 가드가 있었다. 정상 배열·기존 보안 차단 결과는 불변. |
| `CDK-R77-06` | P3 (경계) | `sdk/codock-sdk-extension.ts`의 `buildSdkAiContextSummary(extensions)`·`extractSdkExportMetadata(extensions)`가 `for (const ext of sliced) { const m = ext.manifest; … }` / `ext.manifest.id`로 비객체 항목(`null`·`{}`·`manifest: null`)에서 `TypeError: Cannot read properties of null (reading 'manifest')`로 죽는다. 프로젝트 JSON·저장 상태의 `sdkExtensions`가 손상됐을 때 AI 프롬프트 요약·BDM 내보내기 메타 생성이 중단된다. 비배열 입력도 `extensions.slice`에서 터질 수 있다. 실측 퍼징으로 확인. | 두 함수 모두 `if (!Array.isArray(extensions) || extensions.length === 0) return '' / []`. 요약 루프는 `const m = ext && typeof ext === 'object' ? ext.manifest : null; if (!m \|\| typeof m !== 'object') continue;`. 내보내기 메타는 `.filter(ext => Boolean(ext) && typeof ext === 'object' && Boolean(ext.manifest) && typeof ext.manifest === 'object')` 후 `.map`. 정상 확장 목록 출력은 동일. |
| `CDK-R77-07` | P3 (경계 — 검증기 계약) | `sdk/p2p-mcp-protocol.ts` `scanJsonDuplicateOrTooDeep(jsonText, maxDepth)`가 문자열이 아닌 입력(`null`·`undefined`·객체)에서 `jsonText.length` 접근 `TypeError`를 던진다(“JSON 스캐너” 계약은 `invalid-json` 반환). 또 `maxDepth`에 `NaN`/`0`/음수/`Infinity`가 오면 `stack.length >= maxDepth`가 항상 거짓이 되어 **깊이 상한이 조용히 해제**된다(`-Infinity`·`NaN`). | 함수 첫 줄에 `if (typeof jsonText !== 'string') return 'invalid-json';`, 이어서 `safeMaxDepth` 정규화(유한수 ≥1 → `Math.floor`, 아니면 `P2P_MAX_JSON_DEPTH`) 후 모든 깊이 비교를 `safeMaxDepth`로 교체. 정상 `maxDepth`·중복 키(유니코드 이스케이프 포함)·`invalid-json` 분류는 그대로. |
| `CDK-R77-08` | 테스트·문서 | `1,595+` 테스트 돌파 · 감사 보고서 · 리뷰 가이드 | `tests/codock-round77-deep-audit.test.mjs` 신규 **30개** → **1,602 tests · 173 suites**. `audit/codock_deep_audit_round77_2026-12-27.md` 신규, `docs/codock_user_review_guide_2026-12-26.md` `## ⑮ Round 77` 절 추가. |

### R77에서 다루지 않은 운영 항목

- `R75-CAND-07`: `Deploy Codock Web (Firebase Hosting)` 워크플로우 skipped 지속 — R66~R77 웹 변경이 실사이트 구빌드에 미반영. `.github/workflows/*`는 슬롯2 안전선(무수정) → 배포 트리거/수동 배포는 사용자 결정.
- `R76-CAND-01..06`은 R76(PR #220)에서 이미 전부 처리됨 — 잔여 후보 없음.

---

## 2. 검증 (로컬 + CI)

- `npx tsc --noEmit && npx tsc -p tsconfig.electron.json --noEmit`: PASS
- `npm run build:electron`: PASS
- `node --test tests/*.test.mjs` (Node v22.15.0): **PASS · 0 fail** — 신규 `tests/codock-round77-deep-audit.test.mjs` 30개 포함(기존 1,572개 회귀 없음, 세부 수치는 `evidence/codock_slot2_gemini_r77_2026-12-27/SUMMARY.md`)
- R77 회귀 없음 — 기존 테스트 중 계약 변경에 따른 정규식 갱신은 불필요했음(추가만 포함)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #221 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r77_2026-12-27/SUMMARY.md`

### 경계 실측 (수정 전 → 후)

| 입력 | 수정 전 | 수정 후 |
| --- | --- | --- |
| `sha256HexAsync('a\ud800b', 0)` | 동기 `45e334b6…` ≠ 비동기 `05087813…` | 동기와 동일 |
| `sha256HexAsync('a'.repeat(1_048_576) + '\ud800')` | 동기 `d25787c6…` ≠ 비동기 `004fb27f…` | 동기와 동일 (WebCrypto 1회 호출 유지) |
| `createLocalProjectCopy(p, { existingNames: 5 })` | `TypeError: (options.existingNames ?? []) is not iterable` | 정상 사본 생성 (`… (사본)`) |
| 한글 사본 (`한글 사본` + `'나'.repeat(400)`), `pruneLocalProjectLibraryBySize(list, 300)` | UTF-16 470자·UTF-8 1,278B → 둘 다 300 초과라 잘리지만, UTF-16≤300<UTF-8 사본은 구 코드가 보존 | UTF-8 바이트 기준으로 잘림 (UTF-16 길이·UTF-8 바이트가 한도 이하일 때만 보존) |
| `synthesizeWavDataUri([null])` | `TypeError: … reading 'durationSec'` | 빈 노트 WAV 반환 |
| `getAssetUsageSummary(null)` | `TypeError: … reading 'reduce'` | 0건 요약 반환 |
| `resolveAssetSrc('asset:x', null)` | `TypeError: … reading 'find'` | 원본 `'asset:x'` 반환 |
| `buildSdkAiContextSummary([null])` | `TypeError: … reading 'manifest'` | 마커만 있는 빈 요약 |
| `extractSdkExportMetadata([null])` | `TypeError: … reading 'manifest'` | `[]` |
| `scanJsonDuplicateOrTooDeep(null)` | `TypeError: … reading 'length'` | `'invalid-json'` |
| `scanJsonDuplicateOrTooDeep(deep, NaN)` | `'ok'` (깊이 상한 해제) | `'too-deep'` |

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` 134·402행 `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변 (`bridge-e2e-app.flutter.BDM` `82293af8…3597`, `smoke-app.flutter.BDM` `afeb5ee3…fbfb8`)
- `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS(macOS·Linux·Windows) 유지
- 추가 라인 새 빈 `catch` 0건 · lookbehind 0건 · 수정한 SDK 모듈은 계속 순수 모듈(Node/DOM import 없음; `TextEncoder`·전역 `crypto`만 선택 사용)
- 터널 세션 토큰은 메모리 전용(`tunnelTokenRef`) 유지, 저장소 접근 라인과 무관

## 4. 변경 파일

- 수정: `sdk/tunnel-project-sync.ts`, `sdk/local-project-library.ts`, `sdk/asset-utils.ts`, `sdk/codock-sdk-extension.ts`, `sdk/p2p-mcp-protocol.ts`, `docs/codock_user_review_guide_2026-12-26.md`
- 신규: `tests/codock-round77-deep-audit.test.mjs`, `audit/codock_deep_audit_round77_2026-12-27.md`
- 증거(작업공간): `evidence/codock_slot2_gemini_r77_2026-12-27/`
