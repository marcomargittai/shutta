import { useEffect, useRef, useState } from "react";
import { Pop } from "./Pop";
import "./feedback.css";

const feedbackIcon = (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round" strokeLinecap="round">
    {/* a small megaphone: tell us (not to be taken for Annotations' speech bubbles) */}
    <path d="M3.5 8.2v3.6a.8.8 0 00.8.8h1.9l6.6 3.4V4l-6.6 3.4H4.3a.8.8 0 00-.8.8z" />
    <path d="M6.6 12.6l.9 3.4M15.5 7.5a3.2 3.2 0 010 5" />
  </svg>
);

const MAX_PICS = 6;
const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

/**
 * Feedback in a few seconds: an icon opens one focused text box; a screenshot of the window is attached (remove it with
 * the x), pictures can be dropped, pasted or picked, ⌘↵ sends. Saved on this Mac first and sent when online
 * (POST /api/feedback, electron/feedback.mjs). Never board content.
 */
export function FeedbackButton({ className, side = "below" }: { className?: string; side?: "above" | "below" } = {}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<DOMRect | null>(null);
  return (
    <>
      <button
        ref={btn}
        className={`fb-btn${at ? " on" : ""}${className ? ` ${className}` : ""}`}
        title="Tell us what to fix or add"
        onClick={() => setAt((a) => (a ? null : btn.current!.getBoundingClientRect()))}
      >
        Feedback
      </button>
      {at ? <FeedbackPop at={at} side={side} onClose={() => setAt(null)} /> : null}
    </>
  );
}

const readUrl = (f: File) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(f);
  });

function FeedbackPop({ at, side, onClose }: { at: DOMRect; side: "above" | "below"; onClose: () => void }) {
  const [text, setText] = useState("");
  const [shot, setShot] = useState(true);
  const [pics, setPics] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [withBoard, setWithBoard] = useState(false);
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"edit" | "sending" | "hidden" | "sent">("edit");
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const [boardName, setBoardName] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const pick = useRef<HTMLInputElement>(null);

  useEffect(() => {
    box.current?.focus();
    const id = localStorage.getItem("board");
    if (!id) return;
    void fetch("/api/boards")
      .then((r) => (r.ok ? r.json() : []))
      .then((list: { id: string; name?: string }[]) => setBoardName(list.find((b) => b.id === id)?.name ?? ""))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (state !== "sent") return;
    const t = setTimeout(onClose, 1800);
    return () => clearTimeout(t);
  }, [state, onClose]);

  const add = async (files: File[]) => {
    const ok = files.filter((f) => TYPES.includes(f.type));
    if (!ok.length) return;
    if (ok.some((f) => f.size > MAX_BYTES)) setError("A picture is too big (8 MB at most).");
    else setError("");
    const urls = await Promise.all(ok.filter((f) => f.size <= MAX_BYTES).map(readUrl)).catch(() => []);
    setPics((p) => [...p, ...urls].slice(0, MAX_PICS));
  };

  const send = async () => {
    if (!text.trim() || state !== "edit") return;
    setError("");
    if (shot) {
      // the pop steps out of the picture for a moment, so the screenshot shows the work, not this box
      setState("hidden");
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    } else setState("sending");
    try {
      const r = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, email: email.trim() || undefined, screenshot: shot, images: pics, board: withBoard && boardName ? boardName : undefined }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Could not save it.");
      setState("sent");
    } catch (e) {
      setError((e as Error).message);
      setState("edit");
    }
  };

  return (
    <Pop at={at} side={side} align="end" onClose={onClose} keep=".fb-btn" className={`fb-pop${state === "hidden" ? " fb-hide" : ""}${over ? " fb-over" : ""}`}>
      {state === "sent" ? (
        <p className="fb-done">Sent. Thank you.</p>
      ) : (
        <div
          className="fb-body"
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            void add([...e.dataTransfer.files]);
          }}
        >
          <textarea
            ref={box}
            className="fb-text"
            rows={4}
            placeholder="What went wrong, or what would help?"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
              if (!files.length) return;
              e.preventDefault();
              void add(files);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="fb-chips">
            {shot ? (
              <span className="fb-chip fb-chip-shot" data-tip="Screenshot of this window">
                <span className="fb-shot-ico">{windowIcon}</span>
                <button className="fb-x" aria-label="Remove screenshot" onClick={() => setShot(false)}>×</button>
              </span>
            ) : null}
            {pics.map((u, i) => (
              <span key={i} className="fb-chip">
                <img src={u} alt="" />
                <button className="fb-x" aria-label="Remove picture" onClick={() => setPics((p) => p.filter((_, j) => j !== i))}>×</button>
              </span>
            ))}
            {pics.length < MAX_PICS ? (
              <button className="fb-chip fb-add" data-tip="Add pictures. Drop or paste works too" aria-label="Add pictures" onClick={() => pick.current?.click()}>
                {clipIcon}
              </button>
            ) : null}
            <input ref={pick} type="file" accept={TYPES.join(",")} multiple hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ""; }} />
            {!shot ? (
              <button className="fb-link" onClick={() => setShot(true)}>Add screenshot</button>
            ) : null}
          </div>
          {more ? (
            <>
              {boardName ? (
                <label className="fb-check">
                  <input type="checkbox" checked={withBoard} onChange={(e) => setWithBoard(e.target.checked)} />
                  Say which project ({boardName})
                </label>
              ) : null}
              <input className="fb-email" type="email" placeholder="Email, if you want an answer" value={email} onChange={(e) => setEmail(e.target.value)} />
            </>
          ) : null}
          {error ? <p className="fb-error">{error}</p> : null}
          <div className="fb-foot">
            <button className={`fb-more${more ? " on" : ""}`} data-tip="More" aria-label="More" onClick={() => setMore((m) => !m)}>⋯</button>
            <button className="primary fb-send" disabled={!text.trim() || state !== "edit"} data-tip="Send  ⌘↩" onClick={() => void send()}>
              {state === "edit" ? "Send" : "Sending"}
            </button>
          </div>
        </div>
      )}
    </Pop>
  );
}

const windowIcon = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3}>
    <rect x="2" y="3" width="12" height="10" rx="1.5" />
    <path d="M2 6h12" />
  </svg>
);
const clipIcon = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round">
    <path d="M8 3.5v9M3.5 8h9" />
  </svg>
);
