// Isolate this sound: lift one sound out of a mix with Meta's SAM Audio (electron/isolate.py), for the Studio.
//
// SAM Audio lives in its own Python (<appData>/Film Board/sam-env), apart from the other sound tools so its many
// libraries cannot break them. Its weights are gated: Meta grants access on Hugging Face by hand, then the weights
// download with the person's own Hugging Face token, kept in the macOS Keychain ("Film Board Hugging Face") and given
// to the script as HF_TOKEN. They are kept in audio-models/hf.
//
// One job at a time (it is heavy). A job cuts the stretch around the clip from its sound file (ffmpeg), asks SAM Audio
// for the sound described, anchored to where the clip is, and writes the sound and the rest next to the film's
// breakdown, in <film>-studio/isolated/. Peaks of the sound come back with it, so the timeline draws its own waveform.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { toolEnv } from "./tools.mjs";
import { fileURLToPath } from "node:url";

const SERVICE = "Film Board Hugging Face";
const ACCOUNT = "huggingface";
const MODEL = "facebook/sam-audio-small"; // the best of the three on effects (General SFX), and the lightest
const PAD = 1.5; // seconds of the mix around the clip, so the model hears the sound in context
const RATE = 100; // peaks per second, as the film's

let home = null; // <appData>/Film Board
export function setIsolateHome(audioEnv) {
  home = audioEnv ? path.dirname(audioEnv) : null;
}
const python = () => home && path.join(home, "sam-env", "bin", "python");
const installed = () => !!home && existsSync(python()) && existsSync(path.join(home, "sam-env", "lib", "python3.12", "site-packages", "sam_audio"));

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
let token;
async function getToken() {
  if (token !== undefined) return token;
  const r = await security(["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"]);
  token = r.ok && r.out ? r.out : null;
  return token;
}

/** Can the Hugging Face account behind `t` download the weights? true, false (not granted yet), or throws. */
async function access(t) {
  const who = await fetch("https://huggingface.co/api/whoami-v2", { headers: { authorization: `Bearer ${t}` } });
  if (who.status === 401) throw Object.assign(new Error("Hugging Face did not accept this token."), { status: 400 });
  const r = await fetch(`https://huggingface.co/${MODEL}/resolve/main/config.json`, { method: "HEAD", headers: { authorization: `Bearer ${t}` }, redirect: "manual" });
  return r.status < 400;
}

/** What the Studio needs to know: installed, a token saved, and whether Meta has granted access (null: unknown). */
let granted = null;
export async function isolateStatus() {
  const t = await getToken();
  if (t && granted !== true) granted = await access(t).catch(() => null);
  return { installed: installed(), token: !!t, access: t ? granted : false, model: MODEL, page: `https://huggingface.co/${MODEL}` };
}

export async function setToken(value) {
  const clean = String(value ?? "").trim();
  if (!/^hf_[\w]{20,200}$/.test(clean)) throw Object.assign(new Error("That does not look like a Hugging Face token (it starts with hf_)."), { status: 400 });
  granted = await access(clean);
  // Interactive mode reads the command from stdin, so the token never shows up in the process list.
  const r = await security(["-i"], `add-generic-password -U -s "${SERVICE}" -a ${ACCOUNT} -w ${clean}\n`);
  if (!r.ok) throw new Error("Could not save the token in the Keychain.");
  token = clean;
  return isolateStatus();
}
export async function removeToken() {
  token = null;
  granted = null;
  await security(["delete-generic-password", "-s", SERVICE, "-a", ACCOUNT]);
}

// ---------- jobs ----------
const jobs = new Map(); // id -> { state, step, result, error }
let line = Promise.resolve();

function run(cmd, args, env, onLine) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: toolEnv(env), stdio: ["ignore", "pipe", "pipe"] });
    let out = "",
      err = "";
    p.stdout.on("data", (d) => {
      out += d;
      for (const l of String(d).split("\n")) if (l.startsWith("step ")) onLine?.(l.slice(5));
    });
    p.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    p.on("error", reject);
    p.on("close", (code) => resolve({ code, out, err }));
  });
}

/** Loudness 0..255 every 1/RATE s of a wav (ffmpeg reads it as 8 kHz mono floats). */
async function peaksOfWav(file) {
  const { out } = await new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", "8000", "-f", "f32le", "-"], { env: toolEnv(), stdio: ["ignore", "pipe", "ignore"] });
    const bufs = [];
    p.stdout.on("data", (d) => bufs.push(d));
    p.on("error", reject);
    p.on("close", () => resolve({ out: Buffer.concat(bufs) }));
  });
  const n = Math.floor(out.length / 4);
  const step = 8000 / RATE;
  const peaks = [];
  for (let i = 0; i < n; i += step) {
    let m = 0;
    for (let j = i; j < Math.min(n, i + step); j++) m = Math.max(m, Math.abs(out.readFloatLE(j * 4)));
    peaks.push(Math.min(255, Math.round(m * 255)));
  }
  return peaks;
}

/**
 * Start a job. `film`, `src` (the clip's sound file), `in`, `dur` (source seconds), `text`, `seed`: data-relative
 * paths. Returns its id; isolateJob(id) says how far it is.
 */
export async function startIsolate(data, { film, src, in: t0, dur, text, seed }) {
  const st = await isolateStatus();
  if (!st.installed) throw Object.assign(new Error("SAM Audio is not installed on this Mac."), { status: 409 });
  if (!st.token) throw Object.assign(new Error("Add your Hugging Face token first."), { status: 409 });
  const full = (p) => path.join(data, String(p));
  if (!existsSync(full(src))) throw Object.assign(new Error("The clip's sound file is not here."), { status: 404 });
  const id = `iso-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const job = { state: "waiting", step: "waiting for the job before it" };
  jobs.set(id, job);
  const dir = path.join(full(film).replace(/\.[^.]+$/, "") + "-studio", "isolated");
  const rel = (p) => path.relative(data, p).split(path.sep).join("/");
  line = line.then(async () => {
    try {
      job.state = "running";
      job.step = "cutting the stretch out";
      await mkdir(dir, { recursive: true });
      const from = Math.max(0, Number(t0) - PAD);
      const pad = Number(t0) - from;
      const win = path.join(dir, `${id}-in.wav`);
      const cut = await run("ffmpeg", ["-v", "error", "-y", "-ss", String(from), "-t", String(Number(dur) + pad + PAD), "-i", full(src), "-ac", "1", "-ar", "48000", win], {});
      if (cut.code !== 0) throw new Error("Could not read the clip's sound.");
      const out = path.join(dir, `${id}.wav`);
      const rest = path.join(dir, `${id}-rest.wav`);
      const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "isolate.py").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
      const arg = JSON.stringify({ audio: win, out, rest, text, spans: [[pad, pad + Number(dur)]], model: MODEL, seed: Number(seed) || 0 });
      const r = await run("nice", ["-n", "10", python(), script, arg], { HF_TOKEN: await getToken(), HF_HOME: path.join(home, "audio-models", "hf"), PYTHONUNBUFFERED: "1" }, (s) => (job.step = s));
      await rm(win, { force: true });
      const last = JSON.parse(r.out.trim().split("\n").pop() || "{}");
      if (last.error === "access") {
        granted = false;
        throw Object.assign(new Error("Meta has not granted your Hugging Face account access to SAM Audio yet."), { code: "access" });
      }
      if (r.code !== 0 || last.error) throw new Error(last.detail || r.err.split("\n").filter(Boolean).pop() || "SAM Audio stopped.");
      granted = true;
      job.step = "drawing it";
      const peaks = await peaksOfWav(out);
      job.result = { src: rel(out), rest: rel(rest), pad, rate: RATE, peaks, device: last.device, seconds: last.seconds };
      job.state = "done";
    } catch (e) {
      job.state = "failed";
      job.error = e.message;
      job.code = e.code;
    }
  });
  return id;
}
export function isolateJob(id) {
  return jobs.get(id) ?? null;
}
// for a test from the command line: node isolate.mjs <data> <json>
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  setIsolateHome(path.join(process.env.HOME, "Library/Application Support/Film Board/audio-env"));
  const id = await startIsolate(process.argv[2], JSON.parse(process.argv[3]));
  const t = setInterval(() => {
    const j = jobs.get(id);
    console.log(j.state, j.step, j.error ?? "");
    if (j.state === "done" || j.state === "failed") clearInterval(t), console.log(JSON.stringify({ ...j.result, peaks: j.result?.peaks.length }));
  }, 2000);
}
