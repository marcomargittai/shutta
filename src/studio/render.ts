/**
 * Exporting a cut. A cut with only plain shots and sound goes to ffmpeg (/api/studio-export). One with anything the
 * picture engine draws (colour, effects, code layers, frame moves, text, speed, transitions) is drawn here frame by
 * frame with the same engine as the viewer (gl.ts + scene.ts), on the full-quality films, and the server mixes the
 * sound under it (/api/studio-render): what you saw is what you get.
 */
import { breakdown, fastUrl } from "./media";
import { fileUrl, FPS, mainOf, type Edit } from "./model";
import { loadFont, Picture, textCanvas, type Layer } from "./gl";
import { plan } from "./scene";
import { smoothAt } from "./smart";
import { hereLine, type Here } from "./here";
import { fixAt, fixesReady, layerOf, quickNeeds } from "./fixes";

type Cut = Pick<Edit, "length" | "tracks" | "clips" | "size"> & { main?: string };

export const needsRender = (e: Cut) =>
  e.clips.some((c) => c.kind === "text" || (c.kind !== "audio" && (c.off || c.grade || c.fx || c.tf || c.tf2 || c.alpha || (c.speed && c.speed !== 1) || c.xin || c.curve || c.keys || c.opacity != null || quickNeeds(c))));

/** Export settings (the Export menu; electron/studio-export.mjs exportEdit). */
export type ExportOptions = { format?: "mp4" | "mov" | "m4a" | "wav"; side?: 720 | 1080 | 2160; quality?: "high" | "standard" | "small"; from?: number; to?: number };
const post = async (url: string, body: unknown, signal?: AbortSignal) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || "The export failed");
  return j;
};

/** The size a cut is drawn at, in the viewer and the export alike: 1080 on the short side, in the first picture's shape. */
export function sizeOf(e: Cut): [number, number] {
  if (e.size && e.size[0] > 0 && e.size[1] > 0) {
    const [w, h] = e.size;
    const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
    return w <= h ? [1080, even((1080 * h) / w)] : [even((1080 * w) / h), 1080];
  }
  const order = new Map(e.tracks.map((t, i) => [t.id, i]));
  const first = e.clips.filter((c) => c.kind === "video" || c.kind === "still").sort((a, b) => a.start - b.start || (order.get(a.track) ?? 99) - (order.get(b.track) ?? 99))[0];
  const m = first && breakdown(first.film).manifest;
  const w = m?.w ?? 1080,
    h = m?.h ?? 1920;
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return w <= h ? [1080, even((1080 * h) / w)] : [even((1080 * w) / h), 1080];
}

/** Frames fetched at once, how long one wait for a film may take, and the share of the bar that is drawing. */
const AHEAD = 2;
/** Films are read in pieces this long, in which every frame opens at once (electron/studio-export.mjs renderPiece). */
const PIECE = 6;
const WAIT = 20000;
const DRAWN = 0.92;

/** Brings what the cut uses back from iCloud before anything is drawn (electron/here.mjs), saying how much is left. */
async function footageHere(e: Cut, say: (note: string) => void, signal?: AbortSignal) {
  const srcs = [...new Set(e.clips.filter((c) => !c.off && c.kind !== "text" && c.src).map((c) => c.src))];
  let last = -1,
    since = Date.now();
  for (;;) {
    const h = (await post("/api/footage-here", { srcs, bring: true }, signal).catch((err) => {
      if (signal?.aborted) throw err;
      return null; // a guest: the host's Mac has the files
    })) as Here | null;
    if (!h?.away) return;
    if (h.awayBytes !== last) (last = h.awayBytes), (since = Date.now());
    if (Date.now() - since > 300000) throw new Error(`iCloud is not bringing back ${h.away} ${h.away === 1 ? "file" : "files"}. Check the connection and try again`);
    say(hereLine(h));
    await new Promise((r) => setTimeout(r, 1000));
    if (signal?.aborted) throw new Error("Export stopped");
  }
}

export async function exportCut(board: string, name: string, cut: Cut, progress: (f: number, note?: string) => void = () => {}, signal?: AbortSignal, options: ExportOptions = {}): Promise<{ src: string }> {
  const edit = { ...cut, length: cut.length };
  await footageHere(edit, (note) => progress(0, note), signal);
  // reversed, stabilized, noise-reduced clips: their processed copies first (src/studio/fixes.ts)
  await fixesReady(edit, signal);
  const soundOnly = options.format === "m4a" || options.format === "wav";
  if (soundOnly || !needsRender(edit)) {
    // ffmpeg does it all on the server; its own progress is not known here, so the bar creeps until it answers
    let f = 0;
    const tick = window.setInterval(() => progress((f += (0.95 - f) * 0.04)), 250);
    try {
      return await post("/api/studio-export", { board, name, edit, options }, signal);
    } finally {
      clearInterval(tick);
    }
  }
  const [W, H] = sizeOf(edit);
  const enc = await encoderFor(W, H);
  const { id } = await post("/api/studio-render/start", { w: W, h: H, format: enc ? "h264" : "rgba" });
  const pic = new Picture();
  pic.size(W, H);
  // encoded pieces go up in batches, in order
  let queue: Uint8Array[] = [];
  let sending = Promise.resolve();
  let failed: Error | null = null;
  const flush = () => {
    if (!queue.length) return sending;
    const parts = queue;
    queue = [];
    const blob = new Blob(parts as BlobPart[]);
    sending = sending.then(async () => {
      const r = await fetch(`/api/studio-render/frame?id=${id}`, { method: "POST", body: blob, signal });
      if (!r.ok) failed = new Error((await r.json().catch(() => ({}))).error || "The export failed");
    });
    sending.catch(() => {}); // told by the last await
    return sending;
  };
  const encoder = enc
    ? new VideoEncoder({
        output: (chunk) => {
          const b = new Uint8Array(chunk.byteLength);
          chunk.copyTo(b);
          queue.push(b);
        },
        error: (e) => (failed = new Error(`The encoder stopped: ${e.message}`)),
      })
    : null;
  encoder?.configure(enc!);
  const raw = enc ? null : new Uint8Array(W * H * 4);
  const stills = new Map<string, HTMLImageElement>();
  // Films: a few elements side by side per clip (AHEAD frames are fetched at once), closed once their clip is over: an
  // open film keeps memory and a connection. Every wait ends: on Stop at once, and after WAIT ms with a fresh try.
  const els = new Map<string, { el: HTMLVideoElement; used: number }>();
  const stopped = () => new Error("Export stopped");
  const until = (el: HTMLVideoElement, what: "loadeddata" | "seeked", file: string) =>
    new Promise<void>((res, rej) => {
      const end = (err?: Error) => {
        clearTimeout(t);
        el.removeEventListener(what, ok);
        el.removeEventListener("error", bad);
        signal?.removeEventListener("abort", stop);
        if (err) rej(err);
        else res();
      };
      const ok = () => end(),
        bad = () => end(new Error(`Could not read ${file}`)),
        stop = () => end(stopped());
      const t = window.setTimeout(() => end(new Error(`${file} did not answer`)), WAIT);
      el.addEventListener(what, ok);
      el.addEventListener("error", bad);
      signal?.addEventListener("abort", stop);
    });
  const close = (key: string) => {
    const x = els.get(key);
    if (!x) return;
    els.delete(key);
    x.el.removeAttribute("src");
    x.el.load();
  };
  /** The film at a moment of it, drawn on an element of its own; frame: the export's frame it is for. */
  const filmAt = async (file: string, key: string, t: number, frame: number) => {
    for (let n = 1; ; n++) {
      if (signal?.aborted) throw stopped();
      try {
        let x = els.get(key);
        if (!x) {
          const el = document.createElement("video");
          el.muted = true;
          el.playsInline = true;
          el.preload = "auto";
          el.crossOrigin = "anonymous";
          els.set(key, (x = { el, used: frame }));
          const loaded = until(el, "loadeddata", file);
          el.src = file.startsWith("blob:") ? file : fastUrl(file) + (n > 1 ? `?r=${n}` : "");
          await loaded;
        }
        x.used = Math.max(x.used, frame);
        const want = Math.max(0, Math.min(t, (x.el.duration || 1e9) - 0.01));
        if (Math.abs(x.el.currentTime - want) >= 0.25 / FPS || x.el.readyState < 2) {
          const there = until(x.el, "seeked", file);
          x.el.currentTime = want;
          await there;
        }
        return x.el;
      } catch (err) {
        close(key);
        if (signal?.aborted || n >= 3) throw err;
      }
    }
  };
  /** The piece of a film around a moment (null: read the film itself), kept while it is used. */
  const pieces = new Map<string, { url: Promise<string | null>; used: number }>();
  const pieceOf = (film: string, t: number, frame: number) => {
    const k = Math.floor(Math.max(0, t) / PIECE);
    const key = `${film}|${k}`;
    let p = pieces.get(key);
    if (!p) {
      const url = fetch("/api/studio-render/piece", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ film, at: k * PIECE, len: PIECE + 0.2 }), signal })
        .then(async (r) => (r.status === 200 ? URL.createObjectURL(await r.blob()) : null))
        .catch(() => null);
      pieces.set(key, (p = { url, used: frame }));
    }
    p.used = Math.max(p.used, frame);
    return { url: p.url, t: Math.max(0, t) - k * PIECE };
  };
  const dropPiece = (key: string) => {
    void pieces.get(key)?.url.then((u) => u && URL.revokeObjectURL(u));
    pieces.delete(key);
  };
  /** Films this Mac cannot play here: their light copy is drawn instead. */
  const light = new Set<string>();
  const still = async (src: string) => {
    let im = stills.get(src);
    if (!im) {
      im = new Image();
      im.crossOrigin = "anonymous";
      im.src = fileUrl(src);
      await im.decode().catch(() => {});
      stills.set(src, im);
    }
    return im;
  };
  const white = document.createElement("canvas");
  white.width = white.height = 2;
  const wg = white.getContext("2d")!;
  wg.fillStyle = "#fff";
  wg.fillRect(0, 0, 2, 2);
  /** Everything frame i shows, loaded and at its moment. */
  const frameAt = (i: number): Promise<Layer[]> =>
    Promise.all(
      plan(edit as Edit, i / FPS, mainOf(edit as Edit)).map(async (s): Promise<Layer | null> => {
        const c = s.c;
        const base = { opacity: s.opacity, grade: c.grade, fx: c.fx, tf: s.tf, ...layerOf(c) };
        if (s.white) return { src: white, sw: 2, sh: 2, opacity: s.opacity, key: "white" };
        if (c.kind === "text") {
          if (c.text?.font) await loadFont(c.text.font);
          return { ...base, src: textCanvas(c.text ?? { value: c.name }, W, H), sw: W, sh: H, fit: "contain", key: `text:${c.id}`, ...(c.text?.ink === "invert" ? { blend: "invert" as const } : {}) };
        }
        if (c.kind === "still") {
          const im = await still(c.src);
          return im.naturalWidth ? { ...base, src: im, sw: im.naturalWidth, sh: im.naturalHeight, key: `still:${c.src}` } : null;
        }
        if (c.kind !== "video") return null;
        // the full-quality film, or its light copy if this Mac cannot play the original here
        // smooth slow motion plays its own copy (src/studio/smart.ts)
        const sm = c.alpha ? null : smoothAt(c, s.want);
        const fz = sm || c.alpha ? null : fixAt(c, s.want);
        const own = sm ?? fz;
        const get = (file: string, t: number) => filmAt(file, `${s.key}|${file}|${i % AHEAD}`, t, i);
        const proxy = own || c.alpha ? undefined : breakdown(c.film).manifest?.proxy;
        let el: HTMLVideoElement;
        if (own) el = await get(own.file, own.t);
        else if (proxy && light.has(c.src)) el = await get(proxy, s.want);
        else
          try {
            const p = c.alpha ? null : pieceOf(c.src, s.want, i);
            const url = p && (await p.url);
            // (a hair into the frame: a time right on its edge can show the one before)
            el = url ? await get(url, p.t + 0.002).catch((err) => (signal?.aborted ? Promise.reject(err) : get(c.src, s.want))) : await get(c.src, s.want);
          } catch (err) {
            if (signal?.aborted) throw err;
            if (c.alpha) throw new Error(`Could not read the cut-out of ${c.name}`);
            if (!proxy || proxy === c.src) throw err;
            light.add(c.src);
            el = await get(proxy, s.want);
          }
        return { ...base, src: el, sw: el.videoWidth, sh: el.videoHeight, key: `${s.key}|${c.src}` };
      }),
    ).then((ls) => ls.filter((l): l is Layer => !!l));
  try {
    const n = Math.max(1, Math.round(edit.length * FPS));
    const coming = new Map<number, Promise<Layer[]>>();
    for (let i = 0; i < n; i++) {
      if (signal?.aborted) throw stopped();
      const t = i / FPS;
      for (let k = i; k < Math.min(n, i + AHEAD); k++)
        if (!coming.has(k)) {
          const p = frameAt(k);
          p.catch(() => {}); // told when its turn comes
          coming.set(k, p);
        }
      // the pieces the next seconds need are made meanwhile
      if (i % 15 === 0)
        for (const a of [60, 120])
          if (i + a < n)
            for (const s of plan(edit as Edit, (i + a) / FPS, mainOf(edit as Edit)))
              if (s.c.kind === "video" && !s.white && !s.c.alpha && !smoothAt(s.c, s.want) && !fixAt(s.c, s.want) && !light.has(s.c.src)) pieceOf(s.c.src, s.want, i + a);
      const layers = await coming.get(i)!;
      coming.delete(i);
      pic.draw(layers, t);
      if (failed) throw failed;
      if (encoder) {
        const vf = new VideoFrame(pic.canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
        encoder.encode(vf, { keyFrame: i % 60 === 0 });
        vf.close();
        while (encoder.encodeQueueSize > 8) {
          if (signal?.aborted) throw stopped();
          if (failed) throw failed;
          await new Promise((r) => setTimeout(r, 2));
        }
        if (queue.length >= 15) void flush();
      } else {
        pic.read(raw!);
        queue.push(raw!.slice());
        await flush();
      }
      // films whose clip is over
      for (const [k, x] of els) if (x.used < i - FPS / 2) close(k);
      for (const [k, p] of pieces) if (p.used < i - FPS) dropPiece(k);
      progress(((i + 1) / n) * DRAWN);
    }
    if (encoder) await encoder.flush();
    await flush();
    await sending;
    if (failed) throw failed;
    // the sound mixed under it and the file written: ffmpeg's own progress is not known, so the last part creeps
    let f = DRAWN;
    const tick = window.setInterval(() => progress((f += (0.99 - f) * 0.03), "Finishing"), 250);
    try {
      return await post("/api/studio-render/finish", { id, board, name, edit, options }, signal);
    } finally {
      clearInterval(tick);
    }
  } catch (err) {
    void post("/api/studio-render/cancel", { id }).catch(() => {});
    throw err;
  } finally {
    if (encoder && encoder.state !== "closed") encoder.close();
    for (const k of [...els.keys()]) close(k);
    for (const k of [...pieces.keys()]) dropPiece(k);
    pic.dispose();
  }
}

/** A hardware H.264 setup this Mac supports at this size, or null (then raw frames go up). */
async function encoderFor(w: number, h: number): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const codec of ["avc1.640033", "avc1.640028", "avc1.4d0033"]) {
    const config: VideoEncoderConfig = { codec, width: w, height: h, bitrate: 16_000_000, framerate: FPS, avc: { format: "annexb" }, hardwareAcceleration: "prefer-hardware" };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch {
      /* try the next */
    }
  }
  return null;
}
