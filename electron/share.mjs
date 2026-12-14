// Sharing a project, like Figma: this Mac is the host. Share opens a Cloudflare tunnel (free, no account) to the
// app's local server, and an invite link lets someone open that one project from anywhere, in Shutta or in a
// browser. They work on the same board, live: their edits, uploads, generations and Claude chats run here, on this
// Mac's data, ElevenLabs key and Claude account. Nothing is reachable without a valid invite, and only while this
// app is open and sharing is on.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { toolPath } from "./tools.mjs";

export function createShare({ dir, port }) {
  const file = path.join(dir, "invites.json");
  let invites = [];
  let loaded = false;
  let tunnel = null; // { proc, url }
  let starting = null;

  async function load() {
    if (loaded) return;
    loaded = true;
    try {
      invites = JSON.parse(await readFile(file, "utf8"));
    } catch {
      invites = [];
    }
  }
  const save = () => writeFile(file, JSON.stringify(invites, null, 2), { mode: 0o600 });

  /** The tunnel's public address, started on first use. Needs cloudflared (brew install cloudflared). */
  function startTunnel() {
    if (tunnel) return Promise.resolve(tunnel.url);
    if (starting) return starting;
    const bin = toolPath("cloudflared"); // bundled, the app's own, Homebrew, then PATH (electron/tools.mjs)
    if (!bin) return Promise.reject(new Error("Sharing needs cloudflared. Install it once in Terminal: brew install cloudflared"));
    starting = new Promise((resolve, reject) => {
      const proc = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port()}`], { stdio: ["ignore", "pipe", "pipe"] });
      let seen = "";
      const timer = setTimeout(() => {
        proc.kill();
        reject(new Error("The tunnel did not start. Check the internet connection and try again."));
      }, 30000);
      const read = (chunk) => {
        seen += chunk;
        const m = seen.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (m && !tunnel) {
          clearTimeout(timer);
          tunnel = { proc, url: m[0] };
          resolve(m[0]);
        }
      };
      proc.stdout.on("data", read);
      proc.stderr.on("data", read);
      proc.on("exit", () => {
        clearTimeout(timer);
        if (!tunnel) reject(new Error("The tunnel stopped before it started."));
        tunnel = null;
        starting = null;
      });
    }).finally(() => {
      starting = null;
    });
    return starting;
  }

  function stopTunnel() {
    tunnel?.proc.kill();
    tunnel = null;
  }

  return {
    /** Who a request from outside this Mac is: its invite, or null (refused). */
    async guest(token) {
      await load();
      return invites.find((i) => i.token === token && !i.revoked) ?? null;
    },
    async status(board) {
      await load();
      return {
        on: !!tunnel,
        url: tunnel?.url ?? null,
        invites: invites.filter((i) => !i.revoked && (!board || i.board === board)).map((i) => ({ token: i.token, board: i.board, made: i.made, link: tunnel ? `${tunnel.url}/?invite=${i.token}` : null })),
      };
    },
    /** One invite link per project (made once, reused); starts sharing. */
    async invite(board) {
      await load();
      let inv = invites.find((i) => i.board === board && !i.revoked);
      if (!inv) {
        inv = { token: randomBytes(18).toString("base64url"), board, made: new Date().toISOString() };
        invites.push(inv);
        await save();
      }
      const url = await startTunnel();
      return { link: `${url}/?invite=${inv.token}`, token: inv.token };
    },
    /** The old link stops working; a new one can be made. */
    async revoke(token) {
      await load();
      for (const i of invites) if (i.token === token) i.revoked = true;
      await save();
    },
    stop: stopTunnel,
  };
}
