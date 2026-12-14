import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./icons";
import { src } from "./Item";
import { cleanParams, MODELS, modelOf, priceKey, type Model } from "./make";
import { useDismiss } from "./dismiss";
import { useMentionPicker } from "./Mentions";
import { FileChip } from "./Chat";
import type { Node } from "./types";

/**
 * The chat box at the bottom. What you select on the board is attached (shift-click attaches more): pictures, takes,
 * a shot or a prompt card. Enter asks Claude, which writes the card, runs it and can change the board. ⌘Enter runs
 * the attached card again, or runs your words as a prompt without Claude. Model and settings sit behind two small
 * buttons; with a card attached they change that card, otherwise they are what the next card starts with.
 */

export type Setup = { key: boolean; agent: { ready: boolean; reason?: string; signing?: boolean } };
export type Draft = { model?: string; params?: Record<string, string | number | boolean>; count?: number };

/**
 * The chat box at the bottom. What you select is attached (shift-click attaches more). Enter asks Claude: it makes
 * the picture or changes the board. ⌘Enter runs your own words as the prompt, no Claude (with nothing typed and a
 * made picture selected: more versions of it). Under the text, each setting is a small chip with a short menu; the
 * choices are remembered, so a new picture never jumps to an expensive setting on its own.
 */
/**
 * Whether what is typed will make a picture (and so cost credits). Nothing typed, a link, a question or a board
 * instruction ("add", "organise", "move", "break down"...) costs nothing, so no price shows for them. A description
 * of a picture, or Again on a made picture, shows its price.
 */
export function costsCredits(text: string, again: boolean) {
  const t = text.trim();
  if (!t) return again;
  if (/https?:\/\//i.test(t) || /\?\s*$/.test(t)) return false;
  return !/^(please\s+)?(add|put|organi[sz]e|arrange|sort|tidy|clean|move|group|ungroup|delete|remove|rename|label|name|fill|write|explain|describe|summari[sz]e|compare|break|copy|duplicate|find|search|show|open|go|select|list|check|what|why|how|where|who|which|when|can|could|would|should|is|are|do|does|tell|help|make\s+(a\s+)?(note|section|page|recipe|list|plan))\b/i.test(t);
}

/** The Claude models the chat can use, like the model menu in Claude. */
export const CLAUDE_MODELS = [
  { id: "claude-opus-5-5", name: "Opus 5.5", about: "Most capable, for complex work" },
  { id: "claude-sonnet-5-5", name: "Sonnet 5.5", about: "Smart and fast, for everyday tasks" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", about: "Fastest, for quick edits and answers" },
];
/** How hard Claude thinks before it answers: more is slower and better on hard work. */
export const EFFORTS = [
  { id: "low", name: "Low" },
  { id: "medium", name: "Medium" },
  { id: "high", name: "High" },
  { id: "xhigh", name: "Extra high" },
  { id: "max", name: "Max" },
];
export const claudeName = (id: string) => CLAUDE_MODELS.find((m) => m.id === id)?.name ?? "Opus 5.5";

type Credits = { balance: { left: number; limit: number } | null; prices: Record<string, number> };

/** Credits left and the prices learned so far; read again every minute and when the window comes back. */
function useCredits(on: boolean) {
  const [credits, setCredits] = useState<Credits | null>(null);
  useEffect(() => {
    if (!on) return;
    const read = () => {
      void fetch("/api/credits")
        .then((r) => r.json())
        .then(setCredits)
        .catch(() => {});
    };
    read();
    const t = setInterval(read, 60_000);
    window.addEventListener("focus", read);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", read);
    };
  }, [on]);
  return credits;
}

/**
 * Credits: a small ring for how much is left this period, and the price of the next run beside it. Click the ring for
 * the exact numbers. Prices are learned from your own runs (ElevenLabs does not tell them in advance).
 */
function CreditsRing({ balance, each, rough, runs }: { balance: { left: number; limit: number }; each?: number; rough: boolean; runs: number }) {
  const [open, setOpen] = useState(false);
  const ring = useRef<HTMLButtonElement>(null);
  const closeRing = useCallback(() => setOpen(false), []);
  useDismiss(open, ".cp-ring, .cp-credits-pop", closeRing);
  const share = balance.limit ? Math.max(0, Math.min(1, balance.left / balance.limit)) : 0;
  const r = 7;
  const c = 2 * Math.PI * r;
  return (
    <span className="cp-credits">
      {each !== undefined ? (
        <b title={rough ? "ElevenLabs credits, a rough guess: what this model cost with other settings" : `About ${short(each)} ElevenLabs credits per version, from your earlier runs`}>
          {rough ? "~" : "≈ "}
          {short(each * runs)}
        </b>
      ) : null}
      <button ref={ring} className="cp-ring" onClick={() => setOpen((o) => !o)} title={`${Math.round(share * 100)}% of your ElevenLabs credits left (pictures, clips and sound; Claude is separate)`}>
        <svg viewBox="0 0 18 18" width="18" height="18">
          <circle cx="9" cy="9" r={r} className="cp-ring-bg" />
          <circle cx="9" cy="9" r={r} className={`cp-ring-fg${share < 0.15 ? " low" : ""}`} strokeDasharray={`${c * share} ${c}`} transform="rotate(-90 9 9)" />
        </svg>
      </button>
      {open ? (
        <Float anchor={ring} className="cp-credits-pop" onClick={() => setOpen(false)}>
          ElevenLabs: <b>{balance.left.toLocaleString()}</b> of {balance.limit.toLocaleString()} credits left · {Math.round(share * 100)}%. They pay for pictures, clips and sound; the chat with Claude does not use them.
          {each !== undefined ? (
            <span>
              The next run: {rough ? "roughly " : "about "}
              {Math.round(each * runs).toLocaleString()} credits ({runs} {runs === 1 ? "version" : "versions"})
            </span>
          ) : null}
        </Float>
      ) : null}
    </span>
  );
}

/** 12431 -> 12.4k, 480 -> 480. */
function short(n: number) {
  const r = Math.round(n);
  return r >= 10_000 ? `${Math.round(r / 1000)}k` : r >= 1000 ? `${(r / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(r);
}

export function Composer({
  attached,
  made,
  draft,
  setup,
  writing,
  receipt,
  focus,
  strip,
  onAdd,
  onAsk,
  onRun,
  onDraft,
  onDetach,
  onStop,
  onChat,
  onSetup,
  askOnly,
  chatShown = false,
  onDismiss,
  board,
}: {
  /** The board: files dropped in the box are uploaded to media/<board>/chat/ for Claude to read. */
  board?: string;
  /** The conversation is open in the right panel: the line above the bar is not needed. */
  chatShown?: boolean;
  /** Hide the line with Claude's last answer. */
  onDismiss?: () => void;
  attached: Node[];
  made?: Node;
  draft: Draft;
  setup: Setup | null;
  writing: boolean;
  receipt: string;
  focus: number;
  strip: boolean;
  /** The + menu: things to put on the board. */
  onAdd: (what: "note" | "text" | "section" | "file" | "shot" | "strip") => void;
  /** Ask Claude; `files` are data-relative paths of files sent with the message (Claude reads them). */
  onAsk: (text: string, files?: string[]) => void;
  onRun: (words: string) => void;
  onDraft: (d: Draft) => void;
  onDetach: (id: string) => void;
  onStop: () => void;
  onChat: () => void;
  onSetup: () => void;
  /** A locked page: you can ask Claude about it, nothing is made. */
  askOnly?: boolean;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus) input.current?.focus();
  }, [focus]);
  const closePop = useCallback(() => setOpen(""), []);
  useDismiss(!!open, ".cp-chip-wrap, .cp-float", closePop);
  // Claude's last answer clears itself a few seconds after Claude stops writing.
  const [faded, setFaded] = useState("");
  useEffect(() => {
    if (writing) return setFaded("");
    if (!receipt) return;
    const t = setTimeout(() => setFaded(receipt), 6000);
    return () => clearTimeout(t);
  }, [receipt, writing]);
  const picker = useMentionPicker(input, setText);
  const model = modelOf(draft.model);
  const params = draft.params ?? {};
  const set = (patch: Draft) => onDraft({ ...draft, ...patch });
  const setParam = (name: string, v: string | number | boolean | undefined) => {
    const next = { ...params };
    if (v === undefined || v === "") delete next[name];
    else next[name] = v;
    set({ params: model ? cleanParams(model.id, next) : next });
  };
  const count = draft.count ?? (model?.kind === "video" ? 1 : 4);
  const credits = useCredits(setup?.key ?? false);
  // What the next run would cost: the chosen model, or (with nothing typed) more versions of the selected picture.
  const costOf = model ? priceKey(model.id, params) : made?.made && !text.trim() ? priceKey(made.made.model, made.made.params) : "";
  // The price learned for exactly these settings, or (rough) what the same model cost with other settings.
  const exact = costOf ? credits?.prices[costOf] : undefined;
  const sameModel = costOf && exact === undefined ? Object.entries(credits?.prices ?? {}).filter(([k]) => k.split("|")[0] === costOf.split("|")[0]).map(([, v]) => v) : [];
  const each = exact ?? (sameModel.length ? sameModel.reduce((a, b) => a + b, 0) / sameModel.length : undefined);
  const costs = costsCredits(text, !!made);
  const rough = exact === undefined && each !== undefined;
  const runs = model?.kind === "video" || (!model && made?.made?.kind === "video") ? 1 : count;
  const claude = !setup || setup.agent.ready;
  const missing = setup && (!setup.key || !setup.agent.ready);
  // Files for Claude: dropped, pasted or picked; uploaded at once, sent with the next message. Not put on the board.
  const [files, setFiles] = useState<{ key: string; name: string; path?: string; error?: boolean }[]>([]);
  const [dropping, setDropping] = useState(false);
  const picker2 = useRef<HTMLInputElement>(null);
  const attach = (list: File[]) => {
    if (!board || !list.length) return;
    for (const file of list) {
      const key = `${file.name}-${crypto.randomUUID().slice(0, 6)}`;
      setFiles((f) => [...f, { key, name: file.name }]);
      void fetch(`/api/upload?path=${encodeURIComponent(`media/${board}/chat`)}&name=${encodeURIComponent(file.name)}`, { method: "POST", body: file })
        .then(async (r) => {
          if (!r.ok) throw new Error(String(r.status));
          const { path } = (await r.json()) as { path: string };
          setFiles((f) => f.map((x) => (x.key === key ? { ...x, path } : x)));
        })
        .catch(() => setFiles((f) => f.map((x) => (x.key === key ? { ...x, error: true } : x))));
    }
    input.current?.focus();
  };
  const uploading = files.some((f) => !f.path && !f.error);
  const ready = files.filter((f) => f.path).map((f) => f.path!);
  const hasFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes("Files");
  const send = () => {
    const t = text.trim();
    if ((!t && !ready.length) || uploading) return;
    if (claude || askOnly) onAsk(t || "Here are some files.", ready.length ? ready : undefined);
    else onRun(t);
    setText("");
    if (claude || askOnly) setFiles([]);
    if (input.current) input.current.style.height = "";
  };
  const run = () => {
    if (askOnly) return;
    onRun(text.trim());
    setText("");
  };
  const voice = useVoice((said) => {
    setText((t) => (t ? `${t} ${said}` : said));
    input.current?.focus();
  });
  const toggle = (key: string) => setOpen(open === key ? "" : key);
  // The settings, folded behind one chip: its label is the few that matter (ratio, size, versions), the menu holds all.
  const summary = [
    ...(model?.params ?? [])
      .filter((p) => p.options && ["aspect_ratio", "resolution", "quality", "duration_secs"].includes(p.name))
      .map((p) => ({ name: p.name, v: params[p.name] ?? p.default }))
      .filter(({ v }) => v !== undefined && v !== "auto")
      .map(({ name, v }) => show(name, v!)),
    ...(model?.kind === "video" ? [] : [`×${count}`]),
  ].join(" · ");

  return (
    <div
      className={`composer-wrap${dropping ? " cs-dropping" : ""}`}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onDragOver={(e) => {
        if (!board || !hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!(e.currentTarget as Element).contains(e.relatedTarget as globalThis.Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!board || !hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropping(false);
        attach([...e.dataTransfer.files]);
      }}
    >
      {(writing || (receipt && faded !== receipt)) && !chatShown ? (
        <div className="cp-status">
          {writing ? <span className="cp-dot" /> : null}
          <span className="cp-status-text">{writing && !receipt ? "Claude is reading the board" : receipt}</span>
          <button className="cp-link" onClick={onChat} title="Open the conversation  ⌘J">
            Chat
          </button>
          {!writing && onDismiss ? (
            <button className="icon cp-status-x" onClick={onDismiss} title="Hide">
              {Icon.close}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="composer">
        {attached.length ? (
          <div className="cp-attached">
            {attached.map((n) => (
              <span key={n.id} className="cp-att" title={(n.type === "image" || n.type === "video") && n.src ? (n.name ? `@${n.name}` : undefined) : label(n)}>
                {(n.type === "image" || n.type === "video") && n.src ? <img src={src(n.src)} alt="" /> : <span className="cp-att-icon">{n.type === "section" ? Icon.section : Icon.note}</span>}
                {(n.type === "image" || n.type === "video") && n.src ? null : <span className="cp-att-name">{label(n)}</span>}
                <button className="cp-att-x" onClick={() => onDetach(n.id)} title="Leave this out of the message" aria-label="Leave this out">
                  {Icon.close}
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {files.length ? (
          <div className="cs-files">
            {files.map((f) => (
              <FileChip key={f.key} path={f.path ?? f.name} busy={!f.path && !f.error} error={f.error} onRemove={() => setFiles((all) => all.filter((x) => x.key !== f.key))} />
            ))}
          </div>
        ) : null}
        {board ? (
          <input
            ref={picker2}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              attach([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
        ) : null}
        {picker.popup}
        <textarea
          ref={input}
          className="cp-input"
          rows={1}
          value={text}
          onPaste={(e) => {
            const pasted = [...e.clipboardData.files];
            if (!board || !pasted.length) return;
            e.preventDefault();
            attach(pasted);
          }}
          placeholder={askOnly ? "Ask Claude about this page" : claude ? (attached.length ? "Say what to make from this, or what to change" : "Say what you want to see, or ask Claude anything") : "Describe the picture to make"}
          onChange={(e) => {
            setText(e.target.value);
            picker.check();
            e.target.style.height = "auto";
            e.target.style.height = `${Math.min(160, e.target.scrollHeight)}px`;
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (picker.keys(e)) return;
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              run();
            } else if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            } else if (e.key === "Escape") {
              if (writing) onStop();
              (e.target as HTMLTextAreaElement).blur();
            }
          }}
        />
        <div className="cp-foot">
          {askOnly && board ? (
            <button className="cp-chip" onClick={() => picker2.current?.click()} title="Send a file to Claude (or drop it here)">
              {Icon.plus}
            </button>
          ) : null}
          {askOnly ? null : (
            <Pop id="add" open={open} onToggle={toggle} label="" icon={Icon.plus} title="Add to the board, or a file for Claude">
              <div className="cp-choices add-choices">
                {(
                  [
                    ["note", Icon.note, "Text", "T"],
                    ["section", Icon.section, "Section", "F"],
                    ["file", Icon.image, "Image or video", "⇧⌘K"],
                  ] as const
                ).map(([what, icon, name, key]) => (
                  <button
                    key={what}
                    onClick={() => {
                      onAdd(what);
                      setOpen("");
                    }}
                  >
                    <span className="add-name">
                      {icon} {name}
                    </span>
                    {key ? <kbd>{key}</kbd> : null}
                  </button>
                ))}
                {board ? (
                  <button
                    onClick={() => {
                      setOpen("");
                      picker2.current?.click();
                    }}
                    title="Claude reads it with your message; it does not go on the board. You can also drop or paste files in the box."
                  >
                    <span className="add-name">
                      {Icon.upload} File for Claude
                    </span>
                  </button>
                ) : null}
              </div>
            </Pop>
          )}
          {askOnly ? null : (
          <Pop id="model" open={open} onToggle={toggle} label={model ? model.name.replace(/^Google\s+/, "") : "Claude picks"} caret title={model ? `Model: ${model.name}` : "Model"}>
            <ModelList
              current={draft.model}
              allowAuto
              onPick={(m, kind) => {
                set(m ? { model: m.id, params: cleanParams(m.id, params), count: kind === "video" ? 1 : draft.count } : { model: undefined });
                setOpen("");
              }}
            />
            {credits?.balance ? (
              <div className="cp-models-credits">
                <CreditsRing balance={credits.balance} each={costs && each !== undefined ? each : undefined} rough={rough} runs={runs} />
                <span>
                  {credits.balance.left.toLocaleString()} of {credits.balance.limit.toLocaleString()} ElevenLabs credits left
                </span>
              </div>
            ) : null}
          </Pop>
          )}
          {askOnly ? null : (
            <Pop id="settings" open={open} onToggle={toggle} label={summary} icon={Icon.sliders} title={model ? `Settings for ${model.name}: ratio, size, versions and the rest` : "Versions per picture"} className="cp-set-chip">
              <div className="cp-settings">
                {model?.kind === "video" ? null : (
                  <div className="cp-setting">
                    <span>Versions</span>
                    <div className="cp-seg">
                      {[1, 2, 3, 4].map((n) => (
                        <button key={n} className={count === n ? "on" : ""} onClick={() => set({ count: n })}>
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {model ? <Settings model={model} params={params} onChange={(p) => set({ params: p })} /> : <p className="cp-note">Claude picks the model and its settings. Pick a model to set them yourself.</p>}
              </div>
            </Pop>
          )}
          {setup && !setup.key && !askOnly ? (
            <button className="cp-chip warn" onClick={onSetup}>
              Add ElevenLabs key
            </button>
          ) : null}
          {setup && !setup.agent.ready ? (
            <button className="cp-chip warn" onClick={onChat}>
              Sign Claude in
            </button>
          ) : null}
          <span className="cp-gap" />
          {credits?.balance && !askOnly && costs && text.trim() && each !== undefined ? <CreditsRing balance={credits.balance} each={each} rough={rough} runs={runs} /> : null}
          <button
            className={`icon cp-mic ${voice.state}`}
            title={voice.state === "denied" ? "Allow the microphone for Shutta in System Settings" : "Hold to talk  ⌥Space"}
            onPointerDown={voice.start}
            onPointerUp={voice.stop}
            onPointerLeave={() => voice.state === "listening" && voice.stop()}
          >
            {voice.state === "working" ? <span className="cp-dot" /> : Icon.mic}
          </button>
          {writing ? (
            <button className="icon cp-send" onClick={onStop} title="Stop  Esc">
              {Icon.stop}
            </button>
          ) : (
            <button className={`icon cp-send${(text.trim() || ready.length) && !uploading ? " ready" : ""}`} disabled={(!text.trim() && !ready.length) || uploading} onClick={send} title={claude ? (askOnly ? "Send to Claude  ↵" : "Send to Claude  ↵\n⌘↵ makes it from your words, without Claude\n⇧↵ new line") : "Make it  ↵"} aria-label={claude ? "Send to Claude" : "Make it"}>
              {Icon.up}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Claude's model and effort, a small chip in the chat header. */
export function ClaudePicker({ claudeModel, onClaudeModel, claudeEffort, onClaudeEffort }: { claudeModel: string; onClaudeModel: (id: string) => void; claudeEffort: string; onClaudeEffort: (id: string) => void }) {
  const [open, setOpen] = useState("");
  const closePop = useCallback(() => setOpen(""), []);
  useDismiss(!!open, ".cp-claude-wrap, .cp-float", closePop);
  const toggle = (key: string) => setOpen(open === key ? "" : key);
  return (
    <span className="cp-claude-wrap">
      <Pop id="claude" side="down" open={open} onToggle={toggle} label={`${claudeName(claudeModel)} · ${EFFORTS.find((e) => e.id === claudeEffort)?.name ?? "High"}`} caret title="Claude model and effort: Claude writes your prompts and changes the board">
        <div className="cp-claude">
          {CLAUDE_MODELS.map((m) => (
            <button key={m.id} className={m.id === claudeModel ? "on" : ""} onClick={() => (onClaudeModel(m.id), setOpen(""))}>
              <span>
                <b>{m.name}</b>
                <small>{m.about}</small>
              </span>
              {m.id === claudeModel ? <span className="cp-check">✓</span> : null}
            </button>
          ))}
          <div className="cp-effort-head">
            <b>Effort</b>
            <small>Higher thinks longer: slower, better on hard work</small>
          </div>
          <div className="cp-effort">
            {EFFORTS.map((e) => (
              <button key={e.id} className={e.id === claudeEffort ? "on" : ""} onClick={() => onClaudeEffort(e.id)}>
                {e.name}
              </button>
            ))}
          </div>
          <p>Claude writes your prompts and changes the board. Pictures and clips use the model in the bar below.</p>
        </div>
      </Pop>
    </span>
  );
}

const show = (name: string, v: string | number | boolean) => (name === "duration_secs" ? `${v} s` : name === "target_fps" ? `${v} fps` : String(v));

function label(n: Node) {
  if (n.type === "section") return n.title || (n.wall ? "Wall" : "Section");
  if (n.type === "swatch") return n.title || n.color || "Colour";
  if (n.type === "doc") return n.title || "Document";
  if (n.type === "text") return (n.text ?? "Text").split("\n")[0].slice(0, 30);
  if (n.type === "generate") return (n.caption || "Prompt card").split("\n")[0].slice(0, 30);
  if (n.type === "note") return (n.text ?? "Note").split("\n")[0].slice(0, 30);
  return n.name ? `@${n.name}` : n.caption?.split("\n")[0].slice(0, 30) || (n.type === "image" ? "Picture" : n.type === "video" ? "Clip" : n.type === "link" ? "Link" : n.type);
}

function Pop({ id, open, onToggle, label, title, icon, caret, alert, className = "", side = "up", children }: { id: string; open: string; onToggle: (id: string) => void; label: string; title: string; icon?: React.ReactNode; caret?: boolean; alert?: boolean; className?: string; side?: "up" | "down"; children: React.ReactNode }) {
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <div className={`cp-chip-wrap ${className}`}>
      <button ref={btn} className={`cp-chip${open === id ? " on" : ""}${alert ? " alert" : ""}`} onClick={() => onToggle(id)} title={title} aria-expanded={open === id}>
        {icon}
        {label ? <span className="cp-chip-value">{label}</span> : null}
        {caret ? <span className="cp-caret">{Icon.chevron}</span> : null}
      </button>
      {open === id ? (
        <Float anchor={btn} side={side} className="cp-pop">
          {children}
        </Float>
      ) : null}
    </div>
  );
}

/**
 * A menu or popover as an overlay: drawn on top of everything (portalled, fixed), next to the button that opens it,
 * and always whole inside the window. In the right panel it also stays inside the panel. Above the button first
 * (side "up"), or below it ("down"); it flips when the other side has more room, and scrolls when neither has enough.
 * Nothing under it moves. Closing (outside click, Esc) is the opener's: include ".cp-float" in its useDismiss.
 */
export function Float({ anchor, side = "up", className = "", onClick, children }: { anchor: RefObject<HTMLElement | null>; side?: "up" | "down"; className?: string; onClick?: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ left: 0, top: 0, visibility: "hidden" });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const a = anchor.current;
      if (!a) return;
      const r = a.getBoundingClientRect();
      const M = 8;
      const gap = 6;
      // the panel it opens from, when there is one (and it is wide enough to hold a menu), else the window
      const panel = a.closest(".inspector")?.getBoundingClientRect();
      const L = Math.max(M, panel && panel.width >= 220 ? panel.left + 6 : M);
      const R = Math.min(window.innerWidth - M, panel && panel.width >= 220 ? panel.right - 6 : window.innerWidth - M);
      const maxW = Math.max(160, R - L);
      el.style.maxWidth = `${maxW}px`;
      const w = Math.min(el.offsetWidth, maxW);
      const full = el.scrollHeight;
      const above = r.top - gap - M;
      const below = window.innerHeight - r.bottom - gap - M;
      const up = side === "up" ? full <= above || above >= below : !(full <= below || below >= above);
      const room = Math.max(80, up ? above : below);
      const h = Math.min(full, room);
      const want = side === "up" ? r.left : r.right - w;
      const left = Math.round(Math.max(L, Math.min(want, R - w)));
      const top = Math.round(up ? r.top - gap - h : r.bottom + gap);
      setStyle({ left, top, maxHeight: room, maxWidth: maxW });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, side]);
  return createPortal(
    <div ref={ref} className={`cp-float ${className}`} style={style} onClick={onClick} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      {children}
    </div>,
    document.body,
  );
}

function ModelList({ current, allowAuto, onPick }: { current?: string; allowAuto?: boolean; onPick: (m: Model | null, kind: "image" | "video") => void }) {
  const [q, setQ] = useState("");
  const [more, setMore] = useState(false);
  const match = (m: Model) => !q || `${m.name} ${m.id} ${m.best ?? ""}`.toLowerCase().includes(q.toLowerCase());
  return (
    <div className="cp-models">
      <input autoFocus placeholder="Find a model" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="cp-models-list">
        {allowAuto && !q ? (
          <button className={!current ? "on" : ""} onClick={() => onPick(null, "image")}>
            <b>Claude picks</b>
            <span>The best model for what you ask, with its settings</span>
          </button>
        ) : null}
        {(["image", "video"] as const).map((kind) => {
          const list = (MODELS[kind] ?? []).filter((m) => (more || q || !m.utility) && match(m));
          if (!list.length) return null;
          return (
            <div key={kind}>
              <div className="cp-models-head">{kind === "image" ? "Image" : "Video"}</div>
              {list.map((m) => (
                <button key={m.id} className={m.id === current ? "on" : ""} onClick={() => onPick(m, kind)}>
                  <b>{m.name}</b>
                  <span>{m.best}</span>
                  {abilities(m) ? <i>{abilities(m)}</i> : null}
                </button>
              ))}
            </div>
          );
        })}
      </div>
      {!more && !q ? (
        <button className="cp-models-more" onClick={() => setMore(true)}>
          Show tools too: upscale, background, lip sync, edit video
        </button>
      ) : null}
    </div>
  );
}

/** Plain names for the settings models have. */
const NAMES: Record<string, string> = {
  aspect_ratio: "Aspect ratio",
  resolution: "Resolution",
  quality: "Quality",
  duration_secs: "Length (seconds)",
  generate_audio: "Sound",
  keep_audio: "Keep the sound",
  target_fps: "Frame rate",
  reasoning: "Thinking",
  mode: "Mode",
  creativity: "Creativity",
  cfg_scale: "Prompt strength",
  negative_prompt: "Avoid",
  camera_fixed: "Locked camera",
  multi_shots: "Several shots",
  background: "Background",
  frame_count: "Frames",
  frame_duration_ms: "Frame length (ms)",
  style_match: "Style match",
  enhance_prompt: "Improve the prompt",
};

/** What a model can do, in a few words, for the model list. */
export function abilities(m: Model) {
  const p = new Map((m.params ?? []).map((x) => [x.name, x]));
  const out: string[] = [];
  const res = p.get("resolution")?.options?.map(String) ?? [];
  if (res.length) out.push(res[res.length - 1]);
  if (p.has("quality")) out.push("quality");
  if (p.has("reasoning")) out.push("thinking");
  if (p.has("target_fps")) out.push("frame rate");
  const len = p.get("duration_secs")?.options?.map(Number) ?? [];
  if (len.length) out.push(`up to ${Math.max(...len)} s`);
  if (p.has("generate_audio")) out.push("sound");
  if (m.refs?.length) out.push(m.refs.includes("start_frame") ? "start frame" : "references");
  return out.join(" · ");
}

function Settings({ model, params, only, onChange }: { model: Model; params: Record<string, string | number | boolean>; only?: string[]; onChange: (p: Record<string, string | number | boolean>) => void }) {
  const set = (name: string, v: string | number | boolean | undefined) => {
    const next = { ...params };
    if (v === undefined || v === "") delete next[name];
    else next[name] = v;
    onChange(cleanParams(model.id, next));
  };
  const all = model.params ?? [];
  const list = only ? all.filter((p) => only.includes(p.name)) : all;
  const has = new Set(all.map((p) => p.name));
  return (
    <>
      {list.map((p) => {
        const value = params[p.name] ?? p.default;
        const label = NAMES[p.name] ?? p.name.replace(/_/g, " ");
        if (p.options)
          return (
            <div key={p.name} className="cp-setting">
              <span>{label}</span>
              <div className="cp-seg">
                {p.options.map((o) => (
                  <button key={String(o)} className={String(value) === String(o) ? "on" : ""} onClick={() => set(p.name, o)}>
                    {p.name === "target_fps" ? `${o} fps` : String(o)}
                  </button>
                ))}
              </div>
            </div>
          );
        if (p.type === "boolean")
          return (
            <button key={p.name} className="cp-row" onClick={() => set(p.name, !(value === true))}>
              <span>{label}</span>
              <span className={`cp-switch${value === true ? " on" : ""}`} />
            </button>
          );
        if (p.type === "number" && p.min !== undefined && p.max !== undefined)
          return (
            <div key={p.name} className="cp-setting">
              <span>
                {label} <b className="cp-value">{value === undefined ? "default" : String(value)}</b>
              </span>
              <input type="range" min={p.min} max={p.max} step={p.max - p.min <= 2 ? 0.05 : 1} value={Number(value ?? p.min)} onChange={(e) => set(p.name, Number(e.target.value))} />
            </div>
          );
        return (
          <div key={p.name} className="cp-setting">
            <span>{label}</span>
            <input defaultValue={value === undefined ? "" : String(value)} placeholder={p.name === "negative_prompt" ? "What must not appear" : "Optional"} onBlur={(e) => set(p.name, p.type === "number" ? (e.target.value ? Number(e.target.value) : undefined) : e.target.value)} />
          </div>
        );
      })}
      <div className="cp-setting">
        <span>Seed</span>
        <input
          defaultValue={params.seed === undefined ? "" : String(params.seed)}
          placeholder="Random. Use the same number to repeat a result"
          inputMode="numeric"
          onBlur={(e) => set("seed", /^\d+$/.test(e.target.value.trim()) ? Number(e.target.value.trim()) : undefined)}
        />
      </div>
      {!has.has("resolution") && !has.has("quality") ? (
        <p className="cp-note">
          {model.name} has no resolution or quality settings. For those, try GPT Image 2.5 (4K, quality up to max), Nano Banana Pro (4K) or Seedream 5.5 (3K).
        </p>
      ) : null}
    </>
  );
}

/**
 * Hold to talk: records while the button (or ⌥Space) is held, then local Whisper turns it into text.
 * The text lands in the box and waits for Enter, so you can read it first.
 */
export function useVoice(onText: (t: string) => void) {
  const [state, setState] = useState<"idle" | "listening" | "working" | "denied">("idle");
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const latest = useRef(onText);
  latest.current = onText;
  const start = async () => {
    if (rec.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream, { mimeType: "audio/webm" });
      chunks.current = [];
      r.ondataavailable = (e) => chunks.current.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        rec.current = null;
        const blob = new Blob(chunks.current, { type: "audio/webm" });
        if (blob.size < 2000) return setState("idle");
        setState("working");
        try {
          const res = await fetch("/api/transcribe", { method: "POST", body: blob });
          const d = (await res.json()) as { text?: string; error?: string };
          if (d.text) latest.current(d.text);
        } finally {
          setState("idle");
        }
      };
      rec.current = r;
      r.start();
      setState("listening");
    } catch {
      setState("denied");
    }
  };
  const stop = () => rec.current?.state === "recording" && rec.current.stop();
  useEffect(() => {
    // ⌥Space held anywhere (outside a text field) talks too.
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && e.altKey && !e.repeat) {
        e.preventDefault();
        void start();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.key === "Alt") stop();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { state, start: () => void start(), stop };
}
