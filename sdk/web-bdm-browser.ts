import JSZip from 'jszip';
import {
  BodockModuleManifest,
  buildBdmManifest,
  checkEmptyProject,
  formatMissingBdmMetaKo,
  formatReviewPolicyKo,
  getMissingRequiredBdmMeta,
  getWebExportCompatibility,
  isCodockSelfModule,
  serializeBdmManifest,
  validateBdmManifest,
  validateForStorePr,
} from './bdm-manifest';
import { canExportTarget } from './conversion-rules';
import { analyzeDualRuntimeCompliance } from './dual-runtime-guard';
import {
  buildWebBdmIndexHtml,
  buildWebBdmWidgetHtml,
  escapeHtml,
  findDuplicateCompIds,
  isValidCraftUiJson,
} from './ir-core';
import { getAssetUsageSummary, inlineAssetDataUris, type CodockAsset } from './asset-utils';
import { injectWebTitlebar } from './titlebar-spec';
import { buildWebBundleFilesAsync } from './ts-transpiler-browser';
import { extractMainOnlyProject, extractWidgetOnlyProject, type CodockProjectSurfaces } from './surfaces';

export const MAX_BROWSER_BUNDLE_BYTES = 50 * 1024 * 1024; // 50 MB

export interface BrowserExportOptions {
  signal?: AbortSignal;
  rejectEmpty?: boolean;
  maxBundleBytes?: number;
  enforceDualRuntime?: boolean;
}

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
    useNodeJs?: boolean;
    permissions?: string[];
    defaultSpanX?: number;
    defaultSpanY?: number;
  };
  uiJson: string;
  widgetUiJson?: string;
  surfaces?: CodockProjectSurfaces;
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
      canceled?: boolean;
      errorCode?: string;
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
      canceled?: boolean;
      errorCode?: string;
    };

function sanitizeShellDoubleQuoted(value: string): string {
  return String(value ?? '')
    .replace(/["'`$%!\\&|;^<>()\x00-\x1f\x7f\u0085\u2018-\u201f\u2028\u2029]/g, '')
    .trim();
}

function estimateUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

export function buildStorePrCommand(
  meta: {
    id: string;
    name?: string;
    version: string;
    projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web';
  },
  options?: { isFlutterTarget?: boolean }
): string {
  if (isCodockSelfModule({ id: meta.id, name: meta.name })) {
    throw new Error('Bo-dock 스토어에는 Codock 자체 모듈 PR 명령을 생성할 수 없습니다. Bo-dock과 Codock은 분리 운영됩니다.');
  }
  const isFlutter = options?.isFlutterTarget ?? meta.projectKind === 'bodock-flutter';
  const ext = isFlutter ? 'flutter.BDM' : 'web.BDM';
  const safeId = sanitizeShellDoubleQuoted(meta.id);
  const safeVersion = sanitizeShellDoubleQuoted(meta.version);
  return `gh pr create --repo hiJiwho/Bodock-store --title "feat(store): add ${safeId} (${safeVersion})" --body "Submitted via Codock Studio (${ext})"`;
}

export async function buildBrowserWebBdmPackage(
  project: WebBdmPackageProjectInput,
  options?: BrowserExportOptions
): Promise<BrowserWebBdmPackageResult> {
  if (options?.signal?.aborted) {
    return {
      ok: false,
      canceled: true,
      errorCode: 'EXPORT_ABORTED',
      message: '내보내기가 취소되었습니다.',
    };
  }

  const targetCheck = canExportTarget(project.meta.projectKind, 'web-bdm', { useNodeJs: Boolean((project.meta as { useNodeJs?: boolean }).useNodeJs) });
  if (!targetCheck.allowed) {
    return {
      ok: false,
      errorCode: 'UNSUPPORTED_TARGET',
      message: targetCheck.reason ?? '현재 프로젝트 유형에서는 .web.BDM 패키지를 생성할 수 없습니다.',
    };
  }

  const missingFields = getMissingRequiredBdmMeta(project.meta);
  if (missingFields.length > 0) {
    return {
      ok: false,
      errorCode: 'MISSING_META',
      message: formatMissingBdmMetaKo(missingFields),
    };
  }

  const emptyCheck = checkEmptyProject(project);
  if (emptyCheck.empty && options?.rejectEmpty) {
    return {
      ok: false,
      errorCode: 'EMPTY_PROJECT',
      message: emptyCheck.reason ?? '빈 프로젝트는 내보낼 수 없습니다.',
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
      errorCode: 'INVALID_MANIFEST',
      message: `매니페스트 오류: ${errors.join(' / ')}`,
    };
  }

  const webCompat = getWebExportCompatibility(project.tsCode, manifest.permissions);
  if (!webCompat.compatible) {
    return {
      ok: false,
      errorCode: 'WEB_INCOMPATIBLE',
      message:
        webCompat.reason ??
        'Electron 데스크톱 전용 기능 또는 금지 권한이 포함되어 웹(.web.BDM)으로 변환할 수 없습니다.',
    };
  }

  if (options?.enforceDualRuntime !== false) {
    const dualReport = analyzeDualRuntimeCompliance(project.tsCode);
    if (!dualReport.compliant) {
      return {
        ok: false,
        errorCode: 'DUAL_RUNTIME_REQUIRED',
        message: dualReport.summaryKo,
      };
    }
  }

  const storeCheck = validateForStorePr(manifest);
  let html: string;
  let css: string;
  let js: string;
  const hasSurfaces = Boolean(project.surfaces);
  const mainProj = hasSurfaces ? extractMainOnlyProject(project) : project;
  try {
    const built = await buildWebBundleFilesAsync({
      id: project.meta.id,
      name: project.meta.name,
      projectKind: project.meta.projectKind ?? 'bodock-web',
      uiJson: mainProj.uiJson,
      tsCode: mainProj.tsCode,
      assets: project.assets,
      screens: hasSurfaces ? mainProj.surfaces?.screens : undefined,
    });
    html = built.html;
    css = built.css;
    js = built.js;
  } catch (err) {
    return {
      ok: false,
      errorCode: 'BUILD_BUNDLE_FAILED',
      message: `웹 번들 빌드 실패: ${err instanceof Error ? err.message : String(err)}`,
    };
  }


  if (options?.signal?.aborted) {
    return {
      ok: false,
      canceled: true,
      errorCode: 'EXPORT_ABORTED',
      message: '내보내기가 취소되었습니다.',
    };
  }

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

  const maxBytes =
    typeof options?.maxBundleBytes === 'number' &&
    Number.isFinite(options.maxBundleBytes) &&
    options.maxBundleBytes > 0
      ? options.maxBundleBytes
      : MAX_BROWSER_BUNDLE_BYTES;
  let totalRawBytes =
    estimateUtf8Bytes(manifestJson) +
    estimateUtf8Bytes(finalHtml) +
    estimateUtf8Bytes(inlinedCss) +
    estimateUtf8Bytes(js);

  const zip = new JSZip();
  zip.file('manifest.json', manifestJson);
  zip.file('index.html', finalHtml);
  zip.file('styles.css', inlinedCss);
  zip.file('app.js', js);

  if (hasCustomWidget && project.widgetUiJson) {
    if (options?.signal?.aborted) {
      return {
        ok: false,
        canceled: true,
        errorCode: 'EXPORT_ABORTED',
        message: '내보내기가 취소되었습니다.',
      };
    }
    const widgetProj = hasSurfaces ? extractWidgetOnlyProject(project) : null;
    let widgetBundle: Awaited<ReturnType<typeof buildWebBundleFilesAsync>>;
    try {
      widgetBundle = await buildWebBundleFilesAsync({
        id: `${manifest.id}-widget`,
        name: `${manifest.name} Widget`,
        projectKind: 'bodock-web',
        uiJson: widgetProj ? widgetProj.uiJson : project.widgetUiJson,
        tsCode: widgetProj ? widgetProj.tsCode : project.tsCode,
        assets: project.assets,
      });
    } catch (err) {
      return {
        ok: false,
        errorCode: 'BUILD_BUNDLE_FAILED',
        message: `위젯 웹 번들 빌드 실패: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (options?.signal?.aborted) {
      return {
        ok: false,
        canceled: true,
        errorCode: 'EXPORT_ABORTED',
        message: '내보내기가 취소되었습니다.',
      };
    }
    const widgetJs = widgetProj ? widgetBundle.js : js;
    const widgetHtml = buildWebBdmWidgetHtml({
      moduleId: manifest.id,
      widgetBundleHtml: widgetBundle.html,
      widgetCss: widgetBundle.css,
      mainJs: widgetJs,
      assets: project.assets,
    });
    const widgetCssInlined = inlineAssetDataUris(widgetBundle.css, project.assets);
    totalRawBytes += estimateUtf8Bytes(widgetHtml) + estimateUtf8Bytes(widgetCssInlined);
    zip.file('widget.html', widgetHtml);
    if (widgetProj) {
      zip.file('widget.js', widgetJs);
    }
    zip.file('widget.css', widgetCssInlined);
  }

  if (totalRawBytes > maxBytes) {
    const actualMb = (totalRawBytes / (1024 * 1024)).toFixed(1);
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
    return {
      ok: false,
      errorCode: 'BUNDLE_TOO_LARGE',
      message: `내보내기 번들 크기(${actualMb} MB)가 최대 허용 용량(${maxMb} MB)을 초과했습니다. 대용량 이미지/에셋을 줄인 뒤 다시 시도해 주세요.`,
    };
  }

  return {
    ok: true,
    zip,
    manifest,
    manifestJson,
    warnings: [
      `Store PR 심사 예상: ${formatReviewPolicyKo(storeCheck.reviewPolicy)}`,
      ...storeCheck.warnings,
      ...assetSummary.warnings,
      ...(emptyCheck.empty && emptyCheck.reason ? [emptyCheck.reason] : []),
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
  project: WebBdmPackageProjectInput,
  options?: BrowserExportOptions
): Promise<BrowserStorePrBundleResult> {
  if (options?.signal?.aborted) {
    return {
      ok: false,
      canceled: true,
      errorCode: 'EXPORT_ABORTED',
      message: '내보내기가 취소되었습니다.',
    };
  }

  const targetCheck = canExportTarget(project.meta.projectKind, 'web-bdm', { useNodeJs: Boolean((project.meta as { useNodeJs?: boolean }).useNodeJs) });
  if (!targetCheck.allowed) {
    return {
      ok: false,
      errorCode: 'UNSUPPORTED_TARGET',
      message: targetCheck.reason ?? '현재 프로젝트 유형에서는 Web BDM Store PR 번들을 생성할 수 없습니다.',
    };
  }

  const preManifest = buildBdmManifest(project, {
    kind: 'web',
    hasCustomWidget: Boolean(project.meta.widgetEnabled && isValidCraftUiJson(project.widgetUiJson?.trim() ?? '')),
  });
  const preStoreCheck = validateForStorePr(preManifest);
  if (!preStoreCheck.valid) {
    return {
      ok: false,
      errorCode: 'STORE_PR_VALIDATION_FAILED',
      message: `Store PR 검증 실패: ${preStoreCheck.errors.join(' / ')}`,
      errors: preStoreCheck.errors,
    };
  }

  const pkg = await buildBrowserWebBdmPackage(project, options);
  if (!pkg.ok) {
    return {
      ok: false,
      canceled: pkg.canceled,
      errorCode: pkg.errorCode,
      message: pkg.message,
    };
  }

  const storeCheck = validateForStorePr(pkg.manifest);
  if (!storeCheck.valid) {
    return {
      ok: false,
      errorCode: 'STORE_PR_VALIDATION_FAILED',
      message: `Store PR 검증 실패: ${storeCheck.errors.join(' / ')}`,
      errors: storeCheck.errors,
    };
  }

  const bundleDir = `third/${pkg.manifest.id}`;
  const storeZip = new JSZip();
  for (const [name, entry] of Object.entries(pkg.zip.files)) {
    if (options?.signal?.aborted) {
      return {
        ok: false,
        canceled: true,
        errorCode: 'EXPORT_ABORTED',
        message: '내보내기가 취소되었습니다.',
      };
    }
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

export interface WebDeployBundleFiles {
  'index.html': string;
  'app.js': string;
  'styles.css': string;
  'wrangler.toml': string;
}

export interface WebDeployBundleOptions {
  enforceDualRuntime?: boolean;
}

export interface WebDeployBundleResult {
  files: WebDeployBundleFiles;
  warnings: string[];
}

/**
 * Builds the separated HTML/JS/CSS web deployment bundle files (`index.html`, `app.js`,
 * `styles.css`, `wrangler.toml`). Always emits `styles.css` (falling back to `bundle.css`
 * = CODOCK_BASE_CSS when `customCss` is empty) and wraps fragment `customHtml` in a full
 * HTML document linking `./styles.css` and `./app.js` before injecting the titlebar and
 * inlining `asset:` data URIs.
 *
 * Enforces dual-runtime (BDM + Standalone) compliance by default unless
 * `options.enforceDualRuntime === false`.
 */
/**
 * Sanitizes a project ID for Cloudflare Workers `wrangler.toml` `name`:
 * lowercase ASCII letters/digits/hyphens only, no leading/trailing hyphen, <= 63 chars.
 */
export function sanitizeWranglerWorkerName(rawId: string): string {
  const normalized = String(rawId ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/g, '');
  return normalized || 'codock-app';
}

export async function buildWebDeployBundleFiles(
  project: WebBdmPackageProjectInput,
  options?: WebDeployBundleOptions
): Promise<WebDeployBundleResult> {
  const targetCheck = canExportTarget(project.meta.projectKind, 'web-deploy', { useNodeJs: Boolean((project.meta as { useNodeJs?: boolean }).useNodeJs) });
  if (!targetCheck.allowed) {
    const err = new Error(
      targetCheck.reason ?? '현재 프로젝트 유형에서는 웹 배포 번들을 생성할 수 없습니다.'
    ) as Error & { errorCode?: string };
    err.errorCode = 'UNSUPPORTED_TARGET';
    throw err;
  }

  const manifest = buildBdmManifest(project, { kind: 'web' });
  const webCompat = getWebExportCompatibility(project.tsCode, manifest.permissions);
  if (!webCompat.compatible) {
    const err = new Error(
      webCompat.reason ?? 'Electron 데스크톱 전용 기능으로 인해 웹 배포 번들을 생성할 수 없습니다.'
    ) as Error & { errorCode?: string };
    err.errorCode = 'WEB_INCOMPATIBLE';
    throw err;
  }

  if (options?.enforceDualRuntime !== false) {
    const dualReport = analyzeDualRuntimeCompliance(project.tsCode);
    if (!dualReport.compliant) {
      const err = new Error(dualReport.summaryKo) as Error & { errorCode?: string };
      err.errorCode = 'DUAL_RUNTIME_REQUIRED';
      throw err;
    }
  }

  const bundle = await buildWebBundleFilesAsync({
    id: project.meta.id,
    name: project.meta.name,
    projectKind: project.meta.projectKind ?? 'bodock-web',
    uiJson: project.uiJson,
    tsCode: project.tsCode,
    assets: project.assets,
  });

  const rawCustomHtml = project.customHtml?.trim();
  const rawDeployHtml = rawCustomHtml
    ? injectWebTitlebar(
        /^\s*(?:<!doctype\s+html|<html\b)/i.test(rawCustomHtml)
          ? rawCustomHtml
          : `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>${escapeHtml(project.meta.name)}</title><link rel="stylesheet" href="./styles.css" /></head><body>${rawCustomHtml}<script src="./app.js"></script></body></html>`,
        project.meta.name,
        { isPreview: false }
      )
    : bundle.html;

  const finalHtml = inlineAssetDataUris(rawDeployHtml, project.assets);
  const finalCss = inlineAssetDataUris(
    project.customCss?.trim() ? project.customCss : bundle.css,
    project.assets
  );
  if (!project.meta.id?.trim() || /[\u0000-\u001f\u007f]/.test(project.meta.id)) {
    const err = new Error('유효하지 않은 프로젝트 ID입니다 (제어 문자 또는 빈 ID 불가).') as Error & { errorCode?: string };
    err.errorCode = 'INVALID_MANIFEST';
    throw err;
  }
  const wranglerToml =
    `name = ${JSON.stringify(sanitizeWranglerWorkerName(project.meta.id))}\n` +
    `compatibility_date = "2026-01-01"\n\n` +
    `[assets]\n` +
    `directory = "."\n` +
    `not_found_handling = "single-page-application"\n`;

  const assetSummary = getAssetUsageSummary(project.assets);
  return {
    files: {
      'index.html': finalHtml,
      'app.js': bundle.js,
      'styles.css': finalCss,
      'wrangler.toml': wranglerToml,
    },
    warnings: assetSummary.warnings,
  };
}
