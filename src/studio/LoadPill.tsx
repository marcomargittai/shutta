import { useEffect, useState } from "react";
import { exporting } from "./exportJob";
import { hereLine, type Here } from "./here";
import { breakdown } from "./media";
import "./exportPill.css";

type Eng = { dead?: boolean; waiting?: number; edit?: { clips: { kind: string; film: string; src: string; off?: boolean }[] } };

/**
 * What the open film is waiting for, over the board and the Studio, only while it waits: footage iCloud has taken off
 * this Mac (it starts coming back as soon as the film opens; how much is left and about how long), or a picture that
 * is slow to load. Nothing when the film is ready.
 */
export function LoadPill({ open }: { open: boolean }) {
  const [line, setLine] = useState("");
  useEffect(() => {
    if (!open) return void setLine("");
    let off = false,
      asked = "",
      away: Here | null = null,
      next = 0,
      busy = false;
    const look = async () => {
      const e = (window as unknown as { __studio?: Eng }).__studio;
      if (!e?.edit || e.dead) return setLine("");
      const srcs = [...new Set(e.edit.clips.filter((c) => !c.off && c.kind !== "text").map((c) => (c.kind === "video" ? (breakdown(c.film).manifest?.proxy ?? c.src) : c.src)))].filter(Boolean).sort();
      const key = srcs.join("|");
      if (!busy && srcs.length && (key !== asked || (away?.away && Date.now() > next))) {
        busy = true;
        asked = key;
        const r = await fetch("/api/footage-here", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ srcs, bring: true }) }).catch(() => null);
        away = r?.ok ? ((await r.json()) as Here) : null;
        next = Date.now() + 1500;
        busy = false;
      }
      if (off) return;
      // while an export runs its own pill says it
      setLine(away?.away && !exporting() ? hereLine(away) : (e.waiting ?? 0) > 900 ? "Loading the picture" : "");
    };
    const t = window.setInterval(() => void look(), 400);
    return () => ((off = true), clearInterval(t));
  }, [open]);
  if (!line) return null;
  return (
    <div className={`xp load${exporting() ? " under" : ""}`} role="status" aria-live="polite">
      <span className="xp-spin" aria-hidden />
      <span className="xp-text">{line}</span>
    </div>
  );
}
