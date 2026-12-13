import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Connectors } from "./Connectors";
import { Icon } from "./icons";
import { STRUCTURES, TRASH_DAYS, type BoardInfo, type Node, type Page, type Structure, type TrashedPage } from "./types";

/**
 * The left panel, like Figma's. On top the project switcher (a board is a project), then the board's pages
 * (a flat list), then the open page's sections as a tree: a section inside a section is a subfolder.
 * Drag pages and sections to reorder them; drop a section on another to put it inside. Double-click renames,
 * right-click for more. The lock next to a page locks or unlocks it.
 */

type Where = "before" | "after" | "inside";
type Drag = { kind: "page"; id: string } | { kind: "section"; id: string };
type MenuItem = [string, (() => void) | null] | "-";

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
  pageName,
  locked,
  sections,
  counts,
  selected,
  picked,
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
  onSearch,
  onClose,
  reviewCount = 0,
  onReview,
}: {
  board: string;
  boardName: string;
  boards: BoardInfo[];
  pages: Page[];
  pageId: string;
  pageName: string;
  locked: boolean;
  /** The open page's sections, in panel order. */
  sections: Node[];
  counts: Map<string, number>;
  selected: Set<string>;
  /** Shots that have a picked picture. */
  picked: Set<string>;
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
  onSearch: () => void;
  onClose: () => void;
  /** Clips on the open page: with any, a Review button opens them one by one (src/review/). */
  reviewCount?: number;
  onReview?: () => void;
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
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  /** The Recently deleted list, opened from the project menu. */
  const [trashOpen, setTrashOpen] = useState(false);
  useEffect(() => {
    if (!trashOpen) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof PointerEvent && (e.target as Element).closest(".sb-trash")) return;
      setTrashOpen(false);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [trashOpen]);
  useEffect(() => {
    if (!trash.length) setTrashOpen(false);
  }, [trash.length]);
  const drag = useRef<Drag | null>(null);
  const [over, setOver] = useState<{ key: string; where: Where } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e instanceof PointerEvent && (e.target as Element).closest(".sb-menu")) return;
      setMenu(null);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", close, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", close, true);
    };
  }, [menu]);

  const toggle = (key: string) => setShut((s) => (s.has(key) ? new Set([...s].filter((x) => x !== key)) : new Set([...s, key])));
  const openMenu = (e: React.MouseEvent, items: MenuItem[], below = false) => {
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(below ? { x: r.left, y: r.bottom + 4, items } : { x: e.clientX, y: e.clientY, items });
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
      setOver(null);
    },
  });
  const dragProps = (d: Drag, enabled = true) =>
    enabled && rename === null
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            drag.current = d;
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", "");
          },
          onDragEnd: () => {
            drag.current = null;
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

  const chevron = (key: string, open: boolean, show: boolean) => (
    <span
      className={`sb-chev${open ? " open" : ""}${show ? "" : " none"}`}
      onClick={(e) => {
        e.stopPropagation();
        if (show) toggle(key);
      }}
    >
      {Icon.chevron}
    </span>
  );

  /* ----- Pages ----- */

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
    return (
      <div
        key={key}
        className={`sb-row page${p.id === pageId ? " on" : ""}${mark(key)}`}
        onClick={() => onPage(p.id)}
        onDoubleClick={() => setRename(key)}
        onContextMenu={(e) =>
          openMenu(e, [
            ["Rename", () => setRename(key)],
            [p.locked ? "Unlock" : "Lock", () => setLock(p, !p.locked)],
            ...(pages.length < 2 ? [] : (["-", [counts.get(p.id) ? "Delete page\u2026" : "Delete page", () => onDeletePage(p.id)]] as MenuItem[])),
          ])
        }
        {...dragProps({ kind: "page", id: p.id })}
        {...dropProps(key, { kind: "page", id: p.id }, false, (t, w) => {
          const d = drag.current;
          if (d?.kind === "page") movePage(d.id, t.id, w);
        })}
      >
        {name(key, p.name, (v) => onPages(pages.map((q) => (q.id === p.id ? { ...q, name: v } : q))))}
        <button
          className={`sb-lock${p.locked ? " locked" : ""}`}
          title={p.locked ? "Locked: look, star and annotate only. Click to unlock." : "Lock this page"}
          onClick={(e) => {
            e.stopPropagation();
            setLock(p, !p.locked);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {p.locked ? Icon.lock : Icon.unlock}
        </button>
      </div>
    );
  };

  /* ----- Sections of the open page ----- */

  const kids = useMemo(() => {
    const ids = new Set(sections.map((s) => s.id));
    const m = new Map<string, Node[]>();
    for (const s of sections) {
      const parent = s.in && ids.has(s.in) ? s.in : "";
      m.set(parent, [...(m.get(parent) ?? []), s]);
    }
    return m;
  }, [sections]);

  const sectionRow = (s: Node, depth: number): ReactNode => {
    const key = `s:${s.id}`;
    const children = kids.get(s.id) ?? [];
    const open = !shut.has(key);
    return (
      <div key={key}>
        <div
          className={`sb-row section${selected.has(s.id) ? " on" : ""}${mark(key)}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => onSection(s)}
          onDoubleClick={() => !locked && setRename(key)}
          onContextMenu={(e) =>
            openMenu(e, [
              ["Rename", locked ? null : () => setRename(key)],
              ["New section inside", locked ? null : () => setRename(`s:${onNewSection(s.id)}`)],
              ["Ungroup section", locked ? null : () => onDeleteSection(s.id)],
            ])
          }
          {...dragProps({ kind: "section", id: s.id }, !locked)}
          {...dropProps(key, { kind: "section", id: s.id }, true, (t, w) => {
            const d = drag.current;
            if (d?.kind === "section" && t.kind === "section" && d.id !== t.id) onSectionMove(d.id, t.id, w);
          })}
        >
          {chevron(key, open, children.length > 0)}
          {name(key, s.title || "Untitled section", (v) => onSectionRename(s.id, v))}
          {s.beat ? <span className={`sb-dot${picked.has(s.id) ? " on" : ""}`} title={`${s.beat} · ${picked.has(s.id) ? "has a pick" : "no pick yet"}`} /> : null}
        </div>
        {open ? children.map((c) => sectionRow(c, depth + 1)) : null}
      </div>
    );
  };

  const selectedSection = sections.find((s) => selected.has(s.id));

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
      onClick={() => setMenu(null)}
    >
      <div className="sb-top">
        {rename === "board" ? (
          <div className="sb-board">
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
            className="sb-board"
            title="Projects"
            onDoubleClick={() => setRename("board")}
            onClick={(e) =>
              openMenu(
                e,
                [
                  ...boards.map((b): MenuItem => [`${b.id === board ? "\u2713 " : "\u25cb "}${b.name}`, b.id === board ? () => {} : () => onBoard(b.id)]),
                  "-",
                  ...(guest
                    ? []
                    : ([...Object.entries(STRUCTURES).map(([key, s]): MenuItem => [`New ${s.name.toLowerCase()} project`, () => onNewProject(key as Structure)]), ["Join a shared project…", () => onJoinProject?.()], "-"] as MenuItem[])),
                  ["Edit beats", onEditBeats],
                  ["Rename project", () => setRename("board")],
                  ...(guest || !trash.length ? [] : ([[`Recently deleted (${trash.length})`, () => setTrashOpen(true)]] as MenuItem[])),
                  // The Connectors pop lives at the foot of the panel; its own button is hidden, this opens it.
                  ...(guest ? [] : ([["Connectors\u2026", () => document.querySelector<HTMLButtonElement>(".sidebar .connectors .conn-btn")?.click()]] as MenuItem[])),
                  ...(guest ? [] : ([["Delete project…", onDeleteProject]] as MenuItem[])),
                ],
                true,
              )
            }
          >
            <span className="sb-name">{boardName}</span>
            <span className="sb-caret">{Icon.chevron}</span>
          </button>
        )}
        <button className="icon" title="Find  ⌘F" onClick={onSearch}>
          {Icon.search}
        </button>
        <button className="icon" title="Hide panel  ⌘." onClick={onClose}>
          {Icon.sidebar}
        </button>
      </div>

      <div className="sb-pane pages">
        <div className="sb-head">
          <span className="sb-name">Pages</span>
          <button className="sb-add" title="New page" onClick={() => setRename(`p:${onNewPage()}`)}>
            +
          </button>
        </div>
        <div className="sb-list">{pages.map(pageRow)}</div>
      </div>

      <div className="sb-pane sections">
        <div className="sb-head">
          <span className="sb-name">{pageName}</span>
          {!locked ? (
            <button
              className="sb-add"
              title={selectedSection ? `New section inside ${selectedSection.title || "the selected section"}` : "New section"}
              onClick={() => setRename(`s:${onNewSection(selectedSection?.id ?? null)}`)}
            >
              +
            </button>
          ) : null}
        </div>
        {onReview && reviewCount ? (
          <button className="sb-review" title="Watch every clip on this page and keep or skip it" onClick={onReview}>
            <span>Review clips</span>
            <span className="sb-review-n">{reviewCount}</span>
          </button>
        ) : null}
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
          {(kids.get("") ?? []).map((s) => sectionRow(s, 0))}
          {!sections.length ? <div className="sb-empty">No sections</div> : null}
          <div className={`sb-tail${over?.key === "s:" ? " drop-after" : ""}`} />
        </div>
      </div>

      {menu ? (
        <div
          className="menu sb-menu"
          style={{
            left: Math.max(8, Math.min(menu.x, window.innerWidth - 228)),
            top: Math.max(8, Math.min(menu.y, window.innerHeight - menu.items.reduce((h, a) => h + (a === "-" ? 9 : 30), 10) - 8)),
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {menu.items.map((item, i) =>
            item === "-" ? (
              <span key={i} className="menu-sep" />
            ) : (
              <button
                key={item[0]}
                disabled={!item[1]}
                className={item[0].startsWith("\u2713") ? "check" : undefined}
                onClick={() => {
                  item[1]?.();
                  setMenu(null);
                }}
              >
                {/^[\u2713\u25cb] /.test(item[0]) ? (
                  <>
                    <span className="ck">{item[0][0] === "\u2713" ? "\u2713" : ""}</span>
                    {item[0].slice(2)}
                  </>
                ) : (
                  item[0]
                )}
              </button>
            ),
          )}
        </div>
      ) : null}
      {trashOpen && trash.length ? (
        <div className="menu sb-menu sb-trash" style={{ left: 8, top: 52, width: 260 }} onClick={(e) => e.stopPropagation()}>
          <span style={{ padding: "6px 10px 4px", fontSize: 11, color: "var(--mute)" }}>Recently deleted · kept {TRASH_DAYS} days</span>
          {[...trash].reverse().map((t) => (
            <button key={`${t.deletedAt}:${t.page.id}`} title={`Restore the page "${t.page.name}" with everything on it`} onClick={() => onRestorePage(t.deletedAt, t.page.id)}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{t.page.name}</span>
              <kbd>{`${t.nodes.length} · ${ago(t.deletedAt)}`}</kbd>
              <span style={{ color: "var(--accent)", flex: "none" }}>Restore</span>
            </button>
          ))}
        </div>
      ) : null}
      {guest ? null : <Connectors />}
    </aside>
  );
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
