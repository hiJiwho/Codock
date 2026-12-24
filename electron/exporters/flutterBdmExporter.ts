import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFileSync, spawnSync } from 'child_process';
import JSZip from 'jszip';
import {
  buildBdmManifest,
  checkEmptyProject,
  formatMissingBdmMetaKo,
  getMissingRequiredBdmMeta,
  serializeBdmManifest,
  validateBdmManifest,
} from '../../sdk/bdm-manifest';
import {
  canExportTarget,
  FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
  type ConversionProjectKind,
} from '../../sdk/conversion-rules';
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

export type EvcCompilerStatusKind = 'ready' | 'unset' | 'not-found' | 'not-file';

export interface EvcCompilerStatus {
  configured: boolean;
  status: EvcCompilerStatusKind;
  path?: string;
  reason?: string;
}

export interface EvcCompilerFsDeps {
  existsSync?: (targetPath: string) => boolean;
  statSync?: (targetPath: string) => { isFile(): boolean };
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
  if (!trimmed) {
    return {
      configured: false,
      status: 'unset',
      reason: FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON,
    };
  }

  const existsFn = deps?.existsSync ?? fs.existsSync;
  const statFn = deps?.statSync ?? fs.statSync;

  let exists = false;
  try {
    exists = Boolean(existsFn(trimmed));
  } catch {
    exists = false;
  }
  if (!exists) {
    return {
      configured: false,
      status: 'not-found',
      path: trimmed,
      reason: `CODOCK_EVC_COMPILER 경로를 찾을 수 없습니다: ${trimmed} — ${FLUTTER_BDM_COMPILER_UNAVAILABLE_REASON}`,
    };
  }

  let isFile = false;
  try {
    isFile = Boolean(statFn(trimmed)?.isFile());
  } catch {
    isFile = false;
  }
  if (!isFile) {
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
    path: trimmed,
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
    const conversionCheck = canExportTarget(projectKind, 'flutter-bdm');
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

    const dartSource = buildFlutterDartSource({
      id: project.meta.id.trim(),
      name: project.meta.name.trim(),
      uiJson: project.uiJson,
      widgetUiJson: project.meta.widgetEnabled ? project.widgetUiJson : undefined,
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

    const compilerStatus = resolveEvcCompilerStatus(process.env.CODOCK_EVC_COMPILER);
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

    let evcBytes: Buffer;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-evc-'));
    try {
      const srcFile = path.join(tmpDir, 'main.dart');
      const outEvc = path.join(tmpDir, 'module.evc');
      fs.writeFileSync(srcFile, dartSource, 'utf8');
      checkExportAbort(opts?.signal);
      if (process.platform === 'win32' && /\.(?:cmd|bat)$/i.test(compilerBin)) {
        const quoteCmd = (v: string) => {
          if (/[\r\n\0]/.test(v)) throw new Error('Invalid control character in Windows compiler argument');
          return `"${v.replace(/"/g, '""')}"`;
        };
        const cmdLine = `"${quoteCmd(compilerBin)} ${quoteCmd(srcFile)} ${quoteCmd(outEvc)}"`;
        const res = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdLine], {
          stdio: 'pipe',
          timeout: 30_000,
          windowsHide: true,
          windowsVerbatimArguments: true,
        });
        if (res.error) throw res.error;
        if (res.status !== 0) {
          const stderr = res.stderr ? res.stderr.toString('utf8').trim() : '';
          throw new Error(stderr || `Command failed with exit code ${String(res.status)}`);
        }
      } else {
        execFileSync(compilerBin, [srcFile, outEvc], { stdio: 'pipe', timeout: 30_000 });
      }
      if (!fs.existsSync(outEvc)) {
        return {
          ok: false,
          target: 'flutter-bdm',
          errorCode: 'EVC_MISSING',
          message: 'BDM 필수 파일(module.evc) 생성 실패: 컴파일러가 module.evc를 출력하지 않았습니다.',
        };
      }
      evcBytes = fs.readFileSync(outEvc);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'EXPORT_ABORTED') {
        throw err;
      }
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'EVC_COMPILE_FAILED',
        message: `BDM 컴파일 실패 (module.evc): ${err instanceof Error ? err.message : String(err)}`,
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
      warnings.push(`.flutter.BDM은 현재 인라인 바이너리 에셋(${project.assets.length}개)을 번들하지 않습니다.`);
    }
    if (emptyCheck.empty && emptyCheck.reason) {
      warnings.push(emptyCheck.reason);
    }

    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    assertWithinBundleSizeLimit(buf.length, opts?.maxBundleBytes);
    checkExportAbort(opts?.signal);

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
