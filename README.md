# Codock Studio

**Bo-dock 공식 통합 SDK v2.0 + Figma/PPT 하이브리드 UI 빌더 · Blockly/Monaco 스튜디오**

하나의 프로젝트(Craft.js + `FreeCanvas` UI + Blockly/Monaco TS·Dart·HTML·CSS)로 **Bo-dock Web 모듈(`*.web.BDM`)**, **Bo-dock Flutter 모듈(`*.flutter.BDM`, `dart_eval`)**, **Windows/macOS(Intel x64 & Apple Silicon arm64)/Linux Electron 독립 앱**까지 한 번에 빌드합니다.

## 주요 기능
- **Figma / PPT 하이브리드 UI 빌더**:
  - 반응형 레이아웃(Craft.js) + **`자유 배치 보드(FreeCanvas)`**(8px 스냅, 중앙 가이드선, 우/하/모서리 리사이즈, 방향키 미세 이동, 더블클릭 인라인 편집, `zIndex`, `Cmd/Ctrl+D` 복제)
  - **메인 화면 / 홈 위젯 별도 캔버스 탭** (`micro` / `small` / `medium` / `large` 프리셋)
  - 인스펙터에서 **클릭/변경 이벤트 코딩 바로가기** & UI ID 원클릭 복사
- **로직 · 프로 코드 에디터**:
  - **Blockly**: 공용 UI/네트워크/예외 블록 + **Electron 전용 Node.js/NPM(`@codock-npm`) 블록** + **Bo-dock SDK v2.0 블록**(학교·급식·시간표·학사일정·테마·위젯)
  - **Monaco Editor**: `codock.*` `.d.ts` 자동완성, BDM 2nd는 **Dart (`main.dart`)** 기본, Electron/BDM 3rd는 **TS (`app.ts`) + `index.html` / `styles.css` 직접 UI 편집** 지원
  - **1-클릭 스타터 템플릿**: 오늘의 급식 알리미(BDM 3rd), 학급 타이머 위젯(BDM 2nd), 로컬 파일 메모장(Electron)
- **3-Target Export & Bo-dock Store PR**:
  - `*.web.BDM` (`tier: third`, `widget.html` 자동 빌드), `*.flutter.BDM` (`tier: second`, 현재 준비 중 — `dart_eval` `module.evc` 컴파일러 설치 후 `CODOCK_EVC_COMPILER` 환경변수 지정(또는 내장 `tools/evc_compiler` + Flutter SDK 자동 인식, 첫 실행 전 `tools/evc_compiler`에서 `flutter pub get` 필요) 및 Codock Studio 재시작 시 활성화; 미설정 시 `Flutter 독립 앱(*-flutter-app.zip)` 또는 `.web.BDM` 사용), Electron 멀티 OS
  - `*-flutter-app.zip`은 **Android · iOS · Windows · macOS** 빌드 템플릿(`.github/workflows/build.yml`, `build-ios`는 `macos-latest`)을 포함합니다. iOS는 macOS + Xcode + CocoaPods가 필요하며, Windows/Linux에서는 GitHub Actions로 빌드합니다 (Flutter web 타깃은 제외).
  - `Bodock-store` Schema v3 & `store-pr-bot` 사전 검증(`auto-merge` / `needs-maintainer-review` / `rejected`) 및 PR 명령어 복사
- **AI 2-모드**:
  - **MCP 서버(14종 도구) + Cloudflare Tunnel**: Bearer Token 인증 + `cloudflared` 1-클릭 터널
  - **CLI 역방향 터널 (`codock edit --tunnel`)**: 로컬 CLI(47821, 127.0.0.1 전용)가 웹 에디터를 서빙하고 `https://codock.753210.xyz/?tunnel=<encoded-trycloudflare-url>#token=<세션토큰>` 주소를 출력합니다. 토큰은 fragment(`#token=`)로만 전달하며, 웹 셸에는 MCP가 없습니다.
  - **임베드 Antigravity CLI**: `antigravity` / `gemini` / Shell 터미널 내장 실행
  - API 명세서: [docs/CODOCK_API_REFERENCE.md](docs/CODOCK_API_REFERENCE.md)
  - 사용자 흐름 ① 데스크톱 · ② 웹/폰 + GitHub Actions/정적 배포 · Bo-dock SDK URL 참조: [docs/TWO_USER_FLOWS_AND_DEPLOY.md](docs/TWO_USER_FLOWS_AND_DEPLOY.md)

## 다운로드 & 릴리스 절차 (GitHub Actions / Releases)
`Actions` 탭의 **Build Codock Studio** 워크플로우 또는 GitHub Releases에서 OS/아키텍처별 빌드 결과물을 다운로드할 수 있습니다.
- `codock-Windows-x64` (`.exe` / `.zip`)
- `codock-macOS-arm64` (Apple Silicon `.dmg` / `.zip` — 태그 릴리스 / 수동 `workflow_dispatch` 시 빌드)
- `codock-macOS-x64` (Intel Mac `.dmg` / `.zip` — 태그 릴리스 / 수동 `workflow_dispatch` 시 빌드)
- `codock-Linux-x64` (`.AppImage` / `.tar.gz`)
- `codock-web-bdm` (`codock.web.BDM`)
- **릴리스 발행 절차**: `main` 푸시만으로는 GitHub Release가 자동 생성되지 않으므로(현재 `package.json` `0.9.8` vs 공개 `releases/latest` `v0.5.1`), 새 데스크톱 릴리스 발행 시 `v0.9.8` 태그를 푸시하거나 **Build Codock Studio**를 `workflow_dispatch`(`publish_release: true`, `release_tag` 미입력 시 `v<package.json version>`)로 실행합니다.
- Electron 코드서명 · macOS 공증 · 자동 업데이트 활성화 가이드: [docs/SIGNING_AND_UPDATES.md](docs/SIGNING_AND_UPDATES.md)

## 로컬 개발 & 테스트
```bash
npm install
npm run start:electron   # Electron 데스크톱 실행
npm run dev              # 웹 모드 실행
npm run typecheck        # TypeScript 타입 검증
npm test                 # 단위 테스트 실행 (Store PR 검증 · IR 트랜스파일러)
```

## Firebase Hosting 배포
```bash
npm run build:web && firebase deploy --only hosting:codock-edit-753210
```
