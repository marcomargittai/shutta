import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { Pop } from "./Pop";

/**
 * Shutta's plans (electron/license.mjs): Free is everything in one project, Pro is unlimited projects and inviting
 * people in. A quiet row in the project switcher's menu says which one this Mac has and opens the plan's pop (paste a
 * license key, Activate, Manage on shutta.marcomargittai.com). Any request the server answers 402 { need: "pro" } opens the same pop
 * with one line about why (src/main.tsx watches for it). An update notice (electron/updates.mjs) is a row there too,
 * only when the site has a newer version.
 */

export type PlanInfo = { tier: "free" | "pro"; licensing?: boolean; key?: string; email?: string; renews?: string; name?: string; error?: string };
type UpdateInfo = { current: string; update: { version: string; url: string; notes?: string } | null };

const PRICING = "https://shutta.marcomargittai.com/pricing";
const OPEN = "shutta:plan";

/** Open the plan's pop: beside a rect (from the menu), or in the middle of the window with a reason (a 402). */
export function openPlan(detail: { at?: DOMRect; reason?: string } = {}) {
  window.dispatchEvent(new CustomEvent(OPEN, { detail }));
}

/** The server said this needs Pro. */
export function needPro(reason?: string) {
  openPlan({ reason: reason || "One project on the free plan. Pro has unlimited projects." });
}

const openSite = (url: string) => void fetch("/api/plan/open", { method: "POST", body: JSON.stringify({ url }) });

/** The rows in the project switcher's menu: the plan, and an update when there is one. */
export function PlanRows({ close }: { close: () => void }) {
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [update, setUpdate] = useState<UpdateInfo["update"]>(null);
  useEffect(() => {
    void fetch("/api/plan")
      .then((r) => (r.ok ? r.json() : null))
      .then((p: PlanInfo | null) => p && setPlan(p))
      .catch(() => {});
    void fetch("/api/update")
      .then((r) => (r.ok ? r.json() : null))
      .then((u: UpdateInfo | null) => setUpdate(u?.update ?? null))
      .catch(() => {});
  }, []);
  if (!plan && !update) return null;
  return (
    <>
      {plan && plan.licensing !== false ? (
      <button
        className="pm-quiet"
        title={plan.tier === "pro" ? "Your plan and license" : "Pro: unlimited projects, invite people"}
        onClick={(e) => {
          const at = (e.currentTarget as HTMLElement).getBoundingClientRect();
          close();
          openPlan({ at });
        }}
      >
        <span className="sb-micon">{Icon.star(plan.tier === "pro")}</span>
        <span className="sb-mname">{plan.tier === "pro" ? "Shutta Pro" : "Free plan"}</span>
      </button>
      ) : null}
      {update ? (
        <button className="pm-quiet" title={update.notes || `Shutta ${update.version} is out`} onClick={() => (close(), openSite(update.url))}>
          <span className="sb-micon">{Icon.download}</span>
          <span className="sb-mname">Update to {update.version}</span>
        </button>
      ) : null}
    </>
  );
}

/** The plan's pop, drawn once for the whole window (src/main.tsx). */
export function PlanHost() {
  const [open, setOpen] = useState<{ at: DOMRect | { x: number; y: number }; side: "right" | "below"; reason?: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ at?: DOMRect; reason?: string }>).detail ?? {};
      setOpen({ at: d.at ?? { x: Math.max(8, window.innerWidth / 2 - 170), y: Math.max(8, window.innerHeight / 4) }, side: d.at ? "right" : "below", reason: d.reason });
    };
    window.addEventListener(OPEN, on);
    return () => window.removeEventListener(OPEN, on);
  }, []);
  if (!open) return null;
  return <PlanPop at={open.at} side={open.side} reason={open.reason} onClose={() => setOpen(null)} />;
}

function PlanPop({ at, side, reason, onClose }: { at: DOMRect | { x: number; y: number }; side: "right" | "below"; reason?: string; onClose: () => void }) {
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void fetch("/api/plan")
      .then((r) => r.json())
      .then((p: PlanInfo) => setPlan(p))
      .catch(() => setPlan({ tier: "free" }));
  }, []);
  const send = async (init: RequestInit, url = "/api/plan") => {
    setBusy(true);
    setError("");
    try {
      const p = (await (await fetch(url, init)).json()) as PlanInfo;
      setPlan(p);
      if (p.error) setError(p.error);
      if (p.tier === "pro") setKey("");
    } catch {
      setError("Could not reach the app's server.");
    }
    setBusy(false);
  };
  const activate = () => key.trim() && void send({ method: "POST", body: JSON.stringify({ key: key.trim() }) });
  const pro = plan?.tier === "pro";
  const shown = error || plan?.error || "";
  return (
    <Pop at={at} side={side} onClose={onClose} className="share-pop plan-pop">
      <div className="share-title">{plan ? (pro ? "Shutta Pro" : "Free plan") : "Plan"}</div>
      {reason && !pro ? <p className="share-sub" style={{ color: "var(--text)" }}>{reason}</p> : null}
      {pro ? (
        <p className="share-sub">
          {plan?.email ? <>{plan.email}<br /></> : null}
          {plan?.renews ? <>Runs until {new Date(plan.renews).toLocaleDateString()}<br /></> : null}
          {plan?.key ? <>Key {plan.key}</> : null}
        </p>
      ) : (
        <>
          <p className="share-sub">Everything works in one project. Pro has unlimited projects and lets you invite people into a project.</p>
          <div className="share-link">
            <input
              value={key}
              placeholder="Paste your license key"
              spellCheck={false}
              autoFocus
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && activate()}
            />
            <button className="primary" disabled={busy || !key.trim()} onClick={activate}>
              {busy ? "Checking…" : "Activate"}
            </button>
          </div>
        </>
      )}
      {shown ? <p className="share-error">{shown}</p> : null}
      <div className="share-foot">
        <button onClick={() => openSite(PRICING)}>{pro ? "Manage" : "See Pro"}</button>
        {plan?.key ? (
          <>
            <button disabled={busy} onClick={() => void send({}, "/api/plan?check=1")} title="Ask Lemon Squeezy again">
              Check again
            </button>
            <button disabled={busy} onClick={() => void send({ method: "DELETE" })} title="The key's seat goes back, so you can use it on another Mac">
              Remove from this Mac
            </button>
          </>
        ) : null}
      </div>
    </Pop>
  );
}
