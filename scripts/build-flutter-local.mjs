#!/usr/bin/env node
/**
 * Codock Minimal Local Flutter Build Helper
 *
 * Auto-detects `flutter`, `dart`, `git`, and OS-specific minimal build toolchains:
 * - Windows: Visual Studio Build Tools (C++ desktop workload) or Android SDK (for APK)
 * - macOS:   Xcode Command Line Tools (`xcode-select -p`)
 * - Linux:   clang, cmake, ninja, pkg-config, GTK3 (`gtk+-3.0`)
 *
 * Usage:
 *   node scripts/build-flutter-local.mjs [--project <dir>] [--target windows|macos|linux|apk|ios] [--check-only]
 */

import { existsSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function printHelp() {
  console.log(`Codock Minimal Local Flutter Build Helper

사용법:
  node scripts/build-flutter-local.mjs [옵션]

옵션:
  --project <dir>   Flutter 프로젝트 디렉터리 (기본값: 현재 디렉터리)
  --target <name>   빌드 타깃: windows | macos | linux | apk | ios (기본값: 현재 OS 자동 선택)
  --check-only      실제 빌드는 실행하지 않고 로컬 환경 및 최소 설치 명령어만 점검
  --help, -h        도움말 출력

iOS 빌드는 macOS + Xcode + CocoaPods가 필요합니다. Windows/Linux에서는 내보낸 *-flutter-app.zip 내의 .github/workflows/build.yml (macos-latest · build-ios 잡)을 사용하세요.
로컬 설치 없이 빌드하려면 내보낸 *-flutter-app.zip 내의 .github/workflows/build.yml (GitHub Actions)을 사용하세요.
`);
}

function parseArgs(argv) {
  const opts = {
    projectDir: process.cwd(),
    target: '',
    checkOnly: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--check-only' || arg === '--dry-run') {
      opts.checkOnly = true;
    } else if (arg.startsWith('--project=')) {
      const val = arg.slice('--project='.length).trim();
      if (!val) {
        console.error('[오류] --project 값이 비어 있습니다.');
        process.exit(1);
      }
      opts.projectDir = path.resolve(val);
    } else if (arg === '--project') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        console.error('[오류] --project 뒤에 프로젝트 디렉터리 경로를 지정하세요.');
        process.exit(1);
      }
      opts.projectDir = path.resolve(next);
      i += 1;
    } else if (arg.startsWith('--target=')) {
      const val = arg.slice('--target='.length).trim().toLowerCase();
      if (!val) {
        console.error('[오류] --target 값이 비어 있습니다.');
        process.exit(1);
      }
      opts.target = val;
    } else if (arg === '--target') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        console.error('[오류] --target 뒤에 빌드 타깃(windows|macos|linux|apk|ios)을 지정하세요.');
        process.exit(1);
      }
      opts.target = next.trim().toLowerCase();
      i += 1;
    } else if (arg.startsWith('-')) {
      console.error(`[오류] 알 수 없는 옵션입니다: ${arg}`);
      process.exit(1);
    } else {
      console.error(`[오류] 예상치 못한 위치 인자입니다: ${arg} (--project 또는 --target 옵션을 사용하세요)`);
      process.exit(1);
    }
  }
  if (!opts.target) {
    if (process.platform === 'win32') opts.target = 'windows';
    else if (process.platform === 'darwin') opts.target = 'macos';
    else opts.target = 'linux';
  }
  return opts;
}

function commandExists(cmd, args = ['--version']) {
  const res = spawnSync(cmd, args, {
    stdio: 'pipe',
    shell: process.platform === 'win32',
    encoding: 'utf8',
    timeout: 10000,
  });
  return res.status === 0;
}

function detectWindowsVsCpp() {
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const vswhere = path.join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (existsSync(vswhere)) {
    const res = spawnSync(
      vswhere,
      ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'],
      { stdio: 'pipe', encoding: 'utf8', timeout: 10000 },
    );
    if (res.status === 0 && (res.stdout || '').trim().length > 0) {
      return true;
    }
  }
  return commandExists('cl', []) || commandExists('cmake', ['--version']);
}

function detectAndroidSdk() {
  const sdkRoot = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (sdkRoot && existsSync(sdkRoot)) return true;
  return commandExists('adb', ['version']);
}

function detectEnvironment(target) {
  const platform = process.platform;
  const checks = [
    { name: 'git', ok: commandExists('git', ['--version']) },
    { name: 'flutter', ok: commandExists('flutter', ['--version']) },
    { name: 'dart', ok: commandExists('dart', ['--version']) },
  ];

  const missingInstallHints = [];

  if (!checks.find((c) => c.name === 'git').ok) {
    if (platform === 'win32') missingInstallHints.push('winget install --id Git.Git -e');
    else if (platform === 'darwin') missingInstallHints.push('xcode-select --install');
    else missingInstallHints.push('sudo apt-get update && sudo apt-get install -y git');
  }

  if (!checks.find((c) => c.name === 'flutter').ok || !checks.find((c) => c.name === 'dart').ok) {
    if (platform === 'win32') {
      missingInstallHints.push('winget install --id Google.Flutter -e');
    } else if (platform === 'darwin') {
      missingInstallHints.push('brew install --cask flutter');
    } else {
      missingInstallHints.push(
        'Flutter SDK 설치 (Linux): https://docs.flutter.dev/get-started/install/linux 후 flutter/bin 을 PATH에 추가',
      );
    }
  }

  if (target === 'ios' && platform !== 'darwin') {
    checks.push({ name: 'macOS + Xcode (iOS 빌드는 macOS 전용)', ok: false });
    missingInstallHints.push(
      'iOS 빌드는 macOS + Xcode가 필요합니다. macOS에서 실행하거나, 내보낸 zip의 .github/workflows/build.yml (macos-latest · build-ios 잡)을 GitHub Actions에서 실행하세요.',
    );
  } else if (platform === 'win32') {
    if (target === 'windows') {
      const hasVsCpp = detectWindowsVsCpp();
      checks.push({ name: 'VS Build Tools (C++ 워크로드)', ok: hasVsCpp });
      if (!hasVsCpp) {
        missingInstallHints.push(
          'winget install --id Microsoft.VisualStudio.2022.BuildTools -e  # 설치 시 "Desktop development with C++" 워크로드만 선택',
        );
      }
    } else if (target === 'apk') {
      const hasAndroid = detectAndroidSdk();
      checks.push({ name: 'Android SDK / adb', ok: hasAndroid });
      if (!hasAndroid) {
        missingInstallHints.push(
          'Android Command-line Tools 설치 후 ANDROID_SDK_ROOT 설정 및 flutter doctor --android-licenses 실행',
        );
      }
    }
  } else if (platform === 'darwin') {
    if (target === 'macos' || target === 'ios') {
      const hasXcodeClt = commandExists('xcode-select', ['-p']);
      checks.push({ name: target === 'ios' ? 'Xcode (xcode-select -p)' : 'Xcode Command Line Tools', ok: hasXcodeClt });
      if (!hasXcodeClt) {
        missingInstallHints.push('xcode-select --install (iOS 빌드는 App Store의 Xcode 앱 설치 권장)');
      }
      if (target === 'ios') {
        // CDK-R70-10: `xcode-select -p` also succeeds with Command Line Tools only, which cannot
        // run `flutter build ios`. Require the full Xcode app (`xcodebuild -version` → "Xcode ...").
        const xcodeRes = spawnSync('xcodebuild', ['-version'], { stdio: 'pipe', encoding: 'utf8', timeout: 10000 });
        const hasFullXcode = xcodeRes.status === 0 && /^Xcode\b/m.test(xcodeRes.stdout || '');
        checks.push({ name: 'Xcode 앱 (xcodebuild -version)', ok: hasFullXcode });
        if (!hasFullXcode) {
          missingInstallHints.push(
            'App Store에서 Xcode 앱을 설치한 뒤 sudo xcode-select -s /Applications/Xcode.app 를 실행하세요 (Command Line Tools만으로는 iOS 빌드 불가).',
          );
        }
        const hasCocoapods = commandExists('pod', ['--version']);
        checks.push({ name: 'CocoaPods (pod)', ok: hasCocoapods });
        if (!hasCocoapods) {
          missingInstallHints.push('brew install cocoapods  # 또는 sudo gem install cocoapods');
        }
      }
    } else if (target === 'apk') {
      const hasAndroid = detectAndroidSdk();
      checks.push({ name: 'Android SDK / adb', ok: hasAndroid });
      if (!hasAndroid) {
        missingInstallHints.push('brew install --cask android-commandlinetools');
      }
    }
  } else {
    if (target === 'linux') {
      const hasClang = commandExists('clang', ['--version']);
      const hasCmake = commandExists('cmake', ['--version']);
      const hasNinja = commandExists('ninja', ['--version']);
      const hasGtk = commandExists('pkg-config', ['--exists', 'gtk+-3.0']);
      checks.push(
        { name: 'clang', ok: hasClang },
        { name: 'cmake', ok: hasCmake },
        { name: 'ninja', ok: hasNinja },
        { name: 'gtk+-3.0 (libgtk-3-dev)', ok: hasGtk },
      );
      if (!hasClang || !hasCmake || !hasNinja || !hasGtk) {
        missingInstallHints.push(
          'sudo apt-get update && sudo apt-get install -y clang cmake ninja-build pkg-config libgtk-3-dev',
        );
      }
    } else if (target === 'apk') {
      const hasAndroid = detectAndroidSdk();
      checks.push({ name: 'Android SDK / adb', ok: hasAndroid });
      if (!hasAndroid) {
        missingInstallHints.push(
          'Android Command-line Tools 설치 후 ANDROID_SDK_ROOT 설정 및 flutter doctor --android-licenses 실행',
        );
      }
    }
  }

  return { platform, checks, missingInstallHints };
}

const MAX_STEP_TIMEOUT_MS = 2 * 60 * 60 * 1000; // CDK-R60-01: cap below 32-bit libuv timer overflow

export function resolveStepTimeoutMs(envValue = process.env.CODOCK_FLUTTER_STEP_TIMEOUT_MS) {
  const raw = Number(envValue);
  return Number.isFinite(raw) && raw >= 10000 && raw <= MAX_STEP_TIMEOUT_MS
    ? Math.floor(raw)
    : 15 * 60 * 1000;
}

function runStep(cmd, args, cwd) {
  console.log(`\n[Codock] 실행: ${cmd} ${args.join(' ')}`);
  const timeoutMs = resolveStepTimeoutMs();
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    timeout: timeoutMs,
  });
  if (res.error) {
    if (res.error.code === 'ETIMEDOUT') {
      console.error(`[Codock] 명령 실행 시간 초과 (${cmd}, ${timeoutMs}ms)`);
    } else {
      console.error(`[Codock] 명령 실행 실패 (${cmd}):`, res.error.message || res.error);
    }
    process.exit(1);
  }
  if (res.signal) {
    const sigNum = os.constants.signals[res.signal];
    process.exit(typeof sigNum === 'number' ? 128 + sigNum : 1);
  }
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const validTargets = new Set(['windows', 'macos', 'linux', 'apk', 'ios']);
  if (!validTargets.has(opts.target)) {
    console.error(`[오류] 지원하지 않는 타깃입니다: ${opts.target} (허용: windows, macos, linux, apk, ios)`);
    process.exit(1);
  }

  const { platform, checks, missingInstallHints } = detectEnvironment(opts.target);
  console.log(`[Codock] 로컬 Flutter 빌드 환경 점검 (OS: ${platform}, 타깃: ${opts.target})`);
  for (const item of checks) {
    console.log(`  ${item.ok ? '✓' : '✕'} ${item.name}`);
  }

  const hasMissing = checks.some((c) => !c.ok);
  if (hasMissing) {
    console.log('\n[안내] 누락된 최소 설치 명령어:');
    for (const hint of missingInstallHints) {
      console.log(`  - ${hint}`);
    }
    console.log(
      '\n[대안 — 로컬 설치 없이 빌드] 내보낸 *-flutter-app.zip 안의 .github/workflows/build.yml 을 GitHub Actions에서 실행하면 Android/iOS/Windows/macOS 릴리즈를 자동 빌드할 수 있습니다.',
    );
    process.exit(opts.checkOnly ? 0 : 1);
  }

  if (opts.checkOnly) {
    console.log('\n[Codock] 모든 최소 로컬 Flutter 빌드 도구가 준비되어 있습니다.');
    return;
  }

  const pubspecPath = path.join(opts.projectDir, 'pubspec.yaml');
  let hasPubspecFile = false;
  try {
    hasPubspecFile = statSync(pubspecPath).isFile();
  } catch {
    hasPubspecFile = false;
  }
  if (!hasPubspecFile) {
    console.error(`[오류] pubspec.yaml을 찾을 수 없습니다: ${pubspecPath}`);
    console.error('Codock에서 내보낸 *-flutter-app.zip 압축 해제 폴더를 --project로 지정하세요.');
    process.exit(1);
  }

  const createPlatform = opts.target === 'apk' ? 'android' : opts.target;
  runStep('flutter', ['create', `--platforms=${createPlatform}`, '.'], opts.projectDir);
  runStep('flutter', ['pub', 'get'], opts.projectDir);
  const buildArgs = ['build', opts.target, '--release'];
  if (opts.target === 'ios') {
    // iOS는 macOS + Xcode가 필요하며 로컬 서명 없이 릴리즈 빌드(--no-codesign)
    buildArgs.push('--no-codesign');
  }
  runStep('flutter', buildArgs, opts.projectDir);

  console.log(`\n[Codock] Flutter 로컬 빌드 완료! 출력 경로: ${path.join(opts.projectDir, 'build')}`);
  if (opts.target === 'ios') {
    console.log(`[Codock] iOS 산출물: ${path.join(opts.projectDir, 'build', 'ios', 'iphoneos', 'Runner.app')}`);
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  main();
}
