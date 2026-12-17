import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { anchor, wireWeight } from "./geometry";
import { flowOf, inPortAt, isMade, KIND_OF, outEdgeAt, outPortAt, outputOf, realHStore, tabAt, tabbed, tabOfWire, takesContext, type TabId } from "./ports";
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
  onLift,
}: {
  zoom: number;
  wires: Wire[];
  /** Retired (round 4): the chains through film sections' shots are no longer drawn. */
  chains?: string[];
  nodes: Map<string, Node>;
  selected: Set<string>;
  /** A wire being drawn: `tab` the tab it would land on, `lift` the wire it was lifted from (hidden meanwhile). */
  draft: { from: string; x: number; y: number; to?: string; role?: string; tab?: string; no?: string; lift?: string } | null;
  onSelect: (id: string, add: boolean) => void;
  onDelete?: (id: string) => void;
  /** Round 6 (N5): a wire grabbed near its landed end and pulled: it lifts and follows the pointer. */
  onLift?: (id: string, x: number, y: number) => void;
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

  // round 7 (I5): a card grown with its text moves its port to the middle of its real height
  useSyncExternalStore(realHStore.subscribe, realHStore.version);
  // round 7 (I6): when a card's tabs show or hide, its wire ends glide between the tab and the card's edge (180 ms)
  const [glide, setGlide] = useState(false);
  const shownKey = `${hover ?? ""}|${[...selected].join(",")}|${draft ? 1 : 0}`;
  const lastKey = useRef(shownKey);
  useEffect(() => {
    if (lastKey.current === shownKey) return;
    lastKey.current = shownKey;
    if (draft) return;
    setGlide(true);
    const t = window.setTimeout(() => setGlide(false), 220);
    return () => window.clearTimeout(t);
  }, [shownKey, draft]);
  const u = 1 / zoom; // one screen pixel in board units
  // ends thin out with the wire as you zoom out (the stroke follows --ww in the CSS)
  const ew = wireWeight(zoom) * u;
  type End = { x: number; y: number; side: string };
  /**
   * Like ElevenLabs Flows: a wire into a made node runs from the output port of what feeds it (right edge, near the
   * top) to the input port of its role on the made node's left edge. Other wires keep to the nearest edges.
   */
  // round 6 (N4): a node's tabs show while it is hovered or selected, or a wire is being drawn, and it is big enough
  const tabsShown = (b: Node) => tabbed(b) && b.w * zoom >= 120 && b.h * zoom >= 48 && (hover === b.id || selected.has(b.id) || !!draft);
  /**
   * Where a wire lands on `b` (round 9): the middle of its left edge; while its tabs show, on the input dot of the frame
   * around it (6 px out). Which tab it fills shows in its colour and tag, and on the tab row.
   */
  const landOn = (b: Node, tab: TabId): End => {
    const t = tabAt(b, tab);
    return { x: tabsShown(b) ? t.x - 6 * u : t.x, y: t.y, side: "l" };
  };
  /**
   * Like ElevenLabs Flows: a wire into a node's tabs runs from the output port of what feeds it (right edge, middle) to
   * the tab it belongs to (src/ports.ts tabOfWire), or a Text node's context port. Other wires keep to the nearest edges.
   */
  /** Round 7 (I6): a wire leaves its card: on the port ring while it shows (hovered, selected, drawing), else the card's edge. */
  const from1 = (a: Node) => (hover === a.id || selected.has(a.id) || draft?.from === a.id ? outPortAt(a) : outEdgeAt(a));
  const portEnds = (a: Node, to: { x: number; y: number }, b?: Node, w?: Wire, tab?: string): [End, End] | null => {
    if (b && !isMade(b) && !((w?.label || tab) && (tabbed(b) || takesContext(b)))) return null;
    const p1: End = { ...from1(a), side: "r" };
    if (!b) return [p1, { ...to, side: "" }];
    if (takesContext(b)) return [p1, { ...inPortAt(b, 0), side: "l" }];
    if (!tabbed(b)) return null;
    const t = (tab as TabId | undefined) ?? (w ? tabOfWire(b, w, a) : undefined);
    return t ? [p1, landOn(b, t)] : null;
  };
  const ends = (a: Node, to: { x: number; y: number }, b?: Node, w?: Wire, tab?: string): [End, End] => {
    const ported = portEnds(a, to, b, w, tab);
    if (ported) return ported;
    const target = b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : to;
    // round 5: every wire leaves from the card's one output handle (never a second circle beside it)
    if (outputOf(a)) {
      const p2: End = b ? anchor(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 }) : { ...to, side: "" };
      return [{ ...from1(a), side: "r" }, p2.side === "l" ? { ...p2, x: p2.x - 6 * u } : p2];
    }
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
    <svg ref={ref} className={`wires${glide ? " glide" : ""}`} width="1" height="1" overflow="visible">
      {wires.map((w) => {
        const a = nodes.get(w.from);
        const b = nodes.get(w.to);
        if (!a || !b || w.id === draft?.lift) return null;
        const [p1, p2] = ends(a, { x: 0, y: 0 }, b, w);
        const { d, mid } = curve(p1, p2);
        const on = selected.has(`wire:${w.id}`);
        const near = (!!hover && (w.from === hover || w.to === hover)) || selected.has(w.from) || selected.has(w.to);
        return (
          // its colour is what flows down it, set by the input it landed on (round 4), not by the source
          <g key={w.id} className={`wire-g k-${KIND_OF[flowOf(w, a)]}${isMade(b) || (w.label && (tabbed(b) || takesContext(b))) ? " ported" : ""}${on ? " on" : near ? " lit" : ""}`}>
            <path
              d={d}
              className="wire-hit"
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelect(`wire:${w.id}`, e.shiftKey);
                // grabbed nearer its landed end and pulled: it lifts (reconnect, or let go on the board to remove it)
                if (!onLift || e.button !== 0) return;
                const x0 = e.clientX;
                const y0 = e.clientY;
                const svg = ref.current!.getBoundingClientRect();
                const off = () => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", off);
                };
                const move = (ev: PointerEvent) => {
                  if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
                  off();
                  // where the press was, in board units: the svg's own origin is the board's
                  const bx = (x0 - svg.left) / zoom;
                  const by = (y0 - svg.top) / zoom;
                  if (Math.hypot(bx - p2.x, by - p2.y) < Math.hypot(bx - p1.x, by - p1.y)) onLift(w.id, ev.clientX, ev.clientY);
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", off);
              }}
            />
            <path d={d} className="wire" style={{ d: `path("${d}")` } as React.CSSProperties} />
            <circle className="wire-from" cx={p1.x} cy={p1.y} r={2.6 * ew} strokeWidth={1.2 * ew} style={{ cx: p1.x, cy: p1.y } as React.CSSProperties} />
            <circle className="wire-to" cx={p2.x} cy={p2.y} r={2.8 * ew} style={{ cx: p2.x, cy: p2.y } as React.CSSProperties} />
            {w.label && !isMade(b) && !tabbed(b) && !takesContext(b) && zoom > 0.25 ? (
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
            const [p1, p2] = ends(from, draft, to, undefined, to ? (draft.tab ?? (draft.role === "context" ? "context" : undefined)) : undefined);
            return (
              <g className={`wire-g draft${draft.no ? " no" : ""} k-${draft.role && draft.role !== "context" ? draft.role : "text"}`}>
                <path d={curve(p1, p2).d} className="wire" />
                <circle className="wire-from" cx={p1.x} cy={p1.y} r={2.6 * ew} strokeWidth={1.2 * ew} />
                <circle className="wire-to" cx={p2.x} cy={p2.y} r={(to ? 3.4 : 2.8) * ew} />
                {/* why it cannot go there: "No sound in this", "Drop it on one of its tabs" */}
                {draft.no ? (
                  <foreignObject x={draft.x + 14 * u} y={draft.y + 12 * u} width={360 * u} height={40 * u} style={{ pointerEvents: "none" }}>
                    <div className="wire-no-tip" style={{ transform: `scale(${u})` }}>
                      {draft.no}
                    </div>
                  </foreignObject>
                ) : null}
              </g>
            );
          })()
        : null}
    </svg>
  );
}
