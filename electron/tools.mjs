/**
 * The command line tools Shutta runs (ffmpeg, ffprobe, yt-dlp, cloudflared, claude), found in one place, so the app
 * works on a Mac without Homebrew. Each tool is looked for in this order:
 *
 *   1. the copy bundled with the app: <Resources>/bin when packaged, <repo>/vendor/bin in dev (scripts/fetch-tools.sh)
 *   2. the app's own folder: ~/Library/Application Support/Film Board/bin (a tool the app installed for itself)
 *   3. Homebrew and /usr/local: /opt/homebrew/bin, /usr/local/bin
 *   4. PATH
 *
 * `toolEnv()` is process.env with PATH in that order, for spawning a tool by its bare name (Node looks a command up in
 * the PATH of the env it is given). `toolPath(name)` is the full path of the first copy found, or null.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, "..");
const packaged = here.includes("app.asar");
// The app's hidden folder keeps the old name on purpose (see main.mjs); the sound tools live there too.
const appHome = path.join(os.homedir(), "Library", "Application Support", "Film Board");
let audioEnv = process.env.FILM_BOARD_AUDIO_ENV || path.join(appHome, "audio-env");

/** Where the app's own Python for the sound tools lives (server.mjs's setAudioEnv passes it on). */
export function setToolsAudioEnv(dir) {
  if (dir) audioEnv = dir;
}

/** Folders that hold a copy shipped with the app or installed by it, best first. */
function ownDirs() {
  const dirs = [];
  if (packaged && process.resourcesPath) dirs.push(path.join(process.resourcesPath, "bin"));
  else dirs.push(path.join(repo, "vendor", "bin"));
  dirs.push(path.join(appHome, "bin"));
  return dirs.filter((d) => existsSync(d));
}

const SYSTEM = ["/opt/homebrew/bin", "/usr/local/bin"];

/** process.env with PATH searched in the order above, plus `extra`. */
export function toolEnv(extra = {}) {
  const PATH = [...ownDirs(), ...SYSTEM, process.env.PATH ?? ""].filter(Boolean).join(":");
  return { ...process.env, PATH, ...extra };
}

/** The copy shipped with the app or installed by it, or null (no Homebrew, no PATH). */
export function ownTool(name) {
  for (const d of ownDirs()) {
    const p = path.join(d, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/** The full path of the first copy of `name` found, or null. */
export function toolPath(name) {
  const dirs = [...ownDirs(), ...SYSTEM, ...(process.env.PATH ?? "").split(":").filter(Boolean)];
  for (const d of dirs) {
    const p = path.join(d, name);
    if (existsSync(p)) return p;
  }
  return null;
}

const versions = new Map(); // path -> first line of its version output
function versionOf(bin, args) {
  if (versions.has(bin)) return Promise.resolve(versions.get(bin));
  return new Promise((resolve) => {
    execFile(bin, args, { env: toolEnv(), timeout: 10000 }, (err, stdout, stderr) => {
      const line = String(stdout || stderr || "").trim().split("\n")[0]?.trim() || undefined;
      if (!err && line) versions.set(bin, line);
      resolve(err ? undefined : line);
    });
  });
}

async function check(name, args, hint) {
  const p = toolPath(name);
  if (!p) return { ok: false, hint };
  const version = await versionOf(p, args);
  return version ? { ok: true, path: p, version, hint } : { ok: false, path: p, hint: `${hint} (found at ${p}, but it does not run)` };
}

/**
 * What is there and what is missing. ffmpeg and ffprobe are needed for almost everything; the rest is needed only by
 * one feature each. Each entry: { ok, path?, version?, hint }. `agent`: agentStatus(), when the caller has it already.
 */
export async function checkTools(agent) {
  const [ffmpeg, ffprobe, ytdlp, cloudflared] = await Promise.all([
    check("ffmpeg", ["-version"], "Shutta needs ffmpeg to read films, make frames and export. Reinstall Shutta, or install it: brew install ffmpeg"),
    check("ffprobe", ["-version"], "Shutta needs ffprobe to read films. Reinstall Shutta, or install it: brew install ffmpeg"),
    checkYtdlp(),
    check("cloudflared", ["--version"], "Needed only to share a project. Install it: brew install cloudflared"),
  ]);
  const { agentStatus } = await import("./agent.mjs"); // agent.mjs imports this file, so load it late
  const s = agent ?? (await agentStatus().catch(() => ({ ready: false, reason: "missing" })));
  const claude = s.ready
    ? { ok: true, path: s.bin, hint: "Claude is ready." }
    : s.reason === "login"
      ? { ok: false, path: s.bin, signedIn: false, hint: "Sign in to Claude in the Claude panel." }
      : { ok: false, hint: "Install the Claude app, then sign in: https://claude.ai/download" };
  const python = audioEnv && path.join(audioEnv, "bin", "python");
  const soundTools = python && existsSync(python)
    ? { ok: true, path: audioEnv, hint: "Sound tools are installed." }
    : { ok: false, hint: "Optional: sound tools split a film's sound into voice, music and effects." };
  return { ffmpeg, ffprobe, ytdlp, cloudflared, claude, soundTools };
}

/** yt-dlp the way server.mjs finds it: FILM_BOARD_YTDLP, the app's copy, the audio-env copy, then the search above. */
async function checkYtdlp() {
  const hint = "Needed to bring in films from a link.";
  const own = audioEnv && path.join(audioEnv, "bin", "yt-dlp");
  const p = process.env.FILM_BOARD_YTDLP || ownTool("yt-dlp") || (own && existsSync(own) ? own : null) || toolPath("yt-dlp");
  if (!p) return { ok: false, hint };
  const version = await versionOf(p, ["--version"]);
  return version ? { ok: true, path: p, version, hint } : { ok: false, path: p, hint: `${hint} (found at ${p}, but it does not run)` };
}
