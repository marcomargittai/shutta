// Shutta's plans: Free (everything works, one project) and Pro (unlimited projects, inviting people in), sold as a
// subscription through Lemon Squeezy. The app only talks to Lemon Squeezy's public License API (no secret key in
// the app): a pasted key is activated for this Mac (instance_name = the Mac's name), then checked at start and once
// a day. A subscription that lapses makes Lemon Squeezy report the key inactive or expired, and the app falls back
// to Free. Offline, the last good check counts for up to 14 days. The key and this Mac's instance id live in
// <userData>/license.json (mode 0600). Nothing here ever locks anyone out of a project they already have.

import { readFile, writeFile, rename } from "node:fs/promises";
import { hostname } from "node:os";
import path from "node:path";

/**
 * The paywall is off: Shutta is free and open source (AGPL-3.0), so everyone is Pro, nothing calls Lemon Squeezy and
 * the server never answers 402. The code below stays for a later paid plan: SHUTTA_LICENSING=1 turns it back on.
 */
export const LICENSING = process.env.SHUTTA_LICENSING === "1";

/** Optional: only keys from this store and product count. Empty means skip the check. */
export const LS_STORE_ID = "";
export const LS_PRODUCT_ID = "";

const API = "https://api.lemonsqueezy.com/v1/licenses";
const DAY = 24 * 60 * 60 * 1000;
const GRACE = 14 * DAY;

/** { key, instance, email?, name?, renews?, ok?: last time Lemon Squeezy said valid, checked?, error? } */
let saved = null;
let loaded = null;
let timer = null;

async function file() {
  const { app } = await import("electron");
  return path.join(app.getPath("userData"), "license.json");
}

async function macName() {
  try {
    const { execFile } = await import("node:child_process");
    const name = await new Promise((resolve) => execFile("/usr/sbin/scutil", ["--get", "ComputerName"], { timeout: 3000 }, (err, out) => resolve(err ? "" : String(out).trim())));
    if (name) return name;
  } catch {}
  return hostname().replace(/\.local$/, "") || "Mac";
}

function load() {
  loaded ??= (async () => {
    try {
      saved = JSON.parse(await readFile(await file(), "utf8"));
      if (!saved?.key) saved = null;
    } catch {
      saved = null;
    }
  })();
  return loaded;
}

async function save() {
  const f = await file();
  if (!saved) {
    const { rm } = await import("node:fs/promises");
    await rm(f, { force: true });
    return;
  }
  const tmp = `${f}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(saved, null, 2), { mode: 0o600 });
  await rename(tmp, f);
}

/** One License API call. Answers the JSON, or throws { offline: true } when Lemon Squeezy cannot be reached. */
async function call(what, fields) {
  if (!LICENSING) throw Object.assign(new Error("Licensing is off."), { offline: true });
  let res;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15000);
    res = await fetch(`${API}/${what}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
      signal: ctl.signal,
    });
    clearTimeout(t);
  } catch {
    throw Object.assign(new Error("Could not reach Lemon Squeezy. Check the internet connection."), { offline: true });
  }
  // Too many requests or trouble on their side: the same as offline, the last good result stands.
  if (res.status === 429 || res.status >= 500) throw Object.assign(new Error("Lemon Squeezy did not answer. Try again in a moment."), { offline: true });
  return res.json().catch(() => ({ error: "Lemon Squeezy sent an answer the app could not read." }));
}

/** Is this key one of ours, and live? An error sentence when not, else null. */
function problem(r) {
  const status = r?.license_key?.status;
  if (status === "expired") return "The subscription has ended. Renew it to get Pro back.";
  if (status === "disabled") return "This license key was turned off.";
  if (status && status !== "active") return "This license key is not active.";
  if (LS_STORE_ID && String(r?.meta?.store_id ?? "") !== String(LS_STORE_ID)) return "This key is not a Shutta key.";
  if (LS_PRODUCT_ID && String(r?.meta?.product_id ?? "") !== String(LS_PRODUCT_ID)) return "This key is not for Shutta Pro.";
  return null;
}

/** Lemon Squeezy's own error, in the app's words where it is a common one. */
const said = (e, fallback) => (!e ? fallback : /license_key not found/i.test(e) ? "Lemon Squeezy does not know this key. Check it was pasted whole." : /activation limit/i.test(e) ? "This key is in use on as many Macs as it allows. Remove it from another Mac first." : String(e));

const facts = (r) => ({
  email: r?.meta?.customer_email || undefined,
  name: r?.meta?.variant_name || r?.meta?.product_name || undefined,
  renews: r?.license_key?.expires_at || undefined,
});

/** Ask Lemon Squeezy whether the saved key still holds. Offline: the last good answer stands (see plan()). */
export async function validate() {
  if (!LICENSING) return plan();
  await load();
  if (!saved) return plan();
  const key = saved.key;
  try {
    const r = await call("validate", { license_key: key, instance_id: saved.instance });
    if (saved?.key !== key) return plan(); // removed or replaced meanwhile
    const bad = r.valid ? problem(r) : problem(r) ?? said(r.error, "This license key is not valid.");
    saved = { ...saved, ...facts(r), checked: Date.now(), ...(bad ? { ok: undefined, error: bad } : { ok: Date.now(), error: undefined }) };
  } catch (err) {
    if (!err.offline) throw err;
    saved = { ...saved, error: undefined };
  }
  await save();
  return plan();
}

/** Paste a key: activate it for this Mac. */
export async function activate(key) {
  if (!LICENSING) return plan();
  await load();
  key = String(key ?? "").trim();
  if (!/^[\w-]{8,}$/.test(key)) return { ...(await plan()), error: "That does not look like a license key." };
  if (saved?.key === key && saved.instance) return validate();
  let r;
  try {
    r = await call("activate", { license_key: key, instance_name: await macName() });
  } catch (err) {
    return { ...(await plan()), error: err.message };
  }
  const bad = r.activated ? problem(r) : problem(r) ?? said(r.error, "Lemon Squeezy did not accept that key.");
  if (!r.activated) return { ...(await plan()), error: bad };
  if (bad) {
    // Activated but not ours: give the seat back.
    await call("deactivate", { license_key: key, instance_id: r.instance?.id }).catch(() => {});
    return { ...(await plan()), error: bad };
  }
  // A different key was here: free its seat first.
  if (saved && saved.key !== key && saved.instance) await call("deactivate", { license_key: saved.key, instance_id: saved.instance }).catch(() => {});
  saved = { key, instance: r.instance?.id, ...facts(r), ok: Date.now(), checked: Date.now() };
  await save();
  return plan();
}

/** Take the key off this Mac (its seat goes back) and go to Free. */
export async function deactivate() {
  if (!LICENSING) return plan();
  await load();
  if (saved?.instance) await call("deactivate", { license_key: saved.key, instance_id: saved.instance }).catch(() => {});
  saved = null;
  await save();
  return plan();
}

/** Where this Mac stands: { tier: "free" | "pro", plan (the same, for feedback reports), key (shortened), email?, renews?, name?, error? }. No network; see validate(). */
export async function plan() {
  if (!LICENSING) return { tier: "pro", plan: "pro", licensing: false };
  await load();
  // The maker's own Macs: a file named "owner" next to license.json is Pro for good, no key needed.
  const { app } = await import("electron");
  const { existsSync } = await import("node:fs");
  if (existsSync(path.join(app.getPath("userData"), "owner"))) return { tier: "pro", plan: "pro", name: "Owner" };
  if (!saved) return { tier: "free", plan: "free" };
  const fresh = saved.ok && Date.now() - saved.ok < GRACE;
  const out = { tier: fresh ? "pro" : "free", plan: fresh ? "pro" : "free", key: `${saved.key.slice(0, 4)}...${saved.key.slice(-4)}` };
  if (saved.email) out.email = saved.email;
  if (saved.renews) out.renews = saved.renews;
  if (saved.name) out.name = saved.name;
  if (saved.error) out.error = saved.error;
  else if (!fresh && saved.ok) out.error = "The license could not be checked for 14 days. Connect to the internet to keep Pro.";
  return out;
}

/** Check at start and once a day while the app is open. */
export function startLicense() {
  if (!LICENSING || timer) return;
  const tick = () => void validate().catch((err) => console.error("license:", err));
  setTimeout(tick, 5000).unref?.();
  timer = setInterval(tick, DAY);
  timer.unref?.();
}
