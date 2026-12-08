import { STRUCTURES, type BoardFile, type Node, type Page, type Structure } from "./types";

/**
 * A new project is its own board (like a Figma file) with three pages, in the order the work happens:
 *   Story   its beats (a story, an ad, a ritual or a montage), and the scenes that play each one
 *   Assets  characters, outfits and products, props, locations, motion; everything with an @name
 *   Blocks  one section per prompt: the prompt, then its takes; like the takes you keep
 * Brand assets live on the brand board and are used here by their @name.
 */

const short = () => crypto.randomUUID().slice(0, 6);

const ASSET_KINDS: [string, string][] = [
  ["Characters", "Characters\nOne sheet each: grey background, body views with the head cropped out, one big face close-up."],
  ["Outfits and products", "Outfits and products\nFront and back. Real products are photographed, not generated."],
  ["Props", "Props\nAnything with text or a logo on it gets its own image, so the words stay right."],
  ["Locations", "Locations\nA three-quarter angle so the depth reads. Lock the light and colour here."],
  ["Motion and sketches", "Motion and sketches\nClips you film yourself for a movement, and quick drawings of who stands where."],
];

const W = 900;
const H = 1000;
const GAP = 80;

type Kid = { id: string; title: string; hint: string; beat?: Node["beat"]; w?: number };

function row(page: string, kids: Kid[]): Node[] {
  const out: Node[] = [];
  let x = 0;
  for (const k of kids) {
    const w = k.w ?? W;
    out.push({ id: k.id, type: "section", page, x, y: 0, w, h: H, title: k.title, ...(k.beat ? { beat: k.beat } : {}) });
    out.push({ id: `${k.id}-hint`, type: "note", page, in: k.id, x: x + 40, y: 60, w: 360, h: 140, text: k.hint });
    x += w + GAP;
  }
  return out;
}

export function projectTemplate(name: string, structure: Structure = "story"): BoardFile {
  const set = STRUCTURES[structure];
  const beats = [...set.beats];
  const pages: Page[] = [
    { id: "story", name: "Story" },
    { id: "assets", name: "Assets" },
    { id: "blocks", name: "Blocks" },
  ];
  const nodes = [
    ...row(
      "story",
      beats.map((beat, i) => {
        const title = beat[0].toUpperCase() + beat.slice(1);
        return { id: beat.replace(/\W+/g, "-"), title, hint: `${title}\n${set.hints[i] ?? ""}`, beat };
      }),
    ),
    ...row(
      "assets",
      ASSET_KINDS.map(([title, hint]) => ({ id: title.split(" ")[0].toLowerCase(), title, hint })),
    ),
    ...row("blocks", [
      {
        id: `block-${short()}`,
        title: "Block 1",
        beat: beats[0],
        w: 1800,
        hint: "Prompt\nOne block is one prompt, and it can hold a few shots. Name the assets it uses with @, like @hero.\nDrop the takes next to it. Like the ones you keep, skip the ones that failed and say why in a comment.",
      },
    ]),
  ];
  return { name, beats, pages, nodes, wires: [] };
}
