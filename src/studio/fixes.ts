/**
 * Quick fixes on a clip. Drawn by the compositor (gl.ts), the same in the viewer and the export: crop, flip, a mask,
 * a blend mode and opacity. Made by ffmpeg as a processed copy (electron/quickfix.mjs): reverse, stabilize, reduce
 * image noise, remove flicker, and for sound noise reduction and reverse. A processed copy covers the clip's stretch
 * of its source widened to whole 5 s steps (so a small trim keeps it), lives in <film>-studio/fix/, and stands in for
 * the clip's own file once it is there (`played`): until then the clip plays as it is, with a ring on it.
 */
import type { Crop, Layer } from "./gl";
import { speedOf, type Clip, type Edit } from "./model";

const GRID = 5;

/** The processing a clip asks for, in a fixed order (the server's own list matches). */
export function tagsOf(c: Clip): string[] {
  const k = c.clean ?? {};
  const t: string[] = [];
  const pic = c.kind === "video" && !c.alpha;
  if (pic && k.stabilize) t.push("stab");
  if (pic && k.denoise) t.push("dn");
  if (pic && k.deflicker) t.push("dfl");
  if (c.kind === "audio" && k.noise) t.push("nr");
  if ((pic || c.kind === "audio") && c.reverse) t.push("rev");
  return t;
}

type Want = { key: string; src: string; a: number; b: number; tags: string[]; kind: "video" | "audio" };
/** What processed copy a clip needs, or null. */
export function wantOf(c: Clip): Want | null {
  const tags = tagsOf(c);
  if (!tags.length) return null;
  const src = c.src || c.film;
  if (!src) return null;
  const a = Math.max(0, Math.floor(c.in / GRID) * GRID);
  const b = Math.max(a + GRID, Math.ceil((c.in + c.dur * speedOf(c) - 1e-3) / GRID) * GRID);
  const kind = c.kind === "audio" ? "audio" : "video";
  return { key: `${src}|${a}|${b}|${tags.join("-")}|${kind}`, src, a, b, tags, kind };
}

type State = { state: "running" | "ready" | "error"; progress: number; src?: string; b?: number; error?: string };
const known = new Map<string, State>();
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
/** Hear about processed copies starting, moving on and arriving. */
export function onFixes(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}

const post = (body: unknown) =>
  fetch("/api/studio/fix", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify(body) }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Could not process it");
    return j as { state: "running" | "ready"; progress?: number; src?: string; b?: number };
  });

/** Ask for a processed copy (once), and keep asking how far it is until it is there. */
function request(w: Want) {
  if (known.has(w.key)) return known.get(w.key)!;
  const s: State = { state: "running", progress: 0 };
  known.set(w.key, s);
  const ask = async () => {
    try {
      const j = await post({ src: w.src, a: w.a, b: w.b, tags: w.tags, kind: w.kind });
      s.progress = j.progress ?? s.progress;
      if (j.state === "ready") {
        s.state = "ready";
        s.src = j.src;
        s.b = j.b ?? w.b;
        s.progress = 1;
        tell();
        return;
      }
      tell();
      setTimeout(ask, 800);
    } catch (err) {
      s.state = "error";
      s.error = String((err as Error).message ?? err);
      tell();
    }
  };
  void ask();
  tell();
  return s;
}

/** The processed copy of a clip and the second in it to show for source second `want` (as the clip plays forwards). */
export function fixAt(c: Clip, want: number): { file: string; t: number } | null {
  const w = wantOf(c);
  if (!w || w.kind !== "video") return null;
  const s = request(w);
  if (s.state !== "ready" || !s.src) return null;
  // reversed: the stretch runs backwards, so source second want shows what is as far from its end as want is from its in
  const t = c.reverse ? (s.b ?? w.b) - (2 * c.in + c.dur * speedOf(c) - want) : want - w.a;
  return { file: s.src, t: Math.max(0, t) };
}
/** A sound clip as it plays: its processed copy in place of its own file once that is there, the same stretch of it. */
export function playedSound(c: Clip): Clip {
  const w = wantOf(c);
  if (!w || w.kind !== "audio") return c;
  const s = request(w);
  if (s.state !== "ready" || !s.src) return c;
  // reversed: the clip's stretch backwards is, in the reversed copy, a stretch played forwards
  const at = c.reverse ? (s.b ?? w.b) - c.in - c.dur * speedOf(c) : c.in - w.a;
  return { ...c, src: s.src, in: Math.max(0, at), stem: undefined };
}

/** How far a clip's processed copy is: null when there is nothing to wait for, -1 when it failed. */
export function fixProgress(c: Clip): number | null {
  const w = wantOf(c);
  if (!w) return null;
  const s = known.get(w.key) ?? request(w);
  return s.state === "ready" ? null : s.state === "error" ? -1 : s.progress;
}
export const fixError = (c: Clip) => {
  const w = wantOf(c);
  return (w && known.get(w.key)?.error) || "";
};

/** Every processed copy a cut needs, made before an export draws or mixes it. */
export async function fixesReady(e: Pick<Edit, "clips">, signal?: AbortSignal) {
  const ws = e.clips.map(wantOf).filter((w): w is Want => !!w);
  for (const w of ws) request(w);
  for (;;) {
    if (signal?.aborted) throw new Error("Export stopped");
    const left = ws.map((w) => known.get(w.key)!).filter((s) => s.state !== "ready");
    const bad = left.find((s) => s.state === "error");
    if (bad) throw new Error(bad.error || "A clip could not be processed");
    if (!left.length) return;
    await new Promise((r) => setTimeout(r, 300));
  }
}

/** The clip being cropped in the viewer: it shows whole meanwhile (QuickFix.tsx CropFrame dims what is cut away). */
let cropping: string | null = null;
const cropSubs = new Set<() => void>();
export const croppingId = () => cropping;
export function setCropping(id: string | null) {
  cropping = id;
  cropSubs.forEach((f) => f());
}
export function onCropping(f: () => void) {
  cropSubs.add(f);
  return () => void cropSubs.delete(f);
}

/** The compositor's part of a clip's quick fixes: crop, flip, mask, blend mode (opacity is the scene plan's). */
export function layerOf(c: Clip): Pick<Layer, "crop" | "flip" | "mask" | "mode"> {
  const out: Pick<Layer, "crop" | "flip" | "mask" | "mode"> = {};
  const k = c.crop;
  if (k && (k.l || k.t || k.r || k.b) && c.id !== cropping) out.crop = [k.l ?? 0, k.t ?? 0, k.r ?? 0, k.b ?? 0] as Crop;
  if (c.flip?.h || c.flip?.v) out.flip = [!!c.flip.h, !!c.flip.v];
  if (c.mask) out.mask = c.mask;
  if (c.mode && c.mode !== "normal") out.mode = c.mode;
  return out;
}
/** Does a picture clip need the compositor for its quick fixes (the plain ffmpeg export cannot draw them)? */
export const quickNeeds = (c: Clip) =>
  c.kind !== "audio" && !!((c.crop && (c.crop.l || c.crop.t || c.crop.r || c.crop.b)) || c.flip?.h || c.flip?.v || c.mask || (c.mode && c.mode !== "normal") || tagsOf(c).length);

/** A still of the picture at a second of a file, at full size (for Freeze frame): its data-relative path. */
export async function freezeFrame(src: string, t: number) {
  const r = await fetch("/api/studio/freeze", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ src, t }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Could not hold that frame");
  return j.src as string;
}
