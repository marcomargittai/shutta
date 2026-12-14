import { useEffect, useRef, useState } from "react";
import { anchor, wireWeight } from "./geometry";
import type { Node, Wire } from "./types";

/**
 * Connectors, drawn in board space as calm hairline curves: a small open dot where a wire leaves, a filled one where it
 * arrives (what it feeds). Hovering or selecting a card lights its wires; a selected wire gets a small × in its middle
 * (or ⌫). While you draw one it snaps to the card under the pointer.
 */
export function Wires({
  wires,
  chains = [],
  nodes,
  selected,
  draft,
  zoom,
  onSelect,
  onDelete,
}: {
  zoom: number;
  wires: Wire[];
  /** The chains through film sections' shots (filmChains): quiet hairlines, no ends, not clickable. */
  chains?: string[];
  nodes: Map<string, Node>;
  selected: Set<string>;
  draft: { from: string; x: number; y: number; to?: string } | null;
  onSelect: (id: string, add: boolean) => void;
  onDelete?: (id: string) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  // the card under the pointer: its wires light up
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => {
    const world = ref.current?.parentElement;
    if (!world) return;
    const over = (e: PointerEvent) => setHover((e.target as Element).closest?.(".node:not(.section)")?.getAttribute("data-id") ?? null);
    const out = () => setHover(null);
    world.addEventListener("pointerover", over);
    world.addEventListener("pointerleave", out);
    return () => {
      world.removeEventListener("pointerover", over);
      world.removeEventListener("pointerleave", out);
    };
  }, []);
  // the card a wire being drawn would land on
  useEffect(() => {
    const id = draft?.to;
    if (!id) return;
    const el = ref.current?.parentElement?.querySelector(`[data-id="${CSS.escape(id)}"]`);
    el?.classList.add("wire-target");
    return () => el?.classList.remove("wire-target");
  }, [draft?.to]);

  const u = 1 / zoom; // one screen pixel in board units
  // ends thin out with the wire as you zoom out (the stroke follows --ww in the CSS)
  const ew = wireWeight(zoom) * u;
  type End = { x: number; y: number; side: string };
  const ends = (a: Node, to: { x: number; y: number }, b?: Node): [End, End] => {
    const target = b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : to;
    const p1 = anchor(a, target);
    const p2: End = b ? anchor(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 }) : { ...to, side: "" };
    // a little air between the card's edge and the wire's end
    const off = (p: End, g: number): End =>
      p.side === "r" ? { ...p, x: p.x + g } : p.side === "l" ? { ...p, x: p.x - g } : p.side === "b" ? { ...p, y: p.y + g } : p.side === "t" ? { ...p, y: p.y - g } : p;
    return [off(p1, 6 * u), off(p2, 6 * u)];
  };
  const curve = (p1: End, p2: End) => {
    const bend = Math.max(30 * u, Math.min(260, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.4));
    const out = (s: string, x: number, y: number) => (s === "r" ? [x + bend, y] : s === "l" ? [x - bend, y] : s === "b" ? [x, y + bend] : s === "t" ? [x, y - bend] : [x, y]);
    const [c1x, c1y] = out(p1.side, p1.x, p1.y);
    const [c2x, c2y] = out(p2.side, p2.x, p2.y);
    return { d: `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`, mid: { x: (p1.x + 3 * c1x + 3 * c2x + p2.x) / 8, y: (p1.y + 3 * c1y + 3 * c2y + p2.y) / 8 } };
  };
  const from = draft ? nodes.get(draft.from) : undefined;
  return (
    <svg ref={ref} className="wires" width="1" height="1" overflow="visible">
      {chains.length ? <path className="film-chain" d={chains.join(" ")} /> : null}
      {wires.map((w) => {
        const a = nodes.get(w.from);
        const b = nodes.get(w.to);
        if (!a || !b) return null;
        const [p1, p2] = ends(a, { x: 0, y: 0 }, b);
        const { d, mid } = curve(p1, p2);
        const on = selected.has(`wire:${w.id}`);
        const near = (!!hover && (w.from === hover || w.to === hover)) || selected.has(w.from) || selected.has(w.to);
        return (
          <g key={w.id} className={`wire-g${on ? " on" : near ? " lit" : ""}`}>
            <path
              d={d}
              className="wire-hit"
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelect(`wire:${w.id}`, e.shiftKey);
              }}
            />
            <path d={d} className="wire" />
            <circle className="wire-from" cx={p1.x} cy={p1.y} r={2.6 * ew} strokeWidth={1.2 * ew} />
            <circle className="wire-to" cx={p2.x} cy={p2.y} r={2.8 * ew} />
            {w.label && zoom > 0.25 ? (
              <text className="wire-label" x={mid.x} y={mid.y - 6 * u} fontSize={10 * u} strokeWidth={3 * u}>
                {w.label}
              </text>
            ) : null}
            {on && onDelete ? (
              <g
                className="wire-x"
                transform={`translate(${mid.x} ${mid.y}) scale(${u})`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onDelete(w.id);
                }}
              >
                <title>Remove the connection  ⌫</title>
                <circle r={9} />
                <path d="M -3 -3 L 3 3 M 3 -3 L -3 3" />
              </g>
            ) : null}
          </g>
        );
      })}
      {from && draft
        ? (() => {
            const to = draft.to ? nodes.get(draft.to) : undefined;
            const [p1, p2] = ends(from, draft, to);
            return (
              <g className="wire-g draft">
                <path d={curve(p1, p2).d} className="wire" />
                <circle className="wire-from" cx={p1.x} cy={p1.y} r={2.6 * ew} strokeWidth={1.2 * ew} />
                <circle className="wire-to" cx={p2.x} cy={p2.y} r={(to ? 3.4 : 2.8) * ew} />
              </g>
            );
          })()
        : null}
    </svg>
  );
}
