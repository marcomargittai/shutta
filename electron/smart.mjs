// The Studio's smart tools, on this Mac (no network, no credits):
// - track(): where the subject is in a stretch of a film (Auto reframe), or where one picked thing goes (Camera
//   tracking), with Apple Vision (electron/track.swift, compiled once like the cut-outs). Kept in <film>-studio/track/.
// - excerpt(): a stretch of a film as its own small mp4, to send to a video edit model (Edit with AI). <film>-studio/ai/.
// - smooth(): smooth slow motion, a stretch of a film slowed by `speed` with new frames in between (ffmpeg
//   minterpolate), made in the background and kept in <film>-studio/smooth/; the Studio plays it in place of the film
//   once it is there (src/studio/smart.ts).

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { outDir } from "./breakdown.mjs";
import { toolEnv } from "./tools.mjs";

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "track.swift");
let tool = null;

function exec(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err = (err + c).slice(-4000)));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error((err.trim().split("\n").filter((l) => !/sysctlbyname/.test(l)).pop() || `${path.basename(cmd)} stopped (${code})`).replace(/^track: /, "")))));
    opts.onChild?.(child);
  });
}

/** electron/track.swift compiled once into ~/Library/Caches/Shutta/track-<hash>; copied out of app.asar first. */
function trackTool() {
  tool ??= (async () => {
    const src = await readFile(source, "utf8");
    const hash = createHash("sha1").update(src).digest("hex").slice(0, 12);
    const dir = path.join(os.homedir(), "Library", "Caches", "Shutta");
    const bin = path.join(dir, `track-${hash}`);
    if (await stat(bin).catch(() => null)) return bin;
    await mkdir(dir, { recursive: true });
    const copy = path.join(dir, `track-${hash}.swift`);
    await writeFile(copy, src);
    const tmp = `${bin}.${process.pid}.tmp`;
    await exec("/usr/bin/xcrun", ["swiftc", "-O", "-suppress-warnings", copy, "-o", tmp]).catch((e) => {
      throw new Error(`Tracking needs Apple's Swift tools (xcode-select --install): ${e.message}`);
    });
    await rename(tmp, bin);
    await rm(copy, { force: true });
    return bin;
  })().catch((e) => {
    tool = null;
    throw e;
  });
  return tool;
}

const r2 = (x) => Math.round(Number(x) * 100) / 100;
const making = new Map(); // file -> promise

/**
 * Where the subject is, `fps` times a second over `dur` seconds of `film` (absolute) from `a`: [{ t (film seconds),
 * x, y, w, h (0..1 from the top left), c, k }]. box: { x, y, w, h } follows that box instead of finding the subject.
 */
export async function track(film, a, dur, { box, fps } = {}) {
  a = r2(Math.max(0, Number(a)));
  dur = r2(Number(dur));
  if (!(dur > 0 && dur <= 120)) throw Object.assign(new Error("Track 0 to 120 seconds"), { status: 400 });
  const rate = Math.max(1, Math.min(30, Number(fps) || (box ? 15 : 4)));
  const b = box && ["x", "y", "w", "h"].every((k) => Number.isFinite(Number(box[k]))) ? ["x", "y", "w", "h"].map((k) => Math.max(0, Math.min(1, Number(box[k]))).toFixed(3)) : null;
  if (box && (!b || Number(b[2]) < 0.01 || Number(b[3]) < 0.01)) throw Object.assign(new Error("Pick a box around the subject"), { status: 400 });
  const key = b ? `box-${b.join("-")}` : "subject";
  const file = path.join(outDir(film), "track", `${a}-${dur}-${rate}-${key}.json`);
  const known = await readFile(file, "utf8").catch(() => null);
  if (known) return JSON.parse(known);
  if (!making.has(file))
    making.set(
      file,
      (async () => {
        const bin = await trackTool();
        const out = await exec(bin, [film, String(a), String(dur), String(rate), ...(b ? ["box", ...b] : ["subject"])]);
        const pts = out
          .split("\n")
          .filter((l) => l.startsWith("{"))
          .map((l) => JSON.parse(l));
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(`${file}.tmp`, JSON.stringify(pts));
        await rename(`${file}.tmp`, file);
        return pts;
      })().finally(() => making.delete(file)),
    );
  return making.get(file);
}

/** A stretch of a film as its own mp4 (720p at most, with its sound), for a video edit model. Data-relative path. */
export async function excerpt(data, film, a, dur) {
  a = r2(Math.max(0, Number(a)));
  dur = r2(Number(dur));
  if (!(dur >= 0.5 && dur <= 30)) throw Object.assign(new Error("Pick 0.5 to 30 seconds"), { status: 400 });
  const file = path.join(outDir(film), "ai", `${a}-${dur}.mp4`);
  const rel = path.relative(data, file).split(path.sep).join("/");
  if (await stat(file).catch(() => null)) return rel;
  if (!making.has(file))
    making.set(
      file,
      (async () => {
        await mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp.mp4`;
        const pre = Math.max(0, a - 3);
        await exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-ss", pre.toFixed(3), "-i", film, "-ss", (a - pre).toFixed(3), "-t", String(dur), "-vf", "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-y", tmp], { env: toolEnv() });
        await rename(tmp, file);
      })().finally(() => making.delete(file)),
    );
  await making.get(file);
  return rel;
}

// Smooth slow motion -------------------------------------------------------------------------------------------------

const smoothJobs = new Map(); // file -> { state, progress, error, child }

/** The file smooth slow motion makes for `srcDur` seconds of `film` from `a`, slowed to `speed` (< 1). */
function smoothFile(film, a, srcDur, speed) {
  return path.join(outDir(film), "smooth", `${r2(a)}-${r2(srcDur)}-${Math.round(speed * 1000) / 1000}.mp4`);
}

/**
 * Where the smooth copy stands: { state: "done", src } | { state: "running", progress } | { state: "error", error } |
 * { state: "idle" }. start: begin making it when it is not there (one at a time per file).
 */
export async function smooth(data, film, a, srcDur, speed, startIt = false) {
  a = Math.max(0, Number(a));
  srcDur = Number(srcDur);
  speed = Number(speed);
  if (!(srcDur > 0 && srcDur <= 60)) throw Object.assign(new Error("Smooth slow motion takes 0 to 60 seconds of a film"), { status: 400 });
  if (!(speed >= 0.05 && speed < 1)) throw Object.assign(new Error("Smooth slow motion is for clips slower than 1x"), { status: 400 });
  const file = smoothFile(film, a, srcDur, speed);
  const rel = path.relative(data, file).split(path.sep).join("/");
  if (await stat(file).catch(() => null)) return { state: "done", src: rel };
  const job = smoothJobs.get(file);
  if (job) return { state: job.state, progress: job.progress, error: job.error };
  if (!startIt) return { state: "idle" };
  const j = { state: "running", progress: 0, error: null, child: null };
  smoothJobs.set(file, j);
  const out = r2(srcDur / speed);
  void (async () => {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp.mp4`;
    // the stretch as input (-ss and -t before -i: exact with re-encoding), then stretch time first, then make the missing frames from the motion between the real ones (30 fps out)
    const vf = `scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)',setpts=(PTS-STARTPTS)/${speed},minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`;
    try {
      await new Promise((resolve, reject) => {
        const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-progress", "pipe:1", "-ss", a.toFixed(3), "-t", String(r2(srcDur)), "-i", film, "-vf", vf, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-y", tmp], { stdio: ["ignore", "pipe", "pipe"], env: toolEnv() });
        j.child = child;
        let err = "";
        child.stdout.on("data", (c) => {
          const m = String(c).match(/out_time_us=(\d+)/g);
          if (m) j.progress = Math.min(0.99, Number(m[m.length - 1].split("=")[1]) / 1e6 / out);
        });
        child.stderr.on("data", (c) => (err = (err + c).slice(-2000)));
        child.on("error", reject);
        child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || `ffmpeg stopped (${code})`))));
      });
      await rename(tmp, file);
      smoothJobs.delete(file);
    } catch (e) {
      await rm(tmp, { force: true });
      j.state = "error";
      j.error = String(e.message ?? e);
      setTimeout(() => smoothJobs.delete(file), 60_000);
    }
  })();
  return { state: "running", progress: 0 };
}

/** Stop every smooth copy being made (the server is closing). */
export function stopSmart() {
  for (const j of smoothJobs.values()) j.child?.kill("SIGTERM");
}
