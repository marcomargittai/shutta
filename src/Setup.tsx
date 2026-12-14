import { useCallback, useEffect, useState } from "react";
import { signInClaude } from "./Chat";
import "./setup.css";

/**
 * The first-start check: a small card that shows only when something Shutta needs is missing on this Mac
 * (GET /api/setup `tools`, from electron/tools.mjs). ffmpeg or ffprobe missing blocks most of the app, so that card
 * cannot be put away. Claude and the sound tools are one row each; the card can be put away and comes back only
 * when something else goes missing. Nothing shows when all is fine, or for a guest (no `tools` in the answer).
 */
type Tool = { ok: boolean; path?: string; version?: string; hint: string; signedIn?: boolean };
type Tools = { ffmpeg: Tool; ffprobe: Tool; ytdlp: Tool; cloudflared: Tool; claude: Tool; soundTools: Tool };

const AWAY = "shutta.setup.away"; // which missing things the user already put away

export function SetupCheck() {
  const [tools, setTools] = useState<Tools | null>(null);
  const [away, setAway] = useState(() => localStorage.getItem(AWAY) ?? "");
  const [signing, setSigning] = useState(false);

  const check = useCallback(() => {
    void fetch("/api/setup")
      .then((r) => r.json())
      .then((s: { tools?: Tools }) => setTools(s.tools ?? null))
      .catch(() => {});
  }, []);
  useEffect(check, [check]);

  if (!tools) return null;
  const blocking = !tools.ffmpeg.ok || !tools.ffprobe.ok;
  const claudeMissing = !tools.claude.ok;
  const soundMissing = !tools.soundTools.ok;
  const missing = [!tools.ffmpeg.ok && "ffmpeg", !tools.ffprobe.ok && "ffprobe", claudeMissing && "claude", soundMissing && "sound"].filter(Boolean).join(",");
  if (!missing) return null;
  // Only the optional sound tools missing: that is not worth a card on its own.
  if (!blocking && !claudeMissing) return null;
  if (!blocking && away === missing) return null;

  const putAway = () => {
    localStorage.setItem(AWAY, missing);
    setAway(missing);
  };
  const signIn = () => {
    setSigning(true);
    void signInClaude()
      .catch(() => false)
      .finally(() => {
        setSigning(false);
        check();
      });
  };

  return (
    <div className="setup-card" role="dialog" aria-label="Set up Shutta">
      <b className="setup-title">{blocking ? "Shutta cannot read films yet" : "Almost ready"}</b>
      {blocking ? (
        <div className="setup-row">
          <p>
            {!tools.ffmpeg.ok ? "ffmpeg" : "ffprobe"} is missing. {(!tools.ffmpeg.ok ? tools.ffmpeg : tools.ffprobe).hint}
          </p>
          <button onClick={check}>Check again</button>
        </div>
      ) : null}
      {claudeMissing ? (
        tools.claude.path ? (
          <div className="setup-row">
            <p>{signing ? "Approve the sign-in in your browser. If it shows a code, paste it in the Claude panel (/)." : "Sign in to Claude to talk about your board."}</p>
            <button onClick={signIn} disabled={signing}>
              {signing ? "Waiting" : "Sign in"}
            </button>
          </div>
        ) : (
          <div className="setup-row">
            <p>Claude is not on this Mac. Install the Claude app, then sign in.</p>
            <a className="setup-link" href="https://claude.ai/download" target="_blank" rel="noreferrer">
              Get Claude
            </a>
          </div>
        )
      ) : null}
      {soundMissing ? (
        <div className="setup-row quiet">
          <p>Optional: sound tools split a film's sound into voice, music and effects.</p>
          <button onClick={() => window.dispatchEvent(new CustomEvent("shutta:install-sound"))}>Install sound tools</button>
        </div>
      ) : null}
      <div className="setup-foot">
        {claudeMissing && !blocking ? <button onClick={check}>Check again</button> : null}
        {!blocking ? <button onClick={putAway}>Later</button> : null}
      </div>
    </div>
  );
}
