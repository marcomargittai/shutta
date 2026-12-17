import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FI } from "./flowIcons";
import { modelOf, priceKey } from "./make";
import { EDITORS, ModelPick, useModel, type ToolsApi } from "./PictureTools";
import { passWheel, SelectCanvas, softMask, upload, type Sel } from "./smartSelect";
import type { LayerItem, Layers, Node } from "./types";

/**
 * Separate layers (round 7, P4, after CapCut's AI Design). A picture becomes a NEW layered node beside it: its `src` is
 * the original, `layers` holds the cut-outs (each with its own frame inside the node) and the background with the gap
 * filled (electron/separate.mjs). On the board a selected layered node lets you drag a layer within it, or out of it
 * onto the board as its own PNG picture node (wired from it; ⌥ keeps it in the node too). Until a layer moves or hides,
 * the node draws the original itself, so it looks exactly like the picture it came from. The editor's Layers section
 * lists them, Pick a layer brushes what should be one layer, Fill with AI repaints only the gap.
 */

const file = (p: string) => (p.startsWith("/") ? p : `/files/${p}`);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const placed = (it: LayerItem) => it.at ?? { x: it.x, y: it.y };
/** A layer's size now (0..1 of the picture): its own box times its scale. */
const sized = (it: LayerItem) => ({ w: it.w * (it.s ?? 1), h: it.h * (it.s ?? 1) });
/** Has anything moved, scaled or hidden, so the filled background shows? */
export const layersMoved = (l: Layers) => l.items.some((it) => it.off || (it.s && Math.abs(it.s - 1) > 0.001) || (it.at && (Math.abs(it.at.x - it.x) > 0.0005 || Math.abs(it.at.y - it.y) > 0.0005)));
const FILL = "The area painted red in the second picture is a gap left where something was taken out of the first picture. Paint that area so it continues the scene behind it naturally: no person or object there, the same light, lens and grain. Keep everything else exactly as it is, and leave no red in the result.";

/** Split a picture into a new layered node beside it, loading at once (spawnFrom in App.tsx). */
export async function separateLayers(api: ToolsApi, src: string) {
  const h = api.spawn?.("Separating the layers");
  if (!h) return api.fail("Separate layers needs the board.");
  try {
    const r = await fetch("/api/layers", { method: "POST", body: JSON.stringify({ board: api.board, src }) });
    const d = (await r.json()) as Layers & { error?: string };
    if (!r.ok || !d.items?.length) throw new Error(d.error ?? "Nothing stands apart from the background here.");
    h.done(src, false, { layers: d, name: undefined });
  } catch (err) {
    h.fail(String((err as Error).message ?? err));
  }
}

/* ----- alpha hit tests: a small copy of each layer's alpha, kept ----- */
type Alpha = { w: number; h: number; a: Uint8ClampedArray };
const alphas = new Map<string, Promise<Alpha | null>>();
const ready = new Map<string, Alpha | null>();
function alphaOf(src: string) {
  let p = alphas.get(src);
  if (!p) {
    p = new Promise((ok) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext("2d", { willReadFrequently: true })!;
        g.drawImage(img, 0, 0);
        const a = { w: c.width, h: c.height, a: g.getImageData(0, 0, c.width, c.height).data };
        ready.set(src, a);
        ok(a);
      };
      img.onerror = () => (ready.set(src, null), ok(null));
      img.src = `${file(src)}?w=256`;
    });
    alphas.set(src, p);
  }
  return p;
}
/** The top visible layer with paint under a point (0..1 of the picture), or null (its box while its copy loads). */
function hit(items: LayerItem[], x: number, y: number): LayerItem | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.off) continue;
    const p = placed(it);
    const z = sized(it);
    const u = (x - p.x) / z.w;
    const v = (y - p.y) / z.h;
    if (u < 0 || v < 0 || u > 1 || v > 1) continue;
    const a = ready.get(it.src);
    if (!a) {
      void alphaOf(it.src);
      return it;
    }
    const px = Math.min(a.w - 1, Math.floor(u * a.w));
    const py = Math.min(a.h - 1, Math.floor(v * a.h));
    if (a.a[(py * a.w + px) * 4 + 3] > 40) return it;
  }
  return null;
}

type Drag = { id: string; at: { x: number; y: number }; s?: number; out: { left: number; top: number; width: number; height: number } | null };
/**
 * The layers over a layered node's picture on the board. While the node is selected a press on a layer's paint picks
 * it (its box with corner handles, after CapCut): drag to move it within the node, past the edge to take it out onto
 * the board, a corner to scale it.
 */
export function LayerStack({ node, selected, locked, onSave }: { node: Node; selected: boolean; locked: boolean; onSave: (patch: Partial<Node>) => void }) {
  const L = node.layers!;
  const root = useRef<HTMLDivElement>(null);
  const [hot, setHot] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const items = L.items.map((it) => (drag?.id === it.id ? { ...it, at: drag.at, ...(drag.s ? { s: drag.s } : {}) } : it));
  const moved = layersMoved({ ...L, items }) || !!drag?.out;
  const live = selected && !locked;
  useEffect(() => {
    if (!live) setPicked(null);
  }, [live]);
  const where = (e: { clientX: number; clientY: number }) => {
    const r = root.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, r };
  };
  const save = (id: string, d: Drag) => {
    const it = L.items.find((x) => x.id === id)!;
    const s = d.s ?? it.s ?? 1;
    const home = Math.abs(d.at.x - it.x) < 0.004 && Math.abs(d.at.y - it.y) < 0.004;
    onSave({ layers: { ...L, items: L.items.map((x) => (x.id === id ? { ...x, at: home ? undefined : { x: +d.at.x.toFixed(4), y: +d.at.y.toFixed(4) }, s: Math.abs(s - 1) < 0.01 ? undefined : +s.toFixed(3) } : x)) } });
  };
  /** Follow the pointer until it lets go. */
  const follow = (pid: number, move: (ev: PointerEvent) => void, up: (ev: PointerEvent) => void) => {
    const mv = (ev: PointerEvent) => ev.pointerId === pid && move(ev);
    const u = (ev: PointerEvent) => {
      if (ev.pointerId !== pid) return;
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", u);
      up(ev);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", u);
  };
  const down = (e: React.PointerEvent) => {
    if (!live || e.button !== 0 || e.metaKey || e.shiftKey) return;
    if ((e.target as Element).closest(".ly-h")) return;
    const { x, y, r } = where(e);
    // a press on a layer's paint is the layer's (a small copy of its alpha, read once); elsewhere the card's own
    const it = hit(L.items, x, y);
    if (!it) return setPicked(null);
    e.stopPropagation();
    e.preventDefault();
    setPicked(it.id);
    const id = it.id;
    const start = placed(it);
    const z = sized(it);
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last: Drag = { id, at: start, out: null };
    setDrag(last);
    follow(
      e.pointerId,
      (ev) => {
        const at = { x: start.x + (ev.clientX - x0) / r.width, y: start.y + (ev.clientY - y0) / r.height };
        // the layer moves freely and is drawn past the frame's edge (after CapCut); only when it is wholly outside the
        // node does letting go make it a picture of its own on the board
        const away = at.x >= 1 || at.y >= 1 || at.x + z.w <= 0 || at.y + z.h <= 0;
        last = { id, at, out: away ? { left: r.left + at.x * r.width, top: r.top + at.y * r.height, width: z.w * r.width, height: z.h * r.height } : null };
        setDrag(last);
      },
      (ev) => {
        setDrag(null);
        if (last.out) {
          setPicked(null);
          window.dispatchEvent(new CustomEvent("shutta:layer-out", { detail: { id: node.id, layer: id, ...last.out, copy: ev.altKey } }));
          return;
        }
        if (Math.abs(last.at.x - start.x) > 0.0005 || Math.abs(last.at.y - start.y) > 0.0005) save(id, last);
      },
    );
  };
  /** A corner of the picked layer's box: scale it about the opposite corner. */
  const corner = (dir: "nw" | "ne" | "sw" | "se") => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const it = L.items.find((x) => x.id === picked);
    if (!it) return;
    const { r } = where(e);
    const p = placed(it);
    const z = sized(it);
    const s0 = it.s ?? 1;
    // the fixed corner, in 0..1 of the node
    const fx = dir.includes("w") ? p.x + z.w : p.x;
    const fy = dir.includes("n") ? p.y + z.h : p.y;
    let last: Drag = { id: it.id, at: p, s: s0, out: null };
    follow(
      e.pointerId,
      (ev) => {
        const px = (ev.clientX - r.left) / r.width;
        const py = (ev.clientY - r.top) / r.height;
        // the larger of the two pulls, keeping the layer's shape
        const k = Math.max(Math.abs(px - fx) / it.w, Math.abs(py - fy) / it.h);
        const s = clamp(k, 0.08, 8);
        const w = it.w * s;
        const h = it.h * s;
        last = { id: it.id, s, at: { x: dir.includes("w") ? fx - w : fx, y: dir.includes("n") ? fy - h : fy }, out: null };
        setDrag(last);
      },
      () => {
        setDrag(null);
        save(it.id, last);
      },
    );
  };
  const hover = (e: React.PointerEvent) => {
    if (!live || drag) return;
    const { x, y } = where(e);
    setHot(hit(L.items, x, y)?.id ?? null);
  };
  useEffect(() => {
    if (live) L.items.forEach((it) => void alphaOf(it.src));
  }, [live, L.items]);
  const box = picked ? items.find((it) => it.id === picked && !it.off) : undefined;
  const pct = (it: LayerItem) => {
    const p = placed(it);
    const z = sized(it);
    return { left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${z.w * 100}%`, height: `${z.h * 100}%` };
  };
  return (
    <div ref={root} className={`ly-stack${live ? " live" : ""}${hot ? " on-layer" : ""}`} onPointerDownCapture={down} onPointerMove={hover} onPointerLeave={() => setHot(null)}>
      {moved ? <img className="ly-bg" src={`${file(L.bg)}?w=1600`} alt="" draggable={false} /> : null}
      {L.job ? <span className="ly-working" aria-label="Filling the gap" style={{ maskImage: `url("${file(L.gap)}?w=480")`, WebkitMaskImage: `url("${file(L.gap)}?w=480")` }} /> : null}
      {items.map((it) => (it.off ? null : <img key={it.id} className={`ly-layer${hot === it.id && picked !== it.id ? " hot" : ""}${drag?.out && drag.id === it.id ? " away" : ""}`} src={`${file(it.src)}?w=1200`} alt="" draggable={false} style={pct(it)} />))}
      {box && live ? (
        <div className="ly-box" style={pct(box)}>
          {(["nw", "ne", "sw", "se"] as const).map((d) => (
            <span key={d} className={`ly-h ly-h-${d}`} onPointerDown={corner(d)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The editor's Layers section: the layers (show or hide, put back), Pick a layer, and the gap's fill. */
export function LayersPanel({ node, board, locked, tools, onPatch }: { node: Node; board: string; locked: boolean; tools: ToolsApi; onPatch: (fn: (n: Node) => Partial<Node>) => void }) {
  const L = node.layers!;
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [model, setModel] = useModel("edit", EDITORS);
  const setItems = (fn: (it: LayerItem) => LayerItem) => onPatch((n) => (n.layers ? { layers: { ...n.layers, items: n.layers.items.map(fn) } } : {}));
  const fillAI = async () => {
    if (!model || locked) return;
    setBusy("Starting the fill...");
    try {
      const role = modelOf(model)?.refs?.[0] ?? "images";
      const r = await fetch("/api/generate", { method: "POST", body: JSON.stringify({ kind: "image", model_id: model, prompt: FILL, params: {}, refs: [{ role, path: L.bg }, { role, path: L.marked }], count: 1, price: priceKey(model, {}) }) });
      const d = (await r.json()) as { jobs?: { id: string }[]; error?: string };
      if (!r.ok || !d.jobs?.[0]) throw new Error(d.error ?? "The fill did not start. Nothing was charged for it.");
      const job = { id: d.jobs[0].id, kind: "image" as const, started: Date.now() };
      onPatch((n) => (n.layers ? { layers: { ...n.layers, job, error: undefined } } : {}));
    } catch (err) {
      tools.fail(String((err as Error).message ?? err));
    } finally {
      setBusy(null);
    }
  };
  /** A brushed area becomes one layer on top; the layers under it give up what it covers. */
  const pickLayer = async (sel: Sel) => {
    setBusy("Making the layer...");
    try {
      const [w, h] = L.size;
      const mask = await upload(softMask(sel, w, h, 0, Math.max(1, Math.round(Math.max(w, h) / 1200))), board, "layer-mask");
      const r = await fetch("/api/layers", { method: "POST", body: JSON.stringify({ board, src: L.of, masks: [...L.items.map((it) => it.mask), mask] }) });
      const d = (await r.json()) as Layers & { error?: string };
      if (!r.ok || !d.items?.length) throw new Error(d.error ?? "Could not make that layer.");
      setPicking(false);
      onPatch((n) => {
        const old = n.layers?.items ?? [];
        // layers that stayed keep where they were moved and whether they were hidden; an AI fill is made anew
        const items = d.items.map((it) => {
          const was = old.find((o) => o.mask === it.mask);
          return { ...it, ...(was?.at ? { at: was.at } : {}), ...(was?.off ? { off: true } : {}), ...(was?.name ? { name: was.name } : {}) };
        });
        return { layers: { ...d, items } };
      });
    } catch (err) {
      tools.fail(String((err as Error).message ?? err));
    } finally {
      setBusy(null);
    }
  };
  const fillName = L.job ? "Filling with AI..." : L.fill === "ai" ? "Filled with AI" : L.fill === "inpaint" ? "Filled on this Mac" : "Blurred in on this Mac";
  return (
    <div className="pe-sec open ly-panel">
      <div className="pe-sec-h">
        <span className="pe-sec-t">Layers</span>
        <button className="fl-ib pe-mini" disabled={locked || !!busy} data-tip="Pick a layer: brush what should be one layer" aria-label="Pick a layer" onClick={() => setPicking(!picking)}>
          {FI.select}
        </button>
      </div>
      <div className="pe-sec-b">
        <div className="pe-rows ly-rows">
          {[...L.items].reverse().map((it) => {
            const i = L.items.indexOf(it);
            return (
              <div key={it.id} className={`pe-row${it.off ? " off" : ""}`}>
                <span className="ly-thumb">
                  <img src={`${file(it.src)}?w=120`} alt="" draggable={false} />
                </span>
                <span className="pe-row-t ly-name">
                  <b>{it.name ?? `Layer ${i + 1}`}</b>
                </span>
                {it.at || it.s ? (
                  <button className="fl-ib pe-mini" data-tip="Put it back" aria-label="Put it back" disabled={locked} onClick={() => setItems((x) => (x.id === it.id ? { ...x, at: undefined, s: undefined } : x))}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" />
                    </svg>
                  </button>
                ) : null}
                <button className="fl-ib pe-mini" data-tip={it.off ? "Show" : "Hide"} aria-label={it.off ? "Show" : "Hide"} disabled={locked} onClick={() => setItems((x) => (x.id === it.id ? { ...x, off: !x.off || undefined } : x))}>
                  {it.off ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                      <path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a15 15 0 0 1-2.6 3.2M6.2 7.6A15 15 0 0 0 3 12s4 6 9 6a9 9 0 0 0 3.6-.8" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                      <path d="M3 12s4-6 9-6 9 6 9 6-4 6-9 6-9-6-9-6z" />
                      <circle cx="12" cy="12" r="2.5" />
                    </svg>
                  )}
                </button>
              </div>
            );
          })}
          <div className="pe-row ly-bg-row">
            <span className="ly-thumb">
              <img src={`${file(L.bg)}?w=120`} alt="" draggable={false} />
            </span>
            <span className="pe-row-t ly-name">
              <b>Background</b>
              <span>{busy ?? L.error ?? fillName}</span>
            </span>
          </div>
        </div>
        <div className="ly-fill">
          <ModelPick tool="edit" ids={EDITORS} value={model} onPick={setModel} />
          <button className="pe-go" disabled={locked || !model || !!L.job || !!busy} onClick={() => void fillAI()} data-tip="Repaint only the gap the layers leave">
            {FI.spark}
            Fill with AI
          </button>
        </div>
      </div>
      {picking ? <PickLayer node={node} board={board} busy={busy} onCancel={() => setPicking(false)} onPick={(s) => void pickLayer(s)} /> : null}
    </div>
  );
}

/** Pick a layer: brush (or click) over what should be one layer, on the card itself; Make it one layer. */
function PickLayer({ node, board, busy, onCancel, onPick }: { node: Node; board: string; busy: string | null; onCancel: () => void; onPick: (s: Sel) => void }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [finding, setFinding] = useState(true);
  const L = node.layers!;
  useEffect(() => {
    let raf = 0;
    let last = "";
    const tick = () => {
      const b = document.querySelector(`.world [data-id="${CSS.escape(node.id)}"] .media`)?.getBoundingClientRect();
      const k = b ? `${b.left},${b.top},${b.width},${b.height}` : "";
      if (k !== last) (last = k), setRect(b ?? null);
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [node.id]);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => (host.current ? passWheel(host.current) : undefined), [rect !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rect) return null;
  const barW = 420;
  return createPortal(
    <>
      <div ref={host} className="ss-host ly-pick" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}>
        <img src={`${file(L.of)}?w=1200`} alt="" draggable={false} />
        <SelectCanvas board={board} src={L.of} aspect={L.size[0] / L.size[1]} sel={sel} onSel={setSel} brush={0.05} onBusy={setFinding} onFail={() => setFinding(false)} />
      </div>
      <div className="pe-ask pe-tool-bar" style={{ left: clamp(rect.left + rect.width / 2 - barW / 2, 8, window.innerWidth - barW - 8), top: Math.min(rect.bottom + 12, window.innerHeight - 60), width: barW }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="pe-ask-row">
          <span className="pe-ask-label">{busy ?? (sel ? "This will be one layer" : finding ? "Finding things..." : "Brush what should be one layer")}</span>
          <span className="pe-ask-gap" />
          <button className="pe-plain" onClick={onCancel}>
            Cancel
          </button>
          <button className="pe-go" disabled={!sel || !!busy} onClick={() => sel && onPick(sel)}>
            Make it one layer
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
