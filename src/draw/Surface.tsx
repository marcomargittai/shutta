import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil } from "./Pencil";
import { quickJoin, strokeD, type Stroke } from "./ink";
import "./draw.css";

/**
 * Where the Draw tool draws (round 5, D3): over any number of zones on screen (the Studio's picture, its timeline, the
 * board), it takes the pointer before anything under it (a capture listener on the window), draws the live stroke in
 * red over everything, shows the living pencil in place of the cursor while over a zone, and hands each finished
 * stroke (client pixels) to its owner, who keeps it in its own space. Controls marked `data-draw-ui` (the prompt pill,
 * the Draw button) keep working as usual.
 */

/** accept: whether a press on this element (inside the zone's rectangle) draws, e.g. not on the board's floating panels. */
export type Zone = { id: string; el: { getBoundingClientRect(): DOMRect } | null | undefined; accept?: (target: Element) => boolean };
/** shift: the stroke was drawn holding Shift (it joins the open drawing). */
export type DoneStroke = { zone: string; pts: Stroke; rect: DOMRect; at: number; shift: boolean; /** when the pen went down (ms, Date.now()) */ t0?: number };

/** Where the usual cursor comes back while the pen is held: controls, fields, menus, the pen's own corner. */
const UI = "button, a, input, textarea, select, [contenteditable=true], [role=menu], [data-draw-ui], [data-pop], .menu, .st-menu";

const within = (r: DOMRect, x: number, y: number) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

export function DrawSurface({ on, zones, onStroke, children }: { on: boolean; zones: () => Zone[]; onStroke: (s: DoneStroke) => void; children?: React.ReactNode }) {
  const [live, setLive] = useState<Stroke | null>(null);
  const [over, setOver] = useState(false);
  const cb = useRef({ zones, onStroke });
  cb.current = { zones, onStroke };
  useEffect(() => {
    if (!on) return;
    let prev: { at: number; box: DOMRect } | null = null;
    let cur: { zone: string; rect: DOMRect; pts: number[]; id: number; shift: boolean; t0: number } | null = null;
    const zoneAt = (x: number, y: number, target: EventTarget | null) => {
      if (target instanceof Element && target.closest("[data-draw-ui], [data-pop], .menu")) return null;
      for (const z of cb.current.zones()) {
        if (!z.el) continue;
        const r = z.el.getBoundingClientRect();
        if (r.width > 2 && r.height > 2 && within(r, x, y) && (!z.accept || !(target instanceof Element) || z.accept(target))) return { id: z.id, rect: r };
      }
      return null;
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const z = zoneAt(e.clientX, e.clientY, e.target);
      if (!z) return;
      e.preventDefault();
      e.stopPropagation();
      (document.activeElement as HTMLElement | null)?.blur?.();
      cur = { zone: z.id, rect: z.rect, pts: [e.clientX, e.clientY], id: e.pointerId, shift: e.shiftKey, t0: Date.now() };
      setLive([e.clientX, e.clientY]);
    };
    const move = (e: PointerEvent) => {
      if (cur && e.pointerId === cur.id) {
        e.preventDefault();
        e.stopPropagation();
        const n = cur.pts.length;
        if (Math.hypot(e.clientX - cur.pts[n - 2], e.clientY - cur.pts[n - 1]) < 1.5) return;
        cur.pts.push(e.clientX, e.clientY);
        setLive([...cur.pts]);
        return;
      }
      // the pen is in your hand wherever you go; over buttons, fields and menus the arrow comes back
      setOver(!(e.target instanceof Element && e.target.closest(UI)));
    };
    const up = (e: PointerEvent) => {
      if (!cur || e.pointerId !== cur.id) return;
      e.preventDefault();
      e.stopPropagation();
      const done = cur;
      if (e.shiftKey) done.shift = true;
      // a quick second stroke next to the last one (a cross, an arrow's head) joins it, as if drawn with Shift
      if (quickJoin(prev, done.t0, done.pts[0], done.pts[1])) done.shift = true;
      const xs = done.pts.filter((_, i) => i % 2 === 0),
        ys = done.pts.filter((_, i) => i % 2 === 1);
      const box = new DOMRect(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      const was = done.shift && prev ? prev.box : null;
      prev = { at: Date.now(), box: was ? new DOMRect(Math.min(was.left, box.left), Math.min(was.top, box.top), Math.max(was.right, box.right) - Math.min(was.left, box.left), Math.max(was.bottom, box.bottom) - Math.min(was.top, box.top)) : box };
      cur = null;
      setLive(null);
      cb.current.onStroke({ zone: done.zone, pts: done.pts, rect: done.rect, at: Date.now(), shift: done.shift, t0: done.t0 });
    };
    // a drag that started in a zone must not also click, select or drag what is under it
    const swallow = (e: Event) => {
      if (cur) (e.preventDefault(), e.stopPropagation());
    };
    const opts = { capture: true, passive: false } as AddEventListenerOptions;
    window.addEventListener("pointerdown", down, opts);
    window.addEventListener("pointermove", move, opts);
    window.addEventListener("pointerup", up, opts);
    window.addEventListener("pointercancel", up, opts);
    window.addEventListener("click", swallow, true);
    window.addEventListener("dragstart", swallow, true);
    return () => {
      window.removeEventListener("pointerdown", down, opts);
      window.removeEventListener("pointermove", move, opts);
      window.removeEventListener("pointerup", up, opts);
      window.removeEventListener("pointercancel", up, opts);
      window.removeEventListener("click", swallow, true);
      window.removeEventListener("dragstart", swallow, true);
      setOver(false);
      setLive(null);
    };
  }, [on]);
  // the native cursor goes while the pencil stands in for it
  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle("dw-nocursor", on && (over || !!live));
    return () => el.classList.remove("dw-nocursor");
  }, [on, over, !!live]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!on) return null;
  return createPortal(
    <>
      <svg className="dw-live" aria-hidden="true">
        {live ? (
          <>
            <path d={strokeD(live)} className="under" />
            <path d={strokeD(live)} />
          </>
        ) : null}
      </svg>
      {children}
      <Pencil visible={over || !!live} />
    </>,
    document.body,
  );
}
