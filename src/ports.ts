import { filmOfCard } from "./filmSync";
import { MODELS, modelOf } from "./make";
import type { Node, Wire } from "./types";

/**
 * Nodes and ports, after ElevenLabs Flows. A made picture or clip (and a made sound waiting to be made) takes inputs
 * on its left edge, one round port per kind of input its model takes; every card has one output port on its right.
 * A wire into a made node carries the input's role in its `label` (start_frame, images, reference_videos, text...),
 * which is what `startVersions` in App.tsx already reads. Positions are in board units, so wires and ports agree.
 */

export type PortKind = "picture" | "video" | "sound" | "text";
export type Port = { role: string; kind: PortKind; name: string };

/** The prompt band under a made node (board units). */
export const FOOT = 64;
/** The output handle's size (a small ring, round 4), and its hit area around it. */
export const PORT = 12;
export const PORT_HIT = 28;
/** How far outside the node's edge the output handle's centre sits. */
const OUT = 14;

const PICTURE_ROLES = ["images", "reference_images", "image"];
const VIDEO_ROLES = ["video", "reference_videos", "source_video"];

/** A node that waits for a prompt and runs: a made picture or clip, or a made sound. */
export const isMade = (n: Node) => !!n.made || (n.type === "audio" && !!n.say);

/**
 * The tabs on a node's left edge (round 21): one per piece a picture or clip can have, top to bottom. Each is both an
 * input you wire into and a view of that piece (see src/NodeTabs.tsx). Every picture and clip has all four (a piece it
 * lacks is greyed), a made sound has its sound and its prompt, other cards have none.
 */
export type TabId = "picture" | "clip" | "sound" | "prompt";
export const TAB_KIND: Record<TabId, PortKind> = { picture: "picture", clip: "video", sound: "sound", prompt: "text" };
export const TAB_NAME: Record<TabId, string> = { picture: "Picture", clip: "Clip", sound: "Sound", prompt: "Prompt" };
export const tabsOf = (n: Node): TabId[] =>
  ((n.type === "image" || n.type === "video") && !n.whole) || freshMade(n) ? ["picture", "clip", "sound", "prompt"] : n.type === "audio" ? ["sound", "prompt"] : [];
/**
 * Round 7: a made picture, clip or sound with nothing made yet (no version with a file or a job). Its tabs are always
 * Picture, Clip, Sound and Prompt, and the open tab is what its Run makes: clicking Picture, Clip or Sound turns it into that kind.
 */
export const freshMade = (n: Node) =>
  (!!n.made || (n.type === "audio" && !!n.say)) && !n.src && n.status !== "running" && n.status !== "queued" && !n.versions?.some((v) => v.src || v.status);
/** The kind a tab makes (Prompt makes text). */
export const kindOfTab = (t: TabId): MadeKind | null => (t === "picture" ? "picture" : t === "clip" ? "clip" : t === "sound" ? "sound" : null);
export const tabOfKindMade = (k: MadeKind): TabId => (k === "picture" ? "picture" : k === "clip" ? "clip" : "sound");
/** The tab a port kind lands on. */
export const tabOfKind = (k: PortKind): TabId => (k === "picture" ? "picture" : k === "video" ? "clip" : k === "sound" ? "sound" : "prompt");
/**
 * Round 9: the tabs are a row on top of the card, inside a frame around it (src/NodeTabs.tsx), no longer a pill on its
 * left edge. TAB_ROW is the room the row takes over the card on screen (px, the same at every zoom).
 */
export const TAB_ROW = 34;
/** Where a wire into tab `t` of `n` lands: the card's input dot, the middle of its left edge (the tab is told by the wire's colour and its tag). */
export function tabAt(n: Node, _t?: TabId): { x: number; y: number } {
  return { x: n.x, y: n.y + realH(n) / 2 };
}

const SOUND_ROLES = ["audio", "reference_audios"];

/** The inputs a node takes, top to bottom (the prompt's text input last). A real picture or clip takes any piece: wired in, it is remade with it. */
export function inputsOf(n: Node): Port[] {
  if (takesContext(n)) return [CONTEXT];
  if (n.type === "audio" && n.say) return [{ role: "text", kind: "text", name: "Prompt" }];
  if (!n.made) {
    if (!tabsOf(n).length) return [];
    return [
      { role: "images", kind: "picture", name: "Picture" },
      { role: "reference_videos", kind: "video", name: "Clip" },
      { role: "audio", kind: "sound", name: "Sound" },
      { role: "text", kind: "text", name: "Prompt" },
    ];
  }
  const roles = modelOf(n.made.model)?.refs ?? [];
  const out: Port[] = [];
  if (roles.includes("start_frame")) out.push({ role: "start_frame", kind: "picture", name: "Start frame" });
  if (roles.includes("end_frame")) out.push({ role: "end_frame", kind: "picture", name: "End frame" });
  const pic = PICTURE_ROLES.find((r) => roles.includes(r));
  if (pic) out.push({ role: pic, kind: "picture", name: pic === "image" ? "Picture" : "Reference pictures" });
  const vid = VIDEO_ROLES.find((r) => roles.includes(r));
  if (vid) out.push({ role: vid, kind: "video", name: vid === "reference_videos" ? "Reference clips" : "Clip" });
  const snd = SOUND_ROLES.find((r) => roles.includes(r));
  if (snd) out.push({ role: snd, kind: "sound", name: "Sound" });
  out.push({ role: "text", kind: "text", name: "Prompt" });
  return out;
}

/** A Text node (a plain note) takes anything wired into it as context for its Run: one port, left edge, middle. */
export const takesContext = (n: Node) => n.type === "note" && !!n.plain;
export const CONTEXT: Port = { role: "context", kind: "text", name: "Context" };

/** Does this node take wires into its tabs (a picture, a clip, a made sound)? */
export const tabbed = (n: Node) => tabsOf(n).length > 0;

/** What a node gives out of its right port. */
export function outputOf(n: Node): PortKind | null {
  if (n.type === "image" || n.type === "doc" || n.type === "swatch") return "picture";
  if (n.type === "video") return "video";
  if (n.type === "audio" || n.type === "sound") return "sound";
  if (n.type === "note" || n.type === "text" || n.type === "link") return "text";
  return null;
}

/** The part of a film a card plays (a clip node: all of it; a shot card: its stretch of its film), or null. */
export function filmPart(n: Node): { film: string; from: number; to: number } | null {
  if (n.type === "video" && n.src && !n.whole) return { film: n.src, from: 0, to: Infinity };
  const film = n.type === "image" && n.shot && !n.shot.still ? filmOfCard(n) : undefined;
  if (!film) return null;
  const from = Number(n.shot!.start) || 0;
  return { film, from, to: from + Math.max(0.1, Number(n.shot!.seconds) || 2) };
}

/** What flows down a wire, named after the tab it lands on. */
export type Flow = "picture" | "clip" | "sound" | "text";
export const FLOW_OF: Record<PortKind, Flow> = { picture: "picture", video: "clip", sound: "sound", text: "text" };
export const KIND_OF: Record<Flow, PortKind> = { picture: "picture", clip: "video", sound: "sound", text: "text" };

/**
 * Does `n` have something of this kind to give down a wire? A clip gives a picture (its frame at its start), a clip
 * and its sound; a shot card the same from its film; a picture only its picture; a sound its sound; a note, a Text
 * node or a link their text, a real shot its deconstruction and a made node its prompt.
 */
export function gives(n: Node, kind: Flow): boolean {
  if (kind === "picture") return ((n.type === "image" || n.type === "video") && !!n.src && !n.whole) || n.type === "doc" || n.type === "swatch";
  if (kind === "clip") return !!filmPart(n);
  if (kind === "sound") {
    if (n.type === "audio") return !!n.src;
    if (n.made && !(n.made.kind === "video" && !!n.src && n.made.params?.generate_audio !== false)) return false;
    // a clip with no sound in its file (Pinterest and Cosmos clips often have none): nothing to give (round 6, N8)
    const part = filmPart(n);
    return !!part && !silentFilms.has(part.film);
  }
  if (n.type === "note" || n.type === "text") return !!n.text?.trim();
  if (n.type === "link") return !!n.url;
  if (n.made) return !!n.made.prompt?.trim();
  if (n.type === "audio") return !!(n.say?.text?.trim() || n.prompt?.trim());
  return !!deconstruct(n);
}

/**
 * Films known to have no sound: no audio stream, or only digital silence (`GET /api/probe`, ffprobe and volumedetect).
 * Filled by `useProbe` in src/NodeTabs.tsx as cards show; read synchronously by `gives`.
 */
export const silentFilms = new Set<string>();

/** A short reason a source cannot fill an input of this kind ("No sound in this"). */
export const lacks = (kind: Flow) => `No ${kind === "text" ? "text or prompt" : kind} in this`;

/** Can a port of this kind take what comes out of `from`? (A Text node's context port takes anything it has.) */
export const takes = (port: Port, from: Node) => {
  if (port.role === "context") return (["text", "picture", "clip", "sound"] as Flow[]).some((k) => gives(from, k));
  return gives(from, FLOW_OF[port.kind]);
};

/** Measured facts on a shot: not part of what it looks like. */
const MEASURED = new Set(["start", "seconds", "level", "words", "sounds", "hit", "stems", "db", "sync", "at", "film", "still", "beat", "needs", "role", "cut"]);
const none = (v: unknown) => v === undefined || v === null || /^\s*(none|n\/a|-|)\s*$/i.test(String(v));
/**
 * A real shot's deconstruction prompt: what the picture is, written as a prompt a generator could use. Its own
 * picture prompt when it has one (a breakdown fills `prompt`), else its shot facts as sentences. Empty when the shot has
 * no facts yet (Claude fills them through "Fill missing shot facts"); never made up here.
 */
export function deconstruct(n: Node, kind?: "image" | "video"): string {
  if (n.made) return "";
  // for a picture: only what it looks like (no movement, sound or voice)
  const still = kind === "image";
  const motion = n.motion?.text && !n.motion.from && !still ? n.motion.text : "";
  if (n.prompt?.trim()) return [n.prompt.trim(), motion].filter(Boolean).join("\n\n");
  const f = n.shot;
  if (!f) return "";
  const look = ["what", "camera", "light"].filter((k) => !none(f[k])).map((k) => String(f[k]).trim().replace(/\.?$/, "."));
  if (!look.length) return "";
  const rest: string[] = [];
  if (!none(f.text)) rest.push(`On screen: ${String(f.text).trim()}.`);
  if (!none(f.voice) && !still) rest.push(`Voice: ${String(f.voice).trim()}.`);
  if (!none(f.sound) && !still) rest.push(`Sound: ${String(f.sound).trim()}.`);
  for (const [k, v] of Object.entries(f)) if (!MEASURED.has(k) && !["what", "camera", "light", "text", "voice", "sound"].includes(k) && !none(v) && typeof v === "string") rest.push(`${k[0].toUpperCase()}${k.slice(1)}: ${v.trim()}.`);
  return [[...look, ...rest].join(" "), motion].filter(Boolean).join("\n\n");
}

/** Wires into a node that carry a piece (a label: the input they fill). */
export const inWires = (n: Node, wires: Wire[]) => wires.filter((w) => w.to === n.id && !!w.label);

/**
 * The extra height under a node. The prompt band under made nodes is gone (round 4: prompting is in the chat bar, the
 * Prompt tab and Details), so nothing hangs under a card any more; kept so callers stay simple.
 */
export const footOf = (_n: Node, _wires?: Wire[]) => 0;

/** Where input port `i` of `n` sits (its centre): on the tab of its kind. */
export function inPortAt(n: Node, i: number, list = inputsOf(n)): { x: number; y: number } {
  const port = list[i];
  if (port?.role === "context") return { x: n.x - OUT, y: n.y + realH(n) / 2 };
  return tabAt(n, tabOfKind(port?.kind ?? "text"));
}

/**
 * Round 7 (I5): a card drawn taller than its stored height (a note or Text node grown with its text, a Prompt tab grown
 * with its words): its real height, so the wire port stays at the middle of what you see. Set by src/Item.tsx.
 */
const realHs = new Map<string, number>();
const realHListeners = new Set<() => void>();
let realHVersion = 0;
export function setRealH(id: string, h: number | null) {
  const was = realHs.get(id);
  if (h === null ? was === undefined : was !== undefined && Math.abs(was - h) < 1) return;
  if (h === null) realHs.delete(id);
  else realHs.set(id, h);
  realHVersion++;
  realHListeners.forEach((f) => f());
}
export const realH = (n: Node) => realHs.get(n.id) ?? n.h;
export const realHStore = { subscribe: (f: () => void) => (realHListeners.add(f), () => void realHListeners.delete(f)), version: () => realHVersion };

/** Where a node's output handle sits (its centre): the middle of its right edge (its real height). */
export function outPortAt(n: Node): { x: number; y: number } {
  return { x: n.x + n.w + OUT, y: n.y + realH(n) / 2 };
}
/** Round 7 (I6): where a wire leaves a card while its port ring is hidden: on the card's right edge, never in the air. */
export function outEdgeAt(n: Node): { x: number; y: number } {
  return { x: n.x + n.w, y: n.y + realH(n) / 2 };
}

/**
 * The role a wire from `from` into `to` plays: its label when it names one of `to`'s inputs, else the input a new
 * wire of that kind would fill (a still into a clip maker is its start frame while that is free).
 */
export function roleOf(from: Node, to: Node, wires: Wire[], label?: string): Port | undefined {
  let list = inputsOf(to);
  if (label) {
    const p = list.find((x) => x.role === label);
    if (p) return p;
    // dropped on a tab: only the inputs of that tab's kind
    const kind = (["picture", "video", "sound", "text"] as PortKind[]).find((k) => k === label);
    if (kind) list = list.filter((x) => x.kind === kind);
  }
  const busy = new Set(wires.filter((w) => w.to === to.id && w.from !== from.id && w.label).map((w) => w.label));
  const fit = list.filter((p) => takes(p, from));
  // pictures fill the start frame, then the end frame, then the references
  return fit.find((p) => p.role === "start_frame" && !busy.has(p.role)) ?? fit.find((p) => p.role === "end_frame" && !busy.has(p.role)) ?? fit.find((p) => p.role !== "start_frame" && p.role !== "end_frame") ?? fit[0];
}

/** The first model of a kind that ElevenLabs takes now, from a list of ids in order of preference. */
export const firstModel = (kind: "image" | "video", ids: string[]) => ids.find((id) => MODELS[kind].some((m) => m.id === id));

/** Models for a utility row of the Add node menu (only those ElevenLabs takes now). */
export const UTILITY = {
  upscalePicture: ["topaz-image-upscale-v2"],
  removeBackground: ["birefnet-v2-bg-removal"],
  editClip: ["kling-o3-edit-video", "kling-4-edit-video", "kling-omni-edit-video", "flux-3-edit-video"],
  extendClip: ["bytedance-seedance-v2.5-extend", "gemini-omni-1.2-flash-extend", "gemini-omni-1.1-flash-extend"],
  upscaleClip: ["topaz-video-upscale-v2"],
} as const;

/** A short name for what a node is, for the label over it. */
export function kindName(n: Node): string {
  if (n.made) {
    const m = modelOf(n.made.model);
    if (m?.utility) return m.name.replace(/^(Topaz|Image|Video) /, "");
    return n.made.kind === "video" ? "Clip" : "Image";
  }
  if (n.type === "audio") return n.say?.kind === "voice" ? "Speech" : n.say?.kind === "music" ? "Music" : n.say ? "Sound effect" : "Sound";
  // a shot of a film is a clip of it (it plays its part of the film); a still alone is a picture
  if (n.type === "image") return n.shot && !n.shot.still ? "Clip" : "Image";
  // a clip is a clip however it came onto the board (dragged out of the Studio, footage, a copied shot card)
  if (n.type === "video") return n.whole ? "Film" : "Clip";
  if (n.type === "note" && n.plain) return "Text";
  return { note: "Note", text: "Text", link: "Link", swatch: "Colour", doc: "Document", sound: "Sound", generate: "Prompt", section: "Section" }[n.type] ?? n.type;
}

/* ---------- Round 5 (B20): a wire dropped on empty board makes an undecided made node ---------- */

/** What a made node will be: a picture, a clip or a sound. */
export type MadeKind = "picture" | "clip" | "sound";
/** The fast path of intent: clip only when the words clearly ask for motion (clips cost far more), sound when they ask for sound. */
const CLIP_WORDS = /\b(video|videos|clip|clips|animate[sd]?|animation|make (it|them|him|her) move|in motion|moving shot|camera (push(es)?|pull(s)?|pan(s)?|tilt(s)?|dolly|dollies|orbit(s)?|track(s)?|move(s)?)|push(es)? in|pull(s)? (back|out)|slow[- ]?motion|slo-?mo|time-?lapse|\d+\s?(s|sec|secs|seconds) (long|clip|video))\b/i;
/**
 * Round 7 (I2): words that describe something you hear. Counted against words that describe something you see, so a
 * shot's facts with a "Sound:" line stay a picture and "a male voice grunt ... close-miked and dry" is a sound.
 */
const SOUND_WORDS = /\b(sound|sounds|sfx|voice|voiced|voiceover|voice-over|narrat\w*|music|musical|song|score|soundtrack|beat|beats|jingle|melody|ambien\w*|atmos|room tone|whoosh\w*|swoosh\w*|foley|audio|says|saying|said|speak\w*|sing\w*|whisper\w*|shout\w*|scream\w*|yell\w*|grunt\w*|groan\w*|moan\w*|gasp\w*|sigh\w*|breath\w*|exhale\w*|inhale\w*|pant\w*|cough\w*|laugh\w*|giggl\w*|sob\w*|hum|humming|footsteps?|knock\w*|thud\w*|bang\w*|crash\w*|clang\w*|rumbl\w*|creak\w*|hiss\w*|buzz\w*|beep\w*|click\w*|chime\w*|ring(ing|s)?|thunder|drone|riser|stinger|impact|reverb|echo\w*|muffled|loud|quiet|close[- ]?mi(c|k)(ed|ked|'d)?|mic(ed|ked)?|in stereo|mono|bpm|tempo|piano|guitar|drums?|bass line|synth\w*|strings|orchestra\w*|choir)\b/gi;
const SEE_WORDS = /\b(shot|frame|framing|camera|lens|light|lighting|lit|colou?r\w*|wide|close-up|closeup|portrait|photo\w*|picture|image|scene|background|foreground|wearing|dressed|composition|depth of field|bokeh|golden hour|sunset|sunrise|cinematic|style|illustration|poster|render\w*|aspect)\b/gi;
const count = (re: RegExp, t: string) => (t.match(re) ?? []).length;
/** The kind the words ask for, from the fast path; null when they do not say (the default then is a picture). */
export function intentOf(text: string): MadeKind | null {
  if (CLIP_WORDS.test(text)) return "clip";
  const hear = count(SOUND_WORDS, text);
  if (hear && hear >= count(SEE_WORDS, text)) return "sound";
  return null;
}
/**
 * Which sound the words ask for (round 7, I2): a voice when a person says words in quotes, music when they ask for
 * music, else an effect (a grunt, a breath, footsteps: human sounds without words are effects).
 */
export function soundKindOf(text: string): "voice" | "effect" | "music" {
  if (/["“”«»]\s*[A-Za-zÀ-ÿ][^"“”«»]{1,}["“”«»]/.test(text) || /\b(says?|saying|speaks?|narrat\w*|voice-?over|reads? out)\b\s*[:"“]/i.test(text)) return "voice";
  if (/\b(music|musical|song|score|soundtrack|melody|jingle|beat|bpm|tempo|piano|guitar|drums|synth\w*|orchestra\w*|choir|instrumental)\b/i.test(text) && !/\b(sfx|sound effect|grunt|footsteps?|impact|whoosh)\b/i.test(text)) return "music";
  return "effect";
}
/** The model a made sound runs on, by its kind (electron/generate.mjs makeSound). */
export const SOUND_MODEL: Record<"voice" | "effect" | "music", string> = { effect: "Eleven SFX", music: "Eleven Music", voice: "Eleven Voice" };
/** The words a card brings down a wire as text (a note, a Text node's answer, a made node's prompt, a sound's description, a link). */
export function wordsOf(n: Node): string {
  if (n.type === "note" || n.type === "text") return n.text?.trim() ?? "";
  if (n.type === "link") return [n.text, n.url].filter(Boolean).join(" ").trim();
  if (n.made) return n.made.prompt?.trim() ?? "";
  if (n.type === "audio") return (n.say?.text || n.prompt || "").trim();
  return deconstruct(n);
}
/** A short name for a card as a source ("From <name>"): its @name, its caption or title, else what it is. */
export function sourceName(n: Node): string {
  if (n.name) return `@${n.name}`;
  const cap = (n.caption ?? n.title ?? "").split("\n")[0].replace(/ · .*/, "").trim();
  if (cap) return cap.length > 40 ? `${cap.slice(0, 39)}…` : cap;
  if (n.type === "note") return n.plain ? "Text" : (n.text ?? "").split("\n")[0].slice(0, 40) || "Note";
  return kindName(n);
}
/** Words that point at the source itself ("like this", "same style"): its deconstruction goes along as text. */
export const POINTS_AT_SOURCE = /\b(like this|like that|this shot|that shot|same (style|look|feel|light|mood|vibe)|in (this|its) style|this one)\b/i;

/** The medium a node gives (its output), and the kind a made node is. */
export const sourceKind = (n: Node): MadeKind | "text" => (n.type === "audio" || n.type === "sound" ? "sound" : n.type === "video" || filmPart(n) ? "clip" : n.type === "image" || n.type === "doc" || n.type === "swatch" ? "picture" : "text");
export const madeKind = (n: Node): MadeKind => (n.type === "audio" ? "sound" : n.made?.kind === "video" ? "clip" : "picture");

/**
 * What flows down a wire from `from` into the made node `to`, by (source kind, target kind) (round 5, B20):
 * picture -> picture: a reference; picture -> clip: the start frame (the end frame when the start is taken and the model
 * takes one), else a reference; clip -> picture: its still as a reference; clip -> clip: a reference video when the
 * model takes video, else its still as the start frame; anything -> sound, and sound -> picture or clip: described as
 * text (a model that takes sound gets the sound); text and notes: text into the prompt.
 */
export function wireFor(from: Node, to: Node, wires: Wire[]): { label: string; kind: Flow } | null {
  const r = wireRule(from, to, wires);
  return refused(r) ? null : { label: r.label, kind: r.kind };
}

/* ---------- Round 6 (N12): one set of wiring rules, see AGENTS.md "Nodes, round 6" ---------- */

/** What flows down a wire: its `kind` (set where it landed), else read from older wires' labels. */
export function flowOf(w: Wire, from?: Node): Flow {
  if (w.kind) return w.kind;
  const k = w.label ?? "";
  if (k === "text" || k === "context") return "text";
  if (/audio/.test(k)) return "sound";
  if (/video/.test(k)) return "clip";
  if (["picture", "clip", "sound"].includes(k)) return k as Flow;
  return from?.type === "video" ? "clip" : from?.type === "audio" ? "sound" : "picture";
}

/**
 * The tab a wire belongs to on the node it goes into: text is Prompt, sound is Sound, a clip is Clip; a picture is
 * Picture on a node that makes pictures and Clip on one that makes clips (its start frame, end frame and reference
 * pictures), or when it is a real card's end frame. Its input chips and thumbnails show only on that tab.
 */
export function tabOfWire(to: Node, w: Wire, from?: Node): TabId {
  const list = tabsOf(to);
  const f = flowOf(w, from);
  const t: TabId = f === "text" ? "prompt" : f === "sound" ? "sound" : f === "clip" ? "clip" : w.label === "start_frame" || w.label === "end_frame" || to.made?.kind === "video" ? "clip" : "picture";
  return list.includes(t) ? t : (list[list.length - 1] ?? "prompt");
}

/**
 * What a card gives down a new wire: what its open tab shows. Its Prompt tab open: its text (a made node's prompt, a
 * real shot's breakdown prompt); its Sound tab: its sound; a clip on its Picture tab: its still. Otherwise its own
 * medium. Null when it has nothing to give.
 */
export function outFlowOf(n: Node): Flow | null {
  if (tabsOf(n).length) {
    if (n.view === "prompt" && gives(n, "text")) return "text";
    if (n.view === "sound" && gives(n, "sound")) return "sound";
    if (n.view === "picture" && filmPart(n) && gives(n, "picture")) return "picture";
  }
  const k = sourceKind(n);
  if (k === "text") return gives(n, "text") ? "text" : null;
  if (k === "picture") return gives(n, "picture") ? "picture" : gives(n, "text") ? "text" : null;
  if (k === "clip") return gives(n, "clip") ? "clip" : gives(n, "picture") ? "picture" : null;
  return gives(n, "sound") ? "sound" : gives(n, "text") ? "text" : null;
}

/** What a card is as a wire's target. Notes, links, colours, documents and sections take nothing. */
export type Target = "made-picture" | "made-clip" | "made-sound" | "real-picture" | "real-clip" | "real-sound" | "text";
export function targetOf(n: Node): Target | null {
  if (takesContext(n)) return "text";
  if (n.type === "audio") return n.say ? "made-sound" : "real-sound";
  if (n.whole) return null;
  if (n.made) return n.made.kind === "video" ? "made-clip" : "made-picture";
  if (n.type === "video" || filmPart(n)) return "real-clip";
  if (n.type === "image") return "real-picture";
  return null;
}

/** Where a wire lands: the input (`label`), what flows (`kind`) and the tab it shows on; or why it cannot. */
export type Landing = { label: string; kind: Flow; tab: TabId | null };
export type Refusal = { no: string };
export const refused = (x: Landing | Refusal | null | undefined): x is Refusal => !!x && "no" in x;

/**
 * The one wiring rule (round 6, N12). `tab` is the tab it was let go on (null: the card's body, or empty board for a
 * new node), `role` an empty slot on a made clip's Clip tab (Start frame, End frame). The body takes it into the tab that
 * makes sense: a picture into Clip as the start frame (a made picture: Picture, as a reference), a clip into Clip, a
 * sound into Sound, text into Prompt. A picture into a real card's Picture tab only duplicates it: refused.
 */
export function wireRule(from: Node, to: Node, wires: Wire[], at: { tab?: TabId | "context" | null; role?: string } = {}): Landing | Refusal {
  const target = targetOf(to);
  if (!target) return { no: "This takes no inputs" };
  const flow = outFlowOf(from);
  if (!flow) return { no: "Nothing in this to give yet" };
  if (target === "text") return { label: "context", kind: (["text", "picture", "clip", "sound"] as Flow[]).find((k) => gives(from, k)) ?? "text", tab: null };
  if (target === "real-sound") return { no: "A sound takes no inputs" };
  const ins = inputsOf(to);
  const busy = new Set(wires.filter((w) => w.to === to.id && w.from !== from.id && w.label).map((w) => w.label));
  const takesRole = (r: string) => ins.some((p) => p.role === r);
  const free = (r: string) => takesRole(r) && !busy.has(r);
  const pic = ins.find((p) => p.kind === "picture" && p.role !== "start_frame" && p.role !== "end_frame");
  const vid = ins.find((p) => p.kind === "video");
  const snd = ins.find((p) => p.kind === "sound");
  const src = sourceKind(from);
  const asText = (): Landing | Refusal =>
    // a picture, clip or sound with no words yet is read (described) by Claude when the node runs
    gives(from, "text") || src === "picture" || src === "clip" || (src === "sound" && gives(from, "sound")) ? { label: "text", kind: "text", tab: "prompt" } : { no: lacks("text") };
  const want = at.tab === "context" ? null : (at.tab ?? null);
  // an empty slot on a made clip's Clip tab: that input
  if (at.role) {
    const p = ins.find((x) => x.role === at.role);
    if (!p) return { no: "That input does not take this" };
    const k = FLOW_OF[p.kind];
    if (!gives(from, k)) return { no: lacks(k) };
    return { label: p.role, kind: k, tab: k === "text" ? "prompt" : k === "sound" ? "sound" : to.made?.kind === "video" || p.role === "start_frame" || p.role === "end_frame" ? "clip" : "picture" };
  }
  // words go into the prompt wherever they are let go
  if (flow === "text") return { label: "text", kind: "text", tab: "prompt" };
  if (want === "prompt") return asText();
  // a picture for a clip: the start frame, then the end frame (a model that takes one), then its reference pictures
  const frame = (): Landing => {
    if (free("start_frame")) return { label: "start_frame", kind: "picture", tab: "clip" };
    if (free("end_frame")) return { label: "end_frame", kind: "picture", tab: "clip" };
    if (pic) return { label: pic.role, kind: "picture", tab: "clip" };
    return { label: takesRole("start_frame") ? "start_frame" : "images", kind: "picture", tab: "clip" };
  };
  switch (target) {
    case "made-picture":
      if (want === "sound") return { no: "A picture takes no sound" };
      if (flow === "sound") return asText();
      return pic ? { label: pic.role, kind: "picture", tab: "picture" } : asText();
    case "made-clip":
      if (want === "sound" || flow === "sound") {
        if (snd && gives(from, "sound")) return { label: snd.role, kind: "sound", tab: "sound" };
        return want === "sound" ? { no: gives(from, "sound") ? "This model takes no sound" : lacks("sound") } : asText();
      }
      if (flow === "clip" && vid) return { label: vid.role, kind: "clip", tab: "clip" };
      return frame();
    case "made-sound":
      // described in words (a sound by its own words or name); speech says them
      return { label: "text", kind: "text", tab: "prompt" };
    case "real-picture":
    case "real-clip": {
      const clipCard = target === "real-clip";
      if (want === "sound" || flow === "sound") return gives(from, "sound") ? { label: "audio", kind: "sound", tab: "sound" } : { no: lacks("sound") };
      if (want === "picture") return { no: "Already a picture" };
      if (flow === "clip" && clipCard) return { no: "Already a clip" };
      if (flow === "clip") return { label: "reference_videos", kind: "clip", tab: "clip" };
      // a picture into a real card (its body or Clip tab): the end frame of a clip made from it
      return { label: "end_frame", kind: "picture", tab: "clip" };
    }
  }
  return { no: "That input does not take this" };
}

/** The roles a wire from `from` into `to` can be switched to, for the input chip's menu. */
export function rolesFor(from: Node, to: Node): { label: string; kind: Flow; name: string }[] {
  const out: { label: string; kind: Flow; name: string }[] = [];
  const ins = inputsOf(to);
  const src = sourceKind(from);
  const pic = ins.find((p) => p.kind === "picture" && p.role !== "start_frame" && p.role !== "end_frame");
  const vid = ins.find((p) => p.kind === "video");
  const snd = ins.find((p) => p.kind === "sound");
  if ((src === "picture" || src === "clip") && pic) out.push({ label: pic.role, kind: "picture", name: src === "clip" ? "Reference (its still)" : "Reference" });
  if (src === "clip" && vid) out.push({ label: vid.role, kind: "clip", name: "Reference clip" });
  if ((src === "picture" || src === "clip") && madeKind(to) === "clip") {
    out.push({ label: "start_frame", kind: "picture", name: "Start frame" });
    out.push({ label: "end_frame", kind: "picture", name: "End frame" });
  }
  if ((src === "sound" || src === "clip") && snd && gives(from, "sound")) out.push({ label: snd.role, kind: "sound", name: "Sound" });
  out.push({ label: "text", kind: "text", name: src === "text" ? "Prompt text" : "Described as text" });
  return out;
}
