import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./clipHover.css";
import type { Node } from "../types";
import { HW, type Engine } from "./engine";
import { plainMentions } from "../mentionText";
import { speedOf, type Clip } from "./model";

/**
 * Hovering a clip in the timeline for a moment (400 ms) shows a small card about it (round 5, M10): its name, how long it
 * plays, the part of its source it uses, what kind it is, the model and prompt when it was made, and how many
 * annotations sit on it. It goes as soon as the pointer moves off the clip, presses, or the film plays.
 */
export function ClipHover({ eng, canvas, nodes }: { eng: Engine | null; canvas: HTMLCanvasElement | null; nodes?: Node[] }) {
  const [card, setCard] = useState<{ c: Clip; x: number; y: number } | null>(null);
  const at = useRef({ x: 0, y: 0, down: false });
  /** The eye on the hovered clip (and on a hovered picture lane's header): turns it off for now (M11). */
  const [eye, setEye] = useState<{ clip?: string; lane?: string; x: number; y: number; off: boolean } | null>(null);
  const onEye = useRef(false);
  useEffect(() => {
    if (!eng || !canvas) return;
    let id = "",
      since = 0,
      raf = 0;
    const mv = (ev: PointerEvent) => void (at.current = { x: ev.clientX, y: ev.clientY, down: ev.buttons !== 0 });
    const down = () => void ((at.current.down = true), setCard(null), (since = performance.now()));
    const up = () => void (at.current.down = false);
    canvas.addEventListener("pointermove", mv);
    canvas.addEventListener("pointerdown", down);
    addEventListener("pointerup", up);
    canvas.addEventListener("pointerleave", () => ((id = ""), setCard(null)));
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const h = eng.hoverHit;
      // the eye: on the clip the pointer is on (kept while the pointer is on the eye itself)
      if (!onEye.current) {
        const cv = canvas.getBoundingClientRect();
        const c = h && !eng.playing ? eng.clip(h.id) : null;
        const ti = c ? eng.edit.tracks.findIndex((t) => t.id === c.track) : -1;
        const lt = !c && eng.hoverTrack ? eng.edit.tracks.find((t) => t.id === eng.hoverTrack && t.kind === "video") : undefined;
        const next = c && ti >= 0 && eng.X(c.start + c.dur) - eng.X(c.start) > 34
          ? { clip: c.id, x: cv.left + Math.min(eng.X(c.start + c.dur), cv.width) - 24, y: cv.top + eng.trackY(ti) + eng.th(eng.edit.tracks[ti]) - 28, off: !!c.off }
          : lt
            ? { lane: lt.id, x: cv.left + HW - 46, y: cv.top + eng.trackY(eng.edit.tracks.indexOf(lt)) + 6, off: !!lt.mute }
            : null;
        setEye((was) => (was?.clip === next?.clip && was?.lane === next?.lane && was?.x === next?.x && was?.y === next?.y && was?.off === next?.off ? was : next));
      }
      const now = h && h.zone === "body" && !eng.playing && !at.current.down ? h.id : "";
      if (now !== id) {
        id = now;
        since = performance.now();
        setCard(null);
        return;
      }
      if (id && performance.now() - since > 400) {
        const c = eng.clip(id);
        setCard((was) => (was?.c.id === id ? was : c ? { c, x: at.current.x, y: at.current.y } : null));
      }
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener("pointermove", mv);
      canvas.removeEventListener("pointerdown", down);
      removeEventListener("pointerup", up);
    };
  }, [eng, canvas]);
  const eyeEl =
    eye && eng ? (
      <button
        className={`st-eye${eye.off ? " off" : ""}`}
        style={{ left: eye.x, top: eye.y }}
        onPointerEnter={() => (onEye.current = true)}
        onPointerLeave={() => (onEye.current = false)}
        onPointerDown={(ev) => ev.stopPropagation()}
        onClick={() => {
          if (eye.clip) {
            const c = eng.clip(eye.clip);
            const ids = c && eng.sel.has(c.id) ? [...eng.sel] : [eye.clip];
            eng.setOff(ids, !c?.off);
          } else if (eye.lane) {
            const t = eng.edit.tracks.find((x) => x.id === eye.lane);
            if (t) eng.setTrack(t.id, { mute: !t.mute });
          }
          setEye((x) => x && { ...x, off: !x.off });
        }}
        title={eye.lane ? (eye.off ? "Show this layer" : "Hide this layer") : eye.off ? "Turn it back on" : "Turn it off for now (hidden and silent)"}
        aria-label={eye.off ? "Turn on" : "Turn off"}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
          <circle cx="12" cy="12" r="2.8" />
          {eye.off ? <path d="M4 4l16 16" /> : null}
        </svg>
      </button>
    ) : null;
  const host = canvas?.closest(".studio.el") ?? document.body;
  if (!card || !eng) return eyeEl ? createPortal(eyeEl, host) : null;
  const { c } = card;
  const sp = speedOf(c);
  const made = c.ai ? { model: c.ai.model, prompt: c.ai.prompt } : madeOf(c, nodes);
  const notes = (eng.edit.notes ?? []).filter((n) => n.t >= c.start - 1e-3 && n.t <= c.start + c.dur + 1e-3).length;
  const kind = c.ai ? `AI edit · ${c.ai.tool}` : c.kind === "audio" ? (c.stem && c.stem !== "mix" ? `Sound · ${c.stem}` : "Sound") : c.kind === "still" ? "Still" : c.kind === "text" ? "Text" : "Clip";
  const rows: [string, string][] = [
    ["Length", sec(c.dur) + (Math.abs(sp - 1) > 0.01 ? ` at ${+sp.toFixed(2)}x` : "")],
    ...(c.kind === "text" ? [] : ([["Source", `${stamp(c.in)} to ${stamp(c.in + c.dur * sp)}`]] as [string, string][])),
    ["Kind", kind],
    ...(made?.model ? ([["Model", made.model]] as [string, string][]) : []),
    ...(made?.prompt ? ([["Prompt", plainMentions(made.prompt)]] as [string, string][]) : []),
    ...(notes ? ([["Annotations", String(notes)]] as [string, string][]) : []),
  ];
  // above the pointer, kept on screen
  const W = 260;
  const left = Math.max(8, Math.min(innerWidth - W - 8, card.x + 12));
  return createPortal(
    <>
    {eyeEl}
    <div className="st-hovercard" role="tooltip" style={{ left, bottom: innerHeight - card.y + 14, width: W }}>
      <b>{c.name || "Clip"}</b>
      {rows.map(([k, v]) => (
        <div key={k} className="st-hc-row">
          <span>{k}</span>
          <span className={k === "Prompt" ? "st-hc-long" : ""}>{v}</span>
        </div>
      ))}
    </div>
    </>,
    host,
  );
}

/** A clip made on the board: the made node whose picture it plays. */
function madeOf(c: Clip, nodes?: Node[]) {
  if (!nodes) return null;
  const n = nodes.find((x) => x.made && (x.src === c.src || x.versions?.some((v) => v.src === c.src)));
  return n?.made ? { model: n.made.model, prompt: n.made.prompt } : null;
}
const sec = (t: number) => (t < 10 ? `${t.toFixed(1)} s` : `${Math.round(t)} s`);
const stamp = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
