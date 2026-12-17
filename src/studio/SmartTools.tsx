import type React from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { resolveAt } from "../../electron/warp.mjs";
import { startAiRange } from "./AiRange";
import type { Engine } from "./engine";
import { end, speedOf, type Clip } from "./model";
import { sizeOf } from "./render";
import { editModels, follow, isRelight, RELIGHT, smoothCopy, trackPicked, type Path } from "./smart";

/**
 * The clip panel's Smart tools (AI Tools tab; round 3, items 3 and 7): Edit with AI, the AI edit layer's versions,
 * Relight (a live code layer, plus Relight with AI when a model can), AI camera movement, Camera tracking (pick a box in
 * the viewer; Apple Vision follows it; a text card or a layer follows it by keys) and Smooth slow motion.
 */

type RowProps = { icon: string; title: string; sub: string; run: (e: React.MouseEvent) => void; off?: boolean };
type SliderProps = { label: string; value: number; min: number; max: number; step?: number; def?: number; fmt?: (v: number) => string; onLive: (v: number) => void; onDone: (reset?: boolean) => void };

// ---------- camera tracking: the pick in the viewer ----------

type Pick = { clip: string; state: "pick" | "busy" | "done"; path?: Path; error?: string };
let pick: Pick | null = null;
const subs = new Set<() => void>();
const setPick = (p: Pick | null) => ((pick = p), subs.forEach((f) => f()));
const usePick = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => pick);
/** Esc: the pick ends first. */
export const pickOpen = () => !!pick && pick.state === "pick";
export const closePick = () => setPick(null);

/**
 * Over the picture (inside the stage, so it scales with it): while picking, drag a box round what to follow; once
 * tracked, the box where the subject is at the playhead.
 */
export function TrackPick({ eng, toast }: { eng: Engine | null; toast: (t: string) => void }) {
  const p = usePick();
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<null | { x0: number; y0: number; x1: number; y1: number }>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (p?.state !== "done") return;
    let raf = 0;
    const loop = () => (tick((x) => x + 1), (raf = requestAnimationFrame(loop)));
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [p?.state]);
  if (!p || !eng) return null;
  const c = eng.clip(p.clip);
  if (!c) return null;
  const at = (ev: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) };
  };
  if (p.state === "done" && p.path) {
    if (!eng.sel.has(c.id) || eng.playing) return null;
    const pts = p.path.pts;
    const q = pts.reduce((a, b) => (Math.abs(b.t - eng.head) < Math.abs(a.t - eng.head) ? b : a), pts[0]);
    if (!q || eng.head < pts[0].t - 0.05 || eng.head > pts[pts.length - 1].t + 0.05) return null;
    return (
      <div className="tk-layer" ref={ref} aria-hidden="true">
        <span className="tk-box on" style={{ left: `${q.x * 100}%`, top: `${q.y * 100}%`, width: `${q.w * 100}%`, height: `${q.h * 100}%` }} />
      </div>
    );
  }
  const b = box && { x: Math.min(box.x0, box.x1), y: Math.min(box.y0, box.y1), w: Math.abs(box.x1 - box.x0), h: Math.abs(box.y1 - box.y0) };
  return (
    <div
      className={`tk-layer pick${p.state === "busy" ? " busy" : ""}`}
      ref={ref}
      onPointerDown={(ev) => {
        if (p.state !== "pick") return;
        ev.preventDefault();
        ev.stopPropagation();
        const a = at(ev);
        setBox({ x0: a.x, y0: a.y, x1: a.x, y1: a.y });
        (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
      }}
      onPointerMove={(ev) => box && p.state === "pick" && setBox({ ...box, ...((q) => ({ x1: q.x, y1: q.y }))(at(ev)) })}
      onPointerUp={() => {
        if (!b || p.state !== "pick") return;
        setBox(null);
        if (b.w < 0.02 || b.h < 0.02) return toast("Drag a box round what to follow");
        setPick({ ...p, state: "busy" });
        trackPicked(c, eng.head, b, sizeOf(eng.edit))
          .then((path) => (setPick({ clip: c.id, state: "done", path }), toast(`Followed it for ${(path.pts[path.pts.length - 1].t - path.pts[0].t).toFixed(1)} s. Pick what follows it in Smart tools`)))
          .catch((err) => (setPick({ ...p, state: "pick" }), toast(String((err as Error).message ?? err))));
      }}
    >
      {b ? <span className="tk-box" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} /> : null}
      <span className="tk-say">{p.state === "busy" ? "Following it…" : "Drag a box round what to follow"}</span>
    </div>
  );
}

// ---------- the panel ----------

export function SmartTools({ eng, c, Row, Slider, toast, only }: { eng: Engine; c: Clip; Row: (p: RowProps) => React.ReactElement; Slider: (p: SliderProps) => React.ReactElement; toast: (t: string) => void; /** one tool's part only (its page in AiTools) */ only?: "relight" | "track" | "smooth" }) {
  const p = usePick();
  const [relight, setRelight] = useState(isRelight(c.fx));
  const [smooth, setSmooth] = useState<string>("");
  const models = editModels();
  const pic = c.kind === "video" && !c.alpha;
  const slow = pic && speedOf(c) < 0.999 && !c.curve;
  // a smooth copy being made: ask how far it is until it is there
  useEffect(() => {
    if (!smooth || smooth === "on") return;
    const timer = setInterval(async () => {
      const s = await smoothCopy(c, false).catch(() => null);
      if (!s) return;
      if (s.state === "done" && s.src) {
        clearInterval(timer);
        setSmooth("");
        eng.label = `Smooth slow motion on ${c.name}`;
        eng.change(() => (c.smooth = { src: s.src!, in: c.in, dur: c.dur, speed: speedOf(c) }));
        toast(`Smooth slow motion on ${c.name}`);
      } else if (s.state === "error") (clearInterval(timer), setSmooth(""), toast(s.error ?? "Smooth slow motion did not work"));
      else setSmooth(`${Math.round((s.progress ?? 0) * 100)}%`);
    }, 1000);
    return () => clearInterval(timer);
  }, [smooth === "" || smooth === "on" ? smooth : "busy", c.id]); // eslint-disable-line

  const fx = isRelight(c.fx) ? c.fx! : null;
  const dial = (i: number, label: string, fmt: (v: number) => string) => (
    <Slider
      label={label}
      value={fx?.params?.[i] ?? RELIGHT.params![i]}
      min={0}
      max={1}
      step={0.01}
      def={RELIGHT.params![i]}
      fmt={fmt}
      onLive={(v) =>
        eng.live(() => {
          const params = [...(isRelight(c.fx) ? (c.fx!.params ?? RELIGHT.params!) : RELIGHT.params!)] as [number, number, number, number];
          params[i] = v;
          c.fx = { ...RELIGHT, params };
        })
      }
      onDone={(reset) => eng.settle(reset ? `Reset the light's ${label.toLowerCase()} on ${c.name}` : `Relit ${c.name}`)}
    />
  );
  const overlapping = eng.edit.clips.filter((k) => k.id !== c.id && k.kind !== "audio" && k.track !== c.track && !k.keys?.["tf.x"]?.length && p?.path && k.start < p.path.pts[p.path.pts.length - 1].t && end(k) > p.path.pts[0].t);
  const tracked = p?.state === "done" && p.clip === c.id && p.path;
  const followIt = (f: Clip) => {
    eng.label = `${f.name} follows ${c.name}`;
    eng.change(() => void follow(f, tracked as Path));
    toast(`${f.name} follows it (keys on its position)`);
  };
  const textFollows = () => {
    const path = tracked as Path;
    const p0 = path.pts[0],
      pn = path.pts[path.pts.length - 1];
    eng.seek(p0.t);
    eng.addText("Text");
    const f = [...eng.sel].map(eng.clip)[0];
    if (!f) return;
    eng.label = `A text card follows ${c.name}`;
    eng.change(() => {
      f.start = p0.t;
      f.dur = Math.max(0.5, pn.t - p0.t);
      f.text = { ...(f.text ?? { value: "Text" }), size: 5, y: 0.5 };
      // just above the subject, centred on it
      f.tf = { x: +(p0.x + p0.w / 2 - 0.5).toFixed(4), y: +(Math.max(0.06, p0.y - 0.05) - 0.5).toFixed(4) };
      follow(f, path);
    });
    toast("A text card follows it. Double-click it to change the words");
  };
  const show = (k: string) => !only || only === k;
  return (
    <>
      {pic ? (
        <>
          {only ? null : <div className="el-label">Smart tools</div>}
          {show("relight") ? (
          <Row
            icon="sun"
            title="Relight"
            sub={fx ? "On: drag the dials" : c.fx ? `Light from one side (replaces ${c.fx.name})` : "Light from one side, live"}
            run={() => {
              if (!isRelight(c.fx)) {
                eng.label = `Relit ${c.name}`;
                eng.change(() => (c.fx = { ...RELIGHT, params: [...RELIGHT.params!] as [number, number, number, number] }));
              }
              setRelight((x) => !x || !isRelight(c.fx));
            }}
          />
          ) : null}
          {relight && fx && show("relight") ? (
            <div className="sm-dials">
              {dial(0, "Direction", (v) => `${Math.round(v * 360)} °`)}
              {dial(1, "Softness", (v) => `${Math.round(v * 100)} %`)}
              {dial(2, "Warmth", (v) => (v < 0.45 ? "Cool" : v > 0.55 ? "Warm" : "Neutral"))}
              {dial(3, "Strength", (v) => `${Math.round(v * 100)} %`)}
              <button className="el-btn small" onClick={() => (setRelight(false), (eng.label = `Took the light off ${c.name}`), eng.change(() => (c.fx = null)))}>
                Take it off
              </button>
            </div>
          ) : null}
          {models.length && show("relight") ? <Row icon="wand" title="Relight with AI" sub="Describe the light; a model makes the shot again" run={() => startAiRange(eng, c, "Change only the lighting: ", { tool: "Relight", whole: true })} /> : null}
          {only ? null : <Row
            icon="move"
            title="AI camera movement"
            sub={models.length ? "Describe a camera move; a model makes it" : "No model on your key does this: use a camera move (Media, Moves)"}
            run={() => (models.length ? startAiRange(eng, c, "The same shot with a slow push in", { tool: "Camera move", whole: true }) : toast("Drag a camera move from Media (the Moves filter) onto the clip"))}
          />}
          {show("track") ? (
          <Row
            icon="target"
            title="Camera tracking"
            sub={p?.clip === c.id ? (p.state === "pick" ? "Drag a box round it in the picture" : p.state === "busy" ? "Following it…" : "Tracked: pick what follows it") : "Pick a subject; a text or layer follows it"}
            run={() => (eng.pause(), setPick({ clip: c.id, state: "pick" }))}
          />
          ) : null}
          {tracked && show("track") ? (
            <div className="sm-follow">
              <button className="el-btn small" onClick={textFollows}>
                Text follows it
              </button>
              {overlapping.map((k) => (
                <button key={k.id} className="el-btn small" onClick={() => followIt(k)}>
                  {k.name.slice(0, 24)} follows it
                </button>
              ))}
            </div>
          ) : null}
          {slow && show("smooth") ? (
            <Row
              icon="speed"
              title="Smooth slow motion"
              sub={c.smooth ? "On: new frames in between. Click to turn off" : smooth ? `Making the frames in between: ${smooth}` : `At ${speedOf(c).toFixed(2)}x: make frames in between`}
              off={!!smooth && !c.smooth}
              run={() => {
                if (c.smooth) {
                  eng.label = `Smooth slow motion off on ${c.name}`;
                  return eng.change(() => delete c.smooth);
                }
                void smoothCopy(c, true)
                  .then((s) => setSmooth(s.state === "done" ? "0%" : `${Math.round((s.progress ?? 0) * 100)}%`))
                  .catch((err) => toast(String((err as Error).message ?? err)));
              }}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** The frame of a clip at the playhead (its keys too), for showing where a picked box sits. */
export const frameAtHead = (eng: Engine, c: Clip) => resolveAt(c, Math.min(c.dur, Math.max(0, eng.head - c.start))).tf;
