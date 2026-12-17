import { useEffect, useRef, useState } from "react";
import "./chat.css";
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

export type ChatMessage = {
  role: "user" | "claude";
  text: string;
  at?: string;
  tools?: { name: string; detail: string }[];
  cards?: CardProposal[];
  made?: string[];
  error?: string;
  /** Files sent with a user message (data-relative paths, in media/<board>/chat/). */
  files?: string[];
  /** Seconds Claude thought before its first words. */
  thought?: number;
  /** Board items this reply added or changed (still there when it finished), in board order. */
  changed?: string[];
  /** Of those, the ones it added. */
  fresh?: string[];
  /** How many board changes the reply made (as the receipt counts them). */
  count?: number;
  /** Reverts exactly this reply's board changes (this session only; gone after a reload). Resolves with how many were kept because they changed since. */
  undo?: () => Promise<number>;
  /** Undone: and how many changes were kept because they had changed since. */
  undone?: { kept: number };
};

/** One question Claude asks before a big job (a ```film-board-ask block). */
type Ask = { question: string; why?: string; options: { label: string; hint?: string; suggested?: boolean }[]; other?: boolean };

/** The question block in a reply, if there is one. */
function askOf(text: string): Ask | null {
  const m = text.match(/```film-board-ask\s*([\s\S]*?)```/);
  if (!m) return null;
  try {
    const a = JSON.parse(m[1]) as Partial<Ask>;
    if (typeof a.question !== "string" || !a.question.trim()) return null;
    const options = (Array.isArray(a.options) ? a.options : []).filter((o) => o && typeof o.label === "string" && o.label.trim()).slice(0, 6);
    return { question: a.question.trim(), why: typeof a.why === "string" ? a.why : undefined, options, other: a.other !== false };
  } catch {
    return null;
  }
}

/** What Claude wrote, without its blocks (board changes and questions). */
const prose = (text: string) => text.replace(/```film-board[\s\S]*?(```|$)/g, "").trim();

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
  extra,
  composer,
  onAnswer,
  onFocusBox,
  selection = [],
  empty,
  body,
}: {
  /** What an empty conversation shows instead of the board's line and ideas (beside the Studio). */
  empty?: React.ReactNode;
  /** Something else in the panel's place under its header (the Studio's Annotations tab). */
  body?: React.ReactNode;
  /** What is selected on the board (it goes with the next message): the empty chat suggests what to ask about it. */
  selection?: Node[];
  /** The box you ask in, at the bottom of the panel. */
  composer?: React.ReactNode;
  /** Small icon controls for the header (follow Claude, Claude's model). */
  extra?: React.ReactNode;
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
  /** An answer to Claude's question: sent as the next message. */
  onAnswer?: (text: string) => void;
  /** "Something else": put the cursor in the chat box. */
  onFocusBox?: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [showPast, setShowPast] = useState(false);
  const clock = useThinkClock(live);
  // Follow the conversation down while you are at the bottom; once you scroll up to read, it stays put and a pill
  // offers the way back. Sending a message always brings you back down.
  const stuck = useRef(true);
  const [away, setAway] = useState(false);
  const seen = useRef(messages.length);
  // A smooth scroll down is on its way: its own scroll events do not count as you scrolling up.
  const going = useRef(false);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const sent = messages.length > seen.current && messages[messages.length - 1]?.role === "user";
    seen.current = messages.length;
    if (sent) stuck.current = true;
    if (stuck.current) {
      if (sent) going.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior: sent ? "smooth" : "auto" });
      setAway(false);
    } else setAway(true);
  }, [messages, live?.text, live?.tools.length]);
  const onScroll = () => {
    const el = list.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (going.current && !bottom) return;
    going.current = false;
    stuck.current = bottom;
    if (bottom) setAway(false);
    else if (el.scrollHeight - el.scrollTop - el.clientHeight > 400) setAway(true);
  };
  const toLatest = () => {
    const el = list.current;
    if (!el) return;
    stuck.current = true;
    going.current = true;
    setAway(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };
  const ideas = suggestionsFor(selection);
  const canAsk = !writing && !live && !(ready && !ready.ready) && !!onAnswer;
  // The last reply's question is open until something is sent after it.
  const lastClaude = messages.length && messages[messages.length - 1].role === "claude" ? messages.length - 1 : -1;
  return (
    <aside
      className="inspector chat"
      // round 9: files dropped anywhere on Claude's panel go to its box (not onto the board under it)
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        if (![...e.dataTransfer.types].includes("Files") || (e.target as Element).closest(".composer-wrap")) return;
        e.preventDefault();
        e.stopPropagation();
        const box = (e.currentTarget as Element).querySelector(".composer-wrap");
        if (!box) return;
        const dt = new DataTransfer();
        for (const f of e.dataTransfer.files) dt.items.add(f);
        box.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      }}
      onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => (e.target as Element).closest("input, textarea") && e.stopPropagation()}>
      {/* one row: the tabs, then the icons (follow, earlier chats, new chat), then × (src/rail.css) */}
      <div className="chat-head one-row">
        {tabs}
        <span className="chat-head-gap" />
        <span className="chat-sub-actions">
          {extra}
          {past.length ? (
            <button className={`ghost has-n${showPast ? " on" : ""}`} onClick={() => setShowPast((v) => !v)} title="Open an earlier conversation" disabled={writing}>
              {Icon.history} {past.length}
            </button>
          ) : null}
          <button
            className="ghost"
            onClick={() => {
              setShowPast(false);
              onClear();
            }}
            title="New chat"
            aria-label="New chat"
            disabled={writing || (!messages.length && !showPast)}
          >
            {Icon.compose}
          </button>
        </span>
      </div>
      {showPast ? <div className="chat-sub">Earlier conversations</div> : null}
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
        </div>
      ) : null}
      {body ? <div className="chat-body">{body}</div> : null}
      {body ? null : ready && !ready.ready ? <SetupClaude reason={ready.reason} bin={ready.bin} pending={ready.signing} onCheck={onCheck} /> : null}
      {body ? null : (
      <div className="chat-list" ref={list} onScroll={onScroll} onWheel={() => (going.current = false)}>
        {messages.length || live ? null : empty ? (
          canAsk || !ready || ready.ready ? empty : null
        ) : (
          <div className="chat-empty">
            <p className="chat-empty-line">{selection.length ? `Ask about ${selection.length === 1 ? "this" : `these ${selection.length}`}, or anything on the board` : "Ask Claude anything about this board"}</p>
            {canAsk ? (
              <div className="chat-ideas">
                {ideas.map((t) => (
                  <button key={t} className="chat-idea" onClick={() => onAnswer?.(t)} title="Send this to Claude">
                    {Icon.sparkle}
                    <span>{t}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
        {messages.map((m, i) => (
          <Message
            key={i}
            m={m}
            onGo={onGo}
            nodeOf={nodeOf}
            answer={m.role === "claude" && i !== lastClaude && messages[i + 1]?.role === "user" ? messages[i + 1].text : undefined}
            open={i === lastClaude && !writing && !live}
            onAnswer={onAnswer}
            onFocusBox={onFocusBox}
          />
        ))}
        {live ? <Message m={{ role: "claude", text: live.text, tools: live.tools }} onGo={onGo} nodeOf={nodeOf} writing={writing} clock={clock} /> : null}
        {away ? (
          <button className="chat-latest" onClick={toLatest} title="Jump to the latest">
            <span className="chat-latest-arrow">{Icon.up}</span>
            {writing ? "Claude is writing" : "Latest"}
          </button>
        ) : null}
      </div>
      )}
      {composer && !body ? <div className="chat-compose">{composer}</div> : null}
    </aside>
  );
}

/** A few things worth asking about what is selected (sent as they are on click). None of them spends credits. */
function suggestionsFor(sel: Node[]): string[] {
  const isShot = (n: Node) => n.type === "image" && !!n.shot;
  const one = sel.length === 1 ? sel[0] : undefined;
  if (!sel.length) return ["What is on this page?", "Tidy this page into sections", "What should we make next?"];
  if (sel.every(isShot))
    return one ? ["Write a prompt that recreates this shot", "Fill in the missing shot facts", "Find shots like this on Cosmos"] : ["Start a film from these", "Fill in the missing shot facts", "What do these shots have in common?"];
  if (one?.type === "section") {
    const what = one.wall ? "wall" : "section";
    return [`Summarise this ${what}`, `Turn this ${what} into a shot list`, `What is missing in this ${what}?`];
  }
  if (one?.type === "image") return ["Describe this picture", "Write a prompt that recreates this", "Find more like this on Cosmos"];
  if (one?.type === "video") return ["Describe what happens in this clip", "Write a prompt that recreates this", "Find more like this on Cosmos"];
  if (one?.type === "note" || one?.type === "text") return ["Turn this into a shot list", "Tighten this note", "What would you add?"];
  if (one?.type === "link") return ["Break this film down into shots", "What is this?"];
  if (sel.every((n) => n.type === "image" || n.type === "video")) return ["Compare these", "What do these have in common?", "Group these into a section"];
  return ["Summarise these", "Group these into a section"];
}

/** While Claude works: seconds since the message went, and how long it thought before its first words. */
function useThinkClock(live: { text: string; tools: unknown[] } | null) {
  const start = useRef(0);
  const first = useRef(0);
  const [, tick] = useState(0);
  const on = !!live;
  useEffect(() => {
    if (!on) {
      start.current = 0;
      first.current = 0;
      return;
    }
    start.current = Date.now();
    first.current = 0;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [on]);
  if (live?.text && start.current && !first.current) first.current = Date.now();
  const secs = start.current ? Math.max(0, Math.round(((first.current || Date.now()) - start.current) / 1000)) : 0;
  return { secs, done: !!first.current };
}

/** A tool call in plain words: "Read call-notes.txt", "Searched Cosmos for night rain". */
export function stepLabel(t: { name: string; detail: string }) {
  const d = t.detail.trim();
  const tool = t.name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, "");
  const said = (verb: string, what = d) => (what ? `${verb} ${what}` : verb);
  if (t.name === "Read") return said("Read", d || "a file");
  if (t.name === "Glob") return said("Looked for", d || "files");
  if (t.name === "Grep") return said("Searched the files for", d);
  if (t.name === "WebFetch") return said("Opened", d || "a page");
  if (t.name === "WebSearch") return said("Searched the web for", d);
  if (t.name === "ToolSearch") return "Got its tools ready";
  if (/cosmos_view_images/.test(tool)) return "Looked at Cosmos shots";
  if (/cosmos_similar/.test(tool)) return "Found similar shots on Cosmos";
  if (/cosmos_search_clusters/.test(tool)) return said("Searched Cosmos boards for", d);
  if (/cosmos_search/.test(tool)) return said("Searched Cosmos for", d);
  if (/cosmos_(list_my|my_library|list_cluster)/.test(tool)) return "Went through your Cosmos";
  const name = tool.replace(/^cosmos_/, "").replace(/_/g, " ");
  return said(name.charAt(0).toUpperCase() + name.slice(1), d);
}

/** Steps in a row, the same step said once with a count. */
function stepsOf(tools: { name: string; detail: string }[]) {
  const out: { label: string; n: number }[] = [];
  for (const t of tools) {
    const label = stepLabel(t);
    const last = out[out.length - 1];
    if (last?.label === label) last.n++;
    else out.push({ label, n: 1 });
  }
  return out;
}

function Steps({ tools, live, thought, title }: { tools: { name: string; detail: string }[]; live?: { secs: number; done: boolean }; thought?: number; title?: string }) {
  const [open, setOpen] = useState(false);
  const steps = stepsOf(tools);
  const secs = live ? live.secs : thought;
  const thinking = live && !live.done;
  if (live)
    return (
      <div className="cs-steps live">
        <div className={`cs-think${thinking ? " on" : ""}`}>{thinking ? `Thinking ${secs}s` : `Thought for ${secs}s`}</div>
        {steps.length ? (
          <ol className="cs-list">
            {steps.map((s, i) => (
              <li key={i} className={i === steps.length - 1 ? "now" : ""}>
                <span className="cs-dot" />
                <span className="cs-label">{s.label}</span>
                {s.n > 1 ? <span className="cs-n">×{s.n}</span> : null}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    );
  if (!steps.length && secs === undefined) return null;
  const summary = [secs !== undefined ? `Thought for ${secs}s` : "", title ? `Built ${title}` : "", steps.length ? `${tools.length} ${tools.length === 1 ? "step" : "steps"}` : ""].filter(Boolean).join(" · ");
  return (
    <div className="cs-steps">
      {steps.length ? (
        <button className={`cs-fold${open ? " open" : ""}`} onClick={() => setOpen((v) => !v)} title={open ? "Fold the steps" : "Show the steps"}>
          <span>{summary}</span>
          <span className="cs-caret">{Icon.chevron}</span>
        </button>
      ) : (
        <div className="cs-think">{summary}</div>
      )}
      {open ? (
        <ol className="cs-list">
          {steps.map((s, i) => (
            <li key={i}>
              <span className="cs-dot" />
              <span className="cs-label">{s.label}</span>
              {s.n > 1 ? <span className="cs-n">×{s.n}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

/** Claude's one question before a big job: numbered choices, a free answer, or skip. */
function AskCard({ ask, answer, open, onAnswer, onFocusBox }: { ask: Ask; answer?: string; open: boolean; onAnswer?: (text: string) => void; onFocusBox?: () => void }) {
  if (answer !== undefined || !open)
    return (
      <div className="cs-ask done">
        <div className="cs-ask-q">{ask.question}</div>
        {answer !== undefined ? <div className="cs-ask-a">{answer}</div> : null}
      </div>
    );
  return (
    <div className="cs-ask">
      <div className="cs-ask-q">{ask.question}</div>
      {ask.why ? <div className="cs-ask-why">{ask.why}</div> : null}
      <div className="cs-ask-opts">
        {ask.options.map((o, i) => (
          <button key={i} className="cs-ask-opt" onClick={() => onAnswer?.(o.label)}>
            <span className="cs-ask-n">{i + 1}</span>
            <span className="cs-ask-body">
              <span className="cs-ask-label">
                {o.label}
                {o.suggested ? <i>Suggested</i> : null}
              </span>
              {o.hint ? <small>{o.hint}</small> : null}
            </span>
          </button>
        ))}
        {ask.other ? (
          <button className="cs-ask-opt other" onClick={() => onFocusBox?.()}>
            <span className="cs-ask-n">{ask.options.length + 1}</span>
            <span className="cs-ask-body">
              <span className="cs-ask-label">Something else</span>
            </span>
          </button>
        ) : null}
      </div>
      <div className="cs-ask-foot">
        <button className="ghost" onClick={() => onAnswer?.("Skip, your call")}>
          Skip
        </button>
      </div>
    </div>
  );
}

const TYPE_NAME: Partial<Record<Node["type"], string>> = { section: "Section", note: "Note", text: "Text", image: "Picture", video: "Clip", link: "Link", audio: "Sound", sound: "Sound", generate: "Prompt card", swatch: "Swatch", doc: "Document" };
const TYPE_ICON: Partial<Record<Node["type"], React.ReactNode>> = { section: Icon.section, note: Icon.note, text: Icon.text, image: Icon.image, video: Icon.film, link: Icon.link, audio: Icon.sound, sound: Icon.sound };

function titleOf(n: Node) {
  if (n.type === "section") return n.title || "Section";
  if (n.type === "note" || n.type === "text") return (n.text ?? "").split("\n")[0].slice(0, 60) || TYPE_NAME[n.type]!;
  if (n.type === "link") return n.text || n.url || "Link";
  return n.caption?.split("\n")[0].slice(0, 60) || (n.name ? `@${n.name}` : (n.src?.split("/").pop() ?? TYPE_NAME[n.type] ?? n.type));
}

type Row = { id: string; icon: React.ReactNode; title: string; sub: string; fresh: boolean };

/**
 * One row per thing the reply made or changed: a section with what is in it, cards changed inside one section
 * (12 shot facts filled in a breakdown), or a single card.
 */
function rowsOf(ids: string[], fresh: Set<string>, nodeOf: (id: string) => Node | undefined): Row[] {
  const here = ids.map(nodeOf).filter((n): n is Node => !!n);
  const has = new Set(here.map((n) => n.id));
  const topOf = (n: Node) => {
    let t = n;
    for (let i = 0; i < 20 && t.in && has.has(t.in); i++) t = nodeOf(t.in) ?? t;
    return t;
  };
  const groups = new Map<string, Node[]>();
  for (const n of here) {
    const t = topOf(n);
    // Loose cards inside a section that was not itself changed are told as one group of that section.
    const key = t.type !== "section" && t.in && !has.has(t.in) ? `in:${t.in}` : t.id;
    groups.set(key, [...(groups.get(key) ?? []), n]);
  }
  const rows: Row[] = [];
  for (const [key, list] of groups) {
    if (key.startsWith("in:")) {
      const sec = nodeOf(key.slice(3));
      if (list.length === 1 || !sec) {
        for (const n of list) rows.push({ id: n.id, icon: TYPE_ICON[n.type] ?? Icon.note, title: titleOf(n), sub: `${TYPE_NAME[n.type] ?? n.type}${sec ? ` in ${titleOf(sec)}` : ""}`, fresh: fresh.has(n.id) });
        continue;
      }
      const anyNew = list.some((n) => fresh.has(n.id));
      rows.push({ id: sec.id, icon: Icon.section, title: titleOf(sec), sub: `${list.length} ${list.length === 1 ? "item" : "items"} ${anyNew ? "added" : "changed"}`, fresh: anyNew });
      continue;
    }
    const top = nodeOf(key)!;
    const inside = list.length - 1;
    rows.push({ id: top.id, icon: TYPE_ICON[top.type] ?? Icon.note, title: titleOf(top), sub: top.type === "section" ? `Section · ${inside} ${inside === 1 ? "item" : "items"}` : (TYPE_NAME[top.type] ?? top.type), fresh: fresh.has(top.id) });
  }
  // Sections first, then the biggest groups.
  return rows.sort((a, b) => Number(nodeOf(b.id)?.type === "section") - Number(nodeOf(a.id)?.type === "section"));
}

function BoardChanges({ m, nodeOf, onGo }: { m: ChatMessage; nodeOf: (id: string) => Node | undefined; onGo: (id: string) => void }) {
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const fresh = new Set(m.fresh ?? []);
  const rows = m.undone ? [] : rowsOf(m.changed ?? [], fresh, nodeOf);
  const count = m.count ?? 0;
  if (!rows.length && !count) return null;
  const shown = more ? rows : rows.slice(0, 3);
  const added = rows.some((r) => r.fresh);
  return (
    <div className="cs-changes">
      {rows.length ? (
        <>
          <div className="cs-changes-head">{added ? "Added to your board" : "Changed on your board"}</div>
          {shown.map((r) => (
            <button key={r.id} className="cs-row" onClick={() => onGo(r.id)} title="Show it on the board">
              <span className="cs-row-icon">{r.icon}</span>
              <span className="cs-row-text">
                <b>{r.title}</b>
                <small>
                  {r.fresh ? <i className="cs-new">New</i> : null}
                  {r.sub}
                </small>
              </span>
              <span className="cs-row-go">Show</span>
            </button>
          ))}
          {rows.length > 3 && !more ? (
            <button className="cs-more" onClick={() => setMore(true)}>
              Show {rows.length - 3} more
            </button>
          ) : null}
        </>
      ) : null}
      {count ? (
        <div className="cs-changes-foot">
          {m.undone ? (
            <span>Undone{m.undone.kept ? ` · ${m.undone.kept} kept, changed since` : ""}</span>
          ) : (
            <>
              <span>
                {count} board {count === 1 ? "change" : "changes"}
              </span>
              {m.undo ? (
                <>
                  <span>·</span>
                  <button
                    className="cs-undo"
                    disabled={busy}
                    title="Undo what this reply changed on the board"
                    onClick={() => {
                      setBusy(true);
                      void m.undo!().finally(() => setBusy(false));
                    }}
                  >
                    Undo
                  </button>
                </>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** A file sent to Claude: its name and a short type (TXT, PDF, PNG). */
export function FileChip({ path, onRemove, busy, error }: { path: string; onRemove?: () => void; busy?: boolean; error?: boolean }) {
  const name = path.split("/").pop() ?? path;
  const ext = (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "file").toUpperCase();
  return (
    <span className={`cs-file${busy ? " busy" : ""}${error ? " error" : ""}`} title={error ? `${name} could not be uploaded` : name}>
      <span className="cs-file-name">{name}</span>
      <span className="cs-file-type">{busy ? "…" : ext}</span>
      {onRemove ? (
        <button className="cs-file-x" onClick={onRemove} title="Remove">
          {Icon.close}
        </button>
      ) : null}
    </span>
  );
}

function Message({
  m,
  onGo,
  nodeOf,
  writing,
  clock,
  answer,
  open = false,
  onAnswer,
  onFocusBox,
}: {
  m: ChatMessage;
  onGo: (id: string) => void;
  nodeOf: (id: string) => Node | undefined;
  writing?: boolean;
  clock?: { secs: number; done: boolean };
  answer?: string;
  open?: boolean;
  onAnswer?: (text: string) => void;
  onFocusBox?: () => void;
}) {
  if (m.role === "user")
    return (
      <div className="msg user">
        {m.files?.length ? (
          <div className="cs-files">
            {m.files.map((f) => (
              <FileChip key={f} path={f} />
            ))}
          </div>
        ) : null}
        {m.text}
      </div>
    );
  const text = prose(m.text);
  const ask = writing ? null : askOf(m.text);
  const built = (m.fresh ?? []).map(nodeOf).find((n) => n?.type === "section");
  return (
    <div className="msg claude">
      {clock ? <Steps tools={m.tools ?? []} live={clock} /> : <Steps tools={m.tools ?? []} thought={m.thought} title={built && !m.undone ? titleOf(built) : undefined} />}
      {text ? <div className="msg-text">{text}</div> : null}
      {ask ? <AskCard ask={ask} answer={answer} open={open} onAnswer={onAnswer} onFocusBox={onFocusBox} /> : null}
      {m.made?.length ? (
        <div className="msg-made">
          {m.made.map((id) => {
            const n = nodeOf(id);
            if (!n) return null;
            return (
              <button key={id} onClick={() => onGo(id)} title={n.name ? `@${n.name}` : undefined}>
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
      <BoardChanges m={m} nodeOf={nodeOf} onGo={onGo} />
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
