import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Smart select (round 6): click or brush over a thing in a picture and Apple Vision's object masks (electron/lift.swift
 * `masks`, POST /api/lift { masks: true }) pick the object under it; brushing over nothing selects the brushed area
 * itself. The selection is a grey mask at a working size, drawn as an outline in the selection colour; the picture
 * editor sends it with an AI edit (only that area comes back, electron/retouch.mjs) or cuts it out here.
 */

export type Sel = { w: number; h: number; a: Uint8ClampedArray }; // 0..255 per pixel, 255 is selected
export type Stroke = { r: number; pts: [number, number][] }; // in 0..1 of the picture; r in 0..1 of its width

const file = (p: string) => (p.startsWith("/") ? p : `/files/${p}`);
const WORK = 1024; // the working width of a selection

export function loadImage(src: string, w?: number) {
  return new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => ok(i);
    i.onerror = () => no(new Error("Could not read the picture."));
    i.src = `${file(src)}${w ? `?w=${w}` : ""}`;
  });
}

/** The picture's own pixel size. */
export async function natSize(src: string) {
  const i = await loadImage(src);
  return { w: i.naturalWidth, h: i.naturalHeight };
}

export const emptySel = (aspect: number): Sel => {
  const w = WORK;
  const h = Math.max(1, Math.round(WORK / aspect));
  return { w, h, a: new Uint8ClampedArray(w * h) };
};
export const selCount = (s: Sel | null) => {
  if (!s) return 0;
  let n = 0;
  for (let i = 0; i < s.a.length; i++) if (s.a[i] > 127) n++;
  return n;
};

/** Every object Vision finds in the picture, as selections (asked once per picture; the files are cached). */
const found = new Map<string, Promise<Sel[]>>();
export function objectsIn(board: string, src: string, aspect: number): Promise<Sel[]> {
  const key = `${board}|${src}`;
  if (!found.has(key))
    found.set(
      key,
      (async () => {
        const r = await fetch("/api/lift", { method: "POST", body: JSON.stringify({ board, src, masks: true }) });
        const d = (await r.json().catch(() => ({}))) as { srcs?: string[]; error?: string };
        if (!r.ok || !d.srcs) throw new Error(d.error ?? "Could not find the things in this picture.");
        const e = emptySel(aspect);
        const c = document.createElement("canvas");
        c.width = e.w;
        c.height = e.h;
        const g = c.getContext("2d", { willReadFrequently: true })!;
        const out: Sel[] = [];
        for (const m of d.srcs) {
          const img = await loadImage(m);
          g.fillStyle = "#000";
          g.fillRect(0, 0, e.w, e.h);
          g.drawImage(img, 0, 0, e.w, e.h);
          const px = g.getImageData(0, 0, e.w, e.h).data;
          const a = new Uint8ClampedArray(e.w * e.h);
          for (let i = 0; i < a.length; i++) a[i] = px[i * 4];
          out.push({ w: e.w, h: e.h, a });
        }
        return out;
      })().catch((err) => {
        found.delete(key);
        throw err;
      }),
    );
  return found.get(key)!;
}

/** Brush strokes as a selection of their own. */
export function strokesSel(strokes: Stroke[], like: Sel): Sel {
  const c = document.createElement("canvas");
  c.width = like.w;
  c.height = like.h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = "#fff";
  g.fillStyle = "#fff";
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const s of strokes) {
    g.lineWidth = Math.max(1, s.r * c.width);
    if (s.pts.length === 1) {
      g.beginPath();
      g.arc(s.pts[0][0] * c.width, s.pts[0][1] * c.height, g.lineWidth / 2, 0, Math.PI * 2);
      g.fill();
      continue;
    }
    g.beginPath();
    s.pts.forEach(([x, y], i) => (i ? g.lineTo(x * c.width, y * c.height) : g.moveTo(x * c.width, y * c.height)));
    g.stroke();
  }
  const px = g.getImageData(0, 0, c.width, c.height).data;
  const a = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0; i < a.length; i++) a[i] = px[i * 4];
  return { w: c.width, h: c.height, a };
}

export function union(a: Sel | null, b: Sel): Sel {
  if (!a) return b;
  const out = new Uint8ClampedArray(a.a.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(a.a[i], b.a[i]);
  return { ...a, a: out };
}
export function minus(a: Sel, b: Sel): Sel {
  const out = new Uint8ClampedArray(a.a.length);
  for (let i = 0; i < out.length; i++) out[i] = b.a[i] > 127 ? 0 : a.a[i];
  return { ...a, a: out };
}

/**
 * What a click or a brush picks: the objects under it (a click: the one at the point; a brush: those it covers a good
 * part of), else the brushed area itself (a click on nothing: null).
 */
export function pick(objects: Sel[], strokes: Stroke[], like: Sel): Sel | null {
  const brush = strokesSel(strokes, like);
  const click = strokes.length === 1 && strokes[0].pts.length <= 2;
  let bArea = 0;
  for (let i = 0; i < brush.a.length; i++) if (brush.a[i] > 127) bArea++;
  let got: Sel | null = null;
  for (const o of objects) {
    let over = 0;
    let oArea = 0;
    for (let i = 0; i < o.a.length; i++) {
      if (o.a[i] > 127) {
        oArea++;
        if (brush.a[i] > 127) over++;
      }
    }
    if (!over) continue;
    if (click || over >= 0.25 * bArea || over >= 0.25 * oArea) got = union(got, o);
  }
  if (got) return got;
  return click ? null : brush;
}

/**
 * The selection at the picture's own size as a canvas: grey (white selected) on black, grown by `grow` px and its edge
 * softened by `feather` px. `alpha` instead gives white with the selection as its alpha (for drawing through it).
 */
export function softMask(sel: Sel, w: number, h: number, grow = 0, feather = 0, alpha = false) {
  const small = document.createElement("canvas");
  small.width = sel.w;
  small.height = sel.h;
  const sg = small.getContext("2d")!;
  const im = sg.createImageData(sel.w, sel.h);
  for (let i = 0; i < sel.a.length; i++) {
    const v = sel.a[i];
    im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v;
    im.data[i * 4 + 3] = 255;
  }
  sg.putImageData(im, 0, 0);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = "high";
  g.drawImage(small, 0, 0, w, h);
  if (grow > 0) {
    // grow: blur it out, then everything the blur reached is in
    const t = document.createElement("canvas");
    t.width = w;
    t.height = h;
    const tg = t.getContext("2d")!;
    tg.filter = `blur(${grow}px)`;
    tg.drawImage(c, 0, 0);
    const d = tg.getImageData(0, 0, w, h);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = d.data[i] > 10 ? 255 : 0;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  }
  if (feather > 0) {
    const t = document.createElement("canvas");
    t.width = w;
    t.height = h;
    const tg = t.getContext("2d")!;
    tg.drawImage(c, 0, 0);
    g.fillStyle = "#000";
    g.fillRect(0, 0, w, h);
    g.filter = `blur(${feather}px)`;
    g.drawImage(t, 0, 0);
    g.filter = "none";
  }
  if (alpha) {
    const d = g.getImageData(0, 0, w, h);
    for (let i = 0; i < d.data.length; i += 4) {
      d.data[i + 3] = d.data[i];
      d.data[i] = d.data[i + 1] = d.data[i + 2] = 255;
    }
    g.putImageData(d, 0, 0);
  }
  return c;
}

export async function upload(c: HTMLCanvasElement, board: string, name: string) {
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Could not save the picture."))), "image/png"));
  const r = await fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/edits`)}&name=${encodeURIComponent(`${name}-${Date.now().toString(36)}.png`)}`, { method: "POST", body: blob });
  if (!r.ok) throw new Error("Could not save the picture.");
  return ((await r.json()) as { path: string }).path;
}

/**
 * Everything a local AI edit sends: the mask (grown a little and feathered, at the picture's own size), and the picture
 * with that area painted red for the model to see.
 */
export async function localFiles(board: string, base: string, sel: Sel) {
  const img = await loadImage(base);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const unit = Math.max(w, h) / 1000;
  const mask = softMask(sel, w, h, Math.round(6 * unit), Math.max(2, Math.round(4 * unit)));
  const red = softMask(sel, w, h, Math.round(3 * unit), 0, true);
  const m = document.createElement("canvas");
  m.width = w;
  m.height = h;
  const g = m.getContext("2d")!;
  g.drawImage(img, 0, 0, w, h);
  const t = document.createElement("canvas");
  t.width = w;
  t.height = h;
  const tg = t.getContext("2d")!;
  tg.fillStyle = "#ff2a2a";
  tg.fillRect(0, 0, w, h);
  tg.globalCompositeOperation = "destination-in";
  tg.drawImage(red, 0, 0);
  g.drawImage(t, 0, 0);
  const [maskSrc, marked] = await Promise.all([upload(mask, board, "mask"), upload(m, board, "marked")]);
  return { mask: maskSrc, marked, size: { w, h } };
}

/** The selection lifted out of the picture (a PNG with alpha, the picture's own size). */
export async function cutoutFile(board: string, base: string, sel: Sel) {
  const img = await loadImage(base);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const a = softMask(sel, w, h, 0, Math.max(1, Math.round(Math.max(w, h) / 1200)), true);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0, w, h);
  g.globalCompositeOperation = "destination-in";
  g.drawImage(a, 0, 0);
  return upload(c, board, "cutout");
}

/**
 * A wheel or pinch over an overlay goes on to what is under it (the board pans and zooms; only a drag paints). Returns
 * the cleanup.
 */
export function passWheel(el: HTMLElement) {
  const on = (e: WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const was = el.style.pointerEvents;
    el.style.pointerEvents = "none";
    const under = document.elementFromPoint(e.clientX, e.clientY);
    el.style.pointerEvents = was;
    under?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, deltaX: e.deltaX, deltaY: e.deltaY, deltaZ: e.deltaZ, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey }));
  };
  el.addEventListener("wheel", on, { passive: false });
  return () => el.removeEventListener("wheel", on);
}

const SELECT = "#facc14";

/**
 * The selection drawn over a picture: a light tint and its outline, plus the brush while it paints. Fills its parent
 * (position it over the picture). Click or brush picks (⇧ adds, ⌥ takes away); `board` and `src` find the objects.
 */
export function SelectCanvas({ board, src, aspect, sel, onSel, brush, onBusy, onFail }: { board: string; src: string; aspect: number; sel: Sel | null; onSel: (s: Sel | null) => void; brush: number; onBusy?: (b: boolean) => void; onFail?: (t: string) => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const cur = useRef<Stroke | null>(null);
  const objects = useRef<Sel[] | null>(null);
  const [, tick] = useState(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // ask Vision for the objects as soon as the tool opens (cached per picture)
  useEffect(() => {
    let live = true;
    onBusy?.(true);
    objectsIn(board, src, aspect)
      .then((o) => live && (objects.current = o))
      .catch((e) => {
        objects.current = [];
        if (live) onFail?.(e instanceof Error ? e.message : String(e));
      })
      .finally(() => live && onBusy?.(false));
    return () => void (live = false);
  }, [board, src, aspect]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = cv.current!;
    const off = passWheel(el);
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => (off(), ro.disconnect());
  }, []);
  // the outline is worked out at screen size, once per selection and size
  const edge = useRef<{ key: string; sel: Sel; img: HTMLCanvasElement } | null>(null);
  useLayoutEffect(() => {
    const c = cv.current;
    if (!c || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(size.w * dpr);
    const H = Math.round(size.h * dpr);
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const g = c.getContext("2d")!;
    g.clearRect(0, 0, W, H);
    if (sel) {
      // worked out at a size in steps, so a zoom does not redo it every frame
      const EW = Math.ceil(W / 160) * 160;
      const EH = Math.max(1, Math.round((EW * H) / W));
      const key = `${EW}x${EH}`;
      if (!edge.current || edge.current.key !== key || edge.current.sel !== sel) {
        const W = EW;
        const H = EH;
        const m = softMask(sel, W, H);
        const d = m.getContext("2d")!.getImageData(0, 0, W, H).data;
        const out = document.createElement("canvas");
        out.width = W;
        out.height = H;
        const og = out.getContext("2d")!;
        const im = og.createImageData(W, H);
        const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : d[(y * W + x) * 4]);
        const t = Math.max(1, Math.round(dpr)); // the line's half width
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const inside = d[i] > 127;
            let border = false;
            if (inside) for (let k = 1; k <= t && !border; k++) border = at(x - k, y) <= 127 || at(x + k, y) <= 127 || at(x, y - k) <= 127 || at(x, y + k) <= 127;
            if (border) {
              im.data[i] = 250;
              im.data[i + 1] = 204;
              im.data[i + 2] = 20;
              im.data[i + 3] = 255;
            } else if (inside) {
              im.data[i] = 250;
              im.data[i + 1] = 204;
              im.data[i + 2] = 20;
              im.data[i + 3] = 46;
            }
          }
        og.putImageData(im, 0, 0);
        edge.current = { key, sel, img: out };
      }
      g.drawImage(edge.current.img, 0, 0, W, H);
    }
    const s = cur.current;
    if (s) {
      g.save();
      g.scale(dpr, dpr);
      g.strokeStyle = "rgba(250, 204, 20, 0.45)";
      g.fillStyle = "rgba(250, 204, 20, 0.45)";
      g.lineCap = "round";
      g.lineJoin = "round";
      g.lineWidth = s.r * size.w;
      g.beginPath();
      s.pts.forEach(([x, y], i) => (i ? g.lineTo(x * size.w, y * size.h) : g.moveTo(x * size.w, y * size.h)));
      if (s.pts.length === 1) g.lineTo(s.pts[0][0] * size.w + 0.01, s.pts[0][1] * size.h);
      g.stroke();
      g.restore();
    }
  });
  const at = (e: React.PointerEvent): [number, number] => {
    const r = cv.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  return (
    <canvas
      ref={cv}
      className="ss-canvas"
      style={{ ["--ss-brush" as string]: `${Math.max(6, brush * size.w)}px`, ["--ss-select" as string]: SELECT }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* a synthetic event */
        }
        cur.current = { r: brush, pts: [at(e)] };
        tick((n) => n + 1);
      }}
      onPointerMove={(e) => {
        if (!cur.current) return;
        cur.current.pts.push(at(e));
        tick((n) => n + 1);
      }}
      onPointerUp={(e) => {
        const s = cur.current;
        cur.current = null;
        if (!s) return;
        const like = sel ?? emptySel(aspect);
        const got = pick(objects.current ?? [], [s], like);
        if (e.altKey) onSel(got && sel ? minus(sel, got) : sel);
        else if (e.shiftKey || (s.pts.length > 2 && sel)) onSel(got ? union(sel, got) : sel);
        else onSel(got);
        tick((n) => n + 1);
      }}
    />
  );
}
