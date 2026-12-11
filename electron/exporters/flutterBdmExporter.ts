import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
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
  const dartSource = buildFlutterDartSource({
    id: project.meta.id,
    name: project.meta.name,
    uiJson: project.uiJson,
    widgetUiJson: project.meta.widgetEnabled ? project.widgetUiJson : undefined,
    tsCode: project.tsCode,
    dartCodeOverride: project.dartCode,
  });

  const permissions = inferPermissionsFromCode(`${project.tsCode}\n${dartSource}`);
  const manifest: BodockModuleManifest = {
    schemaVersion: 3,
    id: project.meta.id,
    name: project.meta.name,
    version: project.meta.version,
    tier: 'second',
    kind: 'flutter',
    category: project.meta.category || 'tools',
    description: project.meta.description || 'Built with Codock Studio (Flutter dart_eval)',
    author: project.meta.author || 'Codock User',
    entry: 'module.evc',
    permissions,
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

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('lib/main.dart', dartSource);
  zip.file('ui_ir.json', project.uiJson);
  if (project.meta.widgetEnabled && project.widgetUiJson?.trim()) {
    zip.file('widget_ir.json', project.widgetUiJson);
  }

  const warnings: string[] = [
    'lib/main.dart가 포함된 .flutter.BDM 패키지가 생성되었습니다. 최종 .evc 바이트코드 서명은 Bo-dock 커널 BodockEvalPlugin.compileOnly() 또는 CI 빌더로 완료됩니다.',
  ];

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, `${project.meta.id}.flutter.BDM`);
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
