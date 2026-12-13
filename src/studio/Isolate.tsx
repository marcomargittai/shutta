import { useEffect, useState } from "react";
import type { Engine } from "./engine";
import { soundFile } from "./media";
import { speedOf, stemName, type Clip } from "./model";

/**
 * Isolate this sound, in the details panel of a selected sound clip: say what the sound is, and SAM Audio
 * (electron/isolate.mjs) lifts it out of the mix, anchored to where the clip is. The lifted sound lands on a lane of
 * its own under the clip. On a lifted sound the same place offers another try, or a different description.
 * A drawer: closed until opened, or opened from the clip's right-click menu (openIsolate).
 */

type Status = { installed: boolean; token: boolean; access: boolean | null; page: string };
type Result = { src: string; rest?: string; pad: number; rate: number; peaks: number[] };
type Run = { job: string; step: string; text: string; seed: number; error?: string; again: boolean; eng: Engine; clip: string };

const H = { "content-type": "application/json", "x-film-board": "1" };
let status: Status | null = null;
const runs = new Map<string, Run>(); // by the clip it was asked on
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
let opened: string | null = null; // the clip whose drawer a menu asked to open

async function readStatus() {
  status = await fetch("/api/isolate")
    .then((r) => r.json() as Promise<Status>)
    .catch(() => status);
  tell();
}

/** Open the drawer of clip `id` (from a menu). */
export function openIsolate(id: string) {
  opened = id;
  tell();
}

let polling = 0;
function poll() {
  if (polling) return;
  polling = window.setInterval(async () => {
    if (![...runs.values()].some((r) => !r.error)) return void (clearInterval(polling), (polling = 0));
    for (const [id, r] of runs) {
      if (r.error) continue;
      const j = await fetch(`/api/isolate?job=${r.job}`)
        .then((x) => x.json())
        .catch(() => null);
      if (!j) continue;
      r.step = j.step ?? r.step;
      if (j.state === "failed") {
        r.error = j.error || "It did not work.";
        if (j.code === "access") void readStatus();
      }
      if (j.state === "done") {
        runs.delete(id);
        const res = j.result as Result;
        if (r.again) r.eng.replaceIsolated(r.clip, res, r.text, r.seed);
        else {
          const c = r.eng.clip(r.clip);
          if (c) r.eng.addIsolated(c, res, r.text, r.seed);
        }
      }
    }
    tell();
  }, 1200);
}

async function start(eng: Engine, c: Clip, text: string, again: boolean) {
  const seed = again && c.iso ? c.iso.seed + 1 : 0;
  // where to listen: the sound the clip was lifted from (another try), or the clip's own sound
  const src = c.iso ? c.iso.of : soundFile(c.src, c.film, c.stem);
  const at = c.iso ? c.iso.at + c.in : c.in;
  const body = { film: c.film, src, in: at, dur: c.dur * speedOf(c), text, seed };
  const r = await fetch("/api/isolate", { method: "POST", headers: H, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  runs.set(c.id, { job: d.job, step: "starting", text, seed, again, eng, clip: c.id, error: r.ok ? undefined : d.error || "It did not start." });
  tell();
  poll();
}

const chev = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 6l6 6-6 6" />
  </svg>
);

export function Isolate({ eng, clip: c }: { eng: Engine; clip: Clip }) {
  const [, setRev] = useState(0);
  const [open, setOpen] = useState(() => !!c.iso || opened === c.id);
  const guess = c.iso?.text ?? (c.name && c.name !== stemName(c.stem) && !/ \d+$/.test(c.name) ? c.name.toLowerCase() : "");
  const [text, setText] = useState(guess);
  const [token, setToken] = useState("");
  const [tokenErr, setTokenErr] = useState("");
  useEffect(() => {
    const f = () => {
      if (opened === c.id) (opened = null), setOpen(true);
      setRev((v) => v + 1);
    };
    subs.add(f);
    f();
    return () => void subs.delete(f);
  }, [c.id]);
  useEffect(() => setText(guess), [c.id, guess]);
  useEffect(() => {
    if (open && !status) void readStatus();
  }, [open]);

  const run = runs.get(c.id);
  const busy = run && !run.error;
  const ready = status?.installed && status.token && status.access !== false;
  const saveToken = async () => {
    setTokenErr("");
    const r = await fetch("/api/isolate/token", { method: "POST", headers: H, body: JSON.stringify({ token }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return setTokenErr(d.error || "That did not work.");
    setToken("");
    status = d;
    tell();
  };
  const go = (again: boolean) => text.trim() && void start(eng, c, text.trim(), again);

  return (
    <div className={`stx-fold${open ? " open" : ""}`}>
      <button className="stx-fold-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{c.iso ? "Isolated" : "Isolate a sound"}</span>
        {c.iso ? <span className="stx-fold-sub">{c.iso.text}</span> : busy ? <span className="stx-fold-sub">Working</span> : null}
        <span className="stx-fold-chev">{chev}</span>
      </button>
      {open ? (
        <div className="stx-fold-body stx-iso" onKeyDown={(e) => e.stopPropagation()}>
          {!status ? (
            <p className="stx-iso-note">Looking</p>
          ) : !status.installed ? (
            <p className="stx-iso-note">SAM Audio is not set up on this Mac.</p>
          ) : !status.token || status.access === false ? (
            <>
              <ol className="stx-iso-steps">
                <li>
                  <a href={status.page} target="_blank" rel="noreferrer">
                    Ask Meta for access
                  </a>{" "}
                  on Hugging Face (it is approved by hand)
                </li>
                <li className={status.token ? "done" : ""}>
                  Paste a{" "}
                  <a href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer">
                    Hugging Face token
                  </a>{" "}
                  (Read is enough)
                </li>
              </ol>
              {status.token ? (
                <div className="stx-iso-row">
                  <span className="stx-iso-note">Waiting for Meta to approve it</span>
                  <button className="st-pill ghost small" onClick={() => void readStatus()}>
                    Check
                  </button>
                </div>
              ) : (
                <div className="stx-iso-row">
                  <input className="stx-iso-in" type="password" value={token} placeholder="hf_..." onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void saveToken()} aria-label="Hugging Face token" />
                  <button className="st-pill small" disabled={!token.trim()} onClick={() => void saveToken()}>
                    Save
                  </button>
                </div>
              )}
              {tokenErr ? <p className="stx-iso-err">{tokenErr}</p> : null}
            </>
          ) : (
            <>
              <div className="stx-iso-row">
                <input
                  className="stx-iso-in"
                  value={text}
                  placeholder="The sound: a door slam, a whoosh"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !busy && go(!!c.iso && text.trim() === c.iso.text)}
                  disabled={!!busy}
                  aria-label="What the sound is"
                />
                {c.iso && text.trim() === c.iso.text ? (
                  <button className="st-pill ghost small" disabled={!!busy || !ready} onClick={() => go(true)} title="Another try at the same sound">
                    Try again
                  </button>
                ) : (
                  <button className="st-pill small" disabled={!!busy || !ready || !text.trim()} onClick={() => go(!!c.iso)} title={c.iso ? "Lift this sound instead" : "Lift this sound out onto a lane of its own"}>
                    Isolate
                  </button>
                )}
              </div>
              {busy ? <p className="stx-iso-note stx-iso-busy">{run.step.charAt(0).toUpperCase() + run.step.slice(1)}</p> : null}
              {run?.error ? <p className="stx-iso-err">{run.error}</p> : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
