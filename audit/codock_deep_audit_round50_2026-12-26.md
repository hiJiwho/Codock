# Codock Studio Deep Audit — Round 50 Milestone (2026-12-26)

- **기준 커밋**: `09b81a622fa51f1d8c60645e6f539c3c4e795cfa` (PR #191 / Round 49)
- **브랜치**: `feat/codock-round50-polish-900`
- **범위**: R49 신규 코드 10병렬 교차 심층 감사 + 2026-12-26 오전 사용자 전체 피드백용 릴리스 체크리스트(`docs/codock_user_review_guide_2026-12-26.md`) + `npm test` 900+ 돌파

---

## 1. 감사 결과 요약 (`CDK-R50-01` .. `CDK-R50-09`)

| ID | 영역 | 심각도 | 핵심 결함 / 개선 사항 | 수정 파일 |
| --- | --- | :---: | --- | --- |
| **CDK-R50-01** | QR 인코더 & SVG 렌더러 | Medium | `encodeP2pQrMatrix()`가 마스크를 `0`으로 고정하고 ISO/IEC 18004 페널티 규칙(N1~N4)을 미평가하던 문제 해결 → 8종 마스크(0..7) 전수 평가 후 최소 페널티 마스크 자동 선택; `renderP2pQrSvgPath()`의 음수·NaN·Infinity·초대형 `quietZone` 클램핑(`0..32`) 및 비정상 `matrix.size`/`modules.length`에 대한 `RangeError` 가드 추가 (XSS 주입 경로 0건 확인) | `sdk/p2p-qr-code.ts` |
| **CDK-R50-02** | `lazyWithRetry` 동시성 | High | `createReloadableLazy()`에 세대 카운터(`generation`)가 없어 `resetFailedLazyModules()` 이후 지연 실패한 이전 세대 프라미스가 `failedLazyResetters`를 재오염시키던 문제 수정; `retryDynamicImport()`에 `cacheKey` 기반 in-flight 프라미스 공유, 실패 캐시 상한(`MAX_FAILED_CHUNK_CACHE_ENTRIES = 64`), `clearDynamicImportFailureCache('')` 빈 문자열 오동작(`!== undefined`) 수정 | `src/utils/lazyWithRetry.ts` |
| **CDK-R50-03** | `PanelErrorBoundary` 복구·재시도 | High | `handleRetry()`가 재시도 한도 검사 전에 전역 `resetFailedLazyModules()`를 호출하고 빠른 연타 시 이중 증가하던 문제 수정(`retryInFlight` + 한도 선검사); 정상 상태에서도 `resetKey` 변경 시 과거 `retryCount` 초기화; 청크 오류 시 `handleFallbackAction()`에서 실패 lazy 모듈 정리; `InlineErrorAlert` 언마운트 시 이전 포커스 복원 | `src/components/PanelErrorBoundary.tsx` |
| **CDK-R50-04** | `McpPanel` P2P / Quick Tunnel UX | High | `취소`/`초기화`/`연결 해제` 직후 중단된 비동기 P2P 작업이 깨끗한 상태를 오류 토스트로 덮어쓰던 레이스 차단(`p2pOpGenRef`); Offer 수락·Answer 적용 성공 시 `p2pRemoteCode` 자동 초기화; `connected` 상태에서 원격 Offer 덮어쓰기 사전 차단; `연결 해제` 시 만료 코드/QR 정리 및 `closed` 안내 추가; QR `<svg>`에 `.mcp-p2p-qr-svg`·`shapeRendering="crispEdges"` 적용; 웹 모드 P2P 안내 링크 포커스 이동 및 `copyText()` 임시 `<textarea>` `finally` 정리 | `src/panels/McpPanel.tsx` |
| **CDK-R50-05** | Named Tunnel 마스킹 & 보안 | High | `redactNamedTunnelTokenInText()`에서 혼합 대소문자 단일/이중/삼중 퍼센트 인코딩(`%2b`/`%2F`/`%252B`/`%25252B`), 비예약 문자 인코딩(`%7E`), 대문자 폴딩, JSON 이스케이프 슬래시(`\/`), `\u00xx` 유니코드 이스케이프, 개행 분할 토큰 우회 차단; `McpPanel.tsx` `appendLogLine`에 레드액션 방어선 연동, `autoComplete="new-password"`, `badge-named-tunnel` 라이브 리전, 남은 한국어 오류 매핑 및 `입력 지우기` 포커스 복귀 적용 (실제 `cloudflared` 로그인/실행 코드 0건 유지) | `sdk/named-tunnel-config.ts`, `src/panels/McpPanel.tsx` |
| **CDK-R50-06** | P2P 프로토콜 & 전송 계층 | Medium | `P2pMcpTransport.seenNonces`를 `Map<string, number>`(`nonce -> expiresAt`)로 고도화해 상한 도달 시 만료된 항목을 먼저 정리하도록 개선; `canonicalizeP2pOrigin()`에서 ASCII punycode(`xn--`) IDN 호스트 차단; `sendRequest()` `JSON.stringify` 예외를 동기 throw 대신 Promise rejection으로 전환; 레이트리밋 생성자 옵션 유한 양수 검증; `scanJsonDuplicateOrTooDeep()`의 잘못된 키 디코드 시 `'invalid-json'` 반환 | `sdk/p2p-mcp-protocol.ts`, `sdk/p2p-mcp-transport.ts` |
| **CDK-R50-07** | BDM 매니페스트 보안 탐지 | High | `detectPrivilegedApis()`의 `nodeGlobalsRe` 오타(`(?:\?\.)?\.`)로 인해 `eval?.call`/`eval?.apply`/`Function?.bind`가 누락되던 결함 수정 및 대괄호 접근(`eval['call']`, `Function["apply"]`), `Reflect?.apply`/`Reflect['apply']` 우회 탐지 추가 | `sdk/bdm-manifest.ts` |
| **CDK-R50-08** | Blockly XML 복구 안내 | High | `MAX_BLOCKS_XML_BYTES`가 2 MiB임에도 복구 메시지에 `안전 한도(1 MB)`로 하드코딩되던 불일치를 동적 `2 MB`로 교정하고, 외부 동기화 실패 시 원본 `blocksXml` prop을 우선 보존 | `src/logic/BlocklyWorkspace.tsx` |
| **CDK-R50-09** | `ExportModal` · 반응형 CSS · 문서 | Medium | `ExportModal` `Store PR 명령어` 버튼에 `busy` 비활성화 정렬 및 `.modal-card` `onKeyDown`에 `isTopActiveModal(dialogRef)` 가드 추가; `studio.css` `.modal-card`에 200% 확대·가상 키보드 대응 `max-height: min(90dvh, calc(var(--vvh, 100dvh) - 24px))` 적용; `docs/mcp_connection_matrix.md` QR 용량·8종 마스크 명기; `docs/codock_user_review_guide_2026-12-26.md` 신규 작성(홈 다운로드 `v0.5.1` `.deb` 미배포 점검 메모 포함) | `src/panels/ExportModal.tsx`, `src/styles/studio.css`, `docs/mcp_connection_matrix.md`, `docs/codock_user_review_guide_2026-12-26.md` |

---

## 2. 불변 조건 및 검증 결과

- **픽스처 무결성 (SHA-256)**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (유지)
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (유지)
- **CDK-R37-03**: `src/utils/googleDriveSync.ts`의 전환 기간 `console.warn` 폴백(134·402행) 무변경 유지
- **신규 회귀 테스트**: `tests/codock-round50-deep-audit.test.mjs` (14건 추가, CRLF 안전 · 결정적, 전체 911/911 PASS)
- **사용자 리뷰 가이드**: `docs/codock_user_review_guide_2026-12-26.md`
