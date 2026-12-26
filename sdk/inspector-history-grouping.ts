/**
 * CDK-R70-05: Undo (history) grouping for the Craft.js inspector inputs.
 *
 * Craft.js `actions.history.throttle(ms)` merges entries for a *fixed* window measured from the
 * first keystroke (its timestamp is never refreshed), so a long typing session still produced
 * one undo entry every `ms`. Playback QA (`웹 편집기 실사용 QA`, 15차) asked for the usual editor
 * behaviour: one Ctrl+Z reverts the whole text edit burst.
 *
 * This grouper is a pure debounce state machine:
 * - The first edit of a field starts a new history entry (`new`).
 * - Every following edit on the same (nodeId, key) within `windowMs` of the *previous* keystroke
 *   merges into that same entry (`merge` → `actions.history.merge().setProp(...)`).
 * - Idle for more than `windowMs`, changing the field or the selected node, an undo/redo, or a
 *   non-text edit resets the group so the next edit starts a fresh entry.
 */
export const INSPECTOR_HISTORY_GROUP_MS = 800;

export interface InspectorHistoryGroupState {
  nodeId: string;
  key: string;
  /** Timestamp of the most recent edit in this group (refreshed on every merge). */
  lastAt: number;
}

export type InspectorHistoryEditAction = 'new' | 'merge';

export function isInspectorTextEntryValue(value: unknown): value is string {
  return typeof value === 'string';
}

/**
 * CDK-R71-03: blur/focus boundary — true for editable single-line controls where leaving the
 * field must close the current undo typing group (text/number/email/url/tel/search input or a
 * textarea). Buttons, checkboxes, selects and color swatches return false.
 */
export function isInspectorEditableTarget(
  target: { tagName?: string | null; type?: string | null } | null | undefined,
): boolean {
  if (!target) return false;
  const tag = String(target.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  const type = String(target.type ?? 'text').trim().toLowerCase() || 'text';
  return (
    type === 'text' ||
    type === 'search' ||
    type === 'number' ||
    type === 'email' ||
    type === 'url' ||
    type === 'tel' ||
    type === 'password'
  );
}

/**
 * Pure transition: given the previous group state and the next edit target/time, decides whether
 * the edit merges into the current undo entry or starts a new one.
 */
export function classifyInspectorHistoryEdit(
  previous: InspectorHistoryGroupState | null,
  next: { nodeId: string; key: string; now: number },
  windowMs: number = INSPECTOR_HISTORY_GROUP_MS,
): { action: InspectorHistoryEditAction; state: InspectorHistoryGroupState } {
  const safeWindow =
    typeof windowMs === 'number' && Number.isFinite(windowMs) && windowMs > 0
      ? windowMs
      : INSPECTOR_HISTORY_GROUP_MS;
  const nodeId = typeof next.nodeId === 'string' ? next.nodeId : '';
  const key = typeof next.key === 'string' ? next.key : '';
  const now = typeof next.now === 'number' && Number.isFinite(next.now) ? next.now : 0;
  const state: InspectorHistoryGroupState = { nodeId, key, lastAt: now };
  const sameTarget = previous !== null && previous.nodeId === nodeId && previous.key === key;
  const withinWindow =
    previous !== null && now >= previous.lastAt && now - previous.lastAt <= safeWindow;
  return { action: sameTarget && withinWindow ? 'merge' : 'new', state };
}

export interface InspectorHistoryGrouper {
  /** Call for a text-entry edit; returns whether to merge into the last undo entry. */
  decide(nodeId: string, key: string, now?: number): InspectorHistoryEditAction;
  /** Ends the current typing group (undo/redo, blur, selection change, non-text edit). */
  reset(): void;
  /** Test/debug view of the current group state. */
  peek(): InspectorHistoryGroupState | null;
}

export function createInspectorHistoryGrouper(
  now: () => number = () => Date.now(),
  windowMs: number = INSPECTOR_HISTORY_GROUP_MS,
): InspectorHistoryGrouper {
  let current: InspectorHistoryGroupState | null = null;
  return {
    decide(nodeId: string, key: string, explicitNow?: number): InspectorHistoryEditAction {
      const at = typeof explicitNow === 'number' && Number.isFinite(explicitNow) ? explicitNow : now();
      const result = classifyInspectorHistoryEdit(current, { nodeId, key, now: at }, windowMs);
      current = result.state;
      return result.action;
    },
    reset(): void {
      current = null;
    },
    peek(): InspectorHistoryGroupState | null {
      return current ? { ...current } : null;
    },
  };
}
