import { memo, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { Icon } from "./icons";
import { hold, poke, register } from "./load";
import { usePreview } from "./previews";
import { modelOf } from "./make";
import { useMentionPicker } from "./Mentions";
import { Player, clock, playerFor, setSolo, usePlayhead, useScrubKeys, useSolo, useStepped, useUnderPlayhead } from "./Player";
import { studyBrief } from "./soundStudy";
import { SOUND_LINE, type Node, type NodeType, type SoundEvent, type Version } from "./types";

export const src = (p: string) => (p.startsWith("/") ? p : `/files/${p}`);

/** What the canvas does when you touch an item. Built once by the canvas, so items only redraw when they change. */
export type Handlers = {
  down: (e: PointerEvent, n: Node) => void;
  resize: (e: PointerEvent, n: Node, dir: string) => void;
  connect: (e: PointerEvent, n: Node) => void;
  edit: (n: Node) => void;
  save: (n: Node, patch: Partial<Node>) => void;
  generate: (n: Node) => void;
  /** A failed take: run its card again, or ask Claude to fix the prompt. */
  retry: (n: Node) => void;
  fix: (n: Node) => void;
  /** A made picture: show another of its versions. */
  version: (n: Node, i: number) => void;
};

type Props = {
  node: Node;
  /** Close enough to play videos (films now wake on hover or selection; kept for the canvas). */
  near: boolean;
  /** Too small on screen to show a section's name. */
  tiny: boolean;
  selected: boolean;
  handle: boolean;
  editing: boolean;
  dim: boolean;
  flash: boolean;
  /** The take a block uses in the film. */
  picked: boolean;
  /** generate: how many things it uses, how many takes it made, and @names that match no asset. */
  inputs: number;
  takes: number;
  unknown: string;
  on: Handlers;
};

/** One frame of a film, laid over a shot's picture while you step through it. */
function FrameAt({ film, t }: { film: string; t: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.readyState >= 1) el.currentTime = t;
    else el.onloadedmetadata = () => (el.currentTime = t);
  }, [t]);
  return <video ref={ref} className="frame-at" src={src(film)} muted playsInline preload="auto" />;
}

export const Item = memo(function Item(p: Props) {
  const { node, on } = p;
  const root = useRef<HTMLDivElement>(null);
  // A breakdown shot lights up while its film plays through it (on the board or in its sound timeline).
  const shotFilm = node.shot && /-shot-\d+$/.test(node.id) && node.src ? node.src.replace(/\/[^/]+$/, ".mp4") : undefined;
  const shotStart = Number(node.shot?.start ?? 0);
  const shotEnd = shotStart + Number(node.shot?.seconds ?? 0);
  const playing = useUnderPlayhead(shotFilm, shotStart, shotEnd);
  // Stepping through this shot (arrow keys, or the panel's ‹ ›): it shows that frame until the still is saved.
  const steppedAt = useStepped(p.selected ? shotFilm : undefined);
  const stepAt = steppedAt !== null && steppedAt >= shotStart - 0.05 && steppedAt <= shotEnd + 0.05 ? steppedAt : null;
  // The version strip loads its frames the first time the pointer comes over the picture, then stays.
  const [peek, setPeek] = useState(false);
  const grows = node.type === "note" || node.type === "text" || node.type === "generate";
  const style: CSSProperties = {
    left: node.x,
    top: node.y,
    width: node.w,
    ...(grows ? { minHeight: node.h } : { height: node.h }),
    ...(node.type === "text" ? { fontSize: node.size ?? 32 } : {}),
  };
  const cls = [
    "node",
    node.type,
    p.selected && "selected",
    playing && "playing",
    node.whole && "whole",
    p.editing && "editing",
    p.dim && "dim",
    p.flash && "flash",
    node.skipped && "skipped",
  ]
    .filter(Boolean)
    .join(" ");
  const dbl = (e: MouseEvent) => {
    e.stopPropagation();
    // a full sound strip is for scrubbing; the one-line sound opens the film in the Studio
    if (node.type !== "sound" || node.h <= SOUND_LINE + 8) on.edit(node);
  };
  const handles = p.handle ? (
    <>
      {["n", "s", "e", "w", "ne", "nw", "se", "sw"].map((dir) => (
        <div key={dir} className={`rz rz-${dir}`} onPointerDown={(e) => on.resize(e, node, dir)} />
      ))}

    </>
  ) : null;

  if (node.type === "section") {
    // Only the name grabs a section; inside it, the canvas behaves as empty space.
    return (
      <div className={cls} style={style} data-id={node.id}>
        {p.editing ? (
          <Editor value={node.title ?? ""} kind="section" onDone={(v) => on.save(node, { title: v })} />
        ) : (
          <div className="section-title" style={p.tiny ? { visibility: "hidden" } : undefined} onPointerDown={(e) => on.down(e, node)} onDoubleClick={dbl}>
            {node.beat && node.title?.toLowerCase() !== node.beat ? <span className="beat">{node.beat}</span> : null}
            {node.title || "Untitled section"}
          </div>
        )}
        {handles}
      </div>
    );
  }

  const tag = node.name && (node.type === "image" || node.type === "video") ? (
    <div className="name-tag">
      @{node.name}
    </div>
  ) : null;
  const badges =
    node.liked || node.comments?.length || p.picked ? (
      <div className="badges">
        {p.picked ? <span className="badge pick" title="In the film">{Icon.film}</span> : null}
        {node.liked ? <span className="badge like">{Icon.heart(true)}</span> : null}
        {node.comments?.length ? (
          <span className="badge" title={`${node.comments.length} annotation${node.comments.length === 1 ? "" : "s"}`}>
            {Icon.annotation}
            {node.comments.length}
          </span>
        ) : null}
      </div>
    ) : null;

  return (
    <div ref={root} className={cls} style={style} data-id={node.id} onPointerDown={(e) => on.down(e, node)} onPointerEnter={!peek && (node.versions?.length ?? 0) >= 3 ? () => setPeek(true) : undefined} onDoubleClick={dbl}>
      {node.type === "note" && !p.editing ? <NoteText text={node.text ?? ""} /> : null}
      {node.type === "text" && !p.editing ? <div className="text-body">{node.text || <span className="empty">Text</span>}</div> : null}
      {node.made ? (
        <MadeMedia node={node} active={p.selected} peek={peek || !!p.selected} on={on} />
      ) : (node.type === "image" || node.type === "video") && (node.status === "queued" || node.status === "running") ? (
        <Pending node={node} />
      ) : (node.type === "image" || node.type === "video") && node.status === "error" ? (
        <div className="media failed">
          <span>{node.error ?? "This take failed."}</span>
          <span className="failed-actions">
            <button onPointerDown={(e) => e.stopPropagation()} onClick={() => on.retry(node)} title={/charged/i.test(node.error ?? "") ? undefined : "Nothing was charged for it."}>
              Try again
            </button>
            <button onPointerDown={(e) => e.stopPropagation()} onClick={() => on.fix(node)}>
              Fix with Claude
            </button>
          </span>
        </div>
      ) : node.type === "image" ? (
        <div className="media" style={{ background: node.bg }}>
          <Picture path={node.src ?? ""} contain={!!node.bg} />
          {stepAt !== null && shotFilm ? <FrameAt film={shotFilm} t={stepAt} /> : null}
        </div>
      ) : null}
      {node.type === "audio" ? <AudioCard node={node} /> : null}
      {node.type === "sound" && node.audio ? (
        node.h <= SOUND_LINE + 8 ? (
          <div className="sound-line" title="Double-click to open the film in the Studio: stems, hits and the mix">
            <span className="mono">SOUND</span>
            <span>
              {node.audio.duration ? `${node.audio.duration.toFixed(1)} s` : ""}
              {node.audio.words?.length ? ` · ${node.audio.words.length} words` : ""}
              {node.audio.layers ? " · split into voice and music" : ""}
            </span>
          </div>
        ) : (
          <SoundStrip audio={node.audio} width={node.w - 24} />
        )
      ) : null}
      {node.type === "video" && node.whole && node.src ? (
        <RangeMark film={node.src} name={node.caption || node.title || "Film"} time={() => playerFor(node.src!).currentTime} length={() => playerFor(node.src!).duration}>
          <Player film={node.src} cuts={node.cuts ?? []} share bare />
        </RangeMark>
      ) : null}
      {node.type === "video" && !node.whole && !node.made && node.src && node.status !== "error" && node.status !== "queued" && node.status !== "running" ? <Video path={node.src} active={p.selected} /> : null}
      {node.type === "link" && !p.editing ? (
        <div className="link-body">
          <a href={node.url} target="_blank" rel="noreferrer" onPointerDown={(e) => e.stopPropagation()}>
            {node.url}
          </a>
          {node.text ? <span>{node.text}</span> : null}
        </div>
      ) : null}
      {node.type === "generate" && !p.editing ? <Generate node={node} inputs={p.inputs} takes={p.takes} unknown={p.unknown} onGenerate={() => on.generate(node)} /> : null}
      {(node.type === "image" || node.type === "video") && node.caption && !p.editing ? (
        <div className="caption">{node.caption}</div>
      ) : null}
      {p.editing ? (
        <Editor
          value={node.type === "link" ? [node.url, node.text].filter(Boolean).join("\n") : ((node.type === "image" || node.type === "video" ? node.caption : node.text) ?? "")}
          kind={node.type}
          onDone={(v) => {
            if (node.type === "link") {
              const [url, ...rest] = v.split("\n");
              on.save(node, { url: url.trim(), text: rest.join("\n").trim() });
            } else if (node.type === "image" || node.type === "video") on.save(node, { caption: v });
            else {
              // Notes and cards grow while you type; keep the height they ended at, so lines and snapping fit.
              const h = root.current ? Math.round(root.current.offsetHeight) : node.h;
              on.save(node, Math.abs(h - node.h) > 2 && v.trim() ? { text: v, h } : { text: v });
            }
          }}
        />
      ) : null}
      {tag}
      {badges}
      {handles}
    </div>
  );
});

/**
 * A picture made here: the version on screen, or its progress or failure, and a small switcher through its versions
 * (shown on hover or when selected): arrows and one dot per version.
 */
function MadeMedia({ node, active, peek, on }: { node: Node; active: boolean; peek: boolean; on: Handlers }) {
  const versions = node.versions ?? [];
  const at = Math.min(node.shown ?? 0, Math.max(0, versions.length - 1));
  const v = versions[at];
  const stop = (e: React.PointerEvent | React.MouseEvent) => e.stopPropagation();
  const body =
    v && (v.status === "queued" || v.status === "running") ? (
      <Pending node={{ ...node, status: v.status, job: v.job }} />
    ) : v?.status === "error" ? (
      <div className="media failed">
        <span>{v.error ?? "This version failed."}</span>
        <span className="failed-actions">
          <button onPointerDown={stop} onClick={() => on.retry(node)} title={/charged/i.test(v.error ?? "") ? undefined : "Nothing was charged for it."}>
            Try again
          </button>
          <button onPointerDown={stop} onClick={() => on.fix(node)}>
            Fix with Claude
          </button>
        </span>
      </div>
    ) : node.type === "video" && node.src ? (
      <Video path={node.src} active={active} />
    ) : (
      <div className="media">{node.src ? <Picture path={node.src} contain={false} /> : null}</div>
    );
  return (
    <>
      {body}
      {versions.length >= 3 && peek ? (
        <VersionStrip node={node} versions={versions} at={at} on={on} />
      ) : versions.length === 2 ? (
        <div className="versions" onPointerDown={stop} onDoubleClick={stop}>
          <button onClick={() => on.version(node, (at + 1) % 2)} title="Previous version">
            ‹
          </button>
          {versions.map((x, i) => (
            <button key={i} className={`vdot${i === at ? " on" : ""}${x.status === "error" ? " bad" : x.src ? "" : " wait"}`} onClick={() => on.version(node, i)} title={`Version ${i + 1}`} />
          ))}
          <button onClick={() => on.version(node, (at + 1) % 2)} title="Next version">
            ›
          </button>
        </div>
      ) : null}
    </>
  );
}

/**
 * Three or more versions: small frames along the bottom of the picture, sized from its width so they always fit.
 * When there are more than fit, it shows the ones around the version on screen, with arrows to page.
 */
function VersionStrip({ node, versions, at, on }: { node: Node; versions: Version[]; at: number; on: Handlers }) {
  const stop = (e: React.PointerEvent | React.MouseEvent) => e.stopPropagation();
  const n = versions.length;
  const pad = node.w * 0.04;
  const gap = Math.max(3, node.w * 0.015);
  const room = node.w - pad * 2;
  const smallest = node.w * 0.13;
  const fit = Math.max(3, Math.floor((room + gap) / (smallest + gap)));
  const paging = n > fit;
  const shown = paging ? fit - 1 : n; // one slot goes to the arrows when paging
  const first = paging ? Math.min(Math.max(0, at - Math.floor(shown / 2)), n - shown) : 0;
  const size = Math.min(node.w * 0.2, (room - gap * (shown - 1) - (paging ? smallest : 0)) / shown);
  const tall = Math.min(1.35, Math.max(0.6, node.h / node.w));
  const step = (d: number) => on.version(node, (at + d + n) % n);
  return (
    <div className="vstrip" style={{ left: pad, right: pad, bottom: pad, gap }} onPointerDown={stop} onDoubleClick={stop}>
      {paging ? (
        <button className="vstrip-arrow" style={{ width: smallest / 2 - gap / 2, height: size * tall }} onClick={() => step(-1)} title="Previous version">
          ‹
        </button>
      ) : null}
      {versions.slice(first, first + shown).map((x, k) => {
        const i = first + k;
        return (
          <button
            key={i}
            className={`vthumb${i === at ? " on" : ""}${x.status === "error" ? " bad" : x.src ? "" : " wait"}`}
            style={{ width: size, height: size * tall }}
            onClick={() => on.version(node, i)}
            title={`Version ${i + 1} of ${n}`}
          >
            {x.src ? <img src={small(x.src, 160, node.type === "video" ? 0.1 : undefined)} alt="" draggable={false} loading="lazy" decoding="async" /> : null}
          </button>
        );
      })}
      {paging ? (
        <button className="vstrip-arrow" style={{ width: smallest / 2 - gap / 2, height: size * tall }} onClick={() => step(1)} title="Next version">
          ›
        </button>
      ) : null}
      {paging ? <span className="vstrip-count">{at + 1} / {n}</span> : null}
    </div>
  );
}

/**
 * A film's sound, measured: the loudness as a waveform, quiet stretches shaded, a hairline at every cut, and the
 * words said, placed where they are said (words close together are one phrase).
 */
/** A made sound on the board: play it, see what it is and how long; a shimmer while it is being made. */
function AudioCard({ node }: { node: Node }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const kind = node.say?.kind === "voice" ? "Voice" : node.say?.kind === "music" ? "Music" : "Effect";
  return (
    <div className={`audio-card${node.status === "running" ? " making" : ""}${node.status === "error" ? " failed" : ""}`}>
      <button
        className="audio-play"
        disabled={!node.src}
        onPointerDown={stop}
        onClick={() => {
          const el = ref.current;
          if (!el) return;
          if (el.paused) void el.play();
          else el.pause();
        }}
        title={playing ? "Pause" : "Play"}
      >
        {playing ? "❚❚" : "▶"}
      </button>
      <div className="audio-text">
        <span className="audio-title">{node.caption || node.say?.text}</span>
        <span className="audio-sub">
          {node.status === "running" ? `Making the ${kind.toLowerCase()}…` : node.status === "error" ? (node.error ?? "Failed") : `${kind} · ${clock(playing || t ? t : dur)}`}
        </span>
        <span className="audio-bar">
          <span style={{ width: dur ? `${(t / dur) * 100}%` : 0 }} />
        </span>
      </div>
      {node.src ? (
        <audio
          ref={ref}
          src={src(node.src)}
          preload="metadata"
          onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
          onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => (setPlaying(false), setT(0))}
        />
      ) : null}
    </div>
  );
}

/** One lane of the timeline: its name on the left (click to hear only it), its track on the right. */
function Lane({ name, solo, onSolo, children, tall }: { name: string; solo: boolean; onSolo?: () => void; children: React.ReactNode; tall?: boolean }) {
  return (
    <div className={`tl-lane${tall ? " tall" : ""}`}>
      <button className={`tl-name${solo ? " on" : ""}`} disabled={!onSolo} onPointerDown={(e) => e.stopPropagation()} onClick={onSolo} title={onSolo ? (name === "Mix" ? "Hear everything" : `Hear only the ${name.toLowerCase()}`) : undefined}>
        {name}
      </button>
      <div className="tl-track">{children}</div>
    </div>
  );
}

/**
 * A film's sound as a timeline, like an editor's: a ruler with the cuts, then lanes (Mix with its waveform, Voice
 * with what is said, Music with its parts, Effects with every named sound). Click or drag to move through the film,
 * Space plays, arrows step frames (hold to slide), shift with an arrow jumps cut to cut. Lane names solo a layer.
 */
function SoundStrip({ audio, width }: { audio: NonNullable<Node["audio"]>; width: number }) {
  const film = audio.film;
  const layers = audio.layers ?? null;
  const solo = useSolo(film);
  const t = usePlayhead(film);
  const [playing, setPlaying] = useState(false);
  const get = () => (film ? playerFor(film) : null);
  const keys = useScrubKeys(get, audio.cuts);
  useEffect(() => {
    if (!film) return;
    const el = playerFor(film);
    const on = () => setPlaying(!el.paused);
    el.addEventListener("play", on);
    el.addEventListener("pause", on);
    on();
    return () => {
      el.removeEventListener("play", on);
      el.removeEventListener("pause", on);
    };
  }, [film]);
  const [filmLength, setFilmLength] = useState(0);
  useEffect(() => {
    if (!film) return;
    const el = playerFor(film);
    const read = () => el.duration && Number.isFinite(el.duration) && setFilmLength(el.duration);
    read();
    el.addEventListener("loadedmetadata", read);
    return () => el.removeEventListener("loadedmetadata", read);
  }, [film]);
  // One length for the film and its timeline: the film's own once it is loaded.
  const D = filmLength || audio.duration || 1;
  const pct = (time: number) => `${(time / D) * 100}%`;
  const track = width - 64; // the lane names take the first 64 units
  // The mix, scaled to this film's own range so a film that is loud all the way through still shows its shape.
  const n = Math.max(1, audio.env.length);
  const sorted = [...audio.env].sort((a, b) => a - b);
  const lo = sorted[Math.floor(n * 0.05)] ?? 0;
  const hi = Math.max(lo + 1, sorted[n - 1] ?? 100);
  const h = (v: number) => Math.max(1, (Math.max(0, v - lo) / (hi - lo)) * 48);
  const wave = `${audio.env.map((v, i) => `${i},${50 - h(v)}`).join(" ")} ${audio.env.map((_, i) => `${n - 1 - i},${50 + h(audio.env[n - 1 - i])}`).join(" ")}`;
  // What is said, as phrases: a pause or a cut ends one.
  const phrases: { t: number; end: number; text: string }[] = [];
  for (const w of audio.words) {
    const last = phrases[phrases.length - 1];
    const cut = audio.cuts.some((c) => last && c > last.end && c <= w.t);
    if (last && !cut && w.t - last.end < 0.45) {
      last.text += ` ${w.text}`;
      last.end = w.t + w.d;
    } else phrases.push({ t: w.t, end: w.t + w.d, text: w.text });
  }
  // Music parts: the surest part at each moment, one row.
  const music = [...(layers?.music ?? [])].sort((a, b) => b.score - a.score).reduce<SoundEvent[]>((row, e) => (row.some((r) => r.t < e.t + e.d && e.t < r.t + r.d) ? row : [...row, e]), []);
  const effects = [...(layers?.effects ?? [])].sort((a, b) => a.t - b.t);
  const said = t === null ? undefined : phrases.find((p) => t >= p.t - 0.05 && t <= p.end + 0.25);
  const heard = t === null ? [] : effects.filter((e) => t >= e.t - 0.05 && t <= e.t + Math.max(e.d, 0.4));
  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = get();
    if (!el) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left - (64 / width) * r.width;
    el.currentTime = Math.min(1, Math.max(0, x / (r.width * (track / width)))) * D;
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const toggle = () => {
    const el = get();
    if (!el) return;
    if (el.paused) void el.play();
    else el.pause();
  };
  const ticks: number[] = [];
  const every = D > 120 ? 10 : 5;
  for (let s = every; s < D; s += every) ticks.push(s);
  return (
    <div className="tl" tabIndex={0} onKeyDown={keys}>
      <div className="tl-head">
        {film ? (
          <button className="tl-play" onPointerDown={stop} onClick={toggle} title={`${playing ? "Pause" : "Play"}  Space · ← → a frame, hold to slide · ⇧ ← → cut to cut`}>
            {playing ? "❚❚" : "▶"}
          </button>
        ) : null}
        <span className="tl-time">
          {clock(t ?? 0)} <span>/ {clock(D)}</span>
        </span>
        <span className="tl-now">
          {said ? <span className="tl-said">“{said.text}”</span> : null}
          {heard.length ? <span className="tl-heard">{heard.map((e) => e.label).join(" · ")}</span> : null}
        </span>
        {audio.study ? <span className="tl-study" title="The sound design, measured. Select the strip or its section for the whole study.">{studyBrief(audio.study)}</span> : null}
      </div>
      <div
        className="tl-body"
        onPointerDown={(e) => {
          if (!film || (e.target as Element).closest(".tl-name")) return;
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          (e.currentTarget.closest(".tl") as HTMLElement | null)?.focus();
          get()?.pause();
          seek(e);
        }}
        onPointerMove={(e) => film && e.buttons && seek(e)}
        onDoubleClick={stop}
      >
        <Lane name="" solo={false}>
          <div className="tl-ruler">
            {ticks.map((s) => (
              <span key={s} className="tl-tick" style={{ left: pct(s) }}>
                {s % (every * 2) === 0 ? <i>{clock(s).replace(/\.0$/, "")}</i> : null}
              </span>
            ))}
            {audio.cuts.slice(1).map((c, i) => (
              <span key={i} className="tl-cut" style={{ left: pct(c) }} />
            ))}
          </div>
        </Lane>
        <Lane name="Mix" tall solo={!solo} onSolo={film && layers ? () => setSolo(film, null) : undefined}>
          {audio.quiet.map(([a, b], i) => (
            <span key={i} className="tl-quiet" style={{ left: pct(a), width: pct(b - a) }} />
          ))}
          <svg className="tl-wave" viewBox={`0 0 ${n} 100`} preserveAspectRatio="none">
            <defs>
              <clipPath id={`played-${film ?? "x"}`.replace(/\W/g, "")}>
                <rect x="0" y="0" width={t === null ? 0 : (t / D) * n} height="100" />
              </clipPath>
            </defs>
            <polygon points={wave} />
            <polygon className="played" points={wave} clipPath={`url(#${`played-${film ?? "x"}`.replace(/\W/g, "")})`} />
          </svg>
        </Lane>
        <Lane name="Voice" solo={solo === "voice"} onSolo={film && layers ? () => setSolo(film, solo === "voice" ? null : "voice", layers.voice.src) : undefined}>
          {phrases.map((p, i) => {
            const wide = (Math.max(0.25, p.end - p.t) / D) * track;
            return (
              <span key={i} className={`tl-clip voice${said === p ? " on" : ""}${wide < 40 ? " slim" : ""}`} style={{ left: pct(p.t), width: pct(Math.max(0.25, p.end - p.t)) }} title={`${clock(p.t)}  ${p.text}`}>
                {wide < 40 ? "" : p.text}
              </span>
            );
          })}
        </Lane>
        {layers ? (
          <>
            <Lane name="Music" solo={solo === "rest"} onSolo={film ? () => setSolo(film, solo === "rest" ? null : "rest", layers.rest.src) : undefined}>
              {music.map((e, i) => (
                <span key={i} className={`tl-clip music${(e.d / D) * track < 40 ? " slim" : ""}${t !== null && t >= e.t && t < e.t + e.d ? " on" : ""}`} style={{ left: pct(e.t), width: pct(e.d) }} title={`${e.label} · ${clock(e.t)} for ${e.d.toFixed(1)} s`}>
                  {e.label}
                </span>
              ))}
            </Lane>
            <Lane name="Effects" solo={solo === "rest"} onSolo={film ? () => setSolo(film, solo === "rest" ? null : "rest", layers.rest.src) : undefined}>
              {effects.map((e, i) => {
                const next = effects[i + 1];
                const prev = effects.slice(0, i).reverse().find((p) => p.label);
                const room = ((next ? next.t : D) - e.t) / D * track;
                const on = heard.includes(e);
                return (
                  <span key={i} className={`tl-fx${on ? " on" : ""}`} style={{ left: pct(e.t) }} title={`${e.label} · ${clock(e.t)} · ${Math.round(e.score * 100)}% sure`}>
                    <b />
                    {room > e.label.length * 6 + 16 && (prev?.label !== e.label || e.t - prev.t > D * 0.12) ? e.label : ""}
                  </span>
                );
              })}
            </Lane>
          </>
        ) : null}
        {audio.study ? (
          // How the sound answers the picture: every cut, flash and punch, lit when a sound hit lands on it.
          <Lane name="Sync" solo={false}>
            {audio.study.hit_list.map(([at, db, stem], i) => (
              <span key={`h${i}`} className="tl-hit" style={{ left: pct(at) }} title={`Sound hit · ${clock(at)} · +${db} dB${stem ? ` on ${stem}` : ""}`} />
            ))}
            {audio.study.events.map((e, i) => (
              <span
                key={i}
                className={`tl-sync ${e.kind}${e.hit ? " hit" : ""}`}
                style={{ left: pct(e.t) }}
                title={`${e.kind === "punch" ? `Punch (${e.detail})` : e.kind === "flash" ? "Flash" : e.detail ? "Hard change" : "Cut"} · ${clock(e.t)} · ${e.hit ? `hit +${e.db} dB${e.stem ? ` on ${e.stem}` : ""}` : "no hit"}`}
              />
            ))}
          </Lane>
        ) : null}
        {t !== null ? (
          <span className="tl-playhead" style={{ left: `calc(${(64 / width) * 100}% + ${(t / D) * (track / width) * 100}%)` }} />
        ) : null}
      </div>
    </div>
  );
}

/** A take being made: a soft shimmer at the right shape, the model, and how long it has been going. */
function Pending({ node }: { node: Node }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = node.job?.started ? Math.max(0, Math.round((now - node.job.started) / 1000)) : 0;
  return (
    <div className="media pending">
      <span>
        {node.status === "queued" ? "Starting" : node.type === "video" ? "Making the clip" : "Making the picture"} · {secs} s
      </span>
    </div>
  );
}

/**
 * A small version of a picture, or a film's frame (`t` seconds in): electron/thumbs.mjs makes and keeps it. The board
 * shows hundreds of shot frames a few hundred pixels wide; their own files are full size.
 */
export const small = (path: string, w: number, t?: number) => `${src(path)}?w=${Math.round(w)}${t !== undefined ? `&t=${t}` : ""}`;
/** Widths the server keeps (in step with SIZES in electron/thumbs.mjs); past the last one the original goes. */
const WIDTHS = [160, 320, 480, 640, 960, 1280];
const widthFor = (px: number) => WIDTHS.find((w) => w >= px) ?? 0;

/**
 * A file that answers 504 (still coming back from iCloud) or does not answer is asked for again, a little later each
 * time; one that is not there (404) is missing. Returns the attempt number to add to the address, and whether a retry
 * is being waited for.
 */
function useRetry() {
  const [tries, setTries] = useState(0);
  const [missing, setMissing] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const failed = (url: string) => {
    setWaiting(true);
    void fetch(url, { method: "HEAD" })
      .then((r) => r.status)
      .catch(() => 0)
      .then((status) => {
        if (status === 404 || status === 403 || tries >= 12) return setMissing(true);
        // the file is there now (the first try ran into a slow answer): load it again at once
        const wait = status >= 200 && status < 300 ? 0 : Math.min(30000, 2000 * 1.6 ** tries);
        timer.current = window.setTimeout(() => {
          setWaiting(false);
          setTries((n) => n + 1);
        }, wait);
      });
  };
  const reset = () => {
    clearTimeout(timer.current);
    setTries(0);
    setMissing(false);
    setWaiting(false);
  };
  return { tries, missing, waiting, failed, reset };
}
const again = (url: string, tries: number) => (tries ? `${url}${url.includes("?") ? "&" : "?"}r=${tries}` : url);

/**
 * A picture (or a film's frame at `t`) loaded in steps through the board's one queue (src/load.ts), which goes by
 * where you look: a small copy first, the moment it is on screen, then a sharp one for the size it is shown at, once
 * you stop zooming. Off-screen cards wait; the cards in the middle of the screen go first.
 */
function useStaged(el: React.RefObject<Element | null>, path: string, t?: number) {
  const [shown, setShown] = useState<{ url: string; w: number } | null>(null);
  const retry = useRetry();
  const asked = useRef<{ url: string; w: number } | null>(null);
  const state = useRef({ shown, retry });
  state.current = { shown, retry };
  useEffect(() => {
    setShown(null);
    retry.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, t]);
  useEffect(() => {
    if (!path) return;
    return register({
      el: () => el.current,
      want(px) {
        const { shown, retry } = state.current;
        if (retry.missing || retry.waiting) return null;
        // a film's frame is never the whole film: 1280 at the most
        const target = widthFor(px) || (t !== undefined ? WIDTHS.at(-1)! : 0);
        const url = (w: number) => again(w ? small(path, w, t) : src(path), retry.tries);
        if (!shown) {
          const low = target && target <= 320 ? target : 160;
          asked.current = { url: url(low), w: low };
          return { url: asked.current.url, sharp: false };
        }
        if (shown.w && px > shown.w * 1.15 && target !== shown.w) {
          asked.current = { url: url(target), w: target };
          return { url: asked.current.url, sharp: true };
        }
        return null;
      },
      got(url, ok) {
        const a = asked.current;
        if (!a || a.url !== url) return;
        if (ok) setShown(a);
        else state.current.retry.failed(url);
      },
    });
  }, [el, path, t]);
  // a retry (or a change of state) means the card wants something again
  useEffect(() => poke(), [retry.tries, retry.waiting]);
  return { url: shown?.url, missing: retry.missing };
}

/** What a card shows before its picture: the blurred preview from the board file, else a soft shimmer. */
function Waiting({ preview, done }: { preview?: string; done: boolean }) {
  // the blur stays under the picture while it fades in, then goes (it would show around a picture that does not fill)
  if (preview) return <span className={`media-blur${done ? " gone" : ""}`} style={{ backgroundImage: `url(${preview})` }} aria-hidden />;
  return done ? null : <span className="media-wait" aria-hidden />;
}

/**
 * A picture on the board: a well with a soft shimmer at its own size, then a small copy fading in, then a sharper one
 * once it is shown larger than that (zoomed in), all in the order of the board's queue. A file still coming back from
 * iCloud keeps the shimmer and is asked for again; a missing file says so.
 */
function Picture({ path, contain }: { path: string; contain: boolean }) {
  const ref = useRef<HTMLImageElement>(null);
  const { url, missing } = useStaged(ref, path);
  const preview = usePreview(path);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(false), [path]);
  if (missing) return <div className="missing">Missing file</div>;
  return (
    <>
      <Waiting preview={preview} done={ready} />
      <img ref={ref} src={url} alt="" draggable={false} decoding="async" className={`${contain ? "contain " : ""}fade${ready ? " in" : ""}`} onLoad={() => setReady(true)} />
    </>
  );
}

/** What the server says about playing a film: a light copy to start with (`low`), when that helps. */
const plans = new Map<string, Promise<{ low: string | null }>>();
const planFor = (path: string) => {
  if (!plans.has(path))
    plans.set(
      path,
      fetch(`${src(path)}?plan=1`)
        .then((r) => (r.ok ? r.json() : { low: null }))
        .catch(() => ({ low: null })),
    );
  return plans.get(path)!;
};

/**
 * A film card: its frame first (through the board's queue), the film itself only when you want it: the pointer on it,
 * or the card selected. Then it plays, muted and looping, and fades in over the frame once it has a picture.
 *
 * The film you want comes before everything else: while it starts, the board's pictures load one at a time. When the
 * film is large or far away (a guest through the tunnel), a light copy plays first and the full film loads under it;
 * once the full film can play through, it takes over at the same moment, so the light one only shows for a moment.
 * A film you leave stops loading and lets go of its memory after a while.
 */
function Video({ path, active }: { path: string; active: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const lowRef = useRef<HTMLVideoElement>(null);
  const fullRef = useRef<HTMLVideoElement>(null);
  const swapping = useRef(false);
  const [hover, setHover] = useState(false);
  const [woke, setWoke] = useState(false);
  const [plan, setPlan] = useState<{ low: string | null } | null>(null);
  const [lowLive, setLowLive] = useState(false);
  const [live, setLive] = useState(false); // the full film has a picture
  const [through, setThrough] = useState(false); // the full film can play to the end
  const [poster, setPoster] = useState(false);
  const pic = useStaged(box, path, 0.1);
  const preview = usePreview(path);
  const film = useRetry();
  const want = hover || active;
  const low = plan?.low && !through ? plan.low : null;
  const cur = () => (low && !live ? lowRef.current : fullRef.current);
  useEffect(() => {
    setWoke(false);
    setPlan(null);
    setLowLive(false);
    setLive(false);
    setThrough(false);
    setPoster(false);
    swapping.current = false;
  }, [path]);
  useEffect(() => {
    if (want) {
      setWoke(true);
      return;
    }
    // left alone for a while: let go of the film (the frame stays)
    const t = window.setTimeout(() => {
      setWoke(false);
      setLowLive(false);
      setLive(false);
      setThrough(false);
    }, 20000);
    return () => clearTimeout(t);
  }, [want]);
  useEffect(() => {
    if (!woke || plan) return;
    let on = true;
    void planFor(path).then((p) => on && setPlan(p));
    return () => {
      on = false;
    };
  }, [woke, plan, path]);
  // the film you are looking at goes first: the board's pictures step aside until it plays through
  const starting = want && woke && !through && !film.missing;
  useEffect(() => {
    if (!starting) return;
    const release = hold();
    // a film that never gets going does not keep the board waiting
    const t = window.setTimeout(release, 8000);
    return () => {
      clearTimeout(t);
      release();
    };
  }, [starting]);
  useEffect(() => {
    for (const v of [lowRef.current, fullRef.current]) {
      if (!v) continue;
      if (want && v === cur()) void v.play().catch(() => {});
      else v.pause();
    }
  });
  const file = again(src(path), film.tries);
  // the full film waits until the light copy shows, so the light copy gets the line first
  const loadFull = woke && plan && (!plan.low || lowLive || through);
  const swap = (v: HTMLVideoElement) => {
    if (through || swapping.current) return;
    const l = lowRef.current;
    const done = () => {
      swapping.current = false;
      setThrough(true);
      setLive(true);
      if (want) void v.play().catch(() => {});
    };
    if (!l || !low) return done();
    // take over at the light copy's moment, once the full film has found it
    swapping.current = true;
    v.addEventListener("seeked", done, { once: true });
    v.currentTime = l.currentTime;
  };
  return (
    <div ref={box} className="media" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      <RangeMark film={path} name={path.split("/").pop()!.replace(/\.[^.]+$/, "")} time={() => cur()?.currentTime ?? 0} length={() => cur()?.duration ?? 0}>
        {pic.missing ? null : <Waiting preview={preview} done={poster || live || lowLive} />}
        {pic.missing ? null : <img className={`media-poster fade${poster ? " in" : ""}`} src={pic.url} alt="" draggable={false} decoding="async" onLoad={() => setPoster(true)} />}
        {film.missing ? (
          <div className="missing">Missing file</div>
        ) : (
          <>
            {woke && low ? (
              <video
                ref={lowRef}
                className={`fade${lowLive && !live ? " in" : ""}`}
                src={low}
                muted
                loop
                playsInline
                preload="auto"
                onLoadedData={(ev) => {
                  setLowLive(true);
                  if (want) void ev.currentTarget.play().catch(() => {});
                }}
                onError={() => setPlan({ low: null })}
              />
            ) : null}
            {loadFull ? (
              <video
                ref={fullRef}
                className={`fade${live && (!low || through) ? " in" : ""}`}
                src={file}
                muted
                loop
                playsInline
                preload="auto"
                onLoadedData={(ev) => {
                  if (!low) {
                    setLive(true);
                    if (want) void ev.currentTarget.play().catch(() => {});
                  }
                }}
                onCanPlayThrough={(ev) => swap(ev.currentTarget)}
                onError={() => film.failed(file)}
              />
            ) : null}
          </>
        )}
        {want && woke && !live && !lowLive && !film.missing ? <span className="media-loading" aria-hidden /> : null}
      </RangeMark>
    </div>
  );
}

/**
 * A part of a film, taken right on the board: with the pointer on the card, I marks where it starts and O where it
 * ends (at the time it is playing). The part shows as a bar, with a chip you drag out as a card of its own.
 */
function RangeMark({ film, name, time, length, children }: { film: string; name: string; time: () => number; length: () => number; children: React.ReactNode }) {
  const [r, setR] = useState<[number, number | null] | null>(null);
  const over = useRef(false);
  const dur = useRef(0);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!over.current || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, [contenteditable]")) return;
      const k = e.key.toLowerCase();
      if (k !== "i" && k !== "o" && !(k === "escape" && r)) return;
      e.preventDefault();
      e.stopPropagation();
      const t = Math.round(time() * 30) / 30;
      if (k === "escape") setR(null);
      else if (k === "i") setR((x) => [t, x?.[1] != null && x[1] > t ? x[1] : null]);
      else setR((x) => (x && x[0] < t ? [x[0], t] : [Math.max(0, t - 2), t]));
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [r, time]);
  const total = () => {
    if (dur.current) return dur.current;
    const d = length();
    return (dur.current = Number.isFinite(d) && d > 0 ? d : 0);
  };
  const done = r && r[1] != null ? (r as [number, number]) : null;
  const len = total();
  return (
    <div className="range-host" onPointerEnter={() => (over.current = true)} onPointerLeave={() => (over.current = false)}>
      {children}
      {r && len ? (
        <div className="range-bar" title="Marked with I and O. Esc clears it">
          <i style={{ left: `${(r[0] / len) * 100}%`, width: done ? `${((done[1] - done[0]) / len) * 100}%` : "2px" }} />
        </div>
      ) : null}
      {done ? (
        <span
          className="range-chip"
          draggable
          onPointerDown={(e) => e.stopPropagation()}
          onDragStart={(e) => {
            const piece = { kind: "clip", film, name: `${name} · ${clock(done[0])} to ${clock(done[1])}`, in: done[0], dur: Math.round((done[1] - done[0]) * 30) / 30, src: film };
            e.dataTransfer.effectAllowed = "copy";
            e.dataTransfer.setData("application/x-shutta-piece", JSON.stringify(piece));
            e.dataTransfer.setData("text/plain", piece.name);
          }}
          title="Drag this part onto the board: it becomes a card of its own"
        >
          THIS PART · {(done[1] - done[0]).toFixed(1)} S
        </span>
      ) : r ? (
        <span className="range-chip waiting">IN {clock(r[0])} · PRESS O FOR THE END</span>
      ) : null}
    </div>
  );
}

function Generate({ node, inputs, takes, unknown, onGenerate }: { node: Node; inputs: number; takes: number; unknown: string; onGenerate: () => void }) {
  const bad = new Set(unknown.split(" ").filter(Boolean));
  const label = takes ? "Run again" : "Run";
  const m = modelOf(node.model);
  return (
    <div className="gen">
      <div className="gen-head">
        {Icon.generate}
        <span>{node.caption || (m?.kind === "video" ? "Clip" : "Picture")}</span>
        <span className="gen-model">{m?.name ?? node.model ?? "Claude picks"}</span>
      </div>
      <div className={node.text ? "gen-prompt" : "gen-prompt empty"}>{node.text ? <Mentions text={node.text} bad={bad} /> : "Double-click to write a prompt"}</div>
      <div className="gen-foot">
        {inputs || takes ? (
          <span className="gen-inputs">{[inputs ? `${inputs} connected` : "", takes ? `${takes} take${takes === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}</span>
        ) : (
          <span className="gen-inputs gen-hint">Connect images, or name assets with @</span>
        )}
        <button
          className="gen-go"
          disabled={!node.text}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onGenerate}
        >
          {label}
        </button>
      </div>

    </div>
  );
}

/** A prompt with its @names marked; a name that matches no asset is underlined in red. */
function Mentions({ text, bad }: { text: string; bad: Set<string> }) {
  const parts = text.split(/(@[\w-]+)/g);
  return (
    <>
      {parts.map((t, i) =>
        t.startsWith("@") ? (
          <span key={i} className={bad.has(t.slice(1).toLowerCase()) ? "mention bad" : "mention"} title={bad.has(t.slice(1).toLowerCase()) ? "No asset has this name" : undefined}>
            {t}
          </span>
        ) : (
          t
        ),
      )}
    </>
  );
}

function NoteText({ text }: { text: string }) {
  const [head, ...rest] = text.split("\n");
  return (
    <div className="note-text">
      {head ? <div className="note-head">{head}</div> : <div className="empty">Empty note</div>}
      <div className="note-body">{rest.join("\n").replace(/^\n/, "")}</div>
    </div>
  );
}

export function Editor({ value, kind, onDone }: { value: string; kind: NodeType; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const grow = kind === "note" || kind === "generate" || kind === "text";
  const mentions = kind === "note" || kind === "generate";
  const picker = useMentionPicker(ref, (next) => {
    setV(next);
    requestAnimationFrame(fit);
  });
  const fit = () => {
    const el = ref.current;
    if (!el || !grow) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    fit();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const placeholder: Record<NodeType, string> = {
    image: "Caption",
    video: "Caption",
    section: "Section name",
    link: "Link on the first line, a note below",
    text: "Text",
    note: "First line is the heading",
    generate: "Describe the image to make",
    sound: "",
    audio: "",
  };
  return (
    <>
    {picker.popup}
    <textarea
      ref={ref}
      className={`editor ${kind}`}
      value={v}
      placeholder={placeholder[kind]}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => {
        setV(e.target.value);
        fit();
        if (mentions) picker.check();
      }}
      onBlur={() => onDone(v)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (picker.keys(e)) return;
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey || kind === "section"))) {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
    />
    </>
  );
}
