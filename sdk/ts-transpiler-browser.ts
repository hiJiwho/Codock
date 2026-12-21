/**
 * Browser-safe lazy-loaded TypeScript transpiler for Codock Studio.
 * Dynamically imports `typescript` on demand so the compiler stays out of the initial bundle.
 */

import {
  assembleLivePreviewHtml,
  assembleWebBundleFiles,
  type TranspileInput,
} from './ir-core';

let tsModulePromise: Promise<typeof import('typescript')> | null = null;

export async function transpileCodockTsAsync(tsCode: string): Promise<string> {
  if (!tsCode || !tsCode.trim()) return '';
  if (!tsModulePromise) {
    tsModulePromise = import('typescript')
      .then((m) => (m.default ?? m) as typeof import('typescript'))
      .catch((err) => {
        tsModulePromise = null;
        throw err;
      });
  }
  const ts = await tsModulePromise;
  const out = ts.transpileModule(tsCode, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.None,
      removeComments: false,
    },
  });
  return out.outputText;
}

export async function buildWebBundleFilesAsync(
  input: TranspileInput
): Promise<{ html: string; css: string; js: string }> {
  const runnableJs = await transpileCodockTsAsync(input.tsCode || '');
  return assembleWebBundleFiles(input, runnableJs);
}

export async function buildLivePreviewHtmlAsync(input: TranspileInput): Promise<string> {
  const runnableJs = await transpileCodockTsAsync(input.tsCode || '');
  return assembleLivePreviewHtml(input, runnableJs);
}
