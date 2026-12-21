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
  set({ name, progress: 0, state: "running", dur });
  try {
    const r = (await exportCut(board, fileName, cut, (f) => job && job.state === "running" && set({ ...job, progress: f }), mine.signal, options)) as { src: string; saved?: string | null };
    const done: ExportJob = { name, progress: 1, state: "done", src: r.src, saved: r.saved ?? null, dur };
    set(done);
    return done;
  } catch (err) {
    set({ name, progress: job?.progress ?? 0, state: mine.signal.aborted ? "stopped" : "failed", error: String((err as Error).message ?? err), dur });
    return null;
  } finally {
    if (ab === mine) ab = null;
  }
}

/** Stops the running export (the pill asks first). */
export const stopExport = () => ab?.abort();
/** Puts away a finished, stopped or failed export's pill. */
export const clearExport = () => job?.state !== "running" && set(null);
