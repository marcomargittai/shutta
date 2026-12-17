/**
 * AI edits as layers (round 3, item 3, after Higgsfield's Editing Room): a finished AI edit is a clip on its own lane
 * just above the clip it changes, spanning the chosen stretch, named after its tool ("Edit with prompt: ..."). The
 * source clip under it stays untouched; the topmost layer wins where they overlap; the lane's eye (mute) turns it off.
 * Each new run of the same edit is another version of that layer (the clip's takes: ↑ ↓, or Use this one).
 */
import { useEffect } from "react";
import type { Engine } from "./engine";
import { end, uid, type Clip } from "./model";

/** What made an AI edit layer. */
export type AiEdit = { tool: string; prompt: string; model: string; of?: string; node?: string };

type Wait = { clip: string; at: number; dur: number; name: string; prompt: string; model: string; tool: string; layer?: string };

/** Put a finished version into the cut: a new version of its layer, else a new layer above its source. "" when placed. */
export function placeEdit(eng: Engine, w: Wait, src: string, node: string) {
  const ai: AiEdit = { tool: w.tool, prompt: w.prompt, model: w.model, of: w.clip, node };
  const name = `${w.tool}: ${w.name}`;
  const layer = w.layer ? eng.clip(w.layer) : undefined;
  if (layer) {
    eng.addAlt(layer.id, { kind: "clip", film: src, src, in: 0, dur: layer.dur, name });
    eng.live(() => (layer.ai = ai));
    eng.settle(`New version of ${name}`);
    return { id: layer.id, err: "" };
  }
  const c = eng.clip(w.clip);
  eng.label = `${w.tool} on ${c?.name ?? "the cut"}`;
  let id = "";
  eng.change(() => {
    // a lane of its own, right above the clip it changes (so it covers that clip, under anything already above it)
    const at = c ? eng.edit.tracks.findIndex((t) => t.id === c.track) : 0;
    const tr = { id: `v${Date.now().toString(36)}`, kind: "video" as const, name: "AI edit", mute: false, solo: false, gain: 1 };
    eng.edit.main ??= eng.main;
    eng.edit.tracks.splice(Math.max(0, at), 0, tr);
    id = `ai${uid()}`;
    eng.edit.clips.push({ id, track: tr.id, kind: "video", film: src, src, in: 0, start: w.at, dur: w.dur, name, ai, ...(c ? { attach: eng.isMain(c) ? c.id : c.attach } : {}) } as Clip);
  });
  eng.select([id]);
  return { id, err: c ? "" : "The AI edit is done. Its clip has left the cut, so it is on a lane of its own where the part was" };
}

/** The lane an AI edit is on, turned off (true) or on: the eye. */
export function showEdit(eng: Engine, c: Clip, on: boolean) {
  const tr = eng.edit.tracks.find((t) => t.id === c.track);
  if (!tr) return;
  eng.label = on ? `Showed ${c.name}` : `Hid ${c.name}`;
  eng.change(() => (tr.mute = !on));
}
export const editShown = (eng: Engine, c: Clip) => !eng.edit.tracks.find((t) => t.id === c.track)?.mute;

/**
 * Before and after: while an AI edit is selected, holding \ shows the clip under it (its lane off for as long as the
 * key is down, not a change to the cut).
 */
export function useCompare(eng: Engine | null, toast: (t: string) => void) {
  useEffect(() => {
    if (!eng) return;
    let held: { tr: { mute?: boolean }; was?: boolean } | null = null;
    const down = (e: KeyboardEvent) => {
      if (e.key !== "\\" || held || (e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable]")) return;
      const c = [...eng.sel].map(eng.clip).find((x) => x?.ai);
      const tr = c && eng.edit.tracks.find((t) => t.id === c.track);
      if (!tr) return;
      e.preventDefault();
      e.stopPropagation();
      held = { tr, was: tr.mute };
      tr.mute = true;
      eng.dirty();
      toast("Before: the clip under the edit (let go of \\ for after)");
    };
    const up = (e: KeyboardEvent) => {
      if (e.key !== "\\" || !held) return;
      held.tr.mute = held.was;
      held = null;
      eng.dirty();
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      if (held) (held.tr.mute = held.was), eng.dirty();
    };
  }, [eng]);
}

/** The stretch of the source an AI edit layer covers, for Make again: [start, end] on the timeline. */
export const editSpan = (c: Clip): [number, number] => [c.start, end(c)];
