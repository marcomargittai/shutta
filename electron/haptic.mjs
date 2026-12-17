// Trackpad ticks for the picture editor's sliders (round 6): electron/haptic.swift, compiled once with swiftc into
// ~/Library/Caches/Shutta (cached by the hash of its source, like lift.swift), started once and fed one word per line.
// POST /api/haptic { pattern: "alignment" | "level" | "generic" }. Without the Swift tools it quietly does nothing.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const source = path.join(path.dirname(fileURLToPath(import.meta.url)), "haptic.swift");
let helper = null; // Promise<ChildProcess | null>

function compile(src, bin) {
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/xcrun", ["swiftc", "-O", "-suppress-warnings", src, "-o", bin], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (c) => (err += c));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split("\n").pop() || "swiftc failed"))));
  });
}

function start() {
  helper ??= (async () => {
    if (process.platform !== "darwin") return null;
    const src = await readFile(source, "utf8");
    const hash = createHash("sha1").update(src).digest("hex").slice(0, 12);
    const dir = path.join(os.homedir(), "Library", "Caches", "Shutta");
    const bin = path.join(dir, `haptic-${hash}`);
    if (!(await stat(bin).catch(() => null))) {
      await mkdir(dir, { recursive: true });
      const copy = path.join(dir, `haptic-${hash}.swift`);
      await writeFile(copy, src);
      await compile(copy, bin);
    }
    const child = spawn(bin, [], { stdio: ["pipe", "ignore", "ignore"] });
    child.on("exit", () => (helper = null));
    child.on("error", () => (helper = null));
    child.stdin.on("error", () => {});
    return child;
  })().catch(() => null);
  return helper;
}

/** One tick. Resolves true when the helper took it (macOS decides whether the trackpad plays it). */
export async function haptic(pattern) {
  const p = ["alignment", "level", "generic"].includes(pattern) ? pattern : "generic";
  const child = await start();
  if (!child?.stdin?.writable) return false;
  child.stdin.write(`${p}\n`);
  return true;
}

export function stopHaptics() {
  void helper?.then((c) => c?.kill());
  helper = null;
}
