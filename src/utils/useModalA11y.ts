import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const activeModalStack: Array<RefObject<HTMLElement | null>> = [];

export function isEscapeKey(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'keyCode'>,
): boolean {
  return (
    e.key === 'Escape' ||
    e.key === 'Esc' ||
    e.code === 'Escape' ||
    e.keyCode === 27
  );
}

function pruneDisconnectedModals(): void {
  for (let i = activeModalStack.length - 1; i >= 0; i -= 1) {
    const el = activeModalStack[i]?.current;
    if (!el || !el.isConnected) {
      activeModalStack.splice(i, 1);
    }
  }
}

export function isTopActiveModal(
  dialogRef: RefObject<HTMLElement | null>,
): boolean {
  pruneDisconnectedModals();
  return (
    activeModalStack.length === 0 ||
    activeModalStack[activeModalStack.length - 1] === dialogRef
  );
}

function getVisibleFocusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    // CDK-R61-06: exclude negative-tabindex native controls (e.g., <button tabindex="-1">) from Tab wrap order
    if (el.getAttribute('tabindex') === '-1' || (typeof el.tabIndex === 'number' && el.tabIndex < 0)) return false;
    // CDK-R60-06: skip controls disabled via ancestor <fieldset disabled> as well as own disabled attr
    if (typeof el.matches === 'function' && el.matches(':disabled')) return false;
    if (el.closest('[inert], [aria-hidden="true"]')) return false;
    // CDK-R61-06: walk ancestors for display:none / visibility:hidden so position:fixed inside hidden containers is skipped
    const hasComputedStyle = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function';
    if (hasComputedStyle) {
      let cur: HTMLElement | null = el;
      while (cur) {
        const st = window.getComputedStyle(cur);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        cur = cur.parentElement;
      }
    }
    if (el === document.activeElement) return true;
    const style = hasComputedStyle ? window.getComputedStyle(el) : null;
    return el.offsetParent !== null || style?.position === 'fixed';
  });
}

/**
 * Shared accessibility hook for Codock Studio modal dialogs (Track H-2 / Track P-3):
 * - Traps Tab / Shift+Tab keyboard focus inside `dialogRef`
 * - Closes dialog on Escape key
 * - Restores keyboard focus to the triggering element on unmount/close
 * - Uses a ref for `onClose` so re-renders inside dialogs never reset focus
 */
export function useModalA11y(
  dialogRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  active = true,
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active) return;
    pruneDisconnectedModals();
    const existingIdx = activeModalStack.indexOf(dialogRef);
    if (existingIdx >= 0) activeModalStack.splice(existingIdx, 1);
    activeModalStack.push(dialogRef);
    const prevFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      const focusables = getVisibleFocusables(dialog);
      const target = focusables[0] ?? dialog;
      try {
        target.focus();
      } catch {
        // Ignore non-focusable fallback in headless/test environments
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      pruneDisconnectedModals();
      if (activeModalStack[activeModalStack.length - 1] !== dialogRef) return;
      if (isEscapeKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = getVisibleFocusables(dialogRef.current);
      if (focusables.length === 0) {
        e.preventDefault();
        try {
          dialogRef.current.focus();
        } catch {
          // Ignore non-focusable fallback in headless/test environments
        }
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (!activeEl || activeEl === first || !dialogRef.current.contains(activeEl)) {
          e.preventDefault();
          try {
            last.focus();
          } catch {
            // Ignore non-focusable fallback in detached/test environments
          }
        }
      } else if (!activeEl || activeEl === last || !dialogRef.current.contains(activeEl)) {
        e.preventDefault();
        try {
          first.focus();
        } catch {
          // Ignore non-focusable fallback in detached/test environments
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      // CDK-R49-07: evaluate top-modal status BEFORE pruning disconnected DOM nodes
      // (in React 18+, the modal node is detached before passive useEffect cleanup runs).
      const wasTopModal = activeModalStack[activeModalStack.length - 1] === dialogRef;
      const idx = activeModalStack.lastIndexOf(dialogRef);
      if (idx >= 0) activeModalStack.splice(idx, 1);
      pruneDisconnectedModals();
      window.removeEventListener('keydown', handleKeyDown, true);
      const focusFallbackTop = () => {
        const fallbackTop = activeModalStack[activeModalStack.length - 1]?.current;
        if (fallbackTop && fallbackTop.isConnected) {
          try {
            const firstFocusable = getVisibleFocusables(fallbackTop)[0];
            if (firstFocusable) firstFocusable.focus();
            else fallbackTop.focus();
          } catch {
            // Ignore fallback focus error
          }
        }
      };
      const isFocusTargetUsable = (el: HTMLElement): boolean => {
        if (el.hasAttribute?.('disabled')) return false;
        if (typeof el.matches === 'function' && el.matches(':disabled')) return false;
        if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
          // CDK-R60-06: walk ancestors so display:none on a parent falls back to top stacked modal
          let cur: HTMLElement | null = el;
          while (cur) {
            const style = window.getComputedStyle(cur);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
            cur = cur.parentElement;
          }
        }
        return true;
      };
      if (wasTopModal && prevFocus && prevFocus.isConnected) {
        if (prevFocus !== document.body && !prevFocus.closest?.('[inert], [aria-hidden="true"]') && isFocusTargetUsable(prevFocus)) {
          try {
            prevFocus.focus();
          } catch {
            // Ignore focus restoration error
          }
        } else if (activeModalStack.length > 0) {
          focusFallbackTop();
        }
      } else if (wasTopModal && activeModalStack.length > 0) {
        focusFallbackTop();
      }
    };
  }, [active, dialogRef]);
}
