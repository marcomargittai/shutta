import { useEffect, useRef } from "react";
import { PenArt } from "./PenArt";

/**
 * The Draw tool's cursor: a slim pen whose red tip sits exactly on the pointer (round 5, D2). It is alive: it leans
 * against the direction it moves (the body trails the tip), swings like it has weight (an underdamped spring on its
 * angle, kicked by the pointer's acceleration), spins once when flicked fast, dips a little while pressed, and rights
 * itself when the pointer rests. One element moved by a CSS transform each frame (no React renders while moving);
 * with reduced motion it simply follows the pointer, upright.
 */

/** How the pen behaves; exported so a test can read the state. */
export const PEN = { K: 240, C: 13, LEAN: 0.009, MAX: 78, KICK: 0.0011, SPIN_SPEED: 3600, SPIN_MS: 520, CALM: 1100 };

export type PenState = { x: number; y: number; px: number; py: number; vx: number; vy: number; th: number; w: number; spin0: number; dir: number; lastSpin: number; s: number; down: boolean; last: number; seen: boolean };

/** A pen at rest at x, y. */
export const penState = (x = -100, y = -100): PenState => ({ x, y, px: x, py: y, vx: 0, vy: 0, th: 0, w: 0, spin0: -1e9, dir: 1, lastSpin: -1e9, s: 1, down: false, last: 0, seen: x > -100 });
/** One frame of the pen's physics at time now (ms): the tip moves to the pointer (px, py). Its angle, spin included. */
export function penStep(s: PenState, now: number, reduce = false) {
  const dt = Math.min(0.034, Math.max(0.001, (now - s.last) / 1000));
  s.last = now;
  // the tip is the pointer
  const vx = (s.px - s.x) / dt,
    vy = (s.py - s.y) / dt;
  s.x = s.px;
  s.y = s.py;
  const k = 1 - Math.exp(-dt * 16);
  const ax = (vx - s.vx) * k;
  s.vx += ax;
  s.vy += (vy - s.vy) * k;
  if (reduce) return (s.th = 0);
  // The pen tries to hang upright against gravity: small moves lean it a little and it stays calm. Fast flicks
  // overpower that (centrifugal): the lean and the kick grow with the square of the speed, the spring gives way and
  // the swing hardly dies down while the hand is flying.
  const speed = Math.hypot(s.vx, s.vy);
  const fast = speed / PEN.CALM;
  const target = Math.max(-PEN.MAX, Math.min(PEN.MAX, -Math.sign(s.vx || s.vy) * (Math.abs(s.vx) * PEN.LEAN + fast * fast * 18 * (0.4 + (0.6 * Math.abs(s.vx)) / (speed || 1)))));
  const K = PEN.K / (1 + fast * 0.8);
  const C = PEN.C / (1 + fast * 0.6);
  const acc = K * (target - s.th) - C * s.w - (ax / dt) * PEN.KICK * (1 + fast * fast * 2);
  s.w += acc * dt;
  s.th = Math.max(-95, Math.min(95, s.th + s.w * dt));
  // a flick: one turn, in the direction of the flick
  if (Math.hypot(s.vx, s.vy) > PEN.SPIN_SPEED && now - s.lastSpin > 900) (s.spin0 = now), (s.lastSpin = now), (s.dir = s.vx < 0 ? -1 : 1);
  const p = (now - s.spin0) / PEN.SPIN_MS;
  const spin = p >= 0 && p < 1 ? s.dir * 360 * (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2) : 0;
  s.s += ((s.down ? 0.9 : 1) - s.s) * (1 - Math.exp(-dt * 22));
  return s.th + spin;
}
export const penTransform = (s: PenState, angle: number) => `translate3d(${s.x}px, ${s.y}px, 0) rotate(${angle.toFixed(2)}deg) scale(${s.s.toFixed(3)})`;

export function Pencil({ visible }: { visible: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const st = useRef<PenState>(penState());
  useEffect(() => {
    if (!visible) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const s = st.current;
    const move = (e: PointerEvent) => {
      s.px = e.clientX;
      s.py = e.clientY;
      if (!s.seen) (s.x = s.px), (s.y = s.py), (s.seen = true);
    };
    const down = () => (s.down = true);
    const up = () => (s.down = false);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    let raf = 0;
    s.last = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const a = penStep(s, now, reduce);
      const n = el.current;
      if (n) {
        n.style.transform = penTransform(s, a);
        n.style.opacity = s.seen ? "1" : "0";
        n.dataset.angle = a.toFixed(1);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
    };
  }, [visible]);
  return (
    <div ref={el} className={`dw-pencil${visible ? "" : " off"}`} aria-hidden="true">
      {/* drawn upright with the tip at 0,0, then leaned 38° to the right: the element turns about the tip */}
      <svg width="48" height="48" viewBox="-7 -43 48 48">
        <g transform="rotate(38)">
          <PenArt />
        </g>
      </svg>
    </div>
  );
}
