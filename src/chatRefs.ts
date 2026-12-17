import { useEffect, type RefObject } from "react";

/**
 * Inspiration pieces (Cosmos and Pinterest, src/CosmosPanel.tsx) dragged onto the chat bar or the Claude panel's
 * composer go with the next message as reference pictures: brought into the project's media (`/api/cosmos-bring`, not
 * onto the board) and sent like attached files, shown as a small thumbnail chip with × until then.
 */
export const CHAT_REF = "shutta:chat-ref";
export type RefTile = { id: string; thumb: string; title?: string };
export type ChatFile = { key: string; name: string; path?: string; error?: boolean; thumb?: string; ext?: string };

/** What a chosen file shows as its thumbnail: a picture its own picture, any other file its extension. */
export function fileLook(file: File): Pick<ChatFile, "thumb" | "ext"> {
  if (file.type.startsWith("image/") && !/svg/.test(file.type)) return { thumb: URL.createObjectURL(file) };
  const m = /\.([a-z0-9]{1,5})$/i.exec(file.name);
  return { ext: (m?.[1] ?? "file").toLowerCase() };
}
/** Let go of a thumbnail's local picture when its file is removed. */
export function dropLook(f: ChatFile) {
  if (f.thumb?.startsWith("blob:")) URL.revokeObjectURL(f.thumb);
}

/** Is (x, y) over a chat box? */
export const overChat = (x: number, y: number) => document.elementsFromPoint(x, y).some((el) => !!el.closest(".fl-chat, .composer-wrap, .inspector.chat, .studio-chat"));

/** The chat box under `root` takes Inspiration drops let go over it. */
export function useChatRefs(root: RefObject<HTMLElement | null>, board: string | undefined, setFiles: (fn: (f: ChatFile[]) => ChatFile[]) => void) {
  useEffect(() => {
    const on = (e: Event) => {
      const { tiles, x, y } = (e as CustomEvent<{ tiles: RefTile[]; x: number; y: number }>).detail;
      const el = root.current;
      const hit = document.elementFromPoint(x, y);
      if (!board || !el || !hit || !el.contains(hit)) return;
      const keys = tiles.map((t) => `ref-${t.id}-${Math.random().toString(36).slice(2, 6)}`);
      setFiles((f) => [...f, ...tiles.map((t, i) => ({ key: keys[i], name: t.title || "Inspiration", thumb: t.thumb }))]);
      void fetch(`/api/cosmos-bring?board=${encodeURIComponent(board)}`, { method: "POST", body: JSON.stringify({ ids: tiles.map((t) => t.id) }) })
        .then((r) => r.json())
        .then((got: { id: string; src?: string }[]) =>
          setFiles((f) =>
            f.map((x) => {
              const i = keys.indexOf(x.key);
              if (i < 0) return x;
              const src = got.find((g) => g.id === tiles[i].id)?.src;
              return src ? { ...x, path: src } : { ...x, error: true };
            }),
          ),
        )
        .catch(() => setFiles((f) => f.map((x) => (keys.includes(x.key) ? { ...x, error: true } : x))));
    };
    window.addEventListener(CHAT_REF, on);
    return () => window.removeEventListener(CHAT_REF, on);
  }, [board]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Board cards let go over a chat box (round 9): each shows at once (its picture, or its kind) and is ready to send. */
export function useChatCards(root: RefObject<HTMLElement | null>, setFiles: (fn: (f: ChatFile[]) => ChatFile[]) => void) {
  useEffect(() => {
    const on = (e: Event) => {
      const { cards, x, y } = (e as CustomEvent<{ x: number; y: number; cards: { id: string; src?: string; name: string; type: string }[] }>).detail;
      const el = root.current;
      if (!el || !el.isConnected) return;
      // the box under the pointer, or the one in the panel the pointer is over (a drop on Claude's messages)
      const hit = document.elementsFromPoint(x, y);
      const panel = hit.map((h) => h.closest(".inspector.chat, .studio-chat")).find(Boolean);
      if (!hit.some((h) => el.contains(h)) && !(panel && panel.contains(el))) return;
      e.stopImmediatePropagation();
      setFiles((f) => [
        ...f,
        ...cards
          .filter((c) => c.src && !f.some((x) => x.path === c.src))
          .map((c) => ({
            key: `card-${c.id}-${Math.random().toString(36).slice(2, 6)}`,
            name: c.name,
            path: c.src,
            ...(c.type === "image" || c.type === "video" ? { thumb: c.src!.startsWith("http") ? c.src! : `${c.src!.startsWith("/") ? c.src : `/files/${c.src}`}?w=160${c.type === "video" ? "&t=0.5" : ""}` } : { ext: (c.src!.split(".").pop() ?? "").toUpperCase() }),
          })),
      ]);
    };
    window.addEventListener("shutta:chat-cards", on);
    return () => window.removeEventListener("shutta:chat-cards", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
