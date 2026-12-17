import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { FI } from "./flowIcons";
import { modelOf } from "./make";
import { deconstruct, filmPart, flowOf as portFlowOf, freshMade, gives, silentFilms, intentOf, kindOfTab, madeKind, rolesFor, SOUND_MODEL, soundKindOf, sourceName, TAB_KIND, TAB_NAME, tabOfWire, tabsOf, wordsOf, type Flow, type MadeKind, type TabId } from "./ports";
import { MODELS } from "./make";
import { Pop } from "./Pop";
import { MentionField, type MentionHandle } from "./Mentions";
import type { Node, Wire } from "./types";

/**
 * A node's tabs (round 21, after the owner's sketch): the input ports on a picture's or clip's left edge are also tabs.
 * Each is an input you wire into and a view of that piece of the node: Picture (the still), Clip (it playing; a shot
 * plays its part of the film), Sound (its waveform, and a breakdown's stems and sounds, playable), Prompt (what made it,
 * or for a real shot its deconstruction: its facts as a prompt). A piece the node lacks is greyed, still wireable.
 * Shown while the node is selected or hovered; unselected a node is just its picture.
 */

export type Wired = { w: Wire; from: Node };

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
const file = (p: string) => (p.startsWith("/") ? p : `/files/${p}`);

/** The film a node's Clip plays: a shot's film (from its start), or the clip itself. */
export const clipOf = filmPart;

/** What flows down a wire (src/ports.ts). */
export const flowOf = portFlowOf;
/** Does this wire belong on tab `t` of `node` (round 6: a made clip's pictures are on its Clip tab)? */
const wireOn = (node: Node, x: Wired, t: TabId) => tabOfWire(node, x.w, x.from) === t;

/** A real shot from a film (not made here): its picture is real and its prompt is read from it. */
export const isReal = (n: Node) => !n.made && (n.type === "image" || n.type === "video") && !!n.src;

/** What a clip's file is made of (`GET /api/probe`, round 6): its frame rate, and whether it has any sound. */
export type Probe = { fps: number; duration: number; audio: boolean; silent: boolean };
const probes = new Map<string, Promise<Probe | null>>();
export function probeFilm(film: string): Promise<Probe | null> {
  if (!probes.has(film))
    probes.set(
      film,
      fetch(`/api/probe?src=${encodeURIComponent(film)}`)
        .then((r) => (r.ok ? (r.json() as Promise<Probe>) : null))
        .then((p) => {
          if (p?.silent) silentFilms.add(film);
          return p;
        })
        .catch(() => null),
    );
  return probes.get(film)!;
}
export function useProbe(film?: string): Probe | null {
  const [p, setP] = useState<Probe | null>(null);
  useEffect(() => {
    setP(null);
    if (!film) return;
    let live = true;
    void probeFilm(film).then((x) => live && setP(x));
    return () => {
      live = false;
    };
  }, [film]);
  return p;
}

/** What a node has of each piece. */
export function hasOf(n: Node, t: TabId, wired: Wired[]): boolean {
  if (wired.some((x) => wireOn(n, x, t))) return true;
  // round 7: a made node with nothing made yet can become any kind: its Picture, Clip and Sound tabs are all open
  if (freshMade(n) && kindOfTab(t)) return true;
  if (t === "picture") return (n.type === "image" || n.type === "video") && !!n.src;
  if (t === "clip") return !!clipOf(n);
  if (t === "sound") {
    if (n.type === "audio") return !!n.src || !!n.say;
    return gives(n, "sound");
  }
  if (n.type === "audio") return !!n.say || !!n.prompt;
  return !!n.made || !!deconstruct(n);
}

/** The tab a node opens on: what it is (a clip, a shot card of a film and a clip dragged out of the Studio alike: Clip). */
export const firstTab = (n: Node): TabId => (n.type === "audio" ? "sound" : clipOf(n) || (n.type === "video" && !n.made) || n.made?.kind === "video" ? "clip" : "picture");

/**
 * The tab row (round 9, after the site's cards): while the card is hovered or selected, a frame closes round it with
 * its tabs as one row of names on top, and an input dot on its left edge where wires land. Each tab carries
 * `data-port` (its kind), so a wire dropped on it fills that input. Narrow on screen, the names give way to icons.
 */
export function Tabs({ node, tab, wired, narrow, onTab }: { node: Node; tab: TabId; wired: Wired[]; narrow?: boolean; onTab: (t: TabId) => void }) {
  const list = tabsOf(node);
  // round 6 (N8): a clip with no sound in its file shows its Sound tab dimmed and closed (still takes a sound wired in)
  const probe = useProbe(node.type !== "audio" ? filmPart(node)?.film : undefined);
  const lifted = useRef(false);
  if (!list.length) return null;
  return (
    <div className="fl-tabs narrow" onPointerDown={stop} onDoubleClick={stop}>
      <div className="fl-tabrow">
      {list.map((t) => {
        const has = hasOf(node, t, wired);
        const used = wired.some((x) => wireOn(node, x, t));
        const mute = t === "sound" && !has && !!probe?.silent;
        // round 9: a kind a fresh made node could become is open to click but does not exist yet: it greys like any missing piece
        const real = has && !(freshMade(node) && kindOfTab(t) && !used && t !== tab);
        return (
          <button
            key={t}
            className={`fl-port in fl-tab pk-${TAB_KIND[t]}${t === tab ? " on" : ""}${real ? "" : " none"}${mute ? " off" : ""}${used ? " used" : ""}`}
            data-port={TAB_KIND[t]}
            data-tab={t}
            data-tip={freshMade(node) && kindOfTab(t) && !used ? `Make a ${t === "sound" ? "sound" : t}` : has ? (used ? `${TAB_NAME[t]}: drag to move its connection` : TAB_NAME[t]) : mute ? undefined : `${TAB_NAME[t]}: none yet, wire one in`}
            aria-label={TAB_NAME[t]}
            onPointerDown={(e) => {
              // round 6 (N5): a tab with a wire in it lifts that wire when dragged away
              lifted.current = false;
              if (!used || e.button !== 0) return;
              const x0 = e.clientX;
              const y0 = e.clientY;
              const off = () => {
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", off);
              };
              const move = (ev: PointerEvent) => {
                if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
                off();
                lifted.current = true;
                window.dispatchEvent(new CustomEvent("shutta:lift-wire", { detail: { to: node.id, tab: t, x: ev.clientX, y: ev.clientY } }));
              };
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", off);
            }}
            onClick={() => {
              if (lifted.current || mute) return void (lifted.current = false);
              onTab(t);
            }}
          >
            {/* round 9: always icons (their names in the tooltip), at every zoom */}
            {t === "picture" ? FI.image : t === "clip" ? FI.video : t === "sound" ? FI.sound : FI.text}
          </button>
        );
      })}
      </div>
    </div>
  );
}

/** Nothing of this piece yet: one short line, and what you can do about it. */
function Empty({ icon, line, action }: { icon: React.ReactNode; line: string; action?: { name: string; run: () => void } }) {
  return (
    <div className="fl-tv-empty">
      {icon}
      <span>{line}</span>
      {action ? (
        <button onPointerDown={stop} onClick={action.run}>
          {action.name}
        </button>
      ) : null}
    </div>
  );
}

/**
 * A view that scrolls keeps the wheel only while its card is selected and it really scrolls (round 6, N3): over any
 * other card the wheel and a pinch pan and zoom the board.
 */
function useOwnWheel() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (el.scrollHeight > el.clientHeight + 1 && el.closest(".node.selected")) e.stopPropagation();
    };
    el.addEventListener("wheel", wheel);
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  return ref;
}

export type TabActions = {
  makeClip?: () => void;
  fillFacts?: () => void;
  /** A made node's prompt (or a made sound's text), edited in its Prompt tab. */
  savePrompt?: (text: string) => void;
  /** A stem row dragged out: onto the board (a sound node of it) or onto another node's Sound tab (`onto`). */
  stemOut?: (stem: Stem, at: { x: number; y: number }, onto?: string) => void;
  /** A clip's Picture tab: the moment its picture is (round 5, `still`). */
  setStill?: (t: number) => void;
  /** A wire's own settings: where a wired sound plays in the clip (round 5). */
  wireSet?: (id: string, patch: Partial<Wire>) => void;
  /** A sound with no prompt: write one from what it is (round 5). */
  describeSound?: () => void;
  /** Round 5 (B20): before the first run, the kind (and model) it becomes; a wire's role; Esc on an untouched new node. */
  kindSet?: (kind: MadeKind, model?: string, decided?: boolean, view?: TabId | "own") => void;
  wireRole?: (id: string, label: string, kind: Flow) => void;
  dropUndecided?: () => void;
  /** Round 6 (N7): a picture or clip not made from a prompt: Claude reads it and writes its prompt. */
  writePrompt?: () => void;
  /** Round 7: the open tab's Run (the same as the toolbar's Run and ⌘↵). */
  runTab?: () => void;
  /** Round 7: ⌘↵ in the prompt field: done writing; a guessed kind is decided from the words and its tab shows. */
  decide?: (words: string) => void;
  /** Round 7 (I4): anything done in a tab view selects its node. */
  select?: () => void;
};
/** A stem (or a sound) of a film over one card's stretch of it. */
export type Stem = { name: string; src: string; from: number; to: number; film: string };

/**
 * The view of a tab other than the node's own (its own is the card as it always was). Covers the picture area.
 */
export function TabView({ node, tab, wired, act, selected }: { node: Node; tab: TabId; wired: Wired[]; act: TabActions; selected?: boolean }) {
  const has = hasOf(node, tab, wired);
  let body: React.ReactNode;
  if (tab === "picture") body = <PictureView node={node} wired={wired} act={act} selected={!!selected} />;
  else if (tab === "clip")
    body = clipOf(node) ? (
      <ShotClip clip={clipOf(node)!} />
    ) : wired.some((x) => wireOn(node, x, "clip") && clipOf(x.from)) ? (
      <ShotClip clip={clipOf(wired.find((x) => wireOn(node, x, "clip") && clipOf(x.from))!.from)!} />
    ) : (
      act.runTab && (node.made || isReal(node)) && !wired.some((x) => wireOn(node, x, "clip")) ? (
        <ReadyView node={node} wired={wired} tab="clip" act={act} />
      ) : (
        <Empty icon={FI.video} line="No clip yet" action={node.type === "image" && node.src && act.makeClip && !wired.some((x) => wireOn(node, x, "clip")) ? { name: "Make a clip", run: act.makeClip } : undefined} />
      )
    );
  else if (tab === "sound")
    body = has ? (
      <SoundView node={node} wired={wired} act={act} />
    ) : node.made?.params?.generate_audio === false ? (
      <Empty icon={FI.sound} line="Made without sound" />
    ) : act.runTab && (node.made || isReal(node)) ? (
      // round 7 (I3): never "No sound" on a node Run can make a sound from
      <ReadyView node={node} wired={wired} tab="sound" act={act} />
    ) : (
      <Empty icon={FI.sound} line="No sound" />
    );
  else body = <PromptView node={node} wired={wired} act={act} />;
  return (
    <div className={`fl-tabview tv-${tab}`} onDoubleClick={stop} onPointerDownCapture={() => act.select?.()}>
      {body}
      {tab === "picture" || tab === "clip" ? <InputThumbs node={node} wired={wired} tab={tab} act={act} /> : null}
    </div>
  );
}

/**
 * Round 7 (I3): does Run have something to make from? Its own words, words or a sound wired in (a sound is described
 * first), or for a sound anything wired in (a picture or clip is read); a utility model needs only its picture or clip.
 */
export function hasWords(node: Node, wired: Wired[]): boolean {
  if ((node.made?.prompt ?? node.say?.text ?? "").trim()) return true;
  if (wired.some((x) => { const f = flowOf(x.w, x.from); return f === "text" || f === "sound"; })) return true;
  if (node.type === "audio" && wired.length) return true;
  return !!(node.made && modelOf(node.made.model)?.utility && wired.length);
}

/**
 * Round 7 (I3): what Run will make on this tab, said on the card: a fresh node on its own tab "Ready to make from the
 * prompt" (or what it still needs), another kind's tab on a node with something in it "Run makes a clip from this".
 * Generate is the same Run as the toolbar's and ⌘↵.
 */
export function ReadyView({ node, wired, tab, act }: { node: Node; wired: Wired[]; tab: TabId; act: TabActions }) {
  const kind = kindOfTab(tab);
  const own = freshMade(node) && kind === madeKind(node);
  const ready = own ? hasWords(node, wired) : true;
  const line = own ? (ready ? "Ready to make from the prompt" : wired.length ? "Write what to make from it" : "Write a prompt or wire something in") : `Run makes a ${kind ?? "picture"} from this`;
  return (
    <div className={`fl-tv-empty fl-ready${ready ? " on" : ""}`} onPointerDownCapture={() => act.select?.()}>
      {tab === "clip" ? FI.video : tab === "sound" ? FI.sound : FI.image}
      <span>{line}</span>
      {ready && act.runTab ? (
        <button onPointerDown={stop} onDoubleClick={stop} onClick={() => act.runTab!()} data-tip="Generate  ⌘↵">
          Generate
        </button>
      ) : null}
    </div>
  );
}

/** A made node's own view (its picture or clip as it always was): the inputs of that tab over it (round 6, N12). */
export function OwnInputs({ node, wired, act }: { node: Node; wired: Wired[]; act: TabActions }) {
  const tab = firstTab(node);
  if (tab !== "picture" && tab !== "clip") return null;
  return <InputThumbs node={node} wired={wired} tab={tab} act={act} />;
}

const ROLE_NAME = (role?: string) => (role === "start_frame" ? "Start frame" : role === "end_frame" ? "End frame" : role && /video/.test(role) ? "Reference clip" : "Reference");

/**
 * The pictures and clips wired into a tab, small at its foot, each named by its role ("Start frame", "Reference"); a
 * made node's role menu on a click. A clip maker that takes an end frame shows its Start frame and End frame slots,
 * empty ones too, and a wire let go on an empty slot fills that role (`data-slot`).
 */
function InputThumbs({ node, wired, tab, act }: { node: Node; wired: Wired[]; tab: TabId; act: TabActions }) {
  const [open, setOpen] = useState<{ id: string; at: DOMRect } | null>(null);
  const mine = wired.filter((x) => wireOn(node, x, tab) && (flowOf(x.w, x.from) === "picture" || flowOf(x.w, x.from) === "clip"));
  const roles = node.made ? (modelOf(node.made.model)?.refs ?? []) : [];
  const slots = tab === "clip" && node.made?.kind === "video" && roles.includes("end_frame") ? ["start_frame", "end_frame"] : [];
  if (!mine.length && !slots.length) return null;
  const items = [...slots.map((role) => ({ role, x: mine.find((y) => y.w.label === role) })), ...mine.filter((y) => !slots.includes(y.w.label ?? "")).map((x) => ({ role: x.w.label ?? "", x }))];
  const what = (n: Node) => n.name ? `@${n.name}` : n.caption?.split("\n")[0]?.replace(/ · .*/, "") || TAB_NAME[firstTab(n)];
  return (
    <div className={`fl-tv-inputs${node.made && !node.src ? " fresh" : ""}`} onPointerDown={stop} onDoubleClick={stop}>
      {items.map(({ role, x }) =>
        x ? (
          <button
            key={x.w.id}
            className="fl-tv-in"
            data-tip={`${ROLE_NAME(role)}: ${what(x.from)}`}
            onClick={(e) => node.made && act.wireRole && setOpen(open?.id === x.w.id ? null : { id: x.w.id, at: e.currentTarget.getBoundingClientRect() })}
          >
            {pictureThumb(x.from, 160) ? <img src={pictureThumb(x.from, 160)} alt="" draggable={false} /> : <i />}
            <small>{ROLE_NAME(role)}</small>
          </button>
        ) : (
          <span key={role} className="fl-tv-in empty" data-slot={role} data-tip={`${ROLE_NAME(role)}: wire a picture in`}>
            <i />
            <small>{ROLE_NAME(role)}</small>
          </span>
        ),
      )}
      {open && act.wireRole
        ? (() => {
            const x = wired.find((y) => y.w.id === open.id);
            if (!x) return null;
            return (
              <Pop at={open.at} onClose={() => setOpen(null)} keep=".fl-tv-in" className="menu fl-menu fl-tb-menu">
                {rolesFor(x.from, node).map((r) => {
                  const on = r.label === x.w.label && r.kind === flowOf(x.w, x.from);
                  return (
                    <button key={`${r.label}:${r.kind}`} className={on ? "check" : ""} onClick={() => (setOpen(null), act.wireRole!(x.w.id, r.label, r.kind))}>
                      <span className="fl-add-name">{r.name}</span>
                      <span className="fl-ck">{on ? FI.check : null}</span>
                    </button>
                  );
                })}
              </Pop>
            );
          })()
        : null}
    </div>
  );
}

/** The moment a clip's picture is: its picked `still`, else the start of its part (a shot's first frame). */
export function stillOf(n: Node): number | undefined {
  const part = filmPart(n);
  if (!part) return undefined;
  const end = Number.isFinite(part.to) ? part.to : Infinity;
  return n.still !== undefined ? Math.max(part.from, Math.min(end, n.still)) : n.type === "video" ? 0.1 : undefined;
}
/** A small copy of a node's picture: a clip's at its still (round 5), a picture's own. */
export function pictureThumb(n: Node, w: number): string | undefined {
  const part = filmPart(n);
  const t = stillOf(n);
  if (part && t !== undefined) return `${file(part.film)}?w=${w}&t=${t.toFixed(2)}`;
  if (part && n.type === "video") return `${file(part.film)}?w=${w}&t=0.1`;
  if (n.src && !/\.(pdf|svg)$/i.test(n.src)) return `${file(n.src)}?w=${w}`;
  return undefined;
}

/** Picture: a clip's still (a shot's first frame, or the frame picked with the slider), or the pictures wired in. */
function PictureView({ node, wired, act, selected }: { node: Node; wired: Wired[]; act: TabActions; selected: boolean }) {
  const pics = wired.filter((x) => wireOn(node, x, "picture") && x.from.src);
  const part = filmPart(node);
  const [t, setT] = useState<number | undefined>(stillOf(node));
  useEffect(() => setT(stillOf(node)), [node.still]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useRef(0);
  // round 6 (N2): the slider steps whole frames of the clip's own frame rate (ffprobe), numbered from 1
  const probe = useProbe(part?.film);
  const fps = probe?.fps || 25;
  const end = part ? (Number.isFinite(part.to) ? part.to : Number(node.duration) || probe?.duration || 0) : 0;
  const f0 = part ? Math.round(part.from * fps) : 0;
  const count = part ? Math.max(1, Math.round(end * fps) - f0) : 1;
  const frameOf = (time: number) => Math.max(0, Math.min(count - 1, Math.round(time * fps - 0.5) - f0));
  const timeOf = (i: number) => Math.round(((f0 + i + 0.5) / fps) * 1000) / 1000;
  const at = part ? frameOf(t ?? part.from) : 0;
  const pick = (i: number) => {
    if (!part) return;
    const next = timeOf(Math.max(0, Math.min(count - 1, i)));
    setT(next);
    clearTimeout(save.current);
    save.current = window.setTimeout(() => act.setStill?.(next), 250);
  };
  // ← and → step one frame (⇧: ten) while it is selected on this tab (before the board's nudge sees them)
  useEffect(() => {
    if (!selected || !part || !act.setStill) return;
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.metaKey || e.ctrlKey || e.altKey) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      pick(at + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 10 : 1));
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const own = part && t !== undefined ? `${file(part.film)}?w=640&t=${t.toFixed(3)}` : node.src ? (node.type === "video" ? `${file(node.src)}?w=640&t=0.1` : `${file(node.src)}?w=640`) : null;
  if (!own && !pics.length) return <Empty icon={FI.image} line="No picture yet" />;
  return (
    <>
      {own ? <img className="fl-tv-fill" src={own} alt="" draggable={false} /> : <img className="fl-tv-fill contain" src={`${file(pics[0].from.src!)}?w=640`} alt="" draggable={false} />}
      {part && act.setStill && selected && count > 1 ? (
        <label className="fl-still" onPointerDown={stop} onDoubleClick={stop} data-tip="The frame this clip's picture is  ←  →">
          <input type="range" min={0} max={count - 1} step={1} value={at} onChange={(e) => pick(Number(e.target.value))} />
          <span>{at + 1}</span>
        </label>
      ) : null}
    </>
  );
}

/** Clip: the part of the film a shot stands for, playing on a loop with its sound (or the whole clip). */
function ShotClip({ clip }: { clip: { film: string; from: number; to: number } }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true); // sound only when the user turns it on
  const [t, setT] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const start = () => {
      el.currentTime = clip.from;
      void el.play().catch(() => {});
    };
    if (el.readyState >= 1) start();
    else el.onloadedmetadata = start;
    const tick = () => {
      const end = Math.min(clip.to, el.duration || Infinity);
      if (el.currentTime >= end - 0.03 || el.currentTime < clip.from - 0.3) el.currentTime = clip.from;
      setT(el.currentTime - clip.from);
    };
    el.addEventListener("timeupdate", tick);
    return () => {
      el.removeEventListener("timeupdate", tick);
      el.pause();
    };
  }, [clip.film, clip.from, clip.to]);
  useEffect(() => {
    if (ref.current) ref.current.muted = muted;
  }, [muted]);
  const len = Number.isFinite(clip.to) ? clip.to - clip.from : (ref.current?.duration ?? 0);
  return (
    <>
      <video ref={ref} className="fl-tv-fill" src={file(clip.film)} muted={muted} playsInline preload="auto" crossOrigin="anonymous" />
      <div className="fl-tv-bar">
        <i style={{ width: len ? `${Math.min(100, (t / len) * 100)}%` : 0 }} />
      </div>
      {silentFilms.has(clip.film) ? null : <button className="fl-tv-mute" data-tip={muted ? "Sound on" : "Sound off"} aria-label={muted ? "Sound on" : "Sound off"} onPointerDown={stop} onClick={() => setMuted(!muted)}>
        {muted ? FI.soundOff : FI.soundOn}
      </button>}
    </>
  );
}

/* ---------- Sound: the film's measured sound (the Studio's manifest), else the clip's own, decoded here ---------- */

type Manifest = { dur?: number; hasAudio?: boolean; stems?: { id: string; label: string; src: string; silent?: boolean }[]; sounds?: { id: string; name: string; t: number; d: number; src: string }[]; peaks?: { src: string; rate: number } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Heard = { dir: string; m: Manifest | null; peaks: Record<string, any> };
const heard = new Map<string, Promise<Heard | null>>();
/** A film's sound as the Studio measured it (`<film>-studio/manifest.json` and its peaks), once per film. */
function hear(film: string) {
  if (!heard.has(film)) {
    const dir = film.replace(/\.[^./]+$/, "") + "-studio";
    heard.set(
      film,
      (async () => {
        const m = (await fetch(file(`${dir}/manifest.json`)).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as Manifest | null;
        if (m?.peaks?.src) {
          const p = await fetch(file(`${dir}/${m.peaks.src}`)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
          if (p) return { dir, m, peaks: p };
        }
        // never opened in the Studio: decode the clip's own sound here (small files only)
        const head = await fetch(file(film), { method: "HEAD" }).catch(() => null);
        const size = Number(head?.headers.get("content-length") ?? 0);
        if (!head?.ok || size > 80e6) return m ? { dir, m, peaks: {} } : null;
        try {
          const buf = await fetch(file(film)).then((r) => r.arrayBuffer());
          const ctx = new OfflineAudioContext(1, 1, 44100);
          const a = await ctx.decodeAudioData(buf);
          const ch = a.getChannelData(0);
          const rate = 20;
          const step = Math.floor(a.sampleRate / rate);
          const mix: number[] = [];
          for (let i = 0; i < ch.length; i += step) {
            let mx = 0;
            for (let j = i; j < Math.min(ch.length, i + step); j += 4) mx = Math.max(mx, Math.abs(ch[j]));
            mix.push(Math.round(mx * 255));
          }
          return { dir, m: m ?? { dur: a.duration }, peaks: { rate, mix } };
        } catch {
          return null;
        }
      })(),
    );
  }
  return heard.get(film)!;
}

/** One sound playing on the board at a time: a key, a file, and a stretch of it. */
const listeners = new Set<() => void>();
let now: string | null = null;
let el: HTMLAudioElement | null = null;
const tell = () => listeners.forEach((f) => f());
function playPart(key: string, path: string, from: number, to: number) {
  el?.pause();
  if (now === key) {
    now = null;
    return tell();
  }
  el = new Audio(file(path));
  el.currentTime = from;
  const mine = el;
  mine.ontimeupdate = () => {
    if (mine.currentTime >= to) (mine.pause(), now === key && ((now = null), tell()));
  };
  mine.onended = () => now === key && ((now = null), tell());
  now = key;
  void mine.play().catch(() => ((now = null), tell()));
  tell();
}
const usePlaying = () =>
  useSyncExternalStore(
    (f) => (listeners.add(f), () => listeners.delete(f)),
    () => now,
  );

/** Bars for a stretch of a peaks list (`rate` per second), against the loudest of the whole list. */
function Wave({ peaks, rate, from, to, bars = 64, top }: { peaks?: number[]; rate: number; from: number; to: number; bars?: number; top?: number }) {
  if (!peaks?.length) return <svg className="fl-wave" viewBox={`0 0 ${bars} 10`} preserveAspectRatio="none"><line x1="0" y1="5" x2={bars} y2="5" className="fl-wave-quiet" /></svg>;
  const peak = top ?? Math.max(1, ...peaks);
  const a = Math.floor(from * rate);
  const b = Math.max(a + 1, Math.min(peaks.length, Math.ceil(to * rate)));
  const per = (b - a) / bars;
  const hs = Array.from({ length: bars }, (_, i) => {
    let mx = 0;
    for (let j = Math.floor(a + i * per); j < Math.max(Math.floor(a + i * per) + 1, Math.floor(a + (i + 1) * per)); j++) mx = Math.max(mx, peaks[j] ?? 0);
    return Math.max(0.25, (mx / peak) * 5);
  });
  return (
    <svg className="fl-wave" viewBox={`0 0 ${bars} 10`} preserveAspectRatio="none">
      {hs.map((h, i) => (
        <rect key={i} x={i + 0.18} width={0.64} y={5 - h} height={h * 2} rx={0.3} />
      ))}
    </svg>
  );
}

const PLAY = (
  <svg viewBox="0 0 10 10" fill="currentColor" aria-hidden>
    <path d="M2.6 1.4v7.2L8.6 5z" />
  </svg>
);
const PAUSE = (
  <svg viewBox="0 0 10 10" fill="currentColor" aria-hidden>
    <rect x="2" y="1.6" width="2.2" height="6.8" rx="0.6" />
    <rect x="5.8" y="1.6" width="2.2" height="6.8" rx="0.6" />
  </svg>
);
type Part = { film: string; from: number; to: number };
const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

/** The sound a node itself has: a clip's stretch of its film, or a sound node's file (its `keep` stretch). */
function ownSound(node: Node): Part | null {
  if (node.type === "audio") return node.src ? { film: node.src, from: node.keep?.[0]?.in ?? 0, to: node.keep?.[0]?.out ?? Infinity } : null;
  return clipOf(node);
}
/** The sound coming in on a wire, with the wire's own in and out. */
function wiredSound(x: Wired): Part | null {
  const base = x.from.type === "audio" ? ownSound(x.from) : (clipOf(x.from) ?? (x.from.src ? { film: x.from.src, from: 0, to: Infinity } : null));
  if (!base) return null;
  return { film: base.film, from: x.w.in ?? base.from, to: x.w.out ?? base.to };
}

/**
 * Sound (round 5: one sound UI everywhere, a sound node's card and a clip's Sound tab alike): the mix over this piece,
 * then its stems and sounds as rows, each playable and each draggable out. A sound wired in comes first, with a mini
 * timeline when its length differs from the clip's: slide it to where it plays, trim its ends.
 */
function SoundView({ node, wired, act }: { node: Node; wired: Wired[]; act: TabActions }) {
  const own = ownSound(node);
  const fromWire = wired.find((x) => wireOn(node, x, "sound"));
  const inSound = fromWire ? wiredSound(fromWire) : null;
  const ref = useOwnWheel();
  if (!own && !inSound) return <Empty icon={FI.sound} line="No sound" />;
  const hostLen = own && Number.isFinite(own.to) ? own.to - own.from : Number(node.duration) || 0;
  return (
    <div ref={ref} className="fl-snd">
      {/* its own name (or what was asked for); never a second "Sound" under the label that already says so */}
      {node.type === "audio" && (node.caption?.split("\n")[0] || node.name || node.say?.text) ? <SoundTitle name={(node.caption?.split("\n")[0] || node.name || node.say?.text)!} part={own} /> : null}
      {inSound && fromWire ? (
        <>
          {node.type !== "audio" ? <SoundTitle name={`In: ${fromWire.from.caption?.split("\n")[0] || fromWire.from.name || "Sound"}`} part={inSound} /> : null}
          <SoundBlock node={node} k={`in:${fromWire.w.id}`} clip={inSound} act={act} words="" />
          {node.type !== "audio" && hostLen > 0 && act.wireSet ? <Place w={fromWire.w} from={fromWire.from} host={hostLen} set={act.wireSet} /> : null}
          {own ? <div className="fl-snd-sub">Its own sound</div> : null}
        </>
      ) : null}
      {own ? <SoundBlock node={node} k="own" clip={own} act={act} words={typeof node.shot?.words === "string" ? node.shot.words : ""} /> : null}
    </div>
  );
}

function SoundTitle({ name, part }: { name: string; part: Part | null }) {
  const len = part && Number.isFinite(part.to) ? part.to - part.from : 0;
  return (
    <div className="fl-snd-title">
      <span>{name}</span>
      {len ? <small>{fmt(len)}</small> : null}
    </div>
  );
}

/** A sound node's card: the same Sound view as a clip's Sound tab. */
export function SoundCard({ node, wired, act }: { node: Node; wired: Wired[]; act: TabActions }) {
  return (
    <div className="fl-tabview tv-sound tv-own" onDoubleClick={stop}>
      <SoundView node={node} wired={wired} act={act} />
    </div>
  );
}

/** One sound's mix, words, stems and sounds. */
function SoundBlock({ node, k: prefix, clip, act, words }: { node: Node; k: string; clip: Part; act: TabActions; words: string }) {
  const [h, setH] = useState<Heard | null | undefined>(undefined);
  const playing = usePlaying();
  useEffect(() => {
    let live = true;
    setH(undefined);
    void hear(clip.film).then((x) => live && setH(x));
    return () => {
      live = false;
    };
  }, [clip.film]);
  const rate = h?.peaks.rate ?? 100;
  const dur = h?.m?.dur ?? (Number.isFinite(clip.to) ? clip.to : 0);
  const to = Number.isFinite(clip.to) ? clip.to : dur || 1;
  const top = h?.peaks.mix ? Math.max(1, ...h.peaks.mix) : undefined;
  const stems = (h?.m?.stems ?? []).filter((s) => !s.silent);
  const sounds = (h?.m?.sounds ?? []).filter((s) => s.t < to && s.t + s.d > clip.from);
  const key = (k: string) => `${node.id}:${prefix}:${k}`;
  const Row = ({ k, name, path, peaks, at }: { k: string; name: string; path: string; peaks?: number[]; at?: number }) => (
    <div
      className={`fl-snd-row${playing === key(k) ? " on" : ""}${act.stemOut ? " drags" : ""}`}
      data-tip={act.stemOut ? "Drag out to make a sound of just this, or onto any card" : undefined}
      onPointerDown={act.stemOut ? (e) => dragStem(e, { name, src: path, from: Math.max(clip.from, at ?? 0), to, film: clip.film }, node.id, act.stemOut!) : undefined}
    >
      <button className="fl-play" onPointerDown={stop} onClick={() => playPart(key(k), path, Math.max(clip.from, at ?? 0), to)} aria-label={`Play ${name}`} data-tip={`Play ${name}`}>
        {playing === key(k) ? PAUSE : PLAY}
      </button>
      <span className="fl-snd-name">{name}</span>
      <Wave peaks={peaks} rate={rate} from={clip.from} to={to} bars={40} top={top} />
    </div>
  );
  return (
    <>
      <div className={`fl-snd-mix${playing === key("mix") ? " on" : ""}`}>
        <button className="fl-play" onPointerDown={stop} onClick={() => playPart(key("mix"), clip.film, clip.from, to)} aria-label="Play the sound" data-tip="Play">
          {playing === key("mix") ? PAUSE : PLAY}
        </button>
        {h === undefined ? <span className="fl-snd-wait" /> : <Wave peaks={h?.peaks.mix} rate={rate} from={clip.from} to={to} bars={72} />}
      </div>
      {words ? <p className="fl-snd-words">“{words}”</p> : null}
      {stems.map((s) => (
        <Row key={s.id} k={s.id} name={s.label} path={`${h!.dir}/${s.src}`} peaks={h?.peaks[s.id]} />
      ))}
      {sounds.map((s) => (
        <Row key={s.id} k={s.id} name={s.name} path={`${h!.dir}/${s.src}`} peaks={h?.peaks[s.id]} at={s.t} />
      ))}
      {h === null && !stems.length && node.shot?.stems ? <p className="fl-snd-words">{String(node.shot.stems)}</p> : null}
    </>
  );
}

/**
 * Where a wired sound plays in the clip (round 5): the clip's length is the bar, the sound a block on it. Drag the block
 * to slide it (`at`), its ends to trim it (`in`, `out` in the sound). Saved on the wire when let go.
 */
function Place({ w, from, host, set }: { w: Wire; from: Node; host: number; set: (id: string, patch: Partial<Wire>) => void }) {
  const base = from.type === "audio" ? ownSound(from) : clipOf(from);
  const lo = base?.from ?? 0;
  const hi = base && Number.isFinite(base.to) ? base.to : lo + host;
  const [v, setV] = useState({ at: w.at ?? 0, in: w.in ?? lo, out: w.out ?? Math.min(hi, lo + Math.max(host, 0.1)) });
  useEffect(() => setV({ at: w.at ?? 0, in: w.in ?? lo, out: w.out ?? Math.min(hi, lo + Math.max(host, 0.1)) }), [w.at, w.in, w.out]); // eslint-disable-line react-hooks/exhaustive-deps
  const bar = useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent, part: "move" | "in" | "out") => {
    e.stopPropagation();
    e.preventDefault();
    const W = bar.current!.getBoundingClientRect().width;
    const x0 = e.clientX;
    const s0 = v;
    let now = v;
    const move = (ev: PointerEvent) => {
      const d = ((ev.clientX - x0) / W) * host;
      if (part === "move") now = { ...s0, at: Math.max(-(s0.out - s0.in) + 0.1, Math.min(host - 0.1, s0.at + d)) };
      else if (part === "in") {
        const i = Math.max(lo, Math.min(s0.out - 0.1, s0.in + d));
        now = { ...s0, in: i, at: s0.at + (i - s0.in) };
      } else now = { ...s0, out: Math.min(hi, Math.max(s0.in + 0.1, s0.out + d)) };
      setV(now);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const r = (x: number) => Math.round(x * 100) / 100;
      set(w.id, { at: r(now.at), in: r(now.in), out: r(now.out) });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const len = v.out - v.in;
  return (
    <div ref={bar} className="fl-snd-place" onPointerDown={stop} data-tip="Where the sound plays in this clip: drag it, or trim its ends">
      <b style={{ left: `${(Math.max(0, v.at) / host) * 100}%`, width: `${(Math.min(host - Math.max(0, v.at), len + Math.min(0, v.at)) / host) * 100}%` }} onPointerDown={(e) => drag(e, "move")}>
        <i onPointerDown={(e) => drag(e, "in")} />
        <i onPointerDown={(e) => drag(e, "out")} />
      </b>
      <small>
        {v.at >= 0 ? `at ${v.at.toFixed(1)} s` : `${(-v.at).toFixed(1)} s in`} · {len.toFixed(1)} s
      </small>
    </div>
  );
}

/** Shot facts worth reading as the look of a shot, in this order. */
const FACTS = ["what", "camera", "light", "text", "voice", "sound", "cut"];

/** Prompt: what made it (a made picture), or what the shot is, read from the film (a real one). */
function PromptView({ node, wired, act }: { node: Node; wired: Wired[]; act: TabActions }) {
  const ref = useOwnWheel();
  // round 7 (I2): what flows in as words, named after where it comes from ("From Read from the sound"), folded to 3 lines
  const texts = wired.filter((x) => wireOn(node, x, "prompt")).map((x) => ({ id: x.w.id, from: sourceName(x.from), text: wordsOf(x.from) || (x.from.type === "audio" ? "(described when it runs)" : x.from.type === "image" || x.from.type === "video" ? "(read when it runs)" : "") }));
  const made = node.made ? (node.versions?.[node.shown ?? 0]?.prompt ?? node.made.prompt) : node.type === "audio" ? (node.say?.text ?? "") : "";
  const real = !node.made && node.type !== "audio" ? deconstruct(node) : node.type === "audio" && !node.say ? (node.prompt ?? "") : "";
  // a made node's own prompt is written here (the band under it is gone): edited in place, saved on blur
  if ((node.made || node.say) && act.savePrompt) {
    const fresh = freshMade(node);
    return (
      <div
        ref={ref}
        className="fl-pv"
        onKeyDownCapture={(e) => {
          // round 7: ⌘↵ in the field is "done writing": a guessed kind is decided from the words and its tab shows,
          // Ready to make; the next ⌘↵ (or Generate) makes it
          if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || !act.decide) return;
          const el = e.target as HTMLElement & { value?: string };
          if (!el.closest("textarea, input, [contenteditable]")) return;
          const words = typeof el.value === "string" ? el.value : (el.closest("[contenteditable]") as HTMLElement | null)?.innerText ?? "";
          const decide = act.decide;
          window.setTimeout(() => decide(words), 30);
        }}
      >
        {fresh && act.kindSet ? <KindChip node={node} set={act.kindSet} /> : <span className="fl-pv-tag">{node.made ? (modelOf(node.made.model)?.name ?? node.made.model) : "Prompt"}</span>}
        {texts.map((x) => (
          <FromText key={x.id} from={x.from} text={x.text} />
        ))}
        <PromptEdit
          id={node.id}
          value={(node.made ? node.made.prompt : node.say?.text) ?? ""}
          hint={texts.length ? "Add to the prompt (optional)" : node.undecided ? "What should this become?" : node.type === "audio" ? (node.say?.kind === "voice" ? "Type what to say..." : "Describe the sound...") : node.made?.kind === "video" ? "Describe the clip..." : "Describe the picture..."}
          onSave={act.savePrompt}
          onTyped={node.undecided && act.kindSet ? (t) => {
            // the words switch what it becomes only when they say so (clip only when they clearly ask for motion)
            const k = intentOf(t);
            if (k && k !== madeKind(node)) act.kindSet!(k);
          } : undefined}
          onEmptyEsc={node.undecided ? act.dropUndecided : undefined}
          boardUndo={!!node.undecided && !node.made?.prompt}
        />
      </div>
    );
  }
  if (!made && !real && !texts.length) {
    // a sound taken from a film (a stem dragged out): its prompt is written from what it is (round 5)
    if (node.type === "audio" && !node.say) return <Empty icon={FI.sound} line="Not described yet" action={act.describeSound ? { name: "Describe this sound", run: act.describeSound } : undefined} />;
    // round 6 (N7): a real picture or clip: Claude reads it and writes the prompt that would make it again
    if (!node.made && node.type !== "audio" && act.writePrompt) return <Empty icon={FI.text} line="Not made from a prompt" action={{ name: "Write its prompt", run: act.writePrompt }} />;
    return <Empty icon={FI.text} line={node.made || node.type === "audio" ? "No prompt yet" : "Not made from a prompt"} />;
  }
  const facts = real && node.shot && !node.prompt ? FACTS.filter((k) => node.shot![k] !== undefined && !/^\s*none\s*$/i.test(String(node.shot![k]))) : [];
  return (
    <div ref={ref} className="fl-pv">
      <span className={`fl-pv-tag${real ? " real" : ""}`}>{real ? (node.type === "audio" ? "Read from the sound" : "Read from the film") : node.made ? `Made with ${modelOf(node.made.model)?.name ?? node.made.model}` : "Made from this prompt"}</span>
      {texts.map((x) => (
        <FromText key={x.id} from={x.from} text={x.text} />
      ))}
      {facts.length ? (
        <dl className="fl-pv-facts">
          {facts.map((k) => (
            <div key={k}>
              <dt>{k[0].toUpperCase() + k.slice(1)}</dt>
              <dd>{String(node.shot![k])}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="fl-pv-text">{made || real}</p>
      )}
      {node.factsBy === "claude" && real ? <small className="fl-pv-by">Facts by Claude, not checked yet</small> : null}
    </div>
  );
}

/** Words wired in, as context over the field: "From <source>", up to three lines; a click unfolds the rest. */
function FromText({ from, text }: { from: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <p className={`fl-pv-in${open ? " open" : ""}`} onPointerDown={stop} onClick={() => setOpen(!open)} data-tip={open ? undefined : "Show all"}>
      <small>From {from}</small>
      <span>{text}</span>
    </p>
  );
}

/** A prompt written in place: saved when you leave it (⌘↵ saves and lets the node's Run take it). */
function PromptEdit({ id, value, hint, onSave, onTyped, onEmptyEsc, boardUndo }: { id?: string; value: string; hint: string; onSave: (v: string) => void; onTyped?: (v: string) => void; onEmptyEsc?: () => void; boardUndo?: boolean }) {
  const [v, setV] = useState(value);
  const noSave = useRef(false);
  const focused = useRef(false);
  const touched = useRef(false);
  const box = useRef<MentionHandle>(null);
  const typedAt = useRef(0);
  useEffect(() => {
    if (!focused.current) setV(value);
  }, [value]);
  // a new node from a dropped wire: its field takes the keyboard at once (round 5)
  useEffect(() => {
    if (!id) return;
    const on = (e: Event) => (e as CustomEvent<{ id: string }>).detail.id === id && box.current?.focus();
    window.addEventListener("shutta:focus-prompt", on);
    return () => window.removeEventListener("shutta:focus-prompt", on);
  }, [id]);
  return (
    <MentionField
      ref={box}
      className="fl-pv-edit"
      value={v}
      placeholder={hint}
      onPointerDown={stop}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        if (noSave.current) return void (noSave.current = false);
        if (v !== value) onSave(v);
      }}
      onChange={(t) => {
        setV(t);
        touched.current = true;
        if (onTyped) {
          clearTimeout(typedAt.current);
          typedAt.current = window.setTimeout(() => onTyped(t), 450);
        }
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        // a card just made from a dropped wire (still undecided): ⌘Z is the board's, one step that takes it away
        // with its wire and whatever was typed (the words were never saved)
        if (boardUndo && (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
          e.preventDefault();
          noSave.current = true;
          e.currentTarget.blur();
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: true }));
          return;
        }
        if (e.key === "Escape" && onEmptyEsc && !v.trim() && !touched.current) return onEmptyEsc();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) e.currentTarget.blur();
      }}
    />
  );
}

/**
 * Drag a stem row out of a Sound tab: it lifts, a ghost with its name follows the pointer, and where it lands decides
 * what it becomes (another node's Sound tab: that node's sound; the board: a sound node of just this stem).
 */
function dragStem(e: React.PointerEvent, stem: Stem, self: string, out: NonNullable<TabActions["stemOut"]>) {
  if (e.button !== 0 || (e.target as Element).closest("button")) return;
  e.stopPropagation();
  e.preventDefault();
  const row = e.currentTarget as HTMLElement;
  const start = { x: e.clientX, y: e.clientY };
  let ghost: HTMLDivElement | null = null;
  let over: HTMLElement | null = null;
  // round 5: any card takes it (into its Sound tab); its own card does nothing
  const target = (x: number, y: number) => {
    for (const k of document.elementsFromPoint(x, y)) {
      if (k.closest(".fl-tabs, .fl-reach") && !k.closest(".fl-tab")) continue;
      const card = k.closest(".node[data-id]") as HTMLElement | null;
      if (!card || card.classList.contains("section")) continue;
      if (card.getAttribute("data-id") === self) return card;
      if (card.matches(".image, .video, .audio") && !card.classList.contains("in-film")) return card;
    }
    return null;
  };
  const move = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      row.classList.add("lifted");
      ghost = document.createElement("div");
      ghost.className = "fl-stem-ghost";
      ghost.textContent = stem.name;
      document.body.appendChild(ghost);
      document.body.classList.add("stem-dragging");
    }
    ghost.style.transform = `translate(${ev.clientX + 10}px, ${ev.clientY + 8}px)`;
    const t = target(ev.clientX, ev.clientY);
    if (t !== over) {
      over?.classList.remove("drop-into");
      if (t && t.getAttribute("data-id") !== self) t.classList.add("drop-into");
      over = t;
    }
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    row.classList.remove("lifted");
    document.body.classList.remove("stem-dragging");
    over?.classList.remove("drop-into");
    if (!ghost) return;
    const g = ghost;
    // landing: the ghost settles where it was let go and fades
    g.animate([{ opacity: 1, transform: g.style.transform }, { opacity: 0, transform: `${g.style.transform} scale(0.6)` }], { duration: 180, easing: "cubic-bezier(0.16, 1, 0.28, 1)" }).onfinish = () => g.remove();
    const onto = over?.getAttribute("data-id") ?? undefined;
    // let go over its own card: nothing happens (it never lands behind it)
    if (onto === self) return;
    const onBoard = !!document.elementsFromPoint(ev.clientX, ev.clientY).find((k) => k.classList.contains("canvas"));
    if (onto || onBoard) out(stem, { x: ev.clientX, y: ev.clientY }, onto);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

/** Inputs wired in since the version on screen was made: the node can be run again with them. */
export function freshInputs(node: Node, wired: Wired[]): boolean {
  // the wire from what it was cut or split from (a cut-out, a stem) says where it came from: nothing to remake with
  if (node.origin) wired = wired.filter((x) => x.from.id !== node.origin);
  const keys = wired.map((x) => `${x.from.id}:${x.w.label}`);
  if (!keys.length) return false;
  // a real picture with something wired in: it can be remade with it; a made sound runs again from its own Run (round 7)
  if (!node.made) return !node.say;
  const v = node.versions?.[node.shown ?? 0];
  if (!v?.src) return false;
  if (v.from) return keys.some((k) => !v.from!.includes(k));
  const refs = new Set(node.made.refs ?? []);
  // made before versions kept their inputs: anything not among its refs is new
  return wired.some((x) => !refs.has(x.from.id));
}

/** The Rerun (or Remake) button over a node that has new inputs, shown even when it is not selected. */
export function RerunPill({ real, onRun }: { real: boolean; onRun: () => void }) {
  return (
    <button className="fl-rerun" onPointerDown={stop} onDoubleClick={stop} onClick={onRun} data-tip={real ? "Make a new one beside it, with the new input" : "Run again with the new input, as a new version"}>
      {FI.up}
      {real ? "Remake" : "Rerun"}
    </button>
  );
}

const KIND_NAME: Record<MadeKind, string> = { picture: "Picture", clip: "Clip", sound: "Sound" };

/** Before the first run (round 5, B20): what it becomes and with which model, as a chip you can switch. */
function KindChip({ node, set }: { node: Node; set: NonNullable<TabActions["kindSet"]> }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const kind = madeKind(node);
  // round 7 (I2): the chip names what Run makes on the open tab: "Sound · Eleven SFX", never Picture for a sound
  const model = node.made ? (modelOf(node.made.model)?.name ?? node.made.model) : SOUND_MODEL[node.say?.kind ?? "effect"];
  return (
    <>
      <button className="fl-kind-chip" onPointerDown={stop} onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())} data-tip={node.undecided ? "A guess from the words: pick one, or switch the tab" : undefined}>
        {KIND_NAME[kind]} · {model}
        {FI.caret}
      </button>
      {at ? (
        <Pop at={at} onClose={() => setAt(null)} keep=".fl-kind-chip" className="menu fl-menu fl-tb-menu">
          {(["picture", "clip", "sound"] as MadeKind[]).map((k) => (
            <button key={k} className={k === kind ? "check" : ""} onClick={() => (setAt(null), set(k, k === "sound" ? soundKindOf(node.made?.prompt ?? node.say?.text ?? "") : undefined, true))}>
              <span className="fl-add-name">{KIND_NAME[k]}</span>
              <span className="fl-ck">{k === kind ? FI.check : null}</span>
            </button>
          ))}
          <span className="menu-sep" />
          {node.made
            ? MODELS[node.made.kind]
                .filter((m) => !m.utility)
                .map((m) => (
                  <button key={m.id} className={m.id === node.made!.model ? "check" : ""} onClick={() => (setAt(null), set(kind, m.id, true))}>
                    <span className="fl-add-name">{m.name}</span>
                    <span className="fl-ck">{m.id === node.made!.model ? FI.check : null}</span>
                  </button>
                ))
            : (["effect", "music", "voice"] as const).map((k) => (
                <button key={k} className={k === (node.say?.kind ?? "effect") ? "check" : ""} onClick={() => (setAt(null), set("sound", k, true))}>
                  <span className="fl-add-name">{SOUND_MODEL[k]}</span>
                  <span className="fl-ck">{k === (node.say?.kind ?? "effect") ? FI.check : null}</span>
                </button>
              ))}
        </Pop>
      ) : null}
    </>
  );
}
