/**
 * The Studio's edit file, changed by operations: the same moves you make by hand, sent by Claude (or a script) to
 * POST /api/studio/ops. The file is studio/<board>/<id>.json in the data folder (see src/studio/model.ts, Edit).
 * An open Studio sees the file change and loads it as one undoable step, with the label in its history.
 *
 * Times are seconds. Clips are named by id (from GET /api/studio/edit, which also gives a plain summary).
 */

import { applyCurve, CURVES, removeKey, scaleKeys, setKey, splitWarp } from "./warp.mjs";
import { srcAt as warpSrcAt } from "./warp.mjs";

const FPS = 30;
const qf = (t) => Math.round(t * FPS) / FPS;
const uid = () => Math.random().toString(36).slice(2, 9);
const end = (c) => c.start + c.dur;
const STEMS = { voice: "Voice", vocals: "Voice", drums: "Drums & hits", bass: "Bass", other: "Music & effects", mix: "Film sound" };
const stemName = (s) => (s ? STEMS[s] ?? s : "Sound");
const SHAPES = ["smooth", "linear", "exp", "log", "s"];
/** The picture's colour and effects (src/studio/gl.ts Grade): each key, its range. */
const GRADE = { exposure: [-3, 3], temp: [-1, 1], tint: [-1, 1], contrast: [-1, 1], saturation: [-1, 1], lift: [-0.3, 0.3], gamma: [-1, 1], gain: [-1, 1], fade: [0, 1], vignette: [0, 1], grain: [0, 1], blur: [0, 1], sharpen: [0, 1] };
/** The looks the Studio offers (gl.ts LOOKS), by name. */
const LOOKS = {
  clean: {},
  "warm film": { temp: 0.35, contrast: 0.12, saturation: -0.08, fade: 0.25, grain: 0.25 },
  "cold steel": { temp: -0.45, tint: -0.1, contrast: 0.25, saturation: -0.25, gain: -0.1 },
  "bleach bypass": { contrast: 0.45, saturation: -0.55, gain: 0.1, sharpen: 0.2 },
  "faded matte": { fade: 0.6, contrast: -0.15, saturation: -0.15, lift: 0.05 },
  "night blue": { temp: -0.6, exposure: -0.3, contrast: 0.1, saturation: -0.2, vignette: 0.4 },
  "hard mono": { saturation: -1, contrast: 0.5, grain: 0.3, vignette: 0.25 },
  "soft glow": { blur: 0.12, exposure: 0.2, contrast: -0.1, fade: 0.15 },
  punchy: { contrast: 0.3, saturation: 0.3, vignette: 0.2 },
};
const XIN = ["dissolve", "black", "white"];
/** Camera moves (src/studio/gl.ts MOVES): the frame a clip starts on and the one it glides to. */
const MOVES = {
  still: {},
  "push in": { tf: { scale: 1 }, tf2: { scale: 1.18 } },
  "pull out": { tf: { scale: 1.18 }, tf2: { scale: 1 } },
  "pan right": { tf: { scale: 1.14, x: 0.06 }, tf2: { scale: 1.14, x: -0.06 } },
  "pan left": { tf: { scale: 1.14, x: -0.06 }, tf2: { scale: 1.14, x: 0.06 } },
  "tilt up": { tf: { scale: 1.14, y: -0.06 }, tf2: { scale: 1.14, y: 0.06 } },
  "tilt down": { tf: { scale: 1.14, y: 0.06 }, tf2: { scale: 1.14, y: -0.06 } },
  handheld: { tf: { scale: 1, shake: 0.6 }, tf2: { scale: 1, shake: 0.6 } },
  "crash zoom": { tf: { scale: 1 }, tf2: { scale: 1.6 } },
  "dutch turn": { tf: { scale: 1.2, rot: -4 }, tf2: { scale: 1.2, rot: 4 } },
};

class OpError extends Error {
  constructor(msg) {
    super(msg);
    this.status = 400;
  }
}
const need = (ok, msg) => {
  if (!ok) throw new OpError(msg);
};
const num = (v, what) => {
  need(typeof v === "number" && Number.isFinite(v), `${what} should be a number of seconds`);
  return v;
};

/** The cut a film starts with: its shots in a row on the main line, each with its own sound attached (one piece per
 * stem lane). Same as defaultEdit in model.ts. */
export function defaultEdit(film, m) {
  const dur = m?.dur || 10;
  const tracks = [{ id: "pic", kind: "video", name: "Shots" }];
  const clips = [];
  const shots = m?.shots?.length ? m.shots : [{ start: 0, end: dur }];
  const picks = shots.map((s, i) => ({ id: uid(), track: "pic", kind: "video", film, src: film, in: s.start, dur: Math.max(1 / FPS, s.end - s.start), start: s.start, name: `Shot ${i + 1}` }));
  clips.push(...picks);
  const lane = (t, src, stem) => {
    tracks.push(t);
    for (const p of picks) clips.push({ id: uid(), track: t.id, kind: "audio", film, src, stem, in: p.in, dur: p.dur, start: p.start, name: t.name, attach: p.id });
  };
  const stems = (m?.stems ?? []).filter((s) => !s.silent && !s.layer);
  if (stems.length) for (const s of stems) lane({ id: `s-${s.id}`, kind: "audio", name: s.name || stemName(s.id), stem: s.id }, s.src, s.id);
  else if (m?.hasAudio !== false) lane({ id: "mix", kind: "audio", name: "Film sound", stem: "mix" }, film, "mix");
  return { version: 1, film, length: dur, tracks, clips, main: "pic" };
}

// ---------- the main line (same rules as model.ts) ----------
const EPS = 1e-4;
export const mainOf = (e) => (e.main && e.tracks.some((t) => t.id === e.main) ? e.main : e.tracks.find((t) => t.kind === "video")?.id);
function mainAt(e, t, skip) {
  const m = mainOf(e);
  const ms = e.clips.filter((c) => c.track === m && !skip?.has(c.id)).sort((a, b) => a.start - b.start);
  return ms.find((c) => c.start <= t + EPS && c.start + c.dur > t + EPS) ?? ms.find((c) => c.start > t) ?? ms[ms.length - 1];
}
function reattach(e, ids) {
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
/** Does the main line close up by itself? Old edits (no setting) do; `magnetic: false` keeps gaps. */
export const isMagnetic = (e) => e.magnetic !== false;
/** Magnetic (or forced): end to end from 0. Not magnetic: gaps stay, only a clip that runs over the one before moves along. */
export function pack(e, force = false) {
  const m = mainOf(e);
  if (!m) return;
  const close = force || isMagnetic(e);
  const ms = e.clips.filter((c) => c.track === m).sort((a, b) => a.start - b.start);
  const ids = new Set(ms.map((c) => c.id));
  for (const c of e.clips) if (c.attach && (!ids.has(c.attach) || c.track === m)) delete c.attach;
  let t = 0;
  for (const c of ms) {
    const to = close ? t : Math.max(t, c.start);
    const d = to - c.start;
    if (Math.abs(d) > EPS) {
      c.start = to;
      for (const k of e.clips) if (k.attach === c.id) k.start = Math.max(0, k.start + d);
    }
    t = c.start + c.dur;
  }
}
/** The main line's empty stretches (before its first clip and between clips), in order. */
export function gapsOf(e) {
  const m = mainOf(e);
  const ms = e.clips.filter((c) => c.track === m).sort((a, b) => a.start - b.start);
  const out = [];
  let t = 0;
  for (const c of ms) {
    if (c.start - t > 0.5 / FPS) out.push({ a: t, b: c.start });
    t = Math.max(t, c.start + c.dur);
  }
  return out;
}
/** Close the gap holding t: everything after it on the main line moves back by its length, with what is attached. */
function closeGap(e, t) {
  const g = gapsOf(e).find((x) => t >= x.a - EPS && t < x.b + EPS);
  if (!g) return false;
  const m = mainOf(e);
  const by = g.b - g.a;
  for (const c of e.clips)
    if (c.track === m && c.start >= g.b - EPS) {
      c.start = Math.max(0, c.start - by);
      for (const k of e.clips) if (k.attach === c.id) k.start = Math.max(0, k.start - by);
    }
  return true;
}
/** Picture layers above the main line (a layer under it never shows): the same rule as model.ts liftLayers. */
function liftLayers(e) {
  const m = mainOf(e);
  const mi = e.tracks.findIndex((t) => t.id === m);
  if (mi < 0) return;
  const under = e.tracks.filter((t, i) => i > mi && t.kind === "video");
  if (!under.length) return;
  e.main = m; // the main line stays the main line when a layer moves above it
  const rest = e.tracks.filter((t) => !under.includes(t));
  rest.splice(rest.findIndex((t) => t.id === m), 0, ...under);
  e.tracks = rest;
}
const linked = (k, c) => k.attach === c.id && Math.abs(k.start - c.start) < 2e-3 && Math.abs(k.dur - c.dur) < 2e-3;

/** What Claude reads: every track with its clips, in order, in plain numbers. */
export function summarize(edit, names = new Map()) {
  const from = (f) => names.get(f) ?? f.split("/").pop().replace(/\.[^.]+$/, "");
  return {
    film: edit.film,
    length: +Math.max(0, ...edit.clips.map(end)).toFixed(3),
    ...(isMagnetic(edit) ? {} : { magnetic: false, gaps: gapsOf(edit).map((g) => ({ from: +g.a.toFixed(3), to: +g.b.toFixed(3) })) }),
    touched: !!edit.touched,
    tracks: edit.tracks.map((t) => ({
      id: t.id,
      kind: t.kind === "video" ? (t.id === mainOf(edit) ? "main line" : "picture layer") : "sound",
      name: t.name,
      ...(t.stem ? { stem: t.stem } : {}),
      ...(t.mute ? { mute: true } : {}),
      clips: edit.clips
        .filter((c) => c.track === t.id)
        .sort((a, b) => a.start - b.start)
        .map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          start: +c.start.toFixed(3),
          end: +end(c).toFixed(3),
          in: +c.in.toFixed(3),
          ...(c.kind === "text" ? { text: c.text?.value ?? c.name } : { from: from(c.film), film: c.film }),
          ...(c.stem ? { stem: c.stem } : {}),
          ...(c.attach ? { attachedTo: c.attach } : {}),
          ...(c.alts?.length > 1 ? { takes: c.alts.map((a) => a.name), take: (c.pick ?? 0) + 1 } : {}),
          ...(c.gain != null && c.gain !== 1 ? { gainDb: +(20 * Math.log10(Math.max(1e-5, c.gain))).toFixed(1) } : {}),
          ...(c.fadeIn ? { fadeIn: c.fadeIn } : {}),
          ...(c.fadeOut ? { fadeOut: c.fadeOut } : {}),
          ...(c.speed && c.speed !== 1 ? { speed: c.speed } : {}),
          ...(c.curve ? { speedCurve: c.curve.name ?? c.curve.pts } : {}),
          ...(c.keepPitch ? { keepPitch: true } : {}),
          ...(c.keys ? { keys: c.keys } : {}),
          ...(c.opacity != null ? { opacity: c.opacity } : {}),
          ...(c.xin ? { transitionIn: c.xin } : {}),
          ...(c.grade && Object.keys(c.grade).some((k) => c.grade[k] != null) ? { grade: Object.fromEntries(Object.entries(c.grade).filter(([, v]) => v != null && v !== 0)) } : {}),
          ...(c.fx ? { fx: c.fx.name } : {}),
          ...(c.tf ? { frame: c.tf } : {}),
          ...(c.tf2 ? { frameEnd: c.tf2 } : {}),
          ...(c.scene ? { scene: c.scene.id, params: c.scene.params } : c.alpha ? { cutout: true } : {}),
        })),
    })),
    notes: (edit.notes ?? [])
      .slice()
      .sort((a, b) => a.t - b.t)
      .map((n) => ({
        id: n.id,
        t: +n.t.toFixed(3),
        text: n.text,
        by: n.by,
        ...(n.x != null && n.y != null ? { spot: { x: +n.x.toFixed(3), y: +n.y.toFixed(3) } } : {}),
        ...(n.path?.length ? { drawing: `${n.path.length} stroke${n.path.length === 1 ? "" : "s"} on the picture` } : {}),
        // what is on screen there: the main-line shot under the comment
        ...(() => {
          const c = edit.clips.find((k) => k.track === mainOf(edit) && k.start <= n.t + 1e-4 && end(k) > n.t + 1e-4);
          return c ? { shot: c.id } : {};
        })(),
        ...(n.done ? { done: true } : {}),
        ...(n.reply ? { reply: n.reply } : {}),
      })),
    history: (edit.history ?? []).slice(-20),
  };
}

/**
 * Apply `ops` to `edit` (changed in place, also returned). `manifestOf(film)` gives a film's breakdown manifest (for
 * stems and shots), or null. Throws an error with status 400 that says what was wrong.
 *
 * add     { op, film, at, kind?: "video"|"still"|"audio", in?, dur?, shot?: n (1-based, from the film's breakdown),
 *           stem?: "voice"|"drums"|"bass"|"other"|"mix", track?: id | "new", name? }
 * remove  { op, ids: [...] }
 * move    { op, id, start?, track? }
 * trim    { op, id, in?, dur?, start? }
 * set     { op, id, name?, gainDb?, fadeIn?, fadeOut?, fadeInShape?, fadeOutShape? }
 * split   { op, at, ids? }          (no ids: every clip under `at`)
 * ripple  { op, at, by, tracks? }   (moves every clip starting at or after `at` by `by` seconds)
 * track   { op, add: { kind, name?, stem? } } | { op, id, name?, mute?, solo?, gainDb? }
 * reset   { op }                    (back to the film's original cut)
 * cut     { op, from, to }          (takes out that stretch on every track; the main line closes up)
 * stack   { op, id, film, shot? | in, dur, name? }   (another take in the same slot; it becomes the one that plays)
 * take    { op, id, n }             (play take n, 1-based, of a stacked slot)
 * keep    { op, id }                (keep the take that plays, drop the others)
 * look    { op, ids?|id?, name?: "warm film"|"cold steel"|..., grade?: { exposure, temp, tint, contrast, saturation,
 *           lift, gamma, gain, fade, vignette, grain, blur, sharpen } }   (no ids: every main-line picture)
 * match   { op, id, to }            (colour of shot id matched to shot to)
 * fx      { op, id, name?, code: "GLSL body of vec3 fx(vec3 c, vec2 uv, float t) using a b cc d and at(vec2)" | null, params? }
 * frame   { op, id, scale?, x?, y?, rot? }   (zoom 1 = fill, x/y shift in frame widths, rot in degrees)
 * camera  { op, id|ids, name: "push in"|"pull out"|"pan left"|"pan right"|"tilt up"|"tilt down"|"handheld"|"crash zoom"|"dutch turn"|"still" }
 *           or { op, id, from: frame, to: frame }   (the clip glides from one frame to the other)
 * speed   { op, id, speed?, curve?: "Montage"|"Hero"|"Bullet"|"Jump cut"|"Flash in"|"Flash out"|[[x 0..1, speed 0.1..10], ...]|null,
 *           keepPitch? }   (0.1..8, or a speed curve: its length follows from the curve; the shot's own sound follows)
 * key     { op, id, prop, t, value, ease?: "linear"|"ease"|"in"|"out" }   (a keyframe: prop is tf.scale, tf.x, tf.y,
 *           tf.rot, opacity, gain (linear), grade.<name>, fx.a..fx.d or crop.<edge>; t seconds from the clip's start;
 *           value null removes the key there. Between keys the value eases, by the ease of the key before)
 * transition { op, id, kind: "dissolve"|"black"|"white"|"none", dur? }   (how a main-line shot comes in)
 * text    { op, value, at?, dur?, size?, x?, y?, mono?, color?, weight?, track? }   (a text card on a picture layer)
 * scene   { op, name, code, dur, at, how?, track?, params?, assets?: { name: picture or .glb path }, alpha?, fps?, size? }   (a clip
 *           drawn by code: 3D, particles, motion graphics; electron/scenes.mjs) or { op, id, code?, params?, dur?, ... }
 *           (a new version of that scene, in its place; what is left out stays)
 * note    { op, t, text, x?, y?, path? }   (an annotation pinned at t seconds, at a spot x, y 0..1 on the picture; result: its id)
 * note-done   { op, id, done?: true|false, reply? }   (resolve an annotation, saying in reply what you changed)
 * note-remove { op, id }
 * magnetic { op, on }              (on: the main line closes up, its gaps close; off: clips stay where they are put)
 * gap     { op, at }                (close the main line's gap holding `at`; only when it is not magnetic)
 * sounds  { op, ids }               (keep only the sounds: each sound clip becomes one clip per sound in it, its silent
 *           stretches left out, each named after what the breakdown heard there; result: the new ids)
 *
 * Annotations (edit.notes, in the summary as `notes`) are what the person wants changed at a moment of the cut, often with
 * a spot or a drawing on the picture. Fix what one asks, then resolve it with note-done and a short reply.
 *
 * The main line (the track the summary calls "main line") is magnetic: its clips always sit end to end from 0, in
 * order of start. Unless the summary says magnetic: false: then its clips stay where they are put and leave gaps (listed
 * as gaps); a picture added or moved into a gap with room lands at its time, one put over other clips pushes them along. A picture added there goes in at the nearest cut to `at` (how: "insert", the default), at the end
 * ("append"), over what is there for its length ("replace"), or onto a layer above ("attach"); a shot brings its own
 * sound, attached to it. Everything off the main line is attached to the main-line clip under its start and moves
 * with it; removing a main-line clip takes what lies inside it.
 */
export async function applyOps(edit, ops, manifestOf, opts = {}) {
  need(Array.isArray(ops) && ops.length, "Send ops: a list of operations");
  const clip = (id) => {
    const c = edit.clips.find((x) => x.id === id);
    need(c, `No clip ${id}. Read GET /api/studio/edit for the ids.`);
    return c;
  };
  const trackOf = (id) => {
    const t = edit.tracks.find((x) => x.id === id);
    need(t, `No track ${id}`);
    return t;
  };
  const newTrack = (kind, name, stem) => {
    const t = { id: uid(), kind, name: name || (kind === "video" ? `Picture ${edit.tracks.filter((x) => x.kind === "video").length + 1}` : stem ? stemName(stem) : "Sound"), ...(stem ? { stem } : {}) };
    // picture layers on top (above the main line, which fills the frame), sound below
    const i = kind === "video" ? 0 : edit.tracks.length;
    edit.tracks.splice(i, 0, t);
    return t;
  };
  const main = () => mainOf(edit);
  const isMain = (c) => c.track === main();
  const splitAt = (c, at) => {
    if (!(c.start + 1 / FPS < at && end(c) - 1 / FPS > at)) return null;
    const cut = at - c.start;
    const n = { ...structuredClone(c), id: uid(), start: at, dur: c.dur - cut, fadeIn: 0 };
    n.in = splitWarp(c, n, cut); // keyframes and a speed curve split at the cut too
    delete n.xin;
    if (c.tf2) {
      // a moving frame splits where it is at the cut
      const u = cut / c.dur,
        e = u * u * (3 - 2 * u);
      const mid = {};
      for (const k of ["scale", "x", "y", "rot", "shake"]) {
        const d = k === "scale" ? 1 : 0;
        mid[k] = (c.tf?.[k] ?? d) + ((c.tf2[k] ?? c.tf?.[k] ?? d) - (c.tf?.[k] ?? d)) * e;
      }
      c.tf2 = { ...mid };
      n.tf = { ...mid };
    }
    c.dur = cut;
    c.fadeOut = 0;
    edit.clips.push(n);
    if (isMain(c)) {
      for (const k of [...edit.clips]) if (k.attach === c.id && k.kind === "audio" && k.start < at - 1e-3 && end(k) > at + 1e-3) splitAt(k, at);
      for (const k of edit.clips) if (k.attach === c.id && k.start >= at - 1e-3) k.attach = n.id;
    }
    return n;
  };
  const drop = (ids) => {
    const gone = new Set(ids);
    for (const id of ids) {
      const c = edit.clips.find((x) => x.id === id);
      if (c && isMain(c)) for (const k of edit.clips) if (k.attach === c.id && k.start >= c.start - 1e-3 && end(k) <= end(c) + 1e-3) gone.add(k.id);
    }
    const orphans = edit.clips.filter((k) => !gone.has(k.id) && k.attach && gone.has(k.attach)).map((k) => k.id);
    edit.clips = edit.clips.filter((c) => !gone.has(c.id));
    reattach(edit, orphans);
  };
  const clearRange = (track, a, b) => {
    for (const c of edit.clips.filter((x) => x.track === track)) splitAt(c, a);
    for (const c of edit.clips.filter((x) => x.track === track)) splitAt(c, b);
    drop(edit.clips.filter((c) => c.track === track && c.start >= a - 1e-3 && end(c) <= b + 1e-3).map((c) => c.id));
  };
  /** Main-line clips from `at` on move by `by`, with what is attached to them. */
  const shiftMain = (at, by) => {
    for (const x of edit.clips)
      if (isMain(x) && x.start >= at - 1e-3) {
        x.start += by;
        for (const k of edit.clips) if (k.attach === x.id) k.start += by;
      }
  };
  const laneFor = (stem) => {
    const s = stem && stem !== "mix" ? stem : null;
    return edit.tracks.find((x) => x.kind === "audio" && (s ? x.stem === s : !x.stem || x.stem === "mix")) ?? newTrack("audio", undefined, s ?? "mix");
  };
  const ownSound = (c, m) => {
    if (c.kind !== "video") return;
    const stems = (m?.stems ?? []).filter((x) => !x.silent && !x.layer);
    const parts = stems.length ? stems.map((x) => ({ stem: x.id, src: x.src })) : m?.hasAudio === false ? [] : [{ stem: "mix", src: c.film }];
    for (const x of parts) {
      const t = laneFor(x.stem);
      edit.clips.push({ id: uid(), track: t.id, kind: "audio", film: c.film, src: x.src, stem: x.stem, in: c.in, dur: c.dur, start: c.start, name: t.name, attach: c.id });
    }
  };
  /** A take changed in a main-line slot: its own sound changes with it. */
  const retake = async (c, before) => {
    if (!isMain(c)) return;
    const own = new Set(edit.clips.filter((k) => linked(k, before)).map((k) => k.id));
    edit.clips = edit.clips.filter((k) => !own.has(k.id));
    ownSound(c, await manifestOf(c.film));
  };
  /** A piece of a film from an op: film, shot or in and dur, kind, stem. */
  const pieceOf = async (o) => {
    need(typeof o.film === "string" && o.film, `${o.op} needs film (a data-relative path, as in the summary)`);
    const m = await manifestOf(o.film);
    const kind = o.kind ?? (o.stem ? "audio" : "video");
    need(["video", "still", "audio"].includes(kind), "kind is video, still or audio");
    let inn = o.in ?? 0,
      dur = o.dur,
      name = o.name;
    if (o.shot != null) {
      const s = m?.shots?.[o.shot - 1];
      need(s, `That film has no shot ${o.shot}${m?.shots ? ` (it has ${m.shots.length})` : " yet: open it in the Studio so it is broken down"}`);
      inn = s.start;
      dur ??= s.end - s.start;
      name ??= `Shot ${o.shot}`;
    }
    let src = o.film,
      stem;
    if (kind === "audio") {
      stem = o.stem ?? "mix";
      if (stem !== "mix") {
        // a stem, a layer, or one sound of the film's sound study (an ID pasted from the Studio names it by its stem)
        const st = m?.stems?.find((s) => s.id === stem || (stem === "voice" && s.id === "vocals")) ?? m?.sounds?.find((s) => s.stem === stem || s.id === stem);
        need(st, `That film has no ${stem} stem yet${m?.stems?.length ? ` (it has ${[...m.stems.map((s) => s.id), ...(m.sounds ?? []).map((s) => s.stem)].join(", ")})` : ""}`);
        src = st.src;
        stem = st.stem ?? st.id;
        name ??= st.name ?? st.label;
      }
    }
    dur = num(dur ?? (kind === "still" ? 2 : (m?.dur ?? 3) - inn), "dur");
    need(dur > 0, "dur should be more than 0");
    return { m, piece: { kind, film: o.film, src, ...(stem ? { stem } : {}), in: qf(inn), dur: qf(dur), name: name || (kind === "audio" ? stemName(stem) : "Clip") } };
  };
  for (const o of ops) {
    need(o && typeof o.op === "string", "Every operation needs op");
    if (o !== ops[0]) pack(edit);
    switch (o.op) {
      case "scene": {
        // the server drew it already (o.made)
        const s = o.made;
        delete o.made;
        need(s?.src, "The scene was not drawn");
        const scene = { id: s.id, params: s.params, ...(s.alpha ? { alpha: true } : {}) };
        if (o.id) {
          const c = clip(o.id);
          Object.assign(c, { src: s.src, film: s.src, scene, ...(o.name ? { name: o.name } : {}) });
          // a new length is taken; else the clip keeps its trim, inside what the scene has
          if (o.dur != null) {
            const by = qf(s.dur) - c.dur;
            if (isMain(c)) shiftMain(end(c), by);
            c.in = 0;
            c.dur = qf(s.dur);
          }
          o.result = c.id;
          break;
        }
        Object.assign(o, { film: s.src, kind: "video", in: 0, dur: s.dur, name: s.name, how: o.how ?? "attach", sound: false, scene });
      }
      // falls through: a new scene goes in like any other piece
      case "add": {
        const { m, piece } = await pieceOf(o);
        if (o.op === "scene") Object.assign(piece, { alpha: true, scene: o.scene });
        const kind = piece.kind;
        const at = num(o.at ?? 0, "at");
        const how = o.how ?? "insert";
        need(["insert", "append", "replace", "attach"].includes(how), "how is insert, append, replace or attach");
        let track;
        if (o.track && o.track !== "new") {
          track = trackOf(o.track);
          need((track.kind === "video") === (kind !== "audio"), `Track ${track.name} is for ${track.kind === "video" ? "pictures" : "sound"}`);
        } else if (o.track === "new") track = newTrack(kind === "audio" ? "audio" : "video", undefined, piece.stem);
        else if (kind !== "audio") track = how === "attach" ? null : edit.tracks.find((t) => t.id === main());
        else track = laneFor(piece.stem);
        if (!track && kind !== "audio") {
          // a layer above the main line, free at that time
          const free = (t) => !edit.clips.some((x) => x.track === t.id && x.start < at + piece.dur - 1e-4 && end(x) > at + 1e-4);
          track = edit.tracks.find((t) => t.kind === "video" && t.id !== main() && free(t));
          if (!track) {
            track = { id: uid(), kind: "video", name: `Layer ${edit.tracks.filter((x) => x.kind === "video").length}` };
            edit.tracks.unshift(track);
          }
        }
        const c = { id: uid(), track: track.id, ...piece, start: qf(Math.max(0, at)) };
        const fits = (a, d) => a >= 0 && !edit.clips.some((x) => x.track === main() && x.start < a + d - 1e-3 && end(x) > a + 1e-3);
        if (track.id === main() && !isMagnetic(edit) && how === "insert" && fits(c.start, c.dur)) {
          // not magnetic: into the gap at its own time
          edit.clips.push(c);
          if (o.sound !== false) ownSound(c, m);
        } else if (track.id === main()) {
          const ends = [0, ...edit.clips.filter((x) => x.track === track.id).map(end)];
          const last = Math.max(...ends);
          let t0 = how === "append" ? last : ends.reduce((p, q) => (Math.abs(q - at) < Math.abs(p - at) ? q : p), 0);
          if (how === "replace") {
            t0 = qf(at);
            clearRange(track.id, t0, t0 + c.dur);
          }
          shiftMain(t0, c.dur);
          c.start = qf(t0);
          edit.clips.push(c);
          if (o.sound !== false) ownSound(c, m);
        } else {
          if (how === "replace") clearRange(track.id, c.start, c.start + c.dur);
          edit.clips.push(c);
          reattach(edit, [c.id]);
        }
        o.result = c.id;
        break;
      }
      case "cut": {
        const a = qf(num(o.from, "from")),
          b = qf(num(o.to, "to"));
        need(b > a, "cut needs from before to");
        for (const t of [...edit.tracks]) clearRange(t.id, a, b);
        // ripple: true closes the gap on every lane (what cutting words in the Script panel does)
        if (o.ripple) for (const x of edit.clips) if (x.start >= b - 1e-3) x.start = Math.max(0, x.start - (b - a));
        break;
      }
      case "stack": {
        const c = clip(o.id);
        const { piece } = await pieceOf(o);
        const take = (x) => ({ kind: x.kind, film: x.film, src: x.src, stem: x.stem, in: x.in, dur: x.dur, name: x.name });
        const alts = c.alts?.length ? c.alts : [take(c)];
        alts[c.pick ?? 0] = take(c);
        alts.push(take(piece));
        const before = { ...c };
        c.alts = alts;
        c.pick = alts.length - 1;
        Object.assign(c, alts[c.pick]);
        await retake(c, before);
        o.result = alts.length;
        break;
      }
      case "take": {
        const c = clip(o.id);
        need(c.alts?.length, `${c.name} has only one take`);
        need(Number.isInteger(o.n) && o.n >= 1 && o.n <= c.alts.length, `n is 1 to ${c.alts.length}`);
        c.alts[c.pick ?? 0] = { kind: c.kind, film: c.film, src: c.src, stem: c.stem, in: c.in, dur: c.dur, name: c.name };
        const before = { ...c };
        c.pick = o.n - 1;
        Object.assign(c, c.alts[c.pick]);
        await retake(c, before);
        break;
      }
      case "keep": {
        const c = clip(o.id);
        delete c.alts;
        delete c.pick;
        break;
      }
      case "remove":
        need(Array.isArray(o.ids) && o.ids.length, "remove needs ids");
        o.ids.forEach(clip);
        drop(o.ids);
        break;
      case "move": {
        const c = clip(o.id);
        const was = c.start;
        if (o.start != null) c.start = qf(Math.max(0, num(o.start, "start")));
        if (o.track != null) {
          const t = trackOf(o.track);
          need((t.kind === "video") === (c.kind !== "audio"), `Track ${t.name} is for ${t.kind === "video" ? "pictures" : "sound"}`);
          c.track = t.id;
        }
        // a main-line clip takes what is attached to it along; anything else attaches where it lands
        if (isMain(c)) {
          const over = edit.clips.some((x) => x !== c && x.track === c.track && x.start < end(c) - 1e-3 && end(x) > c.start + 1e-3);
          if (c.start > was && (isMagnetic(edit) || over)) c.start += 1e-3; // past the clip it was moved onto, so it sorts after it
          for (const k of edit.clips) if (k.attach === c.id) k.start = Math.max(0, qf(k.start + c.start - was));
        } else reattach(edit, [c.id]);
        break;
      }
      case "trim": {
        const c = clip(o.id);
        const before = { ...c };
        if (o.in != null) c.in = qf(Math.max(0, num(o.in, "in")));
        if (o.dur != null) c.dur = qf(Math.max(1 / FPS, num(o.dur, "dur")));
        if (o.start != null) c.start = qf(Math.max(0, num(o.start, "start")));
        // its own sound trims with it
        if (isMain(c))
          for (const k of edit.clips)
            if (linked(k, before)) {
              k.in += c.in - before.in;
              k.start = c.start;
              k.dur = c.dur;
            }
        break;
      }
      case "set": {
        const c = clip(o.id);
        if (o.name != null) c.name = String(o.name);
        if (o.gainDb != null) c.gain = num(o.gainDb, "gainDb") <= -59.9 ? 0 : 10 ** (o.gainDb / 20);
        if (o.fadeIn != null) c.fadeIn = Math.min(num(o.fadeIn, "fadeIn"), c.dur);
        if (o.fadeOut != null) c.fadeOut = Math.min(num(o.fadeOut, "fadeOut"), c.dur);
        for (const k of ["fadeInShape", "fadeOutShape"])
          if (o[k] != null) {
            need(SHAPES.includes(o[k]), `${k} is one of ${SHAPES.join(", ")}`);
            c[k] = o[k];
          }
        break;
      }
      case "look": {
        // a look by name, or a grade by hand (merged), on clips (all picture clips of the main line if no ids)
        need(o.ids == null || Array.isArray(o.ids), "ids is a list of clip ids");
        const ids = o.ids ?? (o.id ? [o.id] : edit.clips.filter((c) => isMain(c) && c.kind !== "audio").map((c) => c.id));
        let g = {};
        if (o.name != null) {
          const k = String(o.name).toLowerCase();
          need(k in LOOKS, `look name is one of ${Object.keys(LOOKS).join(", ")}`);
          g = { ...LOOKS[k] };
        }
        for (const [k, v] of Object.entries(o.grade ?? {})) {
          need(k in GRADE, `grade keys: ${Object.keys(GRADE).join(", ")}`);
          need(typeof v === "number" && Number.isFinite(v), `grade.${k} should be a number`);
          g[k] = Math.min(GRADE[k][1], Math.max(GRADE[k][0], v));
        }
        for (const id of ids) {
          const c = clip(id);
          need(c.kind !== "audio", `${c.name} is a sound`);
          c.grade = o.name != null ? { ...g, mgain: c.grade?.mgain, moff: c.grade?.moff } : { ...(c.grade ?? {}), ...g };
        }
        break;
      }
      case "match": {
        // match clip id's colour to clip to's (their middle frames)
        const c = clip(o.id),
          ref = clip(o.to);
        need(c.kind === "video" && (ref.kind === "video" || ref.kind === "still"), "match works on shots");
        need(opts.stats, "Matching is not available here");
        const a = await opts.stats(c.src, c.in + (c.dur * (c.speed ?? 1)) / 2);
        const b = await opts.stats(ref.src, ref.in + (ref.dur * (ref.speed ?? 1)) / 2);
        const gain = [0, 1, 2].map((k) => Math.min(2.2, Math.max(0.45, b.sd[k] / a.sd[k])));
        const off = [0, 1, 2].map((k) => Math.min(0.4, Math.max(-0.4, b.m[k] - gain[k] * a.m[k])));
        const r = (x) => Math.round(x * 1000) / 1000;
        c.grade = { ...(c.grade ?? {}), mgain: gain.map(r), moff: off.map(r) };
        break;
      }
      case "fx": {
        // a code layer: GLSL body of vec3 fx(vec3 c, vec2 uv, float t), sliders a b cc d (0..1); code null takes it off
        const c = clip(o.id);
        need(c.kind !== "audio", `${c.name} is a sound`);
        if (o.code == null) c.fx = null;
        else {
          need(typeof o.code === "string" && o.code.length < 4000 && /return/.test(o.code), "fx code is the GLSL body and returns the colour");
          const p = Array.isArray(o.params) ? o.params.slice(0, 4).map((v) => Math.min(1, Math.max(0, Number(v) || 0))) : [0.5, 0.5, 0.5, 0.5];
          while (p.length < 4) p.push(0.5);
          c.fx = { name: String(o.name ?? "Code"), code: o.code, params: p };
        }
        break;
      }
      case "frame": {
        // move, zoom and turn a picture: scale (1 = fill), x and y (-0.5..0.5 of the frame), rot (degrees)
        const c = clip(o.id);
        need(c.kind !== "audio", `${c.name} is a sound`);
        const tf = { ...(c.tf ?? {}) };
        if (o.scale != null) tf.scale = Math.min(4, Math.max(0.25, num(o.scale, "scale")));
        for (const k of ["x", "y"]) if (o[k] != null) tf[k] = Math.min(1, Math.max(-1, num(o[k], k)));
        if (o.rot != null) tf.rot = num(o.rot, "rot");
        c.tf = tf;
        break;
      }
      case "fix": {
        // quick fixes (src/studio/fixes.ts): crop {l,t,r,b} (0..0.95), flip {h,v}, mask {shape, x, y, w, h, rot,
        // feather, invert}, blend (a mode), opacity, reverse (with its own sound unless sound: false), and clean-ups:
        // stabilize, denoise, deflicker (pictures), noise (sound). null takes one off.
        const c = clip(o.id);
        const pic = c.kind !== "audio";
        const BLENDS = ["normal", "multiply", "screen", "overlay", "soft-light", "darken", "lighten", "difference", "add"];
        if (o.crop !== undefined) {
          need(pic, `${c.name} is a sound`);
          const k = {};
          for (const e of ["l", "t", "r", "b"]) if (o.crop?.[e]) k[e] = Math.min(0.95, Math.max(0, num(o.crop[e], `crop.${e}`)));
          c.crop = Object.keys(k).length ? k : undefined;
        }
        if (o.flip !== undefined) {
          need(pic, `${c.name} is a sound`);
          const f = typeof o.flip === "string" ? { h: o.flip.includes("h"), v: o.flip.includes("v") } : { h: !!o.flip?.h, v: !!o.flip?.v };
          c.flip = f.h || f.v ? { ...(f.h ? { h: true } : {}), ...(f.v ? { v: true } : {}) } : undefined;
        }
        if (o.mask !== undefined) {
          need(pic, `${c.name} is a sound`);
          need(o.mask === null || ["rect", "ellipse", "linear", "mirror"].includes(o.mask.shape), "mask.shape: rect, ellipse, linear or mirror");
          c.mask = o.mask ? { ...o.mask } : undefined;
        }
        if (o.blend !== undefined) {
          need(pic, `${c.name} is a sound`);
          need(o.blend === null || BLENDS.includes(o.blend), `blend: ${BLENDS.join(", ")}`);
          c.mode = o.blend && o.blend !== "normal" ? o.blend : undefined;
        }
        if (o.opacity !== undefined) c.opacity = o.opacity === null || o.opacity >= 1 ? undefined : Math.max(0, num(o.opacity, "opacity"));
        if (o.reverse !== undefined) {
          const all = [c];
          if (c.kind === "video" && o.sound !== false) for (const k of edit.clips) if (k.kind === "audio" && k.attach === c.id && k.film === c.film && Math.abs(k.start - c.start) < 2e-3 && Math.abs(k.dur - c.dur) < 2e-3) all.push(k);
          for (const k of all) k.reverse = o.reverse ? true : undefined;
        }
        const clean = { ...(c.clean ?? {}) };
        for (const k of pic ? ["stabilize", "denoise", "deflicker"] : ["noise"]) if (o[k] !== undefined) clean[k] = o[k] ? true : undefined;
        c.clean = Object.values(clean).some(Boolean) ? clean : undefined;
        break;
      }
      case "freeze": {
        // freeze frame: the shot's picture at `at` (cut seconds) held for dur (2 s) as a still of its own, put in there
        need(opts.freeze, "Freeze frames need the app running");
        const at = qf(num(o.at, "at"));
        const c = o.id ? clip(o.id) : edit.clips.find((x) => isMain(x) && x.kind === "video" && x.start <= at + 1e-6 && end(x) > at + 1e-6);
        need(c && c.kind === "video" && isMain(c) && c.start <= at + 1e-6 && end(c) > at + 1e-6, "No main-line shot at that time");
        const u = at - c.start;
        const t = warpSrcAt(c, c.reverse ? c.dur - u : u);
        const { src } = await opts.freeze(c.src, t);
        const dur = qf(Math.max(1 / FPS, o.dur ?? 2));
        splitAt(c, at);
        shiftMain(at, dur);
        const still = { id: uid(), track: c.track, kind: "still", film: c.film, src, in: qf(t), dur, start: at, name: `${c.name} · freeze` };
        edit.clips.push(still);
        o.result = still.id;
        break;
      }
      case "camera": {
        // a camera move on picture clips: a named one, or from (tf) and to (tf2) frames
        need(o.ids == null || Array.isArray(o.ids), "ids is a list of clip ids");
        const ids = o.ids ?? [o.id];
        let mv;
        if (o.name != null) {
          const k = String(o.name).toLowerCase();
          need(k in MOVES, `move name is one of ${Object.keys(MOVES).join(", ")}`);
          mv = MOVES[k];
        } else mv = { tf: o.from ?? undefined, tf2: o.to ?? undefined };
        for (const id of ids) {
          const c = clip(id);
          need(c.kind !== "audio", `${c.name} is a sound`);
          c.tf = mv.tf ? { ...mv.tf } : undefined;
          c.tf2 = mv.tf2 ? { ...mv.tf2 } : undefined;
        }
        break;
      }
      case "speed": {
        // play a shot faster or slower (0.1..8): its length changes, its own sound follows
        const c = clip(o.id);
        need(c.kind === "video", "speed works on shots");
        const own = edit.clips.filter((k) => k.attach === c.id && k.film === c.film && (k.kind === "audio" || k.alpha) && Math.abs(k.start - c.start) < 1e-3);
        if (o.curve !== undefined) {
          const pts = o.curve === null ? null : typeof o.curve === "string" ? CURVES[Object.keys(CURVES).find((k) => k.toLowerCase() === o.curve.toLowerCase())] : o.curve;
          need(pts === null || (Array.isArray(pts) && pts.length >= 2 && pts.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))), `curve: one of ${Object.keys(CURVES).join(", ")}, or [[x, speed], ...]`);
          applyCurve(c, pts, typeof o.curve === "string" ? o.curve : undefined);
          if (!pts) c.dur = qf(Math.max(1 / FPS, c.dur));
        } else {
          const v = Math.min(8, Math.max(0.1, num(o.speed, "speed")));
          const span = c.dur * (c.speed ?? 1);
          delete c.curve;
          c.speed = v === 1 ? undefined : v;
          const was = c.dur;
          c.dur = qf(Math.max(1 / FPS, span / v));
          scaleKeys(c, c.dur / was);
        }
        if (o.keepPitch !== undefined) c.keepPitch = !!o.keepPitch || undefined;
        for (const k of own) ((k.speed = c.speed), (k.dur = c.dur), (k.curve = c.curve && structuredClone(c.curve)), (k.keepPitch = c.keepPitch));
        if (c.xin) c.xin = { ...c.xin, dur: Math.min(c.xin.dur, c.dur) };
        break;
      }
      case "key": {
        // a keyframe on one setting of a clip, at t seconds from its start
        const c = clip(o.id ?? o.clip);
        need(typeof o.prop === "string" && /^(tf\.(scale|x|y|rot)|opacity|gain|grade\.\w+|fx\.(a|b|cc|d)|crop\.\w+|mask\.\w+)$/.test(o.prop), "prop: tf.scale, tf.x, tf.y, tf.rot, opacity, gain, grade.<name>, fx.a..d crop.<edge> or mask.<field>");
        const t = Math.min(c.dur, Math.max(0, num(o.t, "t")));
        need(!(o.prop === "gain") || c.kind === "audio", "gain keys go on sound clips");
        need(o.ease == null || ["linear", "ease", "in", "out"].includes(o.ease), "ease: linear, ease, in or out");
        if (o.value === null) removeKey(c, o.prop, t);
        else setKey(c, o.prop, qf(t), num(o.value, "value"), o.ease ?? undefined);
        break;
      }
      case "transition": {
        // how a main-line shot comes in from the one before: dissolve, black, white (dips), or none
        const c = clip(o.id);
        need(isMain(c), "transitions are on main-line shots");
        if (o.kind == null || o.kind === "none" || o.kind === "cut") delete c.xin;
        else {
          need(XIN.includes(o.kind), `transition kind is one of ${XIN.join(", ")}, or none`);
          c.xin = { kind: o.kind, dur: Math.min(c.dur, Math.max(0.05, o.dur != null ? num(o.dur, "dur") : 0.4)) };
        }
        break;
      }
      case "text": {
        // a text card on a picture layer: at, dur, value; size (% of the frame's height), x and y (0..1), mono, color, track (em), lead, font (a font file), ink: invert
        need(typeof o.value === "string" && o.value.trim(), "text needs a value");
        const at = qf(Math.max(0, num(o.at ?? 0, "at"))),
          dur = qf(Math.max(1 / FPS, num(o.dur ?? 2, "dur")));
        if (o.track) need(trackOf(o.track).kind === "video", "text goes on a picture track");
        let t = o.track ? trackOf(o.track) : edit.tracks.find((x) => x.kind === "video" && !isMain({ track: x.id }) && !edit.clips.some((c) => c.track === x.id && c.start < at + dur && end(c) > at));
        if (!t) t = newTrack("video", "Text");
        const text = { value: o.value };
        for (const k of ["size", "x", "y", "weight", "track", "lead"]) if (o[k] != null) text[k] = num(o[k], k);
        if (o.font != null) text.font = String(o.font);
        if (o.ink === "invert") text.ink = "invert";
        if (o.mono != null) text.mono = !!o.mono;
        if (o.color != null) text.color = String(o.color);
        if (o.align != null) text.align = o.align;
        edit.clips.push({ id: uid(), track: t.id, kind: "text", film: "", src: "", name: o.value.split("\n")[0], in: 0, start: at, dur, text, fadeIn: 0.15, fadeOut: 0.15 });
        break;
      }
      case "note": {
        // a comment pinned to a moment (and a spot on the picture)
        need(typeof o.text === "string" && o.text.trim(), "note needs text");
        const n = { id: `n${uid()}`, t: Math.max(0, num(o.t ?? o.at ?? 0, "t")), text: o.text.trim(), by: o.by === "you" ? "you" : "claude", at: Date.now() };
        if (o.x != null) n.x = Math.min(1, Math.max(0, num(o.x, "x")));
        if (o.y != null) n.y = Math.min(1, Math.max(0, num(o.y, "y")));
        if (Array.isArray(o.path)) n.path = o.path.filter(Array.isArray).map((s) => s.map(Number).filter(Number.isFinite));
        (edit.notes ??= []).push(n);
        o.result = n.id;
        break;
      }
      case "note-done": {
        const n = (edit.notes ?? []).find((x) => x.id === o.id);
        need(n, `No comment ${o.id}. The summary lists them under notes.`);
        if (o.done === false) delete n.done;
        else n.done = true;
        // a drawing (src/draw) is answered: no longer pending
        if (n.status) n.done ? (n.status = "done") : (n.status = "pending");
        if (o.reply != null) n.reply = String(o.reply).slice(0, 400);
        break;
      }
      case "note-remove": {
        need((edit.notes ?? []).some((x) => x.id === o.id), `No comment ${o.id}`);
        edit.notes = edit.notes.filter((x) => x.id !== o.id);
        break;
      }
      case "sounds": {
        need(Array.isArray(o.ids) && o.ids.length, "sounds needs ids: the sound clips to take apart");
        need(opts.peaks, "No waveforms here");
        const made = [];
        for (const c of o.ids.map(clip)) {
          need(c.kind === "audio", `${c.id} is not a sound clip`);
          const p = await opts.peaks(c.film);
          const arr = p?.[c.stem === "vocals" ? "voice" : c.stem || "mix"] ?? p?.mix;
          need(Array.isArray(arr), `The waveform of ${c.film} is not there yet`);
          const rate = p.rate || 100;
          const sp = c.speed ?? 1;
          const len = c.dur * sp;
          const floor = 255 * 0.01 / (c.gain ?? 1);
          const runs = [];
          let open = -1;
          const i1 = Math.min(arr.length, Math.ceil((c.in + len) * rate));
          for (let i = Math.max(0, Math.floor(c.in * rate)); i < i1; i++) {
            const on = arr[i] > floor;
            if (on && open < 0) open = i;
            if (!on && open >= 0) runs.push([open, i]), (open = -1);
          }
          if (open >= 0) runs.push([open, i1]);
          const merged = [];
          for (const r of runs) {
            const last = merged.at(-1);
            if (last && (r[0] - last[1]) / rate < 0.25) last[1] = r[1];
            else merged.push([...r]);
          }
          const parts = merged.filter(([a, b]) => (b - a) / rate >= 0.06).map(([a, b]) => [Math.max(c.in, a / rate - 0.04), Math.min(c.in + len, b / rate + 0.04)]);
          if (!parts.length || (parts.length === 1 && parts[0][1] - parts[0][0] > len - 0.1)) {
            made.push(c.id);
            continue;
          }
          // the tagger names effects and music; on the voice it guesses wildly, so voice pieces keep the clip's name
          const sfx = c.stem === "voice" || c.stem === "vocals" ? [] : ((await manifestOf(c.film))?.sfx ?? []);
          const named = (a, b) => {
            let best = null;
            for (const x of sfx) {
              const ov = (Math.min(b, x.t + x.d) - Math.max(a, x.t)) * (x.stem === c.stem ? 1.5 : 1);
              if (ov > 0.05 && (!best || ov > best.o)) best = { name: x.name, o: ov };
            }
            return best?.name;
          };
          edit.clips = edit.clips.filter((k) => k.id !== c.id);
          parts.forEach(([a, b], i) => {
            const n = { ...JSON.parse(JSON.stringify(c)), id: uid() };
            n.in = a;
            n.dur = qf(Math.max(1 / FPS, (b - a) / sp));
            n.start = qf(c.start + (a - c.in) / sp);
            n.fadeIn = 0.01;
            n.fadeOut = 0.02;
            n.name = named(a, b) ?? `${c.name} ${i + 1}`;
            delete n.xin;
            edit.clips.push(n);
            made.push(n.id);
          });
        }
        o.result = made;
        break;
      }
      case "split": {
        const at = qf(num(o.at, "at"));
        const targets = (o.ids ? o.ids.map(clip) : edit.clips).filter((c) => c.start + 1 / FPS < at && end(c) - 1 / FPS > at);
        need(targets.length, `Nothing to split at ${at}s`);
        for (const c of targets) splitAt(c, at);
        break;
      }
      case "ripple": {
        const at = num(o.at, "at"),
          by = num(o.by, "by");
        for (const c of edit.clips) if (c.start >= at - 1e-6 && (!o.tracks || o.tracks.includes(c.track))) c.start = qf(Math.max(0, c.start + by));
        break;
      }
      case "track": {
        if (o.add) {
          need(["video", "audio"].includes(o.add.kind), "track add needs kind: video or audio");
          o.result = newTrack(o.add.kind, o.add.name, o.add.stem).id;
          break;
        }
        const t = trackOf(o.id);
        if (o.name != null) t.name = String(o.name);
        if (o.mute != null) t.mute = !!o.mute;
        if (o.solo != null) t.solo = !!o.solo;
        if (o.gainDb != null) t.gain = 10 ** (num(o.gainDb, "gainDb") / 20);
        break;
      }
      case "order": {
        // the main line in this order (from the board: shots dragged into a new order); the rest keep theirs, after
        need(Array.isArray(o.ids) && o.ids.length, "order needs ids");
        const m = mainOf(edit);
        const ms = edit.clips.filter((c) => c.track === m).sort((a, b) => a.start - b.start);
        const rank = (c) => (o.ids.indexOf(c.id) < 0 ? 1e9 + ms.indexOf(c) : o.ids.indexOf(c.id));
        const want = [...ms].sort((a, b) => rank(a) - rank(b));
        const was = new Map(ms.map((c) => [c.id, c.start]));
        let t = 0;
        for (const c of want) {
          const d = t - was.get(c.id);
          c.start = t;
          for (const k of edit.clips) if (k.attach === c.id && k.track !== m) k.start = Math.max(0, k.start + d);
          t += c.dur;
        }
        break;
      }
      case "library": {
        // a piece put in this film's Media (dropped on its section on the board): kept, not placed in the cut
        const pc = o.piece;
        need(pc && typeof pc.film === "string" && typeof pc.name === "string", "piece");
        const keep = { kind: pc.kind, film: pc.film, name: String(pc.name).slice(0, 80), in: Number(pc.in) || 0, dur: Number(pc.dur) || 0, src: String(pc.src ?? pc.film), ...(pc.stem ? { stem: pc.stem } : {}), ...(pc.thumb ? { thumb: pc.thumb } : {}) };
        const same = (x) => x.film === keep.film && x.src === keep.src && (x.stem ?? "") === (keep.stem ?? "") && Math.abs(x.in - keep.in) < 0.05 && Math.abs(x.dur - keep.dur) < 0.05;
        edit.library = [...(edit.library ?? []).filter((x) => !same(x)), keep];
        break;
      }
      case "name": {
        // the cut's own name (a new film: "Morning run, v1")
        need(typeof o.name === "string" && o.name.trim(), "name");
        edit.name = o.name.trim().slice(0, 80);
        break;
      }
      case "captions": {
        // live captions: drawn from the words of what plays, so they follow every change to the cut
        edit.captions = { ...(edit.captions ?? {}), on: o.on !== false, words: Math.max(1, Math.min(4, Number(o.words) || edit.captions?.words || 2)) };
        if (o.look && typeof o.look === "object") edit.captions.look = o.look;
        break;
      }
      case "magnetic": {
        // keep storyline clips together (on) or let them sit anywhere with gaps (off); on closes the gaps
        if (o.on === false) edit.magnetic = false;
        else {
          delete edit.magnetic;
          pack(edit, true);
        }
        break;
      }
      case "gap": {
        need(!isMagnetic(edit), "The main line is magnetic: it has no gaps");
        need(closeGap(edit, num(o.at, "at")), `No gap on the main line at ${o.at}s (the summary lists gaps)`);
        break;
      }
      case "clear": {
        // an empty cut, its tracks kept: the start of a new film made from other films' shots
        edit.clips = [];
        break;
      }
      case "reset": {
        const d = defaultEdit(edit.film, await manifestOf(edit.film));
        edit.tracks = d.tracks;
        edit.clips = d.clips;
        edit.main = d.main;
        break;
      }
      default:
        throw new OpError(`Unknown op ${o.op}: add, remove, move, trim, set, split, ripple, track, reset, cut, stack, take, keep, look, match, fx, frame, camera, speed, transition, text, name, clear, order, note, note-done, note-remove, magnetic, gap, captions, sounds, library, key`);
    }
  }
  // a cut started empty (a new film) keeps only the sound lanes its shots brought
  if (ops.some((o) => o?.op === "clear")) edit.tracks = edit.tracks.filter((t) => t.kind !== "audio" || edit.clips.some((c) => c.track === t.id));
  pack(edit);
  liftLayers(edit);
  edit.touched = true;
  edit.length = Math.max(1, ...edit.clips.map(end));
  return edit;
}
