import type React from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent as RDragEvent, type PointerEvent as RPointerEvent } from "react";
import { Engine, filmNames, HW, type Tool } from "./engine";
import { onFileChange } from "../live";
import { audio, breakdown, ensureBreakdown, fastUrl, loadBuffer, onBreakdowns, peaksOf, releaseVideos, retryBreakdown, setVideoHost, soundFile, spriteOf } from "./media";
import { base, clamp, defaultEdit, end, FPS, fromDb, piecesOf, SHAPES, stemName, tc, toDb, type Breakdown, type Clip, type Edit, type Manifest, type Piece, type Shape } from "./model";
import { CODE_FX, LOOKS, MOVES, Picture, type Grade, type Transform } from "./gl";
import { exportCut, sizeOf } from "./render";
import "./studio.css";

/** A video to open; `at` (seconds in the film) opens it on that shot; `make` starts a new film from shots on the board. */
export type StudioVideo = { id: string; film: string; name: string; at?: number; /** shot number → its notes from the board (what it shows), for search */ facts?: Record<number, string>; make?: { name: string; shots: { film: string; in: number; dur: number; name: string; thumb?: string }[] } };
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
];
/** What a library entry shows of its breakdown; it re-renders only when this changes. */
const bsig = (film: string) => {
  const b = breakdown(film);
  const m = b.manifest;
  return `${b.state}|${Math.round((b.progress ?? 0) * 20)}|${b.stage ?? ""}|${m?.shots?.length ?? 0}|${m?.stems?.length ?? 0}|${m?.hits?.length ?? 0}|${b.error ?? ""}`;
};
const stageIndex = (b: Breakdown) => {
  if (b.state === "done") return STAGES.length;
  const i = STAGES.findIndex(([k]) => k === b.stage);
  return i < 0 ? 0 : i;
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
    left: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    right: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    ear: '<path d="M11 5L6 9H3v6h3l5 4z" fill="currentColor" stroke="none"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
    still: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.2"/>',
    board: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    down: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    chev: '<path d="M9 6l6 6-6 6"/>',
    keys: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h1M10.5 10h1M14.5 10h1M7 14h10"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  };
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: P[n] ?? "" }} />;
});

/** Hear a piece on its own (a stem, a hit, a clip's sound). One at a time. */
let auditioning: AudioBufferSourceNode | null = null;
let hearingKey = "";
/** Set by the open Studio, so hearing can say when a sound will not load. */
let hearNote: (s: string) => void = () => {};
async function hear(p: { film: string; src: string; stem?: string; in: number; dur: number }) {
  const key = `${p.src}|${p.stem}|${p.in}`;
  const again = auditioning && hearingKey === key;
  auditioning?.stop();
  auditioning = null;
  hearingKey = "";
  if (again) return hearNote("Stopped");
  const a = audio();
  void a.resume();
  hearingKey = key;
  const b = await loadBuffer(soundFile(p.src, p.film, p.stem));
  if (hearingKey !== key) return;
  if (!b) return hearNote("This sound would not load. Try again in a moment");
  const s = a.createBufferSource();
  s.buffer = b;
  const g = a.createGain();
  const t = a.currentTime + 0.01;
  const d = Math.min(p.dur, 12);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(1, t + 0.005);
  g.gain.setValueAtTime(1, t + Math.max(0.006, d - 0.03));
  g.gain.linearRampToValueAtTime(0, t + d);
  s.connect(g).connect(a.destination);
  s.start(t, p.in, d);
  auditioning = s;
  s.onended = () => {
    if (auditioning === s) (auditioning = null), (hearingKey = "");
  };
  hearNote(`Playing ${stemName(p.stem ?? "mix").toLowerCase()}. Click again to stop`);
}
const stopHearing = () => {
  auditioning?.stop();
  auditioning = null;
};

// ---------- a shot's thumbnail that scrubs through the shot on hover, from the sprite ----------
function Thumb({ m, a, b, src, h = 92 }: { m?: Manifest; a: number; b: number; src?: string; h?: number }) {
  const [t, setT] = useState<number | null>(null);
  const sp = m?.sprite;
  const im = spriteOf(m);
  const ar = m?.w && m?.h ? m.w / m.h : 9 / 16;
  const w = Math.round(h * ar);
  let style: React.CSSProperties = { width: w, height: h };
  if (t != null && sp && im) {
    const i = clamp(Math.round(t / sp.every), 0, sp.count - 1);
    const k = h / sp.th;
    style = {
      ...style,
      backgroundImage: `url(${fastUrl(sp.src)})`,
      backgroundSize: `${im.naturalWidth * k}px ${im.naturalHeight * k}px`,
      backgroundPosition: `${-(i % sp.cols) * sp.tw * k}px ${-Math.floor(i / sp.cols) * sp.th * k}px`,
    };
  } else if (src) style = { ...style, backgroundImage: `url(${fastUrl(src)})`, backgroundSize: "cover", backgroundPosition: "center" };
  else if (sp && im) {
    const i = clamp(Math.round((a + b) / 2 / sp.every), 0, sp.count - 1);
    const k = h / sp.th;
    style = { ...style, backgroundImage: `url(${fastUrl(sp.src)})`, backgroundSize: `${im.naturalWidth * k}px ${im.naturalHeight * k}px`, backgroundPosition: `${-(i % sp.cols) * sp.tw * k}px ${-Math.floor(i / sp.cols) * sp.th * k}px` };
  }
  return (
    <span
      className="st-thumb"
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
type MenuItem = [string, string, () => void, boolean?] | "-";
type MenuState = { x: number; y: number; items: MenuItem[] } | null;
/** Set by the open Studio: what right-clicking a piece in the library offers. */
let pieceMenu: (p: Piece, x: number, y: number) => void = () => {};

function Menu({ menu, close }: { menu: NonNullable<MenuState>; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: menu.x, y: menu.y });
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.min(menu.x, innerWidth - r.width - 8), y: Math.min(menu.y, innerHeight - r.height - 8) });
    const off = (e: Event) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), close());
    window.addEventListener("pointerdown", off, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", off, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", close);
    };
  }, [menu]); // eslint-disable-line
  return (
    <div className="st-menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu" onContextMenu={(e) => e.preventDefault()}>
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
            <span>{it[0]}</span>
            <span className="mono">{it[1]}</span>
          </button>
        ),
      )}
    </div>
  );
}

// ---------- the library: every video on the board, each with its pieces ----------
function dragProps(p: Piece, onAdd: (p: Piece) => void) {
  return {
    draggable: true,
    onDragStart: (e: RDragEvent) => {
      dragging = p;
      e.dataTransfer.effectAllowed = "copy";
      e.dataTransfer.setData(PIECE_MIME, JSON.stringify(p));
      e.dataTransfer.setData("text/plain", p.name);
      document.body.classList.add("st-dragging");
    },
    onDragEnd: () => {
      dragging = null;
      document.body.classList.remove("st-dragging");
    },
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
    title: `${p.name}: drag into a timeline, or up to the top edge for the board. Click, then Q attach, W insert, E append, D replace`,
  };
}

/** Re-renders only when its own film's breakdown, or its open/current state, changes. */
type Show = "all" | "shots" | "sound" | "words" | "frames" | "hits" | "moves" | "cuts";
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
  const { frames, stems, hits } = all;
  const shots = byFacts ? all.shots.map((p, i) => ({ ...p, n: i + 1 })).filter((p) => hasWords(v.facts?.[p.n] ?? "", q)) : all.shots.map((p, i) => ({ ...p, n: i + 1 }));
  const [allHits, setAllHits] = useState(false);
  const st = b.state === "done" ? `${shots.length} ${shots.length === 1 ? "SHOT" : "SHOTS"} · ${stems.length} ${stems.length === 1 ? "STEM" : "STEMS"}` : b.state === "error" ? "FAILED" : b.state === "idle" ? "NOT BROKEN DOWN YET" : `${(STAGES[stageIndex(b)]?.[1] ?? "Working").toUpperCase()} ${Math.round((b.progress ?? 0) * 100)}%`;
  const film: Piece = { kind: "film", film: v.film, name: v.name, in: 0, dur: m?.dur ?? 0, src: v.film };
  // a filter shows that kind of piece of every film that has been broken down, without opening each one
  const open = opened || (show !== "all" && !!m);
  const want = (k: Show) => show === "all" || show === k;
  const byStem = new Map<string, Piece[]>();
  for (const h of hits) byStem.set(h.stem ?? "mix", [...(byStem.get(h.stem ?? "mix") ?? []), h]);
  return (
    <section className={`st-film${open ? " open" : ""}${current ? " current" : ""}`}>
      <header onClick={onToggle}>
        <span {...dragProps(film, onAdd)} className="st-film-thumb" onDoubleClick={onOpen} title="Drag the whole film, double-click to open its timeline">
          <Thumb m={m} a={0} b={m?.dur ?? 1} src={m?.shots?.[0]?.thumb} h={44} />
        </span>
        <span className="st-film-name">
          <b>{v.name}</b>
          <span className="mono">{current ? "OPEN · " : ""}{st}</span>
        </span>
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
          {!current && show === "all" ? (
            <button className="st-pill ghost small" onClick={onOpen}>
              Open its timeline
            </button>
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
              Sound <span className="mono">{stems.length ? "STEMS" : m?.hasAudio === false ? "NONE" : "SPLITTING"}</span>
            </h4>
            {stems.length ? (
              stems.map((p) => {
                const share = m?.stems?.find((s) => s.id === p.stem)?.share;
                return (
                  <div key={p.stem} className="st-piece stem" {...dragProps(p, onAdd)}>
                    <button className="st-ib" onClick={() => void hear(p)} title={`Hear ${p.name}`} aria-label={`Hear ${p.name}`}>
                      <I n="ear" />
                    </button>
                    <span className="st-stem-name">
                      <b>{p.name}</b>
                      <span className="mono">{share != null ? `${Math.round(share)}% OF THE SOUND` : ""}</span>
                    </span>
                    <MiniWave film={v.film} stem={p.stem} a={0} b={m?.dur ?? 1} w={110} />
                  </div>
                );
              })
            ) : m?.hasAudio === false ? (
              <p className="st-quiet">This film has no sound.</p>
            ) : (
              <>
                <div className="st-piece stem" {...dragProps({ kind: "stem", film: v.film, name: "Film sound", in: 0, dur: m?.dur ?? 0, src: v.film, stem: "mix" }, onAdd)}>
                  <button className="st-ib" onClick={() => void hear({ film: v.film, src: v.film, stem: "mix", in: 0, dur: m?.dur ?? 10 })} aria-label="Hear the film's sound" title="Hear the film's sound">
                    <I n="ear" />
                  </button>
                  <span className="st-stem-name">
                    <b>Film sound</b>
                    <span className="mono">{b.state === "done" ? "" : "STEMS ON THE WAY"}</span>
                  </span>
                  <MiniWave film={v.film} stem="mix" a={0} b={m?.dur ?? 1} w={110} />
                </div>
              </>
            )}
          </div> : null}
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
                  Sound effects <span className="mono">{fx.length}</span>
                </h4>
                <div className="st-chips">
                  {fx.map((e, i) => {
                    const st = m?.stems?.find((x) => x.id === e.stem);
                    const p: Piece = { kind: "hit", film: v.film, name: e.name, in: Math.max(0, e.t - 0.02), dur: Math.max(0.08, e.d + 0.04), src: st?.src ?? v.film, stem: st ? e.stem : "mix" };
                    return (
                      <span key={i} className="st-chip named" {...dragProps(p, onAdd)} onClick={() => void hear(p)} title={`${e.name} at ${e.t.toFixed(2)} s: click to hear, drag onto the timeline`}>
                        <b>{e.name}</b>
                        <span className="mono">{e.t.toFixed(1)}S</span>
                      </span>
                    );
                  })}
                </div>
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
          {hits.length && want("hits") ? (
            <div className="st-group">
              <h4>
                Hits <span className="mono">{hits.length}</span>
              </h4>
              {[...byStem].map(([stem, list]) => (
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
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
const Skeleton = ({ n }: { n: number }) => (
  <div className="st-grid">
    {Array.from({ length: n }, (_, i) => (
      <span key={i} className="st-skel" />
    ))}
  </div>
);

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
    <div className="st-history">
      <h4>Changes</h4>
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

type Cmd = { label: string; key?: string; run: () => void };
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
              <span>{c.label}</span>
              {c.key ? <span className="mono">{c.key}</span> : c.ask ? <span className="mono">↵ SENDS IT</span> : null}
            </button>
          ))}
          {!list.length ? <p className="st-hint">Type to find a command, or say what to change: &quot;use the drums from UNVRS under shots 3 to 7&quot;.</p> : null}
        </div>
      </div>
    </div>
  );
}

/** A slider that changes the clip live while dragged and leaves one undo step. */
function Slide({ eng, label, value, set, min = -1, max = 1, step = 0.01, done, fmt }: { eng: Engine; label: string; value: number; set: (v: number) => void; min?: number; max?: number; step?: number; done: string; fmt?: (v: number) => string }) {
  return (
    <label className="st-slide">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => eng.live(() => set(+e.target.value))}
        onPointerUp={() => eng.settle(done)}
        onKeyUp={() => eng.settle(done)}
        onDoubleClick={() => (eng.live(() => set(min < 0 ? 0 : min)), eng.settle(`Reset ${label.toLowerCase()}`))}
        aria-label={label}
      />
      <span className="mono">{fmt ? fmt(value) : value.toFixed(2)}</span>
    </label>
  );
}

/** Picture: speed, the way in, frame, colour (looks, match, by hand), effects and a code layer. */
function PicPanel({ eng, c }: { eng: Engine; c: Clip }) {
  const [code, setCode] = useState(c.fx?.code ?? "");
  const [codeErr, setCodeErr] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({ colour: true });
  useEffect(() => setCode(c.fx?.code ?? ""), [c.id, c.fx?.code]);
  const g = c.grade ?? {};
  const G = (k: keyof Grade, label: string, min = -1, max = 1) => (
    <Slide eng={eng} label={label} value={(g[k] as number) ?? 0} min={min} max={max} set={(v) => (c.grade = { ...(c.grade ?? {}), [k]: v })} done={`${label} on ${c.name}`} />
  );
  const tf = c.tf ?? {};
  const T = (k: keyof Transform, label: string, min: number, max: number, step = 0.01) => (
    <Slide eng={eng} label={label} value={tf[k] ?? (k === "scale" ? 1 : 0)} min={min} max={max} step={step} set={(v) => (c.tf = { ...(c.tf ?? {}), [k]: v })} done={`Moved ${c.name}`} />
  );
  const main = eng.isMain(c);
  const others = eng.edit.clips.filter((x) => x.kind === "video" && x.id !== c.id && x.track === c.track).sort((a, b) => a.start - b.start);
  const sec = (k: string, title: string, body: React.ReactNode) => (
    <div className={`st-sec${open[k] ? " open" : ""}`}>
      <button className="st-sechead" onClick={() => setOpen((o) => ({ ...o, [k]: !o[k] }))}>
        <span>{title}</span>
        <span className="mono">{open[k] ? "−" : "+"}</span>
      </button>
      {open[k] ? <div className="st-secbody">{body}</div> : null}
    </div>
  );
  return (
    <>
      {c.kind === "text" ? (
        <>
          <h4>Words</h4>
          <textarea
            className="st-textin"
            value={c.text?.value ?? c.name}
            onChange={(e) => eng.live(() => ((c.text = { ...(c.text ?? { value: "" }), value: e.target.value }), (c.name = e.target.value.split("\n")[0] || "Text")))}
            onBlur={() => eng.settle("Changed the words")}
            rows={2}
          />
          <div className="st-seg st-textlook">
            {(
              [
                ["Headline", { mono: false, weight: 600, size: 8 }],
                ["Small", { mono: false, weight: 400, size: 4 }],
                ["Mono", { mono: true, weight: 400, size: 3 }],
              ] as const
            ).map(([n, look]) => (
              <button key={n} className={!!c.text?.mono === look.mono && (c.text?.size ?? 8) === look.size ? "on" : ""} onClick={() => eng.change(() => ((c.text = { ...(c.text ?? { value: c.name }), ...look }), (eng.label = `${n} text`)))}>
                {n}
              </button>
            ))}
          </div>
          <Slide eng={eng} label="Size" value={c.text?.size ?? 8} min={2} max={24} step={0.5} set={(v) => (c.text = { ...(c.text ?? { value: c.name }), size: v })} done="Text size" fmt={(v) => `${v.toFixed(1)}%`} />
          <Slide eng={eng} label="Across" value={c.text?.x ?? 0.5} min={0} max={1} set={(v) => (c.text = { ...(c.text ?? { value: c.name }), x: v })} done="Moved the text" />
          <Slide eng={eng} label="Down" value={c.text?.y ?? 0.5} min={0} max={1} set={(v) => (c.text = { ...(c.text ?? { value: c.name }), y: v })} done="Moved the text" />
          <div className="st-seg st-textlook">
            {(["#ffffff", "#111111"] as const).map((col) => (
              <button key={col} className={(c.text?.color ?? "#ffffff") === col ? "on" : ""} onClick={() => eng.change(() => ((c.text = { ...(c.text ?? { value: c.name }), color: col }), (eng.label = "Text colour")))}>
                {col === "#ffffff" ? "White" : "Black"}
              </button>
            ))}
          </div>
        </>
      ) : null}
      {c.kind === "video" ? (
        <>
          <h4>Speed</h4>
          <div className="st-seg st-speed">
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
        </>
      ) : null}
      {main && others.some((x) => Math.abs(end(x) - c.start) < 1e-3) ? (
        <>
          <h4>Way in</h4>
          <div className="st-seg st-speed">
            {(
              [
                ["Cut", null],
                ["Dissolve", "dissolve"],
                ["Dip black", "black"],
                ["Dip white", "white"],
              ] as const
            ).map(([n, k]) => (
              <button key={n} className={(c.xin?.kind ?? null) === k ? "on" : ""} onClick={() => eng.change(() => ((c.xin = k ? { kind: k, dur: c.xin?.dur ?? Math.min(0.5, c.dur / 2) } : undefined), (eng.label = `${n} into ${c.name}`)))}>
                {n}
              </button>
            ))}
          </div>
          {c.xin ? <Slide eng={eng} label="Length" value={c.xin.dur} min={0.1} max={Math.max(0.2, Math.min(2, c.dur))} set={(v) => (c.xin = { ...c.xin!, dur: v })} done="Transition length" fmt={(v) => `${v.toFixed(2)} S`} /> : null}
        </>
      ) : null}
      {sec(
        "colour",
        "Colour",
        <>
          <Scope eng={eng} />
          <div className="st-looks">
            {LOOKS.map(([n, look]) => (
              <button key={n} className="st-look" onClick={() => eng.change(() => ((c.grade = { ...look, mgain: c.grade?.mgain, moff: c.grade?.moff }), (eng.label = `${n} look on ${c.name}`)))}>
                <LookThumb c={c} look={look} />
                <span>{n}</span>
              </button>
            ))}
          </div>
          {c.kind === "video" && others.length ? (
            <label className="st-match">
              <span>Match to</span>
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
                <option value="">another shot…</option>
                {others.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              {c.grade?.mgain ? (
                <button className="st-x" onClick={() => eng.change(() => ((c.grade = { ...c.grade, mgain: undefined, moff: undefined }), (eng.label = "Took the match off")))} title="Take the match off">
                  ×
                </button>
              ) : null}
            </label>
          ) : null}
          {G("exposure", "Exposure", -3, 3)}
          {G("temp", "Warmth")}
          {G("tint", "Tint")}
          {G("contrast", "Contrast")}
          {G("saturation", "Saturation")}
          {G("lift", "Blacks", -0.3, 0.3)}
          {G("gamma", "Mids")}
          {G("gain", "Whites")}
          {G("fade", "Fade", 0, 1)}
          <button className="st-pill ghost" onClick={() => eng.change(() => ((c.grade = undefined), (eng.label = `Clean colour on ${c.name}`)))}>
            Reset colour
          </button>
          <button className="st-pill ghost" onClick={() => eng.change(() => { for (const x of eng.edit.clips) if (x.id !== c.id && x.kind !== "audio" && x.track === c.track) x.grade = c.grade && { ...c.grade, mgain: undefined, moff: undefined }; eng.label = `${c.name}'s colour on every clip`; })}>
            Use on every clip
          </button>
        </>,
      )}
      {sec(
        "fx",
        "Effects",
        <>
          {G("blur", "Blur", 0, 1)}
          {G("sharpen", "Sharpen", 0, 1)}
          {G("vignette", "Vignette", 0, 1)}
          {G("grain", "Grain", 0, 1)}
        </>,
      )}
      {sec(
        "frame",
        "Frame",
        <>
          {T("scale", "Zoom", 0.5, 3)}
          {T("x", "Across", -0.5, 0.5)}
          {T("y", "Down", -0.5, 0.5)}
          {T("rot", "Turn", -180, 180, 0.5)}
        </>,
      )}
      {sec(
        "code",
        "Code layer",
        <>
          <div className="st-seg st-speed">
            {CODE_FX.map((f) => (
              <button key={f.name} className={c.fx?.name === f.name ? "on" : ""} onClick={() => eng.change(() => ((c.fx = { ...f, params: [...(f.params ?? [0.5, 0.5, 0.5, 0.5])] as [number, number, number, number] }), (eng.label = `${f.name} on ${c.name}`)))}>
                {f.name}
              </button>
            ))}
            {c.fx ? (
              <button onClick={() => eng.change(() => ((c.fx = null), (eng.label = `Took the code layer off ${c.name}`)))}>None</button>
            ) : null}
          </div>
          <textarea
            className="st-code mono"
            spellCheck={false}
            value={code}
            placeholder="return c; // the colour. uv, t, a b cc d, at(offset)"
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
                <Slide key={n} eng={eng} label={n.toUpperCase().slice(0, 1)} value={c.fx!.params?.[i] ?? 0.5} min={0} max={1} set={(v) => { const p = [...(c.fx!.params ?? [0.5, 0.5, 0.5, 0.5])] as [number, number, number, number]; p[i] = v; c.fx = { ...c.fx!, params: p }; }} done={`${c.fx!.name} dial`} />
              ))
            : null}
          <p className="st-hint">Ask Claude in ⌘K for a new one: &quot;a code layer that makes the lights streak&quot;.</p>
        </>,
      )}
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
  const i = clamp(Math.round((c.in + (c.dur * (c.speed ?? 1)) / 2) / sp.every), 0, sp.count - 1);
  const cv = document.createElement("canvas");
  cv.width = sp.tw;
  cv.height = sp.th;
  cv.getContext("2d")!.drawImage(im, (i % sp.cols) * sp.tw, Math.floor(i / sp.cols) * sp.th, sp.tw, sp.th, 0, 0, sp.tw, sp.th);
  return { src: cv, w: sp.tw, h: sp.th };
}

function Inspector({ eng, tab, rev, onAdd }: { eng: Engine; tab: Tab; rev: number; onAdd: (p: Piece) => void }) {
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
    return (
      <div className="st-insp">
        <input className="st-name" value={c.name} onChange={(e) => set({ name: e.target.value })} aria-label="Clip name" />
        <p className="mono">
          {c.kind === "audio" ? stemName(c.stem) : c.kind === "still" ? "Still frame" : c.kind === "text" ? "Text card" : "Shot"} · FROM {from.toUpperCase()}
        </p>
        <div className="st-fields">
          <Num label="Starts at" value={c.start} set={(v) => set({ start: v })} />
          <Num label="Length" value={c.dur} set={(v) => set({ dur: Math.min(Math.max(1 / 30, v), eng.sourceDur(c) - c.in) })} />
          {c.kind !== "still" ? <Num label="From source" value={c.in} set={(v) => set({ in: Math.min(v, eng.sourceDur(c) - 1 / 30) })} /> : null}
          {c.kind === "audio" ? <Num label="Level" value={toDb(c.gain ?? 1)} set={(v) => set({ gain: fromDb(v) })} step={0.5} min={-60} unit="DB" /> : null}
        </div>
        {c.kind === "audio" ? (
          <input className="st-range" type="range" min={-40} max={12} step={0.5} value={Math.max(-40, toDb(c.gain ?? 1))} onChange={(e) => set({ gain: fromDb(+e.target.value) })} aria-label="Level" />
        ) : null}
        <h4>Fades</h4>
        <div className="st-fields">
          <Num label="In" value={c.fadeIn ?? 0} set={(v) => set({ fadeIn: Math.min(v, c.dur - (c.fadeOut ?? 0)) })} />
          <select value={c.fadeInShape ?? "smooth"} onChange={(e) => set({ fadeInShape: e.target.value as Shape, fadeIn: c.fadeIn || Math.min(0.2, c.dur / 3) })} aria-label="Fade in curve">
            {Object.entries(SHAPES).map(([k, [n]]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
          <Num label="Out" value={c.fadeOut ?? 0} set={(v) => set({ fadeOut: Math.min(v, c.dur - (c.fadeIn ?? 0)) })} />
          <select value={c.fadeOutShape ?? "smooth"} onChange={(e) => set({ fadeOutShape: e.target.value as Shape, fadeOut: c.fadeOut || Math.min(0.3, c.dur / 3) })} aria-label="Fade out curve">
            {Object.entries(SHAPES).map(([k, [n]]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <p className="st-hint">Or drag the round handles on the clip&apos;s top corners.</p>
        {c.kind !== "audio" ? <PicPanel eng={eng} c={c} /> : null}
        {c.alts && c.alts.length > 1 ? (
          <>
            <h4>Takes in this slot</h4>
            <div className="st-takes">
              {c.alts.map((a, i) => (
                <button key={i} className={`st-take${i === (c.pick ?? 0) ? " on" : ""}`} onClick={() => i !== (c.pick ?? 0) && eng.flipAlt(c.id, ((i - (c.pick ?? 0) + c.alts!.length) % c.alts!.length === 1 ? 1 : -1) as 1 | -1)}>
                  <span>{a.name}</span>
                  <span className="mono">{(filmNames.get(a.film) ?? base(a.film)).slice(0, 18).toUpperCase()} · {a.dur.toFixed(1)}S</span>
                </button>
              ))}
            </div>
            <p className="st-hint">↑ and ↓ flip through them. ⌥-drop another piece on the clip to add a take.</p>
            <button className="st-pill ghost" onClick={() => eng.keepAlt(c.id)}>
              Keep this take
            </button>
          </>
        ) : null}
        <h4>Take it with you</h4>
        <div className="st-chipsrow">
          <DragChip p={piece} m={bm} onAdd={onAdd} label={c.kind === "audio" ? "This sound" : "This clip"} sub={`${c.dur.toFixed(1)} S · DRAG TO THE BOARD`} />
          {c.kind === "video" && under ? (
            <DragChip p={{ kind: "frame", film: c.film, name: `${c.name} · frame`, in: c.in + eng.head - c.start, dur: 2, src: "" }} m={bm} onAdd={onAdd} label="This frame" sub={`AT ${(c.in + eng.head - c.start).toFixed(2)} S`} />
          ) : null}
        </div>
        <p className="st-hint">Drag up to the top edge for the board, or onto another film&apos;s tab. Right-click the clip for more.</p>
      </div>
    );
  }
  if (sel.length > 1)
    return (
      <div className="st-insp">
        <h3>{sel.length} clips</h3>
        <p className="mono">{tc(Math.min(...sel.map((c) => c.start)))} TO {tc(Math.max(...sel.map(end)))}</p>
        <p className="st-hint">Right-click for split, duplicate and delete.</p>
      </div>
    );
  const m = b.manifest;
  const si = stageIndex(b);
  // what this cut is: its length, shots and the films they come from
  const pics = eng.edit.clips.filter((c) => c.track === eng.main);
  const films = [...new Set(eng.edit.clips.filter((c) => c.kind !== "text").map((c) => c.film))];
  const mixed = films.length > 1;
  return (
    <div className="st-insp">
      <h3>{tab.name}</h3>
      <p className="mono">
        {tc(eng.length)} · {pics.length} {pics.length === 1 ? "SHOT" : "SHOTS"}
        {mixed ? ` · FROM ${films.length} FILMS` : m ? ` · ${m.w ?? "?"}×${m.h ?? "?"}` : ""}
      </p>
      {!pics.length ? <p className="st-hint">Empty. Drag shots in from the left, or click one and press E to add it at the end.</p> : null}
      <p className="st-hint">T adds words, ⌘K asks Claude to edit, ? lists every key.</p>
      {b.state === "done" ? null : (
      <ol className="st-stages">
        {STAGES.map(([k, label], i) => (
          <li key={k} className={i < si ? "done" : i === si && b.state !== "done" ? "now" : ""}>
            <span>{label}</span>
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
      {m?.stems?.length && !mixed ? (
        <>
          <h4>The sound, split</h4>
          {m.stems.map((s) => (
            <div key={s.id} className="st-share">
              <span>{s.name || stemName(s.id)}</span>
              <span className="st-prog thin">
                <i style={{ width: `${Math.round(s.share ?? 0)}%`, background: `var(--stem-${s.id === "vocals" ? "voice" : s.id})` }} />
              </span>
              <span className="mono">{Math.round(s.share ?? 0)}%</span>
            </div>
          ))}
        </>
      ) : null}
      {eng.range ? (
        <>
          <h4>Marked range</h4>
          <p className="mono">
            {tc(eng.range[0])} TO {tc(eng.range[1])} · {(eng.range[1] - eng.range[0]).toFixed(2)}S
          </p>
          <div className="st-chipsrow">
            <DragChip p={eng.sub(eng.range[0], eng.range[1], `${tab.name} · ${tc(eng.range[0])} to ${tc(eng.range[1])}`)} m={m} onAdd={onAdd} label="This range" sub="ONE CARD · DRAG TO THE BOARD" />
          </div>
          <button className="st-pill ghost" onClick={() => eng.deleteRange()}>
            Take it out
          </button>
          <p className="st-hint">⌫ takes it out too, Esc clears it. With loop on, it plays over and over.</p>
        </>
      ) : null}
      <h4>Take it with you</h4>
      <div className="st-chipsrow">
        <DragChip p={eng.sub(0, eng.length, tab.name)} m={m} onAdd={onAdd} label="The whole cut" sub={`${eng.length.toFixed(1)} S · ONE CARD ON THE BOARD`} />
      </div>
      <History edit={eng.edit} />
      <div className="st-howto">
        <h4>How it works</h4>
        <p>Every shot, frame and sound on the left is a piece. Drag one into the timeline below, from this film or any other.</p>
        <p>To keep a piece, drag it up to the top edge: the Studio steps aside and you drop it on the board where you want it. Double-click a piece to drop it at the playhead.</p>
        <p>Ask Claude for an edit and it happens here, in this timeline, listed under Changes.</p>
        <p>Click a piece, then Q attaches it at the playhead, W inserts it, E adds it at the end, D replaces what is there.</p>
        <p className="mono">SPACE PLAY · W INSERT · I O RANGE · ⌘K COMMANDS · ? ALL KEYS</p>
      </div>
      {tab.edit?.touched ? (
        <button
          className="st-pill ghost"
          onClick={() => {
            const e = defaultEdit(tab.film, m);
            eng.change(() => Object.assign(eng.edit, e, { touched: false }));
          }}
        >
          Back to the original cut
        </button>
      ) : null}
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
  ["Q W E D", "The picked piece: attach, insert, append, replace"],
  ["I / O", "Range in and out at the playhead (⌫ takes it out)"],
  ["↑ ↓", "Flip the takes stacked in a slot"],
  ["T", "A text card at the playhead"],
  ["⌥ drop", "Stack a piece on a clip as another take"],
  ["⌘K", "Commands, and asking Claude to edit"],
  ["⇧L", "Main line or lanes view"],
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
}) {
  const [tabs, setTabs] = useState<Tab[]>(() => [{ ...open, edit: null, undo: [], redo: [], head: 0, pps: 0, t0: 0 }]);
  const [cur, setCur] = useState(open.id);
  const [, setBv] = useState(0);
  const [rev, setRev] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([open.film]));
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [scope, setScope] = useState<"board" | "open">("board");
  const [menu, setMenu] = useState<MenuState>(null);
  const [toastMsg, setToast] = useState("");
  const [toastAct, setToastAct] = useState<{ label: string; run: () => void } | null>(null);
  const [exporting, setExporting] = useState<number | null>(null);
  const stopExport = useRef<AbortController | null>(null);
  const [keys, setKeys] = useState(false);
  const [palette, setPalette] = useState(false);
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
      setTabs((ts) => ts.map((x) => (x.id === t.id ? { ...x, edit: fresh } : x)));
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
            setSaved(r.ok ? "SAVED" : "NOT SAVED");
            clearTimeout(savedT.current);
            savedT.current = window.setTimeout(() => setSaved(""), 1600);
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
          const last = next.history?.[next.history.length - 1];
          const who = last?.by === "claude" ? `Claude: ${last.label}` : last?.by === "board" ? `On the board: ${last.label.replace(/ on the board$/, "")}` : "The edit changed on disk";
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
            if (what === "time" || what === "play") {
              const en = eng.current;
              if (!en) return;
              const txt = `${tc(en.head)} / ${tc(en.length)}`;
              if (tcEl.current && tcEl.current.textContent !== txt) tcEl.current.textContent = txt;
              if (playBtn.current) playBtn.current.dataset.playing = en.playing ? "1" : "";
              // one sound at a time: the timeline playing quiets any film playing on the board
              if (what === "play" && en.playing) for (const v of document.querySelectorAll<HTMLVideoElement>(".world video")) if (!v.paused) v.pause();
              if (what === "time") return;
            }
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => setRev((r) => r + 1));
          },
          save,
          toast,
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
    for (const f of new Set(tab.edit.clips.map((c) => c.film).filter(Boolean))) ensureBreakdown(f);
    for (const c of tab.edit.clips) if (c.kind === "audio") void loadBuffer(soundFile(c.src, c.film, c.stem));
  }, [tab.id, tab.edit]); // eslint-disable-line
  // started from shots on the board: a new cut of the first one's film, the shots on its main line in board order
  const making = useRef<{ id: string; make: NonNullable<StudioVideo["make"]> } | null>(null);
  useEffect(() => {
    if (!open.make) return;
    const v = videoOf(open.id) ?? open;
    const id = `${v.id.split("~")[0]}~${Math.random().toString(36).slice(2, 7)}`;
    const edit: Edit = { ...defaultEdit(open.film, breakdown(open.film).manifest), clips: [], name: open.make.name, touched: true, history: [{ at: Date.now(), by: "you", label: "New film" }] };
    // its own name: a film from many films is not a cut of the first one
    const tv = { ...cutTab(v, id, open.make.name), name: open.make.name };
    setTabs((ts) => [...ts, { ...tv, edit, undo: [], redo: [], head: 0, pps: 0, t0: 0 }]);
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
        m.make.shots.map((s) => ({ kind: "shot", film: s.film, src: s.film, name: s.name, in: s.in, dur: Math.max(1 / FPS, s.dur), thumb: s.thumb }) as Piece),
        `Started from ${m.make.shots.length} shots on the board`,
      );
      toast(`${m.make.name}: ${m.make.shots.length} shots in board order. Drag, trim and ask Claude from here`);
    };
    // wait a moment for the films' breakdowns (their stems), at most two seconds
    const t0 = Date.now();
    const wait = () => (m.make.shots.every((s) => breakdown(s.film).manifest) || Date.now() - t0 > 2000 ? go() : setTimeout(wait, 150));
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
      if (k === " ") e.toggle();
      else if (k === "arrowleft") ev.shiftKey ? e.jump(-1) : e.step(-1);
      else if (k === "arrowright") ev.shiftKey ? e.jump(1) : e.step(1);
      else if (k === "home") e.seek(0);
      else if (k === "end") e.seek(e.length);
      else if (cmd && k === "z") e.undo(ev.shiftKey);
      else if (cmd && k === "d") e.duplicate();
      else if (cmd && k === "a") e.select(e.edit.clips.map((c) => c.id));
      else if (cmd && k === "k") setPalette(true);
      else if (cmd) used = false;
      else if (k === "s") e.splitAtHead();
      else if (TOOL_KEYS[k]) {
        // tap to switch, hold to use it for a moment
        if (!ev.repeat) hold.current = { key: k, prev: e.tool, at: Date.now() };
        e.tool = TOOL_KEYS[k];
        setRev((r) => r + 1);
      } else if ("qwed".includes(k) && k.length === 1) {
        if (!picked) toast("Click a shot or sound in the library first, then Q W E or D");
        else e.place(picked, ({ q: "attach", w: "insert", e: "append", d: "replace" } as const)[k as "q" | "w" | "e" | "d"]);
      } else if (k === "i" || k === "o") e.mark(k === "i" ? "in" : "out");
      else if (k === "t") {
        ev.preventDefault();
        e.addText();
        typeWords();
      }
      else if ((k === "arrowup" || k === "arrowdown") && e.sel.size === 1) used = e.flipAlt([...e.sel][0], k === "arrowup" ? -1 : 1);
      else if (k === "l" && ev.shiftKey) (e.view = e.view === "main" ? "lanes" : "main"), e.clampView(), e.dirty(), setRev((r) => r + 1);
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
      if (g) e.dropPiece(p, g.trackIdx, g.start);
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
    toast(copy ? `${name}: a copy to try things on` : `${name}: empty. Q W E D or drag pieces in`);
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
      items: [
        ["Add at the playhead", "DOUBLE-CLICK", () => addAtHead(p)],
        ["Put on the board", "", () => void putOnBoard(p)],
        ...(sound ? ([["Hear it", "", () => void hear(p)]] as MenuItem[]) : []),
        ...(p.kind === "film" ? ([["Open its timeline", "", () => { const v = videos.find((x) => x.film === p.film); if (v) openVideo(v); }]] as MenuItem[]) : []),
      ],
    });
  };
  const timelineMenu = (ev: React.MouseEvent) => {
    ev.preventDefault();
    const en = eng.current;
    if (!en || !canvas.current) return;
    const r = canvas.current.getBoundingClientRect();
    const c = en.clipAt(ev.clientX - r.left, ev.clientY - r.top);
    if (!c) {
      return setMenu({
        x: ev.clientX,
        y: ev.clientY,
        items: [
          ["Split everything at the playhead", "S", () => en.splitAtHead()],
          ["New sound track", "", () => en.change(() => en.addTrack("audio"))],
          ["New picture track", "", () => en.change(() => en.addTrack("video", 0))],
          "-",
          ["Fit the timeline", "⇧Z", () => en.fit()],
          [en.snap ? "Snapping off" : "Snapping on", "N", () => ((en.snap = !en.snap), setRev((v) => v + 1))],
          ...(en.edit.touched ? (["-", ["Back to the original cut", "", () => en.change(() => Object.assign(en.edit, defaultEdit(tab.film, breakdown(tab.film).manifest), { touched: false, history: en.edit.history }))]] as MenuItem[]) : []),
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
      items: [
        ...(c.kind === "audio" ? ([["Hear it", "", () => void hear(c)]] as MenuItem[]) : []),
        ["Split at the playhead", "S", () => en.splitAtHead(), under],
        [many ? `Duplicate ${en.sel.size} clips` : "Duplicate", "⌘D", () => en.duplicate()],
        ...(c.kind === "audio" ? ([[muted ? "Unmute" : "Mute", "", () => ((en.label = `${muted ? "Unmuted" : "Muted"} ${c.name}`), en.change(() => (c.gain = muted ? 1 : 0)))]] as MenuItem[]) : []),
        "-",
        ["Put on the board", "", () => void putOnBoard(piece)],
        ...(c.kind === "video" ? ([["Put this frame on the board", "", () => void stillToBoard(c.film, c.in + en.head - c.start), under]] as MenuItem[]) : []),
        ...(c.kind === "video" && !c.alpha && !many ? ([["Cut out the subject", "", () => void cutOut(c)]] as MenuItem[]) : []),
        ...((c.kind === "video" || c.kind === "still") && !many && onMoreLike ? ([["More like this, on Cosmos", "", () => onMoreLike(c.film, c.in + 0.05)]] as MenuItem[]) : []),
        ["Show in the library", "", () => {
          setLib(true);
          setShow("all");
          setExpanded((x) => new Set([...x, c.film]));
        }],
        "-",
        [many ? `Delete ${en.sel.size} clips` : "Delete", "⌫", () => en.remove()],
      ],
    });
  };
  const exportFilm = async () => {
    const e = eng.current;
    if (!e) return;
    e.pause();
    setBusy("Exporting the film");
    setExporting(0);
    const ab = (stopExport.current = new AbortController());
    try {
      const j = await exportCut(board, `${tab.name} edit`, { ...e.edit, length: e.length, main: e.main }, (f) => (setExporting(f), setBusy(`Exporting the film · ${Math.round(f * 100)}%`)), ab.signal);
      onBoard({ kind: "clip", film: j.src, name: `${tab.name} edit`, in: 0, dur: e.length, src: j.src });
      toast("Exported, and on the board", { label: "Show in Finder", run: () => void fetch(`/api/reveal?path=${encodeURIComponent(j.src)}`, { method: "POST" }) });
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
      { label: "Captions from the words", run: () => e.captions(linesOfCut()) },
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
      { label: e.view === "main" ? "Show sound in lanes" : "Show the main line", key: "⇧L", run: () => ((e.view = e.view === "main" ? "lanes" : "main"), e.clampView(), e.dirty(), re()) },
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
      { label: "All keys", key: "?", run: () => setKeys(true) },
    );
    return out;
  };

  const tabsNav = (
          <nav className="st-tabs" role="tablist">
            <span
              role="tab"
              aria-selected={away}
              className={`st-tab board${away ? " on" : ""}`}
              onClick={() => (away ? back() : goBoard())}
              onDragEnter={() => {
                clearTimeout(spring.current);
                if (dragging && !away) spring.current = window.setTimeout(() => goBoard(true), 200);
              }}
              onDragLeave={() => clearTimeout(spring.current)}
              onDragOver={(ev) => dragging && ev.preventDefault()}
              onDrop={(ev) => {
                ev.preventDefault();
                clearTimeout(spring.current);
                if (dragging) void putOnBoard(dragging);
                dragging = null;
                document.body.classList.remove("st-dragging");
              }}
              onContextMenu={(ev) => {
                ev.preventDefault();
                setMenu({ x: ev.clientX, y: ev.clientY, items: [[away ? "Back to the Studio" : "Show the board", "", () => (away ? back() : goBoard())], ["Close the Studio", "Esc", onClose]] });
              }}
              title="The board. Drag a piece here and hold: the Studio steps aside so you can drop it on the board"
            >
              <I n="board" />
              <span>Board</span>
            </span>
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
                      ["New cut of this film", "", () => newCut(t, false)],
                      ["Duplicate this cut", "", () => newCut(t, true)],
                      ...(t.id.includes("~") ? ([["Rename this cut", "", () => setRenaming(t.id)]] as MenuItem[]) : []),
                      ["Close", "", () => closeTab(t.id)],
                      ...(tabs.length > 1 ? ([["Close the others", "", () => (setTabs((ts) => ts.filter((x) => x.id === t.id)), setCur(t.id))]] as MenuItem[]) : []),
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
  // the open film first, then the other open tabs, then the rest of the board
  const rank = (v: StudioVideo) => (v.film === tab.film ? 0 : tabs.some((t) => t.film === v.film) ? 1 : 2);
  const order = useRef<string[]>([]);
  let shown = videos.filter((v) => (!q.trim() || hasWords(v.name, q) || Object.values(v.facts ?? {}).some((f) => hasWords(f, q))) && (scope === "board" || tabs.some((t) => t.film === v.film)) && (show === "all" || !!breakdown(v.film).manifest));
  if (dragging && order.current.length) {
    // never reshuffle the list under the cursor while a piece is in the air
    const at = new Map(order.current.map((id, i) => [id, i]));
    shown = shown.sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9));
  } else {
    shown = shown.sort((a, b) => rank(a) - rank(b));
    order.current = shown.map((v) => v.id);
  }
  const popStyle: React.CSSProperties =
    mode === "pop" ? { left: `calc(50% - ${pop.w / 2}px + ${pop.x}px)`, top: `calc(50% - ${pop.h / 2}px + ${pop.y}px)`, width: pop.w, height: pop.h } : {};

  return (
    <div
      className={`studio-layer ${mode}${away ? " away" : ""}`}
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
      {mode === "full" && !away ? <div className="studio-scrim" onClick={onClose} /> : null}
      {!away ? (
        // drag a piece up to the top edge: the Studio steps aside and the board is right there to drop on
        <div
          className="st-up"
          onDragEnter={() => dragging && goBoard(true)}
          onDragOver={(ev) => dragging && ev.preventDefault()}
        >
          <span>Up here for the board</span>
        </div>
      ) : null}
      {menu ? <Menu menu={menu} close={() => setMenu(null)} /> : null}
      <div
        className={`studio ${mode}${lib ? "" : " no-lib"}${insp ? "" : " no-insp"}`}
        aria-hidden={away}
        style={{ ...popStyle, "--lib": `${lib ? sizes.lib : 0}px`, "--insp": `${insp ? sizes.insp : 0}px`, "--tl": `${Math.round(sizes.tl * 100)}%` } as React.CSSProperties}
        role="dialog"
        aria-label={`Studio: ${tab.name}`}
      >
        <header
          className="st-bar"
          onPointerDown={(ev) => {
            if (mode !== "pop" || (ev.target as Element).closest("button, input, .st-tab")) return;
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
          <button className="st-ib" onClick={onClose} title="Close  Esc" aria-label="Close the Studio">
            <I n="close" />
          </button>
          <span className="st-title">Studio</span>
          {tabsNav}
          <span className="st-sp" />
          <span className="mono st-status">{busy ? `${busy}…` : saved}</span>
          <button className="st-ib st-shortcuts" onClick={() => setKeys(true)} title="Keyboard shortcuts  ?" aria-label="Keyboard shortcuts">
            <I n="keys" />
          </button>
          {themeToggle}
          <button className="st-ib" onClick={() => setLib((v) => !v)} title="Library" aria-label="Show or hide the library">
            <I n="left" />
          </button>
          <button className="st-ib" onClick={() => setInsp((v) => !v)} title="Inspector" aria-label="Show or hide the inspector">
            <I n="right" />
          </button>
          <button className="st-ib st-modebtn" onClick={() => onMode(mode === "full" ? "pop" : "full")} title={mode === "full" ? "As a window over the board" : "Full size"} aria-label="Switch window size">
            <I n={mode === "full" ? "pop" : "full"} />
          </button>
          {exporting != null ? (
            <button className="st-pill" onClick={() => stopExport.current?.abort()} title="Stop the export">
              Stop · {Math.round(exporting * 100)}%
            </button>
          ) : (
            <button className="st-pill" onClick={() => void exportFilm()} disabled={!!busy}>
              <I n="down" /> Export
            </button>
          )}
        </header>

        <aside className="st-lib">
          <div className="st-lib-head">
            <input className="st-search" placeholder="Search videos" value={q} onChange={(ev) => setQ(ev.target.value)} aria-label="Search videos" />
            <div className="st-seg" role="radiogroup" aria-label="Show">
              {(
                [
                  ["all", "All"],
                  ["shots", "Shots"],
                  ["sound", "Sound"],
                  ["words", "Words"],
                  ["hits", "Hits"],
                  ["moves", "Moves"],
                  ["frames", "Frames"],
                  ["cuts", "Cuts"],
                ] as [Show, string][]
              ).map(([k, n]) => (
                <button key={k} role="radio" aria-checked={show === k} className={show === k ? "on" : ""} onClick={() => setShow(k)}>
                  {n}
                </button>
              ))}
            </div>
            <div className="st-scope">
              <button className={scope === "board" ? "on" : ""} onClick={() => setScope("board")}>
                {videos.length} on the board
              </button>
              <button className={scope === "open" ? "on" : ""} onClick={() => setScope("open")}>
                {tabs.length} open
              </button>
            </div>
          </div>
          <div className="st-lib-list">
            {show === "cuts" ? (
              <div className="st-cuts">
                {shown.map((v) => {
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
            {show === "moves" ? (
              <div className="st-group st-movekit">
                <h4>
                  Moves <span className="mono">DROP ON A CLIP</span>
                </h4>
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
              </div>
            ) : null}
            {show !== "cuts" && q.trim() && !shown.length ? <p className="st-hint">Nothing for “{q.trim()}”. Search finds film names and what a shot shows (its notes on the board).</p> : null}
            {show !== "cuts" && shown.map((v) => (
              <FilmEntry
                key={v.id}
                v={v}
                current={v.film === tab.film}
                open={expanded.has(v.film)}
                show={show}
                q={q}
                sig={bsig(v.film)}
                onToggle={() => setExpanded((s) => (s.has(v.film) ? new Set([...s].filter((x) => x !== v.film)) : new Set([...s, v.film])))}
                onAdd={addAtHead}
                onOpen={() => openVideo(v)}
              />
            ))}
          </div>
        </aside>
        <div className="st-div v lib" onPointerDown={drag("lib")} onDoubleClick={() => setSizes((s: typeof sizes) => ({ ...s, lib: 300 }))} role="separator" aria-label="Resize the library" />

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
              if (vz.s <= 1) return;
              panRef.current = { x: ev.clientX, y: ev.clientY, vx: vz.x, vy: vz.y };
              (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
            }}
            onPointerMove={(ev) => {
              const p = panRef.current;
              if (p) setVz((z) => ({ ...z, x: p.vx + ev.clientX - p.x, y: p.vy + ev.clientY - p.y }));
            }}
            onPointerUp={() => (panRef.current = null)}
            onDoubleClick={() => setVz({ s: 1, x: 0, y: 0 })}
          >
            <div className="st-stage" ref={stage} style={{ width: sw, height: sh, transform: `translate(${vz.x}px, ${vz.y}px) scale(${vz.s})` }}>
              <div className="st-vhost" ref={vhost} />
              <img className="st-still" ref={still} alt="" />
              <canvas className="st-pic" ref={pic} />
              {breakdown(tab.film).state !== "done" && !m?.proxy ? <div className="st-wait mono">PREPARING A LIGHT COPY</div> : null}
            </div>
            {vz.s > 1.01 ? <span className="st-zl mono">{vz.s.toFixed(1)}×</span> : null}
          </div>
          <div className="st-transport">
            <button className="st-ib" onClick={() => e?.seek(0)} title="To the start  Home" aria-label="To the start">
              <I n="start" />
            </button>
            <button className="st-ib" onClick={() => e?.step(-1)} title="Back a frame  ←" aria-label="Back a frame">
              <I n="prev" />
            </button>
            <button className="st-play" ref={playBtn} onClick={() => e?.toggle()} title="Play  Space" aria-label="Play or pause">
              <span className="p">
                <I n="play" />
              </span>
              <span className="z">
                <I n="pause" />
              </span>
            </button>
            <button className="st-ib" onClick={() => e?.step(1)} title="Forward a frame  →" aria-label="Forward a frame">
              <I n="next" />
            </button>
            <button className={`st-ib tog${e?.loop ? " on" : ""}`} onClick={() => e && ((e.loop = !e.loop), setRev((r) => r + 1))} title="Loop  L" aria-label="Loop">
              <I n="loop" />
            </button>
            <span className="mono st-tc" ref={tcEl}>
              0:00.00
            </span>
          </div>
        </div>
        <div className="st-div v insp" onPointerDown={drag("insp")} onDoubleClick={() => setSizes((s: typeof sizes) => ({ ...s, insp: 290 }))} role="separator" aria-label="Resize the inspector" />
        <aside className="st-side">{e && tab.edit ? <Inspector eng={e} tab={tab} rev={rev} onAdd={addAtHead} /> : null}</aside>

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
            <span className="st-seg st-viewsw" role="group" aria-label="Timeline view">
              {(
                [
                  ["main", "Main line", "Pictures on the main line, their sound folded in thin bands  ⇧L"],
                  ["lanes", "Lanes", "Every sound lane at full height, with mute and solo  ⇧L"],
                ] as const
              ).map(([v, label, title]) => (
                <button key={v} className={e?.view === v ? "on" : ""} onClick={() => e && ((e.view = v), e.clampView(), e.dirty(), setRev((r) => r + 1))} title={title}>
                  {label}
                </button>
              ))}
            </span>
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
            <span className="st-sep" />
            <button className="st-ib" onClick={() => e?.undo()} disabled={!e?.undoS.length} title="Undo  ⌘Z" aria-label="Undo">
              <I n="undo" />
            </button>
            <button className="st-ib" onClick={() => e?.undo(true)} disabled={!e?.redoS.length} title="Redo  ⇧⌘Z" aria-label="Redo">
              <I n="redo" />
            </button>
            <span className="st-sp" />
            <span className="st-hint-inline">{e?.edit.touched ? "Drag shots or sounds from the left into these tracks." : "This is the original cut. Drag shots or sounds from the left to change it."}</span>
            <button className="st-ib" onClick={() => e && e.change(() => e.addTrack("audio"))} title="New sound track" aria-label="New sound track">
              <I n="plus" />
            </button>
            <button className="st-ib" onClick={() => e?.zoomAt(1 / 1.5)} title="Zoom out  −" aria-label="Zoom out">
              <I n="zout" />
            </button>
            <button className="st-ib" onClick={() => e?.fit()} title="Fit  ⇧Z" aria-label="Fit">
              <I n="fit" />
            </button>
            <button className="st-ib" onClick={() => e?.zoomAt(1.5)} title="Zoom in  +" aria-label="Zoom in">
              <I n="zin" />
            </button>
          </div>
          <div className="st-cv" onContextMenu={timelineMenu} onDragOver={onTlDragOver} onDragLeave={() => e?.clearGhost()} onDrop={onTlDrop}>
            <canvas ref={canvas} tabIndex={0} aria-label="Timeline" />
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
