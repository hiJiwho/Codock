# Codock Studio 사용자 전체 피드백용 릴리스 체크리스트 (2026-12-26)

- **대상 버전 / 기준**: `main` (`cbeb68ed`, PR #209, `package.json` `0.9.7`, 1,306 tests) 기반 Round 68 전방위 심층 교차감사 · R67 교차 검증 · 테스트 1,330+ 돌파 (`feat/codock-round68-deep-audit`, 1,336 tests)
- **Round 69 기준 (v0.9.8)**: `main` (`c81faa0`, PR #210, `package.json` `0.9.8`, 1,336 tests) 기반 버전 `0.9.8` 통일 · Flutter iOS 내보내기 타깃 · CLI 역방향 터널(`codock edit --tunnel`) + `codock.753210.xyz` 셸(`?tunnel=...#token=...`) · 두 사용자 흐름/GitHub Actions 가이드 (`feat/codock-round69-v098-ios-tunnel`, 1,360 tests)
- **검증 상태 표기**:
  - `검증됨(테스트/코드 근거)`: 정적 코드 대조 및 `npm test` 단위/회귀 테스트 통과 확인
  - `실기 확인 필요`: 실제 브라우저·Electron 데스크톱 앱에서 클릭·네트워크·카메라·OS 다이얼로그 직접 확인 필요

---

## 한눈에 보는 7대 시나리오 요약

| # | 시나리오 | 웹 에디터 | Electron 데스크톱 | 검증 구분 |
| :-: | --- | :-: | :-: | --- |
| ① | 3모드(블록·코드·바이브) 전환 및 편집 보존 | 지원 | 지원 | `검증됨(테스트/코드 근거)` + `실기 확인 필요` |
| ② | JS/TS `Node.js 사용` 토글 분기 & Flutter 내보내기 분기 | 분기 UI 지원 | 전체 지원 | `검증됨(테스트/코드 근거)` + `실기 확인 필요` |
| ③ | 블록 툴박스 `+ 확장(SDK) 추가` (GitHub URL 임포트) | 지원 | 지원 | `검증됨(테스트/코드 근거)` + `실기 확인 필요` |
| ④ | MCP WebRTC P2P 연결 (QR · 복사 · 원클릭 붙여넣기 · Answer) | 지원 | 지원 | `검증됨(테스트/코드 근거)` + `실기 확인 필요` |
| ⑤ | Named Tunnel 고급 설정 & Quick Tunnel 게스트 모드 | Named UI만 | Quick 전체 / Named UI만 | `검증됨(테스트/코드 근거)` + `실기 확인 필요` |
| ⑥ | `ExportModal` 전 타깃 버튼 · 안내 · `Esc` 닫기 | 웹 타깃 지원 | 전체 지원 | `검증됨(테스트/코드 근거)` + `실기 확인 필요` |
| ⑦ | 홈 다운로드 섹션 (Windows / Linux / 웹 에디터) | 지원 | 지원 | `검증됨(테스트/코드 근거)` + `실기 확인 필요` |

---

## ① 3모드(블록 / 코드 / 바이브) 전환 · 편집 보존

- **사전 조건**: 웹 에디터 및 Electron 데스크톱 공통
- **단계별 클릭 시나리오**:
  - [ ] 홈 화면 `코딩 방법`에서 `블록 코딩` / `직접 코드` / `바이브 코딩(AI)` 중 하나를 선택해 프로젝트 진입 (`실기 확인 필요`)
  - [ ] 스튜디오 상단 탭 `1. UI 설계` (`⌘1` / `Ctrl+1`) ↔ `2. 블록 코딩` (`⌘2` / `Ctrl+2`) ↔ `3. TS 코드` (`⌘3` / `Ctrl+3`) ↔ `분할` (`⌘4` / `Ctrl+4`)을 클릭·단축키로 전환 (`실기 확인 필요`)
  - [ ] `3. TS 코드`에서 코드를 직접 수정한 뒤 `2. 블록 코딩`으로 이동해 블록 편집 시 덮어쓰기 확인창이 표시되는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] `ui.json` 탭에서 의도적으로 잘못된 JSON을 입력한 뒤 탭 전환 후에도 초안이 보존되고 `유효한 ui.json으로 되돌리기` 버튼이 동작하는지 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] 손상되거나 2 MB를 초과한 블록 XML 복구 시 `원본 XML 복사` 버튼으로 원본을 복사할 수 있는지 확인 (`검증됨(테스트/코드 근거)`)
- **기대 결과 (성공 기준)**: 탭 전환 시 편집 내용이 유실되지 않고, 분할 뷰에서 Monaco 에디터가 정상 리레이아웃되며, `ui.json` 초안 및 원본 XML 복구 경로가 정상 동작합니다.
- **알려진 제한 · 주의사항**:
  - Monaco 로딩이 18초를 초과하면 자동으로 `경량 모드`(`<textarea>`)로 폴백되며 `Monaco 다시 시도` 버튼으로 재시도할 수 있습니다.
  - 상단 탭은 4종(`1. UI 설계` / `2. 블록 코딩` / `3. TS 코드` / `분할`)이며, `바이브 코딩(AI)`은 우측 AI 독(`MCP` / `Antigravity`)과 연동됩니다.

---

## ② JS/TS `Node.js 사용` 토글 분기 & Flutter 내보내기 분기

- **사전 조건**:
  - 토글 및 UI 분기: 웹·Electron 공통
  - `.flutter.BDM` 실제 컴파일 및 Electron 독립 앱 패키징: Electron 데스크톱 전용
- **단계별 클릭 시나리오**:
  - [ ] 홈 화면에서 `JS/TS: Node.js 사용 (Electron 전용)` 체크박스를 **ON**으로 전환 → 배지가 `Electron 전용`으로 바뀌고 `.web.BDM` 카드가 비활성화되는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] 체크박스를 **OFF**로 전환 → 배지가 `웹 · 모듈 · Electron 모두 가능`으로 복귀하고 모든 JS/TS 타깃이 활성화되는지 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] 프로젝트 설정 모달에서도 `Node.js 사용 (Electron 전용)` 토글이 동기화되며 ON 시 위젯 체크박스가 비활성화되는지 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] Flutter 프로젝트에서 `ExportModal`을 열어 `Bo-dock Flutter 모듈 (*.flutter.BDM)`과 `Flutter 외부 독립 앱 (*-flutter-app.zip)` 2갈래가 분리 표시되는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
- **기대 결과 (성공 기준)**: `Node.js 사용` ON일 때는 Electron 전용으로 잠기며 웹/모듈 타깃에 사유가 표시되고, Flutter 프로젝트에서는 `Node.js 사용` 토글이 숨겨지고 모듈 vs 앱 빌드로 분기합니다.
- **알려진 제한 · 주의사항**:
  - `.flutter.BDM` 빌드는 Electron 환경 및 `evc` 컴파일러 설정(`evcCompilerConfigured`)이 필요하며, 미구성 시 버튼이 `준비 중`으로 비활성화됩니다.
  - 기존 `web → flutter` 프로젝트 종류 직접 변환은 의도적으로 차단되어 있습니다.

---

## ③ 블록 툴박스 `+ 확장(SDK) 추가` (GitHub URL 임포트)

- **사전 조건**: 웹·Electron 공통 (`raw.githubusercontent.com` 인터넷 접근 필요)
- **단계별 클릭 시나리오**:
  - [ ] `2. 블록 코딩` (또는 `분할` → `블록 코딩`) 툴박스에서 `+ 확장(SDK) 추가` 버튼 클릭 (`검증됨(테스트/코드 근거)`)
  - [ ] `확장(SDK) 추가 — GitHub URL` 모달에 비-GitHub 또는 `http://` URL 입력 시 차단되는지 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] 유효한 `https://github.com/<owner>/<repo>` 또는 raw `codock-sdk.json` URL 입력 후 `로드 대상:` 미리보기 확인 → `불러오기` 클릭 (`실기 확인 필요`)
  - [ ] 새 동적 블록이 툴박스에 추가되고, `추가된 확장 (N/8)` 목록에서 `제거` 클릭 시 정상 해제되는지 확인 (`실기 확인 필요`)
- **기대 결과 (성공 기준)**: HTTPS `github.com` / `raw.githubusercontent.com`만 허용되며, 중복 URL·용량(128 KiB)·개수(프로젝트당 8개, 총 128블록) 상한이 강제됩니다.
- **알려진 제한 · 주의사항**:
  - 불러오기 진행 중(`검증 및 불러오는 중…`)에는 `Esc` 닫기가 일시 잠깁니다.

---

## ④ MCP WebRTC P2P 연결 (QR · 코드 복사 · 원클릭 붙여넣기 · Answer)

- **사전 조건**: 웹·Electron 공통 (무로그인·무서버, 기기 2대 또는 브라우저 창 2개 권장)
- **단계별 클릭 시나리오**:
  - [ ] 피어 A: MCP 패널에서 `세션 시작 (Offer 생성)` 클릭 → 상태 배지가 `Answer 대기`로 바뀌고 `내 Offer 코드`가 생성되는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] 피어 A: `QR 표시` / `QR 숨기기` 토글 클릭 → 선명한 QR SVG(`crispEdges`) 또는 2,953바이트 초과 시 텍스트 복사 안내 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] 피어 A: `복사` 클릭 (클립보드 차단 환경에서는 `execCommand` / 텍스트 선택 + `Ctrl+C / Cmd+C` 안내 폴백 확인) (`검증됨(테스트/코드 근거)`)
  - [ ] 피어 B: `붙여넣기` 원클릭 버튼(또는 `Ctrl+V`)으로 Offer 입력 → `검증 통과: OFFER (...)` 확인 → `Offer 수락 · Answer 생성` 클릭 → 입력창이 자동 비워지고 Answer 코드 생성 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] 피어 A: Answer 코드를 붙여넣기 → `Answer 적용 · 연결` 클릭 → `연결됨` 배지 전환 후 `JSON-RPC 확인` 클릭해 4종 읽기 전용 도구 응답 확인 → `연결 해제` 클릭 시 만료된 Offer/Answer 코드와 QR이 정리되는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] 예외 확인: Offer 생성 전 Answer 입력, 다른 `sessionId` Answer 입력, 이미 `연결됨` 상태에서 새 Offer 적용 시 제출 전 차단 문구 표시 확인 (`검증됨(테스트/코드 근거)`)
- **기대 결과 (성공 기준)**: Offer → Answer → `연결됨` → `JSON-RPC 확인` → `연결 해제` 1회 흐름이 끊김 없이 완결되며, 취소/초기화 시 이전 비동기 오류가 화면을 덮어쓰지 않습니다.
- **알려진 제한 · 주의사항**:
  - P2P 게스트 MCP는 메모리 내 **읽기 전용 4종**(`get_project_info`, `read_ui_tree`, `read_code`, `list_components`)만 제공합니다.
  - SDP가 길어 1,600바이트를 넘으면 QR 밀집 경고가 표시되며, 카메라 인식이 어려울 때는 `복사` 버튼으로 텍스트 전달을 권장합니다.

---

## ⑤ Named Tunnel 고급 설정 & Quick Tunnel 게스트 모드

- **사전 조건**:
  - Named Tunnel 스키마 검증·마스킹 UI: 웹·Electron 공통
  - Quick Tunnel(`*.trycloudflare.com`) 및 로컬 MCP 서버: **Electron 데스크톱 전용**
- **단계별 클릭 시나리오**:
  - [ ] **웹 모드**: 로컬 MCP `데스크톱 전용` 버튼과 Quick Tunnel 체크박스가 비활성화되어 있고, 안내 문구의 `WebRTC P2P 게스트 모드` 링크 클릭 시 P2P 카드로 스크롤·포커스 이동되는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **Electron 모드**: `Quick Tunnel (*.trycloudflare.com) 함께 열기` 체크 후 `시작` 클릭 → `실행 중` 배지 및 공개 URL 확인 → `중지` 클릭 (`실기 확인 필요`)
  - [ ] `고급: Cloudflare 직접 로그인 Named Tunnel` 아코디언 열기 → 잘못된 호스트(`mcp.test`, `127.0.0.1.nip.io`, `foo.trycloudflare.com`)와 짧은 토큰 입력 시 한국어 오류 메시지(`role="alert"`) 및 `오류` 배지 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] 유효한 FQDN(`mcp.example.com`) + 32자 이상 토큰 입력 → 비밀번호 마스킹 입력(`autoComplete="new-password"`), `검증됨` 배지, 마스킹된 토큰(`xxxx...xxxx`)만 표시되고 복사 버튼/DOM/로그(8,192자 로그 절단 전 마스킹 선행)에 원문 미노출 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] `입력 지우기` 클릭 시 포커스가 도메인 입력창으로 복귀하고, `Esc` 입력 시 아코디언이 닫히며 헤더 버튼으로 포커스가 돌아오는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
- **기대 결과 (성공 기준)**: Named Tunnel은 스키마 검증·마스킹·상태 배지(`미설정`/`검증됨`/`오류`)만 제공하며 원문 토큰 노출 0건입니다.
- **알려진 제한 · 주의사항**:
  - Named Tunnel의 실제 `cloudflared` 로그인·실행은 현재 단계에서 의도적으로 미구현 상태입니다.
  - Google Drive OAuth 전환기 하위호환(`CDK-R37-03`, `src/utils/googleDriveSync.ts` 134·402행 `console.warn` 폴백)은 그대로 유지됩니다.

---

## ⑥ `ExportModal` 전 타깃 버튼 · 안내 · `Esc` 닫기

- **사전 조건**: 웹·Electron 공통 (Electron 멀티 OS 빌드 및 `.flutter.BDM`은 데스크톱 전용, Store PR 번들은 Google 로그인 필요)
- **단계별 클릭 시나리오**:
  - [ ] 상단 내보내기 버튼(또는 `⌘E` / `Ctrl+E`)으로 `ExportModal` 열기 (`실기 확인 필요`)
  - [ ] **웹 모드**: 상단 웹 전용 안내 카드 표시, `Electron 독립 앱` 카드 비활성(`데스크톱 앱 전용`), `Bo-dock Web 모듈 (*.web.BDM)` / `Flutter 외부 독립 앱` / `웹 배포 번들` / `Store PR 번들 (.zip)` 동작 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **Electron 모드**: OS 체크박스(`Windows (x64)`, `macOS (Apple Silicon)`, `Linux (x64)`)를 모두 해제했을 때 안내 문구(`빌드할 운영체제(OS)를 하나 이상 선택하세요.`)와 버튼 비활성 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] 내보내기 진행 중(`busy`)일 때 `Store PR 명령어` 포함 모든 타깃 버튼이 비활성화되고 `취소` 버튼이 표시되는지 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] `Flutter 외부 독립 앱 (*-flutter-app.zip)` 카드에 `Android/iOS/Windows/macOS` 표기와 `iOS 빌드는 macOS + Xcode가 필요합니다` 안내가 보이고, 내보낸 zip의 `.github/workflows/build.yml`에 `build-ios`(`macos-latest`, `--no-codesign`) 잡이 포함되는지 확인 (`검증됨(테스트/코드 근거)`)
  - [ ] **웹/폰 흐름**: `codock edit --tunnel`이 출력한 `https://codock.753210.xyz/?tunnel=<encoded-trycloudflare-url>#token=<세션토큰>`을 열면 `TunnelShell`이 주소를 검증하고 웹 에디터를 iframe으로 연결하는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] 모달 내부 아무 요소나 포커스 이탈 상태에서 `Esc` 입력 시 모달이 닫히고 기존 버튼으로 포커스가 복귀하는지 확인 (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
- **기대 결과 (성공 기준)**: 죽은 버튼 0건, 모든 비활성 타깃에 사유(`aria-describedby`)가 연결되며, `Esc` 닫기와 200% 확대(`dvh`)에서도 모달이 잘리지 않습니다.

---

## ⑦ 홈 다운로드 섹션 (Windows `.exe` / Linux `.AppImage`·`.tar.gz` / 웹 에디터)

- **사전 조건**: 웹·Electron 홈 화면 하단 `Codock 다운로드 & 바로가기` 섹션
- **단계별 클릭 시나리오**:
  - [ ] `Windows .exe 다운로드` 클릭 → `https://github.com/hiJiwho/Codock/releases/latest` 정상 이동 확인 (`검증됨(테스트/코드 근거)` — `Codock.Studio.Setup.0.5.1.exe`, `Codock.Studio-0.5.1-win.zip` 확인 / `실기 확인 필요`)
  - [ ] `Linux .AppImage / .tar.gz 다운로드` 클릭 → `https://github.com/hiJiwho/Codock/releases/latest` 정상 이동 확인 (`검증됨(테스트/코드 근거)` — `Codock.Studio-0.5.1.AppImage`, `codock-studio-0.5.1.tar.gz` 확인 / `실기 확인 필요`)
  - [ ] `웹 에디터 열기` 클릭 → `https://edit.codock.753210.xyz/` 정상 로딩 확인 (`실기 확인 필요`)
- **알려진 제한 · 주의사항 (릴리스 점검 메모)**:
  - **Linux 배포 에셋 정합성 (Round 51 조치 완료)**: `scripts/electron-signing-config.cjs` 및 `.github/workflows/build.yml`의 Linux 타깃이 `AppImage` + `tar.gz`이므로, `HomeScreen.tsx` 다운로드 카드와 본 가이드의 `.deb` 표기를 실제 배포 에셋(`.AppImage / .tar.gz`)으로 일치시켰습니다.
  - **버전·릴리스 절차 (`package.json` `0.9.8` vs GitHub `releases/latest` `v0.5.1`, Round 69)**: `package.json`·`package-lock.json`·예제 `minCodockVersion`을 `0.9.8`로 통일했습니다. 기존 `v0.5.1` 릴리스/태그는 그대로 보존하고, `main`(`c81faa0`, Round 68 / PR #210 머지 완료) 기준 새 데스크톱 릴리스는 `v0.9.8` 태그를 푸시하거나 GitHub Actions **Build Codock Studio**를 수동 `workflow_dispatch`(`publish_release: true`, `release_tag` 빈칸 → 기본값 `v0.9.8`)로 실행해 준비합니다. Windows(`.exe`/`.zip`), Linux(`.AppImage`/`.tar.gz`), macOS(`.dmg`/`.zip`), 웹 BDM(`codock.web.BDM`)이 첨부됩니다.
  - **버전·릴리스 절차 (`package.json` `0.9.7` vs GitHub `releases/latest` `v0.5.1`)**: `v0.5.1` 이후 `package.json` 버전만 `0.9.7`까지 올라갔고 `v*` 태그가 발행되지 않았습니다. 현재 `main`(`cbeb68ed`, Round 67 / PR #209 머지 완료) 기준으로 새 데스크톱 릴리스를 배포할 때는 `v0.9.7` 태그를 푸시하거나 GitHub Actions **Build Codock Studio**를 수동 `workflow_dispatch`(`publish_release: true`, `release_tag` 빈칸 → 기본값 `v0.9.7`)로 실행하면 Windows(`.exe`/`.zip`), Linux(`.AppImage`/`.tar.gz`), macOS(`.dmg`/`.zip`, 환경 허용 시 포함), 웹 BDM(`codock.web.BDM`)이 자동 첨부됩니다.
  - **저사양(≤4GB RAM) 장비 웹 빌드 메모리 안정화 (`CDK-R55-11` / `CDK-R56-01`)**: Round 56부터 `package.json`의 `build:web`이 크로스플랫폼 헬퍼 `scripts/run-vite-build.mjs`를 호출해 사용자 `NODE_OPTIONS`에 `--max-old-space-size`가 없을 때 `--max-old-space-size=3072`를 자동 적용합니다(Windows/macOS/Linux 공통, 환경변수 없이 `npm run build` 실행 가능). 필요 시 직접 값을 지정해 덮어쓸 수도 있습니다:
    - Linux / macOS: `NODE_OPTIONS=--max-old-space-size=3072 npm run build:web`
    - Windows PowerShell: `$env:NODE_OPTIONS="--max-old-space-size=3072"; npm run build:web`
  - **실dist 자동화 하네스(`dom_r51_w51.mjs`) 드리프트 참고 (`CDK-R55-11`)**: 외부 W51 실dist 점검에서 관찰된 4건(`W51c` 로그인 전용 Drive 저장 selector의 게스트 `null`, `W51d` R54 위젯 비활성 `title` 문구 갱신, `W51i` `Esc` 닫기 정상, `W51j` 하네스 자체 503×2 의도적 주입)은 제품 결함이 아닌 하네스 기대값 드리프트로 확인되었습니다.

---

## ⑧ Round 70 (2026-12-27) — 사본 만들기 · 터널 셸 7종 상태 · Undo 입력 그룹핑 · 블록 실제 UI ID

- **기준**: `main@04d26cee0a44e122e07bfc674ca490b5b77861ea` (PR #211 v0.9.8 + PR #212 SDK URL 매핑 + PR #213 `CDK-R70-01` 핫픽스, `package.json` `0.9.8`), 브랜치 `feat/codock-round70-ux-tunnelshell` (PR #214), **`1,401 tests` · 166 suites PASS**
- **단계별 확인 시나리오**:
  - [ ] **프로젝트 사본 만들기 (`CDK-R70-02`)**: 스튜디오 상단 「사본」 버튼(`data-testid="codock-duplicate-project-btn"`) 클릭 → 토스트 `사본을 만들었습니다: '<이름> (사본)'` → 홈 「내 프로젝트 (로컬 사본)」 섹션(`codock-local-projects-section`)에 새 항목 표시 → `열기`로 사본을 별도 버전으로 편집, `복사`로 `(사본 2)` 생성, `삭제`는 확인 모달(`codock-library-delete-modal`) 후 제거. 사본 ID는 `<id>-copy`/`<id>-copy-2`… 로 중복 없이 정규화되고 원본 드래프트·Google Drive 파일은 바뀌지 않습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **터널 셸 7종 상태 (`CDK-R70-03`)**: `?tunnel=` 주소 오류(①)·`#token=` 누락/형식 오류(②)·세션 만료 401(③)·PC 꺼짐/터널 끊김(④)·연결 중 스피너(⑤)·연결됨 초록 점(⑥)·iframe 연결 끊김 배너(⑦)가 각각 명확한 한국어 카드로 표시되고, 오류/상태 문구 어디에도 세션 토큰(`cdk_…`)이 보이지 않는지 확인합니다. 연결됨 상태에서는 주기 폴링 없이 탭 복귀(`focus`/`visibilitychange`) 시에만 가볍게 재확인합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **iframe sandbox (`CDK-R70-03`)**: 터널 셸 iframe에 `sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals"`가 적용돼 편집기의 「새 팝업 창으로 앱 실행」과 `.web.BDM` 다운로드는 동작하되, 상위 `codock.753210.xyz` 셸로의 최상위 이동(`allow-top-navigation*`)은 불가합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **터널 임베드 모드 (`CDK-R70-04`)**: `https://<이름>.trycloudflare.com/#token=cdk_…`에서 열린 편집기가 온보딩·Google Drive 로그인 게이트 없이 바로 로컬 저장으로 시작하고, 홈에 「내 PC 터널 · 로그인 불필요」 배지(`codock-tunnel-mode-badge`)가 보이는지 확인합니다. 일반 `edit.codock.753210.xyz` 배포는 기존 로그인 게이트/게스트 시작이 그대로입니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **Undo 입력 그룹핑 (`CDK-R70-05`)**: 인스펙터 텍스트를 연속으로 입력한 뒤 실행 취소 1회 → 타이핑 묶음 전체가 한 번에 되돌아가고, 0.8초 이상 쉰 뒤 다시 입력하면 별도 엔트리로 동작합니다. 선택 노드를 바꾸거나 Undo/Redo 후에는 새 엔트리로 시작합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **블록 실제 UI ID (`CDK-R70-06`)**: 모둠 편성기처럼 `btn_make_groups`/`input_students`를 쓰는 프로젝트의 「UI 이벤트」 플라이아웃이 `버튼 btn_make_groups 클릭했을 때`처럼 **프로젝트의 실제 UI ID**로 시작하고, 기존 블록의 없는 ID는 `… · 없는 UI ID`로 표시되는지 확인합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **터널 서버 CORS·fd 강화 (`CDK-R70-07`/`CDK-R70-08`)**: 셸 origin(`https://codock.753210.xyz`, `https://edit.codock.753210.xyz`)에서 `GET /api/session`(Bearer)만 CORS 허용(그 외 경로/origin 403), `/api/project`·정적 파일은 `O_NOFOLLOW` fd 오픈-후-`fstat` 검증으로 심볼릭 링크를 거부합니다. (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round70_2026-12-27.md`

---

## ⑨ Round 71 (2026-12-27) — 터널 양방향 워크스페이스 동기화 (`GET/PUT /api/project`) · 플라이아웃 유지 · Undo blur 경계 · 서버 fd 정리

- **기준**: `main@d99ab605d54b348b3376a82d1506b5eaa20164a7` (PR #214, Round 70, `1,401/1,401 PASS · 166 suites`), 브랜치 `feat/codock-round71-tunnel-project-sync` (PR #215), **`1,428 tests` · 167 suites PASS**
- **단계별 확인 시나리오**:
  - [ ] **PC 프로젝트 자동 불러오기 (`CDK-R71-01`)**: PC에서 `codock edit . --tunnel` 실행 → 출력된 링크를 열면 터널 iframe 편집기가 `GET /api/project`로 작업 폴더의 `codock.project.json`을 자동으로 불러와 스튜디오에 표시합니다. 상단 배지(`data-testid="codock-tunnel-project-status"`)에 `PC 프로젝트 불러옴`이 보입니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **PC에 프로젝트가 없을 때 (`CDK-R71-01`)**: 빈 폴더에서 `codock edit . --tunnel` → 링크를 열면 홈에 「이 PC 폴더에는 아직 codock.project.json이 없습니다…」 안내 배너(`codock-tunnel-sync-banner`)와 `PC에 프로젝트 없음 — 새로 시작` 배지가 보이고, 새 프로젝트를 만든 뒤 저장하면 PC 폴더에 파일이 만들어집니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **저장 시 PC 폴더로 동기화 (`CDK-R71-01`)**: 터널 편집기에서 수정 후 저장 버튼 또는 `Ctrl+S` → `PUT /api/project`(Bearer)로 PC의 `codock.project.json`이 원자적(temp→rename)으로 갱신되고, 상단 배지가 `PC에 저장됨`으로 바뀝니다. 로컬 백업(localStorage)도 함께 유지됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **실패·오프라인·세션 만료 (`CDK-R71-01`)**: PC/터널이 끊기거나 세션이 만료(401)된 상태에서 저장하면 배지가 `PC 연결 끊김 — 로컬 백업만 저장됨` 또는 `세션 만료 — 새 링크로 다시 여세요 (로컬 백업 유지)`로 표시되고, 편집 내용은 이 브라우저의 로컬 백업에 남습니다. 세션 토큰(`cdk_…`)은 화면·주소 쿼리·localStorage 어디에도 저장/표시되지 않습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **서버 안전선 (`CDK-R71-01`)**: `PUT /api/project`는 Bearer 없으면 401, 셸 origin(`codock.753210.xyz`)·타 origin은 403, 4MB 초과는 413, 잘못된 스키마는 400, 심볼릭 링크·디렉터리 대상은 409로 거부합니다. `/api/mcp`는 어떤 메서드로도 404이며 MCP 엔드포인트는 노출되지 않습니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **플라이아웃 유지 (`CDK-R71-02`)**: 블록 코딩 모드에서 툴박스 카테고리의 플라이아웃을 연 상태로 캔버스에 무관한 컴포넌트를 추가해도 플라이아웃이 닫히지 않습니다. 반대로 플라이아웃 기본 UI ID가 실제로 바뀌는 컴포넌트(예: 첫 버튼·이미지)를 추가할 때만 툴박스가 갱신됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **Undo blur 경계 (`CDK-R71-03`)**: 인스펙터 텍스트 필드에 입력 후 포커스를 벗어났다가 0.8초 안에 같은 필드에 다시 입력하면, 두 번째 입력은 별도 Undo 엔트리로 동작합니다(연속 입력은 여전히 한 번에 되돌아감). (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **서버 fd 정리 (`CDK-R71-04`)**: 웹 에디터 정적 파일 다운로드가 중간에 끊겨도 파일 디스크립터가 누수되지 않습니다(Linux `/proc/self/fd` 실측 테스트 포함). (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round71_2026-12-27.md`

---

## ⑩ Round 72 (2026-12-27) — 터널 동기화 무손실 · 저장소 차단 대응 · 쓰기 직렬화 · 409 충돌 감지 · JSON 방어 · hashchange 토큰 재검증

- **기준**: `main@962d633fd133968ae40e035349ff0a37ebbf6277` (PR #215, Round 71, `1,428/1,428 PASS · 167 suites`), 브랜치 `feat/codock-round72-tunnel-lossless-conflict` (PR #216), **`1,459 tests` · 168 suites PASS**
- **단계별 확인 시나리오**:
  - [ ] **터널 새로고침 시 미저장 드래프트 보호 (`CDK-R72-01`)**: 터널 편집기에서 저장(Ctrl+S)하지 않고 고친 뒤 셸 상단 「새로고침」 클릭 → PC의 `codock.project.json`과 브라우저 드래프트 내용이 다르면 덮어쓰지 않고 스튜디오 상단에 「저장하지 않은 로컬 드래프트가 PC 파일과 다릅니다」 선택 배너(`codock-tunnel-draft-conflict-banner`)가 표시됩니다. `PC 파일로 열기`(`codock-tunnel-draft-open-pc`) 또는 `로컬 드래프트 이어서 편집`(`codock-tunnel-draft-keep-local`)을 선택할 수 있고, 같은 내용이면 배너 없이 PC 파일이 바로 열립니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **localStorage 차단 시에도 PC 저장 (`CDK-R72-02`)**: 시크릿 창·저장소 차단 환경에서 터널 편집기로 저장(Ctrl+S) → 로컬 백업은 실패해도 `PUT /api/project`로 PC의 `codock.project.json`에 계속 저장됩니다. 배지가 `PC에 저장됨`으로 바뀝니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **연속 Ctrl+S 순서 보장 (`CDK-R72-03`)**: 터널 편집기에서 빠르게 여러 번 저장해도 `PUT /api/project`가 FIFO 큐로 순서대로 처리되어 마지막 편집 내용이 PC 파일에 남습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **외부 변경 충돌 감지 (`CDK-R72-04`)**: 터널 편집기로 PC 프로젝트를 연 뒤 MCP·CLI·다른 편집기에서 `codock.project.json`을 바꾸고, 편집기에서 다시 저장하면 덮어쓰지 않고 「PC 파일이 다른 곳에서 바뀌었습니다 — 덮어쓰지 않았습니다」 배너(`codock-tunnel-save-conflict-banner`)가 표시됩니다. `PC 파일 다시 불러오기`(`codock-tunnel-conflict-reload-pc`) 또는 `내 내용으로 덮어쓰기`(`codock-tunnel-conflict-overwrite`)를 선택합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **방어적 JSON 파싱 (`CDK-R72-05`)**: 중복 키·과도한 깊이·`__proto__`/`constructor`/`prototype` 키가 들어간 `PUT /api/project` 본문은 400으로 거절되고 기존 PC 파일은 바뀌지 않습니다. 정상 프로젝트는 그대로 저장됩니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **hashchange 토큰 재검증 (`CDK-R72-06`)**: 터널 iframe 안에서 `#token=`이 새 토큰으로 바뀌면(`hashchange`) 새 토큰으로 `GET /api/project`를 다시 검증해 프로젝트를 다시 불러오고, 유효 토큰이 사라지면 세션을 해제(`unauthorized`)합니다. 토큰은 계속 메모리에만 보관됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round72_2026-12-27.md`

---

## ⑪ Round 73 (2026-12-27) — 터널 자동 저장 · 400ms 창 인메모리 보호 · SHA-256 ETag · 서버 비동기 파일 I/O · 저장 오류 UX

- **기준**: `main@f9e111bccba2b2fe1b4c2590bd4f4e0340448459` (PR #216, Round 72, `1,459/1,459 PASS · 168 suites`), 브랜치 `feat/codock-round73-tunnel-autosave-sha256` (PR #217), **`1,486 tests` · 169 suites PASS**
- **단계별 확인 시나리오**:
  - [ ] **터널 자동 저장 (`CDK-R73-01`)**: 터널 편집기에서 텍스트를 고치고 1.5초 이상 멈추면(디바운스) Ctrl+S 없이도 `PUT /api/project`가 실행되어 PC의 `codock.project.json`이 갱신되고, 상단 배지(`data-testid="codock-tunnel-project-status"`)가 `PC에 저장됨`으로 바뀝니다. 연속 입력 중에는 저장이 끼어들지 않고, 편집이 멈춘 뒤 한 번만 저장됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **충돌 배너 중 자동 저장 일시 중단 (`CDK-R73-01`)**: 드래프트↔PC 선택 배너(`codock-tunnel-draft-conflict-banner`) 또는 409 충돌 배너(`codock-tunnel-save-conflict-banner`)가 떠 있는 동안에는 자동 저장이 실행되지 않습니다. 「내 내용으로 덮어쓰기」를 고르면 강제 저장 후 기준선이 갱신되고, 「로컬 드래프트 이어서 편집」을 고르면 잠시 후 드래프트가 PC 파일로 자동 저장됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **다른 프로젝트로 자동 덮어쓰기 방지 (`CDK-R73-01`)**: PC 프로젝트를 연 뒤 「새로 시작」·다른 사본을 열면 `meta.id`가 달라 자동 저장이 멈춥니다(PC 파일은 그대로). 그 상태에서 Ctrl+S를 누르면 현재 프로젝트가 PC 파일에 명시적으로 저장됩니다. 「PC에 프로젝트 없음(404)」 폴더에서는 첫 편집 후 자동으로 `codock.project.json`이 만들어집니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **400ms 창 인메모리 편집 보호 (`CDK-R73-02`)**: 터널 편집기에서 입력 직후 0.4초 안에(로컬 드래프트에 기록되기 전) `hashchange` 등으로 PC 프로젝트를 다시 불러오면, 덮어쓰지 않고 「아직 저장되지 않은 편집 내용이 PC 파일과 다릅니다」 선택 배너가 표시됩니다. 배너가 없는 첫 로드(빈 편집기)에서는 PC 파일이 그대로 열립니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **SHA-256 ETag (`CDK-R73-04`)**: `GET /api/project`의 `ETag` 응답 헤더와 `etag` 필드가 `"tp-s256-<64자리 sha256>-<길이>"` 형식이며, `PUT`의 `If-Match`도 같은 SHA-256 값입니다. 파일 내용이 1글자라도 바뀌면 ETag가 달라져 409 충돌 배너가 정상 동작합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **서버 비동기 파일 I/O (`CDK-R73-03`)**: `codock edit --tunnel` 서버가 프로젝트 읽기/쓰기를 `fs.promises`로 처리해 큰(최대 4MB) 프로젝트를 읽거나 쓰는 동안에도 `/api/health` 등 다른 요청이 멈추지 않습니다. `O_NOFOLLOW`·`fsync`→`rename` 원자 쓰기·409 검사는 그대로입니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **저장소 차단 시 안내 문구 (`CDK-R73-05`)**: 시크릿 창 등 localStorage가 막힌 터널 편집기에서는 빨간 「저장 실패」 대신 「브라우저 저장소를 쓸 수 없어 로컬 백업은 생략되지만, 편집 내용은 잠시 후 PC 파일에 자동 저장됩니다(Ctrl+S로 즉시 저장).」 안내가 표시됩니다. 일반 브라우저 모드 문구는 기존과 같습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **서버 오류 안내 배너 (`CDK-R73-05`)**: `PUT /api/project`가 4xx/5xx로 실패하면 스튜디오 상단에 「PC 파일에 저장하지 못했습니다」 안내 배너(`data-testid="codock-tunnel-save-error-banner"`)가 원인(4MB 초과·형식 오류·일반 파일 아님·잘못된 JSON·검증 메시지·디스크/권한 확인)과 함께 표시되고 `다시 저장`(`codock-tunnel-save-error-retry`)·`닫기`(`codock-tunnel-save-error-dismiss`) 버튼이 있습니다. 토큰 문자열은 `cdk_***`로 가려집니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **중복 알림 억제 (`CDK-R73-06`)**: 자동 저장 성공은 저장 버튼 펄스·토스트를 반복하지 않고 배지만 갱신합니다. 같은 409 충돌·같은 자동 저장 실패가 상태 변화 없이 반복될 때 토스트를 다시 띄우지 않습니다. 충돌 배너 문구에 「충돌을 정리할 때까지 PC 자동 저장은 잠시 멈춥니다.」가 포함됩니다. (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round73_2026-12-27.md`

---

## ⑫ Round 74 (2026-12-27) — 터널 iframe 언마운트 보호 · pagehide keepalive PUT · offline 자동 저장 재개 · 409 읽을 수 없는 PC 파일 안내

- **기준**: `main@79926aa8641cd89c28c486299798bb04da90200f` (PR #217, Round 73, `1,486/1,486 PASS · 169 suites`), 브랜치 `feat/codock-round74-iframe-protect-keepalive` (PR #218), **`1,510+ tests` PASS**
- **단계별 확인 시나리오**:
  - [ ] **일시 오프라인에도 편집기 유지 (`CDK-R74-01`)**: 터널 편집기로 연결해 편집하던 중 탭을 떠났다가 돌아왔을 때 네트워크가 잠깐 끊겨 있으면(노트북 덮개·Wi‑Fi 전환·터널 재시작 직후) 편집기 iframe이 사라지지 않고, 그 위에 「PC의 Codock 과의 연결이 잠시 끊겼습니다」 재연결 오버레이(`codock-tunnel-shell-reconnect-overlay`)만 덮입니다. 안내 문구 「편집 중인 내용은 이 화면에 그대로 유지되어 있습니다. 다시 연결되면 하던 곳에서 그대로 이어서 편집할 수 있습니다.」가 보이고, `다시 연결`을 누르거나 네트워크가 돌아오면(`online`) 편집기는 다시 불러오지 않고 연결만 회복됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **세션 만료 시에도 편집 내용 보존 (`CDK-R74-01`)**: 편집기 로드 후 세션이 만료(401)되어도 iframe은 유지되고 오버레이만 덮습니다. 헤더 「새로고침」을 눌러야만 편집기 화면이 새로 만들어집니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **탭 닫기 직전 PC 파일 동기화 (`CDK-R74-02`)**: 터널 편집기에서 고친 뒤 1.5초 자동 저장이 끝나기 전에 탭을 닫아도, 64KB 이하 프로젝트는 `fetch(..., { keepalive: true })` PUT으로 PC의 `codock.project.json`에 즉시 반영됩니다. 64KB를 넘는 프로젝트·충돌 배너·저장 중 상태에서는 기존처럼 로컬 드래프트로만 기록되고 다음에 열 때 복구 배너가 표시됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **오프라인에서 돌아오면 자동 저장 재개 (`CDK-R74-03`)**: PC 연결이 끊겨(`offline`) 자동 저장이 실패한 뒤에도 브라우저가 온라인 상태면 5초 → 15초 → 60초 간격으로 최대 5번 자동으로 다시 시도합니다. `online` 이벤트가 오면 즉시 첫 간격(5초)부터 다시 시작하고, 저장이 성공하면 평소의 1.5초 자동 저장으로 돌아갑니다. 같은 오프라인 실패가 반복돼도 토스트는 한 번만 뜹니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **읽을 수 없는 PC 파일 409 충돌 안내 (`CDK-R74-04`)**: PC의 `codock.project.json`이 4MB를 넘거나 JSON이 손상된 상태에서 저장이 409로 충돌하면, 배너가 「PC 파일을 읽을 수 없어 덮어쓰지 않았습니다」로 바뀌고 「파일은 그대로 보관됩니다」를 안내합니다. `PC 파일 다시 확인`(`codock-tunnel-conflict-reload-pc`)을 눌러도 「사라졌다」는 오안내 없이 배너·기준선이 유지되고, 덮어쓰려면 `내 내용으로 덮어쓰기`(`codock-tunnel-conflict-overwrite`)를 명시적으로 선택해야 합니다. 파일이 실제로 삭제된 경우에만 기존처럼 「PC에서 프로젝트 파일이 사라져 새 프로젝트로 이어갑니다」가 표시됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **정적 파일 서빙 비동기 조회 (`CDK-R74-05`)**: `/api/session`의 `hasProject` 확인과 정적 파일 경로 확인(realpath·lstat)이 비동기(`fs.promises`)로 동작해 이벤트 루프를 막지 않습니다. `O_NOFOLLOW` 파일 디스크립터 소유권·심볼릭 링크 차단·SPA 폴백은 기존과 같습니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **1,510+ 테스트 돌파 (`CDK-R74-06`)**: 신규 `tests/codock-round74-deep-audit.test.mjs` 34개가 추가되어 전체 테스트가 1,510개를 넘었습니다. (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round74_2026-12-27.md`

---

## ⑬ Round 75 (2026-12-27) — 대형 프로젝트 unload 단축 · 연결 오류 재시도 보호 · JSON 형식 안내 정확화 · 404 첫 편집 생성 · PC 파일 재확인 · 오프라인 재무장

- **기준**: `main@16e57151de9cae418b3519961ad2df443168c68a` (PR #218, Round 74, `1,520/1,520 PASS · 170 suites`), 브랜치 `feat/codock-round75-unload-fastpath-recovery-ux` (PR #219), **`1,545+ tests` PASS**
- **단계별 확인 시나리오**:
  - [ ] **대형 프로젝트 탭 닫기 지연 제거 (`CDK-R75-01`)**: 64KB를 넘는 큰 프로젝트에서 탭을 숨기거나 닫아도 `JSON.stringify`·SHA-256을 먼저 돌리지 않고 즉시 로컬 드래프트만 기록하고 끝납니다. 64KB 이하 작은 프로젝트의 `keepalive` PUT은 기존과 같습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **연결 오류 배너 「다시 연결」이 편집 내용 보존 (`CDK-R75-02`)**: 로드된 편집기에서 연결 오류(`disconnected`) 배너가 뜨면 「다시 연결」의 첫 클릭은 iframe을 다시 만들지 않고 세션만 재확인합니다(편집 중이던 내용 유지). 오류가 계속될 때만 두 번째 클릭에서 iframe을 다시 불러옵니다. 헤더 「새로고침」은 계속 iframe을 새로 불러옵니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **프로젝트 형식이 아닌 JSON 안내 정확화 (`CDK-R75-03`)**: PC의 `codock.project.json`이 `[]`·`123`·`"x"`·`null`처럼 올바른 JSON이지만 JSON 객체가 아니면, 「이름이 손상되어(올바른 JSON이 아님)」 대신 「올바른 JSON이지만 프로젝트 형식(JSON 객체)이 아니라서 편집기로 불러올 수 없습니다. 파일은 그대로 보관됩니다.」로 안내합니다. 문법이 깨진 파일은 기존 「손상되어(올바른 JSON이 아님)」 문구 그대로입니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **404 폴더는 첫 편집 후 생성 (`CDK-R75-04`)**: PC 폴더에 `codock.project.json`이 없는 상태에서 스튜디오에 들어가기만 하면(아무것도 고치지 않음) 파일이 자동으로 생기지 않고, 실제로 첫 편집을 한 뒤 1.5초가 지나면(또는 탭을 닫으면) `codock.project.json`이 만들어집니다. Ctrl+S 수동 저장은 언제든 파일을 만듭니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **「PC 파일 다시 확인」이 실제 재조회 (`CDK-R75-05`)**: 409 「PC 파일을 읽을 수 없어 덮어쓰지 않았습니다」 배너에서 `PC 파일 다시 확인`(`codock-tunnel-conflict-reload-pc`)을 누르면 `GET /api/project`를 실제로 다시 요청합니다. 파일이 다시 읽히면 최신 내용을 불러오고 배너가 닫히며(「PC 파일을 다시 확인해 최신 내용을 불러왔습니다.」), 그대로 못 읽으면 배너와 기준선을 유지한 채 정확한 안내를 보여 줍니다. 파일이 삭제된 경우에만 새 프로젝트로 이어갑니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **오프라인 백오프 소진 후 새 편집으로 재무장 (`CDK-R75-06`)**: PC 연결이 끊겨 자동 저장 재시도(5초 → 15초 → 60초)를 최대 5번 모두 소진한 뒤에도, 내용을 새로 편집하면 자동 저장이 다시 5초 간격부터 재시도합니다. 편집하지 않으면 계속 멈춰 있어 불필요한 반복 요청이 없습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **1,545+ 테스트 돌파 (`CDK-R75-07`)**: 신규 `tests/codock-round75-deep-audit.test.mjs`가 추가되어 전체 테스트가 1,545개를 넘었습니다. (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round75_2026-12-27.md`

---

## ⑭ Round 76 (2026-12-27) — 대용량 프로젝트 SHA-256 비동기(`crypto.subtle`) · 참조 동일성 해시 메모 · 정적 감사 보강

- **기준**: `main@143b2c3c1015d2943395e2e51c11ef229d4b78a9` (PR #219, Round 75, `1,549/1,549 PASS · 171 suites`), 브랜치 `feat/codock-round76-sha256-async-memo-audit` (PR #220), **`1,570+ tests` PASS**
- **단계별 확인 시나리오**:
  - [ ] **대용량 프로젝트 자동 저장 해시 비동기화 (`CDK-R76-01`)**: 터널 편집기에서 1MB가 넘는 큰 프로젝트를 편집하고 1.5초 멈추면, 내용 해시가 `crypto.subtle.digest`(비동기)로 계산되어 타이핑 직후 화면이 덜 끊깁니다. 결과 해시·ETag는 기존과 바이트 단위로 같습니다. `crypto.subtle`을 쓸 수 없는 환경(비보안 컨텍스트 등)이나 오류 시에는 기존 동기 방식으로 자동 폴백합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **바뀌지 않은 스냅샷 재해시 생략 (`CDK-R76-02`)**: 프로젝트를 불러온 직후 첫 자동 저장 확인, 저장 성공 직후 기준선 갱신, 오프라인 재시도(5초 → 15초 → 60초)에서는 같은 프로젝트 객체를 다시 해시하지 않습니다(참조 동일성 메모). 404(`new-project`) 폴더에서는 스튜디오 진입 시점의 시드 해시를 한 번만 계산해 이후 편집과 비교합니다. 편집으로 새 객체가 생기면 그때만 다시 해시합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **끊긴 응답에 늦은 쓰기 방지 (`CDK-R76-03`)**: `codock edit --tunnel` 서버가 프로젝트 파일을 비동기로 읽거나 쓰는 동안 브라우저 탭이 닫히거나 연결이 끊겨도 서버가 이미 끝난 응답에 헤더/본문을 다시 쓰지 않고 조용히 무시합니다. 정상 응답은 이전과 같습니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **터미널 출력 상한 계산 안전화 (`CDK-R76-04`)**: Antigravity CLI 터미널에 문자열이 아닌 데이터가 섞여 들어와도 출력 길이 상한(256,000자) 계산이 오류로 멈추지 않습니다. 줄 수(300)·청크(32,768자) 상한은 그대로입니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **세션 재확인 실패 안전 처리 (`CDK-R76-05`)**: 터널 셸의 `/api/session` 확인 요청이 동기 예외를 던지는 환경에서도 4초 타임아웃 타이머가 새지 않고 「연결 안 됨」 상태로 전환됩니다. Bearer 헤더·`no-store` 계약은 그대로입니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **로컬 사본 이름/ID 계산 경계 보강 (`CDK-R76-06`)**: 내 프로젝트 로컬 사본의 이름(`buildCopyName`)과 ID(`buildLocalCopyProjectId`) 계산이 손상된 비배열 입력(null 등)을 받아도 오류 없이 기본 사본 이름/ID를 만듭니다. `collectKnownProjectIds`도 비배열 출처를 건너뜁니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **1,570+ 테스트 돌파 (`CDK-R76-07`)**: 신규 `tests/codock-round76-deep-audit.test.mjs`가 추가되어 전체 테스트가 1,570개를 넘었습니다. (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round76_2026-12-27.md`

---

## ⑮ Round 77 (2026-12-27) — SHA-256 서로게이트 일관성 · UTF-8 바이트 상한 · 경계 입력 보강

- **기준**: `main@d22cf32dc2337929d5f2174e9c8c576bd1d00d41` (PR #220, Round 76, `1,572/1,572 PASS · 172 suites`), 브랜치 `feat/codock-round77-deep-audit-parity-bytes` (PR #221), **`1,595+ tests` PASS**
- **단계별 확인 시나리오**:
  - [ ] **큰 프로젝트 자동 저장 해시가 항상 같은 값 (`CDK-R77-01`)**: 깨진 유니코드(짝이 없는 서로게이트 문자)가 섞인 텍스트가 있어도, 대용량 자동 저장의 비동기 SHA-256(`crypto.subtle`) 결과가 기존 동기 해시·PC 파일 ETag와 항상 같습니다. 일반 이모지·한글 텍스트는 기존처럼 빠른 네이티브 경로를 그대로 씁니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **손상된 입력에도 사본 만들기 안전 (`CDK-R77-02`)**: 내 프로젝트 사본을 만들 때 기존 이름·ID 목록이 손상된 비배열 값이거나 옵션이 비어 있어도 오류 없이 기본 사본 이름(`… (사본)`)과 ID(`…-copy`)를 만듭니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **로컬 사본 3MB 한도가 실제 저장 바이트 기준 (`CDK-R77-03`)**: 한글·이모지가 많은 사본은 화면 글자 수가 적어도 실제 UTF-8 저장 바이트로 한도(3MB)를 계산해 오래된 사본부터 정리합니다. 그래서 저장 공간 부족(`QuotaExceededError`)으로 사본 저장이 실패하는 일이 줄어듭니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **효과음 합성 경계 입력 안전 (`CDK-R77-04`)**: 효과음(WAV) 합성에 빈 항목·잘못된 노트가 섞여도 오류 없이 유효한 노트만으로 소리를 만듭니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **에셋 목록 손상 시 사용량 계산 안전 (`CDK-R77-05`)**: 프로젝트 에셋 목록이 손상되어 비배열 값이나 빈 항목이 섞여도 에셋 사용량 요약·에셋 주소 찾기·업로드 검증이 멈추지 않습니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **SDK 확장 목록 손상 시 AI 요약·내보내기 메타 안전 (`CDK-R77-06`)**: 설치된 SDK 확장 목록에 빈 항목이 섞여도 AI 프롬프트 요약(`buildSdkAiContextSummary`)과 BDM 내보내기 메타(`extractSdkExportMetadata`)가 멈추지 않고 유효한 확장만 씁니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **P2P 신호 JSON 검증기 경계 보강 (`CDK-R77-07`)**: 중복 키·깊이 스캐너가 문자열이 아닌 값에는 예외 대신 「올바르지 않은 JSON」으로 답하고, 깊이 한도 값이 비정상(`NaN`·0·음수)이어도 기본 깊이 한도가 유지됩니다. (`검증됨(테스트/코드 근거)`)
  - [ ] **1,595+ 테스트 돌파 (`CDK-R77-08`)**: 신규 `tests/codock-round77-deep-audit.test.mjs` 30개가 추가되어 전체 테스트가 1,595개를 넘었습니다(`1,602 tests`). (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round77_2026-12-27.md`

---

## ⑯ Round 78 (2026-12-27) — 고립 서로게이트 마스킹·모듈 URL 안전화 · 비배열/문자열 경계 · 타임스탬프 범위

- **기준**: `main@23ee1ff3daf85659f3c505c25734efd0fdd72d5d` (PR #221, Round 77, `1,602/1,602 PASS · 173 suites`), 브랜치 `feat/codock-round78-fuzz-audit` (PR #222), **`1,625+ tests` PASS** (`1,636 tests · 174 suites`)
- **단계별 확인 시나리오**:
  - [ ] **토큰 마스킹이 깨진 유니코드에도 안전 (`CDK-R78-01`)**: MCP 패널의 Named Tunnel 토큰 입력칸에 짝 없는 서로게이트(잘린 이모지 등)가 섞인 8자 이상 문자열을 붙여넣어도, 로그·오류 문구 마스킹이 `URIError`로 멈추지 않고 그대로 동작합니다. 정상 토큰은 리터럴·퍼센트 인코딩 변형 모두 기존처럼 `[REDACTED_TUNNEL_TOKEN]`으로 가려집니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **모듈 URL이 안전한 호스트만 만듦 (`CDK-R78-02`)**: Bo-dock 웹 모듈 주소 계산에서 시스템 모듈 ID가 안전한 단일 DNS 라벨일 때만 `*.sys.mod.bodock.753210.xyz` 호스트를 만들고, 포트·경로·`@`·공백·점·과길이 ID는 정규 `https://fast.bodock.753210.xyz/?module=…` 주소로 폴백합니다. 고립 서로게이트가 든 ID도 `URIError` 없이 `%EF%BF%BD`로 인코딩됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **에셋 인라인 처리 비배열 내성 (`CDK-R78-03`)**: 프로젝트 에셋 목록이 손상되어 비배열(숫자·객체)이어도 `inlineAssetDataUris`가 `TypeError` 없이 원본 HTML을 그대로 돌려줍니다. 정상 목록의 `asset:<id>`·파일명 인라인은 기존과 같습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **범위 밖 시간값에도 사본·자동저장 안전 (`CDK-R78-04`)**: `createLocalProjectCopy` 옵션의 `now`나 자동 저장 `writeLocalDraftThrottled`의 `now`에 `1e20` 같은 범위 밖 유한 숫자가 들어와도 `RangeError` 없이 현재 시각으로 폴백해 유효한 `savedAt`을 기록합니다. 정상 `now`는 종전과 같은 값을 만듭니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **Craft.js JSON 검증기 계약 (`CDK-R78-05`)**: `isValidCraftUiJson`·`findDuplicateCompIds`가 문자열이 아닌 값(객체·숫자·불리언·null)에 `TypeError` 대신 각각 `false`·`[]`로 답합니다. 정상 UI JSON 판정과 중복 `compId` 검출은 그대로입니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **로컬 사본 목록 연산 비배열 내성 (`CDK-R78-06`)**: 내 프로젝트(로컬 사본) 목록의 크기 정리·직렬화·추가(덮어쓰기)·삭제가 손상된 비배열 목록이나 `null` 항목에서도 오류 없이 동작합니다(빈 목록으로 취급). 정상 목록의 정리·병합·삭제 순서와 3MB UTF-8 상한은 동일합니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **에셋 도우미 문자열 경계 (`CDK-R78-07`)**: `inferAssetMimeType`·`encodeSvgDataUri`·`estimateDataUriBytes`·`foldAsciiLower`·`validateAssetFile`이 `null`/비문자열/비객체 입력에도 예외 없이 각각 기본값(MIME 추론, 빈 data URI, 0바이트, `''`, `{ ok: false }`)을 돌려줍니다. 정상 입력 결과는 변하지 않습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **1,625+ 테스트 돌파 (`CDK-R78-08`)**: 신규 `tests/codock-round78-deep-audit.test.mjs` 34개가 추가되어 전체 테스트가 1,625개를 넘었습니다(`1,636 tests · 174 suites`). (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round78_2026-12-27.md`

---

## ⑰ Round 79 (2026-12-27) — 공식 SDK 규격(`CODOCK_SDK_SPEC`) · Web/Flutter 스튜디오 분리 · 라이브러리 즉석 블록화

- **기준**: `main@09258d32219503d191a227e570a4f0d33396be96` (PR #222, Round 78, `1,636/1,636 PASS · 174 suites`), 브랜치 `feat/codock-round79-sdk-studio` (PR #223), **`1,660+ tests` PASS** (`1,676 tests · 182 suites`)
- **단계별 확인 시나리오**:
  - [ ] **공식 SDK 규격 문서 (`CDK-R79-05`)**: `docs/CODOCK_SDK_SPEC.md`에 블록 정의·템플릿 문법, **공통 블록(언어 자동 변환) vs 전용 블록(Web-only / Flutter-only)** 규칙, 출력물/익스포터 추가 규칙, 디바이스/프로토콜 확장(`bridgeProtocol`, 공식 하드웨어 로드맵), `sdks.codock.753210.xyz/registry.json` PR 제출 스키마(공식 `bodock-sdk` · `microbit` · `spike-prime` · `arduino`), 「코독 호환 SDK 만드는 방법」 가이드가 모두 담겨 있습니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **작동하는 최소 SDK 샘플 (`CDK-R79-05`)**: `samples/codock-sdk-sample/`의 `codock-sdk.json`은 공통 블록 1개(`ext_codock_sdk_sample_show_toast`)와 Web 전용 블록 1개(`ext_codock_sdk_sample_web_copy_text`)로 구성되고 `validateCodockSdkManifest`를 통과합니다. 같은 폴더의 `registry-entry.json`은 스토어 제출 스키마를 그대로 따릅니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **스튜디오 모드 분리 (`CDK-R79-01`·`02`)**: 상단 바의 **Web / Flutter** 토글을 바꾸면 Web 전용 블록은 Flutter 스튜디오에서, Flutter 전용 블록은 Web 스튜디오에서 블록함에서 자동으로 숨겨지고, 공통 블록은 양쪽 모두에 남습니다. 선택은 `codock.studio.preferences.v1`로 저장돼 새로고침 후에도 유지됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **공통 블록 자동 변환 (`CDK-R79-03`)**: 같은 공통 블록이 Web 모드에서는 `codeTemplate`(TS/JS), Flutter 모드에서는 `dartCodeTemplate`(Dart, 없으면 `irHint.dartEquivalent`)로 렌더링되고 문자열·숫자·불리언 인자가 안전하게 이스케이프됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **블록 플랫폼 검증 (`CDK-R79-04`)**: `platform: "web"`에 Dart 템플릿을 넣거나, `platform: "flutter"`에 `codeTemplate`을 넣거나 Dart 템플릿을 빼면 매니페스트 검증이 즉시 거부합니다. Dart 템플릿의 `import`·`dart:io`·`eval`·따옴표 플레이스홀더도 차단됩니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **에디터 레이아웃 선택 (`CDK-R79-01`)**: **클래식(3분할) ↔ Figma(자유 캔버스·레이어 트리·우측 인스펙터)** 토글이 추가되고, Figma 레이아웃에서만 **프로토타입 ON/OFF** 토글이 나타납니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **라이브러리 즉석 블록화 (`CDK-R79-07`)**: 「라이브러리 → 블록」 패널에서 `npm:axios` · `pub.dev:http` · `common:format-date` · `axios` 같은 검색어를 입력하거나 카탈로그 칩을 누르면, 블록 정의 JSON·매니페스트 JSON·코드 스니펫(TS/Dart)이 즉시 생성되고 복사할 수 있습니다. 공통 쌍은 하나의 공통 블록으로 합쳐집니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **스토어 레지스트리 스키마 (`CDK-R79-06`)**: `sdks.codock.753210.xyz/registry.json`의 인덱스·엔트리 검증기와 공식 시드(`bodock-sdk` available, `microbit`·`spike-prime`·`arduino` roadmap)가 준비되어 슬롯 3의 스토어 PR 검증과 같은 규칙을 씁니다. (`검증됨(테스트/코드 근거)` / `실기 확인 필요`)
  - [ ] **1,660+ 테스트 돌파 (`CDK-R79-08`)**: 신규 `tests/codock-round79-sdk-studio.test.mjs` 40개가 추가되어 전체 테스트가 1,660개를 넘었습니다(`1,676 tests · 182 suites`). (`검증됨(테스트/코드 근거)`)
- **불변 계약**: `googleDriveSync.ts` 134·402행 `console.warn` (`CDK-R37-03`), 픽스처 2종 SHA-256, `.github/workflows/*`·금지 파일 무수정, 크로스플랫폼 3 OS 유지.
- **상세**: `audit/codock_deep_audit_round79_2026-12-27.md`
