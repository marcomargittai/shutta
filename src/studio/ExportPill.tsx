import { useEffect, useState } from "react";
import { clearExport, stopExport, useExportJob } from "./exportJob";
import { roughly } from "./here";
import "./exportPill.css";

/**
 * The film being exported, on top of everything (board and Studio alike) until it is done: its name, how far it is,
 * and Stop, which asks first. Done, it says where the file went (Downloads) and offers Show in Finder.
 */
export function ExportPill() {
  const job = useExportJob();
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (job?.state !== "running") setAsking(false);
    // a finished export's line goes by itself after a while; a failure stays until it is closed
    if (job?.state === "done" || job?.state === "stopped") {
      const t = window.setTimeout(clearExport, 20000);
      return () => window.clearTimeout(t);
    }
  }, [job?.state]);
  if (!job) return null;
  const pct = Math.round(job.progress * 100);
  const show = () =>
    void fetch(job.saved ? `/api/reveal-download?path=${encodeURIComponent(job.saved)}` : `/api/reveal?path=${encodeURIComponent(job.src ?? "")}`, { method: "POST", headers: { "x-film-board": "1" } });
  return (
    <div className={`xp ${job.state}`} role="status" aria-live="polite" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {job.state === "running" ? (
        asking ? (
          <>
            <span className="xp-text">Stop exporting {job.name}?</span>
            <button className="xp-btn" onClick={() => setAsking(false)}>
              Keep going
            </button>
            <button className="xp-btn strong" onClick={() => (stopExport(), setAsking(false))}>
              Stop
            </button>
          </>
        ) : (
          <>
            <span className="xp-ring" style={{ ["--p" as string]: `${pct}%` }} aria-hidden />
            <span className="xp-text">
              Exporting <b>{job.name}</b>
            </span>
            <span className="xp-pct mono">{[`${pct}%`, job.note ?? (job.left != null ? `${roughly(job.left)} left` : "")].filter(Boolean).join(" · ")}</span>
            <button className="xp-btn" onClick={() => setAsking(true)} title="Stop the export">
              Stop
            </button>
          </>
        )
      ) : (
        <>
          <span className="xp-text">
            {job.state === "done" ? (
              <>
                <b>{job.name}</b> {job.saved ? "is in Downloads" : "is exported"}
              </>
            ) : job.state === "stopped" ? (
              "Export stopped"
            ) : (
              <>Export failed: {job.error}</>
            )}
          </span>
          {job.state === "done" ? (
            <button className="xp-btn strong" onClick={show}>
              Show in Finder
            </button>
          ) : null}
          <button className="xp-x" onClick={clearExport} aria-label="Close" title="Close">
            ×
          </button>
        </>
      )}
    </div>
  );
}
