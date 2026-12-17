// "More like this" by the picture itself, when the service has no search by picture (round 7, R1).
//
// Neither Cosmos nor Pinterest offers a public search by an uploaded picture (Cosmos's visual search lives only in its
// own web app; Pinterest's API v5 has no visual search), so the candidates come from words (the shot's facts, else
// Apple Vision's labels, electron/look.mjs) and are put in order here by how alike they look: Apple Vision's image
// feature print of the picture and of each candidate's small thumbnail (electron/likeness.swift, compiled once with
// swiftc like look.swift), on this Mac. The picture itself never leaves the Mac; the thumbnails are fetched from the
// services' own image hosts only, and kept in ~/Library/Caches/Shutta/likeness/.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { thumb } from "./thumbs.mjs";

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "likeness.swift");
const CACHE = path.join(os.homedir(), "Library", "Caches", "Shutta");
/** Only the services' image hosts: this never fetches a page or an address a request made up. */
const HOSTS = /(^|\.)(cdn\.cosmos\.so|pinimg\.com)$/i;
let tool = null;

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

function likenessTool() {
  tool ??= (async () => {
    const src = await readFile(source, "utf8");
    const hash = createHash("sha1").update(src).digest("hex").slice(0, 12);
    const bin = path.join(CACHE, `likeness-${hash}`);
    if (await stat(bin).catch(() => null)) return bin;
    await mkdir(CACHE, { recursive: true });
    const copy = path.join(CACHE, `likeness-${hash}.swift`);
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

/** A candidate's thumbnail on disk (fetched once, small); null when it cannot be had. */
async function fetched(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !HOSTS.test(u.hostname)) return null;
  // small is enough for a feature print, and quicker
  if (u.hostname === "cdn.cosmos.so") u.searchParams.set("w", "240");
  const file = path.join(CACHE, "likeness", createHash("sha1").update(u.toString()).digest("hex").slice(0, 20));
  if (await stat(file).catch(() => null)) return file;
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 8_000_000) return null;
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, buf);
    await rename(tmp, file);
    return file;
  } catch {
    return null;
  }
}

/** Run `fn` over `xs`, `n` at a time. */
async function pool(xs, n, fn) {
  const out = new Array(xs.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (i < xs.length) {
        const k = i++;
        out[k] = await fn(xs[k]);
      }
    }),
  );
  return out;
}

/**
 * How far each of `urls` looks from the picture `full` (a film's frame at `t`): `[{ url, d }]` in the order given, d
 * null when a candidate could not be read. Smaller is more alike (Vision's feature print distance, about 0 to 2).
 */
export async function likeness(full, t, urls) {
  const s = await stat(full).catch(() => null);
  if (!s?.isFile()) throw new Error("no picture");
  const list = [...new Set(urls.filter((x) => typeof x === "string"))].slice(0, 160);
  const mine = (await thumb(full, 480, Number.isFinite(t) ? t : undefined)) ?? full;
  const files = await pool(list, 8, fetched);
  const have = list.map((url, i) => ({ url, file: files[i] })).filter((x) => x.file);
  const d = new Map();
  if (have.length) {
    const out = await exec(await likenessTool(), [mine, ...have.map((x) => x.file)]);
    for (const l of out.split("\n")) {
      try {
        const o = JSON.parse(l);
        if (Number.isFinite(o.d) && have[o.i]) d.set(have[o.i].url, o.d);
      } catch {
        // a blank line
      }
    }
  }
  return list.map((url) => ({ url, d: d.get(url) ?? null }));
}
