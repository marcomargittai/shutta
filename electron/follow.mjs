// Follows every picture and clip being made, on every board, in the app's background process. It does not depend
// on a window: change page, switch project or close the window, and the takes still finish and land on the board.
// Images are asked about every 2.5 s, video every 10 s. Finished files are downloaded (generate.mjs) and written
// into the board file (read, change, write a temp file, rename), which open windows pick up like any other change.

import { execFile } from "node:child_process";
import { readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { toolEnv } from "./tools.mjs";
import { status as takeStatus } from "./generate.mjs";

/** Width and height of a finished image or clip (ffprobe), or null. */
function size(file) {
  return new Promise((resolve) => {
    execFile("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file], { env: toolEnv(), timeout: 15000 }, (err, out) => {
      if (err) return resolve(null);
      try {
        const s = JSON.parse(out).streams?.[0];
        resolve(s?.width && s?.height ? { w: s.width, h: s.height } : null);
      } catch {
        resolve(null);
      }
    });
  });
}

/** Everything still being made on one board: [{ kind, id }]. */
function running(board, tick) {
  const out = [];
  const due = (job) => job?.id && (job.kind === "image" || tick % 4 === 0);
  for (const n of board.nodes ?? []) {
    for (const v of n.versions ?? []) if (v.status === "running" && due(v.job)) out.push({ kind: v.job.kind, id: v.job.id });
    if ((n.status === "running" || n.status === "queued") && due(n.job)) out.push({ kind: n.job.kind, id: n.job.id });
  }
  return out;
}

/** The board with these finished takes filled in. Same rules as the window used to apply. */
function fill(board, done, sizes) {
  const byId = new Map(done.map((x) => [x.id, x]));
  let changed = false;
  const clips = []; // clips that just got their first file: { id, from: the still they were made from }
  board.nodes = board.nodes.map((n) => {
    if (n.versions?.some((v) => byId.has(v.job?.id))) {
      changed = true;
      const versions = n.versions.map((v) => {
        const x = v.status === "running" ? byId.get(v.job?.id) : undefined;
        if (!x) return v;
        if (x.status === "error") {
          const { job: _j, ...rest } = v;
          return { ...rest, status: "error", error: x.error ?? "This version failed." };
        }
        const s = sizes.get(x.id);
        return { src: x.src, generation: x.id, ...(v.prompt ? { prompt: v.prompt } : {}), ...(s ? { w: s.w, h: s.h } : {}) };
      });
      // The version on screen follows: if nothing is showing yet, show the first that finished.
      let shown = n.shown ?? 0;
      if (!versions[shown]?.src && !n.src) {
        const first = versions.findIndex((v) => v.src);
        if (first >= 0) shown = first;
      }
      const cur = versions[shown];
      if (n.type === "video" && !n.src && cur?.src && n.made?.refs?.[0]) clips.push({ id: n.id, from: n.made.refs[0] });
      return { ...n, versions, shown, ...(cur?.src ? { src: cur.src, generation: cur.generation, ...(cur.w && cur.h ? { h: Math.round((n.w * cur.h) / cur.w) } : {}) } : {}) };
    }
    const x = n.job?.id && (n.status === "running" || n.status === "queued") ? byId.get(n.job.id) : undefined;
    if (!x) return n;
    changed = true;
    const { job: _job, status: _status, error: _error, ...rest } = n;
    if (x.status === "error") return { ...rest, status: "error", error: x.error ?? "The take failed." };
    const s = sizes.get(x.id);
    return { ...rest, src: x.src, generation: x.id, h: s ? Math.round((n.w * s.h) / s.w) : n.h };
  });
  // A block whose pick is a still now plays the clip made from that still (Make clips), starting at its beginning.
  if (clips.length) {
    const from = new Map(clips.map((c) => [c.from, c.id]));
    board.nodes = board.nodes.map((b) => (b.type === "section" && b.beat && b.pick && from.has(b.pick) ? { ...b, pick: from.get(b.pick), at: 0 } : b));
  }
  return changed;
}

export function followTakes(data) {
  const dir = path.join(data, "boards");
  let tick = 0;
  let busy = false;
  const round = async () => {
    if (busy) return;
    busy = true;
    tick++;
    try {
      const files = (await readdir(dir)).filter((f) => /^[\w-]+\.json$/.test(f));
      for (const f of files) {
        const file = path.join(dir, f);
        const id = f.replace(/\.json$/, "");
        let board;
        try {
          board = JSON.parse(await readFile(file, "utf8"));
        } catch {
          continue;
        }
        const list = running(board, tick);
        if (!list.length) continue;
        const results = await Promise.all(list.slice(0, 40).map(({ kind, id: job }) => takeStatus(data, id, kind, job.replace(/[^\w-]+/g, "")).catch(() => null)));
        const done = results.filter((x) => x && (x.status === "completed" || x.status === "error"));
        if (!done.length) continue;
        const sizes = new Map();
        for (const x of done) if (x.src) sizes.set(x.id, await size(path.join(data, x.src)));
        // Read again right before writing, so a save made meanwhile is kept; if the file changes while we write,
        // try again next round (the takes are still finished then, and the files already downloaded).
        for (let attempt = 0; attempt < 3; attempt++) {
          const before = (await stat(file)).mtimeMs;
          const fresh = JSON.parse(await readFile(file, "utf8"));
          if (!fill(fresh, done, sizes)) break;
          const tmp = `${file}.follow.${process.pid}.tmp`;
          await writeFile(tmp, `${JSON.stringify(fresh, null, 2)}\n`);
          if ((await stat(file)).mtimeMs !== before) continue;
          await rename(tmp, file);
          break;
        }
        await rm(`${file}.follow.${process.pid}.tmp`, { force: true });
      }
    } catch (err) {
      console.error("following takes:", err);
    }
    busy = false;
  };
  const timer = setInterval(() => void round(), 2500);
  return () => clearInterval(timer);
}
