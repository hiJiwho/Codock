/**
 * Thin browser facade over sdk/ir-core (sync, zero TS compiler dependency)
 * and sdk/ts-transpiler-browser (async, lazy-loaded TypeScript compiler).
 */

import {
  CODOCK_BASE_CSS,
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
  buildHtmlBodyFromUiJson,
  type TranspileInput,
} from '../../sdk/ir-core';
import {
  buildLivePreviewHtmlAsync,
  buildWebBundleFilesAsync,
  transpileCodockTsAsync,
} from '../../sdk/ts-transpiler-browser';

export {
  buildFlutterStandaloneDartSource,
  CODOCK_BASE_CSS as DEFAULT_CODOCK_PREVIEW_CSS,
  buildHtmlBodyFromUiJson as buildLiveHtmlBodyFromUiJson,
  buildWebBundleFilesAsync,
  transpileCodockTsAsync,
};

export function buildLiveFlutterDartPreview(
  projectName: string,
  uiJson: string,
  widgetUiJson?: string,
  dartCodeOverride?: string,
  tsCode = ''
): string {
  return buildFlutterDartSource({
    id: 'preview',
    name: projectName,
    projectKind: 'bodock-flutter',
    uiJson,
    widgetUiJson,
    tsCode,
    dartCodeOverride,
  });
}

export function buildLiveFlutterStandaloneDartPreview(
  projectName: string,
  uiJson: string,
  widgetUiJson?: string,
  dartCodeOverride?: string,
  tsCode = ''
): string {
  return buildFlutterStandaloneDartSource({
    id: 'preview',
    name: projectName,
    projectKind: 'bodock-flutter',
    uiJson,
    widgetUiJson,
    tsCode,
    dartCodeOverride,
  });
}

export async function buildLivePreviewHtml(
  projectId: string,
  projectName: string,
  uiJson: string,
  tsCode: string,
  projectKind?: TranspileInput['projectKind'],
  options?: {
    assets?: TranspileInput['assets'];
    previewScenario?: TranspileInput['previewScenario'];
    customHtml?: TranspileInput['customHtml'];
    customCss?: TranspileInput['customCss'];
    screens?: TranspileInput['screens'];
    initialScreenId?: TranspileInput['initialScreenId'];
  }
): Promise<string> {
  return buildLivePreviewHtmlAsync({
    id: projectId,
    name: projectName,
    projectKind,
    uiJson,
    tsCode,
    customHtml: options?.customHtml,
    customCss: options?.customCss,
    assets: options?.assets,
    previewScenario: options?.previewScenario,
    screens: options?.screens,
    initialScreenId: options?.initialScreenId,
  });
}
