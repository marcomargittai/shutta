import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { copyText } from "./copy";
import "./colorpicker.css";

/*
 * One colour picker for the whole app: a saturation and brightness square, a hue slider (and alpha where it is
 * stored), the value as Hex, RGB or HSL, the Mac's eyedropper, the board's own colours and the recent ones.
 * It is a popover: Esc or a click outside closes it, it always stays inside the window, it never moves the layout.
 * While you drag, the colour shows live (onPreview); it is saved once when you let go (onChange), so one drag is
 * one undo step. Keys: arrows move the square and the sliders (Shift: by 10), Enter saves a typed value.
 */

type RGBA = { r: number; g: number; b: number; a: number };
type HSVA = { h: number; s: number; v: number; a: number };
type Mode = "hex" | "rgb" | "hsl";

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const hex2 = (x: number) => Math.round(clamp(x, 0, 255)).toString(16).padStart(2, "0");

/** Any CSS colour (#abc, #aabbcc, #aabbccdd, rgb(), hsl(), names) to RGBA; null when it is not a colour. */
export function parseColour(c: string | undefined | null): RGBA | null {
  if (!c) return null;
  const t = c.trim();
  const h = /^#?([0-9a-f]{3,8})$/i.exec(t)?.[1];
  if (h && [3, 4, 6, 8].includes(h.length)) {
    const full = h.length <= 4 ? [...h].map((x) => x + x).join("") : h;
    const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? Math.round((n(6) / 255) * 100) / 100 : 1 };
  }
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#010203";
  ctx.fillStyle = t;
  const out = String(ctx.fillStyle);
  if (out === "#010203" && !/^#?010203$/i.test(t)) return null;
  const m6 = /^#([0-9a-f]{6})$/i.exec(out);
  if (m6) return parseColour(out);
  const m = /rgba?\(([^)]+)\)/.exec(out);
  if (!m) return null;
  const [r, g, b, a = "1"] = m[1].split(",").map((x) => x.trim());
  return { r: +r, g: +g, b: +b, a: +a };
}

/** #rrggbb, or #rrggbbaa when it is not fully opaque. Upper case, like Figma. */
export function toHex({ r, g, b, a }: RGBA, withAlpha = true) {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}${withAlpha && a < 1 ? hex2(a * 255) : ""}`.toUpperCase();
}

function rgbToHsv({ r, g, b, a }: RGBA): HSVA {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const d = max - Math.min(R, G, B);
  let h = 0;
  if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: ((h * 60) + 360) % 360, s: max ? d / max : 0, v: max, a };
}
function hsvToRgb({ h, s, v, a }: HSVA): RGBA {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return { r: Math.round(f(5)), g: Math.round(f(3)), b: Math.round(f(1)), a };
}
export function rgbToHsl({ r, g, b }: RGBA) {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  if (d) h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return { h: Math.round(((h * 60) + 360) % 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}
function hslToRgb(h: number, s: number, l: number, a: number): RGBA {
  const S = s / 100;
  const L = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const A = S * Math.min(L, 1 - L);
  const f = (n: number) => Math.round((L - A * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))) * 255);
  return { r: f(0), g: f(8), b: f(4), a };
}

/* ----- Recent colours and the board's own, shared by every picker ----- */
const RECENT = "shutta:recent-colours";
function recent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string").slice(0, 16) : [];
  } catch {
    return [];
  }
}
function remember(hex: string) {
  const list = [hex, ...recent().filter((x) => x !== hex)].slice(0, 16);
  localStorage.setItem(RECENT, JSON.stringify(list));
}
let boardList: string[] = [];
/** The colours used on the open board (swatches, fills, text), kept up to date by the Details panel. */
export function setBoardColours(list: string[]) {
  boardList = list;
}

/** A colour on a checkerboard, so a see-through colour reads as see-through. */
export function Chip({ colour, className = "" }: { colour?: string; className?: string }) {
  return (
    <span className={`cpk-chip ${className}${colour ? "" : " none"}`}>
      <span style={colour ? { background: colour } : undefined} />
    </span>
  );
}

const Glyph = {
  drop: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.2 2.6l3.2 3.2-1.6 1.6-3.2-3.2zM9.4 5.4L3.6 11.2l-.6 2 2-.6 5.8-5.8" />
    </svg>
  ),
  copy: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" />
      <path d="M10.5 5.5V4A1.5 1.5 0 009 2.5H4A1.5 1.5 0 002.5 4v5A1.5 1.5 0 004 10.5h1.5" />
    </svg>
  ),
  check: (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  ),
};

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> };

export function ColorPicker({
  value,
  alpha = false,
  anchor,
  label,
  onPreview,
  onChange,
  onClose,
}: {
  /** The stored colour (any CSS colour); missing shows a neutral grey to start from. */
  value?: string;
  /** Offer an alpha slider: only where the colour can be stored with alpha. */
  alpha?: boolean;
  /** What opened it: the popover sits next to it, and a click on it does not count as outside. */
  anchor: HTMLElement;
  label?: string;
  /** While choosing (null: back to the stored colour). */
  onPreview?: (c: string | null) => void;
  /** Saved: once per drag, typed value, swatch or eyedropper pick. */
  onChange: (c: string) => void;
  onClose: () => void;
}) {
  const start = parseColour(value) ?? { r: 138, g: 138, b: 138, a: 1 };
  const [hsva, setHsva] = useState<HSVA>(() => rgbToHsv(start));
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("shutta:colour-mode") as Mode) || "hex");
  const [copied, setCopied] = useState(false);
  const [recents, setRecents] = useState(recent);
  const pop = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const rgba = hsvToRgb(hsva);
  const hex = toHex(rgba, alpha);
  // what is saved, and what shows; on close a preview that was never saved goes back
  const saved = useRef(value ? toHex(start, alpha) : "");
  const shown = useRef(saved.current);
  const later = useRef<number>(0);
  const cb = useRef({ onPreview, onChange, onClose });
  cb.current = { onPreview, onChange, onClose };

  const show = useCallback((next: HSVA) => {
    setHsva(next);
    const h = toHex(hsvToRgb(next), alpha);
    shown.current = h;
    cb.current.onPreview?.(h);
  }, [alpha]);
  const save = useCallback((h?: string) => {
    clearTimeout(later.current);
    const c = h ?? shown.current;
    if (!c || c === saved.current) return;
    saved.current = c;
    shown.current = c;
    cb.current.onChange(c);
    remember(c);
    setRecents(recent());
  }, []);
  /** Keyboard steps save a moment after the last key, so holding an arrow is one undo step. */
  const saveSoon = () => {
    clearTimeout(later.current);
    later.current = window.setTimeout(() => save(), 600);
  };
  const pick = (c: string) => {
    const p = parseColour(c);
    if (!p) return;
    const next = rgbToHsv(alpha ? p : { ...p, a: 1 });
    // a grey keeps the hue you were on, so the square does not jump to red
    if (!next.s || !next.v) next.h = hsva.h;
    show(next);
    save(toHex(hsvToRgb(next), alpha));
  };

  const close = useCallback(() => {
    if (later.current) save();
    if (shown.current !== saved.current) cb.current.onPreview?.(null);
    cb.current.onClose();
  }, [save]);

  // outside click and Esc close it; the click still does what it does
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (pop.current?.contains(t) || anchor.contains(t))) return;
      close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      close();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [anchor, close]);
  useEffect(() => () => clearTimeout(later.current), []);

  // Place it beside what opened it: left of it (it is usually in the right panel), else below, above, right; then
  // keep it fully inside the window. It follows the anchor when the panel scrolls or the window resizes.
  useLayoutEffect(() => {
    const place = () => {
      const el = pop.current;
      if (!el) return;
      const a = anchor.getBoundingClientRect();
      // from the right panel it opens beside the panel, not over it
      const panel = anchor.closest(".inspector")?.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const W = window.innerWidth;
      const H = window.innerHeight;
      const m = 8;
      const tries = [
        { left: (panel ? panel.left : a.left) - w - m, top: a.top - 8 },
        { left: a.left, top: a.bottom + m },
        { left: a.left, top: a.top - h - m },
        { left: a.right + m, top: a.top - 8 },
      ];
      const fits = (p: { left: number; top: number }) => p.left >= m && p.top >= m && p.left + w <= W - m && p.top + h <= H - m;
      const p = tries.find(fits) ?? tries[0];
      setAt({ left: clamp(p.left, m, Math.max(m, W - w - m)), top: clamp(p.top, m, Math.max(m, H - h - m)) });
    };
    place();
    const ro = new ResizeObserver(place);
    if (pop.current) ro.observe(pop.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor]);

  // the value field takes the keyboard at once: type a hex and press Enter
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    first.current?.select();
    return () => {
      // give the keyboard back to what opened it, if it was in here
      if (pop.current?.contains(document.activeElement)) anchor.focus?.();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- dragging on the square and the sliders: live, saved on release ----- */
  const drag = (e: React.PointerEvent<HTMLDivElement>, f: (x: number, y: number) => HSVA) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer the page did not see go down */
    }
    el.focus();
    const r = el.getBoundingClientRect();
    const at = (ev: { clientX: number; clientY: number }) => show(f(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1)));
    at(e);
    const move = (ev: PointerEvent) => at(ev);
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      save();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const keys = (e: React.KeyboardEvent, f: (dx: number, dy: number) => HSVA) => {
    const step = e.shiftKey ? 10 : 1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) {
      if (e.key === "Enter") save();
      return;
    }
    e.preventDefault();
    show(f(d[0], d[1]));
    saveSoon();
  };

  const dropper = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
  const eyedrop = async () => {
    if (!dropper) return;
    try {
      const r = await new dropper().open();
      pick(r.sRGBHex);
    } catch {
      /* cancelled with Esc */
    }
  };
  const nextMode = () => {
    const m: Mode = mode === "hex" ? "rgb" : mode === "rgb" ? "hsl" : "hex";
    setMode(m);
    localStorage.setItem("shutta:colour-mode", m);
  };
  const hsl = rgbToHsl(rgba);
  const hue = `hsl(${hsva.h} 100% 50%)`;
  const solid = toHex({ ...rgba, a: 1 }, false);
  const board = boardList.filter((c, i, l) => l.indexOf(c) === i).slice(0, 16);
  const recentOnly = recents.filter((c) => !board.includes(c)).slice(0, 8);

  return createPortal(
    <div
      ref={pop}
      className="cpk"
      role="dialog"
      aria-label={label ?? "Colour"}
      style={at ? { left: at.left, top: at.top } : { left: -9999, top: 0, visibility: "hidden" }}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div
        className="cpk-sv"
        style={{ background: hue }}
        tabIndex={0}
        role="slider"
        aria-label="Saturation and brightness"
        aria-valuetext={`Saturation ${Math.round(hsva.s * 100)}%, brightness ${Math.round(hsva.v * 100)}%`}
        onPointerDown={(e) => drag(e, (x, y) => ({ ...hsva, s: x, v: 1 - y }))}
        onKeyDown={(e) => keys(e, (dx, dy) => ({ ...hsva, s: clamp(hsva.s + dx / 100, 0, 1), v: clamp(hsva.v - dy / 100, 0, 1) }))}
      >
        <span className="cpk-sv-thumb" style={{ left: `${hsva.s * 100}%`, top: `${(1 - hsva.v) * 100}%`, background: solid }} />
      </div>

      <div className="cpk-bars">
        {dropper ? (
          <button className="cpk-icon" onClick={() => void eyedrop()} title="Pick a colour from the screen" aria-label="Pick a colour from the screen">
            {Glyph.drop}
          </button>
        ) : null}
        <div className="cpk-sliders">
          <div
            className="cpk-bar cpk-hue"
            tabIndex={0}
            role="slider"
            aria-label="Hue"
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsva.h)}
            onPointerDown={(e) => drag(e, (x) => ({ ...hsva, h: Math.min(359.9, x * 360) }))}
            onKeyDown={(e) => keys(e, (dx, dy) => ({ ...hsva, h: (hsva.h + dx - dy + 360) % 360 }))}
          >
            <span className="cpk-bar-thumb" style={{ left: `${(hsva.h / 360) * 100}%`, background: hue }} />
          </div>
          {alpha ? (
            <div
              className="cpk-bar cpk-alpha"
              tabIndex={0}
              role="slider"
              aria-label="Opacity"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(hsva.a * 100)}
              onPointerDown={(e) => drag(e, (x) => ({ ...hsva, a: Math.round(x * 100) / 100 }))}
              onKeyDown={(e) => keys(e, (dx, dy) => ({ ...hsva, a: clamp(Math.round(hsva.a * 100 + dx - dy) / 100, 0, 1) }))}
            >
              <span className="cpk-alpha-fill" style={{ background: `linear-gradient(to right, transparent, ${solid})` }} />
              <span className="cpk-bar-thumb" style={{ left: `${hsva.a * 100}%` }}>
                <span style={{ background: toHex(rgba, true) }} />
              </span>
            </div>
          ) : null}
        </div>
        <Chip colour={hex} className="cpk-now" />
      </div>

      <div className="cpk-values">
        <button className="cpk-mode" onClick={nextMode} title={`Show as ${mode === "hex" ? "RGB" : mode === "rgb" ? "HSL" : "Hex"}`}>
          {mode === "hex" ? "Hex" : mode.toUpperCase()}
          <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 3l2-2 2 2M2 5l2 2 2-2" />
          </svg>
        </button>
        {mode === "hex" ? (
          <Value key={`hex:${solid}`} inputRef={first} className="cpk-hex" value={solid.slice(1)} label="Hex" onDone={(v) => pick(`#${v.replace(/^#/, "")}${alpha && rgba.a < 1 ? hex2(rgba.a * 255) : ""}`)} />
        ) : mode === "rgb" ? (
          (["r", "g", "b"] as const).map((k, i) => (
            <Value key={`${k}:${rgba[k]}`} inputRef={i === 0 ? first : undefined} value={String(rgba[k])} label={k.toUpperCase()} num={[0, 255]} onDone={(v) => pick(toHex({ ...rgba, [k]: clamp(Number(v) || 0, 0, 255) }, alpha))} />
          ))
        ) : (
          (["h", "s", "l"] as const).map((k, i) => (
            <Value
              key={`${k}:${hsl[k]}`}
              inputRef={i === 0 ? first : undefined}
              value={String(hsl[k])}
              label={k.toUpperCase()}
              num={[0, k === "h" ? 360 : 100]}
              onDone={(v) => {
                const next = { ...hsl, [k]: Number(v) || 0 };
                pick(toHex(hslToRgb(next.h, next.s, next.l, rgba.a), alpha));
              }}
            />
          ))
        )}
        {alpha ? <Value key={`a:${hsva.a}`} className="cpk-pct" value={String(Math.round(hsva.a * 100))} label="Opacity" suffix="%" num={[0, 100]} onDone={(v) => pick(toHex({ ...rgba, a: clamp(Number(v) || 0, 0, 100) / 100 }, true))} /> : null}
        <button
          className="cpk-icon"
          title={copied ? "Copied" : `Copy ${hex}`}
          aria-label="Copy the hex value"
          onClick={() =>
            void copyText(hex).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            })
          }
        >
          {copied ? Glyph.check : Glyph.copy}
        </button>
      </div>

      {board.length ? <Swatches title="On this board" list={board} now={hex} onPick={pick} /> : null}
      {recentOnly.length ? <Swatches title="Recent" list={recentOnly} now={hex} onPick={pick} /> : null}
    </div>,
    document.body,
  );
}

function Swatches({ title, list, now, onPick }: { title: string; list: string[]; now: string; onPick: (c: string) => void }) {
  return (
    <div className="cpk-swatches">
      <div className="cpk-swatches-k">{title}</div>
      <div className="cpk-swatches-list">
        {list.map((c) => (
          <button key={c} className={c.toUpperCase() === now ? "on" : ""} title={c.toUpperCase()} aria-label={c} onClick={() => onPick(c)}>
            <Chip colour={c} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** A value field: saves on Enter or when you leave it; ↑ and ↓ step a number (Shift: by 10). */
function Value({ value, label, num, suffix, className = "", inputRef, onDone }: { value: string; label: string; num?: [number, number]; suffix?: string; className?: string; inputRef?: React.Ref<HTMLInputElement>; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  const done = (x = v) => x !== value && x.trim() !== "" && onDone(x.trim());
  return (
    <label className={`cpk-val ${className}`} title={label}>
      <input
        ref={inputRef}
        value={v}
        aria-label={label}
        spellCheck={false}
        inputMode={num ? "numeric" : "text"}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => done()}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            done();
          } else if (num && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            const n = clamp((Number(v) || 0) + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1), num[0], num[1]);
            setV(String(n));
            done(String(n));
          }
        }}
      />
      {suffix ? <span>{suffix}</span> : null}
    </label>
  );
}
