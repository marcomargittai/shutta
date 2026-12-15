// What a picture shows, in a few words, for "More like this" when a shot has no words of its own (src/cosmosSeed.ts).
// Apple Vision's image classifier (electron/look.swift, compiled once with swiftc like the cut-outs) reads a small
// copy of the picture, or of a film's frame (electron/thumbs.mjs). On this Mac, no network. Answers are kept per file.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { thumb } from "./thumbs.mjs";

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "look.swift");
let tool = null;
const seen = new Map(); // "<file>@<t>:<mtime>" -> words

/** Labels that say nothing a search can use, or that pull in the wrong things. */
const VAGUE = new Set(
  "people adult child structure material outdoor indoor optical_equipment consumer_electronics clothing machine furniture document text art sign cord light liquid water_body plant land conveyance vehicle tool container interior_room room wood_processed textile screenshot blur".split(" "),
);

function exec(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err = (err + c).slice(-2000)));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().split("\n").pop() || `exit ${code}`))));
  });
}

/** electron/look.swift compiled once into ~/Library/Caches/Shutta/look-<hash>; the source is copied out of app.asar first. */
function lookTool() {
  tool ??= (async () => {
    const src = await readFile(source, "utf8");
    const hash = createHash("sha1").update(src).digest("hex").slice(0, 12);
    const dir = path.join(os.homedir(), "Library", "Caches", "Shutta");
    const bin = path.join(dir, `look-${hash}`);
    if (await stat(bin).catch(() => null)) return bin;
    await mkdir(dir, { recursive: true });
    const copy = path.join(dir, `look-${hash}.swift`);
    await writeFile(copy, src);
    const tmp = `${bin}.${process.pid}.tmp`;
    await exec("/usr/bin/xcrun", ["swiftc", "-O", "-suppress-warnings", copy, "-o", tmp]);
    await rename(tmp, bin);
    await rm(copy, { force: true });
    return bin;
  })().catch((e) => {
    tool = null;
    throw e;
  });
  return tool;
}

/** A few words for what `full` (a picture or a film, at `t` seconds) shows, best first. [] when it cannot tell. */
export async function lookAt(full, t) {
  const s = await stat(full).catch(() => null);
  if (!s?.isFile()) return [];
  const key = `${full}@${t ?? ""}:${s.mtimeMs}`;
  if (seen.has(key)) return seen.get(key);
  const small = (await thumb(full, 480, Number.isFinite(t) ? t : undefined)) ?? full;
  const out = await exec(await lookTool(), [small]);
  const labels = out
    .split("\n")
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter((x) => x && typeof x.w === "string");
  const words = [];
  for (const { w, c } of labels) {
    if (c < 0.15 || VAGUE.has(w)) continue;
    const word = w.replace(/_/g, " ");
    // "sunglasses" after "eyeglasses", "blue sky" after "sky": keep the one that says more
    const i = words.findIndex((x) => word.includes(x) || x.includes(word));
    if (i >= 0) {
      if (word.length > words[i].length) words[i] = word;
      continue;
    }
    words.push(word);
    if (words.length >= 3) break;
  }
  const people = labels.find((x) => x.w === "people" && x.c > 0.3);
  if (people && words.length < 3) words.push("person");
  seen.set(key, words);
  return words;
}
