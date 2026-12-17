import { againOnOpener, openerNow } from "./dismiss";
import { useLayoutEffect, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Open pops, newest last: Esc closes the newest only (a submenu before its menu), and nothing under it. */
const open: (() => void)[] = [];
if (typeof window !== "undefined")
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !open.length) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      open[open.length - 1]();
    },
    true,
  );

/** Is a pop open? (the canvas leaves Esc to it) */
export const popOpen = () => open.length > 0;

/**
 * A menu or small panel that floats over everything: drawn on <body> (so no panel edge or overflow cuts it off),
 * kept fully inside the window, closed by a click outside it or by Esc. It takes no room where it opens, so nothing
 * moves. `at` is a point (a right-click) or a rect to open under (a button); `side: "right"` opens beside the rect
 * instead (a submenu). Clicks on `keep` (the button that opened it, say) do not count as outside.
 */
export function Pop({
  at,
  side = "below",
  align = "start",
  onClose,
  className = "menu",
  keep,
  children,
}: {
  at: { x: number; y: number } | DOMRect;
  side?: "below" | "right" | "above";
  align?: "start" | "end";
  onClose: () => void;
  className?: string;
  /** A selector for things a click on does not close it (its own button, a parent menu). */
  keep?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = Math.min(el.offsetHeight, window.innerHeight - 16);
    const m = 8;
    const W = window.innerWidth;
    const H = window.innerHeight;
    let left: number;
    let top: number;
    if ("width" in at) {
      if (side === "right") {
        left = at.right + 4;
        top = at.top - 4;
        // no room on the right: the other side
        if (left + w > W - m) left = at.left - 4 - w;
      } else {
        left = align === "end" ? at.right - w : at.left;
        top = side === "above" ? at.top - 6 - h : at.bottom + 6;
        // no room below: above (and the other way round)
        if (side !== "above" && top + h > H - m && at.top - 6 - h >= m) top = at.top - 6 - h;
        if (side === "above" && top < m) top = at.bottom + 6;
      }
    } else {
      left = at.x;
      top = at.y;
      if (left + w > W - m) left = at.x - w;
      if (top + h > H - m) top = at.y - h;
    }
    setPos({ left: Math.round(Math.max(m, Math.min(left, W - m - w))), top: Math.round(Math.max(m, Math.min(top, H - m - h))) });
  }, [at, side, align, children]);
  useEffect(() => {
    const me = () => close.current();
    open.push(me);
    const opener = openerNow();
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      // inside it, inside another pop (its submenu), or on what opened it
      if (box.current?.contains(t) || t.closest?.(".pop") || (keep && t.closest?.(keep))) return;
      close.current();
      // round 9: a press on the button that opened it closes it for good (its click must not open it again)
      if (!againOnOpener(opener, t)) {
        const trigger = t.closest?.("button, [role=button]");
        if (trigger && touches(trigger.getBoundingClientRect(), at)) swallowClick(trigger);
      }
    };
    const away = () => close.current();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("resize", away);
    window.addEventListener("blur", away);
    return () => {
      open.splice(open.indexOf(me), 1);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("blur", away);
    };
  }, [keep]);
  return createPortal(
    <div
      ref={box}
      className={`${className} pop`}
      role="menu"
      // never taller than the window: a long menu scrolls inside it (round 5)
      style={{ position: "fixed", left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? undefined : "hidden", maxHeight: "calc(100vh - 16px)", overflowY: "auto" }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

/** Whether a button is the one a popup was opened from: the popup's anchor box lies on it. */
export function touches(b: DOMRect, at: DOMRect | { x: number; y: number } | null | undefined): boolean {
  if (!at) return false;
  const l = "left" in at ? at.left : at.x, t = "top" in at ? at.top : at.y;
  const r = "right" in at ? at.right : l, bt = "bottom" in at ? at.bottom : t;
  return r >= b.left - 2 && l <= b.right + 2 && bt >= b.top - 8 && t <= b.bottom + 8;
}
/** Eat the click that follows this press on `el`, so a toggle button closes its popup instead of opening it again. */
export function swallowClick(el: Element) {
  const eat = (e: Event) => {
    if (!el.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("click", eat, { capture: true, once: true });
  // a press that turns into no click (a drag away) must not eat a later one
  setTimeout(() => window.removeEventListener("click", eat, true), 600);
}
