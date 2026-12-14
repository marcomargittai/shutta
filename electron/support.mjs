// Shutta is free and open source. This keeps the small state behind the quiet "support it" card
// (src/Support.tsx): when this Mac first started Shutta, when the card was last shown, whether the user said never,
// and how many pictures and clips were made. Lives in <userData>/support.json; this Mac only, never guests.
// The card's rules (3 days after first start, once in 21 days, once per session, only after something worked) are
// in src/Support.tsx; the server only answers the facts.

import { readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";

export const DONATE_URL = "https://shutta.marcomargittai.com/support";

const DAY = 24 * 60 * 60 * 1000;
let state = null;

async function file() {
  const { app } = await import("electron");
  return path.join(app.getPath("userData"), "support.json");
}

async function load() {
  if (state) return state;
  try {
    state = JSON.parse(await readFile(await file(), "utf8"));
  } catch {
    state = null;
  }
  if (!state || typeof state !== "object") state = {};
  if (!state.first) {
    state.first = Date.now();
    await save();
  }
  return state;
}

async function save() {
  const f = await file();
  const tmp = `${f}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2));
  await rename(tmp, f);
}

const view = (s) => ({ url: DONATE_URL, days: Math.floor((Date.now() - s.first) / DAY), sinceShown: s.shown ? Math.floor((Date.now() - s.shown) / DAY) : null, never: !!s.never, made: s.made ?? 0 });

/** { url, days (since first start), sinceShown (days, or null), never, made }. */
export async function supportState() {
  return view(await load());
}

/** Change it: { shown: true } (the card was shown now), { never: true }, { event: "made" } (one more made picture or clip). */
export async function supportUpdate(body = {}) {
  const s = await load();
  if (body.shown) s.shown = Date.now();
  if (body.never) s.never = true;
  if (body.event === "made") s.made = (s.made ?? 0) + 1;
  await save();
  return view(s);
}
