// What lives in Shutta, and how much room it takes (Settings > Storage and add-ons, src/Storage.tsx). This Mac only.
//
//   GET  /api/storage                 everything measured: { disk, projects, leftovers, addons, tools, caches, keys }
//   POST /api/storage/trash  { id }   move one thing to the Mac's Trash (never deleted for good here)
//   POST /api/storage/clear  { id }   empty a cache (it fills again on its own)
//   POST /api/storage/reveal { id }   show it in Finder
//
// Sizes: `size` is what the files hold, `local` what is on this Mac right now. ~/Documents syncs with iCloud and may
// keep only a stub of a file here (dataless: no blocks on disk), so the two differ for projects.
// Ids name things on the server side only; the client never sends a path.
import { execFile } from "node:child_process";
import { Worker } from "node:worker_threads";
import { existsSync } from "node:fs";
import { lstat, readdir, readFile, rm, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { toolPath } from "./tools.mjs";

const home = os.homedir();
const appHome = path.join(home, "Library", "Application Support", "Film Board");
const cacheHome = path.join(home, "Library", "Caches", "Shutta");

/** Walk a folder: logical size, size on this Mac, file count; `each` sees every file. */
async function walk(dir, each) {
  const out = { size: 0, local: 0, files: 0 };
  const go = async (d) => {
    let ents;
    try {
      ents = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    await Promise.all(
      ents.map(async (e) => {
        const p = path.join(d, e.name);
        if (e.isDirectory()) return go(p);
        if (!e.isFile()) return;
        try {
          const s = await lstat(p);
          out.size += s.size;
          out.local += Math.min(s.size, s.blocks * 512);
          out.files++;
          each?.(p, s);
        } catch {}
      }),
    );
  };
  await go(dir);
  return out;
}

/** Big folders of many small files (Python envs): `du` is much quicker than a walk. Bytes on disk. */
const du = (dirs) =>
  new Promise((resolve) => {
    const have = dirs.filter((d) => existsSync(d));
    if (!have.length) return resolve(0);
    execFile("du", ["-sk", ...have], { maxBuffer: 1 << 20 }, (_e, stdout) => resolve(String(stdout ?? "").split("\n").reduce((n, l) => n + (parseInt(l, 10) || 0) * 1024, 0)));
  });

/** Folders that belong to a film's breakdown and Studio (rebuilt or referenced by its manifest, not by the board). */
const WORKING = /-(studio|layers|frames)$|^masks$/;

/** Which part of a project a media file belongs to, from its folder under media/<board>/. */
function partOf(rel) {
  const segs = rel.split("/");
  if (segs.slice(0, -1).some((s) => WORKING.test(s))) return "working";
  const top = segs.length > 1 ? segs[0] : "";
  if (top === "footage") return "footage";
  if (["generated", "made", "edits", "layers", "draw", "titles", "higgsfield"].includes(top)) return "made";
  if (["films", "capture", "ref", "refs", "cosmos", "pins", "drops", "web"].includes(top)) return "references";
  return "other";
}
const VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i;
const PICTURE = /\.(png|jpe?g|webp|gif|heic|avif)$/i;
const SOUND = /\.(mp3|wav|m4a|aac|flac|ogg)$/i;
const kindOf = (f) => (VIDEO.test(f) ? "clip" : PICTURE.test(f) ? "picture" : SOUND.test(f) ? "sound" : "file");

/** Every id the client may act on, with its paths and what may be done to it; rebuilt on each GET. */
let known = new Map();

/**
 * Measure everything off the main thread (it walks tens of thousands of files and runs du; on the main thread that
 * stalled the whole app): electron/storage-worker.mjs runs measure() and sends back the state and the ids it may act
 * on. One measuring at a time; a second ask while one runs gets the same answer.
 */
let running = null;
export function storageState(data) {
  const inWorker = () =>
    new Promise((resolve, reject) => {
      const w = new Worker(new URL("./storage-worker.mjs", import.meta.url), { workerData: { data } });
      w.once("message", (m) => (m.error ? reject(new Error(m.error)) : resolve(m)));
      w.once("error", reject);
      w.once("exit", (code) => code && reject(new Error(`Measuring stopped (${code})`)));
    });
  // a thread that cannot start (packaged app) still measures, here
  running ??= inWorker()
    .catch(() => measure(data))
    .then((m) => ((known = new Map(m.known)), m.state))
    .finally(() => (running = null));
  return running;
}

/** The measuring itself (in the worker). */
export async function measure(data) {
  const next = new Map();
  const boardsDir = path.join(data, "boards");
  const boardFiles = (await readdir(boardsDir).catch(() => [])).filter((f) => f.endsWith(".json"));
  const boardIds = boardFiles.map((f) => f.slice(0, -5));
  const jsons = [];

  // what refers to a file anywhere: every board, every film's edit (a cut may use another project's media) and the ids
  let refs = await readFile(path.join(data, "ids.json"), "utf8").catch(() => "");
  for (const f of boardFiles) refs += await readFile(path.join(boardsDir, f), "utf8").catch(() => "");
  await walk(path.join(data, "studio"), (p) => p.endsWith(".json") && (jsons.push(p)));
  for (const p of jsons) refs += await readFile(p, "utf8").catch(() => "");
  // a film with a breakdown beside it (<film>-studio) is the Studio's even when no board names it
  const usedFile = (id, rel) => refs.includes(`media/${id}/${rel}`) || (VIDEO.test(rel) && existsSync(path.join(data, "media", id, rel.replace(/\.[^.]+$/, "-studio"))));

  // ---- projects: each board's media, split into what it is, its biggest files and whether the board uses them
  const projects = await Promise.all(
    boardIds.map(async (id) => {
      const text = await readFile(path.join(boardsDir, `${id}.json`), "utf8").catch(() => "");
      let name = id;
      try {
        name = JSON.parse(text).name || id;
      } catch {}
      const studioDir = path.join(data, "studio", id);
      const mediaDir = path.join(data, "media", id);
      const parts = { footage: z(), made: z(), references: z(), working: z(), other: z() };
      const files = [];
      const media = await walk(mediaDir, (p, s) => {
        const rel = path.relative(mediaDir, p).split(path.sep).join("/");
        const part = partOf(rel);
        parts[part].size += s.size;
        parts[part].local += Math.min(s.size, s.blocks * 512);
        parts[part].files++;
        if (part !== "working" && !path.basename(p).startsWith(".")) files.push({ p, rel, size: s.size, local: Math.min(s.size, s.blocks * 512) });
      });
      const edits = await walk(studioDir);
      const board = await lstat(path.join(boardsDir, `${id}.json`)).then((s) => s.size).catch(() => 0);
      files.sort((a, b) => b.size - a.size);
      const top = files.slice(0, 12).map((f) => {
        const fid = `file:${id}:${f.rel}`;
        const used = usedFile(id, f.rel);
        next.set(fid, { paths: [f.p], trash: !used, reveal: true });
        return { id: fid, name: path.basename(f.rel), folder: path.dirname(f.rel) === "." ? "" : path.dirname(f.rel), kind: kindOf(f.rel), size: f.size, local: f.local, used };
      });
      const unused = files.filter((f) => !usedFile(id, f.rel));
      const pid = `project:${id}`;
      next.set(pid, { paths: [mediaDir], reveal: true });
      return {
        id: pid,
        board: id,
        name,
        size: media.size + edits.size + board,
        local: media.local + edits.local + board,
        files: media.files,
        parts: Object.entries(parts).map(([k, v]) => ({ id: k, ...v })),
        unused: { files: unused.length, size: unused.reduce((n, f) => n + f.size, 0) },
        top,
      };
    }),
  );
  projects.sort((a, b) => b.size - a.size);

  // ---- media folders with no project (a project deleted or renamed outside the app)
  const leftovers = [];
  for (const d of await readdir(path.join(data, "media"), { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory() || boardIds.includes(d.name) || d.name.startsWith(".")) continue;
    const full = path.join(data, "media", d.name);
    const m = await walk(full);
    const lid = `leftover:${d.name}`;
    next.set(lid, { paths: [full], trash: true, reveal: true });
    leftovers.push({ id: lid, name: d.name, ...m });
  }

  // ---- Shutta's own places in the data folder
  const own = [];
  for (const [key, name, what, canTrash] of [
    ["trash", "Recently deleted", "Deleted projects and pages, kept so they can come back.", true],
    ["backups", "Backups", "Copies taken before big changes to a board.", true],
    ["export", "Exports", "Films and cut lists you exported.", false],
    ["chat", "Chat history", "What you and Claude said on each board.", false],
  ]) {
    const full = path.join(data, key);
    const m = await walk(full);
    const oid = `own:${key}`;
    next.set(oid, { paths: [full], reveal: true, empty: canTrash });
    own.push({ id: oid, name, what, ...m, empty: canTrash });
  }

  // ---- add-ons: what Shutta installed for itself, each with what it is for
  const env = (n) => path.join(appHome, n);
  const addonDefs = [
    {
      id: "addon:sound",
      name: "Sound tools",
      what: "Hears your films: the words said (Whisper), music, voice and effects pulled apart (Demucs) and every sound named (PANNs).",
      uses: ["Breaking a film down", "Studio stems and hits", "Lyrics and captions"],
      paths: [env("audio-env"), path.join(appHome, "audio-models", ".cache"), path.join(appHome, "audio-models", "panns_data"), env("python")],
      installed: existsSync(path.join(env("audio-env"), "bin", "python")),
      install: "sound",
    },
    {
      id: "addon:sam",
      name: "Isolate a sound",
      what: "Meta's SAM Audio: lifts one sound you describe out of a mix. Its model comes from Hugging Face.",
      uses: ["Isolate this sound"],
      paths: [env("sam-env"), path.join(appHome, "audio-models", "hf")],
      installed: existsSync(path.join(env("sam-env"), "bin", "python")),
    },
    {
      id: "addon:cosmos",
      name: "Cosmos search for Claude",
      what: "Lets the board's Claude look through Cosmos for shots. Only searches, never saves or deletes there.",
      uses: ["Claude finding references"],
      paths: [env("cosmos-mcp")],
      installed: existsSync(env("cosmos-mcp")),
    },
    {
      id: "addon:bin",
      name: "Tools Shutta fetched",
      what: "Command line tools Shutta downloaded for itself when the Mac had none.",
      uses: ["Video, downloads, sharing"],
      paths: [env("bin")],
      installed: existsSync(env("bin")),
    },
  ];
  const addons = await Promise.all(
    addonDefs.map(async (a) => {
      const size = await du(a.paths);
      next.set(a.id, { paths: a.paths, trash: a.installed, reveal: a.installed });
      return { id: a.id, name: a.name, what: a.what, uses: a.uses, installed: a.installed, install: a.install ?? null, size, local: size };
    }),
  );

  // ---- the command line tools it runs, wherever they are found (Homebrew's are not ours to remove)
  const toolDefs = [
    ["ffmpeg", "Cuts, frames, sound and exports"],
    ["ffprobe", "Reads a clip's length, frame rate and sound"],
    ["yt-dlp", "Brings in films from a link"],
    ["cloudflared", "Shares a project with others"],
    ["claude", "Runs the board's Claude"],
    ["whisper", "Turns speech into words"],
  ];
  const tools = await Promise.all(
    toolDefs.map(async ([name, what]) => {
      const p = toolPath(name);
      const size = p ? await lstat(p).then((s) => s.size).catch(() => 0) : 0;
      const where = !p ? null : p.startsWith(appHome) || p.includes("vendor/bin") || p.includes(".app/Contents") ? "Shutta" : p.startsWith("/opt/homebrew") || p.startsWith("/usr/local") ? "Homebrew" : "This Mac";
      return { id: `tool:${name}`, name, what, found: !!p, where, size };
    }),
  );

  // ---- caches: all made again on their own when needed
  const userData = appHome;
  const cacheDefs = [
    { id: "cache:thumbs", name: "Thumbnails", what: "Small copies of pictures and film frames so boards open fast.", paths: [path.join(cacheHome, "thumbs")] },
    { id: "cache:likeness", name: "Look-alike search", what: "Pictures from Cosmos and Pinterest, kept to sort results by look.", paths: [path.join(cacheHome, "likeness")] },
    { id: "cache:web", name: "App cache", what: "What the app's window keeps from loading pages and code.", paths: ["Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache", "GraphiteDawnCache"].map((n) => path.join(userData, n)), web: true },
    { id: "cache:helpers", name: "Apple Vision helpers", what: "Small programs built on this Mac to read pictures (cut-outs, layers, looks).", paths: [cacheHome], helpers: true },
    { id: "cache:signins", name: "Sign-in windows", what: "Cosmos and Pinterest sign-ins. Clearing it signs you out there.", paths: [path.join(userData, "Partitions")] },
  ];
  const caches = await Promise.all(
    cacheDefs.map(async (c) => {
      let size;
      let paths = c.paths;
      if (c.helpers) {
        // the compiled helpers next to the thumbs and likeness caches
        const ents = await readdir(cacheHome).catch(() => []);
        paths = ents.filter((n) => n !== "thumbs" && n !== "likeness").map((n) => path.join(cacheHome, n));
      }
      size = await du(paths);
      next.set(c.id, { paths, clear: c.id !== "cache:signins", web: !!c.web, reveal: !c.web && !c.helpers });
      return { id: c.id, name: c.name, what: c.what, size, local: size, signsOut: c.id === "cache:signins" };
    }),
  );

  let disk = null;
  try {
    const s = await statfs(data);
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {}

  return { state: { at: Date.now(), data, disk, projects, leftovers, own, addons, tools, caches }, known: [...next] };
}
function z() {
  return { size: 0, local: 0, files: 0 };
}

/** POST /api/storage/... */
export async function storageAct(kind, id, { trash, clearWeb, reveal }) {
  const it = known.get(String(id ?? ""));
  if (!it) throw Object.assign(new Error("Look again: this list is out of date."), { status: 409 });
  if (kind === "reveal") {
    const p = it.paths.find((x) => existsSync(x));
    if (!p) throw new Error("It is not there any more.");
    reveal(p);
    return { ok: true };
  }
  if (kind === "trash" && (it.trash || it.empty)) {
    // the Mac's Trash: the user can still put it back from there
    for (const p of it.paths) {
      if (!existsSync(p)) continue;
      if (it.empty) for (const n of await readdir(p)) await trash(path.join(p, n));
      else await trash(p);
    }
    known.delete(id);
    return { ok: true };
  }
  if (kind === "clear" && it.clear) {
    if (it.web) {
      await clearWeb();
      return { ok: true };
    }
    // a cache is made again when needed: delete it for good (the helpers rebuild themselves on first use)
    for (const p of it.paths) if (existsSync(p) && p.startsWith(path.join(home, "Library"))) await rm(p, { recursive: true, force: true });
    return { ok: true };
  }
  throw Object.assign(new Error("That cannot be done to this."), { status: 400 });
}
