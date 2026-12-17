import { useLayoutEffect, useRef, useState } from "react";
import { FI } from "./flowIcons";
import { MODELS, modelOf, type Param } from "./make";
import { Pop } from "./Pop";
import { firstTab } from "./NodeTabs";
import { ClipTools, PictureTools, PromptTools, SoundTools, StillTools, type ToolsApi } from "./PictureTools";
import { filmPart, tabsOf, TAB_NAME, type TabId } from "./ports";
import type { Node } from "./types";

/**
 * The toolbar under the selected node, after ElevenLabs Flows: a made picture or clip gets its model and settings
 * (plain text buttons with small menus), then download, delete and ⋯; a plain picture or clip gets Replace and
 * "Make a clip"; a note its colour; a section its film and wall switches. ⋯ opens the node's menu (its right-click).
 */

/** The same light washes as a note's tints in Details: they read in light and dark. */
const FILLS = ["", "#8E8E8E33", "#C8A86438", "#7FA07A38", "#6E94C038", "#9486C038"];

/** Settings worth a button of their own, in this order (the rest stay in Details). */
const SHOWN = ["aspect_ratio", "resolution", "duration_secs", "quality", "generate_audio"];

const label = (p: Param, v: unknown) => {
  if (p.name === "duration_secs") return `${v}s`;
  if (p.name === "aspect_ratio") return v === "auto" ? "Auto" : String(v);
  if (p.name === "quality") return String(v).replace(/^./, (c) => c.toUpperCase());
  return String(v);
};

/**
 * A made node's own controls (Run, ×4, its model and the settings worth a button): in the toolbar, and in the picture
 * editor while it is open (round 8: the toolbar hides then, so the panel carries them).
 */
export function MadeControls({ node, locked, onModel, onParam, run, sep = true }: { node: Node; locked: boolean; onModel: (id: string) => void; onParam: (name: string, value: string | number | boolean) => void; run?: { name: string; tip: string; go: () => void; four?: () => void }; sep?: boolean }) {
  const [open, setOpen] = useState<{ key: string; at: DOMRect } | null>(null);
  const toggle = (key: string) => (e: React.MouseEvent) => setOpen(open?.key === key ? null : { key, at: e.currentTarget.getBoundingClientRect() });
  const m = node.made ? modelOf(node.made.model) : undefined;
  if (!node.made || !m) return null;
  const params = node.made.params ?? {};
  const shown = (m.params ?? []).filter((p) => SHOWN.includes(p.name) && (p.options?.length || p.type === "boolean")).sort((a, b) => SHOWN.indexOf(a.name) - SHOWN.indexOf(b.name));
  const value = (p: Param) => params[p.name] ?? p.default ?? (p.options ? p.options[0] : undefined);
  const close = () => setOpen(null);
  const menu = () => {
    if (!open) return null;
    if (open.key === "model") {
      const list = MODELS[node.made!.kind].filter((x) => !!x.utility === !!m.utility);
      return (
        <Pop at={open.at} onClose={close} keep=".fl-tb-model" className="menu fl-menu fl-tb-menu">
          {list.map((x) => (
            <button key={x.id} className={x.id === node.made!.model ? "check" : ""} onClick={() => (close(), onModel(x.id))}>
              <span className="fl-add-name">{x.name}</span>
              <span className="fl-ck">{x.id === node.made!.model ? FI.check : null}</span>
            </button>
          ))}
        </Pop>
      );
    }
    const p = m.params?.find((x) => x.name === open.key);
    if (!p?.options) return null;
    return (
      <Pop at={open.at} onClose={close} className="menu fl-menu fl-tb-menu">
        {p.options.map((o) => (
          <button key={String(o)} className={String(value(p)) === String(o) ? "check" : ""} onClick={() => (close(), onParam(p.name, o))}>
            <span className="fl-add-name">{label(p, o)}</span>
            <span className="fl-ck">{String(value(p)) === String(o) ? FI.check : null}</span>
          </button>
        ))}
      </Pop>
    );
  };
  return (
    <>
      {run && !locked ? (
        <>
          <button className="fl-tb-run" data-tip={run.tip} onClick={run.go}>
            {FI.run}
            {run.name}
          </button>
          {run.four ? (
            <button className="fl-tb-txt" data-tip="Run 4 versions" onClick={run.four}>
              ×4
            </button>
          ) : null}
          {sep ? <i className="fl-tb-sep" /> : null}
        </>
      ) : null}
      <button className="fl-tb-txt fl-tb-model" disabled={locked} onClick={toggle("model")}>
        {m.name}
        {FI.caret}
      </button>
      {shown.map((p) =>
        p.type === "boolean" ? (
          <button key={p.name} className="fl-tb-ic" disabled={locked} data-tip={value(p) ? "Sound on" : "Sound off"} aria-label="Sound" onClick={() => onParam(p.name, !value(p))}>
            {value(p) ? FI.soundOn : FI.soundOff}
          </button>
        ) : (
          <button key={p.name} className="fl-tb-txt" disabled={locked} onClick={toggle(p.name)}>
            {label(p, value(p))}
          </button>
        ),
      )}
      {menu()}
    </>
  );
}

export function NodeToolbar({
  node,
  left,
  top,
  locked,
  isWall,
  film,
  onModel,
  onParam,
  onReveal,
  onDelete,
  onMore,
  onReplace,
  onMakeClip,
  onEdit,
  onFill,
  onWall,
  onFilm,
  run,
  tools,
}: {
  node: Node;
  left: number;
  top: number;
  locked: boolean;
  isWall?: boolean;
  /** A section that is (or can be) a film: open its timeline. */
  film?: boolean;
  onModel: (id: string) => void;
  onParam: (name: string, value: string | number | boolean) => void;
  onReveal: () => void;
  onDelete: () => void;
  onMore: (at: DOMRect) => void;
  onReplace: () => void;
  onMakeClip: () => void;
  onEdit: () => void;
  onFill: (fill: string | undefined) => void;
  onWall: () => void;
  onFilm: () => void;
  /** Run (a made node or a Text node, ⌘↵) or Remake (a real picture or clip with inputs wired in): the band's Run, here now. */
  run?: { name: string; tip: string; go: () => void; four?: () => void };
  /** The picture and clip tools (round 4, after CapCut). */
  tools?: ToolsApi;
}) {
  const [open, setOpen] = useState<{ key: string; at: DOMRect } | null>(null);
  const toggle = (key: string) => (e: React.MouseEvent) => setOpen(open?.key === key ? null : { key, at: e.currentTarget.getBoundingClientRect() });
  // round 7 (P1): the toolbar never hides under the side panels (the left drawer, Details): it slides into the open
  // board between them, so Edit and the tools can always be clicked
  const bar = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  const [away, setAway] = useState(false);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const w = el.offsetWidth;
    let lo = 8;
    let hi = window.innerWidth - 8;
    for (const p of document.querySelectorAll<HTMLElement>("aside.sidebar, aside.inspector, aside.fl-panel")) {
      const r = p.getBoundingClientRect();
      if (!r.width || r.bottom < top || r.top > top + 41) continue;
      if (r.left < window.innerWidth / 2) lo = Math.max(lo, r.right + 8);
      else hi = Math.min(hi, r.left - 8);
    }
    const x0 = left - w / 2;
    // round 9: the card's middle gone under a panel or off the window: the bar goes with it, it does not trail along
    const gone = left < lo || left > hi || top < -20 || top > window.innerHeight;
    if (gone !== away) setAway(gone);
    const want = gone || hi - lo < w ? 0 : x0 < lo ? lo - x0 : x0 + w > hi ? hi - (x0 + w) : 0;
    if (want !== shift) setShift(want);
  });
  const m = node.made ? modelOf(node.made.model) : undefined;
  const media = (node.type === "image" || node.type === "video") && !!node.src;
  // round 5 (B21): the tools follow the open tab, not the kind of node
  const tab: TabId | undefined = tabsOf(node).length ? (node.view ?? firstTab(node)) : undefined;
  const tabTools = (): React.ReactNode => {
    if (!tools || locked || !tab) return null;
    const part = filmPart(node);
    if (tab === "picture") return node.type === "image" && node.src && !node.shot ? <PictureTools node={node} api={tools} /> : part || (node.type === "video" && node.src) ? <StillTools node={node} api={tools} /> : node.src ? <PictureTools node={node} api={tools} /> : null;
    if (tab === "clip") return part || (node.type === "video" && node.src) ? <ClipTools node={node} api={tools} /> : null;
    if (tab === "sound") return node.src || part ? <SoundTools node={node} api={tools} /> : null;
    return <PromptTools api={tools} />;
  };
  const runBtn =
    run && !locked ? (
      <>
        <button className="fl-tb-run" data-tip={run.tip} onClick={run.go}>
          {FI.run}
          {run.name}
        </button>
        {run.four ? (
          <button className="fl-tb-txt" data-tip="Run 4 versions" onClick={run.four}>
            ×4
          </button>
        ) : null}
        <i className="fl-tb-sep" />
      </>
    ) : null;
  const tail = (
    <>
      {locked ? null : <i className="fl-tb-sep" />}
      {tab && tools ? (
        <button className="fl-tb-ic" data-tip={`Download the ${TAB_NAME[tab].toLowerCase()}${tab === "prompt" ? " as text" : ""}`} aria-label="Download" onClick={() => tools.run({ kind: "download" })}>
          {FI.download}
        </button>
      ) : node.src ? (
        <button className="fl-tb-ic" data-tip="Show the file in Finder" aria-label="Show the file in Finder" onClick={onReveal}>
          {FI.download}
        </button>
      ) : null}
      {locked ? null : (
        <button className="fl-tb-ic" data-tip="Delete  ⌫" aria-label="Delete" onClick={onDelete}>
          {FI.trash}
        </button>
      )}
      <button className="fl-tb-ic fl-tb-more" data-tip="More" aria-label="More" onClick={(e) => onMore(e.currentTarget.getBoundingClientRect())}>
        {FI.more}
      </button>
    </>
  );
  let body: React.ReactNode = null;
  if (node.made && m) {
    body = (
      <>
        <MadeControls node={node} locked={locked} onModel={onModel} onParam={onParam} run={run} />
        {node.src ? tabTools() : null}
        {tail}
      </>
    );
  } else if (node.type === "audio") {
    body = (
      <>
        {runBtn}
        {node.src || tab === "prompt" ? tabTools() : null}
        {tail}
      </>
    );
  } else if (media) {
    body = (
      <>
        {runBtn}
        {locked ? null : tools && tab ? (
          tabTools()
        ) : (
          <button className="fl-tb-txt" onClick={onReplace}>
            Replace
          </button>
        )}
        {tail}
      </>
    );
  } else if (node.type === "note" || node.type === "text") {
    body = (
      <>
        {runBtn}
        {locked || node.plain ? null : (
          <button className="fl-tb-txt" onClick={onEdit}>
            Edit
          </button>
        )}
        {locked || node.type === "text" || node.plain ? null : (
          <button className="fl-tb-ic" data-tip="Colour" aria-label="Colour" onClick={toggle("fill")}>
            <span className="fl-tb-dot" style={{ background: node.fill || "var(--fl-node)" }} />
          </button>
        )}
        {tail}
      </>
    );
  } else if (node.type === "section") {
    body = (
      <>
        {film ? (
          <button className="fl-tb-txt" onClick={onFilm}>
            {FI.film}
            Open its film
          </button>
        ) : null}
        {locked ? null : (
          <button className={`fl-tb-txt${isWall ? " on" : ""}`} data-tip="A wall stacks its cards in one column" onClick={onWall}>
            {FI.wall}
            Wall
          </button>
        )}
        {locked ? null : (
          <button className="fl-tb-ic" data-tip="Colour" aria-label="Colour" onClick={toggle("fill")}>
            <span className="fl-tb-dot" style={{ background: node.fill || "transparent" }} />
          </button>
        )}
        {tail}
      </>
    );
  } else body = tail;

  const menuFor = () => {
    if (!open) return null;
    const close = () => setOpen(null);
    if (open.key === "fill") {
      return (
        <Pop at={open.at} onClose={close} className="menu fl-menu fl-fills">
          {FILLS.map((f) => (
            <button key={f || "none"} className={(node.fill ?? "") === f ? "on" : ""} aria-label={f ? `Colour ${f}` : "No colour"} onClick={() => (close(), onFill(f || undefined))}>
              <span className="fl-tb-dot" style={{ background: f || "transparent" }} />
            </button>
          ))}
        </Pop>
      );
    }
    return null;
  };
  return (
    <div key={tab ?? ""} ref={bar} className={`fl-toolbar${away ? " away" : ""}`} style={{ left: left + shift, top }} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      {body}
      {menuFor()}
    </div>
  );
}
