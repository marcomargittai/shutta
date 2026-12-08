/**
 * The board file, <data folder>/boards/<name>.json (default ~/Documents/Shutta/). Plain on purpose: Claude reads and writes it
 * directly, the canvas renders it. Key order in each node: id, type, in, x, y, w, h, then content.
 */

export type NodeType = "section" | "note" | "text" | "image" | "video" | "link" | "generate" | "sound" | "audio";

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
};
/** One named sound in a film: where it starts, how long, what it is, how sure the tagger is (0 to 1). */
export type SoundEvent = { t: number; d: number; label: string; kind: "music" | "effect"; score: number };

export type Comment = { by: string; text: string; at: string };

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
  /** section: the beat this block plays, one of the project's beats (BoardFile.beats). A section with a beat is a block. */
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
  /** The whole film: where its cuts are (seconds), marked on its scrub bar. */
  cuts?: number[];
  /** sound: the film's measured sound. */
  audio?: Audio;
  /** Facts about a shot: start, seconds, beat, camera, light, cut, sound, voice, text, needs, role; measured: words, level. */
  shot?: Record<string, string | number>;
  /** The shot facts were filled by Claude and not checked yet. */
  factsBy?: "claude";
  liked?: boolean;
  /** Marked as not useful: shown faded. */
  skipped?: boolean;
  comments?: Comment[];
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
  made?: { prompt: string; model: string; kind: "image" | "video"; params?: Record<string, string | number | boolean>; refs?: string[] };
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
};

/** A connector between two nodes, drawn as a thin line. Into a generate card it means "use this". */
export type Wire = { id: string; from: string; to: string; label?: string };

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
};

export type BoardInfo = { id: string; name: string };

export type View = { x: number; y: number; k: number };

export type Tool = "move" | "hand" | "note" | "text" | "section" | "connect" | "generate";

export type Box = { x: number; y: number; w: number; h: number };
