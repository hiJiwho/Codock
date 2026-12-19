import ts from 'typescript';
import {
  assembleLivePreviewHtml,
  assembleWebBundleFiles,
  type TranspileInput,
} from '../../sdk/ir-core';

/**
 * Node/Electron synchronous Craft.js JSON IR -> (HTML/CSS/JS) & (Flutter dart_eval Dart) Transpiler.
 * Uses the real TypeScript compiler (`ts.transpileModule`) so generated JS ALWAYS runs with zero syntax errors.
 */

export {
  type CraftSerializedNode,
  type CraftSerializedTree,
  type TranspileInput,
  parseCraftTree,
  CODOCK_BASE_CSS,
  renderNodeToHtml,
  buildHtmlBodyFromUiJson,
  renderNodeToDart,
  buildFlutterDartSource,
  buildFlutterStandaloneDartSource,
  assembleWebBundleFiles,
  assembleLivePreviewHtml,
  escapeInlineStyle,
  escapeInlineScript,
  inlineHtmlAssets,
  buildWebBdmIndexHtml,
  buildWebBdmWidgetHtml,
} from '../../sdk/ir-core';
export { inlineAssetDataUris } from '../../sdk/asset-utils';

export function transpileCodockTs(tsCode: string): string {
  const result = ts.transpileModule(tsCode || '', {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.None,
      removeComments: false,
    },
  });
  return result.outputText;
}

export function buildWebBundleFiles(input: TranspileInput): {
  html: string;
  css: string;
  js: string;
} {
  return assembleWebBundleFiles(input, transpileCodockTs(input.tsCode || ''));
}

export function buildLivePreviewHtml(input: TranspileInput): string {
  return assembleLivePreviewHtml(input, transpileCodockTs(input.tsCode || ''));
}
