// Keyframes and speed curves of a Studio clip: one copy of the maths for the viewer (src/studio), the export
// (studio-export.mjs) and Claude's ops (studio-ops.mjs), so all three play a clip the same way.
//
// Keyframes: clip.keys = { "<prop>": [{ t, v, ease? }] }, t in seconds from the clip's start on the timeline, sorted.
//   A keyed prop overrides the clip's own value; `ease` shapes the stretch from this key to the next (linear, ease,
//   in, out). Props: tf.scale tf.x tf.y tf.rot, opacity, gain (linear), grade.<name>, fx.a fx.b fx.cc fx.d (the code
//   layer's dials), crop.<edge>; any other "a.b" path reads and writes clip[a][b].
// Speed curves: clip.curve = { name?, pts: [[x, speed], ...] } with x 0..1 along the clip and speed 0.1..10, straight
//   lines between points. clip.speed is kept equal to the curve's mean, so the source span is still dur * speed.
//   keepPitch: the clip's own sound keeps its pitch at other speeds (else it plays like tape, higher when faster).

export const EASES = {
  linear: (u) => u,
  ease: (u) => u * u * (3 - 2 * u),
  in: (u) => u * u,
  out: (u) => 1 - (1 - u) * (1 - u),
};

const DEFAULTS = { "tf.scale": 1, opacity: 1, gain: 1 };
const DIALS = { a: 0, b: 1, cc: 2, d: 3 };
export const propDefault = (p) => DEFAULTS[p] ?? (p.startsWith("fx.") ? 0.5 : 0);

/** The clip's own (unkeyed) value of a prop. */
export function getProp(c, p) {
  const [a, b] = p.split(".");
  if (a === "fx") return c.fx?.params?.[DIALS[b]] ?? 0.5;
  const v = b ? c[a]?.[b] : c[a];
  return typeof v === "number" ? v : propDefault(p);
}
/** Set a prop on a clip, copying the object it sits in (so a resolved copy never changes the clip it came from). */
export function setProp(c, p, v) {
  const [a, b] = p.split(".");
  if (a === "fx") {
    if (!c.fx) return;
    const params = [...(c.fx.params ?? [0.5, 0.5, 0.5, 0.5])];
    params[DIALS[b]] = v;
    c.fx = { ...c.fx, params };
  } else if (b) c[a] = { ...(c[a] ?? {}), [b]: v };
  else c[a] = v;
}

/** A list of keys' value at t (seconds from the clip's start). */
export function keyValue(keys, t) {
  if (!keys?.length) return undefined;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].t <= t) i++;
  const a = keys[i],
    b = keys[i + 1];
  const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
  return a.v + (b.v - a.v) * (EASES[a.ease ?? "linear"] ?? EASES.linear)(u);
}
export const hasKeys = (c) => !!c.keys && Object.values(c.keys).some((k) => k?.length);
/** A prop's value at t: its keys, else the clip's own. */
export const valueAt = (c, p, t) => keyValue(c.keys?.[p], t) ?? getProp(c, p);

/** The clip as it is at t (clip seconds): every keyed prop set to its value there. The clip itself if nothing is keyed. */
export function resolveAt(c, t) {
  if (!hasKeys(c)) return c;
  const r = { ...c };
  let frame = false;
  for (const [p, ks] of Object.entries(c.keys)) {
    if (!ks?.length) continue;
    if (p.startsWith("tf.")) frame = true;
    setProp(r, p, keyValue(ks, t));
  }
  // keys on the frame replace the old glide to tf2
  if (frame) delete r.tf2;
  return r;
}

/** Set (or replace) a key of a prop at t; the first key on the frame of a clip that glides (tf to tf2) takes the glide over as keys. */
export function setKey(c, p, t, v, ease) {
  c.keys ??= {};
  if (p.startsWith("tf.") && c.tf2) {
    for (const k of ["scale", "x", "y", "rot"]) {
      const d = k === "scale" ? 1 : 0;
      const a = c.tf?.[k] ?? d,
        b = c.tf2[k] ?? a;
      if (a !== b && !c.keys[`tf.${k}`]?.length) c.keys[`tf.${k}`] = [{ t: 0, v: a, ease: "ease" }, { t: c.dur, v: b }];
    }
    const shake = c.tf2.shake ?? c.tf?.shake;
    c.tf = { ...(c.tf ?? {}), ...(shake ? { shake } : {}) };
    delete c.tf2;
  }
  const ks = (c.keys[p] ??= []);
  const near = ks.find((k) => Math.abs(k.t - t) < 0.5 / 30);
  if (near) {
    near.v = v;
    if (ease) near.ease = ease;
  } else {
    // a new key between two takes the ease of the stretch it splits
    const before = [...ks].reverse().find((k) => k.t < t);
    ks.push({ t, v, ...(ease ? { ease } : before?.ease && before.ease !== "linear" ? { ease: before.ease } : {}) });
  }
  ks.sort((a, b) => a.t - b.t);
  return c;
}
export function removeKey(c, p, t) {
  const ks = c.keys?.[p];
  if (!ks) return c;
  const i = ks.findIndex((k) => Math.abs(k.t - t) < 0.5 / 30);
  if (i >= 0) {
    // the prop keeps the value it had there
    if (ks.length === 1) setProp(c, p, ks[0].v);
    ks.splice(i, 1);
  }
  if (!ks.length) delete c.keys[p];
  if (!Object.keys(c.keys).length) delete c.keys;
  return c;
}
/** Every key time of a clip (all props), once each, sorted. */
export function keyTimes(c, props) {
  const out = [];
  for (const [p, ks] of Object.entries(c.keys ?? {})) {
    if (props && !props.includes(p)) continue;
    for (const k of ks ?? []) if (!out.some((t) => Math.abs(t - k.t) < 1e-3)) out.push(k.t);
  }
  return out.sort((a, b) => a - b);
}
/** Move every key at time `from` (any prop) to `to`. */
export function moveKeys(c, from, to) {
  for (const ks of Object.values(c.keys ?? {})) {
    for (const k of ks) if (Math.abs(k.t - from) < 1e-3) k.t = to;
    ks.sort((a, b) => a.t - b.t);
  }
}

// ---------- speed curves ----------
/** Presets, CapCut's names: speed (0.1..10) at points along the clip. */
export const CURVES = {
  Montage: [[0, 1], [0.2, 0.6], [0.4, 4], [0.6, 4], [0.8, 0.6], [1, 1]],
  Hero: [[0, 2], [0.32, 2], [0.44, 0.3], [0.6, 0.3], [0.72, 2], [1, 2]],
  Bullet: [[0, 4], [0.38, 4], [0.45, 0.2], [0.62, 0.2], [0.68, 4], [1, 4]],
  "Jump cut": [[0, 1], [0.44, 1], [0.5, 8], [0.56, 1], [1, 1]],
  "Flash in": [[0, 8], [0.3, 3], [0.6, 1], [1, 1]],
  "Flash out": [[0, 1], [0.4, 1], [0.7, 3], [1, 8]],
};
export const SPEED_MIN = 0.1;
export const SPEED_MAX = 10;

/** The curve's speed at x (0..1). */
export function curveAt(pts, x) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    if (x <= x1) {
      const [x0, y0] = pts[i - 1];
      return x1 > x0 ? y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) : y1;
    }
  }
  return pts[pts.length - 1][1];
}
/** How much source the curve plays from 0 to x (in clip lengths): its integral. */
export function curveInt(pts, x) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1],
      [x1] = pts[i];
    if (x <= x0) break;
    const b = Math.min(x, x1);
    s += ((y0 + curveAt(pts, b)) / 2) * (b - x0);
  }
  return s;
}
export const curveMean = (pts) => curveInt(pts, 1);
const sp = (c) => (c.speed && c.speed > 0 ? c.speed : 1);
const hasCurve = (c) => Array.isArray(c.curve?.pts) && c.curve.pts.length >= 2 && c.dur > 0;
/** Where in its source a clip is u seconds after its start (u may run past its end: a transition's tail). */
export function srcAt(c, u) {
  if (!hasCurve(c)) return c.in + u * sp(c);
  const pts = c.curve.pts;
  if (u <= 0) return c.in + u * pts[0][1];
  if (u >= c.dur) return c.in + c.dur * curveMean(pts) + (u - c.dur) * pts[pts.length - 1][1];
  return c.in + c.dur * curveInt(pts, u / c.dur);
}
/** How fast it plays at u (source seconds per timeline second). */
export const rateAt = (c, u) => (hasCurve(c) ? curveAt(c.curve.pts, Math.min(1, Math.max(0, u / c.dur))) : sp(c));
/** Does the clip's sound need to be made anew to play (a curve, or kept pitch at another speed)? */
export const warped = (c) => hasCurve(c) || (!!c.keepPitch && Math.abs(sp(c) - 1) > 1e-4);

/**
 * Put a curve on a clip (or take it off with null): the part of its source it plays stays, its length follows from
 * the curve (dur = span / mean speed), never past the source's end.
 */
export function applyCurve(c, pts, name, sourceDur = Infinity) {
  const span = c.dur * sp(c);
  if (!pts) {
    // back to one speed: the curve's mean, the same length
    delete c.curve;
    return c;
  }
  const clean = pts.map(([x, y]) => [Math.min(1, Math.max(0, x)), Math.min(SPEED_MAX, Math.max(SPEED_MIN, y))]).sort((a, b) => a[0] - b[0]);
  clean[0][0] = 0;
  clean[clean.length - 1][0] = 1;
  const mean = curveMean(clean);
  c.curve = { ...(name ? { name } : {}), pts: clean };
  c.speed = Math.abs(mean - 1) < 1e-4 ? undefined : +mean.toFixed(5);
  const was = c.dur;
  c.dur = Math.max(1 / 30, Math.min(span, sourceDur - c.in) / mean);
  scaleKeys(c, c.dur / was);
  return c;
}
/** Keyframes stretch with the clip when its speed changes its length (they stay on the same moments of the picture). */
export function scaleKeys(c, f) {
  if (!c.keys || !(f > 0) || Math.abs(f - 1) < 1e-6) return;
  for (const ks of Object.values(c.keys)) for (const k of ks) k.t *= f;
}

/**
 * Split a clip's keys and curve at `cut` seconds into it: `a` keeps the first part, `b` (a copy, starting at the cut)
 * the rest. Call before a.dur is shortened. Returns where `b` starts in the source.
 */
export function splitWarp(a, b, cut) {
  const dur = a.dur;
  const at = srcAt(a, cut);
  if (hasKeys(a)) {
    const ka = {},
      kb = {};
    for (const [p, ks] of Object.entries(a.keys)) {
      const v = keyValue(ks, cut);
      const left = ks.filter((k) => k.t < cut - 1e-4);
      const right = ks.filter((k) => k.t > cut + 1e-4).map((k) => ({ ...k, t: k.t - cut }));
      const ease = [...ks].reverse().find((k) => k.t <= cut)?.ease;
      ka[p] = [...left, { t: cut, v }];
      kb[p] = [{ t: 0, v, ...(ease && ease !== "linear" ? { ease } : {}) }, ...right];
    }
    a.keys = ka;
    b.keys = kb;
  }
  if (hasCurve(a)) {
    const x = cut / dur;
    const pts = a.curve.pts;
    const mid = [x, curveAt(pts, x)];
    const pa = [...pts.filter((p) => p[0] < x - 1e-6), mid].map(([px, y]) => [px / x, y]);
    const pb = [mid, ...pts.filter((p) => p[0] > x + 1e-6)].map(([px, y]) => [(px - x) / (1 - x), y]);
    a.curve = { ...a.curve, pts: pa };
    b.curve = { ...a.curve, pts: pb };
    a.speed = curveMean(pa);
    b.speed = curveMean(pb);
  }
  return at;
}

// ---------- the sound of a warped clip ----------
/**
 * The clip's sound as it plays: `chs` are its source's channels from second `t0` (sample rate `sr`); out: `dur * sr`
 * samples per channel. Like tape (read faster and higher) or, with keepPitch, at its own pitch (WSOLA: overlapping
 * windows, each nudged to where it continues the last one best).
 */
export function warpSound(chs, sr, c, t0 = 0) {
  const n = Math.max(1, Math.round(c.dur * sr));
  const pos = (i) => (srcAt(c, i / sr) - t0) * sr;
  const read = (ch, p) => {
    const i = Math.floor(p);
    if (i < 0 || i + 1 >= ch.length) return i >= 0 && i < ch.length ? ch[i] : 0;
    const f = p - i;
    return ch[i] + (ch[i + 1] - ch[i]) * f;
  };
  const out = chs.map(() => new Float32Array(n));
  if (!c.keepPitch) {
    for (let i = 0; i < n; i++) {
      const p = pos(i);
      for (let k = 0; k < chs.length; k++) out[k][i] = read(chs[k], p);
    }
    return out;
  }
  const N = 2048,
    H = 512,
    S = 384;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const norm = new Float32Array(n + N);
  const mono = chs[0];
  let prev = -1;
  for (let o = -N / 2; o < n; o += H) {
    // where this window should read from, and where the last one would naturally go on
    let s = Math.round(pos(Math.max(0, o + N / 2)) - N / 2);
    if (prev >= 0) {
      const nat = prev + H;
      let best = s,
        bv = -Infinity;
      for (let d = -S; d <= S; d += 8) {
        const cand = s + d;
        let v = 0;
        for (let j = 0; j < N - H; j += 8) {
          const x = cand + j,
            y = nat + j;
          if (x >= 0 && y >= 0 && x < mono.length && y < mono.length) v += mono[x] * mono[y];
        }
        if (v > bv) (bv = v), (best = cand);
      }
      s = best;
    }
    prev = s;
    for (let j = 0; j < N; j++) {
      const at = o + j;
      if (at < 0 || at >= n) continue;
      const w = win[j];
      norm[at] += w;
      const x = s + j;
      if (x < 0) continue;
      for (let k = 0; k < chs.length; k++) if (x < chs[k].length) out[k][at] += chs[k][x] * w;
    }
  }
  for (let i = 0; i < n; i++) if (norm[i] > 1e-3) for (let k = 0; k < chs.length; k++) out[k][i] /= norm[i];
  return out;
}
/** Multiply a clip's sound (as it plays, from its start) by its keyed volume, relative to `base` (applied elsewhere). */
export function keyGain(chs, sr, c, base = 1) {
  const ks = c.keys?.gain;
  if (!ks?.length) return chs;
  for (const ch of chs) for (let i = 0; i < ch.length; i++) ch[i] *= keyValue(ks, i / sr) / (base || 1);
  return chs;
}
