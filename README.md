# Codock Studio

**Bo-dock 공식 통합 SDK + Craft.js · TypeScript 비주얼/코드 스튜디오**

하나의 프로젝트(Craft.js JSON UI + Blockly/Monaco TypeScript)로 **Bo-dock Web 모듈(`*.web.BDM`)**, **Bo-dock Flutter 모듈(`*.flutter.BDM`, `dart_eval`)**, **Windows/macOS/Linux Electron 독립 앱**까지 한 번에 빌드합니다.

## 주요 기능
- **UI 빌더**: Craft.js 기반 드래그 앤 드롭 캔버스 + 속성 인스펙터 (`compId`로 TS/블록 연동)
- **로직 에디터**: Blockly 커스텀 블록(TS 자동 생성) + Monaco Editor (`app.ts` / `main.dart` / `ui.json`)
- **3-Target Export**: `*.web.BDM` (`tier: third`), `*.flutter.BDM` (`tier: second`), Electron 멀티 OS (`win32-x64`, `darwin-arm64`, `linux-x64`)
- **AI 2-모드**:
  1. **MCP + Cloudflare Tunnel**: Bearer Token 인증 로컬 MCP 서버 + `cloudflared` 1-클릭 터널
  2. **임베드 Antigravity CLI**: `antigravity` / `gemini` / Shell 터미널 내장 실행

## 다운로드 (GitHub Actions)
`Actions` 탭의 **Build Codock Studio** 워크플로우에서 OS별 빌드 결과물을 바로 다운로드할 수 있습니다.
- `codock-Windows-x64` (`.exe` 설치형 / 포터블)
- `codock-macOS-arm64` (`.dmg` / `.zip`)
- `codock-Linux-x64` (`.AppImage` / `.tar.gz`)
- `codock-web-bdm` (`codock.web.BDM`)

## 로컬 개발
```bash
npm install
npm run start:electron   # Electron 데스크톱 실행
npm run dev              # 웹 모드 실행
```
