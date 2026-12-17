// Generation: the board calls ElevenLabs' image and video API with the user's key, kept in the macOS Keychain.
// One request per take. Local pictures go inline; a take we made earlier is reused by its generation id.
// Stateless on purpose: the window keeps each take's job id in the board, and asks for its status; finished files
// are downloaded once into <data>/media/<board>/generated/, so a reload or a restart just picks up where it was.

import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { higgsfieldTakeStatus, isHiggsfieldModel, isHiggsfieldTake, startHiggsfield } from "./higgsfield.mjs";

const API = "https://api.elevenlabs.io/v1";
let cached = null;

/**
 * The key lives in the macOS Keychain as its own item ("Film Board ElevenLabs"), read and written through Apple's
 * `security` tool. The item trusts that tool, so the app never asks for your password, even after an update (an
 * unsigned app counts as a new app every build, which is why the old way asked every time).
 * Older versions kept the key encrypted in the app's folder; the first start after the update moves it over.
 */
const SERVICE = "Film Board ElevenLabs";
const ACCOUNT = "elevenlabs";

async function oldKeyFile() {
  const { app } = await import("electron");
  return path.join(app.getPath("userData"), "elevenlabs.key");
}

function security(args, input) {
  return new Promise((resolve) => {
    const p = spawn("/usr/bin/security", args, { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", () => resolve({ ok: false, out: "" }));
    p.on("close", (code) => resolve({ ok: code === 0, out: out.trim() }));
    p.stdin.end(input ?? "");
  });
}

async function readKeychain() {
  const r = await security(["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"]);
  return r.ok && r.out ? r.out : null;
}

async function writeKeychain(key) {
  // Interactive mode reads the command from stdin, so the key never shows up in the process list.
  const r = await security(["-i"], `add-generic-password -U -s "${SERVICE}" -a ${ACCOUNT} -w ${key}\n`);
  if (!r.ok || (await readKeychain()) !== key) throw new Error("Could not save the key in the Keychain.");
}

// Tests only: FILM_BOARD_FAKE_GEN=<picture path> pretends to be ElevenLabs (no key, no credits): every take is
// that picture, ready about 3 seconds after it starts.
const FAKE = process.env.FILM_BOARD_FAKE_GEN;

export async function getKey() {
  if (FAKE) return "fake";
  if (cached) return cached;
  cached = await readKeychain();
  if (!cached && existsSync(await oldKeyFile())) {
    // One last read of the old encrypted file (this start may ask for the password once), then move it.
    try {
      const { safeStorage } = await import("electron");
      const key = safeStorage.decryptString(await readFile(await oldKeyFile()));
      if (key) {
        await writeKeychain(key);
        await rm(await oldKeyFile(), { force: true });
        cached = key;
      }
    } catch {
      cached = null;
    }
  }
  return cached;
}

export async function setKey(key) {
  const clean = String(key ?? "").trim();
  if (!/^[\w-]{20,200}$/.test(clean)) throw new Error("That does not look like an ElevenLabs API key.");
  // Check it before saving, so a typo never gets stored.
  const r = await fetch(`${API}/user`, { headers: { "xi-api-key": clean } });
  if (r.status === 401) throw new Error("ElevenLabs did not accept this key.");
  await writeKeychain(clean);
  await rm(await oldKeyFile(), { force: true });
  cached = clean;
}

export async function removeKey() {
  cached = null;
  await security(["delete-generic-password", "-s", SERVICE, "-a", ACCOUNT]);
  await rm(await oldKeyFile(), { force: true });
}

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic", ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav" };

/** A reference for the API: a take we made (by generation id), or a local file sent inline. */
async function reference(data, ref) {
  if (ref.generation && !isHiggsfieldTake(ref.generation)) return { type: "generation", generation_id: ref.generation };
  // a Higgsfield take goes inline, from its downloaded file
  const rel = ref.generation ? await madeHere(data, ref.generation) : String(ref.path ?? "");
  let full = path.resolve(rel.startsWith("/") ? path.join(data, "public", rel) : path.join(data, rel));
  if (!full.startsWith(data)) throw new Error("A reference is outside the data folder.");
  // a wire carries the piece of its source its input asked for (round 4): a clip's frame, a stretch of a film, its sound
  if (ref.cut && !ref.generation) full = await cutOf(full, ref.cut);
  const info = await stat(full);
  if (info.size > 25 * 1024 * 1024) throw new Error(`${path.basename(full)} is over 25 MB, too big to use as a reference.`);
  const mime = MIME[path.extname(full).toLowerCase()];
  if (!mime) throw new Error(`${path.basename(full)} is not a picture, clip or sound the generator can use.`);
  return { type: "inline_base64", content_base64: (await readFile(full)).toString("base64"), mime_type: mime };
}

/**
 * The piece of a film a wire carries, cut by ffmpeg into a temporary file: `as` picture (the frame at `from`), clip
 * (`from` to `to`, picture and sound) or sound (`from` to `to`, sound only).
 */
async function cutOf(full, cut) {
  const os = await import("node:os");
  const from = Math.max(0, Number(cut.from) || 0);
  const to = Number(cut.to);
  const len = Number.isFinite(to) && to > from ? ["-t", (to - from).toFixed(3)] : [];
  const out = path.join(os.tmpdir(), `shutta-ref-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${cut.as === "picture" ? "jpg" : cut.as === "sound" ? "mp3" : "mp4"}`);
  const args =
    cut.as === "picture"
      ? ["-ss", from.toFixed(3), "-i", full, "-frames:v", "1", "-q:v", "3", out]
      : cut.as === "sound"
        ? ["-ss", from.toFixed(3), "-i", full, ...len, "-vn", "-c:a", "libmp3lame", "-q:a", "4", out]
        : ["-ss", from.toFixed(3), "-i", full, ...len, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", out];
  await new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` } });
    let err = "";
    p.stderr.on("data", (c) => (err += c));
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || "Could not cut the reference."))));
  });
  return out;
}

/** The data-relative file of a take made earlier, by its id. */
async function madeHere(data, id) {
  const { readdir } = await import("node:fs/promises");
  const clean = String(id).replace(/[^\w-]+/g, "");
  for (const board of await readdir(path.join(data, "media")).catch(() => [])) {
    for (const ext of [".png", ".jpg", ".webp", ".mp4"]) if (existsSync(path.join(data, "media", board, "generated", `${clean}${ext}`))) return `media/${board}/generated/${clean}${ext}`;
  }
  throw new Error("A reference take is not on this Mac yet.");
}

/**
 * The models ElevenLabs takes right now, per kind ({ image: [ids], video: [ids] }), or null when it cannot tell.
 * ElevenLabs has no list of them, but it refuses a model it does not know with the ones it does
 * (`detail[0].ctx.expected_tags`): asking with a name no model has costs nothing and starts nothing. Its list
 * changes (Kling and Flux left in December 2026), so it is asked again every few hours and after a refusal.
 */
let acceptedNow = null;
let acceptedAt = 0;
let acceptedAsking = null;

/**
 * A model family ElevenLabs refuses on this key until someone approves it ("ByteDance models are disabled by default
 * and require explicit approval before use"). It is not in the refusal for an unknown model, so the board learns it
 * from the refusal itself: the family (the first word of the model id) is left out of `accepted()` for 12 hours,
 * remembered across restarts in <userData>/blocked-models.json, and tried again after that.
 */
const BLOCK_HOURS = 12;
let blockedNow = null;
const blockedFile = async () => path.join((await import("electron")).app.getPath("userData"), "blocked-models.json");
async function loadBlocked() {
  if (blockedNow) return blockedNow;
  try {
    blockedNow = JSON.parse(await readFile(await blockedFile(), "utf8"));
  } catch {
    blockedNow = {};
  }
  return blockedNow;
}
export const refusedForKey = (status, body) => {
  const detail = body?.detail?.message ?? body?.detail?.status ?? body?.detail ?? body?.message ?? "";
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  return /disabled by default|requires? explicit approval|request access/i.test(text);
};
export async function blockFamily(modelId, now = Date.now()) {
  const family = String(modelId).split("-")[0].toLowerCase();
  const all = await loadBlocked();
  all[family] = now;
  try {
    await writeFile(await blockedFile(), JSON.stringify(all, null, 2));
  } catch {}
  return family;
}
function without(list, blocked, now = Date.now()) {
  const dead = new Set(Object.entries(blocked).filter(([, at]) => now - at < BLOCK_HOURS * 3600 * 1000).map(([f]) => f));
  return (list ?? []).filter((id) => !dead.has(String(id).split("-")[0].toLowerCase()));
}
function usable(out) {
  if (!out || !blockedNow) return out;
  return { image: without(out.image, blockedNow), video: without(out.video, blockedNow) };
}
export const acceptedKnown = () => usable(acceptedNow);
export async function accepted() {
  await loadBlocked();
  return usable(await acceptedRaw());
}
function acceptedRaw() {
  if (FAKE) return Promise.resolve(null);
  if (acceptedNow && Date.now() - acceptedAt < 6 * 3600 * 1000) return Promise.resolve(acceptedNow);
  acceptedAsking ??= (async () => {
    const key = await getKey();
    if (!key) return acceptedNow;
    const out = {};
    for (const kind of ["image", "video"]) {
      const r = await fetch(`${API}/flows/${kind}`, { method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" }, body: JSON.stringify({ model_id: "shutta-which-models", prompt: "-" }), signal: AbortSignal.timeout(15000) }).catch(() => null);
      const d = await r?.json().catch(() => null);
      const tags = Array.isArray(d?.detail) ? d.detail.find((x) => x?.type === "union_tag_invalid")?.ctx?.expected_tags : null;
      if (typeof tags !== "string") return acceptedNow;
      out[kind] = [...tags.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    }
    acceptedNow = out;
    acceptedAt = Date.now();
    return out;
  })().finally(() => (acceptedAsking = null));
  return acceptedAsking;
}

/** Plain words for what went wrong. */
function explain(status, body) {
  const gone = Array.isArray(body?.detail) ? body.detail.find((x) => x?.type === "union_tag_invalid") : null;
  if (gone) {
    acceptedAt = 0; // ask again which models it takes
    return `ElevenLabs no longer offers the model ${gone.ctx?.tag ?? ""}. Pick another model.`;
  }
  const detail = body?.detail?.message ?? body?.detail?.status ?? body?.detail ?? body?.message ?? "";
  if (status === 401) return "ElevenLabs did not accept the API key. Set it again in Settings.";
  if (status === 402) return "Image and video generation needs an ElevenLabs Pro plan or above.";
  if (status === 429) return "ElevenLabs is busy or the limit is reached. Try again in a minute.";
  if (status === 422) return `ElevenLabs refused a setting: ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 200)}`;
  return typeof detail === "string" && detail ? detail : `ElevenLabs answered ${status}`;
}

// Credits. ElevenLabs has no price list or estimate in its API, so the board learns prices: before a run it reads
// the balance, after the run's versions are done it reads it again, and the difference divided by the versions that
// finished is the price of one version for that model and those settings. It only counts a run that was alone
// (nothing else started in between), and it keeps the last few readings per setting in the app's own folder.

/** What sets the price: the window sends it (`priceKey` in src/make.ts fills in the model's defaults). */
function priceKey(job) {
  const given = typeof job.price === "string" && job.price.length < 400 ? job.price : "";
  return given || `${job.model_id}|${Object.keys(job.params ?? {}).filter((k) => k !== "seed").sort().map((k) => `${k}=${job.params[k]}`).join("&")}`;
}

let balanceCache = null;

/** Credits left this period, or null when unknown. */
export async function balance(fresh = false) {
  if (FAKE) return null;
  if (!fresh && balanceCache && Date.now() - balanceCache.at < 20_000) return balanceCache.value;
  const key = await getKey();
  if (!key) return null;
  try {
    const r = await fetch(`${API}/user/subscription`, { headers: { "xi-api-key": key } });
    if (!r.ok) return null;
    const d = await r.json();
    const value = { left: Math.max(0, d.character_limit - d.character_count), limit: d.character_limit, resets: d.next_character_count_reset_unix ?? null };
    balanceCache = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
}

async function pricesFile() {
  const { app } = await import("electron");
  return path.join(app.getPath("userData"), "prices.json");
}

export async function prices() {
  try {
    const all = JSON.parse(await readFile(await pricesFile(), "utf8"));
    // The price per version is the middle of the last readings, so one odd run does not throw it off.
    return Object.fromEntries(Object.entries(all).map(([k, list]) => [k, [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]]));
  } catch {
    return {};
  }
}

async function remember(key, each) {
  let all = {};
  try {
    all = JSON.parse(await readFile(await pricesFile(), "utf8"));
  } catch {}
  all[key] = [...(all[key] ?? []), Math.round(each)].slice(-5);
  await writeFile(await pricesFile(), JSON.stringify(all, null, 2));
}

let runs = 0; // runs started since the app opened
const measuring = new Map(); // job id -> the run it belongs to
const outcome = new Map(); // job id -> "completed" | "error"

async function measureStart(key, ids, before) {
  const run = { key, ids, before, runAtStart: runs };
  for (const id of ids) measuring.set(id, run);
}

async function measureDone(id, result) {
  const run = measuring.get(id);
  if (!run) return;
  outcome.set(id, result);
  if (!run.ids.every((i) => outcome.has(i))) return;
  for (const i of run.ids) measuring.delete(i);
  const done = run.ids.filter((i) => outcome.get(i) === "completed").length;
  for (const i of run.ids) outcome.delete(i);
  if (!done || !run.before || runs !== run.runAtStart) return; // something else ran meanwhile: the difference would mix them
  // ElevenLabs may book the charge a moment after the file is ready.
  await new Promise((r) => setTimeout(r, 4000));
  if (runs !== run.runAtStart) return;
  const after = await balance(true);
  if (!after) return;
  const spent = run.before.left - after.left;
  if (spent > 0) await remember(run.key, spent / done);
}

/**
 * Start `count` takes. job = { kind: "image" | "video", model_id, prompt, params, refs: [{ role, path | generation }] }.
 * Each role becomes the model's field: images and reference_images are lists, start_frame and end_frame single.
 */
export async function start(data, job) {
  if (!FAKE && isHiggsfieldModel(job.model_id)) return startHiggsfield(data, job); // electron/higgsfield.mjs
  if (FAKE) return Array.from({ length: Math.max(1, Math.min(4, Number(job.count) || 1)) }, () => ({ id: `fake${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, kind: job.kind === "video" ? "video" : "image" }));
  const key = await getKey();
  if (!key) throw Object.assign(new Error("Add your ElevenLabs API key first."), { code: "key" });
  const takes = await accepted().catch(() => null);
  const kindOf = job.kind === "video" ? "video" : "image";
  if (takes?.[kindOf] && !takes[kindOf].includes(job.model_id)) throw new Error(`${job.model_id} is not available on this ElevenLabs key right now (dropped, or needs approval). Pick another model.`);
  const body = { model_id: job.model_id, prompt: job.prompt, ...(job.params ?? {}) };
  for (const ref of job.refs ?? []) {
    const r = await reference(data, ref);
    const role = ref.role || "images";
    if (role === "start_frame" || role === "end_frame" || role === "image" || role === "audio" || role === "mask") body[role] = r;
    else if (/^veo-/.test(job.model_id) && role === "images") (body.images ??= []).push({ image: r, role: ref.as || "subject" });
    else (body[role] ??= []).push(r);
  }
  const count = Math.max(1, Math.min(4, Number(job.count) || 1));
  const kind = job.kind === "video" ? "video" : "image";
  const alone = measuring.size === 0;
  const before = alone ? await balance(true) : null;
  runs++;
  const ids = [];
  for (let i = 0; i < count; i++) {
    const r = await fetch(`${API}/flows/${kind}`, { method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (ids.length) break; // keep the takes that did start
      if (refusedForKey(r.status, d)) await blockFamily(job.model_id).catch(() => {});
      throw Object.assign(new Error(explain(r.status, d)), { code: r.status });
    }
    ids.push(d.id);
    takeModel.set(d.id, job.model_id);
  }
  balanceCache = null;
  if (alone && before) void measureStart(priceKey(job), ids, before);
  return ids.map((id) => ({ id, kind }));
}

const downloading = new Map();
const takeModel = new Map(); // take id -> model id, so a refusal that comes back through status() can block the family

/** Where a job stands. Finished files are downloaded once; failed ones say why. */
export async function status(data, board, kind, id) {
  if (isHiggsfieldTake(id)) return higgsfieldTakeStatus(data, board, id);
  if (FAKE) {
    const started = parseInt(id.slice(4, 12), 36);
    if (Date.now() - started < 3000) return { id, status: "generating" };
    const dir = path.join(data, "media", board.replace(/[^\w-]+/g, ""), "generated");
    await mkdir(dir, { recursive: true });
    const out = path.join(dir, `${id}.png`);
    if (!existsSync(out)) await writeFile(out, await readFile(FAKE));
    return { id, status: "completed", src: `media/${board}/generated/${id}.png` };
  }
  const key = await getKey();
  if (!key) return { id, status: "pending" }; // keep waiting: once the key is back, the take is followed again
  const dir = path.join(data, "media", board.replace(/[^\w-]+/g, ""), "generated");
  for (const ext of [".png", ".jpg", ".webp", ".mp4"]) {
    if (existsSync(path.join(dir, `${id}${ext}`))) return { id, status: "completed", src: `media/${board}/generated/${id}${ext}` };
  }
  const r = await fetch(`${API}/flows/${kind}/${id}`, { headers: { "xi-api-key": key } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return { id, status: r.status === 429 ? "generating" : "error", error: explain(r.status, d) };
  if (d.status === "failed") {
    const why = { moderated: "The generator refused this prompt (moderation).", timeout: "The generator timed out.", invalid_parameters: "A setting was not valid for this model." }[d.failure_reason];
    void measureDone(id, "error");
    if (refusedForKey(200, { message: d.error_message }) && takeModel.get(id)) await blockFamily(takeModel.get(id)).catch(() => {});
    return { id, status: "error", error: why ?? d.error_message ?? d.failure_reason ?? "The take failed." };
  }
  if (d.status !== "completed" || !d.content_url) return { id, status: d.status === "pending" ? "pending" : "generating" };
  const ext = /video/.test(d.content_mime_type ?? "") ? ".mp4" : /jpeg/.test(d.content_mime_type ?? "") ? ".jpg" : /webp/.test(d.content_mime_type ?? "") ? ".webp" : ".png";
  const file = path.join(dir, `${id}${ext}`);
  if (!downloading.has(id)) {
    downloading.set(
      id,
      (async () => {
        await mkdir(dir, { recursive: true });
        const res = await fetch(d.content_url);
        if (!res.ok) throw new Error("Could not download the take.");
        await writeFile(`${file}.part`, Buffer.from(await res.arrayBuffer()));
        await import("node:fs/promises").then((fs) => fs.rename(`${file}.part`, file));
      })().finally(() => setTimeout(() => downloading.delete(id), 5000)),
    );
  }
  await downloading.get(id);
  void measureDone(id, "completed");
  return { id, status: "completed", src: `media/${board}/generated/${id}${ext}` };
}

/**
 * Sound, made with ElevenLabs: a voice saying a text (text to speech), a sound effect from a description, or a music
 * cue. job = { kind: "voice" | "effect" | "music", text, seconds?, voice? (a voice name or id) }. The file is saved
 * in <data>/media/<board>/generated/ and its path returned. One call, ready when it returns.
 */
let voicesCache = null;
async function voiceId(key, wanted) {
  voicesCache ??= await fetch(`${API}/voices`, { headers: { "xi-api-key": key } })
    .then((r) => (r.ok ? r.json() : { voices: [] }))
    .then((d) => d.voices ?? [])
    .catch(() => []);
  const w = String(wanted ?? "").toLowerCase().trim();
  const found = w && voicesCache.find((v) => v.voice_id === wanted || v.name.toLowerCase() === w || v.name.toLowerCase().startsWith(w));
  return (found ?? voicesCache[0])?.voice_id ?? "JBFqnCBsd6RMkjVDRZzb";
}

export async function makeSound(data, board, job) {
  const key = await getKey();
  if (!key) throw Object.assign(new Error("Add your ElevenLabs API key first."), { code: "key" });
  const text = String(job.text ?? "").trim();
  if (!text) throw new Error("Say what it should be.");
  const kind = job.kind === "voice" || job.kind === "music" ? job.kind : "effect";
  let url;
  let body;
  if (kind === "voice") {
    url = `${API}/text-to-speech/${await voiceId(key, job.voice)}?output_format=mp3_44100_128`;
    body = { text, model_id: "eleven_multilingual_v2" };
  } else if (kind === "effect") {
    url = `${API}/sound-generation?output_format=mp3_44100_128`;
    body = { text, ...(job.seconds ? { duration_seconds: Math.max(0.5, Math.min(22, Number(job.seconds))) } : {}) };
  } else {
    url = `${API}/music?output_format=mp3_44100_128`;
    body = { prompt: text, music_length_ms: Math.round(Math.max(5, Math.min(300, Number(job.seconds) || 20)) * 1000), ...(job.instrumental ? { force_instrumental: true } : {}) };
  }
  const r = await fetch(url, { method: "POST", headers: { "xi-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(explain(r.status, await r.json().catch(() => ({}))));
  const dir = path.join(data, "media", String(board).replace(/[^\w-]+/g, ""), "generated");
  await mkdir(dir, { recursive: true });
  const id = `${kind}-${Date.now().toString(36)}`;
  await writeFile(path.join(dir, `${id}.mp3`), Buffer.from(await r.arrayBuffer()));
  balanceCache = null;
  return { src: `media/${String(board).replace(/[^\w-]+/g, "")}/generated/${id}.mp3`, kind };
}
