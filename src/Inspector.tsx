import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { src } from "./Item";
import { Player, clock } from "./Player";
import { MODELS, modelOf } from "./make";
import { useMentionPicker } from "./Mentions";
import { STUDY_KEYS, studyLines } from "./soundStudy";
import type { Comment, Node } from "./types";
import { CosmosPanel, type CosmosSeed } from "./CosmosPanel";

/** The facts a shot breakdown can hold, in groups. start and seconds show as one line; words and level are measured. */
const FACTS = ["start", "seconds", "beat", "camera", "light", "cut", "sound", "voice", "text", "needs", "role"];
const GROUPS: { name: string; keys: string[]; open?: boolean }[] = [
  { name: "Story", keys: ["beat", "role", "text"], open: true },
  { name: "Picture", keys: ["camera", "light"], open: true },
  { name: "Sound", keys: ["voice", "sound", "sounds", ...STUDY_KEYS], open: true },
  { name: "Edit", keys: ["cut"] },
  { name: "To make it", keys: ["needs"] },
];
const LABEL: Record<string, string> = { text: "On screen", cut: "How it cuts", role: "What it does", needs: "Needs", sounds: "Heard", hit: "At the cut", stems: "Stems", db: "dB vs peak", sync: "With picture" };
/** Measured by the sound study: shown, never edited by hand. */
const MEASURED = new Set<string>(STUDY_KEYS);
const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
const cleanName = (v: string) => v.trim().replace(/^@+/, "").replace(/\s+/g, "-").replace(/[^\w-]/g, "").toLowerCase();


/** The right panel, like Figma's: what the selection is, its prompt, its comments. */
export function Inspector({
  picked,
  kids,
  locked,
  inputs,
  focusComment,
  takes,
  block,
  everyId,
  beats,
  onPick,
  onSelect,
  onAgain,
  onVersion,
  onFinder,
  onMoreLike,
  cosmos,
  tabs,
  onPatch,
  onComment,
  onPatchAll,
  onGenerate,
  onWritePrompt,
  onFrame,
  onMake,
  assets = [],
  onMakeAsset,
}: {
  picked: Node[];
  kids: Node[];
  locked: boolean;
  inputs: Node[];
  focusComment: number;
  /** generate: the takes it made, oldest first. */
  takes: Node[];
  /** The block (a section with a beat) the selection belongs to, or is. */
  block?: Node;
  everyId: Map<string, Node>;
  /** This project's beats. */
  beats: string[];
  onPick: (block: string, take: string | undefined) => void;
  onSelect: (id: string) => void;
  /** A made picture: more versions (with a new prompt if given), show a version, show its file. */
  onAgain: (prompt?: string) => void;
  onVersion: (i: number) => void;
  onFinder: () => void;
  /** More like this, on Cosmos. */
  onMoreLike?: (n: Node) => void;
  /** A shot or picture: Cosmos shots like it lead the panel. */
  cosmos?: { seed: CosmosSeed; onBring: (ids: string[]) => Promise<unknown> };
  tabs?: React.ReactNode;
  onPatch: (id: string, patch: Partial<Node>) => void;
  onComment: (id: string, change: (c: Comment[]) => Comment[]) => void;
  onPatchAll: (patch: (n: Node) => Partial<Node>) => void;
  onGenerate: (id: string) => void;
  /** A breakdown shot: Claude writes a prompt that recreates it. */
  onWritePrompt: (id: string) => void;
  /** A shot's frame, chosen by stepping its film: the shot on the board keeps it. */
  onFrame?: (id: string, t: number) => void;
  /** A made picture: Claude checks it against its block's reference and brief. */
  /** Our named assets (for casting). */
  assets?: string[];
  /** Casting: Claude makes an asset for something the reference needs. */
  onMakeAsset?: (need: string) => void;
  /** Copy a shot's prompt. */
  onMake: (prompt: string) => void;
}) {
  if (!picked.length) {
    return (
      <aside className="inspector" onPointerDown={(e) => e.stopPropagation()}>
        {tabs}
        <p className="ins-hint">Select a shot, a picture or a section to see its details here.</p>
      </aside>
    );
  }
  if (picked.length > 1) {
    const liked = picked.filter((n) => n.liked).length;
    return (
      <aside className="inspector" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => (e.target as Element).closest("input, textarea, select") && e.stopPropagation()}>
        {tabs}
        <div className="ins-type">{picked.length} selected</div>
        <div className="ins-row">
          <button className={liked === picked.length ? "on" : ""} onClick={() => onPatchAll(() => ({ liked: liked !== picked.length }))}>
            {Icon.heart(liked === picked.length)} Star all
          </button>
        </div>
        <p className="ins-hint">Align, tidy and wrap in a section from the bar above the selection.</p>
      </aside>
    );
  }
  const n = picked[0];
  const parent = n.in ? everyId.get(n.in) : undefined;
  // A shot of a film: a breakdown shot, or a reference shot copied into a remake (it keeps its start and length).
  const isShot = !!(n.type === "image" && n.shot && n.shot.start !== undefined && n.src && /\/\d+(-at-\d+)?\.jpg$/.test(n.src));
  const shotNo = isShot ? (n.id.match(/-shot-(\d+)$/)?.[1] ?? n.src!.match(/\/(\d+)(?:-at-\d+)?\.jpg$/)![1]) : "";
  const start = Number(n.shot?.start ?? 0);
  const secs = Number(n.shot?.seconds ?? 0);
  const shotsIn = n.type === "section" ? kids.filter((k) => /-shot-\d+$/.test(k.id) && k.shot) : [];
  const m = modelOf(n.made?.model);
  const title = isShot
    ? `Shot ${shotNo}`
    : n.type === "section"
      ? n.title || "Section"
      : n.name
        ? `@${n.name}`
        : n.whole
          ? "The whole film"
          : (n.caption ?? n.text ?? "").split("\n")[0].slice(0, 60) || (n.made ? "Untitled" : n.type === "image" ? "Picture" : n.type === "video" ? "Clip" : cap(n.type));
  const sub = isShot
    ? `${parent?.title ?? "Breakdown"} · ${clock(start)} for ${secs.toFixed(1)} s`
    : n.type === "section"
      ? shotsIn.length
        ? `Breakdown · ${shotsIn.length} shots · ${clock(Math.max(...shotsIn.map((k) => Number(k.shot!.start) + Number(k.shot!.seconds))))}`
        : n.beat
          ? `Block · ${cap(n.beat)}${n.seconds ? ` · ${n.seconds} s` : ""}`
          : "Section"
      : n.made
        ? `Made ${n.type === "video" ? "clip" : "picture"}${m ? ` · ${m.name}` : ""}${(n.versions?.length ?? 0) > 1 ? ` · ${(n.shown ?? 0) + 1} of ${n.versions!.length}` : ""}`
        : n.type === "audio"
          ? `${n.say?.kind === "voice" ? "Voice" : n.say?.kind === "music" ? "Music" : "Effect"} · made with ElevenLabs`
          : n.type === "image"
          ? n.name
            ? "Picture · reusable asset"
            : "Picture"
          : n.type === "video"
            ? n.whole
              ? `${parent?.title ?? "Breakdown"} · ${n.cuts?.length ?? 0} shots`
              : "Clip"
            : cap(n.type);
  const film = isShot ? n.src?.replace(/\/[^/]+$/, ".mp4") : undefined;
  const filmCuts = isShot ? (everyId.get(n.in ?? "") ? [...everyId.values()].find((x) => x.in === n.in && x.whole)?.cuts : undefined) : undefined;
  return (
    <aside className="inspector" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => (e.target as Element).closest("input, textarea, select, .player") && e.stopPropagation()}>
      {tabs}
      <div className="ins-header" title={n.id}>
        <div className="ins-titles">
          <div className="ins-title">{title}</div>
          <div className="ins-sub">{sub}</div>
        </div>
      </div>
      {film ? (
        <div className="ins-player" style={{ aspectRatio: `${n.w} / ${n.h}` }}>
          <Player key={n.id} film={film} start={start} end={start + secs} cuts={filmCuts ?? []} loop autoPlay main onSettle={onFrame ? (t) => onFrame(n.id, t) : undefined} />
        </div>
      ) : n.type === "video" && n.whole ? null : n.type === "video" && n.src && !n.status ? (
        <div className="ins-player" style={{ aspectRatio: `${n.w} / ${n.h}` }}>
          <Player key={n.id} film={n.src} cuts={n.cuts ?? []} main />
        </div>
      ) : (
        <Preview node={n} />
      )}
      {n.type === "image" || n.type === "video" ? (
        <MediaPanel
          n={n}
          isShot={isShot}
          block={block}
          locked={locked}
          everyId={everyId}
          onPatch={onPatch}
          onPick={onPick}
          onSelect={onSelect}
          onAgain={onAgain}
          onVersion={onVersion}
          onFinder={onFinder}
          onWritePrompt={onWritePrompt}
          onMake={onMake}
          more={cosmos ? <CosmosPanel key={`${n.id}:${cosmos.seed.q}:${cosmos.seed.id ?? ""}`} inline seed={cosmos.seed} onBring={cosmos.onBring} onClose={() => {}} /> : null}
        />
      ) : n.type !== "section" ? (
        <div className="ins-row">
          <button className={n.liked ? "on" : ""} onClick={() => onPatch(n.id, { liked: !n.liked })} title="Star  L">
            {Icon.heart(!!n.liked)} {n.liked ? "Starred" : "Star"}
          </button>
          <button className={n.skipped ? "on" : ""} onClick={() => onPatch(n.id, { skipped: !n.skipped })} title="Skip (R)">
            {n.skipped ? "Skipped" : "Skip"}
          </button>
        </div>
      ) : null}

      {(() => {
        // A breakdown's sound design, measured: on its section and on its sound strip.
        const study = n.type === "sound" ? n.audio?.study : n.type === "section" ? kids.find((k) => k.type === "sound" && k.audio?.study)?.audio?.study : undefined;
        if (!study) return null;
        return (
          <details className="ins-group" open={n.type === "sound"}>
            <summary>Sound design</summary>
            {studyLines(study).map((line, i) => (
              <p key={i} className="ins-measured ins-study">
                {line}
              </p>
            ))}
          </details>
        );
      })()}

      {n.type === "section" ? (
        <>
          <Field label="Name" value={n.title ?? ""} locked={locked} onSave={(v) => onPatch(n.id, { title: v })} />
          {n.cast || /^to cast$/i.test(n.title ?? "") ? <Cast section={n} kids={kids} assets={assets} locked={locked} onPatch={onPatch} onMakeAsset={onMakeAsset} /> : null}
          {(() => {
            // A remake block: the reference shot plays next to the pick, at the same length.
            const theirs = kids.find((k) => k.type === "image" && k.shot && k.shot.start !== undefined && k.src && /\/\d+(-at-\d+)?\.jpg$/.test(k.src));
            if (!theirs) return null;
            const tStart = Number(theirs.shot!.start);
            const ours = n.pick ? everyId.get(n.pick) : undefined;
            return (
              <div className="ins-vs">
                <div>
                  <span>Theirs</span>
                  <div className="ins-player" style={{ aspectRatio: `${theirs.w} / ${theirs.h}` }}>
                    <Player key={theirs.id} film={theirs.src!.replace(/\/[^/]+$/, ".mp4")} start={tStart} end={tStart + Number(theirs.shot!.seconds)} loop autoPlay />
                  </div>
                </div>
                <div>
                  <span>Ours</span>
                  {ours?.src ? (
                    <button className="ins-vs-ours" style={{ aspectRatio: `${theirs.w} / ${theirs.h}` }} onClick={() => onSelect(ours.id)}>
                      <Thumb node={ours} />
                    </button>
                  ) : (
                    <div className="ins-vs-empty" style={{ aspectRatio: `${theirs.w} / ${theirs.h}` }}>
                      Nothing picked yet
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {shotsIn.length ? (
            <div className="ins-shots">
              {[...shotsIn]
                .sort((a, b) => Number(a.shot!.start) - Number(b.shot!.start))
                .map((k) => (
                  <button key={k.id} onClick={() => onSelect(k.id)} title={`${k.caption ?? k.id}`}>
                    <Thumb node={k} />
                  </button>
                ))}
            </div>
          ) : null}
          <label className="ins-label">Beat</label>
          <select value={n.beat ?? ""} disabled={locked} onChange={(e) => onPatch(n.id, { beat: e.target.value || undefined })}>
            <option value="">None</option>
            {[...beats, ...(n.beat && !beats.includes(n.beat) ? [n.beat] : [])].map((b) => (
              <option key={b} value={b}>
                {cap(b)}
              </option>
            ))}
          </select>
          {n.beat ? (
            <>
              <div className="ins-pair">
                <div>
                  <Field
                    label="Seconds"
                    value={n.seconds === undefined ? "" : String(n.seconds)}
                    placeholder="2.5"
                    locked={locked}
                    onSave={(v) => onPatch(n.id, { seconds: v.trim() && Number(v) > 0 ? Number(v) : undefined })}
                  />
                </div>
              </div>
              <label className="ins-label">In the film</label>
              {n.pick && everyId.get(n.pick)?.type === "video" && everyId.get(n.pick)!.src ? (
                <InPoint key={n.pick} clip={everyId.get(n.pick)!} at={n.at ?? 0} seconds={n.seconds ?? 1.5} locked={locked} onAt={(at) => onPatch(n.id, { at })} />
              ) : null}
              {n.pick && everyId.get(n.pick) ? (
                <button className="ins-pick" onClick={() => onSelect(n.pick!)} title="Show this take">
                  <Thumb node={everyId.get(n.pick)!} />
                  <span>{(everyId.get(n.pick)!.caption ?? n.pick).split("\n")[0]}</span>
                </button>
              ) : (
                <p className="ins-hint">No take picked yet. Select a take and choose "Use in the film", or star one on its card.</p>
              )}
            </>
          ) : null}
          <p className="ins-hint">{summary(kids)}</p>
        </>
      ) : null}
      {n.type === "audio" ? (
        <>
          {n.src ? <audio className="ins-audio" src={src(n.src)} controls preload="metadata" /> : null}
          <label className="ins-label">{n.say?.kind === "voice" ? "What is said" : "What it is"}</label>
          <p className="ins-text">{n.say?.text}</p>
          {n.say?.voice ? <p className="ins-hint">Voice: {n.say.voice}</p> : null}
          {n.error ? <p className="ins-hint">{n.error}</p> : null}
        </>
      ) : null}
      {(n.type === "image" || n.type === "video") && n.src && onMoreLike && !cosmos ? (
        <button className="ins-more" onClick={() => onMoreLike(n)}>
          More like this
        </button>
      ) : null}
      {(n.type === "image" || n.type === "video") && n.url ? (
        <a className="ins-link" href={n.url} target="_blank" rel="noreferrer">
          Open on Cosmos
        </a>
      ) : null}
      {n.type === "note" || n.type === "text" ? (
        <Field label="Text" value={n.text ?? ""} area locked={locked} onSave={(v) => onPatch(n.id, { text: v })} />
      ) : null}
      {n.type === "link" ? (
        <>
          <Field label="Link" value={n.url ?? ""} locked={locked} onSave={(v) => onPatch(n.id, { url: v })} />
          <Field label="Note" value={n.text ?? ""} area locked={locked} onSave={(v) => onPatch(n.id, { text: v })} />
        </>
      ) : null}
      {n.type === "generate" ? (
        <>
          <Field label="Prompt" value={n.text ?? ""} area tall mention placeholder="Describe the shot. Type @ to use an asset." locked={locked} onSave={(v) => onPatch(n.id, { text: v })} />
          <label className="ins-label">Model</label>
          <select value={n.model ?? ""} disabled={locked} onChange={(e) => onPatch(n.id, { model: e.target.value, kind: MODELS.video.some((m) => m.id === e.target.value) ? "video" : "image" })}>
            {!n.model ? <option value="">Claude picks</option> : null}
            {(["image", "video"] as const).map((kind) => (
              <optgroup key={kind} label={kind === "image" ? "Image" : "Video"}>
                {MODELS[kind].map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <p className="ins-hint">Settings, takes per run and running are in the bar at the bottom.</p>
          <label className="ins-label">Uses</label>
          {inputs.length ? (
            <div className="ins-inputs">
              {inputs.map((i) =>
                i.type === "image" ? <img key={i.id} src={src(i.src ?? "")} alt="" title={i.caption} /> : <span key={i.id}>{(i.text ?? i.caption ?? i.id).split("\n")[0]}</span>,
              )}
            </div>
          ) : (
            <p className="ins-hint">Name assets with @ in the prompt, or drag from the dot on an image's right edge to this card.</p>
          )}
          <button className="primary wide" disabled={!n.text || n.status === "queued" || n.status === "running"} onClick={() => onGenerate(n.id)}>
            Run  ⌘Enter
          </button>
          {takes.length ? (
            <>
              <label className="ins-label">
                Takes · {takes.length}
                {takes.some((t) => t.credits) ? ` · ${takes.reduce((s, t) => s + (t.credits ?? 0), 0)} credits` : ""}
              </label>
              <div className="ins-takes">
                {[...takes].reverse().map((t, i) => (
                  <div key={t.id} className={`ins-take${block?.pick === t.id ? " picked" : ""}${t.skipped ? " skipped" : ""}`}>
                    <button className="ins-take-img" onClick={() => onSelect(t.id)} title={t.prompt && t.prompt !== n.text ? `Earlier prompt: ${t.prompt}` : (t.caption ?? "")}>
                      <Thumb node={t} />
                    </button>
                    <div className="ins-take-foot">
                      <span>
                        Take {takes.length - i}
                        {t.prompt && t.prompt !== n.text ? " · older prompt" : ""}
                      </span>
                      {block ? (
                        <button
                          className={`icon star${block.pick === t.id ? " on" : ""}`}
                          disabled={locked}
                          title={block.pick === t.id ? "In the film" : "Use in the film"}
                          onClick={() => onPick(block.id, block.pick === t.id ? undefined : t.id)}
                        >
                          {Icon.star(block.pick === t.id)}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </>
      ) : null}

      <Comments
        comments={n.comments ?? []}
        focus={focusComment}
        onAdd={(c) => onComment(n.id, (list) => [...list, c])}
        onRemove={(at) => onComment(n.id, (list) => list.filter((x) => x.at !== at))}
      />
    </aside>
  );
}

/** A field that saves when you leave it, and also when the panel closes or switches item mid-typing. */
function Field({
  label,
  value,
  area,
  tall,
  locked,
  placeholder,
  mention,
  onSave,
}: {
  /** A prompt: typing @ opens the asset picker. */
  mention?: boolean;
  label?: string;
  value: string;
  area?: boolean;
  tall?: boolean;
  locked?: boolean;
  placeholder?: string;
  onSave: (v: string) => void;
}) {
  const [v, setV] = useState(value);
  const typing = useRef(false);
  const latest = useRef({ v, value, onSave });
  latest.current = { v, value, onSave };
  useEffect(() => {
    if (!typing.current) setV(value);
  }, [value]);
  useEffect(
    () => () => {
      const l = latest.current;
      if (typing.current && l.v !== l.value) l.onSave(l.v);
    },
    [],
  );
  const edit = (next: string) => {
    typing.current = true;
    setV(next);
  };
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useMentionPicker(box, edit);
  const save = () => {
    typing.current = false;
    if (v !== value) onSave(v);
  };
  return (
    <>
      {label ? <label className="ins-label">{label}</label> : null}
      {area ? (
        <>
          {picker.popup}
          <textarea
            ref={box}
            className={tall ? "tall" : ""}
            value={v}
            readOnly={locked}
            placeholder={placeholder}
            onChange={(e) => {
              edit(e.target.value);
              if (mention) picker.check();
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              picker.keys(e);
            }}
            onBlur={() => !picker.open && save()}
          />
        </>
      ) : (
        <input value={v} readOnly={locked} placeholder={placeholder} onChange={(e) => edit(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229 && save()} />
      )}
    </>
  );
}

/**
 * The panel for a picture or clip, from most to least used: what you do with it, how it was made, its name, a note,
 * and shot facts for reference shots.
 */
function MediaPanel({
  n,
  isShot,
  block,
  locked,
  everyId,
  onPatch,
  onPick,
  onSelect,
  onAgain,
  onVersion,
  onFinder,
  onWritePrompt,
  onMake,
  more,
}: {
  more?: React.ReactNode;
  n: Node;
  isShot: boolean;
  block?: Node;
  locked: boolean;
  everyId: Map<string, Node>;
  onPatch: (id: string, patch: Partial<Node>) => void;
  onPick: (block: string, take: string | undefined) => void;
  onSelect: (id: string) => void;
  onAgain: (prompt?: string) => void;
  onVersion: (i: number) => void;
  onFinder: () => void;
  onWritePrompt: (id: string) => void;
  onMake: (prompt: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [notesOpen, setNotesOpen] = useState(() => localStorage.getItem("ins-notes") === "open");
  const versions = n.versions ?? [];
  const at = n.shown ?? 0;
  const prompt = versions[at]?.prompt ?? n.made?.prompt ?? n.prompt ?? "";
  const [draft, setDraft] = useState(prompt);
  const m = modelOf(n.made?.model ?? n.model);
  const settings = Object.entries(n.made?.params ?? n.params ?? {})
    .map(([k, v]) => (k === "duration_secs" ? `${v} s` : String(v)))
    .join(" · ");
  const from = (n.made?.refs ?? []).map((id) => everyId.get(id)).filter(Boolean) as Node[];
  const shot = n.shot ?? {};
  const saveFact = (k: string, v: string) => onPatch(n.id, { shot: { ...shot, [k]: typeof shot[k] === "number" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : v } });
  return (
    <>
      <div className="ins-actions">
        <button className={n.liked ? "on" : ""} onClick={() => onPatch(n.id, { liked: !n.liked })} title="Star  L">
          {Icon.heart(!!n.liked)}
        </button>
        {block && n.made ? (
          <button className={block.pick === n.id ? "on pick" : ""} disabled={locked} onClick={() => onPick(block.id, block.pick === n.id ? undefined : n.id)} title={block.pick === n.id ? `In the film: ${block.title ?? ""}` : "Use in the film  P"}>
            {Icon.film}
          </button>
        ) : null}
        {n.made ? (
          <button disabled={locked} onClick={() => onAgain()} title="More versions  ⌘Enter">
            {Icon.again}
          </button>
        ) : null}
        <button onClick={onFinder} disabled={!n.src} title="Show the file in Finder">
          {Icon.folder}
        </button>
        {block?.pick === n.id ? <span className="ins-actions-note">In the film</span> : null}
      </div>

      {versions.length > 1 ? (
        <div className="ins-versions">
          {versions.map((v, i) => (
            <button key={i} className={i === at ? "on" : ""} onClick={() => onVersion(i)} title={`Version ${i + 1}${v.prompt ? `: ${v.prompt}` : ""}`}>
              {v.src ? <Thumb node={{ ...n, src: v.src }} /> : <span className={v.status === "error" ? "ins-v-bad" : "ins-v-wait"} />}
            </button>
          ))}
        </div>
      ) : null}

      {isShot ? (
        <details
          className="ins-notes"
          open={notesOpen}
          onToggle={(e) => {
            const o = (e.currentTarget as HTMLDetailsElement).open;
            localStorage.setItem("ins-notes", o ? "open" : "");
            setNotesOpen(o);
          }}
        >
          <summary>
            Notes <span className="mono">for Claude · {Object.keys(shot).filter((k) => !["start", "seconds", "level"].includes(k) && String(shot[k]).trim() && String(shot[k]) !== "None").length} filled</span>
          </summary>
          {n.factsBy === "claude" ? (
            <div className="ins-check">
              <span>Claude filled this in</span>
              <button disabled={locked} onClick={() => onPatch(n.id, { factsBy: undefined })}>
                Looks right
              </button>
            </div>
          ) : null}
          {shot.words ? <p className="ins-words">“{String(shot.words)}”</p> : null}
          {GROUPS.filter((g) => !locked || g.keys.some((k) => shot[k] !== undefined && String(shot[k]).trim() && String(shot[k]) !== "None")).map((g) => (
            <details key={g.name} className="ins-group" open={g.open}>
              <summary>
                {g.name}
              </summary>
              {g.keys
                .filter((k) => ((!locked && !MEASURED.has(k)) || (shot[k] !== undefined && String(shot[k]).trim() && String(shot[k]) !== "None")))
                .map((k) => (
                <div key={k} className="ins-fact">
                  <span className="ins-fact-k">{LABEL[k] ?? cap(k)}</span>
                  {MEASURED.has(k) ? (
                    <span className="ins-measured">{k === "db" ? `${String(shot[k])} dB` : String(shot[k])}</span>
                  ) : (
                    <Text value={shot[k] === undefined ? "" : String(shot[k])} locked={locked} onSave={(v) => saveFact(k, v)} />
                  )}
                </div>
              ))}
            </details>
          ))}
          {n.prompt ? (
            <details className="ins-group" open>
              <summary>Picture prompt</summary>
              <Text value={n.prompt} locked={locked} onSave={(v) => onPatch(n.id, { prompt: v })} />
              <div className="ins-row">
                <button onClick={() => onMake(n.prompt!)}>Copy</button>
              </div>
            </details>
          ) : null}
          <Motion n={n} locked={locked} everyId={everyId} onPatch={onPatch} onCopy={onMake} onSelect={onSelect} />
        </details>
      ) : null}
      {more}

      {!isShot && (n.made || prompt) ? (
        <>
          <label className="ins-label">
            Prompt{m ? <span className="ins-label-side">{settings}</span> : null}
          </label>
          {editing ? (
            <>
              <textarea className="tall" value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} />
              <div className="ins-row">
                <button className="primary" disabled={!draft.trim() || locked} onClick={() => (setEditing(false), onAgain(draft))}>
                  Make a version
                </button>
                <button onClick={() => (setEditing(false), setDraft(prompt))}>Cancel</button>
              </div>
            </>
          ) : (
            <p className="ins-prompt" onClick={() => n.made && !locked && (setDraft(prompt), setEditing(true))} title={n.made ? "Click to change it and make a new version" : undefined}>
              {prompt}
            </p>
          )}
          {n.motion ? <Motion n={n} locked={locked} everyId={everyId} onPatch={onPatch} onCopy={onMake} onSelect={onSelect} /> : null}
          {from.length ? (
            <div className="ins-from">
              <span>From</span>
              {from.map((r) => (
                <button key={r.id} onClick={() => onSelect(r.id)} title={r.name ? `@${r.name}` : (r.caption ?? r.id)}>
                  {r.src ? <Thumb node={r} /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {isShot ? null : (
        <>
          <Field label="Name" value={n.name ? `@${n.name}` : ""} placeholder="@name it to use it in prompts" locked={locked} onSave={(v) => onPatch(n.id, { name: cleanName(v) || undefined })} />
          <label className="ins-label">Note</label>
          <Text value={n.caption ?? ""} placeholder="What it is, what works, what does not" locked={locked} onSave={(v) => onPatch(n.id, { caption: v })} />
        </>
      )}
    </>
  );
}

/**
 * The movement prompt: how the camera and the subject move, the words that turn the still into a clip. A breakdown
 * shot describes the original; a picture made from it starts with the original's, marked as such, to rewrite.
 */
function Motion({ n, locked, everyId, onPatch, onCopy, onSelect }: { n: Node; locked: boolean; everyId: Map<string, Node>; onPatch: (id: string, patch: Partial<Node>) => void; onCopy: (text: string) => void; onSelect: (id: string) => void }) {
  const text = n.motion?.text ?? "";
  const origin = n.motion?.from ? everyId.get(n.motion.from) : undefined;
  const shotName = origin ? `Shot ${origin.id.match(/-shot-(\d+)$/)?.[1] ?? ""}`.trim() : "";
  const film = origin?.in ? everyId.get(origin.in)?.title : undefined;
  if (locked && !text) return null;
  return (
    <details className="ins-group" open>
      <summary>Movement prompt</summary>
      {n.motion?.from ? (
        <p className="ins-origin">
          From the original{" "}
          {origin ? (
            <button className="ins-link" onClick={() => onSelect(origin.id)}>
              {shotName || "shot"}
              {film ? ` of ${film}` : ""}
            </button>
          ) : (
            "shot"
          )}
          . A starting point: rewrite it for this picture.
        </p>
      ) : null}
      <Text value={text} placeholder="How the camera and the subject move" locked={locked} onSave={(v) => onPatch(n.id, { motion: v.trim() ? { ...n.motion, text: v } : undefined })} />
      {text ? (
        <div className="ins-row">
          <button onClick={() => onCopy(text)}>Copy</button>
        </div>
      ) : null}
    </details>
  );
}

/**
 * Casting a remake: each thing the reference film needs (from its shots' facts, with the shots that use it), played
 * by one of our @assets. Claude then names ours in every prompt. "Make it" asks Claude to make the asset in our look.
 */
function Cast({ section, kids, assets, locked, onPatch, onMakeAsset }: { section: Node; kids: Node[]; assets: string[]; locked: boolean; onPatch: (id: string, patch: Partial<Node>) => void; onMakeAsset?: (need: string) => void }) {
  const list = kids
    .filter((k) => k.type === "note")
    .flatMap((k) => (k.text ?? "").split("\n"))
    .map((line) => line.match(/^(.+?):\s*shot\s+([\d,\s]+)$/))
    .filter(Boolean)
    .map((m) => ({ need: m![1].trim(), shots: m![2].split(",").map((x) => x.trim()).filter(Boolean) }));
  const cast = section.cast ?? {};
  const done = list.filter((x) => cast[x.need]).length;
  if (!list.length) return null;
  return (
    <div className="ins-cast">
      <div className="ins-cast-head">
        <span>Cast</span>
        <span>
          {done} of {list.length}
        </span>
      </div>
      {list.map(({ need, shots }) => (
        <div key={need} className="ins-cast-row">
          <span className="ins-cast-need" title={`Shots ${shots.join(", ")}`}>
            {need}
            <small>{shots.length === 1 ? `shot ${shots[0]}` : `${shots.length} shots`}</small>
          </span>
          <select
            value={cast[need] ?? ""}
            disabled={locked}
            onChange={(e) => onPatch(section.id, { cast: { ...cast, [need]: e.target.value } })}
          >
            <option value="">Not cast</option>
            {assets.map((a) => (
              <option key={a} value={a}>
                @{a}
              </option>
            ))}
          </select>
          {!cast[need] && onMakeAsset ? (
            <button className="ins-cast-make" disabled={locked} onClick={() => onMakeAsset(need)} title={`Claude makes ${need} in our look and names it`}>
              Make it
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Text that reads as text (wrapping, nothing cut off) and turns into a growing box when you click it. */
function Text({ value, locked, placeholder, onSave }: { value: string; locked?: boolean; placeholder?: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  useEffect(() => {
    if (!editing) setV(value);
  }, [value, editing]);
  if (!editing)
    return (
      <p className={`ins-text${value ? "" : " empty"}${locked ? "" : " editable"}`} onClick={() => !locked && setEditing(true)}>
        {value || (locked ? "None" : (placeholder ?? "Add…"))}
      </p>
    );
  const done = () => {
    setEditing(false);
    if (v !== value) onSave(v);
  };
  return (
    <textarea
      className="ins-text-edit"
      value={v}
      autoFocus
      onChange={(e) => setV(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          done();
        } else if (e.key === "Escape") {
          setV(value);
          setEditing(false);
        }
      }}
    />
  );
}

function Thumb({ node }: { node: Node }) {
  if (node.type === "video") return <video src={src(node.src ?? "")} muted playsInline preload="metadata" />;
  return <img src={src(node.src ?? "")} alt="" loading="lazy" />;
}

/** What is inside a section: how many items, and for blocks, how the takes stand. */
function summary(kids: Node[]) {
  const takes = kids.filter((k) => k.type === "image" || k.type === "video");
  const parts = [`${kids.length} ${kids.length === 1 ? "item" : "items"} inside`];
  if (takes.length) parts.push(`${takes.length} ${takes.length === 1 ? "picture or clip" : "pictures and clips"}, ${takes.filter((t) => t.liked).length} liked`);
  const credits = kids.reduce((sum, k) => sum + (k.credits ?? 0), 0);
  if (credits) parts.push(`${credits} credits`);
  return parts.join(" · ");
}

/** A shot's breakdown facts, editable. Numbers stay numbers. */
function Facts({ shot, locked, onSave }: { shot: Record<string, string | number>; locked: boolean; onSave: (s: Record<string, string | number>) => void }) {
  const keys = [...FACTS.filter((k) => k in shot), ...Object.keys(shot).filter((k) => !FACTS.includes(k))];
  const missing = FACTS.filter((k) => !(k in shot));
  return (
    <>
      <label className="ins-label">Breakdown</label>
      <dl className="ins-facts">
        {keys.map((k) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              <Field
                value={String(shot[k])}
                locked={locked}
                onSave={(v) => onSave({ ...shot, [k]: typeof shot[k] === "number" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : v })}
              />
            </dd>
          </div>
        ))}
      </dl>
      {!locked && missing.length ? (
        <select className="ins-add" value="" onChange={(e) => e.target.value && onSave({ ...shot, [e.target.value]: "" })}>
          <option value="">+ Add a fact</option>
          {missing.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      ) : null}
    </>
  );
}

function Comments({ comments, focus, onAdd, onRemove }: { comments: Comment[]; focus: number; onAdd: (c: Comment) => void; onRemove: (at: string) => void }) {
  const [draft, setDraft] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  const send = () => {
    if (!draft.trim()) return;
    onAdd({ by: "You", text: draft.trim(), at: new Date().toISOString() });
    setDraft("");
  };
  return (
    <details className="ins-comments ins-group" open={comments.length > 0 || focus > 0}>
      <summary>For Claude{comments.length ? ` · ${comments.length}` : ""}</summary>
      {comments.map((c, i) => (
        <div className="ins-comment" key={c.at + i}>
          <div className="ins-comment-head">
            <b>{c.by}</b>
            <span>{new Date(c.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
            <button className="ghost" onClick={() => onRemove(c.at)}>
              Delete
            </button>
          </div>
          {c.text}
        </div>
      ))}
      <textarea
        ref={ref}
        placeholder="What you like, what to change. Enter to add."
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
      />
    </details>
  );
}

/** A big look at the selected picture. For a reference shot, the film plays just that shot, on a loop. */
function Preview({ node }: { node: Node }) {
  const ref = useRef<HTMLVideoElement>(null);
  const film = node.type === "image" && node.shot && /-shot-\d+$/.test(node.id) ? node.src?.replace(/\/\d+(-at-\d+)?\.jpg$/, ".mp4") : undefined;
  const start = Number(node.shot?.start ?? 0);
  const end = start + Number(node.shot?.seconds ?? 0);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const loop = () => {
      if (v.currentTime >= end - 0.04 || v.currentTime < start - 0.1) v.currentTime = start;
    };
    v.addEventListener("timeupdate", loop);
    return () => v.removeEventListener("timeupdate", loop);
  }, [start, end, film]);
  if (film) return <video ref={ref} className="ins-preview" src={`${src(film)}#t=${start}`} muted autoPlay playsInline />;
  if (node.type === "image") return <img className="ins-preview" src={src(node.src ?? "")} alt="" />;
  if (node.type === "video") return <video className="ins-preview" src={src(node.src ?? "")} controls muted playsInline />;
  return null;
}

/**
 * Which part of a clip a block plays: the clip loops from the in point for the block's seconds, the slider moves the
 * in point (the stretch it plays is drawn on the bar). Generators make 3 s or more; a fast cut uses a fraction of it.
 */
function InPoint({ clip, at, seconds, locked, onAt }: { clip: Node; at: number; seconds: number; locked: boolean; onAt: (at: number) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [dur, setDur] = useState(0);
  const [t, setT] = useState(at);
  useEffect(() => setT(at), [at]);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = t;
    void v.play().catch(() => {});
    const loop = () => v.currentTime >= Math.min(t + seconds, v.duration || Infinity) - 0.02 && (v.currentTime = t);
    v.addEventListener("timeupdate", loop);
    const id = setInterval(loop, 40);
    return () => {
      v.removeEventListener("timeupdate", loop);
      clearInterval(id);
    };
  }, [t, seconds]);
  const max = Math.max(0, dur - seconds);
  return (
    <div className="ins-in">
      <video ref={ref} src={src(clip.src ?? "")} muted playsInline onLoadedMetadata={(e) => setDur(e.currentTarget.duration || 0)} style={{ aspectRatio: `${clip.w} / ${clip.h}` }} />
      <div className="ins-in-bar">
        <span style={{ left: `${dur ? (t / dur) * 100 : 0}%`, width: `${dur ? (Math.min(seconds, dur) / dur) * 100 : 0}%` }} />
        <input
          type="range"
          min={0}
          max={max || 0}
          step={1 / 30}
          value={Math.min(t, max)}
          disabled={locked || !max}
          onChange={(e) => setT(Number(e.target.value))}
          onPointerUp={() => onAt(Math.round(t * 30) / 30)}
          onKeyUp={() => onAt(Math.round(t * 30) / 30)}
        />
      </div>
      <p className="ins-hint">
        Plays {seconds} s from {t.toFixed(2)} s of {dur ? dur.toFixed(1) : "…"} s. Drag to choose the stretch.
      </p>
    </div>
  );
}
