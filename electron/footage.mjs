// Footage for review: raw clips (a folder of phone or camera files) onto a page of the board, ready for the Review
// view. Each clip gets a light copy (720p H.264, made with ffmpeg one file at a time, in the background) in
// media/<board>/footage/, and a video node on the page, laid out in a grid in the order the files were given.
// The original is never touched or copied; its absolute path stays on the node as `original`.
//
//   POST /api/footage?board=<id>   { files?: ["/abs/IMG_1.MOV", ...], folder?: "/abs/dir", page?: "<page id or name>" }
//                                  queues them; answers { queued, skipped, page } at once
//   POST /api/footage/upload?board=<id>&name=<file name>&page=<page>   the file as the body (streamed to a temp file,
//                                  removed once its copy is made)
//   GET  /api/footage?board=<id>   { running, total, done, failed: [{ file, error }], current: { name, progress } | null,
//                                  eta: seconds | null, page }
//
// A clip already on the board (same `original`) is skipped; a copy already made is reused, so a rerun is cheap.

import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { toolEnv } from "./tools.mjs";
import { pipeline } from "node:stream/promises";

const ENV = toolEnv();
const FILM = /\.(mov|mp4|m4v|mkv|webm|avi|mts|m2ts)$/i;
const COLS = 8;
const CARD_W = 200;
const GAP = 24;
const ROW_H = Math.round((CARD_W * 16) / 9);

/** board -> where its import stands */
const jobs = new Map();
/** one file at a time, every board in one line */
const line = [];
let working = false;

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "clip";
const exists = (p) => stat(p).then((s) => s, () => null);

function probe(file) {
  return new Promise((resolve) =>
    execFile(
      "ffprobe",
      ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation:format=duration:format_tags=creation_time,com.apple.quicktime.creationdate", "-of", "json", file],
      { env: ENV, maxBuffer: 8 << 20 },
      (err, out) => {
        if (err) return resolve(null);
        try {
          const j = JSON.parse(out);
          const s = j.streams?.[0] ?? {};
          const rot = Math.abs(Number(s.side_data_list?.find((d) => d.rotation != null)?.rotation ?? 0)) % 180 === 90;
          const tags = j.format?.tags ?? {};
          resolve({
            w: rot ? s.height : s.width,
            h: rot ? s.width : s.height,
            duration: Number(j.format?.duration) || null,
            taken: tags["com.apple.quicktime.creationdate"] ?? tags.creation_time ?? null,
          });
        } catch {
          resolve(null);
        }
      },
    ),
  );
}

/** The light copy: 720p on the short side (never larger than the original), H.264 + AAC, ready to seek. */
function proxy(input, output, duration, onProgress, encoder = "h264_videotoolbox") {
  const scale = "scale=w='if(gt(iw,ih),-2,min(720,iw))':h='if(gt(iw,ih),min(720,ih),-2)':out_color_matrix=bt709:out_range=tv,format=yuv420p";
  const video = encoder === "h264_videotoolbox" ? ["-c:v", "h264_videotoolbox", "-b:v", "3500k"] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23"];
  const args = [
    "-n", "5", "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
    // the Mac's video decoder (phone HEVC is heavy to decode on the processor); frames come back for scaling
    ...(encoder === "h264_videotoolbox" ? ["-hwaccel", "videotoolbox"] : []), "-i", input,
    "-map", "0:v:0", "-map", "0:a:0?", "-vf", scale, ...video,
    "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", output,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("nice", args, { env: ENV, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stdout.on("data", (c) => {
      const m = /out_time_us=(\d+)/g;
      let k, last = null;
      while ((k = m.exec(c.toString("utf8")))) last = Number(k[1]);
      if (last != null && duration) onProgress(Math.min(1, last / 1e6 / duration));
    });
    child.stderr.on("data", (c) => (err = (err + c.toString("utf8")).slice(-2000)));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || `ffmpeg ${code}`))));
  });
}

const boardFile = (data, board) => path.join(data, "boards", `${board}.json`);

/** The page these clips go on: by id, else by name, else a new page with that name. Changes `b.pages`. */
function pageOf(b, want) {
  if (!b.pages?.length) b.pages = [{ id: "main", name: "Board" }];
  const w = String(want || "Footage");
  const hit = b.pages.find((p) => p.id === w) ?? b.pages.find((p) => p.name.toLowerCase() === w.toLowerCase());
  if (hit) return hit.id;
  let id = slug(w);
  for (let i = 2; b.pages.some((p) => p.id === id); i++) id = `${slug(w)}-${i}`;
  b.pages.push({ id, name: w });
  return id;
}

/** Where the next footage card on a page goes: a grid of COLS, below whatever else is on the page. */
function slotOn(b, page) {
  const first = b.pages?.[0]?.id ?? "main";
  const on = b.nodes.filter((n) => (n.page ?? first) === page);
  const ours = on.filter((n) => n.type === "video" && n.id.startsWith("ft-"));
  let x0 = 0,
    y0 = 0;
  if (ours.length) {
    x0 = Math.min(...ours.map((n) => n.x));
    y0 = Math.min(...ours.map((n) => n.y));
  } else if (on.length) {
    x0 = Math.min(...on.map((n) => n.x));
    y0 = Math.max(...on.map((n) => n.y + n.h)) + 200;
  }
  // rows as tall as a portrait phone clip, so every card has its own place whatever its shape
  const i = ours.length;
  const y = y0 + Math.floor(i / COLS) * (ROW_H + GAP);
  return { x: x0 + (i % COLS) * (CARD_W + GAP), y };
}

/** Read the board, change it, write it whole (temp file + rename): the app re-reads before its own saves. */
async function editBoard(data, board, change) {
  const file = boardFile(data, board);
  const b = JSON.parse(await readFile(file, "utf8"));
  b.nodes ??= [];
  const out = change(b);
  if (out === false) return;
  const tmp = `${file}.${process.pid}.footage.tmp`;
  await writeFile(tmp, `${JSON.stringify(b, null, 2)}\n`);
  await rename(tmp, file);
}

async function work(data) {
  if (working) return;
  working = true;
  try {
    for (let item; (item = line.shift()); ) {
      const job = jobs.get(item.board);
      job.current = { name: item.name, progress: 0 };
      try {
        await one(data, item, job);
      } catch (err) {
        job.failed.push({ file: item.original ?? item.name, error: String(err.message ?? err) });
      } finally {
        if (item.temp) await rm(item.input, { force: true });
        job.done++;
        job.current = null;
      }
    }
  } finally {
    working = false;
  }
  // a save from the app may have crossed one of ours: put back any card it lost
  setTimeout(() => {
    for (const [board, job] of jobs) void repair(data, board, job).catch(() => {});
  }, 2500);
}

async function repair(data, board, job) {
  if (!job.made.length) return;
  await editBoard(data, board, (b) => {
    const have = new Set(b.nodes.map((n) => n.id));
    const lost = job.made.filter((n) => !have.has(n.id));
    if (!lost.length) return false;
    b.nodes.push(...lost);
  });
}

async function one(data, item, job) {
  const b0 = JSON.parse(await readFile(boardFile(data, item.board), "utf8"));
  if (item.original && (b0.nodes ?? []).some((n) => n.original === item.original)) {
    job.skipped++;
    return;
  }
  const dir = path.join(data, "media", item.board, "footage");
  await mkdir(dir, { recursive: true });
  const base = slug(path.basename(item.name, path.extname(item.name)));
  const out = path.join(dir, `${base}.mp4`);
  const info = await probe(item.input);
  if (!info) throw new Error("Not a film ffmpeg can read");
  const made = await exists(out);
  if (!made || made.size === 0) {
    const tmp = path.join(dir, `.${base}.${process.pid}.tmp.mp4`);
    const tick = (p) => (job.current = { name: item.name, progress: p });
    try {
      await proxy(item.input, tmp, info.duration, tick);
    } catch {
      await proxy(item.input, tmp, info.duration, tick, "libx264");
    }
    await rename(tmp, out);
  }
  const small = (await probe(out)) ?? info;
  const w = CARD_W;
  const h = small.w && small.h ? Math.round((CARD_W * small.h) / small.w) : Math.round((CARD_W * 16) / 9);
  const src = path.relative(data, out).split(path.sep).join("/");
  await editBoard(data, item.board, (b) => {
    const page = pageOf(b, item.page);
    job.page = page;
    if (b.nodes.some((n) => n.src === src && (n.page ?? b.pages[0].id) === page)) return false;
    let id = `ft-${base}`;
    for (let i = 2; b.nodes.some((n) => n.id === id); i++) id = `ft-${base}-${i}`;
    const at = slotOn(b, page);
    const node = {
      id,
      type: "video",
      page,
      x: at.x,
      y: at.y,
      w,
      h,
      src,
      // no caption: text on the board is only what the user writes (the file's name is in `original` and `src`)
      ...(item.original ? { original: item.original } : {}),
      ...(small.duration ? { duration: Math.round(small.duration * 100) / 100 } : {}),
      ...(info.taken ? { taken: info.taken } : {}),
    };
    b.nodes.push(node);
    job.made.push(node);
  });
}

function jobFor(board) {
  let job = jobs.get(board);
  if (!job || (job.done >= job.total && !job.current)) {
    job = { total: 0, done: 0, skipped: 0, failed: [], current: null, started: Date.now(), made: [], page: null };
    jobs.set(board, job);
  }
  return job;
}

const home = (p) => (String(p).startsWith("~/") ? path.join(os.homedir(), String(p).slice(2)) : String(p));

/** Queue absolute paths (files, or every film in `folder`). */
export async function addFootage(data, board, { files, folder, page }) {
  if (!/^[\w-]+$/.test(board) || !(await exists(boardFile(data, board)))) throw new Error("No such board");
  let list = Array.isArray(files) ? files.map(home) : [];
  if (folder) {
    const dir = home(folder);
    list.push(...(await readdir(dir)).filter((f) => FILM.test(f) && !f.startsWith(".")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((f) => path.join(dir, f)));
  }
  const skipped = [];
  const ok = [];
  for (const f of list) {
    const full = path.resolve(f);
    const s = await exists(full);
    if (!path.isAbsolute(f) || !s?.isFile() || !FILM.test(full)) skipped.push(f);
    else ok.push(full);
  }
  const job = jobFor(board);
  for (const full of ok) line.push({ board, input: full, original: full, name: path.basename(full), page });
  job.total += ok.length;
  void work(data);
  return { queued: ok.length, skipped, page: page || "Footage" };
}

/** One uploaded file (the request body), streamed to a temp file, then queued like the others. */
export async function uploadFootage(data, board, name, page, req) {
  if (!/^[\w-]+$/.test(board) || !(await exists(boardFile(data, board)))) throw new Error("No such board");
  const clean = path.basename(String(name || "clip.mov")).replace(/[^\w.\- ]+/g, "-");
  if (!FILM.test(clean)) throw new Error("Not a film file");
  const dir = path.join(os.tmpdir(), "shutta-footage");
  await mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${clean}`);
  await pipeline(req, createWriteStream(tmp));
  const job = jobFor(board);
  line.push({ board, input: tmp, temp: true, name: clean, page });
  job.total++;
  void work(data);
  return { queued: 1 };
}

/** Where this board's import stands. */
export function footageStatus(board) {
  const job = jobs.get(board);
  if (!job) return { running: false, total: 0, done: 0, skipped: 0, failed: [], current: null, eta: null, page: null };
  const running = job.done < job.total || !!job.current;
  const elapsed = (Date.now() - job.started) / 1000;
  const doneish = job.done + (job.current?.progress ?? 0);
  const eta = running && doneish > 0.2 ? Math.round((elapsed / doneish) * (job.total - doneish)) : null;
  return { running, total: job.total, done: job.done, skipped: job.skipped, failed: job.failed, current: job.current, eta, page: job.page };
}
