import { useEffect, useRef, useState } from "react";

/**
 * Connectors: outside services the chat's Claude can use, at the bottom of the left panel. One for now, Cosmos
 * (cosmos.so): signed in, Claude finds shots in your own collections as well as public Cosmos and brings the ones
 * you want onto the board as pictures. Only on this Mac (guests do not see it).
 */
type CosmosState = { connected: boolean; user: string | null; error: string | null };

export function Connectors() {
  const [cosmos, setCosmos] = useState<CosmosState | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void fetch("/api/cosmos")
      .then((r) => (r.ok ? r.json() : null))
      .then(setCosmos)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Element) && setOpen(false);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  if (!cosmos) return null;
  const on = cosmos.connected ? 1 : 0;
  const connect = async () => {
    setBusy(true);
    try {
      setCosmos((await (await fetch("/api/cosmos", { method: "POST" })).json()) as CosmosState);
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => setCosmos((await (await fetch("/api/cosmos", { method: "DELETE" })).json()) as CosmosState);
  return (
    <div className="connectors" ref={box}>
      {open ? (
        <div className="conn-pop" onPointerDown={(e) => e.stopPropagation()}>
          <div className="conn-title">Connectors</div>
          <div className="conn-row">
            <span className="conn-mark">C</span>
            <span className="conn-text">
              <b>Cosmos</b>
              <small>{cosmos.connected ? `Connected${cosmos.user ? ` as ${cosmos.user}` : ""}. Ask Claude for shots from your collections or all of Cosmos.` : cosmos.error ?? "Ask Claude to find high-end shots on Cosmos and bring them onto the board. Sign in to include your own collections."}</small>
            </span>
            {cosmos.connected ? (
              <button className="ghost" onClick={() => void disconnect()}>
                Disconnect
              </button>
            ) : (
              <button className="primary" disabled={busy} onClick={() => void connect()}>
                {busy ? "Signing in…" : "Connect"}
              </button>
            )}
          </div>
        </div>
      ) : null}
      <button className={`conn-btn${open ? " on" : ""}`} onClick={() => setOpen((o) => !o)} title="Services Claude can use">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
          <path d="M6 4V1.5M10 4V1.5M4.5 4h7v3a3.5 3.5 0 0 1-7 0V4ZM8 10.5V14.5" />
        </svg>
        Connectors
        {on ? <span className="conn-count">{on}</span> : null}
      </button>
    </div>
  );
}
