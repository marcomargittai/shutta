import type { Node } from "./types";

/**
 * Where "More like this" starts for a picture, a clip, a shot or a made picture, so it always finds something
 * without typing:
 *   1. a Cosmos element id, which Cosmos matches on look: the card's own (it came from Cosmos), else the film it is a
 *      shot of, else a picture it was made from (its refs, the shot its movement came from), one step further at most;
 *   2. and always a few words as well (3 to 5): from its shot facts, its made prompt's key nouns, its caption or name,
 *      else its section's title. Used when there is no id, and when the look-alike search comes back empty.
 *   3. with no words at all, what the picture itself shows (`look`: Apple Vision on this Mac, /api/look). Never a
 *      stand-in like "film still": Cosmos answers that with whatever is popular, which has nothing to do with the shot.
 * Cosmos has no public search by an uploaded picture, so a picture with no Cosmos id is searched by its words and the
 * results are put in order by how alike they look to `pic` (round 7: Apple Vision feature prints on this Mac,
 * /api/likeness; the picture never leaves the Mac). Look-alikes start on All: filtered to films on the server, a
 * still's look-alikes often leave nothing.
 */
export type Seed = {
  id?: string;
  q: string;
  kind: "video" | "image" | "all";
  label: string;
  /** no words to go on: the picture itself, read on this Mac (/api/look) */
  look?: { src: string; t?: number };
  /** the picture the search is about (no Cosmos id): word results are reranked by look against it */
  pic?: { src: string; t?: number };
};

const cosmosId = (u?: string) => u?.match(/cosmos\.so\/e\/(\d+)/)?.[1];

/** Words that say nothing a search can use: grammar, instructions to a generator, camera jargon, quality talk. */
const STOP = new Set(
  (
    "a an the of and or but nor with without in on at to from by for into onto over under up down out off about as is are was were be been being its it it's this that these those there here than then so such very slightly some any each every all both " +
    "his her their our your my he she they we you i them him us me who whom which what when where while how why not no yes just only also still even more most less least much many few one two three four five " +
    "has have had do does did can could will would should may might must shall let lets " +
    "turn turns make makes made keep keeps kept change changes add adds remove use uses using show shows shown showing look looks looking like same exactly exact keeping replace into become becomes give gives get gets put set place " +
    "shot shots frame frames framing camera static eye level medium close closeup close-up wide angle cut cuts lens long mm angle pov view composition composed centered centred centre center " +
    "image picture photo photograph still video clip film scene style styled render rendered realistic photorealistic hyperrealistic cinematic high quality detailed detail details resolution sharp focus 4k 8k hd " +
    "background foreground left right top bottom side front back behind across around through between near far small large big tall short " +
    "introduce introduces establish establishes set sets reveal reveals open opens end ends close closes build builds start starts lead leads stylised stylized shallow layered depth " +
    "none n/a soft hard bright dark light lit lighting natural warm cool subtle gentle strong"
  ).split(/\s+/),
);

/** The telling words of a few texts, in the order they come, at most `max`. A small keyword picker; no Claude. */
export function keywords(texts: unknown[], max = 4): string[] {
  const out: string[] = [];
  for (const x of texts) {
    if (typeof x !== "string" || !x.trim() || /^(none|no|n\/a|-)$/i.test(x.trim())) continue;
    // a caption like "Shot 2 · 0:01.9" or "Cosmos · saved by …" carries no subject
    const text = x
      .split("\n")
      .filter((l) => !/^(shot \d+|cosmos\b|theirs:|the first \d+ s)/i.test(l.trim()))
      .join(" ")
      // only the first two sentences: a long prompt's subject comes first
      .split(/(?<=[.!?:;])\s+/)
      .slice(0, 2)
      .join(" ");
    for (const raw of text.toLowerCase().replace(/[^a-z0-9\s-]+/g, " ").split(/\s+/)) {
      const w = raw.replace(/^-+|-+$/g, "");
      if (w.length < 3 || /^\d/.test(w) || STOP.has(w) || out.includes(w)) continue;
      // "-ly" adverbs and "-ing" verbs say how, not what
      if (/ly$/.test(w) || (/ing$/.test(w) && w.length > 5)) continue;
      out.push(w);
      if (out.length >= max) return out;
    }
  }
  return out;
}

export function seedFor(n: Node, every: Node[]): Seed {
  const byId = new Map(every.map((x) => [x.id, x]));
  const filmOf = (x?: Node) => (x?.in ? every.find((f) => f.in === x.in && f.whole && cosmosId(f.url)) : undefined);
  const idOf = (x?: Node) => (x ? (cosmosId(x.url) ?? (x.shot ? cosmosId(filmOf(x)?.url) : undefined)) : undefined);
  const sources = [...(n.made?.refs ?? []), n.motion?.from].map((id) => (id ? byId.get(id) : undefined)).filter((x): x is Node => !!x);
  const id = idOf(n) ?? sources.map(idOf).find(Boolean);

  const f = n.shot ?? {};
  const prompt = n.versions?.[n.shown ?? 0]?.prompt ?? n.made?.prompt ?? n.prompt;
  const tries: unknown[][] = [
    n.shot ? [f.role, f.needs, f.text, f.light, f.camera] : [],
    [n.name?.replace(/-/g, " "), prompt, n.caption],
    // a made picture with nothing to say of its own: what its sources show
    sources.flatMap((s) => [s.shot?.role, s.shot?.needs, s.name?.replace(/-/g, " "), s.prompt, s.caption, s.shot?.light]),
    [n.in ? byId.get(n.in)?.title?.replace(/\|.*$/, "") : undefined],
  ];
  let words: string[] = [];
  for (const t of tries) {
    for (const w of keywords(t, 4 - words.length)) if (!words.includes(w)) words.push(w);
    if (words.length >= 3) break;
  }
  const name = n.name || n.title || "";
  const label = name && name.length <= 24 ? name : n.shot ? "this shot" : "this picture";
  const src = n.versions?.[n.shown ?? 0]?.src ?? n.src;
  const at = n.type === "video" ? { t: Number(n.still ?? n.shot?.start) || 0.1 } : {};
  const pictured = !!src && (n.type === "image" || n.type === "video") && !/\.(pdf|svg)$/i.test(src);
  const look = !words.length && src ? { src, ...at } : undefined;
  const pic = !id && pictured ? { src: src!, ...at } : undefined;
  return { id, q: words.slice(0, 5).join(" "), kind: !id && (n.type === "video" || n.shot) ? "video" : "all", label, ...(look ? { look } : {}), ...(pic ? { pic } : {}) };
}
