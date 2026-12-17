import { useEffect } from "react";
import { modelOf } from "../make";
import type { Engine } from "../studio/engine";
import type { MakeApi } from "../studio/Make";
import { end, uid, type Clip } from "../studio/model";

/**
 * A picture made from a drawing lands in the cut (round 5, D5): on a new picture lane above the main line, over the
 * stretch the drawing was about, as a still (until video edit models are allowed). Its later versions become that
 * clip's takes. The wait is kept in localStorage (like the AI edit layers), so it lands even if the Studio was closed
 * and opened again meanwhile. Made by the drawing's own Make, or by the board's Claude with `layer` on a `make`.
 */

export type LayerSpec = {
  cut: string;
  at: number;
  dur: number;
  frame?: string;
  note?: string;
  name?: string;
  /** The lane it was asked on (the lane pill: a double-click on empty lane space); it lands there when that lane is free. */
  track?: string;
  /** A made clip lands as a clip, a picture as a still. */
  kind?: "still" | "video";
};
type Wait = LayerSpec & { board: string; placed?: string; got?: number[] };

const KEY = "draw-waits";
const waits = (): Record<string, Wait> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Wait>;
  } catch {
    return {};
  }
};
const save = (w: Record<string, Wait>) => localStorage.setItem(KEY, JSON.stringify(w));

/** Remember that the made node's versions go onto this cut's timeline. */
export function waitForLayer(node: string, board: string, spec: LayerSpec) {
  save({ ...waits(), [node]: { ...spec, board } });
}

/** The marked frame a made node was asked from, as a reference in the role its model takes pictures in. */
export function layerExtra(node: string, model: string): { role: string; path: string }[] {
  const w = waits()[node];
  if (!w?.frame) return [];
  const role = (modelOf(model)?.refs ?? []).find((r) => /image/.test(r)) ?? "images";
  return [{ role, path: w.frame }];
}

/** A finished picture as a still on its own lane above the main line, over [at, at + dur]. Its clip id. */
export function placeStill(eng: Engine, w: LayerSpec, src: string) {
  const main = eng.main;
  const under = eng.edit.clips.find((c) => c.track === main && c.start <= w.at + 1e-3 && end(c) > w.at);
  const name = w.name || "Drawn change";
  eng.label = `${name}: a picture over ${w.at.toFixed(1)} to ${(w.at + w.dur).toFixed(1)} s`;
  let id = "";
  eng.change(() => {
    const own = w.track ? eng.edit.tracks.find((t) => t.id === w.track && t.kind === "video" && t.id !== main) : undefined;
    let tr = own && !eng.edit.clips.some((c) => c.track === own.id && c.start < w.at + w.dur && end(c) > w.at) ? own : undefined;
    if (!tr) {
      const at = Math.max(0, eng.edit.tracks.findIndex((t) => t.id === main));
      tr = { id: `v${Date.now().toString(36)}`, kind: "video" as const, name: w.note ? "Drawn" : "Made", mute: false, solo: false, gain: 1 };
      eng.edit.main ??= main;
      eng.edit.tracks.splice(at, 0, tr);
    }
    id = `dw${uid()}`;
    eng.edit.clips.push({ id, track: tr.id, kind: w.kind === "video" ? "video" : "still", film: src, src, in: 0, start: +w.at.toFixed(3), dur: +Math.max(0.5, w.dur).toFixed(3), name, ...(under ? { attach: under.id } : {}) } as Clip);
    // the annotation it came from is answered
    const n = w.note ? eng.edit.notes?.find((x) => x.id === w.note) : undefined;
    if (n) {
      delete n.status;
      n.done = true;
      n.reply = "Made a picture of it, on a lane above the main line";
    }
  });
  eng.select([id]);
  return id;
}

/** Puts each finished version of a drawing's picture into the open cut. */
export function useDrawFollow(api: MakeApi | undefined, eng: Engine | null, board: string, cut: string, toast: (t: string) => void) {
  useEffect(() => {
    if (!api || !eng) return;
    const all = waits();
    let changed = false;
    for (const [id, w] of Object.entries(all)) {
      if (w.board !== board || w.cut !== cut) continue;
      const n = api.nodes.find((x) => x.id === id);
      if (!n) {
        delete all[id];
        changed = true;
        continue;
      }
      const vs = n.versions ?? [];
      vs.forEach((v, i) => {
        if (w.got?.includes(i)) return;
        if (v.status === "error") {
          w.got = [...(w.got ?? []), i];
          changed = true;
          toast(`The picture for your drawing did not finish: ${v.error ?? "the model refused it"}`);
        } else if (v.src && !v.status) {
          w.got = [...(w.got ?? []), i];
          changed = true;
          const placed = w.placed && eng.clip(w.placed);
          if (placed) {
            eng.addAlt(placed.id, { kind: w.kind === "video" ? "clip" : "frame", film: v.src, src: v.src, in: 0, dur: placed.dur, name: placed.name });
            eng.settle(`New version of ${placed.name}`);
          } else {
            w.placed = placeStill(eng, w, v.src);
            toast(w.note ? "The picture for your drawing is in, on a lane above the main line" : `${w.name || "It"} is in, on its lane`);
          }
        }
      });
      if (vs.length && vs.every((_, i) => w.got?.includes(i))) delete all[id];
    }
    if (changed) save(all);
  }, [api?.nodes, eng, cut]); // eslint-disable-line react-hooks/exhaustive-deps
}
