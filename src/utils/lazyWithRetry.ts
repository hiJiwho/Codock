/**
 * Resilient dynamic import helper for Vite / React.lazy code-split chunks (CDK-R48-04).
 *
 * Retries transient chunk-load failures once after a short backoff before surfacing
 * the error to PanelErrorBoundary, and provides a deterministic chunk-error classifier
 * so the UI can offer both Retry and Page Reload recovery actions.
 */

const CHUNK_ERROR_PATTERNS = [
  /ChunkLoadError/i,
  /Loading chunk [\w-]+ failed/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
];

export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false;
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  const combined = `${name} ${message}`;
  return CHUNK_ERROR_PATTERNS.some((re) => re.test(combined));
}

export async function retryDynamicImport<T>(
  importer: () => Promise<T>,
  retries = 1,
  delayMs = 250,
): Promise<T> {
  let lastError: unknown;
  const maxAttempts = Math.max(1, Math.floor(retries) + 1);
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await importer();
    } catch (err) {
      lastError = err;
      if (attempt + 1 < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}
