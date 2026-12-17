import { useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Small dark tooltips instead of the system's slow ones. Any element with a `title` gets one after a short pause.
 * A title written "Label  ⌘K" (two spaces) shows the shortcut in grey after the label.
 */
export function Tooltips() {
  const [tip, setTip] = useState<{ label: string; key: string; x: number; y: number; below: boolean; two?: boolean } | null>(null);
  useEffect(() => {
    let timer = 0;
    let target: Element | null = null;
    const hide = () => {
      clearTimeout(timer);
      target = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as Element).closest?.("[title], [data-tip]");
      if (el === target) return;
      hide();
      if (!el) return;
      // Keep the text, but stop the system tooltip from showing too.
      if (el.hasAttribute("title")) {
        el.setAttribute("data-tip", el.getAttribute("title") ?? "");
        el.removeAttribute("title");
      }
      const text = el.getAttribute("data-tip") ?? "";
      if (!text) return;
      target = el;
      timer = window.setTimeout(() => {
        if (!target?.isConnected) return;
        const r = target.getBoundingClientRect();
        const [label, key = ""] = text.split(/ {2,}/);
        const below = r.top < 60;
        // in the Studio: the name on the first line, the key on the second (ElevenLabs' tooltips)
        const two = !!target.closest(".studio, .studio-chat");
        setTip({ label, key, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below, two });
      }, 450);
    };
    window.addEventListener("pointerover", over);
    window.addEventListener("pointerdown", hide, true);
    window.addEventListener("wheel", hide, { passive: true });
    return () => {
      window.removeEventListener("pointerover", over);
      window.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("wheel", hide);
    };
  }, []);
  // measured once on screen: a long tip near an edge moves in so all of it shows
  const el = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    if (!tip || !el.current) return setShift(0);
    const w = el.current.offsetWidth;
    const lo = 8 + w / 2,
      hi = window.innerWidth - 8 - w / 2;
    setShift((lo > hi ? window.innerWidth / 2 : Math.max(lo, Math.min(tip.x, hi))) - tip.x);
  }, [tip]);
  if (!tip) return null;
  return (
    <div ref={el} className={`tip${tip.below ? " below" : ""}${tip.two ? " two" : ""}`} style={{ left: tip.x + shift, top: tip.y }}>
      {tip.label}
      {tip.key ? <kbd>{tip.key}</kbd> : null}
    </div>
  );
}
