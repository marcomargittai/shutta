// The board's local server: board files, media with byte ranges, uploads, and live change events.
// It runs inside the Electron main process (see main.mjs). Plain Node, no framework.
//
//   GET  /api/boards                 boards as [{ id, name }] (files in <data>/boards/*.json)
//   GET  /api/file?path=boards/x.json read a JSON file inside the data folder
//   PUT  /api/file?path=boards/x.json write it (temp file + rename, so watchers never see half a file)
//   POST /api/upload?path=<folder>&name=<file>  store a dropped file, returns { path }
//   POST /api/text?path=export/x.html write a text file (exports)
//   POST /api/reveal?path=<file>      show a file in Finder
//   POST /api/open?path=<file>        open a file (a document card) in its own app
//   POST /api/capture?board=<id>&url=<film link>  download a film (yt-dlp), find its cuts (ffmpeg) and save one
//                                     frame per shot; returns { title, film, frames: [{ src, start, seconds }], w, h }
//                                     A page that is not a video itself (a case study) is read for the videos on it
//                                     (electron/page-videos.mjs); `#video=<n>` on the link (or `&video=<n>`) picks one in
//                                     page order. Several and no pick answers 409 { error, videos: [{ n, name, link }] }.
//   GET  /api/page-videos?url=<page>  the videos on a page, in page order, with titles and lengths (not for guests)
//   GET  /api/agent?board=<id>       the board's conversation with Claude, and whether Claude Code is ready
//   POST /api/agent?board=<id>       { text, context } runs one message; streams JSON lines (text, tool, done, error)
//   DELETE /api/agent?board=<id>     start a fresh conversation
//   POST /api/agent/login            sign Claude Code in: opens the Claude sign-in page in the browser
//   POST /api/agent/login/code { code }  finish it with the code the Claude page shows, pasted by the user
//   GET  /api/setup                  { key: is the ElevenLabs key set, agent: is Claude Code ready, tools: ffmpeg, ffprobe, ytdlp, cloudflared, claude, soundTools }
//   POST /api/sound  { film, shots }  a broken-down film's sound: loudness, quiet parts, words, per shot, and `study`
//   POST /api/sound-study { film, shots }  only the sound design study (stems, hits, sync with the picture), per film and shot
//   DELETE /api/board?id=<id>        delete a project: its board and chat move to <data>/trash/
//   POST /api/make-sound?board=<id> { kind: voice|effect|music, text, seconds?, voice?, instrumental? }  a sound file, made
//   GET  /api/credits                { balance: { left, limit, resets } | null, prices: { "<model>|<settings>": credits per version } }
//   POST /api/key  { key }  DELETE /api/key   store or remove the ElevenLabs key (macOS Keychain)
//   POST /api/generate               { kind, model_id, prompt, params, refs, count } starts takes, returns [{ id, kind }]
//   GET  /api/jobs?board=&ids=image:abc,video:def   where each take stands; finished files are downloaded
//   POST /api/transcribe             audio in, { text } out (local Whisper, nothing leaves the Mac)
//   POST /api/breakdown?film=<path in data>  break a film down for the Studio in the background (electron/breakdown.mjs):
//                                     proxy, sprite, shots, peaks, stems, hits in <film>-studio/; answers like GET at once
//   GET  /api/breakdown?film=<path>   { state: idle|queued|running|done|error, stage, progress, overall, error, manifest }
//                                     (manifest paths relative to the data folder, fetch them via /files/<path>)
//   POST /api/still { film, t }       a full-size jpg of that frame in <film>-studio/stills/; returns { src }
//   POST /api/studio-export { board, edit, name? }  render a Studio edit with ffmpeg to media/<board>/made/studio-...mp4
//   POST /api/studio-render/start|frame|finish|cancel  the same, with the picture drawn by the Studio frame by frame
//                                     (.m4a when it has only sound); returns { src, seconds }
//   POST /api/footage?board=<id> { files?: [abs paths], folder?: abs dir, page?: id or name }  raw clips onto a page for
//                                     review: 720p copies in media/<board>/footage/, one at a time; GET it for progress
//   POST /api/footage/upload?board=<id>&name=<file>&page=<page>  the same for one file sent as the body (streamed)
//   GET  /api/events                 Server-Sent Events: "changed" { path } for every JSON change on disk, and
//                                     "focus" { board, page?, nodes?, studio?, label? } (Follow Claude)
//   POST /api/focus  { board, page?, nodes?, studio?, label? }  windows that follow Claude go there (this Mac only)
//   POST /api/feedback { text, email?, screenshot?, images?: data URLs, board? }, GET lists them  saved to <userData>/feedback/outbox, then sent (electron/feedback.mjs; this Mac only)
//   GET/POST /api/support         the "support Shutta" card's state (electron/support.mjs; this Mac only)
//   GET  /api/plan[?check=1]  { tier: free|pro, email?, renews?, error? } (electron/license.mjs; this Mac only). POST { key } activates,
//                    DELETE removes. Free: one project; a new board file or an invite answers 402 { need: "pro" }.
//   GET  /api/update  { current, update: { version, url, notes } | null } from https://shutta.marcomargittai.com/latest.json (electron/updates.mjs)
//   GET  /files/<relative path>       media from the data folder, with byte ranges (video seeking needs them);
//                                     ?w=<px> (and ?t=<s> for a film) answers a small cached JPEG (electron/thumbs.mjs)
//   GET  /<path>                      a file in <data>/public/ (board paths that start with "/")
//
// Anything else goes to the UI handler: Vite's dev middleware in dev mode, the built UI in the app.

import { execFile } from "node:child_process";
import { followTakes } from "./follow.mjs";
import { supportState, supportUpdate } from "./support.mjs";
import { agentStatus, clearChat, readChat, resumeChat, runTurn, summary } from "./agent.mjs";
import { bringPins, connectorsApi } from "./connectors.mjs";
import { storageAct, storageState } from "./storage.mjs";
import { here } from "./here.mjs";
import { listSkills, newSkill } from "./skills.mjs";
import { idsFor, refOfId, setIdsHome } from "./ids.mjs";
import { isolateJob, isolateStatus, removeToken, setIsolateHome, setToken, startIsolate } from "./isolate.mjs";
import { accepted as acceptedModels, balance, getKey, makeSound, prices, removeKey, setKey, start as startTakes, status as takeStatus } from "./generate.mjs";
import { createHash } from "node:crypto";
import { setPython as setBreakdownPython, start as startBreakdown, status as breakdownStatus, stopAll as stopBreakdowns } from "./breakdown.mjs";
import { exportEdit, renderCancel, renderFinish, renderFrame, renderPiece, renderStart } from "./studio-export.mjs";
import { applyOps, defaultEdit as studioDefault, summarize as summarizeEdit } from "./studio-ops.mjs";
import { filmPlan, lightOf, thumb, thumbable } from "./thumbs.mjs";
import { lookAt } from "./look.mjs";
import { previewAll, previewBoard } from "./previews.mjs";
import { addFootage, footageStatus, uploadFootage } from "./footage.mjs";
import { addFeedback, flushOutbox, listFeedback } from "./feedback.mjs";
import { candidates, listing, nameOf, publicHttp, splitPick, videosOnPage } from "./page-videos.mjs";
import { activate as activateLicense, deactivate as deactivateLicense, plan, startLicense, validate as validateLicense } from "./license.mjs";
import { startUpdates, update as updateNotice } from "./updates.mjs";
import os, { tmpdir } from "node:os";
import { createReadStream, existsSync, watch } from "node:fs";
import { pipeline } from "node:stream";
import { copyFile, mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { ownTool, setToolsAudioEnv, toolEnv, checkTools } from "./tools.mjs";
import { cancelSoundSetup, setSoundSetupHome, soundSetupStatus, startSoundSetup, whisperBin } from "./sound-setup.mjs";
import { fileURLToPath } from "node:url";

const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".avif": "image/avif", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4",
};

/** A path inside `base`, or null if it tries to leave it. */
function inside(base, rel) {
  const full = path.resolve(base, rel.replace(/^\/+/, ""));
  return full === base || full.startsWith(base + path.sep) ? full : null;
}

/** How long a clip runs, in seconds (ffprobe), or null. */
async function clipLength(file) {
  try {
    const d = Number(JSON.parse((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", file])).stdout).format?.duration);
    return Number.isFinite(d) && d > 0 ? d : null;
  } catch {
    return null;
  }
}

function body(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const exists = (p) => stat(p).then((s) => s, () => null);

/** Mean and spread of each colour channel of one frame (64×64), for matching shots: { m: [r,g,b], sd: [r,g,b] } in 0..1. */
function frameStats(data, src, t) {
  const file = path.resolve(data, String(src ?? "").replace(/^\/+/, ""));
  if (!file.startsWith(data + path.sep)) return Promise.reject(new Error("Not a file of this board"));
  return new Promise((resolve, reject) =>
    execFile("ffmpeg", ["-v", "error", "-ss", String(Math.max(0, t)), "-i", file, "-frames:v", "1", "-vf", "scale=64:64", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { env: toolEnv(), encoding: "buffer", maxBuffer: 1 << 20 }, (err, out) => {
      if (err || !out?.length) return reject(new Error("Could not read that shot"));
      const n = out.length / 3,
        m = [0, 0, 0],
        sq = [0, 0, 0];
      for (let i = 0; i < out.length; i += 3)
        for (let k = 0; k < 3; k++) {
          const v = out[i + k] / 255;
          m[k] += v;
          sq[k] += v * v;
        }
      const mean = m.map((x) => x / n);
      resolve({ m: mean, sd: sq.map((x, k) => Math.sqrt(Math.max(1e-6, x / n - mean[k] * mean[k]))) });
    }),
  );
}

/** Send a file, honouring a Range header. Returns false if there is no such file. */
export async function sendFile(req, res, full) {
  const s = await exists(full);
  if (!s || !s.isFile()) return false;
  res.setHeader("Content-Type", types[path.extname(full).toLowerCase()] ?? "application/octet-stream");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "no-cache");
  // round 8 (F1): a validator, so a page that already has the file (a sprite, peaks, a small copy) is answered
  // "not changed" instead of being sent it again on every open; a changed file has a new size or time
  const tag = `W/"${s.size.toString(36)}-${Math.floor(s.mtimeMs).toString(36)}"`;
  res.setHeader("ETag", tag);
  res.setHeader("Last-Modified", new Date(Math.floor(s.mtimeMs / 1000) * 1000).toUTCString());
  // the Studio reads video from this Mac's other local name into WebGL, which needs the file to say it may
  const origin = String(req.headers.origin ?? "");
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  const asked = String(req.headers["if-none-match"] ?? "");
  if (asked && asked.split(/\s*,\s*/).includes(tag) && (req.method === "GET" || req.method === "HEAD")) {
    res.statusCode = 304;
    res.end();
    return true;
  }
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, s.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), s.size - 1) : s.size - 1;
    if (start >= s.size || start > end) {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${s.size}`);
      res.end();
      return true;
    }
    res.statusCode = 206;
    res.setHeader("Content-Range", `bytes ${start}-${end}/${s.size}`);
    res.setHeader("Content-Length", end - start + 1);
    if (req.method === "HEAD") res.end();
    else stream(full, res, { start, end });
  } else {
    res.setHeader("Content-Length", s.size);
    if (req.method === "HEAD") res.end();
    else stream(full, res);
  }
  return true;
}

/**
 * ?plan=1 on a film: how a board card should start playing it ({ low: address of a light copy, or null }), and
 * ?v=low: that light copy (electron/thumbs.mjs). Returns false when neither was asked.
 */
async function sendFilmPlan(req, res, url, full) {
  if (url.searchParams.has("plan")) {
    const { light } = await filmPlan(full, !!req.guest);
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify({ low: light ? `${url.pathname}?v=low` : null }));
    return true;
  }
  if (url.searchParams.get("v") === "low") {
    const light = await lightOf(full);
    if (light && (await sendFile(req, res, light))) return true;
    res.statusCode = 404;
    res.end();
    return true;
  }
  return false;
}

/**
 * ?w=<px>: a small JPEG of a picture, or of a film's frame at ?t= (electron/thumbs.mjs), for the board. Returns false
 * when the original should go instead. A file still coming back from iCloud answers 504 after a while; the page asks
 * again and the job goes on meanwhile.
 */
async function sendSmall(req, res, url, full) {
  if (!thumbable(full)) return false;
  const made = thumb(full, Number(url.searchParams.get("w")) || 480, Number(url.searchParams.get("t") ?? NaN));
  const small = await Promise.race([made, new Promise((r) => setTimeout(() => r("slow"), 20000))]);
  if (small === "slow") {
    res.statusCode = 504;
    res.end();
    return true;
  }
  if (small && (await sendFile(req, res, small))) return true;
  if (!/\.(mp4|mov|m4v|webm)$/i.test(full)) return false;
  res.statusCode = 404; // no frame to show: never a whole film where a picture is wanted
  res.end();
  return true;
}

/**
 * A file to a response. A read that fails half way (a disk or file system timeout, ETIMEDOUT) or a viewer that goes
 * away ends this one response; it must never reach the main process as an uncaught error, which stops the whole app
 * behind a dialog.
 */
function stream(full, res, range) {
  const file = createReadStream(full, range);
  // A file still coming back from iCloud can take minutes. Answer 504 after a while, so the page can show it as
  // loading and ask again, instead of a request that hangs forever.
  const slow = setTimeout(() => {
    if (!res.headersSent) {
      res.statusCode = 504;
      res.removeHeader("Content-Length");
      res.removeHeader("Content-Range");
    }
    file.destroy();
    res.end();
  }, 20000);
  file.once("data", () => clearTimeout(slow));
  file.once("close", () => clearTimeout(slow));
  pipeline(file, res, (err) => {
    if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(`sendFile ${full}: ${err.code ?? err.message}`);
  });
}

/**
 * Start the server on 127.0.0.1.
 * @param {{ data: string, port: number, makeUi: (server: http.Server) => Promise<(req, res) => unknown> }} options
 * `makeUi` gets the http.Server (Vite attaches its hot-reload socket to it) and returns the UI handler.
 */
/** Run a command line tool, resolving with its output. Homebrew's folder is added so yt-dlp and ffmpeg are found. */
function run(cmd, args, extra = {}, opts = {}) {
  const env = toolEnv(extra);
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { env, maxBuffer: 64 * 1024 * 1024, ...opts }, (err, stdout, stderr) =>
      err ? reject(new Error(`${cmd}: ${String(stderr || err.message).trim().split("\n").pop()}`)) : resolve({ stdout, stderr }),
    ),
  );
}

/**
 * yt-dlp. Homebrew's copy breaks whenever Homebrew's Python does (it did: "No module named expat"), so the app keeps
 * its own in audio-env (uv's Python) and uses that once it is there. FILM_BOARD_YTDLP points at another copy.
 * When neither works, the app installs its own and tries again.
 */
let ytdlpPath = process.env.FILM_BOARD_YTDLP || null;
async function ytdlp(args, opts = {}) {
  const own = audioEnv && path.join(audioEnv, "bin", "yt-dlp");
  if (!ytdlpPath) ytdlpPath = ownTool("yt-dlp"); // the copy shipped with the app (electron/tools.mjs)
  if (!ytdlpPath && own && (await exists(own))) ytdlpPath = own;
  if (ytdlpPath) return run(ytdlpPath, args, {}, opts);
  try {
    return await run("yt-dlp", args, {}, opts);
  } catch (err) {
    const python = audioEnv && path.join(audioEnv, "bin", "python");
    if (!python || !(await exists(python))) throw err;
    await run("uv", ["pip", "install", "--python", python, "-U", "yt-dlp"]).catch(() => null);
    if (!(await exists(own))) throw err;
    ytdlpPath = own;
    return run(own, args, {}, opts);
  }
}

/**
 * Break a film down into shots: download it, find the cuts, save the middle-ish frame of each shot.
 * Files: <data>/media/<board>/films/<slug>.mp4 and <slug>/<n>.jpg, the layout reference shots already use.
 */
/**
 * Where the cuts are. Every frame gets a change score (ffmpeg's scene score). A cut is a spike: a big change (over
 * 0.3), or a clear one (over 0.09) at least three times the change of the frames around it. Fixed thresholds miss soft
 * cuts in dark films and catch moving graphics; comparing with the neighbours catches the first and skips the second.
 */
async function cutsOf(film, duration) {
  const { stdout } = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", film, "-vf", "scale=320:-2,select='gte(scene,0)',metadata=print:key=lavfi.scene_score:file=-", "-an", "-f", "null", "-"]);
  const rows = [];
  let t = 0;
  for (const line of stdout.split("\n")) {
    const time = line.match(/pts_time:([\d.]+)/);
    if (time) t = Number(time[1]);
    const score = line.match(/scene_score=([\d.]+)/);
    if (score) rows.push([t, Number(score[1])]);
  }
  const starts = [0];
  for (let i = 0; i < rows.length; i++) {
    const [time, score] = rows[i];
    const around = rows.slice(Math.max(0, i - 4), i + 5).filter((_, j) => j !== Math.min(i, 4)).map((r) => r[1]);
    const mean = around.reduce((a, b) => a + b, 0) / Math.max(1, around.length);
    const cut = score >= 0.3 || (score >= 0.09 && score >= 3 * Math.max(mean, 0.01));
    if (cut && time - starts[starts.length - 1] >= 0.25 && duration - time >= 0.25) starts.push(time);
  }
  return starts.slice(0, 200);
}

/**
 * The sound in layers (electron/layers.py): the voice and the rest as their own files, the music's parts and every
 * effect named with its time. Needs the app's own audio tools (<userData>/audio-env); without them, null.
 */
let audioEnv = null;
export function setAudioEnv(dir) {
  audioEnv = dir;
  setToolsAudioEnv(dir);
  setIsolateHome(dir);
  setBreakdownPython(dir);
  setSoundSetupHome(dir);
}
async function layersOf(data, film) {
  if (!audioEnv) return null;
  const python = path.join(audioEnv, "bin", "python");
  if (!(await exists(python))) return null;
  const out = film.replace(/\.mp4$/, "") + "-layers";
  // Python cannot read inside the app's archive: the script is unpacked next to it.
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "layers.py").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  // The tagger keeps its model in ~/panns_data; HOME points it at the app's own copy instead.
  const { stdout } = await run(python, [script, film, out], { HOME: path.join(path.dirname(audioEnv), "audio-models"), PYTHONUNBUFFERED: "1" });
  const d = JSON.parse(stdout.trim().split("\n").pop());
  const rel = (p) => path.relative(data, p).split(path.sep).join("/");
  return { voice: { src: rel(d.voice.src), env: d.voice.env }, rest: { src: rel(d.rest.src), env: d.rest.env }, music: d.music, effects: d.effects };
}

/**
 * The film's sound design, measured (electron/sound-study.py): the four stems (drums, bass, other, voice; split once
 * and kept in <film>-layers/stems), how loud it is and where, the hits, tempo and key, the dips and risers, the ending,
 * and how the sound answers the picture (does a cut, a flash or a zoom punch get a hit, how big, on which stem).
 * Per film and per shot. Kept as <film>-layers/study.json. Runs after the rest of the breakdown and never breaks it:
 * without the app's audio tools, or on any error, it is null.
 */
export async function studyOf(film, shots) {
  if (!audioEnv) return null;
  const python = path.join(audioEnv, "bin", "python");
  if (!(await exists(python))) return null;
  const out = film.replace(/\.mp4$/, "") + "-layers";
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "sound-study.py").replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  const starts = shots.map((s) => Number(s.start)).filter((s) => Number.isFinite(s)).join(",");
  const { stdout } = await run(python, [script, film, out, starts || "0"], { HOME: path.join(path.dirname(audioEnv), "audio-models"), PYTHONUNBUFFERED: "1" });
  return JSON.parse(stdout.trim().split("\n").pop());
}

/** soundOf, then the study on top; a study that fails leaves the rest of the sound as it was. */
async function soundAndStudy(film, shots, duration, data) {
  const sound = await soundOf(film, shots, duration, data);
  if (!sound) return sound;
  sound.study = await studyOf(film, shots).catch((err) => (console.error("sound study:", err.message), null));
  return sound;
}

/**
 * Pull a film's sound apart: loudness every tenth of a second (0 silent to 100 loud), where it goes quiet, and the
 * words said with their times (local Whisper). Then per shot: the words said in it and how loud it is on average.
 * Nothing here listens for genre or instruments; it measures.
 */
async function soundOf(film, shots, duration, data) {
  const probe = JSON.parse((await run("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "json", film])).stdout);
  if (!probe.streams?.length) return null;
  const { stdout } = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", film, "-vn", "-af", "aformat=channel_layouts=mono,aresample=8000,asetnsamples=n=800:p=0,astats=metadata=1:reset=1,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-", "-f", "null", "-"]);
  const env = [...stdout.matchAll(/RMS_level=(-?[\d.]+|-inf)/g)].map((m) => (m[1] === "-inf" ? 0 : Math.round(Math.max(0, Math.min(100, ((Number(m[1]) + 60) / 60) * 100)))));
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-i", film, "-vn", "-af", "silencedetect=noise=-38dB:d=0.4", "-f", "null", "-"]);
  const quiet = [];
  for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    if (m[1] === "start") quiet.push([Math.max(0, +Number(m[2]).toFixed(2)), +duration.toFixed(2)]);
    else if (quiet.length) quiet[quiet.length - 1][1] = +Number(m[2]).toFixed(2);
  }
  // The words, with their times. Whisper invents a "Thank you." over music; low-confidence pieces are left out.
  let words = [];
  const dir = path.join(tmpdir(), `film-board-sound-${Date.now()}`);
  try {
    await mkdir(dir, { recursive: true });
    await run(whisperBin() ?? "whisper", [film, "--model", process.env.FILM_BOARD_WHISPER || "base", "--output_format", "json", "--word_timestamps", "True", "--output_dir", dir, "--fp16", "False", "--verbose", "False"]);
    const out = JSON.parse(await readFile(path.join(dir, `${path.basename(film, path.extname(film))}.json`), "utf8"));
    for (const seg of out.segments ?? []) {
      if (seg.no_speech_prob > 0.6 || seg.avg_logprob < -1) continue;
      for (const w of seg.words ?? []) words.push({ t: +Number(w.start).toFixed(2), d: +(w.end - w.start).toFixed(2), text: String(w.word).trim() });
    }
  } catch {
    words = [];
  } finally {
    await import("node:fs/promises").then((fs) => fs.rm(dir, { recursive: true, force: true }));
  }
  const perShot = shots.map((s) => {
    const a = Math.floor(s.start * 10);
    const b = Math.max(a + 1, Math.ceil((s.start + s.seconds) * 10));
    const part = env.slice(a, b);
    const said = words.filter((w) => w.t >= s.start && w.t < s.start + s.seconds).map((w) => w.text).join(" ");
    return { level: part.length ? Math.round(part.reduce((x, y) => x + y, 0) / part.length) : 0, words: said };
  });
  const layers = data ? await layersOf(data, film).catch((err) => (console.error("layers:", err.message), null)) : null;
  return { duration: +duration.toFixed(2), env, quiet, words, cuts: shots.map((s) => s.start), perShot, layers };
}

/**
 * The videos on a page that yt-dlp cannot take as it is (electron/page-videos.mjs lists them in page order), with what
 * each one is when that is quick to learn: the player's own title and length (yt-dlp for embeds, ffprobe for files).
 * Kept a few minutes, since the chat and the board ask about the same link at the same moment.
 */
const described = new Map(); // page -> { at, promise }
function pageVideos(link, { describe = false } = {}) {
  const page = String(link).replace(/#.*$/, "");
  if (!describe) return videosOnPage(page);
  const now = Date.now();
  for (const [k, v] of described) if (now - v.at > 5 * 60 * 1000) described.delete(k);
  if (described.has(page)) return described.get(page).promise;
  const promise = (async () => {
    const found = await videosOnPage(page);
    const videos = await Promise.all(
      found.videos.map(async (v, i) => {
        if (i >= 8) return v;
        try {
          if (v.kind === "embed") {
            const j = JSON.parse((await ytdlp(["-J", "--no-playlist", "--socket-timeout", "15", "--referer", found.url, v.url], { timeout: 25000 })).stdout);
            return { ...v, title: j.title || v.title, seconds: Number(j.duration) || v.seconds || null, w: j.width ?? null, h: j.height ?? null };
          }
          const seconds = Number((await run("ffprobe", ["-v", "error", "-protocol_whitelist", "http,https,tcp,tls,crypto", "-rw_timeout", "15000000", "-show_entries", "format=duration", "-of", "csv=p=0", v.url], {}, { timeout: 20000 })).stdout.trim());
          return { ...v, seconds: seconds || v.seconds || null };
        } catch {
          return v;
        }
      }),
    );
    return { ...found, videos };
  })();
  described.set(page, { at: now, promise });
  promise.catch(() => described.delete(page));
  return promise;
}

/** How a found video is shown to the user and to Claude, with the link that brings exactly that one. */
const videoRow = (page, v) => ({ n: v.n, name: nameOf(v), host: v.host, kind: v.kind, url: v.url, title: v.title ?? null, seconds: v.seconds ?? null, loop: !!v.loop, link: `${page}#video=${v.n}` });
const clockOf = (s) => (s ? ` ${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "");

/**
 * Pick the video a link means from the videos on its page: `#video=<n>` picks one (page order), no pick takes the
 * only one (background loops left out when there is anything else). Several and no pick is a question, not a
 * guess: the error lists them (status 409, `videos`), so the board or Claude can ask for one or bring each.
 */
async function filmFromPage(link, pick) {
  const page = String(link).replace(/#.*$/, "");
  const found = await pageVideos(page);
  const all = found.videos.filter((v) => publicHttp(v.url));
  if (!all.length) throw Object.assign(new Error("Could not find a video on this page."), { status: 404 });
  const ask = (why) => Object.assign(new Error(`${why} ${listing(all)}. Ask for one ("the first video") or for all of them.`), { status: 409, videos: all.map((v) => videoRow(page, v)), title: found.title });
  if (typeof pick === "number") {
    const v = all.find((x) => x.n === pick);
    if (!v) throw ask(`This page has ${all.length === 1 ? "one video" : `${all.length} videos`}, not ${pick}:`);
    return { page: found.url, title: found.title, video: v, count: all.length };
  }
  const real = candidates(all);
  if (pick === "all" || real.length > 1) throw ask(`This page has ${all.length} videos:`);
  return { page: found.url, title: found.title, video: real[0], count: all.length };
}

/**
 * A Cosmos post (cosmos.so/e/<id>): its page loads the video with JavaScript, so ask Cosmos for the file itself,
 * through the same public address its website uses. Videos come as a stream (yt-dlp), moving images as an mp4.
 */
async function cosmosFilm(link) {
  const id = link.match(/cosmos\.so\/e\/(\d+)/)?.[1];
  if (!id) return null;
  const query = "query ShuttaFilm($elementId: ElementId!) { elementView(elementId: $elementId) { element { ... on MediaElementTile { media { __typename url ... on AnimatedImage { video { url } } ... on Video { mux { playbackUrl } } } } } } }";
  const res = await fetch("https://api.cosmos.so/graphql?q=ShuttaFilm", {
    method: "POST",
    headers: { "content-type": "application/json", "x-client-name": "cosmos-web", origin: "https://www.cosmos.so", referer: "https://www.cosmos.so/", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36" },
    body: JSON.stringify({ operationName: "ShuttaFilm", query, variables: { elementId: Number(id) } }),
  });
  const media = (await res.json().catch(() => null))?.data?.elementView?.element?.media;
  const url = media?.mux?.playbackUrl ?? media?.video?.url ?? (media?.__typename === "Video" ? media.url : null);
  if (!url) throw new Error("This Cosmos post is a still image, not a film.");
  return { title: `Cosmos ${id}`, url, id };
}

/**
 * Cosmos shots onto the board: each element (by id) is saved in <data>/media/<board>/cosmos/ as it is on Cosmos
 * (still images as they are, moving ones as mp4), with who saved it and where it came from.
 */
/** Seconds of a long Cosmos film that come onto the board. */
const COSMOS_KEEP = 30;
async function cosmosBring(data, board, ids) {
  const query = "query ShuttaShot($elementId: ElementId!) { elementView(elementId: $elementId) { element { owner { username } source { url } generatedCaption { text } ... on MediaElementTile { media { __typename url width height ... on Video { duration } ... on AnimatedImage { video { url } } } } } } }";
  const dir = path.join(data, "media", board.replace(/[^\w-]+/g, ""), "cosmos");
  await mkdir(dir, { recursive: true });
  const out = [];
  for (const raw of ids.slice(0, 24)) {
    const id = String(raw).replace(/\D+/g, "");
    if (!id) continue;
    try {
      const res = await fetch("https://api.cosmos.so/graphql?q=ShuttaShot", {
        method: "POST",
        headers: { "content-type": "application/json", "x-client-name": "cosmos-web", origin: "https://www.cosmos.so", referer: "https://www.cosmos.so/", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36" },
        body: JSON.stringify({ operationName: "ShuttaShot", query, variables: { elementId: Number(id) } }),
      });
      const el = (await res.json())?.data?.elementView?.element;
      const m = el?.media;
      if (!m?.url) throw new Error("not a picture");
      const moving = m.__typename !== "StaticImage";
      const from = m.video?.url ?? m.url;
      let ext;
      // a long film comes as its first part (a reference, not the whole film): ffmpeg reads only that much of it
      const long = m.__typename === "Video" && Number(m.duration) > COSMOS_KEEP + 5;
      if (long) {
        ext = ".mp4";
        await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-t", String(COSMOS_KEEP), "-i", from, "-c", "copy", "-movflags", "+faststart", "-y", path.join(dir, `${id}${ext}`)]);
      } else {
        const file = await fetch(from);
        if (!file.ok) throw new Error(`download ${file.status}`);
        const type = file.headers.get("content-type") ?? "";
        ext = moving && /mp4|video/.test(type + from) ? ".mp4" : /png/.test(type) ? ".png" : /webp/.test(type) ? ".webp" : /gif/.test(type) ? ".gif" : ".jpg";
        await writeFile(path.join(dir, `${id}${ext}`), Buffer.from(await file.arrayBuffer()));
      }
      out.push({ id, src: `media/${board}/cosmos/${id}${ext}`, kind: ext === ".mp4" ? "video" : "image", w: m.width ?? 1, h: m.height ?? 1, url: `https://www.cosmos.so/e/${id}`, caption: [long ? `The first ${COSMOS_KEEP} s of ${Math.round(m.duration)} s` : "", el.generatedCaption?.text?.replace(/<\/?n>/g, "") ?? ""].filter(Boolean).join(". ") || null, owner: el.owner?.username ?? null, source: el.source?.url ?? null });
    } catch (err) {
      out.push({ id, error: String(err.message ?? err) });
    }
  }
  return out;
}

/**
 * Browse Cosmos from Shutta: shots like one shot (its element id), or found by words. Public, no sign-in needed.
 * Returns small tiles: { id, kind: image|video, thumb, video?, w, h, dur?, owner, url }, and a cursor for more.
 */
/**
 * The user's own Cosmos sign-in, when they made one for the Cosmos connector (`npx cosmos-mcp login`, kept in
 * ~/.config/cosmos-mcp/config.json): with it, More like this searches as them, so results follow their own taste the
 * way cosmos.so does, instead of the signed-out (popular) ranking. Read when the file changes.
 */
let cosmosAuth = { at: 0, value: null };
/** Pictures already sent to Cosmos for a search by picture: file, date and frame -> its Cosmos link. */
const cosmosPictures = new Map();
async function cosmosSignIn() {
  const file = path.join(os.homedir(), ".config", "cosmos-mcp", "config.json");
  const s = await stat(file).catch(() => null);
  if (!s) return null;
  if (s.mtimeMs !== cosmosAuth.at) {
    const d = JSON.parse(await readFile(file, "utf8").catch(() => "{}"));
    cosmosAuth = { at: s.mtimeMs, value: typeof d.authorization === "string" && d.authorization ? d.authorization : null };
  }
  return cosmosAuth.value;
}

async function cosmosFind({ id, q, kind, cursor }) {
  const TILE = "fragment T on ElementTile { id owner { username } ... on MediaElementTile { media { __typename url width height ... on Video { duration thumbnail { url } } ... on AnimatedImage { video { url } } } } }";
  const like = !!id;
  const query = like
    ? `query ShuttaLike($elementIds: [ElementId!]!, $pageSize: Int, $pageCursor: String) { similarElementsV2(elementIds: $elementIds, meta: { pageSize: $pageSize, pageCursor: $pageCursor }) { items { ...T } meta { nextPageCursor } } } ${TILE}`
    : `query ShuttaFind($searchTerm: String!, $pageSize: Int, $pageCursor: String, $contentType: ElementContentTypeFilter) { searchElements(searchTerm: $searchTerm, filters: { contentType: $contentType }, meta: { pageSize: $pageSize, pageCursor: $pageCursor }) { items { ...T } meta { nextPageCursor } } } ${TILE}`;
  const variables = like
    ? { elementIds: [Number(String(id).replace(/\D+/g, ""))], pageSize: 40, pageCursor: cursor || null }
    : { searchTerm: String(q ?? "").slice(0, 200), pageSize: 40, pageCursor: cursor || null, ...(kind === "video" ? { contentType: "VIDEO" } : kind === "image" ? { contentType: "IMAGE" } : {}) };
  const ask = (auth) =>
    fetch(`https://api.cosmos.so/graphql?q=${like ? "ShuttaLike" : "ShuttaFind"}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-client-name": "cosmos-web", origin: "https://www.cosmos.so", referer: "https://www.cosmos.so/", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36", ...(auth ? { authorization: auth } : {}) },
      body: JSON.stringify({ operationName: like ? "ShuttaLike" : "ShuttaFind", query, variables }),
      signal: AbortSignal.timeout(20000),
    });
  const auth = await cosmosSignIn();
  let res = await ask(auth);
  let d = await res.json().catch(() => null);
  // a sign-in that ran out: the signed-out search, as before
  if (auth && (res.status === 401 || res.status === 403 || d?.errors?.some((e) => /auth|login|unauthor/i.test(e?.message ?? "")))) {
    res = await ask(null);
    d = await res.json().catch(() => null);
  }
  const page = like ? d?.data?.similarElementsV2 : d?.data?.searchElements;
  if (!page) throw new Error(d?.errors?.[0]?.message ? `Cosmos: ${d.errors[0].message}` : "Cosmos did not answer");
  const small = (u, w = 480) => {
    try {
      const x = new URL(u);
      if (x.hostname === "cdn.cosmos.so") (x.searchParams.set("format", "webp"), x.searchParams.set("w", String(w)));
      return x.toString();
    } catch {
      return u;
    }
  };
  const items = [];
  for (const e of page.items ?? []) {
    const m = e?.media;
    if (!m?.url) continue;
    const video = m.__typename === "Video" ? m.url : m.__typename === "AnimatedImage" ? m.video?.url : null;
    const k = video ? "video" : "image";
    if (like && kind && kind !== "all" && kind !== k) continue;
    items.push({ id: String(e.id), kind: k, thumb: small(m.__typename === "Video" ? (m.thumbnail?.url ?? m.url) : m.url), video, w: m.width ?? 1, h: m.height ?? 1, dur: m.duration ?? null, owner: e.owner?.username ?? null, url: `https://www.cosmos.so/e/${e.id}` });
  }
  return { items, next: page.meta?.nextPageCursor ?? null };
}

/**
 * Pictures and clips from the web onto the board: a Cosmos shot (by its cosmos.so/e/<id> link, as cosmosBring keeps it)
 * or any picture or clip link, saved in <data>/media/<board>/web/. Anything that is not a picture or a clip is refused.
 */
async function bringMedia(data, board, items) {
  const safe = board.replace(/[^\w-]+/g, "");
  const dir = path.join(data, "media", safe, "web");
  const out = [];
  for (const it of items.slice(0, 24)) {
    const link = String(it?.link ?? "");
    const cosmosId = String(it?.cosmos ?? "").replace(/\D+/g, "") || `${link} ${it?.url ?? ""}`.match(/cosmos\.so\/e\/(\d+)/)?.[1];
    try {
      if (cosmosId) {
        const [got] = await cosmosBring(data, board, [cosmosId]);
        if (got?.src) {
          out.push(got);
          continue;
        }
      }
      if (!/^https?:\/\//.test(link)) throw new Error("not a link");
      const res = await fetch(link, { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36", accept: "image/avif,image/webp,image/png,image/jpeg,video/mp4,*/*" } });
      if (!res.ok) throw new Error(`download ${res.status}`);
      const type = res.headers.get("content-type") ?? "";
      if (!/^(image|video)\//.test(type)) throw new Error("not a picture or a clip");
      const ext = /mp4/.test(type) ? ".mp4" : /quicktime/.test(type) ? ".mov" : /webm/.test(type) ? ".webm" : /png/.test(type) ? ".png" : /webp/.test(type) ? ".webp" : /gif/.test(type) ? ".gif" : /avif/.test(type) ? ".avif" : ".jpg";
      const name = createHash("sha1").update(link).digest("hex").slice(0, 12) + ext;
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, name);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      const video = type.startsWith("video/");
      let w = 0;
      let h = 0;
      try {
        const probe = JSON.parse((await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file])).stdout);
        w = probe.streams?.[0]?.width ?? 0;
        h = probe.streams?.[0]?.height ?? 0;
      } catch {
        /* size unknown: the board keeps the size it was given */
      }
      out.push({ src: `media/${safe}/web/${name}`, kind: video ? "video" : "image", w, h, url: it?.url ?? null });
    } catch (err) {
      out.push({ error: String(err.message ?? err) });
    }
  }
  return out;
}

/**
 * For the board's Claude: what is on the pages the user's message links to, when a page holds more than one video (the
 * board does not bring those in on its own; Claude picks with `<page>#video=<n>`). At most 3 links, at most ~25 s.
 * Links yt-dlp takes as one video (YouTube, Vimeo, Instagram, Cosmos, a file) are left alone.
 */
async function videosForChat(text) {
  const links = [...new Set(String(text ?? "").match(/https?:\/\/[^\s<>"'`)\]]+/g) ?? [])].map((l) => l.replace(/[.,;:!?]+$/, ""));
  const pages = links
    .filter((l) => !/#(?:.*&)?video=/i.test(l) && publicHttp(l))
    .filter((l) => !/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|instagram\.com|tiktok\.com|cosmos\.so|x\.com|twitter\.com|facebook\.com)$/i.test(new URL(l).hostname))
    .filter((l) => !/\.(mp4|m4v|mov|webm|m3u8)$/i.test(new URL(l).pathname))
    .slice(0, 3);
  if (!pages.length) return "";
  const notes = await Promise.all(
    pages.map(async (l) => {
      const found = await Promise.race([pageVideos(l, { describe: true }), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 25000))]).catch(() => null);
      const all = found?.videos.filter((v) => publicHttp(v.url)) ?? [];
      if (candidates(all).length < 2) return "";
      const page = l.replace(/#.*$/, "");
      const rows = all.map((v) => `${v.n}) ${nameOf(v)}${clockOf(v.seconds)}${v.loop ? " (a background loop)" : ""}: ${page}#video=${v.n}`).join("; ");
      return `\n\nThe page ${page} ("${found.title}") holds ${all.length} videos, in the order they appear on the page: ${rows}. Because it holds more than one, the board did NOT bring this link in on its own, whatever the note above says. To bring one, put its link with #video=<n> in \`breakdown\` (one entry per video, so all of them is one entry each). Count "the first", "the second" in page order, not by the titles. If the user did not say which, ask in one sentence and list them as above.`;
    }),
  );
  return notes.join("");
}

export async function capture(data, board, link, { guest = false } = {}) {
  // `<page>#video=2` (or `#video=all`) says which video of a page with several is meant; the fragment stays here.
  const { page: plain, pick } = splitPick(link);
  const item = /^\d+$/.test(new URL(plain).searchParams.get("img_index") ?? "") ? new URL(plain).searchParams.get("img_index") : "1";
  let info = null;
  let source = plain;
  let direct = false;
  let referer = null;
  let nth = "";
  let playItem = item;
  const cosmos = await cosmosFilm(plain);
  if (cosmos) {
    source = cosmos.url;
    direct = true;
    info = { title: cosmos.title, extractor_key: "cosmos", id: cosmos.id };
  } else {
    // yt-dlp first: it knows most video sites. An Instagram carousel is a playlist of slides, most of them pictures
    // that yt-dlp fails on: take the one the link points at (img_index, counted from 1), the first one otherwise.
    // A web page it reads with its generic reader comes back as a playlist of what it saw there: that is a page, and
    // the page is read below instead, where every video on it is found and named.
    let got = null;
    if (!pick) {
      try {
        got = JSON.parse((await ytdlp(["-J", "--no-playlist", "--socket-timeout", "30", "-I", item, plain], { timeout: 90000 })).stdout);
        if (got?._type === "playlist" && /generic/i.test(String(got.extractor_key ?? got.extractor ?? ""))) got = null;
      } catch {
        got = null;
      }
    }
    if (got) info = got;
    else {
      // A page with the film on it (a case study, a studio's project page): read the page and take the video it holds,
      // or the one the link names. Only for this Mac's own board, not for guests: it reads any page on the web.
      if (guest) throw Object.assign(new Error("Only the board's owner can bring a video from a page."), { status: 403 });
      let fromPage;
      try {
        fromPage = await filmFromPage(plain, pick);
      } catch (err) {
        // Nothing on the page, but a link that names a video: maybe it is one of a playlist yt-dlp knows.
        if (err.status !== 404 || typeof pick !== "number") throw err;
        playItem = String(pick);
        info = JSON.parse((await ytdlp(["-J", "--no-playlist", "--socket-timeout", "30", "-I", playItem, plain], { timeout: 90000 })).stdout);
      }
      if (fromPage) {
        const v = fromPage.video;
        referer = fromPage.page;
        source = v.url;
        nth = fromPage.count > 1 ? `-v${v.n}` : "";
        // A section title, not a paragraph: the page's title cut at a word near 60 characters.
        const short = fromPage.title.length > 64 ? `${fromPage.title.slice(0, 60).replace(/\s+\S*$/, "")}…` : fromPage.title;
        const named = (t) => (fromPage.count > 1 ? `${short}, video ${v.n}${t && !/^(vimeo|youtube) (embed|player)$/i.test(t) ? ` (${t})` : ""}` : short);
        if (v.kind === "embed") {
          // yt-dlp takes the player, told which page it sits on (Vimeo only plays some embeds on their own site).
          const j = JSON.parse((await ytdlp(["-J", "--no-playlist", "--socket-timeout", "30", "--referer", referer, source], { timeout: 90000 })).stdout);
          info = { ...j, title: named(j.title) };
          nth = "";
        } else {
          direct = true;
          const u = new URL(plain);
          info = { title: named(v.title), extractor_key: u.hostname.replace(/^www\./, "").split(".")[0], id: u.pathname.split("/").filter(Boolean).pop() ?? createHash("sha1").update(plain).digest("hex").slice(0, 10) };
        }
      }
    }
    if (info && !info.id) {
      const u = new URL(plain);
      info.extractor_key = u.hostname.replace(/^www\./, "").split(".")[0];
      info.id = u.pathname.split("/").filter(Boolean).pop() ?? Date.now();
    }
  }
  const slug = `${String(info.extractor_key ?? "film").toLowerCase()}-${String(info.id ?? Date.now()).replace(/[^\w-]+/g, "")}${playItem === "1" ? "" : `-${playItem}`}${nth}`;
  const rel = `media/${board.replace(/[^\w-]+/g, "")}/films/${slug}`;
  const base = path.join(data, rel);
  await mkdir(base, { recursive: true });
  const film = `${base}.mp4`;
  if (!(await exists(film))) {
    // At most half an hour of film, 2 GB, and half an hour of work; network reads only over http(s).
    if (direct) {
      const part = `${base}.part.mp4`;
      const from = /^https?:/.test(source) ? ["-protocol_whitelist", "http,https,tcp,tls,crypto", "-rw_timeout", "30000000", "-user_agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36", ...(referer ? ["-headers", `Referer: ${referer}\r\n`] : [])] : [];
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", ...from, "-i", source, "-t", "1800", "-fs", "2000000000", "-vf", "scale=-2:'min(720,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-c:a", "aac", "-movflags", "+faststart", "-y", part], {}, { timeout: 30 * 60 * 1000 });
      await rename(part, film);
    } else await ytdlp(["--no-playlist", "-I", source === plain ? playItem : "1", "--socket-timeout", "30", "--max-filesize", "2G", ...(referer ? ["--referer", referer] : []), "-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/bv*[height<=720]+ba/b", "--merge-output-format", "mp4", "-o", film, source], { timeout: 30 * 60 * 1000 });
  }
  const probe = JSON.parse((await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", film])).stdout);
  const duration = Number(probe.format?.duration ?? 0);
  const w = Number(probe.streams?.[0]?.width ?? 16);
  const h = Number(probe.streams?.[0]?.height ?? 9);
  const starts = await cutsOf(film, duration);
  const shots = starts.map((start, i, all) => ({ start: +start.toFixed(2), seconds: +((all[i + 1] ?? duration) - start).toFixed(2) }));
  const frames = [];
  for (const [i, s] of shots.entries()) {
    // Always written fresh: a film broken down again may cut differently.
    const out = path.join(base, `${i + 1}.jpg`);
    {
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", String(s.start + s.seconds / 2), "-i", film, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", "-y", out]);
    }
    frames.push({ src: `${rel}/${i + 1}.jpg`, ...s });
  }
  const sound = await soundAndStudy(film, shots, duration, data).catch(() => null);
  return { sound, title: String(info.title ?? slug), url: link, slug, film: `${rel}.mp4`, frames, w, h, duration };
}

export async function startServer({ data, port, makeUi, reveal, openFile, agent, copy, share, join, cosmos, openUrl, trashItem, clearWeb, mark = () => {} }) {
  // ~/Documents syncs with iCloud, and a folder there can hang while iCloud is busy: never let that block the start.
  const soon = (work, ms) => Promise.race([work, new Promise((r) => setTimeout(r, ms))]);
  mark("server: folders");
  await soon(Promise.all([mkdir(path.join(data, "boards"), { recursive: true }), mkdir(path.join(data, "media"), { recursive: true })]).catch((e) => mark(`server: folders failed: ${e.message}`)), 5000);
  setIdsHome(data);
  startLicense();
  startUpdates();

  // Live changes: one watcher on the whole data folder, fanned out to every open window. Windows on this Mac get
  // them as a stream; guests (through the tunnel, which holds streams back) ask for them: /api/poll waits until
  // something new happens and then answers at once.
  const clients = new Set();
  const recent = []; // { seq, type, data, board }
  let seq = 0;
  const waiters = new Set(); // { guest, after, done }
  const emit = (type, data, board) => {
    const e = { seq: ++seq, type, data, board };
    recent.push(e);
    if (recent.length > 400) recent.shift();
    const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) if (!res.guest || !board || res.guest.board === board) res.write(msg);
    for (const w of [...waiters]) w.check();
  };
  const timers = new Map();
  mark("server: watching the data folder");
  const watcher = watch(data, { recursive: true }, (_event, file) => {
    if (!file || !file.endsWith(".json")) return;
    const rel = file.split(path.sep).join("/");
    // Editors and our own temp-file rename fire several events per save; send one.
    clearTimeout(timers.get(rel));
    timers.set(rel, setTimeout(() => {
      timers.delete(rel);
      const board = rel.match(/^(?:boards|chat)\/([\w-]+)\.json$/)?.[1];
      emit("changed", { path: rel }, board ?? "(none)");
      // new cards on a board get their blurred previews (electron/previews.mjs)
      if (board && rel.startsWith("boards/")) previewBoard(data, board);
    }, 60));
  });

  // Who is here: everyone with the board open (this Mac and guests), their cursor, page and selection. In memory.
  const presence = new Map();
  let localMe = null; // who uses this Mac's own window: another page on this Mac (Claude's browser pane) is the same person
  const sendPresence = (p) => emit("presence", p, p.board);

  const api = async (req, res, url) => {
    const reply = (status, value) => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(value === undefined ? "" : JSON.stringify(value));
    };
    // A guest (someone with an invite link, from outside this Mac) only reaches the one project they were invited
    // to, and nothing that touches this Mac itself (its key, Finder, clipboard, other projects, sharing).
    const guest = req.guest;
    if (guest) {
      const p = url.pathname;
      const board = url.searchParams.get("board");
      const file = url.searchParams.get("path") ?? "";
      const ok =
        ["/api/events", "/api/poll", "/api/presence", "/api/whoami", "/api/credits", "/api/transcribe", "/api/setup"].includes(p) ||
        (p === "/api/boards" && req.method === "GET") ||
        (p === "/api/file" && file === `boards/${guest.board}.json`) ||
        (p === "/api/upload" && file.startsWith(`media/${guest.board}/`)) ||
        (["/api/generate"].includes(p) && req.method === "POST") ||
        (["/api/jobs", "/api/agent", "/api/make-sound", "/api/capture"].includes(p) && board === guest.board) ||
        p === "/api/sound" ||
        p === "/api/sound-study" ||
        p === "/api/breakdown" ||
        (["/api/frame", "/api/still", "/api/studio-export"].includes(p) && req.method === "POST") ||
        (p.startsWith("/api/studio-render/") && req.method === "POST");
      if (!ok) return reply(403, { error: "Not part of this invite" });
    }
    // Only the board's own window may change things or spend credits: a web page in a browser cannot send this
    // header to another origin without permission, and it never gets that permission.
    if (req.method !== "GET" && req.method !== "HEAD" && req.headers["x-film-board"] !== "1") return reply(403, { error: "Not from the board" });
    if (url.pathname === "/api/events") {
      // no-transform and a padded first chunk: proxies (the sharing tunnel) pass the stream on at once instead of
      // compressing and holding it back.
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no", "Content-Encoding": "identity" });
      res.write(`: connected ${" ".repeat(2048)}\n\n`);
      res.guest = guest;
      clients.add(res);
      // Who is already here.
      for (const p of presence.values()) if (!guest || p.board === guest.board) res.write(`event: presence\ndata: ${JSON.stringify(p)}\n\n`);
      const ping = setInterval(() => res.write(": ping\n\n"), 25000);
      req.on("close", () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }
    if (url.pathname === "/api/poll") {
      // What happened after `after` (for this guest's board), waiting up to 20 s for something to happen.
      const after = Number(url.searchParams.get("after") ?? 0);
      const mine = (e) => e.seq > after && (!guest || e.board === guest.board || (e.board === "(none)" && false));
      const pick = () => recent.filter(mine).map(({ seq, type, data }) => ({ seq, type, data }));
      if (after === 0) {
        // First call: where the stream is now, and who is here.
        return reply(200, { seq, events: [...presence.values()].filter((p) => !guest || p.board === guest.board).map((p) => ({ seq, type: "presence", data: p })) });
      }
      const now = pick();
      if (now.length) return reply(200, { seq, events: now });
      await new Promise((resolve) => {
        const w = {
          check: () => {
            if (recent.some(mine)) finish();
          },
        };
        const timer = setTimeout(() => finish(), 20000);
        const finish = () => {
          clearTimeout(timer);
          waiters.delete(w);
          resolve();
        };
        waiters.add(w);
        req.on("close", finish);
      });
      return reply(200, { seq, events: pick() });
    }
    if (url.pathname === "/api/focus" && req.method === "POST" && !guest) {
      // Follow Claude: Claude (or a script) says what it is working on, and every window on this Mac that follows
      // goes there: the project, the page, the nodes framed, the Studio cut open. { board, page?, nodes?, studio?, label? }
      const f = JSON.parse((await body(req)).toString("utf8") || "{}");
      if (!/^[\w-]+$/.test(String(f.board ?? ""))) return reply(400, { error: "Which board?" });
      const out = { board: f.board, at: Date.now() };
      if (typeof f.page === "string") out.page = f.page;
      if (Array.isArray(f.nodes)) out.nodes = f.nodes.map(String).slice(0, 200);
      if (typeof f.studio === "string") out.studio = f.studio;
      if (typeof f.label === "string") out.label = f.label.slice(0, 140);
      emit("focus", out, f.board);
      return reply(200, { ok: true });
    }
    if (url.pathname === "/api/feedback" && req.method === "GET" && !guest) return reply(200, await listFeedback());
    if (url.pathname === "/api/feedback" && req.method === "POST" && !guest) {
      // The plan, when the app has a /api/plan (ignored when it does not). Never board content.
      const port = req.socket.localPort;
      const plan = await fetch(`http://127.0.0.1:${port}/api/plan`, { signal: AbortSignal.timeout(1500) })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => (typeof j?.plan === "string" ? j.plan : typeof j?.plan?.name === "string" ? j.plan.name : typeof j?.name === "string" ? j.name : null))
        .catch(() => null);
      try {
        return reply(200, await addFeedback(JSON.parse((await body(req)).toString("utf8") || "{}"), { plan }));
      } catch (err) {
        return reply(err.status ?? 500, { error: err.message });
      }
    }
    if (url.pathname === "/api/whoami") {
      return reply(200, guest ? { guest: true, board: guest.board } : { guest: false, me: localMe });
    }
    if (url.pathname === "/api/presence" && req.method === "POST") {
      const p = JSON.parse((await body(req)).toString("utf8"));
      if (!p || typeof p.id !== "string") return reply(400, { error: "Who?" });
      const entry = { id: p.id.slice(0, 40), name: String(p.name ?? "").slice(0, 40), color: String(p.color ?? "#0a84ff").slice(0, 20), board: guest ? guest.board : String(p.board ?? ""), page: String(p.page ?? ""), x: Number(p.x) || 0, y: Number(p.y) || 0, cursor: !!p.cursor, selected: Array.isArray(p.selected) ? p.selected.slice(0, 50).map(String) : [], view: p.view ?? null, gone: !!p.gone, guest: !!guest, at: Date.now() };
      if (!guest && entry.name) localMe = { id: entry.id, name: entry.name, color: entry.color };
      if (entry.gone) presence.delete(entry.id);
      else presence.set(entry.id, entry);
      sendPresence(entry);
      return reply(200, { ok: true });
    }
    // Cosmos sign-in (this Mac only): GET where it stands, POST opens Cosmos's sign-in window, DELETE disconnects.
    if (url.pathname === "/api/cosmos" && !guest) {
      const c = cosmos?.();
      if (!c) return reply(503, { error: "Not ready" });
      if (req.method === "POST") return reply(200, await c.connect());
      if (req.method === "DELETE") return reply(200, await c.disconnect());
      return reply(200, c.status());
    }
    if (url.pathname === "/api/cosmos-find" && !guest) {
      const sp = url.searchParams;
      // by a picture on the board (round 8, G2): signed in to Cosmos only; the picture goes to Cosmos once (kept by
      // file, date and frame), then its Cosmos link is the search. The answer's `term` is that link, for more pages.
      if (sp.get("pic")) {
        const c = cosmos?.();
        if (!c?.status().connected) return reply(412, { error: "Connect Cosmos to search by picture." });
        const src = String(sp.get("pic"));
        const full = src.startsWith("/") ? inside(path.join(data, "public"), src.slice(1)) : inside(data, src);
        if (!full) return reply(400, { error: "pic" });
        const t = sp.has("t") ? Number(sp.get("t")) : NaN;
        try {
          const st = await stat(full);
          const keyOf = `${full}|${st.mtimeMs}|${Number.isFinite(t) ? t : ""}`;
          let term = cosmosPictures.get(keyOf);
          if (!term) {
            const small = (await thumb(full, 960, Number.isFinite(t) ? t : undefined)) ?? full;
            if (!/\.(jpe?g|png)$/i.test(small)) return reply(415, { error: "Not a picture Cosmos can read" });
            term = await c.sendPicture(await readFile(small), /\.png$/i.test(small) ? "image/png" : "image/jpeg");
            cosmosPictures.set(keyOf, term);
          }
          return reply(200, { ...(await cosmosFind({ q: term, kind: sp.get("kind"), cursor: sp.get("cursor") })), term });
        } catch (err) {
          return reply(err.status ?? 502, { error: String(err.message ?? err) });
        }
      }
      if (!sp.get("id") && !sp.get("q")) return reply(400, { error: "id or q" });
      return reply(200, await cosmosFind({ id: sp.get("id"), q: sp.get("q"), kind: sp.get("kind"), cursor: sp.get("cursor") }));
    }
    // How alike candidate thumbnails look to a picture (electron/likeness.mjs, Apple Vision feature prints on this Mac):
    // "More like this" puts word-found results in order by look. POST { src, t?, urls } -> { d: [{ url, d }] }.
    if (url.pathname === "/api/likeness" && req.method === "POST" && !guest) {
      const { src, t, urls } = JSON.parse((await body(req)).toString("utf8") || "{}");
      const s = String(src ?? "");
      const full = s.startsWith("/") ? inside(path.join(data, "public"), s.slice(1)) : inside(data, s);
      if (!full || !Array.isArray(urls)) return reply(400, { error: "src" });
      try {
        const { likeness } = await import("./likeness.mjs");
        return reply(200, { d: await likeness(full, Number.isFinite(Number(t)) && t != null ? Number(t) : undefined, urls) });
      } catch (err) {
        return reply(200, { d: [], error: String(err.message ?? err) });
      }
    }
    // What a picture or a film's frame shows, in a few words (electron/look.mjs, Apple Vision on this Mac): the words
    // "More like this" searches Cosmos with when a shot has none of its own.
    if (url.pathname === "/api/look" && !guest) {
      const src = String(url.searchParams.get("src") ?? "");
      const full = src.startsWith("/") ? inside(path.join(data, "public"), src.slice(1)) : inside(data, src);
      if (!full) return reply(400, { error: "src" });
      const t = Number(url.searchParams.get("t"));
      try {
        return reply(200, { words: await lookAt(full, Number.isFinite(t) && url.searchParams.has("t") ? t : undefined) });
      } catch (err) {
        return reply(200, { words: [], error: String(err.message ?? err) });
      }
    }
    // A clip's frame rate and whether it has any sound (electron/probe.mjs, round 6): the board's frame slider steps
    // one real frame, and a clip with no sound shows no Sound tab.
    if (url.pathname === "/api/probe") {
      const src = String(url.searchParams.get("src") ?? "");
      const full = src.startsWith("/") ? inside(path.join(data, "public"), src.slice(1)) : inside(data, src);
      if (!full) return reply(400, { error: "src" });
      try {
        const { probeMedia } = await import("./probe.mjs");
        return reply(200, await probeMedia(full, toolEnv()));
      } catch (err) {
        return reply(200, { fps: 0, duration: 0, audio: true, silent: false, error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/cosmos-bring" && req.method === "POST" && !guest) {
      const { ids } = JSON.parse((await body(req)).toString("utf8"));
      const b = url.searchParams.get("board") ?? "drops";
      const list = Array.isArray(ids) ? ids : [];
      // Pinterest pins ("pin:<id>", electron/connectors.mjs) come the bring-media way; the rest are Cosmos shots
      const pins = list.filter((x) => String(x).startsWith("pin:"));
      return reply(200, [...(await cosmosBring(data, b, list.filter((x) => !pins.includes(x)))), ...(pins.length ? await bringPins(pins, (items) => bringMedia(data, b, items)) : [])]);
    }
    if (url.pathname.startsWith("/api/connectors") && !guest) return connectorsApi(req, res, url, { reply, body, port });
    // Settings > Storage and add-ons (electron/storage.mjs): what lives in Shutta and how much room it takes.
    if (url.pathname === "/api/storage" && req.method === "GET" && !guest) {
      return reply(200, await storageState(data));
    }
    // the keys on their own: quick, so Connectors shows at once while the rest is measured
    if (url.pathname === "/api/storage/keys" && req.method === "GET" && !guest) {
      const [eleven, iso] = await Promise.all([getKey().then((k) => !!k).catch(() => false), isolateStatus().catch(() => null)]);
      return reply(200, { elevenlabs: eleven, huggingface: !!iso?.token });
    }
    if (url.pathname.startsWith("/api/storage/") && req.method === "POST" && !guest) {
      const kind = url.pathname.slice("/api/storage/".length);
      try {
        const { id } = JSON.parse((await body(req)).toString("utf8") || "{}");
        if (!trashItem && kind === "trash") return reply(400, { error: "The Trash is not reachable from here." });
        return reply(200, await storageAct(kind, id, { trash: (p) => trashItem(p), clearWeb: async () => clearWeb?.(), reveal: (p) => reveal?.(p) }));
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/skills" && req.method === "GET" && !guest) return reply(200, await listSkills(data));
    if (url.pathname === "/api/skills/new" && req.method === "POST" && !guest) {
      const made = await newSkill(data);
      openFile?.(made.full);
      return reply(200, { id: made.id, path: made.path });
    }
    if (url.pathname === "/api/link-title" && !guest) {
      // a pasted or dropped link's own name (og:title, else <title>), for its card
      const link = String(url.searchParams.get("url") ?? "");
      if (!/^https?:\/\//.test(link)) return reply(400, { error: "not a link" });
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 6000);
        const res = await fetch(link, { signal: ctl.signal, headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36", accept: "text/html,*/*" } });
        clearTimeout(timer);
        const html = /html/.test(res.headers.get("content-type") ?? "") ? (await res.text()).slice(0, 400000) : "";
        const raw = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1] ?? html.match(/<title[^>]*>([^<]+)/i)?.[1] ?? "";
        const title = raw
          .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, "-")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 160);
        return reply(200, { title });
      } catch {
        return reply(200, { title: "" });
      }
    }
    if (url.pathname === "/api/bring-media" && req.method === "POST" && !guest) {
      const { items } = JSON.parse((await body(req)).toString("utf8"));
      return reply(200, await bringMedia(data, url.searchParams.get("board") ?? "drops", Array.isArray(items) ? items : []));
    }
    if (url.pathname.startsWith("/api/footage") && !guest) {
      // raw clips onto a page for review: light copies made one at a time in the background (electron/footage.mjs)
      const board = String(url.searchParams.get("board") ?? "");
      try {
        if (url.pathname === "/api/footage" && req.method === "GET") return reply(200, footageStatus(board));
        if (url.pathname === "/api/footage" && req.method === "POST") return reply(200, await addFootage(data, board, JSON.parse((await body(req)).toString("utf8") || "{}")));
        if (url.pathname === "/api/footage/upload" && req.method === "POST") return reply(200, await uploadFootage(data, board, url.searchParams.get("name"), url.searchParams.get("page") ?? undefined, req));
      } catch (err) {
        return reply(400, { error: String(err.message ?? err) });
      }
    }
    // Plans (electron/license.mjs): GET where this Mac stands, POST { key } activates, DELETE takes the key off;
    // ?check=1 asks Lemon Squeezy again. /api/plan/open opens Shutta's site or Lemon Squeezy (openUrl in main.mjs).
    if (url.pathname.startsWith("/api/plan") && !guest) {
      try {
        if (url.pathname === "/api/plan/open" && req.method === "POST") {
          const u = String(JSON.parse((await body(req)).toString("utf8") || "{}").url ?? "");
          return reply(openUrl?.(u) ? 200 : 400, {});
        }
        if (req.method === "GET") return reply(200, url.searchParams.get("check") ? await validateLicense() : await plan());
        if (req.method === "POST") return reply(200, await activateLicense(JSON.parse((await body(req)).toString("utf8") || "{}").key));
        if (req.method === "DELETE") return reply(200, await deactivateLicense());
      } catch (err) {
        return reply(400, { ...(await plan()), error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/update" && !guest) return reply(200, await updateNotice());
    // The quiet "support Shutta" card (electron/support.mjs): GET the facts, POST { shown | never | event: "made" }. This Mac only.
    if (url.pathname === "/api/support" && !guest) {
      if (req.method === "GET") return reply(200, await supportState());
      if (req.method === "POST") return reply(200, await supportUpdate(JSON.parse((await body(req)).toString("utf8") || "{}")));
    }
    // Inviting people into a project is Pro.
    if (url.pathname === "/api/share" && req.method === "POST" && !guest && (await plan()).tier !== "pro") return reply(402, { need: "pro", error: "Inviting people is part of Shutta Pro." });
    if (url.pathname === "/api/share" && !guest) {
      try {
        if (req.method === "GET") return reply(200, await share.status(url.searchParams.get("board")));
        if (req.method === "POST") return reply(200, await share.invite(String(JSON.parse((await body(req)).toString("utf8")).board ?? "").replace(/[^\w-]+/g, "")));
        if (req.method === "DELETE") {
          if (url.searchParams.get("token")) await share.revoke(url.searchParams.get("token"));
          else share.stop();
          return reply(200, await share.status(url.searchParams.get("board")));
        }
      } catch (err) {
        return reply(400, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/join" && req.method === "POST" && !guest) {
      const link = String(JSON.parse((await body(req)).toString("utf8")).url ?? "").trim();
      if (!/^https:\/\/[a-z0-9.-]+\/?\?invite=[\w-]+$/.test(link)) return reply(400, { error: "That is not a Shutta invite link." });
      join?.(link);
      return reply(200, { ok: true });
    }
    if (url.pathname === "/api/boards") {
      // Each board is a project: its file name is its id, its `name` (if set) is what the switcher shows.
      const files = (await readdir(path.join(data, "boards"))).filter((f) => f.endsWith(".json") && (!guest || f === `${guest.board}.json`)).sort();
      const list = await Promise.all(
        files.map(async (f) => {
          const id = f.replace(/\.json$/, "");
          try {
            const { name } = JSON.parse(await readFile(path.join(data, "boards", f), "utf8"));
            return { id, name: typeof name === "string" && name ? name : id };
          } catch {
            return { id, name: id };
          }
        }),
      );
      return reply(200, list);
    }
    if (url.pathname === "/api/agent") {
      const board = (url.searchParams.get("board") ?? "").replace(/[^\w-]+/g, "");
      if (!board) return reply(400, { error: "Which board?" });
      if (req.method === "GET") return reply(200, { ...summary(await readChat(data, board)), status: await agentStatus() });
      if (req.method === "DELETE") {
        await clearChat(data, board);
        return reply(200, summary(await readChat(data, board)));
      }
      if (req.method === "PUT") {
        // Back to an earlier conversation; the one open now is kept with the others.
        return reply(200, await resumeChat(data, board, Number(url.searchParams.get("past"))));
      }
      if (req.method === "POST") {
        const { text, context, model, effort } = JSON.parse((await body(req)).toString("utf8"));
        // The Claude model the user picked in the chat box; only these.
        const picked = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"].includes(model) ? model : undefined;
        const level = ["low", "medium", "high", "xhigh", "max"].includes(effort) ? effort : undefined;
        res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-cache" });
        const stop = new AbortController();
        req.on("close", () => !res.writableEnded && stop.abort());
        const send = (ev) => res.write(`${JSON.stringify(ev)}\n`);
        // Links to pages with more than one video: the board does not guess which one, so Claude is told what is there.
        const onPages = guest ? "" : await videosForChat(text).catch(() => "");
        try {
          await runTurn({ data, board, text, context: `${context ?? ""}${onPages}`, ...(agent?.(board) ?? {}), ...(picked ? { model: picked } : {}), ...(level ? { effort: level } : {}), send, signal: stop.signal });
        } catch (err) {
          send({ type: "error", error: String(err.message ?? err) });
        }
        return res.end();
      }
    }
    // The picture tools' Remove background and Separate layers: Apple Vision's subject lift, on this Mac
    if (url.pathname === "/api/piece" && req.method === "POST" && !guest) {
      // Download what a card's open tab shows (round 5): its picture (a clip's still), its clip (a shot's stretch), its
      // sound, or its prompt as text, into ~/Downloads, shown in Finder. { src, as: picture|clip|sound|text, from, to, text, name }
      try {
        const q = JSON.parse((await body(req)).toString("utf8") || "{}");
        const as = String(q.as ?? "");
        const name = String(q.name || "Shutta").replace(/[^\w .-]+/g, "-").slice(0, 60).trim() || "Shutta";
        const dl = path.join(os.homedir(), "Downloads");
        await mkdir(dl, { recursive: true });
        let n = 0;
        const free = async (ext) => {
          for (;;) {
            const f = path.join(dl, `${name}${n ? ` ${n}` : ""}.${ext}`);
            if (!(await stat(f).catch(() => null))) return f;
            n++;
          }
        };
        let out;
        if (as === "text") {
          out = await free("txt");
          await writeFile(out, String(q.text ?? ""));
        } else {
          const src = inside(data, String(q.src ?? ""));
          if (!src || !(await exists(src))) return reply(404, { error: "That file is not there." });
          const from = Math.max(0, Number(q.from) || 0);
          const to = Number(q.to);
          const len = Number.isFinite(to) && to > from ? ["-t", (to - from).toFixed(3)] : [];
          const film = /\.(mp4|mov|m4v|webm)$/i.test(src);
          const whole = !len.length && !from && (as === "clip" || (as === "picture" && !film) || (as === "sound" && !film));
          if (whole) {
            out = await free(path.extname(src).slice(1) || "bin");
            await copyFile(src, out);
          } else {
            out = await free(as === "picture" ? "png" : as === "sound" ? "m4a" : "mp4");
            const args = as === "picture" ? ["-ss", String(from), "-i", src, "-frames:v", "1", out] : as === "sound" ? ["-ss", String(from), "-i", src, ...len, "-vn", "-c:a", "aac", "-b:a", "192k", out] : ["-ss", String(from), "-i", src, ...len, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", out];
            await new Promise((ok, no) => execFile("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args], { env: toolEnv() }, (err) => (err ? no(err) : ok())));
          }
        }
        reveal?.(out);
        return reply(200, { path: out });
      } catch (err) {
        return reply(400, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/lift" && req.method === "POST" && !guest) {
      try {
        const { lift } = await import("./lift.mjs");
        const { board, src, each, t, masks } = JSON.parse((await body(req)).toString("utf8"));
        // a clip's still (round 5): `t` is the moment in the film whose frame is cut out; `masks` (round 6, smart
        // select): one black and white mask per object instead
        return reply(200, { srcs: await lift(data, String(board ?? "drops"), String(src ?? ""), masks ? "masks" : !!each, t === undefined ? undefined : Number(t)) });
      } catch (err) {
        return reply(400, { error: String(err.message ?? err) });
      }
    }
    // Separate layers (round 7, P4, electron/separate.mjs): { board, src, masks? } -> the `layers` a node keeps
    if (url.pathname === "/api/layers" && req.method === "POST" && !guest) {
      try {
        const { separate } = await import("./separate.mjs");
        const { board, src, masks } = JSON.parse((await body(req)).toString("utf8"));
        return reply(200, await separate(data, String(board ?? "drops"), String(src ?? ""), Array.isArray(masks) ? masks : undefined));
      } catch (err) {
        return reply(400, { error: String(err.message ?? err) });
      }
    }
    // A trackpad tick for the picture editor's sliders (round 6, electron/haptic.mjs)
    if (url.pathname === "/api/haptic" && req.method === "POST" && !guest) {
      const { haptic } = await import("./haptic.mjs");
      const { pattern } = JSON.parse((await body(req)).toString("utf8") || "{}");
      return reply(200, { ok: await haptic(String(pattern ?? "")) });
    }
    // The chat bar's proposals: a fast one-shot on the small model, from what the selection shows (or the rest of a typed sentence)
    // A new node's kind from its words (round 5): picture, clip or sound, on the small model
    if (url.pathname === "/api/intent" && req.method === "POST" && !guest) {
      try {
        const { intentOnce } = await import("./agent.mjs");
        const { text } = JSON.parse((await body(req)).toString("utf8"));
        return reply(200, { kind: await intentOnce({ data, text: String(text ?? "") }) });
      } catch (err) {
        return reply(200, { kind: "picture", error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/suggest" && req.method === "POST" && !guest) {
      try {
        const { suggestOnce } = await import("./agent.mjs");
        const { context, typed } = JSON.parse((await body(req)).toString("utf8"));
        const stop = new AbortController();
        req.on("close", () => !res.writableEnded && stop.abort());
        return reply(200, { lines: await suggestOnce({ data, context: String(context ?? "").slice(0, 4000), typed: String(typed ?? "").slice(0, 400), signal: stop.signal }) });
      } catch (err) {
        return reply(200, { lines: [], error: String(err.message ?? err) });
      }
    }
    // A Text node's Run: one short answer to its instruction, with what is wired into it as context (no board edits)
    if (url.pathname === "/api/text-run" && req.method === "POST" && !guest) {
      try {
        const { answerOnce } = await import("./agent.mjs");
        const { instruction, context, pictures } = JSON.parse((await body(req)).toString("utf8"));
        if (!String(instruction ?? "").trim()) return reply(400, { error: "Write an instruction first." });
        const stop = new AbortController();
        req.on("close", () => !res.writableEnded && stop.abort());
        return reply(200, { text: await answerOnce({ data, instruction: String(instruction), context: String(context ?? ""), pictures: Array.isArray(pictures) ? pictures : [], signal: stop.signal }) });
      } catch (err) {
        return reply(500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/agent/login/code" && req.method === "POST" && !guest) {
      try {
        const { agentLoginCode } = await import("./agent.mjs");
        const { code } = JSON.parse((await body(req)).toString("utf8"));
        const ok = await agentLoginCode(code);
        return reply(ok ? 200 : 400, ok ? { ok } : { error: "Claude did not accept that code. Press Sign in with Claude again and paste the new code." });
      } catch (err) {
        return reply(400, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/agent/login" && req.method === "POST" && !guest) {
      try {
        const { agentLogin } = await import("./agent.mjs");
        return reply(200, { url: await agentLogin(openUrl) });
      } catch (err) {
        return reply(500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/setup") {
      const agent = await agentStatus();
      // tools: what is on this Mac (electron/tools.mjs); not for guests, it names paths here
      return reply(200, { key: !!(await getKey()), agent, ...(guest ? {} : { tools: await checkTools(agent) }) });
    }
    if (url.pathname === "/api/board" && req.method === "DELETE") {
      // Deleting a project moves its board (and its chat) into <data>/trash/, never erases it. Its media stay.
      const id = (url.searchParams.get("id") ?? "").replace(/[^\w-]+/g, "");
      const file = path.join(data, "boards", `${id}.json`);
      if (!id || !existsSync(file)) return reply(404, { error: "No such project." });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
      await mkdir(path.join(data, "trash"), { recursive: true });
      await rename(file, path.join(data, "trash", `${id}-${stamp}.json`));
      const chat = path.join(data, "chat", `${id}.json`);
      if (existsSync(chat)) await rename(chat, path.join(data, "trash", `${id}-${stamp}-chat.json`));
      return reply(200, { ok: true });
    }
    if (url.pathname === "/api/make-sound" && req.method === "POST") {
      try {
        const job = JSON.parse((await body(req)).toString("utf8"));
        return reply(200, await makeSound(data, url.searchParams.get("board") ?? "drops", job));
      } catch (err) {
        return reply(err.code === "key" ? 412 : 400, { error: String(err.message ?? err), code: err.code });
      }
    }
    // Isolate this sound (electron/isolate.mjs): SAM Audio, gated by Meta; the Hugging Face token in the Keychain.
    if (url.pathname === "/api/sound-setup") {
      // One click sound tools (electron/sound-setup.mjs). This Mac only: guests never reach it (not in their list).
      try {
        if (req.method === "POST") {
          const { repair } = JSON.parse((await body(req)).toString("utf8") || "{}");
          return reply(200, { job: await startSoundSetup({ repair: !!repair }) });
        }
        if (req.method === "DELETE") return reply(200, { job: cancelSoundSetup() });
        return reply(200, await soundSetupStatus());
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/isolate" && req.method === "GET") {
      const id = url.searchParams.get("job");
      if (id) {
        const j = isolateJob(id);
        return j ? reply(200, j) : reply(404, { error: "No such job" });
      }
      return reply(200, await isolateStatus());
    }
    if (url.pathname === "/api/isolate" && req.method === "POST") {
      try {
        return reply(200, { job: await startIsolate(data, JSON.parse((await body(req)).toString("utf8"))) });
      } catch (err) {
        return reply(err.status ?? 400, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/isolate/token") {
      try {
        if (req.method === "DELETE") return await removeToken(), reply(200, { ok: true });
        return reply(200, await setToken(JSON.parse((await body(req)).toString("utf8")).token));
      } catch (err) {
        return reply(err.status ?? 400, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/credits") return reply(200, { balance: await balance(), prices: await prices() });
    if (url.pathname === "/api/key") {
      try {
        if (req.method === "DELETE") await removeKey();
        else await setKey(JSON.parse((await body(req)).toString("utf8")).key);
        return reply(200, { ok: true });
      } catch (err) {
        return reply(400, { error: String(err.message ?? err) });
      }
    }
    // The ElevenLabs models it takes right now ({ image, video } ids, or null when unknown): the pickers hide the rest.
    if (url.pathname === "/api/generate/models" && !guest) return reply(200, { models: await acceptedModels().catch(() => null) });
    if (url.pathname === "/api/generate" && req.method === "POST") {
      try {
        return reply(200, { jobs: await startTakes(data, JSON.parse((await body(req)).toString("utf8"))) });
      } catch (err) {
        return reply(err.code === "key" ? 412 : 400, { error: String(err.message ?? err), code: err.code });
      }
    }
    if (url.pathname === "/api/jobs") {
      const board = url.searchParams.get("board") ?? "";
      const list = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, 40);
      const out = await Promise.all(
        list.map((pair) => {
          const [kind, id] = pair.split(":");
          return takeStatus(data, board, kind === "video" ? "video" : "image", id.replace(/[^\w-]+/g, "")).catch((err) => ({ id, status: "error", error: String(err.message ?? err) }));
        }),
      );
      return reply(200, out);
    }
    if (url.pathname === "/api/transcribe" && req.method === "POST") {
      const dir = path.join(tmpdir(), `film-board-voice-${Date.now()}`);
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, "voice.webm");
      await writeFile(file, await body(req));
      try {
        // "base" in English is quick on the CPU; set FILM_BOARD_WHISPER=small for more accuracy.
        await run(whisperBin() ?? "whisper", [file, "--model", process.env.FILM_BOARD_WHISPER || "base", "--language", "en", "--output_format", "txt", "--output_dir", dir, "--fp16", "False", "--verbose", "False"]);
        const text = (await readFile(path.join(dir, "voice.txt"), "utf8")).trim();
        await import("node:fs/promises").then((fs) => fs.rm(dir, { recursive: true, force: true }));
        return reply(200, { text });
      } catch (err) {
        return reply(500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/sound" && req.method === "POST") {
      // The sound of a film that is already broken down: <data>/<film>, with the shots' starts and lengths.
      try {
        const { film, shots } = JSON.parse((await body(req)).toString("utf8"));
        const full = inside(data, film);
        if (!full || !(await exists(full))) return reply(404, { error: "The film file for this breakdown is not there any more." });
        const probe = JSON.parse((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "json", full])).stdout);
        const sound = await soundAndStudy(full, shots, Number(probe.format?.duration ?? 0), data);
        return sound ? reply(200, sound) : reply(422, { error: "This film has no sound." });
      } catch (err) {
        return reply(500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/sound-study" && req.method === "POST") {
      // Only the sound design study of a film already broken down (its other sound facts stay as they are).
      try {
        const { film, shots } = JSON.parse((await body(req)).toString("utf8"));
        const full = inside(data, film);
        if (!full || !(await exists(full))) return reply(404, { error: "The film file for this breakdown is not there any more." });
        const study = await studyOf(full, shots);
        return study ? reply(200, study) : reply(422, { error: "The sound tools are not set up on this Mac.", needs: "sound-tools" });
      } catch (err) {
        return reply(500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/breakdown") {
      // The Studio's breakdown of a film in the data folder. Guests only reach their own project's films.
      const film = String(url.searchParams.get("film") ?? "");
      const full = inside(data, film);
      if (!full || !/\.(mp4|mov|m4v|webm)$/i.test(full)) return reply(400, { error: "Which film?" });
      if (guest && !film.startsWith(`media/${guest.board}/`)) return reply(403, { error: "Not part of this invite" });
      if (!(await exists(full))) return reply(404, { error: "That film is not there." });
      try {
        return reply(200, req.method === "POST" ? await startBreakdown(data, full, { now: true }) : await breakdownStatus(data, full));
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err), ...(err.needs ? { needs: err.needs } : {}) });
      }
    }
    if (url.pathname === "/api/id") {
      // Short IDs you can say (electron/ids.mjs). POST { refs: [{kind, board, film, src, stem, in, dur, name, cut, clip}] }
      // -> { ids: ["bako", ...] }; GET ?id=bako -> { id, ref }.
      if (req.method === "POST") {
        const { refs } = JSON.parse((await body(req)).toString("utf8"));
        if (!Array.isArray(refs) || refs.length > 500) return reply(400, { error: "Send refs" });
        if (guest && refs.some((r) => r?.board !== guest.board)) return reply(403, { error: "Not part of this invite" });
        return reply(200, { ids: await idsFor(refs) });
      }
      const id = String(url.searchParams.get("id") ?? "");
      const ref = refOfId(id);
      if (!ref || (guest && ref.board !== guest.board)) return reply(404, { error: `No ID ${id}` });
      return reply(200, { id: id.replace(/^.*#/, "").trim().toLowerCase(), ref });
    }
    if (url.pathname === "/api/studio/words" && req.method === "POST") {
      // The words heard in a film, corrected by hand in the Studio's Media (Words): { film, lines: [{start, end, text}] }
      // replaces `lines` in <film>-studio/manifest.json (times stay; only the text changes).
      const { film, lines } = JSON.parse((await body(req)).toString("utf8"));
      const full = inside(data, String(film ?? ""));
      if (!full || !Array.isArray(lines)) return reply(400, { error: "Which film?" });
      if (guest && !String(film).startsWith(`media/${guest.board}/`)) return reply(403, { error: "Not part of this invite" });
      const file = path.join(full.replace(/\.[^./]+$/, "") + "-studio", "manifest.json");
      try {
        const m = JSON.parse(await readFile(file, "utf8"));
        const old = Array.isArray(m.lines) ? m.lines : [];
        m.lines = lines.map((l, i) => ({ ...(old[i] ?? {}), start: Number(l.start), end: Number(l.end), text: String(l.text ?? "").trim() })).filter((l) => l.text && Number.isFinite(l.start) && Number.isFinite(l.end));
        m.linesEdited = Date.now();
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify(m, null, 2));
        await rename(tmp, file);
        return reply(200, { ok: true, lines: m.lines });
      } catch (err) {
        return reply(500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/studio/captions-file" && req.method === "POST") {
      // Captions of a cut as a file (.srt .vtt .ass .lrc, written by the Studio): { name, format, content } -> <data>/export/<name>.<format>
      const { name, format, content } = JSON.parse((await body(req)).toString("utf8"));
      if (!["srt", "vtt", "ass", "lrc"].includes(format) || typeof content !== "string") return reply(400, { error: "Which format?" });
      if (guest) return reply(403, { error: "Not part of this invite" });
      const dir = path.join(data, "export");
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, `${String(name || "captions").replace(/[^\w.\- ]+/g, "-").slice(0, 80)}.${format}`);
      await writeFile(file, content);
      return reply(200, { path: path.relative(data, file).split(path.sep).join("/") });
    }
    if (url.pathname === "/api/studio/lyrics" && req.method === "POST") {
      // The sung words of a film: Whisper on its music stem (else the film), kept in <film>-studio/lyrics.json. { film, again? } -> { lines, words }
      const { film, again } = JSON.parse((await body(req)).toString("utf8"));
      const full = inside(data, String(film ?? ""));
      if (!full || !existsSync(full)) return reply(400, { error: "Which film?" });
      if (guest && !String(film).startsWith(`media/${guest.board}/`)) return reply(403, { error: "Not part of this invite" });
      const studio = full.replace(/\.[^./]+$/, "") + "-studio";
      const cache = path.join(studio, "lyrics.json");
      try {
        if (!again && (await exists(cache))) return reply(200, JSON.parse(await readFile(cache, "utf8")));
        let src = full;
        let stem = "";
        try {
          const m = JSON.parse(await readFile(path.join(studio, "manifest.json"), "utf8"));
          const s = (m.stems ?? []).find((x) => x.id === "music" && !x.silent);
          const f = s && inside(studio, s.src);
          if (f && existsSync(f)) (src = f), (stem = "music");
        } catch {}
        const dir = path.join(tmpdir(), `film-board-lyrics-${Date.now()}`);
        await mkdir(dir, { recursive: true });
        try {
          await run(whisperBin() ?? "whisper", [src, "--model", process.env.FILM_BOARD_WHISPER || "base", "--output_format", "json", "--word_timestamps", "True", "--output_dir", dir, "--fp16", "False", "--verbose", "False"]);
          const out = JSON.parse(await readFile(path.join(dir, `${path.basename(src, path.extname(src))}.json`), "utf8"));
          const lines = [], words = [];
          // sung words are less sure than speech: a looser filter than the words stage's
          for (const seg of out.segments ?? []) {
            if (seg.no_speech_prob > 0.85 || seg.avg_logprob < -1.4) continue;
            const text = String(seg.text ?? "").trim();
            if (text) lines.push({ start: +Number(seg.start).toFixed(2), end: +Number(seg.end).toFixed(2), text });
            for (const w of seg.words ?? []) words.push({ t: +Number(w.start).toFixed(2), d: +(w.end - w.start).toFixed(2), text: String(w.word).trim() });
          }
          const got = { stem, lines, words };
          await mkdir(studio, { recursive: true });
          await writeFile(cache, JSON.stringify(got));
          return reply(200, got);
        } finally {
          await import("node:fs/promises").then((fs) => fs.rm(dir, { recursive: true, force: true }));
        }
      } catch (err) {
        return reply(500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/still" && req.method === "POST") {
      // One frame at full size, for the Studio. /api/frame makes 640 px frames next to a shot's frame; this keeps the
      // film's own size, in the film's -studio/stills/ (the same t gives the same file). { film, t } -> { src }
      const { film, t } = JSON.parse((await body(req)).toString("utf8"));
      const from = inside(data, String(film ?? ""));
      const at = Number(t);
      if (!from || !existsSync(from) || !Number.isFinite(at) || at < 0) return reply(400, { error: "Which frame?" });
      if (guest && !String(film).startsWith(`media/${guest.board}/`)) return reply(403, { error: "Not part of this invite" });
      const out = path.join(from.replace(/\.[^./]+$/, "") + "-studio", "stills", `${at.toFixed(3)}.jpg`);
      try {
        if (!(await exists(out))) {
          await mkdir(path.dirname(out), { recursive: true });
          // Seek fast to a moment before, then exactly to the frame (a seek before -i alone lands on a keyframe).
          const tmp = `${out}.${process.pid}.tmp.jpg`;
          const pre = Math.max(0, at - 3);
          await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", pre.toFixed(3), "-i", from, "-ss", (at - pre).toFixed(3), "-frames:v", "1", "-q:v", "2", "-y", tmp]);
          if (!(await exists(tmp))) return reply(422, { error: "No frame at that time." });
          await rename(tmp, out);
        }
        return reply(200, { src: path.relative(data, out).split(path.sep).join("/") });
      } catch (err) {
        return reply(500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/footage-here" && req.method === "POST" && !guest) {
      // { srcs, bring? } -> { files, bytes, away: files still only in iCloud, awayBytes, left: seconds | null }; bring starts them
      // coming back (electron/here.mjs).
      const q = JSON.parse((await body(req)).toString("utf8") || "{}");
      const files = (Array.isArray(q.srcs) ? q.srcs : []).slice(0, 2000).map((s) => inside(data, String(s))).filter(Boolean);
      return reply(200, await here(files, !!q.bring));
    }
    if (url.pathname === "/api/studio-export" && req.method === "POST") {
      // A Studio edit rendered to a file in the board's made/ folder (electron/studio-export.mjs).
      try {
        const { board, edit, name, options } = JSON.parse((await body(req)).toString("utf8"));
        if (!/^[\w-]+$/.test(String(board ?? ""))) return reply(400, { error: "Which board?" });
        if (guest && board !== guest.board) return reply(403, { error: "Not part of this invite" });
        // Stop in the Studio closes the request: ffmpeg is stopped at once
        const stop = new AbortController();
        res.on("close", () => !res.writableEnded && stop.abort());
        return reply(200, await exportEdit(data, board, edit, name, { ...(options ?? {}), signal: stop.signal, download: !guest }));
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname.startsWith("/api/studio-render/") && req.method === "POST") {
      // The Studio's own picture, frame by frame: start { w, h, format } -> { id }; frame?id= (H.264 or raw frames); finish { id, board,
      // edit, name } -> the file (sound mixed under it); cancel { id }.
      try {
        const step = url.pathname.slice("/api/studio-render/".length);
        if (step === "frame") return reply(200, await renderFrame(String(url.searchParams.get("id") ?? ""), await body(req)));
        const q = JSON.parse((await body(req)).toString("utf8") || "{}");
        if (step === "start") return reply(200, renderStart(data, q.w, q.h, q.format === "rgba" ? "rgba" : "h264"));
        if (step === "piece") {
          // { film, at, len } -> mp4 bytes, every frame a key frame; 204 when the film is better read as it is
          const film = inside(data, String(q.film ?? ""));
          if (!film || (guest && !film.startsWith(path.join(data, "media") + path.sep)) || !(await exists(film))) return reply(404, { error: "No such film" });
          const stop = new AbortController();
          res.on("close", () => !res.writableEnded && stop.abort());
          const buf = await renderPiece(film, Math.max(0, Number(q.at) || 0), Math.min(20, Math.max(0.1, Number(q.len) || 6)), stop.signal);
          res.statusCode = buf ? 200 : 204;
          if (buf) res.setHeader("Content-Type", "video/mp4");
          return res.end(buf ?? undefined);
        }
        if (step === "cancel") return reply(200, (await renderCancel(String(q.id ?? "")), { ok: true }));
        if (step === "finish") {
          if (!/^[\w-]+$/.test(String(q.board ?? ""))) return reply(400, { error: "Which board?" });
          if (guest && q.board !== guest.board) return reply(403, { error: "Not part of this invite" });
          const stop = new AbortController();
          res.on("close", () => !res.writableEnded && stop.abort());
          return reply(200, await renderFinish(data, q.board, String(q.id ?? ""), q.edit, q.name, { ...(q.options ?? {}), signal: stop.signal, download: !guest }));
        }
        return reply(404, { error: "No such step" });
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname.startsWith("/api/studio/smart/") && req.method === "POST" && !guest) {
      // The Studio's smart tools (electron/smart.mjs): track { film, in, dur, box?, fps? } -> { points } (Apple Vision);
      // excerpt { film, in, dur } -> { src } (a stretch as its own mp4, for Edit with AI); smooth { film, in, dur (source
      // seconds), speed, start? } -> { state, src?, progress? } (smooth slow motion, made in the background).
      try {
        const step = url.pathname.slice("/api/studio/smart/".length);
        const q = JSON.parse((await body(req)).toString("utf8") || "{}");
        const film = inside(data, String(q.film ?? ""));
        if (!film || !/\.(mp4|mov|m4v|webm)$/i.test(film)) return reply(400, { error: "Which film? (a path in the data folder)" });
        if (!(await exists(film))) return reply(404, { error: "That film is not there." });
        const smart = await import("./smart.mjs");
        if (step === "track") return reply(200, { points: await smart.track(film, q.in, q.dur, { box: q.box, fps: q.fps }) });
        if (step === "excerpt") return reply(200, { src: await smart.excerpt(data, film, q.in, q.dur) });
        if (step === "smooth") return reply(200, await smart.smooth(data, film, q.in, q.dur, q.speed, !!q.start));
        return reply(404, { error: "No such tool" });
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err) });
      }
    }
    if ((url.pathname === "/api/studio/fix" || url.pathname === "/api/studio/freeze") && req.method === "POST" && !guest) {
      // Quick fixes made by ffmpeg (electron/quickfix.mjs): a processed copy of a stretch of a clip, or a held frame.
      try {
        const q = JSON.parse((await body(req)).toString("utf8") || "{}");
        const { startFix, freezeFrame } = await import("./quickfix.mjs");
        return reply(200, url.pathname.endsWith("/fix") ? await startFix(data, q) : await freezeFrame(data, q));
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/studio/cutout" && req.method === "POST" && !guest) {
      // The person in a stretch of a film, cut out (Apple Vision) as a VP9 WebM with alpha, made once and kept in
      // <film>-studio/cutouts/ (electron/breakdown.mjs cutout): { board, film, in, dur <= 20 } -> { src }.
      try {
        const q = JSON.parse((await body(req)).toString("utf8") || "{}");
        const board = String(q.board ?? url.searchParams.get("board") ?? "");
        if (!/^[\w-]+$/.test(board)) return reply(400, { error: "Which board?" });
        const film = inside(data, String(q.film ?? ""));
        if (!film || !/\.(mp4|mov|m4v|webm)$/i.test(film)) return reply(400, { error: "Which film? (a path in the data folder)" });
        if (!(await exists(film))) return reply(404, { error: "That film is not there." });
        const dur = Number(q.dur);
        if (!(dur > 0 && dur <= 20) || !(Number(q.in) >= 0)) return reply(400, { error: "Send in (s) and dur (s, at most 20)" });
        const { cutout } = await import("./breakdown.mjs");
        return reply(200, { src: await cutout(data, film, Number(q.in), dur) });
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname.startsWith("/api/studio/") && !guest) {
      // The Studio's edit files, for Claude: read one (with a plain summary), list them, change one by operations
      // (electron/studio-ops.mjs). An open Studio picks the change up from the file and shows it in its history.
      const board = String(url.searchParams.get("board") ?? "");
      if (!/^[\w-]+$/.test(board)) return reply(400, { error: "Which board? (?board=<board id>)" });
      const dir = path.join(data, "studio", board);
      const fileOf = (id) => path.join(dir, `${String(id).replace(/[^a-zA-Z0-9_~-]/g, "_")}.json`);
      const manifestOf = async (film) => {
        const full = inside(data, String(film ?? ""));
        if (!full || !(await exists(full))) return null;
        return (await breakdownStatus(data, full)).manifest;
      };
      const load = async (id, film) => {
        try {
          return JSON.parse(await readFile(fileOf(id), "utf8"));
        } catch {
          if (!film) return null;
          return studioDefault(film, await manifestOf(film));
        }
      };
      try {
        if (url.pathname === "/api/studio/edits" && req.method === "GET") {
          const names = await readdir(dir).catch(() => []);
          const out = [];
          for (const n of names.filter((x) => x.endsWith(".json"))) {
            const e = JSON.parse(await readFile(path.join(dir, n), "utf8").catch(() => "null"));
            if (e?.film) out.push({ id: n.replace(/\.json$/, ""), film: e.film, ...(e.name ? { name: e.name } : {}), touched: !!e.touched, clips: e.clips?.length ?? 0, changed: e.history?.at(-1) ?? null });
          }
          return reply(200, { edits: out });
        }
        if (url.pathname === "/api/studio/edit" && req.method === "GET") {
          const id = url.searchParams.get("id") ?? "";
          const e = await load(id, url.searchParams.get("film"));
          if (!e) return reply(404, { error: "No edit for that id yet: pass &film=<data-relative path> to start from the film's own cut" });
          return reply(200, { path: path.relative(data, fileOf(id)).split(path.sep).join("/"), summary: summarizeEdit(e), edit: e });
        }
        if (url.pathname === "/api/studio/ops" && req.method === "POST") {
          const { id, film, ops, label, by } = JSON.parse((await body(req)).toString("utf8"));
          if (!id) return reply(400, { error: "Which edit? Send id (the video's node id on the board)" });
          // scenes are drawn first (electron/scenes.mjs), before the cut is read: drawing takes a while, and what the
          // user changes meanwhile must stay
          for (const o of Array.isArray(ops) ? ops : []) {
            if (o?.op !== "scene") continue;
            const was = await load(id, film);
            if (!was) return reply(404, { error: "No edit for that id yet: send film too" });
            const c = o.id ? was.clips.find((x) => x.id === o.id) : null;
            if (o.id && !c?.scene) return reply(400, { error: `Clip ${o.id} is not a scene` });
            let size = o.size ?? (c ? undefined : was.size);
            if (!size && !c) {
              const first = was.clips.filter((x) => x.track === (was.main ?? "pic") && x.kind === "video").sort((a, b) => a.start - b.start)[0];
              const m = await manifestOf(first?.film ?? was.film);
              if (m?.w && m?.h) size = [m.w, m.h];
            }
            // at most 1920 on the long side
            const k = size ? Math.min(1, 1920 / Math.max(...size)) : 1;
            const { makeScene } = await import("./scenes.mjs");
            o.made = await makeScene(data, { board, scene: c?.scene.id, name: o.name, code: o.code, params: o.params, assets: o.assets, dur: o.dur, fps: o.fps, alpha: o.alpha, size: size?.map((v) => v * k) });
          }
          const e = await load(id, film);
          if (!e) return reply(404, { error: "No edit for that id yet: send film too, to start from the film's own cut" });
          // waveforms for "sounds": the film's peaks file from its breakdown
          const peaks = async (film) => {
            const m = await manifestOf(film);
            const f = m?.peaks && inside(data, m.peaks);
            return f ? JSON.parse(await readFile(f, "utf8")) : null;
          };
          // an op may name its piece by a short ID ("ref": "bako"): its film, part, in and dur fill what the op leaves out
          for (const o of Array.isArray(ops) ? ops : []) {
            if (!o || typeof o.ref !== "string") continue;
            const r = refOfId(o.ref);
            if (!r) return reply(400, { error: `No ID ${o.ref}` });
            const sound = r.kind === "sound";
            for (const [k, v] of Object.entries({ film: r.film, stem: r.stem, in: r.in, dur: r.dur, name: r.name, kind: sound ? "audio" : undefined })) if (o[k] == null && v != null) o[k] = v;
            delete o.ref;
          }
          await applyOps(e, ops, manifestOf, { stats: (src, t) => frameStats(data, src, t), peaks, freeze: (src, t) => import("./quickfix.mjs").then((q) => q.freezeFrame(data, { src, t })) });
          e.history = [...(e.history ?? []), { at: Date.now(), by: by === "you" || by === "board" ? by : "claude", label: String(label || ops.map((o) => o.op).join(", ")).slice(0, 140) }].slice(-200);
          const full = fileOf(id);
          await mkdir(dir, { recursive: true });
          const tmp = `${full}.${process.pid}.${++saves}.tmp`;
          await writeFile(tmp, `${JSON.stringify(e, null, 2)}\n`);
          await rename(tmp, full);
          // Follow Claude: windows that follow open this cut, so its changes are watched as they happen
          if (by !== "you" && by !== "board") emit("focus", { board, studio: id, film: e.film, label: e.history.at(-1).label, at: Date.now() }, board);
          return reply(200, { ok: true, results: ops.map((o) => o.result ?? null), summary: summarizeEdit(e) });
        }
      } catch (err) {
        return reply(err.status ?? 500, { error: String(err.message ?? err) });
      }
      return reply(404, { error: "Studio: GET edits, GET edit, POST ops" });
    }
    if (url.pathname === "/api/capture" && req.method === "POST") {
      const link = url.searchParams.get("url") ?? "";
      if (!/^https?:\/\//.test(link)) return reply(400, { error: "Not a link" });
      // `&video=<n|all>` is the same as `#video=<n|all>` on the link: which video of a page with several.
      const which = url.searchParams.get("video");
      const asked = which && /^(\d+|all)$/i.test(which) && !/#(?:.*&)?video=/i.test(link) ? `${link.replace(/#.*$/, "")}#video=${which.toLowerCase()}` : link;
      try {
        return reply(200, await capture(data, url.searchParams.get("board") ?? "drops", asked, { guest: !!guest }));
      } catch (err) {
        // 409: the page has several videos and the link does not say which; `videos` lists them, each with its own link.
        return reply(err.status ?? 500, { error: String(err.message ?? err), ...(err.videos ? { videos: err.videos, title: err.title } : {}) });
      }
    }
    // The videos on a web page, in page order: { url, title, videos: [{ n, name, host, kind, url, title, seconds, link }] }.
    // Not for guests (the guest rules above do not let them reach it): it reads any public page.
    if (url.pathname === "/api/page-videos" && req.method === "GET" && !guest) {
      const link = url.searchParams.get("url") ?? "";
      if (!publicHttp(link)) return reply(400, { error: "Not a public http(s) link" });
      try {
        const found = await pageVideos(link, { describe: url.searchParams.get("describe") !== "0" });
        const page = link.replace(/#.*$/, "");
        return reply(200, { url: found.url, title: found.title, videos: found.videos.filter((v) => publicHttp(v.url)).map((v) => videoRow(page, v)) });
      } catch (err) {
        return reply(err.status ?? 502, { error: String(err.message ?? err) });
      }
    }
    if (url.pathname === "/api/reveal-download" && req.method === "POST" && !guest) {
      // an export's copy in ~/Downloads (src/studio/ExportPill.tsx): only files there
      const dl = path.join(os.homedir(), "Downloads");
      const f = path.resolve(String(url.searchParams.get("path") ?? ""));
      if (!f.startsWith(dl + path.sep) || !existsSync(f)) return reply(404, { error: "Not in Downloads" });
      reveal?.(f);
      return reply(200, { ok: true });
    }
    const full = inside(data, url.searchParams.get("path") ?? "");
    if (!full) return reply(400, { error: "Path outside the data folder" });
    // Two people saving at once: every read carries the file's version, a save says which version it was made
    // from, and a save made from an older version is refused (the window reads again and redoes its change).
    const version = async () => {
      try {
        const st = await stat(full);
        return `"${st.mtimeMs}-${st.size}"`;
      } catch {
        return '"new"';
      }
    };
    // Sent as X-Board-Version: proxies (the sharing tunnel) rewrite ETag headers into weak ones.
    if (url.pathname === "/api/file" && req.method === "GET") {
      // missing is its own answer (404): a Studio cut that cannot be read for now must not be taken for a new one
      if (!existsSync(full)) return reply(404, { error: "No such file" });
      res.setHeader("X-Board-Version", await version());
      return reply(200, JSON.parse(await readFile(full, "utf8")));
    }
    if (url.pathname === "/api/file" && req.method === "PUT") {
      // The free plan has one project: a new board file beyond the first needs Pro. Existing ones always save.
      if (/^boards\/[\w-]+\.json$/.test(url.searchParams.get("path") ?? "") && !existsSync(full) && (await readdir(path.join(data, "boards"))).some((f) => f.endsWith(".json")) && (await plan()).tier !== "pro") return reply(402, { need: "pro", error: "One project on the free plan. Pro has unlimited projects." });
      const ifMatch = req.headers["x-board-version"];
      if (ifMatch && ifMatch !== (await version())) return reply(409, { error: "Changed meanwhile" });
      const value = JSON.parse((await body(req)).toString("utf8"));
      await mkdir(path.dirname(full), { recursive: true });
      const tmp = `${full}.${process.pid}.${++saves}.tmp`; // two saves at once never share a temp file
      await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`);
      await rename(tmp, full);
      res.setHeader("X-Board-Version", await version());
      return reply(200, { ok: true });
    }
    if (url.pathname === "/api/remotion" && req.method === "POST" && !guest) {
      // The cut (Strip's exportFiles json) into the board's Remotion project: media copied to public/shutta/<board>/,
      // the cut to src/shutta/films/<board>.json, and src/shutta/films.ts listing every board's cut.
      const id = String(url.searchParams.get("board") ?? "");
      if (!/^[\w-]+$/.test(id)) return reply(400, { error: "Which board?" });
      const boardFile = JSON.parse(await readFile(path.join(data, "boards", `${id}.json`), "utf8"));
      const project = boardFile.remotion ? String(boardFile.remotion).replace(/^~(?=\/)/, process.env.HOME ?? "~") : "";
      if (!project) return reply(200, { error: "no Remotion project set for this board (\"remotion\" in its file)" });
      if (!["remotion.config.ts", "remotion.config.js"].some((f) => existsSync(path.join(project, f)))) return reply(200, { error: `${project} is not a Remotion project` });
      const cut = JSON.parse((await body(req)).toString("utf8"));
      const pub = path.join(project, "public", "shutta", id);
      await mkdir(pub, { recursive: true });
      for (const b of cut.blocks ?? []) {
        const from = b.take?.src ? (b.take.src.startsWith("/") ? inside(path.join(data, "public"), b.take.src.slice(1)) : inside(data, b.take.src)) : null;
        if (!from || !existsSync(from)) {
          if (b.take) b.take.src = null;
          continue;
        }
        const name = `${String(b.take.id).replace(/[^\w-]+/g, "-")}${path.extname(from).toLowerCase()}`;
        const to = path.join(pub, name);
        if (!existsSync(to) || (await stat(to)).size !== (await stat(from)).size) await copyFile(from, to);
        b.take.src = `shutta/${id}/${name}`;
        if (b.take.type === "video") b.take.duration = await clipLength(from);
      }
      const first = (cut.blocks ?? []).find((b) => b.take?.w && b.take?.h)?.take;
      const ar = first ? first.w / first.h : 16 / 9;
      const [width, height] = ar > 1.1 ? [1920, 1080] : ar < 0.9 ? [1080, 1920] : [1080, 1080];
      const comp = `Shutta-${id}`;
      const films = path.join(project, "src", "shutta", "films");
      await mkdir(films, { recursive: true });
      const out = { comp, board: id, fps: 30, width, height, sent: new Date().toISOString(), ...cut };
      await writeFile(path.join(films, `${id}.json`), `${JSON.stringify(out, null, 2)}\n`);
      const all = (await readdir(films)).filter((f) => /^[\w-]+\.json$/.test(f)).sort();
      const key = (f) => f.replace(/\.json$/, "").replace(/\W+(\w)/g, (_, c) => c.toUpperCase());
      await writeFile(
        path.join(project, "src", "shutta", "films.ts"),
        `// Written by Shutta's Export: one cut per board (src/shutta/films/<board>.json). Do not edit; export again.\n${all.map((f) => `import ${key(f)} from "./films/${f}";`).join("\n")}\n\nexport const FILMS = [${all.map(key).join(", ")}];\n`,
      );
      return reply(200, { ok: true, comp, project });
    }
    if (url.pathname === "/api/text" && req.method === "POST") {
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, await body(req));
      return reply(200, { ok: true, path: full });
    }
    if (url.pathname === "/api/frame" && req.method === "POST") {
      // A shot's frame, chosen with the arrow keys: one still from its film at t, saved next to the old frame as a new
      // file (the old one stays). { film, t, next: the shot's current frame } -> { src }
      const { film, t, next } = JSON.parse((await body(req)).toString("utf8"));
      const from = inside(data, String(film ?? ""));
      const old = inside(data, String(next ?? ""));
      if (!from || !old || !String(next).startsWith("media/") || !existsSync(from) || !Number.isFinite(Number(t))) return reply(400, { error: "Which frame?" });
      if (guest && !String(next).startsWith(`media/${guest.board}/`)) return reply(403, { error: "Not part of this invite" });
      const ms = Math.round(Number(t) * 1000);
      const out = path.join(path.dirname(old), `${path.basename(old, path.extname(old)).replace(/-at-\d+$/, "")}-at-${ms}.jpg`);
      await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-ss", String(Number(t)), "-i", from, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", "-y", out]);
      return reply(200, { src: path.relative(data, out).split(path.sep).join("/") });
    }
    if (url.pathname === "/api/clipboard" && req.method === "POST") {
      copy?.((await body(req)).toString("utf8"));
      return reply(200, { ok: true });
    }
    if (url.pathname === "/api/reveal" && req.method === "POST") {
      reveal?.(full);
      return reply(200, { ok: true });
    }
    if (url.pathname === "/api/open" && req.method === "POST") {
      // a document on the board, in its own app; only files in the data folder
      if (!full || !full.startsWith(data + path.sep)) return reply(403, { error: "Not in the data folder" });
      openFile?.(full);
      return reply(200, { ok: true });
    }
    if (url.pathname === "/api/upload" && req.method === "POST") {
      // path = target folder; name = file name. A taken name gets a number.
      await mkdir(full, { recursive: true });
      const name = (url.searchParams.get("name") ?? "file").replace(/[^\w.\- ]+/g, "-");
      const ext = path.extname(name);
      let target = path.join(full, name);
      for (let i = 2; await exists(target); i++) target = path.join(full, `${path.basename(name, ext)} ${i}${ext}`);
      await writeFile(target, await body(req));
      return reply(201, { path: path.relative(data, target).split(path.sep).join("/") });
    }
    reply(404, { error: "Unknown endpoint" });
  };

  let handleUi = null;
  let saves = 0;
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://board");
      // This Mac's own address is the owner. Anything else (the sharing tunnel) needs a valid invite: from the link
      // (?invite=...) the first time, then from a cookie. A web page that points a domain at 127.0.0.1 has none.
      const host = String(req.headers.host ?? "");
      // (f0.localhost ... f23.localhost: the Studio's own lanes for films, src/studio/media.ts fastUrl; never the API)
      const lane = /^f\d{1,2}\.localhost(:\d+)?$/.test(host);
      if (lane && String(req.url ?? "").startsWith("/api/")) {
        res.statusCode = 403;
        return res.end();
      }
      if (!lane && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
        const cookie = String(req.headers.cookie ?? "").match(/(?:^|;\s*)fb_invite=([\w-]+)/)?.[1];
        const token = url.searchParams.get("invite") ?? cookie;
        const inv = token && share ? await share.guest(token) : null;
        if (!inv) {
          res.statusCode = 403;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          return res.end(`<!doctype html><meta name=viewport content="width=device-width"><body style="background:#0b0b0c;color:#ddd;font:15px -apple-system,system-ui;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><b>This invite does not work (any more).</b><p style="color:#888">Ask for a new link, and check that the host has Shutta open.</p></div>`);
        }
        if (url.searchParams.get("invite")) res.setHeader("Set-Cookie", `fb_invite=${inv.token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`);
        req.guest = inv;
      }
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        res.statusCode = 400;
        return res.end();
      }
      if (pathname.startsWith("/api/")) return await api(req, res, url);
      if (pathname.startsWith("/files/")) {
        if (req.guest && !pathname.startsWith("/files/media/")) {
          res.statusCode = 403;
          return res.end();
        }
        const full = inside(data, pathname.slice("/files/".length));
        if (full && (await sendFilmPlan(req, res, url, full))) return;
        if (full && url.searchParams.has("w") && (await sendSmall(req, res, url, full))) return;
        if (full && (await sendFile(req, res, full))) return;
        res.statusCode = 404;
        return res.end();
      }
      // Board paths that start with "/" live in <data>/public/.
      if (pathname !== "/") {
        const full = inside(path.join(data, "public"), pathname);
        if (full && (await sendFilmPlan(req, res, url, full))) return;
        if (full && url.searchParams.has("w") && (await sendSmall(req, res, url, full))) return;
        if (full && (await sendFile(req, res, full))) return;
      }
      await handleUi(req, res);
    } catch (error) {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
      }
      res.end(JSON.stringify({ error: String(error) }));
    }
  });

  mark("server: page");
  handleUi = await makeUi(server);

  mark(`server: listening on ${port || "any port"}`);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.requestTimeout = 0; // breaking a film down can take minutes
    server.listen(port, "127.0.0.1", resolve);
  });
  // Pictures and clips being made finish on their own, whatever the window shows (or with no window at all).
  const stopFollowing = followTakes(data);
  // Every film an edit uses gets its smooth playback copy and breakdown ready ahead of time, so opening it in the
  // Studio is instant. Films already done are skipped at once; the rest queue quietly in the background.
  const warm = setTimeout(() => void prepareEditFilms(data).catch(() => {}), 4000);
  // Blurred previews for every card in every board file, made once in the background (electron/previews.mjs).
  let stopPreviews = () => {};
  const previewsSoon = setTimeout(() => (stopPreviews = previewAll(data)), 6000);
  // Feedback that could not be sent last time goes now (electron/feedback.mjs).
  setTimeout(() => void flushOutbox().catch(() => {}), 8000).unref();
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close() {
      clearTimeout(warm);
      clearTimeout(previewsSoon);
      stopPreviews();
      stopFollowing();
      stopBreakdowns();
      void import("./smart.mjs").then((m) => m.stopSmart()).catch(() => {});
      watcher.close();
      for (const res of clients) res.end();
      server.close();
    },
  };
}

/** Queue the breakdown of every video file any Studio edit uses (studio/<board>/*.json): the film and each clip's source. */
async function prepareEditFilms(data) {
  const { readdir, readFile } = await import("node:fs/promises");
  const root = path.join(data, "studio");
  const films = new Set();
  for (const board of await readdir(root).catch(() => [])) {
    for (const f of await readdir(path.join(root, board)).catch(() => [])) {
      if (!f.endsWith(".json")) continue;
      try {
        const e = JSON.parse(await readFile(path.join(root, board, f), "utf8"));
        if (typeof e.film === "string" && /\.(mp4|mov|m4v|webm)$/i.test(e.film)) films.add(e.film);
        for (const c of e.clips ?? []) if (c.kind === "video" && typeof c.src === "string" && !c.alpha) films.add(c.src);
      } catch {}
    }
  }
  for (const rel of films) {
    const full = path.resolve(data, rel);
    if (!full.startsWith(path.resolve(data) + path.sep)) continue;
    await startBreakdown(data, full).catch(() => {});
  }
}
