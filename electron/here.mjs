// Is a film's footage on this Mac, or has iCloud taken it off (~/Documents syncs, with optimized storage)? A file that is
// only in iCloud has a size but no blocks on disk; reading it brings it back, and whoever reads waits meanwhile. here()
// says what is away and, with bring, starts it coming back: three at a time, each read by a process of its own so a slow
// download never holds up the app's own file reads (electron/threads.mjs).
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";

const AT_ONCE = 3;
const queue = [];
const busy = new Map(); // file -> size
/** How fast it comes back (bytes a second), from what came since `began`; the last pace holds until there is a new one. */
let came = 0,
  began = 0,
  pace = 0;

const away = (s) => s.isFile() && s.size > 0 && s.blocks === 0;

function next() {
  while (busy.size < AT_ONCE && queue.length) {
    const { file, size } = queue.shift();
    if (busy.has(file)) continue;
    if (!busy.size) (began = Date.now()), (came = 0);
    busy.set(file, size);
    const p = spawn("/bin/cat", [file], { stdio: ["ignore", "ignore", "ignore"] });
    let over = false;
    const done = (ok) => {
      if (over) return;
      over = true;
      busy.delete(file);
      if (ok) {
        came += size;
        pace = came / Math.max(0.5, (Date.now() - began) / 1000);
      }
      next();
    };
    p.on("error", () => done(false));
    p.on("close", (code) => done(code === 0));
  }
}

export async function here(files, bring = false) {
  const out = { files: 0, bytes: 0, away: 0, awayBytes: 0, left: null };
  for (const file of new Set(files)) {
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) continue;
    out.files++;
    out.bytes += s.size;
    if (!away(s)) continue;
    out.away++;
    out.awayBytes += s.size;
    if (bring && !busy.has(file) && !queue.some((q) => q.file === file)) queue.push({ file, size: s.size });
  }
  if (bring) next();
  // how long the rest takes, from how fast the last ones came (nothing until one has)
  if (out.away && pace > 0) out.left = Math.ceil(out.awayBytes / pace);
  return out;
}
