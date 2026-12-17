// Quick fixes that need ffmpeg (src/studio/fixes.ts): a processed copy of a stretch of a clip's source, made once and
// kept in <film>-studio/fix/<name>-<a>-<b>-<tags>.(mp4|wav), and a held frame for Freeze frame in <film>-studio/frames/.
//
// POST /api/studio/fix { src, a, b, tags, kind } -> { state: "running", progress } | { state: "ready", src, b }
//   tags (in this order): stab (stabilize: vid.stab two-pass when this ffmpeg has it, else deshake), dn (hqdn3d),
//   dfl (deflicker), nr (afftdn, sound), rev (reverse). Pictures come out H.264 without sound, at most 1080 on the
//   short side, a keyframe every half second; sound as 48 kHz WAV (exact timing). b in the answer is where the copy
//   really ends (a + its length): a reversed copy starts at b.
// POST /api/studio/freeze { src, t } -> { src }: the frame at t seconds, full size, as a JPEG.

import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { toolEnv } from "./tools.mjs";

const env = toolEnv();
const TAGS = ["stab", "dn", "dfl", "nr", "rev"];

const bad = (message, status = 400) => Object.assign(new Error(message), { status });

/** <film>-studio/ for a file: the studio folder it already lives in (a stem), else the one next to it. */
function studioOf(src) {
  const m = src.match(/^(.*?-studio)\//);
  return m ? m[1] : `${src.replace(/\.[^./]+$/, "")}-studio`;
}
const baseOf = (src) => path.basename(src).replace(/\.[^.]+$/, "").replace(/[^\w.-]+/g, "_");

/** The data-relative path of a processed copy (the same rule as src/studio/fixes.ts wantOf). */
export function fixPath(src, a, b, tags, kind) {
  return `${studioOf(src)}/fix/${baseOf(src)}-${a}-${b}-${tags.join("-")}.${kind === "audio" ? "wav" : "mp4"}`;
}

function run(args, { onTime, signal } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn("nice", ["-n", "8", "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-progress", "pipe:1", "-nostats", ...args], { env, signal });
    let err = "";
    p.stderr.on("data", (d) => (err = (err + d).slice(-3000)));
    p.stdout.on("data", (d) => {
      const m = String(d).match(/out_time_us=(\d+)/g);
      if (m && onTime) onTime(Number(m[m.length - 1].split("=")[1]) / 1e6);
    });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").slice(-2).join(" / ") || `ffmpeg stopped (${code})`))));
  });
}
const probeDur = (file) =>
  new Promise((resolve) =>
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file], { env }, (e, out) => resolve(e ? 0 : Number(String(out).trim()) || 0)),
  );
let stabTool = null;
/** vid.stab when this ffmpeg was built with it (Homebrew's is not), else the built-in deshake. */
const hasVidstab = () =>
  (stabTool ??= new Promise((resolve) => execFile("ffmpeg", ["-hide_banner", "-filters"], { env }, (e, out) => resolve(!e && /vidstabdetect/.test(String(out))))));

const jobs = new Map();

export async function startFix(data, q) {
  const src = String(q.src ?? "").replace(/^\/+/, "");
  const full = path.resolve(data, src);
  if (!src || !full.startsWith(data + path.sep)) throw bad("Which file? (a path in the data folder)");
  if (!existsSync(full)) throw bad("That file is not there", 404);
  const a = Number(q.a),
    b = Number(q.b);
  if (!(a >= 0 && b > a && b - a <= 600)) throw bad("Send a and b (seconds, at most 10 minutes apart)");
  const tags = TAGS.filter((t) => Array.isArray(q.tags) && q.tags.includes(t));
  if (!tags.length) throw bad("Nothing to do");
  const kind = q.kind === "audio" ? "audio" : "video";
  const rel = fixPath(src, a, b, tags, kind);
  const out = path.join(data, rel);
  const had = jobs.get(rel);
  if (had?.state === "running") return { state: "running", progress: had.progress };
  if (had?.state === "error") {
    jobs.delete(rel);
    throw bad(had.error, 500);
  }
  if (existsSync(out)) {
    const d = had?.dur ?? (await probeDur(out));
    jobs.set(rel, { state: "ready", dur: d });
    return { state: "ready", src: rel, b: +(a + d).toFixed(4) };
  }
  const job = { state: "running", progress: 0 };
  jobs.set(rel, job);
  make(full, out, a, b, tags, kind, (f) => (job.progress = Math.max(job.progress, Math.min(0.99, f))))
    .then(async () => Object.assign(job, { state: "ready", dur: await probeDur(out) }))
    .catch((err) => Object.assign(job, { state: "error", error: `Could not process it: ${String(err.message ?? err)}` }));
  return { state: "running", progress: 0 };
}

async function make(file, out, a, b, tags, kind, progress) {
  await mkdir(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp${path.extname(out)}`;
  // never past the end of the source (a stretch widened to whole 5 s steps can reach beyond it)
  const whole = await probeDur(file);
  const len = (whole ? Math.min(b, whole) : b) - a;
  if (!(len > 0.02)) throw bad("That stretch is past the end of the file");
  const cut = ["-ss", a.toFixed(3), "-t", len.toFixed(3), "-i", file];
  try {
    if (kind === "audio") {
      const af = [tags.includes("nr") ? "afftdn=nf=-25:tn=1" : "", tags.includes("rev") ? "areverse" : ""].filter(Boolean).join(",");
      await run([...cut, "-vn", ...(af ? ["-af", af] : []), "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", "-y", tmp], { onTime: (t) => progress(t / len) });
      await rename(tmp, out);
      return;
    }
    const enc = ["-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-g", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
    const scale = "scale=w='if(lte(iw,ih),min(iw,1080),-2)':h='if(lte(iw,ih),-2,min(ih,1080))'";
    const clean = tags.filter((t) => t !== "rev");
    const rev = tags.includes("rev");
    // the clean-ups first, over the whole stretch (stabilizing needs the motion either side of a frame)
    let forward = null;
    if (clean.length) {
      const chain = [];
      let trf = null;
      if (clean.includes("stab")) {
        if (await hasVidstab()) {
          trf = `${tmp}.trf`;
          await run([...cut, "-vf", `vidstabdetect=shakiness=6:accuracy=12:result='${trf.replace(/'/g, "")}'`, "-f", "null", "-"], { onTime: (t) => progress((t / len) * 0.35) });
          chain.push(`vidstabtransform=input='${trf.replace(/'/g, "")}':smoothing=18:zoom=3`, "unsharp=5:5:0.5");
        } else chain.push("deshake=rx=48:ry=48:edge=mirror", "scale=iw*1.04:ih*1.04", "crop=iw/1.04:ih/1.04");
      }
      if (clean.includes("dn")) chain.push("hqdn3d=3:2.5:6:5");
      if (clean.includes("dfl")) chain.push("deflicker=size=7:mode=pm");
      chain.push(scale);
      forward = rev ? `${tmp}.fwd.mp4` : tmp;
      const p0 = trf ? 0.35 : 0;
      await run([...cut, "-vf", chain.join(","), ...enc, "-y", forward], { onTime: (t) => progress(p0 + (t / len) * ((rev ? 0.6 : 1) - p0)) });
      if (trf) await rm(trf, { force: true });
    }
    if (rev) {
      // reversed in pieces of 2 s (the reverse filter holds every frame of its input), joined last piece first
      const n = Math.ceil(len / 2 - 1e-6);
      const parts = [];
      const p0 = clean.length ? 0.6 : 0;
      for (let i = 0; i < n; i++) {
        const s = i * 2;
        const part = `${tmp}.r${i}.mp4`;
        const input = forward ? ["-ss", s.toFixed(3), "-t", Math.min(2, len - s).toFixed(3), "-i", forward] : ["-ss", (a + s).toFixed(3), "-t", Math.min(2, len - s).toFixed(3), "-i", file];
        await run([...input, "-vf", forward ? "reverse" : `${scale},reverse`, ...enc, "-y", part]);
        parts.push(part);
        progress(p0 + ((i + 1) / n) * (0.98 - p0));
      }
      const list = `${tmp}.txt`;
      await writeFile(list, parts.reverse().map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join("\n"));
      await run(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", "-y", tmp]);
      await Promise.all([...parts.map((p) => rm(p, { force: true })), rm(list, { force: true }), forward ? rm(forward, { force: true }) : null]);
    }
    await rename(tmp, out);
  } catch (err) {
    // the half-made copy and its pieces
    const stem = path.basename(tmp);
    for (const f of await readdir(path.dirname(tmp)).catch(() => [])) if (f.startsWith(stem)) await rm(path.join(path.dirname(tmp), f), { force: true });
    throw err;
  }
}

/**
 * For the export's sound (electron/studio-export.mjs): a sound clip's processed copy and where in it the clip starts,
 * when it asks for one and it is there; else null (the clip as it is).
 */
export async function soundFix(data, c) {
  const k = c.clean ?? {};
  const tags = [];
  if (k.noise) tags.push("nr");
  if (c.reverse) tags.push("rev");
  const src = String(c.src || c.film || "");
  if (!tags.length || !src) return null;
  const sp = Number(c.speed) > 0 ? Number(c.speed) : 1;
  const a = Math.max(0, Math.floor(Number(c.in) / 5) * 5);
  const b = Math.max(a + 5, Math.ceil((Number(c.in) + Number(c.dur) * sp - 1e-3) / 5) * 5);
  const file = path.join(data, fixPath(src, a, b, tags, "audio"));
  if (!existsSync(file)) return null;
  const end = a + (await probeDur(file));
  return { file, in: Math.max(0, c.reverse ? end - Number(c.in) - Number(c.dur) * sp : Number(c.in) - a) };
}

export async function freezeFrame(data, q) {
  const src = String(q.src ?? "").replace(/^\/+/, "");
  const full = path.resolve(data, src);
  if (!src || !full.startsWith(data + path.sep) || !existsSync(full)) throw bad("Which film? (a path in the data folder)");
  const t = Math.max(0, Number(q.t) || 0);
  const rel = `${studioOf(src)}/frames/${baseOf(src)}-${t.toFixed(3)}.jpg`;
  const out = path.join(data, rel);
  if (existsSync(out)) return { src: rel };
  await mkdir(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp.jpg`;
  await run(["-ss", t.toFixed(3), "-i", full, "-frames:v", "1", "-q:v", "2", "-y", tmp]);
  await rename(tmp, out);
  return { src: rel };
}
