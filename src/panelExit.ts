/**
 * Panels leave the way they came (round 9). React removes a closed panel at once, which reads as a snap; this keeps a
 * copy of it where it was for a moment and slides it out toward its side, fading. One observer for every panel: the
 * right ones (Claude, Details, the picture editor: `.fl-panel`, `.canvas .inspector`) slide right, the left card
 * (`.sidebar.fl-structure`) slides left. Nothing in the copy can be clicked.
 */
const RIGHT = ".canvas .inspector, .fl-panel";
const LEFT = ".sidebar.fl-structure";

let started = false;
export function panelsSlideOut() {
  if (started || typeof MutationObserver === "undefined") return;
  started = true;
  // where each panel last was (a removed element has no box any more)
  const last = new WeakMap<Element, DOMRect>();
  const ro = new ResizeObserver((list) => list.forEach((e) => last.set(e.target, e.target.getBoundingClientRect())));
  const watch = (el: Element) => {
    if (el.matches(RIGHT) || el.matches(LEFT)) (ro.observe(el), last.set(el, el.getBoundingClientRect()));
    el.querySelectorAll?.(`${RIGHT}, ${LEFT}`).forEach((p) => (ro.observe(p), last.set(p, p.getBoundingClientRect())));
  };
  document.querySelectorAll(`${RIGHT}, ${LEFT}`).forEach(watch);
  const reduce = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const leave = (el: HTMLElement, side: 1 | -1) => {
    // a fresh box (it may have moved since it was last measured: a scroll, a resize) before it is gone
    const r = last.get(el);
    ro.unobserve(el);
    if (!r || r.width < 40 || reduce() || document.body.classList.contains("dh-dragging")) return;
    // only when it really closed: the same panel put back at once (a re-render) is not a close
    requestAnimationFrame(() => {
      const back = [...document.querySelectorAll<HTMLElement>(side > 0 ? RIGHT : LEFT)].some((p) => {
        const b = p.getBoundingClientRect();
        return Math.abs(b.left - r.left) < 4 && b.width > 40;
      });
      if (back) return;
      const ghost = el.cloneNode(true) as HTMLElement;
      ghost.setAttribute("aria-hidden", "true");
      ghost.classList.add("panel-ghost");
      Object.assign(ghost.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, right: "auto", bottom: "auto", margin: "0", pointerEvents: "none", animation: "none", zIndex: "11" });
      // a right panel lives inside the board's canvas in some layouts: keep the copy's look by putting it where it was
      (el.closest(".canvas") ?? document.body).appendChild(ghost);
      ghost.animate([{ transform: "translateX(0)", opacity: 1 }, { transform: `translateX(${side * 28}px)`, opacity: 0 }], { duration: 220, easing: "cubic-bezier(0.4, 0, 0.6, 1)", fill: "forwards" }).finished.finally(() => ghost.remove());
    });
  };
  new MutationObserver((muts) => {
    for (const m of muts) {
      m.addedNodes.forEach((n) => n instanceof Element && watch(n));
      m.removedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement) || n.classList.contains("panel-ghost")) return;
        const panels = [n, ...n.querySelectorAll<HTMLElement>(`${RIGHT}, ${LEFT}`)].filter((p) => last.has(p));
        for (const p of panels) leave(p, p.matches(LEFT) || p.classList.contains("fl-structure") ? -1 : 1);
      });
    }
  }).observe(document.body, { childList: true, subtree: true });
}
