import { useEffect } from "react";

/**
 * Standard pop-up behaviour: while it is open, a click anywhere outside `inside` (a CSS selector for the pop-up and
 * the button that opens it) or Escape closes it. The click still does what it does; it only also closes the pop-up.
 */
export function useDismiss(open: boolean, inside: string, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(inside)) return;
      close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open, inside, close]);
}
