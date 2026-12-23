/** What of a film's footage is still only in iCloud (POST /api/footage-here, electron/here.mjs), and how to say it. */
export type Here = { files: number; bytes: number; away: number; awayBytes: number; left: number | null };

const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);

/** "about 40 s", "about 2 min", "a few seconds": rough on purpose; nothing when it is not known. */
export const roughly = (s: number | null | undefined) =>
  s == null || !Number.isFinite(s) ? "" : s < 10 ? "a few seconds" : s < 55 ? `about ${Math.round(s / 5) * 5} s` : s < 3600 ? `about ${Math.max(1, Math.round(s / 60))} min` : `about ${(s / 3600).toFixed(1)} h`;

/** "Getting footage from iCloud · 3 files, 240 MB · about 40 s left" */
export const hereLine = (h: Here) =>
  ["Getting footage from iCloud", `${h.away} ${h.away === 1 ? "file" : "files"}, ${size(h.awayBytes)}`, h.left != null ? `${roughly(h.left)} left` : ""].filter(Boolean).join(" · ");
