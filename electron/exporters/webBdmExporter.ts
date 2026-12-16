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

function escapeHtmlTitle(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function exportWebBdm(
  project: ExporterProjectInput,
  outDir: string,
  opts?: { storePrFolder?: boolean }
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
      target: 'web-bdm',
      message: `BDM 필수 메타데이터 누락: ${missingFields.join(', ')}`,
    };
  }

  const permissions = inferPermissionsFromCode(project.tsCode);
  const hasCustomWidget = Boolean(project.meta.widgetEnabled && project.widgetUiJson?.trim());
  const manifest: BodockModuleManifest = {
    schemaVersion: 3,
    id: project.meta.id.trim(),
    name: project.meta.name.trim(),
    version: project.meta.version.trim(),
    tier: 'third',
    kind: 'web',
    format: 'web.BDM',
    category: project.meta.category.trim(),
    description: project.meta.description.trim(),
    author: project.meta.author.trim(),
    developer: { name: project.meta.author.trim() },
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

  const trimmedCustomHtml = project.customHtml?.trim();
  const finalHtml = trimmedCustomHtml
    ? /^<!doctype\s+html|^<html[\s>]/i.test(trimmedCustomHtml)
      ? trimmedCustomHtml
      : `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeHtmlTitle(manifest.name)}</title><link rel="stylesheet" href="./styles.css" /></head><body>${trimmedCustomHtml}<script src="./app.js"></script></body></html>`
    : html;
  const finalCss = project.customCss?.trim() ? project.customCss : css;

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('index.html', finalHtml);
  zip.file('styles.css', finalCss);
  zip.file('app.js', js);

  if (hasCustomWidget && project.widgetUiJson) {
    const widgetBundle = buildWebBundleFiles({
      id: `${manifest.id}-widget`,
      name: `${manifest.name} Widget`,
      projectKind: 'bodock-web',
      uiJson: project.widgetUiJson,
      tsCode: project.tsCode,
    });
    const widgetModeScript = `<script>window.__BODOCK_WIDGET_MODE__=true;window.__BODOCK_MODULE_ID__=${JSON.stringify(
      manifest.id
    ).replace(/</g, '\\u003c')};</script>`;
    let widgetHtml = widgetBundle.html.replace('href="./styles.css"', 'href="./widget.css"');
    widgetHtml = /<head[^>]*>/i.test(widgetHtml)
      ? widgetHtml.replace(/<head[^>]*>/i, (m) => `${m}${widgetModeScript}`)
      : `${widgetModeScript}${widgetHtml}`;
    zip.file('widget.html', widgetHtml);
    zip.file('widget.css', widgetBundle.css);
  }

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.mkdirSync(outDir, { recursive: true });
  const filePath = path.join(outDir, `${manifest.id}.web.BDM`);
  fs.writeFileSync(filePath, buf);

  let storePrDir: string | undefined;
  if (opts?.storePrFolder) {
    storePrDir = path.join(outDir, 'store-pr', manifest.id);
    fs.mkdirSync(storePrDir, { recursive: true });
    for (const [name, entry] of Object.entries(zip.files)) {
      if (entry.dir) continue;
      const target = path.join(storePrDir, name);
      if (!target.startsWith(storePrDir + path.sep)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, await entry.async('nodebuffer'));
    }
  }

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    ok: true,
    target: 'web-bdm',
    outputPath: storePrDir ?? filePath,
    sha256,
    bytes: buf.length,
    message: `${project.meta.id}.web.BDM 패키지 생성 완료 (${(buf.length / 1024).toFixed(1)} KB)`,
    warnings: [
      `Store PR 심사 예상: ${storeCheck.reviewPolicy}`,
      ...storeCheck.warnings,
    ],
  };
}
