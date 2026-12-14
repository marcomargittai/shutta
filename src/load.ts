/**
 * One queue for every picture the board loads, ordered by where you are looking (like Figma).
 *
 * Each card on the board registers here and says what it wants next for the size it has on screen: first a small,
 * quick copy (so the frame is there at once), then a sharp one (once it is shown larger). The queue loads a few at a
 * time, in this order:
 *
 *   1. small copies of what is on screen, from the middle of the screen outwards
 *   2. sharp copies of what is on screen (not while you are still zooming or panning)
 *   3. small copies of what is just around the screen (one screen further each way), so a pan finds them ready
 *   4. small copies of the rest of the page, two at a time, only when nothing else is waiting and you are still
 *
 * A film that is starting or playing holds the queue: pictures then load one at a time, so the film you are watching
 * gets the disk, the server and the connection. The board covered by the Studio loads nothing.
 */

export type Want = { url: string; sharp: boolean } | null;
export type Card = {
  el: () => Element | null;
  /** What the card wants next, given its width on screen in device pixels; null when it has all it needs. */
  want: (px: number) => Want;
  /** The picture at `url` is decoded and ready (ok), or failed. */
  got: (url: string, ok: boolean) => void;
};

const remote = typeof location !== "undefined" && !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
const LIMIT = remote ? 4 : 6;

const cards = new Set<Card>();
const running = new Map<Card, HTMLImageElement>();
let holds = 0;
let paused = false;
let movedAt = 0;
let timer = 0;
let frame = 0;

/** The view moved (pan, zoom, resize): order again once it settles a little; sharp copies wait until it does. */
export function moved() {
  movedAt = performance.now();
  clearTimeout(timer);
  timer = window.setTimeout(pump, 160);
}

/** The board is covered (the Studio full size, Review): load nothing until it shows again. */
export function pause(on: boolean) {
  if (paused === on) return;
  paused = on;
  if (on) {
    // what is on its way stops too: the connections and the server go to the Studio at once (asked again on return)
    for (const img of running.values()) img.src = "";
    running.clear();
  } else soon();
}

/** A film is starting or playing: pictures step aside. Returns the release. */
export function hold(): () => void {
  holds++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    holds--;
    soon();
  };
}

export function register(card: Card): () => void {
  cards.add(card);
  soon();
  return () => {
    cards.delete(card);
    const img = running.get(card);
    if (img) {
      // stop a load nobody waits for any more
      img.src = "";
      running.delete(card);
      soon();
    }
  };
}

/** Ask again (the card's state changed). */
export const poke = () => soon();

function soon() {
  if (frame) return;
  // a short timer, not an animation frame: those never come while the window is hidden or in the background
  frame = window.setTimeout(() => {
    frame = 0;
    pump();
  }, 16);
}

function pump() {
  if (paused || typeof window === "undefined") return;
  const limit = holds ? 1 : LIMIT;
  if (running.size >= limit) return;
  const W = window.innerWidth;
  const H = window.innerHeight;
  const cx = W / 2;
  const cy = H / 2;
  const dpr = window.devicePixelRatio || 1;
  const still = performance.now() - movedAt > 140;
  const list: { card: Card; url: string; score: number }[] = [];
  for (const card of cards) {
    if (running.has(card)) continue;
    const el = card.el();
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const w = card.want(r.width * dpr);
    if (!w) continue;
    const onScreen = r.right > 0 && r.bottom > 0 && r.left < W && r.top < H;
    const near = !onScreen && r.right > -W && r.bottom > -H && r.left < 2 * W && r.top < 2 * H;
    let tier: number;
    if (onScreen) tier = w.sharp ? 1 : 0;
    else if (w.sharp) continue; // sharp copies only for what is shown
    else tier = near ? 2 : 3;
    if (tier === 1 && !still) continue;
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    list.push({ card, url: w.url, score: tier * 1e9 + dx * dx + dy * dy });
  }
  list.sort((a, b) => a.score - b.score);
  for (const job of list) {
    const busy = running.size;
    if (busy >= limit) break;
    // the rest of the page: only in the background, a couple at a time, never while something nearer waits
    if (job.score >= 3e9 && (busy >= 2 || holds || !still)) break;
    start(job.card, job.url);
  }
  // sharp copies were held back while the view moved: come back once it is still
  if (!still && list.length) {
    clearTimeout(timer);
    timer = window.setTimeout(pump, 160);
  }
}

function start(card: Card, url: string) {
  const img = new Image();
  img.decoding = "async";
  running.set(card, img);
  const end = (ok: boolean) => {
    if (running.get(card) !== img) return;
    running.delete(card);
    if (cards.has(card)) card.got(url, ok);
    soon();
  };
  img.onload = () => {
    // decoded off the main thread before it is shown: no hitch when it swaps in
    img.decode().then(
      () => end(true),
      () => end(true),
    );
  };
  img.onerror = () => end(false);
  img.src = url;
}
