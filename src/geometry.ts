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
export type Guides = { x?: number; y?: number; x0?: number; x1?: number; y0?: number; y1?: number };

/**
 * Snap a moving box to the edges and centres of the others. The guides it returns run only between the moving box
 * and the box it lines up with (x: a vertical line at x from y0 to y1; y: a horizontal one), never across the board.
 */
export function snapToOthers(moving: Box, others: Box[], threshold: number, reach = Infinity) {
  const xs = [moving.x, moving.x + moving.w / 2, moving.x + moving.w];
  const ys = [moving.y, moving.y + moving.h / 2, moving.y + moving.h];
  let bestX: { d: number; line: number; o: Box } | null = null;
  let bestY: { d: number; line: number; o: Box } | null = null;
  for (const o of others) {
    // only what is near: a thing far across the board does not pull, and so never draws a long line
    if (gapY(moving, o) <= reach)
    for (const line of [o.x, o.x + o.w / 2, o.x + o.w])
      for (const v of xs) {
        const d = line - v;
        if (Math.abs(d) <= threshold && (!bestX || Math.abs(d) < Math.abs(bestX.d) || (Math.abs(d) === Math.abs(bestX.d) && gapY(moving, o) < gapY(moving, bestX.o)))) bestX = { d, line, o };
      }
    if (gapX(moving, o) <= reach)
    for (const line of [o.y, o.y + o.h / 2, o.y + o.h])
      for (const v of ys) {
        const d = line - v;
        if (Math.abs(d) <= threshold && (!bestY || Math.abs(d) < Math.abs(bestY.d) || (Math.abs(d) === Math.abs(bestY.d) && gapX(moving, o) < gapX(moving, bestY.o)))) bestY = { d, line, o };
      }
  }
  const dx = bestX?.d ?? 0;
  const dy = bestY?.d ?? 0;
  const m = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h };
  const guides: Guides = {};
  if (bestX) Object.assign(guides, { x: bestX.line, y0: Math.min(m.y, bestX.o.y), y1: Math.max(m.y + m.h, bestX.o.y + bestX.o.h) });
  if (bestY) Object.assign(guides, { y: bestY.line, x0: Math.min(m.x, bestY.o.x), x1: Math.max(m.x + m.w, bestY.o.x + bestY.o.w) });
  return { dx, dy, guides };
}
const gapY = (a: Box, b: Box) => Math.max(0, b.y - (a.y + a.h), a.y - (b.y + b.h));
const gapX = (a: Box, b: Box) => Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));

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

/**
 * The one default size of a picture or clip card for its shape (round 20): a new image or video node and every
 * breakdown shot are this size, so cards of the same shape match. Every shape gets the same area as a 320 x 180 card
 * (16:9 is 320 x 180, 9:16 is 180 x 320, a square 240 x 240).
 */
export const CARD_AREA = 320 * 180;
export function cardSize(aspect: number): { w: number; h: number } {
  const a = Number.isFinite(aspect) && aspect > 0 ? Math.min(4, Math.max(0.25, aspect)) : 16 / 9;
  const w = Math.round(Math.sqrt(CARD_AREA * a));
  return { w, h: Math.round(w / a) };
}
/** Widths breakdowns used to give their shots before every card had one size; such a shot takes the new size. */
const OLD_SHOT_W = new Set([240, 150]);

/** The film a section stands for: its whole-film video, when it also holds shots. */
export function filmOfSection(sec: Node, all: Node[]) {
  if (sec.type !== "section") return undefined;
  const kids = all.filter((n) => n.in === sec.id);
  const whole = kids.find((n) => n.type === "video" && n.whole && n.src);
  return whole && kids.some((n) => n.type === "image" && n.shot) ? whole : undefined;
}

/**
 * The cut a section stands for in the Studio. A film's section: its whole film's own cut (`id` the whole video's id).
 * Any other section holding pictures or clips (shots copied from several films, stills, footage) is a film of its own,
 * cut `cut-<section id>`, made from its cards in reading order; `film` is the first film it uses (else its first picture).
 * A section holding just one plain clip (and no pictures) is that clip's own timeline instead; a wall is never a cut.
 */
export function cutOfSection(sec: Node, all: Node[]): { id: string; film: string; whole?: Node } | undefined {
  if (sec.type !== "section") return undefined;
  const whole = filmOfSection(sec, all);
  if (whole) return { id: whole.id, film: whole.src!, whole };
  if (sec.wall) return undefined;
  const local = (p?: string) => !!p && !p.startsWith("/");
  const frames = all.filter((n) => n.in === sec.id && local(n.src) && (n.type === "image" || (n.type === "video" && !n.whole)));
  if (!frames.length || (frames.length === 1 && frames[0].type === "video")) return undefined;
  // a section of pictures alone stays a free mood board: it takes a clip or a shot card to make it a film
  if (!frames.some((n) => n.type === "video" || (n.shot && !n.shot.still))) return undefined;
  const ordered = framesInOrder(sec, all).filter((n) => frames.includes(n));
  const filmOf = (n: Node) => (n.type === "video" ? n.src : n.shot && !n.shot.still ? (typeof n.shot.film === "string" ? n.shot.film : n.src!.replace(/\/[^/]+$/, ".mp4")) : undefined);
  const film = ordered.map(filmOf).find((f) => !!f) ?? ordered[0].src!;
  return { id: `cut-${sec.id}`, film };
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
/** A wall's insides: the same padding and gap as a film's section (board px). */
export const WALL = { pad: 40, gap: 24, minH: 120 };

/** The width a wall needs to hold its cards at their own size: the widest one plus the padding. */
export function wallWidth(sec: Node, all: Node[]) {
  const kids = all.filter((n) => n.in === sec.id && !hiddenOnBoard(n, all));
  return Math.max(160, ...kids.map((n) => n.w + 2 * WALL.pad));
}

/**
 * A wall (a section with `wall`) stacks what is in it: one column, in the order the cards sit top to bottom, and the
 * wall grows or shrinks to hold them. Every card keeps its own width (so it can be resized in the wall); only a card
 * wider than the column is brought down to it (pictures and films keep their shape). Dropping a card into a wall puts
 * it where its middle is.
 */
function stackWall(sec: Node, all: Node[], moved: Map<string, Partial<Node>>) {
  const kids = all.filter((n) => n.in === sec.id && !hiddenOnBoard(n, all)).sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
  const inner = Math.max(40, sec.w - 2 * WALL.pad);
  let y = sec.y + WALL.pad;
  for (const n of kids) {
    const x = sec.x + WALL.pad;
    const media = n.type === "image" || n.type === "video";
    const w = Math.min(n.w, inner);
    const h = media && n.w > 0 && w !== n.w ? Math.round((n.h * w) / n.w) : n.h;
    if (n.x !== x || n.y !== y || n.w !== w || n.h !== h) moved.set(n.id, { x, y, w, h });
    if (n.type === "section")
      for (const k of withChildren(new Set([n.id]), all))
        if (k !== n.id) {
          const c = all.find((q) => q.id === k)!;
          moved.set(k, { x: c.x + x - n.x, y: c.y + y - n.y });
        }
    y += h + WALL.gap;
  }
  const h = Math.max(WALL.minH, y - (kids.length ? WALL.gap : 0) + WALL.pad - sec.y);
  if (h !== sec.h) moved.set(sec.id, { h });
}

export function flowFilms(all: Node[], only?: Set<string>): Node[] {
  const moved = new Map<string, Partial<Node>>();
  for (const sec of all) {
    if (sec.type === "section" && sec.wall && (!only || only.has(sec.id))) {
      stackWall(sec, all, moved);
      continue;
    }
    if (sec.type !== "section" || sec.flow === false || (only && !only.has(sec.id))) continue;
    if (!cutOfSection(sec, all)) continue;
    const kids = all.filter((n) => n.in === sec.id);
    // a breakdown shot still at an old default size takes the one card size for its shape
    const frames = framesInOrder(sec, all).map((n) => {
      if (n.type !== "image" || !/-shot-\d+$/.test(n.id) || !OLD_SHOT_W.has(n.w) || !n.h) return n;
      const size = cardSize(n.w / n.h);
      moved.set(n.id, { ...moved.get(n.id), ...size });
      return { ...n, ...size };
    });
    // every card in a film's section has the film's shape: one of another shape is letterboxed in it (its own kept in `ar`)
    const whole = kids.find((n) => n.type === "video" && n.whole && n.w > 0 && n.h > 0);
    const first = frames[0];
    const filmAr = whole ? whole.w / whole.h : first ? (first.ar ?? first.w / first.h) : 0;
    if (filmAr > 0)
      for (let i = 0; i < frames.length; i++) {
        const n = frames[i];
        const own = n.ar ?? n.w / n.h;
        if (!(own > 0)) continue;
        if (Math.abs(own / filmAr - 1) < 0.02) {
          if (n.ar != null) {
            moved.set(n.id, { ...moved.get(n.id), ar: undefined });
            frames[i] = { ...n, ar: undefined };
          }
          continue;
        }
        if (n.ar === own && Math.abs(n.w / n.h - filmAr) < 0.02) continue;
        // the size of the film's own cards beside it (else a card of the film's shape)
        const like = frames.find((f) => f.ar == null && Math.abs(f.w / f.h / filmAr - 1) < 0.02);
        const size = like ? { w: like.w, h: like.h } : cardSize(filmAr);
        moved.set(n.id, { ...moved.get(n.id), ...size, ar: own });
        frames[i] = { ...n, ...size, ar: own };
      }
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
  // a card taken out of a film's section takes its own shape again
  if (!only)
    for (const n of all) {
      if (n.ar == null || moved.has(n.id)) continue;
      const sec = n.in ? all.find((s) => s.id === n.in) : undefined;
      if (sec && sec.type === "section" && sec.flow !== false && !sec.wall && cutOfSection(sec, all)) continue;
      moved.set(n.id, { ...sameArea(n.w * n.h, n.ar), ar: undefined });
    }
  return moved.size ? all.map((n) => (moved.has(n.id) ? { ...n, ...moved.get(n.id) } : n)) : all;
}

/** A card of this shape with the same area. */
const sameArea = (area: number, ar: number) => {
  const w = Math.round(Math.sqrt(area * ar));
  return { w, h: Math.round(w / ar) };
};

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

/** The wall a node sits in (directly or through sections inside it), from the `in` chain. */
function wallAround(n: Node, byId: Map<string, Node>): string | undefined {
  const seen = new Set<string>();
  for (let p = n.in; p && !seen.has(p); p = byId.get(p)?.in) {
    seen.add(p);
    if (byId.get(p)?.wall) return p;
  }
  return undefined;
}

/** Whether a node sat in section `id` (at any depth). */
function within(n: Node, id: string, byId: Map<string, Node>) {
  const seen = new Set<string>();
  for (let p = n.in; p && !seen.has(p); p = byId.get(p)?.in) {
    if (p === id) return true;
    seen.add(p);
  }
  return false;
}

/**
 * Only a card that is put into a wall joins it. A wall moved or grown over cards that stayed where they were would
 * take them in, stack and resize them; instead they step out to the wall's right. `before` is the board as it was,
 * `nodes` the change with `in` set (withSections).
 */
export function keepOutOfWalls(before: Node[], nodes: Node[]): Node[] {
  if (!nodes.some((n) => n.wall)) return nodes;
  // where everything was, worked out from the places (a file written by hand may leave `in` out)
  const was = new Map(withSections(before).map((n) => [n.id, n]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const shift = new Map<string, number>();
  for (const n of nodes) {
    if (shift.has(n.id)) continue;
    const w = wallAround(n, byId);
    const b = was.get(n.id);
    if (!w || !b || b.x !== n.x || b.y !== n.y || within(b, w, was)) continue;
    // its section came along into the wall with it: that is the section's move, not this card's
    if (n.in && n.in !== w && shift.has(n.in)) continue;
    const wall = byId.get(w)!;
    const dx = wall.x + wall.w + 24 - n.x;
    for (const id of withChildren(new Set([n.id]), nodes)) if (!shift.has(id)) shift.set(id, dx);
  }
  return shift.size ? withSections(nodes.map((n) => (shift.has(n.id) ? { ...n, x: n.x + shift.get(n.id)! } : n))) : nodes;
}

/**
 * A wall that grew (a card added, a note that got longer) pushes down what sits just under it, so its column never
 * slides over the next thing. `before` is the board before the walls stacked, `after` after (both with `in` set).
 */
export function roomUnderWalls(before: Node[], after: Node[]): Node[] {
  const was = new Map(before.map((n) => [n.id, n]));
  const now = new Map(after.map((n) => [n.id, n]));
  const shift = new Map<string, number>();
  const GAP = 32; // room for the next section's title
  // what pushes: a wall that grew, then whatever it pushed (so a pushed card never lands on the next one)
  const queue: { id: string; page?: string; x0: number; x1: number; from: number; to: number }[] = [];
  for (const w of after) {
    const b = was.get(w.id);
    if (w.wall && b && w.h > b.h) queue.push({ id: w.id, page: w.page, x0: w.x, x1: w.x + w.w, from: b.y + b.h, to: w.y + w.h });
  }
  for (let i = 0; i < queue.length && i < 200; i++) {
    const p = queue[i];
    for (const n of after) {
      const o = was.get(n.id) ?? n;
      // what was inside the pusher stays; a card inside something already pushed goes along with it
      if (n.id === p.id || n.page !== p.page || shift.has(n.id) || within(o, p.id, was) || (n.in && shift.has(n.in))) continue;
      if (o.x + o.w <= p.x0 || o.x >= p.x1 || o.y < p.from - 1 || o.y >= p.to + GAP + (n.type === "section" ? 40 : 0)) continue;
      // a section's name sits above its box: leave it room too
      const dy = p.to + GAP + (n.type === "section" ? 40 : 0) - o.y;
      for (const id of withChildren(new Set([n.id]), after)) if (!shift.has(id)) shift.set(id, dy);
      const m = now.get(n.id)!;
      queue.push({ id: n.id, page: n.page, x0: m.x, x1: m.x + m.w, from: o.y + m.h, to: o.y + dy + m.h });
    }
  }
  return shift.size ? withSections(after.map((n) => (shift.has(n.id) ? { ...n, y: n.y + shift.get(n.id)! } : n))) : after;
}

/* ---------- The chain through a film's shots ---------- */

/**
 * Thin connectors from each shot of a film's section to the next, in cut order (the auto layout's order), drawn, never
 * saved. Side by side on a row: a short straight line between the facing edges. At a line break: down from the last
 * shot of the row, back through the gap between the rows and into the top of the first shot of the next row, with
 * rounded corners. `skip` leaves cards out (the dimmed ones at the end, which are not in the cut).
 */
export function filmChains(all: Node[], skip?: Set<string>): string[] {
  const out: string[] = [];
  const f = (v: number) => Math.round(v * 10) / 10;
  for (const sec of all) {
    if (sec.type !== "section" || sec.wall || sec.flow === false || !cutOfSection(sec, all)) continue;
    const frames = framesInOrder(sec, all).filter((n) => !skip?.has(n.id));
    // rows as the layout made them: a card that starts left of the one before begins a new row
    const rowOf: number[] = [];
    let r = 0;
    frames.forEach((n, i) => {
      if (i && n.x <= frames[i - 1].x) r++;
      rowOf.push(r);
    });
    const bottomOf = new Map<number, number>();
    frames.forEach((n, i) => bottomOf.set(rowOf[i], Math.max(bottomOf.get(rowOf[i]) ?? -Infinity, n.y + n.h)));
    for (let i = 0; i + 1 < frames.length; i++) {
      const a = frames[i],
        b = frames[i + 1];
      if (rowOf[i] === rowOf[i + 1]) {
        const gap = b.x - (a.x + a.w);
        if (gap <= 0) continue;
        // the middle of what the two have in common, else the middle of the two
        const top = Math.max(a.y, b.y),
          bot = Math.min(a.y + a.h, b.y + b.h);
        const y = bot > top ? (top + bot) / 2 : (a.y + a.h / 2 + b.y + b.h / 2) / 2;
        out.push(`M ${f(a.x + a.w)} ${f(y)} H ${f(b.x)}`);
        continue;
      }
      // down near the shot's right corner, so it stays clear of the caption under it (captions start on the left)
      const ax = a.x + a.w - Math.min(16, a.w / 4),
        bx = b.x + b.w / 2;
      const rowBottom = bottomOf.get(rowOf[i])!;
      const gap = b.y - rowBottom;
      if (gap <= 4) continue;
      // under the captions, nearer the next row
      const ym = rowBottom + gap * 0.66;
      const r1 = Math.max(0, Math.min(12, (ym - (a.y + a.h)) / 2, Math.abs(ax - bx) / 2));
      const r2 = Math.max(0, Math.min(12, (b.y - ym) / 2, Math.abs(ax - bx) / 2));
      const s = bx < ax ? -1 : 1;
      out.push(
        `M ${f(ax)} ${f(a.y + a.h)} V ${f(ym - r1)} Q ${f(ax)} ${f(ym)} ${f(ax + s * r1)} ${f(ym)} H ${f(bx - s * r2)} Q ${f(bx)} ${f(ym)} ${f(bx)} ${f(ym + r2)} V ${f(b.y)}`,
      );
    }
  }
  return out;
}

/**
 * How heavy wires and connect dots look at a zoom (1 at 100 %): they thin out with the cards as you zoom out, within
 * limits, so a dot never outweighs the wire it starts.
 */
export const wireWeight = (k: number) => Math.min(1.25, Math.max(0.5, Math.sqrt(k)));
