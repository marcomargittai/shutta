/**
 * A film's section on the board and its cut in the Studio are one film: the section's shot cards stand for the
 * main-line clips cut from those parts of their films. Board to cut: cards in a new order reorder the cut; a card
 * dropped in from another film goes into the cut; a card taken out (asked first) takes its clips out. Cut to board:
 * the cards line up in the cut's order, a clip from a shot with a card elsewhere on the board brings a copy of it, and
 * cards whose clips are no longer in the cut wait at the end, dimmed ("not in the cut").
 */
import type { Node } from "./types";

type Clip = { id: string; track: string; kind: string; film: string; in: number; dur: number; start: number };
type Cut = { film: string; main?: string; clips: Clip[]; history?: { by?: string; label?: string }[] };

/** The film a shot card is cut from: its picture sits in a folder named after the film. */
export const filmOfCard = (n: Node) =>
  n.type === "image" && n.shot && n.src ? (typeof n.shot.film === "string" ? n.shot.film : n.shot.still ? n.src : n.src.replace(/\/[^/]+$/, ".mp4")) : undefined;
const range = (n: Node) => {
  const a = Number(n.shot?.start);
  return { a, b: a + Math.max(0.05, Number(n.shot?.seconds ?? 0)) };
};
/** Does this clip come from the part of the film this card shows? */
export const clipOfCard = (c: Clip, n: Node, film = filmOfCard(n)) => overlapOf(c, n, film) > 0;
/** How much of the shorter of the two the clip and the card share (0 when they are not the same moment). */
const overlapOf = (c: Clip, n: Node, film = filmOfCard(n)) => {
  // a still frame (a match cut of pictures): the card is that picture
  if (c.kind === "still" || n.shot?.still) return c.kind === "still" && (c as Clip & { src?: string }).src === n.src ? 1 : 0;
  if (!film || c.film !== film) return 0;
  const { a, b } = range(n);
  const o = Math.min(b, c.in + c.dur) - Math.max(a, c.in);
  const f = o / Math.max(0.04, Math.min(b - a, c.dur));
  return f >= 0.25 || o >= 0.25 ? Math.max(f, 0.01) : 0;
};
/** The card this clip shows best. */
const bestCard = (c: Clip, list: Node[]) => {
  let best: Node | undefined,
    bo = 0;
  for (const n of list) {
    const o = overlapOf(c, n);
    if (o > bo) (bo = o), (best = n);
  }
  return best;
};

const api = (board: string, path: string) => `/api/studio/${path}${path.includes("?") ? "&" : "?"}board=${encodeURIComponent(board)}`;
export async function readCut(board: string, id: string, film: string): Promise<Cut | null> {
  const r = await fetch(api(board, `edit?id=${encodeURIComponent(id)}&film=${encodeURIComponent(film)}`), { cache: "no-store" }).catch(() => null);
  if (!r?.ok) return null;
  return ((await r.json()) as { edit: Cut }).edit;
}
async function ops(board: string, id: string, film: string, list: object[], label: string) {
  if (!list.length) return;
  await fetch(api(board, "ops"), {
    method: "POST",
    headers: { "content-type": "application/json", "x-film-board": "1" },
    body: JSON.stringify({ id, film, ops: list, label, by: "board" }),
  });
}
const mainClips = (e: Cut) => e.clips.filter((c) => c.track === (e.main ?? "pic")).sort((a, b) => a.start - b.start);

/**
 * The board changed a film's section: make its cut follow. `cards` are the section's shot cards in board order,
 * `out` the cards just taken out of it. Shots added from other films go in where they sit; the order follows.
 */
export async function cutFollowsBoard(board: string, whole: Node, cards: Node[], out: Node[] = []) {
  const id = whole.id,
    film = whole.src!;
  let e = await readCut(board, id, film);
  if (!e) return;
  let ms = mainClips(e);
  if (ms.length < 2 && !cards.length) return;
  const gone = ms.filter((c) => out.some((n) => clipOfCard(c, n)) && !cards.some((n) => clipOfCard(c, n))).map((c) => c.id);
  // a card with no clip yet (a shot from another film dropped in): it goes into the cut, at the end for now
  const adds = cards.filter((n) => !ms.some((c) => clipOfCard(c, n)) && filmOfCard(n) && Number(n.shot?.seconds) > 0);
  await ops(board, id, film, gone.length ? [{ op: "remove", ids: gone }] : [], out.length === 1 ? `Took ${out[0].caption?.split(" ·")[0] ?? "a shot"} out on the board` : `Took ${out.length} shots out on the board`);
  if (adds.length) {
    await ops(
      board,
      id,
      film,
      adds.map((n) =>
        n.shot?.still
          ? { op: "add", kind: "still", film: n.src, dur: Number(n.shot.seconds), name: n.caption?.split(" ·")[0] || "Still", how: "append" }
          : { op: "add", film: filmOfCard(n), in: Number(n.shot!.start), dur: Number(n.shot!.seconds), name: n.caption?.split(" ·")[0] || "Shot", how: "append" },
      ),
      adds.length === 1 ? "Added a shot on the board" : `Added ${adds.length} shots on the board`,
    );
  }
  if (gone.length || adds.length) e = (await readCut(board, id, film)) ?? e;
  ms = mainClips(e);
  // the order: each card's clips, cards in board order; clips without a card keep their place after
  // a looping film (a card used more than once in the cut) keeps its order: the board cannot say which loop moved
  if (cards.some((n) => ms.filter((c) => bestCard(c, cards) === n).length > 1)) return;
  const want: string[] = [];
  for (const n of cards) for (const c of ms) if (bestCard(c, cards) === n && !want.includes(c.id)) want.push(c.id);
  const now = ms.map((c) => c.id).filter((x) => want.includes(x));
  if (want.length > 1 && want.join() !== now.join()) await ops(board, id, film, [{ op: "order", ids: want }], "Reordered on the board");
}

/**
 * The cut changed (in the Studio, or by Claude): the section's cards follow. Returns the board's nodes changed, or
 * null when nothing needs to; `dim` is the set of cards no longer in the cut.
 */
export function boardFollowsCut(all: Node[], sec: Node, cards: Node[], e: Cut, uid: (k: string) => string, thumbOf?: (c: Clip) => string | undefined): { nodes: Node[]; order: string[]; dim: Set<string>; changed: boolean } | null {
  const ms = mainClips(e);
  if (!ms.length) return null;
  const order: string[] = [];
  const add: Node[] = [];
  for (const c of ms) {
    let card = bestCard(c, cards) ?? bestCard(c, add);
    if (!card) {
      // a shot from another film: a copy of its card from wherever it is on the board
      // only a shot of another film (never this film's own card, wherever it sits right now)
      const own = new Set(cards.map((n) => n.id.replace(/-shot-\d+$/, "")));
      const src = bestCard(c, all.filter((n) => n.type === "image" && !!n.shot && !!n.in && n.in !== sec.id && !own.has(n.id.replace(/-shot-\d+$/, "")) && !/^image-/.test(n.id)));
      if (src) {
        card = { ...src, id: uid("image"), in: sec.id, x: sec.x + sec.w - 10, y: sec.y + sec.h - 10, liked: undefined, comments: undefined } as Node;
        add.push(card);
      } else {
        // a clip with no card anywhere (a film never broken down on the board): a new card from its own frame
        const pic = thumbOf?.(c);
        const like = cards[0];
        if (pic) {
          card = { id: uid("image"), type: "image", page: sec.page, in: sec.id, x: sec.x + sec.w - 10, y: sec.y + sec.h - 10, w: like?.w ?? 240, h: like?.h ?? 427, src: pic, shot: { film: c.film, start: c.in, seconds: c.dur } } as Node;
          add.push(card);
        }
      }
    }
    if (card && !order.includes(card.id)) order.push(card.id);
  }
  const dim = new Set(cards.filter((n) => !order.includes(n.id)).map((n) => n.id));
  const nowOrder = cards.map((n) => n.id).filter((x) => order.includes(x));
  const full = [...order, ...cards.filter((n) => dim.has(n.id)).map((n) => n.id)];
  const same = !add.length && cards.map((n) => n.id).join() === full.join() && nowOrder.length === order.length;
  return { nodes: add.length ? [...all, ...add] : all, order: full, dim, changed: !same };
}
