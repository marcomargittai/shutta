/**
 * What the picture shows at a moment of a cut, as a plan the viewer and the export both draw from: each visible
 * picture clip (bottom layer first) with the time in its source and how strongly it shows. Main-line transitions
 * play out at the head of the incoming clip, the outgoing clip running on past its out point.
 */
import { end, type Clip, type Edit } from "./model";
import { tfAt, type Transform } from "./gl";
import { breakdown } from "./media";
import { resolveAt, srcAt } from "../../electron/warp.mjs";

type Word = { t: number; d: number; text: string };
type Chunk = { a: number; b: number; text: string; /** each word's start */ ts: number[] };
const chunked = new WeakMap<Word[], Map<number, Chunk[]>>();
/** A film's words in groups of at most n: a group also ends at a sentence end, a comma or a pause. */
function chunks(words: Word[], n: number): Chunk[] {
  let byN = chunked.get(words);
  if (!byN) chunked.set(words, (byN = new Map()));
  const known = byN.get(n);
  if (known) return known;
  const out: Chunk[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    const last = cur[cur.length - 1];
    out.push({ a: cur[0].t, b: last.t + last.d, text: cur.map((w) => w.text.trim()).join(" "), ts: cur.map((w) => w.t) });
    cur = [];
  };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (cur.length && prev && w.t - (prev.t + prev.d) > 0.3) flush();
    cur.push(w);
    if (cur.length >= n || /[.,!?;:]$/.test(w.text.trim())) flush();
  });
  flush();
  // a group stays up until the next one starts when the gap is short, so the words do not flicker
  out.forEach((c, i) => {
    const next = out[i + 1];
    if (next && next.a - c.b < 0.35) c.b = next.a;
  });
  byN.set(n, out);
  return out;
}

/** A caption's own key, for corrections by hand: the film and the moment (film seconds) its words start. */
export const captionKey = (film: string, a: number) => `${film}@${a.toFixed(2)}`;

/** The live caption at t: the words the playing main-line shot says right now, as a text clip. key: captionKey;
 * said: its words as heard (before a correction). */
export function caption(e: Edit, t: number, main?: string): (Clip & { key: string; said: string }) | null {
  const cap = e.captions;
  if (!cap?.on || !main) return null;
  const c = e.clips.find((x) => x.track === main && x.kind === "video" && x.start <= t + 1e-6 && end(x) > t + 1e-6);
  if (!c) return null;
  // only what is heard: a shot whose own sound is turned down (b-roll in a montage) gets no caption
  const own = e.clips.find((x) => x.attach === c.id && x.kind === "audio" && x.film === c.film);
  const muted = e.tracks.find((x) => x.id === own?.track)?.mute;
  if (own && ((own.gain ?? 1) < 0.3 || muted)) return null;
  const words = breakdown(c.film).manifest?.words as Word[] | undefined;
  if (!words?.length) return null;
  const st = srcAt(c, t - c.start);
  const list = chunks(words, Math.max(1, cap.words ?? 2));
  const k = list.findIndex((x) => x.a <= st && x.b > st);
  if (k < 0) return null;
  const ch = list[k];
  // a group cut into by the shot's own in or out point still shows, only while the shot plays
  const said = ch.text.replace(/[.,!?;:]+$/, "");
  const key = captionKey(c.film, ch.a);
  const fix = cap.fix?.[key];
  const value = fix?.text ?? said;
  if (!value.trim()) return null; // a caption cleared by hand stays off
  // the word being said, for a look that highlights it (only while the words are as heard, or as many)
  let hlAt = -1;
  if (cap.look?.hl && value.split(" ").length === ch.ts.length) for (let i = 0; i < ch.ts.length; i++) if (ch.ts[i] <= st + 1e-3) hlAt = i;
  return {
    key,
    said,
    id: `cap:${c.film}:${k}`,
    track: "captions",
    kind: "text",
    film: "",
    src: "",
    name: value,
    in: 0,
    start: t,
    dur: 1,
    text: { value, size: 5.2, weight: 700, y: 0.72, caps: false, ...cap.look, ...(hlAt >= 0 ? { hlAt } : {}), ...(fix?.y != null ? { y: fix.y } : {}) },
  } as Clip & { key: string; said: string };
}

export type Shot = { c: Clip; want: number; opacity: number; key: string; white?: boolean; tf?: Transform };

const ease = (u: number) => u * u * (3 - 2 * u);

export function plan(e: Edit, t: number, main?: string): Shot[] {
  const out: Shot[] = [];
  // words are always on top of pictures, whatever layer they are on: a caption is never hidden behind a shot
  const words: Shot[] = [];
  const vids = e.tracks.filter((x) => x.kind === "video" && !x.mute);
  // bottom first: the last picture track is drawn first, the first one on top
  for (let ti = vids.length - 1; ti >= 0; ti--) {
    const tr = vids[ti];
    const cs = e.clips.filter((c) => c.track === tr.id && c.kind !== "audio" && !c.off).sort((a, b) => a.start - b.start);
    const i = cs.findIndex((c) => c.start <= t + 1e-6 && end(c) > t + 1e-6);
    if (i < 0) continue;
    const c = cs[i];
    const u = t - c.start;
    const slot = (n: number) => `${tr.id}:${n % 2}`;
    // keyframes: the clip as it is at this moment (its frame, colour, dials, opacity); a speed curve: where in its source
    const shot = (x: Clip, at: number, opacity: number, k: number): Shot => {
      const r = resolveAt(x, at);
      return { c: r, want: srcAt(x, at), opacity: opacity * Math.max(0, Math.min(1, r.opacity ?? 1)), key: slot(k), tf: tfAt(r.tf, r.tf2, Math.min(1, Math.max(0, at / x.dur))) };
    };
    const fade = env(c, u);
    const x = tr.id === main ? c.xin : undefined;
    const prev = cs[i - 1];
    if (x && x.dur > 0 && u < x.dur && prev && Math.abs(end(prev) - c.start) < 1e-3) {
      const p = ease(u / x.dur);
      // the outgoing clip runs on past its out point, as faded as it ended
      const tail = shot(prev, prev.dur + u, env(prev, prev.dur - 1e-4), i - 1);
      if (x.kind === "dissolve") out.push(tail, shot(c, u, p * fade, i));
      else {
        // dip: the outgoing clip goes to black (or white) by halfway, the incoming one comes out of it
        if (p < 0.5) out.push({ ...tail, opacity: 1 - p * 2 });
        else out.push(shot(c, u, (p - 0.5) * 2 * fade, i));
        if (x.kind === "white") out.push({ c, want: 0, opacity: 1 - Math.abs(p - 0.5) * 2, key: "white", white: true });
      }
      continue;
    }
    (c.kind === "text" ? words : out).push(shot(c, u, fade, i));
  }
  const cap = caption(e, t, main);
  if (cap) words.push({ c: cap, want: 0, opacity: 1, key: "captions" });
  return [...out, ...words];
}

/** A picture clip's own fades (in and out, from and to what is under it). */
function env(c: Clip, u: number) {
  let v = 1;
  if (c.fadeIn && u < c.fadeIn) v *= ease(Math.max(0, u / c.fadeIn));
  if (c.fadeOut && u > c.dur - c.fadeOut) v *= ease(Math.max(0, (c.dur - u) / c.fadeOut));
  return v;
}
