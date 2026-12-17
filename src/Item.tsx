import { createPortal } from "react-dom";
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Icon } from "./icons";
import { hold, poke, register } from "./load";
import { usePreview } from "./previews";
import { modelOf } from "./make";
import { MentionField, useMentionPicker } from "./Mentions";
import { Player, clock, playerFor, setSolo, usePlayhead, useScrubKeys, useSolo, useStepped, useUnderPlayhead } from "./Player";
import { studyBrief } from "./soundStudy";
import { SOUND_LINE, type Node, type NodeType, type SoundEvent, type Version, type Wire } from "./types";
import "./notes.css";
import { textStyle } from "./textStyle";
import { WithEdits } from "./pictureEdits";
import { LayerStack } from "./LayeredPicture";
import { ColorPicker } from "./ColorPicker";
import { ContextPort, EmptyMade, NodeLabel, OutPort, type RunHow } from "./NodeChrome";
import { freshMade, isMade, kindOfTab, madeKind, setRealH, tabOfWire, takesContext, tabsOf, type TabId } from "./ports";
import { firstTab, freshInputs, isReal, OwnInputs, ReadyView, RerunPill, SoundCard, Tabs, TabView, type Stem, type TabActions, type Wired } from "./NodeTabs";

export const src = (p: string) => (p.startsWith("/") ? p : `/files/${p}`);

/** What the canvas does when you touch an item. Built once by the canvas, so items only redraw when they change. */
export type Handlers = {
  down: (e: PointerEvent, n: Node) => void;
  resize: (e: PointerEvent, n: Node, dir: string) => void;
  connect: (e: PointerEvent, n: Node) => void;
  edit: (n: Node) => void;
  save: (n: Node, patch: Partial<Node>) => void;
  /** A card in a wall grew or shrank with its text: its real height, so the wall stacks it right (no undo step). */
  fit?: (n: Node, h: number, live?: boolean) => void;
  generate: (n: Node) => void;
  /** A failed take: run its card again, or ask Claude to fix the prompt. */
  retry: (n: Node) => void;
  fix: (n: Node) => void;
  /** A made picture: show another of its versions. */
  version: (n: Node, i: number) => void;
  /** A made node's Run (its prompt band): one run, this and what is wired from it, or four versions. */
  run?: (n: Node, how: RunHow, prompt: string) => void;
  /** A real picture or clip with inputs wired into its tabs: make a new one beside it, with them (a picture or a clip). */
  remake?: (n: Node, kind: "image" | "video") => void;
  /** A picture's Clip tab, while it has none: a Video node made from it. */
  makeClip?: (n: Node) => void;
  /** A shot without facts: Claude fills its film's missing facts (the board's "Fill missing shot facts"). */
  fillFacts?: (n: Node) => void;
  /** A stem row dragged out of a Sound tab: a sound node of it on the board, or onto another node's Sound tab. */
  stemOut?: (from: Node, stem: Stem, at: { x: number; y: number }, onto?: string) => void;
  /** Double-click on a section's outline or title row: fit it tightly around its cards (no card moves). */
  fitSection?: (n: Node) => void;
  /** A Text node's Run: Claude answers its instruction into it. */
  runText?: (n: Node, instruction: string) => void;
  /** Round 5: a wire's own settings (where a sound plays in the clip it goes into: at, in, out). */
  wireSet?: (id: string, patch: Partial<Wire>) => void;
  /** Round 5: a sound with no prompt: write one from what the sound is. */
  describeSound?: (n: Node) => void;
  /** Round 5 (B20): an undecided node's kind or model switched by hand, a wire's role switched, an untouched one dropped. */
  kindSet?: (id: string, kind: "picture" | "clip" | "sound", model?: string, decided?: boolean, view?: TabId | "own") => void;
  /** Round 7 (I4): a node touched in its tabs or fields is selected. */
  select?: (id: string) => void;
  /** Round 7: the open tab's Run (what the toolbar's Run and ⌘↵ do). */
  runTab?: (id: string) => void;
  /** Round 7: ⌘↵ in a prompt field: a guessed kind is decided from the words and its tab shows. */
  decide?: (id: string, words: string) => void;
  wireRole?: (id: string, label: string, kind: "picture" | "clip" | "sound" | "text") => void;
  dropUndecided?: (id: string) => void;
  /** Round 6 (N7): Claude reads a picture or clip and writes the prompt that would make it again. */
  writePrompt?: (n: Node) => void;
};

type Props = {
  node: Node;
  /** Close enough to play videos (films now wake on hover or selection; kept for the canvas). */
  near: boolean;
  /** Too small on screen to show a section's name. */
  tiny: boolean;
  /** A section: how many cards it holds (on its name, on hover). */
  count?: number;
  /** A section that holds clips: a film (named so in the UI; the data stays `section`). */
  film?: boolean;
  selected: boolean;
  handle: boolean;
  editing: boolean;
  dim: boolean;
  flash: boolean;
  /** The take a block uses in the film. */
  picked: boolean;
  /** In a wall: a card that grows with its text tells the wall its real height. */
  walled?: boolean;
  /** The edges that get a connect handle ("trbl"): none where a wire already is, none on a card tiny on screen. */
  zones?: string;
  /** generate: how many things it uses, how many takes it made, and @names that match no asset. */
  inputs: number;
  takes: number;
  unknown: string;
  on: Handlers;
  /** The page is locked: no prompt editing or running. */
  locked?: boolean;
  /** Its label is being renamed (Save as asset): an asset name field. */
  naming?: boolean;
  /** The wires into its tabs, with what they come from. */
  wired?: Wired[];
  /** Round 5: too small on screen for its tabs, handle and label to be of use (B3). */
  chromeless?: boolean;
  /** Round 9: under about 250 px wide on screen its tab row shows icons, not names. */
  narrow?: boolean;
  /** Round 5: a card in a film's section: a clip of that film, no tabs, handle or toolbar (B5). */
  inFilm?: boolean;
  /** Round 5: how far its hover reach may go on each side before it meets a neighbour's ("l,r,t,b" in board units, B4). */
  reach?: string;
};

const NO_WIRES: Wired[] = [];

/** The hover reach, held to half the air between it and its nearest neighbour on each side (round 5, B4). */
/** Whether a point on screen is inside an element's own box. */
const inside = (el: HTMLElement | null, x: number, y: number) => {
  const r = el?.getBoundingClientRect();
  return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
};

function reachStyle(reach: string | undefined, tabbed: boolean): CSSProperties | undefined {
  if (!reach) return undefined;
  const [l, r, t, b] = reach.split(",").map(Number);
  const side = (want: number, room: number) => `calc(-1 * min(${want}px * var(--inv), ${Math.max(0, room)}px))`;
  return { left: side(16, l), right: side(44, r), top: side(tabbed ? 52 : 16, t), bottom: side(16, b) };
}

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

/**
 * A card that just arrived eases in (a little scale and a fade). Cards that arrive together in a crowd (a page or a
 * board opening, a big paste) do not: they are counted in one go and only small arrivals move.
 */
let arriving: HTMLElement[] = [];
const appeared = performance.now();
function arrive(el: HTMLElement | null) {
  if (!el) return;
  arriving.push(el);
  if (arriving.length > 1) return;
  queueMicrotask(() => {
    const list = arriving;
    arriving = [];
    if (list.length > 6 || performance.now() - appeared < 2500 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const x of list) x.animate([{ opacity: 0, transform: "scale(0.98)" }, { opacity: 1, transform: "none" }], { duration: 180, easing: "cubic-bezier(0.16, 1, 0.28, 1)" });
  });
}

export const Item = memo(function Item(p: Props) {
  const { node, on } = p;
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => arrive(root.current), []); // eslint-disable-line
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
  // Its tabs: which piece it shows, kept on the node (`view`) so it stays after deselecting. While a wire is drawn
  // over one of its tabs, that tab shows at once (`peekTab`, from App's wire drag), before the drop keeps it.
  const [peekTab, setPeekTab] = useState<TabId | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ id: string | null; tab: TabId | null }>).detail;
      setPeekTab(d.id === node.id ? d.tab : null);
    };
    window.addEventListener("shutta:peek-tab", on);
    return () => window.removeEventListener("shutta:peek-tab", on);
  }, [node.id]);
  const tab: TabId | null = peekTab ?? node.view ?? null;
  const setTab = (t: TabId | null) => on.save(node, { view: t ?? undefined });
  const wired = p.wired ?? NO_WIRES;
  const hasTabs = tabsOf(node).length > 0 && !p.editing && !p.inFilm;
  // a tool at work on it (Remove background...): a shimmer over the card at once (round 5, B11)
  const [working, setWorking] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; text: string | null }>).detail;
      if (d.id === node.id) setWorking(d.text);
    };
    window.addEventListener("shutta:working", on);
    return () => window.removeEventListener("shutta:working", on);
  }, [node.id]);
  const fresh = hasTabs && freshInputs(node, wired);
  // what its tab views can do (one object for the tab on show and a made node's own view)
  const act: TabActions = {
    makeClip: on.makeClip && !p.locked ? () => on.makeClip!(node) : undefined,
    fillFacts: on.fillFacts && !p.locked ? () => on.fillFacts!(node) : undefined,
    savePrompt: p.locked ? undefined : (text) => on.save(node, node.made ? { made: { ...node.made, prompt: text } } : node.say ? { say: { ...node.say, text } } : {}),
    stemOut: on.stemOut && !p.locked ? (stem, at, onto) => on.stemOut!(node, stem, at, onto) : undefined,
    setStill: p.locked ? undefined : (t) => on.save(node, { still: t }),
    wireSet: on.wireSet && !p.locked ? on.wireSet : undefined,
    describeSound: on.describeSound && !p.locked ? () => on.describeSound!(node) : undefined,
    kindSet: on.kindSet && !p.locked ? (k, m, d, v) => on.kindSet!(node.id, k, m, d, v) : undefined,
    select: on.select ? () => on.select!(node.id) : undefined,
    runTab: on.runTab && !p.locked ? () => on.runTab!(node.id) : undefined,
    decide: on.decide && !p.locked ? (words) => on.decide!(node.id, words) : undefined,
    wireRole: on.wireRole && !p.locked ? on.wireRole : undefined,
    dropUndecided: on.dropUndecided && !p.locked ? () => on.dropUndecided!(node.id) : undefined,
    writePrompt: on.writePrompt && !p.locked ? () => on.writePrompt!(node) : undefined,
  };
  const real = !node.made && isReal(node);
  // round 6: a real card is remade as a clip when it is one, or when something was wired into its Clip tab
  const remakeKind = (): "image" | "video" => (node.type === "video" || !!node.shot || wired.some((x) => tabOfWire(node, x.w, x.from) === "clip") ? "video" : "image");
  const grows = node.type === "note" || node.type === "text" || node.type === "generate";
  // in a wall the next card starts under this one, so a card taller than its stored height reports it
  useEffect(() => {
    const el = root.current;
    if (!p.walled || !grows || !el || !on.fit) return;
    // while you type the wall makes room at once (on screen only); the height is saved when you are done
    const editing = !!p.editing;
    const check = () => {
      const h = Math.round(el.offsetHeight);
      if (Math.abs(h - node.h) > 1) on.fit!(node, h, editing);
    };
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.walled, grows, p.editing, node, on]);
  // round 7 (I5): notes, Text nodes and a Prompt tab grow with their text up to a cap (2x the width or 480, never less
  // than the card), then scroll inside; they shrink back. The real height goes to the wires (ports.ts realH).
  const growCap = Math.max(node.h, Math.min(2 * node.w, 480));
  const [promptH, setPromptH] = useState<number | null>(null);
  const promptOpen = hasTabs && tab === "prompt";
  useEffect(() => {
    if (!promptOpen) return void setPromptH(null);
    const pv = root.current?.querySelector<HTMLElement>(":scope > .fl-tabview.tv-prompt .fl-pv");
    if (!pv) return;
    const fit = () => {
      const kids = [...pv.children] as HTMLElement[];
      const need = Math.ceil(Math.max(0, ...kids.map((c) => c.offsetTop + c.offsetHeight)) + 12);
      setPromptH(need > node.h + 1 ? Math.min(growCap, need) : null);
    };
    const ro = new ResizeObserver(fit);
    const watch = () => [...pv.children].forEach((c) => ro.observe(c));
    watch();
    const mo = new MutationObserver(() => (watch(), fit()));
    mo.observe(pv, { childList: true, subtree: true, characterData: true });
    fit();
    return () => (ro.disconnect(), mo.disconnect());
  }, [promptOpen, node.h, growCap]);
  useEffect(() => {
    const el = root.current;
    if (!el || (!grows && promptH === null)) return void setRealH(node.id, null);
    const check = () => setRealH(node.id, Math.abs(el.offsetHeight - node.h) > 1 ? el.offsetHeight : null);
    const ro = new ResizeObserver(check);
    ro.observe(el);
    check();
    return () => (ro.disconnect(), setRealH(node.id, null));
  }, [grows, promptH, node.h, node.id]);
  const style: CSSProperties = {
    left: node.x,
    top: node.y,
    width: node.type === "text" && node.autoWidth ? "max-content" : node.w,
    ...(grows ? { minHeight: node.h } : { height: promptH ?? node.h }),
    ...(node.type === "note" ? ({ "--grow-min": `${node.h}px`, "--grow-cap": `${growCap}px` } as CSSProperties) : {}),
    ...(node.type === "text" ? { fontSize: node.size ?? 32, ...textStyle(node) } : {}),
    // a section is solid; its colour is laid over its own fill (src/flows.css)
    ...(node.type === "section" && node.fill ? ({ "--fl-section-fill": node.fill } as CSSProperties) : {}),
    // a note's tint is laid over the card's own colour (src/details.css)
    ...(node.type === "note" && node.fill ? ({ "--note-fill": node.fill } as CSSProperties) : {}),
  };
  const cls = [
    "node",
    node.type,
    p.selected && "selected",
    playing && "playing",
    node.whole && "whole",
    node.wall && "wall",
    node.ar && "boxed",
    p.editing && "editing",
    node.type === "text" && node.autoWidth && "auto-width",
    p.dim && "dim",
    p.flash && "flash",
    node.skipped && "skipped",
    isMade(node) && "made",
    node.name && "named",
    node.plain && "plain",
    p.chromeless && "chromeless",
    p.inFilm && "in-film",
    hasTabs && !p.chromeless && "framed",
  ]
    .filter(Boolean)
    .join(" ");
  const dbl = (e: MouseEvent) => {
    e.stopPropagation();
    // a document opens in its own app (Preview for a PDF)
    if (node.type === "doc" && node.src) return void fetch(`/api/open?path=${encodeURIComponent(node.src)}`, { method: "POST" });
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
          <Editor value={node.title ?? ""} kind="section" hint={node.wall ? "Wall name" : undefined} onDone={(v) => on.save(node, { title: v })} />
        ) : (
          <div
            className="section-title"
            style={p.tiny ? { visibility: "hidden" } : undefined}
            onPointerDown={(e) => on.down(e, node)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              // round 5 (B6): the title opens the editor (a film's timeline, else renaming); the outline fits it
              on.edit(node);
            }}
          >
            {node.title || (node.wall ? "Untitled wall" : p.film ? "Untitled film" : "Untitled section")}
            {p.count ? <span className="section-count">{p.count}</span> : null}
          </div>
        )}
        {/* the outline: a band along the border (about 8 px either side); a double-click fits the section to its cards */}
        {p.editing || p.locked ? null : (
          <div className="section-edge" onPointerDown={(e) => on.down(e, node)} onDoubleClick={(e) => (e.stopPropagation(), on.fitSection?.(node))}>
            <i className="se-t" />
            <i className="se-r" />
            <i className="se-b" />
            <i className="se-l" />
          </div>
        )}
        {handles}
      </div>
    );
  }

  // an asset's name is in the label row over the card
  const tag = null;
  const badges =
    node.comments?.length || p.picked ? (
      <div className="badges">
        {p.picked ? <span className="badge pick" title="In the film">{Icon.film}</span> : null}
        {node.comments?.length ? (
          <button
            className="badge note-badge"
            data-tip={`${node.comments.length} annotation${node.comments.length === 1 ? "" : "s"} on this card: click to read`}
            aria-label={`${node.comments.length} annotation${node.comments.length === 1 ? "" : "s"}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => (e.stopPropagation(), window.dispatchEvent(new CustomEvent("shutta:annotations", { detail: node.id })))}
          >
            {Icon.annotation}
            {node.comments.length}
          </button>
        ) : null}
      </div>
    ) : null;

  return (
    <div
      ref={root}
      className={cls}
      style={style}
      data-id={node.id}
      onPointerDown={(e) => {
        // the reach around a card (its tabs, port and a little air) keeps it hovered; a press there is the board's,
        // but not inside the card itself (an empty made node has nothing above the reach: round 5, B15)
        if ((e.target as Element).classList?.contains("fl-reach") && !inside(root.current, e.clientX, e.clientY)) return;
        on.down(e, node);
      }}
      onPointerEnter={() => {
        if (!peek && (node.versions?.length ?? 0) >= 3) setPeek(true);
      }}
      onDoubleClick={(e) => {
        if ((e.target as Element).classList?.contains("fl-reach") && !inside(root.current, e.clientX, e.clientY)) return;
        dbl(e);
      }}
    >
      {/* round 9: the frame that closes round a hovered or selected card, its tab row on top (drawn under the picture) */}
      {hasTabs && !p.chromeless ? (
        <div className="fl-tabframe" aria-hidden>
          <i className={`fl-in-dot${wired?.length ? " used" : ""}`} />
        </div>
      ) : null}
      {/* hovering starts near the card too: the card plus its tabs and port plus ~16 px */}
      {p.editing || node.whole || node.type === "sound" || p.chromeless ? null : <div className={`fl-reach${hasTabs || takesContext(node) ? " tabbed" : ""}`} style={reachStyle(p.reach, hasTabs || takesContext(node))} />}
      {/* the Flows frame under a made node */}
      {isMade(node) ? <div className="fl-frame" /> : null}
      {node.whole || node.type === "sound" ? null : <NodeLabel node={node} tab={hasTabs ? (tab ?? firstTab(node)) : undefined} renaming={p.naming} onRename={(name) => on.save(node, { name: name || undefined })} />}
      {node.type === "note" && node.plain ? (
        <PlainText
          node={node}
          active={!!p.selected}
          locked={!!p.locked}
          onChange={(patch) => on.save(node, patch)}
          onRun={on.runText && !p.locked ? (instruction) => on.runText!(node, instruction) : undefined}
        />
      ) : null}
      {takesContext(node) && !p.editing ? <ContextPort used={wired.length > 0} /> : null}
      {node.type === "note" && !node.plain && !p.editing ? <NoteText text={node.text ?? ""} onChange={(text) => on.save(node, { text })} /> : null}
      {node.type === "text" && !p.editing ? <TextBody text={node.text ?? ""} onChange={(text) => on.save(node, { text })} /> : null}
      {node.made || (node.versions?.length ?? 0) > 1 ? (
        // a made picture, or a real one a picture tool gave new versions (round 4): its versions and the switcher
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
          <WithEdits node={node}>
            <Picture path={node.src ?? ""} contain={!!node.bg} />
          </WithEdits>
          {node.layers ? <LayerStack node={node} selected={!!p.selected} locked={!!p.locked} onSave={(patch) => on.save(node, patch)} /> : null}
          {stepAt !== null && shotFilm ? <FrameAt film={shotFilm} t={stepAt} /> : null}
        </div>
      ) : null}
      {node.type === "swatch" ? <Swatch node={node} selected={!!p.selected} editing={!!p.editing} onSave={(patch) => on.save(node, patch)} /> : null}
      {node.type === "doc" ? <DocCard node={node} /> : null}
      {node.type === "audio" ? (node.say && !node.src && !node.status ? <EmptyMade node={node} /> : node.src && node.status !== "running" && node.status !== "queued" && node.status !== "error" ? (!tab || tab === "sound" ? <SoundCard node={node} wired={wired} act={{ stemOut: on.stemOut && !p.locked ? (stem, at, onto) => on.stemOut!(node, stem, at, onto) : undefined }} /> : null) : <AudioCard node={node} />) : null}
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
      {node.type === "video" && !node.whole && !node.made && (node.versions?.length ?? 0) < 2 && node.src && node.status !== "error" && node.status !== "queued" && node.status !== "running" ? <Video path={node.src} active={p.selected} /> : null}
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
          autoWidth={node.type === "text" && node.autoWidth}
          onDone={(v) => {
            if (node.type === "link") {
              const [url, ...rest] = v.split("\n");
              on.save(node, { url: url.trim(), text: rest.join("\n").trim() });
            } else if (node.type === "image" || node.type === "video") on.save(node, { caption: v });
            else {
              // Notes and cards grow while you type; keep the height they ended at, so lines and snapping fit.
              const h = root.current ? Math.round(root.current.offsetHeight) : node.h;
              // auto-width text keeps the width it grew to, so selecting, snapping and sections see its real size
              const w = node.autoWidth && root.current ? Math.round(root.current.offsetWidth) : node.w;
              const size = { ...(Math.abs(h - node.h) > 2 && v.trim() ? { h } : {}), ...(w !== node.w ? { w } : {}) };
              on.save(node, { text: v, ...size });
            }
          }}
        />
      ) : null}
      {tag}
      {badges}
      {handles}
      {hasTabs && tab && (tab !== firstTab(node) || (tab === "clip" && node.type === "image" && (p.selected || !!peekTab))) ? (
        <TabView
          node={node}
          tab={tab}
          wired={wired}
          act={act}
          selected={!!p.selected}
        />
      ) : null}
      {/* a shot card of a film is a clip like any other: selected on its Clip tab, it plays its part */}
      {hasTabs && !tab && p.selected && node.type === "image" && firstTab(node) === "clip" ? <TabView node={node} tab="clip" wired={wired} act={{}} /> : null}
      {/* a made node on its own tab: the inputs of that tab at its foot (round 6, N12) */}
      {hasTabs && node.made && (!tab || tab === firstTab(node)) ? <OwnInputs node={node} wired={wired} act={act} /> : null}
      {/* round 7 (I3): a made node with nothing made yet says on its own tab whether Run will work, with Generate */}
      {hasTabs && freshMade(node) && (!tab || tab === firstTab(node)) && !working ? <ReadyView node={node} wired={wired} tab={firstTab(node)} act={act} /> : null}
      {hasTabs ? (
        <Tabs
          node={node}
          tab={tab ?? firstTab(node)}
          wired={wired}
          narrow={!!p.narrow}
          onTab={(t) => {
            on.select?.(node.id);
            // round 7: the open tab is what Run makes; on a node with nothing made yet a kind's tab turns it into that kind
            const k = kindOfTab(t);
            if (freshMade(node) && k && k !== madeKind(node) && act.kindSet) return act.kindSet(k, undefined, true, "own");
            setTab(t === firstTab(node) ? null : t);
          }}
        />
      ) : null}
      {p.editing || node.type === "sound" || node.whole || p.inFilm ? null : <OutPort node={node} onConnect={on.connect} />}
      {working ? (
        <div className="fl-working">
          <span>{working}</span>
        </div>
      ) : null}
      {fresh && !p.selected && !p.locked ? <RerunPill real={real} onRun={() => (real ? on.remake?.(node, remakeKind()) : on.run?.(node, "one", node.made?.prompt ?? node.say?.text ?? ""))} /> : null}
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
  if (!versions.length && !node.src) return <EmptyMade node={node} />;
  const body =
    // a local AI edit (round 7, P3) keeps its picture on screen while it runs: only the masked area shimmers
    v && (v.status === "queued" || v.status === "running") && !(v.composite && node.src) ? (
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
      <div className="media">
        {node.src ? (
          <WithEdits node={node}>
            <Picture path={node.src} contain={false} />
          </WithEdits>
        ) : null}
      </div>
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
  const kind = node.say?.kind === "voice" ? "Voice" : node.say?.kind === "music" ? "Music" : node.say ? "Effect" : "Sound";
  // a stem taken from a shot plays only its stretch of the film-long stem file (`keep[0]`)
  const part = node.keep?.[0];
  const t0 = part?.in ?? 0;
  return (
    <div className={`audio-card${node.status === "running" ? " making" : ""}${node.status === "error" ? " failed" : ""}`}>
      <button
        className="audio-play"
        disabled={!node.src}
        onPointerDown={stop}
        onClick={() => {
          const el = ref.current;
          if (!el) return;
          if (el.paused) {
            if (part && (el.currentTime < part.in || el.currentTime >= part.out - 0.05)) el.currentTime = part.in;
            void el.play();
          } else el.pause();
        }}
        title={playing ? "Pause" : "Play"}
      >
        {playing ? "❚❚" : "▶"}
      </button>
      <div className="audio-text">
        <span className="audio-title">{node.caption || node.say?.text}</span>
        <span className="audio-sub">
          {node.status === "running" ? `Making the ${kind.toLowerCase()}…` : node.status === "error" ? (node.error ?? "Failed") : `${kind} · ${clock(playing || t > t0 ? t - t0 : part ? part.out - part.in : dur)}`}
        </span>
        <span className="audio-bar">
          <span style={{ width: dur ? `${(Math.max(0, t - t0) / (part ? part.out - part.in : dur)) * 100}%` : 0 }} />
        </span>
      </div>
      {node.src ? (
        <audio
          ref={ref}
          src={src(node.src)}
          preload="metadata"
          onLoadedMetadata={(e) => setDur(e.currentTarget.duration)}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (part && el.currentTime >= part.out) (el.pause(), (el.currentTime = part.in));
            setT(el.currentTime);
          }}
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
  if (preview) return <span className={`media-blur${done ? " gone" : " shimmer shimmer-over"}`} style={{ backgroundImage: `url(${preview})` }} aria-hidden />;
  return done ? null : <span className="media-wait shimmer" aria-hidden />;
}

/**
 * A picture on the board: a well with a soft shimmer at its own size, then a small copy fading in, then a sharper one
 * once it is shown larger than that (zoomed in), all in the order of the board's queue. A file still coming back from
 * iCloud keeps the shimmer and is asked for again; a missing file says so.
 */
/** "#c8a27a" or any CSS colour -> { hex, rgb } for the card's small print; undefined when it cannot be read. */
function colourFacts(c: string) {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return undefined;
  ctx.fillStyle = "#000";
  ctx.fillStyle = c;
  const hex = String(ctx.fillStyle);
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return { hex, rgb: "", light: false };
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
  return { hex: hex.toUpperCase(), rgb: `${r}, ${g}, ${b}`, light: 0.299 * r + 0.587 * g + 0.114 * b > 150 };
}

/**
 * A colour card (after Storyflow's palette cards): the colour fills the card, its name and numbers sit on it in ink
 * that reads on it. Selected, a click on the colour opens the Mac's colour picker; double-click renames it.
 */
function Swatch({ node, selected, editing, onSave }: { node: Node; selected: boolean; editing: boolean; onSave: (patch: Partial<Node>) => void }) {
  // while the picker is open the card follows it; the colour is saved once per drag (one undo step)
  const [trying, setTrying] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const ring = useRef<HTMLButtonElement>(null);
  const colour = trying || node.color || "#8a8a8a";
  const f = colourFacts(colour);
  // the saved colour has arrived: the card shows it from the board again
  useEffect(() => {
    if (!open && trying && trying.toLowerCase() === (node.color ?? "").toLowerCase()) setTrying(null);
  }, [node.color, open, trying]);
  useEffect(() => {
    if (!selected || editing) setOpen(false);
  }, [selected, editing]);
  return (
    <div className={`swatch-card${f?.light ? " light" : ""}`} style={{ background: colour }}>
      {editing ? (
        <Editor value={node.title ?? ""} kind="section" hint="Colour name" onDone={(v) => onSave({ title: v })} />
      ) : (
        <div className="swatch-name">{node.title || "Colour"}</div>
      )}
      <div className="swatch-facts">
        <span>Hex {f?.hex ?? colour}</span>
        {f?.rgb ? <span>RGB {f.rgb}</span> : null}
      </div>
      {selected && !editing ? (
        // a small ring in the corner opens the colour picker; the rest of the card still drags
        <button ref={ring} className={`swatch-pick${open ? " open" : ""}`} title="Pick the colour" aria-label="Pick the colour" aria-expanded={open} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={() => setOpen((o) => !o)} />
      ) : null}
      {open && ring.current ? (
        <ColorPicker
          anchor={ring.current}
          value={node.color}
          label="Colour"
          onPreview={(c) => setTrying(c)}
          onChange={(c) => {
            setTrying(c);
            onSave({ color: c });
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** A document on the board (a PDF, a script, notes): its first page when there is one, its name and kind. */
function DocCard({ node }: { node: Node }) {
  const path = node.src ?? "";
  const kind = (/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? "file").toUpperCase();
  const page = /\.pdf$/i.test(path);
  const name = node.title || path.split("/").pop() || "Document";
  return (
    <div className="doc-card">
      {page ? (
        <div className="doc-page">
          <Picture path={path} contain={false} fallback={<NoPage path={path} kind={kind} />} />
        </div>
      ) : null}
      <div className="doc-foot">
        <span className="doc-icon">{Icon.note}</span>
        <span className="doc-name" title={name}>
          {name}
        </span>
        <span className="doc-kind">{kind}</span>
      </div>
    </div>
  );
}

/** A document whose first page cannot be drawn: says whether the file is gone or only has no picture. */
function NoPage({ path, kind }: { path: string; kind: string }) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(src(path), { method: "HEAD" })
      .then((r) => live && setGone(r.status === 404))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [path]);
  return <div className="missing doc-none">{gone ? "Missing file" : kind}</div>;
}

function Picture({ path, contain, fallback }: { path: string; contain: boolean; /** shown when no small copy can be made */ fallback?: React.ReactNode }) {
  const ref = useRef<HTMLImageElement>(null);
  const { url, missing } = useStaged(ref, path);
  const preview = usePreview(path);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(false), [path]);
  if (missing) return fallback ? <>{fallback}</> : <div className="missing">Missing file</div>;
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

/* ---------- Notes: a little Notion inside the plain text (first line is the heading) ---------- */

/*
 * The text stays plain markdown-like, so Claude reads and writes it as it is:
 *   # / ## / ### headings, - bullets, 1. numbers, [ ] and [x] to-dos, > quote, ! callout, ▸ or ▾ a toggle (its lines
 *   under it, indented two spaces; ▸ folded, ▾ open), ``` code ```, --- divider; inline **bold**, *italic*, ~~strike~~,
 *   `code`, [text](https://link), bare links and #tags; "Label: value" lines.
 */

/** Anything in the body that NoteText draws differently; a note without it renders exactly as plain text. */
const RICH = /^\s*(?:[-*•] |\d+[.)] |\[[ xX]\]|#{1,3} |> |! |[▸▾] |```|---+\s*$)|\*\*|~~|\*[^*\s]|`|\]\(|https?:\/\/|(?:^|\s)#\p{L}|^\s*\p{L}[\p{L}\d'’&/-]*(?: [\p{L}\d'’&/-]+){0,2}:\s/mu;
/** The same for a text card: only what is clearly formatting (no labels or tags: a title is a title). */
const RICH_TEXT = /^\s*(?:[-*•] |\d+[.)] |\[[ xX]\]|#{1,3} |> |! |[▸▾] |```|---+\s*$)|\*\*|~~|(?<![\w*])\*[^*\s][^*\n]*\*(?![\w*])|`[^`\n]+`|\]\(https?:/mu;
const TODO = /^(\s*)(?:[-*] )?\[([ xX])\]\s?(.*)$/;
const BULLET = /^(\s*)[-*•] (.*)$/;
const NUMBER = /^(\s*)(\d+)([.)]) (.*)$/;
const TOGGLE = /^(\s*)([▸▾]) ?(.*)$/;
const LABEL = /^(\p{L}[\p{L}\d'’&/-]*(?: [\p{L}\d'’&/-]+){0,2}):\s+(.+)$/u;
const INLINE =
  /(\*\*[^*\n]+?\*\*)|(`[^`\n]+`)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>]*[^\s<>.,;:!?'")\]])|((?<![\w*])\*[^*\s](?:[^*\n]*?[^*\s])?\*(?![\w*]))|(~~[^~\n]+?~~)|((?<![\p{L}\d_&/#])#\p{L}[\p{L}\d_-]*)/gu;

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

/** Bold, italic, strike, code, links and #tags inside one line (no tags on a text card). */
function inline(s: string, tags = true): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of s.matchAll(INLINE)) {
    const i = m.index ?? 0;
    if (m[8] && !tags) continue;
    if (i > last) out.push(s.slice(last, i));
    const k = out.length;
    if (m[1]) out.push(<strong key={k}>{inline(m[1].slice(2, -2), tags)}</strong>);
    else if (m[2]) out.push(<code key={k} className="nb-code">{m[2].slice(1, -1)}</code>);
    else if (m[3])
      out.push(
        <a key={k} className="nb-link" href={m[4]} target="_blank" rel="noreferrer" onPointerDown={stop} onDoubleClick={stop}>
          {inline(m[3], tags)}
        </a>,
      );
    else if (m[5])
      out.push(
        <a key={k} className="nb-link" href={m[5]} target="_blank" rel="noreferrer" onPointerDown={stop} onDoubleClick={stop}>
          {m[5].replace(/^https?:\/\/(www\.)?/, "")}
        </a>,
      );
    else if (m[6]) out.push(<em key={k}>{inline(m[6].slice(1, -1), tags)}</em>);
    else if (m[7]) out.push(<s key={k}>{inline(m[7].slice(2, -2), tags)}</s>);
    else if (m[8]) out.push(<span key={k} className="nb-tag">{m[8].slice(1)}</span>);
    last = i + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/** A line's words, with a leading "Label: value" (one to three words) shown as a bold label (notes only). */
function words(s: string, card = true) {
  if (!card) return inline(s, false);
  const m = s.match(LABEL);
  if (!m || /^https?$/i.test(m[1])) return inline(s);
  return [<span key="l" className="nb-label">{m[1]}</span>, ...inline(m[2])];
}

const depth = (sp: string) => Math.floor(sp.replace(/\t/g, "  ").length / 2);
const indent = (sp: string) => (depth(sp) ? { marginLeft: depth(sp) * 14 } : undefined);

const Check = ({ done, onClick }: { done: boolean; onClick?: () => void }) => (
  <button
    className={done ? "nb-check on" : "nb-check"}
    role="checkbox"
    aria-checked={done}
    disabled={!onClick}
    onPointerDown={stop}
    onDoubleClick={stop}
    onClick={(e) => {
      e.stopPropagation();
      onClick?.();
    }}
  >
    {done ? (
      <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2 5.2l2 2L8 3" />
      </svg>
    ) : null}
  </button>
);

/**
 * The blocks of a note's body (or a text card), line by line. `from` is the first line's index in the whole text, so
 * a tick or a fold changes the right line. `card` false: a text card (no labels or tags).
 */
function RichBody({ lines, from, onLine, card = true }: { lines: string[]; from: number; onLine?: (i: number, line: string) => void; card?: boolean }) {
  const out: ReactNode[] = [];
  const w = (s: string) => words(s, card);
  // numbered lists count on by themselves (1. 1. 1. reads 1, 2, 3), per indent level
  const counts: number[] = [];
  let hidden = -1; // inside a folded toggle: lines indented deeper than this are not drawn
  for (let j = 0; j < lines.length; j++) {
    const l = lines[j];
    const i = j + from;
    const sp = l.match(/^\s*/)![0];
    const d = depth(sp);
    if (hidden >= 0) {
      if (l.trim() && d <= hidden) hidden = -1;
      else continue;
    }
    if (/^\s*```/.test(l)) {
      // a code block: everything up to the closing fence, as it is
      let e = j + 1;
      while (e < lines.length && !/^\s*```\s*$/.test(lines[e])) e++;
      out.push(
        <pre key={i} className="nb-pre" style={indent(sp)}>
          {lines.slice(j + 1, e).join("\n") || "​"}
        </pre>,
      );
      j = e;
      counts.length = 0;
      continue;
    }
    let m = l.match(NUMBER);
    if (!m) counts.length = l.trim() ? Math.min(counts.length, d) : counts.length;
    if (/^\s*---+\s*$/.test(l)) {
      out.push(<hr key={i} className="nb-hr" />);
      continue;
    }
    m = l.match(/^(#{1,3}) (.*)$/);
    if (m) {
      out.push(<div key={i} className={`nb-h${m[1].length}`}>{inline(m[2], card)}</div>);
      continue;
    }
    m = l.match(/^>\s?(.*)$/);
    if (m) {
      out.push(<div key={i} className="nb-quote">{w(m[1])}{m[1] ? null : "​"}</div>);
      continue;
    }
    m = l.match(/^(\s*)! (.*)$/);
    if (m) {
      out.push(
        <div key={i} className="nb-callout" style={indent(m[1])}>
          <span className="nb-callout-mark" />
          <span className="nb-txt">{w(m[2])}{m[2] ? null : "​"}</span>
        </div>,
      );
      continue;
    }
    m = l.match(TOGGLE);
    if (m) {
      const open = m[2] === "▾";
      const line = l;
      if (!open) hidden = d;
      out.push(
        <div key={i} className={open ? "nb-toggle open" : "nb-toggle"} style={indent(m[1])}>
          <button
            className="nb-fold"
            aria-expanded={open}
            disabled={!onLine}
            onPointerDown={stop}
            onDoubleClick={stop}
            onClick={(e) => {
              e.stopPropagation();
              onLine?.(i, line.replace(/[▸▾]/, open ? "▸" : "▾"));
            }}
          >
            <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor">
              <path d="M2.5 1.2l3.6 2.8-3.6 2.8z" />
            </svg>
          </button>
          <span className="nb-txt">{w(m[3])}{m[3] ? null : "​"}</span>
        </div>,
      );
      continue;
    }
    m = l.match(TODO);
    if (m) {
      const done = m[2] !== " ";
      const line = l;
      out.push(
        <div key={i} className={done ? "nb-todo done" : "nb-todo"} style={indent(m[1])}>
          <Check done={done} onClick={onLine ? () => onLine(i, line.replace(/\[([ xX])\]/, (_x, c: string) => (c === " " ? "[x]" : "[ ]"))) : undefined} />
          <span className="nb-txt">{w(m[3])}{m[3] ? null : "​"}</span>
        </div>,
      );
      continue;
    }
    m = l.match(BULLET);
    if (m) {
      out.push(
        <div key={i} className="nb-li" style={indent(m[1])}>
          <span className="nb-mark">{d % 2 ? "◦" : "•"}</span>
          <span className="nb-txt">{w(m[2])}</span>
        </div>,
      );
      continue;
    }
    m = l.match(NUMBER);
    if (m) {
      counts.length = d + 1;
      counts[d] = counts[d] === undefined ? Number(m[2]) : counts[d] + 1;
      out.push(
        <div key={i} className="nb-li" style={indent(m[1])}>
          <span className="nb-mark num">{counts[d]}{m[3]}</span>
          <span className="nb-txt">{w(m[4])}</span>
        </div>,
      );
      continue;
    }
    out.push(<div key={i} className="nb-p" style={indent(sp)}>{l.trim() ? w(l.slice(sp.length)) : "​"}</div>);
  }
  return <>{out}</>;
}

function NoteText({ text, onChange }: { text: string; onChange?: (text: string) => void }) {
  const lines = text.split("\n");
  const head = lines[0];
  const from = lines[1] === "" ? 2 : 1;
  const body = lines.slice(from);
  const plain = !body.some((l) => RICH.test(l));
  const onLine = onChange
    ? (i: number, line: string) => {
        const next = [...lines];
        next[i] = line;
        onChange(next.join("\n"));
      }
    : undefined;
  return (
    <div className="note-text">
      {head ? <div className="note-head">{head}</div> : <div className="empty">Empty note</div>}
      {plain ? (
        <div className="note-body">{body.join("\n")}</div>
      ) : (
        <div className="note-body rich">
          <RichBody lines={body} from={from} onLine={onLine} />
        </div>
      )}
    </div>
  );
}

/** A text card: as written, or with its lists, headings and inline styles when it has any. */
/**
 * A Text node (after ElevenLabs Flows): plain text you write straight into it; wired into a picture or clip, it is
 * that node's prompt. Selected, the text is editable in place; otherwise the card drags like any other.
 */
/**
 * A Text node (after ElevenLabs Flows): write in it; Run (⌘↵, or Run in its toolbar) turns what is written into its
 * instruction and fills the block with Claude's answer, using what is wired in as context. The instruction stays above
 * the answer as one small line, editable; Run again answers it again.
 */
function PlainText({ node, active, locked, onChange, onRun }: { node: Node; active: boolean; locked: boolean; onChange: (patch: Partial<Node>) => void; onRun?: (instruction: string) => void }) {
  const text = node.text ?? "";
  const [v, setV] = useState(text);
  const [ask, setAsk] = useState(node.ask ?? "");
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setV(text);
  }, [text]);
  useEffect(() => setAsk(node.ask ?? ""), [node.ask]);
  const run = () => {
    if (!onRun) return;
    const instruction = node.ask !== undefined ? ask.trim() || v.trim() : v.trim();
    if (instruction) onRun(instruction);
  };
  return (
    <>
      {node.ask !== undefined ? (
        <input
          className="fl-ask"
          value={ask}
          readOnly={locked || !active}
          placeholder="Instruction"
          aria-label="Instruction"
          spellCheck={false}
          onPointerDown={active ? (e) => e.stopPropagation() : undefined}
          onChange={(e) => setAsk(e.target.value)}
          onBlur={() => ask !== node.ask && onChange({ ask })}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") (e.preventDefault(), run());
            if (e.key === "Escape") e.currentTarget.blur();
          }}
        />
      ) : null}
      {node.asking ? <span className="fl-asking" /> : null}
      <MentionField
        className={`fl-plain${node.ask !== undefined ? " answered" : ""}`}
        value={v}
        placeholder={onRun ? "Write your text, or an instruction and Run  ⌘↵" : "Write your text..."}
        readOnly={locked || !active || !!node.asking}
        onPointerDown={active ? (e) => e.stopPropagation() : undefined}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          if (v !== text) onChange({ text: v });
        }}
        onChange={setV}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            if (v !== text && node.ask !== undefined) onChange({ text: v });
            run();
          }
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      />
    </>
  );
}

function TextBody({ text, onChange }: { text: string; onChange?: (text: string) => void }) {
  if (!text) return <div className="text-body"><span className="empty">Text</span></div>;
  const lines = text.split("\n");
  if (!lines.some((l) => RICH_TEXT.test(l))) return <div className="text-body">{text}</div>;
  const onLine = onChange
    ? (i: number, line: string) => {
        const next = [...lines];
        next[i] = line;
        onChange(next.join("\n"));
      }
    : undefined;
  return (
    <div className="text-body note-body rich text-rich">
      <RichBody lines={lines} from={0} onLine={onLine} card={false} />
    </div>
  );
}

const box = (d: string) => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

/**
 * The slash menu: what each row does. A block row turns the line the "/" is on into that block (its text stays); an
 * inline row puts its pair of marks in and the caret between them.
 */
type Slash = { name: string; icon: ReactNode; also?: string } & ({ block: string; wraps?: never } | { wraps: [string, string]; block?: never });
const SLASH: Slash[] = [
  { name: "Text", block: "", icon: <b>Aa</b>, also: "plain paragraph" },
  { name: "Heading 1", block: "# ", icon: <b>H1</b>, also: "title h1" },
  { name: "Heading 2", block: "## ", icon: <b>H2</b>, also: "subheading h2" },
  { name: "Heading 3", block: "### ", icon: <b>H3</b>, also: "h3" },
  { name: "To-do", block: "[ ] ", icon: box("M2.5 2.5h7v7h-7zM4 6.1l1.4 1.3L8 4.6"), also: "todo check task" },
  { name: "Bullet list", block: "- ", icon: <b>•</b>, also: "ul unordered" },
  { name: "Numbered list", block: "1. ", icon: <b>1.</b>, also: "ol ordered" },
  { name: "Toggle", block: "▾ ", icon: box("M4.5 3l3.5 3-3.5 3"), also: "collapse fold details" },
  { name: "Quote", block: "> ", icon: <b>“</b> },
  { name: "Callout", block: "! ", icon: box("M6 3.2v3.6M6 8.6v.2"), also: "note info highlight" },
  { name: "Code", block: "```", icon: box("M4.2 3.5L1.8 6l2.4 2.5M7.8 3.5L10.2 6 7.8 8.5"), also: "code block snippet" },
  { name: "Divider", block: "---", icon: box("M1.5 6h9"), also: "line hr rule" },
  { name: "Bold", wraps: ["**", "**"], icon: <b>B</b>, also: "strong" },
  { name: "Italic", wraps: ["*", "*"], icon: <i>i</i>, also: "emphasis" },
  { name: "Strikethrough", wraps: ["~~", "~~"], icon: <s>S</s>, also: "strike" },
  { name: "Inline code", wraps: ["`", "`"], icon: <b>{"`"}</b>, also: "mono" },
  { name: "Link", wraps: ["[", "](https://)"], icon: box("M5 7l2-2M4.2 5.6L3 6.8a1.6 1.6 0 002.2 2.2l1.2-1.2M7.8 6.4L9 5.2A1.6 1.6 0 006.8 3L5.6 4.2"), also: "url" },
  { name: "Tag", wraps: ["#", ""], icon: <b>#</b>, also: "label" },
];

/** A line's block marker: indent, the marker, and what follows it. */
const MARK = /^(\s*)((?:[-*] )?\[[ xX]\] |[-*•] |\d+[.)] |#{1,3} |> |! |[▸▾] )?(.*)$/;
/** A list line's start (Enter carries these on): indent, the marker, and what follows it. */
const LIST = /^(\s*)((?:[-*] )?\[[ xX]\] |[-*•] |(\d+)([.)]) |> |! )(.*)$/;

/** Where the caret is on screen inside a textarea (a hidden copy of it measures the text before the caret). */
function caretAt(el: HTMLTextAreaElement, pos: number) {
  const cs = getComputedStyle(el);
  const d = document.createElement("div");
  const keep = ["boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "textTransform", "wordSpacing", "tabSize"] as const;
  for (const k of keep) d.style[k] = cs[k];
  Object.assign(d.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word", top: "0", left: "-9999px", borderStyle: "solid" });
  d.textContent = el.value.slice(0, pos);
  const mark = document.createElement("span");
  mark.textContent = el.value.slice(pos) || ".";
  d.appendChild(mark);
  document.body.appendChild(d);
  const x = mark.offsetLeft;
  const y = mark.offsetTop;
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
  d.remove();
  const r = el.getBoundingClientRect();
  const k = el.offsetWidth ? r.width / el.offsetWidth : 1;
  return { x: r.left + (x - el.scrollLeft) * k, y: r.top + (y - el.scrollTop) * k, h: lh * k };
}

/** Replace part of the box's text the way typing would, so undo keeps working. */
function put(el: HTMLTextAreaElement, from: number, to: number, text: string, caret?: number) {
  el.focus();
  el.setSelectionRange(from, to);
  const ok = text ? document.execCommand("insertText", false, text) : from === to || document.execCommand("delete");
  if (!ok) {
    el.setRangeText(text, from, to, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if (caret !== undefined) el.setSelectionRange(caret, caret);
}

export function Editor({ value, kind, hint, autoWidth, onDone }: { value: string; kind: NodeType; /** a placeholder other than the kind's */ hint?: string; /** text that grows sideways as you type */ autoWidth?: boolean; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const grow = kind === "note" || kind === "generate" || kind === "text";
  const mentions = kind === "note" || kind === "generate";
  // notes and text cards: the / menu, lists that carry on, markdown shortcuts and inline marks
  const rich = kind === "note" || kind === "text";
  const picker = useMentionPicker(ref, (next) => {
    setV(next);
    requestAnimationFrame(fit);
  });
  // The slash menu: where the "/" is, what was typed after it, and the row in focus.
  const [slash, setSlash] = useState<{ at: number; q: string; x: number; y: number; h: number } | null>(null);
  const [pick, setPick] = useState(0);
  const pop = useRef<HTMLDivElement>(null);
  // the row in focus stays in view as the arrows move through a long menu
  useEffect(() => {
    pop.current?.querySelector("button.on")?.scrollIntoView({ block: "nearest" });
  }, [pick, slash?.q]);
  const rows = slash ? SLASH.filter((r) => `${r.name} ${r.also ?? ""}`.toLowerCase().includes(slash.q.toLowerCase())) : [];
  const fit = () => {
    const el = ref.current;
    if (!el || !grow) return;
    // auto-width text: the card takes the width of the longest line (lines do not wrap)
    const box = autoWidth ? el.parentElement : null;
    if (box) {
      box.style.width = "1px";
      box.style.width = `${Math.max(el.scrollWidth + 2, 80)}px`;
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    fit();
    // done typing: auto-width text goes back to sizing itself
    const box = autoWidth ? el.parentElement : null;
    return () => {
      if (box) box.style.width = "max-content";
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const checkSlash = () => {
    const el = ref.current;
    if (!el || !rich || el.selectionStart !== el.selectionEnd) return setSlash(null);
    const m = el.value.slice(0, el.selectionStart).match(/(^|[ \t\n])\/([\p{L}\d-]{0,20})$/u);
    if (!m) return setSlash(null);
    const at = el.selectionStart - m[2].length - 1;
    if (slash && slash.at === at) return setSlash({ ...slash, q: m[2] });
    setSlash({ at, q: m[2], ...caretAt(el, at) });
    setPick(0);
  };
  const choose = (r: Slash) => {
    const el = ref.current;
    if (!el || !slash) return;
    const a = slash.at,
      b = slash.at + 1 + slash.q.length;
    setSlash(null);
    if (r.wraps) {
      // inline: the pair of marks in place of "/query", the caret between them
      put(el, a, b, r.wraps[0] + r.wraps[1], a + r.wraps[0].length);
      return;
    }
    // a block: the line the "/" is on turns into it, keeping its words (the "/query" goes)
    const t = el.value;
    const ls = t.lastIndexOf("\n", a - 1) + 1;
    let le = t.indexOf("\n", b);
    if (le < 0) le = t.length;
    const line = t.slice(ls, a) + t.slice(b, le);
    const [, sp, , rest] = line.match(MARK)!;
    const caretIn = a - ls - sp.length; // where the caret was in the words
    if (r.block === "```" || r.block === "---") {
      // a code block or a divider: on the line when it is empty, else on the next line
      const fence = r.block === "```" ? `${sp}\`\`\`\n${sp}\n${sp}\`\`\`` : `${sp}---`;
      const lead = rest.trim() ? `${sp}${rest}\n` : "";
      const after = r.block === "```" ? ls + lead.length + sp.length + 4 + sp.length : ls + lead.length + fence.length;
      put(el, ls, le, lead + fence + (r.block === "---" && le === t.length ? "\n" : ""), r.block === "---" && le === t.length ? after + 1 : after);
      return;
    }
    const next = `${sp}${r.block}${rest}`;
    put(el, ls, le, next, ls + sp.length + r.block.length + Math.max(0, Math.min(rest.length, caretIn)));
  };
  /** ⌘B, ⌘I, ⌘⇧S (or ⌘⇧X), ⌘E and ⌘K: the marks around the selection, or a pair with the caret between. */
  const marks = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;
    const key = e.key.toLowerCase();
    const pair: [string, string] | null =
      key === "b" && !e.shiftKey ? ["**", "**"] : key === "i" && !e.shiftKey ? ["*", "*"] : (key === "s" || key === "x") && e.shiftKey ? ["~~", "~~"] : key === "e" && !e.shiftKey ? ["`", "`"] : key === "k" && !e.shiftKey ? ["[", "]()"] : null;
    if (!pair) return false;
    const el = e.currentTarget;
    const { selectionStart: a, selectionEnd: b, value: t } = el;
    const sel = t.slice(a, b);
    if (key === "k" && /^https?:\/\/\S+$/.test(sel)) {
      put(el, a, b, `[](${sel})`, a + 1);
      return true;
    }
    // already marked: take the marks off again
    if (sel && t.slice(a - pair[0].length, a) === pair[0] && t.slice(b, b + pair[1].length) === pair[1] && key !== "k") {
      put(el, a - pair[0].length, b + pair[1].length, sel);
      el.setSelectionRange(a - pair[0].length, b - pair[0].length);
      return true;
    }
    put(el, a, b, pair[0] + sel + pair[1]);
    if (key === "k") el.setSelectionRange(a + pair[0].length + sel.length + 2, a + pair[0].length + sel.length + 2);
    else el.setSelectionRange(a + pair[0].length, a + pair[0].length + sel.length);
    return true;
  };
  /** Markdown shortcuts as you type: "[] " becomes a to-do. (- , 1. , # , > and ``` are already what they show.) */
  const shortcut = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey) return false;
    const el = e.currentTarget;
    const { selectionStart: a, selectionEnd: b, value: t } = el;
    if (a !== b) return false;
    const ls = t.lastIndexOf("\n", a - 1) + 1;
    const m = t.slice(ls, a).match(/^(\s*)(\[\]|-\s?\[\]|\[x\])$/);
    if (!m) return false;
    put(el, ls + m[1].length, a, m[2].endsWith("x]") ? "[x] " : "[ ] ");
    return true;
  };
  /** Enter on a list line carries the list on; on an empty item it ends the list. Tab and Shift-Tab move list lines in and out. */
  const listKeys = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const { selectionStart: a, selectionEnd: b, value: t } = el;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey && a === b) {
      const ls = t.lastIndexOf("\n", a - 1) + 1;
      let le = t.indexOf("\n", a);
      if (le < 0) le = t.length;
      const line = t.slice(ls, le);
      // a code fence just opened: close it below, the caret on the line between
      const fence = line.match(/^(\s*)```[\w-]*$/);
      if (fence && a === le && !t.slice(le).split("\n").some((x, i) => i > 0 && /^\s*```\s*$/.test(x))) {
        put(el, a, a, `\n${fence[1]}\n${fence[1]}\`\`\``, a + 1 + fence[1].length);
        return true;
      }
      // inside a code block: Enter keeps the indent and nothing else
      const before = t.slice(0, ls).split("\n").filter((x) => /^\s*```/.test(x)).length;
      if (before % 2 === 1) {
        const sp = line.match(/^\s*/)![0];
        put(el, a, a, `\n${sp}`);
        return true;
      }
      // a toggle: the next line goes inside it
      const tg = line.match(TOGGLE);
      if (tg && a === le && tg[3].trim()) {
        put(el, a, a, `\n${tg[1]}  `);
        return true;
      }
      // an indented line (a toggle's inside, a nested paragraph): the next line keeps the indent; empty, it steps out
      const ind = line.match(/^( +)(.*)$/);
      if (ind && !LIST.test(line) && a === le) {
        if (!ind[2].trim()) put(el, ls, ls + Math.min(2, ind[1].length), "", a - Math.min(2, ind[1].length));
        else put(el, a, a, `\n${ind[1]}`);
        return true;
      }
      const m = line.match(LIST);
      // (the note's first line is its heading, never a list; a text card has no heading)
      if (!m || (ls === 0 && kind === "note")) return false;
      const [, sp, mark, n, dot, rest] = m;
      if (!rest.trim() && a === le) {
        // An empty item: step out one level, or end the list.
        if (sp.length >= 2) put(el, ls, ls + 2, "", a - 2);
        else put(el, ls, le, "");
      } else {
        const next = n ? `${Number(n) + 1}${dot} ` : mark.includes("[") ? mark.replace(/\[[xX]\]/, "[ ]") : mark;
        // Enter in the middle of an item: what follows the caret goes to the new item
        put(el, a, a, `\n${sp}${next}`);
      }
      return true;
    }
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const ls = t.lastIndexOf("\n", a - 1) + 1;
      let le = t.indexOf("\n", Math.max(a, b - 1));
      if (le < 0) le = t.length;
      const lines = t.slice(ls, le).split("\n");
      // any line moves in and out (like Notion's blocks), except the note's heading
      const movable = (l: string, i: number) => !(ls === 0 && i === 0 && kind === "note") && (l.trim() !== "" || lines.length === 1);
      if (!lines.some(movable)) return false;
      let first = 0;
      let total = 0;
      const out = lines.map((l, i) => {
        if (!movable(l, i)) return l;
        if (!e.shiftKey) {
          if (i === 0) first = 2;
          total += 2;
          return `  ${l}`;
        }
        const cut = l.startsWith("  ") ? 2 : l.startsWith(" ") || l.startsWith("\t") ? 1 : 0;
        if (i === 0) first = -cut;
        total -= cut;
        return l.slice(cut);
      });
      put(el, ls, le, out.join("\n"));
      el.setSelectionRange(Math.max(ls, a + first), Math.max(ls, b + total));
      return true;
    }
    return false;
  };
  const placeholder: Record<NodeType, string> = {
    image: "Caption",
    video: "Caption",
    section: "Section name",
    link: "Link on the first line, a note below",
    text: "Text",
    note: "First line is the heading. Type / for to-dos, lists, toggles and more",
    generate: "Describe the image to make",
    sound: "",
    audio: "",
    swatch: "Colour name",
    doc: "Name",
  };
  let menu = null;
  if (slash && rows.length) {
    // as tall as its rows, at most 320 px (it scrolls), and always fully inside the window
    const room = Math.max(slash.y - 12, window.innerHeight - slash.y - slash.h - 12);
    const height = Math.min(rows.length * 30 + 10, 320, room);
    const below = slash.y + slash.h + height + 8 < window.innerHeight || slash.y - height - 8 < 0;
    menu = createPortal(
      <div
        ref={pop}
        className="slash-pop"
        style={{ left: Math.max(8, Math.min(slash.x, window.innerWidth - 208)), top: below ? Math.min(slash.y + slash.h + 4, window.innerHeight - height - 8) : Math.max(8, slash.y - height - 4), maxHeight: height }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {rows.map((r, i) => (
          <button
            key={r.name}
            className={i === Math.min(pick, rows.length - 1) ? "on" : ""}
            onMouseEnter={() => setPick(i)}
            onMouseDown={(e) => {
              e.preventDefault();
              choose(r);
            }}
          >
            <span className="sp-icon">{r.icon}</span>
            <span>{r.name}</span>
          </button>
        ))}
      </div>,
      document.body,
    );
  }
  return (
    <>
    {picker.popup}
    {menu}
    <textarea
      ref={ref}
      className={`editor ${kind}`}
      wrap={autoWidth ? "off" : undefined}
      rows={kind === "text" ? 1 : undefined}
      value={v}
      placeholder={hint ?? placeholder[kind]}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => {
        setV(e.target.value);
        fit();
        if (mentions) picker.check();
        if (rich) checkSlash();
      }}
      onClick={() => rich && slash && checkSlash()}
      onBlur={() => {
        setSlash(null);
        onDone(ref.current?.value ?? v);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (picker.keys(e)) return;
        if (slash && rows.length) {
          const at = Math.min(pick, rows.length - 1);
          if (e.key === "ArrowDown" || e.key === "ArrowUp") setPick((at + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
          else if (e.key === "Enter" || e.key === "Tab") choose(rows[at]);
          else if (e.key === "Escape") setSlash(null);
          else if (e.key === "ArrowLeft" || e.key === "ArrowRight") setSlash(null);
          if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key)) {
            e.preventDefault();
            return;
          }
        }
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey || kind === "section"))) {
          e.preventDefault();
          (e.target as HTMLTextAreaElement).blur();
          return;
        }
        if (rich && (marks(e) || shortcut(e) || listKeys(e))) {
          e.preventDefault();
          requestAnimationFrame(fit);
        }
      }}
    />
    </>
  );
}
