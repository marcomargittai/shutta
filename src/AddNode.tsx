import { useEffect, useMemo, useRef, useState } from "react";
import { FI } from "./flowIcons";
import { MODELS } from "./make";
import { Pop } from "./Pop";
import { firstModel, UTILITY, type PortKind } from "./ports";

/**
 * The Add node menu, after ElevenLabs Flows: opened by the round + in the tool pill, N or Tab, a right-click's
 * "View all nodes", or a wire dropped on empty board (then only what can take that wire, and the new node comes wired).
 * Only rows Shutta can do: the model rows exist only while ElevenLabs takes one of their models.
 */

export type AddId =
  | "image-gen"
  | "video-gen"
  | "speech"
  | "effect"
  | "music"
  | "upload"
  | "edit-picture"
  | "upscale-picture"
  | "remove-bg"
  | "edit-clip"
  | "extend-clip"
  | "upscale-clip"
  | "note"
  | "text-node"
  | "section"
  | "link"
  | "colour"
  | "document"
  | "breakdown"
  | `model:${string}`;

type Chip = "Image" | "Clip" | "Sound" | "Text";
type Row = { id: AddId; name: string; sub?: string; group: string; chip?: Chip; takes: PortKind[]; icon: React.ReactNode; ok: boolean };

export function addRows(): Row[] {
  const has = (kind: "image" | "video", ids: readonly string[]) => !!firstModel(kind, [...ids]);
  return [
    { id: "image-gen", name: "Image generation", group: "Most used", chip: "Image", takes: ["picture", "text"], icon: FI.imageGen, ok: MODELS.image.some((m) => !m.utility) },
    { id: "video-gen", name: "Clip generation", group: "Most used", chip: "Clip", takes: ["picture", "video", "text"], icon: FI.videoGen, ok: MODELS.video.some((m) => !m.utility) },
    { id: "speech", name: "Speech", group: "Most used", chip: "Sound", takes: ["text"], icon: FI.speech, ok: true },
    { id: "effect", name: "Sound effect", group: "Most used", chip: "Sound", takes: ["text"], icon: FI.sound, ok: true },
    { id: "music", name: "Music", group: "Most used", chip: "Sound", takes: ["text"], icon: FI.music, ok: true },
    { id: "upload", name: "Upload media", group: "Most used", takes: [], icon: FI.upload, ok: true },
    { id: "edit-picture", name: "Edit picture", group: "Picture", chip: "Image", takes: ["picture"], icon: FI.edit, ok: MODELS.image.some((m) => !m.utility && (m.refs ?? []).length) },
    { id: "upscale-picture", name: "Upscale", sub: "Picture", group: "Picture", chip: "Image", takes: ["picture"], icon: FI.upscale, ok: has("image", UTILITY.upscalePicture) },
    { id: "remove-bg", name: "Remove background", group: "Picture", chip: "Image", takes: ["picture"], icon: FI.cutout, ok: has("image", UTILITY.removeBackground) },
    { id: "edit-clip", name: "Edit clip", group: "Clip", chip: "Clip", takes: ["video"], icon: FI.edit, ok: has("video", UTILITY.editClip) },
    { id: "extend-clip", name: "Extend clip", group: "Clip", chip: "Clip", takes: ["video"], icon: FI.extend, ok: has("video", UTILITY.extendClip) },
    { id: "upscale-clip", name: "Upscale", sub: "Clip", group: "Clip", chip: "Clip", takes: ["video"], icon: FI.upscale, ok: has("video", UTILITY.upscaleClip) },
    { id: "text-node", name: "Text", sub: "Prompt", group: "Text", chip: "Text", takes: [], icon: FI.text, ok: true },
    { id: "note", name: "Note", group: "Board", chip: "Text", takes: [], icon: FI.note, ok: true },
    { id: "section", name: "Section", group: "Board", takes: [], icon: FI.section, ok: true },
    { id: "link", name: "Link", group: "Board", chip: "Text", takes: [], icon: FI.link, ok: true },
    { id: "colour", name: "Colour", group: "Board", takes: [], icon: FI.swatch, ok: true },
    { id: "document", name: "Document", group: "Board", takes: [], icon: FI.doc, ok: true },
    { id: "breakdown", name: "Breakdown from a link", group: "Film", chip: "Clip", takes: [], icon: FI.film, ok: true },
  ];
}

const CHIPS: Chip[] = ["Image", "Clip", "Sound", "Text"];

export function AddNodeMenu({
  at,
  from,
  onPick,
  onBreakdown,
  onClose,
}: {
  /** a point (right-click, a wire's drop) or the + button's rect (the menu opens above it) */
  at: { x: number; y: number } | DOMRect;
  /** A wire dropped on empty board: only rows that take what it carries. */
  from?: PortKind | null;
  onPick: (id: AddId) => void;
  /** "Breakdown from a link": the link typed in the menu. */
  onBreakdown: (url: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<Chip | null>(null);
  const [hot, setHot] = useState(0);
  const [asking, setAsking] = useState(false);
  const [url, setUrl] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setTimeout(() => input.current?.focus(), 0);
  }, [asking]);
  const rows = useMemo(() => {
    const all = addRows().filter((r) => r.ok);
    if (from !== undefined) return all.filter((r) => from && r.takes.includes(from));
    const words = q.trim().toLowerCase();
    let list = all.filter((r) => (!chip || r.chip === chip) && (!words || `${r.name} ${r.sub ?? ""} ${r.group}`.toLowerCase().includes(words)));
    if (words.length > 1) {
      // models by name: a new node already on that model
      const models = (["image", "video"] as const).flatMap((kind) =>
        MODELS[kind]
          .filter((m) => !m.utility && m.name.toLowerCase().includes(words) && (!chip || chip === (kind === "image" ? "Image" : "Clip")))
          .map((m): Row => ({ id: `model:${m.id}`, name: m.name, sub: kind === "image" ? "Image" : "Clip", group: "Models", takes: [], icon: kind === "image" ? FI.imageGen : FI.videoGen, ok: true })),
      );
      list = [...list, ...models.slice(0, 8)];
    }
    return list;
  }, [q, chip, from]);
  useEffect(() => setHot(0), [q, chip]);
  const pick = (r: Row) => {
    if (r.id === "breakdown") return setAsking(true);
    onPick(r.id);
  };
  const compact = from !== undefined;
  let last = "";
  return (
    <Pop at={at} side={"width" in at ? "above" : "below"} onClose={onClose} keep=".fl-plus" className={`menu fl-menu fl-add${compact ? " compact" : ""}`}>
      {asking ? (
        <div className="fl-add-ask">
          <span className="fl-menu-head">Paste a film link</span>
          <input
            ref={input}
            className="fl-add-search"
            value={url}
            placeholder="https://..."
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && /^https?:\/\//.test(url.trim())) onBreakdown(url.trim());
              if (e.key === "Escape") setAsking(false);
            }}
          />
          <button className="fl-add-go" disabled={!/^https?:\/\//.test(url.trim())} onClick={() => onBreakdown(url.trim())}>
            Break it down into shots
          </button>
        </div>
      ) : (
        <>
          {compact ? (
            <span className="fl-menu-head">Add node</span>
          ) : (
            <>
              <input
                ref={input}
                className="fl-add-search"
                value={q}
                placeholder="Search nodes, models..."
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "ArrowDown") (e.preventDefault(), setHot((h) => Math.min(rows.length - 1, h + 1)));
                  else if (e.key === "ArrowUp") (e.preventDefault(), setHot((h) => Math.max(0, h - 1)));
                  else if (e.key === "Enter" && rows[hot]) pick(rows[hot]);
                  else if (e.key === "Escape") onClose();
                }}
              />
              <div className="fl-chips">
                {CHIPS.map((c) => (
                  <button key={c} className={chip === c ? "on" : ""} onClick={() => setChip(chip === c ? null : c)}>
                    {c}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="fl-add-list">
            {rows.length ? null : <span className="fl-menu-empty">{compact ? "Nothing takes this yet" : "No node by that name"}</span>}
            {rows.map((r, i) => {
              const head = !compact && r.group !== last ? r.group : null;
              last = r.group;
              return (
                <div key={r.id} className="fl-add-rowwrap">
                  {head ? <span className="fl-menu-head">{head}</span> : null}
                  <button className={i === hot && !compact ? "hot" : ""} onMouseEnter={() => setHot(i)} onClick={() => pick(r)}>
                    {compact ? null : <span className="fl-add-ic">{r.icon}</span>}
                    <span className="fl-add-name">{r.name}</span>
                    {r.sub && !compact ? <span className="fl-add-sub">{r.sub}</span> : null}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </Pop>
  );
}
