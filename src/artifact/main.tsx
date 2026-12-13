/**
 * The Studio on its own, for a claude.ai artifact page: one cut, no board, no server. scripts/artifact-export.mjs
 * writes data.json (the cut, its films' breakdowns, peaks, and where each file's light copy is) next to this page.
 *
 * The Studio keeps talking to the app's API; a fetch stand-in answers it from data.json:
 * - /api/breakdown, /api/studio/edits and /files/ peaks come from data.json;
 * - the cut is read and saved through /api/file: saved to this browser (localStorage) and, when the page has its
 *   shared db, to db: the cut as `edits/<cut key>` ({ cut, board, edit without notes, savedAt }) and each comment as
 *   `notes/<cut key>--<note id>` ({ ...note, cut, board }, a deleted one stays as { id, cut, deleted: true });
 * - anything else (export, cut-outs, Claude) answers "Only in the Shutta app".
 * Paths in the cut stay the app's own (data-relative), so a cut changed here can go back into the app as it is.
 */
import { createRoot } from "react-dom/client";
import { Studio, type StudioVideo } from "../studio/Studio";
import { setFileMap, type Breakdown, type Edit, type Note } from "../studio/model";
import { applyTheme, ThemeToggle } from "../theme";
import { emitChange } from "./shims";
import "../theme.css";
import "../board.css";
import "./artifact.css";

type Data = {
  board: string;
  cut: string;
  name?: string;
  exportedAt: number;
  edit: Edit;
  videos: StudioVideo[];
  films: Record<string, Breakdown>;
  peaks: Record<string, unknown>;
  files: Record<string, string>;
};

// ---------- the shared db, when the page has one ----------
type Snap = { id?: string; exists?: boolean; data: () => Record<string, unknown> | undefined };
type Db = {
  doc: (p: string) => { set: (v: object) => Promise<unknown>; get: () => Promise<Snap>; delete: () => Promise<unknown> };
  collection: (p: string) => { onSnapshot: (f: (s: { docs: Snap[] }) => void, err?: (e: unknown) => void) => () => void };
};

const keyOf = (cut: string) => cut.replace(/[^A-Za-z0-9_-]/g, "_");
const LOCAL = (board: string, cut: string) => `shutta-artifact:${board}:${cut}`;
const OFF = "Only in the Shutta app";

/** JSON with sorted keys: two edits are the same cut when this is equal, whatever order their fields came in. */
const stable = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v);

async function boot() {
  applyTheme();
  const data = (await (await fetch("./data.json")).json()) as Data;
  const board = data.board;
  const editPath = (cut: string) => `studio/${board}/${cut.replace(/[^a-zA-Z0-9_~-]/g, "_")}.json`;
  const cutOfPath = (p: string) => {
    const m = p.match(/^studio\/[^/]+\/(.+)\.json$/);
    return m ? m[1] : null;
  };

  // files: the app's data-relative paths, mapped to this page's light copies
  setFileMap((p) => {
    const f = data.files[p];
    if (f) return `./${f}`;
    if (data.peaks[p]) return `./__peaks/${encodeURIComponent(p)}`;
    return "data:,";
  });

  // ---------- what the page knows of each cut ----------
  type Saved = { edit: Edit; savedAt: number };
  const fromDb = new Map<string, Saved>(); // edits/<key>, without notes
  const dbNotes = new Map<string, Map<string, Note & { deleted?: boolean }>>(); // cut -> note id -> note
  /** The cut as the Studio has it now (what it last saved, or what it was last given). */
  const current = new Map<string, Edit>();
  let db: Db | null = null;
  const mySaved = new Map<string, number>();

  const local = (cut: string): Saved | null => {
    try {
      return JSON.parse(localStorage.getItem(LOCAL(board, cut)) || "null");
    } catch {
      return null;
    }
  };
  /** The newest of: the exported cut, this browser's copy, the shared copy; with every comment. */
  const merged = (cut: string): Edit | null => {
    const options: Saved[] = [];
    if (cut === data.cut) options.push({ edit: data.edit, savedAt: data.exportedAt });
    const l = local(cut);
    if (l?.edit) options.push(l);
    const d = fromDb.get(cut);
    if (d?.edit) options.push(d);
    if (!options.length) return null;
    const best = options.reduce((a, b) => (b.savedAt > a.savedAt ? b : a));
    const e = JSON.parse(JSON.stringify(best.edit)) as Edit;
    if (db) {
      // shared comments: the exported ones, then every one in db (db wins; a deleted one goes)
      const notes = new Map<string, Note>();
      for (const n of (cut === data.cut ? data.edit.notes : null) ?? []) notes.set(n.id, n);
      for (const [id, n] of dbNotes.get(cut) ?? []) {
        if (n.deleted) notes.delete(id);
        else {
          const { cut: _c, board: _b, deleted: _d, ...rest } = n as Note & { cut?: string; board?: string; deleted?: boolean };
          notes.set(id, rest as Note);
        }
      }
      const list = [...notes.values()].sort((a, b) => a.at - b.at);
      if (list.length) e.notes = list;
      else delete e.notes;
    }
    return e;
  };

  // ---------- saving ----------
  const saveT = new Map<string, number>();
  const save = (cut: string, edit: Edit) => {
    const savedAt = Date.now();
    mySaved.set(cut, savedAt);
    const prev = current.get(cut);
    current.set(cut, edit);
    try {
      localStorage.setItem(LOCAL(board, cut), JSON.stringify({ edit, savedAt }));
    } catch {}
    const d = db;
    if (!d) return;
    const key = keyOf(cut);
    // comments one by one, at once: two people commenting never overwrite each other
    const before = new Map((prev?.notes ?? []).map((n) => [n.id, n]));
    const now = new Map((edit.notes ?? []).map((n) => [n.id, n]));
    for (const [id, n] of now)
      if (stable(before.get(id)) !== stable(n)) {
        const doc = { ...n, cut, board };
        (dbNotes.get(cut) ?? dbNotes.set(cut, new Map()).get(cut)!).set(id, doc);
        void d.doc(`notes/${key}--${keyOf(id)}`).set(doc).catch((err) => console.warn("comment not shared", err));
      }
    for (const id of before.keys())
      if (!now.has(id)) {
        const doc = { id, cut, board, deleted: true } as unknown as Note & { deleted: boolean };
        dbNotes.get(cut)?.set(id, doc);
        void d.doc(`notes/${key}--${keyOf(id)}`).set(doc).catch(() => {});
      }
    // the cut itself, a moment after the last change
    clearTimeout(saveT.get(cut));
    saveT.set(
      cut,
      window.setTimeout(() => {
        const { notes: _n, ...rest } = edit;
        const body = { cut, board, edit: rest, savedAt };
        if (JSON.stringify(body).length > 500_000) return console.warn("The cut is too big to share (over 500 KB)");
        fromDb.set(cut, { edit: rest as Edit, savedAt });
        void d.doc(`edits/${keyOf(cut)}`).set(body).catch((err) => console.warn("cut not shared", err));
      }, 1200),
    );
  };

  // ---------- the API, answered here ----------
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw, location.href);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const p = u.pathname;
    const at = (s: string) => p.endsWith(s);
    if (p.includes("/__peaks/")) return json(data.peaks[decodeURIComponent(p.split("/__peaks/")[1])] ?? null, data.peaks[decodeURIComponent(p.split("/__peaks/")[1])] ? 200 : 404);
    if (at("/api/breakdown")) {
      const b = data.films[u.searchParams.get("film") ?? ""];
      return json(b ?? { state: "error", error: OFF });
    }
    if (at("/api/file")) {
      const path = u.searchParams.get("path") ?? "";
      const cut = cutOfPath(path);
      if (!cut) return json({ error: OFF }, 404);
      if (method === "PUT") {
        const body = init?.body;
        try {
          save(cut, JSON.parse(typeof body === "string" ? body : "null") as Edit);
          return json({ ok: true });
        } catch {
          return json({ error: "Not saved" }, 400);
        }
      }
      const e = merged(cut);
      if (!e) return json({ error: "No such cut here" }, 404);
      current.set(cut, e);
      return json(e);
    }
    if (at("/api/studio/edits")) {
      const ids = new Set([data.cut, ...fromDb.keys()]);
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) ?? "";
        if (k.startsWith(LOCAL(board, ""))) ids.add(k.slice(LOCAL(board, "").length));
      }
      return json({
        edits: [...ids].map((id) => {
          const e = current.get(id) ?? merged(id);
          return { id: id.replace(/[^a-zA-Z0-9_~-]/g, "_"), film: e?.film ?? data.edit.film, name: e?.name, clips: e?.clips.length ?? 0 };
        }),
      });
    }
    if (p.includes("/api/")) return json({ error: OFF }, 400);
    return real(input, init);
  };

  /** Tell the Studio a cut changed, when what it would read now is not what it has. */
  const refresh = (cut: string) => {
    const now = merged(cut);
    const had = current.get(cut);
    if (!now || !had || stable(now) === stable(had)) return;
    emitChange(editPath(cut));
  };

  // ---------- the page ----------
  const root = createRoot(document.getElementById("root")!);
  const open: StudioVideo = { id: data.cut, film: data.edit.film, name: data.name || data.edit.name || data.cut };
  const draw = (notice: string) =>
    root.render(<Studio board={board} videos={data.videos} open={open} mode="full" onMode={() => {}} onClose={() => {}} onBoard={() => {}} web={{ notice }} themeToggle={<ThemeToggle className="st-ib" />} />);
  const LOCAL_ONLY = "Comments save only in this browser here";
  draw(LOCAL_ONLY);

  // the shared db arrives later (or never): then comments and changes are shared and others' arrive live
  const use = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude?.use;
  if (!use) return;
  const got = (await use("db").catch(() => null)) as Db | null;
  if (!got) return;
  db = got;
  draw("Comments and changes are shared with everyone on this page");
  db.collection("edits").onSnapshot(
    (s) => {
      for (const d of s.docs) {
        const v = d.data() as { cut?: string; board?: string; edit?: Edit; savedAt?: number } | undefined;
        if (!v?.cut || !v.edit || v.board !== board) continue;
        const had = fromDb.get(v.cut);
        if (had && had.savedAt >= (v.savedAt ?? 0)) continue;
        fromDb.set(v.cut, { edit: v.edit, savedAt: v.savedAt ?? 0 });
        if (mySaved.get(v.cut) !== v.savedAt) refresh(v.cut);
      }
    },
    (err) => console.warn("shared cuts unavailable", err),
  );
  let first = true;
  db.collection("notes").onSnapshot(
    (s) => {
      const touched = new Set<string>();
      const wasFirst = first;
      first = false;
      for (const d of s.docs) {
        const v = d.data() as (Note & { cut?: string; board?: string; deleted?: boolean }) | undefined;
        if (!v?.cut || !v.id || v.board !== board) continue;
        const m = dbNotes.get(v.cut) ?? dbNotes.set(v.cut, new Map()).get(v.cut)!;
        if (stable(m.get(v.id)) === stable(v)) continue;
        m.set(v.id, v);
        touched.add(v.cut);
      }
      // comments made in this browser before the db answered (or on an earlier visit without it) go up now
      if (wasFirst)
        for (const [cut, e] of current) {
          const known = dbNotes.get(cut);
          const shipped = new Set((cut === data.cut ? data.edit.notes ?? [] : []).map((n) => n.id));
          for (const n of e.notes ?? [])
            if (!known?.has(n.id) && !shipped.has(n.id)) {
              const doc = { ...n, cut, board };
              (dbNotes.get(cut) ?? dbNotes.set(cut, new Map()).get(cut)!).set(n.id, doc);
              void db!.doc(`notes/${keyOf(cut)}--${keyOf(n.id)}`).set(doc).catch(() => {});
            }
        }
      for (const cut of touched) refresh(cut);
    },
    (err) => console.warn("shared comments unavailable", err),
  );
}

void boot().catch((err) => {
  const el = document.getElementById("root");
  if (el) el.textContent = `This cut could not load: ${String((err as Error)?.message ?? err)}`;
});
