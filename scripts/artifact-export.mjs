#!/usr/bin/env node
/**
 * One Studio cut as a static page for a claude.ai artifact: the Studio on its own (vite.artifact.config.ts), the
 * cut, its films' breakdowns, and light copies of every file it plays.
 *
 *   node scripts/artifact-export.mjs --board new-project --cut vlog-film~v3 --out /path/to/folder
 *
 * Options: --size 540 (short side of the video copies; "proxy" reuses the Studio's own 360p proxies as they are),
 * --stems (bring every stem of every film, not only the ones the cut uses), --app http://127.0.0.1:3126 (the running
 * Shutta, read only; without it the files in the data folder are read), --data <folder> (default FILM_BOARD_DATA or
 * ~/Documents/Shutta).
 *
 * Writes into --out: index.html and app/ (the page), data.json (the cut and breakdowns; paths stay the app's own and
 * data.json says which copy plays for each), media/ (the copies), files.json ([{ as, path }] for a publish tool) and,
 * when it is more than one publish can take (64 MiB, 256 files), batches.json: [[{ as, path }], ...], the page first.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, "..");

// ---------- arguments ----------
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? def : args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true;
};
const board = opt("board");
const cut = opt("cut");
const outArg = opt("out");
if (!board || !cut || !outArg) {
  console.error("Usage: node scripts/artifact-export.mjs --board <board> --cut <cut id> --out <folder> [--size 540|720|proxy] [--stems]");
  process.exit(1);
}
const out = path.resolve(outArg);
const size = String(opt("size", "540"));
const allStems = !!opt("stems", false);
const app = String(opt("app", "http://127.0.0.1:3126"));
const data = path.resolve(String(opt("data", process.env.FILM_BOARD_DATA || path.join(os.homedir(), "Documents", "Shutta"))));
const MiB = 1024 * 1024;
const BATCH_BYTES = 60 * MiB;
const BATCH_FILES = 250;

const log = (...a) => console.log(...a);
const ask = async (p) => {
  try {
    const r = await fetch(`${app}${p}`, { signal: AbortSignal.timeout(4000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
};
const inData = (p) => path.join(data, p.startsWith("/") ? path.join("public", p) : p);
const safeId = (id) => id.replace(/[^a-zA-Z0-9_~-]/g, "_");

// ---------- the cut ----------
let edit = (await ask(`/api/studio/edit?board=${encodeURIComponent(board)}&id=${encodeURIComponent(cut)}`))?.edit;
if (edit) log(`Cut ${cut}: read from the running app`);
else {
  edit = JSON.parse(await readFile(path.join(data, "studio", board, `${safeId(cut)}.json`), "utf8"));
  log(`Cut ${cut}: read from the data folder`);
}
const boardFile = JSON.parse(await readFile(path.join(data, "boards", `${board}.json`), "utf8").catch(() => "{}"));
const videoNode = (boardFile.nodes ?? []).find((n) => n.id === cut.split("~")[0]);

// ---------- breakdowns ----------
const films = [...new Set([edit.film, ...edit.clips.map((c) => c.film)].filter((f) => f && !/\.(jpe?g|png|webp)$/i.test(f)))];
const breakdowns = {};
for (const film of films) {
  let b = await ask(`/api/breakdown?film=${encodeURIComponent(film)}`);
  if (!b?.manifest) {
    const mf = inData(film).replace(/\.[^.\/]+$/, "") + "-studio/manifest.json";
    const m = JSON.parse(await readFile(mf, "utf8").catch(() => "null"));
    // its files are named relative to its own folder: data paths, as the app's API gives them (breakdown.mjs relink)
    const prefix = path.relative(data, path.dirname(mf)).split(path.sep).join("/");
    const relink = (v) => (Array.isArray(v) ? v.map(relink) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "src" && typeof x === "string" && !x.includes("/") ? `${prefix}/${x}` : relink(x)])) : v);
    b = m ? { state: "done", manifest: relink(m) } : null;
  }
  if (!b?.manifest) {
    log(`  ${film}: no breakdown, left out`);
    continue;
  }
  breakdowns[film] = b;
}
log(`${films.length} films, ${Object.keys(breakdowns).length} with a breakdown`);

// ---------- what plays ----------
await mkdir(path.join(out, "media"), { recursive: true });
const files = {}; // data path -> page path
const peaks = {};
const jobs = []; // { from, to, kind }
let n = 0;
const slug = (p) => path.basename(p).replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 40);
/** A light copy of `src` (data path) for every key in `keys`, made the `kind` way. */
const plan = (src, kind, ext, keys = [src]) => {
  const had = keys.map((k) => files[k]).find(Boolean);
  if (had) return had;
  const to = `media/${String(++n).padStart(3, "0")}-${slug(src)}.${ext}`;
  for (const k of keys) files[k] = to;
  jobs.push({ src, to, kind, keys });
  return to;
};
const usedStems = new Set(edit.clips.filter((c) => c.kind === "audio" && c.src && c.src !== c.film).map((c) => c.src));

for (const [film, b] of Object.entries(breakdowns)) {
  const m = (b.manifest = JSON.parse(JSON.stringify(b.manifest)));
  const proxy = typeof m.proxy === "object" ? m.proxy?.src : m.proxy;
  if (proxy) {
    // the film itself made light (or its proxy as it is): it plays for the picture and for the film's own sound
    const whole = size !== "proxy" && existsSync(inData(film));
    plan(whole ? film : proxy, whole ? "film" : "copy", "mp4", [proxy, film]);
  }
  if (m.sprite?.src) plan(m.sprite.src, "copy", "jpg");
  const pk = typeof m.peaks === "object" ? m.peaks?.src : m.peaks;
  if (pk) peaks[pk] = JSON.parse(await readFile(inData(pk), "utf8").catch(() => "null"));
  if (!peaks[pk]) delete peaks[pk];
  // the shots' own pictures stay home: the sprite draws every thumbnail
  for (const s of m.shots ?? []) {
    delete s.src;
    delete s.thumb;
    if (s.keys) s.keys = s.keys.map((k) => (typeof k === "number" ? k : k.t));
  }
  if (m.stems) {
    m.stems = m.stems.filter((s) => allStems || usedStems.has(s.src));
    for (const s of m.stems) plan(s.src, "sound", "mp3");
  }
  delete m.timings;
  delete m.source;
}
for (const c of edit.clips) {
  if (c.kind === "still" && c.src) plan(c.src, "picture", "jpg");
  else if (c.alpha && c.src) plan(c.src, "copy", path.extname(c.src).slice(1) || "webm");
  else if (c.kind === "audio" && c.src && !files[c.src]) plan(c.src, "sound", "mp3");
  else if (c.kind === "video" && c.src && !files[c.src] && !breakdowns[c.film]) plan(c.src, "film", "mp4");
  if (c.text?.font) plan(c.text.font, "copy", path.extname(c.text.font).slice(1) || "woff2");
  for (const a of c.alts ?? []) if (a.kind === "still" && a.src) plan(a.src, "picture", "jpg");
}

// ---------- light copies ----------
const scale = size === "proxy" ? "540" : size;
const fresh = async (src, dst) => {
  try {
    const [a, b] = await Promise.all([stat(src), stat(dst)]);
    return b.mtimeMs >= a.mtimeMs && b.size > 0;
  } catch {
    return false;
  }
};
const ff = (a) => run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a], { maxBuffer: 1 << 24 });
let done = 0;
for (const j of jobs) {
  const src = inData(j.src);
  const dst = path.join(out, j.to);
  done++;
  if (!existsSync(src)) {
    log(`  missing: ${j.src}`);
    for (const k of j.keys) delete files[k];
    continue;
  }
  if (await fresh(src, dst)) continue;
  process.stdout.write(`  ${done}/${jobs.length} ${j.to}\r`);
  if (j.kind === "copy") await copyFile(src, dst);
  else if (j.kind === "film")
    // short side to `size`, a keyframe every 6 frames like the Studio's proxies (scrubbing stays quick)
    await ff(["-i", src, "-vf", `scale='if(lt(iw,ih),${scale},-2)':'if(lt(iw,ih),-2,${scale})':flags=bicubic,format=yuv420p`, "-c:v", "libx264", "-preset", "medium", "-crf", "28", "-g", "6", "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-movflags", "+faststart", dst]);
  else if (j.kind === "sound") await ff(["-i", src, "-vn", "-c:a", "libmp3lame", "-b:a", "96k", dst]);
  else if (j.kind === "picture") await ff(["-i", src, "-vf", "scale='min(720,iw)':-2", "-q:v", "4", "-frames:v", "1", dst]);
}
log("");

// ---------- the page ----------
for (const f of ["index.html", "data.json", "files.json", "batches.json"]) await rm(path.join(out, f), { force: true });
await rm(path.join(out, "app"), { recursive: true, force: true });
const videos = [];
const name = edit.name ? `${videoNode?.name || cut.split("~")[0]} · ${edit.name}` : videoNode?.name || cut;
videos.push({ id: cut.split("~")[0], film: edit.film, name: videoNode?.name || slug(edit.film) });
for (const f of Object.keys(breakdowns)) if (f !== edit.film) videos.push({ id: `film-${videos.length}`, film: f, name: path.basename(f).replace(/\.[^.]+$/, "") });
const page = { board, cut, name, exportedAt: Date.now(), edit, videos, films: breakdowns, peaks, files };
await writeFile(path.join(out, "data.json"), JSON.stringify(page));
await run(path.join(root, "node_modules/.bin/vite"), ["build", "-c", path.join(root, "vite.artifact.config.ts"), "--outDir", out, "--logLevel", "warn"], { cwd: root });

// ---------- what to publish ----------
const walk = async (dir) => (await Promise.all((await readdir(dir, { withFileTypes: true })).map((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)])))).flat();
const keep = new Set(Object.values(files));
const all = [];
for (const p of await walk(out)) {
  const as = path.relative(out, p).split(path.sep).join("/");
  if (as === "files.json" || as === "batches.json" || as.startsWith(".")) continue;
  if (as.startsWith("media/") && !keep.has(as)) {
    await rm(p); // a copy from an earlier export this cut no longer uses
    continue;
  }
  all.push({ as, path: p, bytes: (await stat(p)).size });
}
const pageFirst = (a) => (a.as === "index.html" ? 0 : a.as.startsWith("app/") || a.as === "data.json" ? 1 : 2);
all.sort((a, b) => pageFirst(a) - pageFirst(b) || a.as.localeCompare(b.as));
const total = all.reduce((s, f) => s + f.bytes, 0);
const big = all.filter((f) => f.bytes > 32 * MiB);
await writeFile(path.join(out, "files.json"), JSON.stringify(all.map(({ as, path }) => ({ as, path })), null, 2));
const batches = [[]];
let bytes = 0;
for (const f of all) {
  if (batches.at(-1).length && (bytes + f.bytes > BATCH_BYTES || batches.at(-1).length >= BATCH_FILES)) {
    batches.push([]);
    bytes = 0;
  }
  batches.at(-1).push({ as: f.as, path: f.path });
  bytes += f.bytes;
}
if (batches.length > 1) await writeFile(path.join(out, "batches.json"), JSON.stringify(batches, null, 2));
log(`Done: ${out}`);
log(`${all.length} files, ${(total / MiB).toFixed(1)} MiB${batches.length > 1 ? `, in ${batches.length} publish batches (batches.json)` : ", one publish"}`);
if (big.length) log(`Too big for one file (32 MiB): ${big.map((f) => f.as).join(", ")}`);
log(`files.json: ${path.join(out, "files.json")}`);
