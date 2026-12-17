import { small } from "./Item";
import { FI } from "./flowIcons";
import type { Node, Page } from "./types";

/** The board's Annotations tab (in the right panel beside Chat): every annotation on the board, newest first. A row goes to its card. */

const nameOf = (n: Node) =>
  n.name ? `@${n.name}` : (n.caption?.split("\n")[0] || n.title || n.made?.prompt || n.say?.text || n.src?.split("/").pop() || n.type).slice(0, 80);

/** Every annotation on the board, newest first; a row goes to its card. */
export function NotesList({ nodes, pages, onGo }: { nodes: Node[]; pages: Page[]; onGo: (id: string) => void }) {
  const rows = nodes
    .flatMap((n) => (n.comments ?? []).map((c, i) => ({ n, c, i })))
    .sort((a, b) => String(b.c.at ?? "").localeCompare(String(a.c.at ?? "")));
  return (
    <div className="fl-notes">
      <div className="fl-pbody">
        {rows.length ? (
          rows.map(({ n, c, i }) => (
            <button key={`${n.id}:${i}`} className="fl-note-row" onClick={() => onGo(n.id)}>
              <span className="fl-athumb sm">{(n.type === "image" || n.type === "video") && n.src && !/\.(pdf|svg)$/i.test(n.src) ? <img src={small(n.src, 80, n.type === "video" ? 0.5 : undefined)} alt="" draggable={false} loading="lazy" /> : FI.note}</span>
              <span className="fl-note-text">
                <span>{c.text}</span>
                <small>
                  {nameOf(n)}
                  {pages.length > 1 && pages.find((p) => p.id === n.page) ? ` · ${pages.find((p) => p.id === n.page)!.name}` : ""}
                </small>
              </span>
            </button>
          ))
        ) : (
          <p className="fl-pempty">No annotations yet. Select a card and press C.</p>
        )}
      </div>
    </div>
  );
}
