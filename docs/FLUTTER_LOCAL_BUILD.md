# Codock 전환 규칙 및 최소 로컬 Flutter 빌드 가이드

## 1. 프로젝트 유형 및 내보내기 전환 규칙

Codock은 런타임 경계와 동작 신뢰성을 보장하기 위해 아래 전환 규칙을 코드 및 UI 레벨에서 강제합니다.

| 프로젝트 유형 | 허용되는 내보내기 / 전환 | 차단되는 내보내기 / 전환 |
| :--- | :--- | :--- |
| **웹 모듈 (`bodock-web`)** | `웹 → 일렉트론 허용` (`.web.BDM`, 웹 배포 ZIP, Electron 독립 앱) | `웹 → 플러터 전환 차단` (`.flutter.BDM`, Flutter 독립 앱) |
| **Electron 독립 앱 (`electron-app`)** | Electron 독립 앱, `.web.BDM`, 웹 배포 ZIP (`bodock-web ↔ electron-app` 전환 허용) | `웹 → 플러터 전환 차단` (`.flutter.BDM`, Flutter 독립 앱) |
| **Flutter 프로젝트 (`bodock-flutter`)** | `플러터 앱 ↔ 플러터 BDM 허용` (Flutter 독립 앱 `*-flutter-app.zip`, `.flutter.BDM`) | 웹/Electron 내보내기 (`.web.BDM`, 웹 배포 ZIP, Electron) |

> **참고**: 웹 프로젝트는 DOM/HTML/CSS 런타임에 의존하므로 Flutter 위젯 트리로 자동 전환되지 않습니다. Flutter 앱이나 `.flutter.BDM`이 필요하면 프로젝트 생성 단계에서 **Flutter 프로젝트(`bodock-flutter`)**로 시작해 주세요.
>
> **`.flutter.BDM` 빌드 현황 (준비 중)**: `.flutter.BDM` 패키징에는 `dart_eval` 바이트코드(`module.evc`) 컴파일러(`CODOCK_EVC_COMPILER` 환경변수)가 필요합니다. 기본 웹/데스크톱 환경에서는 컴파일러가 포함되어 있지 않아 `.flutter.BDM` 내보내기가 **준비 중(비활성)** 상태로 표시됩니다.
> - **활성화 방법**: ① `dart_eval` `module.evc` 컴파일러를 설치 → ② `CODOCK_EVC_COMPILER` 환경변수에 실행 파일 경로를 지정(Windows 예: `setx CODOCK_EVC_COMPILER C:\path\to\evc-compiler.exe`) → ③ **Codock Studio 재시작**.
> - **내장 컴파일러 경로(외부 바이너리 없이)**: Codock 설치본/저장소의 `tools/evc_compiler`(dart_eval + flutter_eval 1.0.1)와 Flutter SDK(`flutter` 실행 파일이 `FLUTTER_ROOT` 또는 `PATH`에 있어야 함)가 있으면 `CODOCK_EVC_COMPILER` 없이도 자동으로 `flutter test test/compile_evc_test.dart` 컴파일을 사용합니다. 첫 실행 전에 `tools/evc_compiler` 폴더에서 `flutter pub get`(네트워크 필요)으로 의존성을 받아 두어야 합니다. Flutter SDK를 찾지 못하면 같은 "컴파일러 미설정" 안내가 표시됩니다.
> - **대체 내보내기**: 지금은 **`*-flutter-app.zip` (Flutter 독립 앱)** 또는 **`.web.BDM`**으로 빌드해 주세요.

---

## 2. 최소 로컬 Flutter 빌드 환경 (OS별 필수 도구)

로컬에서 `*-flutter-app.zip`을 직접 빌드할 때는 전체 IDE 대신 아래 최소 도구만 설치하면 됩니다.

### 공통 필수
- **Git** + **Flutter SDK** (Dart SDK 포함)

### Windows
- **Windows 데스크톱 앱 (`windows`)**:
  ```powershell
  winget install --id Git.Git -e
  winget install --id Google.Flutter -e
  winget install --id Microsoft.VisualStudio.2022.BuildTools -e
  ```
  - Visual Studio Build Tools 설치 시 **"Desktop development with C++"** 워크로드만 선택하면 됩니다.
- **Android APK (`apk`)**: Android Command-line Tools (`ANDROID_SDK_ROOT`) + `flutter doctor --android-licenses`

### macOS
```bash
xcode-select --install
brew install --cask flutter
```
- **iOS 빌드 (`ios`)**: 위 도구에 더해 **Xcode 앱**(App Store)과 **CocoaPods**(`brew install cocoapods` 또는 `sudo gem install cocoapods`)가 필요합니다. iOS 빌드는 **macOS + Xcode 전용**이며 Windows/Linux에서는 GitHub Actions의 `build-ios` 잡(`macos-latest`)을 사용하세요.

### Linux (Ubuntu / Debian 기준)
```bash
sudo apt-get update && sudo apt-get install -y git curl clang cmake ninja-build pkg-config libgtk-3-dev
```
- 이어서 [Flutter Linux 공식 설치 가이드](https://docs.flutter.dev/get-started/install/linux)에 따라 Flutter SDK를 `PATH`에 추가합니다.

---

## 3. 로컬 빌드 실행 방법

### 방법 A: 내보낸 `*-flutter-app.zip` 내부 스크립트 사용
압축을 푼 폴더에서 OS에 맞는 스크립트를 바로 실행합니다.

- **Windows (PowerShell)**:
  ```powershell
  .\build-local.ps1              # Windows 릴리즈 빌드
  .\build-local.ps1 -Target apk  # Android APK 릴리즈 빌드
  ```
- **macOS / Linux (Bash)**:
  ```bash
  chmod +x ./build-local.sh
  ./build-local.sh               # macOS는 macos, Linux는 linux 자동 감지
  ./build-local.sh apk           # Android APK 릴리즈 빌드
  ./build-local.sh ios           # iOS 릴리즈 빌드 (macOS + Xcode + CocoaPods 필요, --no-codesign)
  ```

### 방법 B: Codock 저장소 CLI 헬퍼 사용
```bash
# 1) 환경 및 누락 도구만 점검
node scripts/build-flutter-local.mjs --project ./my-flutter-app --check-only

# 2) 플랫폼 파일 생성 + 의존성 설치 + 릴리즈 빌드 실행
node scripts/build-flutter-local.mjs --project ./my-flutter-app

# 3) iOS 빌드 (macOS + Xcode + CocoaPods 필요, --no-codesign)
node scripts/build-flutter-local.mjs --project ./my-flutter-app --target ios
```

---

## 4. 로컬 설치 없이 빌드하기 (GitHub Actions Fallback)

로컬 PC에 Flutter SDK나 Visual Studio / Xcode를 설치하지 않아도, 내보낸 `*-flutter-app.zip`에 포함된 **`.github/workflows/build.yml`** 로 클라우드에서 바로 빌드할 수 있습니다.

1. 압축을 푼 Flutter 프로젝트 폴더를 GitHub 저장소에 push합니다.
2. GitHub 저장소의 **Actions** 탭에서 워크플로우(`workflow_dispatch`)를 실행하거나 `main` 브랜치에 push합니다.
3. 빌드가 끝나면 Artifacts에서 아래 결과물을 바로 내려받습니다.
   - `app-android` (`app-release.apk`)
   - `app-windows` (`app-windows.zip`)
   - `app-macos` (`app-macos.zip`)
   - `app-ios` (`app-ios.zip` — `Runner.app`, `macos-latest` · `build-ios` 잡, `--no-codesign`)

> Flutter **web 타깃은 내보내기 템플릿에서 제외**됩니다(사용자 지시). 웹은 `.web.BDM` 또는 웹 배포 번들을 사용하세요.
