import { useEffect, useState } from "react";
import { DEFAULT_MODEL, MODELS, priceKey, type Model } from "../make";

/**
 * The picture models Make offers on a drawing: those that take a picture in (the marked frame or card), the board's
 * default first. MODELS only holds what ElevenLabs takes on this key (make.ts loadAccepted).
 */
export function drawModels(): Model[] {
  const takes = MODELS.image.filter((m) => !m.utility && (m.refs ?? []).some((r) => /image/.test(r)));
  const first = takes.find((m) => m.id === DEFAULT_MODEL.image);
  return first ? [first, ...takes.filter((m) => m !== first)] : takes;
}
export const drawModel = () => {
  const saved = localStorage.getItem("draw-model");
  const all = drawModels();
  return all.find((m) => m.id === saved)?.id ?? all[0]?.id ?? "";
};

/** The credits one version of this model costs, once the board has learned it (electron/generate.mjs prices). */
export function useCredits(model: string, on: boolean) {
  const [prices, setPrices] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!on) return;
    void fetch("/api/credits")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.prices && setPrices(d.prices))
      .catch(() => {});
  }, [on]);
  return model ? prices[priceKey(model, {})] : undefined;
}
