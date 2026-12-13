import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { src } from "./Item";
import type { Node } from "./types";

/**
 * The storyboard strip: the film in order. Every block (a section with a beat, in panel order) shows its picked
 * take, as wide as it plays. The header says how far the film is: blocks picked, takes made, credits, length
 * against the target, and @names that match no asset. Play runs the picks back to back.
 */

const time = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const PX = 70; // pixels per second in the strip

/** One grey per beat, dark to light in the project's order, so the strip shows the film's shape at a glance. */
/** Beats as ink tones, from strong (first) to faint (last); they follow the light or dark theme. */
const shade = (i: number, n: number) => (i < 0 ? "var(--line-strong)" : `color-mix(in srgb, var(--ink) ${Math.round(85 - (n > 1 ? (i / (n - 1)) * 60 : 30))}%, var(--surface))`);

export function Strip({
  blocks,
  everyId,
  length,
  takes,
  credits,
  unknown,
  selected,
  locked,
  left,
  right,
  bottom,
  beats,
  onGo,
  onLength,
  onExport,
  onNewBlock,
  onFirstFrames,
  onMakeClips,
  onClose,
  issues,
}: {
  /** What still stands between the board and a finished film, each with the item to go to. */
  issues: { text: string; id?: string }[];
  blocks: Node[];
  everyId: Map<string, Node>;
  length?: number;
  takes: number;
  credits: number;
  unknown: string[];
  selected: Set<string>;
  locked: boolean;
  left: number;
  right: number;
  bottom: number;
  beats: string[];
  onGo: (id: string) => void;
  onLength: (s: number | undefined) => void;
  onExport: () => void;
  onNewBlock: () => void;
  /** Claude makes a first still for every block without a pick (the price is shown before it runs). */
  onFirstFrames?: () => void;
  /** Claude turns every still pick into a short clip (it becomes the pick when it is ready). */
  onMakeClips?: () => void;
  onClose: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(() => localStorage.getItem("stripOpen") === "on");
  useEffect(() => {
    localStorage.setItem("stripOpen", open ? "on" : "off");
  }, [open]);
  const [target, setTarget] = useState(length === undefined ? "" : String(length));
  useEffect(() => {
    setTarget(length === undefined ? "" : String(length));
  }, [length]);
  const total = blocks.reduce((s, b) => s + (b.seconds ?? 0), 0);
  const picked = blocks.filter((b) => b.pick && everyId.get(b.pick)).length;
  const stills = blocks.filter((b) => b.pick && everyId.get(b.pick)?.type === "image").length;
  const over = length !== undefined && total > length;
  const unpicked = blocks.length - picked;

  return (
    <div className="strip" style={{ left, right, bottom }} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => (e.target as Element).closest("input") && e.stopPropagation()}>
      <div className="strip-head">
        <button className={`icon strip-open${open ? " on" : ""}`} onClick={() => setOpen((v) => !v)} title={open ? "Hide the shots" : "Show the shots"}>
          {Icon.chevron}
        </button>
        <span className="strip-title">Film</span>
        <span className={`strip-stat${over ? " warn" : ""}`}>
          {time(total)} of
          <input
            className="strip-target"
            value={target}
            placeholder="…"
            title="Target length in seconds"
            onChange={(e) => setTarget(e.target.value)}
            onBlur={() => onLength(target.trim() && Number(target) > 0 ? Number(target) : undefined)}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
          s · {picked} of {blocks.length} picked{credits ? ` · ${credits} credits` : ""}
        </span>
        {issues.length ? (
          <button className="strip-issue" onClick={() => issues[0].id && onGo(issues[0].id)} title={issues.map((i) => i.text).join("\n")}>
            {issues.slice(0, 2).map((i) => i.text).join(" · ")}
            {issues.length > 2 ? ` · ${issues.length - 2} more` : ""}
          </button>
        ) : null}
        <span className="strip-gap" />
        {(onFirstFrames && unpicked) || (onMakeClips && stills) ? (
          <span className="strip-more">
            <button className={`icon${more ? " on" : ""}`} onClick={() => setMore((v) => !v)} title="More" aria-label="More">
              {Icon.more}
            </button>
            {more ? (
              <div className="menu up" onPointerLeave={() => setMore(false)}>
                {onFirstFrames && unpicked ? (
                  <button
                    onClick={() => (setMore(false), onFirstFrames())}
                    title="Claude makes one still for every block without a pick; you see the price before it runs"
                  >
                    First frames ({unpicked})
                  </button>
                ) : null}
                {onMakeClips && stills ? (
                  <button
                    onClick={() => (setMore(false), onMakeClips())}
                    title="Claude makes a short clip from every still pick; each clip becomes the pick when it is ready"
                  >
                    Make clips ({stills})
                  </button>
                ) : null}
              </div>
            ) : null}
          </span>
        ) : null}
        <button disabled={!picked} onClick={() => setPlaying(true)} title="Play the picks in order">
          Play
        </button>
        <button disabled={!blocks.length} onClick={onExport} title="Send the cut to Remotion (the clips, their in points and lengths) and write a printable shot list">
          Export
        </button>
        <button className="icon" onClick={onClose} title="Hide the film line  ⇧⌘F">
          {Icon.close}
        </button>
      </div>
      {open ? <div className="strip-row">
        {blocks.length ? (
          blocks.map((b, i) => {
            const take = b.pick ? everyId.get(b.pick) : undefined;
            return (
              <button
                key={b.id}
                className={`strip-card${selected.has(b.id) ? " on" : ""}${take ? "" : " empty"}`}
                style={{ width: Math.max(72, (b.seconds ?? 1.5) * PX) }}
                onClick={() => onGo(b.id)}
                title={`${b.title ?? "Block"}${b.seconds ? `  ${b.seconds} s` : ""}`}
              >
                <span className="strip-media">{take ? <Media node={take} at={b.at} /> : <span>No pick</span>}</span>
                <span className="strip-label">
                  <b>{i + 1}</b> {b.title?.replace(/^\d+\.\s*/, "") ?? "Block"}
                </span>
                <span className="strip-beat" style={{ background: shade(beats.indexOf(b.beat ?? ""), beats.length) }} title={b.beat} />
              </button>
            );
          })
        ) : (
          <div className="strip-empty">No blocks yet.</div>
        )}
      </div> : null}
      {playing ? <Player blocks={blocks} everyId={everyId} onClose={() => setPlaying(false)} /> : null}
    </div>
  );
}

/** A pick: a still, or its clip from the block's in point (`at`). */
function Media({ node, play, at = 0 }: { node: Node; play?: boolean; at?: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.currentTime = at;
    if (play) void ref.current.play().catch(() => {});
  }, [play, node.id, at]);
  // #t= shows the in point's frame before the clip has loaded.
  if (node.type === "video") return <video ref={ref} src={`${src(node.src ?? "")}#t=${at}`} muted={!play} playsInline preload="metadata" />;
  return <img src={src(node.src ?? "")} alt="" loading="lazy" />;
}

/** The picks back to back, full screen, each for its seconds. Space pauses, arrows step, Escape closes. */
function Player({ blocks, everyId, onClose }: { blocks: Node[]; everyId: Map<string, Node>; onClose: () => void }) {
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const b = blocks[at];
  const take = b?.pick ? everyId.get(b.pick) : undefined;
  useEffect(() => {
    if (paused || !b) return;
    const t = setTimeout(() => (at + 1 < blocks.length ? setAt(at + 1) : onClose()), (b.seconds ?? 1.5) * 1000);
    return () => clearTimeout(t);
  }, [at, paused, b, blocks.length, onClose]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      e.preventDefault();
      if (e.key === "Escape") onClose();
      if (e.key === " ") setPaused((p) => !p);
      if (e.key === "ArrowRight") setAt((i) => Math.min(blocks.length - 1, i + 1));
      if (e.key === "ArrowLeft") setAt((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [blocks.length, onClose]);
  const done = blocks.slice(0, at).reduce((s, x) => s + (x.seconds ?? 1.5), 0);
  const all = blocks.reduce((s, x) => s + (x.seconds ?? 1.5), 0);
  return (
    <div className="player" onClick={() => setPaused((p) => !p)}>
      <div className="player-frame">{take ? <Media node={take} at={b.at} play={!paused} /> : <div className="player-blank">{b?.title}</div>}</div>
      <div className="player-foot">
        <span>
          {at + 1} / {blocks.length} · {b?.title}
        </span>
        <span>{paused ? "Paused · Space plays" : "Space pauses · arrows step · Esc closes"}</span>
      </div>
      <div className="player-bar">
        <span style={{ width: `${(done / all) * 100}%` }} />
      </div>
    </div>
  );
}

/** The cut list for Remotion (JSON) and a printable shot list (HTML), from the picks in order. */
export function exportFiles(name: string, blocks: Node[], everyId: Map<string, Node>, length?: number) {
  let start = 0;
  const cut = blocks.map((b, i) => {
    const take = b.pick ? everyId.get(b.pick) : undefined;
    const card = take?.from ? everyId.get(take.from) : undefined;
    const notes = [...everyId.values()].filter((n) => n.in === b.id && n.type === "note").map((n) => n.text ?? "");
    const row = {
      n: i + 1,
      id: b.id,
      title: b.title ?? "",
      beat: b.beat,
      start: +start.toFixed(2),
      seconds: b.seconds ?? null,
      at: take?.type === "video" ? (b.at ?? 0) : null,
      take: take ? { id: take.id, type: take.type, src: take.src, w: take.w, h: take.h, prompt: take.prompt ?? card?.text ?? null, model: take.model ?? card?.model ?? null, credits: take.credits ?? null } : null,
      notes,
    };
    start += b.seconds ?? 0;
    return row;
  });
  const json = { name, length: length ?? null, total: +start.toFixed(2), media: "Paths are relative to the data folder (~/Documents/Shutta).", blocks: cut };
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const html = `<!doctype html><meta charset="utf-8"><title>${esc(name)} shot list</title>
<style>body{font:13px/1.5 -apple-system,Inter,sans-serif;margin:32px;color:#111}h1{font-size:20px;margin:0 0 4px}p{color:#666;margin:0 0 20px}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:8px;vertical-align:top;text-align:left}th{font-weight:500;color:#666}
img,video{width:160px;border-radius:4px;display:block}.n{width:28px;color:#999}.t{width:90px;color:#666}@media print{body{margin:12mm}}</style>
<h1>${esc(name)}</h1><p>${cut.length} shots · ${start.toFixed(1)} s${length ? ` of ${length} s` : ""}</p>
<table><tr><th></th><th>Take</th><th>Shot</th><th>Time</th><th>Prompt</th></tr>
${cut
  .map(
    (r) => `<tr><td class="n">${r.n}</td><td>${r.take?.src ? (r.take.type === "video" ? `<video src="../${esc(r.take.src)}" muted></video>` : `<img src="../${esc(r.take.src)}">`) : "No pick"}</td>
<td><b>${esc(r.title)}</b><br>${esc(r.beat ?? "")}${r.notes.length ? `<br><span style="color:#666">${esc(r.notes.join(" / ")).slice(0, 400)}</span>` : ""}</td>
<td class="t">${r.start.toFixed(1)} s<br>${r.seconds ?? "?"} s</td><td>${esc(r.take?.prompt ?? "")}</td></tr>`,
  )
  .join("\n")}
</table>`;
  return { json: JSON.stringify(json, null, 2), html };
}
