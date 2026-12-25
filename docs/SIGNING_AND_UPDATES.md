# Electron 코드서명 · macOS 공증 · 자동 업데이트 가이드 (CDX-11)

> **현재 상태 (뼈대 준비 완료 · 기본 비활성화)**  
> 이 문서는 Codock Studio Electron 데스크톱 앱의 **macOS 코드서명/공증**, **Windows 코드서명**, **자동 업데이트(`electron-updater`)** 활성화 절차와 사전 결정 사항을 정리합니다.  
> 인증서·시크릿이 설정되지 않은 기본 상태에서는 기존과 동일하게 **미서명(unsigned) 빌드**로 동작하며, 로컬 개발·PR CI·기존 배포 흐름에 영향을 주지 않습니다.

---

## 1. 지후 결정 필요 사항 (활성화 전 필수 의사결정)

실제 서명·공증·자동 업데이트를 켜기 전에 아래 3가지 항목에 대한 결정이 필요합니다.

| 항목 | 결정 필요 내용 | 미확보 시 현재 동작 |
| :--- | :--- | :--- |
| **1. Apple Developer 계정** | Apple Developer Program 가입(연 $99), `Developer ID Application` 인증서 발급, 공증 인증 방식 선택(권장: App Store Connect API Key vs Apple ID + App-Specific Password) | macOS 앱은 `identity: null`, `notarize: false`로 미서명 빌드 (최초 실행 시 Gatekeeper 우회 필요) |
| **2. Windows 코드서명 인증서** | OV/EV 코드서명 인증서(`.pfx`) 또는 Azure Trusted Signing 도입 여부 결정 (SmartScreen 경고 해소 수준 및 연간 비용 검토) | Windows `.exe` / `.zip`은 미서명 빌드 (설치 시 SmartScreen 확인 창 표시 가능) |
| **3. 업데이트 서버 · 배포 정책** | 업데이트 피드 호스팅 선택(**GitHub Releases** vs 자체 HTTPS 정적 서버/Cloudflare R2), 업데이트 UX 정책(**사용자 확인 후 다운로드** 권장 vs 자동 다운로드), 릴리스 채널(`latest` / `beta`) | `electron-updater` 미설치·기본 비활성(`CODOCK_ENABLE_AUTO_UPDATE` 미설정), `publish: null`, 무단 다운로드 없음 |

---

## 2. 조건부 빌드 구조 개요

- **`electron-builder.config.cjs`**: 기존 `package.json`의 정적 `"build"` 설정을 환경변수 기반 조건부 설정으로 분리했습니다.
- **`scripts/electron-signing-config.cjs`**: 환경변수 존재 여부에 따라 macOS 서명, macOS 공증, Windows 서명, 업데이트 `publish` 설정을 자동으로 켜거나 기존 unsigned 기본값으로 유지합니다.
- **`build/entitlements.mac.plist`**: macOS Hardened Runtime 공증에 필요한 기본 entitlements(`allow-jit`, `allow-unsigned-executable-memory`, `disable-library-validation`, `network.client`, `network.server`)가 준비되어 있습니다.
- **`electron/updater.ts`**: `CODOCK_ENABLE_AUTO_UPDATE` 옵션 플래그와 안전한 기본값(`autoDownload = false`, `autoInstallOnAppQuit = false`)만 갖춘 뼈대입니다. 기본값에서는 네트워크 요청이나 다운로드를 전혀 수행하지 않습니다.
- **`.github/workflows/build.yml`**: GitHub Secrets가 등록된 경우에만 `CSC_IDENTITY_AUTO_DISCOVERY=true` 및 서명·공증 환경변수를 전달하며, 시크릿이 없으면 기존과 동일하게 `CSC_IDENTITY_AUTO_DISCOVERY=false`로 미서명 빌드합니다.

현재 환경의 서명/업데이트 상태는 아래 명령으로 바로 점검할 수 있습니다.

```bash
npm run signing:status
```

---

## 3. 필요한 인증서 및 GitHub Actions 시크릿 목록

> **보안 원칙**: 인증서 파일(`.p12`, `.pfx`, `.p8`)과 비밀번호는 **절대 Git 저장소에 커밋하지 마세요.** 반드시 GitHub Repository Secrets (`Settings → Secrets and variables → Actions`)에만 등록합니다.

### 3-1. macOS 코드서명 (필수 선행)

| 시크릿 / 환경변수 | 설명 | 비고 |
| :--- | :--- | :--- |
| `CSC_LINK` | `Developer ID Application` `.p12` 인증서의 base64 문자열 (또는 파일 경로) | `base64 -i cert.p12 \| pbcopy` |
| `CSC_KEY_PASSWORD` | `.p12` 파일 내보내기 비밀번호 | `CSC_LINK`와 함께 설정 필수 |
| `CSC_NAME` *(로컬 선택)* | 로컬 macOS 키체인 서명 시 인증서 이름 | CI에서는 `CSC_LINK` 방식 권장 |

### 3-2. macOS 공증 (Notarization — `electron-builder` v26 `@electron/notarize`)

macOS 코드서명이 활성화된 상태에서 아래 **방식 A(권장)** 또는 **방식 B** 중 하나를 설정하면 `mac.notarize = true`가 자동 활성화됩니다.

**방식 A: App Store Connect API Key (권장)**

| 시크릿 / 환경변수 | 설명 |
| :--- | :--- |
| `APPLE_API_KEY` | `.p8` API 키 파일 경로 또는 내용 |
| `APPLE_API_KEY_ID` | App Store Connect API Key ID |
| `APPLE_API_ISSUER` | App Store Connect Issuer ID (UUID) |

**방식 B: Apple ID + App-Specific Password**

| 시크릿 / 환경변수 | 설명 |
| :--- | :--- |
| `APPLE_ID` | Apple Developer 계정 이메일 |
| `APPLE_APP_SPECIFIC_PASSWORD` | Apple ID 앱 전용 암호 (`appleid.apple.com`에서 발급) |
| `APPLE_TEAM_ID` | 10자리 Apple Developer Team ID |

### 3-3. Windows 코드서명

| 시크릿 / 환경변수 | 설명 | 비고 |
| :--- | :--- | :--- |
| `WIN_CSC_LINK` | Windows 코드서명 `.pfx` 인증서의 base64 문자열 (또는 파일 경로) | `CSC_LINK`와 분리 관리 권장 |
| `WIN_CSC_KEY_PASSWORD` | `.pfx` 비밀번호 | `WIN_CSC_LINK`와 함께 설정 필수 |
| `WIN_TIMESTAMP_SERVER` *(선택)* | RFC 3161 타임스탬프 서버 HTTPS URL | 기본값: `https://timestamp.digicert.com` (`https://` 필수) |
| `WIN_PUBLISHER_NAME` *(선택)* | 인증서 주체(Publisher) 이름 | 설정 시 `signtoolOptions.publisherName`에 반영 |
| `WIN_CERTIFICATE_SHA1` *(로컬/하드웨어 토큰 선택)* | Windows 인증서 저장소 SHA-1 지문 | EV 토큰 로컬 서명 시 사용 |

### 3-4. 자동 업데이트 옵션 플래그 (결정 후 활성화)

| 환경변수 | 설명 | 기본값 |
| :--- | :--- | :--- |
| `CODOCK_ENABLE_AUTO_UPDATE` | 런타임 자동 업데이트 뼈대 opt-in (`1` 또는 `true`) | 미설정(비활성) |
| `CODOCK_AUTO_UPDATE_PROVIDER` | `electron-builder` publish 공급자 (`github` 또는 `generic`) | 미설정(`publish: null`) |
| `CODOCK_AUTO_UPDATE_URL` | `generic` 공급자 사용 시 업데이트 서버 HTTPS URL | 미설정 |
| `CODOCK_AUTO_UPDATE_CHANNEL` | 업데이트 채널 (`latest`, `beta` 등) | `latest` |

---

## 4. 단계별 활성화 절차

### Step 1. macOS 코드서명 및 공증 켜기
1. Apple Developer 계정에서 `Developer ID Application` 인증서를 발급받고 `.p12`로 내보냅니다.
2. `.p12`를 base64로 인코딩해 GitHub Secrets에 `CSC_LINK`, `CSC_KEY_PASSWORD`로 등록합니다.
3. App Store Connect API Key(`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`) 또는 Apple ID(`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) 시크릿을 등록합니다.
4. `build/entitlements.mac.plist`에 번들 바이너리(`cloudflared` 등) 실행 권한이 충분한지 테스트 빌드(`workflow_dispatch`)로 검증합니다.
5. 빌드된 `.app` / `.dmg`에서 아래 명령으로 서명 및 공증 스테이플을 확인합니다.
   ```bash
   codesign --verify --deep --strict --verbose=2 "Codock Studio.app"
   spctl --assess --type execute --verbose "Codock Studio.app"
   ```

### Step 2. Windows 코드서명 켜기
1. 코드서명 인증서(`.pfx`)를 base64로 인코딩해 GitHub Secrets에 `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`로 등록합니다. (필요 시 `WIN_TIMESTAMP_SERVER` 지정)
2. `workflow_dispatch`로 Windows 빌드를 실행하고 생성된 `.exe`의 디지털 서명을 확인합니다.
   ```powershell
   Get-AuthenticodeSignature .\release\Codock-Studio-Setup.exe
   ```

### Step 3. 자동 업데이트(`electron-updater`) 활성화 (업데이트 서버·서명 인증서 확보 후)
1. **선행 조건 확인**: macOS 서명·공증과 Windows 서명, 업데이트 서버(GitHub Releases 또는 자체 HTTPS 서버) 결정이 완료되어야 합니다.
2. 의존성 설치:
   ```bash
   npm install electron-updater
   ```
3. `electron/updater.ts`의 `TODO(CDX-11)` 주석 위치에 사용자 승인 기반 업데이트 확인(`checkForUpdates()`) 및 렌더러 알림 IPC를 연결합니다. (무단 자동 다운로드 방지를 위해 `autoDownload = false` 유지 권장)
4. 릴리스 워크플로에서 `CODOCK_AUTO_UPDATE_PROVIDER`(및 필요 시 `CODOCK_AUTO_UPDATE_URL`)를 설정하고, `latest.yml` / `latest-mac.yml` 메타데이터가 릴리스 에셋에 포함되도록 `artifact_glob`을 확장합니다.

---

## 5. 기존 빌드·배포 흐름과의 호환성

- `npm run dev`, `npm run typecheck`, `npm test`, `npm run build:web`, `npm run pack:bdm`은 인증서 없이 기존과 동일하게 동작합니다.
- `npm run dist:win`, `npm run dist:mac`, `npm run dist:mac:x64`, `npm run dist:linux`는 모두 `--publish never`를 유지하므로 의도치 않은 외부 배포가 발생하지 않습니다.
- `README.md` 및 `docs/FLUTTER_LOCAL_BUILD.md`의 기존 웹/Flutter/Store PR 흐름(CDX-6, CDX-7, CDX-10 포함)은 변경되지 않습니다.
