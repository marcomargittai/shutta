import { useEffect, useRef, useState } from "react";
import { FeedbackButton } from "./Feedback";
import { Icon } from "./icons";
import type { Tool, View } from "./types";

/**
 * The board's tools, in one row at the bottom of the canvas (like Storyflow's dock): what you can put on the board.
 * Claude lives in the right panel; the round button at the bottom right opens it.
 */
export type DockAction = "note" | "text" | "wall" | "swatch" | "section" | "connect" | "file";

/**
 * The placing tools, like Figma's: pick one (or press its key) and the pointer says where it goes; a click puts the
 * thing there at its own size, a drag draws its box. Then the tool goes back to select and the new thing is selected.
 */
export const TOOLS: { id: DockAction; icon: React.ReactNode; tip: string; key?: string; name?: string }[] = [
  { id: "note", icon: Icon.note, tip: "Note", key: "N" },
  { id: "text", icon: Icon.text, tip: "Text", key: "T" },
  { id: "wall", icon: Icon.wall, tip: "Wall: cards stack in one column", key: "⇧F" },
  { id: "swatch", icon: Icon.swatch, tip: "Colour", key: "I" },
  { id: "section", icon: Icon.section, tip: "Section", key: "F" },
  { id: "connect", icon: Icon.connect, tip: "Connect", key: "X" },
  { id: "file", icon: Icon.upload, tip: "Pictures, films and documents from this Mac", key: "⇧⌘K", name: "Files from this Mac" },
];

/** When the board column is narrow, these go behind "More" first (the least used last in this list stays longest). */
const KEEP = ["note", "text", "section", "connect", "file", "wall", "swatch"] as const;
/** One button and its gap, and the dock's own padding (see .tool-dock in shell.css). */
const BTN = 40;
const PAD = 8;
/** The whole dock's width. */
export const DOCK_FULL = TOOLS.length * BTN + PAD;

/**
 * The dock. `room` is the width it may take (the board column between the zoom row and the Claude button or a panel):
 * when all the tools do not fit, the less used ones go behind a "More" button, so the dock never covers anything.
 */
export function ToolDock({ tool, locked, room, style, onAction }: { tool: Tool; locked: boolean; room?: number; style?: React.CSSProperties; onAction: (a: DockAction) => void }) {
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!more) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Element) && setMore(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMore(false);
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [more]);
  if (locked) return null;
  const fits = room === undefined || room >= DOCK_FULL ? TOOLS.length : Math.max(0, Math.floor((room - PAD) / BTN) - 1);
  const shown = new Set<DockAction>(KEEP.slice(0, fits));
  const inDock = TOOLS.filter((t) => shown.has(t.id));
  const hidden = TOOLS.filter((t) => !shown.has(t.id));
  const tipOf = (it: (typeof TOOLS)[number]) => (it.key ? `${it.tip}  ${it.key}` : it.tip);
  return (
    <div ref={box} className="tool-dock" style={style} onPointerDown={(e) => e.stopPropagation()}>
      {inDock.map((it) => (
        <button key={it.id} className={`icon tool-btn${tool === it.id ? " on" : ""}`} data-tip={tipOf(it)} aria-label={tipOf(it)} onClick={() => onAction(it.id)}>
          {it.icon}
        </button>
      ))}
      {hidden.length ? (
        <span className="tool-more">
          <button className={`icon tool-btn${more || hidden.some((t) => t.id === tool) ? " on" : ""}`} data-tip="More tools" aria-label="More tools" onClick={() => setMore((m) => !m)}>
            {Icon.more}
          </button>
          {more ? (
            <div className="menu up tool-menu">
              {hidden.map((it) => (
                <button
                  key={it.id}
                  className={tool === it.id ? "on" : ""}
                  onClick={() => {
                    setMore(false);
                    onAction(it.id);
                  }}
                >
                  <span className="tm-icon">{it.icon}</span>
                  {it.name ?? it.tip.split(":")[0]}
                  {it.key ? <kbd>{it.key}</kbd> : null}
                </button>
              ))}
            </div>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** Bottom left of the canvas: zoom out, the zoom level (its menu has the rest), zoom in, undo, redo, fit. */
export function MapAndZoom({
  view,
  left,
  menu,
  onZoom,
  onFit,
  onUndo,
  onRedo,
  menuOpen,
  onMenu,
}: {
  view: View;
  left: number;
  menu: React.ReactNode;
  menuOpen: boolean;
  onMenu: () => void;
  onZoom: (k: number) => void;
  onFit: () => void;
  onUndo: () => void;
  onRedo: () => void;
}) {
  return (
    <div className="map-zoom" style={{ left }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="zoom-row">
        <button className="icon" data-tip="Zoom out  ⌘−" aria-label="Zoom out" onClick={() => onZoom(view.k / 1.5)}>
          {Icon.minus}
        </button>
        <button className={`zoom-pct${menuOpen ? " on" : ""}`} data-tip="Zoom and view" onClick={onMenu}>
          {Math.round(view.k * 100)}%
        </button>
        <button className="icon" data-tip="Zoom in  ⌘+" aria-label="Zoom in" onClick={() => onZoom(view.k * 1.5)}>
          {Icon.plus}
        </button>
        <span className="zoom-sep" />
        <button className="icon" data-tip="Undo  ⌘Z" aria-label="Undo" onClick={onUndo}>
          {Icon.undo}
        </button>
        <button className="icon" data-tip="Redo  ⇧⌘Z" aria-label="Redo" onClick={onRedo}>
          {Icon.redo}
        </button>
        <button className="icon" data-tip="Fit all  ⇧1" aria-label="Fit all" onClick={onFit}>
          {Icon.fit}
        </button>
        <span className="zoom-sep" />
        <FeedbackButton />
      </div>
      {menuOpen ? menu : null}
    </div>
  );
}
