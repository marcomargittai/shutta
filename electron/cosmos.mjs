// Cosmos (cosmos.so) sign-in for the chat's Cosmos tool, like "Sign in with…" in other apps.
//
// Connect opens Cosmos's own sign-in page in a Shutta window, with its own private browser storage
// (partition persist:cosmos). The user signs in there themselves. The website keeps a login code (a week) in a cookie and
// renews it from a long-lived sign-in (about a year) whenever the site is open. Shutta reads that code, lets the site
// renew it in an invisible window when it has under two days left, checks it at start and every few hours, and writes it where the
// cosmos-mcp tool reads it (~/.config/cosmos-mcp/config.json, readable only by this user). Nothing is shown,
// logged or sent anywhere else. Disconnect forgets both. The same sign-in serves the chat's Cosmos tool and More like
// this (server.mjs cosmosFind reads that file), so it is one sign-in, not two.
//
// Search by picture (round 8, G2), as cosmos.so's own Visual search does for signed-in users (read from its public web
// app): ask for an upload slot (query GetS3PostPolicyForVisualSearch), post the picture to Cosmos's S3 bucket with the
// slot's fields, then search with the picture's Cosmos link (https://cdn.cosmos.so/search/<key>) as the search term
// (searchElements, the same query as a word search). Only on the user's own request, only while they are signed in.

import { BrowserWindow, session } from "electron";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const SITE = "https://www.cosmos.so";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";
const dir = path.join(process.env.XDG_CONFIG_HOME?.trim() || path.join(homedir(), ".config"), "cosmos-mcp");
const file = path.join(dir, "config.json");

const jar = () => session.fromPartition("persist:cosmos");

function save(accessToken) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify({ authorization: `Bearer ${accessToken}`, savedAt: new Date().toISOString(), by: "Shutta" }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** Who the saved code signs in as, or null. */
async function whoAmI(accessToken) {
  const res = await fetch("https://api.cosmos.so/graphql?q=ShuttaMe", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}`, "x-client-name": "cosmos-web", origin: SITE, referer: `${SITE}/`, "user-agent": UA },
    body: JSON.stringify({ operationName: "ShuttaMe", query: "query ShuttaMe { me { id username } }" }),
  });
  const d = await res.json().catch(() => null);
  return d?.data?.me?.username ?? null;
}

/**
 * An upload slot for one picture, the way cosmos.so's web app reads it (its `u` in the upload module): the bucket, the
 * key and the form fields S3 checks, in the order the policy lists its conditions.
 */
function slot(policy, mime) {
  const c = JSON.parse(policy.policyString).conditions;
  const bucket = c[0].bucket;
  const key = c[1][2];
  const [op, , prefix] = c[3];
  const type = op === "starts-with" && mime.startsWith(prefix) ? mime : prefix;
  return {
    // the bucket's own host: the shared s3.amazonaws.com/<bucket> path took 30 s and more for a small picture
    url: `https://${bucket}.s3.amazonaws.com/`,
    key,
    fields: { key, "X-Amz-Credential": c[4]["x-amz-credential"], "X-Amz-Algorithm": c[5]["x-amz-algorithm"], "X-Amz-Date": c[6]["x-amz-date"], "Content-Type": type, Policy: policy.policyBase64String, "X-Amz-Signature": policy.signature },
  };
}
/** The picture's Cosmos link for an upload key, as the site makes its ?image= value and reads it back. */
export function cosmosPictureLink(key) {
  const v = String(key).replace(/^search\//, "s-").replace(/^images\//, "i-").replace(/\//, "");
  const [dir, rest] = v.startsWith("s-") ? ["/search/", v.slice(2)] : v.startsWith("i-") ? ["/images/", v.slice(2)] : ["/", v];
  return `https://cdn.cosmos.so${dir}${rest}`;
}

export function createCosmos() {
  let state = { connected: false, user: null, error: null };

  /** The login code in Shutta's own Cosmos sign-in (the website keeps it in a cookie), and when it runs out. */
  const code = async () => (await jar().cookies.get({ url: SITE, name: "csms_accessToken" }))[0]?.value ?? null;
  const expires = (token) => {
    try {
      return Number(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")).exp) || 0;
    } catch {
      return 0;
    }
  };

  /**
   * Let Cosmos's own website renew the sign-in, as it does in a browser: open cosmos.so in an invisible window with
   * Shutta's Cosmos storage for a few seconds. Never shown.
   */
  const visit = () =>
    new Promise((resolve) => {
      const win = new BrowserWindow({ show: false, width: 1200, height: 800, webPreferences: { partition: "persist:cosmos" } });
      win.webContents.setUserAgent(UA);
      win.webContents.setAudioMuted(true);
      const done = () => {
        if (!win.isDestroyed()) win.destroy();
        resolve();
      };
      const timer = setTimeout(done, 25000);
      win.webContents.once("did-finish-load", () => setTimeout(() => (clearTimeout(timer), done()), 8000));
      void win.loadURL(SITE).catch(() => (clearTimeout(timer), done()));
    });

  /** Hand a current login code to the Cosmos tool; renew it first when it has less than two days left. */
  const refresh = async () => {
    const has = (await jar().cookies.get({ url: SITE, name: "csms_refreshToken" })).length > 0;
    if (!has) {
      state = { connected: false, user: null, error: null };
      return state;
    }
    try {
      let token = await code();
      if (!token || expires(token) - Date.now() / 1000 < 2 * 86400) {
        await visit();
        token = await code();
      }
      let user = token ? await whoAmI(token).catch(() => null) : null;
      if (!user) {
        await visit();
        token = await code();
        user = token ? await whoAmI(token).catch(() => null) : null;
      }
      if (!token || !user) {
        state = { connected: false, user: null, error: "Cosmos did not accept the sign-in. Connect again." };
        return state;
      }
      save(token);
      state = { connected: true, user, error: null };
    } catch (err) {
      // Offline or Cosmos is down: keep the code already saved; try again next round.
      state = { ...state, error: String(err.message ?? err) };
    }
    return state;
  };

  /**
   * Cosmos's sign-in page in a small Shutta window; it closes by itself once you are signed in. Asked again while it
   * is open, the same window comes forward (one sign-in, from Connectors, the Inspiration panel or the File menu).
   */
  let open = null;
  let win = null;
  const connect = async () => {
    // already signed in: no window flashing open and shut, just say so
    if (!open && (await jar().cookies.get({ url: SITE, name: "csms_refreshToken" })).length) {
      const s = await refresh();
      if (s.connected) return s;
    }
    if (open && win && !win.isDestroyed()) {
      win.show();
      win.focus();
      return open;
    }
    open = new Promise((resolve) => {
      // wide enough for the desktop page: narrower ones get Cosmos's "download the app" page
      win = new BrowserWindow({ width: 960, height: 760, minWidth: 900, minHeight: 600, title: "Connect Cosmos", center: true, autoHideMenuBar: true, backgroundColor: "#ffffff", webPreferences: { partition: "persist:cosmos" } });
      win.on("page-title-updated", (e) => e.preventDefault());
      win.webContents.setUserAgent(UA);
      let done = false;
      const finish = async () => {
        if (done) return;
        done = true;
        clearInterval(check);
        const s = await refresh();
        if (win && !win.isDestroyed()) win.close();
        resolve(s);
      };
      const check = setInterval(async () => {
        if ((await jar().cookies.get({ url: SITE, name: "csms_refreshToken" })).length) void finish();
      }, 1000);
      win.on("closed", () => {
        clearInterval(check);
        win = null;
        if (!done) {
          done = true;
          void refresh().then(resolve);
        }
      });
      // Phone-sized windows get Cosmos's "download the app" page; links to the app stores stay out of this window.
      win.webContents.setWindowOpenHandler(({ url }) => (/^https:\/\/([\w-]+\.)*(cosmos\.so|google\.com|apple\.com|appleid\.apple\.com)\//.test(url) && !/apps\.apple\.com|play\.google\.com/.test(url) ? { action: "allow" } : { action: "deny" }));
      win.webContents.on("will-navigate", (e, url) => /apps\.apple\.com|play\.google\.com/.test(url) && e.preventDefault());
      void win.loadURL(`${SITE}/login`);
    }).finally(() => (open = null));
    return open;
  };

  /**
   * Search by picture, step one: hand the picture (JPEG or PNG bytes) to Cosmos and get back the link its search takes.
   * Signed in only. The caller keeps the link, so one picture is sent once.
   */
  const sendPicture = async (bytes, mime) => {
    const token = await code();
    if (!state.connected || !token) throw Object.assign(new Error("Connect Cosmos to search by picture."), { status: 412 });
    const headers = { "content-type": "application/json", authorization: `Bearer ${token}`, "x-client-name": "cosmos-web", origin: SITE, referer: `${SITE}/`, "user-agent": UA };
    const r = await fetch("https://api.cosmos.so/graphql?q=GetS3PostPolicyForVisualSearch", {
      method: "POST",
      headers,
      body: JSON.stringify({ operationName: "GetS3PostPolicyForVisualSearch", query: "query GetS3PostPolicyForVisualSearch { s3PostPolicyForVisualSearch { signature policyString uploadKey accessKeyId policyBase64String } }", variables: { timestamp: Date.now() + Math.random() } }),
      signal: AbortSignal.timeout(20000),
    });
    const d = await r.json().catch(() => null);
    const policy = d?.data?.s3PostPolicyForVisualSearch;
    if (!policy?.policyString) throw new Error(d?.errors?.[0]?.message ? `Cosmos: ${d.errors[0].message}` : "Cosmos did not give an upload slot");
    const s = slot(policy, mime);
    const form = new FormData();
    for (const [k, v] of Object.entries(s.fields)) form.append(k, v);
    form.append("file", new Blob([bytes], { type: s.fields["Content-Type"] }), mime === "image/png" ? "picture.png" : "picture.jpg");
    const up = await fetch(s.url, { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
    if (up.status !== 204 && !up.ok) throw new Error(`Cosmos did not take the picture (${up.status})`);
    return cosmosPictureLink(s.key);
  };

  const disconnect = async () => {
    await jar().clearStorageData();
    try {
      const saved = JSON.parse(readFileSync(file, "utf8"));
      if (saved?.by === "Shutta") rmSync(file, { force: true });
    } catch {
      /* nothing saved */
    }
    state = { connected: false, user: null, error: null };
    return state;
  };

  // Codes last a week; ask every 6 hours, and once now.
  void refresh();
  setInterval(() => void refresh(), 6 * 3600 * 1000);

  return { status: () => state, refresh, connect, disconnect, sendPicture };
}
