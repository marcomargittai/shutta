import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { PenArt } from "./PenArt";
import "./draw.css";

/**
 * The living pen (round 8, D1 and D2). It lives in a corner of the window (the Studio's: just above the timeline on
 * the right; the board's: above settings and ?), a small lit pen that breathes, blinks and looks at the pointer when
 * it comes near. Hover it a moment (or click it) and it is picked up: it lifts, leans toward the pointer and becomes
 * the cursor (src/draw/Pencil.tsx draws the pen in your hand), and its corner keeps a faint outline of where it lives.
 * It goes back with a short flight to its spot when the pointer comes back to the corner after leaving it, on a
 * right-click anywhere, or when the host turns the pen off (Esc, V).
 *
 *   <LivingPen on={drawing} setOn={setDrawing} spot={() => rectOfTheCorner} />
 *
 * spot gives the box it lives in (client pixels, about 60 by 60), read every frame so it follows panels opening.
 */
const SIZE = 60;
/** The tip's place in the box at rest, and the pen's lean and size there. */
const TIP = { x: 17, y: 53 };
const LEAN = 38;
const REST = 1.3;
const DWELL = 170;

/** Whether a popup, menu or dialog lies over the pen's corner (then it hides under it). */
const POPUPS = ".pop, [role=menu], [role=dialog], [role=listbox], .st-menu, .modal, .viewer, .player, .ait-pop, .lm-pill, .stx-export-menu, .cp-float";
function coveredBy(home: HTMLElement): boolean {
  const pen = home.getBoundingClientRect();
  if (pen.width < 2) return false;
  for (const el of document.querySelectorAll<HTMLElement>(POPUPS)) {
    if (home.contains(el) || el.contains(home)) continue;
    // the Studio is a dialog the size of the window: it is where this pen lives, not a popup over it
    if (el.classList.contains("studio")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (r.right > pen.left + 8 && r.left < pen.right - 8 && r.bottom > pen.top + 8 && r.top < pen.bottom - 8) {
      const cs = getComputedStyle(el);
      if (cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05) return true;
    }
  }
  return false;
}

export function LivingPen({ on, setOn, spot, hidden, label = "Draw  C" }: { on: boolean; setOn: (on: boolean) => void; spot: () => DOMRect | null; hidden?: boolean; label?: string }) {
  const home = useRef<HTMLDivElement>(null);
  const fly = useRef<HTMLDivElement>(null);
  const cb = useRef({ on, setOn, spot });
  cb.current = { on, setOn, spot };
  /** what the pointer and the pen are doing, kept out of React (the loop below draws it) */
  const st = useRef({ x: -1e4, y: -1e4, armed: false, near: false, dwell: 0, rx: 0, ry: 0, rz: 0, lx: 0, ly: 0, flying: 0, angle: 0, was: on, box: null as DOMRect | null, el: null as HTMLDivElement | null, tick: 0, covered: false });

  // the loop: follow the spot, lean and look toward the pointer, and the flight home
  useEffect(() => {
    if (hidden) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let raf = 0,
      last = performance.now();
    const s = st.current;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const h = home.current;
      const r = cb.current.spot();
      if (!h) return;
      // a new corner element (the pen was hidden and shown again, e.g. the Studio opened and closed): place it anew
      if (s.el !== h) ((s.el = h), (s.box = null));
      // a popup or menu over its corner covers the pen, never the other way round
      if (++s.tick % 8 === 0) s.covered = coveredBy(h);
      if (s.covered && !cb.current.on) {
        h.style.visibility = "hidden";
        return;
      }
      // the pen lives low on the screen: a spot near the top means its corner is not really there
      if (!r || r.width < 2 || r.top < 100) {
        h.style.visibility = "hidden";
        s.box = null;
        return;
      }
      h.style.visibility = "";
      const left = Math.round(r.right - SIZE),
        top = Math.round(r.bottom - SIZE);
      if (!s.box || s.box.left !== left || s.box.top !== top) {
        h.style.transform = `translate3d(${left}px, ${top}px, 0)`;
        s.box = new DOMRect(left, top, SIZE, SIZE);
      }
      // lean toward the pointer when it comes near (and look at it)
      const cx = left + SIZE / 2,
        cy = top + SIZE / 2;
      const dx = s.x - cx,
        dy = s.y - cy;
      const d = Math.hypot(dx, dy);
      const pull = reduce || cb.current.on ? 0 : Math.max(0, 1 - d / 260);
      const k = 1 - Math.exp(-dt * 10);
      s.ry += (Math.max(-28, Math.min(28, (dx / 6) * pull)) - s.ry) * k;
      s.rx += (Math.max(-24, Math.min(24, (-dy / 6) * pull)) - s.rx) * k;
      s.rz += ((s.near ? Math.max(-14, Math.min(14, dx / 5)) : 0) - s.rz) * k;
      const look = Math.min(1, d / 120);
      s.lx += ((d > 1 && pull > 0 ? (dx / d) * 0.55 * look : 0) - s.lx) * k;
      s.ly += ((d > 1 && pull > 0 ? (dy / d) * 0.5 * look : 0) - s.ly) * k;
      h.style.setProperty("--rx", `${s.rx.toFixed(2)}deg`);
      h.style.setProperty("--ry", `${s.ry.toFixed(2)}deg`);
      h.style.setProperty("--rz", `${s.rz.toFixed(2)}deg`);
      h.style.setProperty("--lx", `${s.lx.toFixed(2)}px`);
      h.style.setProperty("--ly", `${s.ly.toFixed(2)}px`);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [hidden]);

  // the pointer: hover picks the pen up, coming back to the corner puts it down, right-click puts it back
  useEffect(() => {
    if (hidden) return;
    const s = st.current;
    const inside = (x: number, y: number, pad: number) => !!s.box && x >= s.box.left - pad && x <= s.box.right + pad && y >= s.box.top - pad && y <= s.box.bottom + pad;
    const take = () => {
      window.clearTimeout(s.dwell);
      s.dwell = 0;
      if (cb.current.on) return;
      s.armed = false;
      cb.current.setOn(true);
    };
    const move = (e: PointerEvent) => {
      s.x = e.clientX;
      s.y = e.clientY;
      const inHome = inside(s.x, s.y, 0);
      if (!cb.current.on) {
        if (inHome !== s.near) home.current?.classList.toggle("near", inHome);
        s.near = inHome;
        if (inHome && !s.dwell && !s.flying && s.armed) s.dwell = window.setTimeout(take, DWELL);
        if (!inHome) {
          window.clearTimeout(s.dwell);
          s.dwell = 0;
          // after it was put back the pointer must leave the corner before a hover picks it up again
          if (!inside(s.x, s.y, 10)) s.armed = true;
        }
        return;
      }
      // the pen in your hand: keep its lean, for the flight home
      const a = document.querySelector<HTMLElement>(".dw-pencil:not(.off)")?.dataset.angle;
      if (a) s.angle = parseFloat(a) || 0;
      if (!inside(s.x, s.y, 18)) s.armed = true;
      else if (s.armed && inHome) cb.current.setOn(false);
    };
    const putBack = (e: Event) => {
      if (!cb.current.on) return;
      if (e.type === "pointerdown" && (e as PointerEvent).button !== 2) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "pointerdown") cb.current.setOn(false);
    };
    const ctx = (e: MouseEvent) => {
      if (!cb.current.on && !st.current.flying) return;
      e.preventDefault();
      e.stopPropagation();
      if (cb.current.on) cb.current.setOn(false);
    };
    s.armed = !inside(s.x, s.y, 10);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerdown", putBack, true);
    window.addEventListener("contextmenu", ctx, true);
    return () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerdown", putBack, true);
      window.removeEventListener("contextmenu", ctx, true);
      window.clearTimeout(s.dwell);
      s.dwell = 0;
    };
  }, [hidden]);

  // taken and put back: the flight home from wherever the pen is in your hand
  useEffect(() => {
    const s = st.current;
    const h = home.current;
    const wasOn = s.was;
    s.was = on;
    // a pen just taken or put back waits for the pointer to leave its corner before the corner reacts again
    const b0 = s.box;
    s.armed = !(b0 && s.x >= b0.left - 18 && s.x <= b0.right + 18 && s.y >= b0.top - 18 && s.y <= b0.bottom + 18);
    if (!h) return;
    h.classList.toggle("taken", on);
    h.classList.remove("near");
    s.near = false;
    if (on || !wasOn) return;
    const f = fly.current;
    const box = s.box;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const angle = s.angle;
    const from = { x: s.x, y: s.y };
    if (!f || !box || reduce || from.x < -1000 || Math.hypot(from.x - (box.left + TIP.x), from.y - (box.top + TIP.y)) < 12) {
      h.classList.remove("land");
      void h.offsetWidth;
      h.classList.add("land");
      return;
    }
    // a quick arc: up and over to the corner, turning back to its lean and growing to its size at rest
    h.classList.add("away");
    s.flying = 1;
    const to = { x: box.left + TIP.x, y: box.top + TIP.y };
    const lift = Math.min(160, 40 + Math.hypot(to.x - from.x, to.y - from.y) * 0.25);
    const c = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - lift };
    const a0 = angle + LEAN;
    // the short way round to its lean
    const turn = ((((LEAN - a0) % 360) + 540) % 360) - 180;
    const t0 = performance.now(),
      dur = Math.max(320, Math.min(560, 260 + Math.hypot(to.x - from.x, to.y - from.y) * 0.25));
    f.style.display = "block";
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      const x = (1 - e) * (1 - e) * from.x + 2 * (1 - e) * e * c.x + e * e * to.x;
      const y = (1 - e) * (1 - e) * from.y + 2 * (1 - e) * e * c.y + e * e * to.y;
      const a = a0 + turn * e + Math.sin(e * Math.PI) * 14;
      const k = 1 + (REST - 1) * e + Math.sin(e * Math.PI) * 0.12;
      f.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${a.toFixed(1)}deg) scale(${k.toFixed(3)})`;
      if (p < 1) raf = requestAnimationFrame(step);
      else {
        f.style.display = "none";
        s.flying = 0;
        h.classList.remove("away", "land");
        void h.offsetWidth;
        h.classList.add("land");
      }
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      f.style.display = "none";
      s.flying = 0;
      h.classList.remove("away");
    };
  }, [on]);

  if (hidden) return null;
  return createPortal(
    <>
      <div ref={home} className="lp-home" data-draw-ui="" data-draw-pen="" aria-hidden={on}>
        {/* where it lives: a faint outline while it is in your hand */}
        <svg className="lp-outline" width={SIZE} height={SIZE} viewBox={`${-TIP.x} ${-TIP.y} ${SIZE} ${SIZE}`} aria-hidden="true">
          <g transform={`rotate(${LEAN}) scale(${REST})`}>
            <path d="M0 0 L-1.4 -4.1 L-4.5 -12.3 L-4.5 -44 Q-4.5 -46.4 -2.1 -46.4 L2.1 -46.4 Q4.5 -46.4 4.5 -44 L4.5 -12.3 L1.4 -4.1 Z" />
          </g>
        </svg>
        <span className="lp-shadow" />
        <button
          className="lp-pen"
          aria-label={label.replace(/\s{2,}.*/, "")}
          aria-keyshortcuts="C"
          tabIndex={on ? -1 : 0}
          onClick={() => (cb.current.on ? undefined : (window.clearTimeout(st.current.dwell), (st.current.dwell = 0), (st.current.armed = false), setOn(true)))}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setOn(!on))}
        >
          <span className="lp-3d">
            <span className="lp-bob">
              <svg width={SIZE} height={SIZE} viewBox={`${-TIP.x} ${-TIP.y} ${SIZE} ${SIZE}`} aria-hidden="true">
                <g transform={`rotate(${LEAN}) scale(${REST})`}>
                  <PenArt />
                </g>
              </svg>
            </span>
          </span>
        </button>
      </div>
      {/* the pen in flight back to its corner (tip at the origin, like the cursor) */}
      <div ref={fly} className="lp-fly" aria-hidden="true">
        <svg width="48" height="48" viewBox="-24 -46 48 48">
          <PenArt />
        </svg>
      </div>
    </>,
    document.body,
  );
}
