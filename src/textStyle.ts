import type { CSSProperties } from "react";
import type { Node } from "./types";

/** The typefaces a text card can use. Only what the app ships or the Mac always has, so every board looks the same. */
export const FONTS: Record<string, { name: string; css: string }> = {
  sans: { name: "Sans", css: "var(--font-sans)" },
  serif: { name: "Serif", css: '"New York", ui-serif, Georgia, serif' },
  mono: { name: "Mono", css: "var(--font-mono)" },
  display: { name: "Display", css: "var(--font-head)" },
};
export const WEIGHTS: [number, string][] = [
  [400, "Regular"],
  [500, "Medium"],
  [600, "Semibold"],
  [700, "Bold"],
];
export const TEXT_DEFAULTS = { size: 32, weight: 500, lead: 1.2, track: 0, align: "left" as const };

/** A text card's own type settings as inline style (only what it sets, so the theme's defaults still apply). */
export function textStyle(n: Node): CSSProperties {
  if (n.type !== "text") return {};
  const s: CSSProperties = {};
  if (n.font && FONTS[n.font]) s.fontFamily = FONTS[n.font].css;
  if (n.weight) s.fontWeight = n.weight;
  if (n.lead) s.lineHeight = n.lead;
  if (n.track) s.letterSpacing = `${n.track / 100}em`;
  if (n.align && n.align !== "left") s.textAlign = n.align;
  if (n.ink) s.color = n.ink;
  return s;
}
