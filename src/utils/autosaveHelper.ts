import {
  CODOCK_PROJECT_SCHEMA_VERSION,
  DRAFT_SAVED_AT_KEY,
  DRAFT_STORAGE_KEY,
  safeWriteLocalDraft,
  type SafeWriteDraftResult,
  type StorageLike,
} from '../../sdk/project-resilience';

export const AUTOSAVE_BACKUP_INTERVAL_MS = 15_000;

const MAX_DATE_MS = 8_640_000_000_000_000;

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
 * Matches `safeWriteLocalDraft` payload (`schemaVersion: 2`) and `codock_draft_saved_at`
 * updates on the fast path while reusing the serialized JSON string for hash calculation.
 */
export function writeLocalDraftThrottled(
  storage: StorageLike,
  project: Record<string, any>,
  tracker: AutosaveBackupTracker,
  options?: { now?: number; forceBackup?: boolean }
): ThrottledDraftWriteResult {
  // CDK-R78-04: finite-but-out-of-range timestamps (`1e20`) pass `Number.isFinite` yet make
  // `new Date(now).toISOString()` throw RangeError on the fast path — fall back to now.
  const now =
    typeof options?.now === 'number' && Number.isFinite(options.now) && Math.abs(options.now) <= MAX_DATE_MS
      ? options.now
      : Date.now();
  let serialized: string;
  let payload: string;
  try {
    serialized = JSON.stringify(project);
    if (typeof serialized !== 'string') {
      return safeWriteLocalDraft(storage, project);
    }
    payload =
      project.schemaVersion === CODOCK_PROJECT_SCHEMA_VERSION
        ? serialized
        : JSON.stringify({
            ...project,
            schemaVersion: CODOCK_PROJECT_SCHEMA_VERSION,
          });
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
    // CDK-R61-07: do not claim backedUp=true or advance lastBackupAt if backup failed or was skipped for size
    const actuallyBackedUp = res.ok && !res.retriedAfterCleanup && !res.backupFailed;
    if (actuallyBackedUp) {
      tracker.lastBackupAt = now;
    }
    return { ...res, hash, backedUp: actuallyBackedUp };
  }

  const savedAt = new Date(now).toISOString();
  let primaryWritten = false;
  try {
    storage.setItem(DRAFT_STORAGE_KEY, payload);
    primaryWritten = true;
    storage.setItem(DRAFT_SAVED_AT_KEY, savedAt);
    return {
      ok: true,
      savedAt,
      hash,
      backedUp: false,
    };
  } catch {
    // Fall back to full safeWriteLocalDraft for QuotaExceededError recovery & Korean error classification
    const res = safeWriteLocalDraft(storage, project);
    // CDK-R60-07: if primary write already overwrote DRAFT_STORAGE_KEY before DRAFT_SAVED_AT_KEY threw,
    // safeWriteLocalDraft could not copy the prior draft into backup, so do not claim backedUp=true.
    const actuallyBackedUp = res.ok && !res.retriedAfterCleanup && !primaryWritten;
    const finalBackedUp = actuallyBackedUp && !res.backupFailed;
    if (finalBackedUp) {
      tracker.lastBackupAt = now;
    }
    return { ...res, hash, backedUp: finalBackedUp };
  }
}

export type AutoSaveStatusKind = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Formats the studio status-bar autosave label with relative elapsed time so the label
 * updates dynamically on periodic clock ticks rather than staying frozen at render time.
 */
export function formatAutoSaveStatusLabel(
  status: AutoSaveStatusKind,
  lastAutoSavedAt: number | null,
  nowMs: number = Date.now(),
): string {
  if (status === 'error') return '자동 저장 실패 — 다시 시도';
  if (status === 'saving') return '자동 저장 중...';
  if (status === 'saved') {
    if (typeof lastAutoSavedAt === 'number' && Number.isFinite(lastAutoSavedAt)) {
      const safeNow = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
      const ageMs = safeNow - lastAutoSavedAt;
      if (ageMs >= 0 && ageMs < 60_000) return '방금 자동 저장됨';
      const timeLabel = new Date(lastAutoSavedAt).toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      if (ageMs < 0) return `${timeLabel} 자동 저장됨`;
      const ageMinutes = Math.floor(ageMs / 60_000);
      if (ageMinutes < 60) {
        return `${ageMinutes}분 전 (${timeLabel}) 자동 저장됨`;
      }
      const ageHours = Math.floor(ageMinutes / 60);
      return `${timeLabel} 자동 저장됨 (${ageHours}시간 전)`;
    }
    return '방금 자동 저장됨';
  }
  return '자동 저장 대기';
}
