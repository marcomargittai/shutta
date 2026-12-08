/**
 * Live updates from the app's server, over one shared connection (EventSource reconnects on its own):
 * - "changed": the relative path of every JSON file that changes (a save from any window or person, or Claude
 *   editing the file directly);
 * - "presence": someone with the board open moved their cursor, changed page or selection, or left.
 */
type Listener = (path: string) => void;
export type Person = { id: string; name: string; color: string; board: string; page: string; x: number; y: number; cursor: boolean; selected: string[]; view: { x: number; y: number; k: number } | null; gone?: boolean; guest?: boolean; at: number };
type PresenceListener = (p: Person) => void;

const listeners = new Set<Listener>();
const presenceListeners = new Set<PresenceListener>();
let source: EventSource | null = null;

const local = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
let polling = false;

/**
 * A guest (through the sharing tunnel, which holds streams back) asks for what happened instead: each answer comes
 * as soon as something happens, then it asks again.
 */
async function poll() {
  if (polling) return;
  polling = true;
  let after = 0;
  for (;;) {
    try {
      const r = await fetch(`/api/poll?after=${after}`, { cache: "no-store" });
      const d = (await r.json()) as { seq: number; events: { seq: number; type: string; data: unknown }[] };
      for (const e of d.events) {
        if (e.type === "changed") for (const l of listeners) l((e.data as { path: string }).path);
        if (e.type === "presence") for (const l of presenceListeners) l(e.data as Person);
      }
      after = d.seq;
    } catch {
      await new Promise((ok) => setTimeout(ok, 2000));
    }
  }
}

function connect() {
  if (!local) return void poll();
  if (source) return;
  source = new EventSource("/api/events");
  source.addEventListener("changed", (e) => {
    const { path } = JSON.parse((e as MessageEvent<string>).data) as { path: string };
    for (const l of listeners) l(path);
  });
  source.addEventListener("presence", (e) => {
    const p = JSON.parse((e as MessageEvent<string>).data) as Person;
    for (const l of presenceListeners) l(p);
  });
}

export function onFileChange(listener: Listener) {
  connect();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function onPresence(listener: PresenceListener) {
  connect();
  presenceListeners.add(listener);
  return () => {
    presenceListeners.delete(listener);
  };
}
