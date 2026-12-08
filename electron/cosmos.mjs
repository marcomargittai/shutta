// Cosmos (cosmos.so) sign-in for the chat's Cosmos tool, like "Sign in with…" in other apps.
//
// Connect opens Cosmos's own sign-in page in a Shutta window, with its own private browser storage
// (partition persist:cosmos). The user signs in there themselves. The website keeps a login code (a week) in a cookie and
// renews it from a long-lived sign-in (about a year) whenever the site is open. Shutta reads that code, lets the site
// renew it in an invisible window when it has under two days left, checks it at start and every few hours, and writes it where the
// cosmos-mcp tool reads it (~/.config/cosmos-mcp/config.json, readable only by this user). Nothing is shown,
// logged or sent anywhere else. Disconnect forgets both.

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

  /** Cosmos's sign-in page in a window; it closes by itself once you are signed in. */
  const connect = () =>
    new Promise((resolve) => {
      const win = new BrowserWindow({ width: 1100, height: 820, minWidth: 900, title: "Connect Cosmos", webPreferences: { partition: "persist:cosmos" } });
      win.webContents.setUserAgent(UA);
      let done = false;
      const finish = async () => {
        if (done) return;
        done = true;
        clearInterval(check);
        const s = await refresh();
        if (!win.isDestroyed()) win.close();
        resolve(s);
      };
      const check = setInterval(async () => {
        if ((await jar().cookies.get({ url: SITE, name: "csms_refreshToken" })).length) void finish();
      }, 1000);
      win.on("closed", () => {
        clearInterval(check);
        if (!done) {
          done = true;
          void refresh().then(resolve);
        }
      });
      // Phone-sized windows get Cosmos's "download the app" page; links to the app stores stay out of this window.
      win.webContents.setWindowOpenHandler(({ url }) => (/^https:\/\/([\w-]+\.)*(cosmos\.so|google\.com|apple\.com|appleid\.apple\.com)\//.test(url) && !/apps\.apple\.com|play\.google\.com/.test(url) ? { action: "allow" } : { action: "deny" }));
      win.webContents.on("will-navigate", (e, url) => /apps\.apple\.com|play\.google\.com/.test(url) && e.preventDefault());
      void win.loadURL(`${SITE}/login`);
    });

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

  return { status: () => state, refresh, connect, disconnect };
}
