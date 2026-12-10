import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import JSZip from 'jszip';
import {
  BodockModuleManifest,
  inferPermissionsFromCode,
  validateBdmManifest,
} from '../../sdk/bdm-manifest';
import { buildWebBundleFiles } from './irTranspiler';

export interface ExporterProjectInput {
  meta: {
    id: string;
    name: string;
    version: string;
    author: string;
    description: string;
    category: string;
    widgetEnabled: boolean;
    defaultSpanX: number;
    defaultSpanY: number;
  };
  uiJson: string;
  tsCode: string;
  dartCode?: string;
}

export interface ExporterResult {
  ok: boolean;
  target: 'web-bdm' | 'flutter-bdm' | 'electron';
  outputPath?: string;
  sha256?: string;
  bytes?: number;
  message: string;
  warnings?: string[];
}

export async function exportWebBdm(
  project: ExporterProjectInput,
  outDir: string
): Promise<ExporterResult> {
  const permissions = inferPermissionsFromCode(project.tsCode);
  const manifest: BodockModuleManifest = {
    schemaVersion: 3,
    id: project.meta.id,
    name: project.meta.name,
    version: project.meta.version,
    tier: 'third',
    kind: 'web',
    category: project.meta.category || 'tools',
    description: project.meta.description || 'Built with Codock Studio',
    author: project.meta.author || 'Codock User',
    entry: 'index.html',
    permissions,
    minKernelVersion: '0.8.0.0',
    ...(project.meta.widgetEnabled
      ? {
          widget: {
            id: 'default',
            name: project.meta.name,
            enabled: true,
            entry: 'index.html',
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
    return { ok: false, target: 'web-bdm', message: `매니페스트 오류: ${errors.join(' / ')}` };
  }

  const { html, css, js } = buildWebBundleFiles({
    id: project.meta.id,
    name: project.meta.name,
    projectKind: (project.meta as { projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web' }).projectKind,
    uiJson: project.uiJson,
    tsCode: project.tsCode,
  });

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('index.html', html);
  zip.file('styles.css', css);
  zip.file('app.js', js);

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, `${project.meta.id}.web.BDM`);
  fs.writeFileSync(filePath, buf);

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    ok: true,
    target: 'web-bdm',
    outputPath: filePath,
    sha256,
    bytes: buf.length,
    message: `${project.meta.id}.web.BDM 패키지 생성 완료 (${(buf.length / 1024).toFixed(1)} KB)`,
  };
}
