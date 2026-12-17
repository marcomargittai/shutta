// Connectors next to Cosmos (src/Connectors.tsx), on this Mac only. Everything under /api/connectors:
//
//   GET    /api/connectors                      where each one stands: { pinterest, higgsfield, runner }
//   POST   /api/connectors/pinterest            sign in to Pinterest in a Shutta window (OAuth), DELETE forgets it
//   GET    /api/connectors/pinterest/boards     the user's boards
//   GET    /api/connectors/pinterest/pins?board=&q=&bookmark=   the user's pins (all, one board's, or found by words)
//   GET    /api/connectors/pinterest/done       where Pinterest sends the browser back (the window catches it first)
//   POST   /api/connectors/pinterest/setup      the one-time setup: developers.pinterest.com in a Shutta window
//   POST   /api/connectors/pinterest/app { id, secret }   the user's own Pinterest app (Keychain), DELETE forgets it
//   POST   /api/connectors/higgsfield { key }   store the Higgsfield key (Keychain), DELETE removes it
//   POST   /api/connectors/runner { runner }    what the chat runs on: "claude" (default) or "cursor"
//
// Pinterest is the official API v5 only (api.pinterest.com), read-only scopes boards:read and pins:read. Its tokens
// (30 days, renewed with the refresh token) live in the Keychain as "Film Board Pinterest". Chosen pins come onto
// the board through the same download path as any picture link (bringMedia in server.mjs).

import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { readSecret, removeSecret, writeSecret } from "./keychain.mjs";
import { higgsfieldStatus, removeHiggsfieldKey, setHiggsfieldKey } from "./higgsfield.mjs";
import { chatRunner, cursorStatus, setChatRunner } from "./agent.mjs";

/**
 * The Pinterest app Shutta signs in as (developers.pinterest.com). Three places, first one wins:
 * 1. FILM_BOARD_PINTEREST_ID / _SECRET / _TOKEN_URL (for testing);
 * 2. the user's own app, set up in Connectors ("Set up Pinterest"), kept in the Keychain as "Film Board Pinterest App";
 * 3. the app Shutta ships for everyone: electron/pinterest-app.json { "appId", "tokenUrl" }. Its secret is never shipped:
 *    tokenUrl is a small exchange service that holds it and forwards to Pinterest (see the file).
 * None: the row offers "Set up". Every app needs REDIRECT (below) as a redirect link at developers.pinterest.com.
 */
const PINTEREST_DEFAULT_TOKEN_URL = "https://api.pinterest.com/v5/oauth/token";
const PINTEREST_API = "https://api.pinterest.com/v5";
const SCOPES = "boards:read,pins:read";
const SERVICE = "Film Board Pinterest";
const ACCOUNT = "pinterest";
const APP_SERVICE = "Film Board Pinterest App";
/**
 * Where Pinterest sends the browser back. Always this one link, whatever port Shutta runs on: the sign-in window
 * catches it before anything loads, so it only has to match what the app at developers.pinterest.com lists.
 */
export const PINTEREST_REDIRECT = "http://localhost:3126/api/connectors/pinterest/done";

let bundled; // electron/pinterest-app.json, read once
const shipped = () => {
  if (bundled !== undefined) return bundled;
  try {
    const d = JSON.parse(readFileSync(new URL("./pinterest-app.json", import.meta.url), "utf8"));
    bundled = d?.appId ? { id: String(d.appId).trim(), secret: "", tokenUrl: String(d.tokenUrl || "").trim() || PINTEREST_DEFAULT_TOKEN_URL, by: "shutta" } : null;
  } catch {
    bundled = null;
  }
  return bundled;
};
let own; // undefined: not read yet; null: none; { id, secret }
const ownApp = async () => {
  if (own !== undefined) return own;
  try {
    const d = JSON.parse((await readSecret(APP_SERVICE, ACCOUNT)) ?? "null");
    own = d?.id ? { id: String(d.id), secret: String(d.secret ?? "") } : null;
  } catch {
    own = null;
  }
  return own;
};
/** The app to sign in as, or null when none is set up. */
async function pinApp() {
  if (process.env.FILM_BOARD_PINTEREST_ID) return { id: process.env.FILM_BOARD_PINTEREST_ID, secret: process.env.FILM_BOARD_PINTEREST_SECRET || "", tokenUrl: process.env.FILM_BOARD_PINTEREST_TOKEN_URL || PINTEREST_DEFAULT_TOKEN_URL, by: "env" };
  const o = await ownApp();
  if (o) return { ...o, tokenUrl: PINTEREST_DEFAULT_TOKEN_URL, by: "own" };
  return shipped();
}

let tokens; // undefined: not read yet; null: not connected; { access, refresh, expires, user }
const loadTokens = async () => {
  if (tokens !== undefined) return tokens;
  try {
    tokens = JSON.parse((await readSecret(SERVICE, ACCOUNT)) ?? "null");
  } catch {
    tokens = null;
  }
  return tokens;
};
const saveTokens = async (t) => {
  tokens = t;
  await writeSecret(SERVICE, ACCOUNT, JSON.stringify(t));
};

/** Ask Pinterest's token endpoint (a code, or a refresh), as the app that is set up. */
async function tokenCall(fields) {
  const pa = await pinApp();
  if (!pa) throw Object.assign(new Error("Set up Pinterest first."), { status: 412 });
  const form = new URLSearchParams(fields);
  if (!pa.secret) form.set("client_id", pa.id);
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  if (pa.secret) headers.authorization = `Basic ${Buffer.from(`${pa.id}:${pa.secret}`).toString("base64")}`;
  const r = await fetch(pa.tokenUrl, { method: "POST", headers, body: form });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(/client|invalid_client|unauthor/i.test(`${d.message ?? ""} ${d.error ?? ""}`) ? "Pinterest did not accept the app ID and secret. Check them in Set up." : d.message || "Pinterest did not accept the sign-in.");
  return { access: d.access_token, refresh: d.refresh_token ?? fields.refresh_token ?? null, expires: Date.now() + (Number(d.expires_in) || 2592000) * 1000 };
}

/** A current access token: renewed when it has under two days left. */
async function access() {
  const t = await loadTokens();
  if (!t) throw Object.assign(new Error("Pinterest is not connected."), { status: 412 });
  if (t.expires - Date.now() > 2 * 86400 * 1000 || !t.refresh) return t.access;
  const next = await tokenCall({ grant_type: "refresh_token", refresh_token: t.refresh });
  await saveTokens({ ...t, ...next });
  return next.access;
}

async function pinterest(pathAndQuery) {
  const r = await fetch(`${PINTEREST_API}${pathAndQuery}`, { headers: { authorization: `Bearer ${await access()}` } });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) {
    tokens = null;
    await removeSecret(SERVICE, ACCOUNT);
    throw Object.assign(new Error("Pinterest signed Shutta out. Connect again."), { status: 412 });
  }
  if (!r.ok) throw Object.assign(new Error(d.message || `Pinterest answered ${r.status}`), { status: 502 });
  return d;
}

/**
 * Pinterest's own sign-in page in a Shutta window (its own private storage, like Cosmos's). Authorization code with
 * PKCE and a state check; the window catches the way back to the local route and closes by itself.
 */
let signingIn = null; // the one sign-in window while it is open
function connectPinterest() {
  signingIn ??= signInPinterest().finally(() => (signingIn = null));
  return signingIn;
}
async function signInPinterest() {
  const { BrowserWindow } = await import("electron");
  const pa = await pinApp();
  if (!pa) throw Object.assign(new Error("Set up Pinterest first."), { status: 412 });
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("hex");
  const back = PINTEREST_REDIRECT;
  const auth = new URL("https://www.pinterest.com/oauth/");
  for (const [k, v] of Object.entries({ client_id: pa.id, redirect_uri: back, response_type: "code", scope: SCOPES, state, code_challenge: challenge, code_challenge_method: "S256" })) auth.searchParams.set(k, v);
  const code = await new Promise((resolve, reject) => {
    const win = new BrowserWindow({ width: 900, height: 780, title: "Connect Pinterest", center: true, autoHideMenuBar: true, backgroundColor: "#ffffff", webPreferences: { partition: "persist:pinterest" } });
    win.on("page-title-updated", (e) => e.preventDefault());
    let done = false;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      if (!win.isDestroyed()) win.close();
      if (err) reject(err);
      else resolve(value);
    };
    const look = (e, url) => {
      if (!url.startsWith(back)) return;
      e?.preventDefault?.();
      const u = new URL(url);
      if (u.searchParams.get("state") !== state) return finish(new Error("The Pinterest sign-in did not match. Try again."));
      if (!u.searchParams.get("code")) return finish(new Error("Pinterest sign-in was cancelled."));
      finish(null, u.searchParams.get("code"));
    };
    win.webContents.on("will-redirect", look);
    win.webContents.on("will-navigate", look);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.on("closed", () => finish(new Error("closed")));
    void win.loadURL(auth.toString());
  }).catch((err) => (err.message === "closed" ? null : Promise.reject(err)));
  if (!code) return pinterestState();
  const t = await tokenCall({ grant_type: "authorization_code", code, redirect_uri: back, code_verifier: verifier });
  tokens = t;
  const me = await pinterest("/user_account").catch(() => null);
  await saveTokens({ ...t, user: me?.username ?? null });
  return pinterestState();
}

/**
 * Where Pinterest stands: `available` once an app is set up (`app`: "own" when it is the user's own, set up in
 * Connectors, "shutta" when it is the one Shutta ships), `redirect` the link the app must list.
 */
async function pinterestState() {
  const pa = await pinApp();
  if (!pa) return { available: false, connected: false, user: null, app: null, redirect: PINTEREST_REDIRECT };
  const t = await loadTokens();
  return { available: true, connected: !!t, user: t?.user ?? null, app: pa.by === "own" ? "own" : "shutta", redirect: PINTEREST_REDIRECT };
}

/**
 * Pinterest's developer site in a Shutta window, for the one-time setup: the user signs in there and makes an app.
 * The same private storage as the sign-in window, so Connect afterwards finds them signed in already.
 */
let devWin = null;
async function openPinterestSetup() {
  const { BrowserWindow, shell } = await import("electron");
  if (devWin && !devWin.isDestroyed()) return void devWin.focus();
  devWin = new BrowserWindow({ width: 1180, height: 860, minWidth: 900, title: "Set up Pinterest", center: true, autoHideMenuBar: true, backgroundColor: "#ffffff", webPreferences: { partition: "persist:pinterest" } });
  devWin.on("page-title-updated", (e) => e.preventDefault());
  devWin.on("closed", () => (devWin = null));
  // Pinterest's own pages stay here; anything else opens in the browser
  devWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/([\w-]+\.)*(pinterest\.com|pinimg\.com)\//.test(url)) return { action: "allow" };
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  void devWin.loadURL("https://developers.pinterest.com/apps/");
}

/** Save the user's own Pinterest app (its ID and secret, as Pinterest shows them) in the Keychain. */
async function setPinApp({ id, secret }) {
  const i = String(id ?? "").trim();
  const sec = String(secret ?? "").trim();
  if (!/^\d{4,}$/.test(i)) throw new Error("The app ID is the number Pinterest shows on the app's page.");
  if (sec.length < 8 || /\s/.test(sec)) throw new Error("Paste the app secret as Pinterest shows it.");
  await writeSecret(APP_SERVICE, ACCOUNT, JSON.stringify({ id: i, secret: sec }));
  own = { id: i, secret: sec };
  // tokens made with another app do not work with this one
  tokens = null;
  await removeSecret(SERVICE, ACCOUNT);
}

/** The picture sizes Pinterest gives, largest last. */
const sizes = (pin) =>
  Object.values(pin?.media?.images ?? {})
    .filter((x) => x?.url)
    .sort((a, b) => (a.width ?? 0) - (b.width ?? 0));

/** A pin as a tile for the More like this panel (src/CosmosPanel.tsx): ids carry "pin:" so bringing knows. */
function tile(pin) {
  const all = sizes(pin);
  const mid = all.find((x) => (x.width ?? 0) >= 400) ?? all[all.length - 1];
  const thumb = mid?.url ?? pin?.media?.cover_image_url;
  if (!thumb) return null;
  return { id: `pin:${pin.id}`, kind: "image", thumb, video: null, w: mid?.width || pin.media?.width || 1, h: mid?.height || pin.media?.height || 1, dur: null, owner: null, url: `https://www.pinterest.com/pin/${pin.id}/`, title: pin.title || pin.description || "" };
}

async function pins({ board, q, bookmark }) {
  const sp = new URLSearchParams({ page_size: "50", ...(bookmark ? { bookmark } : {}) });
  let d;
  if (q) d = await pinterest(`/search/pins?${new URLSearchParams({ query: q.slice(0, 120), ...(bookmark ? { bookmark } : {}) })}`);
  else if (board) d = await pinterest(`/boards/${encodeURIComponent(board)}/pins?${sp}`);
  else d = await pinterest(`/pins?${sp}`);
  return { items: (d.items ?? []).map(tile).filter(Boolean), next: d.bookmark ?? null };
}

async function boards() {
  const out = [];
  let bookmark = null;
  for (let i = 0; i < 6; i++) {
    const d = await pinterest(`/boards?${new URLSearchParams({ page_size: "100", ...(bookmark ? { bookmark } : {}) })}`);
    for (const b of d.items ?? []) out.push({ id: String(b.id), name: String(b.name ?? ""), count: b.pin_count ?? null, cover: b.media?.image_cover_url ?? null });
    bookmark = d.bookmark;
    if (!bookmark) break;
  }
  return out;
}

/**
 * Pins onto the board (ids "pin:<id>"), each as its largest picture, downloaded by `bringMedia` (server.mjs) into
 * media/<board>/web/. Answers in the shape /api/cosmos-bring does, so the board places them like Cosmos shots.
 */
export async function bringPins(ids, bringMedia) {
  const out = [];
  for (const raw of ids.slice(0, 24)) {
    const id = String(raw).replace(/^pin:/, "").replace(/\D+/g, "");
    try {
      const pin = await pinterest(`/pins/${id}`);
      const big = sizes(pin).pop();
      const link = big?.url ?? pin.media?.cover_image_url;
      if (!link) throw new Error("This pin has no picture.");
      const url = `https://www.pinterest.com/pin/${id}/`;
      const [got] = await bringMedia([{ link, url }]);
      if (!got?.src) throw new Error(got?.error ?? "Could not bring the pin.");
      out.push({ ...got, id: `pin:${id}`, kind: "image", url, caption: pin.title || pin.description || null, owner: null, source: pin.link ?? null });
    } catch (err) {
      out.push({ id: `pin:${id}`, error: String(err.message ?? err) });
    }
  }
  return out;
}

/** /api/connectors…, for this Mac only (server.mjs checks that). `res` is used only for the redirect page. */
export async function connectorsApi(req, res, url, { reply, body }) {
  const p = url.pathname;
  const json = async () => JSON.parse((await body(req)).toString("utf8") || "{}");
  try {
    if (p === "/api/connectors" && req.method === "GET") {
      const [pin, hf, cursor] = await Promise.all([pinterestState(), higgsfieldStatus(), cursorStatus()]);
      return reply(200, { pinterest: pin, higgsfield: hf, runner: { use: await chatRunner(), cursor } });
    }
    if (p === "/api/connectors/pinterest/done") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end('<!doctype html><meta charset="utf-8"><title>Shutta</title><body style="font:14px system-ui;padding:40px">You can close this window.</body>');
    }
    if (p === "/api/connectors/pinterest") {
      if (req.method === "POST") {
        if (!(await pinApp())) return reply(412, { error: "Set up Pinterest first." });
        return reply(200, await connectPinterest());
      }
      if (req.method === "DELETE") {
        tokens = null;
        await removeSecret(SERVICE, ACCOUNT);
        // the window's own Pinterest sign-in too, so Connect asks again
        const { session } = await import("electron");
        await session.fromPartition("persist:pinterest").clearStorageData();
        return reply(200, await pinterestState());
      }
      return reply(200, await pinterestState());
    }
    // the one-time setup: open the developer site, then save the app's ID and secret (DELETE forgets the app)
    if (p === "/api/connectors/pinterest/setup" && req.method === "POST") {
      await openPinterestSetup();
      return reply(200, { ok: true, redirect: PINTEREST_REDIRECT });
    }
    if (p === "/api/connectors/pinterest/app") {
      if (req.method === "POST") await setPinApp(await json());
      if (req.method === "DELETE") {
        own = null;
        tokens = null;
        await removeSecret(APP_SERVICE, ACCOUNT);
        await removeSecret(SERVICE, ACCOUNT);
      }
      return reply(200, await pinterestState());
    }
    if (p === "/api/connectors/pinterest/boards") return reply(200, await boards());
    if (p === "/api/connectors/pinterest/pins") {
      const sp = url.searchParams;
      return reply(200, await pins({ board: sp.get("board") ?? "", q: (sp.get("q") ?? "").trim(), bookmark: sp.get("bookmark") ?? "" }));
    }
    if (p === "/api/connectors/higgsfield") {
      if (req.method === "POST") await setHiggsfieldKey((await json()).key);
      if (req.method === "DELETE") await removeHiggsfieldKey();
      return reply(200, await higgsfieldStatus());
    }
    if (p === "/api/connectors/runner" && req.method === "POST") {
      await setChatRunner((await json()).runner);
      return reply(200, { use: await chatRunner(), cursor: await cursorStatus() });
    }
    return reply(404, { error: "No such connector" });
  } catch (err) {
    return reply(err.status ?? 400, { error: String(err.message ?? err) });
  }
}
