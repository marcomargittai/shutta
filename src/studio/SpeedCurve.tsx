/**
 * A clip's speed: Normal (one speed) or Curve (speed over the clip's length: a preset, or points you drag). The
 * picture and the clip's own sound follow it, the sound at its own pitch when Keep pitch is on; the clip's length
 * follows from the curve. Maths and presets: electron/warp.mjs (the export uses the same).
 */
import { useRef, useState, type ReactNode } from "react";
import type { Engine } from "./engine";
import { clamp, type Clip } from "./model";
import { applyCurve, curveAt, CURVES, scaleKeys, SPEED_MAX, SPEED_MIN } from "../../electron/warp.mjs";
import { localAt, useHead } from "./Keyframes";

type Pts = [number, number][];
/** The clip's own sound and cut-out (same film, same span, attached): they play at its speed too. */
const ownOf = (eng: Engine, c: Clip) => eng.edit.clips.filter((k) => k.attach === c.id && k.film === c.film && (k.kind === "audio" || k.alpha) && Math.abs(k.start - c.start) < 1e-3);
const follow = (eng: Engine, c: Clip, own: Clip[]) => {
  for (const k of own) {
    k.speed = c.speed;
    k.dur = c.dur;
    k.curve = c.curve && { ...c.curve, pts: c.curve.pts.map((p) => [...p] as [number, number]) };
    k.keepPitch = c.keepPitch;
    if (!k.curve) delete k.curve;
  }
  if (c.xin) c.xin = { ...c.xin, dur: Math.min(c.xin.dur, c.dur) };
};
/** One speed for the whole clip (its source part stays, its length follows). */
export function setSpeed(eng: Engine, c: Clip, v: number, live = false) {
  const run = () => {
    const own = ownOf(eng, c);
    const span = c.dur * (c.speed ?? 1);
    delete c.curve;
    c.speed = Math.abs(v - 1) < 1e-4 ? undefined : v;
    const was = c.dur;
    c.dur = Math.max(1 / 30, Math.min(span / v, (eng.sourceDur(c) - c.in) / v));
    scaleKeys(c, c.dur / was);
    follow(eng, c, own);
    eng.label = `${c.name} at ${+v.toFixed(2)}×`;
  };
  if (live) eng.live(run);
  else eng.change(run);
}
function setCurve(eng: Engine, c: Clip, pts: Pts | null, name: string | undefined, live: boolean) {
  const run = () => {
    const own = ownOf(eng, c);
    applyCurve(c, pts, name, eng.sourceDur(c));
    follow(eng, c, own);
    eng.label = pts ? `${name ?? "A speed curve"} on ${c.name}` : `One speed on ${c.name}`;
  };
  if (live) eng.live(run);
  else eng.change(run);
}

const CHIPS = [0.25, 0.5, 1, 1.5, 2, 4];
/** The Speed section: Normal / Curve, then that mode's controls, and Keep pitch. `row` draws a setting row. */
export function SpeedPanel({ eng, c, row }: { eng: Engine; c: Clip; row: (p: { label: string; value: number; min: number; max: number; step: number; def: number; fmt: (v: number) => string; onLive: (v: number) => void; onDone: () => void }) => ReactNode }) {
  const [mode, setMode] = useState<"normal" | "curve">(c.curve ? "curve" : "normal");
  const curve = mode === "curve";
  const sp = c.speed ?? 1;
  return (
    <div className="sc">
      <div className="el-seg" role="tablist">
        <button role="tab" aria-selected={!curve} className={!curve ? "on" : ""} onClick={() => (setMode("normal"), c.curve && setSpeed(eng, c, Math.round(sp * 100) / 100))}>
          Normal
        </button>
        <button role="tab" aria-selected={curve} className={curve ? "on" : ""} onClick={() => setMode("curve")}>
          Curve
        </button>
      </div>
      {!curve ? (
        <>
          <div className="st-seg">
            {CHIPS.map((v) => (
              <button key={v} className={Math.abs(sp - v) < 1e-3 ? "on" : ""} onClick={() => setSpeed(eng, c, v)}>
                {v}×
              </button>
            ))}
          </div>
          {row({ label: "Speed", value: sp, min: 0.1, max: 8, step: 0.05, def: 1, fmt: (v) => `${v.toFixed(2)} x`, onLive: (v) => setSpeed(eng, c, v, true), onDone: () => eng.settle(`${c.name} at ${+(c.speed ?? 1).toFixed(2)}×`) })}
        </>
      ) : (
        <>
          <div className="sc-presets">
            <button className={!c.curve ? "on" : ""} onClick={() => c.curve && setCurve(eng, c, null, undefined, false)}>
              None
            </button>
            {Object.entries(CURVES).map(([n, pts]) => (
              <button key={n} className={c.curve?.name === n ? "on" : ""} onClick={() => setCurve(eng, c, pts.map((p) => [...p] as [number, number]), n, false)} title={n}>
                {n}
              </button>
            ))}
            <button className={c.curve && !c.curve.name ? "on" : ""} onClick={() => setCurve(eng, c, c.curve?.pts ?? [[0, sp], [0.5, sp], [1, sp]], undefined, false)} title="Your own points">
              Custom
            </button>
          </div>
          <CurveGraph eng={eng} c={c} />
          <div className="sc-meta">
            <span>{c.curve ? `${c.dur.toFixed(1)} s · ${(c.speed ?? 1).toFixed(2)}× on average` : "Pick a curve, or Custom to draw one"}</span>
          </div>
        </>
      )}
      <label className="el-field el-switch" title="Its sound keeps its pitch at other speeds (else it plays like tape)">
        <span className="el-field-l">Keep pitch</span>
        <input
          type="checkbox"
          role="switch"
          checked={!!c.keepPitch}
          onChange={(ev) =>
            eng.change(() => {
              const own = ownOf(eng, c);
              c.keepPitch = ev.target.checked || undefined;
              if (!c.keepPitch) delete c.keepPitch;
              follow(eng, c, own);
              eng.label = ev.target.checked ? `${c.name} keeps its pitch` : `${c.name} plays like tape`;
            })
          }
        />
      </label>
    </div>
  );
}

// speed on a log scale: 0.1 at the bottom, 1 in the middle, 10 at the top
const yOf = (s: number, h: number) => (1 - (Math.log10(clamp(s, SPEED_MIN, SPEED_MAX)) + 1) / 2) * h;
const sOf = (y: number, h: number) => 10 ** ((1 - y / h) * 2 - 1);

/** The curve as a graph: drag a point (up is faster), double-click the line to add one, double-click a point to take it out. */
function CurveGraph({ eng, c }: { eng: Engine; c: Clip }) {
  useHead(eng);
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(300);
  const [held, setHeld] = useState(-1);
  const H = 120,
    P = 8;
  const pts: Pts = c.curve?.pts ?? [
    [0, c.speed ?? 1],
    [1, c.speed ?? 1],
  ];
  const X = (x: number) => P + x * (w - 2 * P);
  const Y = (s: number) => P + yOf(s, H - 2 * P);
  const at = (e: React.PointerEvent | React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    if (Math.abs(r.width - w) > 1) setW(r.width);
    return { x: clamp((e.clientX - r.left - P) / (r.width - 2 * P), 0, 1), s: clamp(sOf(e.clientY - r.top - P, H - 2 * P), SPEED_MIN, SPEED_MAX) };
  };
  const put = (next: Pts, live: boolean) => setCurve(eng, c, next, undefined, live);
  const u = localAt(eng, c);
  const line = pts.map(([x, s]) => `${X(x).toFixed(1)},${Y(s).toFixed(1)}`).join(" ");
  return (
    <div
      className="sc-graph"
      ref={(el) => {
        ref.current = el;
        if (el && Math.abs(el.clientWidth - w) > 1) setW(el.clientWidth);
      }}
      onDoubleClick={(e) => {
        const p = at(e);
        const hit = pts.findIndex(([x, s]) => Math.abs(X(x) - X(p.x)) < 7 && Math.abs(Y(s) - Y(p.s)) < 7);
        if (hit > 0 && hit < pts.length - 1) put(pts.filter((_, i) => i !== hit), false);
        else if (hit < 0) put([...pts, [p.x, curveAt(pts, p.x)] as [number, number]].sort((a, b) => a[0] - b[0]), false);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const p = at(e);
        const i = pts.findIndex(([x, s]) => Math.abs(X(x) - X(p.x)) < 8 && Math.abs(Y(s) - Y(p.s)) < 10);
        if (i < 0) return;
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setHeld(i);
      }}
      onPointerMove={(e) => {
        if (held < 0) return;
        const p = at(e);
        const next = pts.map((q) => [...q] as [number, number]);
        const lo = held === 0 ? 0 : next[held - 1][0] + 0.02,
          hi = held === next.length - 1 ? 1 : next[held + 1][0] - 0.02;
        next[held] = [held === 0 ? 0 : held === next.length - 1 ? 1 : clamp(p.x, lo, hi), Math.round(p.s * 100) / 100];
        put(next, true);
      }}
      onPointerUp={() => {
        if (held < 0) return;
        setHeld(-1);
        eng.settle(`Speed curve on ${c.name}`);
      }}
      title="Drag a point: up is faster. Double-click to add or take out a point"
    >
      <svg viewBox={`0 0 ${w} ${H}`} preserveAspectRatio="none">
        <line className="sc-one" x1={P} x2={w - P} y1={Y(1)} y2={Y(1)} />
        <polygon className="sc-fill" points={`${X(0)},${Y(SPEED_MIN)} ${line} ${X(1)},${Y(SPEED_MIN)}`} />
        <polyline className="sc-line" points={line} />
        {u != null && c.dur > 0 ? <line className="sc-head" x1={X(u / c.dur)} x2={X(u / c.dur)} y1={P} y2={H - P} /> : null}
        {pts.map(([x, s], i) => (
          <circle key={i} className={`sc-pt${i === held ? " on" : ""}`} cx={X(x)} cy={Y(s)} r={4} />
        ))}
      </svg>
      <span className="sc-lab" style={{ right: 10, top: 4 }}>
        10×
      </span>
      <span className="sc-lab" style={{ right: 10, top: Y(1) - 16 }}>
        1×
      </span>
      <span className="sc-lab" style={{ right: 10, bottom: 4 }}>
        0.1×
      </span>
      {held >= 0 ? (
        <span className="sc-lab" style={{ left: clamp(X(pts[held][0]) + 8, 0, w - 40), top: clamp(Y(pts[held][1]) - 18, 0, H - 16), color: "var(--el-ink)" }}>
          {pts[held][1].toFixed(2)}×
        </span>
      ) : null}
    </div>
  );
}
