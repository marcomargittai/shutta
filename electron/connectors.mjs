// Connectors next to Cosmos (src/Connectors.tsx), on this Mac only. Everything under /api/connectors:
//
//   GET    /api/connectors                      where each one stands: { pinterest, higgsfield, runner }
//   POST   /api/connectors/pinterest            sign in to Pinterest in a Shutta window (OAuth), DELETE forgets it
//   GET    /api/connectors/pinterest/boards     the user's boards
//   GET    /api/connectors/pinterest/pins?board=&q=&bookmark=   the user's pins (all, one board's, or found by words)
//   GET    /api/connectors/pinterest/done       where Pinterest sends the browser back (the window catches it first)
//   POST   /api/connectors/higgsfield { key }   store the Higgsfield key (Keychain), DELETE removes it
//   POST   /api/connectors/runner { runner }    what the chat runs on: "claude" (default) or "cursor"
//
// Pinterest is the official API v5 only (api.pinterest.com), read-only scopes boards:read and pins:read. Its tokens
// (30 days, renewed with the refresh token) live in the Keychain as "Film Board Pinterest". Chosen pins come onto
// the board through the same download path as any picture link (bringMedia in server.mjs).

import { createHash, randomBytes } from "node:crypto";
import { readSecret, removeSecret, writeSecret } from "./keychain.mjs";
import { higgsfieldStatus, removeHiggsfieldKey, setHiggsfieldKey } from "./higgsfield.mjs";
import { chatRunner, cursorStatus, setChatRunner } from "./agent.mjs";

/**
 * The Pinterest app Shutta signs in as (developers.pinterest.com). Empty: the row says "Coming soon" and nothing else.
 * Pinterest's token call wants the app secret (HTTP Basic). Shipping it inside the app is only fine for testing; for
 * sale, set PINTEREST_TOKEN_URL to a small exchange service that holds the secret and forwards to Pinterest.
 */
const PINTEREST_CLIENT_ID = process.env.FILM_BOARD_PINTEREST_ID || "";
const PINTEREST_CLIENT_SECRET = process.env.FILM_BOARD_PINTEREST_SECRET || "";
const PINTEREST_TOKEN_URL = process.env.FILM_BOARD_PINTEREST_TOKEN_URL || "https://api.pinterest.com/v5/oauth/token";
const PINTEREST_API = "https://api.pinterest.com/v5";
const SCOPES = "boards:read,pins:read";
const SERVICE = "Film Board Pinterest";
const ACCOUNT = "pinterest";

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

/** Ask Pinterest's token endpoint (a code, or a refresh). */
async function tokenCall(fields) {
  const form = new URLSearchParams(fields);
  if (!PINTEREST_CLIENT_SECRET) form.set("client_id", PINTEREST_CLIENT_ID);
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  if (PINTEREST_CLIENT_SECRET) headers.authorization = `Basic ${Buffer.from(`${PINTEREST_CLIENT_ID}:${PINTEREST_CLIENT_SECRET}`).toString("base64")}`;
  const r = await fetch(PINTEREST_TOKEN_URL, { method: "POST", headers, body: form });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(d.message || "Pinterest did not accept the sign-in.");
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

const redirectUri = (port) => `http://localhost:${port}/api/connectors/pinterest/done`;

/**
 * Pinterest's own sign-in page in a Shutta window (its own private storage, like Cosmos's). Authorization code with
 * PKCE and a state check; the window catches the way back to the local route and closes by itself.
 */
async function connectPinterest(port) {
  const { BrowserWindow } = await import("electron");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("hex");
  const back = redirectUri(port);
  const auth = new URL("https://www.pinterest.com/oauth/");
  for (const [k, v] of Object.entries({ client_id: PINTEREST_CLIENT_ID, redirect_uri: back, response_type: "code", scope: SCOPES, state, code_challenge: challenge, code_challenge_method: "S256" })) auth.searchParams.set(k, v);
  const code = await new Promise((resolve, reject) => {
    const win = new BrowserWindow({ width: 900, height: 780, title: "Connect Pinterest", webPreferences: { partition: "persist:pinterest" } });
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

async function pinterestState() {
  if (!PINTEREST_CLIENT_ID) return { available: false, connected: false, user: null };
  const t = await loadTokens();
  return { available: true, connected: !!t, user: t?.user ?? null };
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
export async function connectorsApi(req, res, url, { reply, body, port }) {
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
        if (!PINTEREST_CLIENT_ID) return reply(400, { error: "Pinterest is coming soon." });
        return reply(200, await connectPinterest(port));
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
