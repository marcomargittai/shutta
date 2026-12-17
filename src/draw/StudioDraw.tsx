import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { small } from "../Item";
import { cleanParams, modelOf, priceKey, ratio } from "../make";
import type { Node, Version, Wire } from "../types";
import type { Engine } from "../studio/engine";
import type { MakeApi } from "../studio/Make";
import { fileUrl, uid, type Note } from "../studio/model";
import { DrawSurface, type DoneStroke } from "./Surface";
import { DrawPill, PillIcon, RunN, type Attached, type PoolItem } from "./Pill";
import { DESCRIBE_EVENT, type DescribeOpts } from "./api";
import { inkOn, strokeD, tidy, upload, type Stroke } from "./ink";
import { laneAt, laneY, readDrawing } from "./read";
import { waitForLayer } from "./follow";
import { drawModel, drawModels, useCredits } from "./models";

/**
 * Draw in the Studio (round 5, D): with the Draw tool on (C, or its button), the pen draws on the picture and on the
 * timeline. Strokes drawn close together gather into one annotation (an `edit.notes` entry with `kind: "draw"`:
 * `path` on the picture, `tl` on the timeline). Its pill asks Claude, who gets a picture of the frame and the timeline
 * with the strokes on and a plain reading of what they cover (src/draw/read.ts), or makes a picture of the marked
 * frame that lands on a lane over that stretch (src/draw/follow.ts). Left alone it stays pending; Run all asks about
 * every pending one at once.
 */

type Group = { id?: string; t: number; pic: Stroke[]; tl: Stroke[]; order: ("pic" | "tl")[]; text: string; anchor: { x: number; y: number }; /** opened by openDescribe: the clip it is about, no strokes */ describe?: string };
type File1 = Attached & { path: string };
/** Keys the Studio hands to the pen: Esc keeps the open drawing, ⌘Z takes back its last line, ⌫ deletes it. Each answers whether it did something. */
export type DrawKeys = { esc: () => boolean; undo: () => boolean; del: () => boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frames = (n = 2) => new Promise<void>((r) => { const f = (k: number) => (k ? requestAnimationFrame(() => f(k - 1)) : r()); f(n); }); // prettier-ignore

export function StudioDraw(p: {
  on: boolean;
  eng: Engine | null;
  stage: HTMLElement | null;
  pic: HTMLCanvasElement | null;
  tl: HTMLCanvasElement | null;
  board: string;
  cut: string;
  api?: MakeApi;
  onAsk?: (text: string, files?: string[]) => void;
  toast: (s: string) => void;
  onLeave: () => void;
  keys?: React.MutableRefObject<DrawKeys | null>;
}) {
  const { on, eng } = p;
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
  const pending = (eng?.edit.notes ?? []).filter((n) => n.kind === "draw" && n.status === "pending");

  // the drawings follow the timeline's scroll and zoom and the picture's: drawn again each frame while drawing
  useEffect(() => {
    if (!on && !g) return;
    let raf = 0;
    const loop = () => (tick((x) => x + 1), (raf = requestAnimationFrame(loop)));
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [on, !!g]); // eslint-disable-line react-hooks/exhaustive-deps
  // leaving the tool keeps what was drawn (a describe pill, opened without the pen, stays)
  useEffect(() => {
    if (!on && gRef.current && !gRef.current.describe) later();
  }, [on]); // eslint-disable-line react-hooks/exhaustive-deps

  const toNote = (x: Group): Note => {
    const lastPic = x.pic[x.pic.length - 1];
    const n: Note = { id: x.id ?? `n${uid()}`, t: +x.t.toFixed(3), text: x.text.trim() || "See the drawing", by: "you", at: Date.now(), kind: "draw", status: "pending" };
    if (lastPic) (n.x = lastPic[lastPic.length - 2]), (n.y = lastPic[lastPic.length - 1]);
    if (x.pic.length) n.path = x.pic;
    if (x.tl.length) n.tl = x.tl;
    return n;
  };
  /** Write the drawing into the edit as a pending annotation (new, or over its earlier self): one undoable step. */
  const keep = (x: Group) => {
    if (!eng || x.describe || (!x.pic.length && !x.tl.length)) return null;
    const n = toNote(x);
    const had = eng.edit.notes?.find((k) => k.id === n.id);
    if (had && JSON.stringify({ ...had, at: 0 }) === JSON.stringify({ ...n, at: 0 })) return had;
    eng.label = had ? `Drawing at ${eng.fmt(n.t)} changed` : `Drawing at ${eng.fmt(n.t)}`;
    eng.change(() => {
      const list = (eng.edit.notes ??= []);
      const i = list.findIndex((k) => k.id === n.id);
      if (i >= 0) {
        const { path, tl, x: px, y: py, ...rest } = list[i];
        void path, void tl, void px, void py;
        list[i] = { ...rest, ...n };
      } else list.push(n);
    });
    return n;
  };
  const later = () => {
    const x = gRef.current;
    setG(null);
    setFiles([]);
    if (!x) return;
    // round 9: a drawing with no words is not kept as an annotation (an earlier kept self goes too)
    if (!x.text.trim()) {
      if (x.id && eng?.edit.notes?.some((k) => k.id === x.id)) remove(x.id);
      return;
    }
    const n = keep(x);
    if (n) last.current = { id: n.id, at: Date.now() };
  };
  /** Delete a drawing (one undoable step in the cut). */
  const remove = (id?: string) => {
    if (!eng || !id) return;
    if (eng.edit.notes?.some((k) => k.id === id)) {
      eng.label = "Drawing deleted";
      eng.change(() => {
        eng.edit.notes = (eng.edit.notes ?? []).filter((k) => k.id !== id);
      });
    }
    if (gRef.current?.id === id) (setG(null), setFiles([]));
    if (last.current?.id === id) last.current = null;
    setHov(null);
  };
  const undoStroke = () => {
    const x = gRef.current;
    if (!x || !x.order.length) return false;
    const zone = x.order[x.order.length - 1];
    setG({ ...x, [zone]: x[zone].slice(0, -1), order: x.order.slice(0, -1) });
    return true;
  };
  if (p.keys)
    p.keys.current = {
      esc: () => {
        if (gRef.current) return later(), true;
        return false;
      },
      undo: undoStroke,
      del: () => {
        const id = gRef.current ? gRef.current.id : (hov ?? undefined);
        if (!id && gRef.current) return (setG(null), setFiles([]), true);
        if (!id) return false;
        remove(id);
        return true;
      },
    };

  const groupOf = (n: Note): Group => {
    const s = n.path?.[n.path.length - 1];
    const r = p.stage?.getBoundingClientRect();
    const tlLast = n.tl?.[n.tl.length - 1];
    const cv = p.tl?.getBoundingClientRect();
    const anchor = s && r ? { x: r.left + s[s.length - 2] * r.width, y: r.top + s[s.length - 1] * r.height } : tlLast && cv && eng ? { x: cv.left + eng.X(tlLast[tlLast.length - 2]), y: cv.top + laneY(eng, tlLast[tlLast.length - 1]) } : { x: innerWidth / 2, y: innerHeight / 2 };
    return { id: n.id, t: n.t, pic: n.path ?? [], tl: n.tl ?? [], order: [...(n.path ?? []).map(() => "pic" as const), ...(n.tl ?? []).map(() => "tl" as const)], text: n.text === "See the drawing" ? "" : n.text, anchor };
  };

  const onStroke = (s: DoneStroke) => {
    if (!eng) return;
    const r = s.rect;
    let stroke: Stroke = [];
    if (s.zone === "pic") for (let i = 0; i + 1 < s.pts.length; i += 2) stroke.push(Math.min(1, Math.max(0, (s.pts[i] - r.left) / r.width)), Math.min(1, Math.max(0, (s.pts[i + 1] - r.top) / r.height)));
    else for (let i = 0; i + 1 < s.pts.length; i += 2) stroke.push(Math.max(0, eng.T(s.pts[i] - r.left)), laneAt(eng, s.pts[i + 1] - r.top));
    stroke = tidy(stroke, 4);
    const anchor = { x: s.pts[s.pts.length - 2], y: s.pts[s.pts.length - 1] };
    let x = gRef.current;
    if (x && !s.shift && x.text.trim() && (x.pic.length || x.tl.length)) {
      // it has words: it stays pending and this line starts a new drawing
      later();
      x = null;
    }
    const zone = s.zone === "pic" ? "pic" : "tl";
    if (x && !s.shift) x = { id: x.id, t: eng.head, pic: [], tl: [], order: [], text: x.text, anchor }; // no words yet: the new line replaces it
    if (x?.describe) x = { ...x, describe: undefined, t: eng.head };
    if (!x) {
      // Shift joins the drawing drawn last
      const back = s.shift && last.current ? eng.edit.notes?.find((n) => n.id === last.current!.id && n.status === "pending") : undefined;
      eng.pause();
      x = back ? groupOf(back) : { t: eng.head, pic: [], tl: [], order: [], text: "", anchor };
    }
    const next: Group = { ...x, [zone]: [...x[zone], stroke], order: [...x.order, zone], anchor };
    // a drawing that starts on the timeline is about the time it marks there
    if (!x.pic.length && !x.tl.length && zone === "tl") next.t = Math.max(0, Math.min(...stroke.filter((_, i) => i % 2 === 0)));
    setG(next);
  };
  /** The frame at t with the drawing on, and the timeline under it with its strokes, as one PNG in the board's media. */
  const snapshot = async (n: Note, marked = true) => {
    if (!eng || !p.pic) throw new Error("The picture is not ready");
    if (Math.abs(eng.head - n.t) > 0.5 / eng.fps) {
      eng.seek(n.t);
      await sleep(350);
    }
    eng.dirty();
    await frames(2);
    const src = p.pic;
    const W = 1280,
      H = Math.round((W * (src.height || 9)) / (src.width || 16));
    const tlc = marked && n.tl?.length ? p.tl : null;
    const TH = tlc ? Math.min(420, Math.round((tlc.height * W) / Math.max(1, tlc.width))) : 0;
    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H + TH;
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H + TH);
    ctx.drawImage(src, 0, 0, W, H);
    if (marked && n.path?.length) inkOn(ctx, n.path, (x, y) => [x * W, y * H], 6);
    if (tlc) {
      const k = W / Math.max(1, tlc.width);
      const dpr = tlc.width / Math.max(1, tlc.getBoundingClientRect().width);
      ctx.drawImage(tlc, 0, H, W, TH);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, H, W, TH);
      ctx.clip();
      inkOn(ctx, n.tl!, (t, l) => [eng.X(t) * dpr * k, H + laneY(eng, l) * dpr * k], 4);
      ctx.restore();
    }
    return upload(p.board, "draw", cv);
  };

  const ask = async (notes: Note[]) => {
    if (!eng || !p.onAsk || !notes.length) return p.onAsk ? undefined : p.toast("Claude is not here (open the app on this Mac)");
    setBusy("Reading the drawing");
    try {
      const pics: string[] = [];
      const parts: string[] = [];
      for (const [i, n] of notes.entries()) {
        const shot = await snapshot(n).catch(() => "");
        if (shot) pics.push(shot);
        // the frame alone: what a made picture starts from
        const clean = n.path?.length ? await snapshot(n, false).catch(() => "") : "";
        const r = readDrawing(eng, n, p.api?.nodes);
        const heard = r.sound
          ? `\n- SOUND CHANGE: it is on the sound lane${r.sound.lanes.length > 1 ? "s" : ""} ${r.sound.lanes.map((l) => `"${l.name}" (id ${l.id})`).join(", ")}, ${r.sound.from.toFixed(2)} to ${r.sound.to.toFixed(2)} s${r.sound.clips.length ? `, over the sound clip${r.sound.clips.length > 1 ? "s" : ""} ${r.sound.clips.map((c) => `"${c.name}" (id ${c.id}, ${c.start.toFixed(2)} to ${(c.start + c.dur).toFixed(2)} s)`).join(", ")}` : ", where nothing plays"}. Do sound operations: gain (set gainDb, or track gainDb), a fade (set fadeIn, fadeOut), cut or trim or split, move, mute or solo a lane, take one sound out of a clip (sounds), or make a new sound for that stretch (a sound block, then add it on that lane). Pick what the user wrote or the marks suggest.${r.sound.only ? "" : " It also touches the picture."}`
          : "";
        parts.push(
          `${notes.length > 1 ? `${i + 1}. ` : ""}Drawing ${n.id} at ${n.t.toFixed(2)} s${n.text && n.text !== "See the drawing" ? `, the user wrote: "${n.text}"` : ", with no words (read the drawing)"}.\n${r.lines.map((l) => `- ${l}`).join("\n")}${heard}\n- The stretch it is about: ${r.stretch[0].toFixed(2)} to ${r.stretch[1].toFixed(2)} s.${shot ? `\n- Picture of the frame with the drawing in red${n.tl?.length ? ", the timeline under it with its strokes" : ""}: ${shot} (read it).` : ""}${clean ? `\n- The same frame without the drawing (use it as "frame" when you make a picture): ${clean}.` : ""}`,
        );
      }
      const refs = files.length ? `\n\nThe user attached ${files.length === 1 ? "a reference" : `${files.length} references`} (use ${files.length === 1 ? "it" : "them"} as ${files.length === 1 ? "a reference" : "references"} for what you make or change): ${files.map((f) => f.path).join(", ")}.` : "";
      const text = `The user drew on the cut with the Draw tool (red strokes) and wants it changed.\n\n${parts.join("\n\n")}${refs}\n\nAct on it: change the cut with "studio" ops (a transition, a cut or trim, a look or grade, text, captions, ...). For a change to what is in the picture, answer with a "make" of one picture (kind image) and "layer": {"cut": "${p.cut}", "at": <start s>, "dur": <seconds>, "frame": "<the frame without the drawing>", "note": "<drawing id>"}: it is made from that frame and lands on a lane above the main line over that stretch. Then resolve each drawing with note-done and a short reply.`;
      p.onAsk(text, [...pics, ...files.map((f) => f.path)]);
      eng.label = notes.length > 1 ? `Asked Claude about ${notes.length} drawings` : "Asked Claude about a drawing";
      eng.change(() => {
        for (const k of eng.edit.notes ?? []) if (notes.some((n) => n.id === k.id)) delete k.status;
      });
      setG(null);
      setFiles([]);
    } catch (err) {
      p.toast(String((err as Error).message ?? err));
    } finally {
      setBusy(undefined);
    }
  };
  /** The wand's pill (openDescribe): no strokes, the words are about one clip. */
  const askDescribe = async (x: Group) => {
    if (!eng || !p.onAsk) return p.toast("Claude is not here (open the app on this Mac)");
    const c = eng.edit.clips.find((k) => k.id === x.describe);
    if (!c) return p.toast("That clip is gone");
    setBusy("Reading the clip");
    try {
      const isSound = c.kind === "audio";
      const shot = isSound ? "" : await snapshot({ id: "d", t: x.t, text: "", by: "you", at: 0 } as Note, false).catch(() => "");
      const refs = files.length ? `\n\nThe user attached ${files.length === 1 ? "a reference" : `${files.length} references`} (use as reference${files.length === 1 ? "" : "s"}): ${files.map((f) => f.path).join(", ")}.` : "";
      const text = `The user pointed at one clip of the cut with the wand and wants it changed.\n\n- The clip: "${c.name}" (id ${c.id}), a ${isSound ? "sound clip" : c.kind === "still" ? "still" : c.kind === "text" ? "text card" : "clip"}, ${c.start.toFixed(2)} to ${(c.start + c.dur).toFixed(2)} s on the cut (${eng.fmt(c.start)}). The user wrote: "${x.text.trim() || "(nothing: read the clip and improve it)"}".${shot ? `\n- Picture of the frame at ${x.t.toFixed(2)} s: ${shot} (read it; use it as "frame" when you make a picture).` : ""}${refs}\n\nAct on it: ${isSound ? "do sound operations (gain, fades, cut, trim, split, isolate with sounds, or make a new sound)" : `change the cut with "studio" ops, or for a change to what is in the picture answer with a "make" of one picture (kind image) and "layer": {"cut": "${p.cut}", "at": ${c.start.toFixed(2)}, "dur": ${c.dur.toFixed(2)}, "frame": "<the frame picture>"}`}. Say in a sentence what you did.`;
      p.onAsk(text, [...(shot ? [shot] : []), ...files.map((f) => f.path)]);
      setG(null);
      setFiles([]);
    } catch (err) {
      p.toast(String((err as Error).message ?? err));
    } finally {
      setBusy(undefined);
    }
  };
  const askOpen = () => {
    const x = gRef.current;
    if (!x) return;
    if (x.describe) return void askDescribe(x);
    const n = keep(x);
    if (n) void ask([n]);
  };
  /** Make a sound where the drawing marks empty space on a sound lane. */
  const makeSound = async () => {
    const x = gRef.current;
    if (!x || !eng) return;
    const r = readDrawing(eng, { t: x.t, path: x.pic, tl: x.tl }, p.api?.nodes);
    const at = r.sound;
    const words = x.text.trim();
    if (!at || !words) return;
    keep(x);
    setBusy("Making the sound");
    try {
      const quoted = words.match(/^["“](.+)["”]$/)?.[1];
      const say = quoted ? "voice" : /\b(music|song|score|beat|melody|piano|drums)\b/i.test(words) ? "music" : "effect";
      const secs = Math.max(1, Math.min(say === "music" ? 30 : 22, +(at.to - at.from).toFixed(1)));
      const res = await fetch(`/api/make-sound?board=${encodeURIComponent(p.board)}`, { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ kind: say, text: quoted ?? words, ...(say === "voice" ? {} : { seconds: secs }) }) });
      const d = (await res.json().catch(() => ({}))) as { src?: string; error?: string };
      if (!res.ok || !d.src) throw new Error(d.error ?? "Could not make the sound");
      const dur = await new Promise<number>((ok) => {
        const a = new Audio();
        a.preload = "metadata";
        a.onloadedmetadata = () => ok(Number.isFinite(a.duration) ? a.duration : secs);
        a.onerror = () => ok(secs);
        a.src = fileUrl(d.src!);
      });
      eng.dropPiece({ kind: "stem", film: d.src, src: d.src, in: 0, dur, name: words.slice(0, 40) }, at.track, at.from);
      eng.label = "Made a sound from a drawing";
      eng.change(() => {
        const k = eng.edit.notes?.find((z) => z.id === x.id);
        if (k) delete k.status;
      });
      setG(null);
      setFiles([]);
    } catch (err) {
      p.toast(String((err as Error).message ?? err));
    } finally {
      setBusy(undefined);
    }
  };
  const runAll = () => {
    const x = gRef.current;
    const n = x ? keep(x) : null;
    const all = [...(eng?.edit.notes ?? []).filter((k) => k.kind === "draw" && k.status === "pending" && k.id !== n?.id), ...(n ? [n] : [])].sort((a, b) => a.t - b.t);
    void ask(all);
  };

  /** Make: a picture of the marked frame with the chosen model, landing over the stretch as a still on its own lane. */
  const make = async () => {
    const x = gRef.current;
    const api = p.api;
    if (!x || !eng) return;
    if (!api) return p.toast("Make needs the board (it keeps the versions)");
    if (!api.key) return api.askKey();
    const m = modelOf(model);
    if (!m) return p.toast("No picture model takes a picture in on this key");
    const n = keep(x);
    if (!n) return;
    setBusy("Taking the frame");
    try {
      const clean = await snapshot(n, false);
      const marked = n.path?.length ? await snapshot({ ...n, tl: [] }) : "";
      const r = readDrawing(eng, n, p.api?.nodes);
      const role = (m.refs ?? []).find((k) => /image/.test(k)) ?? "images";
      const many = role !== "image";
      const aspect = (p.pic?.width || 16) / (p.pic?.height || 9);
      const shapes = m.params?.find((k) => k.name === "aspect_ratio")?.options?.map(String) ?? [];
      const params = cleanParams(m.id, shapes.includes("auto") ? { aspect_ratio: "auto" } : shapes.length ? { aspect_ratio: shapes.filter((o) => /^\d+:\d+$/.test(o)).sort((a, b) => Math.abs(Math.log(ratio(a) / aspect)) - Math.abs(Math.log(ratio(b) / aspect)))[0] } : {});
      const box = n.path?.length ? r.lines[0] : "";
      const prompt = `${x.text.trim()}. Keep the rest of the picture exactly as it is.${marked && many ? " The second picture marks in red where to change it; leave the red marks out of the result." : box ? ` Where: ${box.replace(/^On the picture at [^ ]+ s it /, "").replace(/ Showing there:.*$/, "")}` : ""}`;
      const page = api.page;
      const film = api.nodes.find((k) => k.id === p.cut.split("~")[0]);
      const section = film?.in ? api.nodes.find((k) => k.id === film.in && k.type === "section") : undefined;
      const onPage = api.nodes.filter((k) => k.page === page);
      const H = 180,
        W = Math.round(H * aspect);
      const bx = section ? section.x + section.w + 60 : onPage.length ? Math.max(...onPage.map((k) => k.x + k.w)) + 120 : 0;
      const by = section ? section.y : onPage.length ? Math.min(...onPage.map((k) => k.y)) : 0;
      const ref: Node = { id: `frame-${crypto.randomUUID().slice(0, 8)}`, type: "image", page, x: bx, y: by, w: W, h: H, src: marked && many ? marked : clean };
      const id = `pic-${crypto.randomUUID().slice(0, 8)}`;
      const now = Date.now();
      const made: Node = { id, type: "image", page, x: bx + W + 40, y: by, w: W, h: H, made: { prompt, model: m.id, kind: "image", params, refs: [ref.id] }, versions: [{ status: "queued", job: { id: "", kind: "image", started: now } }], shown: 0 };
      const wires: Wire[] = [{ id: `wire-${crypto.randomUUID().slice(0, 8)}`, from: ref.id, to: id, label: role }];
      api.commit((s) => ({ nodes: [...s.nodes, ref, made], wires: [...s.wires, ...wires] }));
      waitForLayer(id, p.board, { cut: p.cut, at: r.stretch[0], dur: r.stretch[1] - r.stretch[0], note: n.id, name: x.text.trim().slice(0, 40) || "Drawn change" });
      const setV = (fn: (v: Version) => Version) => api.commit((s) => ({ ...s, nodes: s.nodes.map((k) => (k.id === id ? { ...k, versions: (k.versions ?? []).map(fn) } : k)) }));
      setBusy("Sending");
      const refs = [{ role, path: clean }, ...(marked && many ? [{ role, path: marked }] : [])];
      const res = await fetch("/api/generate", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ kind: "image", model_id: m.id, prompt, params, refs, count: 1, price: priceKey(m.id, params) }) });
      const d = (await res.json().catch(() => ({}))) as { jobs?: { id: string; kind: "image" | "video" }[]; error?: string; code?: string };
      if (!res.ok || !d.jobs?.length) {
        if (d.code === "key") api.askKey();
        setV((v) => ({ ...v, status: "error", error: d.error ?? "Could not start", job: undefined }));
        throw new Error(d.error ?? "Could not start");
      }
      const job = d.jobs[0];
      setV((v) => ({ ...v, status: "running", job: { id: job.id, kind: job.kind, started: v.job?.started ?? now } }));
      eng.label = "Making a picture from a drawing";
      eng.change(() => {
        const k = eng.edit.notes?.find((z) => z.id === n.id);
        if (k) delete k.status;
      });
      p.toast(`Making it with ${m.name}. It lands on a lane over ${eng.fmt(r.stretch[0])} to ${eng.fmt(r.stretch[1])}`);
      setG(null);
      setFiles([]);
    } catch (err) {
      p.toast(String((err as Error).message ?? err));
    } finally {
      setBusy(undefined);
    }
  };

  const attach = (list: File[]) => {
    for (const f of list)
      void fetch(`/api/upload?path=${encodeURIComponent(`media/${p.board}/chat`)}&name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "x-film-board": "1" }, body: f })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d: { path: string }) => setFiles((x) => [...x, { key: d.path, path: d.path, name: f.name, thumb: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined }]))
        .catch(() => p.toast(`Could not attach ${f.name}`));
  };
  /** Pictures and clips of the board (the Studio's Media works from the same nodes) to attach as references. */
  const pool = (): PoolItem[] =>
    (p.api?.nodes ?? [])
      .filter((n) => (n.type === "image" || n.type === "video") && n.src)
      .slice(0, 60)
      .map((n) => ({ id: n.id, src: n.src!, name: n.name ?? n.caption?.split("\n")[0] ?? n.id, thumb: small(n.src!, 120, n.type === "video" ? 0.5 : undefined), kind: n.type as "image" | "video" }));

  // openDescribe: the pill for a clip, no pen
  useEffect(() => {
    const open = (ev: Event) => {
      const o = (ev as CustomEvent<DescribeOpts>).detail;
      if (!o || !("clip" in o.target) || !eng) return;
      const c = eng.edit.clips.find((k) => k.id === (o.target as { clip: string }).clip);
      if (!c) return;
      if (gRef.current) later();
      const cv = p.tl?.getBoundingClientRect();
      const t = o.t ?? Math.min(Math.max(eng.head, c.start), c.start + c.dur);
      setG({ t, pic: [], tl: [], order: [], text: "", anchor: o.anchor ?? (cv ? { x: cv.left + eng.X(c.start), y: cv.top } : { x: innerWidth / 2, y: innerHeight / 2 }), describe: c.id });
    };
    window.addEventListener(DESCRIBE_EVENT, open);
    return () => window.removeEventListener(DESCRIBE_EVENT, open);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  if (!eng) return null;
  // what to draw: the open drawing, and the pending ones (on the picture only at their own moment)
  const sr = p.stage?.getBoundingClientRect();
  const cr = p.tl?.getBoundingClientRect();
  const near = (t: number) => Math.abs(t - eng.head) < 0.6 / eng.fps;
  const shown: { key: string; pic: Stroke[]; tl: Stroke[]; t: number; open: boolean; note?: Note }[] = [
    ...(on ? pending.filter((n) => n.id !== g?.id).map((n) => ({ key: n.id, pic: n.path ?? [], tl: n.tl ?? [], t: n.t, open: false, note: n })) : []),
    ...(g ? [{ key: "open", pic: g.pic, tl: g.tl, t: g.t, open: true }] : []),
  ];
  const picPath = (s: Stroke) => (sr ? strokeD(s, sr.left, sr.top, sr.width, sr.height) : "");
  const tlPath = (s: Stroke) => {
    if (!cr) return "";
    const pts: number[] = [];
    for (let i = 0; i + 1 < s.length; i += 2) pts.push(cr.left + eng.X(s[i]), cr.top + laneY(eng, s[i + 1]));
    return strokeD(pts);
  };
  const reading = g && !g.describe ? readDrawing(eng, { t: g.t, path: g.pic, tl: g.tl }, p.api?.nodes) : null;
  const dClip = g?.describe ? eng.edit.clips.find((k) => k.id === g.describe) : undefined;
  const soundOnly = !!reading?.sound?.only && reading.sound.empty && !g?.pic.length;
  const total = new Set([...(on ? pending.map((n) => n.id) : []), ...(g && !g.describe && g.order.length ? [g.id ?? "open"] : [])]).size;
  const pill = g ? (
    <DrawPill
      at={g.anchor}
      text={g.text}
      setText={(text) => setG((x) => (x ? { ...x, text } : x))}
      what={dClip ? `"${dClip.name}"` : reading?.short}
      strokes={g.order.length}
      onUndo={() => void undoStroke()}
      onDelete={g.order.length || g.id ? () => (g.id ? remove(g.id) : (setG(null), setFiles([]))) : undefined}
      onRun={p.onAsk ? askOpen : undefined}
      onMake={soundOnly ? () => void makeSound() : p.api && drawModels().length && g.pic.length + g.tl.length ? () => void make() : undefined}
      makeKind={soundOnly ? "sound" : "picture"}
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
      <DrawSurface
        on={on}
        zones={() => [
          { id: "pic", el: p.stage },
          { id: "tl", el: p.tl },
        ]}
        onStroke={onStroke}
      >
        <svg className="dw-ink" aria-hidden="true">
          {cr ? (
            <defs>
              <clipPath id="dw-tl-clip" clipPathUnits="userSpaceOnUse">
                {/* the lanes, not their names on the left */}
                <rect x={cr.left + 64} y={cr.top} width={Math.max(0, cr.width - 64)} height={cr.height} />
              </clipPath>
            </defs>
          ) : null}
          {shown.map((d) => (
            <g key={d.key} className={d.open ? "open" : "pending"}>
              {d.open || near(d.t)
                ? d.pic.map((s, i) => (
                    <g key={`p${i}`}>
                      <path d={picPath(s)} className="under" />
                      <path d={picPath(s)} />
                      {d.open ? null : <path d={picPath(s)} className="hit" onPointerEnter={() => hover(d.key)} onPointerLeave={() => hover(null)} />}
                    </g>
                  ))
                : null}
              {cr ? (
                <g clipPath="url(#dw-tl-clip)">
                  {d.tl.map((s, i) => (
                    <g key={`t${i}`}>
                      <path d={tlPath(s)} className="under" />
                      <path d={tlPath(s)} />
                      {d.open ? null : <path d={tlPath(s)} className="hit" onPointerEnter={() => hover(d.key)} onPointerLeave={() => hover(null)} />}
                    </g>
                  ))}
                </g>
              ) : null}
            </g>
          ))}
        </svg>
        {/* pending drawings: a numbered pin at their last stroke (click opens their pill again), × when hovered */}
        {shown
          .filter((d) => !d.open && d.note)
          .map((d, i) => {
            const n = d.note!;
            const s = n.tl?.[n.tl.length - 1];
            const at = n.path?.length && near(n.t) && sr ? { x: sr.left + (n.x ?? 0.5) * sr.width, y: sr.top + (n.y ?? 0.5) * sr.height } : s && cr ? { x: cr.left + eng.X(s[s.length - 2]), y: cr.top + laneY(eng, s[s.length - 1]) } : null;
            if (!at) return null;
            return (
              <span key={n.id} className={`dw-pinwrap${hov === n.id ? " hov" : ""}`} data-draw-ui="" style={{ left: at.x, top: at.y }} onPointerEnter={() => hover(n.id)} onPointerLeave={() => hover(null)}>
                <button
                  className="dw-pin"
                  data-tip={n.text}
                  aria-label={`Drawing: ${n.text}`}
                  onClick={() => {
                    if (gRef.current) later();
                    eng.pause();
                    if (n.path?.length) eng.seek(n.t);
                    setG(groupOf(n));
                  }}
                >
                  {i + 1}
                </button>
                <button className="dw-del" data-tip="Delete this drawing  ⌫" aria-label="Delete this drawing" onClick={() => remove(n.id)}>
                  <PillIcon k="close" />
                </button>
              </span>
            );
          })}
        {on && total > 1 && p.onAsk ? <RunN n={total} onRun={runAll} busy={busy} /> : null}
      </DrawSurface>
      {/* round 9: always in the body, pen or not: moving it between parents remounted it (its bar animation ran twice) */}
      {pill ? createPortal(pill, document.body) : null}
    </>
  );
}
