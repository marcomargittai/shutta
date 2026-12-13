/**
 * The Studio timeline: one canvas for the ruler, the events strip, the track headers and the clips, drawn only when
 * something changed (or every frame while playing). Sound plays through Web Audio with curved fades; the picture is
 * the top visible clip, shown by a pooled <video> on the film's low-resolution proxy, kept in sync with the sound clock.
 */
import { audio, breakdown, bufferNow, ensureBreakdown, loadBuffer, loudest, onVideoFrame, pauseExcept, peaksOf, soundFile, waveOf, spriteCell, spriteOf, videoFor, pauseAll } from "./media";
import { loadFont, matchGrade, Picture, stats, textCanvas, tfAt, type Layer } from "./gl";
import { plan } from "./scene";
import { clamp, clipOf, end, FPS, fileUrl, glueAt, linked, speedOf, mainAt, mainOf, pack, qf, reattach, SHAPES, stemName, uid, type Alt, type Clip, type Edit, type Piece, type Shape, type Track, pieceIsPic } from "./model";

export const HW = 172; // track headers
/** " from <film>" for history labels, when the Studio has told us the film's name. */
export const filmNames = new Map<string, string>();
const filmLabel = (f: string) => (filmNames.get(f) ? ` from ${filmNames.get(f)}` : "");
export const RULER = 26;
export const EVENTS = 22;
const EDGE = 7;

type Op =
  | { type: "scrub" }
  | { type: "move"; before: string; grabT: number; ids: string[]; follow: Set<string>; orig: Map<string, { start: number; track: string }>; ti0: number; moved: boolean; newAt?: number | null }
  | { type: "range"; t: number }
  | { type: "trim-l" | "trim-r"; before: string; id: string; orig: Clip }
  | { type: "fade-in" | "fade-out"; before: string; id: string }
  | { type: "pan"; x: number; t0: number; y: number; sy: number };

export type Tool = "select" | "blade" | "range" | "hand";
type Colors = Record<"surface" | "surface2" | "surface3" | "line" | "lineStrong" | "ink" | "inkBody" | "muted" | "faint" | "onInk" | "voice" | "drums" | "bass" | "other" | "pic", string>;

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
  view: "main" | "lanes" = "main";
  /** A marked part of the timeline (I and O, or the range tool): loops, deletes, drags out as one piece. */
  range: [number, number] | null = null;
  snap = true;
  /** The beat strip under the ruler: off until you turn it on (and only offered when the cut has music). */
  showBeat = typeof localStorage !== "undefined" && localStorage.getItem("studio-beat") === "on";
  /** A shot's own sound moves with it (on), or every clip moves on its own (off: free hand). */
  link = true;
  undoS: string[] = [];
  redoS: string[] = [];
  hoverX: number | null = null;
  /** The track whose header the pointer is over: its mute and solo show there (and wherever they are on). */
  hoverTrack: string | null = null;
  dropGhost: { track: number; start: number; dur: number; pic: boolean; newTrack: boolean; name: string; stem?: string } | null = null;
  /**
   * A lane opening where a dragged piece would make a new one: before track `at`, `h` tall now, growing to `to`
   * (0 while it closes). The lanes below slide down to make room, so you see the new lane before you let go.
   */
  gap: { at: number; h: number; to: number; kind: "video" | "audio" } | null = null;
  private evCache: { key: string; list: { t: number; kind: "cut" | "hit" | "beat"; stem?: string; s: number }[] } | null = null;
  private viewT = 0;
  private needRestart = false;
  private op: Op | null = null;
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
    cv.addEventListener("pointerleave", () => {
      this.hoverX = null;
      this.hoverTrack = null;
      this.dirty();
    });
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

  destroy() {
    this.dead = true;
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
  th = (t: Track) => (t.kind === "video" ? (t.id === this.main ? 58 : 44) : this.view === "lanes" ? 50 : 20);
  trackY(i: number) {
    let y = this.top - this.sy;
    for (let k = 0; k < i; k++) y += this.th(this.edit.tracks[k]);
    if (this.gap && i >= this.gap.at) y += this.gap.h;
    return y;
  }
  /** The top of the opening lane. */
  gapY() {
    return this.gap ? this.trackY(this.gap.at) - this.gap.h : 0;
  }
  inGap(y: number) {
    const g = this.gap;
    if (!g || g.to <= 0) return false;
    const a = this.gapY();
    return y >= a - 4 && y < a + Math.max(g.h, 12) + 4;
  }
  trackAt(y: number) {
    let top = this.top - this.sy;
    for (let i = 0; i < this.edit.tracks.length; i++) {
      if (this.gap && i === this.gap.at) top += this.gap.h;
      const h = this.th(this.edit.tracks[i]);
      if (y >= top && y < top + h) return i;
      top += h;
    }
    return y >= top ? this.edit.tracks.length : -1;
  }
  private tracksH() {
    return this.edit.tracks.reduce((a, t) => a + this.th(t), 0) + (this.gap?.h ?? 0);
  }
  /** How tall a new lane of this kind is. */
  laneH(kind: "video" | "audio") {
    return kind === "video" ? 44 : this.view === "lanes" ? 50 : 20;
  }
  /**
   * Over the line between two lanes (or under the last one), where a new lane of this kind may go: its index.
   * That is where letting go makes a new lane.
   */
  edgeAt(y: number, kind: "video" | "audio") {
    const n = this.edit.tracks.length;
    for (let i = 0; i <= n; i++) {
      const ey = this.trackY(i) - (this.gap && i === this.gap.at ? this.gap.h : 0);
      const band = this.view === "lanes" ? 7 : 4;
      const near = i === n ? y >= ey - band && y < ey + 40 : Math.abs(y - ey) <= band;
      if (!near || i === 0) continue;
      if (this.insertAt(kind, i) !== i) continue;
      // never between the main line and its own picture layers' edge for sound, never inside the sound for pictures
      return i;
    }
    return null;
  }
  /** Open (or move, or close with null) the new-lane gap; it eases there over a few frames. */
  openGap(at: number | null, kind: "video" | "audio" = "audio") {
    if (at == null) {
      if (this.gap) this.gap.to = 0;
    } else if (!this.gap || this.gap.at !== at || this.gap.kind !== kind) this.gap = { at, h: 0, to: this.laneH(kind), kind };
    else this.gap.to = this.laneH(kind);
    this.dirty();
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
  private colors() {
    const s = getComputedStyle(document.documentElement);
    const v = (n: string, f: string) => s.getPropertyValue(n).trim() || f;
    this.c = {
      surface: v("--surface", "#fff"),
      surface2: v("--surface-2", "#f4f4f4"),
      surface3: v("--surface-3", "#ebebeb"),
      line: v("--line", "rgba(0,0,0,.09)"),
      lineStrong: v("--line-strong", "rgba(0,0,0,.18)"),
      ink: v("--ink", "#0a0a0a"),
      inkBody: v("--ink-body", "#3a3a3a"),
      muted: v("--ink-muted", "#6b6b6b"),
      faint: v("--ink-faint", "#9a9a9a"),
      onInk: v("--on-ink", "#fff"),
      voice: v("--stem-voice", "#7d8ea3"),
      drums: v("--stem-drums", "#c98a98"),
      bass: v("--stem-bass", "#8fa38a"),
      other: v("--stem-other", "#9a93b0"),
      pic: v("--stem-pic", "#9a9a9a"),
    };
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
      this.pps = clamp(Math.min(this.pps * 4, W / Math.max(1, c.dur * 8)), this.pps, 4000);
      this.t0 = c.start + c.dur / 2 - W / 2 / this.pps;
      this.clampView();
    }
    this.dirty();
    this.host.onChange("sel");
    return true;
  }
  fit() {
    const W = this.W - HW;
    if (W <= 0) return;
    this.pps = (W - 40) / this.length;
    this.t0 = -12 / this.pps;
    this.clampView();
    this.dirty();
    this.host.onChange("view");
  }
  zoomAt(f: number, x = HW + (this.W - HW) / 2) {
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
  change(fn: () => void) {
    const b = this.snapshot();
    fn();
    this.commit(b);
  }
  private changed() {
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
    this.dirty();
  }
  select(ids: string[], add = false) {
    if (!add) this.sel.clear();
    ids.forEach((id) => (add && this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id)));
    this.host.onChange("sel");
    this.dirty();
  }
  remove(ids = [...this.sel]) {
    if (!ids.length) return;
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
  split(c: Clip, t: number) {
    t = qf(t);
    if (t <= c.start + 1 / FPS || t >= end(c) - 1 / FPS) return null;
    const n: Clip = { ...JSON.parse(JSON.stringify(c)), id: uid() };
    const cut = t - c.start;
    n.start = t;
    n.in = c.in + cut * speedOf(c);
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
    const i = at ?? (kind === "video" ? 0 : this.edit.tracks.length);
    return kind === "video" ? Math.min(i, lastPic + 1) : Math.max(i, lastPic + 1);
  }
  addTrack(kind: "video" | "audio", at?: number) {
    const n = this.edit.tracks.filter((t) => t.kind === kind).length + 1;
    const t: Track = { id: uid(), kind, name: kind === "video" ? `Picture ${n}` : `Sound ${n}` };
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
      this.gap = null; // the new lane takes the opening's place at once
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

  /** Where a piece would land, for the drop preview. */
  ghost(p: Piece, x: number, y: number) {
    const pic = pieceIsPic(p);
    const ti = Math.max(0, this.trackAt(y));
    if (p.kind === "move") {
      // a move lands on the picture clip under the pointer
      const t = this.edit.tracks[ti];
      const at = this.T(x);
      const c = t && this.edit.clips.find((k) => k.track === t.id && k.kind !== "audio" && k.start <= at && end(k) > at);
      this.dropGhost = c ? { track: ti, start: c.start, dur: c.dur, pic: true, newTrack: false, name: p.name } : null;
      this.snapLine = null;
      this.dirty();
      return { track: ti, start: c?.start ?? at, dur: c?.dur ?? 0, pic: true, newTrack: false, name: p.name, trackIdx: ti, newAt: null as number | null };
    }
    let start = Math.max(0, this.T(x));
    // snap the drop: its start, or for sound its loudest moment, onto the film's events
    if (this.snap) {
      const pk = !pic ? loudest(p.film, p.stem, p.in, p.in + p.dur) : null;
      const cands = [0, p.dur, ...(pk != null ? [pk - p.in] : [])];
      const s = this.snapFor(cands.map((o) => start + o), new Set());
      if (s) start += s.d;
      this.snapLine = s?.t ?? null;
    }
    start = qf(start);
    const kind = pic ? "video" : "audio";
    // a new lane: over the one already opening, over the line between two lanes, or wherever the piece has no room
    let newAt: number | null = this.inGap(y) && this.gap!.kind === kind ? this.gap!.at : this.edgeAt(y, kind);
    const pl = newAt == null ? this.placement(p, ti, start) : { track: null, at: newAt };
    if (newAt == null && !pl.track) newAt = pl.at;
    if (pl.track && pl.track === this.main) {
      const cuts = [0, ...this.edit.clips.filter((x) => x.track === pl.track).map(end)];
      start = cuts.reduce((a, b) => (Math.abs(b - start) < Math.abs(a - start) ? b : a), 0);
      this.snapLine = start;
    }
    this.openGap(newAt, kind);
    this.dropGhost = { track: newAt ?? pl.at, start, dur: p.dur, pic, newTrack: newAt != null, name: p.name, stem: p.stem };
    this.dirty();
    return { ...this.dropGhost, trackIdx: ti, newAt };
  }
  clearGhost() {
    this.dropGhost = null;
    this.snapLine = null;
    this.openGap(null);
  }

  // ---------- snapping ----------
  /** Points on the timeline clips like to land on: the playhead, every clip edge, the film's cuts and hits. */
  events() {
    const key = `${this.rev}:${this.mv}`;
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
      const down = new Set(b.down);
      b.t.forEach((bt, i) => {
        if (bt >= c.in && bt <= c.in + c.dur) out.push({ t: c.start + bt - c.in, kind: "beat", s: down.has(i) ? 1 : 0.4 });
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
  private snapFor(cands: number[], skip: Set<string>) {
    const targets: number[] = [this.head, 0];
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
  private hit(x: number, y: number): { c: Clip; zone: "body" | "l" | "r" | "fi" | "fo" } | null {
    const ti = this.trackAt(y);
    const t = this.edit.tracks[ti];
    if (!t) return null;
    const ty = this.trackY(ti);
    const T = this.T(x);
    const cs = this.edit.clips.filter((c) => c.track === t.id && T >= c.start - EDGE / this.pps && T <= end(c) + EDGE / this.pps);
    if (!cs.length) return null;
    const c = cs.reduce((a, b) => (Math.abs(this.X(a.start + a.dur / 2) - x) < Math.abs(this.X(b.start + b.dur / 2) - x) ? a : b));
    const x0 = this.X(c.start),
      x1 = this.X(end(c));
    const w = x1 - x0;
    if (y - ty < 14 && w > 30) {
      const fi = x0 + (c.fadeIn ?? 0) * this.pps,
        fo = x1 - (c.fadeOut ?? 0) * this.pps;
      if (Math.abs(x - fi) < 8) return { c, zone: "fi" };
      if (Math.abs(x - fo) < 8) return { c, zone: "fo" };
    }
    if (Math.abs(x - x0) < EDGE && w > 10) return { c, zone: "l" };
    if (Math.abs(x - x1) < EDGE && w > 10) return { c, zone: "r" };
    if (x >= x0 && x <= x1) return { c, zone: "body" };
    return null;
  }
  private headerHit(x: number, y: number) {
    const ti = this.trackAt(y);
    const t = this.edit.tracks[ti];
    if (!t || x >= HW) return null;
    const ty = this.trackY(ti);
    const by = ty + this.th(t) / 2 - 10;
    if (this.th(t) >= 30 && y >= by && y <= by + 20) {
      if (x >= HW - 54 && x < HW - 32) return { t, b: "mute" as const };
      if (x >= HW - 30 && x < HW - 8) return { t, b: "solo" as const };
    }
    // the compact view: small ones, the same places
    if (this.th(t) >= 16 && this.th(t) < 30 && Math.abs(y - (ty + this.th(t) / 2)) <= 9) {
      if (x >= HW - 46 && x < HW - 28) return { t, b: "mute" as const };
      if (x >= HW - 26 && x < HW - 8) return { t, b: "solo" as const };
    }
    return { t, b: null };
  }
  private down = (e: PointerEvent) => {
    if (e.button === 1 || (e.button === 0 && e.altKey && e.metaKey)) {
      this.op = { type: "pan", x: e.clientX, t0: this.t0, y: e.clientY, sy: this.sy };
      this.host.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    const { x, y } = this.local(e);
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
    if (x < HW && y >= this.top) {
      const h = this.headerHit(x, y);
      if (h?.b === "mute") this.setTrack(h.t.id, { mute: !h.t.mute });
      else if (h?.b === "solo") this.setTrack(h.t.id, { solo: !h.t.solo });
      else if (h) this.select(this.edit.clips.filter((c) => c.track === h.t.id).map((c) => c.id), e.shiftKey);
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
      this.op = { type: "scrub" };
      this.seek(this.snapT(this.T(x)));
      return;
    }
    const h = this.hit(x, y);
    if (this.tool === "blade" && h) {
      this.change(() => this.split(h.c, this.snapT(this.T(x))));
      return;
    }
    if (!h) {
      if (!e.shiftKey) this.select([]);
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
      this.op = { type: h.zone === "l" ? "trim-l" : "trim-r", before, id: h.c.id, orig: { ...h.c } };
      return;
    }
    if (e.shiftKey || e.metaKey) this.select([h.c.id], true);
    else if (!this.sel.has(h.c.id)) this.select([h.c.id]);
    if (!this.sel.has(h.c.id)) return;
    if (e.altKey) {
      // ⌥-drag: move a copy, leave the original
      const copies = [...this.sel].map(this.clip).filter((c): c is Clip => !!c).map((c) => ({ ...JSON.parse(JSON.stringify(c)), id: uid() }) as Clip);
      this.edit.clips.push(...copies);
      this.sel = new Set(copies.map((c) => c.id));
    }
    const ids = [...this.sel];
    // what is attached to a main-line clip moves with it, on its own track
    const follow = new Set<string>();
    if (this.link) for (const id of ids) if (this.isMain(this.clip(id)!)) for (const k of this.edit.clips) if (k.attach === id && !this.sel.has(k.id)) follow.add(k.id);
    // primary clip first, for snapping
    const i = ids.indexOf(h.c.id);
    ids.splice(i, 1);
    ids.unshift(h.c.id);
    ids.push(...follow);
    this.op = {
      type: "move",
      before,
      grabT: this.T(x),
      ids,
      follow,
      orig: new Map(ids.map((id) => [id, { start: this.clip(id)!.start, track: this.clip(id)!.track }])),
      ti0: this.trackAt(y),
      moved: false,
    };
  };
  private snapT(t: number) {
    if (!this.snap) return qf(t);
    const s = this.snapFor([t], new Set());
    this.snapLine = s?.t ?? null;
    return qf(s ? t + s.d : t);
  }
  private move = (e: PointerEvent) => {
    const { x, y } = this.local(e);
    this.hoverX = x >= HW ? x : null;
    this.hoverTrack = x < HW ? (this.edit.tracks[this.trackAt(y)]?.id ?? null) : null;
    const op = this.op;
    if (!op) {
      this.cursor(x, y);
      this.dirty();
      return;
    }
    if (op.type === "pan") {
      this.t0 = op.t0 - (e.clientX - op.x) / this.pps;
      this.sy = op.sy - (e.clientY - op.y);
      this.clampView();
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
      const dt0 = this.T(x) - op.grabT;
      const prim = this.clip(op.ids[0])!;
      const o = op.orig.get(prim.id)!;
      let dt = dt0;
      this.snapLine = null;
      if (this.snap && !e.metaKey) {
        const st = o.start + dt0;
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
      const minStart = Math.min(...op.ids.map((id) => op.orig.get(id)!.start));
      dt = Math.max(dt, -minStart);
      // over the line between lanes or under the last one: a new lane opens there for the clips
      const own0 = op.ids.filter((id) => !op.follow.has(id)).map((id) => this.clip(id)!).filter(Boolean);
      const kinds = new Set(own0.map((c) => (c.kind === "audio" ? "audio" : "video")));
      const kind = kinds.size === 1 && !own0.some((c) => this.isMain(c)) ? [...kinds][0] : null;
      op.newAt = kind ? (this.inGap(y) && this.gap!.kind === kind ? this.gap!.at : this.edgeAt(y, kind)) : null;
      this.openGap(op.newAt ?? null, kind ?? "audio");
      if (op.newAt != null && own0[0]) {
        const pc = own0[0];
        this.dropGhost = { track: op.newAt, start: qf(op.orig.get(pc.id)!.start + dt), dur: pc.dur, pic: pc.kind !== "audio", newTrack: true, name: own0.length > 1 ? `${own0.length} clips` : pc.name, stem: pc.stem };
      } else if (this.dropGhost?.newTrack) this.dropGhost = null;
      // track change: every selected clip moves by the same number of tracks, only onto tracks of its kind
      let dTi = op.newAt != null ? 0 : this.trackAt(y) - op.ti0;
      if (dTi) {
        const ok = op.ids.every((id) => {
          if (op.follow.has(id)) return true;
          const c = this.clip(id)!;
          const i = this.edit.tracks.findIndex((t) => t.id === op.orig.get(id)!.track);
          const t = this.edit.tracks[i + dTi];
          return t && (t.kind === "video") === (c.kind !== "audio");
        });
        if (!ok) dTi = 0;
      }
      for (const id of op.ids) {
        const c = this.clip(id)!;
        const or = op.orig.get(id)!;
        c.start = qf(or.start + dt);
        if (op.follow.has(id)) continue;
        const i = this.edit.tracks.findIndex((t) => t.id === or.track);
        c.track = this.edit.tracks[i + dTi]?.id ?? or.track;
      }
      if (Math.abs(x - this.X(op.grabT)) > 2) op.moved = true;
      this.autoScroll(x);
      this.rev++;
      this.host.onChange("sel");
      this.dirty();
      return;
    }
    const c = this.clip(op.id);
    if (!c) return;
    if (op.type === "trim-l") {
      const o = op.orig;
      let ns = this.snapT(this.T(x));
      const minStart = c.kind === "still" || c.kind === "text" ? 0 : o.start - o.in;
      ns = clamp(ns, Math.max(0, minStart), end(o) - 1 / FPS);
      c.start = ns;
      c.in = c.kind === "still" || c.kind === "text" ? 0 : o.in + (ns - o.start) * speedOf(c);
      c.dur = end(o) - ns;
    } else if (op.type === "trim-r") {
      const o = op.orig;
      let ne = this.snapT(this.T(x));
      ne = clamp(ne, o.start + 1 / FPS, o.start + (this.sourceDur(o) - o.in) / speedOf(o));
      c.dur = ne - c.start;
    } else if (op.type === "fade-in") {
      c.fadeIn = clamp(qf(this.T(x) - c.start), 0, c.dur - (c.fadeOut ?? 0));
    } else if (op.type === "fade-out") {
      c.fadeOut = clamp(qf(end(c) - this.T(x)), 0, c.dur - (c.fadeIn ?? 0));
    }
    this.rev++;
    this.host.onChange("sel");
    this.dirty();
  };
  private up = () => {
    const op = this.op;
    this.op = null;
    this.snapLine = null;
    if (op?.type === "move" && op.newAt != null) {
      // let go over the opening: the clips go onto a new lane right there
      const own = op.ids.filter((id) => !op.follow.has(id)).map((id) => this.clip(id)!).filter(Boolean);
      const from = this.track(own[0]?.track ?? "");
      this.gap = null;
      this.dropGhost = null;
      if (own.length && from) {
        const t: Track = { id: uid(), kind: from.kind, name: from.kind === "video" ? `Layer ${this.edit.tracks.filter((x) => x.kind === "video").length + 1}` : own.length === 1 ? own[0].name : from.name, ...(from.stem ? { stem: from.stem } : {}) };
        this.edit.tracks.splice(this.insertAt(from.kind, op.newAt), 0, t);
        for (const c of own) c.track = t.id;
        this.label = own.length === 1 ? `Moved ${own[0].name} to a new lane` : `Moved ${own.length} clips to a new lane`;
        reattach(this.edit, own.filter((c) => !this.isMain(c)).map((c) => c.id));
      }
    } else if (op?.type === "move" && op.moved) {
      const own = op.ids.filter((id) => !op.follow.has(id));
      const prim = this.clip(own[0]);
      if (prim) this.label = own.length === 1 ? `Moved ${prim.name}` : `Moved ${own.length} clips`;
      // free hand: a main-line clip leaves what was attached to it where it is
      if (!this.link) for (const id of own) if (this.isMain(this.clip(id)!)) for (const k of this.edit.clips) if (k.attach === id && !op.ids.includes(k.id)) delete k.attach;
      this.unstack(own.filter((id) => !this.isMain(this.clip(id)!)));
      reattach(this.edit, own.filter((id) => !this.isMain(this.clip(id)!)));
    }
    if ((op?.type === "trim-l" || op?.type === "trim-r") && this.clip(op.id) && this.isMain(this.clip(op.id)!)) {
      // its own sound trims with it
      const c = this.clip(op.id)!,
        o = op.orig;
      for (const k of this.edit.clips)
        if (linked(k, o)) {
          k.in += c.in - o.in;
          k.start = c.start;
          k.dur = c.dur;
        }
      this.label = `Trimmed ${c.name}`;
    }
    if (op && "before" in op) this.commit(op.before);
    this.dirty();
  };
  private cursor(x: number, y: number) {
    const cv = this.host.canvas;
    let c = "default";
    if (y < this.top && x >= HW) c = "text";
    else if (x < HW) c = this.headerHit(x, y)?.b ? "pointer" : "default";
    else if (this.tool === "blade") c = "crosshair";
    else {
      const h = this.hit(x, y);
      c = !h ? "default" : h.zone === "l" || h.zone === "r" ? "col-resize" : h.zone === "body" ? "grab" : "ew-resize";
    }
    if (cv.style.cursor !== c) cv.style.cursor = c;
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
      this.pps = np;
      this.t0 = h.c.start - 60 / np;
      this.clampView();
      this.dirty();
    }
  };

  // ---------- transport ----------
  now() {
    return this.playing ? this.h0 + (audio().currentTime - this.ctx0) : this.head;
  }
  seek(t: number) {
    this.head = clamp(t, 0, this.length);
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
      if (!t || t.mute || (solo && !t.solo)) continue;
      const file = soundFile(c.src, c.film, c.stem);
      const buf = bufferNow(file);
      if (buf) this.scheduleClip(c, buf, (t.gain ?? 1) * (c.gain ?? 1));
      else
        void loadBuffer(file).then((b) => {
          if (b && this.playing && !this.dead) this.scheduleClip(c, b, (t.gain ?? 1) * (c.gain ?? 1));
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
    for (const c of this.edit.clips) if (c.kind === "audio") (byTrack.get(c.track) ?? byTrack.set(c.track, []).get(c.track)!).push(c);
    for (const cs of byTrack.values()) {
      cs.sort((a, b) => a.start - b.start);
      let cur: Clip | null = null;
      for (const c of cs) {
        if (cur && cur.src === c.src && Math.abs(end(cur) - c.start) < 2e-3 && Math.abs(cur.in + cur.dur - c.in) < 2e-3 && (cur.gain ?? 1) === (c.gain ?? 1) && speedOf(cur) === 1 && speedOf(c) === 1 && !cur.fadeOut && !c.fadeIn) {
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
  private scheduleClip(c: Clip, buf: AudioBuffer, gain: number) {
    const a = audio();
    const tl = Math.max(this.now(), this.h0);
    const from = Math.max(c.start, tl);
    if (end(c) - from < 0.005) return;
    const sp = speedOf(c);
    const offset = c.in + (from - c.start) * sp;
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
    for (let i = 0; i < n; i++) curve[i] = gain * this.envAt(c, from - c.start + (i / (n - 1)) * dur);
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
      const cs = this.edit.clips.filter((c) => c.track === tr.id && c.start <= t + 1e-6 && end(c) > t + 1e-6);
      if (cs.length) return cs[cs.length - 1];
    }
    return null;
  }
  gl: Picture | null = null;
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
      for (const c of this.edit.clips) if (c.kind === "still" && c.src) this.stillImg(c.src);
      for (const c of this.edit.clips) if (c.kind === "text" && c.text?.font) void loadFont(c.text.font).then(() => this.dirty());
    }
    const { w, h } = this.frame;
    gl.size(w, h);
    const keep = new Set<HTMLVideoElement>();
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
      const base = { opacity: s.opacity, grade: c.grade, fx: c.fx, tf: s.tf };
      if (c.kind === "text") {
        const cv = textCanvas(c.text ?? { value: c.name }, w, h);
        layers.push({ ...base, src: cv, sw: w, sh: h, fit: "contain", key: `text:${c.id}`, ...(c.text?.ink === "invert" ? { blend: "invert" as const } : {}) });
        continue;
      }
      if (c.kind === "still") {
        const im = this.stillImg(c.src);
        if (im) layers.push({ ...base, src: im, sw: im.naturalWidth, sh: im.naturalHeight, key: `still:${c.src}` });
        continue;
      }
      const file = c.alpha ? c.src : breakdown(c.film).manifest?.proxy ?? c.src;
      const el = videoFor(file, s.key);
      keep.add(el);
      const want = Math.min(s.want, (el.duration || 1e9) - 0.02);
      if (this.playing) {
        el.playbackRate = speedOf(c);
        if (el.paused) {
          el.currentTime = want;
          void el.play().catch(() => {});
        } else if (Math.abs(el.currentTime - want) > 0.15) el.currentTime = want;
      } else {
        if (!el.paused) el.pause();
        if (!el.seeking && Math.abs(el.currentTime - want) > 0.5 / FPS) el.currentTime = want;
      }
      if (el.readyState >= 2 && el.videoWidth) layers.push({ ...base, src: el, sw: el.videoWidth, sh: el.videoHeight, key: `${s.key}|${file}` });
    }
    // the next clip on the main line waits, already in place, on the other element
    if (this.playing) {
      const main = this.main;
      const cur = this.edit.clips.find((x) => x.track === main && x.start <= t && end(x) > t);
      const next = cur && this.edit.clips.filter((x) => x.track === main && x.kind === "video" && x.start >= end(cur) - 1e-3 && x.start - t < 1.2).sort((a, b) => a.start - b.start)[0];
      if (next) {
        const i = this.edit.clips.filter((x) => x.track === main && x.kind !== "audio" && x.start < next.start - 1e-3).length;
        const ne = videoFor(breakdown(next.film).manifest?.proxy ?? next.src, `${main}:${i % 2}`);
        keep.add(ne);
        if (ne.paused && !ne.seeking && Math.abs(ne.currentTime - next.in) > 0.05) ne.currentTime = next.in;
      }
    }
    pauseExcept(keep);
    gl.draw(layers, t);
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
    // the new-lane opening eases to its height: quick, but you see it grow and shrink
    const gp = this.gap;
    if (gp) {
      const d = gp.to - gp.h;
      gp.h = Math.abs(d) < 0.6 ? gp.to : gp.h + d * 0.32;
      if (gp.h === 0 && gp.to === 0) this.gap = null;
      else if (gp.h !== gp.to) this.dirty();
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
      this.host.onChange("time");
      // keep the playhead in view
      const x = this.X(this.head);
      if (x > this.W - 40 || x < HW) {
        this.t0 = this.head - 30 / this.pps;
        this.clampView();
      }
    }
    this.picture(this.head);
    this.paint();
    if (this.playing) this.dirty();
  };
  private paint() {
    const cv = this.host.canvas;
    const g = cv.getContext("2d")!;
    const d = devicePixelRatio || 1;
    const { W, H, c } = this;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = c.surface;
    g.fillRect(0, 0, W, H);

    // tracks
    g.save();
    g.beginPath();
    g.rect(0, this.top, W, H - this.top);
    g.clip();
    const solo = this.edit.tracks.some((t) => t.solo && t.kind === "audio");
    this.edit.tracks.forEach((t, i) => {
      const y = this.trackY(i),
        h = this.th(t);
      if (y > H || y + h < this.top) return;
      g.fillStyle = t.id === this.main ? c.surface2 : i % 2 ? c.surface : c.surface2;
      g.fillRect(HW, y, W - HW, h);
      g.fillStyle = c.line;
      g.fillRect(0, y + h - 1, W, 1);
      // a clear line between picture and sound
      if (t.kind === "audio" && this.edit.tracks[i - 1]?.kind === "video") {
        g.fillStyle = c.lineStrong;
        g.fillRect(0, y - 1, W, 2);
      }
    });
    // downbeats, faint, through every track (only with music under the cut)
    for (const ev of this.evH ? this.events() : [])
      if (ev.kind === "beat" && ev.s >= 1) {
        const x = Math.round(this.X(ev.t)) + 0.5;
        if (x < HW || x > W) continue;
        g.fillStyle = c.line;
        g.fillRect(x, this.top, 1, H - this.top);
      }
    // clips
    g.save();
    g.beginPath();
    g.rect(HW, this.top, W - HW, H - this.top);
    g.clip();
    this.edit.tracks.forEach((t, i) => {
      const y = this.trackY(i),
        h = this.th(t);
      if (y > H || y + h < this.top) return;
      const dim = t.mute || (solo && t.kind === "audio" && !t.solo);
      for (const cl of this.edit.clips) if (cl.track === t.id) this.drawClip(g, cl, y + 3, h - 6, dim);
    });
    // the marked range
    if (this.range) {
      const a = this.X(this.range[0]),
        b = this.X(this.range[1]);
      g.fillStyle = c.ink;
      g.globalAlpha = 0.07;
      g.fillRect(a, this.top, b - a, H - this.top);
      g.globalAlpha = 1;
      g.fillRect(Math.round(a), this.top, 1.5, H - this.top);
      g.fillRect(Math.round(b) - 1, this.top, 1.5, H - this.top);
    }
    // drop preview: solid, named, never thinner than 24 px
    const gh = this.dropGhost;
    if (gh) {
      const x = this.X(gh.start);
      const w = Math.max(24, gh.dur * this.pps);
      g.textBaseline = "middle";
      g.font = "600 11px Inter, system-ui, sans-serif";
      if (gh.newTrack && this.gap) {
        // the opening lane: a soft band, the piece in it as it will land
        const y = this.gapY(),
          h = this.gap.h;
        g.save();
        g.globalAlpha = Math.min(1, h / 16);
        g.fillStyle = c.ink;
        g.globalAlpha = Math.min(1, h / 16) * 0.07;
        g.fillRect(0, y, W, h);
        g.globalAlpha = Math.min(1, h / 16);
        if (h > 12) {
          g.fillStyle = c.muted;
          g.fillText("New lane", 12, y + h / 2);
        }
        const ch = Math.max(2, h - 6);
        rr(g, x, y + 3, w, ch, Math.min(7, ch / 2));
        g.fillStyle = gh.pic ? c.pic : this.stemColor(gh.stem);
        g.globalAlpha *= 0.55;
        g.fill();
        g.globalAlpha = Math.min(1, h / 16);
        if (w > 40 && ch > 12) {
          g.fillStyle = c.ink;
          g.fillText(ellipsize(g, gh.name, w - 14), x + 7, y + 3 + ch / 2);
        }
        g.restore();
      } else if (gh.newTrack) {
        // nothing yet: the opening starts growing next frame
      } else {
        const y = this.trackY(gh.track) + 3;
        const h = this.th(this.edit.tracks[gh.track]) - 6;
        rr(g, x, y, w, h, 7);
        g.fillStyle = c.surface;
        g.fill();
        g.fillStyle = gh.pic ? c.pic : this.stemColor(gh.stem);
        g.globalAlpha = 0.35;
        g.fill();
        g.globalAlpha = 1;
        g.strokeStyle = c.ink;
        g.lineWidth = 2;
        g.stroke();
        g.fillStyle = c.ink;
        if (w > 40) g.fillText(ellipsize(g, gh.name, w - 14), x + 7, y + h / 2);
      }
    }
    g.restore();
    // headers
    g.fillStyle = c.surface;
    g.fillRect(0, this.top, HW, H - this.top);
    this.edit.tracks.forEach((t, i) => {
      const y = this.trackY(i),
        h = this.th(t);
      if (y > H || y + h < this.top) return;
      g.fillStyle = c.line;
      g.fillRect(0, y + h - 1, HW, 1);
      const col = t.kind === "video" ? c.pic : this.stemColor(t.stem);
      g.fillStyle = col;
      rr(g, 12, y + h / 2 - 9, 4, 18, 2);
      g.fill();
      if (h < 30) {
        // main line view: a thin band per sound lane, name only
        g.fillStyle = col;
        rr(g, 12, y + h / 2 - 5, 4, 10, 2);
        g.fill();
        g.fillStyle = t.mute ? c.faint : c.inkBody;
        g.font = "500 11px Inter, system-ui, sans-serif";
        g.textBaseline = "middle";
        const hovered = this.hoverTrack === t.id;
        g.fillText(ellipsize(g, t.name, HW - (hovered || t.mute || t.solo ? 72 : 40)), 24, y + h / 2 + 0.5);
        // mute and solo: small, only on the hovered lane or where they are on
        if (h >= 16)
          for (const [k, x0, on, label] of [
            ["mute", HW - 46, !!t.mute, t.kind === "video" ? "H" : "M"],
            ["solo", HW - 26, !!t.solo, "S"],
          ] as const) {
            if ((k === "solo" && t.kind === "video") || (!on && !hovered)) continue;
            const by = y + h / 2 - 8;
            g.fillStyle = on ? c.ink : c.surface3;
            rr(g, x0, by, 18, 16, 5);
            g.fill();
            g.fillStyle = on ? c.onInk : c.inkBody;
            g.font = "600 9px Inter, system-ui, sans-serif";
            g.textAlign = "center";
            g.fillText(label, x0 + 9, by + 8.5);
            g.textAlign = "left";
          }
        return;
      }
      g.fillStyle = c.ink;
      g.font = "500 12px Inter, system-ui, sans-serif";
      g.textBaseline = "middle";
      g.fillText(ellipsize(g, t.name, HW - 88), 24, y + h / 2 + 0.5);
      // mute (hide) and solo: on the hovered lane, or where they are on
      const by = y + h / 2 - 10;
      for (const [k, x0, on, label] of [
        ["mute", HW - 54, !!t.mute, t.kind === "video" ? "H" : "M"],
        ["solo", HW - 30, !!t.solo, "S"],
      ] as const) {
        if (k === "solo" && t.kind === "video") continue;
        if (!on && this.hoverTrack !== t.id) continue;
        g.fillStyle = on ? c.ink : c.surface3;
        rr(g, x0, by, 22, 20, 6);
        g.fill();
        g.fillStyle = on ? c.onInk : c.inkBody;
        g.font = "600 10px Inter, system-ui, sans-serif";
        g.textAlign = "center";
        g.fillText(label, x0 + 11, by + 10.5);
        g.textAlign = "left";
      }
    });
    g.fillStyle = c.line;
    g.fillRect(HW - 1, this.top, 1, H - this.top);
    g.restore();

    // ruler + events
    g.fillStyle = c.surface;
    g.fillRect(0, 0, W, this.top);
    g.fillStyle = c.line;
    g.fillRect(0, RULER - 0.5, W, 1);
    g.fillRect(0, this.top - 1, W, 1);
    const steps = [1 / FPS, 2 / FPS, 5 / FPS, 0.5, 1, 2, 5, 10, 30, 60];
    const major = steps.find((s) => s * this.pps >= 72) ?? 60;
    const minor = steps.find((s) => s * this.pps >= 9) ?? major;
    g.save();
    g.beginPath();
    g.rect(HW, 0, W - HW, this.top);
    g.clip();
    // the edit's length, shaded
    g.fillStyle = c.surface2;
    g.fillRect(this.X(0), 0, this.length * this.pps, RULER);
    if (this.range) {
      g.fillStyle = c.ink;
      g.globalAlpha = 0.18;
      g.fillRect(this.X(this.range[0]), 0, (this.range[1] - this.range[0]) * this.pps, RULER);
      g.globalAlpha = 1;
    }
    const a = Math.floor(this.T(HW) / minor) * minor;
    for (let t = a; t < this.T(W); t += minor) {
      const x = Math.round(this.X(t)) + 0.5;
      const isMaj = Math.abs(t / major - Math.round(t / major)) < 1e-4;
      g.fillStyle = isMaj ? c.faint : c.line;
      g.fillRect(x, isMaj ? RULER - 9 : RULER - 5, 1, isMaj ? 9 : 5);
      if (isMaj && t >= -1e-6) {
        g.fillStyle = c.muted;
        g.font = "10px 'TV Mono', ui-monospace, monospace";
        g.fillText(major < 1 ? `${t.toFixed(t % 1 ? 2 : 0)}S` : `${Math.round(t)}S`, x + 4, 11);
      }
    }
    // song parts, from the music under the cut, as quiet bands with their names (only when the cut has music)
    const strip = this.evH > 0;
    for (const pt of strip ? this.parts() : []) {
      const x0 = this.X(pt.start),
        x1 = this.X(pt.end);
      if (x1 < HW || x0 > W) continue;
      g.fillStyle = pt.i % 2 ? c.surface2 : c.surface;
      g.fillRect(x0, RULER, x1 - x0, EVENTS - 1);
      if (x1 - x0 > 46) {
        g.fillStyle = c.faint;
        g.font = "9px 'TV Mono', ui-monospace, monospace";
        g.textBaseline = "middle";
        g.fillText(pt.label.toUpperCase(), Math.max(x0, HW) + 4, RULER + 6);
      }
    }
    // events: cuts as lines, beats as ticks, hits as dots sized by strength
    for (const ev of strip ? this.events() : []) {
      const x = this.X(ev.t);
      if (x < HW - 4 || x > W + 4) continue;
      if (ev.kind === "beat") {
        g.fillStyle = c.muted;
        g.fillRect(Math.round(x), this.top - (ev.s >= 1 ? 9 : 5), 1, ev.s >= 1 ? 8 : 4);
      } else if (ev.kind === "cut") {
        g.fillStyle = c.faint;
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
      const r = big ? 6 : 4.5;
      g.globalAlpha = n.done ? 0.35 : 1;
      g.fillStyle = c.ink;
      g.fillRect(Math.round(x) - 0.5, 4 + r, 1, RULER - 5 - r);
      g.beginPath();
      g.arc(x, 4 + r, r, 0, Math.PI * 2);
      if (n.by === "claude") {
        g.fillStyle = c.surface;
        g.fill();
        g.lineWidth = 1.5;
        g.strokeStyle = c.ink;
        g.stroke();
      } else g.fill();
      g.globalAlpha = 1;
    }
    g.restore();
    g.fillStyle = c.muted;
    g.font = "10px 'TV Mono', ui-monospace, monospace";
    g.textBaseline = "middle";
    g.fillText("TIME", 12, RULER / 2 + 1);
    if (strip) {
      const bpm = this.bpm();
      g.fillText(bpm ? `BEAT ${bpm} BPM` : "CUTS & HITS", 12, RULER + EVENTS / 2);
    }

    // snap line, hover line, playhead
    g.save();
    g.beginPath();
    g.rect(HW, 0, W - HW, H);
    g.clip();
    if (this.snapLine != null) {
      g.strokeStyle = c.ink;
      g.setLineDash([3, 3]);
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.round(this.X(this.snapLine)) + 0.5, 0);
      g.lineTo(Math.round(this.X(this.snapLine)) + 0.5, H);
      g.stroke();
      g.setLineDash([]);
    }
    if (this.hoverX != null && !this.op) {
      g.fillStyle = c.line;
      g.fillRect(Math.round(this.hoverX), 0, 1, H);
    }
    const px = Math.round(this.X(this.head));
    g.fillStyle = c.ink;
    g.fillRect(px - 0.5, 0, 1.5, H);
    rr(g, px - 5, 2, 11, 12, 3);
    g.fill();
    g.restore();
  }
  private drawClip(g: CanvasRenderingContext2D, cl: Clip, y: number, h: number, dim: boolean) {
    const { c } = this;
    const x0 = this.X(cl.start),
      x1 = this.X(end(cl));
    if (x1 < HW || x0 > this.W) return;
    const w = Math.max(2, x1 - x0);
    const sel = this.sel.has(cl.id);
    g.save();
    g.globalAlpha = dim ? 0.38 : 1;
    rr(g, x0, y, w, h, 7);
    g.save();
    g.clip();
    const thin = h < 24;
    // a sound clip is drawn only where there is sound: its quiet stretches are a faint dotted line, so a lane shows
    // when each sound actually plays (a stem is silent for most of many films)
    const spans = cl.kind === "audio" ? this.soundSpans(cl, x0, w) : null;
    if (cl.kind === "audio") {
      const col = this.stemColor(cl.stem);
      const mid = y + (thin ? h / 2 : 13 + (h - 15) / 2);
      g.strokeStyle = c.lineStrong;
      g.setLineDash([2, 4]);
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.max(x0, HW), Math.round(mid) + 0.5);
      g.lineTo(Math.min(x0 + w, this.W), Math.round(mid) + 0.5);
      g.stroke();
      g.setLineDash([]);
      for (const [a, b] of spans ?? [[x0, x0 + w]]) {
        g.fillStyle = c.surface3;
        rr(g, a, y, b - a, h, 5);
        g.fill();
        g.fillStyle = col;
        g.globalAlpha = (dim ? 0.38 : 1) * 0.22;
        rr(g, a, y, b - a, h, 5);
        g.fill();
        g.globalAlpha = dim ? 0.38 : 1;
      }
      if (thin) this.wave(g, cl, x0, y + 1, w, h - 2, col);
      else this.wave(g, cl, x0, y + 13, w, h - 15, col);
    } else if (cl.kind === "video") {
      g.fillStyle = c.surface3;
      g.fillRect(x0, y, w, h);
      this.filmstrip(g, cl, x0, y, w, h);
      if (cl.track === this.main) this.covered(g, cl, x0, y, w, h);
    } else if (cl.kind === "text") {
      g.fillStyle = c.ink;
      g.globalAlpha = (dim ? 0.38 : 1) * 0.85;
      g.fillRect(x0, y, w, h);
      g.globalAlpha = dim ? 0.38 : 1;
    } else {
      g.fillStyle = c.surface3;
      g.fillRect(x0, y, w, h);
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
      g.fillStyle = "rgba(0,0,0,.28)";
      g.strokeStyle = c.onInk;
      g.lineWidth = 1.2;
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
    // label
    g.globalAlpha = dim ? 0.5 : 1;
    const label = thin ? "" : ellipsize(g, cl.name, w - 14);
    if (label && w > 26) {
      g.font = "500 11px Inter, system-ui, sans-serif";
      const lw = g.measureText(label).width;
      g.fillStyle = cl.kind === "audio" ? "transparent" : "rgba(0,0,0,.45)";
      if (cl.kind !== "audio") {
        rr(g, x0 + 4, y + 3, lw + 10, 16, 5);
        g.fill();
      }
      g.fillStyle = cl.kind === "audio" ? c.ink : "#fff";
      g.textBaseline = "middle";
      g.fillText(label, x0 + 9, y + 11.5);
    }
    g.restore();
    // outline and handles
    // attached to a selected main-line clip: dashed, so you see what moves with it
    const tied = this.link && !sel && !!cl.attach && this.sel.has(cl.attach);
    // selected: the clip lights up (a soft wash of the ink colour), no heavy outline
    if (sel) {
      g.save();
      g.globalAlpha = 0.2;
      g.fillStyle = c.ink;
      g.beginPath();
      rr(g, x0, y, w, h, thin ? 4 : 7);
      g.fill();
      g.restore();
    }
    g.strokeStyle = tied ? c.ink : c.lineStrong;
    g.lineWidth = 1;
    if (tied) g.setLineDash([3, 2]);
    g.beginPath();
    if (spans && !sel && !tied) for (const [a, b] of spans) rr(g, a + 0.5, y + 0.5, b - a - 1, h - 1, 5);
    else rr(g, x0 + 0.5, y + 0.5, w - 1, h - 1, thin ? 4 : 7);
    g.stroke();
    g.setLineDash([]);
    // more than one take in this slot
    if (cl.alts && cl.alts.length > 1 && w > 34 && !thin) {
      const t = `${(cl.pick ?? 0) + 1}/${cl.alts.length}`;
      g.font = "600 10px Inter, system-ui, sans-serif";
      const tw = g.measureText(t).width + 10;
      g.fillStyle = c.ink;
      rr(g, x1 - tw - 4, y + 3, tw, 15, 7.5);
      g.fill();
      g.fillStyle = c.onInk;
      g.textBaseline = "middle";
      g.fillText(t, x1 - tw + 1, y + 11);
    }
    if (sel && w > 30 && !thin) {
      for (const hx of [x0 + fi, x1 - fo]) {
        g.fillStyle = c.surface;
        g.beginPath();
        g.arc(clamp(hx, x0 + 6, x1 - 6), y + 6, 4.5, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = c.ink;
        g.lineWidth = 1.5;
        g.stroke();
      }
    }
    g.restore();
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
  private filmstrip(g: CanvasRenderingContext2D, cl: Clip, x0: number, y: number, w: number, h: number) {
    const m = breakdown(cl.film).manifest;
    const sp = m?.sprite;
    const im = spriteOf(m);
    if (!sp || !im) {
      // its film is still being prepared (or its pictures are on their way): say so, never an empty clip
      ensureBreakdown(cl.film);
      const b = breakdown(cl.film);
      const said = b.state === "error" ? "Could not load this film" : b.progress ? `Loading ${Math.round(b.progress * 100)}%` : "Loading";
      if (w > 40 && h > 14) {
        g.save();
        g.fillStyle = "rgba(255,255,255,.06)";
        g.fillRect(x0, y, w, h);
        if (b.progress) {
          g.fillStyle = "rgba(255,255,255,.14)";
          g.fillRect(x0, y + h - 3, w * b.progress, 3);
        }
        g.font = "500 11px Inter, system-ui, sans-serif";
        g.fillStyle = "rgba(255,255,255,.6)";
        g.textBaseline = "middle";
        g.fillText(said, x0 + 9, y + h / 2 + (h > 34 ? 6 : 0));
        g.restore();
      }
      return;
    }
    const tw = (sp.tw / sp.th) * h;
    const a = Math.max(x0, HW - tw);
    const start = x0 + Math.floor((a - x0) / tw) * tw;
    for (let x = start; x < Math.min(x0 + w, this.W); x += tw) {
      // the source moment under the tile's middle, kept inside the clip (a last, cut-off tile never shows the tail past it)
      const t = cl.in + clamp((x - x0 + Math.min(tw, x0 + w - x) / 2) / this.pps, 0, cl.dur) * speedOf(cl);
      const i = spriteCell(m, t);
      g.drawImage(im, (i % sp.cols) * sp.tw, Math.floor(i / sp.cols) * sp.th, sp.tw, sp.th, x, y, tw, h);
    }
  }
  // where a picture layer plays over a main-line clip, the main line is not what you see: shade those frames
  private covered(g: CanvasRenderingContext2D, cl: Clip, x0: number, y: number, w: number, h: number) {
    const hidden = new Set(this.edit.tracks.filter((t) => t.kind !== "video" || t.id === this.main || t.mute).map((t) => t.id));
    const a = cl.start, b = cl.start + cl.dur;
    g.save();
    g.fillStyle = "rgba(0,0,0,0.62)";
    for (const o of this.edit.clips) {
      if (hidden.has(o.track) || (o.kind !== "video" && o.kind !== "still")) continue;
      const s = Math.max(a, o.start), e = Math.min(b, o.start + o.dur);
      if (e <= s) continue;
      const xa = Math.max(x0, x0 + (s - a) * this.pps), xb = Math.min(x0 + w, x0 + (e - a) * this.pps);
      if (xb > xa) g.fillRect(xa, y, xb - xa, h);
    }
    g.restore();
  }
  private preloaded: unknown = null;
  private stillImg(src: string) {
    let im = this.stills.get(src);
    if (!im) {
      const img = new Image();
      im = img;
      img.crossOrigin = "anonymous";
      img.decoding = "async";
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
function ellipsize(g: CanvasRenderingContext2D, s: string, max: number) {
  g.font = "500 11px Inter, system-ui, sans-serif";
  if (max < 12) return "";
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
