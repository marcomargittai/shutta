/**
 * Quick fixes in the Studio: the clip's rows for them (Crop, Flip, Mask, Blend, Clean up), the clip actions in the
 * timeline toolbar (Split, Delete, Reverse, Freeze, Crop, Flip, Edit by words, Edit with AI, Detach sound, Download),
 * the crop frame over the picture, the hover preview switch, and their keys. The maths and the processed copies are
 * src/studio/fixes.ts (and electron/quickfix.mjs); the compositor draws crop, flip, mask and blend (gl.ts).
 */
import type React from "react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Engine } from "./engine";
import { clamp, end, linked, type Clip } from "./model";
import { BLEND_MODES, type BlendMode, type Mask } from "./gl";
import { croppingId, fixError, fixProgress, freezeFrame, onCropping, onFixes, setCropping, tagsOf } from "./fixes";
import { exportCut } from "./render";
import { srcAt } from "../../electron/warp.mjs";
import "./quickfix.css";

export { croppingId, setCropping };
/** The Studio re-renders through this (set by useQuick): a toggle that lives on the engine, not in React. */
let kick = () => {};

/**
 * The Studio's hook for the quick fixes: the picture redraws as processed copies arrive, the Studio re-renders when
 * cropping starts or stops, and the keys (⇧S hover preview, ⌥R reverse, ⌥F freeze, ⌥C crop, ⌥H flip; Enter or Esc
 * ends cropping). Call it before the Studio's own key handler is set up, so these keys are taken first.
 */
export function useQuick(eng: React.RefObject<Engine | null>, toast: (t: string) => void, rerender: () => void) {
  useEffect(() => {
    kick = rerender;
    const a = onFixes(() => (eng.current?.dirty(), rerender()));
    const b = onCropping(() => (eng.current?.dirty(), rerender()));
    return () => (a(), b());
  }, [eng, rerender]);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      const e = eng.current;
      const tgt = ev.target instanceof Element ? ev.target : null;
      if (!e || tgt?.closest("input, textarea, select, [contenteditable]") || document.querySelector(".studio-layer.away, .rv-keys, [data-pop]")) return;
      if (ev.metaKey || ev.ctrlKey) return;
      let used = true;
      if (croppingId() && (ev.key === "Enter" || ev.key === "Escape")) setCropping(null);
      else if (ev.shiftKey && !ev.altKey && ev.code === "KeyS") toggleSkim(e, toast);
      else if (ev.altKey && !ev.shiftKey && ev.code === "KeyR") reverseSel(e, toast);
      else if (ev.altKey && !ev.shiftKey && ev.code === "KeyF") void freeze(e, toast);
      else if (ev.altKey && !ev.shiftKey && ev.code === "KeyC") cropSel(e, toast);
      else if (ev.altKey && ev.code === "KeyH") flipSel(e, ev.shiftKey ? "v" : "h", toast);
      else used = false;
      if (used) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [eng, toast]);
}

// ---------- the actions ----------
const pics = (e: Engine) => [...e.sel].map(e.clip).filter((c): c is Clip => !!c && c.kind !== "audio");
const sel = (e: Engine) => [...e.sel].map(e.clip).filter((c): c is Clip => !!c);
const canReverse = (c: Clip) => (c.kind === "video" && !c.alpha) || c.kind === "audio";

export function toggleSkim(e: Engine, toast?: (t: string) => void) {
  e.skim = !e.skim;
  localStorage.setItem("studio-skim", e.skim ? "on" : "off");
  e.dirty();
  kick();
  toast?.(e.skim ? "Hover preview on" : "Hover preview off");
}

/** Reverse the selected clips (a picture's own sound with it while linked sound is on), or play them forwards again. */
export function reverseSel(e: Engine, toast?: (t: string) => void) {
  const cs = sel(e).filter(canReverse);
  if (!cs.length) return toast?.("Select a clip or a sound to reverse");
  const on = !cs.every((c) => c.reverse);
  e.label = cs.length === 1 ? `${on ? "Reversed" : "Forwards again:"} ${cs[0].name}` : `${on ? "Reversed" : "Forwards again:"} ${cs.length} clips`;
  e.change(() => {
    const all = new Set(cs);
    // its own sound plays backwards with it, unless the sound is unlinked
    if (e.link !== false) for (const c of cs) if (c.kind === "video") for (const k of e.edit.clips) if (k.kind === "audio" && k.film === c.film && linked(k, c)) all.add(k);
    for (const c of all) c.reverse = on || undefined;
  });
  if (on) toast?.("Reversing: it plays backwards as soon as its copy is made");
}

/** Freeze frame: the picture at the playhead held for 2 s as a clip of its own, put in at the playhead. */
export async function freeze(e: Engine, toast?: (t: string) => void) {
  const at = e.head;
  const on = (c: Clip) => c.kind === "video" && !c.alpha && c.start <= at + 1e-6 && end(c) > at + 1e-6;
  const c = pics(e).find(on) ?? e.edit.clips.find((x) => x.track === e.main && on(x));
  if (!c) return toast?.("Put the playhead on a clip to freeze its frame");
  const u = at - c.start;
  const t = srcAt(c, c.reverse ? c.dur - u : u);
  try {
    const src = await freezeFrame(c.src, t);
    e.place({ kind: "frame", film: c.film, name: `${c.name} · freeze`, in: t, dur: 2, src }, e.isMain(c) ? "insert" : "attach");
  } catch (err) {
    toast?.(String((err as Error).message ?? err));
  }
}

/** Crop the selected picture in the viewer (drag its edges); again (or Enter) ends it. */
export function cropSel(e: Engine, toast?: (t: string) => void) {
  const c = pics(e)[0];
  if (!c || c.kind === "text") return toast?.("Select a picture clip to crop");
  if (e.sel.size > 1) e.select([c.id]);
  e.pause();
  setCropping(croppingId() === c.id ? null : c.id);
}

export function flipSel(e: Engine, axis: "h" | "v", toast?: (t: string) => void) {
  const cs = pics(e);
  if (!cs.length) return toast?.("Select a picture clip to flip");
  const on = !cs.every((c) => c.flip?.[axis]);
  e.label = `${on ? "Flipped" : "Unflipped"} ${cs.length === 1 ? cs[0].name : `${cs.length} clips`} ${axis === "h" ? "left to right" : "upside down"}`;
  e.change(() => {
    for (const c of cs) {
      const f = { ...(c.flip ?? {}), [axis]: on || undefined };
      c.flip = f.h || f.v ? f : undefined;
    }
  });
}

/** The sound that is linked to the selected picture clips (their own sound, cut with them). */
const linkedSounds = (e: Engine) => {
  const cs = pics(e);
  return e.edit.clips.filter((k) => k.kind === "audio" && cs.some((c) => linked(k, c)));
};
export function detach(e: Engine, toast?: (t: string) => void) {
  const ks = linkedSounds(e);
  if (!ks.length) return toast?.("No linked sound on the selected clips");
  e.label = `Detached the sound of ${pics(e).length === 1 ? pics(e)[0].name : `${pics(e).length} clips`}`;
  e.change(() => ks.forEach((k) => delete k.attach));
  toast?.("Its sound now moves on its own");
}

/** Download: the selected clips (with their linked sound) as a film of their own, in the board's made folder. */
export async function download(e: Engine, board: string, toast: (t: string, act?: { label: string; run: () => void }) => void) {
  const cs = sel(e);
  if (!cs.length) return toast("Select clips to download");
  const all = new Set(cs);
  for (const c of cs) for (const k of e.edit.clips) if (k.attach === c.id && linked(k, c)) all.add(k);
  const list = [...all];
  const t0 = Math.min(...list.map((c) => c.start)),
    t1 = Math.max(...list.map(end));
  const clips = list.map((c) => ({ ...(JSON.parse(JSON.stringify(c)) as Clip), start: c.start - t0, attach: undefined, xin: undefined }));
  const tracks = e.edit.tracks.filter((t) => clips.some((c) => c.track === t.id)).map((t) => ({ ...t }));
  const name = cs.length === 1 ? cs[0].name : `${cs.length} clips`;
  toast(`Saving ${name}`);
  try {
    const j = await exportCut(board, name, { length: t1 - t0, tracks, clips, size: e.edit.size, main: e.main });
    const reveal = () => void fetch(`/api/reveal?path=${encodeURIComponent(j.src)}`, { method: "POST", headers: { "x-film-board": "1" } });
    toast(`Saved ${name}`, { label: "Show in Finder", run: reveal });
  } catch (err) {
    toast(String((err as Error).message ?? err));
  }
}

// ---------- icons (the Studio's style: 24 box, 1.8 stroke, round caps) ----------
export const QP: Record<string, string> = {
  split: '<path d="M12 3v18"/><path d="M8 8l-3.5 4L8 16M16 8l3.5 4L16 16"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  reverse: '<path d="M9 7H18a3 3 0 0 1 3 3v0a3 3 0 0 1-3 3H6"/><path d="M9 16l-3-3 3-3"/><path d="M12 4L9 7l3 3"/>',
  freeze: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10 9.5v5M14 9.5v5"/>',
  crop: '<path d="M7 3v14h14"/><path d="M3 7h14v14"/>',
  flip: '<path d="M12 3v18" stroke-dasharray="2 2.5"/><path d="M8.5 7L4 17h4.5zM15.5 7L20 17h-4.5z" stroke-linejoin="round"/>',
  words: '<path d="M4 6h16M4 10.5h16M4 15h9"/><path d="M15.5 19l5-5"/>',
  ai: '<path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z" stroke-linejoin="round"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" stroke-linejoin="round"/>',
  detach: '<path d="M9 18V6l10-2v4"/><circle cx="6.5" cy="18" r="2.5"/><path d="M14 13l6 6M20 13l-6 6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  snapedge: '<path d="M4 8.5V5a1 1 0 0 1 1-1h3.5M15.5 4H19a1 1 0 0 1 1 1v3.5M20 15.5V19a1 1 0 0 1-1 1h-3.5M8.5 20H5a1 1 0 0 1-1-1v-3.5"/><path d="M11 4h2M11 20h2M4 11v2M20 11v2"/>',
  metronome: '<path d="M8 21h8l-2-16h-4z" stroke-linejoin="round"/><path d="M12 16l4-8"/>',
  skim: '<path d="M12 3v18"/><path d="M5 8h4v8H5zM15 8h4v8h-4z" stroke-linejoin="round"/>',
};
export const QI = ({ n }: { n: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: QP[n] ?? "" }} />
);

/**
 * The clip actions in the timeline toolbar (after undo and redo): greyed until a clip is selected. Tooltips give the
 * name and the key.
 */
type Act = [string, string, string, boolean, () => void, boolean?];
/** The clip actions as rows: icon, name, key, enabled, run, lit. One list for the ⋯ menu and the clip's right-click menu. */
export function clipActs(e: Engine, board: string, toast: (t: string, act?: { label: string; run: () => void }) => void, onWords?: () => void, onAi?: (c: Clip) => void): Act[] {
  const cs = sel(e);
  const ps = cs.filter((c) => c.kind !== "audio");
  const none = !cs.length;
  const under = cs.some((c) => c.start < e.head && end(c) > e.head);
  return [
    ["split", "Split", "S", under, () => e.splitAtHead()],
    ["trash", "Delete", "⌫", !none, () => e.remove()],
    ["reverse", "Reverse", "⌥R", cs.some(canReverse), () => reverseSel(e, toast), cs.length > 0 && cs.filter(canReverse).every((c) => c.reverse)],
    ["freeze", "Freeze frame", "⌥F", ps.some((c) => c.kind === "video" && !c.alpha), () => void freeze(e, toast)],
    ["crop", "Crop", "⌥C", ps.some((c) => c.kind !== "text"), () => cropSel(e, toast), !!croppingId() && cs.some((c) => c.id === croppingId())],
    ["flip", "Flip (mirror)", "⌥H", ps.length > 0, () => flipSel(e, "h", toast), ps.length > 0 && ps.every((c) => c.flip?.h)],
    ["words", "Edit by words", "", !!onWords && !none, () => onWords?.()],
    ["ai", "Edit with AI", "", !!onAi && ps.length === 1 && ps[0].kind === "video", () => ps[0] && onAi?.(ps[0])],
    ["detach", "Detach sound", "", linkedSounds(e).length > 0, () => detach(e, toast)],
    ["download", "Download", "", !none && !!board, () => void download(e, board, toast)],
  ];
}

/** An extra row in the ⋯ menu: icon (a name in the Studio's icon table), label, key, lit, run. */
export type MoreRow = [string, string, string, boolean, () => void];

/**
 * The timeline toolbar keeps only the two actions used all the time (Split, Delete); everything else (crop, flip,
 * reverse, freeze, words, AI, detach, download, plus the toggles handed in as `more`) lives behind the ⋯ (C2).
 */
export function ClipActions({ eng, board, toast, onWords, onAi, more: extra = [] }: { eng: Engine | null; board: string; toast: (t: string, act?: { label: string; run: () => void }) => void; onWords?: () => void; onAi?: (c: Clip) => void; more?: MoreRow[] }) {
  const e = eng;
  const items = e ? clipActs(e, board, toast, onWords, onAi) : [];
  const inline = new Set(["split", "trash"]);
  const [more, setMore] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!more) return;
    const off = (ev: PointerEvent) => !(ev.target as Element).closest?.(".qf-menu, .qf-more") && setMore(null);
    window.addEventListener("pointerdown", off, true);
    return () => window.removeEventListener("pointerdown", off, true);
  }, [more]);
  return (
    <span className="qf-acts" role="toolbar" aria-label="Clip actions">
      {items.filter(([ic]) => inline.has(ic)).map(([ic, name, key, ok, run, on]) => (
        <button key={ic} className={`el-ib md dim${on ? " on" : ""}`} data-act={ic} disabled={!ok} onClick={run} title={key ? `${name}  ${key}` : name} aria-label={name} aria-pressed={on}>
          <QI n={ic} />
        </button>
      ))}
      <button className={`el-ib md dim qf-more${more ? " on" : ""}`} onClick={(ev) => setMore(more ? null : (ev.currentTarget as HTMLElement).getBoundingClientRect())} title="More" aria-label="More" aria-haspopup="menu">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="6" cy="12" r="1.3" />
          <circle cx="12" cy="12" r="1.3" />
          <circle cx="18" cy="12" r="1.3" />
        </svg>
      </button>
      {more
        ? createPortal(
            <div className="st-menu qf-menu" role="menu" style={{ left: more.left, bottom: innerHeight - more.top + 6 }}>
              {items
                .filter(([ic]) => !inline.has(ic))
                .map(([ic, name, key, ok, run, on]) => (
                  <button key={ic} role="menuitem" disabled={!ok} className={on ? "on" : ""} onClick={() => (setMore(null), run())}>
                    <QI n={ic} />
                    <span>{name}</span>
                    {key ? <kbd>{key}</kbd> : null}
                  </button>
                ))}
              {extra.length ? <hr /> : null}
              {extra.map(([ic, name, key, on, run]) => (
                <button key={name} role="menuitem" className={on ? "on" : ""} onClick={() => (setMore(null), run())}>
                  <QI n={ic} />
                  <span>{name}</span>
                  {key ? <kbd>{key}</kbd> : null}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}

/** The hover preview switch for the timeline toolbar's toggles. */
export function SkimToggle({ eng, toast }: { eng: Engine | null; toast: (t: string) => void }) {
  return (
    <button className={`el-ib tg${eng?.skim ? " on" : ""}`} onClick={() => eng && toggleSkim(eng, toast)} title="Hover preview  ⇧S" aria-label="Hover preview" aria-pressed={!!eng?.skim}>
      <QI n="skim" />
    </button>
  );
}

// ---------- the clip's rows ----------
type SlideP = { eng: Engine; label: string; value: number; set: (v: number) => void; min?: number; max?: number; step?: number; def?: number; done: string; fmt?: (v: number) => string; /** keyframes (src/studio/Keyframes.tsx): the setting's key */ k?: string; c?: Clip };
type FoldP = { id: string; title: string; sub?: string; children: React.ReactNode; start?: boolean };
/** The Studio's own row pieces, handed in (so the setting rows look and key the same everywhere). */
export type QfUi = { Slide: (p: SlideP) => React.ReactNode; Fold: (p: FoldP) => React.ReactNode };

const MASKS: [Mask["shape"] | null, string][] = [
  [null, "None"],
  ["rect", "Rectangle"],
  ["ellipse", "Ellipse"],
  ["linear", "Linear"],
  ["mirror", "Mirror"],
];
const MODE_NAMES: Record<BlendMode, string> = { normal: "Normal", multiply: "Multiply", screen: "Screen", overlay: "Overlay", "soft-light": "Soft light", darken: "Darken", lighten: "Lighten", difference: "Difference", add: "Add" };
const pct = (v: number) => `${Math.round(v * 100)} %`;
const deg = (v: number) => `${Math.round(v)} °`;

function Switch({ label, on, set, off }: { label: string; on: boolean; set: (v: boolean) => void; off?: boolean }) {
  return (
    <label className={`el-field el-switch${off ? " qf-off" : ""}`}>
      <span className="el-field-l">{label}</span>
      <input type="checkbox" checked={on} disabled={off} onChange={(ev) => set(ev.target.checked)} />
    </label>
  );
}

/** The quick fixes in a clip's General tab: Crop, Flip, Mask, Blend and Clean up (sound: Clean up). */
export function QuickFixPanel({ eng, c, ui }: { eng: Engine; c: Clip; ui: QfUi }) {
  const [, re] = useState(0);
  useEffect(() => {
    const a = onFixes(() => re((x) => x + 1));
    const b = onCropping(() => re((x) => x + 1));
    return () => (a(), b());
  }, []);
  const cropping = croppingId();
  const { Slide, Fold } = ui;
  const S = (p: Omit<SlideP, "eng" | "c">) => <Slide eng={eng} c={c} {...p} />;
  const prog = fixProgress(c);
  const err = prog === -1 ? fixError(c) : "";
  const working = prog != null && prog >= 0 ? <p className="stx-sub qf-prog">Processing · {Math.round(prog * 100)}%</p> : err ? <p className="st-err">{err}</p> : null;
  const clean = (k: keyof NonNullable<Clip["clean"]>, label: string) => (
    <Switch
      label={label}
      on={!!c.clean?.[k]}
      set={(v) =>
        eng.change(() => {
          const n = { ...(c.clean ?? {}), [k]: v || undefined };
          c.clean = Object.values(n).some(Boolean) ? n : undefined;
          eng.label = `${label} ${v ? "on" : "off"}: ${c.name}`;
        })
      }
    />
  );
  if (c.kind === "audio")
    return (
      <Fold id="qf-sound" title="Clean up" sub={tagsOf(c).length ? "On" : undefined}>
        {clean("noise", "Noise reduction")}
        <Switch label="Reverse" on={!!c.reverse} set={() => reverseSel(eng)} />
        {working}
      </Fold>
    );
  const k = c.crop ?? {};
  const cropped = !!(k.l || k.t || k.r || k.b);
  const edge = (e: "l" | "t" | "r" | "b", label: string) => (
    <S
      label={label}
      k={`crop.${e}`}
      value={k[e] ?? 0}
      def={0}
      min={0}
      max={0.9}
      fmt={pct}
      set={(v) => {
        const n = { ...(c.crop ?? {}), [e]: v || undefined };
        c.crop = n.l || n.t || n.r || n.b ? n : undefined;
      }}
      done={`Cropped ${c.name}`}
    />
  );
  const m = c.mask;
  const mk = (patch: Partial<Mask>) => (c.mask = { ...(c.mask ?? { shape: "rect" }), ...patch });
  const video = c.kind === "video" && !c.alpha;
  return (
    <>
      {c.kind !== "text" ? (
        <Fold id="qf-crop" title="Crop" sub={cropped ? "Cropped" : undefined}>
          <div className="stx-row">
            <button className={`el-btn small${cropping === c.id ? " on" : ""}`} onClick={() => (eng.select([c.id]), eng.pause(), setCropping(cropping === c.id ? null : c.id))}>
              {cropping === c.id ? "Done" : "Crop in the viewer"}
            </button>
            {cropped ? (
              <button className="el-btn small ghost" onClick={() => eng.change(() => ((c.crop = undefined), (eng.label = `Took the crop off ${c.name}`)))}>
                Reset
              </button>
            ) : null}
          </div>
          <div className="el-pair">
            {edge("l", "Left")}
            {edge("r", "Right")}
          </div>
          <div className="el-pair">
            {edge("t", "Top")}
            {edge("b", "Bottom")}
          </div>
        </Fold>
      ) : null}
      <Fold id="qf-flip" title="Flip" sub={c.flip ? [c.flip.h ? "Horizontal" : "", c.flip.v ? "Vertical" : ""].filter(Boolean).join(", ") : undefined}>
        <div className="el-pair">
          <Switch label="Horizontal" on={!!c.flip?.h} set={() => flipSel(eng, "h")} />
          <Switch label="Vertical" on={!!c.flip?.v} set={() => flipSel(eng, "v")} />
        </div>
      </Fold>
      <Fold id="qf-mask" title="Mask" sub={m ? MASKS.find(([s]) => s === m.shape)?.[1] : undefined}>
        <div className="st-seg">
          {MASKS.map(([s, n]) => (
            <button key={n} className={(m?.shape ?? null) === s ? "on" : ""} onClick={() => eng.change(() => ((c.mask = s ? { feather: 0.02, ...(c.mask ?? {}), shape: s } : undefined), (eng.label = s ? `${n} mask on ${c.name}` : `Took the mask off ${c.name}`)))}>
              {n}
            </button>
          ))}
        </div>
        {m ? (
          <>
            <div className="el-pair">
              <S label="Position X" k="mask.x" value={m.x ?? 0.5} def={0.5} min={0} max={1} fmt={pct} set={(v) => mk({ x: v })} done="Moved the mask" />
              <S label="Position Y" k="mask.y" value={m.y ?? 0.5} def={0.5} min={0} max={1} fmt={pct} set={(v) => mk({ y: v })} done="Moved the mask" />
            </div>
            {m.shape === "rect" || m.shape === "ellipse" ? (
              <div className="el-pair">
                <S label="Width" k="mask.w" value={m.w ?? 0.5} def={0.5} min={0.02} max={1.5} fmt={pct} set={(v) => mk({ w: v })} done="Mask size" />
                <S label="Height" k="mask.h" value={m.h ?? 0.5} def={0.5} min={0.02} max={1.5} fmt={pct} set={(v) => mk({ h: v })} done="Mask size" />
              </div>
            ) : m.shape === "mirror" ? (
              <S label="Band" k="mask.h" value={m.h ?? 0.5} def={0.5} min={0.02} max={1.5} fmt={pct} set={(v) => mk({ h: v })} done="Mask size" />
            ) : null}
            <div className="el-pair">
              <S label="Rotation" k="mask.rot" value={m.rot ?? 0} def={0} min={-180} max={180} step={0.5} fmt={deg} set={(v) => mk({ rot: v })} done="Turned the mask" />
              <S label="Feather" k="mask.feather" value={m.feather ?? 0.02} def={0.02} min={0} max={0.4} step={0.005} fmt={pct} set={(v) => mk({ feather: v })} done="Mask feather" />
            </div>
            <Switch label="Invert" on={!!m.invert} set={(v) => eng.change(() => (mk({ invert: v || undefined }), (eng.label = `${v ? "Inverted" : "Uninverted"} the mask`)))} />
          </>
        ) : null}
      </Fold>
      <Fold id="qf-blend" title="Blend" sub={c.mode && c.mode !== "normal" ? MODE_NAMES[c.mode] : undefined}>
        <label className="el-field el-select">
          <span className="el-field-l">Mode</span>
          <select value={c.mode ?? "normal"} onChange={(ev) => eng.change(() => ((c.mode = ev.target.value === "normal" ? undefined : (ev.target.value as BlendMode)), (eng.label = `${MODE_NAMES[ev.target.value as BlendMode]} blend on ${c.name}`)))} aria-label="Blend mode">
            {BLEND_MODES.map((b) => (
              <option key={b} value={b}>
                {MODE_NAMES[b]}
              </option>
            ))}
          </select>
        </label>
      </Fold>
      {video ? (
        <Fold id="qf-clean" title="Clean up" sub={tagsOf(c).length ? "On" : undefined}>
          <Switch label="Reverse" on={!!c.reverse} set={() => reverseSel(eng)} />
          {clean("stabilize", "Stabilize")}
          {clean("denoise", "Reduce image noise")}
          {clean("deflicker", "Remove flicker")}
          {working}
        </Fold>
      ) : null}
    </>
  );
}

// ---------- the crop frame over the picture ----------
/**
 * Cropping in the viewer: the whole picture shows (the crop lifts while you work), the part cut away dimmed, edges and
 * corners to drag, the middle to move the crop. Each drag is one undo step.
 */
export function CropFrame({ eng, c, w, h, vz }: { eng: Engine; c: Clip; w: number; h: number; vz: { s: number; x: number; y: number } }) {
  const tf = c.tf ?? {};
  const k = tf.scale ?? 1;
  const rot = tf.rot ?? 0;
  const th = (-rot * Math.PI) / 180;
  const ox = (tf.x ?? 0) * w,
    oy = (tf.y ?? 0) * h;
  const cx = w / 2 + ox * Math.cos(th) - oy * Math.sin(th),
    cy = h / 2 + ox * Math.sin(th) + oy * Math.cos(th);
  const bw = w * k,
    bh = h * k;
  const cr = { l: c.crop?.l ?? 0, t: c.crop?.t ?? 0, r: c.crop?.r ?? 0, b: c.crop?.b ?? 0 };
  const start = (how: string) => (ev: React.PointerEvent) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const el = ev.currentTarget as HTMLElement;
    el.setPointerCapture(ev.pointerId);
    const sx = ev.clientX,
      sy = ev.clientY;
    const c0 = { ...cr };
    const r = (rot * Math.PI) / 180;
    const mv = (e: PointerEvent) => {
      // the pointer's move in the picture's own frame (back through its turn), as parts of its width and height
      const dx = (e.clientX - sx) / vz.s,
        dy = (e.clientY - sy) / vz.s;
      const ux = (dx * Math.cos(r) - dy * Math.sin(r)) / bw,
        uy = (dx * Math.sin(r) + dy * Math.cos(r)) / bh;
      const n = { ...c0 };
      if (how === "move") {
        const mx = clamp(ux, -c0.l, c0.r),
          my = clamp(uy, -c0.t, c0.b);
        n.l = c0.l + mx;
        n.r = c0.r - mx;
        n.t = c0.t + my;
        n.b = c0.b - my;
      } else {
        if (how.includes("w")) n.l = clamp(c0.l + ux, 0, 0.95 - c0.r);
        if (how.includes("e")) n.r = clamp(c0.r - ux, 0, 0.95 - c0.l);
        if (how.includes("n")) n.t = clamp(c0.t + uy, 0, 0.95 - c0.b);
        if (how.includes("s")) n.b = clamp(c0.b - uy, 0, 0.95 - c0.t);
      }
      const z = (v: number) => (v > 0.002 ? +v.toFixed(4) : undefined);
      eng.live(() => {
        const o = { l: z(n.l), t: z(n.t), r: z(n.r), b: z(n.b) };
        c.crop = o.l || o.t || o.r || o.b ? o : undefined;
      });
    };
    const up = () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      eng.settle(`Cropped ${c.name}`);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  const H: [string, number, number][] = [
    ["nw", 0, 0],
    ["n", 0.5, 0],
    ["ne", 1, 0],
    ["e", 1, 0.5],
    ["se", 1, 1],
    ["s", 0.5, 1],
    ["sw", 0, 1],
    ["w", 0, 0.5],
  ];
  return (
    <div className="el-sel qf-cropsel" style={{ width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2, transform: `translate(${vz.x}px, ${vz.y}px) scale(${vz.s})` }}>
      <div className="qf-cropbox" style={{ left: cx - bw / 2, top: cy - bh / 2, width: bw, height: bh, transform: `rotate(${-rot}deg)`, ["--z" as string]: String(vz.s) }}>
        <div className="qf-crop" style={{ left: `${cr.l * 100}%`, top: `${cr.t * 100}%`, right: `${cr.r * 100}%`, bottom: `${cr.b * 100}%` }} onPointerDown={start("move")}>
          <i className="qf-third v1" />
          <i className="qf-third v2" />
          <i className="qf-third h1" />
          <i className="qf-third h2" />
          {H.map(([n, x, y]) => (
            <span key={n} className={`qf-ch ${n}`} style={{ left: `${x * 100}%`, top: `${y * 100}%` }} onPointerDown={start(n)} />
          ))}
        </div>
      </div>
      <button className="el-btn small qf-cropdone" onClick={() => setCropping(null)} title="Done  Enter">
        Done
      </button>
    </div>
  );
}
