/**
 * The Draw tool's shared bits (round 5, D): strokes, the red of the pen, how strokes gather into one annotation, and
 * the small helpers the Studio and board adapters share (a stroke as an SVG path, a snapshot with the strokes drawn
 * on, uploads). A stroke is a flat list x0, y0, x1, y1, ... in whatever space its owner keeps it in (0..1 of a picture
 * or a card, seconds and lanes on the timeline, client pixels while it is being drawn).
 */

export const INK = "#ff3b30";
/** Strokes drawn within this long of the last one gather into the same annotation (also while its prompt is open). */
export const GATHER_MS = 4000;

export type Stroke = number[];

/** A stroke as an SVG path. */
export const strokeD = (s: Stroke, dx = 0, dy = 0, sx = 1, sy = 1) => {
  if (s.length < 2) return "";
  let d = "";
  for (let i = 0; i + 1 < s.length; i += 2) d += `${i ? "L" : "M"}${(dx + s[i] * sx).toFixed(2)} ${(dy + s[i + 1] * sy).toFixed(2)}`;
  // a dot (a click without a drag) still shows
  if (s.length === 2) d += `l0.01 0`;
  return d;
};

export const bbox = (strokes: Stroke[]) => {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const s of strokes)
    for (let i = 0; i + 1 < s.length; i += 2) {
      x0 = Math.min(x0, s[i]);
      x1 = Math.max(x1, s[i]);
      y0 = Math.min(y0, s[i + 1]);
      y1 = Math.max(y1, s[i + 1]);
    }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
};

/** Is a closed-ish stroke a loop (a circle around something) rather than a line or a mark? */
export const isLoop = (s: Stroke) => {
  const b = bbox([s]);
  if (!b || s.length < 12) return false;
  const span = Math.hypot(b.x1 - b.x0, b.y1 - b.y0);
  return Math.hypot(s[0] - s[s.length - 2], s[1] - s[s.length - 1]) < span * 0.35;
};

/** Round a stroke's numbers so it stays small in a JSON file. */
export const tidy = (s: Stroke, digits = 4) => s.map((v) => +v.toFixed(digits));

/** Draw strokes onto a 2D canvas (snapshots): px maps a stored point to canvas pixels. */
export function inkOn(g: CanvasRenderingContext2D, strokes: Stroke[], px: (x: number, y: number) => [number, number], width = 5) {
  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const pass of [0, 1]) {
    g.strokeStyle = pass ? INK : "rgba(0,0,0,0.45)";
    g.lineWidth = pass ? width : width + 3;
    for (const s of strokes) {
      g.beginPath();
      for (let i = 0; i + 1 < s.length; i += 2) {
        const [x, y] = px(s[i], s[i + 1]);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      if (s.length === 2) {
        const [x, y] = px(s[0], s[1]);
        g.lineTo(x + 0.1, y);
      }
      g.stroke();
    }
  }
  g.restore();
}

/** A canvas as a PNG in the board's media (`media/<board>/<dir>`): its data-relative path. */
export async function upload(board: string, dir: string, cv: HTMLCanvasElement, name = `draw-${Date.now().toString(36)}.png`) {
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/png"));
  if (!blob) throw new Error("Could not take the picture");
  const r = await fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/${dir}`)}&name=${encodeURIComponent(name)}`, { method: "POST", headers: { "x-film-board": "1" }, body: blob });
  if (!r.ok) throw new Error(`Could not save the picture (${r.status})`);
  return ((await r.json()) as { path: string }).path;
}

/** Load a picture for a snapshot (same origin, so the canvas stays readable). */
export const loadImg = (url: string) =>
  new Promise<HTMLImageElement | null>((res) => {
    const im = new Image();
    im.crossOrigin = "anonymous";
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = url;
    setTimeout(() => res(im.complete && im.naturalWidth ? im : null), 4000);
  });

export const pct = (v: number) => `${Math.round(v * 100)}%`;
export const secs = (t: number) => `${t.toFixed(t < 10 ? 2 : 1)} s`;

/**
 * What kind of mark a drawing is (round 8, D3), read from its shape alone. sx and sy turn the strokes' own units into
 * screen-like ones (the timeline keeps seconds and lanes) so a circle stays a circle. `from` and `to` are in the
 * strokes' own units: an arrow's tail and head, a line's two ends, else the middle twice.
 *   circle   this thing                     arrow    move it there, or that direction
 *   cross    take it out                    line     connect the two ends (a transition, a wire) or underline
 *   scribble make something here (on empty space), else replace or cover it
 *   dot, tick  this spot / keep it         mark     anything else
 */
export type MarkKind = "circle" | "arrow" | "cross" | "line" | "scribble" | "tick" | "dot" | "mark";
export type Mark = { kind: MarkKind; from: [number, number]; to: [number, number] };

const pts = (s: Stroke, sx: number, sy: number) => {
  const o: [number, number][] = [];
  for (let i = 0; i + 1 < s.length; i += 2) o.push([s[i] * sx, s[i + 1] * sy]);
  return o;
};
const lenOf = (p: [number, number][]) => p.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
const chordOf = (p: [number, number][]) => (p.length ? Math.hypot(p[p.length - 1][0] - p[0][0], p[p.length - 1][1] - p[0][1]) : 0);
/** How often the stroke doubles back (turns of more than about 120° between stretches of a few px). */
function reversals(p: [number, number][], step: number) {
  const q: [number, number][] = [];
  for (const v of p) if (!q.length || Math.hypot(v[0] - q[q.length - 1][0], v[1] - q[q.length - 1][1]) >= step) q.push(v);
  let n = 0;
  for (let i = 1; i + 1 < q.length; i++) {
    const a = [q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]],
      b = [q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]];
    const c = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1]) || 1);
    if (c < -0.5) n++;
  }
  return n;
}
/** Where two segments cross, as fractions along each (or null). */
function crossAt(a0: [number, number], a1: [number, number], b0: [number, number], b1: [number, number]) {
  const r = [a1[0] - a0[0], a1[1] - a0[1]],
    s = [b1[0] - b0[0], b1[1] - b0[1]];
  const d = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(d) < 1e-9) return null;
  const t = ((b0[0] - a0[0]) * s[1] - (b0[1] - a0[1]) * s[0]) / d,
    u = ((b0[0] - a0[0]) * r[1] - (b0[1] - a0[1]) * r[0]) / d;
  return t >= -0.1 && t <= 1.1 && u >= -0.1 && u <= 1.1 ? { t, u } : null;
}
const angleBetween = (a: [number, number][], b: [number, number][]) => {
  const u = [a[a.length - 1][0] - a[0][0], a[a.length - 1][1] - a[0][1]],
    v = [b[b.length - 1][0] - b[0][0], b[b.length - 1][1] - b[0][1]];
  return (Math.acos(Math.min(1, Math.abs(u[0] * v[0] + u[1] * v[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]) || 1))) * 180) / Math.PI;
};
/** A one-stroke arrow: a straight shaft, then a short head that turns back on it. The head's end of the shaft, or null. */
function oneStrokeArrow(p: [number, number][], L: number) {
  // the sharpest corner in the last third, where the stroke turns back by more than ~110°
  let walked = 0;
  for (let i = 1; i + 1 < p.length; i++) {
    walked += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (walked < L * 0.55) continue;
    const shaft = p.slice(0, i + 1),
      head = p.slice(i);
    const sl = lenOf(shaft),
      hl = lenOf(head);
    if (hl < L * 0.08 || hl > sl * 0.7 || chordOf(shaft) / sl < 0.85) continue;
    const a = [p[i][0] - p[0][0], p[i][1] - p[0][1]],
      b = [head[head.length - 1][0] - p[i][0], head[head.length - 1][1] - p[i][1]];
    const c = (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1]) || 1);
    if (c < -0.34) return { tail: p[0], tip: p[i] };
  }
  return null;
}

export function markOf(strokes: Stroke[], sx = 1, sy = 1): Mark {
  const P = strokes.filter((s) => s.length >= 2).map((s) => pts(s, sx, sy));
  const b = bbox(strokes);
  const mid: [number, number] = b ? [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2] : [0, 0];
  const back = (v: [number, number]): [number, number] => [v[0] / sx, v[1] / sy];
  const plain = (kind: MarkKind): Mark => ({ kind, from: mid, to: mid });
  if (!P.length) return plain("mark");
  const lens = P.map(lenOf);
  const total = lens.reduce((a, v) => a + v, 0);
  const diag = b ? Math.hypot((b.x1 - b.x0) * sx, (b.y1 - b.y0) * sy) : 0;
  if (total < 6 || diag < 5) return plain("dot");
  const straight = (i: number) => lens[i] > 0 && chordOf(P[i]) / lens[i] > 0.86;
  // two or three strokes: a cross, or a shaft with a head
  if (P.length >= 2 && P.length <= 3) {
    const order = lens.map((l, i) => [l, i]).sort((a, c) => c[0] - a[0]);
    const [L0, i0] = order[0];
    const [L1, i1] = order[1];
    const A = P[i0],
      B = P[i1];
    if (P.length === 2 && straight(i0) && straight(i1) && L1 / L0 > 0.4) {
      const x = crossAt(A[0], A[A.length - 1], B[0], B[B.length - 1]);
      if (x && x.t > 0.15 && x.t < 0.85 && x.u > 0.15 && x.u < 0.85 && angleBetween(A, B) > 18) return plain("cross");
    }
    if (straight(i0) || chordOf(A) / L0 > 0.75) {
      const heads = order.slice(1).map(([, i]) => P[i]);
      if (heads.every((h) => lenOf(h) < L0 * 0.6)) {
        const near = (h: [number, number][], e: [number, number]) => Math.min(...h.map((v) => Math.hypot(v[0] - e[0], v[1] - e[1]))) < Math.max(10, L0 * 0.25);
        const s0 = A[0],
          s1 = A[A.length - 1];
        const at1 = heads.every((h) => near(h, s1)),
          at0 = heads.every((h) => near(h, s0));
        if (at1 !== at0) return at1 ? { kind: "arrow", from: back(s0), to: back(s1) } : { kind: "arrow", from: back(s1), to: back(s0) };
      }
    }
  }
  if (P.length === 1) {
    const p = P[0],
      L = lens[0];
    // back and forth first: a scribble often ends where it began, like a circle
    const rev = reversals(p, Math.max(3, diag / 25));
    if (rev >= 4 && L > diag * 2.6) return plain("scribble");
    if (isLoop(strokes.find((s) => s.length >= 2)!.map((v, i) => v * (i % 2 ? sy : sx))) && L > diag * 2) return plain("circle");
    if (chordOf(p) / L > 0.88) return { kind: "line", from: back(p[0]), to: back(p[p.length - 1]) };
    const arrow = oneStrokeArrow(p, L);
    if (arrow) return { kind: "arrow", from: back(arrow.tail), to: back(arrow.tip) };
    // a tick: a short leg then a longer one up, one turn
    if (rev <= 1 && P[0].length > 4) {
      const lo = p.reduce((m, v, i) => (v[1] > p[m][1] ? i : m), 0);
      const l1 = lenOf(p.slice(0, lo + 1)),
        l2 = lenOf(p.slice(lo));
      if (lo > 0 && lo < p.length - 1 && l2 > l1 * 1.3 && p[p.length - 1][1] < p[lo][1] - diag * 0.3 && p[0][1] < p[lo][1]) return plain("tick");
    }
    return plain("mark");
  }
  // many strokes: dense back and forth is a scribble; a loop among them makes it a circle
  if (total > diag * 3 || P.reduce((a, p) => a + reversals(p, Math.max(3, diag / 25)), 0) >= 4) return plain("scribble");
  if (strokes.some(isLoop)) return plain("circle");
  return plain("mark");
}

/** What each kind of mark asks for, in words Claude reads. */
export const MARK_MEANS: Record<MarkKind, string> = {
  circle: "a circle: this thing",
  arrow: "an arrow: move it there, or that direction (a move, a pan, an order)",
  cross: "a cross: take it out",
  line: "a line: connect what its two ends touch (a transition, a wire), or underline this",
  scribble: "a scribble: on empty space make something here, over something replace or cover it",
  tick: "a tick: keep this, it is right",
  dot: "a dot: this exact spot",
  mark: "a mark: this",
};

/** A second stroke started this soon after the last one ended, and this close to it, is part of the same mark. */
export const JOIN_MS = 900;
export const quickJoin = (prev: { at: number; box: DOMRect } | null, start: number, firstX: number, firstY: number) => {
  if (!prev || start - prev.at > JOIN_MS) return false;
  const r = prev.box,
    pad = Math.max(40, Math.min(160, Math.max(r.width, r.height) * 0.6));
  return firstX > r.left - pad && firstX < r.right + pad && firstY > r.top - pad && firstY < r.bottom + pad;
};
