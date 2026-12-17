import { useEffect, useState } from "react";

/**
 * The user's Cosmos sign-in, shared by every place that shows it (Connectors, the Inspiration panel's head, More like
 * this): asked once per window, and every place hears when Connect or Disconnect changes it. The sign-in itself is
 * Cosmos's own page in a Shutta window (electron/cosmos.mjs); Shutta never sees the password.
 */
export type CosmosState = { connected: boolean; user: string | null; error: string | null };

let state: CosmosState | null = null;
let asking: Promise<CosmosState> | null = null;
let busy = false;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const set = (s: CosmosState) => ((state = s), tell(), s);

const fail = (text: string): CosmosState => ({ connected: false, user: null, error: text });

/** Where the sign-in stands (asked once, then kept up to date here). */
export function cosmosState(): Promise<CosmosState> {
  if (state) return Promise.resolve(state);
  asking ??= fetch("/api/cosmos")
    .then((r) => (r.ok ? r.json() : null))
    .then((d: CosmosState | null) => set(d ?? fail("Could not reach Cosmos")))
    .catch(() => set(fail("Could not reach Cosmos")))
    .finally(() => (asking = null));
  return asking;
}

/** Open Cosmos's sign-in window; resolves when it closes (signed in or not). */
export async function connectCosmos(): Promise<CosmosState> {
  busy = true;
  tell();
  try {
    const r = await fetch("/api/cosmos", { method: "POST" });
    const d = (await r.json().catch(() => null)) as CosmosState | null;
    return set(d ?? fail("Cosmos did not answer"));
  } catch {
    return set(fail("Cosmos did not answer"));
  } finally {
    busy = false;
    tell();
  }
}

export async function disconnectCosmos(): Promise<CosmosState> {
  const r = await fetch("/api/cosmos", { method: "DELETE" });
  const d = (await r.json().catch(() => null)) as CosmosState | null;
  return set(d ?? fail("Cosmos did not answer"));
}

/** The sign-in as React state: `state` (null while asking) and whether the sign-in window is open. */
export function useCosmos(): { state: CosmosState | null; busy: boolean } {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    subs.add(f);
    void cosmosState();
    return () => void subs.delete(f);
  }, []);
  return { state, busy };
}
