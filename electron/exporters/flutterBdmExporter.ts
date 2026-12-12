import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import JSZip from 'jszip';
import {
  BodockModuleManifest,
  inferPermissionsFromCode,
  validateBdmManifest,
} from '../../sdk/bdm-manifest';
import { buildFlutterDartSource } from './irTranspiler';
import type { ExporterProjectInput, ExporterResult } from './webBdmExporter';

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
  outDir: string
): Promise<ExporterResult> {
  const missingFields: string[] = [];
  if (!project.meta.id?.trim()) missingFields.push('id');
  if (!project.meta.name?.trim()) missingFields.push('name');
  if (!project.meta.version?.trim()) missingFields.push('version');
  if (!project.meta.description?.trim()) missingFields.push('description');
  if (!project.meta.author?.trim()) missingFields.push('author');
  if (!project.meta.category?.trim()) missingFields.push('category');
  if (missingFields.length > 0) {
    return {
      ok: false,
      target: 'flutter-bdm',
      message: `BDM 필수 메타데이터 누락: ${missingFields.join(', ')}`,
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

  const permissions = inferPermissionsFromCode(`${project.tsCode}\n${dartSource}`);
  const manifest: BodockModuleManifest = {
    schemaVersion: 3,
    id: project.meta.id.trim(),
    name: project.meta.name.trim(),
    version: project.meta.version.trim(),
    tier: 'second',
    kind: 'flutter',
    format: 'flutter.BDM',
    category: project.meta.category.trim(),
    description: project.meta.description.trim(),
    author: project.meta.author.trim(),
    developer: { name: project.meta.author.trim() },
    entry: 'module.evc',
    permissions,
    modes: ['classroom', 'teacher', 'student'],
    minKernelVersion: '0.8.0.0',
    ...(project.meta.widgetEnabled
      ? {
          widget: {
            id: 'default',
            name: project.meta.name,
            enabled: true,
            entry: 'buildWidget',
            defaultSpanX: project.meta.defaultSpanX || 2,
            defaultSpanY: project.meta.defaultSpanY || 2,
            minSpanX: 1,
            minSpanY: 1,
            maxSpanX: 6,
            maxSpanY: 6,
            refreshSec: 300,
          },
        }
      : {}),
  };

  const errors = validateBdmManifest(manifest);
  if (errors.length > 0) {
    return { ok: false, target: 'flutter-bdm', message: `매니페스트 오류: ${errors.join(' / ')}` };
  }

  const compilerBin = process.env.CODOCK_EVC_COMPILER?.trim();
  if (!compilerBin) {
    return {
      ok: false,
      target: 'flutter-bdm',
      message:
        'BDM 필수 파일(module.evc) 누락: CODOCK_EVC_COMPILER 환경변수가 설정되지 않아 .flutter.BDM을 빌드할 수 없습니다.',
    };
  }

  let evcBytes: Buffer;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codock-evc-'));
  try {
    const srcFile = path.join(tmpDir, 'main.dart');
    const outEvc = path.join(tmpDir, 'module.evc');
    fs.writeFileSync(srcFile, dartSource, 'utf8');
    execFileSync(compilerBin, [srcFile, outEvc], { stdio: 'pipe', timeout: 30_000 });
    if (!fs.existsSync(outEvc)) {
      return {
        ok: false,
        target: 'flutter-bdm',
        message: 'BDM 필수 파일(module.evc) 생성 실패: 컴파일러가 module.evc를 출력하지 않았습니다.',
      };
    }
    evcBytes = fs.readFileSync(outEvc);
  } catch (err) {
    return {
      ok: false,
      target: 'flutter-bdm',
      message: `BDM 컴파일 실패 (module.evc): ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('module.evc', evcBytes);
  zip.file('lib/main.dart', dartSource);
  zip.file('ui_ir.json', project.uiJson);
  if (project.meta.widgetEnabled && project.widgetUiJson?.trim()) {
    zip.file('widget_ir.json', project.widgetUiJson);
  }

  const warnings: string[] = [];

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, `${manifest.id}.flutter.BDM`);
  fs.writeFileSync(filePath, buf);

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    ok: true,
    target: 'flutter-bdm',
    outputPath: filePath,
    sha256,
    bytes: buf.length,
    message: `${project.meta.id}.flutter.BDM 생성 완료 (${(buf.length / 1024).toFixed(1)} KB)`,
    warnings,
  };
}
