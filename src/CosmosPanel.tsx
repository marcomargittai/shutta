import { useEffect, useRef, useState } from "react";

/** Where a Cosmos search starts: a Cosmos shot (its element id), or words (a shot's facts, or typed). */
export type CosmosSeed = { id?: string; q: string; kind: Kind; label: string };
type Kind = "video" | "image" | "all";
type Tile = { id: string; kind: "image" | "video"; thumb: string; video: string | null; w: number; h: number; dur: number | null; owner: string | null; url: string };

/**
 * More like this: a drawer over the board (and over the Studio) to browse Cosmos from one shot you like.
 * Click shots to pick them, bring the picks next to the shot you started from. Any result can start a new search
 * ("More like this" on its corner), and the trail of shots you came through stays at the top to step back.
 */
export function CosmosPanel({ seed, onBring, onClose, inline = false }: { seed: CosmosSeed; onBring: (ids: string[]) => Promise<unknown>; onClose: () => void; /** in the details panel, not a drawer: no close, scrolls with the panel */ inline?: boolean }) {
  const [trail, setTrail] = useState<{ id?: string; q: string; thumb?: string }[]>([{ id: seed.id, q: seed.q }]);
  const [q, setQ] = useState(seed.q);
  const [kind, setKind] = useState<Kind>(seed.kind);
  const [items, setItems] = useState<Tile[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [bringing, setBringing] = useState(false);
  const here = trail[trail.length - 1];
  const asked = useRef(0);

  useEffect(() => {
    setTrail([{ id: seed.id, q: seed.q }]);
    setQ(seed.q);
    setKind(seed.kind);
    setPicked([]);
  }, [seed.id, seed.q, seed.kind]); // eslint-disable-line

  const load = async (more = false) => {
    if (!here.id && !here.q.trim()) return setItems([]);
    const n = ++asked.current;
    setBusy(true);
    setErr("");
    const sp = new URLSearchParams({ kind, ...(here.id ? { id: here.id } : { q: here.q }), ...(more && next ? { cursor: next } : {}) });
    try {
      const r = await fetch(`/api/cosmos-find?${sp}`);
      const d = (await r.json()) as { items?: Tile[]; next?: string | null; error?: string };
      if (n !== asked.current) return;
      if (!r.ok) throw new Error(d.error || "Cosmos did not answer");
      const seen = new Set(more ? items.map((t) => t.id) : []);
      setItems((more ? items : []).concat((d.items ?? []).filter((t) => !seen.has(t.id) && t.id !== here.id)));
      setNext(d.next ?? null);
    } catch (e) {
      if (n === asked.current) setErr((e as Error).message);
    } finally {
      if (n === asked.current) setBusy(false);
    }
  };
  useEffect(() => {
    void load();
  }, [here.id, here.q, kind]); // eslint-disable-line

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
    <aside className={inline ? "cz inline" : "cz"} role={inline ? undefined : "dialog"} aria-label="More like this, on Cosmos" onPointerDown={(e) => e.stopPropagation()} onWheel={inline ? undefined : (e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <header className="cz-head">
        <div className="cz-title">
          <b>More like this</b>
          <span className="mono">Cosmos{inline ? "" : ` · ${seed.label}`}</span>
        </div>
        {inline ? null : (
          <button className="cz-x" onClick={onClose} aria-label="Close" title="Close  Esc">
            ×
          </button>
        )}
      </header>
      {trail.length > 1 ? (
        <nav className="cz-trail" aria-label="Where you came from">
          {trail.map((s, i) => (
            <button key={i} className={i === trail.length - 1 ? "on" : ""} onClick={() => (setTrail(trail.slice(0, i + 1)), setQ(trail[i].q))} title={i ? "Shots like this one" : "Where you started"}>
              {s.thumb ? <img src={s.thumb} alt="" /> : <span className="mono">Start</span>}
            </button>
          ))}
        </nav>
      ) : null}
      <form
        className="cz-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) setTrail((tr) => [...tr, { q: q.trim() }]);
        }}
      >
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={here.id ? "Or search Cosmos by words" : "Search Cosmos"} aria-label="Search Cosmos" />
        <div className="cz-kind" role="radiogroup" aria-label="Show">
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
        {err ? <p className="cz-note">{err}</p> : null}
        {!busy && !err && !items.length ? <p className="cz-note">Nothing found. Try other words.</p> : null}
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
                    onClick={() => toggle(t.id)}
                    onDoubleClick={() => void bring([t.id])}
                    onMouseEnter={(e) => void e.currentTarget.querySelector("video")?.play().catch(() => {})}
                    onMouseLeave={(e) => e.currentTarget.querySelector("video")?.pause()}
                    title="Click to pick, double-click to bring it to the board"
                  >
                    <img src={t.thumb} alt="" loading="lazy" />
                    {t.video ? <video src={t.video} muted loop playsInline preload="none" /> : null}
                    {n >= 0 ? <span className="cz-n">{n + 1}</span> : null}
                    {t.dur ? <span className="cz-dur mono">{Math.round(t.dur)}s</span> : null}
                    <button
                      className="cz-like"
                      onClick={(e) => {
                        e.stopPropagation();
                        like(t);
                      }}
                      title="Shots like this one"
                    >
                      More like this
                    </button>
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
      <footer className={picked.length || !inline ? "cz-foot" : "cz-foot quiet"}>
        <span className="mono">{picked.length ? `${picked.length} picked` : "Click shots to pick them"}</span>
        <button className="cz-bring" disabled={!picked.length || bringing} onClick={() => void bring(picked)}>
          {bringing ? "Bringing…" : "Bring to the board"}
        </button>
      </footer>
    </aside>
  );
}
