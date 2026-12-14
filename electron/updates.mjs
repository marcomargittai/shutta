// Is there a newer Shutta? Reads https://shutta.marcomargittai.com/latest.json ({ version, url, notes }) at start and every 6 hours
// and compares it to this app's version. Only a notice: the user downloads the new version from `url` themselves
// (updating by itself needs a signed app, which comes later).

const FEED = "https://shutta.marcomargittai.com/latest.json";
const EVERY = 6 * 60 * 60 * 1000;

let latest = null; // { version, url, notes }
let timer = null;

async function current() {
  try {
    const { app } = await import("electron");
    return app.getVersion();
  } catch {
    return "0.0.0";
  }
}

/** 1 when a is newer than b, -1 when older, 0 when the same (plain x.y.z; anything after - or + is ignored). */
export function compare(a, b) {
  const parts = (v) => String(v).replace(/^v/, "").split(/[-+]/)[0].split(".").map((n) => Number(n) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

async function check() {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    const res = await fetch(FEED, { signal: ctl.signal, headers: { accept: "application/json" }, cache: "no-store" });
    clearTimeout(t);
    if (!res.ok) return;
    const j = await res.json();
    // Only links on Shutta's own site open from the app (see openUrl in main.mjs).
    if (typeof j?.version !== "string" || typeof j?.url !== "string" || !/^https:\/\/shutta\.marcomargittai\.com\//.test(j.url)) return;
    latest = { version: j.version.slice(0, 40), url: j.url, notes: typeof j.notes === "string" ? j.notes.slice(0, 2000) : "" };
  } catch {
    // offline: keep what we knew
  }
}

/** { current, update: { version, url, notes } | null }: update only when the site has a newer version. */
export async function update() {
  const now = await current();
  return { current: now, update: latest && compare(latest.version, now) > 0 ? latest : null };
}

export function startUpdates() {
  if (timer) return;
  setTimeout(() => void check(), 8000).unref?.();
  timer = setInterval(() => void check(), EVERY);
  timer.unref?.();
}
