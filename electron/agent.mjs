// Claude in the board: each message runs the Claude Code that ships with the Claude desktop app, on the user's own
// account, in the data folder. One conversation per board (resumed by session id), kept in <data>/chat/<board>.json
// so the panel shows it again after a restart. Events stream to the window as JSON lines.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** The newest Claude Code on this Mac: on PATH, the standalone install, or the one inside the Claude app. */
export async function findClaude() {
  if (process.env.FILM_BOARD_CLAUDE_BIN) return process.env.FILM_BOARD_CLAUDE_BIN; // tests use a stand-in
  const home = os.homedir();
  const plain = [path.join(home, ".claude/local/claude"), path.join(home, ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
  for (const p of plain) if (existsSync(p)) return p;
  const root = path.join(home, "Library/Application Support/Claude/claude-code");
  try {
    const versions = (await readdir(root)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const v of versions) {
      for (const build of await readdir(path.join(root, v)).catch(() => [])) {
        const bin = path.join(root, v, build, "claude.app/Contents/MacOS/claude");
        if (existsSync(bin)) return bin;
      }
    }
  } catch {
    /* no Claude app */
  }
  return null;
}

const busy = new Set();
const chatFile = (data, board) => path.join(data, "chat", `${board.replace(/[^\w-]+/g, "")}.json`);

export async function readChat(data, board) {
  try {
    return JSON.parse(await readFile(chatFile(data, board), "utf8"));
  } catch {
    return { session: null, messages: [] };
  }
}

async function writeChat(data, board, chat) {
  const file = chatFile(data, board);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(chat, null, 2));
  await rename(`${file}.tmp`, file);
}

/** Is Claude Code there, and signed in? */
export async function agentStatus() {
  const bin = await findClaude();
  if (!bin) return { ready: false, reason: "missing" };
  const out = await new Promise((resolve) => {
    const p = spawn(bin, ["auth", "status"], { env: process.env });
    let text = "";
    p.stdout.on("data", (d) => (text += d));
    p.on("close", () => resolve(text));
    p.on("error", () => resolve(""));
  });
  try {
    const s = JSON.parse(out);
    return s.loggedIn ? { ready: true, bin } : { ready: false, reason: "login", bin, signing: !!signing?.url };
  } catch {
    return { ready: false, reason: "login", bin };
  }
}

let signing = null;
/**
 * Sign Claude Code in with the user's Claude account: `claude auth login` makes a sign-in link, the app opens it in
 * the user's browser, and the command finishes by itself when they approve it there. One at a time.
 */
export async function agentLogin(openUrl) {
  const bin = await findClaude();
  if (!bin) throw new Error("Claude Code was not found. Install the Claude desktop app, or Claude Code.");
  if (signing) return signing.url;
  const child = spawn(bin, ["auth", "login", "--claudeai"], { env: { ...process.env, BROWSER: "/usr/bin/true" }, stdio: ["pipe", "pipe", "pipe"] });
  signing = { child, url: "" };
  const stop = setTimeout(() => child.kill(), 10 * 60 * 1000);
  child.on("close", () => {
    clearTimeout(stop);
    signing = null;
  });
  return new Promise((resolve, reject) => {
    let text = "";
    const look = (d) => {
      text += d;
      const m = text.match(/https:\/\/\S+oauth\S+/);
      if (m && signing && !signing.url) {
        signing.url = m[0];
        openUrl?.(m[0]);
        resolve(m[0]);
      }
    };
    child.stdout.on("data", look);
    child.stderr.on("data", look);
    child.on("error", (e) => reject(e));
    setTimeout(() => !signing?.url && reject(new Error("Claude Code did not give a sign-in link")), 15000);
  });
}

/**
 * Finish a sign-in with the code the Claude page shows ("Paste code here if prompted"): the user pastes it in Shutta,
 * it goes to the waiting `claude auth login`. Resolves with whether Claude Code is signed in after it.
 */
export async function agentLoginCode(code) {
  const c = String(code ?? "").trim();
  if (!/^[\w#.~-]{10,600}$/.test(c)) throw new Error("That does not look like a sign-in code.");
  if (!signing?.url) throw new Error("No sign-in is waiting. Press Sign in with Claude first, then paste the new code.");
  const { child } = signing;
  const done = new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 30000);
    child.on("close", (n) => (clearTimeout(t), resolve(n)));
  });
  child.stdin.write(c + "\n");
  await done;
  const s = await agentStatus();
  return !!s.ready;
}

/**
 * Run one message. `send` gets simple events: { type: "text", text } as Claude writes, { type: "tool", name, detail }
 * when it uses a tool, { type: "done" } or { type: "error", error }. Returns when the turn is over.
 */
export async function runTurn(opts) {
  const { data, board, text, context, system, mcpConfig, allowedTools, model, effort, send, signal, retried } = opts;
  const bin = await findClaude();
  if (!bin) throw new Error("Claude Code was not found. Install the Claude desktop app, or Claude Code.");
  const chat = await readChat(data, board);
  const prompt = context ? `${text}\n\n<board-context>\n${context}\n</board-context>` : text;
  // Read-only: Claude can look at files and pictures, never change them, run commands or reach the user's other
  // connected services. The prompt goes through stdin, so nothing in it can be read as a command-line flag.
  const tools = allowedTools?.length ? allowedTools : ["Read", "Glob", "Grep"];
  const args = ["-p", "--input-format", "text", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
  args.push("--tools", tools.join(","), "--allowedTools", ...tools, "--strict-mcp-config", "--setting-sources", "project");
  if (chat.session) args.push("--resume", chat.session);
  if (system) args.push("--append-system-prompt", system);
  if (mcpConfig) args.push("--mcp-config", mcpConfig);
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  if (busy.has(board)) throw new Error("Claude is still answering the last message.");
  busy.add(board);

  const user = { role: "user", text, at: new Date().toISOString() };
  const reply = { role: "claude", text: "", tools: [], at: "" };
  chat.messages.push(user);
  await writeChat(data, board, chat);

  const env = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` };
  const child = spawn(bin, args, { cwd: data, env });
  child.stdin.end(prompt);
  signal?.addEventListener("abort", () => child.kill("SIGINT"));
  let buffer = "";
  let errText = "";
  let failed = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      if (ev.type === "system" && ev.session_id) chat.session = ev.session_id;
      if (ev.type === "stream_event" && ev.event?.type === "content_block_delta" && ev.event.delta?.type === "text_delta") {
        reply.text += ev.event.delta.text;
        send({ type: "text", text: ev.event.delta.text });
      }
      if (ev.type === "assistant") {
        for (const c of ev.message?.content ?? []) {
          if (c.type === "tool_use") {
            const detail = toolDetail(c.name, c.input);
            reply.tools.push({ name: c.name, detail });
            send({ type: "tool", name: c.name, detail });
          }
        }
        // Between tool calls, keep the text as separate paragraphs.
        if (reply.text && !reply.text.endsWith("\n\n")) reply.text += "\n\n";
      }
      if (ev.type === "result") {
        if (ev.session_id) chat.session = ev.session_id;
        if (ev.is_error) failed = String(ev.result || ev.subtype || "Claude stopped with an error");
      }
    }
  });
  child.stderr.on("data", (d) => (errText += d));
  const code = await new Promise((resolve) => {
    child.on("close", resolve);
    child.on("error", (e) => {
      errText += e.message;
      resolve(1);
    });
  }).finally(() => busy.delete(board));
  reply.text = reply.text.trim();
  reply.at = new Date().toISOString();
  // The conversation Claude was asked to continue is gone (moved folder, cleared history): start a fresh one, once.
  if ((failed || code) && chat.session && !reply.text && !reply.tools.length && !retried && !signal?.aborted && /No conversation found|error_during_execution/i.test(failed + errText)) {
    chat.messages = chat.messages.filter((m) => m !== user);
    chat.session = null;
    await writeChat(data, board, chat);
    return runTurn({ ...opts, retried: true });
  }
  if (failed || (code && !reply.text)) {
    const error = /not logged in|\/login/i.test(failed + errText) ? "login" : failed || errText.trim().split("\n").pop() || "Claude stopped";
    reply.error = error;
    chat.messages.push(reply);
    await writeChat(data, board, chat);
    send({ type: "error", error });
    return;
  }
  chat.messages.push(reply);
  await writeChat(data, board, chat);
  send({ type: "done" });
}

/** A short, readable line for what a tool call does. */
function toolDetail(name, input = {}) {
  const short = (s) => String(s ?? "").replace(/\s+/g, " ").slice(0, 120);
  if (name === "Read") return short(path.basename(input.file_path ?? ""));
  if (name === "Edit" || name === "Write") return short(path.basename(input.file_path ?? ""));
  if (name === "Bash") return short(input.description || input.command);
  if (name.includes("generate")) return short(input.prompt);
  return short(input.context ?? input.description ?? "");
}

/** A new conversation; the one before is kept (newest first), so it can be opened again. */
export async function clearChat(data, board) {
  const chat = await readChat(data, board);
  const past = chat.past ?? [];
  if (chat.messages?.length) past.unshift({ session: chat.session, messages: chat.messages, at: new Date().toISOString() });
  await writeChat(data, board, { session: null, messages: [], past: past.slice(0, 30) });
}

/** Open an earlier conversation again (Claude resumes it); the one open now joins the earlier ones. */
export async function resumeChat(data, board, i) {
  const chat = await readChat(data, board);
  const past = chat.past ?? [];
  const pick = past[i];
  if (!pick) return summary(chat);
  past.splice(i, 1);
  if (chat.messages?.length) past.unshift({ session: chat.session, messages: chat.messages, at: new Date().toISOString() });
  const next = { session: pick.session, messages: pick.messages, past };
  await writeChat(data, board, next);
  return summary(next);
}

/** The conversation open now, and a line for each earlier one (what it started with, when, how long). */
export function summary(chat) {
  return {
    session: chat.session,
    messages: chat.messages ?? [],
    past: (chat.past ?? []).map((c) => ({ title: String(c.messages.find((m) => m.role === "user")?.text ?? "Conversation").replace(/\s+/g, " ").slice(0, 80), at: c.at, count: c.messages.length })),
  };
}
