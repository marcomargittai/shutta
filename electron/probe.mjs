// What a clip on the board is made of (round 6): its frame rate and length, and whether it has any sound at all.
// Pinterest and Cosmos clips often carry no audio stream, or one of digital silence; the board then shows no Sound
// tab for them (src/NodeTabs.tsx useProbe). ffprobe for the streams, ffmpeg's volumedetect for the silence (only on
// clips up to 3 minutes; a longer film with an audio stream counts as having sound). Kept in memory per file and size.

import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";

const known = new Map();
let running = 0;
const waiting = [];

function tool(env, cmd, args, timeout = 30000) {
  return new Promise((resolve) => execFile(cmd, args, { env, timeout, maxBuffer: 8 << 20 }, (err, out, errOut) => resolve({ err, out: String(out ?? ""), errOut: String(errOut ?? "") })));
}

/** Two at a time, so a board full of clips does not start a hundred ffmpegs at once. */
async function slot(fn) {
  if (running >= 2) await new Promise((ok) => waiting.push(ok));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

const rate = (r) => {
  const [a, b] = String(r ?? "").split("/").map(Number);
  return a > 0 && b > 0 ? a / b : a > 0 && !b ? a : 0;
};

/** { fps, duration, audio: has an audio stream, silent: no audio or only silence } for a file. */
export async function probeMedia(full, env) {
  const s = await stat(full);
  const key = `${full}:${s.size}:${s.mtimeMs}`;
  if (known.has(key)) return known.get(key);
  const job = slot(async () => {
    const p = await tool(env, "ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,avg_frame_rate,r_frame_rate:format=duration", "-of", "json", full]);
    let streams = [];
    let duration = 0;
    try {
      const j = JSON.parse(p.out);
      streams = j.streams ?? [];
      duration = Number(j.format?.duration) || 0;
    } catch {
      /* not a media file ffprobe reads */
    }
    const v = streams.find((x) => x.codec_type === "video");
    const fps = Math.round((rate(v?.avg_frame_rate) || rate(v?.r_frame_rate) || 0) * 1000) / 1000;
    const audio = streams.some((x) => x.codec_type === "audio");
    let silent = !audio;
    if (audio && duration > 0 && duration <= 180) {
      // the loudest sample: at or under -60 dB (or none) is digital silence
      const d = await tool(env, "ffmpeg", ["-hide_banner", "-nostats", "-i", full, "-map", "0:a:0", "-af", "volumedetect", "-f", "null", "-"], 60000);
      const m = d.errOut.match(/max_volume:\s*(-?[\d.]+|-inf)\s*dB/);
      if (m) silent = m[1] === "-inf" || Number(m[1]) <= -60;
    }
    return { fps: fps > 0 && fps < 1000 ? fps : 0, duration, audio, silent };
  });
  known.set(key, job);
  job.catch(() => known.delete(key));
  return job;
}
