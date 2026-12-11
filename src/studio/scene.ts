/**
 * What the picture shows at a moment of a cut, as a plan the viewer and the export both draw from: each visible
 * picture clip (bottom layer first) with the time in its source and how strongly it shows. Main-line transitions
 * play out at the head of the incoming clip, the outgoing clip running on past its out point.
 */
import { end, speedOf, type Clip, type Edit } from "./model";
import { tfAt, type Transform } from "./gl";

export type Shot = { c: Clip; want: number; opacity: number; key: string; white?: boolean; tf?: Transform };

const ease = (u: number) => u * u * (3 - 2 * u);

export function plan(e: Edit, t: number, main?: string): Shot[] {
  const out: Shot[] = [];
  const vids = e.tracks.filter((x) => x.kind === "video" && !x.mute);
  // bottom first: the last picture track is drawn first, the first one on top
  for (let ti = vids.length - 1; ti >= 0; ti--) {
    const tr = vids[ti];
    const cs = e.clips.filter((c) => c.track === tr.id && c.kind !== "audio").sort((a, b) => a.start - b.start);
    const i = cs.findIndex((c) => c.start <= t + 1e-6 && end(c) > t + 1e-6);
    if (i < 0) continue;
    const c = cs[i];
    const u = t - c.start;
    const slot = (n: number) => `${tr.id}:${n % 2}`;
    const shot = (x: Clip, at: number, opacity: number, k: number): Shot => ({ c: x, want: x.in + at * speedOf(x), opacity, key: slot(k), tf: tfAt(x.tf, x.tf2, Math.min(1, Math.max(0, at / x.dur))) });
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
    out.push(shot(c, u, fade, i));
  }
  return out;
}

/** A picture clip's own fades (in and out, from and to what is under it). */
function env(c: Clip, u: number) {
  let v = 1;
  if (c.fadeIn && u < c.fadeIn) v *= ease(Math.max(0, u / c.fadeIn));
  if (c.fadeOut && u > c.dur - c.fadeOut) v *= ease(Math.max(0, (c.dur - u) / c.fadeOut));
  return v;
}
