import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import JSZip from 'jszip';
import {
  buildBdmManifest,
  checkEmptyProject,
  formatMissingBdmMetaKo,
  getMissingRequiredBdmMeta,
  serializeBdmManifest,
  validateBdmManifest,
} from '../../sdk/bdm-manifest';
import { canExportTarget, type ConversionProjectKind } from '../../sdk/conversion-rules';
import { findDuplicateCompIds, isValidCraftUiJson } from '../../sdk/ir-core';
import { buildFlutterDartSource } from './irTranspiler';
import type { ExportCommonOptions, ExporterProjectInput, ExporterResult } from './webBdmExporter';
import {
  assertWithinBundleSizeLimit,
  checkExportAbort,
  classifyExportFsError,
  resolveCollisionSafePath,
  writeBufferAtomic,
} from './exportSafety';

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

    const compilerBin = process.env.CODOCK_EVC_COMPILER?.trim();
    if (!compilerBin) {
      return {
        ok: false,
        target: 'flutter-bdm',
        errorCode: 'COMPILER_NOT_CONFIGURED',
        message:
          '.flutter.BDM 내보내기 준비 중(컴파일러 미설정): BDM 필수 파일(module.evc) 생성에 필요한 CODOCK_EVC_COMPILER 환경변수가 설정되지 않았습니다. Flutter 독립 앱(*-flutter-app.zip) 또는 .web.BDM을 이용해 주세요.',
      };
    }

    checkExportAbort(opts?.signal);

    let evcBytes: Buffer;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-evc-'));
    try {
      const srcFile = path.join(tmpDir, 'main.dart');
      const outEvc = path.join(tmpDir, 'module.evc');
      fs.writeFileSync(srcFile, dartSource, 'utf8');
      checkExportAbort(opts?.signal);
      execFileSync(compilerBin, [srcFile, outEvc], { stdio: 'pipe', timeout: 30_000 });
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
      fs.rmSync(tmpDir, { recursive: true, force: true });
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
