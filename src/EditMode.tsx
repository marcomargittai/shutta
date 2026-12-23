/**
 * Edit mode: editing a film is a mode of the board, not a layer over it (the owner's idea, scratchpad MORPH.md).
 *
 * The film's section IS the film and its cards ARE its clips. Entering (double-click the section): the camera glides
 * so the section fills the room above the timeline, the board's chrome grows into the Studio's (Structure into the
 * Library, the tool pill and chat bar into the timeline, the project name into "Board / cut"), the cards lift off the
 * board and land in the timeline as its clips, each on its own curve, and the emptied section takes the film's shape
 * and becomes the viewer: the Studio's picture drawn over the section, moving and scaling with the board. Until the
 * picture has drawn, a still of the frame at the playhead stands in (never a black frame). Cards not in the cut are out
 * of sight until it ends. Leaving (Esc, the X, or a double-click on empty board) plays it all back:
 * the clips fly home as cards in the cut's new order.
 *
 * The Studio itself (src/studio/Studio.tsx) knows little of this: this places its pieces (src/editmode.css, under
 * `body.fb-edit`), moves its viewer with the board, and flies the cards (src/morph.ts). App mounts the Studio ahead,
 * out of sight, while a film's section is hovered, so entering starts at once.
 *
 * States: enter (lift: the clips' places known, then fly) → on → exit (flying home) → done. Esc mid-enter turns the
 * ghosts round where they are; a second double-click on the same film fits it again; another film's section switches
 * (the old film's clips fly home while the camera glides to the new one and its cards lift).
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { bestCard } from "./filmSync";
import { MS, EASE, chrome, chromeMoved, fitView, fly, land, reduced, shown, toScreen, zoomStep, type Flight, type Pair, type Rect } from "./morph";
import { small } from "./Item";
import { previewOf } from "./previews";
import { HW } from "./studio/engine";
import type { EmbedApi } from "./studio/Studio";
import type { Node, View } from "./types";

/** `stay` (on exit): the camera stays where it is and the clips fly home from there (a double-click on empty board). */
export type EditState = { host: string; phase: "enter" | "on" | "exit"; from: View; at: number; stay?: boolean };

type Clip = { id: string; track: string; kind: string; film: string; in: number; dur: number; start: number; src?: string; speed?: number };
type Eng = { edit: { clips: Clip[] }; head?: number; top?: number; shown?: boolean; waiting?: number; reshow?: () => void; mainBoxes?: () => { c: Clip; x: number; y: number; w: number; h: number }[]; dirty?: () => void };
const engine = () => (window as unknown as { __studio?: Eng }).__studio;

/** The film's frame on the board: the section's top, as wide as the section, the film's shape. */
export const viewerRect = (host: Node, ar: number): Rect => {
  if (host.type !== "section") return { x: host.x, y: host.y, w: host.w, h: host.h };
  // an upright film stands in the middle of the section, as tall as the section (or as its width allows)
  if (ar < 1) {
    const h = Math.round(Math.min(Math.max(host.h, host.w), host.w / ar)),
      w = Math.round(h * ar);
    return { x: host.x + Math.round((host.w - w) / 2), y: host.y, w, h };
  }
  return { x: host.x, y: host.y, w: host.w, h: Math.round(host.w / ar) };
};

const lerp = (a: Rect, b: Rect, t: number): Rect => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });
const SCREEN = () => ({ x: 0, y: 0, w: innerWidth, h: innerHeight });

export function EditMode({
  state,
  host,
  cards,
  parked,
  api,
  view,
  area,
  ar,
  right,
  setView,
  onPhase,
  onExit,
  onFit,
  paint,
}: {
  state: EditState;
  host: Node;
  /** The host's cards that are in its cut, in board order (none for a lone clip, which is its own viewer). */
  cards: Node[];
  /** The host's cards that are not in its cut. */
  parked: Node[];
  /** The Studio's side of edit mode (Space held, cards over the timeline). */
  api: { current: EmbedApi | null };
  view: View;
  area: HTMLElement | null;
  /** The frame's shape: the Studio's, or a guess from the cards until it says. */
  ar: number;
  /** Room kept free on the right (a right panel open). */
  right: number;
  setView: (v: View) => void;
  onPhase: (p: "on" | "done") => void;
  /** Leave (Esc while the Studio is still on its way, before it takes the keys itself). */
  onExit: () => void;
  /** Glide to the film (exposed for ⇧1, the pill and a double-click on the viewer). */
  onFit?: (fit: () => void) => void;
  /** Draw the board at a view without a render (the camera's glide). */
  paint?: (v: View) => void;
}) {
  const live = useRef({ view, host, cards, parked, ar, right, state });
  live.current = { view, host, cards, parked, ar, right, state };
  /** The view as drawn right now: mid-glide it is painted straight onto the board (no App render per frame, M15). */
  const glideAt = useRef<View | null>(null);
  const now = () => glideAt.current ?? live.current.view;
  /** Board cards out of sight: lifted into the timeline, not in the cut, or in the air. */
  const [hide, setHide] = useState<Set<string>>(() => new Set());
  /** The section has taken the film's shape (it shrinks as the cards lift, grows back as they land). */
  const [framed, setFramed] = useState(false);
  const [pip, setPip] = useState(false);
  /** A still of the frame at the playhead, under the picture until it draws (and as the picture goes on the way out). */
  const [poster, setPoster] = useState("");
  /** The film switched from: its section eases back to its own height. */
  const [was, setWas] = useState<string | null>(null);
  const flight = useRef<{ f: Flight; ids: string[]; pairs: Pair[] } | null>(null);
  const others = useRef<Flight[]>([]);
  const chromeAnims = useRef<Animation[]>([]);
  const glideRaf = useRef(0);
  const kq = useRef(0);
  const frozen = useRef(false);
  /** The wheel is zooming the board right now. */
  const wheeling = useRef(false);
  /** The cards are flying (entering or leaving): the board's pan and zoom wait until they land (E3). */
  const busy = useRef(false);
  const busyT = useRef(0);
  const setBusy = (on: boolean) => {
    busy.current = on;
    clearTimeout(busyT.current);
    // never longer than the longest flight could take
    if (on) busyT.current = window.setTimeout(() => (busy.current = false), 2600);
  };
  /** The corner player dragged somewhere else: its offset from the corner. */
  const pipOff = useRef({ x: 0, y: 0 });

  /** The board's own rectangle, read once (it moves only when a panel makes the board a card beside it). */
  const areaBox = useRef<DOMRect | null>(null);
  const areaRect = () => (areaBox.current ??= area!.getBoundingClientRect());
  useEffect(() => {
    if (!area) return;
    const ro = new ResizeObserver(() => ((areaBox.current = null), chromeMoved()));
    ro.observe(area);
    return () => ro.disconnect();
  }, [area]);

  /* ---------- the camera ---------- */
  /** Where edit mode last put the film (entering, Fit, Play): moving the board away from it is browsing (stageNow). */
  const home = useRef<View | null>(null);
  const glide = (to: View, ms = MS) => {
    home.current = to;
    cancelAnimationFrame(glideRaf.current);
    const from = now();
    if (reduced() || !area) return void setView(to);
    const r = areaRect();
    const t0 = performance.now();
    const lk0 = Math.log(from.k),
      lk1 = Math.log(to.k);
    // the board point at the middle of the screen moves straight, zoom in log space (as the board's own glide)
    const cw = r.width / 2,
      ch = r.height / 2;
    const c0 = { x: (cw - from.x) / from.k, y: (ch - from.y) / from.k };
    const c1 = { x: (cw - to.x) / to.k, y: (ch - to.y) / to.k };
    const step = (ts: number) => {
      const t = Math.min(1, (ts - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      const k = Math.exp(lk0 + (lk1 - lk0) * e);
      const cx = c0.x + (c1.x - c0.x) * e,
        cy = c0.y + (c1.y - c0.y) * e;
      if (t < 1 && paint) {
        // painted straight onto the board each frame; the App takes the view once, at the end
        const v = { k, x: cw - cx * k, y: ch - cy * k };
        glideAt.current = v;
        paint(v);
        place();
      } else {
        glideAt.current = null;
        setView(t >= 1 ? to : { k, x: cw - cx * k, y: ch - cy * k });
      }
      if (t < 1) glideRaf.current = requestAnimationFrame(step);
      else frozen.current = false;
    };
    glideRaf.current = requestAnimationFrame(step);
  };
  // while the cards fly, the wheel, a pinch and a drag on the board do nothing: the positions they fly to stay true (E3)
  useEffect(() => {
    if (!area) return;
    const block = (ev: Event) => {
      if (!busy.current) return;
      const t = ev.target as Element | null;
      if (!t || !area.contains(t)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    addEventListener("wheel", block, { capture: true, passive: false });
    addEventListener("pointerdown", block, true);
    addEventListener("gesturestart", block, true);
    return () => (removeEventListener("wheel", block, true), removeEventListener("pointerdown", block, true), removeEventListener("gesturestart", block, true));
  }, [area]);
  // a wheel or a press on the board takes the camera back at once
  useEffect(() => {
    if (!area) return;
    const stop = () => {
      if (busy.current) return;
      frozen.current = false;
      cancelAnimationFrame(glideRaf.current);
      // a glide cut short: the App takes the view where it was drawn
      if (glideAt.current) setView(glideAt.current), (glideAt.current = null);
    };
    // while the wheel or a pinch zooms, the picture keeps its layout size and only scales (a new size reallocates the
    // picture: the jitter); it takes the size for the new zoom once the wheel rests
    let rest = 0;
    const wheel = () => {
      stop();
      wheeling.current = true;
      clearTimeout(rest);
      rest = window.setTimeout(() => ((wheeling.current = false), place()), 180);
    };
    area.addEventListener("wheel", wheel, { capture: true, passive: true });
    area.addEventListener("pointerdown", stop, true);
    return () => (clearTimeout(rest), area.removeEventListener("wheel", wheel, true), area.removeEventListener("pointerdown", stop, true));
  }, [area]);
  // the wheel and a pinch over the picture are the board's, whatever is on it: the selected clip's frame, its handles
  // and turn grip, the full screen button, the clip toolbar (they take the pointer, so the board never saw the wheel)
  useEffect(() => {
    if (!area) return;
    const fwd = (ev: WheelEvent) => {
      if (!ev.isTrusted || !document.body.classList.contains("fb-edit-chrome")) return;
      const t = ev.target instanceof Element ? ev.target : null;
      if (!t?.closest(".studio.el .st-view") || t.closest(".st-view.fs")) return;
      // a focused field that really scrolls keeps a plain scroll
      const field = t.closest<HTMLElement>("textarea, input, [contenteditable]");
      if (field && !ev.ctrlKey && field.contains(document.activeElement) && field.scrollHeight > field.clientHeight + 1) return;
      ev.preventDefault();
      ev.stopPropagation();
      area.dispatchEvent(new WheelEvent("wheel", { deltaX: ev.deltaX, deltaY: ev.deltaY, deltaMode: ev.deltaMode, clientX: ev.clientX, clientY: ev.clientY, screenX: ev.screenX, screenY: ev.screenY, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, shiftKey: ev.shiftKey, altKey: ev.altKey, bubbles: true, cancelable: true }));
    };
    addEventListener("wheel", fwd, { capture: true, passive: false });
    return () => removeEventListener("wheel", fwd, true);
  }, [area]);
  const fitTo = (a = live.current.ar, h = live.current.host) => {
    if (!area) return null;
    const { free } = chrome(live.current.right);
    // room under the frame for the selected clip's toolbar (E7)
    return fitView(viewerRect(h, a), { ...free, h: free.h - 40 }, areaRect());
  };
  const fit = () => {
    pipOff.current = { x: 0, y: 0 };
    const to = fitTo();
    if (to) glide(to);
  };
  // (braces: an arrow that returned what onFit returns would hand fit to React as this effect's cleanup)
  useEffect(() => {
    onFit?.(fit);
  }); // eslint-disable-line
  // for checks from outside (scripts/inspect.mjs): where the film would be framed, and the room for it
  const dbg = ((window as unknown as { __edit?: Record<string, unknown> }).__edit ??= {});
  Object.assign(dbg, { fitTo, chrome: () => chrome(live.current.right), view: () => now() });

  // Esc mid-enter, before the Studio is there to hear it: the cards turn round where they are
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || live.current.state.phase === "exit" || document.querySelector("body.fb-edit .studio.el .st-tl")) return;
      ev.preventDefault();
      ev.stopPropagation();
      onExit();
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, []); // eslint-disable-line

  /* ---------- the dim, in three stages read from what the user is doing (E1, S5, round 10):
     - focus: the film is the point (Play, or a click on its frame; a click on the board around it ends it). The rest of the board goes black.
     - edit: the film is framed and worked on (the timeline, its panels). The board stays one dark, even level.
     - browse: the board is what is looked at: zoomed out so the frame is small, panned so it is off centre or partly
       out, the corner player, or another card selected. No dim.
     Playing is focus wherever the frame is, unless it is in the corner, its picture is still loading, or a click on the
     black let go of it. On black the board's cards take no pointer (no hover, no selecting) until that click. ---------- */
  const undim = (on: boolean) => void document.body.classList.toggle("em-undim", on);
  useEffect(() => () => (undim(false), document.body.classList.remove("em-focus")), []);
  const stageRef = useRef<"focus" | "edit" | "browse">("edit");
  /** The frame was clicked: focus holds until a click lands elsewhere on the board (round 11: clicks, not hover). */
  const pinned = useRef(false);
  const CHROME = ".st-tl, .st-lib, .el-rail, .fl-panel, .fl-group, .inspector, .sidebar, .em-back, [role=menu], [role=dialog]:not(.studio), .pop, .dw-pill";
  /** A click on the black round the film let go of it while it plays: the board is back until Play or a click on the frame. */
  const letGo = useRef(false);
  const stageNow = () => {
    if (!area || live.current.state.phase !== "on") return;
    const e = engine() as (Eng & { playing?: boolean }) | undefined;
    const playing = !!e?.playing;
    // black only round a picture that is there: while the film still loads the board stays as it is
    const there = document.body.classList.contains("fb-edit-shown") && !!e?.shown && (stageRef.current === "focus" || !e.waiting);
    const { s, out } = frameAt(now());
    const { free } = chrome(live.current.right);
    const was = stageRef.current;
    // browse by where the frame is: how much of it shows, how big it is in the room, how far its middle is off centre
    // (looser to leave than to enter, so a small move at the edge does not flicker)
    const lax = was === "browse" ? 0.06 : 0;
    const vis = shown(s, free);
    // measured against where edit mode put the film (not the room's middle: the film may sit off it by design)
    if (!home.current || busy.current) home.current = now();
    const h = toScreen(viewerRect(live.current.host, live.current.ar), home.current, areaRect());
    const size = s.w / Math.max(1, h.w);
    const off = Math.max(Math.abs(s.x + s.w / 2 - (h.x + h.w / 2)) / free.w, Math.abs(s.y + s.h / 2 - (h.y + h.h / 2)) / free.h);
    const away = out || vis < 0.85 + lax || size < 0.6 + lax || off > 0.15 - lax;
    // another card selected on the board (the film itself, or the section round a lone clip, is not another)
    const mine = [live.current.host.id, live.current.host.type !== "section" ? live.current.host.in : undefined].filter(Boolean) as string[];
    const other = [...area.querySelectorAll<HTMLElement>(".world > .node.selected")].some((n) => !mine.includes(n.dataset.id ?? ""));
    // moved away from the film: the click that pinned the focus no longer holds
    if (away || other) pinned.current = false;
    const next: "focus" | "edit" | "browse" = playing && !out && there && !letGo.current ? "focus" : away || other ? "browse" : pinned.current && there ? "focus" : "edit";
    if (next === was) return;
    stageRef.current = next;
    document.body.classList.toggle("em-focus", next === "focus");
    undim(next === "browse");
  };
  useEffect(() => {
    // a click on the frame pins the focus; a click on the board around it lets it go; clicks on the Studio's own chrome
    // (timeline, library, panels) leave it as it is
    const down = (e: PointerEvent) => {
      if (live.current.state.phase !== "on") return;
      const t = e.target as Element | null;
      if (t?.closest?.(CHROME)) return;
      const { s, out } = frameAt(now());
      pinned.current = !out && e.clientX >= s.x && e.clientX <= s.x + s.w && e.clientY >= s.y && e.clientY <= s.y + s.h;
      letGo.current = !pinned.current;
      requestAnimationFrame(stageNow);
    };
    addEventListener("pointerdown", down, true);
    return () => removeEventListener("pointerdown", down, true);
  }, [area]); // eslint-disable-line

  /* ---------- Space held: the board's hand (the Studio plays on letting go, unless the board was dragged) ---------- */
  useEffect(() => {
    if (!area) return;
    const down = (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      // a plain drag on the film's frame is the board's hand too (the picture never moves with it: a clip's frame
      // moves only with its own handles, which sit over the board)
      const onFrame = (() => {
        if (ev.shiftKey || ev.metaKey || ev.ctrlKey || ev.altKey || pipRef.current || live.current.state.phase === "exit") return false;
        const t = ev.target as Element;
        // the Studio's own things over the frame (a clip's frame handles, the clip toolbar, the prompt bar) are theirs;
        // the picture itself lets the pointer through to the board
        if (t.closest?.(".studio")) return false;
        const card = t.closest?.("[data-id]")?.getAttribute("data-id");
        if (card && card !== live.current.host.id) return false;
        const { s } = frameAt(now());
        return ev.clientX >= s.x && ev.clientX <= s.x + s.w && ev.clientY >= s.y && ev.clientY <= s.y + s.h;
      })();
      if (!onFrame && !document.body.classList.contains("st-space")) return;
      ev.preventDefault();
      ev.stopPropagation();
      cancelAnimationFrame(glideRaf.current);
      const v0 = now();
      glideAt.current = null;
      const sx = ev.clientX,
        sy = ev.clientY;
      document.body.classList.add("em-panning");
      const mv = (e: PointerEvent) => {
        if (Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) > 2) api.current?.spaceMoved();
        setView({ ...v0, x: v0.x + e.clientX - sx, y: v0.y + e.clientY - sy });
      };
      const up = () => {
        removeEventListener("pointermove", mv);
        removeEventListener("pointerup", up);
        document.body.classList.remove("em-panning");
      };
      addEventListener("pointermove", mv);
      addEventListener("pointerup", up);
    };
    area.addEventListener("pointerdown", down, true);
    return () => area.removeEventListener("pointerdown", down, true);
  }, [area]); // eslint-disable-line

  /* ---------- body classes: the Studio's pieces placed on the board (src/editmode.css) ---------- */
  /** Where the board's chrome was when edit mode began: the Studio's grows out of it. */
  const startRects = useRef<{ nav?: DOMRect; dock?: DOMRect; tl?: DOMRect }>({});
  useLayoutEffect(() => {
    startRects.current = {
      nav: leftPanel()?.getBoundingClientRect(),
      dock: document.querySelector(".dock.fl-bottom")?.getBoundingClientRect(),
      tl: document.querySelector(".fl-group.fl-tl")?.getBoundingClientRect(),
    };
    document.body.classList.remove("fb-edit-warm");
    document.body.classList.add("fb-edit", "fb-edit-chrome");
    return () => {
      document.body.classList.remove("fb-edit", "fb-edit-chrome", "fb-edit-pip", "fb-edit-framed", "fb-edit-shown", "em-leaving");
      for (const p of ["--em-vw", "--em-vh", "--em-vt", "--em-vr", "--em-pt", "--em-pr", "--em-right", "--em-tr"]) document.body.style.removeProperty(p);
    };
  }, []);
  // the picture shows once the section is the frame (the cards have lifted), and goes as they fly home
  useLayoutEffect(() => void document.body.classList.toggle("fb-edit-framed", framed), [framed]);
  // the timeline stops short of a right panel; the Export group sits left of the board's top right group
  useLayoutEffect(() => {
    document.body.style.setProperty("--em-right", `${right}px`);
    chromeMoved();
  }, [right]);
  useEffect(() => {
    const tr = document.querySelector(".fl-group.fl-tr");
    if (!tr) return;
    const set = () => document.body.style.setProperty("--em-tr", `${innerWidth - tr.getBoundingClientRect().left + 8}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(tr);
    addEventListener("resize", set);
    return () => (ro.disconnect(), removeEventListener("resize", set));
  }, [right]);

  /* ---------- the viewer: the Studio's picture over the section, moving with the board ---------- */
  const pipRef = useRef(false);
  pipRef.current = pip;
  /** The frame on screen, at view v (the corner player when the film has left the screen). */
  const frameAt = (v: View, phase = live.current.state.phase) => {
    const { host: h, ar: a } = live.current;
    const vr = viewerRect(h, a);
    let s = toScreen(vr, v, areaRect());
    const { free } = chrome(live.current.right);
    const out = phase === "on" && shown(s, free) < 0.3;
    if (out) {
      // the film left the screen: it keeps playing small in the corner above the timeline (or where it was dragged)
      const w = Math.min(300, free.w * 0.3),
        hh = w / a;
      s = { x: free.x + free.w - w - 16 + pipOff.current.x, y: free.y + free.h - hh - 16 + pipOff.current.y, w, h: hh };
    }
    return { vr, s, out };
  };
  /** The view the board is drawn at this very moment (its zoom can reach the board's transform a render before it
   *  reaches here: the picture follows the drawn board, never a frame behind it, E5). */
  const drawnView = (): View | null => {
    const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(area?.querySelector<HTMLElement>(".world")?.style.transform ?? "");
    return m ? { x: +m[1], y: +m[2], k: +m[3] } : null;
  };
  const place = () => {
    if (!area) return;
    const v = drawnView() ?? now();
    const { vr, s, out } = frameAt(v);
    // the layout size changes in steps of the zoom (and not at all while the camera glides in)
    const step = zoomStep(v.k);
    if (!kq.current || (!frozen.current && !wheeling.current && Math.abs(Math.log2(v.k / kq.current)) > 0.16)) kq.current = step;
    const lw = Math.max(2, Math.round(vr.w * kq.current)),
      lh = Math.max(2, Math.round(vr.h * kq.current));
    if (out !== pipRef.current) setPip(out);
    // E5: the picture is scaled from the size the Studio's stage has right now, not the size it is about to take (it
    // follows a new layout size a frame or two late: scaled by the new size meanwhile, it popped bigger or smaller)
    const st = document.querySelector<HTMLElement>("body.fb-edit .studio.el .st-stage");
    if (st && st !== watched.current) {
      watched.current = st;
      stageRo.current?.disconnect();
      stageRo.current = new ResizeObserver(() => place());
      stageRo.current.observe(st);
    }
    const sw = parseFloat(st?.style.width ?? "") || lw;
    const sc = s.w / sw;
    const b = document.body.style;
    b.setProperty("--em-vw", `${lw}px`);
    b.setProperty("--em-vh", `${lh}px`);
    // the stage sits in the middle of the view: the view's middle goes on the frame's middle
    b.setProperty("--em-vt", `translate(${s.x + s.w / 2 - (lw * sc) / 2}px, ${s.y + s.h / 2 - (lh * sc) / 2}px) scale(${sc})`);
    b.setProperty("--em-vr", `${(out ? 10 : Math.min(16, 16 * v.k)) / sc}px`);
    // the still in its place: exactly the frame
    b.setProperty("--em-pt", `translate(${s.x}px, ${s.y}px) scale(${s.w / lw})`);
    b.setProperty("--em-pr", `${(out ? 10 : Math.min(16, 16 * v.k)) / (s.w / lw)}px`);
  };
  const watched = useRef<HTMLElement | null>(null);
  const stageRo = useRef<ResizeObserver | null>(null);
  useEffect(() => () => stageRo.current?.disconnect(), []);
  useLayoutEffect(place);
  // the board's transform changed (a zoom drawn straight onto it): the picture moves in the same frame
  useEffect(() => {
    const w = area?.querySelector<HTMLElement>(".world");
    if (!w) return;
    const mo = new MutationObserver(() => place());
    mo.observe(w, { attributes: true, attributeFilter: ["style"] });
    return () => mo.disconnect();
  }, [area]); // eslint-disable-line
  const pipOnce = useRef(true);
  useEffect(() => {
    document.body.classList.toggle("fb-edit-pip", pip);
    // the film panned away: the board is what you work on (stageNow below decides)
    if (pipOnce.current) return void (pipOnce.current = false);
    // a moment's glide between the section and the corner
    document.body.classList.add("em-glide");
    const t = setTimeout(() => document.body.classList.remove("em-glide"), 320);
    return () => clearTimeout(t);
  }, [pip]);

  /** A still of the frame at the playhead: the main-line clip there, at its moment (or the first card, before). */
  const stillNow = (cs = live.current.cards) => {
    const e = engine();
    const head = e?.head ?? 0;
    const c = e?.edit.clips.find((x) => x.start <= head + 1e-3 && head < x.start + x.dur && x.kind !== "audio" && x.kind !== "text" && bestCard(x, cs));
    if (c && (c.src || c.film)) return c.kind === "still" ? small(c.src ?? c.film, 960) : small(c.film, 960, c.in + (head - c.start) * (c.speed ?? 1));
    return cs[0] ? thumb(cs[0]) : "";
  };
  const showPicture = (on: boolean) => document.body.classList.toggle("fb-edit-shown", on);

  /* ---------- the Studio's chrome grows out of the board's ---------- */
  const growChrome = (studio: HTMLElement) => {
    if (reduced()) return;
    const from = startRects.current;
    const opts = (delay = 0, ms = MS): KeyframeAnimationOptions => ({ duration: ms, delay, easing: EASE, fill: "both" });
    const out: Animation[] = [];
    const lib = studio.querySelector<HTMLElement>(".st-lib"),
      rail = studio.querySelector<HTMLElement>(".el-rail"),
      tl = studio.querySelector<HTMLElement>(".st-tl"),
      bar = studio.querySelector<HTMLElement>(".st-bar"),
      barL = studio.querySelector<HTMLElement>(".el-bar-l");
    const inset = (b: DOMRect, d: DOMRect, r = 16) =>
      `inset(${Math.max(0, d.top - b.top)}px ${Math.max(0, b.right - d.right)}px ${Math.max(0, b.bottom - d.bottom)}px ${Math.max(0, d.left - b.left)}px round ${r}px)`;
    // the library card: the Structure card resizing into it while what is on it cross-fades
    const r = rail?.getBoundingClientRect(),
      l = lib?.getBoundingClientRect();
    if (r) {
      const card = { x: r.left, y: r.top, w: (l && l.width > 1 ? l.right : r.right) - r.left, h: r.height };
      // whatever the left card is at the moment: the 64 px rail alone, the rail with its panel, or hidden (the app button)
      const nav = from.nav && from.nav.width > 2 && from.nav.height > 2 ? from.nav : new DOMRect(12, 12, 64, 41);
      out.push(studio.animate([{ clipPath: cardClip(card, nav) }, { clipPath: cardClip(card, card) }], { ...opts(), pseudoElement: "::before" }));
      for (const el of [rail, lib]) if (el) out.push(el.animate([{ clipPath: inset(el.getBoundingClientRect(), nav), opacity: 0 }, { clipPath: "inset(0px 0px 0px 0px round 0px)", opacity: 1 }], opts(0, MS)));
    }
    if (tl) {
      // the timeline: the tool pill and the chat bar grown; its transport row first, then the lanes rise
      const b = tl.getBoundingClientRect();
      const d = from.dock ?? new DOMRect(b.left + b.width / 2 - 250, b.bottom - 63, 500, 47);
      out.push(tl.animate([{ clipPath: inset(b, d) }, { clipPath: "inset(0px 0px 0px 0px round 16px)" }], opts()));
      const tools = tl.querySelector<HTMLElement>(".st-tools");
      if (tools) out.push(tools.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], opts(0, MS)));
    }
    // top left: the board's group widening into "Board / cut"
    if (barL && from.tl) out.push(barL.animate([{ clipPath: inset(barL.getBoundingClientRect(), from.tl, 12) }, { clipPath: "inset(0px 0px 0px 0px round 12px)" }], opts()));
    if (bar) {
      const rest = [...bar.children].filter((c) => c !== barL) as HTMLElement[];
      for (const el of rest) out.push(el.animate([{ opacity: 0 }, { opacity: 1 }], opts(0, MS)));
    }
    chromeAnims.current = out;
  };
  /**
   * Leaving (round 8, B3): the Studio's chrome folds back into the board's as one motion. The library card shrinks
   * (ease-out, from where it is) onto the Structure card's place while what is on it fades at once; the Structure
   * fades in over it only as it arrives (body.em-leaving in editmode.css), so the two never show at once.
   */
  const foldChrome = () => {
    const anims = chromeAnims.current;
    chromeAnims.current = [];
    const studio = document.querySelector<HTMLElement>("body.fb-edit .studio.el");
    document.body.classList.add("em-leaving");
    // still growing (a quick Esc), or no Studio: run the grow backwards from where it is
    if (!studio || reduced() || anims.some((a) => a.playState === "running")) return void anims.forEach((a) => a.reverse());
    anims.forEach((a) => a.cancel());
    const from = startRects.current;
    const opts = (ms = MS, delay = 0): KeyframeAnimationOptions => ({ duration: ms, delay, easing: EASE, fill: "forwards" });
    const inset = (b: DOMRect, d: DOMRect, r = 16) =>
      `inset(${Math.max(0, d.top - b.top)}px ${Math.max(0, b.right - d.right)}px ${Math.max(0, b.bottom - d.bottom)}px ${Math.max(0, d.left - b.left)}px round ${r}px)`;
    const out: Animation[] = [];
    const lib = studio.querySelector<HTMLElement>(".st-lib"),
      rail = studio.querySelector<HTMLElement>(".el-rail"),
      tl = studio.querySelector<HTMLElement>(".st-tl"),
      bar = studio.querySelector<HTMLElement>(".st-bar");
    const r = rail?.getBoundingClientRect(),
      l = lib?.getBoundingClientRect();
    if (r) {
      const card = { x: r.left, y: r.top, w: (l && l.width > 1 && !studio.classList.contains("no-lib") ? l.right : r.right) - r.left, h: r.height };
      const nav = leftPanel()?.getBoundingClientRect();
      const to = nav && nav.width > 2 && nav.height > 2 ? nav : from.nav && from.nav.width > 2 ? from.nav : new DOMRect(12, 12, 64, 41);
      out.push(studio.animate([{ clipPath: cardClip(card, card) }, { clipPath: cardClip(card, to) }], { ...opts(), pseudoElement: "::before" }));
      // what is on the card goes first, quickly, so it never shows through the Structure fading in
      for (const el of [rail, lib]) if (el) out.push(el.animate([{ opacity: 1 }, { opacity: 0 }], opts(140)));
    }
    if (tl) {
      const b = tl.getBoundingClientRect();
      const d = from.dock ?? new DOMRect(b.left + b.width / 2 - 250, b.bottom - 63, 500, 47);
      out.push(tl.animate([{ clipPath: "inset(0px 0px 0px 0px round 16px)" }, { clipPath: inset(b, d) }], opts()));
      const tools = tl.querySelector<HTMLElement>(".st-tools");
      if (tools) out.push(tools.animate([{ opacity: 1 }, { opacity: 0 }], opts(140)));
    }
    if (bar) for (const el of [...bar.children] as HTMLElement[]) out.push(el.animate([{ opacity: 1 }, { opacity: 0 }], opts(160)));
    chromeAnims.current = out;
  };
  const cardClip = (card: Rect, to: DOMRect | Rect) => {
    const t = "left" in to ? { x: to.left, y: to.top, w: to.width, h: to.height } : to;
    const ins = { t: Math.max(0, t.y - card.y), r: Math.max(0, card.x + card.w - (t.x + t.w)), b: Math.max(0, card.y + card.h - (t.y + t.h)), l: Math.max(0, t.x - card.x) };
    return `inset(${ins.t}px ${ins.r}px ${ins.b}px ${ins.l}px round 16px)`;
  };
  // the timeline's lanes: hidden until the cards land on them, rising as they do (and sinking as they lift off again)
  const lanesAnim = useRef<Animation | null>(null);
  const lanes = (on: boolean, ms = 200) => {
    const cv = document.querySelector<HTMLElement>("body.fb-edit .studio.el .st-cv");
    if (!cv) return;
    const was = lanesAnim.current;
    const from = was ? Number(getComputedStyle(cv).opacity) : on ? 0 : 1;
    was?.cancel();
    const a = (lanesAnim.current = cv.animate(
      [
        { opacity: from, transform: `translateY(${(1 - from) * 14}px)` },
        { opacity: on ? 1 : 0, transform: `translateY(${on ? 0 : 14}px)` },
      ],
      { duration: reduced() ? 0 : ms, easing: EASE, fill: "forwards" },
    ));
    if (on) void a.finished.then(() => lanesAnim.current === a && (a.cancel(), (lanesAnim.current = null)), () => {});
  };

  /* ---------- the cards: which clip each one is, where both are ---------- */
  const cardRects = (v: View, list = live.current.cards) => {
    const r = areaRect();
    return new Map(list.map((n) => [n.id, toScreen(n, v, r)]));
  };
  const thumb = (n: Node) => {
    const img = document.querySelector<HTMLImageElement>(`.world [data-id="${CSS.escape(n.id)}"] img`);
    return img?.currentSrc || img?.src || (n.src ? small(n.src, 320, n.type === "video" ? 0.5 : undefined) : "");
  };
  /** Each card's clip box on screen (the first main-line clip it stands for), once the timeline is drawn. */
  const clipBoxes = (cs = live.current.cards) => {
    const e = engine();
    const cv = document.querySelector<HTMLCanvasElement>("body.fb-edit .studio.el .st-cv canvas");
    if (!e?.mainBoxes || !cv) return null;
    const r0 = cv.getBoundingClientRect();
    if (r0.width < 40) return null;
    // where the lanes will be once they have risen (they slide up 14 px as the cards land): the slots' end state
    const wrap = cv.closest<HTMLElement>(".st-cv");
    const m = wrap ? new DOMMatrixReadOnly(getComputedStyle(wrap).transform === "none" ? undefined : getComputedStyle(wrap).transform) : null;
    const cr = new DOMRect(r0.left - (m?.m41 ?? 0), r0.top - (m?.m42 ?? 0), r0.width, r0.height);
    // the lanes' visible area: right of the lane headers, under the ruler; a clip outside it is cropped there (E4)
    const top = cr.top + (e.top ?? 26);
    const mask = { x: cr.left + HW, y: top, w: Math.max(1, cr.width - HW), h: Math.max(1, cr.bottom - top) };
    laneMask.current = mask;
    const out = new Map<string, Rect>();
    for (const b of e.mainBoxes()) {
      const card = bestCard(b.c, cs);
      if (!card || out.has(card.id)) continue;
      // where the clip really is (scrolled behind the headers or past the edge: just outside the lanes, cropped away)
      const x = Math.min(Math.max(cr.left + b.x, mask.x - b.w - 48), mask.x + mask.w + 48);
      out.set(card.id, { x, y: cr.top + b.y, w: Math.max(3, b.w), h: b.h });
    }
    return out.size ? out : null;
  };
  /** The lanes' visible area on screen, as last read by clipBoxes. */
  const laneMask = useRef<Rect | undefined>(undefined);
  const radius = (v: View) => Math.min(16, 16 * v.k);
  /** While ghosts fly, keep their ends on where the slots are now (the timeline refits, the board reflows). */
  const follow = (f: Flight, pairs: Pair[], ends: () => { card?: Map<string, Rect> | null; clip?: Map<string, Rect> | null }) => {
    let on = true;
    void f.done.then(() => (on = false));
    const tick = () => {
      if (!on) return;
      const e = ends();
      pairs.forEach((p, i) => {
        const card = e.card?.get(p.id),
          clip = e.clip?.get(p.id);
        if (card || clip) f.retarget(i, { card, clip, mask: clip ? laneMask.current : undefined });
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const hideAdd = (ids: string[]) => setHide((h) => new Set([...h, ...ids]));
  const hideDrop = (ids: string[]) => {
    setHide((h) => new Set([...h].filter((id) => !ids.includes(id))));
    // they fade in under their ghosts (their label rows with them, so nothing pops in)
    for (const id of ids) boardEl(id)?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
  };

  /* ---------- enter (or switch): the camera, the chrome, then the cards lift into the timeline ---------- */
  const prevHost = useRef<{ id: string; cards: Node[]; parked: Node[] } | null>(null);
  useEffect(() => {
    if (state.phase !== "enter") return;
    let cancelled = false;
    setBusy(true);
    setPip(false);
    pipOff.current = { x: 0, y: 0 };
    const t0 = performance.now();
    const to = fitTo();
    const prev = prevHost.current && prevHost.current.id !== host.id ? prevHost.current : null;
    prevHost.current = { id: host.id, cards: live.current.cards, parked: live.current.parked };

    if (prev) {
      // a switch: the film before goes home (its clips fly back as cards) while the camera glides to the new one
      setWas(prev.id);
      setTimeout(() => setWas((w) => (w === prev.id ? null : w)), MS + 400);
      flight.current?.f.cancel();
      flight.current = null;
      const boxes = clipBoxes(prev.cards);
      const home = to ? cardRects(to, prev.cards) : null;
      const pairs: Pair[] = [];
      if (boxes && home)
        for (const n of prev.cards) {
          const b = boxes.get(n.id),
            c = home.get(n.id);
          const src = thumb(n);
          if (b && c && src && (shown(b, SCREEN()) > 0 || shown(c, SCREEN()) > 0)) pairs.push({ id: n.id, card: c, clip: b, src, radius: radius(to!), mask: laneMask.current });
        }
      const back = fly(pairs, false);
      others.current.push(back);
      const goneIds = [...prev.cards, ...prev.parked].map((n) => n.id);
      void back.done.then(() => {
        hideDrop(goneIds);
        setTimeout(() => land(back, 60), 200);
      });
      setFramed(false);
      showPicture(false);
      engine()?.reshow?.();
      lanes(false, 160);
    }

    // the camera starts at once (on the shape the cards suggest; the Studio corrects it when it knows)
    frozen.current = true;
    if (to) {
      kq.current = zoomStep(to.k);
      glide(to);
    }
    setPoster(stillNow());
    showPicture(!prev && !!engine()?.shown);
    let grown = false,
      lifted = false;
    let ready: Map<string, Rect> | null = null,
      stable = 0;
    const wait = () => {
      if (cancelled || live.current.state.phase === "exit") return;
      const studio = document.querySelector<HTMLElement>("body.fb-edit .studio.el");
      if (studio && !grown && studio.querySelector(".st-tl")) {
        grown = true;
        // once per edit mode: switching films keeps the chrome where it is
        if (!chromeAnims.current.length) growChrome(studio);
        if (!prev && !lifted) lanes(false, 0);
      }
      if (lifted) {
        // the Studio still coming (its films not loaded yet): the chrome grows in when it is there
        if (!grown && performance.now() - t0 < 15000) requestAnimationFrame(wait);
        return;
      }
      // the boxes settle once the timeline has fitted the cut to its width: twice the same. S1: never wait for the
      // films to load: after a few frames the cards take off with what is there (their thumbnails or the board's
      // preview sketch) and land on the clips' slots as those appear (follow retargets them in the air).
      const now = clipBoxes();
      if (now && ready && [...now].every(([k, r]) => { const o = ready!.get(k); return o && Math.abs(o.x - r.x) < 0.5 && Math.abs(o.w - r.w) < 0.5 && Math.abs(o.y - r.y) < 0.5; })) stable++;
      else stable = 0;
      ready = now;
      const waited = performance.now() - t0;
      if ((ready && stable >= 1 && grown) || waited > 160) {
        lifted = true;
        lift(ready);
      }
      requestAnimationFrame(wait);
    };
    const lift = (boxes: Map<string, Rect> | null) => {
      const v = now();
      const scr = SCREEN();
      const from = cardRects(v);
      const { tl } = chrome(live.current.right);
      const pairs: Pair[] = [];
      const cs = live.current.cards;
      cs.forEach((n, i) => {
        const card = from.get(n.id)!;
        if (shown(card, scr) <= 0) return;
        // a card with no clip yet (a cut still being made) lands along the main line, in board order
        const clip = boxes?.get(n.id) ?? { x: tl.x + 72 + ((tl.w - 90) * i) / Math.max(1, cs.length), y: tl.y + 54 + 34, w: Math.max(3, (tl.w - 90) / Math.max(1, cs.length) - 2), h: 70 };
        // S1: its picture may still be on its way (iCloud, a cold cache): the board's blurred preview flies under it
        const src = thumb(n);
        const under = previewOf(n.src);
        if (src || under) pairs.push({ id: n.id, card, clip, src: src || under!, under, radius: radius(v), mask: boxes?.has(n.id) ? laneMask.current : undefined });
      });
      // the cards not in the cut are simply out of sight while the film is edited (round 8, C2: no thumbnails by the
      // frame); they fade back in when edit mode ends
      hideAdd([...cs, ...live.current.parked].map((n) => n.id));
      setFramed(true);
      setPoster(stillNow());
      const f = fly(pairs, true);
      flight.current = { f, ids: pairs.map((p) => p.id), pairs };
      // they land on the slots as they are at the end, not as they were when they took off
      follow(f, pairs, () => ({ clip: clipBoxes() }));
      // the lanes rise under the cards as they land
      setTimeout(() => !cancelled && live.current.state.phase !== "exit" && lanes(true, 240), pairs.length ? Math.max(0, MS - 160) : 0);
      void f.done.then(() => {
        if (flight.current?.f !== f || !f.forward || live.current.state.phase !== "enter") return;
        land(f);
        flight.current = null;
        setBusy(false);
        onPhase("on");
      });
    };
    requestAnimationFrame(wait);
    return () => void (cancelled = true);
  }, [state.phase, state.at]); // eslint-disable-line

  // the Studio knows the frame's shape now: fit to it if it is not the one guessed
  const arSeen = useRef(ar);
  useEffect(() => {
    if (Math.abs(arSeen.current - ar) < 0.01) return;
    arSeen.current = ar;
    if (state.phase !== "exit") fit();
  }, [ar]); // eslint-disable-line

  /* ---------- exit: the clips fly home as cards, in the cut's order, and the chrome folds back ---------- */
  useEffect(() => {
    if (state.phase !== "exit") return;
    // em-leaving first: the Structure's fade-in takes its later timing (editmode.css) from the same style change
    document.body.classList.add("em-leaving");
    document.body.classList.remove("fb-edit-chrome", "fb-edit-pip");
    setPip(false);
    undim(true);
    document.body.classList.remove("em-focus");
    stageRef.current = "browse";
    // where the board will be: as it was before, unless the film is not in that view (then the film, framed)
    setBusy(true);
    const r = areaRect();
    const was = state.from;
    let to = state.stay ? now() : was;
    const s = toScreen(live.current.host, was, r);
    if (!state.stay && shown(s, { x: r.left, y: r.top, w: r.width, h: r.height }) < 0.5) {
      const pad = Math.min(96, Math.max(40, Math.min(r.width, r.height) * 0.08));
      const free = { x: r.left, y: r.top, w: r.width, h: r.height - 72 };
      to = fitView(live.current.host, free, r, pad, 1);
    }
    dbg.exit = { from: was, to };
    // the cards' places once the board is back (the section's flow has put them in the cut's order)
    const home = cardRects(to);
    // where each one starts: in the air (turned round where it is), or on its clip
    const air = flight.current;
    const inAir = new Map<string, Rect>();
    if (air) {
      air.pairs.forEach((p, i) => {
        const prog = (air.f.anims[i]?.effect?.getComputedTiming().progress as number | null) ?? (air.f.forward ? 1 : 0);
        inAir.set(p.id, lerp(p.card, p.clip, prog));
      });
      air.f.cancel();
      flight.current = null;
    }
    for (const o of others.current) o.cancel();
    others.current = [];
    const lifted = hide.size > 0;
    const boxes = lifted ? clipBoxes() : null;
    const scr = SCREEN();
    const pairs: Pair[] = [];
    if (lifted) {
      // in the cut's order, so the stagger reads as the film going back onto the board
      const rank = new Map<string, number>();
      (engine()?.mainBoxes?.() ?? []).forEach((x, i) => {
        const c = bestCard(x.c, live.current.cards);
        if (c && !rank.has(c.id)) rank.set(c.id, i);
      });
      const order = [...live.current.cards].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
      for (const n of order) {
        const card = home.get(n.id)!;
        const start = inAir.get(n.id) ?? boxes?.get(n.id);
        if (!start || (shown(card, scr) <= 0 && shown(start, scr) <= 0)) continue;
        const src = thumb(n);
        if (src) pairs.push({ id: n.id, card, clip: start, src, radius: radius(to), mask: inAir.has(n.id) ? undefined : laneMask.current });
      }
    }
    // the picture gives way to a still of the same frame, which fades as the cards arrive
    setPoster(stillNow());
    showPicture(false);
    lanes(false, 160);
    foldChrome();
    setFramed(false);
    // a double-click on empty board leaves the camera where it is (E2)
    if (!state.stay) glide(to);
    const f = fly(pairs, false);
    // home is where each card is once the board is back (the section's flow may still put them in the cut's order)
    follow(f, pairs, () => ({ card: cardRects(to, live.current.cards) }));
    let gone = false;
    const finish = () => {
      if (gone) return;
      gone = true;
      hideDrop([...hide]);
      // the ghosts stay on top while the cards fade in under them, then go (no dip in between)
      setTimeout(() => (land(f, 60), setBusy(false)), 200);
      // the cards fade in under their ghosts: then edit mode is over
      setTimeout(() => onPhase("done"), 280);
    };
    void f.done.then(finish);
    // the chrome folds back at the same pace; never wait past it
    const t = setTimeout(finish, MS + 360);
    return () => clearTimeout(t);
  }, [state.phase, state.at]); // eslint-disable-line

  useEffect(
    () => () => {
      cancelAnimationFrame(glideRaf.current);
      flight.current?.f.cancel();
      for (const o of others.current) o.cancel();
    },
    [],
  );

  /* ---------- the corner player: drag it anywhere, click it to go back to the film ---------- */
  const pipDown = (ev: React.PointerEvent) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const sx = ev.clientX,
      sy = ev.clientY,
      o0 = { ...pipOff.current };
    let moved = false;
    const mv = (e: PointerEvent) => {
      if (!moved && Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy) < 4) return;
      moved = true;
      pipOff.current = { x: o0.x + e.clientX - sx, y: o0.y + e.clientY - sy };
      place();
      setPipTick((x) => x + 1);
    };
    const up = () => {
      removeEventListener("pointermove", mv);
      removeEventListener("pointerup", up);
      if (!moved) fit();
    };
    addEventListener("pointermove", mv);
    addEventListener("pointerup", up);
  };
  const [, setPipTick] = useState(0);

  /* ---------- the board under it: the cut's cards are off the board, the section is the frame ---------- */
  // Straight on the elements first (a change to a style sheet restyles the whole page: a stall mid-flight); the sheet
  // follows once things are still, for cards the board draws later (scrolled into view).
  const applied = useRef(new Set<string>());
  useLayoutEffect(() => {
    for (const id of hide) boardEl(id)?.style.setProperty("visibility", "hidden");
    for (const id of applied.current) if (!hide.has(id)) boardEl(id)?.style.setProperty("visibility", "visible");
    applied.current = new Set(hide);
  }, [hide]);
  const [late, setLate] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const t = setTimeout(() => {
      setLate(new Set(hide));
      for (const el of document.querySelectorAll<HTMLElement>(".world [data-id]")) if (el.style.visibility === "visible") el.style.removeProperty("visibility");
    }, MS + 500);
    return () => clearTimeout(t);
  }, [hide]);
  const vr = viewerRect(host, ar);
  /**
   * C1 (round 8): the section IS the frame while it is edited: its box takes exactly the frame's place (an upright
   * film's section narrows to it too), so no dark box shows round or under the picture. Set on the element with
   * !important and asserted on every render, not only when `framed` changes: React rewrites the section's height
   * (without the priority) whenever the board reflows it, and a restore left over from leaving a moment ago used to
   * land after a quick re-entry. That is why the box came back only sometimes.
   */
  useLayoutEffect(() => {
    const el = host.type === "section" ? boardEl(host.id) : null;
    if (!el) return;
    const want = framed ? { left: vr.x, width: vr.w, height: vr.h } : { left: host.x, width: host.w, height: host.h };
    const pri = framed ? "important" : "";
    const same = (["left", "width", "height"] as const).every((k) => el.style.getPropertyValue(k) === `${want[k]}px` && el.style.getPropertyPriority(k) === pri);
    if (same) return;
    el.style.transition = `height ${MS}ms ${EASE}, left ${MS}ms ${EASE}, width ${MS}ms ${EASE}`;
    for (const k of ["left", "width", "height"] as const) el.style.setProperty(k, `${want[k]}px`, pri);
  });
  /** Each host's own box on the board, for giving it back when edit mode lets go of it. */
  const boxes = useRef(new Map<string, { x: number; w: number; h: number }>());
  boxes.current.set(host.id, { x: host.x, w: host.w, h: host.h });
  useEffect(() => {
    const id = host.id;
    return () => {
      const b = boxes.current.get(id);
      setTimeout(() => {
        const el = boardEl(id);
        // edited again in the meantime (a quick re-entry): the new edit mode owns the box now
        if (!el || el.style.getPropertyPriority("height") === "important") return;
        el.style.removeProperty("transition");
        if (b) for (const [k, v] of [["left", b.x], ["width", b.w], ["height", b.h]] as const) el.style.setProperty(k, `${v}px`);
      }, MS + 100);
    };
  }, [host.id]);
  const sel = (id: string) => `.world [data-id="${CSS.escape(id)}"]`;
  const css = [
    late.size ? `${[...late].map(sel).join(",")} { visibility: hidden; }` : "",
    // C1: the frame's box, for a section the board draws again later (scrolled back into view); added once things are
    // still, as the hidden cards are
    host.type === "section" && framed && late.size ? `${sel(host.id)} { left: ${vr.x}px !important; width: ${vr.w}px !important; height: ${vr.h}px !important; }` : "",
    // a lone clip is its own viewer
    host.type !== "section" && framed ? `${sel(host.id)} { visibility: hidden; }` : "",
    // the frame is the board's own: clicks on it go to the board (pan, double-click to fit), not to the section
    // the film's name is already in the crumb at the top: none over its frame (round 11)
    `${sel(host.id)} > .section-title, ${sel(host.id)} .fl-label, ${sel(host.id)} > .label { visibility: hidden; pointer-events: none; }`,
    // a lone clip is the film: the section round it does not name it over the frame either
    host.type !== "section" && host.in ? `${sel(host.in)} > .section-title { visibility: hidden; pointer-events: none; }` : "",
    // E8: nor its outline (a double-click there fitted the section to its cards, hidden in the timeline: it crept up)
    `${sel(host.id)} > .section-edge, ${sel(host.id)} > .section-edge * { pointer-events: none !important; }`,
    // E1 (S5): one dark, even dim on the rest of the board (not the film's own section); only a hovered card lifts
    // on black nothing answers the pointer: a click there brings the board back first
    `body.fb-edit.em-focus:not(.em-undim) .world > :not([data-id="${host.id.replace(/["\\]/g, "\\$&")}"]), body.fb-edit.em-focus:not(.em-undim) .world > :not([data-id="${host.id.replace(/["\\]/g, "\\$&")}"]) * { pointer-events: none !important; }`,
    `body.fb-edit.em-focus:not(.em-undim) .world > [data-id]:not([data-id="${host.id.replace(/["\\]/g, "\\$&")}"]) { filter: var(--em-dim); }`,
    `body.fb-edit:not(.em-undim) .world > [data-id]:not(:hover):not([data-id="${host.id.replace(/["\\]/g, "\\$&")}"]) { filter: var(--em-dim); }`,
  ].join("\n");

  // focus (E1): one subtle dim on the board's cards while editing (editmode.css), the same while the film plays
  // V6: Play brings the film back. When it starts while the film's frame is off screen or only partly on it, the
  // board glides (about 400 ms) until the frame sits whole above the timeline: a pan, or a fit when it is too big
  // for the room. Only on the moment Play starts, so a pan while it plays is the user's (the corner player takes over).
  const wasPlaying = useRef(false);
  useEffect(() => {
    const t = setInterval(() => {
      stageNow();
      const playing = !!(engine() as { playing?: boolean } | undefined)?.playing;
      document.body.classList.toggle("fb-edit-playing", playing);
      // never a still while the film plays: once it has drawn a real frame, the picture shows (never before: it is black)
      const b = document.body.classList;
      if (b.contains("fb-edit-framed") && !b.contains("fb-edit-shown") && engine()?.shown) showPicture(true);
      const started = playing && !wasPlaying.current;
      if (started) letGo.current = false;
      wasPlaying.current = playing;
      if (!started || !area || live.current.state.phase !== "on") return;
      const v = now();
      const s = toScreen(viewerRect(live.current.host, live.current.ar), v, areaRect());
      const { free } = chrome(live.current.right);
      const m = 16;
      const room = { x: free.x + m, y: free.y + m, w: free.w - m * 2, h: free.h - m * 2 };
      const inside = s.x >= room.x - 1 && s.y >= room.y - 1 && s.x + s.w <= room.x + room.w + 1 && s.y + s.h <= room.y + room.h + 1;
      if (inside) return;
      pipOff.current = { x: 0, y: 0 };
      if (s.w > room.w || s.h > room.h) {
        const to = fitTo();
        if (to) glide(to, 400);
        return;
      }
      const dx = s.x < room.x ? room.x - s.x : s.x + s.w > room.x + room.w ? room.x + room.w - (s.x + s.w) : 0;
      const dy = s.y < room.y ? room.y - s.y : s.y + s.h > room.y + room.h ? room.y + room.h - (s.y + s.h) : 0;
      glide({ ...v, x: v.x + dx, y: v.y + dy }, 400);
    }, 60);
    return () => (clearInterval(t), document.body.classList.remove("fb-edit-playing"));
  }, [area]); // eslint-disable-line react-hooks/exhaustive-deps
  const { s: pipBox } = pip ? frameAt(view) : { s: null };
  return (
    <>
      <style>{css}</style>
      {poster ? <div className="em-poster" style={{ backgroundImage: `url("${poster.replace(/"/g, "%22")}")` }} /> : null}
      {pip ? (
        <button className="em-back" style={backStyle(right)} onClick={fit} title="Back to the film  ⇧1">
          Back to the film
        </button>
      ) : null}
      {pip && pipBox ? <div className="em-pip-hit" style={{ left: pipBox.x, top: pipBox.y, width: pipBox.w, height: pipBox.h }} onPointerDown={pipDown} title="Drag to move it, click to go back to the film" /> : null}
    </>
  );
}

const boardEl = (id: string) => document.querySelector<HTMLElement>(`.world [data-id="${CSS.escape(id)}"]`);

/** The board's left panel (Structure, or the panel card beside the rail): the Library grows out of it. */
const leftPanel = () => document.querySelector<HTMLElement>(".sidebar.fl-structure") ?? document.querySelector<HTMLElement>(".sidebar");

/** The pill sits over the middle of the free room, just above the timeline. */
const backStyle = (right: number): React.CSSProperties => {
  const { free } = chrome(right);
  return { left: free.x + free.w / 2, top: free.y + free.h - 45 };
};
