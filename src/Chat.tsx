import { useEffect, useRef, useState } from "react";
import { copyText } from "./copy";
import { Icon } from "./icons";
import { src } from "./Item";
import { modelOf, type CardProposal } from "./make";
import type { Node } from "./types";

/**
 * The conversation with Claude for this project, in the right panel. What you send in the chat box moves here. It is the history: what was asked, what
 * Claude said, which pictures it looked at, and the cards it made (click one to go to it). The board is the result.
 */

/** An earlier conversation of this project: what it started with, when it was put away, how many messages. */
export type PastChat = { title: string; at?: string; count: number };

export type ChatMessage = { role: "user" | "claude"; text: string; at?: string; tools?: { name: string; detail: string }[]; cards?: CardProposal[]; made?: string[]; error?: string };

export function Chat({
  messages,
  live,
  writing,
  ready,
  onGo,
  onClear,
  onCheck,
  nodeOf,
  tabs,
  past = [],
  onResume,
}: {
  past?: PastChat[];
  onResume?: (i: number) => void;
  tabs?: React.ReactNode;
  onCheck: () => void;
  nodeOf: (id: string) => Node | undefined;
  messages: ChatMessage[];
  live: { text: string; tools: { name: string; detail: string }[] } | null;
  writing: boolean;
  ready: { ready: boolean; reason?: string; bin?: string; signing?: boolean } | null;
  onGo: (id: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const [showPast, setShowPast] = useState(false);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, live?.text, live?.tools.length]);
  return (
    <aside className="inspector chat" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => (e.target as Element).closest("input, textarea") && e.stopPropagation()}>
      <div className="chat-head">{tabs}</div>
      <div className="chat-sub">
        <span>{showPast ? "Earlier conversations" : "This project's conversation"}</span>
        <span className="chat-sub-actions">
          {past.length ? (
            <button className={`ghost${showPast ? " on" : ""}`} onClick={() => setShowPast((v) => !v)} title="Open an earlier conversation" disabled={writing}>
              {Icon.history} {past.length}
            </button>
          ) : null}
          <button
            className="ghost"
            onClick={() => {
              setShowPast(false);
              onClear();
            }}
            title="Put this conversation away (it stays under the clock) and start a fresh one"
            disabled={writing || (!messages.length && !showPast)}
          >
            New chat
          </button>
        </span>
      </div>
      {showPast ? (
        <div className="chat-past">
          {past.map((c, i) => (
            <button
              key={i}
              onClick={() => {
                setShowPast(false);
                onResume?.(i);
              }}
            >
              <span className="chat-past-title">{c.title}</span>
              <span className="chat-past-when">
                {c.at ? new Date(c.at).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""} · {c.count} messages
              </span>
            </button>
          ))}
          <p className="ins-hint">Opening one puts the conversation you have now with these, so nothing is lost. Claude picks up where that one left off.</p>
        </div>
      ) : null}
      {ready && !ready.ready ? <SetupClaude reason={ready.reason} bin={ready.bin} pending={ready.signing} onCheck={onCheck} /> : null}
      <div className="chat-list">
        {messages.length || live ? null : (
          <p className="ins-hint">
            Select a shot, a card or a take, then say what you want in the bar below. Claude sees the block, its notes, the look and your named assets, and writes the prompt card for you.
          </p>
        )}
        {messages.map((m, i) => (
          <Message key={i} m={m} onGo={onGo} nodeOf={nodeOf} />
        ))}
        {live ? <Message m={{ role: "claude", text: live.text, tools: live.tools }} onGo={onGo} nodeOf={nodeOf} writing={writing} /> : null}
        <div ref={end} />
      </div>
    </aside>
  );
}

function Message({ m, onGo, nodeOf, writing }: { m: ChatMessage; onGo: (id: string) => void; nodeOf: (id: string) => Node | undefined; writing?: boolean }) {
  if (m.role === "user") return <div className="msg user">{m.text}</div>;
  return (
    <div className="msg claude">
      {m.tools?.length ? (
        <div className="msg-tools">
          {m.tools.map((t, i) => (
            <span key={i}>{t.name === "Read" ? `Looked at ${t.detail}` : `${t.name} ${t.detail}`}</span>
          ))}
        </div>
      ) : null}
      {m.text ? <div className="msg-text">{m.text.replace(/```film-board[\s\S]*?(```|$)/g, "").trim()}</div> : null}
      {writing && !m.text ? <div className="msg-text faint">Thinking</div> : null}
      {m.made?.length ? (
        <div className="msg-made">
          {m.made.map((id) => {
            const n = nodeOf(id);
            if (!n) return null;
            return (
              <button key={id} onClick={() => onGo(id)} title={n.made?.prompt}>
                {n.src ? n.type === "video" ? <video src={src(n.src)} muted /> : <img src={src(n.src)} alt="" /> : <span className="msg-made-wait" />}
              </button>
            );
          })}
        </div>
      ) : null}
      {m.cards?.map((c, i) => (
        <button key={i} className="msg-card" onClick={() => c.card && onGo(c.card)} disabled={!c.card}>
          <b>{c.title ?? "Prompt card"}</b>
          <span>
            {modelOf(c.model)?.name ?? c.model} · {c.kind === "video" ? "1 clip" : `${c.count ?? 4} takes`}
          </span>
          <span className="msg-card-prompt">{c.prompt}</span>
        </button>
      ))}
      {m.error ? <div className="msg-error">{m.error === "login" ? "Claude Code is not signed in yet (see above)." : m.error}</div> : null}
    </div>
  );
}

/** How to connect Claude: a one-time sign-in to Claude Code on this Mac, with your own Claude account. */
/** Sign Claude Code in: the sign-in page opens in the browser, and this waits until it is done (up to 5 minutes). */
export async function signInClaude(): Promise<boolean> {
  const r = await fetch("/api/agent/login", { method: "POST", headers: { "x-film-board": "1" } });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Could not start the sign-in");
  window.dispatchEvent(new Event("claude-signing"));
  for (let i = 0; i < 150; i++) {
    await new Promise((ok) => setTimeout(ok, 2000));
    const s = (await fetch("/api/setup").then((x) => x.json()).catch(() => null)) as { agent?: { ready?: boolean } } | null;
    if (s?.agent?.ready) return true;
  }
  return false;
}

function SetupClaude({ reason, bin, pending, onCheck }: { reason?: string; bin?: string; pending?: boolean; onCheck: () => void }) {
  const command = `"${bin ?? "claude"}" auth login`;
  const [state, setState] = useState<"" | "waiting" | "failed">(pending ? "waiting" : "");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    const on = () => setState("waiting");
    window.addEventListener("claude-signing", on);
    return () => window.removeEventListener("claude-signing", on);
  }, []);
  const send = () => {
    setSending(true);
    setErr("");
    void fetch("/api/agent/login/code", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ code: code.trim() }) })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        if (!r.ok) throw new Error(j.error ?? "That did not work");
        setCode("");
        setState("");
        onCheck();
      })
      .catch((e) => setErr(String(e.message ?? e)))
      .finally(() => setSending(false));
  };
  const go = () => {
    setState("waiting");
    void signInClaude()
      .then((ok) => (setState(ok ? "" : "failed"), onCheck()))
      .catch(() => setState("failed"));
  };
  return (
    <div className="chat-setup">
      <b>{reason === "missing" ? "Claude Code is not on this Mac" : "Connect Claude once"}</b>
      {reason === "missing" ? (
        <p>Install the Claude desktop app (it brings Claude Code along), then reopen Shutta.</p>
      ) : (
        <>
          <p>Claude in the board runs on your own Claude account, through the Claude Code that comes with the Claude app. Sign it in once.</p>
          <div className="chat-setup-actions">
            <button onClick={go} disabled={state === "waiting"}>
              {state === "waiting" ? "Waiting for the browser" : "Sign in with Claude"}
            </button>
          </div>
          {state === "waiting" ? (
            <>
              <p>The Claude sign-in page is open in your browser. Approve it there. If the page shows a code, copy it and paste it here.</p>
              <div className="chat-setup-actions">
                <input
                  className="chat-setup-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && code.trim() && !sending && send()}
                  placeholder="Paste the code from the Claude page"
                  spellCheck={false}
                  autoComplete="off"
                />
                <button onClick={send} disabled={!code.trim() || sending}>
                  {sending ? "Connecting" : "Connect"}
                </button>
              </div>
              {err ? <p className="chat-setup-err">{err}</p> : null}
            </>
          ) : null}
          {state === "failed" ? (
            <>
              <p>That did not finish. You can also paste this in Terminal and follow the browser:</p>
              <code>{command}</code>
              <div className="chat-setup-actions">
                <CopyButton text={command} />
                <button onClick={onCheck}>Check again</button>
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      onClick={() =>
        void copyText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        })
      }
    >
      {done ? "Copied" : "Copy the command"}
    </button>
  );
}
