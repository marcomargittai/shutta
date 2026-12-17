import type React from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { MODELS } from "../make";
import { srcAt } from "../../electron/warp.mjs";
import { aiPlan, aiRangeOpen, aiState, closeAiRange, ModelChip, runAi, setAi, startAiRange, useAiRange, useCost } from "./AiRange";
import { editShown, showEdit } from "./aiLayer";
import type { Engine } from "./engine";
import type { MakeApi } from "./Make";
import { end, fileUrl, speedOf, type Clip } from "./model";
import { closePick, pickOpen, SmartTools } from "./SmartTools";
import "./smart.css";
import { editModels } from "./smart";

/**
 * The clip panel's AI Tools tab (round 3, after Higgsfield's Editing Room): a grid of tool tiles, only the tools that
 * can run here (a model ElevenLabs takes on this key, or a local path). Each opens one page: what it does, the edit's
 * versions, reference pictures (a frame, a person, the brush), the prompt, quality, how many versions and Generate
 * with its cost when known. The back arrow returns to the grid. The Brush paints over the picture in the viewer.
 * The Edits list in the top bar (EditsButton) is the one place for every AI edit in the cut and its versions.
 */

type ToolId = "prompt" | "swap" | "angle" | "restyle" | "remove" | "move" | "relight" | "upscale" | "smooth" | "lipsync" | "track";
type Tool = { id: ToolId; name: string; does: string; icon: string; prompt?: string; ai?: boolean; whole?: boolean; person?: boolean };
const TOOLS: Tool[] = [
  { id: "prompt", name: "Edit with prompt", does: "Change a part of the clip by describing it, or paint what to change", icon: "wand", ai: true },
  { id: "swap", name: "Swap person", does: "Put the person from a picture in their place, same moves", icon: "person", ai: true, person: true, prompt: "Replace the person in the video with the person in the reference picture. Keep the motion, timing, framing and everything else the same." },
  { id: "angle", name: "New angle", does: "The same moment filmed from another camera angle", icon: "angle", ai: true, prompt: "The same moment filmed from a new camera angle: " },
  { id: "restyle", name: "Restyle", does: "The same shot in another look: a film stock, a painting, a time of day", icon: "wand", ai: true, whole: true, prompt: "The same shot, same motion and framing, restyled as: " },
  { id: "remove", name: "Remove", does: "Take something out of the shot; the rest stays as it is", icon: "trash", ai: true, prompt: "Remove this from the video and fill in the background, keep everything else the same: " },
  { id: "move", name: "Camera move", does: "Add a camera move to the shot", icon: "move", ai: true, whole: true, prompt: "The same shot with this camera move: slow push in" },
  { id: "relight", name: "Relight", does: "Light from one side, live; or describe the light", icon: "sun" },
  { id: "upscale", name: "Upscale", does: "A sharper, bigger copy of the clip", icon: "expand" },
  { id: "smooth", name: "Smooth motion", does: "New frames in between for slow motion", icon: "speed" },
  { id: "lipsync", name: "Lip sync", does: "Match the mouth to new words", icon: "voice" },
  { id: "track", name: "Track", does: "Follow a subject; a text or layer follows it", icon: "target" },
];
/** Which tools can run for this clip now. */
function available(c: Clip) {
  const edit = editModels().length > 0;
  const has = (re: RegExp) => MODELS.video.some((m) => re.test(m.id));
  const pic = c.kind === "video" && !c.alpha;
  return TOOLS.filter((t) => {
    if (!pic) return false;
    if (t.ai) return edit;
    if (t.id === "upscale") return has(/upscale/);
    if (t.id === "lipsync") return has(/lipsync/);
    if (t.id === "smooth") return speedOf(c) < 0.999 && !c.curve;
    return true;
  });
}

let open: ToolId | null = null;
const subs = new Set<() => void>();
const setOpen = (t: ToolId | null) => ((open = t), subs.forEach((f) => f()));
const useOpen = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => open);

type RowProps = { icon: string; title: string; sub: string; run: (e: React.MouseEvent) => void; off?: boolean };
type SliderProps = { label: string; value: number; min: number; max: number; step?: number; def?: number; fmt?: (v: number) => string; onLive: (v: number) => void; onDone: (reset?: boolean) => void };
type Props = { eng: Engine; c: Clip; api?: MakeApi; board: string; cut: string; toast: (t: string) => void; Row: (p: RowProps) => React.ReactElement; Slider: (p: SliderProps) => React.ReactElement; Icon: React.ComponentType<{ n: string }> };

/** The grid, or the open tool's page. */
export function AiTools(p: Props) {
  const t = useOpen();
  const tools = available(p.c);
  // an AI edit layer opens on its own tool's page (its versions, Make again)
  const tool = TOOLS.find((x) => x.id === t) ?? (p.c.ai ? TOOLS.find((x) => x.name === p.c.ai!.tool) ?? TOOLS[0] : null);
  if (tool) return <ToolPage {...p} tool={tool} />;
  if (!tools.length) return null;
  return (
    <>
      <div className="el-label">AI tools</div>
      <div className="ait-grid">
        {tools.map((x) => (
          <button
            key={x.id}
            className="ait-tile"
            onClick={() => {
              setOpen(x.id);
              if (x.ai) startAiRange(p.eng, p.c, x.prompt ?? "", { tool: x.name, whole: x.whole, panel: true });
            }}
            title={x.does}
          >
            <span className="ait-ic">
              <p.Icon n={x.icon} />
            </span>
            <span className="ait-n">{x.name}</span>
          </button>
        ))}
      </div>
    </>
  );
}

function ToolPage({ eng, c, api, board, cut, toast, Row, Slider, Icon, tool }: Props & { tool: Tool }) {
  const st = useAiRange();
  const cost = useCost(eng, st);
  const back = () => (setOpen(null), setAi(null), c.ai && eng.select([]));
  // the AI form belongs to this clip (or, for an edit layer, to the clip under it)
  const mine = st && (st.clip === c.id || st.clip === c.ai?.of);
  useEffect(() => {
    if (tool.ai && !mine && !c.ai) startAiRange(eng, c, tool.prompt ?? "", { tool: tool.name, whole: tool.whole, panel: true });
  }, [c.id]); // eslint-disable-line
  const pl = st && mine ? aiPlan(eng, st) : null;
  const res = pl?.m.params?.find((x) => x.name === "resolution");
  const versions = c.ai ? (c.alts?.length ? c.alts : [c]) : [];
  const addFrame = async () => {
    const src = eng.clip(st!.clip);
    if (!src) return;
    const t = srcAt(src, Math.min(src.dur, Math.max(0, eng.head - src.start)));
    const r = await fetch("/api/still", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ film: src.film, t }) });
    const j = (await r.json().catch(() => ({}))) as { src?: string; error?: string };
    if (!j.src) return toast(j.error ?? "Could not grab that frame");
    setAi({ ...st!, refs: [...(st!.refs ?? []), j.src].slice(0, 4) });
  };
  const addFile = () => {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "image/*";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const r = await fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/ai`)}&name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "x-film-board": "1" }, body: f });
      const j = (await r.json().catch(() => ({}))) as { path?: string };
      const now = aiState();
      if (j.path && now) setAi({ ...now, refs: [...(now.refs ?? []), j.path].slice(0, 4) });
    };
    inp.click();
  };
  return (
    <div className="ait-page">
      <div className="ait-head">
        <button className="el-ib" onClick={back} title="All AI tools" aria-label="Back to all AI tools">
          <Icon n="prev" />
        </button>
        <b>{tool.name}</b>
      </div>
      <p className="sm-sub">{tool.does}</p>
      {c.ai ? (
        <>
          <div className="el-label">Versions</div>
          <div className="sm-vers" role="list">
            {versions.map((v, i) => {
              const on = i === (c.pick ?? 0);
              return (
                <div key={i} className={`sm-ver${on ? " on" : ""}`} role="listitem">
                  <span className="sm-n">{i + 1}</span>
                  <span className="sm-vname">{on ? "In the cut" : v.name}</span>
                  {on ? null : (
                    <button className="el-btn small" onClick={() => eng.flipAlt(c.id, ((i - (c.pick ?? 0) + versions.length) % versions.length === 1 ? 1 : -1) as 1 | -1)}>
                      Use this one
                    </button>
                  )}
                  <a className="el-ib" href={fileUrl(v.src)} download title="Download this version" aria-label="Download this version">
                    <Icon n="download" />
                  </a>
                </div>
              );
            })}
          </div>
          <div className="sm-follow">
            <button className="el-btn small" onClick={() => startAiRange(eng, c, "", { panel: true })} disabled={!editModels().length}>
              Make again
            </button>
            <button className="el-btn small" onClick={() => showEdit(eng, c, !editShown(eng, c))} title="Hold \ to see the clip under it">
              {editShown(eng, c) ? "Hide it" : "Show it"}
            </button>
          </div>
        </>
      ) : null}
      {!tool.ai ? <SmartTools eng={eng} c={c} Row={Row} Slider={Slider} toast={toast} only={tool.id === "relight" ? "relight" : tool.id === "smooth" ? "smooth" : tool.id === "track" ? "track" : undefined} /> : null}
      {tool.id === "upscale" || tool.id === "lipsync" ? <p className="sm-sub">Not wired up yet: no model for it is on your ElevenLabs key.</p> : null}
      {tool.ai && st && mine && pl ? (
        <div className="ait-form" onKeyDown={(ev) => ev.stopPropagation()}>
          <div className="el-label">Part to change</div>
          <p className="sm-sub">
            {stamp(st.a - pl.c.start)} to {stamp(st.b - pl.c.start)} · drag the handles on the clip in the timeline
          </p>
          {pl.picRole ? (
            <>
              <div className="el-label">{tool.person ? "The person to put in" : "Reference pictures"}</div>
              <div className="ait-refs">
                {(st.refs ?? []).map((r, i) => (
                  <button key={r + i} className="ait-ref" style={{ backgroundImage: `url(${fileUrl(r)}?w=200)` }} onClick={() => setAi({ ...st, refs: st.refs!.filter((_, j) => j !== i) })} title="Click to take it out" aria-label="Take this picture out" />
                ))}
                {(st.refs ?? []).length < 4 ? (
                  <>
                    <button className="ait-ref add" onClick={() => void addFrame()} title="The frame at the playhead">
                      <Icon n="image" />
                      <small>Frame</small>
                    </button>
                    <button className="ait-ref add" onClick={addFile} title="A picture from this Mac">
                      <Icon n="upload" />
                      <small>Picture</small>
                    </button>
                    {tool.id === "prompt" ? (
                      <button className={`ait-ref add${brushOn() ? " on" : ""}`} onClick={() => startBrush()} title="Paint over the picture what to change">
                        <Icon n="brush" />
                        <small>Brush</small>
                      </button>
                    ) : null}
                  </>
                ) : null}
              </div>
            </>
          ) : null}
          <div className="el-label">Prompt</div>
          <textarea className="ait-prompt" value={st.prompt} placeholder="Describe your change" rows={3} onChange={(ev) => setAi({ ...st, prompt: ev.target.value })} disabled={!!st.busy} aria-label="Describe your change" />
          <div className="ait-props">
            <ModelChip st={st} />
            {res?.options?.length ? (
              <label className="ai-model" title="Quality">
                <select value={String(st.res ?? pl.params.resolution ?? res.default ?? res.options[0])} onChange={(ev) => setAi({ ...st, res: ev.target.value })} aria-label="Quality">
                  {res.options.map((o) => (
                    <option key={String(o)} value={String(o)}>
                      {String(o)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="ai-model" title="How many versions one Generate makes">
              <select value={st.count ?? 1} onChange={(ev) => setAi({ ...st, count: Number(ev.target.value) })} aria-label="Versions">
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "1 version" : `${n} versions`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button className="el-btn primary ait-go" onClick={() => void runAi(eng, api, board, cut, toast)} disabled={!!st.busy || !st.prompt.trim()} title={cost ? `About ${cost.toLocaleString()} credits, learned from earlier runs` : "The cost shows once a run like this has been made"}>
            {st.busy ?? (cost ? `Generate  ≈ ${cost.toLocaleString()}` : "Generate")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
const stamp = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}${t % 1 > 0.05 && t < 60 ? `.${Math.floor((t % 1) * 10)}` : ""}`;

// ---------- the brush ----------

let brush = false;
const bsubs = new Set<() => void>();
const setBrush = (on: boolean) => ((brush = on), bsubs.forEach((f) => f()));
const brushOn = () => brush;
const startBrush = () => setBrush(true);
/** Esc: the brush closes first. */
export const brushOpen = () => brush;
export const closeBrush = () => setBrush(false);

/**
 * Paint over the picture what the AI edit should change (inside the stage, so it scales with the picture): brush size,
 * eraser, reset, Use. No edit model on ElevenLabs takes a mask, so Use sends the frame with the painted area marked
 * on it as a reference picture, and the prompt says to change only the painted area (a workaround, see runAi).
 */
export function BrushLayer({ eng, board, toast }: { eng: Engine | null; board: string; toast: (t: string) => void }) {
  const on = useSyncExternalStore((f) => (bsubs.add(f), () => bsubs.delete(f)), () => brush);
  const st = useAiRange();
  const cv = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(0.05);
  const [erase, setErase] = useState(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!on || !cv.current) return;
    const r = cv.current.getBoundingClientRect();
    cv.current.width = Math.round(r.width * 2);
    cv.current.height = Math.round(r.height * 2);
  }, [on]);
  if (!on || !eng || !st) return null;
  const at = (ev: React.PointerEvent) => {
    const r = cv.current!.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) / r.width) * cv.current!.width, y: ((ev.clientY - r.top) / r.height) * cv.current!.height };
  };
  const paint = (p: { x: number; y: number }) => {
    const g = cv.current!.getContext("2d")!;
    g.globalCompositeOperation = erase ? "destination-out" : "source-over";
    g.strokeStyle = "rgba(255,255,255,0.55)";
    g.lineCap = g.lineJoin = "round";
    g.lineWidth = size * cv.current!.width;
    g.beginPath();
    const a = last.current ?? p;
    g.moveTo(a.x, a.y);
    g.lineTo(p.x + 0.01, p.y);
    g.stroke();
    last.current = p;
  };
  const use = async () => {
    const c = eng.clip(st.clip);
    const mask = cv.current!;
    if (!c) return;
    // the frame at the playhead with the painted area filled in a flat, loud colour a model can see
    const t = srcAt(c, Math.min(c.dur, Math.max(0, eng.head - c.start)));
    const r = await fetch("/api/still", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ film: c.film, t }) });
    const j = (await r.json().catch(() => ({}))) as { src?: string; error?: string };
    if (!j.src) return toast(j.error ?? "Could not grab that frame");
    const im = new Image();
    im.src = `${fileUrl(j.src)}`;
    await im.decode();
    const out = document.createElement("canvas");
    out.width = im.naturalWidth;
    out.height = im.naturalHeight;
    const g = out.getContext("2d")!;
    g.drawImage(im, 0, 0);
    const tint = document.createElement("canvas");
    tint.width = out.width;
    tint.height = out.height;
    const tg = tint.getContext("2d")!;
    tg.drawImage(mask, 0, 0, out.width, out.height);
    tg.globalCompositeOperation = "source-in";
    tg.fillStyle = "#00ff00";
    tg.fillRect(0, 0, out.width, out.height);
    g.globalAlpha = 0.6;
    g.drawImage(tint, 0, 0);
    const blob = await new Promise<Blob | null>((res) => out.toBlob(res, "image/png"));
    if (!blob) return;
    const up = await fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/ai`)}&name=brush-${Date.now().toString(36)}.png`, { method: "POST", headers: { "x-film-board": "1" }, body: blob });
    const u = (await up.json().catch(() => ({}))) as { path?: string };
    if (!u.path) return toast("Could not keep the painted frame");
    setAi({ ...st, refs: [...(st.refs ?? []).filter((x) => !/brush-/.test(x)), u.path].slice(-4), prompt: st.prompt || "Change the painted area: " });
    setBrush(false);
    toast("The painted frame goes with the prompt");
  };
  return (
    <>
      <canvas
        ref={cv}
        className="br-canvas"
        style={{ cursor: "crosshair" }}
        onPointerDown={(ev) => (ev.preventDefault(), ev.stopPropagation(), (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId), (last.current = null), paint(at(ev)))}
        onPointerMove={(ev) => ev.buttons && paint(at(ev))}
        onPointerUp={() => (last.current = null)}
      />
      {createPortal(
        <div className="br-bar" role="toolbar" aria-label="Brush" onPointerDown={(ev) => ev.stopPropagation()}>
          <span className="br-l">Size</span>
          <input type="range" min={0.01} max={0.2} step={0.005} value={size} onChange={(ev) => setSize(Number(ev.target.value))} aria-label="Brush size" />
          <button className={`el-btn small${erase ? " on" : ""}`} onClick={() => setErase((x) => !x)} aria-pressed={erase}>
            Eraser
          </button>
          <button className="el-btn small" onClick={() => cv.current?.getContext("2d")?.clearRect(0, 0, cv.current.width, cv.current.height)}>
            Reset
          </button>
          <button className="el-btn small primary" onClick={() => void use()}>
            Use
          </button>
          <button className="el-btn small ghost" onClick={() => setBrush(false)}>
            Cancel
          </button>
        </div>,
        document.querySelector(".st-view") ?? document.body,
      )}
    </>
  );
}

// ---------- the Edits list ----------

/** Every AI edit layer in the cut, in time order. */
const editsOf = (eng: Engine) => eng.edit.clips.filter((c) => c.ai).sort((a, b) => a.start - b.start);

/** "3 edits" in the top bar (hidden with none): the one place for every AI edit and its versions. */
export function EditsButton({ eng, Icon }: { eng: Engine | null; Icon: React.ComponentType<{ n: string }> }) {
  const [open, setOpenList] = useState<{ x: number; y: number } | null>(null);
  const [hist, setHist] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => !box.current?.contains(e.target as globalThis.Node) && !(e.target as HTMLElement).closest?.(".ait-editsbtn") && setOpenList(null);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpenList(null));
    window.addEventListener("pointerdown", off, true);
    window.addEventListener("keydown", esc, true);
    return () => (window.removeEventListener("pointerdown", off, true), window.removeEventListener("keydown", esc, true));
  }, [open]);
  if (!eng) return null;
  const list = editsOf(eng);
  if (!list.length) return null;
  const all = list.flatMap((c) => (c.alts?.length ? c.alts : [c]).map((v) => v.src));
  return (
    <>
      <button className="el-btn ghost ait-editsbtn" onClick={(ev) => (open ? setOpenList(null) : setOpenList({ x: (ev.currentTarget as HTMLElement).getBoundingClientRect().right, y: (ev.currentTarget as HTMLElement).getBoundingClientRect().bottom + 6 }))} title="Every AI edit in this cut" aria-haspopup="dialog">
        <Icon n="wand" /> {list.length === 1 ? "1 edit" : `${list.length} edits`}
      </button>
      {open
        ? createPortal(
            <div className="ait-pop" ref={box} role="dialog" aria-label="AI edits" style={{ left: Math.max(8, open.x - 360), top: open.y }}>
              <div className="ait-pop-h">
                <b>AI edits</b>
                <button
                  className="el-btn small"
                  onClick={() => {
                    for (const s of all) {
                      const a = document.createElement("a");
                      a.href = fileUrl(s);
                      a.download = s.split("/").pop() ?? "edit.mp4";
                      a.click();
                    }
                  }}
                >
                  Download all
                </button>
              </div>
              {list.map((c) => {
                const vs = c.alts?.length ? c.alts : [c];
                const shown = editShown(eng, c);
                return (
                  <div key={c.id} className="ait-row">
                    <button className="ait-thumb" style={{ backgroundImage: `url(${fileUrl(c.src)}?w=160&t=${(c.in + c.dur / 2).toFixed(2)})` }} onClick={() => (eng.select([c.id]), eng.seek(c.start))} title="Select it" aria-label={`Select ${c.name}`} />
                    <span className="ait-row-t">
                      <b>{c.ai!.tool}</b>
                      <small>
                        {stamp(c.start)} to {stamp(end(c))} · {vs.length === 1 ? "1 version" : `${vs.length} versions`}
                      </small>
                    </span>
                    <button className="el-ib" onClick={() => showEdit(eng, c, !shown)} title={shown ? "Hide it" : "Show it"} aria-label={shown ? "Hide it" : "Show it"}>
                      <Icon n={shown ? "eye" : "eyeoff"} />
                    </button>
                    <button className={`el-ib${hist === c.id ? " on" : ""}`} onClick={() => setHist(hist === c.id ? null : c.id)} title="History: its versions" aria-label="History">
                      <Icon n="history" />
                    </button>
                    {hist === c.id ? (
                      <div className="ait-hist">
                        {vs.map((v, i) => {
                          const on = i === (c.pick ?? 0);
                          return (
                            <div key={i} className={`sm-ver${on ? " on" : ""}`}>
                              <span className="sm-n">{i + 1}</span>
                              <span className="sm-vname">{on ? "In the cut" : v.name}</span>
                              {on ? null : (
                                <button className="el-btn small" onClick={() => eng.flipAlt(c.id, ((i - (c.pick ?? 0) + vs.length) % vs.length === 1 ? 1 : -1) as 1 | -1)}>
                                  Use this one
                                </button>
                              )}
                              <a className="el-ib" href={fileUrl(v.src)} download title="Download" aria-label="Download this version">
                                <Icon n="download" />
                              </a>
                            </div>
                          );
                        })}
                        <button className="el-btn small" onClick={() => (eng.select([c.id]), startAiRange(eng, c), setOpenList(null))} disabled={!editModels().length}>
                          Make again
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** Esc in the Studio: the brush, then the tracking pick, then the AI edit's bar close first. True when one did. */
export function smartEsc() {
  if (brushOpen()) return closeBrush(), true;
  if (pickOpen()) return closePick(), true;
  if (aiRangeOpen()) return closeAiRange(), setOpen(null), true;
  return false;
}
