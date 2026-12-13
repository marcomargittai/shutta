import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent } from "react";
import { flushSync } from "react-dom";
import { small, src as fileSrc } from "../Item";
import { Icon } from "../icons";
import type { Comment, KeepRange, Node } from "../types";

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
import "./review.css";

/**
 * Review: the step before the timeline. Every clip on a page in one big grid; open one, watch it, and decide:
 * keep (K) or skip (X), the good part (I and O), a comment at this moment (C). The board already has the words for it:
 * keep is `liked`, skip is `skipped`, comments are `comments` (with `t`, the moment), the good parts are `keep`.
 * Then one next step: a film from the kept clips, in the Studio.
 */

export type ReviewPart = { n: Node; in: number; dur: number };
type Filter = "all" | "todo" | "kept" | "skipped";
type Footage = { running: boolean; total: number; done: number; failed: { file: string; error: string }[]; current: { name: string; progress: number } | null; eta: number | null };

const state = (n: Node): Exclude<Filter, "all"> => (n.liked ? "kept" : n.skipped ? "skipped" : "todo");
const clock = (s: number) => {
  const t = Math.max(0, s);
  return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
};
const short = (s: number) => {
  const t = Math.round(Math.max(0, s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};
const nameOf = (n: Node) => n.caption?.split("\n")[0] || n.name || n.src?.split("/").pop()?.replace(/\.[^.]+$/, "") || "Clip";
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable);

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

export function Review({
  board,
  page,
  title,
  clips,
  onPatch,
  onStartFilm,
  onClose,
}: {
  board: string;
  /** The page under review: new footage lands here. */
  page: string;
  title: string;
  /** The page's clips, in reading order. */
  clips: Node[];
  onPatch: (id: string, patch: (n: Node) => Partial<Node>) => void;
  onStartFilm: (parts: ReviewPart[]) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(clips[0]?.id ?? null);
  const [footage, setFootage] = useState<Footage | null>(null);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  const counts = useMemo(() => {
    const c = { kept: 0, skipped: 0, todo: 0 };
    for (const n of clips) c[state(n)]++;
    return c;
  }, [clips]);
  const list = useMemo(() => (filter === "all" ? clips : clips.filter((n) => state(n) === filter)), [clips, filter]);
  // the player walks the list it was opened from; a clip that leaves the filter (just kept) stays reachable
  const [walk, setWalk] = useState<string[]>([]);
  const openAt = (id: string) => {
    setWalk(list.map((n) => n.id));
    setOpen(id);
    setFocus(id);
  };
  const byId = useMemo(() => new Map(clips.map((n) => [n.id, n])), [clips]);

  /* ----- Decisions ----- */

  const decide = useCallback(
    (n: Node, what: "keep" | "skip" | "clear" | "must") =>
      onPatch(n.id, (x) => {
        if (what === "clear") return { liked: undefined, skipped: undefined, must: undefined };
        if (what === "must") return x.must ? { must: undefined } : { must: true, liked: true, skipped: undefined };
        if (what === "keep") return x.liked ? { liked: undefined } : { liked: true, skipped: undefined };
        return x.skipped ? { skipped: undefined } : { skipped: true, liked: undefined, must: undefined };
      }),
    [onPatch],
  );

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

  const kept = clips.filter((n) => n.liked);
  const startFilm = async () => {
    if (!kept.length || starting) return;
    setStarting(true);
    const parts: ReviewPart[] = [];
    for (const n of kept) {
      const ranges = (n.keep ?? []).filter((r) => r.out > r.in).sort((a, b) => a.in - b.in);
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

  useEffect(() => {
    if (open) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      e.stopPropagation(); // the board under the review does not hear keys
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const i = Math.max(0, list.findIndex((n) => n.id === focus));
      const cols = grid.current ? getComputedStyle(grid.current).gridTemplateColumns.split(" ").length : 1;
      const go = (j: number) => {
        const n = list[Math.max(0, Math.min(list.length - 1, j))];
        if (!n) return;
        setFocus(n.id);
        document.querySelector(`[data-rv="${CSS.escape(n.id)}"]`)?.scrollIntoView({ block: "nearest" });
      };
      const n = list[i];
      const k = e.key.toLowerCase();
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(i + 1);
      else if (e.key === "ArrowLeft") go(i - 1);
      else if (e.key === "ArrowDown") go(i + cols);
      else if (e.key === "ArrowUp") go(i - cols);
      else if ((e.key === "Enter" || e.key === " ") && n) openAt(n.id);
      else if (k === "k" && n) decide(n, "keep");
      else if (k === "x" && n) decide(n, "skip");
      else if (k === "f" && n) decide(n, "must");
      else if (k === "u" && n) decide(n, "clear");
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

  return (
    <div className="rv" onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()} onDrop={onDrop}>
      <header className="rv-head">
        <button className="icon rv-close" title="Back to the board  Esc" onClick={onClose}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
        <div className="rv-title">
          <h1>Review</h1>
          <span>{title}</span>
        </div>
        <div className="rv-spacer" />
        <button className="icon rv-add" onClick={() => fileInput.current?.click()} title="Add footage · or drop files here">
          {Icon.plus}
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
          <button className="primary rv-start" disabled={starting} onClick={() => void startFilm()} title="Opens the Studio with the kept clips in this order. Only the good parts, where you marked them.">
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

      <nav className="rv-filters">
        {(
          [
            ["all", "All", clips.length],
            ["todo", "To go", counts.todo],
            ["kept", "Kept", counts.kept],
            ["skipped", "Skipped", counts.skipped],
          ] as [Filter, string, number][]
        ).map(([f, label, n]) => (
          <button key={f} className={`rv-filter${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>
            {label} <span>{n}</span>
          </button>
        ))}
      </nav>

      {clips.length ? (
        <div className="rv-grid" ref={grid}>
          {list.map((n) => (
            <Tile key={n.id} n={n} focused={focus === n.id} onOpen={() => openAt(n.id)} onDecide={(w) => decide(n, w)} onFocus={() => setFocus(n.id)} />
          ))}
          {!list.length ? <div className="rv-none">Nothing here.</div> : null}
        </div>
      ) : (
        <div className="rv-empty">
          <h2>No clips on this page yet</h2>
          <p>Drop footage here, or add it. Originals stay where they are.</p>
          <button className="primary" onClick={() => fileInput.current?.click()}>
            Add footage
          </button>
        </div>
      )}

      {current ? (
        <Player
          key="player"
          n={current}
          index={walk.indexOf(current.id)}
          total={walk.length}
          onStep={(d) => {
            const i = walk.indexOf(current.id) + d;
            const next = walk[i] && byId.get(walk[i]);
            if (next) {
              setOpen(next.id);
              setFocus(next.id);
            }
          }}
          onDecide={(w) => {
            decide(current, w);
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
          onPatch={(patch) => onPatch(current.id, patch)}
          onClose={() => {
            setOpen(null);
            setTimeout(() => document.querySelector(`[data-rv="${CSS.escape(current.id)}"]`)?.scrollIntoView({ block: "nearest" }), 0);
          }}
        />
      ) : null}
    </div>
  );
}

/* ---------- One clip in the grid: its frame, and on hover the clip itself, scrubbed by the pointer ---------- */

function Tile({ n, focused, onOpen, onDecide, onFocus }: { n: Node; focused: boolean; onOpen: () => void; onDecide: (w: "keep" | "skip") => void; onFocus: () => void }) {
  const [hover, setHover] = useState(false);
  const [dur, setDur] = useState(n.duration ?? lengths.get(n.src ?? "") ?? 0);
  const [at, setAt] = useState<number | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const ar = n.w && n.h ? n.w / n.h : 9 / 16;
  const s = state(n);
  const poster = n.src ? small(n.src, 480, Math.round(Math.min(1, (n.duration ?? 2) * 0.3) * 10) / 10) : "";
  const scrub = (e: RPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const v = video.current;
    const d = v && Number.isFinite(v.duration) ? v.duration : dur;
    if (!d) return;
    setAt(f * d);
    if (v && v.readyState >= 1) v.currentTime = f * d;
  };
  return (
    <div
      className={`rv-tile ${s}${focused ? " focus" : ""}`}
      data-rv={n.id}
      style={{ aspectRatio: String(ar) }}
      onPointerEnter={() => (setHover(true), onFocus())}
      onPointerLeave={() => (setHover(false), setAt(null))}
      onPointerMove={scrub}
      onClick={onOpen}
      title="Open  Enter · Keep K · Skip X · Undo U"
    >
      {poster ? <img src={poster} alt="" loading="lazy" draggable={false} /> : null}
      {hover && n.src ? (
        <video
          ref={video}
          src={fileSrc(n.src)}
          muted
          playsInline
          preload="auto"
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
      {n.keep?.length && dur ? (
        <div className="rv-tile-parts">
          {n.keep.map((r, i) => (
            <i key={i} style={{ left: `${(r.in / dur) * 100}%`, width: `${((r.out - r.in) / dur) * 100}%` }} />
          ))}
        </div>
      ) : null}
      {hover && at != null && dur ? <div className="rv-tile-head" style={{ left: `${(at / dur) * 100}%` }} /> : null}
      <div className="rv-tile-meta">
        <span className="rv-tile-name">{nameOf(n)}</span>
        <span className="rv-tile-len">{dur ? short(dur) : ""}</span>
      </div>
      {n.must ? (
        <span className="rv-badge must" title="Must have">
          {Icon.star(true)}
        </span>
      ) : null}
      {n.comments?.length ? (
        <span className="rv-tile-notes" title={n.comments.length === 1 ? "1 annotation" : `${n.comments.length} annotations`}>
          {Icon.annotation}
          {n.comments.length}
        </span>
      ) : null}
      <div className="rv-tile-acts">
        <button className={s === "skipped" ? "on" : ""} title="Skip  X" onClick={(e) => (e.stopPropagation(), onDecide("skip"))}>
          Skip
        </button>
        <button className={s === "kept" ? "on" : ""} title="Keep  K" onClick={(e) => (e.stopPropagation(), onDecide("keep"))}>
          Keep
        </button>
      </div>
    </div>
  );
}

/* ---------- The player: one clip large, the decisions on keys ---------- */

function Player({
  n,
  index,
  total,
  onStep,
  onDecide,
  onPatch,
  onClose,
}: {
  n: Node;
  index: number;
  total: number;
  onStep: (d: number) => void;
  onDecide: (w: "keep" | "skip" | "clear" | "must") => void;
  onPatch: (patch: (n: Node) => Partial<Node>) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(n.duration ?? 0);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(() => localStorage.getItem("review-muted") === "1");
  const [mark, setMark] = useState<number | null>(null); // the start of a good part, set with I
  const [writing, setWriting] = useState<{ t: number; text: string; kind?: Comment["kind"] } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null); // the annotation just added, lit up for a moment
  const [usesOpen, setUsesOpen] = useState(false);
  const uses = useRef<HTMLDivElement>(null);
  const s = state(n);

  // a new clip: from the start, playing
  useEffect(() => {
    setMark(null);
    setWriting(null);
    setUsesOpen(false);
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

  const seek = (to: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(to, (Number.isFinite(v.duration) ? v.duration : dur) - 0.01));
  };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  };
  const addPart = (r: KeepRange) => onPatch((x) => ({ keep: [...(x.keep ?? []), r].sort((a, b) => a.in - b.in), liked: true, skipped: undefined }));
  const markIn = () => setMark(video.current?.currentTime ?? 0);
  const markOut = () => {
    const v = video.current;
    const from = mark ?? 0;
    // the clip looped past its end since I: the good part runs to the end
    const out = v && v.currentTime < from ? (Number.isFinite(v.duration) ? v.duration : dur) : (v?.currentTime ?? 0);
    setMark(null);
    if (out - from >= 0.2) addPart({ in: Math.round(from * 100) / 100, out: Math.round(out * 100) / 100 });
  };
  const comment = () => {
    if (writing) return void note.current?.focus();
    video.current?.pause();
    // drawn and focused at once, so the first letters typed right after C land in the box
    flushSync(() => setWriting({ t: video.current?.currentTime ?? 0, text: "" }));
    note.current?.focus();
  };
  const saveNote = () => {
    if (!writing) return;
    const text = writing.text.trim();
    if (text) {
      const at = new Date().toISOString();
      onPatch((x) => ({ comments: [...(x.comments ?? []), { by: "You", text, at, t: Math.round(writing.t * 10) / 10, ...(writing.kind ? { kind: writing.kind } : {}) } as Comment] }));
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
  // the "use it as" drawer closes on a click outside
  useEffect(() => {
    if (!usesOpen) return;
    const away = (e: PointerEvent) => !uses.current?.contains(e.target as globalThis.Node) && setUsesOpen(false);
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [usesOpen]);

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
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (e.key === "Escape") usesOpen ? setUsesOpen(false) : mark != null ? setMark(null) : onClose();
      else if (e.key === "ArrowRight" && e.shiftKey) seek((video.current?.currentTime ?? 0) + 1);
      else if (e.key === "ArrowLeft" && e.shiftKey) seek((video.current?.currentTime ?? 0) - 1);
      else if (e.key === "ArrowRight" || e.key === "ArrowDown") onStep(1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") onStep(-1);
      else if (e.key === " ") toggle();
      else if (k === "k") onDecide("keep");
      else if (k === "x") onDecide("skip");
      else if (k === "f") onDecide("must");
      else if (k === "u") onDecide("clear");
      else if (k === "c") comment();
      else if (k === "i") markIn();
      else if (k === "o") markOut();
      else if (k === "m") setMuted((m) => !m);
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
    seek(((e.clientX - r.left) / r.width) * dur);
  };
  const pct = (x: number) => `${dur ? Math.min(100, (x / dur) * 100) : 0}%`;
  const notes = [...(n.comments ?? [])].sort((a, b) => (a.t ?? -1) - (b.t ?? -1));

  return (
    <div className="rv-player">
      <div className="rv-p-top">
        <button className="rv-back" onClick={onClose} title="Back to all clips  Esc">
          All clips
        </button>
        <span className="rv-p-pos">
          {index + 1} of {total}
        </span>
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
                if (!n.duration) onPatch(() => ({ duration: Math.round(d * 100) / 100 }));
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

          <div className="rv-p-group" ref={uses}>
            <div className="rv-p-label">Use it as</div>
            <div className="rv-kinds">
              {(usesOpen ? USES : USES.filter((u) => n.use?.includes(u))).map((u) => (
                <button
                  key={u}
                  className={n.use?.includes(u) ? "on" : ""}
                  onClick={() =>
                    onPatch((x) => {
                      const has = x.use?.includes(u);
                      const use = has ? (x.use ?? []).filter((v) => v !== u) : [...(x.use ?? []), u];
                      return { use: use.length ? use : undefined };
                    })
                  }
                >
                  {u}
                </button>
              ))}
              {usesOpen ? null : (
                <button className="rv-kinds-more" title="Use it as…" onClick={() => setUsesOpen(true)}>
                  {Icon.plus}
                </button>
              )}
            </div>
          </div>

          {n.keep?.length || mark != null ? (
            <div className="rv-p-group">
              <div className="rv-p-label">The good part</div>
              {(n.keep ?? []).map((r, i) => (
                <div className="rv-part" key={`${r.in}-${i}`}>
                  <button className="rv-part-time" onClick={() => seek(r.in)}>
                    {clock(r.in)} to {clock(r.out)}
                  </button>
                  <button className="ghost rv-x" title="Remove part" onClick={() => onPatch((x) => ({ keep: (x.keep ?? []).filter((_, j) => j !== i) }))}>
                    {Icon.close}
                  </button>
                </div>
              ))}
              {mark != null ? <p className="rv-p-hint">From {clock(mark)} · O to end</p> : null}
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
                <span>{c.kind ? <b className={`rv-kind ${c.kind}`}>{kindLabel(c.kind)}</b> : null}{c.text}</span>
                <button className="ghost rv-x" title="Delete annotation" onClick={() => onPatch((x) => ({ comments: (x.comments ?? []).filter((k) => k.at !== c.at) }))}>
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
          <button className="rv-play" onClick={toggle} title={playing ? "Pause  Space" : "Play  Space"}>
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
          <button className="icon rv-mute" onClick={() => setMuted((m) => !m)} title="Sound  M">
            {muted ? Icon.muted : Icon.sound}
          </button>
        </div>
        <div
          className="rv-scrub"
          ref={bar}
          title="Drag to scrub · ⇧← ⇧→ one second"
          onPointerDown={(e) => {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            scrubTo(e);
          }}
          onPointerMove={(e) => e.buttons === 1 && scrubTo(e)}
        >
          <div className="rv-scrub-played" style={{ width: pct(t) }} />
          {(n.keep ?? []).map((r, i) => (
            <div key={i} className="rv-scrub-part" style={{ left: pct(r.in), width: `calc(${pct(r.out)} - ${pct(r.in)})` }} />
          ))}
          {mark != null ? <div className="rv-scrub-part open" style={{ left: pct(mark), width: `calc(${pct(Math.max(mark, t))} - ${pct(mark)})` }} /> : null}
          {notes
            .filter((c) => c.t != null)
            .map((c, i) => (
              <div key={i} className={`rv-scrub-note${c.at === fresh ? " fresh" : ""}`} style={{ left: pct(c.t!) }} title={c.text} />
            ))}
          <div className="rv-scrub-head" style={{ left: pct(t) }} />
        </div>

        <div className="rv-p-acts">
          <button className={`rv-act skip${s === "skipped" ? " on" : ""}`} onClick={() => onDecide("skip")} title="Skip  X · again or U to undo">
            Skip
          </button>
          <button className={`rv-act keep${s === "kept" ? " on" : ""}`} onClick={() => onDecide("keep")} title="Keep  K · again or U to undo">
            Keep
          </button>
          <span className="rv-act-gap" />
          <button className={`rv-act icon${n.must ? " on" : ""}`} onClick={() => onDecide("must")} title="Must have  F">
            {Icon.star(!!n.must)}
          </button>
          <button className={`rv-act icon${mark != null ? " on" : ""}`} onClick={() => (mark == null ? markIn() : markOut())} title="Mark the good part  I then O">
            {partGlyph}
          </button>
          <button className={`rv-act icon${writing ? " on" : ""}`} onClick={comment} title="Annotate  C">
            {Icon.annotation}
          </button>
        </div>
      </div>
    </div>
  );
}
