import { barAway, chatBar, morph } from "./morphBar";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * The prompt pill of a drawing (round 6, D7), in Shutta's composer look: what to do with what you drew, then one
 * button, Run (Claude reads the drawing and decides: a picture edit, a cut, a sound, words). A small ▾ next to it
 * offers "Make a picture here" (or a sound on a sound lane); the model chip lives only there. Leaving it (Esc, ×, or
 * drawing elsewhere later) keeps it as a pending annotation. The pill sits beside the last stroke, stays inside the
 * window and can be dragged by its empty area. The + attaches a picture or clip as a reference.
 */

export type PillModel = { id: string; name: string };
/** A picture or clip that can be attached: from the board or the Studio's Media. */
export type PoolItem = { id: string; src: string; name: string; thumb: string; kind: "image" | "video" };
export type Attached = { key: string; name: string; thumb?: string };

const Ic = {
  plus: <path d="M12 5v14M5 12h14" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  undo: (
    <>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h11a5 5 0 0 1 0 10h-3" />
    </>
  ),
  chev: <path d="M7 10l5 5 5-5" />,
  trash: (
    <>
      <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />
      <path d="M10.5 11v5M13.5 11v5" />
    </>
  ),
  image: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <circle cx="9.5" cy="9.5" r="1.6" />
      <path d="M20 15.5l-4.5-4.5L6 20" />
    </>
  ),
  sound: <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" />,
  upload: (
    <>
      <path d="M12 16V5M7.5 9.5L12 5l4.5 4.5" />
      <path d="M5 15v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
};
export const PillIcon = ({ k }: { k: keyof typeof Ic }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {Ic[k]}
  </svg>
);

export function DrawPill(p: {
  at: { x: number; y: number };
  text: string;
  setText: (t: string) => void;
  /** what it is about, one short line */
  what?: string;
  strokes: number;
  onUndo?: () => void;
  onDelete?: () => void;
  /** the primary button (Claude decides what to do) */
  onRun?: () => void;
  /** Make: a picture (the model chip shows in the ▾ menu) or, on a sound lane, a sound */
  onMake?: () => void;
  makeKind?: "picture" | "sound";
  onLater: () => void;
  models?: PillModel[];
  model?: string;
  setModel?: (id: string) => void;
  cost?: number;
  attached?: Attached[];
  onDetach?: (key: string) => void;
  onAttach?: (f: File[]) => void;
  pool?: PoolItem[];
  onPick?: (it: PoolItem) => void;
  busy?: string;
  placeholder?: string;
  /** the Run button's word (the picture editor says "Use") */
  runLabel?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState(p.at);
  const dragged = useRef(false);
  const [menu, setMenu] = useState<"plus" | "more" | "pool" | null>(null);
  // beside the last stroke, kept inside the window (until the pill has been dragged)
  const first = useRef(true);
  const morphed = useRef(false);
  useLayoutEffect(() => {
    if (dragged.current) return;
    const el = box.current;
    const w = el?.offsetWidth ?? 420,
      h = el?.offsetHeight ?? 110;
    let x = p.at.x + 18,
      y = p.at.y + 18;
    if (x + w > window.innerWidth - 12) x = Math.max(12, p.at.x - w - 18);
    if (y + h > window.innerHeight - 12) y = Math.max(12, p.at.y - h - 18);
    setPos({ x, y });
    // round 9: the first time, the chat bar turns into this pill (one bar, never two; src/draw/morphBar.ts)
    if (first.current && el) {
      first.current = false;
      const bar = chatBar();
      if (bar) {
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
        el.classList.add("from-bar");
        morphed.current = true;
        const from = bar.getBoundingClientRect();
        barAway(true);
        void morph({ box: from, el: bar, radius: 16 }, { box: new DOMRect(x, y, w, h), el, radius: 16 });
      }
    }
  }, [p.at.x, p.at.y]);
  // and back into the chat bar when it closes
  useLayoutEffect(
    () => () => {
      if (!morphed.current) return;
      const el = box.current;
      const r = el?.getBoundingClientRect();
      barAway(false);
      const bar = chatBar();
      if (!el || !r || r.width < 2 || !bar) return;
      void morph({ box: r, el, radius: 16 }, { box: bar.getBoundingClientRect(), el: bar, radius: 16 }, 380);
    },
    [],
  );
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
  // a menu closes on a press anywhere else
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".dw-menu, [data-dw-menu]")) setMenu(null);
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [menu]);
  const drag = (e: React.PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest("button, textarea, input, select, label, .dw-menu, .dw-att")) return;
    const el = box.current;
    if (!el) return;
    e.preventDefault();
    const dx = e.clientX - pos.x,
      dy = e.clientY - pos.y;
    const move = (m: PointerEvent) => {
      dragged.current = true;
      setPos({ x: Math.max(8, Math.min(window.innerWidth - el.offsetWidth - 8, m.clientX - dx)), y: Math.max(8, Math.min(window.innerHeight - el.offsetHeight - 8, m.clientY - dy)) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
  };
  const can = !p.busy && (!!p.text.trim() || p.strokes > 0);
  const canMake = !!p.onMake && !p.busy && (p.makeKind === "sound" ? !!p.text.trim() : !!p.text.trim() && p.strokes > 0);
  const model = p.models?.find((m) => m.id === p.model);
  const makeWord = p.makeKind === "sound" ? "Make a sound here" : "Make a picture here";
  return (
    <div
      ref={box}
      className="dw-pill"
      data-draw-ui=""
      role="dialog"
      aria-label="Your drawing"
      style={{ left: pos.x, top: pos.y }}
      onPointerDown={(e) => (e.stopPropagation(), drag(e))}
      onKeyDown={(e) => e.stopPropagation()}
      onDragOver={(e) => p.onAttach && e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        if (!p.onAttach || !e.dataTransfer.files.length) return;
        e.preventDefault();
        p.onAttach([...e.dataTransfer.files]);
      }}
    >
      <span className="dw-grip" aria-hidden="true" data-tip="Drag" />
      <div className="dw-pill-top">
        <textarea
          ref={field}
          rows={1}
          value={p.text}
          placeholder={p.placeholder ?? "Describe the change"}
          onChange={(e) => p.setText(e.target.value)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length && p.onAttach) (e.preventDefault(), p.onAttach(files));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (e.metaKey && p.onMake) {
                if (canMake) p.onMake();
              } else if (can) p.onRun?.();
            } else if (e.key === "Escape") {
              e.preventDefault();
              p.onLater();
            } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !e.shiftKey && !p.text && p.onUndo && p.strokes > 0) {
              e.preventDefault();
              p.onUndo();
            }
          }}
        />
        <button className="dw-ib sm" onClick={p.onLater} data-tip="Keep for later  Esc" aria-label="Keep for later">
          <PillIcon k="close" />
        </button>
      </div>
      {p.attached?.length ? (
        <div className="dw-att">
          {p.attached.map((a) => (
            <span key={a.key} className="dw-chip dw-file" title={a.name}>
              {a.thumb ? <img src={a.thumb} alt="" /> : null}
              <span>{a.name}</span>
              <button className="dw-x" onClick={() => p.onDetach?.(a.key)} aria-label={`Remove ${a.name}`}>
                <PillIcon k="close" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="dw-pill-row">
        {p.onAttach ? (
          <span className="dw-anchor" data-dw-menu="">
            <button className="dw-ib round" onClick={() => setMenu(menu === "plus" || menu === "pool" ? null : "plus")} data-tip="Attach a picture or clip as a reference" aria-label="Attach">
              <PillIcon k="plus" />
            </button>
            {menu === "plus" ? (
              <div className="dw-menu" role="menu">
                <button
                  onClick={() => {
                    setMenu(null);
                    picker.current?.click();
                  }}
                >
                  <PillIcon k="upload" />
                  From this Mac
                </button>
                {p.pool?.length ? (
                  <button onClick={() => setMenu("pool")}>
                    <PillIcon k="grid" />
                    From the board and Media
                  </button>
                ) : null}
              </div>
            ) : null}
            {menu === "pool" && p.pool ? (
              <div className="dw-menu dw-pool" role="menu">
                {p.pool.map((it) => (
                  <button
                    key={it.id}
                    className="dw-thumb"
                    title={it.name}
                    onClick={() => {
                      p.onPick?.(it);
                      setMenu(null);
                    }}
                  >
                    <img src={it.thumb} alt="" draggable={false} />
                    {it.kind === "video" ? <i /> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </span>
        ) : null}
        {p.strokes > 0 && p.onUndo ? (
          <button className="dw-ib" onClick={p.onUndo} data-tip="Undo the last line  ⌘Z" aria-label="Undo the last line">
            <PillIcon k="undo" />
          </button>
        ) : null}
        {p.onDelete ? (
          <button className="dw-ib" onClick={p.onDelete} data-tip="Delete this drawing  ⌫" aria-label="Delete this drawing">
            <PillIcon k="trash" />
          </button>
        ) : null}
        {p.what ? (
          <span className="dw-what" title={p.what}>
            {p.what}
          </span>
        ) : (
          <span className="dw-sp" />
        )}
        {p.busy ? <span className="dw-busy">{p.busy}</span> : null}
        {p.onRun ? (
          <span className="dw-split" data-dw-menu="">
            {/* round 9: the chat bar's own send button (an arrow in a circle), with More ways beside it */}
            {p.onMake ? (
              <button className="dw-more-b" onClick={() => setMenu(menu === "more" ? null : "more")} data-tip="More ways to run" aria-label="More ways to run" aria-haspopup="menu">
                <PillIcon k="chev" />
              </button>
            ) : null}
            {p.runLabel === "Use" ? (
              <button className="dw-text primary" onClick={p.onRun} disabled={!can} data-tip="Use it  ↵">
                Use
              </button>
            ) : (
              <button className={`fl-chat-send dw-send${can ? " ready" : ""}`} onClick={p.onRun} disabled={!can} aria-label="Send" data-tip="Send: Claude reads the drawing and decides  ↵">
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9" />
                </svg>
              </button>
            )}
            {menu === "more" && p.onMake ? (
              <div className="dw-menu dw-more" role="menu">
                <button
                  disabled={!canMake}
                  onClick={() => {
                    setMenu(null);
                    p.onMake?.();
                  }}
                >
                  <PillIcon k={p.makeKind === "sound" ? "sound" : "image"} />
                  <span>{makeWord}</span>
                  {p.cost && p.makeKind !== "sound" ? <span className="dw-cost" title="Credits, learned from earlier runs">≈ {p.cost.toLocaleString()}</span> : null}
                  <kbd>⌘↵</kbd>
                </button>
                {p.makeKind !== "sound" && p.models?.length && p.setModel ? (
                  <label className="dw-model">
                    <span>Model</span>
                    <b>{(model ?? p.models[0])?.name ?? "Model"}</b>
                    <PillIcon k="chev" />
                    <select value={p.model} onChange={(e) => p.setModel!(e.target.value)} aria-label="Model">
                      {p.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            ) : null}
          </span>
        ) : null}
      </div>
      <input
        ref={picker}
        type="file"
        multiple
        accept="image/*,video/*"
        hidden
        onChange={(e) => {
          p.onAttach?.([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/**
 * "Run N", only when more than one drawing is pending: a small button over the living pen's corner (the element
 * marked `data-draw-pen`, src/draw/LivingPen.tsx), so it lives by the pen and not over the work.
 */
export function RunN({ n, onRun, busy }: { n: number; onRun: () => void; busy?: string }) {
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  useEffect(() => {
    let raf = 0;
    const find = () => {
      // the pen's corner (a fixed element: offsetParent is null, so look at its box)
      const r = [...document.querySelectorAll<HTMLElement>("[data-draw-pen]")].filter((e) => getComputedStyle(e).visibility !== "hidden").map((e) => e.getBoundingClientRect()).find((q) => q.width > 0);
      setAt((o) => {
        if (!r) return null;
        const next = { x: Math.min(r.left + r.width / 2, window.innerWidth - 56), y: r.top < window.innerHeight / 2 ? r.bottom + 8 : r.top - 4, up: r.top >= window.innerHeight / 2 };
        return o && o.x === next.x && o.y === next.y ? o : next;
      });
      raf = requestAnimationFrame(find);
    };
    raf = requestAnimationFrame(find);
    return () => cancelAnimationFrame(raf);
  }, []);
  if (!at) return null;
  return (
    <button className="dw-runall" data-draw-ui="" style={{ left: at.x, top: at.y, transform: `translate(-50%, ${at.up ? "-100%" : "0"})` }} onClick={onRun} disabled={!!busy} data-tip="Ask Claude about every pending drawing">
      {busy ?? `Run ${n}`}
    </button>
  );
}
