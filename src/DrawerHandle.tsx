import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";

/**
 * A drawer handle on a panel's inner edge, after ElevenLabs Studio (round 8): a thin rounded bar (3 x 36 px) that shows
 * when the pointer is on the edge. A click closes the panel; the handle stays at the edge, and a click there opens it
 * again. A drag resizes it, smoothed (the width eases toward the pointer, about 80 ms behind), between min and max;
 * dragged well past the minimum it closes, dragged back out it opens. Used by the board's left and right panels
 * (App.tsx) and the Studio's library (Studio.tsx).
 *
 * `side`: which side of its container the panel hangs from ("left": the handle is on its right edge). `at`: the
 * panel's outer edge, in px from that side of the container. The container is the window (`fixed`) or the nearest
 * positioned parent.
 */
export function DrawerHandle({
  side,
  at,
  open,
  width,
  min,
  max,
  onWidth,
  onOpen,
  preview,
  top = 0,
  bottom = 0,
  fixed = true,
  label,
  keyHint,
  className = "",
  style,
}: {
  side: "left" | "right";
  at: number;
  open: boolean;
  width: number;
  min: number;
  max: number;
  onWidth: (w: number) => void;
  onOpen: (open: boolean) => void;
  /** Paints a width while dragging without a React render (a CSS variable); onWidth keeps it when the drag settles. */
  preview?: (w: number) => void;
  top?: number;
  bottom?: number;
  fixed?: boolean;
  label: string;
  keyHint?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const [drag, setDrag] = useState(false);
  const live = useRef({ open, width, onWidth, onOpen, preview });
  live.current = { open, width, onWidth, onOpen, preview };
  const raf = useRef(0);
  /** The width being painted by a drag or a glide (null when none): kept on screen through React's renders. */
  const painted = useRef<number | null>(null);
  const me = useRef<HTMLDivElement>(null);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  // round 9: a render in the middle of a drag or glide (the panel opening) would put its stored width back for a
  // frame: paint the moving width again before the screen shows
  useLayoutEffect(() => {
    const w = painted.current;
    if (w == null || !live.current.preview) return;
    live.current.preview(w);
    if (me.current) me.current.style[side] = `${at + w - 6}px`;
  });

  /** Paint a width (any width from 0 up: below the minimum the panel is clipped, it never jumps). */
  const paint = (w: number) => {
    painted.current = w;
    live.current.preview?.(w);
    if (me.current) me.current.style[side] = `${at + w - 6}px`;
  };
  /** Glide the painted width to `to` (eased), then `done`. */
  const glide = (from: number, to: number, done: () => void) => {
    cancelAnimationFrame(raf.current);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t0 = performance.now();
    const ms = reduce ? 0 : Math.min(320, 140 + Math.abs(to - from) * 0.5);
    document.body.classList.add("dh-dragging");
    const tick = (now: number) => {
      const k = ms ? Math.min(1, (now - t0) / ms) : 1;
      const e = 1 - Math.pow(1 - k, 3);
      paint(from + (to - from) * e);
      if (k < 1) return void (raf.current = requestAnimationFrame(tick));
      done();
      requestAnimationFrame(() => {
        painted.current = null;
        if (me.current) me.current.style[side] = "";
        document.body.classList.remove("dh-dragging");
      });
    };
    raf.current = requestAnimationFrame(tick);
  };
  /** Close with a glide: the panel shrinks to nothing (clipped, never re-laid out smaller than its minimum), then shuts. */
  const close = (from: number) => {
    const L = live.current;
    if (!L.preview) return L.onOpen(false);
    const keep = Math.max(min, L.width);
    glide(from, 0, () => {
      painted.current = null;
      if (me.current) me.current.style[side] = "";
      // closed at once (no frame in between), then its stored width back on the variable for the next opening; a
      // panel whose closed state owns the variable ignores it (the Studio's library: preview skips while .no-lib)
      flushSync(() => (live.current.onOpen(false), live.current.onWidth(keep)));
      live.current.preview?.(keep);
    });
  };
  /** Open with a glide from nothing. */
  const openUp = () => {
    const L = live.current;
    if (!L.preview) return L.onOpen(true);
    const w = Math.max(min, L.width);
    paint(0);
    L.onOpen(true);
    glide(0, w, () => live.current.onWidth(w));
  };

  const down = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const el = ev.currentTarget;
    el.setPointerCapture(ev.pointerId);
    cancelAnimationFrame(raf.current);
    const x0 = ev.clientX;
    const sign = side === "left" ? 1 : -1;
    const w0 = live.current.open ? (painted.current ?? live.current.width) : 0;
    let moved = false;
    let target = w0;
    let cur = w0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(64, now - last);
      last = now;
      // eases toward the pointer: about 86% of the way in 80 ms
      cur += (target - cur) * (1 - Math.exp(-dt / 40));
      if (Math.abs(target - cur) < 0.5) cur = target;
      const L = live.current;
      if (L.preview) {
        // round 9: no breakpoint: below the minimum the panel keeps shrinking under the pointer, down to nothing
        if (!L.open && cur > 1) L.onOpen(true);
        paint(cur);
      } else if (cur < min - 32) {
        if (L.open) (L.onWidth(Math.max(min, w0)), L.onOpen(false));
      } else {
        if (!L.open) L.onOpen(true);
        L.onWidth(Math.round(Math.min(max, Math.max(min, cur))));
      }
      raf.current = requestAnimationFrame(step);
    };
    const mv = (e: PointerEvent) => {
      if (!moved && Math.abs(e.clientX - x0) < 3) return;
      if (!moved) {
        moved = true;
        setDrag(true);
        document.body.classList.add("resizing", "dh-dragging");
        last = performance.now();
        raf.current = requestAnimationFrame(step);
      }
      target = Math.min(max, Math.max(0, w0 + sign * (e.clientX - x0)));
    };
    const up = () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      cancelAnimationFrame(raf.current);
      setDrag(false);
      document.body.classList.remove("resizing");
      if (!moved) {
        document.body.classList.remove("dh-dragging");
        return live.current.open ? close(live.current.width) : openUp();
      }
      const L = live.current;
      if (!L.preview) {
        document.body.classList.remove("dh-dragging");
        if (target >= min - 32 && target < min) L.onWidth(min);
        return;
      }
      // let go: under half the minimum it glides shut, else it glides to where the pointer was (at least the minimum)
      if (target < min * 0.5) return close(cur);
      const to = Math.round(Math.min(max, Math.max(min, target)));
      glide(cur, to, () => live.current.onWidth(to));
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  const edge = at + (open ? width : 0);
  const pos: CSSProperties = {
    position: fixed ? "fixed" : "absolute",
    [side]: edge - 6,
    top,
    bottom,
    ...style,
  };
  return (
    <div
      ref={me}
      className={`dh dh-${side}${open ? "" : " shut"}${drag ? " drag" : ""} ${className}`}
      style={pos}
      onPointerDown={down}
      onDoubleClick={(e) => e.stopPropagation()}
      role="separator"
      aria-orientation="vertical"
      aria-label={`${label}: drag to resize, click to ${open ? "close" : "open"}`}
      data-tip={open ? `Drag to resize, click to close${keyHint ? `  ${keyHint}` : ""}` : `Click to open${keyHint ? `  ${keyHint}` : ""}`}
    >
      <i />
    </div>
  );
}
