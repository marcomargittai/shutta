import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Connectors } from "./Connectors";
import { clearDropTarget, markDropTargetAt } from "./dropTarget";
import { Icon } from "./icons";
import { Pop } from "./Pop";
import { PlanRows } from "./Plan";
import { SupportRow } from "./Support";
import { STRUCTURES, TRASH_DAYS, type BoardInfo, type Node, type Page, type Structure, type TrashedPage } from "./types";

/**
 * The left panel, like Figma's: a column flush with the window's left edge, a hairline where it meets the board.
 * On top the project switcher (a round initial, the name, a caret: the projects, New project, Join; the project's own
 * actions behind its "..." or a right-click), then the search field (results show here, in the panel), then Pages
 * (plain rows) and, clearly apart, what is on the open page: its sections, walls and films as a tree, each with a
 * small picture. Recently deleted pages wait in a quiet row at the foot.
 * Drag pages and sections to reorder them; drop a section on another to put it inside. Double-click renames,
 * right-click for more. The lock on a page locks or unlocks it. ⌥⌘↑ and ⌥⌘↓ go to the page above or below.
 * A click on a section opens it like a tree: its sections, then its cards (a tiny picture and a name each). A click on
 * a card selects and frames it on the board; drag cards to reorder them in their section (a film's section: its cut),
 * or out onto the board or onto another section, which asks whether to move or copy (⌥ always copies).
 */

type Where = "before" | "after" | "inside";
type Drag = { kind: "page"; id: string } | { kind: "section"; id: string };
/** A menu row: its words, what it does (null: shown but off), an icon, and whether it is a destructive one. */
type MenuItem = { label: string; run: (() => void) | null; icon?: ReactNode; danger?: boolean } | "-";
type At = { x: number; y: number } | DOMRect;
/** Where a card dragged from the tree lands: before or after a card row, into a section's row, or on the board. */
type CardOver = { kind: "card"; id: string; sec: string; where: "before" | "after" } | { kind: "section"; sec: string } | { kind: "board"; sec?: string } | null;
/** Where a card taken out of its section goes: a point on screen (the board) or a section (from its row). */
export type CardTo = { x: number; y: number } | { section: string };
/** The remembered answer to "move or copy?" when a card is dragged out of its section. */
const OUT_KEY = "shutta:card-out";

/** Cards in reading order: rows from top to bottom (by centre, a row is about a card tall), then left to right. */
export function readingOrder(list: Node[]): Node[] {
  if (list.length < 2) return [...list];
  const hs = list.map((n) => n.h).sort((a, b) => a - b);
  const pitch = Math.max(1, hs[hs.length >> 1] + 64);
  const top = Math.min(...list.map((n) => n.y + n.h / 2));
  return [...list].sort((a, b) => Math.round((a.y + a.h / 2 - top) / pitch) - Math.round((b.y + b.h / 2 - top) / pitch) || a.x + a.w / 2 - (b.x + b.w / 2));
}

const clock = (t: number) => {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(1).padStart(4, "0")}`;
};
/** A card's name in the tree: a shot is "Shot 3 · 0:02.9", anything else its first words. */
function cardName(n: Node, i: number) {
  const first = (n.caption || n.title || n.text || n.prompt || "").split("\n")[0].replace(/^#+\s*/, "").trim();
  if (n.shot) {
    if (/^Shot \d+/.test(first)) return first;
    const no = n.id.match(/-shot-(\d+)$/)?.[1] ?? String(i + 1);
    const t = Number(n.shot.at ?? n.shot.start);
    return `Shot ${no}${Number.isFinite(t) ? ` · ${clock(t)}` : ""}`;
  }
  const kind: Partial<Record<Node["type"], string>> = { note: "Note", text: "Text", image: "Picture", video: "Film", link: "Link", swatch: "Colour", doc: "Document", audio: "Sound", generate: "Prompt" };
  return first || (n.name ? `@${n.name}` : "") || n.url || kind[n.type] || n.type;
}
const cardIcon = (n: Node) => (n.type === "video" ? Icon.film : n.type === "image" ? Icon.image : n.type === "note" ? Icon.note : n.type === "text" ? Icon.text : n.type === "link" ? Icon.link : n.type === "swatch" ? Icon.swatch : n.type === "doc" ? Icon.page : n.type === "audio" ? Icon.sound : Icon.note);

/** Where a drop lands, from the pointer's height on the row: top edge before, bottom edge after, middle inside. */
function whereOn(e: DragEvent, nest: boolean): Where {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const t = (e.clientY - r.top) / r.height;
  if (!nest) return t < 0.5 ? "before" : "after";
  return t < 0.28 ? "before" : t > 0.72 ? "after" : "inside";
}

export function Sidebar({
  board,
  boardName,
  boards,
  pages,
  pageId,
  locked,
  sections,
  counts,
  selected,
  picked,
  films,
  sectionThumbs,
  onBoard,
  onNewProject,
  onDeleteProject,
  guest,
  onJoinProject,
  onEditBeats,
  onRenameBoard,
  onPage,
  onPages,
  onNewPage,
  onDeletePage,
  trash,
  onRestorePage,
  onSection,
  onSectionMove,
  onSectionRename,
  onNewSection,
  onDeleteSection,
  query,
  onQuery,
  onQueryKey,
  onEndSearch,
  searchRef,
  found,
  onHide,
  cards = [],
  cardThumb,
  onCard,
  onCardOrder,
  onCardOut,
}: {
  board: string;
  boardName: string;
  boards: BoardInfo[];
  pages: Page[];
  pageId: string;
  locked: boolean;
  /** The open page's sections, in panel order. */
  sections: Node[];
  counts: Map<string, number>;
  selected: Set<string>;
  /** Shots that have a picked picture. */
  picked: Set<string>;
  /** Sections that are a film's (a breakdown or one of our films). */
  films?: Set<string>;
  /** A small picture per section: the first picture in it, or its film's frame, as a ready URL. */
  sectionThumbs?: Map<string, string>;
  onBoard: (b: string) => void;
  onNewProject: (structure: Structure) => void;
  onDeleteProject: () => void;
  /** A guest on someone else's Mac: one project, no making or deleting projects. */
  guest?: boolean;
  onJoinProject?: () => void;
  onEditBeats: () => void;
  onRenameBoard: (name: string) => void;
  onPage: (id: string) => void;
  onPages: (pages: Page[]) => void;
  onNewPage: () => string;
  /** Delete a page with what is on it (asks first; it goes to the trash). */
  onDeletePage: (id: string) => void;
  /** Recently deleted pages, newest last. */
  trash: TrashedPage[];
  onRestorePage: (deletedAt: string, id: string) => void;
  onSection: (n: Node) => void;
  onSectionMove: (id: string, target: string, where: Where) => void;
  onSectionRename: (id: string, title: string) => void;
  onNewSection: (parent: string | null) => string;
  onDeleteSection: (id: string) => void;
  /** The search field's words; while there are any, the panel shows what they find (`found`) instead of the pages. */
  query: string;
  onQuery: (q: string) => void;
  /** Enter and shift-Enter step through what is found on the board. */
  onQueryKey: (e: RKeyboardEvent<HTMLInputElement>) => void;
  /** Esc or the clear button: the search is over. */
  onEndSearch: () => void;
  searchRef: RefObject<HTMLInputElement | null>;
  found: ReactNode;
  /** Hide this panel (⌘.); a small button over the board brings it back. */
  onHide?: () => void;
  /** The open page's cards that sit in a section (not sections), for the tree. */
  cards?: Node[];
  /** A tiny picture of a card, as a ready URL. */
  cardThumb?: (n: Node) => string | undefined;
  /** A card's row clicked: select it on the board and frame it. */
  onCard?: (id: string) => void;
  /** Cards dragged into a new order in their section (every card of it, in the new order). */
  onCardOrder?: (section: string, ids: string[]) => void;
  /** A card dragged out of its section: moved or copied onto the board or into another section. */
  onCardOut?: (id: string, to: CardTo, copy: boolean) => void;
}) {
  const [shut, setShut] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(`shut:${board}`) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    localStorage.setItem(`shut:${board}`, JSON.stringify([...shut]));
  }, [shut, board]);
  const [rename, setRename] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: At; items: MenuItem[] } | null>(null);
  /** The project switcher's menu, and the "New project" kinds or the project's actions beside it. */
  const [projects, setProjects] = useState<DOMRect | null>(null);
  const [side, setSide] = useState<{ kind: "new" | "actions"; at: DOMRect } | null>(null);
  const [connectors, setConnectors] = useState<DOMRect | null>(null);
  const [trashAt, setTrashAt] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!trash.length) setTrashAt(null);
  }, [trash.length]);
  const drag = useRef<Drag | null>(null);
  /** What is being dragged, so the drop room at the end of the tree only opens up while a section is in the air. */
  const [dragKind, setDragKind] = useState<Drag["kind"] | null>(null);
  const [over, setOver] = useState<{ key: string; where: Where } | null>(null);
  const boardBtn = useRef<HTMLButtonElement>(null);
  /** Sections opened in the tree (closed until clicked), kept per project. */
  const [opened, setOpened] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(`open:${board}`) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  useEffect(() => {
    localStorage.setItem(`open:${board}`, JSON.stringify([...opened]));
  }, [opened, board]);
  const openSection = (id: string) => setOpened((o) => (o.has(id) ? o : new Set([...o, id])));
  const toggleSection = (id: string) => setOpened((o) => (o.has(id) ? new Set([...o].filter((x) => x !== id)) : new Set([...o, id])));
  /** A card being dragged from the tree: where the pointer is, whether ⌥ is held, where it would land. */
  const [cardDrag, setCardDrag] = useState<{ id: string; x: number; y: number; alt: boolean; over: CardOver } | null>(null);
  /** "Move or copy?" after a card was dropped out of its section, at the drop. */
  const [ask, setAsk] = useState<{ id: string; sec: string; to: CardTo; at: { x: number; y: number } } | null>(null);
  const [always, setAlways] = useState(false);
  const [outPref, setOutPref] = useState<string | null>(() => localStorage.getItem(OUT_KEY));
  // The top bar's page name, double-clicked, renames the page here.
  const live = useRef({ pageId, pages, onPage });
  live.current = { pageId, pages, onPage };
  useEffect(() => {
    const go = () => {
      setShut((s) => (s.has("g:pages") ? new Set([...s].filter((x) => x !== "g:pages")) : s));
      setRename(`p:${live.current.pageId}`);
    };
    // The top bar's project name opens the project switcher here.
    const projectsMenu = () => boardBtn.current && setProjects(boardBtn.current.getBoundingClientRect());
    window.addEventListener("shutta:rename-page", go);
    window.addEventListener("shutta:projects", projectsMenu);
    return () => {
      window.removeEventListener("shutta:rename-page", go);
      window.removeEventListener("shutta:projects", projectsMenu);
    };
  }, []);
  // ⌥⌘↑ / ⌥⌘↓: the page above or below.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.metaKey || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      if ((e.target as Element | null)?.closest?.("input, textarea, [contenteditable]")) return;
      const { pageId: at, pages: list, onPage: go } = live.current;
      const i = list.findIndex((p) => p.id === at) + (e.key === "ArrowUp" ? -1 : 1);
      e.preventDefault();
      e.stopPropagation();
      if (i >= 0 && i < list.length) go(list[i].id);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  const toggle = (key: string) => setShut((s) => (s.has(key) ? new Set([...s].filter((x) => x !== key)) : new Set([...s, key])));
  const openMenu = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ at: { x: e.clientX, y: e.clientY }, items });
  };

  /* ----- Drag and drop ----- */

  const dropProps = (key: string, target: Drag, nest: boolean, onDrop: (t: Drag, w: Where) => void) => ({
    onDragOver: (e: DragEvent) => {
      const d = drag.current;
      if (!d || d.kind !== target.kind) return;
      e.preventDefault();
      e.stopPropagation();
      const where = whereOn(e, nest);
      if (over?.key !== key || over.where !== where) setOver({ key, where });
    },
    onDragLeave: () => setOver((o) => (o?.key === key ? null : o)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (drag.current) onDrop(target, whereOn(e, nest));
      drag.current = null;
      setDragKind(null);
      setOver(null);
    },
  });
  const dragProps = (d: Drag, enabled = true) =>
    enabled && rename === null
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            drag.current = d;
            setDragKind(d.kind);
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", "");
          },
          onDragEnd: () => {
            drag.current = null;
            setDragKind(null);
            setOver(null);
          },
        }
      : {};
  const mark = (key: string) => (over?.key === key ? ` drop-${over.where}` : "");

  const name = (key: string, value: string, onDone: (v: string) => void) =>
    rename === key ? (
      <Rename
        value={value}
        onDone={(v) => {
          setRename(null);
          if (v && v !== value) onDone(v);
        }}
      />
    ) : (
      <span className="sb-name">{value}</span>
    );

  /* ----- Pages: plain rows ----- */

  const setLock = (p: Page, on: boolean) => onPages(pages.map((q) => (q.id === p.id ? { ...q, locked: on || undefined } : q)));
  const movePage = (id: string, target: string, where: Where) => {
    if (id === target) return;
    const moved = pages.find((p) => p.id === id)!;
    const rest = pages.filter((p) => p.id !== id);
    const at = rest.findIndex((p) => p.id === target) + (where === "after" ? 1 : 0);
    onPages([...rest.slice(0, at), moved, ...rest.slice(at)]);
  };

  const pageRow = (p: Page): ReactNode => {
    const key = `p:${p.id}`;
    const on = p.id === pageId;
    return (
      <div
        key={key}
        className={`sb-row page${on ? " on" : ""}${mark(key)}`}
        onClick={() => !on && onPage(p.id)}
        onDoubleClick={() => setRename(key)}
        onContextMenu={(e) =>
          openMenu(e, [
            { label: "Rename", run: () => setRename(key), icon: Icon.compose },
            { label: p.locked ? "Unlock" : "Lock", run: () => setLock(p, !p.locked), icon: p.locked ? Icon.unlock : Icon.lock },
            ...(pages.length < 2 ? [] : (["-", { label: counts.get(p.id) ? "Delete page…" : "Delete page", run: () => onDeletePage(p.id), icon: Icon.trash, danger: true }] as MenuItem[])),
          ])
        }
        {...dragProps({ kind: "page", id: p.id })}
        {...dropProps(key, { kind: "page", id: p.id }, false, (t, w) => {
          const d = drag.current;
          if (d?.kind === "page") movePage(d.id, t.id, w);
        })}
      >
        {name(key, p.name, (v) => onPages(pages.map((q) => (q.id === p.id ? { ...q, name: v } : q))))}
        {rename !== key ? (
          <button
            className={`sb-lock${p.locked ? " locked" : ""}`}
            title={p.locked ? "Locked: look, star and annotate only. Click to unlock." : "Lock this page"}
            aria-label={p.locked ? "Unlock this page" : "Lock this page"}
            onClick={(e) => {
              e.stopPropagation();
              setLock(p, !p.locked);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {p.locked ? Icon.lock : Icon.unlock}
          </button>
        ) : null}
      </div>
    );
  };

  /* ----- What is on the open page: its sections as a tree, each with a small picture ----- */

  const kids = useMemo(() => {
    const ids = new Set(sections.map((s) => s.id));
    const m = new Map<string, Node[]>();
    for (const s of sections) {
      const parent = s.in && ids.has(s.in) ? s.in : "";
      m.set(parent, [...(m.get(parent) ?? []), s]);
    }
    return m;
  }, [sections]);
  const selectedSection = sections.find((s) => selected.has(s.id));
  /** Each section's own cards (not its sections), in reading order. */
  const cardsIn = useMemo(() => {
    const m = new Map<string, Node[]>();
    for (const n of cards) if (n.in && n.type !== "section") m.set(n.in, [...(m.get(n.in) ?? []), n]);
    for (const [k, list] of m) m.set(k, readingOrder(list));
    return m;
  }, [cards]);

  /* ----- Cards dragged from the tree: reorder in their section, or out onto the board or into another section ----- */

  const takeOut = (id: string, sec: string, to: CardTo, copy: boolean, at: { x: number; y: number }) => {
    const pref = localStorage.getItem(OUT_KEY);
    if (copy || pref === "copy" || pref === "move") return onCardOut?.(id, to, copy || pref === "copy");
    setAlways(false);
    setAsk({ id, sec, to, at });
  };
  const answer = (how: "move" | "copy") => {
    if (!ask) return;
    if (always) {
      localStorage.setItem(OUT_KEY, how);
      setOutPref(how);
    }
    setAsk(null);
    onCardOut?.(ask.id, ask.to, how === "copy");
  };
  const forgetOut = () => {
    localStorage.removeItem(OUT_KEY);
    setOutPref(null);
  };
  const startCardDrag = (e: RPointerEvent, n: Node, sec: string) => {
    if (e.button !== 0 || rename !== null) return;
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    const hit = (x: number, y: number): CardOver => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;
      if (el.closest(".sidebar")) {
        const row = el.closest<HTMLElement>("[data-card]");
        if (row) {
          const r = row.getBoundingClientRect();
          return { kind: "card", id: row.dataset.card!, sec: row.dataset.sec!, where: y < r.top + r.height / 2 ? "before" : "after" };
        }
        const srow = el.closest<HTMLElement>("[data-section]");
        return srow && srow.dataset.section !== sec ? { kind: "section", sec: srow.dataset.section! } : null;
      }
      // the board itself, not a panel, a pill or a menu floating over it
      if (!el.closest(".canvas") || el.closest(".inspector, .top-tools, .top-where, .pop, .menu, .tool-dock, .map-zoom, .strip, .studio-layer")) return null;
      return { kind: "board", sec: markDropTargetAt(x, y) };
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return;
      moved = true;
      const over = locked ? null : hit(ev.clientX, ev.clientY);
      if (over?.kind !== "board") clearDropTarget();
      document.body.classList.add("sb-carrying");
      setCardDrag({ id: n.id, x: ev.clientX, y: ev.clientY, alt: ev.altKey, over });
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", esc, true);
      document.body.classList.remove("sb-carrying");
      clearDropTarget();
      setCardDrag(null);
    };
    const cancel = () => stop();
    // Esc lets go of the card: nothing changes
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    };
    const up = (ev: PointerEvent) => {
      const o = moved && !locked ? hit(ev.clientX, ev.clientY) : null;
      stop();
      if (!moved) return onCard?.(n.id);
      if (!o) return;
      if (o.kind === "card" && o.sec === sec) {
        if (o.id === n.id) return;
        const ids = (cardsIn.get(sec) ?? []).map((c) => c.id).filter((id) => id !== n.id);
        ids.splice(ids.indexOf(o.id) + (o.where === "after" ? 1 : 0), 0, n.id);
        return onCardOrder?.(sec, ids);
      }
      const to: CardTo = o.kind === "board" ? { x: ev.clientX, y: ev.clientY } : { section: o.sec };
      takeOut(n.id, sec, to, ev.altKey, { x: ev.clientX, y: ev.clientY });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", esc, true);
  };
  const cardMark = (id: string) => (cardDrag?.over?.kind === "card" && cardDrag.over.id === id ? ` drop-${cardDrag.over.where}` : "");
  const dragged = cardDrag ? cards.find((c) => c.id === cardDrag.id) : undefined;

  const cardRow = (n: Node, i: number, sec: string, depth: number): ReactNode => {
    const thumb = cardThumb?.(n);
    return (
      <div
        key={`c:${n.id}`}
        data-card={n.id}
        data-sec={sec}
        className={`sb-row card${selected.has(n.id) ? " on" : ""}${cardDrag?.id === n.id ? " lifted" : ""}${cardMark(n.id)}`}
        style={{ paddingLeft: 4 + depth * 16 }}
        title={locked ? undefined : "Drag to reorder, or out onto the board (⌥ copies)"}
        onPointerDown={(e) => startCardDrag(e, n, sec)}
      >
        <span className="sb-chev none" />
        <span className={`sb-thumb sb-cthumb${n.type === "swatch" ? " swatch" : ""}`} style={n.type === "swatch" && n.color ? { background: n.color } : undefined}>
          {n.type === "swatch" ? null : cardIcon(n)}
          {thumb ? <img src={thumb} alt="" draggable={false} loading="lazy" decoding="async" onError={(e) => (e.currentTarget.style.display = "none")} /> : null}
        </span>
        <span className="sb-name">{cardName(n, i)}</span>
      </div>
    );
  };

  const sectionRow = (s: Node, depth: number): ReactNode => {
    const key = `s:${s.id}`;
    const children = kids.get(s.id) ?? [];
    const own = cardsIn.get(s.id) ?? [];
    const has = children.length + own.length > 0;
    const open = has && opened.has(s.id);
    const thumb = sectionThumbs?.get(s.id);
    const film = films?.has(s.id);
    const cardOver = cardDrag?.over?.kind === "section" && cardDrag.over.sec === s.id;
    return (
      <div key={key} className="sb-item">
        <div
          data-section={s.id}
          className={`sb-row section${selected.has(s.id) ? " on" : ""}${mark(key)}${cardOver ? " drop-inside" : ""}`}
          style={{ paddingLeft: 4 + depth * 16 }}
          onClick={() => {
            onSection(s);
            // like a tree: a click opens it (the arrow closes it again)
            if (has) openSection(s.id);
          }}
          onDoubleClick={() => !locked && setRename(key)}
          onContextMenu={(e) =>
            openMenu(e, [
              { label: "Rename", run: locked ? null : () => setRename(key), icon: Icon.compose },
              { label: "New section inside", run: locked ? null : () => setRename(`s:${onNewSection(s.id)}`), icon: Icon.plus },
              "-",
              { label: "Ungroup section", run: locked ? null : () => onDeleteSection(s.id), icon: Icon.wrap },
            ])
          }
          {...dragProps({ kind: "section", id: s.id }, !locked)}
          {...dropProps(key, { kind: "section", id: s.id }, true, (t, w) => {
            const d = drag.current;
            if (d?.kind === "section" && t.kind === "section" && d.id !== t.id) onSectionMove(d.id, t.id, w);
          })}
        >
          <span
            className={`sb-chev${open ? " open" : ""}${has ? "" : " none"}`}
            title={has ? (open ? "Close" : "Open") : undefined}
            onClick={(e) => {
              e.stopPropagation();
              if (has) toggleSection(s.id);
            }}
          >
            {Icon.chevron}
          </span>
          <span className="sb-thumb">
            {film ? Icon.film : s.wall ? Icon.wall : Icon.section}
            {thumb ? <img src={thumb} alt="" draggable={false} loading="lazy" decoding="async" onError={(e) => (e.currentTarget.style.display = "none")} /> : null}
          </span>
          {name(key, s.title || (s.wall ? "Untitled wall" : "Untitled section"), (v) => onSectionRename(s.id, v))}
          {s.beat ? <span className={`sb-dot${picked.has(s.id) ? " on" : ""}`} title={`${s.beat} · ${picked.has(s.id) ? "has a pick" : "no pick yet"}`} /> : null}
        </div>
        {open ? children.map((c) => sectionRow(c, depth + 1)) : null}
        {open ? own.map((c, i) => cardRow(c, i, s.id, depth + 1)) : null}
      </div>
    );
  };

  const pagesOpen = !shut.has("g:pages");
  const newPage = () => {
    setShut((s) => new Set([...s].filter((x) => x !== "g:pages")));
    setRename(`p:${onNewPage()}`);
  };
  const newSection = () => setRename(`s:${onNewSection(selectedSection?.id ?? null)}`);
  const top = kids.get("") ?? [];

  /* ----- The project switcher ----- */

  const actions: MenuItem[] = [
    { label: "Rename", run: () => setRename("board"), icon: Icon.compose },
    ...(guest ? [] : ([{ label: "Connectors", run: () => boardBtn.current && setConnectors(boardBtn.current.getBoundingClientRect()), icon: Icon.link }] as MenuItem[])),
    // a remembered answer to "move or copy?" (a card dragged out of its section in the panel) can be taken back here
    ...(outPref ? ([{ label: "Ask again: move or copy", run: forgetOut, icon: Icon.again }] as MenuItem[]) : []),
    ...(guest ? [] : (["-", { label: "Delete project…", run: onDeleteProject, icon: Icon.trash, danger: true }] as MenuItem[])),
  ];
  const closeProjects = () => {
    setProjects(null);
    setSide(null);
  };
  const rowRect = (e: React.MouseEvent) => (e.currentTarget.closest("button, .pm-row") ?? e.currentTarget).getBoundingClientRect();

  const q = query.trim();
  return (
    <aside
      className="sidebar"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onDragOver={(e) => e.stopPropagation()}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="sb-top">
        {rename === "board" ? (
          <div className="sb-board">
            <span className="sb-av">{initial(boardName)}</span>
            <Rename
              value={boardName}
              onDone={(v) => {
                setRename(null);
                if (v && v !== boardName) onRenameBoard(v);
              }}
            />
          </div>
        ) : (
          <button
            ref={boardBtn}
            className={`sb-board${projects ? " on" : ""}`}
            title="Projects (right-click for this project's actions)"
            onDoubleClick={() => setRename("board")}
            onClick={(e) => (projects ? closeProjects() : setProjects(e.currentTarget.getBoundingClientRect()))}
            onContextMenu={(e) => openMenu(e, actions)}
          >
            <span className="sb-av">{initial(boardName)}</span>
            <span className="sb-name">{boardName}</span>
            <span className="sb-caret">{Icon.chevron}</span>
          </button>
        )}
        {onHide ? (
          <button className="icon nav-toggle sb-hide" title="Hide panel  ⌘." aria-label="Hide the left panel" onClick={onHide}>
            {Icon.sidebar}
          </button>
        ) : null}
      </div>

      <div className={`sb-find${q ? " busy" : ""}`} onClick={() => searchRef.current?.focus()}>
        {Icon.search}
        <input
          ref={searchRef}
          value={query}
          placeholder="Search"
          aria-label="Search this page"
          spellCheck={false}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") {
              e.preventDefault();
              onEndSearch();
              e.currentTarget.blur();
              return;
            }
            onQueryKey(e);
          }}
        />
        {q ? (
          <button className="sb-clear" title="Clear  Esc" aria-label="Clear the search" onClick={(e) => (e.stopPropagation(), onEndSearch())}>
            {Icon.close}
          </button>
        ) : (
          <kbd>⌘F</kbd>
        )}
      </div>

      {q ? (
        <div className="sb-found">{found}</div>
      ) : (
        <>
          <div className={`sb-pane pages${pagesOpen ? "" : " shut"}`}>
            <div className="sb-head" onClick={() => toggle("g:pages")}>
              <span className={`sb-chev${pagesOpen ? " open" : ""}`}>{Icon.chevron}</span>
              <span className="sb-name">Pages</span>
              <button
                className="sb-mini"
                title="New page"
                aria-label="New page"
                onClick={(e) => {
                  e.stopPropagation();
                  newPage();
                }}
              >
                {Icon.plus}
              </button>
            </div>
            {pagesOpen ? <div className="sb-list">{pages.map(pageRow)}</div> : null}
          </div>

          <div className="sb-pane layers">
            <div className="sb-head">
              <span className="sb-name">On this page</span>
              {locked ? null : (
                <button className="sb-mini" title={selectedSection ? `New section inside ${selectedSection.title || "the selected section"}` : "New section"} aria-label="New section" onClick={newSection}>
                  {Icon.plus}
                </button>
              )}
            </div>
            <div
              className="sb-list"
              onDragOver={(e) => {
                // Dropping below the last row takes a section out to the top level.
                if (drag.current?.kind !== "section" || e.target !== e.currentTarget) return;
                e.preventDefault();
                setOver({ key: "s:", where: "after" });
              }}
              onDrop={(e) => {
                const d = drag.current;
                if (d?.kind === "section" && e.target === e.currentTarget) onSectionMove(d.id, "", "after");
              }}
            >
              {top.length ? top.map((s) => sectionRow(s, 0)) : <div className="sb-empty">No sections yet</div>}
              <div className={`sb-tail${dragKind === "section" ? " open" : ""}${over?.key === "s:" ? " drop-after" : ""}`} />
            </div>
          </div>
        </>
      )}

      {trash.length ? (
        <div className="sb-foot">
          <button
            className={`sb-trash${trashAt ? " on" : ""}`}
            title={`Deleted pages, kept ${TRASH_DAYS} days`}
            onClick={(e) => (trashAt ? setTrashAt(null) : setTrashAt(e.currentTarget.getBoundingClientRect()))}
          >
            {Icon.archive}
            <span className="sb-name">Recently deleted</span>
            <span className="sb-count">{trash.length}</span>
          </button>
        </div>
      ) : null}

      {trashAt ? (
        <Pop at={trashAt} side="above" onClose={() => setTrashAt(null)} keep=".sb-trash" className="menu sb-menu sb-trash-menu">
          {[...trash].reverse().map((t) => (
            <div key={`${t.deletedAt}:${t.page.id}`} className="sb-gone" title={`${t.page.name}: ${t.nodes.length} cards, deleted ${ago(t.deletedAt)}`}>
              <span className="sb-gone-text">
                <span className="sb-mname">{t.page.name}</span>
                <small>
                  {t.nodes.length} {t.nodes.length === 1 ? "card" : "cards"}, {ago(t.deletedAt)}
                </small>
              </span>
              <button className="sb-restore" title={`Restore the page "${t.page.name}" with everything on it`} onClick={() => onRestorePage(t.deletedAt, t.page.id)}>
                Restore
              </button>
            </div>
          ))}
        </Pop>
      ) : null}

      {projects ? (
        <Pop at={projects} onClose={closeProjects} keep=".sb-board" className="menu sb-menu pm">
          <div className="pm-list">
            {boards.map((b) => {
              const here = b.id === board;
              return (
                <div key={b.id} className={`pm-row${here ? " here" : ""}`}>
                  <button className={here ? "check" : undefined} onClick={() => (here ? closeProjects() : (closeProjects(), onBoard(b.id)))}>
                    <span className="sb-av sm">{initial(b.name)}</span>
                    <span className="sb-mname">{b.name}</span>
                    {here ? <span className="ck">{"\u2713"}</span> : null}
                  </button>
                  {here ? (
                    <button
                      className={`pm-more${side?.kind === "actions" ? " on" : ""}`}
                      title="This project's actions"
                      aria-label="This project's actions"
                      onClick={(e) => setSide(side?.kind === "actions" ? null : { kind: "actions", at: rowRect(e) })}
                    >
                      {Icon.more}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
          {guest ? null : (
            <>
              <span className="menu-sep" />
              <div className="pm-row">
                <button onClick={() => (closeProjects(), onNewProject("story"))} onMouseEnter={() => side?.kind === "actions" && setSide(null)}>
                  <span className="sb-micon">{Icon.plus}</span>
                  <span className="sb-mname">New project</span>
                </button>
                <button
                  className={`pm-more${side?.kind === "new" ? " on" : ""}`}
                  title="Start from another kind: ad, ritual, montage"
                  aria-label="Other kinds of project"
                  onClick={(e) => setSide(side?.kind === "new" ? null : { kind: "new", at: rowRect(e) })}
                >
                  {Icon.chevron}
                </button>
              </div>
              <button className="pm-quiet" onClick={() => (closeProjects(), onJoinProject?.())}>
                <span className="sb-micon">{Icon.share}</span>
                <span className="sb-mname">Join a shared project…</span>
              </button>
              <PlanRows close={closeProjects} />
              <SupportRow close={closeProjects} />
            </>
          )}
        </Pop>
      ) : null}

      {projects && side?.kind === "actions" ? (
        <Pop at={side.at} side="right" onClose={() => setSide(null)} keep=".pm-more" className="menu sb-menu">
          {menuRows(actions, closeProjects)}
        </Pop>
      ) : null}
      {projects && side?.kind === "new" ? (
        <Pop at={side.at} side="right" onClose={() => setSide(null)} keep=".pm-more" className="menu sb-menu pm-kinds">
          {Object.entries(STRUCTURES).map(([key, s]) => (
            <button key={key} title={s.about} onClick={() => (closeProjects(), onNewProject(key as Structure))}>
              <span className="pm-kind">
                <span className="sb-mname">
                  {s.name}
                  {key === "story" ? <small> default</small> : null}
                </span>
                <small>{s.about}</small>
              </span>
            </button>
          ))}
        </Pop>
      ) : null}

      {menu ? (
        <Pop at={menu.at} onClose={() => setMenu(null)} className="menu sb-menu">
          {menuRows(menu.items, () => setMenu(null))}
        </Pop>
      ) : null}
      {guest || !connectors ? null : <Connectors at={connectors} onClose={() => setConnectors(null)} />}

      {ask ? (
        <Pop at={ask.at} onClose={() => setAsk(null)} className="menu sb-menu sb-ask">
          <button onClick={() => answer("move")}>
            <span className="sb-micon">{Icon.move}</span>
            <span className="sb-mname">
              Move here
              {films?.has(ask.sec) && !("section" in ask.to && ask.to.section === ask.sec) ? <small>It leaves the film's cut</small> : null}
            </span>
          </button>
          <button onClick={() => answer("copy")}>
            <span className="sb-micon">{Icon.copy}</span>
            <span className="sb-mname">Copy here</span>
            <kbd title="Hold ⌥ while dropping to copy without asking">⌥</kbd>
          </button>
          <span className="menu-sep" />
          <label className="sb-always" title={`Remembered; "Ask again: move or copy" in the project's menu undoes it`}>
            <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
            Always do this
          </label>
        </Pop>
      ) : null}
      {cardDrag && dragged
        ? createPortal(
            <div className={`sb-ghost${cardDrag.alt ? " copy" : ""}${cardDrag.over ? "" : " nowhere"}`} style={{ left: cardDrag.x + 14, top: cardDrag.y + 10 }}>
              <span className="sb-thumb sb-cthumb">
                {cardIcon(dragged)}
                {cardThumb?.(dragged) ? <img src={cardThumb(dragged)} alt="" draggable={false} /> : null}
              </span>
              <span className="sb-name">{cardName(dragged, (cardsIn.get(dragged.in ?? "") ?? []).indexOf(dragged))}</span>
              {cardDrag.alt ? <span className="sb-ghost-plus">+</span> : null}
            </div>,
            document.body,
          )
        : null}
    </aside>
  );
}

/** Menu rows with their icons; a click runs the row and closes the menu. */
function menuRows(items: MenuItem[], close: () => void) {
  return items.map((item, i) =>
    item === "-" ? (
      <span key={i} className="menu-sep" />
    ) : (
      <button
        key={item.label}
        disabled={!item.run}
        className={item.danger ? "danger" : undefined}
        onClick={() => {
          close();
          item.run?.();
        }}
      >
        <span className="sb-micon">{item.icon}</span>
        {item.label}
      </button>
    ),
  );
}

/** A project's round mark: the first letter or digit of its name. */
function initial(name: string) {
  return (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "·").toUpperCase();
}

/** "today", "yesterday", "3 days ago". */
function ago(iso: string) {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 864e5);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

function Rename({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.select();
  }, []);
  const finish = (next: string) => {
    if (done.current) return;
    done.current = true;
    onDone(next.trim());
  };
  return (
    <input
      ref={ref}
      className="sb-rename"
      value={v}
      draggable={false}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={() => finish(v)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === "Enter") finish(v);
        if (e.key === "Escape") finish(value);
      }}
    />
  );
}
