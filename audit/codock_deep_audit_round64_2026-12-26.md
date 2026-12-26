# Codock Studio Round 64 Deep Cross-Audit Report (2026-12-26)

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@f2d39b7b173d2be9d81ca5389d29ebd1be11982e` (PR #205 / Round 63 squash merge, CI run `51940206673` 3/3 PASS)
- **Working Branch**: `feat/codock-round64-deep-audit`
- **Test Baseline → Target**: `1,193 / 1,193` PASS (159 suites) → **`1,220 / 1,220` PASS** (160 suites, `+27` new tests, `0` regressions)
- **Audit Scope**: 10-track parallel deep cross-audit — (1) Round 63 교차검증, (2) Build/Packaging/CI, (3) Core Security/ReDoS & Shared Project ID Rules, (4) Electron Main/Exporters/Guards/Updater, (5) Network/Tunnel/MCP/P2P, (6) Editor/Canvas/Blockly, (7) UI A11y/Modals/Error Redaction, (8) SDK/Web BDM/Drive Sync/Autosave/Resilience, (9) Tests/Fixtures, (10) Docs/Review Guide.

---

## 1. Round 63 교차검증 (`CDK-R63-01..09`)

| ID | 대상 영역 | R63 수정 유지 여부 | R63 교차검증 발견 및 R64 후속 조치 |
| --- | --- | --- | --- |
| `CDK-R63-01` | `scripts/run-vite-build.mjs`, `.github/workflows/build.yml`, `scripts/pack-self-bdm.mjs` | **PASS** | `tokenizeNodeOptions()` `\"` 이스케이프, macOS BSD `mktemp`(`cf-tgz.XXXXXX`), `pack-self-bdm.mjs` `lstatSync` TOCTOU `try/catch` 모두 실파일 정상 유지 확인. |
| `CDK-R63-02` | `sdk/asset-utils.ts`, `sdk/bdm-manifest.ts` | **RESIDUAL EDGE → R64 보완** | `foldAsciiLower()`(U+0130 길이 보존), 4문자 base64 패딩, `manifest.name`/문자열 `developer` 제어·Bidi 검증 유지. 잔여 엣지: `asset-utils.ts:530-536`에서 EOF 쪽 2048자 이후 닫는 따옴표가 있을 때 `out.indexOf(quote, valStart)`가 파일 끝까지 반복 스캔되는 엣지 발견 → **`CDK-R64-01`에서 `Math.min(n, valStart + 2049)` 상한 루프로 보완**. |
| `CDK-R63-03` | `electron/main.ts`, `electron/exporters/electronExporter.ts` | **RESIDUAL EDGE → R64 보완** | `resolveSafeWorkspaceDir`/`shell:openPath` raw 경로 선행 검증 및 `ensureCachedRuntimeInner` `pathPresentNoFollow` 유지. 잔여 엣지: `electronExporter.ts:2445`가 여전히 `fs.existsSync(cachePlatformDir)`를 사용해 끊어진 심볼릭 링크를 미탐 → **`CDK-R64-05`에서 모듈 스코프 `pathPresentNoFollow`로 통일**. |
| `CDK-R63-04` | `electron/mcp/tunnelManager.ts`, `electron/mcp/mcpServer.ts`, `sdk/p2p-mcp-transport.ts` | **PASS** | `>2048B` 행 tail 폐기, `_eyJ`/`-eyJ`/`api[_-]?key`/`Bearer%20`/`_cdk_` 마스킹, `mcpServer.start()` catch 마스킹, `acceptAnswer()` `opGen` 가드 모두 정상 유지 확인. (추가로 `CDK-R64-06`에서 `--tunnel-token`, `TUNNEL_TOKEN:`, 미종결 `"token": "` 파편 마스킹 보강.) |
| `CDK-R63-05` | `src/builder/components/FreeCanvas.tsx`, `src/App.tsx` | **PASS** | `lastCommitted*` 비교 no-op `setProp` 생략, Escape `stopPropagation`+`stopImmediatePropagation?.()`, Ctrl+S `.code-editor-stage` blur 제외 모두 정상 유지 확인. |
| `CDK-R63-06` | `src/utils/errorRedaction.ts`, `src/utils/useBackdropDismiss.ts`, 모달 5곳 | **PASS (확장 적용)** | 공용 `errorRedaction.ts`(lookbehind 0건) 4곳 공유 및 `useBackdropDismiss.ts` 5곳 적용 정상 유지. 잔여 구 패턴 모달 백드롭 1곳(`BlocklyWorkspace.tsx:795-799`)을 **`CDK-R64-04`에서 `useBackdropDismiss`로 통일**. |
| `CDK-R63-07` | `sdk/codock-sdk.ts`, `sdk/ir-core.ts`, `src/utils/googleDriveSync.ts` | **RESIDUAL EDGE → R64 보완** | `ui.onClick`/`onChange` `() => void` 타입, C1/Bidi/surrogate/스킴 가드, `safeDartImageUrl` 정상 유지. 잔여 엣지: `googleDriveSync.ts:500` `sanitizeDriveErrorDetail`이 `=`만 매칭하고 `:`를 누락 → **`CDK-R64-06`에서 `[:=]`로 패리티 정렬(402행 하단, 불변 행 무영향)**. |
| `CDK-R63-08` | `audit/codock_deep_audit_round63_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md` | **PASS** | R63 보고서 및 리뷰 가이드 정합성 확인 완료 (`CDK-R64-08`에서 R64 기준으로 최신화). |
| `CDK-R63-09` | `src/utils/googleDriveSync.ts:134,402`, 공개 픽스처 2종 | **PASS** | 134행·402행 원형 및 픽스처 2종 SHA-256 불변 확인. |

---

## 2. Round 64 Findings & Fixes (`CDK-R64-01..09`)

| ID | 심각도 | 대상 파일 | 발견된 결함 / 엣지 케이스 | 조치 내용 |
| --- | --- | --- | --- | --- |
| `CDK-R64-01` | **P2** | `sdk/bdm-manifest.ts`, `sdk/codock-sdk-extension.ts`, `sdk/asset-utils.ts` | (1) 프로젝트 ID 정규화 규칙이 호출처마다 분산·이탈하고 `BDM_ID_REGEX`가 `codock-sdk-extension.ts`에 중복 정의됨. (2) `validateBdmManifest`가 `widget.name`/`widgets[].name`의 제어·Bidi·서로게이트 문자를 검사하지 않음. (3) R63-02 잔여 엣지: `asset-utils.ts` `url("` 스캔이 EOF 2048자 이후 닫는 따옴표가 있을 때 반복 `indexOf`로 O(N²) 가능. | `BDM_ID_REGEX`를 `sdk/bdm-manifest.ts`에서 export하고 공용 `normalizeProjectId(raw, options)`(kebab-case, 2~64자, 선행/후행 하이픈 제거, `sys-`/`mod-`·`isCodockSelfModule` 회피) 신설. `codock-sdk-extension.ts` 중복 정규식 제거, `widget.name`/`widgets[].name` 제어·Bidi 검증 추가, `asset-utils.ts` 따옴표 스캔을 `Math.min(n, valStart + 2049)` 상한 루프로 엄격 선형화. |
| `CDK-R64-02` | **P2** | `electron/mcp/mcpServer.ts` | (CAND-01) `createDefaultProject`의 `folderName.toLowerCase().replace(/[^a-z0-9._-]/g, '-')`가 한글(`급식앱`→`---`), 공백(`학교 프로젝트 2026`→`--------2026`), `_`/`.`(`.config`), 1자(`a`), 65자+, 예약 ID(`codock`/`sys-`/`mod-`)에서 `BDM_ID_REGEX`를 위반해 export 시 `INVALID_MANIFEST` 실패. (CAND-02) `tsCode` 템플릿에 `${folderName}`을 무이스케이프 보간해 `Bob's App` 등에서 JS 구문 오류 발생. | `normalizeProjectId(folderName, { fallback: 'my-bodock-app' })` 적용으로 모든 폴더명에서 `BDM_ID_REGEX`·비예약 ID 보장. `tsCode` 토스트 메시지를 `JSON.stringify(\`${folderName} 준비 완료!\`)` + `\u2028`/`\u2029` 이스케이프로 안전 보간. |
| `CDK-R64-03` | **P2** | `src/panels/HomeScreen.tsx`, `tests/homescreen-safe-id-date-perf.test.mjs` | (CAND-03) `sanitizeHomeProjectId(rawName)`에 (1) 64자 상한 없음, (2) 2자 미만 미보정(`x`→`x`), (3) `isCodockSelfModule`(`codock`/`codock-*`/`co-dock`) 회피 없음 및 한글 기본값 `'codock-app'` 자체가 `isCodockSelfModule`에 걸려 Store PR 차단. | `sanitizeHomeProjectId`를 공용 `normalizeProjectId(rawName, { fallback: 'class-app' })`에 위임하고 기존 소스 정규식 테스트를 공용 헬퍼 위임 계약에 맞춰 동기화. |
| `CDK-R64-04` | **P2** | `src/logic/BlocklyWorkspace.tsx` | (CAND-04) `.codock-sdk-modal-backdrop`이 `src/` 내 마지막 잔여 구 패턴(`onClick` 내 `ev.target === ev.currentTarget`)을 사용해 입력창 텍스트 드래그 선택 후 백드롭에서 포인터를 떼면 모달이 닫히고 입력값이 유실됨. | R63 공용 훅 `useBackdropDismiss(() => { if (!extLoading) setExtModalOpen(false); }, extModalOpen && !extLoading)`으로 통일(`src/` 전체 모달 백드롭 100% 통일 완료). |
| `CDK-R64-05` | **P3** | `electron/exporters/flutterBdmExporter.ts`, `electron/exporters/electronExporter.ts` | (CAND-05) `buildEvcPkgName`이 `sanitizeDartPackageName`을 중복 구현하면서 64자 상한 및 Dart/Flutter/Windows 예약어(`flutter`, `test`, `http`, `con`, `nul` 등) 회피가 누락됨. (R63-03 잔여) `electronExporter.ts:2445`가 `fs.existsSync(cachePlatformDir)`로 끊어진 심볼릭 링크를 미탐. | `buildEvcPkgName`을 `sdk/flutter-pubspec.ts`의 `sanitizeDartPackageName`에 위임(export 포함). `pathPresentNoFollow`(`fs.lstatSync`)를 모듈 스코프로 승격해 `ensureCachedRuntimeInner`와 `exportElectronApp` 양쪽 모두에서 사용. |
| `CDK-R64-06` | **P3** | `sdk/web-bdm-browser.ts`, `electron/mcp/tunnelManager.ts`, `src/utils/googleDriveSync.ts`, `src/main.tsx`, `tests/track-ca-blockly-assets-sweep.test.mjs` | (CAND-06) `wrangler.toml` `name`에 후행 하이픈(`2026---`)·64자 ID가 그대로 들어가 Cloudflare Workers 이름 규칙(≤63자, 하이픈 시작/종료 금지) 위반 가능. 추가로 `tunnelManager`의 `--tunnel-token`/`TUNNEL_TOKEN:`/미종결 `"token": "` 파편, `googleDriveSync:500`의 `:` 구분자(R63-07 잔여), `main.tsx` `getDerivedStateFromError`의 state 저장 전 마스킹 패리티 보완 필요. | `sanitizeWranglerWorkerName` 신설·적용(≤63자, 선행/후행 하이픈 제거, 빈 값 `'codock-app'`). `tunnelManager.ts` 3종 마스킹 확장, `googleDriveSync.ts:500` `[:=]` 정렬(134·402행 불변), `main.tsx` `msg = redactErrorText(msg)` 적용. |
| `CDK-R64-07` | **P3** | `scripts/pack-self-bdm.mjs` | `public/blockly/media/` 패키징 시 충돌 검사(`seenZipPathsLower`)는 NFC 정규화를 수행했으나 실제 ZIP 엔트리 경로(`zipEntryPath`)는 원시 `readdirSync` 문자열을 사용해 macOS(NFD)·Linux(NFC) 간 비ASCII 파일명 결정성 차이 가능. | `const entry = rawEntry.normalize('NFC')`로 실제 ZIP 엔트리 경로도 NFC 정규화하여 크로스 OS 결정성 보장. |
| `CDK-R64-08` | **Docs** | `audit/codock_deep_audit_round64_2026-12-26.md`, `docs/codock_user_review_guide_2026-12-26.md`, `tests/codock-round52..63-deep-audit.test.mjs` | Round 64 감사 보고서 작성, 리뷰 가이드 최신화(`f2d39b7b` / PR #205 / `1,193` → `1,220 tests`), R52~R63 문서 회귀 정규식 동기화 필요. | R64 보고서 신규 작성(R63 교차검증 표 포함), 리뷰 가이드 3행·128행 갱신, R52~R63 테스트 12개 파일 정규식 동기화 완료. |
| `CDK-R64-09` | **Tests / Invariants** | `tests/codock-round64-deep-audit.test.mjs` | R64 신규 수정(`CAND-01..06`, R63 잔여 엣지, 마스킹·NFC·불변 계약)에 대한 실행형 회귀 테스트 및 1,215+ 테스트 목표 달성 필요. | Windows CRLF/경로/타임아웃 안전 회귀 테스트 **27건** 추가 → 총 **1,220/1,220 PASS** (160 suites, 회귀 0건, 1,215+ 목표 초과 달성). |

---

## 3. Verified Clean 영역

- **Core Security & ReDoS (Track ③)**: `sdk/bdm-manifest.ts`, `sdk/asset-utils.ts`, `sdk/ir-core.ts`, `sdk/web-bdm-browser.ts`, `src/utils/errorRedaction.ts` 전 파일 lookbehind 정규식 0건(Safari/WebKit 호환). 주요 보안 정규식(`nodeGlobalsRe`, `UNSAFE_SVG_MARKUP_RE`, `SAFE_IMAGE_DATA_URI_RE`, `concatRe`) 실측 선형성 확인(≤4.3ms). 프로토타입 오염·경로 순회·Windows 예약 장치명 방어 정상.
- **Electron Main / Security Guards / Preload / Updater (Track ④)**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `preload-preview.ts` 최소 노출(`windowControls` 전용), `requireMainSender`·`isPathWithinAllowedRoots`·`terminateProcessTree`(`pid <= 1` 차단)·`updater.ts`(기본 비활성, downgrade 차단) 정상.
- **Network / WebRTC P2P / MCP / Named Tunnel (Track ⑤)**: `p2p-mcp-protocol.ts` JSON 중복 키/깊이 16 제한·SDP/ICE 엄격 검증, `p2p-mcp-transport.ts` `opGen`·rate limit·nonce replay 방어, `named-tunnel-config.ts` O(N) 다중 인코딩 토큰 마스킹, `mcpServer.ts` SHA-256 `timingSafeEqual`·Host/Origin/5MB 본문 제한 정상.
- **Editor / Canvas / A11y (Tracks ⑥·⑦)**: `useModalA11y.ts` 모달 스택·IME(`isComposing || keyCode === 229`)·포커스 복원, `App.tsx`/`CraftCanvas.tsx`/`FreeCanvas.tsx`/`CodeEditor.tsx` 3모드·분할뷰·세션 격리·모달 중 단축키 차단 정상.
- **Sync / SDK / Resilience (Track ⑧)**: `googleDriveSync.ts` 15초 타임아웃·충돌 감지(`DriveConflictError`)·401 세션 정리, `project-resilience.ts`/`autosaveHelper.ts` 백업·격리 복구, `flutter-pubspec.ts`·`conversion-rules.ts`·`starter-templates.ts` 정상.
- **Build / CI (Track ②)**: `pack-self-bdm.mjs` 고정 DOS 타임스탬프(`1980-01-01T00:00:00.000Z`)·`createFolders: false`·원자적 쓰기, `build.yml` 최소 권한(`contents: read`)·HTTPS/TLS1.2·SHA-256 fail-closed 검증 정상. *(참고 권고: 향후 CI 공급망 강화 시 `build.yml`의 `npm install`→`npm ci`, 액션 SHA 핀닝, `cloudflared` 태그 핀닝 검토 가능.)*

---

## 4. 빌드 및 테스트 검증 결과

- `npm run typecheck`: **PASS** (`tsc --noEmit && tsc -p tsconfig.electron.json --noEmit`)
- `npm test`: **PASS** (`1,220 / 1,220` PASS, 160 suites, 0 fail, 0 regressions)
- `npm run build:web`: **PASS**
- `npm run build` (환경변수 없이): **PASS**

---

## 5. 불변 계약(Immutable Contracts) 검증

1. `src/utils/googleDriveSync.ts` **134행 & 402행** 원형 유지 (`CDK-R37-03`):
   - `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` — **VERIFIED (line 134 & line 402 exact match)**
2. 공개 픽스처 2종 SHA-256 불변:
   - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597` — **MATCH**
   - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8` — **MATCH**
3. 금지 파일 무수정 (`git diff` 0건): `firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/`, Bodock 관련 파일·워크플로·릴리스/배포 설정 일체 무수정 확인.
