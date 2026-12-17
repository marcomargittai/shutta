// Claude in the board: each message runs the Claude Code that ships with the Claude desktop app, on the user's own
// account, in the data folder. One conversation per board (resumed by session id), kept in <data>/chat/<board>.json
// so the panel shows it again after a restart. Events stream to the window as JSON lines.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { toolEnv } from "./tools.mjs";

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

/** Is Claude Code there, and signed in? (Or Cursor's agent, when the chat runs on Cursor: it says so itself at the first message.) */
export async function agentStatus() {
  if ((await chatRunner()) === "cursor") {
    const cursor = await findCursor();
    if (cursor) return { ready: true, bin: cursor, runner: "cursor" };
  }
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
  if (!opts.retried && (await chatRunner()) === "cursor" && (await findCursor())) return runCursorTurn(opts);
  const { data, board, text, context, system, mcpConfig, allowedTools, model, effort, send, signal, retried } = opts;
  const bin = await findClaude();
  if (!bin) throw new Error("Claude Code was not found. Install the Claude desktop app, or Claude Code.");
  const chat = await readChat(data, board);
  const prompt = context ? `${text}\n\n<board-context>\n${context}\n</board-context>` : text;
  // Read-only: Claude can look at files and pictures, never change them, run commands or reach the user's other
  // connected services. The prompt goes through stdin, so nothing in it can be read as a command-line flag.
  const tools = allowedTools?.length ? allowedTools : ["Read", "Glob", "Grep"];
  const args = ["-p", "--input-format", "text", "--output-format", "stream-json", "--verbose", "--include-partial-messages"];
  // `--tools` takes tool names; `--allowedTools` may narrow one by pattern ("Bash(ffprobe:*)")
  const names = [...new Set(tools.map((t) => t.replace(/\(.*$/, "")))];
  args.push("--tools", names.join(","), "--allowedTools", ...tools, "--strict-mcp-config", "--setting-sources", "project");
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

  const env = toolEnv();
  const child = spawn(bin, args, { cwd: data, env });
  const began = Date.now();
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
        // How long Claude thought before its first words ("Thought for 8s" in the chat).
        if (reply.thought === undefined && ev.event.delta.text) reply.thought = Math.round((Date.now() - began) / 1000);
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
  if (name === "Glob") return short(input.pattern);
  if (name === "Grep") return short(input.pattern);
  if (name === "WebFetch") return short(String(input.url ?? "").replace(/^https?:\/\/(www\.)?/, ""));
  if (name === "WebSearch") return short(input.query);
  if (/cosmos/.test(name)) return short(input.query ?? input.q ?? input.context ?? input.description ?? "");
  if (name.includes("generate")) return short(input.prompt);
  return short(input.context ?? input.description ?? "");
}

/** A new conversation; the one before is kept (newest first), so it can be opened again. */
export async function clearChat(data, board) {
  const chat = await readChat(data, board);
  const past = chat.past ?? [];
  if (chat.messages?.length) past.unshift({ session: chat.session, ...(chat.cursorSession ? { cursorSession: chat.cursorSession } : {}), messages: chat.messages, at: new Date().toISOString() });
  await writeChat(data, board, { session: null, messages: [], past: past.slice(0, 30) });
}

/** Open an earlier conversation again (Claude resumes it); the one open now joins the earlier ones. */
export async function resumeChat(data, board, i) {
  const chat = await readChat(data, board);
  const past = chat.past ?? [];
  const pick = past[i];
  if (!pick) return summary(chat);
  past.splice(i, 1);
  if (chat.messages?.length) past.unshift({ session: chat.session, ...(chat.cursorSession ? { cursorSession: chat.cursorSession } : {}), messages: chat.messages, at: new Date().toISOString() });
  const next = { session: pick.session, ...(pick.cursorSession ? { cursorSession: pick.cursorSession } : {}), messages: pick.messages, past };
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

// ---------- Cursor as the board's brain (optional) ----------
//
// The chat can run on Cursor's command line agent instead of Claude Code (Connectors, "Chat runs on"). Same prompt
// (agent-prompt.md and the model catalog), same conversation file, same events to the window. Read-only the Cursor
// way: ask mode (read-only Q&A), its sandbox on, no --force (nothing is auto-approved) and no --approve-mcps.
// Cursor has no "append system prompt", so the instructions go in front of the first message of its conversation;
// it keeps its own conversation id (`cursorSession`) next to Claude's, so switching back and forth never mixes them.

const appHome = path.join(os.homedir(), "Library", "Application Support", "Film Board");
const runnerFile = path.join(appHome, "chat-runner.json");

/** What the chat runs on: "claude" (the default) or "cursor". This Mac only, not in the synced data folder. */
export async function chatRunner() {
  try {
    return JSON.parse(await readFile(runnerFile, "utf8")).runner === "cursor" ? "cursor" : "claude";
  } catch {
    return "claude";
  }
}

export async function setChatRunner(runner) {
  if (runner !== "claude" && runner !== "cursor") throw new Error("Claude or Cursor?");
  if (runner === "cursor" && !(await findCursor())) throw new Error("Cursor's command line agent is not on this Mac.");
  await mkdir(appHome, { recursive: true });
  await writeFile(`${runnerFile}.tmp`, JSON.stringify({ runner }, null, 2));
  await rename(`${runnerFile}.tmp`, runnerFile);
}

/** Cursor's command line agent (cursor.com/cli), where its installer puts it. Not the bare `agent`: too common a name. */
export async function findCursor() {
  if (process.env.FILM_BOARD_CURSOR_BIN) return process.env.FILM_BOARD_CURSOR_BIN;
  const home = os.homedir();
  for (const p of [path.join(home, ".local/bin/cursor-agent"), "/opt/homebrew/bin/cursor-agent", "/usr/local/bin/cursor-agent"]) if (existsSync(p)) return p;
  return null;
}

let cursorSeen = null;
/** Is Cursor's agent here, and signed in (`cursor-agent status`)? Asked at most once a minute. */
export async function cursorStatus() {
  const bin = await findCursor();
  if (!bin) return { found: false, user: null };
  if (cursorSeen && Date.now() - cursorSeen.at < 60_000) return cursorSeen.value;
  const out = await new Promise((resolve) => {
    const p = spawn(bin, ["status"], { env: { ...toolEnv(), NO_COLOR: "1" } });
    let text = "";
    p.stdout.on("data", (d) => (text += d));
    p.stderr.on("data", (d) => (text += d));
    const t = setTimeout(() => p.kill(), 15000);
    p.on("close", () => (clearTimeout(t), resolve(text)));
    p.on("error", () => (clearTimeout(t), resolve("")));
  });
  const who = out.match(/Logged in as\s+(\S+)/i)?.[1] ?? null;
  const value = { found: true, signedIn: !!who && !/not logged in/i.test(out), user: who };
  cursorSeen = { at: Date.now(), value };
  return value;
}

/** Cursor's tool calls ({ readToolCall: { args } }) as the chat's short tool lines. */
function cursorTool(call = {}) {
  const key = Object.keys(call).find((k) => /ToolCall$/.test(k)) ?? Object.keys(call)[0] ?? "tool";
  const args = call[key]?.args ?? {};
  const names = { readToolCall: "Read", grepToolCall: "Grep", globToolCall: "Glob", lsToolCall: "LS", semSearchToolCall: "Search", webSearchToolCall: "WebSearch", webFetchToolCall: "WebFetch" };
  const name = names[key] ?? key.replace(/ToolCall$/, "");
  const short = (s) => String(s ?? "").replace(/\s+/g, " ").slice(0, 120);
  const detail = args.path ? path.basename(String(args.path)) : short(args.pattern ?? args.globPattern ?? args.query ?? args.searchTerm ?? args.url ?? args.command ?? "");
  return { name, detail };
}

async function runCursorTurn(opts) {
  const { data, board, text, context, system, send, signal } = opts;
  const bin = await findCursor();
  if (!bin) throw new Error("Cursor's command line agent was not found.");
  const chat = await readChat(data, board);
  let prompt = context ? `${text}\n\n<board-context>\n${context}\n</board-context>` : text;
  if (!chat.cursorSession) {
    // A new Cursor conversation: Shutta's instructions first, and what was said so far (maybe with Claude).
    const before = (chat.messages ?? []).slice(-12).map((m) => `${m.role === "user" ? "User" : "You"}: ${String(m.text ?? "").slice(0, 2000)}`).join("\n\n");
    prompt = `<shutta-instructions>\n${system ?? ""}\n\nYou are running in Cursor's agent, not Claude Code: the cosmos tools are not available here, so do not search Cosmos yourself; propose Cosmos shots only by ids the user or the context gave you, and point the user to More like this for browsing.\n</shutta-instructions>\n\n${before ? `<conversation-so-far>\n${before}\n</conversation-so-far>\n\n` : ""}${prompt}`;
  }
  const args = ["-p", "--output-format", "stream-json", "--stream-partial-output", "--mode", "ask", "--sandbox", "enabled", "--trust", "--workspace", data];
  if (chat.cursorSession) args.push("--resume", chat.cursorSession);
  if (process.env.FILM_BOARD_CURSOR_MODEL) args.push("--model", process.env.FILM_BOARD_CURSOR_MODEL);
  // "--" ends the options, so nothing in the message can be read as a flag.
  args.push("--", prompt);
  if (busy.has(board)) throw new Error("Cursor is still answering the last message.");
  busy.add(board);

  const user = { role: "user", text, at: new Date().toISOString() };
  const reply = { role: "claude", by: "cursor", text: "", tools: [], at: "" };
  chat.messages.push(user);
  await writeChat(data, board, chat);

  const child = spawn(bin, args, { cwd: data, env: { ...toolEnv(), NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  const began = Date.now();
  signal?.addEventListener("abort", () => child.kill("SIGINT"));
  let buffer = "";
  let errText = "";
  let failed = "";
  let final = "";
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
        errText += `${line}\n`;
        continue;
      }
      if (ev.session_id) chat.cursorSession = ev.session_id;
      // With --stream-partial-output the words come as deltas (they carry timestamp_ms); the same words come again
      // as whole copies before a tool call (model_call_id) and at the end (no timestamp_ms): those are skipped.
      if (ev.type === "assistant" && ev.timestamp_ms && !ev.model_call_id) {
        const piece = (ev.message?.content ?? []).map((c) => (c.type === "text" ? (c.text ?? "") : "")).join("");
        if (piece) {
          if (reply.thought === undefined) reply.thought = Math.round((Date.now() - began) / 1000);
          reply.text += piece;
          send({ type: "text", text: piece });
        }
      }
      if (ev.type === "tool_call" && ev.subtype === "started") {
        const t = cursorTool(ev.tool_call);
        reply.tools.push(t);
        send({ type: "tool", ...t });
        if (reply.text && !reply.text.endsWith("\n\n")) reply.text += "\n\n";
      }
      if (ev.type === "result") {
        if (ev.is_error) failed = String(ev.result || ev.subtype || "Cursor stopped with an error");
        else final = String(ev.result ?? "");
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
  // No deltas came (an older Cursor): the result holds the whole answer.
  if (!reply.text.trim() && final) {
    reply.text = final;
    send({ type: "text", text: final });
  }
  reply.text = reply.text.trim();
  reply.at = new Date().toISOString();
  // The Cursor conversation to continue is gone: start a fresh one (with the instructions again), once.
  if ((failed || code) && chat.cursorSession && !reply.text && !reply.tools.length && !opts.cursorRetried && !signal?.aborted && !/authentication required|not logged in/i.test(failed + errText)) {
    chat.messages = chat.messages.filter((m) => m !== user);
    delete chat.cursorSession;
    await writeChat(data, board, chat);
    return runCursorTurn({ ...opts, cursorRetried: true });
  }
  if (failed || (code && !reply.text)) {
    const why = failed || errText.trim().split("\n").pop() || "Cursor stopped";
    const error = /authentication required|not logged in|agent login/i.test(failed + errText) ? "Cursor is not signed in. Run cursor-agent login in Terminal once, or switch the chat back to Claude in Connectors." : why;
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

/**
 * A Text node's Run (after ElevenLabs Flows' text node): one short answer to an instruction, with what is wired into
 * the node as context (text, shot facts, pictures by their data-relative paths, which Claude may Read). No session,
 * no board edits, no chat history: Read only, the answer as plain text.
 */
export async function answerOnce({ data, instruction, context = "", pictures = [], signal }) {
  const bin = await findClaude();
  if (!bin) throw new Error("Claude Code was not found. Install the Claude desktop app, or Claude Code.");
  const pics = pictures.filter((p) => typeof p === "string" && !p.includes("..")).map((p) => `- ${p.replace(/^\//, "public/")}`);
  const prompt = [
    instruction,
    context ? `\n<context>\n${context}\n</context>` : "",
    pics.length ? `\nPictures wired in (files in this folder, read them if they help):\n${pics.join("\n")}` : "",
  ].join("");
  const system =
    "You fill a text block on a film board. Answer the instruction directly with only the text asked for: no preamble, no headings unless asked, no markdown fences, no em dashes. Keep it short unless asked for length.";
  const args = ["-p", "--input-format", "text", "--output-format", "text", "--tools", "Read", "--allowedTools", "Read", "--strict-mcp-config", "--setting-sources", "project", "--append-system-prompt", system, "--model", "claude-sonnet-5-5"];
  return await new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: data, env: toolEnv() });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (err += c));
    signal?.addEventListener("abort", () => child.kill("SIGINT"));
    const timer = setTimeout(() => child.kill("SIGINT"), 120000);
    child.on("error", (e) => (clearTimeout(timer), reject(e)));
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && out.trim()) resolve(out.trim());
      else reject(new Error((err || out).trim().split("\n").pop() || "Claude did not answer."));
    });
    child.stdin.end(prompt);
  });
}

/**
 * The chat bar's proposals (round 4): a fast one-shot on the small model, no tools, built from what the selected
 * nodes show (their facts, prompts, words, stems, what Apple Vision sees). Without `typed`: up to four short
 * requests the user might send, most useful first. With `typed`: only the rest of their sentence. Plain lines back.
 */
const suggested = new Map();
export async function suggestOnce({ data, context, typed = "", signal }) {
  const key = `${context}\u0000${typed}`;
  if (suggested.has(key)) return suggested.get(key);
  const bin = await findClaude();
  if (!bin) throw new Error("Claude Code was not found.");
  const system = typed
    ? "You complete what a filmmaker is typing to an assistant on a film board, about the selected things described. Reply with ONLY the words that continue their text (no repeat of what they typed, no quotes), at most 12 words, one line."
    : "You propose what a filmmaker could ask an assistant on a film board to do next with the selected things described. Ground each in what the thing shows (subject, framing, light, sound) and what it lacks (no sound split yet: offer to isolate or split a named sound; no prompt yet: offer to break it down). Concrete, at most 10 words each, imperative, no punctuation at the end, no em dashes. Reply with 4 lines, most useful first, nothing else.";
  const prompt = typed ? `Selected:\n${context}\n\nThey have typed: ${typed}` : `Selected:\n${context}`;
  const args = ["-p", "--input-format", "text", "--output-format", "text", "--tools", "", "--strict-mcp-config", "--setting-sources", "project", "--append-system-prompt", system, "--model", "claude-haiku-5-5"];
  const out = await new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: data, env: toolEnv() });
    let text = "";
    child.stdout.on("data", (c) => (text += c));
    signal?.addEventListener("abort", () => child.kill("SIGINT"));
    const timer = setTimeout(() => child.kill("SIGINT"), 30000);
    child.on("error", (e) => (clearTimeout(timer), reject(e)));
    child.on("close", (code) => (clearTimeout(timer), code === 0 && text.trim() ? resolve(text.trim()) : reject(new Error("No suggestion"))));
    child.stdin.end(prompt);
  });
  const lines = String(out)
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/^["“]|["”]$/g, "").trim())
    .filter(Boolean)
    .slice(0, typed ? 1 : 4);
  suggested.set(key, lines);
  if (suggested.size > 200) suggested.delete(suggested.keys().next().value);
  return lines;
}

/**
 * What a new node's words ask it to become (round 5, B20): picture, clip or sound, one word from the small model.
 * Clip only when the words clearly ask for motion or video (clips cost far more). Called only when the fast path
 * (keywords, src/ports.ts intentOf) says nothing; any failure is a picture.
 */
export async function intentOnce({ data, text }) {
  const bin = await findClaude();
  if (!bin) return "picture";
  const system = "A filmmaker typed what a new card on a film board should become. Answer with one word: picture, clip or sound. Say clip ONLY when the words clearly ask for motion, a video or a camera move; sound only when they ask for a sound, voice or music. Anything else: picture.";
  const args = ["-p", "--input-format", "text", "--output-format", "text", "--tools", "", "--strict-mcp-config", "--setting-sources", "project", "--append-system-prompt", system, "--model", "claude-haiku-5-5"];
  const out = await new Promise((resolve) => {
    const child = spawn(bin, args, { cwd: data, env: toolEnv() });
    let t = "";
    child.stdout.on("data", (c) => (t += c));
    const timer = setTimeout(() => child.kill("SIGINT"), 12000);
    child.on("error", () => (clearTimeout(timer), resolve("")));
    child.on("close", () => (clearTimeout(timer), resolve(t)));
    child.stdin.end(String(text).slice(0, 600));
  });
  const w = String(out).toLowerCase().match(/\b(picture|clip|sound)\b/)?.[1];
  return w ?? "picture";
}
