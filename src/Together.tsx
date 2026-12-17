import { useEffect, useRef, useState } from "react";
import { copyText } from "./copy";
import { onPresence, type Person } from "./live";
import { FI } from "./flowIcons";
import { Pop } from "./Pop";
import type { Node } from "./types";

/**
 * Working together on one board, like Figma. The host's Mac serves the board; Share makes an invite link (through
 * a tunnel, see electron/share.mjs). Everyone with it open sends where their cursor is, which page they are on and
 * what they selected; everyone else sees them live. Edits arrive as file changes, like any save.
 */

/** People are told apart by soft tones from the theme (--peer-1 to --peer-8 in theme.css). */
const COLORS = Array.from({ length: 8 }, (_, i) => `var(--peer-${i + 1})`);
/** Colours saved before the theme tokens, mapped onto them. */
const OLD = ["#ff5a8a", "#bf5af2", "#30d158", "#64d2ff", "#ffd60a", "#ff6482", "#5e5ce6", "#66d4cf"];
const tone = (c: string) => (OLD.includes(c) ? COLORS[OLD.indexOf(c)] : c);

export type Me = { id: string; name: string; color: string };

export function getMe(): Me | null {
  try {
    const m = JSON.parse(localStorage.getItem("me") ?? "null") as Me | null;
    return m?.name ? m : null;
  } catch {
    return null;
  }
}

export function makeMe(name: string): Me {
  const me = { id: crypto.randomUUID().slice(0, 12), name: name.trim().slice(0, 40), color: COLORS[Math.floor(Math.random() * COLORS.length)] };
  localStorage.setItem("me", JSON.stringify(me));
  return me;
}

/** Tell the others where I am. Sent at most 20 times a second; the last call always arrives. */
let pending: Record<string, unknown> | null = null;
let timer = 0;
export function sendPresence(me: Me | null, data: Record<string, unknown>) {
  if (!me) return;
  pending = { ...(pending ?? {}), ...data, id: me.id, name: me.name, color: me.color };
  if (timer) return;
  timer = window.setTimeout(() => {
    timer = 0;
    const body = pending;
    pending = null;
    void fetch("/api/presence", { method: "POST", body: JSON.stringify(body), keepalive: true }).catch(() => {});
  }, 50);
}

/** Everyone else with this board open, fresh within the last 20 seconds. */
export function usePeople(board: string, me: Me | null) {
  const [people, setPeople] = useState<Map<string, Person>>(new Map());
  useEffect(() => {
    const off = onPresence((p) => {
      if (p.id === me?.id || p.board !== board) return;
      setPeople((m) => {
        const next = new Map(m);
        if (p.gone) next.delete(p.id);
        else next.set(p.id, { ...p, at: Date.now() });
        return next;
      });
    });
    const sweep = setInterval(() => {
      setPeople((m) => {
        const now = Date.now();
        if (![...m.values()].some((p) => now - p.at > 20000)) return m;
        return new Map([...m].filter(([, p]) => now - p.at <= 20000));
      });
    }, 5000);
    return () => {
      off();
      clearInterval(sweep);
    };
  }, [board, me?.id]);
  return people;
}

/** Live cursors with names, and what each person has selected, in their colour. Drawn in board coordinates. */
export function Cursors({ people, page, byId }: { people: Map<string, Person>; page: string; byId: Map<string, Node> }) {
  return (
    <>
      {[...people.values()]
        .filter((p) => p.page === page)
        .map((p) => (
          <div key={p.id}>
            {p.selected.map((id) => {
              const n = byId.get(id);
              return n ? <div key={id} className="peer-sel" style={{ left: n.x, top: n.y, width: n.w, height: n.h, borderColor: tone(p.color) }} /> : null;
            })}
            {p.cursor ? (
              <div className="peer-cursor" style={{ left: p.x, top: p.y }}>
                <svg viewBox="0 0 16 16" width="16" height="16">
                  <path d="M2 1.5 L13.5 8 L8.2 9.2 L5.6 14.5 Z" style={{ fill: tone(p.color), stroke: "var(--surface)" }} strokeWidth="0.8" strokeLinejoin="round" />
                </svg>
                <span style={{ background: tone(p.color) }}>{p.name}</span>
              </div>
            ) : null}
          </div>
        ))}
    </>
  );
}

/** Who is here: one circle each (click to go where they are looking). */
export function People({ people, me, onGo }: { people: Map<string, Person>; me: Me | null; onGo: (p: Person) => void }) {
  const list = [...people.values()];
  if (!list.length) return null;
  return (
    <div className="people">
      {list.slice(0, 5).map((p) => (
        <button key={p.id} className="person" style={{ background: tone(p.color) }} onClick={() => onGo(p)} title={`${p.name}${p.guest ? " (invited)" : ""}: go to where they are`}>
          {p.name.slice(0, 1).toUpperCase()}
        </button>
      ))}
      {list.length > 5 ? <span className="person more">+{list.length - 5}</span> : null}
      {me ? (
        <span className="person me" style={{ background: tone(me.color) }} title={`You: ${me.name}`}>
          {me.name.slice(0, 1).toUpperCase()}
        </span>
      ) : null}
    </div>
  );
}

type ShareStatus = { on: boolean; url: string | null; invites: { token: string; board: string; link: string | null }[] };

/** Share this project: an invite link (made once, reused), who is here, and stopping or revoking. */
export function SharePop({ board, boardName, people, onClose }: { board: string; boardName: string; people: Map<string, Person>; onClose: () => void }) {
  const [status, setStatus] = useState<ShareStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  // opens under the share button; closes on a click outside it or Esc (Pop), the button itself toggles it
  const [at] = useState(() => document.querySelector(".share-btn")?.getBoundingClientRect() ?? new DOMRect(window.innerWidth - 360, 8, 0, 32));
  useEffect(() => {
    void fetch(`/api/share?board=${encodeURIComponent(board)}`)
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => {});
  }, [board]);
  const link = status?.invites.find((i) => i.board === board)?.link ?? null;
  const invite = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/share", { method: "POST", body: JSON.stringify({ board }) });
      const d = (await r.json()) as { link?: string; error?: string };
      if (!r.ok || !d.link) throw new Error(d.error ?? "Could not start sharing");
      copyText(d.link);
      setCopied(true);
      setStatus((await (await fetch(`/api/share?board=${encodeURIComponent(board)}`)).json()) as ShareStatus);
    } catch (err) {
      setError(String((err as Error).message ?? err));
    }
    setBusy(false);
  };
  const stop = async () => setStatus((await (await fetch(`/api/share?board=${encodeURIComponent(board)}`, { method: "DELETE" })).json()) as ShareStatus);
  const revoke = async (token: string) => {
    setStatus((await (await fetch(`/api/share?board=${encodeURIComponent(board)}&token=${encodeURIComponent(token)}`, { method: "DELETE" })).json()) as ShareStatus);
    setCopied(false);
  };
  const here = [...people.values()];
  return (
    <Pop at={at} align="end" onClose={onClose} keep=".share-btn" className="share-pop">
      <div className="share-title">Share {boardName}</div>
      <p className="share-sub">Anyone with the link can open this project and work on it with you, live, in Shutta or a browser. It works while Shutta is open on this Mac; what they make uses your ElevenLabs credits and your Claude.</p>
      {link ? (
        <div className="share-link">
          <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          <button
            className="primary"
            onClick={() => {
              copyText(link);
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : (
        <button className="primary wide" disabled={busy} onClick={() => void invite()}>
          {busy ? "Opening a link…" : status?.invites.some((i) => i.board === board) ? "Share again" : "Make an invite link"}
        </button>
      )}
      {error ? <p className="share-error">{error}</p> : null}
      <div className="share-here">
        <span>Here now</span>
        {here.length ? (
          here.map((p) => (
            <div key={p.id} className="share-person">
              <i style={{ background: tone(p.color) }} />
              {p.name}
              {p.guest ? <small>invited</small> : null}
            </div>
          ))
        ) : (
          <div className="share-person empty">Just you</div>
        )}
      </div>
      {status?.on || status?.invites.some((i) => i.board === board) ? (
        <div className="share-foot">
          {status?.on ? <button onClick={() => void stop()}>Stop sharing</button> : null}
          {status?.invites
            .filter((i) => i.board === board)
            .map((i) => (
              <button key={i.token} onClick={() => void revoke(i.token)} title="The link stops working; a new one can be made">
                Turn this link off
              </button>
            ))}
        </div>
      ) : null}
    </Pop>
  );
}

/**
 * The first time: your name (so the others see who is who), then start. On this Mac you can also start a project
 * or join one someone shared; someone who opened an invite link only needs their name.
 */
export function Welcome({ guest, boardName, onDone, onNew, onJoin }: { guest: boolean; boardName: string; onDone: (me: Me) => void; onNew?: () => void; onJoin?: (link: string) => Promise<string | null> }) {
  const [name, setName] = useState("");
  const [joining, setJoining] = useState(false);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const ready = name.trim().length > 0;
  const done = () => ready && onDone(makeMe(name));
  return (
    <div className="welcome">
      <div className="welcome-card" onPointerDown={(e) => e.stopPropagation()}>
        <div className="welcome-mark" aria-label="Shutta">{FI.app}</div>
        <h1>{guest ? `You are invited to ${boardName}` : "Welcome to Shutta"}</h1>
        <p>{guest ? "Your name shows next to your cursor, so the others know who is who." : "Break films down, plan yours shot by shot, make it with AI. Your name shows when you work with others."}</p>
        <input autoFocus placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !joining && done()} />
        {joining ? (
          <>
            <input placeholder="Paste the invite link" value={link} onChange={(e) => setLink(e.target.value)} />
            {error ? <p className="welcome-error">{error}</p> : null}
            <button
              className="primary wide"
              disabled={!ready || !link.trim()}
              onClick={async () => {
                const me = makeMe(name);
                const err = await onJoin?.(link.trim());
                if (err) return setError(err);
                onDone(me);
              }}
            >
              Join
            </button>
            <button className="ghost wide" onClick={() => setJoining(false)}>
              Back
            </button>
          </>
        ) : guest ? (
          <button className="primary wide" disabled={!ready} onClick={done}>
            Join
          </button>
        ) : (
          <>
            <button className="primary wide" disabled={!ready} onClick={done}>
              Open my projects
            </button>
            <div className="welcome-row">
              <button
                disabled={!ready}
                onClick={() => {
                  done();
                  onNew?.();
                }}
              >
                Start a new project
              </button>
              <button disabled={!ready} onClick={() => setJoining(true)}>
                Join with an invite link
              </button>
            </div>
          </>
        )}
        {/* first start only: who makes it and how early it is, quietly, under everything else */}
        {guest ? null : (
          <p className="welcome-note">
            Shutta is made by one person and is still an early alpha, so some things will not work yet. Tell me with Feedback at the top right, or change it yourself: it is{" "}
            <a href="https://github.com/marcomargittai/shutta" target="_blank" rel="noreferrer">
              open source
            </a>
            .
          </p>
        )}
      </div>
    </div>
  );
}

/** Join a project someone shared: paste their invite link; it opens in its own window. */
export function JoinDialog({ onJoin, onClose }: { onJoin: (link: string) => Promise<string | null>; onClose: () => void }) {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="welcome" onPointerDown={onClose}>
      <div className="welcome-card" onPointerDown={(e) => e.stopPropagation()}>
        <h1>Join a shared project</h1>
        <p>Paste the invite link someone sent you. Their project opens in its own window.</p>
        <input autoFocus placeholder="https://….trycloudflare.com/?invite=…" value={link} onChange={(e) => setLink(e.target.value)} />
        {error ? <p className="welcome-error">{error}</p> : null}
        <button
          className="primary wide"
          disabled={!link.trim()}
          onClick={async () => {
            const err = await onJoin(link.trim());
            if (err) setError(err);
            else onClose();
          }}
        >
          Join
        </button>
      </div>
    </div>
  );
}
