import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { buildWindowsCmdCommandLine, resolveWindowsSystem32Exe, terminateProcessTree } from '../securityGuards';
import JSZip from 'jszip';
import {
  buildBdmManifest,
  checkEmptyProject,
  formatMissingBdmMetaKo,
  getFlutterExportCompatibility,
  getMissingRequiredBdmMeta,
  serializeBdmManifest,
  validateBdmManifest,
} from '../../sdk/bdm-manifest';
import {
  canExportTarget,
  FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
  type ConversionProjectKind,
} from '../../sdk/conversion-rules';
import { sanitizeDartPackageName } from '../../sdk/flutter-pubspec';
import { findDuplicateCompIds, isValidCraftUiJson } from '../../sdk/ir-core';
import { analyzeDualRuntimeCompliance } from '../../sdk/dual-runtime-guard';
import { buildFlutterDartSource } from './irTranspiler';
import type { ExportCommonOptions, ExporterProjectInput, ExporterResult } from './webBdmExporter';
import {
  assertWithinBundleSizeLimit,
  checkExportAbort,
  classifyExportFsError,
  resolveCollisionSafePath,
  writeBufferAtomic,
} from './exportSafety';

const MAX_CAPTURED_OUTPUT_BYTES = 256 * 1024;

interface RunCompilerOptions {
  bin: string;
  args: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  signal?: AbortSignal;
  combineStdout?: boolean;
  maxErrorChars?: number;
}

function createExportAbortedError(): NodeJS.ErrnoException {
  const err = new Error('내보내기가 사용자에 의해 취소되었습니다.') as NodeJS.ErrnoException;
  err.name = 'AbortError';
  err.code = 'EXPORT_ABORTED';
  return err;
}

const BASE_SAFE_COMPILER_ENV_KEYS = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'TMP', 'TEMP', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'SYSTEMROOT',
  'WINDIR', 'COMSPEC', 'FLUTTER_ROOT', 'PUB_CACHE', 'DART_SUPPRESS_ANALYTICS',
  'CI', 'NO_COLOR', 'TERM',
]);
const NETWORK_SAFE_COMPILER_ENV_KEYS = new Set([
  'PUB_HOSTED_URL', 'FLUTTER_STORAGE_BASE_URL', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY',
]);
const SAFE_LC_ENV_KEYS = new Set([
  'LC_ALL', 'LC_CTYPE', 'LC_COLLATE', 'LC_MESSAGES', 'LC_MONETARY', 'LC_NUMERIC', 'LC_TIME',
]);

export function buildSafeCompilerEnv(
  extra?: Record<string, string>,
  includeNetworkVars = true,
  sourceEnv: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  const seenUpper = new Map<string, string>();
  for (const [k, v] of Object.entries(sourceEnv)) {
    if (v === undefined) continue;
    const upper = k.toUpperCase();
    if (
      BASE_SAFE_COMPILER_ENV_KEYS.has(upper) ||
      (includeNetworkVars && NETWORK_SAFE_COMPILER_ENV_KEYS.has(upper)) ||
      SAFE_LC_ENV_KEYS.has(upper)
    ) {
      if (seenUpper.has(upper)) continue;
      seenUpper.set(upper, k);
      out[k] = v;
    }
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      const upper = k.toUpperCase();
      const prevKey = seenUpper.get(upper);
      if (prevKey && prevKey !== k) {
        delete out[prevKey];
      }
      seenUpper.set(upper, k);
      out[k] = v;
    }
  }
  return out;
}

export interface EvcTempSpaceInfo {
  dir: string;
  freeBytes: number | null;
  minFreeBytes: number;
  ok: boolean;
}

export interface EvcTempSpaceDeps {
  statfs?: (targetPath: string) => { bsize?: number | bigint; bavail?: number | bigint } | null | undefined;
  minFreeBytes?: number;
}

const DEFAULT_EVC_MIN_FREE_BYTES = 64 * 1024 * 1024;
const EVC_LOW_SPACE_ERROR_RE =
  /no space left on device|enospc|the target device is full|disk(?: is)? full|not enough (?:disk )?space/i;

/**
 * R85 (CDK-R85-02 / Track 27 F4): temp root used for the EVC compile work folder.
 * Honours `CODOCK_EVC_TMPDIR` when it points to an existing directory; otherwise `os.tmpdir()`.
 */
export function resolveEvcTempBaseDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = (env.CODOCK_EVC_TMPDIR ?? '').trim();
  if (override) {
    let isDir = false;
    try {
      isDir = fs.existsSync(override) && fs.statSync(override).isDirectory();
    } catch (statErr) {
      isDir = false;
    }
    if (isDir) return override;
  }
  return os.tmpdir();
}

/** Reads `CODOCK_EVC_MIN_FREE_MB` (positive number) or falls back to 64 MB. */
export function readMinEvcFreeBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.CODOCK_EVC_MIN_FREE_MB ?? '').trim();
  if (!raw) return DEFAULT_EVC_MIN_FREE_BYTES;
  const mb = Number(raw);
  if (!Number.isFinite(mb) || mb <= 0) return DEFAULT_EVC_MIN_FREE_BYTES;
  return Math.round(mb * 1024 * 1024);
}

/**
 * Free-space preflight for the EVC temp directory. When the platform cannot report free space
 * (statfs unavailable / throws), `freeBytes` is null and the export is not blocked.
 */
export function inspectEvcTempDir(dir: string, deps: EvcTempSpaceDeps = {}): EvcTempSpaceInfo {
  const minFreeBytes = deps.minFreeBytes ?? readMinEvcFreeBytes();
  let freeBytes: number | null = null;
  const statfsFn =
    deps.statfs ??
    (typeof fs.statfsSync === 'function' ? (p: string) => fs.statfsSync(p) : undefined);
  if (statfsFn) {
    try {
      const stats = statfsFn(dir);
      const bsize = Number(stats?.bsize ?? 0);
      const bavail = Number(stats?.bavail ?? 0);
      if (Number.isFinite(bsize) && Number.isFinite(bavail) && bsize > 0 && bavail >= 0) {
        freeBytes = Math.round(bsize * bavail);
      }
    } catch (statfsErr) {
      freeBytes = null;
    }
  }
  const ok = freeBytes === null ? true : freeBytes >= minFreeBytes;
  return { dir, freeBytes, minFreeBytes, ok };
}

/** True when compiler output looks like a disk/temp-space exhaustion failure. */
export function isEvcLowSpaceFailure(detail: string): boolean {
  return EVC_LOW_SPACE_ERROR_RE.test(detail ?? '');
}

export function formatEvcTempSpaceMessage(space: EvcTempSpaceInfo): string {
  const toMb = (n: number): string => `${Math.max(0, Math.round(n / (1024 * 1024)))} MB`;
  const free = space.freeBytes === null ? '알 수 없음' : toMb(space.freeBytes);
  return `내장 EVC 컴파일러의 임시 폴더(${space.dir}) 여유 공간이 부족합니다. 남은 공간 ${free}, 최소 ${toMb(space.minFreeBytes)} 필요. TMPDIR 또는 CODOCK_EVC_TMPDIR 환경변수를 여유 공간이 있는 폴더로 지정한 뒤 다시 시도해 주세요.`;
}

function appendCapped(chunks: Buffer[], totalBytes: number, chunk: Buffer): number {
  if (totalBytes >= MAX_CAPTURED_OUTPUT_BYTES) return totalBytes;
  const remaining = MAX_CAPTURED_OUTPUT_BYTES - totalBytes;
  const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
  chunks.push(slice);
  return totalBytes + slice.length;
}

export function runCompilerProcessAsync(opts: RunCompilerOptions): Promise<void> {
  checkExportAbort(opts.signal);

  const isWinCmd = process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(opts.bin);
  const spawnBin = isWinCmd ? resolveWindowsSystem32Exe('cmd.exe') : opts.bin;
  const spawnArgs = isWinCmd
    ? ['/d', '/s', '/c', buildWindowsCmdCommandLine(opts.bin, opts.args)]
    : [...opts.args];

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let abortFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let timeoutFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;

    const child = spawn(spawnBin, spawnArgs, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
      windowsVerbatimArguments: isWinCmd ? true : undefined,
    });

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (abortFallbackTimer !== null) {
        clearTimeout(abortFallbackTimer);
        abortFallbackTimer = null;
      }
      if (timeoutFallbackTimer !== null) {
        clearTimeout(timeoutFallbackTimer);
        timeoutFallbackTimer = null;
      }
      opts.signal?.removeEventListener('abort', onAbort);
    };

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };

    const onAbort = () => {
      if (aborted || settled) return;
      aborted = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      terminateProcessTree(child, 500);
      abortFallbackTimer = setTimeout(() => {
        finish(() => reject(createExportAbortedError()));
      }, 1500);
      abortFallbackTimer.unref?.();
    };

    child.once('error', (err) => {
      finish(() => reject(aborted ? createExportAbortedError() : err));
    });

    if (opts.signal?.aborted) {
      aborted = true;
      terminateProcessTree(child, 500);
      finish(() => reject(createExportAbortedError()));
      return;
    }

    opts.signal?.addEventListener('abort', onAbort, { once: true });

    timer = setTimeout(() => {
      if (settled || aborted) return;
      timedOut = true;
      terminateProcessTree(child, 500);
      timeoutFallbackTimer = setTimeout(() => {
        finish(() => reject(new Error(`ETIMEDOUT: 컴파일러 실행 시간 초과 (${opts.timeoutMs}ms)`)));
      }, 1500);
      timeoutFallbackTimer.unref?.();
    }, opts.timeoutMs);
    timer.unref?.();

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes = appendCapped(stdoutChunks, stdoutBytes, Buffer.from(chunk));
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBytes = appendCapped(stderrChunks, stderrBytes, Buffer.from(chunk));
    });

    child.once('close', (code, signalCode) => {
      if (aborted || opts.signal?.aborted) {
        finish(() => reject(createExportAbortedError()));
        return;
      }
      if (timedOut) {
        finish(() => reject(new Error(`ETIMEDOUT: 컴파일러 실행 시간 초과 (${opts.timeoutMs}ms)`)));
        return;
      }
      if (code !== 0) {
        const stderr = Buffer.concat(stderrChunks).toString('utf8').trim();
        const stdout = opts.combineStdout ? Buffer.concat(stdoutChunks).toString('utf8').trim() : '';
        const detail = [stderr, stdout].filter(Boolean).join('\n');
        const msg = detail
          ? (opts.maxErrorChars ? detail.slice(0, opts.maxErrorChars) : detail)
          : `Command failed with exit code ${String(code)}${signalCode ? ` (signal ${signalCode})` : ''}`;
        finish(() => reject(new Error(msg)));
        return;
      }
      finish(() => resolve());
    });
  });
}

export type EvcCompilerStatusKind = 'ready' | 'unset' | 'not-found' | 'not-file';
export type EvcCompilerMode = 'external-bin' | 'builtin-flutter';

export interface EvcCompilerStatus {
  configured: boolean;
  status: EvcCompilerStatusKind;
  mode?: EvcCompilerMode;
  path?: string;
  compilerDir?: string;
  reason?: string;
}

export interface EvcCompilerFsDeps {
  existsSync?: (targetPath: string) => boolean;
  statSync?: (targetPath: string) => { isFile(): boolean; isDirectory?(): boolean };
}

export interface ResolveEvcCompilerOptions {
  envValue?: string | undefined | null;
  flutterRoot?: string | undefined | null;
  pathEnv?: string | undefined | null;
  resourcesPath?: string | undefined | null;
  cwd?: string;
  homeDir?: string;
  platform?: NodeJS.Platform;
  disableBuiltin?: boolean;
  deps?: EvcCompilerFsDeps;
}

function safeExists(existsFn: (p: string) => boolean, targetPath: string): boolean {
  try {
    return Boolean(existsFn(targetPath));
  } catch {
    return false;
  }
}

function safeIsFile(
  statFn: (p: string) => { isFile(): boolean; isDirectory?(): boolean },
  targetPath: string
): boolean {
  try {
    return Boolean(statFn(targetPath)?.isFile());
  } catch {
    return false;
  }
}

function safeIsDir(
  existsFn: (p: string) => boolean,
  statFn: (p: string) => { isFile(): boolean; isDirectory?(): boolean },
  targetPath: string
): boolean {
  if (!safeExists(existsFn, targetPath)) return false;
  try {
    const st = statFn(targetPath);
    if (typeof st?.isDirectory === 'function') return Boolean(st.isDirectory());
    return !st?.isFile();
  } catch {
    return false;
  }
}

export function buildEvcPkgName(rawId: string): string {
  return sanitizeDartPackageName(rawId);
}

/**
 * Validates `CODOCK_EVC_COMPILER` environment value by verifying that the configured path
 * exists on disk and points to a regular file (not a directory or missing path).
 */
export function resolveEvcCompilerStatus(
  envValue: string | undefined | null,
  deps?: EvcCompilerFsDeps
): EvcCompilerStatus {
  const trimmed = typeof envValue === 'string' ? envValue.trim() : '';
  if (!trimmed || trimmed.includes('\0')) {
    return {
      configured: false,
      status: 'unset',
      reason: FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
    };
  }

  const existsFn = deps?.existsSync ?? fs.existsSync;
  const statFn = deps?.statSync ?? fs.statSync;

  if (!safeExists(existsFn, trimmed)) {
    return {
      configured: false,
      status: 'not-found',
      path: trimmed,
      reason: `CODOCK_EVC_COMPILER 경로를 찾을 수 없습니다: ${trimmed} — ${FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON}`,
    };
  }

  if (!safeIsFile(statFn, trimmed)) {
    return {
      configured: false,
      status: 'not-file',
      path: trimmed,
      reason: `CODOCK_EVC_COMPILER 경로가 실행 파일이 아닙니다(디렉터리 또는 특수 파일): ${trimmed} — ${FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON}`,
    };
  }

  return {
    configured: true,
    status: 'ready',
    mode: 'external-bin',
    path: trimmed,
  };
}

/**
 * Locates the bundled or repo-local `tools/evc_compiler` Dart package directory.
 */
export function findBuiltinEvcCompilerDir(options?: {
  resourcesPath?: string | null;
  cwd?: string;
  deps?: EvcCompilerFsDeps;
}): string | undefined {
  const existsFn = options?.deps?.existsSync ?? fs.existsSync;
  const statFn = options?.deps?.statSync ?? fs.statSync;
  const candidates: string[] = [];

  const resourcesPath =
    options?.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath && resourcesPath.trim() && !resourcesPath.includes('\0')) {
    candidates.push(path.join(resourcesPath, 'evc_compiler'));
  }

  // Relative to compiled file: dist-electron/electron/exporters/flutterBdmExporter.js
  candidates.push(path.resolve(__dirname, '..', '..', '..', 'tools', 'evc_compiler'));
  // Relative to source/cwd
  candidates.push(path.resolve(options?.cwd ?? process.cwd(), 'tools', 'evc_compiler'));

  for (const dir of candidates) {
    if (
      safeIsDir(existsFn, statFn, dir) &&
      safeExists(existsFn, path.join(dir, 'pubspec.yaml')) &&
      safeExists(existsFn, path.join(dir, 'test', 'compile_evc_test.dart'))
    ) {
      return dir;
    }
  }
  return undefined;
}

/**
 * Locates the `flutter` executable via FLUTTER_ROOT, PATH, or standard local install locations.
 */
export function findFlutterExecutable(options?: {
  flutterRoot?: string | null;
  pathEnv?: string | null;
  homeDir?: string;
  platform?: NodeJS.Platform;
  deps?: EvcCompilerFsDeps;
}): string | undefined {
  const existsFn = options?.deps?.existsSync ?? fs.existsSync;
  const statFn = options?.deps?.statSync ?? fs.statSync;
  const platform = options?.platform ?? process.platform;
  const isWin = platform === 'win32';
  const binNames = isWin ? ['flutter.bat', 'flutter.cmd', 'flutter.exe'] : ['flutter'];
  const pathSep = isWin ? ';' : ':';
  const home = options?.homeDir ?? os.homedir();

  const candidates: string[] = [];

  const flutterRoot = (options?.flutterRoot ?? process.env.FLUTTER_ROOT ?? '').trim();
  if (flutterRoot && !flutterRoot.includes('\0')) {
    for (const binName of binNames) {
      candidates.push(path.join(flutterRoot, 'bin', binName));
    }
  }

  const pathValue = options?.pathEnv ?? process.env.PATH ?? '';
  if (pathValue) {
    for (const rawEntry of pathValue.split(pathSep)) {
      const entry = rawEntry.trim().replace(/^"(.*)"$/, '$1');
      if (!entry || entry.includes('\0')) continue;
      for (const binName of binNames) {
        candidates.push(path.join(entry, binName));
      }
    }
  }

  if (isWin) {
    candidates.push(
      'C:\\src\\flutter\\bin\\flutter.bat',
      path.join(home, 'development', 'flutter', 'bin', 'flutter.bat'),
      path.join(home, 'flutter', 'bin', 'flutter.bat')
    );
  } else {
    candidates.push(
      path.join(home, 'development', 'flutter', 'bin', 'flutter'),
      path.join(home, 'flutter', 'bin', 'flutter'),
      '/opt/homebrew/bin/flutter',
      '/usr/local/bin/flutter',
      '/snap/bin/flutter'
    );
  }

  for (const candidate of candidates) {
    if (safeExists(existsFn, candidate) && safeIsFile(statFn, candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * Resolves the active EVC compiler with priority:
 * 1) Explicit `CODOCK_EVC_COMPILER` environment override (external `<src.dart> <out.evc>` binary)
 * 2) Built-in `tools/evc_compiler` Dart package + detected Flutter SDK (`flutter test`)
 * 3) Unavailable (`status: 'unset'`) with localized setup guidance
 */
export function resolveEvcCompiler(options?: ResolveEvcCompilerOptions): EvcCompilerStatus {
  const envValue = options && 'envValue' in options ? options.envValue : process.env.CODOCK_EVC_COMPILER;
  const trimmedEnv = typeof envValue === 'string' ? envValue.trim() : '';

  if (trimmedEnv) {
    return resolveEvcCompilerStatus(trimmedEnv, options?.deps);
  }

  if (options?.disableBuiltin) {
    return {
      configured: false,
      status: 'unset',
      reason: FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
    };
  }

  const compilerDir = findBuiltinEvcCompilerDir({
    resourcesPath: options?.resourcesPath,
    cwd: options?.cwd,
    deps: options?.deps,
  });
  const flutterBin = findFlutterExecutable({
    flutterRoot: options?.flutterRoot,
    pathEnv: options?.pathEnv,
    homeDir: options?.homeDir,
    platform: options?.platform,
    deps: options?.deps,
  });

  if (compilerDir && flutterBin) {
    return {
      configured: true,
      status: 'ready',
      mode: 'builtin-flutter',
      path: flutterBin,
      compilerDir,
    };
  }

  if (compilerDir && !flutterBin) {
    return {
      configured: false,
      status: 'unset',
      compilerDir,
      reason: `Flutter SDK를 찾을 수 없어 내장 EVC 컴파일러를 실행할 수 없습니다. — ${FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON}`,
    };
  }

  return {
    configured: false,
    status: 'unset',
    reason: FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
  };
}

/**
 * Exports a Bo-dock `*.flutter.BDM` (tier: "second") package containing:
 * - manifest.json (schemaVersion: 3, kind: "flutter")
 * - lib/main.dart (dart_eval + flutter_eval compatible source)
 * - ui_ir.json (original Craft.js JSON for round-trip inspection)
 *
 * When a dart_eval compiler binary is configured (`CODOCK_EVC_COMPILER`),
 * it also compiles `lib/main.dart` into `module.evc` inside the .BDM archive.
 */
export async function exportFlutterBdm(
  project: ExporterProjectInput,
  outDir: string,
  opts?: ExportCommonOptions
): Promise<ExporterResult> {
  try {
    checkExportAbort(opts?.signal);

    const projectKind = (project.meta as { projectKind?: ConversionProjectKind }).projectKind;
    const conversionCheck = canExportTarget(projectKind, 'flutter-bdm', { useNodeJs: Boolean((project.meta as { useNodeJs?: boolean }).useNodeJs) });
    if (!conversionCheck.allowed) {
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'UNSUPPORTED_TARGET',
        message:
          conversionCheck.reason ??
          '웹 프로젝트는 Flutter(.flutter.BDM / Flutter 독립 앱)로 전환할 수 없습니다.',
      };
    }

    const missingFields = getMissingRequiredBdmMeta(project.meta);
    if (missingFields.length > 0) {
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'MISSING_META',
        message: formatMissingBdmMetaKo(missingFields),
      };
    }

    const emptyCheck = checkEmptyProject(project);
    if (emptyCheck.empty && opts?.rejectEmpty) {
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'EMPTY_PROJECT',
        message: emptyCheck.reason ?? '빈 프로젝트는 내보낼 수 없습니다.',
      };
    }

    if (opts?.enforceDualRuntime !== false) {
      const dualReport = analyzeDualRuntimeCompliance(project.tsCode);
      if (!dualReport.compliant) {
        return {
          ok: false,
          target: 'flutter-bdm',
          errorCode: 'DUAL_RUNTIME_REQUIRED',
          message: dualReport.summaryKo,
        };
      }
    }

    // F2 (Track 32 / Round 83): Web/Electron-only APIs and the Web-only `codock_npm_import`
    // block have no Dart counterpart. Block the export before any Dart is generated so a
    // broken `codock.*` identifier can never leak into `.flutter.BDM`'s lib/main.dart.
    // A non-empty custom Dart override replaces TS logic entirely, so only guard TS then.
    const hasCustomDart = Boolean(project.dartCode && project.dartCode.trim().length > 0);
    const flutterCompat = getFlutterExportCompatibility(hasCustomDart ? '' : project.tsCode);
    if (!flutterCompat.compatible) {
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'FLUTTER_INCOMPATIBLE',
        message:
          flutterCompat.reason ??
          '웹/Electron 전용 기능이 포함되어 Flutter(.flutter.BDM)로 내보낼 수 없습니다.',
      };
    }

    const dartSource = buildFlutterDartSource({
      id: project.meta.id.trim(),
      name: project.meta.name.trim(),
      uiJson: project.uiJson,
      widgetUiJson: project.meta.widgetEnabled ? (project.surfaces?.widget?.uiJson ?? project.widgetUiJson) : undefined,
      screens: project.surfaces?.screens?.map((s) => ({ id: s.id, name: s.name, uiJson: s.uiJson, tsCode: s.tsCode })),
      tsCode: project.tsCode,
      dartCodeOverride: project.dartCode,
    });

    const manifest = buildBdmManifest(project, {
      kind: 'flutter',
      extraCode: dartSource,
    });

    const errors = validateBdmManifest(manifest);
    if (errors.length > 0) {
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'INVALID_MANIFEST',
        message: `매니페스트 오류: ${errors.join(' / ')}`,
      };
    }

    const compilerStatus = resolveEvcCompiler();
    if (!compilerStatus.configured || !compilerStatus.path) {
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'COMPILER_NOT_CONFIGURED',
        message: compilerStatus.reason ?? FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
      };
    }
    const compilerBin = compilerStatus.path;

    checkExportAbort(opts?.signal);

    // R85 (CDK-R85-02 / Track 27 F4): pick a spacious temp root (CODOCK_EVC_TMPDIR override) and
    // pre-check free space so a tiny /tmp (e.g. 128 MB tmpfs) fails with a clear, actionable message
    // instead of an opaque EVC_COMPILE_FAILED.
    const tempBaseDir = resolveEvcTempBaseDir();
    const tempSpace = inspectEvcTempDir(tempBaseDir);
    if (!tempSpace.ok) {
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'EVC_TMP_SPACE_LOW',
        message: formatEvcTempSpaceMessage(tempSpace),
      };
    }

    let evcBytes: Buffer;
    const tmpDir = fs.mkdtempSync(path.join(tempBaseDir, 'codock-evc-'));
    try {
      const srcFile = path.join(tmpDir, 'main.dart');
      const outEvc = path.join(tmpDir, 'module.evc');
      fs.writeFileSync(srcFile, dartSource, 'utf8');
      checkExportAbort(opts?.signal);
      if (compilerStatus.mode === 'builtin-flutter' && compilerStatus.compilerDir) {
        const compilerDir = compilerStatus.compilerDir;
        const pkgConfigExists = fs.existsSync(path.join(compilerDir, '.dart_tool', 'package_config.json'));
        const flutterArgs = pkgConfigExists
          ? ['test', '--no-pub', 'test/compile_evc_test.dart']
          : ['test', 'test/compile_evc_test.dart'];
        const childEnv = buildSafeCompilerEnv(
          {
            CODOCK_EVC_SRC: srcFile,
            CODOCK_EVC_OUT: outEvc,
            CODOCK_EVC_PKG: buildEvcPkgName(manifest.id),
            TMPDIR: tmpDir,
            TEMP: tmpDir,
            TMP: tmpDir,
          },
          true
        );
        await runCompilerProcessAsync({
          bin: compilerBin,
          args: flutterArgs,
          cwd: compilerDir,
          env: childEnv,
          timeoutMs: 120_000,
          signal: opts?.signal,
          combineStdout: true,
          maxErrorChars: 1200,
        });
      } else {
        const extEnv = buildSafeCompilerEnv({ TMPDIR: tmpDir, TEMP: tmpDir, TMP: tmpDir }, false);
        await runCompilerProcessAsync({
          bin: compilerBin,
          args: [srcFile, outEvc],
          env: extEnv,
          timeoutMs: 30_000,
          signal: opts?.signal,
          combineStdout: false,
        });
      }
      checkExportAbort(opts?.signal);
      // CDK-R68-04 (R68-CAND-02): single-pass lstatSync + O_RDONLY|O_NOFOLLOW + fstatSync(dev/ino/size) without redundant existsSync/statSync
      let outEvcLstat: fs.BigIntStats | null = null;
      try {
        const lstat = fs.lstatSync(outEvc, { bigint: true });
        if (!lstat.isSymbolicLink() && lstat.isFile()) {
          const realTmp = fs.realpathSync(tmpDir);
          const realOutEvc = fs.realpathSync(outEvc);
          const normTmp = process.platform === 'win32' ? realTmp.toLowerCase() : realTmp;
          const normOut = process.platform === 'win32' ? realOutEvc.toLowerCase() : realOutEvc;
          const tmpPrefix = normTmp.endsWith(path.sep) ? normTmp : normTmp + path.sep;
          if (normOut.startsWith(tmpPrefix)) {
            outEvcLstat = lstat;
          }
        }
      } catch {
        outEvcLstat = null;
      }
      const missingMsg = 'BDM 필수 파일(module.evc) 생성 실패: 컴파일러가 유효한 module.evc 파일을 출력하지 않았습니다.';
      const evcMissing = (message: string) => ({ ok: false as const, target: 'flutter-bdm' as const, errorCode: 'EVC_MISSING' as const, message });
      if (!outEvcLstat) return evcMissing(missingMsg);
      let fd: number;
      try { fd = fs.openSync(outEvc, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)); } catch (openErr) {
        const openCode = (openErr as NodeJS.ErrnoException)?.code;
        if (openCode === 'ENOENT' || openCode === 'ELOOP' || openCode === 'ENOTDIR') return evcMissing(missingMsg);
        throw openErr;
      }
      try {
        const evcStat = fs.fstatSync(fd, { bigint: true });
        if (!evcStat.isFile() || evcStat.dev !== outEvcLstat.dev || (outEvcLstat.ino !== 0n && (evcStat.ino !== outEvcLstat.ino || evcStat.dev !== outEvcLstat.dev)) || evcStat.size !== outEvcLstat.size) {
          return evcMissing('BDM 필수 파일(module.evc)이 일반 파일이 아닙니다.');
        }
        assertWithinBundleSizeLimit(Number(evcStat.size), opts?.maxBundleBytes);
        evcBytes = fs.readFileSync(fd);
        assertWithinBundleSizeLimit(evcBytes.length, opts?.maxBundleBytes);
      } finally {
        fs.closeSync(fd);
      }
      if (evcBytes.length === 0) {
        return {
          ok: false,
          target: 'flutter-bdm',
          errorCode: 'EVC_MISSING',
          message: 'BDM 필수 파일(module.evc) 생성 실패: 컴파일된 module.evc 파일이 비어 있습니다.',
        };
      }
    } catch (err) {
      const errCode = (err as NodeJS.ErrnoException)?.code;
      if (errCode === 'EXPORT_ABORTED' || errCode === 'BUNDLE_TOO_LARGE') {
        throw err;
      }
      const rawMessage = err instanceof Error ? err.message : String(err);
      const lowSpaceHint =
        errCode === 'ENOSPC' || isEvcLowSpaceFailure(rawMessage)
          ? `\n임시 폴더(${tempBaseDir})의 여유 공간이 부족해 EVC 컴파일이 실패했을 가능성이 큽니다. TMPDIR 또는 CODOCK_EVC_TMPDIR 환경변수를 여유 공간이 있는 폴더로 지정한 뒤 다시 시도해 주세요.`
          : '';
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'EVC_COMPILE_FAILED',
        message: `BDM 컴파일 실패 (module.evc): ${rawMessage}${lowSpaceHint}`,
      };
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors (e.g. Windows EBUSY/EPERM after timeout) so compile/abort errors are preserved.
      }
    }

    checkExportAbort(opts?.signal);

    const zip = new JSZip();
    zip.file('manifest.json', serializeBdmManifest(manifest));
    zip.file('module.evc', evcBytes);
    zip.file('lib/main.dart', dartSource);
    zip.file('ui_ir.json', project.uiJson);
    const warnings: string[] = [];
    const rawWidgetJson = project.widgetUiJson?.trim() ?? '';
    const widgetJsonValid = isValidCraftUiJson(rawWidgetJson);
    if (project.meta.widgetEnabled && widgetJsonValid) {
      zip.file('widget_ir.json', project.widgetUiJson!);
    } else if (project.meta.widgetEnabled && rawWidgetJson && !widgetJsonValid) {
      warnings.push('widgetUiJson이 손상되었거나 ROOT 노드가 없어 widget_ir.json을 제외했습니다.');
    }
    const dupCompIds = findDuplicateCompIds(project.uiJson);
    if (dupCompIds.length > 0) {
      warnings.push(`uiJson에 중복된 compId(${dupCompIds.join(', ')})가 있습니다.`);
    }
    if (Array.isArray(project.assets) && project.assets.length > 0) {
      const previewNames = project.assets
        .slice(0, 5)
        .map((a) => String(a?.name || a?.id || 'unnamed').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40));
      const suffix = project.assets.length > 5 ? ` 외 ${project.assets.length - 5}개` : '';
      const nameHint = previewNames.length > 0 ? ` [${previewNames.join(', ')}${suffix}]` : '';
      warnings.push(
        `.flutter.BDM은 현재 인라인 바이너리 에셋(${project.assets.length}개)을 번들하지 않습니다.${nameHint} 외부 HTTPS URL을 사용해 주세요.`
      );
    }
    if (emptyCheck.empty && emptyCheck.reason) {
      warnings.push(emptyCheck.reason);
    }

    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    assertWithinBundleSizeLimit(buf.length, opts?.maxBundleBytes);
    checkExportAbort(opts?.signal);

    try {
      if (fs.lstatSync(outDir).isSymbolicLink()) {
        const symErr = new Error(`심볼릭 링크 출력 경로는 허용되지 않습니다: ${outDir}`) as NodeJS.ErrnoException;
        symErr.code = 'UNSAFE_PATH';
        throw symErr;
      }
    } catch (lstatErr) {
      if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw lstatErr;
      }
    }
    fs.mkdirSync(outDir, { recursive: true });
    const { filePath, renamed } = resolveCollisionSafePath(outDir, manifest.id, '.flutter.BDM', {
      avoidCollision: opts?.avoidCollision,
    });
    writeBufferAtomic(filePath, buf, opts?.signal);

    const outputBaseName = path.basename(filePath);
    if (renamed) {
      warnings.push(`기존 파일과 이름이 충돌하여 '${outputBaseName}'(으)로 저장했습니다.`);
    }

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    return {
      ok: true,
      target: 'flutter-bdm',
      outputPath: filePath,
      sha256,
      bytes: buf.length,
      message: `${outputBaseName} 생성 완료 (${(buf.length / 1024).toFixed(1)} KB)`,
      warnings,
    };
  } catch (err) {
    const info = classifyExportFsError(err);
    return {
      ok: false,
      target: 'flutter-bdm',
      canceled: info.canceled,
      errorCode: info.code,
      message: info.message,
    };
  }
}
