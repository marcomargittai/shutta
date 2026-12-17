/**
 * The chat bar and the drawing's pill are one thing (round 9): when a drawing asks for words, the chat bar's surface
 * glides and reshapes into the pill, and back into the chat bar when the pill closes. One shell (the shared surface)
 * moves between the two boxes; the contents cross-fade over it, so nothing snaps. While a pill is open the chat bar
 * stays hidden (body.dw-bar-away), there is only ever one bar.
 */

const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** The board's chat bar when it is on screen, else null (the Studio full size has none). */
export function chatBar(): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(".fl-chat");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 40 || r.height < 20 || r.bottom < 0 || r.top > innerHeight) return null;
  const cs = getComputedStyle(el);
  if (cs.display === "none" || cs.visibility === "hidden") return null;
  return el;
}

const reduce = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Move the shared surface from one box to the other. `from` and `to` give a box and an element whose look goes with
 * it: a copy of `from.el` fades out over the first part, `to.el` (the live element) fades in over the last part.
 */
export function morph(
  from: { box: DOMRect; el?: HTMLElement | null; radius: number },
  to: { box: DOMRect; el?: HTMLElement | null; radius: number },
  dur = 420,
): Promise<void> {
  if (reduce()) {
    if (to.el) to.el.style.opacity = "";
    return Promise.resolve();
  }
  const shell = document.createElement("div");
  shell.className = "dw-morph";
  shell.setAttribute("aria-hidden", "true");
  const place = (b: DOMRect, r: number) => ({ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`, borderRadius: `${r}px` });
  Object.assign(shell.style, place(from.box, from.radius));
  // the look that leaves: a still copy, pinned to the shell's top left, fading as the shell starts to move
  if (from.el) {
    const copy = from.el.cloneNode(true) as HTMLElement;
    copy.classList.add("dw-morph-copy");
    copy.removeAttribute("id");
    Object.assign(copy.style, { position: "absolute", left: "0", top: "0", width: `${from.box.width}px`, height: `${from.box.height}px`, margin: "0", transform: "none", animation: "none", background: "none", boxShadow: "none", opacity: "1" });
    shell.appendChild(copy);
    copy.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur * 0.35, easing: "ease-out", fill: "forwards" });
  }
  document.body.appendChild(shell);
  const run = shell.animate([place(from.box, from.radius), place(to.box, to.radius)], { duration: dur, easing: EASE, fill: "forwards" });
  // the look that arrives: the live element, faded in over the shell's last stretch, then the shell lets go
  if (to.el) {
    const el = to.el;
    el.style.opacity = "0";
    const fade = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur * 0.4, delay: dur * 0.6, easing: "ease-out", fill: "both" });
    // let go of the animation once done: a held opacity would override the bar's own CSS the next time
    const end = () => ((el.style.opacity = ""), fade.cancel());
    fade.finished.then(end, end);
  }
  return run.finished.then(
    () =>
      new Promise<void>((done) => {
        // the shell fades off over the arrived element in a moment (no hard cut)
        shell.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, fill: "forwards" }).finished.finally(() => (shell.remove(), done()));
      }),
    () => (shell.remove(), undefined),
  );
}

let open = 0;
/** The chat bar steps away while a pill is open (counted, in case two pills overlap). */
export function barAway(on: boolean) {
  open = Math.max(0, open + (on ? 1 : -1));
  document.body.classList.toggle("dw-bar-away", open > 0);
}
