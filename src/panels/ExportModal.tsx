import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isEscapeKey, isTopActiveModal, useModalA11y } from '../utils/useModalA11y';
import { redactErrorText } from '../utils/errorRedaction';
import { useBackdropDismiss } from '../utils/useBackdropDismiss';
import JSZip from 'jszip';
import {
  buildLiveFlutterDartPreview,
  buildLiveFlutterStandaloneDartPreview,
} from '../utils/liveTranspiler';
import { Copy, Download, FolderOpen, GitPullRequest, Github, Globe, Layers, Monitor, X } from 'lucide-react';
import {
  buildBdmManifest,
  checkEmptyProject,
  formatMissingBdmMetaKo,
  formatReviewPolicyKo,
  getFlutterExportCompatibility,
  getMissingRequiredBdmMeta,
  getWebExportCompatibility,
  serializeBdmManifest,
  validateBdmManifest,
  validateForStorePr,
} from '../../sdk/bdm-manifest';
import {
  canExportTarget,
  CONVERSION_RULES_SUMMARY,
  FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
  FLUTTER_BDM_WEB_UNAVAILABLE_REASON,
  getFlutterBdmAvailability,
} from '../../sdk/conversion-rules';
import {
  buildBrowserStorePrBundle,
  buildBrowserWebBdmPackage,
  buildStorePrCommand,
  buildWebDeployBundleFiles,
} from '../../sdk/web-bdm-browser';
import { buildFlutterStandalonePubspecYaml, sanitizeDartPackageName } from '../../sdk/flutter-pubspec';
import {
  analyzeDualRuntimeCompliance,
  buildDualBranchTemplateSnippet,
} from '../../sdk/dual-runtime-guard';
import type { CodockProject, ElectronPlatform, ExportResult } from '../types/project';
import { GitHubUploadModal } from '../components/GitHubUploadModal';
import { createExportRequestId, getElectronRuntimeFallbackAction } from './exportResultHelpers';
import {
  getStudioModeDescriptor,
  getStudioTargetPlatform,
  type StudioMode,
} from '../../sdk/studio-mode';

interface ExportModalProps {
  project: CodockProject;
  onClose: () => void;
  onNotify: (msg: string) => void;
  isSignedIn?: boolean;
  onRequireLogin?: () => void;
  /** CDK-R80-03: active studio mode — drives the default Export target guide/badge. */
  studioMode?: StudioMode;
}

const ALL_PLATFORMS: Array<{ id: ElectronPlatform; label: string }> = [
  { id: 'win32-x64', label: 'Windows (x64)' },
  { id: 'darwin-arm64', label: 'macOS (Apple Silicon)' },
  { id: 'linux-x64', label: 'Linux (x64)' },
];

function sanitizeBuildScriptComment(value: string): string {
  return String(value ?? '').replace(/[\r\n\u0000\u0085\u2028\u2029]/g, ' ').trim();
}

function buildLocalWindowsPs1(appName: string): string {
  const safeAppName = sanitizeBuildScriptComment(appName);
  return `# Minimal Local Flutter Build Script (Windows) — ${safeAppName}
param(
  [ValidateSet("windows", "apk", "web")]
  [string]$Target = "windows"
)

$ErrorActionPreference = "Stop"

Write-Host "[Codock] Flutter 로컬 빌드 환경 확인 중 (타깃: $Target)..." -ForegroundColor Cyan

if (-not (Get-Command flutter -ErrorAction SilentlyContinue)) {
  Write-Host "[오류] flutter 명령어를 찾을 수 없습니다." -ForegroundColor Red
  Write-Host ""
  Write-Host "최소 설치 단계 (Windows):" -ForegroundColor Yellow
  Write-Host "  1) winget install --id Git.Git -e"
  Write-Host "  2) winget install --id Google.Flutter -e"
  Write-Host "  3) Windows 앱 빌드 시: Visual Studio Build Tools ('Desktop development with C++' 워크로드만 선택)"
  Write-Host "     winget install --id Microsoft.VisualStudio.2022.BuildTools -e"
  Write-Host ""
  Write-Host "로컬 설치 없이 빌드하려면 .github/workflows/build.yml (GitHub Actions)을 사용하세요." -ForegroundColor Green
  Write-Host "iOS 빌드는 macOS + Xcode가 필요합니다 (Windows에서는 GitHub Actions build-ios 잡 사용)." -ForegroundColor Yellow
  exit 1
}

if ($Target -eq "windows") {
  $vsWhere = "\${env:ProgramFiles(x86)}\\Microsoft Visual Studio\\Installer\\vswhere.exe"
  if (-not (Test-Path $vsWhere)) {
    Write-Host "[경고] Visual Studio Build Tools (C++ 워크로드)가 감지되지 않았습니다." -ForegroundColor Yellow
    Write-Host "  설치: winget install --id Microsoft.VisualStudio.2022.BuildTools -e (C++ 데스크톱 개발 워크로드)"
    Write-Host "  또는 로컬 설치 없이 .github/workflows/build.yml (GitHub Actions)로 빌드할 수 있습니다."
  }
}

$Platform = if ($Target -eq "apk") { "android" } else { $Target }
Write-Host "[Codock] flutter create --platforms=$Platform ." -ForegroundColor Cyan
flutter create --platforms=$Platform .

Write-Host "[Codock] flutter pub get" -ForegroundColor Cyan
flutter pub get

Write-Host "[Codock] flutter build $Target --release" -ForegroundColor Cyan
flutter build $Target --release

Write-Host "[Codock] 빌드 완료! 출력 경로: build\\" -ForegroundColor Green
`;
}

function buildLocalPosixSh(appName: string): string {
  const safeAppName = sanitizeBuildScriptComment(appName);
  return `#!/usr/bin/env bash
# Minimal Local Flutter Build Script (macOS / Linux) — ${safeAppName}
set -euo pipefail

OS_NAME="$(uname -s)"
DEFAULT_TARGET="linux"
if [ "$OS_NAME" = "Darwin" ]; then
  DEFAULT_TARGET="macos"
fi
TARGET="\${1:-$DEFAULT_TARGET}"

if [ "$TARGET" = "ios" ] && [ "$OS_NAME" != "Darwin" ]; then
  echo "[오류] iOS 빌드는 macOS + Xcode가 필요합니다. macOS에서 실행하거나 GitHub Actions의 build-ios 잡(macos-latest)을 사용하세요."
  exit 1
fi

echo "[Codock] Flutter 로컬 빌드 환경 확인 중 (OS: $OS_NAME, 타깃: $TARGET)..."

if ! command -v flutter >/dev/null 2>&1; then
  echo "[오류] flutter 명령어를 찾을 수 없습니다."
  echo ""
  if [ "$OS_NAME" = "Darwin" ]; then
    echo "최소 설치 단계 (macOS):"
    echo "  1) xcode-select --install"
    echo "  2) brew install --cask flutter"
  else
    echo "최소 설치 단계 (Linux):"
    echo "  1) sudo apt-get update && sudo apt-get install -y git curl clang cmake ninja-build pkg-config libgtk-3-dev"
    echo "  2) https://docs.flutter.dev/get-started/install/linux 에서 Flutter SDK 설치 후 PATH 등록"
  fi
  echo ""
  echo "로컬 설치 없이 빌드하려면 .github/workflows/build.yml (GitHub Actions)을 사용하세요."
  exit 1
fi

if [ "$OS_NAME" = "Darwin" ] && { [ "$TARGET" = "macos" ] || [ "$TARGET" = "ios" ]; }; then
  if ! xcode-select -p >/dev/null 2>&1; then
    echo "[오류] Xcode Command Line Tools가 필요합니다: xcode-select --install"
    echo "로컬 설치 없이 빌드하려면 .github/workflows/build.yml (GitHub Actions)을 사용하세요."
    exit 1
  fi
  if [ "$TARGET" = "ios" ] && ! command -v pod >/dev/null 2>&1; then
    echo "[오류] iOS 빌드에는 CocoaPods가 필요합니다: brew install cocoapods (또는 sudo gem install cocoapods)"
    echo "로컬 설치 없이 빌드하려면 .github/workflows/build.yml의 build-ios 잡(GitHub Actions, macos-latest)을 사용하세요."
    exit 1
  fi
elif [ "$OS_NAME" = "Linux" ] && [ "$TARGET" = "linux" ]; then
  for bin in clang cmake ninja pkg-config; do
    if ! command -v "$bin" >/dev/null 2>&1; then
      echo "[경고] 필수 도구 누락: $bin"
      echo "  설치: sudo apt-get install -y clang cmake ninja-build pkg-config libgtk-3-dev"
    fi
  done
fi

PLATFORM="$TARGET"
if [ "$TARGET" = "apk" ]; then
  PLATFORM="android"
fi

echo "[Codock] flutter create --platforms=$PLATFORM ."
flutter create --platforms="$PLATFORM" .

echo "[Codock] flutter pub get"
flutter pub get

if [ "$TARGET" = "ios" ]; then
  echo "[Codock] flutter build ios --release --no-codesign (iOS는 macOS + Xcode 필요)"
  flutter build ios --release --no-codesign
else
  echo "[Codock] flutter build $TARGET --release"
  flutter build "$TARGET" --release
fi

echo "[Codock] 빌드 완료! 출력 경로: build/"
`;
}

function buildLocalReadmeMd(appName: string): string {
  const safeAppName = sanitizeBuildScriptComment(appName);
  return `# ${safeAppName} — 최소 로컬 Flutter 빌드 가이드

이 패키지는 Codock에서 생성된 독립 Flutter 앱 프로젝트입니다.

## 1. 로컬에서 바로 빌드하기

- **Windows (PowerShell)**:
  \`\`\`powershell
  .\\build-local.ps1          # 기본값: windows
  .\\build-local.ps1 -Target apk
  \`\`\`
- **macOS / Linux (Bash)**:
  \`\`\`bash
  chmod +x ./build-local.sh
  ./build-local.sh            # macOS는 macos, Linux는 linux 자동 선택
  ./build-local.sh apk        # Android APK 빌드
  ./build-local.sh ios        # iOS 빌드 (macOS + Xcode + CocoaPods 필요, --no-codesign)
  \`\`\`

### OS별 최소 필수 도구
- **공통**: Git + Flutter SDK (Dart 포함)
- **Windows**: Visual Studio Build Tools (\`Desktop development with C++\` 워크로드만 선택) 또는 Android SDK(APK 빌드 시)
- **macOS**: \`xcode-select --install\` (Xcode Command Line Tools) — iOS 빌드는 Xcode 앱 + CocoaPods(\`brew install cocoapods\`)까지 필요
- **Linux**: \`clang\`, \`cmake\`, \`ninja-build\`, \`pkg-config\`, \`libgtk-3-dev\`
- **iOS**: macOS + Xcode 필요 (Windows/Linux에서는 GitHub Actions의 \`build-ios\` 잡 사용)

## 2. 로컬 설치 없이 빌드하기 (GitHub Actions Fallback)

로컬에 Flutter SDK를 설치하지 않아도 \`.github/workflows/build.yml\`을 통해 클라우드에서 자동 빌드할 수 있습니다.
1. 이 폴더를 GitHub 저장소에 push합니다.
2. GitHub 저장소의 **Actions → workflow_dispatch (Run workflow)** 를 실행합니다.
3. 완료 후 Artifacts에서 \`app-android\`(APK), \`app-ios\`(Runner.app ZIP), \`app-windows\`(ZIP), \`app-macos\`(ZIP)를 다운로드합니다.
`;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  project,
  onClose,
  onNotify,
  isSignedIn = true,
  onRequireLogin,
  studioMode,
}) => {
  const [selectedPlatforms, setSelectedPlatforms] = useState<ElectronPlatform[]>(['win32-x64']);
  const [autoDownloadRuntime, setAutoDownloadRuntime] = useState(true);
  const [enforceDualRuntime, setEnforceDualRuntime] = useState(true);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ExportResult[]>([]);
  // Track 70: GitHub one-click upload modal (fed by the latest .web.BDM export path).
  const [githubModal, setGithubModal] = useState<{ open: boolean; sourcePath: string }>({ open: false, sourcePath: '' });
  const [githubSourcePath, setGithubSourcePath] = useState('');
  const githubModalPendingRef = useRef(false);
  const isElectronEnv = typeof window !== 'undefined' && Boolean(window.codockElectron);
  const [evcCompilerConfigured, setEvcCompilerConfigured] = useState<boolean>(false);
  const [evcCompilerReason, setEvcCompilerReason] = useState<string | undefined>(undefined);
  const [evcCompilerMode, setEvcCompilerMode] = useState<'external-bin' | 'builtin-flutter' | undefined>(undefined);
  type LastExportAction =
    | { kind: 'store-pr' }
    | { kind: 'web-bdm' }
    | { kind: 'flutter-bdm' }
    | { kind: 'flutter-app' }
    | { kind: 'web-deploy' }
    | { kind: 'electron'; override?: { platforms?: ElectronPlatform[]; autoDownload?: boolean } };

  const isMountedRef = useRef(true);
  const busyRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);
  const activeTargetRef = useRef<ExportResult['target']>('web-bdm');
  const runGenerationRef = useRef(0);
  const lastActionRef = useRef<LastExportAction | null>(null);

  useEffect(() => {
    runGenerationRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    const pendingId = activeRequestIdRef.current;
    activeRequestIdRef.current = null;
    if (pendingId && window.codockElectron?.export?.cancel) {
      void window.codockElectron.export.cancel(pendingId).catch(() => {});
    }
    lastActionRef.current = null;
    setResults([]);
    busyRef.current = false;
    setBusy(false);
  }, [project.meta.id]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      // CDK-R61-06: invalidate in-flight generation on unmount for StrictMode double-mount safety
      runGenerationRef.current += 1;
      busyRef.current = false;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      const pendingId = activeRequestIdRef.current;
      activeRequestIdRef.current = null;
      if (pendingId && window.codockElectron?.export?.cancel) {
        void window.codockElectron.export.cancel(pendingId).catch(() => {});
      }
    };
  }, []);

  // CDK-R61-06 / CDK-R63-06: delegate secret redaction to shared errorRedaction module
  const sanitizeExportErrorText = (err: unknown): string =>
    redactErrorText(err instanceof Error ? err.message : String(err));

  // CDK-R66-05: ensure resolved IPC/bundle messages and warnings pass through redactErrorText
  const redactExportResult = (res: ExportResult): ExportResult => ({
    ...res,
    message: typeof res.message === 'string' ? redactErrorText(res.message) : res.message,
    warnings: Array.isArray(res.warnings) ? res.warnings.map((w) => redactErrorText(String(w))) : res.warnings,
  });

  const cancelActiveElectronRequest = () => {
    const pendingId = activeRequestIdRef.current;
    activeRequestIdRef.current = null;
    if (pendingId && window.codockElectron?.export?.cancel) {
      void window.codockElectron.export.cancel(pendingId).catch(() => {});
    }
  };

  const beginExportSignal = (target: ExportResult['target'] = 'web-bdm'): AbortSignal => {
    abortControllerRef.current?.abort();
    cancelActiveElectronRequest();
    runGenerationRef.current += 1;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    activeRequestIdRef.current = createExportRequestId();
    activeTargetRef.current = target;
    return controller.signal;
  };

  const isRunCurrent = (requestId: string | null, signal: AbortSignal, gen: number): boolean =>
    isMountedRef.current &&
    !signal.aborted &&
    runGenerationRef.current === gen &&
    (!requestId || activeRequestIdRef.current === requestId);

  const finishExportRun = (requestId: string | null, signal: AbortSignal) => {
    const isLatest =
      (!requestId || activeRequestIdRef.current === requestId) &&
      (!abortControllerRef.current || abortControllerRef.current.signal === signal);
    if (requestId && activeRequestIdRef.current === requestId) {
      activeRequestIdRef.current = null;
    }
    if (abortControllerRef.current?.signal === signal) {
      abortControllerRef.current = null;
    }
    if (isLatest) {
      busyRef.current = false;
      if (isMountedRef.current) setBusy(false);
    }
  };

  const cancelCurrentExport = () => {
    runGenerationRef.current += 1;
    busyRef.current = false;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    cancelActiveElectronRequest();
    if (isMountedRef.current) {
      setBusy(false);
      const msg = '내보내기가 취소되었습니다.';
      setResults([{ ok: false, target: activeTargetRef.current, canceled: true, errorCode: 'EXPORT_ABORTED', message: msg }]);
      onNotify(msg);
    }
  };

  const emptyProjectCheck = useMemo(() => checkEmptyProject(project), [project]);

  useEffect(() => {
    const getCaps = window.codockElectron?.export?.getCapabilities;
    if (!getCaps) return;
    let active = true;
    void getCaps()
      .then((caps) => {
        if (active) {
          setEvcCompilerConfigured(Boolean(caps?.evcCompilerConfigured));
          setEvcCompilerReason(caps?.evcCompilerReason);
          setEvcCompilerMode(caps?.evcCompilerMode);
        }
      })
      .catch(() => {
        if (active) {
          setEvcCompilerConfigured(false);
          setEvcCompilerReason(undefined);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const projectKind = project.meta.projectKind;
  const isFlutterTarget = projectKind === 'bodock-flutter';
  const useNodeJs = Boolean(project.meta.useNodeJs) && !isFlutterTarget;
  // CDK-R80-03: studio mode → default Export target badge / guide (project kind still gates what can run).
  const studioModeDesc = studioMode ? getStudioModeDescriptor(studioMode) : null;
  const studioTargetPlatform = studioMode ? getStudioTargetPlatform(studioMode) : null;
  const studioTargetLabel = studioTargetPlatform === 'flutter-bdm' ? '*.flutter.BDM' : '*.web.BDM';
  const studioTargetMismatch = Boolean(studioMode) && (studioMode === 'flutter' ? !isFlutterTarget : isFlutterTarget);

  const webBdmCheck = useMemo(() => canExportTarget(projectKind, 'web-bdm', { useNodeJs }), [projectKind, useNodeJs]);
  const flutterBdmCheck = useMemo(() => canExportTarget(projectKind, 'flutter-bdm', { useNodeJs }), [projectKind, useNodeJs]);
  const electronCheck = useMemo(() => canExportTarget(projectKind, 'electron', { useNodeJs }), [projectKind, useNodeJs]);
  const flutterAppCheck = useMemo(() => canExportTarget(projectKind, 'flutter-app', { useNodeJs }), [projectKind, useNodeJs]);
  const webDeployCheck = useMemo(() => canExportTarget(projectKind, 'web-deploy', { useNodeJs }), [projectKind, useNodeJs]);

  const flutterBdmAvailability = useMemo(
    () =>
      getFlutterBdmAvailability({
        projectKind,
        isElectronEnv,
        evcCompilerConfigured,
        evcCompilerReason,
      }),
    [evcCompilerConfigured, evcCompilerReason, isElectronEnv, projectKind],
  );
  const dualReport = useMemo(
    () => analyzeDualRuntimeCompliance(project.tsCode),
    [project.tsCode]
  );
  const dualRuntimeBlockedReason =
    enforceDualRuntime && !dualReport.compliant ? dualReport.summaryKo : undefined;

  // F2 (Track 32 / Round 83): Web/Electron-only blocks/APIs cannot be converted to Dart.
  // A non-empty custom Dart override replaces TS logic entirely — only guard TS then.
  const flutterCompat = useMemo(
    () => getFlutterExportCompatibility(project.dartCode?.trim() ? '' : project.tsCode),
    [project.dartCode, project.tsCode]
  );
  const flutterCompatBlockedReason = !flutterCompat.compatible
    ? flutterCompat.reason
    : undefined;
  const flutterBdmHardBlocked =
    !flutterBdmCheck.allowed || !flutterCompat.compatible || Boolean(dualRuntimeBlockedReason);

  const flutterBdmUnavailableReason =
    flutterBdmAvailability.reason || flutterCompatBlockedReason || dualRuntimeBlockedReason;
  const flutterBdmComingSoon = Boolean(flutterBdmAvailability.badgeLabel);
  const flutterBdmDisabled =
    busy ||
    !flutterBdmAvailability.available ||
    !flutterCompat.compatible ||
    Boolean(dualRuntimeBlockedReason);

  const storeValidation = useMemo(() => {
    const manifest = buildBdmManifest(project, {
      kind: isFlutterTarget ? 'flutter' : 'web',
    });
    return {
      perms: manifest.permissions,
      result: validateForStorePr(manifest),
    };
  }, [project, isFlutterTarget]);

  const webCompat = useMemo(
    () => getWebExportCompatibility(project.tsCode, storeValidation.perms),
    [project.tsCode, storeValidation.perms]
  );
  const webBdmBlockedReason = !webBdmCheck.allowed
    ? webBdmCheck.reason
    : !webCompat.compatible
      ? webCompat.reason
      : dualRuntimeBlockedReason;
  const webDeployBlockedReason = !webDeployCheck.allowed
    ? webDeployCheck.reason
    : !webCompat.compatible
      ? webCompat.reason
      : dualRuntimeBlockedReason;
  const isWebBdmDisabled =
    busy || !webBdmCheck.allowed || !webCompat.compatible || Boolean(dualRuntimeBlockedReason);
  const hasGitHubBridge = isElectronEnv && Boolean(window.codockElectron?.github);
  const githubUploadBlockedReason = !hasGitHubBridge
    ? 'GitHub 업로드는 Codock 데스크톱 앱에서 사용할 수 있습니다.'
    : webBdmBlockedReason;
  const isWebDeployDisabled =
    busy || !webDeployCheck.allowed || !webCompat.compatible || Boolean(dualRuntimeBlockedReason);
  const electronDesktopOnlyReason = !isElectronEnv
    ? '크로스 플랫폼 Electron 빌드는 Codock 데스크톱 앱에서 이용할 수 있습니다.'
    : undefined;
  const electronPlatformEmptyReason =
    isElectronEnv && electronCheck.allowed && selectedPlatforms.length === 0
      ? '빌드할 운영체제(OS)를 하나 이상 선택하세요.'
      : undefined;
  const electronBlockedReason = !electronCheck.allowed
    ? electronCheck.reason
    : electronDesktopOnlyReason || dualRuntimeBlockedReason || electronPlatformEmptyReason;
  const isElectronDisabled =
    busy || !isElectronEnv || selectedPlatforms.length === 0 || !electronCheck.allowed || Boolean(dualRuntimeBlockedReason);
  const flutterAppBlockedReason = !flutterAppCheck.allowed
    ? flutterAppCheck.reason
    : flutterCompatBlockedReason || dualRuntimeBlockedReason;

  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback to legacy textarea copy below
      }
    }
    if (typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        return document.execCommand('copy');
      } catch {
        return false;
      } finally {
        document.body.removeChild(ta);
      }
    }
    return false;
  };

  const copyDualBranchSnippet = async () => {
    const firstApi = dualReport.hostApisUsed[0] ?? 'codock.school.getInfo';
    const snippet = buildDualBranchTemplateSnippet(firstApi);
    const copied = await copyTextToClipboard(snippet);
    if (!isMountedRef.current) return;
    onNotify(
      copied
        ? 'codock.dual({ bdm, standalone }) 2갈래 분기 템플릿을 클립보드에 복사했습니다.'
        : '클립보드 복사에 실패했습니다. 코드 편집기에서 codock.dual({ bdm, standalone }) 패턴을 사용하세요.'
    );
  };

  const storePrBlockedReason = !webBdmCheck.allowed
    ? (webBdmCheck.reason ?? 'Bo-dock Store PR 제출이 허용되지 않습니다.')
    : !webCompat.compatible
      ? (webCompat.reason ?? '웹/Bo-dock 스토어와 호환되지 않는 API가 포함되어 있습니다.')
      : !storeValidation.result.valid
        ? (storeValidation.result.errors[0] ?? 'Store PR 사전 검증 오류를 먼저 해결해 주세요.')
        : dualRuntimeBlockedReason;

  const resolveSafeStorePrCmd = (): string | null => {
    if (storePrBlockedReason) { onNotify(storePrBlockedReason); return null; }
    if (!isSignedIn && onRequireLogin) {
      onNotify('Bo-dock Store PR 제출은 Google 로그인 후 이용할 수 있습니다.');
      onRequireLogin();
      return null;
    }
    try {
      const cmd = buildStorePrCommand(project.meta, { isFlutterTarget });
      return cmd;
    } catch (err) {
      onNotify(err instanceof Error ? sanitizeExportErrorText(err) : 'Bo-dock Store PR 명령어를 생성할 수 없습니다.');
      return null;
    }
  };

  const copyStorePrCmd = async () => {
    const cmd = resolveSafeStorePrCmd();
    if (!cmd) return;
    const copied = await copyTextToClipboard(cmd);
    if (!isMountedRef.current) return;
    if (copied) {
      onNotify('Bo-dock Store PR 생성 명령어를 클립보드에 복사했습니다.');
    } else {
      onNotify(`클립보드 복사에 실패했습니다. 아래 명령어를 직접 복사하세요: ${cmd}`);
    }
  };

  /** Track 70: opens the upload modal with a freshly exported .web.BDM when one was pending. */
  const openPendingGitHubModal = (sourcePath: string) => {
    if (!githubModalPendingRef.current) return;
    githubModalPendingRef.current = false;
    setGithubModal({ open: true, sourcePath });
  };

  /** Track 70: open the GitHub upload modal — exports a fresh .web.BDM first when needed. */
  const openGitHubUpload = async () => {
    if (busyRef.current) return;
    if (!hasGitHubBridge) {
      onNotify('GitHub 업로드는 Codock 데스크톱 앱에서 사용할 수 있습니다.');
      return;
    }
    if (webBdmBlockedReason) {
      onNotify(webBdmBlockedReason);
      return;
    }
    if (githubSourcePath && /\.web\.bdm$/i.test(githubSourcePath)) {
      setGithubModal({ open: true, sourcePath: githubSourcePath });
      return;
    }
    // No .web.BDM yet in this modal session — run the regular web BDM export, then open the
    // upload modal when the result arrives (see runWebBdm → openPendingGitHubModal).
    githubModalPendingRef.current = true;
    await runWebBdm();
  };

  const togglePlatform = (p: ElectronPlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]
    );
  };

  const sanitizeDownloadName = (name: string) => {
    // eslint-disable-next-line no-control-regex
    const cleaned = name
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-')
      .replace(/\.\./g, '-')
      .replace(/[. ]+$/g, '')
      .trim();
    if (!cleaned) return 'codock-export.zip';
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(cleaned)) {
      return `_${cleaned}`;
    }
    return cleaned;
  };

  const downloadBlob = async (
    blob: Blob,
    filename: string,
    isCurrent?: () => boolean
  ): Promise<{ ok: boolean; outputPath?: string; message?: string }> => {
    const safeName = sanitizeDownloadName(filename);
    if (window.codockElectron?.export?.saveArchive) {
      const arrayBuf = await blob.arrayBuffer();
      if (isCurrent && !isCurrent()) {
        return { ok: false, message: '내보내기가 취소되었습니다.' };
      }
      const saved = await window.codockElectron.export.saveArchive(safeName, new Uint8Array(arrayBuf));
      if (!saved?.ok) {
        throw new Error(saved?.message || '파일 저장에 실패했습니다.');
      }
      return { ok: true, outputPath: saved.outputPath };
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeName;
    document.body.appendChild(a);
    try {
      a.click();
    } finally {
      if (a.parentNode) {
        a.parentNode.removeChild(a);
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
    return { ok: true };
  };

  const runStorePrFolder = async () => {
    if (busyRef.current) return;
    if (!isSignedIn && onRequireLogin) {
      onNotify('Bo-dock Store PR 제출은 Google 로그인 후 이용할 수 있습니다.');
      onRequireLogin();
      return;
    }
    const check = canExportTarget(project.meta.projectKind, 'web-bdm', { useNodeJs });
    if (!check.allowed) {
      lastActionRef.current = null;
      const msg = check.reason ?? '현재 프로젝트 유형에서는 Web BDM 내보내기를 지원하지 않습니다.';
      setResults([{ ok: false, target: 'web-bdm', message: msg }]);
      onNotify(msg);
      return;
    }
    if (!webCompat.compatible) {
      lastActionRef.current = null;
      const msg = webCompat.reason ?? 'Electron 데스크톱 전용 기능으로 인해 Store PR 번들을 생성할 수 없습니다.';
      setResults([{ ok: false, target: 'web-bdm', message: msg }]);
      onNotify(msg);
      return;
    }
    if (dualRuntimeBlockedReason) {
      lastActionRef.current = null;
      setResults([{ ok: false, target: 'web-bdm', errorCode: 'DUAL_RUNTIME_REQUIRED', message: dualRuntimeBlockedReason }]);
      onNotify(dualRuntimeBlockedReason);
      return;
    }
    lastActionRef.current = { kind: 'store-pr' };
    const signal = beginExportSignal('web-bdm');
    const gen = runGenerationRef.current;
    const requestId = activeRequestIdRef.current;
    setResults([]);
    busyRef.current = true;
    setBusy(true);
    try {
      if (window.codockElectron) {
        const res = await window.codockElectron.export.webBdm(
          project,
          undefined,
          { storePrFolder: true, enforceDualRuntime },
          requestId ?? undefined
        );
        if (!isRunCurrent(requestId, signal, gen)) return;
        const safeRes = redactExportResult(res);
        setResults([safeRes]);
        onNotify(safeRes.message);
        if (safeRes.ok && safeRes.outputPath) setGithubSourcePath(safeRes.outputPath);
      } else {
        const bundle = await buildBrowserStorePrBundle(project, { signal, enforceDualRuntime });
        if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
        if (!bundle.ok) {
          const safeMsg = redactErrorText(bundle.message);
          setResults([{ ok: false, target: 'web-bdm', canceled: bundle.canceled, errorCode: bundle.errorCode, message: safeMsg }]);
          onNotify(safeMsg);
          return;
        }
        const blob = await bundle.zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
        if (!isRunCurrent(requestId, signal, gen)) return;
        const dl = await downloadBlob(blob, bundle.filename, () => isRunCurrent(requestId, signal, gen));
        if (!isRunCurrent(requestId, signal, gen)) return;
        const msg = `${bundle.filename} 다운로드 완료 (${(blob.size / 1024).toFixed(1)} KB · ${bundle.bundleDir}/)`;
        setResults([redactExportResult({ ok: true, target: 'web-bdm', outputPath: dl.outputPath, message: msg, warnings: bundle.warnings })]);
        onNotify(msg);
      }
    } catch (e) {
      if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
      const msg = `Store PR 번들 생성 실패: ${sanitizeExportErrorText(e)}`;
      setResults([{ ok: false, target: 'web-bdm', message: msg }]);
      onNotify(msg);
    } finally {
      finishExportRun(requestId, signal);
    }
  };

  const runWebBdm = async () => {
    if (busyRef.current) return;
    const check = canExportTarget(project.meta.projectKind, 'web-bdm', { useNodeJs });
    if (!check.allowed) {
      lastActionRef.current = null;
      const msg = check.reason ?? '현재 프로젝트 유형에서는 .web.BDM 내보내기를 지원하지 않습니다.';
      setResults([{ ok: false, target: 'web-bdm', message: msg }]);
      onNotify(msg);
      return;
    }
    if (!webCompat.compatible) {
      lastActionRef.current = null;
      const msg = webCompat.reason ?? 'Electron 데스크톱 전용 기능으로 인해 .web.BDM으로 변환할 수 없습니다.';
      setResults([{ ok: false, target: 'web-bdm', message: msg }]);
      onNotify(msg);
      return;
    }
    if (dualRuntimeBlockedReason) {
      lastActionRef.current = null;
      setResults([{ ok: false, target: 'web-bdm', errorCode: 'DUAL_RUNTIME_REQUIRED', message: dualRuntimeBlockedReason }]);
      onNotify(dualRuntimeBlockedReason);
      return;
    }
    lastActionRef.current = { kind: 'web-bdm' };
    const signal = beginExportSignal('web-bdm');
    const gen = runGenerationRef.current;
    const requestId = activeRequestIdRef.current;
    setResults([]);
    busyRef.current = true;
    setBusy(true);
    try {
      if (window.codockElectron) {
        const res = await window.codockElectron.export.webBdm(
          project,
          undefined,
          { enforceDualRuntime },
          requestId ?? undefined
        );
        if (!isRunCurrent(requestId, signal, gen)) return;
        const safeRes = redactExportResult(res);
        setResults([safeRes]);
        onNotify(safeRes.message);
        if (safeRes.ok && safeRes.outputPath) {
          setGithubSourcePath(safeRes.outputPath);
          openPendingGitHubModal(safeRes.outputPath);
        } else {
          githubModalPendingRef.current = false;
        }
      } else {
        const pkg = await buildBrowserWebBdmPackage(project, { signal, enforceDualRuntime });
        if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
        if (!pkg.ok) {
          const safeMsg = redactErrorText(pkg.message);
          githubModalPendingRef.current = false;
          setResults([{ ok: false, target: 'web-bdm', canceled: pkg.canceled, errorCode: pkg.errorCode, message: safeMsg }]);
          onNotify(safeMsg);
          return;
        }
        const blob = await pkg.zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
        if (!isRunCurrent(requestId, signal, gen)) return;
        const dl = await downloadBlob(blob, `${pkg.manifest.id}.web.BDM`, () => isRunCurrent(requestId, signal, gen));
        if (!isRunCurrent(requestId, signal, gen)) return;
        const msg = `${pkg.manifest.id}.web.BDM 다운로드 완료 (${(blob.size / 1024).toFixed(1)} KB)`;
        setResults([redactExportResult({ ok: true, target: 'web-bdm', outputPath: dl.outputPath, message: msg, warnings: pkg.warnings })]);
        onNotify(msg);
      }
    } catch (e) {
      if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
      githubModalPendingRef.current = false;
      const msg = `.web.BDM 내보내기 실패: ${sanitizeExportErrorText(e)}`;
      setResults([{ ok: false, target: 'web-bdm', message: msg }]);
      onNotify(msg);
    } finally {
      finishExportRun(requestId, signal);
    }
  };

  const runFlutterBdm = async () => {
    if (busyRef.current) return;
    const check = canExportTarget(project.meta.projectKind, 'flutter-bdm', { useNodeJs });
    if (!check.allowed) {
      lastActionRef.current = null;
      const msg = check.reason ?? '웹 프로젝트는 Flutter(.flutter.BDM / Flutter 독립 앱)로 전환할 수 없습니다.';
      setResults([{ ok: false, target: 'flutter-bdm', message: msg }]);
      onNotify(msg);
      return;
    }
    if (!window.codockElectron) {
      lastActionRef.current = null;
      const msg = FLUTTER_BDM_WEB_UNAVAILABLE_REASON;
      setResults([{ ok: false, target: 'flutter-bdm', message: msg }]);
      onNotify(msg);
      return;
    }
    if (!evcCompilerConfigured) {
      lastActionRef.current = null;
      const msg = evcCompilerReason || FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON;
      setResults([{ ok: false, target: 'flutter-bdm', message: msg }]);
      onNotify(msg);
      return;
    }
    if (dualRuntimeBlockedReason) {
      lastActionRef.current = null;
      setResults([{ ok: false, target: 'flutter-bdm', errorCode: 'DUAL_RUNTIME_REQUIRED', message: dualRuntimeBlockedReason }]);
      onNotify(dualRuntimeBlockedReason);
      return;
    }
    if (flutterCompatBlockedReason) {
      lastActionRef.current = null;
      setResults([{ ok: false, target: 'flutter-bdm', errorCode: 'FLUTTER_INCOMPATIBLE', message: flutterCompatBlockedReason }]);
      onNotify(flutterCompatBlockedReason);
      return;
    }
    lastActionRef.current = { kind: 'flutter-bdm' };
    const signal = beginExportSignal('flutter-bdm');
    const gen = runGenerationRef.current;
    const requestId = activeRequestIdRef.current;
    setResults([]);
    busyRef.current = true;
    setBusy(true);
    try {
      if (window.codockElectron) {
        const res = await window.codockElectron.export.flutterBdm(
          project,
          undefined,
          requestId ?? undefined,
          { enforceDualRuntime }
        );
        if (!isRunCurrent(requestId, signal, gen)) return;
        const safeRes = redactExportResult(res);
        setResults([safeRes]);
        onNotify(safeRes.message);
      } else {
        const missing = getMissingRequiredBdmMeta(project.meta);
        if (missing.length > 0) {
          const msg = formatMissingBdmMetaKo(missing);
          setResults([{ ok: false, target: 'flutter-bdm', message: msg }]);
          onNotify(msg);
          return;
        }
        const generatedDart = project.dartCode?.trim()
          ? project.dartCode
          : buildLiveFlutterDartPreview(
              project.meta.name,
              project.uiJson,
              project.meta.widgetEnabled ? project.widgetUiJson : undefined,
              undefined,
              project.tsCode,
            );
        const manifest = buildBdmManifest(project, {
          kind: 'flutter',
          extraCode: generatedDart,
          entryOverride: 'lib/main.dart',
        });
        const errors = validateBdmManifest(manifest);
        if (errors.length > 0) {
          const msg = `매니페스트 오류: ${errors.join(' / ')}`;
          setResults([{ ok: false, target: 'flutter-bdm', message: msg }]);
          onNotify(msg);
          return;
        }
        const zip = new JSZip();
        zip.file('manifest.json', serializeBdmManifest(manifest));
        zip.file('ui_ir.json', project.uiJson);
        if (project.meta.widgetEnabled && project.widgetUiJson?.trim()) {
          zip.file('widget_ir.json', project.widgetUiJson);
        }
        zip.file('lib/main.dart', generatedDart);
        const blob = await zip.generateAsync({ type: 'blob' });
        if (!isRunCurrent(requestId, signal, gen)) return;
        const dl = await downloadBlob(blob, `${manifest.id}.flutter.BDM`, () => isRunCurrent(requestId, signal, gen));
        if (!isRunCurrent(requestId, signal, gen)) return;
        setResults([{ ok: true, target: 'flutter-bdm', outputPath: dl.outputPath, message: `${manifest.id}.flutter.BDM 다운로드 완료` }]);
      }
    } catch (e) {
      if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
      const msg = `.flutter.BDM 내보내기 실패: ${sanitizeExportErrorText(e)}`;
      setResults([{ ok: false, target: 'flutter-bdm', message: msg }]);
      onNotify(msg);
    } finally {
      finishExportRun(requestId, signal);
    }
  };

  const runFlutterStandaloneApp = async () => {
    if (busyRef.current) return;
    const check = canExportTarget(project.meta.projectKind, 'flutter-app', { useNodeJs });
    if (!check.allowed) {
      lastActionRef.current = null;
      const msg = check.reason ?? '웹 프로젝트는 Flutter(.flutter.BDM / Flutter 독립 앱)로 전환할 수 없습니다.';
      setResults([{ ok: false, target: 'flutter-app', message: msg }]);
      onNotify(msg);
      return;
    }
    if (dualRuntimeBlockedReason) {
      lastActionRef.current = null;
      setResults([{ ok: false, target: 'flutter-app', errorCode: 'DUAL_RUNTIME_REQUIRED', message: dualRuntimeBlockedReason }]);
      onNotify(dualRuntimeBlockedReason);
      return;
    }
    if (flutterCompatBlockedReason) {
      lastActionRef.current = null;
      setResults([{ ok: false, target: 'flutter-app', errorCode: 'FLUTTER_INCOMPATIBLE', message: flutterCompatBlockedReason }]);
      onNotify(flutterCompatBlockedReason);
      return;
    }
    lastActionRef.current = { kind: 'flutter-app' };
    const signal = beginExportSignal('flutter-app');
    const gen = runGenerationRef.current;
    const requestId = activeRequestIdRef.current;
    setResults([]);
    busyRef.current = true;
    setBusy(true);
    try {
      const dart = buildLiveFlutterStandaloneDartPreview(
        project.meta.name,
        project.uiJson,
        project.widgetUiJson,
        project.dartCode?.trim() ? project.dartCode : undefined,
        project.tsCode,
      );
      const zip = new JSZip();
      const safePackageName = sanitizeDartPackageName(project.meta.id || project.meta.name);
      zip.file(
        'pubspec.yaml',
        buildFlutterStandalonePubspecYaml({
          packageName: safePackageName,
          description: project.meta.description || project.meta.name,
        }),
      );
      zip.file('lib/main.dart', dart);
      zip.file('ui_ir.json', project.uiJson);
      zip.file('build-local.ps1', buildLocalWindowsPs1(project.meta.name));
      zip.file('build-local.sh', buildLocalPosixSh(project.meta.name), { unixPermissions: '755' });
      zip.file('BUILD_LOCAL.md', buildLocalReadmeMd(project.meta.name));
      const safeWorkflowName = JSON.stringify(`Build ${project.meta.name.replace(/[\r\n]+/g, ' ').trim()} (Android · iOS · Windows · macOS)`);
      zip.file(
        '.github/workflows/build.yml',
        `name: ${safeWorkflowName}
on:
  push:
    branches: [main]
  workflow_dispatch:
jobs:
  build-android:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable }
      - run: flutter create --platforms=android . && flutter pub get && flutter build apk --release
      - uses: actions/upload-artifact@v4
        with: { name: app-android, path: build/app/outputs/flutter-apk/app-release.apk }
  build-windows:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable }
      - run: flutter create --platforms=windows .
      - run: flutter pub get
      - run: flutter build windows --release
      - shell: pwsh
        run: Compress-Archive -Path build/windows/x64/runner/Release/* -DestinationPath app-windows.zip -Force
      - uses: actions/upload-artifact@v4
        with: { name: app-windows, path: app-windows.zip }
  build-macos:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable }
      - run: flutter create --platforms=macos . && flutter pub get && flutter build macos --release
      - run: ditto -c -k --sequesterRsrc --keepParent build/macos/Build/Products/Release/*.app app-macos.zip
      - uses: actions/upload-artifact@v4
        with: { name: app-macos, path: app-macos.zip }
  build-ios:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - uses: subosito/flutter-action@v2
        with: { channel: stable }
      - run: flutter create --platforms=ios . && flutter pub get && flutter build ios --release --no-codesign
      - run: cd build/ios/iphoneos && zip -qry ../../../app-ios.zip Runner.app
      - uses: actions/upload-artifact@v4
        with: { name: app-ios, path: app-ios.zip }
`,
      );
      const blob = await zip.generateAsync({ type: 'blob' });
      if (!isRunCurrent(requestId, signal, gen)) return;
      const dl = await downloadBlob(blob, `${project.meta.id}-flutter-app.zip`, () => isRunCurrent(requestId, signal, gen));
      if (!isRunCurrent(requestId, signal, gen)) return;
      const msg = `${project.meta.id}-flutter-app.zip 다운로드 완료`;
      setResults([{ ok: true, target: 'flutter-app', outputPath: dl.outputPath, message: msg }]);
      onNotify(msg);
    } catch (e) {
      if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
      const msg = `Flutter 독립 앱 패키지 생성 실패: ${sanitizeExportErrorText(e)}`;
      setResults([{ ok: false, target: 'flutter-app', message: msg }]);
      onNotify(msg);
    } finally {
      finishExportRun(requestId, signal);
    }
  };

  const runWebDeployBundle = async () => {
    if (busyRef.current) return;
    const check = canExportTarget(project.meta.projectKind, 'web-deploy', { useNodeJs });
    if (!check.allowed) {
      lastActionRef.current = null;
      const msg = check.reason ?? '현재 프로젝트 유형에서는 웹 배포 번들 내보내기를 지원하지 않습니다.';
      setResults([{ ok: false, target: 'web-deploy', message: msg }]);
      onNotify(msg);
      return;
    }
    if (!webCompat.compatible) {
      lastActionRef.current = null;
      const msg = webCompat.reason ?? 'Electron 데스크톱 전용 기능으로 인해 웹 배포 번들을 생성할 수 없습니다.';
      setResults([{ ok: false, target: 'web-deploy', message: msg }]);
      onNotify(msg);
      return;
    }
    if (dualRuntimeBlockedReason) {
      lastActionRef.current = null;
      setResults([{ ok: false, target: 'web-deploy', errorCode: 'DUAL_RUNTIME_REQUIRED', message: dualRuntimeBlockedReason }]);
      onNotify(dualRuntimeBlockedReason);
      return;
    }
    lastActionRef.current = { kind: 'web-deploy' };
    const signal = beginExportSignal('web-deploy');
    const gen = runGenerationRef.current;
    const requestId = activeRequestIdRef.current;
    setResults([]);
    busyRef.current = true;
    setBusy(true);
    try {
      const { files, warnings } = await buildWebDeployBundleFiles(project, { enforceDualRuntime });
      if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
      const zip = new JSZip();
      zip.file('index.html', files['index.html']);
      zip.file('app.js', files['app.js']);
      zip.file('styles.css', files['styles.css']);
      zip.file('wrangler.toml', files['wrangler.toml']);
      const blob = await zip.generateAsync({ type: 'blob' });
      if (!isRunCurrent(requestId, signal, gen)) return;
      const dl = await downloadBlob(blob, `${project.meta.id}-web-deploy.zip`, () => isRunCurrent(requestId, signal, gen));
      if (!isRunCurrent(requestId, signal, gen)) return;
      const msg = `${project.meta.id}-web-deploy.zip 다운로드 완료 (HTML/JS 분리)`;
      // CDK-R67-05: redact warnings/messages in web-deploy bundle results symmetrically
      setResults([
        redactExportResult({
          ok: true,
          target: 'web-deploy',
          outputPath: dl.outputPath,
          message: msg,
          warnings: warnings.length > 0 ? warnings : undefined,
        }),
      ]);
      onNotify(msg);
    } catch (e) {
      if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
      const errorCode =
        e && typeof e === 'object' && 'errorCode' in e && typeof (e as { errorCode?: unknown }).errorCode === 'string'
          ? (e as { errorCode: string }).errorCode
          : undefined;
      const msg =
        errorCode === 'DUAL_RUNTIME_REQUIRED' && e instanceof Error
          ? sanitizeExportErrorText(e)
          : `웹 배포 번들 생성 실패: ${sanitizeExportErrorText(e)}`;
      setResults([{ ok: false, target: 'web-deploy', errorCode, message: msg }]);
      onNotify(msg);
    } finally {
      finishExportRun(requestId, signal);
    }
  };

  const runElectronExport = async (override?: {
    platforms?: ElectronPlatform[];
    autoDownload?: boolean;
  }) => {
    if (busyRef.current) return;
    const check = canExportTarget(project.meta.projectKind, 'electron', { useNodeJs });
    if (!check.allowed) {
      lastActionRef.current = null;
      const msg = check.reason ?? '현재 프로젝트 유형에서는 Electron 내보내기를 지원하지 않습니다.';
      setResults([{ ok: false, target: 'electron', message: msg }]);
      onNotify(msg);
      return;
    }
    if (dualRuntimeBlockedReason) {
      lastActionRef.current = null;
      setResults([{ ok: false, target: 'electron', errorCode: 'DUAL_RUNTIME_REQUIRED', message: dualRuntimeBlockedReason }]);
      onNotify(dualRuntimeBlockedReason);
      return;
    }
    const targetPlatforms = override?.platforms?.length ? override.platforms : selectedPlatforms;
    const useAutoDownload = override?.autoDownload ?? autoDownloadRuntime;
    if (targetPlatforms.length === 0) {
      lastActionRef.current = null;
      const msg = '빌드할 운영체제(OS)를 하나 이상 선택하세요.';
      setResults([{ ok: false, target: 'electron', message: msg }]);
      onNotify(msg);
      return;
    }
    lastActionRef.current = { kind: 'electron', override };
    const signal = beginExportSignal('electron');
    const gen = runGenerationRef.current;
    const requestId = activeRequestIdRef.current;
    setResults([]);
    busyRef.current = true;
    setBusy(true);
    try {
      if (window.codockElectron) {
        const rawResList = await window.codockElectron.export.electronApp(
          project,
          targetPlatforms,
          useAutoDownload,
          undefined,
          requestId ?? undefined,
          { enforceDualRuntime }
        );
        if (!isRunCurrent(requestId, signal, gen)) return;
        const resList: ExportResult[] = Array.isArray(rawResList)
          ? rawResList.filter((r): r is ExportResult => Boolean(r && typeof r === 'object'))
          : [{ ok: false, target: 'electron', message: '잘못된 Electron 내보내기 응답 형식입니다.' }];
        setResults(resList.map(redactExportResult));
        const failedCount = resList.filter((r) => !r.ok).length;
        onNotify(
          failedCount > 0
            ? `Electron 빌드 완료 (성공 ${resList.length - failedCount}건, 실패 ${failedCount}건)`
            : `Electron ${resList.length}개 플랫폼 빌드 완료`
        );
      } else {
        const msg = '크로스 플랫폼 Electron 빌드는 Codock 데스크톱 앱에서 실행할 수 있습니다.';
        setResults([{ ok: false, target: 'electron', message: msg }]);
        onNotify(msg);
      }
    } catch (e) {
      if (!isMountedRef.current || signal.aborted) return;
      if (!isRunCurrent(requestId, signal, gen)) return;
      const msg = `Electron 내보내기 실패: ${sanitizeExportErrorText(e)}`;
      setResults([{ ok: false, target: 'electron', message: msg }]);
      onNotify(msg);
    } finally {
      finishExportRun(requestId, signal);
    }
  };

  const latestHandlersRef = useRef({
    runStorePrFolder,
    runWebBdm,
    runFlutterBdm,
    runFlutterStandaloneApp,
    runWebDeployBundle,
    runElectronExport,
  });
  latestHandlersRef.current = {
    runStorePrFolder,
    runWebBdm,
    runFlutterBdm,
    runFlutterStandaloneApp,
    runWebDeployBundle,
    runElectronExport,
  };

  const retryLastAction = () => {
    const action = lastActionRef.current;
    if (!action || busy) return;
    switch (action.kind) {
      case 'store-pr':
        void latestHandlersRef.current.runStorePrFolder();
        break;
      case 'web-bdm':
        void latestHandlersRef.current.runWebBdm();
        break;
      case 'flutter-bdm':
        void latestHandlersRef.current.runFlutterBdm();
        break;
      case 'flutter-app':
        void latestHandlersRef.current.runFlutterStandaloneApp();
        break;
      case 'web-deploy':
        void latestHandlersRef.current.runWebDeployBundle();
        break;
      case 'electron':
        void latestHandlersRef.current.runElectronExport(action.override);
        break;
    }
  };

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useModalA11y(dialogRef, onClose);

  // CDK-R45-14 / CDK-R46-10: 포커스 위치 및 비모달 preventDefault와 무관하게 최상단 ExportModal을 Escape로 항상 닫음 (IME 조합 중 제외)
  useEffect(() => {
    const handleEscapeKeyDown = (e: KeyboardEvent) => {
      if (!isEscapeKey(e)) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (!isTopActiveModal(dialogRef)) return;
      e.preventDefault();
      e.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', handleEscapeKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleEscapeKeyDown, true);
    };
  }, []);

  const backdropProps = useBackdropDismiss(onClose);

  return (
    <>
    <div
      className="modal-backdrop"
      data-testid="codock-export-modal-backdrop"
      {...backdropProps}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        aria-describedby="export-modal-desc"
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (isEscapeKey(e) && !e.nativeEvent?.isComposing && e.keyCode !== 229 && isTopActiveModal(dialogRef)) {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 id="export-modal-title" style={{ fontSize: 16, fontWeight: 800 }}>Codock 5-Target Export</h2>
            <p id="export-modal-desc" style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Craft.js + TypeScript 프로젝트에서 Bo-dock 모듈 및 멀티 OS 앱을 즉시 빌드합니다.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {busy && (
              <button
                type="button"
                data-testid="codock-export-cancel-btn"
                className="btn btn-sm"
                onClick={cancelCurrentExport}
                title="진행 중인 내보내기 취소"
                aria-label="진행 중인 내보내기 취소"
              >
                취소
              </button>
            )}
            <button
              type="button"
              data-testid="codock-export-modal-close"
              className="btn btn-sm"
              onClick={onClose}
              title="닫기 (Esc)"
              aria-label="내보내기 모달 닫기"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {emptyProjectCheck.empty && (
          <div
            role="alert"
            data-testid="codock-export-empty-warning"
            className="export-option-card"
            style={{
              background: 'rgba(254, 243, 199, 0.85)',
              borderColor: 'rgba(217, 119, 6, 0.5)',
              color: '#92400E',
              padding: '8px 12px',
              fontSize: 12,
            }}
          >
            ⚠ {emptyProjectCheck.reason}
          </div>
        )}

        <div
          className="export-option-card"
          style={{
            background: 'rgba(248, 250, 252, 0.9)',
            borderColor: 'rgba(59, 130, 246, 0.35)',
            padding: '10px 12px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <strong style={{ fontSize: 12, marginRight: 4 }}>전환 규칙:</strong>
            {CONVERSION_RULES_SUMMARY.map((rule) => (
              <span
                key={rule.id}
                title={rule.detail}
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: rule.allowed ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.12)',
                  color: rule.allowed ? '#047857' : '#B91C1C',
                  border: `1px solid ${rule.allowed ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}`,
                }}
              >
                {rule.allowed ? '✓' : '✕'} {rule.label}
              </span>
            ))}
          </div>
          {(!flutterBdmCheck.allowed || !webBdmCheck.allowed) && (
            <div style={{ fontSize: 11.5, color: '#B45309', marginTop: 6 }}>
              {!flutterBdmCheck.allowed ? flutterBdmCheck.reason : webBdmCheck.reason}
            </div>
          )}
        </div>

        {studioModeDesc && studioTargetPlatform && (
          <div
            className="export-option-card"
            data-testid="codock-export-studio-target-guide"
            data-target-platform={studioTargetPlatform}
            style={{
              background: studioTargetMismatch ? 'rgba(254, 243, 199, 0.85)' : 'rgba(239, 246, 255, 0.9)',
              borderColor: studioTargetMismatch ? 'rgba(217, 119, 6, 0.5)' : 'rgba(37, 99, 235, 0.35)',
              color: studioTargetMismatch ? '#92400E' : '#1E3A8A',
              padding: '10px 12px',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <strong>스튜디오 모드 기준 Export 타깃:</strong>
              <span
                data-testid="codock-export-studio-target"
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: 'rgba(37, 99, 235, 0.12)',
                  border: '1px solid rgba(37, 99, 235, 0.35)',
                }}
              >
                {studioTargetLabel}
              </span>
              <span>({studioModeDesc.label})</span>
            </div>
            <div style={{ fontSize: 11.5, marginTop: 6 }}>
              스튜디오 모드는 편집 환경(라이브러리·블록함)을, Export 가능 여부는 프로젝트 유형(projectKind: {String(projectKind ?? '미지정')})을 기준으로 결정합니다.
            </div>
            {studioTargetMismatch && (
              <div
                role="status"
                data-testid="codock-export-studio-mismatch"
                style={{ fontSize: 11.5, fontWeight: 700, marginTop: 6 }}
              >
                현재 {studioModeDesc.label} 모드이지만 프로젝트 유형은 {String(projectKind ?? '미지정')}입니다. 가능한 Export 대상은 프로젝트 유형 기준으로 제한됩니다.
              </div>
            )}
          </div>
        )}

        <div
          className="export-option-card"
          data-testid="codock-export-dual-runtime-card"
          style={{
            background: dualReport.compliant ? 'rgba(236, 253, 245, 0.85)' : 'rgba(254, 242, 242, 0.9)',
            borderColor: dualReport.compliant ? 'rgba(16, 185, 129, 0.4)' : 'rgba(239, 68, 68, 0.45)',
            padding: '10px 12px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 12 }}>BDM / Standalone 공통 실행 &amp; 2갈래 분기</strong>
              <span
                data-testid="codock-export-dual-runtime-badge"
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: dualReport.compliant ? 'rgba(16, 185, 129, 0.16)' : 'rgba(239, 68, 68, 0.16)',
                  color: dualReport.compliant ? '#047857' : '#B91C1C',
                  border: `1px solid ${dualReport.compliant ? 'rgba(16, 185, 129, 0.4)' : 'rgba(239, 68, 68, 0.45)'}`,
                }}
              >
                {dualReport.mode === 'unified-common'
                  ? '단일 공통 코드'
                  : dualReport.mode === 'dual-branched'
                    ? `2갈래 분기 준수 (${dualReport.dualBlockCount})`
                    : `2갈래 분기 필요 (${dualReport.violations.length}건)`}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <label htmlFor="export-enforce-dual-runtime" className="checkbox-pill" style={{ fontSize: 11 }}>
                <input
                  id="export-enforce-dual-runtime"
                  name="enforceDualRuntime"
                  type="checkbox"
                  disabled={busy}
                  checked={enforceDualRuntime}
                  onChange={(e) => setEnforceDualRuntime(e.target.checked)}
                />
                <span>2갈래 분기 강제</span>
              </label>
              <button
                type="button"
                className="btn btn-sm"
                data-testid="codock-export-copy-dual-snippet-btn"
                aria-label="codock.dual 2갈래 분기 템플릿 복사"
                onClick={() => void copyDualBranchSnippet()}
              >
                <Copy size={12} /> 분기 템플릿 복사
              </button>
            </div>
          </div>
          <div style={{ fontSize: 11.5, color: dualReport.compliant ? '#065F46' : '#991B1B', marginTop: 6 }}>
            {dualReport.summaryKo}
          </div>
          {!dualReport.compliant && (
            <ul
              role="alert"
              data-testid="codock-export-dual-runtime-violations"
              style={{ margin: '6px 0 0 16px', padding: 0, fontSize: 11, color: '#991B1B' }}
            >
              {dualReport.violations.slice(0, 4).map((v, idx) => (
                <li key={`${v.kind}-${v.api}-${idx}`}>{v.message}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="export-option-card" style={!webBdmCheck.allowed || !webCompat.compatible ? { opacity: 0.68 } : undefined}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 200px' }}>
              <Globe size={16} color="#0284C7" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>Bo-dock Web 모듈 (*.web.BDM)</strong>
                  {studioTargetPlatform === 'web-bdm' && (
                    <span
                      data-testid="codock-export-preferred-target-badge"
                      style={{
                        fontSize: 10.5,
                        fontWeight: 800,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: 'rgba(37, 99, 235, 0.14)',
                        color: '#1D4ED8',
                        border: '1px solid rgba(37, 99, 235, 0.4)',
                      }}
                    >
                      현재 스튜디오 기준 타깃
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  tier: third · schemaVersion: 3 · webview.sys.BDM 호환
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isWebBdmDisabled}
              aria-busy={busy}
              aria-describedby={webBdmBlockedReason ? 'codock-export-web-bdm-blocked-msg' : undefined}
              title={webBdmBlockedReason || 'Bo-dock Web 모듈 (.web.BDM) 빌드'}
              aria-label="Bo-dock Web 모듈 (.web.BDM) 빌드"
              style={isWebBdmDisabled ? { cursor: 'not-allowed' } : undefined}
              onClick={runWebBdm}
            >
              <Download size={13} /> 빌드
            </button>
          </div>
          {Boolean(webBdmBlockedReason) && (
            <div
              id="codock-export-web-bdm-blocked-msg"
              data-testid="codock-export-web-bdm-blocked"
              style={{ fontSize: 11, color: '#DC2626', marginTop: 6 }}
            >
              ✕ {webBdmBlockedReason}
            </div>
          )}
        </div>

        <div
          className="export-option-card"
          data-testid="codock-export-github-card"
          style={!hasGitHubBridge || Boolean(webBdmBlockedReason) ? { opacity: 0.72 } : undefined}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 200px' }}>
              <Github size={16} color="#24292F" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <strong>GitHub로 바로 올리기</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  .web.BDM을 내 GitHub 저장소에 올리고 GitHub Pages로 공개 · 브라우저에서 코드 승인만 하면 됩니다
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="codock-export-github-btn"
              disabled={busy || !hasGitHubBridge || Boolean(webBdmBlockedReason)}
              aria-busy={busy}
              aria-describedby={githubUploadBlockedReason ? 'codock-export-github-blocked-msg' : undefined}
              title={githubUploadBlockedReason || '내보낸 웹 앱을 GitHub 저장소에 올리기'}
              aria-label="GitHub로 바로 올리기"
              onClick={() => void openGitHubUpload()}
            >
              <Github size={13} /> GitHub로 올리기
            </button>
          </div>
          {Boolean(githubUploadBlockedReason) && (
            <div
              id="codock-export-github-blocked-msg"
              data-testid="codock-export-github-blocked"
              style={{ fontSize: 11, color: isElectronEnv ? '#DC2626' : '#475569', marginTop: 6 }}
            >
              {isElectronEnv ? '✕' : 'ℹ'} {githubUploadBlockedReason}
            </div>
          )}
        </div>

        {!isElectronEnv && (
          <div
            className="export-option-card"
            data-testid="codock-export-web-notice"
            style={{
              background: 'rgba(239, 246, 255, 0.95)',
              borderColor: 'rgba(37, 99, 235, 0.4)',
              padding: '10px 12px',
              fontSize: 12,
              color: '#1E3A8A',
            }}
          >
            <strong>웹 스튜디오 안내:</strong> 브라우저에서는 BDM 모듈 중 <strong>.web.BDM만 생성 가능</strong>하며,
            웹 배포 ZIP·Store PR 번들 ZIP·Flutter 소스 ZIP도 다운로드할 수 있습니다.
            .flutter.BDM 컴파일 및 크로스 플랫폼 Electron 빌드는 <strong>Codock 데스크톱 앱</strong>에서 이용할 수 있습니다.
          </div>
        )}

        <div
          className="export-option-card"
          data-testid="codock-export-flutter-bdm-card"
          style={
            !flutterBdmCheck.allowed || Boolean(flutterBdmUnavailableReason)
              ? { opacity: 0.68, background: 'rgba(248, 250, 252, 0.85)' }
              : undefined
          }
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 200px' }}>
              <Layers size={16} color={flutterBdmComingSoon ? '#94A3B8' : '#3B82F6'} style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>Bo-dock Flutter 모듈 (*.flutter.BDM)</strong>
                  {studioTargetPlatform === 'flutter-bdm' && (
                    <span
                      data-testid="codock-export-preferred-target-badge-flutter"
                      style={{
                        fontSize: 10.5,
                        fontWeight: 800,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: 'rgba(37, 99, 235, 0.14)',
                        color: '#1D4ED8',
                        border: '1px solid rgba(37, 99, 235, 0.4)',
                      }}
                    >
                      현재 스튜디오 기준 타깃
                    </span>
                  )}
                  {flutterBdmAvailability.badgeLabel && (
                    <span
                      data-testid="codock-export-flutter-bdm-badge"
                      title={flutterBdmUnavailableReason}
                      style={{
                        fontSize: 10.5,
                        fontWeight: 800,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: 'rgba(245, 158, 11, 0.16)',
                        color: '#B45309',
                        border: '1px solid rgba(245, 158, 11, 0.45)',
                      }}
                    >
                      {flutterBdmAvailability.badgeLabel}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  {evcCompilerConfigured
                    ? evcCompilerMode === 'builtin-flutter'
                      ? 'tier: second · dart_eval + flutter_eval (내장 컴파일러 준비됨)'
                      : 'tier: second · dart_eval + flutter_eval (외부 컴파일러 연결됨)'
                    : 'tier: second · dart_eval + flutter_eval (module.evc 컴파일러 필요)'}
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="codock-export-flutter-bdm-btn"
              className="btn btn-primary btn-sm"
              disabled={flutterBdmDisabled}
              aria-disabled={flutterBdmDisabled}
              aria-describedby={flutterBdmUnavailableReason ? 'codock-export-flutter-bdm-notice-msg' : undefined}
              aria-label={flutterBdmComingSoon ? 'Flutter BDM (.flutter.BDM) 준비 중' : 'Flutter BDM (.flutter.BDM) 빌드'}
              title={flutterBdmUnavailableReason || 'Flutter BDM (.flutter.BDM) 빌드'}
              style={flutterBdmDisabled ? { cursor: 'not-allowed', opacity: 0.7 } : undefined}
              aria-busy={busy}
              onClick={runFlutterBdm}
            >
              <Download size={13} /> {flutterBdmComingSoon ? '준비 중' : '빌드'}
            </button>
          </div>
          {flutterBdmUnavailableReason && (
            <div
              id="codock-export-flutter-bdm-notice-msg"
              data-testid="codock-export-flutter-bdm-notice"
              style={{
                fontSize: 11.5,
                color: flutterBdmHardBlocked ? '#DC2626' : '#B45309',
                marginTop: 6,
                fontWeight: 600,
              }}
            >
              {flutterBdmHardBlocked ? '✕' : 'ℹ'} {flutterBdmUnavailableReason}
            </div>
          )}
        </div>

        <div
          className="export-option-card"
          data-testid="codock-export-electron-card"
          style={!electronCheck.allowed || !isElectronEnv ? { opacity: 0.68 } : undefined}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 200px' }}>
              <Monitor size={16} color={!isElectronEnv ? '#94A3B8' : '#10B981'} style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>Electron 독립 앱 (Win / Mac / Linux)</strong>
                  {!isElectronEnv && (
                    <span
                      data-testid="codock-export-electron-desktop-badge"
                      style={{
                        fontSize: 10.5,
                        fontWeight: 800,
                        padding: '1px 7px',
                        borderRadius: 999,
                        background: 'rgba(100, 116, 139, 0.14)',
                        color: '#475569',
                        border: '1px solid rgba(100, 116, 139, 0.35)',
                      }}
                    >
                      데스크톱 앱 전용
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  {busy ? '빌드 / 런타임 다운로드 중...' : '원하는 OS를 선택해 즉시 패키징'}
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="codock-export-electron-btn"
              className="btn btn-cyan btn-sm"
              disabled={isElectronDisabled}
              aria-disabled={isElectronDisabled}
              aria-busy={busy}
              aria-describedby={electronBlockedReason ? 'codock-export-electron-blocked-msg' : undefined}
              title={electronBlockedReason || 'Electron 멀티 OS 빌드'}
              aria-label="Electron 멀티 OS 빌드"
              style={isElectronDisabled ? { cursor: 'not-allowed', opacity: 0.7 } : undefined}
              onClick={() => void runElectronExport()}
            >
              <Download size={13} /> 멀티 OS 빌드
            </button>
          </div>

          <fieldset disabled={!isElectronEnv} style={{ border: 'none', margin: 0, padding: 0, display: 'contents' }}>
            <legend className="sr-only">Electron 빌드 플랫폼 및 런타임 옵션</legend>
            <div className="pill-row">
              {ALL_PLATFORMS.map((p) => (
                <label key={p.id} className="checkbox-pill">
                  <input
                    name={`export-platform-${p.id}`}
                    type="checkbox"
                    disabled={busy || !electronCheck.allowed}
                    aria-disabled={!isElectronEnv || busy || !electronCheck.allowed}
                    checked={selectedPlatforms.includes(p.id)}
                    onChange={() => togglePlatform(p.id)}
                  />
                  <span>{p.label}</span>
                </label>
              ))}
            </div>

            <label className="checkbox-pill" style={{ width: 'fit-content' }}>
              <input
                id="export-auto-download-runtime"
                name="autoDownloadRuntime"
                type="checkbox"
                disabled={busy || !electronCheck.allowed}
                    aria-disabled={!isElectronEnv || busy || !electronCheck.allowed}
                checked={autoDownloadRuntime}
                onChange={(e) => setAutoDownloadRuntime(e.target.checked)}
              />
              <span>Electron 런타임 자동 다운로드 (체크 시 바로 실행 가능한 앱 폴더 생성)</span>
            </label>
          </fieldset>
          {Boolean(electronBlockedReason) && (
            <div
              id="codock-export-electron-blocked-msg"
              data-testid="codock-export-electron-blocked"
              style={{
                fontSize: 11.5,
                color: !electronCheck.allowed || Boolean(dualRuntimeBlockedReason) || Boolean(electronPlatformEmptyReason) ? '#DC2626' : '#475569',
                marginTop: 6,
                fontWeight: 600,
              }}
            >
              {!isElectronEnv && electronCheck.allowed ? 'ℹ' : '✕'} {electronBlockedReason}
            </div>
          )}
        </div>

        <div className="export-option-card" style={!flutterAppCheck.allowed || !flutterCompat.compatible ? { opacity: 0.6 } : undefined}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 200px' }}>
              <Layers size={16} color="#8B5CF6" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <strong>Flutter 외부 독립 앱 (*-flutter-app.zip)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  pubspec.yaml + lib/main.dart + build-local 스크립트 · 독립 Flutter 프로젝트(Android/iOS/Windows/macOS 빌드용)
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !flutterAppCheck.allowed || !flutterCompat.compatible || Boolean(dualRuntimeBlockedReason)}
              aria-busy={busy}
              aria-describedby={flutterAppBlockedReason ? 'codock-export-flutter-app-blocked-msg' : undefined}
              title={flutterAppBlockedReason || 'Flutter 독립 앱 패키지 빌드'}
              aria-label="Flutter 독립 앱 패키지 빌드"
              onClick={runFlutterStandaloneApp}
            >
              <Download size={13} /> 패키지 빌드
            </button>
          </div>
          <div
            data-testid="codock-export-flutter-ios-notice"
            style={{ fontSize: 11, color: '#475569', marginTop: 6, lineHeight: 1.5 }}
          >
            ℹ iOS 빌드는 macOS + Xcode가 필요합니다. Windows/Linux에서는 내보낸 zip 안의 GitHub Actions
            (<code>macos-latest</code> · <code>build-ios</code> 잡)로 빌드하세요.
          </div>
          {Boolean(flutterAppBlockedReason) && (
            <div
              id="codock-export-flutter-app-blocked-msg"
              data-testid="codock-export-flutter-app-blocked"
              style={{ fontSize: 11, color: '#DC2626', marginTop: 6 }}
            >
              ✕ {flutterAppBlockedReason}
            </div>
          )}
        </div>

        <div className="export-option-card" style={!webDeployCheck.allowed || !webCompat.compatible ? { opacity: 0.68 } : undefined}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 200px' }}>
              <Globe size={16} color="#F59E0B" style={{ flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <strong>웹 배포 번들 (HTML / JS 분리 ZIP)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  index.html + app.js + wrangler.toml · Cloudflare Workers/Pages 즉시 배포용
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isWebDeployDisabled}
              aria-busy={busy}
              aria-describedby={webDeployBlockedReason ? 'codock-export-web-deploy-blocked-msg' : undefined}
              title={webDeployBlockedReason || '웹 배포 번들 빌드'}
              aria-label="웹 배포 번들 빌드"
              style={isWebDeployDisabled ? { cursor: 'not-allowed' } : undefined}
              onClick={runWebDeployBundle}
            >
              <Download size={13} /> 웹 번들 빌드
            </button>
          </div>
          {Boolean(webDeployBlockedReason) && (
            <div
              id="codock-export-web-deploy-blocked-msg"
              data-testid="codock-export-web-deploy-blocked"
              style={{ fontSize: 11, color: '#DC2626', marginTop: 6 }}
            >
              ✕ {webDeployBlockedReason}
            </div>
          )}
        </div>

        <div className="export-option-card" style={{ borderColor: storeValidation.result.valid ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.5)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: '1 1 200px' }}>
              <GitPullRequest size={16} color={storeValidation.result.valid ? '#10B981' : '#EF4444'} />
              <div>
                <strong>Bo-dock Store PR 사전 검증 (Schema v3)</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  예상 심사: <strong>{formatReviewPolicyKo(storeValidation.result.reviewPolicy)}</strong> · 감지 권한:{' '}
                  {storeValidation.perms.length > 0 ? storeValidation.perms.join(', ') : '없음 (안전)'}
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="codock-export-store-pr-bundle-btn"
              className="btn btn-sm"
              disabled={!storeValidation.result.valid || busy || !webBdmCheck.allowed || !webCompat.compatible || Boolean(dualRuntimeBlockedReason)}
              aria-busy={busy}
              aria-describedby={storePrBlockedReason ? 'codock-export-store-pr-blocked-msg' : undefined}
              onClick={runStorePrFolder}
              aria-label={
                isElectronEnv
                  ? 'Store PR 폴더 내보내기'
                  : 'Store PR 번들 ZIP 다운로드'
              }
              title={
                storePrBlockedReason ||
                (isElectronEnv
                  ? 'store-pr/<id>/ 폴더로 내보내기'
                  : 'third/<id>/manifest.json + index.html Store PR 번들 ZIP 다운로드')
              }
            >
              {isElectronEnv ? (
                '폴더 내보내기'
              ) : (
                <>
                  <Download size={12} /> Store PR 번들 (.zip)
                </>
              )}
            </button>
            <button
              type="button"
              data-testid="codock-export-store-pr-cmd-btn"
              className="btn btn-sm"
              disabled={busy || !storeValidation.result.valid || !webBdmCheck.allowed || !webCompat.compatible || Boolean(dualRuntimeBlockedReason)}
              aria-busy={busy}
              aria-describedby={storePrBlockedReason ? 'codock-export-store-pr-blocked-msg' : undefined}
              onClick={() => void copyStorePrCmd()}
              title={storePrBlockedReason || 'hiJiwho/Bodock-store PR 생성 명령어 복사'}
              aria-label="Store PR 생성 명령어 복사"
            >
              <Copy size={12} /> Store PR 명령어
            </button>
          </div>
          {Boolean(storePrBlockedReason) && (
            <div
              id="codock-export-store-pr-blocked-msg"
              data-testid="codock-export-store-pr-blocked"
              role="alert"
              style={{ fontSize: 11.5, color: '#DC2626', marginTop: 4 }}
            >
              ✕ {storePrBlockedReason}
            </div>
          )}
          {storeValidation.result.errors.map((err, idx) =>
            err === storePrBlockedReason ? null : (
              <div key={idx} role="alert" style={{ fontSize: 11.5, color: '#DC2626', marginTop: 4 }}>
                ✕ {err}
              </div>
            ),
          )}
          {storeValidation.result.warnings.map((w, idx) => (
            <div key={idx} style={{ fontSize: 11.5, color: '#B45309', marginTop: 4 }}>
              ⚠ {w}
            </div>
          ))}
        </div>

        {results.length > 0 && (
          <div
            className="mono-box export-results-box"
            data-testid="codock-export-results-box"
            role="status"
            aria-live="polite"
            aria-atomic="true"
            style={{ flexShrink: 0, minHeight: 84, maxHeight: 220, overflowY: 'auto', wordBreak: 'break-word' }}
          >
            {results.map((r, i) => {
              const fallbackAction = getElectronRuntimeFallbackAction(r);
              return (
                <div key={i} style={{ marginBottom: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ color: r.ok ? '#047857' : '#DC2626', fontWeight: 700 }}>
                      {r.ok ? '✓' : '✕'} {r.message}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      {fallbackAction.showFallback && (
                        <button
                          type="button"
                          data-testid="codock-electron-bundle-fallback-btn"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() =>
                            void runElectronExport({
                              platforms: fallbackAction.platform ? [fallbackAction.platform] : selectedPlatforms,
                              autoDownload: false,
                            })
                          }
                          title="런타임 없이 경량 번들 ZIP으로 대체 내보내기"
                          aria-label="번들 ZIP으로 대체 내보내기"
                        >
                          번들 ZIP으로 대체 내보내기
                        </button>
                      )}
                      {!r.ok && lastActionRef.current && (
                        <button
                          type="button"
                          data-testid="codock-export-retry-btn"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={retryLastAction}
                          title="실패한 내보내기 다시 시도"
                          aria-label="실패한 내보내기 다시 시도"
                        >
                          다시 시도
                        </button>
                      )}
                      {r.outputPath && window.codockElectron && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            void window.codockElectron?.workspace
                              .openPath(r.outputPath!)
                              .catch((err) => {
                                if (isMountedRef.current) {
                                  onNotify(`출력 폴더를 열지 못했습니다: ${sanitizeExportErrorText(err)}`);
                                }
                              });
                          }}
                          title="출력 폴더 열기"
                          aria-label="출력 폴더 열기"
                        >
                          <FolderOpen size={12} /> 폴더 열기
                        </button>
                      )}
                    </div>
                  </div>
                  {fallbackAction.showFallback && fallbackAction.guidance && (
                    <div
                      data-testid="codock-electron-runtime-fallback-notice"
                      style={{ color: '#92400E', marginTop: 4, fontSize: 11.5, lineHeight: 1.45 }}
                    >
                      {fallbackAction.guidance}
                    </div>
                  )}
                  {r.outputPath && <div style={{ color: '#475569' }}>경로: {r.outputPath}</div>}
                  {r.warnings?.map((w, j) => (
                    <div key={j} style={{ color: '#B45309' }}>
                      ⚠ {w}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
    <GitHubUploadModal
      open={githubModal.open}
      sourcePath={githubModal.sourcePath}
      sourceKind="bdm"
      appName={project.meta.name}
      appId={project.meta.id}
      onClose={() => {
        githubModalPendingRef.current = false;
        setGithubModal((prev) => ({ ...prev, open: false }));
      }}
      onNotify={onNotify}
    />
    </>
  );
};
