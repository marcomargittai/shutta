// Electron main process: picks the data folder, starts the local server, opens the window.
// Dev mode (`pnpm dev`, app not packaged) serves the UI through Vite with hot reload.
// The built app (`pnpm app`) serves the prebuilt UI from dist/.

import "./threads.mjs";
import { app, BrowserWindow, clipboard, dialog, Menu, session, shell } from "electron";
import { appendFileSync, cpSync, existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sendFile, setAudioEnv, startServer } from "./server.mjs";
import { createShare } from "./share.mjs";
import { createCosmos } from "./cosmos.mjs";
import { accepted, acceptedKnown } from "./generate.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dev = !app.isPackaged;
/** Startup steps with their times, in <userData>/startup.log (finding a launch that stalls). */
const t0 = Date.now();
function mark(step) {
  try {
    appendFileSync(path.join(app.getPath("userData"), "startup.log"), `${new Date().toISOString()} +${Date.now() - t0}ms ${step}\n`);
  } catch {}
}

// The app is called Shutta ("productName" in package.json). The boards live in ~/Documents/Shutta (or
// FILM_BOARD_DATA); they used to be in ~/Documents/Film Board and move over on the first start (see below). The
// app's hidden folder in Library keeps the old name, Film Board: its sound tools only work where they were installed.
const folder = "Film Board";
app.setPath("userData", path.join(app.getPath("appData"), folder));
// FILM_BOARD_PROFILE=<name> runs this copy with its own hidden folder (and its own single-instance lock), so a dev
// build can run next to the installed app. The sound tools stay shared (see setAudioEnv below).
if (process.env.FILM_BOARD_PROFILE) app.setPath("userData", path.join(app.getPath("appData"), process.env.FILM_BOARD_PROFILE));
const data = process.env.FILM_BOARD_DATA || path.join(app.getPath("documents"), "Shutta");
const oldData = path.join(app.getPath("documents"), "Film Board");

/** First start as Shutta: ~/Documents/Film Board becomes ~/Documents/Shutta, and Claude's chats about it come along. */
function moveData() {
  if (process.env.FILM_BOARD_DATA || existsSync(data) || !existsSync(oldData)) return;
  renameSync(oldData, data);
  // Claude Code files its conversations under the folder's path; copy them so earlier chats still resume.
  const projects = path.join(homedir(), ".claude", "projects");
  const key = (p) => p.replace(/[^a-zA-Z0-9]/g, "-");
  const from = path.join(projects, key(oldData));
  const to = path.join(projects, key(data));
  try {
    if (existsSync(from) && !existsSync(to)) cpSync(from, to, { recursive: true });
  } catch (err) {
    console.error("Could not copy Claude's chats:", err);
  }
}

// Fixed ports keep the page origin stable, so the remembered view (zoom, page, panel) survives restarts.
const port = Number(process.env.FILM_BOARD_PORT) || (dev ? 3127 : 3126);

// Optional: FILM_BOARD_DEBUG_PORT=9333 opens Chrome DevTools Protocol, used by scripts/inspect.mjs.
if (process.env.FILM_BOARD_DEBUG_PORT) app.commandLine.appendSwitch("remote-debugging-port", process.env.FILM_BOARD_DEBUG_PORT);

// Chromium would otherwise keep its own "Shutta Safe Storage" key in the Keychain and ask for your password at
// every start (an unsigned app looks new to macOS after each update). The board stores nothing that needs it:
// the ElevenLabs key has its own Keychain item (see generate.mjs). Only while an old encrypted key file is still
// waiting to be moved over does the real Keychain stay on, for that one start.
if (!existsSync(path.join(app.getPath("userData"), "elevenlabs.key"))) app.commandLine.appendSwitch("use-mock-keychain");

// The sound tools (Demucs, PANNs) live in the app's own folder, shared by dev and the built app.
setAudioEnv(process.env.FILM_BOARD_AUDIO_ENV || path.join(app.getPath("appData"), folder, "audio-env"));

// FILM_BOARD_HIDDEN=1 runs the app with an invisible window and no Dock icon, so checks by Claude
// never pop up over your work. The page still renders and plays video.
const hidden = process.env.FILM_BOARD_HIDDEN === "1";

let base = "";
let vite = null;

async function devUi(server) {
  const { createServer } = await import("vite");
  vite ??= await createServer({
    configFile: path.join(root, "vite.config.ts"),
    // useFsEvents: false. The fsevents add-on deadlocks when Electron quits; Node's own watcher does not.
    // allowedHosts: the sharing tunnel's address; the app's own server already lets only invited guests through.
    server: { middlewareMode: true, hmr: { server }, watch: { useFsEvents: false }, allowedHosts: true },
    appType: "spa",
  });
  return (req, res) => vite.middlewares(req, res);
}

async function builtUi() {
  const dist = path.join(root, "dist");
  const index = await readFile(path.join(dist, "index.html"));
  return async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://board").pathname);
    const full = path.resolve(dist, `.${pathname}`);
    if (pathname !== "/" && full.startsWith(dist + path.sep) && (await sendFile(req, res, full))) return;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(index);
  };
}

/**
 * What Claude in the board knows: how the board works and how to answer (agent-prompt.md), and every model it can
 * choose with its settings (src/models.json). It may read files (and so look at pictures) but never change them:
 * the window applies what Claude proposes.
 */
/**
 * Cosmos (cosmos.so) for the chat's Claude: the unofficial cosmos-mcp (github.com/mrmos/cosmos-mcp), installed in
 * <appData>/Film Board/cosmos-mcp. Only looking and searching: nothing that saves, follows or deletes on Cosmos.
 * It runs on the app's own Node (ELECTRON_RUN_AS_NODE). Signed out it searches and browses everything public; after
 * `npx cosmos-mcp login` (the user's own Cosmos session, in ~/.config/cosmos-mcp) it also sees their own collections.
 */
const COSMOS_READ = ["search", "search_clusters", "search_users", "search_all", "similar_elements", "element_saved_by", "browse_boards", "conversational_search", "explore", "spotlights", "categories", "suggested_searches", "get_element", "get_cluster", "list_cluster_elements", "get_user", "list_user_clusters", "view_images", "list_my_clusters", "my_library", "whoami", "following_feed", "activity"];
async function cosmosTools() {
  const script = path.join(app.getPath("appData"), folder, "cosmos-mcp", "node_modules", "cosmos-mcp", "dist", "index.js");
  if (!existsSync(script)) return null;
  const config = path.join(app.getPath("userData"), "cosmos-mcp.json");
  await writeFile(config, JSON.stringify({ mcpServers: { cosmos: { command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: "1" } } } }, null, 2));
  return { config, tools: COSMOS_READ.map((t) => `mcp__cosmos__cosmos_${t}`) };
}

/**
 * What the board's Claude may use, close to Claude Code itself but without changing files on its own (the window
 * applies what it proposes, so every change can be undone): read and search the data folder, look things up on the
 * web, measure media with ffprobe and ffmpeg (frames, loudness, cuts; ffmpeg may only write into the scratch folder it
 * is told), and read this app's own API on this Mac (edits, ids, manifests). Anything else still asks the user.
 */
const AGENT_TOOLS = ["Read", "Glob", "Grep", "WebSearch", "WebFetch", "Bash(ffprobe:*)", "Bash(ffmpeg:*)", "Bash(curl -s http://127.0.0.1:*)", "Bash(curl -s http://localhost:*)", "Bash(ls:*)", "Bash(find:*)"];
async function agentOptions() {
  const [prompt, models] = await Promise.all([
    readFile(path.join(root, "electron/agent-prompt.md"), "utf8"),
    readFile(path.join(root, "src/models.json"), "utf8").catch(() => "{}"),
  ]);
  // only the models ElevenLabs takes right now (electron/generate.mjs accepted), once that is known
  const catalogNow = () => Object.entries(JSON.parse(models))
    .map(([kind, list]) =>
      `${kind.toUpperCase()} MODELS\n` +
      list
        .filter((m) => !m.utility && (m.by === "higgsfield" || !acceptedKnown()?.[kind] || acceptedKnown()[kind].includes(m.id)))
        .map((m) => `- ${m.id} (${m.name}): ${m.best ?? ""}. refs: ${(m.refs ?? []).join(", ") || "none"}. ${(m.params ?? []).map((p) => `${p.name}=${p.options ? p.options.join("|") : p.type}${p.default !== undefined ? ` (default ${p.default})` : ""}`).join("; ")}`)
        .join("\n"),
    )
    .join("\n\n");
  void accepted().catch(() => {});
  mark("agent: prompt read");
  const cosmos = await cosmosTools();
  mark("agent: cosmos tools");
  return () => ({ system: `${prompt}\n\n${catalogNow()}`, allowedTools: [...AGENT_TOOLS, ...(cosmos?.tools ?? [])], mcpConfig: cosmos?.config, model: process.env.FILM_BOARD_CLAUDE_MODEL || undefined });
}

async function serve() {
  const makeUi = dev ? devUi : builtUi;
  mark("serve: agent options");
  const options = { data, cosmos: () => cosmos, makeUi, reveal: (full) => shell.showItemInFolder(full), openFile: (full) => void shell.openPath(full), openUrl: (u) => /^https:\/\/(claude\.ai|console\.anthropic\.com|shutta\.marcomargittai\.com|github\.com\/marcomargittai\/shutta|([a-z0-9-]+\.)?lemonsqueezy\.com)\//.test(u) && (shell.openExternal(u), true), copy: (text) => clipboard.writeText(text), trashItem: (full) => shell.trashItem(full), clearWeb: async () => (await session.defaultSession.clearCache(), await session.defaultSession.clearCodeCaches({})), agent: await agentOptions() };
  // the usual port may still be held for a moment by a copy that is quitting (a reinstall): wait for it a few seconds
  // before taking any free port, so links back to this Mac (sign-ins, the API) keep working
  mark("serve: starting the server");
  for (let i = 0; i < 8; i++) {
    try {
      return await startServer({ ...options, port, share, join: openRemote, mark });
    } catch (error) {
      if (error?.code !== "EADDRINUSE") throw error;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return startServer({ ...options, port: 0, share, join: openRemote, mark });
}

function openWindow() {
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 720,
    minHeight: 480,
    title: app.getName(),
    backgroundColor: "#0b0b0c",
    titleBarStyle: "default",
    show: !hidden,
    paintWhenInitiallyHidden: true,
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: !hidden },
  });
  // a film still exporting (the page's beforeunload, src/studio/exportJob.ts): closing or quitting asks first
  win.webContents.on("will-prevent-unload", (e) => {
    const c = dialog.showMessageBoxSync(win, {
      type: "warning",
      buttons: ["Keep exporting", "Stop the export and close"],
      defaultId: 0,
      cancelId: 0,
      message: "A film is still exporting",
      detail: "Closing Shutta now stops the export.",
    });
    if (c === 1) e.preventDefault();
  });
  // Keep the window title as the app name, whatever the page says.
  win.on("page-title-updated", (e) => e.preventDefault());
  // Links on the board open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(base)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
  win.webContents.on("render-process-gone", (_e, d) => (console.error("renderer gone:", d.reason), mark(`renderer gone: ${d.reason}`)));
  // A page that could not load (the server busy for a moment) would stay an empty window: try again, a few times.
  let tries = 0;
  win.webContents.on("did-fail-load", (_e, code, desc, url, main) => {
    if (!main || code === -3) return; // -3: a load we replaced ourselves
    mark(`window failed to load (${code} ${desc})`);
    if (tries++ < 5) setTimeout(() => !win.isDestroyed() && win.loadURL(url || base), 800 * tries);
  });
  win.loadURL(base);
  return win;
}

/** The start is taking too long (or Shutta was clicked again meanwhile): offer a restart, once at a time. */
let asking = false;
async function stalled(clicked) {
  if (asking || base || hidden) return;
  asking = true;
  mark(clicked ? "clicked again while starting" : "start is slow (20 s)");
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: "Shutta is taking longer than usual to start",
    detail: "It may be waiting for iCloud to bring the Shutta folder back. Restarting usually helps.",
    buttons: ["Restart Shutta", "Keep waiting"],
    defaultId: 0,
    cancelId: 1,
  });
  asking = false;
  if (response === 0 && !base) {
    mark("restart asked");
    app.relaunch();
    app.exit(0);
  }
}

// Sharing: invites and the tunnel to this Mac's server (see share.mjs). The port is known once the server listens.
let listening = 0;
/** Cosmos sign-in (electron/cosmos.mjs), made once the app is ready. */
let cosmos = null;
const share = createShare({ dir: app.getPath("userData"), port: () => listening });

/** A project someone shared with you: their board, in its own window, served from their Mac. */
function openRemote(link) {
  const origin = new URL(link).origin;
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 720,
    minHeight: 480,
    title: app.getName(),
    backgroundColor: "#0b0b0c",
    webPreferences: { contextIsolation: true, sandbox: true, partition: "persist:shared" },
  });
  win.on("page-title-updated", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(origin)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
  win.loadURL(link);
}

/** Opens Storage and add-ons in the front window (App.tsx listens for shutta:storage). */
function openStorage() {
  const w = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (!w) return;
  w.show();
  void w.webContents.executeJavaScript(`window.dispatchEvent(new Event("shutta:storage"))`).catch(() => {});
}

function menu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: "appMenu",
        submenu: [
          { role: "about" },
          { type: "separator" },
          // Settings > Storage and add-ons (src/Storage.tsx), also under the board's gear
          { label: "Storage and Add-ons…", accelerator: "CmdOrCtrl+,", click: () => openStorage() },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "File",
        submenu: [
          { label: "New Window", accelerator: "CmdOrCtrl+N", click: () => openWindow() },
          { label: "Show Data Folder", accelerator: "CmdOrCtrl+Shift+D", click: () => shell.openPath(data) },
          { label: "Connect Cosmos…", click: () => void cosmos?.connect() },
          { label: "Storage and Add-ons…", click: () => openStorage() },
          { type: "separator" },
          { role: "close" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
}

process.on("unhandledRejection", (e) => (console.error("unhandled:", e), mark(`unhandled: ${e?.stack ?? e}`)));
// Without this, Electron shows an uncaught error as a modal dialog, and the whole app (its server, so every video
// and board) waits behind it until someone clicks OK. Log it and keep going.
process.on("uncaughtException", (e) => (console.error("uncaught:", e), mark(`uncaught: ${e?.stack ?? e}`)));
// The sharing tunnel never outlives the app, however it ends.
process.on("exit", () => share.stop());
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => (share.stop(), app.exit(0)));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  moveData();
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.shuttaScene); // not a scene being drawn (scenes.mjs)
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    } else if (base) openWindow();
    // still starting: clicking Shutta again must not do nothing (the stall check below asks what to do)
    else stalled(true);
  });

  if (hidden) app.setActivationPolicy("accessory");

  mark("launch");
  app.whenReady().then(async () => {
    // Allowed: the microphone (talking to Claude in the board), the clipboard (copy, paste) and full screen for a
    // picture (the Studio's viewer, a film's player: without it their Full screen buttons did nothing). Nothing else.
    const allowed = new Set(["media", "clipboard-sanitized-write", "clipboard-read", "fullscreen"]);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
    // The same for windows of projects shared with you.
    const shared = session.fromPartition("persist:shared");
    shared.setPermissionRequestHandler((_wc, permission, done) => done(allowed.has(permission)));
    shared.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
    mark("ready");
    cosmos = createCosmos();
    mark("cosmos made");
    // A start that stalls left Shutta in the Dock with no window and no way out: after a while, say so and offer a
    // restart. Every step is in <userData>/startup.log, so the step it stalled on is known.
    const check = setTimeout(() => stalled(false), 20000);
    let server;
    try {
      server = await serve();
    } catch (error) {
      clearTimeout(check);
      mark(`serve failed: ${error?.stack ?? error}`);
      const { response } = await dialog.showMessageBox({ type: "error", message: "Shutta could not start", detail: String(error?.message ?? error), buttons: ["Restart Shutta", "Quit"], defaultId: 0 });
      if (response === 0) app.relaunch();
      app.exit(0);
      return;
    }
    clearTimeout(check);
    mark("serving");
    base = server.url;
    listening = Number(new URL(base).port);
    console.log(`${app.getName()}: ${base} (data: ${data})`);
    menu();
    openWindow();
    app.on("activate", () => BrowserWindow.getAllWindows().every((w) => w.shuttaScene) && openWindow());
    app.on("will-quit", () => {
      share.stop();
      server.close();
      vite?.close();
      // Never let an open file handle keep a quit app alive in the background.
      setTimeout(() => app.exit(0), 1500).unref();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
