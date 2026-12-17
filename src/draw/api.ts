import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { DrawSurface, type DoneStroke } from "./Surface";
import { DrawPill } from "./Pill";
import { strokeD, tidy, type Stroke } from "./ink";

/**
 * The Draw tool for anyone else (round 5, P5: the picture editor draws on its picture to instruct). One call turns
 * the pen on over a target (an element, or a function giving its rectangle each frame), with the living pencil, red
 * strokes and the prompt pill; Use (↵) hands back the strokes in 0..1 of the target and the words, Esc or × cancels.
 *
 *   const stop = startDraw({ target: imgEl, onDone: ({ strokes, text }) => ..., placeholder: "What should change?" });
 *
 * It mounts itself (no host component needed) and cleans up after onDone, onCancel or stop().
 */
export type DrawResult = { strokes: Stroke[]; text: string };
export type DrawOptions = {
  target: Element | (() => DOMRect | null);
  onDone: (r: DrawResult) => void;
  onCancel?: () => void;
  placeholder?: string;
  /** the pill's button (default "Use") */
  label?: string;
};

function One({ o, close }: { o: DrawOptions; close: () => void }) {
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [text, setText] = useState("");
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const rect = () => (typeof o.target === "function" ? o.target() : o.target.getBoundingClientRect());
  const el = { getBoundingClientRect: () => rect() ?? new DOMRect() };
  const onStroke = (s: DoneStroke) => {
    const r = s.rect;
    const st: Stroke = [];
    for (let i = 0; i + 1 < s.pts.length; i += 2) st.push(Math.min(1, Math.max(0, (s.pts[i] - r.left) / r.width)), Math.min(1, Math.max(0, (s.pts[i + 1] - r.top) / r.height)));
    // Shift joins the drawing; otherwise, with no words yet, the new line replaces it
    setStrokes((x) => (s.shift || text.trim() ? [...x, tidy(st)] : [tidy(st)]));
    setAnchor({ x: s.pts[s.pts.length - 2], y: s.pts[s.pts.length - 1] });
  };
  const r = rect();
  return createElement(
    DrawSurface,
    { on: true, zones: () => [{ id: "target", el }], onStroke },
    createElement(
      "svg",
      { className: "dw-ink", "aria-hidden": true },
      r ? strokes.map((s, i) => createElement("g", { key: i }, createElement("path", { d: strokeD(s, r.left, r.top, r.width, r.height), className: "under" }), createElement("path", { d: strokeD(s, r.left, r.top, r.width, r.height) }))) : null,
    ),
    anchor
      ? createElement(DrawPill, {
          at: anchor,
          text,
          setText,
          strokes: strokes.length,
          onUndo: () => setStrokes((x) => x.slice(0, -1)),
          onRun: () => (o.onDone({ strokes, text: text.trim() }), close()),
          runLabel: o.label ?? "Use",
          onLater: () => (o.onCancel?.(), close()),
          placeholder: o.placeholder,
        })
      : null,
  );
}

export function startDraw(o: DrawOptions): () => void {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    window.removeEventListener("keydown", esc, true);
    setTimeout(() => (root.unmount(), host.remove()));
  };
  const esc = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    o.onCancel?.();
    close();
  };
  window.addEventListener("keydown", esc, true);
  // re-render every frame so the strokes follow the target if it moves
  let raf = 0;
  const tick = () => {
    if (done) return;
    root.render(createElement(One, { o, close }));
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => (cancelAnimationFrame(raf), close());
}

/**
 * Describe without the pen (round 6, D10): opens the prompt pill for a clip in the Studio (the wand button) or a node
 * on the board, with no strokes. Run asks Claude about it as if it had been circled. The Studio's StudioDraw and the
 * board's BoardDraw listen (they are always mounted), so any caller can use it:
 *
 *   openDescribe({ target: { clip: clip.id }, t: eng.head, anchor: { x, y } });   // Studio
 *   openDescribe({ target: { node: node.id }, anchor: { x, y } });                // board
 *
 * anchor is where the pill goes, in client pixels (usually the button's corner). t is the cut's time for a clip.
 */
export type DescribeTarget = { clip: string } | { node: string };
export type DescribeOpts = { target: DescribeTarget; t?: number; anchor?: { x: number; y: number } };
export const DESCRIBE_EVENT = "shutta:describe";
export function openDescribe(o: DescribeOpts) {
  window.dispatchEvent(new CustomEvent<DescribeOpts>(DESCRIBE_EVENT, { detail: o }));
}
