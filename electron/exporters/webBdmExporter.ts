import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import JSZip from 'jszip';
import {
  buildBdmManifest,
  getMissingRequiredBdmMeta,
  getWebExportCompatibility,
  serializeBdmManifest,
  validateBdmManifest,
  validateForStorePr,
} from '../../sdk/bdm-manifest';
import {
  buildWebBdmIndexHtml,
  buildWebBdmWidgetHtml,
  buildWebBundleFiles,
} from './irTranspiler';
import { getAssetUsageSummary, type CodockAsset } from '../../sdk/asset-utils';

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
  assets?: CodockAsset[];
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
  outDir: string,
  opts?: { storePrFolder?: boolean }
): Promise<ExporterResult> {
  const missingFields = getMissingRequiredBdmMeta(project.meta);
  if (missingFields.length > 0) {
    return {
      ok: false,
      target: 'web-bdm',
      message: `BDM 필수 메타데이터 누락: ${missingFields.join(', ')}`,
    };
  }

  const hasCustomWidget = Boolean(project.meta.widgetEnabled && project.widgetUiJson?.trim());
  const manifest = buildBdmManifest(project, { kind: 'web', hasCustomWidget });

  const errors = validateBdmManifest(manifest);
  if (errors.length > 0) {
    return { ok: false, target: 'web-bdm', message: `매니페스트 오류: ${errors.join(' / ')}` };
  }

  const webCompat = getWebExportCompatibility(project.tsCode, manifest.permissions);
  if (!webCompat.compatible) {
    return {
      ok: false,
      target: 'web-bdm',
      message:
        webCompat.reason ??
        'Electron 데스크톱 전용 기능 또는 금지 권한이 포함되어 웹(.web.BDM)으로 변환할 수 없습니다.',
    };
  }

  const storeCheck = validateForStorePr(manifest);

  const { html, css, js } = buildWebBundleFiles({
    id: project.meta.id,
    name: project.meta.name,
    projectKind:
      (project.meta as { projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web' }).projectKind ??
      'bodock-web',
    uiJson: project.uiJson,
    tsCode: project.tsCode,
    assets: project.assets,
  });

  const finalCss = project.customCss?.trim() ? project.customCss : css;
  const finalHtml = buildWebBdmIndexHtml({
    name: manifest.name,
    bundleHtml: html,
    finalCss,
    js,
    customHtml: project.customHtml,
    customCss: project.customCss,
    assets: project.assets,
  });
  const assetSummary = getAssetUsageSummary(project.assets);

  const zip = new JSZip();
  zip.file('manifest.json', serializeBdmManifest(manifest));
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
      assets: project.assets,
    });
    const widgetHtml = buildWebBdmWidgetHtml({
      moduleId: manifest.id,
      widgetBundleHtml: widgetBundle.html,
      widgetCss: widgetBundle.css,
      mainJs: js,
      assets: project.assets,
    });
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
      ...assetSummary.warnings,
      ...(project.meta.widgetEnabled && !hasCustomWidget ? ['widgetUiJson이 비어 있어 widget.html 대신 index.html이 홈 위젯으로 표시됩니다.'] : []),
    ],
  };
}
