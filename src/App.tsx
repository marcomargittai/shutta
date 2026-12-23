import { DrawerHandle } from "./DrawerHandle";
import { ExportPill } from "./studio/ExportPill";
import { LoadPill } from "./studio/LoadPill";
import { CosmosPanel, type CosmosSeed } from "./CosmosPanel";
import { seedFor } from "./cosmosSeed";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import {
  align,
  bounds,
  contains,
  arrangeSection,
  LAYOUTS,
  overlaps,
  placeIn,
  smooth,
  snapToOthers,
  type Guides,
  tidy,
  topLevel,
  withChildren,
  withSections,
  flowFilms,
  keepOutOfWalls,
  roomUnderWalls,
  hiddenOnBoard,
  filmOfSection,
  cutOfSection,
  framesInOrder,
  orderFrames,
  wireWeight,
  anchor,
  wallWidth,
  cardSize,
  type AlignMode,
} from "./geometry";
import { Icon } from "./icons";
import { Inspector } from "./Inspector";
import { hold as holdLoading, moved as viewMoved, pause as pauseLoading } from "./load";
import { setInstant, setPreviews } from "./previews";
import { Item, small, src as fileSrc, type Handlers } from "./Item";
import { activePlayer, clock, playerFor, setStepped } from "./Player";
import { PIECE_MIME, Studio, type EmbedApi, type StudioVideo } from "./studio/Studio";
import { EditMode, type EditState } from "./EditMode";
import "./editmode.css";
import { exportCut } from "./studio/render";
import { success } from "./Support";
import { ThemeToggle } from "./theme";
import { ThemeButton } from "./ThemeButton";
import type { Piece } from "./studio/model";
import { Cursors, JoinDialog, People, SharePop, Welcome, getMe, sendPresence, usePeople, type Me } from "./Together";
import type { Person } from "./live";
import { DEFAULT_BEATS, SOUND_LINE, STRUCTURES, type Audio, type ShotStudy, type SoundStudy, type Version, type BoardFile, type BoardInfo, type Box, type Node, type Page, type Structure, type Tool, type TrashedPage, type View, type Wire, TRASH_DAYS } from "./types";
import { following, onFileChange, onFocus, type Focus } from "./live";
import { asShot, boardFollowsCut, cutFollowsBoard, filmOfCard, readCut } from "./filmSync";
import { AssetsContext, setMentionSource, type Asset } from "./Mentions";
import { mentionIds, plainMentions, withMentionIds } from "./mentionText";
import { readingOrder, Sidebar, type CardTo, type LeftTab, type Similar } from "./Sidebar";
import { Review, type ReviewPart } from "./review/Review";
import { mediaOf, type MediaScope } from "./review/scope";
import { exportFiles, Strip } from "./Strip";
import { Chat, signInClaude, type ChatMessage, type PastChat } from "./Chat";
import { forBoard, shotFacts, STUDY_KEYS, studyLines } from "./soundStudy";
import { ClaudePicker, Composer, costsCredits, type Draft, type Setup } from "./Composer";
import { type CosmosProposal, type SoundProposal, cleanParams, contextFor, MODELS, DEFAULT_MODEL, fitSections, loadAccepted, lookOf, modelOf, withLook, placeRun, priceKey, ratio, readProposals, refsOf, takesFor, type BoardEdits, type CardProposal } from "./make";
import { Viewer } from "./Viewer";
import { useDismiss } from "./dismiss";
import { copyText } from "./copy";
import { Tooltips } from "./Tooltips";
import { SetupCheck } from "./Setup";
import { projectTemplate } from "./templates";
import { Wires } from "./Wires";
import { type DockAction } from "./Dock";
import { AddNodeMenu, type AddId } from "./AddNode";
import { MadeControls, NodeToolbar } from "./NodeBar";
import { ChatBar } from "./ChatBar";
import { NotesList } from "./FlowsPanels";
import { FI } from "./flowIcons";
import { deconstruct, flowOf, freshMade, inputsOf as portsOf, intentOf, kindOfTab, madeKind, soundKindOf, wordsOf, outFlowOf, POINTS_AT_SOURCE, refused, tabOfWire, wireFor, wireRule, type Landing, type MadeKind, type TabId, filmPart, firstModel, FLOW_OF, footOf, gives, isMade, KIND_OF, kindName, lacks, outputOf, roleOf, TAB_ROW, tabbed, tabsOf, takesContext, UTILITY, type Flow, type PortKind } from "./ports";
import { firstTab, pictureThumb, probeFilm, stillOf, type Wired } from "./NodeTabs";
import { openPictureEditor } from "./PictureEditor";
import type { RunHow } from "./NodeChrome";
import { fitSection, stemNode, textContext, toggleWall } from "./boardActs";
import { ToolPick } from "./ToolPick";
import type { Spawned, ToolAct, ToolsApi } from "./PictureTools";
import { Pop } from "./Pop";
import { PictureEditor, closePictureEditor, usePictureEditorId } from "./PictureEditor";
import { takeSkills } from "./Skills";
import { cleanEdits } from "./pictureEdits";
import { setThemePref, useThemePref } from "./theme";
import { clearDropTarget, markDropTarget, markDropTargetAt } from "./dropTarget";
import { BoardDraw } from "./draw/BoardDraw";
import { LivingPen } from "./draw/LivingPen";
import { FeedbackButton } from "./Feedback";
import { panelsSlideOut } from "./panelExit";
import { overChat as overChatBox } from "./chatRefs";
import { Storage } from "./Storage";
import { layerExtra, waitForLayer, type LayerSpec } from "./draw/follow";

/**
 * The film board: a free canvas per film, Forma's style in dark, Figma's controls. One board is one
 * file, <data folder>/boards/<name>.json (see types.ts and AGENTS.md). Every save reads the latest file, applies
 * only the change and writes it back, one save at a time, so Claude's edits and the user's never collide.
 */

const fileApi = (name: string) => `/api/file?path=${encodeURIComponent(`boards/${name}.json`)}`;
const uid = (type: string) => `${type}-${crypto.randomUUID().slice(0, 8)}`;
/** Clip files measured by ffprobe (`GET /api/probe`), for cards that do not say how long they are. */
const probedDur = new Map<string, number>();
const clamp = (k: number) => Math.min(8, Math.max(0.02, k));
/** What a change can touch: the nodes and wires, and the board's pages and name. */
type Meta = { pages?: Page[]; name?: string; length?: number; beats?: string[]; trash?: TrashedPage[] };
/** Deleted pages younger than TRASH_DAYS; older ones are purged on the next save. */
const unexpired = (trash: TrashedPage[] | undefined) => (trash ?? []).filter((t) => Date.now() - Date.parse(t.deletedAt) < TRASH_DAYS * 864e5);
type State = { nodes: Node[]; wires: Wire[] } & Meta;
/**
 * One undo step: only what it touched, before and after. Nodes and wires by id; the order of the node list
 * (the panel's section order, front and back) and the pages and name when those changed.
 */
type Step = {
  nodes: [string, Node | null, Node | null][];
  wires: [string, Wire | null, Wire | null][];
  order?: [string[], string[]];
  meta?: [Meta, Meta];
};

const ids = (list: { id: string }[]) => list.map((n) => n.id);
/** A copy starts fresh: no likes, skips, comments or credits, and no @name (names stay unique). */
const copyOf = ({ liked: _l, skipped: _s, comments: _c, credits: _r, name: _n, pick: _p, ...n }: Node): Node => n as Node;
const sameMeta = (a: Meta, b: Meta) => JSON.stringify([a.pages, a.name, a.length, a.beats, a.trash ?? []]) === JSON.stringify([b.pages, b.name, b.length, b.beats, b.trash ?? []]);

function diff(a: State, b: State): Step {
  const pairs = <T extends { id: string }>(x: T[], y: T[]) => {
    const before = new Map(x.map((n) => [n.id, n]));
    const after = new Map(y.map((n) => [n.id, n]));
    const out: [string, T | null, T | null][] = [];
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const p = before.get(id) ?? null;
      const q = after.get(id) ?? null;
      if (JSON.stringify(p) !== JSON.stringify(q)) out.push([id, p, q]);
    }
    return out;
  };
  const step: Step = { nodes: pairs(a.nodes, b.nodes), wires: pairs(a.wires, b.wires) };
  if (ids(a.nodes).join() !== ids(b.nodes).join()) step.order = [ids(a.nodes), ids(b.nodes)];
  if (!sameMeta(a, b)) step.meta = [{ pages: a.pages, name: a.name, length: a.length, beats: a.beats, trash: a.trash }, { pages: b.pages, name: b.name, length: b.length, beats: b.beats, trash: b.trash }];
  return step;
}
const empty = (s: Step) => !s.nodes.length && !s.wires.length && !s.order && !s.meta;

/** What the left panel's find can narrow to (Shutta's kinds of thing). */
export type FindOpts = { kind: "all" | "pages" | "sections" | "clips" | "pictures" | "notes" | "prompts" | "sound" | "links"; matchCase: boolean; whole: boolean };
function inKind(n: Node, kind: FindOpts["kind"]) {
  switch (kind) {
    case "pages":
      return false;
    case "sections":
      return n.type === "section";
    case "clips":
      return n.type === "video" || !!n.shot;
    case "pictures":
      return n.type === "image" && !n.shot;
    case "notes":
      return n.type === "note" || n.type === "text";
    case "prompts":
      return !!(n.prompt || n.made?.prompt);
    case "sound":
      return n.type === "audio" || !!(n.shot && (n.shot.words || n.shot.sounds));
    case "links":
      return n.type === "link" || n.type === "doc";
    default:
      return true;
  }
}
function textHas(text: string, q: string, o: FindOpts) {
  const hay = o.matchCase ? text : text.toLowerCase();
  if (!o.whole) return hay.includes(q);
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}_])${esc}($|[^\\p{L}\\p{N}_])`, "u").test(hay);
}

/** Put one side of a step back onto the latest board. */
function applyStep(step: Step, side: 1 | 2) {
  return (s: State): State => {
    const put = <T extends { id: string }>(list: T[], changes: [string, T | null, T | null][]) => {
      let out = [...list];
      for (const c of changes) {
        const target = c[side];
        const i = out.findIndex((n) => n.id === c[0]);
        if (!target) out = out.filter((n) => n.id !== c[0]);
        else if (i >= 0) out[i] = target;
        else out.push(target);
      }
      return out;
    };
    let nodes = put(s.nodes, step.nodes);
    if (step.order) {
      const rank = new Map(step.order[side - 1].map((id, i) => [id, i]));
      nodes = [...nodes].sort((p, q) => (rank.get(p.id) ?? 1e9) - (rank.get(q.id) ?? 1e9));
    }
    const meta = step.meta ? step.meta[side - 1] : {};
    return { ...s, ...meta, nodes, wires: put(s.wires, step.wires) };
  };
}

/** The version of each board as last read; a save says which version it was made from. */
const versions = new Map<string, string>();

async function readBoard(board: string): Promise<BoardFile> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(fileApi(board), { cache: "no-store" });
    const d = r.ok ? ((await r.json()) as BoardFile) : null;
    if (d && Array.isArray(d.nodes)) {
      const tag = r.headers.get("X-Board-Version");
      if (tag) versions.set(board, tag);
      return d;
    }
    if (attempt >= 2) throw new Error("Could not read the board file");
    await new Promise((ok) => setTimeout(ok, 200));
  }
}

async function upload(file: File, board: string) {
  const r = await fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/drops`)}&name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    body: file,
  });
  return ((await r.json()) as { path: string }).path;
}

/** A dropped picture or film's size, and a picture of it to show at once (the file itself, or the film's first frame). */
function mediaSize(file: File): Promise<{ w: number; h: number; look?: string }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    if (file.type.startsWith("video")) {
      const v = document.createElement("video");
      v.muted = true;
      v.preload = "auto";
      let size = { w: 16, h: 9 };
      const done = (look?: string) => {
        URL.revokeObjectURL(url);
        resolve({ ...size, look });
      };
      // a film the Mac cannot draw here (or one that takes long) still comes in, just without the early frame
      const late = window.setTimeout(() => done(), 1500);
      v.onloadedmetadata = () => {
        size = { w: v.videoWidth || 16, h: v.videoHeight || 9 };
        v.currentTime = Math.min(0.1, (v.duration || 1) / 2);
      };
      v.onseeked = () => {
        clearTimeout(late);
        try {
          const c = document.createElement("canvas");
          const k = Math.min(1, 640 / Math.max(1, size.w));
          c.width = Math.round(size.w * k);
          c.height = Math.round(size.h * k);
          c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
          done(c.toDataURL("image/jpeg", 0.8));
        } catch {
          done();
        }
      };
      v.onerror = () => {
        clearTimeout(late);
        done();
      };
      v.src = url;
    } else {
      const i = new Image();
      // the file itself stays the card's picture until its own small copy is there
      i.onload = () => resolve({ w: i.naturalWidth || 1, h: i.naturalHeight || 1, look: url });
      i.onerror = () => resolve({ w: 4, h: 3 });
      i.src = url;
    }
  });
}

/** The nearest place to a box where it overlaps nothing: searched in rings around it, right and down first. */
function freeSpot(nodes: Box[], want: Box): Box {
  const gap = 40;
  const clear = (b: Box) => !nodes.some((n) => overlaps(n, { x: b.x - gap, y: b.y - gap, w: b.w + gap * 2, h: b.h + gap * 2 }));
  if (clear(want)) return want;
  // the nearest gap: just past an edge of something nearby (right of it, under it, left of it, above it), else a fine search
  const far = 4000;
  const near = nodes.filter((n) => overlaps(n, { x: want.x - far, y: want.y - far, w: want.w + far * 2, h: want.h + far * 2 }));
  const xs = [want.x, ...near.flatMap((n) => [n.x + n.w + gap, n.x - gap - want.w])];
  const ys = [want.y, ...near.flatMap((n) => [n.y + n.h + gap, n.y - gap - want.h])];
  const cands: Box[] = [];
  for (const x of xs) cands.push({ ...want, x });
  for (const y of ys) cands.push({ ...want, y });
  const dist = (b: Box) => Math.hypot(b.x - want.x, b.y - want.y);
  cands.sort((a, b) => dist(a) - dist(b));
  for (const b of cands.slice(0, 400)) if (clear(b)) return b;
  for (let ring = 1; ring < 60; ring++) {
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const b = { ...want, x: want.x + dx * ring * 80, y: want.y + dy * ring * 80 };
      if (clear(b)) return b;
    }
  }
  return want;
}

/**
 * Where a new picture goes in a section: a free spot inside it first (right of what it was made from, then the next
 * free place in reading order). If none fits, the section grows: to the right, down or to the left, whichever runs
 * into nothing else on the page; only if every way is blocked does it take the one that overlaps least.
 * Returns the spot and the section's new box.
 */
function spotInSection(section: Box & { id: string }, w: number, h: number, inside: Box[], others: Box[], anchor?: Box): { spot: Box; grown: Box } {
  const gap = 24;
  const pad = 40;
  const clearOf = (b: Box) => !inside.some((n) => overlaps(n, { x: b.x - gap, y: b.y - gap, w: b.w + gap * 2, h: b.h + gap * 2 }));
  const fits = (b: Box) => b.x >= section.x + pad && b.y >= section.y + pad && b.x + b.w <= section.x + section.w - pad && b.y + b.h <= section.y + section.h - pad;
  // 1. Inside, as it is: candidate corners from what is already there, in reading order, after the anchor first.
  const xs = [section.x + pad, ...inside.map((n) => n.x + n.w + gap), ...inside.map((n) => n.x)];
  const ys = [section.y + pad, ...inside.map((n) => n.y + n.h + gap), ...inside.map((n) => n.y)];
  const tries: Box[] = [];
  if (anchor) tries.push({ x: anchor.x + anchor.w + gap, y: anchor.y, w, h });
  for (const y of [...new Set(ys)].sort((a, b) => a - b)) for (const x of [...new Set(xs)].sort((a, b) => a - b)) tries.push({ x, y, w, h });
  for (const b of tries) if (fits(b) && clearOf(b)) return { spot: b, grown: section };
  // 2. Grow. Each way: where the picture goes and the section's new box.
  const row = anchor ? inside.filter((n) => n.y < anchor.y + anchor.h && n.y + n.h > anchor.y) : [];
  const rightX = Math.max(section.x + pad, ...(row.length ? row : inside).map((n) => n.x + n.w + gap));
  const rightY = anchor?.y ?? section.y + pad;
  const downY = Math.max(section.y + pad, ...inside.map((n) => n.y + n.h + gap));
  const ways: { spot: Box; grown: Box }[] = [
    { spot: { x: rightX, y: rightY, w, h }, grown: { x: section.x, y: section.y, w: Math.max(section.w, rightX + w + pad - section.x), h: Math.max(section.h, rightY + h + pad - section.y) } },
    { spot: { x: section.x + pad, y: downY, w, h }, grown: { x: section.x, y: section.y, w: Math.max(section.w, w + pad * 2), h: Math.max(section.h, downY + h + pad - section.y) } },
    { spot: { x: section.x - w - gap, y: rightY, w, h }, grown: { x: section.x - w - gap - pad, y: section.y, w: section.w + w + gap + pad, h: Math.max(section.h, rightY + h + pad - section.y) } },
  ];
  // The way the row naturally continues comes first, then down, then left.
  const order = anchor ? ways : [ways[1], ways[0], ways[2]];
  const hit = (b: Box) => others.reduce((sum, o) => {
    const ox = Math.min(b.x + b.w, o.x + o.w) - Math.max(b.x, o.x);
    const oy = Math.min(b.y + b.h, o.y + o.h) - Math.max(b.y, o.y);
    return sum + (ox > -gap && oy > -gap ? Math.max(ox + gap, 1) * Math.max(oy + gap, 1) : 0);
  }, 0);
  const free = order.find((o) => clearOf(o.spot) && hit(o.grown) === 0);
  return free ?? [...order].sort((a, b) => hit(a.grown) - hit(b.grown))[0];
}

/** The real width and height of a finished take, so it shows at its true shape. */
function measure(url: string, video: boolean): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    if (video) {
      const v = document.createElement("video");
      v.onloadedmetadata = () => resolve({ w: v.videoWidth || 16, h: v.videoHeight || 9 });
      v.onerror = () => resolve(null);
      v.src = url;
    } else {
      const i = new Image();
      i.onload = () => resolve({ w: i.naturalWidth || 1, h: i.naturalHeight || 1 });
      i.onerror = () => resolve(null);
      i.src = url;
    }
  });
}

/** Floating chrome over the board: the wheel and a pinch over it still pan and zoom the board (round 9). */
const FLOATING = ".fl-toolbar, .fl-tabs, .badges, .dw-pill, .dw-runall, .lp-home, .fl-chat, .fl-tools, .fl-group, .fl-corner, .fl-label, .dh, .sel-bar, .fl-sel, .node, .em-poster";
/** Where the wheel scrolls what is under it instead: panels, menus, pop-ups, the Studio's own parts. */
const PANELS = "aside, .fl-panel, .inspector, .sidebar, .pop, [role=menu], [role=dialog], [role=listbox], .menu, .cz, .cp-float, .st-tl, .st-lib, .studio .st-side";
/** Round 11 (speed): while the board pans or zooms, the world is its own layer and its cards take no hover, so a move
 *  only places that layer again instead of painting every card (a page of 600 pictures zoomed out stayed smooth only
 *  this way). 160 ms after the last move the layer goes, and the cards are drawn sharp at the new zoom. */
let movingT = 0;
function boardMoving(el: HTMLElement) {
  el.classList.add("world-moving");
  clearTimeout(movingT);
  movingT = window.setTimeout(() => el.classList.remove("world-moving"), 160);
}
export function App() {
  // panels slide out the way they slid in (src/panelExit.ts)
  useEffect(() => panelsSlideOut(), []);
  const [boards, setBoards] = useState<BoardInfo[]>([]);
  const [listed, setListed] = useState(false);
  // A link can open a place: ?board=&page=&studio=&nodes=a,b (Claude opens the same Shutta in its own window this way)
  const [focus, setFocus] = useState<Focus | null>(() => {
    const q = new URLSearchParams(location.search);
    const b = q.get("board");
    if (!b) return null;
    return { board: b, page: q.get("page") ?? undefined, studio: q.get("studio") ?? undefined, nodes: q.get("nodes")?.split(",").filter(Boolean), at: Date.now() };
  });
  const [board, setBoard] = useState(() => focus?.board || localStorage.getItem("board") || "my-brand");
  // Who I am (my name and colour for the others), and whether this window is a guest on someone else's Mac.
  const [me, setMe] = useState<Me | null>(() => getMe());
  const [guest, setGuest] = useState<boolean | null>(null);
  // drop the models ElevenLabs no longer takes from every picker (src/make.ts loadAccepted), then draw again
  const [, setModelsKnown] = useState(false);
  useEffect(() => {
    if (guest === false) void loadAccepted().then(() => setModelsKnown(true));
  }, [guest]);
  useEffect(() => {
    void fetch("/api/whoami")
      .then((r) => r.json())
      .then((w: { guest: boolean; board?: string; me?: Me | null }) => {
        // another page on this Mac (the browser pane beside a Claude chat): the same person as in the app
        if (!w.guest && w.me?.name && !getMe()) {
          localStorage.setItem("me", JSON.stringify(w.me));
          setMe(w.me);
        }
        setGuest(w.guest);
        if (w.guest && w.board) setBoard(w.board);
      })
      .catch(() => setGuest(false));
  }, []);
  const join = async (link: string) => {
    const r = await fetch("/api/join", { method: "POST", body: JSON.stringify({ url: link }) });
    return r.ok ? null : (((await r.json()) as { error?: string }).error ?? "Could not open the link");
  };
  const refresh = useCallback(
    () =>
      fetch("/api/boards")
        .then((r) => r.json())
        .then((list: BoardInfo[]) => {
          setBoards(list);
          setListed(true);
        }),
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const open = (b: string) => {
    localStorage.setItem("board", b);
    setBoard(b);
  };
  // Follow Claude: what Claude works on opens here, in whichever project it is
  useEffect(
    () =>
      onFocus((f) => {
        if (guest !== false || !following()) return;
        if (f.board !== board) open(f.board);
        setFocus(f);
      }),
    [board, guest],
  );
  // The remembered project is gone (merged or removed): open the first one instead of an error.
  useEffect(() => {
    if (guest === null) return;
    if (boards.length && !boards.some((b) => b.id === board)) open(boards[0].id);
  }, [boards, board, guest]);
  // The very first start: no projects yet. Make one, so the board opens on a real (empty) project, not an error.
  const madeFirst = useRef(false);
  useEffect(() => {
    if (guest !== false || !listed || boards.length || madeFirst.current) return;
    madeFirst.current = true;
    const name = "My first project";
    void fetch(fileApi(slug(name)), { method: "PUT", body: JSON.stringify(projectTemplate(name, "story")) }).then(async (r) => {
      if (!r.ok) return;
      await refresh();
      open(slug(name));
    });
  }, [guest, listed, boards, refresh]);
  /** A new project is a new board file, made from the template. */
  const newProject = async (structure: Structure) => {
    const taken = new Set(boards.map((b) => b.id));
    let name = "New project";
    for (let i = 2; taken.has(slug(name)); i++) name = `New project ${i}`;
    // 402: the free plan's one project (the plan's pop opens by itself, see src/main.tsx)
    if (!(await fetch(fileApi(slug(name)), { method: "PUT", body: JSON.stringify(projectTemplate(name, structure)) })).ok) return;
    await refresh();
    open(slug(name));
  };
  /** Deleting a project moves its file to the trash folder in the data folder; the app opens another one. */
  const deleteProject = async () => {
    const name = boards.find((b) => b.id === board)?.name ?? board;
    if (boards.length < 2) return window.alert("This is the only project. Make another one before deleting it.");
    if (!window.confirm(`Delete the project "${name}"?\n\nIt moves to the trash folder inside the Shutta folder in Documents, so it can be brought back. Its pictures and clips stay where they are.`)) return;
    const r = await fetch(`/api/board?id=${encodeURIComponent(board)}`, { method: "DELETE" });
    if (!r.ok) return window.alert("Could not delete the project.");
    open(boards.find((b) => b.id !== board)!.id);
    await refresh();
  };
  return (
    <>
      <Tooltips />
      {guest === false ? <SetupCheck /> : null}
      {guest === null || (guest === false && !boards.some((b) => b.id === board)) ? null : (
        <Canvas key={board} board={board} boards={boards} me={me} guest={guest} focus={focus?.board === board ? focus : null} onJoin={join} onBoard={open} onNewProject={(structure) => void newProject(structure)} onDeleteProject={() => void deleteProject()} onBoardsChanged={refresh} />
      )}
      {guest !== null && !me ? (
        <Welcome
          guest={guest}
          boardName={boards.find((b) => b.id === board)?.name ?? "this project"}
          onDone={setMe}
          onNew={() => void newProject("story")}
          onJoin={join}
        />
      ) : null}
    </>
  );
}

/** The named sounds (music parts and effects) heard within a shot, for its facts. */
function soundsIn(heard: { layers?: Audio["layers"] }, start: number, seconds: number) {
  const all = [...(heard.layers?.effects ?? []), ...(heard.layers?.music ?? [])];
  const names = all.filter((e) => e.t < start + seconds && e.t + e.d > start).map((e) => e.label);
  return [...new Set(names)].join(", ");
}

/** What the board measured in a film's sound (see soundOf in electron/server.mjs). */
type Heard = { duration: number; env: number[]; quiet: [number, number][]; words: { t: number; d: number; text: string }[]; cuts: number[]; perShot: { level: number; words: string }[]; layers?: Audio["layers"]; study?: (SoundStudy & { shots: ShotStudy[] }) | null };

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "project";

function Canvas({
  board,
  boards,
  onBoard,
  onNewProject,
  onDeleteProject,
  onBoardsChanged,
  me,
  guest,
  focus,
  onJoin,
}: {
  me: Me | null;
  /** Follow Claude: where Claude is working now (this board only); the canvas goes there. */
  focus: Focus | null;
  /** This window is a guest on someone else's Mac (opened from an invite link): one project, no project actions. */
  guest: boolean;
  onJoin: (link: string) => Promise<string | null>;
  board: string;
  boards: BoardInfo[];
  onBoard: (b: string) => void;
  onNewProject: (structure: Structure) => void;
  onDeleteProject: () => void;
  onBoardsChanged: () => Promise<void> | void;
}) {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [pages, setPages] = useState<Page[]>([{ id: "main", name: "Board" }]);
  const [boardName, setBoardName] = useState(board);
  const [loaded, setLoaded] = useState(false);
  const [filmLength, setFilmLength] = useState<number | undefined>();
  // A picture or clip that just finished being made is a good moment for the quiet "support Shutta" card (src/Support.tsx).
  const madeSeen = useRef<{ board: string; keys: Set<string> } | null>(null);
  useEffect(() => {
    if (!loaded) return;
    const keys = new Set<string>();
    for (const n of nodes) if (n.made) n.versions?.forEach((v, i) => v.src && !v.status && keys.add(`${n.id}:${i}:${v.src}`));
    const before = madeSeen.current;
    madeSeen.current = { board, keys };
    if (!before || before.board !== board) return;
    for (const k of keys) if (!before.keys.has(k)) success("made");
  }, [nodes, loaded, board]);
  /** This project's beats, in order. */
  const [beats, setBeats] = useState<string[]>(DEFAULT_BEATS);
  /** Recently deleted pages (kept 30 days), for the project menu. */
  const [trash, setTrash] = useState<TrashedPage[]>([]);
  const [beatsOpen, setBeatsOpen] = useState(false);
  const [strip, setStrip] = useState(() => localStorage.getItem("strip") === "on");
  const [busyNote, setBusyNote] = useState("");
  /** How hard Claude thinks (high by default), remembered on this Mac. */
  const [claudeEffort, setClaudeEffort] = useState(() => {
    try {
      return localStorage.getItem("claudeEffort") || "high";
    } catch {
      return "high";
    }
  });
  /** The Claude model for the chat (Opus by default), remembered on this Mac. */
  const [claudeModel, setClaudeModel] = useState(() => {
    try {
      return localStorage.getItem("claudeModel") || "claude-opus-5-5";
    } catch {
      return "claude-opus-5-5";
    }
  });
  /** Films being brought in: a placeholder section where each will land, until it is there. */
  const [incoming, setIncoming] = useState<Incoming[]>([]);
  /** Where a picture asked of Claude will land, shown while Claude thinks (one picture or shot selected). */
  /** Cosmos shots dropped on the board, shown at once from their thumbnails until their cards are here. */
  const [cosmosGhosts, setCosmosGhosts] = useState<{ key: string; page: string; x: number; y: number; w: number; h: number; thumb: string; gone?: boolean }[]>([]);
  /** Where Claude's picture from one selected shot will land, shown while it thinks (wired to the shot already). make() puts the picture exactly here. */
  const [thinking, setThinking] = useState<{ page: string; x: number; y: number; w: number; h: number; from?: string; section?: string; grown?: Box } | null>(null);
  const thinkingRef = useRef(thinking);
  thinkingRef.current = thinking;
  const incomingRef = useRef<Incoming[]>([]);
  incomingRef.current = incoming;
  /* Making: setup, the conversation with Claude, the bar's target and options, the viewer. */
  const [setup, setSetup] = useState<Setup | null>(null);
  // The right panel shows the details of what is selected, or the conversation with Claude (what you send moves there).
  const [chatOpen, setChatOpen] = useState(false);
  const [pastChats, setPastChats] = useState<PastChat[]>([]);
  const [rightTab, setRightTab] = useState<"details" | "claude">("details");
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [liveReply, setLiveReply] = useState<{ text: string; tools: { name: string; detail: string }[] } | null>(null);
  const [writing, setWriting] = useState(false);
  const writingNow = useRef(false);
  writingNow.current = writing;
  const [receipt, setReceipt] = useState("");
  const [autoRun, setAutoRun] = useState(() => localStorage.getItem("autorun") !== "off");
  // Claude always gets the project's look notes; there is nothing to switch.
  const look = true;
  /** What the next card starts with, when no card is attached: a model (or Claude picks), settings, takes. */
  const [nextCard, setNextCard] = useState<Draft>(() => {
    try {
      return JSON.parse(localStorage.getItem("draft") ?? "{}") as Draft;
    } catch {
      return {};
    }
  });
  const [composerFocus, setComposerFocus] = useState(0);
  const [viewer, setViewer] = useState<{ items: Node[]; start: number; compare?: [Node, Node] } | null>(null);
  // Studio: a video broken down into a timeline (src/studio). Large overlay or a window over the board.
  const [studio, setStudio] = useState<StudioVideo | null>(null);
  const openStudio = useRef<(n: Node) => boolean>(() => false);
  const filmTicket = useRef(0);
  const [studioMode, setStudioMode] = useState<"full" | "pop">(() => (localStorage.getItem("studio-mode") === "pop" ? "pop" : "full"));
  /** The Studio has stepped aside (Board tab, or a piece taken up to the board). */
  const [studioAway, setStudioAway] = useState(false);
  // Claude beside the Studio: the board's chat, docked to the Studio's right edge
  const [studioChat, setStudioChat] = useState(() => localStorage.getItem("studio-chat") === "on");
  const studioCut = useRef<{ id: string; film: string; path: string } | null>(null);
  /** The column beside the Studio: the conversation, or the open cut's annotations (the Studio draws those). */
  const [studioPane, setStudioPane] = useState<"chat" | "notes">("chat");
  /** Media full screen over the Studio: the open film's clips, one by one, keep or skip (src/review/). */
  const [review, setReview] = useState<MediaScope | null>(null);
  /** Edit mode (src/EditMode.tsx): the Studio as a mode of the board, its film's section the viewer. */
  const [edit, setEdit] = useState<EditState | null>(null);
  const editRef = useRef(edit);
  editRef.current = edit;
  /** The edited film's frame shape (the Studio says; until then a guess from its cards). */
  const [editAr, setEditAr] = useState(16 / 9);
  const editFit = useRef<() => void>(() => {});
  /** What edit mode asks of the Studio (Space held, a card over the timeline): filled by the Studio. */
  const editApi = useRef<EmbedApi | null>(null);
  /**
   * A film's Studio mounted ahead, out of sight, while its section is hovered: entering it then starts at once (the
   * Studio, its engine and WebGL take a good part of a second to set up, which used to stall the first frames).
   */
  const [warm, setWarm] = useState<{ host: string; v: StudioVideo } | null>(null);
  // The Studio full size or Review covers the board: it loads nothing meanwhile (in edit mode the board is the Studio's).
  const covered = (!!studio && !edit && studioMode === "full" && !studioAway) || (!!review && !!studio);
  useEffect(() => pauseLoading(covered), [covered]);
  // the Studio as a window over the board: the board's pictures still come, one at a time, behind the Studio's media
  useEffect(() => (studio && !covered ? holdLoading() : undefined), [!!studio, covered]); // eslint-disable-line
  // under a full-size Studio the board neither plays nor draws: all of the Mac goes to the timeline
  useEffect(() => {
    if (!studio || (studioMode !== "full" && !edit) || studioAway) return;
    const playing = [...document.querySelectorAll<HTMLVideoElement>(".world video")].filter((v) => !v.paused);
    for (const v of playing) v.pause();
    return () => {
      for (const v of playing) if (v.isConnected) void v.play().catch(() => {});
    };
  }, [!!studio, studioMode, studioAway, !!edit]); // eslint-disable-line
  const [keyOpen, setKeyOpen] = useState(false);
  const [dockH, setDockH] = useState(0);
  const [dockW, setDockW] = useState(0);
  const asking = useRef<AbortController | null>(null);
  const spaceMoved = useRef(false);
  const openViewer = useRef(() => {});
  const playPause = useRef(() => {});
  const pickTake = useRef((_id: string) => {});
  const fillFacts = useRef(async (_id: string, _fresh?: boolean) => {});
  const queueFactsRef = useRef(async (_ids: string[]) => {});
  /** Film sections the board just changed: their cuts follow (set below, once the board's helpers exist). */
  const cutsFollowRef = useRef((_ids: string[], _out: Node[]) => {});
  const followCutsRef = useRef((_before: Node[]) => {});
  const followCuts = (before: Node[]) => setTimeout(() => followCutsRef.current(before), 30);
  /** Shot cards no longer in their film's cut: they wait at the end of the section, dimmed. */
  const [outOfCut, setOutOfCut] = useState<Set<string>>(new Set());
  const breakDownRef = useRef(async (_link: string, _at?: { x: number; y: number }, _page?: string) => {});
  const toggleChat = useRef(() => {});
  /** Open Claude in the right panel and put the cursor in its box. */
  const openChat = useRef(() => {});
  const askRef = useRef(async (_text: string, _about?: Node, _evenLocked?: boolean) => {});
  /** Named assets on the other boards (brand assets), so @name works across projects. */
  const [elsewhere, setElsewhere] = useState<(Node & { where?: string })[]>([]);
  const [page, setPage] = useState(() => localStorage.getItem(`page:${board}`) || "");
  const [wires, setWires] = useState<Wire[]>([]);
  const [view, setView] = useState<View>(() => {
    try {
      return JSON.parse(localStorage.getItem(`view:${board}:${localStorage.getItem(`page:${board}`) || ""}`) ?? "") as View;
    } catch {
      return { x: 80, y: 80, k: 0.3 };
    }
  });
  const hadView = useRef(!!localStorage.getItem(`view:${board}:${localStorage.getItem(`page:${board}`) || ""}`));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("move");
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [guides, setGuides] = useState<Guides>({});
  const [draft, setDraft] = useState<{ from: string; x: number; y: number; to?: string; role?: string; tab?: string; no?: string; lift?: string } | null>(null);
  const [help, setHelp] = useState(false);
  const [ui, setUi] = useState(true);
  // The right panel shows the details of the one selected thing. × hides it for that thing only.
  const [panel, setPanel] = useState(false);
  // The panel opened by its own button (top right): stays open with nothing selected.
  const [pinned, setPinned] = useState(false);
  const [nav, setNav] = useState(() => localStorage.getItem("nav") !== "off");
  /** The left rail's open tab (Layers, Cosmos, Pinterest; null: the rail alone), and what Find similar searches by. */
  const [leftTab, setLeftTab] = useState<LeftTab | null>(() => {
    const t = localStorage.getItem("leftTab");
    return t === "none" ? null : t === "explore" || t === "cosmos" || t === "pinterest" ? "explore" : "layers";
  });
  // round 5 (B18): Explore follows the selection (a picture or clip selected searches for ones like it), on by default
  const [exploreFollow, setExploreFollow] = useState(() => localStorage.getItem("exploreFollow") !== "off");
  useEffect(() => localStorage.setItem("exploreFollow", exploreFollow ? "on" : "off"), [exploreFollow]);
  useEffect(() => localStorage.setItem("leftTab", leftTab ?? "none"), [leftTab]);
  const [similar, setSimilar] = useState<Similar | null>(null);
  /** The section the left panel's Cosmos or Pinterest picks go into (one per Find similar). */
  const railInto = useRef("");
  /** The panels' widths, dragged at their inner edge and remembered. */
  const [navW, setNavW] = useState(() => Number(localStorage.getItem("navW")) || 240);
  /** What the drawer handles open again (src/DrawerHandle.tsx): the left card's last tab, the right panel's last use. */
  const lastLeftTab = useRef<LeftTab | null>(null);
  const lastRight = useRef<"claude" | "details">("claude");
  // one width for the right panel, Details or Claude alike, so switching tabs never moves the board
  const [panelW, setPanelW] = useState(() => Math.max(260, Number(localStorage.getItem("panelW")) || 300));
  useEffect(() => {
    localStorage.setItem("navW", String(navW));
    localStorage.setItem("panelW", String(panelW));
  }, [navW, panelW]);
  const navRef = useRef(nav);
  navRef.current = nav;
  const panelRef = useRef(panel);
  panelRef.current = panel;
  const widths = useRef({ navW, panelW });
  widths.current = { navW, panelW };
  const [search, setSearch] = useState<{ open: boolean; q: string; at: number; all?: boolean }>({ open: false, q: "", at: -1 });
  /** The left panel's find field (a magnifier by Pages, or ⌘F) and what it searches: kinds, match case, whole words. */
  const [finding, setFinding] = useState(false);
  const [findOpts, setFindOpts] = useState<FindOpts>({ kind: "all", matchCase: false, whole: false });
  /** Every board, read once when "All projects" search is first used. */
  const [everywhere, setEverywhere] = useState<{ board: BoardInfo; file: BoardFile }[] | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; above?: number } | null>(null);
  const [zoomMenu, setZoomMenu] = useState(false);
  /** The board's other right panels (Flows): its assets, or every annotation. Claude and Details are the others. */
  /** The board's right panel: its Chat / Annotations tabs (like the Studio's column). */
  const [boardPane, setBoardPane] = useState<"chat" | "notes">("chat");
  // a card's annotation badge opens the Annotations tab (round 9)
  useEffect(() => {
    const go = () => (setBoardPane("notes"), setRightTab("claude"), setChatOpen(true));
    window.addEventListener("shutta:annotations", go);
    return () => window.removeEventListener("shutta:annotations", go);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** The Add node menu: where it opened, where the new node goes, and the card a dropped wire came from. */
  const [addMenu, setAddMenu] = useState<{ at: { x: number; y: number } | DOMRect; world: { x: number; y: number }; from?: string } | null>(null);
  /** A card whose label is being renamed (Save as asset). */
  const [naming, setNaming] = useState<string | null>(null);
  /** The menus of the top right zoom button and the bottom right settings button. */
  const [zoomAt, setZoomAt] = useState<DOMRect | null>(null);
  const [settingsAt, setSettingsAt] = useState<DOMRect | null>(null);
  const [storage, setStorage] = useState(false);
  // the Mac menu's Storage and Add-ons… (⌘,) opens it too (electron/main.mjs)
  useEffect(() => {
    if (guest !== false) return;
    const open = () => setStorage(true);
    window.addEventListener("shutta:storage", open);
    return () => window.removeEventListener("shutta:storage", open);
  }, [guest]);
  /** A nudge to put the cursor in the chat bar (/). */
  const [barFocus, setBarFocus] = useState(0);
  /** Annotate (C) with nothing selected: the next card you click gets an annotation. */
  const [annotating, setAnnotating] = useState(false);
  /** Draw (src/draw): C or the tool pill's pen; Esc or the pen again leaves it. Annotate became Draw (round 5). */
  const [drawing, setDrawing] = useState(false);
  const drawingRef = useRef(false);
  drawingRef.current = drawing;
  /** Where files picked from the Add node menu land. */
  const addAt = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  // The window's size, for drawing only the cards near the screen.
  const [screen, setScreen] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setScreen({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const closeZoom = useCallback(() => setZoomMenu(false), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  useDismiss(zoomMenu, ".map-zoom", closeZoom);
  useDismiss(!!menu, ".menu", closeMenu);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [focusComment, setFocusComment] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  /** ⌘F and the top bar's find button: search in the left panel's own field (the panel opens if it was hidden). */
  const startFind = useRef(() => {});
  /** Keys the Flows frame answers (set each render, below): N or Tab adds a node, C annotates, / asks, ⌘J details. */
  const flowKeys = useRef({ add: () => {}, annotate: () => {}, ask: () => {}, details: () => {} });
  const busy = useRef(false);
  // round 6 (N5): startConnect as of the last render, for the wire-lift listener
  const startConnectRef = useRef<(e: { clientX: number; clientY: number }, node: Node, lift?: Wire) => void>(() => {});
  /** The last pointer position on the canvas (screen), for paste; and where the last pastes went. */
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const pastes = useRef({ x: NaN, y: NaN, n: 0 });
  const space = useRef(false);
  const undo = useRef<Step[]>([]);
  const redo = useRef<Step[]>([]);
  const pending = useRef(0);
  const nudge = useRef({ dx: 0, dy: 0, ids: new Set<string>(), timer: 0 });
  const loads = useRef(0);
  const [error, setError] = useState("");
  const queue = useRef<Promise<void>>(Promise.resolve());
  // What we last wrote: the live reload that our own save triggers must not count as an outside change.
  const written = useRef("");
  const current = pages.find((p) => p.id === page) ?? pages[0];
  const pageId = current.id;
  const locked = !!current.locked;
  // a film's sound is data for Claude and the shot facts, and a timeline in the Studio: the board shows pictures only
  const shown = useMemo(() => nodes.filter((n) => (n.page ?? pages[0].id) === pageId && !hiddenOnBoard(n, nodes)), [nodes, pages, pageId]);
  // Pictures load in the order of where you look (src/load.ts): a moved view orders them again.
  useEffect(() => viewMoved(), [view, pageId]);
  /** The film a node stands for in the Studio: a video, or a breakdown shot (its section's whole film). */
  const studioVideoOf = (n: Node | undefined): StudioVideo | null => {
    if (!n) return null;
    const isFilm = (p?: string) => !!p && !p.startsWith("/") && /\.(mp4|mov|m4v|webm)$/i.test(p);
    const label = (x: Node) => x.name || (x.in ? nodes.find((k) => k.id === x.in)?.title : "") || x.caption?.split("\n")[0]?.slice(0, 48) || x.src!.split("/").pop()!.replace(/\.[^.]+$/, "");
    if (n.type === "video" && isFilm(n.src)) return { id: n.id, film: n.src!, name: label(n) };
    // a film's section: its timeline
    if (n.type === "section") {
      const cut = cutOfSection(n, nodes);
      if (cut?.whole) return isFilm(cut.film) ? { id: cut.id, film: cut.film, name: n.title || label(cut.whole) } : null;
      // a section of pictures and clips: a film of its own
      return cut ? { id: cut.id, film: cut.film, name: n.title || "Film" } : null;
    }
    if ((n.type === "image" && n.shot && n.in) || (n.type === "sound" && n.in)) {
      const whole = nodes.find((k) => k.in === n.in && k.type === "video" && k.whole && isFilm(k.src));
      const at = Number(n.shot?.at ?? (n.shot?.film || n.shot?.still ? NaN : n.shot?.start));
      if (whole) return { id: whole.id, film: whole.src!, name: label(whole), ...(n.type === "image" && Number.isFinite(at) ? { at } : {}) };
    }
    return null;
  };
  /** The one plain film a section holds, when it holds exactly one (not a breakdown: those have their own whole film). */
  const oneFilmIn = (sec: Node) => {
    const vids = nodes.filter((k) => k.in === sec.id && k.type === "video" && !k.whole && k.src && !k.src.startsWith("/"));
    return vids.length === 1 ? vids[0] : undefined;
  };
  /** A picture or a clip card (a film's whole-film player is not one). */
  const isCard = (n: Node) => (n.type === "image" || (n.type === "video" && !n.whole)) && !!n.src && !n.src.startsWith("/");
  /** The cards a section's cut is made of: a film's shot cards, or every picture and clip of a section that is a film of its own. */
  const cardsOf = (sec: Node, all: Node[]) => {
    const cut = cutOfSection(sec, all);
    return cut?.whole ? framesInOrder(sec, all).filter((n) => n.type === "image" && n.shot) : cut ? framesInOrder(sec, all).filter(isCard).map(asShot) : [];
  };
  /** Is this card part of the cut of the section it sits in? */
  const cardOfCut = (n: Node, all: Node[]) => {
    const sec = n.in ? all.find((s) => s.id === n.in) : undefined;
    const cut = sec && cutOfSection(sec, all);
    return !!cut && (cut.whole ? n.type === "image" && !!n.shot : isCard(n));
  };
  /** A section's cards as the shots of its own cut, in reading order: a part of a film, a whole clip (or its good parts), a still. */
  const sectionShots = (sec: Node) => {
    const all = live.current.every;
    const out: NonNullable<StudioVideo["make"]>["shots"] = [];
    for (const n of framesInOrder(sec, all).filter((k) => k.src && !k.src.startsWith("/")).map(asShot)) {
      const name = n.caption?.split(" ·")[0]?.split("\n")[0] || n.name || (n.type === "video" ? "Clip" : n.shot?.still ? "Still" : "Shot");
      const film = filmOfCard(n);
      if (!film) continue;
      if (n.shot?.still) out.push({ kind: "frame", film: n.src!, in: 0, dur: Number(n.shot.seconds) || 2, name, thumb: n.src });
      else if (n.type === "video") {
        const dur = Number(n.duration) || 3;
        for (const k of n.keep?.length ? n.keep : [{ in: 0, out: dur }]) out.push({ film, in: k.in, dur: Math.max(0.05, k.out - k.in), name, thumb: small(n.src!, 320, k.in + 0.1) });
      } else if (Number(n.shot?.seconds) > 0) out.push({ film, in: Number(n.shot!.start) || 0, dur: Number(n.shot!.seconds), name, thumb: n.src });
    }
    return out;
  };
  /** A board card as a Studio piece (edit mode: a card dragged into the timeline). Null: it is not a clip or shot. */
  /** A board card as a piece for the cut (edit mode, M7): pictures and clips, made sound, and notes or text as text cards. */
  const pieceForCut = (n: Node): Piece | null => {
    if ((n.type === "note" || n.type === "text") && n.text?.trim()) {
      const said = n.type === "note" ? n.text.split("\n").filter((l) => l.trim()).join("\n").replace(/^#\s*/, "") : n.text;
      return { kind: "frame", film: "", src: "", in: 0, dur: 2, name: said.split("\n")[0].slice(0, 40), said };
    }
    if (n.type === "audio" && n.src && !n.src.startsWith("/")) return { kind: "stem", film: n.src, src: n.src, in: 0, dur: Number(n.duration) || Number(n.say?.seconds) || 3, name: n.say?.text?.slice(0, 40) || n.name || "Sound" };
    return pieceOfCard(n);
  };
  /** How long a clip card's file is when the node does not say: its player on the board, else ffprobe (asked ahead). */
  const fileDur = (n: Node) => {
    const v = document.querySelector<HTMLVideoElement>(`.world [data-id="${CSS.escape(n.id)}"] video`);
    if (v && Number.isFinite(v.duration) && v.duration > 0) return v.duration;
    if (!n.src) return 0;
    const d = probedDur.get(n.src);
    if (d == null) void probeFilm(n.src).then((p) => p?.duration && probedDur.set(n.src!, p.duration));
    return d ?? 0;
  };
  const pieceOfCard = (n0: Node): Piece | null => {
    if (!n0.src || n0.src.startsWith("/") || (n0.type !== "image" && n0.type !== "video")) return null;
    const n = asShot(n0);
    const film = filmOfCard(n);
    const name = n.caption?.split(" ·")[0]?.split("\n")[0] || n.name || (n.type === "video" ? "Clip" : "Shot");
    if (!film) return null;
    if (n.shot?.still || (n.type === "image" && !(Number(n.shot?.seconds) > 0))) return { kind: "frame", film: n.src!, src: n.src!, in: 0, dur: Number(n.shot?.seconds) || 2, name, thumb: n.src };
    // C4 (round 8): a clip card without `duration` (one dragged out of the Studio before round 8) is as long as its
    // file, never a guessed 3 s (the rest played as a frozen frame)
    if (n.type === "video") return { kind: "clip", film, src: film, in: n.keep?.[0]?.in ?? 0, dur: n.keep?.[0] ? n.keep[0].out - n.keep[0].in : Number(n0.duration) || fileDur(n0) || 3, name, thumb: small(n.src!, 320, 0.1) };
    return { kind: "shot", film, src: film, in: Number(n.shot!.start) || 0, dur: Number(n.shot!.seconds), name, thumb: n.src };
  };
  /** The shots among these cards (from broken-down films), in reading order on the board: row by row, left to right. */
  const filmShots = (list: Node[]) => {
    const all = live.current.every;
    const out: { n: Node; film: string; in: number; dur: number }[] = [];
    for (const n of list) {
      if (n.type !== "image" || !n.shot || !n.in) continue;
      const whole = all.find((k) => k.in === n.in && k.type === "video" && k.whole && k.src);
      const at = Number(n.shot.start),
        dur = Number(n.shot.seconds);
      if (whole && Number.isFinite(at) && dur > 0) out.push({ n, film: whole.src!, in: at, dur });
    }
    const pos = (n: Node) => {
      // world position, sections included (a card inside a section is placed relative to the board, as stored)
      return { x: n.x, y: n.y };
    };
    return out.sort((a, b) => {
      const pa = pos(a.n),
        pb = pos(b.n);
      return Math.abs(pa.y - pb.y) > Math.min(a.n.h, b.n.h) / 2 ? pa.y - pb.y : pa.x - pb.x;
    });
  };
  /** A new film in the Studio from the shots you picked on the board: a timeline to tell the story with. */
  /** The Studio's full-screen Media (Review): the media of the film open in the Studio (src/review/scope.ts). */
  const reviewMedia = useMemo(() => (review ? mediaOf(review, nodes, pages) : null), [review, nodes, pages]);
  /** A new film in the Studio from reviewed clips (their good parts when marked), in review order. */
  const startFilmFrom = (parts: ReviewPart[]) => {
    const v = parts.length ? studioVideoOf(parts[0].n) : null;
    if (!v) return;
    setReview(null);
    setStudio({ ...v, at: undefined, make: { name: "From review", shots: parts.map((p) => ({ film: p.n.src!, in: p.in, dur: p.dur, name: p.n.caption?.split("\n")[0] || "Clip", thumb: small(p.n.src!, 320, p.in + 0.1) })) } });
  };
  const startFilm = (list: Node[]) => {
    const shots = filmShots(list);
    const v = shots.length ? studioVideoOf(shots[0].n) : null;
    if (!v) return;
    setStudio({ ...v, at: undefined, make: { name: "New film", shots: shots.map((s) => ({ film: s.film, in: s.in, dur: s.dur, name: s.n.caption?.split(" · ")[0] || "Shot", thumb: s.n.src })) } });
  };
  /**
   * Open a film in the Studio as ONE tab: decide first which edit it is, then open it once.
   * A film with no edit of its own but cuts of it (Claude's "<id>~v2") opens its newest cut, not the bare clip;
   * opening the bare clip first and the cut a moment later used to leave two tabs.
   */
  /** Which edit a film opens as (its own, its newest cut, or a section's cut made the first time). */
  const resolveFilm = async (v: StudioVideo): Promise<StudioVideo> => {
    if (v.make || v.id.includes("~")) return v;
    try {
      const { edits } = (await (await fetch(`/api/studio/edits?board=${encodeURIComponent(board)}`)).json()) as { edits: { id: string; name?: string; clips?: number; changed?: { at: number } }[] };
      if (edits.some((e) => e.id === v.id)) return v;
      // a section's own cut, opened the first time: made from its cards in reading order, under its own id
      const sec = v.id.startsWith("cut-") ? live.current.every.find((n) => n.id === v.id.slice(4)) : undefined;
      if (sec) return { ...v, make: { id: v.id, name: v.name, shots: sectionShots(sec) } };
      // S2: the latest other cut of the film, but never an empty one (a "New cut" left blank opened as an empty
      // timeline after the cards had flown into it): with none in hand the film's own cut opens
      const cut = edits.filter((e) => e.id.startsWith(`${v.id}~`) && (e.clips ?? 1) > 0).sort((a, b) => (b.changed?.at ?? 0) - (a.changed?.at ?? 0))[0];
      return cut ? { ...v, id: cut.id, name: cut.name ?? v.name } : v;
    } catch {
      return v;
    }
  };
  const openFilm = (v: StudioVideo) => {
    if (v.make || v.id.includes("~")) return void setStudio(v);
    const ticket = ++filmTicket.current;
    void resolveFilm(v).then((r) => ticket === filmTicket.current && setStudio(r));
  };
  openStudio.current = (n) => {
    const host = editHostOf(n);
    const v = studioVideoOf(n) ?? (host ? studioVideoOf(host) : null);
    if (!v) return false;
    if (!enterEdit(n, v)) openFilm(v);
    return true;
  };
  /**
   * The board thing a node edits in: its film's section (a section that is a cut, or the one a card of a cut sits in),
   * else a lone clip, which is its own viewer. Only on the page you are on.
   */
  const editHostOf = (n: Node): Node | undefined => {
    const all = live.current.every;
    const onPage = (x?: Node) => (x && (x.page ?? pages[0].id) === live.current.page ? x : undefined);
    if (n.type === "section") return cutOfSection(n, all) ? onPage(n) : undefined;
    const sec = n.in ? all.find((s) => s.id === n.in) : undefined;
    // any picture, clip or sound inside a film's section opens that film (notes and text there still edit in place)
    if (sec && cutOfSection(sec, all) && (cardOfCut(n, all) || n.whole || ["image", "video", "audio", "sound"].includes(n.type))) return onPage(sec);
    if (n.type === "video" && !n.whole && n.src && !n.src.startsWith("/")) return onPage(n);
    return undefined;
  };
  /** A clip card that is no part of a section's film (it would be its own timeline): a double-click opens its Details. */
  const loneClip = (n: Node) => n.type === "video" && !n.whole && editHostOf(n)?.id === n.id;
  /** Into edit mode on this node's film (or, already there, fit it again; another film: switch). False: not here. */
  const enterEdit = (n: Node, v0 = studioVideoOf(n)): boolean => {
    const host = editHostOf(n);
    // a card of a film's section edits that section's cut (not the card's own film); a Claude cut asked for by id stays
    const v = host && host.id !== n.id && !v0?.id.includes("~") ? (studioVideoOf(host) ?? v0) : v0;
    if (!host || !v || guest) return false;
    const cur = editRef.current;
    if (cur && cur.host === host.id && cur.phase !== "exit") {
      editFit.current();
      return true;
    }
    // a guess at the frame's shape until the Studio says: the cards' own (a lone clip: its own)
    const first = host.type === "section" ? cardsOf(host, live.current.every)[0] : host;
    if (first && first.w > 0 && first.h > 0) setEditAr(first.w / first.h);
    setSelected(new Set());
    setEdit({ host: host.id, phase: "enter", from: cur ? cur.from : live.current.view, at: Date.now() });
    // mounted ahead while hovered: the same Studio, already set up, simply comes into sight
    const w = warmRef.current;
    if (w && w.host === host.id && !v.id.includes("~")) setStudio(w.v);
    else if (v.id.includes("~") || v.make) setStudio(v);
    else openFilm(v);
    return true;
  };
  const warmRef = useRef(warm);
  warmRef.current = warm;
  const studioRef = useRef(studio);
  studioRef.current = studio;
  // hovering a film's section for a moment (nothing open): its Studio is set up out of sight, when the Mac is idle
  useEffect(() => {
    const el = area.current;
    if (!el || guest) return;
    let t = 0,
      at = "";
    const onMove = (ev: PointerEvent) => {
      if (studioRef.current || editRef.current || busy.current || ev.buttons) return;
      const p = toWorld(ev.clientX, ev.clientY);
      const all = live.current.every;
      const sec = all
        .filter((n) => n.type === "section" && (n.page ?? pages[0].id) === live.current.page && p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h && cutOfSection(n, all))
        .sort((a, b) => a.w * a.h - b.w * b.h)[0];
      const id = sec?.id ?? "";
      if (id === at && (t || warmRef.current?.host === id)) return;
      at = id;
      clearTimeout(t);
      t = 0;
      if (!sec || warmRef.current?.host === id) return;
      t = window.setTimeout(() => {
        t = 0;
        const v = studioVideoOf(sec);
        if (!v) return;
        const go = () =>
          void resolveFilm(v).then((r) => {
            // a cut made the first time is written when it opens: that waits for a real double-click
            if (r.make || at !== id || studioRef.current || editRef.current) return;
            setWarm({ host: id, v: r });
          });
        if ("requestIdleCallback" in window) requestIdleCallback(go, { timeout: 600 });
        else go();
      }, 260);
    };
    el.addEventListener("pointermove", onMove, { passive: true });
    return () => (el.removeEventListener("pointermove", onMove), clearTimeout(t));
  }, [board, guest, loaded]); // eslint-disable-line
  // a warm Studio is laid out as in edit mode (so its timeline is where it will be), out of sight
  useEffect(() => {
    const on = !!warm && !edit && !studio;
    document.body.classList.toggle("fb-edit-warm", on);
    if (on) document.body.classList.add("fb-edit");
    else if (!edit) document.body.classList.remove("fb-edit");
    // the full Studio never wears edit mode's layout (a class left behind hides its rail, library and timeline)
    if (studio && !edit) document.body.classList.remove("fb-edit", "fb-edit-chrome", "fb-edit-pip", "fb-edit-framed", "fb-edit-shown", "fb-edit-playing", "em-focus", "em-undim", "em-leaving", "em-glide");
  }, [warm, edit, studio]);
  useEffect(() => setWarm(null), [board, pageId]);
  /** Leave edit mode; `stay`: the camera stays where it is (a double-click on empty board, E2). */
  const exitEdit = (stay = false) => {
    const cur = editRef.current;
    if (cur && cur.phase !== "exit") setEdit({ ...cur, phase: "exit", at: Date.now(), stay });
  };
  // Follow Claude: go where Claude is working. Its page, what it changed framed, its cut open in the Studio.
  const followed = useRef(0);
  const [follow, setFollow] = useState(following);
  useEffect(() => {
    if (!focus || !loaded || focus.at === followed.current) return;
    followed.current = focus.at;
    const all = live.current.every;
    const film = focus.studio ? all.find((n) => n.id === focus.studio!.split("~")[0]) : undefined;
    const shown = (focus.nodes ?? []).map((id) => all.find((n) => n.id === id)).filter((n): n is Node => !!n);
    const target = focus.page ?? shown[0]?.page ?? film?.page;
    if (target && pages.some((p) => p.id === target) && target !== live.current.page) goPage(target);
    const look = shown.length ? shown : film ? [all.find((n) => n.id === film.in) ?? film] : [];
    // a film to open: edit mode on its section frames it (the old full Studio only where there is no section)
    if (look.length && !film) setTimeout(() => frame(look), 60);
    if (film) {
      const v = studioVideoOf(film);
      const cv = v && (focus.studio!.includes("~") ? { id: focus.studio!, film: v.film, name: `${v.name} · Claude's cut` } : v);
      if (cv)
        setTimeout(() => {
          if (!enterEdit(film, cv)) {
            if (look.length) frame(look);
            setStudio(cv);
          }
        }, 120);
    }
    if (focus.label) {
      setBusyNote(`Claude: ${focus.label}`);
      setTimeout(() => setBusyNote((s) => (s === `Claude: ${focus.label}` ? "" : s)), 4000);
    }
  }, [focus, loaded]); // eslint-disable-line
  const studioVideos = useMemo(() => {
    const seen = new Set<string>();
    const out: StudioVideo[] = [];
    for (const n of nodes) {
      if (n.type !== "video") continue;
      const v = studioVideoOf(n);
      if (v && !seen.has(v.film)) {
        seen.add(v.film);
        // the shot cards' notes, so the Studio's search finds "brick wall" or "night"
        const facts: Record<number, string> = {};
        for (const s of nodes) {
          const k = s.type === "image" && s.shot && s.in === n.in ? /-shot-(\d+)$/.exec(s.id) : null;
          if (k) facts[Number(k[1])] = [s.title, ...Object.values(s.shot as Record<string, unknown>).filter((x) => typeof x === "string")].filter(Boolean).join(" · ");
        }
        const withPage = { ...v, page: n.page };
        out.push(Object.keys(facts).length ? { ...withPage, facts } : withPage);
      }
    }
    return out;
  }, [nodes]); // eslint-disable-line
  // Handlers see only the current page (`nodes`); `every` is the whole board.
  const open = { menu: !!menu, zoom: zoomMenu, help, search: search.open };
  const live = useRef({ nodes: shown, every: nodes, wires, view, selected, editing, tool, page: pageId, locked, open });
  live.current = { nodes: shown, every: nodes, wires, view, selected, editing, tool, page: pageId, locked, open };
  setMentionSource(() => live.current.every);

  /* ----- File: load, live reload, save ----- */
  const retryLoad = useRef(0);
  const loadRef = useRef(() => {});
  const commitRef = useRef<(change: (s: State) => State, record?: "new" | "undo" | "redo" | "none") => Promise<void>>(async () => {});

  const load = useCallback(() => {
    // Not while you drag, type or save: try again a moment later, so a change from someone else is never lost.
    if (busy.current || live.current.editing || pending.current) {
      clearTimeout(retryLoad.current);
      retryLoad.current = window.setTimeout(() => loadRef.current(), 500);
      return;
    }
    const ticket = ++loads.current;
    readBoard(board)
      .then((d) => {
        // Skip stale answers, our own save coming back, and anything that lands while a save is queued.
        if (ticket !== loads.current || pending.current) return;
        const wires = d.wires ?? [];
        // Pages and the name can change from outside (Claude) while nodes stay the same.
        if (d.pages?.length) setPages(d.pages);
        setBoardName(d.name || board);
        setFilmLength(d.length);
        setBeats(d.beats?.length ? d.beats : DEFAULT_BEATS);
        setTrash(unexpired(d.trash));
        setPreviews(d.previews);
        if (JSON.stringify({ n: d.nodes, w: wires }) === written.current) return;
        const old = new Map(live.current.every.map((n) => [n.id, JSON.stringify(n)]));
        const changed = d.nodes.filter((n) => old.get(n.id) !== JSON.stringify(n)).map((n) => n.id);
        if (changed.length && old.size) {
          // Changed from outside (Claude): highlight it for a moment.
          setFlash(new Set(changed));
          setTimeout(() => setFlash(new Set()), 2500);
        }
        setNodes(d.nodes);
        setWires(wires);
        // A change from outside (Claude writing the file) that leaves a wall or a film section out of order: stack it
        // now, as a save would, so a wall never shows its cards on top of each other.
        const placed = withSections(d.nodes);
        if (!guest && flowFilms(placed) !== placed) void commitRef.current((st) => ({ ...st }), "none");
      })
      .catch((err) => setError(String(err.message ?? err)));
  }, [board, guest]);
  loadRef.current = load;

  useEffect(() => {
    readBoard(board)
      .then((d) => {
        if (d.pages?.length) setPages(d.pages);
        setBoardName(d.name || board);
        setFilmLength(d.length);
        setBeats(d.beats?.length ? d.beats : DEFAULT_BEATS);
        setTrash(unexpired(d.trash));
        setPreviews(d.previews);
        setNodes(d.nodes);
        setWires(d.wires ?? []);
        setLoaded(true);
        // Deleted pages older than 30 days leave the file (not an undo step).
        if (!guest && unexpired(d.trash).length !== (d.trash?.length ?? 0)) void commit((st) => ({ ...st }), "none");
        // film sections in auto layout: a board laid out before it (with the big player) closes up once, undoable
        const placed = withSections(d.nodes);
        if (flowFilms(placed) !== placed && !guest) void commit((st) => ({ ...st }));
        const focus = localStorage.getItem(`focus:${board}`);
        if (focus) {
          localStorage.removeItem(`focus:${board}`);
          const n = d.nodes.find((x) => x.id === focus);
          if (n) {
            setSelected(new Set([n.id]));
            setTimeout(() => frame([n], true), 0);
            return;
          }
        }
        // A page opened for the first time fits itself to the screen.
        const first = d.pages?.find((p) => p.id === page) ?? d.pages?.[0];
        if (!hadView.current) {
          setTimeout(() => frame(d.nodes.filter((n) => (n.page ?? d.pages?.[0]?.id ?? "main") === (first?.id ?? "main")), true), 0);
        }
      })
      .catch((err) => setError(String(err.message ?? err)));
    // The app's server watches the data folder and says which JSON file changed on disk.
    return onFileChange((changed) => changed === `boards/${board}.json` && load());
  }, [load, board]);

  useEffect(() => {
    // in edit mode the board keeps the view it had before (the film's framing is edit mode's own)
    const t = setTimeout(() => localStorage.setItem(`view:${board}:${page}`, JSON.stringify(editRef.current?.from ?? view)), 300);
    return () => clearTimeout(t);
  }, [view, board, page]);
  useEffect(() => {
  }, [panel]);
  useEffect(() => {
    localStorage.setItem("nav", nav ? "on" : "off");
  }, [nav]);
  useEffect(() => {
    localStorage.setItem("strip", strip ? "on" : "off");
  }, [strip]);

  /** Apply a change to the latest file and save it. Saves run one at a time; a failed one does not stop the next. */
  const commit = useCallback(
    (change: (s: State) => State, record: "new" | "undo" | "redo" | "none" = "new") => {
      pending.current++;
      queue.current = queue.current
        .then(async () => {
          // Someone else may save in between (a shared board): then read again and make the change again.
          for (let attempt = 0; ; attempt++) {
            const file = await readBoard(board);
            const before: State = { nodes: file.nodes, wires: file.wires ?? [], pages: file.pages, name: file.name, length: file.length, beats: file.beats, trash: file.trash };
            const next = change(before);
            const have = new Set(next.nodes.map((n) => n.id));
            const kept = unexpired(next.trash);
            const nodesAfter = settle(before.nodes, next.nodes);
            const after: State = { ...next, nodes: nodesAfter, wires: next.wires.filter((w) => have.has(w.from) && have.has(w.to)), trash: kept.length ? kept : undefined };
            const step = diff(before, after);
            if (empty(step)) return;
            file.nodes = after.nodes;
            file.wires = after.wires;
            if (after.pages) file.pages = after.pages;
            if (after.name) file.name = after.name;
            if (after.length === undefined) delete file.length;
            else file.length = after.length;
            if (after.beats?.length) file.beats = after.beats;
            if (after.trash?.length) file.trash = after.trash;
            else delete file.trash;
            written.current = JSON.stringify({ n: file.nodes, w: file.wires });
            // Show it at once; a retry below corrects it if someone else saved meanwhile.
            setNodes(file.nodes);
            setWires(file.wires);
            const tag = versions.get(board);
            const r = await fetch(fileApi(board), { method: "PUT", body: JSON.stringify(file), headers: tag ? { "X-Board-Version": tag } : {} });
            if (r.status === 409 && attempt < 5) continue;
            if (!r.ok) throw new Error("Could not save the board");
            const saved = r.headers.get("X-Board-Version");
            if (saved) versions.set(board, saved);
            if (record === "new") {
              undo.current = [...undo.current.slice(-99), step];
              redo.current = [];
            } else if (record === "undo") redo.current.push(step);
            else if (record === "redo") undo.current.push(step);
            if (step.meta) {
              if (file.pages?.length) setPages(file.pages);
              setBoardName(file.name || board);
              setFilmLength(file.length);
              setBeats(file.beats?.length ? file.beats : DEFAULT_BEATS);
              setTrash(unexpired(file.trash));
            }
            setError("");
            return;
          }
        })
        .catch((err) => setError(String(err.message ?? err)))
        .finally(() => pending.current--);
      return queue.current;
    },
    [board],
  );
  commitRef.current = commit;
  const patchNodes = useCallback(
    (ids: Set<string>, patch: (n: Node) => Partial<Node>) =>
      commit((s) => ({ ...s, nodes: s.nodes.map((n) => (ids.has(n.id) ? { ...n, ...patch(n) } : n)) })),
    [commit],
  );

  /* ----- View ----- */

  const toWorld = (cx: number, cy: number) => {
    const r = area.current!.getBoundingClientRect();
    const v = live.current.view;
    return { x: (cx - r.left - v.x) / v.k, y: (cy - r.top - v.y) / v.k };
  };
  const centre = () => {
    const r = area.current!.getBoundingClientRect();
    return toWorld(r.left + r.width / 2, r.top + r.height / 2);
  };

  useEffect(() => {
    const el = area.current!;
    const onWheel = (e: WheelEvent) => {
      // One rule for every panel, pop-up and list: the board only pans and zooms when the pointer is on the board.
      // Anywhere else the wheel scrolls what is under it (a pinch there does nothing, so the page never zooms).
      // round 6 (N3): over a card, a field keeps the wheel only while it has the focus and really scrolls; a pinch
      // always zooms the board
      const field = e.target instanceof Element ? e.target.closest<HTMLElement>("textarea, input, [contenteditable]") : null;
      const owns = !!field && !e.ctrlKey && (field === document.activeElement || field.contains(document.activeElement)) && field.scrollHeight > field.clientHeight + 1;
      // round 9: floating chrome over the board (a node's toolbar, the pen's pill, tab rows, badges, the bottom bars and
      // top groups) never holds the wheel: only panels, menus and things that really scroll keep it
      const t = e.target instanceof Element ? e.target : null;
      const panel = !!t?.closest(PANELS);
      let scrolls = false;
      for (let n: Element | null = t; n && n !== el && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if ((/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) || (/(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1)) {
          scrolls = true;
          break;
        }
      }
      const onBoard = e.target === el || (!!t && !owns && !panel && (!!t.closest(".world") || (!!t.closest(FLOATING) && (!scrolls || e.ctrlKey))));
      if (!onBoard) {
        if (e.ctrlKey) e.preventDefault();
        return;
      }
      e.preventDefault();
      cancelAnimationFrame(gliding.current);
      boardMoving(el);
      const step = (v: View): View => {
        if (e.ctrlKey || e.metaKey) {
          const r = el.getBoundingClientRect();
          const k = clamp(v.k * Math.exp(-e.deltaY * 0.01));
          const px = e.clientX - r.left;
          const py = e.clientY - r.top;
          return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
        }
        return { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY };
      };
      // round 11 (speed): a trackpad sends more wheel events than the screen draws; they are applied together, one
      // render a frame
      wheelSteps.push(step);
      if (!wheelRaf) {
        wheelRaf = requestAnimationFrame(() => {
          wheelRaf = 0;
          const steps = wheelSteps.splice(0);
          setView((v) => steps.reduce((a, f) => f(a), v));
        });
      }
    };
    const wheelSteps: ((v: View) => View)[] = [];
    let wheelRaf = 0;
    el.addEventListener("wheel", onWheel, { passive: false });
    // chrome portalled out of the board (the pen's pill, Run N, the node toolbar when it lives on the body) pans it too
    const outside = (e: WheelEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t || el.contains(t) || !t.closest(FLOATING) || t.closest(PANELS) || document.querySelector(".canvas.covered")) return;
      onWheel(e);
    };
    window.addEventListener("wheel", outside, { passive: false });
    return () => (cancelAnimationFrame(wheelRaf), el.removeEventListener("wheel", onWheel), window.removeEventListener("wheel", outside));
  }, []);

  /** The view moves to a new place smoothly (fit, zoom to a card, the zoom buttons); a wheel or a drag stops it. */
  const gliding = useRef(0);
  const glide = useCallback((to: View) => {
    cancelAnimationFrame(gliding.current);
    const from = live.current.view;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || (Math.abs(from.k - to.k) < 1e-3 && Math.hypot(from.x - to.x, from.y - to.y) < 2)) return setView(to);
    const t0 = performance.now();
    const ms = 280;
    // zoom moves in log space, so zooming far in or out feels even
    const lk0 = Math.log(from.k);
    const lk1 = Math.log(to.k);
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      const k = Math.exp(lk0 + (lk1 - lk0) * e);
      // keep the path straight on screen: interpolate the board point at the centre, not the raw offsets
      const r = area.current?.getBoundingClientRect();
      const cw = (r?.width ?? 0) / 2;
      const ch = (r?.height ?? 0) / 2;
      const c0 = { x: (cw - from.x) / from.k, y: (ch - from.y) / from.k };
      const c1 = { x: (cw - to.x) / to.k, y: (ch - to.y) / to.k };
      const cx = c0.x + (c1.x - c0.x) * e;
      const cy = c0.y + (c1.y - c0.y) * e;
      setView(t >= 1 ? to : { k, x: cw - cx * k, y: ch - cy * k });
      if (t < 1) gliding.current = requestAnimationFrame(step);
    };
    gliding.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const stop = () => cancelAnimationFrame(gliding.current);
    el.addEventListener("pointerdown", stop, true);
    return () => el.removeEventListener("pointerdown", stop, true);
  }, []);

  const frame = useCallback((list: Box[], instant = false) => {
    if (!list.length || !area.current) return;
    const r = area.current.getBoundingClientRect();
    const b = bounds(list);
    // The canvas is already the panel between the left and right panels (and the dock at the bottom), so fit inside it.
    // Only the Cosmos pop-up floats over it.
    const pad = Math.min(96, Math.max(40, Math.min(r.width, r.height) * 0.08));
    const bottom = 72; // the tool dock
    const width = r.width - (document.querySelector(".cz:not(.inline)") ? 444 : 0);
    const height = r.height - bottom;
    const k = clamp(Math.min((width - pad * 2) / Math.max(b.w, 1), (height - pad * 2) / Math.max(b.h, 1), 1));
    const to = { k, x: (width - b.w * k) / 2 - b.x * k, y: (height - b.h * k) / 2 - b.y * k };
    if (instant) {
      cancelAnimationFrame(gliding.current);
      setView(to);
    } else glide(to);
  }, [glide]);

  const zoomTo = useCallback((k: number) => {
    const v = live.current.view;
    const r = area.current!.getBoundingClientRect();
    const nk = clamp(k);
    glide({ k: nk, x: r.width / 2 - ((r.width / 2 - v.x) * nk) / v.k, y: r.height / 2 - ((r.height / 2 - v.y) * nk) / v.k });
  }, [glide]);

  /* ----- Create ----- */

  const add = useCallback(
    (list: Omit<Node, "id">[], edit = false, extraWires: Omit<Wire, "id">[] = []) => {
      const made = list.map((n) => ({ ...n, id: uid(n.type), page: live.current.page }) as Node);
      // on the board at once, where it was put (the save reads the file first; it lands a moment later, same ids)
      setNodes((all) => [...all, ...made]);
      void commit((s) => ({
        nodes: [...s.nodes, ...made],
        wires: [...s.wires, ...extraWires.map((w) => ({ ...w, id: uid("wire") }))],
      }));
      setSelected(new Set(made.map((n) => n.id)));
      if (edit && made.length === 1) setEditing(made[0].id);
      return made;
    },
    [commit],
  );

  /** A link card; the page's own name fills in a moment later (no undo step of its own). */
  const addLink = useCallback(
    (url: string, at: { x: number; y: number }) => {
      const [n] = add([{ type: "link", x: Math.round(at.x), y: Math.round(at.y), w: 440, h: 56, url, text: "" }]);
      void fetch(`/api/link-title?url=${encodeURIComponent(url)}`)
        .then((r) => r.json())
        .then((d: { title?: string }) => {
          if (d.title) void commit((s) => ({ ...s, nodes: s.nodes.map((x) => (x.id === n.id && !x.text && x.url === url ? { ...x, text: d.title } : x)) }), "none");
        })
        .catch(() => {});
    },
    [add, commit],
  );

  /**
   * What was just dropped, shown where it landed while it is brought in (files copied into the project, a Studio piece
   * cut): its own picture at once, so nothing blinks. The card takes its place, and fades in over it.
   */
  const [ghosts, setGhosts] = useState<{ id: string; page: string; x: number; y: number; w: number; h: number; look?: string }[]>([]);
  const ghostsGone = (ids: string[], later = 260) => window.setTimeout(() => setGhosts((g) => g.filter((x) => !ids.includes(x.id))), later);

  const addFiles = useCallback(
    async (files: File[], at: { x: number; y: number }) => {
      const media = files.filter((f) => /^(image|video)\//.test(f.type));
      const docs = files.filter((f) => !/^(image|video)\//.test(f.type) && /\.(glb|pdf|txt|md|rtf|docx?|pages|csv|xlsx?|key|pptx?)$/i.test(f.name));
      if (!media.length && !docs.length) return;
      // first what is known here at once (sizes, a picture of each), so the drop shows where it landed
      const sizes = await Promise.all(media.map((f) => mediaSize(f)));
      const boxes = [
        ...media.map((f, i) => ({ f, w: 320, h: Math.round((320 * sizes[i].h) / sizes[i].w), look: sizes[i].look })),
        ...docs.map((f) => ({ f, w: 240, h: /\.pdf$/i.test(f.name) ? 360 : 64, look: undefined as string | undefined })),
      ];
      // the first one is centred on the pointer, the rest follow to its right in rows
      const x0 = at.x - boxes[0].w / 2;
      let x = x0;
      let y = at.y - boxes[0].h / 2;
      let rowH = 0;
      const placed = boxes.map((b) => {
        if (x - x0 > 1400) {
          x = x0;
          y += rowH + 64;
          rowH = 0;
        }
        const spot = { x: Math.round(x), y: Math.round(y) };
        x += b.w + 32;
        rowH = Math.max(rowH, b.h);
        return { ...b, ...spot, id: uid("drop") };
      });
      const page = live.current.page;
      setGhosts((g) => [...g, ...placed.map((p) => ({ id: p.id, page, x: p.x, y: p.y, w: p.w, h: p.h, look: p.look }))]);
      try {
        const paths = await Promise.all(placed.map((p) => upload(p.f, board)));
        const made: Omit<Node, "id">[] = placed.map((p, i) => {
          if (p.look) setInstant(paths[i], p.look);
          const isMedia = /^(image|video)\//.test(p.f.type);
          return isMedia
            ? { type: p.f.type.startsWith("video") ? "video" : "image", x: p.x, y: p.y, w: p.w, h: p.h, src: paths[i] } // no caption from the file name: text on the board is only what the user writes
            : { type: "doc", x: p.x, y: p.y, w: p.w, h: p.h, src: paths[i], title: p.f.name.replace(/\.[^.]+$/, "") };
        });
        add(made);
      } finally {
        ghostsGone(placed.map((p) => p.id));
      }
    },
    [board, add],
  );

  const wrapInSection = useCallback(() => {
    const picked = live.current.nodes.filter((n) => live.current.selected.has(n.id));
    if (!picked.length) return;
    const b = bounds(picked);
    add([{ type: "section", x: b.x - 48, y: b.y - 48, w: b.w + 96, h: b.h + 112, title: "" }], true);
  }, [add]);

  const arrange = useCallback(
    (how: AlignMode | "tidy") => {
      const { nodes: all, selected: sel } = live.current;
      const top = topLevel(sel, all);
      if (top.length < 2) return;
      const target = how === "tidy" ? tidy(top) : align(top, how);
      const moving = withChildren(new Set(top.map((n) => n.id)), live.current.every);
      const shift = new Map<string, { dx: number; dy: number }>();
      for (const n of top) {
        const t = target.get(n.id)!;
        shift.set(n.id, { dx: t.x - n.x, dy: t.y - n.y });
      }
      // Children move with their section.
      const owner = (n: Node): Node | undefined => (shift.has(n.id) ? n : n.in ? owner(live.current.every.find((m) => m.id === n.in)!) : undefined);
      void commit((s) => ({
        ...s,
        nodes: s.nodes.map((n) => {
          if (!moving.has(n.id)) return n;
          const o = owner(n);
          const d = o ? shift.get(o.id) : undefined;
          return d ? { ...n, x: n.x + d.dx, y: n.y + d.dy } : n;
        }),
      }));
    },
    [commit],
  );

  /* ----- Pointer on empty canvas: select box, pan, place tools ----- */

  const onBackgroundDown = (e: RPointerEvent): void => {
    if (e.button === 2) return;
    setMenu(null);
    setZoomMenu(false);
    const t = live.current.tool;
    const panning = e.button === 1 || space.current || t === "hand";
    const start = { cx: e.clientX, cy: e.clientY, vx: view.x, vy: view.y };
    const w0 = toWorld(e.clientX, e.clientY);

    if (live.current.locked && t !== "move" && t !== "hand") setTool("move");
    if (!live.current.locked && !panning && PLACING.has(t)) return startPlace(e, t);

    // Inside an already selected section, a drag moves the section.
    const inSection = live.current.nodes
      .filter((n) => n.type === "section" && contains(n, { x: w0.x, y: w0.y, w: 0, h: 0 }))
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];
    if (!panning && !e.shiftKey && t === "move" && inSection && live.current.selected.has(inSection.id) && !live.current.locked) {
      return startDrag(e, inSection, "move", "se", true);
    }
    if (!panning && !e.shiftKey && t === "move") setSelected(new Set());
    const base = e.shiftKey ? new Set(live.current.selected) : new Set<string>();
    if (panning) area.current?.classList.add("grabbing");
    const move = (ev: PointerEvent) => {
      if (panning) {
        spaceMoved.current = true;
        if (area.current) boardMoving(area.current);
        setView((v) => ({ ...v, x: start.vx + ev.clientX - start.cx, y: start.vy + ev.clientY - start.cy }));
        return;
      }
      const r = area.current!.getBoundingClientRect();
      const box = { x: Math.min(start.cx, ev.clientX) - r.left, y: Math.min(start.cy, ev.clientY) - r.top, w: Math.abs(ev.clientX - start.cx), h: Math.abs(ev.clientY - start.cy) };
      setMarquee(box);
      if (t !== "move") return;
      const v = live.current.view;
      const wb = { x: (box.x - v.x) / v.k, y: (box.y - v.y) / v.k, w: box.w / v.k, h: box.h / v.k };
      const hit = new Set(base);
      for (const n of live.current.nodes) if (n.type === "section" ? contains(wb, n) : overlaps(wb, n)) hit.add(n.id);
      setSelected(hit);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      area.current?.classList.remove("grabbing");
      setMarquee(null);
      const click = Math.abs(ev.clientX - start.cx) + Math.abs(ev.clientY - start.cy) < 4;
      if (click && t === "move" && !panning) {
        const hit = live.current.nodes
          .filter((n) => n.type === "section" && contains(n, { x: w0.x, y: w0.y, w: 0, h: 0 }))
          .sort((a, b) => a.w * a.h - b.w * b.h)[0];
        if (hit) setSelected((s) => (e.shiftKey ? new Set([...s, hit.id]) : new Set([hit.id])));
        // A click on the empty board closes the right panel, the conversation too.
        else if (!e.shiftKey) {
          setChatOpen(false);
          setRightTab("details");
          setPinned(false);
        }
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up, { once: true });
  };

  /**
   * A placing tool, like Figma's: a click puts the thing at the pointer at its own size, a drag draws its box (text: a
   * click makes auto-width text, a drag a fixed width). The box shows while you draw; Escape lets go of it. Then the
   * tool goes back to select, the new thing is selected, and text and notes are ready to type in.
   */
  const startPlace = (e: RPointerEvent, t: Tool) => {
    e.stopPropagation();
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const w0 = toWorld(sx, sy);
    let drawn = false;
    const boxOf = (ev: { clientX: number; clientY: number }) => {
      const w1 = toWorld(ev.clientX, ev.clientY);
      return { x: Math.min(w0.x, w1.x), y: Math.min(w0.y, w1.y), w: Math.abs(w1.x - w0.x), h: Math.abs(w1.y - w0.y) };
    };
    const move = (ev: PointerEvent) => {
      if (!drawn && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 6) return;
      drawn = true;
      const r = area.current!.getBoundingClientRect();
      setMarquee({ x: Math.min(sx, ev.clientX) - r.left, y: Math.min(sy, ev.clientY) - r.top, w: Math.abs(ev.clientX - sx), h: Math.abs(ev.clientY - sy) });
      markDropTarget(boxOf(ev), live.current.nodes);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", esc, true);
      setMarquee(null);
      clearDropTarget();
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
      setTool("move");
    };
    const up = (ev: PointerEvent) => {
      stop();
      setTool("move");
      const b = drawn ? boxOf(ev) : null;
      const at = { x: Math.round(w0.x), y: Math.round(w0.y) };
      // drawn: its box, never smaller than a card can be; a click: its own size from the pointer
      const box = (w: number, h: number, minW = 60, minH = 40) =>
        b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(Math.max(minW, b.w)), h: Math.round(Math.max(minH, b.h)) } : { ...at, w, h };
      if (t === "note") add([{ type: "note", ...box(280, 140, 120, 60), text: "" }], true);
      else if (t === "text") {
        // a click: auto width, the line starts at the pointer (its middle on the pointer, like Figma's caret)
        if (b) add([{ type: "text", ...box(480, 48, 40, 40), text: "", size: 32 }], true);
        else add([{ type: "text", x: at.x, y: at.y - 20, w: 40, h: 40, text: "", size: 32, autoWidth: true }], true);
      } else if (t === "wall") add([{ type: "section", wall: true, title: "", ...box(320, 160, 160, 120) }]);
      else if (t === "swatch") {
        const grey = ["#d9d4cc", "#3a3632", "#8c9a88", "#3f5677", "#a89f91"];
        const n = live.current.nodes.filter((x) => x.type === "swatch").length;
        add([{ type: "swatch", title: "", color: grey[n % grey.length], ...box(200, 140, 80, 60) }]);
      } else if (t === "section") add([{ type: "section", title: "", ...box(1200, 800, 120, 80) }]);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", esc, true);
  };

  /* ----- Pointer on an item: move (alt duplicates, shift locks the axis), resize, connect ----- */

  const startDrag = (e: RPointerEvent, node: Node, mode: "move" | "resize", dir = "se", fromInside = false): void => {
    if (live.current.editing === node.id || e.button !== 0) return;
    e.stopPropagation();
    setMenu(null);
    if (space.current || live.current.tool === "hand") return onBackgroundDown(e);
    // a placing tool places over cards too (a note on a picture, a frame around cards)
    if (PLACING.has(live.current.tool) && !live.current.locked) return startPlace(e, live.current.tool);
    if (live.current.tool === "connect" && mode === "move") return startConnect(e, node);
    const sel = new Set([...live.current.selected].filter((id) => !id.startsWith("wire:")));
    if (e.shiftKey && mode === "move") {
      if (sel.has(node.id)) sel.delete(node.id);
      else sel.add(node.id);
      setSelected(sel);
      return;
    }
    if (!sel.has(node.id)) {
      sel.clear();
      sel.add(node.id);
      setSelected(sel);
    }
    if (live.current.locked) return; // locked page: selecting only
    busy.current = true;
    const sx = e.clientX;
    const sy = e.clientY;
    let all = live.current.nodes;
    const start = live.current.every;
    let lead = node;
    // hidden parts (a film's whole-film player, sound lines) move with their section too, or they fall out of it
    let moving = mode === "move" ? withChildren(sel, live.current.every) : new Set([node.id]);
    let clones: Node[] = [];
    if (mode === "move" && e.altKey) {
      // Alt-drag leaves the original and moves a copy, like Figma.
      const ids = new Map([...moving].map((id) => [id, uid(all.find((n) => n.id === id)!.type)]));
      clones = all.filter((n) => moving.has(n.id)).map((n) => ({ ...copyOf(n), id: ids.get(n.id)!, in: n.in && ids.get(n.in) ? ids.get(n.in) : n.in }));
      all = [...all, ...clones];
      lead = clones.find((c) => c.id === ids.get(node.id))!;
      moving = new Set(clones.map((c) => c.id));
      setNodes((list) => [...list, ...clones]);
      setSelected(new Set([...sel].map((id) => ids.get(id)!)));
    }
    const origin = new Map([...live.current.every.filter((n) => moving.has(n.id)), ...all].map((n) => [n.id, { x: n.x, y: n.y, w: n.w, h: n.h }]));
    const movingBox = bounds(all.filter((n) => moving.has(n.id) && !(n.in && moving.has(n.in))));
    const others = all.filter((n) => !moving.has(n.id) && n.type !== "section" && overlaps(n, { x: movingBox.x - 3000, y: movingBox.y - 3000, w: movingBox.w + 6000, h: movingBox.h + 6000 }));
    const ratio = node.h / node.w;
    let dx = 0;
    let dy = 0;
    let moved = false;
    let mods = { alt: false, shift: false };
    // edit mode: a card held over the timeline goes into the cut when let go (and stays where it was on the board)
    let overTl = false;
    let lastPt = { x: 0, y: 0 };
    // round 5 (B16): one card dropped onto another goes INTO it: a picture into its Picture tab, a clip into Clip, a
    // sound into Sound, text into Prompt (wired in, and that card shows the tab); the dragged card goes back to its place
    const flowOfCard = (n: Node): Flow | null => (n.type === "audio" ? "sound" : n.type === "video" || (n.type === "image" && filmPart(n)) ? "clip" : n.type === "image" ? "picture" : n.type === "note" || n.type === "text" ? "text" : null);
    const intoFlow = mode === "move" && sel.size === 1 && !e.altKey ? flowOfCard(node) : null;
    let into: HTMLElement | null = null;
    const intoAt = (x: number, y: number): HTMLElement | null => {
      for (const el of document.elementsFromPoint(x, y)) {
        const card = el.closest(".canvas .node[data-id]") as HTMLElement | null;
        if (!card || moving.has(card.getAttribute("data-id")!)) continue;
        if (card.classList.contains("section")) return null;
        return card.matches(".image, .video, .audio") && !card.classList.contains("in-film") ? card : null;
      }
      return null;
    };
    const apply = (list: Node[]) =>
      list.map((n) => {
        const o = origin.get(n.id);
        if (!o || !moving.has(n.id)) return n;
        if (mode === "move") return { ...n, x: Math.round(o.x + dx), y: Math.round(o.y + dy) };
        // Resize from the side or corner you grabbed. Corners of pictures keep their shape (shift frees it).
        let { x, y, w, h } = o;
        if (dir.includes("e")) w = o.w + dx;
        if (dir.includes("w")) w = o.w - dx;
        if (dir.includes("s")) h = o.h + dy;
        if (dir.includes("n")) h = o.h - dy;
        w = Math.max(40, w);
        h = Math.max(30, h);
        const media = n.type === "image" || n.type === "video";
        if (dir.length === 2 && (media ? !mods.shift : mods.shift)) h = w * ratio;
        if (dir.includes("w")) x = o.x + o.w - w;
        if (dir.includes("n")) y = o.y + o.h - h;
        return { ...n, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
      });
    const move = (ev: PointerEvent) => {
      mods = { alt: ev.altKey, shift: ev.shiftKey };
      const k = live.current.view.k;
      dx = (ev.clientX - sx) / k;
      dy = (ev.clientY - sy) / k;
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 3) return;
      if (!moved) {
        setDragging(true);
        // the cursor says what the drag does: a copy (alt) or a move
        if (mode === "move") area.current?.classList.add(clones.length ? "copying" : "moving");
      }
      moved = true;
      lastPt = { x: ev.clientX, y: ev.clientY };
      if (mode === "move") document.body.classList.toggle("chat-over", overChatBox(ev.clientX, ev.clientY));
      if (mode === "move" && editApi.current && editRef.current?.phase === "on" && sel.size === 1) {
        if (node.type === "video" && !node.duration) fileDur(node);
        const p = pieceForCut(node);
        overTl = !!p && editApi.current.over(p, ev.clientX, ev.clientY);
        lastPt = { x: ev.clientX, y: ev.clientY };
        area.current?.classList.toggle("into-cut", overTl);
      }
      if (intoFlow) {
        let t = intoAt(ev.clientX, ev.clientY);
        const tn = t ? live.current.every.find((n) => n.id === t!.getAttribute("data-id")) : undefined;
        if (tn && refused(wireRule(node, tn, live.current.wires))) t = null;
        if (t !== into) {
          into?.classList.remove("drop-into");
          t?.classList.add("drop-into");
          into = t;
        }
      }
      if (mode === "move") {
        if (ev.shiftKey) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0;
          else dx = 0;
        }
        const snapped = ev.metaKey ? { dx: 0, dy: 0, guides: {} } : snapToOthers({ ...movingBox, x: movingBox.x + dx, y: movingBox.y + dy }, others, 4 / k, 600 / k);
        dx += snapped.dx;
        dy += snapped.dy;
        setGuides(snapped.guides);
        // the section it will land in lights up (by its middle, the save's own rule)
        markDropTarget({ ...movingBox, x: movingBox.x + dx, y: movingBox.y + dy }, live.current.nodes, moving);
      }
      // a film section being resized: its shots reflow as you drag
      if (mode === "move" && !movingSection) {
        setNodes(wallPreview(apply(clones.length ? [...start, ...clones] : start)));
        // over a wall the wall decides where the card goes: no snapping lines
        if (overWall) setGuides({});
      }
      else setNodes((list) => (mode === "resize" && node.type === "section" ? flowFilms(apply(list), new Set([node.id])) : apply(list)));
    };
    // Cards dragged in, out of or within a wall: the walls they leave and enter make room as you drag (where the card
    // will land), the dragged cards stay under the pointer. A dragged section is left alone.
    // a film's section in auto layout behaves the same: its shots make room where the card will go
    const stacks = (sec: Node | undefined, list: Node[]) => !!sec && sec.type === "section" && (!!sec.wall || (sec.flow !== false && !!cutOfSection(sec, list)));
    const fromWalls = new Set([...moving].map((id) => start.find((n) => n.id === id)?.in).filter((id): id is string => !!id && stacks(start.find((n) => n.id === id), start)));
    const movingSection = [...moving].some((id) => all.find((n) => n.id === id)?.type === "section");
    let overWall = false;
    const wallPreview = (list: Node[]) => {
      overWall = false;
      if (mode !== "move" || movingSection) return list;
      const placed = withSections(list);
      const walls = new Set(fromWalls);
      for (const n of placed)
        if (moving.has(n.id) && n.in && !moving.has(n.in) && stacks(placed.find((q) => q.id === n.in), placed)) {
          walls.add(n.in);
          overWall = true;
        }
      if (!walls.size) return list;
      const flowed = keepOutOfWalls(placed, roomUnderWalls(placed, withSections(flowFilms(placed, walls))));
      const by = new Map(flowed.map((n) => [n.id, n]));
      return list.map((n) => {
        if (moving.has(n.id)) return n;
        const f = by.get(n.id);
        return f && (f.x !== n.x || f.y !== n.y || f.w !== n.w || f.h !== n.h) ? { ...n, x: f.x, y: f.y, w: f.w, h: f.h } : n;
      });
    };
    // While resizing, the cursor stays the handle's cursor even off the handle.
    const cursors: Record<string, string> = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };
    if (mode === "resize") document.body.style.cursor = cursors[dir] ?? "";
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("keydown", cancel, true);
      document.body.style.cursor = "";
      area.current?.classList.remove("copying", "moving");
      clearDropTarget();
      busy.current = false;
      setDragging(false);
      setGuides({});
    };
    // Escape while dragging puts everything back where it was.
    const cancel = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      stop();
      // everything back, the walls that made room too
      setNodes(start);
      if (clones.length) setSelected(sel);
    };
    window.addEventListener("keydown", cancel, true);
    const up = () => {
      stop();
      into?.classList.remove("drop-into");
      area.current?.classList.remove("into-cut");
      const target = into && intoFlow ? live.current.every.find((n) => n.id === into!.getAttribute("data-id")) : undefined;
      if (moved && target && intoFlow) {
        setNodes(start);
        // round 6: the same rule as a wire let go on the card's body (src/ports.ts wireRule)
        const land = wireRule(node, target, live.current.wires);
        if (refused(land)) return setError(land.no);
        const one = ["start_frame", "end_frame", "image", "video", "source_video", "audio"].includes(land.label);
        void commit((st) => ({
          ...st,
          // a single input (a frame, a card's sound): the new one replaces the one before
          wires: [...st.wires.filter((w) => !(w.to === target.id && (w.from === node.id || (one && w.label === land.label)))), { id: uid("wire"), from: node.id, to: target.id, label: land.label, kind: land.kind }],
          nodes: st.nodes.map((n) => (n.id === target.id ? { ...n, ...(land.tab && tabbed(n) && !(land.tab === "prompt" && isMade(n)) ? { view: land.tab === firstTab(n) ? undefined : land.tab } : {}), ...(n.made && !n.versions?.some((v) => v.src) && land.kind !== "text" ? { made: { ...n.made, refs: [...(n.made.refs ?? []).filter((r) => r !== node.id), node.id] } } : {}) } : n)),
        }));
        setSelected(new Set([target.id]));
        if (land.tab) setReceipt(`Into its ${land.tab === "prompt" ? "Prompt" : land.tab[0].toUpperCase() + land.tab.slice(1)} tab`);
        return;
      }
      document.body.classList.remove("chat-over");
      // round 9: cards let go over Claude's chat or the chat bar go with the next message (the cards stay where they were)
      if (moved && mode === "move" && overChatBox(lastPt.x, lastPt.y)) {
        setNodes(start);
        if (clones.length) setSelected(sel);
        const cards = live.current.every.filter((n) => sel.has(n.id) && (n.src || n.text));
        window.dispatchEvent(new CustomEvent("shutta:chat-cards", { detail: { x: lastPt.x, y: lastPt.y, cards: cards.map((n) => ({ id: n.id, src: n.type === "image" || n.type === "video" || n.type === "audio" ? n.src : undefined, name: n.name || n.caption || (n.text ?? "").split("\n")[0] || n.type, type: n.type })) } }));
        return;
      }
      if (overTl && editApi.current) {
        // into the cut, not across the board: the card goes back to its place (⌥: a copy), or leaves the board (a move,
        // one ⌘Z with the cut; a card that stands for a clip of a cut stays, the cut is its own)
        const p = pieceForCut(node);
        setNodes(start);
        if (clones.length) setSelected(sel);
        if (p && editApi.current.drop(p, lastPt.x, lastPt.y) && !clones.length && !cardOfCut(node, live.current.every) && !node.whole) {
          const api = editApi.current;
          setSelected(new Set());
          void commit((s) => ({ ...s, nodes: s.nodes.filter((n) => n.id !== node.id), wires: s.wires.filter((w) => w.from !== node.id && w.to !== node.id) })).then(() => api.linkBoard(true));
        }
        return;
      }
      // A click (no drag) on one item of a multi-selection selects just that item, as in Figma.
      if (!moved && mode === "move" && !clones.length && sel.size > 1) setSelected(new Set([node.id]));
      // A click inside a selected section unselects it.
      if (!moved && fromInside) setSelected(new Set());
      if (!moved && clones.length) {
        setNodes(live.current.every.filter((n) => !moving.has(n.id)));
        setSelected(sel);
        return;
      }
      if (!moved) return;
      const finalClones = apply(clones);
      // a film section resized: its shots reflow before the save decides what is inside what
      // (a wall stacks in the save itself, which also keeps what it grows over out of it)
      const flowNow = (list: Node[]) => (mode === "resize" && node.type === "section" && !node.wall ? flowFilms(list, new Set([node.id])) : list);
      // shot cards moved within, into or out of a film's section: that film's cut follows (taking one out asks first)
      const films = new Set<string>();
      const out: Node[] = [];
      if (mode === "move") {
        // the whole board (the hidden film players say which sections are films)
        const every = live.current.every;
        const after = withSections(clones.length ? [...every, ...finalClones] : apply(every));
        const filmSec = (sid?: string) => (sid && cutOfSection(after.find((n) => n.id === sid) ?? ({} as Node), after) ? sid : undefined);
        for (const id of moving) {
          const b = all.find((n) => n.id === id),
            a = after.find((n) => n.id === id);
          if (!b || !a || !isCard(b) || (b.in && moving.has(b.in))) continue;
          const was = clones.length ? undefined : filmSec(b.in),
            now = filmSec(a.in);
          if (was) films.add(was);
          if (now) films.add(now);
          if (was && was !== now && cardOfCut(b, all)) out.push(b);
        }
        if (out.length) {
          const from = all.find((n) => n.id === out[0].in);
          const what = out.length === 1 ? (out[0].caption?.split(" ·")[0] ?? "this shot") : `these ${out.length} shots`;
          if (!window.confirm(`Take ${what} out of "${from?.title ?? "the film"}"?\n\nIt leaves the film's timeline too.`)) {
            setNodes((list) => list.map((n) => (origin.has(n.id) && moving.has(n.id) ? { ...n, ...origin.get(n.id)! } : n)));
            return;
          }
        }
      }
      // what was moved ends up on top of what it was dropped on (like Figma), never under it
      const lifted = (list: Node[]) => {
        if (mode !== "move") return list;
        const up = list.filter((n) => moving.has(n.id) && n.type !== "section");
        return up.length ? [...list.filter((n) => !(moving.has(n.id) && n.type !== "section")), ...up] : list;
      };
      const next = (list: Node[]) => lifted(clones.length ? [...list, ...finalClones] : flowNow(apply(list)));
      // on screen at once as the save will have it: no blank moment, and into a wall or a film's row it glides
      settleSoon();
      setNodes(settle(start, next(start)));
      void commit((s) => ({ ...s, nodes: next(s.nodes) })).then(() => films.size && cutsFollowRef.current([...films], out));
    };
    void lead;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  /** For a moment after a drop, cards glide to where the save puts them (a wall's column, a film's row). */
  const settleTimer = useRef(0);
  const settleSoon = () => {
    const el = area.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.classList.add("settling");
    clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => el.classList.remove("settling"), 420);
  };

  /**
   * Draw a wire from a card's output (round 6, N12, src/ports.ts wireRule). Let go on a tab: that input, by the rules
   * (a picture into a real card's Picture tab is refused, a made clip's pictures go to its Clip tab). Let go on a card's
   * body: the tab that makes sense, and the card shows that tab. Let go on empty board: a new undecided node there.
   * `lift` (N5): a wire lifted off where it landed; let go elsewhere it moves there, on empty board it is removed.
   */
  const startConnect = (e: { clientX: number; clientY: number; stopPropagation?: () => void }, node: Node, lift?: Wire) => {
    e.stopPropagation?.();
    busy.current = true;
    type Hit = { to?: string; role?: string; tab?: string; port?: HTMLElement; no?: string; land?: Landing; self?: boolean };
    const wiresNow = () => (lift ? live.current.wires.filter((w) => w.id !== lift.id) : live.current.wires);
    const target = (x: number, y: number): Hit => {
      const under = document.elementsFromPoint(x, y).filter((el) => !el.closest(".wires") && !el.classList.contains("fl-reach"));
      const slot = under.map((el) => el.closest<HTMLElement>("[data-slot]")).find(Boolean);
      const port = slot ?? under.map((el) => el.closest<HTMLElement>(".fl-port.in[data-port]")).find(Boolean);
      const card = (port ?? under.map((el) => el.closest<HTMLElement>(".node:not(.section)[data-id]")).find((el) => el && el.getAttribute("data-id") !== node.id))?.closest<HTMLElement>("[data-id]");
      const id = card?.getAttribute("data-id") ?? (under.some((el) => el.closest(`[data-id="${CSS.escape(node.id)}"]`)) ? node.id : undefined);
      if (id === node.id) return { self: true };
      if (!id) return {};
      const into = live.current.every.find((n) => n.id === id);
      if (!into) return {};
      const tab = slot ? null : port?.dataset.port === "context" ? "context" : ((port?.dataset.tab as TabId | undefined) ?? null);
      const land = wireRule(node, into, wiresNow(), { tab, role: slot?.dataset.slot });
      if (refused(land)) return { to: id, port: port ?? undefined, no: land.no };
      return { to: id, role: land.label === "context" ? "context" : KIND_OF[land.kind], tab: land.tab ?? undefined, port: port ?? undefined, land };
    };
    let last: Hit = {};
    const peek = (id: string | null, tab: string | null) => window.dispatchEvent(new CustomEvent("shutta:peek-tab", { detail: { id, tab } }));
    const move = (ev: PointerEvent) => {
      const hit = target(ev.clientX, ev.clientY);
      area.current?.classList.toggle("wire-no", !!hit.no);
      if (hit.port !== last.port || hit.no !== last.no || hit.to !== last.to || hit.tab !== last.tab) {
        // a refusing tab shakes once and does not light; a card that takes it shows the tab it would land on at once
        if (hit.no && hit.port) {
          hit.port.classList.remove("refuse");
          void hit.port.offsetWidth;
          hit.port.classList.add("refuse");
          const el = hit.port;
          setTimeout(() => el.classList.remove("refuse"), 400);
        }
        peek(hit.to && !hit.no && hit.tab ? hit.to : null, hit.to && !hit.no ? (hit.tab ?? null) : null);
      }
      last = hit;
      setDraft({ from: node.id, ...toWorld(ev.clientX, ev.clientY), to: hit.no ? undefined : hit.to, role: hit.no ? undefined : hit.role, tab: hit.no ? undefined : hit.tab, no: hit.no, lift: lift?.id });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", esc, true);
      busy.current = false;
      area.current?.classList.remove("wire-no");
      peek(null, null);
      setDraft(null);
      setTool("move");
    };
    // Escape lets go of a wire you are drawing (a lifted one goes back where it was)
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    };
    const start = { x: e.clientX, y: e.clientY };
    const up = (ev: PointerEvent) => {
      stop();
      const { to, no, land, self, port: onTab } = target(ev.clientX, ev.clientY);
      // let go on its own card, or where it is refused: nothing changes (a lifted wire stays where it was)
      if (no || self) return;
      if (!to || !land) {
        // a lifted wire let go on empty board: removed (one ⌘Z brings it back)
        if (lift) {
          if (!live.current.locked) void commit((s) => ({ ...s, wires: s.wires.filter((w) => w.id !== lift.id) }));
          return;
        }
        // dropped on empty board (round 5, B20): a new made node right there, its kind not decided yet, wired from it
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 24 && !live.current.locked) makeUndecided(node, toWorld(ev.clientX, ev.clientY));
        return;
      }
      if (live.current.locked) return;
      const role = land.label;
      const kind = land.kind;
      // inputs that take one thing (a start or end frame, a model's single picture, clip or sound, a card's sound): a new
      // wire replaces the one before; lists (references, a card's pictures, text) take more
      const one = ["start_frame", "end_frame", "image", "video", "source_video", "audio"].includes(role);
      void commit((s) => {
        const base = lift ? s.wires.filter((w) => w.id !== lift.id) : s.wires;
        const drop = (w: Wire) => w.to === to && (w.from === node.id ? w.label === role : one && w.label === role);
        const gone = new Set(base.filter(drop).map((w) => w.from));
        const wires = [...base.filter((w) => !drop(w)), { id: lift?.to === to && lift.label === role ? lift.id : uid("wire"), from: node.id, to, label: role, kind }];
        const nodes = s.nodes.map((n) => {
          if (n.id === lift?.to && n.id !== to && n.made && !n.versions?.some((v) => v.src)) return { ...n, made: { ...n.made, refs: (n.made.refs ?? []).filter((r) => r !== node.id) } };
          if (n.id !== to) return n;
          // the tab it landed on stays open (its own tab: no view kept); round 7: words let go on a made node's body do
          // not turn it to its Prompt tab (it stays on the kind it makes, now Ready), only a drop on the tab itself does
          const quiet = land.tab === "prompt" && isMade(n) && !onTab;
          const view = land.tab && tabbed(n) && !quiet ? { view: land.tab === firstTab(n) ? undefined : (land.tab as NonNullable<Node["view"]>) } : {};
          // once it has versions, its refs stay what the version on screen used, so a new input shows Rerun
          if (!n.made || n.versions?.some((v) => v.src)) return { ...n, ...view };
          const refs = (n.made.refs ?? []).filter((r) => !gone.has(r) || r === node.id).filter((r) => r !== node.id);
          return { ...n, ...view, made: { ...n.made, refs: kind === "text" ? refs : [...refs, node.id] } };
        });
        return { ...s, nodes, wires };
      });
      if (land.tab && land.tab !== (live.current.every.find((n) => n.id === to)?.view ?? null)) setReceipt(`Into its ${land.tab === "prompt" ? "Prompt" : land.tab[0].toUpperCase() + land.tab.slice(1)} tab`);
      // round 7 (I4): the node it landed on is selected, so its Run and model show
      setSelected(new Set([to]));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", esc, true);
  };
  // round 6 (N5): a tab with a wire in it dragged away lifts that wire (src/NodeTabs.tsx Tabs)
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ to: string; tab: TabId; x: number; y: number }>).detail;
      if (live.current.locked) return;
      const to = live.current.every.find((n) => n.id === d.to);
      if (!to) return;
      const w = [...live.current.wires].reverse().find((x) => x.to === d.to && tabOfWire(to, x, live.current.every.find((n) => n.id === x.from)) === d.tab);
      const from = w && live.current.every.find((n) => n.id === w.from);
      if (w && from) startConnectRef.current({ clientX: d.x, clientY: d.y }, from, w);
    };
    window.addEventListener("shutta:lift-wire", on);
    return () => window.removeEventListener("shutta:lift-wire", on);
  }, []);
  startConnectRef.current = startConnect;

  /* ----- Keyboard: Figma's shortcuts ----- */

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest("textarea, input");
    // WASD pans while held, like walking; shift sprints.
    const held = new Set<string>();
    let sprint = false;
    let frameId = 0;
    let last = 0;
    const walk = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      const speed = (sprint ? 2600 : 900) * dt;
      const dx = (held.has("KeyA") ? 1 : 0) - (held.has("KeyD") ? 1 : 0);
      const dy = (held.has("KeyW") ? 1 : 0) - (held.has("KeyS") ? 1 : 0);
      if (dx || dy) setView((v) => ({ ...v, x: v.x + dx * speed, y: v.y + dy * speed }));
      frameId = held.size ? requestAnimationFrame(walk) : 0;
    };
    /** Arrow nudges save together after a pause; undo saves them first so nothing lands out of order. */
    const flushNudge = () => {
      const { dx: tx, dy: ty, ids: m, timer } = nudge.current;
      if (!timer) return;
      clearTimeout(timer);
      nudge.current = { dx: 0, dy: 0, ids: new Set(), timer: 0 };
      busy.current = false;
      void commit((st) => ({ ...st, nodes: st.nodes.map((x) => (m.has(x.id) ? { ...x, x: x.x + tx, y: x.y + ty } : x)) }));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      sprint = e.shiftKey;
      if (e.isComposing || e.keyCode === 229) return;
      if (["KeyW", "KeyA", "KeyS", "KeyD"].includes(e.code) && !typing(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        held.add(e.code);
        if (!frameId) {
          last = performance.now();
          frameId = requestAnimationFrame(walk);
        }
        return;
      }
      if (e.key === " " && !typing(e.target)) {
        if (!space.current) spaceMoved.current = false;
        space.current = true;
        area.current?.classList.add("grab");
        e.preventDefault();
      }
      if (typing(e.target)) return;
      const { nodes: all, wires: ws, selected: sel, locked: fixed } = live.current;
      // A selected shot or clip: ← and → step through its film (shift: cut to cut), ↑ and ↓ do nothing.
      const player = activePlayer();
      if (player && e.key.startsWith("Arrow") && sel.size === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") player.step(e.key === "ArrowRight" ? 1 : -1, e.repeat, e.shiftKey);
        return;
      }
      // On a locked page only looking, selecting, liking and commenting work.
      const changes = e.key === "Backspace" || e.key === "Delete" || e.key === "Enter" || e.key.startsWith("Arrow") || ((e.metaKey || e.ctrlKey) && ["x", "d", "g", "v"].includes(e.key.toLowerCase()));
      if (fixed && changes) {
        e.preventDefault();
        return;
      }
      const ids = new Set([...sel].filter((id) => !id.startsWith("wire:")));
      const mod = e.metaKey || e.ctrlKey;
      const code = e.code;
      const letter = e.key.length === 1 ? e.key.toLowerCase() : "";
      const done = () => e.preventDefault();

      if (e.key === "Backspace" || e.key === "Delete") {
        if (!sel.size) return;
        done();
        const wireIds = new Set([...sel].filter((id) => id.startsWith("wire:")).map((id) => id.slice(5)));
        setSelected(new Set());
        // A section goes with everything in it, like a frame in Figma.
        const gone = withChildren(ids, all);
        // shots deleted from a film (not the whole film): they leave its timeline too, so ask first
        const every = live.current.every;
        const fromFilm = every.filter((n) => gone.has(n.id) && n.in && !gone.has(n.in) && cardOfCut(n, every));
        if (fromFilm.length && !window.confirm(`Delete ${fromFilm.length === 1 ? (fromFilm[0].caption?.split(" ·")[0] ?? "this shot") : `${fromFilm.length} shots`}?\n\nIt leaves the film's timeline too.`)) return;
        void commit((s) => ({ nodes: s.nodes.filter((n) => !gone.has(n.id)), wires: s.wires.filter((w) => !wireIds.has(w.id)) })).then(() => followCuts(every));
      } else if (mod && letter === "z") {
        done();
        flushNudge();
        const again = e.shiftKey;
        // a save still on its way (a drop a moment ago) is its own step: wait for it, so undo takes back that one
        void queue.current.then(() => {
          const from = again ? redo : undo;
          const step = from.current.pop();
          // Each step is reversed by restoring its "before" side; that reversal is itself recorded on the other stack.
          const every = live.current.every;
          if (step) void commit(applyStep(step, 1), again ? "redo" : "undo").then(() => followCuts(every));
        });
      } else if (mod && letter === "a") {
        done();
        setSelected(new Set(all.filter((n) => !n.in).map((n) => n.id)));
      } else if (mod && (letter === "c" || letter === "x") && ids.size) {
        const picked = all.filter((n) => withChildren(ids, all).has(n.id));
        const pickedIds = new Set(picked.map((n) => n.id));
        const payload = { board: picked, wires: ws.filter((w) => pickedIds.has(w.from) && pickedIds.has(w.to)) };
        void copyText(JSON.stringify(payload));
        if (letter === "x") void commit((s) => ({ ...s, nodes: s.nodes.filter((n) => !pickedIds.has(n.id)) }));
      } else if (mod && letter === "d" && ids.size) {
        done();
        const picked = all.filter((n) => withChildren(ids, all).has(n.id));
        // Copies keep the wires between them.
        const fresh = new Map(picked.map((n) => [n.id, uid(n.type)]));
        // the copy goes beside the original (right of it, else the nearest free place), never on top of something
        const b = bounds(picked);
        const around = all.filter((n) => !(n.type === "section" && n.x <= b.x && n.y <= b.y && n.x + n.w >= b.x + b.w && n.y + n.h >= b.y + b.h));
        const spot = freeSpot(around, { x: b.x + b.w + 48, y: b.y, w: b.w, h: b.h });
        const made = picked.map((n) => ({ ...copyOf(n), id: fresh.get(n.id)!, in: undefined, page: live.current.page, x: n.x + spot.x - b.x, y: n.y + spot.y - b.y }));
        const links = ws.filter((w) => fresh.has(w.from) && fresh.has(w.to)).map((w) => ({ id: uid("wire"), from: fresh.get(w.from)!, to: fresh.get(w.to)! }));
        setNodes((list) => [...list, ...made]);
        void commit((s) => ({ ...s, nodes: [...s.nodes, ...made], wires: [...s.wires, ...links] }));
        setSelected(new Set([...ids].map((id) => fresh.get(id)!).filter(Boolean)));
      } else if (mod && letter === "g") {
        done();
        wrapInSection();
      } else if (mod && letter === "f" && !e.shiftKey) {
        done();
        startFind.current();
      } else if (mod && e.key === "\\" && e.shiftKey) {
        done();
        setUi((u) => !u);
      } else if (mod && (e.key === "\\" || code === "Backslash")) {
        // ⌘\ shows or hides Structure (Flows); ⇧⌘\ hides everything but the board
        done();
        if (e.shiftKey) setUi((u) => !u);
        else setNav((v) => !v);
      } else if (mod && letter === "j") {
        done();
        flowKeys.current.details();
      } else if (mod && letter === "k" && !e.shiftKey) {
        // Quick actions: ask Claude in the chat bar
        done();
        flowKeys.current.ask();
      } else if (mod && e.shiftKey && letter === "f") {
        done();
        setStrip((v) => !v);
      } else if (mod && e.key === ".") {
        done();
        setNav((v) => !v);
      } else if (mod && (code === "BracketRight" || code === "BracketLeft") && ids.size) {
        done();
        const front = code === "BracketRight";
        void commit((s) => {
          const picked = s.nodes.filter((n) => ids.has(n.id));
          const rest = s.nodes.filter((n) => !ids.has(n.id));
          if (e.altKey) return { ...s, nodes: front ? [...rest, ...picked] : [...picked, ...rest] };
          const list = [...s.nodes];
          const order = front ? [...list.keys()].reverse() : [...list.keys()];
          for (const i of order) {
            const j = front ? i + 1 : i - 1;
            if (ids.has(list[i].id) && j >= 0 && j < list.length && !ids.has(list[j].id)) [list[i], list[j]] = [list[j], list[i]];
          }
          return { ...s, nodes: list };
        });
      } else if ((mod && (e.key === "=" || e.key === "+")) || (!mod && e.key === "+")) {
        done();
        zoomTo(live.current.view.k * 1.5);
      } else if ((mod && e.key === "-") || (!mod && e.key === "-")) {
        done();
        zoomTo(live.current.view.k / 1.5);
      } else if ((mod && code === "Digit0") || (e.shiftKey && code === "Digit0")) {
        done();
        zoomTo(1);
      } else if (e.shiftKey && code === "Digit1") frame(all);
      else if (e.shiftKey && code === "Digit2" && ids.size) frame(all.filter((n) => ids.has(n.id)));
      else if (e.altKey && !mod && ["KeyA", "KeyD", "KeyW", "KeyS", "KeyH", "KeyV"].includes(code)) {
        done();
        arrange(({ KeyA: "left", KeyD: "right", KeyW: "top", KeyS: "bottom", KeyH: "hcenter", KeyV: "vcenter" } as const)[code as "KeyA"]);
      } else if (e.ctrlKey && e.altKey && code === "KeyT") {
        done();
        arrange("tidy");
      } else if (e.key.startsWith("Arrow") && ids.size) {
        done();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const moving = withChildren(ids, live.current.every);
        const n = nudge.current;
        n.dx += dx;
        n.dy += dy;
        n.ids = moving;
        busy.current = true;
        setNodes((list) => list.map((x) => (moving.has(x.id) ? { ...x, x: x.x + dx, y: x.y + dy } : x)));
        clearTimeout(n.timer);
        n.timer = window.setTimeout(flushNudge, 350);
      } else if (e.key === "Tab" && !mod && !e.shiftKey && !fixed) {
        // Tab opens the Add node menu (Flows); shift-Tab steps back through the page's items
        done();
        flowKeys.current.add();
      } else if (e.key === "Tab" && !mod) {
        // shift-Tab steps through the page's items in reading order, like Figma.
        done();
        const list = all.filter((n) => n.type !== "section").sort((p, q) => p.y - q.y || p.x - q.x);
        if (!list.length) return;
        const at = ids.size === 1 ? list.findIndex((n) => ids.has(n.id)) : -1;
        const next = list[at < 0 ? (e.shiftKey ? list.length - 1 : 0) : (at + (e.shiftKey ? list.length - 1 : 1)) % list.length];
        setSelected(new Set([next.id]));
        const v = live.current.view;
        const r = area.current!.getBoundingClientRect();
        const sx = v.x + next.x * v.k;
        const sy = v.y + next.y * v.k;
        if (sx < 0 || sy < 0 || sx + next.w * v.k > r.width || sy + next.h * v.k > r.height) frame([next]);
      } else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && ids.size === 1) {
        // ⌘↵ is Run (the node's toolbar); Enter alone renames or edits
        done();
        setEditing([...ids][0]);
      } else if (e.key === "Escape") {
        // One layer per press, like Figma: open menus and panels, then the tool, then the selection.
        const o = live.current.open;
        if (o.menu || o.zoom || o.help || o.search) {
          setMenu(null);
          setZoomMenu(false);
          setHelp(false);
          setSearch({ open: false, q: "", at: -1 });
        } else if (drawingRef.current) setDrawing(false);
        else if (live.current.tool !== "move") setTool("move");
        else if (sel.size) {
          // Inside a section, Escape selects the section, like going up a layer in Figma.
          const one = sel.size === 1 ? all.find((n) => n.id === [...sel][0]) : undefined;
          setSelected(one?.in ? new Set([one.in]) : new Set());
        }
        setEditing(null);
      } else if (mod && e.shiftKey && letter === "k") {
        done();
        fileInput.current?.click();
      } else if (!mod && !e.altKey) {
        if (code === "KeyV") setTool("move");
        else if (code === "KeyH") setTool("hand");
        // the placing tools (the dock's keys): shift gives the variant (a wall)
        else if (code === "KeyF") setTool(e.shiftKey ? "wall" : "section");
        else if (code === "KeyN" && !e.shiftKey) flowKeys.current.add();
        else if (code === "KeyT") setTool("text");
        else if (code === "KeyI") setTool("swatch");
        else if (code === "KeyX") setTool("connect");
        // round 5 (B9): no star on the board any more (L does nothing; the data stays readable)
        else if (code === "KeyR" && ids.size) {
          const allSkipped = all.filter((n) => ids.has(n.id)).every((n) => n.skipped);
          void patchNodes(ids, () => ({ skipped: !allSkipped }));
        } else if (code === "KeyC") {
          flowKeys.current.annotate();
        } else if (e.key === "/") {
          e.preventDefault();
          flowKeys.current.ask();
        } else if (code === "KeyP" && ids.size === 1) {
          pickTake.current([...ids][0]);
        } else if (e.key === "?") setHelp((h) => !h);
      }
    };
    const onBlur = () => {
      held.clear();
      space.current = false;
      busy.current = false;
      area.current?.classList.remove("grab", "grabbing");
    };
    const onKeyUp = (e: KeyboardEvent) => {
      sprint = e.shiftKey;
      held.delete(e.code);
      if (e.key === " ") {
        // only a Space the board saw go down (not one the Studio or a dialog took)
        const mine = space.current;
        space.current = false;
        area.current?.classList.remove("grab");
        // A tap of Space (no pan) plays or pauses the selected shot, clip or film.
        if (mine && !spaceMoved.current && !typing(e.target)) playPause.current();
      }
    };
    const onPaste = async (e: ClipboardEvent) => {
      if (typing(e.target) || live.current.locked) return;
      const p = pointer.current;
      const base = p ? toWorld(p.x, p.y) : centre();
      const repeat = pastes.current.x === Math.round(base.x) && pastes.current.y === Math.round(base.y) ? pastes.current.n + 1 : 0;
      pastes.current = { x: Math.round(base.x), y: Math.round(base.y), n: repeat };
      const at = { x: base.x + repeat * 24, y: base.y + repeat * 24 };
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) return void addFiles(files, at);
      const text = e.clipboardData?.getData("text")?.trim();
      if (!text) return;
      try {
        const parsed = JSON.parse(text) as { board?: Node[]; wires?: Wire[] };
        if (parsed.board?.length) {
          const b = bounds(parsed.board);
          const ids = new Map(parsed.board.map((n) => [n.id, uid(n.type)]));
          const made = parsed.board.map((n) => ({ ...copyOf(n), id: ids.get(n.id)!, in: undefined, page: live.current.page, x: Math.round(at.x + n.x - b.x), y: Math.round(at.y + n.y - b.y) }));
          const ws = (parsed.wires ?? []).map((w) => ({ id: uid("wire"), from: ids.get(w.from)!, to: ids.get(w.to)! }));
          setNodes((list) => [...list, ...made]);
          void commit((s) => ({ nodes: [...s.nodes, ...made], wires: [...s.wires, ...ws] }));
          setSelected(new Set(made.map((n) => n.id)));
          return;
        }
      } catch {
        /* plain text */
      }
      if (/^https?:\/\/\S+$/.test(text)) addLink(text, at);
      else add([{ type: "note", x: Math.round(at.x), y: Math.round(at.y), w: 280, h: 140, text }]);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("paste", onPaste);
    };
  }, [commit, patchNodes, add, addLink, addFiles, frame, zoomTo, arrange, wrapInSection]);

  /* ----- Pages ----- */

  const goPage = (id: string) => {
    localStorage.setItem(`page:${board}`, id);
    setPage(id);
    setSelected(new Set());
    setEditing(null);
    try {
      setView(JSON.parse(localStorage.getItem(`view:${board}:${id}`) ?? "") as View);
    } catch {
      setTimeout(() => frame(nodes.filter((n) => (n.page ?? pages[0].id) === id), true), 0);
    }
  };
  /** Pages and the project name save like everything else: through commit, so they undo too. */
  const savePages = (next: Page[]) => {
    setPages(next);
    void commit((st) => ({ ...st, pages: next }));
  };
  const renameBoard = (name: string) => {
    setBoardName(name);
    void commit((st) => ({ ...st, name })).then(onBoardsChanged);
  };
  const newPage = () => {
    const id = `page-${crypto.randomUUID().slice(0, 6)}`;
    const taken = new Set(pages.map((p) => p.name));
    let name = "Page";
    for (let i = 2; taken.has(name); i++) name = `Page ${i}`;
    savePages([...pages, { id, name }]);
    goPage(id);
    return id;
  };
  /**
   * Delete a page with everything on it. A page with things on it asks first, then goes to the board's trash
   * (Recently deleted in the project menu) with its nodes and the wires touching them, for 30 days.
   */
  const deletePage = (id: string) => {
    const p = pages.find((q) => q.id === id);
    if (!p || pages.length < 2) return;
    const count = live.current.every.filter((n) => (n.page ?? pages[0].id) === id && !hiddenOnBoard(n, live.current.every)).length;
    if (count && !window.confirm(`Delete the page "${p.name}" and the ${count === 1 ? "1 thing" : `${count} things`} on it?\n\nIt goes to Recently deleted in the project menu, where you can restore it for 30 days.`)) return;
    if (id === pageId) goPage(pages.find((q) => q.id !== id)!.id);
    void commit((st) => {
      const all = st.pages ?? pages;
      const first = all[0]?.id;
      const gone = st.nodes.filter((n) => (n.page ?? first) === id);
      const ids = new Set(gone.map((n) => n.id));
      const touching = st.wires.filter((w) => ids.has(w.from) || ids.has(w.to));
      const entry: TrashedPage = { page: all.find((q) => q.id === id) ?? p, at: all.findIndex((q) => q.id === id), nodes: gone, wires: touching, deletedAt: new Date().toISOString() };
      return {
        ...st,
        pages: all.filter((q) => q.id !== id),
        nodes: st.nodes.filter((n) => !ids.has(n.id)),
        wires: st.wires.filter((w) => !touching.includes(w)),
        trash: gone.length ? [...(st.trash ?? []), entry] : st.trash,
      };
    });
  };
  /** Put a deleted page back where it was, with everything on it, and open it. */
  const restorePage = (deletedAt: string, id: string) => {
    void commit((st) => {
      const entry = (st.trash ?? []).find((t) => t.deletedAt === deletedAt && t.page.id === id);
      if (!entry) return st;
      const all = st.pages ?? pages;
      // A page with the same id came back meanwhile: this one gets a new id.
      const pid = all.some((q) => q.id === id) ? `page-${crypto.randomUUID().slice(0, 6)}` : id;
      const taken = new Set(st.nodes.map((n) => n.id));
      const back = entry.nodes.filter((n) => !taken.has(n.id)).map((n) => ({ ...n, page: pid }));
      const have = new Set([...taken, ...back.map((n) => n.id)]);
      const wireIds = new Set(st.wires.map((w) => w.id));
      const links = entry.wires.filter((w) => !wireIds.has(w.id) && have.has(w.from) && have.has(w.to));
      const at = Math.max(0, Math.min(entry.at ?? all.length, all.length));
      return {
        ...st,
        pages: [...all.slice(0, at), { ...entry.page, id: pid }, ...all.slice(at)],
        nodes: [...st.nodes, ...back],
        wires: [...st.wires, ...links],
        trash: (st.trash ?? []).filter((t) => t !== entry),
      };
    }).then(() => {
      const back = live.current.every.find((n) => n.page && !pages.some((q) => q.id === n.page));
      goPage(back?.page ?? id);
    });
  };

  /** Show a node: open its page if needed, frame it and select it. */
  const goNode = (id: string) => {
    const n = live.current.every.find((x) => x.id === id);
    if (!n) return;
    if ((n.page ?? pages[0].id) !== live.current.page) {
      localStorage.setItem(`page:${board}`, n.page!);
      setPage(n.page!);
      setEditing(null);
    }
    setTimeout(() => frame([n]), 0);
    setSelected(new Set([id]));
  };

  /* ----- Sections, from the left panel ----- */

  /**
   * Cards dragged into a new order in the left panel's tree. A film's section (auto layout) reorders its cut, as moving
   * its cards on the board does; a wall restacks; anything else swaps places in reading order. One undo step.
   */
  const orderCards = (secId: string, ids: string[]) => {
    if (locked) return;
    const every = live.current.every;
    const sec = every.find((n) => n.id === secId);
    if (!sec) return;
    const film = !!cutOfSection(sec, every);
    void commit((st) => {
      const s2 = st.nodes.find((n) => n.id === secId);
      if (!s2) return st;
      if (film && s2.flow !== false) return { ...st, nodes: orderFrames(st.nodes, secId, ids) };
      const kids = ids.map((id) => st.nodes.find((n) => n.id === id)).filter((n): n is Node => !!n && n.in === secId);
      if (s2.wall) {
        // a wall stacks by height: each card gets its middle in that order, inside the wall; the save stacks them
        const ys = new Map(kids.map((n, i) => [n.id, Math.round(s2.y + ((i + 0.5) * s2.h) / kids.length - n.h / 2)]));
        return { ...st, nodes: st.nodes.map((n) => (ys.has(n.id) ? { ...n, y: ys.get(n.id)! } : n)) };
      }
      const slots = readingOrder(kids).map((n) => ({ x: n.x, y: n.y }));
      const at = new Map(kids.map((n, i) => [n.id, slots[i]]));
      return { ...st, nodes: st.nodes.map((n) => (at.has(n.id) ? { ...n, ...at.get(n.id)! } : n)) };
    }).then(() => film && cutsFollowRef.current([secId], []));
  };
  /**
   * A card dragged out of its section in the left panel: moved or copied to a point on the board or into a section.
   * Leaving a film's section takes it out of the cut and landing in one adds it, by the board's own rules (undo too).
   */
  const cardOut = (id: string, to: CardTo, copy: boolean) => {
    if (locked) return;
    const before = live.current.every;
    const n = before.find((x) => x.id === id);
    if (!n) return;
    const nid = copy ? uid(n.type) : id;
    const at = "x" in to ? toWorld(to.x, to.y) : null;
    void commit((st) => {
      const from = st.nodes.find((x) => x.id === id);
      if (!from) return st;
      let list = copy ? [...st.nodes, { ...copyOf(from), id: nid }] : st.nodes;
      if (at) list = list.map((x) => (x.id === nid ? { ...x, x: Math.round(at.x - x.w / 2), y: Math.round(at.y - x.h / 2) } : x));
      else if ("section" in to) list = placeIn(list, nid, to.section);
      // on top of what it lands on
      const moved = list.find((x) => x.id === nid)!;
      return { ...st, nodes: [...list.filter((x) => x.id !== nid), moved] };
    }).then(() => {
      const after = live.current.every;
      const m = after.find((x) => x.id === nid);
      const filmSec = (all: Node[], sid?: string) => (sid && cutOfSection(all.find((s) => s.id === sid) ?? ({} as Node), all) ? sid : undefined);
      if (isCard(n)) {
        const was = copy ? undefined : filmSec(before, n.in),
          now = filmSec(after, m?.in);
        const films = [was, now].filter((x): x is string => !!x);
        if (films.length) cutsFollowRef.current(films, was && was !== now ? [n] : []);
      }
      if (!m) return;
      setSelected(new Set([nid]));
      if (!at) frame([m]);
    });
  };

  const goSection = (id: string) => {
    const s = live.current.every.find((n) => n.id === id);
    if (s) frame([s]);
    setSelected(new Set([id]));
  };
  const moveSection = (id: string, target: string, where: "before" | "after" | "inside") => {
    void commit((st) => {
      let list = st.nodes;
      const t = list.find((n) => n.id === target);
      const s = list.find((n) => n.id === id);
      if (!s) return st;
      // Into a section, or next to one in another section: it moves there on the canvas too.
      const parent = !t ? null : where === "inside" ? t.id : (t.in ?? null);
      if ((s.in ?? null) !== parent) list = placeIn(list, id, parent);
      // Its place in the panel is its place in the list.
      const moved = list.find((n) => n.id === id)!;
      list = list.filter((n) => n.id !== id);
      const at = !t || where === "inside" ? list.length : list.findIndex((n) => n.id === target) + (where === "after" ? 1 : 0);
      list = [...list.slice(0, at), moved, ...list.slice(at)];
      return { ...st, nodes: list };
    }).then(() => goSection(id));
  };
  const newSection = (parent: string | null) => {
    const id = uid("section");
    const draft: Node = { id, type: "section", page: pageId, x: 0, y: 0, w: 1200, h: 800, title: "New section" };
    void commit((st) => ({ ...st, nodes: placeIn([...st.nodes, draft], id, parent) })).then(() => goSection(id));
    return id;
  };

  /* ----- Derived ----- */

  const byId = useMemo(() => new Map(shown.map((n) => [n.id, n])), [shown]);
  const everyId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  // the chain through each film section's shots, in cut order (drawn, never saved); it follows every reflow
  // round 4: the thin chain lines between a film section's shot cards are no longer drawn (wires between nodes stay)
  // the edges of each card a wire already leaves or arrives at: no connect dot there
  const wiredSides = useMemo(() => {
    const out = new Map<string, string>();
    const mark = (id: string, side: string) => out.set(id, (out.get(id) ?? "") + side);
    for (const w of wires) {
      const a = byId.get(w.from),
        b = byId.get(w.to);
      if (!a || !b) continue;
      mark(a.id, anchor(a, { x: b.x + b.w / 2, y: b.y + b.h / 2 }).side);
      mark(b.id, anchor(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 }).side);
    }
    return out;
  }, [wires, byId]);
  useEffect(() => {
    // Read the other boards once for their named assets: brand assets work by @name in every project.
    void Promise.all(
      boards.filter((b) => b.id !== board).map((b) =>
        readBoard(b.id)
          .then((d) => d.nodes.filter((n) => n.name).map((n) => ({ ...n, where: b.name })))
          .catch(() => []),
      ),
    ).then((lists) => setElsewhere(lists.flat()));
  }, [boards, board]);
  const named = useMemo(
    () => new Map([...elsewhere, ...nodes].filter((n) => n.name).map((n) => [n.name!.toLowerCase(), n])),
    [nodes, elsewhere],
  );
  /** Every named asset for the @ picker: this project's first, then the other boards'. */
  const assets = useMemo<Asset[]>(
    () => [
      ...nodes.filter((n) => n.name).map((n) => ({ name: n.name!.toLowerCase(), src: n.src, type: n.type, where: boardName })),
      ...elsewhere.filter((n) => !nodes.some((m) => m.name === n.name)).map((n) => ({ name: n.name!.toLowerCase(), src: n.src, type: n.type, where: n.where ?? "" })),
    ],
    [nodes, elsewhere, boardName],
  );
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const n of nodes) m.set(n.page ?? pages[0].id, (m.get(n.page ?? pages[0].id) ?? 0) + 1);
    return m;
  }, [nodes, pages]);
  /**
   * The left panel's small picture per section on the open page: the top-left picture or film frame right inside it,
   * else the first one deeper in (a section inside it). A film's section shows its film's frame.
   */
  const sectionThumbs = useMemo(() => {
    const secs = new Map(nodes.filter((n) => n.type === "section" && (n.page ?? pages[0].id) === pageId).map((n) => [n.id, n]));
    const best = new Map<string, { n: Node; depth: number }>();
    for (const n of nodes) {
      if ((n.type !== "image" && n.type !== "video") || !n.src || /\.(pdf|svg)$/i.test(n.src) || !n.in) continue;
      let depth = 0;
      for (let at = n.in, seen = 0; at && secs.has(at) && seen < 12; at = secs.get(at)!.in ?? "", seen++, depth++) {
        const b = best.get(at);
        // a film's own frame wins in its section; then what sits right inside; then the top-left one
        const score = (x: Node, d: number) => (x.type === "video" && x.whole ? -1e9 : 0) + d * 1e7 + x.y + x.x * 0.25;
        if (!b || score(n, depth) < score(b.n, b.depth)) best.set(at, { n, depth });
      }
    }
    return new Map([...best].map(([id, { n }]) => [id, small(n.src!, 160, n.type === "video" ? (n.whole ? 1 : 0.5) : undefined)]));
  }, [nodes, pages, pageId]);
  const nodeSel = useMemo(() => nodes.filter((n) => selected.has(n.id)), [nodes, selected]);
  const matches = useMemo(() => {
    const raw = findOpts.matchCase ? search.q.trim() : search.q.trim().toLowerCase();
    if (!search.open || !raw) return null;
    // "is:starred", "is:annotated" (or "is:commented"), "is:skipped" filter; the rest of the words search the text.
    const words = raw.split(/\s+/);
    const flags = words.filter((w) => w.startsWith("is:")).map((w) => w.slice(3));
    const q = words.filter((w) => !w.startsWith("is:")).join(" ");
    return new Set(
      shown
        .filter((n) => flags.every((f) => (f === "liked" || f === "starred" ? n.liked : f === "annotated" || f === "commented" ? n.comments?.length : f === "skipped" ? n.skipped : true)))
        .filter((n) => inKind(n, findOpts.kind))
        .filter((n) => !q || [n.title, n.text, n.caption, n.prompt, n.made?.prompt, n.url, n.name && `@${n.name}`, n.say?.text, ...(n.comments ?? []).map((c) => c.text), ...(findOpts.kind === "sound" ? [n.shot?.words, n.shot?.sounds].map((x) => (x == null ? "" : String(x))) : [])].some((t) => t && textHas(t, q, findOpts)))
        .map((n) => n.id),
    );
  }, [shown, search, findOpts]);
  const wide = useMemo(() => {
    const q = search.q.trim().toLowerCase();
    if (!search.open || !search.all || q.length < 2 || !everywhere) return [];
    const out: { board: BoardInfo; page: string; node: Node; text: string }[] = [];
    for (const { board: b, file } of everywhere) {
      const nodesHere = b.id === board ? nodes : file.nodes;
      const pagesHere = b.id === board ? pages : (file.pages ?? []);
      for (const n of nodesHere) {
        const hay = [n.title, n.text, n.caption, n.prompt, n.name && `@${n.name}`, n.shot && Object.values(n.shot).join(" ")].filter(Boolean).join(" \u00b7 ");
        if (!hay.toLowerCase().includes(q)) continue;
        out.push({ board: b, page: pagesHere.find((p) => p.id === n.page)?.name ?? "", node: n, text: hay });
        if (out.length >= 40) return out;
      }
    }
    return out;
  }, [search, everywhere, nodes, pages, board]);
  const openEverywhere = () => {
    if (everywhere) return;
    void Promise.all(boards.map((b) => readBoard(b.id).then((file) => ({ board: b, file })))).then(setEverywhere);
  };
  /** Go to a node on another board: remember it, switch boards, and the new board opens on it. */
  const goElsewhere = (b: BoardInfo, n: Node) => {
    if (b.id === board) return goNode(n.id);
    localStorage.setItem(`focus:${b.id}`, n.id);
    if (n.page) localStorage.setItem(`page:${b.id}`, n.page);
    onBoard(b.id);
  };

  /** What a generate card uses: what is wired into it, from any page, and every asset its prompt names with @. */
  const inputsOf = (id: string) => {
    const wired = wires.filter((w) => w.to === id).map((w) => everyId.get(w.from)).filter(Boolean) as Node[];
    const mentioned = [...(everyId.get(id)?.text ?? "").matchAll(/@([\w-]+)/g)].map((m) => named.get(m[1].toLowerCase())).filter(Boolean) as Node[];
    return [...new Set([...wired, ...mentioned])];
  };
  /** The block a node belongs to: itself if it is one, else the nearest section with a beat around it. */
  const blockOf = (id: string): Node | undefined => {
    for (let n = everyId.get(id); n; n = n.in ? everyId.get(n.in) : undefined) if (n.type === "section" && n.beat) return n;
    // A take outside its block still belongs to the block of the card that made it.
    const card = everyId.get(id)?.from;
    return card && card !== id ? blockOf(card) : undefined;
  };
  /** Every block's chosen take, so the canvas can mark it. */
  const picks = useMemo(() => new Set(nodes.map((n) => n.pick).filter(Boolean) as string[]), [nodes]);
  /** A card's takes: what it made (`from`), and pictures or clips it is wired into. Oldest first. */
  const takesOf = useCallback(
    (id: string) => {
      const wiredOut = new Set(wires.filter((w) => w.from === id).map((w) => w.to));
      return nodes.filter((n) => (n.type === "image" || n.type === "video") && (n.from === id || wiredOut.has(n.id)));
    },
    [nodes, wires],
  );
  /** Per generate card: inputs, takes, and @names that match no asset (on any board). */
  const cardInfo = useMemo(() => {
    const m = new Map<string, { inputs: number; takes: number; unknown: string }>();
    for (const n of nodes) {
      if (n.type !== "generate") continue;
      const names = [...(n.text ?? "").matchAll(/@([\w-]+)/g)].map((x) => x[1].toLowerCase());
      const wired = wires.filter((w) => w.to === n.id).length;
      m.set(n.id, {
        inputs: wired + names.filter((x) => named.has(x)).length,
        takes: takesOf(n.id).length,
        unknown: names.filter((x) => !named.has(x)).join(" "),
      });
    }
    return m;
  }, [nodes, wires, named, takesOf]);

  /* ----- Library to project: a reference shot becomes a block in a project ----- */

  /** Write a change to another board's file (not the open one). */
  const changeBoard = async (id: string, change: (f: BoardFile) => void) => {
    const f = await readBoard(id);
    change(f);
    f.nodes = withSections(f.nodes);
    const r = await fetch(fileApi(id), { method: "PUT", body: JSON.stringify(f) });
    if (!r.ok) throw new Error("Could not save the project");
  };
  /**
   * Make a sound (voice, effect or music) with ElevenLabs: a sound card lands in its block (or next to what you
   * point at) and fills in when the file is ready.
   */
  const makeSound = async (sp: SoundProposal, pointedAt?: Node) => {
    const all = live.current.every;
    let section = sp.target ? all.find((n) => n.id === sp.target) : undefined;
    if (section && section.type !== "section") section = sectionOfNode(section);
    section ??= sectionOfNode(pointedAt);
    const inside = section ? all.filter((n) => n.in === section!.id) : [];
    const c0 = centre();
    const id = uid("audio");
    const node: Node = {
      id,
      type: "audio",
      page: section?.page ?? pageId,
      ...(section ? { in: section.id } : {}),
      x: section ? section.x + 40 : Math.round(c0.x),
      y: section ? (inside.length ? Math.max(...inside.map((n) => n.y + n.h)) + 30 : section.y + 60) : Math.round(c0.y),
      w: 320,
      h: 76,
      caption: sp.title ?? sp.text.slice(0, 60),
      say: { kind: sp.kind, text: sp.text, ...(sp.seconds ? { seconds: sp.seconds } : {}), ...(sp.voice ? { voice: sp.voice } : {}) },
      status: "running",
    };
    await commit((st) => ({ ...st, nodes: fitSections([...st.nodes, node], section ? [section.id] : []) }));
    try {
      const r = await fetch(`/api/make-sound?board=${encodeURIComponent(board)}`, { method: "POST", body: JSON.stringify(node.say) });
      const d = (await r.json()) as { src?: string; error?: string };
      if (!r.ok || !d.src) throw new Error(d.error ?? "Could not make the sound");
      await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === id ? { ...n, src: d.src, status: undefined, error: undefined } : n)) }), "none");
    } catch (err) {
      await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === id ? { ...n, status: "error" as const, error: String((err as Error).message ?? err) } : n)) }), "none");
    }
  };

  /** The measured shape of a broken-down film: numbers Claude turns into a recipe. */
  const filmStats = (sectionId: string) => {
    const all = live.current.every;
    const shots = all.filter((n) => n.in === sectionId && n.shot && /-shot-\d+$/.test(n.id)).sort((a, b) => Number(a.shot!.start) - Number(b.shot!.start));
    const audio = all.find((n) => n.in === sectionId && n.type === "sound")?.audio;
    if (!shots.length) return "";
    const lens = shots.map((n) => Number(n.shot!.seconds));
    const total = Number(shots[shots.length - 1].shot!.start) + lens[lens.length - 1];
    const sorted = [...lens].sort((a, b) => a - b);
    const quarter = (q: number) => {
      if (!audio) return 0;
      const part = audio.env.slice(Math.floor((audio.env.length * q) / 4), Math.floor((audio.env.length * (q + 1)) / 4));
      return Math.round(part.reduce((a, b) => a + b, 0) / Math.max(1, part.length));
    };
    const firstWord = audio?.words[0]?.t;
    const loudest = audio ? audio.env.indexOf(Math.max(...audio.env)) / 10 : undefined;
    return [
      `${shots.length} shots in ${total.toFixed(1)} s: ${(shots.length / total).toFixed(2)} cuts per second, average shot ${(total / shots.length).toFixed(2)} s, median ${sorted[Math.floor(sorted.length / 2)].toFixed(2)} s, shortest ${sorted[0].toFixed(2)} s, longest ${sorted[sorted.length - 1].toFixed(2)} s.`,
      `Shots in the first 3 s: ${shots.filter((n) => Number(n.shot!.start) < 3).length}.`,
      `Shot lengths in order: ${lens.map((l) => l.toFixed(1)).join(", ")}.`,
      audio ? `Loudness by quarter (0 to 100): ${[0, 1, 2, 3].map(quarter).join(", ")}. Loudest moment at ${loudest?.toFixed(1)} s. Quiet stretches: ${audio.quiet.map(([a, b]) => `${a.toFixed(1)}-${b.toFixed(1)} s`).join(", ") || "none"}.` : "",
      audio ? `Voice: ${audio.words.length} words${firstWord !== undefined ? `, first word at ${firstWord.toFixed(1)} s, last at ${audio.words[audio.words.length - 1].t.toFixed(1)} s` : ""}.` : "",
      audio?.study ? `Sound design, measured:\n${studyLines(audio.study).join("\n")}` : "",
      audio?.layers ? `Named sounds: ${audio.layers.effects.length} effects (${[...new Set(audio.layers.effects.map((e) => e.label))].slice(0, 8).join(", ")}), music parts: ${[...new Set(audio.layers.music.map((e) => e.label))].join(", ") || "none named"}.` : "",
    ]
      .filter(Boolean)
      .join("\n");
  };

  /** Claude turns a breakdown into a recipe: the timed beats, the pacing, the sound arc, the voice, the shot types. */
  const makeRecipe = (sectionId: string) => {
    const sec = live.current.every.find((n) => n.id === sectionId);
    if (!sec) return;
    void ask(
      `Make a recipe from this breakdown, so we can make our own film with the same structure. Measured:\n${filmStats(sectionId)}\n\nAdd one note to this section whose first line is "Recipe", then: the beats with their time ranges and what each does; the pacing (how the cutting speeds up or slows down, and where); the hook (what happens in the first seconds); the sound arc (quiet and loud, where the hits land, how voice and music share the space); the voice (who, tone, how much is said); the shot types it relies on; and five rules to keep when we remake it. Short lines, plain words.`,
      sec,
      true,
    );
  };

  /** What several breakdowns share: Claude compares their measured shape and facts, and writes one recipe for all. */
  const compareFilms = (ids: string[]) => {
    const all = live.current.every;
    const parts = ids.map((id) => `"${all.find((n) => n.id === id)?.title ?? id}" (section ${id}):\n${filmStats(id)}`);
    void ask(
      `Compare these ${ids.length} films (the selected breakdowns). Measured:\n\n${parts.join("\n\n")}\n\nUse their shot facts too. Add one note to the first film's section whose first line is "What these films share", then: hook length and what happens in it; pacing (cuts per second, how it changes over the film); the beats they all use and roughly when; the sound arc and how voice and music share the space; the shot types they rely on; what only one of them does that is worth stealing; and one combined recipe of five rules for our films. Short lines.`,
      all.find((n) => n.id === ids[0]),
      true,
    );
  };

  /**
   * A new project from a broken-down film: the same beats and length, one block per shot with that shot's seconds,
   * each holding the reference shot (it plays in the panel) and its brief; the whole film and the recipe on the Story
   * page; the things the film needs, listed to cast on the Assets page.
   */
  const remake = async (sectionId: string) => {
    const all = live.current.every;
    const sec = all.find((n) => n.id === sectionId);
    const shots = all.filter((n) => n.in === sectionId && n.shot && /-shot-\d+$/.test(n.id)).sort((a, b) => Number(a.shot!.start) - Number(b.shot!.start));
    if (!sec || !shots.length) return;
    const title = (sec.title ?? "Film").replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\B\w/g, (c) => c.toLowerCase());
    const name = `${title} remake`;
    let id = slug(name);
    for (let i = 2; boards.some((b) => b.id === id); i++) id = `${slug(name)}-${i}`;
    const used = shots.map((n) => String(n.shot!.beat ?? "").toLowerCase().trim()).filter(Boolean);
    const beats = [...new Set(used)].slice(0, 8);
    const whole = all.find((n) => n.in === sectionId && n.whole);
    const recipe = all.find((n) => n.in === sectionId && n.type === "note" && /^recipe/i.test(n.text ?? ""));
    const total = Number(shots[shots.length - 1].shot!.start) + Number(shots[shots.length - 1].shot!.seconds);
    const nodes: Node[] = [];
    // Story: the reference film to watch, and its recipe.
    nodes.push({ id: "story-film", type: "section", page: "story", x: 0, y: 0, w: 1400, h: 600, title: `The reference: ${sec.title ?? "film"}` });
    if (whole?.src) nodes.push({ id: "story-film-video", type: "video", page: "story", in: "story-film", x: 40, y: 40, w: 800, h: Math.round((800 * whole.h) / whole.w), src: whole.src, whole: true, cuts: whole.cuts, caption: "The whole reference film" });
    nodes.push({ id: "story-recipe", type: "note", page: "story", in: "story-film", x: 870, y: 40, w: 490, h: 480, text: recipe?.text ?? `Recipe\nAsk Claude: "make a recipe" on the breakdown in the other project, or here: "write the recipe of this film".\n\n${filmStats(sectionId)}` });
    // Assets: what the film needs, to cast with our own @assets.
    const needs = new Map<string, number[]>();
    shots.forEach((n, i) =>
      String(n.shot!.needs ?? "")
        .split(/[,;]| and /)
        .map((x) => x.trim().toLowerCase())
        .filter((x) => x && x !== "none")
        .forEach((x) => needs.set(x, [...(needs.get(x) ?? []), i + 1])),
    );
    nodes.push({ id: "cast", type: "section", page: "assets", x: 0, y: 0, w: 900, h: 700, title: "To cast" });
    nodes.push({
      id: "cast-list",
      type: "note",
      page: "assets",
      in: "cast",
      x: 40,
      y: 40,
      w: 820,
      h: 600,
      text: `To cast\nWhat the reference needs, and in which shots. Give each one of ours: name a picture with @, or ask Claude to make it.\n\n${[...needs.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([k, v]) => `${k}: shot ${v.join(", ")}`)
        .join("\n")}`,
    });
    // Blocks: one per shot, in rows.
    const W = 360;
    const per = 4;
    shots.forEach((n, i) => {
      const f = n.shot!;
      const refH = Math.round((320 * n.h) / n.w);
      const h = 60 + refH + 30 + 200 + 40;
      const x = (i % per) * (W + 60);
      const y = Math.floor(i / per) * (h + 80);
      const block = `block-${String(i + 1).padStart(2, "0")}`;
      const beat = String(f.beat ?? "").toLowerCase().trim();
      const role = String(f.role ?? f.camera ?? "").split(/[,.]/)[0].slice(0, 40);
      nodes.push({ id: block, type: "section", page: "blocks", x, y, w: W, h, title: `${i + 1}. ${role || "Shot"}`, ...(beat && beats.includes(beat) ? { beat } : {}), seconds: Number(f.seconds) });
      nodes.push({ id: `${block}-ref`, type: "image", page: "blocks", in: block, x: x + 20, y: y + 50, w: 320, h: refH, src: n.src, caption: `Theirs: shot ${i + 1}`, shot: { ...f } });
      nodes.push({
        id: `${block}-brief`,
        type: "note",
        page: "blocks",
        in: block,
        x: x + 20,
        y: y + 50 + refH + 20,
        w: 320,
        h: 200,
        text: [`Brief`, ...([["Does", f.role], ["Camera", f.camera], ["Light", f.light], ["Cut", f.cut], ["Sound", f.sound], ["Voice", f.voice], ["Said", f.words], ["Needs", f.needs]] as [string, unknown][]).filter(([, v]) => v !== undefined && String(v).trim() && !/^none\.?$/i.test(String(v).trim())).map(([k, v]) => `${k}: ${v}`)].join("\n"),
      });
    });
    const file: BoardFile = {
      name,
      about: `${name}: our own film on the structure of ${sec.title ?? "a reference"}. Story holds the reference film and its recipe, Assets what to cast, Blocks one block per reference shot with its length, the reference shot (theirs) and its brief. Make ours next to theirs.`,
      length: Math.round(total * 10) / 10,
      beats: beats.length ? beats : [...DEFAULT_BEATS],
      pages: [
        { id: "story", name: "Story" },
        { id: "assets", name: "Assets" },
        { id: "blocks", name: "Blocks" },
      ],
      nodes: withSections(nodes),
      wires: [],
    };
    const r = await fetch(fileApi(id), { method: "PUT", body: JSON.stringify(file) });
    if (!r.ok) return r.status === 402 ? undefined : setError("Could not make the project");
    localStorage.setItem(`page:${id}`, "blocks");
    await onBoardsChanged();
    onBoard(id);
  };

  const useInProject = async (shot: Node, target: BoardInfo) => {
    const facts = shot.shot ?? {};
    const needs = String(facts.needs ?? "")
      .split(/[,;]| and /)
      .map((x) => x.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))
      .filter(Boolean);
    const prompt = [shot.prompt, facts.camera && `Camera: ${facts.camera}.`, facts.light && `Light: ${facts.light}.`, needs.length ? needs.map((x) => `@${x}`).join(" ") : ""]
      .filter(Boolean)
      .join("\n");
    const film = shot.in ? everyId.get(shot.in)?.title : undefined;
    await changeBoard(target.id, (f) => {
      const pages = f.pages?.length ? f.pages : [{ id: "main", name: "Board" }];
      const page = (pages.find((p) => p.name.toLowerCase() === "blocks") ?? pages[pages.length - 1]).id;
      const count = f.nodes.filter((n) => n.type === "section" && n.beat).length + 1;
      const id = uid("section");
      const ref = uid("image");
      const ratio = shot.h / shot.w;
      const theirs = f.beats?.length ? f.beats : DEFAULT_BEATS;
      const beat = theirs.includes(String(facts.beat)) ? String(facts.beat) : theirs[0];
      const made: Node[] = [
        { id, type: "section", page, x: 0, y: 0, w: 380, h: Math.round(300 + 320 * ratio + 360), title: `${count}. ${film ?? "Reference"}, shot ${Number(shot.id.match(/-shot-(\d+)$/)?.[1] ?? 0) || ""}`.replace(/, shot $/, ""), beat, ...(Number(facts.seconds) > 0 ? { seconds: Number(facts.seconds) } : {}) },
        {
          id: uid("note"),
          type: "note",
          page,
          in: id,
          x: 30,
          y: 30,
          w: 320,
          h: 120,
          text: [`From ${film ?? "a reference"}`, ...Object.entries(facts).filter(([k]) => !["start", "seconds"].includes(k)).map(([k, v]) => `${k}: ${v}`)].join("\n"),
        },
        { id: ref, type: "image", page, in: id, x: 30, y: 180, w: 320, h: Math.round(320 * ratio), src: shot.src, caption: `Theirs${film ? `: ${film}` : ""}`, shot: { ...facts } },
        ...(prompt ? [{ id: uid("note"), type: "note" as const, page, in: id, x: 30, y: 210 + Math.round(320 * ratio), w: 320, h: 160, text: `Prompt idea\n${prompt}` }] : []),
      ];
      f.nodes = placeIn([...f.nodes, ...made], id, null);
    });
    setBusyNote(`Added as a block to ${target.name}${needs.length ? `. It names ${needs.map((x) => `@${x}`).join(", ")}: make those assets there.` : ""}`);
    setTimeout(() => setBusyNote(""), 5000);
  };

  /**
   * Break a film link down into shots: one section on the project's breakdowns page (made if missing), one frame per
   * shot with its start and length, then Claude fills in the facts. The breakdowns page may be locked: the lock keeps
   * what is there from changing, and adding a new film is how things get onto it.
   */
  const breakDown = async (link: string, at?: { x: number; y: number }, onPage?: string, every = false) => {
    const where: Page = pages.find((p) => p.id === onPage) ?? pages.find((p) => /breakdown/i.test(p.name)) ?? { id: pages.some((p) => p.id === "references") ? `breakdowns-${crypto.randomUUID().slice(0, 4)}` : "references", name: "Ad breakdowns", locked: true };
    // Below the films already on that page (and the ones still coming), lined up with them.
    const others: Box[] = [...live.current.every.filter((n) => n.page === where.id && n.type === "section" && !n.in), ...incomingRef.current.filter((x) => x.page === where.id)];
    const x0 = at?.x ?? (others.length ? Math.min(...others.map((n) => n.x)) : 0);
    const y0 = at?.y ?? (others.length ? Math.max(...others.map((n) => n.y + n.h)) + 160 : 0);
    // Straight away: a placeholder where the film will land, so the board shows it is on it.
    const wait: Incoming = { id: uid("incoming"), page: where.id, x: x0, y: y0, w: SKELETON.w, h: SKELETON.h, link, started: Date.now() };
    setIncoming((xs) => [...xs, wait]);
    const newPage = !pages.some((p) => p.id === where.id);
    if (newPage) setPages((ps) => [...ps, where]);
    if (live.current.page !== where.id) goPage(where.id);
    setTimeout(() => frame([wait]), 80);
    const done = () => setIncoming((xs) => xs.filter((x) => x.id !== wait.id));
    try {
      const r = await fetch(`/api/capture?board=${encodeURIComponent(board)}&url=${encodeURIComponent(link)}`, { method: "POST" });
      const d = (await r.json()) as { error?: string; videos?: { link: string }[]; title: string; url: string; slug: string; film: string; frames: { src: string; start: number; seconds: number }[]; w: number; h: number; duration: number; sound: Heard | null };
      // A page with several videos (409, `videos` in page order): from the right-click, bring every one of them.
      if (r.status === 409 && every && d.videos?.length) {
        done();
        // the latest breakDown, which knows the page this one may just have made
        for (const v of d.videos) await breakDownRef.current(v.link, undefined, where.id);
        return;
      }
      if (!r.ok || d.error) throw new Error(d.error ?? "Could not break the film down");
      const id = uid("section");
      // Top: the whole film (with controls) and the note. Then its sound as a timeline. Then every shot, in order.
      // every shot at the one card size for its shape (round 20)
      const { w: W, h: H } = cardSize(d.w / Math.max(1, d.h));
      const per = Math.max(3, Math.round(1840 / (W + 24)));
      const inner = per * W + (per - 1) * 24;
      const page = where.id;
      const filmW = Math.round(inner * 0.62);
      const filmH = Math.round((filmW * d.h) / d.w);
      const cuts = d.frames.map((f) => f.start);
      let y = y0 + 40;
      const made: Node[] = [
        { id, type: "section", page, x: x0, y: y0, w: inner + 80, h: 0, title: d.title },
        // The link is kept on the film itself; no automatic note: text on the board is only what the user writes.
        { id: uid("film"), type: "video", page, in: id, x: x0 + 40, y, w: filmW, h: filmH, src: d.film, url: d.url, whole: true, cuts, caption: "The whole film" },
      ];
      y += filmH + 24;
      // the sound is kept (for Claude and the Studio) but not drawn, so it takes no room on the board
      if (d.sound) made.push({ ...soundNode({ ...d.sound, film: d.film }, page, id, x0 + 40, y, inner), h: 1, w: 1 });
      made.push(
        ...d.frames.map((f, i): Node => ({
          id: `${d.slug}-shot-${i + 1}`,
          type: "image",
          page,
          in: id,
          x: x0 + 40 + (i % per) * (W + 24),
          y: y + Math.floor(i / per) * (H + 64),
          w: W,
          h: H,
          src: f.src,
          caption: `Shot ${i + 1} · ${clock(f.start)}`,
          shot: { start: f.start, seconds: f.seconds, ...(d.sound ? { level: d.sound.perShot[i].level, words: d.sound.perShot[i].words, ...(d.sound.layers ? { sounds: soundsIn(d.sound, f.start, f.seconds) } : {}), ...shotFacts(d.sound.study?.shots, f.start) } : {}) },
        })),
      );
      made[0].h = y + Math.ceil(d.frames.length / per) * (H + 64) + 20 - y0;
      const taken = new Set(live.current.every.map((n) => n.id));
      const fresh = made.filter((n) => !taken.has(n.id));
      if (fresh.length < made.length) throw new Error("This film is already broken down on this board.");
      await commit((st) => ({ ...st, pages: newPage && !(st.pages ?? []).some((p) => p.id === where.id) ? [...(st.pages ?? pages), where] : st.pages, nodes: placeIn([...st.nodes, ...fresh], id, null) }));
      done();
      success("breakdown");
      if (live.current.page === where.id) setTimeout(() => goSection(id), 60);
      // in the queue, so two films broken down at once do not ask Claude at the same time
      if (setup?.agent.ready) void queueFactsRef.current([id]);
    } catch (err) {
      const message = String((err as Error).message ?? err);
      // The placeholder says what went wrong for a moment, then goes.
      setIncoming((xs) => xs.map((x) => (x.id === wait.id ? { ...x, error: message } : x)));
      setTimeout(done, 9000);
    }
  };

  breakDownRef.current = breakDown;

  /** Break a film down again (every shot, the film, its sound): the old section goes, a fresh one takes its place. */
  const breakDownAgain = async (sectionId: string) => {
    const all = live.current.every;
    const sec = all.find((n) => n.id === sectionId);
    const link = all
      .filter((n) => n.in === sectionId && (n.type === "note" || n.type === "link"))
      .map((n) => n.url ?? n.text?.match(/https?:\/\/\S+/)?.[0])
      .find(Boolean);
    if (!sec || !link) return setError("No link to the film in this breakdown, so it cannot be broken down again.");
    if (!window.confirm(`Break "${sec.title ?? "this film"}" down again?\n\nIts shots are found again (every cut), with the whole film and its sound. Notes and facts in this section are replaced; ⌘Z brings them back.`)) return;
    const inside = new Set<string>([sectionId]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const n of all) if (n.in && inside.has(n.in) && !inside.has(n.id)) inside.add(n.id), (grew = true);
    }
    await commit((st) => ({ ...st, nodes: st.nodes.filter((n) => !inside.has(n.id)) }));
    await breakDown(link, { x: sec.x, y: sec.y });
  };

  /** The sound of a breakdown: measured (words, loudness, the sound design study) for Claude and the shot facts, but
   *  one line on the board. Its stems, hits and mix are pieces in the Studio (double-click the line). */
  const soundNode = (heard: Heard & { film?: string }, page: string, section: string, x: number, y: number, w: number): Node => ({
    id: uid("sound"),
    type: "sound",
    page,
    in: section,
    x,
    y,
    w,
    h: SOUND_LINE,
    audio: { film: heard.film, duration: heard.duration, env: heard.env, quiet: heard.quiet, words: heard.words, cuts: heard.cuts, layers: heard.layers ?? null, ...(heard.study ? { study: forBoard(heard.study) } : {}) },
  });

  /** A film broken down before sound was: measure it now, put the strip under its frames, give each shot its words. */
  /** The whole film as one Markdown file: every shot with its time, facts and prompt, then its sounds. For AI, to read in one go. */
  const filmAsText = async (sectionId: string) => {
    const all = live.current.every;
    const sec = all.find((n) => n.id === sectionId);
    if (!sec) return;
    const whole = filmOfSection(sec, all);
    const cards = cardsOf(sec, all);
    const t = (v: number) => `${Math.floor(v / 60)}:${(v % 60).toFixed(2).padStart(5, "0")}`;
    const FACTS = ["role", "beat", "camera", "light", "cut", "text", "voice", "words", "sound", "needs"];
    const shotPrompt = (n: Node) => {
      if (n.prompt) return n.prompt;
      const f = (n.shot ?? {}) as Record<string, unknown>;
      const parts = ["camera", "light", "role"].map((k) => String(f[k] ?? "").trim()).filter((x) => x && x !== "None");
      return parts.length ? `${parts.join(". ")}. (made from the shot facts; no prompt written yet)` : "";
    };
    const lines: string[] = [`# ${sec.title ?? "Film"}`, ""];
    if (whole?.url) lines.push(`Source: ${whole.url}`);
    const total = cards.reduce((a, n) => Math.max(a, Number(n.shot?.start ?? 0) + Number(n.shot?.seconds ?? 0)), 0);
    lines.push(`Length: ${total.toFixed(1)} s · ${cards.length} shots`, "");
    for (const note of all.filter((n) => n.in === sectionId && n.type === "note")) lines.push(`> ${(note.text ?? "").split("\n").join("\n> ")}`, "");
    cards.forEach((n, i) => {
      const f = (n.shot ?? {}) as Record<string, unknown>;
      const a = Number(f.start ?? 0),
        d = Number(f.seconds ?? 0);
      lines.push(`## Shot ${i + 1} · ${t(a)} to ${t(a + d)} (${d.toFixed(2)} s)`, "");
      if (n.caption) lines.push(n.caption.split("\n").slice(1).join(" ").trim() || n.caption, "");
      for (const k of FACTS) {
        const v = String(f[k] ?? "").trim();
        if (v && v !== "None") lines.push(`- **${k}**: ${v}`);
      }
      const p = shotPrompt(n);
      lines.push("", p ? `**Prompt**: ${p}` : "**Prompt**: none yet (right-click the film, Fill shot facts with Claude)", "");
    });
    // the sound, from the Studio's breakdown of the film (the sound study, when there is one)
    if (whole?.src) {
      const m = await fetch(`/api/breakdown?film=${encodeURIComponent(whole.src)}`).then((r) => r.json()).then((b) => b?.manifest).catch(() => null);
      const snd = (m?.sounds ?? []) as { name: string; pro?: string; t: number; d: number; what?: string; prompt?: string }[];
      if (snd.length) {
        lines.push("## Sound", "");
        for (const x of snd) lines.push(`### ${x.name}${x.pro ? ` · ${x.pro}` : ""} · ${t(x.t)} to ${t(x.t + x.d)}`, "", x.what ?? "", "", x.prompt ? `**Prompt**: ${x.prompt}` : "", "");
      }
    }
    const slug = (sec.title ?? "film").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
    const r = await fetch(`/api/upload?path=export&name=${encodeURIComponent(`${board}-${slug}.md`)}`, { method: "POST", headers: { "x-film-board": "1" }, body: lines.join("\n") }).catch(() => null);
    const j = r?.ok ? ((await r.json()) as { path: string }) : null;
    if (!j) return setError("Could not write the file");
    void fetch(`/api/reveal?path=${encodeURIComponent(j.path)}`, { method: "POST", headers: { "x-film-board": "1" } });
  };
  const listen = async (sectionId: string) => {
    const all = live.current.every;
    const sec = all.find((n) => n.id === sectionId);
    const shots = all.filter((n) => n.in === sectionId && n.type === "image" && n.shot && /-shot-\d+$/.test(n.id) && n.src).sort((a, b) => Number(a.shot!.start) - Number(b.shot!.start));
    if (!sec || !shots.length) return;
    const film = shots[0].src!.replace(/\/[^/]+$/, ".mp4");
    setBusyNote(`Listening to ${sec.title ?? "the film"}: loudness, quiet parts and the words said. This can take a minute.`);
    try {
      const r = await fetch("/api/sound", { method: "POST", body: JSON.stringify({ film, shots: shots.map((n) => ({ start: Number(n.shot!.start), seconds: Number(n.shot!.seconds) })) }) });
      const heard = (await r.json()) as Heard & { error?: string };
      if (!r.ok || heard.error) throw new Error(heard.error ?? "Could not listen to the film");
      const kids = all.filter((n) => n.in === sectionId && n.type !== "sound");
      const bottom = Math.max(...kids.map((n) => n.y + n.h));
      const left = Math.min(...shots.map((n) => n.x));
      const right = Math.max(...shots.map((n) => n.x + n.w));
      // A timeline that was there keeps its place (what is below moves to make room); a new one goes under the shots.
      const before = all.find((n) => n.type === "sound" && n.in === sectionId);
      const strip = before ? soundNode({ ...heard, film }, sec.page ?? pageId, sectionId, before.x, before.y, before.w) : soundNode({ ...heard, film }, sec.page ?? pageId, sectionId, left, bottom + 40, right - left);
      const grow = before ? strip.h - before.h : 0;
      const facts = new Map(shots.map((n, i) => [n.id, heard.perShot[i]]));
      await commit((st) => ({
        ...st,
        nodes: fitSections(
          [
            ...st.nodes
              .filter((n) => !(n.type === "sound" && n.in === sectionId))
              .map((n) => (before && grow && n.in === sectionId && n.y > before.y ? { ...n, y: n.y + grow } : n))
              .map((n) =>
                facts.has(n.id)
                  ? { ...n, shot: { ...(n.shot ?? {}), level: facts.get(n.id)!.level, words: facts.get(n.id)!.words, ...(heard.layers ? { sounds: soundsIn(heard, Number(n.shot!.start), Number(n.shot!.seconds)) } : {}), ...shotFacts(heard.study?.shots, Number(n.shot!.start)) } }
                  : n,
              ),
            strip,
          ],
          [sectionId],
        ),
      }));
      setBusyNote("");
      // Claude's sound and voice notes were guesses from the frames; now they can come from what was measured.
      if (setup?.agent.ready) {
        await new Promise((ok) => setTimeout(ok, 300));
        await askRef.current(
          "The sound of this film was just measured: each shot now has level (0 to 100), words (what is said in it) and, where the sound design was measured, hit (what the sound does on its cut), stems (its mix of drums, bass, other and voice), db (its level against the film's loudest moment) and sync (the hits in it and how the sound answers its flashes and punches); the film's sound strip holds the film's sound design. Update only sound and voice for every shot from these: quote the words in voice (or say none), and in sound say how it moves against the shots around it (builds, drops, goes quiet, hits on the cut, which stem carries it). Leave every other fact as it is. Do not add notes.",
          sec,
          true,
        );
      }
    } catch (err) {
      setBusyNote("");
      setError(String((err as Error).message ?? err));
    }
  };

  /**
   * Only the sound design of a film already broken down (stems, hits, how the sound answers the picture): onto its sound
   * strip (audio.study) and its shots (hit, stems, db, sync). Nothing else changes. Without a strip, the whole listen.
   */
  const studySound = async (sectionId: string) => {
    const all = live.current.every;
    const sec = all.find((n) => n.id === sectionId);
    const strip = all.find((n) => n.type === "sound" && n.in === sectionId);
    if (!strip?.audio) return listen(sectionId);
    const shots = all.filter((n) => n.in === sectionId && n.type === "image" && n.shot && /-shot-\d+$/.test(n.id) && n.src).sort((a, b) => Number(a.shot!.start) - Number(b.shot!.start));
    if (!sec || !shots.length) return;
    const film = strip.audio.film ?? shots[0].src!.replace(/\/[^/]+$/, ".mp4");
    setBusyNote(`Measuring the sound design of ${sec.title ?? "the film"}: stems, hits and how the sound answers the picture.`);
    try {
      const r = await fetch("/api/sound-study", { method: "POST", body: JSON.stringify({ film, shots: shots.map((n) => ({ start: Number(n.shot!.start), seconds: Number(n.shot!.seconds) })) }) });
      const study = (await r.json()) as SoundStudy & { shots: ShotStudy[]; error?: string };
      if (!r.ok || study.error) throw new Error(study.error ?? "Could not measure the sound design");
      const ids = new Set(shots.map((n) => n.id));
      await commit((st) => ({
        ...st,
        nodes: st.nodes.map((n) =>
          n.id === strip.id && n.audio
            ? { ...n, audio: { ...n.audio, study: forBoard(study) } }
            : ids.has(n.id)
              ? { ...n, shot: { ...(n.shot ?? {}), ...shotFacts(study.shots, Number(n.shot!.start)) } }
              : n,
        ),
      }));
      setBusyNote("");
    } catch (err) {
      setBusyNote("");
      setError(String((err as Error).message ?? err));
    }
  };

  /* ----- The film: blocks in order, picks, export ----- */

  const blocks = useMemo(() => nodes.filter((n) => n.type === "section" && n.beat), [nodes]);
  const film = useMemo(() => {
    let takes = 0;
    const unknown = new Set<string>();
    for (const c of cardInfo.values()) {
      takes += c.takes;
      for (const u of c.unknown.split(" ").filter(Boolean)) unknown.add(u);
    }
    return { takes, unknown: [...unknown], credits: nodes.reduce((sum, n) => sum + (n.credits ?? 0), 0) };
  }, [cardInfo, nodes]);
  /** What still stands between the board and a finished film, most useful first, each with where to go. */
  const issues = useMemo(() => {
    const out: { text: string; id?: string }[] = [];
    const noPick = blocks.filter((b) => !b.pick || !everyId.get(b.pick));
    if (noPick.length) out.push({ text: `${noPick.length} ${noPick.length === 1 ? "shot" : "shots"} without a pick`, id: noPick[0].id });
    const unknownIn = nodes.filter((n) => [...(n.made?.prompt ?? n.text ?? "").matchAll(/@([\w-]+)/g)].some((m) => !named.has(m[1].toLowerCase())));
    if (unknownIn.length) {
      const name = [...(unknownIn[0].made?.prompt ?? unknownIn[0].text ?? "").matchAll(/@([\w-]+)/g)].find((m) => !named.has(m[1].toLowerCase()))?.[1];
      out.push({ text: `@${name} is not an asset yet`, id: unknownIn[0].id });
    }
    const noLength = blocks.filter((b) => !b.seconds);
    if (noLength.length) out.push({ text: `${noLength.length} ${noLength.length === 1 ? "shot has" : "shots have"} no length`, id: noLength[0].id });
    const total = blocks.reduce((t, b) => t + (b.seconds ?? 0), 0);
    if (filmLength && total > filmLength + 0.05) out.push({ text: `${(total - filmLength).toFixed(1)} s over` });
    const failed = nodes.filter((n) => n.versions?.length && n.versions.every((v) => v.status === "error"));
    if (failed.length) out.push({ text: `${failed.length} ${failed.length === 1 ? "picture" : "pictures"} failed`, id: failed[0].id });
    return out;
  }, [blocks, everyId, nodes, named, filmLength]);
  const exportFilm = async () => {
    const files = exportFiles(boardName, blocks, everyId, filmLength);
    const put = (path: string, body: string) => fetch(`/api/text?path=${encodeURIComponent(path)}`, { method: "POST", body });
    await put(`export/${board}.json`, files.json);
    await put(`export/${board}-shots.html`, files.html);
    // The cut goes into the project's Remotion folder too: its media copied in, a composition per board.
    const r = await fetch(`/api/remotion?board=${encodeURIComponent(board)}`, { method: "POST", body: files.json }).catch(() => null);
    const d = r ? ((await r.json().catch(() => ({}))) as { comp?: string; project?: string; error?: string }) : {};
    if (r?.ok && d.comp) setBusyNote(`Sent to Remotion: ${d.comp} in ${d.project}. Shot list in Shutta/export.`);
    else {
      await fetch(`/api/reveal?path=${encodeURIComponent(`export/${board}.json`)}`, { method: "POST" });
      setBusyNote(d.error ? `Exported to Shutta/export. Remotion: ${d.error}` : `Exported to Shutta/export/${board}.json and ${board}-shots.html`);
    }
    setTimeout(() => setBusyNote(""), 6000);
  };
  /** A new block, empty: select it and say what to make, the picture lands inside. */
  const newBlock = () => {
    const sel = nodes.find((n) => selected.has(n.id) && n.type === "section");
    const parent = sel ? (sel.beat ? (sel.in ?? null) : sel.id) : null;
    const id = uid("section");
    const count = blocks.length + 1;
    const made: Node[] = [{ id, type: "section", page: pageId, x: 0, y: 0, w: 380, h: 420, title: `${count}. New shot`, beat: beats[0], seconds: 2 }];
    void commit((st) => {
      let list = placeIn([...st.nodes, ...made], id, parent);
      if (sel?.beat) {
        // Right after the selected block in the film.
        const moved = list.find((n) => n.id === id)!;
        list = list.filter((n) => n.id !== id);
        const at = list.findIndex((n) => n.id === sel.id) + 1;
        list = [...list.slice(0, at), moved, ...list.slice(at)];
      }
      return { ...st, nodes: list };
    }).then(() => {
      goSection(id);
    });
  };

  /* ----- Making: run cards, follow their takes, talk to Claude ----- */

  useEffect(() => {
    void fetch("/api/setup").then((r) => r.json()).then(setSetup).catch(() => {});
    void fetch(`/api/agent?board=${board}`)
      .then((r) => r.json())
      .then((d: { messages: ChatMessage[]; past?: PastChat[] }) => {
        setChat(d.messages ?? []);
        setPastChats(d.past ?? []);
      })
      .catch(() => {});
  }, [board]);
  // Opening the Claude panel checks again, so a sign-in in Terminal is picked up without a restart.
  useEffect(() => {
    if (chatOpen) void fetch("/api/setup").then((r) => r.json()).then(setSetup).catch(() => {});
  }, [chatOpen]);
  useEffect(() => {
    localStorage.setItem("autorun", autoRun ? "on" : "off");
  }, [autoRun]);
  useEffect(() => {
    localStorage.setItem("draft", JSON.stringify(nextCard));
  }, [nextCard]);

  // What is selected is what the chat box has attached.
  const target = nodeSel[0];
  const sectionOfNode = (n?: Node): Node | undefined => {
    for (let x = n; x; x = x.in ? everyId.get(x.in) : undefined) if (x.type === "section") return x;
    return n?.from ? sectionOfNode(everyId.get(n.from)) : undefined;
  };
  const cardFor = (n?: Node): Node | undefined => {
    if (!n) return undefined;
    if (n.type === "generate") return n;
    if (n.from && everyId.get(n.from)?.type === "generate") return everyId.get(n.from);
    if (n.type === "section") return [...nodes].reverse().find((c) => c.type === "generate" && c.in === n.id);
    return undefined;
  };
  /** A made picture on its own: Run again adds versions to it. */
  const madeTarget = nodeSel.length === 1 && nodeSel[0].made ? nodeSel[0] : undefined;
  /* ----- Making pictures: one picture per request, its versions inside it ----- */

  type MakeSpec = { prompt: string; look?: false; model?: string; kind?: "image" | "video"; params?: Record<string, string | number | boolean>; count?: number; refs?: string[]; target?: string; title?: string; layer?: LayerSpec };

  /**
   * What a request really runs: the user's own choices win (the model they picked, and every setting they set that this
   * model has), Claude fills in the rest, the catalog's defaults cover what is left.
   */
  const resolve = (spec: MakeSpec) => {
    const wantVideo = spec.kind === "video";
    const m = modelOf(nextCard.model && modelOf(nextCard.model)?.kind === (wantVideo ? "video" : modelOf(nextCard.model)?.kind) ? nextCard.model : spec.model) ?? modelOf(spec.model) ?? modelOf(wantVideo ? DEFAULT_MODEL.video : DEFAULT_MODEL.image)!;
    const params = cleanParams(m.id, { ...(spec.params ?? {}), ...(nextCard.params ?? {}) });
    const count = m.kind === "video" ? 1 : Math.max(1, Math.min(4, Number(nextCard.count ?? spec.count) || 4));
    return { m, kind: m.kind, params, count };
  };

  /** Start versions of a made picture with ElevenLabs; they fill in as they finish. */
  const startVersions = async (nodeId: string, indices: number[], recipe0: NonNullable<Node["made"]>, prompt0: string, extra: { role: string; path: string }[] = []) => {
    const byId = new Map(live.current.every.map((n) => [n.id, n]));
    // cards named in the words with Shift+click (round 7): the media ones are references like a wired one (no wire is
    // drawn), a text card brings its words, and the tokens become plain labels for the model
    const mentioned = mentionIds(prompt0).filter((id) => id !== nodeId && byId.has(id));
    const recipe = mentioned.length ? { ...recipe0, refs: [...new Set([...(recipe0.refs ?? []), ...mentioned])] } : recipe0;
    const prompt = plainMentions(prompt0, byId);
    const roles = modelOf(recipe.model)?.refs ?? ["images"];
    const list = roles.find((r) => r === "images" || r === "reference_images") ?? roles[0] ?? "images";
    const refs = (recipe.refs ?? [])
      .map((id) => byId.get(id))
      .filter((n): n is Node => !!n && (n.type === "image" || n.type === "video" || n.type === "audio") && !!n.src)
      .map((n, i) => {
        // a wire labelled with a role the model takes says it (a made clip's end frame, from the Studio's Make panel)
        const wire = live.current.wires.find((w) => w.from === n.id && w.to === nodeId);
        const said = wire?.label;
        const role = said && roles.includes(said) ? said : recipe.kind === "video" && roles.includes("start_frame") && i === 0 ? "start_frame" : list;
        // what the wire carries (round 4): a clip's frame into a picture input, a shot card's stretch of its film into
        // a clip input, a film's (or a stem's) sound into a sound input; cut by generate.mjs
        const flow = wire?.kind;
        const part = filmPart(n);
        // a clip's picture is its picked still (round 5, `still`), else its first frame
        if (flow === "picture" && n.type === "video" && !n.generation) return { role, path: n.src, cut: { as: "picture", from: n.still ?? 0.1 } };
        if (flow === "picture" && n.type === "image" && part && n.still !== undefined) return { role, path: part.film, cut: { as: "picture", from: n.still } };
        if (flow === "clip" && n.type === "image" && part) return { role, path: part.film, cut: { as: "clip", from: part.from, to: part.to } };
        if (flow === "sound" && n.type !== "audio" && part) return { role, path: part.film, cut: { as: "sound", from: part.from, to: part.to } };
        if (flow === "sound" && n.type === "audio" && n.keep?.[0]) return { role, path: n.src, cut: { as: "sound", from: n.keep[0].in, to: n.keep[0].out } };
        return { role, ...(n.generation ? { generation: n.generation } : { path: n.src }) };
      })
      // files a picture tool made for this run (the picture on a larger canvas, a marked area), round 4
      .concat(extra as never[]);
    // The project's look goes with every picture (its pictures as style references, its note after the prompt), so
    // each round is anchored to the look itself and not only to the last take.
    const styled = recipe.look === false ? { refs, prompt, look: [] } : withLook(recipe.model, refs, prompt, recipe.refs ?? [], live.current.every);
    const withLookUsed = styled.prompt !== prompt;
    const setVersions = (fn: (v: Version, i: number) => Version) =>
      commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === nodeId ? { ...n, versions: (n.versions ?? []).map((v, i) => (indices.includes(i) ? fn(v, i) : v)) } : n)) }), "none");
    try {
      const r = await fetch("/api/generate", { method: "POST", body: JSON.stringify({ kind: recipe.kind, model_id: recipe.model, prompt: styled.prompt, params: recipe.params ?? {}, refs: styled.refs, count: indices.length, price: priceKey(recipe.model, recipe.params) }) });
      const d = (await r.json()) as { jobs?: { id: string; kind: "image" | "video" }[]; error?: string; code?: string };
      if (!r.ok || !d.jobs) throw Object.assign(new Error(d.error ?? "Could not start"), { code: d.code });
      const jobs = d.jobs;
      await setVersions((v, i) => {
        const job = jobs[indices.indexOf(i)];
        return job ? { ...v, status: "running", job: { id: job.id, kind: job.kind, started: v.job?.started ?? Date.now() }, ...(withLookUsed ? { look: styled.look } : {}) } : { ...v, status: "error", error: "This version did not start. Nothing was charged for it." };
      });
    } catch (err) {
      if ((err as { code?: string }).code === "key") setKeyOpen(true);
      else void loadAccepted(); // a refused model family leaves the pickers in this session
      const message = String((err as Error).message ?? err);
      await setVersions((v) => ({ ...v, status: "error", error: message, job: undefined }));
    }
  };

  /**
   * Make pictures (or clips): each request becomes one new picture beside what it was made from, linked to it, with
   * its versions inside. Nothing selected: in the selected section, or where you are looking. One step for ⌘Z.
   */
  const make = async (specs: MakeSpec[], pointedAt?: Node): Promise<Node[]> => {
    if (!specs.length || locked) return [];
    if (!setup?.key) {
      setKeyOpen(true);
      return [];
    }
    const all = live.current.every;
    const byId = new Map(all.map((n) => [n.id, n]));
    const made: Node[] = [];
    const links: Wire[] = [];
    const grow = new Set<string>();
    const grown = new Map<string, Box>(); // sections that grew to take new pictures
    const busy = () => [...live.current.nodes.filter((n) => n.type !== "section"), ...made];
    for (const spec of specs) {
      if (!spec.prompt?.trim()) continue;
      const { m, kind, params, count } = resolve(spec);
      const refs = (spec.refs ?? []).filter((id) => {
        const n = byId.get(id);
        return n && (n.type === "image" || n.type === "video");
      });
      const anchor = refs.length ? byId.get(refs[0]) : undefined;
      // Made from a picture, with no shape asked for: the shape of that picture (the model's "auto", else its closest)
      const shapes = m.params?.find((p) => p.name === "aspect_ratio")?.options?.map(String);
      if (anchor && params.aspect_ratio === undefined && shapes?.length) {
        const want = Math.log(anchor.w / Math.max(1, anchor.h));
        params.aspect_ratio = shapes.includes("auto") ? "auto" : shapes.filter((o) => /^\d+:\d+$/.test(o)).sort((p, q) => Math.abs(Math.log(ratio(p)) - want) - Math.abs(Math.log(ratio(q)) - want))[0] ?? params.aspect_ratio;
        if (params.aspect_ratio === undefined) delete params.aspect_ratio;
      }
      // The movement prompt carries over from the shot it is made from (marked as the original's, to rewrite later).
      const moving = refs.map((id) => byId.get(id)).find((r) => r?.motion?.text);
      const aspectValue = params.aspect_ratio ?? m.params?.find((p) => p.name === "aspect_ratio")?.default;
      const aspect = aspectValue === "auto" || aspectValue === undefined ? (anchor ? anchor.w / anchor.h : kind === "video" ? 16 / 9 : 1) : ratio(aspectValue);
      // made from a picture: the same size as it (its height, the new picture's own shape)
      const pre = thinkingRef.current;
      const usePre = !!pre && !!anchor && pre.from === anchor.id && !made.some((x) => x.made?.refs?.[0] === anchor.id) && (!spec.target || spec.target === pre.section || spec.target === anchor.id || spec.target === anchor.in);
      const h = usePre ? pre!.h : anchor ? Math.round(anchor.h) : 360;
      const w = Math.round(h * aspect);
      let section = spec.target ? byId.get(spec.target) : undefined;
      if (section && section.type !== "section") section = sectionOfNode(section);
      section ??= sectionOfNode(anchor) ?? (pointedAt?.type === "section" ? pointedAt : sectionOfNode(pointedAt));
      // A film's section is its cut, laid out by itself: a new picture made from one of its shots goes beside it.
      const film = section && filmOfSection(section, all) ? section : undefined;
      if (film) section = undefined;
      let spot: Box;
      if (usePre) {
        // exactly where its placeholder stood while Claude thought: no jump
        section = pre!.section ? byId.get(pre!.section) : undefined;
        spot = { x: pre!.x, y: pre!.y, w, h };
        if (section && pre!.grown) grown.set(section.id, { ...(grown.get(section.id) ?? {}), ...pre!.grown });
      } else if (film) spot = freeSpot([...live.current.nodes.filter((n) => !n.in || n.type === "section"), ...made], { x: film.x + film.w + 60, y: anchor ? anchor.y : film.y, w, h });
      else if (section) {
        // In its section, tidy: a free place inside, or the section grows where there is room.
        const box = { ...section, ...(grown.get(section.id) ?? {}) };
        const subtree = withChildren(new Set([section.id]), [...all, ...made]);
        const ancestors = new Set<string>();
        for (let p = section.in ? byId.get(section.in) : undefined; p; p = p.in ? byId.get(p.in) : undefined) ancestors.add(p.id);
        const inside = [...all, ...made].filter((n) => n.in === section!.id).map((n) => ({ ...n, ...(grown.get(n.id) ?? {}) }));
        const others = all.filter((n) => n.page === section!.page && !subtree.has(n.id) && !ancestors.has(n.id) && (n.type === "section" ? true : !n.in)).map((n) => ({ ...n, ...(grown.get(n.id) ?? {}) }));
        const placed = spotInSection(box, w, h, inside, others, anchor && anchor.in === section.id ? anchor : undefined);
        spot = placed.spot;
        grown.set(section.id, placed.grown);
      } else if (anchor) spot = freeSpot([...live.current.nodes.filter((n) => n.page === anchor.page && (!n.in || n.type === "section")), ...made], { x: anchor.x + anchor.w + 60, y: anchor.y, w, h });
      else {
        const c0 = centre();
        spot = freeSpot(busy(), { x: c0.x - w / 2, y: c0.y - h / 2, w, h });
      }
      const node: Node = {
        id: uid(kind === "video" ? "clip" : "picture"),
        type: kind === "video" ? "video" : "image",
        page: (section ?? anchor)?.page ?? pageId,
        ...(section ? { in: section.id } : {}),
        x: Math.round(spot.x),
        y: Math.round(spot.y),
        w,
        h,
        // No caption from Claude's title: text on the board is only what the user writes.
        made: { prompt: spec.prompt.trim(), model: m.id, kind, params, refs, ...(String(spec.look) === "false" ? { look: false as const } : {}) },
        ...(moving?.motion ? { motion: { text: moving.motion.text, from: moving.motion.from ?? moving.id } } : {}),
        versions: Array.from({ length: count }, (): Version => ({ status: "queued", job: { id: "", kind, started: Date.now() } })),
        shown: 0,
      };
      made.push(node);
      if (spec.layer?.cut) waitForLayer(node.id, board, spec.layer);
      for (const id of refs) links.push({ id: uid("wire"), from: id, to: node.id });
    }
    if (!made.length) return [];
    await commit((st) => {
      let nodes = [...st.nodes.map((n) => (grown.has(n.id) ? { ...n, ...grown.get(n.id)! } : n)), ...made];
      // Sections around a grown one grow with it, so it stays inside them.
      for (let pass = 0; pass < 4; pass++) {
        const byIdNow = new Map(nodes.map((n) => [n.id, n]));
        nodes = nodes.map((n) => {
          if (n.type !== "section") return n;
          const kids = nodes.filter((k) => k.in === n.id && k.type === "section" && grown.has(k.id)).map((k) => byIdNow.get(k.id)!);
          if (!kids.length) return n;
          const x = Math.min(n.x, ...kids.map((k) => k.x - 40));
          const y = Math.min(n.y, ...kids.map((k) => k.y - 40));
          const r = Math.max(n.x + n.w, ...kids.map((k) => k.x + k.w + 40));
          const b = Math.max(n.y + n.h, ...kids.map((k) => k.y + k.h + 40));
          if (x === n.x && y === n.y && r === n.x + n.w && b === n.y + n.h) return n;
          grown.set(n.id, { x, y, w: r - x, h: b - y });
          return { ...n, x, y, w: r - x, h: b - y };
        });
      }
      return { ...st, nodes: fitSections(nodes, [...grow]), wires: [...st.wires, ...links] };
    });
    setSelected(new Set(made.map((n) => n.id)));
    for (const n of made) void startVersions(n.id, n.versions!.map((_, i) => i), n.made!, n.made!.prompt, layerExtra(n.id, n.made!.model));
    return made;
  };

  /** More versions of a made picture: same recipe (or a new prompt), added to it, the first new one shown. */
  const again = async (node: Node, prompt?: string) => {
    if (!node.made || locked) return;
    if (!setup?.key) return setKeyOpen(true);
    const count = node.made.kind === "video" ? 1 : Math.max(1, Math.min(4, nextCard.count ?? 2));
    const start = node.versions?.length ?? 0;
    const p = prompt?.trim() || node.made.prompt;
    const fresh = Array.from({ length: count }, (): Version => ({ status: "queued", job: { id: "", kind: node.made!.kind, started: Date.now() }, ...(p !== node.made!.prompt ? { prompt: p } : {}) }));
    await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, versions: [...(n.versions ?? []), ...fresh], shown: start } : n)) }));
    void startVersions(node.id, fresh.map((_, i) => start + i), node.made, p);
  };

  /** Arrange a section: each click lays it out the next way (grid, row, column, notes beside pictures, biggest first). */
  const layoutCount = useRef(new Map<string, number>());
  const arrangeOne = (sectionId: string) => {
    const sec = live.current.every.find((n) => n.id === sectionId);
    if (!sec || locked) return;
    const next = layoutCount.current.has(sectionId) ? layoutCount.current.get(sectionId)! + 1 : 0;
    layoutCount.current.set(sectionId, next);
    const all = live.current.every;
    const { pos, w, h, mode } = arrangeSection(sec, all, next);
    // Each item moves, and everything inside a moved sub-section moves with it.
    const shift = new Map<string, { dx: number; dy: number }>();
    for (const [id, p] of pos) {
      const n = all.find((x) => x.id === id)!;
      for (const k of withChildren(new Set([id]), all)) shift.set(k, { dx: p.x - n.x, dy: p.y - n.y });
    }
    const dw = w - sec.w;
    const dh = h - sec.h;
    void commit((st) => ({
      ...st,
      nodes: fitSections(
        st.nodes.map((n) => {
          if (n.id === sectionId) return { ...n, w, h };
          const d = shift.get(n.id);
          return d ? { ...n, x: Math.round(n.x + d.dx), y: Math.round(n.y + d.dy) } : n;
        }),
        dw > 0 || dh > 0 ? [sectionId] : [],
      ),
    }));
    setReceipt(`Arranged: ${mode}`);
  };

  /** Show another version of a made picture. */
  const showVersion = (node: Node, i: number) => {
    const v = node.versions?.[i];
    if (!v) return;
    void patchNodes(new Set([node.id]), (n) => ({ shown: i, ...(v.src ? { src: v.src, generation: v.generation, ...(v.w && v.h ? { h: Math.round((n.w * v.h) / v.w) } : {}) } : {}) }));
  };

  /* ----- Flows nodes: add a node, run a made node, change its model and settings ----- */

  /** A new node on the board, selected; `at` is its centre (or, wired from a card, its left edge's middle). */
  /**
   * Round 5 (B20): a wire let go on empty board makes a made node there with its text field focused ("What should
   * this become?"), wired from the source. Picture by default; its words decide on Run (src/ports.ts intentOf, then the
   * small model). Created in one step, so ⌘Z takes the card and its wire away together; Esc on the untouched field too.
   */
  const shapeOf = (n: Node, kind: MadeKind, model?: string): Node => {
    const text = n.made?.prompt ?? n.say?.text ?? "";
    const { made: _m, say: _s, versions: _v, shown: _sh, ...rest } = n;
    // a sound's "model" is its kind (round 7): an effect, music or a voice, from the words when not picked
    const sk = model === "voice" || model === "music" || model === "effect" ? model : n.say?.kind ?? soundKindOf(`${text}\n${wiredWords(n.id)}`);
    if (kind === "sound") {
      // a card made from scratch (10 wide until shaped) gets a sound card's own width
      const w = n.w < 200 ? 360 : n.w;
      return { ...rest, type: "audio", say: { kind: sk, text }, w, h: Math.max(110, Math.round(w / 3)), view: n.view };
    }
    const k = kind === "clip" ? "video" : "image";
    const m = modelOf(model) ?? modelOf(DEFAULT_MODEL[k])!;
    const want = String(m.params?.find((p) => p.name === "aspect_ratio")?.default ?? (k === "video" ? "16:9" : "1:1"));
    const size = cardSize(/^\d+:\d+$/.test(want) ? ratio(want) : 16 / 9);
    return { ...rest, type: k, made: { prompt: text, model: m.id, kind: k, params: {}, refs: [] }, versions: [], shown: 0, ...size };
  };
  /** The wires into a reshaped node, given their roles again for its new kind (and model). */
  const rewire = (wires: Wire[], n: Node, all: Node[]): Wire[] => {
    const out: Wire[] = wires.filter((w) => w.to !== n.id);
    for (const w of wires.filter((x) => x.to === n.id)) {
      const from = all.find((x) => x.id === w.from);
      const f = from ? wireFor(from, n, out) : null;
      out.push(f ? { ...w, label: f.label, kind: f.kind } : w);
    }
    return out;
  };
  /** The words wired into a node as text (notes, Text nodes, prompts, a sound's description), for guessing its kind. */
  const wiredWords = (id: string) =>
    live.current.wires
      .filter((w) => w.to === id && (w.kind === "text" || w.label === "text"))
      .map((w) => live.current.every.find((x) => x.id === w.from))
      .map((x) => (x ? wordsOf(x) : ""))
      .filter(Boolean)
      .join("\n");
  /**
   * Round 7 (I2): a wire let go on empty board. Words (text, a sound) need no new words: the tab is guessed from them
   * (intentOf, then the small model while the card is untouched) and the card opens on it, Ready to make. A picture or
   * clip brings no words: the card opens on its Prompt tab, its field focused, "What should this become?".
   */
  const makeUndecided = (from: Node, at: { x: number; y: number }) => {
    if (locked) return;
    const flow = outFlowOf(from);
    const words = flow === "text" || flow === "sound" ? wordsOf(from) : "";
    const guess: MadeKind = flow === "sound" ? "sound" : (intentOf(words) ?? "picture");
    const asks = flow !== "text" && flow !== "sound";
    const base: Node = { id: uid(guess === "sound" ? "audio" : guess === "clip" ? "clip" : "picture"), type: "image", page: live.current.page, x: Math.round(at.x), y: Math.round(at.y), w: 10, h: 10, undecided: true, ...(asks ? { view: "prompt" as const } : {}) };
    const shaped = shapeOf({ ...base, made: { prompt: "", model: DEFAULT_MODEL.image, kind: "image", params: {}, refs: [] } }, guess, guess === "sound" ? soundKindOf(words) : undefined);
    const n: Node = { ...shaped, y: Math.round(at.y - shaped.h / 2) };
    const f = wireFor(from, n, []);
    if (f && f.kind !== "text" && n.made) n.made.refs = [from.id];
    putNode(n, f ? { from: from.id, to: n.id, label: f.label, kind: f.kind } : undefined);
    if (asks) window.setTimeout(() => window.dispatchEvent(new CustomEvent("shutta:focus-prompt", { detail: { id: n.id } })), 60);
    // the words did not say: the small model guesses once; it switches the card only while nobody touched it
    else if (flow === "text" && !intentOf(words) && words.trim())
      void fetch("/api/intent", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ text: words }) })
        .then((r) => r.json())
        .then((d: { kind?: MadeKind }) => {
          const now = live.current.every.find((x) => x.id === n.id);
          if (!d.kind || d.kind === "picture" || !now?.undecided || (now.made?.prompt ?? now.say?.text ?? "").trim() || madeKind(now) !== guess) return;
          void setUndecidedKind(n.id, d.kind, d.kind === "sound" ? soundKindOf(words) : undefined, false);
        })
        .catch(() => {});
  };
  /**
   * Round 7: ⌘↵ in a made node's prompt field is "done writing". A node whose kind is still a guess takes the kind its
   * words (and what is wired in) ask for; then its kind's tab shows, Ready to make from the prompt.
   */
  const decideKind = async (id: string, typed: string) => {
    const node = live.current.every.find((x) => x.id === id);
    if (!node || locked || !isMade(node)) return;
    if (!node.undecided) return void patchNodes(new Set([id]), () => ({ view: undefined }));
    const words = [typed, wiredWords(id)].filter((x) => x.trim()).join("\n");
    let kind = intentOf(typed) ?? intentOf(wiredWords(id));
    if (!kind && live.current.wires.some((w) => w.to === id && outFlowOf(live.current.every.find((x) => x.id === w.from) ?? node) === "sound")) kind = "sound";
    if (!kind && words.trim()) kind = ((await fetch("/api/intent", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ text: words }) }).then((r) => r.json()).catch(() => ({ kind: "picture" }))) as { kind?: MadeKind }).kind ?? "picture";
    await setUndecidedKind(id, kind ?? madeKind(node), kind === "sound" ? soundKindOf(words) : undefined, true, "own");
  };
  /** The undecided node's kind (or model) switched by hand: its wires take their roles for the new kind. */
  const setUndecidedKind = (id: string, kind: MadeKind, model?: string, decided = false, view?: TabId | "own") =>
    commit((st) => {
      const n = st.nodes.find((x) => x.id === id);
      if (!n) return st;
      // picked by hand: decided (its Run keeps it); from the words while typing: still undecided. Round 7: the open tab
      // stays (Prompt stays Prompt, a kind tab becomes the new kind's own tab) unless one is asked for
      const keep = view === "own" ? undefined : (view ?? (n.view === "prompt" ? "prompt" : undefined));
      const next = { ...shapeOf(n, kind, model), undecided: decided ? undefined : true, view: keep };
      return { ...st, nodes: st.nodes.map((x) => (x.id === id ? next : x)), wires: rewire(st.wires, next, st.nodes) };
    }, decided ? "new" : "none"); // the words switching it while typing are not steps of their own: ⌘Z takes the card away
  /** A wire's role switched from its input chip ("Shot 2 · start frame ▾"); an end frame needs a model that takes one. */
  const setWireRole = (id: string, label: string, kind: Flow) =>
    commit((st) => {
      const w = st.wires.find((x) => x.id === id);
      const to = w && st.nodes.find((x) => x.id === w.to);
      if (!w || !to) return st;
      let node = to;
      let role = label;
      if (label === "end_frame" && to.made && !(modelOf(to.made.model)?.refs ?? []).includes("end_frame")) {
        const m = MODELS.video.find((x) => (x.refs ?? []).includes("end_frame") && (x.refs ?? []).includes("start_frame") && !x.utility);
        if (m) node = { ...to, made: { ...to.made, model: m.id, params: cleanParams(m.id, to.made.params ?? {}) } };
        else {
          setError("This model takes no end frame: it goes in as a reference.");
          role = portsOf(to).find((p) => p.kind === "picture" && p.role !== "start_frame")?.role ?? "images";
        }
      }
      return { ...st, nodes: st.nodes.map((x) => (x.id === to.id ? node : x)), wires: st.wires.map((x) => (x.id === id ? { ...x, label: role, kind } : x)) };
    });
  /** Esc on an undecided node's untouched field: the card and its wire go, as if never made. */
  const dropUndecided = (id: string) => commit((st) => ({ ...st, nodes: st.nodes.filter((x) => x.id !== id), wires: st.wires.filter((w) => w.to !== id && w.from !== id) }), "none");
  /**
   * The shot's description, read once from its picture by Claude when a node needs it as text (it cannot take the
   * picture, or the words point at it) and it has none: saved as its `prompt`, so its Prompt tab shows it and it is reused.
   */
  const readShot = async (src: Node, onto: string, write = false): Promise<string> => {
    const have = deconstruct(src);
    const part = filmPart(src);
    if (have || !src.src || (src.type !== "image" && src.type !== "video")) return have;
    const working = (t: string | null) => window.dispatchEvent(new CustomEvent("shutta:working", { detail: { id: onto, text: t } }));
    working(write ? "Writing its prompt…" : "Reading the shot…");
    try {
      // a clip or a shot card: the frame its picture is (its still), held as a picture Claude can look at
      let picture = src.src;
      if (part) {
        const f = await fetch("/api/studio/freeze", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ src: part.film, t: stillOf(src) ?? part.from + 0.1 }) });
        const d = (await f.json()) as { src?: string; error?: string };
        if (!f.ok || !d.src) throw new Error(d.error ?? "Could not read its frame.");
        picture = d.src;
      }
      const what = part ? "This is a frame of a film shot. Describe the shot as a prompt a video generator could use to make it again: subject, action, framing, camera, light, colour, style." : "Describe this picture as a prompt a generator could use to make it again: subject, framing, light, colour, style.";
      const r = await fetch("/api/text-run", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ instruction: `${what} One paragraph, only the prompt.`, context: "", pictures: [picture] }) });
      const d = (await r.json()) as { text?: string; error?: string };
      const text = d.text?.trim() ?? "";
      if (!text && write) throw new Error(d.error ?? "Claude did not answer.");
      if (text) await patchNodes(new Set([src.id]), () => ({ prompt: text, ...(write ? { view: "prompt" as const } : {}) }));
      return text;
    } catch (err) {
      if (write) setError(String((err as Error).message ?? err));
      return "";
    } finally {
      working(null);
    }
  };
  const putNode = (n: Node, wire?: Omit<Wire, "id">) => {
    setNodes((all) => [...all, n]);
    const done = commit((s) => ({ ...s, nodes: [...s.nodes, n], wires: wire ? [...s.wires, { ...wire, id: uid("wire") }] : s.wires }));
    setSelected(new Set([n.id]));
    return done;
  };
  const addNode = (what: AddId, at: { x: number; y: number }, fromId?: string, prompt = "") => {
    if (locked) return;
    const from = fromId ? live.current.every.find((n) => n.id === fromId) : undefined;
    // a new node never lands on another card or in a section's flow: it moves right until it is clear
    const place = (w: number, h: number) => {
      // round 8: made from a card (a clip tool): right beside it (or its section), never scanned far away
      if (from) {
        let outer: Node = from;
        const every = live.current.every;
        for (let p = from.in ? every.find((x) => x.id === from.in) : undefined; p; p = p.in ? every.find((x) => x.id === p!.in) : undefined) outer = p;
        const room = live.current.nodes.filter((o) => o.page === from.page && (!o.in || o.type === "section"));
        const spot = freeSpot(room, { x: (outer.id === from.id ? from.x + from.w : outer.x + outer.w) + 80, y: from.y, w, h });
        return { x: Math.round(spot.x), y: Math.round(spot.y) };
      }
      const b = from ? { x: Math.round(at.x), y: Math.round(at.y - h / 2) } : { x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2) };
      const others = live.current.nodes.filter((n) => n.page === live.current.page && !hiddenOnBoard(n, live.current.nodes));
      for (let i = 0; i < 200; i++) {
        const hit = others.find((n) => n.x < b.x + w + 40 && b.x < n.x + n.w + 40 && n.y < b.y + h + 104 && b.y - 40 < n.y + n.h + footOf(n) + 40);
        if (!hit) break;
        b.x = Math.round(hit.x + hit.w + 80);
      }
      return b;
    };
    const madeNode = (kind: "image" | "video", modelId?: string) => {
      const m = modelOf(modelId) ?? modelOf(DEFAULT_MODEL[kind]);
      if (!m) return;
      const shape = m.params?.find((p) => p.name === "aspect_ratio");
      const want = String(shape?.default ?? (kind === "video" ? "16:9" : "1:1"));
      const aspect = want === "auto" || !/^\d+:\d+$/.test(want) ? (from && from.type !== "note" ? from.w / Math.max(1, from.h) : 16 / 9) : ratio(want);
      // the one card size for its shape (a breakdown's shots of that shape are the same size)
      const { w, h } = cardSize(aspect);
      const n: Node = { id: uid(kind === "video" ? "clip" : "picture"), type: kind === "video" ? "video" : "image", page: live.current.page, ...place(w, h), w, h, made: { prompt, model: m.id, kind, params: {}, refs: [] }, versions: [], shown: 0, ...(prompt ? { view: "prompt" as const } : {}) };
      const port = from ? roleOf(from, n, live.current.wires) : undefined;
      if (port && port.kind !== "text") n.made!.refs = [from!.id];
      const done = putNode(n, from && port ? { from: from.id, to: n.id, label: port.role, kind: FLOW_OF[port.kind] } : undefined);
      // a tool that needs no words (Upscale) starts at once: the node is there, wired, loading
      if (from && port && !prompt && modelOf(m.id)?.utility) void done.then(() => runMade(n, "one", ""));
    };
    const soundNode = (kind: "voice" | "effect" | "music") => {
      const n: Node = { id: uid("audio"), type: "audio", page: live.current.page, ...place(360, 110), w: 360, h: 110, say: { kind, text: prompt } };
      putNode(n, from && outputOf(from) === "text" ? { from: from.id, to: n.id, label: "text", kind: "text" } : undefined);
    };
    if (what.startsWith("model:")) {
      const id = what.slice(6);
      const m = modelOf(id);
      if (m) madeNode(m.kind, id);
    } else if (what === "image-gen" || what === "edit-picture") madeNode("image", DEFAULT_MODEL.image);
    else if (what === "video-gen") madeNode("video", DEFAULT_MODEL.video);
    else if (what === "upscale-picture") madeNode("image", firstModel("image", [...UTILITY.upscalePicture]));
    else if (what === "remove-bg") madeNode("image", firstModel("image", [...UTILITY.removeBackground]));
    else if (what === "edit-clip") madeNode("video", firstModel("video", [...UTILITY.editClip]));
    else if (what === "extend-clip") madeNode("video", firstModel("video", [...UTILITY.extendClip]));
    else if (what === "upscale-clip") madeNode("video", firstModel("video", [...UTILITY.upscaleClip]));
    else if (what === "speech") soundNode("voice");
    else if (what === "effect") soundNode("effect");
    else if (what === "music") soundNode("music");
    else if (what === "upload" || what === "document") fileInput.current?.click();
    else if (what === "note") add([{ type: "note", ...place(280, 140), w: 280, h: 140, text: "" }], true);
    else if (what === "text-node") {
      // a Text node: write in it, wire it into a picture or clip and it is their prompt
      const n: Node = { id: uid("text"), type: "note", page: live.current.page, ...place(320, 180), w: 320, h: 180, plain: true, text: "" };
      putNode(n);
    }
    else if (what === "section") add([{ type: "section", ...place(1200, 800), w: 1200, h: 800, title: "" }], true);
    else if (what === "link") add([{ type: "link", ...place(440, 56), w: 440, h: 56, url: "", text: "" }], true);
    else if (what === "colour") {
      const grey = ["#d9d4cc", "#3a3632", "#8c9a88", "#3f5677", "#a89f91"];
      const n = live.current.nodes.filter((x) => x.type === "swatch").length;
      add([{ type: "swatch", title: "", color: grey[n % grey.length], ...place(200, 140), w: 200, h: 140 }]);
    }
  };
  /** Open the Add node menu: at a point on screen (or above the + button), new nodes go to `world`. */
  const openAdd = (at: { x: number; y: number } | DOMRect, world?: { x: number; y: number }, from?: string) => {
    if (locked) return;
    setMenu(null);
    setAddMenu({ at, world: world ?? centre(), from });
  };
  /** Made nodes wired from this one: they run once it has its new version (Run from here). */
  const downstream = (id: string) => [...new Set(live.current.wires.filter((w) => w.from === id).map((w) => w.to))].filter((x) => {
    const n = live.current.every.find((k) => k.id === x);
    return !!n && isMade(n);
  });
  const afterRun = useRef(new Map<string, { at: number; next: string[] }>());
  /** A made sound (Speech, Sound effect, Music): made with ElevenLabs into this node. */
  const runSound = async (node: Node, typed: string, read = new Map<string, string>()) => {
    // what is wired in, in words: notes and Text nodes, a picture or clip as Claude read it, a sound by its own words
    const wired = live.current.wires
      .filter((w) => w.to === node.id && w.label === "text")
      .map((w) => live.current.every.find((n) => n.id === w.from))
      .map((n) => (n ? (n.text ?? read.get(n.id) ?? (n.made?.prompt || n.say?.text || n.prompt || deconstruct(n) || n.caption?.split("\n")[0])) : "") ?? "")
      .filter(Boolean);
    const text = [...wired, typed.trim()].filter(Boolean).join("\n\n");
    if (!text) return setError(node.say?.kind === "voice" ? "Type what to say first." : "Describe the sound first.");
    const say = { ...node.say!, text: typed.trim() || node.say!.text };
    await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, say, status: "running" as const, error: undefined } : n)) }));
    try {
      const r = await fetch(`/api/make-sound?board=${encodeURIComponent(board)}`, { method: "POST", body: JSON.stringify({ ...say, text }) });
      const d = (await r.json()) as { src?: string; error?: string };
      if (!r.ok || !d.src) throw new Error(d.error ?? "Could not make the sound");
      await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, src: d.src, status: undefined, error: undefined } : n)) }), "none");
    } catch (err) {
      await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, status: "error" as const, error: String((err as Error).message ?? err) } : n)) }), "none");
    }
  };
  /**
   * Run a made node from its prompt band: its own prompt after the text of notes wired into it, its wired pictures and
   * clips as references in their roles (the wire's label), through `startVersions` like every made picture.
   */
  const runMade = async (node: Node, how: RunHow, typed: string): Promise<void> => {
    if (locked) return;
    // round 7: the open tab is what Run makes; a guessed kind is kept from the first Run on
    if (node.undecided) {
      const kept = { ...node, undecided: undefined };
      await commit((st) => ({ ...st, nodes: st.nodes.map((x) => (x.id === node.id ? { ...x, undecided: undefined } : x)) }), "none");
      live.current = { ...live.current, every: live.current.every.map((x) => (x.id === node.id ? kept : x)) };
      return runMade(kept, how, typed);
    }
    // the shot's description goes along as text where the node cannot take its medium, or the words point at it
    const read = new Map<string, string>();
    for (const w of live.current.wires.filter((x) => x.to === node.id)) {
      const src = live.current.every.find((x) => x.id === w.from);
      // a sound wired in as words: its description, written by Claude first when it has none (round 6)
      if (src?.type === "audio" && (w.kind === "text" || w.label === "text")) {
        const d = src.say?.text?.trim() || src.prompt?.trim() || (await describeSound(src));
        if (d) read.set(src.id, d);
        continue;
      }
      if (!src || (src.type !== "image" && src.type !== "video")) continue;
      if (w.kind === "text" || POINTS_AT_SOURCE.test(typed)) {
        const d = await readShot(src, node.id);
        if (d) read.set(src.id, d);
        if (d && w.kind !== "text" && !typed.includes(d)) typed = `${typed}\n\nLike this: ${d}`;
      }
    }
    if (node.type === "audio") return void runSound(node, typed, read);
    if (!node.made) return;
    if (!setup?.key) return setKeyOpen(true);
    const all = live.current.every;
    const ws = live.current.wires.filter((w) => w.to === node.id);
    // text flows in from notes and Text nodes, and (round 4) from a made node's prompt or a real shot's deconstruction
    const notes = ws.filter((w) => w.label === "text" || w.kind === "text").map((w) => all.find((n) => n.id === w.from)).map((n) => n?.text ?? n?.url ?? (n?.made?.prompt || (n ? read.get(n.id) || deconstruct(n) || n.prompt || n.say?.text : "")) ?? "").filter(Boolean);
    const own = typed.trim();
    const prompt = [...notes, own].filter(Boolean).join("\n\n");
    if (!prompt && !modelOf(node.made.model)?.utility) return setError("Write what to make first, in the node's prompt.");
    const refs = ws
      .filter((w) => w.label !== "text" && w.kind !== "text")
      .map((w) => all.find((n) => n.id === w.from))
      .filter((n): n is Node => !!n && (n.type === "image" || n.type === "video" || n.type === "audio") && !!n.src)
      .map((n) => n.id);
    const recipe = { ...node.made, prompt: own, refs };
    const count = node.made.kind === "video" ? 1 : how === "four" ? 4 : 1;
    const start = node.versions?.length ?? 0;
    const used = ws.filter((w) => w.label).map((w) => `${w.from}:${w.label}`);
    const fresh = Array.from({ length: count }, (): Version => ({ status: "queued", job: { id: "", kind: node.made!.kind, started: Date.now() }, ...(used.length ? { from: used } : {}) }));
    await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, made: recipe, versions: [...(n.versions ?? []), ...fresh], shown: start } : n)) }));
    if (how === "here") afterRun.current.set(node.id, { at: start, next: downstream(node.id) });
    void startVersions(node.id, fresh.map((_, i) => start + i), recipe, prompt);
  };
  /**
   * A stem row dragged out of a Sound tab (round 4): on the board it becomes a sound node of just that stem (its
   * stretch of the film); onto another node's Sound tab it becomes that node's sound, a sound node beside it wired in.
   */
  const stemOut = (from: Node, stem: { name: string; src: string; from: number; to: number }, at: { x: number; y: number }, onto?: string) => {
    if (locked) return;
    const target = onto ? live.current.every.find((n) => n.id === onto) : undefined;
    const spot = target ? { x: target.x - 420 + 160, y: target.y + target.h / 2 } : toWorld(at.x, at.y);
    const n = { ...stemNode(stem, spot, live.current.page, uid("audio")), origin: from.id };
    void commit((st) => {
      // a Sound input takes one sound: a new one replaces the one before
      const wires = target ? [...st.wires.filter((w) => !(w.to === target.id && (w.kind === "sound" || /audio/.test(w.label ?? "")))), { id: uid("wire"), from: n.id, to: target.id, label: "audio", kind: "sound" as const }] : st.wires;
      const nodes = target ? st.nodes.map((x) => (x.id === target.id ? { ...x, view: "sound" as const } : x)) : st.nodes;
      return { ...st, nodes: [...nodes, n], wires };
    });
    setReceipt(target ? `${stem.name} is now its sound` : `${stem.name}: a sound of its own`);
  };
  /**
   * "Describe this sound" (round 5): a sound taken from a film gets a prompt written from what it is: its name, the
   * words said in it, what the shot it came from says about its sound, and the film's own sound study for that stretch.
   */
  const describeSound = async (node: Node): Promise<string | undefined> => {
    if (locked) return;
    const working = (text: string | null) => window.dispatchEvent(new CustomEvent("shutta:working", { detail: { id: node.id, text } }));
    const all = live.current.every;
    const origin = node.origin ? all.find((x) => x.id === node.origin) : undefined;
    const part = node.keep?.[0];
    const facts = origin?.shot ? ["sound", "voice", "words", "sounds", "what"].filter((k) => origin.shot![k] !== undefined).map((k) => `${k}: ${String(origin.shot![k])}`) : [];
    let study = "";
    try {
      const dir = node.src!.match(/^(.*?-studio)\//)?.[1];
      const m = !dir ? null : (await fetch(`/files/${dir}/manifest.json`).then((r) => (r.ok ? r.json() : null))) as { sounds?: { name: string; t: number; d: number; what?: string; prompt?: string }[] } | null;
      study = (m?.sounds ?? []).filter((x) => !part || (x.t < part.out && x.t + x.d > part.in)).map((x) => `${x.name}: ${x.prompt || x.what || ""}`).join("\n");
    } catch {
      /* no study: the facts alone */
    }
    const context = [`The sound is "${node.caption || "a sound"}"${part ? `, ${(part.out - part.in).toFixed(1)} s long` : ""}, taken from a film.`, ...facts, study].filter(Boolean).join("\n");
    working("Listening...");
    try {
      const r = await fetch("/api/text-run", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ instruction: "Write one prompt (one or two sentences) a sound generator could use to make this sound again. Only the prompt, nothing else.", context, pictures: [] }) });
      const d = (await r.json()) as { text?: string; error?: string };
      const text = d.text?.trim() || [node.caption, ...facts.map((f) => f.replace(/^\w+: /, ""))].filter(Boolean).join(". ");
      if (!text) throw new Error(d.error ?? "Nothing to go on for this sound.");
      await patchNodes(new Set([node.id]), () => ({ prompt: text, view: "prompt" as const }));
      return text;
    } catch (err) {
      setError(String((err as Error).message ?? err));
    } finally {
      working(null);
    }
  };
  /**
   * Round 6 (N9, N10): a tool whose result is a NEW node (Remove background, Separate layers, any picture tool on a
   * clip's still): the node is made at once beside the original, wired from it, with the loading state on it (the
   * original never shows one). Then the tool fills it: a file (`done`), several (`many`: one node each), a model run as
   * its first version (`model`), or it goes away again with the reason (`fail`).
   */
  const spawnFrom = (node: Node, note: string): Spawned => {
    const id = uid("picture");
    const all = live.current.nodes;
    let outer: Node = node;
    for (let p = node.in ? all.find((x) => x.id === node.in) : undefined; p; p = p.in ? all.find((x) => x.id === p!.in) : undefined) outer = p;
    const room = all.filter((o) => o.page === node.page && (!o.in || o.type === "section"));
    const spot = freeSpot(room, { x: (outer.id === node.id ? node.x + node.w : outer.x + outer.w) + 80, y: node.y, w: node.w, h: node.h });
    const pending: Node = { id, type: "image", page: node.page, x: Math.round(spot.x), y: Math.round(spot.y), w: node.w, h: node.h, status: "running", job: { id: "", kind: "image", started: Date.now() }, origin: node.id };
    const working = (text: string | null) => window.dispatchEvent(new CustomEvent("shutta:working", { detail: { id, text } }));
    const ready = commit((st) => ({ ...st, nodes: [...st.nodes, pending], wires: [...st.wires, { id: uid("wire"), from: node.id, to: id, label: "images", kind: "picture" as const }] })).then(() => window.setTimeout(() => working(`${note}...`), 30));
    // the new node may land off screen: move the view the least it takes to show it whole (not under an open Studio,
    // where the result shows in the Studio's own view and moving the board would send the film away)
    if (!studio && !edit) {
      const r = area.current?.getBoundingClientRect();
      const v = live.current.view;
      if (r) {
        const pad = 40;
        const sx = pending.x * v.k + v.x, sy = pending.y * v.k + v.y, sw = pending.w * v.k, sh = pending.h * v.k;
        let dx = 0, dy = 0;
        if (sx < pad) dx = pad - sx; else if (sx + sw > r.width - pad) dx = Math.max(pad - sx, r.width - pad - (sx + sw));
        if (sy < pad) dy = pad - sy; else if (sy + sh > r.height - pad) dy = Math.max(pad - sy, r.height - pad - (sy + sh));
        if (dx || dy) glide({ k: v.k, x: v.x + dx, y: v.y + dy });
      }
    }
    const sizeOf = (src: string) =>
      new Promise<{ w: number; h: number } | null>((ok) => {
        const img = new Image();
        img.onload = () => ok({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => ok(null);
        img.src = small(src, 320);
      });
    const fill = async (src: string, cutout?: boolean, extra?: Partial<Node>) => {
      const sz = await sizeOf(src);
      return (n: Node): Node => ({ ...n, src, status: undefined, job: undefined, ...(cutout ? { bg: "transparent" } : {}), ...(sz ? { h: Math.round((n.w * sz.h) / Math.max(1, sz.w)) } : {}), ...extra });
    };
    return {
      id,
      done: (src, cutout, extra) =>
        void ready.then(async () => {
          const f = await fill(src, cutout, extra);
          await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === id ? f(n) : n)) }), "none");
          working(null);
          setReceipt(`${note}: a picture beside it`);
        }),
      many: (srcs, cutout) =>
        void ready.then(async () => {
          const [first, ...rest] = srcs;
          const f = await fill(first, cutout);
          await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === id ? f(n) : n)) }), "none");
          working(null);
          if (rest.length) {
            const made: Node[] = rest.map((src, i) => ({ id: uid("layer"), type: "image", page: node.page, x: pending.x + (node.w + 40) * (i + 1), y: pending.y, w: node.w, h: node.h, src, origin: node.id, ...(cutout ? { bg: "transparent" } : {}) }));
            await commit((st) => ({ ...st, nodes: [...st.nodes, ...made], wires: [...st.wires, ...made.map((m) => ({ id: uid("wire"), from: node.id, to: m.id, label: "images", kind: "picture" as const }))] }));
          }
          setReceipt(`${srcs.length} layer${srcs.length === 1 ? "" : "s"} beside it`);
        }),
      model: (model, prompt, refs, local) =>
        void ready.then(async () => {
          working(null);
          if (!setup?.key) {
            await commit((st) => ({ ...st, nodes: st.nodes.filter((n) => n.id !== id), wires: st.wires.filter((w) => w.to !== id) }), "none");
            return setKeyOpen(true);
          }
          const recipe: NonNullable<Node["made"]> = { prompt, model, kind: "image", params: {}, refs: [], look: false };
          // round 7 (P3): a local AI edit (Retouch, Select) shows the original in the new node at once, only its masked
          // area shimmering, and only that area of the result lands on it (electron/retouch.mjs)
          const v: Version = { status: "queued", job: { id: "", kind: "image", started: Date.now() }, prompt: note, ...(local ? { composite: local } : {}) };
          await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === id ? { ...n, status: undefined, job: undefined, made: recipe, versions: [v], shown: 0, ...(local ? { src: local.base } : {}) } : n)) }), "none");
          const role = modelOf(model)?.refs?.[0] ?? "images";
          void startVersions(id, [0], recipe, prompt, refs.map((path) => ({ role, path })));
          setReceipt(`${note}: making it beside the original`);
        }),
      fail: (msg) =>
        void ready.then(async () => {
          working(null);
          await commit((st) => ({ ...st, nodes: st.nodes.filter((n) => n.id !== id), wires: st.wires.filter((w) => w.to !== id) }), "none");
          setError(msg);
        }),
    };
  };
  /**
   * A picture or clip tool's result (round 4, src/PictureTools.tsx): a new version of the node (the file it had stays
   * as the first version), a run on a model as a new version, new nodes beside it (Separate layers), a made node wired
   * from it (Animate, Edit, Extend, Upscale a clip), a cut-out, or the timeline.
   */
  const toolAct = async (node: Node, a: ToolAct) => {
    if (locked) return;
    const base = (n: Node): Version[] => (n.versions?.length ? n.versions : n.src ? [{ src: n.src, ...(n.generation ? { generation: n.generation } : {}) }] : []);
    const patchOne = (fn: (n: Node) => Partial<Node>, how?: "none") => commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, ...fn(n) } : n)) }), how);
    if (a.kind === "version") {
      await patchOne((n) => ({ versions: [...base(n), { src: a.src, prompt: a.note }], shown: base(n).length, src: a.src, generation: undefined }));
      return setReceipt(`${a.note}: a new version`);
    }
    if (a.kind === "model") {
      if (!setup?.key) return setKeyOpen(true);
      const role = modelOf(a.model)?.refs?.[0] ?? "images";
      const at = base(node).length;
      // a local edit (round 6) keeps the picture on screen while it runs; only its masked area shimmers
      await patchOne((n) => ({ versions: [...base(n), { status: "queued", job: { id: "", kind: "image", started: Date.now() }, prompt: a.note, ...(a.local ? { composite: a.local } : {}) }], ...(a.local ? { shown: n.shown ?? Math.max(0, base(n).length - 1) } : { shown: base(n).length }) }));
      void startVersions(node.id, [at], { prompt: a.prompt, model: a.model, kind: "image", params: {}, refs: [], look: false }, a.prompt, a.refs.map((path) => ({ role, path })));
      return setReceipt(`${a.note}: making a new version`);
    }
    if (a.kind === "layers") {
      const made: Node[] = a.srcs.map((src, i) => ({ id: uid("layer"), type: "image", page: node.page, x: node.x + (node.w + 40) * (i + 1), y: node.y, w: node.w, h: node.h, src, caption: `Layer ${i + 1}` }));
      await commit((st) => ({ ...st, nodes: [...st.nodes, ...made], wires: [...st.wires, ...made.map((m) => ({ id: uid("wire"), from: node.id, to: m.id }))] }));
      setSelected(new Set(made.map((m) => m.id)));
      return setReceipt(`${made.length} layer${made.length === 1 ? "" : "s"} beside it`);
    }
    if (a.kind === "add") return addNode(a.what, { x: node.x + node.w + 90, y: node.y + node.h / 2 }, node.id);
    if (a.kind === "edit-clip") return addNode(a.what, { x: node.x + node.w + 90, y: node.y + node.h / 2 }, node.id, a.prompt);
    if (a.kind === "download" || a.kind === "sound" || a.kind === "prompt") return tabAct(node, a);
    if (a.kind === "duplicate") return void window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD", key: "d", metaKey: true }));
    if (a.kind === "timeline") return void openStudio.current(node);
    if (a.kind === "replace") return replaceMedia(node);
    if (a.kind === "cutout") {
      const part = filmPart(node);
      if (!part) return;
      const working = (text: string | null) => window.dispatchEvent(new CustomEvent("shutta:working", { detail: { id: node.id, text } }));
      // on its Picture tab (round 5): its still, cut out, is a PICTURE node of its own, wired from this clip's picture;
      // round 6 (N9): the new node is there at once with the loading state on it, the clip never shows one
      if (a.still) {
        const h = spawnFrom(node, "Removing the background");
        try {
          const t = stillOf(node) ?? (node.type === "video" ? 0.1 : part.from);
          const r = await fetch("/api/lift", { method: "POST", body: JSON.stringify({ board, src: part.film, t }) });
          const d = (await r.json()) as { srcs?: string[]; error?: string };
          if (!r.ok || !d.srcs?.[0]) throw new Error(d.error ?? "No subject found.");
          h.done(d.srcs[0], true);
        } catch (err) {
          h.fail(String((err as Error).message ?? err));
        }
        return;
      }
      setReceipt("Cutting out the people...");
      working("Cutting out...");
      try {
        const dur = Number.isFinite(part.to) ? part.to - part.from : Number(node.duration ?? 0);
        const r = await fetch("/api/studio/cutout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ board, film: part.film, in: part.from, dur }) });
        const d = (await r.json()) as { src?: string; error?: string };
        if (!r.ok || !d.src) throw new Error(d.error ?? "Could not cut it out.");
        if (node.type === "video") await patchOne((n) => ({ versions: [...base(n), { src: d.src, prompt: "Background removed" }], shown: base(n).length, src: d.src }));
        else {
          const spot = freeSpot(live.current.nodes.filter((o) => o.page === node.page && (!o.in || o.type === "section")), { x: node.x + node.w + 60, y: node.y, w: node.w, h: node.h });
          const n: Node = { id: uid("clip"), type: "video", page: node.page, x: spot.x, y: spot.y, w: node.w, h: node.h, src: d.src, duration: dur, origin: node.id };
          await commit((st) => ({ ...st, nodes: [...st.nodes, n], wires: [...st.wires, { id: uid("wire"), from: node.id, to: n.id, label: "reference_videos", kind: "clip" as const }] }));
        }
        setReceipt(node.type === "video" ? "Cut out: a new version" : "Cut out: a clip beside it");
      } catch (err) {
        setError(String((err as Error).message ?? err));
      } finally {
        working(null);
      }
    }
  };
  /**
   * The toolbar's tools that follow the open tab (round 5, B21): Download what the tab shows, the Sound tab's tools
   * and the Prompt tab's.
   */
  const tabAct = async (node: Node, a: Extract<ToolAct, { kind: "download" | "sound" | "prompt" }>) => {
    const tab = node.view ?? firstTab(node);
    const part = filmPart(node);
    const name = (node.name || node.caption?.split("\n")[0] || kindName(node)).replace(/ · .*/, "");
    const text = (node.made ? node.made.prompt : node.say ? node.say.text : node.type === "audio" ? node.prompt : deconstruct(node)) ?? "";
    const piece = async (body: Record<string, unknown>) => {
      const r = await fetch("/api/piece", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ name, ...body }) });
      const d = (await r.json()) as { path?: string; error?: string };
      if (!r.ok || !d.path) return setError(d.error ?? "Could not save it.");
      setReceipt(`Saved to Downloads: ${d.path.split("/").pop()}`);
    };
    if (a.kind === "download") {
      if (tab === "prompt") return text.trim() ? piece({ as: "text", text }) : setError("No text in this yet.");
      if (tab === "picture") return part ? piece({ as: "picture", src: part.film, from: stillOf(node) ?? part.from }) : node.src ? piece({ as: "picture", src: node.src }) : undefined;
      if (tab === "clip") return part ? piece({ as: "clip", src: part.film, from: part.from, ...(Number.isFinite(part.to) ? { to: part.to } : {}) }) : undefined;
      if (node.type === "audio" && node.src) return piece({ as: "sound", src: node.src, from: node.keep?.[0]?.in ?? 0, ...(node.keep?.[0] ? { to: node.keep[0].out } : {}) });
      return part ? piece({ as: "sound", src: part.film, from: part.from, ...(Number.isFinite(part.to) ? { to: part.to } : {}) }) : undefined;
    }
    if (a.kind === "prompt") {
      if (a.what === "copy") return void copyText(text).then(() => setReceipt("Copied"));
      if (a.what === "picture" || a.what === "clip") return addNode(a.what === "picture" ? "image-gen" : "video-gen", { x: node.x + node.w + 240, y: node.y + node.h / 2 }, undefined, text);
      if (!text.trim()) return setError("No text to rewrite yet.");
      const working = (t: string | null) => window.dispatchEvent(new CustomEvent("shutta:working", { detail: { id: node.id, text: t } }));
      working("Rewriting...");
      try {
        const r = await fetch("/api/text-run", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ instruction: "Rewrite this prompt so a generator gets it right: clearer, concrete, the same intent. Only the prompt, nothing else.", context: text, pictures: [] }) });
        const d = (await r.json()) as { text?: string; error?: string };
        if (!r.ok || !d.text?.trim()) throw new Error(d.error ?? "Claude did not answer.");
        const t = d.text.trim();
        await patchNodes(new Set([node.id]), (n) => (n.made ? { made: { ...n.made, prompt: t } } : n.say ? { say: { ...n.say, text: t } } : { prompt: t }));
      } catch (err) {
        setError(String((err as Error).message ?? err));
      } finally {
        working(null);
      }
      return;
    }
    if (a.what === "describe") return describeSound(node);
    if (a.what === "like") {
      const said = node.prompt || (typeof node.shot?.sound === "string" ? node.shot.sound : "") || node.caption?.split("\n")[0] || "";
      return addNode("effect", { x: node.x + node.w + 90, y: node.y + node.h / 2 }, node.id, said);
    }
    if (a.what === "isolate") {
      setReceipt("In the timeline: select the sound clip, then Isolate this sound");
      return void openStudio.current(node);
    }
    // split: a sound node for each of its film's stems, over this card's stretch, in a row under it
    if (!part) return;
    const dir = part.film.replace(/\.[^./]+$/, "") + "-studio";
    const m = (await fetch(`/files/${dir}/manifest.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { stems?: { id: string; label: string; src: string; silent?: boolean }[] } | null;
    const stems = (m?.stems ?? []).filter((x) => !x.silent);
    if (!stems.length) return setError("No parts measured for this film yet: open it in the timeline once.");
    const to = Number.isFinite(part.to) ? part.to : part.from + 600;
    const made = stems.map((x, i) => ({ ...stemNode({ name: x.label, src: `${dir}/${x.src}`, from: part.from, to }, { x: node.x + 160 + (i % 3) * 340, y: node.y + node.h + 90 + Math.floor(i / 3) * 100 }, node.page ?? live.current.page, uid("audio")), origin: node.id }));
    await commit((st) => ({ ...st, nodes: [...st.nodes, ...made] }));
    setSelected(new Set(made.map((x) => x.id)));
    setReceipt(`${made.length} parts under it`);
  };
  // Separate layers (round 7, P4, src/LayeredPicture.tsx): a layer dragged out of its layered node is a PNG picture of
  // its own where it was let go, wired from the node; the layer hides in the node (⌥ keeps it). One step for ⌘Z.
  useEffect(() => {
    const out = (e: Event) => {
      const d = (e as CustomEvent).detail as { id: string; layer: string; left: number; top: number; width: number; height: number; copy?: boolean };
      const from = live.current.nodes.find((n) => n.id === d.id);
      const it = from?.layers?.items.find((x) => x.id === d.layer);
      const r = area.current?.getBoundingClientRect();
      if (!from || !it || !r || locked) return;
      const v = live.current.view;
      const made: Node = { id: uid("layer"), type: "image", page: from.page, x: Math.round((d.left - r.left - v.x) / v.k), y: Math.round((d.top - r.top - v.y) / v.k), w: Math.max(20, Math.round(d.width / v.k)), h: Math.max(20, Math.round(d.height / v.k)), src: it.src, bg: "transparent", origin: from.id };
      void commit((st) => ({
        ...st,
        nodes: [...st.nodes.map((n) => (n.id === from.id && n.layers && !d.copy ? { ...n, layers: { ...n.layers, items: n.layers.items.map((x) => (x.id === it.id ? { ...x, off: true } : x)) } } : n)), made],
        wires: [...st.wires, { id: uid("wire"), from: from.id, to: made.id, label: "images", kind: "picture" as const }],
      })).then(() => setSelected(new Set([made.id])));
    };
    window.addEventListener("shutta:layer-out", out);
    return () => window.removeEventListener("shutta:layer-out", out);
  });
  // a tool at work shows on the card at once (round 5): a shimmer and what it does, until it is done
  const toolsFor =(n: Node): ToolsApi => ({ board, run: (a) => void toolAct(n, a), busy: (t) => window.dispatchEvent(new CustomEvent("shutta:working", { detail: { id: n.id, text: t } })), fail: (t) => setError(t), spawn: (note) => spawnFrom(n, note) });
  /** A Text node's Run: Claude answers its instruction (with what is wired in as context) into the node. */
  const runText = async (node: Node, instruction: string) => {
    if (locked) return;
    const { context, pictures } = textContext(node, live.current.wires, live.current.every);
    await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, ask: instruction, asking: true } : n)) }), "none");
    try {
      const r = await fetch("/api/text-run", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ instruction: plainMentions(instruction, new Map(live.current.every.map((x) => [x.id, x]))), context, pictures }) });
      const d = (await r.json()) as { text?: string; error?: string };
      if (!r.ok || !d.text) throw new Error(d.error ?? "Claude did not answer.");
      await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, ask: instruction, asking: undefined, text: d.text } : n)) }));
    } catch (err) {
      await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.id === node.id ? { ...n, asking: undefined } : n)) }), "none");
      setError(String((err as Error).message ?? err));
    }
  };
  /**
   * Remake a real picture or clip (its tabs got new inputs): a made node beside it, from it (as its start frame or
   * reference) and from what was wired into it, with its deconstruction prompt; the wires move over and it runs.
   */
  const remakeNode = async (node: Node, kind: "image" | "video") => {
    if (locked || node.made) return;
    if (!setup?.key) return setKeyOpen(true);
    const m = modelOf(DEFAULT_MODEL[kind]);
    if (!m) return setError("No model for that is open on this key.");
    const all = live.current.every;
    const ins = live.current.wires.filter((w) => w.to === node.id && w.label);
    const size = cardSize(node.w / Math.max(1, node.h));
    // beside it, outside its sections (a film's section would take the new picture into its cut)
    let outer: Node = node;
    for (let p = node.in ? all.find((x) => x.id === node.in) : undefined; p; p = p.in ? all.find((x) => x.id === p!.in) : undefined) outer = p;
    const at = freeSpot(live.current.nodes.filter((n) => n.page === node.page && (!n.in || n.type === "section")), { x: outer.x + outer.w + 80, y: node.y, ...size });
    const n: Node = { id: uid(kind === "video" ? "clip" : "picture"), type: kind === "video" ? "video" : "image", page: node.page, x: Math.round(at.x), y: Math.round(at.y), ...size, made: { prompt: deconstruct(node, kind), model: m.id, kind, params: {}, refs: [] }, versions: [], shown: 0 };
    const wires: Wire[] = [];
    // round 6: the same rules as a wire let go on the new node (src/ports.ts wireRule): itself as its picture or clip,
    // then each input as what it carried (an end frame stays the end frame where the model takes one)
    const own = node.src ? wireRule({ ...node, view: undefined }, n, wires) : undefined;
    if (own && !refused(own)) wires.push({ id: uid("wire"), from: node.id, to: n.id, label: own.label, kind: own.kind });
    for (const w of ins) {
      const from = all.find((x) => x.id === w.from);
      if (!from) continue;
      const flow = flowOf(w, from);
      const as: Node = { ...from, view: flow === "text" ? "prompt" : flow === "sound" ? "sound" : flow === "picture" && filmPart(from) ? "picture" : undefined };
      const r = wireRule(as, n, wires, { role: w.label && portsOf(n).some((p) => p.role === w.label) ? w.label : undefined });
      if (!refused(r)) wires.push({ id: uid("wire"), from: from.id, to: n.id, label: r.label, kind: r.kind });
    }
    const moved = new Set(ins.map((w) => w.id));
    await commit((st) => ({ ...st, nodes: [...st.nodes, n], wires: [...st.wires.filter((w) => !moved.has(w.id)), ...wires] }));
    setSelected(new Set([n.id]));
    // the inputs as runMade reads them, before the board has drawn the new wires
    const texts = wires.filter((w) => w.label === "text").map((w) => all.find((x) => x.id === w.from)).map((x) => (x ? (x.text ?? x.url ?? (x.made?.prompt || x.say?.text || deconstruct(x))) : "") ?? "").filter(Boolean);
    const refs = wires.filter((w) => w.label !== "text").map((w) => w.from);
    const recipe = { ...n.made!, refs };
    const v: Version = { status: "queued", job: { id: "", kind, started: Date.now() }, from: wires.map((w) => `${w.from}:${w.label}`) };
    await commit((st) => ({ ...st, nodes: st.nodes.map((x) => (x.id === n.id ? { ...x, made: recipe, versions: [v], shown: 0 } : x)) }), "none");
    live.current = { ...live.current, wires: [...live.current.wires.filter((w) => !moved.has(w.id)), ...wires] };
    void startVersions(n.id, [0], recipe, [...texts, recipe.prompt].filter(Boolean).join("\n\n"));
  };
  // Run from here: when a node's new version is in, what is wired from it runs next (and so on down the line).
  useEffect(() => {
    for (const [id, wait] of [...afterRun.current]) {
      const n = nodes.find((x) => x.id === id);
      const v = n?.versions?.[wait.at];
      if (!n || v?.status === "error") afterRun.current.delete(id);
      else if (v?.src && n.src) {
        afterRun.current.delete(id);
        for (const next of wait.next) {
          const k = nodes.find((x) => x.id === next);
          if (k) void runMade(k, "here", k.made?.prompt ?? k.say?.text ?? "");
        }
      }
    }
  }, [nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A made node's model or one of its settings, from its toolbar; a node with nothing made yet takes the new shape. */
  const setMadeModel = (node: Node, id: string) =>
    void patchNodes(new Set([node.id]), (n) => (n.made ? { made: { ...n.made, model: id, params: cleanParams(id, n.made.params ?? {}) } } : {}));
  const setMadeParam = (node: Node, name: string, value: string | number | boolean) =>
    void patchNodes(new Set([node.id]), (n) => {
      if (!n.made) return {};
      const params = cleanParams(n.made.model, { ...(n.made.params ?? {}), [name]: value });
      const reshape = name === "aspect_ratio" && !n.src && /^\d+:\d+$/.test(String(value));
      return { made: { ...n.made, params }, ...(reshape ? { w: Math.round(Math.min(900, Math.max(160, n.h * ratio(value)))) } : {}) };
    });
  /** Replace a picture or clip's file with one from this Mac (the card keeps its place and width). */
  const replaceMedia = (node: Node) => {
    const pick = document.createElement("input");
    pick.type = "file";
    pick.accept = node.type === "video" ? "video/*" : "image/*";
    pick.onchange = async () => {
      const f = pick.files?.[0];
      if (!f) return;
      const [path, size] = await Promise.all([upload(f, board), mediaSize(f)]);
      if (size.look) setInstant(path, size.look);
      void patchNodes(new Set([node.id]), (n) => ({ src: path, h: Math.round((n.w * size.h) / Math.max(1, size.w)), generation: undefined }));
    };
    pick.click();
  };

  /** Run a card: placeholders right away, then the takes fill in as ElevenLabs finishes them. */
  const runCard = async (cardOrId: Node | string) => {
    const card = typeof cardOrId === "string" ? live.current.every.find((n) => n.id === cardOrId) : cardOrId;
    if (!card || locked) return;
    if (!setup?.key) return setKeyOpen(true);
    if (!card.text?.trim()) return setError("Write a prompt first: in the bar below, or ask Claude.");
    const m = modelOf(card.model) ?? modelOf(DEFAULT_MODEL.image)!;
    const kind = m.kind;
    const params = cleanParams(m.id, card.params ?? {});
    const aspect = ratio(params.aspect_ratio ?? m.params?.find((p) => p.name === "aspect_ratio")?.default ?? (kind === "video" ? "16:9" : "1:1"));
    const count = kind === "video" ? Math.min(2, card.count ?? 1) : Math.min(4, card.count ?? 4);
    const all = live.current.every;
    const byId = new Map(all.map((n) => [n.id, n]));
    const { refs } = refsOf(card, live.current.wires, byId, named);
    const runId = uid("run");
    const takes = placeRun({ ...card, model: m.id, params }, takesFor(card.id, all), count, aspect, kind, runId, card.page ?? pageId);
    await commit((st) => ({
      ...st,
      nodes: fitSections([...st.nodes.map((n) => (n.id === card.id ? { ...n, model: m.id, kind, params } : n)), ...takes], card.in ? [card.in] : []),
    }));
    const mine = new Set(takes.map((t) => t.id));
    try {
      const r = await fetch("/api/generate", { method: "POST", body: JSON.stringify({ kind, model_id: m.id, prompt: card.text, params, refs, count, price: priceKey(m.id, params) }) });
      const d = (await r.json()) as { jobs?: { id: string; kind: "image" | "video" }[]; error?: string; code?: string };
      if (!r.ok || !d.jobs) throw Object.assign(new Error(d.error ?? "Could not start the run"), { code: d.code });
      const jobs = d.jobs;
      await commit(
        (st) => ({
          ...st,
          nodes: st.nodes.flatMap((n) => {
            if (!mine.has(n.id)) return [n];
            const job = jobs[takes.findIndex((t) => t.id === n.id)];
            return job ? [{ ...n, status: "running" as const, job: { id: job.id, kind: job.kind, started: n.job?.started ?? Date.now() } }] : [];
          }),
        }),
        "none",
      );
    } catch (err) {
      if ((err as { code?: string }).code === "key") setKeyOpen(true);
      else void loadAccepted();
      const message = String((err as Error).message ?? err);
      await commit((st) => ({ ...st, nodes: st.nodes.map((n) => (mine.has(n.id) ? { ...n, status: "error" as const, error: message, job: undefined } : n)) }), "none");
    }
  };

  // Takes that never started (the app closed while starting them) are marked, not left spinning.
  useEffect(() => {
    const timer = setInterval(() => {
      const all = live.current.every;
      const stale = all.filter((n) => n.status === "queued" && !n.job?.id && n.job?.started && Date.now() - n.job.started > 120000);
      if (stale.length) {
        const ids = new Set(stale.map((n) => n.id));
        void commit((st) => ({ ...st, nodes: st.nodes.map((n) => (ids.has(n.id) && n.status === "queued" ? { ...n, status: "error" as const, error: "This take stopped before it started. It may still have been charged.", job: undefined } : n)) }), "none");
      }
      // A version that never got a job (the app closed while it started) is marked, not left spinning.
      const stuck = all.filter((n) => n.versions?.some((v) => v.status === "queued" && !v.job?.id && v.job?.started && Date.now() - v.job.started > 120000));
      if (stuck.length) {
        const ids = new Set(stuck.map((n) => n.id));
        void commit((st) => ({ ...st, nodes: st.nodes.map((n) => (ids.has(n.id) ? { ...n, versions: n.versions!.map((v) => (v.status === "queued" && !v.job?.id ? { ...v, status: "error" as const, error: "This version stopped before it started. It may still have been charged.", job: undefined } : v)) } : n)) }), "none");
      }
      // Running takes are followed by the app's background process (electron/follow.mjs), on every board, so
      // they finish whatever this window shows; their results arrive here as file changes.
    }, 2500);
    return () => clearInterval(timer);
  }, [board, commit]);

  /** Put Claude's cards on the board in one step (⌘Z takes it back), then run the image ones if allowed. */
  const applyCards = async (cards: CardProposal[], pointedAt?: Node) => {
    const all = live.current.every;
    const byId = new Map(all.map((n) => [n.id, n]));
    const made: Node[] = [];
    const patches = new Map<string, Partial<Node>>();
    const links: Wire[] = [];
    const grow = new Set<string>();
    const out: CardProposal[] = [];
    for (const c of cards) {
      const m = modelOf(c.model) ?? modelOf(c.kind === "video" ? DEFAULT_MODEL.video : DEFAULT_MODEL.image)!;
      const fields: Partial<Node> = {
        text: String(c.prompt ?? "").trim(),
        model: m.id,
        kind: m.kind,
        params: cleanParams(m.id, c.params ?? {}),
        count: m.kind === "video" ? 1 : Math.max(1, Math.min(4, Number(c.count) || 4)),
        ...(c.title ? { caption: c.title } : {}),
      };
      let card = c.card ? byId.get(c.card) : undefined;
      if (card && card.type !== "generate") card = undefined;
      if (card) patches.set(card.id, fields);
      else {
        let section = c.target ? byId.get(c.target) : undefined;
        if (section && section.type !== "section") section = sectionOfNode(section);
        section ??= sectionOfNode(pointedAt);
        if (section) {
          const inside = [...all, ...made].filter((n) => n.in === section!.id);
          const y = inside.length ? Math.max(...inside.map((n) => n.y + n.h)) + 60 : section.y + 60;
          card = { id: uid("generate"), type: "generate", page: section.page ?? pageId, in: section.id, x: section.x + 40, y, w: 320, h: 220, status: "idle", ...fields } as Node;
          grow.add(section.id);
        } else {
          // Nothing says where: the card goes where you are looking, in the nearest free space (room for its takes).
          const c0 = centre();
          const busy = [...live.current.nodes, ...made].filter((n) => n.type !== "section" || n.w * n.h < 4e6);
          const spot = freeSpot(busy, { x: c0.x - 400, y: c0.y - 160, w: 1240, h: 420 });
          card = { id: uid("generate"), type: "generate", page: pageId, x: Math.round(spot.x), y: Math.round(spot.y), w: 320, h: 220, status: "idle", ...fields } as Node;
        }
        made.push(card);
      }
      for (const r of [...(c.refs ?? []), ...(c.from ? [{ id: c.from, role: m.kind === "video" ? "start_frame" : "images" }] : [])]) {
        const ref = byId.get(r.id);
        if (!ref || (ref.type !== "image" && ref.type !== "video")) continue;
        if (live.current.wires.some((w) => w.from === ref.id && w.to === card!.id) || links.some((w) => w.from === ref.id && w.to === card!.id)) continue;
        links.push({ id: uid("wire"), from: ref.id, to: card.id, ...(r.role && r.role !== "images" ? { label: r.role } : {}) });
      }
      out.push({ ...c, card: card.id, model: m.id, kind: m.kind });
    }
    await commit((st) => {
      const list = [...st.nodes.map((n) => (patches.has(n.id) ? { ...n, ...patches.get(n.id) } : n)), ...made];
      return { ...st, nodes: fitSections(list, [...grow]), wires: [...st.wires, ...links] };
    });
    return out;
  };

  /** Claude's changes to the board (notes, sections, names, picks, removals): one step, so ⌘Z takes them all back. */
  /**
   * Apply what Claude changes on the board, in one step (⌘Z takes it all back). Claude can do what the user can: add,
   * edit, move, resize, move to another page or into a section, copy, delete, wire, and manage pages. Nodes on a
   * locked page stay as they are, unless the same answer unlocks that page.
   */
  const applyEdits = async (edits: BoardEdits, pointedAt?: Node) => {
    const all = live.current.every;
    const byId = new Map(all.map((n) => [n.id, n]));
    const refs = new Map<string, string>(); // names Claude gave new nodes in this answer -> their ids
    const idOf = (x?: string) => (x ? (refs.get(x) ?? x) : undefined);
    const pagesNow: Page[] = pages;
    const unlocked = new Set((edits.pages?.lock ?? []).filter((l) => l && !l.locked).map((l) => l.id));
    const frozen = (page?: string) => !!page && !unlocked.has(page) && !!pagesNow.find((p) => p.id === page)?.locked;


    // Pages first, so new nodes can go onto new pages.
    let nextPages: Page[] | undefined;
    const pageOps = edits.pages;
    if (pageOps && (pageOps.add?.length || pageOps.rename?.length || pageOps.lock?.length || pageOps.remove?.length || pageOps.order?.length)) {
      let list = [...pagesNow];
      for (const p of pageOps.add ?? []) {
        if (!p?.name) continue;
        const id = `page-${crypto.randomUUID().slice(0, 6)}`;
        if (p.ref) refs.set(p.ref, id);
        list.push({ id, name: String(p.name).slice(0, 60), ...(p.locked ? { locked: true } : {}) });
      }
      for (const r of pageOps.rename ?? []) list = list.map((p) => (p.id === idOf(r.id) && r.name ? { ...p, name: String(r.name).slice(0, 60) } : p));
      for (const l of pageOps.lock ?? []) list = list.map((p) => (p.id === idOf(l.id) ? { ...p, locked: !!l.locked || undefined } : p));
      const gone = new Set((pageOps.remove ?? []).map((id) => idOf(id)!));
      if (gone.size && list.some((p) => !gone.has(p.id))) list = list.filter((p) => !gone.has(p.id));
      if (pageOps.order?.length) {
        const order = pageOps.order.map((id) => idOf(id));
        list = [...order.map((id) => list.find((p) => p.id === id)).filter((p): p is Page => !!p), ...list.filter((p) => !order.includes(p.id))];
      }
      nextPages = list;
    }
    const pagesAfter = nextPages ?? pagesNow;
    const pageExists = (id?: string) => !!id && pagesAfter.some((p) => p.id === id);
    const goneP = new Set(pagesNow.filter((p) => !pagesAfter.some((q) => q.id === p.id)).map((p) => p.id));

    // Deleting a section deletes what is in it, as it looks on the board.
    const remove = withChildren(new Set((edits.remove ?? []).map((id) => idOf(id)!).filter((id) => byId.has(id) && !frozen(byId.get(id)!.page))), all);
    for (const n of all) if (n.page && goneP.has(n.page)) remove.add(n.id);

    const allowed = ["title", "text", "caption", "name", "beat", "seconds", "liked", "skipped", "pick", "prompt", "cast", "url", "size", "src"] as const;
    const updates = new Map<string, Partial<Node>>();
    const patch = (id: string, p: Partial<Node>) => updates.set(id, { ...(updates.get(id) ?? {}), ...p });
    const made: Node[] = [];
    const c0 = centre();

    // Pictures and clips from the web (a Cosmos shot, any picture link) are downloaded into the project first, then
    // placed like any other picture. A Cosmos shot comes as it is on Cosmos (moving ones as clips), with its link.
    const remote = (edits.add ?? []).filter((a) => a && (a.type === "image" || a.type === "video") && a.src && !/^(media|public)\//.test(a.src));
    if (remote.length) {
      setReceipt(`Bringing ${remote.length} ${remote.length === 1 ? "picture" : "pictures"} onto the board…`);
      const cosmosOf = (a: (typeof remote)[number]) => [a.url, a.caption, a.text, a.src].map((s) => s?.match(/cosmos\.so\/e\/(\d+)/)?.[1]).find(Boolean);
      const r = await fetch(`/api/bring-media?board=${encodeURIComponent(board)}`, { method: "POST", body: JSON.stringify({ items: remote.map((a) => ({ link: a.src, cosmos: cosmosOf(a), url: a.url })) }) }).catch(() => null);
      const got = ((await r?.json().catch(() => [])) ?? []) as { src?: string; kind?: "image" | "video"; w?: number; h?: number; url?: string | null }[];
      remote.forEach((a, i) => {
        const g = got[i];
        if (!g?.src) return;
        a.src = g.src;
        a.type = g.kind ?? a.type;
        if (g.url) a.url = g.url;
        // Keep the width Claude chose and take the height from the picture itself.
        if (g.w && g.h) {
          const w = a.w ?? Math.round((320 * g.w) / g.h);
          a.w = w;
          a.h = Math.round((w * g.h) / g.w);
        }
      });
      const missed = remote.filter((a) => !/^(media|public)\//.test(a.src ?? "")).length;
      if (missed) setReceipt(`${missed} of ${remote.length} pictures could not be downloaded.`);
    }

    // New things: notes, sections, text, links, and pictures or clips from files in the data folder.
    const looseShots = (edits.add ?? []).filter((a) => a.type === "section" && !a.target && a.x === undefined);
    const rowStart = looseShots.length ? freeSpot(live.current.nodes.filter((n) => n.type !== "section"), { x: c0.x - 200, y: c0.y - 300, w: looseShots.length * 460, h: 640 }) : { x: 0, y: 0 };
    let shotAt = 0;
    for (const a of edits.add ?? []) {
      if (!a || !["note", "section", "text", "link", "image", "video"].includes(a.type)) continue;
      if ((a.type === "image" || a.type === "video") && !(a.src && /^(media|public)\//.test(a.src))) continue;
      const target = a.target ? (byId.get(idOf(a.target)!) ?? made.find((m) => m.id === idOf(a.target))) : undefined;
      const section = target ?? (a.type === "section" || a.x !== undefined ? undefined : sectionOfNode(pointedAt));
      const page = pageExists(idOf(a.page)) ? idOf(a.page)! : (section?.page ?? pageId);
      if (frozen(page)) continue;
      const inside = section ? [...all, ...made].filter((n) => n.in === section.id) : [];
      const dw = a.type === "note" ? 320 : a.type === "section" ? 400 : a.type === "text" ? 480 : a.type === "link" ? 320 : 320;
      const dh = a.type === "note" ? 160 : a.type === "section" ? 600 : a.type === "text" ? 48 : a.type === "link" ? 120 : 320;
      let x = a.x ?? (section ? section.x + 40 : Math.round(c0.x));
      let y = a.y ?? (section ? (inside.length ? Math.max(...inside.map((n) => n.y + n.h)) + 40 : section.y + 60) : Math.round(c0.y + made.length * 200));
      if (a.type === "section" && !section && a.x === undefined) {
        x = Math.round(rowStart.x + shotAt * 460);
        y = Math.round(rowStart.y);
        shotAt++;
      }
      const id = uid(a.type);
      if (a.ref) refs.set(a.ref, id);
      const base = { id, page, ...(section ? { in: section.id } : {}), x: Math.round(x), y: Math.round(y), w: Math.round(a.w ?? dw), h: Math.round(a.h ?? dh) };
      if (a.type === "section") {
        made.push({ ...base, type: "section", title: a.title ?? "", ...(a.beat && beats.includes(a.beat) ? { beat: a.beat } : {}), ...(a.seconds ? { seconds: a.seconds } : {}) });
        if (a.text) made.push({ id: uid("note"), type: "note", page, in: id, x: base.x + 40, y: base.y + 60, w: 320, h: 180, text: a.text });
      } else if (a.type === "link") made.push({ ...base, type: "link", url: a.url ?? "", text: a.text ?? a.title ?? "" });
      else if (a.type === "image" || a.type === "video") made.push({ ...base, type: a.type, src: a.src, ...(a.url ? { url: a.url } : {}), ...(a.caption ? { caption: a.caption } : {}), ...(a.name ? { name: a.name } : {}) });
      else made.push({ ...base, type: a.type, text: a.text ?? a.title ?? "", ...(a.type === "text" ? { size: a.size ?? 32 } : {}) });
    }
    const madeById = new Map(made.map((n) => [n.id, n]));

    // Changes to what is there: words, facts, and where things are (a section moves with what is in it).
    for (const u of edits.update ?? []) {
      const id = idOf(u?.id);
      const n = id ? byId.get(id) : undefined;
      if (!n || remove.has(n.id) || frozen(n.page)) continue;
      const p: Partial<Node> = {};
      for (const k of allowed) if (k in u) (p as Record<string, unknown>)[k] = (u as Record<string, unknown>)[k];
      if (p.beat && !beats.includes(p.beat)) delete p.beat;
      if (p.src && !/^(media|public)\//.test(p.src)) delete p.src;
      // The movement prompt: Claude sends it as words; on a made picture it keeps where it came from.
      // A picture's edits (the picture editor's rows): Claude sends the whole stack, cleaned and marked as its own.
      if (Array.isArray(u.edits) && n.type === "image") {
        const next = cleanEdits(u.edits, n.edits, "claude");
        p.edits = next.length ? next : undefined;
      }
      if (typeof u.motion === "string") p.motion = u.motion.trim() ? { ...(n.motion ?? {}), text: u.motion.trim() } : undefined;
      // Shot facts: merged into what is there, marked as Claude's until the user accepts them. Where a shot sits in its
      // film (start, seconds) and the measured words and loudness are never Claude's to change.
      if (u.shot && typeof u.shot === "object") {
        const clean = Object.fromEntries(Object.entries(u.shot).filter(([k, v]) => ![...["start", "seconds", "words", "level", "sounds"], ...STUDY_KEYS].includes(k) && (typeof v === "string" || typeof v === "number"))) as Record<string, string | number>;
        p.shot = { ...(n.shot ?? {}), ...clean };
        p.factsBy = "claude";
      }
      for (const k of ["w", "h"] as const) if (typeof u[k] === "number" && u[k]! > 4) p[k] = Math.round(u[k]!);
      // Where it goes: into a section (below what is there), to a position, or onto another page.
      let nx = typeof u.x === "number" ? Math.round(u.x) : n.x;
      let ny = typeof u.y === "number" ? Math.round(u.y) : n.y;
      let page = n.page;
      const into = u.into ? (byId.get(idOf(u.into)!) ?? madeById.get(idOf(u.into)!)) : undefined;
      if (into && into.type === "section" && into.id !== n.id && !frozen(into.page)) {
        const inside = [...all, ...made].filter((m) => m.in === into.id && m.id !== n.id);
        page = into.page;
        if (typeof u.x !== "number") nx = into.x + 40;
        if (typeof u.y !== "number") ny = inside.length ? Math.max(...inside.map((m) => m.y + m.h)) + 40 : into.y + 60;
      }
      if (u.page && pageExists(idOf(u.page)) && !frozen(idOf(u.page))) page = idOf(u.page);
      const dx = nx - n.x;
      const dy = ny - n.y;
      if (dx || dy) Object.assign(p, { x: nx, y: ny });
      if (page !== n.page) p.page = page;
      if ((dx || dy || page !== n.page) && n.type === "section") {
        // Everything inside comes along, unless Claude placed it itself.
        for (const cid of withChildren(new Set([n.id]), all)) {
          if (cid === n.id || (edits.update ?? []).some((v) => idOf(v.id) === cid)) continue;
          const c = byId.get(cid)!;
          patch(cid, { x: c.x + dx, y: c.y + dy, ...(page !== n.page ? { page } : {}) });
        }
      }
      patch(n.id, p);
    }

    // Copies: a node, or a section with everything in it, beside the original or where Claude says.
    for (const c of edits.copy ?? []) {
      const src = byId.get(idOf(c?.id)!);
      if (!src) continue;
      const group = all.filter((m) => withChildren(new Set([src.id]), all).has(m.id));
      const page = c.page && pageExists(idOf(c.page)) ? idOf(c.page)! : src.page;
      if (frozen(page)) continue;
      const into = c.into ? (byId.get(idOf(c.into)!) ?? madeById.get(idOf(c.into)!)) : undefined;
      const tx = c.x ?? (into ? into.x + 40 : src.x + src.w + 60);
      const ty = c.y ?? (into ? Math.max(into.y + 60, ...[...all, ...made].filter((m) => m.in === into.id).map((m) => m.y + m.h + 40)) : src.y);
      const ids = new Map(group.map((m) => [m.id, uid(m.type)]));
      if (c.ref) refs.set(c.ref, ids.get(src.id)!);
      for (const m of group) {
        const { versions: _v, ...rest } = m;
        made.push({ ...rest, ...(m.versions ? { versions: m.versions.filter((v) => v.src) } : {}), id: ids.get(m.id)!, page, x: m.x - src.x + Math.round(tx), y: m.y - src.y + Math.round(ty), ...(m.in && ids.has(m.in) ? { in: ids.get(m.in) } : {}), ...(m.name ? { name: undefined } : {}) });
      }
    }

    // Wires: Claude names both ends; new nodes by their ref.
    const have = new Set([...all.map((n) => n.id), ...made.map((n) => n.id)]);
    const newWires: Wire[] = (edits.wire ?? []).map((w) => ({ from: idOf(w?.from)!, to: idOf(w?.to)! })).filter((w) => w.from && w.to && w.from !== w.to && have.has(w.from) && have.has(w.to)).map((w) => ({ id: uid("wire"), ...w }));
    const cut = edits.unwire ?? [];
    const dropWire = (w: Wire) => cut.some((x) => (typeof x === "string" ? x === w.id : idOf(x?.from) === w.from && idOf(x?.to) === w.to));

    const count = remove.size + updates.size + made.length + newWires.length + (cut.length ? 1 : 0) + (nextPages ? 1 : 0) + (edits.board?.name || edits.board?.length ? 1 : 0);
    if (count) {
      if (nextPages) setPages(nextPages);
      await commit((st) => {
        const nodes = [...st.nodes.filter((n) => !remove.has(n.id)).map((n) => (updates.has(n.id) ? { ...n, ...updates.get(n.id) } : n)), ...made];
        const wiresNow = [...st.wires.filter((w) => !dropWire(w)), ...newWires.filter((w) => !st.wires.some((o) => o.from === w.from && o.to === w.to))];
        return {
          ...st,
          ...(nextPages ? { pages: nextPages } : {}),
          ...(edits.board?.name ? { name: String(edits.board.name).slice(0, 80) } : {}),
          ...(typeof edits.board?.length === "number" && edits.board.length > 0 ? { length: edits.board.length } : {}),
          nodes: fitSections(nodes, [...new Set(made.map((n) => n.in ?? "").filter(Boolean))]),
          wires: wiresNow,
        };
      });
    }
    // Show what Claude points at: open its page and select it.
    const showPage = idOf(edits.show?.page);
    if (showPage && pagesAfter.some((p) => p.id === showPage) && showPage !== live.current.page) goPage(showPage);
    const showIds = (edits.show?.ids ?? []).map((id) => idOf(id)!).filter(Boolean);
    if (showIds.length)
      setTimeout(() => {
        const nodes = live.current.every.filter((n) => showIds.includes(n.id));
        if (!nodes.length) return;
        if (nodes[0].page && nodes[0].page !== live.current.page) goPage(nodes[0].page);
        setSelected(new Set(nodes.map((n) => n.id)));
        setTimeout(() => frame(nodes), 60);
      }, 120);
    return count;
  };

  /** Ask Claude: send the words and the board context, stream the answer, then apply the cards it proposes. */
  /**
   * Cosmos shots Claude picked, onto the board as pictures (moving ones as clips): into the section you pointed at,
   * or a new "From Cosmos" section where you are looking. Each keeps its Cosmos link; named ones work as @assets.
   */
  const bringCosmos = async (picks: (CosmosProposal & { w?: number; h?: number; thumb?: string })[], pointedAt?: Node, title?: string, into?: string, at?: { x: number; y: number }) => {
    if (!picks.length) return 0;
    // Dropped by hand with each shot's size and thumbnail known: it shows where it was let go at once (the Cosmos
    // thumbnail, at its own shape), and the card takes its place when the file is here.
    const ghostKey = uid("cz");
    const quickH = at ? Math.round(Math.min(640, Math.max(160, 170 / live.current.view.k))) : 0;
    let quick: Map<string, { x: number; y: number; w: number }> | undefined;
    if (at && picks.every((p) => p.w && p.h && p.thumb)) {
      quick = new Map();
      const ws = picks.map((p) => Math.round((quickH * p.w!) / p.h!));
      let x = Math.round(at.x - ws[0] / 2);
      const y0 = Math.round(at.y - quickH / 2);
      picks.forEach((p, i) => {
        if (i && i % 4 === 0) x = Math.round(at.x - ws[0] / 2);
        quick!.set(p.id, { x, y: y0 + Math.floor(i / 4) * (quickH + 70), w: ws[i] });
        x += ws[i] + 24;
      });
      setCosmosGhosts((g) => [...g, ...picks.map((p) => ({ key: `${ghostKey}:${p.id}`, page: pageId, ...quick!.get(p.id)!, h: quickH, thumb: p.thumb! }))]);
    } else setReceipt(`Bringing ${picks.length} ${picks.length === 1 ? "shot" : "shots"} from Cosmos…`);
    const dropGhosts = (fade: boolean) => {
      const mine = (x: { key: string }) => x.key.startsWith(`${ghostKey}:`);
      if (!fade) return setCosmosGhosts((g) => g.filter((x) => !mine(x)));
      setCosmosGhosts((g) => g.map((x) => (mine(x) ? { ...x, gone: true } : x)));
      setTimeout(() => setCosmosGhosts((g) => g.filter((x) => !mine(x))), 900);
    };
    const r = await fetch(`/api/cosmos-bring?board=${encodeURIComponent(board)}`, { method: "POST", body: JSON.stringify({ ids: picks.map((p) => p.id) }) });
    const got = ((await r.json().catch(() => [])) as { id: string; src?: string; kind?: "image" | "video"; w?: number; h?: number; url?: string; caption?: string | null; owner?: string | null; error?: string }[]).filter((x) => x.src);
    if (!got.length) {
      dropGhosts(false);
      setReceipt("Could not bring those shots from Cosmos.");
      return 0;
    }
    const all = live.current.every;
    const taken = new Set(all.map((n) => n.name).filter(Boolean));
    // dropped by hand: a little smaller, right where you let go
    // (about the size of the shot you dragged, on screen)
    const H = at ? Math.round(Math.min(640, Math.max(160, 170 / live.current.view.k))) : 320;
    const per = 4;
    const sized = got.map((x) => ({ x, w: Math.round((H * (x.w || 1)) / (x.h || 1)) }));
    const rowW = (row: typeof sized) => row.reduce((a, b) => a + b.w, 0) + (row.length - 1) * 24;
    const rows: (typeof sized)[] = [];
    for (let i = 0; i < sized.length; i += per) rows.push(sized.slice(i, i + per));
    const innerW = Math.max(...rows.map(rowW));
    const innerH = rows.length * (H + 70) - 70;
    // On a locked page (a breakdown) nothing already there changes: the shots get a section of their own.
    // Claude may aim them at a section (the look, say); otherwise the section you pointed at.
    const aimed = all.find((n) => n.type === "section" && n.id === picks.find((p) => p.target)?.target && !pages.find((pg) => pg.id === n.page)?.locked);
    // `into`: the section this browse already filled, so more picks join them (even on a locked page)
    const again = into ? all.find((n) => n.id === into && n.type === "section") : undefined;
    // dropped on the board: into the smallest section (or wall) under the pointer, never into a film's cut
    const under = at
      ? live.current.nodes
          .filter((n) => n.type === "section" && at.x >= n.x && at.x <= n.x + n.w && at.y >= n.y && at.y <= n.y + n.h && !filmOfSection(n, all))
          .sort((a, b) => a.w * a.h - b.w * b.h)[0]
      : undefined;
    let section = at ? under : (again ?? aimed ?? (locked ? undefined : pointedAt?.type === "section" ? pointedAt : sectionOfNode(pointedAt)));
    const made: Node[] = [];
    let x0: number;
    let y0: number;
    if (at) {
      x0 = Math.round(at.x - (rows[0]?.[0]?.w ?? H) / 2);
      y0 = Math.round(at.y - H / 2);
    } else if (section) {
      const inside = all.filter((n) => n.in === section!.id);
      x0 = section.x + 40;
      y0 = inside.length ? Math.max(...inside.map((n) => n.y + n.h)) + 70 : section.y + 60;
    } else {
      const c0 = centre();
      const spot = freeSpot(live.current.nodes.filter((n) => n.type === "section" && !n.in), { x: c0.x - innerW / 2 - 40, y: c0.y - innerH / 2 - 60, w: innerW + 80, h: innerH + 120 });
      section = { id: uid("section"), type: "section", page: pageId, x: Math.round(spot.x), y: Math.round(spot.y), w: innerW + 80, h: innerH + 120, title: `From Cosmos${title ? `: ${title}` : ""}` };
      made.push(section);
      x0 = section.x + 40;
      y0 = section.y + 60;
    }
    rows.forEach((row, ri) => {
      let x = x0;
      for (const { x: shot, w } of row) {
        const pick = picks.find((p) => p.id === shot.id);
        const name = pick?.name ? pick.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") : "";
        made.push({
          id: uid("cosmos"),
          type: shot.kind === "video" ? "video" : "image",
          page: section?.page ?? pageId,
          in: section?.id,
          ...(quick?.has(shot.id) ? { ...quick.get(shot.id)!, h: H } : { x, y: y0 + ri * (H + 70), w, h: H }),
          src: shot.src,
          url: shot.url,
          caption: [pick?.why, shot.id.startsWith("pin:") ? "Pinterest" : `Cosmos${shot.owner ? ` · saved by ${shot.owner}` : ""}`].filter(Boolean).join("\n"),
          ...(name && !taken.has(name) ? { name } : {}),
        });
        if (name) taken.add(name);
        x += w + 24;
      }
    });
    const grow = !section || made[0]?.type === "section" || section.wall ? [] : [section.id];
    await commit((st) => ({ ...st, nodes: fitSections([...st.nodes, ...made], grow) }));
    if (quick) dropGhosts(true);
    setSelected(new Set(made.filter((n) => n.type !== "section").map((n) => n.id)));
    if (section && !at) lastCosmos.current = section.id;
    setReceipt(`${got.length} ${got.length === 1 ? "shot" : "shots"} from Cosmos on the board`);
    return got.length;
  };

  /** Shots dragged out of a Cosmos panel (the drawer or the details panel) and let go over the board land right there. */
  const cosmosDrop = useRef<(d: { ids: string[]; x: number; y: number; tiles?: { id: string; w: number; h: number; thumb: string }[] }) => void>(() => {});
  cosmosDrop.current = ({ ids, x, y, tiles }) => {
    if (!ids.length) return;
    if (locked) return setReceipt("This page is locked: nothing can be added here.");
    void bringCosmos(ids.map((id) => ({ id, ...(tiles?.find((t) => t.id === id) ?? {}) })), undefined, undefined, undefined, toWorld(x, y));
  };
  useEffect(() => {
    const on = (e: Event) => cosmosDrop.current((e as CustomEvent<{ ids: string[]; x: number; y: number; tiles?: { id: string; w: number; h: number; thumb: string }[] }>).detail);
    window.addEventListener("shutta:cosmos-drop", on);
    return () => window.removeEventListener("shutta:cosmos-drop", on);
  }, []);

  /** Shots like this one from Cosmos, onto the board next to it (into its section, or a new one where you look). */
  /** More like this: browse Cosmos from one shot, by hand. From a Cosmos shot by its id, from any other by its facts. */
  const [cosmos, setCosmos] = useState<{ seed: CosmosSeed; from: Node } | null>(null);
  /** The section the last Cosmos shots went into: a browse keeps filling it. */
  const lastCosmos = useRef("");
  /** This browse's own section (empty until its first shots land). */
  const browseInto = useRef("");
  /** Where a Cosmos search for shots like n starts: its Cosmos id, else what it shows in words (its notes). */
  // Its Cosmos id (its own, its film's, or a picture it was made from) and always a few words (src/cosmosSeed.ts).
  const seedOf = (n: Node): CosmosSeed => seedFor(n, live.current.every);
  const moreLike = (n: Node, drawer = false) => {
    // over the Studio: the drawer; on the board: the left panel's Cosmos tab, with a chip of what it searches by
    if (drawer || covered) {
      browseInto.current = "";
      return setCosmos({ seed: seedOf(n), from: n });
    }
    const pic = n.versions?.[n.shown ?? 0]?.src ?? n.src;
    railInto.current = "";
    setSimilar({ seed: seedOf(n), from: n.id, thumb: filmPart(n) ? pictureThumb(n, 96) : pic && !/\.(pdf|svg)$/i.test(pic) ? small(pic, 96, n.type === "video" ? Number(n.shot?.start) || 0.5 : undefined) : undefined });
    setLeftTab("explore");
    setNav(true);
  };
  // round 5 (B18): selecting one picture or clip opens Explore searching for ones like it (its switch turns this off)
  const followOne = nodeSel.length === 1 && (nodeSel[0].type === "image" || nodeSel[0].type === "video") && !!nodeSel[0].src && !nodeSel[0].whole ? nodeSel[0] : null;
  useEffect(() => {
    // round 6 (N14): selecting one picture or clip opens the left panel on Inspiration (the card too, when hidden) with
    // ones like it. Round 11: the switch ("Open when I select") only decides whether a selection OPENS the panel; once
    // Inspiration is open it always follows the selection. A double-click on empty board goes back to Layers.
    const open = leftTab === "explore" && nav;
    if (!followOne || covered || dragging || (!open && !exploreFollow) || (similar?.from === followOne.id && open)) return;
    const t = window.setTimeout(() => moreLike(followOne), 350);
    return () => clearTimeout(t);
  }, [followOne?.id, exploreFollow, covered, dragging]); // eslint-disable-line react-hooks/exhaustive-deps
  // a shot with no notes yet: Claude looks at it and writes them, so the search knows what to look for
  const askedFacts = useRef(new Set<string>());
  // No longer runs by itself: selecting one shot started a Claude turn over every frame of its film, which read as
  // Claude looking at all the pictures when you asked about one. "Fill shot facts with Claude" (section menu) does it.
  const needFacts = (_n: Node) => {
    void askedFacts;
  };
  const inlineInto = useRef(new Map<string, string>());
  const findSimilar = (n: Node) => {
    const onCosmos = n.url?.match(/cosmos\.so\/e\/(\d+)/)?.[1];
    void ask(
      onCosmos
        ? `Find shots on Cosmos like this one (Cosmos element ${onCosmos}): start with cosmos_similar_elements, look at the candidates, and bring the 6 strongest onto the board with what to take from each.`
        : `Find shots on Cosmos like this picture (${n.src}): look at it first, search Cosmos for the same light, framing and mood (my own collections too), look at the candidates, and bring the 6 strongest onto the board with what to take from each.`,
      n,
      true,
    );
  };

  /* ----- The project's look: one section whose pictures and note go with every picture made here ----- */

  /** Make a section the project's look (only one at a time), or stop using it. */
  const setLook = (sectionId: string, on: boolean) => {
    if (locked) return;
    void commit((st) => ({ ...st, nodes: st.nodes.map((n) => (n.type !== "section" ? n : n.id === sectionId && on ? { ...n, look: true } : n.look ? (({ look: _l, ...rest }) => rest)(n) : n)) }));
    setReceipt(on ? "This is the project's look now: its pictures and note go with every picture made here." : "Not the look any more. New pictures are made without it.");
  };

  /** Pictures into the look: copied into the look section (made where you are looking if there is none yet). */
  const addToLook = async (pics: Node[]) => {
    if (locked) return;
    const all = live.current.every;
    const had = lookOf(all)?.section;
    let section: Node;
    if (had) section = { ...had };
    else {
      const c0 = centre();
      const spot = freeSpot(live.current.nodes, { x: c0.x - 450, y: c0.y - 260, w: 900, h: 520 });
      section = { id: uid("section"), type: "section", page: pageId, x: Math.round(spot.x), y: Math.round(spot.y), w: 900, h: 520, title: "The look", look: true };
    }
    const inside = all.filter((n) => n.in === section.id);
    const others = all.filter((n) => n.page === section.page && n.id !== section.id && n.in !== section.id && (n.type === "section" || !n.in));
    const fresh: Node[] = [];
    for (const p of pics) {
      if (p.type !== "image" || !p.src || [...inside, ...fresh].some((k) => k.src === p.src)) continue;
      const h = 260;
      const w = Math.round((h * p.w) / Math.max(1, p.h));
      const placed = spotInSection(section, w, h, [...inside, ...fresh], others);
      section = { ...section, ...placed.grown };
      fresh.push({
        id: uid("look"),
        type: "image",
        page: section.page,
        in: section.id,
        x: Math.round(placed.spot.x),
        y: Math.round(placed.spot.y),
        w,
        h,
        src: p.src,
        ...(p.generation ? { generation: p.generation } : {}),
        ...(p.url ? { url: p.url } : {}),
        ...(p.caption ? { caption: p.caption } : {}),
        ...(p.liked ? { liked: true } : {}),
      });
    }
    if (!fresh.length) return setReceipt("Already in the look.");
    const fit = { x: Math.round(section.x), y: Math.round(section.y), w: Math.round(section.w), h: Math.round(section.h) };
    await commit((st) => ({ ...st, nodes: [...(had ? st.nodes.map((n) => (n.id === section.id ? { ...n, ...fit } : n)) : [...st.nodes, { ...section, ...fit }]), ...fresh] }));
    const where = section.page !== pageId ? ` (on ${pages.find((pg) => pg.id === section.page)?.name ?? "another page"})` : "";
    setReceipt(`${fresh.length === 1 ? "Added to" : `${fresh.length} pictures added to`} the look${where}`);
  };

  /** Claude looks at the look's pictures and writes (or rewrites) its note in words a generator understands. */
  const writeLook = (section: Node) => {
    const look = lookOf(live.current.every);
    if (!look?.pictures.length) return setReceipt("Put a few pictures in the look first.");
    const existing = live.current.every.find((n) => n.in === section.id && n.type === "note");
    void ask(
      `Write this project's look from the pictures in the look section ${section.id}. Open and look at every one of them first: ${look.pictures.slice(0, 12).map((n) => n.src).join(", ")}. Then ${existing ? `update note ${existing.id}` : `add one note to section ${section.id} (target it)`} with "Look" on the first line, then 6 to 9 short lines in words an image generator understands: light (direction, softness, time of day), colour and grade, contrast and blacks, grain and texture, lens and depth of field, framing, what makes it feel photographed and not made by AI, and a last line "Avoid:" with what would break it (for example glossy skin, HDR, oversaturated, too clean, plastic). Only what the pictures share, never their subjects. One sentence back.`,
      section,
    );
  };

  /** More pictures for the look from Cosmos: similar to the look's own pictures, into the look section. */
  const growLook = (section: Node) => {
    const look = lookOf(live.current.every);
    if (!look?.pictures.length) return setReceipt("Put a few pictures in the look first.");
    const onCosmos = look.pictures.map((n) => n.url?.match(/cosmos\.so\/e\/(\d+)/)?.[1]).filter(Boolean);
    void ask(
      `Find more pictures for this project's look on Cosmos. Look at the look's pictures first (${look.pictures.slice(0, 8).map((n) => n.src).join(", ")})${look.note ? ` and its note ("${look.note.slice(0, 300)}")` : ""}. ${onCosmos.length ? `Start with cosmos_similar_elements from the ones that come from Cosmos (elements ${onCosmos.slice(0, 4).join(", ")}), then search` : "Search"} my own collections and all of Cosmos for the same light, colour, grain and mood. Look at the candidates and bring the 6 strongest into the look section ${section.id}, with what to take from each. Leave out anything glossy, generic or stock-like.`,
      section,
    );
  };

  const ask = async (raw: string, about?: Node, evenLocked = false, files?: string[], stand?: string) => {
    // round 9: a node shown at once for a drawing's result: Claude's first picture takes its place, or it goes
    const settleStand = async (made: Node[]) => {
      if (!stand) return;
      const ph = live.current.every.find((n) => n.id === stand);
      if (!ph) return;
      const first = made[0];
      await commit((st) => ({
        ...st,
        nodes: st.nodes.filter((n) => n.id !== stand).map((n) => (first && n.id === first.id ? { ...n, x: ph.x, y: ph.y } : n)),
        wires: st.wires.filter((w) => w.to !== stand && w.from !== stand),
      }));
      window.dispatchEvent(new CustomEvent("shutta:working", { detail: { id: stand, text: null } }));
    };
    if (writing) return void settleStand([]);
    // cards named with Shift+click (round 7) go along like the selection; Claude sees each one's label and id
    const text = plainMentions(raw);
    const mentionedNodes = mentionIds(raw).map((id) => live.current.every.find((n) => n.id === id)).filter((n): n is Node => !!n);
    // Links to films in the message go onto the board at once (Claude cannot open links; the board downloads them).
    // They land on the page the message names ("on teaser vids"), or the page you are on.
    const films = [...new Set(text.match(/https?:\/\/[^\s<>"'`)\]]+/g) ?? [])].map((l) => l.replace(/[.,;:!?]+$/, ""));
    const namedPage = [...pages].sort((a, b) => b.name.length - a.name.length).find((p) => p.name.trim().length > 2 && text.toLowerCase().includes(p.name.trim().toLowerCase()));
    const filmPage = namedPage?.id ?? pageId;
    const started = new Set<string>();
    if (films.length) {
      for (const l of films) started.add(l);
      void (async () => {
        for (const l of films) await breakDownRef.current(l, undefined, filmPage);
      })();
    }
    if (setup && !setup.agent.ready) {
      setRightTab("claude");
      setChatOpen(true);
      return void settleStand([]);
    }
    const pointedAt = about ?? target;
    // One picture or shot asked about: show where Claude's picture will land while it thinks
    // (only when the words ask for a picture: a question about it makes nothing). It has the shot's own size and
    // shape, its wire from the shot, and the spot make() will use: the picture replaces it in place.
    const one = !about && nodeSel.length === 1 && (nodeSel[0].type === "image" || nodeSel[0].type === "video") && costsCredits(text, false) ? nodeSel[0] : undefined;
    if (one && !locked) {
      const all = live.current.every;
      const w = Math.round(one.w);
      const h = Math.round(one.h);
      const sec = sectionOfNode(one);
      const film = sec && filmOfSection(sec, all) ? sec : undefined;
      let spot: Box;
      let grownBox: Box | undefined;
      const inSection = sec && !film ? sec : undefined;
      if (film) spot = freeSpot(live.current.nodes.filter((x) => !x.in || x.type === "section"), { x: film.x + film.w + 60, y: one.y, w, h });
      else if (inSection) {
        const subtree = withChildren(new Set([inSection.id]), all);
        const ancestors = new Set<string>();
        for (let p = inSection.in ? all.find((x) => x.id === inSection.in) : undefined; p; p = p.in ? all.find((x) => x.id === p!.in) : undefined) ancestors.add(p.id);
        const inside = all.filter((n) => n.in === inSection.id);
        const others = all.filter((n) => n.page === inSection.page && !subtree.has(n.id) && !ancestors.has(n.id) && (n.type === "section" ? true : !n.in));
        const placed = spotInSection(inSection, w, h, inside, others, one);
        spot = placed.spot;
        grownBox = placed.grown;
      } else spot = freeSpot(live.current.nodes.filter((x) => x.page === one.page && (!x.in || x.type === "section")), { x: one.x + one.w + 60, y: one.y, w, h });
      setThinking({ page: one.page ?? pageId, x: Math.round(spot.x), y: Math.round(spot.y), w, h, from: one.id, ...(inSection ? { section: inSection.id, grown: grownBox } : {}) });
    }
    const context = contextFor({ board, boardName, page: pageId, pageName: current.name, pages, target: pointedAt, selected: about ? [about] : [...nodeSel, ...mentionedNodes.filter((m) => !nodeSel.some((n) => n.id === m.id))], nodes, wires, named, look, autoRun, beats, ...(nextCard.model ? { model: nextCard.model, params: nextCard.params, count: nextCard.count } : {}) });
    setChat((c) => [...c, { role: "user", text, ...(files?.length ? { files } : {}) }]);
    const sentAt = Date.now();
    let firstWords = 0;
    setRightTab("claude");
    setChatOpen(true);
    setWriting(true);
    setLiveReply({ text: "", tools: [] });
    setReceipt("");
    const stop = new AbortController();
    asking.current = stop;
    let full = "";
    const tools: { name: string; detail: string }[] = [];
    let error = "";
    try {
      const note = started.size ? `\n\nThe board is already bringing these films in (downloading, finding the cuts, one frame per shot) onto page "${pages.find((p) => p.id === filmPage)?.name ?? filmPage}": ${[...started].join(", ")}. Do not put them in breakdown. Say in one sentence that they are coming in and that you will fill in the shot facts once the frames are there.` : "";
      // Files dropped in the chat box: uploaded into the project's media (not onto the board); Claude reads them by path.
      // skills picked for this message (src/Skills.tsx): their instructions go along, and the chips clear
      const skills = takeSkills();
      const attachedFiles = files?.length ? `\n\nThe user sent these files with the message (paths relative to your working folder; they are not on the board): ${files.join(", ")}. Read each one before you answer (text, Markdown, PDF and pictures open with Read; say so if one does not open). Do not put them on the board unless the user asks.` : "";
      const r = await fetch(`/api/agent?board=${encodeURIComponent(board)}`, { method: "POST", body: JSON.stringify({ text: withMentionIds(raw), context: context + note + attachedFiles + skills, model: claudeModel, effort: claudeEffort }), signal: stop.signal });
      const reader = r.body!.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          const ev = JSON.parse(line) as { type: string; text?: string; name?: string; detail?: string; error?: string };
          if (ev.type === "text") {
            if (!firstWords && ev.text) firstWords = Date.now();
            full += ev.text ?? "";
            const shown = full.replace(/```film-board[\s\S]*$/, "").trim();
            setLiveReply({ text: shown, tools: [...tools] });
            if (shown) setReceipt(shown.split(/(?<=[.!?])\s/)[0].slice(0, 160));
          }
          if (ev.type === "tool") {
            tools.push({ name: ev.name ?? "", detail: ev.detail ?? "" });
            setLiveReply({ text: full.replace(/```film-board[\s\S]*$/, "").trim(), tools: [...tools] });
            setReceipt(ev.name === "Read" ? `Looking at ${ev.detail}` : `Working: ${ev.detail}`);
          }
          if (ev.type === "error") error = ev.error ?? "Claude stopped";
        }
      }
    } catch (err) {
      if (!stop.signal.aborted) error = String((err as Error).message ?? err);
      else error = "Stopped.";
    }
    asking.current = null;
    setWriting(false);
    setLiveReply(null);
    // A question block (```film-board-ask) is for the chat to show; it never changes the board.
    const { make: makes, again: agains, edits, breakdown: links, sound: sounds, cosmos: fromCosmos, studio: cuts, title: cosmosTitle, text: shown } = readProposals(full.replace(/```film-board-ask[\s\S]*?(```|$)/g, ""));
    let changed = 0;
    // This reply's own board steps: what the undo stack gained while its changes were applied. Saves already queued
    // are let through first so they are not counted as Claude's. Pictures being made are left out (their jobs run on).
    const claudeSteps: Step[] = [];
    const watch = async <T,>(run: () => Promise<T>) => {
      await queue.current;
      const mark = undo.current[undo.current.length - 1];
      const out = await run();
      const at = mark ? undo.current.lastIndexOf(mark) : -1;
      if (!mark || at >= 0) claudeSteps.push(...undo.current.slice(at + 1));
      return out;
    };
    // Claude's changes to Studio cuts: an open Studio loads each one as an undoable step, listed under Changes
    if (!error)
      for (const c of cuts)
        void fetch(`/api/studio/ops?board=${encodeURIComponent(board)}`, { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ ...c, label: c.label || "Edited the cut", by: "claude" }) })
          .then(async (r) => {
            if (!r.ok) setError(`Claude's edit did not go through: ${((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.status}`);
          })
          .catch(() => {});
    let pictures: Node[] = [];
    // A locked page can be asked about; nothing on it is changed or made.
    // Board changes protect locked pages themselves (applyEdits), so they go through from any page.
    if (!error) changed = await watch(() => applyEdits(edits, pointedAt));
    if (!error && (!locked || evenLocked)) {
      // Several pictures at once: say what they will cost, roughly, before anything runs.
      let go = true;
      if (makes.length >= 3) {
        const prices = (await fetch("/api/credits").then((r) => r.json()).catch(() => ({ prices: {} }))) as { prices: Record<string, number> };
        let known = 0;
        let unknown = 0;
        for (const m of makes) {
          const r = resolve({ ...m, refs: m.from });
          const each = prices.prices[priceKey(r.m.id, r.params)];
          if (each === undefined) unknown += r.count;
          else known += each * r.count;
        }
        const total = makes.reduce((sum, m) => sum + resolve({ ...m, refs: m.from }).count, 0);
        go = window.confirm(
          `Make ${total} pictures now?\n\n${known ? `About ${Math.round(known).toLocaleString()} credits${unknown ? ` for the ones with a known price, plus ${unknown} with no price yet` : ""}.` : "No price known yet for these settings."}\nFailed ones are not charged.`,
        );
      }
      pictures = go
        ? await make(
            makes.map((m) => ({ ...m, refs: m.from })),
            pointedAt,
          )
        : [];
      for (const sp of sounds) void makeSound(sp, pointedAt);
      if (fromCosmos.length) changed += await watch(() => bringCosmos(fromCosmos, pointedAt, cosmosTitle));
      for (const a of agains) {
        const n = live.current.every.find((x) => x.id === a.id);
        if (n?.made) void again(n, a.prompt);
      }
    }
    await settleStand(pictures);
    // the placeholder goes once the picture stands in its place (or nothing was made)
    setThinking(null);
    const reply: ChatMessage = { role: "claude", text: full, tools, made: pictures.map((n) => n.id), error: error || undefined, ...(firstWords ? { thought: Math.round((firstWords - sentAt) / 1000) } : {}) };
    if (claudeSteps.length) {
      // The reply's steps as one: for each thing, how it was before the reply and how the reply left it.
      const same = (p: unknown, q: unknown) => JSON.stringify(p ?? null) === JSON.stringify(q ?? null);
      const fold = <T,>(lists: [string, T | null, T | null][][]) => {
        const m = new Map<string, [string, T | null, T | null]>();
        for (const list of lists) for (const [id, b, a] of list) m.set(id, [id, m.has(id) ? m.get(id)![1] : b, a]);
        return [...m.values()].filter(([, b, a]) => !same(b, a));
      };
      const nodeChanges = fold(claudeSteps.map((s) => s.nodes));
      const wireChanges = fold(claudeSteps.map((s) => s.wires));
      const orders = claudeSteps.filter((s) => s.order).map((s) => s.order!);
      const metas = claudeSteps.filter((s) => s.meta).map((s) => s.meta!);
      const order = orders.length ? ([orders[0][0], orders[orders.length - 1][1]] as const) : undefined;
      const meta = metas.length ? ([metas[0][0], metas[metas.length - 1][1]] as const) : undefined;
      const rank = new Map(live.current.every.map((n, i) => [n.id, i]));
      const left = nodeChanges.filter(([, , a]) => a).map(([id]) => id);
      reply.changed = left.sort((p, q) => (rank.get(p) ?? 1e9) - (rank.get(q) ?? 1e9));
      reply.fresh = nodeChanges.filter(([, b, a]) => !b && a).map(([id]) => id);
      reply.count = changed || nodeChanges.length + wireChanges.length;
      // Undo this reply only: what it made goes, what it removed comes back, and what it changed goes back unless it
      // was changed again since (then the later change is kept and counted). Works whatever came after it; recorded as
      // a new step, so ⌘Z brings Claude's change back.
      if (nodeChanges.length || wireChanges.length || order || meta)
        reply.undo = async () => {
          let kept = 0;
          const every = live.current.every;
          await commit((s) => {
            kept = 0;
            const back = <T extends { id: string }>(list: T[], changes: [string, T | null, T | null][]) => {
              const out = [...list];
              for (const [id, b, a] of changes) {
                const i = out.findIndex((x) => x.id === id);
                if (!b) {
                  if (i >= 0) out.splice(i, 1);
                } else if (!a) {
                  if (i < 0) out.push(b);
                } else if (i >= 0 && same(out[i], a)) out[i] = b;
                else kept++;
              }
              return out;
            };
            let nodesNow = back(s.nodes, nodeChanges);
            if (order && same(s.nodes.map((n) => n.id), order[1])) {
              const r = new Map(order[0].map((id, i) => [id, i]));
              nodesNow = [...nodesNow].sort((p, q) => (r.get(p.id) ?? 1e9) - (r.get(q.id) ?? 1e9));
            }
            const metaBack = meta && same([s.pages, s.name, s.length, s.beats], [meta[1].pages, meta[1].name, meta[1].length, meta[1].beats]) ? { pages: meta[0].pages, name: meta[0].name, length: meta[0].length, beats: meta[0].beats } : {};
            return { ...s, ...metaBack, nodes: nodesNow, wires: back(s.wires, wireChanges) };
          });
          followCuts(every);
          setChat((c) => c.map((x) => (x === reply ? { ...x, undo: undefined, undone: { kept } } : x)));
          setReceipt(kept ? `Undone. ${kept} ${kept === 1 ? "change was" : "changes were"} kept: you changed ${kept === 1 ? "it" : "them"} since.` : "Undone.");
          return kept;
        };
    }
    setChat((c) => [...c, reply]);
    if (error === "login") {
      setReceipt("Claude is not connected yet.");
      setRightTab("claude");
      setChatOpen(true);
      return;
    }
    if (error) return setReceipt(error);
    // Films to break down go one after another (each downloads, then Claude fills its facts).
    if (links.length)
      void (async () => {
        for (const link of links.filter((l) => !started.has(l))) await breakDownRef.current(link);
      })();
    const first = shown.split(/(?<=[.!?])\s/)[0]?.slice(0, 140) ?? "";
    const did = [pictures.length ? `Making ${pictures.length === 1 ? "it" : `${pictures.length} pictures`}.` : "", agains.length ? "Making more versions." : "", changed ? `${changed} ${changed === 1 ? "change" : "changes"} on the board (⌘Z undoes).` : ""].filter(Boolean).join(" ");
    setReceipt(`${first} ${did}`.trim());
  };

  askRef.current = ask;

  /** A piece of a breakdown (a shot, frame, stem, hit or a Studio clip) becomes its own item on the board. */
  const pieceToBoard = async (p: Piece, at?: { x: number; y: number }) => {
    if (locked) return setError("This page is locked: open another page to put pieces on the board.");
    const c0 = at ?? centre();
    const pos = { x: Math.round(c0.x), y: Math.round(c0.y) };
    // dropped on another film's section: it goes into that film's Media in the Studio, not onto the board
    if (at) {
      const all = live.current.every;
      const secs = all.filter((n) => n.type === "section" && n.page === page && at.x >= n.x && at.x <= n.x + n.w && at.y >= n.y && at.y <= n.y + n.h).sort((a, b) => a.w * a.h - b.w * b.h);
      const sec = secs.find((n) => filmOfSection(n, all));
      const whole = sec && filmOfSection(sec, all);
      if (whole?.src && p.kind !== "cut" && p.film !== whole.src) {
        const r = await fetch(`/api/studio/ops?board=${encodeURIComponent(board)}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-film-board": "1" },
          body: JSON.stringify({ id: whole.id, film: whole.src, ops: [{ op: "library", piece: p }], label: `Added ${p.name} to Media`, by: "board" }),
        }).catch(() => null);
        if (r?.ok) setBusyNote(`${p.name} is in the Media of ${sec!.title ?? "that film"}`), setTimeout(() => setBusyNote(""), 2200);
        else setError("Could not add it to that film's Media");
        return;
      }
    }
    const caption = `${p.name} · from ${p.film.split("/").pop()!.replace(/\.[^.]+$/, "")}`;
    // C3 (round 8): it lands as big as the board's cards of its film (the default card size when there are none)
    const likeW = (() => {
      const pg = live.current.page;
      const like = live.current.every.filter((n) => (n.type === "image" || n.type === "video") && !n.whole && n.w > 0 && (n.page ?? pages[0].id) === pg && filmOfCard(asShot(n)) === p.film);
      return like.find((n) => n.in)?.w ?? like[0]?.w;
    })();
    // While it is cut and brought in, it shows where it was dropped: its first frame at once (a sound: a quiet bar).
    const sounding = p.kind === "stem" || p.kind === "hit" || (p.kind === "clip" && !!p.stem) || /\.(m4a|mp3|wav)$/i.test(p.src);
    const gid = uid("drop");
    let look: string | undefined;
    if (at) {
      const gw = sounding ? 320 : likeW ?? 320;
      const gh = sounding ? 76 : 135;
      setGhosts((g) => [...g, { id: gid, page: live.current.page, x: Math.round(at.x - gw / 2), y: Math.round(at.y - gh / 2), w: gw, h: gh }]);
      if (!sounding && p.kind !== "cut") {
        const url = /\.(jpe?g|png|webp)$/i.test(p.src) ? small(p.src, 320) : small(p.film, 320, Math.round((p.in + Math.min(0.1, p.dur / 2)) * 100) / 100);
        const im = new Image();
        im.onload = () => {
          look = url;
          const h = Math.round((gw * im.naturalHeight) / Math.max(1, im.naturalWidth));
          setGhosts((g) => g.map((x) => (x.id === gid ? { ...x, look: url, h, y: Math.round(at.y - h / 2) } : x)));
        };
        im.src = url;
      }
    }
    const sizeOf = (url: string) =>
      new Promise<{ w: number; h: number }>((ok) => {
        const v = /\.(mp4|mov|webm)$/i.test(url) ? document.createElement("video") : new Image();
        const done = (w: number, h: number) => ok(w && h ? { w, h } : { w: 9, h: 16 });
        if (v instanceof HTMLVideoElement) {
          v.preload = "metadata";
          v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight);
          v.onerror = () => done(0, 0);
          v.src = fileSrc(url);
        } else {
          v.onload = () => done(v.naturalWidth, v.naturalHeight);
          v.onerror = () => done(0, 0);
          v.src = fileSrc(url);
        }
      });
    const place = async (type: "image" | "video", file: string) => {
      const sz = await sizeOf(file);
      const w = likeW ?? cardSize(sz.w / Math.max(1, sz.h)).w;
      const h = Math.round((w * sz.h) / sz.w);
      if (look) setInstant(file, look);
      // dropped: centred where it was let go, where its stand-in has been; a clip knows its length (C4: dragged back
      // into a cut it is exactly that long)
      add([{ type, x: at ? Math.round(at.x - w / 2) : pos.x, y: at ? Math.round(at.y - h / 2) : pos.y, w, h, src: file, caption, ...(type === "video" && p.kind !== "frame" && p.dur > 0 ? { duration: Math.round(p.dur * 1000) / 1000 } : {}) }]);
    };
    const audioNode = (file: string) => add([{ type: "audio", x: at ? Math.round(at.x - 160) : pos.x, y: at ? Math.round(at.y - 38) : pos.y, w: 320, h: 76, src: file, caption }]);
    const cut = async (edit: unknown) => (await exportCut(board, p.name, edit as Parameters<typeof exportCut>[2], (f) => setBusyNote(`Putting ${p.name} on the board · ${Math.round(f * 100)}%`))).src;
    setBusyNote(`Putting ${p.name} on the board`);
    try {
      const isSound = p.kind === "stem" || p.kind === "hit" || (p.kind === "clip" && !!p.stem);
      if (p.kind === "cut" && p.edit) await place("video", await cut(p.edit));
      else if (p.kind === "clip" && p.film === p.src && /\/made\//.test(p.src)) await (/\.m4a$/i.test(p.src) ? audioNode(p.src) : place("video", p.src));
      else if (p.kind === "frame") {
        let file = p.src;
        if (!file || !/\.(jpe?g|png|webp)$/i.test(file)) {
          const r = await fetch("/api/still", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ film: p.film, t: p.in }) });
          const j = (await r.json()) as { src?: string; error?: string };
          if (!r.ok || !j.src) throw new Error(j.error || "Could not grab that frame");
          file = j.src;
        }
        await place("image", file);
      } else if (p.kind === "stem" && p.stem !== "mix") audioNode(p.src);
      else if (isSound)
        audioNode(await cut({ length: p.dur, tracks: [{ id: "a", kind: "audio" }], clips: [{ id: "c", track: "a", kind: "audio", src: p.src, in: p.in, start: 0, dur: p.dur, fadeOut: Math.min(0.02, p.dur / 4) }] }));
      else if (/\.(jpe?g|png|webp)$/i.test(p.src)) await place("image", p.src);
      else
        await place(
          "video",
          await cut({
            length: p.dur,
            tracks: [{ id: "v", kind: "video" }, { id: "a", kind: "audio" }],
            clips: [
              { id: "v1", track: "v", kind: "video", src: p.src, in: p.in, start: 0, dur: p.dur },
              { id: "a1", track: "a", kind: "audio", src: p.src, in: p.in, start: 0, dur: p.dur },
            ],
          }),
        );
      setBusyNote(`${p.name} is on the board`);
    } catch (err) {
      setError(String((err as Error).message ?? err));
      setBusyNote("");
    }
    ghostsGone([gid]);
    setTimeout(() => setBusyNote(""), 2500);
  };

  // A take, up close: Space opens it (two are compared), arrows step through its card's takes.
  openViewer.current = () => {
    const media = nodeSel.filter((n) => (n.type === "image" || n.type === "video") && n.src && !n.status);
    if (media.length >= 2) return setViewer({ items: media, start: 0, compare: [media[0], media[1]] });
    if (media.length !== 1) return;
    const one = media[0];
    const items = one.from ? takesFor(one.from, nodes).filter((n) => n.src && !n.status) : shown.filter((n) => (n.type === "image" || n.type === "video") && n.in === one.in && n.src);
    setViewer({ items, start: Math.max(0, items.findIndex((n) => n.id === one.id)) });
  };
  /** Claude looks at every frame of a breakdown and fills in its shot facts (marked as Claude's until checked). */
  fillFacts.current = async (id: string, fresh = false) => {
    const sec = live.current.every.find((n) => n.id === id);
    if (!sec) return;
    // A film that was just broken down gets its facts even on a locked page; later changes need it unlocked.
    if (locked && !fresh) return setError("Unlock this page first: filling the facts changes the shots.");
    setSelected(new Set([id]));
    await ask(
      "Fill in the shot facts for every shot in this section. Look at each shot's frame (and the film's notes) and give each one camera, light, cut, sound, voice, text, beat, role and needs, short and concrete, plus a picture prompt (prompt) and a movement prompt (motion) for it. The movement prompt says how the camera and what is in the shot move over its seconds (push in, handheld drift, whip pan, the subject turns and walks out of frame, speed, what changes by the end), written for an image-to-video model, the way the original does it. Where the sound was measured (loudness, the words said, and the sound design: the hit at each cut, the stem mix, the level against the film's loudest moment, how the sound answers flashes and punches, and the film's tempo, key, hits and ending on its sound strip), base sound and voice on it: quote the words in voice, and say how the sound moves (builds, drops, goes quiet, hits on the cut, which stem carries it). Keep start and seconds as they are. Do not add notes.",
      sec,
      fresh,
    );
  };
  /** Breakdowns whose shots have no facts yet (broken down while Claude was not set up, or cut short). */
  const missingFacts = (all: Node[]) =>
    all
      .filter((sec) => sec.type === "section")
      .map((sec) => {
        const shots = all.filter((n) => n.in === sec.id && n.shot && /-shot-\d+$/.test(n.id));
        return { sec, shots: shots.length, missing: shots.filter((n) => !String(n.shot?.prompt ?? "").trim() || !String(n.shot?.camera ?? "").trim()).length };
      })
      .filter((x) => x.shots && x.missing);
  /** One film at a time: Claude fills a whole breakdown in one turn, and a second turn would wait for the first anyway. */
  const factsQueue = useRef<string[]>([]);
  const factsRunning = useRef(false);
  const queueFacts = async (ids: string[]) => {
    for (const id of ids) if (!factsQueue.current.includes(id)) factsQueue.current.push(id);
    if (factsRunning.current) return;
    factsRunning.current = true;
    let i = 0;
    try {
      while (factsQueue.current.length) {
        const id = factsQueue.current.shift()!;
        i++;
        while (writingNow.current) await new Promise((ok) => setTimeout(ok, 600));
        const sec = live.current.every.find((n) => n.id === id);
        if (!sec) continue;
        setBusyNote(`Shot facts: ${sec.title || "a film"} (${i} of ${i + factsQueue.current.length})`);
        await fillFacts.current(id, true);
        await new Promise((ok) => setTimeout(ok, 400));
        while (writingNow.current) await new Promise((ok) => setTimeout(ok, 600));
      }
    } finally {
      factsRunning.current = false;
      setBusyNote("");
    }
  };
  queueFactsRef.current = queueFacts;

  /* ----- A film's section and its cut are one film ----- */

  /** After an undo or a delete: the film sections whose shots changed, and their cuts follow. */
  followCutsRef.current = (before: Node[]) => {
    const after = live.current.every;
    const b = new Map(before.map((n) => [n.id, n]));
    const a = new Map(after.map((n) => [n.id, n]));
    const film = (list: Map<string, Node>, all: Node[], id?: string) => (id && list.get(id) && cutOfSection(list.get(id)!, all) ? id : undefined);
    const films = new Set<string>();
    const out: Node[] = [];
    for (const id of new Set([...b.keys(), ...a.keys()])) {
      const x = b.get(id),
        y = a.get(id);
      const n = x ?? y!;
      if (!isCard(n) || (x && y && x.in === y.in && x.x === y.x && x.y === y.y)) continue;
      const was = film(b, before, x?.in),
        now = film(a, after, y?.in);
      if (was) films.add(was);
      if (now) films.add(now);
      if (was && was !== now && cardOfCut(x!, before)) out.push(x!);
    }
    if (films.size) cutsFollowRef.current([...films], out);
  };
  cutsFollowRef.current = (ids, out) => {
    if (guest) return;
    const all = live.current.every;
    for (const id of new Set(ids)) {
      const sec = all.find((n) => n.id === id);
      const cut = sec && cutOfSection(sec, all);
      if (!sec || !cut) continue;
      void cutFollowsBoard(board, cut, cardsOf(sec, all), out.filter((n) => n.in === id).map(asShot)).catch(() => {});
    }
  };
  /** A cut changed on disk (the Studio, Claude): its section follows. Our own board changes only update the dimming. */
  const boardFollow = async (cutId: string) => {
    const all = live.current.every;
    // a film's whole video, or a section's own cut (`cut-<section id>`)
    const whole = all.find((n) => n.id === cutId && n.whole);
    const sec = whole?.in ? all.find((n) => n.id === whole.in) : cutId.startsWith("cut-") ? all.find((n) => n.id === cutId.slice(4)) : undefined;
    const cut = sec && cutOfSection(sec, all);
    if (!sec || !cut || cut.id !== cutId) return;
    const e = await readCut(board, cut.id, cut.whole ? cut.film : "");
    if (!e) return;
    const cards = cardsOf(sec, all);
    // the shot pictures of every film in the cut, for clips that have no card on the board yet
    const shotsOf = new Map<string, { start: number; end: number; thumb?: string; src?: string }[]>();
    for (const f of new Set(e.clips.filter((c) => c.track === (e.main ?? "pic")).map((c) => c.film)))
      shotsOf.set(f, await fetch(`/api/breakdown?film=${encodeURIComponent(f)}`).then((x) => x.json()).then((b) => b?.manifest?.shots ?? []).catch(() => []));
    const thumbOf = (c: { film: string; in: number; dur: number }) => {
      const t = c.in + c.dur / 2;
      const s = shotsOf.get(c.film)?.find((x) => x.start <= t && x.end > t);
      return s?.thumb ?? s?.src;
    };
    const r = boardFollowsCut(all, sec, cards, e as never, uid, thumbOf);
    if (!r) return;
    setOutOfCut((was) => {
      const next = new Set([...was].filter((x) => !cards.some((n) => n.id === x)));
      for (const x of r.dim) next.add(x);
      return next;
    });
    if (!r.changed || e.history?.at(-1)?.by === "board" || locked) return;
    const added = r.nodes.filter((n) => !all.some((x) => x.id === n.id));
    await commit((st) => {
      // E9: cards the cut brought go with their clips (the cut's undo brings them back)
      const list = [...st.nodes.filter((n) => !r.drop.has(n.id)), ...added.filter((n) => !st.nodes.some((x) => x.id === n.id))];
      return { ...st, nodes: sec.flow === false ? list : orderFrames(list, sec.id, r.order) };
    });
  };
  const boardFollowRef = useRef(boardFollow);
  boardFollowRef.current = boardFollow;
  useEffect(() => {
    if (!loaded || guest) return;
    // on opening the board: which shots each touched cut has left out
    void fetch(`/api/studio/edits?board=${encodeURIComponent(board)}`)
      .then((r) => r.json())
      .then((d: { edits?: { id: string; touched: boolean }[] }) => d.edits?.filter((x) => x.touched && !x.id.includes("~")).forEach((x) => void boardFollowRef.current(x.id)))
      .catch(() => {});
    return onFileChange((p) => {
      const m = p.match(/^studio\/([^/]+)\/([^/~]+)\.json$/);
      if (m && m[1] === board) void boardFollowRef.current(m[2]);
    });
  }, [board, loaded]); // eslint-disable-line
  pickTake.current = (id: string) => {
    // only an old block (a section with a beat) has a pick; blocks are retired, so no section becomes one
    const block = blockOf(id);
    if (!block || locked) return;
    void patchNodes(new Set([block.id]), (b) => ({ pick: b.pick === id ? undefined : id }));
  };

  // Items get one handler object for their whole life, so they only redraw when their own props change.
  const latest = useRef({ startDrag, startConnect, locked, commit, patchNodes, runCard, ask, again, showVersion, runMade, remakeNode, addNode, queueFacts, stemOut, runText, describeSound, setUndecidedKind, setWireRole, dropUndecided, readShot, decideKind, loneClip });
  latest.current = { startDrag, startConnect, locked, commit, patchNodes, runCard, ask, again, showVersion, runMade, remakeNode, addNode, queueFacts, stemOut, runText, describeSound, setUndecidedKind, setWireRole, dropUndecided, readShot, decideKind, loneClip };
  const handlers = useMemo<Handlers>(
    () => ({
      down: (e, n) => latest.current.startDrag(e, n, "move"),
      resize: (e, n, dir) => latest.current.startDrag(e, n, "resize", dir),
      connect: (e, n) => latest.current.startConnect(e, n),
      edit: (n) => {
        setSelected(new Set([n.id]));
        // C5 (round 8): a double-click opens a timeline only for a section's film; a lone clip opens its Details
        if (!latest.current.loneClip(n) && openStudio.current(n)) return;
        // round 7 (P1): a picture's panel is its editor
        if (n.type === "image" && n.src && !n.whole) return openPictureEditor(n.id);
        // a clip or a made node: its Details (Flows); notes, text and links edit in place
        if (n.type === "image" || n.type === "video" || n.type === "audio") {
          setChatOpen(false);
          setRightTab("details");
          setPanel(true);
          return;
        }
        if (!latest.current.locked) setEditing(n.id);
      },
      run: (n, how, prompt) => void latest.current.runMade(n, how, prompt),
      remake: (n, kind) => void latest.current.remakeNode(n, kind),
      makeClip: (n) => latest.current.addNode("video-gen", { x: n.x + n.w + 90, y: n.y + n.h / 2 }, n.id),
      stemOut: (from, stem, at, onto) => latest.current.stemOut(from, stem, at, onto),
      fitSection: (n) => {
        void latest.current.commit((st) => {
          const box = fitSection(n, withSections(st.nodes));
          return box ? { ...st, nodes: st.nodes.map((x) => (x.id === n.id ? { ...x, ...box } : x)) } : st;
        });
      },
      runText: (n, instruction) => void latest.current.runText(n, instruction),
      wireSet: (id, patch) => void latest.current.commit((st) => ({ ...st, wires: st.wires.map((w) => (w.id === id ? { ...w, ...patch } : w)) })),
      describeSound: (n) => void latest.current.describeSound(n),
      kindSet: (id, kind, model, decided, view) => void latest.current.setUndecidedKind(id, kind, model, decided, view),
      // round 7 (I4): touching a node's tabs or fields selects it; its tab's Run and the field's "done writing"
      select: (id) => setSelected((s) => (s.size === 1 && s.has(id) ? s : new Set([id]))),
      runTab: (id) => {
        const n = live.current.every.find((x) => x.id === id);
        const r = n && runForRef.current(n);
        r?.go();
      },
      decide: (id, words) => void latest.current.decideKind(id, words),
      wireRole: (id, label, kind) => void latest.current.setWireRole(id, label, kind),
      dropUndecided: (id) => void latest.current.dropUndecided(id),
      fillFacts: (n) => void (n.in && latest.current.queueFacts([n.in])),
      // round 6 (N7): "Write its prompt" on a real picture's or clip's Prompt tab
      writePrompt: (n) => void latest.current.readShot(n, n.id, true),
      fit: (n, h, live) => {
        if (live) {
          if (n.in) setNodes((list) => flowFilms(list.map((x) => (x.id === n.id ? { ...x, h } : x)), new Set([n.in!])));
          return;
        }
        void latest.current.commit((s) => ({ ...s, nodes: s.nodes.map((x) => (x.id === n.id && x.h !== h ? { ...x, h } : x)) }), "none");
      },
      save: (n, patch) => {
        const { commit: save, patchNodes: patchAll } = latest.current;
        setEditing(null);
        setNaming(null);
        const key = Object.keys(patch)[0] as keyof Node;
        const value = patch[key];
        const blank = typeof value === "string" && !value.trim() && !n[key];
        if (blank && (n.type === "note" || n.type === "text" || n.type === "section")) {
          void save((s) => ({ ...s, nodes: s.nodes.filter((x) => x.id !== n.id) }));
        } else if (Object.entries(patch).some(([k2, v2]) => n[k2 as keyof Node] !== v2 && !(v2 === "" && n[k2 as keyof Node] === undefined))) {
          void patchAll(new Set([n.id]), () => patch);
        }
      },
      generate: (n) => void latest.current.runCard(n),
      retry: (n) => {
        const { commit: save, runCard: run, again: more } = latest.current;
        if (n.made) {
          // Drop the failed version and try once more with the same recipe.
          const failed = n.shown ?? 0;
          void save((st) => ({ ...st, nodes: st.nodes.map((x) => (x.id === n.id ? { ...x, versions: (x.versions ?? []).filter((_, i) => i !== failed), shown: 0 } : x)) }), "none").then(() => {
            const fresh = live.current.every.find((x) => x.id === n.id);
            if (fresh) void more(fresh, n.versions?.[failed]?.prompt);
          });
          return;
        }
        void save((st) => ({ ...st, nodes: st.nodes.filter((x) => x.id !== n.id) }), "none");
        if (n.from) void run(n.from);
      },
      version: (n, i) => latest.current.showVersion(n, i),
      fix: (n) => {
        setSelected(new Set([n.made ? n.id : (n.from ?? n.id)]));
        void latest.current.ask(
          n.made
            ? `A version of this picture failed: "${n.versions?.[n.shown ?? 0]?.error ?? "no reason given"}". Make it again with a prompt that works, keeping the idea, and say what you changed.${/no longer offers|does not match any of the expected tags/.test(n.versions?.[n.shown ?? 0]?.error ?? "") ? " Its model is gone from ElevenLabs: use the closest model in your list instead." : ""}`
            : `This take failed: "${n.error ?? "no reason given"}". Rewrite the card's prompt so it works, keeping the idea, and say what you changed.`,
        );
      },
    }),
    [],
  );

  // Zoom levels blend smoothly: captions and note bodies fade out, section names grow on screen.
  const k = view.k;
  // Section names: one size on screen at every zoom, like Figma's frame names.
  const sectionPx = 12;
  const sections = shown.filter((n) => n.type === "section").sort((a, b) => b.w * b.h - a.w * a.h);
  // edit mode: the film being edited and the cards of its cut (they are its clips while it is edited)
  const editHost = edit ? nodes.find((n) => n.id === edit.host) : undefined;
  const editCards = useMemo(() => (editHost && editHost.type === "section" ? cardsOf(editHost, nodes).filter((n) => !outOfCut.has(n.id)) : []), [editHost, nodes, outOfCut]); // eslint-disable-line
  // the section's cards that are not in the cut: they wait by the frame while it is edited
  const editParked = useMemo(() => (editHost && editHost.type === "section" ? cardsOf(editHost, nodes).filter((n) => outOfCut.has(n.id)) : []), [editHost, nodes, outOfCut]); // eslint-disable-line
  // how many cards each section holds (shown on its name when you hover it)
  const held = new Map<string, number>();
  for (const n of shown) if (n.in && n.type !== "section") held.set(n.in, (held.get(n.in) ?? 0) + 1);
  // round 5 (B5): the film sections on the page; their cards are clips of the film (no tabs, handle or toolbar)
  const filmSecs = useMemo(() => new Set(shown.filter((n) => n.type === "section" && !n.wall && cutOfSection(n, nodes)).map((n) => n.id)), [shown, nodes]);
  // round 5 (B4): each card's hover reach stops halfway to its nearest neighbour on each side ("l,r,t,b", board units)
  const reachOf = useMemo(() => {
    const cards = shown.filter((n) => n.type !== "section" && !n.whole);
    const m = new Map<string, string>();
    for (const a of cards) {
      let l = 1e6,
        r = 1e6,
        t = 1e6,
        b = 1e6;
      for (const o of cards) {
        if (o === a) continue;
        const vy = o.y < a.y + a.h + 60 && o.y + o.h > a.y - 60;
        const vx = o.x < a.x + a.w + 60 && o.x + o.w > a.x - 60;
        if (vy && o.x + o.w <= a.x + 1) l = Math.min(l, a.x - (o.x + o.w));
        if (vy && o.x >= a.x + a.w - 1) r = Math.min(r, o.x - (a.x + a.w));
        if (vx && o.y + o.h <= a.y + 1) t = Math.min(t, a.y - (o.y + o.h));
        if (vx && o.y >= a.y + a.h - 1) b = Math.min(b, o.y - (a.y + a.h));
      }
      m.set(a.id, [l, r, t, b].map((g) => Math.round(Math.max(0, g) / 2)).join(","));
    }
    return m;
  }, [shown]);
  // Only the cards near the screen are drawn (like Figma): what is on screen and half a screen around it, plus the
  // selected and the one being edited. A big page then costs what is in view, not every card on it. Sections stay
  // (few, and they hold the page's shape).
  const items = shown.filter((n) => {
    if (n.type === "section") return false;
    if (selected.has(n.id) || editing === n.id) return true;
    const mx = screen.w * 0.5;
    const my = screen.h * 0.5;
    const l = n.x * k + view.x;
    const t = n.y * k + view.y;
    return l + n.w * k > -mx && t + n.h * k > -my && l < screen.w + mx && t < screen.h + my;
  });
  const one = nodeSel.length === 1 ? nodeSel[0].id : null;
  // Working together: who else has this board open, and telling them my page and selection.
  const people = usePeople(board, me);
  const [shareOpen, setShareOpen] = useState(false);
  const closeShare = useCallback(() => setShareOpen(false), []);
  const [joinOpen, setJoinOpen] = useState(false);
  const selKey = [...selected].join(",");
  useEffect(() => {
    sendPresence(me, { board, page: pageId, selected: selKey ? selKey.split(",") : [] });
  }, [me, board, pageId, selKey]);
  useEffect(() => {
    // Still here: a heartbeat every 10 s, so a quiet person does not vanish; gone when the window closes.
    const beat = setInterval(() => sendPresence(me, { board, page: live.current.page }), 10000);
    const bye = () => me && void fetch("/api/presence", { method: "POST", body: JSON.stringify({ id: me.id, gone: true, board }), keepalive: true });
    window.addEventListener("pagehide", bye);
    return () => {
      clearInterval(beat);
      window.removeEventListener("pagehide", bye);
    };
  }, [me, board]);
  /** Go to where someone is: their page, centred on their cursor. */
  const goToPerson = (p: Person) => {
    if (p.page && p.page !== pageId && pages.some((x) => x.id === p.page)) goPage(p.page);
    setTimeout(() => {
      const r = area.current?.getBoundingClientRect();
      if (!r) return;
      const kk = live.current.view.k;
      setView({ x: r.width / 2 - p.x * kk, y: r.height / 2 - p.y * kk, k: kk });
    }, 30);
  };
  // Details follow the selection while they are open (double-click or ⌘J opens them); with nothing selected they close.
  useEffect(() => {
    if (!selected.size) setPanel(false);
  }, [selected.size]);
  useEffect(() => {
    // with Claude open, selecting attaches to the chat and the chat stays; Details is one tab away
    if (one && !(rightTab === "claude" && chatOpen)) setRightTab("details");
    // A breakdown shot: the film on the board and its timeline jump to where the shot starts.
    const n = one ? everyId.get(one) : undefined;
    const film = n ? filmOfCard(n) : undefined;
    const t = Number(n?.shot?.start);
    if (n?.shot && film && !n.shot.still && Number.isFinite(t) && /-shot-\d+$/.test(n.id)) {
      const el = playerFor(film);
      el.pause();
      el.currentTime = t + 0.01;
    }
  }, [one]); // eslint-disable-line react-hooks/exhaustive-deps
  const showClaude = rightTab === "claude" && chatOpen;
  // The picture editor (src/PictureEditor.tsx): opened by Edit on a picture, it takes the right panel's place; opening
  // Claude closes it, and it closes when its picture goes.
  const peId = usePictureEditorId();
  const peNode = peId ? everyId.get(peId) : undefined;
  useEffect(() => {
    if (peId && (showClaude || !peNode || peNode.type !== "image")) closePictureEditor();
  }, [peId, showClaude, peNode]);
  // round 7 (P1): the right panel follows the selection: a picture gets its editor, anything else its Details
  useEffect(() => {
    if (showClaude) return;
    const n = nodeSel.length === 1 ? nodeSel[0] : undefined;
    const pic = !!n && n.type === "image" && !!n.src && !n.whole;
    if (peId && n && n.id !== peId) {
      closePictureEditor();
      if (pic) openPictureEditor(n.id);
      else setPanel(true);
    } else if (panel && pic) {
      setPanel(false);
      openPictureEditor(n!.id);
    }
  }, [one, panel]); // eslint-disable-line react-hooks/exhaustive-deps
  // The right panel: the details of one selected thing (it opens again for the next thing you select), or Claude.
  // Several selected: the selection bar has what they need, so the details stay shut.
  const rightOpen = ui && (showClaude || (panel && nodeSel.length >= 1));
  /** Close the right panel, whatever it shows. */
  const closePanel = () => {
    setChatOpen(false);
    setRightTab("details");
    setPanel(false);
    setPinned(false);
  };
  /** ⌘J and double-click: the details of what is selected, as a panel on the right (it closes with nothing selected). */
  const togglePanel = () => {
    if (peId && !showClaude) return closePictureEditor();
    if (panel && !showClaude) return setPanel(false);
    if (!nodeSel.length) return;
    // round 7 (P1): a picture's panel is its editor
    if (nodeSel.length === 1 && nodeSel[0].type === "image" && nodeSel[0].src && !nodeSel[0].whole) return openPictureEditor(nodeSel[0].id);
    setChatOpen(false);
    setRightTab("details");
    setPanel(true);
  };
  /** Annotate (C, the tool pill): the selected card's annotation box in Details; with nothing selected, the next card clicked. */
  const annotate = () => {
    // Annotate is Draw now (round 5, D1): the pen, on the board and its cards
    if (!locked) return setDrawing((d) => !d);
    if (nodeSel.length !== 1) return setAnnotating((a) => !a);
    setAnnotating(false);
    setChatOpen(false);
    setRightTab("details");
    setPanel(true);
    setFocusComment((f) => f + 1);
  };
  useEffect(() => {
    if (annotating && one) annotate();
  }, [one]); // eslint-disable-line react-hooks/exhaustive-deps
  flowKeys.current = {
    add: () => {
      const p = pointer.current;
      openAdd(p ? { x: p.x, y: p.y } : { x: boardMid - 160, y: window.innerHeight / 2 - 200 }, p ? toWorld(p.x, p.y) : undefined);
    },
    annotate,
    ask: () => (showClaude ? setComposerFocus((f) => f + 1) : setBarFocus((f) => f + 1)),
    details: togglePanel,
  };
  // each right panel's header: Claude's has Chat / Annotations tabs like the Studio's column; Details is its name
  const panelTabs = (
    <div className="ins-tabs fl-phead">
      {showClaude ? (
        <span className="sc-tabs fl-ptabs" role="tablist">
          {(
            [
              ["chat", "Chat"],
              ["notes", "Annotations"],
            ] as const
          ).map(([k, n]) => (
            <button key={k} role="tab" aria-selected={boardPane === k} className={boardPane === k ? "on" : ""} onClick={() => setBoardPane(k)}>
              {n}
            </button>
          ))}
        </span>
      ) : (
        <span className="fl-ptitle">Details</span>
      )}
      <span className="ins-tabs-gap" />
      <button className="icon ins-close fl-ib" title={showClaude ? "Close" : "Close  ⌘J"} aria-label="Close" onClick={closePanel}>
        {FI.close}
      </button>
    </div>
  );
  toggleChat.current = () => {
    if (showClaude) {
      setChatOpen(false);
      setRightTab("details");
    } else {
      setRightTab("claude");
      setChatOpen(true);
      setReceipt("");
    }
  };
  // Space: play or pause the selected shot or clip (its player in the panel), or the selected film or sound.
  playPause.current = () => {
    const a = activePlayer();
    if (a) return a.toggle();
    const n = one ? everyId.get(one) : undefined;
    const film = n?.type === "video" && n.whole ? n.src : n?.type === "sound" ? n.audio?.film : undefined;
    if (!film) return;
    const el = playerFor(film);
    if (el.paused) void el.play();
    else el.pause();
  };
  /** A shot's frame, chosen by stepping its film: a new still from that moment becomes its picture. */
  const shotFrame = async (id: string, t: number) => {
    const n = everyId.get(id);
    if (!n?.src || !n.shot) return;
    const film = n.src.replace(/\/[^/]+$/, ".mp4");
    try {
      const r = await fetch("/api/frame", { method: "POST", body: JSON.stringify({ film, t, next: n.src }) });
      const d = (await r.json()) as { src?: string; error?: string };
      if (!d.src) throw new Error(d.error ?? "Could not keep that frame");
      await patchNodes(new Set([id]), (x) => ({ src: d.src, shot: { ...x.shot, frame: Math.round(t * 1000) / 1000 } }));
    } catch (err) {
      setError(String((err as Error).message ?? err));
    }
    setStepped(film, null);
  };
  // Like ElevenLabs Flows: the board runs to the window's edges and everything else floats over it (the groups top left
  // and top right, the tool pill and chat bar at the bottom, the Structure, Claude and Details panels). Only Assets
  // makes the board an inset card beside it.
  const panelPx = panelW;
  const floats = rightOpen;
  const inset = { left: 0, top: 0, right: 0, bottom: 0 };
  const leftEdge = inset.left + 12;
  const rightEdge = inset.right + 12;
  /** The middle of the board on screen: the tool pill and chat bar centre on it. */
  const boardMid = Math.round(inset.left + (window.innerWidth - inset.left - inset.right) / 2);
  /** Where a floating right panel's left edge is, so the bottom right buttons keep clear of it. */
  const rightRoom = rightOpen ? panelPx + 24 : 0;
  const canvasSize = { w: window.innerWidth - inset.left - inset.right, h: window.innerHeight - inset.top - inset.bottom };
  /** Undo or redo one step (⌘Z, ⇧⌘Z, and the buttons by the zoom). */
  const stepBack = (again: boolean) =>
    void queue.current.then(() => {
      const from = again ? redo : undo;
      const step = from.current.pop();
      const every = live.current.every;
      if (step) void commit(applyStep(step, 1), again ? "redo" : "undo").then(() => followCuts(every));
    });
  startFind.current = () => {
    if (!nav) setNav(true);
    setLeftTab("layers");
    setFinding(true);
    setTimeout(() => searchInput.current?.select(), nav ? 0 : 60);
  };
  /** What the left panel's search finds: the cards on this page (Enter steps through them), or on every project. */
  const foundOnPage = matches ? shown.filter((n) => matches.has(n.id) && (n.type !== "section" || findOpts.kind === "sections")).slice(0, 80) : [];
  const foundText = (n: Node) => (n.title || n.caption?.split("\n")[0] || n.text?.split("\n")[0] || n.prompt || (n.name ? `@${n.name}` : "") || n.url || n.type).slice(0, 90);
  const found = (
    <>
      <div className="sb-found-head">
        <span>
          {search.all
            ? search.q.trim().length > 1
              ? `${wide.length}${wide.length >= 40 ? "+" : ""} in every project`
              : "Type a little more"
            : matches
              ? search.at >= 0 && matches.size
                ? `${Math.min(search.at, matches.size - 1) + 1} of ${matches.size} on this page`
                : `${matches.size} on this page`
              : ""}
        </span>
        <button
          className={`sb-scope${search.all ? " on" : ""}`}
          title={search.all ? "Search this page only" : "Search every project"}
          onClick={() => {
            openEverywhere();
            setSearch((s) => ({ ...s, all: !s.all }));
            searchInput.current?.focus();
          }}
        >
          All projects
        </button>
      </div>
      <div className="sb-found-list">
        {search.all
          ? wide.map(({ board: b, page: pg, node: n, text }) => (
              <button key={`${b.id}:${n.id}`} className="sb-hit" onClick={() => goElsewhere(b, n)}>
                <span className="sb-thumb">{(n.type === "image" || n.type === "video") && n.src && !/\.(pdf|svg)$/i.test(n.src) ? <img src={small(n.src, 160, n.type === "video" ? 0.5 : undefined)} alt="" loading="lazy" /> : Icon.note}</span>
                <span className="sb-hit-text">
                  <span>{text.slice(0, 90)}</span>
                  <small>
                    {b.name} · {pg}
                  </small>
                </span>
              </button>
            ))
          : foundOnPage.map((n, i) => (
              <button
                key={n.id}
                className={`sb-hit${selected.has(n.id) ? " on" : ""}`}
                onClick={() => {
                  frame([n]);
                  setSelected(new Set([n.id]));
                  setSearch((s) => ({ ...s, at: shown.filter((x) => matches?.has(x.id)).findIndex((x) => x.id === n.id) ?? i }));
                }}
              >
                <span className="sb-thumb">{(n.type === "image" || n.type === "video") && n.src && !/\.(pdf|svg)$/i.test(n.src) ? <img src={small(n.src, 160, n.type === "video" ? 0.5 : undefined)} alt="" loading="lazy" /> : n.type === "link" ? Icon.link : n.type === "text" ? Icon.text : Icon.note}</span>
                <span className="sb-hit-text">
                  <span>{foundText(n)}</span>
                </span>
              </button>
            ))}
        {(search.all ? wide.length : foundOnPage.length) ? null : search.q.trim() ? <div className="sb-empty">Nothing found</div> : null}
      </div>
    </>
  );
  openChat.current = () => {
    setRightTab("claude");
    setChatOpen(true);
    setReceipt("");
    setTimeout(() => setComposerFocus((f) => f + 1), 30);
  };
  // Every dock tool works the same way (like Figma's): it becomes the tool, and the next click or drag places it.
  const dockAction = (a: DockAction) => {
    if (a === "file") fileInput.current?.click();
    else setTool((t) => (t === a ? "move" : a));
  };
  /** Drag a panel's inner edge to resize it; double-click puts it back. */
  const resize = (side: "nav" | "panel") => (e: RPointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const start = e.clientX;
    const from = side === "nav" ? navW : panelPx;
    // Claude and Details share one width and one minimum
    const min = 260;
    document.body.style.cursor = "ew-resize";
    // the panels follow the pointer at once (no easing), one update a frame
    document.body.classList.add("resizing");
    let raf = 0;
    let x = start;
    const move = (ev: PointerEvent) => {
      x = ev.clientX;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const d = x - start;
        if (side === "nav") setNavW(Math.round(Math.min(440, Math.max(200, from + d))));
        else setPanelW(Math.round(Math.min(560, Math.max(min, from - d))));
      });
    };
    const up = () => {
      document.body.style.cursor = "";
      document.body.classList.remove("resizing");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const selBox = nodeSel.length ? bounds(nodeSel) : null;

  /** A picture or link dragged in from a browser: downloaded into the project when it is a picture, else a link card. */
  const dropWeb = async (src: string, page: string, at: { x: number; y: number }) => {
    setReceipt("Bringing it onto the board…");
    const r = await fetch(`/api/bring-media?board=${encodeURIComponent(board)}`, { method: "POST", body: JSON.stringify({ items: [{ link: src, url: page || undefined }] }) }).catch(() => null);
    const [got] = ((await r?.json().catch(() => [])) ?? []) as { src?: string; kind?: "image" | "video"; w?: number; h?: number; url?: string | null }[];
    setReceipt("");
    if (!got?.src) return page ? addLink(page, at) : setReceipt("That could not be brought in.");
    const h = Math.round(Math.min(640, Math.max(160, 200 / live.current.view.k)));
    const w = Math.round((h * (got.w || 4)) / (got.h || 3));
    add([{ type: got.kind === "video" ? "video" : "image", x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2), w, h, src: got.src, ...(got.url || page ? { url: got.url ?? page } : {}) }]);
  };

  // The box you ask Claude in: at the bottom of the Claude panel (what is selected is attached).
  const claudePicker = (
    <ClaudePicker
      claudeEffort={claudeEffort}
      onClaudeEffort={(id) => {
        setClaudeEffort(id);
        try {
          localStorage.setItem("claudeEffort", id);
        } catch {
          /* remembered next time only */
        }
      }}
      claudeModel={claudeModel}
      onClaudeModel={(id) => {
        setClaudeModel(id);
        try {
          localStorage.setItem("claudeModel", id);
        } catch {
          /* remembered next time only */
        }
      }}
    />
  );
  const composerEl = (
      <Composer
        askOnly={locked}
        foot={claudePicker}
        strip={strip}
        onAdd={(what) => {
          if (what === "note" || what === "text" || what === "section") setTool(what);
          else if (what === "file") fileInput.current?.click();
          else if (what === "shot") newBlock();
          else if (what === "strip") setStrip((v) => !v);
        }}
        attached={nodeSel}
        made={madeTarget}
        draft={nextCard}
        setup={setup}
        writing={writing}
        receipt={receipt}
        focus={composerFocus}
        onAsk={(text, files) => {
          // asked beside the Studio: about the cut open there, the way ⌘K asks
          const cut = studio && (studioChat || !!edit) && !studioAway ? studioCut.current : null;
          void ask(cut ? `${text}\n\n(Studio: this is about the cut open in the Studio. Its edit file is ${cut.path} (id ${cut.id}, film ${cut.film}): read it first, then change it with "studio" in your block. Give the change a short plain label.)` : text, undefined, false, files);
        }}
        board={board}
        onRun={(words) => {
          // Your own words, run as written (no Claude): a new picture from what is selected.
          if (words) return void make([{ prompt: words, refs: nodeSel.filter((n) => n.type === "image" || n.type === "video").map((n) => n.id) }], target);
          if (madeTarget) void again(madeTarget);
        }}
        onDraft={setNextCard}
        onDetach={(id) => setSelected((sel) => new Set([...sel].filter((x) => x !== id)))}
        onStop={() => asking.current?.abort()}
        onChat={() => {
          setRightTab("claude");
          setChatOpen(true);
          if (setup && !setup.agent.ready) {
            // the chip says "Sign Claude in": it does, in the browser
            setReceipt("The Claude sign-in page is open in your browser. Approve it there; if it shows a code, paste it in the Claude panel.");
            void signInClaude()
              .then((ok) => {
                setReceipt(ok ? "Claude is connected" : "Claude is not signed in yet");
                void fetch("/api/setup").then((r) => r.json()).then(setSetup);
              })
              .catch((e) => setReceipt(String(e.message ?? e)));
          } else setReceipt("");
        }}
        chatShown={showClaude && rightOpen}
        onDismiss={() => setReceipt("")}
        onSetup={() => setKeyOpen(true)}
      />
  );

  // The Claude panel: on the board's right, or beside the Studio (studioChat), the same conversation either way.
  /** Asked beside the Studio: about the cut open there, the way ⌘K asks. */
  const askBeside = (text: string, files?: string[]) => {
    const cut = studio && (studioChat || !!edit) && !studioAway ? studioCut.current : null;
    void ask(cut ? `${text}\n\n(Studio: this is about the cut open in the Studio. Its edit file is ${cut.path} (id ${cut.id}, film ${cut.film}): read it first, then change it with "studio" in your block. Give the change a short plain label.)` : text, undefined, false, files);
  };
  // Beside the Studio: one header row (Chat, Annotations), an empty state about the cut, the box asks about the cut
  const besideTabs = (
    <span className="sc-tabs" role="tablist">
      {(
        [
          ["chat", "Chat"],
          ["notes", "Annotations"],
        ] as const
      ).map(([k, n]) => (
        <button key={k} role="tab" aria-selected={studioPane === k} className={studioPane === k ? "on" : ""} onClick={() => setStudioPane(k)}>
          {n}
        </button>
      ))}
    </span>
  );
  const besideEmpty = (
    <div className="sc-empty">
      <span className="sc-empty-ic">{Icon.sparkle}</span>
      <b>Direct Claude</b>
      <p>Say what you want. Claude can look through this film&apos;s clips and help you think through the cut.</p>
      <div className="sc-ideas">
        {["What's in this film?", "Help me plan this cut", "Suggest a look"].map((t) => (
          <button key={t} onClick={() => askBeside(t)}>
            {t}
          </button>
        ))}
      </div>
    </div>
  );
  const chatFor = (onClose: () => void, beside = false) => (
    <Chat
      empty={beside ? besideEmpty : undefined}
      body={beside ? (studioPane === "notes" ? <div className="studio-notes-host" /> : undefined) : boardPane === "notes" ? <NotesList nodes={nodes} pages={pages} onGo={goNode} /> : undefined}
      extra={
        <>
          {!guest ? (
            <button
              className={`ghost${follow ? " on" : ""}`}
              title={follow ? "Following Claude: what Claude changes opens here" : "Follow Claude: watch what Claude changes, live"}
              aria-label="Follow Claude"
              onClick={() => {
                localStorage.setItem("follow-claude", follow ? "off" : "on");
                setFollow(!follow);
              }}
            >
              {Icon.eye}
            </button>
          ) : null}
        </>
      }
      tabs={beside ? besideTabs : panelTabs}
      composer={beside ? <Composer {...composerEl.props} askOnly placeholder="Describe what you want to change..." foot={claudePicker} onAsk={askBeside} /> : composerEl}
      messages={chat}
      live={liveReply}
      writing={writing}
      ready={setup?.agent ?? null}
      onGo={(id) => goNode(id)}
      onAnswer={(text) => void ask(text)}
      onFocusBox={() => setComposerFocus((f) => f + 1)}
      selection={nodeSel}
      past={pastChats}
      onClear={() => {
        setChat([]);
        setReceipt("");
        void fetch(`/api/agent?board=${encodeURIComponent(board)}`, { method: "DELETE" })
          .then((r) => r.json())
          .then((d: { past?: PastChat[] }) => setPastChats(d.past ?? []));
      }}
      onResume={(i) => {
        setReceipt("");
        void fetch(`/api/agent?board=${encodeURIComponent(board)}&past=${i}`, { method: "PUT" })
          .then((r) => r.json())
          .then((d: { messages?: ChatMessage[]; past?: PastChat[] }) => {
            setChat(d.messages ?? []);
            setPastChats(d.past ?? []);
          });
      }}
      onClose={onClose}
      onCheck={() => void fetch("/api/setup").then((r) => r.json()).then(setSetup)}
      nodeOf={(id) => everyId.get(id)}
    />
  );
  // Claude's placeholder is wired to the shot it is made from from the start, as the picture will be
  const thinkingWire = thinking?.from && thinking.page === pageId && byId.has(thinking.from) ? thinking : null;
  // what is wired into each node's tabs, with the node it comes from
  const wiredInto = useMemo(() => {
    const m = new Map<string, Wired[]>();
    for (const w of wires) {
      const from = w.label ? everyId.get(w.from) : undefined;
      if (from) m.set(w.to, [...(m.get(w.to) ?? []), { w, from }]);
    }
    return m;
  }, [wires, everyId]);
  /**
   * The Run of a node, now in its toolbar (round 4: the prompt band under made nodes is gone) and on ⌘↵: a made node
   * runs its prompt, a Text node answers its instruction, a real picture or clip with inputs wired in is remade.
   */
  const runFor = (n: Node): { name: string; tip: string; go: () => void; four?: () => void } | undefined => {
    // round 7: the open tab is what Run makes. Prompt writes text (a better prompt, in place); another kind's tab on a
    // card that already has its own makes a new card of that kind beside it, wired from it
    const tab = tabsOf(n).length ? (n.view ?? firstTab(n)) : undefined;
    const kindName7 = (t: TabId) => (t === "clip" ? "clip" : t === "sound" ? "sound" : "picture");
    if (tab === "prompt" && isMade(n)) return { name: "Improve", tip: `Rewrite your words into a better ${madeKind(n)} prompt  ⌘↵`, go: () => void improvePrompt(n) };
    if (tab && tab !== "prompt" && tab !== firstTab(n) && !freshMade(n) && (isMade(n) || ((n.type === "image" || n.type === "video") && !!n.src)) && !(n.type === "audio" && tab !== "sound")) {
      const k = kindOfTab(tab)!;
      return { name: `Make a ${kindName7(tab)}`, tip: `A new ${kindName7(tab)} beside it, made from this  ⌘↵`, go: () => void runAs(n, k) };
    }
    if (n.made) {
      const again = !!n.versions?.some((v) => v.src) && (wiredInto.get(n.id) ?? []).some((x) => !(n.versions?.[n.shown ?? 0]?.from ?? n.made!.refs ?? []).some((k) => k === x.from.id || k === `${x.from.id}:${x.w.label}`));
      return { name: again ? "Rerun" : "Run", tip: "Run  ⌘↵", go: () => void runMade(n, "one", n.made!.prompt ?? ""), four: n.made.kind === "image" ? () => void runMade(n, "four", n.made!.prompt ?? "") : undefined };
    }
    if (n.type === "audio" && n.say) return { name: "Run", tip: "Run  ⌘↵", go: () => void runMade(n, "one", n.say!.text ?? "") };
    if (n.type === "note" && n.plain) {
      const instruction = (n.ask ?? n.text ?? "").trim();
      return instruction ? { name: n.ask ? "Run again" : "Run", tip: "Claude answers it, with what is wired in  ⌘↵", go: () => void runText(n, instruction) } : undefined;
    }
    if ((n.type === "image" || n.type === "video") && n.src && wiredInto.get(n.id)?.length)
      return { name: "Remake", tip: "Make a new one beside it, with what is wired in  ⌘↵", go: () => void remakeNode(n, n.type === "video" || (wiredInto.get(n.id) ?? []).some((x) => x.w.kind === "clip") ? "video" : "image") };
    return undefined;
  };
  /**
   * Round 7: Run on a Prompt tab writes text: the node's own words rewritten into a better prompt for its kind, in place
   * (one ⌘Z back). What is wired in goes along as context; it is not copied into the prompt.
   */
  const improvePrompt = async (n: Node) => {
    if (locked) return;
    const own = (n.made?.prompt ?? n.say?.text ?? "").trim();
    const context = wiredWords(n.id);
    if (!own && !context) return setError("Write something to improve first.");
    const kind = madeKind(n);
    const how =
      kind === "clip"
        ? "a video generator: who or what, the action over time, the camera and its movement, light, pace"
        : kind === "sound"
          ? n.say?.kind === "voice"
            ? "a text to speech voice: keep every word that is said exactly, only fix punctuation so it reads naturally"
            : n.say?.kind === "music"
              ? "a music generator: genre, mood, tempo, instruments, how it builds"
              : "a sound effect generator: the sound itself, its source, texture, space and length, nothing visual"
          : "a picture generator: subject, setting, framing, light, colour, style";
    const instruction = own
      ? `Rewrite the user's words into one strong prompt for ${how}. Keep their intent and any @names. Only the prompt, nothing else.`
      : `Write one strong prompt for ${how}, from what is wired in (it stays wired in, so add what it leaves open rather than repeating it). Only the prompt, nothing else.`;
    const working = (t: string | null) => window.dispatchEvent(new CustomEvent("shutta:working", { detail: { id: n.id, text: t } }));
    working("Improving the prompt...");
    try {
      const r = await fetch("/api/text-run", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ instruction, context: [own ? `The user's words:\n${own}` : "", context ? `Wired in:\n${context}` : ""].filter(Boolean).join("\n\n"), pictures: [] }) });
      const d = (await r.json()) as { text?: string; error?: string };
      const t = d.text?.trim();
      if (!r.ok || !t) throw new Error(d.error ?? "Claude did not answer.");
      await patchNodes(new Set([n.id]), (x) => (x.made ? { made: { ...x.made, prompt: t } } : x.say ? { say: { ...x.say, text: t } } : {}));
      setReceipt("Prompt improved  ⌘Z to undo");
    } catch (err) {
      setError(String((err as Error).message ?? err));
    } finally {
      working(null);
    }
  };
  /**
   * Round 7: Run on another kind's tab of a card that has its own (a made picture's Clip tab, a clip's Sound tab): a new
   * made node of that kind beside it, wired from it by the one wiring rule, with its prompt; selected, and it runs.
   */
  const runAs = async (n: Node, kind: MadeKind) => {
    if (locked) return;
    const all = live.current.nodes;
    let outer: Node = n;
    for (let p = n.in ? all.find((x) => x.id === n.in) : undefined; p; p = p.in ? all.find((x) => x.id === p!.in) : undefined) outer = p;
    const prompt = kind === "sound" ? "" : (n.made?.prompt ?? deconstruct(n, kind === "clip" ? "video" : "image") ?? "");
    const base: Node = { id: uid(kind === "sound" ? "audio" : kind === "clip" ? "clip" : "picture"), type: "image", page: n.page, x: 0, y: 0, w: 10, h: 10, made: { prompt, model: DEFAULT_MODEL.image, kind: "image", params: {}, refs: [] }, versions: [], shown: 0 };
    const shaped = shapeOf(base, kind, kind === "sound" ? soundKindOf(wordsOf(n)) : undefined);
    const spot = freeSpot(all.filter((o) => o.page === n.page && (!o.in || o.type === "section")), { x: outer.x + outer.w + 80, y: n.y, w: shaped.w, h: shaped.h });
    const node: Node = { ...shaped, x: Math.round(spot.x), y: Math.round(spot.y), view: undefined };
    // what it gives: itself as it is (a clip its clip, a picture its picture), never the tab Run was pressed on
    const land = wireRule({ ...n, view: undefined }, node, []);
    const wire: Wire | undefined = refused(land) ? undefined : { id: uid("wire"), from: n.id, to: node.id, label: land.label, kind: land.kind };
    if (wire && wire.kind !== "text" && node.made) node.made.refs = [n.id];
    await commit((st) => ({ ...st, nodes: [...st.nodes, node], wires: wire ? [...st.wires, wire] : st.wires }));
    setSelected(new Set([node.id]));
    live.current = { ...live.current, every: [...live.current.every, node], wires: wire ? [...live.current.wires, wire] : live.current.wires };
    await runMade(node, "one", prompt);
  };
  const runForRef = useRef(runFor);
  runForRef.current = runFor;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("textarea, input")) return;
      const ids = [...live.current.selected];
      if (ids.length !== 1 || live.current.locked) return;
      const n = live.current.every.find((x) => x.id === ids[0]);
      const r = n && runForRef.current(n);
      if (!r) return;
      e.preventDefault();
      r.go();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const wiresEl = (
    <Wires
      key="wires"
      zoom={k}
      wires={thinkingWire ? [...wires, { id: "claude-thinking", from: thinkingWire.from!, to: "claude-thinking" }] : wires}
      nodes={thinkingWire ? new Map([...byId, ["claude-thinking", { id: "claude-thinking", type: "image", page: pageId, x: thinkingWire.x, y: thinkingWire.y, w: thinkingWire.w, h: thinkingWire.h } as Node]]) : byId}
      selected={selected}
      draft={draft}
      onSelect={(id, addTo) => setSelected((s) => (addTo ? new Set([...s, id]) : new Set([id])))}
      onLift={(id, x, y) => {
        const w = wires.find((v) => v.id === id);
        const from = w && nodes.find((n) => n.id === w.from);
        if (w && from && !locked) startConnectRef.current({ clientX: x, clientY: y }, from, w);
      }}
      onDelete={
        locked
          ? undefined
          : (id) => {
              setSelected((s) => new Set([...s].filter((x) => x !== `wire:${id}`)));
              void commit((s) => ({ ...s, wires: s.wires.filter((w) => w.id !== id) }));
            }
      }
    />
  );
  return (
    <AssetsContext.Provider value={assets}>
    <div
      ref={area}
      className={`canvas tool-${tool}${locked ? " locked" : ""}${covered ? " covered" : ""}${floats ? " panel-floats" : ""}`}
      style={
        {
          ...dotGrid(view),
          ...inset,
          "--nav-w": `${navW}px`,
          "--panel-w": `${panelPx}px`,
        } as React.CSSProperties
      }
      onPointerDown={onBackgroundDown}
      onPointerMove={(e) => {
        pointer.current = { x: e.clientX, y: e.clientY };
        const w = toWorld(e.clientX, e.clientY);
        sendPresence(me, { board, page: pageId, x: Math.round(w.x), y: Math.round(w.y), cursor: true });
      }}
      onPointerLeave={() => sendPresence(me, { board, page: pageId, cursor: false })}
      onMouseDown={(e) => {
        // Clicking a button never takes the keyboard focus, so Enter and Space keep working on the canvas.
        if ((e.target as Element).closest(".bar button, .zoom-chip button, .sidebar button, .inspector button, .strip button, .top-where button, .top-tools button")) e.preventDefault();
      }}
      onDoubleClick={(e) => {
        // a section's outline under a card's reach zone (the hover ring around a card near the edge): still the outline
        // (and a selected section's resize handles, which sit on its outline)
        const tg = e.target as Element;
        if (!editRef.current && !locked && (tg.classList.contains("fl-reach") || (tg.classList.contains("rz") && tg.closest(".section")))) {
          const p = toWorld(e.clientX, e.clientY),
            band = 8 / view.k;
          const sec = shown
            .filter((n) => n.type === "section" && p.x > n.x - band && p.x < n.x + n.w + band && p.y > n.y - band && p.y < n.y + n.h + band)
            .filter((n) => p.x - n.x < band || n.x + n.w - p.x < band || p.y - n.y < band || n.y + n.h - p.y < band)
            .sort((a, b) => a.w * a.h - b.w * b.h)[0];
          if (sec) return handlers.fitSection?.(sec);
        }
        let hitId = (e.target as Element).closest("[data-id]")?.getAttribute("data-id");
        const onCard = !!hitId;
        if (!hitId && (e.target === e.currentTarget || (e.target as Element).classList.contains("world"))) {
          // a section's empty inside lets clicks through: the smallest film section under the pointer
          const p = toWorld(e.clientX, e.clientY);
          hitId = shown
            .filter((n) => n.type === "section" && p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h && (cutOfSection(n, nodes) || oneFilmIn(n)))
            .sort((a, b) => a.w * a.h - b.w * b.h)[0]?.id;
          // a section that holds one film (a vlog and its note): its empty inside opens that film too
          const only = hitId ? oneFilmIn(nodes.find((n) => n.id === hitId)!) : undefined;
          if (only && !cutOfSection(nodes.find((n) => n.id === hitId)!, nodes)) hitId = only.id;
        }
        const hitNode = hitId ? nodes.find((n) => n.id === hitId) : undefined;
        // a card that is no film itself (a sound, a still) opens the film of the section it sits in
        const hostOfHit = hitNode ? editHostOf(hitNode) : undefined;
        const sv = hitNode ? (studioVideoOf(hitNode) ?? (hostOfHit ? studioVideoOf(hostOfHit) : null)) : null;
        // a section's outline (the band along its edge, ~8 px on screen, and its title row) is the section's own
        // double-click (fit it); only its inside opens the film
        const onOutline = (() => {
          if (hitNode?.type !== "section") return false;
          if ((e.target as Element).closest(".section-title")) return true;
          const p = toWorld(e.clientX, e.clientY),
            band = 8 / view.k;
          return p.x - hitNode.x < band || hitNode.x + hitNode.w - p.x < band || p.y - hitNode.y < band || hitNode.y + hitNode.h - p.y < band;
        })();
        // C5: a lone clip card is a card (its Details), not a timeline; a section's empty inside still opens its film
        if (sv && !onOutline && !(onCard && loneClip(hitNode!)) && !(e.target as Element).closest("textarea, input, .player")) return void (enterEdit(hitNode!, sv) || openFilm(sv));
        // in edit mode, a double-click on empty board goes back to the board
        if (editRef.current && !hitId) return exitEdit(true);
        // and it closes the picture editor (round 6)
        if (!hitId && peId) return closePictureEditor();
        // round 6 (N14): on empty board it brings the left panel back to its own tab, Layers
        if (!hitId && leftTab === "explore") setLeftTab("layers");
        // double-click on empty canvas does nothing (a note comes from the Add menu or N)
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const id = (e.target as Element).closest("[data-id]")?.getAttribute("data-id");
        if (id && !selected.has(id)) setSelected(new Set([id]));
        setMenu({ x: e.clientX, y: e.clientY });
      }}
      onDragOver={(e) => {
        e.preventDefault();
        // a file from Finder, a Studio piece, a picture from a browser: the section it would land in lights up
        if (!locked) markDropTargetAt(e.clientX, e.clientY);
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget || !(e.currentTarget as Element).contains(e.relatedTarget as globalThis.Node)) clearDropTarget();
      }}
      onDrop={(e) => {
        e.preventDefault();
        clearDropTarget();
        if (locked) return;
        if (e.dataTransfer.types.includes(PIECE_MIME)) {
          try {
            void pieceToBoard(JSON.parse(e.dataTransfer.getData(PIECE_MIME)) as Piece, toWorld(e.clientX, e.clientY));
          } catch {}
          return;
        }
        const at = toWorld(e.clientX, e.clientY);
        if (e.dataTransfer.files.length) return void addFiles([...e.dataTransfer.files], at);
        // from a browser: a picture (or a Cosmos shot) comes in as a picture, any other link as a link card, text as a note
        const html = e.dataTransfer.getData("text/html");
        const plain = e.dataTransfer.getData("text/plain").trim();
        const img = html.match(/<img[^>]+src=["'](https?:[^"']+)/i)?.[1]?.replace(/&amp;/g, "&");
        const link = e.dataTransfer.getData("text/uri-list").split(/\r?\n/).map((l) => l.trim()).find((l) => /^https?:\/\//.test(l)) ?? (/^https?:\/\/\S+$/.test(plain) ? plain : "");
        if (img || link) return void dropWeb(img ?? link, link, at);
        if (plain) add([{ type: "note", x: Math.round(at.x), y: Math.round(at.y), w: 280, h: 140, text: plain }]);
      }}
    >
      <div
        className="world"
        style={
          {
            transform: `translate(${view.x}px, ${view.y}px) scale(${k})`,
            "--cap": smooth(k, 0.16, 0.3),
            "--body": smooth(k, 0.12, 0.22),
            "--label": `${sectionPx / k}px`,
            "--inv": 1 / k,
            "--ww": wireWeight(k),
          } as React.CSSProperties
        }
      >
        {/* wires run above the sections and under the cards */}
        {[...sections, ...items].flatMap((n, i) => {
          const el = (
          <Item
            key={n.id}
            node={n}
            near={k > 0.3}
            tiny={n.type === "section" && (n.w * k < 48 || (!!n.in && k < 0.15))}
            count={n.type === "section" ? (held.get(n.id) ?? 0) : undefined}
            film={n.type === "section" && !n.wall && !!cutOfSection(n, nodes)}
            selected={selected.has(n.id)}
            handle={one === n.id && editing !== n.id && !locked}
            editing={editing === n.id}
            dim={(!!matches && !matches.has(n.id) && n.type !== "section") || outOfCut.has(n.id)}
            flash={flash.has(n.id)}
            picked={picks.has(n.id)}
            walled={!!n.in && !!byId.get(n.in)?.wall}
            zones={Math.min(n.w, n.h) * k < 40 || k < 0.12 ? "" : "trbl".replace(new RegExp(`[${wiredSides.get(n.id) ?? "_"}]`, "g"), "")}
            inputs={n.type === "generate" ? (cardInfo.get(n.id)?.inputs ?? 0) : 0}
            takes={n.type === "generate" ? (cardInfo.get(n.id)?.takes ?? 0) : 0}
            unknown={n.type === "generate" ? (cardInfo.get(n.id)?.unknown ?? "") : ""}
            on={handlers}
            locked={locked}
            naming={naming === n.id}
            wired={wiredInto.get(n.id)}
            chromeless={n.type !== "section" && (n.w * k < 120 || n.h * k < 48)}
            narrow={n.w * k < 250}
            inFilm={!!n.in && filmSecs.has(n.in) && n.type !== "section"}
            reach={reachOf.get(n.id)}
          />
          );
          return i === sections.length ? [wiresEl, el] : [el];
        })}
        {items.length ? null : wiresEl}
        <Cursors people={people} page={pageId} byId={byId} />
        {ghosts
          .filter((g) => g.page === pageId)
          .map((g) => (
            <div key={g.id} className="node drop-ghost" style={{ left: g.x, top: g.y, width: g.w, height: g.h }}>
              {g.look ? <img src={g.look} alt="" draggable={false} /> : <span className="media-wait" />}
            </div>
          ))}
        {incoming
          .filter((x) => x.page === pageId)
          .map((x) => (
            <Skeleton key={x.id} item={x} />
          ))}
        {thinking && thinking.page === pageId ? (
          <div className="node thinking-card sk-shine" style={{ left: thinking.x, top: thinking.y, width: thinking.w, height: thinking.h }}>
            <span>Claude is on it</span>
          </div>
        ) : null}
        {cosmosGhosts
          .filter((g) => g.page === pageId)
          .map((g) => (
            <img key={g.key} className={`node cz-landing${g.gone ? " gone" : ""}`} src={g.thumb} alt="" draggable={false} style={{ left: g.x, top: g.y, width: g.w, height: g.h }} />
          ))}
        {/* snap guides: only between the moved thing and what it lines up with, a little past both ends */}
        {guides.x !== undefined ? <div className="guide v" style={{ left: guides.x, top: (guides.y0 ?? 0) - 12 / k, height: (guides.y1 ?? 0) - (guides.y0 ?? 0) + 24 / k }} /> : null}
        {guides.y !== undefined ? <div className="guide h" style={{ top: guides.y, left: (guides.x0 ?? 0) - 12 / k, width: (guides.x1 ?? 0) - (guides.x0 ?? 0) + 24 / k }} /> : null}
      </div>

      {ui && loaded && !shown.length ? (
        <div className="empty-page">
          {locked ? "This page is empty." : "Drop or paste anything here"}
        </div>
      ) : null}

      {marquee ? <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} /> : null}

      {ui && nodeSel.length === 1 && !editing && !marquee && !dragging && !covered && peId !== nodeSel[0].id && !(nodeSel[0].in && filmSecs.has(nodeSel[0].in) && nodeSel[0].type !== "section") && !(nodeSel[0].type !== "section" && (nodeSel[0].w * k < 120 || nodeSel[0].h * k < 48))
        ? (() => {
            // the node toolbar above the selected node (round 5), over its label row; under it only when there is no room above
            const n = nodeSel[0];
            const H = window.innerHeight - inset.top - inset.bottom;
            const W = window.innerWidth - inset.left - inset.right;
            // round 6 (N11): the label row is under the card now, so the toolbar sits close over it (under: past the label)
            // the tab row on top of a picture, clip or made sound (round 9) takes its own room over the card
            const above = view.y + n.y * k - 10 - 41 - 6 - (tabbed(n) && !(n.in && filmSecs.has(n.in)) ? TAB_ROW : 0);
            const top = Math.round(above >= 60 ? above : Math.max(60, Math.min(H - 124, view.y + (n.y + n.h + footOf(n, wires)) * k + (n.type === "section" ? 12 : 34))));
            const left = Math.round(Math.max(120, Math.min(W - 120, view.x + (n.x + n.w / 2) * k)));
            const sv = n.type === "section" ? studioVideoOf(n) : null;
            return (
              <NodeToolbar
                key={n.id}
                node={n}
                left={left}
                top={top}
                locked={locked}
                isWall={!!n.wall}
                film={!!sv}
                onModel={(id) => setMadeModel(n, id)}
                onParam={(name, v) => setMadeParam(n, name, v)}
                onReveal={() => n.src && void fetch(`/api/reveal?path=${encodeURIComponent(n.src)}`, { method: "POST" })}
                onDelete={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace" }))}
                onMore={(r) => setMenu({ x: r.left, y: r.bottom + 6, above: r.height + 12 })}
                onReplace={() => replaceMedia(n)}
                onMakeClip={() => addNode("video-gen", { x: n.x + n.w + 90, y: n.y + n.h / 2 }, n.id)}
                onEdit={() => setEditing(n.id)}
                onFill={(fill) => void patchNodes(new Set([n.id]), () => ({ fill }))}
                onWall={() => {
                  const on = !n.wall;
                  void commit((st) => {
                    // the layout it had before is kept on it (`unwall`) and comes back when it stops being a wall
                    const next = toggleWall(withSections(st.nodes), n.id, on, wallWidth);
                    return { ...st, nodes: on ? flowFilms(next, new Set([n.id])) : next };
                  });
                }}
                onFilm={() => sv && openFilm(sv)}
                run={runFor(n)}
                tools={toolsFor(n)}
              />
            );
          })()
        : null}
      {ui && selBox && nodeSel.length > 1 && !editing && !marquee && !dragging ? (
        <SelectionBar
          lift={nodeSel.some((n) => n.type === "section")}
          locked={locked}
          box={selBox}
          view={view}
          count={nodeSel.length}
          liked={nodeSel.every((n) => n.liked)}
          onLike={() => void patchNodes(new Set(nodeSel.map((n) => n.id)), () => ({ liked: !nodeSel.every((n) => n.liked) }))}
          onComment={() => {
            setPanel(true);
            setFocusComment((f) => f + 1);
          }}
          onArrange={arrange}
          onWrap={wrapInSection}
          onGenerateFrom={() => setComposerFocus((f) => f + 1)}
          made={nodeSel.length === 1 && !!nodeSel[0].made}
          media={nodeSel.length === 1 && (nodeSel[0].type === "image" || nodeSel[0].type === "video")}
          picked={nodeSel.length === 1 && picks.has(nodeSel[0].id)}
          canPick={nodeSel.length === 1 && !!blockOf(nodeSel[0].id)}
          onPick={() => nodeSel[0] && pickTake.current(nodeSel[0].id)}
          section={nodeSel.length === 1 && nodeSel[0].type === "section" ? nodeSel[0].id : undefined}
          onArrangeSection={(id) => arrangeOne(id)}
          flow={nodeSel.length === 1 && nodeSel[0].type === "section" ? (cutOfSection(nodeSel[0], nodes) ? nodeSel[0].flow !== false : !!nodeSel[0].wall) : undefined}
          onFlow={() => {
            const sec = nodeSel[0];
            if (!sec) return;
            if (!cutOfSection(sec, nodes)) {
              // any other section: a wall stacks its cards in one column (or stops doing so)
              const on = !sec.wall;
              // a new wall is as wide as its widest card plus the padding: the cards keep their own size
              // (stacked here, from what it held before it narrowed, so no card falls out of it)
              void commit((st) => {
                const next = toggleWall(withSections(st.nodes), sec.id, on, wallWidth);
                return { ...st, nodes: on ? flowFilms(next, new Set([sec.id])) : next };
              });
              setReceipt(on ? "A wall now: its cards stack in one column" : "Not a wall: place the cards where you like");
              return;
            }
            const on = sec.flow === false;
            void commit((st) => {
              const list = st.nodes.map((n) => (n.id === sec.id ? { ...n, flow: on ? undefined : false } : n));
              return { ...st, nodes: on ? orderFrames(list, sec.id) : list };
            });
            setReceipt(on ? "Auto layout on: the shots line up in the film's order" : "Auto layout off: place the shots where you like");
          }}
          onAgain={() => madeTarget && void again(madeTarget)}
          onFinder={() => nodeSel[0]?.src && void fetch(`/api/reveal?path=${encodeURIComponent(nodeSel[0].src)}`, { method: "POST" })}
          onDelete={() => {
            const ids = new Set(nodeSel.map((n) => n.id));
            setSelected(new Set());
            void commit((s) => ({ ...s, nodes: s.nodes.filter((n) => !ids.has(n.id)) }));
          }}
        />
      ) : null}

      {ui ? (
        <>
          {(
            <Sidebar
              open={nav}
              board={board}
              boards={boards}
              boardName={boardName}
              onNewProject={onNewProject}
              onDeleteProject={onDeleteProject}
              guest={guest}
              onJoinProject={() => setJoinOpen(true)}
              onEditBeats={() => setBeatsOpen(true)}
              onRenameBoard={renameBoard}
              pages={pages}
              pageId={pageId}
              locked={locked}
              sections={shown.filter((n) => n.type === "section")}
              films={new Set(shown.filter((n) => n.type === "section" && cutOfSection(n, nodes)).map((n) => n.id))}
              sectionThumbs={sectionThumbs}
              counts={counts}
              selected={selected}
              picked={new Set(blocks.filter((b) => b.pick && everyId.get(b.pick)).map((b) => b.id))}
              onBoard={onBoard}
              onPage={goPage}
              onSection={(s) => goSection(s.id)}
              onSectionMove={moveSection}
              onSectionRename={(id, title) => void patchNodes(new Set([id]), () => ({ title }))}
              onNewSection={newSection}
              onDeleteSection={(id) => {
                setSelected(new Set());
                void commit((st) => ({ ...st, nodes: st.nodes.filter((n) => n.id !== id) }));
              }}
              onPages={savePages}
              onNewPage={newPage}
              onDeletePage={deletePage}
              trash={guest ? [] : trash}
              onRestorePage={restorePage}
              query={search.q}
              onQuery={(q) => setSearch((s) => ({ ...s, q, at: -1, open: !!q.trim() }))}
              onQueryKey={(e) => {
                if (e.key !== "Enter" || !matches?.size) return;
                e.preventDefault();
                const list = shown.filter((n) => matches.has(n.id));
                const n = list.length;
                // Enter goes to the next match, shift-Enter to the one before.
                const at = search.at < 0 ? (e.shiftKey ? n - 1 : 0) : (search.at + (e.shiftKey ? n - 1 : 1)) % n;
                frame([list[at]]);
                setSelected(new Set([list[at].id]));
                setSearch((s) => ({ ...s, at }));
              }}
              onEndSearch={() => setSearch({ open: false, q: "", at: -1 })}
              finding={finding}
              onFinding={setFinding}
              findOpts={findOpts}
              onFindOpts={setFindOpts}
              searchRef={searchInput}
              found={found}
              onHide={() => setNav(false)}
              onShow={() => setNav(true)}
              cards={shown.filter((n) => n.type !== "section" && n.in)}
              cardThumb={(n) =>
                n.src && (n.type === "image" || n.type === "video") && !/\.(pdf|svg)$/i.test(n.src) ? small(n.src, 64, n.type === "video" ? 0.5 : undefined) : n.type === "doc" && n.src && /\.pdf$/i.test(n.src) ? small(n.src, 64) : undefined
              }
              onCard={goNode}
              onCardOrder={orderCards}
              onCardOut={cardOut}
              tab={leftTab}
              onTab={setLeftTab}
              follow={exploreFollow}
              onFollow={setExploreFollow}
              similar={similar}
              onSimilar={(x) => {
                railInto.current = "";
                setSimilar(x);
              }}
              onBring={async (ids, label) => {
                const n = await bringCosmos(ids.map((id) => ({ id })), undefined, label, railInto.current || undefined);
                if (!n) return;
                railInto.current = lastCosmos.current;
                const sec = live.current.every.find((x) => x.id === lastCosmos.current);
                if (sec) frame([sec]);
              }}
            />
          )}
          {/* round 8: the Structure card's drawer handle on its inner edge (src/DrawerHandle.tsx); edit mode has the Studio's */}
          {nav && !edit ? (
            <DrawerHandle
              side="left"
              at={76}
              open={!!leftTab}
              width={leftTab === "explore" ? Math.max(navW, 320) : navW}
              min={200}
              max={440}
              top={65}
              bottom={12}
              onWidth={(w) => setNavW(w)}
              preview={(w) => document.querySelector<HTMLElement>(".canvas")?.style.setProperty("--nav-w", `${w}px`)}
              onOpen={(o) => setLeftTab(o ? (lastLeftTab.current ?? "layers") : (leftTab && (lastLeftTab.current = leftTab), null))}
              label="Structure"
            />
          ) : null}
          {/* Like ElevenLabs Flows: no bar across the top. The project and board float top left (src/Sidebar.tsx), the
              zoom and the right panels' buttons top right; a thin strip along the top still moves the window. */}
          <div className="drag-strip" style={{ left: 0, right: 0 }} />
          <div className="fl-group fl-tr" style={{ right: rightEdge, top: inset.top + 12 }} onPointerDown={(e) => e.stopPropagation()}>
            <button className={`fl-gbtn fl-zoom${zoomAt ? " on" : ""}`} aria-label="Zoom" onClick={(e) => setZoomAt(zoomAt ? null : e.currentTarget.getBoundingClientRect())}>
              {Math.round(view.k * 100)}%{FI.caret}
            </button>
            <span className="fl-gicons">
              {guest ? null : (
                <button className={`fl-ib${showClaude ? " on" : ""}`} data-tip="Claude  /" aria-label="Claude" onClick={() => (showClaude ? closePanel() : openChat.current())}>
                  {writing && !showClaude ? <span className="cp-dot" /> : FI.claude}
                </button>
              )}
            </span>
            {!guest && writing ? (
              <button
                className={`fl-gtxt follow-btn${follow ? " on" : ""}`}
                title={follow ? "Following Claude: what Claude changes opens here. Click to stay put." : "Not following Claude. Click to watch what Claude changes, live."}
                onClick={() => {
                  localStorage.setItem("follow-claude", follow ? "off" : "on");
                  setFollow(!follow);
                }}
              >
                {follow ? "Following" : "Follow Claude"}
              </button>
            ) : null}
            {/* feedback in a few seconds: words, screenshots, send (src/Feedback.tsx) */}
            {!guest ? <FeedbackButton className="fl-gtxt" /> : null}
            {/* sharing is the project's: not shown while a film is open in the Studio (Export is the Studio's) */}
            {!guest && !edit && !(studio && !studioAway) ? (
              <button className={`fl-gtxt share-btn${shareOpen ? " on" : ""}`} onClick={() => setShareOpen((o) => !o)} title="Share this project">
                Share
              </button>
            ) : null}
            <span className="together fl-people">
              <People people={people} me={me} onGo={goToPerson} />
            </span>
            {shareOpen && !guest ? <SharePop board={board} boardName={boardName} people={people} onClose={closeShare} /> : null}
            {/* the Studio, stepped aside for the board, shows its open films here (src/studio/Studio.tsx portals into it) */}
            <span className="topbar-films" />
          </div>
          {zoomAt ? (
            <Pop at={zoomAt} align="end" onClose={() => setZoomAt(null)} keep=".fl-zoom" className="menu fl-menu">
              {(
                [
                  ["Zoom in", "⌘+", () => zoomTo(k * 1.5)],
                  ["Zoom out", "⌘−", () => zoomTo(k / 1.5)],
                  ["Zoom to fit", "⇧1", () => frame(shown)],
                  "-",
                  ["50%", "", () => zoomTo(0.5)],
                  ["100%", "⇧0", () => zoomTo(1)],
                  ["150%", "", () => zoomTo(1.5)],
                ] as const
              ).map((r, i) =>
                r === "-" ? (
                  <span key={i} className="menu-sep" />
                ) : (
                  <button key={r[0]} onClick={() => (setZoomAt(null), r[2]())}>
                    {r[0]}
                    {r[1] ? <kbd>{r[1]}</kbd> : null}
                  </button>
                ),
              )}
            </Pop>
          ) : null}

          {strip && blocks.length ? (
            <Strip
              issues={issues}
              blocks={blocks}
              everyId={everyId}
              length={filmLength}
              takes={film.takes}
              credits={film.credits}
              unknown={film.unknown}
              selected={selected}
              locked={locked}
              left={leftEdge}
              right={floats ? panelPx + 28 : rightEdge}
              bottom={16 + (dockH ? dockH + 10 : 0)}
              beats={beats}
              onGo={goNode}
              onLength={(length) => void commit((st) => ({ ...st, length }))}
              onExport={() => void exportFilm()}
              onNewBlock={newBlock}
              onFirstFrames={() =>
                void ask(
                  "Make the first frames of the film: for every block (section with a beat) that has no pick yet, make one still picture (count 1) that plays its brief and matches its reference shot (theirs, if there is one) in framing, light and timing, using our look and our @assets instead of theirs. Put each in its block with target. One sentence back.",
                )
              }
              onMakeClips={() =>
                void ask(
                  "Make clips for the film: for every block (section with a beat) whose pick is a still picture, make one clip from that still (kind video, from: [the pick's id] so it is the start frame, target: the block). Use model kling-3-pro with duration_secs 3 (the shortest it makes; the film only plays the block's seconds of it, from an in point the user chooses), generate_audio false (sound is made in Remotion), resolution 1080p, and the still's aspect_ratio. The prompt is a movement prompt for an image-to-video model: what the camera and the subject do over the 3 s, fast and punchy enough to cut at the block's length, keeping everything in the still as it is (the still's own movement prompt, or its block's reference shot, if there is one, is the base). Each clip becomes the block's pick by itself when it is ready. One sentence back.",
                )
              }
              onClose={() => setStrip(false)}
            />
          ) : null}

          {peNode && ui && !showClaude ? (
            <PictureEditor
              key={peNode.id}
              node={peNode}
              board={board}
              locked={locked}
              tools={toolsFor(peNode)}
              // round 8 (A1): the node's toolbar hides while the editor is open; its Run, model, Delete and ⋯ are here
              made={peNode.made ? <MadeControls node={peNode} locked={locked} onModel={(id) => setMadeModel(peNode, id)} onParam={(name, v) => setMadeParam(peNode, name, v)} run={runFor(peNode)} sep={false} /> : undefined}
              onDelete={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace" }))}
              onMore={(r) => setMenu({ x: r.left, y: r.bottom + 6, above: r.height + 12 })}
              onPatch={(fn) => void patchNodes(new Set([peNode.id]), fn)}
              onClaude={() => (closePictureEditor(), setRightTab("claude"), setChatOpen(true))}
              onClose={closePictureEditor}
            />
          ) : rightOpen && showClaude ? (
            studio && studioChat && !studioAway && !edit ? null : chatFor(() => toggleChat.current())
          ) : rightOpen ? (
            <Inspector
              tabs={panelTabs}
              key={nodeSel.map((n) => n.id).join(",")}
              picked={nodeSel}
              kids={one ? nodes.filter((n) => n.in === one) : []}
              locked={locked}
              inputs={one ? inputsOf(one) : []}
              takes={one && everyId.get(one)?.type === "generate" ? takesOf(one) : []}
              block={one ? blockOf(one) : undefined}
              everyId={everyId}
              beats={beats}
              onPick={(block, take) => void patchNodes(new Set([block]), () => ({ pick: take }))}
              onSelect={(id) => goNode(id)}
              onAgain={(prompt) => one && everyId.get(one)?.made && void again(everyId.get(one)!, prompt)}
              onVersion={(i) => one && showVersion(everyId.get(one)!, i)}
              onMoreLike={moreLike}
              cosmos={(() => {
                const n = nodeSel.length === 1 ? nodeSel[0] : undefined;
                if (!n || !(n.type === "image" || n.type === "video") || !n.src || n.whole || n.status) return undefined;
                return {
                  onOpen: () => needFacts(n),
                  seed: seedOf(n),
                  onBring: async (ids: string[]) => {
                    // picks from this shot's panel land in one section of their own ("From Cosmos: like Shot 7")
                    const label = seedOf(n).label;
                    const got = await bringCosmos(ids.map((id) => ({ id })), undefined, `like ${label}`, inlineInto.current.get(n.id));
                    if (got) inlineInto.current.set(n.id, lastCosmos.current);
                  },
                };
              })()}
              onFinder={() => one && everyId.get(one)?.src && void fetch(`/api/reveal?path=${encodeURIComponent(everyId.get(one)!.src!)}`, { method: "POST" })}
              focusComment={focusComment}
              onPatch={(id, patch) => {
                // Stack in Details makes a wall the same way the selection bar does: as wide as its widest card
                if (patch.wall) {
                  void commit((st) => {
                    const held = withSections(st.nodes);
                    const next = held.map((n) => (n.id === id ? { ...n, ...patch, w: wallWidth(n, held) } : n));
                    return { ...st, nodes: flowFilms(next, new Set([id])) };
                  });
                  return;
                }
                void patchNodes(new Set([id]), () => patch);
              }}
              onComment={(id, change) => void patchNodes(new Set([id]), (n) => ({ comments: change(n.comments ?? []) }))}
              onPatchAll={(patch) => void patchNodes(new Set(nodeSel.map((n) => n.id)), patch)}
              onGenerate={(id) => void runCard(id)}
              onWritePrompt={(id) => {
                const shot = everyId.get(id);
                if (shot)
                  void ask(
                    "Write one prompt for an image or video generator that recreates this shot: subject, action, camera and lens, light, colour, texture, aspect, and how long it plays. Look at its frame first. Write it as the shot is, not adapted to our brand. Put it in update with prompt on this shot, and reply in one sentence.",
                    shot,
                    true,
                  );
              }}
              onMake={(prompt) => void copyText(prompt)}
              onFrame={(id, t) => void shotFrame(id, t)}
              assets={[...named.keys()].sort()}
              onMakeAsset={(need) => {
                const sec = one ? everyId.get(one) : undefined;
                void ask(
                  `Make an asset for our film: "${need}", the way the reference film uses it but ours (our look, our brand). One picture (count 1), on a plain background or in the setting it lives in, so it can be reused in many shots. Title it "${need}".`,
                  sec,
                );
              }}
            />
          ) : null}

          <BoardDraw
            on={drawing && !studio && !locked}
            area={area.current}
            view={() => live.current.view}
            nodes={() => live.current.nodes}
            board={board}
            locked={locked}
            patch={(change) => void commit((st) => ({ ...st, nodes: change(st.nodes) }))}
            ask={(text, files, stand) => void ask(text, undefined, false, files, stand)}
            stand={(id) => {
              const n = live.current.every.find((x) => x.id === id);
              return n ? spawnFrom(n, "Claude is reading the drawing").id : undefined;
            }}
            make={(prompt, refs, model) => void make([{ prompt, refs, model, kind: "image", count: 1 }])}
            say={(s) => setError(s)}
            leave={() => setDrawing(false)}
          />
          {/* bottom middle: the tool pill and the chat bar (it gives way to the Claude panel once you send) */}
          <div
            className="dock fl-bottom"
            style={{ left: boardMid, bottom: inset.bottom + 16 }}
            onPointerDown={(e) => e.stopPropagation()}
            ref={(el) => {
              if (!el || (el as HTMLDivElement & { watched?: boolean }).watched) return;
              (el as HTMLDivElement & { watched?: boolean }).watched = true;
              new ResizeObserver(() => (setDockH(el.offsetHeight), setDockW(el.offsetWidth))).observe(el);
            }}
          >
            <div className="fl-pill fl-tools">
              <ToolPick hand={tool === "hand"} on={!annotating && !drawing} onPick={(t) => (setAnnotating(false), setDrawing(false), setTool(t))} />
              {locked ? null : (
                <button className={`fl-plus${addMenu && !addMenu.from && "width" in addMenu.at ? " on" : ""}`} data-tip="Add node  N" aria-label="Add node" onClick={(e) => (addMenu ? setAddMenu(null) : openAdd(e.currentTarget.getBoundingClientRect()))}>
                  {FI.plus}
                </button>
              )}
            </div>
            {showClaude || guest || covered ? null : (
              <ChatBar
                board={board}
                attached={nodeSel}
                writing={writing}
                focus={barFocus}
                onDetach={(id) => setSelected((sel) => new Set([...sel].filter((x) => x !== id)))}
                onSend={(text, files) => {
                  // the bar gives way to Claude's panel, which shows the message and the answer
                  openChat.current();
                  void ask(text, undefined, false, files);
                }}
              />
            )}
            <input
              ref={fileInput}
              type="file"
              multiple
              accept="image/*,video/*,.glb,.pdf,.txt,.md,.rtf,.doc,.docx,.pages,.csv,.xls,.xlsx,.key,.ppt,.pptx"
              style={{ display: "none" }}
              onChange={(e) => {
                void addFiles([...(e.target.files ?? [])], addAt.current ?? centre());
                addAt.current = null;
                e.target.value = "";
              }}
            />
          </div>
          {/* the living pen (round 8, D1): at rest above settings and ?, picked up on hover (src/draw/LivingPen.tsx) */}
          <LivingPen
            on={drawing}
            setOn={(v) => (v ? setAnnotating(false) : undefined, setDrawing(v))}
            hidden={!!studio || !!edit || locked}
            spot={() => {
              const r = document.querySelector(".fl-corner")?.getBoundingClientRect();
              return r && r.width > 2 ? new DOMRect(r.right - 56, r.top - 66, 60, 60) : null;
            }}
          />
          {/* bottom right: settings (theme, shortcuts) and the shortcuts list */}
          <div className="fl-corner" style={{ right: rightRoom + 16, bottom: inset.bottom + 24, ...(peNode?.type === "image" && !showClaude ? { display: "none" } : {}) }} onPointerDown={(e) => e.stopPropagation()}>
            <button className={`fl-outline fl-gear${settingsAt ? " on" : ""}`} data-tip="Settings" aria-label="Settings" onClick={(e) => setSettingsAt(settingsAt ? null : e.currentTarget.getBoundingClientRect())}>
              {FI.gear}
            </button>
            <button className={`fl-outline fl-keys${help ? " on" : ""}`} data-tip="Keyboard shortcuts  ?" aria-label="Keyboard shortcuts" onClick={() => setHelp((h) => !h)}>
              ?
            </button>
          </div>
          {settingsAt ? <Settings at={settingsAt} onClose={() => setSettingsAt(null)} onKeys={() => (setSettingsAt(null), setHelp(true))} onHideAll={() => (setSettingsAt(null), setUi(false))} onStorage={guest !== false ? undefined : () => (setSettingsAt(null), setStorage(true))} /> : null}
          {storage ? <Storage onClose={() => setStorage(false)} /> : null}
          {addMenu ? (
            <AddNodeMenu
              at={addMenu.at}
              from={addMenu.from ? outputOf(everyId.get(addMenu.from) ?? ({ type: "note" } as Node)) : undefined}
              onClose={() => setAddMenu(null)}
              onPick={(id) => {
                const m = addMenu;
                setAddMenu(null);
                if (id === "upload" || id === "document") addAt.current = m.world;
                addNode(id, m.world, m.from);
              }}
              onBreakdown={(url) => {
                const m = addMenu;
                setAddMenu(null);
                void breakDown(url, m.world);
              }}
            />
          ) : null}

          {/* round 8: the right panel's drawer handle (Claude, Details): drag resizes, click closes, click again opens */}
          <DrawerHandle
            side="right"
            at={12}
            open={!!rightOpen}
            width={panelPx}
            min={260}
            max={560}
            top={65}
            bottom={12}
            onWidth={(w) => setPanelW(w)}
            preview={(w) => {
              document.querySelector<HTMLElement>(".canvas")?.style.setProperty("--panel-w", `${w}px`);
              if (document.body.classList.contains("fb-edit")) document.body.style.setProperty("--em-right", `${w + 24}px`);
            }}
            onOpen={(o) => {
              if (!o) {
                lastRight.current = showClaude ? "claude" : "details";
                return closePanel();
              }
              if (lastRight.current === "details" && nodeSel.length) {
                setChatOpen(false);
                setRightTab("details");
                setPanel(true);
              } else openChat.current();
            }}
            label={showClaude ? "Claude" : "Details"}
          />
          {help ? <Help /> : null}
          {joinOpen ? <JoinDialog onJoin={onJoin} onClose={() => setJoinOpen(false)} /> : null}
        </>
      ) : null}

      {viewer ? (
        <Viewer
          items={viewer.items}
          start={viewer.start}
          compare={viewer.compare}
          picked={picks}
          onPick={(n) => pickTake.current(n.id)}
          onLike={(n) => void patchNodes(new Set([n.id]), (x) => ({ liked: !x.liked }))}
          onClose={() => setViewer(null)}
        />
      ) : null}
      {cosmos ? (
        <CosmosPanel
          key={cosmos.from.id}
          seed={cosmos.seed}
          onClose={() => setCosmos(null)}
          onBring={async (ids) => {
            const into = browseInto.current;
            // a browse gets a section of its own ("Like Shot 3"), so a film's breakdown stays as it was found
            const n = await bringCosmos(ids.map((id) => ({ id })), undefined, `like ${cosmos.seed.label}`, into || undefined);
            if (!n) return;
            browseInto.current = lastCosmos.current;
            // show where they landed, to the left of the panel
            const sec = live.current.every.find((x) => x.id === lastCosmos.current);
            if (sec) frame([sec]);
          }}
        />
      ) : null}
      {review && studio && reviewMedia ? (
        <Review
          board={board}
          page={reviewMedia.page ?? pageId}
          title={review.name}
          clips={reviewMedia.clips}
          groups={reviewMedia.groups}
          wide={!!review.wide}
          onWide={() => setReview((r) => r && { ...r, wide: !r.wide })}
          onOpenStudio={(n) => {
            const v = studioVideoOf(n);
            if (!v) return false;
            setReview(null);
            setStudio(v);
            return true;
          }}
          onPatch={(id, patch) => void patchNodes(new Set([id]), patch)}
          onDelete={(id) => void commit((s) => ({ ...s, nodes: s.nodes.filter((n) => n.id !== id), wires: s.wires.filter((w) => w.from !== id && w.to !== id) }))}
          onRestore={(n) => void commit((s) => (s.nodes.some((x) => x.id === n.id) ? s : { ...s, nodes: [...s.nodes, n] }))}
          onStartFilm={startFilmFrom}
          onClose={() => setReview(null)}
        />
      ) : null}
      {/* the film being exported, over everything until it is done (src/studio/ExportPill.tsx) */}
      <ExportPill />
      {/* what the open film is waiting for: footage in iCloud, a slow picture (src/studio/LoadPill.tsx) */}
      <LoadPill open={!!studio || !!edit} />
      {studio || warm ? (
        <Studio
          board={board}
          videos={studioVideos}
          open={studio ?? warm!.v}
          mode={edit ? "full" : studioMode}
          onMode={(m) => {
            setStudioMode(m);
            localStorage.setItem("studio-mode", m);
          }}
          onClose={() => (edit ? exitEdit() : (setStudio(null), setStudioAway(false), setReview(null)))}
          embed={
            edit || !studio
              ? {
                  onAspect: setEditAr,
                  warm: !edit,
                  api: editApi,
                  onShown: () => document.body.classList.add("fb-edit-shown"),
                  // clips let go over the board: a card each where they were dropped (the cut keeps them)
                  onDragOut: (ps, at) => {
                    // the pictures (their own sound stays in the cut); sound alone when only sound was held
                    const pics = ps.filter((p) => p.kind !== "stem");
                    (pics.length ? pics : ps).forEach((p, i) => {
                      const w = toWorld(at.x + i * 24, at.y + i * 24);
                      // a text card lands as a note
                      if (p.said != null && !p.src) void add([{ type: "note", x: Math.round(w.x - 120), y: Math.round(w.y - 60), w: 240, h: 120, text: p.said }]);
                      else void pieceToBoard(p, w);
                    });
                  },
                  undoBoard: (again) => {
                    // the board's half of a drop between the board and the cut (Studio.tsx links them)
                    void queue.current.then(() => {
                      const from = again ? redo : undo;
                      const step = from.current.pop();
                      const every = live.current.every;
                      if (step) void commit(applyStep(step, 1), again ? "redo" : "undo").then(() => followCuts(every));
                    });
                  },
                  films: edit
                    ? nodes
                        // every film on this page, on screen or not: a section that is a cut, or one that holds one film
                        .filter((n) => n.type === "section" && n.id !== edit.host && (n.page ?? pages[0].id) === page)
                        .map((n) => ({ n, f: cutOfSection(n, nodes) ? n : oneFilmIn(n) }))
                        .filter((x): x is { n: Node; f: Node } => !!x.f && editHostOf(x.f)?.id !== edit.host)
                        .map(({ n, f }) => ({ id: n.id, name: n.title || "Film", open: () => void enterEdit(f) }))
                    : [],
                }
              : undefined
          }
          onReview={setReview}
          reviewing={!!review}
          onAway={setStudioAway}
          onMoreLike={(film, at) => {
            // the board's card for that shot of that film, else the film itself
            const all = live.current.every;
            const whole = all.find((k) => k.type === "video" && k.src === film && k.whole);
            const shot = whole && all.find((k) => k.type === "image" && k.in === whole.in && k.shot && Number(k.shot.start) <= at && at < Number(k.shot.start) + Number(k.shot.seconds ?? 0));
            const n = shot ?? whole ?? all.find((k) => k.type === "video" && k.src === film);
            if (n) moreLike(n, true);
          }}
          onBoard={(p, at) => void pieceToBoard(p, at)}
          onAsk={(text, cut, files) =>
            void ask(
              `${text}\n\n(Studio: this is about the cut open in the Studio. Its edit file is ${cut.path} (id ${cut.id}, film ${cut.film}): read it first, then change it with "studio" in your block. Give the change a short plain label.)`,
              undefined,
              false,
              files,
            )
          }
          themeToggle={<ThemeToggle className="st-ib" />}
          maker={
            guest || locked
              ? undefined
              : {
                  nodes,
                  wires,
                  page: pageId,
                  key: !!setup?.key,
                  askKey: () => setKeyOpen(true),
                  commit: (change) => void commit((st) => ({ ...st, ...change({ nodes: st.nodes, wires: st.wires }) })),
                  tools: toolsFor,
                  run: (n) => void runMade(n, "one", n.made?.prompt ?? ""),
                }
          }
          chat={
            guest
              ? undefined
              : edit
                ? {
                    // in edit mode Claude is the board's own right panel, the same in both modes
                    on: false,
                    width: panelW,
                    toggle: () => toggleChat.current(),
                    cut: (c) => (studioCut.current = c),
                    put: (text) => {
                      openChat.current();
                      setTimeout(() => {
                        const el = document.querySelector<HTMLTextAreaElement>(".cp-input");
                        if (!el) return;
                        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
                        set?.call(el, el.value.trim() ? `${el.value.trimEnd()}\n${text}\n` : `${text}\n`);
                        el.dispatchEvent(new Event("input", { bubbles: true }));
                        el.focus();
                      }, 60);
                    },
                  }
                : {
                  on: studioChat,
                  width: panelW,
                  setWidth: (w) => setPanelW(Math.round(w)),
                  pane: studioPane,
                  setPane: setStudioPane,
                  put: (text) => {
                    // into the box beside the Studio, after what is already there (once the column is open)
                    let n = 0;
                    const go = () => {
                      const el = document.querySelector<HTMLTextAreaElement>(".studio-chat .cp-input");
                      if (!el) return void (++n < 30 && setTimeout(go, 50));
                      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
                      set?.call(el, el.value.trim() ? `${el.value.trimEnd()}\n${text}\n` : `${text}\n`);
                      el.dispatchEvent(new Event("input", { bubbles: true }));
                      el.focus();
                    };
                    go();
                  },
                  cut: (c) => (studioCut.current = c),
                  toggle: () =>
                    setStudioChat((v) => {
                      localStorage.setItem("studio-chat", v ? "off" : "on");
                      return !v;
                    }),
                }
          }
        />
      ) : null}
      {edit && editHost ? (
        <EditMode
          state={edit}
          host={editHost}
          cards={editCards}
          parked={editParked}
          api={editApi}
          view={view}
          area={area.current}
          ar={editAr}
          right={rightOpen ? panelPx + 24 : 12}
          setView={setView}
          onFit={(f) => void (editFit.current = f)}
          paint={(v) => {
            // the camera's glide in edit mode, drawn straight onto the board (as the render below would draw it)
            const a = area.current,
              w = a?.querySelector<HTMLElement>(".world");
            if (!a || !w) return;
            w.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.k})`;
            w.style.setProperty("--cap", String(smooth(v.k, 0.16, 0.3)));
            w.style.setProperty("--body", String(smooth(v.k, 0.12, 0.22)));
            w.style.setProperty("--label", `${sectionPx / v.k}px`);
            w.style.setProperty("--inv", String(1 / v.k));
            w.style.setProperty("--ww", String(wireWeight(v.k)));
            const g = dotGrid(v);
            a.style.backgroundImage = g.backgroundImage;
            a.style.backgroundSize = g.backgroundSize;
            a.style.backgroundPosition = g.backgroundPosition;
          }}
          onExit={() => exitEdit()}
          onPhase={(p) => {
            if (p === "on") setEdit((x) => (x && x.phase === "enter" ? { ...x, phase: "on" } : x));
            else {
              // the Studio stays set up, out of sight, for going straight back in
              const ed = editRef.current,
                st = studioRef.current;
              setWarm(ed && st && !st.make ? { host: ed.host, v: st } : null);
              setEdit(null);
              setStudio(null);
              setStudioAway(false);
              setReview(null);
            }
          }}
        />
      ) : null}
      {studio && studioChat && !studioAway && !guest && !edit ? (
        <div className="studio-chat" style={{ width: panelW }}>
          {chatFor(() => (localStorage.setItem("studio-chat", "off"), setStudioChat(false)), true)}
        </div>
      ) : null}
      {beatsOpen ? (
        <BeatsDialog
          beats={beats}
          used={new Map(beats.map((b) => [b, nodes.filter((n) => n.beat === b).length]))}
          onClose={() => setBeatsOpen(false)}
          onSave={(next, renames) => {
            setBeatsOpen(false);
            setBeats(next);
            void commit((st) => ({ ...st, beats: next, nodes: st.nodes.map((n) => (n.beat && renames.has(n.beat) ? { ...n, beat: renames.get(n.beat) } : n)) }));
          }}
        />
      ) : null}
      {keyOpen ? (
        <KeyDialog
          onClose={() => setKeyOpen(false)}
          onSaved={() => {
            setKeyOpen(false);
            void fetch("/api/setup").then((r) => r.json()).then(setSetup);
          }}
        />
      ) : null}
      {busyNote ? <div className="bar toast info">{busyNote}</div> : null}
      {error ? (
        <div className="bar toast" onPointerDown={(e) => e.stopPropagation()}>
          {error}
          <button className="icon ghost" onClick={() => setError("")} title="Close" aria-label="Close">
            {Icon.close}
          </button>
        </div>
      ) : null}

      {menu ? (
        <ContextMenu
          at={menu}
          onClose={() => setMenu(null)}
          actions={
            nodeSel.length
              ? (() => {
                  const one = nodeSel.length === 1 ? nodeSel[0] : undefined;
                  // A submenu row, only when something in it applies.
                  const group = (name: string, icon: React.ReactNode, rows: MenuRow[]): MenuRow[] =>
                    rows.some((r) => r !== "-" && r[2]) ? [[name, "", null, { icon, sub: rows }]] : [];
                  const breakdown: MenuRow[] = [
                    ...(one?.type === "section" && nodes.some((n) => n.in === one.id && n.shot)
                      ? ([
                          ["Fill shot facts with Claude", "", writing ? null : () => void queueFacts([one.id])],
                          ["The film as one file (shots and prompts, for AI)", "", () => void filmAsText(one.id)],
                          [nodes.some((n) => n.in === one.id && n.type === "sound") ? "Listen again" : "Break down the sound", "", () => void listen(one.id)],
                          ...(nodes.some((n) => n.in === one.id && n.type === "sound") ? ([["Measure the sound design", "", () => void studySound(one.id)]] as MenuRow[]) : []),
                          ["Break it down again (every shot)", "", writing ? null : () => void breakDownAgain(one.id)],
                          "-",
                          ["Make a recipe", "", writing ? null : () => makeRecipe(one.id)],
                          ["New project from this film", "", () => void remake(one.id)],
                        ] as MenuRow[])
                      : []),
                    ...(nodeSel.length >= 2 && nodeSel.every((n) => n.type === "section" && nodes.some((k) => k.in === n.id && k.shot && /-shot-\d+$/.test(k.id)))
                      ? ([["Compare these films", "", writing ? null : () => compareFilms(nodeSel.map((n) => n.id))]] as MenuRow[])
                      : []),
                    ...(one?.type === "link" && one.url ? ([["Break this film down into shots", "", () => void breakDown(one.url!, undefined, undefined, true)]] as MenuRow[]) : []),
                  ];
                  const look: MenuRow[] = [
                    ...(nodeSel.some((n) => n.type === "image" && n.src) && !nodeSel.every((n) => n.in && n.in === lookOf(nodes)?.section.id)
                      ? ([["Add to the look", "", locked ? false : () => void addToLook(nodeSel)]] as MenuRow[])
                      : []),
                    ...(one?.type === "section"
                      ? ((one.look
                          ? [
                              ["Write the look with Claude", "", writing ? null : () => writeLook(one)],
                              ["Find more for the look on Cosmos", "", writing ? null : () => growLook(one)],
                              ["Stop using as the look", "", locked ? false : () => setLook(one.id, false)],
                            ]
                          : [["Use as the project's look", "", locked ? false : () => setLook(one.id, true)]]) as MenuRow[])
                      : []),
                  ];
                  const useIn: MenuRow[] =
                    one?.type === "image" && one.shot
                      ? boards.filter((b) => b.id !== board).map((b): MenuRow => [b.name, "", () => void useInProject(one, b).catch((err) => setError(String(err.message ?? err)))])
                      : [];
                  const similar: MenuRow[] =
                    one && (one.type === "image" || one.type === "video") && one.src
                      ? [
                          ["Find similar", "", () => moreLike(one), { icon: Icon.search }],
                          ["Ask Claude for the best like this", "", writing ? null : () => findSimilar(one), { icon: Icon.sparkle }],
                        ]
                      : [];
                  const film: MenuRow[] = [
                    ...(one && studioVideoOf(one) ? ([["Open in the Studio", "", () => (editRef.current && setEdit(null), openFilm(studioVideoOf(one)!)), { icon: Icon.film }]] as MenuRow[]) : []),
                    ...(filmShots(nodeSel).length >= 2 ? ([["Start a film from these", `${filmShots(nodeSel).length} shots`, () => startFilm(nodeSel), { icon: Icon.film }]] as MenuRow[]) : []),
                  ];
                  const domain = [
                    ...film,
                    ...group("Breakdown", Icon.sound, breakdown),
                    ...group("Look", Icon.image, look),
                    ...group("Use in project", Icon.folder, useIn),
                    // Find similar opens the left panel's Cosmos tab searching by this picture (not a submenu)
                    ...similar,
                  ];
                  // a node's own rows first (Flows' node menu): run it, keep it as an asset, ask Claude about it
                  const node: MenuRow[] = one
                    ? [
                        ...(isMade(one) ? ([["Run", "⌘↵", locked ? false : () => void runMade(one, "one", one.made?.prompt ?? one.say?.text ?? ""), { icon: FI.up }]] as MenuRow[]) : []),
                        ...((one.type === "image" || one.type === "video") && one.src
                          ? ([[one.name ? "Rename asset" : "Save as asset", "", locked ? false : () => setNaming(one.id), { icon: FI.folder }]] as MenuRow[])
                          : []),
                        ["Ask Claude about it", "", guest ? null : () => (openChat.current(), setComposerFocus((f) => f + 1)), { icon: FI.claude }],
                        ["Details", "⌘J", () => togglePanel(), { icon: Icon.panel }],
                        "-",
                      ]
                    : [];
                  // round 5 (B21): the open tab's tools, as in the node toolbar
                  const tabRows: MenuRow[] = (() => {
                    if (!one || locked || !tabsOf(one).length) return [];
                    const tab = one.view ?? firstTab(one);
                    const part = filmPart(one);
                    const t = toolsFor(one);
                    const go = (a: ToolAct) => () => t.run(a);
                    const rows: MenuRow[] =
                      tab === "picture"
                        ? [
                            ["Edit picture", "", one.src ? () => openPictureEditor(one.id) : null, { icon: FI.edit }],
                            [
                              "Remove background",
                              "",
                              part ? go({ kind: "cutout", still: true }) : one.type === "image" && one.src
                                ? () => {
                                    t.busy("Removing the background...");
                                    void fetch("/api/lift", { method: "POST", body: JSON.stringify({ board, src: one.src }) })
                                      .then((r) => r.json())
                                      .then((d: { srcs?: string[]; error?: string }) => (d.srcs?.[0] ? t.run({ kind: "version", src: d.srcs[0], note: "Background removed" }) : setError(d.error ?? "No subject found.")))
                                      .finally(() => t.busy(null));
                                  }
                                : null,
                              { icon: FI.cutout },
                            ],
                            ["Download picture", "", go({ kind: "download" }), { icon: FI.download }],
                          ]
                        : tab === "clip"
                          ? [
                              ["Remove background (cut-out)", "", part ? go({ kind: "cutout" }) : null, { icon: FI.cutout }],
                              ["Open in the timeline", "", part ? go({ kind: "timeline" }) : null, { icon: FI.film }],
                              ["Download clip", "", part ? go({ kind: "download" }) : null, { icon: FI.download }],
                            ]
                          : tab === "sound"
                            ? [
                                ...(one.type !== "audio" ? ([["Split into its parts", "", part ? go({ kind: "sound", what: "split" }) : null, { icon: FI.layers }]] as MenuRow[]) : []),
                                ...(one.type === "audio" && !one.say ? ([["Describe this sound", "", go({ kind: "sound", what: "describe" }), { icon: FI.text }]] as MenuRow[]) : []),
                                ["Make a sound like this", "", go({ kind: "sound", what: "like" }), { icon: FI.spark }],
                                ["Download sound", "", go({ kind: "download" }), { icon: FI.download }],
                              ]
                            : [
                                ["Copy text", "", go({ kind: "prompt", what: "copy" }), { icon: FI.duplicate }],
                                ["Rewrite with Claude", "", guest ? null : go({ kind: "prompt", what: "rewrite" }), { icon: FI.claude }],
                                ["Download text", "", go({ kind: "download" }), { icon: FI.download }],
                              ];
                    return [...rows, "-"];
                  })();
                  return [
                    ...node,
                    ...tabRows,
                    ["Copy", "⌘C", () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyC", key: "c", metaKey: true })), { icon: Icon.copy }],
                    ["Duplicate", "⌘D", locked ? false : () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyD", key: "d", metaKey: true })), { icon: Icon.duplicate }],
                    ["Wrap in section", "⌘G", locked ? false : wrapInSection, { icon: Icon.wrap }],
                    "-",
                    ["Bring to front", "⌥⌘]", locked ? false : () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "BracketRight", key: "]", metaKey: true, altKey: true })), { icon: Icon.front }],
                    ["Send to back", "⌥⌘[", locked ? false : () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "BracketLeft", key: "[", metaKey: true, altKey: true })), { icon: Icon.back }],
                    "-",
                    [
                      "Annotate",
                      "C",
                      () => {
                        setPanel(true);
                        setFocusComment((f) => f + 1);
                      },
                      { icon: Icon.annotation },
                    ],
                    ["Show in Finder", "", one?.src ? () => void fetch(`/api/reveal?path=${encodeURIComponent(one.src!)}`, { method: "POST" }) : null, { icon: Icon.folder }],
                    ["Copy prompt", "", nodeSel.some((n) => n.prompt || n.made) ? () => void copyText(nodeSel.map((n) => n.made?.prompt ?? n.prompt).filter(Boolean).join("\n\n")) : null],
                    ["Zoom to selection", "⇧2", () => frame(nodeSel), { icon: Icon.zoomTo }],
                    ...(domain.length ? (["-", ...domain] as MenuRow[]) : []),
                    "-",
                    ["Delete", "⌫", locked ? false : () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace" })), { icon: Icon.trash }],
                  ] as MenuRow[];
                })()
              : (() => {
                  const miss = missingFacts(live.current.every);
                  const at = toWorld(menu.x, menu.y);
                  const addHere = (id: AddId) => (locked ? false : () => addNode(id, at));
                  return [
                    ["Add nodes", "", null, { head: true }],
                    ["Image", "", addHere("image-gen"), { icon: FI.imageGen }],
                    ["Video", "", addHere("video-gen"), { icon: FI.videoGen }],
                    ["Sound", "", addHere("effect"), { icon: FI.sound }],
                    ["Text", "", addHere("note"), { icon: FI.note }],
                    ["View all nodes", "N", locked ? false : () => openAdd({ x: menu.x, y: menu.y }, at), { icon: FI.plus }],
                    "-",
                    [
                      "Paste",
                      "⌘V",
                      locked
                        ? false
                        : () =>
                            void navigator.clipboard
                              ?.readText()
                              .then((text) => {
                                const dt = new DataTransfer();
                                dt.setData("text/plain", text);
                                window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt }));
                              })
                              .catch(() => {}),
                      { icon: Icon.copy },
                    ],
                    [locked ? "Annotate" : "Draw", "C", () => annotate(), { icon: locked ? FI.bubble : FI.edit }],
                    "-",
                    [showClaude ? "Hide Claude" : "Show Claude", "/", guest ? null : () => (showClaude ? closePanel() : openChat.current()), { icon: FI.claude }],
                    ["Quick actions", "⌘K", guest || showClaude ? null : () => setBarFocus((f) => f + 1), { icon: FI.search }],
                    "-",
                    ["Zoom to fit", "⇧1", () => frame(shown), { icon: Icon.fit }],
                    [nav ? "Hide Structure" : "Show Structure", "⌘\\", () => setNav((v) => !v), { icon: FI.tree }],
                    ...(miss.length
                      ? ([[`Fill missing shot facts (${miss.length} ${miss.length === 1 ? "film" : "films"})`, "", writing || factsRunning.current ? null : () => void queueFacts(miss.map((x) => x.sec.id))]] as MenuRow[])
                      : []),
                  ] as MenuRow[];
                })()
          }
        />
      ) : null}
    </div>
    </AssetsContext.Provider>
  );
}

/** The dot grid (ElevenLabs Flows' canvas). */
function dotGrid(v: View) {
  // 1 px dots 20 board units apart, scaling with the zoom; far out they fade, and a coarser grid (4 times as far
  // apart) takes over so the board never looks empty
  const layers: { gap: number; alpha: number }[] = [];
  for (const unit of [20, 80, 320]) {
    const gap = unit * v.k;
    const alpha = 0.12 * smooth(gap, 5, 10) * (1 - smooth(gap / 4, 5, 10));
    if (alpha > 0.004) layers.push({ gap, alpha });
  }
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const r = dpr > 1 ? 0.75 : 1;
  return {
    backgroundImage:
      layers.map((l) => `radial-gradient(circle at ${r}px ${r}px, color-mix(in srgb, var(--fl-ink) ${(l.alpha * 100).toFixed(1)}%, transparent) ${r}px, transparent ${r + 0.5}px)`).join(", ") ||
      "none",
    backgroundSize: layers.map((l) => `${l.gap}px ${l.gap}px`).join(", "),
    backgroundPosition: layers.map(() => `${v.x - r}px ${v.y - r}px`).join(", "),
  };
}

/** A film on its way onto the board: where it will land, while it downloads and its cuts are found. */
type Incoming = { id: string; page: string; x: number; y: number; w: number; h: number; link: string; started: number; error?: string };
const SKELETON = { w: 1640, h: 1040 };
/**
 * What a save does to the board after a change: sections take in what sits in them, walls and film sections stack and
 * line up their cards, and what a wall grows over moves down. A wall only takes in what was put into it, not what it
 * was moved or grew over. Run on screen the moment something is dropped too, so it glides into its place at once.
 */
function settle(before: Node[], next: Node[]): Node[] {
  const pre = keepOutOfWalls(before, withSections(next));
  return keepOutOfWalls(pre, roomUnderWalls(pre, withSections(flowFilms(pre))));
}
/** The tools that put something on the board (a click places it, a drag draws its box). */
const PLACING = new Set<Tool>(["note", "text", "wall", "swatch", "section"]);

function Skeleton({ item }: { item: Incoming }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = Math.round((now - item.started) / 1000);
  const step = item.error ? item.error : secs < 20 ? "Downloading the film" : secs < 45 ? "Finding the cuts" : secs < 75 ? "Saving one frame per shot" : "Listening to the sound";
  const where = item.link.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60);
  return (
    <div className={`node section skeleton${item.error ? " failed" : ""}`} style={{ left: item.x, top: item.y, width: item.w, height: item.h }}>
      <div className="section-title">{where}</div>
      <div className="sk-film sk-shine" />
      <div className="sk-note">
        <b>{item.error ? "Could not bring this film in" : "Bringing this film in"}</b>
        <span>{step}</span>
        {item.error ? null : <small>{secs} s</small>}
      </div>
      <div className="sk-shots">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="sk-shot sk-shine" style={{ animationDelay: `${(i % 6) * 0.08}s` }} />
        ))}
      </div>
    </div>
  );
}

function SelectionBar({
  media,
  picked,
  canPick,
  onPick,
  section,
  onArrangeSection,
  flow,
  onFlow,
  made,
  onAgain,
  onFinder,
  lift,
  locked,
  box,
  view,
  count,
  liked,
  onLike,
  onComment,
  onArrange,
  onWrap,
  onGenerateFrom,
  onDelete,
}: {
  /** One picture or clip: pick it for the film (if it is in a shot). */
  media: boolean;
  picked: boolean;
  canPick: boolean;
  onPick: () => void;
  /** One section: Arrange lays it out, a different way each click. */
  section?: string;
  onArrangeSection: (id: string) => void;
  /** A film's section: auto layout on or off (undefined when it is not a film). */
  flow?: boolean;
  onFlow: () => void;
  /** One made picture: more versions, and its file in Finder. */
  made: boolean;
  onAgain: () => void;
  onFinder: () => void;
  /** A section is selected: its name sits above it, so the bar goes higher. */
  lift: boolean;
  locked: boolean;
  box: Box;
  view: View;
  count: number;
  liked: boolean;
  onLike: () => void;
  onComment: () => void;
  onArrange: (how: AlignMode | "tidy") => void;
  onWrap: () => void;
  onGenerateFrom: () => void;
  onDelete: () => void;
}) {
  const left = view.x + (box.x + box.w / 2) * view.k;
  // above the selection; with no room above it (the canvas panel's top edge), below it, so it never covers what you picked
  const above = view.y + box.y * view.k - (lift ? 76 : 54);
  const below = view.y + (box.y + box.h) * view.k + 12;
  const top = above >= 12 ? above : below < window.innerHeight - 200 ? Math.max(12, below) : 12;
  const [tidyOpen, setTidyOpen] = useState(false);
  // Only what you do most with this selection; everything else is in the right panel or the right-click menu.
  return (
    <div className="bar selbar" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
      {section ? (
        !locked ? (
          <>
            {flow !== undefined ? (
              <button className={flow ? "icon on" : "icon"} title={flow ? "Auto layout is on: click to place by hand" : "Auto layout: stack the cards"} onClick={onFlow}>
                {Icon.flow}
              </button>
            ) : null}
            {!flow ? (
              <button className="icon" title="Arrange: press again for another layout" onClick={() => onArrangeSection(section)}>
                {Icon.tidy}
              </button>
            ) : null}
          </>
        ) : null
      ) : count === 1 ? (
        <>
          {media && canPick && made ? (
            <button className={picked ? "icon on" : "icon"} title={picked ? "In the film  P" : "Use in the film  P"} onClick={onPick} disabled={locked}>
              {Icon.film}
            </button>
          ) : null}
          {made && !locked ? (
            <button className="icon" title="More versions  ⌘Enter" onClick={onAgain}>
              {Icon.again}
            </button>
          ) : null}
        </>
      ) : (
        <>
          {locked ? null : (
            <>
              <span className="selbar-tidy">
                <button className={tidyOpen ? "icon on" : "icon"} title="Tidy and align" onClick={() => setTidyOpen((o) => !o)}>
                  {Icon.tidy}
                </button>
                {tidyOpen ? (
                  <div className="menu selbar-menu" onClick={() => setTidyOpen(false)}>
                    <button onClick={() => onArrange("tidy")}>
                      <span className="menu-ico">{Icon.tidy}</span>Tidy up<kbd>⌃⌥T</kbd>
                    </button>
                    <button onClick={() => onArrange("left")}>
                      <span className="menu-ico">{Icon.alignLeft}</span>Align left<kbd>⌥A</kbd>
                    </button>
                    <button onClick={() => onArrange("top")}>
                      <span className="menu-ico">{Icon.alignTop}</span>Align top<kbd>⌥W</kbd>
                    </button>
                  </div>
                ) : null}
              </span>
              <button className="icon" title="Wrap in a section  ⌘G" onClick={onWrap}>
                {Icon.wrap}
              </button>
            </>
          )}
        </>
      )}
      {locked ? null : (
        <>
          <span className="sep" />
          <button className="icon" title="Delete  ⌫" onClick={onDelete}>
            {Icon.trash}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * A right-click row: label, shortcut, action, and optionally an icon or a submenu. An action of null means the row does
 * not apply and is left out; false means it is there but not allowed here (a locked page), so it shows greyed.
 */
type MenuRow = [string, string, (() => void) | null | false, { icon?: React.ReactNode; sub?: MenuRow[]; head?: boolean }?] | "-";

/** Rows that show: the ones that apply, with no separator at either end or twice in a row. */
function visibleRows(rows: MenuRow[]) {
  const out: MenuRow[] = [];
  for (const r of rows) {
    if (r === "-") {
      if (out.length && out[out.length - 1] !== "-") out.push(r);
      continue;
    }
    if (r[3]?.head) {
      out.push(r);
      continue;
    }
    if (r[3]?.sub ? !visibleRows(r[3].sub).some((x) => x !== "-") : r[2] === null) continue;
    out.push(r);
  }
  while (out[out.length - 1] === "-") out.pop();
  return out;
}

function ContextMenu({ at, actions, onClose }: { at: { x: number; y: number; above?: number }; actions: MenuRow[]; onClose: () => void }) {
  const rows = visibleRows(actions);
  const [sub, setSub] = useState<number | null>(null);
  // Keep the menu on screen (round 5: measured, not guessed): it flips above the point when there is no room under it,
  // else it is clamped to the window and scrolls when it is taller than the window.
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el) setSize((o) => (o && o.w === el.offsetWidth && o.h === el.scrollHeight ? o : { w: el.offsetWidth, h: el.scrollHeight }));
  });
  const H = window.innerHeight;
  const height = Math.min(size?.h ?? rows.reduce((h, a) => h + (a === "-" ? 9 : 32), 10), H - 16);
  const left = Math.max(8, Math.min(at.x, window.innerWidth - (size?.w ?? 228) - 8));
  const top = at.y + height > H - 8 && at.y - height >= 8 ? at.y - height - (at.above ?? 0) : Math.max(8, Math.min(at.y, H - height - 8));
  const flip = left > window.innerWidth - 470;
  const row = (a: Exclude<MenuRow, "-">, i: number, inSub: boolean) => {
    if (a[3]?.head) return <span key={`h:${a[0]}`} className="fl-menu-head">{a[0]}</span>;
    const kids = a[3]?.sub;
    const button = (
      <button
        key={inSub ? `${i}:${a[0]}` : a[0]}
        disabled={!kids && !a[2]}
        className={kids && sub === i ? "on" : undefined}
        onPointerEnter={inSub ? undefined : () => setSub(kids ? i : null)}
        onClick={() => {
          if (kids) return setSub(sub === i ? null : i);
          if (a[2]) a[2]();
          onClose();
        }}
      >
        <span className="menu-ico">{a[3]?.icon ?? null}</span>
        {a[0]}
        {a[1] ? <kbd>{a[1]}</kbd> : null}
        {kids ? <span className="menu-more">{Icon.chevron}</span> : null}
      </button>
    );
    if (!kids || sub !== i) return button;
    return (
      <div key={a[0]} className="menu-subwrap">
        {button}
        <div className={`menu menu-sub${flip ? " flip" : ""}`}>
          {visibleRows(kids).map((k, j) => (k === "-" ? <span key={j} className="menu-sep" /> : row(k, j, true)))}
        </div>
      </div>
    );
  };
  return (
    <div ref={box} className="menu ctx-menu fl-menu" style={{ left, top, maxHeight: H - 16, overflowY: size && size.h > H - 16 ? "auto" : undefined, visibility: size ? undefined : "hidden" }} onPointerDown={(e) => e.stopPropagation()}>
      {rows.map((a, i) => (a === "-" ? <span key={i} className="menu-sep" /> : row(a, i, false)))}
    </div>
  );
}

/**
 * The project's beats: rename, reorder, add, remove, or start from one of the sets. Renaming a beat renames it on
 * every block that has it. One save, so ⌘Z takes it back.
 */
function BeatsDialog({ beats, used, onSave, onClose }: { beats: string[]; used: Map<string, number>; onSave: (next: string[], renames: Map<string, string>) => void; onClose: () => void }) {
  const [rows, setRows] = useState(() => beats.map((b) => ({ from: b as string | null, name: b })));
  const move = (i: number, d: number) =>
    setRows((r) => {
      const j = i + d;
      if (j < 0 || j >= r.length) return r;
      const next = [...r];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const save = () => {
    const clean = rows.map((r) => ({ ...r, name: r.name.trim().toLowerCase() })).filter((r) => r.name);
    const names = [...new Set(clean.map((r) => r.name))];
    if (!names.length) return;
    const renames = new Map(clean.filter((r) => r.from && r.from !== r.name).map((r) => [r.from!, r.name]));
    onSave(names, renames);
  };
  return (
    <div className="modal" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="modal-card beats">
        <b>Beats of this project</b>
        <p>The parts the film is built from, in order. Every shot (block) plays one of them; the film strip and Claude follow them.</p>
        <div className="beats-presets">
          {Object.values(STRUCTURES).map((s) => (
            <button key={s.name} title={s.about} onClick={() => setRows(s.beats.map((b, i) => ({ from: beats[i] ?? null, name: b })))}>
              {s.name}
            </button>
          ))}
        </div>
        <div className="beats-list">
          {rows.map((r, i) => (
            <div key={i} className="beats-row">
              <span className="beats-n">{i + 1}</span>
              <input value={r.name} placeholder="Beat name" onChange={(e) => setRows((x) => x.map((y, k) => (k === i ? { ...y, name: e.target.value } : y)))} />
              {r.from && used.get(r.from) ? <span className="beats-used">{used.get(r.from)} {used.get(r.from) === 1 ? "shot" : "shots"}</span> : null}
              <button className="icon" title="Up" onClick={() => move(i, -1)} disabled={!i}>
                ↑
              </button>
              <button className="icon" title="Down" onClick={() => move(i, 1)} disabled={i === rows.length - 1}>
                ↓
              </button>
              <button className="icon" title="Remove (shots keep their beat name)" onClick={() => setRows((x) => x.filter((_, k) => k !== i))} disabled={rows.length < 2}>
                {Icon.close}
              </button>
            </div>
          ))}
          <button className="beats-add" onClick={() => setRows((r) => [...r, { from: null, name: "" }])}>
            + Add a beat
          </button>
        </div>
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save}>
            Save beats
          </button>
        </div>
      </div>
    </div>
  );
}

/** Where the ElevenLabs key goes in. It is checked, then stored encrypted on this Mac; it never reaches Claude. */
function KeyDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError("");
    const r = await fetch("/api/key", { method: "POST", body: JSON.stringify({ key }) });
    const d = (await r.json()) as { error?: string };
    setBusy(false);
    if (!r.ok) return setError(d.error ?? "Could not save the key");
    onSaved();
  };
  return (
    <div className="modal" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="modal-card">
        <b>Connect ElevenLabs</b>
        <p>
          The board makes pictures and clips with your ElevenLabs account (image and video need the Pro plan or above). Create an API key with the Image & Video permission at{" "}
          <a href="https://elevenlabs.io/app/settings/api-keys" target="_blank" rel="noreferrer">
            elevenlabs.io, API keys
          </a>
          , and paste it here. It is stored encrypted on this Mac, and Claude never sees it.
        </p>
        <input autoFocus type="password" placeholder="sk_..." value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save()} />
        {error ? <p className="modal-error">{error}</p> : null}
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!key.trim() || busy} onClick={() => void save()}>
            {busy ? "Checking" : "Save key"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Help() {
  const rows: [string, string][] = [
    ["Pan", "Two fingers · WASD (shift to go fast) · space-drag · H"],
    ["Zoom", "Pinch or ⌘ scroll · ⌘+ ⌘− · ⇧0 100% · ⇧1 fit all · ⇧2 selection"],
    ["Select", "Drag on empty space · shift-click · ⌘A · Esc"],
    ["Make", "N or Tab add a node (search, models) · T text · F section · ⇧F wall · I colour · ⇧⌘K files · double-click empty board for a note · drop or paste anything"],
    ["Wire", "Drag from a card's right port onto a made node's input · drop it on empty board to pick a node that takes it · X connect"],
    ["Run", "Write in a made node's prompt · ⌘Enter or Run · ▾ Run from here, Run 4 versions"],
    ["Place", "Click places it at its own size · drag draws its box (text: click grows with the words, drag sets the width) · Esc lets go of the tool"],
    ["Move", "Drag · shift locks the axis · alt-drag duplicates · ⌘ while dragging stops snapping · arrows (shift 10)"],
    ["Edit", "Double-click or Enter · ⌘D duplicate · ⌘C ⌘X ⌘V · ⌫ delete · ⌘Z ⇧⌘Z"],
    ["Arrange", "⌥A ⌥D ⌥W ⌥S align · ⌥H ⌥V centre · ⌃⌥T tidy · ⌘G wrap in section · ⌘] ⌘[ order"],
    ["Mark", "L star · R skip · C annotate"],
    ["View", "⌘F find · ⌘\\ or ⌘. Structure · ⌘J Details · ⇧⌘\\ hide the interface · right-click for more"],
    ["Claude", "/ or ⌘K the chat bar · Enter asks Claude (its panel opens) · hold ⌥Space to talk"],
    ["Takes", "Space plays or pauses · ← → step frames · P picks for the film · L star · R skip"],
    ["Panel", "Drag pages and sections to reorder · drop a section on another to nest it · click a section to open it · drag its cards to reorder, or out onto the board (⌥ copies) · double-click renames · right-click for more"],
  ];
  return (
    <div className="help" onPointerDown={(e) => e.stopPropagation()}>
      {rows.map(([h, t]) => (
        <div key={h} className="help-row">
          <b>{h}</b>
          <span>{t}</span>
        </div>
      ))}
    </div>
  );
}

/** Bottom right settings (Flows' place for them): the theme, the keyboard shortcuts, hiding everything but the board. */
function Settings({ at, onClose, onKeys, onHideAll, onStorage }: { at: DOMRect; onClose: () => void; onKeys: () => void; onHideAll: () => void; onStorage?: () => void }) {
  const theme = useThemePref();
  return (
    <Pop at={at} side="above" align="end" onClose={onClose} keep=".fl-gear" className="menu fl-menu fl-settings">
      <span className="fl-menu-head">Theme</span>
      {(
        [
          ["system", "Follow the Mac", FI.system],
          ["light", "Light", FI.sun],
          ["dark", "Dark", FI.moon],
        ] as const
      ).map(([id, name, icon]) => (
        <button key={id} className={theme === id ? "check" : ""} onClick={() => (setThemePref(id), onClose())}>
          <span className="fl-add-ic">{icon}</span>
          <span className="fl-add-name">{name}</span>
          <span className="fl-ck">{theme === id ? FI.check : null}</span>
        </button>
      ))}
      <span className="menu-sep" />
      {onStorage ? (
        <button onClick={onStorage}>
          <span className="fl-add-ic">{FI.folder}</span>
          <span className="fl-add-name">Storage and add-ons</span>
        </button>
      ) : null}
      <button onClick={onKeys}>
        <span className="fl-add-ic">{FI.key}</span>
        <span className="fl-add-name">Keyboard shortcuts</span>
        <kbd>?</kbd>
      </button>
      <button onClick={onHideAll}>
        <span className="fl-add-ic">{FI.tree}</span>
        <span className="fl-add-name">Hide everything but the board</span>
        <kbd>{"⇧⌘\\"}</kbd>
      </button>
    </Pop>
  );
}
