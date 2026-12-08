import { anchor } from "./geometry";
import type { Node, Wire } from "./types";

/** Connectors, drawn in board space as thin curves with a small arrow. */
export function Wires({
  wires,
  nodes,
  selected,
  draft,
  zoom,
  onSelect,
}: {
  zoom: number;
  wires: Wire[];
  nodes: Map<string, Node>;
  selected: Set<string>;
  draft: { from: string; x: number; y: number } | null;
  onSelect: (id: string, add: boolean) => void;
}) {
  const path = (a: Node, to: { x: number; y: number }, b?: Node) => {
    const target = b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : to;
    const p1 = anchor(a, target);
    const p2 = b ? anchor(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 }) : { ...to, side: "l" };
    const bend = Math.max(40, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.35);
    const out = (s: string, x: number, y: number, sign: number) =>
      s === "r" ? [x + bend * sign, y] : s === "l" ? [x - bend * sign, y] : s === "b" ? [x, y + bend * sign] : [x, y - bend * sign];
    const [c1x, c1y] = out(p1.side, p1.x, p1.y, 1);
    const [c2x, c2y] = out(p2.side, p2.x, p2.y, 1);
    return `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  };
  const from = draft ? nodes.get(draft.from) : undefined;
  return (
    <svg className="wires" width="1" height="1" overflow="visible">
      <defs>
        {/* Sized in board units against the zoom, so the arrow is the same size on screen at any zoom. */}
        <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth={9 / zoom} markerHeight={9 / zoom} orient="auto-start-reverse">
          <path d="M 0 1 L 9 5 L 0 9" fill="none" stroke="context-stroke" strokeWidth="1.6" />
        </marker>
      </defs>
      {wires.map((w) => {
        const a = nodes.get(w.from);
        const b = nodes.get(w.to);
        if (!a || !b) return null;
        const d = path(a, { x: 0, y: 0 }, b);
        const on = selected.has(`wire:${w.id}`);
        return (
          <g key={w.id}>
            <path
              d={d}
              className="wire-hit"
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelect(`wire:${w.id}`, e.shiftKey);
              }}
            />
            <path d={d} className={on ? "wire on" : "wire"} markerEnd="url(#arrow)" />
          </g>
        );
      })}
      {from && draft ? <path d={path(from, draft)} className="wire draft" markerEnd="url(#arrow)" /> : null}
    </svg>
  );
}
