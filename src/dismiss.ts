import { useEffect } from "react";

/**
 * Standard pop-up behaviour: while it is open, a click anywhere outside `inside` (a CSS selector for the pop-up and
 * the button that opens it) or Escape closes it. The click still does what it does; it only also closes the pop-up.
 */
export function useDismiss(open: boolean, inside: string, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const opener = openerNow();
    const down = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(inside)) return;
      againOnOpener(opener, e.target);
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

/**
 * The button a popup was opened by (round 9): every popup closes when that button is pressed again, instead of the
 * press closing it and the click opening it once more. `openerNow()` at the popup's mount; `againOnOpener` in its
 * outside-press handler.
 */
let pressed: { el: Element; at: number } | null = null;
if (typeof window !== "undefined")
  window.addEventListener(
    "pointerdown",
    (e) => {
      const b = (e.target as Element | null)?.closest?.("button, [role=button]");
      if (b) pressed = { el: b, at: performance.now() };
    },
    true,
  );
export function openerNow(): Element | null {
  return pressed && performance.now() - pressed.at < 600 ? pressed.el : null;
}
/** A press on the opener: eat the click that follows so the popup stays closed. Returns whether it was the opener. */
export function againOnOpener(opener: Element | null, target: EventTarget | null): boolean {
  if (!opener || !(target instanceof Node) || !opener.contains(target)) return false;
  const eat = (e: Event) => {
    if (!opener.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("click", eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", eat, true), 700);
  return true;
}
