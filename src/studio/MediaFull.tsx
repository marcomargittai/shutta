import type React from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FI } from "../flowIcons";
import { editModel, EDITORS, giver, ModelPick, pickedModel, removeBackground, useModel, type ToolsApi } from "../PictureTools";
import { UTILITY } from "../ports";
import type { Node, Version } from "../types";
import { clipModels, type Frame, type MakeApi, type Role } from "./Make";
import { breakdown } from "./media";
import { base, clamp, fileUrl, type Piece } from "./model";
import "./mediafull.css";

/**
 * A Library piece full screen (after ElevenLabs Studio's media view, built from Shutta's own parts): the picture or
 * clip large on the right, and on the left its title, its versions (the made node's own, then what was made from it),
 * the picture tools that run here (Generate, Refine, Remove background, Upscale: the board's own tool calls, so a
 * result lands as it does on the board, a new version or a new node beside it, and shows up in the strip), the ways to
 * make a clip from it (the Studio's Make panel, seeded with this picture or frame) and Add to timeline.
 */

type Opened = { p: Piece; rect: DOMRect; el: HTMLElement | null; ar: number };
let opener: ((o: Opened) => void) | null = null;
/** Esc and Space go to the open view first (the Studio's own keys wait). */
let isOpen = false;
/** The open view's keys. Listened for from when the Studio mounts, so it comes before the Studio's own listener. */
let keyHook: ((e: KeyboardEvent) => void) | null = null;
export const mediaFullOpen = () => isOpen;

const isImage = (p?: string) => !!p && /\.(jpe?g|png|webp|heic|gif|avif)$/i.test(p);
const picOf = (p: Piece) => (p.kind === "frame" && isImage(p.src || p.film) ? p.src || p.film : isImage(p.film) ? p.film : "");
const thumb = (p: string, w: number, t?: number) => `${fileUrl(p)}?w=${w}${t !== undefined ? `&t=${t.toFixed(2)}` : ""}`;

/** Open a piece full screen, flying out of the element that showed it. */
export function openMediaFull(p: Piece, el: HTMLElement | null) {
  const rect = (el ?? document.body).getBoundingClientRect();
  const pic = picOf(p);
  const go = (ar: number) => opener?.({ p, rect, el, ar: ar > 0 && Number.isFinite(ar) ? ar : 16 / 9 });
  if (!pic) {
    const m = breakdown(p.film).manifest;
    return go(m?.w && m?.h ? m.w / m.h : 16 / 9);
  }
  // a picture: its shape first (a large copy, decoded), so it opens at its size and never jumps
  const img = new Image();
  let done = false;
  const fin = () => !done && ((done = true), go(img.naturalWidth / Math.max(1, img.naturalHeight)));
  img.onload = fin;
  img.onerror = () => !done && ((done = true), go(rect.width / Math.max(1, rect.height)));
  img.src = thumb(pic, 1600);
  window.setTimeout(() => !done && img.naturalWidth && fin(), 250);
}

const P: Record<string, string> = {
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  ref: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>',
  again: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>',
};
const Ico = ({ n }: { n: keyof typeof P }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden dangerouslySetInnerHTML={{ __html: P[n] }} />;

/** On a hovered Library tile: full screen, and Add to timeline. */
export function PieceHover({ p, onAdd }: { p: Piece; onAdd: (p: Piece) => void }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <span className="mf-hover" onPointerDown={stop} onDoubleClick={stop} onMouseDown={stop}>
      <button
        className="mf-hb"
        draggable={false}
        onDragStart={(e) => e.preventDefault()}
        title="Full screen"
        aria-label="Full screen"
        onClick={(e) => {
          e.stopPropagation();
          const tile = (e.currentTarget as HTMLElement).closest(".stx-tile");
          openMediaFull(p, tile?.querySelector<HTMLElement>(".stx-tile-pic") ?? (tile as HTMLElement | null));
        }}
      >
        <Ico n="full" />
      </button>
      <button className="mf-hb" draggable={false} onDragStart={(e) => e.preventDefault()} title="Add to timeline, at the playhead" aria-label="Add to timeline" onClick={(e) => (e.stopPropagation(), onAdd(p))}>
        <Ico n="plus" />
      </button>
    </span>
  );
}

/** One item of the versions strip: the node's own version, or a node made from it. */
type Item = { key: string; src?: string; status?: string; error?: string; label: string; video: boolean; own?: number; node?: Node };

/** The board node a piece stands for (a picture by its file or a version's, a clip or film by its file). */
function nodeOf(nodes: Node[], p: Piece): Node | undefined {
  const pic = picOf(p);
  if (pic) return nodes.find((n) => n.type === "image" && (n.src === pic || n.versions?.some((v) => v.src === pic)));
  const vids = nodes.filter((n) => n.type === "video" && (n.src === p.film || n.versions?.some((v) => v.src === p.film)));
  return vids.find((n) => n.whole) ?? vids[0];
}

/** A version's progress, like the Make panel's. */
const progress = (x: { status?: string; started?: number }) => (x.status === "error" ? "Failed" : `${Math.min(95, Math.round(((Date.now() - (x.started ?? Date.now())) / 1000 / 120) * 100))}%`);

export function MediaFull({ api, toast, onAdd, onMake }: { api?: MakeApi; toast: (t: string) => void; onAdd: (p: Piece) => void; onMake?: (role: Role, frame: Frame) => void }) {
  const [o, setO] = useState<Opened | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => setRoot((here.current?.closest(".studio") as HTMLElement) ?? null), []);
  useEffect(() => {
    opener = (x) => (setLeaving(false), setO(x));
    return () => void (opener = null);
  }, []);
  useEffect(() => void (isOpen = !!o && !leaving), [o, leaving]);
  useEffect(() => () => void (isOpen = false), []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => keyHook?.(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  return <span ref={here} className="mf-host">{o && root ? createPortal(<View key={`${o.p.film}|${o.p.in}|${o.p.src}`} o={o} api={api} toast={toast} onAdd={onAdd} onMake={onMake} leaving={leaving} close={() => setLeaving(true)} gone={() => (setO(null), setLeaving(false))} />, root) : null}</span>;
}

function View({ o, api, toast, onAdd, onMake, leaving, close, gone }: { o: Opened; api?: MakeApi; toast: (t: string) => void; onAdd: (p: Piece) => void; onMake?: (role: Role, frame: Frame) => void; leaving: boolean; close: () => void; gone: () => void }) {
  const { p } = o;
  const pic = picOf(p);
  const nodes = api?.nodes ?? [];
  const node = nodeOf(nodes, p);
  const [, tick] = useState(0);
  // ---- what the strip holds: its own versions (a made node, or one with more than one), then what was made from it
  const own: Item[] = node?.versions?.length
    ? node.versions.map((v: Version, i) => ({ key: `v${i}`, src: v.src, status: v.status, error: v.error, label: `Version ${i + 1}`, video: node.type === "video" && !isImage(v.src), own: i }))
    : [];
  const kids: Item[] = node
    ? nodes
        .filter((n) => n.origin === node.id && (n.type === "image" || n.type === "video"))
        .map((n) => {
          const sv = n.versions?.[n.shown ?? 0];
          return { key: n.id, src: n.src ?? sv?.src, status: n.status ?? sv?.status, error: n.error ?? sv?.error, label: n.caption || (n.made ? "Made from this" : "From this"), video: n.type === "video", node: n };
        })
    : [];
  const strip = [...own, ...kids];
  const [view, setView] = useState<string>(() => (node?.versions?.length ? `v${clamp(node.shown ?? 0, 0, node.versions.length - 1)}` : ""));
  const shown = strip.find((x) => x.key === view);
  const pending = strip.some((x) => x.status === "queued" || x.status === "running");
  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(() => tick((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, [pending]);
  // something new in the strip (a Generate, a tool's result): it is shown
  const count = useRef([own.length, kids.length]);
  useEffect(() => {
    const [o0, k0] = count.current;
    if (kids.length > k0) setView(kids[kids.length - 1].key);
    else if (own.length > o0) setView(own[own.length - 1].key);
    count.current = [own.length, kids.length];
  }, [own.length, kids.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- what is on screen: the shown item, else the piece itself
  const shownSrc = shown?.src && !shown.status ? shown.src : undefined;
  const showPic = shownSrc ? !shown!.video : !!pic;
  const picSrc = shownSrc && showPic ? shownSrc : pic;
  const clipSrc = shownSrc && !showPic ? shownSrc : !pic ? p.film : "";
  const fromItem = !!shownSrc;
  const m = breakdown(p.film).manifest;
  const a = fromItem ? 0 : p.in;
  const len = fromItem ? 0 : p.dur || m?.dur || 0;

  // ---- the clip: plays its stretch, Space pauses, the bar scrubs
  const vid = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(a);
  const [playing, setPlaying] = useState(true);
  const [vlen, setVlen] = useState(len);
  const stretch = len > 0 ? len : vlen;
  useEffect(() => setT(a), [clipSrc]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = () => {
    const v = vid.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  };

  // ---- opening and closing: the picture flies out of its tile and back
  const box = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const fly = (back: boolean) => {
    const el = box.current;
    if (!el) return null;
    const to = el.getBoundingClientRect();
    const from = back && o.el?.isConnected ? o.el.getBoundingClientRect() : o.rect;
    if (!to.width || !from.width) return null;
    const s = from.width / to.width;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2);
    const dy = from.top + from.height / 2 - (to.top + to.height / 2);
    const k: Keyframe[] = [
      { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0.4, borderRadius: `${6 / s}px` },
      { transform: "none", opacity: 1, borderRadius: "10px" },
    ];
    return el.animate(back ? [...k].reverse() : k, { duration: back ? 200 : 280, easing: back ? "cubic-bezier(.4,0,.6,1)" : "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
  };
  // full screen: the board's floating chrome (project crumb, zoom, share) steps out of the way while it is open
  useEffect(() => {
    document.body.classList.toggle("mf-open", !leaving);
    return () => document.body.classList.remove("mf-open");
  }, [leaving]);
  useLayoutEffect(() => {
    fly(false);
    shell.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!leaving) return;
    vid.current?.pause();
    const an = fly(true);
    shell.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: "ease-in", fill: "forwards" });
    const t = window.setTimeout(gone, 210);
    return () => (window.clearTimeout(t), an?.cancel());
  }, [leaving]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- keys: Esc closes, Space plays; nothing else reaches the Studio behind it
  useEffect(() => {
    keyHook = (e: KeyboardEvent) => {
      if (document.querySelector("[data-pop]")) return;
      const inField = e.target instanceof Element && !!e.target.closest("input, textarea, select, [contenteditable]");
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (inField) return void (e.target as HTMLElement).blur();
        if (open) return setOpen(null);
        return close();
      }
      if (inField) return;
      if (e.key === " ") (e.preventDefault(), toggle());
      e.stopImmediatePropagation();
    };
    return () => void (keyHook = null);
  });

  // ---- the tools: the board's own, on this node (results land beside it and come into the strip)
  const tools: ToolsApi | null = node && api?.tools ? { ...api.tools(node), fail: (x) => toast(x), busy: () => {} } : null;
  const [open, setOpen] = useState<null | "refine" | "up">(null);
  const [said, setSaid] = useState("");
  const [ed, setEd] = useModel("edit", EDITORS);
  const [up, setUp] = useModel("upscale", UTILITY.upscalePicture);
  const hasEd = !!editModel();
  const hasUp = !!pickedModel("upscale", UTILITY.upscalePicture);
  const madePic = node?.made && node.made.kind !== "video" && node.type === "image";
  const frames = useRef(new Map<string, string>());
  /** The picture the tools work on: the shown picture, else the clip's frame under the playhead (held once as a still). */
  const workPic = async (): Promise<string> => {
    if (showPic && picSrc) return picSrc;
    const film = clipSrc;
    const at = Math.round((vid.current?.currentTime ?? t) * 30) / 30;
    const k = `${film}|${at}`;
    const have = frames.current.get(k);
    if (have) return have;
    const r = await fetch("/api/studio/freeze", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ src: film, t: at }) });
    const d = (await r.json().catch(() => ({}))) as { src?: string; error?: string };
    if (!r.ok || !d.src) throw new Error(d.error || "Could not hold that frame");
    frames.current.set(k, d.src);
    return d.src;
  };
  const guard = (fn: () => Promise<void> | void) => async () => {
    try {
      await fn();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  };
  const refine = guard(async () => {
    if (!tools || !ed || !said.trim()) return;
    const src = await workPic();
    // a made picture's own version: a new version of it; anything else: a new picture beside it
    if (madePic && shown?.own !== undefined) tools.run({ kind: "model", model: ed, prompt: said.trim(), refs: [src], note: "Refined" });
    else giver(tools, true)("Refined", { model: ed, prompt: said.trim(), refs: [src] });
    setOpen(null);
    setSaid("");
  });
  const upscale = guard(async () => {
    if (!tools || !up) return;
    giver(tools, true)("Upscaled", { model: up, prompt: "", refs: [await workPic()] });
    setOpen(null);
  });
  const removeBg = guard(async () => {
    if (!tools) return;
    await removeBackground(tools, await workPic());
  });
  const again = () => {
    if (!node || !api?.run) return;
    if (!api.key) return api.askKey();
    api.run(node);
  };

  // ---- make a clip from it: the Make panel, seeded with this picture or this frame
  const models = clipModels();
  const roles = new Set(models.flatMap((x) => x.refs ?? []));
  const frame = (): Frame => (showPic && picSrc ? { path: picSrc, node: !shownSrc ? node?.id : shown?.node?.id } : { film: clipSrc, t: vid.current?.currentTime ?? t });
  const make = (role: Role) => {
    if (!onMake) return;
    const f = frame();
    close();
    window.setTimeout(() => onMake(role, f), 220);
  };

  // ---- Add to timeline: what is on screen
  const title = node && !node.whole ? node.caption || p.name : p.name;
  const add = () => {
    const piece: Piece = shownSrc ? (showPic ? { kind: "frame", film: shownSrc, src: shownSrc, in: 0, dur: 2, name: `${title} ${shown!.label.toLowerCase()}` } : { kind: "clip", film: shownSrc, src: shownSrc, in: 0, dur: vlen || 5, name: `${title} ${shown!.label.toLowerCase()}` }) : p;
    onAdd(piece);
    toast(`${piece.name} is in the cut`);
    close();
  };
  const [naming, setNaming] = useState(false);
  const rename = (v: string) => {
    setNaming(false);
    const name = v.trim();
    if (!node || !api || !name || name === title) return;
    api.commit((s) => ({ ...s, nodes: s.nodes.map((n) => (n.id === node.id ? { ...n, caption: name } : n)) }));
  };

  const what = showPic ? "image" : "frame";
  const row = (key: string, icon: React.ReactNode, name: string, sub: string, go: () => void, on = false) => (
    <button key={key} className={`mf-row${on ? " on" : ""}`} onClick={go} aria-expanded={on || undefined}>
      <span className="mf-row-ic">{icon}</span>
      <span className="mf-row-t">
        <b>{name}</b>
        <small>{sub}</small>
      </span>
      <Ico n="chev" />
    </button>
  );
  const ar = showPic || !m?.w || !m?.h ? o.ar : m.w / m.h;
  const stateOf = shown && shown.status ? (shown.status === "error" ? shown.error || "This version failed" : `Making it · ${progress({ status: shown.status, started: shown.node?.job?.started ?? node?.versions?.[shown.own ?? -1]?.job?.started })}`) : "";
  return (
    <div ref={shell} className="mf" role="dialog" aria-label={`${title}, full screen`}>
      <aside className="mf-side">
        <header className="mf-head">
          {naming ? (
            <input className="mf-name-in" autoFocus defaultValue={title} onBlur={(e) => rename(e.currentTarget.value)} onKeyDown={(e) => (e.key === "Enter" ? rename(e.currentTarget.value) : undefined)} aria-label="Name" />
          ) : (
            <button className="mf-name" onClick={() => node && api && !node.whole && setNaming(true)} title={node && api && !node.whole ? "Rename" : undefined} disabled={!node || !api || !!node.whole}>
              {base(title)}
            </button>
          )}
          <span className="mf-kind">{showPic ? "Image" : "Clip"}</span>
        </header>
        {strip.length > 1 || kids.length ? (
          <div className="mf-vers" role="listbox" aria-label="Versions">
            {own.length ? null : (
              <button className={`mf-v${!shown ? " on" : ""}`} onClick={() => setView("")} title="The original">
                <img src={pic ? thumb(pic, 200) : thumb(p.film, 200, p.in + Math.min(0.5, p.dur / 2))} alt="" draggable={false} />
              </button>
            )}
            {strip.map((x) => (
              <button key={x.key} className={`mf-v${x.key === view ? " on" : ""}${x.status ? " wait" : ""}${x.status === "error" ? " err" : ""}`} onClick={() => setView(x.key)} title={x.label}>
                {x.src && !x.status ? <img src={thumb(x.src, 200, x.video ? 0.5 : undefined)} alt="" draggable={false} /> : <span>{x.status === "error" ? "Failed" : progress({ status: x.status, started: x.node?.job?.started })}</span>}
              </button>
            ))}
          </div>
        ) : null}
        <div className="mf-body">
          {tools && (showPic || clipSrc) ? (
            <section className="mf-group">
              <h4>Edit this {what}</h4>
              {madePic && api?.run ? row("gen", <Ico n="again" />, "Generate", "New takes from the same prompt", again) : null}
              {hasEd ? row("refine", FI.edit, "Refine", `Describe a change to this ${what}`, () => setOpen(open === "refine" ? null : "refine"), open === "refine") : null}
              {open === "refine" && hasEd ? (
                <div className="mf-form">
                  <textarea autoFocus rows={3} value={said} placeholder="What should change" onChange={(e) => setSaid(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && (e.preventDefault(), void refine())} />
                  <div className="mf-form-row">
                    <ModelPick tool="edit" ids={EDITORS} value={ed} onPick={setEd} />
                    <button className="el-btn primary" disabled={!said.trim()} onClick={() => void refine()} title="Generate  ⌘↩">
                      Generate
                    </button>
                  </div>
                </div>
              ) : null}
              {row("bg", FI.cutout, "Remove background", "A cut-out beside it", () => void removeBg())}
              {hasUp ? row("up", FI.upscale, "Upscale", "Sharper, more pixels", () => setOpen(open === "up" ? null : "up"), open === "up") : null}
              {open === "up" && hasUp ? (
                <div className="mf-form">
                  <div className="mf-form-row">
                    <ModelPick tool="upscale" ids={UTILITY.upscalePicture} value={up} onPick={setUp} />
                    <button className="el-btn primary" onClick={() => void upscale()}>
                      Generate
                    </button>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}
          {onMake && models.length ? (
            <section className="mf-group">
              <h4>Create from this {what}</h4>
              {row("start", FI.startFrame, "Animate from this frame", "The first frame of a new clip", () => make("start_frame"))}
              {roles.has("end_frame") ? row("end", FI.endFrame, "End on this frame", "The last frame of a new clip", () => make("end_frame")) : null}
              {roles.has("reference_images") || roles.has("images") ? row("ref", <Ico n="ref" />, "Use as reference", "A picture the clip should look like", () => make("ref")) : null}
            </section>
          ) : null}
        </div>
        <footer className="mf-foot">
          <button className="el-btn primary mf-add" disabled={!!shown?.status} onClick={add} title="At the playhead">
            Add to timeline
          </button>
        </footer>
      </aside>
      <div className="mf-stage" onClick={(e) => e.target === e.currentTarget && close()}>
        <button className="el-ib md mf-x" onClick={close} title="Close  Esc" aria-label="Close">
          <Ico n="close" />
        </button>
        <div ref={box} className="mf-media" style={{ aspectRatio: String(ar), ["--ar" as string]: ar }}>
          {showPic ? (
            <>
              <img className="mf-low" src={thumb(picSrc, 640)} alt="" draggable={false} />
              <img src={thumb(picSrc, 1600)} alt="" draggable={false} />
            </>
          ) : (
            <video
              ref={vid}
              key={clipSrc}
              src={fileUrl(clipSrc)}
              autoPlay
              playsInline
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (!len) setVlen(v.duration || 0);
                v.currentTime = a;
              }}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (stretch > 0 && v.currentTime >= a + stretch - 0.02) v.currentTime = a;
                setT(v.currentTime);
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onClick={toggle}
            />
          )}
          {stateOf ? <span className="mf-state">{stateOf}</span> : null}
        </div>
        {!showPic ? (
          <div className="mf-bar">
            <button className="el-ib" onClick={toggle} title={playing ? "Pause  Space" : "Play  Space"} aria-label={playing ? "Pause" : "Play"}>
              <Ico n={playing ? "pause" : "play"} />
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0.01, stretch)}
              step={1 / 30}
              value={clamp(t - a, 0, Math.max(0.01, stretch))}
              onChange={(e) => {
                const v = vid.current;
                if (v) v.currentTime = a + Number(e.target.value);
              }}
              aria-label="Where in the clip"
            />
            <span className="mf-time">
              {(t - a).toFixed(1)} / {stretch.toFixed(1)} s
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
