// One click sound tools: installs what the sound breakdown needs (electron/layers.py, sound-study.py, breakdown.py)
// without Homebrew, into the same place setAudioEnv uses (<appData>/Film Board/audio-env, models in audio-models):
//
//   1. uv: the copy shipped with the app (tools.mjs ownTool: <Resources>/bin, vendor/bin, <appData>/Film Board/bin),
//      else the official standalone release for Apple Silicon, downloaded into <appData>/Film Board/bin
//   2. uv's own Python 3.12 (in <appData>/Film Board/python, never Homebrew's) and a relocatable venv, built in
//      audio-env.partial and moved into place only once everything in it is installed and checked
//   3. the packages in electron/sound-requirements.txt (torch, Demucs, PANNs, librosa, Whisper, yt-dlp)
//   4. the models, fetched once: Demucs htdemucs (Hugging Face, through demucs itself, into audio-models/.cache),
//      the PANNs tagger (zenodo, into audio-models/panns_data) and Whisper's model (into ~/.cache/whisper, where
//      breakdown.py and server.mjs run it)
//
// It runs as one background job (GET for progress, DELETE to stop). A failed or stopped job keeps what it got
// (audio-env.partial, uv's cache) so the next start picks up where it stopped. A working audio-env is never touched:
// only `repair` rebuilds one (in audio-env.partial, swapped in at the end). SAM Audio (isolate) is not part of this:
// Meta approves its weights by hand (scripts/setup-sam-audio.sh).

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { ownTool, toolEnv, toolPath } from "./tools.mjs";

const UV_VERSION = "0.11.1";
const UV_URL = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-aarch64-apple-darwin.tar.gz`;
const PANNS = [
  { file: "class_labels_indices.csv", url: "https://storage.googleapis.com/us_audioset/youtube_corpus/v1/csv/class_labels_indices.csv", min: 10_000 },
  { file: "Cnn14_DecisionLevelMax.pth", url: "https://zenodo.org/record/3987831/files/Cnn14_DecisionLevelMax_mAP%3D0.385.pth?download=1", size: 327_428_481 },
];
// openai-whisper's own list (whisper/__init__.py _MODELS); the folder name is the file's SHA-256.
const WHISPER = {
  tiny: "https://openaipublic.azureedge.net/main/whisper/models/65147644a518d12f04e32d6f3b26facc3f8dd46e5390956a9424a650c0ce22b9/tiny.pt",
  base: "https://openaipublic.azureedge.net/main/whisper/models/ed3a0b6b1c0edf879ad9b11b1af5a0e6ab5db9205f891f668f8b0e6c6326e34e/base.pt",
  small: "https://openaipublic.azureedge.net/main/whisper/models/9ecf779972d90ba49c06d968637d720dd632c55bbf19d441fb42bf17a411e794/small.pt",
};
const WHISPER_MB = { tiny: 76, base: 145, small: 484 };
// What the scripts import; found without importing them (panns_inference downloads on import).
const MODULES = ["torch", "numpy", "scipy", "librosa", "demucs", "panns_inference", "yt_dlp"];
const CHECK = `import importlib.util as u, sys; m=[n for n in sys.argv[1:] if u.find_spec(n) is None]; print(",".join(m)); sys.exit(1 if m else 0)`;
// Rough sizes in MB, for the size shown before starting and for progress while uv works.
const MB = { uv: 20, python: 20, packagesDownload: 210, packagesDisk: 1150, demucs: 84, panns: 313 };

const here = path.dirname(fileURLToPath(import.meta.url));
const REQS = path.join(here, "sound-requirements.txt").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

let env = path.join(os.homedir(), "Library", "Application Support", "Film Board", "audio-env");
/** Where audio-env lives (server.mjs's setAudioEnv passes it on). */
export function setSoundSetupHome(audioEnv) {
  if (audioEnv) env = audioEnv;
  seen = null;
}
const root = () => path.dirname(env);
const models = () => path.join(root(), "audio-models");
const staging = () => `${env}.partial`;
const whisperName = () => (WHISPER[process.env.FILM_BOARD_WHISPER ?? ""] ? process.env.FILM_BOARD_WHISPER : "base");
const whisperFile = () => path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "whisper", `${whisperName()}.pt`);

/** Run a program, resolving { ok, out, tail } (never rejecting). */
function sh(cmd, args, opts = {}) {
  return new Promise((resolve) =>
    execFile(cmd, args, { timeout: 60000, maxBuffer: 8 * 1024 * 1024, ...opts }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: String(stdout ?? "").trim(), tail: String(stderr || err?.message || "").trim().split("\n").pop() }),
    ),
  );
}

/** Whisper as the app runs it: the one in audio-env, else one on the PATH (Homebrew's). */
export function whisperBin() {
  const own = path.join(env, "bin", "whisper");
  return existsSync(own) ? own : toolPath("whisper");
}

async function hasDemucs() {
  // demucs 4.1 keeps htdemucs on the Hugging Face hub cache (HOME is audio-models when the scripts run); older
  // copies kept it in torch's hub folder.
  const hub = path.join(models(), ".cache", "huggingface", "hub", "models--adefossez--HTDemucs", "snapshots");
  for (const snap of await readdir(hub).catch(() => [])) {
    const files = await readdir(path.join(hub, snap)).catch(() => []);
    if (files.some((f) => f.endsWith(".safetensors") || f.endsWith(".th"))) return true;
  }
  const legacy = path.join(models(), ".cache", "torch", "hub", "checkpoints");
  return (await readdir(legacy).catch(() => [])).some((f) => f.endsWith(".th"));
}
async function hasPanns() {
  for (const p of PANNS) {
    const s = await stat(path.join(models(), "panns_data", p.file)).catch(() => null);
    if (!s || (p.size ? s.size !== p.size : s.size < p.min)) return false;
  }
  return true;
}

let seen = null; // { at, value }: what inspect() found, kept for a short while (the Python check takes a moment)
/**
 * What is there: { supported, reason?, env: "ok" | "broken" | "missing", whisper, models: { demucs, panns, whisper },
 * ready, repair (the env needs a rebuild), missing: [what], download, disk (MB, rough) }.
 */
export async function inspect(force = false) {
  if (!force && seen && Date.now() - seen.at < 30000) return seen.value;
  const supported = process.platform === "darwin" && process.arch === "arm64" && Number(os.release().split(".")[0]) >= 23;
  const python = path.join(env, "bin", "python");
  let state = "missing";
  let broken = "";
  if (existsSync(python)) {
    const r = await sh(python, ["-c", CHECK, ...MODULES]);
    state = r.ok ? "ok" : "broken";
    if (!r.ok) broken = r.out ? `missing ${r.out}` : r.tail;
  }
  const whisper = !!whisperBin();
  const m = { demucs: await hasDemucs(), panns: await hasPanns(), whisper: existsSync(whisperFile()) };
  const repair = state === "broken" || (state === "ok" && !whisper);
  const build = state !== "ok" || repair;
  const missing = [
    ...(state === "missing" ? ["the sound tools"] : state === "broken" ? [`the sound tools (${broken})`] : []),
    ...(state === "ok" && !whisper ? ["Whisper"] : []),
    ...(!m.demucs ? ["the stem splitter's model"] : []),
    ...(!m.panns ? ["the sound tagger's model"] : []),
    ...(!m.whisper ? ["Whisper's model"] : []),
  ];
  const download = (build ? MB.uv + MB.python + MB.packagesDownload : 0) + (m.demucs ? 0 : MB.demucs) + (m.panns ? 0 : MB.panns) + (m.whisper ? 0 : WHISPER_MB[whisperName()]);
  const disk = (build ? MB.packagesDisk + MB.python : 0) + (m.demucs ? 0 : MB.demucs) + (m.panns ? 0 : MB.panns) + (m.whisper ? 0 : WHISPER_MB[whisperName()]);
  const value = {
    supported,
    ...(supported ? {} : { reason: "The sound tools need a Mac with Apple silicon and macOS 14 or later." }),
    env: state,
    whisper,
    models: m,
    ready: state === "ok" && whisper && m.demucs && m.panns && m.whisper,
    repair,
    missing,
    download,
    disk,
  };
  seen = { at: Date.now(), value };
  return value;
}

/* ----- the job ----- */

let job = null; // { state, steps: [{ id, label, mb, state }], step, stepProgress, error, startedAt, endedAt, abort, child }

function publicJob() {
  if (!job) return null;
  const total = job.steps.reduce((a, s) => a + s.mb, 0) || 1;
  const done = job.steps.reduce((a, s) => a + (s.state === "done" ? s.mb : s.id === job.step ? s.mb * job.stepProgress : 0), 0);
  const cur = job.steps.find((s) => s.id === job.step);
  return {
    state: job.state,
    step: job.step,
    label: cur?.label ?? null,
    steps: job.steps.map(({ id, label, state }) => ({ id, label, state })),
    progress: +(done / total).toFixed(3),
    error: job.error,
    startedAt: job.startedAt,
    endedAt: job.endedAt ?? null,
  };
}

/** { tools: inspect(), job } */
export async function soundSetupStatus() {
  return { tools: await inspect(), job: publicJob() };
}

/** Stop the running job. What it got so far is kept for the next start. */
export function cancelSoundSetup() {
  if (job?.state !== "running") return publicJob();
  job.cancelled = true;
  job.abort.abort();
  job.child?.kill("SIGTERM");
  return publicJob();
}

/** Start (or keep following) the install. `repair`: rebuild a broken or incomplete audio-env. */
export async function startSoundSetup({ repair = false } = {}) {
  if (job?.state === "running") return publicJob();
  const t = await inspect(true);
  if (!t.supported) throw Object.assign(new Error(t.reason), { status: 422 });
  if (t.ready && !repair) return { state: "done", steps: [], progress: 1, error: null };
  if (t.repair && !repair) throw Object.assign(new Error(`The sound tools on this Mac need a repair (${t.missing.join(", ")}). Ask for a repair to rebuild them.`), { status: 409 });
  const build = t.env !== "ok" || repair;
  const steps = [
    { id: "space", label: "Checking disk space", mb: 1 },
    ...(build ? [{ id: "uv", label: "Getting the installer", mb: MB.uv }] : []),
    ...(build ? [{ id: "python", label: "Getting Python", mb: MB.python }] : []),
    ...(build ? [{ id: "packages", label: "Installing the sound tools", mb: MB.packagesDownload * 2 }] : []),
    ...(build ? [{ id: "check", label: "Checking them", mb: 5 }] : []),
    ...(!t.models.demucs ? [{ id: "demucs", label: "Getting the stem splitter's model", mb: MB.demucs }] : []),
    ...(!t.models.panns ? [{ id: "panns", label: "Getting the sound tagger's model", mb: MB.panns }] : []),
    ...(!t.models.whisper ? [{ id: "whisper", label: "Getting Whisper's model", mb: WHISPER_MB[whisperName()] }] : []),
  ].map((s) => ({ ...s, state: "waiting" }));
  job = { state: "running", steps, step: null, stepProgress: 0, error: null, startedAt: Date.now(), abort: new AbortController(), child: null, cancelled: false, need: t.disk };
  void run(job, build);
  return publicJob();
}

async function run(j, build) {
  let uv = null;
  try {
    for (const s of j.steps) {
      if (j.cancelled) throw new Error("stopped");
      j.step = s.id;
      j.stepProgress = 0;
      s.state = "running";
      if (s.id === "space") await checkSpace(j);
      if (s.id === "uv") uv = await getUv(j);
      if (s.id === "python") await makeVenv(j, uv);
      if (s.id === "packages") await installPackages(j, uv);
      if (s.id === "check") await checkAndSwap(j);
      if (s.id === "demucs") await warmDemucs(j);
      if (s.id === "panns") await getPanns(j);
      if (s.id === "whisper") await getWhisperModel(j);
      s.state = "done";
      j.stepProgress = 1;
    }
    if (build) await rm(path.join(root(), "uv-cache"), { recursive: true, force: true }).catch(() => {});
    j.state = "done";
  } catch (err) {
    const s = j.steps.find((x) => x.id === j.step);
    if (s) s.state = "failed";
    j.state = j.cancelled ? "cancelled" : "error";
    j.error = j.cancelled ? "Stopped. Start again to pick up where it left off." : `${s?.label ?? "Setting up"}: ${String(err?.message ?? err)}`;
  } finally {
    j.child = null;
    j.endedAt = Date.now();
    seen = null;
  }
}

async function checkSpace(j) {
  await mkdir(root(), { recursive: true });
  const s = await statfs(root()).catch(() => null);
  if (!s) return;
  const free = (Number(s.bavail) * Number(s.bsize)) / 1e6;
  const need = j.need + 500; // room for uv's cache and the unpacking
  if (free < need) throw new Error(`Not enough free disk space: it needs about ${gb(need)} and ${gb(free)} is free.`);
}
const gb = (mb) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);

/** uv shipped with the app or installed before, else the official release (checked against its published SHA-256). */
async function getUv(j) {
  const own = ownTool("uv");
  if (own && (await sh(own, ["--version"])).ok) return own;
  const bin = path.join(root(), "bin");
  const mine = path.join(bin, "uv");
  if (existsSync(mine) && (await sh(mine, ["--version"])).ok) return mine;
  await mkdir(bin, { recursive: true });
  const tmp = await mkdtemp(path.join(os.tmpdir(), "shutta-uv-"));
  try {
    const sums = await fetchText(`${UV_URL}.sha256`, j.abort.signal);
    const want = sums.trim().split(/\s+/)[0];
    const tar = path.join(tmp, "uv.tar.gz");
    const got = await download(UV_URL, tar, j, { expect: MB.uv * 1e6 });
    if (!/^[0-9a-f]{64}$/.test(want) || got !== want) throw new Error("the download did not match its checksum. Try again.");
    const x = await sh("/usr/bin/tar", ["-xzf", tar, "-C", tmp]);
    if (!x.ok) throw new Error(`could not unpack it (${x.tail})`);
    await rename(path.join(tmp, "uv-aarch64-apple-darwin", "uv"), mine);
    await chmod(mine, 0o755);
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
  if (!(await sh(mine, ["--version"])).ok) throw new Error("the installer does not run on this Mac.");
  return mine;
}

/** process.env for uv: its Python and cache in the app's folder, no user config, never Homebrew's Python. */
function uvEnv() {
  const e = toolEnv({
    UV_PYTHON_INSTALL_DIR: path.join(root(), "python"),
    UV_CACHE_DIR: path.join(root(), "uv-cache"),
    UV_PYTHON_PREFERENCE: "only-managed",
    UV_PYTHON_DOWNLOADS: "automatic",
    UV_NO_CONFIG: "1",
    UV_NO_PROGRESS: "1",
    NO_COLOR: "1",
  });
  for (const k of ["VIRTUAL_ENV", "CONDA_PREFIX", "PYTHONHOME", "PYTHONPATH", "UV_SYSTEM_PYTHON", "UV_INDEX_URL", "PIP_INDEX_URL"]) delete e[k];
  return e;
}

async function makeVenv(j, uv) {
  const dir = staging();
  if (existsSync(path.join(dir, "bin", "python")) && (await sh(path.join(dir, "bin", "python"), ["-c", "pass"])).ok) return;
  await rm(dir, { recursive: true, force: true });
  // relocatable: its scripts (whisper, yt-dlp) find their Python next to them, so the folder can be moved into place
  await spawnStep(j, uv, ["venv", "--python", "3.12", "--relocatable", dir], { env: uvEnv() }, () => {});
}

async function installPackages(j, uv) {
  const dir = staging();
  const expect = MB.packagesDisk * 1e6;
  // uv says little while it works without a terminal: the progress is how full the new folder is.
  const timer = setInterval(async () => {
    const kb = Number((await sh("/usr/bin/du", ["-sk", dir])).out.split(/\s+/)[0]) || 0;
    j.stepProgress = Math.min(0.97, (kb * 1024) / expect);
  }, 2000);
  try {
    await spawnStep(j, uv, ["pip", "install", "--python", path.join(dir, "bin", "python"), "-r", REQS], { env: uvEnv() }, () => {});
  } finally {
    clearInterval(timer);
  }
}

/** Every module there in the new folder, then it becomes audio-env (an old one is set aside until this worked). */
async function checkAndSwap(j) {
  const py = path.join(staging(), "bin", "python");
  const r = await sh(py, ["-c", CHECK, ...MODULES, "whisper"]);
  if (!r.ok) throw new Error(r.out ? `${r.out} did not install. Try again.` : r.tail);
  for (const bin of ["whisper", "yt-dlp"]) if (!existsSync(path.join(staging(), "bin", bin))) throw new Error(`${bin} did not install. Try again.`);
  j.stepProgress = 0.5;
  const old = `${env}.old`;
  await rm(old, { recursive: true, force: true });
  const had = existsSync(env);
  if (had) await rename(env, old);
  try {
    await rename(staging(), env);
  } catch (err) {
    if (had) await rename(old, env).catch(() => {});
    throw err;
  }
  if (had) await rm(old, { recursive: true, force: true }).catch(() => {});
}

/** Demucs fetches htdemucs itself (HOME is audio-models, as when the scripts run); progress from the folder's size. */
async function warmDemucs(j) {
  if (await hasDemucs()) return;
  const dir = path.join(models(), ".cache", "huggingface");
  await mkdir(dir, { recursive: true });
  const before = Number((await sh("/usr/bin/du", ["-sk", dir])).out.split(/\s+/)[0]) || 0;
  const timer = setInterval(async () => {
    const kb = (Number((await sh("/usr/bin/du", ["-sk", dir])).out.split(/\s+/)[0]) || 0) - before;
    j.stepProgress = Math.min(0.97, (kb * 1024) / (MB.demucs * 1e6));
  }, 1500);
  try {
    const py = path.join(env, "bin", "python");
    await spawnStep(j, py, ["-c", "from demucs.pretrained import get_model; get_model('htdemucs')"], { env: toolEnv({ HOME: models(), PYTHONUNBUFFERED: "1" }) }, () => {});
  } finally {
    clearInterval(timer);
  }
  if (!(await hasDemucs())) throw new Error("the model did not arrive. Try again.");
}

async function getPanns(j) {
  const dir = path.join(models(), "panns_data");
  await mkdir(dir, { recursive: true });
  for (const p of PANNS) {
    const to = path.join(dir, p.file);
    const s = await stat(to).catch(() => null);
    if (s && (p.size ? s.size === p.size : s.size >= p.min)) continue;
    await download(p.url, to, j, { expect: p.size ?? 15_000, size: p.size });
  }
}

async function getWhisperModel(j) {
  const url = WHISPER[whisperName()];
  const to = whisperFile();
  await mkdir(path.dirname(to), { recursive: true });
  const got = await download(url, to, j, { expect: WHISPER_MB[whisperName()] * 1e6 });
  if (got !== url.split("/").at(-2)) {
    await rm(to, { force: true });
    throw new Error("the download did not match its checksum. Try again.");
  }
}

/** Run one step's program; it can be stopped. Rejects with the last line it printed. */
function spawnStep(j, cmd, args, opts, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    j.child = child;
    let tail = [];
    let buf = "";
    const take = (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/[\r\n]/);
      buf = lines.pop() ?? "";
      for (const l of lines.map((x) => x.trim()).filter(Boolean)) {
        tail = [...tail, l].slice(-8);
        onLine(l);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      j.child = null;
      if (j.cancelled) return reject(new Error("stopped"));
      if (code === 0) return resolve();
      const why = tail.filter((l) => /error|failed|no matching|not found|unable|denied|could not/i.test(l)).pop() ?? tail.pop() ?? `exit ${code}`;
      reject(new Error(offline(why) ? "no connection to the internet. Check it and try again." : why.replace(/^error:\s*/i, "")));
    });
  });
}
const offline = (s) => /dns error|failed to lookup|network is unreachable|connection refused|timed out|could not connect|tcp connect error/i.test(s);

async function fetchText(url, signal) {
  const r = await fetch(url, { signal }).catch((err) => {
    throw new Error(signal.aborted ? "stopped" : `no connection (${err.cause?.code ?? err.message}). Check the internet and try again.`);
  });
  if (!r.ok) throw new Error(`the server answered ${r.status}. Try again later.`);
  return r.text();
}

/**
 * Fetch `url` into `to` (through `to.part`, renamed when whole), with progress on the job. Resolves the file's SHA-256.
 * `size`: the exact size it must have.
 */
async function download(url, to, j, { expect, size } = {}) {
  const part = `${to}.part`;
  const r = await fetch(url, { signal: j.abort.signal }).catch((err) => {
    throw new Error(j.abort.signal.aborted ? "stopped" : `no connection (${err.cause?.code ?? err.message}). Check the internet and try again.`);
  });
  if (!r.ok || !r.body) throw new Error(`the server answered ${r.status}. Try again later.`);
  const total = Number(r.headers.get("content-length")) || expect || 0;
  const hash = createHash("sha256");
  let got = 0;
  const count = new Transform({
    transform(chunk, _enc, cb) {
      got += chunk.length;
      hash.update(chunk);
      if (total) j.stepProgress = Math.min(0.99, got / total);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(/** @type {any} */ (r.body)), count, createWriteStream(part), { signal: j.abort.signal });
  } catch (err) {
    await rm(part, { force: true }).catch(() => {});
    throw new Error(j.abort.signal.aborted ? "stopped" : `the download broke off (${err?.code ?? err?.message}). Try again.`);
  }
  if (size && got !== size) {
    await rm(part, { force: true }).catch(() => {});
    throw new Error("the download came in incomplete. Try again.");
  }
  await rename(part, to);
  return hash.digest("hex");
}
