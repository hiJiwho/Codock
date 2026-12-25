/**
 * Save button feedback & rapid-click toast cooldown helpers.
 */

export const SAVE_TOAST_COOLDOWN_MS = 1500;
export const SAVE_BUTTON_FEEDBACK_MS = 1500;

/**
 * Returns true when enough time has elapsed since the last save toast
 * so rapid clicking of the save button (or Ctrl+S spam) does not flood toasts.
 */
export function shouldEmitSaveToast(
  lastToastAt: number,
  now: number,
  cooldownMs: number = SAVE_TOAST_COOLDOWN_MS,
): boolean {
  if (!Number.isFinite(now)) return true;
  if (!Number.isFinite(lastToastAt) || lastToastAt <= 0 || now < lastToastAt) return true;
  const safeCooldown = Number.isFinite(cooldownMs) && cooldownMs >= 0 ? cooldownMs : SAVE_TOAST_COOLDOWN_MS;
  return now - lastToastAt >= safeCooldown;
}

export function formatLocalSaveToastMessage(retriedAfterCleanup?: boolean): string {
  return retriedAfterCleanup
    ? '임시 백업을 정리한 뒤 브라우저 로컬 스토리지에 저장했습니다.'
    : '프로젝트를 저장했습니다. (브라우저 로컬 스토리지)';
}
