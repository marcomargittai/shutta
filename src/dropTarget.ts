/**
 * The section something will land in, lit while you drag (a card, a sound, a file from Finder, a piece from the
 * Studio, a Cosmos shot, a box being drawn): the section gets the class `drop-target` (a highlighted outline and a
 * soft fill, src/shell.css). Only one section is lit at a time; call clearDropTarget() when the drag ends.
 *
 * - markDropTarget(box, nodes, skip): from board coordinates, by the same rule the save uses (the smallest section on
 *   the page that holds the box's centre, as `sectionOf` in geometry.ts).
 * - markDropTargetAt(clientX, clientY, { skip }): from a screen point, for drags that only know the pointer (any panel).
 *
 * A drop that never goes into a film's cut (a Cosmos shot, say) passes `skip: notFilms(nodes)`: film sections are
 * then passed over and the section around them (or none) lights instead.
 */
import { filmOfSection } from "./geometry";
import type { Box, Node } from "./types";

/** Sections a drop should pass over: films' sections (their cards are the cut). */
export const notFilms = (nodes: Node[]) => {
  const films = new Set(nodes.filter((n) => n.type === "section" && filmOfSection(n, nodes)).map((n) => n.id));
  return (id: string) => films.has(id);
};

export const DROP_TARGET_CLASS = "drop-target";

let lit: string | null = null;

const el = (id: string) => document.querySelector<HTMLElement>(`.world .node.section[data-id="${CSS.escape(id)}"]`);

function light(id: string | null | undefined) {
  const next = id ?? null;
  if (lit && lit !== next) el(lit)?.classList.remove(DROP_TARGET_CLASS);
  lit = next;
  // set again every time: a re-render of the section may have rewritten its classes
  if (next) el(next)?.classList.add(DROP_TARGET_CLASS);
}

/** The smallest section (of `nodes`, one page) holding the centre of `box`, leaving out `skip` (what is being moved). */
export function sectionUnder(box: Box, nodes: Node[], skip?: Set<string>): string | undefined {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  let best: Node | undefined;
  for (const s of nodes) {
    if (s.type !== "section" || skip?.has(s.id)) continue;
    if (cx < s.x || cy < s.y || cx > s.x + s.w || cy > s.y + s.h) continue;
    if (!best || s.w * s.h < best.w * best.h) best = s;
  }
  return best?.id;
}

/** Light the section a box (board coordinates) would land in; returns its id. `skip`: ids, or a test, to pass over. */
export function markDropTarget(box: Box, nodes: Node[], skip?: Set<string> | ((id: string) => boolean)): string | undefined {
  const id = sectionUnder(box, nodes, typeof skip === "function" ? new Set(nodes.filter((n) => n.type === "section" && skip(n.id)).map((n) => n.id)) : skip);
  light(id);
  return id;
}

/** Light the section under a screen point (the smallest one drawn there); returns its id. */
export function markDropTargetAt(clientX: number, clientY: number, opts?: { skip?: (id: string) => boolean }): string | undefined {
  let best: { id: string; area: number } | undefined;
  for (const s of document.querySelectorAll<HTMLElement>(".world .node.section[data-id]")) {
    if (s.classList.contains("skeleton") || opts?.skip?.(s.dataset.id!)) continue;
    const r = s.getBoundingClientRect();
    if (clientX < r.left || clientY < r.top || clientX > r.right || clientY > r.bottom) continue;
    const area = r.width * r.height;
    if (!best || area < best.area) best = { id: s.dataset.id!, area };
  }
  light(best?.id);
  return best?.id;
}

export function clearDropTarget() {
  light(null);
}
