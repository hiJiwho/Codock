# Codock Studio Deep Audit — Round 51 Final Polish (2026-12-26)

- **기준 커밋**: `d48d9989d79142d1ad7395db4318500d9a3bb8a1` (PR #192, Round 50 Milestone)
- **브랜치**: `feat/codock-round51-final-polish`
- **범위**: R50 리뷰 가이드 gap(버전·릴리스 정합성 & `.deb`→`.AppImage/.tar.gz` 일치 · 문서 14종 MCP 도구 정정) + R50 신규 코드 교차 엣지 감사(`p2p-qr-code`, `lazyWithRetry`, `PanelErrorBoundary`, `named-tunnel-config`, `p2p-mcp-transport`, `McpPanel`, `bdm-manifest`, `BlocklyWorkspace`) + 전체 UI 죽은 버튼·오탈자·한영 혼용 폴리시 + 신규 회귀 테스트(`npm test 927/927 PASS`)

---

## 1. 감사 결과 요약 (`CDK-R51-01` .. `CDK-R51-09`)

| ID | 영역 | 심각도 | 핵심 결함 / 개선 사항 | 수정 파일 |
| --- | --- | :---: | --- | --- |
| **CDK-R51-01** | 릴리스·에셋·문서 정합성 | High | `HomeScreen.tsx` Linux 카드의 `.deb` 표기를 실제 빌드 타깃(`AppImage`·`tar.gz`)과 일치, `build.yml` 예시 태그 `v0.5.0`→`v0.9.7`, `README.md` Windows `.exe/.zip` 및 릴리스 절차 명시, `CODOCK_API_REFERENCE.md` 비존재 `export_target` 제거 및 실제 MCP 14종 도구 반영, `mcp_connection_matrix.md` 배지·CLI 구분 정정, 리뷰 가이드 ⑤·⑦ 정정 | `src/panels/HomeScreen.tsx`, `.github/workflows/build.yml`, `README.md`, `docs/CODOCK_API_REFERENCE.md`, `docs/mcp_connection_matrix.md`, `docs/codock_user_review_guide_2026-12-26.md` |
| **CDK-R51-02** | P2P QR 행렬 경계 | Medium | `renderP2pQrSvgPath`에서 `matrix` 구조분해 전 `null`/`undefined`, 비정상 QR 버전 크기(`(size - 21) % 4 !== 0`, 예: 22~24·176), 비정방/초과 `modules.length !== size * size`를 `RangeError`로 차단; 8종 마스크(0..7)·Copy 1/2 BCH·`quietZone`·run-length 경계 회귀 검증 추가 | `sdk/p2p-qr-code.ts` |
| **CDK-R51-03** | 지연 로딩 캐시·재시도 | High | `void runPromise.finally(...)`로 인한 `UnhandledPromiseRejection` 제거(`.then(cleanup, cleanup)`), 빈/공백 `cacheKey` 초기화 true no-op 처리, 키별 세대 카운터(`keyCacheGenerations`) 도입으로 단일 키 초기화 시 타 키 in-flight 공유 보존, 64개 캐시 상한 재삽입 시 LRU 순서 갱신(오조기 제거 방지), backoff 대기 중 리셋 시 조기 중단 | `src/utils/lazyWithRetry.ts` |
| **CDK-R51-04** | 에러 바운더리 복구 | Medium | `componentDidUpdate`·`handleRetry`의 `resetFailedLazyModules()` 호출을 청크 로드 오류로 한정, `handleRetry` 한도 초과 조기 반환 시 `retryInFlight` 플래그 해제, `InlineErrorAlert` 언마운트 포커스 복원 시 `document.body` 및 이미 이동된 포커스 탈취 방지 | `src/components/PanelErrorBoundary.tsx` |
| **CDK-R51-05** | Named Tunnel 마스킹 | High | 512자 상한 정규식 대신 O(N) 선형 스팬 매핑 디코더(`redactNormalizedTokenSpans`)로 513~4,096자 토큰·4중 퍼센트 인코딩(`%2525252B`, `%25%32%42`, `\u00252b`)·이중 JSON 이스케이프(`\\/`, `\\u00xx`)·다중 공백 줄바꿈·ZWSP 우회 차단; `McpPanel.appendLogLine`에서 8,192자 절단 전 마스킹 선행 | `sdk/named-tunnel-config.ts`, `src/panels/McpPanel.tsx` |
| **CDK-R51-06** | P2P Replay 보호 | High | `recordNonceOrReject`에서 `now`/`skew`/`expiresAt`의 `NaN`/`Infinity` 방어, 정확 만료 경계(`exp === now - skew`) 정리, 256개 모두 유효한 활성 nonce로 포화 시 기존 활성 nonce를 축출하는 대신 fail-closed(`return false`)로 replay 차단 유지 | `sdk/p2p-mcp-transport.ts` |
| **CDK-R51-07** | R50 교차 회귀 보강 | Medium | `McpPanel.handlePingP2pMcp`에 `p2pOpGenRef`·`p2pRpcBusyRef` 레이스 가드 및 `handleCreateP2pOffer` 연결 중 재호출 가드·Named Tunnel Esc `preventDefault()`; `bdm-manifest.ts`에 `(1, eval)`·논리/삼항 간접 eval·전역 구조분해·`Function.prototype.call` 탐지 추가; `BlocklyWorkspace.tsx` 초기 마운트 오류 시 원본 `blocksXml` 보존 | `src/panels/McpPanel.tsx`, `sdk/bdm-manifest.ts`, `src/logic/BlocklyWorkspace.tsx` |
| **CDK-R51-08** | 홈·앱·모달 UI 폴리시 | Low | `App.tsx` 플랫폼별 단축키 툴팁(`formatModShortcut`), `IDE 작업 표시줄`·프로젝트 이름 `aria-label`, `driveBusy` `aria-busy`/툴팁, 오탈자·띄어쓰기(`덮어쓰여집니다`→`기존 초안을 덮어씁니다`, `자동저장을`→`자동 저장을`), `ExportModal` Store PR 검증 오류 사유 연결, `OnboardingOverlay`·`ProjectSettingsModal` 비활성 사유·한국어 정리 | `src/App.tsx`, `src/panels/HomeScreen.tsx`, `src/panels/ExportModal.tsx`, `src/panels/OnboardingOverlay.tsx`, `src/panels/ProjectSettingsModal.tsx` |
| **CDK-R51-09** | 패널·에디터 UI 폴리시 | Low | `BlocklyWorkspace` SDK 모달 닫기 `disabled={extLoading}`·`쉘`→`셸`, `CodeEditor` 경량 모드 토글 역전 툴팁 수정, `PreviewPane` iframe 한국어 `title`, `AntigravityPanel` 존댓말 통일(`추가해줘`→`추가해 주세요`)·비활성 사유, `AssetStudioPanel` 카드 툴팁·`참조 복사` 복사됨 피드백 | `src/logic/BlocklyWorkspace.tsx`, `src/editor/CodeEditor.tsx`, `src/panels/PreviewPane.tsx`, `src/panels/AntigravityPanel.tsx`, `src/panels/AssetStudioPanel.tsx` |

---

## 2. 버전·릴리스 및 Linux `.deb` 정합성 분석 메모

- **버전 차이 (`package.json` `0.9.7` vs GitHub `releases/latest` `v0.5.1`)**:
  - `v0.5.1` 공개 이후 `package.json` 버전만 `0.9.0`→`0.9.7`로 상향되었고 `v*` 태그가 푸시되지 않아 GitHub `releases/latest`가 `v0.5.1`에 머물러 있습니다.
  - `.github/workflows/build.yml`은 `v*` 태그 푸시 시 해당 태그로 릴리스를 발행하며, 수동 `workflow_dispatch`(`publish_release: true`) 시 `release_tag`를 비우면 기본값 `v<package.json version>`(현재 `v0.9.7`)으로 릴리스를 생성하고 `codock.web.BDM`, `codock-web-deploy.zip`, Windows(`.exe`/`.zip`), Linux(`.AppImage`/`.tar.gz`), macOS(`.dmg`/`.zip`, best-effort)를 자동 첨부합니다.
- **Linux `.deb` 불일치 조치**:
  - `scripts/electron-signing-config.cjs` 및 `.github/workflows/build.yml`이 `AppImage` + `tar.gz`만 빌드/업로드하므로, `HomeScreen.tsx` 다운로드 카드와 `docs/codock_user_review_guide_2026-12-26.md`를 실제 배포 에셋(`.AppImage / .tar.gz`)으로 일관되게 정정했습니다. (라이브 태그 발행·릴리스 생성 미실행)

---

## 3. 불변 조건 및 검증 결과

- **픽스처 무결성 (SHA-256)**:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` (유지)
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` (유지)
- **CDK-R37-03**: `src/utils/googleDriveSync.ts` 134행·402행 `console.warn` 폴백 원문 그대로 유지 (strict 전환 미실행).
- **신규 회귀 테스트**: `tests/codock-round51-deep-audit.test.mjs` 16건 추가 (CRLF-safe, 결정적, Windows/Linux 공통 통과) → 전체 `npm test` **927/927 PASS**.
- **빌드 & 타입 검증**: `npm run typecheck`, `npm run build:electron`, `npm run build:web`, `npm test` 전량 PASS.
