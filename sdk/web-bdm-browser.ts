import JSZip from 'jszip';
import {
  BodockModuleManifest,
  buildBdmManifest,
  getMissingRequiredBdmMeta,
  getWebExportCompatibility,
  serializeBdmManifest,
  validateBdmManifest,
  validateForStorePr,
} from './bdm-manifest';
import { canExportTarget } from './conversion-rules';
import {
  buildWebBdmIndexHtml,
  buildWebBdmWidgetHtml,
  findDuplicateCompIds,
  isValidCraftUiJson,
} from './ir-core';
import { getAssetUsageSummary, inlineAssetDataUris, type CodockAsset } from './asset-utils';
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
  assets?: CodockAsset[];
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

export type BrowserStorePrBundleResult =
  | {
      ok: true;
      zip: JSZip;
      manifest: BodockModuleManifest;
      manifestJson: string;
      bundleDir: string;
      filename: string;
      reviewPolicy: 'auto-merge' | 'needs-maintainer-review' | 'rejected';
      warnings: string[];
    }
  | {
      ok: false;
      message: string;
      errors?: string[];
    };

function sanitizeShellDoubleQuoted(value: string): string {
  return String(value ?? '').replace(/["`$\\\r\n]/g, '').trim();
}

export function buildStorePrCommand(
  meta: {
    id: string;
    version: string;
    projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web';
  },
  options?: { isFlutterTarget?: boolean }
): string {
  const isFlutter = options?.isFlutterTarget ?? meta.projectKind === 'bodock-flutter';
  const ext = isFlutter ? 'flutter.BDM' : 'web.BDM';
  const safeId = sanitizeShellDoubleQuoted(meta.id);
  const safeVersion = sanitizeShellDoubleQuoted(meta.version);
  return `gh pr create --repo hiJiwho/Bodock-store --title "feat(store): add ${safeId} (${safeVersion})" --body "Submitted via Codock Studio (${ext})"`;
}

export async function buildBrowserWebBdmPackage(
  project: WebBdmPackageProjectInput
): Promise<BrowserWebBdmPackageResult> {
  const targetCheck = canExportTarget(project.meta.projectKind, 'web-bdm');
  if (!targetCheck.allowed) {
    return {
      ok: false,
      message: targetCheck.reason ?? '현재 프로젝트 유형에서는 .web.BDM 패키지를 생성할 수 없습니다.',
    };
  }

  const missingFields = getMissingRequiredBdmMeta(project.meta);
  if (missingFields.length > 0) {
    return {
      ok: false,
      message: `BDM 필수 메타데이터 누락: ${missingFields.join(', ')}`,
    };
  }

  const rawWidgetJson = project.widgetUiJson?.trim() ?? '';
  const widgetJsonValid = isValidCraftUiJson(rawWidgetJson);
  const hasCustomWidget = Boolean(project.meta.widgetEnabled && widgetJsonValid);
  const uiJsonValid = !project.uiJson?.trim() || isValidCraftUiJson(project.uiJson);
  const dupUiCompIds = findDuplicateCompIds(project.uiJson);
  const dupWidgetCompIds = hasCustomWidget ? findDuplicateCompIds(rawWidgetJson) : [];
  const manifest = buildBdmManifest(project, { kind: 'web', hasCustomWidget });
  const errors = validateBdmManifest(manifest);
  if (errors.length > 0) {
    return {
      ok: false,
      message: `매니페스트 오류: ${errors.join(' / ')}`,
    };
  }

  const webCompat = getWebExportCompatibility(project.tsCode, manifest.permissions);
  if (!webCompat.compatible) {
    return {
      ok: false,
      message:
        webCompat.reason ??
        'Electron 데스크톱 전용 기능 또는 금지 권한이 포함되어 웹(.web.BDM)으로 변환할 수 없습니다.',
    };
  }

  const storeCheck = validateForStorePr(manifest);
  const { html, css, js } = await buildWebBundleFilesAsync({
    id: project.meta.id,
    name: project.meta.name,
    projectKind: project.meta.projectKind ?? 'bodock-web',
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
  const manifestJson = serializeBdmManifest(manifest);

  const inlinedCss = inlineAssetDataUris(finalCss, project.assets);
  const zip = new JSZip();
  zip.file('manifest.json', manifestJson);
  zip.file('index.html', finalHtml);
  zip.file('styles.css', inlinedCss);
  zip.file('app.js', js);

  if (hasCustomWidget && project.widgetUiJson) {
    const widgetBundle = await buildWebBundleFilesAsync({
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
    zip.file('widget.css', inlineAssetDataUris(widgetBundle.css, project.assets));
  }

  return {
    ok: true,
    zip,
    manifest,
    manifestJson,
    warnings: [
      `Store PR 심사 예상: ${storeCheck.reviewPolicy}`,
      ...storeCheck.warnings,
      ...assetSummary.warnings,
      ...(!uiJsonValid ? ['uiJson이 손상되었거나 ROOT 노드가 없어 빈 기본 페이지로 대체되었습니다.'] : []),
      ...(dupUiCompIds.length > 0 ? [`uiJson에 중복된 compId(${dupUiCompIds.join(', ')})가 있습니다.`] : []),
      ...(dupWidgetCompIds.length > 0 ? [`widgetUiJson에 중복된 compId(${dupWidgetCompIds.join(', ')})가 있습니다.`] : []),
      ...(project.meta.widgetEnabled && rawWidgetJson && !widgetJsonValid
        ? ['widgetUiJson이 손상되었거나 ROOT 노드가 없어 index.html이 홈 위젯으로 표시됩니다.']
        : project.meta.widgetEnabled && !hasCustomWidget
          ? ['widgetUiJson이 비어 있어 widget.html 대신 index.html이 홈 위젯으로 표시됩니다.']
          : []),
    ],
  };
}

export async function buildBrowserStorePrBundle(
  project: WebBdmPackageProjectInput
): Promise<BrowserStorePrBundleResult> {
  const targetCheck = canExportTarget(project.meta.projectKind, 'web-bdm');
  if (!targetCheck.allowed) {
    return {
      ok: false,
      message: targetCheck.reason ?? '현재 프로젝트 유형에서는 Web BDM Store PR 번들을 생성할 수 없습니다.',
    };
  }

  const preManifest = buildBdmManifest(project, {
    kind: 'web',
    hasCustomWidget: Boolean(project.meta.widgetEnabled && project.widgetUiJson?.trim()),
  });
  const preStoreCheck = validateForStorePr(preManifest);
  if (!preStoreCheck.valid) {
    return {
      ok: false,
      message: `Store PR 검증 실패: ${preStoreCheck.errors.join(' / ')}`,
      errors: preStoreCheck.errors,
    };
  }

  const pkg = await buildBrowserWebBdmPackage(project);
  if (!pkg.ok) {
    return {
      ok: false,
      message: pkg.message,
    };
  }

  const storeCheck = validateForStorePr(pkg.manifest);
  if (!storeCheck.valid) {
    return {
      ok: false,
      message: `Store PR 검증 실패: ${storeCheck.errors.join(' / ')}`,
      errors: storeCheck.errors,
    };
  }

  const bundleDir = `third/${pkg.manifest.id}`;
  const storeZip = new JSZip();
  for (const [name, entry] of Object.entries(pkg.zip.files)) {
    if (entry.dir) continue;
    const content = await entry.async('uint8array');
    storeZip.file(`${bundleDir}/${name}`, content);
  }

  return {
    ok: true,
    zip: storeZip,
    manifest: pkg.manifest,
    manifestJson: pkg.manifestJson,
    bundleDir,
    filename: `${pkg.manifest.id}-store-pr.zip`,
    reviewPolicy: storeCheck.reviewPolicy,
    warnings: pkg.warnings,
  };
}
