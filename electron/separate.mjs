// Separate layers (round 7, P4, after CapCut's AI Design): a picture split into its layers, on this Mac. Each layer is
// a cut-out PNG cropped to its own frame (its place kept as a box in 0..1 of the picture); the background is the
// picture with the gap the layers leave filled at once: OpenCV's inpaint when one of the app's Python envs has it
// (sam-env, audio-env), else a push-pull fill (a blur grown in from the gap's edges, here in JS). The masks are Apple
// Vision's instance masks (lift.mjs "masks"), or the person's own: a later mask is on top and takes its pixels from the
// ones under it (Pick a layer). Also written: the gap as a grey mask (white is the gap) and the background with the gap
// painted red, for Fill with AI (the retouch compositing path: only the gap changes). Files in media/<board>/layers/.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { toolEnv } from "./tools.mjs";

function run(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: toolEnv(), stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    const out = [];
    let err = "";
    child.stdout.on("data", (c) => out.push(c));
    child.stderr.on("data", (c) => (err += c));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(err.trim().split("\n").pop() || `${path.basename(cmd)} failed`))));
    if (input) child.stdin.end(input);
  });
}

async function sizeOf(file) {
  const out = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file]);
  const s = JSON.parse(out.toString()).streams?.[0];
  if (!s?.width || !s?.height) throw new Error("Could not read the picture's size.");
  return { w: s.width, h: s.height };
}
/** A picture's pixels at w×h: rgb24 or gray. */
const pixels = (file, w, h, fmt) => run("ffmpeg", ["-v", "error", "-nostdin", "-i", file, "-vf", `scale=${w}:${h}:flags=bilinear`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", fmt, "-"]);
/** Raw pixels written as a PNG. */
const png = (buf, w, h, fmt, out) => run("ffmpeg", ["-v", "error", "-nostdin", "-y", "-f", "rawvideo", "-pix_fmt", fmt, "-s", `${w}x${h}`, "-i", "-", "-frames:v", "1", "-update", "1", out], buf);

/** A Python of the app's own that has OpenCV, or null. */
let cvPython;
async function opencv() {
  if (cvPython !== undefined) return cvPython;
  cvPython = null;
  const home = path.join(os.homedir(), "Library", "Application Support", "Film Board");
  for (const env of ["sam-env", "audio-env"]) {
    const py = path.join(home, env, "bin", "python");
    if (!existsSync(py)) continue;
    try {
      await run(py, ["-c", "import cv2"]);
      cvPython = py;
      break;
    } catch {
      /* not in this one */
    }
  }
  return cvPython;
}

const INPAINT = `
import sys, cv2, numpy as np
img = cv2.imread(sys.argv[1], cv2.IMREAD_COLOR)
hole = cv2.imread(sys.argv[2], cv2.IMREAD_GRAYSCALE)
h, w = hole.shape
k = min(1.0, 1100.0 / max(w, h))
if k < 1:
    small = cv2.resize(img, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA)
    sh = cv2.resize(hole, (int(w * k), int(h * k)), interpolation=cv2.INTER_NEAREST)
    filled = cv2.inpaint(small, sh, 6, cv2.INPAINT_TELEA)
    filled = cv2.resize(filled, (w, h), interpolation=cv2.INTER_CUBIC)
    m = (hole > 127)[:, :, None]
    out = np.where(m, filled, img)
else:
    out = cv2.inpaint(img, hole, 6, cv2.INPAINT_TELEA)
cv2.imwrite(sys.argv[3], out)
`;

/**
 * The push-pull fill: the known pixels averaged down a pyramid, then the gap filled from the coarser levels on the way
 * back up, so it takes the colours around it, softly. rgb (Uint8 w*h*3) is changed in place where `hole` is set.
 */
function pushPull(rgb, hole, w, h) {
  const levels = [];
  let cw = w;
  let ch = h;
  let c = new Float32Array(w * h * 3);
  let k = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const known = hole[i] ? 0 : 1;
    k[i] = known;
    for (let j = 0; j < 3; j++) c[i * 3 + j] = rgb[i * 3 + j] * known;
  }
  levels.push({ c, k, w: cw, h: ch });
  while (cw > 1 || ch > 1) {
    const nw = Math.max(1, Math.ceil(cw / 2));
    const nh = Math.max(1, Math.ceil(ch / 2));
    const nc = new Float32Array(nw * nh * 3);
    const nk = new Float32Array(nw * nh);
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        const o = (y >> 1) * nw + (x >> 1);
        nk[o] += k[i];
        for (let j = 0; j < 3; j++) nc[o * 3 + j] += c[i * 3 + j];
      }
    // keep it a weighted sum, normalised to at most one, so a full cell reads as known
    for (let o = 0; o < nw * nh; o++) {
      const s = nk[o];
      if (s > 1) {
        for (let j = 0; j < 3; j++) nc[o * 3 + j] /= s;
        nk[o] = 1;
      }
    }
    levels.push({ c: nc, k: nk, w: nw, h: nh });
    c = nc;
    k = nk;
    cw = nw;
    ch = nh;
  }
  // pull: each level's gaps take the (bilinear) coarser level
  for (let l = levels.length - 2; l >= 0; l--) {
    const f = levels[l];
    const g = levels[l + 1];
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const a = f.k[i];
        if (a >= 1) continue;
        const gx = Math.min(g.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
        const gy = Math.min(g.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const x1 = Math.min(g.w - 1, x0 + 1);
        const y1 = Math.min(g.h - 1, y0 + 1);
        const fx = gx - x0;
        const fy = gy - y0;
        for (let j = 0; j < 3; j++) {
          const v = (g.c[(y0 * g.w + x0) * 3 + j] * (1 - fx) + g.c[(y0 * g.w + x1) * 3 + j] * fx) * (1 - fy) + (g.c[(y1 * g.w + x0) * 3 + j] * (1 - fx) + g.c[(y1 * g.w + x1) * 3 + j] * fx) * fy;
          // a partly known cell keeps its own (premultiplied) share
          f.c[i * 3 + j] = f.c[i * 3 + j] + (1 - a) * v;
        }
        f.k[i] = 1;
      }
  }
  const top = levels[0];
  for (let i = 0; i < w * h; i++) if (hole[i]) for (let j = 0; j < 3; j++) rgb[i * 3 + j] = Math.max(0, Math.min(255, Math.round(top.c[i * 3 + j])));
}

/** Grow a 0/1 mask by r pixels (a square, done as two passes). */
function grow(m, w, h, r) {
  const a = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) if (m[y * w + x]) last = x;
    else if (x - last <= r) a[y * w + x] = 1;
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (m[y * w + x]) last = x;
      if (m[y * w + x] || last - x <= r) a[y * w + x] = 1;
    }
  }
  const b = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) if (a[y * w + x]) last = y;
    else if (y - last <= r) b[y * w + x] = 1;
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (a[y * w + x]) last = y;
      if (a[y * w + x] || last - y <= r) b[y * w + x] = 1;
    }
  }
  return b;
}

/** Connected pieces of a 0/1 mask (8-neighbours): a label per pixel (0 none) and the count. */
function pieces(on, w, h) {
  const lab = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  let k = 0;
  for (let p = 0; p < w * h; p++) {
    if (!on[p] || lab[p]) continue;
    k++;
    let top = 0;
    stack[top++] = p;
    lab[p] = k;
    while (top) {
      const q = stack[--top];
      const x = q % w;
      const y = (q - x) / w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const r = ny * w + nx;
          if (on[r] && !lab[r]) (lab[r] = k), (stack[top++] = r);
        }
    }
  }
  return { lab, count: k };
}

/**
 * Graphic layers (round 8): a design's own pieces, found from Vision's lines of words (lift.mjs readText). Each line of
 * words is a layer of its own (its letters, read against the colour around them), a line sitting on a plate of one
 * colour (a code pill, a store badge, a button) takes the whole plate with it, the small lines near each other (small
 * print) are one layer, and a mark right beside a big line of words (a logo's icon) joins it. Returns
 * [{ a: alpha (w*h), name, area }] in reading order.
 */
function graphicLayers(rgb, w, h, lines) {
  const n = w * h;
  const col = (p) => [rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2]];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const clampX = (v) => Math.max(0, Math.min(w - 1, Math.round(v)));
  const clampY = (v) => Math.max(0, Math.min(h - 1, Math.round(v)));
  /** The most common colour of some pixels (a 16-level histogram per channel), as the mean of its bin. */
  const dominant = (ps) => {
    const bins = new Map();
    for (const p of ps) {
      const k = ((rgb[p * 3] >> 4) << 8) | ((rgb[p * 3 + 1] >> 4) << 4) | (rgb[p * 3 + 2] >> 4);
      const b = bins.get(k) ?? [0, 0, 0, 0];
      b[0]++;
      b[1] += rgb[p * 3];
      b[2] += rgb[p * 3 + 1];
      b[3] += rgb[p * 3 + 2];
      bins.set(k, b);
    }
    let best = null;
    for (const b of bins.values()) if (!best || b[0] > best[0]) best = b;
    return best ? { c: [best[1] / best[0], best[2] / best[0], best[3] / best[0]], share: best[0] / Math.max(1, ps.length) } : null;
  };
  /** The pixels of a ring round a box, d pixels out, t thick. */
  const ring = (b, d, t) => {
    const out = [];
    const x0 = clampX(b.x0 - d - t), x1 = clampX(b.x1 + d + t), y0 = clampY(b.y0 - d - t), y1 = clampY(b.y1 + d + t);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) if (x < b.x0 - d || x > b.x1 + d || y < b.y0 - d || y > b.y1 + d) out.push(y * w + x);
    return out;
  };
  // the lines in pixels
  const L = lines
    // level lines only: a turned line's box (words up a tyre's side) holds more than its letters
    .filter((l) => l.h * h >= 5 && l.w * w >= l.h * h * 0.9)
    .map((l) => ({ s: String(l.s ?? "").trim(), x0: l.x * w, y0: l.y * h, x1: (l.x + l.w) * w, y1: (l.y + l.h) * h }));
  const lh = (b) => b.y1 - b.y0;
  if (!L.length) return [];
  const used = new Uint8Array(n);
  const out = [];
  // plates: the colour just round a line, flooded; a plate stays inside a window round its words and is mostly solid
  const plates = [];
  for (const b of [...L].sort((x, y) => lh(y) - lh(x))) {
    if (plates.some((p) => (b.x0 + b.x1) / 2 >= p.x0 && (b.x0 + b.x1) / 2 <= p.x1 && (b.y0 + b.y1) / 2 >= p.y0 && (b.y0 + b.y1) / 2 <= p.y1)) continue;
    const H = lh(b);
    const r = ring(b, Math.max(1, Math.round(H * 0.12)), Math.max(2, Math.round(H * 0.12)));
    const d = dominant(r);
    if (!d || d.share < 0.35) continue;
    const win = { x0: clampX(b.x0 - 4 * H), x1: clampX(b.x1 + 4 * H), y0: clampY(b.y0 - 1.6 * H), y1: clampY(b.y1 + 1.6 * H) };
    const reg = new Uint8Array(n);
    const stack = [];
    for (const p of r) if (dist(col(p), d.c) < 28) (reg[p] = 1), stack.push(p);
    let edge = 0;
    let area = 0;
    while (stack.length) {
      const p = stack.pop();
      area++;
      const x = p % w, y = (p - x) / w;
      if (x <= win.x0 || x >= win.x1 || y <= win.y0 || y >= win.y1) edge++;
      for (const q of [x > win.x0 ? p - 1 : -1, x < win.x1 ? p + 1 : -1, y > win.y0 ? p - w : -1, y < win.y1 ? p + w : -1])
        if (q >= 0 && !reg[q] && dist(col(q), d.c) < 28) (reg[q] = 1), stack.push(q);
    }
    if (edge > 3) continue; // it runs on past the words: the ground, not a plate
    // the plate is the biggest piece of that colour (a few seeds may lie just past its edge)
    {
      const { lab, count } = pieces(reg, w, h);
      const size = new Int32Array(count + 1);
      for (let p = 0; p < n; p++) if (lab[p]) size[lab[p]]++;
      let k = 1;
      for (let j = 2; j <= count; j++) if (size[j] > size[k]) k = j;
      for (let p = 0; p < n; p++) if (reg[p] && lab[p] !== k) reg[p] = 0;
    }
    // its frame, and everything it holds (its holes filled: the words, an icon)
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = win.y0; y <= win.y1; y++) for (let x = win.x0; x <= win.x1; x++) if (reg[y * w + x]) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
    if (x1 < 0) continue;
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const outside = new Uint8Array(bw * bh);
    const st = [];
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if ((x === 0 || y === 0 || x === bw - 1 || y === bh - 1) && !reg[(y + y0) * w + x + x0]) (outside[y * bw + x] = 1), st.push(y * bw + x);
    while (st.length) {
      const q = st.pop();
      const x = q % bw, y = (q - x) / bw;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const k = ny * bw + nx;
        if (!outside[k] && !reg[(ny + y0) * w + nx + x0]) (outside[k] = 1), st.push(k);
      }
    }
    const a = new Uint8Array(n);
    let solid = 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (!outside[y * bw + x]) (a[(y + y0) * w + x + x0] = 255), solid++;
    // a plate is mostly solid (a rounded box is), holds the words with a little room, and is not the whole picture
    if (solid < bw * bh * 0.72 || bw * bh > n * 0.2 || bh > H * 4.5 || x0 > b.x0 + H || x1 < b.x1 - H) continue;
    // the plate's colour must differ from what is round it
    const o = dominant(ring({ x0, y0, x1, y1 }, 2, Math.max(2, Math.round(H * 0.2))));
    if (o && dist(o.c, d.c) < 45) continue;
    plates.push({ x0, y0, x1, y1, a, area: solid, lines: [] });
  }
  for (const p of plates) {
    for (const b of L) if ((b.x0 + b.x1) / 2 >= p.x0 && (b.x0 + b.x1) / 2 <= p.x1 && (b.y0 + b.y1) / 2 >= p.y0 && (b.y0 + b.y1) / 2 <= p.y1) p.lines.push(b);
    for (let p2 = 0; p2 < n; p2++) if (p.a[p2]) used[p2] = 1;
  }
  const onPlate = new Set(plates.flatMap((p) => p.lines));
  // the lines off the plates, the pieces of one line (Vision splits a line at a gap now and then) joined
  const F = L.filter((b) => !onPlate.has(b));
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < F.length && !again; i++)
      for (let j = i + 1; j < F.length && !again; j++) {
        const a = F[i], b = F[j];
        const H = Math.min(lh(a), lh(b));
        const over = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        const gap = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
        if (over > 0.6 * H && Math.max(lh(a), lh(b)) < 1.6 * H && gap < 1.2 * H) {
          const [l, r] = a.x0 <= b.x0 ? [a, b] : [b, a];
          F[i] = { s: `${l.s} ${r.s}`, x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
          F.splice(j, 1);
          again = true;
        }
      }
  }
  const free = F;
  // a line of words: its letters, read along the line from the ground's colour towards the letters' colour
  const letters = (b) => {
    const H = lh(b);
    const pad = Math.max(2, Math.round(H * 0.18));
    const bx = { x0: clampX(b.x0 - pad), y0: clampY(b.y0 - pad), x1: clampX(b.x1 + pad), y1: clampY(b.y1 + pad) };
    const g = dominant(ring(bx, 1, Math.max(2, Math.round(H * 0.15))));
    const a = new Uint8Array(n);
    if (!g) return { a, area: 0, bx };
    const inside = [];
    for (let y = bx.y0; y <= bx.y1; y++) for (let x = bx.x0; x <= bx.x1; x++) if (!used[y * w + x]) inside.push(y * w + x);
    const far = inside.filter((p) => dist(col(p), g.c) > 50);
    const t = dominant(far);
    if (!t) return { a, area: 0, bx };
    const v = [t.c[0] - g.c[0], t.c[1] - g.c[1], t.c[2] - g.c[2]];
    const L2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] || 1;
    let area = 0;
    for (const p of inside) {
      const c = col(p);
      const k = ((c[0] - g.c[0]) * v[0] + (c[1] - g.c[1]) * v[1] + (c[2] - g.c[2]) * v[2]) / L2;
      const s = Math.max(0, Math.min(1, (k - 0.3) / 0.4));
      a[p] = Math.round(s * s * (3 - 2 * s) * 255);
    }
    // what runs through the box's edge (a rule, a frame's line) is not one of its letters
    const on = new Uint8Array(n);
    for (const p of inside) on[p] = a[p] > 60 ? 1 : 0;
    const { lab } = pieces(on, w, h);
    const cut = new Set();
    for (let x = bx.x0; x <= bx.x1; x++) for (const y of [bx.y0, bx.y1]) if (lab[y * w + x]) cut.add(lab[y * w + x]);
    for (let y = bx.y0; y <= bx.y1; y++) for (const x of [bx.x0, bx.x1]) if (lab[y * w + x]) cut.add(lab[y * w + x]);
    for (const p of inside) {
      if (cut.has(lab[p])) a[p] = 0;
      if (a[p] > 128) area++;
    }
    return { a, area, bx };
  };
  /**
   * Small print Vision only half reads: the rest of its rows (and the rows under it) taken by colour, as far as the
   * letters run on without a break. Adds to `a`; returns how much it added.
   */
  const smallPrint = (ls, a) => {
    const H = Math.max(...ls.map(lh));
    const x0 = Math.min(...ls.map((b) => b.x0)), x1 = Math.max(...ls.map((b) => b.x1)), y0 = Math.min(...ls.map((b) => b.y0)), y1 = Math.max(...ls.map((b) => b.y1));
    const tc = dominant([...Array(n).keys()].filter((p) => a[p] > 200));
    const g = dominant(ring({ x0, y0, x1, y1 }, 1, 3));
    if (!tc || !g || dist(tc.c, g.c) < 40) return 0;
    const top = clampY(y0 - Math.max(2, 0.3 * H)), bot = clampY(y1 + 3 * H);
    const on = new Uint8Array(n);
    for (let y = top; y <= bot; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const c = col(p);
        if (!used[p] && dist(c, tc.c) < dist(c, g.c) && dist(c, g.c) > 35) on[p] = 1;
      }
    const { lab, count } = pieces(grow(on, w, h, Math.max(2, Math.round(H * 0.6))), w, h);
    const box = Array.from({ length: count + 1 }, () => ({ hit: false }));
    for (let p = 0; p < n; p++) {
      if (!lab[p] || !on[p]) continue;
      const q = box[lab[p]];
      const x = p % w, y = (p - x) / w;
      if (!q.hit && ls.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1)) q.hit = true;
    }
    const v = [tc.c[0] - g.c[0], tc.c[1] - g.c[1], tc.c[2] - g.c[2]];
    const L2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] || 1;
    let more = 0;
    for (let p = 0; p < n; p++) {
      const q = lab[p] ? box[lab[p]] : null;
      if (!q || !q.hit || !on[p] || a[p] > 128) continue;
      const c = col(p);
      const k = ((c[0] - g.c[0]) * v[0] + (c[1] - g.c[1]) * v[1] + (c[2] - g.c[2]) * v[2]) / L2;
      const t = Math.max(0, Math.min(1, (k - 0.3) / 0.4));
      a[p] = Math.max(a[p], Math.round(t * t * (3 - 2 * t) * 255));
      if (a[p] > 128) more++;
    }
    return more;
  };
  // small lines (under half the usual height) near each other are one layer: the small print
  const hs = free.map(lh).sort((x, y) => x - y);
  const big = hs[hs.length - 1] ?? 0;
  const small = free.filter((b) => lh(b) < Math.max(h * 0.025, (hs[Math.floor(hs.length / 2)] ?? 0) * 0.5) && lh(b) < big * 0.6);
  const rest = free.filter((b) => !small.includes(b)).map(lh).sort((x, y) => x - y);
  const usual = rest[Math.floor(rest.length / 2)] ?? 0;
  // small lines near each other (rows apart by under 1.5 lines, words apart by under 12 letters) are one group
  const up = small.map((_, i) => i);
  const root = (i) => (up[i] === i ? i : (up[i] = root(up[i])));
  for (let i = 0; i < small.length; i++)
    for (let j = i + 1; j < small.length; j++) {
      const a = small[i], b = small[j];
      const H = Math.max(lh(a), lh(b));
      if (Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1) < 1.5 * H && Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) < 12 * H) up[root(j)] = root(i);
    }
  const groups = new Map();
  small.forEach((b, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), b]));
  const units = [...free.filter((b) => !small.includes(b)).map((b) => ({ lines: [b], small: false })), ...[...groups.values()].map((g) => ({ lines: g, small: true }))];
  units.sort((x, y) => x.lines[0].y0 - y.lines[0].y0 || x.lines[0].x0 - y.lines[0].x0);
  const made = units.map((u) => {
    const a = new Uint8Array(n);
    let area = 0;
    for (const b of u.lines) {
      const l = letters(b);
      for (let p = 0; p < n; p++) if (l.a[p] > a[p]) a[p] = l.a[p];
      area += l.area;
    }
    const top = [...u.lines].sort((x, y) => lh(y) - lh(x))[0];
    if (u.small) area += smallPrint(u.lines, a);
    return { a, area, small: u.small, b: top, name: u.small ? "Small print" : top.s };
  });
  // two bits of small print that grew into each other are one
  for (let i = 0; i < made.length; i++) {
    if (!made[i].small) continue;
    for (let j = made.length - 1; j > i; j--) {
      if (!made[j].small) continue;
      let both = 0;
      for (let p = 0; p < n && !both; p++) if (made[i].a[p] > 128 && made[j].a[p] > 128) both = 1;
      if (!both) continue;
      for (let p = 0; p < n; p++) if (made[j].a[p] > made[i].a[p]) made[i].a[p] = made[j].a[p];
      made[i].area = Math.max(made[i].area, made[j].area);
      made.splice(j, 1);
    }
  }
  for (const m of made) for (let p = 0; p < n; p++) if (m.a[p] > 60) used[p] = 1;
  // a mark right beside the biggest line of words (a logo's icon): it joins that line, and the layer is the logo
  const lead = made.filter((m) => !m.small).sort((x, y) => lh(y.b) - lh(x.b))[0];
  if (lead && lh(lead.b) >= big * 0.99 && lh(lead.b) > 1.4 * usual) {
    const b = lead.b;
    const H = lh(b);
    const zone = { x0: clampX(b.x0 - 2.2 * H), x1: clampX(b.x1 + 2.2 * H), y0: clampY(b.y0 - 1.2 * H), y1: clampY(b.y1 + 0.4 * H) };
    const g = dominant(ring({ x0: clampX(b.x0 - 3), y0: clampY(b.y0 - 3), x1: clampX(b.x1 + 3), y1: clampY(b.y1 + 3) }, 1, 3));
    const inkC = dominant([...Array(n).keys()].filter((p) => lead.a[p] > 200));
    if (g && inkC) {
      const on = new Uint8Array(n);
      for (let y = zone.y0; y <= zone.y1; y++)
        for (let x = zone.x0; x <= zone.x1; x++) {
          const p = y * w + x;
          if (!used[p] && (x < b.x0 || x > b.x1) && dist(col(p), inkC.c) < 60 && dist(col(p), g.c) > 50) on[p] = 1;
        }
      const { lab, count } = pieces(grow(on, w, h, 2), w, h);
      const box = Array.from({ length: count + 1 }, () => ({ x0: w, y0: h, x1: -1, y1: -1, k: 0 }));
      for (let p = 0; p < n; p++)
        if (lab[p] && on[p]) {
          const q = box[lab[p]];
          const x = p % w, y = (p - x) / w;
          q.x0 = Math.min(q.x0, x), q.x1 = Math.max(q.x1, x), q.y0 = Math.min(q.y0, y), q.y1 = Math.max(q.y1, y), q.k++;
        }
      let joined = false;
      box.forEach((q, k) => {
        if (!k || q.k < H * H * 0.08) return;
        const qh = q.y1 - q.y0 + 1;
        const gap = q.x1 < b.x0 ? b.x0 - q.x1 : q.x0 - b.x1;
        // its own height near the words', beside them, overlapping their band
        if (qh < 0.5 * H || qh > 2 * H || gap > 1.4 * H || Math.min(q.y1, b.y1) - Math.max(q.y0, b.y0) < 0.4 * H) return;
        for (let p = 0; p < n; p++) if (lab[p] === k && on[p]) lead.a[p] = 255;
        joined = true;
      });
      if (joined) lead.name = "Logo";
    }
  }
  const all = [...plates.map((p) => ({ a: p.a, area: p.area, name: [...p.lines].sort((x, y) => lh(y) - lh(x))[0]?.s ?? "Plate", y: p.y0, x: p.x0 })), ...made.map((m) => ({ a: m.a, area: m.area, name: m.name, y: m.b.y0, x: m.b.x0 }))];
  return all
    .filter((m) => m.area > 12)
    .sort((x, y) => x.y - y.y || x.x - y.x)
    .map((m) => ({ a: m.a, area: m.area, name: m.name.replace(/^[^\p{L}\p{N}$]+/u, "").slice(0, 60) || "Words" }));
}

/**
 * The layers a picture splits into by itself (after CapCut's AI Design): Vision's instances cut into their separate
 * pieces, plus the things that stand out from a plain ground Vision does not see (stars, marks, handwriting: pixels far
 * from the local ground colour, letters of a word joined), then the pieces that look alike (size, shape, colour: all
 * the stars) gathered into ONE layer. Small leftovers stay with the big piece of their own instance. Writes one grey
 * mask per layer into `rel`, the largest first (at the bottom), and returns their data-relative paths.
 */
async function autoMasks(rgb, vision, w, h, rel, at, graphic = []) {
  const n = w * h;
  const minA = Math.max(30, n * 0.0003);
  const cover = new Uint8Array(n);
  for (const v of vision) for (let p = 0; p < n; p++) if (v[p] > 40) cover[p] = 1;
  // the graphic layers (words, plates, a logo) are found already: they are neither ground nor marks
  const taken0 = new Uint8Array(n);
  for (const gl of graphic) for (let p = 0; p < n; p++) if (gl.a[p] > 40) (cover[p] = 1), (taken0[p] = 1);
  // the local ground colour: a box average of what no instance covers (twice: the second leaves the marks out too)
  const R = Math.max(8, Math.round(Math.min(w, h) / 12));
  const ground = (keep) => {
    const W1 = w + 1;
    const S = [new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1))];
    const C = new Float64Array(W1 * (h + 1));
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const i = (y + 1) * W1 + x + 1;
        const k = keep[p] ? 1 : 0;
        C[i] = C[i - 1] + C[i - W1] - C[i - W1 - 1] + k;
        for (let j = 0; j < 3; j++) S[j][i] = S[j][i - 1] + S[j][i - W1] - S[j][i - W1 - 1] + k * rgb[p * 3 + j];
      }
    const out = new Float32Array(n * 3);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - R);
      const y1 = Math.min(h, y + R + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - R);
        const x1 = Math.min(w, x + R + 1);
        const box = (A) => A[y1 * W1 + x1] - A[y0 * W1 + x1] - A[y1 * W1 + x0] + A[y0 * W1 + x0];
        const c = box(C);
        for (let j = 0; j < 3; j++) out[(y * w + x) * 3 + j] = c > 0 ? box(S[j]) / c : -1;
      }
    }
    return out;
  };
  const far = (g, p) => (g[p * 3] < 0 ? 0 : Math.hypot(rgb[p * 3] - g[p * 3], rgb[p * 3 + 1] - g[p * 3 + 1], rgb[p * 3 + 2] - g[p * 3 + 2]));
  let keep = new Uint8Array(n);
  for (let p = 0; p < n; p++) keep[p] = cover[p] ? 0 : 1;
  let g = ground(keep);
  const keep2 = new Uint8Array(n);
  for (let p = 0; p < n; p++) keep2[p] = keep[p] && far(g, p) < 40 ? 1 : 0;
  g = ground(keep2);
  keep = keep2;
  const inkA = new Uint8Array(n); // soft: 0 at 25 from the ground, full at 60
  let inkCount = 0;
  let open = 0;
  for (let p = 0; p < n; p++) {
    if (cover[p]) continue;
    open++;
    const d = far(g, p);
    inkA[p] = Math.round(Math.max(0, Math.min(1, (d - 25) / 35)) * 255);
    if (inkA[p] > 128) inkCount++;
  }
  // only on a plain ground: in a busy photo everything stands out, and Vision's instances are the layers
  // the ground's own spread: a card or a wall of one colour is plain, a photo's light and shade are not
  let m0 = [0, 0, 0];
  let kc = 0;
  for (let p = 0; p < n; p++) if (keep[p] && g[p * 3] >= 0) (m0[0] += g[p * 3]), (m0[1] += g[p * 3 + 1]), (m0[2] += g[p * 3 + 2]), kc++;
  m0 = m0.map((v) => v / Math.max(1, kc));
  let spreadG = 0;
  let grain = 0;
  for (let p = 0; p < n; p++) if (keep[p] && g[p * 3] >= 0) (spreadG += Math.hypot(g[p * 3] - m0[0], g[p * 3 + 1] - m0[1], g[p * 3 + 2] - m0[2])), (grain += far(g, p));
  spreadG /= Math.max(1, kc);
  grain /= Math.max(1, kc);
  if (process.env.SEPARATE_DEBUG) console.error("separate: ground", { spreadG, grain, ink: inkCount / Math.max(1, open), open: open / n });
  const plain = open > n * 0.05 && inkCount < open * 0.15 && spreadG < 14 && grain < 10;
  const list = []; // { a: Uint8Array alpha (full), src: "v" | "ink", inst, area, bw, bh, fill, col }
  const describe = (a, src, inst) => {
    let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0, r = 0, gg = 0, b = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (a[p] <= 128) continue;
        area++;
        r += rgb[p * 3];
        gg += rgb[p * 3 + 1];
        b += rgb[p * 3 + 2];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    if (!area) return null;
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    return { a, src, inst, area, bw, bh, fill: area / (bw * bh), col: [r / area, gg / area, b / area] };
  };
  // grow a label map into the soft edge around it (a few pixels), so a piece keeps its own soft border
  const spread = (lab, soft, steps) => {
    for (let s = 0; s < steps; s++) {
      const next = lab.slice();
      for (let p = 0; p < n; p++) {
        if (lab[p] || !soft[p]) continue;
        const x = p % w;
        const q = x > 0 && lab[p - 1] ? lab[p - 1] : x < w - 1 && lab[p + 1] ? lab[p + 1] : p >= w && lab[p - w] ? lab[p - w] : p < n - w && lab[p + w] ? lab[p + w] : 0;
        if (q) next[p] = q;
      }
      lab = next;
    }
    return lab;
  };
  // Vision's instances, each cut into its pieces
  vision.forEach((v, inst) => {
    const on = new Uint8Array(n);
    let all = 0;
    let mine = 0;
    for (let p = 0; p < n; p++) {
      on[p] = v[p] > 128 && !taken0[p] ? 1 : 0;
      if (v[p] > 128) (all++, mine += on[p]);
    }
    // an instance that is mostly words or plates found above: those are its layers
    if (mine < all * 0.5) return;
    let { lab, count } = pieces(on, w, h);
    lab = spread(lab, v.map((x) => (x > 10 ? 1 : 0)), 4);
    const parts = [];
    for (let k = 1; k <= count; k++) {
      const a = new Uint8Array(n);
      for (let p = 0; p < n; p++) if (lab[p] === k) a[p] = v[p];
      for (let p = 0; p < n; p++) if (taken0[p]) a[p] = 0;
      const d = describe(a, "v", inst);
      if (d) parts.push(d);
    }
    parts.sort((x, y) => y.area - x.area);
    // crumbs go with the instance's big piece
    const big = parts[0];
    for (const q of parts.slice(1)) if (q.area < minA && big) for (let p = 0; p < n; p++) big.a[p] = Math.max(big.a[p], q.a[p]);
    for (const q of parts) if (q === big || q.area >= minA) list.push(q);
  });
  if (plain) {
    // marks on the ground: a word's letters (and a star's points) joined by a little growth before they are counted
    const on = new Uint8Array(n);
    for (let p = 0; p < n; p++) on[p] = inkA[p] > 128 ? 1 : 0;
    const joined = grow(on, w, h, Math.max(2, Math.round(Math.min(w, h) / 160)));
    const { lab, count } = pieces(joined, w, h);
    const size = new Float64Array(count + 1);
    for (let p = 0; p < n; p++) if (lab[p] && inkA[p] > 128) size[lab[p]]++;
    const parts = Array.from({ length: count + 1 }, (_, k) => (k && size[k] >= minA ? new Uint8Array(n) : null));
    for (let p = 0; p < n; p++) {
      const a = parts[lab[p]];
      if (a && inkA[p]) a[p] = inkA[p];
    }
    for (const a of parts) {
      if (!a) continue;
      const d = describe(a, "ink", -1);
      if (d && d.area >= minA && d.area < n * 0.15) list.push(d);
    }
  }
  // gather what looks alike: similar size, shape and colour, small enough to be "many of a kind"
  const up = list.map((_, i) => i);
  const root = (i) => (up[i] === i ? i : (up[i] = root(up[i])));
  const alike = (x, y) => {
    if (x.area > n * 0.08 || y.area > n * 0.08) return false;
    const ar = Math.max(x.area, y.area) / Math.min(x.area, y.area);
    const sx = x.bw / x.bh;
    const sy = y.bw / y.bh;
    const shape = Math.max(sx, sy) / Math.min(sx, sy);
    const col = Math.hypot(x.col[0] - y.col[0], x.col[1] - y.col[1], x.col[2] - y.col[2]);
    return ar < 3 && shape < 1.8 && Math.abs(x.fill - y.fill) < 0.2 && col < 48;
  };
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) if (alike(list[i], list[j])) up[root(j)] = root(i);
  const groups = new Map();
  list.forEach((d, i) => {
    const r = root(i);
    const g0 = groups.get(r) ?? { a: new Uint8Array(n), area: 0 };
    for (let p = 0; p < n; p++) if (d.a[p] > g0.a[p]) g0.a[p] = d.a[p];
    g0.area += d.area;
    groups.set(r, g0);
  });
  const out = [];
  // the graphic layers go on top, in reading order (the first read is the lowest of them)
  const sorted = [...[...groups.values()].sort((x, y) => y.area - x.area), ...graphic];
  for (let i = 0; i < sorted.length; i++) {
    const file = path.join(rel, `auto-${i + 1}.png`);
    await png(Buffer.from(sorted[i].a), w, h, "gray", at(file));
    out.push({ file, name: sorted[i].name });
  }
  return out;
}

/**
 * Split a data-relative picture into layers. `masks`: data-relative grey masks (white is the thing), bottom first;
 * none: Apple Vision's instance masks. Returns the `layers` a node keeps (see AGENTS.md, Separate layers).
 */
export async function separate(data, board, src, masks) {
  const at = (p) => path.join(data, p.startsWith("/") ? path.join("public", p) : p);
  const full = path.resolve(at(src));
  if (!full.startsWith(data)) throw new Error("That picture is outside the data folder.");
  const auto = !masks?.length;
  if (auto) {
    const { lift } = await import("./lift.mjs");
    // no subject is fine here: the things on a plain ground are found below
    masks = await lift(data, board, src, "masks").catch(() => []);
  }
  masks = masks.map(String);
  for (const m of masks) if (!path.resolve(at(m)).startsWith(data)) throw new Error("That mask is outside the data folder.");
  const { w, h } = await sizeOf(full);
  const key = `${path.basename(src).replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "").slice(0, 40)}-${createHash("sha1").update(`${src}|${auto ? "auto4|" : ""}${masks.join("|")}`).digest("hex").slice(0, 10)}`;
  const rel = path.join("media", board.replace(/[^\w-]+/g, ""), "layers", key);
  const dir = at(rel);
  const done = path.join(dir, "layers.json");
  if (existsSync(done)) return JSON.parse(await readFile(done, "utf8"));
  await mkdir(dir, { recursive: true });
  const rgb = await pixels(full, w, h, "rgb24");
  const n = w * h;
  let names = [];
  if (auto) {
    // round 8: the words, plates and logo of a design (Vision's text reader), then Vision's things and the marks
    const { readText } = await import("./lift.mjs");
    const lines = await readText(full).catch(() => []);
    const graphic = lines.length ? graphicLayers(rgb, w, h, lines) : [];
    const found = await autoMasks(rgb, await Promise.all(masks.map((m) => pixels(at(m), w, h, "gray"))), w, h, rel, at, graphic);
    masks = found.map((f) => f.file);
    names = found.map((f) => f.name);
    if (!masks.length) throw new Error("Nothing stands apart from the background here.");
  }
  // each mask's share: a later mask is on top and takes its pixels from the ones under it
  const raw = await Promise.all(masks.map((m) => pixels(at(m), w, h, "gray")));
  const taken = new Float32Array(n);
  const alpha = new Array(raw.length);
  for (let i = raw.length - 1; i >= 0; i--) {
    const a = new Uint8Array(n);
    const m = raw[i];
    for (let p = 0; p < n; p++) {
      const v = (m[p] / 255) * (1 - taken[p]);
      a[p] = Math.round(v * 255);
      taken[p] += v;
    }
    alpha[i] = a;
  }
  const items = [];
  const gap = new Uint8Array(n);
  const pad = 2;
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i];
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    let solid = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = a[y * w + x];
        if (v > 10) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
        if (v > 128) solid++;
      }
    // a layer that kept almost nothing (another one took it) is dropped
    if (x1 < 0 || solid < (names[i] ? 12 : n * 0.001)) continue;
    x0 = Math.max(0, x0 - pad);
    y0 = Math.max(0, y0 - pad);
    x1 = Math.min(w - 1, x1 + pad);
    y1 = Math.min(h - 1, y1 + pad);
    const cw = x1 - x0 + 1;
    const ch = y1 - y0 + 1;
    const out = Buffer.alloc(cw * ch * 4);
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++) {
        const s = (y + y0) * w + (x + x0);
        const o = (y * cw + x) * 4;
        out[o] = rgb[s * 3];
        out[o + 1] = rgb[s * 3 + 1];
        out[o + 2] = rgb[s * 3 + 2];
        out[o + 3] = a[s];
        if (a[s] > 10) gap[s] = 1;
      }
    const file = path.join(rel, `layer-${items.length + 1}.png`);
    await png(out, cw, ch, "rgba", at(file));
    items.push({ id: `l${items.length + 1}`, src: file, mask: masks[i], x: x0 / w, y: y0 / h, w: cw / w, h: ch / h, ...(names[i] ? { name: names[i] } : {}) });
  }
  if (!items.length) throw new Error("Nothing stands apart from the background here.");
  // the gap, grown a little past the soft edges, filled
  const hole = grow(gap, w, h, Math.max(4, Math.round(Math.min(w, h) / 70)));
  const holeBuf = Buffer.alloc(n);
  for (let p = 0; p < n; p++) holeBuf[p] = hole[p] ? 255 : 0;
  const holeFile = path.join(rel, "gap.png");
  await png(holeBuf, w, h, "gray", at(holeFile));
  const bgFile = path.join(rel, "background.png");
  let how = "blur";
  const py = await opencv();
  if (py) {
    try {
      const script = path.join(dir, "inpaint.py");
      await writeFile(script, INPAINT);
      await run(py, ["-I", script, full, at(holeFile), at(bgFile)]);
      how = "inpaint";
    } catch (err) {
      console.error("separate: OpenCV inpaint failed, using the blur fill:", err.message);
    }
  }
  if (how === "blur") {
    const fill = Buffer.from(rgb);
    pushPull(fill, hole, w, h);
    await png(fill, w, h, "rgb24", at(bgFile));
  }
  // the background with the gap painted red: what Fill with AI shows the model
  const bg = await pixels(at(bgFile), w, h, "rgb24");
  for (let p = 0; p < n; p++)
    if (hole[p]) {
      bg[p * 3] = Math.round(bg[p * 3] * 0.35 + 255 * 0.65);
      bg[p * 3 + 1] = Math.round(bg[p * 3 + 1] * 0.35 + 42 * 0.65);
      bg[p * 3 + 2] = Math.round(bg[p * 3 + 2] * 0.35 + 42 * 0.65);
    }
  const markedFile = path.join(rel, "gap-marked.png");
  await png(bg, w, h, "rgb24", at(markedFile));
  const result = { of: src, bg: bgFile, fill: how, gap: holeFile, marked: markedFile, size: [w, h], items };
  await writeFile(done, JSON.stringify(result, null, 2));
  return result;
}
