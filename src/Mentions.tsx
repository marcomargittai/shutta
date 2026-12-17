import { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ClipboardEvent, type FocusEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { small, src } from "./Item";
import { mentionLabel, parseMentions } from "./mentionText";
import type { Node } from "./types";
import "./mentions.css";

/** A named asset anywhere on any board, for the @ picker. */
export type Asset = { name: string; src?: string; type: string; where: string };
export const AssetsContext = createContext<Asset[]>([]);

/**
 * The @ picker for a prompt box. Typing @ lists the named assets of every board, with a thumbnail; arrows choose,
 * Enter or Tab puts the name in, Escape closes. Use `check` on change and on caret moves, and run `keys` first in
 * the box's onKeyDown: it returns true when it used the key.
 */
export function useMentionPicker(ref: RefObject<HTMLTextAreaElement | HTMLDivElement | null>, setValue: (v: string) => void) {
  const assets = useContext(AssetsContext);
  const [q, setQ] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const list = q === null ? [] : assets.filter((a) => a.name.includes(q)).sort((a, b) => Number(!a.name.startsWith(q)) - Number(!b.name.startsWith(q))).slice(0, 8);

  const check = () => {
    const el = ref.current;
    if (!el) return;
    const { value, caret } = readField(el);
    const m = value.slice(0, caret).match(/(?:^|[^\w])@([\w-]*)$/);
    setQ(m ? m[1].toLowerCase() : null);
    setAt(0);
  };
  const insert = (a: Asset) => {
    const el = ref.current;
    if (!el) return;
    const { value, caret } = readField(el);
    const before = value.slice(0, caret).replace(/@[\w-]*$/, `@${a.name} `);
    setValue(before + value.slice(caret));
    setQ(null);
    requestAnimationFrame(() => {
      el.focus();
      if (el instanceof HTMLTextAreaElement) el.setSelectionRange(before.length, before.length);
      else setCaretOffset(el, before.length);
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

// ---------------------------------------------------------------------------------------------------------------
// Mention chips (round 7): Shift+click a card on the board while a prompt field has the caret, and the card goes
// into the words as a small chip ("Image 1", "Clip 2", its @name). The text stores `@[label](node id)`.
// ---------------------------------------------------------------------------------------------------------------

let source: () => Node[] = () => [];
/** App tells the fields where the board's cards are (every page). */
export const setMentionSource = (fn: () => Node[]) => {
  source = fn;
};
const lookup = (id: string) => source().find((n) => n.id === id);

/** The words in a field's DOM: text, with each chip as its token. */
function ser(root: ParentNode): string {
  let s = "";
  root.childNodes.forEach((c) => {
    if (c.nodeType === 3) s += (c.nodeValue ?? "").replace(/\u200b/g, "");
    else if (c instanceof HTMLElement) {
      if (c.dataset.mid) s += `@[${c.dataset.label}](${c.dataset.mid})`;
      else if (c.tagName === "BR") s += "\n";
      else {
        if (s && !s.endsWith("\n") && /^(DIV|P)$/.test(c.tagName)) s += "\n";
        s += ser(c);
      }
    }
  });
  return s;
}

function caretOffset(el: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !el.contains(sel.anchorNode)) return ser(el).length;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(sel.anchorNode!, sel.anchorOffset);
  return ser(r.cloneContents()).length;
}

function setCaretOffset(el: HTMLElement, n: number) {
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  let acc = 0;
  let done = false;
  for (const c of Array.from(el.childNodes)) {
    const len = ser({ childNodes: [c] } as unknown as ParentNode).length;
    if (c.nodeType === 3 && n <= acc + len) {
      r.setStart(c, Math.max(0, Math.min(c.nodeValue!.length, n - acc)));
      done = true;
      break;
    }
    acc += len;
    if (n <= acc) {
      r.setStartAfter(c);
      done = true;
      break;
    }
  }
  if (!done) r.setStart(el, el.childNodes.length);
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
}

function readField(el: HTMLTextAreaElement | HTMLDivElement): { value: string; caret: number } {
  return el instanceof HTMLTextAreaElement ? { value: el.value, caret: el.selectionStart } : { value: ser(el), caret: caretOffset(el) };
}

function makeChip(label: string, id: string): HTMLElement {
  const n = lookup(id);
  const c = document.createElement("span");
  c.className = n || !source().length ? "mchip" : "mchip gone";
  c.contentEditable = "false";
  c.dataset.mid = id;
  c.dataset.label = label;
  if (n && (n.type === "image" || n.type === "video") && n.src) {
    const img = document.createElement("img");
    img.src = small(n.src, 48, n.type === "video" ? (n.still ?? 0.1) : undefined);
    img.alt = "";
    img.draggable = false;
    c.append(img);
  }
  const t = document.createElement("span");
  t.textContent = label;
  c.append(t);
  return c;
}

function rebuild(el: HTMLElement, value: string) {
  el.textContent = "";
  const parts = parseMentions(value);
  for (const p of parts) el.append("label" in p ? makeChip(p.label, p.id) : document.createTextNode(p.text));
  if (parts.length && "label" in parts[parts.length - 1]) el.append(document.createTextNode("\u200b"));
}

const lit = (id: string, on: boolean) => document.querySelectorAll(`.node[data-id="${CSS.escape(id)}"]`).forEach((e) => e.classList.toggle("mention-lit", on));

type Ctl = { el: HTMLDivElement; insert: (n: Node) => void };
let active: Ctl | null = null;
let swallow = false;
let installed = false;

function install() {
  if (installed) return;
  installed = true;
  const hit = (e: MouseEvent) => {
    if (!active || !e.shiftKey || e.button !== 0) return null;
    const t = e.target as Element | null;
    if (!t || active.el.contains(t)) return null;
    const card = t.closest?.(".node[data-id]") as HTMLElement | null;
    return card ? lookup(card.getAttribute("data-id")!) ?? null : null;
  };
  window.addEventListener(
    "pointerdown",
    (e) => {
      const n = hit(e);
      swallow = !!n;
      if (!n) return;
      e.preventDefault();
      e.stopPropagation();
      active!.insert(n);
    },
    true,
  );
  for (const type of ["mousedown", "mouseup", "click", "pointerup"] as const)
    window.addEventListener(
      type,
      (e) => {
        if (!swallow || !(e as MouseEvent).shiftKey) {
          if (type === "click" || type === "pointerup") swallow = false;
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (type === "click") swallow = false;
      },
      true,
    );
}

export type MentionHandle = { focus: () => void; blur: () => void; readonly el: HTMLDivElement | null };

type FieldProps = {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  placeholder?: string;
  /** One line: Enter never makes a new line (the owner sends), pasted line breaks become spaces. */
  single?: boolean;
  readOnly?: boolean;
  label?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  onFocus?: (e: FocusEvent<HTMLDivElement>) => void;
  onBlur?: (e: FocusEvent<HTMLDivElement>) => void;
  onPaste?: (e: ClipboardEvent<HTMLDivElement>) => void;
  onPointerDown?: (e: ReactPointerEvent<HTMLDivElement>) => void;
};

/**
 * A prompt field with mention chips (contenteditable, plain text only). The value is a string with `@[label](id)`
 * tokens. Backspace takes a chip away whole, hovering one lights its card on the board.
 */
export const MentionField = forwardRef<MentionHandle, FieldProps>(function MentionField(p, handle) {
  const el = useRef<HTMLDivElement>(null);
  const latest = useRef(p);
  latest.current = p;
  useImperativeHandle(
    handle,
    () => ({
      focus: () => {
        const d = el.current;
        if (!d) return;
        d.focus();
        const sel = window.getSelection();
        if (!sel || !sel.anchorNode || !d.contains(sel.anchorNode)) setCaretOffset(d, ser(d).length);
      },
      blur: () => el.current?.blur(),
      get el() {
        return el.current;
      },
    }),
    [],
  );
  useLayoutEffect(() => {
    const d = el.current;
    if (!d || ser(d) === p.value) return;
    rebuild(d, p.value);
    if (document.activeElement === d) setCaretOffset(d, p.value.length);
  }, [p.value]);
  useEffect(() => {
    install();
    const d = el.current!;
    return () => {
      if (active?.el === d) active = null;
      d.querySelectorAll<HTMLElement>(".mchip").forEach((c) => lit(c.dataset.mid!, false));
    };
  }, []);

  const emit = () => {
    const d = el.current!;
    let v = ser(d);
    if (!v) d.textContent = "";
    if (latest.current.single && v.includes("\n")) v = v.replace(/\n/g, " ");
    latest.current.onChange(v);
  };
  const insert = (n: Node) => {
    const d = el.current!;
    const sel = window.getSelection()!;
    let r: Range;
    if (sel.rangeCount && d.contains(sel.anchorNode)) r = sel.getRangeAt(0);
    else {
      r = document.createRange();
      r.selectNodeContents(d);
      r.collapse(false);
    }
    r.deleteContents();
    const chip = makeChip(mentionLabel(n, source()), n.id);
    r.insertNode(chip);
    const gap = document.createTextNode(" ");
    chip.after(gap);
    const caret = document.createRange();
    caret.setStart(gap, 1);
    caret.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caret);
    if (latest.current.single) d.scrollLeft = d.scrollWidth;
    emit();
  };

  return (
    <div
      ref={el}
      className={`mfield${p.single ? " single" : ""}${p.className ? ` ${p.className}` : ""}`}
      contentEditable={p.readOnly ? false : "plaintext-only"}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline={!p.single}
      aria-label={p.label}
      data-placeholder={p.placeholder}
      spellCheck={false}
      onPointerDown={p.onPointerDown}
      onFocus={(e) => {
        active = { el: e.currentTarget, insert };
        p.onFocus?.(e);
      }}
      onBlur={(e) => {
        if (active?.el === e.currentTarget) active = null;
        p.onBlur?.(e);
      }}
      onInput={emit}
      onPaste={(e) => {
        p.onPaste?.(e);
        if (e.defaultPrevented) return;
        const t = e.clipboardData.getData("text/plain");
        if (!t) return;
        e.preventDefault();
        document.execCommand("insertText", false, p.single ? t.replace(/\s*\n\s*/g, " ") : t);
      }}
      onKeyDown={(e) => {
        p.onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (p.single && e.key === "Enter") return e.preventDefault();
        // Backspace right after a chip takes it away whole
        if (e.key === "Backspace" && !e.nativeEvent.isComposing) {
          const sel = window.getSelection();
          if (sel && sel.isCollapsed && sel.anchorNode) {
            const d = el.current!;
            let prev: ChildNode | null = null;
            if (sel.anchorNode === d) prev = d.childNodes[sel.anchorOffset - 1] ?? null;
            else if (sel.anchorNode.nodeType === 3 && sel.anchorOffset === 0) prev = sel.anchorNode.previousSibling;
            if (prev instanceof HTMLElement && prev.dataset.mid) {
              e.preventDefault();
              lit(prev.dataset.mid, false);
              prev.remove();
              emit();
            }
          }
        }
      }}
      onMouseOver={(e) => {
        const c = (e.target as Element).closest?.(".mchip") as HTMLElement | null;
        if (c) lit(c.dataset.mid!, true);
      }}
      onMouseOut={(e) => {
        const c = (e.target as Element).closest?.(".mchip") as HTMLElement | null;
        if (c && !c.contains(e.relatedTarget as Element | null)) lit(c.dataset.mid!, false);
      }}
    />
  );
});
