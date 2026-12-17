/**
 * Edit mode's geometry and motion (src/EditMode.tsx): where the chrome sits while a film is edited on the board, how
 * the camera fits the film, and the cards that fly between the board and the timeline.
 *
 * A flight is one ghost per card: a copy of its picture, placed where the card is, moved with a transform and cropped
 * with a clip-path so it lands exactly on its clip's box (a card is 16:9, a clip is as wide as it is long). Played
 * forwards it is entering, reversed it is leaving, and reversing it mid-air turns every ghost round where it is.
 */
import type { View } from "./types";

export type Rect = { x: number; y: number; w: number; h: number };

/** How long the morph takes, and its curve (ease out). */
export const MS = 420;
export const EASE = "cubic-bezier(.2, .8, .2, 1)";
export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The board's zoom in quarter octaves: the viewer's layout size changes only at these steps (its picture is not
 *  re-allocated on every frame of a zoom); the rest is a scale on screen, within 9 % either way. */
export const zoomStep = (k: number) => Math.pow(2, Math.round(Math.log2(k) * 4) / 4);

/** A board rectangle on screen. */
export const toScreen = (r: Rect, v: View, area: DOMRect): Rect => ({ x: area.left + v.x + r.x * v.k, y: area.top + v.y + r.y * v.k, w: r.w * v.k, h: r.h * v.k });

/** The view that shows a board rectangle as large as it fits in the free room (screen px), with a margin. */
export function fitView(r: Rect, free: Rect, area: DOMRect, pad = 24, max = 3): View {
  const k = Math.max(0.02, Math.min((free.w - pad * 2) / Math.max(1, r.w), (free.h - pad * 2) / Math.max(1, r.h), max));
  return { k, x: free.x - area.left + (free.w - r.w * k) / 2 - r.x * k, y: free.y - area.top + (free.h - r.h * k) / 2 - r.y * k };
}

/** How much of a rectangle shows inside another (0 to 1). */
export const shown = (r: Rect, room: Rect) => {
  const w = Math.max(0, Math.min(r.x + r.w, room.x + room.w) - Math.max(r.x, room.x));
  const h = Math.max(0, Math.min(r.y + r.h, room.y + room.h) - Math.max(r.y, room.y));
  return (w * h) / Math.max(1, r.w * r.h);
};

/** The Studio's sizes as last left (its library width and the timeline's share of the window). */
export function studioSizes() {
  try {
    return { lib: 392, tl: 0.3, ...JSON.parse(localStorage.getItem("studio-sizes-2") || "{}") } as { lib: number; tl: number };
  } catch {
    return { lib: 392, tl: 0.3 };
  }
}

/**
 * Edit mode's chrome on screen: the library card on the left (the Structure card grown), the timeline card along the
 * bottom (the tool pill and chat bar grown), and the room left for the film above the timeline. Read from the Studio
 * once it is drawn, else from its last sizes.
 */
let cache: { right: number; el: Element | null; at: { lib: Rect; tl: Rect; free: Rect } } | null = null;
let watch: ResizeObserver | null = null;
/** Read again on the next ask (the window or the timeline changed size). */
export const chromeMoved = () => void (cache = null);
addEventListener("resize", chromeMoved);
export function chrome(right: number): { lib: Rect; tl: Rect; free: Rect } {
  const tlEl = document.querySelector<HTMLElement>("body.fb-edit .studio.el .st-tl");
  // read once and kept: asking every frame forced a layout each time (the board re-renders on every frame of a pan)
  if (cache && cache.right === right && cache.el === tlEl) return cache.at;
  if (tlEl && cache?.el !== tlEl) {
    watch?.disconnect();
    watch = new ResizeObserver(chromeMoved);
    watch.observe(tlEl);
  }
  const at = readChrome(right, tlEl);
  cache = { right, el: tlEl, at };
  return at;
}
function readChrome(right: number, tlEl: HTMLElement | null) {
  const W = innerWidth,
    H = innerHeight;
  let tl: Rect;
  if (tlEl) {
    const r = tlEl.getBoundingClientRect();
    tl = { x: r.left, y: r.top, w: r.width, h: r.height };
  } else {
    const s = studioSizes();
    const lib = W > 860 ? s.lib : 0;
    const h = Math.round(Math.max(160, s.tl * H));
    tl = { x: 12 + 64 + lib + 12, y: H - 12 - h, w: W - (12 + 64 + lib + 12) - right, h };
  }
  const lib = { x: 12, y: 65, w: tl.x - 24, h: H - 65 - 12 };
  const free = { x: tl.x, y: 65, w: tl.w, h: Math.max(80, tl.y - 12 - 65) };
  return { lib, tl, free };
}

/** `mask` (screen px): the clip's end is seen only inside it (the timeline's lanes: a clip scrolled behind the lane
 *  headers or past the edge is cropped there, never drawn over them). */
export type Pair = { id: string; card: Rect; clip: Rect; src: string; radius: number; mask?: Rect; /** a picture under it until src loads (the board's blurred preview) */ under?: string };

/** Ghosts in the air: `done` settles when they land (either way); `reverse` turns them round where they are. */
export type Flight = {
  done: Promise<void>;
  reverse: () => void;
  forward: boolean;
  cancel: () => void;
  els: HTMLElement[];
  anims: Animation[];
  /** Move the ends of ghost i while it flies (its slot moved: the timeline refitted, the board reflowed). */
  retarget: (i: number, to: { card?: Rect; clip?: Rect; mask?: Rect }) => void;
};

let layer: HTMLDivElement | null = null;
const flyLayer = () => {
  if (!layer || !layer.isConnected) {
    layer = document.createElement("div");
    layer.className = "em-fly";
    document.body.appendChild(layer);
  }
  return layer;
};

/**
 * Cards to clips (forward) or clips to cards (backward). Each ghost is placed at its card and cropped onto its clip,
 * so the same keyframes serve both ways. `stagger` spreads the starts a little, in the order given.
 */
export function fly(pairs: Pair[], forward: boolean, ms = MS): Flight {
  const host = flyLayer();
  const n = pairs.length;
  // reading order (rows, then left to right): the first card leaves first and lands first
  const order = pairs.map((p, i) => ({ p, i })).sort((a, b) => (Math.abs(a.p.card.y - b.p.card.y) > a.p.card.h / 2 ? a.p.card.y - b.p.card.y : a.p.card.x - b.p.card.x));
  const rank = new Map(order.map((o, r) => [o.i, r]));
  const step = n > 1 ? Math.min(22, 300 / n) : 0;
  const cx = pairs.reduce((t, p) => t + p.card.x + p.card.w / 2, 0) / Math.max(1, n);
  const els: HTMLElement[] = [];
  const anims: Animation[] = [];
  /** The ghost placed at its card and the path that crops it onto its clip (the same both ways). */
  const path = (el: HTMLElement, card: Rect, clip: Rect, radius: number, mask?: Rect): Keyframe[] => {
    el.style.left = `${card.x}px`;
    el.style.top = `${card.y}px`;
    el.style.width = `${card.w}px`;
    el.style.height = `${card.h}px`;
    // cover the clip's box with the card scaled evenly, then crop it to the box
    const s = Math.max(clip.w / card.w, clip.h / card.h);
    const ix = Math.max(0, (card.w - clip.w / s) / 2),
      iy = Math.max(0, (card.h - clip.h / s) / 2);
    const tx = clip.x - card.x - ix * s,
      ty = clip.y - card.y - iy * s;
    // the part of the clip's box outside the mask, cut away as it lands (in the ghost's own px, before its scale)
    const m = mask
      ? {
          l: clamp01(mask.x - clip.x, clip.w) / s,
          r: clamp01(clip.x + clip.w - (mask.x + mask.w), clip.w) / s,
          t: clamp01(mask.y - clip.y, clip.h) / s,
          b: clamp01(clip.y + clip.h - (mask.y + mask.h), clip.h) / s,
        }
      : { l: 0, r: 0, t: 0, b: 0 };
    // its own gentle curve: bowed away from the middle of the group, so neighbours fan out and never bunch up
    const len = Math.hypot(tx, ty) || 1;
    const side = card.x + card.w / 2 < cx ? -1 : 1;
    const bow = Math.min(120, len * 0.14);
    let nx = -ty / len,
      ny = tx / len;
    if (nx * side < 0) (nx = -nx), (ny = -ny);
    const qx = tx / 2 + nx * bow,
      qy = ty / 2 + ny * bow;
    const at: Keyframe[] = [];
    const K = 8;
    for (let k = 0; k <= K; k++) {
      const u = k / K,
        w = 1 - u;
      // a quadratic curve through (qx, qy); size and crop follow the same progress
      const x = 2 * w * u * qx + u * u * tx,
        y = 2 * w * u * qy + u * u * ty;
      const sc = 1 + (s - 1) * u;
      const cl = `inset(${(iy + m.t) * u}px ${(ix + m.r) * u}px ${(iy + m.b) * u}px ${(ix + m.l) * u}px round ${radius + (5 / s - radius) * u}px)`;
      at.push({ offset: u, transform: `translate(${x}px, ${y}px) scale(${sc})`, clipPath: cl });
    }
    return at;
  };
  const now = pairs.map((p) => ({ card: p.card, clip: p.clip, mask: p.mask }));
  for (let i = 0; i < n; i++) {
    const { card, clip, src, radius, mask, under } = pairs[i];
    const el = document.createElement("div");
    el.className = "em-ghost";
    const u = (x: string) => `url("${x.replace(/"/g, "%22")}")`;
    el.style.backgroundImage = [src, under].filter((x): x is string => !!x).map(u).join(", ");
    host.appendChild(el);
    els.push(el);
    // the start of the stagger is the start of each one's own path, whichever way it flies
    const r = rank.get(i) ?? i;
    const delay = (forward ? r : n - 1 - r) * step;
    const a = el.animate(path(el, card, clip, radius, mask), { duration: ms, delay, easing: "cubic-bezier(.3, .7, .15, 1)", fill: "both", direction: forward ? "normal" : "reverse" });
    anims.push(a);
  }
  let settle = () => {};
  const done = new Promise<void>((ok) => (settle = ok));
  let left = anims.length;
  if (!left) settle();
  for (const a of anims) a.finished.then(() => --left === 0 && settle(), () => --left === 0 && settle());
  const f: Flight = {
    done,
    forward,
    els,
    anims,
    reverse: () => {
      f.forward = !f.forward;
      for (const a of anims) a.reverse();
    },
    cancel: () => {
      for (const a of anims) a.cancel();
      for (const el of els) el.remove();
      settle();
    },
    retarget: (i, to) => {
      const was = now[i],
        a = anims[i];
      if (!was || !a?.effect) return;
      const next = { card: to.card ?? was.card, clip: to.clip ?? was.clip, mask: to.mask ?? was.mask };
      const same = (p: Rect, q: Rect) => Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) < 0.5 && Math.abs(p.w - q.w) < 0.5 && Math.abs(p.h - q.h) < 0.5;
      if (same(next.card, was.card) && same(next.clip, was.clip) && (!next.mask || !was.mask || same(next.mask, was.mask))) return;
      now[i] = next;
      (a.effect as KeyframeEffect).setKeyframes(path(els[i], next.card, next.clip, pairs[i].radius, next.mask));
    },
  };
  return f;
}

const clamp01 = (v: number, max: number) => Math.min(max, Math.max(0, v));

/** Ghosts away: fade them over the next moment (the real things are drawn under them by then). */
export function land(f: Flight, ms = 140) {
  for (const el of f.els) {
    const a = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-out", fill: "forwards", composite: "replace" });
    // the flight's own fill keeps the ghost at its end; the fade only touches its opacity
    void a.finished.then(() => el.remove(), () => el.remove());
  }
}
