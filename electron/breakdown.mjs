// The Studio's breakdown of a film (electron/breakdown.py) as background jobs: a proxy for scrubbing, a thumbnail
// sprite, the shots with keyframes, waveform peaks, the four stems, the hits in each, the beat grid, the words said
// (whisper), the named sound effects (PANNs) and the camera move per shot, kept in <film>-studio/.
//
// One heavy job runs at a time, under `nice`. A film's work is two jobs: the quick one (probe, proxy, sprite, shots,
// mix peaks; seconds) and the slow one (Demucs stems, hits, beats, words, sfx, moves). A newly asked-for film's quick
// job goes ahead of every queued slow job, so its pictures show up while another film's stems wait. Job state lives in
// memory; what is done lives in <film>-studio/manifest.json, which is also the cache (python skips stages it has already
// done for the same file, and a film whose manifest has every stage done never starts a job at all; a stage added
// later, like beats or words, sfx and moves, runs on its own for films broken down before it). words, sfx and moves
// never fail the job: with nothing found, or on an error, their fields are [].
//
// Cut-outs are made on demand, not in the breakdown: cutout() mattes the person in a stretch of a film with Apple
// Vision (electron/cutout.swift, compiled once) into a VP9 WebM with alpha, <film>-studio/cutouts/<in>-<dur>.webm.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { toolEnv } from "./tools.mjs";
import { fileURLToPath } from "node:url";

const VERSION = 1; // keep in step with VERSION in breakdown.py
// round 8 (F1): waveform and thumbnails first (seconds), then the light copy, then the shots; keep in step with breakdown.py
const QUICK = ["probe", "peaks", "sprite", "proxy", "shots"];
const SLOW = ["stems", "hits", "beats", "words", "sfx", "moves"];
const ORDER = [...QUICK, ...SLOW];
// Rough share of the total time per stage, for one overall progress figure.
const WEIGHT = { probe: 1, proxy: 5, sprite: 2, shots: 10, peaks: 1, stems: 65, hits: 14, beats: 2, words: 18, sfx: 12, moves: 3 };

let python = null;
let modelsHome = null;
/** The app's own Python (audio-env) and its models folder; called from server.mjs's setAudioEnv. */
export function setPython(audioEnv) {
  python = audioEnv ? path.join(audioEnv, "bin", "python") : null;
  modelsHome = audioEnv ? path.join(path.dirname(audioEnv), "audio-models") : null;
}

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "breakdown.py").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

/** <film without .mp4>-studio/ next to the film. */
export function outDir(film) {
  return film.replace(/\.[^./]+$/, "") + "-studio";
}

const jobs = new Map(); // film (absolute) -> { error, stage, progress, stageAt, phaseAt }
const queue = []; // [{ film, phase: "quick" | "slow" }]
let current = null; // { film, phase, child }

function job(film) {
  if (!jobs.has(film)) jobs.set(film, { error: null, stage: null, progress: 0 });
  return jobs.get(film);
}

async function readManifest(film) {
  try {
    return JSON.parse(await readFile(path.join(outDir(film), "manifest.json"), "utf8"));
  } catch {
    return null;
  }
}

/** Is the manifest for this very file (same mtime and size) and this version? */
async function fresh(film, m) {
  if (!m || m.version !== VERSION) return false;
  const s = await stat(film).catch(() => null);
  return !!s && m.source?.size === s.size && m.source?.mtime === Math.floor(s.mtimeMs);
}

/** Has the manifest every stage of `stages` done? (Its own `stage: "done"` predates any stage added since.) */
const has = (m, stages = ORDER) => !!m && stages.every((s) => m.done?.includes(s));

/** Paths in the manifest are relative to the -studio folder; the window wants them relative to the data folder. */
function relink(value, prefix) {
  if (Array.isArray(value)) return value.map((v) => relink(v, prefix));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = k === "src" && typeof v === "string" ? `${prefix}/${v}` : relink(v, prefix);
    return out;
  }
  return value;
}

function pump() {
  if (current || !queue.length) return;
  const next = queue.shift();
  const j = job(next.film);
  const stages = next.phase === "quick" ? QUICK : SLOW;
  j.stage = stages[0];
  j.progress = 0;
  j.stageAt = j.phaseAt = Date.now();
  const env = toolEnv({ PYTHONUNBUFFERED: "1", ...(modelsHome ? { HOME: modelsHome } : {}) });
  const child = spawn("nice", ["-n", "10", python, script, next.film, outDir(next.film), stages.join(",")], { env, stdio: ["ignore", "pipe", "pipe"] });
  current = { ...next, child };
  const tail = [];
  let buf = "";
  child.stderr.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      const m = line.match(/^PROGRESS (\w+) ([\d.]+)/);
      if (m) {
        if (j.stage !== m[1]) j.stageAt = Date.now();
        j.stage = m[1];
        j.progress = Number(m[2]);
      } else if (line.trim()) {
        tail.push(line);
        if (tail.length > 20) tail.shift();
      }
    }
  });
  child.stdout.resume();
  const finish = (code, err) => {
    if (current?.child !== child) return;
    current = null;
    if (code !== 0) {
      const said = tail.filter((l) => l.startsWith("ERROR ")).pop()?.replace(/^ERROR (\w+) /, "$1: ");
      j.error = err?.message ?? said ?? tail.pop() ?? `breakdown stopped (${code})`;
      // The slow job of a film whose quick job failed has nothing to work on.
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].film === next.film) queue.splice(i, 1);
    }
    pump();
  };
  child.on("error", (err) => finish(-1, err));
  child.on("close", (code) => finish(code));
}

/**
 * Rough seconds left: of the running stage (from how fast its progress moves) and until the picture is ready (the
 * proxy, the stage the Studio waits on before it can play). null while too early to say.
 */
function etaOf(j) {
  if (!j?.stage || !j.stageAt) return { eta: null, picture: null };
  const p = j.progress ?? 0;
  const spent = (Date.now() - j.stageAt) / 1000;
  const eta = p >= 0.03 && spent >= 1.5 ? Math.max(1, Math.round((spent * (1 - p)) / p)) : null;
  return { eta, picture: j.stage === "proxy" ? eta : QUICK.indexOf(j.stage) > QUICK.indexOf("proxy") || SLOW.includes(j.stage) ? 0 : null };
}

/** How many jobs run or wait before this film's first job. */
function ahead(film) {
  const i = queue.findIndex((q) => q.film === film);
  return i < 0 ? 0 : i + (current ? 1 : 0);
}

function where(film) {
  if (current?.film === film) return "running";
  if (queue.some((q) => q.film === film)) return "queued";
  return null;
}

/**
 * Start breaking `film` (absolute path) down, or nothing if it is done or under way. Returns its status.
 * `data` is the data folder (for relative paths in the answer).
 */
export async function start(data, film, { now = false } = {}) {
  // needs: the page offers to install them (electron/sound-setup.mjs) instead of only showing this
  if (!python || !existsSync(python)) throw Object.assign(new Error("The sound tools are not set up on this Mac."), { needs: "sound-tools", status: 424 });
  if (!(await stat(film).catch(() => null))) throw new Error("No such film");
  const m = await readManifest(film);
  const ok = await fresh(film, m);
  // round 8 (F1): a film the page asks for now (it is on screen) jumps the queue: its quick job goes first, ahead of
  // the films warmed in the background at start (prepareEditFilms), which otherwise kept it "waiting for another film"
  if (now && current?.film !== film) {
    const i = queue.findIndex((q) => q.film === film && q.phase === "quick");
    if (i > 0) queue.unshift(...queue.splice(i, 1));
  }
  if (where(film) || (ok && has(m))) return status(data, film, m);
  const j = job(film);
  j.error = null;
  j.stage = null;
  j.progress = 0;
  // Quick work goes before the first queued slow job; slow work to the back.
  const firstSlow = queue.findIndex((q) => q.phase === "slow");
  if (!(ok && has(m, QUICK))) queue.splice(now ? 0 : firstSlow < 0 ? queue.length : firstSlow, 0, { film, phase: "quick" });
  queue.push({ film, phase: "slow" });
  pump();
  return status(data, film);
}

/**
 * { state: "idle" | "queued" | "running" | "done" | "error", stage, progress (of that stage), overall, eta, picture, ahead,
 *   error, manifest }
 * `idle` means never asked for (or a manifest left over from an older file); manifest is what is there so far.
 */
export async function status(data, film, known) {
  const m0 = known ?? (await readManifest(film));
  const ok = await fresh(film, m0);
  const m = ok ? m0 : null;
  const j = jobs.get(film);
  const prefix = path.relative(data, outDir(film)).split(path.sep).join("/");
  let state = where(film);
  if (!state) state = j?.error ? "error" : has(m) ? "done" : "idle";
  const doneSet = new Set(m?.done ?? []);
  let overall = ORDER.reduce((a, s) => a + (doneSet.has(s) ? WEIGHT[s] : 0), 0);
  if (state === "running" && j?.stage && !doneSet.has(j.stage)) overall += WEIGHT[j.stage] * (j.progress ?? 0);
  overall /= ORDER.reduce((a, s) => a + WEIGHT[s], 0);
  const t = state === "running" ? etaOf(j) : { eta: null, picture: null };
  return {
    state,
    stage: state === "done" ? "done" : state === "running" ? j?.stage ?? null : state === "queued" ? "queued" : m?.stage ?? null,
    progress: state === "done" ? 1 : state === "running" ? +(j?.progress ?? 0).toFixed(3) : 0,
    overall: +overall.toFixed(3),
    // seconds left of this stage, and until the picture plays (0 once the proxy is there); null when unknown
    eta: t.eta,
    picture: m?.done?.includes("proxy") ? 0 : t.picture,
    // jobs before this film's own (other films' work), while it waits
    ahead: state === "queued" ? ahead(film) : 0,
    error: state === "error" ? j.error : null,
    manifest: m ? relink(m, prefix) : null,
  };
}

/** Stop the running job and forget the queue (the server is closing). */
export function stopAll() {
  queue.length = 0;
  if (current) {
    current.child.kill("SIGTERM");
    current = null;
  }
}

// Cut-outs ---------------------------------------------------------------------------------------------------------

const CUTOUT_FPS = 30;
const CUTOUT_SHORT = 480; // px on the short side (or the film's own, when smaller)
const swiftSource = path.join(path.dirname(fileURLToPath(import.meta.url)), "cutout.swift");
const cutoutsMaking = new Map(); // webm path -> promise
let tool = null; // promise of the compiled cutout binary

/** Run a program; resolves with its stderr, rejects with its last stderr line. */
function exec(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"], ...opts });
    let err = "";
    child.stderr.on("data", (c) => (err = (err + c.toString("utf8")).slice(-4000)));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(err) : reject(new Error(`${path.basename(cmd)}: ${err.trim().split("\n").pop() || `exit ${code}`}`))));
  });
}

/**
 * electron/cutout.swift compiled once (swiftc, -O) into ~/Library/Caches/Shutta/cutout-<hash of the source>, so a
 * changed source compiles again. The source is copied out first: inside the packaged app it sits in app.asar.
 */
function cutoutTool() {
  tool ??= (async () => {
    const src = await readFile(swiftSource, "utf8");
    const hash = createHash("sha1").update(src).digest("hex").slice(0, 12);
    const dir = path.join(os.homedir(), "Library", "Caches", "Shutta");
    const bin = path.join(dir, `cutout-${hash}`);
    if (await stat(bin).catch(() => null)) return bin;
    await mkdir(dir, { recursive: true });
    const copy = path.join(dir, `cutout-${hash}.swift`);
    await writeFile(copy, src);
    const tmp = `${bin}.${process.pid}.tmp`;
    await exec("/usr/bin/xcrun", ["swiftc", "-O", "-suppress-warnings", copy, "-o", tmp]).catch((e) => {
      throw new Error(`Cut-outs need Apple's Swift tools (xcode-select --install): ${e.message}`);
    });
    await rename(tmp, bin);
    await rm(copy, { force: true });
    return bin;
  })().catch((e) => {
    tool = null; // try again next time
    throw e;
  });
  return tool;
}

/** The film's shown size (turned the way it plays) and length: from its manifest, else ffprobe. */
async function frameOf(film) {
  const m = await readManifest(film);
  if (m?.w && m?.h && m?.dur && (await fresh(film, m))) return { w: m.w, h: m.h, dur: m.dur };
  const out = await new Promise((resolve, reject) => {
    const child = spawn("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "format=duration:stream=width,height:stream_side_data=rotation", "-of", "json", film], { env: toolEnv() });
    let s = "";
    child.stdout.on("data", (c) => (s += c));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(s) : reject(new Error("ffprobe could not read the film"))));
  });
  const p = JSON.parse(out);
  const v = p.streams?.[0];
  if (!v) throw new Error("No picture in this film");
  const rot = Math.abs(Number(v.side_data_list?.find((d) => "rotation" in d)?.rotation ?? 0));
  const turned = rot % 180 === 90;
  return { w: turned ? v.height : v.width, h: turned ? v.width : v.height, dur: Number(p.format?.duration) || 0 };
}

/**
 * The person in `dur` seconds of `film` from `a`, cut out: a VP9 WebM with alpha at 30 fps, 480 px on the short
 * side, in <film>-studio/cutouts/<a>-<dur>.webm (the cache: made once). Returns its path relative to `data`.
 * The matte is Apple Vision's person segmentation (electron/cutout.swift); ffmpeg encodes its RGBA frames.
 */
export async function cutout(data, film, a, dur) {
  a = Math.max(0, Number(a));
  dur = Number(dur);
  if (!Number.isFinite(a) || !Number.isFinite(dur) || dur <= 0 || dur > 20) throw Object.assign(new Error("A cut-out is 0 to 20 seconds long"), { status: 400 });
  a = Math.round(a * 100) / 100;
  dur = Math.round(dur * 100) / 100;
  const file = path.join(outDir(film), "cutouts", `${a}-${dur}.webm`);
  const rel = path.relative(data, file).split(path.sep).join("/");
  if (await stat(file).catch(() => null)) return rel;
  if (!cutoutsMaking.has(file)) cutoutsMaking.set(file, makeCutout(film, a, dur, file).finally(() => cutoutsMaking.delete(file)));
  await cutoutsMaking.get(file);
  return rel;
}

async function makeCutout(film, a, dur, file) {
  const bin = await cutoutTool();
  const f = await frameOf(film);
  if (f.dur && a >= f.dur) throw Object.assign(new Error("That is past the end of the film"), { status: 400 });
  const len = f.dur ? Math.min(dur, f.dur - a) : dur;
  const k = Math.min(1, CUTOUT_SHORT / Math.min(f.w, f.h));
  const even = (x) => Math.max(2, Math.round((x * k) / 2) * 2);
  const w = even(f.w);
  const h = even(f.h);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp.webm`;
  const env = toolEnv();
  const matte = spawn(bin, [film, String(a), String(len), String(w), String(h), String(CUTOUT_FPS)], { stdio: ["ignore", "pipe", "pipe"] });
  const enc = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-r", String(CUTOUT_FPS), "-i", "pipe:0", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-b:v", "0", "-crf", "32", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-an", "-y", tmp], { stdio: ["pipe", "ignore", "pipe"], env });
  matte.stdout.pipe(enc.stdin);
  enc.stdin.on("error", () => {}); // ffmpeg gone: its own error says why
  const ended = (child, name) =>
    new Promise((resolve, reject) => {
      let err = "";
      child.stderr.on("data", (c) => (err = (err + c.toString("utf8")).slice(-4000)));
      child.on("error", reject);
      child.on("close", (code) => {
        const said = err.split("\n").filter((l) => l.trim() && !l.startsWith("FRAME ")).pop();
        return code === 0 ? resolve() : reject(new Error(said ? said.replace(/^cutout: /, "") : `${name} stopped (${code})`));
      });
    });
  try {
    await Promise.all([ended(matte, "cutout"), ended(enc, "ffmpeg")]);
    await rename(tmp, file);
  } catch (e) {
    matte.kill("SIGTERM");
    enc.kill("SIGTERM");
    await rm(tmp, { force: true });
    throw e;
  }
}
