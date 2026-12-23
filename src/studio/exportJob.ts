/**
 * The film being exported, one at a time, for the whole app: it runs on when the Studio closes or steps aside, its
 * progress shows in one pill (ExportPill.tsx), it stops only on purpose (the pill's Stop, confirmed), and closing or
 * quitting Shutta while it runs asks first (beforeunload; electron/main.mjs answers with a dialog).
 */
import { useSyncExternalStore } from "react";
import { exportCut } from "./render";

export type ExportJob = {
  name: string;
  /** 0..1 */
  progress: number;
  /** what it is doing when it is not drawing (footage coming back from iCloud, finishing, waiting for a film) */
  note?: string;
  /** seconds left, once there is a pace to tell it from */
  left?: number | null;
  state: "running" | "done" | "failed" | "stopped";
  /** the file in the project (data-relative) */
  src?: string;
  /** its copy in ~/Downloads */
  saved?: string | null;
  error?: string;
  /** the export was a part of the cut: its length in seconds */
  dur?: number;
};

let job: ExportJob | null = null;
let ab: AbortController | null = null;
const subs = new Set<() => void>();
const set = (j: ExportJob | null) => {
  job = j;
  subs.forEach((f) => f());
};

export const exportJob = () => job;
export const useExportJob = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => job,
  );
/** Only the percent, for the Studio's Export button (null: nothing runs): a new pace or note does not draw the Studio again. */
export const useExportPct = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => (job?.state === "running" ? Math.round(job.progress * 100) : null),
  );
export const exporting = () => job?.state === "running";

// closing the window or quitting while a film exports: the app asks first
window.addEventListener("beforeunload", (e) => {
  if (!exporting()) return;
  e.preventDefault();
  e.returnValue = "";
});

/** Starts an export (none may be running): resolves with the result once it is done, null when stopped or failed. */
export async function startExport(name: string, args: Parameters<typeof exportCut>, dur: number): Promise<ExportJob | null> {
  if (exporting()) return null;
  const [board, fileName, cut, , , options] = args;
  ab = new AbortController();
  const mine = ab;
  // the pace of the last 20 s tells how long the rest takes; a film that keeps it waiting is said, not hidden
  let pace: [number, number][] = [];
  let moved = Date.now(),
    seen = 0,
    told = 0;
  const live = () => job?.state === "running" && ab === mine;
  const tell = (f: number, note?: string) => {
    if (!live()) return;
    const now = Date.now();
    if (f > seen) (moved = now), (seen = f);
    pace = [...pace.filter(([t]) => now - t < 20000), [now, f]];
    // a few times a second is enough to see: every tell draws the pill (and the Studio's button) again
    if (now - told < 400 && note === job!.note && f < 1) return;
    told = now;
    const [t0, f0] = pace[0];
    const left = f > f0 && now - t0 > 3000 ? ((1 - f) * (now - t0)) / 1000 / (f - f0) : (job!.left ?? null);
    set({ ...job!, progress: f, note, left: note ? null : left });
  };
  const slow = window.setInterval(() => live() && !job!.note && Date.now() - moved > 6000 && set({ ...job!, note: "Waiting for a film to load", left: null }), 1000);
  set({ name, progress: 0, state: "running", dur });
  try {
    // Stop is at once, whatever the export is waiting for
    const stop = new Promise<never>((_, rej) => mine.signal.addEventListener("abort", () => rej(new Error("Export stopped")), { once: true }));
    const r = (await Promise.race([exportCut(board, fileName, cut, tell, mine.signal, options), stop])) as { src: string; saved?: string | null };
    const done: ExportJob = { name, progress: 1, state: "done", src: r.src, saved: r.saved ?? null, dur };
    set(done);
    return done;
  } catch (err) {
    set({ name, progress: job?.progress ?? 0, state: mine.signal.aborted ? "stopped" : "failed", error: String((err as Error).message ?? err), dur });
    return null;
  } finally {
    clearInterval(slow);
    if (ab === mine) ab = null;
  }
}

/** Stops the running export (the pill asks first). */
export const stopExport = () => ab?.abort();
/** Puts away a finished, stopped or failed export's pill. */
export const clearExport = () => job?.state !== "running" && set(null);
