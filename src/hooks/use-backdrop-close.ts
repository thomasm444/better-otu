"use client";

import { useCallback, useEffect, useRef } from "react";
import type { MouseEvent, PointerEvent } from "react";

/**
 * Returns backdrop event handlers that only call `onClose` when the primary
 * pointer press both started and ended directly on the backdrop element.
 *
 * Prevents accidentally dismissing a modal when selecting text inside it and
 * releasing the mouse button outside on the backdrop.
 */
export function useBackdropClose<T extends HTMLElement = HTMLDivElement>(
  onClose: () => void,
) {
  const pointerDownOnBackdropRef = useRef(false);
  const pointerUpOnBackdropRef = useRef(false);

  const onPointerDownCapture = useCallback((e: PointerEvent<T>) => {
    pointerDownOnBackdropRef.current =
      e.button === 0 && e.target === e.currentTarget;
    pointerUpOnBackdropRef.current = false;
  }, []);

  const onPointerUpCapture = useCallback((e: PointerEvent<T>) => {
    pointerUpOnBackdropRef.current = e.target === e.currentTarget;
  }, []);

  const onClick = useCallback(
    (e: MouseEvent<T>) => {
      const shouldClose =
        pointerDownOnBackdropRef.current &&
        pointerUpOnBackdropRef.current &&
        e.target === e.currentTarget;
      pointerDownOnBackdropRef.current = false;
      pointerUpOnBackdropRef.current = false;
      if (shouldClose) {
        onClose();
      }
    },
    [onClose],
  );

  return { onPointerDownCapture, onPointerUpCapture, onClick };
}

/**
 * Calls `onClose` when the user presses Escape while `enabled` is true.
 * Uses a ref for `onClose` so listeners do not re-register on re-render.
 */
export function useEscapeClose(onClose: () => void, enabled = true): void {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!enabled) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled]);
}
