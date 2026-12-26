# Codock Studio Round 71 Deep Audit & Feature Report (2026-12-27) — 역방향 터널 양방향 워크스페이스 동기화 (`GET/PUT /api/project`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@d99ab605d54b348b3376a82d1506b5eaa20164a7` (PR #214, Round 70, **`1,401/1,401 PASS` · 166 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round71-tunnel-project-sync` → PR #215
- **Test Baseline → Result**: `1,401 / 1,401` PASS (166 suites) → **`1,428 / 1,428` PASS** (167 suites, `+27` new tests — `tests/codock-round71-deep-audit.test.mjs`)
- **Inputs**: `evidence/codock_r71_preaudit_2026-12-27.md` (`R71-CAND-01..06`) · R70 후속 메모 · 슬롯2 정적 감사

---

## 1. Round 71 결과 요약 (`CDK-R71-01..05`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R71-01` | P1 (기능 완성 · `R71-CAND-01`) | 터널 셸은 `/api/session`으로 세션을 확인하지만, iframe 안 웹 편집기는 **아직 `/api/project`를 호출하지 않았다** — CLI 작업 폴더의 `codock.project.json`이 편집기에 자동으로 실리지 않고, 편집기 저장도 브라우저 localStorage에만 남았다. `codock edit . --tunnel`이 "내 PC의 프로젝트를 편집"이라는 약속을 완성하려면 양방향 동기화(최초 로드 + 저장)가 필요했다. | **서버 (`electron/cli/tunnelEditorServer.ts`)**: `PUT /api/project` 추가 — Bearer 필수(`/api/*` 공통 검사), Host/Origin 검증(같은-출처 터널/루프백만 허용 · 셸 origin 불가), `Content-Type: application/json` 필수(415), 본문 4MB 상한(선언 Content-Length·청크 스트림 모두 413), `validateTunnelProjectPayload` 스키마 검증(400), 심볼릭 링크·디렉터리 대상 거부(409), 임시 파일 `O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW`(0600) → `fsyncSync` → `renameSync` 원자적 교체(`handleProjectWrite` / `writeProjectAtomic`). 라우팅을 정리해 `/api/mcp`는 모든 메서드에서 계속 **404**. **공유 모듈 (`sdk/tunnel-project-sync.ts`, 신규)**: 순수 함수 `classifyTunnelProjectLoadStatus` / `classifyTunnelProjectSaveStatus` / `tunnelProjectSyncFromLoad` / `tunnelProjectSyncFromSave` / `isTunnelProjectSyncFailure` / `parseTunnelProjectResponseBody` / `validateTunnelProjectPayload` / `buildTunnelProjectSaveBody` / `buildTunnelProjectAuthHeaders` / `tunnelProjectSyncBadge` / `tunnelProjectSyncBannerText`(모두 한국어 상태 문구, 토큰 미포함). **웹 편집기 (`src/App.tsx`)**: 터널 임베드 모드에서 `#token=`을 `readTunnelSessionTokenFromHash`로 읽어 **메모리(ref `tunnelTokenRef`)에만** 보관하고 최초 `GET /api/project` 자동 로드(200 → PC 프로젝트를 편집기로 열고 스튜디오 진입, 404 → "PC에 프로젝트 없음 — 새로 시작" 안내, 401/403 → 세션 만료 배지, 네트워크 오류 → 오프라인 배지). 저장/Ctrl+S(`handleSave`) 시 로컬 백업(localStorage)을 먼저 쓴 뒤 `PUT /api/project`로 PC 폴더에 동기화. 스튜디오 상단 `codock-tunnel-project-status` 배지(한국어, `data-status`), 홈 `codock-tunnel-sync-banner` 안내(`HomeScreen.tsx` `tunnelSyncNotice` prop). 실패/오프라인/401에서도 **로컬 백업 유지**를 문구에 명시. 토큰은 localStorage·sessionStorage·화면 어디에도 저장/표시하지 않음. |
| `CDK-R71-02` | P3 (UX — `R71-CAND-02`) | R70-06 이후 `compIdSignature`(`compId:type` 전체 목록)가 바뀔 때마다 `ws.updateToolbox(...)`를 호출 → 캔버스에서 컴포넌트를 추가/삭제하면 **열려 있던 플라이아웃이 닫히고 드래그 중 블록이 사라질 수 있음**. | `src/logic/codockBlocks.ts`: `buildToolboxCompIdSignature(entries)` — 플라이아웃 블록 XML이 실제로 렌더하는 값(COMP_ID 블록 타입별 `pickPreferredCompId` 결과)만 지문으로 계산. `src/logic/BlocklyWorkspace.tsx`: `toolboxProjectKeyRef`(projectKind+sdkExtensions) + `toolboxCompIdKeyRef`(좁은 지문)로 게이트해 **실제 기본값이 바뀔 때만** `ws.updateToolbox(...)` 호출(그 외에는 조기 반환 → 열린 플라이아웃 유지). R70의 `compIdSignature` 라인·의존성 배열(`[projectKind, sdkExtensions, compIdSignature]`)·`setCodockCompIdOptions` effect는 원형 유지. |
| `CDK-R71-03` | P3 (UX — `R71-CAND-03`) | Undo 입력 그룹핑(R70-05)이 **blur/focus 경계를 모름** — 같은 노드·같은 필드에서 포커스를 잃었다가 0.8초 안에 다시 입력하면 직전 그룹에 병합됨. | `sdk/inspector-history-grouping.ts`: `isInspectorEditableTarget({ tagName, type })` — text/search/number/email/url/tel/password `input`·`textarea`만 true(체크박스·버튼·select·color·range는 false). `src/builder/CraftCanvas.tsx`: 선택 인스펙터 `<aside className="fb-inspector" onBlurCapture={handleInspectorBlurCapture}>`에서 편집 가능 대상 blur 시 `inspectorHistoryGrouper.reset()` → 이후 같은 필드 입력은 새 Undo 엔트리로 시작. R70 import 라인·그루퍼 배선 유지. |
| `CDK-R71-04` | P3 (보안 — `R71-CAND-04`) | `serveFile`이 `writeHead(200)` 이후 `createReadStream`을 만들거나 pipe 중 예외가 나면 `res.headersSent` 상태에서 `writeJson(500)`이 다시 호출되고, 조기 연결 종료 시 fd 정리 소유권이 암묵적이었다. | `electron/cli/tunnelEditorServer.ts` `serveFile`: `fdOwnedByThisFrame` + `closeFd()`로 소유권을 명시 — `fstatSync`·비파일·`HEAD` 경로 정리, `createReadStream('', { fd, autoClose: true })`를 `writeHead(200)` **앞**에서 생성해 동기 실패 시 깔끔한 JSON 500, `res.on('close')`에서 스트림 `destroy()`(클라이언트 조기 종료 시 fd 즉시 정리), catch에서 `headersSent` 여부에 따라 500 또는 `res.end()`. |
| `CDK-R71-05` | 문서 · 테스트 (`R71-CAND-06`) | R71 감사 보고서·리뷰 가이드·테스트 정합성. | 신규 `tests/codock-round71-deep-audit.test.mjs` **27개** 테스트: 상태 분류·스키마 검증·헤더·한국어 배지(6) + 서버 PUT 런타임(401/415/400/413/409/405/403/404 · 원자적 rename · 0600 · 심볼릭 링크 거부 · 4MB 상한 · 청크 · 1MB 라운드트립)(7) + 웹 편집기 소스 가드·토큰 경계·홈 배너·클라이언트 흐름 시뮬레이션(4) + `buildToolboxCompIdSignature`·BlocklyWorkspace 게이트·툴박스 JSON 동일성(3) + blur 경계·CraftCanvas 배선(3) + `serveFile` 소유권·aborted 다운로드 fd 누수 실측(Linux)(2) + 보고서·가이드·불변 계약(2). 루트 `audit/codock_deep_audit_round71_2026-12-27.md`(본 문서) · `docs/codock_user_review_guide_2026-12-26.md` ⑨ Round 71 절 추가. |

### R71에서 다루지 않은 운영 항목 (사용자 결정 대기)

- `R71-CAND-05`: `Deploy Codock Web (Firebase Hosting)` 워크플로우가 계속 skipped — R66~R71 웹 변경이 실사이트(`codock.753210.xyz`·`edit.codock.753210.xyz`)의 구빌드에 아직 없음. `.github/workflows/*`는 슬롯2 안전선으로 무수정 → 배포 트리거/수동 배포는 사용자 결정 필요(인수인계서 기존 항목과 동일).

---

## 2. 검증 (로컬 + CI)

- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: PASS → `dist-electron/sdk/tunnel-project-sync.js` 생성 확인
- `npm test` (node v22.15.0): **`1,428 / 1,428` PASS · 167 suites · 0 fail** — 신규 `tests/codock-round71-deep-audit.test.mjs` 27개 포함(기존 1,401개 회귀 없음)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 2GB 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #215 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r71_2026-12-27/SUMMARY.md`

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` **134행·402행** `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/*`, `apps/bodock_tools/`) 변경 **0건** — `.github/workflows/build.yml` base와 바이트 동일
- 크로스플랫폼(macOS·Linux·Windows) 유지: `build-macos`·`macConfig`·`ALL_PLATFORMS`·`darwin-arm64` 무변경
- 새 빈 `catch` 0건(신규·수정 파일 기준, 기존 `App.tsx` 1141행 1줄 제외), lookbehind 정규식 0건
- 기존 가드 테스트 유지: `p0-onboarding-cdx`(로그인 게이트 조건식), `codock-round70`(`compIdSignature = compIds.map(` 라인·의존성 배열·CraftCanvas grouper import), `craft-canvas-inspector-a11y-perf`(`INSPECTOR_HISTORY_THROTTLE_MS` + `throttle(...).setProp`), `p1a`(툴박스 금지 블록), `codock-round69`(TunnelShell testid·`sandbox` 계약)

## 4. 변경 파일 (R71)

- 신규: `sdk/tunnel-project-sync.ts`, `tests/codock-round71-deep-audit.test.mjs`, `audit/codock_deep_audit_round71_2026-12-27.md`
- 수정: `electron/cli/tunnelEditorServer.ts`, `sdk/inspector-history-grouping.ts`, `src/App.tsx`, `src/panels/HomeScreen.tsx`, `src/builder/CraftCanvas.tsx`, `src/logic/codockBlocks.ts`, `src/logic/BlocklyWorkspace.tsx`, `docs/codock_user_review_guide_2026-12-26.md`

## 5. R72 선제 후보 메모 (다음 라운드용)

- `/api/project` PUT 동시 쓰기 직렬화(현재 rename 원자성만 보장 · 같은 세션에서 연속 Ctrl+S는 UI에서 `saving` 상태로 순차 처리)
- 터널 임베드 모드에서 드래프트 자동 저장(400ms)과 PC 파일 자동 저장(현재는 명시 저장만) 정책 결정
- 컴포넌트 추가 시 `pickPreferredCompId`가 기존 블록 인스턴스의 COMP_ID를 바꾸지 않는지(현재는 설계상 유지) 실기 확인
