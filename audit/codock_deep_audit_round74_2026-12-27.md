# Codock Studio Round 74 Deep Audit & Feature Report (2026-12-27) — 터널 iframe 언마운트 보호 · pagehide keepalive PUT · offline 자동 저장 재개 · 409 읽을 수 없는 PC 파일 안내 · 정적 서빙 비동기 정리 (`R74-CAND-01..06`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@79926aa8641cd89c28c486299798bb04da90200f` (PR #217, Round 73, **`1,486/1,486 PASS` · 169 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round74-iframe-protect-keepalive` → PR #218
- **Test Baseline → Result**: `1,486 / 1,486` PASS (169 suites) → **`1,510+` PASS** (`+34` new tests — `tests/codock-round74-deep-audit.test.mjs`) — **1,510 테스트 역사적 돌파**
- **Inputs**: `evidence/codock_r74_preaudit_2026-12-27.md` (`R74-CAND-01..07`) · R73 후속 메모 · 슬롯2 정적 감사

---

## 1. Round 74 결과 요약 (`CDK-R74-01..06`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R74-01` | P2 (무손실 — `R74-CAND-01`) | `TunnelShell`은 `sessionState === 'ok'`일 때만 `<iframe>`을 렌더한다. 연결 뒤 탭 복귀(`focus`/`visibilitychange`) 시 `/api/session` 재확인이 **일시적 네트워크 오류**로 `offline`이 되면 iframe이 언마운트되어, 편집기 JS 메모리와 아직 localStorage(400ms)·PC(1.5초 디바운스)에 기록되지 않은 편집이 pagehide flush 없이 통째로 사라진다. `connecting` 단계는 iframe 위에 반투명 오버레이만 덮는데 `offline`/`expired`만 iframe을 없애는 비대칭. | `sdk/tunnel-shell.ts`: `shouldKeepTunnelIframeMounted({ sessionState, frameLoaded })`(ok이거나 이미 로드된 iframe이면 마운트 유지)·`presentTunnelShell({ sessionState, frameLoaded, frameError, frameTimedOut })` → `{ phase, iframeMounted, overlay: 'blocking' \| 'reconnect-overlay' \| 'none', preserveIframeOnRetry }`. `src/panels/TunnelShell.tsx`: iframe 조건을 `{iframeMounted && (<iframe …>)}`로 변경, `connecting` 스피너 배경은 `iframeMounted`일 때 반투명(`rgba(11,16,32,0.55)`), `offline`/`expired`는 로드된 iframe이 있으면 반투명 **재연결 오버레이**(`data-testid="codock-tunnel-shell-reconnect-overlay"`, `codock-tunnel-shell-reconnect-notice`)만 덮고 「PC의 Codock 과의 연결이 잠시 끊겼습니다 · 편집 중인 내용은 이 화면에 그대로 유지되어 있습니다. 다시 연결되면 하던 곳에서 그대로 이어서 편집할 수 있습니다.」 안내. `handleReconnect` 추가 — `frameLoaded`이면 `setSessionState('checking')` + `runSessionCheck(...)`만 실행해 **iframe을 재생성하지 않음**(reloadKey 불변), 로드 전이면 기존 `handleRetry`(reloadKey+1)로 위임. `window` `online` 이벤트에서도 `TUNNEL_FOCUS_RECHECK_MIN_INTERVAL_MS` 스로틀 하에 `/api/session`을 재확인해 오버레이가 스스로 걷힘. 헤더 「새로고침」 버튼(`handleRetry`)만 명시적으로 iframe을 다시 만든다. |
| `CDK-R74-02` | P2 (무손실 — `R74-CAND-02`) | 터널 모드의 `pagehide`/`visibilitychange(hidden)` flush는 `writeLocalDraftThrottled(..., { forceBackup: true })`로 localStorage 드래프트만 기록하고 `PUT /api/project`는 보내지 않는다. 1.5초 디바운스가 끝나기 전에 탭을 닫으면 PC `codock.project.json`은 stale이고 같은 폴더를 읽는 MCP/CLI는 구버전을 본다. | `sdk/tunnel-project-sync.ts`: `TUNNEL_KEEPALIVE_MAX_BYTES = 64 * 1024`·`planTunnelUnloadFlush(input)` → `{ action: 'keepalive-put', bodyBytes }` 또는 `{ action: 'draft-only', reason }`(`not-tunnel`/`not-hydrated`/`no-token`/`conflict-open`/`tab-conflict`/`queue-busy`/`status-blocked`/`project-switched`/`unchanged`/`too-large`). 허용 상태는 `loaded`/`saved`/`new-project`/`error`뿐. `src/App.tsx`: flush effect의 로컬 드래프트 기록 뒤 터널 분기가 `new Blob([body]).size ≤ 64 KiB`이고 기준선 해시와 다르면 대기 중 1.5초 디바운스 타이머(`tunnelAutoSaveTimerRef`)를 지우고 `fetch('/api/project', { method: 'PUT', keepalive: true, headers: buildTunnelProjectSaveHeaders(token, tunnelEtagRef.current), body })` 실행. 한 탭 닫힘에서 `visibilitychange(hidden)`과 `pagehide`가 연달아 발화해도 같은 내용 해시의 keepalive PUT이 한 번만 나가도록 `tunnelKeepaliveFlightRef`로 중복을 막는다(같은 옛 `If-Match`로 두 번 PUT돼 409가 나지 않게). 탭이 살아 있으면(visibilitychange hidden) 응답 ETag·mtime·기준선 해시(`tunnelLastSyncedHashRef = sentHash`)를 갱신해 다음 디바운스가 옛 `If-Match`로 409를 내지 않게 함. 2xx가 아니거나 네트워크 실패면 기존 큐 저장(`saveTunnelProjectToPc(..., { auto: true })`)으로 넘겨 충돌/오류/오프라인 경로를 그대로 탄다. 64 KiB 초과 프로젝트는 로컬 드래프트 + 다음 로드 복구 배너로 폴백. |
| `CDK-R74-03` | P3 (자동 저장 영구 정지 — `R74-CAND-03`) | `classifyTunnelAutoSave`는 `status === 'offline'`이면 다시 스케줄하지 않아, 네트워크가 돌아와도 수동 Ctrl+S·새로고침·hashchange 전까지 PC 자동 저장이 재개되지 않고 배지도 「PC 연결 끊김」에 머문다. | `sdk/tunnel-project-sync.ts`: `TUNNEL_OFFLINE_RETRY_BACKOFF_MS = [5000, 15000, 60000]`·`TUNNEL_OFFLINE_RETRY_MAX_ATTEMPTS = 5`·`tunnelOfflineRetryDelayMs(attempt)`. `classifyTunnelAutoSave`에 `online?: boolean`·`offlineRetryAttempt?: number` 입력 추가 — `status === 'offline'`이면 `online === false` 또는 시도 5회 이상일 때만 `status-blocked`, 그 외에는 `{ action: 'schedule', delayMs: 5s→15s→60s, retry: 'offline' }`. 정상 스케줄은 그대로 `{ action: 'schedule', delayMs: 1500 }`. `src/App.tsx`: 자동 저장 effect가 `online: !isOffline`·`offlineRetryAttempt`를 넘기고, 타이머는 `scheduleProbe.delayMs`를 쓰며 `decision.retry === 'offline'`이면 시도 카운터를 올린다. `window` `online` 핸들러가 카운터를 0으로 되돌리고 `offline` 상태면 `tunnelOnlineNonce`를 올려 effect를 즉시 재실행(5초 백오프부터 재개). 저장 성공(큐 저장·keepalive 저장 모두)에서 카운터 0. 오프라인 자동 재시도 토스트는 중복 억제(`!auto \|\| prevStatus !== 'offline'`). |
| `CDK-R74-04` | P3 (충돌 배너 오안내 — `R74-CAND-04`) | 서버 `readProjectFileSnapshot`은 PC 파일이 **4MB 초과이거나 JSON 손상**이면 `{ exists: true, project: null }`을 돌려주는데, 클라이언트 `handleTunnelConflictReloadPc`는 `pcProject == null`이면 무조건 「PC에서 프로젝트 파일이 사라져 새 프로젝트로 이어갑니다」로 안내하고 기준선·ETag를 지운다 — 파일은 멀쩡히 있는데 사라졌다고 오안내하고 다음 저장이 손상/대용량 파일을 덮어쓸 수 있다. | `electron/cli/tunnelEditorServer.ts`: `readProjectFileSnapshot`이 `unreadable: 'too-large' \| 'invalid-json' \| null`을 함께 반환(4MB 초과 → `too-large`+`etag:null`, JSON 파싱 실패·비객체 → `invalid-json`+`etag`), `detectProjectWriteConflict`의 409 `conflict`에 `unreadable` 포함. `sdk/tunnel-project-sync.ts`: `parseTunnelProjectConflictBody`가 `conflict.unreadable`을 검증해 보존, `classifyTunnelConflictReloadPc({ exists, hasPcProject, unreadable })` → `'apply-pc' \| 'missing' \| 'unreadable-too-large' \| 'unreadable-invalid-json' \| 'unreadable'`, `tunnelConflictReloadPcUnreadableCopy(outcome)`(「PC 작업 폴더의 codock.project.json이 4MB를 넘어/내용이 손상되어 … 파일은 그대로 보관됩니다. … 덮어쓰기를 선택해 주세요.」), `tunnelSaveConflictCopy(conflict?)` — 인자 없는 기본 문구는 R72 그대로이고, `exists:true, hasPcProject:false`면 「PC 파일을 읽을 수 없어 덮어쓰지 않았습니다」 + 버튼 「PC 파일 다시 확인」. `src/App.tsx`: `tunnelSaveConflict` 상태에 `unreadable` 보존, 배너 문구는 요약 객체로 생성, `handleTunnelConflictReloadPc`는 `apply-pc`/`missing`만 기존 동작(파일 적용 / 「사라져」 안내 + 기준선 초기화)을 하고 그 외에는 배너·ETag·기준선을 **유지한 채** `tunnelConflictReloadPcUnreadableCopy` 토스트만 띄운다. 「사라져」 문구는 `missing` 분기 한 곳에만 남음. |
| `CDK-R74-05` | P3 (이벤트 루프 — `R74-CAND-06`) | R73-03으로 `/api/project` I/O는 async가 됐지만 `/api/session`의 `hasProject`·`start()`의 index 확인·`handleStatic`의 `realpathSync`/`lstatSync`가 여전히 동기 호출. 정적 fd 소유권 블록(`openSync`/`fstatSync`/`createReadStream('', { fd, autoClose: true })`)은 R70-08b·R71-04a 감사 계약으로 고정. | `electron/cli/tunnelEditorServer.ts`: `isFileNoSymlinkAsync(filePath)`(`await fs.promises.lstat`) 추가 — `/api/session`의 `hasProject`와 `start()` index 확인이 await. `handleStatic`을 `private async handleStatic(...): Promise<void>`로 전환하고 `handleHttp`가 `await` — index 확인 `await isFileNoSymlinkAsync(indexHtml)`, `realServeRoot = await fs.promises.realpath(this.serveDir)`, `serveFile`를 async로 바꿔 `realFile = await fs.promises.realpath(filePath)`, 후보 존재 확인 `exists = (await fs.promises.lstat(candidate)).isFile()`, 호출부 `await serveFile(...)`. **O_NOFOLLOW fd 블록은 감사된 소유권 계약(CDK-R70-08b, CDK-R71-04a)을 지키기 위해 동기 그대로 유지**(주석으로 사유 명시, 로컬 번들 1회 open/fstat은 1ms 미만). `getStatus()`는 동기 공용 API라 기존 `isFileNoSymlink`(lstatSync) 유지. |
| `CDK-R74-06` | 테스트·문서 | `1,510+` 테스트 돌파 · 리뷰 가이드/감사 보고서 | `tests/codock-round74-deep-audit.test.mjs` **34개** 신규 → **1,510+ tests** (169+ suites). 기존 테스트 정합성(계약 변경 정규식만, 사유 주석): R73 4곳(offline skip 목록·자동 저장 effect 슬라이스/지연·`handleStatic` 구분자·409 토스트), R72 1곳(`setTunnelSaveConflict` 형태), R71 1곳(offline catch 토스트 중복 억제). 문서: 본 보고서 + 리뷰 가이드 `## ⑫ Round 74` 절. |

### R74에서 다루지 않은 운영/후속 항목

- `R74-CAND-05`: 4MB 프로젝트 SHA-256 메인 스레드 비용(실측 ≈76ms) — 실기 프로파일 후 `crypto.subtle`/참조 비교 적용 후보(이번 라운드 미변경).
- `R74-CAND-07`: `Deploy Codock Web (Firebase Hosting)` 워크플로우 skipped 지속 — R66~R74 웹 변경이 실사이트 구빌드에 미반영. `.github/workflows/*`는 슬롯2 안전선(무수정) → 배포 트리거/수동 배포는 사용자 결정.

---

## 2. 검증 (로컬 + CI)

- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: PASS → `dist-electron/sdk/tunnel-shell.js`·`dist-electron/sdk/tunnel-project-sync.js`·`dist-electron/electron/cli/tunnelEditorServer.js` 재생성 확인
- `node --test tests/*.test.mjs` (node v22.15.0): **`1,510+ / 1,510+` PASS · 0 fail** — 신규 `tests/codock-round74-deep-audit.test.mjs` 34개 포함(기존 1,486개 회귀 없음)
- 기존 테스트 정합성 갱신(계약 변경에 따른 정규식만, 사유 주석 포함):
  - `tests/codock-round73-deep-audit.test.mjs`: CDK-R73-01c `offline` 상태 목록(→ `online:false` 케이스로 분리, CDK-R74-03), CDK-R73-01e effect 슬라이스 4600자·지연 `scheduleProbe.delayMs`·deps에 `tunnelOnlineNonce, isOffline`(CDK-R74-03), CDK-R73-03a `private async handleStatic(` 구분자(CDK-R74-05), CDK-R73-05d 409 토스트 정규식(CDK-R74-04)
  - `tests/codock-round72-deep-audit.test.mjs`: CDK-R72-04g `setTunnelSaveConflict({ pcProject, exists, unreadable })` 형태 1곳(CDK-R74-04)
  - `tests/codock-round71-deep-audit.test.mjs`: CDK-R71-01m offline 실패 토스트 중복 억제 1곳(CDK-R74-03)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 2GB 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #218 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r74_2026-12-27/SUMMARY.md`

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` 134·402행 `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변 (`bridge-e2e-app.flutter.BDM` `82293af8…3597`, `smoke-app.flutter.BDM` `afeb5ee3…fbfb8`)
- `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS(macOS·Linux·Windows) 유지
- 추가 라인 새 빈 `catch` 0건 · lookbehind 0건 · 터널 세션 토큰 메모리 전용(`tunnelTokenRef`), keepalive PUT도 `buildTunnelProjectSaveHeaders`로 `Authorization` 헤더에만 사용
- `sdk/tunnel-project-sync.ts`는 계속 순수 모듈(no DOM / no Node imports)

## 4. 변경 파일

- 수정: `sdk/tunnel-shell.ts`, `sdk/tunnel-project-sync.ts`, `electron/cli/tunnelEditorServer.ts`, `src/panels/TunnelShell.tsx`, `src/App.tsx`, `docs/codock_user_review_guide_2026-12-26.md`
- 신규: `tests/codock-round74-deep-audit.test.mjs`, `audit/codock_deep_audit_round74_2026-12-27.md`
- 기존 테스트 정합성(계약 변경): `tests/codock-round73-deep-audit.test.mjs`, `tests/codock-round72-deep-audit.test.mjs`, `tests/codock-round71-deep-audit.test.mjs`
