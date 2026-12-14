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
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Where feedback goes (put the URL between the quotes for a build). Empty: keep it on this Mac. */
export const FEEDBACK_URL = process.env.SHUTTA_FEEDBACK_URL ?? "";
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

/** Send one saved item. Throws when it did not arrive. */
async function deliver(item, png) {
  const headers = { "Content-Type": "application/json" };
  if (FEEDBACK_KEY) Object.assign(headers, { apikey: FEEDBACK_KEY, Authorization: `Bearer ${FEEDBACK_KEY}` });
  let shot = null;
  if (png && isSupabase(FEEDBACK_URL)) {
    // Upload first; the row then points at it. A shot that is already there (a retry) is fine.
    const at = `${item.id}.png`;
    const up = await fetch(new URL(`/storage/v1/object/${SHOT_BUCKET}/${at}`, FEEDBACK_URL), {
      method: "POST",
      headers: { ...headers, "Content-Type": "image/png", "x-upsert": "false" },
      body: png,
      signal: AbortSignal.timeout(30000),
    });
    const again = !up.ok && /duplicate|already exists/i.test(await up.text().catch(() => ""));
    if (up.ok || up.status === 409 || again) shot = `${SHOT_BUCKET}/${at}`;
  }
  const row = { id: item.id, created_at: item.created_at, text: item.text, email: item.email, app_version: item.app_version, os: item.os, plan: item.plan, board: item.board, screenshot: shot };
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
        const shotFile = path.join(outbox, `${item.id}.png`);
        const png = existsSync(shotFile) ? await readFile(shotFile) : null;
        await deliver(item, png);
        await mkdir(sent, { recursive: true });
        await rename(path.join(outbox, f), path.join(sent, f));
        if (png) await rename(shotFile, path.join(sent, `${item.id}.png`));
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
 * Save one item and try to send it. `input`: { text, email?, screenshot?: boolean, board?: name (only when ticked) }.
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
  };
  const outbox = path.join(await home(), "outbox");
  await mkdir(outbox, { recursive: true });
  if (input?.screenshot) {
    const png = await screenshot().catch(() => null);
    if (png) {
      await writeFile(path.join(outbox, `${item.id}.png`), png);
      item.screenshot = true;
    }
  }
  // temp file + rename, like the boards: the outbox never holds half an item
  const file = path.join(outbox, `${item.id}.json`);
  await writeFile(`${file}.tmp`, JSON.stringify(item, null, 2));
  await rename(`${file}.tmp`, file);
  // a send already under way may have listed the outbox before this item: go again after it
  void (flushing ?? Promise.resolve()).then(() => flushOutbox()).catch(() => {});
  return { id: item.id, sent: FEEDBACK_URL ? "queued" : "local" };
}
