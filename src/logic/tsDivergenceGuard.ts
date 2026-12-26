/**
 * Pure burst-debounce / single-confirm guard for Blockly -> TypeScript
 * divergence overwrite confirmation.
 *
 * Blockly emits 2-4 workspace change events (e.g. BLOCK_CREATE, BLOCK_MOVE,
 * BLOCK_CHANGE) for a single user block add. Because `window.confirm()` blocks
 * the main thread and Cancel intentionally leaves `lastBlockGeneratedTsRef`
 * unchanged, each subsequent event in the same burst would otherwise pop
 * another confirm dialog.
 *
 * This guard guarantees:
 * 1. Re-entrant calls while a dialog is already open return `false` without
 *    opening a nested dialog.
 * 2. After `confirmFn()` returns, its decision (`confirm` or `cancel`) is
 *    cached for `burstWindowMs` starting from AFTER the dialog closes (so time
 *    spent reading the modal does not expire the burst window).
 * 3. Any subsequent burst events within `burstWindowMs` reuse the decision
 *    without calling `confirmFn()` again.
 * 4. Once `burstWindowMs` elapses (or `reset()` is called), a new user action
 *    prompts fresh.
 */

export const DEFAULT_TS_DIVERGENCE_BURST_WINDOW_MS = 500;

export const TS_DIVERGENCE_CONFIRM_MESSAGE =
  'TS 코드 탭에 직접 수정하거나 템플릿에서 불러온 코드가 있습니다.\n블록 기준으로 TS 코드를 덮어쓰시겠습니까?\n(취소를 누르면 블록만 저장되고 기존 TS 코드는 유지됩니다.)';

export type TsDivergenceDecision = 'confirm' | 'cancel';

export interface TsDivergenceGuardOptions {
  /**
   * Cooldown window in milliseconds after a user confirm/cancel decision during
   * which follow-up events from the same Blockly burst reuse that decision
   * without popping another confirm dialog.
   */
  burstWindowMs?: number;
  /** Clock provider for deterministic unit testing (defaults to Date.now). */
  now?: () => number;
}

export interface TsDivergenceGuard {
  /**
   * Decides whether a Blockly sync event is allowed to overwrite `project.tsCode`.
   * Returns `true` to apply generated TS, or `false` to preserve existing TS
   * (while still saving `blocksXml`).
   */
  confirmOverwrite(isDiverged: boolean, confirmFn: () => boolean): boolean;
  /** Clears any active burst cooldown so the next diverged action prompts fresh. */
  reset(): void;
}

export function normalizeLineEndings(code: string | null | undefined): string {
  return (code ?? '').replace(/\r\n?/g, '\n');
}

export function isTsCodeDiverged(
  currentTs: string,
  lastBlockGeneratedTs: string | null | undefined
): boolean {
  return (
    normalizeLineEndings(currentTs).trim() !==
    normalizeLineEndings(lastBlockGeneratedTs).trim()
  );
}

export function createTsDivergenceGuard(
  options: TsDivergenceGuardOptions = {}
): TsDivergenceGuard {
  const rawBurst = options.burstWindowMs;
  const burstWindowMs =
    typeof rawBurst === 'number' && Number.isFinite(rawBurst)
      ? Math.max(0, rawBurst)
      : DEFAULT_TS_DIVERGENCE_BURST_WINDOW_MS;
  const now = options.now ?? (() => Date.now());

  let isPrompting = false;
  let lastDecision: TsDivergenceDecision | null = null;
  let lastDecisionAt: number | null = null;

  return {
    confirmOverwrite(isDiverged: boolean, confirmFn: () => boolean): boolean {
      if (!isDiverged) {
        return true;
      }

      if (isPrompting) {
        return false;
      }

      const currentTime = now();
      if (
        lastDecision !== null &&
        lastDecisionAt !== null &&
        Number.isFinite(currentTime) &&
        Number.isFinite(lastDecisionAt) &&
        currentTime >= lastDecisionAt &&
        currentTime - lastDecisionAt < burstWindowMs
      ) {
        return lastDecision === 'confirm';
      }

      isPrompting = true;
      let confirmed = false;
      try {
        confirmed = Boolean(confirmFn());
      } finally {
        isPrompting = false;
      }

      lastDecision = confirmed ? 'confirm' : 'cancel';
      lastDecisionAt = now();
      return confirmed;
    },

    reset(): void {
      lastDecision = null;
      lastDecisionAt = null;
    },
  };
}

export interface BlockTsSyncController {
  syncFromBlocks(tsCode: string, confirmFn: () => boolean): { applyTs: boolean };
  markManualTsEdit(tsCode: string): boolean;
  resetProject(tsCode: string): void;
  isDiverged(): boolean;
  getState(): { lastAcceptedTs: string; lastBlockGeneratedTs: string };
}

/**
 * Synchronous state tracker for Blockly -> TypeScript sync that never relies on
 * stale React state refs between consecutive Blockly events fired before re-render.
 */
export function createBlockTsSyncController(
  initialTs: string,
  options: TsDivergenceGuardOptions = {}
): BlockTsSyncController {
  const guard = createTsDivergenceGuard(options);
  let lastAcceptedTs = initialTs;
  let lastBlockGeneratedTs = '';

  return {
    syncFromBlocks(tsCode: string, confirmFn: () => boolean): { applyTs: boolean } {
      const diverged =
        isTsCodeDiverged(lastAcceptedTs, lastBlockGeneratedTs) &&
        isTsCodeDiverged(lastAcceptedTs, tsCode);
      if (diverged) {
        const confirmed = guard.confirmOverwrite(true, confirmFn);
        if (!confirmed) {
          return { applyTs: false };
        }
      }
      lastBlockGeneratedTs = tsCode;
      lastAcceptedTs = tsCode;
      return { applyTs: true };
    },

    markManualTsEdit(tsCode: string): boolean {
      if (normalizeLineEndings(tsCode).trim() === normalizeLineEndings(lastAcceptedTs).trim()) {
        return false;
      }
      lastAcceptedTs = tsCode;
      guard.reset();
      return true;
    },

    resetProject(tsCode: string): void {
      lastAcceptedTs = tsCode;
      lastBlockGeneratedTs = '';
      guard.reset();
    },

    isDiverged(): boolean {
      return isTsCodeDiverged(lastAcceptedTs, lastBlockGeneratedTs);
    },

    getState(): { lastAcceptedTs: string; lastBlockGeneratedTs: string } {
      return { lastAcceptedTs, lastBlockGeneratedTs };
    },
  };
}
