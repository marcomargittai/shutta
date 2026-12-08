import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { src } from "./Item";
import { modelOf } from "./make";
import type { Node } from "./types";

/**
 * Looking at takes up close. One take: full screen, arrows step through its card's takes. Two takes: side by side
 * with a divider you drag, videos in sync. P picks the one on screen for the film, L likes, Esc closes.
 */
export function Viewer({
  items,
  start,
  compare,
  picked,
  onPick,
  onLike,
  onClose,
}: {
  items: Node[];
  start: number;
  compare?: [Node, Node];
  picked: Set<string>;
  onPick: (n: Node) => void;
  onLike: (n: Node) => void;
  onClose: () => void;
}) {
  const [at, setAt] = useState(start);
  const [split, setSplit] = useState(0.5);
  const box = useRef<HTMLDivElement>(null);
  const n = compare ? compare[split < 0.5 ? 1 : 0] : items[at];
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === "Escape" || e.key === " ") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight") setAt((i) => Math.min(items.length - 1, i + 1));
      else if (e.key === "ArrowLeft") setAt((i) => Math.max(0, i - 1));
      else if (e.key.toLowerCase() === "p" && n) onPick(n);
      else if (e.key.toLowerCase() === "l" && n) onLike(n);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [items.length, n, onClose, onPick, onLike]);

  const drag = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const move = (ev: PointerEvent) => setSplit(Math.min(0.98, Math.max(0.02, (ev.clientX - r.left) / r.width)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    move(e.nativeEvent);
  };

  return (
    <div className="viewer" onPointerDown={(e) => e.stopPropagation()}>
      {compare ? (
        <div className="viewer-compare" ref={box} onPointerDown={drag}>
          <Media node={compare[1]} />
          <div className="viewer-top" style={{ clipPath: `inset(0 ${(1 - split) * 100}% 0 0)` }}>
            <Media node={compare[0]} />
          </div>
          <div className="viewer-divider" style={{ left: `${split * 100}%` }} />
        </div>
      ) : (
        <div className="viewer-one">{n ? <Media node={n} /> : null}</div>
      )}
      <div className="viewer-foot">
        <span>
          {compare ? "Drag to compare" : `${at + 1} of ${items.length}`}
          {n ? ` · ${modelOf(n.model)?.name ?? n.model ?? ""}` : ""}
        </span>
        <span className="viewer-prompt">{n?.prompt ?? n?.caption ?? ""}</span>
        {n ? (
          <>
            <button className={n.liked ? "on" : ""} onClick={() => onLike(n)} title="Like  L">
              {Icon.heart(!!n.liked)}
            </button>
            <button className={picked.has(n.id) ? "on pick" : ""} onClick={() => onPick(n)} title="Use in the film  P">
              {Icon.star(picked.has(n.id))}
            </button>
          </>
        ) : null}
        <button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

function Media({ node }: { node: Node }) {
  if (node.type === "video") return <video src={src(node.src ?? "")} autoPlay loop muted playsInline />;
  return <img src={src(node.src ?? "")} alt="" draggable={false} />;
}
