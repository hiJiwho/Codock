# Codock Studio Round 75 Deep Audit & Feature Report (2026-12-27) — 대형 프로젝트 unload 단축 · 오류/복구 UX 완성도 (`R75-CAND-01..06`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@16e57151de9cae418b3519961ad2df443168c68a` (PR #218, Round 74, **`1,520/1,520 PASS` · 170 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round75-unload-fastpath-recovery-ux` → PR #219
- **Test Baseline → Result**: `1,520 / 1,520` PASS (170 suites) → **`1,545+` PASS** (`+25` 이상 신규 — `tests/codock-round75-deep-audit.test.mjs`) — **1,545 테스트 돌파**
- **Inputs**: `evidence/codock_r75_preaudit_2026-12-27.md` (`R75-CAND-01..07`) · 슬롯2 정적 감사

---

## 1. Round 75 결과 요약 (`CDK-R75-01..06`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R75-01` | P3 (성능 — `R75-CAND-01`) | `pagehide`/`visibilitychange(hidden)` flush가 **64KB 초과 대형 프로젝트도** 먼저 `JSON.stringify`(전체 본문)와 SHA-256 콘텐츠 해시를 실행한 뒤에야 `planTunnelUnloadFlush`의 `too-large`로 떨어진다. 4MB 프로젝트 기준 수십~백 ms(로컬 4MB SHA-256 ≈76ms)가 탭을 숨기거나 닫는 순간 메인 스레드를 막는다. | `sdk/tunnel-project-sync.ts`: `TUNNEL_UNLOAD_SIZE_HINT_FIELDS`(uiJson·widgetUiJson·tsCode·dartCode·blocksXml·customHtml·customCss), `estimateTunnelProjectBodyLowerBoundBytes(project)`(문자열 필드 UTF-16 길이 합 — 직렬화·해시 없이 계산하는 **확실한 하한**; JSON 이스케이프는 길이만 늘고 UTF‑8 바이트는 UTF‑16 단위 수보다 작아지지 않음), `isTunnelUnloadProjectTooLarge(project, maxBytes=64KiB)`. `src/App.tsx` flushNow 터널 분기에서 `if (isTunnelUnloadProjectTooLarge(latest)) return;`를 `buildTunnelProjectSaveBody`·`computeTunnelProjectContentHash` **앞에** 두어, 하한만으로 64KiB 초과가 확실한 대형 프로젝트는 직렬화·해시 없이 즉시 로컬 드래프트만 기록하고 돌아간다(그 상태에서 `planTunnelUnloadFlush`가 답할 수 있는 유일한 결과는 `draft-only/too-large`이므로 동작 등가). 하한이 64KiB 이하인 프로젝트는 기존 경로 그대로(정확한 `Blob` 바이트로 판정). |
| `CDK-R75-02` | P3 (무손실 엣지 — `R75-CAND-02`) | 셸의 `disconnected`(`frameError`) 배너 「다시 연결」 버튼이 `handleRetry`(reloadKey+1)라, **로드된 iframe**에서 나중에 `frameError`가 발생하면 버튼 한 번에 iframe이 재생성되어 인메모리 편집이 사라질 수 있다(R74-01은 offline/expired만 보호). | `sdk/tunnel-shell.ts`: `classifyTunnelDisconnectedRetry({ frameLoaded, reconnectAttempted })` → `'reconnect' \| 'recreate'`(로드된 iframe의 첫 재시도는 세션 재확인만, 오류가 계속되면 재생성). `src/panels/TunnelShell.tsx`: `disconnectedRetryRef` 추가, `handleDisconnectedRetry` — `classifyTunnelDisconnectedRetry`가 `'reconnect'`면 `setSessionState('checking')`+`runSessionCheck(okLocation.tunnelUrl, okLocation.token)`(reloadKey 불변 = iframe 유지), `'recreate'`면 `setFrameError(false)`+`handleRetry()`(iframe 재생성). `onLoad`와 링크/재시도 effect에서 `disconnectedRetryRef` 초기화. `disconnected` 배너 버튼만 `onClick={handleDisconnectedRetry}`로 변경 — 헤더 「새로고침」은 계속 `handleRetry`, `offline`/`expired` 카드는 계속 `handleReconnect`. |
| `CDK-R75-03` | P3 (문구 정확도 — `R75-CAND-03`) | 서버 `readProjectFileSnapshot`은 **유효한 JSON이지만 객체가 아닌 파일**(`[]`, `123`, `"x"`, `null`)도 `invalid-json`으로 분류해 「내용이 손상되어(올바른 JSON이 아님)」 문구가 부정확하다. | `electron/cli/tunnelEditorServer.ts`: `readProjectFileSnapshot`이 파싱 실패(`invalid-json`)와 비객체(`not-project-object`)를 구분해 `unreadable: 'too-large' \| 'invalid-json' \| 'not-project-object' \| null` 반환. `GET /api/project`는 413 `code:'TOO_LARGE'`, 500 `code:'INVALID_JSON'`, 500 `code:'NOT_PROJECT_OBJECT'`(비객체 파일)로 구조화된 코드를 함께 보낸다. `sdk/tunnel-project-sync.ts`: `TunnelConflictPcUnreadable`에 `'not-project-object'` 추가, `parseTunnelProjectConflictBody`가 세 값만 보존, `classifyTunnelConflictReloadPc` → `'unreadable-not-project-object'`, `tunnelConflictReloadPcUnreadableCopy('unreadable-not-project-object')` = 「PC 작업 폴더의 codock.project.json은 올바른 JSON이지만 프로젝트 형식(JSON 객체)이 아니라서 편집기로 불러올 수 없습니다. 파일은 그대로 보관됩니다. 프로젝트 파일을 복구한 뒤 다시 시도하거나, 편집한 내용으로 덮어쓰기를 선택해 주세요.」, `tunnelSaveConflictCopy`의 덮어쓰기 문구도 이 경우 「프로젝트 형식(JSON 객체)이 아닌 PC 파일」로 정확히 안내. `src/App.tsx`의 `tunnelSaveConflict.unreadable` 타입을 `TunnelConflictPcUnreadable`로 확장. |
| `CDK-R75-04` | P3 (동작·문서 일치 — `R75-CAND-04`) | 404(`new-project`) 폴더에서 스튜디오에 **편집 없이** 진입만 해도 기준선 해시가 null이라 1.5초 뒤 `INITIAL_PROJECT`/새 프로젝트가 PC `codock.project.json`으로 자동 생성된다 — R73 문서의 「404 폴더에서는 첫 편집 후 자동 생성」과 어긋난다. | `sdk/tunnel-project-sync.ts`: `resolveTunnelAutoSaveContentChanged({ baselineHash, newProjectSeed, currentHash })` — 기준선이 있으면 기준선 해시와 비교, 없으면(`new-project`) 스튜디오 진입 시점의 내용 스냅샷(`newProjectSeed`)을 시드로 비교, 시드도 없으면 변경으로 간주. `src/App.tsx`: `tunnelNewProjectSeedRef` 추가 — 자동 저장 effect가 `screen !== 'studio'`이면 시드를 지우고, `tunnelSyncStatus === 'new-project' && tunnelLastSyncedHashRef.current === null && 시드 없음`이면 `latestProjectRef.current`를 시드로 캡처. 타이머의 `contentChanged`와 flushNow의 `contentChanged` 모두 `resolveTunnelAutoSaveContentChanged(...)`를 사용 — 편집 전에는 자동 저장이 `unchanged`로 건너뛰고, **첫 실제 편집**부터 1.5초 자동 저장(또는 pagehide keepalive)이 파일을 만든다. 이는 「파일 사라짐(409 missing)」 이후 `new-project`로 이어가는 경로에도 같게 적용되며 Ctrl+S 수동 저장은 그대로 동작. |
| `CDK-R75-05` | P3 (복구 UX — `R75-CAND-05`) | 409 unreadable 배너의 「PC 파일 다시 확인」 버튼이 실제 `GET /api/project` 재조회 없이 안내 토스트만 띄운다 — 사용자가 파일을 고친 뒤 눌러도 배너가 그대로다. | `sdk/tunnel-project-sync.ts`: `classifyTunnelPcRecheck({ status, parsedOk, errorCode })` → `'apply-pc' \| 'missing' \| 'unreadable-too-large' \| 'unreadable-invalid-json' \| 'unreadable-not-project-object' \| 'unauthorized' \| 'error'`(200+파싱 성공 → apply-pc, 200 비객체 → not-project-object, 404 → missing, 413 → too-large, 500+code → invalid-json/not-project-object/too-large, 401/403 → unauthorized). `src/App.tsx`: `handleTunnelConflictRecheckPc(unreadableOutcome)` 추가 — 토큰이 있으면 `fetch('/api/project', { method: 'GET', headers: buildTunnelProjectAuthHeaders(token), … })`(타임아웃 `TUNNEL_PROJECT_SYNC_TIMEOUT_MS`, 토큰은 헤더에만). 200+`parseTunnelProjectResponseBody` 성공이면 최신 프로젝트를 적용(ETag·mtime·기준선 해시·프로젝트 id 갱신, `setTunnelSaveConflict(null)`, 상태 `loaded`, 「PC 파일을 다시 확인해 최신 내용을 불러왔습니다.」), 404면 파일 삭제 경로(배너 해제·기준선 초기화·`new-project`), 401/403은 `unauthorized`, 여전히 못 읽으면 배너·기준선 유지 + 정확한 안내 문구, 네트워크 실패는 「PC에 연결할 수 없어 파일을 다시 확인하지 못했습니다」. `handleTunnelConflictReloadPc`의 unreadable 분기는 `void handleTunnelConflictRecheckPc(outcome);`으로 연결(동기 핸들러는 여전히 배너·ETag·기준선을 지우지 않음). |
| `CDK-R75-06` | P3 (자동 저장 재개 — `R75-CAND-06`) | offline 백오프가 `TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS`(5)회를 소진하면, 이후 **새 편집**에도 카운터가 그대로라 `online` 이벤트·Ctrl+S·새로고침 전까지 자동 저장이 다시 돌지 않는다. | `sdk/tunnel-project-sync.ts`: `resolveTunnelOfflineRetryAttempt({ status, attempt, editedSinceLastAttempt })` — `offline`이고 시도가 5에 도달했을 때 `editedSinceLastAttempt`면 0으로 되돌리고, 아니면 소진 상태 유지(무한 폴링 없음). `src/App.tsx`: `tunnelOfflineAttemptProjectRef`(마지막 시도가 다룬 편집 스냅샷) 추가 — 자동 저장 effect 본문에서 `resolveTunnelOfflineRetryAttempt({ status: tunnelSyncStatus, attempt: tunnelOfflineRetryAttemptRef.current, editedSinceLastAttempt: latestProjectRef.current !== tunnelOfflineAttemptProjectRef.current })`로 카운터를 갱신하고, 타이머가 돌 때마다 `tunnelOfflineAttemptProjectRef.current = latestProjectRef.current`를 기록. 소진 뒤 새 편집(새 프로젝트 객체)이 오면 카운터 0 → 5초 백오프부터 자동 저장 재개. |
| `CDK-R75-07` | 테스트·문서 | `1,545+` 테스트 돌파 · 리뷰 가이드/감사 보고서 | `tests/codock-round75-deep-audit.test.mjs` 신규(≥25개) → **1,545+ tests**. 기존 테스트 정합성(계약 변경 정규식만, 사유 주석): R73 1곳(`contentChanged` → `resolveTunnelAutoSaveContentChanged`, effect 슬라이스 4800자), R74 2곳(flush 슬라이스 6200자, unreadable 핸들러 deps·`handleTunnelConflictRecheckPc`·`TunnelConflictPcUnreadable` 타입). 문서: 본 보고서 + 리뷰 가이드 `## ⑬ Round 75` 절. |

### R75에서 다루지 않은 운영 항목

- `R75-CAND-07`: `Deploy Codock Web (Firebase Hosting)` 워크플로우 skipped 지속 — R66~R75 웹 변경이 실사이트 구빌드에 미반영. `.github/workflows/*`는 슬롯2 안전선(무수정) → 배포 트리거/수동 배포는 사용자 결정.
- `R74-CAND-05`(4MB 프로젝트 SHA-256 메인 스레드 비용 ≈76ms)는 R75-01의 대형 프로젝트 unload 조기 판정으로 탭 숨김/닫기 경로에서는 회피되지만, 일반 1.5초 디바운스 저장 경로의 비용은 그대로 남아 있다(후속 후보).

---

## 2. 검증 (로컬 + CI)

- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: PASS
- `node --test tests/*.test.mjs` (node v22.15.0): **PASS · 0 fail** — 신규 `tests/codock-round75-deep-audit.test.mjs` 포함(기존 1,520개 회귀 없음, 세부 수치는 `evidence/codock_slot2_gemini_r75_2026-12-27/SUMMARY.md`)
- 기존 테스트 정합성 갱신(계약 변경에 따른 정규식만, 사유 주석 포함):
  - `tests/codock-round73-deep-audit.test.mjs`: CDK-R73-01e effect 슬라이스 4800자·`contentChanged` 정규식(CDK-R75-04)
  - `tests/codock-round74-deep-audit.test.mjs`: CDK-R74-02d flush 슬라이스 6200자(CDK-R75-01/04), CDK-R74-04g unreadable 핸들러 deps·`void handleTunnelConflictRecheckPc(outcome)`·`unreadable?: TunnelConflictPcUnreadable | null` 타입(CDK-R75-05/03)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 2GB 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #219 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r75_2026-12-27/SUMMARY.md`

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` 134·402행 `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변 (`bridge-e2e-app.flutter.BDM` `82293af8…3597`, `smoke-app.flutter.BDM` `afeb5ee3…fbfb8`)
- `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS(macOS·Linux·Windows) 유지
- 추가 라인 새 빈 `catch` 0건 · lookbehind 0건 · 터널 세션 토큰 메모리 전용(`tunnelTokenRef`), 재확인 GET도 `buildTunnelProjectAuthHeaders`로 `Authorization` 헤더에만 사용
- `sdk/tunnel-project-sync.ts`는 계속 순수 모듈(no DOM / no Node imports)

## 4. 변경 파일

- 수정: `sdk/tunnel-shell.ts`, `sdk/tunnel-project-sync.ts`, `electron/cli/tunnelEditorServer.ts`, `src/panels/TunnelShell.tsx`, `src/App.tsx`, `docs/codock_user_review_guide_2026-12-26.md`
- 신규: `tests/codock-round75-deep-audit.test.mjs`, `audit/codock_deep_audit_round75_2026-12-27.md`
- 기존 테스트 정합성(계약 변경): `tests/codock-round73-deep-audit.test.mjs`, `tests/codock-round74-deep-audit.test.mjs`
