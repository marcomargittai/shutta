import catalog from "./models.json";
import { studyLines } from "./soundStudy";
import type { Node, Wire } from "./types";

/**
 * Running prompt cards. A run makes 1 to 4 takes, laid out as one row to the right of the card; each new run starts
 * a row below the last one, so earlier takes never move. A take keeps a copy of what made it (prompt, model,
 * settings) and the generation id ElevenLabs gave it, so it can be reused as a reference without uploading.
 */

export type Param = { name: string; type: "select" | "number" | "boolean" | "text"; options?: (string | number)[]; default?: string | number | boolean; min?: number; max?: number };
export type Model = { id: string; name: string; best?: string; refs?: string[]; params?: Param[]; utility?: boolean };
export const MODELS = catalog as unknown as { image: Model[]; video: Model[] };

/** The model a new picture or clip starts on: the first of these ElevenLabs still takes (see `loadAccepted`). */
const PREFERRED = { image: ["bytedance-seedream-5.5", "bytedance-seedream-5-pro", "gpt-image-2"], video: ["bytedance-seedance-v2.5", "bytedance-seedance-v2", "veo-3.1-generate-001"] };
export const DEFAULT_MODEL = { image: PREFERRED.image[0], video: PREFERRED.video[0] };

/**
 * ElevenLabs drops models now and then (Kling and Flux left in December 2026). Once the app knows which ones it
 * takes (/api/generate/models, electron/generate.mjs `accepted`), the others leave MODELS, so the pickers, modelOf and
 * Claude's choices only offer what works; a card on a dropped model falls back to the default. Higgsfield's stay.
 */
export async function loadAccepted() {
  const d = (await fetch("/api/generate/models").then((r) => (r.ok ? r.json() : null)).catch(() => null)) as { models?: Record<"image" | "video", string[]> | null } | null;
  const ok = d?.models;
  if (!ok) return;
  for (const kind of ["image", "video"] as const) {
    if (!ok[kind]?.length) continue;
    const keep = MODELS[kind].filter((m) => (m as Model & { by?: string }).by === "higgsfield" || ok[kind].includes(m.id));
    MODELS[kind].splice(0, MODELS[kind].length, ...keep);
    DEFAULT_MODEL[kind] = PREFERRED[kind].find((id) => keep.some((m) => m.id === id)) ?? keep[0]?.id ?? DEFAULT_MODEL[kind];
  }
}

export function modelOf(id?: string): (Model & { kind: "image" | "video" }) | undefined {
  for (const kind of ["image", "video"] as const) {
    const m = MODELS[kind]?.find((x) => x.id === id);
    if (m) return { ...m, kind };
  }
  return undefined;
}

/** Only settings the model has, with values it allows. */
export function cleanParams(modelId: string, params: Record<string, string | number | boolean> = {}) {
  const m = modelOf(modelId);
  if (!m) return params;
  const out: Record<string, string | number | boolean> = {};
  // Every model takes a seed: the same number repeats a result.
  if (Number.isInteger(Number(params.seed)) && params.seed !== "" && params.seed !== undefined) out.seed = Number(params.seed);
  for (const p of m.params ?? []) {
    const v = params[p.name];
    if (v === undefined || v === "") continue;
    if (p.options && !p.options.map(String).includes(String(v))) continue;
    out[p.name] = p.type === "number" || typeof p.options?.[0] === "number" ? Number(v) : p.type === "boolean" ? v === true || v === "true" : v;
  }
  return out;
}

/**
 * What sets the price of a version: the model and its settings (defaults filled in), without the seed or free text.
 * The board learns a price per key from the credits a run used (see electron/generate.mjs).
 */
export function priceKey(modelId: string, params: Record<string, string | number | boolean> = {}) {
  const m = modelOf(modelId);
  const all: Record<string, string | number | boolean> = {};
  for (const p of m?.params ?? []) {
    if (p.type === "text") continue;
    const v = params[p.name] ?? p.default;
    if (v !== undefined && v !== "") all[p.name] = v;
  }
  return `${modelId}|${Object.keys(all).sort().map((k) => `${k}=${all[k]}`).join("&")}`;
}

/** Width over height for an aspect ratio like "9:16"; square when unknown. */
export function ratio(aspect?: unknown) {
  const m = String(aspect ?? "").match(/^(\d+):(\d+)$/);
  return m ? Number(m[1]) / Number(m[2]) : 1;
}

export type Ref = { role: string; path?: string; generation?: string };

/**
 * What a card uses: everything wired into it (the wire's label is the role, for example start_frame), every asset
 * its prompt names with @, and for video models the first picture as the start frame when nothing says otherwise.
 */
export function refsOf(card: Node, wires: Wire[], byId: Map<string, Node>, named: Map<string, Node>): { refs: Ref[]; used: Node[] } {
  const used: Node[] = [];
  const refs: Ref[] = [];
  const add = (n: Node | undefined, role: string) => {
    if (!n || (n.type !== "image" && n.type !== "video") || used.includes(n)) return;
    used.push(n);
    refs.push(n.generation ? { role, generation: n.generation } : { role, path: n.src });
  };
  const m = modelOf(card.model);
  const video = m?.kind === "video";
  const roles = m?.refs ?? ["images"];
  const listRole = roles.find((r) => r === "images" || r === "reference_images") ?? roles[0] ?? "images";
  for (const w of wires.filter((x) => x.to === card.id)) {
    const role = w.label && roles.includes(w.label) ? w.label : video && roles.includes("start_frame") && !refs.some((r) => r.role === "start_frame") ? "start_frame" : listRole;
    add(byId.get(w.from), role);
  }
  for (const [, name] of (card.text ?? "").matchAll(/@([\w-]+)/g)) add(named.get(name.toLowerCase()), video && roles.includes("start_frame") && !refs.length ? "start_frame" : listRole);
  return { refs, used };
}

/**
 * The project's look: the section marked `look`, its pictures (liked first, skipped ones left out) and its notes.
 * Pictures in sections inside it count too.
 */
export function lookOf(nodes: Node[]) {
  const section = nodes.find((n) => n.type === "section" && n.look);
  if (!section) return undefined;
  const inside = new Set([section.id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const n of nodes) if (n.in && inside.has(n.in) && !inside.has(n.id)) (inside.add(n.id), (grew = true));
  }
  const kids = nodes.filter((n) => n.id !== section.id && inside.has(n.id));
  const pictures = kids.filter((n) => n.type === "image" && n.src && !n.skipped).sort((a, b) => Number(!!b.liked) - Number(!!a.liked));
  const note = kids
    .filter((n) => n.type === "note" || n.type === "text")
    .map((n) => (n.text ?? "").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 1200);
  return { section, pictures, note };
}

/** How many look pictures go with a request, at most. */
export const LOOK_PICTURES = 3;

/**
 * A request with the project's look added: up to three look pictures after its own references (as style only) and
 * the look's note after its prompt. Pictures only, and only for models that take reference pictures; clips get their
 * look from the still they start from. Returns what was added so the version can show it.
 */
export function withLook(modelId: string, refs: Ref[], prompt: string, used: string[], nodes: Node[]): { refs: Ref[]; prompt: string; look: string[] } {
  const m = modelOf(modelId);
  const look = lookOf(nodes);
  if (!m || m.kind !== "image" || m.utility || !look) return { refs, prompt, look: [] };
  const role = (m.refs ?? []).find((r) => r === "images" || r === "reference_images");
  const extra = role ? look.pictures.filter((n) => !used.includes(n.id)).slice(0, LOOK_PICTURES) : [];
  if (!extra.length && !look.note) return { refs, prompt, look: [] };
  const lines = [prompt.trim()];
  if (extra.length) {
    const first = refs.length + 1;
    const which = extra.length === 1 ? `Reference image ${first} is` : `Reference images ${first} to ${first + extra.length - 1} are`;
    lines.push(`${which} the look only: match their light, colour, grade, contrast, grain and lens. Do not copy their subject, people or layout.`);
  }
  if (look.note) lines.push(`The look: ${look.note.replace(/^\s*(the )?look\s*\n/i, "")}`);
  return {
    refs: [...refs, ...extra.map((n): Ref => ({ role: role!, ...(n.generation ? { generation: n.generation } : { path: n.src }) }))],
    prompt: lines.join("\n\n"),
    look: extra.map((n) => n.id),
  };
}

/** Takes laid out for a run: one row right of the card, below any earlier rows of the same card. */
export function placeRun(card: Node, earlier: Node[], count: number, aspect: number, kind: "image" | "video", run: string, page: string) {
  const h = 320;
  const w = Math.round(h * aspect);
  const top = earlier.length ? Math.max(...earlier.map((t) => t.y + t.h)) + 56 : card.y;
  const x0 = card.x + card.w + 40;
  const now = Date.now();
  return Array.from({ length: count }, (_, i): Node => ({
    id: `take-${crypto.randomUUID().slice(0, 8)}`,
    type: kind,
    page,
    x: x0 + i * (w + 20),
    y: top,
    w,
    h,
    from: card.id,
    run,
    prompt: card.text,
    model: card.model,
    params: card.params,
    status: "queued",
    job: { id: "", kind, started: now },
  }));
}

/** The takes a card made, oldest run first. */
export const takesFor = (card: string, nodes: Node[]) => nodes.filter((n) => n.from === card && (n.type === "image" || n.type === "video"));

/** Grow a section (and the sections around it) so everything inside fits, pushing what is below and to the right. */
export function fitSections(all: Node[], ids: string[]): Node[] {
  let list = all;
  for (const id of ids) {
    const s = list.find((n) => n.id === id);
    if (!s || s.type !== "section") continue;
    const kids = list.filter((n) => n.in === id || (n.from && list.find((c) => c.id === n.from)?.in === id));
    if (!kids.length) continue;
    const right = Math.max(...kids.map((n) => n.x + n.w)) + 40;
    const bottom = Math.max(...kids.map((n) => n.y + n.h)) + 60;
    const dw = Math.max(0, right - (s.x + s.w));
    const dh = Math.max(0, bottom - (s.y + s.h));
    if (!dw && !dh) continue;
    const edge = s.x + s.w;
    const line = s.y + s.h;
    const sub = new Set([id, ...kids.map((k) => k.id)]);
    list = list.map((n) => {
      if (n.id === id) return { ...n, w: n.w + dw, h: n.h + dh };
      if (sub.has(n.id) || n.page !== s.page) return n;
      // Sections that hold this one grow too; things beside or below it move out of the way.
      if (n.type === "section" && n.x <= s.x && n.y <= s.y && n.x + n.w >= edge && n.y + n.h >= line) return { ...n, w: n.w + dw, h: n.h + dh };
      const beside = n.x >= edge && n.y < line && n.y + n.h > s.y;
      const below = n.y >= line && n.x < edge + dw && n.x + n.w > s.x;
      return beside || below ? { ...n, x: n.x + (beside ? dw : 0), y: n.y + (below ? dh : 0) } : n;
    });
  }
  return list;
}

/** The board context Claude gets with a message: what is pointed at, the block around it, the look, the assets. */
export function contextFor(opts: { board: string; boardName: string; page: string; pageName: string; pages?: { id: string; name: string; locked?: boolean }[]; target?: Node; selected: Node[]; nodes: Node[]; wires: Wire[]; named: Map<string, Node>; look: boolean; autoRun: boolean; beats?: string[]; model?: string; params?: Record<string, unknown>; count?: number }) {
  const { target, selected, nodes, named } = opts;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const lines: string[] = [`Project: ${opts.boardName} (board ${opts.board}), page "${opts.pageName}" (${opts.page}). Run right away: ${opts.autoRun ? "on for images" : "off"}.`];
  // Beats and blocks are retired: the project's beats are no longer offered to Claude (old sections may still carry one).
  if (opts.model) lines.push(`The user chose the model ${opts.model}${opts.params && Object.keys(opts.params).length ? ` with ${JSON.stringify(opts.params)}` : ""}${opts.count ? `, ${opts.count} takes` : ""} for new cards: use it.`);
  const pic = (n: Node) => `${n.type} ${n.id}${n.name ? ` @${n.name}` : ""} file ${n.src ?? "none"}${n.caption ? `, caption: ${n.caption.split("\n")[0].slice(0, 120)}` : ""}${n.generation ? " (made by ElevenLabs, reusable)" : ""}${n.url ? `, from ${n.url}` : ""}`;
  const motion = (n: Node) => (n.motion?.text ? `\n  movement prompt${n.motion.from ? ` (from the original shot ${n.motion.from}, a base to adapt)` : ""}: ${n.motion.text.slice(0, 400)}` : "");
  const describe = (n: Node) => {
    if (n.type === "section") return `section ${n.id} "${n.title ?? ""}"${n.beat ? `, beat ${n.beat}` : ""}${n.seconds ? `, ${n.seconds} s` : ""}`;
    if (n.type === "generate") return `prompt card ${n.id}: model ${n.model ?? "none"}, settings ${JSON.stringify(n.params ?? {})}, takes per run ${n.count ?? 4}\n  prompt: ${n.text ?? ""}`;
    if (n.type === "note") return `note: ${(n.text ?? "").slice(0, 600)}`;
    if (n.type === "sound" && n.audio) {
      const a = n.audio;
      return `sound strip ${n.id}: the film's measured sound, ${a.duration} s, ${a.words.length} words said${a.layers ? `, named effects: ${[...new Set(a.layers.effects.map((e) => e.label))].slice(0, 8).join(", ") || "none"}, music parts: ${[...new Set(a.layers.music.map((e) => e.label))].slice(0, 8).join(", ") || "none"}` : ""}${a.study ? `\n  sound design, measured:\n  ${studyLines(a.study).join("\n  ")}` : ""}`;
    }
    if (n.type === "audio") return `made sound ${n.id} (${n.say?.kind ?? "sound"}): "${n.say?.text ?? ""}"${n.src ? `, file ${n.src}` : ", being made"}`;
    if ((n.type === "image" || n.type === "video") && n.made) {
      const verdict = [n.liked && "liked", (n.comments ?? []).map((c) => `comment "${c.text}"`).join(", ")].filter(Boolean).join(", ");
      return `made ${n.type} ${n.id}, file ${n.src ?? "not ready yet"}, ${n.versions?.length ?? 1} versions (showing ${(n.shown ?? 0) + 1}), model ${n.made.model}, made from ${(n.made.refs ?? []).join(", ") || "nothing"}\n  prompt: ${n.versions?.[n.shown ?? 0]?.prompt ?? n.made.prompt}${motion(n)}${verdict ? `\n  (${verdict})` : ""}`;
    }
    if (n.type === "image" || n.type === "video") {
      const verdict = [n.liked && "liked", n.skipped && "skipped", (n.comments ?? []).map((c) => `comment "${c.text}"`).join(", ")].filter(Boolean).join(", ");
      const sh = n.shot;
      const heard = sh && "level" in sh ? `, sound measured: loudness ${sh.level}/100${sh.words ? `, words said: "${sh.words}"` : ", no words"}${sh.sounds ? `, sounds heard (named by a tagger, best guesses): ${sh.sounds}` : ""}${sh.hit ? `, at its cut: ${sh.hit}` : ""}${sh.stems ? `, stem mix: ${sh.stems}` : ""}${sh.db !== undefined ? `, ${sh.db} dB against the film's loudest moment` : ""}${sh.sync ? `, with the picture: ${sh.sync}` : ""}` : "";
      const at = sh && "start" in sh ? `, shot at ${sh.start} s for ${sh.seconds} s` : "";
      return `${pic(n)}${at}${heard}${motion(n)}${n.from ? `, a take of ${n.from}${n.prompt ? ` made with: ${n.prompt.slice(0, 300)}` : ""}` : ""}${verdict ? ` (${verdict})` : ""}`;
    }
    return `${n.type} ${n.id}`;
  };
  if (target) {
    lines.push(`\nPOINTING AT: ${describe(target)}`);
    let block: Node | undefined;
    for (let n: Node | undefined = target; n; n = n.in ? byId.get(n.in) : undefined) if (n.type === "section") { block = n; break; }
    if (!block && target.from) block = byId.get(byId.get(target.from)?.in ?? "");
    if (block && block !== target) lines.push(`IN: ${describe(block)}`);
    if (block) {
      const inside = nodes.filter((n) => n.in === block!.id && n.id !== target.id).slice(0, 90);
      if (inside.length) lines.push("WHAT THE BLOCK HOLDS:", ...inside.map((n) => `- ${describe(n)}`));
      const cards = nodes.filter((n) => n.type === "generate" && n.in === block!.id);
      for (const c of cards) {
        const takes = takesFor(c.id, nodes).slice(-8);
        if (takes.length) lines.push(`TAKES OF ${c.id}:`, ...takes.map((t) => `- ${describe(t)}`));
      }
    }
  } else lines.push("\nNOTHING SELECTED. A new card without a target goes where the user is looking.");
  if (selected.length > 1) lines.push(`ATTACHED (${selected.length}, all selected; when he says "these" he means them):`, ...selected.filter((n) => n !== target).slice(0, 12).map((n) => `- ${describe(n)}`));
  if (opts.pages?.length) lines.push("\nPAGES, in order:", ...opts.pages.map((p) => `- ${p.id} "${p.name}"${p.locked ? " (locked)" : ""}${p.id === opts.page ? " (open now)" : ""}`));
  // The open page as a map: every thing on it, where it is and how big, so Claude can move, line up and tidy.
  const label = (n: Node) => (n.type === "section" ? `"${n.title ?? ""}"${n.beat ? ` beat ${n.beat}` : ""}` : n.type === "note" || n.type === "text" ? `"${(n.text ?? "").split("\n")[0].slice(0, 50)}"` : n.type === "link" ? (n.url ?? "") : n.name ? `@${n.name}` : (n.caption ?? n.src ?? "").split("\n")[0].slice(0, 50));
  const here = nodes.filter((n) => (n.page ?? "") === opts.page);
  if (here.length) lines.push(`\nTHIS PAGE (${here.length} things; x, y is the top left corner, then width x height; sections first):`, ...[...here.filter((n) => n.type === "section"), ...here.filter((n) => n.type !== "section")].slice(0, 300).map((n) => `- ${n.id} ${n.type} ${label(n)} at ${Math.round(n.x)},${Math.round(n.y)} ${Math.round(n.w)}x${Math.round(n.h)}${n.in ? ` in ${n.in}` : ""}`));
  if (here.length > 300) lines.push(`(and ${here.length - 300} more: read boards/${opts.board}.json for all of it)`);
  const wiresHere = opts.wires.filter((w) => byId.get(w.from)?.page === opts.page || byId.get(w.to)?.page === opts.page).slice(0, 80);
  if (wiresHere.length) lines.push("WIRES ON THIS PAGE:", ...wiresHere.map((w) => `- ${w.id}: ${w.from} -> ${w.to}`));
  if (opts.look) {
    const look = nodes.filter((n) => n.type === "note" && /look|brand world|rules|style/i.test((n.text ?? "").split("\n")[0])).slice(0, 3);
    if (look.length) lines.push("\nTHE LOOK (keep it unless asked otherwise):", ...look.map((n) => (n.text ?? "").slice(0, 800)));
  }
  const assets = [...named.values()].slice(0, 60);
  if (assets.length) lines.push("\nNAMED ASSETS (use by @name and put the id in refs):", ...assets.map((n) => `- @${n.name}: ${pic(n)}`));
  // The cast: what the reference film needs, played by our assets. Prompts name ours, never theirs.
  const cast = Object.entries(nodes.find((n) => n.cast)?.cast ?? {}).filter(([, v]) => v);
  if (cast.length) lines.push("\nCAST (the reference's needs played by our assets; in prompts use ours by @name instead of theirs):", ...cast.map(([need, name]) => `- ${need} -> @${name}`));
  lines.push("\nLook at no more than 4 pictures per answer, the ones that matter most, unless he asks you to go through a set of shots.");
  return lines.join("\n");
}

export type CardProposal = {
  target?: string;
  card?: string;
  title?: string;
  kind?: "image" | "video";
  model?: string;
  prompt?: string;
  params?: Record<string, string | number | boolean>;
  count?: number;
  refs?: { id: string; role?: string }[];
  from?: string;
};

export type BoardEdits = {
  add?: { type: "note" | "section" | "text" | "link" | "image" | "video"; target?: string; page?: string; title?: string; text?: string; url?: string; src?: string; name?: string; caption?: string; beat?: Node["beat"]; seconds?: number; x?: number; y?: number; w?: number; h?: number; size?: number; ref?: string }[];
  update?: ({ id: string; shot?: Record<string, string | number>; into?: string; motion?: string; edits?: unknown[] } & Partial<Pick<Node, "title" | "text" | "caption" | "name" | "beat" | "seconds" | "liked" | "skipped" | "pick" | "prompt" | "x" | "y" | "w" | "h" | "page" | "url" | "size" | "src">>)[];
  remove?: string[];
  /** Copies of nodes (a section with everything in it), optionally somewhere else. */
  copy?: { id: string; x?: number; y?: number; page?: string; into?: string; ref?: string }[];
  /** Wires: from a reference to what uses it. Ids of nodes, or refs of nodes added in this same answer. */
  wire?: { from: string; to: string }[];
  unwire?: (string | { from: string; to: string })[];
  pages?: { add?: { name: string; ref?: string; locked?: boolean }[]; rename?: { id: string; name: string }[]; lock?: { id: string; locked: boolean }[]; remove?: string[]; order?: string[] };
  board?: { name?: string; length?: number };
  /** What to select and show afterwards (ids or refs); `page` opens that page. */
  show?: { ids?: string[]; page?: string };
};

/** Claude's proposals: the last ```film-board block of a finished reply. The text without it is what the chat shows. */
export type MakeProposal = { from?: string[]; prompt: string; model?: string; kind?: "image" | "video"; params?: Record<string, string | number | boolean>; count?: number; target?: string; title?: string; /** made from a drawing in the Studio: lands on a lane of that cut over at..at+dur, made from `frame` (src/draw/follow.ts) */ layer?: import("./draw/follow").LayerSpec };
export type AgainProposal = { id: string; prompt?: string };

export type SoundProposal = { kind: "voice" | "effect" | "music"; text: string; seconds?: number; voice?: string; target?: string; title?: string };

/** A Cosmos shot Claude picked: brought onto the board as a picture (or a clip, for moving ones). */
export type CosmosProposal = { id: string; name?: string; why?: string; target?: string };

/** Claude's change to a Studio cut: operations for POST /api/studio/ops (see electron/studio-ops.mjs). */
export type StudioProposal = { id: string; film?: string; label?: string; ops: Record<string, unknown>[] };
const cosmosId = (v: unknown) => {
  const s = String(v ?? "").trim();
  const digits = s.replace(/\D+/g, "");
  return digits && /^pin:/i.test(s) ? `pin:${digits}` : digits;
};
export function readProposals(text: string): { cards: CardProposal[]; make: MakeProposal[]; again: AgainProposal[]; edits: BoardEdits; breakdown: string[]; sound: SoundProposal[]; cosmos: CosmosProposal[]; studio: StudioProposal[]; title?: string; text: string } {
  const blocks = [...text.matchAll(/```film-board\s*([\s\S]*?)```/g)];
  const shown = text.replace(/```film-board[\s\S]*?(```|$)/g, "").trim();
  const last = blocks[blocks.length - 1];
  if (!last) return { cards: [], make: [], again: [], edits: {}, breakdown: [], sound: [], cosmos: [], studio: [], text: shown };
  try {
    const parsed = JSON.parse(last[1]) as { cards?: CardProposal[]; make?: MakeProposal[]; again?: AgainProposal[]; breakdown?: (string | { url?: string })[]; sound?: SoundProposal[]; cosmos?: (CosmosProposal | string | number)[]; cosmosTitle?: string; studio?: StudioProposal[] } & BoardEdits;
    const list = <T,>(x: unknown, max: number) => (Array.isArray(x) ? (x as T[]).slice(0, max) : undefined);
    // Older answers proposed cards; they become pictures the same way.
    const fromCards = (list<CardProposal>(parsed.cards, 6) ?? []).map((c): MakeProposal => ({ prompt: c.prompt ?? "", model: c.model, kind: c.kind, params: c.params, count: c.count, target: c.target, title: c.title, from: [...(c.refs ?? []).map((r) => r.id), ...(c.from ? [c.from] : [])] }));
    return {
      cards: [],
      make: [...(list<MakeProposal>(parsed.make, 8) ?? []), ...fromCards].filter((m) => typeof m.prompt === "string" && m.prompt.trim()),
      again: (list<AgainProposal>(parsed.again, 8) ?? []).filter((a) => typeof a.id === "string"),
      edits: { add: list(parsed.add, 60), update: list(parsed.update, 200), remove: list<string>(parsed.remove, 200), copy: list(parsed.copy, 40), wire: list(parsed.wire, 80), unwire: list(parsed.unwire, 80), pages: parsed.pages && typeof parsed.pages === "object" ? parsed.pages : undefined, board: parsed.board && typeof parsed.board === "object" ? parsed.board : undefined, show: parsed.show && typeof parsed.show === "object" ? parsed.show : undefined },
      // Film links to break down into shots: plain web links only.
      breakdown: (list<string | { url?: string }>(parsed.breakdown, 5) ?? []).map((b) => (typeof b === "string" ? b : (b?.url ?? ""))).filter((u) => /^https?:\/\/[^\s]+$/.test(u)),
      sound: (list<SoundProposal>(parsed.sound, 8) ?? []).filter((x) => x && typeof x.text === "string" && x.text.trim() && ["voice", "effect", "music"].includes(x.kind)),
      // Cosmos element ids are numbers; a Pinterest pin keeps its "pin:" (electron/connectors.mjs)
      cosmos: (list<CosmosProposal | string | number>(parsed.cosmos, 24) ?? []).map((c) => (typeof c === "object" && c ? { ...c, id: cosmosId(c.id) } : { id: cosmosId(c) })).filter((c) => c.id),
      studio: (list<StudioProposal>(parsed.studio, 6) ?? []).filter((x) => x && typeof x.id === "string" && Array.isArray(x.ops) && x.ops.length),
      title: typeof parsed.cosmosTitle === "string" ? parsed.cosmosTitle.slice(0, 80) : undefined,
      text: shown,
    };
  } catch {
    return { cards: [], make: [], again: [], edits: {}, breakdown: [], sound: [], cosmos: [], studio: [], text: shown };
  }
}
