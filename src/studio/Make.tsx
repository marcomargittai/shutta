import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cleanParams, MODELS, modelOf, priceKey, ratio, type Model, type Param } from "../make";
import type { Node, Version, Wire } from "../types";
import type { Engine } from "./engine";
import { base, end, fileUrl, type Clip, type Piece } from "./model";
import "./make.css";

/**
 * Make a clip from a still, in the Studio's right panel (or full screen over it). The clip is a made `video` node on
 * the board like any other made picture (`made`, `versions`, wires from its frames labelled with their role), so the
 * board follows its versions (electron/follow.mjs) and this panel only reads them back. Every Generate adds versions
 * to the same made clip; a picked version goes into the cut in the still's place, or as a take of it.
 */

/** What the Studio gets from the board: its nodes and wires as they are now, and a way to change them. */
export type MakeApi = {
  nodes: Node[];
  wires: Wire[];
  /** The page the board has open (a cut with no node of its own puts its made clips there). */
  page: string;
  /** Whether an ElevenLabs key is set; askKey opens the board's key dialog. */
  key: boolean;
  askKey: () => void;
  commit: (change: (s: { nodes: Node[]; wires: Wire[] }) => { nodes: Node[]; wires: Wire[] }) => void;
};

export type Role = "start_frame" | "end_frame" | "ref";
/** A picture for a slot: a file in the data folder, or a moment of a film (grabbed as a still when it is used). */
export type Frame = { path?: string; film?: string; t?: number; node?: string };
export type MakeSeed = { cut: string; clip: string; role: Role; frame: Frame };

/** Esc in the Studio: the Make panel leaves full screen first (Studio.tsx asks this before its own keys). */
export const makeKeys: { esc: null | (() => boolean) } = { esc: null };

const uid = (t: string) => `${t}-${crypto.randomUUID().slice(0, 8)}`;
const thumb = (p: string, w = 240, t?: number) => `${fileUrl(p)}?w=${w}${t !== undefined ? `&t=${t.toFixed(2)}` : ""}`;
const isImage = (p?: string) => !!p && /\.(jpe?g|png|webp|heic)$/i.test(p);

/** Video models that start from a frame: the ones src/make.ts still lists (loadAccepted drops what ElevenLabs left). */
export const clipModels = () => MODELS.video.filter((m) => !m.utility && (m.refs ?? []).includes("start_frame"));

/** Which made clip belongs to which clip of which cut: remembered on this Mac. */
const LINKS = "shutta-made-links";
const links = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(LINKS) || "{}");
  } catch {
    return {};
  }
};
const linkKey = (board: string, cut: string, clip: string) => `${board}|${cut}|${clip}`;
export const linkedNode = (board: string, cut: string, clip: string) => links()[linkKey(board, cut, clip)];
const setLink = (board: string, cut: string, clip: string, node: string) => localStorage.setItem(LINKS, JSON.stringify({ ...links(), [linkKey(board, cut, clip)]: node }));

/** A frame of a film as a file, for a slot or a request (same t gives the same file). */
async function stillOf(f: Frame): Promise<string | undefined> {
  if (f.path) return f.path;
  if (!f.film) return undefined;
  if (isImage(f.film)) return f.film;
  const r = await fetch("/api/still", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ film: f.film, t: f.t ?? 0 }) });
  const j = (await r.json().catch(() => ({}))) as { src?: string; error?: string };
  if (!r.ok || !j.src) throw new Error(j.error || "Could not grab that frame");
  return j.src;
}

/** The frame a clip offers for a role: a still itself, or the moment under the playhead (else its first or last frame). */
export function frameOf(eng: Engine, c: Clip, role: Role): Frame {
  if (c.kind === "still") return { path: c.src };
  const under = eng.head >= c.start && eng.head < end(c);
  const t = under ? c.in + (eng.head - c.start) * (c.speed ?? 1) : role === "end_frame" ? c.in + c.dur * (c.speed ?? 1) - 1 / 30 : c.in;
  return { film: c.film, t: Math.max(0, t) };
}

/** How long a version runs: its film once loaded, else the length it was asked for. */
const durations = new Map<string, number>();
const durOf = (src: string, params?: Record<string, unknown>, m?: Model) => durations.get(src) ?? (Number(params?.duration_secs ?? params?.duration ?? m?.params?.find((p) => p.name === "duration_secs" || p.name === "duration")?.default) || 5);

/** Put a version into the cut: in the clip's place (a still becomes the clip, its slot and length kept), or as a take. */
function useIn(eng: Engine, clipId: string, src: string, dur: number, name: string, how: "replace" | "take") {
  const c = eng.clip(clipId);
  if (!c) return "That clip is no longer in the cut";
  const p: Piece = { kind: "clip", film: src, src, in: 0, dur: Math.min(c.dur, dur), name };
  if (how === "take" || c.alts?.length || c.kind !== "still") {
    eng.addAlt(c.id, p);
    return "";
  }
  eng.label = `Made ${name} from the still`;
  eng.change(() => {
    Object.assign(c, { kind: "video", film: src, src, in: 0, dur: Math.min(c.dur, dur), name });
    delete c.speed;
  });
  return "";
}

/** Versions picked to go into the cut while they were still being made: placed the moment they are done. */
const waiting = new Map<string, { cut: string; clip: string; how: "replace" | "take" }>();

/** Keeps the promise of "Use when ready": watches the board's made clips while the Studio is open. */
export function useMakeFollow(api: MakeApi | undefined, eng: Engine | null, cut: string, toast: (t: string) => void) {
  useEffect(() => {
    if (!api || !eng || !waiting.size) return;
    for (const [k, w] of [...waiting]) {
      if (w.cut !== cut) continue;
      const [id, i] = [k.slice(0, k.lastIndexOf(":")), Number(k.slice(k.lastIndexOf(":") + 1))];
      const n = api.nodes.find((x) => x.id === id);
      const v = n?.versions?.[i];
      if (!n || !v) continue;
      if (v.status === "error") (waiting.delete(k), toast("A version did not finish, so it did not go into the cut"));
      else if (v.src && !v.status) {
        waiting.delete(k);
        const err = useIn(eng, w.clip, v.src, durOf(v.src, n.made?.params, modelOf(n.made?.model)), nameOf(n), w.how);
        toast(err || "The made clip is in the cut");
      }
    }
  }, [api?.nodes, eng, cut]); // eslint-disable-line
}

const nameOf = (n: Node) => {
  const p = (n.made?.prompt ?? "").trim().split(/\s+/).slice(0, 5).join(" ");
  return p ? p.charAt(0).toUpperCase() + p.slice(1) : "Made clip";
};

// ---------- the entry on a selected picture clip ----------

const P: Record<string, string> = {
  start: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/>',
  end: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M15 9v6"/><path d="M9 9.5v5l4-2.5z" fill="currentColor"/>',
  ref: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 8"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  shrink: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  again: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-14 5.3L4 15"/><path d="M4 20v-5h5"/>',
  pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
};
const Ico = ({ n }: { n: keyof typeof P }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden dangerouslySetInnerHTML={{ __html: P[n] }} />;

/** In a picture clip's details: a closed drawer with the three ways to make a clip from it (and its versions once made). */
export function MakeEntry({ c, made, onMake }: { c: Clip; made?: Node; onMake: (role: Role) => void }) {
  const [open, setOpen] = useState(() => !!made);
  const rows: [Role, keyof typeof P, string, string][] = [
    ["start_frame", "start", "Animate from this frame", "The first frame of a new clip"],
    ["end_frame", "end", "End on this frame", "The last frame of a new clip"],
    ["ref", "ref", "Use as reference", "A picture the clip should look like"],
  ];
  const n = made?.versions?.length ?? 0;
  return (
    <div className={`stx-fold${open ? " open" : ""}`}>
      <button className="stx-fold-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>Make a clip</span>
        {n ? <span className="stx-fold-sub">{n === 1 ? "1 version" : `${n} versions`}</span> : null}
        <span className="stx-fold-chev">
          <Ico n="chev" />
        </span>
      </button>
      {open ? (
        <div className="mk-rows">
          {made ? (
            <button className="mk-row" onClick={() => onMake("start_frame")}>
              <span className="mk-row-pic">{made.src ? <img src={thumb(made.src, 120, 0.5)} alt="" /> : <Ico n="start" />}</span>
              <span className="mk-row-t">
                <b>Its versions</b>
                <small>{nameOf(made)}</small>
              </span>
              <Ico n="chev" />
            </button>
          ) : null}
          {rows.map(([role, icon, title, sub]) => (
            <button key={role} className="mk-row" onClick={() => onMake(role)} title={c.kind === "still" ? undefined : "Uses the frame at the playhead"}>
              <span className="mk-row-pic">
                <Ico n={icon} />
              </span>
              <span className="mk-row-t">
                <b>{title}</b>
                <small>{sub}</small>
              </span>
              <Ico n="chev" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---------- the Make panel ----------

type Slots = { start?: Frame; end?: Frame; refs: Frame[] };

/** The board's section for a cut: the section holding its film node (made clips go beside it), else none. */
function homeOf(nodes: Node[], cut: string) {
  const film = nodes.find((n) => n.id === cut.split("~")[0]);
  const section = film?.in ? nodes.find((n) => n.id === film.in && n.type === "section") : undefined;
  return { film, section };
}

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The first free row at x, from y0 down, for a box w x h (sections other than `inside` count as taken only at their edges). */
function freeRow(nodes: Node[], page: string, x: number, y0: number, w: number, h: number, inside?: string) {
  const taken = nodes.filter((n) => (n.page ?? "") === page && n.id !== inside && (n.type !== "section" || !inside));
  for (let y = y0, i = 0; i < 400; i++, y += 40) {
    const box = { x, y, w, h };
    const hit = taken.find((n) => overlaps(box, { x: n.x - 30, y: n.y - 30, w: n.w + 60, h: n.h + 60 }));
    if (!hit) return y;
    y = Math.max(y, hit.y + hit.h + 30 - 40);
  }
  return y0;
}

export function MakePanel({
  api,
  eng,
  board,
  seed,
  onClose,
  toast,
  drag,
}: {
  api: MakeApi;
  eng: Engine;
  board: string;
  seed: MakeSeed;
  onClose: () => void;
  toast: (t: string) => void;
  /** Drag props for a piece (the Studio's own), so a version thumb drops onto the timeline like any piece. */
  drag: (p: Piece) => Record<string, unknown>;
}) {
  const [nodeId, setNodeId] = useState<string | undefined>(() => linkedNode(board, seed.cut, seed.clip));
  const node = nodeId ? api.nodes.find((n) => n.id === nodeId) : undefined;
  const models = clipModels();
  // the form: what the made clip was made with, else this seed's frame in its slot and the default model
  const fromNode = (): Slots => {
    const ws = api.wires.filter((w) => w.to === nodeId);
    const fr = (w: Wire): Frame => {
      const r = api.nodes.find((n) => n.id === w.from);
      return { path: r?.src, node: r?.id };
    };
    const start = ws.find((w) => w.label === "start_frame") ?? ws.find((w) => !w.label);
    return { start: start && fr(start), end: (() => { const w = ws.find((x) => x.label === "end_frame"); return w && fr(w); })(), refs: ws.filter((w) => w !== start && w.label !== "end_frame").map(fr) };
  };
  const [slots, setSlots] = useState<Slots>(() => {
    if (node) {
      const s = fromNode();
      if (seed.role === "start_frame" && !s.start) s.start = seed.frame;
      return s;
    }
    return seed.role === "start_frame" ? { start: seed.frame, refs: [] } : seed.role === "end_frame" ? { end: seed.frame, refs: [] } : { refs: [seed.frame] };
  });
  const [prompt, setPrompt] = useState(() => node?.made?.prompt ?? "");
  const [model, setModel] = useState(() => {
    const want = node?.made?.model ?? localStorage.getItem("make-model") ?? "";
    return models.find((m) => m.id === want)?.id ?? models.find((m) => /seedance-v2\.5$/.test(m.id))?.id ?? models[0]?.id ?? "";
  });
  const m = modelOf(model);
  const [params, setParams] = useState<Record<string, string | number | boolean>>(() => ({ ...(node?.made?.params ?? JSON.parse(localStorage.getItem("make-params") || "{}")) }));
  const [count, setCount] = useState(() => Math.max(1, Math.min(4, Number(localStorage.getItem("make-count")) || 2)));
  const [shown, setShown] = useState(() => node?.shown ?? 0);
  const [editing, setEditing] = useState(() => !node);
  const [full, setFull] = useState(() => localStorage.getItem("make-full") === "on");
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState<null | { slot: "start" | "end" | "ref"; i?: number }>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [, tick] = useState(0);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const here = useRef<HTMLDivElement>(null);
  useEffect(() => setRoot((here.current?.closest(".studio") as HTMLElement) ?? null), []);
  useEffect(() => localStorage.setItem("make-full", full ? "on" : "off"), [full]);
  useEffect(() => {
    makeKeys.esc = () => (full ? (setFull(false), true) : picker ? (setPicker(null), true) : false);
    return () => void (makeKeys.esc = null);
  }, [full, picker]);
  // a new seed (another clip, another role) while open: its frame goes into its slot
  const seedKey = `${seed.cut}|${seed.clip}|${seed.role}|${seed.frame.path ?? ""}|${seed.frame.film ?? ""}|${seed.frame.t ?? ""}`;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    const linked = linkedNode(board, seed.cut, seed.clip);
    setNodeId(linked);
    if (seed.role === "start_frame") setSlots((s) => ({ ...s, start: seed.frame }));
    else if (seed.role === "end_frame") setSlots((s) => ({ ...s, end: seed.frame }));
    else setSlots((s) => ({ ...s, refs: [...s.refs, seed.frame].slice(-4) }));
  }, [seedKey]); // eslint-disable-line
  // follow the shown version as the board fills it in; pending ones redraw their progress every second
  const versions = node?.versions ?? [];
  const pending = versions.some((v) => v.status === "queued" || v.status === "running");
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [pending]);
  useEffect(() => {
    if (node && shown >= versions.length) setShown(Math.max(0, versions.length - 1));
  }, [versions.length]); // eslint-disable-line

  const roles = m?.refs ?? [];
  const refRole = roles.find((r) => r === "reference_images" || r === "images");
  const setParam = (k: string, v: string | number | boolean) =>
    setParams((p) => {
      const n = { ...p, [k]: v };
      const { aspect_ratio: _shape, ...rest } = n; // the shape follows each frame; the rest is remembered
      void _shape;
      localStorage.setItem("make-params", JSON.stringify(rest));
      return n;
    });
  // the shape of the start frame (once its picture has loaded), as the closest shape the model offers
  const [startAspect, setStartAspect] = useState(0);
  const shape = m ? paramsWithShape(m, startAspect, eng) : {};
  const chips = (m?.params ?? []).filter((p) => (p.options?.length ?? 0) > 1 || p.type === "boolean");

  /** The cut's own pictures for a slot: its stills, the frame at the playhead, and each film's frame at its clip. */
  const offers = useMemo(() => {
    const out: { label: string; f: Frame }[] = [];
    const seen = new Set<string>();
    for (const c of [...eng.edit.clips].sort((a, b) => a.start - b.start)) {
      if (c.kind === "still" && !seen.has(c.src)) (seen.add(c.src), out.push({ label: c.name, f: { path: c.src } }));
      else if (c.kind === "video" && eng.head >= c.start && eng.head < end(c)) out.unshift({ label: "The frame at the playhead", f: frameOf(eng, c, "start_frame") });
    }
    return out.slice(0, 40);
  }, [eng, picker]); // eslint-disable-line

  const slotPic = (f?: Frame) => (f?.path ? thumb(f.path, 240) : f?.film ? thumb(f.film, 240, f.t) : "");
  const onDropSlot = (slot: "start" | "end" | "ref") => (e: React.DragEvent) => {
    e.preventDefault();
    let p: Piece | null = null;
    try {
      p = JSON.parse(e.dataTransfer.getData("application/x-shutta-piece"));
    } catch {
      return;
    }
    if (!p) return;
    const f: Frame = isImage(p.src) ? { path: p.src } : { film: p.film, t: p.in };
    put(slot, f);
  };
  const put = (slot: "start" | "end" | "ref", f: Frame | undefined, i?: number) =>
    setSlots((s) =>
      slot === "start" ? { ...s, start: f } : slot === "end" ? { ...s, end: f } : { ...s, refs: f ? (i !== undefined ? s.refs.map((r, j) => (j === i ? f : r)) : [...s.refs, f].slice(0, 4)) : s.refs.filter((_, j) => j !== i) },
    );

  /** Generate: versions added to this clip's made clip (made on the board the first time), then sent to ElevenLabs. */
  const generate = async (text = prompt, n = count) => {
    if (!m) return toast("Pick a model first");
    if (!text.trim()) return (setEditing(true), promptRef.current?.focus(), toast("Say what happens in the clip"));
    if (!slots.start) return toast("Put a start frame in first");
    if (!api.key) return api.askKey();
    setBusy(true);
    try {
      // every slot as a file, and as a picture on the board (the frame it was made from, wired to it)
      const want: { role: string; f: Frame }[] = [{ role: "start_frame", f: slots.start }];
      if (slots.end && roles.includes("end_frame")) want.push({ role: "end_frame", f: slots.end });
      if (refRole) for (const f of slots.refs) want.push({ role: refRole, f });
      const files = await Promise.all(want.map((w) => stillOf(w.f)));
      const all = api.nodes;
      const { film, section } = homeOf(all, seed.cut);
      const page = (section ?? film)?.page ?? api.page;
      const params = cleanParams(m.id, { ...shape, ...cleanParams(m.id, paramsState()) });
      const aspect = params.aspect_ratio && params.aspect_ratio !== "auto" ? ratio(params.aspect_ratio) : startAspect || frameAspect(eng);
      const H = 240;
      const W = Math.round(H * aspect);
      const newNodes: Node[] = [];
      const refIds = want.map((w, i) => {
        const path = files[i]!;
        const have = (w.f.node && all.find((n) => n.id === w.f.node)) || all.find((n) => n.type === "image" && n.src === path && !n.made);
        if (have) return have.id;
        const fresh = newNodes.find((n) => n.src === path);
        if (fresh) return fresh.id;
        const r: Node = { id: uid("frame"), type: "image", page, x: 0, y: 0, w: W, h: H, src: path };
        newNodes.push(r);
        return r.id;
      });
      const kind = "video" as const;
      const now = Date.now();
      const fresh: Version[] = Array.from({ length: n }, () => ({ status: "queued", job: { id: "", kind, started: now } }));
      let id = node?.id;
      let start = node?.versions?.length ?? 0;
      let made: Node | undefined;
      if (!node) {
        // a new made clip: beside the cut's section (it lays itself out from the cut), else in a "Made" section
        const row = newNodes.length * (W + 40) + W;
        let x: number, y: number;
        let madeSec: Node | undefined;
        if (section) {
          x = section.x + section.w + 60;
          y = freeRow(all, page, x, section.y, row, H);
        } else {
          madeSec = all.find((s) => s.type === "section" && s.page === page && s.title === "Made");
          if (!madeSec) {
            const onPage = all.filter((k) => k.page === page);
            const right = onPage.length ? Math.max(...onPage.map((k) => k.x + k.w)) + 120 : 0;
            const top = onPage.length ? Math.min(...onPage.map((k) => k.y)) : 0;
            madeSec = { id: uid("section"), type: "section", page, x: right, y: top, w: row + 80, h: H + 100, title: "Made" };
            newNodes.push(madeSec);
          }
          x = madeSec.x + 40;
          y = freeRow(all.filter((k) => k.in === madeSec!.id), page, x, madeSec.y + 60, row, H, madeSec.id);
        }
        newNodes.forEach((r, i) => r.type === "image" && Object.assign(r, { x: x + i * (W + 40), y, ...(madeSec ? { in: madeSec.id } : {}) }));
        id = uid("clip");
        start = 0;
        made = {
          id,
          type: "video",
          page,
          ...(madeSec ? { in: madeSec.id } : {}),
          x: x + newNodes.filter((r) => r.type === "image").length * (W + 40),
          y,
          w: W,
          h: H,
          made: { prompt: text.trim(), model: m.id, kind, params, refs: refIds },
          versions: fresh,
          shown: 0,
        };
        if (madeSec && newNodes.includes(madeSec)) madeSec.h = Math.max(madeSec.h, y - madeSec.y + H + 60);
      }
      const wires: Wire[] = want.map((w, i) => ({ id: uid("wire"), from: refIds[i], to: id!, label: w.role }));
      const recipe = { prompt: text.trim(), model: m.id, kind, params, refs: refIds };
      const body = { kind, model_id: m.id, prompt: text.trim(), params, refs: want.map((w, i) => ({ role: w.role, ...(nodeById(all, newNodes, refIds[i])?.generation ? { generation: nodeById(all, newNodes, refIds[i])!.generation } : { path: files[i] }) })), count: n, price: priceKey(m.id, params) };
      api.commit((st) => {
        const keep = st.wires.filter((w) => w.to !== id);
        const nodes = made
          ? [...st.nodes, ...newNodes, made]
          : [...st.nodes, ...newNodes].map((x) => (x.id === id ? { ...x, made: recipe, versions: [...(x.versions ?? []), ...fresh.map((v) => (text.trim() !== x.made?.prompt ? { ...v, prompt: text.trim() } : v))], shown: start } : x));
        return { nodes, wires: [...keep, ...wires] };
      });
      if (made) (setLink(board, seed.cut, seed.clip, id!), setNodeId(id));
      setShown(start);
      setEditing(false);
      localStorage.setItem("make-model", m.id);
      localStorage.setItem("make-count", String(n));
      const indices = fresh.map((_, i) => start + i);
      const setV = (fn: (v: Version, i: number) => Version) => api.commit((st) => ({ ...st, nodes: st.nodes.map((x) => (x.id === id ? { ...x, versions: (x.versions ?? []).map((v, i) => (indices.includes(i) ? fn(v, i) : v)) } : x)) }));
      try {
        const r = await fetch("/api/generate", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify(body) });
        const d = (await r.json()) as { jobs?: { id: string; kind: "image" | "video" }[]; error?: string; code?: string };
        if (!r.ok || !d.jobs) throw Object.assign(new Error(d.error ?? "Could not start"), { code: d.code });
        const jobs = d.jobs;
        setV((v, i) => {
          const job = jobs[indices.indexOf(i)];
          return job ? { ...v, status: "running", job: { id: job.id, kind: job.kind, started: v.job?.started ?? Date.now() } } : { ...v, status: "error", error: "This version did not start. Nothing was charged for it." };
        });
      } catch (err) {
        if ((err as { code?: string }).code === "key") api.askKey();
        const message = String((err as Error).message ?? err);
        setV((v) => ({ ...v, status: "error", error: message, job: undefined }));
      }
    } catch (err) {
      toast(String((err as Error).message ?? err));
    } finally {
      setBusy(false);
    }
  };
  const paramsState = () => {
    const out: Record<string, string | number | boolean> = {};
    for (const p of m?.params ?? []) if (params[p.name] !== undefined) out[p.name] = params[p.name];
    return out;
  };

  const v: Version | undefined = versions[shown];
  const ready = !!v?.src && !v.status;
  const clip = eng.clip(seed.clip);
  const use = (how: "replace" | "take") => {
    if (!node || !v) return;
    if (!ready) {
      waiting.set(`${node.id}:${shown}`, { cut: seed.cut, clip: seed.clip, how });
      return toast("It goes into the cut when it is done");
    }
    const err = useIn(eng, seed.clip, v.src!, durOf(v.src!, node.made?.params, m), nameOf(node), how);
    toast(err || (how === "take" ? "Added as a take: ↑ and ↓ flip between them" : "In the cut"));
  };
  const progress = (x: Version) => {
    if (x.status === "error") return "Failed";
    const s = (Date.now() - (x.job?.started ?? Date.now())) / 1000;
    return `${Math.min(95, Math.round((s / 120) * 100))}%`;
  };
  const vPrompt = (x?: Version) => x?.prompt ?? node?.made?.prompt ?? "";

  const slot = (which: "start" | "end" | "ref", label: string, f?: Frame, i?: number, off?: boolean) => (
    <div
      key={`${which}${i ?? ""}`}
      className={`mk-slot${f ? " full" : ""}${off ? " off" : ""}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDropSlot(which)}
      title={off ? `${m?.name ?? "This model"} does not take this` : undefined}
    >
      <button className="mk-slot-pic" onClick={() => setPicker(picker?.slot === which && picker.i === i ? null : { slot: which, i })} aria-label={label}>
        {f ? <img src={slotPic(f)} alt="" onLoad={which === "start" ? (e) => setStartAspect(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight)) : undefined} /> : <Ico n="plus" />}
      </button>
      <span className="mk-slot-l">{label}</span>
      {f ? (
        <button className="mk-slot-x" onClick={() => put(which, undefined, i)} title="Take it out" aria-label="Take it out">
          <Ico n="close" />
        </button>
      ) : null}
    </div>
  );

  const form = (
    <div className="mk-form">
      <div className="mk-slots">
        {slot("start", "Start frame", slots.start)}
        {slot("end", "End frame", slots.end, undefined, !roles.includes("end_frame"))}
        {slots.refs.map((f, i) => slot("ref", "Reference", f, i, !refRole))}
        {slots.refs.length < 4 && refRole ? slot("ref", "Reference", undefined) : null}
      </div>
      {picker ? (
        <div className="mk-pick" role="listbox" aria-label="Pictures in this cut">
          {offers.length ? null : <p className="mk-quiet">No stills in this cut yet. Drag one from Media.</p>}
          {offers.map((o, i) => (
            <button key={i} className="mk-pick-i" onClick={() => (put(picker.slot, o.f, picker.i), setPicker(null))} title={o.label}>
              <img src={slotPic(o.f)} alt="" />
            </button>
          ))}
        </div>
      ) : null}
      <textarea ref={promptRef} className="mk-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="What happens in the clip" rows={3} onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && (e.preventDefault(), void generate())} />
      <label className="mk-model">
        <span>Model</span>
        <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model">
          {models.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <div className="mk-chips">
        {chips.map((p) => (
          <Chip key={p.name} p={p} value={params[p.name] ?? shape[p.name] ?? p.default} set={(x) => setParam(p.name, x)} />
        ))}
        <label className="mk-chip" title="How many versions one Generate makes">
          <select value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="Versions">
            {[1, 2, 3, 4].map((k) => (
              <option key={k} value={k}>
                {k === 1 ? "1 version" : `${k} versions`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mk-go">
        {node ? (
          <button className="st-pill ghost" onClick={() => setEditing(false)}>
            Cancel
          </button>
        ) : null}
        <button className="st-pill" disabled={busy || !models.length} onClick={() => void generate()} title="Generate  ⌘↩">
          Generate
        </button>
      </div>
    </div>
  );

  const preview = node ? (
    <div className="mk-asset">
      <div className="mk-big" style={{ aspectRatio: `${node.w} / ${node.h}` }}>
        {ready ? (
          <video key={v!.src} src={fileUrl(v!.src!)} autoPlay loop muted playsInline controls onLoadedMetadata={(e) => durations.set(v!.src!, e.currentTarget.duration)} />
        ) : (
          <>
            {slots.start ? <img src={slotPic(slots.start)} alt="" /> : null}
            <span className="mk-state">{v?.status === "error" ? v.error || "This version failed" : v ? `● ${progress(v)}` : ""}</span>
          </>
        )}
      </div>
      <div className="mk-vers" role="listbox" aria-label="Versions">
        {versions.map((x, i) => {
          const done = !!x.src && !x.status;
          const p: Piece | null = done ? { kind: "clip", film: x.src!, src: x.src!, in: 0, dur: durOf(x.src!, node.made?.params, m), name: `${nameOf(node)} ${i + 1}` } : null;
          return (
            <button key={i} className={`mk-v${i === shown ? " on" : ""}${done ? "" : " wait"}${x.status === "error" ? " err" : ""}`} onClick={() => setShown(i)} title={`Version ${i + 1}${x.prompt ? `: ${x.prompt.slice(0, 60)}` : ""}`} {...(p ? drag(p) : {})}>
              {done ? <img src={thumb(x.src!, 200, 0.5)} alt="" draggable={false} /> : <span>{x.status === "error" ? "Failed" : progress(x)}</span>}
              <i>{i + 1}</i>
            </button>
          );
        })}
      </div>
      {v ? <p className="mk-said">{vPrompt(v)}</p> : null}
      {editing ? null : (
        <div className="mk-acts">
          <button className="st-pill ghost" disabled={busy} onClick={() => void generate(vPrompt(v) || prompt, count)} title="New versions from the same prompt">
            <Ico n="again" />
            Again
          </button>
          <button className="st-pill ghost" onClick={() => (setPrompt(vPrompt(v)), setEditing(true), setTimeout(() => promptRef.current?.focus(), 0))} title="Change the prompt from this version">
            <Ico n="pen" />
            Change
          </button>
          <span className="mk-sp" />
          {clip ? (
            <>
              <button className="st-pill ghost" disabled={!v || v.status === "error"} onClick={() => use("take")} title="Keep it as a take in the clip's slot: ↑ and ↓ flip between them">
                As a take
              </button>
              <button className="st-pill" disabled={!v || v.status === "error"} onClick={() => use("replace")} title={clip.kind === "still" ? "In the still's place, its length kept" : "As a take of this clip"}>
                {ready ? "Use in the cut" : "Use when ready"}
              </button>
            </>
          ) : null}
        </div>
      )}
    </div>
  ) : null;

  const panel = (
    <div className={`mk${full ? " full" : ""}`} role="region" aria-label="Make a clip">
      <div className="mk-head">
        <span className="mk-title">{node ? nameOf(node) : "Make a clip"}</span>
        <span className="mk-sub">{node ? `${versions.length} ${versions.length === 1 ? "version" : "versions"}` : clip ? base(clip.name) : ""}</span>
        <button className="st-ib" onClick={() => setFull(!full)} title={full ? "Back to the panel  Esc" : "Full screen"} aria-label={full ? "Back to the panel" : "Full screen"} aria-pressed={full}>
          <Ico n={full ? "shrink" : "full"} />
        </button>
        <button className="st-ib" onClick={onClose} title="Close" aria-label="Close">
          <Ico n="close" />
        </button>
      </div>
      <div className="mk-body">
        {preview}
        {editing || !node ? form : null}
      </div>
    </div>
  );
  return <div ref={here} className="mk-host">{full && root ? createPortal(panel, root) : panel}</div>;
}

/** The shape of the frame the clip starts from (else the cut's), as the closest shape the model offers. */
function paramsWithShape(m: Model, aspect: number, eng: Engine): Record<string, string | number | boolean> {
  const shapes = m.params?.find((p) => p.name === "aspect_ratio")?.options?.map(String);
  if (!shapes?.length) return {};
  if (shapes.includes("auto")) return { aspect_ratio: "auto" };
  const want = Math.log(aspect || frameAspect(eng));
  const best = shapes.filter((o) => /^\d+:\d+$/.test(o)).sort((p, q) => Math.abs(Math.log(ratio(p)) - want) - Math.abs(Math.log(ratio(q)) - want))[0];
  return best ? { aspect_ratio: best } : {};
}
function frameAspect(eng: Engine) {
  const s = eng.edit.size;
  return s && s[0] > 0 && s[1] > 0 ? s[0] / s[1] : 16 / 9;
}
const nodeById = (a: Node[], b: Node[], id: string) => a.find((n) => n.id === id) ?? b.find((n) => n.id === id);

/** One setting as a small chip: a choice, or on and off. */
function Chip({ p, value, set }: { p: Param; value: unknown; set: (v: string | number | boolean) => void }) {
  const label = p.name.replace(/_secs$/, "").replace(/_/g, " ");
  if (p.type === "boolean")
    return (
      <button className={`mk-chip${value ? " on" : ""}`} onClick={() => set(!value)} aria-pressed={!!value} title={label}>
        {label === "generate audio" ? "Sound" : label.charAt(0).toUpperCase() + label.slice(1)} {value ? "on" : "off"}
      </button>
    );
  const fmt = (o: string | number) => (p.name === "duration_secs" || p.name === "duration" ? `${o} s` : String(o));
  return (
    <label className="mk-chip" title={label.charAt(0).toUpperCase() + label.slice(1)}>
      <select value={value === undefined ? "" : String(value)} onChange={(e) => set(typeof p.options![0] === "number" ? Number(e.target.value) : e.target.value)} aria-label={label}>
        {value === undefined ? <option value="">{label}</option> : null}
        {p.options!.map((o) => (
          <option key={String(o)} value={String(o)}>
            {fmt(o)}
          </option>
        ))}
      </select>
    </label>
  );
}
