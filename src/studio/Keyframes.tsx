/**
 * Keyframes on a clip's settings, and the setting row's number box. Every keyable setting row gets a diamond: click it
 * to set a keyframe at the playhead (filled on one, half between two, empty when the setting has none); the arrows
 * beside it jump to the previous and next one; a right-click on a filled diamond picks how it eases to the next key or
 * deletes it. With keys, the row shows and changes the value at the playhead. The maths is electron/warp.mjs.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Engine } from "./engine";
import { clamp, type Clip } from "./model";
import { removeKey, setKey, valueAt, type Ease } from "../../electron/warp.mjs";
import "./keyframes.css";

// ---------- the playhead, for rows that follow it ----------
const heads = new Set<() => void>();
let raf = 0;
const loop = () => {
  raf = heads.size ? requestAnimationFrame(loop) : 0;
  for (const f of heads) f();
};
/** Re-render when the engine's playhead moves (one shared frame loop for every row that asks). */
export function useHead(eng: Engine) {
  const [, set] = useState(0);
  useEffect(() => {
    let last = eng.head;
    const f = () => {
      if (last === eng.head) return;
      last = eng.head;
      set((x) => x + 1);
    };
    heads.add(f);
    if (!raf) raf = requestAnimationFrame(loop);
    return () => void heads.delete(f);
  }, [eng]);
  return eng.head;
}

/** Where the playhead is in the clip (seconds from its start), or null when it is not on the clip. */
export const localAt = (eng: Engine, c: Clip) => {
  const u = eng.head - c.start;
  return u >= -1e-4 && u <= c.dur + 1e-4 ? clamp(u, 0, c.dur) : null;
};
const ON = 0.5 / 30;

/**
 * A keyable setting: the value to show (at the playhead when it has keys), the setter to use (a key at the playhead
 * when it has keys, else the clip's own value), and the diamond. `to`/`from` map the stored value to the row's (dB).
 */
export function useKeyed(eng: Engine, c: Clip | undefined, prop: string | undefined, value: number, set: (v: number) => void, map?: { to: (v: number) => number; from: (v: number) => number }) {
  useHead(eng);
  if (!c || !prop) return { value, set, diamond: null };
  const ks = c.keys?.[prop];
  const u = localAt(eng, c);
  if (!ks?.length) return { value, set, diamond: <KeyDiamond eng={eng} c={c} prop={prop} value={map ? map.from(value) : value} /> };
  const at = u ?? clamp(eng.head - c.start, 0, c.dur);
  const v = valueAt(c, prop, at);
  return {
    value: map ? map.to(v) : v,
    set: (x: number) => setKey(c, prop, Math.round(at * 30) / 30, map ? map.from(x) : x),
    diamond: <KeyDiamond eng={eng} c={c} prop={prop} value={v} />,
  };
}

const EASE_NAMES: [Ease, string][] = [
  ["linear", "Linear"],
  ["ease", "Ease in and out"],
  ["in", "Ease in"],
  ["out", "Ease out"],
];

/** The diamond of one setting, with the arrows to the keys before and after the playhead when it has any. */
export function KeyDiamond({ eng, c, prop, value }: { eng: Engine; c: Clip; prop: string; value: number }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const ks = c.keys?.[prop] ?? [];
  const u = localAt(eng, c);
  const on = u != null ? ks.find((k) => Math.abs(k.t - u) < ON) : undefined;
  const between = !on && u != null && ks.length > 1 && u > ks[0].t && u < ks[ks.length - 1].t;
  const prev = u != null ? [...ks].reverse().find((k) => k.t < u - ON) : undefined;
  const next = u != null ? ks.find((k) => k.t > u + ON) : ks[0];
  const name = prop.split(".").pop();
  const toggle = () => {
    if (u == null) return;
    const t = Math.round(u * 30) / 30;
    eng.change(() => {
      if (on) removeKey(c, prop, on.t);
      else setKey(c, prop, t, value);
      eng.label = on ? `Took a keyframe off ${c.name}` : `Keyframe on ${c.name}`;
    });
  };
  return (
    <span className={`kf${ks.length ? " has" : ""}`}>
      {ks.length ? (
        <button className="kf-jump" disabled={!prev} onClick={() => prev && eng.seek(c.start + prev.t)} title="Previous keyframe" aria-label="Previous keyframe">
          <svg viewBox="0 0 10 10"><path d="M6.5 2 3.5 5l3 3" /></svg>
        </button>
      ) : null}
      <button
        className={`kf-d${on ? " on" : between ? " mid" : ""}`}
        disabled={u == null}
        onClick={toggle}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (on) setMenu({ x: e.clientX, y: e.clientY });
        }}
        title={u == null ? "Move the playhead onto the clip to set a keyframe" : on ? `Keyframe on ${name}\nClick to remove, right-click to ease` : `Set a keyframe on ${name} here`}
        aria-label={on ? "Remove the keyframe" : "Set a keyframe"}
        aria-pressed={!!on}
      >
        <svg viewBox="0 0 12 12">
          <path className="kf-out" d="M6 1.5 10.5 6 6 10.5 1.5 6Z" />
          <path className="kf-half" d="M6 1.5 6 10.5 1.5 6Z" />
        </svg>
      </button>
      {ks.length ? (
        <button className="kf-jump" disabled={!next} onClick={() => next && eng.seek(c.start + next.t)} title="Next keyframe" aria-label="Next keyframe">
          <svg viewBox="0 0 10 10"><path d="M3.5 2 6.5 5l-3 3" /></svg>
        </button>
      ) : null}
      {menu && on ? (
        <KeyMenu
          at={menu}
          close={() => setMenu(null)}
          ease={on.ease ?? "linear"}
          pick={(e) => eng.change(() => ((on.ease = e === "linear" ? undefined : e), (eng.label = `Keyframe eases on ${c.name}`)))}
          remove={() => eng.change(() => (removeKey(c, prop, on.t), (eng.label = `Took a keyframe off ${c.name}`)))}
        />
      ) : null}
    </span>
  );
}

function KeyMenu({ at, close, ease, pick, remove }: { at: { x: number; y: number }; close: () => void; ease: Ease; pick: (e: Ease) => void; remove: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: at.x, y: at.y, ok: false });
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.max(8, Math.min(at.x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(at.y, innerHeight - r.height - 8)), ok: true });
  }, [at]);
  useEffect(() => {
    const out = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), close());
    addEventListener("pointerdown", out, true);
    addEventListener("keydown", esc, true);
    return () => (removeEventListener("pointerdown", out, true), removeEventListener("keydown", esc, true));
  }, [close]);
  const row = (label: string, on: boolean, run: () => void, danger = false) => (
    <button role="menuitem" className={danger ? "danger" : ""} onClick={() => (close(), run())}>
      <span className="st-mi">
        <i className="st-mi-ic">{on ? <svg viewBox="0 0 18 18" width="16" height="16"><path d="M4 9.5 7.5 13 14 5.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg> : null}</i>
        {label}
      </span>
      <span className="el-mi-key" />
    </button>
  );
  return createPortal(
    <div className="st-menu kf-menu" ref={ref} role="menu" style={{ position: "fixed", left: pos.x, top: pos.y, visibility: pos.ok ? undefined : "hidden" }} onContextMenu={(e) => e.preventDefault()}>
      <div className="el-menu-head">To the next keyframe</div>
      {EASE_NAMES.map(([e, n]) => row(n, ease === e, () => pick(e)))}
      <hr />
      {row("Delete keyframe", false, remove, true)}
    </div>,
    document.body,
  );
}

// ---------- the number box ----------
const numOf = (s: string) => {
  const m = s.replace(",", ".").match(/[-+]?\d*\.?\d+/);
  return m ? parseFloat(m[0]) : NaN;
};
/**
 * The value of a row as a number box with its unit ("100 %", "1.0 x", "0 °"): type a number, ↑ ↓ step it (⇧ by ten),
 * drag across it to scrub. Reads the row's own format both ways: the shown number is a straight line of the value.
 */
export function NumBox({ value, min, max, step, fmt, onLive, onDone }: { value: number; min: number; max: number; step: number; fmt: (v: number) => string; onLive: (v: number) => void; onDone: () => void }) {
  const [txt, setTxt] = useState<string | null>(null);
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  // the format as a line: shown = a * value + b (read off two points inside the range, clear of "Off" at the ends)
  const p = min + (max - min) * 0.25,
    q = min + (max - min) * 0.75;
  const fp = numOf(fmt(p)),
    fq = numOf(fmt(q));
  const a = (fq - fp) / (q - p || 1),
    b = fp - a * p;
  const ok = Number.isFinite(a) && Math.abs(a) > 1e-9 && Number.isFinite(b);
  const shown = fmt(value);
  const parts = shown.match(/^([^\d+-.]*)([-+]?\d*\.?\d+)(.*)$/);
  const unit = parts ? parts[3].trim() : "";
  const clampV = (v: number) => clamp(Math.round((v - min) / step) * step + min, min, max);
  const commit = () => {
    if (txt != null && ok) {
      const n = numOf(txt);
      if (Number.isFinite(n)) onLive(clampV((n - b) / a));
      else if (/^off$/i.test(txt.trim())) onLive(min);
      onDone();
    }
    setTxt(null);
  };
  return (
    <span
      className={`kf-num${txt != null ? " typing" : ""}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (txt != null || e.button !== 0) return;
        e.preventDefault();
        drag.current = { x: e.clientX, v: value, moved: false };
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          /* a synthetic pointer */
        }
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved && Math.abs(dx) < 3) return;
        d.moved = true;
        onLive(clampV(d.v + Math.round(dx / 2) * step * (e.shiftKey ? 10 : 1)));
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moved) onDone();
        else if (ok) setTxt(parts ? parts[2] : String(value));
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      title="Type a value, or drag across it"
    >
      {txt != null ? (
        <input
          autoFocus
          value={txt}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setTxt(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            else if (e.key === "Escape") setTxt(null);
            else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const n = clampV(value + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
              onLive(n);
              onDone();
              const m = fmt(n).match(/[-+]?\d*\.?\d+/);
              setTxt(m ? m[0] : String(n));
            }
          }}
          aria-label="Value"
        />
      ) : (
        <span className="kf-v">{parts ? `${parts[1]}${parts[2]}` : shown}</span>
      )}
      {unit ? <span className="kf-u">{unit}</span> : null}
    </span>
  );
}

/** The small reset arrow of a section header. */
export function ResetArrow({ onReset, label }: { onReset: () => void; label: string }) {
  return (
    <span
      role="button"
      tabIndex={0}
      className="kf-reset"
      title={`Reset ${label.toLowerCase()}`}
      aria-label={`Reset ${label.toLowerCase()}`}
      onClick={(e) => (e.stopPropagation(), onReset())}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.stopPropagation(), e.preventDefault(), onReset())}
    >
      <svg viewBox="0 0 18 18" width="14" height="14">
        <path d="M4 8.5a5 5 0 1 1 1.6 3.7M4 4.5v4h4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
