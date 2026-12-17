import { useEffect, useRef, useState } from "react";
import { dropLook, fileLook, useChatRefs, useChatCards, type ChatFile } from "./chatRefs";
import { FI } from "./flowIcons";
import { small } from "./Item";
import { MentionField, type MentionHandle } from "./Mentions";
import { pictureThumb } from "./NodeTabs";
import { deconstruct, filmPart, gives, kindName } from "./ports";
import type { Node } from "./types";

/**
 * The chat bar at the bottom of the board, after ElevenLabs Flows: one line to ask Claude. Sending it opens Claude as
 * the right panel with the message (the bar goes away while the panel is open, and comes back when it closes). What
 * is selected goes with the message, shown as small chips in the bar.
 */

const IDEAS = ["What is on this page?", "Find shots like the ones on this page...", "Start a film from the clips here..."];

/**
 * What to propose for the selection (round 4): what the selected nodes lack or what comes next, most useful first.
 * A clip that already has its picture, clip and sound is never offered "Turn this into a clip".
 */
export function suggest(sel: Node[]): string[] {
  if (!sel.length) return IDEAS;
  const out: string[] = [];
  const clips = sel.filter((n) => !!filmPart(n));
  const stills = sel.filter((n) => n.type === "image" && n.src && !filmPart(n));
  const made = sel.filter((n) => !!n.made);
  const texts = sel.filter((n) => n.type === "note" || n.type === "text");
  if (clips.length > 1) out.push(`Start a film from these ${clips.length} clips`);
  if (sel.length === 1) {
    const n = sel[0];
    if (filmPart(n)) {
      if (!deconstruct(n)) out.push("Break this shot down");
      if (gives(n, "sound") && !n.shot?.stems) out.push("Split the sound into its parts");
      if (gives(n, "sound") && n.shot?.voice && !/none/i.test(String(n.shot.voice))) out.push("Isolate the voice");
      out.push("Find shots like this");
      if (deconstruct(n)) out.push("Write a prompt from this");
      out.push("Remake this shot in our look");
    } else if (n.type === "image" && n.src) {
      out.push("Turn this into a 5 s clip");
      if (!n.made) out.push("Write a prompt from this");
      out.push("Find pictures like this");
    }
    if (n.made && n.made.kind === "image") out.push("Make 4 versions");
    if (n.made && !n.made.prompt?.trim()) out.unshift("Write the prompt for this");
    if (n.type === "audio") out.push("Find a clip this sound fits");
    if (n.type === "section") out.push("Find shots that would fit this film", "Tighten this film");
  } else {
    if (stills.length > 1) out.push(`Make a clip from these ${stills.length} pictures`);
    if (made.length) out.push("Make 4 versions of each");
    out.push("Find shots like these", "Group these into a film");
  }
  if (texts.length && out.length < 5) out.push("Turn this text into a prompt");
  return [...new Set(out)];
}

/** What Apple Vision sees in a picture or a film's frame (`/api/look`), once per src and moment. */
const looks = new Map<string, Promise<string[]>>();
function lookOf(src: string, t?: number): Promise<string[]> {
  const key = `${src}@${t ?? ""}`;
  if (!looks.has(key))
    looks.set(
      key,
      fetch(`/api/look?src=${encodeURIComponent(src)}${t !== undefined ? `&t=${t}` : ""}`)
        .then((r) => r.json())
        .then((d: { words?: string[] }) => (d.words ?? []).slice(0, 8))
        .catch(() => []),
    );
  return looks.get(key)!;
}

const FACT_KEYS = ["what", "camera", "light", "role", "voice", "sound", "words", "text"];
/**
 * What the selection shows, for the proposals: per node its kind and name, its shot facts or prompt, its words and
 * whether its sound is split yet, and when it has no facts, what Apple Vision sees in it (looked up once per src).
 */
export async function describe(sel: Node[]): Promise<string> {
  const lines = await Promise.all(
    sel.slice(0, 6).map(async (n) => {
      const part = filmPart(n);
      const facts = n.shot ? FACT_KEYS.filter((k) => n.shot![k] !== undefined && String(n.shot![k]).trim() && !/^\s*none\s*$/i.test(String(n.shot![k]))).map((k) => `${k}: ${String(n.shot![k]).slice(0, 160)}`) : [];
      const prompt = n.made?.prompt || (n.type === "note" || n.type === "text" ? n.text : "") || "";
      const bits = [`${kindName(n)}${n.name ? ` @${n.name}` : ""}${n.caption ? ` "${n.caption.split("\n")[0].slice(0, 80)}"` : n.title ? ` "${n.title}"` : ""}`];
      if (facts.length) bits.push(facts.join("; "));
      if (prompt) bits.push(`prompt: ${prompt.slice(0, 300)}`);
      else if (!facts.length && deconstruct(n)) bits.push(`reads as: ${deconstruct(n).slice(0, 300)}`);
      if (gives(n, "sound")) bits.push(n.shot?.stems || n.type === "audio" ? "sound: split into parts" : "sound: not split yet");
      else if (part || n.type === "image") bits.push("no sound");
      if (n.made && !n.src) bits.push("not made yet");
      if (!facts.length && !prompt) {
        const src = n.type === "image" && n.src ? n.src : part?.film;
        if (src) {
          const seen = await Promise.race([lookOf(src, n.type === "image" ? undefined : (part?.from ?? 0) + 0.1), new Promise<string[]>((r) => setTimeout(() => r([]), 1200))]);
          if (seen.length) bits.push(`looks like: ${seen.join(", ")}`);
        }
      }
      return `- ${bits.join(". ")}`;
    }),
  );
  return lines.join("\n") + (sel.length > 6 ? `\n- and ${sel.length - 6} more` : "");
}

/** Ask the board's Claude (small model, one shot) for proposals, or the rest of a typed sentence. */
async function askSuggest(context: string, typed = ""): Promise<string[]> {
  const r = await fetch("/api/suggest", { method: "POST", body: JSON.stringify({ context, typed }) });
  const d = (await r.json()) as { lines?: string[] };
  return d.lines ?? [];
}

/** Selected nodes as chips: one per node up to three, else grouped by kind ("3 clips"). */
type Chip = { key: string; ids: string[]; name: string; thumb?: string; icon: React.ReactNode };
function chipsOf(sel: Node[]): Chip[] {
  // a clip's chip shows its picked still (round 5)
  const thumb = (n: Node) => {
    const part = filmPart(n);
    if (part) return pictureThumb(n, 64) ?? small(part.film, 64, part.from + 0.1);
    if (n.type === "image" && n.src && !/\.(pdf|svg)$/i.test(n.src)) return small(n.src, 64);
    return undefined;
  };
  const icon = (n: Node) => (filmPart(n) ? FI.video : n.type === "audio" ? FI.sound : n.type === "image" ? FI.image : n.type === "section" ? FI.section : FI.note);
  const name = (n: Node) => (n.name ? `@${n.name}` : n.type === "section" ? n.title || "Section" : n.caption?.split("\n")[0] || (n.type === "note" ? (n.text ?? "").split("\n")[0] : "") || kindName(n));
  if (sel.length <= 3) return sel.map((n) => ({ key: n.id, ids: [n.id], name: name(n), thumb: thumb(n), icon: icon(n) }));
  const groups = new Map<string, Node[]>();
  for (const n of sel) {
    const k = kindName(n);
    groups.set(k, [...(groups.get(k) ?? []), n]);
  }
  return [...groups].map(([k, list]) => ({ key: k, ids: list.map((n) => n.id), name: list.length === 1 ? name(list[0]) : `${list.length} ${k.toLowerCase()}${/s$/.test(k) ? "" : "s"}`, thumb: list.map(thumb).find(Boolean), icon: icon(list[0]) }));
}

/** Attached files as small rounded thumbnails (a picture its own picture, any other file its extension), × on hover. The files are the single source of truth. */
export function AttachThumbs({ files, setFiles, className = "" }: { files: ChatFile[]; setFiles: (fn: (f: ChatFile[]) => ChatFile[]) => void; className?: string }) {
  if (!files.length) return null;
  return (
    <span className={`fl-chat-att wrap ${className}`}>
      {files.map((f) => (
        <span key={f.key} className={`fl-chat-chip2${f.path ? "" : " busy"}${f.error ? " err" : ""}`} data-tip={f.error ? `${f.name}: could not bring it` : `${f.name}: goes with the message`}>
          {f.thumb ? <img src={f.thumb} alt="" draggable={false} /> : <span className="fl-chip-ic fl-chip-ext">{f.ext ?? "file"}</span>}
          <button
            aria-label={`Leave ${f.name} out`}
            data-tip="Leave out"
            onClick={() => {
              dropLook(f);
              setFiles((all) => all.filter((x) => x.key !== f.key));
            }}
          >
            {FI.close}
          </button>
        </span>
      ))}
    </span>
  );
}

export function ChatBar({ board, attached, writing, focus, onSend, onDetach }: { board: string; attached: Node[]; writing: boolean; focus: number; onSend: (text: string, files?: string[]) => void; onDetach: (id: string) => void }) {
  const [text, setText] = useState("");
  const [idea, setIdea] = useState(0);
  // proposals: the rules at once, then Claude's (grounded in what the selection shows) when they come; cached per selection
  const key = attached.map((n) => n.id).join(",");
  const [asked, setAsked] = useState<{ key: string; lines: string[] } | null>(null);
  const ideas = asked?.key === key && asked.lines.length ? asked.lines : suggest(attached);
  const [completion, setCompletion] = useState<{ typed: string; rest: string } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const context = useRef<{ key: string; text: Promise<string> } | null>(null);
  const contextFor = () => {
    if (context.current?.key !== key) context.current = { key, text: describe(attached) };
    return context.current.text;
  };
  useEffect(() => {
    setIdea(0);
    setDismissed(false);
    if (!attached.length) return;
    let live = true;
    void contextFor()
      .then((c) => askSuggest(c))
      .then((lines) => live && lines.length && setAsked({ key, lines }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // while typing: the ghost continues their sentence (a proposal that starts the same at once, Claude's after 300 ms)
  useEffect(() => {
    setDismissed(false);
    if (!text.trim()) return setCompletion(null);
    const low = text.toLowerCase();
    const local = ideas.find((x) => x.toLowerCase().startsWith(low) && x.length > text.length);
    setCompletion(local ? { typed: text, rest: local.slice(text.length) } : null);
    if (!attached.length || text.trim().split(/\s+/).length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      void contextFor()
        .then((c) => askSuggest(c, text))
        .then(([rest]) => {
          if (!live || !rest) return;
          setCompletion({ typed: text, rest: (/\s$/.test(text) ? "" : " ") + rest.replace(/^\s+/, "") });
        })
        .catch(() => {});
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const [files, setFiles] = useState<ChatFile[]>([]);
  const root = useRef<HTMLDivElement>(null);
  useChatRefs(root, board, setFiles);
  useChatCards(root, setFiles);
  const input = useRef<MentionHandle>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) input.current?.focus();
  }, [focus]);
  // files go with the next message (uploaded at once to media/<board>/chat, read by Claude, not put on the board)
  const attach = (list: File[]) => {
    for (const file of list) {
      const key = `${file.name}-${crypto.randomUUID().slice(0, 6)}`;
      setFiles((f) => [...f, { key, name: file.name, ...fileLook(file) }]);
      void fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/chat`)}&name=${encodeURIComponent(file.name)}`, { method: "POST", body: file })
        .then(async (r) => {
          if (!r.ok) throw new Error(String(r.status));
          const { path } = (await r.json()) as { path: string };
          setFiles((f) => f.map((x) => (x.key === key ? { ...x, path } : x)));
        })
        .catch(() => setFiles((f) => f.map((x) => (x.key === key ? { ...x, error: true } : x))));
    }
  };
  const ready = files.filter((f) => f.path).map((f) => f.path!);
  const uploading = files.some((f) => !f.path && !f.error);
  const can = (!!text.trim() || ready.length > 0) && !uploading;
  const send = () => {
    if (!can) return;
    onSend(text.trim() || "Here are some files.", ready.length ? ready : undefined);
    setText("");
    files.forEach(dropLook);
    setFiles([]);
  };
  const chips = chipsOf(attached);
  // round 6 (N1): a card just added to the chat lights up its chip here for a moment, so you see it went in
  const had = useRef(new Set<string>());
  const [lit, setLit] = useState<Set<string>>(new Set());
  useEffect(() => {
    const now = new Set(attached.map((n) => n.id));
    const fresh = [...now].filter((id) => !had.current.has(id));
    had.current = now;
    if (!fresh.length) return;
    setLit(new Set(chips.filter((c) => c.ids.some((id) => fresh.includes(id))).map((c) => c.key)));
    const t = window.setTimeout(() => setLit(new Set()), 950);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = ideas[idea % Math.max(1, ideas.length)] ?? "";
  // the ghost after the caret: the proposal on show (nothing typed) or the rest of what they are typing
  const ghost = dismissed || text.includes("@[") ? "" : !text ? shown : completion?.typed === text ? completion.rest : "";
  return (
    <div
      ref={root}
      className="fl-chat"
      onPointerDown={(e) => e.stopPropagation()}
      onDragOver={(e) => {
        if ([...e.dataTransfer.types].includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        attach([...e.dataTransfer.files]);
        input.current?.focus();
      }}
    >
      {writing ? (
        <span className="fl-chat-ic">
          <span className="cp-dot" />
        </span>
      ) : null}
      {chips.length ? (
        <span className="fl-chat-att">
          {chips.map((c) => (
            <span key={c.key} className={`fl-chat-chip2${lit.has(c.key) ? " lit" : ""}`} data-tip={`${c.name}: goes with the message`}>
              {c.thumb ? <img src={c.thumb} alt="" draggable={false} /> : <span className="fl-chip-ic">{c.icon}</span>}
              {c.ids.length > 1 ? <span className="fl-chip-n">{c.ids.length}</span> : null}
              <button aria-label={`Leave ${c.name} out`} data-tip="Leave out" onClick={() => c.ids.forEach(onDetach)}>
                {FI.close}
              </button>
            </span>
          ))}
        </span>
      ) : null}
      <AttachThumbs files={files} setFiles={setFiles} />
      <span className="fl-chat-field">
        <MentionField
          ref={input}
          value={text}
          label="Ask Claude"
          onChange={setText}
          onPaste={(e) => {
            const pasted = [...e.clipboardData.files];
            if (pasted.length) (e.preventDefault(), attach(pasted));
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
            // ⌥Tab or ↓: the next proposal (nothing typed)
            if (((e.key === "Tab" && e.altKey) || e.key === "ArrowDown") && !text && ideas.length > 1) {
              e.preventDefault();
              setDismissed(false);
              setIdea((i) => (i + 1) % ideas.length);
              return;
            }
            // Tab accepts the ghost: it fills the field, the caret at the end
            if (e.key === "Tab" && ghost) {
              e.preventDefault();
              setText(text + ghost.replace(/\.\.\.$/, ""));
              setCompletion(null);
              return;
            }
            if (e.key === "Escape") {
              // Esc lets go of the ghost first, then of the field
              if (ghost) setDismissed(true);
              else e.currentTarget.blur();
            }
          }}
        />
        {ghost ? (
          <span key={text ? "typing" : shown} className={`fl-chat-hint${text ? " cont" : ""}`} aria-hidden>
            <span className="fl-ghost-typed">{text}</span>
            {ghost}
            <kbd className="fl-chat-tab">Tab</kbd>
          </span>
        ) : null}
      </span>
      <button className="fl-chat-btn" data-tip="Attach files for Claude to read" aria-label="Attach files" onClick={() => picker.current?.click()}>
        {FI.clip}
      </button>
      <button className={`fl-chat-send${can ? " ready" : ""}`} aria-label="Send" disabled={!can} onClick={send}>
        {FI.up}
      </button>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          attach([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
