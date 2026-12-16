import type React from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent as RDragEvent, type PointerEvent as RPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Engine, filmNames, HW, RULER, type Tool } from "./engine";
import { ClipPlayer, playClip } from "./ClipPlayer";
import { Isolate, openIsolate } from "./Isolate";
import type { Node as BoardNode } from "../types";
import { frameOf, linkedNode, MakeEntry, makeKeys, MakePanel, useMakeFollow, type MakeApi, type MakeSeed, type Role } from "./Make";
import { onFileChange } from "../live";
import { audio, breakdown, ensureBreakdown, fastUrl, loadBuffer, onBreakdowns, peaksOf, releaseVideos, retryBreakdown, saveLines, setVideoHost, soundFile, spriteCell, spriteOf, spriteReady, spriteUrl } from "./media";
import { base, clamp, defaultEdit, end, fileUrl, FPS, fromDb, liftLayers, once, pieceIsPic, piecesOf, SHAPES, stemName, tc, toDb, uid, type Breakdown, type Clip, type Edit, type Manifest, type Note, type Piece, type Shape } from "./model";
import { CODE_FX, LOOKS, MOVES, Picture, type Grade, type Transform } from "./gl";
import { exportCut, sizeOf } from "./render";
import { success } from "../Support";
import { caption } from "./scene";
import { small } from "../Item";
import type { MediaScope } from "../review/scope";
import "./studio.css";

/** A video to open; `at` (seconds in the film) opens it on that shot; `make` starts a new film from shots on the board. */
export type StudioVideo = { id: string; film: string; name: string; at?: number; /** The board page its node is on: Media lists that page's videos only. */ page?: string; /** A piece of footage the cut uses that is not a node on the board itself (no timeline of its own). */ piece?: boolean; /** shot number → its notes from the board (what it shows), for search */ facts?: Record<number, string>; make?: { /** a section's own cut: opened under this id (no new "~" cut) */ id?: string; name: string; shots: { /** "frame": a still picture (film is the picture) */ kind?: "shot" | "frame"; film: string; in: number; dur: number; name: string; thumb?: string }[] } };
export const PIECE_MIME = "application/x-shutta-piece";
/** The piece being dragged right now (dataTransfer cannot be read while dragging over). */
export let dragging: Piece | null = null;
/** The library piece clicked last: Q, W, E and D put it in. */
let picked: Piece | null = null;

type Tab = StudioVideo & { edit: Edit | null; undo: string[]; redo: string[]; head: number; pps: number; t0: number };

const STAGES: [string, string][] = [
  ["proxy", "Preparing smooth playback"],
  ["sprite", "Thumbnails"],
  ["shots", "Shots and frames"],
  ["peaks", "Waveform"],
  ["stems", "Sound split into stems"],
  ["hits", "Finding the hits"],
  ["beats", "Finding the beat"],
  ["words", "Finding the words"],
  ["sfx", "Naming the sounds"],
  ["moves", "Reading the camera moves"],
];
/** What a library entry shows of its breakdown; it re-renders only when this changes. */
const bsig = (film: string) => {
  const b = breakdown(film);
  const m = b.manifest;
  return `${b.state}|${Math.round((b.progress ?? 0) * 20)}|${b.stage ?? ""}|${m?.shots?.length ?? 0}|${m?.stems?.length ?? 0}|${m?.hits?.length ?? 0}|${b.error ?? ""}|${Math.round((b.eta ?? 0) / 5)}|${spriteReady(m) ? 1 : 0}`;
};
const stageIndex = (b: Breakdown) => {
  if (b.state === "done") return STAGES.length;
  const i = STAGES.findIndex(([k]) => k === b.stage);
  if (i >= 0) return i;
  // waiting between its two jobs: the first stage not done yet
  const next = STAGES.findIndex(([k]) => !b.manifest?.done?.includes(k));
  return next < 0 ? 0 : next;
};

const I = memo(function I({ n }: { n: string }) {
  const P: Record<string, string> = {
    play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>',
    pause: '<path d="M8 5v14M16 5v14" stroke-width="3"/>',
    prev: '<path d="M15 5l-7 7 7 7"/>',
    next: '<path d="M9 5l7 7-7 7"/>',
    start: '<path d="M6 5v14"/><path d="M19 5l-10 7 10 7z" fill="currentColor"/>',
    loop: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
    cursor: '<path d="M5 3l14 7.5-6.2 1.7L10 19z" stroke-linejoin="round"/>',
    hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-.5a6 6 0 0 1-5-2.7L3.3 14a1.5 1.5 0 0 1 2.4-1.8L8 14.5" stroke-linejoin="round"/>',
    range: '<path d="M6 4v16M18 4v16M6 12h12"/><path d="M9 9l-3 3 3 3M15 9l3 3-3 3"/>',
    blade: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
    unlink: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/><path d="M4 4l16 16"/>',
    magnet: '<path d="M5 4h4v7a3 3 0 0 0 6 0V4h4v7a7 7 0 0 1-14 0z" stroke-linejoin="round"/><path d="M5 8h4M15 8h4"/>',
    split: '<path d="M12 3v18"/><path d="M8 8l-3.5 4L8 16M16 8l3.5 4L16 16"/>',
    zin: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5M11 8v6M8 11h6"/>',
    zout: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5M8 11h6"/>',
    fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    full: '<rect x="3" y="4" width="18" height="16" rx="2"/>',
    pop: '<rect x="3" y="4" width="18" height="16" rx="2" stroke-dasharray="2 2.4"/><rect x="7" y="8" width="10" height="8" rx="1.5"/>',
    left: '<rect x="2.5" y="4.5" width="19" height="15" rx="4.5"/><rect x="6.2" y="8.3" width="2.6" height="7.4" rx="1.3"/>',
    right: '<rect x="2.5" y="4.5" width="19" height="15" rx="4.5"/><rect x="15.2" y="8.3" width="2.6" height="7.4" rx="1.3"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    ear: '<path d="M11 5L6 9H3v6h3l5 4z" fill="currentColor" stroke="none"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
    still: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.2"/>',
    board: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    chev: '<path d="M9 6l6 6-6 6"/>',
    keys: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h1M10.5 10h1M14.5 10h1M7 14h10"/>',
    note: '<path d="M4.5 5h15v11h-9l-4.5 3.5V16h-1.5z" stroke-linejoin="round"/>',
    check: '<path d="M5.5 12.5l4 4L18.5 7.5"/>',
    pen: '<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z" stroke-linejoin="round"/><path d="M13.5 7l3.5 3.5"/>',
    erase: '<path d="M9 14l-4-4 5-5 9 9-5 5H9"/><path d="M20 20H9"/>',
        sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    lanes: '<path d="M4 6v2M7 4.5v5M10 6v2M13 5v4M16 6v2M19 5.5v3"/><path d="M4 15v2M7 13.5v5M10 15v2M13 14v4M16 15v2M19 14.5v3"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
    mute: '<path d="M11 5L6 9H3v6h3l5 4z" fill="currentColor" stroke="none"/><path d="M16 9l5 6M21 9l-5 6"/>',
    solo: '<circle cx="12" cy="12" r="8"/><path d="M14.5 9.5a2.5 2.5 0 0 0-5 0c0 3 5 2 5 5a2.5 2.5 0 0 1-5 0"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>',
    metronome: '<path d="M9 3h6l4 18H5z" stroke-linejoin="round"/><path d="M12 15l5-9M7.5 15h9"/>',
    rename: '<path d="M4 20h4L19 9l-4-4L4 16z" stroke-linejoin="round"/><path d="M13 20h7"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
    speed: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-6"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none"/>',
    claude: '<path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 3.5v-3.5a2 2 0 0 1-2-2z" stroke-linejoin="round"/><path d="M9 10.5h6"/>',
    run: '<path d="M8 5.5v13l10-6.5z" stroke-linejoin="round"/><path d="M4 8v8"/>',
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: P[n] ?? "" }} />;
});

/** Hear a piece on its own (a stem, a hit, a clip's sound). One at a time. */
let auditioning: AudioBufferSourceNode | null = null;
const hearSubs = new Set<() => void>();
const hearKey = (p: { src: string; stem?: string; in: number }) => `${p.src}|${p.stem}|${p.in}`;
let heardNow = "";
/** The piece being heard right now (its key); every row that shows one hears about a change. */
const hearing = {
  get key() {
    return heardNow;
  },
  set key(k: string) {
    heardNow = k;
    hearSubs.forEach((f) => f());
  },
};
function useHearing() {
  const [, set] = useState(0);
  useEffect(() => {
    const f = () => set((n) => n + 1);
    hearSubs.add(f);
    return () => void hearSubs.delete(f);
  }, []);
  return heardNow;
}
/** Set by the open Studio, so hearing can say when a sound will not load. */
let hearNote: (s: string) => void = () => {};
async function hear(p: { film: string; src: string; stem?: string; in: number; dur: number }) {
  const key = hearKey(p);
  const again = auditioning && hearing.key === key;
  auditioning?.stop();
  auditioning = null;
  hearing.key = "";
  if (again) return hearNote("Stopped");
  const a = audio();
  void a.resume();
  hearing.key = key;
  const b = await loadBuffer(soundFile(p.src, p.film, p.stem));
  if (hearing.key !== key) return;
  if (!b) return hearNote("This sound would not load. Try again in a moment");
  const s = a.createBufferSource();
  s.buffer = b;
  const g = a.createGain();
  const t = a.currentTime + 0.01;
  const d = p.dur; // the whole piece: a click on it again stops it
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(1, t + 0.005);
  g.gain.setValueAtTime(1, t + Math.max(0.006, d - 0.03));
  g.gain.linearRampToValueAtTime(0, t + d);
  s.connect(g).connect(a.destination);
  s.start(t, p.in, d);
  auditioning = s;
  s.onended = () => {
    if (auditioning === s) (auditioning = null), (hearing.key = "");
  };
  hearNote(`Playing ${stemName(p.stem ?? "mix").toLowerCase()}. Click again to stop`);
}
const stopHearing = () => {
  auditioning?.stop();
  auditioning = null;
  if (hearing.key) hearing.key = "";
};
/** One sound to use: click the row to hear it (again to stop), drag it into the timeline. */
function SoundRow({ p, name, sub, title, a, b, onAdd }: { p: Piece; name: React.ReactNode; sub?: string; title?: string; a?: number; b?: number; onAdd: (p: Piece) => void }) {
  const on = useHearing() === hearKey(p);
  return (
    <div className={`stx-snd${on ? " on" : ""}`} {...dragProps(p, onAdd)} onClick={() => void hear(p)} title={title ?? `${p.name}: click to hear, drag to use`}>
      <span className="stx-snd-play" aria-hidden="true">
        <I n={on ? "stop" : "play"} />
      </span>
      <span className="stx-snd-name">
        <b>{name}</b>
        {sub ? <small>{sub}</small> : null}
      </span>
      <MiniWave film={p.film} stem={p.stem} a={a ?? p.in} b={b ?? p.in + p.dur} w={96} h={20} />
    </div>
  );
}

// ---------- a shot's thumbnail that scrubs through the shot on hover, from the sprite ----------
function Thumb({ m, a, b, src, h = 92 }: { m?: Manifest; a: number; b: number; src?: string; h?: number }) {
  const [t, setT] = useState<number | null>(null);
  const sp = m?.sprite;
  const im = spriteOf(m);
  const ar = m?.w && m?.h ? m.w / m.h : 9 / 16;
  const w = Math.round(h * ar);
  let style: React.CSSProperties = { width: w, height: h };
  if (t != null && sp && im) {
    const i = spriteCell(m, t);
    const k = h / sp.th;
    style = {
      ...style,
      backgroundImage: `url(${spriteUrl(sp)})`,
      backgroundSize: `${im.naturalWidth * k}px ${im.naturalHeight * k}px`,
      backgroundPosition: `${-(i % sp.cols) * sp.tw * k}px ${-Math.floor(i / sp.cols) * sp.th * k}px`,
    };
  } else if (src) style = { ...style, backgroundImage: `url(${fastUrl(src)})`, backgroundSize: "cover", backgroundPosition: "center" };
  else if (sp && im) {
    const i = spriteCell(m, (a + b) / 2);
    const k = h / sp.th;
    style = { ...style, backgroundImage: `url(${spriteUrl(sp)})`, backgroundSize: `${im.naturalWidth * k}px ${im.naturalHeight * k}px`, backgroundPosition: `${-(i % sp.cols) * sp.tw * k}px ${-Math.floor(i / sp.cols) * sp.th * k}px` };
  }
  return (
    <span
      className={`st-thumb${style.backgroundImage ? "" : " wait"}`}
      style={style}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setT(a + clamp((e.clientX - r.left) / r.width, 0, 1) * (b - a));
      }}
      onPointerLeave={() => setT(null)}
    >
      {t != null ? <i style={{ left: `${((t - a) / Math.max(0.001, b - a)) * 100}%` }} /> : null}
    </span>
  );
}

function MiniWave({ film, stem, a, b, w = 150, h = 22 }: { film: string; stem?: string; a: number; b: number; w?: number; h?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const p = peaksOf(film);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const d = devicePixelRatio || 1;
    cv.width = w * d;
    cv.height = h * d;
    const g = cv.getContext("2d")!;
    g.scale(d, d);
    g.clearRect(0, 0, w, h);
    const arr = p ? ((p[stem === "vocals" ? "voice" : stem || "mix"] as number[] | undefined) ?? (p.mix as number[])) : null;
    g.fillStyle = getComputedStyle(cv).color;
    if (!p || !arr) return void g.fillRect(0, h / 2 - 0.5, w, 1);
    for (let x = 0; x < w; x += 2) {
      const ta = a + (x / w) * (b - a),
        tb = a + ((x + 2) / w) * (b - a);
      let m = 0;
      for (let i = Math.floor(ta * p.rate); i <= Math.floor(tb * p.rate) && i < arr.length; i++) if (arr[i] > m) m = arr[i];
      const hh = Math.max(0.5, (m / 255) * h * 0.5);
      g.fillRect(x, h / 2 - hh, 1.3, hh * 2);
    }
  }, [p, stem, a, b, w, h]);
  return <canvas ref={ref} className="st-mini" style={{ width: w, height: h, color: `var(--stem-${stem === "vocals" ? "voice" : stem === "mix" || !stem ? "pic" : stem})` }} />;
}

// ---------- right-click menus ----------
/** label, key, run, enabled, icon (a name in the icon map) */
type MenuItem = [string, string, () => void, boolean?, string?] | "-";
type MenuState = { x: number; y: number; items: MenuItem[] } | null;
/** Set by the open Studio: what right-clicking a piece in the library offers. */
let pieceMenu: (p: Piece, x: number, y: number) => void = () => {};

/**
 * Every popup in the Studio closes the same way: a press anywhere outside it (its opener counts as inside, so the
 * opener's own click can toggle it) or Esc, which then goes no further (the Studio does not also close or deselect).
 * Mark the popup with data-pop so the Studio's keys leave Esc to it.
 */
export function useDismiss(open: boolean, ref: React.RefObject<HTMLElement | null>, close: () => void) {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => !ref.current?.contains(e.target as Node) && fn.current();
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.preventDefault(), e.stopImmediatePropagation(), fn.current());
    window.addEventListener("pointerdown", off, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("pointerdown", off, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", off);
    };
  }, [open]); // eslint-disable-line
}

function Menu({ menu, close }: { menu: NonNullable<MenuState>; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: menu.x, y: menu.y });
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    // inside the window, never off an edge (a tall menu scrolls)
    if (r) setPos({ x: Math.max(8, Math.min(menu.x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(menu.y, innerHeight - r.height - 8)) });
  }, [menu]);
  useDismiss(true, ref, close);
  return (
    <div className="st-menu" data-pop="" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {menu.items.map((it, i) =>
        it === "-" ? (
          <hr key={i} />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={it[3] === false}
            className={/^(Delete|Remove)/.test(it[0]) ? "danger" : ""}
            onClick={() => {
              close();
              it[2]();
            }}
          >
            <span className="st-mi">
              {menu.items.some((m) => m !== "-" && m[4]) ? <i className="st-mi-ic">{it[4] ? <I n={it[4]} /> : null}</i> : null}
              {it[0]}
            </span>
            <span className="mono">{it[1]}</span>
          </button>
        ),
      )}
    </div>
  );
}

// ---------- the library: every video on the board, each with its pieces ----------
/**
 * A piece's ID, to paste into a chat with Claude: its name, then a self-contained address (the film, the sound file,
 * the part, and the cut and clip it sits in when it is a clip). Claude reads these (electron/agent-prompt.md).
 */
/** What a copied ID stands for: a piece of a film, and where it sits when it is on a timeline. */
export type Ref = { kind: "sound" | "shot"; board: string; film: string; src?: string; stem?: string; in: number; dur: number; name: string; cut?: string; clip?: string };
export function refOf(x: { kind?: string; film: string; name: string; src: string; stem?: string; in: number; dur: number }, board: string, at?: { cut: string; clip: string }): Ref {
  const sound = x.kind === "audio" || x.kind === "stem" || x.kind === "hit" || !!x.stem;
  return { kind: sound ? "sound" : "shot", board, film: x.film, ...(x.src && x.src !== x.film ? { src: x.src } : {}), ...(x.stem ? { stem: x.stem } : {}), in: +x.in.toFixed(3), dur: +x.dur.toFixed(3), name: x.name, ...(at ?? {}) };
}
/** The long form, when there is no server to hand out short IDs (the Studio outside the app). */
const longRef = (r: Ref) => {
  const q = new URLSearchParams({ film: r.film, ...(r.src ? { src: r.src } : {}), ...(r.stem ? { stem: r.stem } : {}), in: r.in.toFixed(3), dur: r.dur.toFixed(3), ...(r.cut && r.clip ? { cut: r.cut, clip: r.clip } : {}) });
  return `${r.name} <shutta:${r.kind}/${r.board}?${q.toString()}>`;
};
const idCache = new Map<string, string>();
const idKey = (r: Ref) => JSON.stringify(r);
/** Short IDs you can say ("bako"), one per piece, kept for good (electron/ids.mjs). Null where there is no server. */
export async function shortIds(refs: Ref[]): Promise<(string | null)[]> {
  const need = refs.filter((r) => !idCache.has(idKey(r)));
  if (need.length) {
    try {
      const r = await fetch("/api/id", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ refs: need }) });
      const { ids } = (await r.json()) as { ids?: (string | null)[] };
      need.forEach((x, i) => ids?.[i] && idCache.set(idKey(x), ids[i]!));
    } catch {
      /* no server: the long form */
    }
  }
  return refs.map((r) => idCache.get(idKey(r)) ?? null);
}
/** A piece's short ID, once it is known (asks for it the first time). */
function useShortId(r: Ref | null) {
  const k = r ? idKey(r) : "";
  const [id, setId] = useState(() => (k ? idCache.get(k) ?? null : null));
  useEffect(() => {
    if (!r) return setId(null);
    let live = true;
    void shortIds([r]).then(([x]) => live && setId(x));
    return () => void (live = false);
  }, [k]); // eslint-disable-line
  return id;
}
async function copyRefs(refs: Ref[], toast: (t: string) => void) {
  if (!refs.length) return toast("Select something first");
  const ids = await shortIds(refs);
  const lines = refs.map((r, i) => (ids[i] ? `${r.name} #${ids[i]}` : longRef(r)));
  await navigator.clipboard.writeText(lines.join("\n")).catch(() => {});
  toast(refs.length === 1 ? `${ids[0] ? `#${ids[0]}` : "ID"} copied: paste it to Claude` : `${refs.length} IDs copied: paste them to Claude`);
}
/**
 * What you hold while dragging: the piece's own picture (or its name, for a sound), small, rounded and lifted, not a
 * cut-out of the row it came from.
 */
function dragGhost(e: RDragEvent, p: Piece) {
  const from = e.currentTarget as HTMLElement;
  const pic = [from, ...from.querySelectorAll<HTMLElement>("*")].find((x) => x.style.backgroundImage && x.style.backgroundImage !== "none");
  const img = from.querySelector("img");
  const g = document.createElement("div");
  g.className = "st-ghost";
  if (pic || img) {
    const r = (pic ?? img)!.getBoundingClientRect();
    const ar = r.width && r.height ? r.width / r.height : 16 / 9;
    const w = ar >= 1 ? 150 : 96;
    g.style.width = `${w}px`;
    g.style.height = `${Math.round(w / ar)}px`;
    if (pic) {
      g.style.backgroundImage = pic.style.backgroundImage;
      g.style.backgroundSize = pic.style.backgroundSize || "cover";
      g.style.backgroundPosition = pic.style.backgroundPosition || "center";
    } else g.style.backgroundImage = `url(${img!.currentSrc || img!.src})`;
  } else {
    g.classList.add("words");
    g.textContent = p.name;
  }
  document.body.appendChild(g);
  e.dataTransfer.setDragImage(g, g.offsetWidth / 2, g.offsetHeight / 2);
  requestAnimationFrame(() => g.remove());
}
function dragProps(p: Piece, onAdd: (p: Piece) => void) {
  return {
    draggable: true,
    onDragStart: (e: RDragEvent) => {
      dragging = p;
      e.dataTransfer.effectAllowed = "copy";
      e.dataTransfer.setData(PIECE_MIME, JSON.stringify(p));
      e.dataTransfer.setData("text/plain", p.name);
      dragGhost(e, p);
      document.body.classList.add("st-dragging");
    },
    onDragEnd: () => {
      dragging = null;
      document.body.classList.remove("st-dragging");
    },
    "data-film": p.film,
    "data-stem": p.stem ?? "",
    "data-in": p.in,
    "data-dur": p.dur,
    onDoubleClick: () => onAdd(p),
    onClick: (e: React.MouseEvent) => {
      // the picked piece is what Q W E D put in
      document.querySelectorAll(".st-picked").forEach((x) => x.classList.remove("st-picked"));
      (e.currentTarget as HTMLElement).classList.add("st-picked");
      picked = p;
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      pieceMenu(p, e.clientX, e.clientY);
    },
    title: `${p.name}. Drag it into the timeline, or double-click to add it at the playhead`,
  };
}

// ---------- Media: the clips you can add, as big pictures ----------
/** "2.4 s" under a minute, "1:05" past it. */
const dur = (d: number) => (d < 59.95 ? `${d < 10 ? d.toFixed(1) : Math.round(d)} s` : `${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, "0")}`);
/** A clip's picture filling its tile (portrait films cropped to 4:5); moving over it scrubs through the clip. */
function TileThumb({ m, a, b, src }: { m?: Manifest; a: number; b: number; src?: string }) {
  const [t, setT] = useState<number | null>(null);
  const sp = m?.sprite;
  // a tile with a picture of its own loads its film's sprite only once you scrub it (the timeline's go first)
  const im = spriteReady(m) || t != null || !src ? spriteOf(m, "low") : null;
  const ar = m?.w && m?.h ? m.w / m.h : 16 / 9;
  let pic: React.CSSProperties = {};
  const at = t ?? (src ? null : (a + b) / 2);
  if (at != null && sp && im) {
    const i = spriteCell(m, at);
    const cols = Math.max(1, Math.round(im.naturalWidth / sp.tw));
    const rows = Math.max(1, Math.round(im.naturalHeight / sp.th));
    const col = i % sp.cols,
      row = Math.floor(i / sp.cols);
    pic = { backgroundImage: `url(${spriteUrl(sp)})`, backgroundSize: `${cols * 100}% ${rows * 100}%`, backgroundPosition: `${cols > 1 ? (col / (cols - 1)) * 100 : 0}% ${rows > 1 ? (row / (rows - 1)) * 100 : 0}%` };
  // Media's pictures come on the page's own lane: the other one (fastUrl) is kept for the timeline's videos and sprites
  } else if (src) pic = { backgroundImage: `url(${fileUrl(src)})`, backgroundSize: "cover", backgroundPosition: "center" };
  return (
    <span
      className={`stx-tile-pic${pic.backgroundImage ? "" : " wait"}`}
      style={{ aspectRatio: String(Math.max(ar, 0.8)) }}
      onPointerMove={(e) => {
        if (!sp || !spriteOf(m, "low")) return;
        const r = e.currentTarget.getBoundingClientRect();
        setT(a + clamp((e.clientX - r.left) / r.width, 0, 1) * (b - a));
      }}
      onPointerLeave={() => setT(null)}
    >
      <span className="stx-tile-img" style={{ ...pic, aspectRatio: String(ar) }} />
      {t != null ? <i style={{ left: `${((t - a) / Math.max(0.001, b - a)) * 100}%` }} /> : null}
    </span>
  );
}
/** How a source film is used in the open cut: "8 clips", "sound", "" when it is not. */
const usesLabel = (u?: { pic: number; sound: number }) => (!u ? "" : u.pic ? `${u.pic} ${u.pic === 1 ? "clip" : "clips"} in the cut` : u.sound ? "Sound in the cut" : "");
function Tile({ p, m, label, used, uses, onAdd, src }: { p: Piece; m?: Manifest; label: string; used?: boolean; uses?: string; onAdd: (p: Piece) => void; src?: string }) {
  return (
    <span className={`stx-tile${used || uses ? " used" : ""}`} {...dragProps(p, onAdd)}>
      <TileThumb m={m} a={p.in} b={p.in + p.dur} src={p.thumb ?? src} />
      {p.dur > 0 ? <span className="stx-tile-dur">{dur(p.dur)}</span> : null}
      {used && !uses ? <span className="stx-tile-used" title="In this cut" /> : null}
      <span className="stx-tile-name">{label}</span>
      {uses ? (
        <span className="stx-tile-uses" title="How this source film is used in the open cut">
          {uses}
        </span>
      ) : null}
    </span>
  );
}
/** A film with one shot (or not looked at yet): one tile in the shared grid. */
const LooseTile = memo(
  function LooseTile({ v, uses, onAdd }: { v: StudioVideo; sig: string; uses: string; onAdd: (p: Piece) => void }) {
    const b = breakdown(v.film);
    const m = b.manifest;
    const shot = piecesOf(v.film, m).shots[0];
    const p: Piece = shot ? { ...shot, name: v.name } : { kind: "film", film: v.film, name: v.name, in: 0, dur: m?.dur ?? 0, src: v.film };
    return <Tile p={p} m={m} label={v.name} uses={uses} onAdd={onAdd} src={small(v.film, 320, 0.1)} />;
  },
  (a, b) => a.v === b.v && a.sig === b.sig && a.uses === b.uses,
);
/** A film with several shots: its name, then its shots as tiles. */
const FilmTiles = memo(
  function FilmTiles({ v, q, folded, current, uses, onToggle, onAdd, onOpen }: { v: StudioVideo; sig: string; q: string; folded: boolean; current: boolean; uses: string; onToggle: () => void; onAdd: (p: Piece) => void; onOpen: () => void }) {
    const m = breakdown(v.film).manifest;
    const all = piecesOf(v.film, m).shots.map((p, i) => ({ ...p, n: i + 1 }));
    // a search that found shots by what they show (not the film's name): only those shots
    const byFacts = !!q.trim() && !hasWords(v.name, q);
    const shots = byFacts ? all.filter((p) => hasWords(v.facts?.[p.n] ?? "", q)) : all;
    const film: Piece = { kind: "film", film: v.film, name: v.name, in: 0, dur: m?.dur ?? 0, src: v.film };
    return (
      <section className={`stx-film${folded ? " folded" : ""}`}>
        <header>
          <button className="stx-film-head" onClick={onToggle} aria-expanded={!folded}>
            <span className="stx-film-chev">
              <I n="chev" />
            </span>
            <b>{v.name}</b>
            <span className="stx-film-meta">
              {shots.length} {shots.length === 1 ? "clip" : "clips"}
              {m?.dur ? ` · ${dur(m.dur)}` : ""}
              {uses ? ` · ${uses}` : current ? " · open" : ""}
            </span>
          </button>
          <span className="stx-film-whole stx-onhover" {...dragProps(film, onAdd)} title="Drag the whole film">
            Whole film
          </span>
          {!current && !v.piece ? (
            <button className="stx-link stx-onhover" onClick={onOpen} title="Open this film's own timeline as a tab">
              Open
            </button>
          ) : null}
        </header>
        {!folded ? (
          <div className="stx-grid">
            {shots.map(({ n, ...p }) => (
              <Tile key={n} p={{ ...p, name: `Shot ${n}` }} m={m} label={`Shot ${n}`} onAdd={onAdd} />
            ))}
          </div>
        ) : null}
      </section>
    );
  },
  (a, b) => a.v === b.v && a.sig === b.sig && a.q === b.q && a.folded === b.folded && a.current === b.current && a.uses === b.uses,
);

/** Re-renders only when its own film's breakdown, or its open/current state, changes. */
type Show = "all" | "shots" | "sound" | "words" | "frames" | "hits" | "moves" | "cuts" | "audio";
/** What Phase 4's breakdown adds to a film (electron/breakdown.py): the words, named sound effects, camera moves. */
type Deeper = {
  words?: { t: number; d: number; text: string }[];
  lines?: { start: number; end: number; text: string }[];
  sfx?: { t: number; d: number; name: string; cat?: string; stem?: string }[];
  moves?: { shot: number; kind: string; dx?: number; dy?: number; zoom?: number; shake?: number }[];
};
/** Set by the open Studio: captions for its cut from these lines. */
let captionHook: ((lines: { film: string; start: number; end: number; text: string }[]) => void) | null = null;
/** A detected move as a piece: the same glide, a little gentler than measured so it reads as a move, not a jump. */
function movePiece(film: string, mv: NonNullable<Deeper["moves"]>[number]): Piece {
  const z = Math.min(1.6, Math.max(0.7, mv.zoom ?? 1));
  const dx = Math.max(-0.2, Math.min(0.2, mv.dx ?? 0)),
    dy = Math.max(-0.2, Math.min(0.2, mv.dy ?? 0));
  const room = 1 + Math.max(Math.abs(dx), Math.abs(dy)) * 2 + 0.04;
  const a: Transform = { scale: z >= 1 ? room : room * (1 / z), x: -dx / 2, y: -dy / 2, shake: mv.shake && mv.shake > 0.35 ? mv.shake : undefined };
  const b: Transform = { scale: z >= 1 ? room * z : room, x: dx / 2, y: dy / 2, shake: a.shake };
  const name = mv.kind.replace(/^./, (x) => x.toUpperCase());
  return { kind: "move", film, name: `${name} · shot ${mv.shot + 1}`, in: 0, dur: 0, src: "", move: mv.kind === "still" ? {} : { tf: a, tf2: b } };
}
const FilmEntry = memo(FilmEntryImpl, (a, b) => a.v === b.v && a.open === b.open && a.current === b.current && a.sig === b.sig && a.show === b.show && a.q === b.q);
/** Every word of the search is somewhere in the text. */
const hasWords = (text: string, q: string) => {
  const t = text.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w));
};
function FilmEntryImpl({ v, open: opened, current, show: show0, q = "", onToggle, onAdd, onOpen }: { v: StudioVideo; open: boolean; current: boolean; sig: string; show: Show; q?: string; onToggle: () => void; onAdd: (p: Piece) => void; onOpen: () => void }) {
  const b = breakdown(v.film);
  const m = b.manifest;
  const all = useMemo(() => piecesOf(v.film, m), [v.film, m]);
  // a search that found shots by what they show (not the film's name): only those shots
  const byFacts = !!q.trim() && !hasWords(v.name, q);
  const show: Show = byFacts ? "shots" : show0;
  const { frames, stems, hits, layers, sounds } = all;
  const shots = byFacts ? all.shots.map((p, i) => ({ ...p, n: i + 1 })).filter((p) => hasWords(v.facts?.[p.n] ?? "", q)) : all.shots.map((p, i) => ({ ...p, n: i + 1 }));
  const [allHits, setAllHits] = useState(false);
  const lineCount = ((m ?? {}) as Deeper).lines?.length ?? 0;
  const st =
    b.state === "done"
      ? show === "audio"
        ? stems.length ? `${stems.length} sound parts` : "Its own sound"
        : show === "words"
          ? lineCount ? `${lineCount} lines said` : "No words heard"
          : `${shots.length} ${shots.length === 1 ? "clip" : "clips"}`
      : b.state === "error"
        ? "Could not be prepared"
        : b.state === "idle"
          ? "Not prepared yet"
          : b.state === "queued"
            ? "Waiting its turn"
            : [`${STAGES[stageIndex(b)]?.[1] ?? "Working"} ${Math.round((b.progress ?? 0) * 100)}%`, about(b.eta)].filter(Boolean).join(" · ");
  const film: Piece = { kind: "film", film: v.film, name: v.name, in: 0, dur: m?.dur ?? 0, src: v.film };
  // a filter shows that kind of piece of every film that has been broken down, without opening each one
  const open = opened || (show !== "all" && !!m);
  const want = (k: Show) => show === "all" || show === k || (show === "audio" && (k === "sound" || k === "hits"));
  const byStem = new Map<string, Piece[]>();
  for (const h of hits) byStem.set(h.stem ?? "mix", [...(byStem.get(h.stem ?? "mix") ?? []), h]);
  return (
    <section className={`st-film${open ? " open" : ""}${current ? " current" : ""}`}>
      <header onClick={onToggle}>
        <span {...dragProps(film, onAdd)} className="st-film-thumb" onDoubleClick={v.piece ? undefined : onOpen} title="Drag the whole film, double-click to open its timeline">
          <Thumb m={m} a={0} b={m?.dur ?? 1} src={m?.shots?.[0]?.thumb ?? small(v.film, 160, 0.1)} h={44} />
        </span>
        <span className="st-film-name">
          <b>{v.name}</b>
          <span className="stx-film-meta">{st}</span>
        </span>
        {!current && !v.piece && show === "all" ? (
          <button className="st-ib stx-onhover" onClick={(e) => (e.stopPropagation(), onOpen())} title="Open its timeline" aria-label="Open its timeline">
            <I n="film" />
          </button>
        ) : null}
        <span className="st-chev">
          <I n="chev" />
        </span>
      </header>
      {open ? (
        <div className="st-film-body">
          {b.state === "error" ? (
            <div className="st-err">
              {b.error || "The breakdown failed."}{" "}
              <button className="st-pill ghost" onClick={() => retryBreakdown(v.film)}>
                Try again
              </button>
            </div>
          ) : null}
          {want("shots") ? <div className="st-group">
            <h4>
              Shots <span className="mono">{shots.length || ""}</span>
            </h4>
            {shots.length ? (
              <div className="st-grid">
                {shots.map(({ n, ...p }) => (
                  <span key={n} className="st-piece shot" {...dragProps(p, onAdd)} title={v.facts?.[n] ? `Shot ${n}: ${v.facts[n]}` : undefined}>
                    <Thumb m={m} a={p.in} b={p.in + p.dur} src={p.thumb} />
                    <span className="mono">
                      {n} · {p.dur.toFixed(1)}S
                    </span>
                  </span>
                ))}
              </div>
            ) : (
              <Skeleton n={4} />
            )}
          </div> : null}
          {want("sound") ? <div className="st-group">
            <h4>
              Parts <span className="mono">{stems.length || (m?.hasAudio === false ? "" : "SPLITTING")}</span>
            </h4>
            {stems.length ? (
              stems.map((p) => {
                const share = m?.stems?.find((s) => s.id === p.stem)?.share;
                return <SoundRow key={p.stem} p={p} name={p.name} sub={share != null ? `${Math.round(share)}%` : undefined} a={0} b={m?.dur ?? 1} onAdd={onAdd} />;
              })
            ) : m?.hasAudio === false ? (
              <p className="st-quiet">This film has no sound.</p>
            ) : (
              <>
                <SoundRow p={{ kind: "stem", film: v.film, name: "Film sound", in: 0, dur: m?.dur ?? 10, src: v.film, stem: "mix" }} name="Film sound" sub={b.state === "done" ? undefined : "parts on the way"} a={0} b={m?.dur ?? 1} onAdd={onAdd} />
              </>
            )}
          </div> : null}
          {want("sound") && layers.length ? (
            <div className="st-group">
              <h4>
                Layers <span className="mono">{layers.length}</span>
              </h4>
              {layers.map((p) => (
                <SoundRow key={p.stem} p={p} name={p.name} a={0} b={m?.dur ?? 1} onAdd={onAdd} />
              ))}
            </div>
          ) : null}
          {want("sound") && sounds.length ? (
            <div className="st-group">
              <h4>
                Sounds <span className="mono">{once(sounds).length}</span>
              </h4>
              {once(sounds).map((p) => {
                const s = m?.sounds?.find((x) => x.stem === p.stem);
                return (
                  <SoundRow
                    key={p.stem}
                    p={p}
                    name={<>{p.name}{p.times > 1 ? <span className="mono"> ×{p.times}</span> : null}</>}
                    sub={s?.pro}
                    title={[s?.pro, s?.what, s?.prompt ? `Prompt: ${s.prompt}` : ""].filter(Boolean).join("\n\n") || undefined}
                    onAdd={onAdd}
                  />
                );
              })}
            </div>
          ) : null}
          {frames.length && want("frames") ? (
            <div className="st-group">
              <h4>
                Frames <span className="mono">{frames.length}</span>
              </h4>
              <div className="st-row">
                {frames.map((p, i) => (
                  <span key={i} className="st-piece frame" {...dragProps(p, onAdd)}>
                    <Thumb m={m} a={p.in} b={p.in} src={p.thumb} h={64} />
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          {(() => {
            const d = (m ?? {}) as Deeper;
            const lines = d.lines ?? [];
            return want("words") && (lines.length || show === "words") ? (
              <div className="st-group">
                <h4>
                  Words <span className="mono">{lines.length ? `${lines.length} LINES` : b.state === "done" ? "NONE HEARD" : "LISTENING"}</span>
                </h4>
                {lines.length ? (
                  <>
                    <div className="st-lines">
                      {lines.map((l, i) => {
                        const p: Piece = { kind: "clip", film: v.film, name: l.text.slice(0, 40), in: l.start, dur: Math.max(0.2, l.end - l.start), src: v.film, said: l.text };
                        return (
                          <span key={i} className="st-line" {...dragProps(p, onAdd)} onClick={() => void hear({ film: v.film, src: v.film, stem: "mix", in: l.start, dur: l.end - l.start })} title="Click to hear it, drag it onto the timeline (picture and sound)">
                            <span className="mono">{l.start.toFixed(1)}S</span>
                            <span>{l.text}</span>
                          </span>
                        );
                      })}
                    </div>
                    {current ? (
                      <button className="st-pill ghost small" onClick={() => captionHook?.(lines.map((l) => ({ film: v.film, ...l })))}>
                        Captions for this cut
                      </button>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null;
          })()}
          {(() => {
            const d = (m ?? {}) as Deeper;
            const fx = d.sfx ?? [];
            if (!fx.length || !want("hits")) return null;
            return (
              <div className="st-group">
                <h4>
                  Sound effects <span className="mono">{once(fx).length}</span>
                </h4>
                {once(fx).map((e, i) => {
                  const st = m?.stems?.find((x) => x.id === e.stem);
                  const p: Piece = { kind: "hit", film: v.film, name: e.name, in: Math.max(0, e.t - 0.02), dur: Math.max(0.08, e.d + 0.04), src: st?.src ?? v.film, stem: st ? e.stem : "mix" };
                  return <SoundRow key={i} p={p} name={e.name} sub={e.times > 1 ? `×${e.times}` : `${e.t.toFixed(1)} s`} onAdd={onAdd} />;
                })}
              </div>
            );
          })()}
          {(() => {
            const d = (m ?? {}) as Deeper;
            const mv = (d.moves ?? []).filter((x) => x.kind !== "still");
            if (!want("moves") || (!mv.length && show !== "moves")) return null;
            return (
              <div className="st-group">
                <h4>
                  Camera moves <span className="mono">{mv.length ? `${mv.length} IN THIS FILM` : d.moves ? "ALL STILL" : "LOOKING"}</span>
                </h4>
                <div className="st-chips">
                  {mv.map((x, i) => {
                    const p = movePiece(v.film, x);
                    return (
                      <span key={i} className="st-chip named" {...dragProps(p, onAdd)} onClick={() => onAdd(p)} title="Drag onto a clip to move it the same way, or click to use it on the selected clip">
                        <b>{p.name.split(" · ")[0]}</b>
                        <span className="mono">SHOT {x.shot + 1}</span>
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })()}
          {hits.length && want("hits") ? (() => {
            const body = [...byStem].map(([stem, list]) => (
                <div key={stem} className="st-hits">
                  <span className="mono" style={{ color: `var(--stem-${stem === "vocals" ? "voice" : stem === "mix" ? "pic" : stem})` }}>
                    {stemName(stem)}
                  </span>
                  <div className="st-chips">
                    {(allHits || show === "hits" ? list : list.slice(0, 18)).map((p, i) => (
                      <span key={i} className="st-chip" {...dragProps(p, onAdd)} onClick={() => void hear(p)}>
                        <MiniWave film={v.film} stem={p.stem} a={p.in} b={p.in + p.dur} w={26} h={14} />
                        <span className="mono">{p.in.toFixed(2)}S</span>
                      </span>
                    ))}
                    {!allHits && show !== "hits" && list.length > 18 ? (
                      <button className="st-chip more" onClick={() => setAllHits(true)}>
                        +{list.length - 18}
                      </button>
                    ) : null}
                  </div>
                </div>
              ));
            return show === "hits" ? (
              <div className="st-group">
                <h4>
                  Hits <span className="mono">{hits.length}</span>
                </h4>
                {body}
              </div>
            ) : (
              <Fold id="media-hits" title="Hits" sub={String(hits.length)}>
                {body}
              </Fold>
            );
          })() : null}
        </div>
      ) : null}
    </section>
  );
}
// ---------- Media, Words: what is said, as text first; click a line and type to correct it ----------
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
function WordsFilm({ v, current, onAdd }: { v: StudioVideo; current: boolean; onAdd: (p: Piece) => void }) {
  const m = breakdown(v.film).manifest;
  const lines = ((m ?? {}) as Deeper).lines ?? [];
  const [err, setErr] = useState("");
  const save = (i: number, text: string) => {
    const t = text.replace(/\s+/g, " ").trim();
    if (t === lines[i].text) return;
    // an emptied line is taken out
    const next = lines.map((l, j) => (j === i ? { ...l, text: t } : l)).filter((l) => l.text);
    setErr("");
    saveLines(v.film, next).catch((e: Error) => setErr(e.message));
  };
  return (
    <section className="stw-film">
      <header className="stw-head">
        <b>{v.name}</b>
        {current ? <span>this film</span> : null}
        <span className="stw-thumb" {...dragProps({ kind: "film", film: v.film, name: v.name, in: 0, dur: m?.dur ?? 0, src: v.film }, onAdd)} title="Drag the whole film">
          <Thumb m={m} a={0} b={m?.dur ?? 1} src={m?.shots?.[0]?.thumb ?? small(v.film, 160, 0.1)} h={22} />
        </span>
      </header>
      {lines.map((l, i) => {
        const p: Piece = { kind: "clip", film: v.film, name: l.text.slice(0, 40), in: l.start, dur: Math.max(0.2, l.end - l.start), src: v.film, said: l.text };
        return (
          <div key={`${i}|${l.text}`} className="stw-line">
            <button className="stw-time" onClick={() => void hear({ film: v.film, src: v.film, stem: "mix", in: l.start, dur: l.end - l.start })} title="Hear it">
              {mmss(l.start)}
            </button>
            <span
              className="stw-text"
              contentEditable="plaintext-only"
              suppressContentEditableWarning
              spellCheck
              onBlur={(e) => save(i, e.currentTarget.textContent ?? "")}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") (e.preventDefault(), e.currentTarget.blur());
                if (e.key === "Escape") ((e.currentTarget.textContent = l.text), e.currentTarget.blur());
              }}
            >
              {l.text}
            </span>
            <span className="stw-grip" {...dragProps(p, onAdd)} title="Drag this line onto the timeline (picture and sound)">
              <I n="hand" />
            </span>
          </div>
        );
      })}
      {err ? <p className="st-err">{err}</p> : null}
    </section>
  );
}
function WordsPane({ videos, current, onAdd }: { videos: StudioVideo[]; current: string; onAdd: (p: Piece) => void }) {
  const said = videos.filter((v) => (((breakdown(v.film).manifest ?? {}) as Deeper).lines?.length ?? 0) > 0);
  // the open film first
  said.sort((a, b) => Number(b.film === current) - Number(a.film === current));
  const rest = videos.length - said.length;
  return (
    <div className="stw">
      {said.map((v) => (
        <WordsFilm key={v.id} v={v} current={v.film === current} onAdd={onAdd} />
      ))}
      {!said.length ? <p className="st-hint">No words heard yet.</p> : rest ? <p className="st-hint">{rest} {rest === 1 ? "film has" : "films have"} no words.</p> : null}
    </div>
  );
}
const Skeleton = ({ n }: { n: number }) => (
  <div className="st-grid">
    {Array.from({ length: n }, (_, i) => (
      <span key={i} className="st-skel" />
    ))}
  </div>
);

/** "about 20 s", "about 2 min", "a few seconds": rough on purpose. */
const about = (s: number | null | undefined) => {
  if (s == null || !Number.isFinite(s)) return "";
  if (s < 6) return "a few seconds";
  if (s < 55) return `about ${Math.max(5, Math.round(s / 5) * 5)} s`;
  return `about ${Math.round(s / 60)} min`;
};

/** A thin bar: a share (0..1) that glides, or, when null, a soft sweep that only says "working". */
const Bar = ({ p }: { p: number | null }) => (
  <span className={`st-loadbar${p == null ? " sweep" : ""}`}>
    <i style={p == null ? undefined : { width: `${Math.max(2, Math.min(100, p * 100))}%` }} />
  </span>
);

/**
 * Over the viewer while a film's light copy (its proxy: the small file that plays and scrubs smoothly) is being made:
 * the film's own frame, dimmed, with a thin bar and a rough time from ffmpeg's progress. Fades out when it is ready.
 */
function Preparing({ film, at, show }: { film: string; at?: number; show: boolean }) {
  const b = breakdown(film);
  const [frame, setFrame] = useState(false);
  const [gone, setGone] = useState(!show);
  useEffect(() => {
    if (show) return void setGone(false);
    const t = window.setTimeout(() => setGone(true), 400);
    return () => clearTimeout(t);
  }, [show]);
  useEffect(() => setFrame(false), [film]);
  if (gone) return null;
  const failed = b.state === "error";
  const making = b.state === "running" && b.stage === "proxy";
  const label = failed
    ? "The film could not be prepared"
    : b.state === "queued" && (b.ahead ?? 0) > 0
      ? "Waiting for another film to finish"
      : ["Getting the film ready", making ? about(b.picture ?? b.eta) : ""].filter(Boolean).join(" · ");
  return (
    <div className={`st-prep${show ? "" : " out"}`}>
      <img className={frame ? "in" : ""} src={small(film, 960, at ? Math.max(0.1, at) : 0.1)} alt="" draggable={false} decoding="async" onLoad={() => setFrame(true)} />
      <div className="st-prep-foot">
        <span className="st-prep-label">{label}</span>
        {failed ? (
          <>
            {b.error ? <span className="st-prep-err">{b.error}</span> : null}
            <button className="st-pill ghost small" onClick={() => retryBreakdown(film)}>
              Try again
            </button>
          </>
        ) : (
          <Bar p={making ? (b.progress ?? 0) : null} />
        )}
      </div>
    </div>
  );
}

/**
 * The timeline while the shots are being found: the track headers and rows at their real heights, soft blocks where
 * the clips will be, and what is happening. Drops still reach the timeline under it.
 */
function TimelineWait({ film, view }: { film: string; view: "main" | "lanes" }) {
  const b = breakdown(film);
  const failed = b.state === "error";
  const rows: [number, string, number[]][] = [
    [58, "pic", [14, 9, 22, 7, 12, 18, 10]],
    [view === "lanes" ? 50 : 20, "snd", [100]],
    [view === "lanes" ? 50 : 20, "snd", [100]],
  ];
  const stage = STAGES.find(([k]) => k === b.stage)?.[1];
  const label = failed ? "" : b.stage === "shots" ? `Finding the shots · ${Math.round((b.progress ?? 0) * 100)}%` : stage && b.state === "running" ? stage : "Getting the timeline ready";
  return (
    <div className="st-tlwait" aria-label="The timeline is loading">
      <div className="st-tlwait-top" style={{ height: RULER_H }}>
        <span className="mono">{label}</span>
      </div>
      {rows.map(([h, kind, parts], r) => (
        <div key={r} className="st-tlwait-row" style={{ height: h }}>
          <span className="st-tlwait-head" style={{ width: HW }}>
            <span className="st-skel line" style={{ width: kind === "pic" ? 56 : 44 }} />
          </span>
          <span className="st-tlwait-clips">
            {parts.map((w, i) => (
              <span key={i} className={`st-skel ${kind}`} style={{ flexGrow: w, animationDelay: `${(i * 0.08).toFixed(2)}s` }} />
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}
const RULER_H = RULER; // the ruler only: the beat strip under it is off until asked for (⇧B)

/** Something you take with you by dragging it: onto the board, into a timeline or onto a tab. No buttons. */
function DragChip({ p, label, sub, m, onAdd }: { p: Piece; label: string; sub: string; m?: Manifest; onAdd: (p: Piece) => void }) {
  return (
    <span className="st-dragchip" {...dragProps(p, onAdd)}>
      {p.kind === "stem" || p.kind === "hit" || (p.kind === "clip" && p.stem) ? (
        <MiniWave film={p.film} stem={p.stem} a={p.in} b={p.in + p.dur} w={54} h={30} />
      ) : (
        <Thumb m={m} a={p.in} b={p.kind === "frame" ? p.in : p.in + p.dur} src={p.thumb} h={36} />
      )}
      <span>
        <b>{label}</b>
        <span className="mono">{sub}</span>
      </span>
    </span>
  );
}

const ago = (at: number) => {
  const s = (Date.now() - at) / 1000;
  return s < 60 ? "NOW" : s < 3600 ? `${Math.round(s / 60)} MIN` : s < 86400 ? `${Math.round(s / 3600)} H` : new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" }).toUpperCase();
};
function History({ edit }: { edit: Edit | null }) {
  const h = (edit?.history ?? []).slice(-14).reverse();
  if (!h.length) return null;
  return (
    <Fold id="history" title="Changes" sub={ago(h[0].at)}>
      <div className="st-history">
      <ol>
        {h.map((c, i) => (
          <li key={i} className={c.by}>
            <span className="mono">{c.by === "claude" ? "CLAUDE" : c.by === "board" ? "BOARD" : "YOU"}</span>
            <span>{c.label}</span>
            <span className="mono">{ago(c.at)}</span>
          </li>
        ))}
      </ol>
      </div>
    </Fold>
  );
}

// ---------- inspector ----------
function Num({ label, value, set, step = 1 / 30, min = 0, unit = "S" }: { label: string; value: number; set: (v: number) => void; step?: number; min?: number; unit?: string }) {
  const [txt, setTxt] = useState<string | null>(null);
  return (
    <label className="st-f">
      <span className="mono">{label}</span>
      <input
        value={txt ?? value.toFixed(2)}
        onChange={(e) => setTxt(e.target.value)}
        onBlur={() => {
          const v = parseFloat(txt ?? "");
          if (!isNaN(v)) set(Math.max(min, v));
          setTxt(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            set(Math.max(min, value + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1)));
          }
        }}
      />
      <span className="mono unit">{unit}</span>
    </label>
  );
}

type Cmd = { label: string; key?: string; run: () => void; /** a name in the icon map */ icon?: string };
/** ⌘K: what applies to the selection right now, each with its key; anything else you type goes to Claude. */
function Palette({ head, cmds, onAsk, onClose }: { head: string; cmds: Cmd[]; onAsk?: (text: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = cmds.filter((c) => words.every((w) => c.label.toLowerCase().includes(w)));
  const list: (Cmd & { ask?: boolean })[] = [...hits.slice(0, 12), ...(q.trim() && onAsk ? [{ label: `Ask Claude: ${q.trim()}`, run: () => onAsk(q.trim()), ask: true }] : [])];
  const go = (c?: Cmd) => {
    if (!c) return;
    onClose();
    c.run();
  };
  return (
    <div className="st-pal-wrap" onClick={onClose}>
      <div className="st-pal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Commands">
        <div className="st-pal-head mono">{head}</div>
        <input
          autoFocus
          value={q}
          placeholder="A command, or tell Claude what to change"
          onChange={(e) => (setQ(e.target.value), setI(0))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setI((v) => Math.min(list.length - 1, v + 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setI((v) => Math.max(0, v - 1)));
            else if (e.key === "Enter") (e.preventDefault(), go(list[i]));
            else if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onClose());
          }}
        />
        <div className="st-pal-list">
          {list.map((c, k) => (
            <button key={c.label} className={`st-pal-item${k === i ? " on" : ""}${c.ask ? " ask" : ""}`} onMouseEnter={() => setI(k)} onClick={() => go(c)}>
              <span className="st-mi">
                {list.some((x) => x.icon) ? <i className="st-mi-ic">{c.icon ? <I n={c.icon} /> : null}</i> : null}
                {c.label}
              </span>
              {c.key ? <span className="mono">{c.key}</span> : c.ask ? <span className="mono">↵ SENDS IT</span> : null}
            </button>
          ))}
          {!list.length ? <p className="st-hint">Type to find a command, or say what to change: &quot;use the drums from UNVRS under shots 3 to 7&quot;.</p> : null}
        </div>
      </div>
    </div>
  );
}

/** How a slider shows its value when it has no format of its own: -1..1 and 0..1 as whole numbers, wider ranges with one decimal. */
const plainValue = (v: number, min: number, max: number) => {
  if (max - min <= 2.001) {
    const n = Math.round(v * 100);
    return min < 0 && n > 0 ? `+${n}` : `${n}`;
  }
  return `${v > 0 && min < 0 ? "+" : ""}${v.toFixed(1)}`;
};

/**
 * The one slider of the Studio: a thin track, filled from its resting point (zero, or the default) to the value, the
 * value written plainly. Near the resting point it snaps there and holds, with a small tick; double-click resets.
 */
function Slider({ label, value, min, max, step = 0.01, def, fmt, onLive, onDone }: { label: string; value: number; min: number; max: number; step?: number; def?: number; fmt?: (v: number) => string; onLive: (v: number) => void; onDone: (reset?: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const rest = def ?? (min < 0 && max > 0 ? 0 : min);
  const [tick, setTick] = useState(0);
  const [held, setHeld] = useState(false);
  const snapped = useRef(false);
  const dragging = useRef(false);
  const frac = (v: number) => clamp((v - min) / (max - min || 1), 0, 1);
  const round = (v: number) => clamp(Math.round((v - min) / step) * step + min, min, max);
  const snapTo = (on: boolean) => {
    if (on && !snapped.current) setTick((t) => t + 1);
    snapped.current = on;
  };
  const fromX = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const px = clamp(clientX - r.left, 0, r.width);
    // magnetic: it catches within 5 px of the resting point and lets go only past 10
    const near = Math.abs(px - frac(rest) * r.width) <= (snapped.current ? 10 : 5);
    snapTo(near);
    return near ? rest : round(min + (px / Math.max(1, r.width)) * (max - min));
  };
  const at = Math.abs(value - rest) < step / 2;
  const fv = frac(value),
    fr = frac(rest);
  const key = (e: React.KeyboardEvent) => {
    const k = e.key;
    let v: number | null = null;
    const big = (max - min) / 10;
    if (k === "ArrowRight" || k === "ArrowUp") v = value + (e.shiftKey ? big : step);
    else if (k === "ArrowLeft" || k === "ArrowDown") v = value - (e.shiftKey ? big : step);
    else if (k === "Home") v = min;
    else if (k === "End") v = max;
    else if (k === "0" || k === "Backspace") v = rest;
    if (v == null) return;
    e.preventDefault();
    e.stopPropagation();
    // passing over the resting point stops on it first
    if ((value < rest && v > rest) || (value > rest && v < rest)) v = rest;
    onLive(clamp(v, min, max));
  };
  return (
    <div className={`stx-slider${held ? " held" : ""}${at ? " rest" : ""}`}>
      <div className="stx-slider-top">
        <span>{label}</span>
        <span className="stx-slider-val">{fmt ? fmt(value) : plainValue(value, min, max)}</span>
      </div>
      <div
        className="stx-slider-track"
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={fmt ? fmt(value) : plainValue(value, min, max)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          dragging.current = true;
          snapped.current = at;
          setHeld(true);
          onLive(fromX(e.clientX));
        }}
        onPointerMove={(e) => dragging.current && onLive(fromX(e.clientX))}
        onPointerUp={() => {
          if (!dragging.current) return;
          dragging.current = false;
          setHeld(false);
          onDone();
        }}
        onPointerCancel={() => ((dragging.current = false), setHeld(false), onDone())}
        onKeyDown={key}
        onKeyUp={(e) => /^(Arrow|Home|End|0|Backspace)/.test(e.key) && onDone()}
        onDoubleClick={() => (onLive(rest), onDone(true))}
        title="Double-click to reset"
      >
        <span className="stx-slider-rail" />
        <span className="stx-slider-fill" style={{ left: `${Math.min(fv, fr) * 100}%`, width: `${Math.abs(fv - fr) * 100}%` }} />
        {fr > 0.001 && fr < 0.999 ? <span key={tick} className={`stx-slider-zero${tick ? " tick" : ""}`} style={{ left: `${fr * 100}%` }} /> : null}
        <span key={`k${tick}`} className={`stx-slider-knob${tick ? " tick" : ""}`} style={{ left: `${fv * 100}%` }} />
      </div>
    </div>
  );
}

/** A slider that changes the clip live while dragged and leaves one undo step. */
function Slide({ eng, label, value, set, min = -1, max = 1, step = 0.01, def, done, fmt }: { eng: Engine; label: string; value: number; set: (v: number) => void; min?: number; max?: number; step?: number; def?: number; done: string; fmt?: (v: number) => string }) {
  return <Slider label={label} value={value} min={min} max={max} step={step} def={def} fmt={fmt} onLive={(v) => eng.live(() => set(v))} onDone={(reset) => eng.settle(reset ? `Reset ${label.toLowerCase()}` : done)} />;
}

/** A group in the details panel that folds away; it stays as you left it from clip to clip. */
const folds = new Map<string, boolean>();
function Fold({ id, title, sub, children, start = false }: { id: string; title: string; sub?: string; children: React.ReactNode; start?: boolean }) {
  const [open, setOpen] = useState(() => folds.get(id) ?? start);
  return (
    <div className={`stx-fold${open ? " open" : ""}`}>
      <button className="stx-fold-head" onClick={() => (folds.set(id, !open), setOpen(!open))} aria-expanded={open}>
        <span>{title}</span>
        {sub ? <span className="stx-fold-sub">{sub}</span> : null}
        <span className="stx-fold-chev">
          <I n="chev" />
        </span>
      </button>
      {open ? <div className="stx-fold-body">{children}</div> : null}
    </div>
  );
}

/** Picture: speed, the way in, frame, colour (looks, match, by hand), effects and a code layer. */
function PicPanel({ eng, c }: { eng: Engine; c: Clip }) {
  const [code, setCode] = useState(c.fx?.code ?? "");
  const [codeErr, setCodeErr] = useState("");
  useEffect(() => setCode(c.fx?.code ?? ""), [c.id, c.fx?.code]);
  const g = c.grade ?? {};
  const G = (k: keyof Grade, label: string, min = -1, max = 1, fmt?: (v: number) => string) => (
    <Slide eng={eng} label={label} value={(g[k] as number) ?? 0} min={min} max={max} fmt={fmt} set={(v) => (c.grade = { ...(c.grade ?? {}), [k]: v || undefined })} done={`${label} on ${c.name}`} />
  );
  const tf = c.tf ?? {};
  const T = (k: keyof Transform, label: string, min: number, max: number, fmt: (v: number) => string, step = 0.01) => (
    <Slide eng={eng} label={label} value={tf[k] ?? (k === "scale" ? 1 : 0)} def={k === "scale" ? 1 : 0} min={min} max={max} step={step} fmt={fmt} set={(v) => (c.tf = { ...(c.tf ?? {}), [k]: v })} done={`Moved ${c.name}`} />
  );
  const main = eng.isMain(c);
  const others = eng.edit.clips.filter((x) => x.kind === "video" && x.id !== c.id && x.track === c.track).sort((a, b) => a.start - b.start);
  const graded = Object.values(g).some((v) => typeof v === "number" && v !== 0);
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const shift = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`;
  const tx = (patch: Partial<NonNullable<Clip["text"]>>) => (c.text = { ...(c.text ?? { value: c.name }), ...patch });
  return (
    <>
      {c.kind === "text" ? (
        <div className="stx-group">
          <textarea
            className="st-textin"
            value={c.text?.value ?? c.name}
            placeholder="Your words"
            onChange={(e) => eng.live(() => ((c.text = { ...(c.text ?? { value: "" }), value: e.target.value }), (c.name = e.target.value.split("\n")[0] || "Text")))}
            onBlur={() => eng.settle("Changed the words")}
            rows={2}
            aria-label="Words"
          />
          <div className="st-seg">
            {(
              [
                ["Headline", { mono: false, weight: 600, size: 8 }],
                ["Caption", { mono: false, weight: 600, size: 4.2 }],
                ["Mono", { mono: true, weight: 400, size: 3 }],
              ] as const
            ).map(([n, look]) => (
              <button key={n} className={!!c.text?.mono === look.mono && (c.text?.size ?? 8) === look.size ? "on" : ""} onClick={() => eng.change(() => (tx(look), (eng.label = `${n} text`)))}>
                {n}
              </button>
            ))}
          </div>
          <div className="st-seg">
            {(["#ffffff", "#111111"] as const).map((col) => (
              <button key={col} className={(c.text?.color ?? "#ffffff") === col ? "on" : ""} onClick={() => eng.change(() => (tx({ color: col }), (eng.label = "Text colour")))}>
                {col === "#ffffff" ? "White" : "Black"}
              </button>
            ))}
          </div>
          <Slide eng={eng} label="Size" value={c.text?.size ?? 8} def={8} min={2} max={24} step={0.1} set={(v) => tx({ size: v })} done="Text size" fmt={(v) => v.toFixed(1)} />
          <Slide eng={eng} label="Across" value={c.text?.x ?? 0.5} def={0.5} min={0} max={1} set={(v) => tx({ x: v })} done="Moved the text" fmt={pct} />
          <Slide eng={eng} label="Up and down" value={c.text?.y ?? 0.5} def={0.5} min={0} max={1} set={(v) => tx({ y: v })} done="Moved the text" fmt={pct} />
        </div>
      ) : null}
      {c.kind === "video" ? (
        <Fold id="speed" title="Speed" sub={(c.speed ?? 1) !== 1 ? `${c.speed}×` : undefined}>
          <div className="st-seg">
            {[0.25, 0.5, 1, 1.5, 2, 4].map((v) => (
              <button
                key={v}
                className={Math.abs((c.speed ?? 1) - v) < 1e-3 ? "on" : ""}
                onClick={() =>
                  eng.change(() => {
                    const span = c.dur * (c.speed ?? 1);
                    c.speed = v === 1 ? undefined : v;
                    c.dur = Math.max(1 / 30, Math.min(span / v, (eng.sourceDur(c) - c.in) / v));
                    for (const k of eng.edit.clips) if (k.attach === c.id && k.film === c.film && (k.kind === "audio" || k.alpha) && Math.abs(k.start - c.start) < 1e-3) ((k.speed = c.speed), (k.dur = c.dur));
                    if (c.xin) c.xin = { ...c.xin, dur: Math.min(c.xin.dur, c.dur) };
                    eng.label = `${c.name} at ${v}×`;
                  })
                }
              >
                {v}×
              </button>
            ))}
          </div>
        </Fold>
      ) : null}
      {main && others.some((x) => Math.abs(end(x) - c.start) < 1e-3) ? (
        <Fold id="transition" title="From the shot before" sub={c.xin ? (({ dissolve: "Dissolve", black: "To black", white: "To white" }) as Record<string, string>)[c.xin.kind] ?? c.xin.kind : "Cut"}>
          <div className="st-seg">
            {(
              [
                ["Cut", null],
                ["Dissolve", "dissolve"],
                ["To black", "black"],
                ["To white", "white"],
              ] as const
            ).map(([n, k]) => (
              <button key={n} className={(c.xin?.kind ?? null) === k ? "on" : ""} onClick={() => eng.change(() => ((c.xin = k ? { kind: k, dur: c.xin?.dur ?? Math.min(0.5, c.dur / 2) } : undefined), (eng.label = `${n} into ${c.name}`)))}>
                {n}
              </button>
            ))}
          </div>
          {c.xin ? <Slide eng={eng} label="Transition length" value={c.xin.dur} def={0.5} min={0.1} max={Math.max(0.2, Math.min(2, c.dur))} set={(v) => (c.xin = { ...c.xin!, dur: v })} done="Transition length" fmt={(v) => `${v.toFixed(2)} s`} /> : null}
        </Fold>
      ) : null}
      {c.kind !== "text" ? (
        <Fold id="colour" title="Colour" sub={graded ? "Changed" : undefined}>
          <div className="st-looks">
            {LOOKS.map(([n, look]) => (
              <button key={n} className="st-look" onClick={() => eng.change(() => ((c.grade = { ...look, mgain: c.grade?.mgain, moff: c.grade?.moff }), (eng.label = `${n} look on ${c.name}`)))}>
                <LookThumb c={c} look={look} />
                <span>{n}</span>
              </button>
            ))}
          </div>
          <div className="stx-label">Light</div>
          {G("exposure", "Brightness", -3, 3)}
          {G("contrast", "Contrast")}
          {G("gain", "Highlights")}
          {G("gamma", "Midtones")}
          {G("lift", "Shadows", -0.3, 0.3, (v) => plainValue(v / 0.3, -1, 1))}
          <div className="stx-label">Colour</div>
          {G("temp", "Warmth")}
          {G("tint", "Tint")}
          {G("saturation", "Saturation")}
          {G("fade", "Fade", 0, 1)}
          {c.kind === "video" && others.length ? (
            <label className="st-match">
              <span>Match colour to</span>
              <select
                value=""
                onChange={async (e) => {
                  const ref = eng.clip(e.target.value);
                  if (!ref) return;
                  const m = await eng.matchTo(c, ref);
                  if (m) eng.change(() => ((c.grade = { ...(c.grade ?? {}), ...m }), (eng.label = `Matched ${c.name} to ${ref.name}`)));
                }}
                aria-label="Match the colour to another shot"
              >
                <option value="">another shot</option>
                {others.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              {c.grade?.mgain ? (
                <button className="st-x" onClick={() => eng.change(() => ((c.grade = { ...c.grade, mgain: undefined, moff: undefined }), (eng.label = "Took the match off")))} title="Take the match off" aria-label="Take the match off">
                  ×
                </button>
              ) : null}
            </label>
          ) : null}
          <Fold id="levels" title="Levels">
            <Scope eng={eng} />
          </Fold>
          <div className="stx-row">
            <button className="st-pill ghost small" disabled={!graded} onClick={() => eng.change(() => ((c.grade = undefined), (eng.label = `Clean colour on ${c.name}`)))}>
              Reset colour
            </button>
            <button className="st-pill ghost small" onClick={() => eng.change(() => { for (const x of eng.edit.clips) if (x.id !== c.id && x.kind !== "audio" && x.track === c.track) x.grade = c.grade && { ...c.grade, mgain: undefined, moff: undefined }; eng.label = `${c.name}'s colour on every clip`; })}>
              Use on every clip
            </button>
          </div>
        </Fold>
      ) : null}
      <Fold id="frame" title="Size and position" sub={c.tf && (c.tf.scale ?? 1) !== 1 ? pct(c.tf.scale ?? 1) : undefined}>
        {T("scale", "Zoom", 0.5, 3, pct)}
        {T("x", "Left and right", -0.5, 0.5, shift)}
        {T("y", "Up and down", -0.5, 0.5, shift)}
        {T("rot", "Rotate", -180, 180, (v) => `${Math.round(v)}°`, 0.5)}
      </Fold>
      {c.kind !== "text" ? (
        <Fold id="fx" title="Effects">
          {G("blur", "Blur", 0, 1)}
          {G("sharpen", "Sharpen", 0, 1)}
          {G("vignette", "Vignette", 0, 1)}
          {G("grain", "Grain", 0, 1)}
        </Fold>
      ) : null}
      <Fold id="code" title="Code layer" sub={c.fx ? c.fx.name : undefined}>
        <div className="st-seg st-speed">
          {CODE_FX.map((f) => (
            <button key={f.name} className={c.fx?.name === f.name ? "on" : ""} onClick={() => eng.change(() => ((c.fx = { ...f, params: [...(f.params ?? [0.5, 0.5, 0.5, 0.5])] as [number, number, number, number] }), (eng.label = `${f.name} on ${c.name}`)))}>
              {f.name}
            </button>
          ))}
          {c.fx ? <button onClick={() => eng.change(() => ((c.fx = null), (eng.label = `Took the code layer off ${c.name}`)))}>None</button> : null}
        </div>
        <textarea
          className="st-code mono"
          spellCheck={false}
          value={code}
          placeholder="return c; // the colour. uv, t, a b cc d, at(offset). Or ask Claude (⌘K) for one"
          onChange={(e) => setCode(e.target.value)}
          onBlur={() => {
            if (code === (c.fx?.code ?? "")) return;
            const err = eng.gl?.check(code) ?? "";
            setCodeErr(err);
            if (!err) eng.change(() => ((c.fx = { name: c.fx?.name ?? "My code", code, params: c.fx?.params ?? [0.5, 0.5, 0.5, 0.5] }), (eng.label = `Code on ${c.name}`)));
          }}
          rows={4}
        />
        {codeErr ? <p className="st-err mono">{codeErr.slice(0, 240)}</p> : null}
        {c.fx
          ? (["a", "b", "cc", "d"] as const).map((n, i) => (
              <Slide key={n} eng={eng} label={`Dial ${n.toUpperCase().slice(0, 1)}`} value={c.fx!.params?.[i] ?? 0.5} def={0.5} min={0} max={1} set={(v) => { const p = [...(c.fx!.params ?? [0.5, 0.5, 0.5, 0.5])] as [number, number, number, number]; p[i] = v; c.fx = { ...c.fx!, params: p }; }} done={`${c.fx!.name} dial`} />
            ))
          : null}
      </Fold>
    </>
  );
}

/** The frame's levels, per channel: dark on the left, bright on the right. Redrawn as the picture changes. */
function Scope({ eng }: { eng: Engine }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0,
      last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 200) return;
      last = now;
      const cv = ref.current;
      if (!cv || !eng.gl) return;
      const d = eng.gl.sample(96, 54);
      const bins = [new Float32Array(64), new Float32Array(64), new Float32Array(64)];
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) bins[k][d[i + k] >> 2]++;
      const g = cv.getContext("2d")!;
      const W = cv.width,
        H = cv.height;
      g.clearRect(0, 0, W, H);
      const max = Math.max(1, ...bins.flatMap((b) => [...b].slice(1, 63)));
      ["#e5484d", "#30a46c", "#3e63dd"].forEach((col, k) => {
        g.fillStyle = col;
        g.globalAlpha = 0.42;
        g.beginPath();
        g.moveTo(0, H);
        for (let x = 0; x < 64; x++) g.lineTo((x / 63) * W, H - Math.min(1, bins[k][x] / max) * (H - 2));
        g.lineTo(W, H);
        g.fill();
      });
      g.globalAlpha = 1;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [eng]);
  return (
    <div className="st-levels">
      <canvas ref={ref} width={240} height={56} aria-label="Levels of the frame" />
      <div className="mono">
        <span>BLACKS</span>
        <span>LEVELS</span>
        <span>WHITES</span>
      </div>
    </div>
  );
}

/** A small preview of a look on the clip's own frame. */
function LookThumb({ c, look }: { c: Clip; look: Grade }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const src = lookSource(c);
    if (!src) return;
    try {
      const p = lookPic();
      p.size(56, 40);
      p.draw([{ src: src.src, sw: src.w, sh: src.h, opacity: 1, grade: { ...look, mgain: c.grade?.mgain, moff: c.grade?.moff }, key: "look" }], 0);
      cv.getContext("2d")!.drawImage(p.canvas, 0, 0, 56, 40);
    } catch {
      /* no preview */
    }
  }, [c.id, c.in, c.grade?.mgain, look, breakdown(c.film).manifest?.sprite?.src, !!spriteOf(breakdown(c.film).manifest)]); // eslint-disable-line
  return <canvas ref={ref} width={56} height={40} className="st-lookthumb" />;
}
let lp: Picture | null = null;
const lookPic = () => (lp ??= new Picture());
/** The clip's middle frame, cut from its film's thumbnail sheet. */
function lookSource(c: Clip): { src: HTMLCanvasElement; w: number; h: number } | null {
  if (c.kind === "text") return null;
  const m = breakdown(c.film).manifest;
  const sp = m?.sprite;
  const im = spriteOf(m);
  if (!sp || !im) return null;
  const i = spriteCell(m, c.in + (c.dur * (c.speed ?? 1)) / 2);
  const cv = document.createElement("canvas");
  cv.width = sp.tw;
  cv.height = sp.th;
  cv.getContext("2d")!.drawImage(im, (i % sp.cols) * sp.tw, Math.floor(i / sp.cols) * sp.th, sp.tw, sp.th, 0, 0, sp.tw, sp.th);
  return { src: cv, w: sp.tw, h: sp.th };
}

/** What the details panel needs to list the cut's annotations (notes in the edit) and act on them. */
type NoteApi = { list: Note[]; open: string | null; showDone: boolean; setShowDone: (v: boolean) => void; go: (id: string) => void; toggle: (id: string) => void; start: () => void; askAll?: () => void };

function Annotations({ nt }: { nt: NoteApi }) {
  const all = [...nt.list].sort((a, b) => a.t - b.t);
  const done = all.filter((n) => n.done).length;
  const shown = all.filter((n) => nt.showDone || !n.done);
  const open = all.length - done;
  return (
    <div className="stx-notes">
      <div className="stx-notes-head">
        <h4>Annotations{open ? <span className="stx-count">{open}</span> : null}</h4>
      </div>
      {shown.length ? (
        <ol className="stx-notes-list">
          {shown.map((n) => (
            <li key={n.id} className={`${n.done ? "done" : ""}${nt.open === n.id ? " on" : ""}`}>
              <button className="stx-notes-check" onClick={() => nt.toggle(n.id)} aria-label={n.done ? "Open again" : "Mark resolved"} title={n.done ? "Open again" : "Mark resolved"}>
                {n.done ? <I n="check" /> : null}
              </button>
              <button className="stx-notes-body" onClick={() => nt.go(n.id)}>
                <span className="stx-notes-meta">
                  {tc(n.t)} · {n.by === "claude" ? "Claude" : "You"}
                  {n.path?.length ? " · drawing" : ""}
                </span>
                <span className="stx-notes-text">{n.text}</span>
                {n.reply ? <span className="stx-notes-reply">Claude: {n.reply}</span> : null}
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="stx-row">
        {open && nt.askAll ? (
          <button className="st-pill small" onClick={nt.askAll}>
            Ask Claude to fix {open === 1 ? "it" : `all ${open}`}
          </button>
        ) : null}
        {done ? (
          <button className="stx-link" onClick={() => nt.setShowDone(!nt.showDone)}>
            {nt.showDone ? "Hide resolved" : `Show resolved (${done})`}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** A clip's short ID, small, in its details: click to copy it. */
function ShortId({ r, toast }: { r: Ref; toast: (t: string) => void }) {
  const id = useShortId(r);
  if (!id) return null;
  return (
    <button className="stx-id" onClick={() => void copyRefs([r], toast)} title="This clip's ID: click to copy it for Claude  ⇧⌘C">
      #{id}
    </button>
  );
}
function Inspector({ eng, tab, rev, onAdd, nt, board, toast, make }: { eng: Engine; tab: Tab; rev: number; onAdd: (p: Piece) => void; nt: NoteApi; board: string; toast: (t: string) => void; /** Make a clip from a picture clip (src/studio/Make.tsx) */ make?: { open: (c: Clip, role: Role) => void; made: (clip: string) => BoardNode | undefined } }) {
  void rev;
  const sel = [...eng.sel].map(eng.clip).filter((c): c is Clip => !!c);
  const b = breakdown(tab.film);
  if (sel.length === 1) {
    const c = sel[0];
    const set = (patch: Partial<Clip>) => eng.change(() => Object.assign(c, patch));
    const piece: Piece = { kind: "clip", film: c.film, name: c.name, in: c.in, dur: c.dur, src: c.src, stem: c.kind === "audio" ? c.stem ?? "mix" : undefined };
    const from = filmNames.get(c.film) ?? base(c.film);
    const under = eng.head >= c.start && eng.head < end(c);
    const bm = breakdown(c.film).manifest;
    const what = c.kind === "audio" ? stemName(c.stem) : c.kind === "still" ? "Still" : c.kind === "text" ? "Text" : c.alpha ? "Cut-out" : "Clip";
    const fadeMax = Math.max(0.1, Math.min(3, c.dur));
    const secs = (v: number) => (v < 0.005 ? "Off" : `${v.toFixed(2)} s`);
    return (
      <div className="st-insp">
        <input className="st-name" value={c.name} onChange={(e) => set({ name: e.target.value })} aria-label="Clip name" />
        <p className="stx-sub">
          {what}
          {c.kind !== "text" ? ` from ${from}` : ""} · {c.dur.toFixed(1)} s
          {board && c.kind !== "text" ? <ShortId r={refOf(c, board, { cut: safeId(tab.id), clip: c.id })} toast={toast} /> : null}
        </p>
        {c.kind === "audio" ? <ClipPlayer clip={c} onPlay={() => eng.pause()} /> : null}
        {c.kind === "audio" ? (
          <Slider
            label="Volume"
            value={Math.max(-40, toDb(c.gain ?? 1))}
            min={-40}
            max={12}
            step={0.5}
            def={0}
            fmt={(v) => (v <= -40 ? "Off" : `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`)}
            onLive={(v) => eng.live(() => (c.gain = v <= -40 ? 0 : fromDb(v)))}
            onDone={(reset) => eng.settle(reset ? `Reset the volume of ${c.name}` : `Volume of ${c.name}`)}
          />
        ) : null}
        {c.kind === "audio" ? <Isolate eng={eng} clip={c} /> : null}
        {c.kind !== "audio" ? <PicPanel eng={eng} c={c} /> : null}
        {make && (c.kind === "still" || (c.kind === "video" && !c.alpha)) ? <MakeEntry c={c} made={make.made(c.id)} onMake={(role) => make.open(c, role)} /> : null}
        <Fold id="fades" title="Fade in and out" sub={c.fadeIn || c.fadeOut ? "On" : undefined}>
          <Slider label="Fade in" value={c.fadeIn ?? 0} min={0} max={fadeMax} step={1 / 30} def={0} fmt={secs} onLive={(v) => eng.live(() => (c.fadeIn = Math.min(v, c.dur - (c.fadeOut ?? 0)) || undefined))} onDone={() => eng.settle(`Fade on ${c.name}`)} />
          <Slider label="Fade out" value={c.fadeOut ?? 0} min={0} max={fadeMax} step={1 / 30} def={0} fmt={secs} onLive={(v) => eng.live(() => (c.fadeOut = Math.min(v, c.dur - (c.fadeIn ?? 0)) || undefined))} onDone={() => eng.settle(`Fade on ${c.name}`)} />
        </Fold>
        {c.alts && c.alts.length > 1 ? (
          <div className="stx-group">
            <div className="stx-label">Takes in this slot</div>
            <div className="st-takes" title="↑ and ↓ flip through them. ⌥-drop another clip on it to add a take">
              {c.alts.map((a, i) => (
                <button key={i} className={`st-take${i === (c.pick ?? 0) ? " on" : ""}`} onClick={() => i !== (c.pick ?? 0) && eng.flipAlt(c.id, ((i - (c.pick ?? 0) + c.alts!.length) % c.alts!.length === 1 ? 1 : -1) as 1 | -1)}>
                  <span>{a.name}</span>
                  <span className="mono">{(filmNames.get(a.film) ?? base(a.film)).slice(0, 18).toUpperCase()} · {a.dur.toFixed(1)}S</span>
                </button>
              ))}
            </div>
            <button className="st-pill ghost small" onClick={() => eng.keepAlt(c.id)}>
              Keep this take
            </button>
          </div>
        ) : null}
        <Fold id="more" title="More">
          <div className="stx-label">Timing</div>
          <div className="st-fields">
            <Num label="Starts at" value={c.start} set={(v) => set({ start: v })} />
            <Num label="Length" value={c.dur} set={(v) => set({ dur: Math.min(Math.max(1 / 30, v), eng.sourceDur(c) - c.in) })} />
            {c.kind !== "still" && c.kind !== "text" ? <Num label="From the source at" value={c.in} set={(v) => set({ in: Math.min(v, eng.sourceDur(c) - 1 / 30) })} /> : null}
          </div>
          <div className="stx-label">Fade curves</div>
          <div className="st-fields">
            {(
              [
                ["fadeInShape", "In", "fadeIn", 0.2],
                ["fadeOutShape", "Out", "fadeOut", 0.3],
              ] as const
            ).map(([k, n, f, d]) => (
              <label key={k} className="st-f">
                <span className="mono">{n}</span>
                <select value={c[k] ?? "smooth"} onChange={(e) => set({ [k]: e.target.value as Shape, [f]: c[f] || Math.min(d, c.dur / 3) })} aria-label={`Fade ${n.toLowerCase()} curve`}>
                  {Object.entries(SHAPES).map(([v, [label]]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </Fold>
      </div>
    );
  }
  if (sel.length > 1)
    return (
      <div className="st-insp">
        <h3>{sel.length} clips</h3>
        <p className="stx-sub">
          {tc(Math.min(...sel.map((c) => c.start)))} to {tc(Math.max(...sel.map(end)))}
        </p>
      </div>
    );
  const m = b.manifest;
  const si = stageIndex(b);
  // what this cut is: its length, shots and the films they come from
  const pics = eng.edit.clips.filter((c) => c.track === eng.main);
  // the films its picture comes from (not every caption still or sound part: The Call is 14 clips from 2 films)
  const films = [...new Set(pics.filter((c) => c.kind === "video" && c.film).map((c) => c.film))];
  const mixed = films.length > 1;
  return (
    <div className="st-insp">
      <h3>{tab.name}</h3>
      <p className="stx-sub">
        {tc(eng.length)} · {pics.length} {pics.length === 1 ? "clip" : "clips"}
        {mixed ? ` from ${films.length} films` : ""}
      </p>
      {b.state === "done" ? null : (
        <ol className="st-stages">
          {STAGES.map(([k, label], i) => (
            <li key={k} className={i < si ? "done" : i === si && b.state !== "done" ? "now" : ""}>
              <span>
                {label}
                {i === si && b.state === "running" && b.eta ? <span className="st-eta"> · {about(b.eta)}</span> : null}
              </span>
              {i === si && (b.state === "running" || b.state === "queued") ? (
                <span className="st-prog">
                  <i style={{ width: `${Math.round((b.progress ?? 0) * 100)}%` }} />
                </span>
              ) : (
                <span className="mono">{i < si ? "DONE" : b.state === "queued" && i === si ? "WAITING" : ""}</span>
              )}
            </li>
          ))}
        </ol>
      )}
      {b.state === "error" ? (
        <div className="st-err">
          {b.error}{" "}
          <button className="st-pill ghost" onClick={() => retryBreakdown(tab.film)}>
            Try again
          </button>
        </div>
      ) : null}
      {nt.list.length ? <Annotations nt={nt} /> : null}
      {eng.range ? (
        <div className="stx-group">
          <div className="stx-label">Marked part</div>
          <p className="stx-sub">
            {tc(eng.range[0])} to {tc(eng.range[1])} · {(eng.range[1] - eng.range[0]).toFixed(2)} s
          </p>
          <div className="stx-row">
            <button className="st-pill ghost small" onClick={() => eng.deleteRange()}>
              Take it out
            </button>
            <DragChip p={eng.sub(eng.range[0], eng.range[1], `${tab.name} · ${tc(eng.range[0])} to ${tc(eng.range[1])}`)} m={m} onAdd={onAdd} label="This part" sub="DRAG UP TO THE BOARD" />
          </div>
        </div>
      ) : null}
      <History edit={eng.edit} />
      <Fold id="cut-more" title="More">
        <div className="stx-label">Take it to the board</div>
        <div className="st-chipsrow">
          <DragChip p={eng.sub(0, eng.length, tab.name)} m={m} onAdd={onAdd} label="The whole cut" sub={`${eng.length.toFixed(1)} S · DRAG UP`} />
        </div>
      </Fold>
    </div>
  );
}

// ---------- comments on the picture ----------
type Draft = { t: number; x: number; y: number; path: number[][]; text: string };
/** A stroke (x0, y0, x1, y1, ...) as an SVG path in the 0..1 box. */
const strokeD = (s: number[]) => {
  let d = "";
  for (let i = 0; i + 1 < s.length; i += 2) d += `${i ? "L" : "M"}${s[i].toFixed(4)} ${s[i + 1].toFixed(4)}`;
  return d;
};
/**
 * Over the picture: the pin and drawing of the comment being written or opened. While commenting, a click pins the
 * comment there, a drag draws; with the pen on, every drag draws.
 */
function NoteStage({ noting, draft, setDraft, pen, setPen, open, at }: { noting: boolean; draft: Draft | null; setDraft: (d: Draft | null) => void; pen: boolean; setPen: (v: boolean) => void; open: Note | null; at: () => number }) {
  const [live, setLive] = useState<number[] | null>(null);
  const g = useRef<{ s: number[]; fresh: boolean; x: number; y: number } | null>(null);
  const shown = draft ?? open;
  const pt = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)];
  };
  if (!noting && !open) return null;
  return (
    <div
      className={`stx-notelayer${noting ? " on" : ""}${noting && (pen || !draft) ? " pen" : ""}`}
      onPointerDown={(e) => {
        if (!noting || e.button !== 0) return;
        e.stopPropagation();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const [x, y] = pt(e);
        if (!draft) {
          // the first click pins the comment; dragging from there draws too
          setDraft({ t: at(), x, y, path: [], text: "" });
          g.current = { s: [x, y], fresh: true, x, y };
        } else if (pen) g.current = { s: [x, y], fresh: false, x, y };
        else setDraft({ ...draft, x, y });
        setLive(g.current ? [...g.current.s] : null);
      }}
      onPointerMove={(e) => {
        const s = g.current;
        if (!s) return;
        const [x, y] = pt(e);
        const n = s.s.length;
        if (Math.hypot(x - s.s[n - 2], y - s.s[n - 1]) < 0.004) return;
        s.s.push(x, y);
        setLive([...s.s]);
      }}
      onPointerUp={() => {
        const s = g.current;
        g.current = null;
        setLive(null);
        if (!s || s.s.length < 6) return;
        // a drag drew a stroke: keep it, and keep the pen on for the next one
        const d = draftRef.current ?? { t: at(), x: s.x, y: s.y, path: [], text: "" };
        setDraft({ ...d, path: [...d.path, s.s.map((v) => +v.toFixed(4))] });
        if (s.fresh) setPen(true);
      }}
    >
      {shown ? (
        <>
          <svg className="stx-ink" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            {[...(shown.path ?? []), ...(live ? [live] : [])].map((s, i) => (
              <g key={i}>
                <path d={strokeD(s)} className="under" vectorEffect="non-scaling-stroke" />
                <path d={strokeD(s)} vectorEffect="non-scaling-stroke" />
              </g>
            ))}
          </svg>
          {shown.x != null && shown.y != null ? <span className={`stx-pin${open?.done && !draft ? " done" : ""}`} style={{ left: `${shown.x * 100}%`, top: `${shown.y * 100}%` }} /> : null}
        </>
      ) : null}
      {noting && !draft ? <span className="stx-notehint">Click where you want to annotate, or drag to draw. C or Esc cancels</span> : null}
    </div>
  );
}
/**
 * Over the picture, while paused: the live caption on screen, to fix by hand. Click it to correct its words (Enter
 * keeps, Esc leaves them); drag it up or down to move it. The switch beside it says what a drag moves: every caption
 * (the cut's caption look) or only this one (its own height, for a shot where the words would cover something).
 */
type CapScope = "all" | "one";
function CaptionLayer({ e }: { e: Engine }) {
  const [, tick] = useState(0);
  const [editing, setEditing] = useState(false);
  const [drag, setDrag] = useState<number | null>(null); // the height being dragged to, 0..1
  const [scope, setScope] = useState<CapScope>("all");
  const g = useRef<{ y0: number; py: number; h: number; moved: boolean; y: number } | null>(null);
  const typing = useRef(false); // true while the words are being typed, so Enter and the blur after it save once
  const box = useRef<HTMLSpanElement>(null);
  // follow the playhead while paused (seeking, stepping); cheap: one caption lookup
  const last = useRef("");
  useEffect(() => {
    const id = window.setInterval(() => {
      const c = caption(e.edit, e.head, e.main);
      const k = c ? `${c.key}|${c.text?.value}|${c.text?.y}` : "";
      if (k !== last.current) (last.current = k), tick((n) => n + 1);
    }, 120);
    return () => window.clearInterval(id);
  }, [e]);
  const c = caption(e.edit, e.head, e.main);
  useEffect(() => {
    typing.current = false;
    setEditing(false);
  }, [c?.key]);
  if (!c || !c.text) return null;
  const t = c.text;
  const own = e.edit.captions?.fix?.[c.key]?.y != null;
  const y = drag ?? t.y ?? 0.72;
  const fix = (patch: { text?: string | null; y?: number | null }, label: string) => {
    e.label = label;
    e.change(() => {
      const cap = e.edit.captions!;
      const f = { ...(cap.fix ?? {}) };
      const cur: { text?: string; y?: number } = { ...(f[c.key] ?? {}) };
      if (patch.text !== undefined) patch.text === null ? delete cur.text : (cur.text = patch.text);
      if (patch.y !== undefined) patch.y === null ? delete cur.y : (cur.y = +patch.y.toFixed(4));
      if (Object.keys(cur).length) f[c.key] = cur;
      else delete f[c.key];
      cap.fix = f;
    });
  };
  const commitText = (v: string) => {
    if (!typing.current) return;
    typing.current = false;
    setEditing(false);
    const text = v.replace(/\s+/g, " ").trim();
    if (text === (e.edit.captions?.fix?.[c.key]?.text ?? c.said)) return;
    fix({ text: text === c.said ? null : text }, `Caption: "${c.said}" to "${text || "(none)"}"`);
  };
  const size = t.size ?? 5.2;
  return (
    <div className="stx-caplayer">
      <div
        className={`stx-cap${editing ? " editing" : ""}${drag != null ? " dragging" : ""}`}
        style={{ top: `${y * 100}%`, ["--cap-size" as string]: size }}
        onPointerDown={(ev) => {
          if (editing || ev.button !== 0) return;
          ev.stopPropagation();
          (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
          const h = (ev.currentTarget.parentElement as HTMLElement).getBoundingClientRect().height;
          g.current = { y0: t.y ?? 0.72, py: ev.clientY, h, moved: false, y: t.y ?? 0.72 };
        }}
        onPointerMove={(ev) => {
          const s = g.current;
          if (!s) return;
          const dy = (ev.clientY - s.py) / s.h;
          if (!s.moved && Math.abs(ev.clientY - s.py) < 4) return;
          s.moved = true;
          s.y = clamp(s.y0 + dy, 0.06, 0.94);
          setDrag(s.y);
        }}
        onPointerUp={() => {
          const s = g.current;
          g.current = null;
          if (!s) return;
          if (!s.moved) {
            setEditing(true);
            typing.current = true;
            requestAnimationFrame(() => {
              const b = box.current;
              if (!b) return;
              b.focus();
              const r = document.createRange();
              r.selectNodeContents(b);
              const sel = window.getSelection();
              sel?.removeAllRanges();
              sel?.addRange(r);
            });
            return;
          }
          const to = s.y;
          setDrag(null);
          if (scope === "one") fix({ y: to }, "Moved this caption");
          else {
            e.label = "Moved the captions";
            e.change(() => (e.edit.captions!.look = { ...(e.edit.captions!.look ?? {}), y: +to.toFixed(4) }));
          }
        }}
        title={editing ? "Enter keeps, Esc leaves it" : "Click to fix the words, drag to move"}
      >
        <span
          ref={box}
          className={`stx-captext${t.caps ? " caps" : ""}${t.mono ? " mono" : ""}`}
          contentEditable={editing}
          suppressContentEditableWarning
          spellCheck={false}
          onKeyDown={(ev) => {
            ev.stopPropagation();
            if (ev.key === "Enter") ev.preventDefault(), commitText((ev.currentTarget as HTMLElement).textContent ?? "");
            if (ev.key === "Escape") ev.preventDefault(), (typing.current = false), setEditing(false), ((ev.currentTarget as HTMLElement).textContent = t.value);
          }}
          onBlur={(ev) => editing && commitText((ev.currentTarget as HTMLElement).textContent ?? "")}
        >
          {t.value}
        </span>
      </div>
      {!editing ? (
        <div className="stx-capscope" style={{ top: `calc(${y * 100}% + ${size * 0.5 + 2.2}%)` }} onPointerDown={(ev) => ev.stopPropagation()}>
          <span className="mono">Drag moves</span>
          <button className={scope === "all" ? "on" : ""} onClick={() => setScope("all")}>All captions</button>
          <button className={scope === "one" ? "on" : ""} onClick={() => setScope("one")}>Only this one</button>
          {own ? <button onClick={() => fix({ y: null }, "Caption back with the others")}>Back with the others</button> : null}
          {e.edit.captions?.fix?.[c.key]?.text != null ? <button onClick={() => fix({ text: null }, "Caption words as heard")}>Words as heard</button> : null}
        </div>
      ) : null}
    </div>
  );
}

/** The draft as it is right now, for the pointer handlers above (they run between renders). */
const draftRef: { current: Draft | null } = { current: null };

/** Under the picture: writing an annotation, or reading one. */
function NoteCard({ draft, setDraft, pen, setPen, open, onSave, onCancel, onClose, onToggle, onDelete, onAsk }: {
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  pen: boolean;
  setPen: (v: boolean) => void;
  open: Note | null;
  onSave: () => void;
  onCancel: () => void;
  onClose: () => void;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onAsk?: (n: Note) => void;
}) {
  // a read annotation closes on a press outside it or Esc; one being written stays until saved or cancelled
  const card = useRef<HTMLDivElement>(null);
  useDismiss(!draft && !!open, card, onClose);
  if (draft)
    return (
      <div className="stx-notecard" role="dialog" aria-label="New annotation" onPointerDown={(e) => e.stopPropagation()}>
        <div className="stx-notecard-head">
          <span>Annotation at {tc(draft.t)}</span>
          <button className="st-x" onClick={onCancel} aria-label="Cancel">
            <I n="close" />
          </button>
        </div>
        <textarea
          autoFocus
          rows={2}
          value={draft.text}
          placeholder="What should change here?"
          onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) (e.preventDefault(), onSave());
            else if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onCancel());
          }}
        />
        <div className="stx-notecard-foot">
          <button className={`st-ib${pen ? " on" : ""}`} onClick={() => setPen(!pen)} title="Draw on the picture" aria-label="Draw on the picture" aria-pressed={pen}>
            <I n="pen" />
          </button>
          {draft.path.length ? (
            <>
              <button className="st-ib" onClick={() => setDraft({ ...draft, path: draft.path.slice(0, -1) })} title="Undo the last line" aria-label="Undo the last line">
                <I n="undo" />
              </button>
              <button className="st-ib" onClick={() => setDraft({ ...draft, path: [] })} title="Clear the drawing" aria-label="Clear the drawing">
                <I n="erase" />
              </button>
            </>
          ) : (
            <span className="stx-notecard-tip">{pen ? "Draw on the picture" : "Click the picture to move the pin"}</span>
          )}
          <span className="st-sp" />
          <button className="st-pill ghost small" onClick={onCancel}>
            Cancel
          </button>
          <button className="st-pill small" disabled={!draft.text.trim() && !draft.path.length} onClick={onSave}>
            Add
          </button>
        </div>
      </div>
    );
  if (!open) return null;
  return (
    <div ref={card} data-pop="" className={`stx-notecard${open.done ? " done" : ""}`} role="dialog" aria-label="Annotation" onPointerDown={(e) => e.stopPropagation()}>
      <div className="stx-notecard-head">
        <span>
          {tc(open.t)} · {open.by === "claude" ? "Claude" : "You"}
          {open.done ? " · Resolved" : ""}
        </span>
        <button className="st-x" onClick={onClose} aria-label="Close">
          <I n="close" />
        </button>
      </div>
      <p className="stx-notecard-text">{open.text}</p>
      {open.reply ? <p className="stx-notecard-reply">Claude: {open.reply}</p> : null}
      <div className="stx-notecard-foot">
        <button className="st-pill ghost small" onClick={() => onToggle(open.id)}>
          <I n="check" /> {open.done ? "Open again" : "Resolve"}
        </button>
        {!open.done && onAsk ? (
          <button className="st-pill small" onClick={() => onAsk(open)}>
            Ask Claude to fix it
          </button>
        ) : null}
        <span className="st-sp" />
        <button className="st-ib danger" onClick={() => onDelete(open.id)} title="Delete the annotation" aria-label="Delete the annotation">
          <I n="trash" />
        </button>
      </div>
    </div>
  );
}

/** A tab's id as a file name. A film's other cuts are "<node id>~<cut id>". */
const safeId = (id: string) => id.replace(/[^a-zA-Z0-9_~-]/g, "_");
const TOOL_KEYS: Record<string, Tool> = { v: "select", b: "blade", r: "range", h: "hand" };
const KEYS: [string, string][] = [
  ["Space", "Play or pause"],
  ["← →", "One frame back or forward (⇧ jumps to the next edit)"],
  ["Home", "To the start"],
  ["S", "Split at the playhead"],
  ["V B R H", "Select, blade, range, hand tool (hold for a moment)"],
  ["Q W E D", "The clip you clicked in Media: on a layer, insert, at the end, replace"],
  ["I / O", "Range in and out at the playhead (⌫ takes it out)"],
  ["↑ ↓", "Flip the takes stacked in a slot"],
  ["T", "A text card at the playhead"],
  ["C", "Annotate for AI: click the picture, type, draw if you like"],
  ["⇧⌘C", "Copy the IDs of the selected clips, to paste to Claude"],
  ["⌥ drop", "Drop a clip on another as a second take"],
  ["⌘K", "Commands, and asking Claude to edit"],
  ["⇧L", "Compact or sound lanes view"],
  ["⇧B", "Show or hide the beat (when the cut has music)"],
  ["N", "Snapping on or off"],
  ["U", "Linked sound on or off (off: every clip moves on its own)"],
  ["⌫", "Delete the selection"],
  ["⌘D", "Duplicate"],
  ["⌘Z / ⇧⌘Z", "Undo / redo"],
  ["⌥ drag", "Drag a copy"],
  ["⌘ drag", "Move without snapping"],
  ["⌘ scroll / pinch", "Zoom the timeline or the picture"],
  ["⇧Z", "Fit the timeline"],
  ["L", "Loop"],
  ["[ / ]", "Hide or show Media / Details"],
  ["⇧F", "Media full screen: watch this film's clips, keep or skip them"],
  ["Esc", "Deselect, then close"],
];

// ---------- the Studio ----------
export function Studio({
  board,
  videos,
  open,
  mode,
  onMode,
  onAway,
  onMoreLike,
  onClose,
  onBoard,
  onAsk,
  themeToggle,
  web,
  onReview,
  reviewing,
  chat,
  maker,
}: {
  board: string;
  videos: StudioVideo[];
  open: StudioVideo;
  mode: "full" | "pop";
  onMode: (m: "full" | "pop") => void;
  /** More like this, on Cosmos: a moment of a film (seconds in its source). */
  onMoreLike?: (film: string, at: number) => void;
  /** Told when the Studio steps aside for the board and comes back. */
  onAway?: (away: boolean) => void;
  onClose: () => void;
  onBoard: (p: Piece, at?: { x: number; y: number }) => void;
  /** Ask the board's Claude to change the open cut: it answers with Studio operations, which arrive live. */
  onAsk?: (text: string, cut: { id: string; film: string; path: string }) => void;
  themeToggle?: React.ReactNode;
  /** Media full screen over the Studio (src/review/): the open film's media, from what its cut uses. */
  onReview?: (scope: MediaScope) => void;
  /** Media full screen is open: the Studio leaves the keys to it. */
  reviewing?: boolean;
  /**
   * The Studio on its own, outside the app (src/artifact/): no board, no server work (export, cut-outs, the board's
   * Claude). Those are left out of menus and the bar; `notice` is a plain line in the bar (where comments are kept).
   */
  web?: { notice?: string };
  /** The board's Claude beside the Studio: whether it is open, the toggle, and how wide it is (the Studio gives way). */
  chat?: { on: boolean; toggle: () => void; width: number; /** the cut open now, so what you ask beside the Studio is about it */ cut: (c: { id: string; film: string; path: string }) => void };
  /** The board, for making clips from stills in the right panel (src/studio/Make.tsx). */
  maker?: MakeApi;
}) {
  const [tabs, setTabs] = useState<Tab[]>(() => [{ ...open, edit: null, undo: [], redo: [], head: 0, pps: 0, t0: 0 }]);
  const [cur, setCur] = useState(open.id);
  const reviewingRef = useRef(reviewing);
  reviewingRef.current = reviewing;
  /** ⇧F: Media full screen for the open film (set where Media is drawn). */
  const mediaFullRef = useRef<(() => void) | null>(null);
  const [, setBv] = useState(0);
  const [rev, setRev] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([open.film]));
  const [q, setQ] = useState("");
  // Media: the clips first; sound and the rest (words, moves, stills, cuts) one step further
  const [pane, setPane] = useState<"clips" | "sound" | "more">("clips");
  /** The Export menu: what to make (remembered between exports). */
  const [exportMenu, setExportMenu] = useState(false);
  const exportRef = useRef<HTMLSpanElement>(null);
  useDismiss(exportMenu, exportRef, () => setExportMenu(false));
  const [exportOpts, setExportOpts] = useState<{ format: "mp4" | "mov" | "m4a" | "wav"; side: 720 | 1080 | 2160; quality: "high" | "standard" | "small"; range: boolean; board: boolean }>(() => {
    try {
      return { format: "mp4", side: 1080, quality: "high", range: false, board: true, ...JSON.parse(localStorage.getItem("studio-export") || "{}") };
    } catch {
      return { format: "mp4", side: 1080, quality: "high", range: false, board: true };
    }
  });
  const setOpt = (k: Partial<typeof exportOpts>) =>
    setExportOpts((o) => {
      const n = { ...o, ...k };
      localStorage.setItem("studio-export", JSON.stringify(n));
      return n;
    });
  /** Media shows this film's own pieces; the globe (or a search) reaches every film on the board. */
  const [wide, setWide] = useState(false);
  const [more, setMore] = useState<"words" | "moves" | "frames" | "cuts">("words");
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [menu, setMenu] = useState<MenuState>(null);
  /** A track being renamed in place (from its header's right-click menu). */
  const [laneName, setLaneName] = useState<{ id: string; x: number; y: number; name: string } | null>(null);
  const [toastMsg, setToast] = useState("");
  const [toastAct, setToastAct] = useState<{ label: string; run: () => void } | null>(null);
  const [exporting, setExporting] = useState<number | null>(null);
  const stopExport = useRef<AbortController | null>(null);
  const [keys, setKeys] = useState(false);
  const [palette, setPalette] = useState(false);
  // comments: C (or the Comment button) pins one on the picture at the playhead; they live in the edit, for Claude too
  const [noting, setNoting] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  draftRef.current = draft;
  const [pen, setPen] = useState(false);
  const [openNote, setOpenNote] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const hold = useRef<{ key: string; prev: Tool; at: number } | null>(null);
  const [busy, setBusy] = useState("");
  const [saved, setSaved] = useState("");
  const savedT = useRef(0);
  // The Board tab: the Studio steps aside (its tabs stay as a small dock) and the board is yours. A piece dragged
  // up to the top edge (or onto the Board tab) steps it aside too; once the piece lands you stay on the board.
  const [away, setAway] = useState(false);
  const awayRef = useRef(false);
  awayRef.current = away;
  useEffect(() => onAway?.(away), [away]); // eslint-disable-line
  const awayAuto = useRef(false);
  const [lib, setLib] = useState(() => innerWidth > 860);
  const [insp, setInsp] = useState(() => innerWidth > 860);
  // a panel opened or closed slides (studio.css .slide), for as long as the slide takes
  const [slide, setSlide] = useState(false);
  const panelsOnce = useRef(true);
  useEffect(() => {
    if (panelsOnce.current) return void (panelsOnce.current = false);
    setSlide(true);
    const t = setTimeout(() => setSlide(false), 360);
    return () => clearTimeout(t);
  }, [lib, insp]);
  // narrow windows: the library and inspector become drawers, closed until asked for
  useEffect(() => {
    const mq = matchMedia("(max-width: 860px)");
    const on = () => {
      if (mq.matches) setLib(false), setInsp(false);
    };
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const [sizes, setSizes] = useState(() => {
    try {
      return { lib: 300, insp: 290, tl: 0.42, ...JSON.parse(localStorage.getItem("studio-sizes") || "{}") };
    } catch {
      return { lib: 300, insp: 290, tl: 0.42 };
    }
  });
  const [pop, setPop] = useState(() => ({ x: 0, y: 0, w: Math.min(1200, innerWidth * 0.72), h: Math.min(820, innerHeight * 0.74) }));
  const canvas = useRef<HTMLCanvasElement>(null);
  const vhost = useRef<HTMLDivElement>(null);
  const still = useRef<HTMLImageElement>(null);
  const pic = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const tcEl = useRef<HTMLSpanElement>(null);
  const playBtn = useRef<HTMLButtonElement>(null);
  const eng = useRef<Engine | null>(null);
  /** The tab whose cut is in the engine right now (several tabs can show cuts of the same film). */
  const engTab = useRef("");
  const tabRef = useRef(tabs);
  tabRef.current = tabs;
  const tab = tabs.find((t) => t.id === cur) ?? tabs[0];
  const toastT = useRef(0);
  const toast = useCallback((s: string, act?: { label: string; run: () => void }) => {
    setToast(s);
    setToastAct(act ?? null);
    clearTimeout(toastT.current);
    toastT.current = window.setTimeout(() => (setToast(""), setToastAct(null)), act ? 6000 : 2200);
  }, []);
  // Make a clip (src/studio/Make.tsx): the right panel becomes the Make panel for a picture clip
  const [makeSeed, setMakeSeed] = useState<MakeSeed | null>(null);
  const openMake = (c: Clip, role: Role) => {
    const en = eng.current;
    if (!en || !maker) return;
    setMakeSeed({ cut: tab.id, clip: c.id, role, frame: frameOf(en, c, role) });
    setInsp(true);
  };
  useEffect(() => setMakeSeed((m) => (m && m.cut !== tab.id ? null : m)), [tab.id]);
  useMakeFollow(maker, eng.current, tab.id, toast);

  /** Outside the app, what needs the board or this Mac's server is left out. */
  const appOnly = (label: string) => !!web && /board|Cut out|Cosmos/.test(label);
  const forHere = (items: MenuItem[]) => items.filter((it) => it === "-" || !appOnly(it[0]));

  // open another video while the Studio is open: it becomes a tab
  useEffect(() => {
    setTabs((ts) => (ts.some((t) => t.id === open.id) ? ts : [...ts, { ...open, edit: null, undo: [], redo: [], head: 0, pps: 0, t0: 0 }]));
    setCur(open.id);
    setExpanded((s) => new Set([...s, open.film]));
  }, [open.id, open.film, open.name]);
  // double-clicking a film on the board while the Studio stepped aside: the Studio comes back with it
  const firstOpen = useRef(true);
  useEffect(() => {
    if (firstOpen.current) {
      firstOpen.current = false;
      return;
    }
    if (awayRef.current) back();
  }, [open]); // eslint-disable-line

  // breakdowns: follow the open one and the expanded ones
  useEffect(() => {
    let t = 0;
    const off = onBreakdowns(() => {
      if (eng.current) eng.current.mv++;
      if (t) return;
      // progress ticks arrive often; the shell repaints at most a few times a second
      t = window.setTimeout(() => {
        t = 0;
        setBv((v) => v + 1);
        eng.current?.dirty();
      }, 250);
    });
    return () => {
      clearTimeout(t);
      off();
    };
  }, []);
  useEffect(() => {
    hearNote = toast;
    return () => {
      hearNote = () => {};
    };
  }, []); // eslint-disable-line
  for (const v of videos) filmNames.set(v.film, v.name);
  useEffect(() => {
    for (const t of tabs) ensureBreakdown(t.film);
    for (const f of expanded) ensureBreakdown(f);
  }, [tabs, expanded]);

  // the saved edit of a tab, or the breakdown's own cut
  const editPath = (t: StudioVideo) => `studio/${board}/${safeId(t.id)}.json`;
  useEffect(() => {
    chat?.cut({ id: tab.id, film: tab.film, path: editPath(tab) });
  }, [tab.id]); // eslint-disable-line
  useEffect(() => {
    const t = tab;
    if (t.edit) return;
    let alive = true;
    void (async () => {
      let e: Edit | null = null;
      try {
        const r = await fetch(`/api/file?path=${encodeURIComponent(editPath(t))}`);
        if (r.ok) e = (await r.json()) as Edit;
      } catch {}
      if (!alive) return;
      const fresh = e?.tracks && e.clips && e.touched ? e : defaultEdit(t.film, breakdown(t.film).manifest);
      // older cuts can have words on a layer under the main line, where they never show: they go above it
      liftLayers(fresh);
      // a cut started from the board meanwhile (a section's own cut) keeps its own edit
      setTabs((ts) => ts.map((x) => (x.id === t.id && !x.edit ? { ...x, edit: fresh } : x)));
    })();
    return () => {
      alive = false;
    };
  }, [tab.id, tab.edit]); // eslint-disable-line

  // when the breakdown grows (shots found, stems split) and the cut is still untouched, it follows
  const m = breakdown(tab.film).manifest;
  const sig = `${m?.shots?.length ?? 0}/${m?.stems?.length ?? 0}/${m?.dur ?? 0}`;
  useEffect(() => {
    const e = eng.current;
    // only the cut in the engine right now, and only while nobody (you, Claude) has changed it
    if (!e || !tab.edit || tab.edit.touched || e.edit.touched || engTab.current !== tab.id || (e.edit.history?.length ?? 0) > 0 || !m) return;
    const next = defaultEdit(tab.film, m);
    // a breakdown only ever adds: never follow one that knows less than the cut on screen
    const pics = (x: Edit) => x.clips.filter((c) => c.kind !== "audio").length;
    if (pics(next) < pics(e.edit) || next.tracks.length < e.edit.tracks.length) return;
    if (JSON.stringify(next.tracks) === JSON.stringify(e.edit.tracks) && next.clips.length === e.edit.clips.length) return;
    e.replace(next);
    toast(m.stems?.length ? "The sound is split: stems are on the timeline" : "Shots found: the cut follows them");
  }, [sig, tab.id, !!tab.edit, !!eng.current]); // eslint-disable-line

  // saving, a moment after the last change
  const saveT = useRef(0);
  /** What this window last wrote to each edit file: a change to the file that is not this came from someone else. */
  const sent = useRef(new Map<string, string>());
  /** A save still waiting for its moment: it goes out at once if the window closes or reloads. */
  const pending = useRef<{ path: string; body: string } | null>(null);
  useEffect(() => {
    const flush = () => {
      const p = pending.current;
      if (!p) return;
      pending.current = null;
      clearTimeout(saveT.current);
      void fetch(`/api/file?path=${encodeURIComponent(p.path)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: p.body, keepalive: true });
    };
    window.addEventListener("pagehide", flush);
    return () => (window.removeEventListener("pagehide", flush), flush());
  }, []);
  const save = useCallback(
    (e: Edit) => {
      clearTimeout(saveT.current);
      const t = tabRef.current.find((x) => x.id === engTab.current);
      if (!t) return;
      sent.current.set(editPath(t), JSON.stringify(e));
      pending.current = { path: editPath(t), body: JSON.stringify(e) };
      saveT.current = window.setTimeout(() => {
        pending.current = null;
        void fetch(`/api/file?path=${encodeURIComponent(editPath(t))}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(e) })
          .then((r) => {
            // only trouble is shown: a good save says nothing, a failed one stays until the next save works
            clearTimeout(savedT.current);
            setSaved(r.ok ? "" : "NOT SAVED");
          })
          .catch(() => setSaved("NOT SAVED"));
      }, 500);
    },
    [board], // eslint-disable-line
  );

  // Claude (or anyone) changed an edit file: the open timeline takes it as one undoable step
  useEffect(
    () =>
      onFileChange((path) => {
        const t = tabRef.current.find((x) => editPath(x) === path);
        if (!t) {
          // a cut Claude has just started (a new film): it opens as a tab, so you watch it being made
          const m = path.match(new RegExp(`^studio/${board}/([\\w-]+~[\\w-]+)\\.json$`));
          if (!m) return;
          void (async () => {
            const r = await fetch(`/api/file?path=${encodeURIComponent(path)}`, { cache: "no-store" }).catch(() => null);
            const next = (await r?.json().catch(() => null)) as Edit | null;
            const last = next?.history?.[next.history.length - 1];
            const v = videoOf(m[1]);
            if (!next?.clips || !v || last?.by !== "claude" || Date.now() - (last.at ?? 0) > 30000 || tabRef.current.some((x) => x.id === m[1])) return;
            const name = next.name || "New film";
            sent.current.set(path, JSON.stringify(next));
            setTabs((ts) => [...ts, { ...cutTab(v, m[1], name), name, edit: next, undo: [], redo: [], head: 0, pps: 0, t0: 0 }]);
            setCur(m[1]);
            toast(`Claude: ${last.label}`);
          })();
          return;
        }
        void (async () => {
          let next: Edit;
          try {
            const r = await fetch(`/api/file?path=${encodeURIComponent(path)}`, { cache: "no-store" });
            if (!r.ok) return;
            next = (await r.json()) as Edit;
          } catch {
            return;
          }
          const txt = JSON.stringify(next);
          if (!next?.clips || txt === sent.current.get(path)) return;
          sent.current.set(path, txt);
          liftLayers(next);
          const last = next.history?.[next.history.length - 1];
          const who = last?.by === "claude" ? `Claude: ${last.label}` : last?.by === "board" ? `On the board: ${last.label.replace(/ on the board$/, "")}` : web ? "The cut changed (someone else on this page)" : "The edit changed on disk";
          const en = eng.current;
          const live = tabRef.current.find((x) => x.id === cur);
          if (en && live && live.id === t.id && engTab.current === t.id) {
            en.adopt(next);
            toast(`${who}. ⌘Z undoes it`);
          } else {
            setTabs((ts) => ts.map((x) => (x.id === t.id ? { ...x, edit: next } : x)));
            toast(`${who} (${t.name})`);
          }
        })();
      }),
    [cur, toast], // eslint-disable-line
  );

  // the engine: one, reused across tabs
  useEffect(() => {
    if (!canvas.current || !still.current || !tab.edit) return;
    setVideoHost(vhost.current);
    let e = eng.current;
    if (!e) {
      let raf = 0;
      e = eng.current = new Engine(
        {
          canvas: canvas.current,
          still: still.current,
          pic: pic.current!,
          onChange: (what) => {
            const en0 = eng.current;
            if (en0) {
              // the film's length changes with every trim, drop and undo, not only when the playhead moves
              const txt = `${tc(en0.head)} / ${tc(en0.length)}`;
              if (tcEl.current && tcEl.current.textContent !== txt) tcEl.current.textContent = txt;
            }
            if (what === "time" || what === "play") {
              const en = eng.current;
              if (!en) return;
              if (playBtn.current) playBtn.current.dataset.playing = en.playing ? "1" : "";
              // one sound at a time: the timeline playing quiets any film playing on the board
              if (what === "play" && en.playing) for (const v of document.querySelectorAll<HTMLVideoElement>(".world video")) if (!v.paused) v.pause();
              // playing puts away the comment that was open on the picture
              if (what === "play" && en.playing) setOpenNote(null);
              if (what === "time") return;
            }
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => setRev((r) => r + 1));
          },
          save,
          toast,
          onNote: (id) => noteKeys.current.go(id),
        },
        tab.edit,
      );
      engTab.current = tab.id;
      requestAnimationFrame(() => e!.fit());
      setRev((r) => r + 1);
      (window as unknown as { __studio?: Engine }).__studio = e;
    } else if (engTab.current !== tab.id || e.edit !== tab.edit) {
      // switching tabs: keep each tab's undo, playhead and view
      e.pause();
      const prev = tabRef.current.find((t) => t.id === engTab.current);
      if (prev && prev.id !== tab.id) Object.assign(prev, { edit: e.edit, undo: e.undoS, redo: e.redoS, head: e.head, pps: e.pps, t0: e.t0 });
      engTab.current = tab.id;
      e.setRange(null);
      e.edit = tab.edit;
      e.undoS = tab.undo;
      e.redoS = tab.redo;
      e.sel.clear();
      e.head = tab.head;
      if (tab.pps) {
        e.pps = tab.pps;
        e.t0 = tab.t0;
        e.dirty();
      } else e.fit();
      e.rev++;
      setRev((r) => r + 1);
      e.seek(e.head); // the time display shows this tab's length
    }
    // every film in this cut has its breakdown loaded (pictures, stems), and the sound is warm so the first play is not silent
    // nearest the playhead first: what is on screen gets its pictures before the far end of a long cut
    const head = eng.current?.head ?? 0;
    const near = [...tab.edit.clips].filter((c) => c.kind === "video" || c.kind === "audio").sort((x, y) => Math.abs(x.start - head) - Math.abs(y.start - head));
    for (const f of new Set(near.map((c) => c.film).filter(Boolean))) ensureBreakdown(f);
    for (const c of near) if (c.kind === "audio") void loadBuffer(soundFile(c.src, c.film, c.stem), true);
  }, [tab.id, tab.edit]); // eslint-disable-line
  // started from shots on the board: a new cut of the first one's film, the shots on its main line in board order
  const making = useRef<{ id: string; make: NonNullable<StudioVideo["make"]> } | null>(null);
  useEffect(() => {
    if (!open.make) return;
    const v = videoOf(open.id) ?? open;
    const id = open.make.id ?? `${v.id.split("~")[0]}~${Math.random().toString(36).slice(2, 7)}`;
    const edit: Edit = { ...defaultEdit(open.film, breakdown(open.film).manifest), clips: [], name: open.make.name, touched: true, history: [{ at: Date.now(), by: "you", label: "New film" }] };
    // its own name: a film from many films is not a cut of the first one
    const tv = open.make.id ? { id, film: open.film, name: open.make.name } : { ...cutTab(v, id, open.make.name), name: open.make.name };
    setTabs((ts) => [...ts.filter((t) => t.id !== id), { ...tv, edit, undo: [], redo: [], head: 0, pps: 0, t0: 0 }]);
    setCur(id);
    making.current = { id, make: open.make };
    // their films' breakdowns, so each shot brings its sound split the way its film is
    for (const s of open.make.shots) ensureBreakdown(s.film);
  }, [open]); // eslint-disable-line
  useEffect(() => {
    const m = making.current,
      e = eng.current;
    if (!m || !e || engTab.current !== m.id || tab.id !== m.id) return;
    making.current = null;
    const go = () => {
      e.appendShots(
        m.make.shots.map((s) => ({ kind: s.kind ?? "shot", film: s.film, src: s.film, name: s.name, in: s.in, dur: Math.max(1 / FPS, s.dur), thumb: s.thumb }) as Piece),
        `Started from ${m.make.shots.length} shots on the board`,
      );
      toast(`${m.make.name}: ${m.make.shots.length} shots in board order. Drag, trim and ask Claude from here`);
    };
    // wait a moment for the films' breakdowns (their stems), at most two seconds
    const t0 = Date.now();
    const wait = () => (m.make.shots.every((s) => s.kind === "frame" || breakdown(s.film).manifest) || Date.now() - t0 > 2000 ? go() : setTimeout(wait, 150));
    wait();
  }); // eslint-disable-line
  // opened from a shot on the board: that shot, selected and in view, once its cut is on screen
  const goTo = useRef<{ id: string; at: number; n: number } | null>(null);
  useEffect(() => {
    if (open.at != null) goTo.current = { id: open.id, at: open.at, n: 0 };
  }, [open]);
  useEffect(() => {
    const g = goTo.current,
      e = eng.current;
    if (!g || !e || g.id !== tab.id || engTab.current !== tab.id) return;
    const t = window.setTimeout(() => {
      // after the first fit of a new timeline, so the zoom on the shot stays
      if (e.reveal(tab.film, g.at) || ++g.n > 20) goTo.current = null;
    }, 220);
    return () => clearTimeout(t);
  }); // eslint-disable-line
  useEffect(
    () => () => {
      eng.current?.destroy();
      eng.current = null;
      stopHearing();
      releaseVideos();
    },
    [],
  );
  useEffect(() => eng.current?.dirty(), [sig, rev]);

  // keys, only while the Studio is open, before the board sees them
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (reviewingRef.current) return;
      // an open popup (a menu, the export choices) takes Esc itself
      if (ev.key === "Escape" && document.querySelector("[data-pop]")) return;
      // the Make panel full screen (or its picker) takes Esc first
      if (ev.key === "Escape" && makeKeys.esc?.()) return void (ev.preventDefault(), ev.stopPropagation());
      const e = eng.current;
      const tgt = ev.target instanceof Element ? ev.target : null;
      if (e && ev.key === "Escape" && tgt?.closest(".st-side, .st-lib") && tgt.closest("input, textarea, select")) {
        // Esc in a field lets go of it (the keys work again); a second Esc closes as usual
        ev.preventDefault();
        ev.stopPropagation();
        (tgt as HTMLElement).blur();
        return;
      }
      if (!e || tgt?.closest("input, textarea, select, [contenteditable]")) return;
      // a focused slider takes its own keys (arrows, Home, End, 0); Space and the rest still reach the Studio
      if (tgt?.closest('[role="slider"]') && /^(Arrow|Home$|End$|0$|Backspace$)/.test(ev.key)) return;
      if (awayRef.current) {
        // stepped aside for the board: Esc brings the Studio back (unless a menu or dialog on the board is open)
        if (ev.key === "Escape" && !document.querySelector(".menu, [role=dialog]:not(.studio), .cz")) {
          ev.preventDefault();
          ev.stopPropagation();
          back();
        }
        return;
      }
      const k = ev.key.toLowerCase();
      const cmd = ev.metaKey || ev.ctrlKey;
      let used = true;
      const nk = noteKeys.current;
      if (k === "escape" && (nk.noting || nk.open)) {
        ev.preventDefault();
        ev.stopPropagation();
        return nk.cancel();
      }
      if (k === " ") e.toggle();
      else if (k === "arrowleft") ev.shiftKey ? e.jump(-1) : e.step(-1);
      else if (k === "arrowright") ev.shiftKey ? e.jump(1) : e.step(1);
      else if (k === "home") e.seek(0);
      else if (k === "end") e.seek(e.length);
      else if (cmd && ev.shiftKey && k === "c") copyIds();
      else if (cmd && k === "z") e.undo(ev.shiftKey);
      else if (cmd && k === "d") e.duplicate();
      else if (cmd && k === "a") e.select(e.edit.clips.map((c) => c.id));
      else if (cmd && k === "k") setPalette(true);
      else if (cmd) used = false;
      else if (k === "s") e.splitAtHead();
      else if (k === "c") nk.noting || nk.open ? nk.cancel() : nk.start(); // C again cancels, like Esc
      else if (k === "f" && ev.shiftKey && mediaFullRef.current) mediaFullRef.current();
      else if (TOOL_KEYS[k]) {
        // tap to switch, hold to use it for a moment
        if (!ev.repeat) hold.current = { key: k, prev: e.tool, at: Date.now() };
        e.tool = TOOL_KEYS[k];
        setRev((r) => r + 1);
      } else if ("qwed".includes(k) && k.length === 1) {
        if (!picked) toast("Click a clip in Media first, then Q, W, E or D");
        else e.place(picked, ({ q: "attach", w: "insert", e: "append", d: "replace" } as const)[k as "q" | "w" | "e" | "d"]);
      } else if (k === "i" || k === "o") e.mark(k === "i" ? "in" : "out");
      else if (k === "t") {
        ev.preventDefault();
        e.addText();
        typeWords();
      }
      else if ((k === "arrowup" || k === "arrowdown") && e.sel.size === 1) used = e.flipAlt([...e.sel][0], k === "arrowup" ? -1 : 1);
      else if (k === "l" && ev.shiftKey) (e.view = e.view === "main" ? "lanes" : "main"), e.clampView(), e.dirty(), setRev((r) => r + 1);
      else if (k === "b" && ev.shiftKey && e.hasMusic()) e.setBeat(!e.showBeat), setRev((r) => r + 1);
      else if (k === "n") (e.snap = !e.snap), setRev((r) => r + 1), toast(e.snap ? "Snapping on" : "Snapping off");
      else if (k === "u") (e.link = !e.link), setRev((r) => r + 1), toast(e.link ? "A shot's own sound moves with it" : "Free hand: every clip moves on its own");
      else if (k === "l") (e.loop = !e.loop), setRev((r) => r + 1);
      else if ((k === "backspace" || k === "delete") && e.range && !e.sel.size) e.deleteRange();
      else if (k === "backspace" || k === "delete") e.remove();
      else if (k === "z" && ev.shiftKey) e.fit();
      else if (k === "=" || k === "+") e.zoomAt(1.4);
      else if (k === "-") e.zoomAt(1 / 1.4);
      else if (k === "?") setKeys((v) => !v);
      else if (k === "[") setLib((v) => !v);
      else if (k === "]") setInsp((v) => !v);
      else if (k === "escape") {
        if (keys) setKeys(false);
        else if (e.range) e.setRange(null);
        else if (e.sel.size) e.select([]);
        else onClose();
      } else used = false;
      if (used) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    };
    const onUp = (ev: KeyboardEvent) => {
      const tgt = ev.target instanceof Element ? ev.target : null;
      // while the Studio is up, its keys never reach the board behind it (Space there would play or pause a board video)
      if (!awayRef.current && !tgt?.closest("input, textarea, select, [contenteditable]")) ev.stopPropagation();
      const h = hold.current;
      const e = eng.current;
      if (!h || !e || ev.key.toLowerCase() !== h.key) return;
      hold.current = null;
      if (Date.now() - h.at > 350) (e.tool = h.prev), setRev((r) => r + 1);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onUp, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onUp, true);
    };
  }, [keys, onClose, toast]);

  // the viewer: zoom with ⌘-scroll or a pinch, drag to pan when zoomed, double-click to fit
  const [vz, setVz] = useState({ s: 1, x: 0, y: 0 });
  // the frame's shape is the export's: the first picture on the cut decides it
  const shape = eng.current && tab.edit ? sizeOf(eng.current.edit) : null;
  const ar = shape ? shape[0] / shape[1] : m?.w && m?.h ? m.w / m.h : 9 / 16;
  const [screen, setScreen] = useState({ w: 0, h: 0 });
  const screenRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = screenRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setScreen({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  let sw = screen.h - 16,
    sh = sw;
  sw = (screen.h - 16) * ar;
  sh = screen.h - 16;
  if (sw > screen.w - 16) {
    sw = screen.w - 16;
    sh = sw / ar;
  }
  // the picture draws at the stage's own pixels (sharper when zoomed in), never past 1080 on the short side
  useEffect(() => {
    const e = eng.current;
    if (!e || sw < 2 || sh < 2) return;
    const k = Math.min((devicePixelRatio || 1) * Math.max(1, vz.s), 1080 / Math.min(sw, sh));
    e.setFrame(Math.round(sw * k), Math.round(sh * k));
  }, [sw, sh, vz.s, rev]); // eslint-disable-line
  const panRef = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  // drops on the timeline
  const onTlDragOver = (ev: RDragEvent) => {
    const p = dragging;
    const e = eng.current;
    if (!p || !e || !canvas.current) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "copy";
    const r = canvas.current.getBoundingClientRect();
    e.dragScroll(ev.clientY - r.top);
    e.ghost(p, Math.max(HW, ev.clientX - r.left), ev.clientY - r.top);
  };
  const onTlDrop = (ev: RDragEvent) => {
    const e = eng.current;
    let p = dragging;
    try {
      p ??= JSON.parse(ev.dataTransfer.getData(PIECE_MIME));
    } catch {}
    if (!p || !e) return;
    ev.preventDefault();
    if (p.kind === "frame" && !p.src) {
      e.clearGhost();
      return toast("Frames from the playhead go onto the board: drag it up to the top edge");
    }
    const r = canvas.current?.getBoundingClientRect();
    const target = r && ev.altKey ? e.clipAt(ev.clientX - r.left, ev.clientY - r.top) : null;
    if (target && (target.kind === "audio") === (p.kind === "stem" || p.kind === "hit")) {
      // ⌥-drop on a clip: another take in the same slot
      e.clearGhost();
      e.addAlt(target.id, p);
    } else {
      const g = r ? e.ghost(p, Math.max(HW, ev.clientX - r.left), ev.clientY - r.top) : null;
      e.clearGhost();
      if (g) e.dropPiece(p, g.trackIdx, g.start, g.newAt);
    }
    dragging = null;
    document.body.classList.remove("st-dragging");
  };
  const addAtHead = (p: Piece) => {
    const e = eng.current;
    if (!e) return;
    const pic = p.kind === "shot" || p.kind === "frame" || p.kind === "film";
    e.place(p, pic ? "insert" : "attach");
  };
  const openVideo = (v: StudioVideo) => {
    setTabs((ts) => (ts.some((t) => t.id === v.id) ? ts : [...ts, { ...v, edit: null, undo: [], redo: [], head: 0, pps: 0, t0: 0 }]));
    setCur(v.id);
  };
  const closeTab = (id: string) => {
    if (tabs.length === 1) return onClose();
    const i = tabs.findIndex((t) => t.id === id);
    const rest = tabs.filter((t) => t.id !== id);
    setTabs(rest);
    if (cur === id) setCur(rest[Math.max(0, i - 1)].id);
  };
  // ---------- several cuts of one film ----------
  const [cutList, setCutList] = useState<{ id: string; film: string; name?: string; clips: number }[]>([]);
  const loadCuts = useCallback(() => {
    void fetch(`/api/studio/edits?board=${encodeURIComponent(board)}`)
      .then((r) => r.json())
      .then((d: { edits?: { id: string; film: string; name?: string; clips: number }[] }) => setCutList(d.edits ?? []))
      .catch(() => {});
  }, [board]);
  useEffect(() => loadCuts(), [loadCuts]);
  useEffect(() => onFileChange((p) => p.startsWith(`studio/${board}/`) && loadCuts()), [board, loadCuts]);
  /** The video a cut belongs to: its tab id before the "~". */
  const videoOf = (id: string) => videos.find((v) => safeId(v.id) === id.split("~")[0]);
  const cutTab = (v: StudioVideo, id: string, name: string): StudioVideo => ({ id, film: v.film, name: name ? `${v.name} · ${name}` : v.name });
  /** A new cut of the film in tab t: empty (its tracks, no clips) or a copy of the cut that is open. */
  const newCut = (t: Tab, copy: boolean) => {
    const v = videoOf(t.id) ?? t;
    const n = cutList.filter((c) => videoOf(c.id)?.id === v.id).length + 1;
    const name = copy ? `${t.edit?.name ?? "Cut 1"} copy` : `Cut ${Math.max(2, n)}`;
    const id = `${v.id.split("~")[0]}~${Math.random().toString(36).slice(2, 7)}`;
    const src = engTab.current === t.id && eng.current ? eng.current.edit : t.edit;
    const base = src && copy ? (JSON.parse(JSON.stringify(src)) as Edit) : defaultEdit(t.film, breakdown(t.film).manifest);
    const edit: Edit = { ...base, name, touched: true, history: [{ at: Date.now(), by: "you", label: copy ? `Copied from ${t.name}` : "New cut" }], ...(copy ? {} : { clips: [] }) };
    const tv = cutTab(v, id, name);
    void fetch(`/api/file?path=${encodeURIComponent(editPath(tv))}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(edit) }).then(loadCuts);
    setTabs((ts) => [...ts, { ...tv, edit, undo: [], redo: [], head: 0, pps: 0, t0: 0 }]);
    setCur(id);
    toast(copy ? `${name}: a copy to try things on` : `${name}: empty. Drag clips in from Media`);
  };
  const openCut = (c: { id: string; film: string; name?: string }) => {
    const v = videoOf(c.id);
    if (!v) return;
    const id = c.id.includes("~") ? `${v.id}~${c.id.split("~")[1]}` : v.id;
    openVideo(cutTab(v, id, c.id.includes("~") ? (c.name ?? "Cut") : ""));
  };
  const [renaming, setRenaming] = useState("");
  const renameCut = (t: Tab, name: string) => {
    setRenaming("");
    const e = eng.current;
    name = name.trim();
    if (!name || !t.id.includes("~")) return;
    const v = videoOf(t.id);
    setTabs((ts) => ts.map((x) => (x.id === t.id ? { ...x, name: v ? `${v.name} · ${name}` : name } : x)));
    if (e && engTab.current === t.id) {
      e.label = `Named the cut ${name}`;
      e.change(() => (e.edit.name = name));
    }
  };

  // spring-loaded tabs: hold a dragged piece over a tab to switch to it
  const spring = useRef(0);
  /** A new text card: the cursor goes into its words, all selected, so typing replaces them. */
  const typeWords = () => {
    let n = 0;
    const go = () => {
      const el = document.querySelector<HTMLTextAreaElement>(".studio .st-textin");
      if (el) return el.focus(), el.select();
      if (++n < 20) requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
  };
  const [upHot, setUpHot] = useState(false);
  const upTimer = useRef(0);
  /** Stepped aside: the open films are a chip in the board's top bar (its list, and a drop target to come back). */
  const [filmsMenu, setFilmsMenu] = useState(false);
  const [filmsHot, setFilmsHot] = useState(false);
  useEffect(() => {
    if (!away) setFilmsMenu(false);
  }, [away]);
  useEffect(() => {
    if (!filmsMenu) return;
    const close = (ev: Event) => {
      if (ev instanceof KeyboardEvent && ev.key !== "Escape") return;
      if (ev instanceof PointerEvent && (ev.target as Element).closest(".topbar-films")) return;
      setFilmsMenu(false);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [filmsMenu]);
  const goBoard = (auto = false) => {
    eng.current?.pause();
    awayAuto.current = auto;
    setAway(true);
  };
  const back = () => {
    awayAuto.current = false;
    setAway(false);
    requestAnimationFrame(() => eng.current?.dirty());
  };
  // a piece taken up to the board: once it lands you stay on the board (the Board tab or Esc brings the Studio back);
  // a drag called off brings the Studio straight back
  useEffect(() => {
    let landed = false;
    const drop = () => {
      landed = true;
      clearTimeout(spring.current);
    };
    const end = () => {
      clearTimeout(spring.current);
      if (awayAuto.current && !landed) setTimeout(back, 60);
      awayAuto.current = false;
      landed = false;
    };
    window.addEventListener("drop", drop, true);
    window.addEventListener("dragend", end, true);
    return () => {
      window.removeEventListener("drop", drop, true);
      window.removeEventListener("dragend", end, true);
    };
  }, []); // eslint-disable-line

  const putOnBoard = async (p: Piece) => {
    onBoard(p);
    toast(`${p.name} is going on the board`);
  };
  /** The subject of a picture clip cut out (Apple Vision, on this Mac), on a layer above it. */
  const cutOut = async (c: Clip) => {
    const e = eng.current;
    if (!e || c.kind !== "video") return;
    if (c.dur * (c.speed ?? 1) > 20) return toast("Cut-outs work on clips up to 20 seconds");
    setBusy(`Cutting out ${c.name}`);
    try {
      const r = await fetch("/api/studio/cutout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ board, film: c.film, in: c.in, dur: c.dur * (c.speed ?? 1) }) });
      const j = await r.json();
      if (!r.ok || !j.src) throw new Error(j.error || "Could not cut it out");
      e.addCutout(c, j.src);
      toast(`${c.name} cut out, on a layer above`);
    } catch (err) {
      toast(String((err as Error).message ?? err));
    } finally {
      setBusy("");
    }
  };
  useEffect(() => {
    captionHook = (lines) => eng.current?.captions(lines);
    return () => void (captionHook = null);
  }, []);
  const linesOfCut = () => {
    const e = eng.current;
    if (!e) return [];
    const films = [...new Set(e.edit.clips.filter((c) => c.kind === "video").map((c) => c.film))];
    return films.flatMap((f) => ((breakdown(f).manifest ?? {}) as Deeper).lines?.map((l) => ({ film: f, ...l })) ?? []);
  };
  const stillToBoard = async (film: string, t: number) => {
    setBusy("Grabbing the frame");
    try {
      onBoard({ kind: "frame", film, name: `${base(film)} · ${t.toFixed(2)}s`, in: t, dur: 2, src: "" });
    } finally {
      setBusy("");
    }
  };
  pieceMenu = (p, x, y) => {
    const sound = p.kind === "stem" || p.kind === "hit" || (p.kind === "clip" && !!p.stem);
    setMenu({
      x,
      y,
      items: forHere([
        ["Add at the playhead", "DOUBLE-CLICK", () => addAtHead(p), true, "plus"],
        ["Put on the board", "", () => void putOnBoard(p), true, "board"],
        ...(sound ? ([["Hear it", "", () => void hear(p), true, "ear"]] as MenuItem[]) : []),
        ["Copy ID", "⇧⌘C", () => void copyRefs([refOf(p, board)], toast), true, "copy"],
        ...(p.kind === "film" ? ([["Open its timeline", "", () => { const v = videos.find((x) => x.film === p.film); if (v) openVideo(v); }, true, "film"]] as MenuItem[]) : []),
      ]),
    });
  };
  const timelineMenu = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const en = eng.current;
    if (!en || !canvas.current) return;
    const r = canvas.current.getBoundingClientRect();
    // a track's header: its own menu (solo, mute, rename)
    if (ev.clientX - r.left < HW) {
      const t = en.edit.tracks[en.trackAt(ev.clientY - r.top)];
      if (t) {
        const pic = t.kind === "video";
        return setMenu({
          x: ev.clientX,
          y: ev.clientY,
          items: [
            ...(pic ? [] : ([[t.solo ? "Solo off" : "Solo", "", () => en.setTrack(t.id, { solo: !t.solo }), true, "solo"]] as MenuItem[])),
            [pic ? (t.mute ? "Show" : "Hide") : t.mute ? "Unmute" : "Mute", "", () => en.setTrack(t.id, { mute: !t.mute }), true, pic ? "still" : "mute"],
            ["Rename", "", () => setLaneName({ id: t.id, x: ev.clientX, y: ev.clientY, name: t.name }), true, "rename"],
            ...(pic ? [] : (["-", ["Cut out the silences on this lane", "", () => en.keepSounds(en.edit.clips.filter((k) => k.track === t.id).map((k) => k.id)), true, "split"]] as MenuItem[])),
          ],
        });
      }
    }
    const c = en.clipAt(ev.clientX - r.left, ev.clientY - r.top);
    if (!c) {
      return setMenu({
        x: ev.clientX,
        y: ev.clientY,
        items: [
          ["Split everything at the playhead", "S", () => en.splitAtHead(), true, "split"],
          "-",
          ["Fit the timeline", "⇧Z", () => en.fit(), true, "fit"],
          [en.snap ? "Snapping off" : "Snapping on", "N", () => ((en.snap = !en.snap), setRev((v) => v + 1)), true, "magnet"],
          ...(en.hasMusic() ? ([[en.showBeat ? "Hide the beat" : "Show the beat", "⇧B", () => (en.setBeat(!en.showBeat), setRev((v) => v + 1)), true, "metronome"]] as MenuItem[]) : []),
          ...(en.edit.touched ? (["-", ["Back to the original cut", "", () => en.change(() => Object.assign(en.edit, defaultEdit(tab.film, breakdown(tab.film).manifest), { touched: false, history: en.edit.history, notes: en.edit.notes })), true, "undo"]] as MenuItem[]) : []),
        ],
      });
    }
    if (!en.sel.has(c.id)) en.select([c.id]);
    const many = en.sel.size > 1;
    const under = en.head > c.start && en.head < end(c);
    const piece: Piece = { kind: "clip", film: c.film, name: c.name, in: c.in, dur: c.dur, src: c.src, stem: c.kind === "audio" ? c.stem ?? "mix" : undefined };
    const muted = (c.gain ?? 1) === 0;
    setMenu({
      x: ev.clientX,
      y: ev.clientY,
      items: forHere([
        // a sound plays in the details panel's player: as long as it is, with a place to scrub and step
        ...(c.kind === "audio" && !many ? ([["Play it", "", () => (setInsp(true), playClip(c.id)), true, "ear"]] as MenuItem[]) : []),
        ...(c.kind === "audio" ? ([[many ? "Split into their sounds" : "Split into its sounds", "", () => en.splitSounds(), true, "split"]] as MenuItem[]) : []),
        ...(c.kind === "audio" && !many ? ([["Cut out the silences", "", () => en.keepSounds(), true, "split"]] as MenuItem[]) : []),
        ["Split at the playhead", "S", () => en.splitAtHead(), under, "split"],
        [many ? `Duplicate ${en.sel.size} clips` : "Duplicate", "⌘D", () => en.duplicate(), true, "copy"],
        ...(c.kind === "audio" ? ([[muted ? "Unmute" : "Mute", "", () => ((en.label = `${muted ? "Unmuted" : "Muted"} ${c.name}`), en.change(() => (c.gain = muted ? 1 : 0))), true, "mute"]] as MenuItem[]) : []),
        "-",
        ["Put on the board", "", () => void putOnBoard(piece), true, "board"],
        ...(c.kind === "video" ? ([["Put this frame on the board", "", () => void stillToBoard(c.film, c.in + en.head - c.start), under, "still"]] as MenuItem[]) : []),
        ...(c.kind === "video" && !c.alpha && !many ? ([["Cut out the subject", "", () => void cutOut(c), true, "pop"]] as MenuItem[]) : []),
        ...((c.kind === "still" || (c.kind === "video" && !c.alpha)) && !many && maker && !web ? ([["Make a clip from this frame", "", () => openMake(c, "start_frame"), true, "film"]] as MenuItem[]) : []),
        ...((c.kind === "video" || c.kind === "still") && !many && onMoreLike ? ([["More like this, on Cosmos", "", () => onMoreLike(c.film, c.in + 0.05), true, "search"]] as MenuItem[]) : []),
        ["Show in Media", "", () => showInMedia(c), true, "left"],
        [many ? `Copy ${en.sel.size} IDs` : "Copy ID", "⇧⌘C", () => copyIds(en.edit.clips.filter((k) => en.sel.has(k.id))), true, "copy"],
        "-",
        [many ? `Delete ${en.sel.size} clips` : "Delete", "⌫", () => en.remove(), true, "trash"],
      ]),
    });
  };
  /** ⇧⌘C: the IDs of the selected clips (or the piece picked in Media), one per line, for the chat with Claude. */
  const copyIds = (only?: Clip[]) => {
    const e = eng.current;
    const cut = safeId(tab.id);
    const cs = only ?? (e ? e.edit.clips.filter((c) => e.sel.has(c.id)) : []);
    if (cs.length) return void copyRefs(cs.map((c) => refOf(c, board, { cut, clip: c.id })), toast);
    if (picked) return void copyRefs([refOf(picked, board)], toast);
    toast("Select a clip or a piece first");
  };
  /** Media opens on the piece a clip came from: the right tab, its film unfolded, scrolled to it, lit up a moment. */
  const showInMedia = (c: Clip) => {
    const sound = c.kind === "audio";
    setLib(true);
    setPane(sound ? "sound" : "clips");
    setQ("");
    if (!mine.some((v) => v.film === c.film)) setWide(true);
    setFolded((x) => new Set([...x].filter((f) => f !== c.film)));
    setExpanded((x) => new Set([...x, c.film]));
    const t = c.in + Math.min(c.dur, 0.2) / 2;
    let tries = 0;
    const find = () => {
      const els = [...document.querySelectorAll<HTMLElement>(".st-lib [data-film]")].filter((el) => el.dataset.film === c.film);
      const at = (el: HTMLElement) => Number(el.dataset.in), len = (el: HTMLElement) => Number(el.dataset.dur);
      const hit = sound
        ? (els.find((el) => el.dataset.stem === (c.stem ?? "mix") && at(el) <= t && at(el) + len(el) >= t) ?? els.find((el) => el.dataset.stem === (c.stem ?? "mix")))
        : els.find((el) => !el.dataset.stem && at(el) <= t && at(el) + len(el) > t);
      if (!hit) return void (++tries < 30 && setTimeout(find, 60));
      hit.scrollIntoView({ block: "center", behavior: "smooth" });
      hit.classList.remove("st-flash");
      void hit.offsetWidth;
      hit.classList.add("st-flash");
      setTimeout(() => hit.classList.remove("st-flash"), 1600);
    };
    setTimeout(find, 30);
  };
  const exportFilm = async () => {
    const e = eng.current;
    if (!e) return;
    e.pause();
    setExportMenu(false);
    const o = exportOpts;
    const part = o.range && e.range ? { from: e.range[0], to: e.range[1] } : {};
    setBusy("Exporting the film");
    setExporting(0);
    const ab = (stopExport.current = new AbortController());
    try {
      const j = await exportCut(board, `${tab.name} edit`, { ...e.edit, length: e.length, main: e.main }, (f) => (setExporting(f), setBusy(`Exporting the film · ${Math.round(f * 100)}%`)), ab.signal, { format: o.format, side: o.side, quality: o.quality, ...part });
      const dur = part.to != null ? part.to - part.from! : e.length;
      if (o.board) onBoard({ kind: "clip", film: j.src, name: `${tab.name} edit`, in: 0, dur, src: j.src });
      const reveal = { label: "Show in Finder", run: () => void fetch(`/api/reveal?path=${encodeURIComponent(j.src)}`, { method: "POST" }) };
      toast(o.board ? "Exported, and on the board" : "Exported", reveal);
      success("export");
      if (!o.board) reveal.run();
    } catch (err) {
      toast(ab.signal.aborted ? "Export stopped" : String((err as Error).message ?? err));
    } finally {
      setBusy("");
      setExporting(null);
      stopExport.current = null;
    }
  };

  // magnetic dividers: they stick to a few useful sizes
  const drag = (which: "lib" | "insp" | "tl") => (ev: RPointerEvent) => {
    ev.preventDefault();
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    const root = el.closest(".studio")!.getBoundingClientRect();
    document.body.classList.add("st-resizing");
    const mv = (e: PointerEvent) => {
      setSizes((s: typeof sizes) => {
        if (which === "tl") {
          let f = clamp((root.bottom - e.clientY) / root.height, 0.18, 0.8);
          for (const snap of [0.3, 0.42, 0.55, 0.7]) if (Math.abs(f - snap) * root.height < 14) f = snap;
          return { ...s, tl: f };
        }
        let w = which === "lib" ? e.clientX - root.left : root.right - e.clientX;
        // past its smallest size the panel closes; drag back out to open it again
        (which === "lib" ? setLib : setInsp)(w >= 140);
        if (w < 140) return s;
        w = clamp(w, 220, 520);
        for (const snap of [260, 300, 360]) if (Math.abs(w - snap) < 12) w = snap;
        return { ...s, [which]: w };
      });
    };
    const upH = () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", upH);
      document.body.classList.remove("st-resizing");
      setSizes((s: typeof sizes) => (localStorage.setItem("studio-sizes", JSON.stringify(s)), s));
      requestAnimationFrame(() => eng.current?.dirty());
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", upH);
  };

  const askClaude = (text: string) => {
    if (!onAsk) return;
    onAsk(text, { id: tab.id, film: tab.film, path: editPath(tab) });
    toast("Asked Claude. The change shows up here, under Changes, when it is ready");
  };
  // ---------- annotations (notes in the edit) ----------
  const startComment = () => {
    const en = eng.current;
    if (!en) return;
    en.pause();
    setOpenNote(null);
    setDraft(null);
    setPen(false);
    setNoting(true);
  };
  const cancelNote = () => {
    setNoting(false);
    setDraft(null);
    setPen(false);
    setOpenNote(null);
  };
  const saveNote = () => {
    const en = eng.current;
    const d = draftRef.current;
    if (!en || !d || (!d.text.trim() && !d.path.length)) return;
    const n: Note = { id: `n${uid()}`, t: +d.t.toFixed(3), x: +d.x.toFixed(4), y: +d.y.toFixed(4), ...(d.path.length ? { path: d.path } : {}), text: d.text.trim() || "See the drawing", by: "you", at: Date.now() };
    en.label = `Annotation at ${tc(d.t)}`;
    en.change(() => (en.edit.notes ??= []).push(n));
    setDraft(null);
    setNoting(false);
    setPen(false);
    setOpenNote(n.id);
    toast("Annotation added. Claude reads it too");
  };
  const goNote = (id: string) => {
    const en = eng.current;
    const n = en?.edit.notes?.find((x) => x.id === id);
    if (!en || !n) return;
    en.pause();
    en.seek(n.t);
    setNoting(false);
    setDraft(null);
    setOpenNote(id);
  };
  const toggleNote = (id: string) => {
    const en = eng.current;
    const n = en?.edit.notes?.find((x) => x.id === id);
    if (!en || !n) return;
    const was = !!n.done;
    en.label = was ? "Opened an annotation again" : "Resolved an annotation";
    en.change(() => {
      const k = en.edit.notes?.find((x) => x.id === id);
      if (k?.done) delete k.done;
      else if (k) k.done = true;
    });
  };
  const deleteNote = (id: string) => {
    const en = eng.current;
    if (!en) return;
    en.label = "Deleted an annotation";
    en.change(() => (en.edit.notes = (en.edit.notes ?? []).filter((x) => x.id !== id)));
    setOpenNote(null);
    toast("Annotation deleted. ⌘Z brings it back");
  };
  const where = (n: Note) => (n.x != null && n.y != null ? `, at ${Math.round(n.x * 100)}% across and ${Math.round(n.y * 100)}% down the picture` : "");
  const askNote = (n: Note) => askClaude(`Fix this annotation on the cut: at ${tc(n.t)}${where(n)}${n.path?.length ? ", with a drawing" : ""} (note ${n.id}): "${n.text}". Then resolve it with note-done and a short reply.`);
  const askAllNotes = () => {
    const open = (eng.current?.edit.notes ?? []).filter((n) => !n.done).sort((a, b) => a.t - b.t);
    if (open.length) askClaude(`Fix the open annotations on this cut, then resolve each with note-done and a short reply:${open.map((n) => `at ${tc(n.t)}${where(n)} (note ${n.id}): "${n.text}"`).join("; ")}.`);
  };
  const noteKeys = useRef({ noting: false, open: null as string | null, cancel: cancelNote, start: startComment, go: goNote });
  noteKeys.current = { noting: noting || !!draft, open: openNote, cancel: cancelNote, start: startComment, go: goNote };
  useEffect(() => {
    const en = eng.current;
    if (!en) return;
    en.openNote = openNote;
    en.showDone = showDone;
    en.dirty();
  }, [openNote, showDone, rev]);
  useEffect(() => cancelNote(), [tab.id]); // eslint-disable-line

  const paletteHead = () => {
    const e = eng.current;
    const sel = e ? [...e.sel].map(e.clip).filter((c): c is Clip => !!c) : [];
    const what = sel.length === 1 ? sel[0].name : sel.length ? `${sel.length} clips` : e?.range ? "the range" : picked ? picked.name : "the cut";
    return `TIMELINE › ${tab.name.toUpperCase()} › ${what.toUpperCase()}`;
  };
  const commands = (): Cmd[] => {
    const e = eng.current;
    if (!e) return [];
    const re = () => setRev((r) => r + 1);
    const sel = [...e.sel].map(e.clip).filter((c): c is Clip => !!c);
    const out: Cmd[] = [
      { label: "Add text at the playhead", key: "T", run: () => (e.addText(), typeWords()) },
      { label: "Annotate for AI", key: "C", run: () => startComment(), icon: "note" },
      ...((e.edit.notes ?? []).some((n) => !n.done) && onAsk ? [{ label: "Ask Claude to fix the open annotations", run: () => askAllNotes() }] : []),
      { label: e.edit.captions?.on ? "Live captions off" : "Live captions (follow the cut)", run: () => e.liveCaptions() },
      { label: "Captions as text cards", run: () => e.captions(linesOfCut()) },
    ];
    const pic = sel.filter((c) => c.kind !== "audio");
    if (pic.length) for (const [n, mv] of MOVES) out.push({ label: `${n} on ${pic.length > 1 ? `${pic.length} clips` : pic[0].name}`, run: () => e.applyMove({ kind: "move", film: "", name: n, in: 0, dur: 0, src: "", move: mv }, pic.map((c) => c.id)) });
    if (pic.length === 1 && pic[0].kind === "video" && !pic[0].alpha) out.push({ label: `Cut out the subject of ${pic[0].name}`, run: () => void cutOut(pic[0]) });
    if (picked) {
      const p = picked;
      out.push(
        { label: `Insert ${p.name} at the playhead`, key: "W", run: () => e.place(p, "insert") },
        { label: `Attach ${p.name} at the playhead`, key: "Q", run: () => e.place(p, "attach") },
        { label: `Append ${p.name} at the end`, key: "E", run: () => e.place(p, "append") },
        { label: `Replace with ${p.name} from the playhead`, key: "D", run: () => e.place(p, "replace") },
      );
    }
    if (sel.length) {
      out.push({ label: sel.length === 1 ? `Delete ${sel[0].name}` : `Delete ${sel.length} clips`, key: "⌫", run: () => e.remove() }, { label: "Duplicate", key: "⌘D", run: () => e.duplicate() });
      const c = sel[0];
      if (sel.length === 1 && c.alts && c.alts.length > 1)
        out.push({ label: "Next take", key: "↓", run: () => e.flipAlt(c.id, 1) }, { label: "Previous take", key: "↑", run: () => e.flipAlt(c.id, -1) }, { label: "Keep this take", run: () => e.keepAlt(c.id) });
      out.push({ label: "Put the selection on the board", run: () => void putOnBoard(sel.length === 1 ? { kind: "clip", film: c.film, name: c.name, in: c.in, dur: c.dur, src: c.src, stem: c.kind === "audio" ? c.stem ?? "mix" : undefined } : e.sub(Math.min(...sel.map((x) => x.start)), Math.max(...sel.map(end)), `${tab.name} · ${sel.length} clips`)) });
    }
    if (e.range) {
      const r = e.range;
      out.push({ label: "Take out the range", key: "⌫", run: () => e.deleteRange() }, { label: "Put the range on the board", run: () => void putOnBoard(e.sub(r[0], r[1], `${tab.name} · ${tc(r[0])} to ${tc(r[1])}`)) }, { label: "Clear the range", key: "ESC", run: () => e.setRange(null) });
    }
    out.push(
      { label: e.playing ? "Pause" : "Play", key: "SPACE", run: () => e.toggle() },
      { label: "Split at the playhead", key: "S", run: () => e.splitAtHead() },
      { label: "Mark in at the playhead", key: "I", run: () => e.mark("in") },
      { label: "Mark out at the playhead", key: "O", run: () => e.mark("out") },
      { label: e.view === "main" ? "Show the sound lanes" : "Compact timeline", key: "⇧L", run: () => ((e.view = e.view === "main" ? "lanes" : "main"), e.clampView(), e.dirty(), re()), icon: "lanes" },
      ...(e.hasMusic() ? [{ label: e.showBeat ? "Hide the beat" : "Show the beat", key: "⇧B", run: () => (e.setBeat(!e.showBeat), re()), icon: "metronome" }] : []),
      { label: "Select tool", key: "V", run: () => ((e.tool = "select"), re()) },
      { label: "Blade tool", key: "B", run: () => ((e.tool = "blade"), re()) },
      { label: "Range tool", key: "R", run: () => ((e.tool = "range"), re()) },
      { label: "Hand tool", key: "H", run: () => ((e.tool = "hand"), re()) },
      { label: e.snap ? "Snapping off" : "Snapping on", key: "N", run: () => ((e.snap = !e.snap), re()) },
      { label: e.loop ? "Loop off" : "Loop on", key: "L", run: () => ((e.loop = !e.loop), re()) },
      { label: "Fit the timeline", key: "⇧Z", run: () => e.fit() },
      { label: "New cut of this film", run: () => newCut(tab, false) },
      { label: "Duplicate this cut", run: () => newCut(tab, true) },
      { label: "Put the whole cut on the board", run: () => void putOnBoard(e.sub(0, e.length, tab.name)) },
      { label: "Show the board", run: () => goBoard() },
      { label: "Undo", key: "⌘Z", run: () => e.undo() },
      { label: "Redo", key: "⇧⌘Z", run: () => e.undo(true) },
      { label: "Show every key", key: "?", run: () => setKeys(true), icon: "keys" },
    );
    return out.filter((c) => !appOnly(c.label));
  };

  const tabsNav = (
          <nav className="st-tabs" role="tablist">
            {tabs.map((t) => (
              <span
                key={t.id}
                role="tab"
                aria-selected={!away && t.id === cur}
                className={`st-tab${!away && t.id === cur ? " on" : ""}`}
                onClick={() => {
                  setCur(t.id);
                  if (away) back();
                }}
                onContextMenu={(ev) => {
                  ev.preventDefault();
                  setMenu({
                    x: ev.clientX,
                    y: ev.clientY,
                    items: [
                      ["New cut of this film", "", () => newCut(t, false), true, "plus"],
                      ["Duplicate this cut", "", () => newCut(t, true), true, "copy"],
                      ...cutList
                        .filter((c) => videoOf(c.id)?.id === t.id.split("~")[0] && (c.id.includes("~") ? `${t.id.split("~")[0]}~${c.id.split("~")[1]}` : t.id.split("~")[0]) !== t.id)
                        .map((c): MenuItem => [`Open ${c.id.includes("~") ? (c.name ?? "Cut") : "the original cut"}`, c.clips ? `${c.clips} clips` : "", () => openCut(c), true, "film"]),
                      ...(t.id.includes("~") ? ([["Rename this cut", "", () => setRenaming(t.id), true, "rename"]] as MenuItem[]) : []),
                      ["Close", "", () => closeTab(t.id), true, "close"],
                      ...(tabs.length > 1 ? ([["Close the others", "", () => (setTabs((ts) => ts.filter((x) => x.id === t.id)), setCur(t.id)), true, "close"]] as MenuItem[]) : []),
                    ],
                  });
                }}
                onDragEnter={() => {
                  clearTimeout(spring.current);
                  if (t.id !== cur) spring.current = window.setTimeout(() => setCur(t.id), 450);
                }}
                onDragLeave={() => clearTimeout(spring.current)}
                onDragOver={(ev) => dragging && ev.preventDefault()}
                onDrop={(ev) => {
                  ev.preventDefault();
                  clearTimeout(spring.current);
                  const p = dragging;
                  dragging = null;
                  document.body.classList.remove("st-dragging");
                  if (!p) return;
                  if (away) back();
                  if (t.id === cur) return addAtHead(p);
                  setCur(t.id);
                  // add it once that tab's timeline is in the engine
                  let n = 0;
                  const wait = () => {
                    const en = eng.current;
                    const tt = tabRef.current.find((x) => x.id === t.id);
                    if (en && tt?.edit && en.edit === tt.edit) return addAtHead(p);
                    if (++n < 40) setTimeout(wait, 50);
                  };
                  setTimeout(wait, 50);
                }}
                title={t.id === cur ? t.name : `${t.name}: hold a piece over this tab to drop it in this timeline`}
              >
                {renaming === t.id ? (
                  <input
                    className="st-rename"
                    autoFocus
                    defaultValue={t.edit?.name ?? ""}
                    onClick={(ev) => ev.stopPropagation()}
                    onBlur={(ev) => renameCut(t, ev.currentTarget.value)}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter") renameCut(t, ev.currentTarget.value);
                      if (ev.key === "Escape") setRenaming("");
                    }}
                  />
                ) : (
                  <span onDoubleClick={() => t.id.includes("~") && setRenaming(t.id)}>{t.name}</span>
                )}
                <button
                  className="st-x"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    closeTab(t.id);
                  }}
                  aria-label={`Close ${t.name}`}
                >
                  <I n="close" />
                </button>
              </span>
            ))}
          </nav>
  );
  const e = eng.current;
  const openNoteObj = (openNote && e?.edit.notes?.find((n) => n.id === openNote)) || null;
  const added = (e && engTab.current === tab.id ? e.edit.library : tab.edit?.library) ?? [];
  const inCut = new Set((e?.edit.clips ?? []).filter((c) => c.kind !== "text").map((c) => c.film));
  // how often each source film is cut in: its picture clips, else whether its sound plays (The Call: 8 clips of
  // picture-A, 6 of picture-C, the finished film's own sound)
  const uses = new Map<string, { pic: number; sound: number }>();
  for (const c of e?.edit.clips ?? []) {
    if (c.kind === "text" || c.kind === "still" || !c.film) continue;
    const u = uses.get(c.film) ?? { pic: 0, sound: 0 };
    if (c.kind === "video") u.pic++;
    else u.sound++;
    uses.set(c.film, u);
  }
  // Media belongs to this film only: the films this cut uses (main line, layers, sound), in the order they first
  // play, then the other videos on the film's own board page (its footage). Nothing from other pages or boards.
  const cutFilms = [...(e && engTab.current === tab.id ? e.edit.clips : (tab.edit?.clips ?? []))]
    .filter((c) => c.kind !== "text" && c.kind !== "still" && !!c.film)
    .sort((a, b) => a.start - b.start)
    .map((c) => [c.film, c.name] as const)
    .filter(([f], i, all) => all.findIndex(([g]) => g === f) === i);
  const cutKey = cutFilms.map(([f]) => f).join("|");
  const home = videos.find((v) => v.id === tab.id.split("~")[0]) ?? videos.find((v) => v.film === tab.film);
  /** Media full screen shows what Media shows: this film, then the films its cut uses (the globe: every clip). */
  const openMediaFull = () => onReview?.({ film: tab.film, home: home?.id, name: home?.name ?? tab.name, films: cutFilms.map(([f]) => f), wide });
  mediaFullRef.current = onReview && !web ? openMediaFull : null;
  const mine = useMemo(() => {
    const out: StudioVideo[] = [];
    const seen = new Set<string>();
    for (const [f, clipName] of cutFilms) {
      seen.add(f);
      // a film on the board keeps its own entry; a piece cut from one (event/v4/...) gets one of its own
      out.push(videos.find((v) => v.film === f) ?? { id: `piece:${f}`, film: f, name: f.split("/").pop()!.replace(/\.[^.]+$/, "") || clipName, piece: true });
    }
    for (const v of videos) if (!seen.has(v.film) && v.film === tab.film) (seen.add(v.film), out.push(v));
    return out;
  }, [cutKey, videos, tab.film]); // eslint-disable-line
  // everything else on the board, only when asked for (the globe) or searched for
  const everywhere = wide || !!q.trim();
  const others = useMemo(() => (everywhere ? videos.filter((v) => !mine.some((x) => x.film === v.film)).filter((v, i, a) => a.findIndex((x) => x.film === v.film) === i) : []), [everywhere, videos, mine]);
  const order = useRef<string[]>([]);
  const rank = (v: StudioVideo) => (mine.includes(v) ? mine.indexOf(v) : 1e6 + others.indexOf(v));
  let shown = [...mine, ...others].filter((v) => (!q.trim() || hasWords(v.name, q) || Object.values(v.facts ?? {}).some((f) => hasWords(f, q))) && (pane === "clips" || !!breakdown(v.film).manifest));
  if (dragging && order.current.length) {
    // never reshuffle the list under the cursor while a piece is in the air
    const at = new Map(order.current.map((id, i) => [id, i]));
    shown = shown.sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9));
  } else {
    // the cut's own films first, in the order they play; then the page's other footage
    shown = shown.sort((a, b) => (inCut.has(a.film) ? 0 : 1) - (inCut.has(b.film) ? 0 : 1) || rank(a) - rank(b));
    order.current = shown.map((v) => v.id);
  }
  // a film of one shot is one tile in a shared grid; a film of several gets its own group
  const shotCount = (v: StudioVideo) => breakdown(v.film).manifest?.shots?.length ?? 0;
  const loose = shown.filter((v) => shotCount(v) <= 1);
  const groups = shown.filter((v) => shotCount(v) > 1);
  const unprepared = shown.filter((v) => !breakdown(v.film).manifest && !expanded.has(v.film)).length;
  const popStyle: React.CSSProperties =
    mode === "pop" ? { left: `calc(50% - ${pop.w / 2}px + ${pop.x}px)`, top: `calc(50% - ${pop.h / 2}px + ${pop.y}px)`, width: pop.w, height: pop.h } : {};

  return (
    <div
      className={`studio-layer ${mode}${away ? " away" : ""}${chat?.on ? " with-chat" : ""}`}
      style={chat?.on && !away ? ({ "--chat": `${chat.width}px` } as React.CSSProperties) : undefined}
      onDragOver={(ev) => dragging && mode === "full" && ev.preventDefault()}
      onDrop={(ev) => {
        // drops inside the Studio never reach the board behind it
        ev.stopPropagation();
        if (mode === "full") ev.preventDefault();
      }}
      onDoubleClick={(ev) => ev.stopPropagation()}
      onContextMenu={(ev) => ev.stopPropagation()}
      onPointerDown={(ev) => ev.stopPropagation()}
      onWheel={(ev) => ev.stopPropagation()}
    >
      {mode === "full" && !away && !web ? <div className="studio-scrim" onClick={onClose} /> : null}
      {!away && !web ? (
        // drag a piece up to the top edge: the Studio steps aside and the board is right there to drop on
        <div
          className={`st-up${upHot ? " hot" : ""}`}
          onDragEnter={() => {
            if (!dragging || upTimer.current) return;
            setUpHot(true);
            // a moment's hold, so passing over it on the way somewhere else does not send the Studio away
            upTimer.current = window.setTimeout(() => ((upTimer.current = 0), setUpHot(false), goBoard(true)), 380);
          }}
          onDragLeave={(ev) => {
            if (ev.relatedTarget instanceof Node && ev.currentTarget.contains(ev.relatedTarget)) return;
            clearTimeout(upTimer.current);
            upTimer.current = 0;
            setUpHot(false);
          }}
          onDragOver={(ev) => dragging && ev.preventDefault()}
        >
          <span className="st-up-zone">
            <I n="board" />
            <b>Board</b>
            <small>Hold here, then drop it where you want it</small>
          </span>
        </div>
      ) : null}
      {away && !web && document.querySelector(".topbar .topbar-films")
        ? createPortal(
            <>
              <button
                className={`st-films${filmsMenu ? " on" : ""}${filmsHot ? " hot" : ""}`}
                title={tabs.length > 1 ? "Open films: pick one to go back to the Studio" : `Back to ${tab.name} in the Studio  Esc`}
                onClick={() => (tabs.length > 1 ? setFilmsMenu((o) => !o) : back())}
                onDragEnter={() => dragging && setFilmsHot(true)}
                onDragLeave={() => setFilmsHot(false)}
                onDragOver={(ev) => dragging && ev.preventDefault()}
                onDrop={(ev) => {
                  // a piece dropped on the chip goes back into the open cut, at the playhead
                  ev.preventDefault();
                  ev.stopPropagation();
                  setFilmsHot(false);
                  const p = dragging;
                  dragging = null;
                  document.body.classList.remove("st-dragging");
                  back();
                  if (p) setTimeout(() => addAtHead(p), 60);
                }}
              >
                <I n="film" />
                <span>{tabs.length > 1 ? `${tabs.length} films` : tab.name}</span>
              </button>
              {filmsMenu ? (
                <div className="menu st-films-menu" role="menu">
                  {tabs.map((t) => (
                    <button
                      key={t.id}
                      className={t.id === cur ? "check" : undefined}
                      onClick={() => {
                        setCur(t.id);
                        setFilmsMenu(false);
                        back();
                      }}
                    >
                      <I n="film" />
                      <span className="st-fname">{t.name}</span>
                      {t.id === cur ? <kbd>Esc</kbd> : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </>,
            document.querySelector(".topbar .topbar-films")!,
          )
        : null}
      {menu ? <Menu menu={menu} close={() => setMenu(null)} /> : null}
      {laneName ? (
        <input
          className="st-rename st-lane-rename"
          style={{ left: laneName.x, top: laneName.y }}
          autoFocus
          defaultValue={laneName.name}
          aria-label="Lane name"
          onFocus={(ev) => ev.currentTarget.select()}
          onBlur={(ev) => {
            const v = ev.currentTarget.value.trim();
            const en = eng.current;
            if (en && v && v !== laneName.name) {
              en.label = `Renamed a lane to ${v}`;
              en.setTrack(laneName.id, { name: v });
            }
            setLaneName(null);
          }}
          onKeyDown={(ev) => {
            ev.stopPropagation();
            if (ev.key === "Enter") ev.currentTarget.blur();
            if (ev.key === "Escape") (ev.currentTarget.value = laneName.name), ev.currentTarget.blur();
          }}
        />
      ) : null}
      <div
        className={`studio ${mode}${lib ? "" : " no-lib"}${insp ? "" : " no-insp"}${slide ? " slide" : ""}`}
        aria-hidden={away}
        style={{ ...popStyle, "--lib": `${lib ? sizes.lib : 0}px`, "--insp": `${insp ? sizes.insp : 0}px`, "--tl": `${Math.round(sizes.tl * 100)}%` } as React.CSSProperties}
        role="dialog"
        aria-label={`Studio: ${tab.name}`}
      >
        {mode === "pop"
          ? (["n", "e", "s", "w", "ne", "nw", "se", "sw"] as const).map((d) => (
              <span
                key={d}
                className={`st-grab ${d}`}
                onPointerDown={(ev) => {
                  ev.preventDefault();
                  const sx = ev.clientX,
                    sy = ev.clientY,
                    p0 = pop;
                  const mv = (e2: PointerEvent) => {
                    const dx = e2.clientX - sx,
                      dy = e2.clientY - sy;
                    let { x, y, w, h } = p0;
                    if (d.includes("e")) w = clamp(p0.w + dx, 760, innerWidth);
                    if (d.includes("w")) w = clamp(p0.w - dx, 760, innerWidth);
                    if (d.includes("s")) h = clamp(p0.h + dy, 520, innerHeight);
                    if (d.includes("n")) h = clamp(p0.h - dy, 520, innerHeight);
                    // the window is placed from its centre: move the centre by half of what the edge moved
                    if (d.includes("e")) x = p0.x + (w - p0.w) / 2;
                    if (d.includes("w")) x = p0.x - (w - p0.w) / 2;
                    if (d.includes("s")) y = p0.y + (h - p0.h) / 2;
                    if (d.includes("n")) y = p0.y - (h - p0.h) / 2;
                    setPop({ x, y, w, h });
                  };
                  const up = () => {
                    window.removeEventListener("pointermove", mv);
                    window.removeEventListener("pointerup", up);
                  };
                  window.addEventListener("pointermove", mv);
                  window.addEventListener("pointerup", up);
                }}
              />
            ))
          : null}
        <header
          className="st-bar"
          onPointerDown={(ev) => {
            if (mode !== "pop" || (ev.target as Element).closest("button, input, .st-tab, .stx-export-menu")) return;
            const sx = ev.clientX,
              sy = ev.clientY,
              p0 = { ...pop };
            const mv = (e2: PointerEvent) => setPop({ ...p0, x: p0.x + e2.clientX - sx, y: p0.y + e2.clientY - sy });
            const up = () => {
              window.removeEventListener("pointermove", mv);
              window.removeEventListener("pointerup", up);
            };
            window.addEventListener("pointermove", mv);
            window.addEventListener("pointerup", up);
          }}
        >
          {web ? null : (
            <button className="st-ib" onClick={onClose} title="Close  Esc" aria-label="Close the Studio">
              <I n="close" />
            </button>
          )}
          {tabsNav}
          <span className="st-sp" />
          {busy || saved ? <span className="mono st-status">{busy ? `${busy}…` : saved}</span> : null}
          {web?.notice ? <span className="stx-web-notice">{web.notice}</span> : null}
          {/* the board has its own theme switch; the Studio on its own (web) keeps one here */}
          {web ? themeToggle : null}
          {chat ? (
            <button className={`st-ib tog${chat.on ? " on" : ""}`} onClick={chat.toggle} title="Claude  /" aria-label="Claude" aria-pressed={chat.on}>
              <I n="claude" />
            </button>
          ) : null}
          <button className={`st-ib tog${lib ? " on" : ""}`} onClick={() => setLib((v) => !v)} title="Media  [" aria-label="Media" aria-pressed={lib}>
            <I n="left" />
          </button>
          <button className={`st-ib tog${insp ? " on" : ""}`} onClick={() => setInsp((v) => !v)} title="Details  ]" aria-label="Details" aria-pressed={insp}>
            <I n="right" />
          </button>
          {web ? null : <button className="st-ib st-modebtn" onClick={() => onMode(mode === "full" ? "pop" : "full")} title={mode === "full" ? "As a window over the board" : "Full size"} aria-label="Switch window size">
            <I n={mode === "full" ? "pop" : "full"} />
          </button>}
          {web ? null : exporting != null ? (
            <button className="st-pill" onClick={() => stopExport.current?.abort()} title="Stop the export">
              Stop · {Math.round(exporting * 100)}%
            </button>
          ) : (
            <span className="stx-export" ref={exportRef}>
              <button className="st-pill" onClick={() => setExportMenu((v) => !v)} disabled={!!busy} aria-expanded={exportMenu}>
                <I n="down" /> Export
              </button>
              {exportMenu ? (
                <div className="stx-export-menu" data-pop="" role="dialog" aria-label="Export" onKeyDown={(ev) => ev.stopPropagation()}>
                  {(
                    [
                      ["Format", "format", [["mp4", "MP4 · H.264"], ["mov", "MOV · ProRes 422"], ["m4a", "Sound · M4A"], ["wav", "Sound · WAV"]]],
                      ...(exportOpts.format === "m4a" || exportOpts.format === "wav"
                        ? []
                        : [
                            ["Size", "side", [[720, "720p"], [1080, "1080p"], [2160, "4K"]]],
                            ...(exportOpts.format === "mp4" ? [["Quality", "quality", [["high", "High"], ["standard", "Standard"], ["small", "Small file"]]]] : []),
                          ]),
                    ] as [string, keyof typeof exportOpts, [string | number, string][]][]
                  ).map(([label, key, choices]) => (
                    <div key={key} className="stx-export-row">
                      <span>{label}</span>
                      <span className="st-seg">
                        {choices.map(([v, n]) => (
                          <button key={String(v)} className={exportOpts[key] === v ? "on" : ""} onClick={() => setOpt({ [key]: v } as Partial<typeof exportOpts>)}>
                            {n}
                          </button>
                        ))}
                      </span>
                    </div>
                  ))}
                  <div className="stx-export-row">
                    <span>Part</span>
                    <span className="st-seg">
                      <button className={!exportOpts.range || !e?.range ? "on" : ""} onClick={() => setOpt({ range: false })}>
                        Whole cut
                      </button>
                      <button className={exportOpts.range && e?.range ? "on" : ""} disabled={!e?.range} title={e?.range ? undefined : "Mark a range first (R, or I and O)"} onClick={() => setOpt({ range: true })}>
                        Marked range
                      </button>
                    </span>
                  </div>
                  <label className="stx-export-check">
                    <input type="checkbox" checked={exportOpts.board} onChange={(ev) => setOpt({ board: ev.target.checked })} /> Put it on the board
                  </label>
                  <button className="st-pill stx-export-go" onClick={() => void exportFilm()}>
                    Export
                  </button>
                </div>
              ) : null}
            </span>
          )}
        </header>

        <aside className="st-lib" aria-label="Media">
          <div className="stx-media-head">
            <div className="stx-media-title">
              <h3>Media</h3>
              {onReview && !web ? (
                <button className="st-x stx-media-full" onClick={openMediaFull} title="Full screen: watch this film's clips, keep, skip, mark the good parts  ⇧F" aria-label="Media full screen">
                  <I n="full" />
                </button>
              ) : null}
              <button className="st-x" onClick={() => setLib(false)} title="Hide  [" aria-label="Hide media">
                <I n="close" />
              </button>
            </div>
            <div className="stx-search-row">
              <input className="st-search" placeholder={wide ? "Search every film" : "Search this film, or every film"} value={q} onChange={(ev) => setQ(ev.target.value)} aria-label="Search" />
              <button className={`st-ib tog${wide ? " on" : ""}`} onClick={() => setWide((v) => !v)} title={wide ? "Show this film only" : "Show every film on the board"} aria-label="Every film" aria-pressed={wide}>
                <I n="globe" />
              </button>
            </div>
            <div className="st-seg" role="tablist" aria-label="Media">
              {(
                [
                  ["clips", "Clips", "Drag a clip into the timeline, or double-click to add it at the playhead"],
                  ["sound", "Sound", "The film's sound taken apart: parts, layers and every single sound. Hover a row and click the ear to listen, drag to use"],
                  ["words", "Words", "What is said. Drag a line in, or make captions for the whole cut"],
                  ["moves", "Moves", "Camera moves: drop one onto a clip, or select clips and click one"],
                  ["frames", "Stills", "Single frames from each shot, to hold as a still"],
                ] as const
              ).map(([k, n, tip]) => {
                const on = k === "clips" || k === "sound" ? pane === k : pane === "more" && more === k;
                return (
                  <button key={k} role="tab" aria-selected={on} className={on ? "on" : ""} onClick={() => (k === "clips" || k === "sound" ? setPane(k) : (setPane("more"), setMore(k)))} title={tip}>
                    {n}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="st-lib-list">
            {pane === "more" && more === "words" ? (
              <button className="st-pill small stx-media-cta" onClick={() => e?.liveCaptions()}>
                {e?.edit.captions?.on ? "Live captions off" : "Live captions for this cut"}
              </button>
            ) : null}
            {pane === "clips" && added.some(pieceIsPic) ? (
              <section className="stx-film">
                <header>
                  <span className="stx-film-head">
                    <b>Added</b>
                    <span className="stx-film-meta">from other films</span>
                  </span>
                </header>
                <div className="stx-grid">
                  {added.filter(pieceIsPic).map((p, i) => (
                    <Tile key={i} p={p} m={breakdown(p.film).manifest} label={p.name} onAdd={addAtHead} src={p.thumb ?? small(p.film, 320, p.in + p.dur / 2)} />
                  ))}
                </div>
              </section>
            ) : null}
            {pane === "sound" && added.some((p) => !pieceIsPic(p)) ? (
              <div className="st-group">
                <h4>Added</h4>
                {added.filter((p) => !pieceIsPic(p)).map((p, i) => (
                  <SoundRow key={i} p={p} name={p.name} onAdd={addAtHead} />
                ))}
              </div>
            ) : null}
            {pane === "clips" ? (
              <>
                {loose.length ? (
                  <div className="stx-grid">
                    {loose.map((v) => (
                      <LooseTile key={v.id} v={v} sig={bsig(v.film)} uses={usesLabel(uses.get(v.film))} onAdd={addAtHead} />
                    ))}
                  </div>
                ) : null}
                {groups.map((v) => (
                  <FilmTiles
                    key={v.id}
                    v={v}
                    sig={bsig(v.film)}
                    q={q}
                    folded={folded.has(v.film)}
                    current={v.film === tab.film}
                    uses={usesLabel(uses.get(v.film))}
                    onToggle={() => setFolded((s) => (s.has(v.film) ? new Set([...s].filter((x) => x !== v.film)) : new Set([...s, v.film])))}
                    onAdd={addAtHead}
                    onOpen={() => openVideo(v)}
                  />
                ))}
                {unprepared ? (
                  <p className="st-hint stx-media-foot">
                    {unprepared} {unprepared === 1 ? "film is" : "films are"} not split into clips yet.{" "}
                    <button className="stx-link" onClick={() => setExpanded((s) => new Set([...s, ...shown.filter((v) => !breakdown(v.film).manifest).map((v) => v.film)]))}>
                      Split {unprepared === 1 ? "it" : "them"}
                    </button>
                  </p>
                ) : null}
              </>
            ) : null}
            {pane === "more" && more === "cuts" ? (
              <div className="st-cuts">
                {shown.filter((v) => !v.piece).map((v) => {
                  const mine = cutList.filter((c) => videoOf(c.id)?.id === v.id);
                  return (
                    <div key={v.id} className="st-cutgroup">
                      <div className="st-cutfilm">{v.name}</div>
                      {(mine.length ? mine : [{ id: safeId(v.id), film: v.film, clips: 0 }]).map((c) => {
                        const tid = c.id.includes("~") ? `${v.id}~${c.id.split("~")[1]}` : v.id;
                        const isOpen = tabs.some((t) => t.id === tid);
                        return (
                          <button key={c.id} className={`st-cut${tid === cur ? " on" : ""}`} onClick={() => openCut(c)} title="Open this cut as a tab">
                            <span>{c.id.includes("~") ? (c.name ?? "Cut") : "Original cut"}</span>
                            <span className="mono">{c.clips ? `${c.clips} CLIPS` : "UNTOUCHED"}{isOpen ? " · OPEN" : ""}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
                <p className="st-hint">Right-click a tab for a new cut of that film, or a copy to try things on.</p>
              </div>
            ) : null}
            {pane === "more" && more === "moves" ? (
              <div className="st-group st-movekit">
                <div className="stx-label">Any clip</div>
                <div className="st-chips">
                  {MOVES.map(([n, mv]) => {
                    const p: Piece = { kind: "move", film: "", name: n, in: 0, dur: 0, src: "", move: mv };
                    return (
                      <span key={n} className="st-chip named" {...dragProps(p, addAtHead)} onClick={() => addAtHead(p)} title="Drag onto a clip, or click to use it on the selected clip">
                        <b>{n}</b>
                      </span>
                    );
                  })}
                </div>
                <div className="stx-label">Taken from the films</div>
              </div>
            ) : null}
            {q.trim() && !shown.length ? <p className="st-hint">Nothing for “{q.trim()}”. Search finds film names and what a shot shows.</p> : null}
            {pane === "more" && more === "words" ? <WordsPane videos={shown} current={tab.film} onAdd={addAtHead} /> : null}
            {pane === "sound" || (pane === "more" && more !== "cuts" && more !== "words")
              ? shown.map((v) => (
                  <FilmEntry
                    key={v.id}
                    v={v}
                    current={v.film === tab.film}
                    open={expanded.has(v.film)}
                    show={pane === "sound" ? "audio" : more}
                    q={q}
                    sig={bsig(v.film)}
                    onToggle={() => setExpanded((s) => (s.has(v.film) ? new Set([...s].filter((x) => x !== v.film)) : new Set([...s, v.film])))}
                    onAdd={addAtHead}
                    onOpen={() => openVideo(v)}
                  />
                ))
              : null}
          </div>
        </aside>
        <div className="st-div v lib" onPointerDown={drag("lib")} onDoubleClick={() => setSizes((s: typeof sizes) => ({ ...s, lib: 300 }))} role="separator" aria-label="Resize Media" />

        <div className="st-view">
          <div
            className="st-screen"
            ref={screenRef}
            onWheel={(ev) => {
              if (!(ev.ctrlKey || ev.metaKey)) return;
              const f = Math.exp(-ev.deltaY * 0.01);
              setVz((z) => {
                const s = clamp(z.s * f, 1, 8);
                return s <= 1.001 ? { s: 1, x: 0, y: 0 } : { s, x: z.x * (s / z.s), y: z.y * (s / z.s) };
              });
            }}
            onPointerDown={(ev) => {
              if (vz.s <= 1 || noting) return;
              panRef.current = { x: ev.clientX, y: ev.clientY, vx: vz.x, vy: vz.y };
              (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
            }}
            onPointerMove={(ev) => {
              const p = panRef.current;
              if (p) setVz((z) => ({ ...z, x: p.vx + ev.clientX - p.x, y: p.vy + ev.clientY - p.y }));
            }}
            onPointerUp={() => (panRef.current = null)}
            onDoubleClick={() => !noting && setVz({ s: 1, x: 0, y: 0 })}
          >
            <div className="st-stage" ref={stage} style={{ width: sw, height: sh, transform: `translate(${vz.x}px, ${vz.y}px) scale(${vz.s})` }}>
              <div className="st-vhost" ref={vhost} />
              <img className="st-still" ref={still} alt="" />
              <canvas className="st-pic" ref={pic} />
              <Preparing film={tab.film} at={tab.at} show={!m?.proxy && breakdown(tab.film).state !== "done"} />
              {e && !e.playing && !noting && !draft && e.edit.captions?.on ? <CaptionLayer e={e} /> : null}
              {!e?.playing ? <NoteStage noting={noting} draft={draft} setDraft={setDraft} pen={pen} setPen={setPen} open={openNoteObj} at={() => eng.current?.head ?? 0} /> : null}
            </div>
            <NoteCard
              draft={draft}
              setDraft={setDraft}
              pen={pen}
              setPen={setPen}
              open={e?.playing ? null : openNoteObj}
              onSave={saveNote}
              onCancel={cancelNote}
              onClose={() => setOpenNote(null)}
              onToggle={toggleNote}
              onDelete={deleteNote}
              onAsk={onAsk ? askNote : undefined}
            />
            {vz.s > 1.01 ? <span className="st-zl mono">{vz.s.toFixed(1)}×</span> : null}
          </div>
          {/* a selected clip: a small bar under the picture (shown only while something is selected and nothing plays) */}
          {e && e.sel.size && !e.playing && !noting ? (
            <div className="st-clipbar" role="toolbar" aria-label="Selected clip">
              {onAsk ? (
                <button className="st-ib" onClick={() => setPalette(true)} title="Ask Claude about it  ⌘K" aria-label="Ask Claude about it">
                  <I n="claude" />
                </button>
              ) : null}
              <button className="st-ib" onClick={() => e.splitAtHead()} title="Split at the playhead  S" aria-label="Split at the playhead">
                <I n="split" />
              </button>
              <button className="st-ib" onClick={() => e.remove()} title="Delete  ⌫" aria-label="Delete">
                <I n="trash" />
              </button>
            </div>
          ) : null}
        </div>
        <div className="st-div v insp" onPointerDown={drag("insp")} onDoubleClick={() => setSizes((s: typeof sizes) => ({ ...s, insp: 290 }))} role="separator" aria-label="Resize Details" />
        <aside className="st-side" aria-label="Details">
          {e && tab.edit && makeSeed && maker ? (
            <MakePanel api={maker} eng={e} board={board} seed={makeSeed} onClose={() => setMakeSeed(null)} toast={toast} drag={(p) => dragProps(p, addAtHead)} />
          ) : e && tab.edit ? (
            <Inspector eng={e} tab={tab} rev={rev} onAdd={addAtHead} board={web ? "" : board} toast={toast} make={maker && !web ? { open: openMake, made: (id) => maker.nodes.find((n) => n.id === linkedNode(board, tab.id, id)) } : undefined} nt={{ list: e.edit.notes ?? [], open: openNote, showDone, setShowDone, go: goNote, toggle: toggleNote, start: startComment, askAll: onAsk ? askAllNotes : undefined }} />
          ) : null}
        </aside>

        <div className="st-div h" onPointerDown={drag("tl")} onDoubleClick={() => setSizes((s: typeof sizes) => ({ ...s, tl: 0.42 }))} role="separator" aria-label="Resize the timeline" />
        <div className="st-tl">
          <div className="st-tools">
            <span className="st-toolpill" role="toolbar" aria-label="Tools">
              {(
                [
                  ["select", "cursor", "Select  V"],
                  ["blade", "blade", "Blade: click a clip to cut it  B"],
                  ["range", "range", "Range: drag over the timeline to mark a part, or I and O at the playhead  R"],
                  ["hand", "hand", "Hand: drag to move around  H"],
                ] as [Tool, string, string][]
              ).map(([t, icon, title]) => (
                <button key={t} className={`st-ib${e?.tool === t ? " on" : ""}`} onClick={() => e && ((e.tool = t), setRev((r) => r + 1))} title={(([l, k]) => `${l} (hold the key to use it for a moment)  ${k}`)(title.split(/ {2}/))} aria-label={title.split(/ {2}/)[0]}>
                  <I n={icon} />
                </button>
              ))}
            </span>
            <button
              className={`st-ib tog${e?.view === "lanes" ? " on" : ""}`}
              onClick={() => e && ((e.view = e.view === "lanes" ? "main" : "lanes"), e.clampView(), e.dirty(), setRev((r) => r + 1))}
              title="Sound lanes  ⇧L"
              aria-label="Sound lanes"
              aria-pressed={e?.view === "lanes"}
            >
              <I n="lanes" />
            </button>
            {(() => {
              // the film is still being taken apart: say what is going on, so a cut of one long shot is not taken as done
              const b = breakdown(tab.film);
              if (b.state === "done" || b.state === "idle") return null;
              const what = b.state === "error" ? "Could not prepare this film" : b.state === "queued" ? "Waiting its turn" : `${STAGES[stageIndex(b)]?.[1] ?? "Working"}`;
              return (
                <span className={`stx-working${b.state === "error" ? " err" : ""}`} title={b.state === "error" ? b.error : "The film is still being prepared: the timeline fills in as it goes"}>
                  {b.state === "error" ? null : <i />}
                  {what}
                  {b.overall != null && b.state === "running" ? <span className="mono">{Math.round(b.overall * 100)}%</span> : null}
                </span>
              );
            })()}
            <span className="st-sep" />
            <button className={`st-ib tog${e?.snap ? " on" : ""}`} onClick={() => e && ((e.snap = !e.snap), setRev((r) => r + 1))} title="Snap to cuts, hits and edges  N" aria-label="Snapping">
              <I n="magnet" />
            </button>
            <button
              className={`st-ib tog${e?.link ? " on" : ""}`}
              onClick={() => e && ((e.link = !e.link), setRev((r) => r + 1), toast(e.link ? "A shot's own sound moves with it" : "Free hand: every clip moves on its own"))}
              title="A shot's own sound moves with it (off: free hand)  U"
              aria-label="Linked sound"
            >
              <I n={e?.link === false ? "unlink" : "link"} />
            </button>
            <button className="st-ib" onClick={() => e?.splitAtHead()} title="Split at the playhead  S" aria-label="Split at the playhead">
              <I n="split" />
            </button>
            {e?.undoS.length || e?.redoS.length ? <span className="st-sep" /> : null}
            {e?.undoS.length ? (
              <button className="st-ib" onClick={() => e?.undo()} title="Undo  ⌘Z" aria-label="Undo">
                <I n="undo" />
              </button>
            ) : null}
            {e?.redoS.length ? (
              <button className="st-ib" onClick={() => e?.undo(true)} title="Redo  ⇧⌘Z" aria-label="Redo">
                <I n="redo" />
              </button>
            ) : null}
          <div className="st-transport" role="group" aria-label="Playback">
              <button className={`st-ib stx-annotbtn${noting ? " on" : ""}`} onClick={() => (noting ? cancelNote() : startComment())} title={noting ? "Cancel  C" : "Annotate for AI  C"} aria-label={noting ? "Cancel the annotation" : "Annotate for AI"} aria-pressed={noting}>
                <I n="note" />
              </button>
              {/* open annotations: one click hands them all to Claude to carry out (shown only when there are some) */}
              {onAsk && !noting && (e?.edit.notes ?? []).some((n) => !n.done) ? (
                <button className="st-ib stx-runnotes" onClick={askAllNotes} title="Carry out the open annotations with Claude" aria-label="Carry out the open annotations">
                  <I n="run" />
                  <span className="mono">{(e?.edit.notes ?? []).filter((n) => !n.done).length}</span>
                </button>
              ) : null}
              {/* one control: play or pause (Home, the arrow keys and L still go to the start, step a frame and loop) */}
              <button className="st-play" ref={playBtn} onClick={() => e?.toggle()} title="Play  Space" aria-label="Play or pause">
                <span className="p">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M9.6 7.6v8.8L17 12z" fill="currentColor" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" />
                  </svg>
                </span>
                <span className="z">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="8" y="7" width="3" height="10" rx="1.2" fill="currentColor" />
                    <rect x="13" y="7" width="3" height="10" rx="1.2" fill="currentColor" />
                  </svg>
                </span>
              </button>
              <span className="mono st-tc" ref={tcEl}>
                0:00.00
              </span>
            </div>
            <span className="st-sp" />
            {e && !e.edit.clips.length ? <span className="st-hint-inline">Empty. Drag clips in from Media</span> : null}
            <button className="st-ib" onClick={() => e?.fit()} title="Fit  ⇧Z  (pinch or ⌘-scroll to zoom)" aria-label="Fit">
              <I n="fit" />
            </button>
          </div>
          <div className="st-cv" onContextMenu={timelineMenu} onDragOver={onTlDragOver} onDragLeave={() => e?.clearGhost()} onDrop={onTlDrop}>
            <canvas ref={canvas} tabIndex={0} aria-label="Timeline" />
            {!tab.edit || (!tab.edit.touched && !m?.done?.includes("shots") && !["done", "error"].includes(breakdown(tab.film).state)) ? <TimelineWait film={tab.film} view={e?.view ?? "lanes"} /> : null}
          </div>
        </div>
        {toastMsg ? (
          <div className={`st-toast${toastAct ? " act" : ""}`}>
            {toastMsg}
            {toastAct ? <button onClick={() => (toastAct.run(), setToast(""), setToastAct(null))}>{toastAct.label}</button> : null}
          </div>
        ) : null}
        {palette && e ? <Palette head={paletteHead()} cmds={commands()} onAsk={onAsk ? askClaude : undefined} onClose={() => setPalette(false)} /> : null}
        {keys ? (
          <div className="st-keys" onClick={() => setKeys(false)}>
            <div className="st-card" onClick={(ev) => ev.stopPropagation()}>
              <h3>Keys</h3>
              {KEYS.map(([k, d]) => (
                <div key={k} className="st-key">
                  <span className="mono">{k}</span>
                  <span>{d}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
