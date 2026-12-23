/**
 * The Studio timeline: one canvas for the ruler, the events strip, the track headers and the clips, drawn only when
 * something changed (or every frame while playing). Sound plays through Web Audio with curved fades; the picture is
 * the top visible clip, shown by a pooled <video> on the film's low-resolution proxy, kept in sync with the sound clock.
 */
import { audio, breakdown, bufferNow, ensureBreakdown, loadBuffer, loudest, onVideoFrame, pauseExcept, peaksOf, soundFile, waveOf, spriteCell, spriteOf, videoFor, pauseAll } from "./media";
/** Per film element: how far ahead to aim a catch-up seek while playing (what its last seek took). */
const seekLead = new WeakMap<HTMLVideoElement, { lead: number; t0: number }>();
import { loadFont, matchGrade, Picture, stats, textCanvas, tfAt, type Layer } from "./gl";
import { plan } from "./scene";
import { smoothAt } from "./smart";
import { fixAt, fixProgress, layerOf, playedSound } from "./fixes";
import { keyTimes, keyValue, moveKeys, rateAt, splitWarp, warped, warpSound } from "../../electron/warp.mjs";
import { clamp, clipOf, closeGap, end, FPS, fileUrl, gapsOf, glueAt, isMagnetic, linked, speedOf, mainAt, mainOf, pack, qf, reattach, SHAPES, stemName, uid, type Alt, type Clip, type Edit, type Piece, type Shape, type Track, pieceIsPic } from "./model";

export const HW = 64; // track headers: a short lane label and its ⋯ menu
/** " from <film>" for history labels, when the Studio has told us the film's name. */
export const filmNames = new Map<string, string>();
const filmLabel = (f: string) => (filmNames.get(f) ? ` from ${filmNames.get(f)}` : "");
export const RULER = 26;
export const EVENTS = 22;
const EDGE = 4;
/** How far into a clip its edge trims, in pixels (nothing is drawn there until you are on it). */
const HANDLE = 8;
/** Half of a drop strip: 12 px zones on every lane edge, where letting go makes a new lane. */
const STRIP = 6;
/** The selected clip's outline (the one state colour the timeline has). */
const SEL = "#facc14";
/** How long things glide to their new places after a drop, in ms. */
const GLIDE = 150;
const easeOut = (p: number) => 1 - (1 - p) ** 3;

/** Where held clips would land if let go now. */
type Drop =
  /** a new lane at this track index */
  | { kind: "lane"; at: number; dt: number }
  /** onto the main line, in at this seam */
  | { kind: "main"; seam: number; track: number }
  /** onto the main line when it is not magnetic: at their held time (dt), into a gap that has room */
  | { kind: "free"; dt: number; track: number }
  /** every clip by dTi lanes and dt seconds; `seam` when it lands beside a clip there */
  | { kind: "move"; dTi: number; dt: number; track: number; seam?: number }
  | null;

type MoveOp = {
  type: "move";
  before: string;
  grabT: number;
  grabX: number;
  grabY: number;
  /** the pointer's distance below the primary clip's top when it was grabbed */
  grabDy: number;
  ids: string[];
  /** what rides along: attached to a main-line clip held (and sound picked with its own shot) */
  follow: Set<string>;
  /** sound picked together with its own shot */
  picked: Set<string>;
  orig: Map<string, { start: number; track: string }>;
  /** each held clip's top, relative to the primary's top, as they were drawn when grabbed */
  rel: Map<string, number>;
  ti0: number;
  moved: boolean;
  copied: boolean;
  /** seconds the pointer moved (unsnapped): the held clips are drawn that far along */
  dt: number;
  y: number;
  drop: Drop;
};

type Op =
  | { type: "scrub" }
  | MoveOp
  | { type: "range"; t: number }
  | { type: "trim-l" | "trim-r"; before: string; id: string; orig: Clip; tied: Clip[]; ripple: boolean; vt0: number }
  | { type: "fade-in" | "fade-out"; before: string; id: string }
  | { type: "key"; before: string; id: string; t: number }
  | { type: "pan"; x: number; t0: number; y: number; sy: number };

/** What the timeline shows about a drop to come: a line where a new lane goes, a seam where clips go in, a landing outline. */
type Ind = { line?: number; seam?: { x: number; y: number; h: number }; boxes?: { x: number; y: number; w: number; h: number }[]; dot?: number } | null;

export type Tool = "select" | "blade" | "range" | "hand";
type Colors = Record<"bg" | "fg" | "line" | "line2" | "raise" | "raise2" | "text2" | "text3" | "hatch" | "pill" | "voice" | "drums" | "bass" | "other" | "pic", string>;

export type EngineHost = {
  canvas: HTMLCanvasElement;
  still: HTMLImageElement;
  /** Where the picture is drawn (WebGL). */
  pic: HTMLCanvasElement;
  onChange: (what: "sel" | "edit" | "time" | "play" | "view") => void;
  save: (e: Edit) => void;
  toast: (s: string) => void;
  /** A comment's pin on the ruler was clicked. */
  onNote?: (id: string) => void;
  /** The picture drew something real for the first time. */
  onShown?: () => void;
  /** Edit mode: held clips let go above the timeline (over the board). True: taken. copy (⌥): they stay in the cut
   *  too; else they leave it (a move). */
  onDragOut?: (clips: Clip[], at: { x: number; y: number }, copy: boolean) => boolean;
  /** Edit mode: held clips dragged above the timeline (over the board), so a ghost can follow there; null: back over it. */
  onDragOver?: (clips: Clip[] | null, at: { x: number; y: number }) => void;
  /** A double-click on empty lane space: make something there (the lane pill, src/studio/LaneMake.tsx). */
  onEmptyDbl?: (t: number, track: number, at: { x: number; y: number }) => void;
};

export class Engine {
  edit: Edit;
  sel = new Set<string>();
  head = 0;
  playing = false;
  loop = false;
  pps = 90;
  t0 = 0;
  sy = 0;
  tool: Tool = "select";
  /** Main line: picture big, the sound folded into thin bands under it. Lanes: every sound lane full height. */
  view: "main" | "lanes" = "lanes";
  /** A marked part of the timeline (I and O, or the range tool): loops, deletes, drags out as one piece. */
  range: [number, number] | null = null;
  /** Snap clips to nearby edges (clip edges, the playhead, cuts and hits) while dragging and trimming. */
  snap = true;
  /** A gap of the main line picked (when it is not magnetic): drawn with a yellow outline, ⌫ closes it. */
  gap: { a: number; b: number } | null = null;
  /** How times read: seconds (0:04) or timecode with frames (0:04:12, at the cut's frame rate). */
  units: "time" | "frames" = "time";
  /**
   * Keep storyline clips together: the main line closes up after every change. Off, clips stay where they are put and
   * gaps stay. Turning it back on closes the gaps; either way one undoable step.
   */
  get magnetic() {
    return isMagnetic(this.edit);
  }
  set magnetic(on: boolean) {
    if (on === this.magnetic) return;
    this.label = on ? "Keep storyline clips together: on" : "Keep storyline clips together: off";
    this.gap = null;
    this.change(() => {
      if (on) delete this.edit.magnetic;
      else this.edit.magnetic = false;
    });
  }
  /** The cut's frame rate: its own, else its film's (rounded for timecode), else 30. */
  get fps() {
    const f = this.edit.fps || breakdown(this.edit.film).manifest?.fps || FPS;
    return Math.max(1, Math.round(f));
  }
  /** A time as the Studio shows it: 0:04 in seconds, 0:04:12 in frames (or always with frames when `frames`). */
  fmt = (t: number, frames = this.units === "frames") => {
    const fps = this.fps;
    const n = Math.round(Math.max(0, t) * fps + 1e-6);
    const s = Math.floor(n / fps);
    const base = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    return frames ? `${base}:${String(n % fps).padStart(2, "0")}` : base;
  };
  /** The beat strip under the ruler: off until you turn it on (and only offered when the cut has music). */
  showBeat = typeof localStorage !== "undefined" && localStorage.getItem("studio-beat") === "on";
  /** A shot's own sound moves with it (on), or every clip moves on its own (off: free hand). */
  link = true;
  undoS: string[] = [];
  redoS: string[] = [];
  hoverX: number | null = null;
  /** Hover preview (⇧S): the picture follows the pointer over the timeline without moving the playhead. */
  skim = typeof localStorage !== "undefined" && localStorage.getItem("studio-skim") === "on";
  /** The moment the hover preview shows, or null (off, not over the timeline, playing, or dragging). */
  skimAt() {
    if (!this.skim || this.hoverX == null || this.playing || this.op) return null;
    return clamp(this.T(this.hoverX), 0, this.length);
  }
  /** The clip edge or knob under the pointer (no drag going on): drawn as a lit handle. */
  hoverHit: { id: string; zone: "body" | "l" | "r" | "fi" | "fo" } | null = null;
  /** The track whose header the pointer is over: its mute and solo show there (and wherever they are on). */
  hoverTrack: string | null = null;
  /** What the timeline shows about a drop to come (a dragged clip or a piece from the library). */
  private ind: Ind = null;
  /** New lanes opening after a drop: when each started (they grow to full height over GLIDE ms). */
  private grow = new Map<string, number>();
  private evCache: { key: string; list: { t: number; kind: "cut" | "hit" | "beat"; stem?: string; s: number }[] } | null = null;
  private viewT = 0;
  private needRestart = false;
  private op: Op | null = null;
  /** Clips gliding into place after a drop: how far (seconds, pixels) each was drawn from where it now is, and since when. */
  private slide = new Map<string, { dt: number; dy: number; at: number }>();
  /** Where the view glides to after a gesture left it out of bounds (a front trim of the first clip). */
  private ease: number | null = null;
  /** The pointer is on the playhead line (no drag going on): it is drawn a little bolder. */
  private hoverHead = false;
  /** The lane whose ⋯ button the pointer is on. */
  private hoverMore: string | null = null;
  private snapLine: number | null = null;
  private need = false;
  private raf = 0;
  private ctx0 = 0;
  private h0 = 0;
  private nodes: AudioScheduledSourceNode[] = [];
  private master: GainNode | null = null;
  private c!: Colors;
  private stills = new Map<string, HTMLImageElement>();
  private ro: ResizeObserver;
  private mo: MutationObserver;
  private W = 0;
  private H = 0;
  private dead = false;
  /** Bumped on every edit: tells the inspector to read again. */
  rev = 0;
  /** Resolved comments show on the ruler too (faded) when this is on. */
  showDone = false;
  /** The comment open on the picture: its pin on the ruler is drawn larger. */
  openNote: string | null = null;
  /** The comments drawn on the ruler right now (resolved ones only when showDone). */
  notesShown() {
    return (this.edit.notes ?? []).filter((n) => this.showDone || !n.done);
  }

  constructor(
    private host: EngineHost,
    edit: Edit,
  ) {
    this.edit = edit;
    this.colors();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host.canvas);
    this.mo = new MutationObserver(() => {
      this.colors();
      this.dirty();
    });
    this.mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const cv = host.canvas;
    cv.addEventListener("pointerdown", this.down);
    cv.addEventListener("pointermove", this.move);
    cv.addEventListener("pointerup", this.up);
    cv.addEventListener("pointercancel", this.up);
    cv.addEventListener("pointerleave", this.leave);
    cv.addEventListener("wheel", this.wheel, { passive: false });
    cv.addEventListener("dblclick", this.dbl);
    try {
      this.gl = new Picture(host.pic);
    } catch {
      this.gl = null;
    }
    onVideoFrame(() => !this.playing && this.dirty());
    this.resize();
  }

  private leave = () => {
    this.hoverX = null;
    this.hoverHead = false;
    this.hoverHit = null;
    this.hoverTrack = null;
    this.dirty();
  };
  destroy() {
    this.dead = true;
    // the canvas can outlive this engine (a hot reload makes a new one on it): a second set of handlers would act on a stale edit and save it
    const cv = this.host.canvas;
    cv.removeEventListener("pointerdown", this.down);
    cv.removeEventListener("pointermove", this.move);
    cv.removeEventListener("pointerup", this.up);
    cv.removeEventListener("pointercancel", this.up);
    cv.removeEventListener("pointerleave", this.leave);
    cv.removeEventListener("wheel", this.wheel);
    cv.removeEventListener("dblclick", this.dbl);
    this.pause();
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.mo.disconnect();
  }

  // ---------- geometry ----------
  get length() {
    return Math.max(1, ...this.edit.clips.map(end));
  }
  X = (t: number) => HW + (t - this.t0) * this.pps;
  T = (x: number) => this.t0 + (x - HW) / this.pps;
  get main() {
    return mainOf(this.edit);
  }
  isMain = (c: Clip) => c.track === this.main;
  /** A lane's height: the main line 77, picture layers and sound lanes 45 (sound folds to 20 in the main-line view). */
  th = (t: Track) => (t.kind === "video" ? (t.id === this.main ? 77 : 45) : this.view === "lanes" ? 45 : 20);
  /** The height a lane is drawn at now: a lane made by a drop grows to its height. */
  private rowH(t: Track) {
    const g = this.grow.get(t.id);
    if (g == null) return this.th(t);
    const p = (performance.now() - g) / GLIDE;
    if (p >= 1) {
      this.grow.delete(t.id);
      return this.th(t);
    }
    return this.th(t) * easeOut(Math.max(0, p));
  }
  /** Where a lane's clips sit in it: 70 of the main line's 77, 39 of a layer's 45. */
  private box(t: Track, y: number, h: number) {
    const k = h / this.th(t);
    return t.id === this.main ? { y: y + 3 * k, h: h - 7 * k } : this.th(t) < 30 ? { y: y + 2 * k, h: h - 4 * k } : { y: y + 3 * k, h: h - 6 * k };
  }
  trackY(i: number) {
    let y = this.top - this.sy;
    for (let k = 0; k < i && k < this.edit.tracks.length; k++) y += this.rowH(this.edit.tracks[k]);
    return y;
  }
  trackAt(y: number) {
    let top = this.top - this.sy;
    for (let i = 0; i < this.edit.tracks.length; i++) {
      const h = this.rowH(this.edit.tracks[i]);
      if (y >= top && y < top + h) return i;
      top += h;
    }
    return y >= top ? this.edit.tracks.length : -1;
  }
  private tracksH() {
    return this.edit.tracks.reduce((a, t) => a + this.rowH(t), 0);
  }
  /**
   * On a drop strip (the 12 px along a lane's top or bottom edge, or anywhere under the last sound lane), where a new
   * lane of this kind may go: its track index. Pictures make lanes above the main line, sound among the sound lanes.
   */
  edgeAt(y: number, kind: "video" | "audio") {
    const n = this.edit.tracks.length;
    const mi = this.edit.tracks.findIndex((t) => t.id === this.main);
    const lastPic = this.edit.tracks.map((x) => x.kind).lastIndexOf("video");
    if (y < this.top - 4) return null; // the top lane's strip reaches a little over the ruler's edge
    for (let i = 0; i <= n; i++) {
      const ok = kind === "video" ? i <= (mi >= 0 ? mi : lastPic + 1) : i >= lastPic + 1;
      if (!ok) continue;
      const ey = this.trackY(i);
      if (Math.abs(y - ey) <= STRIP || (i === n && kind === "audio" && y > ey)) return i;
    }
    return null;
  }
  /** Empty lanes close by themselves (the main line stays). */
  private prune() {
    const used = new Set(this.edit.clips.map((c) => c.track));
    const keep = this.edit.tracks.filter((t) => t.id === this.main || used.has(t.id));
    if (keep.length !== this.edit.tracks.length) this.edit.tracks = keep;
  }
  clip = (id: string) => this.edit.clips.find((c) => c.id === id);
  track = (id: string) => this.edit.tracks.find((t) => t.id === id);
  sourceDur(c: Clip) {
    if (c.kind === "still" || c.kind === "text") return 3600;
    return breakdown(c.film).manifest?.dur ?? c.in + c.dur;
  }

  private resize() {
    const cv = this.host.canvas;
    const r = cv.getBoundingClientRect();
    const d = devicePixelRatio || 1;
    this.W = r.width;
    this.H = r.height;
    const w = Math.round(r.width * d),
      h = Math.round(r.height * d);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    this.clampView();
    this.dirty();
  }
  /**
   * The timeline's colours. One flat ground (whatever the Studio paints behind the canvas, else #0f0f10 dark and white
   * light) and greys as the ink at a few strengths: white on dark, black on light, the same steps.
   */
  private colors() {
    const s = getComputedStyle(document.documentElement);
    const v = (n: string, f: string) => s.getPropertyValue(n).trim() || f;
    const dark = document.documentElement.dataset.theme === "dark";
    let bg = "";
    for (let el: HTMLElement | null = this.host.canvas; el; el = el.parentElement) {
      const b = getComputedStyle(el).backgroundColor;
      if (b && b !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(b)) {
        bg = b;
        break;
      }
    }
    const fg = dark ? "255,255,255" : "0,0,0";
    const a = (x: number) => `rgba(${fg},${x})`;
    this.c = {
      bg: v("--st-bg", bg || (dark ? "#0f0f10" : "#ffffff")),
      fg: dark ? "#ffffff" : "#0f0f10",
      line: a(0.075),
      line2: a(0.043),
      raise: a(0.043),
      raise2: a(0.075),
      text2: a(0.643),
      text3: a(0.53),
      hatch: a(0.12),
      pill: a(0.9),
      voice: v("--stem-voice", "#7d8ea3"),
      drums: v("--stem-drums", "#c98a98"),
      bass: v("--stem-bass", "#8fa38a"),
      other: v("--stem-other", "#9a93b0"),
      pic: dark ? "rgba(255,255,255,.5)" : "rgba(0,0,0,.45)",
    };
    this.hatchPat = null;
  }
  private hatchPat: CanvasPattern | null = null;
  /** The hatching of an empty stretch: thin diagonal lines 8 px apart. */
  private hatch(g: CanvasRenderingContext2D) {
    if (this.hatchPat) return this.hatchPat;
    const d = devicePixelRatio || 1;
    const n = 11;
    const cv = document.createElement("canvas");
    cv.width = cv.height = Math.round(n * d);
    const x = cv.getContext("2d")!;
    x.scale(d, d);
    x.strokeStyle = this.c.hatch;
    x.lineWidth = 1;
    x.beginPath();
    for (const o of [-n, 0, n]) {
      x.moveTo(o, n);
      x.lineTo(o + n, 0);
    }
    x.stroke();
    const p = g.createPattern(cv, "repeat");
    p?.setTransform(new DOMMatrix([1 / d, 0, 0, 1 / d, 0, 0]));
    this.hatchPat = p;
    return p;
  }
  stemColor(s?: string) {
    return s === "voice" || s === "vocals" ? this.c.voice : s === "drums" ? this.c.drums : s === "bass" ? this.c.bass : s === "other" ? this.c.other : this.c.pic;
  }
  clampView() {
    const W = this.W - HW;
    this.pps = clamp(this.pps, 6, 4000);
    this.t0 = clamp(this.t0, -20 / this.pps, Math.max(-20 / this.pps, this.length + 2 - W / this.pps));
    this.sy = clamp(this.sy, 0, Math.max(0, this.tracksH() + 60 - (this.H - this.top)));
  }
  /** Show a moment of the film itself (seconds in its source): select the main-line clip that plays it, playhead on it, in view. */
  reveal(film: string, at: number) {
    const c = this.edit.clips
      .filter((x) => x.track === this.main && x.film === film && x.kind !== "audio")
      .find((x) => x.in - 1e-3 <= at && at < x.in + x.dur * speedOf(x) - 1e-3);
    if (!c || this.W - HW <= 40) return false;
    this.pause();
    this.select([c.id]);
    this.seek(c.start + (at - c.in) / speedOf(c) + 1 / FPS);
    const W = this.W - HW;
    // zoomed so the shot is a good size, centred
    if (W > 0) {
      this.autoFit = false;
      this.pps = clamp(Math.min(this.pps * 4, W / Math.max(1, c.dur * 8)), this.pps, 4000);
      this.t0 = c.start + c.dur / 2 - W / 2 / this.pps;
      this.clampView();
    }
    this.dirty();
    this.host.onChange("sel");
    return true;
  }
  /** The view is still the fitted one (nobody zoomed since): a cut that arrives late (replace) fits again. */
  autoFit = true;
  fit() {
    const W = this.W - HW;
    if (W <= 0) return;
    this.autoFit = true;
    this.pps = (W - 40) / this.length;
    this.t0 = -12 / this.pps;
    this.clampView();
    this.dirty();
    this.host.onChange("view");
  }
  zoomAt(f: number, x = HW + (this.W - HW) / 2) {
    this.autoFit = false;
    const t = this.T(x);
    this.pps = clamp(this.pps * f, 6, 4000);
    this.t0 = t - (x - HW) / this.pps;
    this.clampView();
    this.dirty();
    this.viewSoon();
  }
  /** The zoom label follows a moment later, so wheel zooming never waits on the shell. */
  private viewSoon() {
    clearTimeout(this.viewT);
    this.viewT = window.setTimeout(() => !this.dead && this.host.onChange("view"), 150);
  }
  /** While dragging a piece near the top or bottom edge, scroll the tracks. */
  dragScroll(y: number) {
    const before = this.sy;
    if (y > this.H - 28) this.sy += 10;
    else if (y < this.top + 6 && y > this.top - 10) this.sy -= 10;
    this.clampView();
    if (this.sy !== before) this.dirty();
  }

  // ---------- edits ----------
  private snapshot() {
    return JSON.stringify(this.edit);
  }
  commit(before: string | null) {
    if (before == null) return;
    this.prune();
    pack(this.edit);
    if (before === this.snapshot()) return;
    this.undoS.push(before);
    if (this.undoS.length > 200) this.undoS.shift();
    this.redoS.length = 0;
    this.edit.touched = true;
    this.edit.length = this.length;
    // your own changes go in the history too, a run of them within two minutes as one entry
    const h = (this.edit.history ??= []);
    const last = h[h.length - 1];
    const label = this.label || "Edited by hand";
    this.label = "";
    if (last && last.by === "you" && Date.now() - last.at < 120000 && (last.label === label || label === "Edited by hand")) last.at = Date.now();
    else h.push({ at: Date.now(), by: "you", label });
    if (h.length > 200) h.splice(0, h.length - 200);
    this.changed();
  }
  /** What the next change is called in the history (set just before a change). */
  label = "";
  private gesture: string | null = null;
  /** A slider being dragged: change the clip now, keep one undo step for the whole drag (settle ends it). */
  live(fn: () => void) {
    this.gesture ??= this.snapshot();
    fn();
    this.dirty();
    this.host.onChange("sel");
  }
  /** When the clip panel was last touched (Studio.tsx Inspector): a change then is a change to the selected clip. */
  panelAt = 0;
  private fromPanel() {
    return Date.now() - this.panelAt < 1000;
  }
  /**
   * The clip panel is touched while the playhead is not in the selected clip: the clip under the playhead becomes
   * the selection (on the selected clip's lane if one is there, else the main line, else the top lane), so the panel
   * changes what you see. The playhead stays. Nothing under the playhead: the selection stays.
   */
  toHead() {
    const cs = [...this.sel].map(this.clip).filter((c): c is Clip => !!c);
    if (!cs.length) return;
    const at = (c: Clip) => this.head >= c.start - 1e-4 && this.head < end(c) - 1e-4;
    if (cs.some(at)) return;
    const under = this.edit.clips.filter((c) => at(c) && !c.off);
    if (!under.length) return;
    const lanes = this.edit.tracks.map((t) => t.id);
    const pick = under.find((c) => c.track === cs[0].track) ?? under.find((c) => this.isMain(c)) ?? under.sort((a, b) => lanes.indexOf(a.track) - lanes.indexOf(b.track))[0];
    this.select([pick.id]);
    this.host.onChange("sel");
    this.dirty();
  }
  /** Where the playhead was last inside each clip (seconds from its start), for into(). */
  private lastIn = new Map<string, number>();
  private noteIn() {
    for (const id of this.sel) {
      const c = this.clip(id);
      if (c && this.head >= c.start - 1e-4 && this.head < end(c) - 1e-4) this.lastIn.set(id, this.head - c.start);
    }
  }
  /**
   * S4: a change to the selected clip starts while the playhead is not in it: the playhead goes into it (to where it
   * was last inside it, else its first frame plus one), so you see what you change. Undo does not move it back.
   */
  into() {
    const cs = [...this.sel].map(this.clip).filter((c): c is Clip => !!c);
    if (!cs.length || cs.some((c) => this.head >= c.start - 1e-4 && this.head < end(c) - 1e-4)) return;
    const c = cs.reduce((a, b) => (b.start < a.start ? b : a));
    const was = this.lastIn.get(c.id);
    const off = was != null && was < c.dur ? was : Math.min(1 / FPS, Math.max(0, c.dur - 1 / FPS));
    this.seek(c.start + off);
  }
  settle(label: string) {
    if (this.gesture === null) return;
    const b = this.gesture;
    this.gesture = null;
    this.label = label;
    this.commit(b);
  }
  /** Add a text card at the playhead on a picture layer above the main line. */
  addText(value = "Your words") {
    // it starts just before the playhead, past its fade-in: you see the words where you pressed T
    const t = Math.max(0, this.head - 0.15);
    this.change(() => {
      // words go with words: a free track that holds text (or nothing yet), never one of pictures
      const free = (id: string) => !this.edit.clips.some((c) => c.track === id && c.start < t + 2 && end(c) > t);
      const wordsOnly = (id: string) => this.edit.clips.every((c) => c.track !== id || c.kind === "text");
      let tr = this.edit.tracks.find((x) => x.kind === "video" && x.id !== this.main && wordsOnly(x.id) && this.edit.clips.some((c) => c.track === x.id) && free(x.id)) ?? this.edit.tracks.find((x) => x.kind === "video" && x.id !== this.main && wordsOnly(x.id) && free(x.id));
      if (!tr) {
        tr = { id: `v${Date.now().toString(36)}`, kind: "video", name: "Text", mute: false, solo: false, gain: 1 } as typeof this.edit.tracks[number];
        (this.edit.main ??= this.main), this.edit.tracks.unshift(tr);
      }
      const id = `t${Date.now().toString(36)}`;
      this.edit.clips.push({ id, track: tr.id, kind: "text", film: "", src: "", name: value, in: 0, start: t, dur: 2, text: { value, size: 8, weight: 600 }, fadeIn: 0.15, fadeOut: 0.15 } as Clip);
      this.sel = new Set([id]);
      this.label = "Added a text card";
    });
    this.host.onChange("sel");
  }
  /** A text card at `t` on lane `ti` when that is a free picture lane, else on a text lane like addText. Its id. */
  addTextAt(value: string, t: number, ti: number) {
    const tr0 = this.edit.tracks[ti];
    const free = tr0 && tr0.kind === "video" && tr0.id !== this.main && !this.edit.clips.some((c) => c.track === tr0.id && c.start < t + 2 && end(c) > t);
    if (!free) {
      const keep = this.head;
      this.head = t + 0.15;
      this.addText(value);
      this.head = keep;
      return [...this.sel][0];
    }
    const id = `t${Date.now().toString(36)}`;
    this.label = "Added a text card";
    this.change(() => {
      this.edit.clips.push({ id, track: tr0.id, kind: "text", film: "", src: "", name: value, in: 0, start: +t.toFixed(3), dur: 2, text: { value, size: 8, weight: 600 }, fadeIn: 0.15, fadeOut: 0.15 } as Clip);
      this.sel = new Set([id]);
    });
    this.host.onChange("sel");
    return id;
  }
  change(fn: () => void) {
    const b = this.snapshot();
    fn();
    this.commit(b);
  }
  private changed() {
    const gp = this.gap;
    if (gp && !gapsOf(this.edit).some((x) => Math.abs(x.a - gp.a) < 1e-3 && Math.abs(x.b - gp.b) < 1e-3)) this.gap = null;
    this.rev++;
    this.host.save(this.edit);
    this.host.onChange("edit");
    if (this.playing) this.restart();
    this.dirty();
  }
  undo(redo = false) {
    this.gesture = null;
    const from = redo ? this.redoS : this.undoS,
      to = redo ? this.undoS : this.redoS;
    const s = from.pop();
    if (!s) return;
    to.push(this.snapshot());
    // the history is a record of what happened, so undo does not take entries back out of it
    const history = this.edit.history;
    this.edit = JSON.parse(s);
    this.edit.history = history;
    this.gap = null;
    for (const id of [...this.sel]) if (!this.clip(id)) this.sel.delete(id);
    this.changed();
    this.host.toast(redo ? "Redo" : "Undo");
  }
  /** Take an edit someone else made (Claude, through the edit file) as one undoable step. */
  adopt(e: Edit) {
    const before = this.snapshot();
    this.undoS.push(before);
    if (this.undoS.length > 200) this.undoS.shift();
    this.redoS.length = 0;
    this.edit = e;
    this.gap = null;
    for (const id of [...this.sel]) if (!this.clip(id)) this.sel.delete(id);
    this.rev++;
    this.host.onChange("edit");
    if (this.playing) this.restart();
    this.dirty();
  }
  /** The clip under a point on the timeline canvas, for the right-click menu. */
  clipAt(x: number, y: number) {
    return this.hit(x, y)?.c ?? null;
  }
  /** Replace the whole edit (a fresh breakdown arrived and you had not edited yet). Not undoable on purpose. */
  replace(e: Edit) {
    this.edit = e;
    this.sel.clear();
    this.rev++;
    this.host.onChange("edit");
    if (this.playing) this.restart();
    // the cut came late (its breakdown arrived): fit its real length, unless you zoomed meanwhile
    if (this.autoFit) this.fit();
    this.dirty();
  }
  select(ids: string[], add = false) {
    this.gap = null;
    if (!add) this.sel.clear();
    ids.forEach((id) => (add && this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id)));
    this.host.onChange("sel");
    this.dirty();
  }
  remove(ids = [...this.sel]) {
    if (!ids.length) return this.removeGap();

    this.label = ids.length === 1 ? `Removed ${this.clip(ids[0])?.name ?? "a clip"}` : `Removed ${ids.length} clips`;
    this.change(() => {
      const gone = new Set(ids);
      // a main-line clip takes what lies inside it (its own sound); anything longer stays, on the shot now under it
      for (const id of ids) {
        const c = this.clip(id);
        if (!c || !this.isMain(c)) continue;
        for (const k of this.edit.clips) if (k.attach === c.id && k.start >= c.start - 1e-3 && end(k) <= end(c) + 1e-3) gone.add(k.id);
      }
      const orphans = this.edit.clips.filter((k) => !gone.has(k.id) && k.attach && gone.has(k.attach)).map((k) => k.id);
      this.edit.clips = this.edit.clips.filter((c) => !gone.has(c.id));
      reattach(this.edit, orphans);
      gone.forEach((i) => this.sel.delete(i));
    });
    this.host.onChange("sel");
  }
  /** Pick the main line's gap under time t (none: nothing picked). */
  selectGap(t: number) {
    const g = gapsOf(this.edit).find((x) => t >= x.a && t < x.b) ?? null;
    this.sel.clear();
    this.gap = g;
    this.host.onChange("sel");
    this.dirty();
    return g;
  }
  /** Close the picked gap: everything after it on the main line moves back by its length, with what hangs on it. */
  removeGap() {
    const g = this.gap;
    if (!g) return;
    this.gap = null;
    this.label = `Closed a gap of ${(g.b - g.a).toFixed(1)} s`;
    this.change(() => closeGap(this.edit, (g.a + g.b) / 2));
    this.host.onChange("sel");
  }
  split(c: Clip, t: number) {
    t = qf(t);
    if (t <= c.start + 1 / FPS || t >= end(c) - 1 / FPS) return null;
    const n: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid() };
    const cut = t - c.start;
    n.start = t;
    // keyframes and a speed curve split where the cut is (electron/warp.mjs)
    n.in = splitWarp(c, n, cut);
    n.dur = c.dur - cut;
    n.fadeIn = 0;
    delete n.xin;
    if (c.tf2) {
      // a moving frame splits where it is at the cut
      const mid = tfAt(c.tf, c.tf2, cut / c.dur);
      c.tf2 = mid && { ...mid };
      n.tf = mid && { ...mid };
    }
    c.dur = cut;
    c.fadeOut = 0;
    this.edit.clips.push(n);
    if (this.isMain(c)) {
      // its own sound splits with it; whatever is attached after the cut goes with the second half
      for (const k of [...this.edit.clips]) if (k.attach === c.id && k.start < t - 1e-3 && end(k) > t + 1e-3 && k.kind === "audio") this.split(k, t);
      for (const k of this.edit.clips) if (k.attach === c.id && k.start >= t - 1e-3) k.attach = n.id;
    }
    return n;
  }
  splitAtHead() {
    const at = this.head;
    const targets = (this.sel.size ? [...this.sel].map(this.clip) : this.edit.clips).filter((c): c is Clip => !!c && c.start < at && end(c) > at);
    if (!targets.length) return this.host.toast("Nothing under the playhead to split");
    this.label = `Split at ${at.toFixed(2)} s`;
    this.change(() => targets.forEach((c) => this.split(c, at)));
  }
  duplicate() {
    const cs = [...this.sel].map(this.clip).filter((c): c is Clip => !!c);
    if (!cs.length) return;
    const span = Math.max(...cs.map(end)) - Math.min(...cs.map((c) => c.start));
    // a main-line clip brings what is attached to it
    for (const c of [...cs]) if (this.isMain(c)) for (const k of this.edit.clips) if (k.attach === c.id && !cs.includes(k)) cs.push(k);
    this.label = cs.length === 1 ? `Duplicated ${cs[0].name}` : `Duplicated ${cs.length} clips`;
    this.change(() => {
      const ids = new Map(cs.map((c) => [c.id, uid()]));
      const ns: Clip[] = cs.map((c) => ({ ...JSON.parse(JSON.stringify(c)), id: ids.get(c.id)!, start: c.start + span, ...(c.attach && ids.has(c.attach) ? { attach: ids.get(c.attach) } : {}) }));
      // copies on the main line go right after the originals, and everything after moves along
      const last = Math.max(...cs.map(end));
      this.shiftMain(last, span);
      this.edit.clips.push(...ns);
      this.sel = new Set(ns.filter((n) => !n.attach || !ids.has(cs.find((c) => ids.get(c.id) === n.id)?.attach ?? "")).map((n) => n.id));
    });
  }
  setTrack(id: string, patch: Partial<Track>) {
    this.change(() => Object.assign(this.track(id)!, patch));
  }
  /** Where a new track of this kind goes, as a track index. Pictures stay above sound. */
  private insertAt(kind: "video" | "audio", at?: number) {
    const lastPic = this.edit.tracks.map((x) => x.kind).lastIndexOf("video");
    const mi = this.edit.tracks.findIndex((x) => x.id === this.main);
    const i = at ?? (kind === "video" ? 0 : this.edit.tracks.length);
    // picture layers always sit above the main line
    return kind === "video" ? Math.min(i, mi >= 0 ? mi : lastPic + 1) : Math.max(i, lastPic + 1);
  }
  addTrack(kind: "video" | "audio", at?: number) {
    const n = this.edit.tracks.filter((t) => t.kind === kind).length + 1;
    const t: Track = { id: uid(), kind, name: kind === "video" ? `Picture ${n}` : `Sound ${n}` };
    this.edit.main ??= this.main; // a lane above it never takes the main line's place
    this.edit.tracks.splice(this.insertAt(kind, at), 0, t);
    return t;
  }
  /** The one rule for where a dropped piece lands; the preview and the drop both use it. */
  placement(p: Piece, ti: number, start: number): { track: string | null; at: number } {
    const pic = pieceIsPic(p);
    const kind = pic ? "video" : "audio";
    const probe = { id: "", start, dur: p.dur } as Clip;
    const free = (id: string) => !this.overlaps(probe, id);
    const t = this.edit.tracks[ti];
    if (t && pic && t.id === this.main) return { track: t.id, at: ti };
    if (!t || t.kind !== kind) return { track: null, at: this.insertAt(kind, Math.max(0, ti)) };
    if (free(t.id)) return { track: t.id, at: ti };
    const same = this.edit.tracks.filter((x) => x.kind === kind && free(x.id));
    // a sound only goes onto a track of its own stem, or a plain sound track; never another stem's track
    const stem = !pic && p.stem && p.stem !== "mix" ? p.stem : null;
    const pick = stem ? same.find((x) => x.stem === stem) ?? same.find((x) => !x.stem) : same[0];
    if (pick) return { track: pick.id, at: this.edit.tracks.indexOf(pick) };
    return { track: null, at: this.insertAt(kind) };
  }
  /** Clips moved onto other clips never sit on top of them: each goes to a free layer next to its own (a new one if needed). */
  private unstack(ids: string[]) {
    for (const id of ids) {
      const c = this.clip(id);
      if (!c || !this.overlaps(c, c.track)) continue;
      const i = this.edit.tracks.findIndex((t) => t.id === c.track);
      const tr = this.edit.tracks[i];
      const pic = tr.kind === "video";
      const ok = (t: Track) => t.kind === tr.kind && t.id !== this.main && (pic || (t.stem ?? null) === (tr.stem ?? null)) && !this.overlaps(c, t.id);
      // the nearest free layer: above for pictures, below for sound
      const order = this.edit.tracks.map((t, j) => ({ t, d: pic ? i - j : j - i })).filter((x) => x.d > 0).sort((a, b) => a.d - b.d);
      let to = order.find((x) => ok(x.t))?.t;
      if (!to) {
        to = { id: uid(), kind: tr.kind, name: pic ? `Layer ${this.edit.tracks.filter((t) => t.kind === "video").length + 1}` : tr.name, ...(tr.stem ? { stem: tr.stem } : {}) } as Track;
        this.edit.main ??= this.main;
        this.edit.tracks.splice(pic ? i : i + 1, 0, to);
      }
      c.track = to.id;
    }
  }
  private overlaps(c: Clip, track: string) {
    const a = c.start + 1e-4,
      b = end(c) - 1e-4;
    return this.edit.clips.some((o) => o !== c && o.track === track && o.start < b && end(o) > a);
  }
  /**
   * A start on a frame that may touch, never cross, a neighbour on its lane: rounding to a frame (or a snap onto a
   * clip that does not end on a frame) can leave a sliver of overlap, which would send the clip to another lane. Within
   * a frame of a neighbour's edge it lands on that edge exactly.
   */
  private landAt(start: number, dur: number, track: string | undefined, skip: Set<string>) {
    let q = Math.max(0, qf(start));
    if (!track) return q;
    const f = 1 / FPS + 1e-4;
    for (const o of this.edit.clips) {
      if (skip.has(o.id) || o.track !== track) continue;
      const e = end(o);
      // held right at its end (a snap) but the frame rounding opened a sliver of gap: touch it
      if (Math.abs(start - e) < 1e-3 && q > e && q - e <= f) q = e;
      else if (Math.abs(start + dur - o.start) < 1e-3 && q + dur < o.start && o.start - q - dur <= f) q = Math.max(0, o.start - dur);
      else if (o.start < q && e > q && e - q <= f) q = e;
      else if (o.start > q && o.start < q + dur && q + dur - o.start <= f) q = Math.max(0, o.start - dur);
    }
    return q;
  }
  /** A dropped piece lands where it was dropped; if that spot is taken it steps to a free track of its kind (the same stem first). */
  /** A camera move onto picture clips: they glide from its first frame to its last. */
  applyMove(p: Piece, ids: string[]) {
    const cs = ids.map(this.clip).filter((c): c is Clip => !!c && c.kind !== "audio");
    if (!cs.length) return this.host.toast("Select a picture clip, or drop the move onto one");
    this.label = `${p.name} on ${cs.length > 1 ? `${cs.length} clips` : cs[0].name}`;
    this.change(() => {
      for (const c of cs) {
        c.tf = p.move?.tf ? { ...p.move.tf } : undefined;
        c.tf2 = p.move?.tf2 ? { ...p.move.tf2 } : undefined;
      }
    });
  }
  /** Live captions on or off: one or two words at a time, from the words of whatever plays, so they follow the cut. */
  liveCaptions(on = !this.edit.captions?.on) {
    this.label = on ? "Live captions on" : "Live captions off";
    this.change(() => {
      this.edit.captions = { ...(this.edit.captions ?? {}), on, words: this.edit.captions?.words ?? 2 };
    });
  }
  /** Captions: a text card for each line said in the cut, timed to where it plays now. */
  captions(lines: { film: string; start: number; end: number; text: string }[]) {
    const out: { start: number; dur: number; text: string }[] = [];
    for (const c of this.edit.clips.filter((x) => x.track === this.main && x.kind === "video")) {
      const sp = speedOf(c);
      for (const l of lines) {
        if (l.film !== c.film) continue;
        const a = Math.max(l.start, c.in),
          b = Math.min(l.end, c.in + c.dur * sp);
        if (b - a < 0.15) continue;
        out.push({ start: c.start + (a - c.in) / sp, dur: (b - a) / sp, text: l.text });
      }
    }
    if (!out.length) return this.host.toast("No words in this cut yet (they come with the breakdown)");
    this.label = `Captions: ${out.length} lines`;
    this.change(() => {
      const tr = { id: `v${Date.now().toString(36)}`, kind: "video" as const, name: "Captions", mute: false, solo: false, gain: 1 };
      (this.edit.main ??= this.main), this.edit.tracks.unshift(tr);
      out.sort((a, b) => a.start - b.start);
      out.forEach((o, i) => {
        const next = out[i + 1];
        const dur = Math.max(1 / FPS, Math.min(o.dur, next ? next.start - o.start : o.dur));
        this.edit.clips.push({ id: `cap${Date.now().toString(36)}${i}`, track: tr.id, kind: "text", film: "", src: "", name: o.text, in: 0, start: o.start, dur, text: { value: o.text, size: 4.2, weight: 600, y: 0.82, caps: false } } as Clip);
      });
    });
  }
  /** A cut-out of a picture clip (its subject on see-through), on a layer above it, in step with it. */
  addCutout(c: Clip, src: string) {
    this.label = `Cut out ${c.name}`;
    this.change(() => {
      // just above its shot, under any words: a free cut-out layer, else a new one right above the shot's track
      const at = this.edit.tracks.findIndex((x) => x.id === c.track);
      let tr = this.edit.tracks.find((x, i) => i < at && x.kind === "video" && x.name === "Cut-outs" && !this.edit.clips.some((k) => k.track === x.id && k.start < end(c) && end(k) > c.start));
      if (!tr) {
        tr = { id: `v${Date.now().toString(36)}`, kind: "video", name: "Cut-outs", mute: false, solo: false, gain: 1 };
        this.edit.main ??= this.main;
        this.edit.tracks.splice(Math.max(0, at), 0, tr);
      }
      const id = `co${Date.now().toString(36)}`;
      this.edit.clips.push({ id, track: tr.id, kind: "video", film: c.film, src, in: 0, start: c.start, dur: c.dur, name: `${c.name} cut-out`, alpha: true, attach: this.isMain(c) ? c.id : c.attach, speed: c.speed } as Clip);
      this.sel = new Set([id]);
    });
    this.host.onChange("sel");
  }
  dropPiece(p: Piece, trackIdx: number, start: number, newAt: number | null = null) {
    if (p.film) ensureBreakdown(p.film); // a film this cut has not used yet: its pictures and sound start loading now
    if (p.kind === "cut") return this.host.toast("A cut goes onto the board: drag it up to the top edge");
    if (p.kind === "move") {
      const t = this.edit.tracks[trackIdx];
      const c = t && this.edit.clips.find((x) => x.track === t.id && x.kind !== "audio" && x.start <= start && end(x) > start);
      return this.applyMove(p, c ? [c.id] : [...this.sel]);
    }
    const pic = pieceIsPic(p);
    const before = this.length;
    let where = "";
    this.label = `Added ${p.name}${filmLabel(p.film)}`;
    this.change(() => {
      const pl = newAt != null ? { track: null, at: newAt } : this.placement(p, trackIdx, start);
      let t = pl.track ? this.track(pl.track)! : null;
      if (!t) {
        t = this.addTrack(pic ? "video" : "audio", pl.at);
        if (!pic && p.stem && p.stem !== "mix") {
          // a Demucs stem by its name; a single sound or a layer by its own
          t.name = /^(snd|layer)-/.test(p.stem) ? p.name : stemName(p.stem);
          t.stem = p.stem;
        }
        where = ` on a new track, ${t.name}`;
      } else where = ` on ${t.name}`;
      if (t.id === this.main && !this.magnetic && this.fitsMain(start, p.dur)) {
        // a main line that is not magnetic: into the gap where it was let go
        const c = clipOf(p, t.id, start);
        this.edit.clips.push(c);
        this.ownSound(c);
        this.sel = new Set([c.id]);
        where = ` into the main line`;
        return;
      }
      if (t.id === this.main) {
        // dropped on the main line: it goes in at the nearest cut, and the rest moves along
        const cuts = [0, ...this.edit.clips.filter((x) => x.track === t!.id).map(end)];
        const at = cuts.reduce((a, b) => (Math.abs(b - start) < Math.abs(a - start) ? b : a), 0);
        const c = clipOf(p, t.id, at);
        this.shiftMain(at, c.dur);
        this.edit.clips.push(c);
        this.ownSound(c);
        this.sel = new Set([c.id]);
        where = ` into the main line`;
        start = at;
        return;
      }
      const c = clipOf(p, t.id, start);
      this.edit.clips.push(c);
      reattach(this.edit, [c.id]);
      this.sel = new Set([c.id]);
    });
    this.host.onChange("sel");
    const grew = this.length > before + 0.01 ? `. The cut is now ${this.length.toFixed(1)} s` : "";
    this.host.toast(`${p.name} added${where} at ${start.toFixed(2)} s${grew}`);
  }
  // ---------- main line: Q attach, W insert, E append, D replace ----------
  setRange(r: [number, number] | null) {
    this.range = r && r[1] - r[0] > 1 / FPS ? [qf(Math.max(0, r[0])), qf(Math.min(this.length, r[1]))] : null;
    this.host.onChange("sel");
    this.dirty();
  }
  mark(which: "in" | "out") {
    const [a, b] = this.range ?? [0, this.length];
    this.setRange(which === "in" ? [this.head, Math.max(b, this.head + 1)] : [Math.min(a, this.head - 1 / FPS), this.head]);
  }
  /** The sound lane a piece of sound belongs on (its stem's, else a plain one), made if needed. */
  private laneFor(p: Piece) {
    const stem = p.stem && p.stem !== "mix" ? p.stem : null;
    let t = this.edit.tracks.find((x) => x.kind === "audio" && (stem ? x.stem === stem : !x.stem || x.stem === "mix"));
    if (!t) {
      t = this.addTrack("audio");
      if (stem) {
        t.name = stemName(stem);
        t.stem = stem;
      }
    }
    return t;
  }
  /** Main-line clips from `at` on move along by `by`, with what is attached to them. */
  private shiftMain(at: number, by: number) {
    for (const x of this.edit.clips)
      if (this.isMain(x) && x.start >= at - 1e-3) {
        x.start += by;
        for (const k of this.edit.clips) if (k.attach === x.id) k.start += by;
      }
  }
  /** A shot on the main line brings its own sound, cut to the same span and attached to it, one piece per stem lane. */
  /** A film started from shots on the board: each on the main line in order, with its own sound under it. One undo step. */
  appendShots(ps: Piece[], label: string) {
    const main = this.main;
    if (!main || !ps.length) return;
    this.label = label;
    this.change(() => {
      let t = Math.max(0, ...this.edit.clips.filter((c) => c.track === main).map(end));
      for (const p of ps) {
        const c = clipOf(p, main, t);
        this.edit.clips.push(c);
        this.ownSound(c);
        t = end(c);
      }
      // a new film shows only the sound lanes its shots brought
      this.edit.tracks = this.edit.tracks.filter((tr) => tr.kind !== "audio" || this.edit.clips.some((c) => c.track === tr.id));
    });
    this.seek(0);
    this.fit();
  }
  private ownSound(c: Clip) {
    if (c.kind !== "video") return;
    const m = breakdown(c.film).manifest;
    const stems = (m?.stems ?? []).filter((x) => !x.silent && !x.layer);
    const parts = stems.length ? stems.map((x) => ({ stem: x.id, src: x.src })) : m?.hasAudio === false ? [] : [{ stem: "mix", src: c.film }];
    for (const x of parts) {
      const t = this.laneFor({ stem: x.stem } as Piece);
      this.edit.clips.push({ id: uid(), track: t.id, kind: "audio", film: c.film, src: x.src, stem: x.stem, in: c.in, dur: c.dur, start: c.start, name: t.name, attach: c.id });
    }
  }
  /** Cut a track open between a and b: clips across the edges are split, everything inside is taken out. */
  private clear(track: string, a: number, b: number) {
    for (const c of this.edit.clips.filter((x) => x.track === track)) {
      if (c.start < a - 1e-3 && end(c) > a + 1e-3) this.split(c, a);
    }
    for (const c of this.edit.clips.filter((x) => x.track === track)) {
      if (c.start < b - 1e-3 && end(c) > b + 1e-3) this.split(c, b);
    }
    const inside = this.edit.clips.filter((c) => c.track === track && c.start >= a - 1e-3 && end(c) <= b + 1e-3);
    const gone = new Set(inside.map((c) => c.id));
    for (const c of inside) if (this.isMain(c)) for (const k of this.edit.clips) if (k.attach === c.id && k.start >= c.start - 1e-3 && end(k) <= end(c) + 1e-3) gone.add(k.id);
    const orphans = this.edit.clips.filter((k) => !gone.has(k.id) && k.attach && gone.has(k.attach)).map((k) => k.id);
    this.edit.clips = this.edit.clips.filter((c) => !gone.has(c.id));
    return orphans;
  }
  /**
   * Put a piece in at the playhead (or the end) the way an editor's keys do. Pictures go on the main line: insert pushes
   * the rest along, append adds at the end, replace takes over what is there for its length, attach floats it on a
   * layer above. Sound always attaches, on its stem's lane.
   */
  place(p: Piece, how: "attach" | "insert" | "append" | "replace") {
    if (p.film) ensureBreakdown(p.film);
    if (p.kind === "cut") return this.host.toast("A cut goes onto the board: drag it up to the top edge");
    if (p.kind === "move") {
      const under = this.edit.clips.find((x) => x.track === this.main && x.start <= this.head && end(x) > this.head);
      return this.applyMove(p, this.sel.size ? [...this.sel] : under ? [under.id] : []);
    }
    const pic = pieceIsPic(p);
    const main = this.main;
    const at = this.head;
    const words = { attach: "Attached", insert: "Inserted", append: "Appended", replace: "Replaced with" }[how];
    this.label = `${words} ${p.name}${filmLabel(p.film)}`;
    let made: Clip | null = null;
    this.change(() => {
      if (pic && main && how !== "attach") {
        const mainEnd = Math.max(0, ...this.edit.clips.filter((c) => c.track === main).map(end));
        const c = clipOf(p, main, how === "append" ? mainEnd : at);
        if (how === "insert") {
          const under = this.edit.clips.find((x) => x.track === main && x.start < at - 1e-3 && end(x) > at + 1e-3);
          if (under) this.split(under, at);
          // everything from here on moves along by the new clip's length (pack keeps the order by start)
          this.shiftMain(at, c.dur);
        } else if (how === "replace") {
          const orphans = this.clear(main, at, at + c.dur);
          this.shiftMain(at, c.dur);
          this.edit.clips.push(c);
          reattach(this.edit, orphans);
          this.ownSound(c);
          made = c;
          return;
        }
        this.edit.clips.push(c);
        this.ownSound(c);
        made = c;
        return;
      }
      if (pic) {
        // a layer above the main line: the first picture track above it that is free there, else a new one
        const probe = { id: "", start: at, dur: p.dur } as Clip;
        let t = this.edit.tracks.find((x) => x.kind === "video" && x.id !== main && !this.overlaps(probe, x.id));
        if (!t) t = this.addTrack("video", 0);
        made = clipOf(p, t.id, at);
      } else {
        const t = this.laneFor(p);
        const start = how === "append" ? Math.max(0, ...this.edit.clips.filter((c) => c.track === t.id).map(end)) : at;
        if (how === "replace") reattach(this.edit, this.clear(t.id, start, start + p.dur));
        made = clipOf(p, t.id, start);
      }
      this.edit.clips.push(made);
      reattach(this.edit, [made.id]);
    });
    if (made) {
      this.sel = new Set([(made as Clip).id]);
      this.host.onChange("sel");
      if (how !== "attach" && pic) this.seek(end(this.clip((made as Clip).id) ?? (made as Clip)));
    }
  }
  /** The part of the cut between a and b as a piece of its own: clips trimmed to it, starting at 0 (a compound clip). */
  sub(a: number, b: number, name: string): Piece {
    const clips: Clip[] = [];
    const solo = this.edit.tracks.some((t) => t.solo && t.kind === "audio");
    for (const c of this.edit.clips) {
      const t = this.track(c.track);
      if (!t || t.mute || (solo && t.kind === "audio" && !t.solo)) continue;
      const s0 = Math.max(a, c.start),
        s1 = Math.min(b, end(c));
      if (s1 - s0 < 1 / FPS) continue;
      clips.push({ ...JSON.parse(JSON.stringify(c)), in: c.in + (s0 - c.start), start: qf(s0 - a), dur: qf(s1 - s0), fadeIn: s0 > c.start ? 0 : c.fadeIn, fadeOut: s1 < end(c) ? 0 : c.fadeOut, gain: (c.gain ?? 1) * (t.gain ?? 1) });
    }
    return { kind: "cut", film: this.edit.film, name, in: 0, dur: qf(b - a), src: "", edit: { length: qf(b - a), tracks: this.edit.tracks.map((t) => ({ ...t })), clips } };
  }
  /** Take out the marked range on every track; the main line closes up. */
  deleteRange() {
    const r = this.range;
    if (!r) return;
    this.label = `Took out ${r[0].toFixed(2)} to ${r[1].toFixed(2)} s`;
    this.change(() => {
      const orphans: string[] = [];
      for (const t of this.edit.tracks) orphans.push(...this.clear(t.id, r[0], r[1]));
      reattach(this.edit, orphans.filter((id) => this.clip(id)));
    });
    this.setRange(null);
    this.seek(r[0]);
  }

  // ---------- alternates ----------
  /** A take changed in a main-line slot: its own sound changes with it. */
  private retake(c: Clip, before: Clip) {
    if (!this.isMain(c)) return;
    const own = new Set(this.edit.clips.filter((k) => linked(k, before)).map((k) => k.id));
    if (!own.size && before.kind !== "video") return;
    this.edit.clips = this.edit.clips.filter((k) => !own.has(k.id));
    this.ownSound(c);
  }
  private take = (c: Clip): Alt => ({ kind: c.kind, film: c.film, src: c.src, stem: c.stem, in: c.in, dur: c.dur, name: c.name });
  /** Stack a piece onto a clip as another take in the same slot; it becomes the one that plays. */
  addAlt(id: string, p: Piece) {
    const c = this.clip(id);
    if (!c) return;
    this.label = `Stacked ${p.name} on ${c.name}`;
    this.change(() => {
      const alts = c.alts?.length ? c.alts : [this.take(c)];
      alts[c.pick ?? 0] = this.take(c);
      const n = clipOf(p, c.track, c.start);
      alts.push(this.take(n));
      const before = { ...c };
      c.alts = alts;
      c.pick = alts.length - 1;
      Object.assign(c, alts[c.pick]);
      this.retake(c, before);
    });
    this.host.toast(`${c.alts!.length} takes in this slot. ↑ and ↓ flip between them`);
  }
  flipAlt(id: string, dir: 1 | -1) {
    const c = this.clip(id);
    if (!c?.alts?.length) return false;
    this.label = `Flipped takes on ${c.name}`;
    this.change(() => {
      const alts = c.alts!;
      alts[c.pick ?? 0] = this.take(c);
      const before = { ...c };
      c.pick = ((c.pick ?? 0) + dir + alts.length) % alts.length;
      Object.assign(c, alts[c.pick]);
      this.retake(c, before);
    });
    this.host.toast(`Take ${(c.pick ?? 0) + 1} of ${c.alts.length}: ${c.name}`);
    return true;
  }
  keepAlt(id: string) {
    const c = this.clip(id);
    if (!c?.alts) return;
    this.label = `Kept ${c.name}`;
    this.change(() => {
      delete c.alts;
      delete c.pick;
    });
  }

  /**
   * Where a piece from the library would land, for the drop preview, by the same rules as a dragged clip: on a lane's
   * edge strip a new lane (a white line says where), on the main line in at the nearer seam of the shot under the
   * pointer (or at the end), on another lane beside the clip under the pointer, else where the pointer is.
   */
  ghost(p: Piece, x: number, y: number) {
    const pic = pieceIsPic(p);
    const kind = pic ? "video" : "audio";
    const ti = this.trackAt(y);
    this.snapLine = null;
    const out = (trackIdx: number, start: number, newAt: number | null) => {
      this.dirty();
      return { track: newAt ?? trackIdx, start, dur: p.dur, pic, newTrack: newAt != null, name: p.name, stem: p.stem, trackIdx, newAt };
    };
    if (p.kind === "move") {
      // a move lands on the picture clip under the pointer
      const t = this.edit.tracks[ti];
      const at = this.T(x);
      const c = t && this.edit.clips.find((k) => k.track === t.id && k.kind !== "audio" && k.start <= at && end(k) > at);
      this.ind = c ? { boxes: [this.boxOf(c)] } : null;
      return { ...out(Math.max(0, ti), c?.start ?? at, null), pic: true, dur: c?.dur ?? 0 };
    }
    let start = Math.max(0, this.T(x));
    if (this.snap) {
      // its start, or for sound its loudest moment, onto the film's events
      const pk = !pic ? loudest(p.film, p.stem, p.in, p.in + p.dur) : null;
      const cands = [0, p.dur, ...(pk != null ? [pk - p.in] : [])];
      const s = this.snapFor(cands.map((o) => start + o), new Set());
      if (s) start = Math.max(0, start + s.d);
      this.snapLine = s?.t ?? null;
    }
    const held = start;
    start = qf(start);
    const edge = this.edgeAt(y, kind);
    if (edge != null) {
      this.ind = { line: this.trackY(edge) };
      return out(edge, start, edge);
    }
    const t = this.edit.tracks[ti];
    if (t && pic && t.id === this.main) {
      if (!this.magnetic && this.fitsMain(start, p.dur)) {
        // a main line that is not magnetic: into a gap with room, where it is held
        this.ind = { boxes: [this.landing(ti, start, p.dur)] };
        return out(ti, start, null);
      }
      const seam = this.seamAt(x, new Set());
      this.snapLine = null;
      this.ind = this.seamInd(ti, seam);
      return out(ti, seam, null);
    }
    if (t && t.kind === kind) {
      const at = this.T(x);
      const X = this.edit.clips.find((c) => c.track === t.id && at >= c.start && at < end(c));
      if (X) {
        const before = at < X.start + X.dur / 2;
        start = this.landAt(Math.max(0, before ? X.start - p.dur : end(X)), p.dur, t.id, new Set());
        this.snapLine = null;
        this.ind = this.seamInd(ti, before ? X.start : end(X));
        return out(ti, start, null);
      }
    }
    // touching a neighbour on that lane is fine; only a real overlap steps elsewhere
    if (t && t.kind === kind) start = this.landAt(held, p.dur, t.id, new Set());
    const pl = this.placement(p, Math.max(0, ti), start);
    if (!pl.track) {
      this.ind = { line: this.trackY(pl.at) };
      return out(pl.at, start, pl.at);
    }
    const i = this.edit.tracks.findIndex((x) => x.id === pl.track);
    this.ind = { boxes: [this.landing(i, start, p.dur)] };
    if (pic && i >= 0) this.ind.dot = this.dotAt(i, start);
    return out(i, start, null);
  }
  clearGhost() {
    this.ind = null;
    this.snapLine = null;
    this.dirty();
  }
  /** Where on the main line a drop at x goes in: the nearer seam of the shot under it, or the end (held clips left out). */
  private seamAt(x: number, skip: Set<string>) {
    const at = this.T(x);
    const ms = this.edit.clips.filter((c) => c.track === this.main && !skip.has(c.id)).sort((a, b) => a.start - b.start);
    const X = ms.find((c) => at >= c.start && at < end(c));
    if (X) return at < X.start + X.dur / 2 ? X.start : end(X);
    if (!ms.length) return 0;
    return at < ms[0].start ? ms[0].start : end(ms.find((c, i) => !ms[i + 1] || ms[i + 1].start > at)!);
  }
  /** The main line's clips where the timeline draws them (canvas px): the board's edit mode flies its cards there (src/EditMode.tsx). */
  mainBoxes() {
    return this.edit.clips.filter((c) => c.track === this.main).map((c) => ({ c, ...this.boxOf(c) }));
  }
  /** A clip's rectangle on screen, as it sits. */
  private boxOf(c: Clip) {
    const i = this.edit.tracks.findIndex((t) => t.id === c.track);
    return this.landing(i, c.start, c.dur);
  }
  /** Where a clip of this length would sit on lane i from start. */
  private landing(i: number, start: number, dur: number) {
    const t = this.edit.tracks[i];
    const b = t ? this.box(t, this.trackY(i), this.rowH(t)) : { y: this.trackY(i), h: 39 };
    return { x: this.X(start), y: b.y, w: Math.max(2, dur * this.pps), h: b.h };
  }
  /** The white seam line on lane i at time t: where held clips go in. */
  private seamInd(i: number, t: number): Ind {
    const tr = this.edit.tracks[i];
    if (!tr) return null;
    const b = this.box(tr, this.trackY(i), this.rowH(tr));
    return { seam: { x: this.X(t), y: b.y - 2, h: b.h + 4 } };
  }
  /** A picture landing on a layer at start hangs on the main-line shot there: the x of its attach dot (null: none). */
  private dotAt(i: number, start: number) {
    const t = this.edit.tracks[i];
    if (!t || t.kind !== "video" || t.id === this.main) return undefined;
    return this.edit.clips.some((c) => c.track === this.main && c.start <= start + 1e-3 && end(c) > start) ? this.X(start) : undefined;
  }

  // ---------- snapping ----------
  /** Points on the timeline clips like to land on: the playhead, every clip edge, the film's cuts and hits. */
  events() {
    const key = `${this.rev}:${this.mv}:${this.beatSense}`;
    if (this.evCache?.key !== key) this.evCache = { key, list: this.buildEvents() };
    return this.evCache.list;
  }
  /** The song parts of the music under the cut (the first film with a beat that plays straight), on the timeline. */
  private partsCache: { key: string; list: { start: number; end: number; label: string; i: number }[] } | null = null;
  parts() {
    const key = `${this.rev}:${this.mv}`;
    if (this.partsCache?.key !== key) this.partsCache = { key, list: this.findParts() };
    return this.partsCache.list;
  }
  private findParts() {
    for (const c of this.runs()) {
      const b = breakdown(c.film).manifest?.beats;
      if (!b?.parts?.length || !(c.stem === "drums" || c.stem === "other" || c.stem === "mix")) continue;
      return b.parts
        .map((p, i) => ({ start: c.start + Math.max(p.start, c.in) - c.in, end: c.start + Math.min(p.end, c.in + c.dur) - c.in, label: p.label, i }))
        .filter((p) => p.end > p.start + 0.05);
    }
    return [];
  }
  /**
   * The beat and cuts-and-hits strip shows only when the cut has music: a sound clip from a music stem (drums, bass,
   * music and effects), or a sound track or clip named as music (Music, Song, Bed, Beat). A film's own sound is not
   * music, even when a beat was found in it.
   */
  private musicCache: { key: string; on: boolean } | null = null;
  hasMusic() {
    const key = `${this.rev}:${this.mv}:${this.edit.clips.length}:${this.edit.tracks.length}`;
    if (this.musicCache?.key !== key) {
      const named = (s?: string) => !!s && /\b(music|song|songs|bed|beat|beats|soundtrack)\b/i.test(s);
      const on =
        this.edit.tracks.some((t) => t.kind === "audio" && (named(t.name) || t.stem === "music") && this.edit.clips.some((c) => c.track === t.id)) ||
        this.edit.clips.some((c) => c.kind === "audio" && (c.stem === "other" || c.stem === "drums" || c.stem === "bass" || c.stem === "music" || named(c.name)));
      this.musicCache = { key, on };
    }
    return this.musicCache.on;
  }
  /** Height of the beat strip under the ruler: none until you turn it on, and none without music. */
  get evH() {
    return this.showBeat && this.hasMusic() ? EVENTS : 0;
  }
  /** 1 Fewer (every other bar) .. 4 More (beats and half beats). The default follows the tempo: fast music shows every other bar, else the bars. */
  get beatSense(): number {
    const v = this.edit.beatSense;
    if (v != null) return clamp(Math.round(v), 1, 4);
    return this.bpm() >= 140 ? 1 : 2;
  }
  setBeatSense(v: number) {
    this.edit.beatSense = clamp(Math.round(v), 1, 4);
    this.host.save(this.edit);
    this.dirty();
  }
  setBeat(on: boolean) {
    this.showBeat = on;
    localStorage.setItem("studio-beat", on ? "on" : "off");
    this.clampView();
    this.dirty();
  }
  get top() {
    return RULER + this.evH;
  }
  bpm() {
    for (const c of this.edit.clips) {
      const b = breakdown(c.film).manifest?.beats;
      if (c.kind === "audio" && b?.bpm) return Math.round(b.bpm);
    }
    return 0;
  }
  /** Bumped when a breakdown arrives, so cached cuts and hits are rebuilt. */
  mv = 0;
  private buildEvents() {
    const out: { t: number; kind: "cut" | "hit" | "beat"; stem?: string; s: number }[] = [];
    // the beat, from the music under the cut: every stretch of a film's sound that plays straight, its beats in place
    const seen = new Set<string>();
    for (const c of this.runs()) {
      if (this.track(c.track)?.mute) continue;
      const b = breakdown(c.film).manifest?.beats;
      if (!b?.t?.length || !(c.stem === "drums" || c.stem === "other" || c.stem === "mix" || c.stem === "bass")) continue;
      const k = `${c.film}@${(c.start - c.in).toFixed(3)}:${c.start.toFixed(3)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const downIdx = b.down?.length ? b.down : b.t.map((_, i) => i).filter((i) => i % 4 === 0);
      const down = new Set(downIdx);
      const bars = new Map<number, number>();
      downIdx.forEach((bi, n) => bars.set(bi, n));
      const sense = this.beatSense;
      const put = (t: number, s: number) => out.push({ t: c.start + t - c.in, kind: "beat", s });
      b.t.forEach((bt, i) => {
        if (bt < c.in || bt > c.in + c.dur) return;
        const isDown = down.has(i);
        if (sense <= 1) return void (isDown && (bars.get(i) ?? 0) % 2 === 0 && put(bt, 1));
        if (sense === 2) return void (isDown && put(bt, 1));
        put(bt, isDown ? 1 : 0.4);
        // More: a half beat between this beat and the next
        const nx = b.t[i + 1];
        if (sense >= 4 && nx != null) {
          const mid = (bt + nx) / 2;
          if (mid >= c.in && mid <= c.in + c.dur) put(mid, 0.2);
        }
      });
    }
    for (const c of this.edit.clips) {
      const tr = this.track(c.track);
      if (c.kind !== "audio") {
        if (c.start > 0.001) out.push({ t: c.start, kind: "cut", s: 1 });
        continue;
      }
      if (tr?.mute) continue;
      const m = breakdown(c.film).manifest;
      for (const h of m?.hits ?? []) {
        const st = h.stem;
        if (c.stem && c.stem !== "mix" && st !== c.stem && !(c.stem === "vocals" && st === "voice")) continue;
        if (h.t < c.in || h.t > c.in + c.dur) continue;
        out.push({ t: c.start + h.t - c.in, kind: "hit", stem: st, s: h.strength ?? 0.6 });
      }
    }
    return out;
  }
  private snapFor(cands: number[], skip: Set<string>, head = true) {
    const targets: number[] = head ? [this.head, 0] : [0];
    for (const c of this.edit.clips) if (!skip.has(c.id)) targets.push(c.start, end(c));
    for (const e of this.events()) if (e.kind !== "beat" || this.evH) targets.push(e.t);
    let best: { d: number; t: number } | null = null;
    const lim = 9 / this.pps;
    for (const a of cands)
      for (const t of targets) {
        const d = t - a;
        if (Math.abs(d) < lim && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, t };
      }
    return best;
  }

  // ---------- pointer ----------
  private local(e: PointerEvent | MouseEvent | WheelEvent) {
    const r = this.host.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  /**
   * What the pointer is on. The clip under the pointer wins (the last drawn when clips overlap), so where two clips
   * touch, the left half of the seam is the left clip's end and the right half the right clip's start. Trim handles
   * sit inside the clip's own edges (a third of it at most, so a short clip keeps a body to grab); just outside a clip,
   * where no other clip is, its nearest edge still answers. Fade knobs answer only on a selected clip.
   */
  private hit(x: number, y: number): { c: Clip; zone: "body" | "l" | "r" | "fi" | "fo" } | null {
    const ti = this.trackAt(y);
    const t = this.edit.tracks[ti];
    if (!t) return null;
    const b = this.box(t, this.trackY(ti), this.rowH(t));
    const cs = this.edit.clips.filter((c) => c.track === t.id);
    if (!cs.length) return null;
    const on = [...cs].reverse().find((c) => x >= this.X(c.start) && x < this.X(end(c)));
    if (on) {
      const x0 = this.X(on.start),
        x1 = this.X(end(on));
      const w = x1 - x0;
      if (this.sel.has(on.id) && w > 30 && b.h >= 24) {
        const ky = b.y + 6;
        const fi = clamp(x0 + (on.fadeIn ?? 0) * this.pps, x0 + 6, x1 - 6),
          fo = clamp(x1 - (on.fadeOut ?? 0) * this.pps, x0 + 6, x1 - 6);
        if (Math.hypot(x - fi, y - ky) <= 6) return { c: on, zone: "fi" };
        if (Math.hypot(x - fo, y - ky) <= 6) return { c: on, zone: "fo" };
      }
      const zw = clamp(w / 3, 3, HANDLE);
      if (x - x0 < zw) return { c: on, zone: "l" };
      if (x1 - x <= zw) return { c: on, zone: "r" };
      return { c: on, zone: "body" };
    }
    let best: { c: Clip; zone: "l" | "r" } | null = null;
    let bd = EDGE;
    for (const c of cs) {
      const x0 = this.X(c.start),
        x1 = this.X(end(c));
      if (x < x0 && x0 - x < bd) (best = { c, zone: "l" }), (bd = x0 - x);
      if (x >= x1 && x - x1 < bd) (best = { c, zone: "r" }), (bd = x - x1);
    }
    return best;
  }
  /** A keyframe diamond on a selected clip (drawn along its bottom edge), under the pointer. */
  private keyHit(x: number, y: number): { c: Clip; t: number } | null {
    if (this.tool !== "select" || this.sel.size !== 1) return null;
    const c = this.clip([...this.sel][0]);
    if (!c?.keys) return null;
    const ti = this.edit.tracks.findIndex((t) => t.id === c.track);
    const tr = this.edit.tracks[ti];
    if (!tr) return null;
    const b = this.box(tr, this.trackY(ti), this.rowH(tr));
    if (b.h < 24 || Math.abs(y - (b.y + b.h - 8)) > 6) return null;
    for (const t of keyTimes(c)) if (Math.abs(this.X(c.start + t) - x) <= 6) return { c, t };
    return null;
  }
  /** A lane's ⋯ button: 24 px, right of its label. */
  private moreAt(t: Track, y: number, h: number) {
    const s = Math.min(24, h - 4);
    return { x: HW - 8 - s, y: y + h / 2 - s / 2, s };
  }
  private headerHit(x: number, y: number) {
    const ti = this.trackAt(y);
    const t = this.edit.tracks[ti];
    if (!t || x >= HW) return null;
    const m = this.moreAt(t, this.trackY(ti), this.rowH(t));
    if (x >= m.x && x < m.x + m.s && y >= m.y && y < m.y + m.s) return { t, b: "more" as const };
    return { t, b: null };
  }
  /**
   * The playhead line can be grabbed anywhere along its height, over clips too: a band a few pixels wide around it
   * wins over the clip under it. Where the playhead sits on a clip's edge (right after a trim, or snapped to a cut)
   * only the line itself (2 px either side) is the playhead and the rest of the band stays that edge's trim handle,
   * so the edge can still be trimmed.
   */
  private onHead(x: number, y: number) {
    if (this.tool !== "select" || x < HW || y < this.top) return false;
    const px = this.X(this.head);
    const d = Math.abs(x - px);
    if (d > 4) return false;
    const h = this.hit(x, y);
    if (h && (h.zone === "l" || h.zone === "r")) {
      const ex = this.X(h.zone === "l" ? h.c.start : end(h.c));
      if (Math.abs(ex - px) <= HANDLE + 2) return d <= 1.5;
    }
    return true;
  }
  private down = (e: PointerEvent) => {
    this.ease = null;
    if (e.button === 1 || (e.button === 0 && e.altKey && e.metaKey)) {
      this.op = { type: "pan", x: e.clientX, t0: this.t0, y: e.clientY, sy: this.sy };
      this.host.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const { x, y } = this.local(e);
    if (x < HW && y >= this.top) {
      const h = this.headerHit(x, y);
      if (h?.b === "more") {
        // the lane's menu: the same one a right-click on its header opens
        e.preventDefault();
        this.host.canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, button: 2 }));
      } else if (h) this.select(this.edit.clips.filter((c) => c.track === h.t.id).map((c) => c.id), e.shiftKey);
      return;
    }
    this.host.canvas.setPointerCapture(e.pointerId);
    if (this.tool === "hand" && x >= HW) {
      this.op = { type: "pan", x: e.clientX, t0: this.t0, y: e.clientY, sy: this.sy };
      return;
    }
    if (this.tool === "range" && x >= HW && y >= this.top) {
      const t = this.snapT(this.T(x));
      this.op = { type: "range", t };
      this.setRange(null);
      return;
    }
    if (y < RULER && x >= HW && this.host.onNote) {
      // a comment's pin: open it
      let best: { id: string; d: number } | null = null;
      for (const n of this.notesShown()) {
        const d = Math.abs(this.X(n.t) - x);
        if (d <= 8 && (!best || d < best.d)) best = { id: n.id, d };
      }
      if (best) {
        this.host.onNote(best.id);
        return;
      }
    }
    if (y < this.top) {
      // the ruler, or the playhead's time pill on it: the playhead follows the pointer
      this.op = { type: "scrub" };
      this.seek(this.snapT(this.T(x)));
      return;
    }
    if (this.onHead(x, y)) {
      // the playhead itself, grabbed over a clip: drag it, nothing gets selected
      this.op = { type: "scrub" };
      return;
    }
    const kh = this.keyHit(x, y);
    if (kh) {
      // a keyframe on the selected clip: drag it along the clip (all settings keyed at that moment move together)
      this.op = { type: "key", before: this.snapshot(), id: kh.c.id, t: kh.t };
      this.seek(kh.c.start + kh.t);
      return;
    }
    const h = this.hit(x, y);
    if (this.tool === "blade" && h) {
      this.change(() => this.split(h.c, this.snapT(this.T(x))));
      return;
    }
    if (!h) {
      if (!e.shiftKey) this.select([]);
      // a gap of the main line (it is not magnetic): picked, so ⌫ closes it
      const ti = this.trackAt(y);
      if (!e.shiftKey && !this.magnetic && this.edit.tracks[ti]?.id === this.main) this.selectGap(this.T(x));
      this.op = { type: "scrub" };
      this.seek(this.snapT(this.T(x)));
      return;
    }
    const before = this.snapshot();
    if (h.zone === "fi" || h.zone === "fo") {
      this.select([h.c.id]);
      this.op = { type: h.zone === "fi" ? "fade-in" : "fade-out", before, id: h.c.id };
      return;
    }
    if (h.zone === "l" || h.zone === "r") {
      if (!this.sel.has(h.c.id)) this.select([h.c.id]);
      // on a magnetic main line a ripple trim; on one that is not, the edge stops at its neighbours like on a layer
      const ripple = this.isMain(h.c) && this.magnetic;
      const tied = this.isMain(h.c) ? this.edit.clips.filter((k) => linked(k, h.c)).map((k) => ({ ...k })) : [];
      this.op = { type: h.zone === "l" ? "trim-l" : "trim-r", before, id: h.c.id, orig: { ...h.c }, tied, ripple, vt0: this.t0 };
      this.seek(h.zone === "l" ? h.c.start : Math.max(h.c.start, end(h.c) - 1 / FPS));
      return;
    }
    if (e.shiftKey || e.metaKey) this.select([h.c.id], true);
    else if (!this.sel.has(h.c.id)) this.select([h.c.id]);
    if (!this.sel.has(h.c.id)) return;
    let prim = h.c;
    let copied = false;
    if (e.altKey) {
      // ⌥-drag: move a copy, leave the original
      const map = new Map<string, string>();
      const copies = [...this.sel].map(this.clip).filter((c): c is Clip => !!c).map((c) => {
        const n = { ...JSON.parse(JSON.stringify(c)), id: uid() } as Clip;
        map.set(c.id, n.id);
        return n;
      });
      this.edit.clips.push(...copies);
      this.sel = new Set(copies.map((c) => c.id));
      prim = this.clip(map.get(h.c.id)!) ?? prim;
      copied = true;
    }
    const ids = [...this.sel];
    // what is attached to a main-line clip moves with it (Linked sound on); sound picked together with its own shot always does
    const follow = new Set<string>();
    const picked = new Set<string>();
    for (const id of ids) {
      const c = this.clip(id)!;
      if (c.kind === "audio" && c.attach && this.sel.has(c.attach) && this.isMain(this.clip(c.attach)!)) picked.add(id);
    }
    for (const id of picked) follow.add(id);
    if (this.link) for (const id of ids) if (this.isMain(this.clip(id)!)) for (const k of this.edit.clips) if (k.attach === id && !this.sel.has(k.id)) follow.add(k.id);
    // primary clip first, for snapping
    const own = ids.filter((id) => !follow.has(id) && id !== prim.id);
    const all = [prim.id, ...own, ...follow];
    const topOf = (c: Clip) => {
      const i = this.edit.tracks.findIndex((t) => t.id === c.track);
      const t = this.edit.tracks[i];
      return t ? this.box(t, this.trackY(i), this.rowH(t)).y : 0;
    };
    const pTop = topOf(prim);
    this.op = {
      type: "move",
      before,
      grabT: this.T(x),
      grabX: x,
      grabY: y,
      grabDy: y - pTop,
      ids: all,
      follow,
      picked,
      orig: new Map(all.map((id) => [id, { start: this.clip(id)!.start, track: this.clip(id)!.track }])),
      rel: new Map(all.map((id) => [id, topOf(this.clip(id)!) - pTop])),
      ti0: this.trackAt(y),
      moved: false,
      copied,
      dt: 0,
      y,
      drop: null,
    };
  };
  private snapT(t: number) {
    if (!this.snap) return qf(t);
    const s = this.snapFor([t], new Set());
    this.snapLine = s?.t ?? null;
    return qf(s ? t + s.d : t);
  }
  /** The clips held in a drag, not what rides along with them. */
  private held(op: MoveOp) {
    return op.ids.filter((id) => !op.follow.has(id)).map((id) => this.clip(id)!).filter(Boolean);
  }
  /**
   * Where held clips would land with the pointer at (x, y). The rules, the same for a piece from the library:
   * a lane's edge strip makes a new lane there; the main line takes pictures in at the nearer seam of the shot under
   * the pointer (or at its end); on another lane of their kind they land beside the clip under the pointer, else
   * where they are held (snapped). Anywhere else nothing changes.
   */
  private target(op: MoveOp, x: number, y: number, snap: boolean): Drop {
    const own = this.held(op);
    if (!own.length || x < HW || y < this.top - 4) return null;
    const prim = own[0];
    const o = op.orig.get(prim.id)!;
    const kinds = new Set(own.map((c) => (c.kind === "audio" ? "audio" : "video")));
    const kind = kinds.size === 1 ? [...kinds][0] : null;
    const minStart = Math.min(...op.ids.map((id) => op.orig.get(id)!.start));
    // where they are held, snapped: their start and end (and a sound's loudest moment) onto edges, cuts and hits
    let dt = op.dt;
    this.snapLine = null;
    if (snap) {
      const st = o.start + op.dt;
      const cands = [st, st + prim.dur];
      if (prim.kind === "audio") {
        const pk = loudest(prim.film, prim.stem, prim.in, prim.in + prim.dur);
        if (pk != null) cands.push(st + pk - prim.in);
      }
      const s = this.snapFor(cands, new Set(op.ids));
      if (s) {
        dt += s.d;
        this.snapLine = s.t;
      }
    }
    dt = Math.max(dt, -minStart);
    if (kind) {
      const at = this.edgeAt(y, kind);
      if (at != null) return { kind: "lane", at, dt };
    }
    const ti = this.trackAt(y);
    const t = this.edit.tracks[ti];
    if (!t) return null;
    if (t.id === this.main && kind === "video") {
      // not magnetic: they land where they are held when that stretch of the main line is free (a gap with room)
      if (!this.magnetic && own.every((c) => this.fitsMain(op.orig.get(c.id)!.start + dt, c.dur, new Set(op.ids)))) return { kind: "free", dt, track: ti };
      this.snapLine = null;
      return { kind: "main", seam: this.seamAt(x, new Set(op.ids)), track: ti };
    }
    // a lane move: every held clip by the same number of lanes, only onto lanes of its kind
    const pi = this.edit.tracks.findIndex((x) => x.id === o.track);
    const dTi = ti - pi;
    for (const c of own) {
      const i = this.edit.tracks.findIndex((x) => x.id === op.orig.get(c.id)!.track);
      const to = this.edit.tracks[i + dTi];
      if (!to || (to.kind === "video") !== (c.kind !== "audio")) return null;
    }
    // over a clip there: beside it, on the side of its middle the pointer is
    const at = this.T(x);
    const X = this.edit.clips.find((c) => c.track === t.id && !op.ids.includes(c.id) && at >= c.start && at < end(c));
    if (X) {
      const before = at < X.start + X.dur / 2;
      const s = Math.max(0, before ? X.start - prim.dur : end(X));
      this.snapLine = null;
      return { kind: "move", dTi, dt: Math.max(s - o.start, -minStart), track: ti, seam: before ? X.start : end(X) };
    }
    return { kind: "move", dTi, dt, track: ti };
  }
  /** Is the main line free from start for dur (the clips in skip left out)? Never before 0. */
  fitsMain(start: number, dur: number, skip = new Set<string>()) {
    if (start < -1e-4) return false;
    const a = start + 1e-3,
      b = start + dur - 1e-3;
    return !this.edit.clips.some((o) => o.track === this.main && !skip.has(o.id) && o.start < b && end(o) > a);
  }
  /** The drop preview for a held drag: the same marks a library piece shows. */
  private moveInd(op: MoveOp): Ind {
    const d = op.drop;
    if (!d) return null;
    if (d.kind === "lane") return { line: this.trackY(d.at) };
    if (d.kind === "main") return this.seamInd(d.track, d.seam);
    if (d.kind === "free") return { boxes: this.held(op).map((c) => this.landing(d.track, op.orig.get(c.id)!.start + d.dt, c.dur)) };
    if (d.seam != null) {
      const ind = this.seamInd(d.track, d.seam);
      const prim = this.held(op)[0];
      if (ind && prim) ind.dot = this.dotAt(d.track, op.orig.get(prim.id)!.start + d.dt);
      return ind;
    }
    // a free landing: an outline where each held clip goes
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    let dot: number | undefined;
    for (const c of this.held(op)) {
      const i = this.edit.tracks.findIndex((x) => x.id === op.orig.get(c.id)!.track) + d.dTi;
      const s = op.orig.get(c.id)!.start + d.dt;
      boxes.push(this.landing(i, s, c.dur));
      if (c === this.held(op)[0]) dot = this.dotAt(i, s);
    }
    return { boxes, dot };
  }
  private move = (e: PointerEvent) => {
    const { x, y } = this.local(e);
    this.hoverX = x >= HW ? x : null;
    this.hoverTrack = x < HW ? (this.edit.tracks[this.trackAt(y)]?.id ?? null) : null;
    const op = this.op;
    if (!op) {
      this.hoverHead = this.onHead(x, y);
      const h = x >= HW && y >= this.top && this.tool !== "blade" && !this.hoverHead ? this.hit(x, y) : null;
      this.hoverHit = h ? { id: h.c.id, zone: h.zone } : null;
      this.hoverMore = x < HW && this.headerHit(x, y)?.b === "more" ? this.hoverTrack : null;
      this.cursor(x, y);
      this.dirty();
      return;
    }
    this.hoverHit = null;
    if (op.type === "pan") {
      this.t0 = op.t0 - (e.clientX - op.x) / this.pps;
      this.sy = op.sy - (e.clientY - op.y);
      this.clampView();
      this.dirty();
      return;
    }
    if (op.type === "key") {
      const c = this.clip(op.id);
      if (!c) return;
      const nt = clamp(qf(this.T(x)) - c.start, 0, c.dur);
      if (Math.abs(nt - op.t) > 1e-4 && !keyTimes(c).some((k) => Math.abs(k - nt) < 1e-3)) {
        moveKeys(c, op.t, nt);
        op.t = nt;
        this.label = `Moved a keyframe on ${c.name}`;
        this.host.onChange("sel");
      }
      this.seek(c.start + op.t);
      this.dirty();
      return;
    }
    if (op.type === "scrub") {
      this.seek(this.snapT(this.T(x)));
      this.autoScroll(x);
      return;
    }
    if (op.type === "range") {
      const t = this.snapT(this.T(x));
      this.setRange(Math.abs(t - op.t) * this.pps > 3 ? [Math.min(t, op.t), Math.max(t, op.t)] : null);
      this.autoScroll(x);
      return;
    }
    if (op.type === "move") {
      // the held clips follow the pointer 1:1 and nothing else moves; only the drop preview says where they would land
      if (!op.moved && Math.hypot(x - op.grabX, y - op.grabY) > 3) op.moved = true;
      if (!op.moved) return;
      this.autoScroll(x);
      this.dragScroll(y);
      op.dt = this.T(x) - op.grabT;
      op.y = y;
      op.drop = this.target(op, x, y, this.snap && !e.metaKey);
      this.ind = this.moveInd(op);
      // over the board (edit mode): a ghost follows the pointer out there
      if (this.host.onDragOver) {
        const above = e.clientY < this.host.canvas.getBoundingClientRect().top - 12;
        this.host.onDragOver(above ? op.ids.map((id) => this.clip(id)).filter((c): c is Clip => !!c) : null, { x: e.clientX, y: e.clientY });
      }
      if (this.host.canvas.style.cursor !== "default") this.host.canvas.style.cursor = "default";
      this.dirty();
      return;
    }
    const c = this.clip(op.id);
    if (!c) return;
    if (op.type === "trim-l" || op.type === "trim-r") {
      this.trim(op, c, x);
    } else if (op.type === "fade-in") {
      c.fadeIn = clamp(qf(this.T(x) - c.start), 0, c.dur - (c.fadeOut ?? 0));
    } else if (op.type === "fade-out") {
      c.fadeOut = clamp(qf(end(c) - this.T(x)), 0, c.dur - (c.fadeIn ?? 0));
    }
    this.rev++;
    this.host.onChange("sel");
    this.dirty();
  };
  /** The top a clip is drawn at in its lane now. */
  private topOf(c: Clip) {
    const i = this.edit.tracks.findIndex((t) => t.id === c.track);
    const t = this.edit.tracks[i];
    return t ? this.box(t, this.trackY(i), this.rowH(t)).y : 0;
  }
  /**
   * Main-line shots that went onto a layer: they hang on the shot now under them and the main line closes up behind
   * them. Their own sound comes along onto lanes of its own with Linked sound on (or when it was picked with them);
   * with it off, B-roll is picture only and that sound leaves the cut.
   */
  private offMain(op: MoveOp, left: Clip[]) {
    if (!left.length) return;
    const ids = new Set(left.map((c) => c.id));
    const riders = this.edit.clips.filter((k) => k.attach && ids.has(k.attach) && !ids.has(k.id));
    const carry = riders.filter((k) => op.follow.has(k.id));
    // a shot's own sound: its span exactly, as it was on the main line
    const own = (k: Clip) => {
      const o = op.orig.get(k.attach!);
      const c = this.clip(k.attach!);
      return !!o && !!c && k.kind === "audio" && Math.abs(k.start - o.start) < 2e-3 && Math.abs(k.dur - c.dur) < 2e-3;
    };
    const gone = new Set(riders.filter((k) => !op.follow.has(k.id) && own(k)).map((k) => k.id));
    if (gone.size) this.edit.clips = this.edit.clips.filter((k) => !gone.has(k.id));
    // anything else that hung on them (free hand) stays where it is, on the main line as it closes up
    const stay = riders.filter((k) => !gone.has(k.id) && !op.follow.has(k.id)).map((k) => k.id);
    for (const id of stay) delete this.clip(id)!.attach;
    // what rides along keeps its place against its shot
    const ride = carry.map((k) => ({ k, on: this.clip(k.attach!)!, off: k.start - this.clip(k.attach!)!.start }));
    for (const r of ride) delete r.k.attach;
    // let go over another shot: they hang on it and move with it when the main line closes up; let go over the gap
    // they leave (or past the end), they stay at that moment of the closed-up film
    const loose: string[] = [];
    for (const c of left) {
      const host = this.edit.clips.find((x) => x.track === this.main && !ids.has(x.id) && x.start <= c.start + 1e-3 && end(x) > c.start + 1e-3);
      if (host) c.attach = host.id;
      else (delete c.attach, loose.push(c.id));
    }
    pack(this.edit);
    reattach(this.edit, [...loose, ...stay]);
    for (const r of ride) {
      r.k.start = Math.max(0, r.on.start + r.off);
      if (r.on.attach) r.k.attach = r.on.attach;
    }
    // the carried sound goes to lanes of its own, never over the sound already there
    this.unstack(carry.map((k) => k.id));
  }
  private up = (e?: PointerEvent) => {
    const op = this.op;
    this.op = null;
    this.ind = null;
    this.snapLine = null;
    // let go over the board (edit mode): the board takes a copy, the clips go back where they were
    if (op?.type === "move") this.host.onDragOver?.(null, { x: 0, y: 0 });
    const out = op?.type === "move" && op.moved && e && this.host.onDragOut && e.clientY < this.host.canvas.getBoundingClientRect().top - 12;
    if (out && op?.type === "move" && this.host.onDragOut!(op.ids.map((id) => this.clip(id)).filter((c): c is Clip => !!c), { x: e!.clientX, y: e!.clientY }, !!e!.altKey)) {
      this.edit = JSON.parse(op.before);
      this.sel = new Set([...this.sel].filter((id) => this.clip(id)));
      this.rev++;
      this.host.onChange("edit");
      // a move (no ⌥): they leave the cut, one undo step (the board's copy is linked to it, Studio.tsx)
      if (!e!.altKey) {
        const ids = op.ids.filter((id) => this.clip(id));
        if (ids.length) {
          this.remove(ids);
          this.label = "";
        }
      }
    } else if (op?.type === "move") {
      this.drop(op);
      // a click on a clip (no drag): it is selected and the playhead goes where you clicked
      if (!op.moved && !op.copied && !(e && (e.shiftKey || e.metaKey))) this.seek(this.snapT(op.grabT));
      this.snapLine = null;
    }
    if ((op?.type === "trim-l" || op?.type === "trim-r") && this.clip(op.id)) {
      const c = this.clip(op.id)!;
      if (Math.abs(c.dur - op.orig.dur) > 1e-4 || Math.abs(c.in - op.orig.in) > 1e-4) this.label = `Trimmed ${c.name}`;
    }
    if (op && op.type !== "move" && "before" in op) this.commit(op.before);
    if (op?.type === "trim-l" && op.ripple) {
      // the view already scrolled with the trim; only where that went past the film's start (the first shot) or end
      // does it glide back into bounds
      const t = this.t0;
      this.clampView();
      const to = this.t0;
      this.t0 = t;
      if (Math.abs(to - t) * this.pps > 0.5) this.ease = to;
    }
    if (e) {
      const p = this.local(e);
      this.cursor(p.x, p.y);
    }
    this.dirty();
  };
  /** Let go of held clips: they land by the drop rules, and everything that moved glides to its place. */
  private drop(op: MoveOp) {
    const d = op.moved ? op.drop : null;
    if (!d) {
      if (op.copied) {
        // a ⌥-drag let go nowhere: no copy
        this.edit = JSON.parse(op.before);
        this.sel = new Set([...this.sel].filter((id) => this.clip(id)));
        this.host.onChange("sel");
      }
      else if (op.moved) this.glideBack(op);
      return;
    }
    // where everything is drawn now (the held clips at the pointer), so it can glide from there
    const was = new Map<string, { s: number; y: number }>();
    for (const c of this.edit.clips) {
      const held = op.ids.includes(c.id);
      const rides = op.follow.has(c.id);
      was.set(c.id, { s: c.start + (held ? op.dt : 0), y: held && !rides ? op.y - op.grabDy + (op.rel.get(c.id) ?? 0) : this.topOf(c) });
    }
    const lanes0 = new Set(this.edit.tracks.map((t) => t.id));
    const own = this.held(op);
    const wasMain = new Set(own.filter((c) => this.isMain(c)).map((c) => c.id));
    const name = own.length === 1 ? own[0].name : `${own.length} clips`;
    if (d.kind === "main") {
      // in at the seam, in their own order; the main line packs them in
      const sorted = [...own].sort((a, b) => op.orig.get(a.id)!.start - op.orig.get(b.id)!.start);
      sorted.forEach((c, i) => {
        const ns = d.seam - 1e-3 * (sorted.length - i);
        const dd = ns - c.start;
        c.start = ns;
        c.track = this.main!;
        delete c.attach;
        for (const k of this.edit.clips) if (k.attach === c.id && op.follow.has(k.id)) k.start += dd;
      });
      // free hand: what was attached to them stays where it is
      if (!this.link) for (const c of own) for (const k of this.edit.clips) if (k.attach === c.id && !op.ids.includes(k.id)) delete k.attach;
      this.label = `Moved ${name}`;
    } else if (d.kind === "free") {
      // onto a main line that is not magnetic: at the held time, gaps left where they were
      for (const c of own) {
        const ns = this.landAt(op.orig.get(c.id)!.start + d.dt, c.dur, this.main ?? undefined, new Set(op.ids));
        const dd = ns - c.start;
        c.start = ns;
        c.track = this.main!;
        delete c.attach;
        for (const k of this.edit.clips) if (k.attach === c.id && op.follow.has(k.id)) k.start = Math.max(0, k.start + dd);
      }
      if (!this.link) for (const c of own) for (const k of this.edit.clips) if (k.attach === c.id && !op.ids.includes(k.id)) delete k.attach;
      this.label = `Moved ${name}`;
    } else {
      // onto lanes (a new one, or by dTi), at their held time
      let lane: Track | null = null;
      if (d.kind === "lane") {
        const from = this.track(op.orig.get(own[0].id)!.track)!;
        lane = { id: uid(), kind: from.kind, name: from.kind === "video" ? `Layer ${this.edit.tracks.filter((x) => x.kind === "video").length + 1}` : own.length === 1 ? own[0].name : from.name, ...(from.kind === "audio" && from.stem ? { stem: from.stem } : {}) };
        this.edit.main ??= this.main;
        this.edit.tracks.splice(this.insertAt(from.kind, d.at), 0, lane);
      }
      const dTi = d.kind === "move" ? d.dTi : 0;
      const idx = new Map(this.edit.tracks.map((t, i) => [t.id, i]));
      const skip = new Set(op.ids);
      for (const c of own) {
        const o = op.orig.get(c.id)!;
        c.track = lane ? lane.id : this.edit.tracks[idx.get(o.track)! + dTi].id;
        c.start = this.landAt(o.start + d.dt, c.dur, c.track, skip);
      }
      // what rides along moves as far as the clip it hangs on did
      for (const id of op.follow) {
        const k = this.clip(id);
        const on = k?.attach ? this.clip(k.attach) : undefined;
        const o = on && op.orig.get(on.id);
        if (k) k.start = Math.max(0, op.orig.get(id)!.start + (o ? on!.start - o.start : d.dt));
      }
      const left = own.filter((c) => wasMain.has(c.id) && !this.isMain(c));
      if (!this.link) for (const c of own) if (wasMain.has(c.id) && this.isMain(c)) for (const k of this.edit.clips) if (k.attach === c.id && !op.ids.includes(k.id)) delete k.attach;
      this.offMain(op, left);
      const off = own.filter((c) => !this.isMain(c) && !left.includes(c));
      this.unstack(off.map((c) => c.id));
      reattach(this.edit, off.map((c) => c.id));
      this.label = left.length ? `Put ${name} on a layer` : lane ? `Moved ${name} to a new lane` : `Moved ${name}`;
    }
    this.commit(op.before);
    for (const t of this.edit.tracks) if (!lanes0.has(t.id)) this.grow.set(t.id, performance.now());
    this.glideFrom(was);
  }
  /** Everything drawn somewhere else than where it now is glides there (ease-out, GLIDE ms). */
  private glideFrom(was: Map<string, { s: number; y: number }>) {
    const now = performance.now();
    this.slide.clear();
    for (const c of this.edit.clips) {
      const w = was.get(c.id);
      if (!w) continue;
      const dt = w.s - c.start,
        dy = w.y - this.topOf(c);
      if (Math.abs(dt) * this.pps > 0.5 || Math.abs(dy) > 0.5) this.slide.set(c.id, { dt, dy, at: now });
    }
    this.dirty();
  }
  /** Let go where nothing changes: the held clips glide back from the pointer. */
  private glideBack(op: MoveOp) {
    const was = new Map<string, { s: number; y: number }>();
    for (const id of op.ids) {
      const c = this.clip(id);
      if (!c) continue;
      const rides = op.follow.has(id);
      was.set(id, { s: c.start + op.dt, y: rides ? this.topOf(c) : op.y - op.grabDy + (op.rel.get(id) ?? 0) });
    }
    this.glideFrom(was);
  }
  /**
   * Trim a clip from the pointer. The clip shows a window on its whole source, so either edge goes back out as far as
   * the source reaches, however much was cut off before. On the main line it is a ripple trim, the way CapCut and Edits
   * do it, and its own sound trims with it. The dragged edge always follows the pointer: trimming the end, the clips
   * after it close up or make room; trimming the start, the clip's end and everything after it stay where they are on
   * screen and the clips before it slide along with the edge. The film still starts at 0: the main line packs as
   * usual and the view scrolls by the trimmed amount, so nothing jumps, now or when you let go. Elsewhere the edge
   * simply follows the pointer. The viewer shows the frame at the edge.
   */
  private trim(op: { type: "trim-l" | "trim-r"; orig: Clip; tied: Clip[]; ripple: boolean; vt0: number }, c: Clip, x: number) {
    const o = op.orig;
    const sp = speedOf(o);
    const free = c.kind === "still" || c.kind === "text";
    const room = free ? Infinity : o.in / sp; // how far the start can go back out
    const roomEnd = (this.sourceDur(o) - o.in) / sp; // how long the clip can get from its in point
    const min = 1 / FPS;
    const skip = new Set([c.id, ...op.tied.map((k) => k.id)]);
    if (op.ripple) for (const k of this.edit.clips) if (k.track === c.track && k.start >= end(o) - 1e-3) skip.add(k.id);
    // off the main line an edge stops at the clip next to it on its lane: a trim never runs one clip over another
    let lo = -Infinity,
      hi = Infinity;
    if (!op.ripple)
      for (const k of this.edit.clips) {
        if (k.track !== c.track || skip.has(k.id)) continue;
        if (end(k) <= o.start + 1e-3) lo = Math.max(lo, end(k));
        else if (k.start >= end(o) - 1e-3) hi = Math.min(hi, k.start);
      }
    if (op.type === "trim-l") {
      if (op.ripple) {
        // in the model the start stays where it is and what moves is where the clip begins in its source; on screen the
        // view scrolls by as much, so the left edge is what you see move (measured against the view the drag began in)
        const d = clamp(qf(op.vt0 + (x - HW) / this.pps - o.start), -room, o.dur - min);
        this.snapLine = null;
        c.start = o.start;
        c.in = free ? 0 : o.in + d * sp;
        c.dur = o.dur - d;
        this.t0 = op.vt0 - d;
      } else {
        const v = this.snapTrim(this.T(x), skip);
        const ns = clamp(v, Math.max(0, o.start - room, lo), end(o) - min);
        if (ns !== v) this.snapLine = null; // held at a limit: no snap line where the edge is not
        c.start = ns;
        c.in = free ? 0 : o.in + (ns - o.start) * sp;
        c.dur = end(o) - ns;
      }
      // keyframes stay on the moment of the picture they were set on
      if (o.keys) c.keys = Object.fromEntries(Object.entries(o.keys).map(([p, ks]) => [p, ks.map((k) => ({ ...k, t: k.t - (o.dur - c.dur) }))]));
    } else {
      const v = this.snapTrim(this.T(x), skip);
      const ne = clamp(v, o.start + min, Math.min(o.start + roomEnd, hi));
      if (ne !== v) this.snapLine = null;
      c.dur = ne - c.start;
    }
    for (const k0 of op.tied) {
      const k = this.clip(k0.id);
      if (!k) continue;
      k.in = k0.in + (c.in - o.in);
      k.start = c.start;
      k.dur = c.dur;
    }
    if (op.ripple) pack(this.edit);
    this.seek(op.type === "trim-l" ? c.start : Math.max(c.start, end(c) - 1 / FPS));
  }
  /** Snap a trimmed edge: to clip edges, cuts and hits, never to the clip itself, what ripples with it or the playhead that follows it. */
  private snapTrim(t: number, skip: Set<string>) {
    if (!this.snap) return qf(t);
    const s = this.snapFor([t], skip, false);
    this.snapLine = s?.t ?? null;
    return qf(s ? t + s.d : t);
  }
  private cursor(x: number, y: number) {
    const cv = this.host.canvas;
    let c = "default";
    if (this.onHead(x, y)) c = "col-resize";
    else if (y < this.top) c = "default";
    else if (x < HW) c = this.headerHit(x, y)?.b ? "pointer" : "default";
    else if (this.tool === "blade") c = "crosshair";
    else {
      const h = this.hit(x, y);
      c = h && h.zone !== "body" ? "ew-resize" : "default";
    }
    if (cv.style.cursor !== c) cv.style.cursor = c;
    const hh = x < HW && y >= this.top ? this.headerHit(x, y) : null;
    const tip = hh ? (hh.b === "more" ? `${hh.t.name}: mute, solo, rename` : hh.t.name) : x >= HW && y >= this.top && this.coveredAt(x, y) ? "A layer above plays here, so this part of the clip is hidden in the film" : "";
    if (cv.title !== tip) cv.title = tip;
  }
  private autoScroll(x: number) {
    let dx = 0;
    if (x > this.W - 30) dx = (x - this.W + 30) / 3;
    else if (x < HW + 20 && this.t0 > 0) dx = (x - HW - 20) / 3;
    if (dx) {
      this.t0 += dx / this.pps;
      this.clampView();
    }
  }
  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    this.ease = null;
    const { x } = this.local(e);
    if (e.ctrlKey || e.metaKey) this.zoomAt(Math.exp(-e.deltaY * 0.01), Math.max(HW, x));
    else {
      const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
      if (horiz) this.t0 += (e.shiftKey ? e.deltaY : e.deltaX) / this.pps;
      else this.sy += e.deltaY;
      this.clampView();
      this.dirty();
    }
  };
  private dbl = (e: MouseEvent) => {
    const { x, y } = this.local(e);
    if (y < this.top) return this.fit();
    const h = this.hit(x, y);
    if (h) {
      // double-click a clip: the playhead goes to it and the view frames it
      this.seek(h.c.start);
      const np = clamp((this.W - HW - 120) / Math.max(0.05, h.c.dur), 6, 4000);
      this.autoFit = false;
      this.pps = np;
      this.t0 = h.c.start - 60 / np;
      this.clampView();
      this.dirty();
      return;
    }
    // empty lane space (or an empty timeline): make a picture, clip, sound or text card right there
    if (x > HW) this.host.onEmptyDbl?.(Math.max(0, this.T(x)), this.trackAt(y), { x: e.clientX, y: e.clientY });
  };

  // ---------- transport ----------
  now() {
    return this.playing ? this.h0 + (audio().currentTime - this.ctx0) : this.head;
  }
  seek(t: number) {
    this.head = clamp(t, 0, this.length);
    this.noteIn();
    if (this.playing) {
      // one sound restart per frame, however fast the scrub
      this.needRestart = true;
      this.h0 = this.head;
      this.ctx0 = audio().currentTime;
    }
    this.host.onChange("time");
    this.dirty();
  }
  step(frames: number) {
    if (this.playing) this.pause();
    this.seek(qf(this.head + frames / FPS));
  }
  jump(dir: 1 | -1) {
    const pts = [...new Set([0, this.length, ...this.edit.clips.flatMap((c) => [c.start, end(c)])])].sort((a, b) => a - b);
    const t = dir > 0 ? pts.find((p) => p > this.head + 1e-3) : [...pts].reverse().find((p) => p < this.head - 1e-3);
    if (t != null) this.seek(t);
  }
  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }
  play() {
    const a = audio();
    void a.resume();
    if (this.head >= this.length - 0.02) this.head = 0;
    this.playing = true;
    this.restart(this.head);
    this.host.onChange("play");
    this.dirty();
  }
  pause() {
    if (this.playing) this.head = clamp(this.now(), 0, this.length);
    this.playing = false;
    this.kill();
    pauseAll();
    this.host.onChange("play");
    this.dirty();
  }
  private kill() {
    for (const n of this.nodes)
      try {
        n.stop();
      } catch {}
    this.nodes = [];
  }
  private out() {
    const a = audio();
    if (!this.master) {
      // master -> 1/4 -> shaper (straight, or the cut's glue) -> speakers: the shaper sees up to 4x full scale
      this.master = a.createGain();
      const pre = a.createGain();
      pre.gain.value = 0.25;
      this.shaper = a.createWaveShaper();
      this.master.connect(pre).connect(this.shaper).connect(a.destination);
    }
    const glue = JSON.stringify(this.edit.glue ?? false);
    if (this.shaper && this.glued !== glue) {
      this.glued = glue;
      const n = 8193,
        cv = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = ((i / (n - 1)) * 2 - 1) * 4;
        cv[i] = glueAt(this.edit.glue, x);
      }
      this.shaper.curve = cv;
    }
    return this.master;
  }
  private shaper?: WaveShaperNode;
  private glued?: string;
  private restart(at = this.now()) {
    const a = audio();
    this.kill();
    this.head = at;
    this.ctx0 = a.currentTime + 0.06;
    this.h0 = at;
    const solo = this.edit.tracks.some((t) => t.solo && t.kind === "audio");
    for (const c of this.runs()) {
      if (end(c) <= this.h0) continue;
      const t = this.track(c.track);
      if (!t || t.mute || (solo && !t.solo) || c.off) continue;
      const file = soundFile(c.src, c.film, c.stem);
      const buf = bufferNow(file);
      // keyed volume: the keys are the clip's gain (scheduleClip follows them)
      const cg = c.keys?.gain?.length ? 1 : (c.gain ?? 1);
      if (buf) this.scheduleClip(c, buf, (t.gain ?? 1) * cg);
      else
        void loadBuffer(file).then((b) => {
          if (b && this.playing && !this.dead) this.scheduleClip(c, b, (t.gain ?? 1) * cg);
        });
    }
  }
  /**
   * The sound clips as they play: pieces that simply continue each other (a stem cut at every shot and left in order)
   * join into one, so a shot change never clicks.
   */
  private runs() {
    const out: Clip[] = [];
    const byTrack = new Map<string, Clip[]>();
    // a processed copy (noise reduced, reversed: src/studio/fixes.ts) plays in place of its file once it is there
    for (const c0 of this.edit.clips) if (c0.kind === "audio") { const c = playedSound(c0); (byTrack.get(c.track) ?? byTrack.set(c.track, []).get(c.track)!).push(c); }
    for (const cs of byTrack.values()) {
      cs.sort((a, b) => a.start - b.start);
      let cur: Clip | null = null;
      for (const c of cs) {
        if (cur && cur.src === c.src && Math.abs(end(cur) - c.start) < 2e-3 && Math.abs(cur.in + cur.dur - c.in) < 2e-3 && (cur.gain ?? 1) === (c.gain ?? 1) && speedOf(cur) === 1 && speedOf(c) === 1 && !cur.fadeOut && !c.fadeIn && !cur.curve && !c.curve && !cur.keys && !c.keys) {
          cur.dur += c.dur;
          cur.fadeOut = c.fadeOut;
          cur.fadeOutShape = c.fadeOutShape;
        } else {
          if (cur) out.push(cur);
          cur = { ...c };
        }
      }
      if (cur) out.push(cur);
    }
    return out;
  }
  private scheduleClip(c: Clip, buf0: AudioBuffer, gain: number) {
    const a = audio();
    const tl = Math.max(this.now(), this.h0);
    const from = Math.max(c.start, tl);
    if (end(c) - from < 0.005) return;
    // a speed curve or kept pitch: its sound made anew as it plays (electron/warp.mjs, as the export makes it), from its start
    const w = warped(c);
    const buf = w ? warpedBuffer(c, buf0) : buf0;
    const sp = w ? 1 : speedOf(c);
    const offset = w ? from - c.start : c.in + (from - c.start) * sp;
    if (offset >= buf.duration) return;
    const when = this.ctx0 + (from - this.h0);
    const dur = Math.min(end(c) - from, (buf.duration - offset) / sp);
    const src = a.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = sp;
    const g = a.createGain();
    // the clip's level over time, with its curved fades, as one curve
    const n = Math.max(2, Math.ceil(dur * 120));
    const curve = new Float32Array(n);
    const kg = c.keys?.gain?.length ? c.keys.gain : null;
    for (let i = 0; i < n; i++) {
      const u = from - c.start + (i / (n - 1)) * dur;
      curve[i] = gain * this.envAt(c, u) * (kg ? (keyValue(kg, u) ?? 1) : 1);
    }
    const at = Math.max(when, a.currentTime + 0.005);
    try {
      g.gain.setValueCurveAtTime(curve, at, Math.max(0.01, dur - (at - when)));
    } catch {
      g.gain.value = gain;
    }
    src.connect(g).connect(this.out());
    src.start(at, offset + (at - when) * sp, Math.max(0.005, (dur - (at - when)) * sp));
    this.nodes.push(src);
  }
  /** 0..1: how far in a clip's fades the sound (or picture) is at clip-local time u. */
  envAt(c: Clip, u: number) {
    let v = 1;
    const fi = c.fadeIn ?? 0,
      fo = c.fadeOut ?? 0;
    if (fi > 0 && u < fi) v *= SHAPES[(c.fadeInShape ?? "smooth") as Shape][1](clamp(u / fi, 0, 1));
    if (fo > 0 && u > c.dur - fo) v *= SHAPES[(c.fadeOutShape ?? "smooth") as Shape][1](clamp((c.dur - u) / fo, 0, 1));
    return v;
  }

  // ---------- picture ----------
  /** The clip the viewer shows at t: the top visible picture track with a clip there. */
  picAt(t: number) {
    for (const tr of this.edit.tracks) {
      if (tr.kind !== "video" || tr.mute) continue;
      const cs = this.edit.clips.filter((c) => c.track === tr.id && !c.off && c.start <= t + 1e-6 && end(c) > t + 1e-6);
      if (cs.length) return cs[cs.length - 1];
    }
    return null;
  }
  gl: Picture | null = null;
  /** The picture has drawn something real at least once. */
  shown = false;
  private white?: HTMLCanvasElement;
  /** The frame's size in pixels for the viewer (set by the Studio from the stage). */
  frame = { w: 540, h: 960 };
  /** The grade that matches clip c's colour to ref's: both read from their middle frames on spare video elements. */
  async matchTo(c: Clip, ref: Clip) {
    const grab = async (x: Clip) => {
      const file = breakdown(x.film).manifest?.proxy ?? x.src;
      const el = videoFor(file, "match");
      if (el.readyState < 1) await new Promise((r) => el.addEventListener("loadedmetadata", r, { once: true }));
      el.pause();
      el.currentTime = x.in + (x.dur * speedOf(x)) / 2;
      await new Promise((r, j) => {
        el.addEventListener("seeked", r, { once: true });
        setTimeout(() => j(new Error("slow")), 8000);
      });
      return stats(el);
    };
    try {
      const a = await grab(c);
      const b = await grab(ref);
      return matchGrade(a, b);
    } catch {
      this.host.toast("Could not read those shots to match them");
      return null;
    }
  }
  setFrame(w: number, h: number) {
    if (w === this.frame.w && h === this.frame.h) return;
    this.frame = { w, h };
    this.dirty();
  }
  /** The layers the picture shows at t, from the scene plan, each on its own pooled video. */
  private picture(t: number) {
    const gl = this.gl;
    if (!gl) return;
    // every still of the cut is fetched and decoded as soon as the cut is open, not when the playhead reaches it
    if (this.preloaded !== this.edit) {
      this.preloaded = this.edit;
      // (low priority: behind the sprites, waveforms and the film under the playhead)
      for (const c of this.edit.clips) if (c.kind === "still" && c.src) this.stillImg(c.src, "low");
      for (const c of this.edit.clips) if (c.kind === "text" && c.text?.font) void loadFont(c.text.font).then(() => this.dirty());
    }
    const { w, h } = this.frame;
    gl.size(w, h);
    const keep = new Set<HTMLVideoElement>();
    let missing = 0;
    const layers: Layer[] = [];
    for (const s of plan(this.edit, t, this.main)) {
      const c = s.c;
      if (s.white) {
        if (!this.white) {
          this.white = document.createElement("canvas");
          this.white.width = this.white.height = 2;
          const g = this.white.getContext("2d")!;
          g.fillStyle = "#fff";
          g.fillRect(0, 0, 2, 2);
        }
        layers.push({ src: this.white, sw: 2, sh: 2, opacity: s.opacity, key: "white" });
        continue;
      }
      const base = { opacity: s.opacity, grade: c.grade, fx: c.fx, tf: s.tf, ...layerOf(c) };
      if (c.kind === "text") {
        const cv = textCanvas(c.text ?? { value: c.name }, w, h);
        layers.push({ ...base, src: cv, sw: w, sh: h, fit: "contain", key: `text:${c.id}`, ...(c.text?.ink === "invert" ? { blend: "invert" as const } : {}) });
        continue;
      }
      if (c.kind === "still") {
        const im = this.stillImg(c.src);
        if (!im) missing++;
        if (im) layers.push({ ...base, src: im, sw: im.naturalWidth, sh: im.naturalHeight, key: `still:${c.src}` });
        continue;
      }
      // smooth slow motion: its copy with frames in between, at 1x (src/studio/smart.ts)
      const sm = c.alpha ? null : smoothAt(c, s.want);
      // a processed copy (reversed, stabilized...: src/studio/fixes.ts) once it is there
      const fz = sm || c.alpha ? null : fixAt(c, s.want);
      const file = sm ? sm.file : fz ? fz.file : c.alpha ? c.src : breakdown(c.film).manifest?.proxy ?? c.src;
      const el = videoFor(file, s.key);
      keep.add(el);
      const want = Math.min(sm ? sm.t : fz ? fz.t : s.want, (el.duration || 1e9) - 0.02);
      if (this.playing) {
        // a speed curve: the rate of this moment (a drift past 0.15 s seeks)
        el.playbackRate = sm ? 1 : clamp(rateAt(c, t - c.start), 0.07, 16);
        if (el.paused) {
          el.currentTime = want;
          void el.play().catch(() => {});
        } else if (!el.seeking) {
          // a drift past 0.15 s seeks, aimed ahead by what the last seek on this film took: a seek slower than the
          // drift would otherwise chase the sound for ever and the picture would stand still while it plays
          const sk = seekLead.get(el) ?? { lead: 0, t0: 0 };
          const d = el.currentTime - want;
          if (d < -0.15 || d > 0.15 + sk.lead) {
            sk.t0 = performance.now();
            seekLead.set(el, sk);
            el.addEventListener("seeked", () => (sk.lead = Math.min(1.5, ((performance.now() - sk.t0) / 1000) * 1.25 * el.playbackRate)), { once: true });
            el.currentTime = Math.min(want + sk.lead * el.playbackRate, (el.duration || 1e9) - 0.02);
          }
        }
      } else {
        if (!el.paused) el.pause();
        if (!el.seeking && Math.abs(el.currentTime - want) > 0.5 / FPS) el.currentTime = want;
      }
      if (el.readyState >= 2 && el.videoWidth) layers.push({ ...base, src: el, sw: el.videoWidth, sh: el.videoHeight, key: `${s.key}|${file}` });
      else missing++;
    }
    // the next clip on the main line waits, already in place, on the other element: while playing the one about to
    // come, while still the one after the playhead's clip too (so Play, or a step over the cut, shows it at once)
    {
      const main = this.main;
      const cur = this.edit.clips.find((x) => x.track === main && x.start <= t && end(x) > t);
      const ahead = this.playing ? 1.2 : 4;
      const next = cur && this.edit.clips.filter((x) => x.track === main && x.kind === "video" && x.start >= end(cur) - 1e-3 && x.start - t < ahead).sort((a, b) => a.start - b.start)[0];
      if (next) {
        const i = this.edit.clips.filter((x) => x.track === main && x.kind !== "audio" && x.start < next.start - 1e-3).length;
        const ne = videoFor(breakdown(next.film).manifest?.proxy ?? next.src, `${main}:${i % 2}`);
        keep.add(ne);
        if (ne.paused && !ne.seeking && Math.abs(ne.currentTime - next.in) > 0.05) ne.currentTime = next.in;
      }
    }
    pauseExcept(keep);
    // a film still loading: the frame before it stays up instead of black (three seconds at most, then what there is),
    // and who draws round the picture knows it is not there yet (`waiting`: src/EditMode.tsx, src/studio/LoadPill.tsx)
    if (missing) this.missingAt ||= performance.now();
    else this.missingAt = 0;
    if (missing && (!layers.length || performance.now() - this.missingAt < 3000)) {
      if (!this.playing && !this.missingT)
        this.missingT = window.setTimeout(() => {
          this.missingT = 0;
          if (this.missingAt && !this.dead) this.dirty();
        }, 250);
      return;
    }
    gl.draw(layers, t);
    // a real picture is up (not black while the films load): edit mode cross-fades from its stand-in to it
    if (layers.length && !this.shown) {
      this.shown = true;
      this.host.onShown?.();
    }
  }

  /** How long (ms) the picture at the playhead has been waiting for its film; 0 when it is there. */
  get waiting() {
    return this.missingAt ? performance.now() - this.missingAt : 0;
  }
  private missingAt = 0;
  private missingT = 0;

  /** The picture is to be announced again (edit mode put its stand-in still back up): onShown fires on the next real frame. */
  reshow() {
    this.shown = false;
    this.dirty();
  }

  // ---------- drawing ----------
  dirty() {
    if (this.need || this.dead) return;
    this.need = true;
    this.raf = requestAnimationFrame(this.draw);
  }
  private draw = () => {
    this.need = false;
    if (this.dead) return;
    // lanes growing in and clips gliding to their places after a drop
    if (this.grow.size) this.dirty();
    if (this.slide.size) {
      const now = performance.now();
      for (const [id, s] of this.slide) if (now - s.at >= GLIDE) this.slide.delete(id);
      this.dirty();
    }
    if (this.ease != null) {
      const d = this.ease - this.t0;
      if (Math.abs(d) * this.pps < 0.5) {
        this.t0 = this.ease;
        this.ease = null;
      } else {
        this.t0 += d * 0.22;
        this.dirty();
      }
    }
    if (this.playing && this.needRestart) {
      this.needRestart = false;
      this.restart(this.head);
    }
    if (this.playing) {
      const t = this.now();
      if (t >= this.length) {
        if (this.loop) {
          this.restart(0);
        } else {
          this.pause();
          this.head = this.length;
        }
      } else this.head = t;
      this.noteIn();
      this.host.onChange("time");
      // keep the playhead in view
      const x = this.X(this.head);
      if (x > this.W - 40 || x < HW) {
        this.t0 = this.head - 30 / this.pps;
        this.clampView();
      }
    }
    this.picture(this.skimAt() ?? this.head);
    this.paint();
    if (this.playing) this.dirty();
  };
  /** How far a clip is still drawn from its place while it glides there: seconds and pixels. */
  private glide(id: string) {
    const s = this.slide.get(id);
    if (!s) return { dt: 0, dy: 0 };
    const k = 1 - easeOut(clamp((performance.now() - s.at) / GLIDE, 0, 1));
    return { dt: s.dt * k, dy: s.dy * k };
  }
  /** A lane's short label: V1 for the main line and V2, V3 up the picture layers; sound lanes their own short names. */
  private laneLabel(t: Track) {
    if (t.kind !== "video") return t.name;
    const vs = this.edit.tracks.filter((x) => x.kind === "video");
    return `V${vs.length - vs.indexOf(t)}`;
  }
  private paint() {
    const cv = this.host.canvas;
    const g = cv.getContext("2d")!;
    const d = devicePixelRatio || 1;
    const { W, H, c } = this;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = c.bg;
    g.fillRect(0, 0, W, H);
    const op = this.op;
    const mv = op?.type === "move" && op.moved ? op : null;

    // lanes: the main line's empty stretches are hatched (its header cell too); hairlines between lanes
    g.save();
    g.beginPath();
    g.rect(0, this.top, W, H - this.top);
    g.clip();
    const solo = this.edit.tracks.some((t) => t.solo && t.kind === "audio");
    this.edit.tracks.forEach((t, i) => {
      const y = this.trackY(i),
        h = this.rowH(t);
      if (y > H || y + h < this.top) return;
      if (t.id === this.main) {
        g.fillStyle = this.hatch(g) ?? c.raise;
        g.fillRect(0, y, W, h);
      }
      g.fillStyle = c.line;
      g.fillRect(0, y + h - 1, W, 1);
    });
    // downbeats, faint, through every lane (only with the beat strip on)
    for (const ev of this.evH ? this.events() : [])
      if (ev.kind === "beat" && ev.s >= 1) {
        const x = Math.round(this.X(ev.t)) + 0.5;
        if (x < HW || x > W) continue;
        g.fillStyle = c.line2;
        g.fillRect(x, this.top, 1, H - this.top);
      }
    // clips
    g.save();
    g.beginPath();
    g.rect(HW, this.top, W - HW, H - this.top);
    g.clip();
    // a lane holding several stems keeps their tints; otherwise sound is plain white
    const stems = new Map<string, Set<string>>();
    for (const cl of this.edit.clips) if (cl.kind === "audio") (stems.get(cl.track) ?? stems.set(cl.track, new Set()).get(cl.track)!).add(cl.stem ?? "mix");
    const heldIds = new Set(mv ? mv.ids.filter((id) => !mv.follow.has(id)) : []);
    this.edit.tracks.forEach((t, i) => {
      const y = this.trackY(i),
        h = this.rowH(t);
      if (y > H || y + h < this.top) return;
      const dim = t.mute || (solo && t.kind === "audio" && !t.solo);
      const b = this.box(t, y, h);
      const tint = (stems.get(t.id)?.size ?? 0) > 1;
      for (const cl of this.edit.clips) {
        if (cl.track !== t.id || heldIds.has(cl.id) || mv?.follow.has(cl.id)) continue; // held clips are drawn at the pointer, none left behind
        const gl = this.glide(cl.id);
        this.drawClip(g, cl, b.y + gl.dy, b.h, dim, gl.dt, tint);
      }
    });
    // what rides along with the held clips: on its own lanes, as far along as they are held, over the rest
    if (mv)
      for (const id of mv.follow) {
        const cl = this.clip(id);
        const i = cl ? this.edit.tracks.findIndex((t) => t.id === cl.track) : -1;
        if (!cl || i < 0) continue;
        const t = this.edit.tracks[i];
        const b = this.box(t, this.trackY(i), this.rowH(t));
        this.drawClip(g, cl, b.y, b.h, false, mv.dt, (stems.get(t.id)?.size ?? 0) > 1);
      }
    // the main line's gaps: their length in the middle, the picked one outlined
    {
      const mi = this.edit.tracks.findIndex((t) => t.id === this.main);
      const mt = this.edit.tracks[mi];
      if (mt) {
        const b = this.box(mt, this.trackY(mi), this.rowH(mt));
        g.font = "500 10px Inter, system-ui, sans-serif";
        g.textBaseline = "middle";
        for (const gp of gapsOf(this.edit)) {
          const x0 = this.X(gp.a),
            x1 = this.X(gp.b);
          if (x1 < HW || x0 > W) continue;
          const picked = !!this.gap && Math.abs(this.gap.a - gp.a) < 1e-3 && Math.abs(this.gap.b - gp.b) < 1e-3;
          if (picked) {
            rr(g, x0 + 1, b.y + 0.5, x1 - x0 - 2, b.h - 1, 4);
            g.strokeStyle = SEL;
            g.lineWidth = 1;
            g.stroke();
          }
          const label = `${+(gp.b - gp.a).toFixed(1)}s`;
          const lw = g.measureText(label).width;
          if (x1 - x0 < lw + 12) continue;
          g.fillStyle = picked ? c.fg : c.text3;
          g.fillText(label, (x0 + x1) / 2 - lw / 2, b.y + b.h / 2 + 0.5);
        }
      }
    }
    // the marked range
    if (this.range) {
      const a = this.X(this.range[0]),
        z = this.X(this.range[1]);
      g.fillStyle = c.raise2;
      g.fillRect(a, this.top, z - a, H - this.top);
      g.fillStyle = c.text2;
      g.fillRect(Math.round(a), this.top, 1, H - this.top);
      g.fillRect(Math.round(z) - 1, this.top, 1, H - this.top);
    }
    // attach dots: a selected (or held) picture layer shows where it hangs on the main line
    const mi = this.edit.tracks.findIndex((t) => t.id === this.main);
    const mainTop = mi >= 0 ? this.trackY(mi) : null;
    const dot = (x: number) => {
      if (mainTop == null || x < HW - 4) return;
      g.fillStyle = SEL;
      g.beginPath();
      g.arc(x, mainTop + 0.5, 3, 0, Math.PI * 2);
      g.fill();
    };
    if (!mv)
      for (const cl of this.edit.clips)
        if (this.sel.has(cl.id) && cl.attach && cl.kind !== "audio" && !this.isMain(cl) && this.track(cl.track)?.kind === "video") dot(this.X(cl.start + this.glide(cl.id).dt));
    // the held clips, last: at the pointer, solid, no shadow
    if (mv) {
      for (const id of heldIds) {
        const cl = this.clip(id);
        if (!cl) continue;
        const t = this.track(mv.orig.get(id)!.track);
        if (!t) continue;
        const ti = this.edit.tracks.indexOf(t);
        const b = this.box(t, this.trackY(ti), this.rowH(t));
        this.drawClip(g, cl, mv.y - mv.grabDy + (mv.rel.get(id) ?? 0), b.h, false, mv.dt, (stems.get(t.id)?.size ?? 0) > 1);
      }
    }
    // the drop preview: a white line where a new lane goes, a seam where clips go in, a soft outline where they land
    const ind = this.ind;
    if (ind) {
      g.fillStyle = c.fg;
      if (ind.line != null) g.fillRect(HW, Math.round(ind.line) - 1, W - HW, 2);
      if (ind.seam) {
        rr(g, Math.round(ind.seam.x) - 1, ind.seam.y, 2, ind.seam.h, 1);
        g.fill();
      }
      for (const bx of ind.boxes ?? []) {
        rr(g, bx.x, bx.y, bx.w, bx.h, 4);
        g.fillStyle = c.raise;
        g.fill();
        rr(g, bx.x + 0.5, bx.y + 0.5, bx.w - 1, bx.h - 1, 4);
        g.strokeStyle = c.text3;
        g.lineWidth = 1;
        g.stroke();
      }
      if (ind.dot != null) dot(ind.dot);
    }
    g.restore();
    // headers
    g.fillStyle = c.bg;
    g.fillRect(0, this.top, HW, H - this.top);
    this.edit.tracks.forEach((t, i) => {
      const y = this.trackY(i),
        h = this.rowH(t);
      if (y > H || y + h < this.top) return;
      if (t.id === this.main) {
        g.fillStyle = this.hatch(g) ?? c.raise;
        g.fillRect(0, y, HW, h);
      }
      g.fillStyle = c.line;
      g.fillRect(0, y + h - 1, HW, 1);
      if (h < 12) return;
      const on = t.mute || t.solo;
      const m = this.moreAt(t, y, h);
      // picture lanes always show their ⋯ (V1 is short); a sound lane's name gets the room until the pointer is on it
      const more = t.kind === "video" || this.hoverTrack === t.id;
      g.font = "500 10px Inter, system-ui, sans-serif";
      g.textBaseline = "middle";
      g.fillStyle = t.mute ? c.text3 : c.fg;
      g.fillText(ellipsize(g, this.laneLabel(t), (more ? m.x : HW - 4) - 12 - 2, "500 10px Inter, system-ui, sans-serif"), 12, y + h / 2 + 0.5);
      // muted or soloed: a small mark under the label
      if (on && h >= 30) {
        g.fillStyle = c.text3;
        g.font = "500 9px Inter, system-ui, sans-serif";
        g.fillText(t.solo ? "Solo" : t.kind === "video" ? "Hidden" : "Muted", 12, y + h / 2 + 12);
      }
      // the lane menu: ⋯
      if (!more) return;
      if (this.hoverMore === t.id) {
        g.fillStyle = c.raise2;
        rr(g, m.x, m.y, m.s, m.s, 6);
        g.fill();
      }
      g.fillStyle = this.hoverMore === t.id ? c.fg : c.text2;
      for (const k of [-5, 0, 5]) {
        g.beginPath();
        g.arc(m.x + m.s / 2 + k, m.y + m.s / 2, 1.2, 0, Math.PI * 2);
        g.fill();
      }
    });
    g.fillStyle = c.line2;
    g.fillRect(HW - 1, this.top, 1, H - this.top);
    g.restore();

    // ruler + events
    g.fillStyle = c.bg;
    g.fillRect(0, 0, W, this.top);
    g.fillStyle = c.line;
    g.fillRect(0, this.top - 1, W, 1);
    if (this.evH) g.fillRect(HW, RULER - 1, W - HW, 1);
    const fps = this.fps;
    const frames = this.units === "frames";
    // in frames the marks between seconds fall on whole frames that divide the second evenly
    const steps = frames ? [...[1, 2, 3, 4, 5, 6, 8, 10, 12, 15].filter((n) => n < fps && fps % n === 0).map((n) => n / fps), 1, 2, 5, 10, 15, 30, 60, 120, 300, 600] : [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const major = steps.find((s) => s * this.pps >= 110) ?? 600;
    const sub = [10, 5, 4, 2, 1].find((n) => (major / n) * this.pps >= 9) ?? 1;
    const minor = major / sub;
    g.save();
    g.beginPath();
    g.rect(HW, 0, W - HW, this.top);
    g.clip();
    if (this.range) {
      g.fillStyle = c.raise2;
      g.fillRect(this.X(this.range[0]), 0, (this.range[1] - this.range[0]) * this.pps, RULER);
    }
    g.font = "500 10px Inter, system-ui, sans-serif";
    g.textBaseline = "middle";
    // zoomed in so far that frames are more than 6 px apart: a short tick on every frame (seconds or frames alike)
    const fpx = this.pps / fps;
    if (fpx > 6) {
      g.fillStyle = c.line;
      const f0 = Math.max(0, Math.floor(this.T(HW) * fps));
      const f1 = Math.ceil(this.T(W) * fps);
      for (let f = f0; f <= f1; f++) {
        if (f % fps === 0) continue;
        const xx = Math.round(this.X(f / fps)) + 0.5;
        g.fillRect(xx - 0.5, RULER - 5, 1, 3);
      }
    }
    // by count, not by adding: whole frames stay whole frames however far along
    for (let i = Math.floor(this.T(HW) / major); ; i++) {
      const t = i * major;
      if (t >= this.T(W) + major) break;
      if (t < -1e-6) continue;
      const x = Math.round(this.X(t)) + 0.5;
      const label = frames ? this.fmt(t, Math.abs(t * fps - Math.round(t) * fps) > 0.5) : rulerTc(t, major);
      const lw = g.measureText(label).width;
      g.fillStyle = c.text3;
      g.fillText(label, x - lw / 2, RULER / 2);
      // the minor ticks between this label and the next, clear of the labels
      g.fillStyle = c.line;
      for (let k = 1; k < sub; k++) {
        const xx = Math.round(this.X(t + k * minor)) + 0.5;
        if (xx - x < lw / 2 + 4 || this.X(t + major) - xx < 14) continue;
        g.fillRect(xx - 0.5, RULER / 2 - 2, 1, 5);
      }
    }
    // song parts, from the music under the cut, as quiet bands with their names (only with the beat strip on)
    const strip = this.evH > 0;
    for (const pt of strip ? this.parts() : []) {
      const x0 = this.X(pt.start),
        x1 = this.X(pt.end);
      if (x1 < HW || x0 > W) continue;
      g.fillStyle = pt.i % 2 ? c.raise : c.bg;
      g.fillRect(x0, RULER, x1 - x0, EVENTS - 1);
      if (x1 - x0 > 46) {
        g.fillStyle = c.text3;
        g.font = "500 9px Inter, system-ui, sans-serif";
        g.textBaseline = "middle";
        g.fillText(pt.label, Math.max(x0, HW) + 4, RULER + 6);
      }
    }
    // events: cuts as lines, beats as ticks, hits as dots sized by strength
    for (const ev of strip ? this.events() : []) {
      const x = this.X(ev.t);
      if (x < HW - 4 || x > W + 4) continue;
      if (ev.kind === "beat") {
        g.fillStyle = c.text3;
        g.fillRect(Math.round(x), this.top - (ev.s >= 1 ? 9 : 5), 1, ev.s >= 1 ? 8 : 4);
      } else if (ev.kind === "cut") {
        g.fillStyle = c.text3;
        g.fillRect(Math.round(x), RULER + 3, 1, EVENTS - 6);
      } else {
        g.fillStyle = this.stemColor(ev.stem);
        g.globalAlpha = 0.7;
        g.beginPath();
        g.arc(x, RULER + EVENTS / 2, 1.8 + 3 * clamp(ev.s, 0, 1), 0, Math.PI * 2);
        g.fill();
        g.globalAlpha = 1;
      }
    }
    // comments: a pin on the ruler for each, resolved ones faded
    for (const n of this.notesShown()) {
      const x = this.X(n.t);
      if (x < HW - 8 || x > W + 8) continue;
      const big = n.id === this.openNote;
      const r = big ? 5 : 3.5;
      g.globalAlpha = n.done ? 0.35 : 1;
      g.fillStyle = c.fg;
      g.fillRect(Math.round(x) - 0.5, 2 + 2 * r, 1, RULER - 3 - 2 * r);
      g.beginPath();
      g.arc(x, 2 + r, r, 0, Math.PI * 2);
      if (n.by === "claude") {
        g.fillStyle = c.bg;
        g.fill();
        g.lineWidth = 1.2;
        g.strokeStyle = c.fg;
        g.stroke();
      } else g.fill();
      g.globalAlpha = 1;
    }
    g.restore();
    // the playhead's time, on the ruler over the header column: seconds bright, frames quiet
    {
      const full = this.fmt(this.head, true);
      const cut = full.lastIndexOf(":");
      const main = full.slice(0, cut);
      const fr = full.slice(cut);
      g.font = "500 10px Inter, system-ui, sans-serif";
      g.textBaseline = "middle";
      g.fillStyle = c.fg;
      g.fillText(main, 12, RULER / 2);
      g.fillStyle = c.text3;
      g.fillText(fr, 12 + g.measureText(main).width, RULER / 2);
      if (strip) {
        const bpm = this.bpm();
        g.fillText(bpm ? `${bpm} BPM` : "Hits", 12, RULER + EVENTS / 2);
      }
    }

    // snap line, playhead
    g.save();
    g.beginPath();
    g.rect(HW, 0, W - HW, H);
    g.clip();
    if (this.snapLine != null) {
      g.strokeStyle = c.text2;
      g.setLineDash([3, 3]);
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.round(this.X(this.snapLine)) + 0.5, RULER);
      g.lineTo(Math.round(this.X(this.snapLine)) + 0.5, H);
      g.stroke();
      g.setLineDash([]);
    }
    const px = Math.round(this.X(this.head));
    // one white line through every lane, a little bolder while it is grabbed or the pointer is on it
    const bold = this.hoverHead || this.op?.type === "scrub";
    g.fillStyle = c.fg;
    g.fillRect(px - (bold ? 0.5 : 0), RULER / 2, bold ? 2 : 1, H);
    // where a click would put the playhead: a thin yellow line under the pointer (with ⇧S the picture shows it too)
    if (this.hoverX != null && this.hoverX >= HW && !this.playing && (!this.op || this.op.type === "range") && !this.hoverHead) {
      g.fillStyle = SEL;
      g.globalAlpha = 0.85;
      g.fillRect(Math.round(this.hoverX), RULER / 2, 1, H);
      g.globalAlpha = 1;
    }
    g.restore();
    // its time pill, on the ruler
    {
      const label = this.fmt(this.head);
      g.font = "500 10px Inter, system-ui, sans-serif";
      const w = Math.ceil(g.measureText(label).width) + 12;
      if (px >= HW - w / 2 && px <= W + w / 2) {
        const x = clamp(px - w / 2, HW, W - w);
        const y = (RULER - 16) / 2;
        g.fillStyle = c.pill;
        rr(g, x, y, w, 16, 6);
        g.fill();
        g.fillStyle = c.bg;
        g.textBaseline = "middle";
        g.fillText(label, x + 6, y + 8.5);
      }
    }
  }
  /**
   * One clip, its body at (start + dt) on screen, y to y + h: a filmstrip, a still's picture, a waveform or the words,
   * on a quiet body, radius 4. A small chip says what kind of picture it is; the name shows only on a wide clip.
   * Selected: a yellow outline. Its edges trim; nothing is drawn there until the pointer is on one.
   */
  private drawClip(g: CanvasRenderingContext2D, cl: Clip, y: number, h: number, dim: boolean, dt = 0, tint = false) {
    const { c } = this;
    const x0 = this.X(cl.start + dt),
      x1 = this.X(end(cl) + dt);
    if (x1 < HW || x0 > this.W) return;
    const w = Math.max(2, x1 - x0);
    const sel = this.sel.has(cl.id);
    const R = 4;
    g.save();
    g.globalAlpha = dim || cl.off ? 0.38 : 1;
    rr(g, x0, y, w, h, R);
    g.save();
    g.clip();
    // the ground of every clip: the timeline's own colour with a quiet raise over it (so held clips cover what is under them)
    g.fillStyle = c.bg;
    g.fillRect(x0, y, w, h);
    g.fillStyle = sel ? c.raise2 : c.raise;
    g.fillRect(x0, y, w, h);
    const thin = h < 24;
    if (cl.kind === "audio") {
      const col = tint ? this.stemColor(cl.stem) : c.pic;
      // a sound's quiet stretches are a dotted line (a stem is silent for most of many films)
      const spans = this.soundSpans(cl, x0, w);
      const mid = y + h / 2;
      if (spans) {
        const quiet: [number, number][] = [];
        let at = x0;
        for (const [a, b] of spans) {
          if (a - at > 3) quiet.push([at, a]);
          at = Math.max(at, b);
        }
        if (x0 + w - at > 3) quiet.push([at, x0 + w]);
        g.strokeStyle = c.text3;
        g.setLineDash([2, 4]);
        g.lineWidth = 1;
        g.beginPath();
        for (const [a, b] of quiet) {
          g.moveTo(Math.max(a + 2, HW), Math.round(mid) + 0.5);
          g.lineTo(Math.min(b - 2, this.W), Math.round(mid) + 0.5);
        }
        g.stroke();
        g.setLineDash([]);
      }
      this.wave(g, cl, x0, y + 2, w, h - 4, col);
    } else if (cl.kind === "video") {
      this.filmstrip(g, cl, x0, y, w, h);
      if (cl.track === this.main) this.covered(g, cl, x0, y, w, h);
    } else if (cl.kind === "text") {
      g.fillStyle = c.raise2;
      g.fillRect(x0, y, w, h);
      if (w > 34 && !thin) {
        g.fillStyle = c.fg;
        g.textBaseline = "middle";
        g.fillText(ellipsize(g, cl.text?.value ?? cl.name, w - 30, "500 10px Inter, system-ui, sans-serif"), x0 + 24, y + h / 2 + 0.5);
      }
    } else {
      const im = this.stillImg(cl.src);
      if (im) {
        const tw = (im.naturalWidth / im.naturalHeight) * h;
        for (let x = x0; x < x1; x += tw) if (x + tw > HW) g.drawImage(im, x, y, tw, h);
      }
    }
    // fades: the curve, the part outside shaded
    const fi = (cl.fadeIn ?? 0) * this.pps,
      fo = (cl.fadeOut ?? 0) * this.pps;
    if (fi > 1 || fo > 1) {
      g.fillStyle = "rgba(0,0,0,.35)";
      const curve = (from: number, len: number, shape: Shape | undefined, out: boolean) => {
        const f = SHAPES[shape ?? "smooth"][1];
        g.beginPath();
        g.moveTo(from, y);
        for (let i = 0; i <= 24; i++) {
          const u = i / 24;
          const v = out ? f(1 - u) : f(u);
          g.lineTo(from + u * len, y + h - v * h);
        }
        g.lineTo(out ? from + len : from, y);
        g.closePath();
        g.fill();
      };
      if (fi > 1) curve(x0, fi, cl.fadeInShape, false);
      if (fo > 1) curve(x1 - fo, fo, cl.fadeOutShape, true);
    }
    // what kind of picture: a small chip top left; the name beside it only on a wide clip
    if (cl.kind !== "audio" && w >= 26 && h >= 22) {
      const ix = Math.max(x0, HW) + 4;
      if (ix + 18 < x1) {
        g.fillStyle = "rgba(0,0,0,.6)";
        rr(g, ix, y + 4, 16, 16, 4);
        g.fill();
        kindIcon(g, cl.kind, ix + 8, y + 12);
        if (w > 200 && h >= 30 && cl.kind !== "text") {
          g.font = "500 10px Inter, system-ui, sans-serif";
          const label = ellipsize(g, cl.name, Math.min(w - 40, 220), "500 10px Inter, system-ui, sans-serif");
          if (label) {
            const lw = g.measureText(label).width;
            g.fillStyle = "rgba(0,0,0,.5)";
            rr(g, ix + 20, y + 4, lw + 10, 16, 4);
            g.fill();
            g.fillStyle = "#fff";
            g.textBaseline = "middle";
            g.fillText(label, ix + 25, y + 12.5);
          }
        }
      }
    }
    // more than one take in this slot
    if (cl.alts && cl.alts.length > 1 && w > 44 && !thin) {
      const t = `${(cl.pick ?? 0) + 1}/${cl.alts.length}`;
      g.font = "500 10px Inter, system-ui, sans-serif";
      const tw = g.measureText(t).width + 10;
      g.fillStyle = "rgba(0,0,0,.6)";
      rr(g, x1 - tw - 4, y + 4, tw, 16, 4);
      g.fill();
      g.fillStyle = "#fff";
      g.textBaseline = "middle";
      g.fillText(t, x1 - tw + 1, y + 12.5);
    }
    g.restore();
    // outline: selected, yellow with a soft glow and firmer sides (where it trims); attached to a selected main-line
    // clip (Linked sound on), a quiet dashed line, so you see what moves with it
    const op = this.op;
    const act = op && (op.type === "trim-l" || op.type === "trim-r") && op.id === cl.id ? (op.type === "trim-l" ? "l" : "r") : null;
    const hv = !op && this.hoverHit?.id === cl.id ? this.hoverHit.zone : null;
    if (sel) {
      g.save();
      g.strokeStyle = SEL;
      g.shadowColor = SEL;
      g.shadowBlur = 1;
      g.lineWidth = 1;
      rr(g, x0 + 0.5, y + 0.5, w - 1, h - 1, R);
      g.stroke();
      g.restore();
      g.fillStyle = SEL;
      if (w > 10) {
        rr(g, x0, y, act === "l" || hv === "l" ? 4 : 3, h, 2);
        g.fill();
        rr(g, x1 - (act === "r" || hv === "r" ? 4 : 3), y, act === "r" || hv === "r" ? 4 : 3, h, 2);
        g.fill();
      }
    } else {
      const tied = this.link && !!cl.attach && this.sel.has(cl.attach);
      g.strokeStyle = tied ? c.text2 : c.line;
      g.lineWidth = 1;
      if (tied) g.setLineDash([3, 2]);
      rr(g, x0 + 0.5, y + 0.5, w - 1, h - 1, R);
      g.stroke();
      g.setLineDash([]);
      // the edge under the pointer: a bar says it trims
      const e = act ?? (hv === "l" || hv === "r" ? hv : null);
      if (e && w > 6) {
        g.fillStyle = c.fg;
        rr(g, e === "l" ? x0 : x1 - 3, y, 3, h, 1.5);
        g.fill();
      }
    }
    // a dragged edge says how long the clip is now
    if (act) {
      const t = `${cl.dur < 10 ? cl.dur.toFixed(1) : Math.round(cl.dur)}s`;
      g.font = "500 10px Inter, system-ui, sans-serif";
      const tw = Math.ceil(g.measureText(t).width) + 12;
      const tx = clamp(act === "l" ? x0 + 8 : x1 - tw - 8, HW + 2, this.W - tw - 2);
      const tyy = y + h / 2 - 8;
      g.fillStyle = c.pill;
      rr(g, tx, tyy, tw, 16, 6);
      g.fill();
      g.fillStyle = c.bg;
      g.textBaseline = "middle";
      g.fillText(t, tx + 6, tyy + 8.5);
    }
    // keyframes: small diamonds along the bottom of the selected clip, the one under the playhead filled
    if (sel && cl.keys && !thin) {
      for (const kt of keyTimes(cl)) {
        const kx = this.X(cl.start + dt + kt);
        if (kx < x0 - 1 || kx > x1 + 1) continue;
        const on = Math.abs(this.head - cl.start - kt) < 0.5 / FPS;
        const ky = y + h - 8;
        g.beginPath();
        g.moveTo(kx, ky - 4.5);
        g.lineTo(kx + 4.5, ky);
        g.lineTo(kx, ky + 4.5);
        g.lineTo(kx - 4.5, ky);
        g.closePath();
        g.fillStyle = on ? c.fg : c.bg;
        g.fill();
        g.strokeStyle = c.fg;
        g.lineWidth = 1.2;
        g.stroke();
      }
    }
    // a processed copy being made (src/studio/fixes.ts): a small ring top right, filling as it goes
    const fp = cl.clean || cl.reverse ? fixProgress(cl) : null;
    if (fp != null && w > 24 && h > 16) {
      const rx = Math.min(x1, this.W) - 11,
        ry = y + 11;
      g.lineWidth = 2;
      g.strokeStyle = c.bg;
      g.beginPath();
      g.arc(rx, ry, 5.5, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = fp < 0 ? c.text3 : c.fg;
      g.beginPath();
      g.arc(rx, ry, 5.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (fp < 0 ? 1 : Math.max(0.06, fp)));
      g.stroke();
    }
    // fade knobs: only on a selected clip the pointer is on (or one being faded)
    const fading = op && (op.type === "fade-in" || op.type === "fade-out") && op.id === cl.id;
    if (sel && w > 30 && !thin && (fading || (this.hoverHit?.id === cl.id && !op))) {
      for (const hx of [x0 + fi, x1 - fo]) {
        g.fillStyle = c.bg;
        g.beginPath();
        g.arc(clamp(hx, x0 + 6, x1 - 6), y + 6, 3.5, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = c.fg;
        g.lineWidth = 1.5;
        g.stroke();
      }
    }
    // turned off (its eye): hatched over, so it reads as there but not playing
    if (cl.off) {
      g.save();
      rr(g, x0, y, w, h, R);
      g.clip();
      g.globalAlpha = 1;
      g.strokeStyle = c.text3;
      g.lineWidth = 1;
      g.beginPath();
      for (let hx = x0 - h; hx < x0 + w; hx += 7) {
        g.moveTo(hx, y + h);
        g.lineTo(hx + h, y);
      }
      g.stroke();
      g.restore();
    }
    g.restore();
  }
  /** Turn clips off or on (their eye): off hides the picture and mutes the sound, in the viewer and the export. */
  setOff(ids: string[], off: boolean) {
    const cs = ids.map((id) => this.clip(id)).filter((c): c is Clip => !!c);
    if (!cs.length) return;
    this.label = off ? `Turned off ${cs.length === 1 ? cs[0].name : `${cs.length} clips`}` : `Turned on ${cs.length === 1 ? cs[0].name : `${cs.length} clips`}`;
    this.change(() => {
      for (const c of cs) {
        if (off) c.off = true;
        else delete c.off;
      }
    });
    if (this.playing) this.restart();
  }
  /**
   * Where a sound clip has sound, in its source's seconds: its peaks above about -40 dB, gaps shorter than 0.25 s
   * closed and bits shorter than 0.06 s left out. Null while the peaks have not come.
   */
  soundsIn(cl: Clip): [number, number][] | null {
    const wv = waveOf(cl);
    if (!wv) return null;
    const { arr, rate } = wv;
    const gain = cl.gain ?? 1;
    const floor = 255 * 0.01;
    const i0 = Math.max(0, Math.floor(cl.in * rate));
    const i1 = Math.min(arr.length, Math.ceil((cl.in + cl.dur * speedOf(cl)) * rate));
    const runs: [number, number][] = [];
    let open = -1;
    for (let i = i0; i < i1; i++) {
      const on = arr[i] * gain > floor;
      if (on && open < 0) open = i;
      if (!on && open >= 0) runs.push([open, i]), (open = -1);
    }
    if (open >= 0) runs.push([open, i1]);
    const merged: [number, number][] = [];
    for (const r of runs) {
      const last = merged.at(-1);
      if (last && (r[0] - last[1]) / rate < 0.25) last[1] = r[1];
      else merged.push([...r]);
    }
    return merged.filter(([a, b]) => (b - a) / rate >= 0.06).map(([a, b]): [number, number] => [a / rate, b / rate]);
  }
  /** soundsIn as screen x spans of the clip drawn from x0 (null: draw the whole clip). */
  private soundSpans(cl: Clip, x0: number, w: number): [number, number][] | null {
    const spans = this.soundsIn(cl);
    if (!spans) return null;
    const sp = speedOf(cl);
    const toX = (t: number) => x0 + ((t - cl.in) / sp) * this.pps;
    return spans.map(([a, b]): [number, number] => [Math.max(x0, toX(a) - 1), Math.min(x0 + w, toX(b) + 1)]).filter(([a, b]) => b - a >= 1);
  }
  /**
   * Keep only the sounds: each selected sound clip becomes one clip per sound in it (its silent stretches left out),
   * each named after what the breakdown heard there (a door, a whoosh, speech) when it named it. Every sound is then
   * a piece of its own: select it to hear it, drag it, delete what you do not want.
   */
  keepSounds(ids = [...this.sel]) {
    const cs = ids.map(this.clip).filter((c): c is Clip => !!c && c.kind === "audio" && !this.isMain(c));
    if (!cs.length) return this.host.toast("Select a sound clip first");
    const made: string[] = [];
    let waiting = false;
    this.label = cs.length === 1 ? `Kept only the sounds of ${cs[0].name}` : `Kept only the sounds of ${cs.length} clips`;
    this.change(() => {
      for (const c of cs) {
        const spans = this.soundsIn(c);
        if (!spans) {
          waiting = true;
          continue;
        }
        const sp = speedOf(c);
        const len = c.dur * sp;
        const pad = 0.04;
        const parts = spans.map(([a, b]): [number, number] => [Math.max(c.in, a - pad), Math.min(c.in + len, b + pad)]);
        // one sound filling the clip: nothing to take apart
        if (parts.length === 1 && parts[0][1] - parts[0][0] > len - 0.1) {
          made.push(c.id);
          continue;
        }
        // the tagger names effects and music; on the voice it guesses wildly, so voice pieces keep the lane's name
        const sfx = c.stem === "voice" || c.stem === "vocals" ? [] : (breakdown(c.film).manifest?.sfx ?? []);
        const named = (a: number, b: number) => {
          let best: { name: string; o: number } | null = null;
          for (const x of sfx) {
            const o = Math.min(b, x.t + x.d) - Math.max(a, x.t);
            const own = x.stem === c.stem ? 1.5 : 1;
            if (o > 0.05 && (!best || o * own > best.o)) best = { name: x.name, o: o * own };
          }
          return best?.name;
        };
        this.edit.clips = this.edit.clips.filter((k) => k.id !== c.id);
        this.sel.delete(c.id);
        parts.forEach(([a, b], i) => {
          const n: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid() };
          n.in = a;
          n.dur = qf(Math.max(1 / FPS, (b - a) / sp));
          n.start = qf(c.start + (a - c.in) / sp);
          n.fadeIn = 0.01;
          n.fadeOut = 0.02;
          n.name = named(a, b) ?? `${stemName(c.stem)} ${i + 1}`;
          delete n.xin;
          this.edit.clips.push(n);
          made.push(n.id);
        });
      }
    });
    this.sel = new Set(made);
    if (waiting) this.host.toast("The waveform is still loading. Try again in a moment");
    this.host.onChange("sel");
  }
  /**
   * Split into its sounds, by itself: where the film's sound was taken apart (its sound study, manifest.sounds) every
   * sound heard in the clip comes out on a lane of its own under it, at its own time and level, overlaps included, and
   * the clip itself is muted so you hear the parts. A film without one is split where its sound stops and starts.
   */
  splitSounds(ids = [...this.sel]) {
    const cs = ids.map(this.clip).filter((c): c is Clip => !!c && c.kind === "audio");
    if (!cs.length) return this.host.toast("Select a sound clip first");
    const studied = cs.filter((c) => (breakdown(c.film).manifest?.sounds?.length ?? 0) > 0);
    const rest = cs.filter((c) => !studied.includes(c));
    const made: string[] = [];
    if (studied.length) {
      this.label = studied.length === 1 ? `Split ${studied[0].name} into its sounds` : `Split ${studied.length} clips into their sounds`;
      this.change(() => {
        for (const c of studied) {
          const sp = speedOf(c);
          const a = c.in,
            b = c.in + c.dur * sp;
          const inside = (breakdown(c.film).manifest?.sounds ?? []).filter((x) => x.t < b - 0.02 && x.t + x.d > a + 0.02 && x.stem !== c.stem);
          if (!inside.length) continue;
          let at = this.edit.tracks.findIndex((t) => t.id === c.track) + 1;
          for (const x of inside) {
            const t: Track = { id: uid(), kind: "audio", name: x.name, stem: x.stem };
            this.edit.tracks.splice(Math.max(0, at++), 0, t);
            const s0 = Math.max(a, x.t),
              s1 = Math.min(b, x.t + x.d);
            const n: Clip = { id: uid(), track: t.id, kind: "audio", film: c.film, src: x.src, stem: x.stem, in: s0, dur: qf(Math.max(1 / FPS, (s1 - s0) / sp)), start: qf(c.start + (s0 - a) / sp), name: x.name, ...(sp !== 1 ? { speed: c.speed } : {}), ...(c.attach ? { attach: c.attach } : {}) };
            this.edit.clips.push(n);
            made.push(n.id);
          }
          c.gain = 0;
        }
      });
    }
    if (rest.length) return this.keepSounds(rest.map((c) => c.id));
    if (!made.length) return this.host.toast("No separate sounds were found in it");
    this.sel = new Set(made);
    this.host.toast(`${made.length} ${made.length === 1 ? "sound" : "sounds"} on lanes of their own. The clip they came from is muted`);
    this.host.onChange("sel");
  }
  /** A sound lifted out of clip `c` (Isolate this sound): a new clip on a lane of its own just under c's, selected. */
  addIsolated(c: Clip, r: { src: string; rest?: string; pad: number; rate: number; peaks: number[] }, text: string, seed: number) {
    const id = uid();
    this.label = `Isolated ${text}`;
    this.change(() => {
      const at = this.edit.tracks.findIndex((t) => t.id === c.track) + 1;
      const t: Track = { id: uid(), kind: "audio", name: text.charAt(0).toUpperCase() + text.slice(1) };
      this.edit.tracks.splice(Math.max(0, at), 0, t);
      const n: Clip = { ...JSON.parse(JSON.stringify(c)), id, track: t.id, src: r.src, in: r.pad, name: t.name, iso: { text, seed, of: c.iso?.of ?? c.src, at: (c.iso ? c.iso.at + c.in : c.in) - r.pad, rest: r.rest, rate: r.rate, peaks: r.peaks } };
      delete n.xin;
      this.edit.clips.push(n);
    });
    this.sel = new Set([id]);
    this.host.onChange("sel");
  }
  /** Another try at a lifted sound: the clip keeps its place, its sound is the new one (one undo step). */
  replaceIsolated(id: string, r: { src: string; rest?: string; pad: number; rate: number; peaks: number[] }, text: string, seed: number) {
    const c = this.clip(id);
    if (!c?.iso) return;
    this.label = `Isolated ${text} again`;
    this.change(() => {
      const at = c.iso!.at + c.in - r.pad; // where the new file starts in the sound it was lifted from
      c.src = r.src;
      c.in = r.pad;
      c.iso = { ...c.iso!, text, seed, at, rest: r.rest, rate: r.rate, peaks: r.peaks };
    });
  }
  private wave(g: CanvasRenderingContext2D, cl: Clip, x0: number, y: number, w: number, h: number, col: string) {
    const wv = waveOf(cl);
    const arr = wv?.arr;
    const mid = y + h / 2;
    g.fillStyle = col;
    if (!wv || !arr) {
      g.globalAlpha *= 0.5;
      g.fillRect(Math.max(x0, HW), mid - 0.5, w, 1);
      return;
    }
    const gain = Math.min(2.5, cl.gain ?? 1);
    const a = Math.max(x0, HW),
      b = Math.min(x0 + w, this.W);
    const rate = wv.rate;
    for (let x = Math.floor(a); x < b; x += 2) {
      const sp = speedOf(cl);
      const ta = cl.in + ((x - x0) / this.pps) * sp,
        tb = cl.in + ((x + 2 - x0) / this.pps) * sp;
      let m = 0;
      for (let i = Math.floor(ta * rate); i <= Math.floor(tb * rate) && i < arr.length; i++) if (i >= 0 && arr[i] > m) m = arr[i];
      const v = Math.min(1, (m / 255) * gain) * this.envAt(cl, (x - x0) / this.pps);
      if (v < 0.01) continue; // silence: nothing drawn (the dotted line says so)
      const hh = Math.max(0.6, v * h * 0.5);
      g.fillRect(x, mid - hh, 1.4, hh * 2);
    }
  }
  private skelTimer = 0;
  private static calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  /**
   * A clip still loading: the shared shimmer (src/shimmer.css) drawn on the canvas. The band's phase is one clock for
   * every clip, so they all breathe together; it redraws at about 30 fps only while a skeleton is on screen.
   */
  private skeleton(g: CanvasRenderingContext2D, x0: number, y: number, w: number, h: number) {
    const a = Math.max(x0, HW),
      b = Math.min(x0 + w, this.W);
    if (b <= a) return;
    const dark = this.c.fg === "#ffffff";
    g.fillStyle = dark ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.025)";
    g.fillRect(a, y, b - a, h);
    if (Engine.calm) return;
    const vw = b - a;
    const p = (performance.now() % 1600) / 1600;
    const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; // ease in and out, as the CSS band
    const bw = vw * 0.6;
    const cx = a - bw / 2 + e * (vw + bw); // from just left of the clip to just right of it
    const gr = g.createLinearGradient(cx - bw / 2, 0, cx + bw / 2, 0);
    const band = dark ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.05)";
    const none = dark ? "rgba(255,255,255,0)" : "rgba(0,0,0,0)";
    gr.addColorStop(0, none);
    gr.addColorStop(0.5, band);
    gr.addColorStop(1, none);
    g.fillStyle = gr;
    g.fillRect(a, y, vw, h);
    if (!this.skelTimer)
      this.skelTimer = window.setTimeout(() => {
        this.skelTimer = 0;
        this.dirty();
      }, 33);
  }
  private filmstrip(g: CanvasRenderingContext2D, cl: Clip, x0: number, y: number, w: number, h: number) {
    const m = breakdown(cl.film).manifest;
    const sp = m?.sprite;
    const im = spriteOf(m);
    if (!sp || !im) {
      // its pictures are not here yet (round 8, F3): a skeleton with the shared shimmer, the same on every clip
      // whatever its width (a soft band 60% of the clip's visible width crossing it in 1.6 s), no words. Only a film
      // that could not load says so.
      ensureBreakdown(cl.film);
      const failed = breakdown(cl.film).state === "error";
      if (failed) {
        if (w > 60 && h > 22) {
          g.save();
          g.font = "500 11px Inter, system-ui, sans-serif";
          g.fillStyle = this.c.text2;
          g.textBaseline = "middle";
          g.fillText("Could not load this film", x0 + 9, y + h / 2 + (h > 34 ? 6 : 0));
          g.restore();
        }
        return;
      }
      this.skeleton(g, x0, y, w, h);
      return;
    }
    const tw = (sp.tw / sp.th) * h;
    // the tiles sit on the source, not on the clip's edge: where the source's first moment would be drawn is their
    // grid, so trimming either edge uncovers or hides frames under it and the ones that stay never slide
    const spd = speedOf(cl);
    const xs = x0 - (cl.in / spd) * this.pps;
    const a = Math.max(x0, HW) - tw;
    const start = xs + Math.ceil((a - xs) / tw) * tw;
    for (let x = start; x < Math.min(x0 + w, this.W); x += tw) {
      // the source moment under the tile's middle, kept inside the clip (a cut-off tile at either end never shows
      // what was trimmed away: it shows the clip's edge frame)
      const t = cl.in + clamp((x + tw / 2 - x0) / this.pps, 0, Math.max(0, cl.dur - 1 / FPS)) * spd;
      const i = spriteCell(m, t);
      g.drawImage(im, (i % sp.cols) * sp.tw, Math.floor(i / sp.cols) * sp.th, sp.tw, sp.th, x, y, tw, h);
    }
  }
  /**
   * Does this layer clip hide the main line under it? Only a full-frame, opaque picture does: a cut-out (alpha), a
   * picture made smaller (picture in picture), a PNG or WebP still (captions, a logo: see-through) or a text card do not.
   */
  private hides(o: Clip) {
    const small = (t?: { scale?: number }) => (t?.scale ?? 1) < 0.999;
    if (small(o.tf) || small(o.tf2)) return false;
    if (o.kind === "video") return !o.alpha;
    if (o.kind === "still") return /\.(jpe?g|heic)$/i.test(o.src);
    return false;
  }
  /** Where on this main-line clip a layer above hides it (timeline seconds). */
  private hiddenSpans(cl: Clip) {
    const off = new Set(this.edit.tracks.filter((t) => t.kind !== "video" || t.id === this.main || t.mute).map((t) => t.id));
    const a = cl.start,
      b = cl.start + cl.dur;
    const out: [number, number][] = [];
    for (const o of this.edit.clips) {
      if (off.has(o.track) || !this.hides(o)) continue;
      const s = Math.max(a, o.start),
        e = Math.min(b, o.start + o.dur);
      if (e > s) out.push([s, e]);
    }
    return out;
  }
  // where a picture layer plays over a main-line clip, the main line is not what you see: those frames are shaded and
  // a hairline over them says a layer takes over there (hover says so in words)
  private covered(g: CanvasRenderingContext2D, cl: Clip, x0: number, y: number, w: number, h: number) {
    const spans = this.hiddenSpans(cl);
    if (!spans.length) return;
    g.save();
    for (const [s, e] of spans) {
      const xa = Math.max(x0, x0 + (s - cl.start) * this.pps),
        xb = Math.min(x0 + w, x0 + (e - cl.start) * this.pps);
      if (xb <= xa) continue;
      g.fillStyle = "rgba(0,0,0,0.42)";
      g.fillRect(xa, y, xb - xa, h);
      g.fillStyle = "rgba(255,255,255,0.55)";
      g.fillRect(xa, y, xb - xa, 1.5);
    }
    g.restore();
  }
  /** Over the shaded part of a main-line clip: what the shade means. */
  private coveredAt(x: number, y: number) {
    const h = this.hit(x, y);
    if (!h || h.c.track !== this.main || h.c.kind !== "video") return false;
    const t = this.T(x);
    return this.hiddenSpans(h.c).some(([s, e]) => t >= s && t < e);
  }
  private preloaded: unknown = null;
  private stillImg(src: string, prio: "high" | "low" | "auto" = "auto") {
    let im = this.stills.get(src);
    if (!im) {
      const img = new Image();
      im = img;
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.fetchPriority = prio;
      img.src = fileUrl(src);
      void img.decode().then(() => this.dirty(), () => this.dirty());
      this.stills.set(src, img);
    }
    return im.complete && im.naturalWidth ? im : null;
  }
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}
function ellipsize(g: CanvasRenderingContext2D, s: string, max: number, font = "500 11px Inter, system-ui, sans-serif") {
  g.font = font;
  if (max < 10) return "";
  if (g.measureText(s).width <= max) return s;
  let lo = 0,
    hi = s.length;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (g.measureText(s.slice(0, m) + "…").width <= max) lo = m;
    else hi = m - 1;
  }
  return lo ? s.slice(0, lo) + "…" : "";
}
/** A ruler label: 0:02, or 0:02.5 between whole seconds when the marks are closer than a second. */
function rulerTc(t: number, step: number) {
  const s = Math.max(0, t + 1e-6);
  const base = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  const f = s % 1;
  return step < 1 && f > 0.01 ? `${base}.${f.toFixed(step < 0.2 || Math.abs(f * 10 - Math.round(f * 10)) > 0.01 ? 2 : 1).slice(2).replace(/0$/, "")}` : base;
}
/** The small white icon in a picture clip's chip: a frame of film, a picture, or a T for words. */
function kindIcon(g: CanvasRenderingContext2D, kind: Clip["kind"], cx: number, cy: number) {
  g.save();
  g.strokeStyle = "#fff";
  g.fillStyle = "#fff";
  g.lineWidth = 1;
  g.lineCap = "round";
  g.lineJoin = "round";
  if (kind === "text") {
    g.beginPath();
    g.moveTo(cx - 3.5, cy - 3.5);
    g.lineTo(cx + 3.5, cy - 3.5);
    g.moveTo(cx, cy - 3.5);
    g.lineTo(cx, cy + 3.5);
    g.stroke();
  } else if (kind === "still") {
    g.beginPath();
    g.roundRect(cx - 4.5, cy - 4, 9, 8, 1.5);
    g.stroke();
    g.beginPath();
    g.moveTo(cx - 4, cy + 3);
    g.lineTo(cx - 1, cy);
    g.lineTo(cx + 1, cy + 2);
    g.lineTo(cx + 2.5, cy + 0.5);
    g.lineTo(cx + 4, cy + 2);
    g.stroke();
    g.beginPath();
    g.arc(cx + 1.8, cy - 1.6, 0.9, 0, Math.PI * 2);
    g.fill();
  } else {
    g.beginPath();
    g.roundRect(cx - 4.5, cy - 4, 9, 8, 1.5);
    g.stroke();
    g.beginPath();
    g.moveTo(cx - 1.2, cy - 1.8);
    g.lineTo(cx + 1.8, cy);
    g.lineTo(cx - 1.2, cy + 1.8);
    g.closePath();
    g.fill();
  }
  g.restore();
}

/** A warped clip's sound (speed curve, kept pitch), made once per shape and kept for a while. */
const warpCache = new Map<string, AudioBuffer>();
function warpedBuffer(c: Clip, buf: AudioBuffer) {
  const key = JSON.stringify([c.src, c.stem, c.in, c.dur, c.speed, c.curve, !!c.keepPitch, buf.length]);
  const had = warpCache.get(key);
  if (had) return had;
  const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const out = warpSound(chs, buf.sampleRate, c, 0);
  const b = audio().createBuffer(out.length, out[0].length, buf.sampleRate);
  out.forEach((ch, i) => b.copyToChannel(ch as Float32Array<ArrayBuffer>, i));
  if (warpCache.size > 24) warpCache.delete(warpCache.keys().next().value!);
  warpCache.set(key, b);
  return b;
}
