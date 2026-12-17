/**
 * The board file, <data folder>/boards/<name>.json (default ~/Documents/Shutta/). Plain on purpose: Claude reads and writes it
 * directly, the canvas renders it. Key order in each node: id, type, in, x, y, w, h, then content.
 */

export type NodeType = "section" | "note" | "text" | "image" | "video" | "link" | "generate" | "sound" | "audio" | "swatch" | "doc";

/**
 * A broken-down film's sound, measured: loudness every tenth of a second (0 silent to 100 loud), the quiet stretches,
 * the words said with their times, and where the cuts are. Drawn as a strip under the film's frames.
 */
export type Audio = {
  film?: string;
  duration: number;
  env: number[];
  quiet: [number, number][];
  words: { t: number; d: number; text: string }[];
  cuts: number[];
  /** The sound in layers: the voice and the rest as their own files, the music's parts and each effect, named. */
  layers?: { voice: { src: string; env: number[] }; rest: { src: string; env: number[] }; music: SoundEvent[]; effects: SoundEvent[] } | null;
  /** The sound design, measured per film (electron/sound-study.py). The per-shot part goes onto the shots' facts. */
  study?: SoundStudy | null;
};
/**
 * A moment where the picture jumps (a cut, a flash of brightness, a zoom or scale punch) and what the sound does
 * within 100 ms of it: a hit or not, how many dB the mix rises, which stem carries it (drums, bass, other, voice).
 */
export type SyncEvent = { t: number; kind: "cut" | "flash" | "punch"; detail?: string | null; hit: boolean; db: number; stem: string | null };
/** A film's sound design, measured. dB values are against the film's loudest moment; shares are % of the energy. */
export type SoundStudy = {
  version: number;
  dur: number;
  /** Energy share per stem (drums, bass, other, voice), in %. */
  share_pct: Record<string, number>;
  /** Loudness in tenths of the film, dB against its loudest tenth. */
  arc_db: number[];
  range_db: number;
  hits: number;
  hits_per_s: number;
  /** Every hit: [time, dB rise, the stem that carries it]. */
  hit_list: [number, number, string | null][];
  cuts: number;
  cuts_with_hit_pct: number;
  hits_on_cuts_pct: number;
  /** How much of the film has music (bass and other) running under it, in %. */
  music_under_pct: number;
  bpm: number | null;
  key: string | null;
  key_conf: number;
  /** Quiet dips: [start, length, how loud what follows is (dB against the peak)]. */
  dips: [number, number, number | null][];
  /** Risers: [start, length]. */
  risers: [number, number][];
  last_big_hit_from_end: number | null;
  last_hit_ring_s: number | null;
  tail_db: number;
  end_dominant: string;
  /** Band balance, dB against the whole mix: sub, low, lowmid, mid, pres, air. */
  bands: Record<string, number>;
  fps: number;
  sync: {
    events: number;
    cuts: number;
    cuts_with_hit_pct: number | null;
    flashes: number;
    flashes_with_hit_pct: number | null;
    punches: number;
    punches_with_hit_pct: number | null;
    /** Flashes and punches together. */
    visual_with_hit_pct: number | null;
    /** Of all the sound's hits, how many land on something the picture does. */
    hits_on_picture_pct: number | null;
    hit_db_avg: number | null;
    hit_stems: Record<string, number>;
  };
  events: SyncEvent[];
};
/** One shot's sound, measured: level against the film's peak, stem mix in %, the hit at its cut, what happens inside. */
export type ShotStudy = { start: number; seconds: number; db: number | null; mix: Record<string, number>; cut: { hit: boolean; db: number; stem: string | null } | null; hits: number; events: SyncEvent[] };
/** One named sound in a film: where it starts, how long, what it is, how sure the tagger is (0 to 1). */
export type SoundEvent = { t: number; d: number; label: string; kind: "music" | "effect"; score: number };

/** A comment. `t`: on a clip, the moment it is about, in seconds from the clip's start (set in Review with C). */
/** kind (Review): must = keep this moment, out = leave it out, look = pay attention, idea = how to use it. */
/** draw (src/draw): drawn on the card with the Draw tool; `path` its strokes (0..1 of the card), `draw` the drawing it belongs to (one drawing can cover several cards), `status` pending until it is run. */
export type Comment = { by: string; text: string; at: string; t?: number; kind?: "must" | "out" | "look" | "idea" | "draw"; path?: number[][]; draw?: string; status?: "pending" | "done" };
/** A good part of a clip, in seconds from its start (Review: I and O). */
export type KeepRange = { in: number; out: number };

export type Node = {
  id: string;
  type: NodeType;
  /** The page it lives on (see BoardFile.pages). */
  page?: string;
  /** The section whose area holds this node's centre. Recomputed on every save. */
  in?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** section */
  title?: string;
  /** note, text, link note, generate prompt */
  text?: string;
  /** text */
  size?: number;
  /** text: auto width (it grows with what you type, like Figma's); missing is a fixed width (`w`), the lines wrap. */
  autoWidth?: boolean;
  /** text: the typeface (a key of FONTS in src/textStyle.ts: sans, serif, mono, display); missing is sans. */
  font?: string;
  /** text: weight 400 to 700; missing is 500. */
  weight?: number;
  /** text: line height as a multiple of the size; missing is 1.2. */
  lead?: number;
  /** text: letter spacing in % of the size (Figma's unit); missing is 0. */
  track?: number;
  /** text: alignment; missing is left. */
  align?: "left" | "center" | "right";
  /** text: its colour (CSS colour); missing follows the theme's ink. */
  ink?: string;
  /** note: a Text node (after ElevenLabs Flows): plain text, sent as the prompt of what it is wired into. */
  plain?: boolean;
  /** note (a Text node): the instruction its Run answers (Claude writes the answer into `text`); `asking` while it runs. */
  ask?: string;
  asking?: boolean;
  /** picture, clip or made sound: the tab it shows (picture, clip, sound, prompt); missing is what it is. Kept after deselecting. */
  view?: "picture" | "clip" | "sound" | "prompt";
  /** a clip or shot card: the moment (seconds in its film) its picture is, picked in its Picture tab (round 5); used wherever its picture is used. */
  still?: number;
  /** a new made node from a wire dropped on empty board, kind not decided yet (round 5): what its text will decide. */
  undecided?: boolean;
  /** a sound taken out of a card's Sound tab, or a cut-out (round 5): the card it came from ("Describe this sound" reads it; its wire is no new input). */
  origin?: string;
  /** picture: its non-destructive edits (the picture editor, src/pictureEdits.tsx): drawn live over `src`, AI ones made versions. */
  edits?: import("./pictureEdits").PicEdit[];
  /** picture: its layers (round 7, Separate layers, electron/separate.mjs; src stays the original). */
  layers?: Layers;
  /** section or note: its fill (CSS colour, may carry alpha as #rrggbbaa); missing is the board's own quiet tint (a note's is laid over its card). */
  fill?: string;
  /**
   * section: this section is the project's look. Its pictures (liked first, up to three) go with every picture made
   * in the project as style references, and its notes are added to every prompt. One per board.
   */
  look?: boolean;
  /** Retired: an old block's beat (sections with a beat were blocks). Still read so old boards load; not shown, not made. */
  beat?: Beat;
  /** image, video */
  src?: string;
  /** A reusable asset's handle, without the @ (for example "goalkeeper"). The same name is used in prompts. */
  name?: string;
  /** What a generated take cost, in the generator's credits. */
  credits?: number;
  /** A take: the generate card that made it. Its own `prompt` and `model` keep what made it, even after the card changes. */
  from?: string;
  /** A block (section with a beat): the take chosen for the film, and how many seconds it plays. */
  pick?: string;
  seconds?: number;
  /** A block whose pick is a clip: where in the clip the block starts, in seconds (the film plays `seconds` from here). */
  at?: number;
  caption?: string;
  bg?: string;
  /** link */
  url?: string;
  /** An image prompt: what this picture is, in words a generator can use. */
  prompt?: string;
  /**
   * The movement prompt: how the camera and what is in the shot move, the words for turning a still into a clip.
   * On a breakdown shot it describes the original. Anything made from that shot starts with it, with `from` set to
   * the shot it came from, so it is a base to rewrite, not a finished prompt.
   */
  motion?: { text: string; from?: string };
  /** audio: a made sound (voice, effect or music) and what it was made from. */
  say?: { kind: "voice" | "effect" | "music"; text: string; seconds?: number; voice?: string };
  /** A remake's "To cast" section: what the reference needs, mapped to our @asset names. */
  cast?: Record<string, string>;
  /** video: the whole film of a breakdown, played with controls and shared with its sound timeline. */
  whole?: boolean;
  /** A card a film's cut brought into its section (a clip with no card there): it leaves with its clip (filmSync). */
  cutCopy?: boolean;
  /** section: a film's shots in auto layout (on unless false; only for a film's section). */
  flow?: boolean;
  /** section: a wall (after Storyflow): its cards stack in one column, full width, in the order they sit top to bottom. */
  wall?: boolean;
  /** section: the size and card places it had before it became a wall, put back when it stops being one. */
  unwall?: { w: number; h: number; at: Record<string, [number, number]> };
  /** swatch: a colour card (CSS colour, e.g. "#c8a27a"); its name is `title`. */
  color?: string;
  /** The whole film: where its cuts are (seconds), marked on its scrub bar. */
  cuts?: number[];
  /** sound: the film's measured sound. */
  audio?: Audio;
  /** Facts about a shot: start, seconds, beat, camera, light, cut, sound, voice, text, needs, role; measured: words, level. */
  shot?: Record<string, string | number>;
  /** A card in a film's section of another shape: its own shape (width / height). The section shows it in the film's
   *  shape, letterboxed; dragged out of the section it takes this shape again (geometry.ts flowFilms). */
  ar?: number;
  /** The shot facts were filled by Claude and not checked yet. */
  factsBy?: "claude";
  /** Kept (a like; in Review: keep). */
  liked?: boolean;
  /** Marked as not useful: shown faded (in Review: skip). */
  skipped?: boolean;
  /** Review: must be in the film (implies kept). */
  must?: boolean;
  /** Review: how the user wants a clip used (Opener, Tour, B-roll, Time-lapse, Montage, Talk, Ending). */
  use?: string[];
  comments?: Comment[];
  /** video, from Review: the good parts. A film started from the kept clips uses only these (all of it when missing). */
  keep?: KeepRange[];
  /** video brought in as footage: the original file on this Mac (src is a light 720p copy), its length and when it was shot. */
  original?: string;
  duration?: number;
  taken?: string;
  /** generate: which model, and where the request stands. A take: where its generation stands. */
  model?: string;
  status?: "idle" | "queued" | "running" | "done" | "error";
  error?: string;
  /** generate: image or video, the model's settings, and how many takes a run makes. Takes keep a copy of all three. */
  kind?: "image" | "video";
  params?: Record<string, string | number | boolean>;
  count?: number;
  /** A take being made: the generation to ask about, and the run it belongs to (takes of one run sit in one row). */
  job?: { id: string; kind: "image" | "video"; started: number };
  run?: string;
  /** A take made by ElevenLabs: its generation id, so edits can reuse it without uploading. */
  generation?: string;
  /**
   * A picture or clip made here: what made it (prompt, model, settings, the board items it was made from) and all
   * its versions. `shown` is the version on screen; `src` and `generation` always mirror it, so everything else
   * (the film strip, picks, references) just uses the node.
   */
  made?: { prompt: string; model: string; kind: "image" | "video"; params?: Record<string, string | number | boolean>; refs?: string[]; look?: false };
  versions?: Version[];
  shown?: number;
};

/** One version of a made picture: its file and generation id once done, or where it stands while being made. */
export type Version = {
  src?: string;
  generation?: string;
  status?: "queued" | "running" | "error";
  job?: { id: string; kind: "image" | "video"; started: number };
  error?: string;
  /** Set when this version was made with a different prompt than the picture's. */
  prompt?: string;
  w?: number;
  h?: number;
  /** The look pictures that went with this version (see Node.look), when the project's look was used. */
  look?: string[];
  /** The inputs this version was made with ("<from id>:<role>" of each wire in): a new wire in means it can be run again. */
  from?: string[];
  /**
   * A local edit while it runs (round 6, Retouch and smart select): the picture it was made from and a grey mask (white
   * is the change). electron/follow.mjs lays only that area of the result onto `base` at its exact size, then drops this.
   */
  composite?: { base: string; mask: string };
};

/** A connector between two nodes, drawn as a thin line. Into a generate card it means "use this". */
/**
 * A wire. `label`: the input it fills (a model's role, or a tab: images, audio, text...). `kind`: what flows down it,
 * set by the input it landed on, not by the source's open tab (picture: a clip gives its frame at its start; clip;
 * sound: the source's own sound, or `stem` of it; text: its text or deconstruction).
 */
export type Wire = {
  id: string;
  from: string;
  to: string;
  label?: string;
  kind?: "picture" | "clip" | "sound" | "text";
  stem?: string;
  /** a sound wired into a clip's Sound tab (round 5): where in the clip it starts (s), and the stretch of the sound used (in, out). */
  at?: number;
  in?: number;
  out?: number;
};

/** The four beats every story is built on. */
/**
 * How a film is built: each project has its own beats, in order. These are the starting sets; a project can rename,
 * add or remove beats. A "beat" is just a name, so a block can carry any of the project's beats.
 */
export const STRUCTURES = {
  story: {
    name: "Story",
    about: "Someone wants something, hits a problem, chooses, and it pays off",
    beats: ["setup", "problem", "choice", "resolution"],
    hints: ["Who they are and the world they live in.", "What gets in their way.", "What they decide to do about it.", "How it ends. Pays off the setup."],
  },
  ad: {
    name: "Ad",
    about: "Hook, the problem, the product at work, proof, then what to do",
    beats: ["hook", "problem", "demo", "proof", "call to action"],
    hints: ["The first second: what stops the scroll.", "The pain the product takes away.", "The product doing its thing, up close.", "Why to believe it: the result, a detail, people.", "What to do now, and the logo."],
  },
  ritual: {
    name: "Ritual",
    about: "A world, its steps one by one, the payoff, the logo",
    beats: ["open", "steps", "payoff", "logo"],
    hints: ["The world before anything happens.", "The ritual, one step a shot.", "The result, held long enough to feel it.", "The end card."],
  },
  montage: {
    name: "Montage",
    about: "No story: shots that carry a mood",
    beats: ["shot"],
    hints: ["Each shot stands for the mood. Order them by feel."],
  },
} as const;
export type Structure = keyof typeof STRUCTURES;
export const DEFAULT_BEATS: string[] = [...STRUCTURES.story.beats];
/** @deprecated the project's own beats live in BoardFile.beats; this is the story set, for old callers. */
export const BEATS = DEFAULT_BEATS;
export type Beat = string;

/**
 * Pages split a board like Figma's pages: a flat list, in panel order. Sections on a page can nest, and the panel
 * shows them as folders. A locked page can be looked at, liked and commented, never changed, until you unlock it.
 */
export type Page = { id: string; name: string; locked?: boolean };

/**
 * A deleted page, kept for 30 days: the page, everything on it and the wires touching it, its place in the page list
 * (`at`) and when it was deleted (ISO time). Restore puts it all back; older entries are purged when the board saves.
 */
export type TrashedPage = { page: Page; at?: number; nodes: Node[]; wires: Wire[]; deletedAt: string };
/** How long a deleted page stays in Recently deleted. */
export const TRASH_DAYS = 30;

/** One board is one project, like a Figma file. `name` is what the board switcher shows (the file name is its id). */
export type BoardFile = {
  name?: string;
  about?: string;
  /** The film's target length in seconds; the storyboard strip measures the picks against it. */
  length?: number;
  /** This project's beats, in order (see STRUCTURES). Missing means the story set. */
  beats?: string[];
  /** The Remotion project Export sends the cut to (a folder with remotion.config.ts). Missing: only the data folder. */
  remotion?: string;
  pages?: Page[];
  nodes: Node[];
  wires?: Wire[];
  /** Recently deleted pages (see TrashedPage). Not shown on the board. */
  trash?: TrashedPage[];
  /** Blurred previews of the files the cards show ({ src: sketch }), made by electron/previews.mjs. Not by hand. */
  previews?: Record<string, string>;
};

export type BoardInfo = { id: string; name: string };

export type View = { x: number; y: number; k: number };

export type Tool = "move" | "hand" | "note" | "text" | "wall" | "swatch" | "section" | "connect" | "generate";

export type Box = { x: number; y: number; w: number; h: number };

/** A breakdown's sound on the board is one line this tall; its stems, hits and mix live in the Studio. */
export const SOUND_LINE = 52;

/**
 * A layered picture (round 7, Separate layers): the picture split into cut-outs over a background with the gap filled.
 * Boxes are in 0..1 of the picture; `at` is where a moved layer is now (its box's top left), `off` hides it (dragged out).
 * The flattened look is the original `src` until a layer moves or hides; then `bg` shows under the layers.
 */
export type Layers = {
  of: string;
  bg: string;
  /** how the gap was filled: inpaint (OpenCV), blur (push-pull), ai (Fill with AI) */
  fill: "inpaint" | "blur" | "ai";
  /** the gap as a grey mask (white is the gap) and the background with it painted red, for Fill with AI */
  gap: string;
  marked: string;
  size: [number, number];
  items: LayerItem[];
  /** Fill with AI while it runs (electron/follow.mjs lays only the gap of the result onto `bg`) */
  job?: { id: string; kind: "image"; started: number };
  error?: string;
};
export type LayerItem = { id: string; src: string; mask: string; x: number; y: number; w: number; h: number; at?: { x: number; y: number }; s?: number; off?: boolean; name?: string };
