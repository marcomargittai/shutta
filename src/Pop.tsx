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
    const h = el.offsetHeight;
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
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      // inside it, inside another pop (its submenu), or on what opened it
      if (box.current?.contains(t) || t.closest?.(".pop") || (keep && t.closest?.(keep))) return;
      close.current();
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
      style={{ position: "fixed", left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? undefined : "hidden" }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}
