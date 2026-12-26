# Codock Studio Round 69 Deep Audit & Feature Report (2026-12-27) — v0.9.8 · Flutter iOS · CLI Reverse Tunnel

- **Repository**: `hiJiwho/Codock`
- **Base Commit**: `main@c81faa0ba950de75a23d134537dca05037183784` (PR #210 / Round 68 squash merge, `1,336/1,336 PASS`, 164 suites)
- **Working Branch**: `feat/codock-round69-v098-ios-tunnel`
- **Version**: `package.json` `0.9.7` → **`0.9.8`** (통일)
- **Test Baseline → Result**: `1,336 / 1,336` PASS (164 suites) → **`1,366 / 1,366` PASS** (`165` suites, `+30` new tests — `tests/codock-round69-deep-audit.test.mjs`, **1,360+ 목표 달성**; 후속 PR에서 Bo-dock SDK 라이브/전환 URL 매핑 테스트 2개 추가)
- **Scope**: (1) 버전 0.9.8 통일, (2) Flutter `iOS` 내보내기 타깃(Flutter `web` 타깃 제외), (3) CLI 역방향 터널(`codock edit --tunnel`) + `codock.753210.xyz` 셸(`?tunnel=...#token=...`), (4) 두 사용자 흐름·GitHub Actions/정적 배포 가이드·Bo-dock SDK URL 참조 스키마, (5) R69 선제 감사 후보(`R69-CAND-01`, `R69-CAND-02`, `R69-CAND-03`) 정리.

---

## 1. Round 69 결과 요약 (`CDK-R69-01..09`)

| ID | 영역 | 조치 내역 |
| --- | --- | --- |
| `CDK-R69-01` | 버전 `0.9.8` 통일 | `package.json`, `package-lock.json`(루트 + `packages[""]`), `examples/bodock-sdk/codock-sdk.json` `minCodockVersion`, `README.md`, `docs/codock_user_review_guide_2026-12-26.md`를 `0.9.8`로 통일. 버전 가드 테스트 3종(`p1a`, `p1b`, `cdx11`)을 `0.9.8`로 동기화. 기존 `v0.5.1` 릴리스/태그는 보존하고 새 `v0.9.8` 릴리스는 태그 푸시 또는 `workflow_dispatch(publish_release=true)`로 준비(절차 문서화). `.github/workflows/*`는 수정하지 않음. |
| `CDK-R69-02` | Flutter `iOS` 내보내기 타깃 | `scripts/build-flutter-local.mjs`: `--target ios` 추가(`windows|macos|linux|apk|ios`, `web` 제거), iOS 빌드는 `--no-codesign`, macOS 외 플랫폼은 명확한 "iOS 빌드는 macOS + Xcode가 필요합니다 + GitHub Actions build-ios" 안내/실패, macOS는 Xcode + CocoaPods 점검. `src/panels/ExportModal.tsx`: 내보낸 zip의 `.github/workflows/build.yml` 템플릿에 `build-ios`(`runs-on: macos-latest`, `flutter create --platforms=ios . && flutter pub get && flutter build ios --release --no-codesign`, `app-ios.zip` 아티팩트) 잡 추가, 워크플로우 이름 `(Android · iOS · Windows · macOS)`, `build-local.sh`의 `ios` 타깃/`--no-codesign`/CocoaPods 점검, `BUILD_LOCAL.md`·`build-local.ps1` iOS 안내, UI 카드에 `data-testid="codock-export-flutter-ios-notice"` 공지("iOS 빌드는 macOS + Xcode가 필요합니다") 추가. `docs/FLUTTER_LOCAL_BUILD.md` iOS 절차/산출물 문서화. Flutter **web 타깃은 템플릿에서 제외**(사용자 지시). |
| `CDK-R69-03` | CLI 역방향 터널 + 코독 사이트 껍데기 | 신규 `sdk/tunnel-shell.ts`(공용 검증/URL/CSP/Host·Origin 규칙), 신규 `electron/cli/tunnelEditorServer.ts`(`TunnelEditorServer`: `127.0.0.1` 전용 바인딩, 기본 포트 `47821`, 세션별 `cdk_<36 hex>` Bearer 토큰 + `timingSafeEqual`, Host/Origin 검증, `dist/` 웹 에디터 정적 서빙 + 경로 탐색/심볼릭 링크 차단, `/api/session`·`/api/project` Bearer 보호, `/api/mcp` 없음(404), CSP `frame-ancestors https://codock.753210.xyz https://edit.codock.753210.xyz` + `X-Frame-Options` 미설정), `sdk/codock-cli.mjs`에 `codock edit [dir] [--tunnel] [--port N]` 명령 추가(`--tunnel` 명시 시에만 `CloudflareTunnelManager` Quick Tunnel 실행, 출력 형식 `https://codock.753210.xyz/?tunnel=<encoded-trycloudflare-url>#token=<세션토큰>` — 토큰은 fragment만), 사이트 껍데기 `src/panels/TunnelShell.tsx` + `src/main.tsx` 마운트(`?tunnel=`일 때만 셸 렌더: 주소 검증(`https://<단일 라벨>.trycloudflare.com`만 허용) + 전체 화면 iframe + 모바일 레이아웃 + 명확한 한국어 오류 카드 + "웹 셸에는 MCP가 없습니다" 안내). |
| `CDK-R69-04` | (`R69-CAND-01`) `extractZipFileToDir` 심볼릭 링크 TOCTOU | `electron/exporters/electronExporter.ts`: 사전 `lstat`+unlink 후 경로 기반 `writeFile(dest)`/`createWriteStream(dest)`를 제거하고, 대상 파일을 `O_WRONLY|O_CREAT|O_TRUNC|O_NOFOLLOW`로 **한 번만 open** → `fstatSync`로 `isFile()` + `nlink === 1` 검증 → `createWriteStream('', { fd: destFd, autoClose: true })`로 스트림 연결(0바이트 엔트리도 같은 fd 경로). `ELOOP`는 `ZIP 항목 대상이 심볼릭 링크입니다` 오류로 안전 실패. `tests/electron-exporter-zip-method-guard.test.mjs`를 새 패턴에 맞춰 동기화. |
| `CDK-R69-05` | (`R69-CAND-03`) `StringDecoder` flush 패리티 | `electron/mcp/tunnelManager.ts`(`stderrDecoder.end()`/`stdoutDecoder.end()`, R68-05 반영분)와 `electron/cli/antigravityBridge.ts`(`close` 핸들러의 `stdoutDecoder.end()`/`stderrDecoder.end()`)를 실파일 대조로 확인하고 회귀 테스트 고정. |
| `CDK-R69-06` | (`R69-CAND-02`) `escapeInlineScript` 문자군 패리티 | R68 `CDK-R68-03`에서 반영된 `escapeInlineScript`(Bidi `\u202a-\u202e`, `\u2066-\u2069`, 제로폭 `\u200b-\u200f`, `\u202f`, `\ufeff`, DEL/C1 `\u007f-\u009f`) 동작을 회귀 테스트로 고정(원문 문자 미포함, `\uXXXX` 이스케이프 확인). |
| `CDK-R69-07` | 두 사용자 흐름 문서화 + GitHub Actions/정적 배포 가이드 + `bodock-sdk` URL 참조 스키마 | 신규 `docs/TWO_USER_FLOWS_AND_DEPLOY.md`: 흐름 ① 데스크톱(로컬 앱/CLI 터널→AI 편집→로컬 빌드) vs 흐름 ② 웹/폰(AI 환경 CLI 설치→터미널 주소→브라우저 편집→GitHub Actions 빌드), `.github/workflows/build.yml` 4개 잡(`build-android`/`build-ios`/`build-windows`/`build-macos`), 정적 배포(웹 배포 번들·Firebase Hosting), 보안 경계 표. `sdk/codock-sdk-extension.ts`에 `BODOCK_SDK_REPO_URL`·`BODOCK_SDK_MANIFEST_PATH`·`BodockSdkUrlReference`·`buildBodockSdkUrlReference()` 추가(`https://github.com/hiJiwho/bodock-sdk` → `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/HEAD/codock-sdk.json`), `BODOCK_SDK_LIVE_RAW_BASE`/`BODOCK_SDK_PLANNED_RAW_BASE`/`resolveBodockSdkAssetUrls()` 추가 — **지금 살아있는 URL** `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.js`(`.mjs`/`.d.ts`/`bodock-cli.mjs`) → **리포 생성 후 전환 예정** `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.js` 매핑을 두 문서(`docs/TWO_USER_FLOWS_AND_DEPLOY.md` §4.1, `docs/codock_sdk_guide.md` §5.1)에 명시. `docs/codock_sdk_guide.md`에 스키마 표 추가. |
| `CDK-R69-08` | 문서 동기화 | `docs/codock_user_review_guide_2026-12-26.md`에 Round 69(`c81faa0`, PR #210, `0.9.8`, `feat/codock-round69-v098-ios-tunnel`) 기준·iOS 안내·터널 셸·릴리스 절차를 추가(기존 R67/R68 기준 문자열과 `⌘`/`8,192자`/`Quick 전체 / Named UI만` 회귀 문구 보존). `README.md`에 역방향 터널·iOS·두 흐름 문서 링크 반영. |
| `CDK-R69-09` | 테스트 | 신규 `tests/codock-round69-deep-audit.test.mjs` — **30개** 테스트 추가(`1,336 + 30 = 1,366`) — 버전 0.9.8, iOS 타깃(스크립트 실행·템플릿·UI 공지·문서), `tunnel-shell` 검증/URL 형식(fragment 토큰)/CSP/Host·Origin, `TunnelEditorServer` 실 HTTP 동작(정적 서빙·401/403/404/405/503·경로 탐색 차단·터널 Host 허용·MCP 없음), CLI `edit` 인자 검증, 셸 컴포넌트/`main.tsx`, `extractZipFileToDir` 심볼릭 링크 거부(런타임), `StringDecoder`/`escapeInlineScript`, 문서·SDK URL 참조(라이브 vs 전환 매핑 포함), 감사 보고서, 불변 계약, 크로스플랫폼, 빈 catch 금지 회귀. |

---

## 2. R69 선제 감사 후보 정리 (`evidence/codock_r69_preaudit_2026-12-27.md`)

| 후보 | 결과 | 비고 |
| --- | --- | --- |
| `R69-CAND-01` | **해소 (`CDK-R69-04`)** | `extractZipFileToDir` `O_NOFOLLOW` + `fstatSync` 오픈-후-검증 |
| `R69-CAND-02` | **확인·고정 (`CDK-R69-06`)** | `escapeInlineScript` Bidi/제로폭/C1 패리티는 R68에서 반영 완료 — 회귀 테스트로 고정 |
| `R69-CAND-03` | **확인·고정 (`CDK-R69-05`)** | `tunnelManager.ts`·`antigravityBridge.ts` 모두 `.end()` flush 확인 — 회귀 테스트로 고정 |
| `R69-CAND-04` | 확인 | R67 보고서는 이력 불변 유지, R68 보고서 정오표와 정합. R52~R67 문서 회귀 테스트 전수 통과 |
| `R69-CAND-05` | 실기 재검증 항목(슬롯 4) | macOS 실기 `npm test`는 슬롯 4 담당 |

---

## 3. 불변 계약 (Immutable Contracts)

- `src/utils/googleDriveSync.ts` **134행·402행** `console.warn('[googleDriveSync] OAuth broker did not echo state; allowing login during transition');` 유지 (`CDK-R37-03`).
- 공개 픽스처 2종 SHA-256 불변:
  - `tests/fixtures/bridge-e2e-app.flutter.BDM`: `82293af8ce6b178b7fbb1693ba9a4154404043135f6eaf01050012e0a1983597`
  - `tests/fixtures/smoke-app.flutter.BDM`: `afeb5ee31c0883e5aff71653a392c8a7c7d5b2773e7b4271c9ba4261983fbfb8`
- 금지 파일(`firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/`, `.github/workflows/*`) 무수정.
- 크로스플랫폼(macOS·Linux·Windows) 지원 유지: `build.yml`의 `build-macos`, `macConfig`, `ALL_PLATFORMS`, `darwin-arm64` 무변경.
- 새 빈 `catch` 0건, lookbehind 정규식 0건.

---

## 4. 검증 결과

- `npm run typecheck`: PASS
- `npm test`: **`1,366 / 1,366` PASS** (165 suites, 0 fail) — 신규 `tests/codock-round69-deep-audit.test.mjs` 30개 포함
- `npm run build` / `npm run build:web`: CI(Typecheck & Web BDM) PASS — 로컬 샌드박스는 2GB 데이터 ulimit으로 Vite 번들 단계만 불가하여 CI가 검증
- PR CI 3/3 및 머지 후 `main` CI 3/3 PASS (증거: `evidence/codock_slot2_gemini_r69_2026-12-27/SUMMARY.md`)
