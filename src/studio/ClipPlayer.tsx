import { useEffect, useRef, useState } from "react";
import { audio, loadBuffer, peaksOf, soundFile } from "./media";
import { speedOf, type Clip } from "./model";
import "./clipplayer.css";

/**
 * A player for the one sound clip you selected, in the details panel: play and pause, a step back and forward, and its
 * waveform to scrub (click or drag anywhere on it). It plays the clip on its own, at its own volume, for as long as it
 * is, and it can widen to the whole lane, to hear the piece in its surroundings. Starting it pauses the timeline.
 */
/** Start the player of clip `id` (from a menu): the details panel shows it, and it plays from the start. */
let pending: string | null = null;
export function playClip(id: string) {
  // the player may not be on screen yet (the panel was closed): it looks for this when it appears
  pending = id;
  window.setTimeout(() => window.dispatchEvent(new CustomEvent("shutta-play-clip", { detail: id })), 0);
}

export function ClipPlayer({ clip, onPlay }: { clip: Clip; onPlay?: () => void }) {
  const [wide, setWide] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buf, setBuf] = useState<AudioBuffer | null | undefined>(undefined);
  const file = soundFile(clip.src, clip.film, clip.stem);
  const a0 = clip.in;
  const a1 = clip.in + clip.dur * speedOf(clip);
  const lo = wide ? 0 : a0;
  const hi = wide ? (buf?.duration ?? a1) : a1;
  const [pos, setPos] = useState(a0);
  const run = useRef<{ node: AudioBufferSourceNode; at: number; from: number } | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    let on = true;
    setBuf(undefined);
    void loadBuffer(file).then((b) => on && setBuf(b));
    return () => {
      on = false;
    };
  }, [file]);
  // a new clip starts at its beginning, stopped
  useEffect(() => {
    stop();
    setPos(a0);
    setWide(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id]);
  useEffect(() => () => stop(), []);
  // asked from a menu: play once the sound is loaded
  const wantPlay = useRef(false);
  if (pending === clip.id) (pending = null), (wantPlay.current = true);
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== clip.id) return;
      pending = null;
      wantPlay.current = true;
      if (buf) (wantPlay.current = false), start(a0);
    };
    window.addEventListener("shutta-play-clip", on);
    return () => window.removeEventListener("shutta-play-clip", on);
  });
  useEffect(() => {
    if (buf && wantPlay.current) (wantPlay.current = false), start(a0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buf]);

  function stop() {
    cancelAnimationFrame(raf.current);
    const r = run.current;
    run.current = null;
    if (r) {
      r.node.onended = null;
      try {
        r.node.stop();
      } catch {}
    }
    setPlaying(false);
  }
  function start(from: number) {
    if (!buf) return;
    stop();
    onPlay?.();
    const ctx = audio();
    void ctx.resume();
    const at = from >= hi - 0.02 ? lo : Math.max(lo, from);
    const node = ctx.createBufferSource();
    node.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = Math.min(4, clip.gain ?? 1);
    node.connect(g).connect(ctx.destination);
    const t = ctx.currentTime + 0.01;
    node.start(t, at, Math.max(0.01, hi - at));
    run.current = { node, at: t, from: at };
    setPlaying(true);
    node.onended = () => {
      if (run.current?.node !== node) return;
      run.current = null;
      cancelAnimationFrame(raf.current);
      setPlaying(false);
      setPos(lo);
    };
    const tick = () => {
      const r = run.current;
      if (!r) return;
      setPos(Math.min(hi, r.from + Math.max(0, ctx.currentTime - r.at)));
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }
  const seek = (t: number) => {
    const to = Math.min(hi, Math.max(lo, t));
    setPos(to);
    if (playing) start(to);
  };
  const toggle = () => (playing ? stop() : start(pos));
  const step = (d: number) => seek(pos + d);

  // the waveform: the stem's peaks over the range, played part darker
  const cv = useRef<HTMLCanvasElement>(null);
  const p = peaksOf(clip.film);
  useEffect(() => {
    const el = cv.current;
    if (!el) return;
    const w = el.clientWidth || 240;
    const h = 40;
    const d = devicePixelRatio || 1;
    el.width = w * d;
    el.height = h * d;
    const g = el.getContext("2d")!;
    g.scale(d, d);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(el);
    const ink = css.color;
    const faint = css.getPropertyValue("--line-strong") || "rgba(128,128,128,.4)";
    const key = clip.stem === "vocals" ? "voice" : clip.stem || "mix";
    const arr = p ? ((p[key] as number[] | undefined) ?? (p.mix as number[] | undefined)) : undefined;
    const span = Math.max(0.001, hi - lo);
    const px = ((pos - lo) / span) * w;
    // the clip's own part, when the whole lane shows
    if (wide) {
      g.fillStyle = faint;
      g.globalAlpha = 0.35;
      g.fillRect(((a0 - lo) / span) * w, 0, ((a1 - a0) / span) * w, h);
      g.globalAlpha = 1;
    }
    for (let x = 0; x < w; x += 2) {
      let m = 0;
      if (p && Array.isArray(arr)) {
        const ta = lo + (x / w) * span;
        const tb = lo + ((x + 2) / w) * span;
        for (let i = Math.floor(ta * p.rate); i <= Math.floor(tb * p.rate) && i < arr.length; i++) if (i >= 0 && arr[i] > m) m = arr[i];
      }
      const v = Math.min(1, (m / 255) * (clip.gain ?? 1));
      if (v < 0.01) {
        g.fillStyle = faint;
        g.fillRect(x, h / 2 - 0.5, 1.3, 1);
        continue;
      }
      g.fillStyle = ink;
      g.globalAlpha = x <= px ? 1 : 0.45;
      const hh = Math.max(0.6, v * h * 0.5);
      g.fillRect(x, h / 2 - hh, 1.3, hh * 2);
      g.globalAlpha = 1;
    }
    g.fillStyle = ink;
    g.fillRect(Math.round(px) - 0.5, 0, 1.5, h);
  }, [p, clip.stem, clip.gain, lo, hi, pos, wide, a0, a1]);

  const scrub = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const el = e.currentTarget;
    const at = (cx: number) => {
      const r = el.getBoundingClientRect();
      return lo + ((cx - r.left) / r.width) * (hi - lo);
    };
    el.setPointerCapture(e.pointerId);
    const was = playing;
    if (was) stop();
    setPos(Math.min(hi, Math.max(lo, at(e.clientX))));
    const move = (ev: PointerEvent) => setPos(Math.min(hi, Math.max(lo, at(ev.clientX))));
    const up = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      const t = Math.min(hi, Math.max(lo, at(ev.clientX)));
      setPos(t);
      if (was) start(t);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, "0")}`;
  const ink = `var(--stem-${clip.stem === "vocals" ? "voice" : clip.stem === "mix" || !clip.stem ? "pic" : clip.stem})`;
  return (
    <div className="stx-cplayer" onKeyDown={(e) => e.stopPropagation()}>
      <canvas ref={cv} className="stx-cp-wave" style={{ color: ink }} onPointerDown={scrub} title="Click or drag to hear from there" />
      <div className="stx-cp-row">
        <button className="st-ib" onClick={() => step(-1)} title="Back 1 s" aria-label="Back 1 second" disabled={!buf}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M11 7l-5 5 5 5M18 7l-5 5 5 5" />
          </svg>
        </button>
        <button className="st-ib stx-cp-play" onClick={toggle} title={playing ? "Pause" : "Play this sound"} aria-label={playing ? "Pause" : "Play"} disabled={!buf}>
          {playing ? (
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
              <rect x="6.5" y="5" width="4" height="14" rx="1" />
              <rect x="13.5" y="5" width="4" height="14" rx="1" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5v13l10.5-6.5z" />
            </svg>
          )}
        </button>
        <button className="st-ib" onClick={() => step(1)} title="Forward 1 s" aria-label="Forward 1 second" disabled={!buf}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 7l5 5-5 5M13 7l5 5-5 5" />
          </svg>
        </button>
        <span className="stx-cp-time mono">
          {buf === null ? "Will not load" : buf === undefined ? "Loading" : `${clock(pos - lo)} / ${clock(hi - lo)}`}
        </span>
        <button
          className={`st-ib${wide ? " on" : ""}`}
          onClick={() => {
            const next = !wide;
            setWide(next);
            if (!next && (pos < a0 || pos > a1)) setPos(a0);
            if (playing) stop();
          }}
          title={wide ? "Only this clip" : "The whole lane around it"}
          aria-pressed={wide}
          disabled={!buf}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 12h16M7 8l-3 4 3 4M17 8l3 4-3 4" />
          </svg>
        </button>
      </div>
    </div>
  );
}
