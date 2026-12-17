#!/usr/bin/env node
// Bring the testers' feedback home: everything in the Cloudflare inbox (backend/feedback-worker) into
// ~/Library/Application Support/Film Board/feedback/inbox/ (<id>.json plus its pictures), new items only.
// Then `node scripts/triage-feedback.mjs` sorts them with Claude into feedback-report.md.
//
//   node scripts/pull-feedback.mjs

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const url = JSON.parse(readFileSync(path.join(here, "..", "electron", "feedback-endpoint.json"), "utf8")).url.replace(/\/$/, "");
const key = execFileSync("security", ["find-generic-password", "-s", "Shutta Feedback Admin", "-w"]).toString().trim();
const dir = path.join(process.env.SHUTTA_FEEDBACK_DIR ?? path.join(os.homedir(), "Library", "Application Support", "Film Board", "feedback"), "inbox");
await mkdir(dir, { recursive: true });
const auth = { authorization: `Bearer ${key}` };
const r = await fetch(`${url}/items`, { headers: auth });
if (!r.ok) throw new Error(`The inbox answered ${r.status}`);
const { items } = await r.json();
let fresh = 0;
for (const it of items) {
  const file = path.join(dir, `${it.id}.json`);
  if (existsSync(file)) continue;
  for (const name of it.files ?? []) {
    const f = await fetch(`${url}/file/${it.id}/${name}`, { headers: auth });
    if (f.ok) await writeFile(path.join(dir, name), Buffer.from(await f.arrayBuffer()));
  }
  await writeFile(file, JSON.stringify({ ...it, screenshot: (it.files ?? []).includes(`${it.id}.png`), images: (it.files ?? []).filter((n) => n !== `${it.id}.png`) }, null, 2));
  fresh++;
  console.log(`${it.created_at}  ${it.text.split("\n")[0].slice(0, 90)}${it.files?.length ? `  (${it.files.length} picture${it.files.length > 1 ? "s" : ""})` : ""}`);
}
console.log(`${fresh} new, ${items.length} in all. Folder: ${dir}`);
