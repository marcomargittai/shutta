// Small pictures for the board: /files/<path>?w=<px> answers a JPEG (a PNG stays a PNG) no wider than w: a picture
// made smaller, or a film's frame at ?t=<seconds> (0.1 s by default). Made once with ffmpeg and kept in
// ~/Library/Caches/Shutta/thumbs/, keyed by the file, its size and mtime (a changed file makes a new one). The board
// shows hundreds of shot frames a few hundred pixels wide; their own files are 0.5 MB each, and iCloud often keeps
// them off this Mac, so every first look waited on a download. The cache is outside the data folder on purpose: not
// synced, never taken away by iCloud, and safe to throw away at any time.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { toolEnv } from "./tools.mjs";

const dir = path.join(os.homedir(), "Library", "Caches", "Shutta", "thumbs");
const SIZES = [160, 320, 480, 640, 960, 1280];
const PICTURE = /\.(jpe?g|png|webp)$/i;
const FILM = /\.(mp4|mov|m4v|webm)$/i;
const PDF = /\.pdf$/i;
const making = new Map(); // cache file -> promise
const failed = new Map(); // cache file -> when making it failed (not tried again for a while)
// Two lines, each with its own limit: files on this Mac (ffmpeg, quick) and files iCloud has taken off this Mac (they
// wait on the download, not the processor). The newest ask goes first: it is what is on screen now.
const lines = { here: { running: 0, limit: 3, waiting: [] }, away: { running: 0, limit: 6, waiting: [] } };

/** Can this file have a small version? */
export const thumbable = (full) => PICTURE.test(full) || FILM.test(full) || PDF.test(full);

/** A PDF's first page as a JPEG no wider than w (macOS sips draws it). */
function pdfPage(full, w, out) {
  return new Promise((resolve, reject) => {
    const child = spawn("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "80", "-Z", String(w), full, "--out", out], { stdio: "ignore" });
    const stop = setTimeout(() => child.kill("SIGKILL"), 60000);
    child.on("error", (e) => (clearTimeout(stop), reject(e)));
    child.on("close", (code) => (clearTimeout(stop), code === 0 ? resolve() : reject(new Error(`sips ${code}`))));
  });
}

/** ffmpeg in its line; every run is stopped after a while (a download that never comes). */
function run(args, away) {
  const line = away ? lines.away : lines.here;
  const ms = away ? 300000 : 60000;
  return new Promise((resolve, reject) => {
    const go = () => {
      line.running++;
      const env = toolEnv();
      const child = spawn("nice", ["-n", "5", "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", ...args], { env, stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      child.stderr.on("data", (c) => (err = (err + c.toString("utf8")).slice(-2000)));
      const stop = setTimeout(() => child.kill("SIGKILL"), ms);
      let over = false;
      const done = (e) => {
        if (over) return;
        over = true;
        clearTimeout(stop);
        line.running--;
        line.waiting.pop()?.();
        if (e) reject(e);
        else resolve();
      };
      child.on("error", done);
      child.on("close", (code) => done(code === 0 ? null : new Error(err.trim().split("\n").pop() || `ffmpeg ${code}`)));
    };
    if (line.running < line.limit) go();
    else line.waiting.push(go);
  });
}

/** A cut-out (a VP9 WebM with alpha, round 5): its small copies keep the alpha, as PNGs. */
const cutout = (full) => /[\\/]cutouts[\\/][^\\/]+\.webm$/i.test(full);
const extOf = (full) => (/\.png$/i.test(full) || cutout(full) ? "png" : "jpg");

const keyed = (full, s, w, at, ext) => {
  const key = createHash("sha1").update(`${full}|${s.size}|${Math.floor(s.mtimeMs)}|${w}|${at}`).digest("hex");
  return path.join(dir, key.slice(0, 2), `${key}.${ext}`);
};
const LOW = SIZES[0];

/** The small version of `full` if it is made already (never makes one): its path, or null. */
export async function cachedThumb(full, wanted, t) {
  if (!thumbable(full)) return null;
  const s = await stat(full).catch(() => null);
  if (!s?.isFile()) return null;
  const w = SIZES.find((x) => x >= wanted) ?? SIZES.at(-1);
  const at = FILM.test(full) ? Math.max(0, Number.isFinite(t) ? Math.round(t * 10) / 10 : 0.1) : 0;
  const out = keyed(full, s, w, at, extOf(full));
  return (await stat(out).catch(() => null)) ? out : null;
}

/**
 * The small version of `full` (absolute), made if needed. Returns its path, or null when the original should be sent
 * as it is (not a picture or film, or an error making it: the board then shows the full file, as before).
 *
 * The board asks for the smallest copy first (it is on screen at once) and a sharper one next: whichever is made
 * first, the same ffmpeg run makes the smallest one too, so the original is read once.
 */
export async function thumb(full, wanted, t) {
  if (!thumbable(full)) return null;
  const s = await stat(full).catch(() => null);
  if (!s?.isFile()) return null;
  // a few fixed widths, so one picture has a few cached sizes, not one per zoom step
  const w = SIZES.find((x) => x >= wanted) ?? SIZES.at(-1);
  const film = FILM.test(full);
  const at = film ? Math.max(0, Number.isFinite(t) ? Math.round(t * 10) / 10 : 0.1) : 0;
  // a PNG may see through (logos): it stays a PNG
  const ext = extOf(full);
  const out = keyed(full, s, w, at, ext);
  if (await stat(out).catch(() => null)) return out;
  if (Date.now() - (failed.get(out) ?? 0) < 300000) return null;
  if (PDF.test(full) && !making.has(out)) {
    const job = (async () => {
      await mkdir(path.dirname(out), { recursive: true });
      const tmp = `${out}.${process.pid}.tmp.jpg`;
      try {
        await pdfPage(full, w, tmp);
        await rename(tmp, out);
        return out;
      } catch {
        await rm(tmp, { force: true });
        failed.set(out, Date.now());
        return null;
      }
    })().finally(() => making.delete(out));
    making.set(out, job);
  }
  if (!making.has(out)) {
    const low = w === LOW ? null : keyed(full, s, LOW, at, ext);
    const withLow = low && !making.has(low) && !(await stat(low).catch(() => null));
    const job = (async () => {
      await mkdir(path.dirname(out), { recursive: true });
      const tmp = `${out}.${process.pid}.tmp.${ext}`;
      const tmpLow = withLow ? `${low}.${process.pid}.tmp.${ext}` : null;
      if (tmpLow) await mkdir(path.dirname(low), { recursive: true });
      // never larger than the original; even sizes for the encoder
      const scale = (x) => `scale='min(${x},iw)':-2:flags=bicubic`;
      const q = ext === "jpg" ? ["-q:v", "4"] : [];
      const args = [...(film ? ["-ss", String(at)] : []), ...(cutout(full) ? ["-c:v", "libvpx-vp9"] : []), "-i", full];
      if (tmpLow) args.push("-filter_complex", `[0:v]split=2[a][b];[a]${scale(w)}[o];[b]${scale(LOW)}[l]`, "-map", "[o]", "-frames:v", "1", ...q, "-y", tmp, "-map", "[l]", "-frames:v", "1", ...q, "-y", tmpLow);
      else args.push("-frames:v", "1", "-vf", scale(w), ...q, "-y", tmp);
      try {
        await run(args, s.size > 0 && s.blocks === 0);
        await rename(tmp, out);
        if (tmpLow) await rename(tmpLow, low).catch(() => {});
        return out;
      } catch {
        await rm(tmp, { force: true });
        if (tmpLow) await rm(tmpLow, { force: true });
        failed.set(out, Date.now());
        return null;
      }
    })().finally(() => making.delete(out));
    making.set(out, job);
  }
  return making.get(out);
}

// Light copies of films, for playing at once while the full film loads under it (the board's film cards): 540p, no
// sound (cards play muted), made once in the background and kept next to the small pictures.
const BIG = 24 * 1024 * 1024;
const lightLine = { running: 0, limit: 1, waiting: [] };
const lights = new Map(); // cache file -> promise

const lightPath = (full, s) => keyed(full, s, "light540", 0, "mp4");

/** The light copy of a film if it is made already, else null. */
export async function lightOf(full) {
  if (!FILM.test(full)) return null;
  const s = await stat(full).catch(() => null);
  if (!s?.isFile()) return null;
  const out = lightPath(full, s);
  return (await stat(out).catch(() => null)) ? out : null;
}

/** Make the light copy (once). Resolves to its path, or null on failure. */
function makeLight(full, s) {
  const out = lightPath(full, s);
  if (lights.has(out)) return lights.get(out);
  if (Date.now() - (failed.get(out) ?? 0) < 600000) return Promise.resolve(null);
  const job = (async () => {
    await mkdir(path.dirname(out), { recursive: true });
    const tmp = `${out}.${process.pid}.tmp.mp4`;
    const go = () =>
      new Promise((resolve, reject) => {
        lightLine.running++;
        const env = toolEnv();
        // the Mac's own encoder: a 1 min film takes a few seconds
        const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", full, "-an", "-vf", "scale=-2:'min(540,ih)'", "-c:v", "h264_videotoolbox", "-b:v", "1400k", "-movflags", "+faststart", "-y", tmp];
        const child = spawn("ffmpeg", args, { env, stdio: "ignore" });
        const stop = setTimeout(() => child.kill("SIGKILL"), 600000);
        child.on("error", reject);
        child.on("close", (code) => {
          clearTimeout(stop);
          lightLine.running--;
          lightLine.waiting.shift()?.();
          code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}`));
        });
      });
    try {
      await new Promise((ok) => (lightLine.running < lightLine.limit ? ok() : lightLine.waiting.push(ok)));
      await go();
      await rename(tmp, out);
      return out;
    } catch {
      await rm(tmp, { force: true });
      failed.set(out, Date.now());
      return null;
    }
  })().finally(() => lights.delete(out));
  lights.set(out, job);
  return job;
}

/**
 * How a film card should start playing `full`: with its light copy (`light: true`) when one helps (a large film, or a
 * guest far away through the tunnel) and it is made, else with the film itself. A light copy that is not made yet is
 * started in the background for next time; a guest waits for it a little, since the full film is slow to reach them.
 */
export async function filmPlan(full, guest) {
  if (!FILM.test(full)) return { light: false };
  const s = await stat(full).catch(() => null);
  if (!s?.isFile()) return { light: false };
  if (!guest && s.size < BIG) return { light: false };
  if (await stat(lightPath(full, s)).catch(() => null)) return { light: true };
  // a file iCloud has taken off this Mac would be downloaded for it: the full film is no slower
  if (s.size > 0 && s.blocks === 0) return { light: false };
  const job = makeLight(full, s);
  if (!guest) return { light: false };
  const made = await Promise.race([job, new Promise((r) => setTimeout(() => r(null), 15000))]);
  return { light: !!made };
}
