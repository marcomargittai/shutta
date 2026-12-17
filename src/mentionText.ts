import type { Node } from "./types";

/**
 * Mentions in a prompt (round 7): a card named while writing is stored in the text as `@[Image 1](node id)`. It is plain
 * text, so it round-trips through every saved field; the field draws it as a small chip, and what reads the words
 * (a run, Claude) turns it back into a label, a reference or an id.
 */
export const MENTION_RE = /@\[([^\]\n]*)\]\(([^)\s]+)\)/g;

export type Part = { text: string } | { label: string; id: string };

export function parseMentions(text: string): Part[] {
  const out: Part[] = [];
  let at = 0;
  for (const m of text.matchAll(MENTION_RE)) {
    if (m.index! > at) out.push({ text: text.slice(at, m.index) });
    out.push({ label: m[1], id: m[2] });
    at = m.index! + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The ids a text mentions, in order, each once. */
export const mentionIds = (text: string): string[] => [...new Set([...(text ?? "").matchAll(MENTION_RE)].map((m) => m[2]))];

/** The words without the tokens: "Make it like Image 1". A mentioned text card brings its words when `byId` is given. */
export function plainMentions(text: string, byId?: Map<string, Node>): string {
  return (text ?? "").replace(MENTION_RE, (_, label: string, id: string) => {
    const n = byId?.get(id);
    if (n && (n.type === "note" || n.type === "text") && n.text?.trim()) return `"${n.text.trim().replace(/\s+/g, " ").slice(0, 400)}"`;
    return label;
  });
}

/** For Claude: the label and the id, so "this" is exactly one card. */
export const withMentionIds = (text: string): string => (text ?? "").replace(MENTION_RE, (_, label: string, id: string) => `${label} [card id: ${id}]`);

/** The chip's word for a card: its @name, else kind and number among the cards of that kind on its page. */
export function mentionLabel(n: Node, every: Node[]): string {
  if (n.name) return `@${n.name}`;
  const kind = (x: Node) => (x.type === "image" ? "Image" : x.type === "video" ? "Clip" : x.type === "audio" ? "Sound" : x.type === "note" || x.type === "text" ? "Text" : x.type === "link" ? "Link" : x.type === "section" ? "Section" : x.type === "swatch" ? "Colour" : x.type === "doc" ? "Doc" : "Card");
  const k = kind(n);
  const same = every.filter((x) => x.page === n.page && !x.name && kind(x) === k);
  return `${k} ${Math.max(1, same.findIndex((x) => x.id === n.id) + 1)}`;
}
