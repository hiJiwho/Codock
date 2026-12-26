# Codock Studio Round 73 Deep Audit & Feature Report (2026-12-27) — 터널 자동 저장 · 400ms 창 인메모리 보호 · SHA-256 ETag · 서버 비동기 파일 I/O · 저장 오류 UX (`R73-CAND-01..06`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@f9e111bccba2b2fe1b4c2590bd4f4e0340448459` (PR #216, Round 72, **`1,459/1,459 PASS` · 168 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round73-tunnel-autosave-sha256` → PR #217
- **Test Baseline → Result**: `1,459 / 1,459` PASS (168 suites) → **`1,486 / 1,486` PASS** (169 suites, `+27` new tests — `tests/codock-round73-deep-audit.test.mjs`)
- **Inputs**: `evidence/codock_r73_preaudit_2026-12-27.md` (`R73-CAND-01..07`) · R72 후속 메모 · 슬롯2 정적 감사

---

## 1. Round 73 결과 요약 (`CDK-R73-01..06`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R73-01` | P2 (무손실 — `R73-CAND-01`) | 터널 임베드 모드의 400ms 자동 저장은 **localStorage 드래프트에만** 기록되고 `PUT /api/project`는 Ctrl+S/저장 버튼에서만 실행. 탭이 크래시·강제 종료되면 마지막 수동 저장 이후 편집이 PC의 `codock.project.json`에 없고, 같은 작업 폴더를 읽는 MCP/CLI는 구버전을 봄. | `sdk/tunnel-project-sync.ts`: `TUNNEL_AUTO_SAVE_DEBOUNCE_MS = 1500` · `classifyTunnelAutoSave(input)` — 터널+스튜디오+hydrated+토큰 보유+충돌 배너 없음(`draftConflictOpen`/`saveConflictOpen` → `conflict-open`로 **일시 중단**)+탭 충돌 없음+큐 유휴(`saving`/`queuePending>0` → `queue-busy`)+`idle`/`loading`/`unauthorized`/`conflict`/`too-large`/`offline` 차단+PC 기준선과 **같은 프로젝트**(`sameProjectAsPc`, 다른 프로젝트를 연 경우 `project-switched`로 자동 덮어쓰기 금지, Ctrl+S는 가능)+내용 변경(`contentChanged`)일 때만 `{ action: 'schedule', delayMs: 1500 }`. `src/App.tsx`: 새 디바운스 effect가 편집이 1.5초 멈추면 타이머 안에서만 `computeTunnelProjectContentHash(latestProjectRef.current)`를 계산해 `tunnelLastSyncedHashRef`(GET 200 로드·PUT 200 저장·열기/다시 불러오기·404 초기화)·`tunnelLastSyncedProjectIdRef` 기준선과 비교 후 `saveTunnelProjectToPc(..., { auto: true })` 호출 — Ctrl+S와 같은 FIFO 큐(`tunnelSaveQueueRef`)·`If-Match` ETag를 공유하므로 409면 기존 `codock-tunnel-save-conflict-banner`가 뜨고 자동 저장은 배너가 정리될 때까지 멈춤. 자동 저장 성공은 배지(`PC에 저장됨`)만 갱신하고 저장 버튼 펄스·토스트를 반복하지 않음(`if (!auto)`). 「로컬 드래프트 이어서 편집」을 고르면 기준선 id가 드래프트를 따라가 잠시 후 PC로 자동 반영. 「PC에 프로젝트 없음(404)」이면 첫 편집 후 자동으로 파일을 만듦. |
| `CDK-R73-02` | P2 (잔여 경합 — `R73-CAND-02`) | R72-01 비교는 `safeReadLocalDraft`(localStorage)만 봄 — 마지막 autosave 400ms 창 안의 **메모리 편집(`latestProjectRef.current`)** 이 드래프트와 다르지만 드래프트가 PC와 같은 경우, `setProject(loaded)`가 그 편집을 덮어쓸 수 있음(hashchange 재조회 경로 특히). | `sdk/tunnel-project-sync.ts`: `classifyTunnelReloadGuard({ draftProject, inMemoryProject, pcProject, initialProject })` → `'draft-differs'`(기존 R72 선택 배너) / `'memory-differs'`(드래프트는 PC와 같거나 없는데 메모리가 PC·`INITIAL_PROJECT` 어느 쪽과도 다름 → 메모리 편집 보호) / `'apply-pc'`. `tunnelDraftConflictCopy(draftSavedAt, source)`에 `source: 'memory'` 문구 추가(「아직 저장되지 않은 편집 내용이 PC 파일과 다릅니다」). `src/App.tsx`: 터널 로드 effect가 200 적용 전에 `classifyTunnelReloadGuard`를 호출해 `memory-differs`면 `setTunnelDraftConflict({ pcProject: loaded, draftSavedAt, source: 'memory' })`로 배너를 띄우고 `setProject(loaded)` **전에 return**. 미편집 `INITIAL_PROJECT` 자리표시자는 배너 없이 PC 파일을 그대로 엶. |
| `CDK-R73-03` | P3 (이벤트 루프 블로킹 — `R73-CAND-03`) | CLI 터널 서버 `handleProjectRead` / `commitProjectWrite` → `readProjectFileSnapshot` / `writeProjectAtomic`이 최대 4MB 파일을 `fs.openSync`·`fstatSync`·`readFileSync`·`writeFileSync`·`fsyncSync`·`renameSync`·`statSync`로 **동기** 처리 — 느린 디스크·네트워크 드라이브에서 요청 처리 동안 이벤트 루프가 멈춤. | `electron/cli/tunnelEditorServer.ts`: 프로젝트 I/O를 전부 `fs.promises` `FileHandle`로 전환 — `handleProjectRead`(async, `fs.promises.open(O_RDONLY|O_NOFOLLOW)` → `await fh.stat()` → `await fh.readFile('utf8')` → `await fh.close()`), `readProjectFileSnapshot`(async), `detectProjectWriteConflict`(async), `commitProjectWrite`(async), `writeProjectAtomic`(async: `await fs.promises.open(O_WRONLY|O_CREAT|O_EXCL|O_NOFOLLOW, 0o600)` → `await fh.writeFile(buf)` → `await fh.sync()` → `await fh.close()` → `await fs.promises.rename(tmpPath, projectPath)` → `await fs.promises.stat`, 실패 시 `await fs.promises.unlink(tmpPath)`). FIFO 큐 `projectWriteQueue.enqueue(() => this.commitProjectWrite(...)).catch(...)`는 그대로 직렬화(다음 쓰기는 이전 async 커밋이 끝난 뒤 시작). 정적 파일 서빙 경로(`handleStatic`·`isFileNoSymlink`)는 변경 없음. |
| `CDK-R73-04` | P3 (해시 강도 — `R73-CAND-04`) | ETag(`"tp-<fnv1a32 8 hex>-<len>"`)와 드래프트↔PC 동등성 비교(`computeTunnelProjectContentHash`)가 모두 32-bit FNV-1a — 이론적 충돌 시 서로 다른 파일이 같은 저장 기준선으로 오판될 수 있음. | `sdk/tunnel-project-sync.ts`: 의존성 없는 순수 동기 `sha256Hex(raw)`(UTF-8 인코딩 + SHA-256, 64 lowercase hex) 구현 → `makeTunnelProjectEtag(rawText)` = `"tp-s256-<64 hex sha256>-<len hex>"`, `computeTunnelProjectContentHash(project)` = 정규화 JSON의 SHA-256 64 hex. `fnv1a32Hex` 제거. 서버(GET `ETag` 헤더·`etag` 필드, PUT 응답·409 `conflict.etag`, `If-Match` 비교)와 브라우저가 같은 순수 함수를 사용. 이전 8-hex FNV 형식 `If-Match`는 불일치 → 409 STALE. |
| `CDK-R73-05` | P3 (UX — `R73-CAND-05`) | localStorage가 막힌 터널 모드에서 자동 저장 effect·`handleSave`가 프로젝트가 바뀔 때마다 `autoSaveError = '브라우저 저장소에 접근할 수 없습니다.'` + `autoSaveStatus = 'error'`를 띄워 PC 저장은 정상인데 빨간 오류처럼 보임. 서버의 비-2xx PUT 응답 본문(`error`)은 UI에 전혀 쓰이지 않아 400/415/500 원인을 알 수 없음. | `sdk/tunnel-project-sync.ts`: `tunnelStorageBlockedNotice(tunnelEmbed)` — 터널 모드에서는 「브라우저 저장소를 쓸 수 없어 로컬 백업은 생략되지만, 편집 내용은 잠시 후 PC 파일에 자동 저장됩니다(Ctrl+S로 즉시 저장).」, 비터널은 기존 문구 그대로. `parseTunnelProjectErrorBody(bodyText)` · `redactTunnelTokenText(text)` · `tunnelServerErrorDetail(status, bodyText)` — 401/403 세션 만료, 413 4MB 초과, `Content-Type` 불일치(415), 일반 파일 아님(심볼릭 링크 등), 잘못된 JSON, `validateTunnelProjectPayload`의 한국어 검증 메시지(`PC에 저장하지 못했습니다: …`), 미지의 오류(「디스크 공간·작업 폴더 권한을 확인한 뒤 다시 시도(Ctrl+S)」)로 매핑하고 `cdk_…` 토큰 문자열은 `cdk_***`로 가림. `src/App.tsx`: 자동 저장 effect·pagehide flush·`handleSave` 터널 분기가 `tunnelStorageBlockedNotice(tunnelEmbed)` 사용(터널 모드 `autoSaveStatus`는 `idle`), 비-2xx 저장 실패 시 `tunnelSaveErrorDetail` 상태 + `codock-tunnel-save-error-banner`(`codock-tunnel-save-error-retry` 다시 저장 / `codock-tunnel-save-error-dismiss` 닫기) 표시, 저장 성공·열기·다시 불러오기에서 해제. |
| `CDK-R73-06` | P3 (UX — `R73-CAND-06` / 문서·테스트) | 반복되는 드래프트 배너·반복 토스트(자동 저장 실패가 편집마다 토스트) 우려. R72의 「저장(Ctrl+S)하면 PC 파일에 반영됩니다」 문구는 자동 저장 도입 후 실제 동작과 어긋남. | `src/App.tsx`: 자동 저장 성공은 토스트/버튼 펄스 없음(`if (!auto)`), 409 자동 저장은 `prevStatus === 'conflict'`면 토스트 반복 억제(`if (!auto \|\| prevStatus !== 'conflict')`), 비-409 오류도 같은 상태가 반복되면 토스트 억제(`if (!auto \|\| prevStatus !== nextStatus)`). 문구 정리: 배너 `keepDraftTitle`·`tunnelSaveConflictCopy().message`(「충돌을 정리할 때까지 PC 자동 저장은 잠시 멈춥니다」)·`new-project` 배지/배너(「편집하면 잠시 후 자동 저장(Ctrl+S로 즉시 저장)」)·`saved` 배지 title(「편집을 멈추면 잠시 후 자동으로도 저장」)·「로컬 드래프트 이어서 편집」 토스트. 「로컬 드래프트 이어서 편집」 후에는 자동 저장이 드래프트를 PC에 반영하므로 같은 배너가 새로고침마다 반복되지 않음. 문서: 본 보고서 + 리뷰 가이드 `## ⑪ Round 73` 절. 테스트: `tests/codock-round73-deep-audit.test.mjs` **27개** → **1,486 tests · 169 suites**. |

### R73에서 다루지 않은 운영 항목 (사용자 결정 대기)

- `R73-CAND-07`: `Deploy Codock Web (Firebase Hosting)` 워크플로우가 계속 skipped — R66~R73 웹 변경이 실사이트(`codock.753210.xyz`·`edit.codock.753210.xyz`)의 구빌드(`index-MZK4P1lW.js`)에 아직 없음. `.github/workflows/*`는 슬롯2 안전선으로 무수정 → 배포 트리거/수동 배포는 사용자 결정 필요(인수인계서 기존 항목과 동일).

---

## 2. 검증 (로컬 + CI)

- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: PASS → `dist-electron/sdk/tunnel-project-sync.js`·`dist-electron/electron/cli/tunnelEditorServer.js` 재생성 확인
- `node --test tests/*.test.mjs` (node v22.15.0): **`1,486 / 1,486` PASS · 169 suites · 0 fail** — 신규 `tests/codock-round73-deep-audit.test.mjs` 27개 포함(기존 1,459개 회귀 없음)
- 기존 테스트 정합성 갱신(계약 변경에 따른 정규식만, 사유 주석 포함):
  - `tests/codock-round72-deep-audit.test.mjs`: `computeTunnelProjectContentHash` 형식 `{8}`→`{64}` 1곳, ETag 형식 `tp-<8hex>-<len>`→`tp-s256-<64hex>-<len>` 2곳(CDK-R73-04), 서버 큐 enqueue 정규식 1곳(async 전환, CDK-R73-03), App.tsx 슬라이스 길이 2곳(코드 증가)
  - `tests/codock-round71-deep-audit.test.mjs`: `writeProjectAtomic` async 시그니처·`await fh.sync()`·`await fs.promises.rename(...)` 3개 정규식(CDK-R73-03)
  - `tests/codock-round70-deep-audit.test.mjs`: `fs.promises.open(projectPath, O_RDONLY | noFollow)`·`await fh.stat()` 2개 정규식(CDK-R73-03)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 2GB 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #217 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r73_2026-12-27/SUMMARY.md`

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` **134행·402행** `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/*`, `apps/bodock_tools/`) 변경 **0건** — `.github/workflows/build.yml` base와 바이트 동일
- 크로스플랫폼(macOS·Linux·Windows) 유지: `build-macos`·`macConfig`·`ALL_PLATFORMS`·`darwin-arm64` 무변경
- 새 빈 `catch` 0건, lookbehind 정규식 0건 (신규·수정 파일 기준)
- 터널 세션 토큰은 메모리(ref `tunnelTokenRef`)에만 — localStorage/sessionStorage/화면/쿼리 어디에도 저장·표시하지 않음. `tunnelLastSyncedHashRef`·`tunnelLastSyncedProjectIdRef`·`tunnelSaveErrorDetail`은 프로젝트 해시/ID/오류 문구만 보관(토큰 없음, `redactTunnelTokenText`로 이중 방어)
- 기존 가드 테스트 유지: `p0-onboarding-cdx`, `codock-round70`(O_NOFOLLOW 2개 정규식만 async 반영), `codock-round71`(async 쓰기 3개 정규식만 반영), `codock-round72`(형식·슬라이스 정규식만 반영), `codock-round56-05a`, `codock-round61-05a`, `codock-round65-06a`, `blockly-c1-flush-ime-undo`, `craft-canvas-inspector-a11y-perf`, `p1a`, `codock-round69`

## 4. 변경 파일 (R73)

- 신규: `tests/codock-round73-deep-audit.test.mjs`, `audit/codock_deep_audit_round73_2026-12-27.md`
- 수정: `sdk/tunnel-project-sync.ts`, `electron/cli/tunnelEditorServer.ts`, `src/App.tsx`, `tests/codock-round70-deep-audit.test.mjs`(regex 2), `tests/codock-round71-deep-audit.test.mjs`(regex 3), `tests/codock-round72-deep-audit.test.mjs`(regex·슬라이스 5), `docs/codock_user_review_guide_2026-12-26.md`(⑪ Round 73 절)

## 5. R74 선제 후보 메모 (다음 라운드용)

- `evidence/codock_r74_preaudit_2026-12-27.md` 참고 — 자동 저장 실패 후 재시도 백오프, `TunnelShell` 세션 주기 확인, `App.tsx` 분리, 자동 저장 중 대용량 프로젝트 해시 비용 측정, 실기 테스트 후보.
