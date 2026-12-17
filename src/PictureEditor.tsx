import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { FI } from "./flowIcons";
import { modelOf } from "./make";
import { EDITORS, ModelPick, OneRun, PROMPTED, pickedModel, useModel, type ToolsApi } from "./PictureTools";
import { Pop } from "./Pop";
import { ADJUST, BLENDS, LOOKS, TEXTURES, activeEdits, aspectOf, baseOf, bakeLook, editOf, frameAspect, setDraft, useDraft, EditedPicture, type AdjustKey, type EditKind, type PicEdit } from "./pictureEdits";
import { UTILITY } from "./ports";
import type { Node } from "./types";
import { startDraw } from "./draw/api";
import { inkOn } from "./draw/ink";
import { cutoutFile, emptySel, localFiles, passWheel, SelectCanvas, strokesSel, type Sel } from "./smartSelect";
import { LayersPanel, separateLayers } from "./LayeredPicture";
import "./pictureEditor.css";

/**
 * The picture editor (round 5): the right panel a picture gets from Edit in its toolbar (never from mere selection).
 * Figma's structure with Photoroom's tools: a header (the picture, its name, Save as version), quick tiles (Replace,
 * Retouch, Relight), switches with a › for their settings (Remove background, Shadows, Outline, Reflection), the edits
 * as rows, then closed sections (Adjust, Blend, Transform, Blur, Filter, Texture, Expand). Local edits live in
 * `node.edits` and draw on the card at once (src/pictureEdits.tsx); AI ones make a new version and leave a row.
 * "Describe an edit" floats under the card on the board; Retouch and Expand draw their own tools over the card.
 */

/* ----- open and close: Edit on a picture calls openPictureEditor(id); App shows the panel in the right panel's place ----- */
let openId: string | null = null;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
export function openPictureEditor(nodeId: string) {
  openId = nodeId;
  tell();
}
export function closePictureEditor() {
  if (openId === null) return;
  openId = null;
  tell();
}
export function usePictureEditorId() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => openId,
  );
}
if (typeof window !== "undefined") window.addEventListener("shutta:picture-editor", (e) => openPictureEditor(String((e as CustomEvent).detail)));

/**
 * Draw on the picture to instruct (P5): the Draw tool (D) registers here. The editor hands it the card and a `done`
 * that takes the picture with the strokes drawn on (a data-relative file) and the words; the editor makes the edit.
 */
export type PictureDraw = (p: { nodeId: string; el: HTMLElement; text: string; done: (marked: string, text: string) => void; cancel: () => void }) => void;
let drawHook: PictureDraw | null = null;
export const setPictureDraw = (fn: PictureDraw | null) => void (drawHook = fn);

const file = (p: string) => (p.startsWith("/") ? p : `/files/${p}`);
/** A trackpad tick (round 6, electron/haptic.mjs): "alignment" when a slider crosses its rest, "level" at its ends. */
let lastTick = 0;
export function tick(pattern: "alignment" | "level") {
  const now = performance.now();
  if (now - lastTick < 60) return;
  lastTick = now;
  void fetch("/api/haptic", { method: "POST", body: JSON.stringify({ pattern }) }).catch(() => {});
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const RELIGHT = ["Soft daylight from a window", "Golden hour", "Studio softbox", "Neon night", "Candlelight", "Overcast"];
const REPLACE = ["A plain studio backdrop", "A sunlit street", "A white marble table", "A garage at night", "Soft gradient"];
const CROPS: [string, number | null][] = [
  ["Original", null],
  ["1:1", 1],
  ["4:5", 4 / 5],
  ["16:9", 16 / 9],
  ["9:16", 9 / 16],
  ["4:3", 4 / 3],
];
const KIND_NAME: Record<EditKind, string> = { adjust: "Adjust", blend: "Blend", transform: "Transform", blur: "Blur", filter: "Filter", texture: "Texture", cutout: "Background removed", shadow: "Shadows", outline: "Outline", reflection: "Reflection", ai: "AI edit" };

/** One line saying what an edit does, for its row. */
function said(e: PicEdit): string {
  if (e.kind === "adjust")
    return ADJUST.filter(([k]) => e[k])
      .map(([k, n]) => `${n} ${e[k]! > 0 ? "+" : ""}${Math.round(e[k]!)}`)
      .join(", ");
  if (e.kind === "filter") return `${LOOKS[e.look ?? ""]?.name ?? e.look} ${e.amount ?? 100}%`;
  if (e.kind === "texture") return `${TEXTURES[e.texture ?? ""]?.name ?? e.texture} ${e.amount ?? 50}%`;
  if (e.kind === "blend") return `${e.mode} ${e.amount}%`;
  if (e.kind === "transform") return [e.ratio && e.ratio !== "Original" ? e.ratio : "", e.turns ? `${e.turns * 90}°` : "", e.rotate ? `${e.rotate > 0 ? "+" : ""}${e.rotate}°` : "", e.flipX ? "flipped" : "", e.flipY ? "upside down" : ""].filter(Boolean).join(", ");
  if (e.kind === "ai") return `${e.prompt ? `${e.prompt} · ` : ""}version ${(e.version ?? 0) + 1}`;
  if (e.kind === "blur" || e.kind === "shadow" || e.kind === "reflection") return `${e.amount}%`;
  if (e.kind === "outline") return `${e.width}`;
  return "";
}

/** The card's place on screen, followed while `on` (the board may pan and zoom under it). */
function useCardRect(id: string, on: boolean) {
  const [r, setR] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    let last = "";
    const tick = () => {
      const el = document.querySelector(`.world [data-id="${CSS.escape(id)}"] .media, .world [data-id="${CSS.escape(id)}"]`);
      const b = el?.getBoundingClientRect();
      const k = b ? `${b.left},${b.top},${b.width},${b.height}` : "";
      if (k !== last) {
        last = k;
        setR(b ?? null);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [id, on]);
  return r;
}

/** A picture with something drawn over it, at its own size, saved under media/<board>/edits. */
async function marked(src: string, board: string, name: string, draw: (c: CanvasRenderingContext2D, w: number, h: number, img: HTMLImageElement) => void, size?: { w: number; h: number }) {
  const img = await new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.crossOrigin = "anonymous";
    i.onload = () => ok(i);
    i.onerror = () => no(new Error("Could not read the picture."));
    i.src = file(src);
  });
  const c = document.createElement("canvas");
  c.width = size?.w ?? img.naturalWidth;
  c.height = size?.h ?? img.naturalHeight;
  draw(c.getContext("2d")!, c.width, c.height, img);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Could not save the picture."))), "image/png"));
  const r = await fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/edits`)}&name=${encodeURIComponent(`${name}-${Date.now().toString(36)}.png`)}`, { method: "POST", body: blob });
  if (!r.ok) throw new Error("Could not save the picture.");
  return ((await r.json()) as { path: string }).path;
}

/** The row an AI edit leaves: the version the board just queued for it (none when it did not start, say without a key). */
const aiRow =
  (tool: string, words: string) =>
  (n: Node): Partial<Node> => {
    const at = (n.versions?.length ?? 0) - 1;
    if (at < 0 || n.versions![at].status !== "queued") return {};
    return { edits: [...(n.edits ?? []), { kind: "ai" as const, tool, ...(words ? { prompt: words } : {}), version: at }] };
  };

type Overlay = null | { kind: "retouch" } | { kind: "expand" } | { kind: "select" };
/** What a smart selection can become (round 6). */
type SelAct = "remove" | "replace" | "recolor" | "cutout";
const RETOUCH = "Remove what is painted over in red in the second picture from the first picture. Fill that area naturally so nothing shows anything was there; keep everything else exactly as it is, and leave no red in the result.";
type Ask = { tool: string; lead: string; hint: string; chips?: string[] };

/**
 * Round 8 (A1): the node's toolbar hides while this panel is open, so everything it held is here: a made picture's Run,
 * model and settings under the header; the AI tools as tiles and one row of small ones (New angle, Recolor, Change the
 * words, Expand, Upscale); Adjust and Transform (Crop) as sections; Separate layers, Animate, Duplicate, Download,
 * Delete and ⋯ (the node's menu) in the row at the foot.
 */
export function PictureEditor({ node, board, locked, tools, made, onPatch, onClaude, onClose, onDelete, onMore }: { node: Node; board: string; locked: boolean; tools: ToolsApi; made?: React.ReactNode; onPatch: (fn: (n: Node) => Partial<Node>) => void; onClaude: () => void; onClose: () => void; onDelete?: () => void; onMore?: (at: DOMRect) => void }) {
  const draft = useDraft(node.id);
  const edits = draft ?? node.edits ?? [];
  const [open, setOpen] = useState<Set<string>>(() => new Set(["adjust"]));
  const [more, setMore] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [ask, setAsk] = useState<Ask>({ tool: "Edit", lead: "", hint: "Describe an edit" });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [aspect, setAspect] = useState<number | null>(null);
  const [upAt, setUpAt] = useState<DOMRect | null>(null);
  const [model, setModel] = useModel("edit", EDITORS);
  const up = pickedModel("upscale", UTILITY.upscalePicture);
  const pick = <ModelPick tool="edit" ids={EDITORS} value={model} onPick={setModel} />;
  const rect = useCardRect(node.id, true);
  useEffect(() => {
    if (node.src) void aspectOf(node.src).then(setAspect);
  }, [node.src]);
  // a draft never outlives the panel
  useEffect(() => () => setDraft(node.id, null), [node.id]);
  // Esc: an overlay first, then the editor
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as HTMLElement)?.closest?.("input, textarea")) return;
      e.stopPropagation();
      if (overlay) setOverlay(null);
      else onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [overlay, onClose]);

  /** Change one kind of edit (null removes it). `live`: draw it now, write the board on release. */
  const put = (kind: EditKind, patch: Partial<PicEdit> | null, live = false) => {
    if (locked) return;
    const i = edits.findIndex((e) => e.kind === kind);
    let next = patch === null ? edits.filter((e) => e.kind !== kind) : i >= 0 ? edits.map((e, j) => (j === i ? { ...e, ...patch, by: undefined } : e)) : [...edits, { kind, ...patch }];
    next = next.map((e) => {
      const c = { ...e };
      for (const k of Object.keys(c) as (keyof PicEdit)[]) if (c[k] === undefined) delete c[k];
      return c;
    });
    if (live) return setDraft(node.id, next);
    commit(next);
  };
  const commit = (next: PicEdit[]) => {
    setDraft(node.id, next);
    const a = aspect;
    onPatch((n) => ({ edits: next.length ? next : undefined, ...(a ? { h: Math.round(n.w / frameAspect(a, next)) } : {}) }));
    // the board's own copy arrives a moment later: drop the draft then
    setTimeout(() => setDraft(node.id, null), 400);
  };
  const toggle = (k: string) => setOpen((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])));

  /** An AI edit: a new version from an edit model, and a row that says so. */
  const runAI = (tool: string, prompt: string, words: string, refs?: string[], local?: { base: string; mask: string }) => {
    if (locked) return;
    if (!model) return tools.fail("No picture edit model is open on this key now.");
    // round 7 (P3): the result is a new node beside the picture, wired from it, loading at once. `local`: only the
    // masked area of the result comes back onto the picture, at its own size (electron/retouch.mjs)
    if (tools.spawn) return tools.spawn(tool).model(model, prompt, refs ?? [baseOf(node)], local);
    tools.run({ kind: "model", model, prompt, refs: refs ?? [baseOf(node)], note: tool, ...(local ? { local } : {}) });
    onPatch(aiRow(tool, words));
  };
  /** A smart selection becomes an edit: removed, replaced or recoloured by the model in that area only, or cut out here. */
  const selectAct = async (act: SelAct, sel: Sel, words: string) => {
    const b = baseOf(node);
    setBusy(act === "cutout" ? "Cutting it out..." : "Preparing the selection...");
    try {
      if (act === "cutout") {
        const src = await cutoutFile(board, b, sel);
        put("cutout", { src, of: node.src, off: false });
      } else {
        const f = await localFiles(board, b, sel);
        const w = words.trim();
        const prompt =
          act === "remove"
            ? RETOUCH
            : act === "replace"
              ? `Replace what is painted red in the second picture with ${w}, in the first picture, matching its light, lens and grain. Keep everything else exactly as it is, and leave no red in the result.`
              : `Recolor what is painted red in the second picture to ${w}, in the first picture, keeping its shape, texture and light. Keep everything else exactly as it is, and leave no red in the result.`;
        runAI(act === "remove" ? "Remove" : act === "replace" ? "Replace" : "Recolor", prompt, w, [b, f.marked], { base: b, mask: f.mask });
      }
      setOverlay(null);
    } catch (err) {
      tools.fail(String((err as Error).message ?? err));
    } finally {
      setBusy(null);
    }
  };
  const sendAsk = () => {
    const w = text.trim();
    if (!w) return;
    runAI(ask.tool, `${ask.lead}${w}`, w);
    setText("");
    setAsk({ tool: "Edit", lead: "", hint: "Describe an edit" });
  };

  const cut = edits.find((e) => e.kind === "cutout");
  const cutOn = !!cut && !cut.off && cut.of === node.src;
  const removeBg = async (on: boolean) => {
    if (!on) return cut && put("cutout", { off: true });
    if (cut && cut.of === node.src) return put("cutout", { off: false });
    setBusy("Removing the background...");
    try {
      const r = await fetch("/api/lift", { method: "POST", body: JSON.stringify({ board, src: node.src }) });
      const d = (await r.json()) as { srcs?: string[]; error?: string };
      if (!r.ok || !d.srcs?.[0]) throw new Error(d.error ?? "No subject found.");
      put("cutout", { src: d.srcs[0], of: node.src, off: false });
    } catch (err) {
      // no Swift tools here: the model does it, as a version
      const bg = pickedModel("background", UTILITY.removeBackground);
      if (bg && tools.spawn) tools.spawn("Removing the background").model(bg, "", [node.src!]);
      else if (bg) tools.run({ kind: "model", model: bg, prompt: "", refs: [node.src!], note: "Background removed" });
      else tools.fail(String((err as Error).message ?? err));
    } finally {
      setBusy(null);
    }
  };
  // round 7 (P4): a new layered node beside it (src/LayeredPicture.tsx)
  const separate = () => void separateLayers(tools, baseOf(node));
  /** Reflection: where the subject ends, read from the (cut-out) picture's alpha. */
  const reflect = async () => {
    let at = 1;
    try {
      const img = await new Promise<HTMLImageElement>((ok, no) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = no;
        i.src = `${file(baseOf(node, edits))}?w=200`;
      });
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let last = c.height;
      for (let y = c.height - 1; y >= 0; y--) {
        let hit = false;
        for (let x = 0; x < c.width && !hit; x++) hit = d[(y * c.width + x) * 4 + 3] > 24;
        if (hit) {
          last = y + 1;
          break;
        }
      }
      at = last / c.height;
    } catch {
      /* a plain picture: its foot */
    }
    put("reflection", { amount: 40, at: Math.min(at, 0.98) });
  };
  /**
   * Save as new version (round 8, A4): a new picture beside this one, wired from it, with the edits drawn in. This
   * card keeps its own edits as they are (they stay live and can be reset or undone).
   */
  const save = async () => {
    const look = activeEdits({ ...node, edits });
    if (!look.length) return;
    const h = tools.spawn?.("Saving the edits");
    setBusy("Saving as a new version...");
    try {
      const src = await bakeLook(node, edits, board);
      if (h) h.done(src);
      else tools.run({ kind: "version", src, note: "Edited" });
    } catch (err) {
      if (h) h.fail(String((err as Error).message ?? err));
      else tools.fail(String((err as Error).message ?? err));
    } finally {
      setBusy(null);
    }
  };

  const name = node.name || node.caption || node.title || node.src?.split("/").pop() || "Picture";
  const adj = editOf(edits, "adjust");
  const tf = editOf(edits, "transform");
  const has = (k: EditKind) => !!editOf(edits, k);
  const sw = (k: "shadow" | "outline" | "reflection", on: boolean) => (on ? (k === "reflection" ? void reflect() : put(k, k === "outline" ? { color: "#ffffff", width: 30 } : { amount: 50 })) : put(k, null));

  const section = (key: string, title: string, set: boolean, body: React.ReactNode, reset?: () => void) => (
    <div className={`pe-sec${open.has(key) ? " open" : ""}`}>
      <div className="pe-sec-h">
        <button className="pe-sec-t" onClick={() => toggle(key)} aria-expanded={open.has(key)}>
          {title}
          {set ? <i className="pe-dot" /> : null}
        </button>
        {set && reset ? (
          <button className="fl-ib pe-mini" data-tip={`Reset ${title.toLowerCase()}`} aria-label={`Reset ${title.toLowerCase()}`} onClick={reset}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" />
            </svg>
          </button>
        ) : null}
        <button className="fl-ib pe-mini pe-chev" aria-label={open.has(key) ? "Close" : "Open"} onClick={() => toggle(key)}>
          {FI.caret}
        </button>
      </div>
      {open.has(key) ? <div className="pe-sec-b">{body}</div> : null}
    </div>
  );
  const Switch = ({ k, title, on, onSet, children }: { k: string; title: string; on: boolean; onSet: (on: boolean) => void; children?: React.ReactNode }) => (
    <div className="pe-switch-wrap">
      <div className="pe-switch-row">
        <button className="pe-switch-name" onClick={() => children && setMore(more === k ? null : k)} disabled={!children}>
          {title}
          {children ? <span className={`pe-more${more === k ? " open" : ""}`}>›</span> : null}
        </button>
        <button role="switch" aria-checked={on} aria-label={title} className={`pe-switch${on ? " on" : ""}`} disabled={locked} onClick={() => onSet(!on)}>
          <i />
        </button>
      </div>
      {children && more === k ? <div className="pe-switch-b">{children}</div> : null}
    </div>
  );

  return (
    <>
      <aside
        className="fl-panel pe"
        onPointerDown={(e) => e.stopPropagation()}
        // Esc, and ⌘Z / ⇧⌘Z (one slider change is one undo step) go on to the board
        onKeyDown={(e) => e.key !== "Escape" && !((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !(e.target as HTMLElement).closest?.("input, textarea")) && e.stopPropagation()}
        aria-label="Edit picture"
      >
        <div className="fl-phead">
          <span className="fl-ptitle">Edit picture</span>
          <button className="fl-ib" data-tip="Claude" aria-label="Claude" onClick={onClaude}>
            {FI.claude}
          </button>
          <button className="fl-ib" data-tip="Close  Esc" aria-label="Close" onClick={onClose}>
            {FI.close}
          </button>
        </div>
        <div className="fl-pbody pe-body">
          <div className="pe-head">
            <div className="pe-thumb">{node.src ? <EditedPicture node={node} width={160} /> : null}</div>
            <div className="pe-name" title={name}>
              {name}
              <small>{busy ?? (edits.length ? `${edits.length} edit${edits.length === 1 ? "" : "s"}` : "No edits yet")}</small>
            </div>
            <button className="pe-save" disabled={locked || !activeEdits({ ...node, edits }).length || !!busy} onClick={() => void save()} data-tip="A new picture beside this one, the edits drawn in">
              Save as new version
            </button>
          </div>
          {made && !locked ? <div className="pe-made">{made}</div> : null}

          {node.layers ? <LayersPanel node={node} board={board} locked={locked} tools={tools} onPatch={onPatch} /> : null}

          <div className="pe-tiles">
            <button disabled={!model || locked} onClick={() => setAsk({ tool: "Replace", lead: "Replace the background, keeping the subject exactly as it is, light matched: ", hint: "The new background", chips: REPLACE })}>
              {FI.replace}
              <span>Replace</span>
            </button>
            <button disabled={!model || locked} className={overlay?.kind === "retouch" ? "on" : ""} onClick={() => setOverlay(overlay?.kind === "retouch" ? null : { kind: "retouch" })}>
              {FI.edit}
              <span>Retouch</span>
            </button>
            <button disabled={!model || locked} onClick={() => setAsk({ tool: "Relight", lead: "Relight the picture, keeping everything in it the same: ", hint: "The new light", chips: RELIGHT })}>
              {FI.sun}
              <span>Relight</span>
            </button>
            <button disabled={locked} className={overlay?.kind === "select" ? "on" : ""} data-tip="Click or brush over a thing to pick it" onClick={() => setOverlay(overlay?.kind === "select" ? null : { kind: "select" })}>
              {FI.select}
              <span>Select</span>
            </button>
          </div>
          <div className="pe-quick" role="toolbar" aria-label="More AI tools">
            {(["angle", "recolor", "text"] as const).map((k) => (
              <button
                key={k}
                className={`fl-ib${ask.tool === PROMPTED[k].name ? " on" : ""}`}
                disabled={!model || locked}
                data-tip={PROMPTED[k].name}
                aria-label={PROMPTED[k].name}
                onClick={() => setAsk({ tool: PROMPTED[k].name, lead: PROMPTED[k].prompt, hint: k === "angle" ? "The new angle" : k === "recolor" ? "The new colours" : "The new words" })}
              >
                {k === "angle" ? FI.angle : k === "recolor" ? FI.recolor : FI.editText}
              </button>
            ))}
            <button className={`fl-ib${overlay?.kind === "expand" ? " on" : ""}`} disabled={!model || locked} data-tip="Expand: pull the frame out on the picture" aria-label="Expand" onClick={() => setOverlay(overlay?.kind === "expand" ? null : { kind: "expand" })}>
              {FI.extend}
            </button>
            {up ? (
              <button className={`fl-ib${upAt ? " on" : ""}`} disabled={locked} data-tip="Upscale" aria-label="Upscale" onClick={(e) => setUpAt(upAt ? null : e.currentTarget.getBoundingClientRect())}>
                {FI.upscale}
              </button>
            ) : null}
          </div>
          {upAt && up ? (
            <Pop at={upAt} onClose={() => setUpAt(null)} keep=".pe-quick" className="menu fl-menu fl-tools-pop">
              <OneRun name="Upscale" tool="upscale" ids={UTILITY.upscalePicture} go={(m) => (setUpAt(null), tools.spawn ? tools.spawn("Upscaled").model(m, "", [baseOf(node)]) : tools.run({ kind: "model", model: m, prompt: "", refs: [baseOf(node)], note: "Upscaled" }))} />
            </Pop>
          ) : null}

          <div className="pe-switches">
            <Switch k="cutout" title="Remove background" on={cutOn} onSet={(on) => void removeBg(on)} />
            <Switch k="shadow" title="Shadows" on={has("shadow")} onSet={(on) => sw("shadow", on)}>
              {has("shadow") ? <Row label="Strength" value={editOf(edits, "shadow")!.amount ?? 50} min={0} max={100} live={(v) => put("shadow", { amount: v }, true)} done={(v) => put("shadow", { amount: v })} /> : null}
            </Switch>
            <Switch k="outline" title="Outline" on={has("outline")} onSet={(on) => sw("outline", on)}>
              {has("outline") ? (
                <>
                  <Row label="Width" value={editOf(edits, "outline")!.width ?? 30} min={0} max={100} live={(v) => put("outline", { width: v }, true)} done={(v) => put("outline", { width: v })} />
                  <label className="pe-field">
                    <span>Colour</span>
                    <input type="color" value={editOf(edits, "outline")!.color ?? "#ffffff"} onChange={(e) => put("outline", { color: e.target.value })} />
                  </label>
                </>
              ) : null}
            </Switch>
            <Switch k="reflection" title="Reflection" on={has("reflection")} onSet={(on) => sw("reflection", on)}>
              {has("reflection") ? <Row label="Strength" value={editOf(edits, "reflection")!.amount ?? 40} min={0} max={100} live={(v) => put("reflection", { amount: v }, true)} done={(v) => put("reflection", { amount: v })} /> : null}
            </Switch>
          </div>

          {section(
            "adjust",
            "Adjust",
            !!adj,
            ADJUST.map(([k, label, min, max]) => (
              <Row
                key={k}
                label={label}
                value={adj?.[k] ?? 0}
                min={min}
                max={max}
                live={(v) => put("adjust", { [k]: v } as Partial<PicEdit>, true)}
                done={(v) => {
                  const next = { ...(adj ?? { kind: "adjust" as const }), [k]: v || undefined } as PicEdit;
                  put("adjust", ADJUST.some(([kk]) => (next[kk as AdjustKey] ?? 0) !== 0) ? { [k]: v || undefined } : null);
                }}
              />
            )),
            () => put("adjust", null),
          )}
          {section(
            "blend",
            "Blend",
            has("blend"),
            <>
              <label className="pe-field">
                <span>Colour</span>
                <input type="color" value={editOf(edits, "blend")?.color ?? "#c8a064"} onChange={(e) => put("blend", { color: e.target.value, mode: editOf(edits, "blend")?.mode ?? "soft-light", amount: editOf(edits, "blend")?.amount ?? 50 })} />
              </label>
              <label className="pe-field">
                <span>Mode</span>
                <select value={editOf(edits, "blend")?.mode ?? "soft-light"} onChange={(e) => put("blend", { mode: e.target.value, color: editOf(edits, "blend")?.color ?? "#c8a064", amount: editOf(edits, "blend")?.amount ?? 50 })}>
                  {BLENDS.map((b) => (
                    <option key={b} value={b}>
                      {b.replace("-", " ").replace(/^./, (c) => c.toUpperCase())}
                    </option>
                  ))}
                </select>
              </label>
              <Row label="Amount" value={editOf(edits, "blend")?.amount ?? 0} min={0} max={100} live={(v) => put("blend", { amount: v, color: editOf(edits, "blend")?.color ?? "#c8a064", mode: editOf(edits, "blend")?.mode ?? "soft-light" }, true)} done={(v) => put("blend", v ? { amount: v, color: editOf(edits, "blend")?.color ?? "#c8a064", mode: editOf(edits, "blend")?.mode ?? "soft-light" } : null)} />
            </>,
            () => put("blend", null),
          )}
          {section(
            "transform",
            "Crop and turn",
            has("transform"),
            <>
              <div className="fl-chips">
                {CROPS.map(([r, ratio]) => (
                  <button
                    key={r}
                    className={(tf?.ratio ?? "Original") === r ? "on" : ""}
                    onClick={() => {
                      if (!aspect) return;
                      if (ratio === null) return put("transform", { crop: undefined, ratio: undefined });
                      // the largest box of that shape, in the middle
                      const w = Math.min(1, ratio / aspect);
                      const h = Math.min(1, aspect / ratio);
                      put("transform", { crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h }, ratio: r });
                    }}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <Row label="Straighten" value={tf?.rotate ?? 0} min={-45} max={45} unit="°" live={(v) => put("transform", { rotate: v || undefined }, true)} done={(v) => put("transform", { rotate: v || undefined })} />
              <div className="pe-btns">
                <button disabled={locked} onClick={() => put("transform", { turns: ((tf?.turns ?? 0) + 1) % 4 || undefined })}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4" />
                  </svg>
                  Rotate 90°
                </button>
                <button className={tf?.flipX ? "on" : ""} disabled={locked} onClick={() => put("transform", { flipX: !tf?.flipX || undefined })}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v18M8 7l-5 5 5 5V7zM16 7l5 5-5 5V7z" />
                  </svg>
                  Flip
                </button>
                <button className={tf?.flipY ? "on" : ""} disabled={locked} onClick={() => put("transform", { flipY: !tf?.flipY || undefined })}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12h18M7 8l5-5 5 5H7zM7 16l5 5 5-5H7z" />
                  </svg>
                  Flip vertical
                </button>
              </div>
            </>,
            () => put("transform", null),
          )}
          {section(
            "blur",
            "Blur",
            has("blur"),
            <Row label="Amount" value={editOf(edits, "blur")?.amount ?? 0} min={0} max={100} live={(v) => put("blur", { amount: v }, true)} done={(v) => put("blur", v ? { amount: v } : null)} />,
            () => put("blur", null),
          )}
          {section(
            "filter",
            "Filter",
            has("filter"),
            <>
              <div className="pe-looks">
                {Object.entries(LOOKS).map(([id, l]) => (
                  <button key={id} className={editOf(edits, "filter")?.look === id ? "on" : ""} disabled={locked} onClick={() => (editOf(edits, "filter")?.look === id ? put("filter", null) : put("filter", { look: id, amount: editOf(edits, "filter")?.amount ?? 100 }))}>
                    <span className="pe-look-pic">{node.src ? <EditedPicture node={{ ...node, id: `${node.id}~${id}`, edits: [{ kind: "filter", look: id, amount: 100 }] }} width={120} /> : null}</span>
                    {l.name}
                  </button>
                ))}
              </div>
              {has("filter") ? <Row label="Strength" value={editOf(edits, "filter")!.amount ?? 100} min={0} max={100} live={(v) => put("filter", { amount: v }, true)} done={(v) => put("filter", { amount: v })} /> : null}
            </>,
            () => put("filter", null),
          )}
          {section(
            "texture",
            "Texture",
            has("texture"),
            <>
              <div className="fl-chips">
                {Object.entries(TEXTURES).map(([id, t]) => (
                  <button key={id} className={editOf(edits, "texture")?.texture === id ? "on" : ""} disabled={locked} onClick={() => (editOf(edits, "texture")?.texture === id ? put("texture", null) : put("texture", { texture: id, amount: editOf(edits, "texture")?.amount ?? 40 }))}>
                    {t.name}
                  </button>
                ))}
              </div>
              {has("texture") ? <Row label="Amount" value={editOf(edits, "texture")!.amount ?? 40} min={0} max={100} live={(v) => put("texture", { amount: v }, true)} done={(v) => put("texture", { amount: v })} /> : null}
            </>,
            () => put("texture", null),
          )}
          {/* the edits list sits last, so a row appearing never moves the sliders above it */}
          {edits.length ? (
            <div className="pe-rows">
              <div className="pe-cap">Edits</div>
              {edits.map((e, i) => (
                <div key={`${e.kind}-${i}`} className={`pe-row${e.off ? " off" : ""}`}>
                  <button
                    className="pe-row-t"
                    onClick={() => (e.kind === "ai" && e.version !== undefined && node.versions?.[e.version]?.src ? onPatch((n) => ({ shown: e.version, src: n.versions![e.version!].src, generation: n.versions![e.version!].generation })) : setOpen((s) => new Set([...s, e.kind])))}
                    data-tip={e.kind === "ai" ? "Show this version" : undefined}
                  >
                    <b>{e.kind === "ai" ? (e.tool ?? "AI edit") : KIND_NAME[e.kind]}</b>
                    <span>{said(e)}</span>
                    {e.by === "claude" ? <em>Claude</em> : null}
                  </button>
                  {e.kind === "ai" ? null : (
                    <button className="fl-ib pe-mini" data-tip={e.off ? "Show" : "Hide"} aria-label={e.off ? "Show" : "Hide"} disabled={locked} onClick={() => commit(edits.map((x, j) => (j === i ? { ...x, off: !x.off || undefined } : x)))}>
                      {e.off ? (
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
                  )}
                  <button className="fl-ib pe-mini" data-tip="Remove" aria-label="Remove" disabled={locked} onClick={() => commit(edits.filter((_, j) => j !== i))}>
                    {FI.close}
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          {model ? null : <p className="pe-note">No picture edit model is open on this key now: the AI tools wait for one.</p>}
        </div>
        <div className="pe-actions" role="toolbar" aria-label="Picture">
          {locked ? null : (
            <>
              <button className="fl-ib" data-tip="Separate layers" aria-label="Separate layers" disabled={!!busy} onClick={() => void separate()}>
                {FI.layers}
              </button>
              <button className="fl-ib" data-tip="Animate: make a clip from it" aria-label="Animate" onClick={() => tools.run({ kind: "add", what: "video-gen" })}>
                {FI.animate}
              </button>
              <button className="fl-ib" data-tip="Duplicate  ⌘D" aria-label="Duplicate" onClick={() => tools.run({ kind: "duplicate" })}>
                {FI.duplicate}
              </button>
            </>
          )}
          <span className="pe-actions-gap" />
          <button className="fl-ib" data-tip="Download the picture" aria-label="Download" onClick={() => tools.run({ kind: "download" })}>
            {FI.download}
          </button>
          {locked || !onDelete ? null : (
            <button className="fl-ib" data-tip="Delete  ⌫" aria-label="Delete" onClick={onDelete}>
              {FI.trash}
            </button>
          )}
          {onMore ? (
            <button className="fl-ib" data-tip="More" aria-label="More" onClick={(e) => onMore(e.currentTarget.getBoundingClientRect())}>
              {FI.more}
            </button>
          ) : null}
        </div>
      </aside>
      {rect && !overlay ? (
        <DescribeBar
          rect={rect}
          ask={ask}
          text={text}
          model={model}
          pick={pick}
          locked={locked}
          onText={setText}
          onAsk={sendAsk}
          onReset={() => setAsk({ tool: "Edit", lead: "", hint: "Describe an edit" })}
          onDraw={
            node.src && !locked
              ? () => {
                  const el = document.querySelector(`.world [data-id="${CSS.escape(node.id)}"]`) as HTMLElement | null;
                  if (!el) return;
                  const done = (mark: string, words: string) => runAI("Draw", `Change the first picture as the drawing on the second picture shows${words.trim() ? `: ${words.trim()}` : ""}. Keep everything else exactly as it is, and leave no drawing in the result.`, words.trim(), [baseOf(node), mark]);
                  if (drawHook) return drawHook({ nodeId: node.id, el, text, done, cancel: () => {} });
                  // the Draw tool's own pen over the card (src/draw/api.ts); the strokes come back in 0..1 of the card
                  const media = (el.querySelector(":scope > .media") as HTMLElement | null) ?? el;
                  startDraw({
                    target: media,
                    placeholder: "What should change?",
                    label: "Make",
                    onDone: ({ strokes, text: words }) =>
                      void marked(baseOf(node), board, "draw", (g, w, h, img) => {
                        g.drawImage(img, 0, 0, w, h);
                        inkOn(g, strokes, (x, y) => [x * w, y * h], Math.max(4, Math.round(w / 220)));
                      })
                        .then((mark) => done(mark, words || text))
                        .catch((e) => tools.fail(e instanceof Error ? e.message : "Could not take the drawing.")),
                  });
                }
              : undefined
          }
        />
      ) : null}
      {rect && overlay?.kind === "retouch" && node.src ? <Retouch rect={rect} node={node} board={board} pick={pick} onCancel={() => setOverlay(null)} onDone={(mark, mask) => (setOverlay(null), runAI("Retouch", RETOUCH, "", [baseOf(node), mark], { base: baseOf(node), mask }))} fail={tools.fail} /> : null}
      {rect && overlay?.kind === "select" && node.src && aspect ? <SmartSelect rect={rect} node={node} board={board} aspect={aspect} model={model} pick={pick} busy={busy} onCancel={() => setOverlay(null)} onAct={(act, sel, words) => void selectAct(act, sel, words)} fail={tools.fail} /> : null}
      {rect && overlay?.kind === "expand" && node.src && aspect && model ? <Expand rect={rect} node={node} board={board} aspect={aspect} model={model} onCancel={() => setOverlay(null)} picker={pick} onRun={(src, size) => (setOverlay(null), runAI("Expand", "Extend this picture outward to fill the whole frame: continue the scene naturally into the grey border, same light, lens and style; keep the original picture in the middle exactly as it is.", `${size.w} × ${size.h}`, [src]))} fail={tools.fail} /> : null}
    </>
  );
}

/**
 * One setting row (round 6): the name, a slider (a rail, a fill from its rest: from the middle when it runs both ways,
 * a mark there, a round handle) and a number box. It catches its rest softly (a detent, with a trackpad tick when it
 * crosses it, and another at the ends). Double-click resets it.
 */
export function Row({ label, value, min, max, unit = "", live, done, reset = true }: { label: string; value: number; min: number; max: number; unit?: string; live: (v: number) => void; done: (v: number) => void; reset?: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const [v, setV] = useState(value);
  const [typing, setTyping] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef(false);
  const last = useRef(value);
  useEffect(() => {
    if (!drag.current) {
      setV(value);
      last.current = value;
    }
  }, [value]);
  const rest = min < 0 && max > 0 ? 0 : min;
  const centred = rest !== min;
  const frac = (x: number) => clamp((x - min) / (max - min), 0, 1);
  const fromX = (cx: number) => {
    const r = track.current!.getBoundingClientRect();
    const px = clamp(cx - r.left, 0, r.width);
    // the detent: it holds its rest within 6 px
    if (Math.abs(px - frac(rest) * r.width) <= 6) return rest;
    return Math.round(min + (px / Math.max(1, r.width)) * (max - min));
  };
  const feel = (c: number) => {
    const p = last.current;
    if (c !== p) {
      if ((c === rest && p !== rest) || (centred && (p - rest) * (c - rest) < 0)) tick("alignment");
      else if ((c === min || c === max) && p !== min && p !== max) tick("level");
    }
    last.current = c;
  };
  const set = (x: number, end: boolean) => {
    const c = clamp(Math.round(x), min, max);
    feel(c);
    setV(c);
    (end ? done : live)(c);
  };
  const fv = frac(v);
  const fr = frac(rest);
  return (
    <div
      className={`pe-slider${v === rest ? " rest" : ""}${dragging ? " dragging" : ""}${reset ? " resettable" : ""}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={v}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).tagName === "INPUT") return;
        e.preventDefault();
        drag.current = true;
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* no live pointer (a synthetic event) */
        }
        set(fromX(e.clientX), false);
      }}
      onPointerMove={(e) => drag.current && set(fromX(e.clientX), false)}
      onPointerUp={(e) => {
        if (!drag.current) return;
        drag.current = false;
        setDragging(false);
        set(fromX(e.clientX), true);
      }}
      onDoubleClick={(e) => (e.target as HTMLElement).tagName !== "INPUT" && set(rest, true)}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === "INPUT") return;
        const big = (max - min) / 10;
        const k = e.key === "ArrowRight" || e.key === "ArrowUp" ? v + (e.shiftKey ? big : 1) : e.key === "ArrowLeft" || e.key === "ArrowDown" ? v - (e.shiftKey ? big : 1) : e.key === "0" || e.key === "Backspace" ? rest : null;
        if (k === null) return;
        e.preventDefault();
        set(k, false);
      }}
      onKeyUp={(e) => /^(Arrow|0|Backspace)/.test(e.key) && (e.target as HTMLElement).tagName !== "INPUT" && done(v)}
      data-tip="Double-click to reset"
    >
      <span className="pe-l">{label}</span>
      <div className="pe-track" ref={track}>
        <i className="pe-rail" />
        <i className="pe-fill" style={{ left: `${Math.min(fv, fr) * 100}%`, width: `${Math.abs(fv - fr) * 100}%` }} />
        {centred ? <i className="pe-zero" style={{ left: `${fr * 100}%` }} /> : null}
        <i className="pe-knob" style={{ left: `${fv * 100}%` }} />
      </div>
      {reset ? (
        // its own reset (round 8): shown once it is moved off its rest
        <button className="pe-reset" tabIndex={-1} aria-label={`Reset ${label.toLowerCase()}`} data-tip="Reset" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => (e.stopPropagation(), set(rest, true))}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4" />
          </svg>
        </button>
      ) : null}
      <input
        className="pe-num"
        value={typing ?? `${v}${unit}`}
        onFocus={(e) => (setTyping(String(v)), requestAnimationFrame(() => e.target.select()))}
        onChange={(e) => setTyping(e.target.value)}
        onBlur={() => {
          const n = Number.parseFloat(typing ?? "");
          setTyping(null);
          if (Number.isFinite(n) && n !== value) set(n, true);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") (setTyping(null), (e.target as HTMLInputElement).blur());
        }}
      />
    </div>
  );
}

/** "Describe an edit": the bar under the picture on the board (Replace and Relight put their words in front). */
function DescribeBar({ rect, ask, text, model, pick, locked, onText, onAsk, onReset, onDraw }: { rect: DOMRect; ask: Ask; text: string; model?: string; pick: React.ReactNode; locked: boolean; onText: (t: string) => void; onAsk: () => void; onReset: () => void; onDraw?: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ask.tool !== "Edit") ref.current?.focus();
  }, [ask.tool]);
  const w = clamp(rect.width, 340, 520);
  const left = clamp(rect.left + rect.width / 2 - w / 2, 8, window.innerWidth - w - 8);
  const top = Math.min(rect.bottom + 12, window.innerHeight - (ask.chips ? 96 : 60));
  if (locked) return null;
  return createPortal(
    <div className="pe-ask" style={{ left, top, width: w }} onPointerDown={(e) => e.stopPropagation()}>
      {ask.chips ? (
        <div className="pe-ask-chips">
          {ask.chips.map((c) => (
            <button key={c} onClick={() => onText(c)}>
              {c}
            </button>
          ))}
        </div>
      ) : null}
      <div className="pe-ask-row">
        {ask.tool !== "Edit" ? (
          <button className="pe-ask-tool" onClick={onReset} data-tip="Back to Describe an edit">
            {ask.tool}
            {FI.close}
          </button>
        ) : null}
        <input
          ref={ref}
          value={text}
          placeholder={model ? ask.hint : "No picture edit model is open now"}
          disabled={!model}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") onAsk();
            if (e.key === "Escape") (e.target as HTMLInputElement).blur();
          }}
        />
        {onDraw ? (
          <button className="fl-ib pe-mini" data-tip="Draw on it  C" aria-label="Draw on it" onClick={onDraw}>
            {FI.edit}
          </button>
        ) : null}
        {pick}
        <button className="pe-go" disabled={!model || !text.trim()} onClick={onAsk}>
          {FI.spark}
          Generate
        </button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Retouch: brush over what should go (size, undo, Confirm or Cancel). The model gets the picture with the strokes marked
 * red; only the brushed area (grown a little, feathered) of its answer comes back onto the picture, at its own size
 * (round 6). A pinch or scroll over the picture still moves the board; only a drag paints.
 */
function Retouch({ rect, node, board, pick, onCancel, onDone, fail }: { rect: DOMRect; node: Node; board: string; pick: React.ReactNode; onCancel: () => void; onDone: (marked: string, mask: string) => void; fail: (t: string) => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(40);
  const [strokes, setStrokes] = useState<{ r: number; pts: [number, number][] }[]>([]);
  const [busy, setBusy] = useState(false);
  const cur = useRef<{ r: number; pts: [number, number][] } | null>(null);
  // strokes live in 0..1 of the card; the brush size in 0..1 of its width
  const draw = () => {
    const c = cv.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(rect.width * dpr);
    c.height = Math.round(rect.height * dpr);
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = "rgba(255, 42, 42, 0.55)";
    for (const s of [...strokes, ...(cur.current ? [cur.current] : [])]) {
      g.lineWidth = s.r * rect.width;
      g.beginPath();
      s.pts.forEach(([x, y], i) => (i ? g.lineTo(x * rect.width, y * rect.height) : g.moveTo(x * rect.width, y * rect.height)));
      if (s.pts.length === 1) g.lineTo(s.pts[0][0] * rect.width + 0.01, s.pts[0][1] * rect.height);
      g.stroke();
    }
  };
  useLayoutEffect(draw);
  useEffect(() => (cv.current ? passWheel(cv.current) : undefined), []);
  const at = (e: React.PointerEvent): [number, number] => [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height];
  const confirm = async () => {
    setBusy(true);
    try {
      const sel = strokesSel(strokes, emptySel(rect.width / Math.max(1, rect.height)));
      const f = await localFiles(board, baseOf(node), sel);
      onDone(f.marked, f.mask);
    } catch (err) {
      fail(String((err as Error).message ?? err));
      setBusy(false);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "z") {
        e.preventDefault();
        e.stopPropagation();
        setStrokes((s) => s.slice(0, -1));
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const barW = 440;
  return createPortal(
    <>
      <canvas
        ref={cv}
        className="pe-brush"
        style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height, ["--pe-brush" as string]: `${Math.max(6, (size / 400) * rect.width)}px` }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* no live pointer (a synthetic event) */
          }
          cur.current = { r: size / 400, pts: [at(e)] };
          draw();
        }}
        onPointerMove={(e) => {
          if (!cur.current) return;
          cur.current.pts.push(at(e));
          draw();
        }}
        onPointerUp={() => {
          if (cur.current) setStrokes((s) => [...s, cur.current!]);
          cur.current = null;
        }}
      />
      <div className="pe-ask pe-tool-bar" style={{ left: clamp(rect.left + rect.width / 2 - barW / 2, 8, window.innerWidth - barW - 8), top: Math.min(rect.bottom + 12, window.innerHeight - 60), width: barW }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="pe-ask-row">
          <div className="pe-bar-slider">
            <Row label="Brush" value={size} min={4} max={120} live={setSize} done={setSize} reset={false} />
          </div>
          <button className="fl-ib pe-mini" data-tip="Undo  ⌘Z" aria-label="Undo" disabled={!strokes.length} onClick={() => setStrokes((s) => s.slice(0, -1))}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3" />
            </svg>
          </button>
          {pick}
          <button className="pe-plain" onClick={onCancel}>
            Cancel
          </button>
          <button className="pe-go" disabled={!strokes.length || busy} onClick={() => void confirm()}>
            {busy ? "Preparing..." : "Confirm"}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

/**
 * Select (round 6, smart select): click or brush over a thing and Apple Vision's object masks pick it (⇧ adds, ⌥ takes
 * away; brushing over nothing selects what was brushed). The selection shows as an outline; then Remove, Replace,
 * Recolor (the model, that area only) or Cut out (here).
 */
function SmartSelect({ rect, node, board, aspect, model, pick, busy, onCancel, onAct, fail }: { rect: DOMRect; node: Node; board: string; aspect: number; model?: string; pick: React.ReactNode; busy: string | null; onCancel: () => void; onAct: (act: SelAct, sel: Sel, words: string) => void; fail: (t: string) => void }) {
  const [sel, setSel] = useState<Sel | null>(null);
  const [finding, setFinding] = useState(true);
  const [size, setSize] = useState(24);
  const [ask, setAsk] = useState<null | "replace" | "recolor">(null);
  const [words, setWords] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ask) input.current?.focus();
  }, [ask]);
  const barW = 460;
  const go = () => sel && ask && words.trim() && onAct(ask, sel, words);
  return createPortal(
    <>
      <div className="ss-host" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}>
        <SelectCanvas board={board} src={baseOf(node)} aspect={aspect} sel={sel} onSel={(s) => (setSel(s), setAsk(null))} brush={size / 400} onBusy={setFinding} onFail={fail} />
      </div>
      <div className="pe-ask pe-tool-bar" style={{ left: clamp(rect.left + rect.width / 2 - barW / 2, 8, window.innerWidth - barW - 8), top: Math.min(rect.bottom + 12, window.innerHeight - 60), width: barW }} onPointerDown={(e) => e.stopPropagation()}>
        {!sel ? (
          <div className="pe-ask-row">
            <span className="pe-ask-label">{finding ? "Finding things..." : "Click or brush over a thing"}</span>
            <div className="pe-bar-slider">
              <Row label="Brush" value={size} min={4} max={120} live={setSize} done={setSize} reset={false} />
            </div>
            <button className="pe-plain" onClick={onCancel}>
              Cancel
            </button>
          </div>
        ) : ask ? (
          <div className="pe-ask-row">
            <button className="pe-ask-tool" onClick={() => setAsk(null)} data-tip="Back">
              {ask === "replace" ? "Replace" : "Recolor"}
              {FI.close}
            </button>
            <input
              ref={input}
              value={words}
              placeholder={ask === "replace" ? "Replace it with" : "The new colour"}
              onChange={(e) => setWords(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") go();
                if (e.key === "Escape") setAsk(null);
              }}
            />
            {pick}
            <button className="pe-go" disabled={!words.trim() || !!busy} onClick={go}>
              {FI.spark}
              Generate
            </button>
          </div>
        ) : (
          <div className="pe-ask-row">
            <button className="pe-chip" disabled={!model || !!busy} onClick={() => onAct("remove", sel, "")} data-tip="Take it out and fill in behind it">
              Remove
            </button>
            <button className="pe-chip" disabled={!model || !!busy} onClick={() => (setWords(""), setAsk("replace"))} data-tip="Put something else in its place">
              Replace
            </button>
            <button className="pe-chip" disabled={!model || !!busy} onClick={() => (setWords(""), setAsk("recolor"))} data-tip="Give it a new colour">
              Recolor
            </button>
            <button className="pe-chip" disabled={!!busy} onClick={() => onAct("cutout", sel, "")} data-tip="Keep only it, the rest transparent">
              Cut out
            </button>
            <span className="pe-ask-gap" />
            <button className="pe-plain" onClick={() => setSel(null)} data-tip="Clear the selection">
              Clear
            </button>
            <button className="pe-plain" onClick={onCancel}>
              Cancel
            </button>
          </div>
        )}
      </div>
    </>,
    document.body,
  );
}

const EXPANDS = ["Original", "1.5x", "2x", "3x", "1:1", "16:9", "4:3", "9:16"] as const;
type Margins = { l: number; t: number; r: number; b: number }; // in units of the picture's own width and height

/** Expand (after CapCut): the picture sits in a larger frame on the board; pull its handles out or pick a size, then Generate. */
function Expand({ rect, node, board, aspect, picker, onCancel, onRun, fail }: { rect: DOMRect; node: Node; board: string; aspect: number; model: string; picker: React.ReactNode; onCancel: () => void; onRun: (src: string, size: { w: number; h: number }) => void; fail: (t: string) => void }) {
  const [m, setM] = useState<Margins>({ l: 0.25, t: 0.25, r: 0.25, b: 0.25 });
  const [pick, setPick] = useState<string>("1.5x");
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const i = new Image();
    i.onload = () => setNat({ w: i.naturalWidth, h: i.naturalHeight });
    i.src = file(node.src!);
  }, [node.src]);
  const preset = (p: string) => {
    setPick(p);
    if (p === "Original") return setM({ l: 0, t: 0, r: 0, b: 0 });
    if (p.endsWith("x")) {
      const k = (Number(p.slice(0, -1)) - 1) / 2;
      return setM({ l: k, t: k, r: k, b: k });
    }
    const [a, b] = p.split(":").map(Number);
    const r = a / b;
    // the smallest frame of that shape that holds the picture
    if (aspect > r) {
      const hh = aspect / r; // frame height in picture heights
      setM({ l: 0, r: 0, t: (hh - 1) / 2, b: (hh - 1) / 2 });
    } else {
      const ww = r / aspect;
      setM({ t: 0, b: 0, l: (ww - 1) / 2, r: (ww - 1) / 2 });
    }
  };
  const size = nat ? { w: Math.round(nat.w * (1 + m.l + m.r)), h: Math.round(nat.h * (1 + m.t + m.b)) } : null;
  const handle = (dir: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const m0 = m;
    setPick("custom");
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / rect.width;
      const dy = (ev.clientY - y0) / rect.height;
      const n = { ...m0 };
      if (dir.includes("w")) n.l = clamp(m0.l - dx, 0, 2);
      if (dir.includes("e")) n.r = clamp(m0.r + dx, 0, 2);
      if (dir.includes("n")) n.t = clamp(m0.t - dy, 0, 2);
      if (dir.includes("s")) n.b = clamp(m0.b + dy, 0, 2);
      setM(n);
    };
    const up = () => (window.removeEventListener("pointermove", move), window.removeEventListener("pointerup", up));
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const go = async () => {
    if (!nat || !size) return;
    setBusy(true);
    try {
      const src = await marked(
        node.src!,
        board,
        "expand",
        (g, w, h, img) => {
          g.fillStyle = "#808080";
          g.fillRect(0, 0, w, h);
          g.drawImage(img, Math.round(nat.w * m.l), Math.round(nat.h * m.t), nat.w, nat.h);
        },
        size,
      );
      onRun(src, size);
    } catch (err) {
      fail(String((err as Error).message ?? err));
      setBusy(false);
    }
  };
  const fr = { left: rect.left - m.l * rect.width, top: rect.top - m.t * rect.height, width: rect.width * (1 + m.l + m.r), height: rect.height * (1 + m.t + m.b) };
  const barW = 520;
  return createPortal(
    <>
      <div className="pe-expand" style={fr}>
        <i className="pe-expand-pic" style={{ left: m.l * rect.width, top: m.t * rect.height, width: rect.width, height: rect.height }} />
        {["n", "s", "e", "w", "ne", "nw", "se", "sw"].map((d) => (
          <span key={d} className={`pe-h pe-h-${d}`} onPointerDown={handle(d)} />
        ))}
      </div>
      <div className="pe-ask pe-tool-bar" style={{ left: clamp(fr.left + fr.width / 2 - barW / 2, 8, window.innerWidth - barW - 8), top: Math.min(fr.top + fr.height + 12, window.innerHeight - 100), width: barW }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="pe-ask-chips">
          {EXPANDS.map((p) => (
            <button key={p} className={pick === p ? "on" : ""} onClick={() => preset(p)}>
              {p}
            </button>
          ))}
        </div>
        <div className="pe-ask-row">
          {size && nat ? (
            <span className="pe-wh">
              <input type="number" value={size.w} min={nat.w} aria-label="Width" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => {
                const w = Math.max(nat.w, Number(e.target.value) || nat.w);
                const extra = (w / nat.w - 1) / 2;
                setPick("custom");
                setM({ ...m, l: extra, r: extra });
              }} />
              ×
              <input type="number" value={size.h} min={nat.h} aria-label="Height" onKeyDown={(e) => e.stopPropagation()} onChange={(e) => {
                const h = Math.max(nat.h, Number(e.target.value) || nat.h);
                const extra = (h / nat.h - 1) / 2;
                setPick("custom");
                setM({ ...m, t: extra, b: extra });
              }} />
            </span>
          ) : null}
          <span className="pe-ask-gap" />
          {picker}
          <button className="pe-plain" onClick={onCancel}>
            Cancel
          </button>
          <button className="pe-go" disabled={busy || !size || (m.l + m.r + m.t + m.b < 0.001)} onClick={() => void go()}>
            {FI.spark}
            Generate
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
