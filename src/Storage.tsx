import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ConnectorList } from "./Connectors";
import { FI } from "./flowIcons";
import { askSoundSetup } from "./SoundSetup";
import "./storage.css";

/**
 * Settings > Storage and add-ons: everything that lives in Shutta, how much room it takes, and what it is for.
 * A sheet over the board (after ElevenLabs' settings: a rail of sections on the left, one calm page on the right).
 * Overview draws the room as one bar; Projects, Add-ons, Connectors and Caches each list their things with the
 * one or two buttons that make sense (Show in Finder, Move to Trash, Remove, Clear, Disconnect). Nothing is deleted
 * for good from here except caches, which fill again by themselves: the rest goes to the Mac's Trash.
 * Data from GET /api/storage (electron/storage.mjs).
 */

type Size = { size: number; local: number; files?: number };
type Part = Size & { id: "footage" | "made" | "references" | "working" | "other" };
type TopFile = { id: string; name: string; folder: string; kind: "clip" | "picture" | "sound" | "file"; size: number; local: number; used: boolean };
type Project = Size & { id: string; board: string; name: string; parts: Part[]; unused: { files: number; size: number }; top: TopFile[] };
type Own = Size & { id: string; name: string; what: string; empty: boolean };
type Addon = { id: string; name: string; what: string; uses: string[]; installed: boolean; install: "sound" | null; size: number };
type Tool = { id: string; name: string; what: string; found: boolean; where: string | null; size: number };
type Cache = { id: string; name: string; what: string; size: number; signsOut: boolean };
type State = {
  disk: { total: number; free: number } | null;
  projects: Project[];
  leftovers: (Size & { id: string; name: string })[];
  own: Own[];
  addons: Addon[];
  tools: Tool[];
  caches: Cache[];
};
type Keys = { elevenlabs: boolean; huggingface: boolean };

type Tab = "overview" | "projects" | "addons" | "connectors" | "caches";

const PART_NAME: Record<Part["id"], string> = {
  footage: "Your footage",
  made: "Made and edited",
  references: "References and films",
  working: "Breakdown files",
  other: "Other",
};
const PART_TIP: Record<Part["id"], string> = {
  footage: "Clips you brought in from your Mac (720p copies; the originals stay where they are).",
  made: "Pictures, clips and sound made with AI, and pictures you edited.",
  references: "Films broken down into shots, Cosmos and Pinterest pieces.",
  working: "Proxies, stems, isolated sounds and frames the Studio made from your films.",
  other: "Everything else in the project's media folder.",
};

export function bytes(n: number) {
  if (!n) return "Empty";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1000)));
  if (i === 0) i = 1;
  const v = n / 1000 ** i;
  return `${v >= 100 || i <= 1 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
}

const post = async (what: string, id: string) => {
  const r = await fetch(`/api/storage/${what}`, { method: "POST", headers: { "x-film-board": "1" }, body: JSON.stringify({ id }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "That did not work.");
};

export function Storage({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [s, setS] = useState<State | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [keys, setKeys] = useState<Keys | null>(null);
  const loadKeys = useCallback(() => void fetch("/api/storage/keys").then((r) => r.json()).then(setKeys).catch(() => {}), []);
  useEffect(loadKeys, [loadKeys]);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/storage");
      if (!r.ok) throw new Error("Could not measure the storage.");
      setS(await r.json());
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    let live = true;
    void load().then(() => !live && undefined);
    return () => void (live = false);
  }, [load]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  /** One button's work: confirm when asked, mark the row busy, measure again afterwards. */
  const act = async (id: string, work: () => Promise<void>, ask?: string) => {
    if (ask && !window.confirm(ask)) return;
    setBusy(id);
    try {
      await work();
      loadKeys();
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const ctx: Ctx = { s, keys, busy, act, go: setTab, close: onClose };

  const sum = (xs: { size: number }[]) => xs.reduce((n, x) => n + x.size, 0);
  const counts: Record<Tab, string> = s
    ? {
        overview: "",
        projects: bytes(s.projects.reduce((n, p) => n + p.local, 0) + s.leftovers.reduce((n, p) => n + p.local, 0)),
        addons: bytes(sum(s.addons)),
        connectors: "",
        caches: bytes(sum(s.caches)),
      }
    : { overview: "", projects: "", addons: "", connectors: "", caches: "" };

  const tabs: [Tab, string, ReactNode][] = [
    ["overview", "Overview", FI.grid],
    ["projects", "Projects", FI.folder],
    ["addons", "Add-ons", FI.spark],
    ["connectors", "Connectors", FI.link],
    ["caches", "Caches", FI.layers],
  ];

  return createPortal(
    <div className="stg-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="stg" role="dialog" aria-label="Storage and add-ons">
        <nav className="stg-rail">
          <div className="stg-rail-head">Storage and add-ons</div>
          {tabs.map(([id, name, ic]) => (
            <button key={id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>
              <span className="stg-ic">{ic}</span>
              <span className="stg-rail-name">{name}</span>
              {counts[id] ? <small>{counts[id]}</small> : null}
            </button>
          ))}
        </nav>
        <main className="stg-page">
          <button className="stg-x" aria-label="Close" data-tip="Close · Esc" onClick={onClose}>
            {FI.close}
          </button>
          {err ? (
            <div className="stg-err" onClick={() => setErr("")}>
              {err}
            </div>
          ) : null}
          {/* Connectors needs no measuring; every other tab shows its own loading state, and the rail and close work meanwhile */}
          {tab === "connectors" ? <Connectors {...ctx} /> : !s ? <Loading tab={tab} /> : tab === "overview" ? <Overview {...ctx} /> : tab === "projects" ? <Projects {...ctx} /> : tab === "addons" ? <Addons {...ctx} /> : <Caches {...ctx} />}
        </main>
      </div>
    </div>,
    document.body,
  );
}

type Ctx = { s: State | null; keys: Keys | null; busy: string | null; act: (id: string, work: () => Promise<void>, ask?: string) => Promise<void>; go: (t: Tab) => void; close: () => void };

const TAB_NAME: Record<Tab, string> = { overview: "Overview", projects: "Projects and media", addons: "Add-ons", connectors: "Connectors", caches: "Caches" };
function Loading({ tab }: { tab: Tab }) {
  return (
    <div className="stg-body">
      <h2>{TAB_NAME[tab]}</h2>
      <p className="stg-lead">Measuring what is on this Mac…</p>
      <div className="stg-bar shimmer" style={{ height: 14 }} />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="stg-skel shimmer" />
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- Overview */

function Overview({ s, keys, go }: Ctx) {
  if (!s) return null;
  const sum = (xs: { size: number }[]) => xs.reduce((n, x) => n + x.size, 0);
  const sumLocal = (xs: { local: number }[]) => xs.reduce((n, x) => n + x.local, 0);
  const projects = sum(s.projects) + sum(s.leftovers) + sum(s.own);
  const projectsLocal = sumLocal(s.projects) + sumLocal(s.leftovers) + sumLocal(s.own);
  const addons = sum(s.addons);
  const caches = sum(s.caches);
  const onMac = projectsLocal + addons + caches;
  const cloudOnly = projects - projectsLocal;
  const groups: { id: Tab; name: string; size: number; note: string; tone: number }[] = [
    { id: "projects", name: "Projects and media", size: projectsLocal, note: `${s.projects.length} projects${cloudOnly > 1e6 ? ` · ${bytes(cloudOnly)} more in iCloud` : ""}`, tone: 1 },
    { id: "addons", name: "Add-ons", size: addons, note: `${s.addons.filter((a) => a.installed).length} installed`, tone: 2 },
    { id: "caches", name: "Caches", size: caches, note: "Fill again by themselves", tone: 3 },
  ];
  const disk = s.disk;
  const other = disk ? Math.max(0, disk.total - disk.free - onMac) : 0;
  const scale = Math.max(1, onMac);
  const big = [...s.projects.flatMap((p) => p.top.map((f) => ({ ...f, project: p.name })))].sort((a, b) => b.size - a.size).slice(0, 5);

  return (
    <div className="stg-body">
      <div className="stg-hero">
        <span className="stg-hero-n">{bytes(onMac)}</span>
        <span className="stg-hero-t">Shutta on this Mac{disk ? ` · ${bytes(disk.free)} free of ${bytes(disk.total)}` : ""}</span>
      </div>
      <div className="stg-bar big" aria-hidden>
        {groups.map((g) => (
          <span key={g.id} className={`stg-seg t${g.tone}`} style={{ width: `${(g.size / scale) * 100}%` }} />
        ))}
      </div>
      {disk ? (
        <div className="stg-disk" data-tip={`Shutta ${bytes(onMac)} · other ${bytes(other)} · free ${bytes(disk.free)}`}>
          <span className="t1" style={{ width: `${(onMac / disk.total) * 100}%` }} />
          <span className="t4" style={{ width: `${(other / disk.total) * 100}%` }} />
        </div>
      ) : null}
      <div className="stg-legend">
        {groups.map((g) => (
          <button key={g.id} className="stg-lg" onClick={() => go(g.id)}>
            <i className={`stg-dot t${g.tone}`} />
            <span className="stg-lg-name">{g.name}</span>
            <span className="stg-lg-note">{g.note}</span>
            <b>{bytes(g.size)}</b>
            <span className="stg-chev">{FI.caret}</span>
          </button>
        ))}
        {disk ? (
          <div className="stg-lg quiet">
            <i className="stg-dot t4" />
            <span className="stg-lg-name">Other apps and files</span>
            <span className="stg-lg-note" />
            <b>{bytes(other)}</b>
            <span className="stg-chev" />
          </div>
        ) : null}
      </div>

      <h3>Biggest files</h3>
      <div className="stg-list">
        {big.map((f) => (
          <div key={f.id} className="stg-row">
            <span className="stg-kind">{kindIcon(f.kind)}</span>
            <span className="stg-row-main">
              <b>{f.name}</b>
              <small>
                {f.project}
                {f.folder ? ` · ${f.folder}` : ""}
              </small>
            </span>
            {!f.local ? <span className="stg-chip">In iCloud</span> : null}
            <span className="stg-size">{bytes(f.size)}</span>
          </div>
        ))}
      </div>

      <h3>Connected</h3>
      <div className="stg-pills">
        <span className={`stg-pill${keys?.elevenlabs ? " on" : ""}`}>ElevenLabs</span>
        <span className={`stg-pill${keys?.huggingface ? " on" : ""}`}>Hugging Face</span>
        <button className="stg-pill more" onClick={() => go("connectors")}>
          Cosmos, Pinterest, Higgsfield {FI.caret}
        </button>
      </div>
    </div>
  );
}

const kindIcon = (k: TopFile["kind"]) => (k === "clip" ? FI.video : k === "picture" ? FI.image : k === "sound" ? FI.sound : FI.doc);

/* ---------------------------------------------------------------- Projects */

function Projects({ s, busy, act }: Ctx) {
  const [open, setOpen] = useState<string | null>(null);
  if (!s) return null;
  const max = Math.max(1, ...s.projects.map((p) => p.size));
  return (
    <div className="stg-body">
      <h2>Projects and media</h2>
      <p className="stg-lead">Each project's pictures, clips and sound. Files only in iCloud take no room on this Mac until they are opened.</p>
      <div className="stg-cards">
        {s.projects.map((p) => {
          const isOpen = open === p.id;
          return (
            <div key={p.id} className={`stg-card${isOpen ? " open" : ""}`}>
              <button className="stg-card-head" onClick={() => setOpen(isOpen ? null : p.id)}>
                <span className="stg-card-name">
                  <b>{p.name}</b>
                  <small>
                    {p.files ?? 0} files · {bytes(p.local)} on this Mac
                    {p.size - p.local > 1e6 ? ` · ${bytes(p.size - p.local)} in iCloud` : ""}
                  </small>
                </span>
                <span className="stg-size big">{bytes(p.size)}</span>
                <span className={`stg-chev${isOpen ? " down" : ""}`}>{FI.caret}</span>
              </button>
              <div className="stg-bar" style={{ width: `${Math.max(4, (p.size / max) * 100)}%` }}>
                {p.parts
                  .filter((x) => x.size)
                  .map((x, i) => (
                    <span key={x.id} className={`stg-seg t${i + 1}`} style={{ width: `${(x.size / Math.max(1, p.size)) * 100}%` }} data-tip={`${PART_NAME[x.id]} · ${bytes(x.size)}`} />
                  ))}
              </div>
              {isOpen ? (
                <div className="stg-card-more">
                  <div className="stg-parts">
                    {p.parts
                      .filter((x) => x.size)
                      .map((x, i) => (
                        <div key={x.id} className="stg-part" title={PART_TIP[x.id]}>
                          <i className={`stg-dot t${i + 1}`} />
                          <span>{PART_NAME[x.id]}</span>
                          <b>{bytes(x.size)}</b>
                        </div>
                      ))}
                  </div>
                  <div className="stg-sub">
                    Biggest files
                    {p.unused.files ? (
                      <span className="stg-sub-note">
                        {p.unused.files} files ({bytes(p.unused.size)}) are not on any board
                      </span>
                    ) : null}
                  </div>
                  <div className="stg-list">
                    {p.top.map((f) => (
                      <div key={f.id} className={`stg-row hov${busy === f.id ? " busy" : ""}`}>
                        <span className="stg-kind">{kindIcon(f.kind)}</span>
                        <span className="stg-row-main">
                          <b>{f.name}</b>
                          <small>{f.folder || "media"}</small>
                        </span>
                        {!f.used ? <span className="stg-chip">Not on any board</span> : null}
                        {!f.local ? <span className="stg-chip">In iCloud</span> : null}
                        <span className="stg-size">{bytes(f.size)}</span>
                        <span className="stg-row-acts">
                          <IconBtn tip="Show in Finder" onClick={() => void act(f.id, () => post("reveal", f.id))}>
                            {FI.folder}
                          </IconBtn>
                          {!f.used ? (
                            <IconBtn tip="Move to Trash" onClick={() => void act(f.id, () => post("trash", f.id), `Move "${f.name}" (${bytes(f.size)}) to the Trash?\n\nNo board uses it. You can put it back from the Trash.`)}>
                              {FI.trash}
                            </IconBtn>
                          ) : null}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="stg-card-foot">
                    <button className="stg-btn" onClick={() => void act(p.id, () => post("reveal", p.id))}>
                      {FI.folder} Show media in Finder
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {s.leftovers.length ? (
        <>
          <h3>Left behind</h3>
          <p className="stg-lead">Media folders with no project. Usually what is left of a project deleted or renamed outside Shutta.</p>
          <div className="stg-list boxed">
            {s.leftovers.map((l) => (
              <div key={l.id} className={`stg-row${busy === l.id ? " busy" : ""}`}>
                <span className="stg-kind">{FI.folder}</span>
                <span className="stg-row-main">
                  <b>{l.name}</b>
                  <small>{l.files ? `${l.files} files` : "Empty"}</small>
                </span>
                <span className="stg-size">{bytes(l.size)}</span>
                <span className="stg-row-acts show">
                  {l.files ? (
                    <IconBtn tip="Show in Finder" onClick={() => void act(l.id, () => post("reveal", l.id))}>
                      {FI.folder}
                    </IconBtn>
                  ) : null}
                  <button className="stg-btn" onClick={() => void act(l.id, () => post("trash", l.id), `Move the folder "${l.name}" (${bytes(l.size)}) to the Trash?\n\nNo project uses it. You can put it back from the Trash.`)}>
                    Move to Trash
                  </button>
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}

      <h3>Shutta's own</h3>
      <div className="stg-list boxed">
        {s.own.map((o) => (
          <div key={o.id} className={`stg-row${busy === o.id ? " busy" : ""}`}>
            <span className="stg-kind">{o.id === "own:trash" ? FI.trash : o.id === "own:chat" ? FI.bubble : o.id === "own:export" ? FI.download : FI.duplicate}</span>
            <span className="stg-row-main">
              <b>{o.name}</b>
              <small>{o.what}</small>
            </span>
            <span className="stg-size">{bytes(o.size)}</span>
            <span className="stg-row-acts show">
              <IconBtn tip="Show in Finder" onClick={() => void act(o.id, () => post("reveal", o.id))}>
                {FI.folder}
              </IconBtn>
              {o.empty && o.files ? (
                <button className="stg-btn" onClick={() => void act(o.id, () => post("trash", o.id), `Empty ${o.name} (${bytes(o.size)})?\n\nIts files move to the Mac's Trash, where you can still put them back.`)}>
                  Empty
                </button>
              ) : null}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Add-ons */

function Addons({ s, busy, act, close }: Ctx) {
  if (!s) return null;
  return (
    <div className="stg-body">
      <h2>Add-ons</h2>
      <p className="stg-lead">Tools Shutta installed on this Mac for itself. Each runs here, so your films never leave the Mac for them.</p>
      <div className="stg-grid">
        {s.addons.map((a) => (
          <div key={a.id} className={`stg-addon${a.installed ? "" : " off"}${busy === a.id ? " busy" : ""}`}>
            <div className="stg-addon-top">
              <span className="stg-mark">{a.id === "addon:sound" ? FI.sound : a.id === "addon:sam" ? FI.mic : a.id === "addon:cosmos" ? FI.search : FI.app}</span>
              <span className={`stg-state${a.installed ? " on" : ""}`}>{a.installed ? "Installed" : "Not installed"}</span>
            </div>
            <b className="stg-addon-name">{a.name}</b>
            <p>{a.what}</p>
            <div className="stg-uses">
              {a.uses.map((u) => (
                <span key={u} className="stg-chip">
                  {u}
                </span>
              ))}
            </div>
            <div className="stg-addon-foot">
              <span className="stg-size">{a.installed ? bytes(a.size) : "—"}</span>
              {a.installed ? (
                <>
                  <IconBtn tip="Show in Finder" onClick={() => void act(a.id, () => post("reveal", a.id))}>
                    {FI.folder}
                  </IconBtn>
                  <button
                    className="stg-btn"
                    onClick={() =>
                      void act(a.id, () => post("trash", a.id), `Remove ${a.name} (${bytes(a.size)})?\n\nIt moves to the Mac's Trash. Until it is set up again, these stop working: ${a.uses.join(", ")}.`)
                    }
                  >
                    Remove
                  </button>
                </>
              ) : a.install === "sound" ? (
                <button className="stg-btn primary" onClick={() => (close(), askSoundSetup())}>
                  Install
                </button>
              ) : (
                <small className="stg-quiet">Set up when first used</small>
              )}
            </div>
          </div>
        ))}
      </div>

      <h3>Command line tools</h3>
      <p className="stg-lead">What Shutta runs to cut, read and bring in films. Ones from Homebrew belong to your Mac, not to Shutta.</p>
      <div className="stg-list boxed">
        {s.tools.map((t) => (
          <div key={t.id} className="stg-row">
            <span className="stg-kind mono">{t.name.slice(0, 2)}</span>
            <span className="stg-row-main">
              <b className="mono">{t.name}</b>
              <small>{t.what}</small>
            </span>
            <span className={`stg-chip${t.found ? "" : " warn"}`}>{t.found ? t.where : "Missing"}</span>
            <span className="stg-size">{t.found && t.size ? bytes(t.size) : ""}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Connectors */

function Connectors({ keys, busy, act }: Ctx) {
  const key = (id: string, name: string, what: string, on: boolean, url: string, off: () => Promise<unknown>) => (
    <div key={id} className={`conn-item${busy === id ? " busy" : ""}`}>
      <div className="conn-row">
        <span className="conn-mark">{name[0]}</span>
        <span className="conn-text">
          <b>{name}</b>
          <small>{on ? `Key saved in the Keychain · ${what}` : what}</small>
        </span>
        {on ? (
          <button className="conn-act" onClick={() => void act(id, async () => void (await off()), `Remove the ${name} key from this Mac?\n\n${what} stops until you add it again.`)}>
            Remove key
          </button>
        ) : (
          <a className="conn-act" href={url} target="_blank" rel="noreferrer">
            Get a key
          </a>
        )}
      </div>
    </div>
  );
  return (
    <div className="stg-body">
      <h2>Connectors</h2>
      <p className="stg-lead">Outside services Shutta talks to. Keys stay in the Mac's Keychain.</p>
      <div className="stg-conn">
        {keys ? key("key:elevenlabs", "ElevenLabs", "Makes pictures, clips and sound", keys.elevenlabs, "https://elevenlabs.io/app/settings/api-keys", () => fetch("/api/key", { method: "DELETE", headers: { "x-film-board": "1" } })) : null}
        {keys ? key("key:hf", "Hugging Face", "Fetches the model for Isolate a sound", keys.huggingface, "https://huggingface.co/settings/tokens", () => fetch("/api/isolate/token", { method: "DELETE", headers: { "x-film-board": "1" } })) : null}
        <ConnectorList />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Caches */

function Caches({ s, busy, act }: Ctx) {
  if (!s) return null;
  const total = s.caches.reduce((n, c) => n + c.size, 0);
  return (
    <div className="stg-body">
      <h2>Caches</h2>
      <p className="stg-lead">Copies kept so Shutta feels quick. Clearing one is always safe: it fills again as you work.</p>
      <div className="stg-list boxed">
        {s.caches.map((c) => (
          <div key={c.id} className={`stg-row${busy === c.id ? " busy" : ""}`}>
            <span className="stg-meter" aria-hidden>
              <i style={{ height: `${Math.max(6, (c.size / Math.max(1, total)) * 100)}%` }} />
            </span>
            <span className="stg-row-main">
              <b>{c.name}</b>
              <small>{c.what}</small>
            </span>
            <span className="stg-size">{bytes(c.size)}</span>
            <span className="stg-row-acts show">
              {c.signsOut ? (
                <span className="stg-quiet">Disconnect in Connectors</span>
              ) : (
                <button className="stg-btn" disabled={!c.size || busy === c.id} onClick={() => void act(c.id, () => post("clear", c.id))}>
                  {busy === c.id ? "Clearing…" : "Clear"}
                </button>
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function IconBtn({ tip, onClick, children }: { tip: string; onClick: () => void; children: ReactNode }) {
  return (
    <button className="stg-icbtn" data-tip={tip} aria-label={tip} onClick={onClick}>
      {children}
    </button>
  );
}
