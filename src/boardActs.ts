import { hiddenOnBoard } from "./geometry";
import { deconstruct, filmPart } from "./ports";
import type { Node, Wire } from "./types";

/**
 * Small board actions of round 4, kept out of App.tsx: fitting a section to its cards, a wall that remembers the
 * layout it had, a sound node from a dragged stem, and the context a Text node's Run sends to Claude.
 */

/** Every card a section holds, through nested sections, that the board draws. */
function heldBy(sec: Node, all: Node[]): Node[] {
  const out: Node[] = [];
  const walk = (id: string) => {
    for (const n of all) {
      if (n.in !== id || n.id === sec.id || hiddenOnBoard(n, all)) continue;
      out.push(n);
      if (n.type === "section") walk(n.id);
    }
  };
  walk(sec.id);
  return out;
}

/** The section's box fitted tightly around its cards (40 on the sides and bottom, 60 for the title row); no card moves. */
export function fitSection(sec: Node, all: Node[]): Pick<Node, "x" | "y" | "w" | "h"> | null {
  const kids = heldBy(sec, all);
  if (!kids.length) return null;
  const left = Math.min(...kids.map((n) => n.x));
  const top = Math.min(...kids.map((n) => n.y));
  const right = Math.max(...kids.map((n) => n.x + n.w));
  const bottom = Math.max(...kids.map((n) => n.y + n.h));
  const x = Math.round(left - 40);
  const y = Math.round(top - 60);
  return { x, y, w: Math.max(160, Math.round(right + 40 - x)), h: Math.max(120, Math.round(bottom + 40 - y)) };
}

/** Before a section becomes a wall: its size and where each of its own cards was. */
export const unwallOf = (sec: Node, all: Node[]): NonNullable<Node["unwall"]> => ({
  w: sec.w,
  h: sec.h,
  at: Object.fromEntries(all.filter((n) => n.in === sec.id).map((n) => [n.id, [n.x, n.y] as [number, number]])),
});

/**
 * A wall switched on or off, as one change to the list: on, it keeps the layout it had (`unwall`) and takes its wall
 * width; off, the section and the cards still in it go back exactly where they were (new cards stay where they are).
 */
export function toggleWall(all: Node[], id: string, on: boolean, wallWidth: (sec: Node, all: Node[]) => number): Node[] {
  const sec = all.find((n) => n.id === id);
  if (!sec) return all;
  if (on) return all.map((n) => (n.id === id ? { ...n, wall: true, unwall: unwallOf(n, all), w: wallWidth(n, all) } : n));
  const back = sec.unwall;
  return all.map((n) => {
    if (n.id === id) {
      const { unwall: _gone, ...rest } = n;
      return { ...rest, wall: undefined, ...(back ? { w: back.w, h: back.h } : {}) };
    }
    const at = back?.at[n.id];
    return at && n.in === id ? { ...n, x: at[0], y: at[1] } : n;
  });
}

/** A sound node of one stem over a card's stretch of its film (it plays `keep[0]` of the film-long stem file). */
export function stemNode(stem: { name: string; src: string; from: number; to: number }, at: { x: number; y: number }, page: string, id: string): Node {
  const to = Number.isFinite(stem.to) ? stem.to : stem.from + 600;
  return { id, type: "audio", page, x: Math.round(at.x - 160), y: Math.round(at.y - 38), w: 320, h: 76, src: stem.src, caption: stem.name, keep: [{ in: stem.from, out: to }] };
}

/**
 * What a Text node's Run sends with its instruction: the text of what is wired in (notes, other Text nodes, a made
 * node's prompt, a shot's facts read as a prompt) and the pictures wired in (a shot card's frame, a picture's file).
 */
export function textContext(node: Node, wires: Wire[], all: Node[]): { context: string; pictures: string[] } {
  const byId = new Map(all.map((n) => [n.id, n]));
  const parts: string[] = [];
  const pictures: string[] = [];
  for (const w of wires.filter((x) => x.to === node.id)) {
    const n = byId.get(w.from);
    if (!n) continue;
    const name = n.name ? `@${n.name}` : n.caption?.split("\n")[0] || n.title || n.type;
    const text = n.type === "note" || n.type === "text" ? (n.text ?? "") : n.type === "link" ? [n.url, n.text].filter(Boolean).join(" ") : n.made?.prompt || deconstruct(n);
    if (text?.trim()) parts.push(`${name}:\n${text.trim()}`);
    const part = filmPart(n);
    if (n.type === "image" && n.src) pictures.push(n.src);
    else if (part) parts.push(`${name} is a clip of ${part.film}${Number.isFinite(part.to) ? ` from ${part.from.toFixed(1)} s to ${part.to.toFixed(1)} s` : ""}.`);
  }
  return { context: parts.join("\n\n"), pictures };
}
