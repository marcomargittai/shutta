import { useEffect, useRef, useState } from "react";
import { copyText } from "./copy";
import { Icon } from "./icons";
import { src } from "./Item";
import { Player, clock } from "./Player";
import { MODELS, modelOf } from "./make";
import { useMentionPicker } from "./Mentions";
import { STUDY_KEYS, studyLines } from "./soundStudy";
import type { Comment, Node } from "./types";
import { CosmosPanel, type CosmosSeed } from "./CosmosPanel";
import { Chip, ColorPicker, parseColour, rgbToHsl, setBoardColours, toHex } from "./ColorPicker";
import { FONTS, TEXT_DEFAULTS, WEIGHTS } from "./textStyle";
import "./details.css";

/*
 * The Details panel, one system for every kind of card (like Figma's right panel):
 *   1. what it is: a small title (renamed in place) with icon actions on the right, one quiet line of facts, its preview
 *   2. the kind's main controls, open, as parts with a small header
 *   3. layout (position and size), folded
 *   4. the rest, folded: every fold remembers whether you left it open
 * Rows are a label on the left and a compact control on the right. A multi-selection uses the same parts.
 */

/** A shot's facts in the order they read. Measured sound facts live one level deeper. (An old `beat` stays in the data, unshown.) */
const FACT_KEYS = ["role", "text", "camera", "light", "cut", "voice", "sound", "needs"];
const MEASURE_KEYS = ["sounds", ...STUDY_KEYS];
const LABEL: Record<string, string> = { text: "On screen", cut: "How it cuts", role: "What it does", needs: "Needs", sounds: "Heard", hit: "At the cut", stems: "Stems", db: "dB vs peak", sync: "With picture" };
const MEASURED = new Set<string>(STUDY_KEYS);
const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
const cleanName = (v: string) => v.trim().replace(/^@+/, "").replace(/\s+/g, "-").replace(/[^\w-]/g, "").toLowerCase();
const filled = (v: unknown) => v !== undefined && v !== null && String(v).trim() !== "" && String(v) !== "None";
/** A short name for a native tooltip: never a whole prompt or caption. */
const tip = (s?: string, max = 40) => {
  const line = (s ?? "").split("\n")[0].trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line || undefined;
};
const isShotOf = (n: Node) => !!(n.type === "image" && n.shot && n.shot.start !== undefined && n.src && /\/\d+(-at-\d+)?\.jpg$/.test(n.src));

/** A light copy of a picture (or a film's frame) at about this width, from the app's thumbnail cache. */
const small = (path: string, w: number, t?: number) => (path.startsWith("/") ? path : `${src(path)}?w=${w}${t !== undefined ? `&t=${t}` : ""}`);

/* ----- Small glyphs only this panel uses (16 px, the same line as the app's icons) ----- */
const g = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const G = {
  skip: (
    <svg {...g}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M4.2 11.8l7.6-7.6" />
    </svg>
  ),
  open: (
    <svg {...g}>
      <path d="M9.5 3H13v3.5M13 3L7.5 8.5M11.5 9.5V12a1 1 0 01-1 1H4a1 1 0 01-1-1V5.5a1 1 0 011-1h2.5" />
    </svg>
  ),
  check: (
    <svg {...g} strokeWidth={1.5}>
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  ),
  copy: (
    <svg {...g}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" />
      <path d="M10.5 5.5V4A1.5 1.5 0 009 2.5H4A1.5 1.5 0 002.5 4v5A1.5 1.5 0 004 10.5h1.5" />
    </svg>
  ),
  minus: (
    <svg {...g}>
      <path d="M4 8h8" />
    </svg>
  ),
  plus: (
    <svg {...g}>
      <path d="M8 4v8M4 8h8" />
    </svg>
  ),
  tLeft: (
    <svg {...g}>
      <path d="M3 4.5h10M3 8h6M3 11.5h8" />
    </svg>
  ),
  tCenter: (
    <svg {...g}>
      <path d="M3 4.5h10M5 8h6M4 11.5h8" />
    </svg>
  ),
  tRight: (
    <svg {...g}>
      <path d="M3 4.5h10M7 8h6M5 11.5h8" />
    </svg>
  ),
  size: (
    <svg {...g}>
      <path d="M2.5 12.5L5.5 4l3 8.5M3.6 9.6h3.8M10 12.5l1.8-5 1.8 5M10.6 11h2.4" />
    </svg>
  ),
  lead: (
    <svg {...g}>
      <path d="M2.5 3h11M2.5 13h11M8 5.5v5M6.5 7L8 5.5 9.5 7M6.5 9L8 10.5 9.5 9" />
    </svg>
  ),
  track: (
    <svg {...g}>
      <path d="M2.5 3v10M13.5 3v10M5.5 11.5L8 4.5l2.5 7M6.3 9.3h3.4" />
    </svg>
  ),
  aL: (
    <svg {...g}>
      <path d="M3 2.5v11" />
      <rect x="5" y="4" width="8" height="3" rx="0.8" />
      <rect x="5" y="9" width="5" height="3" rx="0.8" />
    </svg>
  ),
  aC: (
    <svg {...g}>
      <path d="M8 2.5v11" />
      <rect x="3.5" y="4" width="9" height="3" rx="0.8" />
      <rect x="5" y="9" width="6" height="3" rx="0.8" />
    </svg>
  ),
  aR: (
    <svg {...g}>
      <path d="M13 2.5v11" />
      <rect x="3" y="4" width="8" height="3" rx="0.8" />
      <rect x="6" y="9" width="5" height="3" rx="0.8" />
    </svg>
  ),
  aT: (
    <svg {...g}>
      <path d="M2.5 3h11" />
      <rect x="4" y="5" width="3" height="8" rx="0.8" />
      <rect x="9" y="5" width="3" height="5" rx="0.8" />
    </svg>
  ),
  aM: (
    <svg {...g}>
      <path d="M2.5 8h11" />
      <rect x="4" y="3.5" width="3" height="9" rx="0.8" />
      <rect x="9" y="5" width="3" height="6" rx="0.8" />
    </svg>
  ),
  aB: (
    <svg {...g}>
      <path d="M2.5 13h11" />
      <rect x="4" y="3" width="3" height="8" rx="0.8" />
      <rect x="9" y="6" width="3" height="5" rx="0.8" />
    </svg>
  ),
  dH: (
    <svg {...g}>
      <path d="M2.5 2.5v11M13.5 2.5v11" />
      <rect x="6.5" y="5" width="3" height="6" rx="0.8" />
    </svg>
  ),
  dV: (
    <svg {...g}>
      <path d="M2.5 2.5h11M2.5 13.5h11" />
      <rect x="5" y="6.5" width="6" height="3" rx="0.8" />
    </svg>
  ),
};

/*
 * Live preview on the board while a value is dragged: a rule in a small style sheet of its own wins over the card's
 * own style, so nothing is saved until you let go (one undo step). Once saved, the rule stays until the board has
 * drawn the saved value (the panel sees the change), so the card never flickers back.
 */
const rules = new Map<string, { css: string; saved: number }>();
let sheet: HTMLStyleElement | null = null;
function paint() {
  if (!sheet) {
    sheet = document.createElement("style");
    sheet.id = "dp-live";
    document.head.appendChild(sheet);
  }
  sheet.textContent = [...rules.values()].map((r) => r.css).join("\n");
}
/** Show `value` for this CSS property on these cards now (null: back to their own). `sub` aims inside the card. */
function live(ids: string[], prop: string, value: string | null, sub = "") {
  for (const id of ids) {
    const key = `${id}|${sub}|${prop}`;
    if (value === null) rules.delete(key);
    else rules.set(key, { css: `.node[data-id="${CSS.escape(id)}"]${sub} { ${prop}: ${value} !important; }`, saved: 0 });
  }
  paint();
}
/** The value was saved: its preview goes as soon as the board draws it (or after a few seconds at the latest). */
function settle(ids: string[], prop: string, sub = "") {
  for (const id of ids) {
    const r = rules.get(`${id}|${sub}|${prop}`);
    if (r) r.saved = Date.now();
  }
  setTimeout(() => release(3000), 3100);
}
function release(age = 0) {
  const now = Date.now();
  let gone = false;
  for (const [k, r] of rules)
    if (r.saved && now - r.saved >= age) {
      rules.delete(k);
      gone = true;
    }
  if (gone) paint();
}

/* ----- The parts of the system ----- */

/** A part of the panel, always open: a small title, a quiet value and icon actions on the right. */
function Part({ title, side, actions, className = "", children }: { title: React.ReactNode; side?: React.ReactNode; actions?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <section className={`dp-part ${className}`}>
      <div className="dp-head">
        <span className="dp-title">{title}</span>
        {side ? <span className="dp-side">{side}</span> : null}
        {actions ? <span className="dp-acts">{actions}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** A folded part (a drawer): it remembers whether you left it open, per name, across cards. */
function Fold({ name, title, side, actions, open: fallback = false, force, className = "", children }: { name: string; title?: React.ReactNode; side?: React.ReactNode; actions?: React.ReactNode; open?: boolean; force?: boolean; className?: string; children: React.ReactNode }) {
  const key = `ins-open:${name}`;
  const [open, setOpen] = useState(() => {
    const kept = localStorage.getItem(key);
    return kept === null ? fallback : kept === "1";
  });
  const shown = !!force || open;
  return (
    <details
      className={`dp-part dp-fold ${className}`}
      open={shown}
      onToggle={(e) => {
        const o = (e.currentTarget as HTMLDetailsElement).open;
        if (o === shown) return;
        localStorage.setItem(key, o ? "1" : "0");
        setOpen(o);
      }}
    >
      <summary className="dp-head">
        <span className="dp-title">{title ?? name}</span>
        {side ? <span className="dp-side">{side}</span> : null}
        {actions ? (
          // an action in the header does its thing without folding the part
          <span className="dp-acts" onClick={(e) => e.preventDefault()}>
            {actions}
          </span>
        ) : null}
        <span className="dp-caret" aria-hidden />
      </summary>
      <div className="dp-body">{children}</div>
    </details>
  );
}

/** One setting on one line: its name on the left, the control on the right. */
function Row({ k, title, className = "", children }: { k: React.ReactNode; title?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`dp-row ${className}`} title={title}>
      <span className="dp-k">{k}</span>
      <div className="dp-v">{children}</div>
    </div>
  );
}

/** A small icon button for part headers and the title row. */
function Act({ title, on, disabled, onClick, children }: { title: string; on?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`dp-act${on ? " on" : ""}`} title={title} aria-label={title} aria-pressed={on} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** A few choices side by side (alignment, layout mode). */
function Seg<T extends string | number | boolean>({ value, options, locked, onPick }: { value: T | undefined; options: { v: T; label: React.ReactNode; title: string }[]; locked?: boolean; onPick: (v: T) => void }) {
  return (
    <div className="dp-seg" role="radiogroup">
      {options.map((o) => (
        <button key={String(o.v)} role="radio" aria-checked={o.v === value} className={o.v === value ? "on" : ""} title={o.title} aria-label={o.title} disabled={locked} onClick={() => o.v !== value && onPick(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A number, like Figma's: type it (Enter saves), ↑ ↓ step it (Shift: by 10), or drag its label sideways. A drag or a
 * run of key steps shows live and saves once, so it is one undo step.
 */
function Num({
  label,
  value,
  mixed,
  step = 1,
  min = -Infinity,
  max = Infinity,
  digits = 0,
  suffix,
  title,
  locked,
  onLive,
  onSave,
}: {
  label: React.ReactNode;
  value: number | undefined;
  mixed?: boolean;
  step?: number;
  min?: number;
  max?: number;
  digits?: number;
  suffix?: string;
  title: string;
  locked?: boolean;
  onLive?: (v: number | null) => void;
  onSave: (v: number) => void;
}) {
  const fmt = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? "" : String(Math.round(v * 10 ** digits) / 10 ** digits));
  const [text, setText] = useState(fmt(value));
  const [busy, setBusy] = useState(false);
  const focused = useRef(false);
  const later = useRef(0);
  const cur = useRef(value);
  useEffect(() => {
    if (!busy) {
      setText(fmt(value));
      cur.current = value;
    }
  }, [value, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(later.current), []);
  const fit = (v: number) => Math.min(max, Math.max(min, Math.round(v * 10 ** digits) / 10 ** digits));
  const show = (v: number) => {
    cur.current = v;
    setText(fmt(v));
    onLive?.(v);
  };
  const save = (v = cur.current) => {
    clearTimeout(later.current);
    later.current = 0;
    setBusy(false);
    if (v === undefined || !Number.isFinite(v)) return onLive?.(null);
    if (v !== value) onSave(v);
    else onLive?.(null);
  };
  /** What was typed: saved once (Enter and the blur after it do not both save). */
  const typed = () => {
    if (!focused.current) return;
    focused.current = false;
    const v = Number(text);
    const next = text.trim() && Number.isFinite(v) ? fit(v) : cur.current;
    cur.current = next;
    setText(fmt(next));
    save(next);
  };
  const scrub = (e: React.PointerEvent) => {
    if (locked || e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX;
    const v0 = cur.current ?? 0;
    let moved = false;
    setBusy(true);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (!moved && Math.abs(dx) < 2) return;
      moved = true;
      document.body.classList.add("dp-scrubbing");
      show(fit(v0 + Math.round(dx / 2) * step * (ev.shiftKey ? 10 : 1)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.classList.remove("dp-scrubbing");
      if (moved) save();
      else setBusy(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  return (
    <label className={`dp-num${locked ? " locked" : ""}`} title={title}>
      <span className="dp-num-k" onPointerDown={scrub} aria-hidden>
        {label}
      </span>
      <input
        value={text}
        placeholder={mixed ? "Mixed" : ""}
        readOnly={locked}
        aria-label={title}
        inputMode="decimal"
        spellCheck={false}
        onFocus={(e) => {
          focused.current = true;
          setBusy(true);
          e.currentTarget.select();
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={typed}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            typed();
            e.currentTarget.blur();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setText(fmt(value));
            cur.current = value;
            onLive?.(null);
            clearTimeout(later.current);
            later.current = 0;
            focused.current = false;
            setBusy(false);
            e.currentTarget.blur();
          } else if (!locked && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            e.preventDefault();
            const base = Number.isFinite(Number(text)) && text.trim() ? Number(text) : (cur.current ?? 0);
            show(fit(base + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1)));
            clearTimeout(later.current);
            later.current = window.setTimeout(() => save(), 600);
          }
        }}
      />
      {suffix ? <span className="dp-num-unit">{suffix}</span> : null}
    </label>
  );
}

/**
 * A colour setting: its chip opens the colour picker, its hex can be typed, a minus takes it off (back to the
 * default). While the picker drags, the cards show it live; it is saved once per drag.
 */
function ColorRow({ k, value, mixed, alpha, none = "Default", locked, ids, prop, sub = "", fixed, bare, onSave }: { k: string; value?: string; mixed?: boolean; alpha?: boolean; none?: string; locked?: boolean; ids: string[]; prop: string; sub?: string; /** it always has a colour: no minus */ fixed?: boolean; /** no name column: the row is the whole width (the name goes in the empty state) */ bare?: boolean; onSave: (c: string | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const rgba = parseColour(value);
  const hex = rgba ? toHex(rgba, false) : "";
  const pct = rgba ? Math.round(rgba.a * 100) : 100;
  const [text, setText] = useState(hex.slice(1));
  useEffect(() => setText(hex.slice(1)), [hex]);
  const typed = () => {
    const p = parseColour(`#${text.replace(/^#/, "")}`);
    if (!p || toHex(p, false) === hex) return setText(hex.slice(1));
    onSave(toHex({ ...p, a: rgba?.a ?? 1 }, !!alpha));
  };
  return (
    <div className={`dp-row dp-color${bare ? " bare" : ""}`} ref={row}>
      {bare ? null : <span className="dp-k">{k}</span>}
      <div className="dp-v">
        <div className={`dp-color-box${open ? " open" : ""}`}>
          <button className="dp-color-chip" disabled={locked} onClick={() => setOpen((o) => !o)} title={locked ? k : `Choose the ${k.toLowerCase()}`} aria-label={`Choose the ${k.toLowerCase()}`} aria-expanded={open}>
            <Chip colour={value} />
          </button>
          {value || !mixed ? (
            value ? (
              <input
                className="dp-color-hex"
                value={text}
                readOnly={locked}
                aria-label={`${k} hex`}
                spellCheck={false}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setText(e.target.value)}
                onBlur={typed}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  else if (e.key === "Escape") {
                    e.stopPropagation();
                    setText(hex.slice(1));
                    e.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <button className="dp-color-none" disabled={locked} onClick={() => setOpen(true)}>
                {none}
              </button>
            )
          ) : (
            <button className="dp-color-none" disabled={locked} onClick={() => setOpen(true)}>
              Mixed
            </button>
          )}
          {alpha && value && pct < 100 ? <span className="dp-color-pct">{pct}%</span> : null}
        </div>
        {value && !locked && !fixed ? (
          <button className="dp-act" title={`Back to ${none.toLowerCase()}`} aria-label={`Remove the ${k.toLowerCase()}`} onClick={() => onSave(undefined)}>
            {G.minus}
          </button>
        ) : null}
      </div>
      {open && row.current ? (
        <ColorPicker
          anchor={row.current}
          value={value}
          alpha={alpha}
          label={k}
          onPreview={(c) => live(ids, prop, c, sub)}
          onChange={(c) => {
            settle(ids, prop, sub);
            onSave(c);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** The panel's top: the name (renamed in place when it has one), one quiet line, icon actions on the right. */
function Head({ title, sub, rename, actions }: { title: React.ReactNode; sub?: React.ReactNode; rename?: { value: string; placeholder: string; locked: boolean; onSave: (v: string) => void }; actions?: React.ReactNode }) {
  return (
    <div className="dp-top">
      <div className="dp-top-titles">
        {rename ? (
          <div className="dp-name dp-name-edit" title={rename.locked ? undefined : "Click to rename"}>
            <Text value={rename.value} placeholder={rename.placeholder} locked={rename.locked} onSave={rename.onSave} />
          </div>
        ) : (
          <div className="dp-name">{title}</div>
        )}
        {sub ? <div className="dp-sub">{typeof sub === "string" ? <span>{sub}</span> : sub}</div> : null}
      </div>
      {actions ? <div className="dp-acts">{actions}</div> : null}
    </div>
  );
}

/** What is in a few items, in one short line: "3 pictures · 1 note". */
function countLine(list: Node[]) {
  const names: Record<string, [string, string]> = { image: ["picture", "pictures"], video: ["clip", "clips"], note: ["note", "notes"], text: ["text", "texts"], section: ["section", "sections"], link: ["link", "links"], audio: ["sound", "sounds"], sound: ["sound", "sounds"], swatch: ["colour", "colours"], doc: ["document", "documents"], generate: ["prompt card", "prompt cards"] };
  const by = new Map<string, number>();
  for (const n of list) by.set(n.type, (by.get(n.type) ?? 0) + 1);
  return [...by]
    .sort((a, b) => b[1] - a[1])
    .map(([t, k]) => `${k} ${(names[t] ?? [t, `${t}s`])[k === 1 ? 0 : 1]}`)
    .join(" · ");
}

/** The colours used on the board, for the picker's "On this board" row. */
function boardColours(everyId: Map<string, Node>) {
  const out: string[] = [];
  for (const n of everyId.values()) {
    for (const c of [n.type === "swatch" ? n.color : undefined, n.fill, n.ink]) {
      const p = parseColour(c);
      if (!p) continue;
      const h = toHex(p, true);
      if (!out.includes(h)) out.push(h);
    }
  }
  return out;
}

type Props = {
  picked: Node[];
  kids: Node[];
  locked: boolean;
  inputs: Node[];
  focusComment: number;
  /** generate: the takes it made, oldest first. */
  takes: Node[];
  /** The block (a section with a beat) the selection belongs to, or is. */
  block?: Node;
  everyId: Map<string, Node>;
  /** This project's beats. */
  beats: string[];
  onPick: (block: string, take: string | undefined) => void;
  onSelect: (id: string) => void;
  /** A made picture: more versions (with a new prompt if given), show a version, show its file. */
  onAgain: (prompt?: string) => void;
  onVersion: (i: number) => void;
  onFinder: () => void;
  /** More like this, on Cosmos. */
  onMoreLike?: (n: Node) => void;
  /** A shot or picture: Cosmos shots like it lead the panel. */
  cosmos?: { seed: CosmosSeed; onBring: (ids: string[]) => Promise<unknown>; onOpen?: () => void };
  tabs?: React.ReactNode;
  onPatch: (id: string, patch: Partial<Node>) => void;
  onComment: (id: string, change: (c: Comment[]) => Comment[]) => void;
  onPatchAll: (patch: (n: Node) => Partial<Node>) => void;
  onGenerate: (id: string) => void;
  /** A breakdown shot: Claude writes a prompt that recreates it. */
  onWritePrompt: (id: string) => void;
  /** A shot's frame, chosen by stepping its film: the shot on the board keeps it. */
  onFrame?: (id: string, t: number) => void;
  /** Our named assets (for casting). */
  assets?: string[];
  /** Casting: Claude makes an asset for something the reference needs. */
  onMakeAsset?: (need: string) => void;
  /** Copy a shot's prompt. */
  onMake: (prompt: string) => void;
};

/** The right panel, like Figma's: what the selection is, then its settings in the same order for every kind. */
export function Inspector(p: Props) {
  const { picked, tabs, everyId } = p;
  useEffect(() => setBoardColours(boardColours(everyId)), [everyId]);
  // the board has drawn what was saved: previews of saved values can go
  useEffect(() => release(), [picked]);
  const stop = (e: React.KeyboardEvent) => (e.target as Element).closest("input, textarea, select, .player") && e.stopPropagation();
  if (!picked.length) {
    return (
      <aside className="inspector dp" onPointerDown={(e) => e.stopPropagation()}>
        {tabs}
        <p className="ins-empty">Select something to see its details</p>
      </aside>
    );
  }
  return (
    <aside className="inspector dp" onPointerDown={(e) => e.stopPropagation()} onKeyDown={stop}>
      {tabs}
      {picked.length > 1 ? <Many {...p} /> : <One {...p} />}
    </aside>
  );
}

/** Several selected: what they are, small pictures to step into one, and what can be set on all of them at once. */
function Many({ picked, locked, onSelect, onPatchAll }: Props) {
  const media = picked.filter((p) => (p.type === "image" || p.type === "video") && p.src);
  const allStarred = picked.every((p) => p.liked);
  const texts = picked.every((n) => n.type === "text");
  const sections = picked.every((n) => n.type === "section");
  const ids = picked.map((n) => n.id);
  return (
    <>
      <Head
        title={`${picked.length} selected`}
        sub={countLine(picked)}
        actions={
          locked ? null : (
            <Act title={allStarred ? "Unstar them all  L" : "Star them all  L"} on={allStarred} onClick={() => onPatchAll(() => ({ liked: !allStarred }))}>
              {Icon.heart(allStarred)}
            </Act>
          )
        }
      />
      {media.length ? (
        <div className="dp-many">
          {media.slice(0, 12).map((k) => (
            <button key={k.id} onClick={() => onSelect(k.id)} title={k.name ? `@${k.name}` : tip(k.caption)}>
              <Thumb node={k} />
            </button>
          ))}
          {media.length > 12 ? <span className="dp-many-more">+{media.length - 12}</span> : null}
        </div>
      ) : null}
      {texts ? <TypePart nodes={picked} locked={locked} onPatch={(patch) => onPatchAll(() => patch)} /> : null}
      {sections ? (
        <Part title="Frame">
          <ColorRow k="Fill" alpha value={same(picked, (n) => n.fill)} mixed={!same(picked, (n) => n.fill) && picked.some((n) => n.fill)} ids={ids} prop="background" locked={locked} onSave={(fill) => onPatchAll(() => ({ fill }))} />
        </Part>
      ) : null}
      <Arrange picked={picked} locked={locked} onPatchAll={onPatchAll} />
    </>
  );
}

/** The value all of them share, or undefined when they differ. */
function same<T>(list: Node[], f: (n: Node) => T): T | undefined {
  const first = f(list[0]);
  return list.every((n) => f(n) === first) ? first : undefined;
}

/** Line several cards up, like Figma: by their edges or centres, or spread them evenly. Sections move with what is in them on the board, so they are left out here. */
function Arrange({ picked, locked, onPatchAll }: { picked: Node[]; locked: boolean; onPatchAll: Props["onPatchAll"] }) {
  if (locked || picked.some((n) => n.type === "section")) return null;
  const L = Math.min(...picked.map((n) => n.x));
  const T = Math.min(...picked.map((n) => n.y));
  const R = Math.max(...picked.map((n) => n.x + n.w));
  const B = Math.max(...picked.map((n) => n.y + n.h));
  const spread = (axis: "x" | "y") => {
    const k = axis === "x" ? "w" : "h";
    const order = [...picked].sort((a, b) => a[axis] + a[k] / 2 - (b[axis] + b[k] / 2));
    const room = (axis === "x" ? R - L : B - T) - order.reduce((s, n) => s + n[k], 0);
    const gap = room / (order.length - 1);
    const at = new Map<string, number>();
    let pos = axis === "x" ? L : T;
    for (const n of order) {
      at.set(n.id, Math.round(pos));
      pos += n[k] + gap;
    }
    onPatchAll((n) => ({ [axis]: at.get(n.id) ?? n[axis] }));
  };
  return (
    <Fold name="Arrange" open side={`${Math.round(R - L)} × ${Math.round(B - T)}`}>
      <div className="dp-align">
        <Act title="Align left edges" onClick={() => onPatchAll(() => ({ x: L }))}>{G.aL}</Act>
        <Act title="Align centres across" onClick={() => onPatchAll((n) => ({ x: Math.round((L + R) / 2 - n.w / 2) }))}>{G.aC}</Act>
        <Act title="Align right edges" onClick={() => onPatchAll((n) => ({ x: R - n.w }))}>{G.aR}</Act>
        <span className="dp-align-gap" />
        <Act title="Align top edges" onClick={() => onPatchAll(() => ({ y: T }))}>{G.aT}</Act>
        <Act title="Align middles" onClick={() => onPatchAll((n) => ({ y: Math.round((T + B) / 2 - n.h / 2) }))}>{G.aM}</Act>
        <Act title="Align bottom edges" onClick={() => onPatchAll((n) => ({ y: B - n.h }))}>{G.aB}</Act>
        {picked.length > 2 ? (
          <>
            <span className="dp-align-gap" />
            <Act title="Spread evenly across" onClick={() => spread("x")}>{G.dH}</Act>
            <Act title="Spread evenly down" onClick={() => spread("y")}>{G.dV}</Act>
          </>
        ) : null}
      </div>
    </Fold>
  );
}

/** A text card's type: typeface, weight, size, line height, letter spacing, alignment, colour. For one or several. */
function TypePart({ nodes, locked, onPatch }: { nodes: Node[]; locked: boolean; onPatch: (patch: Partial<Node>) => void }) {
  const ids = nodes.map((n) => n.id);
  const font = same(nodes, (n) => n.font ?? "sans");
  const weight = same(nodes, (n) => n.weight ?? TEXT_DEFAULTS.weight);
  const size = same(nodes, (n) => n.size ?? TEXT_DEFAULTS.size);
  const lead = same(nodes, (n) => n.lead ?? TEXT_DEFAULTS.lead);
  const track = same(nodes, (n) => n.track ?? TEXT_DEFAULTS.track);
  const align = same(nodes, (n) => n.align ?? TEXT_DEFAULTS.align);
  const ink = same(nodes, (n) => n.ink);
  return (
    <Part title="Text">
      <div className="dp-grid2">
        <select className="dp-select" value={font ?? ""} disabled={locked} aria-label="Typeface" title="Typeface" onChange={(e) => onPatch({ font: e.target.value === "sans" ? undefined : e.target.value })}>
          {font === undefined ? <option value="">Mixed</option> : null}
          {Object.entries(FONTS).map(([k, f]) => (
            <option key={k} value={k}>
              {f.name}
            </option>
          ))}
        </select>
        <select className="dp-select" value={weight ?? ""} disabled={locked} aria-label="Weight" title="Weight" onChange={(e) => onPatch({ weight: Number(e.target.value) === TEXT_DEFAULTS.weight ? undefined : Number(e.target.value) })}>
          {weight === undefined ? <option value="">Mixed</option> : null}
          {WEIGHTS.map(([w, name]) => (
            <option key={w} value={w}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="dp-grid2">
        <Num label={G.size} title="Size" value={size} mixed={size === undefined} min={4} max={999} locked={locked} onLive={(v) => live(ids, "font-size", v === null ? null : `${v}px`)} onSave={(v) => (settle(ids, "font-size"), onPatch({ size: v }))} />
        <Num label={G.lead} title="Line height (times the size)" value={lead} mixed={lead === undefined} step={0.05} digits={2} min={0.6} max={4} locked={locked} onLive={(v) => live(ids, "line-height", v === null ? null : String(v))} onSave={(v) => (settle(ids, "line-height"), onPatch({ lead: v === TEXT_DEFAULTS.lead ? undefined : v }))} />
      </div>
      <div className="dp-grid2">
        <Num label={G.track} title="Letter spacing" value={track} mixed={track === undefined} step={0.5} digits={1} min={-20} max={100} suffix="%" locked={locked} onLive={(v) => live(ids, "letter-spacing", v === null ? null : `${v / 100}em`)} onSave={(v) => (settle(ids, "letter-spacing"), onPatch({ track: v || undefined }))} />
        <Seg
          value={align}
          locked={locked}
          onPick={(a) => onPatch({ align: a === "left" ? undefined : a })}
          options={[
            { v: "left", label: G.tLeft, title: "Align left" },
            { v: "center", label: G.tCenter, title: "Align centre" },
            { v: "right", label: G.tRight, title: "Align right" },
          ]}
        />
      </div>
      <ColorRow k="Colour" bare value={ink} mixed={ink === undefined && nodes.some((n) => n.ink)} none="Colour: auto" ids={ids} prop="color" locked={locked} onSave={(c) => onPatch({ ink: c })} />
    </Part>
  );
}

/** Where a card sits and how big it is. A section's place is left to the board (it carries what is in it). */
function Layout({ n, locked, onPatch }: { n: Node; locked: boolean; onPatch: Props["onPatch"] }) {
  const ids = [n.id];
  const grows = n.type === "note" || n.type === "text" || n.type === "generate";
  const keepShape = n.type === "image" || n.type === "video" || n.type === "doc";
  const ratio = n.h ? n.w / n.h : 1;
  const px = (v: number | null) => (v === null ? null : `${v}px`);
  return (
    <Fold name="Layout" side={`${Math.round(n.w)} × ${Math.round(n.h)}`}>
      {n.type === "section" ? null : (
        <div className="dp-grid2">
          <Num label="X" title="X" value={n.x} locked={locked} onLive={(v) => live(ids, "left", px(v))} onSave={(x) => (settle(ids, "left"), onPatch(n.id, { x }))} />
          <Num label="Y" title="Y" value={n.y} locked={locked} onLive={(v) => live(ids, "top", px(v))} onSave={(y) => (settle(ids, "top"), onPatch(n.id, { y }))} />
        </div>
      )}
      <div className="dp-grid2">
        <Num
          label="W"
          title={keepShape ? "Width (the height follows)" : "Width"}
          value={n.w}
          min={8}
          locked={locked}
          onLive={(v) => {
            live(ids, "width", px(v));
            if (keepShape) live(ids, "height", v === null ? null : `${Math.round(v / ratio)}px`);
          }}
          onSave={(w) => {
            settle(ids, "width");
            settle(ids, "height");
            onPatch(n.id, keepShape ? { w, h: Math.round(w / ratio) } : { w, ...(n.type === "text" && n.autoWidth ? { autoWidth: undefined } : {}) });
          }}
        />
        <Num
          label="H"
          title={grows ? "Least height (it grows with its text)" : keepShape ? "Height (the width follows)" : "Height"}
          value={n.h}
          min={8}
          locked={locked}
          onLive={(v) => {
            live(ids, grows ? "min-height" : "height", px(v));
            if (keepShape) live(ids, "width", v === null ? null : `${Math.round(v * ratio)}px`);
          }}
          onSave={(h) => {
            settle(ids, grows ? "min-height" : "height");
            settle(ids, "width");
            onPatch(n.id, keepShape ? { h, w: Math.round(h * ratio) } : { h });
          }}
        />
      </div>
      {n.type === "text" ? (
        <Seg
          value={!!n.autoWidth}
          locked={locked}
          onPick={(a) => onPatch(n.id, { autoWidth: a || undefined })}
          options={[
            { v: true, label: "Auto width", title: "Grows with what you type" },
            { v: false, label: "Fixed width", title: "Keeps its width; the lines wrap" },
          ]}
        />
      ) : null}
    </Fold>
  );
}

/** One card selected: its kind's panel, in the system's order. */
function One(p: Props) {
  const { picked, kids, locked, inputs, takes, block, everyId, cosmos, onPatch, onSelect, onFinder } = p;
  const n = picked[0];
  const parent = n.in ? everyId.get(n.in) : undefined;
  // A shot of a film: a breakdown shot, or a reference shot copied into a remake (it keeps its start and length).
  const isShot = isShotOf(n);
  const shotNo = isShot ? (n.id.match(/-shot-(\d+)$/)?.[1] ?? n.src!.match(/\/(\d+)(?:-at-\d+)?\.jpg$/)![1]) : "";
  const start = Number(n.shot?.start ?? 0);
  const secs = Number(n.shot?.seconds ?? 0);
  const shotsIn = n.type === "section" ? kids.filter((k) => /-shot-\d+$/.test(k.id) && k.shot) : [];
  const m = modelOf(n.made?.model);
  const media = n.type === "image" || n.type === "video";
  const film = isShot ? n.src?.replace(/\/[^/]+$/, ".mp4") : undefined;
  const filmCuts = isShot ? [...everyId.values()].find((x) => x.in === n.in && x.whole)?.cuts : undefined;
  const filmSection = n.type === "section" && (shotsIn.length > 0 || kids.some((k) => k.type === "video" && k.whole));

  const title = isShot
    ? `Shot ${shotNo}`
    : n.name
      ? `@${n.name}`
      : n.whole
        ? "The whole film"
        : (n.caption ?? n.text ?? "").split("\n")[0].replace(/^#+\s*/, "").slice(0, 60) || (n.type === "image" ? "Picture" : n.type === "video" ? "Clip" : n.type === "link" ? (n.url?.replace(/^https?:\/\/(www\.)?/, "").split("/")[0] ?? "Link") : cap(n.type));
  const sub = isShot
    ? (
        <>
          <span>{parent?.title ?? "Breakdown"}</span>
          <span>
            · {clock(start)} · {secs.toFixed(1)} s
          </span>
        </>
      )
    : n.type === "section"
      ? shotsIn.length
        ? `Breakdown · ${shotsIn.length} shots · ${clock(Math.max(...shotsIn.map((k) => Number(k.shot!.start) + Number(k.shot!.seconds))))}`
        : `${n.wall ? "Wall" : "Section"} · ${summary(kids)}`
      : n.type === "swatch"
        ? "Colour"
        : n.type === "doc"
          ? `Document · ${(n.src?.match(/\.([a-z0-9]+)$/i)?.[1] ?? "file").toUpperCase()}`
          : n.made
            ? `Made ${n.type === "video" ? "clip" : "picture"}${m ? ` · ${m.name}` : ""}${(n.versions?.length ?? 0) > 1 ? ` · ${(n.shown ?? 0) + 1} of ${n.versions!.length}` : ""}`
            : n.type === "audio"
              ? `${n.say?.kind === "voice" ? "Voice" : n.say?.kind === "music" ? "Music" : "Effect"} · made with ElevenLabs`
              : n.type === "image"
                ? n.name
                  ? "Picture · reusable asset"
                  : "Picture"
                : n.type === "video"
                  ? n.whole
                    ? `${parent?.title ?? "Breakdown"} · ${n.cuts?.length ?? 0} shots`
                    : "Clip"
                  : n.type === "text"
                    ? "Text"
                    : n.type === "note"
                      ? "Note"
                      : n.type === "link"
                        ? "Link"
                        : cap(n.type);
  const renamed = n.type === "section" || n.type === "swatch" || n.type === "doc";

  // the title row's icon actions: the ones a card of this kind uses most
  const canSkip = !["note", "text", "swatch", "doc", "section"].includes(n.type) || n.skipped;
  const actions =
    n.type === "section" ? null : (
      <>
        {media && n.url ? (
          <a className="dp-act" href={n.url} target="_blank" rel="noreferrer" title="Open on Cosmos" aria-label="Open on Cosmos">
            {G.open}
          </a>
        ) : null}
        {(media || n.type === "doc" || n.type === "audio") && n.src && !n.whole ? (
          <Act title="Show the file in Finder" onClick={onFinder}>
            {Icon.folder}
          </Act>
        ) : null}
        {canSkip ? (
          <Act title={n.skipped ? "Skipped: take it back  R" : "Skip: did not work  R"} on={n.skipped} onClick={() => onPatch(n.id, { skipped: !n.skipped })}>
            {G.skip}
          </Act>
        ) : null}
        <Act title={n.liked ? "Starred  L" : "Star  L"} on={n.liked} onClick={() => onPatch(n.id, { liked: !n.liked })}>
          {Icon.heart(!!n.liked)}
        </Act>
      </>
    );

  const more = cosmos ? <MoreLike key={`more:${n.id}`} cosmos={cosmos} id={n.id} /> : null;
  // A breakdown's sound design, measured: on its section and on its sound strip.
  const study = n.type === "sound" ? n.audio?.study : n.type === "section" ? kids.find((k) => k.type === "sound" && k.audio?.study)?.audio?.study : undefined;

  return (
    <>
      {/* 1. what it is */}
      <Head
        title={title}
        sub={sub}
        actions={actions}
        rename={renamed ? { value: n.title ?? "", placeholder: n.type === "section" ? (n.wall ? "Wall" : "Section") : n.type === "swatch" ? "Colour" : "Document", locked, onSave: (v) => onPatch(n.id, { title: v.trim() || undefined }) } : undefined}
      />
      {film ? (
        <div className="ins-player dp-media" style={{ aspectRatio: `${n.w} / ${n.h}`, width: `min(100%, ${Math.round((240 * n.w) / Math.max(1, n.h))}px)` }}>
          <Player key={n.id} film={film} start={start} end={start + secs} cuts={filmCuts ?? []} loop autoPlay main onSettle={p.onFrame ? (t) => p.onFrame!(n.id, t) : undefined} />
        </div>
      ) : n.type === "video" && n.whole ? null : n.type === "video" && n.src && !n.status ? (
        <div className="ins-player dp-media" style={{ aspectRatio: `${n.w} / ${n.h}`, width: `min(100%, ${Math.round((280 * n.w) / Math.max(1, n.h))}px)` }}>
          <Player key={n.id} film={n.src} cuts={n.cuts ?? []} main />
        </div>
      ) : n.type === "section" ? (
        <Inside n={n} kids={kids} shotsIn={shotsIn} onSelect={onSelect} />
      ) : (
        <Preview node={n} />
      )}
      {(n.versions?.length ?? 0) > 1 ? <Versions n={n} onVersion={p.onVersion} /> : null}

      {/* 2. the kind's own controls. A picture, a clip, a shot and a made picture share one layout: More like this
          right under the preview, then closed drawers (Prompt, Facts, then Layout, Caption and name, Annotations). */}
      {media && !n.whole ? (
        <>
          {more}
          <PromptFold n={n} locked={locked} everyId={everyId} onPatch={onPatch} onSelect={onSelect} onAgain={p.onAgain} onMake={p.onMake} onWritePrompt={p.onWritePrompt} />
          <ShotFacts n={n} locked={locked} onPatch={onPatch} />
        </>
      ) : null}

      {n.type === "text" ? <TypePart nodes={[n]} locked={locked} onPatch={(patch) => onPatch(n.id, patch)} /> : null}

      {n.type === "note" ? (
        <Part title="Note">
          <Field value={n.text ?? ""} area locked={locked} onSave={(v) => onPatch(n.id, { text: v })} />
          <NoteTint n={n} locked={locked} onPatch={onPatch} />
        </Part>
      ) : null}

      {n.type === "swatch" ? <SwatchPart n={n} locked={locked} onPatch={onPatch} /> : null}

      {n.type === "doc" ? (
        <Part
          title="File"
          side={(n.src?.match(/\.([a-z0-9]+)$/i)?.[1] ?? "file").toUpperCase()}
          actions={
            n.src ? (
              <Act title="Open it" onClick={() => void fetch(`/api/open?path=${encodeURIComponent(n.src!)}`, { method: "POST" })}>
                {G.open}
              </Act>
            ) : null
          }
        >
          <p className="dp-path">
            {n.src?.split("/").pop()}
          </p>
        </Part>
      ) : null}

      {n.type === "link" ? (
        <Part
          title="Link"
          actions={
            n.url ? (
              <a className="dp-act" href={n.url} target="_blank" rel="noreferrer" title="Open the link" aria-label="Open the link">
                {G.open}
              </a>
            ) : null
          }
        >
          <Field value={n.url ?? ""} placeholder="https://" locked={locked} onSave={(v) => onPatch(n.id, { url: v })} />
          <Field label="Note" value={n.text ?? ""} area placeholder="What it is, why it is here" locked={locked} onSave={(v) => onPatch(n.id, { text: v })} />
        </Part>
      ) : null}

      {n.type === "audio" ? (
        <Part title={n.say?.kind === "voice" ? "What is said" : "What it is"} side={n.say?.seconds ? `${n.say.seconds} s` : undefined}>
          <p className="ins-text">{n.say?.text}</p>
          {n.say?.voice ? <Row k="Voice">{n.say.voice}</Row> : null}
          {n.error ? <p className="ins-hint">{n.error}</p> : null}
        </Part>
      ) : null}

      {n.type === "section" ? (
        <>
          <Part title="Frame">
            <ColorRow k="Fill" alpha value={n.fill} ids={[n.id]} prop="background" locked={locked} onSave={(fill) => onPatch(n.id, { fill })} />
            <Row k="Cards" title={filmSection ? "Flow: the shots line up in the cut's order. Free: they stay where you put them." : "Stack: the cards stack in one column, at the section's width. Free: they stay where you put them."}>
              {filmSection ? (
                <Seg
                  value={n.flow !== false}
                  locked={locked}
                  onPick={(f) => onPatch(n.id, { flow: f ? undefined : false })}
                  options={[
                    { v: false, label: "Free", title: "The shots stay where you put them" },
                    { v: true, label: "Flow", title: "The shots line up in the cut's order" },
                  ]}
                />
              ) : (
                <Seg
                  value={!!n.wall}
                  locked={locked}
                  onPick={(w) => onPatch(n.id, { wall: w || undefined })}
                  options={[
                    { v: false, label: "Free", title: "The cards stay where you put them" },
                    { v: true, label: "Stack", title: "The cards stack in one column (a wall)" },
                  ]}
                />
              )}
            </Row>
          </Part>
          {n.cast || /^to cast$/i.test(n.title ?? "") ? <Cast section={n} kids={kids} assets={p.assets ?? []} locked={locked} onPatch={onPatch} onMakeAsset={p.onMakeAsset} /> : null}
        </>
      ) : null}

      {n.type === "generate" ? <GeneratePart n={n} locked={locked} inputs={inputs} takes={takes} block={block} onPatch={onPatch} onSelect={onSelect} onPick={p.onPick} onGenerate={p.onGenerate} /> : null}

      {/* 3. where it sits */}
      {n.type === "sound" ? null : <Layout n={n} locked={locked} onPatch={onPatch} />}

      {/* 4. the rest, folded */}
      {media && !n.whole ? (
        <Fold key={`caption:${n.id}`} name="Caption and name" side={n.name ? `@${n.name}` : n.caption ? "1 line" : undefined}>
          <Row k="Name" title="A name makes it a reusable asset: write @name in a prompt to use it">
            <Field value={n.name ? `@${n.name}` : ""} placeholder="@name" locked={locked} onSave={(v) => onPatch(n.id, { name: cleanName(v) || undefined })} />
          </Row>
          <Field label="Caption" value={n.caption ?? ""} area placeholder="What it is, what works, what does not" locked={locked} onSave={(v) => onPatch(n.id, { caption: v })} />
        </Fold>
      ) : null}
      {study ? (
        <Fold name="Sound design" open={n.type === "sound"}>
          {studyLines(study).map((line, i) => (
            <p key={i} className="ins-measured ins-study">
              {line}
            </p>
          ))}
        </Fold>
      ) : null}
      <Comments
        comments={n.comments ?? []}
        focus={p.focusComment}
        onAdd={(c) => p.onComment(n.id, (list) => [...list, c])}
        onRemove={(at) => p.onComment(n.id, (list) => list.filter((x) => x.at !== at))}
      />
    </>
  );
}

/** A section's contents as small pictures (a breakdown's shots in film order): click one to go to it. */
function Inside({ n, kids, shotsIn, onSelect }: { n: Node; kids: Node[]; shotsIn: Node[]; onSelect: (id: string) => void }) {
  if (shotsIn.length)
    return (
      <div className="dp-shots">
        {[...shotsIn]
          .sort((a, b) => Number(a.shot!.start) - Number(b.shot!.start))
          .slice(0, 24)
          .map((k) => (
            <button key={k.id} onClick={() => onSelect(k.id)} title={tip(k.caption)}>
              <Thumb node={k} />
            </button>
          ))}
        {shotsIn.length > 24 ? <span className="dp-many-more">+{shotsIn.length - 24}</span> : null}
      </div>
    );
  const media = kids.filter((k) => (k.type === "image" || k.type === "video") && k.src && !k.whole);
  if (!media.length) return n.fill ? <div className="dp-swatch" style={{ background: n.fill }} /> : null;
  return (
    <div className="dp-many">
      {media.slice(0, 9).map((k) => (
        <button key={k.id} onClick={() => onSelect(k.id)} title={k.name ? `@${k.name}` : tip(k.caption)}>
          <Thumb node={k} />
        </button>
      ))}
      {media.length > 9 ? <span className="dp-many-more">+{media.length - 9}</span> : null}
    </div>
  );
}

/** A made picture's versions, under its preview: click one to show it. */
function Versions({ n, onVersion }: { n: Node; onVersion: (i: number) => void }) {
  const at = n.shown ?? 0;
  return (
    <div className="ins-versions dp-versions">
      {(n.versions ?? []).map((v, i) => (
        <button key={i} className={i === at ? "on" : ""} onClick={() => onVersion(i)} title={`Version ${i + 1}`}>
          {v.src ? <Thumb node={{ ...n, src: v.src }} /> : <span className={v.status === "error" ? "ins-v-bad" : "ins-v-wait"} />}
        </button>
      ))}
    </div>
  );
}

/**
 * A shot's facts: one closed drawer with a one-line summary. Inside, only the facts it has (add one from the list),
 * what is said, and the measured sound one level deeper. Facts Claude filled in carry a small mark until you check them.
 */
function ShotFacts({ n, locked, onPatch }: { n: Node; locked: boolean; onPatch: Props["onPatch"] }) {
  const shot = n.shot ?? {};
  const [adding, setAdding] = useState<string[]>([]);
  const saveFact = (k: string, v: string) => onPatch(n.id, { shot: { ...shot, [k]: typeof shot[k] === "number" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : v } });
  const shown = FACT_KEYS.filter((k) => filled(shot[k]) || adding.includes(k));
  const missing = FACT_KEYS.filter((k) => !shown.includes(k));
  const measures = MEASURE_KEYS.filter((k) => filled(shot[k]));
  const brief = (v: unknown) => String(v).split(/[,.;:(]/)[0].trim();
  const line = ["camera", "light", "role"].filter((k) => filled(shot[k])).map((k) => brief(shot[k])).slice(0, 3).join(" · ");
  const count = FACT_KEYS.filter((k) => filled(shot[k])).length;
  if (!count && !measures.length && !shot.words && locked) return null;
  return (
    <Fold
      name="Shot facts"
      title="Facts"
      side={line || (count ? `${count}` : "None yet")}
      actions={
        n.factsBy === "claude" ? (
          <Act title="Claude filled these in. Click when they look right" disabled={locked} onClick={() => onPatch(n.id, { factsBy: undefined })}>
            <span className="dp-by">{Icon.sparkle}</span>
          </Act>
        ) : null
      }
    >
      {shot.words ? <p className="ins-words">“{String(shot.words)}”</p> : null}
      {shown.map((k) => (
        <Row key={k} k={LABEL[k] ?? cap(k)} className="dp-fact">
          <Text value={filled(shot[k]) ? String(shot[k]) : ""} locked={locked} autoEdit={adding.includes(k) && !filled(shot[k])} onSave={(v) => (saveFact(k, v), setAdding((a) => a.filter((x) => x !== k)))} />
        </Row>
      ))}
      {!locked && missing.length ? (
        <select className="dp-select dp-add" value="" aria-label="Add a fact" onChange={(e) => e.target.value && setAdding((a) => [...a, e.target.value])}>
          <option value="">Add a fact</option>
          {missing.map((k) => (
            <option key={k} value={k}>
              {LABEL[k] ?? cap(k)}
            </option>
          ))}
        </select>
      ) : null}
      {measures.length ? (
        <Fold name="Sound measures" title="Sound, measured" side={`${measures.length}`} className="dp-inner">
          {measures.map((k) => (
            <Row key={k} k={LABEL[k] ?? cap(k)} className="dp-fact">
              <span className="ins-measured">{k === "db" ? `${String(shot[k])} dB` : String(shot[k])}</span>
            </Row>
          ))}
        </Fold>
      ) : null}
    </Fold>
  );
}

/** A colour card: its colour (the picker), and the same colour as RGB and HSL to copy. */
function SwatchPart({ n, locked, onPatch }: { n: Node; locked: boolean; onPatch: Props["onPatch"] }) {
  const rgba = parseColour(n.color);
  const hsl = rgba ? rgbToHsl(rgba) : undefined;
  return (
    <Part title="Colour">
      <ColorRow k="Hex" value={n.color} ids={[n.id]} prop="background" sub=" .swatch-card" fixed locked={locked} onSave={(c) => onPatch(n.id, { color: c ?? "#8A8A8A" })} />
      {rgba ? (
        <>
          <Row k="RGB">
            <CopyValue text={`${rgba.r}, ${rgba.g}, ${rgba.b}`} />
          </Row>
          <Row k="HSL">
            <CopyValue text={`${hsl!.h}, ${hsl!.s}%, ${hsl!.l}%`} />
          </Row>
        </>
      ) : null}
    </Part>
  );
}

/** A note's tints: light washes laid over the card, so they read in light and dark. Any other colour comes from the picker. */
const TINTS: [string, string][] = [
  ["Grey", "#8E8E8E33"],
  ["Sand", "#C8A86438"],
  ["Sage", "#7FA07A38"],
  ["Sky", "#6E94C038"],
  ["Lilac", "#9486C038"],
];

/** A note's colour: none, one of the tints, or any colour from the picker (stored as the note's `fill`). */
function NoteTint({ n, locked, onPatch }: { n: Node; locked: boolean; onPatch: Props["onPatch"] }) {
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const cur = n.fill?.toUpperCase();
  const custom = !!cur && !TINTS.some(([, c]) => c === cur);
  const save = (fill: string | undefined) => onPatch(n.id, { fill });
  return (
    <div className="dp-row" ref={row}>
      <span className="dp-k">Colour</span>
      <div className="dp-v dp-tints" role="radiogroup" aria-label="Note colour">
        <button className={`dp-tint none${cur ? "" : " on"}`} role="radio" aria-checked={!cur} title="No colour" aria-label="No colour" disabled={locked} onClick={() => save(undefined)}>
          <span />
        </button>
        {TINTS.map(([name, c]) => (
          <button key={c} className={`dp-tint${cur === c ? " on" : ""}`} role="radio" aria-checked={cur === c} title={name} aria-label={name} disabled={locked} onClick={() => save(c)}>
            <span style={{ background: `linear-gradient(${c}, ${c}), var(--card)` }} />
          </button>
        ))}
        <button className={`dp-tint${custom ? " on" : ""}`} title="Any colour" aria-label="Any colour" aria-expanded={open} disabled={locked} onClick={() => setOpen((o) => !o)}>
          {custom ? <span style={{ background: `linear-gradient(${n.fill}, ${n.fill}), var(--card)` }} /> : <i className="dp-tint-any">{G.plus}</i>}
        </button>
      </div>
      {open && row.current ? (
        <ColorPicker
          anchor={row.current}
          value={n.fill ?? "#8E8E8E33"}
          alpha
          label="Note colour"
          onPreview={(c) => live([n.id], "--note-fill", c)}
          onChange={(c) => {
            settle([n.id], "--note-fill");
            save(c);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** A value shown in mono that copies itself on a click. */
function CopyValue({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="dp-copy"
      title={done ? "Copied" : "Copy"}
      onClick={() =>
        void copyText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        })
      }
    >
      <span>{text}</span>
      <span className="dp-copy-i">{done ? G.check : G.copy}</span>
    </button>
  );
}

/** An older prompt card: its prompt, model, what it uses, Run, and its takes. */
function GeneratePart({ n, locked, inputs, takes, block, onPatch, onSelect, onPick, onGenerate }: { n: Node; locked: boolean; inputs: Node[]; takes: Node[]; block?: Node; onPatch: Props["onPatch"]; onSelect: Props["onSelect"]; onPick: Props["onPick"]; onGenerate: Props["onGenerate"] }) {
  return (
    <>
      <Part title="Prompt">
        <Field value={n.text ?? ""} area tall mention placeholder="Describe the shot. Type @ to use an asset." locked={locked} onSave={(v) => onPatch(n.id, { text: v })} />
        <Row k="Model">
          <select className="dp-select" value={n.model ?? ""} disabled={locked} onChange={(e) => onPatch(n.id, { model: e.target.value, kind: MODELS.video.some((m) => m.id === e.target.value) ? "video" : "image" })}>
            {!n.model ? <option value="">Claude picks</option> : null}
            {(["image", "video"] as const).map((kind) => (
              <optgroup key={kind} label={kind === "image" ? "Image" : "Video"}>
                {MODELS[kind].map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Row>
        {inputs.length ? (
          <Row k="Uses">
            <div className="ins-inputs">
              {inputs.map((i) => (i.type === "image" ? <img key={i.id} src={small(i.src ?? "", 160)} alt="" title={i.name ? `@${i.name}` : tip(i.caption)} /> : <span key={i.id}>{(i.text ?? i.caption ?? i.id).split("\n")[0]}</span>))}
            </div>
          </Row>
        ) : null}
        <button className="primary wide" disabled={!n.text || n.status === "queued" || n.status === "running"} onClick={() => onGenerate(n.id)}>
          Run  ⌘Enter
        </button>
      </Part>
      {takes.length ? (
        <Part title="Takes" side={`${takes.length}${takes.some((t) => t.credits) ? ` · ${takes.reduce((s, t) => s + (t.credits ?? 0), 0)} credits` : ""}`}>
          <div className="ins-takes">
            {[...takes].reverse().map((t, i) => (
              <div key={t.id} className={`ins-take${block?.pick === t.id ? " picked" : ""}${t.skipped ? " skipped" : ""}`}>
                <button className="ins-take-img" onClick={() => onSelect(t.id)} title={tip(t.caption)}>
                  <Thumb node={t} />
                </button>
                <div className="ins-take-foot">
                  <span>
                    Take {takes.length - i}
                    {t.prompt && t.prompt !== n.text ? " · older prompt" : ""}
                  </span>
                  {block ? (
                    <button className={`icon star${block.pick === t.id ? " on" : ""}`} disabled={locked} title={block.pick === t.id ? "In the film" : "Use in the film"} onClick={() => onPick(block.id, block.pick === t.id ? undefined : t.id)}>
                      {Icon.star(block.pick === t.id)}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </Part>
      ) : null}
    </>
  );
}

/** Cosmos "More like this": shown at once for the selected shot, no button to press. */
function MoreLike({ cosmos, id }: { cosmos: { seed: CosmosSeed; onBring: (ids: string[]) => Promise<unknown>; onOpen?: () => void }; id: string }) {
  const opened = useRef("");
  useEffect(() => {
    if (opened.current === id) return;
    opened.current = id;
    cosmos.onOpen?.();
  }, [id]); // eslint-disable-line
  return (
    <div className="dp-more">
      <CosmosPanel key={`${id}:${cosmos.seed.q}:${cosmos.seed.id ?? ""}`} inline seed={cosmos.seed} onBring={cosmos.onBring} onClose={() => {}} />
    </div>
  );
}

/** A field that saves when you leave it, and also when the panel closes or switches item mid-typing. */
function Field({
  label,
  value,
  area,
  tall,
  locked,
  placeholder,
  mention,
  onSave,
}: {
  /** A prompt: typing @ opens the asset picker. */
  mention?: boolean;
  label?: string;
  value: string;
  area?: boolean;
  tall?: boolean;
  locked?: boolean;
  placeholder?: string;
  onSave: (v: string) => void;
}) {
  const [v, setV] = useState(value);
  const typing = useRef(false);
  const latest = useRef({ v, value, onSave });
  latest.current = { v, value, onSave };
  useEffect(() => {
    if (!typing.current) setV(value);
  }, [value]);
  useEffect(
    () => () => {
      const l = latest.current;
      if (typing.current && l.v !== l.value) l.onSave(l.v);
    },
    [],
  );
  const edit = (next: string) => {
    typing.current = true;
    setV(next);
  };
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useMentionPicker(box, edit);
  const save = () => {
    typing.current = false;
    if (v !== value) onSave(v);
  };
  return (
    <>
      {label ? <label className="ins-label">{label}</label> : null}
      {area ? (
        <>
          {picker.popup}
          <textarea
            ref={box}
            className={tall ? "tall" : ""}
            value={v}
            readOnly={locked}
            placeholder={placeholder}
            onChange={(e) => {
              edit(e.target.value);
              if (mention) picker.check();
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              picker.keys(e);
            }}
            onBlur={() => !picker.open && save()}
          />
        </>
      ) : (
        <input value={v} readOnly={locked} placeholder={placeholder} onChange={(e) => edit(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && save()} />
      )}
    </>
  );
}

/**
 * A picture's prompts, one closed drawer for every picture, clip, shot and made picture. Rows in the panel's one
 * system (a name on the left, the value on the right): the picture prompt (a made picture's makes a new version when
 * changed; Claude writes one for a shot on request), the model it was made with, the pictures it was made from, and
 * the movement prompt.
 */
function PromptFold({ n, locked, everyId, onPatch, onSelect, onAgain, onMake, onWritePrompt }: { n: Node; locked: boolean; everyId: Map<string, Node>; onPatch: Props["onPatch"]; onSelect: Props["onSelect"]; onAgain: Props["onAgain"]; onMake: Props["onMake"]; onWritePrompt: Props["onWritePrompt"] }) {
  const made = !!n.made;
  const prompt = (made ? (n.versions?.[n.shown ?? 0]?.prompt ?? n.made?.prompt) : undefined) ?? n.prompt ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(prompt);
  const m = modelOf(n.made?.model ?? n.model);
  const settings = [m?.name, ...Object.entries(n.made?.params ?? n.params ?? {}).map(([k, v]) => (k === "duration_secs" ? `${v} s` : String(v)))].filter(Boolean).join(" · ");
  const from = (n.made?.refs ?? []).map((id) => everyId.get(id)).filter((r): r is Node => !!r);
  const motion = n.motion?.text ?? "";
  if (locked && !prompt && !motion && !from.length && !settings) return null;
  const side = m?.name ?? ([prompt ? "Picture" : "", motion ? "Movement" : ""].filter(Boolean).join(" · ") || "None yet");
  return (
    <Fold
      name="Prompt"
      side={side}
      actions={
        prompt ? (
          <Act title="Copy the prompt" onClick={() => onMake(prompt)}>
            {G.copy}
          </Act>
        ) : !made && !locked ? (
          <Act title="Claude writes a prompt that recreates this" onClick={() => onWritePrompt(n.id)}>
            {Icon.sparkle}
          </Act>
        ) : null
      }
    >
      <Row k={made && n.type === "video" ? "Clip" : "Picture"} className="dp-fact">
        {!made ? (
          <Text value={n.prompt ?? ""} long placeholder="What the frame shows, for a generator" locked={locked} onSave={(v) => onPatch(n.id, { prompt: v.trim() || undefined })} />
        ) : editing ? (
          <div className="dp-stack">
            <textarea className="ins-text-edit" value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setEditing(false), setDraft(prompt))} />
            <div className="dp-buttons">
              <button className="primary" disabled={!draft.trim() || locked} onClick={() => (setEditing(false), onAgain(draft))}>
                Make a version
              </button>
              <button onClick={() => (setEditing(false), setDraft(prompt))}>Cancel</button>
            </div>
          </div>
        ) : (
          <Text value={prompt} long locked={locked} onEdit={() => (setDraft(prompt), setEditing(true))} onSave={() => {}} />
        )}
      </Row>
      {settings ? (
        <Row k="Model" className="dp-fact">
          <p className="ins-text">{settings}</p>
        </Row>
      ) : null}
      {from.length ? (
        <Row k="From" className="dp-fact">
          <div className="dp-refs">
            {from.map((r) => (
              <button key={r.id} onClick={() => onSelect(r.id)} title={r.name ? `@${r.name}` : (tip(r.caption, 24) ?? "Show it")}>
                {r.src ? <Thumb node={r} /> : null}
              </button>
            ))}
          </div>
        </Row>
      ) : null}
      <Motion n={n} locked={locked} everyId={everyId} onPatch={onPatch} onCopy={onMake} onSelect={onSelect} />
    </Fold>
  );
}

/**
 * The movement prompt: how the camera and the subject move, the words that turn the still into a clip. A breakdown
 * shot describes the original; a picture made from it starts with the original's, marked as such, to rewrite.
 */
function Motion({ n, locked, everyId, onPatch, onCopy, onSelect }: { n: Node; locked: boolean; everyId: Map<string, Node>; onPatch: (id: string, patch: Partial<Node>) => void; onCopy: (text: string) => void; onSelect: (id: string) => void }) {
  const text = n.motion?.text ?? "";
  const origin = n.motion?.from ? everyId.get(n.motion.from) : undefined;
  const no = origin ? (origin.id.match(/-shot-(\d+)$/)?.[1] ?? origin.caption?.match(/^Shot (\d+)/)?.[1]) : undefined;
  if (locked && !text) return null;
  return (
    <Row k="Movement" className="dp-fact">
      <div className="dp-stack">
        <Text value={text} long placeholder="How the camera and the subject move" locked={locked} onSave={(v) => onPatch(n.id, { motion: v.trim() ? { ...n.motion, text: v } : undefined })} />
        {n.motion?.from ? (
          <p className="dp-note">
            Starts from{" "}
            {origin ? (
              <button className="dp-link" onClick={() => onSelect(origin.id)}>
                {no ? `shot ${no}` : "the original"}
              </button>
            ) : (
              "the original"
            )}
            : rewrite it for this picture.
          </p>
        ) : null}
      </div>
      {text ? (
        <Act title="Copy the movement prompt" onClick={() => onCopy(text)}>
          {G.copy}
        </Act>
      ) : null}
    </Row>
  );
}

/**
 * Casting a remake: each thing the reference film needs (from its shots' facts, with the shots that use it), played
 * by one of our @assets. Claude then names ours in every prompt. "Make it" asks Claude to make the asset in our look.
 */
function Cast({ section, kids, assets, locked, onPatch, onMakeAsset }: { section: Node; kids: Node[]; assets: string[]; locked: boolean; onPatch: (id: string, patch: Partial<Node>) => void; onMakeAsset?: (need: string) => void }) {
  const list = kids
    .filter((k) => k.type === "note")
    .flatMap((k) => (k.text ?? "").split("\n"))
    .map((line) => line.match(/^(.+?):\s*shot\s+([\d,\s]+)$/))
    .filter(Boolean)
    .map((m) => ({ need: m![1].trim(), shots: m![2].split(",").map((x) => x.trim()).filter(Boolean) }));
  const cast = section.cast ?? {};
  const done = list.filter((x) => cast[x.need]).length;
  if (!list.length) return null;
  return (
    <Part title="Cast" side={`${done} of ${list.length}`}>
      {list.map(({ need, shots }) => (
        <div key={need} className="ins-cast-row">
          <span className="ins-cast-need" title={`Shots ${shots.join(", ")}`}>
            {need}
            <small>{shots.length === 1 ? `shot ${shots[0]}` : `${shots.length} shots`}</small>
          </span>
          <select className="dp-select" value={cast[need] ?? ""} disabled={locked} onChange={(e) => onPatch(section.id, { cast: { ...cast, [need]: e.target.value } })}>
            <option value="">Not cast</option>
            {assets.map((a) => (
              <option key={a} value={a}>
                @{a}
              </option>
            ))}
          </select>
          {!cast[need] && onMakeAsset ? (
            <button className="ins-cast-make" disabled={locked} onClick={() => onMakeAsset(need)} title={`Claude makes ${need} in our look and names it`}>
              Make it
            </button>
          ) : null}
        </div>
      ))}
    </Part>
  );
}

/** Text that reads as text (wrapping, nothing cut off) and turns into a growing box when you click it. */
function Text({ value, locked, placeholder, autoEdit, long, onEdit, onSave }: { value: string; locked?: boolean; placeholder?: string; autoEdit?: boolean; /** long text: folded to a few lines until you open it */ long?: boolean; /** a click edits elsewhere (a made picture's prompt) */ onEdit?: () => void; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(!!autoEdit && !locked);
  const [all, setAll] = useState(false);
  const folds = !!long && value.length > 220;
  const [v, setV] = useState(value);
  useEffect(() => {
    if (!editing) setV(value);
  }, [value, editing]);
  const edit = () => !locked && (onEdit ? onEdit() : setEditing(true));
  if (!editing) {
    const p = (
      <p
        className={`ins-text${value ? "" : " empty"}${locked ? "" : " editable"}${folds && !all ? " folded" : ""}`}
        tabIndex={locked ? undefined : 0}
        onClick={edit}
        onKeyDown={(e) => !locked && e.key === "Enter" && (e.preventDefault(), edit())}
      >
        {value || (locked ? "None" : (placeholder ?? "Add…"))}
      </p>
    );
    if (!folds) return p;
    return (
      <div className="dp-stack">
        {p}
        <button className="dp-link dp-more-text" onClick={() => setAll((a) => !a)}>
          {all ? "Show less" : "Show all"}
        </button>
      </div>
    );
  }
  const done = () => {
    setEditing(false);
    if (v !== value) onSave(v);
  };
  return (
    <textarea
      className="ins-text-edit"
      value={v}
      autoFocus
      onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
      onChange={(e) => setV(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          done();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setV(value);
          setEditing(false);
        }
      }}
    />
  );
}

/** A small picture of a card: a light copy from the thumbnail cache (a film's first frame for a clip). */
function Thumb({ node }: { node: Node }) {
  const path = node.src ?? "";
  if (node.type === "video" && path.startsWith("/")) return <video src={path} muted playsInline preload="metadata" />;
  return <img src={small(path, 200, node.type === "video" ? 0.5 : undefined)} alt="" loading="lazy" draggable={false} />;
}

/** What is inside a section: how many items, and for blocks, how the takes stand. */
function summary(kids: Node[]) {
  const takes = kids.filter((k) => k.type === "image" || k.type === "video");
  if (!kids.length) return "Empty";
  const parts = [`${kids.length} ${kids.length === 1 ? "item" : "items"}`];
  const starred = takes.filter((t) => t.liked).length;
  if (starred) parts.push(`${starred} starred`);
  const credits = kids.reduce((sum, k) => sum + (k.credits ?? 0), 0);
  if (credits) parts.push(`${credits} credits`);
  return parts.join(" · ");
}

function Comments({ comments, focus, onAdd, onRemove }: { comments: Comment[]; focus: number; onAdd: (c: Comment) => void; onRemove: (at: string) => void }) {
  const [draft, setDraft] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  const send = () => {
    if (!draft.trim()) return;
    onAdd({ by: "You", text: draft.trim(), at: new Date().toISOString() });
    setDraft("");
  };
  return (
    <Fold name="Annotations" className="dp-notes" open={comments.length > 0} force={focus > 0} side={comments.length ? String(comments.length) : undefined}>
      {comments.map((c, i) => (
        <div className="ins-comment" key={c.at + i}>
          <div className="ins-comment-head">
            {c.t !== undefined || c.kind ? <b>{[c.t !== undefined ? `${Math.floor(c.t / 60)}:${(c.t % 60).toFixed(1).padStart(4, "0")}` : "", c.kind ?? ""].filter(Boolean).join(" · ")}</b> : null}
            <span>{new Date(c.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
            <button className="icon ins-comment-x" onClick={() => onRemove(c.at)} title="Delete this annotation" aria-label="Delete this annotation">
              {Icon.trash}
            </button>
          </div>
          {c.text}
        </div>
      ))}
      <textarea
        ref={ref}
        className="ins-comment-box"
        placeholder="Add an annotation"
        title="Enter adds it, ⇧Enter starts a new line"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
    </Fold>
  );
}

/** A big look at the selected card. A swatch shows its colour, a document its first page, a sound its player. */
function Preview({ node }: { node: Node }) {
  if (node.type === "swatch" && node.color) return <div className="dp-swatch" style={{ background: node.color }} />;
  if (node.type === "image" && node.src) return <img className="ins-preview dp-media" src={small(node.src, 640)} alt="" />;
  if (node.type === "video" && node.src) return <video className="ins-preview dp-media" src={src(node.src)} controls muted playsInline />;
  if (node.type === "doc" && node.src && /\.pdf$/i.test(node.src)) return <img className="ins-preview dp-media dp-doc" src={small(node.src, 640)} alt="" />;
  if (node.type === "audio" && node.src) return <audio className="ins-audio" src={src(node.src)} controls preload="metadata" />;
  return null;
}
