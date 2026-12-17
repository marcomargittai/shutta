// Feedback from inside the app: a few words, optionally a screenshot of the window, optionally an email.
//
// Every item is saved first to <userData>/feedback/outbox/<id>.json (and <id>.png for a screenshot), then sent to
// FEEDBACK_URL. A sent item moves to feedback/sent/. Anything that could not be sent (offline, server down) stays in
// the outbox and goes on the next start. An empty FEEDBACK_URL keeps everything on this Mac (scripts/triage-feedback.mjs
// reads the outbox then).
//
// FEEDBACK_URL is the Supabase REST insert endpoint of the `feedback` table, e.g.
//   https://<project>.supabase.co/rest/v1/feedback
// and FEEDBACK_KEY that project's anon (public) key. Shipping the anon key in the app is safe: the table's row level
// security lets the anon role INSERT a few columns and nothing else (no reads, no updates, no deletes), and the
// screenshot bucket only takes uploads. See backend/feedback/README.md.
// Never board content: only what the user typed, the app and macOS version, the plan, and the board's name when ticked.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Where feedback goes (put the URL between the quotes for a build). Empty: keep it on this Mac. */
/** The Cloudflare Worker's address, written by backend/feedback-worker/deploy.sh (absent until it is deployed). */
function shipped() {
  try {
    return JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "feedback-endpoint.json"), "utf8")).url ?? "";
  } catch {
    return "";
  }
}
export const FEEDBACK_URL = process.env.SHUTTA_FEEDBACK_URL ?? shipped();
/** The anon key that goes with a Supabase FEEDBACK_URL (insert only, see above; between the quotes too). */
export const FEEDBACK_KEY = process.env.SHUTTA_FEEDBACK_KEY ?? "";
/** The storage bucket screenshots go to (Supabase only). */
const SHOT_BUCKET = "feedback-shots";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Electron's app and windows, when this runs inside Electron (it does, from main.mjs); null in plain Node. */
async function electron() {
  try {
    const e = await import("electron");
    return e.app ? e : null;
  } catch {
    return null;
  }
}

async function home() {
  const e = await electron();
  const base = e ? e.app.getPath("userData") : path.join(os.homedir(), "Library", "Application Support", "Film Board");
  return path.join(base, "feedback");
}

async function appVersion() {
  const e = await electron();
  if (e) return e.app.getVersion();
  try {
    return JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).version ?? "";
  } catch {
    return "";
  }
}

function macVersion() {
  // Electron knows the marketing version (15.1); plain Node only the Darwin kernel.
  const v = typeof process.getSystemVersion === "function" ? process.getSystemVersion() : null;
  return v ? `macOS ${v}` : `Darwin ${os.release()}`;
}

/** A PNG of the app's window as it is now (the feedback pop hides itself first). Null when there is no window. */
async function screenshot() {
  const e = await electron();
  const win = e?.BrowserWindow.getFocusedWindow() ?? e?.BrowserWindow.getAllWindows()[0];
  if (!win) return null;
  const img = await win.webContents.capturePage();
  return img.isEmpty() ? null : img.toPNG();
}

const isSupabase = (u) => /\/rest\/v1\//.test(u);

const MIME = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** Decode the pictures the user added: data URLs of PNG, JPEG, WebP or GIF, at most 6, each at most ~8 MB. */
function decodeImages(list) {
  const out = [];
  for (const u of Array.isArray(list) ? list.slice(0, MAX_IMAGES) : []) {
    const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(typeof u === "string" ? u : "");
    if (!m) throw Object.assign(new Error("Only PNG, JPEG, WebP or GIF pictures."), { status: 400 });
    const buf = Buffer.from(m[2], "base64");
    if (buf.length > MAX_IMAGE_BYTES) throw Object.assign(new Error("A picture is too big (8 MB at most)."), { status: 400 });
    out.push({ ext: m[1] === "jpeg" ? "jpg" : m[1], buf });
  }
  return out;
}

/** Send one saved item. `files`: [{ name, buf }] pictures next to it. Throws when it did not arrive. */
async function deliver(item, files) {
  const headers = { "Content-Type": "application/json" };
  if (FEEDBACK_KEY) Object.assign(headers, { apikey: FEEDBACK_KEY, Authorization: `Bearer ${FEEDBACK_KEY}` });
  const up = async ({ name, buf }) => {
    // Upload first; the row then points at it. A file that is already there (a retry) is fine.
    const res = await fetch(new URL(`/storage/v1/object/${SHOT_BUCKET}/${name}`, FEEDBACK_URL), {
      method: "POST",
      headers: { ...headers, "Content-Type": MIME[name.split(".").pop()] ?? "application/octet-stream", "x-upsert": "false" },
      body: buf,
      signal: AbortSignal.timeout(60000),
    });
    const again = !res.ok && /duplicate|already exists/i.test(await res.text().catch(() => ""));
    return res.ok || res.status === 409 || again ? `${SHOT_BUCKET}/${name}` : null;
  };
  let shot = null;
  const images = [];
  if (isSupabase(FEEDBACK_URL)) {
    for (const f of files) {
      const at = await up(f).catch(() => null);
      if (!at) continue;
      if (f.name === `${item.id}.png`) shot = at;
      else images.push(at);
    }
  }
  const row = { id: item.id, created_at: item.created_at, text: item.text, email: item.email, app_version: item.app_version, os: item.os, plan: item.plan, board: item.board, screenshot: shot, images };
  if (!isSupabase(FEEDBACK_URL)) {
    // the Cloudflare Worker (backend/feedback-worker): one post, pictures inside it
    const res = await fetch(FEEDBACK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-shutta": "shutta" },
      body: JSON.stringify({ ...row, screenshot: undefined, images: undefined, files: files.map((f) => ({ name: f.name, type: MIME[f.name.split(".").pop()] ?? "image/png", data: f.buf.toString("base64") })) }),
      signal: AbortSignal.timeout(90000),
    });
    if (!res.ok) throw new Error(`Feedback server answered ${res.status}`);
    return;
  }
  const res = await fetch(FEEDBACK_URL, {
    method: "POST",
    headers: { ...headers, ...(isSupabase(FEEDBACK_URL) ? { Prefer: "return=minimal" } : {}) },
    body: JSON.stringify(row),
    signal: AbortSignal.timeout(20000),
  });
  // 409: the row is already there (an earlier try arrived but its answer did not).
  if (!res.ok && res.status !== 409) throw new Error(`Feedback server answered ${res.status}`);
}

let flushing = null;

/** Send everything waiting in the outbox. Runs at start and after each new item; one run at a time. */
export function flushOutbox() {
  if (!FEEDBACK_URL) return Promise.resolve();
  flushing ??= (async () => {
    const dir = await home();
    const outbox = path.join(dir, "outbox");
    const sent = path.join(dir, "sent");
    const files = (await readdir(outbox).catch(() => [])).filter((f) => f.endsWith(".json")).sort();
    for (const f of files) {
      try {
        const item = JSON.parse(await readFile(path.join(outbox, f), "utf8"));
        const names = [...(item.screenshot ? [`${item.id}.png`] : []), ...(Array.isArray(item.images) ? item.images : [])].filter((n) => existsSync(path.join(outbox, n)));
        const files = [];
        for (const name of names) files.push({ name, buf: await readFile(path.join(outbox, name)) });
        await deliver(item, files);
        await mkdir(sent, { recursive: true });
        for (const name of names) await rename(path.join(outbox, name), path.join(sent, name));
        await rename(path.join(outbox, f), path.join(sent, f));
      } catch (err) {
        console.error("Feedback not sent yet:", err?.message ?? err);
        break; // offline or down: the rest waits for the next start
      }
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/**
 * Save one item and try to send it. `input`: { text, email?, screenshot?: boolean, images?: data URLs (max 6), board?: name (only when ticked) }.
 * `plan`: the plan name when the app knows one. Answers { id, sent: "queued" | "local" }.
 */
export async function addFeedback(input, { plan } = {}) {
  const text = String(input?.text ?? "").trim().slice(0, 5000);
  if (!text) throw Object.assign(new Error("Say something first."), { status: 400 });
  const email = String(input?.email ?? "").trim().slice(0, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Object.assign(new Error("That email does not look right."), { status: 400 });
  const item = {
    id: randomUUID(),
    created_at: new Date().toISOString(),
    text,
    email: email || null,
    app_version: await appVersion(),
    os: macVersion(),
    plan: typeof plan === "string" && plan ? plan.slice(0, 60) : null,
    board: typeof input?.board === "string" && input.board ? input.board.slice(0, 120) : null,
    screenshot: false,
    images: [],
  };
  const pics = decodeImages(input?.images);
  const outbox = path.join(await home(), "outbox");
  await mkdir(outbox, { recursive: true });
  if (input?.screenshot) {
    const png = await screenshot().catch(() => null);
    if (png) {
      await writeFile(path.join(outbox, `${item.id}.png`), png);
      item.screenshot = true;
    }
  }
  for (const [n, p] of pics.entries()) {
    const name = `${item.id}-${n + 1}.${p.ext}`;
    await writeFile(path.join(outbox, name), p.buf);
    item.images.push(name);
  }
  // temp file + rename, like the boards: the outbox never holds half an item
  const file = path.join(outbox, `${item.id}.json`);
  await writeFile(`${file}.tmp`, JSON.stringify(item, null, 2));
  await rename(`${file}.tmp`, file);
  // a send already under way may have listed the outbox before this item: go again after it
  void (flushing ?? Promise.resolve()).then(() => flushOutbox()).catch(() => {});
  return { id: item.id, sent: FEEDBACK_URL ? "queued" : "local" };
}

/** What is waiting or sent on this Mac, newest first: { id, created_at, text, images, sent }. For triage by hand. */
export async function listFeedback() {
  const dir = await home();
  const out = [];
  for (const [sub, sent] of [["outbox", false], ["sent", true]]) {
    for (const f of (await readdir(path.join(dir, sub)).catch(() => [])).filter((n) => n.endsWith(".json"))) {
      try {
        const it = JSON.parse(await readFile(path.join(dir, sub, f), "utf8"));
        out.push({ id: it.id, created_at: it.created_at, text: it.text, images: (it.images?.length ?? 0) + (it.screenshot ? 1 : 0), sent });
      } catch {}
    }
  }
  return out.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}
