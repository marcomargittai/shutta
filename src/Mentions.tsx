import { createContext, useContext, useState, type KeyboardEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { src } from "./Item";

/** A named asset anywhere on any board, for the @ picker. */
export type Asset = { name: string; src?: string; type: string; where: string };
export const AssetsContext = createContext<Asset[]>([]);

/**
 * The @ picker for a prompt box. Typing @ lists the named assets of every board, with a thumbnail; arrows choose,
 * Enter or Tab puts the name in, Escape closes. Use `check` on change and on caret moves, and run `keys` first in
 * the box's onKeyDown: it returns true when it used the key.
 */
export function useMentionPicker(ref: RefObject<HTMLTextAreaElement | null>, setValue: (v: string) => void) {
  const assets = useContext(AssetsContext);
  const [q, setQ] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const list = q === null ? [] : assets.filter((a) => a.name.includes(q)).sort((a, b) => Number(!a.name.startsWith(q)) - Number(!b.name.startsWith(q))).slice(0, 8);

  const check = () => {
    const el = ref.current;
    if (!el) return;
    const m = el.value.slice(0, el.selectionStart).match(/(?:^|[^\w])@([\w-]*)$/);
    setQ(m ? m[1].toLowerCase() : null);
    setAt(0);
  };
  const insert = (a: Asset) => {
    const el = ref.current;
    if (!el) return;
    const caret = el.selectionStart;
    const before = el.value.slice(0, caret).replace(/@[\w-]*$/, `@${a.name} `);
    setValue(before + el.value.slice(caret));
    setQ(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };
  const keys = (e: KeyboardEvent) => {
    if (!list.length) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") setAt((i) => (i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
    else if (e.key === "Enter" || e.key === "Tab") insert(list[at]);
    else if (e.key === "Escape") setQ(null);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };

  let popup = null;
  if (list.length && ref.current) {
    const r = ref.current.getBoundingClientRect();
    const height = list.length * 40 + 10;
    const below = r.bottom + height + 8 < window.innerHeight;
    popup = createPortal(
      <div
        className="mention-pop"
        style={{ left: Math.min(r.left, window.innerWidth - 268), top: below ? r.bottom + 4 : Math.max(8, r.top - height - 4) }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {list.map((a, i) => (
          <button
            key={`${a.where}:${a.name}`}
            className={i === at ? "on" : ""}
            onMouseDown={(e) => {
              e.preventDefault();
              insert(a);
            }}
          >
            {a.src && a.type === "image" ? <img src={src(a.src)} alt="" /> : <span className="mp-blank" />}
            <span className="mp-name">@{a.name}</span>
            <span className="mp-where">{a.where}</span>
          </button>
        ))}
      </div>,
      document.body,
    );
  }
  return { check, keys, popup, open: list.length > 0 };
}
