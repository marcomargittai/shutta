import { useEffect, useMemo, useRef, useState } from "react";
import { cleanParams, DEFAULT_MODEL, modelOf, priceKey } from "../make";
import { waitForLayer } from "../draw/follow";
import { fileUrl } from "./model";
import { sizeOf } from "./render";
import { Pop } from "../Pop";
import type { Engine } from "./engine";
import type { MakeApi } from "./Make";
import type { Node, Version } from "../types";

/**
 * The lane pill (after HyperFrames): a double-click on empty lane space opens a small prompt right there. Its kind
 * chips decide what is made: Picture and Clip on the board's default models (a made node on the board, like a
 * drawing's Make; the finished version lands on that lane at that time, src/draw/follow.ts), Sound through
 * `/api/make-sound` (an effect, music when the words ask for it, speech for words in quotes), Text a text card at once.
 */
export type LaneAt = { t: number; track: number; x: number; y: number; /** the kind picked first (the + at the main line's end) */ kind?: "picture" | "clip" | "sound" | "text" };
type Kind = "picture" | "clip" | "sound" | "text";
const KINDS: [Kind, string][] = [
  ["picture", "Picture"],
  ["clip", "Clip"],
  ["sound", "Sound"],
  ["text", "Text"],
];

export function LanePill({ at, eng, api, board, cut, toast, onClose }: { at: LaneAt; eng: Engine; api?: MakeApi; board: string; cut: string; toast: (t: string) => void; onClose: () => void }) {
  const lane = eng.edit.tracks[at.track];
  const [kind, setKind] = useState<Kind>(at.kind ?? (lane?.kind === "audio" ? "sound" : "picture"));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // the timeline takes focus back on the double-click's mouse up: focus the field just after it
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => field.current?.focus(), 40);
    return () => clearTimeout(t);
  }, []);
  // it opens above the point (the lanes under it stay in view)
  const rect = useMemo(() => new DOMRect(at.x - 24, at.y - 8, 0, 0), [at]);
  const can = !!text.trim() && !busy && (kind === "text" || kind === "sound" || !!api);

  /** A made picture or clip: a node on the board (it keeps the versions) whose versions land on this lane. */
  const made = async (k: "image" | "video") => {
    if (!api) return toast("Making pictures needs the board");
    if (!api.key) return api.askKey();
    const m = modelOf(DEFAULT_MODEL[k]);
    if (!m) return toast(`No ${k === "image" ? "picture" : "clip"} model on this key`);
    const [W0, H0] = sizeOf(eng.edit);
    const aspect = W0 / H0;
    const shapes = m.params?.find((p) => p.name === "aspect_ratio")?.options?.map(String).filter((o) => /^\d+:\d+$/.test(o)) ?? [];
    const ratio = (s: string) => Number(s.split(":")[0]) / Number(s.split(":")[1]);
    const durs = (m.params?.find((p) => p.name === "duration")?.options ?? []).map(Number).filter((n) => n > 0).sort((a, b) => a - b);
    const secs = k === "video" ? (durs.find((d) => d >= 3) ?? durs[0] ?? 5) : 3;
    const params = cleanParams(m.id, {
      ...(shapes.length ? { aspect_ratio: shapes.sort((a, b) => Math.abs(Math.log(ratio(a) / aspect)) - Math.abs(Math.log(ratio(b) / aspect)))[0] } : {}),
      ...(k === "video" && durs.length ? { duration: secs } : {}),
    });
    const prompt = text.trim();
    const page = api.page;
    const film = api.nodes.find((n) => n.id === cut.split("~")[0]);
    const section = film?.in ? api.nodes.find((n) => n.id === film.in && n.type === "section") : undefined;
    const onPage = api.nodes.filter((n) => n.page === page);
    const H = 180;
    const W = Math.round(H * aspect);
    const x = section ? section.x + section.w + 60 : onPage.length ? Math.max(...onPage.map((n) => n.x + n.w)) + 120 : 0;
    const y = section ? section.y : onPage.length ? Math.min(...onPage.map((n) => n.y)) : 0;
    const id = `${k === "image" ? "pic" : "clip"}-${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const node: Node = { id, type: k, page, x, y, w: W, h: H, made: { prompt, model: m.id, kind: k, params, refs: [] }, versions: [{ status: "queued", job: { id: "", kind: k, started: now } }], shown: 0 };
    api.commit((s) => ({ ...s, nodes: [...s.nodes, node] }));
    waitForLayer(id, board, { cut, at: at.t, dur: secs, track: lane?.kind === "video" ? lane.id : undefined, kind: k === "video" ? "video" : "still", name: prompt.slice(0, 40) });
    const setV = (fn: (v: Version) => Version) => api.commit((s) => ({ ...s, nodes: s.nodes.map((n) => (n.id === id ? { ...n, versions: (n.versions ?? []).map(fn) } : n)) }));
    const r = await fetch("/api/generate", { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ kind: k, model_id: m.id, prompt, params, refs: [], count: 1, price: priceKey(m.id, params) }) });
    const d = (await r.json().catch(() => ({}))) as { jobs?: { id: string; kind: "image" | "video" }[]; error?: string; code?: string };
    if (!r.ok || !d.jobs?.length) {
      if (d.code === "key") api.askKey();
      setV((v) => ({ ...v, status: "error", error: d.error ?? "Could not start", job: undefined }));
      throw new Error(d.error ?? "Could not start");
    }
    const job = d.jobs[0];
    setV((v) => ({ ...v, status: "running", job: { id: job.id, kind: job.kind, started: v.job?.started ?? now } }));
    toast(`Making it with ${m.name}. It lands at ${eng.fmt(at.t)}`);
  };

  const sound = async () => {
    const words = text.trim();
    const quoted = words.match(/^["“](.+)["”]$/)?.[1];
    const say = quoted ? "voice" : /\b(music|song|score|beat|melody|piano|drums)\b/i.test(words) ? "music" : "effect";
    const r = await fetch(`/api/make-sound?board=${encodeURIComponent(board)}`, { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ kind: say, text: quoted ?? words, ...(say === "voice" ? {} : { seconds: say === "music" ? 20 : 4 }) }) });
    const d = (await r.json().catch(() => ({}))) as { src?: string; error?: string };
    if (!r.ok || !d.src) throw new Error(d.error ?? "Could not make the sound");
    const dur = await new Promise<number>((ok) => {
      const a = new Audio();
      a.preload = "metadata";
      a.onloadedmetadata = () => ok(Number.isFinite(a.duration) ? a.duration : 4);
      a.onerror = () => ok(4);
      a.src = fileUrl(d.src!);
    });
    eng.dropPiece({ kind: "stem", film: d.src, src: d.src, in: 0, dur, name: words.slice(0, 40) }, at.track, at.t);
  };

  const go = async () => {
    if (!can) return;
    if (kind === "text") {
      eng.addTextAt(text.trim(), at.t, at.track);
      return onClose();
    }
    setBusy(true);
    try {
      if (kind === "sound") await sound();
      else await made(kind === "picture" ? "image" : "video");
      onClose();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Pop at={rect} side="above" onClose={onClose} className="lm-pill">
      <div className="lm-kinds" role="radiogroup" aria-label="What to make">
        {KINDS.map(([k, name]) => (
          <button key={k} role="radio" aria-checked={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>
            {name}
          </button>
        ))}
        <span className="lm-at">{eng.fmt(at.t)}</span>
      </div>
      <div className="lm-row">
        <input
          ref={field}
          value={text}
          aria-label="What to make"
          placeholder={kind === "text" ? "The words on screen" : kind === "sound" ? "What it sounds like" : kind === "clip" ? "Describe the clip" : "Describe the picture"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") (e.preventDefault(), void go());
          }}
        />
        <button className={`lm-go${can ? " ready" : ""}`} disabled={!can} onClick={() => void go()} aria-label={kind === "text" ? "Add" : "Make"} data-tip={kind === "text" ? "Add  ↩" : "Make  ↩"}>
          {busy ? <span className="cp-dot" /> : "↑"}
        </button>
      </div>
    </Pop>
  );
}
