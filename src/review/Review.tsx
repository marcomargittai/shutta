import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { small, src as fileSrc } from "../Item";
import { Icon } from "../icons";
import type { Comment, KeepRange, Node } from "../types";
import { isPiece } from "./scope";
import "./review.css";

const USES = ["Opener", "Tour", "Talk", "B-roll", "Montage", "Time-lapse", "Ending"];
const KINDS: { k: NonNullable<Comment["kind"]>; label: string }[] = [
  { k: "must", label: "Must have" },
  { k: "out", label: "Leave out" },
  { k: "look", label: "Look at this" },
  { k: "idea", label: "Idea" },
];
const kindLabel = (k?: Comment["kind"]) => KINDS.find((x) => x.k === k)?.label;
/** The good part: a span between two brackets. */
const partGlyph = (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4">
    <path d="M6 4.5H4v11h2M14 4.5h2v11h-2" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M7.5 10h5" strokeLinecap="round" />
  </svg>
);
const globeSvg = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <circle cx="8" cy="8" r="6" />
    <path d="M2 8h12M8 2c1.8 1.7 2.6 3.7 2.6 6S9.8 12.3 8 14M8 2C6.2 3.7 5.4 5.7 5.4 8s.8 4.3 2.6 6" />
  </svg>
);
const viewSvg = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
    <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
    <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
    <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
  </svg>
);
const keysSvg = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
    <circle cx="8" cy="8" r="6" />
    <path d="M6.3 6.3a1.8 1.8 0 1 1 2.5 1.6c-.5.3-.8.6-.8 1.2v.3" />
    <circle cx="8" cy="11.4" r=".5" fill="currentColor" stroke="none" />
  </svg>
);
const checkSvg = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.5 7.5l3 3 6-7" />
  </svg>
);
const skipSvg = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
  </svg>
);
const xSvg = (
  <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
    <path d="M2.5 2.5l5 5M7.5 2.5l-5 5" />
  </svg>
);

/**
 * Media full screen (it lives in the Studio): the clips of the film open there, in one big grid; open one, watch it,
 * and decide: keep (K) or skip (X), the good parts (I and O), an annotation at this moment (C). The board already has
 * the words for it: keep is `liked`, skip is `skipped`, comments are `comments` (with `t`, the moment), the good parts
 * are `keep`. Then one next step: a film from the kept clips, in the Studio.
 */

export type ReviewPart = { n: Node; in: number; dur: number };
type Filter = "all" | "todo" | "kept" | "skipped";
type Sort = "board" | "taken" | "length" | "name";
type Footage = { running: boolean; total: number; done: number; failed: { file: string; error: string }[]; current: { name: string; progress: number } | null; eta: number | null };
type Decision = "keep" | "skip" | "clear" | "must";

const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["todo", "To review"],
  ["kept", "Kept"],
  ["skipped", "Skipped"],
];
const SORTS: [Sort, string][] = [
  ["board", "Board order"],
  ["taken", "Time taken"],
  ["length", "Longest first"],
  ["name", "Name"],
];
const SIZES: [number, string][] = [
  [130, "S"],
  [180, "M"],
  [250, "L"],
  [360, "XL"],
];
/** One frame, for the frame step (the light copies run at 30 or 25 fps; a 30th lands on every frame of both). */
const FRAME = 1 / 30;
const KEYS: [string, [string, string][]][] = [
  [
    "Move",
    [
      ["← → ↑ ↓", "Between clips"],
      ["N", "The next clip still to review"],
      ["Enter", "Watch the clip large"],
      ["Space", "Play or pause"],
      [", .", "One frame back or forward"],
      ["⇧← ⇧→", "One second back or forward (in a clip)"],
      ["Esc", "Back, then close"],
    ],
  ],
  [
    "Decide",
    [
      ["K", "Keep"],
      ["X", "Skip"],
      ["U", "Undecided again"],
      ["F", "Must have"],
      ["C", "Annotate this moment"],
      ["⌫", "Delete the clip (or the selected good part)"],
      ["Z  ⇧Z", "Undo, redo"],
    ],
  ],
  [
    "Good parts",
    [
      ["I  O", "In and out here (inside a part: move its edge)"],
      ["G", "Start here, again to end"],
      ["⇧I  ⇧O", "Jump to the part's in or out"],
      ["Click", "Select a part: drag its edges, ⌫ removes it"],
      ["⌥X", "Clear this clip's good parts"],
    ],
  ],
  [
    "View",
    [
      ["1 2 3 4", "All, to review, kept, skipped"],
      ["S", "Sort: board order, time taken, length, name"],
      ["-  =", "Smaller or bigger clips"],
      ["P", "This film, or every clip in the project"],
      ["M", "Sound on or off"],
      ["E", "Open the clip in the Studio"],
      ["⌘Enter", "Start a film from the kept clips"],
      ["?", "These keys"],
    ],
  ],
];

const state = (n: Node): Exclude<Filter, "all"> => (n.liked ? "kept" : n.skipped ? "skipped" : "todo");
const clock = (s: number) => {
  const t = Math.max(0, s);
  return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
};
const short = (s: number) => {
  const t = Math.round(Math.max(0, s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const clampN = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const nameOf = (n: Node) => n.caption?.split("\n")[0] || n.name || n.src?.split("/").pop()?.replace(/\.[^.]+$/, "") || "Clip";
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable);
/** Good parts in order, overlapping ones joined. */
function tidy(parts: KeepRange[]) {
  const out: KeepRange[] = [];
  for (const r of [...parts].filter((p) => p.out - p.in >= 0.05).sort((a, b) => a.in - b.in)) {
    const last = out[out.length - 1];
    if (last && r.in <= last.out) last.out = Math.max(last.out, r.out);
    else out.push({ in: r2(r.in), out: r2(r.out) });
  }
  return out;
}
/** Can this clip be decided on? A piece with no card on the board can only be watched. */
const decidable = (n: Node) => !isPiece(n);
/** Deleting a broken-down film (its section's whole film) from here would take its timeline with it: never. */
const deletable = (n: Node) => !isPiece(n) && !n.whole;

/** How long a clip runs: from the node when the footage import measured it, else from the file. */
const lengths = new Map<string, number>();
function lengthOf(path: string): Promise<number> {
  const known = lengths.get(path);
  if (known) return Promise.resolve(known);
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    const done = (d: number) => {
      v.removeAttribute("src");
      v.load();
      if (d > 0) lengths.set(path, d);
      resolve(d);
    };
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : 0);
    v.onerror = () => done(0);
    v.src = fileSrc(path);
  });
}

/* ---------- A popover: under its button, always inside the window, closes on a click outside (Esc: the keys) ---------- */

function Pop({ anchor, onClose, children, className = "" }: { anchor: HTMLElement | null; onClose: () => void; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; maxH: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = box.current;
      if (!el || !anchor) return;
      const a = anchor.getBoundingClientRect();
      const w = el.offsetWidth,
        h = el.offsetHeight;
      const vw = window.innerWidth,
        vh = window.innerHeight;
      // under the button, opening to the right when there is room, else to the left
      const left = clampN(a.left + w <= vw - 8 ? a.left : a.right - w, 8, Math.max(8, vw - w - 8));
      const below = vh - a.bottom - 14,
        above = a.top - 14;
      const down = h <= below || below >= above;
      const maxH = Math.max(120, down ? below : above);
      const top = down ? a.bottom + 6 : Math.max(8, a.top - 6 - Math.min(h, maxH));
      setAt({ left, top, maxH });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as globalThis.Node;
      if (!box.current?.contains(t) && !anchor?.contains(t)) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [anchor, onClose]);
  return (
    <div ref={box} className={`rv-pop ${className}`} style={at ? { left: at.left, top: at.top, maxHeight: at.maxH } : { left: 0, top: 0, visibility: "hidden" }} onPointerDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

function KeysList() {
  return (
    <div className="rv-keys" role="dialog" aria-label="Keys">
      {KEYS.map(([group, rows]) => (
        <div className="rv-keys-group" key={group}>
          <div className="rv-p-label">{group}</div>
          {rows.map(([k, what]) => (
            <div className="rv-keys-row" key={k}>
              <kbd>{k}</kbd>
              <span>{what}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/* ---------- The good parts on a bar: click one to select it, drag its edges, × (or ⌫) removes it ---------- */

function Parts({
  parts,
  dur,
  sel,
  compact,
  onSel,
  onChange,
  onSeek,
}: {
  parts: KeepRange[];
  dur: number;
  sel: number | null;
  compact?: boolean;
  onSel: (i: number | null) => void;
  onChange: (next: KeepRange[], label: string) => void;
  /** While an edge is dragged: show that moment. */
  onSeek?: (t: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ i: number; edge: "in" | "out"; r: KeepRange } | null>(null);
  if (!dur) return null;
  const pct = (x: number) => `${Math.min(100, Math.max(0, (x / dur) * 100))}%`;
  const at = (x: number) => {
    const b = box.current!.getBoundingClientRect();
    return clampN(((x - b.left) / b.width) * dur, 0, dur);
  };
  const grab = (e: RPointerEvent, i: number, edge: "in" | "out") => {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onSel(i);
    setDrag({ i, edge, r: parts[i] });
  };
  const move = (e: RPointerEvent) => {
    if (!drag) return;
    e.stopPropagation();
    const t = at(e.clientX);
    const lo = drag.edge === "in" ? (parts[drag.i - 1]?.out ?? 0) : drag.r.in + 0.2;
    const hi = drag.edge === "in" ? drag.r.out - 0.2 : (parts[drag.i + 1]?.in ?? dur);
    const v = r2(clampN(t, lo, hi));
    setDrag({ ...drag, r: { ...drag.r, [drag.edge]: v } });
    onSeek?.(v);
  };
  const drop = () => {
    if (!drag) return;
    const was = parts[drag.i];
    if (was && (was.in !== drag.r.in || was.out !== drag.r.out)) onChange(parts.map((r, i) => (i === drag.i ? drag.r : r)), drag.edge === "in" ? "Moved a good part's in" : "Moved a good part's out");
    setDrag(null);
  };
  return (
    <div className={`rv-parts${compact ? " compact" : ""}`} ref={box}>
      {parts.map((p, i) => {
        const r = drag?.i === i ? drag.r : p;
        return (
          <div
            key={i}
            className={`rv-part-span${sel === i ? " sel" : ""}`}
            style={{ left: pct(r.in), width: `calc(${pct(r.out)} - ${pct(r.in)})` }}
            title={`Good part ${clock(r.in)} to ${clock(r.out)} · drag its edges · ⌫ removes it`}
            onPointerDown={(e) => {
              onSel(i);
              // in a tile the picture opens the clip on a click: a part is not the picture
              if (compact) e.stopPropagation();
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <b className="edge in" onPointerDown={(e) => grab(e, i, "in")} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} />
            <b className="edge out" onPointerDown={(e) => grab(e, i, "out")} onPointerMove={move} onPointerUp={drop} onPointerCancel={drop} />
            {sel === i && !drag ? (
              <button
                className="rv-part-x"
                title="Remove this good part  ⌫"
                aria-label="Remove this good part"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSel(null);
                  onChange(parts.filter((_, j) => j !== i), "Removed a good part");
                }}
              >
                {xSvg}
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function Review({
  board,
  page,
  title,
  clips,
  groups,
  wide,
  onWide,
  onOpenStudio,
  onPatch,
  onDelete,
  onRestore,
  onStartFilm,
  onClose,
}: {
  board: string;
  /** Where new footage lands: the film's own page. */
  page: string;
  /** The film open in the Studio. */
  title: string;
  /** The film's clips: its own first, then the films its cut uses (src/review/scope.ts). */
  clips: Node[];
  /** Which group each clip is in (its film, "From other films", or a page name), for the headings in the grid. */
  groups?: Map<string, string>;
  /** Every clip in the project instead of this film's. */
  wide?: boolean;
  onWide?: () => void;
  /** Open this clip in the Studio (false when it has no timeline of its own). */
  onOpenStudio?: (n: Node) => boolean;
  onPatch: (id: string, patch: (n: Node) => Partial<Node>) => void;
  /** Take a clip off the project (its card on the board goes too); onRestore puts it back. */
  onDelete?: (id: string) => void;
  onRestore?: (n: Node) => void;
  onStartFilm: (parts: ReviewPart[]) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>(() => (localStorage.getItem("review-sort") as Sort) || "board");
  const [size, setSize] = useState(() => clampN(Number(localStorage.getItem("review-size") ?? 1), 0, SIZES.length - 1));
  const [open, setOpen] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(clips[0]?.id ?? null);
  const [footage, setFootage] = useState<Footage | null>(null);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  /** A popover: the view drawer or the keys. */
  const [pop, setPop] = useState<{ what: "view" | "keys"; at: HTMLElement } | null>(null);
  const closePop = useCallback(() => setPop(null), []);
  const togglePop = (what: "view" | "keys", at: HTMLElement | null) => setPop((p) => (p?.what === what || !at ? null : { what, at }));
  /** A good part started (I, or G's first press): which clip, from when. */
  const [openPart, setOpenPart] = useState<{ id: string; t: number } | null>(null);
  /** The good part clicked: ⌫ removes it, I and O move its edges. */
  const [selPart, setSelPart] = useState<{ id: string; i: number } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: boolean; at: number } | null>(null);
  const say = (text: string, undo = false) => setToast({ text, undo, at: Date.now() });
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.undo ? 8000 : 2200);
    return () => clearTimeout(t);
  }, [toast]);
  const fileInput = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(clips.map((n) => [n.id, n])), [clips]);

  useEffect(() => localStorage.setItem("review-sort", sort), [sort]);
  useEffect(() => localStorage.setItem("review-size", String(size)), [size]);

  /* ----- Every change goes through here, so Z takes it back ----- */

  type Step = { label: string; undo: () => void; redo: () => void };
  const past = useRef<Step[]>([]);
  const future = useRef<Step[]>([]);
  const record = (s: Step) => {
    past.current.push(s);
    if (past.current.length > 200) past.current.shift();
    future.current = [];
  };
  const change = (id: string, patch: (n: Node) => Partial<Node>, label: string) => {
    const n = byId.get(id);
    if (!n || !decidable(n)) return;
    const after = patch(n);
    const before = Object.fromEntries(Object.keys(after).map((k) => [k, (n as Record<string, unknown>)[k]])) as Partial<Node>;
    onPatch(id, () => after);
    record({ label, undo: () => onPatch(id, () => before), redo: () => onPatch(id, () => after) });
  };
  const undo = (back: boolean) => {
    const s = (back ? past : future).current.pop();
    if (!s) return say(back ? "Nothing to undo" : "Nothing to redo");
    (back ? s.undo : s.redo)();
    (back ? future : past).current.push(s);
    setSelPart(null);
    say(`${back ? "Undone" : "Redone"}: ${s.label}`);
  };

  const counts = useMemo(() => {
    const c = { kept: 0, skipped: 0, todo: 0 };
    for (const n of clips) if (decidable(n)) c[state(n)]++;
    return c;
  }, [clips]);
  const list = useMemo(() => {
    const shown = filter === "all" ? clips : clips.filter((n) => decidable(n) && state(n) === filter);
    if (sort === "board") return shown;
    const len = (n: Node) => n.duration ?? lengths.get(n.src ?? "") ?? 0;
    return [...shown].sort((a, b) =>
      sort === "taken" ? (a.taken ?? "~").localeCompare(b.taken ?? "~") : sort === "length" ? len(b) - len(a) : nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true }),
    );
  }, [clips, filter, sort]);
  // headings only where they tell something: in board order, when the clips come from more than one place
  const heads = sort === "board" && groups && new Set(list.map((n) => groups.get(n.id))).size > 1;
  // the player walks the list it was opened from; a clip that leaves the filter (just kept) stays reachable
  const [walk, setWalk] = useState<string[]>([]);
  const openAt = (id: string) => {
    setWalk(list.map((n) => n.id));
    setOpen(id);
    setFocus(id);
  };

  /* ----- Decisions ----- */

  const decide = (n: Node, what: Decision) => {
    if (!decidable(n)) return say("Not on the board: this piece can only be watched");
    const label = { keep: n.liked ? "Not kept" : "Keep", skip: n.skipped ? "Not skipped" : "Skip", must: n.must ? "Not a must" : "Must have", clear: "Undecided" }[what];
    change(
      n.id,
      (x) => {
        if (what === "clear") return { liked: undefined, skipped: undefined, must: undefined };
        if (what === "must") return x.must ? { must: undefined } : { must: true, liked: true, skipped: undefined };
        if (what === "keep") return x.liked ? { liked: undefined } : { liked: true, skipped: undefined };
        return x.skipped ? { skipped: undefined } : { skipped: true, liked: undefined, must: undefined };
      },
      label,
    );
  };
  const partsOf = (n: Node) => tidy(n.keep ?? []);
  const setParts = (n: Node, next: KeepRange[], label: string) => {
    const keep = tidy(next);
    const adds = keep.length > partsOf(n).length;
    change(n.id, () => ({ keep: keep.length ? keep : undefined, ...(adds ? { liked: true, skipped: undefined } : {}) }), label);
  };
  /** I or O at moment t: inside a part (or with one selected) it moves that part's edge; else it marks a new one. */
  const markAt = (n: Node, which: "in" | "out", t: number, dur: number) => {
    if (!decidable(n)) return say("Not on the board: this piece can only be watched");
    const parts = partsOf(n);
    const pending = openPart?.id === n.id ? openPart.t : null;
    const sel = selPart?.id === n.id && parts[selPart.i] ? selPart.i : -1;
    const i = pending != null ? -1 : sel >= 0 ? sel : parts.findIndex((r) => t >= r.in - 0.02 && t <= r.out + 0.02);
    if (which === "in") {
      if (i >= 0) {
        const r = parts[i];
        const v = clampN(t, parts[i - 1]?.out ?? 0, r.out - 0.2);
        if (Math.abs(v - r.in) < 0.01) return;
        setSelPart({ id: n.id, i });
        return setParts(n, parts.map((p, j) => (j === i ? { ...p, in: v } : p)), "Moved a good part's in");
      }
      setSelPart(null);
      return setOpenPart({ id: n.id, t });
    }
    if (pending != null) {
      // the clip looped past its end since I: the good part runs to the end
      const a = Math.min(pending, t),
        b = t <= pending + 0.05 ? dur || t : Math.max(pending, t);
      setOpenPart(null);
      if (b - a >= 0.2) setParts(n, [...parts, { in: a, out: b }], "A good part");
      return;
    }
    if (i >= 0) {
      const r = parts[i];
      const v = clampN(t, r.in + 0.2, parts[i + 1]?.in ?? (dur || t));
      if (Math.abs(v - r.out) < 0.01) return;
      setSelPart({ id: n.id, i });
      return setParts(n, parts.map((p, j) => (j === i ? { ...p, out: v } : p)), "Moved a good part's out");
    }
    // O with no I: from the end of the part before (or the start) to here
    const from = [...parts].reverse().find((r) => r.out <= t)?.out ?? 0;
    if (t - from >= 0.2) setParts(n, [...parts, { in: from, out: t }], "A good part");
  };
  /** G: I the first time, O the second. */
  const togglePart = (n: Node, t: number, dur: number) => markAt(n, openPart?.id === n.id ? "out" : "in", t, dur);
  const clearParts = (n: Node) => {
    if (openPart?.id === n.id) setOpenPart(null);
    setSelPart(null);
    if (!n.keep?.length) return say("No good parts on this clip");
    change(n.id, () => ({ keep: undefined }), "Cleared the good parts");
    say("Cleared the good parts", true);
  };
  /** ⇧I, ⇧O: to the in or out of the selected part, the part here, or the next (in) or last (out) one. */
  const partEdge = (n: Node, which: "in" | "out", t: number): number | null => {
    const parts = partsOf(n);
    let i = selPart?.id === n.id && parts[selPart.i] ? selPart.i : parts.findIndex((r) => t >= r.in && t <= r.out);
    if (i < 0) i = which === "in" ? parts.findIndex((r) => r.in > t) : parts.map((r) => r.out < t).lastIndexOf(true);
    if (i < 0) i = which === "in" ? 0 : parts.length - 1;
    if (!parts[i]) return null;
    setSelPart({ id: n.id, i });
    return parts[i][which];
  };
  const removePart = (n: Node, i: number) => {
    setSelPart(null);
    setParts(
      n,
      partsOf(n).filter((_, j) => j !== i),
      "Removed a good part",
    );
  };

  const remove = (n: Node) => {
    if (!onDelete) return;
    if (!deletable(n)) return say(n.whole ? "A broken-down film stays: delete it on the board" : "Not on the board: nothing to delete");
    if (open === n.id) {
      // in a clip: on to the next one
      const i = walk.indexOf(n.id);
      const next = walk.slice(i + 1).find((id) => byId.has(id) && id !== n.id) ?? walk.slice(0, i).reverse().find((id) => byId.has(id));
      setWalk((w) => w.filter((id) => id !== n.id));
      setOpen(next ?? null);
      if (next) setFocus(next);
    } else {
      const i = list.findIndex((x) => x.id === n.id);
      const next = list[i + 1] ?? list[i - 1];
      if (next) setFocus(next.id);
    }
    onDelete(n.id);
    record({ label: `Deleted ${nameOf(n)}`, undo: () => onRestore?.(n), redo: () => onDelete(n.id) });
    say(`Deleted ${nameOf(n)}`, !!onRestore);
  };
  const toStudio = (n: Node) => {
    if (isPiece(n) || !onOpenStudio?.(n)) say("This piece has no timeline of its own");
  };
  /** N: the next clip nobody decided on yet, after this one. */
  const nextTodo = (from: string | null, among: string[]) => {
    const i = from ? among.indexOf(from) : -1;
    const order = [...among.slice(i + 1), ...among.slice(0, i + 1)];
    return order.find((id) => {
      const n = byId.get(id);
      return n && decidable(n) && state(n) === "todo" && id !== from;
    });
  };

  /* ----- Footage coming in ----- */

  const poll = useCallback(async () => {
    try {
      const r = await fetch(`/api/footage?board=${encodeURIComponent(board)}`);
      if (r.ok) setFootage(await r.json());
    } catch {
      /* the next poll tries again */
    }
  }, [board]);
  useEffect(() => {
    void poll();
  }, [poll]);
  useEffect(() => {
    if (!footage?.running && !uploading) return;
    const t = setInterval(() => void poll(), 1500);
    return () => clearInterval(t);
  }, [footage?.running, uploading, poll]);

  const upload = async (files: File[]) => {
    const films = files.filter((f) => /\.(mov|mp4|m4v|mkv|webm|avi|mts|m2ts)$/i.test(f.name));
    if (!films.length) return setError("Those are not video files.");
    setError("");
    // new footage lands on the film's page, not in its cut: show every clip so it can be seen arriving
    if (!wide) onWide?.();
    setUploading({ done: 0, total: films.length });
    for (let i = 0; i < films.length; i++) {
      const f = films[i];
      try {
        const r = await fetch(`/api/footage/upload?board=${encodeURIComponent(board)}&page=${encodeURIComponent(page)}&name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
        if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || "Upload failed");
      } catch (err) {
        setError(`${f.name}: ${(err as Error).message}`);
      }
      setUploading({ done: i + 1, total: films.length });
      void poll();
    }
    setUploading(null);
  };
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    void upload([...e.dataTransfer.files]);
  };

  /* ----- The next step ----- */

  const kept = clips.filter((n) => n.liked && decidable(n));
  const startFilm = async () => {
    if (!kept.length) return say("Keep a clip first (K)");
    if (starting) return;
    setStarting(true);
    const parts: ReviewPart[] = [];
    for (const n of kept) {
      const ranges = tidy(n.keep ?? []);
      if (ranges.length) for (const r of ranges) parts.push({ n, in: r.in, dur: r.out - r.in });
      else {
        const d = n.duration ?? (await lengthOf(n.src!));
        if (d > 0) parts.push({ n, in: 0, dur: d });
      }
    }
    setStarting(false);
    if (parts.length) onStartFilm(parts);
  };

  /* ----- Grid keys (the player has its own) ----- */

  const cycleSort = () => {
    const i = SORTS.findIndex(([s]) => s === sort);
    const [next, label] = SORTS[(i + 1) % SORTS.length];
    setSort(next);
    say(`Sorted: ${label}`);
  };
  /** The tile above or below this one, by where they are drawn (headings break the rows). */
  const vertical = (id: string | null, dir: 1 | -1) => {
    const els = [...(grid.current?.querySelectorAll<HTMLElement>("[data-rv]") ?? [])];
    const cur = els.find((el) => el.dataset.rv === id);
    if (!cur) return els[0]?.dataset.rv;
    const c = cur.getBoundingClientRect();
    const cx = c.left + c.width / 2;
    const rows = els.map((el) => ({ id: el.dataset.rv!, r: el.getBoundingClientRect() })).filter(({ r }) => (dir > 0 ? r.top > c.top + 4 : r.top < c.top - 4));
    if (!rows.length) return undefined;
    const rowTop = dir > 0 ? Math.min(...rows.map(({ r }) => r.top)) : Math.max(...rows.map(({ r }) => r.top));
    const row = rows.filter(({ r }) => Math.abs(r.top - rowTop) < 4);
    return row.reduce((a, b) => (Math.abs(a.r.left + a.r.width / 2 - cx) < Math.abs(b.r.left + b.r.width / 2 - cx) ? a : b)).id;
  };

  useEffect(() => {
    if (open) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      e.stopPropagation(); // the Studio and the board under the review do not hear keys
      const k = e.key.toLowerCase();
      const i = Math.max(0, list.findIndex((n) => n.id === focus));
      const n = list[i];
      const tile = n ? tiles.get(n.id) : undefined;
      const go = (id: string | undefined) => {
        if (!id) return;
        setFocus(id);
        setSelPart(null);
        document.querySelector(`[data-rv="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
      };
      if ((e.metaKey || e.ctrlKey) && k === "z") undo(!e.shiftKey);
      else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void startFilm();
      else if (e.metaKey || e.ctrlKey) return;
      else if (e.altKey && e.code === "KeyX" && n) clearParts(n);
      else if (e.altKey) return;
      else if (e.key === "Escape") pop ? setPop(null) : selPart ? setSelPart(null) : openPart ? setOpenPart(null) : onClose();
      else if (e.key === "ArrowRight") go(list[Math.min(list.length - 1, i + 1)]?.id);
      else if (e.key === "ArrowLeft") go(list[Math.max(0, i - 1)]?.id);
      else if (e.key === "ArrowDown") go(vertical(focus, 1));
      else if (e.key === "ArrowUp") go(vertical(focus, -1));
      else if (e.key === "Enter" && n) openAt(n.id);
      else if (e.key === " " && tile) tile.play();
      else if (k === "n") {
        const next = nextTodo(n?.id ?? null, list.map((x) => x.id));
        next ? go(next) : say("Nothing left to review here");
      } else if (e.key === "?") togglePop("keys", document.querySelector<HTMLElement>(".rv-head .rv-keys-btn"));
      else if (e.key >= "1" && e.key <= "4") setFilter(FILTERS[Number(e.key) - 1][0]);
      else if (k === "s") cycleSort();
      else if (e.key === "-" || e.key === "_") setSize((s) => Math.max(0, s - 1));
      else if (e.key === "=" || e.key === "+") setSize((s) => Math.min(SIZES.length - 1, s + 1));
      else if (k === "p" && onWide) onWide();
      else if (k === "z") undo(!e.shiftKey);
      else if (!n) return;
      else if (k === "i" && e.shiftKey && tile) {
        const t = partEdge(n, "in", tile.moment());
        if (t != null) tile.seek(t);
      } else if (k === "o" && e.shiftKey && tile) {
        const t = partEdge(n, "out", tile.moment());
        if (t != null) tile.seek(t);
      } else if ((k === "i" || k === "o") && tile) markAt(n, k === "i" ? "in" : "out", tile.moment(), tile.dur());
      else if (k === "g" && tile) togglePart(n, tile.moment(), tile.dur());
      else if (e.key === "," || e.key === ".") tile?.step(e.key === "," ? -1 : 1);
      else if (k === "c" && tile && decidable(n)) tile.note();
      else if (k === "k") decide(n, "keep");
      else if (k === "x") decide(n, "skip");
      else if (k === "f") decide(n, "must");
      else if (k === "u") decide(n, "clear");
      else if (k === "e") toStudio(n);
      else if (e.key === "Backspace" || e.key === "Delete") selPart?.id === n.id ? removePart(n, selPart.i) : remove(n);
      else return;
      e.preventDefault();
    };
    const quiet = (e: KeyboardEvent) => !typing(e.target) && e.stopPropagation();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", quiet, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", quiet, true);
    };
  }); // eslint-disable-line

  const progress = footage?.running ? footage.done + (footage.current?.progress ?? 0) : 0;
  const current = open ? byId.get(open) : undefined;
  const scopeName = wide ? "Every clip in the project" : title;

  return (
    <div className="rv" onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()} onDrop={onDrop}>
      <header className="rv-head">
        <button className="icon rv-close" title="Back to the Studio  Esc" aria-label="Leave full screen" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6.5 2.5v4h-4M9.5 13.5v-4h4M6.5 6.5L2 2M9.5 9.5L14 14" />
          </svg>
        </button>
        <div className="rv-title">
          <h1>Media</h1>
          <span title={scopeName}>{scopeName}</span>
        </div>
        <nav className="rv-filters" aria-label="Show">
          {FILTERS.map(([f, label], i) => (
            <button key={f} className={`rv-filter${filter === f ? " on" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)} title={`${label}  ${i + 1}`}>
              {label} <span>{f === "all" ? clips.length : counts[f]}</span>
            </button>
          ))}
        </nav>
        <div className="rv-spacer" />
        {onWide ? (
          <button className={`icon rv-hb${wide ? " on" : ""}`} aria-pressed={!!wide} onClick={onWide} title={wide ? `Only this film's clips  P` : "Every clip in the project  P"} aria-label="Every clip in the project">
            {globeSvg}
          </button>
        ) : null}
        <button className={`icon rv-hb${pop?.what === "view" ? " on" : ""}`} onClick={(e) => togglePop("view", e.currentTarget)} title="Sort and size  S  -  =" aria-label="Sort and size" aria-expanded={pop?.what === "view"}>
          {viewSvg}
        </button>
        <button className="icon rv-hb" onClick={() => fileInput.current?.click()} title="Add footage, or drop files here" aria-label="Add footage">
          {Icon.plus}
        </button>
        <button className={`icon rv-hb rv-keys-btn${pop?.what === "keys" ? " on" : ""}`} onClick={(e) => togglePop("keys", e.currentTarget)} title="Keys  ?" aria-label="Keys" aria-expanded={pop?.what === "keys"}>
          {keysSvg}
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept="video/*,.mov,.mp4,.m4v,.mts"
          hidden
          onChange={(e) => {
            const fs = [...(e.target.files ?? [])];
            e.target.value = "";
            if (fs.length) void upload(fs);
          }}
        />
        {kept.length ? (
          <button className="primary rv-start" disabled={starting} onClick={() => void startFilm()} title="Opens the Studio with the kept clips in this order, only their good parts where marked  ⌘Enter">
            Start a film from {kept.length} kept
          </button>
        ) : null}
      </header>

      {footage?.running || uploading ? (
        <div className="rv-import">
          <div className="rv-import-text">
            {uploading ? `Sending ${uploading.done} of ${uploading.total}` : `Making light copies · ${footage!.done} of ${footage!.total}`}
            {footage?.running && footage.eta != null ? ` · about ${footage.eta < 90 ? `${footage.eta} s` : `${Math.round(footage.eta / 60)} min`} left` : ""}
            {footage?.current ? <span className="rv-import-file">{footage.current.name}</span> : null}
          </div>
          <div className="rv-import-bar">
            <i style={{ width: `${footage?.running && footage.total ? (progress / footage.total) * 100 : uploading ? (uploading.done / uploading.total) * 100 : 0}%` }} />
          </div>
        </div>
      ) : null}
      {error || footage?.failed.length ? (
        <div className="rv-error">
          {error || `${footage!.failed.length} could not be read: ${footage!.failed.map((f) => f.file.split("/").pop()).join(", ")}`}
        </div>
      ) : null}

      {clips.length ? (
        <div className="rv-grid" ref={grid} style={{ ["--rv-min" as string]: `${SIZES[size][0]}px` }}>
          {list.map((n, i) => {
            const g = groups?.get(n.id);
            return (
              <Fragment key={n.id}>
                {heads && g !== groups?.get(list[i - 1]?.id ?? "") ? <div className="rv-group">{g}</div> : null}
                <Tile
                n={n}
                focused={focus === n.id}
                openPart={openPart?.id === n.id ? openPart.t : null}
                sel={selPart?.id === n.id ? selPart.i : null}
                onOpen={() => openAt(n.id)}
                onDecide={(w) => decide(n, w)}
                onFocus={() => setFocus(n.id)}
                onDelete={onDelete && deletable(n) ? () => remove(n) : undefined}
                onPart={(t, d) => togglePart(n, t, d)}
                onSel={(j) => (setFocus(n.id), setSelPart(j == null ? null : { id: n.id, i: j }))}
                onParts={(next, label) => setParts(n, next, label)}
                  onNote={(c) => change(n.id, (x) => ({ comments: [...(x.comments ?? []), c] }), "An annotation")}
                />
              </Fragment>
            );
          })}
          {!list.length ? <div className="rv-none">Nothing here.</div> : null}
        </div>
      ) : (
        <div className="rv-empty">
          <h2>No clips yet</h2>
          <p>Drop footage here, or add it. Originals stay where they are.</p>
          <button className="primary" onClick={() => fileInput.current?.click()}>
            Add footage
          </button>
        </div>
      )}

      {pop?.what === "view" ? (
        <Pop anchor={pop.at} onClose={closePop} className="rv-view">
          <div className="rv-p-label">Sort</div>
          {SORTS.map(([s, label]) => (
            <button key={s} className={`rv-row${sort === s ? " on" : ""}`} onClick={() => setSort(s)}>
              <span className="rv-ck">{sort === s ? checkSvg : null}</span>
              {label}
            </button>
          ))}
          <div className="rv-p-label rv-view-size">Size</div>
          <div className="rv-sizes" role="radiogroup" aria-label="Size">
            {SIZES.map(([, label], i) => (
              <button key={label} role="radio" aria-checked={size === i} className={size === i ? "on" : ""} onClick={() => setSize(i)} title={i < size ? "Smaller  -" : i > size ? "Bigger  =" : undefined}>
                {label}
              </button>
            ))}
          </div>
        </Pop>
      ) : null}
      {pop?.what === "keys" ? (
        <Pop anchor={pop.at} onClose={closePop}>
          <KeysList />
        </Pop>
      ) : null}

      {toast ? (
        <div className="rv-gone" role="status" key={toast.at}>
          {toast.text}
          {toast.undo ? (
            <button onClick={() => (undo(true), setToast(null))}>
              Undo <kbd>Z</kbd>
            </button>
          ) : null}
        </div>
      ) : null}
      {current ? (
        <Player
          key="player"
          n={current}
          index={walk.indexOf(current.id)}
          total={walk.length}
          mark={openPart?.id === current.id ? openPart.t : null}
          sel={selPart?.id === current.id ? selPart.i : null}
          pop={pop}
          onPop={togglePop}
          onClosePop={closePop}
          onSel={(j) => setSelPart(j == null ? null : { id: current.id, i: j })}
          onClearMark={() => setOpenPart(null)}
          onMark={(w, t, d) => markAt(current, w, t, d)}
          onToggleMark={(t, d) => togglePart(current, t, d)}
          onEdge={(w, t) => partEdge(current, w, t)}
          onParts={(next, label) => setParts(current, next, label)}
          onClearParts={() => clearParts(current)}
          onRemovePart={(i) => removePart(current, i)}
          onDelete={onDelete && deletable(current) ? () => remove(current) : undefined}
          onStudio={isPiece(current) ? undefined : () => toStudio(current)}
          onUndo={undo}
          onStart={() => void startFilm()}
          onStep={(d) => {
            const i = walk.indexOf(current.id) + d;
            const next = walk[i] && byId.get(walk[i]);
            if (next) {
              setOpen(next.id);
              setFocus(next.id);
            }
          }}
          onNextTodo={() => {
            const next = nextTodo(current.id, walk);
            if (next) (setOpen(next), setFocus(next));
            else say("Nothing left to review here");
          }}
          onDecide={(w) => {
            decide(current, w);
            if (!decidable(current)) return;
            // a decision made: on to the next clip, like flicking through
            const turnsOn = (w === "keep" && !current.liked) || (w === "skip" && !current.skipped) || (w === "must" && !current.must);
            const next = walk[walk.indexOf(current.id) + 1];
            if (turnsOn && next && byId.get(next)) {
              setTimeout(() => {
                setOpen((o) => (o === current.id ? next : o));
                setFocus(next);
              }, 160);
            }
          }}
          onChange={(patch, label) => change(current.id, patch, label)}
          onMeasured={(d) => !current.duration && decidable(current) && onPatch(current.id, () => ({ duration: r2(d) }))}
          onClose={() => {
            setOpen(null);
            setSelPart(null);
            setTimeout(() => document.querySelector(`[data-rv="${CSS.escape(current.id)}"]`)?.scrollIntoView({ block: "nearest" }), 0);
          }}
        />
      ) : null}
    </div>
  );
}

/* ---------- One clip in the grid: its frame; on hover the clip itself, scrubbed by the pointer; Space plays it with sound ---------- */

/** What the grid's keys can ask of a tile: its moment and length, play, step, seek, an annotation. */
type TileApi = { play: () => void; note: () => void; moment: () => number; dur: () => number; seek: (t: number) => void; step: (frames: number) => void };
const tiles = new Map<string, TileApi>();
/** One clip plays at a time. */
let playingTile: HTMLVideoElement | null = null;
const playSvg = (
  <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor">
    <path d="M3.5 2v10l8.5-5z" />
  </svg>
);
const pauseSvg = (
  <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor">
    <rect x="3" y="2" width="3" height="10" rx="0.5" />
    <rect x="8" y="2" width="3" height="10" rx="0.5" />
  </svg>
);

function Tile({
  n,
  focused,
  openPart,
  sel,
  onOpen,
  onDecide,
  onFocus,
  onDelete,
  onPart,
  onSel,
  onParts,
  onNote,
}: {
  n: Node;
  focused: boolean;
  /** Where a good part was started on this clip (I, or G's first press), else null. */
  openPart: number | null;
  /** The good part selected on this clip. */
  sel: number | null;
  onOpen: () => void;
  onDecide: (w: "keep" | "skip" | "must") => void;
  onFocus: () => void;
  onDelete?: () => void;
  /** The good-part toggle at this moment: starts a part, or ends the one started. */
  onPart: (t: number, dur: number) => void;
  onSel: (i: number | null) => void;
  onParts: (next: KeepRange[], label: string) => void;
  onNote: (c: Comment) => void;
}) {
  const [hover, setHover] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [dur, setDur] = useState(n.duration ?? lengths.get(n.src ?? "") ?? 0);
  const [at, setAt] = useState<number | null>(null);
  const [writing, setWriting] = useState<{ t: number; text: string } | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const last = useRef(0); // the last moment looked at, kept after the pointer leaves
  const s = state(n);
  const fixed = !decidable(n);
  const poster = n.src ? small(n.src, 480, Math.round(Math.min(1, (n.duration ?? 2) * 0.3) * 10) / 10) : "";
  const moment = () => (playing && video.current ? video.current.currentTime : (at ?? last.current));
  // a clip with no length known yet asks the file (the good parts and the bar need it)
  useEffect(() => {
    if (dur || !n.src) return;
    let live = true;
    void lengthOf(n.src).then((d) => live && d > 0 && setDur(d));
    return () => void (live = false);
  }, [n.src, dur]);
  const scrub = (e: RPointerEvent) => {
    if (playing || e.buttons) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const v = video.current;
    const d = v && Number.isFinite(v.duration) ? v.duration : dur;
    if (!d) return;
    setAt(f * d);
    last.current = f * d;
    if (v && v.readyState >= 1) v.currentTime = f * d;
  };
  const seek = (t: number) => {
    const v = video.current;
    const d = v && Number.isFinite(v.duration) ? v.duration : dur;
    const to = clampN(t, 0, Math.max(0, d - 0.01));
    setAt(to);
    last.current = to;
    if (v && v.readyState >= 1) v.currentTime = to;
  };
  const play = () => {
    // the video is there on hover; one frame later when the key came first
    const go = () => {
      const v = video.current;
      if (!v) return;
      if (!v.paused) return v.pause();
      if (playingTile && playingTile !== v) playingTile.pause();
      playingTile = v;
      v.muted = false;
      if (v.currentTime >= (v.duration || dur) - 0.05) v.currentTime = 0;
      void v.play().catch(() => {});
    };
    if (video.current) go();
    else (flushSync(() => setPlaying(true)), go());
  };
  const note = () => {
    video.current?.pause();
    flushSync(() => setWriting({ t: moment(), text: "" }));
  };
  const saveNote = () => {
    const text = writing?.text.trim();
    if (writing && text) onNote({ by: "You", text, at: new Date().toISOString(), t: Math.round(writing.t * 10) / 10 } as Comment);
    setWriting(null);
  };
  const step = (frames: number) => {
    const v = video.current;
    if (!v) return seek(moment() + frames * FRAME);
    v.pause();
    seek(v.currentTime + frames * FRAME);
  };
  tiles.set(n.id, { play, note, moment, dur: () => dur, seek, step });
  useEffect(() => () => void tiles.delete(n.id), [n.id]);
  const t = at;
  const pct = (x: number) => `${dur ? Math.min(100, (x / dur) * 100) : 0}%`;
  const notes = (n.comments ?? []).filter((c) => c.t != null);
  const parts = tidy(n.keep ?? []);
  return (
    <div
      className={`rv-tile ${fixed ? "piece" : s}${focused ? " focus" : ""}${playing ? " playing" : ""}${sel != null ? " has-sel" : ""}`}
      data-rv={n.id}
      onPointerEnter={() => (setHover(true), onFocus())}
      onPointerLeave={() => (setHover(false), setAt(null))}
    >
      <div className="rv-tile-pic" onPointerMove={scrub} onClick={onOpen} title="Open  Enter">
        {poster ? <img src={poster} alt="" loading="lazy" draggable={false} /> : null}
        {(hover || playing) && n.src ? (
          <video
            ref={video}
            src={fileSrc(n.src)}
            muted={!playing}
            playsInline
            preload="auto"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => playing && (setAt(e.currentTarget.currentTime), (last.current = e.currentTarget.currentTime))}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d)) {
                lengths.set(n.src!, d);
                setDur(d);
                if (at != null) e.currentTarget.currentTime = Math.min(at, d);
              }
            }}
          />
        ) : null}
        {dur ? (
          <div className="rv-tile-track">
            {openPart != null ? <i className="part open" style={{ left: pct(openPart), width: `calc(${pct(Math.max(openPart, t ?? openPart))} - ${pct(openPart)})` }} /> : null}
            {notes.map((c, i) => (
              <b key={i} style={{ left: pct(c.t!) }} title={c.text} />
            ))}
            {fixed ? null : <Parts parts={parts} dur={dur} sel={sel} compact onSel={onSel} onChange={onParts} onSeek={seek} />}
          </div>
        ) : null}
        {(hover || playing) && t != null && dur ? <div className="rv-tile-head" style={{ left: pct(t) }} /> : null}
        <button className="rv-tile-play" title={playing ? "Pause  Space" : "Play with sound  Space"} aria-label={playing ? "Pause" : "Play"} onClick={(e) => (e.stopPropagation(), play())}>
          {playing ? pauseSvg : playSvg}
        </button>
        <span className="rv-tile-len">{dur ? (t != null && (hover || playing) ? `${short(t)} / ${short(dur)}` : short(dur)) : ""}</span>
        {n.must ? (
          <span className="rv-tile-star" title="Must have">
            {Icon.star(true)}
          </span>
        ) : null}
        {fixed ? (
          <span className="rv-tile-state" title="Used in the cut, not a card on the board: watch only">
            Piece
          </span>
        ) : s !== "todo" ? (
          <span className={`rv-tile-state ${s}`}>{s === "kept" ? "Kept" : "Skipped"}</span>
        ) : null}
        {writing ? (
          <div className="rv-tile-write" onClick={(e) => e.stopPropagation()} onPointerMove={(e) => e.stopPropagation()}>
            <span className="rv-note-t">{clock(writing.t)}</span>
            <textarea
              autoFocus
              value={writing.text}
              placeholder="Annotate this moment · Enter"
              onChange={(e) => setWriting({ ...writing, text: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), saveNote());
                if (e.key === "Escape") (e.preventDefault(), setWriting(null));
              }}
              onBlur={saveNote}
            />
          </div>
        ) : null}
      </div>
      <div className="rv-tile-bar">
        <span className="rv-tile-name">{nameOf(n)}</span>
        {n.comments?.length ? (
          <span className="rv-tile-count" title={`${n.comments.length} ${n.comments.length === 1 ? "annotation" : "annotations"}`}>
            {Icon.annotation}
            {n.comments.length}
          </span>
        ) : null}
        {fixed ? null : (
          <span className="rv-tile-tools">
            <button className={s === "kept" ? "on" : ""} title="Keep  K" aria-label="Keep" onClick={() => onDecide("keep")}>
              {checkSvg}
            </button>
            <button className={s === "skipped" ? "on" : ""} title="Skip  X" aria-label="Skip" onClick={() => onDecide("skip")}>
              {skipSvg}
            </button>
            <button className={n.must ? "on" : ""} title="Must have  F" aria-label="Must have" onClick={() => onDecide("must")}>
              {Icon.star(!!n.must)}
            </button>
            <button className={openPart != null ? "on" : ""} title={openPart != null ? "End the good part here  O" : "Good part: in here, again for out  I O"} aria-label="Good part" onClick={() => onPart(moment(), dur)}>
              {partGlyph}
            </button>
            <button className={writing ? "on" : ""} title="Annotate this moment  C" aria-label="Annotate" onClick={note}>
              {Icon.annotation}
            </button>
            {onDelete ? (
              <button title="Delete  ⌫" aria-label="Delete" onClick={onDelete}>
                {Icon.trash}
              </button>
            ) : null}
          </span>
        )}
      </div>
    </div>
  );
}

/* ---------- The player: one clip large, the decisions on keys ---------- */

function Player({
  n,
  index,
  total,
  mark,
  sel,
  pop,
  onPop,
  onClosePop,
  onSel,
  onClearMark,
  onMark,
  onToggleMark,
  onEdge,
  onParts,
  onClearParts,
  onRemovePart,
  onDelete,
  onStudio,
  onUndo,
  onStart,
  onStep,
  onNextTodo,
  onDecide,
  onChange,
  onMeasured,
  onClose,
}: {
  n: Node;
  index: number;
  total: number;
  /** Where a good part was started (I), else null. */
  mark: number | null;
  sel: number | null;
  pop: { what: "view" | "keys"; at: HTMLElement } | null;
  onPop: (what: "view" | "keys", at: HTMLElement | null) => void;
  onClosePop: () => void;
  onSel: (i: number | null) => void;
  onClearMark: () => void;
  onMark: (which: "in" | "out", t: number, dur: number) => void;
  onToggleMark: (t: number, dur: number) => void;
  /** The moment of a good part's in or out (it selects that part), or null. */
  onEdge: (which: "in" | "out", t: number) => number | null;
  onParts: (next: KeepRange[], label: string) => void;
  onClearParts: () => void;
  onRemovePart: (i: number) => void;
  onDelete?: () => void;
  onStudio?: () => void;
  onUndo: (back: boolean) => void;
  onStart: () => void;
  onStep: (d: number) => void;
  onNextTodo: () => void;
  onDecide: (w: Decision) => void;
  onChange: (patch: (n: Node) => Partial<Node>, label: string) => void;
  onMeasured: (dur: number) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);
  const keysBtn = useRef<HTMLButtonElement>(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(n.duration ?? 0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(() => localStorage.getItem("review-muted") === "1");
  const [writing, setWriting] = useState<{ t: number; text: string; kind?: Comment["kind"] } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null); // the annotation just added, lit up for a moment
  const [uses, setUses] = useState<HTMLElement | null>(null);
  const fixed = !decidable(n);
  const s = state(n);
  const parts = tidy(n.keep ?? []);

  // a new clip: from the start, playing
  useEffect(() => {
    onClearMark();
    onSel(null);
    setWriting(null);
    setUses(null);
    setT(0);
    setDur(n.duration ?? lengths.get(n.src ?? "") ?? 0);
    setPlaying(true);
  }, [n.id]); // eslint-disable-line
  useEffect(() => {
    localStorage.setItem("review-muted", muted ? "1" : "0");
  }, [muted]);
  // the playhead, smooth
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = video.current;
      if (v) setT(v.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const now = () => video.current?.currentTime ?? 0;
  const length = () => {
    const v = video.current;
    return v && Number.isFinite(v.duration) ? v.duration : dur;
  };
  const seek = (to: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = clampN(to, 0, Math.max(0, length() - 0.01));
  };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  };
  const frame = (d: number) => {
    video.current?.pause();
    seek(now() + d * FRAME);
  };
  const comment = () => {
    if (fixed) return;
    if (writing) return void note.current?.focus();
    video.current?.pause();
    // drawn and focused at once, so the first letters typed right after C land in the box
    flushSync(() => setWriting({ t: now(), text: "" }));
    note.current?.focus();
  };
  const saveNote = () => {
    if (!writing) return;
    const text = writing.text.trim();
    if (text) {
      const at = new Date().toISOString();
      onChange((x) => ({ comments: [...(x.comments ?? []), { by: "You", text, at, t: Math.round(writing.t * 10) / 10, ...(writing.kind ? { kind: writing.kind } : {}) } as Comment] }), "An annotation");
      setFresh(at);
      void video.current?.play().catch(() => {});
    }
    setWriting(null);
  };
  // the new row: into view, then the light fades
  useEffect(() => {
    if (!fresh) return;
    document.querySelector(`.rv-note[data-at="${CSS.escape(fresh)}"]`)?.scrollIntoView({ block: "nearest" });
    const id = setTimeout(() => setFresh(null), 900);
    return () => clearTimeout(id);
  }, [fresh, n.comments?.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // a box being typed in gets its keys (React listens below the window); the board never does
      if (typing(e.target)) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setWriting(null);
        }
        return;
      }
      e.stopPropagation();
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && k === "z") onUndo(!e.shiftKey);
      else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") onStart();
      else if (e.metaKey || e.ctrlKey) return;
      else if (e.altKey && e.code === "KeyX") onClearParts();
      else if (e.altKey) return;
      else if (e.key === "Escape") pop ? onClosePop() : uses ? setUses(null) : sel != null ? onSel(null) : mark != null ? onClearMark() : onClose();
      else if (e.key === "ArrowRight" && e.shiftKey) seek(now() + 1);
      else if (e.key === "ArrowLeft" && e.shiftKey) seek(now() - 1);
      else if (e.key === "ArrowRight" || e.key === "ArrowDown") onStep(1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") onStep(-1);
      else if (e.key === "," || e.key === ".") frame(e.key === "," ? -1 : 1);
      else if (e.key === " ") toggle();
      else if (e.key === "?") onPop("keys", keysBtn.current);
      else if (k === "n") onNextTodo();
      else if (k === "m") setMuted((m) => !m);
      else if (k === "z") onUndo(!e.shiftKey);
      else if (k === "e" && onStudio) onStudio();
      else if (fixed) return;
      else if (k === "k") onDecide("keep");
      else if (k === "x") onDecide("skip");
      else if (k === "f") onDecide("must");
      else if (k === "u") onDecide("clear");
      else if (k === "c") comment();
      else if ((k === "i" || k === "o") && e.shiftKey) {
        const at = onEdge(k === "i" ? "in" : "out", now());
        if (at != null) (video.current?.pause(), seek(at));
      } else if (k === "i" || k === "o") onMark(k === "i" ? "in" : "out", now(), length());
      else if (k === "g") onToggleMark(now(), length());
      else if (e.key === "Backspace" || e.key === "Delete") sel != null ? onRemovePart(sel) : onDelete?.();
      else return;
      e.preventDefault();
    };
    const quiet = (e: KeyboardEvent) => !typing(e.target) && e.stopPropagation();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", quiet, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", quiet, true);
    };
  }); // eslint-disable-line

  const scrubTo = (e: RPointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * length());
  };
  const pct = (x: number) => `${dur ? Math.min(100, (x / dur) * 100) : 0}%`;
  const notes = [...(n.comments ?? [])].sort((a, b) => (a.t ?? -1) - (b.t ?? -1));
  const inPart = parts.findIndex((r) => t >= r.in && t <= r.out);

  return (
    <div className="rv-player">
      <div className="rv-p-top">
        <button className="rv-back" onClick={onClose} title="Back to all clips  Esc">
          All clips
        </button>
        <span className="rv-p-pos">
          {index + 1} of {total}
        </span>
        <span className="rv-spacer" />
        {onStudio ? (
          <button className="icon rv-hb" onClick={onStudio} title="Open in the Studio  E" aria-label="Open in the Studio">
            {Icon.film}
          </button>
        ) : null}
        <button ref={keysBtn} className={`icon rv-hb${pop?.what === "keys" ? " on" : ""}`} onClick={(e) => onPop("keys", e.currentTarget)} title="Keys  ?" aria-label="Keys" aria-expanded={pop?.what === "keys"}>
          {keysSvg}
        </button>
      </div>

      <div className="rv-p-body">
        <div className="rv-p-stage">
          <video
            ref={video}
            src={fileSrc(n.src ?? "")}
            autoPlay
            loop
            playsInline
            muted={muted}
            preload="auto"
            onClick={toggle}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d)) {
                setDur(d);
                lengths.set(n.src!, d);
                onMeasured(d);
              }
            }}
          />
          <button className="rv-nav prev" disabled={index <= 0} onClick={() => onStep(-1)} title="Previous clip  ←">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M12.5 4l-6 6 6 6" />
            </svg>
          </button>
          <button className="rv-nav next" disabled={index >= total - 1} onClick={() => onStep(1)} title="Next clip  →">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M7.5 4l6 6-6 6" />
            </svg>
          </button>
        </div>

        <aside className="rv-p-side">
          <div className="rv-p-name">{nameOf(n)}</div>
          {n.taken ? <div className="rv-p-meta">{new Date(n.taken).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div> : null}
          {fixed ? <p className="rv-p-hint">Used in the cut, not a card on the board: watch only.</p> : null}

          {fixed ? null : (
            <div className="rv-p-group">
              <div className="rv-p-label">Use it as</div>
              <div className="rv-kinds">
                {USES.filter((u) => n.use?.includes(u)).map((u) => (
                  <button key={u} className="on" title="Click to take it off" onClick={() => onChange((x) => ({ use: (x.use ?? []).filter((v) => v !== u).length ? (x.use ?? []).filter((v) => v !== u) : undefined }), `Not ${u}`)}>
                    {u}
                  </button>
                ))}
                <button className={`rv-kinds-more${uses ? " on" : ""}`} title="Use it as…" aria-expanded={!!uses} onClick={(e) => {
                    const at = e.currentTarget;
                    setUses((u) => (u ? null : at));
                  }}>
                  {Icon.plus}
                </button>
              </div>
            </div>
          )}

          {parts.length || mark != null ? (
            <div className="rv-p-group">
              <div className="rv-p-label">Good parts</div>
              {parts.map((r, i) => (
                <div className={`rv-part${sel === i ? " sel" : ""}`} key={`${r.in}-${i}`}>
                  <button
                    className="rv-part-time"
                    title="Select it and go there"
                    onClick={() => {
                      onSel(i);
                      seek(r.in);
                    }}
                  >
                    {clock(r.in)} to {clock(r.out)}
                  </button>
                  <button className="ghost rv-x" title={sel === i ? "Remove this part  ⌫" : "Remove this part"} aria-label="Remove this part" onClick={() => onRemovePart(i)}>
                    {Icon.close}
                  </button>
                </div>
              ))}
              {mark != null ? <p className="rv-p-hint">From {clock(mark)} · O to end it, Esc to let go</p> : null}
            </div>
          ) : null}

          <div className="rv-p-group">
            {notes.length || writing ? <div className="rv-p-label">Annotations{notes.length ? ` · ${notes.length}` : ""}</div> : null}
            {notes.map((c, i) => (
              <div className={`rv-note${c.at === fresh ? " fresh" : ""}`} data-at={c.at} key={`${c.at}-${i}`}>
                {c.t != null ? (
                  <button className="rv-note-t" onClick={() => seek(c.t!)}>
                    {clock(c.t)}
                  </button>
                ) : null}
                <span>
                  {c.kind ? <b className={`rv-kind ${c.kind}`}>{kindLabel(c.kind)}</b> : null}
                  {c.text}
                </span>
                <button className="ghost rv-x" title="Delete annotation" aria-label="Delete annotation" onClick={() => onChange((x) => ({ comments: (x.comments ?? []).filter((k) => k.at !== c.at) }), "Deleted an annotation")}>
                  {Icon.close}
                </button>
              </div>
            ))}
            {writing ? (
              <div className="rv-write">
                <div className="rv-kinds">
                  {KINDS.map((x) => (
                    <button
                      key={x.k}
                      className={writing.kind === x.k ? "on" : ""}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setWriting({ ...writing, kind: writing.kind === x.k ? undefined : x.k })}
                    >
                      {x.label}
                    </button>
                  ))}
                </div>
                <span className="rv-note-t">{clock(writing.t)}</span>
                <textarea
                  ref={note}
                  value={writing.text}
                  placeholder="Annotate this moment · Enter to add"
                  onChange={(e) => setWriting({ ...writing, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      saveNote();
                    }
                  }}
                  onBlur={() => !writing.text.trim() && setWriting(null)}
                />
              </div>
            ) : null}
          </div>
        </aside>
      </div>

      <div className="rv-p-controls">
        <div className="rv-p-time">
          <button className="rv-play" onClick={toggle} title={playing ? "Pause  Space" : "Play  Space"} aria-label={playing ? "Pause" : "Play"}>
            {playing ? (
              <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
                <rect x="3" y="2" width="3" height="10" rx="0.5" />
                <rect x="8" y="2" width="3" height="10" rx="0.5" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
                <path d="M3.5 2v10l8.5-5z" />
              </svg>
            )}
          </button>
          <span>
            {clock(t)} / {clock(dur)}
          </span>
          <button className="icon rv-mute" onClick={() => setMuted((m) => !m)} title={muted ? "Sound on  M" : "Sound off  M"} aria-label={muted ? "Sound on" : "Sound off"}>
            {muted ? Icon.muted : Icon.sound}
          </button>
        </div>
        <div
          className="rv-scrub"
          ref={bar}
          title="Drag to scrub · , . one frame · ⇧← ⇧→ one second"
          onPointerDown={(e) => {
            if (!(e.target as Element).closest(".rv-part-span")) onSel(null);
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            scrubTo(e);
          }}
          onPointerMove={(e) => e.buttons === 1 && scrubTo(e)}
        >
          <div className="rv-scrub-played" style={{ width: pct(t) }} />
          {mark != null ? <div className="rv-scrub-part open" style={{ left: pct(Math.min(mark, t)), width: `calc(${pct(Math.max(mark, t))} - ${pct(Math.min(mark, t))})` }} /> : null}
          {fixed ? null : <Parts parts={parts} dur={dur} sel={sel} onSel={onSel} onChange={onParts} onSeek={(v) => (video.current?.pause(), seek(v))} />}
          {notes
            .filter((c) => c.t != null)
            .map((c, i) => (
              <div key={i} className={`rv-scrub-note${c.at === fresh ? " fresh" : ""}`} style={{ left: pct(c.t!) }} title={c.text} />
            ))}
          <div className="rv-scrub-head" style={{ left: pct(t) }} />
        </div>

        {fixed ? null : (
          <div className="rv-p-acts">
            <button className={`rv-act skip${s === "skipped" ? " on" : ""}`} onClick={() => onDecide("skip")} title="Skip  X · again or U to undo">
              Skip
            </button>
            <button className={`rv-act keep${s === "kept" ? " on" : ""}`} onClick={() => onDecide("keep")} title="Keep  K · again or U to undo">
              Keep
            </button>
            <span className="rv-act-gap" />
            <button className={`rv-act icon${n.must ? " on" : ""}`} onClick={() => onDecide("must")} title="Must have  F" aria-label="Must have">
              {Icon.star(!!n.must)}
            </button>
            <button
              className={`rv-act icon${mark != null || inPart >= 0 ? " on" : ""}`}
              onClick={() => onToggleMark(now(), length())}
              title={mark != null ? "End the good part here  O" : inPart >= 0 ? "In a good part: I and O move its edges" : "Good part: in here, again for out  I O"}
              aria-label="Good part"
            >
              {partGlyph}
            </button>
            <button className={`rv-act icon${writing ? " on" : ""}`} onClick={comment} title="Annotate  C" aria-label="Annotate">
              {Icon.annotation}
            </button>
          </div>
        )}
      </div>

      {uses ? (
        <Pop anchor={uses} onClose={() => setUses(null)} className="rv-uses">
          <div className="rv-p-label">Use it as</div>
          {USES.map((u) => {
            const on = !!n.use?.includes(u);
            return (
              <button
                key={u}
                className={`rv-row${on ? " on" : ""}`}
                onClick={() =>
                  onChange((x) => {
                    const use = on ? (x.use ?? []).filter((v) => v !== u) : [...(x.use ?? []), u];
                    return { use: use.length ? use : undefined };
                  }, on ? `Not ${u}` : u)
                }
              >
                <span className="rv-ck">{on ? checkSvg : null}</span>
                {u}
              </button>
            );
          })}
        </Pop>
      ) : null}
    </div>
  );
}
