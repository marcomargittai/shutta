import { useEffect, useId, useState, useSyncExternalStore } from "react";
import type { Node } from "./types";

/**
 * A picture's non-destructive edits (round 5, the picture editor, src/PictureEditor.tsx): `node.edits`, a stack of
 * rows, each with its values. Local ones (adjust, blend, transform, blur, filter, texture, cut-out, shadow, outline,
 * reflection) are drawn live by one SVG (`lookSvg`): the board card draws it inline, Save as version rasterises the
 * very same SVG, so the card and the saved picture match. AI ones (`ai`) are versions the edit made; their row says
 * which. Claude sets them too (`update` with `edits` in its block), cleaned by `cleanEdits`.
 */

export type EditKind = "adjust" | "blend" | "transform" | "blur" | "filter" | "texture" | "cutout" | "shadow" | "outline" | "reflection" | "ai";
export type Crop = { x: number; y: number; w: number; h: number };
export type PicEdit = {
  kind: EditKind;
  /** turned off in the panel (its eye): kept, not drawn */
  off?: boolean;
  /** set by the board's Claude */
  by?: "claude";
  // adjust: -100..100 (sharpness, grain, vignette 0..100); warmth is shown as Temperature (round 8)
  exposure?: number;
  tint?: number;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  highlights?: number;
  shadows?: number;
  warmth?: number;
  sharpness?: number;
  grain?: number;
  vignette?: number;
  // blend: a colour laid over in a blend mode; filter, texture, blur, shadow, reflection: how much (0..100)
  color?: string;
  mode?: string;
  amount?: number;
  // transform
  rotate?: number;
  turns?: number;
  flipX?: boolean;
  flipY?: boolean;
  crop?: Crop;
  /** crop: the shape it was cut to ("1:1"...), for the panel */
  ratio?: string;
  // filter: a named look; texture: film, paper, canvas, noise
  look?: string;
  texture?: string;
  /** outline: its width (0..100) */
  width?: number;
  /** cut-out: the cut-out file and the picture it was cut from (it only applies while that picture is shown) */
  src?: string;
  of?: string;
  /** reflection: where the subject ends (0..1 of the height), measured when it was turned on */
  at?: number;
  /** ai: the tool, what was asked, and the version it made */
  tool?: string;
  prompt?: string;
  version?: number;
};

/** Figma's image adjustments first (round 8), then Shutta's own. Exposure is light in stops; Brightness a midtone lift. */
export const ADJUST = [
  ["exposure", "Exposure", -100, 100],
  ["contrast", "Contrast", -100, 100],
  ["saturation", "Saturation", -100, 100],
  ["warmth", "Temperature", -100, 100],
  ["tint", "Tint", -100, 100],
  ["highlights", "Highlights", -100, 100],
  ["shadows", "Shadows", -100, 100],
  ["brightness", "Brightness", -100, 100],
  ["sharpness", "Sharpness", 0, 100],
  ["grain", "Grain", 0, 100],
  ["vignette", "Vignette", 0, 100],
] as const;
export type AdjustKey = (typeof ADJUST)[number][0];

/** Looks (Filter): offsets to the Adjust values at full strength, and an optional colour matrix. */
export const LOOKS: Record<string, { name: string; adj: Partial<Record<AdjustKey, number>>; matrix?: number[] }> = {
  mono: { name: "Mono", adj: { saturation: -100 } },
  noir: { name: "Noir", adj: { saturation: -100, contrast: 40, shadows: -25 } },
  film: { name: "Warm film", adj: { warmth: 30, contrast: -10, shadows: 20, saturation: -10, grain: 25 } },
  cool: { name: "Cool", adj: { warmth: -35, saturation: -10 } },
  fade: { name: "Fade", adj: { contrast: -30, shadows: 35, saturation: -25 } },
  vivid: { name: "Vivid", adj: { saturation: 40, contrast: 15 } },
  matte: { name: "Matte", adj: { contrast: -20, shadows: 30, highlights: -15 } },
  sepia: { name: "Sepia", adj: {}, matrix: [0.393, 0.769, 0.189, 0, 0, 0.349, 0.686, 0.168, 0, 0, 0.272, 0.534, 0.131, 0, 0, 0, 0, 0, 1, 0] },
};
export const TEXTURES: Record<string, { name: string; type: "fractalNoise" | "turbulence"; freq: [number, number]; octaves: number }> = {
  film: { name: "Film", type: "fractalNoise", freq: [0.9, 0.9], octaves: 2 },
  paper: { name: "Paper", type: "fractalNoise", freq: [0.05, 0.05], octaves: 5 },
  canvas: { name: "Canvas", type: "turbulence", freq: [0.45, 0.04], octaves: 2 },
  noise: { name: "Noise", type: "turbulence", freq: [1.6, 1.6], octaves: 1 },
};
export const BLENDS = ["normal", "multiply", "screen", "overlay", "soft-light", "color", "luminosity"];

const LOCAL: EditKind[] = ["adjust", "blend", "transform", "blur", "filter", "texture", "cutout", "shadow", "outline", "reflection"];
const clampN = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined);

/** Claude's (or a file's) edits made safe: known kinds and fields only, numbers in range, one row per local kind. */
export function cleanEdits(raw: unknown, before: PicEdit[] = [], by?: "claude"): PicEdit[] {
  if (!Array.isArray(raw)) return before;
  const out: PicEdit[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== "object" || !LOCAL.concat("ai").includes(r.kind as EditKind)) continue;
    const kind = r.kind as EditKind;
    const e: PicEdit = { kind };
    if (r.off === true) e.off = true;
    if (kind === "adjust") for (const [k, , lo, hi] of ADJUST) e[k] = clampN(r[k] ?? (k === "warmth" ? r.temperature : undefined), lo, hi);
    if (kind === "blend") Object.assign(e, { color: typeof r.color === "string" && /^#[0-9a-f]{3,8}$/i.test(r.color) ? r.color : "#808080", mode: BLENDS.includes(String(r.mode)) ? String(r.mode) : "soft-light", amount: clampN(r.amount, 0, 100) ?? 50 });
    if (kind === "transform") {
      Object.assign(e, { rotate: clampN(r.rotate, -45, 45), turns: clampN(r.turns, 0, 3), flipX: r.flipX === true || undefined, flipY: r.flipY === true || undefined });
      const c = r.crop as Crop | undefined;
      if (c && [c.x, c.y, c.w, c.h].every((v) => typeof v === "number") && c.w > 0.02 && c.h > 0.02) e.crop = { x: clampN(c.x, 0, 1)!, y: clampN(c.y, 0, 1)!, w: clampN(c.w, 0.02, 1)!, h: clampN(c.h, 0.02, 1)! };
      if (typeof r.ratio === "string") e.ratio = r.ratio;
    }
    if (kind === "blur" || kind === "shadow" || kind === "reflection" || kind === "texture" || kind === "filter") e.amount = clampN(r.amount, 0, 100) ?? 50;
    if (kind === "filter") e.look = String(r.look) in LOOKS ? String(r.look) : "film";
    if (kind === "texture") e.texture = String(r.texture) in TEXTURES ? String(r.texture) : "film";
    if (kind === "outline") Object.assign(e, { color: typeof r.color === "string" ? r.color : "#ffffff", width: clampN(r.width, 0, 100) ?? 30 });
    if (kind === "reflection") e.at = clampN(r.at, 0, 1) ?? 1;
    if (kind === "cutout") {
      // a cut-out is only ever made here (Apple Vision); Claude may turn one off or on, never invent its file
      const had = before.find((b) => b.kind === "cutout");
      if (!had) continue;
      Object.assign(e, { src: had.src, of: had.of });
    }
    if (kind === "ai") {
      const had = before.find((b) => b.kind === "ai" && b.version === r.version);
      if (!had) continue;
      out.push(had);
      continue;
    }
    for (const k of Object.keys(e) as (keyof PicEdit)[]) if (e[k] === undefined) delete e[k];
    const i = out.findIndex((o) => o.kind === kind);
    if (by) {
      // Claude's mark only on rows it changed
      const was = before.find((b) => b.kind === kind);
      const plain = (x: PicEdit) => JSON.stringify(Object.entries({ ...x, by: undefined }).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)));
      e.by = was && plain(was) === plain(e) ? was.by : by;
      if (!e.by) delete e.by;
    }
    if (i >= 0) out[i] = e;
    else out.push(e);
  }
  return out;
}

/** The edits that draw (on, and a cut-out only while its picture is shown). */
export const activeEdits = (n: Pick<Node, "edits" | "src">) => (n.edits ?? []).filter((e) => !e.off && e.kind !== "ai" && (e.kind !== "cutout" || (e.of === n.src && !!e.src)));
export const hasLook = (n: Pick<Node, "edits" | "src">) => activeEdits(n).length > 0;
export const editOf = (edits: PicEdit[] | undefined, kind: EditKind) => edits?.find((e) => e.kind === kind);

/** The frame a transform leaves of a picture of aspect `a` (w/h), as an aspect. */
export function frameAspect(a: number, edits: PicEdit[]) {
  const t = edits.find((e) => e.kind === "transform" && !e.off);
  const c = t?.crop;
  const cropped = c ? (a * c.w) / c.h : a;
  return (t?.turns ?? 0) % 2 ? 1 / cropped : cropped;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/**
 * The SVG that draws a picture with its edits: `href` the picture (or its cut-out), `aspect` its own w/h. The frame is
 * 1000 units on its long side, so every amount means the same on a card and in the saved file.
 */
export function lookSvg(edits: PicEdit[], href: string, aspect: number, id: string, pixels?: { w: number; h: number }) {
  const on = edits.filter((e) => !e.off);
  const get = (k: EditKind) => on.find((e) => e.kind === k);
  // the base picture in its own units
  const BW = aspect >= 1 ? 1000 : 1000 * aspect;
  const BH = aspect >= 1 ? 1000 / aspect : 1000;
  const t = get("transform");
  const c = t?.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const cw = BW * c.w;
  const ch = BH * c.h;
  const turns = (t?.turns ?? 0) % 4;
  const odd = turns % 2 === 1;
  // the frame, scaled so its long side is 1000
  const fw0 = odd ? ch : cw;
  const fh0 = odd ? cw : ch;
  const k = 1000 / Math.max(fw0, fh0);
  const FW = fw0 * k;
  const FH = fh0 * k;
  // straighten: scale so the turned picture still covers the frame
  const th = ((t?.rotate ?? 0) * Math.PI) / 180;
  const cover = th ? Math.max((FW * Math.abs(Math.cos(th)) + FH * Math.abs(Math.sin(th))) / FW, (FW * Math.abs(Math.sin(th)) + FH * Math.abs(Math.cos(th))) / FH) : 1;
  const place = `translate(${r4(FW / 2)} ${r4(FH / 2)}) rotate(${turns * 90 + (t?.rotate ?? 0)}) scale(${r4(k * cover * (t?.flipX ? -1 : 1))} ${r4(k * cover * (t?.flipY ? -1 : 1))}) translate(${r4(-(c.x * BW + cw / 2))} ${r4(-(c.y * BH + ch / 2))})`;

  // Adjust plus the look's offsets
  const adj = { ...(get("adjust") ?? {}) } as Record<AdjustKey, number | undefined>;
  const f = get("filter");
  const look = f?.look ? LOOKS[f.look] : undefined;
  const fa = (f?.amount ?? 100) / 100;
  if (look) for (const [key, v] of Object.entries(look.adj)) adj[key as AdjustKey] = (adj[key as AdjustKey] ?? 0) + (v ?? 0) * fa;
  const v = (key: AdjustKey) => Math.max(-100, Math.min(100, adj[key] ?? 0)) / 100;

  const fx: string[] = [];
  let last = "SourceGraphic";
  const step = (s: string, name: string) => {
    fx.push(s.replace(/IN\b/g, last));
    last = name;
  };
  // the look's colour matrix, mixed with no change by its amount
  if (look?.matrix) {
    const id5 = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
    step(`<feColorMatrix in="IN" type="matrix" values="${look.matrix.map((m, i) => r4(id5[i] + (m - id5[i]) * fa)).join(" ")}" result="lk"/>`, "lk");
  }
  // tone: one curve from exposure (up to 2 stops either way, on linear light), brightness, contrast, highlights, shadows
  const [ex, b, ct, hi, sh] = [v("exposure"), v("brightness"), v("contrast"), v("highlights"), v("shadows")];
  if (ex || b || ct || hi || sh) {
    const g = Math.pow(2, -b);
    const gain = Math.pow(2, ex * 2);
    const pts: number[] = [];
    for (let i = 0; i <= 32; i++) {
      let y = i / 32;
      if (ex) y = Math.min(1, Math.pow(Math.pow(y, 2.2) * gain, 1 / 2.2));
      y = Math.pow(y, g);
      y = 0.5 + (y - 0.5) * (1 + ct);
      y += hi * 0.3 * smooth(0.45, 1, y);
      y += sh * 0.3 * (1 - smooth(0, 0.55, y));
      pts.push(r4(Math.max(0, Math.min(1, y))));
    }
    const tv = pts.join(" ");
    step(`<feComponentTransfer in="IN" result="tone"><feFuncR type="table" tableValues="${tv}"/><feFuncG type="table" tableValues="${tv}"/><feFuncB type="table" tableValues="${tv}"/></feComponentTransfer>`, "tone");
  }
  if (v("saturation")) step(`<feColorMatrix in="IN" type="saturate" values="${r4(1 + v("saturation"))}" result="sat"/>`, "sat");
  // temperature (amber to blue) and tint (green to magenta) in one matrix
  const w = v("warmth");
  const tn = v("tint");
  if (w || tn) step(`<feColorMatrix in="IN" type="matrix" values="${r4(1 + w * 0.12 + tn * 0.05)} 0 0 0 ${r4(w * 0.03 + tn * 0.01)} 0 ${r4(1 - tn * 0.1)} 0 0 ${r4(w * 0.01 - tn * 0.02)} 0 0 ${r4(1 - w * 0.12 + tn * 0.05)} 0 ${r4(-w * 0.03 + tn * 0.01)} 0 0 0 1 0" result="warm"/>`, "warm");
  const bl = get("blend");
  if (bl && (bl.amount ?? 0) > 0) {
    const a = (bl.amount ?? 50) / 100;
    const prev = last;
    fx.push(`<feFlood flood-color="${bl.color ?? "#808080"}" result="bfl"/>`);
    step(`<feBlend in="bfl" in2="IN" mode="${bl.mode ?? "soft-light"}" result="bbl"/>`, "bbl");
    // mix by the amount, then keep the picture's own alpha
    fx.push(`<feComposite in="bbl" in2="${prev}" operator="arithmetic" k1="0" k2="${r4(a)}" k3="${r4(1 - a)}" k4="0" result="bmix"/>`);
    step(`<feComposite in="bmix" in2="SourceAlpha" operator="in" result="blend"/>`, "blend");
  }
  const sharp = (adj.sharpness ?? 0) / 100;
  if (sharp > 0) {
    const s = r4(sharp * 1.2);
    step(`<feConvolveMatrix in="IN" order="3" preserveAlpha="true" edgeMode="duplicate" kernelMatrix="0 ${-s} 0 ${-s} ${r4(1 + 4 * sharp * 1.2)} ${-s} 0 ${-s} 0" result="sharp"/>`, "sharp");
  }
  const blur = get("blur");
  if (blur && (blur.amount ?? 0) > 0) step(`<feGaussianBlur in="IN" stdDeviation="${r4(((blur.amount ?? 0) / 100) * 20)}" edgeMode="duplicate" result="blur"/>`, "blur");
  // grain and texture: noise added around mid grey, then the picture's own alpha again
  const noise = (type: string, fx0: number, fy0: number, oct: number, amt: number, name: string) => {
    fx.push(`<feTurbulence type="${type}" baseFrequency="${r4(fx0)} ${r4(fy0)}" numOctaves="${oct}" seed="7" stitchTiles="stitch" result="${name}n"/>`);
    fx.push(`<feColorMatrix in="${name}n" type="matrix" values="0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0 0 0 0 1" result="${name}g"/>`);
    step(`<feComposite in="IN" in2="${name}g" operator="arithmetic" k1="0" k2="1" k3="${r4(amt)}" k4="${r4(-amt / 2)}" result="${name}a"/>`, `${name}a`);
    step(`<feComposite in="IN" in2="SourceAlpha" operator="in" result="${name}"/>`, name);
  };
  const grain = (adj.grain ?? 0) / 100;
  if (grain > 0) noise("fractalNoise", 0.9, 0.9, 2, grain * 0.5, "grain");
  const tx = get("texture");
  if (tx && (tx.amount ?? 0) > 0) {
    const T = TEXTURES[tx.texture ?? "film"] ?? TEXTURES.film;
    noise(T.type, T.freq[0], T.freq[1], T.octaves, ((tx.amount ?? 0) / 100) * 0.6, "tex");
  }
  // under the picture: its outline and shadow (they show round a cut-out)
  const under: string[] = [];
  const ol = get("outline");
  if (ol && (ol.width ?? 0) > 0) {
    fx.push(`<feMorphology in="SourceAlpha" operator="dilate" radius="${r4(((ol.width ?? 30) / 100) * 16)}" result="ola"/><feFlood flood-color="${ol.color ?? "#ffffff"}" result="olc"/><feComposite in="olc" in2="ola" operator="in" result="ol"/>`);
    under.push("ol");
  }
  const sd = get("shadow");
  if (sd && (sd.amount ?? 0) > 0) {
    const a = (sd.amount ?? 50) / 100;
    fx.push(`<feGaussianBlur in="SourceAlpha" stdDeviation="${r4(6 + a * 18)}" result="sdb"/><feOffset in="sdb" dx="0" dy="${r4(8 + a * 16)}" result="sdo"/><feFlood flood-color="#000" flood-opacity="${r4(0.25 + a * 0.45)}" result="sdc"/><feComposite in="sdc" in2="sdo" operator="in" result="sd"/>`);
    under.unshift("sd");
  }
  if (under.length) step(`<feMerge result="all">${under.map((u) => `<feMergeNode in="${u}"/>`).join("")}<feMergeNode in="IN"/></feMerge>`, "all");

  const filter = fx.length ? `<filter id="${id}f" x="0" y="0" width="${r4(FW)}" height="${r4(FH)}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">${fx.join("")}</filter>` : "";
  const img = `<image href="${href.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}" width="${r4(BW)}" height="${r4(BH)}" preserveAspectRatio="none"/>`;
  const pic = `<g id="${id}p"><g transform="${place}">${img}</g></g>`;
  // reflection: the picture mirrored under where the subject ends, fading out
  const rf = get("reflection");
  let refl = "";
  if (rf && (rf.amount ?? 0) > 0) {
    const at = (rf.at ?? 1) * FH;
    refl = `<linearGradient id="${id}rg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${r4((rf.amount ?? 50) / 100)}"/><stop offset="0.35" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="${id}rm" maskContentUnits="userSpaceOnUse"><rect x="0" y="${r4(at)}" width="${r4(FW)}" height="${r4(FH)}" fill="url(#${id}rg)"/></mask><g mask="url(#${id}rm)"><g transform="translate(0 ${r4(2 * at)}) scale(1 -1)"><use href="#${id}p"/></g></g>`;
  }
  const vg = (adj.vignette ?? 0) / 100;
  const vig = vg > 0 ? `<radialGradient id="${id}vg" cx="0.5" cy="0.5" r="0.75"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${r4(vg * 0.85)}"/></radialGradient><mask id="${id}vm" maskContentUnits="userSpaceOnUse" style="mask-type:alpha"><use href="#${id}p"/></mask><rect width="${r4(FW)}" height="${r4(FH)}" fill="url(#${id}vg)" mask="url(#${id}vm)"/>` : "";
  const size = pixels ? `width="${pixels.w}" height="${pixels.h}"` : `width="100%" height="100%"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${r4(FW)} ${r4(FH)}" ${size} preserveAspectRatio="xMidYMid slice"><defs>${filter}</defs><clipPath id="${id}c"><rect width="${r4(FW)}" height="${r4(FH)}"/></clipPath><g clip-path="url(#${id}c)">${refl}<g${filter ? ` filter="url(#${id}f)"` : ""}>${pic}</g>${vig}</g></svg>`;
}

/* ----- drafts: a slider being dragged draws live on the card without writing the board each frame ----- */
const drafts = new Map<string, PicEdit[]>();
const subs = new Set<() => void>();
let draftTick = 0;
export function setDraft(id: string, edits: PicEdit[] | null) {
  if (edits) drafts.set(id, edits);
  else drafts.delete(id);
  draftTick++;
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export function useDraft(id: string) {
  useSyncExternalStore(subscribe, () => draftTick);
  return drafts.get(id);
}

const fileUrl = (p: string) => (p.startsWith("/") ? p : `/files/${p}`);
const aspects = new Map<string, Promise<number>>();
/** A picture's own aspect (w/h), read from a small copy, kept. */
export function aspectOf(src: string) {
  if (!aspects.has(src))
    aspects.set(
      src,
      new Promise((ok) => {
        const i = new Image();
        i.onload = () => ok(i.naturalWidth / Math.max(1, i.naturalHeight));
        i.onerror = () => ok(1);
        i.src = `${fileUrl(src)}?w=160`;
      }),
    );
  return aspects.get(src)!;
}
export function useAspect(src: string | undefined) {
  const [a, setA] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    setA(null);
    if (src) void aspectOf(src).then((v) => live && setA(v));
    return () => void (live = false);
  }, [src]);
  return a;
}

/** The base picture the edits draw on: its cut-out while that is on. */
export const baseOf = (n: Pick<Node, "src" | "edits">, edits = n.edits ?? []) => {
  const cut = edits.find((e) => e.kind === "cutout" && !e.off && e.of === n.src && e.src);
  return cut?.src ?? n.src ?? "";
};

/** A card's picture with its edits, live (drafts included). Drawn by Item.tsx in place of the plain picture. */
export function EditedPicture({ node, width = 960 }: { node: Node; width?: number }) {
  const draft = useDraft(node.id);
  const edits = draft ?? node.edits ?? [];
  const base = baseOf(node, edits);
  const aspect = useAspect(node.src);
  const id = `pe${useId().replace(/[^\w]/g, "")}`;
  if (!aspect || !base) return null;
  const href = `${fileUrl(base)}?w=${Math.round(width)}`;
  return <div className="pe-look" dangerouslySetInnerHTML={{ __html: lookSvg(edits.filter((e) => e.kind !== "cutout" && e.kind !== "ai"), href, aspect, id) }} />;
}

/** Draws a picture with its edits into a PNG at full size (Save as version). Nothing leaves this Mac. */
export async function bakeLook(node: Node, edits: PicEdit[], board: string): Promise<string> {
  const base = baseOf(node, edits);
  const blob = await (await fetch(fileUrl(base))).blob();
  const data = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(new Error("Could not read the picture."));
    r.readAsDataURL(blob);
  });
  const nat = await new Promise<{ w: number; h: number }>((ok, no) => {
    const i = new Image();
    i.onload = () => ok({ w: i.naturalWidth, h: i.naturalHeight });
    i.onerror = () => no(new Error("Could not read the picture."));
    i.src = data;
  });
  const a = nat.w / Math.max(1, nat.h);
  const fa = frameAspect(a, edits);
  // the saved file keeps the picture's own resolution on its long side (at most 4096)
  const long = Math.min(4096, Math.max(nat.w, nat.h));
  const px = fa >= 1 ? { w: long, h: Math.round(long / fa) } : { w: Math.round(long * fa), h: long };
  const svg = lookSvg(edits.filter((e) => e.kind !== "cutout" && e.kind !== "ai"), data, a, "bk", px);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => no(new Error("Could not draw the edits."));
      i.src = url;
    });
    const c = document.createElement("canvas");
    c.width = px.w;
    c.height = px.h;
    c.getContext("2d")!.drawImage(img, 0, 0, px.w, px.h);
    const out = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Could not save the picture."))), "image/png"));
    const r = await fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/edits`)}&name=${encodeURIComponent(`edited-${Date.now().toString(36)}.png`)}`, { method: "POST", body: out });
    if (!r.ok) throw new Error("Could not save the picture.");
    return ((await r.json()) as { path: string }).path;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The card's picture: with its edits when it has any (or a slider is being dragged), else the plain one (`children`). */
export function WithEdits({ node, children }: { node: Node; children: React.ReactNode }) {
  const draft = useDraft(node.id);
  const n = draft ? { ...node, edits: draft } : node;
  return (
    <>
      {hasLook(n) ? <EditedPicture node={node} /> : children}
      <LocalWorking node={node} />
    </>
  );
}

/**
 * A local AI edit while it runs (round 6, Retouch and smart select): the picture stays as it is and only the masked area
 * shimmers (the mask is grey, so an SVG mask, which reads luminance).
 */
function LocalWorking({ node }: { node: Node }) {
  const id = `lw${useId().replace(/[^\w]/g, "")}`;
  const v = node.versions?.find((x) => x.composite && (x.status === "queued" || x.status === "running"));
  if (!v?.composite) return null;
  const href = `${fileUrl(v.composite.mask)}?w=480`;
  return (
    <svg className="pe-working" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Working on the selected area">
      <defs>
        <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
          <image href={href} x="0" y="0" width="100" height="100" preserveAspectRatio="none" />
        </mask>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="0.35">
          <stop offset="0.3" stopColor="#fff" stopOpacity="0.06" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0.5" />
          <stop offset="0.7" stopColor="#fff" stopOpacity="0.06" />
          <animateTransform attributeName="gradientTransform" type="translate" from="-1 0" to="1 0" dur="1.4s" repeatCount="indefinite" />
        </linearGradient>
      </defs>
      <g mask={`url(#${id}m)`}>
        <rect width="100" height="100" fill="rgba(0,0,0,0.28)" />
        <rect width="100" height="100" fill={`url(#${id}g)`} />
      </g>
    </svg>
  );
}
