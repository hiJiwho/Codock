import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import JSZip from 'jszip';
import {
  BodockModuleManifest,
  inferPermissionsFromCode,
  validateBdmManifest,
  validateForStorePr,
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
  widgetUiJson?: string;
  customHtml?: string;
  customCss?: string;
  npmDependencies?: Record<string, string>;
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
  const hasCustomWidget = Boolean(project.meta.widgetEnabled && project.widgetUiJson?.trim());
  const manifest: BodockModuleManifest = {
    schemaVersion: 3,
    id: project.meta.id,
    name: project.meta.name,
    version: project.meta.version,
    tier: 'third',
    kind: 'web',
    format: 'web.BDM',
    category: project.meta.category || 'tools',
    description: project.meta.description || 'Built with Codock Studio',
    author: project.meta.author || 'Codock User',
    developer: { name: project.meta.author || 'Codock User' },
    entry: 'index.html',
    permissions,
    modes: ['classroom', 'teacher', 'student'],
    minKernelVersion: '0.8.0.0',
    ...(project.meta.widgetEnabled
      ? {
          widget: {
            id: 'default',
            name: project.meta.name,
            enabled: true,
            entry: hasCustomWidget ? 'widget.html' : 'index.html',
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

  const storeCheck = validateForStorePr(manifest);

  const { html, css, js } = buildWebBundleFiles({
    id: project.meta.id,
    name: project.meta.name,
    projectKind: (project.meta as { projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web' }).projectKind,
    uiJson: project.uiJson,
    tsCode: project.tsCode,
  });

  const finalHtml = project.customHtml?.trim()
    ? `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${project.meta.name}</title><link rel="stylesheet" href="./styles.css" /></head><body>${project.customHtml}<script src="./app.js"></script></body></html>`
    : html;
  const finalCss = project.customCss?.trim() ? project.customCss : css;

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('index.html', finalHtml);
  zip.file('styles.css', finalCss);
  zip.file('app.js', js);

  if (hasCustomWidget && project.widgetUiJson) {
    const widgetBundle = buildWebBundleFiles({
      id: `${project.meta.id}-widget`,
      name: `${project.meta.name} Widget`,
      projectKind: 'bodock-web',
      uiJson: project.widgetUiJson,
      tsCode: project.tsCode,
    });
    zip.file('widget.html', widgetBundle.html);
  }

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
    warnings: [
      `Store PR 심사 예상: ${storeCheck.reviewPolicy}`,
      ...storeCheck.warnings,
    ],
  };
}
