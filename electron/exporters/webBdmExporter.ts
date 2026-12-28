import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import JSZip from 'jszip';
import {
  buildBdmManifest,
  checkEmptyProject,
  formatMissingBdmMetaKo,
  formatReviewPolicyKo,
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
import { getAssetUsageSummary, inlineAssetDataUris, type CodockAsset } from '../../sdk/asset-utils';
import { canExportTarget } from '../../sdk/conversion-rules';
import { analyzeDualRuntimeCompliance } from '../../sdk/dual-runtime-guard';
import { findDuplicateCompIds, isValidCraftUiJson } from '../../sdk/ir-core';
import { extractMainOnlyProject, extractWidgetOnlyProject, type CodockProjectSurfaces } from '../../sdk/surfaces';
import {
  assertWithinBundleSizeLimit,
  checkExportAbort,
  classifyExportFsError,
  isStrictChildPath,
  resolveCollisionSafePath,
  writeBufferAtomic,
} from './exportSafety';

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
    projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web';
    useNodeJs?: boolean;
  };
  uiJson: string;
  widgetUiJson?: string;
  surfaces?: CodockProjectSurfaces;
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
  canceled?: boolean;
  errorCode?: string;
}

export interface ExportCommonOptions {
  signal?: AbortSignal;
  avoidCollision?: boolean;
  rejectEmpty?: boolean;
  maxBundleBytes?: number;
  enforceDualRuntime?: boolean;
}

export async function exportWebBdm(
  project: ExporterProjectInput,
  outDir: string,
  opts?: ExportCommonOptions & { storePrFolder?: boolean }
): Promise<ExporterResult> {
  try {
    checkExportAbort(opts?.signal);

    const projectKind = project.meta.projectKind;
    const useNodeJs = Boolean(project.meta.useNodeJs);
    const targetCheck = canExportTarget(projectKind, 'web-bdm', { useNodeJs });
    if (!targetCheck.allowed) {
      return {
        ok: false,
        target: 'web-bdm',
        errorCode: 'UNSUPPORTED_TARGET',
        message: targetCheck.reason ?? '현재 프로젝트 유형에서는 .web.BDM 패키지를 생성할 수 없습니다.',
      };
    }

    const missingFields = getMissingRequiredBdmMeta(project.meta);
    if (missingFields.length > 0) {
      return {
        ok: false,
        target: 'web-bdm',
        errorCode: 'MISSING_META',
        message: formatMissingBdmMetaKo(missingFields),
      };
    }

    const emptyCheck = checkEmptyProject(project);
    if (emptyCheck.empty && opts?.rejectEmpty) {
      return {
        ok: false,
        target: 'web-bdm',
        errorCode: 'EMPTY_PROJECT',
        message: emptyCheck.reason ?? '빈 프로젝트는 내보낼 수 없습니다.',
      };
    }

    if (opts?.enforceDualRuntime !== false) {
      const dualReport = analyzeDualRuntimeCompliance(project.tsCode);
      if (!dualReport.compliant) {
        return {
          ok: false,
          target: 'web-bdm',
          errorCode: 'DUAL_RUNTIME_REQUIRED',
          message: dualReport.summaryKo,
        };
      }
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
        target: 'web-bdm',
        errorCode: 'INVALID_MANIFEST',
        message: `매니페스트 오류: ${errors.join(' / ')}`,
      };
    }

    const webCompat = getWebExportCompatibility(project.tsCode, manifest.permissions);
    if (!webCompat.compatible) {
      return {
        ok: false,
        target: 'web-bdm',
        errorCode: 'WEB_INCOMPATIBLE',
        message:
          webCompat.reason ??
          'Electron 데스크톱 전용 기능 또는 금지 권한이 포함되어 웹(.web.BDM)으로 변환할 수 없습니다.',
      };
    }

    const storeCheck = validateForStorePr(manifest);
    if (opts?.storePrFolder && !storeCheck.valid) {
      return {
        ok: false,
        target: 'web-bdm',
        errorCode: 'STORE_PR_VALIDATION_FAILED',
        message: `Store PR 검증 실패: ${storeCheck.errors.join(' / ')}`,
      };
    }

    checkExportAbort(opts?.signal);

    const hasSurfaces = Boolean(project.surfaces);
    const mainProj = hasSurfaces ? extractMainOnlyProject(project) : project;
    const { html, css, js } = buildWebBundleFiles({
      id: project.meta.id,
      name: project.meta.name,
      projectKind:
        (project.meta as { projectKind?: 'electron-app' | 'bodock-flutter' | 'bodock-web' }).projectKind ??
        'bodock-web',
      uiJson: mainProj.uiJson,
      tsCode: mainProj.tsCode,
      assets: project.assets,
      screens: hasSurfaces ? mainProj.surfaces?.screens : undefined,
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

    const inlinedCss = inlineAssetDataUris(finalCss, project.assets);
    const zip = new JSZip();
    zip.file('manifest.json', serializeBdmManifest(manifest));
    zip.file('index.html', finalHtml);
    zip.file('styles.css', inlinedCss);
    zip.file('app.js', js);

    if (hasCustomWidget && project.widgetUiJson) {
      const widgetProj = hasSurfaces ? extractWidgetOnlyProject(project) : null;
      const widgetBundle = buildWebBundleFiles({
        id: `${manifest.id}-widget`,
        name: `${manifest.name} Widget`,
        projectKind: 'bodock-web',
        uiJson: widgetProj ? widgetProj.uiJson : project.widgetUiJson,
        tsCode: widgetProj ? widgetProj.tsCode : project.tsCode,
        assets: project.assets,
      });
      const widgetJs = widgetProj ? widgetBundle.js : js;
      const widgetHtml = buildWebBdmWidgetHtml({
        moduleId: manifest.id,
        widgetBundleHtml: widgetBundle.html,
        widgetCss: widgetBundle.css,
        mainJs: widgetJs,
        assets: project.assets,
      });
      zip.file('widget.html', widgetHtml);
      zip.file('widget.css', inlineAssetDataUris(widgetBundle.css, project.assets));
      if (widgetProj) {
        zip.file('widget.js', widgetJs);
      }
    }

    checkExportAbort(opts?.signal);
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    assertWithinBundleSizeLimit(buf.length, opts?.maxBundleBytes);
    checkExportAbort(opts?.signal);

    const { filePath, renamed } = resolveCollisionSafePath(outDir, manifest.id, '.web.BDM', {
      avoidCollision: opts?.avoidCollision,
    });
    let storePrDir: string | undefined;
    if (opts?.storePrFolder) {
      const resolvedOut = path.resolve(outDir);
      const storePrRoot = path.resolve(resolvedOut, 'store-pr');
      storePrDir = path.resolve(storePrRoot, manifest.id);
      if (!isStrictChildPath(storePrRoot, storePrDir) || (process.platform !== 'win32' && !storePrDir.startsWith(storePrRoot + path.sep))) {
        const err = new Error(`안전하지 않은 출력 경로입니다: ${storePrDir}`) as NodeJS.ErrnoException;
        err.code = 'UNSAFE_PATH';
        throw err;
      }
      for (const pCheck of [storePrRoot, storePrDir]) {
        try {
          if (fs.lstatSync(pCheck).isSymbolicLink()) {
            const err = new Error(`심볼릭 링크 출력 경로는 허용되지 않습니다: ${pCheck}`) as NodeJS.ErrnoException;
            err.code = 'UNSAFE_PATH';
            throw err;
          }
        } catch (lstatErr) {
          if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            throw lstatErr;
          }
        }
      }
    }
    // CDK-R55-04: reject symlink outDir before creating or writing archive
    try {
      if (fs.lstatSync(outDir).isSymbolicLink()) {
        const err = new Error(`심볼릭 링크 출력 경로는 허용되지 않습니다: ${outDir}`) as NodeJS.ErrnoException;
        err.code = 'UNSAFE_PATH';
        throw err;
      }
    } catch (lstatErr) {
      if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw lstatErr;
      }
    }
    fs.mkdirSync(outDir, { recursive: true });
    let archiveExistedBefore = false;
    try {
      fs.lstatSync(filePath);
      archiveExistedBefore = true;
    } catch (lstatErr) {
      if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        throw lstatErr;
      }
    }
    writeBufferAtomic(filePath, buf, opts?.signal);

    if (opts?.storePrFolder && storePrDir) {
      const uniqueSuffix = `${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const stagingDir = `${storePrDir}.staging-${uniqueSuffix}`;
      const backupDir = `${storePrDir}.bak-${uniqueSuffix}`;
      let movedExistingToBackup = false;
      let createdStagingDir = false;
      try {
        fs.mkdirSync(path.dirname(stagingDir), { recursive: true });
        fs.mkdirSync(stagingDir);
        createdStagingDir = true;
        for (const [name, entry] of Object.entries(zip.files)) {
          checkExportAbort(opts?.signal);
          if (entry.dir) continue;
          const target = path.resolve(stagingDir, name);
          if (!isStrictChildPath(stagingDir, target)) {
            const unsafeErr = new Error(`안전하지 않은 ZIP 항목 경로입니다: ${name}`) as NodeJS.ErrnoException;
            unsafeErr.code = 'UNSAFE_PATH';
            throw unsafeErr;
          }
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, await entry.async('nodebuffer'), { flag: 'wx' });
        }
        checkExportAbort(opts?.signal);
        const storePrRootCheck = path.dirname(storePrDir);
        fs.mkdirSync(storePrRootCheck, { recursive: true });
        for (const pCheck of [storePrRootCheck, storePrDir]) {
          try {
            if (fs.lstatSync(pCheck).isSymbolicLink()) {
              const err = new Error(`심볼릭 링크 출력 경로는 허용되지 않습니다: ${pCheck}`) as NodeJS.ErrnoException;
              err.code = 'UNSAFE_PATH';
              throw err;
            }
          } catch (lstatErr) {
            if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') {
              throw lstatErr;
            }
          }
        }
        let existingStorePrDir = false;
        try {
          fs.lstatSync(storePrDir);
          existingStorePrDir = true;
        } catch (lstatErr) {
          if ((lstatErr as NodeJS.ErrnoException)?.code !== 'ENOENT') throw lstatErr;
        }
        if (existingStorePrDir) {
          fs.renameSync(storePrDir, backupDir);
          movedExistingToBackup = true;
        }
        fs.renameSync(stagingDir, storePrDir);
        if (movedExistingToBackup) {
          try {
            fs.rmSync(backupDir, { recursive: true, force: true });
          } catch {
            // ignore backup cleanup error
          }
        }
      } catch (err) {
        const pathPresentNoFollow = (p: string): boolean => {
          try {
            fs.lstatSync(p);
            return true;
          } catch (e) {
            return (e as NodeJS.ErrnoException)?.code !== 'ENOENT';
          }
        };
        if (movedExistingToBackup && !pathPresentNoFollow(storePrDir) && pathPresentNoFollow(backupDir)) {
          try {
            fs.renameSync(backupDir, storePrDir);
          } catch (rbErr) {
            const baseMsg = err instanceof Error ? err.message : String(err);
            const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
            err = new Error(`${baseMsg} (rollback failed; backup retained at ${backupDir}: ${rbMsg})`);
          }
        }
        if (createdStagingDir) {
          try {
            fs.rmSync(stagingDir, { recursive: true, force: true });
          } catch {
            // ignore cleanup error
          }
        }
        // CDK-R55-04: avoid leaving a newly created partial .web.BDM archive behind if store-pr staging fails or aborts
        if (!archiveExistedBefore) {
          try {
            fs.rmSync(filePath, { force: true });
          } catch {
            // ignore archive cleanup error
          }
        }
        throw err;
      }
    }

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const outputBaseName = path.basename(filePath);
    return {
      ok: true,
      target: 'web-bdm',
      outputPath: storePrDir ?? filePath,
      sha256,
      bytes: buf.length,
      message: `${outputBaseName} 패키지 생성 완료 (${(buf.length / 1024).toFixed(1)} KB)`,
      warnings: [
        `Store PR 심사 예상: ${formatReviewPolicyKo(storeCheck.reviewPolicy)}`,
        ...(renamed ? [`기존 파일과 이름이 충돌하여 '${outputBaseName}'(으)로 저장했습니다.`] : []),
        ...(emptyCheck.empty && emptyCheck.reason ? [emptyCheck.reason] : []),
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
  } catch (err) {
    const info = classifyExportFsError(err);
    return {
      ok: false,
      target: 'web-bdm',
      canceled: info.canceled,
      errorCode: info.code,
      message: info.message,
    };
  }
}
