import { useCallback, useEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { Icon } from "./icons";
import { src } from "./Item";

/**
 * Playing films. A broken-down film has one player on the board (its full-film video, or a hidden sound player when
 * the film has no video on the board), shared by the film, its sound timeline and the shots: play it from the timeline
 * and the film plays, scrub the film and the timeline follows, and the shot under the playhead lights up.
 *
 * Keys, wherever a film or a timeline has the focus, and on the board for the selected shot or clip: Space plays or
 * pauses. A tap on ← or → steps one frame; held, it speeds up into a slide. Shift with ← or → jumps to the cut before
 * or after. F goes full screen (when the player has the focus).
 */

const FPS = 24;
const players = new Map<string, HTMLMediaElement>();
const listeners = new Set<(film: string, t: number) => void>();

/** Tell everyone listening where this film is now. */
function announce(film: string, t: number) {
  for (const l of listeners) l(film, t);
}

/** The one player for a film: the one on the board if there is one, otherwise a hidden sound player made for it. */
export function playerFor(film: string): HTMLMediaElement {
  let el = players.get(film);
  if (!el) {
    el = new Audio(src(film));
    el.preload = "auto";
    hook(film, el);
    players.set(film, el);
  }
  return el;
}

function hook(film: string, el: HTMLMediaElement & { hooked?: boolean }) {
  if (el.hooked) return;
  el.hooked = true;
  let frame = 0;
  const tick = () => {
    announce(film, el.currentTime);
    if (!el.paused) frame = requestAnimationFrame(tick);
  };
  el.addEventListener("play", () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(tick);
  });
  // Screen refreshes can be held back (a hidden or covered window); the media's own clock keeps things moving.
  el.addEventListener("timeupdate", () => announce(film, el.currentTime));
  el.addEventListener("pause", () => announce(film, el.currentTime));
  el.addEventListener("seeked", () => announce(film, el.currentTime));
}

/**
 * Solo one layer of a film's sound (its voice, or everything but the voice): the film keeps playing with its own
 * sound muted and the layer's file follows its playhead. null goes back to the full mix.
 */
const solos = new Map<string, { el: HTMLAudioElement; off: () => void }>();
const soloListeners = new Set<() => void>();
export function soloOf(film: string) {
  return solos.get(film)?.el.dataset.layer ?? null;
}
export function setSolo(film: string, layer: string | null, file?: string) {
  const main = playerFor(film);
  solos.get(film)?.off();
  solos.delete(film);
  main.muted = false;
  if (layer && file) {
    const el = new Audio(src(file));
    el.dataset.layer = layer;
    el.preload = "auto";
    const sync = () => {
      if (Math.abs(el.currentTime - main.currentTime) > 0.08) el.currentTime = main.currentTime;
    };
    const play = () => {
      sync();
      void el.play();
    };
    const pause = () => el.pause();
    const drift = setInterval(() => !main.paused && sync(), 1000);
    main.addEventListener("play", play);
    main.addEventListener("pause", pause);
    main.addEventListener("seeked", sync);
    main.muted = true;
    el.currentTime = main.currentTime;
    if (!main.paused) void el.play();
    solos.set(film, {
      el,
      off: () => {
        clearInterval(drift);
        el.pause();
        main.removeEventListener("play", play);
        main.removeEventListener("pause", pause);
        main.removeEventListener("seeked", sync);
      },
    });
  }
  for (const l of soloListeners) l();
}
export function useSolo(film: string | undefined) {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((x) => x + 1);
    soloListeners.add(l);
    return () => {
      soloListeners.delete(l);
    };
  }, []);
  return film ? soloOf(film) : null;
}

/**
 * The player in the right panel (the selected shot or clip). The board's own keys reach it: Space plays or pauses,
 * ← and → step frames, the same as when the player itself has the focus.
 */
type Active = { film: string; toggle: () => void; step: (dir: number, repeat: boolean, cut: boolean) => void };
let active: Active | null = null;
export const activePlayer = () => active;

/**
 * A frame chosen by stepping: the shot on the board shows it while you step, until the new still is saved (or the
 * film plays again).
 */
const stepped = new Map<string, number>();
const stepListeners = new Set<() => void>();
export function setStepped(film: string, t: number | null) {
  if (t === null) {
    if (!stepped.has(film)) return;
    stepped.delete(film);
  } else stepped.set(film, t);
  for (const l of stepListeners) l();
}
export function useStepped(film: string | undefined) {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!film) return;
    const l = () => bump((x) => x + 1);
    stepListeners.add(l);
    return () => {
      stepListeners.delete(l);
    };
  }, [film]);
  return film ? (stepped.get(film) ?? null) : null;
}

/** How far one press moves: a tap is one frame; held, each repeat moves a little further, up to two seconds. */
const framesFor = (held: number) => Math.min(48, 1 + Math.floor(held * held * 0.08));

/** Where a film's playhead is (seconds), or null while it has not been played or moved. */
export function usePlayhead(film: string | undefined) {
  const [t, setT] = useState<number | null>(null);
  useEffect(() => {
    if (!film) return;
    const l = (f: string, time: number) => {
      if (f === film) setT(time);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, [film]);
  return t;
}

/** True while the film is playing through [start, end): re-renders only when that changes. Paused, nothing is lit. */
export function useUnderPlayhead(film: string | undefined, start: number, end: number) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!film) return;
    const l = (f: string, time: number) => {
      if (f === film) setOn(time >= start && time < end && !(players.get(f)?.paused ?? true));
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, [film, start, end]);
  return on;
}

/** The keys for moving through a film: frame steps that speed up when held, cut jumps, play and pause. */
export function useScrubKeys(get: () => HTMLMediaElement | null, cuts: number[], range?: [number, number], onFull?: () => void) {
  const held = useRef(0);
  return useCallback(
    (e: RKeyboardEvent) => {
      const el = get();
      if (!el) return;
      const [lo, hi] = range ?? [0, el.duration || Infinity];
      const go = (t: number) => {
        el.currentTime = Math.min(hi, Math.max(lo, t));
      };
      if (e.key === " ") {
        if (el.paused) void el.play();
        else el.pause();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const dir = e.key === "ArrowRight" ? 1 : -1;
        el.pause();
        if (e.shiftKey) {
          const now = el.currentTime;
          const next = dir > 0 ? cuts.find((c) => c > now + 0.02) : [...cuts].reverse().find((c) => c < now - 0.02);
          go(next ?? (dir > 0 ? hi : lo));
        } else {
          // One frame per tap; held down, each repeat moves a little further, up to two seconds a step.
          held.current = e.repeat ? held.current + 1 : 0;
          go(el.currentTime + (dir * framesFor(held.current)) / FPS);
        }
      } else if ((e.key === "f" || e.key === "F") && onFull) {
        onFull();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    },
    [get, cuts, range, onFull],
  );
}

export const clock = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
};

/**
 * A film or a slice of it, with its own controls: play, a scrub bar with the cuts marked, frame steps, the time and
 * full screen. `share` makes it the film's player on the board (the timeline and the shots follow it).
 */
export function Player({
  film,
  start = 0,
  end,
  cuts = [],
  share = false,
  loop = false,
  autoPlay = false,
  bare = false,
  main = false,
  onSettle,
}: {
  film: string;
  start?: number;
  end?: number;
  cuts?: number[];
  share?: boolean;
  loop?: boolean;
  autoPlay?: boolean;
  bare?: boolean;
  /** The right panel's player: the board's Space and arrow keys drive it. */
  main?: boolean;
  /** Called when stepping or scrubbing stops on a frame (paused): the shot keeps that frame. */
  onSettle?: (t: number) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [t, setT] = useState(start);
  const [playing, setPlaying] = useState(false);
  const [dur, setDur] = useState(end ?? 0);
  // Shots play by themselves without sound; the speaker turns sound on, and that choice is remembered.
  const [muted, setMuted] = useState(() => autoPlay && localStorage.getItem("shotSound") !== "on");
  const hi = end ?? dur;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (share) {
      const before = players.get(film);
      if (before && before !== el) before.pause();
      players.set(film, el);
      hook(film, el);
    }
    el.currentTime = start;
    const onTime = () => {
      // A slice never shows what comes before it (a seek can be lost while the file loads).
      if (el.currentTime < start - 0.1 && !el.seeking) el.currentTime = start;
      setT(el.currentTime);
      // A slice stops (or loops) at its end.
      if (end !== undefined && el.currentTime >= end - 0.01) {
        if (loop) el.currentTime = start;
        else el.pause();
      }
    };
    let frame = 0;
    const tick = () => {
      onTime();
      if (!el.paused) frame = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPlaying(true);
      frame = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setPlaying(false);
      onTime();
    };
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("seeked", onTime);
    // Before the file is loaded a seek is lost, so the slice's start is set again once it is.
    const onMeta = () => {
      setDur(el.duration);
      if (Math.abs(el.currentTime - start) > 0.05 && (el.currentTime < start || (end !== undefined && el.currentTime > end))) el.currentTime = start;
    };
    if (el.readyState >= 1) onMeta();
    el.addEventListener("loadedmetadata", onMeta);
    if (autoPlay) void el.play().catch(() => {});
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("seeked", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      if (share && players.get(film) === el) players.delete(film);
    };
  }, [film, start, end, share, loop, autoPlay]);
  const full = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen();
  }, []);
  // Stepping (keys, the ‹ › buttons, the scrub bar) stops on a frame; a moment later the shot keeps it.
  const settle = useRef({ timer: 0, fire: () => {} });
  const settled = useRef(onSettle);
  settled.current = onSettle;
  const moved = useCallback(() => {
    const el = ref.current;
    if (!el || !settled.current) return;
    setStepped(film, el.currentTime);
    clearTimeout(settle.current.timer);
    settle.current.fire = () => {
      settle.current.timer = 0;
      if (el.paused) settled.current?.(el.currentTime);
    };
    settle.current.timer = window.setTimeout(() => settle.current.fire(), 700);
  }, [film]);
  useEffect(() => {
    const el = ref.current;
    const play = () => {
      clearTimeout(settle.current.timer);
      settle.current.timer = 0;
      setStepped(film, null);
    };
    el?.addEventListener("play", play);
    return () => {
      el?.removeEventListener("play", play);
      // Deselecting right after a step still keeps the frame.
      if (settle.current.timer) {
        clearTimeout(settle.current.timer);
        settle.current.fire();
      }
    };
  }, [film]);
  const scrub = useScrubKeys(() => ref.current, cuts, [start, hi || Infinity], full);
  const keys = (e: RKeyboardEvent) => {
    scrub(e);
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") moved();
  };
  const toggle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) {
      if (end !== undefined && el.currentTime >= end - 0.02) el.currentTime = start;
      void el.play();
    } else el.pause();
  }, [start, end]);
  /** Move by frames (a cut with `cut`), within the slice. */
  const step = useCallback(
    (dir: number, frames: number, cut = false) => {
      const el = ref.current;
      if (!el) return;
      el.pause();
      const lo = start;
      const top = hi || el.duration || Infinity;
      let t = el.currentTime + (dir * frames) / FPS;
      if (cut) t = (dir > 0 ? cuts.find((c) => c > el.currentTime + 0.02) : [...cuts].reverse().find((c) => c < el.currentTime - 0.02)) ?? (dir > 0 ? top : lo);
      el.currentTime = Math.min(top - 0.5 / FPS, Math.max(lo, t));
      moved();
    },
    [start, hi, cuts, moved],
  );
  const heldKeys = useRef(0);
  useEffect(() => {
    if (!main) return;
    const me: Active = {
      film,
      toggle,
      step: (dir, repeat, cut) => {
        heldKeys.current = repeat ? heldKeys.current + 1 : 0;
        step(dir, framesFor(heldKeys.current), cut);
      },
    };
    active = me;
    return () => {
      if (active === me) active = null;
    };
  }, [main, film, toggle, step]);
  /** The ‹ › buttons: a click steps one frame; held, they keep stepping and speed up, like holding an arrow key. */
  const hold = (dir: number) => (e: RPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    let n = 0;
    step(dir, 1);
    let timer = window.setTimeout(function again() {
      n += 1;
      step(dir, framesFor(n));
      timer = window.setTimeout(again, 60);
    }, 380);
    const off = () => {
      clearTimeout(timer);
      window.removeEventListener("pointerup", off);
      window.removeEventListener("pointercancel", off);
    };
    window.addEventListener("pointerup", off);
    window.addEventListener("pointercancel", off);
  };
  const seekAt = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    if (ref.current && hi) ref.current.currentTime = start + f * (hi - start);
  };
  const span = Math.max(0.001, (hi || 1) - start);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div ref={wrap} className={`fp${playing ? " playing" : ""}`} tabIndex={0} onKeyDown={keys}>
      <video ref={ref} src={src(film)} playsInline preload="auto" muted={muted} onClick={toggle} />
      {bare ? (
        // The film on the board is a viewer: its timeline below is the control. Click plays, ⤢ goes full screen.
        <button className="fp-full" onPointerDown={stop} onClick={full} title="Full screen  F">
          ⤢
        </button>
      ) : null}
      <div className={`fp-bar${bare ? " bare" : ""}`} onPointerDown={stop} onDoubleClick={stop}>
        <div
          className="fp-scrub"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            ref.current?.pause();
            seekAt(e);
          }}
          onPointerMove={(e) => e.buttons && seekAt(e)}
          onPointerUp={moved}
        >
          <span className="fp-track">
            <span className="fp-fill" style={{ width: `${Math.min(100, Math.max(0, ((t - start) / span) * 100))}%` }} />
          </span>
          {cuts
            .filter((c) => c > start && c < hi)
            .map((c) => (
              <span key={c} className="fp-cut" style={{ left: `${((c - start) / span) * 100}%` }} />
            ))}
        </div>
        <div className="fp-row">
          <button className="fp-btn" onClick={toggle} title={playing ? "Pause  Space" : "Play  Space"}>
            {playing ? "❚❚" : "▶"}
          </button>
          <span className="fp-time">
            {clock(Math.max(0, t - start))} <span>/ {clock(span)}</span>
          </span>
          <span className="fp-gap" />
          <button
            className={`fp-btn${muted ? "" : " on"}`}
            onClick={() => {
              setMuted((m) => {
                if (autoPlay) localStorage.setItem("shotSound", m ? "on" : "off");
                return !m;
              });
            }}
            title={muted ? "Sound on" : "Sound off"}
          >
            {muted ? Icon.muted : Icon.sound}
          </button>
          <button className="fp-btn" onPointerDown={hold(-1)} title="One frame back  ←  (hold to keep going)">
            ‹
          </button>
          <button className="fp-btn" onPointerDown={hold(1)} title="One frame on  →  (hold to keep going)">
            ›
          </button>
          <button className="fp-btn" onClick={full} title="Full screen  F">
            ⤢
          </button>
        </div>
      </div>
    </div>
  );
}
