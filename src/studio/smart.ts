/**
 * The Studio's smart tools (round 3, items 3, 6 and 7): the maths and the server calls, no UI.
 * - Edit with AI on a part of a clip: which accepted models can take a video in (`editModels`).
 * - Auto reframe: the subject of each shot found by Apple Vision (electron/track.swift through /api/studio/smart/track)
 *   and written as a keyframed pan of the picture inside the clip's frame (`keys["tf.px"]`, `keys["tf.py"]`, electron/warp.mjs), so it stays editable.
 * - Camera tracking: one picked thing followed, and a layer or text card that follows it (keys on the follower).
 * - Relight: a code layer (gl.ts CodeFx) with four dials, drawn live by the compositor in the viewer and the export.
 * - Smooth slow motion: a clip slower than 1x plays a copy with new frames in between (ffmpeg minterpolate), `smooth`.
 */
import { MODELS, type Model } from "../make";
import { resolveAt, setKey } from "../../electron/warp.mjs";
import type { CodeFx, Transform } from "./gl";
import { breakdown } from "./media";
import { end, speedOf, type Clip, type Edit } from "./model";

const post = async <T,>(path: string, body: object): Promise<T> => {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error || `The Studio answered ${r.status}`);
  return j;
};

// ---------- Edit with AI ----------

/** A model that can change a video: `edit` ones take the video and a prompt; `remake` ones take it as a reference. */
export type EditModel = Model & { role: string; how: "edit" | "remake" };
/** Not for changing a picture: lip sync, motion copying, upscaling, background removal. */
const NOT_EDIT = /lipsync|lip-sync|motion-control|act-two|upscale|background-removal|omnihuman|aurora|avatar|fabric/;
/**
 * Video models ElevenLabs takes on this key (src/make.ts loadAccepted keeps MODELS to those) that take a video in:
 * proper edit models first (they change what you ask and keep the rest), then models that use a video as a reference.
 */
export function editModels(): EditModel[] {
  const out: EditModel[] = [];
  for (const m of MODELS.video) {
    if (NOT_EDIT.test(m.id) || (m as { by?: string }).by === "higgsfield") continue;
    const refs = m.refs ?? [];
    const role = refs.find((r) => r === "video" || r === "source_video") ?? refs.find((r) => r === "reference_videos");
    if (!role) continue;
    const how = /edit|retake|aleph|recast/.test(m.id) || role === "video" || role === "source_video" ? "edit" : "remake";
    out.push({ ...m, role, how });
  }
  return out.sort((a, b) => Number(b.how === "edit") - Number(a.how === "edit"));
}
/** What a model is told: an edit model gets the words as they are; a reference model is asked to keep the shot. */
export const editPrompt = (m: EditModel, text: string) =>
  m.how === "edit" ? text.trim() : `Recreate the reference video exactly (the same shot, framing, timing, camera and people), changing only this: ${text.trim()}`;
/** The length a model is asked for: the stretch's, rounded up to one it offers. */
export function editParams(m: EditModel, secs: number, aspect: number): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const p of m.params ?? []) {
    if ((p.name === "duration_secs" || p.name === "duration") && p.options?.length) {
      const opts = p.options.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
      out[p.name] = opts.find((o) => o >= secs - 0.05) ?? opts[opts.length - 1];
    }
    if (p.name === "aspect_ratio" && p.options?.length) {
      const named = p.options.map(String).filter((o) => /^\d+:\d+$/.test(o));
      const near = named.sort((a, b) => Math.abs(Math.log(ratioOf(a) / aspect)) - Math.abs(Math.log(ratioOf(b) / aspect)))[0];
      if (near) out[p.name] = near;
    }
    if (p.name === "generate_audio") out[p.name] = false; // the clip keeps its own sound; the take is picture only
  }
  return out;
}
const ratioOf = (a: string) => {
  const [w, h] = a.split(":").map(Number);
  return w / h;
};
/** A stretch of a film as its own mp4, to send to the model (made once, kept in <film>-studio/ai/). */
export const excerpt = (film: string, a: number, dur: number) => post<{ src: string }>("/api/studio/smart/excerpt", { film, in: a, dur }).then((j) => j.src);

// ---------- where the subject is ----------

export type Pt = { t: number; x: number; y: number; w: number; h: number; c: number; k: string };
/** The subject (or a picked box) over `dur` source seconds of a film from `a`, fps times a second. */
export const trackFilm = (film: string, a: number, dur: number, box?: { x: number; y: number; w: number; h: number }, fps?: number) =>
  post<{ points: Pt[] }>("/api/studio/smart/track", { film, in: a, dur, box, fps }).then((j) => j.points);

/** How a source picture covers the frame (gl.ts: cover, then the clip's scale): its size in frame units. */
export function coverOf(frame: [number, number], src: [number, number]) {
  const fa = frame[0] / frame[1],
    sa = src[0] / src[1];
  return { sx: Math.max(1, sa / fa), sy: Math.max(1, fa / sa) };
}
/** Where a point of the source picture (0..1 from the top left) lands in the frame (0..1 from the top left). */
export function toFrame(p: { x: number; y: number }, tf: Transform | undefined, cov: { sx: number; sy: number }) {
  const k = tf?.scale ?? 1;
  return { x: 0.5 + (p.x - 0.5) * cov.sx * k + (tf?.x ?? 0) + (tf?.px ?? 0), y: 0.5 + (p.y - 0.5) * cov.sy * k + (tf?.y ?? 0) + (tf?.py ?? 0) };
}
/** The other way: which point of the source picture shows at a point of the frame. */
export function toSource(p: { x: number; y: number }, tf: Transform | undefined, cov: { sx: number; sy: number }) {
  const k = tf?.scale ?? 1;
  return { x: 0.5 + (p.x - 0.5 - (tf?.x ?? 0) - (tf?.px ?? 0)) / (cov.sx * k), y: 0.5 + (p.y - 0.5 - (tf?.y ?? 0) - (tf?.py ?? 0)) / (cov.sy * k) };
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** A moving average over n points each side, so a frame that follows a subject glides instead of jittering. */
function steady(v: number[], n: number) {
  return v.map((_, i) => {
    let s = 0,
      k = 0;
    for (let j = Math.max(0, i - n); j <= Math.min(v.length - 1, i + n); j++) (s += v[j]), k++;
    return s / k;
  });
}
/** The source size of a clip's film, when its breakdown knows it. */
export function srcSize(c: Clip): [number, number] | null {
  const m = breakdown(c.film).manifest;
  return m?.w && m?.h ? [m.w, m.h] : null;
}

// ---------- Auto reframe ----------

/** Which clips a reframe moves: pictures from films (not text, cut-outs or stills). */
export const reframable = (c: Clip) => c.kind === "video" && !c.alpha && !!c.film;

/**
 * Frame one clip on its subject for a frame of `frame` (w, h): the subject's centre, steadied, kept in the middle
 * where the picture allows. Writes keys on tf.px and tf.py, the pan inside the frame (two a second, eased) when the subject moves, else one
 * still position. The clip's own scale stays. Returns false when the clip has nothing to go on.
 */
export async function reframeClip(c: Clip, frame: [number, number]) {
  const size = srcSize(c);
  if (!size) return false;
  const span = c.dur * speedOf(c);
  const pts = await trackFilm(c.film, c.in, Math.max(0.1, span), undefined, 4);
  if (!pts.length) return false;
  const cov = coverOf(frame, size);
  const k = c.tf?.scale ?? 1;
  const mx = Math.max(0, ((cov.sx - 1) * k) / 2),
    my = Math.max(0, ((cov.sy - 1) * k) / 2);
  // where nothing was found, the last place something was (else the middle)
  let lx = 0.5,
    ly = 0.5;
  const cx = pts.map((p) => (p.k === "none" ? lx : (lx = p.x + p.w / 2)));
  const cy = pts.map((p) => (p.k === "none" ? ly : (ly = p.y + p.h * (p.k === "person" ? 0.35 : 0.5)))); // a person: frame the head and shoulders
  const sx = steady(cx, 3),
    sy = steady(cy, 3);
  const xs = sx.map((x) => clamp(-(x - 0.5) * cov.sx * k, -mx, mx)),
    ys = sy.map((y) => clamp(-(y - 0.5) * cov.sy * k, -my, my));
  const at = pts.map((p) => clamp((p.t - c.in) / speedOf(c), 0, c.dur));
  delete c.tf2;
  if (c.keys) {
    delete c.keys["tf.px"];
    delete c.keys["tf.py"];
  }
  const moves = Math.max(...xs) - Math.min(...xs) > 0.02 || Math.max(...ys) - Math.min(...ys) > 0.02;
  if (!moves) {
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    c.tf = { ...(c.tf ?? {}), px: +mean(xs).toFixed(4), py: +mean(ys).toFixed(4) };
    return true;
  }
  c.tf = { ...(c.tf ?? {}), px: xs[0], py: ys[0] };
  let lastT = -1;
  at.forEach((t, i) => {
    if (i && i < at.length - 1 && t - lastT < 0.5) return;
    lastT = t;
    setKey(c, "tf.px", +t.toFixed(3), +xs[i].toFixed(4), "ease");
    setKey(c, "tf.py", +t.toFixed(3), +ys[i].toFixed(4), "ease");
  });
  return true;
}

/** A copy of a cut in another frame shape with every shot framed on its subject. progress(done, of). */
export async function reframeEdit(src: Edit, size: [number, number], progress: (done: number, of: number) => void) {
  const e = JSON.parse(JSON.stringify(src)) as Edit;
  e.size = size;
  const frame: [number, number] = size[0] >= size[1] ? [Math.round((1080 * size[0]) / size[1]), 1080] : [1080, Math.round((1080 * size[1]) / size[0])];
  const todo = e.clips.filter(reframable);
  let done = 0,
    moved = 0;
  progress(0, todo.length);
  // a few at a time: Vision is quick, the waiting is reading the films
  const queue = [...todo];
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        if (await reframeClip(c, frame).catch(() => false)) moved++;
        progress(++done, todo.length);
      }
    }),
  );
  return { edit: e, moved, of: todo.length };
}

// ---------- Camera tracking ----------

/** A tracked subject: where it is in the frame (0..1 from the top left) at timeline seconds, from a picked clip. */
export type Path = { clip: string; pts: { t: number; x: number; y: number; w: number; h: number }[] };

/**
 * Follow the box picked on the frame (frame units, 0..1 from the top left) in clip c from the timeline moment `at` to
 * the clip's end: Apple Vision follows it in the source, and each point is put back into the frame through the clip's
 * own frame at that moment (its keys too), so the follower goes where the subject is seen.
 */
export async function trackPicked(c: Clip, at: number, box: { x: number; y: number; w: number; h: number }, frame: [number, number]): Promise<Path> {
  const size = srcSize(c);
  if (!size) throw new Error("This clip's picture size is not known yet: wait for its breakdown");
  const cov = coverOf(frame, size);
  const u0 = clamp(at - c.start, 0, c.dur);
  const tf0 = resolveAt(c, u0).tf;
  const a = toSource({ x: box.x, y: box.y }, tf0, cov),
    b = toSource({ x: box.x + box.w, y: box.y + box.h }, tf0, cov);
  const sbox = { x: clamp(Math.min(a.x, b.x), 0, 1), y: clamp(Math.min(a.y, b.y), 0, 1), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  const from = c.in + u0 * speedOf(c);
  const span = (c.dur - u0) * speedOf(c);
  if (span < 0.1) throw new Error("Put the playhead earlier in the clip: there is nothing left of it to follow");
  const pts = await trackFilm(c.film, from, span, sbox, 15);
  return {
    clip: c.id,
    pts: pts.map((p) => {
      const u = clamp((p.t - c.in) / speedOf(c), 0, c.dur);
      const tf = resolveAt(c, u).tf;
      const tl = toFrame({ x: p.x, y: p.y }, tf, cov),
        br = toFrame({ x: p.x + p.w, y: p.y + p.h }, tf, cov);
      return { t: c.start + u, x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y };
    }),
  };
}

/**
 * Make clip f follow a tracked path: keys on its position (tf.x, tf.y) from where it is now, moved by as much as the
 * subject moves (so it keeps its place beside the subject). Keys every 1/10 s where the clip and the path overlap.
 */
export function follow(f: Clip, path: Path) {
  const pts = path.pts.filter((p) => p.t >= f.start - 1e-3 && p.t <= end(f) + 1e-3);
  if (pts.length < 2) return false;
  const p0 = pts[0];
  const base = resolveAt(f, p0.t - f.start).tf ?? {};
  const bx = base.x ?? 0,
    by = base.y ?? 0;
  delete f.tf2;
  if (f.keys) {
    delete f.keys["tf.x"];
    delete f.keys["tf.y"];
  }
  let last = -1;
  pts.forEach((p, i) => {
    const t = p.t - f.start;
    if (i && i < pts.length - 1 && t - last < 0.1) return;
    last = t;
    const cx = p.x + p.w / 2 - (p0.x + p0.w / 2),
      cy = p.y + p.h / 2 - (p0.y + p0.h / 2);
    setKey(f, "tf.x", +t.toFixed(3), +(bx + cx).toFixed(4), "linear");
    setKey(f, "tf.y", +t.toFixed(3), +(by + cy).toFixed(4), "linear");
  });
  return true;
}

// ---------- Relight ----------

/**
 * Relight as a code layer: a soft light from one side (a: direction, 0..1 round the frame, 0.375 is the top left),
 * b: softness, cc: warmth (cool to warm), d: strength. The side away from the light falls off; nothing clips.
 */
export const RELIGHT: CodeFx = {
  name: "Relight",
  params: [0.375, 0.5, 0.6, 0.5],
  code: `float ang = a * 6.28318;
  vec2 dir = vec2(cos(ang), sin(ang));
  float side = dot(uv - 0.5, dir) * 2.0;
  float m = clamp(0.5 + side / mix(0.5, 2.6, b), 0.0, 1.0);
  m = m * m * (3.0 - 2.0 * m);
  float s = d * 1.4;
  vec3 tintc = mix(vec3(0.82, 0.94, 1.16), vec3(1.18, 1.0, 0.76), cc);
  vec3 lit = c * mix(1.0 - 0.5 * s, 1.0 + 0.55 * s, m);
  lit *= mix(vec3(1.0), tintc, clamp(s * (0.3 + 0.7 * m), 0.0, 1.0));
  return lit / (1.0 + max(lit - 1.0, vec3(0.0)));`,
};
export const isRelight = (fx?: CodeFx | null) => fx?.name === "Relight";

// ---------- Smooth slow motion ----------

/** A smooth copy of a stretch of a film: source seconds [in, in + dur * speed] slowed to `speed`, playing at 1x. */
export type Smooth = { src: string; in: number; dur: number; speed: number };
/**
 * Where a clip with smooth slow motion plays from at source second `want`: its smooth copy and the second in it, when
 * the copy covers that moment at the clip's speed (a trimmed or split clip still uses it); else null (the film).
 */
export function smoothAt(c: Clip, want: number): { file: string; t: number } | null {
  const s = c.smooth;
  if (!s || c.curve || Math.abs(speedOf(c) - s.speed) > 1e-3) return null;
  const t = (want - s.in) / s.speed;
  if (t < -0.05 || t > s.dur + 0.05) return null;
  return { file: s.src, t: clamp(t, 0, s.dur) };
}
/** Ask for (start: make) the smooth copy of a clip's stretch: { state, src?, progress? }. */
export const smoothCopy = (c: Clip, start: boolean) =>
  post<{ state: "done" | "running" | "error" | "idle"; src?: string; progress?: number; error?: string }>("/api/studio/smart/smooth", { film: c.film, in: c.in, dur: c.dur * speedOf(c), speed: speedOf(c), start });
