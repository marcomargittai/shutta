// A Studio edit rendered with ffmpeg: POST /api/studio-export { board, edit, name? } -> { src, seconds, w, h, length }.
//
// edit = { length, tracks: [{ id, kind: "video" | "audio", mute, gain }],
//          clips: [{ id, track, kind: "video" | "still" | "audio", src (data-relative), in (source s), start (timeline s),
//                    dur, gain (linear), fadeIn, fadeOut, fadeInShape, fadeOutShape }] }
//
// Tracks are listed top to bottom: a clip on an earlier video track covers clips on later ones; a muted video track is
// hidden, a muted audio track silent. Video clips are picture only (their film's sound goes on an audio track as an
// audio clip with the film as src). A still shows its jpg for dur seconds. Video fades go from and to black; sound
// fades use the clip's shapes (smooth, linear, exp, log, s). Audio clips are mixed at their gains (clip x track).
// Picture: 30 fps, 1080 on the short side in the first picture clip's aspect (1080x1920 without one), H.264.
// An edit with only sound becomes an .m4a (AAC 192k). Files go to media/<board>/made/studio-[<name>-]<time>.<ext>.

import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { constants as fsc } from "node:fs";
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { toolEnv } from "./tools.mjs";
import { soundFix } from "./quickfix.mjs";
import { keyGain, srcAt, warped, warpSound } from "./warp.mjs";

const env = toolEnv();
const SHAPES = { smooth: "qsin", linear: "tri", exp: "exp", log: "log", s: "esin" };

function tool(cmd, args, signal) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { env, maxBuffer: 64 * 1024 * 1024, ...(signal ? { signal, killSignal: "SIGKILL" } : {}) }, (err, stdout, stderr) => {
      if (!err) return resolve({ stdout, stderr });
      if (signal?.aborted) return reject(bad("Export stopped", 499));
      const lines = String(stderr || err.message).trim().split("\n").filter((l) => l.trim());
      reject(new Error(`${cmd}: ${lines.slice(-3).join(" / ")}`));
    }),
  );
}

function bad(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  return e;
}

async function probe(file) {
  const p = JSON.parse((await tool("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:stream_side_data=rotation", "-of", "json", file])).stdout);
  const v = p.streams?.find((s) => s.codec_type === "video");
  let [w, h] = [Number(v?.width) || 0, Number(v?.height) || 0];
  const rot = Math.abs(Number(v?.side_data_list?.find((d) => "rotation" in d)?.rotation ?? 0));
  if (rot % 180 === 90) [w, h] = [h, w];
  return { w, h, audio: !!p.streams?.some((s) => s.codec_type === "audio") };
}

/**
 * A warped sound clip (warp.mjs: speed curve, kept pitch, keyed volume) made into a float WAV of its own, the clip's
 * length; the clip is changed to play it from 0 at speed 1. Returns the file (removed after the export).
 */
async function bakeSound(c) {
  const sr = 48000;
  const a = srcAt(c, 0),
    b = srcAt(c, c.dur);
  const t0 = Math.max(0, Math.min(a, b) - 0.2);
  const len = Math.abs(b - a) + 0.5;
  const raw = await new Promise((resolve, reject) =>
    execFile("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-ss", f3(t0), "-t", f3(len), "-i", c.file, "-vn", "-ac", "2", "-ar", String(sr), "-f", "f32le", "-"], { env, encoding: "buffer", maxBuffer: 1024 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout))),
  );
  const all = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
  const n = all.length >> 1;
  const chs = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) (chs[0][i] = all[2 * i]), (chs[1][i] = all[2 * i + 1]);
  const kept = warped(c) ? warpSound(chs, sr, c, t0) : [chs[0].subarray(Math.round((c.in - t0) * sr)), chs[1].subarray(Math.round((c.in - t0) * sr))].map((x) => x.slice(0, Math.round(c.dur * sr)));
  // keyed volume: the keys are the clip's gain
  const out = keyGain(kept, sr, c, 1);
  const frames = out[0].length;
  const wav = Buffer.alloc(44 + frames * 8);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + frames * 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(3, 20); // IEEE float
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(sr, 24);
  wav.writeUInt32LE(sr * 8, 28);
  wav.writeUInt16LE(8, 32);
  wav.writeUInt16LE(32, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(frames * 8, 40);
  for (let i = 0; i < frames; i++) (wav.writeFloatLE(out[0][i], 44 + i * 8), wav.writeFloatLE(out[1][i], 48 + i * 8));
  const file = path.join(tmpdir(), `shutta-warp-${Math.random().toString(36).slice(2, 10)}.wav`);
  await writeFile(file, wav);
  c.file = file;
  c.in = 0;
  c.speed = 1;
  return file;
}

/** A speed for sound, as the Studio plays it (faster is higher, like tape), with a trailing comma; nothing at 1. */
const tempo = (s) => (Math.abs(s - 1) < 1e-4 ? "" : `asetrate=${Math.round(48000 * s)},aresample=48000,`);
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const f3 = (v) => Math.max(0, v).toFixed(3);
const even = (v) => Math.max(2, Math.round(v / 2) * 2);

/**
 * The picture rendered by the Studio itself (gl.ts, frame by frame, so colour, effects, code layers, text, speed and
 * transitions match the viewer): a session takes the frames (H.264 from the Mac's encoder, or raw) on stdin and writes a silent file; exportEdit then
 * mixes the sound under it ({ picture }).
 */
const renders = new Map();
export function renderStart(data, w, h, format = "h264") {
  const W = even(Math.min(4096, Math.max(16, num(w, 1080)))),
    H = even(Math.min(4096, Math.max(16, num(h, 1920))));
  const id = Math.random().toString(36).slice(2, 10);
  const file = path.join(tmpdir(), `shutta-render-${id}.mp4`);
  // h264: the Studio encodes on the Mac's own encoder and sends Annex B; rgba: raw frames, bottom row first (WebGL)
  const input =
    format === "rgba"
      ? ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-framerate", "30", "-i", "-", "-vf", "vflip,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "17"]
      : ["-r", "30", "-f", "h264", "-i", "-", "-c:v", "copy", "-bsf:v", "setts=ts=N/(30*TB)"];
  const p = spawn("nice", ["-n", "5", "ffmpeg", "-hide_banner", "-loglevel", "error", ...input, "-y", file], { env });
  let err = "";
  p.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  const done = new Promise((resolve) => p.on("close", (code) => resolve(code === 0 ? null : err.trim().split("\n").slice(-2).join(" / ") || `ffmpeg stopped (${code})`)));
  p.stdin.on("error", () => {});
  p.on("close", () => {
    const r = renders.get(id);
    if (r) r.closed = true;
  });
  renders.set(id, { p, file, done, frames: 0, at: Date.now() });
  return { id, w: W, h: H };
}
export async function renderFrame(id, buf) {
  const r = renders.get(id);
  if (!r) throw bad("That render is gone", 404);
  r.frames++;
  r.at = Date.now();
  if (r.closed) throw bad("The render stopped");
  if (!r.p.stdin.write(buf))
    await new Promise((res, rej) => {
      const gone = () => rej(bad("The render stopped", 500));
      r.p.stdin.once("drain", res);
      r.p.once("close", gone);
      r.p.stdin.once("error", gone);
    });
  return { frames: r.frames };
}
export async function renderFinish(data, board, id, edit, name, opts = {}) {
  const r = renders.get(id);
  if (!r) throw bad("That render is gone", 404);
  renders.delete(id);
  r.p.stdin.end();
  const err = await r.done;
  try {
    if (err) throw new Error(`The render failed: ${err}`);
    if (!r.frames) throw bad("No frames came");
    return await exportEdit(data, board, edit, name, { ...opts, picture: r.file });
  } finally {
    await rm(r.file, { force: true });
  }
}
export async function renderCancel(id) {
  const r = renders.get(id);
  if (!r) return;
  renders.delete(id);
  r.p.kill("SIGKILL");
  await r.done;
  await rm(r.file, { force: true });
}
/**
 * A short piece of a film (from `at` seconds, `len` long) in which every frame stands alone, as mp4 bytes: the Studio's
 * export jumps to one frame after the other, and in the film itself each jump decodes everything since the last key
 * frame. null for a film this would change (more than 8 bits, HDR, not square pixels): the export reads the film.
 */
const plainFilms = new Map();
export async function renderPiece(file, at, len, signal) {
  if (!plainFilms.has(file)) {
    const p = JSON.parse((await tool("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=pix_fmt,color_transfer,sample_aspect_ratio,avg_frame_rate", "-of", "json", file], signal)).stdout).streams?.[0] ?? {};
    const [a, b] = String(p.avg_frame_rate ?? "").split("/").map(Number);
    const ok = /^yuvj?420p$/.test(p.pix_fmt ?? "") && !/2084|b67/.test(p.color_transfer ?? "") && [undefined, "1:1", "0:1", "N/A"].includes(p.sample_aspect_ratio);
    plainFilms.set(file, ok ? { fps: Math.min(60, Math.max(30, Math.round(a / b) || 30)), fmt: p.pix_fmt } : null);
  }
  const plain = plainFilms.get(file);
  if (!plain) return null;
  const out = path.join(tmpdir(), `shutta-piece-${Math.random().toString(36).slice(2, 10)}.mp4`);
  try {
    await tool("nice", ["-n", "5", "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-ss", f3(at), "-i", file, "-t", f3(len), "-an", "-vf", `fps=${plain.fps}:start_time=0`, "-c:v", "libx264", "-preset", "ultrafast", "-g", "1", "-crf", "14", "-pix_fmt", plain.fmt, "-movflags", "+faststart", "-y", out], signal);
    return await readFile(out);
  } finally {
    await rm(out, { force: true });
  }
}
// a render left open (the window closed mid-way) is dropped after five minutes of silence (a slow film may take a while)
setInterval(() => {
  for (const [id, r] of renders) if (Date.now() - r.at > 300000) void renderCancel(id);
}, 20000).unref?.();

/**
 * Export settings (the Studio's Export menu): format mp4 (H.264) | mov (ProRes 422) | m4a | wav (sound only);
 * short side in pixels (720, 1080, 2160); quality high | standard | small (H.264 only); from/to: a part of the cut.
 */
const QUALITY = { high: 16, standard: 20, small: 26 };
export async function exportEdit(data, board, edit, name, opts = {}) {
  const picture = opts.picture ?? null;
  const format = ["mp4", "mov", "m4a", "wav"].includes(opts.format) ? opts.format : "mp4";
  const side = [720, 1080, 2160].includes(Number(opts.side)) ? Number(opts.side) : 1080;
  const crf = QUALITY[opts.quality] ?? 18;
  const from = Math.max(0, num(opts.from)),
    to = num(opts.to) > from ? num(opts.to) : null;
  if (!edit || !Array.isArray(edit.clips)) throw bad("No edit");
  const tracks = new Map((edit.tracks ?? []).map((t, i) => [String(t.id), { ...t, order: i }]));
  const resolve = (src) => {
    const full = path.resolve(data, String(src ?? "").replace(/^\/+/, ""));
    return full.startsWith(data + path.sep) && existsSync(full) ? full : null;
  };
  const clips = [];
  for (const c of edit.clips) {
    const t = tracks.get(String(c.track)) ?? { mute: false, gain: 1, order: 999 };
    // a muted track, or a clip turned off (its eye): left out
    if (t.mute || c.off) continue;
    // the picture came rendered: only the sound is read here. Text cards exist only in a rendered picture.
    if ((picture && c.kind !== "audio") || c.kind === "text") continue;
    const dur = num(c.dur);
    if (dur <= 0) continue;
    let file = resolve(c.src);
    if (!file) throw bad(`Clip ${c.id ?? "?"}: its file is not there (${c.src})`);
    // a sound's processed copy (noise reduced, reversed: electron/quickfix.mjs), the same stretch of it
    const fixed = c.kind === "audio" ? await soundFix(data, c) : null;
    if (fixed) file = fixed.file;
    const kind = ["video", "still", "audio"].includes(c.kind) ? c.kind : "video";
    const speed = num(c.speed, 1) > 0 ? num(c.speed, 1) : 1;
    clips.push({ ...c, kind, file, dur, speed, in: fixed ? fixed.in : Math.max(0, num(c.in)), start: Math.max(0, num(c.start)), gain: (c.keys?.gain?.length ? 1 : num(c.gain, 1)) * num(t.gain, 1), order: t.order, fadeIn: Math.max(0, num(c.fadeIn)), fadeOut: Math.max(0, num(c.fadeOut)) });
  }
  const length = num(edit.length) > 0 ? num(edit.length) : Math.max(0, ...clips.map((c) => c.start + c.dur));
  if (!(length > 0)) throw bad("The edit is empty");
  if (length > 1800) throw bad("The edit is longer than 30 minutes");
  const live = clips.filter((c) => c.start < length).map((c) => ({ ...c, dur: Math.min(c.dur, length - c.start) }));
  const pictures = live.filter((c) => c.kind !== "audio");
  const sounds = live.filter((c) => c.kind === "audio");
  for (const c of sounds) if (!(await probe(c.file)).audio) throw bad(`Clip ${c.id ?? "?"}: ${c.src} has no sound`);
  // a speed curve, kept pitch or keyed volume: the clip's sound is made anew as it plays (warp.mjs, as the viewer makes
  // it) into a file of its own that then plays from its start at its own speed
  const baked = [];
  try {
    for (const c of sounds) if (warped(c) || c.keys?.gain?.length) baked.push(await bakeSound(c));
  } catch (err) {
    await Promise.all(baked.map((f) => rm(f, { force: true })));
    throw err;
  }
  if (!pictures.length && !sounds.length && !picture) throw bad("Nothing to render: every clip is muted or empty");
  const soundOnly = (!pictures.length && !picture) || format === "m4a" || format === "wav";

  // Size from the first picture clip on the timeline.
  let [W, H] = [1080, 1920];
  const own = Array.isArray(edit.size) && edit.size[0] > 0 && edit.size[1] > 0 ? edit.size : null;
  if (own) [W, H] = own[0] <= own[1] ? [side, even((side * own[1]) / own[0])] : [even((side * own[0]) / own[1]), side];
  else if (picture) {
    const { w, h } = await probe(picture);
    [W, H] = w <= h ? [side, even((side * h) / w)] : [even((side * w) / h), side];
    if (side === Math.min(w, h)) [W, H] = [w, h];
  } else if (pictures.length) {
    const first = [...pictures].sort((a, b) => a.start - b.start || a.order - b.order)[0];
    const { w, h } = await probe(first.file);
    if (w && h) [W, H] = w <= h ? [side, even((side * h) / w)] : [even((side * w) / h), side];
  }

  const inputs = [];
  const graph = [];
  let n = 0;
  if (picture) {
    inputs.push("-i", picture);
    n++;
  } else if (!soundOnly) {
    graph.push(`color=c=black:s=${W}x${H}:r=30:d=${f3(length)},format=yuv420p[base0]`);
    // Bottom first: later tracks are lower, so they go down first and earlier tracks over them.
    const order = [...pictures].sort((a, b) => b.order - a.order || a.start - b.start);
    let base = "base0";
    order.forEach((c, k) => {
      if (c.kind === "still") inputs.push("-loop", "1", "-framerate", "30", "-t", f3(c.dur + 0.1), "-i", c.file);
      else inputs.push("-ss", f3(c.in), "-t", f3(c.dur * c.speed + 0.1), "-i", c.file);
      const fi = Math.min(c.fadeIn, c.dur);
      const fo = Math.min(c.fadeOut, c.dur);
      const fades = `${fi > 0 ? `,fade=t=in:st=0:d=${f3(fi)}` : ""}${fo > 0 ? `,fade=t=out:st=${f3(c.dur - fo)}:d=${f3(fo)}` : ""}`;
      graph.push(`[${n}:v]${c.speed !== 1 ? `setpts=PTS/${c.speed.toFixed(4)},` : ""}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30,format=yuv420p,trim=duration=${f3(c.dur)},setpts=PTS-STARTPTS${fades},setpts=PTS+${f3(c.start)}/TB[v${k}]`);
      graph.push(`[${base}][v${k}]overlay=eof_action=pass:repeatlast=0[base${k + 1}]`);
      base = `base${k + 1}`;
      n++;
    });
    graph.push(`[${base}]null[vout]`);
  }
  const mixed = [];
  sounds.forEach((c, k) => {
    inputs.push("-ss", f3(c.in), "-t", f3(c.dur * c.speed + 0.05), "-i", c.file);
    const fi = Math.min(c.fadeIn, c.dur);
    const fo = Math.min(c.fadeOut, c.dur);
    const shape = (s) => SHAPES[s] ?? "qsin";
    const fades = `${fi > 0 ? `,afade=t=in:st=0:d=${f3(fi)}:curve=${shape(c.fadeInShape)}` : ""}${fo > 0 ? `,afade=t=out:st=${f3(c.dur - fo)}:d=${f3(fo)}:curve=${shape(c.fadeOutShape)}` : ""}`;
    // placed to the sample (48 kHz), not the millisecond: half a millisecond off smears a hit against its neighbours
    const at = Math.round(c.start * 48000);
    graph.push(`[${n}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,${tempo(c.speed)}atrim=duration=${f3(c.dur)},asetpts=PTS-STARTPTS,volume=${Math.max(0, c.gain).toFixed(4)}${fades}${at ? `,adelay=${at}S:all=1` : ""}[a${k}]`);
    mixed.push(`[a${k}]`);
    n++;
  });
  if (mixed.length > 1) graph.push(`${mixed.join("")}amix=inputs=${mixed.length}:normalize=0:dropout_transition=0:duration=longest,apad,atrim=duration=${f3(length)}[aout]`);
  else if (mixed.length === 1) graph.push(`${mixed[0]}apad,atrim=duration=${f3(length)}[aout]`);
  else graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${f3(length)}[aout]`);

  if (edit.glue) {
    // the cut's soft limiter on the whole mix (src/studio/model.ts Edit.glue), the same curve the viewer plays
    const last = graph.length - 1;
    graph[last] = graph[last].replace(/\[aout\]$/, "[araw]");
    const g = edit.glue;
    // same curves as glueAt in src/studio/model.ts
    let f = "tanh(1.05*0.89*tanh(val(CH))/tanh(1.2))/tanh(1.05)";
    if (typeof g === "object") {
      const c = Number(g.ceiling) || 1, k = (Number(g.knee) || 0.5) * c, G = 10 ** ((Number(g.gain) || 0) / 20);
      f = `st(0,tanh(val(CH))/tanh(1.2)*0.89*${G.toFixed(6)});st(1,abs(ld(0)));if(lt(ld(1),${k.toFixed(6)}),ld(0),sgn(ld(0))*(${k.toFixed(6)}+${(c - k).toFixed(6)}*tanh((ld(1)-${k.toFixed(6)})/${(c - k).toFixed(6)})))`;
    }
    graph.push(`[araw]aeval=exprs='${f.replace("CH", "0")}|${f.replace("CH", "1")}':c=same[aout]`);
  }
  const slug = String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const d = new Date();
  const pad = (v, k = 2) => String(v).padStart(k, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}${pad(d.getMilliseconds(), 3)}`;
  const ext = soundOnly ? (format === "wav" ? "wav" : "m4a") : format === "mov" ? "mov" : "mp4";
  const rel = `media/${board}/made/studio-${slug ? `${slug}-` : ""}${stamp}.${ext}`;
  const out = path.join(data, rel);
  await mkdir(path.dirname(out), { recursive: true });
  const tmp = `${out}.tmp.${ext}`;
  const args = ["-hide_banner", "-loglevel", "error", "-nostdin", ...inputs, "-filter_complex", graph.join(";")];
  if (picture && !soundOnly) {
    const { w: pw, h: ph } = await probe(picture);
    const same = pw === W && ph === H && format === "mp4" && crf === 18;
    if (same) args.push("-map", "0:v", "-c:v", "copy");
    else {
      args.push("-map", "0:v", "-vf", `scale=${W}:${H}:flags=lanczos`);
      if (format === "mov") args.push("-c:v", "prores_ks", "-profile:v", "2", "-pix_fmt", "yuv422p10le");
      else args.push("-c:v", "libx264", "-preset", "medium", "-crf", String(crf), "-pix_fmt", "yuv420p");
    }
  } else if (!soundOnly) {
    args.push("-map", "[vout]");
    if (format === "mov") args.push("-c:v", "prores_ks", "-profile:v", "2", "-pix_fmt", "yuv422p10le", "-r", "30");
    else args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", String(crf), "-pix_fmt", "yuv420p", "-r", "30");
  }
  args.push("-map", "[aout]");
  if (ext === "wav") args.push("-c:a", "pcm_s24le");
  else if (ext === "mov") args.push("-c:a", "pcm_s16le");
  else args.push("-c:a", "aac", "-b:a", format === "m4a" ? "256k" : "192k");
  args.push("-ar", "48000");
  // a part of the cut: from..to
  if (from > 0) args.push("-ss", f3(from));
  args.push("-t", f3((to ?? length) - from));
  if (ext === "mp4" || ext === "m4a" || ext === "mov") args.push("-movflags", "+faststart");
  args.push("-y", tmp);
  const t0 = Date.now();
  try {
    await tool("nice", ["-n", "5", "ffmpeg", ...args], opts.signal);
    await rename(tmp, out);
  } catch (err) {
    await rm(tmp, { force: true });
    if (opts.signal?.aborted) throw bad("Export stopped", 499);
    throw new Error(`The render failed: ${err.message}`);
  } finally {
    await Promise.all(baked.map((f) => rm(f, { force: true })));
  }
  // a copy in ~/Downloads under the film's own name (this Mac only, not a guest's export); the board keeps its own
  const saved = opts.download ? await toDownloads(out, String(name ?? "").trim() || "Shutta film", ext).catch(() => null) : null;
  return { src: rel, saved, seconds: +((Date.now() - t0) / 1000).toFixed(2), w: soundOnly ? null : W, h: soundOnly ? null : H, length: +length.toFixed(3) };
}

/** Copies a finished export to ~/Downloads as "<name>.<ext>" ("<name> 2.<ext>" when that is taken): its path. */
async function toDownloads(file, name, ext) {
  const dir = path.join(homedir(), "Downloads");
  await mkdir(dir, { recursive: true });
  const base = name.replace(/[/:\\]+/g, "-").replace(/\s+edit$/i, "").slice(0, 80) || "Shutta film";
  for (let n = 1; n < 500; n++) {
    const to = path.join(dir, `${base}${n > 1 ? ` ${n}` : ""}.${ext}`);
    if (existsSync(to)) continue;
    // a clone on APFS: instant, no second copy of the bytes on disk
    await copyFile(file, to, fsc.COPYFILE_EXCL | fsc.COPYFILE_FICLONE);
    return to;
  }
  return null;
}
