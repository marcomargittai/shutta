import type { Node, Page } from "../types";

/**
 * What Media full screen shows: the media of the film open in the Studio, never another's.
 * `film` and `home` are the open tab's film and its board node; `films` are the films its cut uses, in the order they
 * first play; `wide` widens it to every clip in the project (the globe, as in the Studio's Media).
 */
export type MediaScope = { film: string; home?: string; name: string; films: string[]; wide?: boolean };

/** A clip Media can show: a video file in the data folder. */
const isClip = (n: Node) => n.type === "video" && !!n.src && !n.src.startsWith("/") && /\.(mp4|mov|m4v|webm)$/i.test(n.src);
/** A file's plain name, so a piece cut from a clip (event/v19/IMG_0964-w0.0-4.8.mp4) finds its footage (footage/img-0964.mp4). */
const plain = (p: string) =>
  (p.split("/").pop() ?? "")
    .replace(/\.[^.]+$/, "")
    .replace(/-w\d+(\.\d+)?-\d+(\.\d+)?$/, "")
    .replace(/^\d+-/, "")
    .toLowerCase()
    .replace(/_/g, "-");
/** Row by row, left to right, as the board reads. */
const reading = (a: Node, b: Node) => (Math.abs(a.y - b.y) > Math.min(a.h, b.h) / 2 ? a.y - b.y : a.x - b.x);

/** A piece of footage the cut uses that has no card on the board: watched in Media, nothing to keep or skip. */
export const isPiece = (n: Node) => n.id.startsWith("piece:");

export function mediaOf(scope: MediaScope, nodes: Node[], pages: Page[]): { clips: Node[]; groups: Map<string, string>; page?: string } {
  const clips = nodes.filter(isClip);
  const home = clips.find((n) => n.id === scope.home) ?? clips.find((n) => n.src === scope.film);
  const out: Node[] = [];
  const groups = new Map<string, string>();
  const seen = new Set<string>();
  const add = (n: Node | undefined, group: string) => {
    if (!n || seen.has(n.id)) return;
    seen.add(n.id);
    out.push(n);
    groups.set(n.id, group);
  };

  if (scope.wide) {
    // every clip in the project, page by page (this film's own first)
    const order = new Map(pages.map((p, i) => [p.id, i]));
    const name = new Map(pages.map((p) => [p.id, p.name]));
    add(home, scope.name);
    for (const n of clips.filter((n) => !n.whole).sort((a, b) => (order.get(a.page ?? "") ?? 0) - (order.get(b.page ?? "") ?? 0) || reading(a, b))) add(n, name.get(n.page ?? "") ?? "");
    return { clips: out, groups, page: home?.page };
  }

  // 1. the film itself
  add(home, scope.name);
  // 2. the films its cut uses, in the order they play: their card on the board, or the footage a piece was cut from
  const other = "From other films";
  for (const f of scope.films) {
    if (f === scope.film) continue;
    const n = clips.find((c) => c.src === f) ?? clips.find((c) => !c.whole && (plain(c.src!) === plain(f) || (!!c.original && plain(c.original) === plain(f))));
    const own = !!n && !!home && (home.in ? n.in === home.in : !n.in && n.page === home.page);
    if (n) add(n, own ? scope.name : other);
    else if (!seen.has(`piece:${f}`)) {
      seen.add(`piece:${f}`);
      const piece = { id: `piece:${f}`, type: "video", page: home?.page ?? "", x: 0, y: 0, w: 0, h: 0, src: f, name: plain(f) } as Node;
      out.push(piece);
      groups.set(piece.id, other);
    }
  }
  // 3. the rest of its own footage: the clips in its section (or, for a film loose on a page, the page's loose clips)
  if (home)
    for (const n of clips.filter((c) => !c.whole && (home.in ? c.in === home.in : !c.in && c.page === home.page)).sort(reading)) add(n, scope.name);
  // the film's own media first, then what came from elsewhere
  const mine = out.filter((n) => groups.get(n.id) !== other);
  return { clips: [...mine, ...out.filter((n) => groups.get(n.id) === other)], groups, page: home?.page };
}
