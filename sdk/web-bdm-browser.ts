import JSZip from 'jszip';
import {
  BodockModuleManifest,
  buildBdmManifest,
  getMissingRequiredBdmMeta,
  serializeBdmManifest,
  validateBdmManifest,
  validateForStorePr,
} from './bdm-manifest';
import { buildWebBundleFilesAsync } from './ts-transpiler-browser';

export interface WebBdmPackageProjectInput {
  meta: {
    id: string;
    name: string;
    version: string;
    author?: string;
    description?: string;
    category?: string;
    projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web';
    widgetEnabled?: boolean;
    defaultSpanX?: number;
    defaultSpanY?: number;
  };
  uiJson: string;
  widgetUiJson?: string;
  customHtml?: string;
  customCss?: string;
  tsCode: string;
  dartCode?: string;
}

export type BrowserWebBdmPackageResult =
  | {
      ok: true;
      zip: JSZip;
      manifest: BodockModuleManifest;
      manifestJson: string;
      warnings: string[];
    }
  | {
      ok: false;
      message: string;
    };

function escapeHtmlTitle(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function buildBrowserWebBdmPackage(
  project: WebBdmPackageProjectInput
): Promise<BrowserWebBdmPackageResult> {
  const missingFields = getMissingRequiredBdmMeta(project.meta);
  if (missingFields.length > 0) {
    return {
      ok: false,
      message: `BDM 필수 메타데이터 누락: ${missingFields.join(', ')}`,
    };
  }

  const hasCustomWidget = Boolean(project.meta.widgetEnabled && project.widgetUiJson?.trim());
  const manifest = buildBdmManifest(project, { kind: 'web', hasCustomWidget });
  const errors = validateBdmManifest(manifest);
  if (errors.length > 0) {
    return {
      ok: false,
      message: `매니페스트 오류: ${errors.join(' / ')}`,
    };
  }

  const storeCheck = validateForStorePr(manifest);
  const { html, css, js } = await buildWebBundleFilesAsync({
    id: project.meta.id,
    name: project.meta.name,
    projectKind: project.meta.projectKind ?? 'bodock-web',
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
  const manifestJson = serializeBdmManifest(manifest);

  const zip = new JSZip();
  zip.file('manifest.json', manifestJson);
  zip.file('index.html', finalHtml);
  zip.file('styles.css', finalCss);
  zip.file('app.js', js);

  if (hasCustomWidget && project.widgetUiJson) {
    const widgetBundle = await buildWebBundleFilesAsync({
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

  return {
    ok: true,
    zip,
    manifest,
    manifestJson,
    warnings: [
      `Store PR 심사 예상: ${storeCheck.reviewPolicy}`,
      ...storeCheck.warnings,
    ],
  };
}
