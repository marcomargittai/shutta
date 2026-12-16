import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clearDropTarget, markDropTargetAt } from "./dropTarget";

/** Where a Cosmos search starts: a Cosmos shot (its element id), or words (a shot's facts, or typed). */
export type CosmosSeed = { id?: string; q: string; kind: Kind; label: string; /** no words: read the picture first (/api/look) */ look?: { src: string; t?: number } };
type Kind = "video" | "image" | "all";
/** A search is a few words, never a prompt: anything longer is cut to its first five words. */
const short = (q: string) => q.trim().split(/\s+/).filter(Boolean).slice(0, 5).join(" ");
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
export function CosmosPanel({ seed, onBring, onClose, inline = false }: { seed: CosmosSeed; onBring: (ids: string[]) => Promise<unknown>; onClose: () => void; /** in the details panel, not a drawer: no close, scrolls with the panel */ inline?: boolean }) {
  // the start: a look-alike search by its Cosmos id, else its words; the words also stand by in case the id finds nothing
  const first = () => ({ id: seed.id, q: seed.id ? "" : short(seed.q), words: short(seed.q) });
  const [trail, setTrail] = useState<{ id?: string; q: string; thumb?: string; words?: string }[]>(() => [first()]);
  const [q, setQ] = useState(seed.id ? "" : short(seed.q));
  const [kind, setKind] = useState<Kind>(seed.kind);
  const [items, setItems] = useState<Tile[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [bringing, setBringing] = useState(false);
  const here = trail[trail.length - 1];
  const asked = useRef(0);
  const [source, setSource] = useState<Source>("cosmos");
  const [hasPins, setHasPins] = useState(false);
  const [pinBoards, setPinBoards] = useState<PinBoard[]>([]);
  const [pinBoard, setPinBoard] = useState("");
  const [pinQ, setPinQ] = useState("");
  const pins = source === "pinterest";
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
    setQ(seed.id ? "" : short(seed.q));
    setKind(seed.kind);
    setPicked([]);
  }, [seed.id, seed.q, seed.kind]); // eslint-disable-line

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
    if (!here.id && !here.q.trim() && !here.words) return setItems([]);
    const n = ++asked.current;
    setBusy(true);
    setErr("");
    try {
      let got: { items: Tile[]; next: string | null } = { items: [], next: null };
      if (more) got = await ask(here.id ? { id: here.id } : { q: here.q }, next ?? undefined);
      else {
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
  }, [here.id, here.q, kind, source, pinBoard, pinQ]); // eslint-disable-line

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
    if (inline) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose, inline]);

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
      const over = onBoard(ev.clientX, ev.clientY);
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
      if (!dragged.current || ev.type === "pointercancel" || !onBoard(ev.clientX, ev.clientY)) return;
      window.dispatchEvent(new CustomEvent("shutta:cosmos-drop", { detail: { ids: tiles.map((x) => x.id), x: ev.clientX, y: ev.clientY, tiles: tiles.map((x) => ({ id: x.id, w: x.w, h: x.h, thumb: x.thumb })) } }));
      setPicked((p) => p.filter((x) => !tiles.some((t) => t.id === x)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const bring = async (ids: string[]) => {
    if (!ids.length || bringing) return;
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
    <aside className={inline ? "cz inline" : "cz"} role={inline ? undefined : "dialog"} aria-label={`More like this, on ${from}`} onPointerDown={(e) => e.stopPropagation()} onWheel={inline ? undefined : (e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <header className="cz-head">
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
      </header>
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
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={pins ? "Search your pins" : here.id ? "Or search Cosmos by words" : "Search Cosmos"} aria-label={pins ? "Search your pins" : "Search Cosmos"} />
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
        {looking && !items.length ? <p className="cz-note">Looking at the picture…</p> : null}
        {!looking && !busy && !err && !items.length ? <p className="cz-note">{pins ? (pinQ ? "No pins found. Try other words." : "No pins here yet.") : here.id || here.q.trim() || here.words ? "Nothing found. Try other words." : "Search Cosmos in a few words."}</p> : null}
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
                    onDoubleClick={() => void bring([t.id])}
                    onMouseEnter={(e) => void e.currentTarget.querySelector("video")?.play().catch(() => {})}
                    onMouseLeave={(e) => e.currentTarget.querySelector("video")?.pause()}
                    title="Click to pick, drag onto the board, or double-click to bring it"
                  >
                    <img src={t.thumb} alt="" loading="lazy" draggable={false} />
                    {t.video ? <video src={t.video} muted loop playsInline preload="none" /> : null}
                    {n >= 0 ? <span className="cz-n">{n + 1}</span> : null}
                    {t.dur ? <span className="cz-dur mono">{Math.round(t.dur)}s</span> : null}
                    {t.id.startsWith("pin:") && !t.title ? null : (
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
        {busy ? <p className="cz-note mono">Looking…</p> : null}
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
      <footer className={picked.length || !inline ? "cz-foot" : "cz-foot quiet"}>
        <span className="mono">{picked.length ? `${picked.length} picked` : "Pick shots, or drag them onto the board"}</span>
        <button className="cz-bring" disabled={!picked.length || bringing} onClick={() => void bring(picked)}>
          {bringing ? "Bringing…" : "Bring to the board"}
        </button>
      </footer>
    </aside>
  );
}
