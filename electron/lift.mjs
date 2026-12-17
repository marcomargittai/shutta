// Remove background and Separate layers for a still on the board (round 4): electron/lift.swift (Apple Vision's
// subject lift), compiled once with swiftc into ~/Library/Caches/Shutta and cached by the hash of its source.
// Results go to media/<board>/edits/ as PNGs with alpha; nothing leaves this Mac.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "lift.swift");
let tool = null;

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().split("\n").pop() || `${path.basename(cmd)} failed`))));
  });
}

function liftTool() {
  tool ??= (async () => {
    const src = await readFile(source, "utf8");
    const hash = createHash("sha1").update(src).digest("hex").slice(0, 12);
    const dir = path.join(os.homedir(), "Library", "Caches", "Shutta");
    const bin = path.join(dir, `lift-${hash}`);
    if (await stat(bin).catch(() => null)) return bin;
    await mkdir(dir, { recursive: true });
    const copy = path.join(dir, `lift-${hash}.swift`);
    await writeFile(copy, src);
    await run("/usr/bin/xcrun", ["swiftc", "-O", "-suppress-warnings", copy, "-o", bin]).catch((e) => {
      tool = null;
      throw new Error(`Remove background needs Apple's Swift tools (xcode-select --install): ${e.message}`);
    });
    return bin;
  })();
  return tool;
}

/**
 * Lift the subjects of a data-relative picture: all together (`each` false) or one file per subject. Data-relative
 * paths back. A film with `t` (round 5, a clip's still): its frame at t is read first (ffmpeg), then lifted.
 * `each` "masks" (round 6, smart select): one grey mask per object (white is the object) at the picture's own size,
 * kept in media/<board>/edits/masks/ by the picture's path, so a second ask is instant.
 */
export async function lift(data, board, src, each, t) {
  let full = path.resolve(src.startsWith("/") ? path.join(data, "public", src) : path.join(data, src));
  if (!full.startsWith(data)) throw new Error("That picture is outside the data folder.");
  const rel = path.join("media", board.replace(/[^\w-]+/g, ""), "edits");
  await mkdir(path.join(data, rel), { recursive: true });
  const stamp = Date.now().toString(36);
  if (/\.(mp4|mov|m4v|webm)$/i.test(full)) {
    const frame = path.join(data, rel, `${path.basename(src).replace(/\.[^.]+$/, "")}-still-${stamp}.png`);
    const env = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` };
    await new Promise((resolve, reject) => {
      const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-ss", String(Math.max(0, Number(t) || 0)), "-i", full, "-frames:v", "1", frame], { env, stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      child.stderr.on("data", (c) => (err += c));
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || "Could not read the frame."))));
    });
    full = frame;
  }
  if (each === "masks") {
    const dir = path.join(data, rel, "masks");
    await mkdir(dir, { recursive: true });
    const key = `${path.basename(src).replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "")}-${createHash("sha1").update(`${src}@${t ?? ""}`).digest("hex").slice(0, 8)}`;
    const have = (await readdir(dir).catch(() => [])).filter((f) => f.startsWith(`${key}-mask-`) && f.endsWith(".png")).sort((a, b) => Number(a.match(/(\d+)\.png$/)[1]) - Number(b.match(/(\d+)\.png$/)[1]));
    if (have.length) return have.map((f) => path.relative(data, path.join(dir, f)));
    const out = await run(await liftTool(), [full, path.join(dir, `${key}-mask.png`), "masks"]);
    return out.split("\n").map((l) => l.trim()).filter(Boolean).map((p) => path.relative(data, p));
  }
  const name = `${path.basename(src).replace(/\.[^.]+$/, "")}-${each ? "layer" : "cut"}-${stamp}.png`;
  const out = await run(await liftTool(), [full, path.join(data, rel, name), each ? "each" : "all"]);
  return out.split("\n").map((l) => l.trim()).filter(Boolean).map((p) => path.relative(data, p));
}

/**
 * The lines of words in a picture (round 8, Separate layers): Vision's text reader, each line {s, c, x, y, w, h} in 0..1
 * of the picture from its top left. An absolute path in the data folder. Empty when it reads nothing.
 */
export async function readText(full) {
  const out = await run(await liftTool(), [full, "-", "text"]);
  try {
    return JSON.parse(out.trim().split("\n").pop() || "{}").lines ?? [];
  } catch {
    return [];
  }
}
