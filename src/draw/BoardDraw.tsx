import { useEffect, useRef, useState } from "react";
import { small } from "../Item";
import type { Comment, Node, View } from "../types";
import { createPortal } from "react-dom";
import { DrawSurface, type DoneStroke } from "./Surface";
import { DrawPill, PillIcon, RunN, type Attached, type PoolItem } from "./Pill";
import { DESCRIBE_EVENT, type DescribeOpts } from "./api";
import { bbox, inkOn, isLoop, loadImg, pct, strokeD, tidy, upload, type Stroke } from "./ink";
import { drawModel, drawModels, useCredits } from "./models";
import { readBoard, subjectOf } from "./read";

/**
 * Draw on the board (round 5, D): with Draw on (C, or the tool pill's pen), the pen draws over the cards. Strokes
 * drawn close together are one drawing, kept on every card under it as a comment (`kind: "draw"`, `path` in 0..1 of
 * the card, the same `draw` id, `status: "pending"`). Its pill asks the board's Claude (a picture of the cards with
 * the strokes on, and which cards and which part of each they mark) or makes a picture from the marked cards. Strokes
 * live in board coordinates, so they follow pan and zoom.
 */

type Group = { id: string; strokes: Stroke[]; text: string; anchor: { x: number; y: number }; /** opened by openDescribe: the node it is about, no strokes */ describe?: string };
type File1 = Attached & { path: string };

const hitNodes = (nodes: Node[], strokes: Stroke[]) => {
  const pts: [number, number][] = [];
  for (const s of strokes) for (let i = 0; i + 1 < s.length; i += 2) pts.push([s[i], s[i + 1]]);
  const b = bbox(strokes);
  if (!b) return [];
  const inside = (n: Node, x: number, y: number) => x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h;
  const cards = nodes.filter((n) => n.type !== "section" && (pts.some(([x, y]) => inside(n, x, y)) || (b.x0 <= n.x && b.x1 >= n.x + n.w && b.y0 <= n.y && b.y1 >= n.y + n.h) || (strokes.some(isLoop) && n.x < b.x1 && n.x + n.w > b.x0 && n.y < b.y1 && n.y + n.h > b.y0)));
  if (cards.length) return cards;
  // only sections under it: the smallest one
  return nodes.filter((n) => n.type === "section" && pts.some(([x, y]) => inside(n, x, y))).sort((a, c) => a.w * a.h - c.w * c.h).slice(0, 1);
};
const rel = (n: Node, s: Stroke) => tidy(s.map((v, i) => (i % 2 ? (v - n.y) / Math.max(1, n.h) : (v - n.x) / Math.max(1, n.w))));
const abs = (n: Node, s: Stroke) => s.map((v, i) => (i % 2 ? n.y + v * n.h : n.x + v * n.w));
const KIND: Record<string, string> = { image: "Picture", video: "Clip", audio: "Sound", note: "Note", text: "Text", section: "Section", link: "Link", swatch: "Colour", doc: "Document" };
const nameOf = (n: Node) => `${KIND[n.type] ?? n.type}${n.name ? ` @${n.name}` : ""}${n.caption ? ` "${n.caption.split("\n")[0].slice(0, 60)}"` : n.title ? ` "${n.title}"` : n.type === "note" && n.text ? ` "${n.text.split("\n")[0].slice(0, 60)}"` : ""} (id ${n.id})`;

/** A press on the board itself or a card draws; one on the floating groups and panels over it does not. */
const onBoard = (t: Element) => {
  // a card's own parts (its reach ring, tab views, media) are the card: drawing over them draws on it; its buttons
  // and fields stay theirs
  if (t.closest("button, input, textarea, select, [role=dialog], [role=menu], [role=toolbar], [data-pop], .menu")) return false;
  if (t.closest(".world")) return true;
  for (let e: Element | null = t; e && !e.classList.contains("canvas"); e = e.parentElement) {
    if (e.classList.contains("world")) return true;
    if ([...e.classList].some((c) => /^(fl-|dock|ins|sidebar|panel|topbar|menu|pop|cz|st-|studio)/.test(c)) || e.matches("button, input, textarea, select, [role=dialog], [role=menu], [role=toolbar]")) return false;
  }
  return true;
};

export function BoardDraw(p: {
  on: boolean;
  area: HTMLElement | null;
  view: () => View;
  nodes: () => Node[];
  board: string;
  locked?: boolean;
  patch: (change: (nodes: Node[]) => Node[]) => void;
  ask: (text: string, files?: string[], stand?: string) => void;
  /** round 9: a loading node beside a picture or clip at once, where Claude's result will land; returns its id */
  stand?: (id: string) => string | undefined;
  make?: (prompt: string, refs: string[], model: string) => void;
  say: (s: string) => void;
  /** leave the pen (V, or choosing the select tool) */
  leave?: () => void;
}) {
  const [g, setG] = useState<Group | null>(null);
  const gRef = useRef<Group | null>(null);
  gRef.current = g;
  const last = useRef<{ id: string; at: number } | null>(null);
  const [busy, setBusy] = useState<string>();
  const [model, setModel] = useState(drawModel);
  const [files, setFiles] = useState<File1[]>([]);
  const [hov, setHov] = useState<string | null>(null);
  const hovT = useRef(0);
  const hover = (id: string | null) => {
    clearTimeout(hovT.current);
    if (id) setHov(id);
    else hovT.current = window.setTimeout(() => setHov(null), 220);
  };
  const [, tick] = useState(0);
  const cost = useCredits(model, !!g);
  useEffect(() => {
    if (!p.on && !g) return;
    let raf = 0;
    const loop = () => (tick((x) => x + 1), (raf = requestAnimationFrame(loop)));
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [p.on, !!g]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!p.on && gRef.current && !gRef.current.describe) later();
  }, [p.on]); // eslint-disable-line react-hooks/exhaustive-deps
  const fns = useRef<{ later: () => void; undoStroke: () => boolean; del: () => boolean }>({ later: () => {}, undoStroke: () => false, del: () => false });
  // keys while drawing: Esc keeps the open drawing first (the board's own Esc then leaves the tool), ⌘Z takes back the
  // last line, ⌫ deletes the open or hovered drawing, V leaves the pen
  useEffect(() => {
    if (!p.on && !g) return;
    const key = (e: KeyboardEvent) => {
      const t = e.target as Element | null;
      const typing = !!t?.closest?.("input, textarea, [contenteditable]");
      const k = e.key.toLowerCase();
      const cmd = e.metaKey || e.ctrlKey;
      if (k === "escape") {
        if (!gRef.current) return;
        if (typing && !t!.closest("[data-draw-ui]")) return;
        e.preventDefault();
        e.stopPropagation();
        fns.current.later();
      } else if (!p.on) {
        return;
      } else if (cmd && k === "z" && !e.shiftKey) {
        if (typing && (t as HTMLTextAreaElement).value) return;
        if (fns.current.undoStroke()) (e.preventDefault(), e.stopPropagation());
      } else if ((k === "backspace" || k === "delete") && !cmd) {
        if (typing) return;
        if (fns.current.del()) (e.preventDefault(), e.stopPropagation());
      } else if (k === "v" && !cmd && !e.altKey && !typing) {
        p.leave?.();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [p.on, !!g]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Every pending drawing on the page: its id, its strokes (board coordinates), its words and the cards it is on. */
  const pendingAll = () => {
    const m = new Map<string, { id: string; strokes: Stroke[]; text: string; cards: Node[] }>();
    for (const n of p.nodes())
      for (const c of n.comments ?? []) {
        if (c.kind !== "draw" || c.status !== "pending" || !c.draw) continue;
        const d = m.get(c.draw);
        if (d) d.cards.push(n);
        else m.set(c.draw, { id: c.draw, strokes: (c.path ?? []).map((s) => abs(n, s)), text: c.text, cards: [n] });
      }
    return [...m.values()];
  };
  const toScreen = (x: number, y: number) => {
    const r = p.area?.getBoundingClientRect();
    const v = p.view();
    return [(r?.left ?? 0) + v.x + x * v.k, (r?.top ?? 0) + v.y + y * v.k] as const;
  };

  /** Keep the drawing on every card under it as a pending comment (replacing its earlier self). */
  const keep = (x: Group, status: Comment["status"] = "pending") => {
    if (p.locked || !x.strokes.length) return [];
    const cards = hitNodes(p.nodes(), x.strokes);
    const ids = new Set(cards.map((n) => n.id));
    const at = new Date().toISOString();
    const text = x.text.trim() || "See the drawing";
    p.patch((nodes) =>
      nodes.map((n) => {
        const had = (n.comments ?? []).filter((c) => c.draw !== x.id);
        if (ids.has(n.id)) return { ...n, comments: [...had, { by: "you", text, at, kind: "draw", draw: x.id, path: x.strokes.map((s) => rel(n, s)), ...(status ? { status } : {}) } satisfies Comment] };
        return had.length !== (n.comments ?? []).length ? { ...n, comments: had.length ? had : undefined } : n;
      }),
    );
    if (!cards.length) p.say("Draw over a card to keep a drawing on the board");
    return cards;
  };
  const later = () => {
    const x = gRef.current;
    setG(null);
    setFiles([]);
    if (!x) return;
    // round 9: a drawing nobody wrote anything for is not kept (no empty annotations); an earlier kept self goes too
    if (!x.text.trim()) {
      if (pendingAll().some((d) => d.id === x.id)) remove(x.id);
      return;
    }
    keep(x);
    last.current = { id: x.id, at: Date.now() };
  };
  /** Delete a drawing: its comments leave every card (one undoable change). */
  const remove = (id: string) => {
    if (p.locked) return;
    p.patch((nodes) => nodes.map((n) => (n.comments?.some((c) => c.draw === id) ? { ...n, comments: n.comments.filter((c) => c.draw !== id).length ? n.comments.filter((c) => c.draw !== id) : undefined } : n)));
    if (gRef.current?.id === id) (setG(null), setFiles([]));
    if (last.current?.id === id) last.current = null;
    setHov(null);
  };
  fns.current = {
    later,
    undoStroke: () => {
      const x = gRef.current;
      if (!x || !x.strokes.length) return false;
      setG({ ...x, strokes: x.strokes.slice(0, -1) });
      return true;
    },
    del: () => {
      const id = gRef.current?.id ?? hov;
      if (!id) return false;
      remove(id);
      return true;
    },
  };

  const onStroke = (s: DoneStroke) => {
    const r = s.rect;
    const v = p.view();
    const stroke = s.pts.map((val, i) => +(i % 2 ? (val - r.top - v.y) / v.k : (val - r.left - v.x) / v.k).toFixed(1));
    const anchor = { x: s.pts[s.pts.length - 2], y: s.pts[s.pts.length - 1] };
    let x = gRef.current;
    if (x && !s.shift && x.text.trim() && x.strokes.length) {
      // it has words: it stays pending and this line starts a new drawing
      later();
      x = null;
    }
    if (x) {
      // Shift joins the drawing; without it, a drawing with no words yet is replaced by the new line
      setG({ ...x, describe: undefined, strokes: s.shift ? [...x.strokes, stroke] : [stroke], anchor });
      return;
    }
    const back = s.shift && last.current ? pendingAll().find((d) => d.id === last.current!.id) : undefined;
    x = back ? { id: back.id, strokes: back.strokes, text: back.text === "See the drawing" ? "" : back.text, anchor } : { id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, strokes: [], text: "", anchor };
    setG({ ...x, strokes: [...x.strokes, stroke], anchor });
  };

  // openDescribe: the pill for a card, no pen
  useEffect(() => {
    const open = (ev: Event) => {
      const o = (ev as CustomEvent<DescribeOpts>).detail;
      if (!o || !("node" in o.target)) return;
      const n = p.nodes().find((k) => k.id === (o.target as { node: string }).node);
      if (!n) return;
      if (gRef.current) later();
      const [cx, cy] = toScreen(n.x + n.w, n.y);
      setG({ id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, strokes: [], text: "", anchor: o.anchor ?? { x: cx, y: cy }, describe: n.id });
    };
    window.addEventListener(DESCRIBE_EVENT, open);
    return () => window.removeEventListener(DESCRIBE_EVENT, open);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const cardsOf = (x: { strokes: Stroke[]; describe?: string }) => (x.describe ? p.nodes().filter((n) => n.id === x.describe) : hitNodes(p.nodes(), x.strokes));

  /** The cards under the drawing, drawn small with the strokes on: one PNG in the board's media. */
  const snapshot = async (strokes: Stroke[], cards: Node[]) => {
    const all = bbox([...strokes, ...cards.map((n) => [n.x, n.y, n.x + n.w, n.y + n.h])]);
    if (!all) throw new Error("Nothing to show");
    const pad = 24;
    const bw = all.x1 - all.x0 + pad * 2,
      bh = all.y1 - all.y0 + pad * 2;
    const k = Math.min(1600 / bw, 1600 / bh, 4);
    const cv = document.createElement("canvas");
    cv.width = Math.round(bw * k);
    cv.height = Math.round(bh * k);
    const g2 = cv.getContext("2d")!;
    g2.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--fl-bg").trim() || "#0f0f10";
    g2.fillRect(0, 0, cv.width, cv.height);
    const px = (x: number, y: number): [number, number] => [(x - all.x0 + pad) * k, (y - all.y0 + pad) * k];
    for (const n of cards) {
      const [x, y] = px(n.x, n.y);
      const w = n.w * k,
        h = n.h * k;
      const src = (n.type === "image" || n.type === "video") && n.src ? (n.type === "video" ? small(n.src, 960, 0.5) : small(n.src, 960)) : "";
      const im = src ? await loadImg(src) : null;
      g2.fillStyle = "#2a2a2c";
      g2.fillRect(x, y, w, h);
      if (im) g2.drawImage(im, x, y, w, h);
      else if (n.text || n.title) {
        g2.fillStyle = "#ddd";
        g2.font = `${Math.max(12, 14 * k)}px sans-serif`;
        (n.text ?? n.title ?? "").split("\n").slice(0, 8).forEach((line, i) => g2.fillText(line.slice(0, 60), x + 10 * k, y + (24 + i * 18) * k));
      }
    }
    inkOn(g2, strokes, px, 5);
    return upload(p.board, "draw", cv);
  };

  const describe = (strokes: Stroke[], cards: Node[]) => readBoard(strokes, cards, nameOf).join("\n");

  const run = async (list: { id: string; strokes: Stroke[]; text: string; cards: Node[] }[]) => {
    if (!list.length) return;
    setBusy("Reading the drawing");
    // round 9: a drawing on one picture or clip shows its result's node at once, loading, beside it
    const subj = list.length === 1 && list[0].strokes.length ? subjectOf(list[0].strokes, list[0].cards) : list.length === 1 && list[0].cards.length === 1 ? list[0].cards[0] : undefined;
    const stand = subj && (subj.type === "image" || subj.type === "video") && subj.src ? p.stand?.(subj.id) : undefined;
    try {
      const pics: string[] = [];
      const parts: string[] = [];
      for (const [i, d] of list.entries()) {
        const shot = d.strokes.length || d.cards.length ? await snapshot(d.strokes, d.cards).catch(() => "") : "";
        if (shot) pics.push(shot);
        parts.push(`${list.length > 1 ? `${i + 1}. ` : ""}${d.strokes.length ? "Drawing" : "Request"} ${d.id}${d.text && d.text !== "See the drawing" ? `, the user wrote: "${d.text}"` : ", with no words (read the drawing)"}. It is on:\n${describe(d.strokes, d.cards)}${shot ? `\n- Picture of the cards${d.strokes.length ? " with the drawing in red" : ""}: ${shot} (read it).` : ""}`);
      }
      const attached = files.length ? `\n\nThe user attached ${files.length === 1 ? "a reference" : `${files.length} references`} (use ${files.length === 1 ? "it" : "them"} as reference${files.length === 1 ? "" : "s"}): ${files.map((f) => f.path).join(", ")}.` : "";
      p.ask(`The user ${list.some((d) => d.strokes.length) ? "drew on the board with the Draw tool (red strokes) and " : ""}wants something done about it.\n\n${parts.join("\n\n")}${attached}\n\nAct on it: change the board (edits, new notes only if asked), make pictures from those cards (make, with them in from), make sound (sound), or change a film's cut (studio). Say in a sentence what you did.`, [...pics, ...files.map((f) => f.path)], stand);
      const done = new Set(list.map((d) => d.id));
      p.patch((nodes) => nodes.map((n) => (n.comments?.some((c) => c.draw && done.has(c.draw)) ? { ...n, comments: n.comments.map((c) => (c.draw && done.has(c.draw) ? { ...c, status: "done" as const } : c)) } : n)));
      setG(null);
      setFiles([]);
    } catch (err) {
      p.say(String((err as Error).message ?? err));
    } finally {
      setBusy(undefined);
    }
  };
  const askOpen = () => {
    const x = gRef.current;
    if (!x) return;
    const cards = cardsOf(x);
    if (cards.length && x.strokes.length) keep(x);
    void run([{ ...x, cards }]);
  };
  const runAll = () => {
    const x = gRef.current;
    const list = pendingAll().filter((d) => d.id !== x?.id);
    if (x) list.push({ ...x, cards: (keep(x), cardsOf(x)) });
    void run(list);
  };
  const make = () => {
    const x = gRef.current;
    if (!x || !p.make) return;
    const cards = cardsOf(x).filter((n) => n.type === "image" || n.type === "video");
    if (!cards.length) return p.say("Draw over a picture or a clip to make from it");
    keep(x, "done");
    const where = x.strokes.length
      ? cards.map((n) => {
          const b = bbox(x.strokes.map((s) => rel(n, s)))!;
          return `${pct(Math.max(0, b.x0))} to ${pct(Math.min(1, b.x1))} across and ${pct(Math.max(0, b.y0))} to ${pct(Math.min(1, b.y1))} down`;
        })
      : [];
    p.make(`${x.text.trim()}.${where.length ? ` Change it only around ${where[0]} of the picture; keep the rest as it is.` : ""}`, [...cards.map((n) => n.id), ...files.filter((f) => f.key.startsWith("node:")).map((f) => f.key.slice(5))], model);
    setG(null);
    setFiles([]);
  };
  const attach = (list: File[]) => {
    for (const f of list)
      void fetch(`/api/upload?path=${encodeURIComponent(`media/${p.board}/chat`)}&name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "x-film-board": "1" }, body: f })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d: { path: string }) => setFiles((x) => [...x, { key: d.path, path: d.path, name: f.name, thumb: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined }]))
        .catch(() => p.say(`Could not attach ${f.name}`));
  };
  const pool = (): PoolItem[] =>
    p
      .nodes()
      .filter((n) => (n.type === "image" || n.type === "video") && n.src)
      .slice(0, 60)
      .map((n) => ({ id: n.id, src: n.src!, name: n.name ?? n.caption?.split("\n")[0] ?? n.id, thumb: small(n.src!, 120, n.type === "video" ? 0.5 : undefined), kind: n.type as "image" | "video" }));

  const pend = p.on ? pendingAll() : [];
  const path = (s: Stroke) => {
    const pts: number[] = [];
    for (let i = 0; i + 1 < s.length; i += 2) pts.push(...toScreen(s[i], s[i + 1]));
    return strokeD(pts);
  };
  const shown = [...pend.filter((d) => d.id !== g?.id).map((d) => ({ ...d, open: false })), ...(g ? [{ ...g, cards: [] as Node[], open: true }] : [])];
  const cardsNow = g ? cardsOf(g) : [];
  const total = new Set([...pend.map((d) => d.id), ...(g && g.strokes.length ? [g.id] : [])]).size;
  const pill = g ? (
    <DrawPill
      at={g.anchor}
      text={g.text}
      setText={(text) => setG((x) => (x ? { ...x, text } : x))}
      what={cardsNow.length ? (cardsNow.length === 1 ? nameOf(cardsNow[0]).replace(/ \(id .*\)$/, "") : `${cardsNow.length} cards`) : g.strokes.length ? "Empty board" : undefined}
      strokes={g.strokes.length}
      onUndo={() => fns.current.undoStroke()}
      onDelete={g.strokes.length || g.text ? () => remove(g.id) : undefined}
      onRun={askOpen}
      onMake={p.make && drawModels().length && cardsNow.some((n) => n.type === "image" || n.type === "video") ? make : undefined}
      onLater={later}
      models={drawModels().map((m) => ({ id: m.id, name: m.name }))}
      model={model}
      setModel={(id) => (setModel(id), localStorage.setItem("draw-model", id))}
      cost={cost}
      attached={files}
      onDetach={(key) => setFiles((x) => x.filter((f) => f.key !== key))}
      onAttach={attach}
      pool={pool()}
      onPick={(it) => setFiles((x) => (x.some((f) => f.key === `node:${it.id}`) ? x : [...x, { key: `node:${it.id}`, path: it.src, name: it.name, thumb: it.thumb }]))}
      busy={busy}
    />
  ) : null;
  return (
    <>
      <DrawSurface on={p.on} zones={() => [{ id: "board", el: p.area, accept: onBoard }]} onStroke={onStroke}>
        <svg className="dw-ink" aria-hidden="true">
          {shown.map((d) => (
            <g key={d.id} className={d.open ? "open" : "pending"}>
              {d.strokes.map((s, i) => (
                <g key={i}>
                  <path d={path(s)} className="under" />
                  <path d={path(s)} />
                  {d.open ? null : <path d={path(s)} className="hit" onPointerEnter={() => hover(d.id)} onPointerLeave={() => hover(null)} />}
                </g>
              ))}
            </g>
          ))}
        </svg>
        {shown
          .filter((d) => !d.open)
          .map((d, i) => {
            const s = d.strokes[d.strokes.length - 1];
            if (!s) return null;
            const [x, y] = toScreen(s[s.length - 2], s[s.length - 1]);
            return (
              <span key={d.id} className={`dw-pinwrap${hov === d.id ? " hov" : ""}`} data-draw-ui="" style={{ left: x, top: y }} onPointerEnter={() => hover(d.id)} onPointerLeave={() => hover(null)}>
                <button className="dw-pin" data-tip={d.text} aria-label={`Drawing: ${d.text}`} onClick={() => (gRef.current && later(), setG({ id: d.id, strokes: d.strokes, text: d.text === "See the drawing" ? "" : d.text, anchor: { x, y } }))}>
                  {i + 1}
                </button>
                <button className="dw-del" data-tip="Delete this drawing  ⌫" aria-label="Delete this drawing" onClick={() => remove(d.id)}>
                  <PillIcon k="close" />
                </button>
              </span>
            );
          })}
        {p.on && total > 1 ? <RunN n={total} onRun={runAll} busy={busy} /> : null}
      </DrawSurface>
      {/* round 9: always in the body, pen or not: moving it between parents remounted it (its bar animation ran twice) */}
      {pill ? createPortal(pill, document.body) : null}
    </>
  );
}
