# Codock Studio Deep Audit — Round 49 (2026-12-26)

- **기준 커밋**: `c3f6e6f11ef68548129741f497d5366d428a9563` (PR #190 / Round 48)
- **브랜치**: `feat/codock-round49-p2p-ux-polish`
- **범위**: R48 신규 구현 교차 감사 + 스튜디오 UX 폴리시 + 실기 22차(3대 Ip+Hv2+Hv3, 881/881 PASS·probe fail 0) 관찰 4건 통합 반영

---

## 1. 감사 결과 요약 (`CDK-R49-01` .. `CDK-R49-14`)

| ID | 영역 | 심각도 | 핵심 결함 / 개선 사항 | 수정 파일 |
| --- | --- | :---: | --- | --- |
| **CDK-R49-01** | WebRTC P2P Transport | High | `createOffer`/`acceptOfferAndCreateAnswer`/`acceptAnswer` 재진입·취소 레이스(`opGen`), ICE gathering 타이머 누수, 실패/종료 시 peer/channel 미정리, `acceptAnswer` 상태 잠금 미흡, nonce 재전송(replay) 미차단, `Math.random()` 폴백, `iceServers` 스킴 미검증 | `sdk/p2p-mcp-transport.ts` |
| **CDK-R49-02** | P2P JSON-RPC & Guest Handler | High | 중복/깊은 JSON·프로토타입 키·공백 패딩 `method`·`result`/`error` 동시 존재 수용, `read_code` 프로토타입 키 누출 위험, `additionalProperties: false` 미지정, 56 KiB 스냅샷 상한 및 송신 `bufferedAmount` 백프레셔·인바운드 레이트 리밋 부재 | `sdk/p2p-mcp-transport.ts` |
| **CDK-R49-03** | P2P Signaling Protocol | High | JSON 중첩 깊이 상한(`16`) 부재, SDP `a=ice-ufrag`/`a=ice-pwd`/`a=fingerprint` 정확 카운트(`=== 1`) 및 해시별 다이제스트 길이(`sha-256`=32, `sha-384`=48, `sha-512`=64) 미검증, `sdpMLineIndex !== 0` 허용, `m=application`·ICE 포트/우선순위/후행 공백 미검증, `nowMs` NaN/0 허용 | `sdk/p2p-mcp-protocol.ts` |
| **CDK-R49-04** | P2P UX & 무의존 QR 코드 | Medium | P2P 1클릭 흐름 및 다음 단계 안내 부족, 무의존 ISO/IEC 18004 QR 코드(Byte 모드, ECC L, V1~V40) 표시/오버플로 폴백 추가, 클립보드 실패 시 `execCommand('copy')` + 선택 + `Ctrl+C/Cmd+C` 안내, 원클릭 붙여넣기 및 제출 전 role/sessionId 불일치 사전 검증 | `sdk/p2p-qr-code.ts`, `src/panels/McpPanel.tsx`, `src/styles/studio.css` |
| **CDK-R49-05** | Named Tunnel & McpPanel Web UX | Medium | 웹 모드에서 Quick Tunnel 버튼/체크박스가 동작 불가 상태로 방치·오류 배지(`터널 오류`) 누락, Named Tunnel punycode/예약 TLD(`.test`/`.invalid`/`.onion`/동적 DNS 와일드카드)·저엔트로피 토큰 허용, Escape 포커스 복귀 및 한국어 오류 현지화 보강 | `sdk/named-tunnel-config.ts`, `src/panels/McpPanel.tsx` |
| **CDK-R49-06** | Lazy Chunk & ErrorBoundary | Medium | `lazyWithRetry` 비-청크 런타임 오류 불필요 재시도 및 비유한(NaN/Infinity) 인자 미방어, `PanelErrorBoundary` 수동 재시도 상한(`3회`)·미저장 경고·모달 `useModalA11y` 및 인라인 `role="alert"` 포커스 누락, `App.tsx` 원시 `Suspense` 폴백 교체 | `src/utils/lazyWithRetry.ts`, `src/components/PanelErrorBoundary.tsx`, `src/App.tsx` |
| **CDK-R49-07** | Modal A11y & ExportModal Web UX | High | React 18+ 언마운트 시 `useModalA11y`가 `pruneDisconnectedModals()`를 먼저 호출해 `wasTopModal`이 `false`가 되며 포커스 복원이 실패하는 결함 수정; `ExportModal` 웹 모드에서 Electron 멀티 OS 버튼/체크박스 비활성화+안내, 0개 OS 선택 무응답 방지, 모순 안내 문구 교정 및 전 타깃 `aria-describedby` 추가 | `src/utils/useModalA11y.ts`, `src/panels/ExportModal.tsx` |
| **CDK-R49-08** | 3모드 편집 보존 | Medium | 동일 프로젝트 세션에서 잘못된 `ui.json` 초안 작성 중 외부 동기화가 초안을 덮어쓰는 문제 방지 + `"유효한 ui.json으로 되돌리기"` 버튼 추가; `BlocklyWorkspace` XML 파싱/크기 초과 복구 시 원본 XML 보존 및 `"원본 XML 복사"` 버튼 제공; 분할 뷰 `<CodeEditor>` 명시적 `isActive` 전달 | `src/editor/CodeEditor.tsx`, `src/logic/BlocklyWorkspace.tsx`, `src/App.tsx` |
| **CDK-R49-09** | BDM Manifest & Electron Symlink | High | `detectPrivilegedApis`에서 `(eval\|Function).(call\|apply\|bind)` 우회 탐지 추가; `electron/main.ts` 및 `electron/exporters/electronExporter.ts`의 `existsSync && lstatSync`를 댕글링 심링크 안전 `lstatSync` try/catch로 교체 | `sdk/bdm-manifest.ts`, `electron/main.ts`, `electron/exporters/electronExporter.ts` |
| **CDK-R49-10** | 반응형 CSS & 문서 정합성 | Low | `studio.css` 200% 확대 셀렉터(`.topbar, .statusbar` → `.codock-titlebar, .studio-topbar, .ide-status-bar`) 교정, `prefers-reduced-motion`에 `.codock-spin` 포함, 720px 이하 `.mcp-mode-name` 줄바꿈 및 `.code-tab-group` 축소 방지; `docs/mcp_connection_matrix.md` 파일 귀속 및 R49 보안 경계 최신화 | `src/styles/studio.css`, `docs/mcp_connection_matrix.md` |
| **CDK-R49-11** | [실기 22차 #1] `React.lazy` 거부 캐시 무효화 | High | 청크가 회복되어도 동일 문서 내 `React.lazy` 영구 거부 캐시 때문에 `"패널 다시 시도"`가 경계에 머무는 문제 해결 → `createReloadableLazy` + `resetFailedLazyModules()` 도입으로 재시도 시 새 `React.lazy` 인스턴스 생성 및 브라우저 모듈 캐시 지속 시 `"페이지 새로고침"` 안내 강화 | `src/utils/lazyWithRetry.ts`, `src/components/PanelErrorBoundary.tsx`, `src/App.tsx` |
| **CDK-R49-12** | [실기 22차 #2] P2P SDP/ICE/Origin 강화 | High | `sha-256` 33옥텟 지문 거부, `m=application` 포트 `65536` 거부, ICE 5자리 포트 `99999` 거부, `canonicalizeP2pOrigin`에서 선행 점(`.example.com`)·비표준 포트(`:8443`)·비ASCII IDN 차단 | `sdk/p2p-mcp-protocol.ts` |
| **CDK-R49-13** | [실기 22차 #3] Named Tunnel 토큰 레드액션 강화 | High | `redactNamedTunnelTokenInText()`에서 소문자 URL 인코딩(`%2b`), 이중 인코딩(`%252B`/`%252b`), 소문자화 토큰 및 인코딩 변형까지 최장 일치 순으로 완전 마스킹 | `sdk/named-tunnel-config.ts` |
| **CDK-R49-14** | [실기 22차 #4] JSON-RPC `params` 및 `id` 상한 | High | `parseP2pJsonRpcMessage()`에서 `params` 내부 `__proto__`/프로토타입 키를 reviver + 재귀 `Object.getOwnPropertyNames`로 이중 차단하고, 숫자 `id`를 안전 정수(`Number.isSafeInteger`, `<= Number.MAX_SAFE_INTEGER`) 및 문자열 `id` `<= 128`자로 제한 | `sdk/p2p-mcp-transport.ts` |

---

## 2. 불변 조건 및 검증 결과

- **픽스처 무결성 (SHA-256)**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (유지)
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (유지)
- **CDK-R37-03**: `src/utils/googleDriveSync.ts`의 전환 기간 `console.warn` 폴백(134·402행) 무변경 유지
- **신규 회귀 테스트**: `tests/codock-round49-deep-audit.test.mjs` (16건 추가, CRLF 안전)
