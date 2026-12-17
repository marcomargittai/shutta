import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { isMade, outPortAt, outputOf, PORT_HIT, type TabId } from "./ports";
import type { Node } from "./types";

/**
 * The parts every card gets on the board, after ElevenLabs Flows: a label row over it (what it is, and its model or
 * asset name) and its ports (inputs on the left, one output handle on the right). Drawn in board units inside the card, so they move and zoom with it.
 */

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

export type RunHow = "one" | "here" | "four";

/**
 * Round 7 (I7): under a card, nothing by default; on hover (and while selected) one line, its title: the asset's @name,
 * else its caption's first line ("Shot 2 · from the-call-v1"). No kind word, no icon: the tab pill already says what it is.
 */
export function NodeLabel({ node, renaming, onRename }: { node: Node; tab?: TabId; renaming?: boolean; onRename?: (name: string) => void }) {
  const title = node.name ? `@${node.name}` : (node.type === "image" || node.type === "video" || node.type === "doc") ? (node.caption ?? node.title ?? "").split("\n")[0].trim() : "";
  if (!title && !(renaming && onRename)) return null;
  return (
    <div className="fl-label">
      <span className="fl-label-kind">{renaming && onRename ? <NameField value={node.name ?? ""} onDone={onRename} /> : <span>{title}</span>}</span>
    </div>
  );
}

/** Naming a card makes it an asset (`name`, lowercase with dashes), used in prompts as @name. */
function NameField({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const done = () => onDone(v.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
  return (
    <input
      ref={ref}
      className="fl-name-in"
      value={v}
      placeholder="asset-name"
      onPointerDown={stop}
      onChange={(e) => setV(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") done();
        if (e.key === "Escape") onDone(value);
      }}
    />
  );
}

/**
 * The output handle (round 4): a small ring in the hairline colour, centred on the right edge, no icon. It fills on
 * hover and grows a little while a wire is drawn from it. What flows down a wire is set by the input it lands on.
 */
export function OutPort({ node, onConnect }: { node: Node; onConnect: (e: RPointerEvent, n: Node) => void }) {
  const kind = outputOf(node);
  if (!kind) return null;
  const at = outPortAt(node);
  return (
    <span
      className="fl-port out"
      data-tip="Drag to connect"
      // round 7 (I5): the middle of the card as drawn (a note or Prompt tab grown with its text included)
      style={{ left: at.x - node.x - PORT_HIT / 2, top: `calc(50% - ${PORT_HIT / 2}px)` }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.classList.add("pulling");
        const el = e.currentTarget;
        window.addEventListener("pointerup", () => el.classList.remove("pulling"), { once: true });
        onConnect(e, node);
      }}
      onDoubleClick={stop}
    >
      <i />
    </span>
  );
}

/** A Text node's one input (left edge, middle): anything wired in is context for its Run. */
export function ContextPort({ used }: { used: boolean }) {
  return (
    <span className={`fl-port in fl-ctx${used ? " used" : ""}`} data-port="context" data-tip="Context: wire pictures, clips or text in" onPointerDown={stop} onDoubleClick={stop}>
      <i />
    </span>
  );
}

/** An empty made node: where its picture, clip or sound will appear. */
export function EmptyMade(_: { node: Node }) {
  // round 7 (I3): the words on an empty made node are its tab's (src/NodeTabs.tsx ReadyView): Ready, or what it needs
  return <div className="fl-empty" />;
}

/** Which inputs of a made node have a wire in them (their port shows filled). */
export const usedRoles = (node: Node, wires: { from: string; to: string; label?: string }[]) => new Set(wires.filter((w) => w.to === node.id && w.label).map((w) => w.label!));

export { isMade };
