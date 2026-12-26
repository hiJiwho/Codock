# Codock Studio Round 76 Deep Audit & Feature Report (2026-12-27) — 대용량 프로젝트 SHA-256 비동기 최적화 · 정적 감사 보강 (`R74-CAND-05`, `R76-CAND-01..06`)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@143b2c3c1015d2943395e2e51c11ef229d4b78a9` (PR #219, Round 75, **`1,549/1,549 PASS` · 171 suites**, `package.json` `0.9.8`)
- **Working Branch**: `feat/codock-round76-sha256-async-memo-audit` → PR #220
- **Test Baseline → Result**: `1,549 / 1,549` PASS (171 suites) → **`1,570+` PASS** (`+21` 이상 신규 — `tests/codock-round76-deep-audit.test.mjs`) — **1,570 테스트 돌파**
- **Inputs**: `evidence/codock_r76_preaudit_2026-12-27.md` (`R76-CAND-01..06`) · R74 후속 후보 `R74-CAND-05` · 슬롯2 정적 감사(`sdk/` · `electron/cli/` · `src/panels/`)

---

## 1. Round 76 결과 요약 (`CDK-R76-01..07`)

| ID | 영역 | 핵심 결함 / 요구 | 조치 내역 |
| --- | --- | --- | --- |
| `CDK-R76-01` | P2 (성능 — `R74-CAND-05`) | 일반 1.5초 디바운스 자동 저장 타이머가 매번 `JSON.stringify`(정규화) + **순수 JS SHA-256**을 메인 스레드에서 동기 실행한다. 로컬 실측 4MB 프로젝트 `sha256Hex` ≈ 76~125ms(저사양 기기 수백 ms) — 타이머 발화 순간 프레임 드롭 여지. R75-01은 `pagehide` 경로만 회피했고 디바운스 경로 비용은 그대로 남아 있었다. | `sdk/tunnel-project-sync.ts`: `TUNNEL_SUBTLE_HASH_MIN_CHARS = 1_048_576`, `isSubtleSha256Available()`, `sha256HexAsync(raw, minChars?)`, `computeTunnelProjectContentHashAsync(project, { minChars? })`. 1M 자(UTF‑16) 미만은 기존 동기 `sha256Hex`(수 ms), 이상은 `globalThis.crypto.subtle.digest('SHA-256', utf8EncodeForSubtle(raw))`(비동기·네이티브) 사용. 입력 인코딩은 네이티브 `TextEncoder` 우선(순수 JS `utf8Encode` 루프는 4MB 문자열에서 그 자체로 ~40ms 차단 — `TextEncoder` 없을 때만 폴백). WebCrypto 미지원(비보안 컨텍스트)·`digest` 예외·32바이트가 아닌 다이제스트는 **동기 순수 JS `sha256Hex(raw)` 폴백**. 출력은 기존 `sha256Hex`·서버 ETag와 바이트 단위 동일. Node/DOM `import` 없음(전역 `crypto`만 사용) — 순수 모듈 계약 유지. |
| `CDK-R76-02` | P2 (성능 — `R74-CAND-05`) | 같은 스냅샷을 경로마다 다시 해시한다: ① 오프라인 백오프 재시도(5s→15s→60s)마다 동일 4MB 프로젝트를 재해시, ② PUT 200 성공 후 기준선 갱신에서 타이머가 방금 계산한 해시를 **또** 계산(4MB ≈ 100ms 추가 블로킹), ③ GET 200으로 불러온 직후 첫 디바운스 타이머가 바뀐 것이 없는데도 해시, ④ 404(`new-project`)에서 편집할 때마다 `resolveTunnelAutoSaveContentChanged`가 시드 해시를 매번 재계산. | `sdk/tunnel-project-sync.ts`: 참조 동일성 해시 메모 `TunnelProjectHashMemo<T>` + `createTunnelProjectHashMemo`, `peekTunnelProjectHashMemo`, `rememberTunnelProjectHashMemo`(64-hex 검증), `resolveTunnelProjectHashSync`, `resolveTunnelProjectHashAsync`(히트 O(1), 미스 시 해시 후 메모 기록). `resolveTunnelAutoSaveContentChanged`에 선택 `newProjectSeedHash` 추가(유효 64-hex면 시드 객체 재해시 생략, 없으면 기존 동작). `src/App.tsx`: `tunnelProjectHashMemoRef`·`tunnelNewProjectSeedHashMemoRef` — ①~④ 모두 메모 경유(로드 4경로에서 `rememberTunnelProjectHashMemo(…, loaded, …)`, PUT 200은 `resolveTunnelProjectHashSync(…, currentProject)`, 타이머는 `resolveTunnelProjectHashAsync(…, snapshot)` + 시드 `resolveTunnelProjectHashSync`). 타이머 콜백은 `cancelled` 플래그·`isMountedRef`·`latestProjectRef.current !== snapshot` 재확인 후 캡처한 `snapshot`으로 결정·저장. |
| `CDK-R76-03` | P3 (감사 — 잠재 런타임 오류, `R76-CAND-03`) | `electron/cli/tunnelEditorServer.ts` `writeJson()`이 응답 종료 여부를 확인하지 않는다. 비동기 디스크 읽기/쓰기(`handleProjectRead`·`commitProjectWrite`의 `writeProjectAtomic` 수백 ms) 중 클라이언트가 끊기거나 `req.on('error')`가 400을 이미 보낸 뒤 `res.writeHead`/`res.end`가 다시 호출되면 `ERR_HTTP_HEADERS_SENT`·종료된 스트림 쓰기 오류로 이어진다. | `writeJson` 첫 줄에 `if (res.writableEnded || res.destroyed) return;` 가드 추가. 살아 있는 응답·`headersSent` 응답의 기존 동작은 그대로. |
| `CDK-R76-04` | P3 (감사 — 타입 좁히기, `R76-CAND-04`) | `src/panels/AntigravityPanel.tsx` `appendCappedTerminalLine`이 줄 길이 합산에서 `next[i].data.length`를 직접 읽는다 — 큐/IPC에서 문자열이 아닌 `data`가 섞여 들어오면 `TypeError`로 터미널 출력 전체가 죽는다(신규 이벤트는 정규화하지만 기존 배열 항목은 미보장). | `const lineData = typeof next[i]?.data === 'string' ? next[i].data : String(next[i]?.data ?? '');` 후 `totalChars += lineData.length;`. 줄 수(300)·문자 수(256,000)·청크(32,768자) 상한 유지. |
| `CDK-R76-05` | P3 (감사 — 누락된 경계 조건, `R76-CAND-05`) | `src/panels/TunnelShell.tsx` `runSessionCheck`이 `createTimeoutSignal`(AbortController + 4초 타이머)을 만든 직후 `fetch(...)`를 try 없이 호출한다. `fetch`가 동기 예외를 던지는 환경(구형 WebView·차단된 전송)에서는 aborts 타이머가 정리되지 않고 예외가 이벤트 핸들러 밖으로 샌다. | `let request: Promise<Response>; try { request = fetch(\`${url}/api/session\`, …) } catch { timeout.clear(); setSessionState('offline'); return; }` 후 `request.then(...).catch(...).finally(() => timeout.clear())`. Bearer 헤더·`cache:'no-store'`·`referrerPolicy:'no-referrer'` 계약 유지. |
| `CDK-R76-06` | P3 (감사 — 누락된 경계 조건, `R76-CAND-06`) | `sdk/local-project-library.ts`의 `buildCopyName(baseName, existingNames)`·`buildLocalCopyProjectId(baseId, existingIds)`·`collectKnownProjectIds(...sources)`가 전달받은 값을 그대로 `for…of`한다 — `null`/비배열 값(손상된 저장 데이터·호출자 실수)에서 `TypeError: … is not iterable`로 사본 만들기/목록 복구가 중단된다. | `Array.isArray(existingNames) ? existingNames : []`, `Array.isArray(existingIds) ? existingIds : []`, `if (!Array.isArray(source)) continue;`로 비배열 값을 안전하게 무시. 정상 배열 동작은 동일. |
| `CDK-R76-07` | 테스트·문서 | `1,570+` 테스트 돌파 · 감사 보고서 · 리뷰 가이드 · 선제 감사 | `tests/codock-round76-deep-audit.test.mjs` 신규(≥21개) → **1,570+ tests**. 기존 테스트 정합성(계약 변경 정규식만, 사유 주석): R73 3곳(01e 타이머 해시·시드 해시·save 인자, 01f PUT 기준선, 04e `crypto.subtle` 허용), R74 1곳(02e 타이머 슬라이스·해시), R75 3곳(04c 슬라이스·시드 해시 인자, 06c 타이머·해시, 07c `crypto.subtle` 허용). 문서: 본 보고서 + 리뷰 가이드 `## ⑭ Round 76` 절. |

### R76에서 다루지 않은 운영 항목

- `R75-CAND-07`: `Deploy Codock Web (Firebase Hosting)` 워크플로우 skipped 지속 — R66~R76 웹 변경이 실사이트 구빌드에 미반영. `.github/workflows/*`는 슬롯2 안전선(무수정) → 배포 트리거/수동 배포는 사용자 결정.
- `R74-CAND-06`(정적 자산 `handleStatic`의 fd 블록 동기 open/fstat/read — 로컬 127.0.0.1·단일 번들)은 기존 감사 결론대로 유지.

---

## 2. 검증 (로컬 + CI)

- `npm run typecheck`: PASS (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- 로컬 성능 실측 (Node v22.15.0, 4MB 픽스처): 원본 4MB 문자열 `sha256Hex` 125.0ms → `sha256HexAsync` 평균 **4.5ms**(첫 호출 11.6ms). 4MB 프로젝트 `computeTunnelProjectContentHash` 79.9ms → `computeTunnelProjectContentHashAsync` **16.3ms**(정규화 `JSON.stringify` 6ms + `TextEncoder` + 비동기 다이제스트), 해시 메모 히트 **0.0005ms** — 동일 스냅샷 재해시(오프라인 백오프·저장 후 기준선·로드 직후 첫 타이머) 비용 제거.
- `npm run build:electron`: PASS
- `node --test tests/*.test.mjs` (node v22.15.0): **PASS · 0 fail** — 신규 `tests/codock-round76-deep-audit.test.mjs` 포함(기존 1,549개 회귀 없음, 세부 수치는 `evidence/codock_slot2_gemini_r76_2026-12-27/SUMMARY.md`)
- 기존 테스트 정합성 갱신(계약 변경에 따른 정규식만, 사유 주석 포함):
  - `tests/codock-round73-deep-audit.test.mjs`: CDK-R73-01e(슬라이스 5600자·비동기 메모 해시 리졸버·시드 해시 인자·`snapshot` 저장), CDK-R73-01f(PUT 200 기준선 `resolveTunnelProjectHashSync`), CDK-R73-04e(`crypto.subtle` 허용 — Node/SDK `import` 금지·순수 JS 폴백 확인으로 대체)
  - `tests/codock-round74-deep-audit.test.mjs`: CDK-R74-02e(슬라이스 5600자·비동기 메모 해시)
  - `tests/codock-round75-deep-audit.test.mjs`: CDK-R75-04c(슬라이스 5600자·`newProjectSeed: seed, newProjectSeedHash`), CDK-R75-06c(타이머 `snapshot` 캡처·메모 해시), CDK-R75-07c(`crypto.subtle` 허용)
- `npm run build`(Vite 웹 번들): 로컬 샌드박스는 2GB 데이터 ulimit으로 Vite 단계 불가 → CI `Typecheck & Web BDM` 잡이 검증
- PR #220 CI 3/3(`Typecheck & Web BDM`, `Desktop (Linux-x64)`, `Desktop (Windows-x64)`) 및 머지 후 `main` CI 3/3 PASS — 증거: `evidence/codock_slot2_gemini_r76_2026-12-27/SUMMARY.md`

## 3. 불변 계약 (Immutable Contracts) — 모두 통과

- `src/utils/googleDriveSync.ts` 134·402행 `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 원형·행번호 유지 (`CDK-R37-03`)
- 공개 픽스처 2종 SHA-256 불변 (`bridge-e2e-app.flutter.BDM` `82293af8…3597`, `smoke-app.flutter.BDM` `afeb5ee3…fbfb8`)
- `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS(macOS·Linux·Windows) 유지
- 추가 라인 새 빈 `catch` 0건 · lookbehind 0건 · 터널 세션 토큰 메모리 전용(`tunnelTokenRef`), 해시·메모에는 프로젝트 내용 해시(64-hex)만 보관
- `sdk/tunnel-project-sync.ts`는 계속 순수 모듈(no DOM / no Node imports) — WebCrypto는 `globalThis.crypto?.subtle`만 선택적으로 사용, 없으면 동기 순수 JS `sha256Hex` 폴백

## 4. 변경 파일

- 수정: `sdk/tunnel-project-sync.ts`, `sdk/local-project-library.ts`, `electron/cli/tunnelEditorServer.ts`, `src/panels/TunnelShell.tsx`, `src/panels/AntigravityPanel.tsx`, `src/App.tsx`, `docs/codock_user_review_guide_2026-12-26.md`
- 신규: `tests/codock-round76-deep-audit.test.mjs`, `audit/codock_deep_audit_round76_2026-12-27.md`
- 기존 테스트 정합성(계약 변경): `tests/codock-round73-deep-audit.test.mjs`, `tests/codock-round74-deep-audit.test.mjs`, `tests/codock-round75-deep-audit.test.mjs`
- 증거(작업공간): `evidence/codock_slot2_gemini_r76_2026-12-27/` · `evidence/codock_r76_preaudit_2026-12-27.md`
