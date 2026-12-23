/**
 * Browser-safe lazy-loaded TypeScript transpiler for Codock Studio.
 * Reuses an already-loaded browser TS worker (e.g. Monaco's `ts.worker`) when registered,
 * and falls back to dynamically importing `typescript` on demand so the compiler stays
 * out of the initial bundle and avoids duplicate ~3.6MB compiler loads.
 */

import {
  assembleLivePreviewHtml,
  assembleWebBundleFiles,
  type TranspileInput,
} from './ir-core';

export type ExternalTsTranspiler = (tsCode: string) => Promise<string | null>;

let tsModulePromise: Promise<typeof import('typescript')> | null = null;
let externalTsTranspiler: ExternalTsTranspiler | null = null;

export function registerExternalTsTranspiler(
  transpiler: ExternalTsTranspiler | null
): void {
  externalTsTranspiler = transpiler;
}

export function getExternalTsTranspiler(): ExternalTsTranspiler | null {
  return externalTsTranspiler;
}

export async function transpileCodockTsAsync(tsCode: string): Promise<string> {
  if (!tsCode || !tsCode.trim()) return '';
  if (externalTsTranspiler) {
    try {
      const delegated = await externalTsTranspiler(tsCode);
      if (typeof delegated === 'string') {
        return delegated;
      }
    } catch {
      // Fall back to lazy typescript module on worker failure
    }
  }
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
