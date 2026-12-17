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

export async function exportCut(board: string, name: string, cut: Cut, progress: (f: number) => void = () => {}, signal?: AbortSignal, options: ExportOptions = {}): Promise<{ src: string }> {
  const edit = { ...cut, length: cut.length };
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
  const els = new Map<string, HTMLVideoElement>();
  const stills = new Map<string, HTMLImageElement>();
  const video = async (file: string, key: string) => {
    let el = els.get(key);
    if (!el) {
      el = document.createElement("video");
      el.muted = true;
      el.playsInline = true;
      el.preload = "auto";
      el.crossOrigin = "anonymous";
      el.src = fastUrl(file);
      try {
        await new Promise((res, rej) => ((el!.onloadeddata = res), (el!.onerror = () => rej(new Error(`Could not read ${file}`)))));
      } catch (err) {
        el.removeAttribute("src");
        throw err;
      }
      els.set(key, el);
    }
    return el;
  };
  const seek = (el: HTMLVideoElement, t: number) =>
    new Promise<void>((res) => {
      const want = Math.max(0, Math.min(t, (el.duration || 1e9) - 0.01));
      if (Math.abs(el.currentTime - want) < 0.25 / FPS && el.readyState >= 2) return res();
      const done = () => (el.removeEventListener("seeked", done), res());
      el.addEventListener("seeked", done);
      el.currentTime = want;
    });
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
  try {
    const n = Math.max(1, Math.round(edit.length * FPS));
    for (let i = 0; i < n; i++) {
      if (signal?.aborted) throw new Error("Export stopped");
      const t = i / FPS;
      const layers: Layer[] = [];
      for (const s of plan(edit as Edit, t, mainOf(edit as Edit))) {
        const c = s.c;
        const base = { opacity: s.opacity, grade: c.grade, fx: c.fx, tf: s.tf, ...layerOf(c) };
        if (s.white) layers.push({ src: white, sw: 2, sh: 2, opacity: s.opacity, key: "white" });
        else if (c.kind === "text") {
          if (c.text?.font) await loadFont(c.text.font);
          layers.push({ ...base, src: textCanvas(c.text ?? { value: c.name }, W, H), sw: W, sh: H, fit: "contain", key: `text:${c.id}`, ...(c.text?.ink === "invert" ? { blend: "invert" as const } : {}) });
        }
        else if (c.kind === "still") {
          const im = await still(c.src);
          if (im.naturalWidth) layers.push({ ...base, src: im, sw: im.naturalWidth, sh: im.naturalHeight, key: `still:${c.src}` });
        } else if (c.kind === "video") {
          // the full-quality film, or its light copy if this Mac cannot play the original here
          // smooth slow motion plays its own copy (src/studio/smart.ts)
          const sm = c.alpha ? null : smoothAt(c, s.want);
          const fz = sm || c.alpha ? null : fixAt(c, s.want);
          const el = sm ? await video(sm.file, `${s.key}|${sm.file}`) : fz ? await video(fz.file, `${s.key}|${fz.file}`) : await video(c.src, `${s.key}|${c.src}`).catch(() => (c.alpha ? Promise.reject(new Error(`Could not read the cut-out of ${c.name}`)) : video(breakdown(c.film).manifest?.proxy ?? c.src, `${s.key}|proxy|${c.film}`)));
          await seek(el, sm ? sm.t : fz ? fz.t : s.want);
          layers.push({ ...base, src: el, sw: el.videoWidth, sh: el.videoHeight, key: `${s.key}|${c.src}` });
        }
      }
      pic.draw(layers, t);
      if (failed) throw failed;
      if (encoder) {
        const vf = new VideoFrame(pic.canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
        encoder.encode(vf, { keyFrame: i % 60 === 0 });
        vf.close();
        while (encoder.encodeQueueSize > 8) {
          if (signal?.aborted) throw new Error("Export stopped");
          await new Promise((r) => setTimeout(r, 2));
        }
        if (queue.length >= 15) void flush();
      } else {
        pic.read(raw!);
        queue.push(raw!.slice());
        await flush();
      }
      progress((i + 1) / n);
    }
    if (encoder) await encoder.flush();
    await flush();
    await sending;
    if (failed) throw failed;
    return await post("/api/studio-render/finish", { id, board, name, edit, options }, signal);
  } catch (err) {
    void post("/api/studio-render/cancel", { id }).catch(() => {});
    throw err;
  } finally {
    if (encoder && encoder.state !== "closed") encoder.close();
    for (const el of els.values()) (el.removeAttribute("src"), el.load());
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
