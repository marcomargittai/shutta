/**
 * Studio: any video on the board, broken down into an editable timeline. This file is the data: the breakdown a
 * film gets from the server (electron/breakdown.py), the edit (tracks and clips) saved per video, and the pieces you
 * drag between videos (a shot, a frame, a stem, a hit).
 */

import type { CodeFx, Grade, TextCard, Transform } from "./gl";
export type { Transform } from "./gl";

export const FPS = 30;

/** A film's breakdown as the server writes it, cheap parts first (proxy, sprite, shots), then sound (peaks, stems, hits). */
export type Manifest = {
  version?: number;
  film: string;
  stage?: string;
  /** The stages done so far (electron/breakdown.py). */
  done?: string[];
  dur: number;
  fps?: number;
  w?: number;
  h?: number;
  hasAudio?: boolean;
  proxy?: string;
  /** Tile i shows the frame at t0 + i * every (t0 is missing on older sprites: see spriteCell in media.ts). */
  sprite?: { src: string; every: number; tw: number; th: number; cols: number; count: number; t0?: number };
  shots?: { i?: number; start: number; end: number; thumb?: string; keys?: ({ t: number; src: string } | number)[] }[];
  peaks?: string;
  stems?: { id: string; name?: string; src: string; share?: number; silent?: boolean; layer?: boolean }[];
  /** The film's sound taken apart by hand (a sound study): each sound on its own file, the film's length, at its time. */
  sounds?: { id: string; name: string; pro?: string; t: number; d: number; src: string; stem: string; what?: string; prompt?: string; note?: string }[];
  hits?: { id?: string; t: number; d: number; stem: string; db?: number; strength?: number; label?: string }[];
  beats?: { bpm: number; t: number[]; down: number[]; parts: { start: number; end: number; label: string }[] } | null;
  words?: { t: number; d: number; text: string }[];
  lines?: { start: number; end: number; text: string }[];
  sfx?: { t: number; d: number; name: string; cat: "effect" | "music"; score: number; stem: string }[];
  moves?: { shot: number; kind: "push in" | "pull out" | "pan left" | "pan right" | "tilt up" | "tilt down" | "handheld" | "still"; dx: number; dy: number; zoom: number; shake: number }[];
};

export type Breakdown = {
  state: "idle" | "queued" | "running" | "done" | "error";
  stage?: string;
  /** Of the running stage, 0..1 (ffmpeg's own progress for the proxy). */
  progress?: number;
  /** Of the whole breakdown, 0..1. */
  overall?: number;
  /** Rough seconds left of the running stage, and until the picture plays (0 once the light copy is there). */
  eta?: number | null;
  picture?: number | null;
  /** Jobs (other films) before this one, while it waits. */
  ahead?: number;
  error?: string;
  manifest?: Manifest;
};

export type Shape = "smooth" | "linear" | "exp" | "log" | "s";
export const SHAPES: Record<Shape, [string, (u: number) => number]> = {
  smooth: ["Smooth", (u) => Math.sin((u * Math.PI) / 2)],
  linear: ["Linear", (u) => u],
  exp: ["Slow start", (u) => u * u * u],
  log: ["Fast start", (u) => 1 - (1 - u) ** 3],
  s: ["S-curve", (u) => u * u * (3 - 2 * u)],
};

export type Track = { id: string; kind: "video" | "audio"; name: string; mute?: boolean; solo?: boolean; gain?: number; stem?: string };

export type Clip = {
  id: string;
  track: string;
  kind: "video" | "still" | "audio" | "text";
  /** The film this piece comes from (its breakdown gives proxy, sprite, peaks and hits). */
  film: string;
  /** The file that plays: the film, a stem, or a still. Data-relative. */
  src: string;
  /** For sound from a stem: which one (voice, drums, bass, other); "mix" for the film's own sound. */
  stem?: string;
  /**
   * A sound lifted out of a mix (Isolate this sound, SAM Audio): what was asked for, the try (seed), where it came from
   * (`of`, the sound file it was lifted from; `at`, the second of `of` where its own file starts, so `at + in` is where
   * the clip is in `of`), the rest of the mix as its own file, and the lifted sound's own peaks (0..255, `rate` a
   * second, from the start of its file).
   */
  iso?: { text: string; seed: number; of: string; at: number; rest?: string; rate: number; peaks: number[] };
  /** Where in the source it starts, how long it plays, where on the timeline. Seconds. */
  in: number;
  dur: number;
  start: number;
  gain?: number;
  fadeIn?: number;
  fadeOut?: number;
  fadeInShape?: Shape;
  fadeOutShape?: Shape;
  name: string;
  /** Picture: colour and effects (gl.ts Grade), a code layer, its frame (scale, position, rotation). */
  grade?: Grade;
  fx?: CodeFx | null;
  tf?: Transform;
  /** The frame at the clip's end, when it moves (a camera move): tf glides to it over the clip. */
  tf2?: Transform;
  /** A picture with its own see-through parts (a cut-out): it plays its own file, not a light copy. */
  alpha?: boolean;
  /** Plays faster or slower: 2 is twice as fast (it uses twice as much of its source). */
  speed?: number;
  /** How it comes in from the clip before it on the main line. */
  xin?: { kind: "dissolve" | "black" | "white"; dur: number };
  /** A text card's words and look. */
  text?: TextCard;
  /** Attached to this main-line clip: it moves when the main line closes up around it (its sound, a layer, a hit). */
  attach?: string;
  /** Alternates in one slot (three hooks from three ads): every take, this clip's own fields are alts[pick]. */
  alts?: Alt[];
  pick?: number;
};
export type Alt = Pick<Clip, "kind" | "film" | "src" | "stem" | "in" | "dur" | "name">;

/** One change to an edit, newest last: who made it (you by hand, or Claude through /api/studio/ops) and what. */
export type Change = { at: number; by: "you" | "claude" | "board"; label: string };

/**
 * A rendered master: the editor's curve tanh(x) / tanh(1.2) * 0.89, raised by `gain` dB, into a soft-knee limiter that
 * never passes `ceiling` (it starts bending at knee * ceiling). The glasses film v28 was mastered +2.9 dB into 0.85.
 */
export type Glue = { gain: number; ceiling: number; knee?: number };
/** The whole-mix curve of a cut's glue at sample value x (x unbounded). */
export function glueAt(glue: boolean | Glue | undefined, x: number) {
  if (!glue) return x;
  if (glue === true) return Math.tanh((1.05 * 0.89 * Math.tanh(x)) / Math.tanh(1.2)) / Math.tanh(1.05);
  const y = ((Math.tanh(x) / Math.tanh(1.2)) * 0.89 * 10 ** (glue.gain / 20)),
    c = glue.ceiling,
    k = (glue.knee ?? 0.5) * c,
    a = Math.abs(y);
  return a < k ? y : Math.sign(y) * (k + (c - k) * Math.tanh((a - k) / (c - k)));
}

export type Edit = {
  version: 1;
  film: string;
  length: number;
  /** Pieces put in this film's Media from elsewhere (dropped on its section on the board), not yet in the cut. */
  library?: Piece[];
  /** The frame, when the cut sets its own (a 4:5 film made of wider shots); else the first picture's shape. */
  size?: [number, number];
  /**
   * The whole mix through a soft saturating limiter, as the glasses film's sound editor plays and renders it:
   * tanh(1.05 * 0.89 * tanh(x) / tanh(1.2)) / tanh(1.05). Loud peaks round off instead of clipping.
   */
  glue?: boolean | Glue;
  tracks: Track[];
  clips: Clip[];
  touched?: boolean;
  history?: Change[];
  /** The magnetic main line: shots on it close up around gaps, and what is attached to a shot moves with it. */
  main?: string;
  /** A cut's own name, for every cut of a film after the first ("Hook test"). */
  name?: string;
  /** Comments pinned to a moment of the cut (and a spot on the picture): what to change, for you and for Claude. */
  notes?: Note[];
  /**
   * Live captions: drawn from the words of whatever main-line shot plays, at the moment its film says them, so they
   * follow every change to the cut. words: at most this many on screen at once (default 2). look: the text card's look.
   * fix: per caption (key: captionKey, film and the moment its words start), its words corrected by hand and/or its own height.
   */
  captions?: { on: boolean; words?: number; look?: Partial<import("./gl").TextCard>; fix?: Record<string, { text?: string; y?: number }> };
};

/**
 * A comment on the cut: at time t (seconds on the timeline), optionally at a spot on the picture (x, y, 0..1 from the
 * top left) with a freehand drawing. `path` holds the strokes, each a flat list of points x0, y0, x1, y1, ... (0..1).
 * `reply` is what Claude says it did; `done` marks it resolved.
 */
export type Note = { id: string; t: number; x?: number; y?: number; path?: number[][]; text: string; by: "you" | "claude"; at: number; done?: boolean; reply?: string };

/**
 * Picture layers sit above the main line: the main line fills the frame, so a layer under it never shows (captions
 * made on a track below it were hidden). Moves any picture track found below the main line to just above it.
 */
export function liftLayers(e: Edit) {
  const m = mainOf(e);
  const mi = e.tracks.findIndex((t) => t.id === m);
  if (mi < 0) return false;
  const under = e.tracks.filter((t, i) => i > mi && t.kind === "video");
  if (!under.length) return false;
  e.main = m; // the main line stays the main line when a layer moves above it
  const rest = e.tracks.filter((t) => !under.includes(t));
  rest.splice(rest.findIndex((t) => t.id === m), 0, ...under);
  e.tracks = rest;
  return true;
}

/** The main line's track id: the one the edit names, else the first picture track. */
export const mainOf = (e: Edit) => (e.main && e.tracks.some((t) => t.id === e.main) ? e.main : e.tracks.find((t) => t.kind === "video")?.id);
const EPS = 1e-4;
/** The main-line clip at time t (or the nearest after it, else the last): what a clip starting at t attaches to. */
export function mainAt(e: Edit, t: number, skip?: Set<string>) {
  const m = mainOf(e);
  const ms = e.clips.filter((c) => c.track === m && !skip?.has(c.id)).sort((a, b) => a.start - b.start);
  return ms.find((c) => c.start <= t + EPS && c.start + c.dur > t + EPS) ?? ms.find((c) => c.start > t) ?? ms[ms.length - 1];
}
/** Attach clips that are off the main line to the main-line clip under their start. */
export function reattach(e: Edit, ids: string[]) {
  const m = mainOf(e);
  for (const id of ids) {
    const c = e.clips.find((x) => x.id === id);
    if (!c) continue;
    if (c.track === m) delete c.attach;
    else {
      const p = mainAt(e, c.start, new Set([c.id]));
      if (p) c.attach = p.id;
      else delete c.attach;
    }
  }
}
/**
 * Close the main line up: its clips in order of start, end to end from 0. What is attached to a clip moves by as
 * much as the clip did. Attachments to clips that are gone are dropped. Returns true when anything moved.
 */
export function pack(e: Edit) {
  const m = mainOf(e);
  if (!m) return false;
  const ms = e.clips.filter((c) => c.track === m).sort((a, b) => a.start - b.start);
  const ids = new Set(ms.map((c) => c.id));
  for (const c of e.clips) if (c.attach && (!ids.has(c.attach) || c.track === m)) delete c.attach;
  let t = 0;
  let moved = false;
  for (const c of ms) {
    // exact, not rounded to a frame: a shot's sound then joins the next one without a seam
    const d = t - c.start;
    if (Math.abs(d) > EPS) {
      moved = true;
      c.start = t;
      for (const k of e.clips) if (k.attach === c.id) k.start = Math.max(0, k.start + d);
    }
    t += c.dur;
  }
  return moved;
}
/** A clip with the same span as its main-line clip: its own sound, which trims and splits with it. */
export const linked = (k: Clip, c: Clip) => k.attach === c.id && Math.abs(k.start - c.start) < 2e-3 && Math.abs(k.dur - c.dur) < 2e-3;

/** Something you can drag: out of a breakdown into a timeline, or onto the board. */
export type Piece = {
  kind: "shot" | "frame" | "stem" | "hit" | "film" | "clip" | "cut" | "move";
  /** For a camera move: the frame it starts and ends on; dropped on a picture clip, the clip moves that way. */
  move?: { tf?: Transform; tf2?: Transform };
  /** For a line of words: what is said (a caption from it is one click). */
  said?: string;
  /** For a cut (a range or a whole edit, dragged back to the board as one card): the clips, starting at 0. */
  edit?: Pick<Edit, "length" | "tracks" | "clips">;
  film: string;
  name: string;
  in: number;
  dur: number;
  src: string;
  stem?: string;
  thumb?: string;
};

export const uid = () => Math.random().toString(36).slice(2, 9);
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const qf = (t: number) => Math.round(t * FPS) / FPS;
export const toDb = (g: number) => (g <= 0.00001 ? -60 : 20 * Math.log10(g));
export const fromDb = (d: number) => (d <= -59.9 ? 0 : 10 ** (d / 20));
export const end = (c: Clip) => c.start + c.dur;
export const isPic = (c: Clip) => c.kind !== "audio";
export const speedOf = (c: Clip) => (c.speed && c.speed > 0 ? c.speed : 1);
export const base = (p: string) => p.split("/").pop()!.replace(/\.[a-z0-9]+$/i, "");
/** Where files are served from: the app's /files/, unless the Studio runs on its own (src/artifact/ maps them to its copies). */
let fileMap: ((p: string) => string | undefined) | null = null;
export const setFileMap = (f: typeof fileMap) => void (fileMap = f);
export const fileUrl = (p: string) => (p.startsWith("blob:") || p.startsWith("http") ? p : (fileMap?.(p) ?? (p.startsWith("/") ? p : `/files/${p}`)));
export const tc = (t: number) => {
  const s = Math.max(0, t);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;
};

export const STEM_NAMES: Record<string, string> = { voice: "Voice", vocals: "Voice", drums: "Drums & hits", bass: "Bass", other: "Music & effects", mix: "Film sound" };
export const stemName = (s?: string) => (s ? (STEM_NAMES[s] ?? s) : "Sound");
/** Stem colours come from the theme tokens (--stem-*), read once per draw. */
export const stemVar = (s?: string) => (s === "voice" || s === "vocals" ? "--stem-voice" : s === "drums" ? "--stem-drums" : s === "bass" ? "--stem-bass" : s === "other" ? "--stem-other" : "--stem-pic");

export const keyTimes = (shot: NonNullable<Manifest["shots"]>[number]) => (shot.keys ?? []).map((k) => (typeof k === "number" ? { t: k, src: "" } : k));

/** The edit a film starts with: its shots in a row on one picture track, its stems (or its own sound) below. */
export function defaultEdit(film: string, m?: Manifest): Edit {
  const dur = m?.dur || 10;
  const pic: Track = { id: "pic", kind: "video", name: "Shots" };
  const tracks: Track[] = [pic];
  const clips: Clip[] = [];
  const shots = m?.shots?.length ? m.shots : [{ start: 0, end: dur }];
  const picks = shots.map((s, i): Clip => ({ id: uid(), track: pic.id, kind: "video", film, src: film, in: s.start, dur: Math.max(1 / FPS, s.end - s.start), start: s.start, name: `Shot ${i + 1}` }));
  clips.push(...picks);
  // the sound is cut with the shots, each piece attached to its shot: move or drop a shot and its sound goes with it
  const lane = (t: Track, src: string, stem: string, name: string) => {
    tracks.push(t);
    for (const p of picks) clips.push({ id: uid(), track: t.id, kind: "audio", film, src, stem, in: p.in, dur: p.dur, start: p.start, name, attach: p.id });
  };
  const stems = (m?.stems ?? []).filter((s) => !s.silent && !s.layer);
  if (stems.length) for (const s of stems) lane({ id: `s-${s.id}`, kind: "audio", name: s.name || stemName(s.id), stem: s.id }, s.src, s.id, s.name || stemName(s.id));
  else if (m?.hasAudio !== false) lane({ id: "mix", kind: "audio", name: "Film sound", stem: "mix" }, film, "mix", "Film sound");
  return { version: 1, film, length: dur, tracks, clips, main: pic.id };
}

/** Pieces of one film's breakdown, for the library. */
export function piecesOf(film: string, m?: Manifest) {
  const shots: Piece[] = (m?.shots ?? []).map((s, i) => ({ kind: "shot", film, name: `Shot ${i + 1}`, in: s.start, dur: Math.max(1 / FPS, s.end - s.start), src: film, thumb: s.thumb }));
  const frames: Piece[] = (m?.shots ?? []).flatMap((s, i) =>
    keyTimes(s).map((k, j) => ({ kind: "frame" as const, film, name: `Shot ${i + 1} · frame ${j + 1}`, in: k.t, dur: 2, src: k.src || s.thumb || "", thumb: k.src || s.thumb })),
  );
  const stems: Piece[] = (m?.stems ?? []).filter((s) => !s.silent && !s.layer).map((s) => ({ kind: "stem", film, name: s.name || stemName(s.id), in: 0, dur: m?.dur ?? 0, src: s.src, stem: s.id }));
  const hits: Piece[] = (m?.hits ?? [])
    .map((h, i) => {
      const st = m?.stems?.find((s) => s.id === h.stem);
      return { kind: "hit" as const, film, name: h.label || `${stemName(h.stem)} hit ${i + 1}`, in: Math.max(0, h.t - 0.01), dur: Math.max(0.05, h.d + 0.01), src: st?.src ?? film, stem: st ? h.stem : "mix" };
    })
    .sort((a, b) => a.in - b.in);
  const layers: Piece[] = (m?.stems ?? []).filter((s) => s.layer && !s.silent).map((s) => ({ kind: "stem", film, name: s.name || s.id, in: 0, dur: m?.dur ?? 0, src: s.src, stem: s.id }));
  const sounds: Piece[] = (m?.sounds ?? []).map((s) => ({ kind: "hit", film, name: s.name, in: s.t, dur: Math.max(0.05, s.d), src: s.src, stem: s.stem }));
  return { shots, frames, stems, hits, layers, sounds };
}

/** One of each: pieces that sound the same (same name and from the same part) are shown once, the first standing for all. */
export function once<T extends { name: string; stem?: string }>(list: T[]): (T & { times: number })[] {
  const seen = new Map<string, T & { times: number }>();
  for (const p of list) {
    const k = `${p.name.toLowerCase().replace(/\s*\d+$/, "")}|${p.stem ?? ""}`;
    const had = seen.get(k);
    if (had) had.times++;
    else seen.set(k, { ...p, times: 1 });
  }
  return [...seen.values()];
}

/** A dropped piece, as a clip on a track at a time. */
export function clipOf(p: Piece, track: string, start: number): Clip {
  const kind: Clip["kind"] = p.kind === "frame" ? "still" : p.kind === "stem" || p.kind === "hit" ? "audio" : "video";
  return { id: uid(), track, kind, film: p.film, src: p.src, stem: p.stem, in: p.in, dur: p.dur, start: qf(Math.max(0, start)), name: p.name };
}
export const pieceIsPic = (p: Piece) => p.kind === "shot" || p.kind === "frame" || p.kind === "film" || (p.kind === "clip" && !p.stem);
