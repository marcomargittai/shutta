import type React from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { priceKey } from "../make";
import type { Node, Version, Wire } from "../types";
import { srcAt } from "../../electron/warp.mjs";
import type { Engine } from "./engine";
import type { MakeApi } from "./Make";
import { end, FPS, speedOf, type Clip } from "./model";
import { placeEdit } from "./aiLayer";
import { sizeOf } from "./render";
import { editModels, editParams, editPrompt, excerpt, type EditModel } from "./smart";

/**
 * Edit with AI on a part of a clip (round 3, item 3). "Edit with AI" on a selected clip shows two handles on it in the
 * timeline (pick the stretch) and a prompt bar along the bottom of the picture. Run sends only that stretch, as its own
 * small mp4, to a video model ElevenLabs takes on this key that can take a video in (smart.ts editModels), through
 * Shutta's own generation path: a made `video` node on the board with its versions (electron/follow.mjs follows them),
 * wired from the stretch. A finished version is a layer over that stretch, on a lane of its own (src/studio/aiLayer.ts):
 * the clip under it stays untouched, and more versions of the same edit are that layer's takes. With no such model,
 * the bar says so. The clip panel's AI tool page (AiTools.tsx) is the same form with reference pictures, quality and count.
 */

export type AiState = {
  clip: string;
  a: number;
  b: number;
  prompt: string;
  model: string;
  busy?: string;
  /** the tool's name on its layer ("Edit with prompt", "Relight", "New angle"...) */
  tool?: string;
  /** make again: a new version of this edit layer */
  layer?: string;
  /** reference pictures (data-relative): a frame, a person to swap in, the painted frame from the brush */
  refs?: string[];
  /** how many versions one Generate makes, 1 to 4 */
  count?: number;
  /** the model's resolution, when it has one */
  res?: string;
  /** opened from a tool page in the clip panel: the page is the form, no prompt bar over the picture */
  panel?: boolean;
};
type State = AiState;
let state: State | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
export const setAi = (s: State | null) => ((state = s), emit());
const set = setAi;
export const useAiRange = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state);
const useRange = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state);
/** Esc in the Studio: the bar closes first (Studio.tsx asks this before its own keys). */
export const aiRangeOpen = () => !!state;
/** The open AI edit as it is now (for handlers that run after an await). */
export const aiState = () => state;
export const closeAiRange = () => set(null);

/** The longest stretch a model takes: its longest length, at most 15 s (what a reference video may be). */
const longest = (m?: EditModel) => Math.min(15, Math.max(2, ...(m?.params?.find((p) => p.name === "duration_secs" || p.name === "duration")?.options ?? [10]).map(Number).filter(Number.isFinite)));

/** Open the tool on a clip: the whole clip (as much of it as the model takes, from the playhead when it is longer). */
export function startAiRange(eng: Engine, c: Clip, prompt = "", opts: { tool?: string; whole?: boolean; panel?: boolean } = {}) {
  const m = editModels()[0];
  const max = longest(m);
  // an AI edit layer: Make again changes the clip under it over the same stretch, as a new version of the layer
  const layer = c.ai ? c : undefined;
  const src = (layer?.ai?.of && eng.clip(layer.ai.of)) || c;
  let a = layer ? layer.start : src.start,
    b = layer ? end(layer) : end(src);
  if (!layer && b - a > max) {
    a = opts.whole ? src.start : Math.max(src.start, Math.min(eng.head, end(src) - max));
    b = Math.min(end(src), a + max);
  }
  const saved = localStorage.getItem("ai-edit-model");
  set({ clip: src.id, a, b, prompt: prompt || layer?.ai?.prompt || "", tool: opts.tool ?? layer?.ai?.tool, layer: layer?.id, ...(opts.panel ? { panel: true } : {}), model: layer?.ai?.model && editModels().some((x) => x.id === layer.ai!.model) ? layer.ai.model : saved && editModels().some((x) => x.id === saved) ? saved : (m?.id ?? "") });
}

const stamp = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}${t % 1 > 0.05 && t < 60 ? `.${Math.floor((t % 1) * 10)}` : ""}`;

/** The two handles on the clip in the timeline (a layer over the canvas, placed from the engine's own geometry). */
export function AiRangeHandles({ eng, canvas }: { eng: Engine | null; canvas: HTMLCanvasElement | null }) {
  const st = useRange();
  const [, tick] = useState(0);
  const drag = useRef<null | "a" | "b">(null);
  useEffect(() => {
    if (!st) return;
    let raf = 0;
    const loop = () => (tick((x) => x + 1), (raf = requestAnimationFrame(loop)));
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [!!st]); // eslint-disable-line
  const c = st && eng?.clip(st.clip);
  if (!st || !eng || !c || !canvas) return null;
  const cv = canvas.getBoundingClientRect();
  const ti = eng.edit.tracks.findIndex((t) => t.id === c.track);
  if (ti < 0) return null;
  const tr = eng.edit.tracks[ti];
  const y = cv.top + eng.trackY(ti),
    h = eng.th(tr);
  const xa = cv.left + eng.X(st.a),
    xb = cv.left + eng.X(st.b);
  const max = longest(editModels().find((m) => m.id === st.model));
  const move = (ev: React.PointerEvent) => {
    if (!drag.current || state?.busy) return;
    const t = Math.round(eng.T(ev.clientX - cv.left) * FPS) / FPS;
    const s = state!;
    if (drag.current === "a") set({ ...s, a: Math.max(c.start, Math.min(t, s.b - 0.5), s.b - max) });
    else set({ ...s, b: Math.min(end(c), Math.max(t, s.a + 0.5), s.a + max) });
  };
  const handle = (k: "a" | "b", x: number) => (
    <span
      className={`ai-h ${k}`}
      style={{ left: x - 6, top: y + 2, height: h - 4 }}
      onPointerDown={(ev) => (ev.preventDefault(), ev.stopPropagation(), (drag.current = k), (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId))}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      role="slider"
      aria-label={k === "a" ? "Start of the part to change" : "End of the part to change"}
      aria-valuenow={+(k === "a" ? st.a : st.b).toFixed(2)}
    />
  );
  // drawn at the Studio's top (fixed to the window): inside the viewer, which edit mode scales with the board, they
  // would be placed and sized wrong
  return createPortal(
    <div className="ai-range" aria-hidden={false}>
      <span className="ai-dim" style={{ left: cv.left + eng.X(c.start), top: y + 2, width: Math.max(0, xa - (cv.left + eng.X(c.start))), height: h - 4 }} />
      <span className="ai-dim" style={{ left: xb, top: y + 2, width: Math.max(0, cv.left + eng.X(end(c)) - xb), height: h - 4 }} />
      <span className="ai-span" style={{ left: xa, top: y + 2, width: Math.max(2, xb - xa), height: h - 4 }} />
      <span className="ai-hint" style={{ left: (xa + xb) / 2, top: y - 26 }}>
        {stamp(st.a - c.start)} to {stamp(st.b - c.start)} · drag either end
      </span>
      {handle("a", xa)}
      {handle("b", xb)}
    </div>,
    canvas.closest(".studio.el") ?? document.body,
  );
}

/** Which made clip is an edit of which stretch: kept on this Mac until every version has landed. */
const WAIT = "shutta-ai-edits";
type Wait = { board: string; cut: string; clip: string; at: number; dur: number; name: string; prompt: string; model: string; tool: string; layer?: string; got?: number[] };
const waits = (): Record<string, Wait> => {
  try {
    return JSON.parse(localStorage.getItem(WAIT) || "{}");
  } catch {
    return {};
  }
};
const setWaits = (w: Record<string, Wait>) => localStorage.setItem(WAIT, JSON.stringify(w));

/** Puts each finished version of an AI edit into the cut: the first as a layer over its stretch, the rest as its takes. */
export function useAiFollow(api: MakeApi | undefined, eng: Engine | null, board: string, cut: string, toast: (t: string) => void) {
  useEffect(() => {
    if (!api || !eng) return;
    const all = waits();
    let changed = false;
    for (const [id, w] of Object.entries(all)) {
      if (w.board !== board || w.cut !== cut) continue;
      const n = api.nodes.find((x) => x.id === id);
      if (!n) {
        delete all[id];
        changed = true;
        continue;
      }
      const vs = n.versions ?? [];
      vs.forEach((v, i) => {
        if (w.got?.includes(i)) return;
        if (v.status === "error") {
          w.got = [...(w.got ?? []), i];
          changed = true;
          toast(`A version of the AI edit did not finish: ${v.error ?? "the model refused it"}`);
        } else if (v.src && !v.status) {
          w.got = [...(w.got ?? []), i];
          changed = true;
          const r = placeEdit(eng, w, v.src, id);
          if (r.id) w.layer = r.id;
          if (r.err) toast(r.err);
        }
      });
      if (vs.length && vs.every((_, i) => w.got?.includes(i))) delete all[id];
    }
    if (changed) setWaits(all);
  }, [api?.nodes, eng, cut]); // eslint-disable-line
}

const uid = (t: string) => `${t}-${crypto.randomUUID().slice(0, 8)}`;

/** The model picked in the tool, and its settings for this stretch (length, shape, quality). */
export function aiPlan(eng: Engine, st: State) {
  const models = editModels();
  const m = models.find((x) => x.id === st.model) ?? models[0];
  const c = eng.clip(st.clip);
  if (!m || !c) return null;
  const params = editParams(m, srcAt(c, st.b - c.start) - srcAt(c, st.a - c.start), frameAspect(eng));
  const res = m.params?.find((p) => p.name === "resolution");
  if (res && st.res && res.options?.map(String).includes(st.res)) params.resolution = st.res;
  const picRole = (m.refs ?? []).find((r) => r === "reference_images" || r === "images" || r === "image");
  return { m, c, params, picRole, models };
}

/** What a run costs, once the board has learned it (electron/generate.mjs prices: credits per version). */
export function useCost(eng: Engine | null, st: State | null) {
  const [prices, setPrices] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!st) return;
    void fetch("/api/credits").then((r) => (r.ok ? r.json() : null)).then((d) => d?.prices && setPrices(d.prices)).catch(() => {});
  }, [!!st]); // eslint-disable-line
  const pl = eng && st ? aiPlan(eng, st) : null;
  const each = pl ? prices[priceKey(pl.m.id, pl.params)] : undefined;
  return each ? each * (st?.count ?? 1) : undefined;
}

/**
 * Run the open AI edit: the stretch as its own mp4 (and the reference pictures) to the model, as versions of a made
 * clip on the board (wired from the stretch), each landing as a layer over the stretch (useAiFollow).
 */
export async function runAi(eng: Engine, api: MakeApi | undefined, board: string, cut: string, toast: (t: string) => void) {
  const st = state;
  const pl = st && aiPlan(eng, st);
  if (!st || !pl || st.busy) return;
  const { m, c, params, picRole } = pl;
  if (!st.prompt.trim()) return toast("Describe your change");
  if (!api) return toast("Edit with AI needs the board (it keeps the versions)");
  if (!api.key) return api.askKey();
  const { a, b } = st;
  const n = Math.max(1, Math.min(4, st.count ?? 1));
  const range = `${stamp(a - c.start)} to ${stamp(b - c.start)}`;
  set({ ...st, busy: "Cutting out the part" });
  try {
    const s0 = srcAt(c, a - c.start),
      s1 = srcAt(c, b - c.start);
    const file = await excerpt(c.film, s0, s1 - s0);
    set({ ...st, busy: "Sending" });
    const pics = picRole ? (st.refs ?? []).slice(0, 4) : [];
    const prompt = editPrompt(m, st.prompt) + (pics.some((p) => /brush/.test(p)) ? " Change only the painted area marked in the reference picture; leave the rest of the picture as it is." : "");
    const page = api.page;
    const nodes = api.nodes;
    const film = nodes.find((x) => x.id === cut.split("~")[0]);
    const section = film?.in ? nodes.find((x) => x.id === film.in && x.type === "section") : undefined;
    const onPage = nodes.filter((x) => x.page === page);
    const H = 180,
      W = Math.round(H * frameAspect(eng));
    const x = section ? section.x + section.w + 60 : onPage.length ? Math.max(...onPage.map((k) => k.x + k.w)) + 120 : 0;
    const y = section ? section.y : onPage.length ? Math.min(...onPage.map((k) => k.y)) : 0;
    const refNode: Node = { id: uid("part"), type: "video", page, x, y, w: W, h: H, src: file };
    const picNodes: Node[] = pics.map((src, i) => ({ id: uid("frame"), type: "image", page, x, y: y + (H + 30) * (i + 1), w: W, h: H, src }));
    const id = uid("clip");
    const now = Date.now();
    const made: Node = { id, type: "video", page, x: x + W + 40, y, w: W, h: H, made: { prompt, model: m.id, kind: "video", params, refs: [refNode.id, ...picNodes.map((p) => p.id)] }, versions: Array.from({ length: n }, () => ({ status: "queued" as const, job: { id: "", kind: "video" as const, started: now } })), shown: 0 };
    const wires: Wire[] = [{ id: uid("wire"), from: refNode.id, to: id, label: m.role }, ...picNodes.map((p) => ({ id: uid("wire"), from: p.id, to: id, label: picRole! }))];
    api.commit((s) => ({ nodes: [...s.nodes, refNode, ...picNodes, made], wires: [...s.wires, ...wires] }));
    setWaits({ ...waits(), [id]: { board, cut, clip: c.id, at: a, dur: b - a, name: st.prompt.trim().replace(/^.*?:\s*/, "").slice(0, 40) || st.prompt.trim().slice(0, 40), prompt: st.prompt.trim(), model: m.id, tool: st.tool ?? "Edit with prompt", ...(st.layer ? { layer: st.layer } : {}) } });
    const setV = (fn: (v: Version, i: number) => Version) => api.commit((s) => ({ ...s, nodes: s.nodes.map((k) => (k.id === id ? { ...k, versions: (k.versions ?? []).map(fn) } : k)) }));
    try {
      const r = await fetch("/api/generate", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ kind: "video", model_id: m.id, prompt, params, refs: [{ role: m.role, path: file }, ...pics.map((p) => ({ role: picRole, path: p }))], count: n, price: priceKey(m.id, params) }) });
      const d = (await r.json().catch(() => ({}))) as { jobs?: { id: string; kind: "image" | "video" }[]; error?: string; code?: string };
      if (!r.ok || !d.jobs?.length) throw Object.assign(new Error(d.error ?? "Could not start"), { code: d.code });
      const jobs = d.jobs;
      setV((v, i) => (jobs[i] ? { ...v, status: "running", job: { id: jobs[i].id, kind: jobs[i].kind, started: v.job?.started ?? now } } : { ...v, status: "error", error: "This version did not start. Nothing was charged for it.", job: undefined }));
      toast(`Changing ${range} with ${m.name}. Each version lands as a layer over that part`);
      set(null);
    } catch (err) {
      if ((err as { code?: string }).code === "key") api.askKey();
      const message = String((err as Error).message ?? err);
      setV((v) => ({ ...v, status: "error", error: message, job: undefined }));
      set({ ...st, busy: undefined });
      toast(message);
    }
  } catch (err) {
    set({ ...st, busy: undefined });
    toast(String((err as Error).message ?? err));
  }
}

/** The prompt bar along the bottom of the picture. */
export function AiRangeBar({ eng, api, board, cut, toast }: { eng: Engine | null; api?: MakeApi; board: string; cut: string; toast: (t: string) => void }) {
  const st = useRange();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => void (st && !st.busy && input.current?.focus()), [st?.clip]); // eslint-disable-line
  const cost = useCost(eng, st);
  // the clip left the cut (undo, delete): the tool closes
  const c = st && eng?.clip(st.clip);
  useEffect(() => void (st && eng && !c && !st.busy && set(null)), [st, eng, c]);
  // a tool page in the clip panel is the form itself (prompt, model, Generate): no second one over the picture
  if (!st || !eng || !c || st.panel) return null;
  const models = editModels();
  const m = models.find((x) => x.id === st.model) ?? models[0];
  const run = () => (st.prompt.trim() ? void runAi(eng, api, board, cut, toast) : input.current?.focus());
  // the part that changes is shown on the clip in the timeline (its handles); nothing else lies over the picture.
  // On the board (edit mode) the viewer is scaled with the board: the bar sits above the timeline at its own size.
  const host = document.querySelector<HTMLElement>("body.fb-edit .studio.el");
  const bar = (
    <div className={`ai-bar${host ? " em-dock" : ""}`} role="group" aria-label="Edit with AI" onKeyDown={(ev) => ev.stopPropagation()}>
      {m ? (
        <>
          <input
            ref={input}
            value={st.prompt}
            placeholder="Describe your change"
            onChange={(ev) => set({ ...state!, prompt: ev.target.value })}
            onKeyDown={(ev) => {
              if (ev.key === "Enter") run();
              if (ev.key === "Escape") set(null);
            }}
            disabled={!!st.busy}
            aria-label="Describe your change"
          />
          <ModelChip st={st} />
          <button className="el-btn primary ai-run" onClick={run} disabled={!!st.busy || !st.prompt.trim()} title={cost ? `Generate  ↩  (about ${cost.toLocaleString()} credits, learned from earlier runs)` : "Generate  ↩"}>
            {st.busy ?? (cost ? `Generate  ≈ ${cost.toLocaleString()}` : "Generate")}
          </button>
        </>
      ) : (
        <span className="ai-none">No model on your ElevenLabs key can edit video right now</span>
      )}
      <button className="el-ib" onClick={() => set(null)} title="Close  Esc" aria-label="Close">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </div>
  );
  return host ? createPortal(bar, host) : bar;
}

/** The model chip: the models that can take this edit, the picked one remembered. */
export function ModelChip({ st }: { st: State }) {
  const models = editModels();
  const m = models.find((x) => x.id === st.model) ?? models[0];
  if (!m) return null;
  return (
    <label className="ai-model" title={m.how === "edit" ? `${m.name}: changes what you ask, keeps the rest` : `${m.name}: makes the part again from it, with your change (no edit model on this key)`}>
      <select value={m.id} onChange={(ev) => (localStorage.setItem("ai-edit-model", ev.target.value), set({ ...state!, model: ev.target.value }))} disabled={!!st.busy} aria-label="Model">
        {models.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The cut's frame as width over height. */
export function frameAspect(eng: Engine) {
  const [w, h] = sizeOf(eng.edit);
  return w / h;
}
