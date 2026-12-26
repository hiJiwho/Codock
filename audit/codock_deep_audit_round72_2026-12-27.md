# Codock Studio Round 72 Deep Audit & Feature Report (2026-12-27) — 터널 동기화 무손실·충돌방지·방어 파싱 (`R72-CAND-01..06`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@962d633fd133968ae40e035349ff0a37ebbf6277` (PR #215, Round 71, **`1,428/1,428 PASS` · 167 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round72-tunnel-lossless-conflict` → PR #216
- **Test Baseline → Result**: `1,428 / 1,428` PASS (167 suites) → **`1,459 / 1,459` PASS** (168 suites, `+31` new tests — `tests/codock-round72-deep-audit.test.mjs`)
- **Inputs**: `evidence/codock_r72_preaudit_2026-12-27.md` (`R72-CAND-01..06`) · R71 후속 메모 · 슬롯2 정적 감사

---

## 1. Round 72 결과 요약 (`CDK-R72-01..06`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R72-01` | P2 (무손실 — `R72-CAND-01`) | 터널 셸 「새로고침」/iframe 재로드 시 `GET /api/project` 200 응답이 localStorage 드래프트를 **통째로 대체** → 저장(Ctrl+S)하지 않은 편집이 새로고침 한 번에 사라짐. 셸 문구("드래프트는 유지됩니다")와 실제 동작도 어긋남. | `sdk/tunnel-project-sync.ts`: 순서 독립 정규화 JSON 해시 `computeTunnelProjectContentHash` + `classifyTunnelDraftConflict(draft, pc)` → `'none' \| 'same' \| 'different'`, 한국어 선택 배너 문구 `tunnelDraftConflictCopy(draftSavedAt)`(제목·설명·`PC 파일로 열기` / `로컬 드래프트 이어서 편집`). `src/App.tsx`: 터널 로드 effect가 200을 받으면 `safeReadLocalDraft` 드래프트와 PC 프로젝트를 해시 비교 → **다르면 `setProject`로 덮어쓰지 않고** `codock-tunnel-draft-conflict-banner` 배너(`codock-tunnel-draft-open-pc` / `codock-tunnel-draft-keep-local`)를 띄워 선택을 받음(드래프트는 그대로 편집 상태로 유지). 같은 해시·드래프트 없음이면 기존처럼 PC 파일을 바로 엶. `src/panels/TunnelShell.tsx`: 「새로고침」 안내를 "편집기 화면을 다시 불러와 PC의 codock.project.json을 다시 읽습니다 · 저장하지 않은 드래프트가 다르면 선택 배너가 표시됩니다"로 정정. |
| `CDK-R72-02` | P2 (복구 경로 — `R72-CAND-02`) | `handleSave` 웹 분기 첫머리 `if (!storage) return` — localStorage가 막힌 브라우저(사생활 보호 모드·SecurityError)에서는 **터널 임베드 모드여도 `PUT /api/project`에 도달하지 못함**. | `sdk/tunnel-project-sync.ts`: `planTunnelWebSave({ tunnelEmbed, hasStorage })` → 터널 모드에서는 `putPc: true`, `writeLocalDraft: hasStorage`, `reportStorageError: false`. `src/App.tsx` `handleSave`: 터널 분기를 localStorage 조기 반환 **앞**에 두어 저장소가 막혀도(또는 로컬 백업 쓰기가 쿼터로 실패해도) `saveTunnelProjectToPc`로 `PUT /api/project`를 계속 진행. 일반 브라우저 모드의 기존 오류 문구·동작은 그대로. |
| `CDK-R72-03` | P3 (동시 쓰기 순서 — `R72-CAND-03`) | 웹 저장 분기에는 전자 분기의 `saveInFlightRef` 같은 직렬화가 없어 빠른 연속 Ctrl+S → `PUT /api/project` 2건이 병렬 실행 → 두 임시 파일의 `renameSync` 순서가 뒤집히면 오래된 스냅샷이 마지막에 남을 수 있음. | `sdk/tunnel-project-sync.ts`: FIFO 큐 `createTunnelTaskQueue()`(실패한 작업이 체인을 오염시키지 않음, `pending()` 제공). 서버 `electron/cli/tunnelEditorServer.ts`: `projectWriteQueue`로 `commitProjectWrite`(충돌 검사 + `writeProjectAtomic` temp→fsync→rename)를 직렬화. 클라이언트 `src/App.tsx`: `tunnelSaveQueueRef` + `saveTunnelProjectToPc`의 `queue.enqueue`로 연속 저장을 캡처 순서대로 순차 실행. |
| `CDK-R72-04` | P3 (충돌 감지 — `R72-CAND-04`) | `GET /api/project`가 `mtime/savedAt`을 주지 않아 편집기가 PC 파일이 마지막 로드 이후 외부(MCP/CLI/다른 편집기)에서 바뀌었는지 감지할 수 없음. | `sdk/tunnel-project-sync.ts`: 내용 ETag `makeTunnelProjectEtag(rawText)`(`"tp-<fnv1a32>-<len>"`), `parseTunnelProjectResponseBody`가 `mtimeMs`/`etag`/`size` 노출, `buildTunnelProjectSaveHeaders(token, etag)`(`If-Match`), `parseTunnelProjectConflictBody`, `classifyTunnelProjectSaveStatus(409) === 'conflict'`, `tunnelProjectSyncBadge/BannerText('conflict')`, `tunnelSaveConflictCopy()`(한국어). 서버: `GET /api/project` 응답에 `mtimeMs`·`size`·`etag` + `ETag` 헤더, `PUT /api/project`는 선택적 `If-Match` 헤더 또는 본문 `baseMtimeMs`(숫자/null)를 `projectWriteQueue` 안에서 대조 → 불일치 시 **`409 Conflict`** `{ code: 'STALE', conflict: { exists, reason, etag, mtimeMs, project } }`(최신 프로젝트 포함, 파일 무변경), 성공 응답에 새 `etag`·`mtimeMs` 반환. 클라이언트: 마지막으로 로드/저장한 ETag를 기억해 `If-Match`로 전송, 409면 `codock-tunnel-save-conflict-banner`(`codock-tunnel-conflict-reload-pc` / `codock-tunnel-conflict-overwrite` — 덮어쓰기는 ETag를 비워 강제 PUT)를 띄움. |
| `CDK-R72-05` | P3 (방어적 파싱 — `R72-CAND-05`) | `PUT /api/project` 본문이 `JSON.parse` 후 스키마 검사만 거침 — 깊이/중복키 상한과 `__proto__`·`constructor`·`prototype` 키 차단이 없음. | `sdk/tunnel-project-sync.ts`: `scanJsonDuplicateOrTooDeep`(p2p-mcp-protocol 재사용)로 본문 raw JSON의 중복키(유니코드 이스케이프 포함)·깊이(`TUNNEL_PROJECT_JSON_MAX_DEPTH = 32`)·문법 검사(`scanTunnelProjectJsonText`), `P2P_FORBIDDEN_KEYS` 재사용 `findForbiddenTunnelProjectKey`로 페이로드 전체와 `uiJson`(깊이 64, 중복키·프로토타입 키 포함) 검사. 서버는 `JSON.parse` **앞**에 raw 본문 스캔을 돌려 400으로 거절. 기존 유효 프로젝트는 그대로 통과. |
| `CDK-R72-06` | P3 (토큰 재검증 — `R72-CAND-06`) | `tunnelEmbed`가 마운트 시 1회만 계산(`useMemo(..., [])`)되고 로드 effect도 `[tunnelEmbed]` 의존 → iframe 안에서 `hashchange`로 새 `#token=` 링크가 들어와도 재평가/재조회하지 않음. | `sdk/tunnel-project-sync.ts`: `classifyTunnelHashChange(prevToken, hostname, hash)` → `{ embed, token, changed }`. `src/App.tsx`: `tunnelEmbed`를 `useState`로 바꾸고 `hashchange` 리스너에서 재판정 — 새 유효 토큰이면 메모리 ref 갱신 후 `tunnelTokenNonce` 증가로 로드 effect(`[tunnelEmbed, tunnelTokenNonce]`)를 다시 실행(새 토큰으로 `GET /api/project` 재검증), 유효 토큰이 사라지면 토큰 ref 폐기·배너 정리 후 `unauthorized` 상태. 토큰은 여전히 메모리(ref)에만 보관. |

### R72에서 다루지 않은 운영 항목 (사용자 결정 대기)

- `R72-CAND-07`: `Deploy Codock Web (Firebase Hosting)` 워크플로우가 계속 skipped — R66~R72 웹 변경이 실사이트(`codock.753210.xyz`·`edit.codock.753210.xyz`)의 구빌드에 아직 없음. `.github/workflows/*`는 슬롯2 안전선으로 무수정 → 배포 트리거/수동 배포는 사용자 결정 필요(인수인계서 기존 항목과 동일).

---

## 2. 검증 (로컬 + CI)

- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm run build:electron`: PASS → `dist-electron/sdk/tunnel-project-sync.js` 재생성 확인
- `npm test` (node v22.15.0): **`1,459 / 1,459` PASS · 168 suites · 0 fail** — 신규 `tests/codock-round72-deep-audit.test.mjs` 31개 포함(기존 1,428개 회귀 없음; R71 테스트 중 409 분류·PUT 헤더 형태를 고정하던 2개 정규식만 R72 계약에 맞게 갱신)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 2GB 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #216 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r72_2026-12-27/SUMMARY.md`

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` **134행·402행** `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/*`, `apps/bodock_tools/`) 변경 **0건** — `.github/workflows/build.yml` base와 바이트 동일
- 크로스플랫폼(macOS·Linux·Windows) 유지: `build-macos`·`macConfig`·`ALL_PLATFORMS`·`darwin-arm64` 무변경
- 새 빈 `catch` 0건, lookbehind 정규식 0건 (신규·수정 파일 기준)
- 터널 세션 토큰은 메모리(ref `tunnelTokenRef`)에만 — localStorage/sessionStorage/화면/쿼리 어디에도 저장·표시하지 않음
- 기존 가드 테스트 유지: `p0-onboarding-cdx`, `codock-round70`, `codock-round71`(409·PUT 헤더 2개 정규식만 R72 계약 반영), `codock-round56-05a`(`hasBlockingModal` 라인), `codock-round61-05a`, `codock-round65-06a`, `blockly-c1-flush-ime-undo`, `craft-canvas-inspector-a11y-perf`, `p1a`, `codock-round69`

## 4. 변경 파일 (R72)

- 신규: `tests/codock-round72-deep-audit.test.mjs`, `audit/codock_deep_audit_round72_2026-12-27.md`
- 수정: `sdk/tunnel-project-sync.ts`, `electron/cli/tunnelEditorServer.ts`, `src/App.tsx`, `src/panels/TunnelShell.tsx`, `tests/codock-round71-deep-audit.test.mjs`(409·PUT 헤더 정규식 2개), `docs/codock_user_review_guide_2026-12-26.md`

## 5. R73 선제 후보 메모 (다음 라운드용)

- `evidence/codock_r73_preaudit_2026-12-27.md` 참고 — 터널 자동 저장(PC 파일 자동 동기화) 정책, `TunnelShell` 세션 재확인 주기, `App.tsx` 대형 컴포넌트 분리, 실기 테스트 후보.
