import type { Box, Node } from "./types";

export const bounds = (list: Box[]): Box => {
  const x = Math.min(...list.map((n) => n.x));
  const y = Math.min(...list.map((n) => n.y));
  return {
    x,
    y,
    w: Math.max(...list.map((n) => n.x + n.w)) - x,
    h: Math.max(...list.map((n) => n.y + n.h)) - y,
  };
};

export const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const contains = (outer: Box, inner: Box) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** The smallest section that holds a node's centre. */
export function sectionOf(n: Node, nodes: Node[]) {
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  let best: Node | undefined;
  for (const s of nodes) {
    if (s.type !== "section" || s.id === n.id || s.page !== n.page) continue;
    if (cx < s.x || cy < s.y || cx > s.x + s.w || cy > s.y + s.h) continue;
    if (n.type === "section" && s.w * s.h <= n.w * n.h) continue;
    if (!best || s.w * s.h < best.w * best.h) best = s;
  }
  return best?.id;
}

/** Set `in` on every node and keep the key order readable. */
export function withSections(nodes: Node[]): Node[] {
  return nodes.map((n) => {
    const inside = sectionOf(n, nodes);
    const { id, type, page, in: _old, ...rest } = n;
    return (inside ? { id, type, page, in: inside, ...rest } : { id, type, page, ...rest }) as Node;
  });
}

/** A selection plus everything its sections hold, at any depth. */
export function withChildren(ids: Set<string>, nodes: Node[]) {
  const out = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of nodes)
      if (n.in && out.has(n.in) && !out.has(n.id)) {
        out.add(n.id);
        grew = true;
      }
  }
  return out;
}

/** The selection without nodes whose section is also selected (they move with it anyway). */
export function topLevel(ids: Set<string>, nodes: Node[]) {
  const all = withChildren(ids, nodes);
  return nodes.filter((n) => ids.has(n.id) && !(n.in && all.has(n.in) && n.in !== n.id && ids.has(n.in)));
}

export type AlignMode = "left" | "right" | "top" | "bottom" | "hcenter" | "vcenter";

export function align(list: Node[], mode: AlignMode): Map<string, { x: number; y: number }> {
  const b = bounds(list);
  const out = new Map<string, { x: number; y: number }>();
  for (const n of list) {
    let { x, y } = n;
    if (mode === "left") x = b.x;
    if (mode === "right") x = b.x + b.w - n.w;
    if (mode === "hcenter") x = Math.round(b.x + b.w / 2 - n.w / 2);
    if (mode === "top") y = b.y;
    if (mode === "bottom") y = b.y + b.h - n.h;
    if (mode === "vcenter") y = Math.round(b.y + b.h / 2 - n.h / 2);
    out.set(n.id, { x, y });
  }
  return out;
}

/** Tidy up like Figma: keep the rows you roughly made, even out the gaps. */
export function tidy(list: Node[], gap = 24): Map<string, { x: number; y: number }> {
  const sorted = [...list].sort((a, b) => a.y - b.y);
  const rows: Node[][] = [];
  for (const n of sorted) {
    const row = rows.find((r) => r.some((m) => n.y < m.y + m.h * 0.5 && n.y + n.h * 0.5 > m.y));
    if (row) row.push(n);
    else rows.push([n]);
  }
  const b = bounds(list);
  const out = new Map<string, { x: number; y: number }>();
  let y = b.y;
  for (const row of rows) {
    row.sort((a, c) => a.x - c.x);
    let x = b.x;
    for (const n of row) {
      out.set(n.id, { x, y });
      x += n.w + gap;
    }
    y += Math.max(...row.map((n) => n.h)) + gap + (row.some((n) => n.caption) ? 40 : 0);
  }
  return out;
}

/** Snap a moving box to the edges and centres of other boxes. Returns the shift and the guide lines. */
export function snapToOthers(moving: Box, others: Box[], threshold: number) {
  const xs = [moving.x, moving.x + moving.w / 2, moving.x + moving.w];
  const ys = [moving.y, moving.y + moving.h / 2, moving.y + moving.h];
  let bestX: { d: number; line: number } | null = null;
  let bestY: { d: number; line: number } | null = null;
  for (const o of others) {
    for (const line of [o.x, o.x + o.w / 2, o.x + o.w])
      for (const v of xs) {
        const d = line - v;
        if (Math.abs(d) <= threshold && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, line };
      }
    for (const line of [o.y, o.y + o.h / 2, o.y + o.h])
      for (const v of ys) {
        const d = line - v;
        if (Math.abs(d) <= threshold && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, line };
      }
  }
  return {
    dx: bestX?.d ?? 0,
    dy: bestY?.d ?? 0,
    guides: { x: bestX?.line, y: bestY?.line },
  };
}

/** Where a connector leaves a box towards a point: the middle of the nearest side. */
export function anchor(b: Box, toward: { x: number; y: number }) {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (Math.abs(dx) / b.w > Math.abs(dy) / b.h) return { x: dx > 0 ? b.x + b.w : b.x, y: cy, side: dx > 0 ? "r" : "l" };
  return { x: cx, y: dy > 0 ? b.y + b.h : b.y, side: dy > 0 ? "b" : "t" };
}

/** Smooth step between two zoom levels, 0 to 1. */
export const smooth = (k: number, from: number, to: number) => {
  const t = Math.min(1, Math.max(0, (k - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Two dot grids that cross-fade as you zoom, so the grid never jumps. */
export function dots(k: number) {
  const base = 32 * k;
  const level = Math.floor(Math.log2(base / 16));
  const fine = base / 2 ** level; // 16 to 32 px on screen
  const fade = (fine - 16) / 16; // fine dots fade in as they spread out
  return { fine, coarse: fine * 2, fade };
}

/**
 * Move a section, with everything in it, into another section (or out to the top of its page when `parent` is null).
 * It goes below what the new parent already holds. The parent and the sections around it grow to fit, and whatever
 * sits below the parent moves down by the same amount, so nothing ends up overlapping or in the wrong section.
 */
export function placeIn(all: Node[], id: string, parent: string | null): Node[] {
  const s = all.find((n) => n.id === id);
  if (!s) return all;
  const mine = all.filter((n) => n.page === s.page);
  const sub = withChildren(new Set([id]), mine);
  if (parent && sub.has(parent)) return all;
  const rest = mine.filter((n) => !sub.has(n.id));
  const byId = new Map(all.map((n) => [n.id, n]));
  const P = parent ? byId.get(parent) : undefined;
  let nx: number;
  let ny: number;
  let grow = 0;
  let right = 0;
  if (P) {
    const inside = rest.filter((n) => n.in === P.id);
    const bottom = inside.length ? Math.max(...inside.map((n) => n.y + n.h)) : P.y + 80;
    nx = P.x + 60;
    ny = bottom + 80;
    grow = Math.max(0, ny + s.h + 60 - (P.y + P.h));
    right = Math.max(P.x + P.w, nx + s.w + 60);
  } else {
    const top = rest.filter((n) => !n.in);
    nx = top.length ? Math.min(...top.map((n) => n.x)) : 0;
    ny = rest.length ? Math.max(...rest.map((n) => n.y + n.h)) + 240 : 0;
  }
  const dx = Math.round(nx - s.x);
  const dy = Math.round(ny - s.y);
  const ancestors: Node[] = [];
  for (let a = P; a; a = a.in ? byId.get(a.in) : undefined) ancestors.push(a);
  const up = new Set(ancestors.map((a) => a.id));
  // Whatever sits below the parent moves down by what it grew, whatever sits to its right moves right.
  let down = new Set<string>();
  let side = new Set<string>();
  const wider = P ? Math.max(0, right - (P.x + P.w)) : 0;
  if (P) {
    const line = P.y + P.h;
    const edge = P.x + P.w;
    const others = rest.filter((n) => !up.has(n.id));
    if (grow) down = withChildren(new Set(others.filter((n) => n.y >= line && n.x < right && n.x + n.w > P.x).map((n) => n.id)), rest);
    if (wider) side = withChildren(new Set(others.filter((n) => n.x >= edge && n.y < line + grow && n.y + n.h > P.y).map((n) => n.id)), rest);
  }
  return all.map((n) => {
    if (sub.has(n.id)) return { ...n, x: n.x + dx, y: n.y + dy };
    if (up.has(n.id)) return { ...n, w: n.w + wider, h: n.h + grow };
    if (down.has(n.id) || side.has(n.id)) return { ...n, x: n.x + (side.has(n.id) ? wider : 0), y: n.y + (down.has(n.id) ? grow : 0) };
    return n;
  });
}

/** The ways Arrange lays out a section, in the order a click cycles through them. */
export const LAYOUTS = ["Grid", "One row", "One column", "Notes beside pictures", "Biggest first"] as const;

/**
 * Lay out a section's direct contents (sub-sections move with everything in them). Returns each item's new top-left,
 * and the section's new size. Reading order is kept, except where the layout says otherwise.
 */
export function arrangeSection(section: Node, all: Node[], layout: number) {
  const kids = all.filter((n) => n.in === section.id).sort((a, b) => a.y - b.y || a.x - b.x);
  const GAP = 40;
  const PAD = 40;
  const TOP = 60;
  const x0 = section.x + PAD;
  const y0 = section.y + TOP;
  const pos = new Map<string, { x: number; y: number }>();
  const mode = LAYOUTS[((layout % LAYOUTS.length) + LAYOUTS.length) % LAYOUTS.length];
  const grid = (list: Node[], left: number, top: number, cols: number) => {
    let y = top;
    let right = left;
    for (let i = 0; i < list.length; i += cols) {
      const row = list.slice(i, i + cols);
      let x = left;
      for (const n of row) {
        pos.set(n.id, { x, y });
        x += n.w + GAP;
      }
      right = Math.max(right, x - GAP);
      y += Math.max(...row.map((n) => n.h)) + GAP;
    }
    return { right, bottom: y - GAP };
  };
  let box = { right: x0, bottom: y0 };
  if (mode === "Grid") box = grid(kids, x0, y0, Math.max(1, Math.ceil(Math.sqrt(kids.length))));
  else if (mode === "One row") box = grid(kids, x0, y0, kids.length || 1);
  else if (mode === "One column") box = grid(kids, x0, y0, 1);
  else if (mode === "Biggest first") {
    const big = [...kids].sort((a, b) => b.w * b.h - a.w * a.h);
    box = grid(big, x0, y0, Math.max(1, Math.ceil(Math.sqrt(big.length))));
  } else {
    const words = kids.filter((n) => n.type === "note" || n.type === "text" || n.type === "link");
    const rest = kids.filter((n) => !words.includes(n));
    const left = words.length ? grid(words, x0, y0, 1) : { right: x0 - GAP, bottom: y0 };
    const right = rest.length ? grid(rest, left.right + GAP * (words.length ? 1.5 : 1), y0, Math.max(1, Math.ceil(Math.sqrt(rest.length)))) : left;
    box = { right: Math.max(left.right, right.right), bottom: Math.max(left.bottom, right.bottom) };
  }
  return { pos, w: Math.max(240, box.right - section.x + PAD), h: Math.max(160, box.bottom - section.y + PAD), mode };
}

/* ---------- A film's section: its shots in auto layout ---------- */

const FLOW = { pad: 40, top: 40, gx: 24, gy: 64 };

/** The film a section stands for: its whole-film video, when it also holds shots. */
export function filmOfSection(sec: Node, all: Node[]) {
  if (sec.type !== "section") return undefined;
  const kids = all.filter((n) => n.in === sec.id);
  const whole = kids.find((n) => n.type === "video" && n.whole && n.src);
  return whole && kids.some((n) => n.type === "image" && n.shot) ? whole : undefined;
}

/** Not drawn on the board: a film section's whole-film player and every sound line (their data stays). */
export const hiddenOnBoard = (n: Node, all: Node[]) =>
  n.type === "sound" || (n.type === "video" && !!n.whole && !!n.in && !!all.find((s) => s.id === n.in && filmOfSection(s, all)));

/** The frames of a film section in order: rows from top to bottom (by centre), then left to right. */
export function framesInOrder(sec: Node, all: Node[]) {
  const frames = all.filter((n) => n.in === sec.id && (n.type === "image" || (n.type === "video" && !n.whole)));
  if (!frames.length) return frames;
  const hs = frames.map((n) => n.h).sort((a, b) => a - b);
  const pitch = hs[hs.length >> 1] + FLOW.gy;
  const top = Math.min(...frames.map((n) => n.y + n.h / 2));
  return frames.sort((a, b) => Math.round((a.y + a.h / 2 - top) / pitch) - Math.round((b.y + b.h / 2 - top) / pitch) || a.x + a.w / 2 - (b.x + b.w / 2));
}

/**
 * Auto layout for every film section that has it on: notes and links in a row on top, then the shots in a wrap grid
 * (each at its own size, in order), the section as tall as that. The width is yours; the hidden player sits in a corner.
 * `only` limits it to some sections (a live resize).
 */
export function flowFilms(all: Node[], only?: Set<string>): Node[] {
  const moved = new Map<string, Partial<Node>>();
  for (const sec of all) {
    if (sec.type !== "section" || sec.flow === false || (only && !only.has(sec.id))) continue;
    const whole = filmOfSection(sec, all);
    if (!whole) continue;
    const kids = all.filter((n) => n.in === sec.id);
    const frames = framesInOrder(sec, all);
    const head = kids.filter((n) => !frames.includes(n) && !hiddenOnBoard(n, all)).sort((a, b) => a.y - b.y || a.x - b.x);
    const widest = Math.max(240, ...frames.map((n) => n.w), ...head.map((n) => n.w));
    const w = Math.max(sec.w, widest + 2 * FLOW.pad);
    const left = sec.x + FLOW.pad,
      right = sec.x + w - FLOW.pad;
    let y = sec.y + FLOW.top;
    const place = (list: Node[], gy: number) => {
      let x = left,
        rowH = 0;
      for (const n of list) {
        if (x > left && x + n.w > right) (y += rowH + gy), (x = left), (rowH = 0);
        if (n.x !== x || n.y !== y) moved.set(n.id, { ...moved.get(n.id), x, y });
        // a section inside moves with everything in it
        if (n.type === "section") for (const k of withChildren(new Set([n.id]), all)) if (k !== n.id) {
          const c = all.find((q) => q.id === k)!;
          moved.set(k, { x: c.x + x - n.x, y: c.y + y - n.y });
        }
        x += n.w + FLOW.gx;
        rowH = Math.max(rowH, n.h);
      }
      if (list.length) y += rowH + gy;
    };
    place(head, FLOW.gx);
    place(frames, FLOW.gy);
    // the hidden player and sound lines: small, in the top corner, so they always stay inside
    for (const n of kids)
      if (hiddenOnBoard(n, all)) {
        const hw = n.type === "video" ? { w: 16, h: Math.max(1, Math.round((16 * n.h) / Math.max(1, n.w))) } : { w: 1, h: 1 };
        if (n.x !== left || n.y !== sec.y + FLOW.top || n.w !== hw.w || n.h !== hw.h) moved.set(n.id, { x: left, y: sec.y + FLOW.top, ...hw });
      }
    const h = Math.max(160, y - FLOW.gy + FLOW.gy / 2 + FLOW.pad - sec.y - 20);
    if (h !== sec.h || w !== sec.w) moved.set(sec.id, { w, h });
  }
  return moved.size ? all.map((n) => (moved.has(n.id) ? { ...n, ...moved.get(n.id) } : n)) : all;
}

/**
 * Put a film section's frames in this order (ids first, in that order; the rest after, as they are), then lay it out.
 * With no ids: the film's own order (its shots by where they start in it).
 */
export function orderFrames(all: Node[], secId: string, ids?: string[]): Node[] {
  const sec = all.find((n) => n.id === secId);
  if (!sec) return all;
  const frames = framesInOrder(sec, all);
  const rank = (n: Node) => {
    const i = ids ? ids.indexOf(n.id) : -1;
    // a shot's place in its film: `at` when it was cut from other sources, else where it starts in the film
    const t = Number(n.shot?.at ?? n.shot?.start);
    return ids ? (i < 0 ? 1e9 + frames.indexOf(n) : i) : Number.isFinite(t) && /-shot-\d+$/.test(n.id) ? t : 1e9 + frames.indexOf(n);
  };
  const sorted = [...frames].sort((a, b) => rank(a) - rank(b));
  // one long row in that order: the layout wraps it
  const y = sec.y + 40;
  const pos = new Map(sorted.map((n, i) => [n.id, { x: sec.x + 40 + i * 100000, y }]));
  return flowFilms(all.map((n) => (pos.has(n.id) ? { ...n, ...pos.get(n.id)! } : n)), new Set([secId]));
}
