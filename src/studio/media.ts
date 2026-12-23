/**
 * Studio media, kept cheap: breakdowns are asked for once and polled only while they run; waveforms come from the
 * server's peaks (no decoding to draw); sound is decoded only when it is about to play, and the oldest decoded sound
 * is dropped past a budget; at most a few <video> elements are alive at once, all on the low-resolution proxy.
 */
import { fileUrl, type Breakdown, type Manifest } from "./model";

/**
 * Video and sprites load from other local names of this Mac: the browser opens only six connections per name, and the
 * board behind keeps its own busy with its pictures, so the Studio's films get lanes of their own.
 */
const alt = location.hostname === "127.0.0.1" || location.hostname === "localhost";
/**
 * A big film keeps its connection open for as long as its <video> lives, so six of them on one name left every other
 * film waiting for ever (an export stood still at 67%, the viewer stayed black). Each film gets a name of its own out
 * of 24 (f0.localhost ... f23.localhost: Chromium takes every *.localhost to this Mac without asking a DNS server).
 */
const LANES = 24;
const laneOf = (p: string) => {
  let h = 0;
  for (let i = 0; i < p.length; i++) h = (h * 31 + p.charCodeAt(i)) >>> 0;
  return h % LANES;
};
export const fastUrl = (p: string) => {
  const u = fileUrl(p);
  // only the app's own server paths (a page of its own serves its files relative to itself)
  return alt && u.startsWith("/") ? `${location.protocol}//f${laneOf(p)}.localhost:${location.port}${u}` : u;
};

// ---------- breakdowns ----------
/** The server's manifest, in the shape the Studio uses (paths as plain strings, names on shots and stems). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalize(b: any): Breakdown {
  const m = b?.manifest;
  if (!m) return { ...b, manifest: undefined };
  const out: Manifest = {
    ...m,
    proxy: typeof m.proxy === "object" && m.proxy ? m.proxy.src : m.proxy,
    peaks: typeof m.peaks === "object" && m.peaks ? m.peaks.src : m.peaks,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    shots: m.shots?.map((s: any) => ({ ...s, thumb: s.thumb ?? s.src })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    stems: m.stems?.map((s: any) => ({ ...s, name: s.name ?? s.label })),
  };
  return { ...b, manifest: out };
}
const isFilm = (p: string) => /\.(mp4|mov|m4v|webm)$/i.test(p);
const store = new Map<string, Breakdown>();
const subs = new Set<() => void>();
const polling = new Map<string, number>();
let version = 0;
const notify = () => {
  version++;
  subs.forEach((f) => f());
};
export const breakdownVersion = () => version;
export function onBreakdowns(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
export const breakdown = (film: string): Breakdown => store.get(film) ?? { state: "idle" };

/** Start (or reuse) a film's breakdown and follow it until it is done. Safe to call often. */
export function ensureBreakdown(film: string) {
  // only films have breakdowns: a caption still or a logo picture never asks (The Call asked 47 times for nothing)
  if (!isFilm(film) || polling.has(film) || store.get(film)?.state === "done") return;
  polling.set(film, 0);
  let wait = 600;
  const tick = async (first: boolean) => {
    try {
      // the Studio's own media goes before anything else the page asks for
      const r = await fetch(`/api/breakdown?film=${encodeURIComponent(film)}`, { method: first ? "POST" : "GET", priority: first ? "high" : "auto" });
      const b = normalize((await r.json()) as Breakdown & { error?: string });
      if (!r.ok && !b.state) throw new Error(b.error || `The breakdown failed (${r.status})`);
      const prev = store.get(film);
      if (JSON.stringify(prev) !== JSON.stringify(b)) {
        store.set(film, b);
        if (b.manifest?.peaks && b.manifest.peaks !== prev?.manifest?.peaks) peaksCache.delete(film);
        if (b.manifest?.stems?.length !== prev?.manifest?.stems?.length) peaksCache.delete(film);
        notify();
      }
      if (b.state === "done" || b.state === "error") return void polling.delete(film);
    } catch (err) {
      store.set(film, { ...breakdown(film), state: "error", error: String((err as Error).message ?? err) });
      notify();
      return void polling.delete(film);
    }
    // quick while the picture and the shots are on their way (the bar moves), slower through the long sound work
    const quick = ["probe", "proxy", "sprite", "shots", "peaks"].includes(store.get(film)?.stage ?? "");
    wait = quick ? 800 : Math.min(2500, wait * 1.25);
    polling.set(film, window.setTimeout(() => void tick(false), wait));
  };
  void tick(true);
}
/** The words heard in a film, corrected by hand: shown at once, then written to its manifest. */
export async function saveLines(film: string, lines: { start: number; end: number; text: string }[]) {
  const b = store.get(film);
  if (b?.manifest) {
    store.set(film, { ...b, manifest: { ...b.manifest, lines } as Manifest });
    notify();
  }
  const r = await fetch("/api/studio/words", { method: "POST", headers: { "content-type": "application/json", "x-film-board": "1" }, body: JSON.stringify({ film, lines }) });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || "The words were not saved");
}
export function retryBreakdown(film: string) {
  store.delete(film);
  window.clearTimeout(polling.get(film));
  polling.delete(film);
  ensureBreakdown(film);
}

// ---------- peaks (waveforms without decoding) ----------
type Peaks = { rate: number; [stem: string]: number[] | number };
const peaksCache = new Map<string, Promise<Peaks | null>>();
const peaksReady = new Map<string, Peaks | null>();
export function peaksOf(film: string): Peaks | null | undefined {
  const m = breakdown(film).manifest;
  if (!m?.peaks) return undefined;
  if (!peaksCache.has(film)) {
    const p = fetch(fileUrl(m.peaks) + `?v=${m.stems?.length ?? 0}`, { priority: "high" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    peaksCache.set(film, p);
    void p.then((v) => {
      peaksReady.set(film, v);
      notify();
    });
  }
  return peaksReady.get(film);
}
/**
 * The waveform a sound clip draws: its own peaks when it is a lifted sound, else its stem's from the film's breakdown
 * (undefined while those load, null when there are none).
 */
export function waveOf(cl: { film: string; stem?: string; iso?: { rate: number; peaks: number[] } }): { rate: number; arr: number[] } | null | undefined {
  if (cl.iso?.peaks?.length) return { rate: cl.iso.rate, arr: cl.iso.peaks };
  const p = peaksOf(cl.film);
  if (!p) return p;
  const arr = (p[cl.stem === "vocals" ? "voice" : cl.stem || "mix"] as number[] | undefined) ?? (p.mix as number[] | undefined);
  return Array.isArray(arr) ? { rate: p.rate, arr } : null;
}
/** Loudness 0..1 of a stem of a film at source time t (from the peaks), for drawing and for snapping by peak. */
export function peakAt(film: string, stem: string | undefined, t: number) {
  const p = peaksOf(film);
  const arr = p?.[stem === "vocals" ? "voice" : stem || "mix"] ?? p?.mix;
  if (!p || !Array.isArray(arr)) return 0;
  const i = Math.floor(t * p.rate);
  return i >= 0 && i < arr.length ? arr[i] / 255 : 0;
}
/** The loudest moment of a stem between a and b (source seconds). */
export function loudest(film: string, stem: string | undefined, a: number, b: number) {
  const p = peaksOf(film);
  const arr = p?.[stem === "vocals" ? "voice" : stem || "mix"] ?? p?.mix;
  if (!p || !Array.isArray(arr)) return null;
  let best = -1,
    at = a;
  for (let i = Math.max(0, Math.floor(a * p.rate)); i < Math.min(arr.length, Math.ceil(b * p.rate)); i++)
    if (arr[i] > best) {
      best = arr[i];
      at = i / p.rate;
    }
  return best > 20 ? at : null;
}

// ---------- sound: decoded lazily, within a budget ----------
let ctx: AudioContext | null = null;
export const audio = () => (ctx ??= new AudioContext({ latencyHint: "interactive" }));
const bufs = new Map<string, Promise<AudioBuffer | null>>();
const ready = new Map<string, AudioBuffer | null>();
const BUDGET_S = 900; // about 300 MB of decoded stereo sound
/** The file to decode for a sound: a film's own sound comes from its small proxy. */
export function soundFile(src: string, film: string, stem?: string) {
  // the film's own sound: its light copy. A clip with a sound file of its own always plays that file.
  if (src === film || (stem === "mix" && !src)) return breakdown(film).manifest?.proxy ?? film;
  return src;
}
export function bufferNow(file: string) {
  const b = ready.get(file);
  if (b) {
    ready.delete(file);
    ready.set(file, b); // most recently used last
  }
  return b;
}
/** `warm`: decoded ahead of time (the cut just opened), so it waits behind the pictures and waveforms. */
export function loadBuffer(file: string, warm = false): Promise<AudioBuffer | null> {
  let p = bufs.get(file);
  if (!p) {
    p = fetch(fileUrl(file), { priority: warm ? "low" : "high" })
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((a) => audio().decodeAudioData(a))
      .catch(() => {
        // a file still coming back from iCloud (504) or a hiccup: the next ask, a little later, tries again
        window.setTimeout(() => {
          if (ready.get(file) === null) {
            ready.delete(file);
            bufs.delete(file);
          }
        }, 4000);
        return null;
      });
    bufs.set(file, p);
    void p.then((b) => {
      ready.set(file, b);
      let total = 0;
      for (const v of ready.values()) total += v?.duration ?? 0;
      for (const [k, v] of ready) {
        if (total <= BUDGET_S || k === file) break;
        total -= v?.duration ?? 0;
        ready.delete(k);
        bufs.delete(k);
      }
      notify();
    });
  }
  return p;
}

// ---------- sprites ----------
/**
 * Which tile of a film's sprite shows source time t. Sprites made since `t0` was written hold the frame at
 * t0 + i * every in tile i. Older sprites (ffmpeg's fps filter with round=down) hold the last frame before
 * (i + 1) * every in tile i, so every tile showed a moment about one tile later than it was drawn for: those are
 * read with that lag, so they match without being made again.
 */
export function spriteCell(m: Manifest | undefined, t: number) {
  const sp = m?.sprite;
  if (!sp) return 0;
  const lag = sp.t0 ?? Math.max(0, sp.every - 1 / (m?.fps || 30));
  return Math.min(sp.count - 1, Math.max(0, Math.round((t - lag) / sp.every)));
}
/** A sprite's address; sprites made the new way carry a mark, so a copy cached from an older sheet is never shown. */
export const spriteUrl = (sp: NonNullable<Manifest["sprite"]>) => fastUrl(sp.src) + (sp.t0 != null ? "?v=2" : "");
const sprites = new Map<string, HTMLImageElement>();
/** `prio`: the timeline's clips ask high; Media's tiles ask low, so they never hold up what the timeline shows. */
export function spriteOf(m?: Manifest, prio: "high" | "low" = "high"): HTMLImageElement | null {
  if (!m?.sprite) return null;
  let im = sprites.get(m.sprite.src);
  if (!im) {
    im = new Image();
    im.decoding = "async";
    im.crossOrigin = "anonymous";
    im.fetchPriority = prio;
    im.src = spriteUrl(m.sprite);
    im.onload = notify;
    // not there yet (504 while iCloud brings it back): forget it after a moment, so the next draw asks again
    const key = m.sprite.src;
    im.onerror = () => window.setTimeout(() => sprites.get(key) === im && (sprites.delete(key), notify()), 3000);
    sprites.set(m.sprite.src, im);
  }
  return im.complete && im.naturalWidth ? im : null;
}

/** Whether a film's sprite has loaded (without starting to load it). */
export function spriteReady(m?: Manifest) {
  const im = m?.sprite ? sprites.get(m.sprite.src) : undefined;
  return !!(im?.complete && im.naturalWidth);
}

// ---------- video elements: a small pool on the proxies ----------
const POOL = 8;
/** Called when a video has a new frame to show while paused (a seek finished, a file loaded). */
let frameListener: () => void = () => {};
export const onVideoFrame = (f: () => void) => (frameListener = f);
type Slot = { el: HTMLVideoElement; key: string; file: string; used: number; tries: number };
const pool: Slot[] = [];
let host: HTMLElement | null = null;
export function setVideoHost(el: HTMLElement | null) {
  host = el;
  for (const s of pool) if (el && s.el.parentElement !== el) el.appendChild(s.el);
}
/** A video element showing `file`; `slot` lets two clips of one film preload side by side. */
export function videoFor(file: string, slot: number | string = 0): HTMLVideoElement {
  const key = `${file}#${slot}`;
  let s = pool.find((x) => x.key === key);
  if (!s) {
    if (pool.length >= POOL) {
      s = pool.reduce((a, b) => (a.used < b.used ? a : b));
      s.el.pause();
    } else {
      const el = document.createElement("video");
      el.muted = true;
      el.playsInline = true;
      el.preload = "auto";
      el.crossOrigin = "anonymous";
      el.className = "st-vid";
      el.addEventListener("seeked", () => frameListener());
      el.addEventListener("loadeddata", () => frameListener());
      const slot: Slot = { el, key: "", file: "", used: 0, tries: 0 };
      // a file that answers 504 (still coming back from iCloud) or breaks off: ask again, a little later each time
      el.addEventListener("error", () => {
        const key = slot.key;
        if (!key || slot.tries >= 6) return;
        window.setTimeout(() => {
          if (slot.key !== key) return;
          slot.tries++;
          const t = el.currentTime;
          el.src = `${fastUrl(slot.file)}?r=${slot.tries}`;
          if (t) el.currentTime = t;
        }, 1500 * 2 ** slot.tries);
      });
      s = slot;
      pool.push(s);
      host?.appendChild(el);
    }
    s.key = key;
    s.file = file;
    s.tries = 0;
    s.el.src = fastUrl(file);
  }
  s.used = performance.now();
  return s.el;
}
export function showOnly(el: HTMLElement | null) {
  for (const s of pool) {
    const on = s.el === el;
    if (s.el.classList.contains("on") !== on) s.el.classList.toggle("on", on);
    if (!on && !s.el.paused) s.el.pause();
  }
}
/** Pause every pooled video that is not drawn right now. */
export function pauseExcept(keep: Set<HTMLVideoElement>) {
  for (const s of pool) if (!keep.has(s.el) && !s.el.paused) s.el.pause();
}
export function pauseAll() {
  for (const s of pool) s.el.pause();
}
export function releaseVideos() {
  for (const s of pool) {
    s.el.pause();
    s.el.removeAttribute("src");
    s.el.load();
    s.el.remove();
  }
  pool.length = 0;
}
export const liveVideos = () => pool.length;
