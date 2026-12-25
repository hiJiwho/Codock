import React from 'react';

/**
 * Resilient dynamic import helper for Vite / React.lazy code-split chunks (CDK-R48-04 / CDK-R49-06).
 *
 * Retries transient chunk-load failures with bounded attempts and linear backoff before surfacing
 * the error to PanelErrorBoundary, prevents infinite retry loops on persistent chunk failures,
 * and provides a cross-browser chunk-error classifier (Chrome, Firefox, Safari, Vite, Electron).
 */

export const MAX_DYNAMIC_IMPORT_RETRIES = 3;
export const MAX_DYNAMIC_IMPORT_DELAY_MS = 5_000;
export const DEFAULT_FAILURE_COOLDOWN_MS = 3_000;

const CHUNK_ERROR_PATTERNS = [
  /ChunkLoadError/i,
  /Loading chunk [\w-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
  /Failed to load module script/i,
  /Expected a JavaScript(?:-or-Wasm)? module script/i,
  /\bTypeError:\s*Load failed\b/i,
  /\bnet::ERR_/i,
];

const failedChunkCooldown = new Map<string, { failedAt: number; error: unknown }>();

export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  const combined = `${name} ${message}`.trim();
  if (!combined) return false;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(combined));
}

export function clearDynamicImportFailureCache(cacheKey?: string): void {
  if (cacheKey) {
    failedChunkCooldown.delete(cacheKey);
  } else {
    failedChunkCooldown.clear();
  }
}

export interface RetryDynamicImportOptions {
  retries?: number;
  delayMs?: number;
  cacheKey?: string;
  cooldownMs?: number;
  now?: () => number;
}

export async function retryDynamicImport<T>(
  importer: () => Promise<T>,
  retriesOrOptions: number | RetryDynamicImportOptions = 1,
  delayMsArg = 250,
): Promise<T> {
  const opts: RetryDynamicImportOptions =
    typeof retriesOrOptions === 'object' && retriesOrOptions !== null
      ? retriesOrOptions
      : { retries: retriesOrOptions, delayMs: delayMsArg };

  const rawRetries = opts.retries ?? 1;
  const safeRetries =
    typeof rawRetries === 'number' && Number.isFinite(rawRetries)
      ? Math.max(0, Math.min(MAX_DYNAMIC_IMPORT_RETRIES, Math.floor(rawRetries)))
      : 1;

  const rawDelay = opts.delayMs ?? 250;
  const safeDelayMs =
    typeof rawDelay === 'number' && Number.isFinite(rawDelay)
      ? Math.max(0, Math.min(MAX_DYNAMIC_IMPORT_DELAY_MS, Math.floor(rawDelay)))
      : 250;

  const nowFn = opts.now ?? (() => Date.now());
  const cooldownMs =
    typeof opts.cooldownMs === 'number' && Number.isFinite(opts.cooldownMs) && opts.cooldownMs >= 0
      ? opts.cooldownMs
      : DEFAULT_FAILURE_COOLDOWN_MS;

  if (opts.cacheKey) {
    const cached = failedChunkCooldown.get(opts.cacheKey);
    if (cached && nowFn() - cached.failedAt < cooldownMs) {
      throw cached.error;
    }
  }

  let lastError: unknown;
  const maxAttempts = safeRetries + 1;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const mod = await importer();
      if (opts.cacheKey) {
        failedChunkCooldown.delete(opts.cacheKey);
      }
      return mod;
    } catch (err) {
      lastError = err;
      // Only retry transient chunk/network load failures; fail fast on deterministic runtime errors.
      if (!isChunkLoadError(err) || attempt + 1 >= maxAttempts) {
        break;
      }
      if (safeDelayMs > 0) {
        const backoff = Math.min(MAX_DYNAMIC_IMPORT_DELAY_MS, safeDelayMs * (attempt + 1));
        await new Promise((resolve) => setTimeout(resolve, backoff));
      }
    }
  }

  if (opts.cacheKey) {
    failedChunkCooldown.set(opts.cacheKey, { failedAt: nowFn(), error: lastError });
  }
  throw lastError;
}

// CDK-R49-11: Reloadable React.lazy wrapper so PanelErrorBoundary retry invalidates
// React.lazy's permanent rejected-promise cache when a chunk recovers in the same document.
const failedLazyResetters = new Set<() => void>();

export function resetFailedLazyModules(): number {
  clearDynamicImportFailureCache();
  const count = failedLazyResetters.size;
  for (const reset of failedLazyResetters) {
    try {
      reset();
    } catch {
      // Ignore individual reset errors
    }
  }
  failedLazyResetters.clear();
  return count;
}

export function createReloadableLazy<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
): React.FC<React.ComponentProps<T>> {
  const buildLazy = () =>
    React.lazy(async () => {
      try {
        return await importer();
      } catch (err) {
        failedLazyResetters.add(resetLazy);
        throw err;
      }
    });

  let CurrentLazy = buildLazy();
  const resetLazy = () => {
    CurrentLazy = buildLazy();
  };

  const ReloadableLazyWrapper: React.FC<React.ComponentProps<T>> = (props) =>
    React.createElement(CurrentLazy, props);

  return ReloadableLazyWrapper;
}
