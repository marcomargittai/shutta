// Blurred previews in the board file: before any picture loads, every card shows a soft blur of its own colours.
//
// Each board file keeps `previews`: { "<src>": "<base64>" }, one entry per picture or film file its cards show. An
// entry is a tiny colour sketch of the picture (a film: its first frame): two bytes for its width and height in
// pixels (5 on the long side), then that many RGB pixels, about 30 characters in all. The board stretches it into a
// blur at the card's size. Kept by file, beside the cards, not on them: several cards can share a file, and making
// previews never marks cards as changed or lands in undo.
//
// Made here in the background from the small copies electron/thumbs.mjs keeps (made if missing), one at a time. A
// file iCloud has taken off this Mac is left until its small copy exists (never downloaded for a preview). Written
// back in one synchronous read, change and write, so a save from the board or Claude in between is never lost.

import { spawn } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { cachedThumb, thumb, thumbable } from "./thumbs.mjs";

const LONG = 5;
const FILM = /\.(mp4|mov|m4v|webm)$/i;
const queued = new Set(); // boards waiting for a pass
let running = false;
let stopped = false;
const skipped = new Map(); // src -> when it could not be made (tried again after a while)

/** The file a card's `src` points at: relative to the data folder, or with a leading slash in <data>/public/. */
const fileOf = (data, src) => (src.startsWith("/") ? path.join(data, "public", src) : path.join(data, src));

/** The grid size for a card of w by h. */
function grid(w, h) {
  const a = w > 0 && h > 0 ? w / h : 1;
  return a >= 1 ? [LONG, Math.max(2, Math.round(LONG / a))] : [Math.max(2, Math.round(LONG * a)), LONG];
}

/** The sketch of one picture (absolute path of a small copy), or null. */
function sketch(small, gw, gh) {
  return new Promise((resolve) => {
    const env = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` };
    const child = spawn("nice", ["-n", "10", "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-i", small, "-frames:v", "1", "-vf", `scale=${gw}:${gh}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { env, stdio: ["ignore", "pipe", "ignore"] });
    const parts = [];
    child.stdout.on("data", (c) => parts.push(c));
    const stop = setTimeout(() => child.kill("SIGKILL"), 20000);
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      clearTimeout(stop);
      const px = Buffer.concat(parts);
      if (code !== 0 || px.length < gw * gh * 3) return resolve(null);
      resolve(Buffer.concat([Buffer.from([gw, gh]), px.subarray(0, gw * gh * 3)]).toString("base64"));
    });
  });
}

/** What the board's cards show: src -> the card's size (the first card with it). */
function wanted(board) {
  const out = new Map();
  for (const n of board.nodes ?? []) {
    if ((n.type !== "image" && n.type !== "video") || n.whole || typeof n.src !== "string" || !n.src) continue;
    if (!out.has(n.src)) out.set(n.src, [n.w, n.h]);
  }
  return out;
}

/** Fill in the missing previews of one board; writes every few seconds while it works, so they show as they come. */
async function pass(data, id) {
  const file = path.join(data, "boards", `${id}.json`);
  let board;
  try {
    board = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return;
  }
  const want = wanted(board);
  const have = board.previews ?? {};
  const fresh = {};
  let lastWrite = Date.now();
  let count = 0;
  const write = () => {
    // one synchronous read, change and write: nothing else can save in between
    try {
      const now = JSON.parse(readFileSync(file, "utf8"));
      const still = wanted(now);
      const previews = {};
      for (const [src, b] of Object.entries({ ...(now.previews ?? {}), ...fresh })) if (still.has(src)) previews[src] = b;
      if (JSON.stringify(previews) === JSON.stringify(now.previews ?? {})) return;
      now.previews = previews;
      const tmp = `${file}.${process.pid}.previews.tmp`;
      writeFileSync(tmp, `${JSON.stringify(now, null, 2)}\n`);
      renameSync(tmp, file);
    } catch {}
  };
  const stale = Object.keys(have).some((src) => !want.has(src));
  for (const [src, [w, h]] of want) {
    if (stopped) return;
    if (have[src] || Date.now() - (skipped.get(src) ?? 0) < 600000) continue;
    const full = fileOf(data, src);
    if (!thumbable(full)) continue;
    const t = FILM.test(full) ? 0.1 : undefined;
    const s = await stat(full).catch(() => null);
    if (!s?.isFile()) {
      skipped.set(src, Date.now());
      continue;
    }
    // never download a file from iCloud for its preview
    const small = (await cachedThumb(full, 160, t)) ?? (s.size > 0 && s.blocks === 0 ? null : await thumb(full, 160, t));
    const [gw, gh] = grid(w, h);
    const b = small ? await sketch(small, gw, gh) : null;
    if (!b) {
      skipped.set(src, Date.now());
      continue;
    }
    fresh[src] = b;
    count++;
    if (Date.now() - lastWrite > 4000) {
      write();
      lastWrite = Date.now();
    }
  }
  if (count || stale) write();
}

async function drain(data) {
  if (running) return;
  running = true;
  try {
    while (queued.size && !stopped) {
      const id = queued.values().next().value;
      queued.delete(id);
      await pass(data, id).catch(() => {});
    }
  } finally {
    running = false;
  }
}

/** Fill in a board's previews soon (it changed: new cards may have come). */
export function previewBoard(data, id) {
  if (!/^[\w-]+$/.test(id)) return;
  queued.add(id);
  void drain(data);
}

/** Every board, once (at startup). Returns the stop. */
export function previewAll(data) {
  stopped = false;
  const all = () =>
    void readdir(path.join(data, "boards"))
      .then((files) => {
        for (const f of files) if (f.endsWith(".json")) queued.add(f.slice(0, -5));
        return drain(data);
      })
      .catch(() => {});
  all();
  // files iCloud had taken off this Mac get theirs once their small copy exists (you looked at them): look again now
  // and then (cheap: only files without one are checked, and only their cached small copies)
  const again = setInterval(all, 600000);
  return () => {
    stopped = true;
    clearInterval(again);
  };
}

