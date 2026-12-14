import { useEffect, useRef, useState } from "react";
import { Pop } from "./Pop";
import "./feedback.css";

/** A speech bubble with a spark of a line: tell us something. */
const feedbackIcon = (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.4}>
    <path d="M4 4.5h12a1 1 0 011 1v7a1 1 0 01-1 1H9.5L6 16.5v-3H4a1 1 0 01-1-1v-7a1 1 0 011-1z" strokeLinejoin="round" />
    <path d="M7 8h6M7 10.5h3.5" strokeLinecap="round" />
  </svg>
);

/**
 * Feedback in a few seconds: an icon by the zoom row opens one text box; a screenshot of the window, the project's
 * name and an email are optional and off by default. Saved on this Mac first and sent when online
 * (POST /api/feedback, electron/feedback.mjs). Never board content.
 */
export function FeedbackButton() {
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<DOMRect | null>(null);
  return (
    <>
      <button
        ref={btn}
        className={`icon fb-btn${at ? " on" : ""}`}
        data-tip="Feedback"
        aria-label="Feedback"
        onClick={() => setAt((a) => (a ? null : btn.current!.getBoundingClientRect()))}
      >
        {feedbackIcon}
      </button>
      {at ? <FeedbackPop at={at} onClose={() => setAt(null)} /> : null}
    </>
  );
}

function FeedbackPop({ at, onClose }: { at: DOMRect; onClose: () => void }) {
  const [text, setText] = useState("");
  const [shot, setShot] = useState(false);
  const [withBoard, setWithBoard] = useState(false);
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"edit" | "sending" | "hidden" | "sent">("edit");
  const [error, setError] = useState("");
  const [boardName, setBoardName] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);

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
        body: JSON.stringify({ text, email: email.trim() || undefined, screenshot: shot, board: withBoard && boardName ? boardName : undefined }),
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
    <Pop at={at} side="above" onClose={onClose} keep=".fb-btn" className={`fb-pop${state === "hidden" ? " fb-hide" : ""}`}>
      {state === "sent" ? (
        <p className="fb-done">Sent. Thank you.</p>
      ) : (
        <>
          <textarea
            ref={box}
            className="fb-text"
            rows={4}
            placeholder="What went wrong, or what would help?"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <label className="fb-check">
            <input type="checkbox" checked={shot} onChange={(e) => setShot(e.target.checked)} />
            Attach a screenshot of this window
          </label>
          {boardName ? (
            <label className="fb-check">
              <input type="checkbox" checked={withBoard} onChange={(e) => setWithBoard(e.target.checked)} />
              Say which project ({boardName})
            </label>
          ) : null}
          <input className="fb-email" type="email" placeholder="Email, if you want an answer" value={email} onChange={(e) => setEmail(e.target.value)} />
          {error ? <p className="fb-error">{error}</p> : null}
          <button className="primary fb-send" disabled={!text.trim() || state !== "edit"} data-tip="Send  ⌘↩" onClick={() => void send()}>
            {state === "edit" ? "Send" : "Sending"}
          </button>
        </>
      )}
    </Pop>
  );
}
