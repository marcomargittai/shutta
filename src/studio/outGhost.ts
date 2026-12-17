import { fileUrl, type Clip } from "./model";

/**
 * Clips held from the timeline and dragged out over the board (edit mode, M7): the timeline draws them only inside
 * itself, so out there a ghost of them follows the pointer until they land (or come back over the timeline).
 */
let el: HTMLDivElement | null = null;
let shownFor = "";
export function outGhost(clips: Clip[] | null, at: { x: number; y: number }) {
  if (!clips?.length) {
    el?.remove();
    el = null;
    shownFor = "";
    return;
  }
  const key = clips.map((c) => c.id).join(",");
  if (!el || shownFor !== key) {
    el?.remove();
    el = document.createElement("div");
    el.className = "st-outghost";
    for (const c of clips.slice(0, 4)) {
      const k = document.createElement("div");
      k.className = `st-og-card${c.kind === "audio" ? " sound" : c.kind === "text" ? " text" : ""}`;
      if (c.kind === "video" || c.kind === "still") k.style.backgroundImage = `url("${fileUrl(c.kind === "still" ? c.src : c.film)}?w=240${c.kind === "video" ? `&t=${c.in.toFixed(2)}` : ""}")`;
      else k.textContent = c.kind === "text" ? (c.text?.value ?? c.name) : c.name;
      el.appendChild(k);
    }
    if (clips.length > 4) {
      const more = document.createElement("span");
      more.className = "st-og-more";
      more.textContent = `+${clips.length - 4}`;
      el.appendChild(more);
    }
    document.body.appendChild(el);
    shownFor = key;
  }
  el.style.transform = `translate(${at.x + 10}px, ${at.y + 10}px)`;
}
