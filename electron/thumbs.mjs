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

const dir = path.join(os.homedir(), "Library", "Caches", "Shutta", "thumbs");
const SIZES = [160, 320, 480, 640, 960, 1280];
const PICTURE = /\.(jpe?g|png|webp)$/i;
const FILM = /\.(mp4|mov|m4v|webm)$/i;
const making = new Map(); // cache file -> promise
const failed = new Map(); // cache file -> when making it failed (not tried again for a while)
// Two lines, each with its own limit: files on this Mac (ffmpeg, quick) and files iCloud has taken off this Mac (they
// wait on the download, not the processor). The newest ask goes first: it is what is on screen now.
const lines = { here: { running: 0, limit: 3, waiting: [] }, away: { running: 0, limit: 6, waiting: [] } };

/** Can this file have a small version? */
export const thumbable = (full) => PICTURE.test(full) || FILM.test(full);

/** ffmpeg in its line; every run is stopped after a while (a download that never comes). */
function run(args, away) {
  const line = away ? lines.away : lines.here;
  const ms = away ? 300000 : 60000;
  return new Promise((resolve, reject) => {
    const go = () => {
      line.running++;
      const env = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` };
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

/**
 * The small version of `full` (absolute), made if needed. Returns its path, or null when the original should be sent
 * as it is (not a picture or film, or an error making it: the board then shows the full file, as before).
 */
export async function thumb(full, wanted, t) {
  if (!thumbable(full)) return null;
  const s = await stat(full).catch(() => null);
  if (!s?.isFile()) return null;
  // a few fixed widths, so one picture has a few cached sizes, not one per zoom step
  const w = SIZES.find((x) => x >= wanted) ?? SIZES.at(-1);
  const film = FILM.test(full);
  const at = film ? Math.max(0, Number.isFinite(t) ? Math.round(t * 10) / 10 : 0.1) : 0;
  const key = createHash("sha1").update(`${full}|${s.size}|${Math.floor(s.mtimeMs)}|${w}|${at}`).digest("hex");
  // a PNG may see through (logos): it stays a PNG
  const ext = /\.png$/i.test(full) ? "png" : "jpg";
  const out = path.join(dir, key.slice(0, 2), `${key}.${ext}`);
  if (await stat(out).catch(() => null)) return out;
  if (Date.now() - (failed.get(out) ?? 0) < 300000) return null;
  if (!making.has(out)) {
    const job = (async () => {
      await mkdir(path.dirname(out), { recursive: true });
      const tmp = `${out}.${process.pid}.tmp.${ext}`;
      // never larger than the original; even sizes for the encoder
      const scale = `scale='min(${w},iw)':-2:flags=bicubic`;
      try {
        await run([...(film ? ["-ss", String(at)] : []), "-i", full, "-frames:v", "1", "-vf", scale, ...(ext === "jpg" ? ["-q:v", "4"] : []), "-y", tmp], s.size > 0 && s.blocks === 0);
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
  return making.get(out);
}
