# Codock 두 사용자 흐름 · GitHub Actions / 정적 배포 가이드 · Bo-dock SDK URL 참조 (Round 69 · v0.9.8)

Codock Studio는 같은 프로젝트(`codock.project.json`)를 두 가지 흐름으로 빌드합니다.
① **데스크톱 흐름**(로컬 앱/CLI → AI 편집 → 로컬 빌드)과 ② **웹/폰 흐름**(AI 환경의 CLI가 띄운 역방향 터널 → 브라우저 편집 → GitHub Actions 빌드)입니다.

---

## 1. 흐름 ① — 데스크톱 (로컬 앱 / CLI 터널 → AI 편집 → 로컬 빌드)

1. **Codock Studio 데스크톱 앱 실행** (`npm run start:electron` 또는 릴리스 설치 파일).
2. **로컬 MCP + Quick Tunnel (선택)**: `MCP` 패널에서 `로컬 MCP 시작` → 필요하면 `Quick Tunnel (*.trycloudflare.com) 함께 열기`.
   - MCP 서버는 `127.0.0.1` 루프백에만 바인딩되고 세션별 Bearer 토큰(`cdk_...`)으로 보호됩니다.
   - CLI 단독: `codock mcp [dir] [--tunnel] [--port 47821]`.
3. **AI 편집**: AI 도구(MCP 클라이언트)가 `read_ui_tree` / `update_ui_tree` / `read_code` / `write_code` / `export_bdm` 등 14종 MCP 도구로 프로젝트를 수정합니다.
4. **로컬 빌드**:
   - 웹 모듈: `*.web.BDM` / 웹 배포 번들 ZIP
   - Flutter: `*-flutter-app.zip` → 로컬 `flutter build` (`node scripts/build-flutter-local.mjs --project ./my-app --target windows|macos|linux|apk|ios`) 또는 `.flutter.BDM`(`CODOCK_EVC_COMPILER` 설정 시)
   - Electron 독립 앱: Windows/macOS/Linux 번들

---

## 2. 흐름 ② — 웹/폰 (AI 환경 CLI 설치 → 터널 주소 → 브라우저 편집 → GitHub Actions 빌드)

1. **AI 환경(클라우드 VM·원격 PC·집 PC)에서 Codock 저장소 준비**
   ```bash
   npm install
   npm run build:web && npm run build:electron   # 웹 에디터 dist + CLI 서버(dist-electron)
   ```
2. **CLI 역방향 터널 실행** (`--tunnel`을 명시한 경우에만 `cloudflared` Quick Tunnel을 실행합니다):
   ```bash
   codock edit [프로젝트폴더] --tunnel            # 기본 포트 47821, 바인딩 127.0.0.1
   codock edit [프로젝트폴더] --port 47821        # 터널 없이 로컬 전용
   ```
   CLI 출력 예:
   ```
   [codock] 로컬 주소(127.0.0.1 전용): http://127.0.0.1:47821/#token=cdk_<36 hex>
   [codock] 역방향 터널 주소(브라우저에서 열기): https://codock.753210.xyz/?tunnel=https%3A%2F%2F<random>.trycloudflare.com#token=cdk_<36 hex>
   ```
3. **폰/다른 PC 브라우저에서 터널 주소 열기**:
   - `https://codock.753210.xyz/?tunnel=<encoded-trycloudflare-url>#token=<세션토큰>`
   - 사이트 껍데기(`TunnelShell`)가 `tunnel` 파라미터를 검증(`https://<단일 라벨>.trycloudflare.com`만 허용)하고, 통과하면 웹 에디터를 전체 화면 iframe으로 연결합니다. 모바일 레이아웃(상단 상태 바 + 새로고침 + safe-area)을 지원합니다.
   - 잘못된 주소(다른 도메인, 경로/포트/인증 정보 포함, 토큰이 쿼리에 있는 경우 등)는 명확한 한국어 오류 카드를 표시합니다.
4. **브라우저 편집**: 터널이 가리키는 로컬 CLI 서버(`127.0.0.1:47821`)가 `dist/`의 웹 에디터 UI를 서빙합니다.
5. **빌드 — GitHub Actions로 위임**:
   - `ExportModal`에서 `Flutter 외부 독립 앱 (*-flutter-app.zip)` 패키지 빌드 → zip 안의 `.github/workflows/build.yml`을 GitHub 저장소에 push → Actions에서 `build-android` / `build-ios` / `build-windows` / `build-macos` 잡 실행 → Artifacts 다운로드.
   - 웹 배포 번들(`index.html + app.js + wrangler.toml`)은 Cloudflare Workers/Pages 또는 임의 정적 호스팅에 배포합니다.

### 보안 경계 (흐름 ②)
| 항목 | 규칙 |
| --- | --- |
| 바인딩 | CLI 에디터 서버는 항상 `127.0.0.1` 전용 (LAN 노출 없음) |
| 세션 토큰 | 실행마다 새로 생성되는 `cdk_<36 hex>` Bearer 토큰, `Authorization: Bearer` + `timingSafeEqual` 비교 |
| 토큰 위치 | URL **fragment(`#token=`)만** — 쿼리(`?token=`)는 거부. iframe `src`에도 fragment로만 전달, `referrerPolicy="no-referrer"` |
| Host 검증 | 루프백 또는 현재 활성 `*.trycloudflare.com` 터널 호스트와 정확히 일치만 허용 (DNS 리바인딩 차단) |
| Origin 검증 | 루프백 또는 활성 터널 오리진만 허용 |
| CSP | `frame-ancestors https://codock.753210.xyz https://edit.codock.753210.xyz` — `X-Frame-Options`는 설정하지 않음 |
| MCP | **웹 버전(`codock.753210.xyz`)에는 MCP가 없습니다.** MCP/AI 접근은 로컬 앱 또는 `codock mcp`의 로컬/터널 서버로만 제공됩니다 |
| API | `/api/session`, `/api/project`는 Bearer 토큰 필수. `/api/health`만 무인증 상태 확인용 |

---

## 3. GitHub Actions / 정적 배포 가이드

### 3.1 내보낸 Flutter 프로젝트의 `.github/workflows/build.yml`
`*-flutter-app.zip` 안에 포함되는 템플릿은 아래 4개 잡을 가집니다.

| 잡 | 러너 | 산출물 | 비고 |
| --- | --- | --- | --- |
| `build-android` | `ubuntu-latest` | `app-android` (APK) | `flutter build apk --release` |
| `build-windows` | `windows-latest` | `app-windows` (ZIP) | Visual Studio C++ 워크로드 필요 |
| `build-macos` | `macos-latest` | `app-macos` (ZIP) | `flutter build macos --release` |
| `build-ios` | `macos-latest` | `app-ios` (Runner.app ZIP) | `flutter build ios --release --no-codesign`, macOS + Xcode 필요 |

- Flutter **web 타깃은 내보내기 템플릿에서 제외**됩니다(사용자 지시). 웹은 `.web.BDM` / 웹 배포 번들을 사용하세요.
- 사용법: zip을 풀어 GitHub 저장소 `main`에 push하거나 Actions → **Run workflow**(`workflow_dispatch`) 실행.

### 3.2 정적 배포
- **웹 배포 번들**: `codock pack-web-deploy [dir] [outDir]` → `index.html`, `app.js`, `wrangler.toml`. Cloudflare Workers/Pages, GitHub Pages, Netlify, Firebase Hosting 등 정적 호스팅에 그대로 올릴 수 있습니다.
- **Codock 웹 에디터 자체 배포**(저장소 루트):
  ```bash
  npm run build:web
  firebase deploy --only hosting:codock-edit-753210
  ```
  `firebase.json`의 두 호스팅 타깃(`codock-edit-753210`, `codock-by-jiwho`) 모두 `dist`를 서빙합니다.
- **데스크톱 릴리스**: 저장소 `.github/workflows/build.yml`의 `Build Codock Studio` 워크플로우가 Windows/Linux/macOS 빌드와 `codock.web.BDM`을 생성합니다. `v*` 태그 푸시 또는 `workflow_dispatch(publish_release=true)`로 릴리스합니다(`package.json` 버전은 `0.9.8`, 현재 공개 `releases/latest`는 `v0.5.1`).

### 3.3 보안 체크리스트
- `firebase*.json`, `.firebaserc`, `.github/workflows/deploy-web.yml`, `apps/bodock_tools/`는 수정하지 않습니다.
- 세션 토큰·터널 URL을 로그/스크린샷/이슈에 남기지 않습니다. CLI 출력의 `#token=`은 비밀로 취급하세요.
- `codock.753210.xyz` 셸은 검증된 `*.trycloudflare.com` 한 개 주소만 iframe으로 엽니다.

---

## 4. Bo-dock SDK URL 참조 스키마

보독 공식 SDK 확장 저장소: **`https://github.com/hiJiwho/bodock-sdk`** (공개 저장소, 매니페스트 `codock-sdk.json`).

`sdk/codock-sdk-extension.ts`가 아래 참조 스키마를 제공합니다.

```ts
import {
  BODOCK_SDK_REPO_URL,
  buildBodockSdkUrlReference,
  normalizeGitHubSdkUrl,
} from './sdk/codock-sdk-extension';

BODOCK_SDK_REPO_URL; // 'https://github.com/hiJiwho/bodock-sdk'
buildBodockSdkUrlReference(); // { id: 'bodock-sdk', repoUrl, ref: 'HEAD', manifestPath: 'codock-sdk.json',
                              //   manifestUrl: 'https://raw.githubusercontent.com/hiJiwho/bodock-sdk/HEAD/codock-sdk.json' }
normalizeGitHubSdkUrl('https://github.com/hiJiwho/bodock-sdk'); // { valid: true, rawUrl: .../HEAD/codock-sdk.json, repoUrl }
```

| 필드 | 값 | 설명 |
| --- | --- | --- |
| `id` | `bodock-sdk` | 확장 고유 ID (예약 접두사 `sys-`/`mod-` 불가) |
| `repoUrl` | `https://github.com/hiJiwho/bodock-sdk` | 공식 저장소 URL |
| `ref` | `HEAD` 또는 브랜치/태그 (`^[A-Za-z0-9._-]{1,128}$`) | 잘못된 ref는 `HEAD`로 폴백 |
| `manifestPath` | `codock-sdk.json` | 저장소 루트 매니페스트 |
| `manifestUrl` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/<ref>/codock-sdk.json` | `normalizeGitHubSdkUrl` 결과와 동일 |

- 블록 툴박스의 **`+ 확장(SDK) 추가`** 에 `https://github.com/hiJiwho/bodock-sdk`를 입력하면 이 스키마로 정규화·검증·로드됩니다(HTTPS + `github.com`/`raw.githubusercontent.com`만 허용).
- 저장소가 아직 생성되지 않았거나 비공개이면 로드 오류 메시지(`HTTP 404` 등)가 표시됩니다.

### 4.1 Bo-dock SDK URL 실제 매핑 (라이브 vs 전환 예정 — 2026-12-27 기준)

`hiJiwho/bodock-sdk` 공개 저장소는 아직 생성 전(GitHub App `Administration` 권한 필요)입니다. 아래 두 주소를 코드·문서에서 구분해 사용합니다 (`sdk/codock-sdk-extension.ts`의 `BODOCK_SDK_LIVE_RAW_BASE`, `BODOCK_SDK_PLANNED_RAW_BASE`, `resolveBodockSdkAssetUrls()`).

| 자산 | 지금 당장 살아있는 실제 URL (`live`) | 리포 생성 후 전환 예정 URL (`planned`) |
| --- | --- | --- |
| SDK 번들(원샷 스크립트) | `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.js` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.js` |
| SDK ES 모듈 | `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.mjs` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.mjs` |
| TypeScript 타입 | `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.d.ts` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.d.ts` |
| CLI | `https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-cli.mjs` | `https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-cli.mjs` |
| BDM 매니페스트 `sdk` 필드 | `"sdk": "https://raw.githubusercontent.com/hiJiwho/Bodock/main/sdk/bodock-sdk/bodock-sdk.js"` | `"sdk": "https://raw.githubusercontent.com/hiJiwho/bodock-sdk/main/bodock-sdk.js"` |

- BDM 매니페스트 예시: `{ "id": "my-class-module", "version": "1.0.0", "tier": "third", "sdk": "<위 live URL>", "sdkVersion": "2.0.0" }`
- `codock-sdk.json` 확장 매니페스트(선언적 블록 확장)는 `https://github.com/hiJiwho/bodock-sdk` URL 참조 스키마(§4 상단)를 사용합니다.
- 전환 시점: `hiJiwho/bodock-sdk` 리포가 생성되면 `planned` 주소가 표준이 됩니다(현재는 `live`만 동작).
