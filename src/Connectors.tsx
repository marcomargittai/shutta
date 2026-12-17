import { useEffect, useState } from "react";
import { Pop } from "./Pop";
import { connectCosmos, disconnectCosmos, useCosmos } from "./cosmosAuth";

/**
 * Connectors: outside services Shutta can use, opened from the project's actions (the project switcher's "..." or a
 * right-click on it). Only on this Mac (guests do not see it). One row per service from the list below: its mark,
 * its name, one line of status, one small button. A row that needs more (a key to paste) opens it only once asked.
 *
 * - Cosmos (cosmos.so): signed in, Claude finds shots in your own collections as well as public Cosmos.
 * - Pinterest: your own boards and pins in More like this (official API, read only). Until an app is set up (the one
 *   Shutta ships in electron/pinterest-app.json, or the user's own), "Set up" walks through three steps here
 *   (PinterestSetup below).
 * - Higgsfield: its image and video models next to ElevenLabs, on your own API key (electron/higgsfield.mjs).
 * - Chat runs on: Claude, or Cursor's command line agent when it is on this Mac (electron/agent.mjs).
 */
/** Pinterest as the connector reports it: `app` says whose app it signs in as, `redirect` the link that app lists. */
export type PinState = { available: boolean; connected: boolean; user: string | null; app?: "own" | "shutta" | null; redirect?: string };
type Others = {
  pinterest: PinState;
  higgsfield: { connected: boolean; id: string | null };
  runner: { use: "claude" | "cursor"; cursor: { found: boolean; signedIn?: boolean; user: string | null } };
};

/** One service in the list. */
type Service = {
  id: string;
  mark: string;
  name: string;
  /** the tooltip: what it does for you */
  hint: string;
  status: string;
  /** the one button; none while it is checking or when there is nothing to do */
  act?: { label: string; primary?: boolean; run: () => void } | null;
  /** shown under the row once asked (a key field, a choice) */
  more?: React.ReactNode;
  quiet?: boolean;
};

const getJson = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, init);
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error || "Something went wrong");
  return d;
};

const PIN_REDIRECT = "http://localhost:3126/api/connectors/pinterest/done";

/**
 * Set up Pinterest, once, without leaving Shutta (round 8, G3): Pinterest only lets registered apps read pins, so
 * 1. its developer site opens in a Shutta window (sign in there, make an app, add the redirect link shown here);
 * 2. the app's ID and secret go in two fields (kept in the Keychain);
 * 3. Connect signs in with Pinterest's own page, as the same window storage, so usually with no second sign-in.
 */
export function PinterestSetup({ pin, onState }: { pin: PinState | null; onState: (p: PinState) => void }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState<"open" | "connect" | null>(null);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const redirect = pin?.redirect ?? PIN_REDIRECT;
  const ready = /^\d{4,}$/.test(id.trim()) && secret.trim().length >= 8;
  const open = async () => {
    setBusy("open");
    setErr("");
    try {
      await getJson("/api/connectors/pinterest/setup", { method: "POST" });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const connect = async () => {
    setBusy("connect");
    setErr("");
    try {
      onState(await getJson<PinState>("/api/connectors/pinterest/app", { method: "POST", body: JSON.stringify({ id: id.trim(), secret: secret.trim() }) }));
      setSecret("");
      onState(await getJson<PinState>("/api/connectors/pinterest", { method: "POST" }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <form
      className="pin-setup"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void connect();
      }}
    >
      <div className="pin-step">
        <span className="pin-n">1</span>
        <div>
          <p>Make an app on Pinterest's developer site, with this redirect link:</p>
          <div className="pin-link">
            <code title={redirect}>{redirect}</code>
            <button type="button" onClick={() => void navigator.clipboard.writeText(redirect).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1400)))}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <button type="button" className="pin-b" disabled={busy === "open"} onClick={() => void open()}>
            Open Pinterest
          </button>
        </div>
      </div>
      <div className="pin-step">
        <span className="pin-n">2</span>
        <div>
          <p>Paste its App ID and secret</p>
          <input value={id} onChange={(e) => setId(e.target.value.replace(/\s+/g, ""))} placeholder="App ID" aria-label="Pinterest App ID" inputMode="numeric" spellCheck={false} autoComplete="off" />
          <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="App secret" aria-label="Pinterest app secret" spellCheck={false} autoComplete="off" />
        </div>
      </div>
      <div className="pin-step">
        <span className="pin-n">3</span>
        <div>
          <button className="pin-b primary" disabled={!ready || !!busy}>
            {busy === "connect" ? "Signing in…" : "Connect"}
          </button>
          {err ? <p className="pin-err">{err}</p> : null}
        </div>
      </div>
    </form>
  );
}

export function Connectors({ at, onClose }: { at: DOMRect; onClose: () => void }) {
  return (
    <Pop at={at} onClose={onClose} className="conn-pop">
      <div className="conn-title">Connectors</div>
      <ConnectorList />
    </Pop>
  );
}

/** The connector rows themselves, in the Connectors pop and in Settings > Storage and add-ons (src/Storage.tsx). */
export function ConnectorList() {
  const { state: cosmos, busy: cosmosBusy } = useCosmos();
  const [pinSetup, setPinSetup] = useState(false);
  const [others, setOthers] = useState<Others | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [key, setKey] = useState("");

  useEffect(() => {
    void getJson<Others>("/api/connectors")
      .then(setOthers)
      .catch(() => setOthers(null));
  }, []);

  /** Run one button's work, with its row showing it is busy and any error on its status line. */
  const run = async (id: string, work: () => Promise<void>) => {
    setBusy(id);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError({ id, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const patch = (p: Partial<Others>) => setOthers((o) => (o ? { ...o, ...p } : o));

  const cosmosStatus = !cosmos ? "Checking…" : cosmos.connected ? `Connected${cosmos.user ? ` as ${cosmos.user}` : ""}` : (cosmos.error ?? "Not connected");
  const pin = others?.pinterest;
  const hf = others?.higgsfield;
  const runner = others?.runner;

  const services: Service[] = [
    {
      id: "cosmos",
      mark: "C",
      name: "Cosmos",
      hint: cosmos?.connected ? "Ask Claude for shots from your collections or all of Cosmos." : "Ask Claude to find high-end shots on Cosmos and bring them onto the board. Sign in to include your own collections.",
      status: cosmosStatus,
      act: !cosmos
        ? null
        : cosmos.connected
          ? { label: "Disconnect", run: () => void run("cosmos", async () => void (await disconnectCosmos())) }
          : { label: cosmosBusy ? "Signing in…" : "Connect", primary: true, run: () => void run("cosmos", async () => void (await connectCosmos())) },
    },
    {
      id: "pinterest",
      mark: "P",
      name: "Pinterest",
      hint: "Your own boards and pins in More like this, to bring onto the board as pictures. Read only.",
      status: !others ? "Checking…" : pin?.connected ? `Connected${pin.user ? ` as ${pin.user}` : ""}` : pin?.available ? "Your boards and pins" : "Needs a one-time setup",
      act: !pin
        ? null
        : pin.connected
          ? { label: "Disconnect", run: () => void run("pinterest", async () => patch({ pinterest: await getJson<PinState>("/api/connectors/pinterest", { method: "DELETE" }) })) }
          : pin.available && !pinSetup
            ? { label: busy === "pinterest" ? "Signing in…" : "Connect", primary: true, run: () => void run("pinterest", async () => patch({ pinterest: await getJson<PinState>("/api/connectors/pinterest", { method: "POST" }) })) }
            : { label: pinSetup ? "Cancel" : "Set up", primary: !pinSetup, run: () => setPinSetup((o) => !o) },
      more: pin && !pin.connected && pinSetup ? <PinterestSetup pin={pin} onState={(p) => (patch({ pinterest: p }), p.connected && setPinSetup(false))} /> : pin?.app === "own" && !pin.connected ? (
        <button type="button" className="conn-link" onClick={() => setPinSetup(true)}>
          Use another app
        </button>
      ) : null,
    },
    {
      id: "higgsfield",
      mark: "H",
      name: "Higgsfield",
      hint: "Higgsfield's image and video models next to ElevenLabs, paid from your own Higgsfield API balance. Make a key at console.higgsfield.ai.",
      status: !others ? "Checking…" : hf?.connected ? `Key ${hf.id ?? "saved"}` : "Your own API key",
      act: !others
        ? null
        : hf?.connected
          ? { label: "Remove key", run: () => void run("higgsfield", async () => patch({ higgsfield: await getJson<Others["higgsfield"]>("/api/connectors/higgsfield", { method: "DELETE" }) })) }
          : { label: keyOpen ? "Cancel" : "Add key", primary: !keyOpen, run: () => (setKeyOpen((o) => !o), setKey("")) },
      more:
        keyOpen && !hf?.connected ? (
          <form
            className="conn-key"
            onSubmit={(e) => {
              e.preventDefault();
              if (!key.trim()) return;
              void run("higgsfield", async () => {
                patch({ higgsfield: await getJson<Others["higgsfield"]>("/api/connectors/higgsfield", { method: "POST", body: JSON.stringify({ key }) }) });
                setKeyOpen(false);
                setKey("");
              });
            }}
          >
            <input autoFocus type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="key id:secret" aria-label="Higgsfield API key, as key id:secret" spellCheck={false} />
            <button className="conn-act primary" disabled={!key.trim() || busy === "higgsfield"}>
              {busy === "higgsfield" ? "Checking…" : "Save"}
            </button>
          </form>
        ) : null,
    },
    // Only when Cursor's command line agent is on this Mac: what the board's chat runs on.
    ...(runner?.cursor.found
      ? [
          {
            id: "runner",
            mark: runner.use === "cursor" ? "Cu" : "Cl",
            name: "Chat runs on",
            hint: "The brain behind the board's chat. Same instructions and the same read-only rules either way. Cosmos search works only with Claude.",
            status: runner.use === "cursor" ? (runner.cursor.signedIn === false ? "Cursor (not signed in: run cursor-agent login)" : `Cursor${runner.cursor.user ? ` as ${runner.cursor.user}` : ""}`) : "Claude",
            act: null,
            more: (
              <div className="conn-choice" role="radiogroup" aria-label="Chat runs on">
                {(["claude", "cursor"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    role="radio"
                    aria-checked={runner.use === r}
                    className={runner.use === r ? "on" : ""}
                    disabled={busy === "runner"}
                    onClick={() => runner.use !== r && void run("runner", async () => patch({ runner: await getJson<Others["runner"]>("/api/connectors/runner", { method: "POST", body: JSON.stringify({ runner: r }) }) }))}
                  >
                    {r === "claude" ? "Claude" : "Cursor"}
                  </button>
                ))}
              </div>
            ),
          } satisfies Service,
        ]
      : []),
  ];

  return (
    <>
      {services.map((s) => (
        <div key={s.id} className={`conn-item${s.quiet ? " quiet" : ""}`}>
          <div className="conn-row" title={s.hint}>
            <span className="conn-mark">{s.mark}</span>
            <span className="conn-text">
              <b>{s.name}</b>
              <small className={error?.id === s.id ? "conn-err" : undefined} title={error?.id === s.id ? error.text : undefined}>
                {error?.id === s.id ? error.text : s.status}
              </small>
            </span>
            {s.act ? (
              <button className={`conn-act${s.act.primary ? " primary" : ""}`} disabled={busy === s.id && s.id !== "higgsfield"} onClick={s.act.run}>
                {s.act.label}
              </button>
            ) : null}
          </div>
          {s.more}
        </div>
      ))}
    </>
  );
}
