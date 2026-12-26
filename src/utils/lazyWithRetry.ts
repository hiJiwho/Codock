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
export const MAX_FAILURE_COOLDOWN_MS = 60_000;

const CHUNK_ERROR_PATTERNS = [
  /ChunkLoadError/i,
  /Loading chunk [\w-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
  /Failed to load module script/i,
  /Expected a JavaScript(?:-or-Wasm)? module script/i,
  /\bTypeError:?\s+Load failed\b/i,
  /\bnet::ERR_/i,
];

const MAX_FAILED_CHUNK_CACHE_ENTRIES = 64;
const failedChunkCooldown = new Map<string, { failedAt: number; error: unknown }>();
const inFlightImports = new Map<string, { globalGen: number; keyGen: number; promise: Promise<unknown> }>();
const keyCacheGenerations = new Map<string, number>();
const activeBackoffCancels = new Set<{ key?: string; cancel: () => void }>();
let importCacheGeneration = 0;

function normalizeCacheKey(cacheKey?: string): string | undefined {
  if (typeof cacheKey !== 'string') return undefined;
  const trimmed = cacheKey.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function cancelPendingBackoffs(key?: string): void {
  for (const entry of Array.from(activeBackoffCancels)) {
    if (key === undefined || entry.key === key) {
      activeBackoffCancels.delete(entry);
      entry.cancel();
    }
  }
}

export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  let name = '';
  let message = '';
  if (err instanceof Error) {
    name = typeof err.name === 'string' ? err.name : '';
    message = typeof err.message === 'string' ? err.message : '';
  } else if (typeof err === 'object') {
    const rec = err as { name?: unknown; message?: unknown };
    if (typeof rec.name === 'string') name = rec.name;
    if (typeof rec.message === 'string') {
      message = rec.message;
    } else if (!name) {
      try {
        message = String(err);
      } catch {
        message = '';
      }
    }
  } else {
    try {
      message = String(err);
    } catch {
      message = '';
    }
  }
  const combined = `${name} ${message}`.trim();
  if (!combined) return false;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(combined));
}

export function clearDynamicImportFailureCache(cacheKey?: string): void {
  // CDK-R51-03 / CDK-R52-02: empty/whitespace cacheKey is a true no-op; single-key clear only bumps
  // that key's generation and aborts any pending backoff timers for that key immediately.
  if (cacheKey !== undefined) {
    const normalized = normalizeCacheKey(cacheKey);
    if (!normalized) return;
    const hasActiveState =
      failedChunkCooldown.has(normalized) ||
      inFlightImports.has(normalized) ||
      Array.from(activeBackoffCancels).some((e) => e.key === normalized);
    // CDK-R53-04: bound keyCacheGenerations to prevent unbounded growth across single-key resets
    const MAX_KEY_CACHE_GENERATIONS = 256;
    if (hasActiveState && keyCacheGenerations.size >= MAX_KEY_CACHE_GENERATIONS && !keyCacheGenerations.has(normalized)) {
      importCacheGeneration += 1;
      keyCacheGenerations.clear();
    } else if (hasActiveState || keyCacheGenerations.has(normalized)) {
      keyCacheGenerations.set(normalized, (keyCacheGenerations.get(normalized) ?? 0) + 1);
    }
    failedChunkCooldown.delete(normalized);
    inFlightImports.delete(normalized);
    cancelPendingBackoffs(normalized);
    return;
  }
  importCacheGeneration += 1;
  keyCacheGenerations.clear();
  failedChunkCooldown.clear();
  inFlightImports.clear();
  cancelPendingBackoffs();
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
      ? Math.min(MAX_FAILURE_COOLDOWN_MS, Math.floor(opts.cooldownMs))
      : DEFAULT_FAILURE_COOLDOWN_MS;

  const normalizedKey = normalizeCacheKey(opts.cacheKey);
  const runGlobalGen = importCacheGeneration;
  const runKeyGen = normalizedKey ? (keyCacheGenerations.get(normalizedKey) ?? 0) : 0;
  const isCurrentGen = () =>
    runGlobalGen === importCacheGeneration &&
    (!normalizedKey || runKeyGen === (keyCacheGenerations.get(normalizedKey) ?? 0));

  // CDK-R52-02: unify lookup/store/delete on trimmed normalizedKey & refresh LRU recency on cooldown hit
  if (normalizedKey) {
    const cached = failedChunkCooldown.get(normalizedKey);
    if (cached && cooldownMs > 0 && nowFn() - cached.failedAt < cooldownMs) {
      failedChunkCooldown.delete(normalizedKey);
      failedChunkCooldown.set(normalizedKey, cached);
      throw cached.error;
    }
    const inFlight = inFlightImports.get(normalizedKey);
    if (inFlight && inFlight.globalGen === runGlobalGen && inFlight.keyGen === runKeyGen) {
      return inFlight.promise as Promise<T>;
    }
  }

  const runPromise = (async (): Promise<T> => {
    let lastError: unknown;
    const maxAttempts = safeRetries + 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const mod = await importer();
        if (normalizedKey && isCurrentGen()) {
          failedChunkCooldown.delete(normalizedKey);
        }
        return mod;
      } catch (err) {
        lastError = err;
        // Only retry transient chunk/network load failures; fail fast on deterministic runtime errors
        // or if the cache generation was reset while the attempt was in flight (CDK-R52-02).
        if (!isChunkLoadError(err) || attempt + 1 >= maxAttempts || !isCurrentGen()) {
          break;
        }
        if (safeDelayMs > 0) {
          const backoff = Math.min(MAX_DYNAMIC_IMPORT_DELAY_MS, safeDelayMs * (attempt + 1));
          await new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              activeBackoffCancels.delete(entry);
              resolve();
            };
            const entry = { key: normalizedKey, cancel: finish };
            activeBackoffCancels.add(entry);
            const timer = setTimeout(finish, backoff);
          });
          // CDK-R51-03 / CDK-R52-02: abort remaining retries if cache was reset during backoff (keyed or keyless)
          if (!isCurrentGen()) {
            break;
          }
        }
      }
    }

    if (normalizedKey && isCurrentGen()) {
      // CDK-R51-03: delete existing key first so LRU recency is refreshed without spurious eviction
      failedChunkCooldown.delete(normalizedKey);
      if (failedChunkCooldown.size >= MAX_FAILED_CHUNK_CACHE_ENTRIES) {
        const oldestKey = failedChunkCooldown.keys().next().value;
        if (oldestKey !== undefined) failedChunkCooldown.delete(oldestKey);
      }
      failedChunkCooldown.set(normalizedKey, { failedAt: nowFn(), error: lastError });
    }
    throw lastError;
  })();

  if (normalizedKey) {
    const key = normalizedKey;
    inFlightImports.set(key, { globalGen: runGlobalGen, keyGen: runKeyGen, promise: runPromise });
    // CDK-R51-03: use .then(cleanup, cleanup) instead of void .finally() to prevent UnhandledPromiseRejection
    const cleanup = () => {
      const current = inFlightImports.get(key);
      if (current && current.promise === runPromise) {
        inFlightImports.delete(key);
      }
    };
    runPromise.then(cleanup, cleanup);
  }

  return runPromise;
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
  // CDK-R50-02: generation counter prevents stale rejections from re-registering resetLazy after reset
  let generation = 0;
  const buildLazy = (myGen: number) =>
    React.lazy(async () => {
      try {
        const mod = await importer();
        if (myGen === generation) {
          failedLazyResetters.delete(resetLazy);
        }
        return mod;
      } catch (err) {
        if (myGen === generation) {
          failedLazyResetters.add(resetLazy);
        }
        throw err;
      }
    });

  let CurrentLazy = buildLazy(generation);
  const resetLazy = () => {
    generation += 1;
    CurrentLazy = buildLazy(generation);
  };

  const ReloadableLazyWrapper: React.FC<React.ComponentProps<T>> = (props) =>
    React.createElement(CurrentLazy, props);

  return ReloadableLazyWrapper;
}
