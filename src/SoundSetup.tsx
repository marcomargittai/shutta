import { useCallback, useEffect, useRef, useState } from "react";
import "./soundsetup.css";

/**
 * One click sound tools (electron/sound-setup.mjs, /api/sound-setup). Hidden until asked for: the window event
 * `shutta:install-sound` (the first-start check, or `askSoundSetup()`), or a server answer that says
 * `needs: "sound-tools"` (a breakdown or a sound study on a Mac without them; see watchSoundTools in main.tsx).
 * Then one small card: what it is and how big, Install; while it works, one progress line with a stop button.
 */

type Tools = {
  supported: boolean;
  reason?: string;
  env: "ok" | "broken" | "missing";
  ready: boolean;
  repair: boolean;
  missing: string[];
  download: number;
  disk: number;
};
type Job = { state: "running" | "done" | "error" | "cancelled"; label: string | null; progress: number; error: string | null };
type Status = { tools: Tools; job: Job | null };

export type SoundSetupAsk = { auto?: boolean; reason?: string };

/** Ask for the sound tools card. `auto`: from a failed request (not shown again once dismissed this session). */
export function askSoundSetup(detail: SoundSetupAsk = {}) {
  window.dispatchEvent(new CustomEvent<SoundSetupAsk>("shutta:install-sound", { detail }));
}

/** For the window's fetch: an answer that says the sound tools are missing asks for the card. */
export function watchSoundTools(r: Response) {
  if (r.status !== 422 && r.status !== 424) return;
  void r
    .clone()
    .json()
    .then((j: { needs?: string; error?: string }) => j?.needs === "sound-tools" && askSoundSetup({ auto: true, reason: j.error }))
    .catch(() => {});
}

const size = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);

export function SoundSetupHost() {
  const [open, setOpen] = useState(false);
  const [st, setSt] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const dismissed = useRef(false);
  const timer = useRef(0);

  const poll = useCallback(async () => {
    window.clearTimeout(timer.current);
    try {
      const r = await fetch("/api/sound-setup");
      if (!r.ok) return null; // a guest: the sound tools are the host Mac's business
      const s = (await r.json()) as Status;
      setSt(s);
      if (s.job?.state === "running") timer.current = window.setTimeout(() => void poll(), 1200);
      else if (s.job?.state === "done") {
        window.dispatchEvent(new Event("shutta:sound-ready"));
        timer.current = window.setTimeout(() => setOpen(false), 4000);
      }
      return s;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const onAsk = (e: Event) => {
      const d = (e as CustomEvent<SoundSetupAsk>).detail ?? {};
      if (d.auto && dismissed.current) return;
      void poll().then((s) => {
        // nothing to offer when they are all there (unless a job is still showing its end)
        if (!s || (s.tools.ready && s.job?.state !== "running")) return;
        setError("");
        setOpen(true);
      });
    };
    window.addEventListener("shutta:install-sound", onAsk);
    return () => {
      window.removeEventListener("shutta:install-sound", onAsk);
      window.clearTimeout(timer.current);
    };
  }, [poll]);

  const start = async (repair: boolean) => {
    setError("");
    const r = await fetch("/api/sound-setup", { method: "POST", body: JSON.stringify({ repair }) });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) setError(j.error ?? "Could not start.");
    void poll();
  };
  const stop = async () => {
    await fetch("/api/sound-setup", { method: "DELETE" }).catch(() => {});
    void poll();
  };
  const close = () => {
    dismissed.current = true;
    window.clearTimeout(timer.current);
    setOpen(false);
  };

  if (!open || !st) return null;
  const { tools, job } = st;

  if (job?.state === "running")
    return (
      <div className="ss-card ss-line" role="status">
        <div className="ss-row">
          <span className="ss-text">{job.label ?? "Installing the sound tools"}</span>
          <span className="ss-pct">{Math.round(job.progress * 100)}%</span>
          <button className="icon ss-x" data-tip="Stop" aria-label="Stop" onClick={() => void stop()}>
            {cross}
          </button>
        </div>
        <div className="ss-bar">
          <div style={{ width: `${Math.max(2, job.progress * 100)}%` }} />
        </div>
      </div>
    );

  if (job?.state === "done" && tools.ready)
    return (
      <div className="ss-card ss-line" role="status">
        <div className="ss-row">
          <span className="ss-text">Sound tools are ready.</span>
        </div>
      </div>
    );

  const failed = job && (job.state === "error" || job.state === "cancelled") ? job.error : "";
  const repair = tools.repair;
  return (
    <div className="ss-card" role="dialog" aria-label="Sound tools">
      <div className="ss-row">
        <span className="ss-title">{repair ? "Repair the sound tools" : "Sound tools"}</span>
        <button className="icon ss-x" data-tip="Not now" aria-label="Not now" onClick={close}>
          {cross}
        </button>
      </div>
      {!tools.supported ? (
        <p className="ss-note">{tools.reason}</p>
      ) : (
        <>
          <p className="ss-note">
            {repair ? `Something is missing: ${tools.missing.join(", ")}.` : "Split a film's sound into voice, music and effects, and find the words said."}{" "}
            About {size(tools.download)} to download, {size(tools.disk)} on disk.
          </p>
          {failed || error ? <p className="ss-error">{failed || error}</p> : null}
          <button className="primary ss-go" onClick={() => void start(repair)}>
            {failed ? "Try again" : repair ? "Repair" : "Install"}
          </button>
        </>
      )}
    </div>
  );
}

const cross = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round">
    <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
  </svg>
);
