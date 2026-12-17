/**
 * Blurred previews (made by electron/previews.mjs, kept in the board file's `previews`): before a card's picture
 * loads, it shows a soft blur of the picture's own colours instead of an empty well. An entry is two bytes (width and
 * height in pixels) and that many RGB pixels; here it is drawn once into a small blurred picture and kept.
 */
import { useSyncExternalStore } from "react";

let map: Record<string, string> = {};
let key = "";
const subs = new Set<() => void>();
const urls = new Map<string, string>();

/** The open board's previews (from its file). */
export function setPreviews(next: Record<string, string> | undefined) {
  const k = JSON.stringify(next ?? {});
  if (k === key) return;
  key = k;
  map = next ?? {};
  for (const f of subs) f();
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};

/**
 * A picture already in hand for a file that was just put on the board (the dropped file itself, a frame of the film a
 * Studio piece comes from): shown under the card at once, until its own small copy loads. Kept for this session.
 */
const instant = new Map<string, string>();
export function setInstant(src: string, url: string) {
  instant.set(src, url);
  for (const f of subs) f();
}

/** The blurred preview of a file on the board, as a picture address, or undefined while there is none. */
export function usePreview(src: string | undefined): string | undefined {
  const b = useSyncExternalStore(subscribe, () => (src ? (instant.get(src) ?? map[src]) : undefined));
  if (!b || !src) return undefined;
  return instant.get(src) === b ? b : picture(b);
}

/** The same picture outside React (S1: edit mode's ghosts fly with it while a card's own picture is not in yet). */
export function previewOf(src: string | undefined): string | undefined {
  const b = src ? (instant.get(src) ?? map[src]) : undefined;
  if (!b || !src) return undefined;
  return instant.get(src) === b ? b : picture(b);
}

function picture(b64: string): string | undefined {
  const done = urls.get(b64);
  if (done) return done;
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const [gw, gh] = bytes;
    if (!gw || !gh || bytes.length < 2 + gw * gh * 3) return undefined;
    const small = document.createElement("canvas");
    small.width = gw;
    small.height = gh;
    const img = small.getContext("2d")!.createImageData(gw, gh);
    for (let i = 0; i < gw * gh; i++) {
      img.data[i * 4] = bytes[2 + i * 3];
      img.data[i * 4 + 1] = bytes[3 + i * 3];
      img.data[i * 4 + 2] = bytes[4 + i * 3];
      img.data[i * 4 + 3] = 255;
    }
    small.getContext("2d")!.putImageData(img, 0, 0);
    // stretched smoothly and blurred once, a little past its edges so the blur does not fade them
    const S = 8;
    const big = document.createElement("canvas");
    big.width = gw * S;
    big.height = gh * S;
    const ctx = big.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter = `blur(${S * 0.6}px)`;
    const pad = S * 1.5;
    ctx.drawImage(small, -pad, -pad, big.width + 2 * pad, big.height + 2 * pad);
    const url = big.toDataURL("image/jpeg", 0.85);
    urls.set(b64, url);
    return url;
  } catch {
    return undefined;
  }
}
