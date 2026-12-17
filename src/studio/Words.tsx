/**
 * Words and captions in the left panel.
 *  - Script > This cut: the cut's own words in the order they play. Select words, ⌫ cuts those moments out (picture and
 *    every sound, the rest closes up). Words that were in the film but are not in the cut show struck through (undo
 *    brings them back). "Remove ums and pauses" previews first. "Lyrics" captions a song's sung words.
 *  - Captions > Caption files: manual captions (timed lines, editable), import and export of .srt .vtt .ass .lrc.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Engine } from "./engine";
import { breakdown, onBreakdowns } from "./media";
import { end, FPS, qf, reattach, speedOf, uid, type Clip } from "./model";
import { CAPTION_FORMATS, formatOf, parseCaptions, writeCaptions, type CaptionFormat, type Cue } from "./captionfiles";
import "./words.css";

type Toast = (t: string) => void;
type Said = { t: number; d: number; text: string };

const FILLERS = new Set(["um", "umm", "uh", "uhh", "uhm", "er", "erm", "eh", "ehm", "hmm", "hm", "mm", "mmm", "mhm", "ah", "ahh"]);
const PAUSE = 0.7; // a silence between two words longer than this is a pause
const KEEP = 0.35; // of a pause, this much stays
const norm = (s: string) => s.toLowerCase().replace(/[^a-z']/g, "");
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

/** One word of the cut on the timeline (a, b in cut seconds), or a ghost: said in the film, not in the cut. */
export type Wd = { id: string; text: string; a: number; b: number; clip: string; film: string; ghost?: boolean; br?: boolean };

/** The words of the cut's main line in playing order, with the film's skipped words between them as ghosts. */
export function wordsOfCut(e: Engine): Wd[] {
  const main = e.main;
  const cs = e.edit.clips.filter((c) => c.track === main && c.kind === "video" && !!c.film && !c.alpha).sort((x, y) => x.start - y.start);
  const out: Wd[] = [];
  const gone = new Set<string>(); // clips that come right after a cut-out stretch
  cs.forEach((c, ci) => {
    const said = (breakdown(c.film).manifest?.words ?? []) as Said[];
    const sp = speedOf(c);
    const lo = c.in,
      hi = c.in + c.dur * sp;
    let first = true;
    said.forEach((w, i) => {
      const mid = w.t + w.d / 2;
      if (mid < lo - 1e-6 || mid >= hi - 1e-6) return;
      const a = c.start + (w.t - c.in) / sp;
      const b = Math.min(end(c), a + Math.max(0.05, w.d) / sp);
      const prev = out[out.length - 1];
      out.push({ id: `${c.id}:${i}`, text: w.text, a: Math.max(c.start, a), b, clip: c.id, film: c.film, br: first || (!!prev && (a - prev.b > 2 || (/[.?!]$/.test(prev.text) && a - prev.b > 0.4))) });
      first = false;
    });
    // between this clip and the next of the same film: what the film says in the part that was cut out
    const nx = cs[ci + 1];
    if (nx && nx.film === c.film && nx.in > hi + 0.05 && nx.in - hi < 180) {
      let any = false;
      said.forEach((w, i) => {
        const mid = w.t + w.d / 2;
        if (mid >= hi && mid < nx.in) (out.push({ id: `${c.id}:g${i}`, text: w.text, a: end(c), b: end(c), clip: c.id, film: c.film, ghost: true }), (any = true));
      });
      if (any) gone.add(nx.id);
    }
  });
  // a clip that follows a cut does not start a paragraph by itself: the cut shows in the flow
  let prevClip = "";
  for (const w of out) {
    if (!w.ghost && w.clip !== prevClip && w.br) {
      const next = cs.find((c) => c.id === w.clip);
      const before = cs[cs.findIndex((c) => c.id === w.clip) - 1];
      // contiguous with the clip before (a split, or a cut that shows as ghosts): the paragraph goes on
      if (next && before && before.film === next.film && (gone.has(next.id) || Math.abs(before.in + before.dur * speedOf(before) - next.in) < 0.05) && out.indexOf(w) > 0) {
        const prev = out[out.indexOf(w) - 1];
        if (!/[.?!]$/.test(prev.text)) w.br = false;
      }
    }
    if (!w.ghost) prevClip = w.clip;
  }
  return out;
}

type Range = [number, number];
/** Ranges of the cut (cut seconds) to take out for the words at these positions of the list (no ghosts), padded into the silence around. */
function rangesOf(list: Wd[], idx: number[], e: Engine): Range[] {
  const pos = [...new Set(idx)].sort((a, b) => a - b);
  const clipOf = (id: string) => e.edit.clips.find((c) => c.id === id);
  const out: Range[] = [];
  let run: number[] = [];
  const flush = () => {
    if (!run.length) return;
    const f = list[run[0]],
      l = list[run[run.length - 1]];
    const before = list[run[0] - 1],
      after = list[run[run.length - 1] + 1];
    const cf = clipOf(f.clip),
      cl = clipOf(l.clip);
    const padA = before && before.clip === f.clip ? Math.min(0.12, Math.max(0, (f.a - before.b) / 2)) : cf ? Math.min(0.12, Math.max(0, f.a - cf.start)) : 0;
    const padB = after && after.clip === l.clip ? Math.min(0.12, Math.max(0, (after.a - l.b) / 2)) : cl ? Math.min(0.12, Math.max(0, end(cl) - l.b)) : 0;
    const a = qf(f.a - padA),
      b = qf(l.b + padB);
    if (b > a + 1 / FPS - 1e-6) out.push([a, b]);
    run = [];
  };
  for (const p of pos) {
    const prev = run[run.length - 1];
    if (prev != null && !(p === prev + 1 && list[p].a - list[prev].b < 0.4)) flush();
    run.push(p);
  }
  flush();
  return mergeRanges(out);
}
function mergeRanges(rs: Range[]) {
  const s = [...rs].sort((x, y) => x[0] - y[0]);
  const out: Range[] = [];
  for (const r of s) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 0.02) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** Take these stretches of the cut out of every lane (picture, sound, layers); everything after closes up. One undoable step. */
export function cutRanges(e: Engine, ranges: Range[], label?: string) {
  const rs = mergeRanges(ranges).filter((r) => r[1] > r[0]);
  if (!rs.length) return 0;
  const total = rs.reduce((s, r) => s + r[1] - r[0], 0);
  e.label = label ?? `Cut ${total.toFixed(1)} s`;
  e.change(() => {
    const ed = e.edit;
    for (const [a, b] of [...rs].reverse()) {
      for (const t of [b, a]) for (const c of [...ed.clips]) if (c.start < t - 1e-3 && end(c) > t + 1e-3) e.split(c, t);
      const gone = new Set(ed.clips.filter((c) => c.start >= a - 1e-3 && end(c) <= b + 1e-3).map((c) => c.id));
      const orphans = ed.clips.filter((c) => !gone.has(c.id) && c.attach && gone.has(c.attach)).map((c) => c.id);
      ed.clips = ed.clips.filter((c) => !gone.has(c.id));
      for (const c of ed.clips) if (c.start >= b - 1e-3) c.start = Math.max(0, c.start - (b - a));
      for (const n of ed.notes ?? []) if (n.t >= b) n.t = Math.max(0, n.t - (b - a));
      reattach(ed, orphans);
    }
  });
  return total;
}

/** Ums and pauses in the list: what would go, as ranges, the ids of the filler words, and the pauses by the word they follow. */
function plan(list: Wd[], e: Engine) {
  const fill = new Set<string>();
  const pauses = new Map<string, Range>();
  const rs: Range[] = [];
  const idx: number[] = [];
  list.forEach((w, i) => FILLERS.has(norm(w.text)) && (fill.add(w.id), idx.push(i)));
  rs.push(...rangesOf(list, idx, e));
  list.forEach((w, i) => {
    const n = list[i + 1];
    if (!n || n.clip !== w.clip) return;
    const gap = n.a - w.b;
    if (gap > PAUSE) {
      const cut = gap - KEEP;
      const r: Range = [qf(w.b + KEEP / 2), qf(w.b + KEEP / 2 + cut)];
      if (r[1] > r[0]) (pauses.set(w.id, r), rs.push(r));
    }
  });
  const merged = mergeRanges(rs);
  return { fill, pauses, ranges: merged, secs: merged.reduce((s, r) => s + r[1] - r[0], 0), ums: fill.size };
}

const Ic = ({ d, fill }: { d: string; fill?: boolean }) => (
  <svg viewBox="0 0 18 18" width="16" height="16" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);

/** The Script panel: this cut's words, and the films'. */
export function ScriptPanel({ e, rev, toast, films }: { e: Engine | null; rev: number; toast: Toast; films: React.ReactNode }) {
  const [tab, setTab] = useState<"cut" | "films">("cut");
  if (!e) return <>{films}</>;
  return (
    <div className="wd-root">
      <div className="el-seg" role="tablist" aria-label="Script">
        {(
          [
            ["cut", "This cut"],
            ["films", "Films"],
          ] as const
        ).map(([k, n]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            {n}
          </button>
        ))}
      </div>
      {tab === "cut" ? <CutWords e={e} rev={rev} toast={toast} /> : films}
    </div>
  );
}

function CutWords({ e, rev, toast }: { e: Engine; rev: number; toast: Toast }) {
  const [loaded, setLoaded] = useState(0);
  useEffect(() => onBreakdowns(() => setLoaded((n) => n + 1)), []);
  const all = useMemo(() => wordsOfCut(e), [e, rev, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => all.filter((w) => !w.ghost), [all]);
  const [anchor, setAnchor] = useState(-1);
  const [focus, setFocus] = useState(-1);
  const [now, setNow] = useState(-1);
  const [pre, setPre] = useState(false);
  const [busy, setBusy] = useState("");
  const drag = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const lo = Math.min(anchor, focus),
    hi = Math.max(anchor, focus);
  const selected = anchor < 0 ? 0 : hi - lo + 1;
  const pl = useMemo(() => (pre ? plan(list, e) : null), [pre, list, e]);

  useEffect(() => {
    const up = () => (drag.current = false);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);
  // the word being said now
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = e.head;
      const i = list.findIndex((w) => t >= w.a - 1e-3 && t < w.b + 0.05);
      setNow((n) => (n === i ? n : i));
    }, 160);
    return () => clearInterval(id);
  }, [e, list]);
  // the list changed under the selection (a cut, an undo): start over
  useEffect(() => (setAnchor(-1), setFocus(-1), setPre(false)), [rev]);

  const doCut = useCallback(() => {
    if (anchor < 0) return;
    const idx = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k);
    const rs = rangesOf(list, idx, e);
    const n = idx.length;
    const secs = cutRanges(e, rs, `Cut ${n} ${n === 1 ? "word" : "words"} (${rs.reduce((s, r) => s + r[1] - r[0], 0).toFixed(1)} s)`);
    if (secs) e.seek(Math.max(0, rs[0][0] - 0.05));
    else toast("Nothing to cut there");
  }, [anchor, lo, hi, list, e, toast]);

  const key = (ev: React.KeyboardEvent) => {
    ev.stopPropagation();
    const k = ev.key;
    if (k === "Backspace" || k === "Delete") return void (ev.preventDefault(), doCut());
    if (k === "Escape") return void (setAnchor(-1), setFocus(-1), setPre(false));
    if ((ev.metaKey || ev.ctrlKey) && k.toLowerCase() === "a") return void (ev.preventDefault(), setAnchor(0), setFocus(list.length - 1));
    if ((ev.metaKey || ev.ctrlKey) && k.toLowerCase() === "z") return void (ev.preventDefault(), e.undo(ev.shiftKey));
    if (k === "ArrowRight" || k === "ArrowLeft") {
      ev.preventDefault();
      const to = Math.max(0, Math.min(list.length - 1, (focus < 0 ? (k === "ArrowRight" ? -1 : list.length) : focus) + (k === "ArrowRight" ? 1 : -1)));
      setFocus(to);
      if (!ev.shiftKey || anchor < 0) setAnchor(to);
      if (list[to]) e.seek(list[to].a);
    }
  };
  const down = (i: number, ev: React.PointerEvent) => {
    box.current?.focus();
    if (ev.shiftKey && anchor >= 0) return void setFocus(i);
    drag.current = true;
    setAnchor(i);
    setFocus(i);
    e.seek(list[i].a);
  };
  const remove = () => {
    if (!pl) return;
    const secs = cutRanges(e, pl.ranges, `Removed ${pl.ums} ${pl.ums === 1 ? "um" : "ums"} and ${pl.pauses.size} ${pl.pauses.size === 1 ? "pause" : "pauses"}`);
    setPre(false);
    if (!secs) toast("Nothing to remove");
  };

  /** Lyrics: whisper on the music (the server keeps it), then a text card per sung line, timed to where the song plays. */
  const lyrics = async () => {
    const music = e.edit.clips.filter((c) => c.kind === "audio" && c.film && (c.stem === "music" || /music/i.test(e.edit.tracks.find((t) => t.id === c.track)?.name ?? "")));
    const film = music[0]?.film ?? e.edit.clips.find((c) => c.track === e.main && c.kind === "video" && c.film)?.film;
    if (!film) return toast("Nothing in the cut to listen to yet");
    setBusy("Listening for the lyrics");
    try {
      const r = await fetch("/api/studio/lyrics", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ film }) });
      const j = (await r.json()) as { lines?: Cue[] & { start: number; end: number; text: string }[]; error?: string };
      if (!r.ok) throw new Error(j.error || "Could not hear the lyrics");
      const cues = cuesFromFilm(e, film, (j.lines ?? []).map((l) => ({ start: l.start, end: l.end, text: l.text })), music.length ? music : undefined);
      if (!cues.length) return toast("No sung words found in this part");
      addCaptionLines(e, cues, "Lyrics");
      toast(`${cues.length} lyric lines, on a layer above`);
    } catch (err) {
      toast(String((err as Error).message ?? err));
    } finally {
      setBusy("");
    }
  };

  if (!all.length) return <p className="st-hint">{busy || "No words in this cut yet."}</p>;
  const sel = (i: number) => anchor >= 0 && i >= lo && i <= hi;
  let li = -1;
  const paras: Wd[][] = [];
  all.forEach((w) => (!w.ghost && w.br) || !paras.length ? paras.push([w]) : paras[paras.length - 1].push(w));
  return (
    <div className="wd-cut">
      <div className="wd-bar">
        {pre && pl ? (
          <>
            <span className="wd-sum">
              {pl.ums} {pl.ums === 1 ? "um" : "ums"}, {pl.pauses.size} {pl.pauses.size === 1 ? "pause" : "pauses"} · {pl.secs.toFixed(1)} s
            </span>
            <span className="st-sp" />
            <button className="el-btn ghost" onClick={() => setPre(false)}>
              Cancel
            </button>
            <button className="el-btn primary" onClick={remove} disabled={!pl.ranges.length}>
              Remove
            </button>
          </>
        ) : selected ? (
          <>
            <span className="wd-sum">
              {selected} {selected === 1 ? "word" : "words"}
            </span>
            <span className="st-sp" />
            <button className="el-btn" onClick={doCut} title="Cut these words out  ⌫">
              <Ic d="M4 5h10M7 5V3.5h4V5M5.5 5l.6 9h5.8l.6-9" /> Cut <kbd>⌫</kbd>
            </button>
          </>
        ) : (
          <>
            <button className="el-btn ghost" onClick={() => setPre(true)} title="Find the ums and the long silences, and see them before they go">
              <Ic d="M3 9h2l1.5-4 3 8L11 9h4" /> Remove ums and pauses
            </button>
            <span className="st-sp" />
            <button className="el-btn ghost" onClick={() => void lyrics()} disabled={!!busy} title="Caption a song's sung words">
              <Ic d="M7 13V4l7-1.5v8.5M7 13a2 2 0 1 1-2-2 2 2 0 0 1 2 2zM14 11a2 2 0 1 1-2-2 2 2 0 0 1 2 2z" /> {busy ? "Listening..." : "Lyrics"}
            </button>
          </>
        )}
      </div>
      <div className="wd-text" ref={box} tabIndex={0} contentEditable={false} suppressContentEditableWarning /* the Studio leaves its own keys alone in an editable */ onKeyDown={key} role="textbox" aria-readonly="true" aria-label="The words of this cut: select words and press delete to cut them out">
        {paras.map((p, pi) => (
          <p key={pi} className="wd-para">
            <button className="wd-time" onClick={() => e.seek(p.find((w) => !w.ghost)?.a ?? 0)} tabIndex={-1} title="Go there">
              {mmss(p.find((w) => !w.ghost)?.a ?? 0)}
            </button>
            <span className="wd-flow">
              {p.map((w) => {
                if (w.ghost) return <span key={w.id} className="wd cut">{w.text} </span>;
                const i = ++li;
                const gap = pl?.pauses.get(w.id);
                return (
                  <span key={w.id}>
                    <span
                      className={`wd${sel(i) ? " on" : ""}${now === i ? " now" : ""}${pl?.fill.has(w.id) ? " go" : ""}`}
                      onPointerDown={(ev) => down(i, ev)}
                      onPointerEnter={() => drag.current && setFocus(i)}
                    >
                      {w.text}
                    </span>{" "}
                    {gap ? <span className="wd-gap" title="This silence is shortened">{(gap[1] - gap[0]).toFixed(1)} s</span> : null}
                  </span>
                );
              })}
            </span>
          </p>
        ))}
      </div>
    </div>
  );
}

/** Lines said in a film (film seconds) as cues on the cut, through every clip of that film that plays them. */
export function cuesFromFilm(e: Engine, film: string, lines: Cue[], only?: Clip[]): Cue[] {
  const cs = only ?? e.edit.clips.filter((c) => c.track === e.main && c.kind === "video" && c.film === film);
  const out: Cue[] = [];
  const seen = new Set<string>();
  for (const c of cs) {
    if (c.film !== film) continue;
    const sp = speedOf(c);
    for (const l of lines) {
      const a = Math.max(l.start, c.in),
        b = Math.min(l.end, c.in + c.dur * sp);
      if (b - a < 0.15) continue;
      const cue = { start: c.start + (a - c.in) / sp, end: c.start + (b - c.in) / sp, text: l.text };
      const k = `${cue.start.toFixed(2)}|${cue.text}`;
      if (!seen.has(k)) (seen.add(k), out.push(cue));
    }
  }
  return out.sort((x, y) => x.start - y.start);
}

/** Text cards, one per cue, on a track called "Captions" (or "Lyrics"), above the picture. */
export function addCaptionLines(e: Engine, cues: Cue[], name = "Captions") {
  const cs = [...cues].filter((c) => c.text.trim()).sort((a, b) => a.start - b.start);
  if (!cs.length) return;
  e.label = name === "Captions" ? `${cs.length} captions` : `${name}: ${cs.length} lines`;
  e.change(() => {
    const ed = e.edit;
    const tr = { id: `v${Date.now().toString(36)}`, kind: "video" as const, name, mute: false, solo: false, gain: 1 };
    (ed.main ??= e.main), ed.tracks.unshift(tr);
    cs.forEach((c, i) => {
      const next = cs[i + 1];
      const dur = Math.max(1 / FPS, qf(Math.min(c.end - c.start, next ? next.start - c.start : Infinity)));
      ed.clips.push({ id: `cap${Date.now().toString(36)}${i}`, track: tr.id, kind: "text", film: "", src: "", name: c.text.slice(0, 40), in: 0, start: qf(c.start), dur, text: { value: c.text, size: 4.2, weight: 600, y: 0.82, caps: false } } as Clip);
    });
  });
}

/** The caption cards of the cut: text clips on tracks named Captions or Lyrics (or marked as caption tracks). */
function captionClips(e: Engine) {
  const ids = new Set(e.edit.tracks.filter((t) => t.kind === "video" && (t.name === "Captions" || t.name === "Lyrics")).map((t) => t.id));
  return e.edit.clips.filter((c) => c.kind === "text" && ids.has(c.track)).sort((a, b) => a.start - b.start);
}
const stampOf = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;
const parseT = (s: string) => {
  const m = s.trim().match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : NaN;
};

/** The Captions panel's "Caption files": manual captions, import, export. */
export function CaptionFiles({ e, rev, toast, board, lines }: { e: Engine; rev: number; toast: Toast; board: string; lines: () => { film: string; start: number; end: number; text: string }[] }) {
  const clips = useMemo(() => captionClips(e), [e, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const file = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);

  const add = () => {
    const at = qf(e.head);
    const nextStart = clips.find((c) => c.start > at + 0.05)?.start;
    const cur = clips.find((c) => c.start <= at + 1e-3 && end(c) > at + 1e-3);
    const start = cur ? qf(end(cur)) : at;
    const dur = Math.max(0.5, Math.min(2, nextStart != null ? nextStart - start : 2));
    e.label = "Caption added";
    e.change(() => {
      const ed = e.edit;
      let tr = ed.tracks.find((t) => t.kind === "video" && t.name === "Captions");
      if (!tr) {
        tr = { id: `v${Date.now().toString(36)}`, kind: "video", name: "Captions", mute: false, solo: false, gain: 1 };
        (ed.main ??= e.main), ed.tracks.unshift(tr);
      }
      ed.clips.push({ id: `cap${uid()}`, track: tr.id, kind: "text", film: "", src: "", name: "Caption", in: 0, start, dur, text: { value: "Caption", size: 4.2, weight: 600, y: 0.82, caps: false } } as Clip);
    });
    // the new line is picked for typing
    window.setTimeout(() => document.querySelector<HTMLElement>(".wd-cap:last-child .wd-cap-text")?.focus(), 60);
  };
  const edit = (c: Clip, fn: (c: Clip) => void, label: string) => {
    e.label = label;
    e.change(() => fn(e.edit.clips.find((x) => x.id === c.id)!));
  };
  const cues = (): Cue[] => {
    const own = captionClips(e).map((c) => ({ start: c.start, end: end(c), text: c.text?.value ?? c.name }));
    if (own.length) return own;
    // none made yet: the live or automatic captions, from the words of the cut
    const fl = lines();
    const films = [...new Set(e.edit.clips.filter((c) => c.track === e.main && c.kind === "video").map((c) => c.film))];
    return films.flatMap((f) => cuesFromFilm(e, f, fl.filter((l) => l.film === f)));
  };
  const exportAs = async (format: CaptionFormat) => {
    setMenu(false);
    const cs = cues();
    if (!cs.length) return toast("No captions to export yet");
    const name = `${board || "cut"}-${(e.edit.name ?? e.edit.film.split("/").pop() ?? "captions").toString().replace(/\.[^.]+$/, "")}`;
    const r = await fetch("/api/studio/captions-file", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ name, format, content: writeCaptions(cs, format, { title: name, size: [e.edit.size?.[0] ?? 1920, e.edit.size?.[1] ?? 1080] }) }) });
    const j = (await r.json().catch(() => ({}))) as { path?: string; error?: string };
    if (!r.ok || !j.path) return toast(j.error || "Could not save the captions");
    toast(`${cs.length} captions saved: ${j.path}`);
    void fetch(`/api/reveal?path=${encodeURIComponent(j.path)}`, { method: "POST", headers: { "x-film-board": "1" } });
  };
  const load = async (f: File | undefined) => {
    if (!f) return;
    try {
      const text = await f.text();
      const fmt = formatOf(f.name, text);
      if (!fmt) return toast("That is not a caption file (.srt .vtt .ass .lrc)");
      const cs = parseCaptions(text, fmt);
      if (!cs.length) return toast("No captions found in that file");
      addCaptionLines(e, cs, "Captions");
      e.label = `${cs.length} captions from ${f.name}`;
      toast(`${cs.length} captions from ${f.name}`);
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  };

  return (
    <>
      <div className="el-label">Caption files</div>
      <div className="wd-files">
        <button className="el-btn" onClick={add} title="A caption at the playhead">
          <Ic d="M9 3.5v11M3.5 9h11" /> Add
        </button>
        <button className="el-btn" onClick={() => file.current?.click()} title="Bring in .srt, .vtt, .ass or .lrc">
          <Ic d="M9 12V3.5M5.5 7L9 3.5 12.5 7M3.5 14.5h11" /> Import
        </button>
        <span className="wd-menu-wrap">
          <button className="el-btn" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} title="Save the captions as a file">
            <Ic d="M9 3.5V12M5.5 8.5L9 12l3.5-3.5M3.5 14.5h11" /> Export
          </button>
          {menu ? (
            <div className="wd-menu" role="menu">
              {CAPTION_FORMATS.map((f) => (
                <button key={f} role="menuitem" onClick={() => void exportAs(f)}>
                  .{f}
                </button>
              ))}
            </div>
          ) : null}
        </span>
        <input ref={file} type="file" accept=".srt,.vtt,.ass,.ssa,.lrc,text/plain" hidden onChange={(ev) => (void load(ev.target.files?.[0]), (ev.target.value = ""))} />
      </div>
      {clips.length ? (
        <div className="wd-caps">
          {clips.map((c) => (
            <div key={c.id} className="wd-cap">
              <span className="wd-cap-t">
                <input
                  defaultValue={stampOf(c.start)}
                  key={`s${c.id}${c.start}`}
                  aria-label="Starts"
                  onKeyDown={(ev) => ev.stopPropagation()}
                  onBlur={(ev) => {
                    const t = parseT(ev.currentTarget.value);
                    if (Number.isFinite(t) && Math.abs(t - c.start) > 1e-3) edit(c, (x) => ((x.start = qf(t))), "Caption moved");
                    else ev.currentTarget.value = stampOf(c.start);
                  }}
                />
                <input
                  defaultValue={stampOf(end(c))}
                  key={`e${c.id}${c.dur}${c.start}`}
                  aria-label="Ends"
                  onKeyDown={(ev) => ev.stopPropagation()}
                  onBlur={(ev) => {
                    const t = parseT(ev.currentTarget.value);
                    if (Number.isFinite(t) && t > c.start + 0.1 && Math.abs(t - end(c)) > 1e-3) edit(c, (x) => (x.dur = qf(t - x.start)), "Caption retimed");
                    else ev.currentTarget.value = stampOf(end(c));
                  }}
                />
              </span>
              <span
                className="wd-cap-text"
                contentEditable="plaintext-only"
                suppressContentEditableWarning
                spellCheck
                onFocus={() => e.seek(c.start + 0.01)}
                onBlur={(ev) => {
                  const v = (ev.currentTarget.textContent ?? "").trim();
                  if (v && v !== (c.text?.value ?? "")) edit(c, (x) => ((x.text = { ...x.text!, value: v }), (x.name = v.slice(0, 40))), "Caption edited");
                }}
                onKeyDown={(ev) => {
                  ev.stopPropagation();
                  if (ev.key === "Enter" && !ev.shiftKey) (ev.preventDefault(), ev.currentTarget.blur());
                }}
              >
                {c.text?.value ?? c.name}
              </span>
              <button className="wd-cap-x" onClick={() => e.remove([c.id])} title="Delete this caption" aria-label="Delete this caption">
                <Ic d="M5 5l8 8M13 5l-8 8" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
