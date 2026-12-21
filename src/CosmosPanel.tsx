import { useEffect, useRef, useState } from "react";
import { CHAT_REF, overChat } from "./chatRefs";
import { createPortal } from "react-dom";
import { clearDropTarget, markDropTargetAt } from "./dropTarget";
import { cosmosState, useCosmos } from "./cosmosAuth";

/** Told once, the first time a picture of the user's goes to Cosmos for a search by picture. */
const SENT_KEY = "cosmosPictureSent";

/** Where a Cosmos search starts: a Cosmos shot (its element id), or words (a shot's facts, or typed). */
export type CosmosSeed = {
  id?: string;
  q: string;
  kind: Kind;
  label: string;
  /** no words: read the picture first (/api/look) */
  look?: { src: string; t?: number };
  /** the picture this search is about (no Cosmos id): the word results come back in order of how alike they look */
  pic?: { src: string; t?: number };
};
/** Pieces the user hid from Inspiration, for good (Cosmos and Pinterest, every search): by id and by picture. */
const HIDDEN_KEY = "shutta:inspiration-hidden";
const readHidden = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
};
const writeHidden = (keys: string[]) => {
  localStorage.setItem(HIDDEN_KEY, JSON.stringify(keys));
  window.dispatchEvent(new Event(HIDDEN_KEY));
};
/** A small copy of a board file (thumbs.mjs), a film at its frame. */
const thumbOf = (p: { src: string; t?: number }, w = 96) =>
  p.src.startsWith("/") ? p.src : `/files/${p.src}?w=${w}${p.t != null ? `&t=${p.t}` : ""}`;
/**
 * Word results in order of how alike they look to the picture (Apple Vision feature prints on this Mac,
 * /api/likeness). Unreadable ones keep their place after the rest. On any failure the results stay as they came.
 */
async function byLook(pic: { src: string; t?: number }, tiles: Tile[]): Promise<{ tiles: Tile[]; ok: boolean }> {
  if (!tiles.length) return { tiles, ok: false };
  try {
    const r = await fetch("/api/likeness", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ src: pic.src, t: pic.t, urls: tiles.map((t) => t.thumb) }) });
    const d = (await r.json().catch(() => ({}))) as { d?: { url: string; d: number | null }[] };
    const far = new Map((d.d ?? []).map((x) => [x.url, x.d]));
    if (![...far.values()].some((x) => x != null)) return { tiles, ok: false };
    const at = (t: Tile) => far.get(t.thumb) ?? Infinity;
    return { tiles: tiles.map((t, i) => ({ t, i })).sort((a, b) => at(a.t) - at(b.t) || a.i - b.i).map((x) => x.t), ok: true };
  } catch {
    return { tiles, ok: false };
  }
}
type Kind = "video" | "image" | "all";
/** A search is a few words, never a prompt: anything longer is cut to its first five words. */
const short = (q: string) => q.trim().split(/\s+/).filter(Boolean).slice(0, 5).join(" ");
export type CosmosTile = Tile;
type Tile = { id: string; kind: "image" | "video"; thumb: string; video: string | null; w: number; h: number; dur: number | null; owner: string | null; url: string; title?: string };
/** Where shots come from: Cosmos, or the user's own Pinterest when it is connected (Connectors). Pin ids start with "pin:". */
type Source = "cosmos" | "pinterest";
type PinBoard = { id: string; name: string; count: number | null };
/** Is Pinterest connected? Asked once per window (Connectors reloads it when it changes). */
let pinterestOn: Promise<boolean> | null = null;
const askPinterest = () =>
  (pinterestOn ??= fetch("/api/connectors")
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { pinterest?: { connected?: boolean } } | null) => !!d?.pinterest?.connected)
    .catch(() => false));

/**
 * More like this: a drawer over the board (and over the Studio) to browse Cosmos from one shot you like.
 * Click shots to pick them, bring the picks next to the shot you started from. Any result can start a new search
 * ("More like this" on its corner), and the trail of shots you came through stays at the top to step back.
 */
/**
 * Inside the Studio's library (Explore): results are tiles to drag onto the timeline (or the board when it shows);
 * no Bring button. `canDrop` says whether a point is over the timeline, `over` shows where a drag would land there,
 * `drop` takes it, `add` is a double-click (at the playhead).
 */
export type CosmosLib = { canDrop: (x: number, y: number) => boolean; over: (x: number, y: number, tiles: Tile[]) => void; leave: () => void; drop: (tiles: Tile[], x: number, y: number) => void; add: (t: Tile) => void };
/** What a search started from (Find similar): a small chip with its picture, × goes back to a plain search. */
export type CosmosChip = { thumb?: string; label: string; onClear: () => void };
export function CosmosPanel({
  seed,
  onBring,
  onClose,
  inline = false,
  lib,
  only,
  bare = false,
  chip,
}: {
  seed: CosmosSeed;
  onBring?: (ids: string[]) => Promise<unknown>;
  onClose: () => void;
  /** in the details panel, not a drawer: no close, scrolls with the panel */
  inline?: boolean;
  lib?: CosmosLib;
  /** one source only (a tab of the board's left panel): no Cosmos / Pinterest switch */
  only?: Source;
  /** a tab of the board's left panel: no title, no close (the rail closes it), Esc left alone */
  bare?: boolean;
  chip?: CosmosChip;
}) {
  // the start: a look-alike search by its Cosmos id, else its words; the words also stand by in case the id finds nothing
  // a picture with no Cosmos id: searched by its picture (its words find candidates, its look puts them in order); the
  // field stays free for words, the chip says which picture it is about
  const byPic = !!seed.pic && !seed.id;
  const first = () => ({ id: seed.id, q: seed.id || byPic ? "" : short(seed.q), words: short(seed.q), pic: byPic });
  const [trail, setTrail] = useState<{ id?: string; q: string; thumb?: string; words?: string; pic?: boolean }[]>(() => [first()]);
  const [q, setQ] = useState(seed.id || byPic ? "" : short(seed.q));
  /** the results on screen were put in order by look */
  const [matched, setMatched] = useState(false);
  /** the results came from Cosmos's own search by picture (signed in): the picture's Cosmos link, for more pages */
  const [visual, setVisual] = useState<string | null>(null);
  const [picWait, setPicWait] = useState(false);
  const picDone = useRef(0);
  /** this search sent the user's picture to Cosmos for the first time: one quiet line says so */
  const [toldSent, setToldSent] = useState(false);
  const [kind, setKind] = useState<Kind>(seed.kind);
  const [allItems, setItems] = useState<Tile[]>([]);
  const [hidden, setHidden] = useState(() => new Set(readHidden()));
  /** the piece just hidden, for Undo */
  const [justHid, setJustHid] = useState<Tile | null>(null);
  useEffect(() => {
    const on = () => setHidden(new Set(readHidden()));
    window.addEventListener(HIDDEN_KEY, on);
    return () => window.removeEventListener(HIDDEN_KEY, on);
  }, []);
  useEffect(() => {
    if (!justHid) return;
    const t = window.setTimeout(() => setJustHid(null), 8000);
    return () => window.clearTimeout(t);
  }, [justHid]);
  const items = allItems.filter((t) => !hidden.has(t.id) && !(t.thumb && hidden.has(t.thumb)));
  const hide = (t: Tile) => {
    writeHidden([...new Set([...readHidden(), t.id, ...(t.thumb ? [t.thumb] : [])])].slice(-5000));
    setPicked((p) => p.filter((x) => x !== t.id));
    setJustHid(t);
  };
  const unhide = (t: Tile) => {
    writeHidden(readHidden().filter((k) => k !== t.id && k !== t.thumb));
    setJustHid(null);
  };
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [bringing, setBringing] = useState(false);
  const here = trail[trail.length - 1];
  const asked = useRef(0);
  const [source, setSource] = useState<Source>(only ?? "cosmos");
  const [hasPins, setHasPins] = useState(false);
  const [pinBoards, setPinBoards] = useState<PinBoard[]>([]);
  const [pinBoard, setPinBoard] = useState("");
  // a Pinterest tab started from a picture searches the user's pins by its words
  const [pinQ, setPinQ] = useState(() => (only === "pinterest" ? short(seed.q) : ""));
  const pins = source === "pinterest";
  const { state: cos } = useCosmos();
  const from = pins ? "Pinterest" : "Cosmos";
  useEffect(() => {
    void askPinterest().then(setHasPins);
  }, []);
  useEffect(() => {
    if (!pins || pinBoards.length) return;
    void fetch("/api/connectors/pinterest/boards")
      .then((r) => (r.ok ? r.json() : []))
      .then((b: PinBoard[]) => setPinBoards(Array.isArray(b) ? b : []))
      .catch(() => {});
  }, [pins]); // eslint-disable-line

  useEffect(() => {
    setTrail([first()]);
    setQ(only === "pinterest" ? short(seed.q) : seed.id || byPic ? "" : short(seed.q));
    if (only === "pinterest") setPinQ(short(seed.q));
    setKind(seed.kind);
    setPicked([]);
  }, [seed.id, seed.q, seed.kind, seed.pic?.src, seed.pic?.t]); // eslint-disable-line

  // a shot with nothing written about it: what the picture shows (Apple Vision on this Mac) becomes the search
  const [looking, setLooking] = useState(false);
  const lookKey = seed.look ? `${seed.look.src}@${seed.look.t ?? ""}` : "";
  useEffect(() => {
    if (!seed.look || seed.id || seed.q.trim()) return;
    let gone = false;
    setLooking(true);
    const sp = new URLSearchParams({ src: seed.look.src, ...(seed.look.t != null ? { t: String(seed.look.t) } : {}) });
    void fetch(`/api/look?${sp}`)
      .then((r) => (r.ok ? r.json() : { words: [] }))
      .then((d: { words?: string[] }) => {
        if (gone) return;
        const words = short((d.words ?? []).join(" "));
        if (!words) return;
        if (byPic) return setTrail([{ q: "", words, pic: true }]);
        setTrail([{ q: words, words }]);
        setQ(words);
      })
      .catch(() => {})
      .finally(() => !gone && setLooking(false));
    return () => {
      gone = true;
    };
  }, [lookKey, seed.id, seed.q]); // eslint-disable-line

  /** One page from Cosmos (by id, or by words). Throws when Cosmos does not answer. */
  const ask = async (by: { id?: string; q?: string }, cursor?: string) => {
    const sp = new URLSearchParams({ kind, ...(by.id ? { id: by.id } : { q: by.q ?? "" }), ...(cursor ? { cursor } : {}) });
    const r = await fetch(`/api/cosmos-find?${sp}`);
    const d = (await r.json().catch(() => ({}))) as { items?: Tile[]; next?: string | null; error?: string };
    if (!r.ok || !Array.isArray(d.items)) throw new Error(d.error || "Cosmos did not answer");
    return { items: d.items, next: d.next ?? null };
  };
  /** One page of the user's own pins: all of them, one board's, or found by words. */
  const askPins = async (cursor?: string) => {
    const sp = new URLSearchParams({ ...(pinQ ? { q: pinQ } : pinBoard ? { board: pinBoard } : {}), ...(cursor ? { bookmark: cursor } : {}) });
    const r = await fetch(`/api/connectors/pinterest/pins?${sp}`);
    const d = (await r.json().catch(() => ({}))) as { items?: Tile[]; next?: string | null; error?: string };
    if (!r.ok || !Array.isArray(d.items)) throw new Error(d.error || "Pinterest did not answer");
    return { items: d.items, next: d.next ?? null };
  };
  const load = async (more = false) => {
    if (pins) {
      const n = ++asked.current;
      setBusy(true);
      setErr("");
      try {
        const got = await askPins(more ? (next ?? undefined) : undefined);
        if (n !== asked.current) return;
        if (byPic && seed.pic) {
          const ranked = await byLook(seed.pic, got.items);
          if (n !== asked.current) return;
          got.items = ranked.tiles;
          if (!more) setMatched(ranked.ok);
        } else if (!more) setMatched(false);
        const seen = new Set(more ? items.map((t) => t.id) : []);
        setItems((more ? items : []).concat(got.items.filter((t) => !seen.has(t.id))));
        setNext(got.next);
      } catch (e) {
        if (n === asked.current) setErr((e as Error).message || "Pinterest did not answer");
      } finally {
        if (n === asked.current) setBusy(false);
      }
      return;
    }
    // signed in, a picture needs no words: Cosmos searches by the picture itself
    if (!here.id && !here.q.trim() && !here.words && !(here.pic && seed.pic && cos?.connected)) return setItems([]);
    const n = ++asked.current;
    setBusy(true);
    setErr("");
    if (!more) setPicWait(false);
    try {
      let got: { items: Tile[]; next: string | null } = { items: [], next: null };
      const lookAt = here.pic && seed.pic ? seed.pic : null;
      // search by picture on Cosmos itself (signed in, round 8): its results as they come, else the words and look below
      let byCosmos = false;
      if (more && lookAt && visual) got = await ask({ q: visual }, next ?? undefined);
      else if (more) got = await ask(here.id ? { id: here.id } : { q: here.q || here.words }, next ?? undefined);
      else if (lookAt && (await cosmosState()).connected) {
        // Cosmos's own upload takes 10 to 40 s: show the look-alikes first, swap in Cosmos's picture results when they come
        setPicWait(true);
        const first = !localStorage.getItem(SENT_KEY);
        const sp = new URLSearchParams({ pic: lookAt.src, kind, ...(lookAt.t != null ? { t: String(lookAt.t) } : {}) });
        void fetch(`/api/cosmos-find?${sp}`)
          .then(async (r) => ({ r, d: (await r.json().catch(() => ({}))) as { items?: Tile[]; next?: string | null; term?: string } }))
          .then(({ r, d }) => {
            if (n !== asked.current) return;
            if (r.ok && d.term && first) (localStorage.setItem(SENT_KEY, "1"), setToldSent(true));
            if (r.ok && Array.isArray(d.items) && d.items.length && d.term) {
              picDone.current = n;
              setItems(d.items.filter((t) => t.id !== here.id));
              setNext(d.next ?? null);
              setVisual(d.term);
              setMatched(false);
            }
          })
          .catch(() => {})
          .finally(() => n === asked.current && setPicWait(false));
      }
      if (more || byCosmos) {
        /* got already */
      } else if (lookAt) {
        setVisual(null);
        // no words yet (the picture is still being read): wait for them, the search runs again then
        if (!(here.words || "").trim()) return void setItems([]);
        // by the picture: candidates from its words (two pages, then fewer words when they are thin), in order by look
        const words = (here.words || "").trim().split(/\s+/).filter(Boolean);
        const tries = [words.join(" "), ...(words.length > 2 ? [words.slice(0, 2).join(" ")] : []), ...(words.length > 1 ? [words[0]] : [])];
        const pool: Tile[] = [];
        let failed: Error | null = null;
        for (const w of tries) {
          try {
            const a = await ask({ q: w });
            const b = a.next && a.items.length ? await ask({ q: w }, a.next).catch(() => ({ items: [] as Tile[], next: null })) : { items: [] as Tile[], next: null };
            for (const t of [...a.items, ...b.items]) if (!pool.some((x) => x.id === t.id)) pool.push(t);
            got.next = b.next ?? a.next;
            failed = null;
          } catch (e) {
            failed = e as Error;
          }
          if (n !== asked.current) return;
          if (pool.length >= 24) break;
        }
        if (failed && !pool.length) throw failed;
        const ranked = await byLook(lookAt, pool);
        if (n !== asked.current) return;
        got.items = ranked.tiles;
        setMatched(ranked.ok);
      } else {
        setMatched(false);
        setVisual(null);
        // never an empty panel when there is something to go on: the look-alikes, else the words, else fewer of them
        const words = (here.q || here.words || "").trim().split(/\s+/).filter(Boolean);
        const tries: { id?: string; q?: string }[] = [...(here.id ? [{ id: here.id }] : []), ...(words.length ? [{ q: words.join(" ") }] : []), ...(words.length > 2 ? [{ q: words.slice(0, 2).join(" ") }] : []), ...(words.length > 1 && !here.q ? [{ q: words[0] }] : [])];
        let failed: Error | null = null;
        for (const t of tries) {
          try {
            got = await ask(t);
            failed = null;
          } catch (e) {
            failed = e as Error;
            continue;
          }
          if (n !== asked.current) return;
          if (got.items.some((x) => x.id !== here.id)) break;
        }
        if (failed && !got.items.length) throw failed;
      }
      if (n !== asked.current || (!more && picDone.current === n)) return;
      if (more && here.pic && seed.pic && !visual) got.items = (await byLook(seed.pic, got.items)).tiles;
      if (n !== asked.current) return;
      const seen = new Set(more ? items.map((t) => t.id) : []);
      setItems((more ? items : []).concat(got.items.filter((t) => !seen.has(t.id) && t.id !== here.id)));
      setNext(got.next);
    } catch (e) {
      if (n === asked.current) setErr((e as Error).message || "Cosmos did not answer");
    } finally {
      if (n === asked.current) setBusy(false);
    }
  };
  useEffect(() => {
    void load();
  }, [here.id, here.q, here.words, here.pic, kind, source, pinBoard, pinQ, cos?.connected]); // eslint-disable-line

  // the next page loads when the end of the results comes into view (a drawer or the details panel, whichever scrolls)
  const end = useRef<HTMLDivElement>(null);
  const more = useRef(() => {});
  more.current = () => next && !busy && void load(true);
  useEffect(() => {
    const el = end.current;
    // in the details panel more comes on a click, so what is below stays in reach
    if (!el || inline) return;
    const io = new IntersectionObserver((es) => es.some((x) => x.isIntersecting) && more.current(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (inline || bare) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose, inline, bare]);

  const like = (t: Tile) => {
    setTrail((tr) => [...tr, { id: t.id, q: "", thumb: t.thumb }]);
    setQ("");
  };
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  // Drag a shot (or all the picked ones, when you drag one of them) out onto the board: it lands where you let go.
  const [ghost, setGhost] = useState<{ x: number; y: number; tiles: Tile[]; over: boolean } | null>(null);
  const dragged = useRef(false);
  /** Where a drop would land: on the board's canvas, not on a panel or this drawer. */
  const onBoard = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y);
    return !!el?.closest(".canvas") && !el.closest(".cz, .inspector, .sidebar, .tool-dock, .map-zoom, .topbar, .menu");
  };
  const startDrag = (e: React.PointerEvent, t: Tile) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    dragged.current = false;
    const tiles = picked.includes(t.id) && picked.length > 1 ? picked.map((id) => items.find((x) => x.id === id)).filter((x): x is Tile => !!x) : [t];
    const move = (ev: PointerEvent) => {
      if (!dragged.current && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      dragged.current = true;
      document.body.classList.add("cz-dragging");
      const onTl = !!lib?.canDrop(ev.clientX, ev.clientY);
      if (onTl) lib!.over(ev.clientX, ev.clientY, tiles);
      else lib?.leave();
      const over = onTl || onBoard(ev.clientX, ev.clientY) || overChat(ev.clientX, ev.clientY);
      setGhost({ x: ev.clientX, y: ev.clientY, tiles, over });
      // the section it would land in lights up (the board's own drop highlight)
      if (over) markDropTargetAt(ev.clientX, ev.clientY);
      else clearDropTarget();
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.classList.remove("cz-dragging");
      clearDropTarget();
      setGhost(null);
      const onTl = !!dragged.current && ev.type !== "pointercancel" && !!lib?.canDrop(ev.clientX, ev.clientY);
      lib?.leave();
      if (onTl) {
        lib!.drop(tiles, ev.clientX, ev.clientY);
        setPicked((p) => p.filter((x) => !tiles.some((t) => t.id === x)));
        return;
      }
      // let go over the chat bar or Claude's composer: they go with the next message as references (src/chatRefs.ts)
      if (dragged.current && ev.type !== "pointercancel" && overChat(ev.clientX, ev.clientY)) {
        window.dispatchEvent(new CustomEvent(CHAT_REF, { detail: { x: ev.clientX, y: ev.clientY, tiles: tiles.map((x) => ({ id: x.id, thumb: x.thumb, title: x.title })) } }));
        setPicked((p) => p.filter((x) => !tiles.some((t) => t.id === x)));
        return;
      }
      if (!dragged.current || ev.type === "pointercancel" || !onBoard(ev.clientX, ev.clientY)) return;
      window.dispatchEvent(new CustomEvent("shutta:cosmos-drop", { detail: { ids: tiles.map((x) => x.id), x: ev.clientX, y: ev.clientY, tiles: tiles.map((x) => ({ id: x.id, w: x.w, h: x.h, thumb: x.thumb })) } }));
      setPicked((p) => p.filter((x) => !tiles.some((t) => t.id === x)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const bring = async (ids: string[]) => {
    if (!ids.length || bringing || !onBring) return;
    setBringing(true);
    try {
      await onBring(ids);
      setPicked((p) => p.filter((x) => !ids.includes(x)));
    } finally {
      setBringing(false);
    }
  };

  // two columns, each shot at its own shape, filled shortest column first
  const cols: Tile[][] = [[], []];
  const hgt = [0, 0];
  for (const t of items) {
    const c = hgt[0] <= hgt[1] ? 0 : 1;
    cols[c].push(t);
    hgt[c] += t.h / Math.max(1, t.w);
  }

  return (
    <aside className={`${inline ? "cz inline" : bare ? "cz bare" : "cz"}${lib ? " lib" : ""}`} role={inline || bare ? undefined : "dialog"} aria-label={`More like this, on ${from}`} onPointerDown={(e) => e.stopPropagation()} onWheel={inline ? undefined : (e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {bare ? null : <header className="cz-head">
        <div className="cz-title">
          <b>More like this</b>
          {hasPins ? (
            <span className="mono cz-src" role="radiogroup" aria-label="From">
              {(["cosmos", "pinterest"] as Source[]).map((x) => (
                <button key={x} type="button" role="radio" aria-checked={source === x} className={source === x ? "on" : ""} onClick={() => (setSource(x), setPicked([]), setItems([]), setNext(null))} title={x === "pinterest" ? "Your own Pinterest boards and pins" : "All of Cosmos"}>
                  {x === "pinterest" ? "Pinterest" : "Cosmos"}
                </button>
              ))}
              {inline ? "" : ` · ${seed.label}`}
            </span>
          ) : (
            <span className="mono">Cosmos{inline ? "" : ` · ${seed.label}`}</span>
          )}
        </div>
        {inline ? null : (
          <button className="cz-x" onClick={onClose} aria-label="Close" title="Close  Esc">
            ×
          </button>
        )}
      </header>}
      {chip || (here.pic && seed.pic) ? (
        <div className={`cz-chip${here.pic && !chip ? " own" : ""}`}>
          {(chip?.thumb ?? (seed.pic ? thumbOf(seed.pic) : undefined)) ? <img src={chip?.thumb ?? thumbOf(seed.pic!)} alt="" /> : null}
          <span>
            Like {chip?.label ?? seed.label}
            {here.pic && visual && !busy ? <small className="cz-matched">Searched by picture</small> : here.pic && picWait ? <small className="cz-matched">Searching Cosmos by picture…</small> : here.pic && matched && !busy ? <small className="cz-matched">Matched by look</small> : null}
          </span>
          {chip ? (
            <button type="button" onClick={chip.onClear} aria-label="Clear" data-tip="Search by words instead">
              ×
            </button>
          ) : null}
        </div>
      ) : null}
      {/* the shots you went through, as pictures to step back to; word searches are not steps (the field shows them) */}
      {!pins && trail.some((s, i) => i > 0 && s.thumb) ? (
        <nav className="cz-trail" aria-label="Where you came from">
          {trail.map((s, i) =>
            s.thumb || i === 0 ? (
              <button key={i} className={i === trail.length - 1 ? "on" : ""} onClick={() => (setTrail(trail.slice(0, i + 1)), setQ(trail[i].q))} title={s.thumb ? "Back to shots like this one" : "Back to where you started"} aria-label={s.thumb ? "Back to shots like this one" : "Back to where you started"}>
                {s.thumb ? <img src={s.thumb} alt="" /> : <span aria-hidden="true">←</span>}
              </button>
            ) : null,
          )}
        </nav>
      ) : null}
      <form
        className="cz-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (pins) setPinQ(q.trim());
          // typed words replace a typed search; only a shot you went to ("More like this") is a step to come back to
          else if (q.trim()) setTrail((tr) => [...(tr[tr.length - 1]?.thumb || tr.length === 1 ? tr : tr.slice(0, -1)), { q: q.trim() }]);
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={pins ? "Search your pins" : here.id || here.pic ? "Or search Cosmos by words" : "Search Cosmos"} aria-label={pins ? "Search your pins" : "Search Cosmos"} />
        {pins ? (
          <div className="cz-kind cz-boards" role="radiogroup" aria-label="Board">
            {[{ id: "", name: "All pins", count: null } as PinBoard, ...pinBoards].map((b) => (
              <button type="button" key={b.id || "all"} role="radio" aria-checked={!pinQ && pinBoard === b.id} className={!pinQ && pinBoard === b.id ? "on" : ""} onClick={() => (setPinBoard(b.id), setPinQ(""), setQ(""))} title={b.count != null ? `${b.count} pins` : undefined}>
                {b.name}
              </button>
            ))}
          </div>
        ) : null}
        <div className="cz-kind" role="radiogroup" aria-label="Show" hidden={pins}>
          {(
            [
              ["video", "Films"],
              ["image", "Pictures"],
              ["all", "All"],
            ] as [Kind, string][]
          ).map(([k, n]) => (
            <button type="button" key={k} role="radio" aria-checked={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>
              {n}
            </button>
          ))}
        </div>
      </form>
      <div className="cz-grid">
        {err && !busy ? (
          <p className="cz-note cz-err" title={err.length <= 60 ? err : undefined}>
            {pins && /connect/i.test(err) ? err : `${from} did not answer.`}{" "}
            <button type="button" className="cz-retry" onClick={() => void load()}>
              Try again
            </button>
          </p>
        ) : null}
        {toldSent && here.pic ? <p className="cz-note cz-sent">Your picture went to Cosmos to find ones like it.</p> : null}
        {looking && !items.length ? <p className="cz-note">Looking at the picture…</p> : null}
        {here.pic && busy && !items.length && !looking ? <p className="cz-note">Matching by look…</p> : null}
        {!looking && !busy && !err && !items.length ? <p className="cz-note">{pins ? (pinQ ? "No pins found. Try other words." : "No pins here yet.") : here.id || here.q.trim() || here.words ? "Nothing found. Try other words." : "Search Cosmos in a few words."}</p> : null}
        {justHid ? (
          <p className="cz-note cz-hid">
            Hidden for good.{" "}
            <button type="button" onClick={() => unhide(justHid)}>
              Undo
            </button>
          </p>
        ) : null}
        <div className="cz-cols">
          {cols.map((col, i) => (
            <div key={i} className="cz-col">
              {col.map((t) => {
                const n = picked.indexOf(t.id);
                return (
                  <figure
                    key={t.id}
                    className={`cz-tile${n >= 0 ? " picked" : ""}`}
                    style={{ aspectRatio: `${t.w} / ${t.h}` }}
                    onPointerDown={(e) => startDrag(e, t)}
                    onClick={() => (dragged.current ? (dragged.current = false) : toggle(t.id))}
                    onDoubleClick={() => (lib ? lib.add(t) : void bring([t.id]))}
                    onMouseEnter={(e) => void e.currentTarget.querySelector("video")?.play().catch(() => {})}
                    onMouseLeave={(e) => e.currentTarget.querySelector("video")?.pause()}
                    title={lib ? "Drag onto the timeline, or double-click to add it at the playhead" : "Click to pick, drag onto the board, or double-click to bring it"}
                  >
                    <img src={t.thumb} alt="" loading="lazy" draggable={false} />
                    {t.video ? <video src={t.video} muted loop playsInline preload="none" /> : null}
                    {n >= 0 ? <span className="cz-n">{n + 1}</span> : null}
                    {t.dur ? <span className="cz-dur mono">{Math.round(t.dur)}s</span> : null}
                    <button
                      type="button"
                      className="cz-hide"
                      aria-label="Hide for good"
                      title="Hide for good"
                      onPointerDown={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onClick={(e) => (e.stopPropagation(), hide(t))}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 3l18 18" />
                        <path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.6 8.4 2 12 2 12s4 7 10 7a9.7 9.7 0 0 0 5.4-1.6" />
                        <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
                      </svg>
                    </button>
                    {t.id.startsWith("pin:") && (!t.title || only === "pinterest") ? null : (
                      <button
                        className="cz-like"
                        onClick={(e) => {
                          e.stopPropagation();
                          // a pin has no look-alikes of its own: its title becomes a Cosmos search
                          if (t.id.startsWith("pin:")) {
                            setSource("cosmos");
                            setTrail((tr) => [...tr, { q: short(t.title ?? ""), thumb: t.thumb }]);
                            setQ(short(t.title ?? ""));
                          } else like(t);
                        }}
                        title={t.id.startsWith("pin:") ? "Shots like this pin, on Cosmos" : "Shots like this one"}
                      >
                        More like this
                      </button>
                    )}
                  </figure>
                );
              })}
            </div>
          ))}
        </div>
        {busy && !(here.pic && !items.length) ? <p className="cz-note mono">Looking…</p> : null}
        <div ref={end} style={{ height: 1 }} />
        {inline && next && !busy && items.length ? (
          <button className="cz-more" onClick={() => void load(true)}>
            Show more
          </button>
        ) : null}
      </div>
      {ghost
        ? createPortal(
            <div className={`cz-ghost${ghost.over ? " over" : ""}`} style={{ left: ghost.x, top: ghost.y }} aria-hidden>
              {ghost.tiles.slice(0, 3).map((t, i) => (
                <img key={t.id} src={t.thumb} alt="" style={{ aspectRatio: `${t.w} / ${t.h}`, transform: `translate(${i * 6}px, ${i * 6}px) rotate(${i ? (i % 2 ? 3 : -3) : 0}deg)`, zIndex: 3 - i }} />
              ))}
              {ghost.tiles.length > 1 ? <span className="cz-ghost-n">{ghost.tiles.length}</span> : null}
            </div>,
            document.body,
          )
        : null}
      {lib ? null : <footer className={picked.length || !(inline || bare) ? "cz-foot" : "cz-foot quiet"}>
        <span className="mono">{picked.length ? `${picked.length} picked` : "Pick shots, or drag them onto the board"}</span>
        <button className="cz-bring" disabled={!picked.length || bringing} onClick={() => void bring(picked)}>
          {bringing ? "Bringing…" : "Bring to the board"}
        </button>
      </footer>}
    </aside>
  );
}
