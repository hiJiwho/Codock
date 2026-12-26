# Codock Round 53 Polish & R52 Cross-Audit Report (2026-12-26)

- **기준 커밋**: `main` `66b739c58bdd379172480255567bbc91f8bb990d` (PR #194 Round 52, 941/941 PASS)
- **작업 브랜치**: `feat/codock-round53-polish-950`
- **감사 방식**: 8개 병렬 서브에이전트 기반 R52 신규 변경 교차 감사 + 리뷰 가이드 헤더/수치 최신화 + 회귀 테스트 950+ 돌파

## 발견 및 조치 항목 (`CDK-R53-01` .. `CDK-R53-07`)

| ID | 대상 파일 | 핵심 결함 / 경계 이슈 | 조치 내역 |
| --- | --- | --- | --- |
| **CDK-R53-01** | `sdk/named-tunnel-config.ts` | (1) 미종결 `&#` 시퀀스 반복 시 `text.indexOf(';', i + 2)`가 EOF까지 스캔해 **O(N²) DoS** 유발(1MB `'&#'` 2.18초). (2) `isIgnorableGapCode`가 `U+034F`(CGJ)·`U+061C`(ALM)·`U+180E`·Bidi 제어(`U+202A..202E`, `U+2066..2069`)·보이지 않는 수학 연산자(`U+2061..2064`)·필러(`U+3164`, `U+FFA0`) 토큰 분할 우회를 누락. | (1) 최대 10자 상한 forward 스캔으로 교체해 엄격한 O(N) 복구. (2) `isIgnorableGapCode`에 누락된 불가시/포맷/Bidi 코드포인트 확장(정상 토큰 문자 `A-Za-z0-9._~+/=-` 오탐 0 유지). |
| **CDK-R53-02** | `sdk/bdm-manifest.ts` | R52에서 확장한 `nodeGlobalsRe` 간접 `eval` 정규식이 중첩 `\s*` + 비한정 `[^()]+`로 **O(n⁴) ReDoS**(409B `"(eval as " + " ".repeat(400)` 3초+, 1MB 타임아웃) 및 `constructor` 브래킷 분기 O(n²) 백트래킹 유발. | `alt[2]`의 중첩 공백/비한정 그룹을 상호 배타적·상한형 패턴으로 재구성하고 `(eval as any)!("1")` 탐지 보강, `alt[7]`을 `(?:\?\.\s*)?\[`로 고정, 구조분해 분기 `[^}]{0,256}` 상한 적용. 정상 식별자(`evaluate`, `myEval`, `evalSafe`) 오탐 0 유지. |
| **CDK-R53-03** | `sdk/p2p-mcp-transport.ts` | (1) `opGen`이 단조 증가하므로 `createOffer`/`acceptOfferAndCreateAnswer` `catch`의 `this.opGen < gen`이 항상 `false`(데드 코드)이고 `acceptAnswer` `catch`는 가드 부재 → 취소된 구 세션 reject가 신규 세션을 teardown/`failed`로 덮어씀. (2) `handleChannelMessage`가 `await requestHandler` 전 `dc`/`opGen`을 캡처하지 않아 `reset()` 재연결 시 세션 1 응답이 세션 2 채널로 유출 가능. (3) `now()`/`maxClockSkewMs`/`iceGatherTimeoutMs`/`sendRequest` `timeoutMs`의 `NaN`·비유한·소수 정규화 불균형 및 `reset()`/`close()` 시 레이트 윈도우 미초기화. | (1) `createOffer`/`acceptOfferAndCreateAnswer`/`acceptAnswer` `catch`를 `this.opGen !== activeGen \|\| this.pc !== pc`로 통일. (2) `handleChannelMessage` 응답 전송 전 `this.dc === activeDc && this.opGen === activeGen` 검증. (3) `getSafeNowMs()`/`getSafeClockSkewMs()` 헬퍼 도입, `iceGatherTimeoutMs`·`timeoutMs` 정수 클램프, `close()`/`reset()` 시 `inboundMsgTimestamps`/`invalidMsgTimestamps` 초기화. |
| **CDK-R53-04** | `src/utils/lazyWithRetry.ts` | (1) 단일 키 `clearDynamicImportFailureCache(key)` 반복 시 `keyCacheGenerations` 맵 크기 상한 부재. (2) 시계가 뒤로 이동(`nowFn() < cached.failedAt`)하면 `cooldownMs === 0`에서도 쿨다운이 발동. | (1) `MAX_KEY_CACHE_GENERATIONS = 256` 상한 도달 시 `importCacheGeneration += 1` + `keyCacheGenerations.clear()`로 안전하게 상한 유지. (2) 쿨다운 판정에 `cooldownMs > 0 &&` 가드 추가. |
| **CDK-R53-05** | `sdk/p2p-qr-code.ts`, `src/components/PanelErrorBoundary.tsx` | (1) `matrix.modules instanceof Uint8Array`가 크로스 렐름(vm/iframe) `Uint8Array`를 거부. (2) `PanelErrorBoundary` `handleRetry`의 `setState` bailout 시 `retryInFlight` 해제 콜백 부재, `handleFallbackAction`의 `retryInFlight` 초기화 및 `componentDidUpdate` `resetFailedLazyModules()` 예외 보호 보강 필요. | (1) `ArrayBuffer.isView(...) && Object.prototype.toString.call(...) === '[object Uint8Array]'` 허용 추가(타 TypedArray는 계속 `RangeError` 거부). (2) `setState` 완료 콜백으로 `this.retryInFlight = false` 보장, `handleFallbackAction` 초기화 및 `resetFailedLazyModules()` `try/catch` 보강. |
| **CDK-R53-06** | `src/panels/McpPanel.tsx`, `src/panels/ExportModal.tsx` | (1) `handlePasteRemoteP2pCode`가 `await navigator.clipboard.readText()` 이후 `p2pOpGenRef`/`p2pBusyRef`를 재확인하지 않아 Offer/Reset 도중 지연된 클립보드 읽기가 상태를 덮어쓸 수 있음. (2) R52에서 `storePrBlockedReason` 중복 제거 시 `codock-export-store-pr-blocked-msg`에 `role="alert"` 누락, `codock-export-store-pr-cmd-btn`에 `aria-busy={busy}` 누락. | (1) `await` 전 `opGen = p2pOpGenRef.current` 캡처 후 완료/실패 시 `opGen !== p2pOpGenRef.current \|\| p2pBusyRef.current` 가드 추가. (2) `codock-export-store-pr-blocked-msg`에 `role="alert"`, `codock-export-store-pr-cmd-btn`에 `aria-busy={busy}` 추가. |
| **CDK-R53-07** | `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52-deep-audit.test.mjs` | 리뷰 가이드 헤더 및 시나리오 ⑦ 릴리스 메모에 구 커밋(`5f9243be`), PR(`#193`), 테스트 수(`927`), 구 브랜치(`feat/codock-round52-pre-review-audit`) 잔존. | 본문 7대 시나리오는 보존하고 헤더·릴리스 메모 기준 표기만 최신 `main`(`66b739c5`, PR #194, 941 tests) 및 Round 53(`feat/codock-round53-polish-950`, 950+ tests)로 최소 갱신, R52 문서 회귀 정규식 동기화. |

## 불변 조건 확인
- `src/utils/googleDriveSync.ts` **134·402행** `CDK-R37-03` `console.warn` 폴백(state 미에코 시 허용) 원형 유지 (strict 전환 없음).
- 공개 픽스처 2종 SHA-256 불변 확인:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM` = `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM` = `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 영역(`apps/bodock_tools/`, `~/Bodock`, `firebase*.json`, `deploy-web.yml`, 아이콘/로고, 라이브 태그/릴리스) 변경 0건.
