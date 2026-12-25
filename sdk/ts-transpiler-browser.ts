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

export const MAX_TRANSPILE_CACHE_ENTRIES = 16;
export const MAX_TRANSPILE_CACHE_ENTRY_CHARS = 256 * 1024;

let tsModulePromise: Promise<typeof import('typescript')> | null = null;
let externalTsTranspiler: ExternalTsTranspiler | null = null;
let transpilerGeneration = 0;
const transpileCache = new Map<string, string>();

function readCachedTranspile(tsCode: string): string | undefined {
  const hit = transpileCache.get(tsCode);
  if (hit !== undefined) {
    // Refresh recency for LRU eviction
    transpileCache.delete(tsCode);
    transpileCache.set(tsCode, hit);
  }
  return hit;
}

function writeCachedTranspile(tsCode: string, jsCode: string): void {
  if (tsCode.length + jsCode.length > MAX_TRANSPILE_CACHE_ENTRY_CHARS) {
    return;
  }
  if (transpileCache.has(tsCode)) {
    transpileCache.delete(tsCode);
  } else if (transpileCache.size >= MAX_TRANSPILE_CACHE_ENTRIES) {
    const oldestKey = transpileCache.keys().next().value;
    if (oldestKey !== undefined) {
      transpileCache.delete(oldestKey);
    }
  }
  transpileCache.set(tsCode, jsCode);
}

export function clearTranspileCache(): void {
  transpileCache.clear();
}

export function registerExternalTsTranspiler(
  transpiler: ExternalTsTranspiler | null
): void {
  externalTsTranspiler = transpiler;
  transpilerGeneration += 1;
  transpileCache.clear();
}

export function getExternalTsTranspiler(): ExternalTsTranspiler | null {
  return externalTsTranspiler;
}

export async function transpileCodockTsAsync(tsCode: string): Promise<string> {
  if (typeof tsCode !== 'string' || !tsCode.trim()) return '';
  const cached = readCachedTranspile(tsCode);
  if (cached !== undefined) return cached;

  const gen = transpilerGeneration;
  if (externalTsTranspiler) {
    try {
      const delegated = await externalTsTranspiler(tsCode);
      if (typeof delegated === 'string') {
        if (gen === transpilerGeneration) {
          writeCachedTranspile(tsCode, delegated);
        }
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
  if (gen === transpilerGeneration) {
    writeCachedTranspile(tsCode, out.outputText);
  }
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
