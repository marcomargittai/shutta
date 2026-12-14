import { useEffect, useState } from "react";
import { Pop } from "./Pop";

/**
 * Connectors: outside services Shutta can use, opened from the project's actions (the project switcher's "..." or a
 * right-click on it). Only on this Mac (guests do not see it). One row per service from the list below: its mark,
 * its name, one line of status, one small button. A row that needs more (a key to paste) opens it only once asked.
 *
 * - Cosmos (cosmos.so): signed in, Claude finds shots in your own collections as well as public Cosmos.
 * - Pinterest: your own boards and pins in More like this (official API, read only). "Coming soon" until Shutta's
 *   Pinterest app is approved (electron/connectors.mjs, PINTEREST_CLIENT_ID).
 * - Higgsfield: its image and video models next to ElevenLabs, on your own API key (electron/higgsfield.mjs).
 * - Chat runs on: Claude, or Cursor's command line agent when it is on this Mac (electron/agent.mjs).
 */
type CosmosState = { connected: boolean; user: string | null; error: string | null };
type Others = {
  pinterest: { available: boolean; connected: boolean; user: string | null };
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

export function Connectors({ at, onClose }: { at: DOMRect; onClose: () => void }) {
  const [cosmos, setCosmos] = useState<CosmosState | null>(null);
  const [others, setOthers] = useState<Others | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [key, setKey] = useState("");

  useEffect(() => {
    void fetch("/api/cosmos")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: CosmosState | null) => setCosmos(d ?? { connected: false, user: null, error: "Could not reach Cosmos" }))
      .catch(() => setCosmos({ connected: false, user: null, error: "Could not reach Cosmos" }));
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
          ? { label: "Disconnect", run: () => void run("cosmos", async () => setCosmos(await getJson<CosmosState>("/api/cosmos", { method: "DELETE" }))) }
          : { label: busy === "cosmos" ? "Signing in…" : "Connect", primary: true, run: () => void run("cosmos", async () => setCosmos(await getJson<CosmosState>("/api/cosmos", { method: "POST" }))) },
    },
    {
      id: "pinterest",
      mark: "P",
      name: "Pinterest",
      hint: "Your own boards and pins in More like this, to bring onto the board as pictures. Read only.",
      quiet: !!pin && !pin.available,
      status: !others ? "Checking…" : !pin?.available ? "Coming soon" : pin.connected ? `Connected${pin.user ? ` as ${pin.user}` : ""}` : "Your boards and pins",
      act: !pin?.available
        ? null
        : pin.connected
          ? { label: "Disconnect", run: () => void run("pinterest", async () => patch({ pinterest: await getJson<Others["pinterest"]>("/api/connectors/pinterest", { method: "DELETE" }) })) }
          : { label: busy === "pinterest" ? "Signing in…" : "Connect", primary: true, run: () => void run("pinterest", async () => patch({ pinterest: await getJson<Others["pinterest"]>("/api/connectors/pinterest", { method: "POST" }) })) },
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
    <Pop at={at} onClose={onClose} className="conn-pop">
      <div className="conn-title">Connectors</div>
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
    </Pop>
  );
}
