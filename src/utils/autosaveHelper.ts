import {
  DRAFT_STORAGE_KEY,
  safeWriteLocalDraft,
  type SafeWriteDraftResult,
  type StorageLike,
} from '../../sdk/project-resilience';

export const AUTOSAVE_BACKUP_INTERVAL_MS = 15_000;

export interface AutosaveBackupTracker {
  lastBackupAt: number;
}

export interface ThrottledDraftWriteResult extends SafeWriteDraftResult {
  hash?: string;
  backedUp?: boolean;
}

/**
 * Computes the same 32-bit FNV-1a hex hash as `computeProjectHash` directly
 * from an already-serialized JSON payload so autosave avoids a second JSON.stringify.
 */
export function hashSerializedJson(raw: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Writes the local browser draft while throttling backup-slot writes to at most
 * once per `AUTOSAVE_BACKUP_INTERVAL_MS` (unless `forceBackup` is true).
 * Reuses the serialized JSON string to compute the project hash without re-stringifying.
 */
export function writeLocalDraftThrottled(
  storage: StorageLike,
  project: Record<string, any>,
  tracker: AutosaveBackupTracker,
  options?: { now?: number; forceBackup?: boolean }
): ThrottledDraftWriteResult {
  const now = options?.now ?? Date.now();
  let serialized: string;
  try {
    serialized = JSON.stringify(project);
    if (typeof serialized !== 'string') {
      return safeWriteLocalDraft(storage, project);
    }
  } catch {
    return safeWriteLocalDraft(storage, project);
  }

  const hash = hashSerializedJson(serialized);
  const shouldBackup =
    Boolean(options?.forceBackup) ||
    tracker.lastBackupAt === 0 ||
    now - tracker.lastBackupAt >= AUTOSAVE_BACKUP_INTERVAL_MS;

  if (shouldBackup) {
    const res = safeWriteLocalDraft(storage, project);
    if (res.ok) {
      tracker.lastBackupAt = now;
    }
    return { ...res, hash, backedUp: res.ok };
  }

  try {
    storage.setItem(DRAFT_STORAGE_KEY, serialized);
    return {
      ok: true,
      savedAt: new Date(now).toISOString(),
      hash,
      backedUp: false,
    };
  } catch {
    // Fall back to full safeWriteLocalDraft for QuotaExceededError recovery & Korean error classification
    const res = safeWriteLocalDraft(storage, project);
    if (res.ok) {
      tracker.lastBackupAt = now;
    }
    return { ...res, hash, backedUp: res.ok };
  }
}
