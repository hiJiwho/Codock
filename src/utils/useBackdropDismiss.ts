import { useCallback, useRef } from 'react';
import type React from 'react';

export interface BackdropDismissHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  onClick: (e: React.MouseEvent<HTMLElement>) => void;
}

/**
 * Dismisses a modal only when the pointer interaction BOTH started and clicked
 * directly on the backdrop element (e.target === e.currentTarget), preventing
 * accidental closes when dragging/selecting text from inside the modal onto
 * the backdrop (CDK-R63-06 / R63-CAND-04).
 */
export function useBackdropDismiss(
  onDismiss: () => void,
  enabled = true
): BackdropDismissHandlers {
  const startedOnBackdropRef = useRef(false);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    startedOnBackdropRef.current = e.target === e.currentTarget;
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) {
      startedOnBackdropRef.current = false;
    }
  }, []);

  const onPointerCancel = useCallback(() => {
    startedOnBackdropRef.current = false;
  }, []);

  const onClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const shouldDismiss =
        enabled && startedOnBackdropRef.current && e.target === e.currentTarget;
      startedOnBackdropRef.current = false;
      if (shouldDismiss) {
        onDismiss();
      }
    },
    [enabled, onDismiss]
  );

  return { onPointerDown, onPointerUp, onPointerCancel, onClick };
}
