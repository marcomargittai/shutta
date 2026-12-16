import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import "./support.css";

/**
 * Shutta is free and open source. A quiet card, bottom left, asks once in a while whether it saved you time.
 * Never a modal, never over the middle of the canvas. It shows only:
 *  - right after something worked (a finished Studio export, a finished film breakdown, the 10th made picture or clip:
 *    anything fires window event "shutta:success" with { kind: "export" | "breakdown" | "made" }),
 *  - at least 3 days after this Mac first started Shutta, and at least 21 days after the last time it was shown,
 *  - never again once "Don't ask again" was pressed, never twice in one session,
 *  - never while a film or sound plays, or a mouse button is held (a drag).
 * The facts (first start, last shown, never, made count) live in <userData>/support.json (electron/support.mjs).
 * A permanent, quiet row in the project menu (SupportRow) always opens the same page.
 *
 * Before any money, a smaller ask: a star on GitHub (it costs nothing and helps other filmmakers find Shutta). Same
 * card, same quiet rules, but its own moment, picked for when the work just paid off:
 *  - only right after a real result: a finished export or breakdown, or the 3rd made picture or clip,
 *  - not on the first day (they are still finding their way), never twice in one session,
 *  - asked at most twice in all: once, and if "Not now", once more no sooner than 30 days later; "Starred" or a click
 *    on the star ends it for good (GitHub cannot tell us, so a click counts),
 *  - it counts as the card being shown, so the support card waits its 21 days after it: one ask at a time.
 * A quiet "Star on GitHub" row sits next to "Support Shutta" in the project menu, always.
 */

const EVENT = "shutta:success";
const FIRST_DAYS = 3;
const EVERY_DAYS = 21;
const MADE_AT = 10;
const STAR_MADE_AT = 3;
const STAR_EVERY_DAYS = 30;
const LINGER = 30000;

type State = { url: string; star: string; days: number; sinceShown: number | null; never: boolean; made: number; starred: boolean; starAsked: number; sinceStar: number | null };
type Card = { kind: "support" | "star"; url: string };

/** Tell the card something worked. It decides by itself whether this is the moment. */
export function success(kind: "export" | "breakdown" | "made") {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { kind } }));
}

let shownThisSession = false;
let held = false;
if (typeof window !== "undefined") {
  const down = (e: PointerEvent) => (held = e.buttons > 0);
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointermove", down, true);
  window.addEventListener("pointerup", () => (held = false), true);
  window.addEventListener("pointercancel", () => (held = false), true);
  window.addEventListener("blur", () => (held = false));
}

/** Is a film or a sound playing right now (a video or audio element, anywhere in the window)? */
const playing = () => [...document.querySelectorAll<HTMLMediaElement>("video, audio")].some((m) => !m.paused && !m.ended && m.readyState > 2);

const openSupport = (url: string) => void fetch("/api/plan/open", { method: "POST", body: JSON.stringify({ url }) });
const post = (body: object) => fetch("/api/support", { method: "POST", body: JSON.stringify(body) }).then((r) => (r.ok ? (r.json() as Promise<State>) : null)).catch(() => null);

const STAR = "https://github.com/marcomargittai/shutta";

/** The permanent quiet rows in the project menu: a star on GitHub, and support. */
export function SupportRow({ close }: { close: () => void }) {
  return (
    <>
      <button className="pm-quiet" title="A star helps other filmmakers find Shutta" onClick={() => (close(), openSupport(STAR), void post({ star: "done" }))}>
        <span className="sb-micon">{Icon.star(false)}</span>
        <span className="sb-mname">Star on GitHub</span>
      </button>
      <button className="pm-quiet" title="Shutta is free and open source" onClick={() => (close(), openSupport("https://shutta.marcomargittai.com/support"))}>
        <span className="sb-micon">{Icon.heart(false)}</span>
        <span className="sb-mname">Support Shutta</span>
      </button>
    </>
  );
}

/** The card, drawn once for the whole window (src/main.tsx). */
export function SupportHost() {
  const [card, setCard] = useState<Card | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    const decide = async (kind: string, tries = 0) => {
      if (!alive || shownThisSession) return;
      const s = await (kind === "made" && tries === 0 ? post({ event: "made" }) : fetch("/api/support").then((r) => (r.ok ? (r.json() as Promise<State>) : null)).catch(() => null));
      if (!s || !alive || shownThisSession) return;
      // the star first: free, so it comes earlier, at a real result
      const starNow = !s.starred && s.starAsked < 2 && s.days >= 1 && (s.sinceStar === null || s.sinceStar >= STAR_EVERY_DAYS) && (kind !== "made" || s.made === STAR_MADE_AT);
      let next: Card | null = starNow ? { kind: "star", url: s.star } : null;
      if (!next) {
        if (s.never) return;
        if (kind === "made" && s.made !== MADE_AT && !(s.made > MADE_AT && s.made % MADE_AT === 0)) return;
        if (s.days < FIRST_DAYS || (s.sinceShown !== null && s.sinceShown < EVERY_DAYS)) return;
        next = { kind: "support", url: s.url };
      }
      // Busy right now: look again a few times, then let this moment go.
      if (playing() || held) {
        if (tries < 5) window.setTimeout(() => void decide(kind, tries + 1), 4000);
        return;
      }
      shownThisSession = true;
      setCard(next);
      void post(next.kind === "star" ? { star: "asked" } : { shown: true });
      timer.current = window.setTimeout(() => setCard(null), LINGER);
    };
    const on = (e: Event) => void decide((e as CustomEvent<{ kind: string }>).detail?.kind ?? "");
    window.addEventListener(EVENT, on);
    return () => {
      alive = false;
      window.removeEventListener(EVENT, on);
      window.clearTimeout(timer.current);
    };
  }, []);

  if (!card) return null;
  const hide = () => (window.clearTimeout(timer.current), setCard(null));
  if (card.kind === "star")
    return (
      <div className="support-card" role="status">
        <p>Glad that worked. A star on GitHub helps other filmmakers find Shutta.</p>
        <div className="support-row">
          <button className="primary" onClick={() => (hide(), openSupport(card.url), void post({ star: "done" }))}>
            <span className="support-star">{Icon.star(false)}</span>
            Star
          </button>
          <button onClick={hide}>Not now</button>
        </div>
      </div>
    );
  return (
    <div className="support-card" role="status">
      <p>Shutta is free. If it saved you time, you can support it.</p>
      <div className="support-row">
        <button className="primary" onClick={() => (hide(), openSupport(card.url))}>
          Support
        </button>
        <button onClick={hide}>Not now</button>
        <button className="support-never" onClick={() => (hide(), void post({ never: true }))}>
          Don't ask again
        </button>
      </div>
    </div>
  );
}
