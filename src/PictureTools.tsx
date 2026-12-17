import { useEffect, useRef, useState } from "react";
import { FI } from "./flowIcons";
import { modelOf } from "./make";
import { Pop } from "./Pop";
import { openPictureEditor } from "./PictureEditor";
import { filmPart, firstModel, UTILITY } from "./ports";
import { localFiles, SelectCanvas, softMask, type Sel } from "./smartSelect";
import type { Node } from "./types";

/**
 * The picture and clip tools in a selected node's toolbar (round 4, after CapCut, tighter). A picture: Edit ▾ (a grid
 * of tools, Entire picture or Select area), Remove background, Expand, Crop. A clip: Edit ▾ (the clip tools that make
 * sense on the board), Remove background (a cut-out), Open in the timeline. Every result is a new version of the node
 * (never a replace), or new nodes beside it for Separate layers and Animate. Local where it can be (Apple Vision's
 * subject lift, a canvas for Adjust and Crop); model tools only when ElevenLabs takes a model for them now.
 */

/** What a tool asks the board to do with its result. */
export type ToolAct =
  | { kind: "version"; src: string; note: string }
  | { kind: "model"; model: string; prompt: string; refs: string[]; note: string; own?: boolean; local?: { base: string; mask: string } }
  | { kind: "layers"; srcs: string[] }
  | { kind: "add"; what: "video-gen" | "edit-clip" | "extend-clip" | "upscale-clip" }
  | { kind: "cutout"; still?: boolean }
  | { kind: "duplicate" }
  | { kind: "download" }
  | { kind: "sound"; what: "describe" | "like" | "split" | "isolate" }
  | { kind: "prompt"; what: "copy" | "rewrite" | "picture" | "clip" }
  | { kind: "edit-clip"; what: "edit-clip" | "extend-clip" | "upscale-clip"; prompt: string }
  | { kind: "timeline" }
  | { kind: "replace" };

/**
 * A new node a tool fills (round 6, N9): made at once beside the original, wired from it, with the loading state on
 * it. `done` a file, `many` several (one node each), `model` a model run as its first version, `fail` takes it away.
 */
export type Spawned = { id: string; done: (src: string, cutout?: boolean, extra?: Partial<Node>) => void; many: (srcs: string[], cutout?: boolean) => void; model: (model: string, prompt: string, refs: string[], local?: { base: string; mask: string }) => void; fail: (msg: string) => void };
export type ToolsApi = { board: string; run: (a: ToolAct) => void; busy: (text: string | null) => void; fail: (text: string) => void; spawn?: (note: string) => Spawned };

const file = (p: string) => (p.startsWith("/") ? p : `/files/${p}`);
/** Edit-capable picture models, in order of preference (only those ElevenLabs takes now). */
export const EDITORS = ["gpt-image-2", "flux-1-kontext", "gemini-3-pro-image", "bytedance-seedream-5.5", "bytedance-seedream-5-pro", "gemini-3.1-flash-image", "gemini-2.5-flash-image"];
/** The models of a list ElevenLabs takes now, in its order. */
export const takenModels = (ids: readonly string[]) => ids.filter((id) => !!firstModel("image", [id]));
/**
 * The model a picture tool runs on (round 7, P2): the one last picked in any tool's model picker for that kind of tool
 * (kept on this Mac), else the first of the list ElevenLabs takes, as before.
 */
export const pickedModel = (key: string, ids: readonly string[]) => {
  const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(`shutta:model:${key}`);
  return saved && ids.includes(saved) && firstModel("image", [saved]) ? saved : firstModel("image", [...ids]);
};
export const editModel = () => pickedModel("edit", EDITORS);
/**
 * A tool's model picker (round 7, P2): the accepted models that can do it, the one in use shown by name. Picking one
 * keeps it as the default for that kind of tool.
 */
export function ModelPick({ tool, ids, value, onPick }: { tool: string; ids: readonly string[]; value?: string; onPick: (id: string) => void }) {
  const list = takenModels(ids);
  if (!value || !list.length) return null;
  return (
    <label className="fl-model-pick" data-tip="Model">
      <select
        value={value}
        aria-label="Model"
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          localStorage.setItem(`shutta:model:${tool}`, e.target.value);
          onPick(e.target.value);
        }}
      >
        {list.map((id) => (
          <option key={id} value={id}>
            {modelOf(id)?.name ?? id}
          </option>
        ))}
      </select>
    </label>
  );
}
/** A model picker's own state, starting on the tool's default. */
export function useModel(tool: string, ids: readonly string[]) {
  const [m, setM] = useState(() => pickedModel(tool, ids));
  return [m, setM] as const;
}

/** A picture loaded for drawing on a canvas. */
const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => ok(img);
    img.onerror = () => no(new Error("Could not read the picture."));
    img.src = file(src);
  });
async function bake(draw: (c: CanvasRenderingContext2D) => void, w: number, h: number, board: string, name: string): Promise<string> {
  const c = document.createElement("canvas");
  c.width = Math.round(w);
  c.height = Math.round(h);
  draw(c.getContext("2d")!);
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Could not save the picture."))), "image/png"));
  const r = await fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/edits`)}&name=${encodeURIComponent(`${name}-${Date.now().toString(36)}.png`)}`, { method: "POST", body: blob });
  if (!r.ok) throw new Error("Could not save the picture.");
  return ((await r.json()) as { path: string }).path;
}

type Adjust = { light: number; contrast: number; sat: number; warm: number };
const NEUTRAL: Adjust = { light: 0, contrast: 0, sat: 0, warm: 0 };
const filterOf = (a: Adjust) => `brightness(${1 + a.light / 100}) contrast(${1 + a.contrast / 100}) saturate(${1 + a.sat / 100}) sepia(${Math.max(0, a.warm) / 200}) hue-rotate(${Math.min(0, a.warm) / 4}deg)`;

const RATIOS: [string, number][] = [
  ["1:1", 1],
  ["16:9", 16 / 9],
  ["4:3", 4 / 3],
  ["9:16", 9 / 16],
  ["4:5", 4 / 5],
];

/** Separate layers (round 7, P4): a new layered node beside it (src/LayeredPicture.tsx). */
const separate = (api: ToolsApi, src: string) => void import("./LayeredPicture").then((m) => m.separateLayers(api, src));

/**
 * Edit on a clip's still (round 7, P1): the editor works on pictures, so the frame becomes a picture node beside the
 * clip, wired from it, and the editor opens on that.
 */
function editStill(api: ToolsApi, frame: string) {
  const h = api.spawn?.("Holding the frame");
  if (!h) return;
  h.done(frame);
  let tries = 0;
  const open = () => {
    const card = document.querySelector(`.world [data-id="${CSS.escape(h.id)}"] img`);
    if (card) return openPictureEditor(h.id);
    if (++tries < 40) window.setTimeout(open, 100);
  };
  window.setTimeout(open, 100);
}

/**
 * Where a tool's result goes: a new version of the picture, or (a clip's still, round 6 N10: `fresh`) a new picture
 * node beside it, wired from it, loading at once.
 */
export type Give = (note: string, r: { src: string } | { model: string; prompt: string; refs: string[] }) => void;
export const giver =
  (api: ToolsApi, fresh: boolean): Give =>
  (note, r) => {
    // round 7 (P3): every AI result is a new node beside the original; only local edits (crop, adjust) are versions
    if ((fresh || "model" in r) && api.spawn) {
      const h = api.spawn(note);
      if ("src" in r) h.done(r.src);
      else h.model(r.model, r.prompt, r.refs);
      return;
    }
    api.run("src" in r ? { kind: "version", src: r.src, note } : { kind: "model", ...r, note });
  };

/**
 * Remove background (round 6, N9): a NEW picture beside it at once, loading; the original never shows a state. Apple
 * Vision's subject lift, else the model when ElevenLabs takes one. Returns the new node's id (when it spawned one).
 */
export async function removeBackground(api: ToolsApi, src: string, bgModel = pickedModel("background", UTILITY.removeBackground)): Promise<string | undefined> {
  const h = api.spawn?.("Removing the background");
  if (!h) api.busy("Removing the background...");
  try {
    const r = await fetch("/api/lift", { method: "POST", body: JSON.stringify({ board: api.board, src }) });
    const d = (await r.json()) as { srcs?: string[]; error?: string };
    if (!r.ok || !d.srcs?.[0]) throw new Error(d.error ?? "No subject found.");
    if (h) h.done(d.srcs[0], true);
    else api.run({ kind: "version", src: d.srcs[0], note: "Background removed" });
  } catch (err) {
    // no Swift tools or no subject: the model does it, when ElevenLabs takes one
    if (bgModel) h ? h.model(bgModel, "", [src]) : api.run({ kind: "model", model: bgModel, prompt: "", refs: [src], note: "Background removed" });
    else if (h) h.fail(String((err as Error).message ?? err));
    else api.fail(String((err as Error).message ?? err));
  } finally {
    if (!h) api.busy(null);
  }
  return h?.id;
}

type PicKey = "expand" | "crop" | "adjust" | "angle" | "recolor" | "text" | "up";
export const PROMPTED: Record<"angle" | "recolor" | "text", { name: string; prompt: string }> = {
  angle: { name: "New angle", prompt: "The same scene and subject from a new camera angle: " },
  recolor: { name: "Recolor", prompt: "Recolor it, keeping everything else the same: " },
  text: { name: "Change the words", prompt: "Change the words written in the picture, same font and place: " },
};

/**
 * The picture tools (round 5, after CapCut, every tool at hand, grouped tightly): Edit (the picture editor panel),
 * then cut-outs (Remove background, Expand, Separate layers, Upscale), AI changes (New angle, Recolor, Edit text),
 * local ones (Adjust, Crop), and Animate and Duplicate. Download, delete and ⋯ follow in the toolbar.
 */
export function PictureTools({ node, api, src: from, fresh = false }: { node: Node; api: ToolsApi; src?: string; fresh?: boolean }) {
  const [open, setOpen] = useState<{ key: PicKey; at: DOMRect } | null>(null);
  const toggle = (key: PicKey) => (e: React.MouseEvent) => setOpen(open?.key === key ? null : { key, at: e.currentTarget.getBoundingClientRect() });
  const src = from ?? node.src!;
  const give = giver(api, fresh);
  const ed = editModel();
  const up = pickedModel("upscale", UTILITY.upscalePicture);
  const bgModel = pickedModel("background", UTILITY.removeBackground);
  const removeBg = () => removeBackground(api, src, bgModel);
  const ic = (key: string, tip: string, icon: React.ReactNode, go: (e: React.MouseEvent) => void, on = false) => (
    <button key={key} className={`fl-tb-ic${on ? " on" : ""}`} data-tip={tip} aria-label={tip} onClick={go}>
      {icon}
    </button>
  );
  const close = () => setOpen(null);
  return (
    <>
      <button className="fl-tb-txt" data-tip="Edit the picture  (the picture editor)" onClick={() => (node.type === "image" ? openPictureEditor(node.id) : editStill(api, src))}>
        {FI.edit}
        Edit
      </button>
      <i className="fl-tb-sep" />
      {ic("bg", "Remove background", FI.cutout, () => void removeBg())}
      {ed ? ic("expand", "Expand", FI.extend, toggle("expand"), open?.key === "expand") : null}
      {ic("layers", "Separate layers", FI.layers, () => void separate(api, src))}
      {up ? ic("up", "Upscale", FI.upscale, toggle("up"), open?.key === "up") : null}
      {ed ? (
        <>
          <i className="fl-tb-sep" />
          {ic("angle", "New angle", FI.angle, toggle("angle"), open?.key === "angle")}
          {ic("recolor", "Recolor", FI.recolor, toggle("recolor"), open?.key === "recolor")}
          {ic("text", "Change the words: rewrite the text written in the picture, same font and place", FI.editText, toggle("text"), open?.key === "text")}
        </>
      ) : null}
      <i className="fl-tb-sep" />
      {/* round 8: a picture's Adjust is the editor's own (live on the card, kept as edits); a clip's still bakes one */}
      {ic("adjust", "Adjust", FI.adjust, node.type === "image" && !fresh ? () => openPictureEditor(node.id) : toggle("adjust"), open?.key === "adjust")}
      {ic("crop", "Crop", FI.crop, toggle("crop"), open?.key === "crop")}
      <i className="fl-tb-sep" />
      {ic("animate", "Animate: make a clip from it", FI.animate, () => api.run({ kind: "add", what: "video-gen" }))}
      {ic("dup", "Duplicate  ⌘D", FI.duplicate, () => api.run({ kind: "duplicate" }))}
      {open && (open.key === "adjust" || open.key === "angle" || open.key === "recolor" || open.key === "text") ? (
        <Pop at={open.at} onClose={close} keep=".fl-tb-ic" className="menu fl-menu fl-tools-pop">
          <EditGrid key={open.key} src={src} give={give} fresh={fresh} api={api} close={close} removeBg={() => (close(), void removeBg())} expand={() => setOpen({ key: "expand", at: open.at })} start={open.key === "adjust" ? "adjust" : PROMPTED[open.key]} />
        </Pop>
      ) : null}
      {open?.key === "up" && up ? (
        <Pop at={open.at} onClose={close} keep=".fl-tb-ic" className="menu fl-menu fl-tools-pop">
          <OneRun name="Upscale" tool="upscale" ids={UTILITY.upscalePicture} go={(m) => (close(), give("Upscaled", { model: m, prompt: "", refs: [src] }))} />
        </Pop>
      ) : null}
      {open?.key === "expand" && ed ? (
        <Pop at={open.at} onClose={close} keep=".fl-tb-ic" className="menu fl-menu fl-tools-pop">
          <ExpandPanel src={src} give={give} api={api} model={ed} close={close} />
        </Pop>
      ) : null}
      {open?.key === "crop" ? (
        <Pop at={open.at} onClose={close} keep=".fl-tb-ic" className="menu fl-menu">
          {RATIOS.map(([name, r]) => (
            <button
              key={name}
              onClick={async () => {
                close();
                try {
                  const img = await load(src);
                  const W = img.naturalWidth;
                  const H = img.naturalHeight;
                  const w = Math.min(W, H * r);
                  const h = w / r;
                  const out = await bake((c) => c.drawImage(img, (W - w) / 2, (H - h) / 2, w, h, 0, 0, w, h), w, h, api.board, "crop");
                  give(`Cropped to ${name}`, { src: out });
                } catch (err) {
                  api.fail(String((err as Error).message ?? err));
                }
              }}
            >
              <span className="fl-add-name">{name}</span>
            </button>
          ))}
        </Pop>
      ) : null}
    </>
  );
}

/** The Edit grid: Entire picture or Select (smart select, round 6), the tools, and what a model tool needs said. */
function EditGrid({ src, give, fresh, api, close, removeBg, expand, start }: { src: string; give: Give; fresh: boolean; api: ToolsApi; close: () => void; removeBg: () => void; expand: () => void; start?: "adjust" | { name: string; prompt: string } }) {
  const [ed, setEd] = useModel("edit", EDITORS);
  const up = pickedModel("upscale", UTILITY.upscalePicture);
  const [area, setArea] = useState(false);
  const [box, setBox] = useState<Sel | null>(null);
  const [tool, setTool] = useState<null | "adjust" | { name: string; prompt: string }>(start ?? null);
  const [adj, setAdj] = useState<Adjust>(NEUTRAL);
  const [said, setSaid] = useState("");
  const tools: { id: string; name: string; icon: React.ReactNode; go: () => void; ok: boolean }[] = [
    { id: "adjust", name: "Adjust", icon: FI.edit, ok: true, go: () => setTool("adjust") },
    { id: "bg", name: "Remove background", icon: FI.cutout, ok: true, go: removeBg },
    { id: "up", name: "Upscale", icon: FI.upscale, ok: !!up, go: () => (close(), give("Upscaled", { model: up!, prompt: "", refs: [src] })) },
    { id: "angle", name: "New angle", icon: FI.replace, ok: !!ed, go: () => (setTool({ name: "New angle", prompt: "The same scene and subject from a new camera angle: " }), setSaid("")) },
    { id: "recolor", name: "Recolor", icon: FI.swatch, ok: !!ed, go: () => (setTool({ name: "Recolor", prompt: "Recolor it, keeping everything else the same: " }), setSaid("")) },
    { id: "text", name: "Change the words", icon: FI.text, ok: !!ed, go: () => (setTool(PROMPTED.text), setSaid("")) },
    {
      id: "layers",
      name: "Separate layers",
      icon: FI.grid,
      ok: true,
      go: () => (close(), void separate(api, src)),
    },
    { id: "expand", name: "Expand", icon: FI.extend, ok: !!ed, go: expand },
    { id: "animate", name: "Animate", icon: FI.videoGen, ok: true, go: () => (close(), api.run({ kind: "add", what: "video-gen" })) },
    { id: "replace", name: "Replace file", icon: FI.upload, ok: !fresh, go: () => (close(), api.run({ kind: "replace" })) },
  ];
  const runModel = async () => {
    if (!ed || !tool || tool === "adjust") return;
    const refs = [src];
    let prompt = `${tool.prompt}${said.trim()}`;
    // Select: the picture with the selection painted red goes along, and only that area comes back (round 6)
    let local: { base: string; mask: string } | undefined;
    if (area && box) {
      try {
        const f = await localFiles(api.board, src, box);
        refs.push(f.marked);
        local = { base: src, mask: f.mask };
        prompt += " Change only what is painted red in the second picture; keep everything else exactly as it is, and leave no red in the result.";
      } catch (err) {
        return api.fail(String((err as Error).message ?? err));
      }
    }
    close();
    // round 7 (P3): a new node beside it, wired from it, loading at once
    if (api.spawn) return api.spawn(tool.name).model(ed, prompt, refs, local);
    api.run({ kind: "model", model: ed, prompt, refs, note: tool.name, ...(local ? { local } : {}) });
  };
  const bakeAdjust = async () => {
    try {
      const img = await load(src);
      const W = img.naturalWidth;
      const H = img.naturalHeight;
      const out = await bake(
        (c) => {
          // Select: the look only on the selection, its edge soft
          if (area && box) {
            c.drawImage(img, 0, 0);
            const t = document.createElement("canvas");
            t.width = W;
            t.height = H;
            const tg = t.getContext("2d")!;
            tg.filter = filterOf(adj);
            tg.drawImage(img, 0, 0);
            tg.filter = "none";
            tg.globalCompositeOperation = "destination-in";
            tg.drawImage(softMask(box, W, H, 0, Math.max(1, Math.round(Math.max(W, H) / 800)), true), 0, 0);
            c.drawImage(t, 0, 0);
            return;
          }
          c.filter = filterOf(adj);
          c.drawImage(img, 0, 0);
        },
        W,
        H,
        api.board,
        "adjust",
      );
      close();
      give("Adjusted", { src: out });
    } catch (err) {
      api.fail(String((err as Error).message ?? err));
    }
  };
  return (
    <div className="fl-edit" onPointerDown={(e) => e.stopPropagation()}>
      <div className="fl-seg">
        <button className={area ? "" : "on"} onClick={() => setArea(false)}>
          Entire picture
        </button>
        <button className={area ? "on" : ""} onClick={() => setArea(true)} data-tip="Click or brush over a thing to pick it">
          Select
        </button>
      </div>
      {area || tool === "adjust" ? <AreaPick board={api.board} src={src} sel={area ? box : null} onSel={area ? setBox : undefined} filter={tool === "adjust" ? filterOf(adj) : undefined} fail={api.fail} /> : null}
      {tool === "adjust" ? (
        <div className="fl-adj">
          {(
            [
              ["light", "Light"],
              ["contrast", "Contrast"],
              ["sat", "Saturation"],
              ["warm", "Warmth"],
            ] as [keyof Adjust, string][]
          ).map(([k, name]) => (
            <label key={k}>
              <span>{name}</span>
              <input type="range" min={-100} max={100} value={adj[k]} onChange={(e) => setAdj({ ...adj, [k]: Number(e.target.value) })} onDoubleClick={() => setAdj({ ...adj, [k]: 0 })} />
            </label>
          ))}
          <div className="fl-edit-row">
            <button onClick={() => (start ? close() : setTool(null))}>{start ? "Cancel" : "Back"}</button>
            <button className="fl-go" onClick={() => void bakeAdjust()}>
              Apply as a new version
            </button>
          </div>
        </div>
      ) : tool ? (
        <div className="fl-adj">
          <input autoFocus className="fl-edit-say" placeholder={`${tool.name}: describe it`} value={said} onChange={(e) => setSaid(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === "Enter" && void runModel())} />
          <div className="fl-edit-row">
            <button onClick={() => (start ? close() : setTool(null))}>{start ? "Cancel" : "Back"}</button>
            <ModelPick tool="edit" ids={EDITORS} value={ed} onPick={setEd} />
            <button className="fl-go" disabled={area && !box} onClick={() => void runModel()}>
              Generate
            </button>
          </div>
        </div>
      ) : (
        <div className="fl-grid">
          {tools
            .filter((t) => t.ok)
            .map((t) => (
              <button key={t.id} onClick={t.go}>
                {t.icon}
                <span>{t.name}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

/** The picture small, smart select on it (click or brush over a thing, round 6), and the Adjust look on it live. */
function AreaPick({ board, src, sel, onSel, filter, fail }: { board: string; src: string; sel: Sel | null; onSel?: (s: Sel | null) => void; filter?: string; fail: (t: string) => void }) {
  const [aspect, setAspect] = useState<number | null>(null);
  const [finding, setFinding] = useState(false);
  return (
    <div className={`fl-area${onSel ? " picking" : ""}`}>
      <div className="fl-area-pic" style={aspect ? { aspectRatio: String(aspect), width: `min(100%, ${Math.round(200 * aspect)}px)` } : undefined}>
        <img src={`${file(src)}?w=640`} alt="" draggable={false} style={filter ? { filter } : undefined} onLoad={(e) => setAspect(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight))} />
        {onSel && aspect ? <SelectCanvas board={board} src={src} aspect={aspect} sel={sel} onSel={onSel} brush={0.05} onBusy={setFinding} onFail={fail} /> : null}
      </div>
      {onSel && !sel ? <span>{finding ? "Finding things..." : "Click or brush over a thing"}</span> : null}
    </div>
  );
}

/** Expand (after CapCut): a preview of the larger frame, a size, Generate. The picture sits in the middle of it. */
function ExpandPanel({ src, give, api, model: first, close }: { src: string; give: Give; api: ToolsApi; model: string; close: () => void }) {
  const [model, setModel] = useState(first);
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [pick, setPick] = useState<string>("1.5x");
  const [custom, setCustom] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    void load(src).then((i) => setNat({ w: i.naturalWidth, h: i.naturalHeight }));
  }, [src]);
  if (!nat) return <div className="fl-edit">Loading...</div>;
  const size = (() => {
    if (pick === "custom" && custom) return custom;
    const k = Number(pick.replace("x", ""));
    if (pick.endsWith("x")) return { w: Math.round(nat.w * k), h: Math.round(nat.h * k) };
    const r = RATIOS.find(([n]) => n === pick)?.[1] ?? 1;
    // the smallest frame of that shape that holds the picture
    return nat.w / nat.h > r ? { w: nat.w, h: Math.round(nat.w / r) } : { w: Math.round(nat.h * r), h: nat.h };
  })();
  const scale = 220 / Math.max(size.w, size.h);
  const go = async () => {
    try {
      const img = await load(src);
      const out = await bake(
        (c) => {
          c.fillStyle = "#808080";
          c.fillRect(0, 0, size.w, size.h);
          c.drawImage(img, (size.w - nat.w) / 2, (size.h - nat.h) / 2);
        },
        size.w,
        size.h,
        api.board,
        "expand",
      );
      close();
      give(`Expanded to ${size.w}×${size.h}`, { model, prompt: "Extend this picture outward to fill the whole frame: continue the scene naturally into the grey border, same light, lens and style; keep the original picture in the middle exactly as it is.", refs: [out] });
    } catch (err) {
      api.fail(String((err as Error).message ?? err));
    }
  };
  return (
    <div className="fl-edit" onPointerDown={(e) => e.stopPropagation()}>
      <div className="fl-expand-prev" style={{ width: size.w * scale, height: size.h * scale }}>
        <img src={`${file(src)}?w=480`} alt="" draggable={false} style={{ width: nat.w * scale, height: nat.h * scale }} />
      </div>
      <div className="fl-chips">
        {["1.5x", "2x", "3x", "1:1", "16:9", "4:3", "9:16"].map((k) => (
          <button key={k} className={pick === k ? "on" : ""} onClick={() => setPick(k)}>
            {k}
          </button>
        ))}
        <button className={pick === "custom" ? "on" : ""} onClick={() => (setPick("custom"), setCustom(custom ?? size))}>
          Custom
        </button>
      </div>
      {pick === "custom" && custom ? (
        <div className="fl-custom">
          <input type="number" value={custom.w} min={nat.w} onChange={(e) => setCustom({ ...custom, w: Math.max(nat.w, Number(e.target.value) || nat.w) })} onKeyDown={(e) => e.stopPropagation()} />
          ×
          <input type="number" value={custom.h} min={nat.h} onChange={(e) => setCustom({ ...custom, h: Math.max(nat.h, Number(e.target.value) || nat.h) })} onKeyDown={(e) => e.stopPropagation()} />
        </div>
      ) : null}
      <div className="fl-edit-row">
        <small>
          {size.w} × {size.h}
        </small>
        <ModelPick tool="edit" ids={EDITORS} value={model} onPick={setModel} />
        <button className="fl-go" onClick={() => void go()}>
          Generate
        </button>
      </div>
    </div>
  );
}

/**
 * The clip tools (round 5, the Studio's AI tools where they make sense on the board): Edit with words, New angle,
 * Camera move, Extend, Upscale, Remove background (a cut-out clip; on the Picture tab a cut-out picture of its still),
 * Open in the timeline, Duplicate. Download, delete and ⋯ follow in the toolbar.
 */
export function ClipTools({ node, api }: { node: Node; api: ToolsApi }) {
  const part = filmPart(node);
  const ed = !!firstModel("video", [...UTILITY.editClip]);
  const ext = !!firstModel("video", [...UTILITY.extendClip]);
  const up = !!firstModel("video", [...UTILITY.upscaleClip]);
  const onPicture = node.view === "picture";
  const ic = (key: string, tip: string, icon: React.ReactNode, go: () => void) => (
    <button key={key} className="fl-tb-ic" data-tip={tip} aria-label={tip} onClick={go}>
      {icon}
    </button>
  );
  return (
    <>
      {node.type === "image" && !part ? null : (
        <button className="fl-tb-txt" data-tip="Open in the timeline" onClick={() => api.run({ kind: "timeline" })}>
          {FI.film}
          Timeline
        </button>
      )}
      <i className="fl-tb-sep" />
      {ic("bg", onPicture ? "Remove background (the still)" : "Remove background (a cut-out clip)", FI.cutout, () => api.run({ kind: "cutout", still: onPicture }))}
      {ed ? ic("edit", "Edit with words", FI.edit, () => api.run({ kind: "edit-clip", what: "edit-clip", prompt: "" })) : null}
      {ed ? ic("angle", "New angle", FI.angle, () => api.run({ kind: "edit-clip", what: "edit-clip", prompt: "The same moment filmed from a new camera angle: " })) : null}
      {ed ? ic("move", "Camera move", FI.move, () => api.run({ kind: "edit-clip", what: "edit-clip", prompt: "The same shot with this camera move: slow push in" })) : null}
      {ext ? ic("extend", "Extend", FI.extend, () => api.run({ kind: "add", what: "extend-clip" })) : null}
      {up ? ic("up", "Upscale", FI.upscale, () => api.run({ kind: "add", what: "upscale-clip" })) : null}
      <i className="fl-tb-sep" />
      {ic("dup", "Duplicate  ⌘D", FI.duplicate, () => api.run({ kind: "duplicate" }))}
      {node.type === "video" ? ic("replace", "Replace file", FI.upload, () => api.run({ kind: "replace" })) : null}
    </>
  );
}

/**
 * A clip's Picture tab (round 6, N10): its still gets every tool a picture has (Edit, Remove background, Expand,
 * Separate layers, Upscale, New angle, Recolor, Edit text, Adjust, Crop, Animate), working on that frame (held as a
 * picture once, `/api/studio/freeze`); every result is a new picture node wired from it.
 */
export function StillTools({ node, api }: { node: Node; api: ToolsApi }) {
  const part = filmPart(node);
  const t = part ? (node.still ?? (node.type === "video" ? 0.1 : part.from)) : 0;
  const [frame, setFrame] = useState<string | null>(null);
  useEffect(() => {
    if (!part) return;
    let live = true;
    setFrame(null);
    void fetch("/api/studio/freeze", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ src: part.film, t }) })
      .then((r) => r.json())
      .then((d: { src?: string }) => live && d.src && setFrame(d.src))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [part?.film, t]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!frame)
    return (
      <button className="fl-tb-txt" data-tip="Edit the picture  (the picture editor)" disabled={node.type !== "image"} onClick={() => openPictureEditor(node.id)}>
        {FI.edit}
        Edit
      </button>
    );
  return <PictureTools node={node} api={api} src={frame} fresh />;
}

/** The Sound tab (round 5): sound tools only, never Remove background. */
export function SoundTools({ node, api }: { node: Node; api: ToolsApi }) {
  const clip = node.type !== "audio";
  const ic = (key: string, tip: string, icon: React.ReactNode, go: () => void) => (
    <button key={key} className="fl-tb-ic" data-tip={tip} aria-label={tip} onClick={go}>
      {icon}
    </button>
  );
  return (
    <>
      {clip ? ic("split", "Split into its parts: a sound node per stem", FI.layers, () => api.run({ kind: "sound", what: "split" })) : null}
      {ic("isolate", "Isolate a sound (in the timeline)", FI.mic, () => api.run({ kind: "sound", what: "isolate" }))}
      {node.type === "audio" && !node.say ? ic("describe", "Describe this sound", FI.text, () => api.run({ kind: "sound", what: "describe" })) : null}
      {ic("like", "Make a sound like this", FI.spark, () => api.run({ kind: "sound", what: "like" }))}
    </>
  );
}

/** The Prompt tab (round 5): the text: copy it, rewrite it with Claude, use it for a new picture or clip. */
export function PromptTools({ api }: { api: ToolsApi }) {
  const ic = (key: string, tip: string, icon: React.ReactNode, go: () => void) => (
    <button key={key} className="fl-tb-ic" data-tip={tip} aria-label={tip} onClick={go}>
      {icon}
    </button>
  );
  return (
    <>
      {ic("copy", "Copy the text", FI.duplicate, () => api.run({ kind: "prompt", what: "copy" }))}
      {ic("rewrite", "Rewrite with Claude", FI.claude, () => api.run({ kind: "prompt", what: "rewrite" }))}
      <i className="fl-tb-sep" />
      {ic("pic", "Use as the prompt of a new picture", FI.imageGen, () => api.run({ kind: "prompt", what: "picture" }))}
      {ic("clip", "Use as the prompt of a new clip", FI.videoGen, () => api.run({ kind: "prompt", what: "clip" }))}
    </>
  );
}

/** A one-step model tool (round 7, P2: Upscale): its model picker and Generate. */
export function OneRun({ name, tool, ids, go }: { name: string; tool: string; ids: readonly string[]; go: (model: string) => void }) {
  const [m, setM] = useModel(tool, ids);
  if (!m) return null;
  return (
    <div className="fl-edit" onPointerDown={(e) => e.stopPropagation()}>
      <div className="fl-edit-row">
        <small>{name}</small>
        <ModelPick tool={tool} ids={ids} value={m} onPick={setM} />
        <button className="fl-go" onClick={() => go(m)}>
          Generate
        </button>
      </div>
    </div>
  );
}
