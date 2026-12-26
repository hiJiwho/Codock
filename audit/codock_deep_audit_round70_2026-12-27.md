# Codock Studio Round 70 Deep Audit & UX Report (2026-12-27) — 웹 편집기 QA 반영 · TunnelShell 폴리시 · R69 재감사

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@04d26cee0a44e122e07bfc674ca490b5b77861ea` (PR #211 v0.9.8 + PR #212 SDK URL 매핑 + PR #213 `CDK-R70-01` 핫픽스, **`1,366/1,366 PASS` · 165 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round70-ux-tunnelshell` → PR #214
- **Test Baseline → Result**: `1,366 / 1,366` PASS (165 suites) → **`1,401 / 1,401` PASS** (166 suites, `+35` new tests — `tests/codock-round70-deep-audit.test.mjs`)
- **Inputs**: 슬롯4 15차 웹 편집기 실사용 QA (`evidence/codock_slot4_round15_2026-12-27/web_editor/web_editor_qa.md`) · 터널 셸 UX 메모 (`tunnel_shell_ux_memo.md`) · macOS 16차 실기 피드백(`CDK-R70-01`)

---

## 1. Round 70 결과 요약 (`CDK-R70-01..10`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R70-01` | P2 (테스트 격리, PR #213 선반영) | `TunnelEditorServer` 생성 시 `serveDir`를 생략해 기본 `<repo>/dist/index.html`을 참조 → **`npm run build` 후 `npm test`** 순서에서 `CDK-R69-03j`가 `true !== false`로 실패(macOS 16차 실기에서 관측, CI는 `npm test` → `npm run build` 순서라 미검출). | `CDK-R69-03j`에서 빈 임시 디렉토리(`empty-dist`)를 `serveDir`로 **명시** → 빌드 순서 무관하게 `serveReady === false` 결정적. PR #213으로 머지 완료(`main@04d26ce`). |
| `CDK-R70-02` | P1 (UX · 웹 QA #4) | 프로젝트 **복사/사본 생성 UI 부재** — 저장은 단일 로컬 드래프트 + 수동 저장 + `.web.BDM` 내보내기뿐이라 같은 프로젝트를 변형한 둘째 버전을 만들 수 없음(홈·에디터 DOM 검색 0건). | 신규 `sdk/local-project-library.ts`(순수 함수: `buildCopyName`, `buildLocalCopyProjectId`, `createLocalProjectCopy`, `parseLocalProjectLibrary`, `upsertLocalProjectEntry`, `removeLocalProjectEntry`, `pruneLocalProjectLibraryBySize`). 스튜디오 상단 **「사본」 버튼**(`data-testid="codock-duplicate-project-btn"`, `Copy` 아이콘)으로 현재 프로젝트를 새 ID(`<id>-copy` / `-copy-2`…)·새 이름(`이름 (사본)` / `(사본 2)`…)로 이 브라우저 라이브러리(`codock_local_projects_v1`, 최대 20개·3MB 상한)에 deep-clone 보관(`workspaceDir` 제거). 홈에 **「내 프로젝트 (로컬 사본)」 섹션**(`codock-local-projects-section`) — 항목별 `열기`/`복사`/`삭제`(삭제 확인 모달 `codock-library-delete-modal`), 다른 탭과 `storage` 이벤트로 동기화, 드래프트 덮어쓰기 확인 모달 연동. |
| `CDK-R70-03` | P1 (UX · 터널 셸 메모) | `TunnelShell` 초기 구현은 상태 3종(연결 중/연결됨/연결 오류)뿐 — 세션 만료·PC 꺼짐 구분 없음, 세션 확인 없음, 토큰 에코 방지 헬퍼 없음, iframe `sandbox` 미지정(상위 셸 이동 차단 없음), 8초 타임아웃/포커스 재확인 없음. | `sdk/tunnel-shell.ts`에 상태 머신·상수 추가(`TUNNEL_SESSION_CHECK_TIMEOUT_MS=4000`, `TUNNEL_IFRAME_LOAD_TIMEOUT_MS=8000`, `TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS=10000`, `TUNNEL_IFRAME_SANDBOX`, `redactTunnelSecret`, `classifyTunnelSessionResponse`, `deriveTunnelShellPhase`, `classifyTunnelShellParseFailure`, `buildTunnelSessionAuthHeader`, `isAllowedTunnelShellOrigin`, 파싱 실패 `code`). `src/panels/TunnelShell.tsx` 전면 폴리시: **7종 상태 카드**(① 터널 주소 오류 ② 터널 토큰 없음 ③ 터널 세션 만료 ④ PC의 Codock에 연결할 수 없음 ⑤ 연결 중 스피너 ⑥ 연결됨 ⑦ iframe 연결 끊김 배너) — 모두 명확한 한국어 문구, `role="alert"`/`aria-live="polite"`, 44px 터치 타깃, 상태 점+문구(색 단독 구분 금지). **토큰 무에코**: 화면·오류 메시지는 `redactTunnelSecret` 경유, `{location.token}` 류 JSX 보간 금지. **세션 확인**: `fetch(tunnelUrl + '/api/session', { Authorization: 'Bearer …', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: 4s })` 1회 — 200→⑥, 401/403→③, 그 외/타임아웃→④. **폴링 금지**(`setInterval` 없음) — `focus`/`visibilitychange` 복귀 시 10초 스로틀 재확인만. iframe 로드 8초 워치독, `hashchange`/`popstate`로 새 링크 재검증, 새로고침은 iframe만 재마운트(드래프트 유지), `정보` 토글 패널, `100dvh`·safe-area·`overscroll-behavior: none`, `sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals"`(다운로드·팝업 실행 허용, **`allow-top-navigation*` 미부여**로 상위 셸 탈취 차단). |
| `CDK-R70-04` | P1 (UX · 터널 메모 §4.1) | 터널 셸 iframe 안 웹 편집기가 새 origin(`*.trycloudflare.com`)에서 열려 **첫 진입마다 온보딩 1/3 + Google Drive 로그인 게이트**를 만나 "왜 로그인 화면이?" 이탈. | `isTunnelEditorEmbedLocation(hostname, hash)` 추가(`*.trycloudflare.com` + 유효한 `#token=`일 때만 true). `src/App.tsx`: 터널 임베드 모드에서 `storageMode` 초기값 `'local'`(기존 로그인 게이트 조건식은 **바이트 동일 유지** — `p0-onboarding-cdx` 가드 통과), `showOnboarding` 초기 `false`(첫 실행 가이드 숨김), 스튜디오 상단 Drive 로그인 버튼 숨김·`내 PC 터널` 배지. `src/panels/HomeScreen.tsx`: `tunnelMode` prop — Drive 로그인 버튼 대신 **「내 PC 터널 · 로그인 불필요」 배지**(`codock-tunnel-mode-badge`), Drive 저장 목록 숨김. |
| `CDK-R70-05` | P1 (UX · 웹 QA #3/#7) | 인스펙터 텍스트 편집의 Undo가 입력마다 1엔트리 — 기존 `actions.history.throttle(400)`은 **첫 타건 시각 기준 고정 창**(Craft.js `History.throttleAdd`가 timestamp를 갱신하지 않음)이라 긴 타이핑 세션에서도 ~400ms마다 엔트리가 새로 쌓임. | 신규 `sdk/inspector-history-grouping.ts`: 순수 디바운스 그루퍼(`INSPECTOR_HISTORY_GROUP_MS = 800`, `classifyInspectorHistoryEdit`, `createInspectorHistoryGrouper`, `isInspectorTextEntryValue`). `src/builder/CraftCanvas.tsx` `updateProp`: 문자열 prop은 첫 입력에 새 엔트리, 같은 `(nodeId, key)`에서 800ms 이내 후속 입력은 **`actions.history.merge().setProp(...)`으로 한 엔트리에 병합**(마지막 타건마다 창 갱신). 선택 노드 변경(`useEffect([selectedNodeId])`), Undo/Redo(툴바 2곳 + 키보드 Ctrl+Z/Shift+Z/Ctrl+Y), 비문자 prop 편집 시 그루퍼 리셋. 비문자 prop은 기존 `actions.history.throttle(INSPECTOR_HISTORY_THROTTLE_MS).setProp(...)` 유지(기존 가드 테스트 통과). |
| `CDK-R70-06` | P1 (UX · 웹 QA #5) | 블록 툴박스 플라이아웃 예시가 항상 `btn_save`/`input_notice` — 실제 프로젝트(모둠 편성기: `btn_make_groups`/`input_students`)에 없는 ID라 블록을 넣으면 죽은 참조가 생성. | `src/logic/codockBlocks.ts`: `BLOCK_COMP_ID_TYPE_HINTS`(블록 타입별 컴포넌트 타입 힌트) + `pickPreferredCompId(blockType, entries)` + `buildToolboxBlockXml(blockType)` — 프로젝트 실제 `compIds`(UiComponentEntry: compId·type·label)로 플라이아웃 블록 XML(`<block type="codock_on_click"><field name="COMP_ID">btn_make_groups</field></block>`, `blockxml` 항목)을 생성해 **새 블록이 프로젝트의 실제 UI ID로 시작**. 프로젝트에 컴포넌트가 없으면 기존 예시 기본값 유지. 기존 블록의 stale ID는 드롭다운에 `ID · 없는 UI ID`로 표시해 선택 가능(런타임 XML 로드로 블록 값이 조용히 바뀌지 않도록 `allowAnyCompIdValue`로 임의 ID 허용, 64자 제한). `src/logic/BlocklyWorkspace.tsx`: `compIdSignature` 변경 시 `ws.updateToolbox(...)` 재생성. |
| `CDK-R70-07` | P2 (보안 · R69 재감사) | R69 `/api/session`은 `isAllowedTunnelEditorOrigin`이 루프백/터널 origin만 허용해, **셸(`codock.753210.xyz`)에서의 교차 출처 세션 확인이 항상 403**(CDK-R70-03의 원격 상태 판별이 불가능). | `electron/cli/tunnelEditorServer.ts`: CORS는 **두 Codock 셸 origin의 `GET /api/session` + 그 preflight `OPTIONS`에만** 허용 — `Access-Control-Allow-Origin`(정확히 에코, 와일드카드/credentials 없음), `Access-Control-Allow-Headers: Authorization, Accept`, `Access-Control-Allow-Methods: GET, OPTIONS`, `Max-Age 600`, `Vary: Origin`, `OPTIONS` → `204`(401/403/200 응답도 CORS-판독 가능). 그 외 모든 경로·origin은 기존 403 유지(`/api/project`·`/api/health`는 셸 origin 불가, look-alike/`null`/타 origin 거부). `sdk/tunnel-shell.ts` `isAllowedTunnelShellOrigin`. |
| `CDK-R70-08` | P2 (보안 · R69 재감사) | `handleProjectRead`·정적 서빙이 `lstat`/`realpath` 후 **경로로 다시 읽는** TOCTOU 창(`readFileSync(path)`, `createReadStream(realFile)`). | 둘 다 **`fs.openSync(..., O_RDONLY | O_NOFOLLOW)`로 한 번만 열고 `fstatSync(fd)` 검증** 후 fd에서 읽도록 변경(프로젝트: `readFileSync(fd, 'utf8')` + `finally closeSync`, 심볼릭 링크는 `ELOOP`→404; 정적: `createReadStream('', { fd, autoClose: true })`, `HEAD`/오류 경로 fd 정리, `realpath` 루트 이탈은 403). Windows에서는 `O_NOFOLLOW` 부재 시 0으로 폴백(R69 exporter 패턴). |
| `CDK-R70-09` | P2 (보안 · R69 재감사) | `buildBodockSdkUrlReference(ref)`가 `..`만 정확히 거부 → `a..b`, `...`, `ref.lock`, `-ref` 같은 비정상 git ref가 raw URL에 그대로 들어갈 수 있음. | `isSafeBodockSdkRef(ref)` 추가: `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$` + `..`/`@{` 불허 + 끝 `.`/`.lock` 불허 → 실패 시 `HEAD` 폴백. 라이브/전환 `resolveBodockSdkAssetUrls()` 매핑은 불변. |
| `CDK-R70-10` | P2 (실기 피드백) + 문서·테스트 | `build-flutter-local.mjs` iOS 점검이 `xcode-select -p`만 확인 → **Command Line Tools만 설치된 Mac에서도 통과**해 `flutter build ios` 단계에서 실패. 헤더 주석은 제거된 `web` 타깃을 나열. | macOS·`ios` 타깃에서 `xcodebuild -version` 출력이 `Xcode`로 시작하는지 확인하는 **Xcode 앱 전체 설치 점검** 추가(실패 시 `sudo xcode-select -s /Applications/Xcode.app` 안내), 헤더 주석 `windows|macos|linux|apk|ios`로 정정. 신규 `tests/codock-round70-deep-audit.test.mjs` **35개** 테스트 → `1,366 + 35 = 1,401` 달성. 감사 보고서(본 문서) 갱신. |

---

## 2. 검증 (로컬 + CI)

- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: PASS → `dist-electron/sdk/local-project-library.js`, `sdk/inspector-history-grouping.js`, `sdk/tunnel-shell.js` 생성 확인
- `npm test` (node v22.15.0): **`1,401 / 1,401` PASS · 166 suites · 0 fail** — 신규 `tests/codock-round70-deep-audit.test.mjs` 35개 포함(기존 1,366개 회귀 없음)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 2GB 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #214 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r70_2026-12-27/SUMMARY.md`

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` **134행·402행** `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/`, **`.github/workflows/*`**) 변경 **0건** — `build.yml` base와 바이트 동일
- 크로스플랫폼(macOS·Linux·Windows) 유지: `build-macos`, `macConfig`, `ALL_PLATFORMS`, `darwin-arm64` 무변경
- 새 빈 `catch` 0건, lookbehind 정규식 0건
- 기존 가드 테스트 유지: `p0-onboarding-cdx`(로그인 게이트 조건식), `craft-canvas-inspector-a11y-perf`(`INSPECTOR_HISTORY_THROTTLE_MS` + `throttle(...).setProp`), `codock-round57`(HomeScreen Drive 로그인 버튼 속성 순서), `p1a`(툴박스 금지 블록), `codock-round69`(TunnelShell testid·`sandbox` 외 계약)

## 4. 변경 파일 (R70)

- 신규: `sdk/local-project-library.ts`, `sdk/inspector-history-grouping.ts`, `tests/codock-round70-deep-audit.test.mjs`
- 수정: `sdk/tunnel-shell.ts`, `electron/cli/tunnelEditorServer.ts`, `src/panels/TunnelShell.tsx`, `src/App.tsx`, `src/panels/HomeScreen.tsx`, `src/builder/CraftCanvas.tsx`, `src/logic/codockBlocks.ts`, `src/logic/BlocklyWorkspace.tsx`, `scripts/build-flutter-local.mjs`, `sdk/codock-sdk-extension.ts`, `audit/codock_deep_audit_round70_2026-12-27.md`
- 문서: `docs/codock_user_review_guide_2026-12-26.md`(R70 기준 추가), `evidence/codock_r71_preaudit_2026-12-27.md`(작업공간 증거)
