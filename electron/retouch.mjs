// A local AI edit put back in place (round 6, the picture editor's Retouch and smart select): the edit model's whole
// result is scaled to the original's exact pixel size and only the masked area (a grey PNG, white is the change, its
// edge already feathered by the editor) is laid over the original. The original's size and aspect are kept whatever
// shape the model answered in, and nothing outside the mask changes. ffmpeg, on this Mac.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { toolEnv } from "./tools.mjs";

const exec = (cmd, args) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { env: toolEnv(), timeout: 60000, maxBuffer: 1 << 20 }, (err, out, stderr) => (err ? reject(new Error(String(stderr || err.message).trim().split("\n").pop())) : resolve(out))),
  );

async function sizeOf(file) {
  const out = await exec("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file]);
  const s = JSON.parse(out).streams?.[0];
  if (!s?.width || !s?.height) throw new Error("Could not read the picture's size.");
  return { w: s.width, h: s.height };
}

/**
 * The result (data-relative) laid into the original through the mask. Writes <result>-local.png next to the result
 * and returns its data-relative path (kept, so a second call is instant).
 */
export async function compositeLocal(data, { base, mask }, result) {
  const at = (p) => path.join(data, p.startsWith("/") ? path.join("public", p) : p);
  const out = result.replace(/\.[^.]+$/, "-local.png");
  if (existsSync(at(out))) return out;
  const { w, h } = await sizeOf(at(base));
  const graph = [
    `[0:v]format=rgba[b]`,
    `[1:v]scale=${w}:${h}:flags=lanczos,format=rgba[r]`,
    `[2:v]scale=${w}:${h}:flags=bilinear,format=gray[m]`,
    `[r][m]alphamerge[rm]`,
    `[b][rm]overlay=0:0:format=auto,format=rgba[o]`,
  ].join(";");
  await exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", at(base), "-i", at(result), "-i", at(mask), "-filter_complex", graph, "-map", "[o]", "-frames:v", "1", "-update", "1", at(out)]);
  return out;
}
