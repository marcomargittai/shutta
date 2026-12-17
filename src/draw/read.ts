import type { Engine } from "../studio/engine";
import { breakdown } from "../studio/media";
import { end, speedOf, type Clip, type Note } from "../studio/model";
import { bestCard } from "../filmSync";
import type { Node } from "../types";
import { bbox, isLoop, markOf, MARK_MEANS, pct, secs, type Mark, type Stroke } from "./ink";

/**
 * What a drawing in the Studio is about (round 5, D3 and D5), read from the cut as it is: on the picture, the clips
 * showing at that moment and the part of the frame marked; on the timeline, a circle round a cut is that transition,
 * a mark on clips is those clips, a mark on empty space means "make something here". Lanes are stored as the lane's
 * index plus how far down it the point is (0..1); -1.x is the ruler, past the last lane is the room under it.
 */

export function laneAt(eng: Engine, y: number) {
  const n = eng.edit.tracks.length;
  const top = eng.trackY(0);
  if (y < top) return -1 + Math.max(0, Math.min(0.999, (y - (top - 26)) / 26));
  for (let i = 0; i < n; i++) {
    const a = eng.trackY(i),
      b = eng.trackY(i + 1);
    if (y >= a && y < b) return i + (y - a) / Math.max(1, b - a);
  }
  return n + Math.max(0, Math.min(0.999, (y - eng.trackY(n)) / 40));
}
export function laneY(eng: Engine, l: number) {
  const n = eng.edit.tracks.length;
  const i = Math.floor(l),
    f = l - i;
  if (i < 0) return eng.trackY(0) - 26 + f * 26;
  if (i >= n) return eng.trackY(n) + f * 40;
  const a = eng.trackY(i);
  return a + f * (eng.trackY(i + 1) - a);
}

const q = (c: Clip) => `"${c.name}" (id ${c.id})`;
const kindOf = (c: Clip) => (c.kind === "still" ? "still" : c.kind === "text" ? "text card" : c.kind === "audio" ? "sound" : "clip");

/** What the strokes cover on sound lanes (D8): a drawing there means a sound change. */
export type SoundRead = { lanes: { id: string; name: string }[]; clips: Clip[]; from: number; to: number; /** only sound lanes, nothing else under it */ only: boolean; /** nothing plays under the marks: make a sound there */ empty: boolean; /** the first lane's index */ track: number };
export type Reading = { lines: string[]; short: string; stretch: [number, number]; sound?: SoundRead; /** the kind of mark (round 8, D3) */ mark?: Mark };

/** A part of the picture in words: "top left", "centre", "bottom" ... (x, y in 0..1). */
export function regionName(x: number, y: number) {
  const h = x < 0.36 ? "left" : x > 0.64 ? "right" : "",
    v = y < 0.36 ? "top" : y > 0.64 ? "bottom" : "";
  return v && h ? `${v} ${h}` : v || h || "centre";
}

/** The words said in the cut from a to b (seconds of the cut): its main-line clips and voice sounds, from their films' words. */
export function wordsIn(eng: Pick<Engine, "edit" | "main">, a: number, b: number, max = 40) {
  const out: { t: number; text: string }[] = [];
  const seen = new Set<string>();
  for (const c of eng.edit.clips) {
    const voice = c.kind === "audio" && (c.stem === "voice" || c.stem === "vocals" || c.stem === "mix");
    if (!(c.track === eng.main && c.kind === "video") && !voice) continue;
    if (c.start >= b || end(c) <= a) continue;
    const ws = breakdown(c.film).manifest?.words;
    if (!ws?.length) continue;
    const sp = speedOf(c);
    const f0 = c.in + (Math.max(a, c.start) - c.start) * sp,
      f1 = c.in + (Math.min(b, end(c)) - c.start) * sp;
    for (const w of ws) {
      if (w.t + w.d <= f0 || w.t >= f1) continue;
      const key = `${c.film}@${w.t}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ t: c.start + (w.t - c.in) / sp, text: w.text });
    }
  }
  out.sort((x, y) => x.t - y.t);
  const txt = out.slice(0, max).map((w) => w.text.trim()).join(" ");
  return out.length > max ? `${txt} ...` : txt;
}

/** A clip's shot facts from its card on the board (camera, light, role, what it shows), short. */
export function factsOf(c: Clip, cards?: Node[]) {
  if (!cards?.length || c.kind === "audio" || c.kind === "text") return "";
  const card = cards.find((n) => n.made && (n.src === c.src || n.versions?.some((v) => v.src === c.src))) ?? bestCard(c, cards);
  if (!card) return "";
  const sh = card.shot ?? {};
  const bits = (["camera", "light", "role", "cut", "voice", "text"] as const).map((k) => (sh[k] != null && String(sh[k]).trim() ? `${k} ${String(sh[k]).trim()}` : "")).filter(Boolean);
  const what = (card.caption || card.prompt || card.made?.prompt || "").trim();
  if (what) bits.unshift(what.length > 140 ? `${what.slice(0, 140)}...` : what);
  return bits.join("; ");
}

/** Which clip a point of a timeline stroke (seconds, lane) is on, if any. */
const clipAtPoint = (eng: Engine, t: number, l: number) => {
  const tr = eng.edit.tracks[Math.floor(l)];
  return tr ? eng.edit.clips.find((c) => c.track === tr.id && c.start <= t && end(c) >= t) : undefined;
};

/** The picture clips showing at t, top lane first. */
export function showingAt(eng: Engine, t: number) {
  const order = new Map(eng.edit.tracks.map((tr, i) => [tr.id, i]));
  return eng.edit.clips.filter((c) => c.kind !== "audio" && c.start <= t + 1e-3 && end(c) > t && !eng.track(c.track)?.mute).sort((a, b) => (order.get(a.track) ?? 0) - (order.get(b.track) ?? 0));
}

export function readDrawing(eng: Engine, n: Pick<Note, "t" | "path" | "tl">, cards?: Node[]): Reading {
  const lines: string[] = [];
  const shorts: string[] = [];
  let stretch: [number, number] | null = null;
  const pic = n.path ?? [];
  const tl = n.tl ?? [];
  const main = eng.main;
  if (pic.length) {
    const b = bbox(pic)!;
    const on = showingAt(eng, n.t);
    const loop = pic.some(isLoop);
    const where = `${pct(b.x0)} to ${pct(b.x1)} across, ${pct(b.y0)} to ${pct(b.y1)} down`;
    lines.push(
      `On the picture at ${secs(n.t)} it ${loop ? "circles" : "marks"} ${pic.length > 1 ? `(${pic.length} strokes) ` : ""}the part ${where}. Showing there: ${
        on.length ? on.map((c) => `${q(c)}, a ${kindOf(c)}${c.film ? ` of ${c.film} at its ${secs(c.in + (n.t - c.start))}` : ""}${c.track === main ? " on the main line" : " on a layer"}`).join("; ") : "nothing (black)"
      }.`,
    );
    const m = markOf(pic, 1600, 900);
    const cx = (b.x0 + b.x1) / 2,
      cy = (b.y0 + b.y1) / 2;
    const said =
      m.kind === "arrow"
        ? `It is ${MARK_MEANS.arrow}: from the ${regionName(m.from[0], m.from[1])} toward the ${regionName(m.to[0], m.to[1])} of the frame (move what is there that way, or a camera move that way).`
        : m.kind === "cross"
          ? `It is ${MARK_MEANS.cross}: remove what is at the ${regionName(cx, cy)} of the picture.`
          : m.kind === "line"
            ? `It is ${MARK_MEANS.line}: from the ${regionName(m.from[0], m.from[1])} to the ${regionName(m.to[0], m.to[1])} of the frame.`
            : `It is ${MARK_MEANS[m.kind]}, at the ${regionName(cx, cy)} of the picture.`;
    lines.push(said);
    for (const c of on) {
      const f = factsOf(c, cards);
      if (f) lines.push(`Shot facts of "${c.name}": ${f}.`);
    }
    shorts.push(`Picture at ${eng.fmt(n.t)}`);
    const under = on.find((c) => c.track === main) ?? on[0];
    stretch = under ? [under.start, end(under)] : [n.t, n.t + 2];
  }
  const tracks = eng.edit.tracks;
  const mains = eng.edit.clips.filter((c) => c.track === main).sort((a, b) => a.start - b.start);
  let sound: SoundRead | undefined;
  let nonSound = pic.length > 0;
  const laneH = tracks.length > 1 ? Math.max(20, eng.trackY(1) - eng.trackY(0)) : 50;
  const tlMark = tl.length ? markOf(tl as Stroke[], eng.pps || 90, laneH) : undefined;
  if (tlMark && tl.length > 1) {
    // several strokes read as one mark (a cross, an arrow with its head): say it once, with what its ends touch
    const ca = clipAtPoint(eng, tlMark.from[0], tlMark.from[1]),
      cb = clipAtPoint(eng, tlMark.to[0], tlMark.to[1]);
    if (tlMark.kind === "arrow") lines.push(`On the timeline it is ${MARK_MEANS.arrow}: from ${ca ? q(ca) : `${secs(tlMark.from[0])}`} to ${secs(Math.max(0, tlMark.to[0]))} on ${tracks[Math.floor(tlMark.to[1])] ? `the lane "${tracks[Math.floor(tlMark.to[1])].name}"` : "a new lane"}${cb && cb !== ca ? ` (onto ${q(cb)})` : ""}: move it there (op move, or order).`);
  }
  /** a cross or an arrow drawn in several strokes is one mark: its strokes are not read one by one */
  const whole = tl.length > 1 && (tlMark?.kind === "arrow" || tlMark?.kind === "cross");
  const crossed: Clip[] = [];
  for (const s of tl as Stroke[]) {
    const b = bbox([s]);
    if (!b) continue;
    const one = tl.length === 1 ? tlMark! : markOf([s], eng.pps || 90, laneH);
    const t0 = Math.max(0, b.x0),
      t1 = Math.max(t0, b.x1);
    const l0 = Math.floor(b.y0),
      l1 = Math.floor(b.y1);
    const idx = tracks.map((_, i) => i).filter((i) => i >= l0 && i <= l1);
    const hit = eng.edit.clips.filter((c) => idx.includes(tracks.findIndex((tr) => tr.id === c.track)) && c.start < t1 && end(c) > t0);
    const onMain = idx.includes(tracks.findIndex((tr) => tr.id === main));
    const aud = idx.filter((i) => tracks[i]?.kind === "audio");
    if (aud.length) {
      const heard = hit.filter((c) => c.kind === "audio");
      sound ??= { lanes: [], clips: [], from: t0, to: t1, only: true, empty: true, track: aud[0] };
      for (const i of aud) if (!sound.lanes.some((l) => l.id === tracks[i].id)) sound.lanes.push({ id: tracks[i].id, name: tracks[i].name });
      for (const c of heard) if (!sound.clips.includes(c)) sound.clips.push(c);
      sound.from = Math.min(sound.from, t0);
      sound.to = Math.max(sound.to, t1);
      if (heard.length) sound.empty = false;
      if (aud.length < idx.length) sound.only = false;
    }
    if (!aud.length || aud.length < idx.length) nonSound = true;
    if (whole) {
      for (const c of hit) if (!crossed.includes(c)) crossed.push(c);
      stretch = stretch ? [Math.min(stretch[0], t0), Math.max(stretch[1], t1)] : [t0, Math.max(t1, t0 + 0.5)];
      continue;
    }
    // a cut between two main-line clips inside the mark, the mark small next to both: that transition
    let cut: { a: Clip; b: Clip; at: number } | null = null;
    if (onMain)
      for (let i = 0; i + 1 < mains.length; i++) {
        const at = end(mains[i]);
        if (at < t0 - 0.15 || at > t1 + 0.15) continue;
        if (t1 - t0 < 0.8 * Math.min(mains[i].dur, mains[i + 1].dur) || isLoop(s)) cut = { a: mains[i], b: mains[i + 1], at };
      }
    if (cut) {
      lines.push(`On the timeline it ${isLoop(s) ? "circles" : "marks"} the cut at ${secs(cut.at)} between ${q(cut.a)} and ${q(cut.b)}: the transition there.`);
      shorts.push(`Transition at ${eng.fmt(cut.at)}`);
      stretch ??= [Math.max(0, cut.at - 0.5), cut.at + 0.5];
    } else if (!hit.length && aud.length && aud.length === idx.length) {
      lines.push(`On the timeline it marks empty space on the sound lane "${tracks[aud[0]].name}" from ${secs(t0)} to ${secs(Math.max(t1, t0 + 1))}: a sound change. Nothing plays there, so make a sound for that time (sound).`);
      shorts.push(`Sound ${eng.fmt(t0)} to ${eng.fmt(Math.max(t1, t0 + 1))}`);
      stretch ??= [t0, Math.max(t1, t0 + 1)];
    } else if (!hit.length) {
      if (one.kind === "line" || one.kind === "arrow") {
        const ca = clipAtPoint(eng, one.from[0], one.from[1]);
        if (ca) lines.push(`It starts on ${q(ca)}: ${one.kind === "arrow" ? "move it here" : "connect it to here"}.`);
      }
      const lane = l1 < 0 ? "on the ruler" : l0 >= tracks.length ? "under the last lane" : tracks[Math.max(0, l0)]?.id === main ? "on the main line, where nothing plays" : tracks[Math.max(0, l0)]?.kind === "video" ? "on a picture layer" : "on a sound lane";
      const past = t0 >= eng.length - 0.05 ? " (after the end of the cut)" : "";
      lines.push(`On the timeline it marks empty space ${lane} from ${secs(t0)} to ${secs(Math.max(t1, t0 + 1))}${past}: make something there (a picture or a clip for that time).${one.kind !== "line" && one.kind !== "arrow" ? ` It is ${MARK_MEANS[one.kind]}.` : ""}`);
      shorts.push(`Empty ${eng.fmt(t0)} to ${eng.fmt(Math.max(t1, t0 + 1))}`);
      stretch ??= [t0, Math.max(t1, t0 + 1)];
    } else {
      if (aud.length) lines.push(`That is a sound change: it is on ${aud.map((i) => `the sound lane "${tracks[i].name}"`).join(", ")} (a sound edit: gain, fade, cut, isolate, or a new sound).`);
      lines.push(`On the timeline it ${isLoop(s) ? "circles" : "marks"} ${secs(t0)} to ${secs(t1)} of ${hit.map((c) => `${q(c)} (a ${kindOf(c)}, ${secs(c.start)} to ${secs(end(c))})`).join(", ")}.`);
      if (tl.length === 1 || !["arrow", "cross"].includes(tlMark?.kind ?? "")) {
        if (one.kind === "cross" || one.kind === "scribble") lines.push(`It is ${MARK_MEANS[one.kind]}: ${one.kind === "cross" ? `remove ${hit.length > 1 ? "them" : "it"}, or the stretch crossed (${secs(t0)} to ${secs(t1)})` : "replace or cover that stretch"}.`);
        else if (one.kind === "arrow") {
          const ca = clipAtPoint(eng, one.from[0], one.from[1]);
          lines.push(`It is ${MARK_MEANS.arrow}: from ${ca ? q(ca) : secs(one.from[0])} to ${secs(Math.max(0, one.to[0]))}${tracks[Math.floor(one.to[1])] ? ` on the lane "${tracks[Math.floor(one.to[1])].name}"` : ""}: move it there.`);
        } else if (one.kind === "line") {
          const ca = clipAtPoint(eng, one.from[0], one.from[1]),
            cb = clipAtPoint(eng, one.to[0], one.to[1]);
          lines.push(ca && cb && ca !== cb ? `It is ${MARK_MEANS.line}: it joins ${q(ca)} and ${q(cb)} (a transition between them, or put them together).` : `It is ${MARK_MEANS.line}.`);
        } else lines.push(`It is ${MARK_MEANS[one.kind]}.`);
      }
      for (const c of hit) {
        const f = factsOf(c, cards);
        if (f) lines.push(`Shot facts of "${c.name}": ${f}.`);
      }
      shorts.push(hit.length === 1 ? `"${hit[0].name}"` : `${hit.length} clips`);
      stretch ??= [t0, Math.max(t1, t0 + 0.5)];
    }
  }
  if (whole && tlMark?.kind === "cross") {
    lines.push(crossed.length ? `On the timeline it is ${MARK_MEANS.cross}: it crosses ${crossed.map((c) => `${q(c)} (a ${kindOf(c)}, ${secs(c.start)} to ${secs(end(c))})`).join(", ")} from ${secs(stretch![0])} to ${secs(stretch![1])}: remove ${crossed.length > 1 ? "them" : "it"}, or that stretch.` : `On the timeline it is ${MARK_MEANS.cross} over empty space (${secs(stretch![0])} to ${secs(stretch![1])}): close that gap.`);
    shorts.push(crossed.length === 1 ? `Remove "${crossed[0].name}"` : `Remove ${crossed.length} clips`);
  } else if (whole) shorts.push("Move");
  if (sound && nonSound) sound.only = false;
  const span = stretch ?? [n.t, n.t + 2];
  const said = wordsIn(eng, span[0], span[1]);
  if (said) lines.push(`Words said in ${secs(span[0])} to ${secs(span[1])}: "${said}".`);
  return { lines: [...new Set(lines)], short: [...new Set(shorts)].join(" · "), stretch: span, sound, mark: pic.length ? markOf(pic, 1600, 900) : tlMark };
}

/**
 * What a drawing on the board is about (round 8, D3): per card the part it marks, then the kind of mark and what its
 * ends touch (an arrow from one card to another, a line joining two, a cross over one), and each card's facts.
 * strokes are in board coordinates; name says a card in words.
 */
export function readBoard(strokes: Stroke[], cards: Node[], name: (n: Node) => string): string[] {
  const cl = (v: number) => Math.max(0, Math.min(1, v));
  if (!strokes.length) return cards.map((n) => `- ${name(n)}: the whole card${n.src ? `, file ${n.src}` : ""} (no drawing, the user means this card).`);
  const m = markOf(strokes);
  const inside = (n: Node, x: number, y: number) => x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h;
  const onAt = (x: number, y: number) => cards.filter((n) => n.type !== "section" && inside(n, x, y)).sort((a, b) => a.w * a.h - b.w * b.h)[0] ?? cards.find((n) => inside(n, x, y));
  if (!cards.length) {
    const b = bbox(strokes)!;
    return [`- No card, on empty board around x ${Math.round(b.x0)}, y ${Math.round(b.y0)} (${Math.round(b.x1 - b.x0)} by ${Math.round(b.y1 - b.y0)}). The mark is ${MARK_MEANS[m.kind]}. Make something there, about that size.`];
  }
  // the card drawn ON is the subject: the one most of the ink lies on (the smallest card that holds a point)
  const hits = new Map<Node, number>();
  for (const st of strokes) for (let i = 0; i + 1 < st.length; i += 2) {
    const c = onAt(st[i], st[i + 1]);
    if (c) hits.set(c, (hits.get(c) ?? 0) + 1);
  }
  const subject = [...hits.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  const kindOf = (n: Node) =>
    n.type === "image" ? (n.made ? "made picture" : n.shot ? "shot (a frame of a film)" : "picture") : n.type === "video" ? (n.made ? "made clip" : "clip") : n.type === "audio" ? "sound" : n.type === "note" ? "note" : n.type === "text" ? "text card" : n.type === "section" ? "section" : n.type;
  // only the cards the ink touches are "marked" (an arrow or a line names its other end below)
  const out = cards.filter((n) => !subject || hits.has(n)).map((n) => {
    const b = bbox(strokes.map((s) => s.map((v, i) => (i % 2 ? (v - n.y) / Math.max(1, n.h) : (v - n.x) / Math.max(1, n.w)))))!;
    const cx = cl((b.x0 + b.x1) / 2),
      cy = cl((b.y0 + b.y1) / 2);
    const whole = b.x0 <= 0.02 && b.y0 <= 0.02 && b.x1 >= 0.98 && b.y1 >= 0.98;
    const sh = n.shot ?? {};
    const facts = (["camera", "light", "role"] as const).map((k) => (sh[k] != null && String(sh[k]).trim() ? `${k} ${String(sh[k]).trim()}` : "")).filter(Boolean);
    const what = (n.prompt || n.made?.prompt || "").trim();
    // on a note or text card: the lines the mark covers, so "this" is those words
    const lines = n.type === "note" || n.type === "text" ? (n.text ?? "").split("\n").filter((l) => l.trim()) : [];
    const marked = lines.length ? lines.slice(Math.floor(cl(b.y0) * lines.length), Math.max(Math.floor(cl(b.y0) * lines.length) + 1, Math.ceil(cl(b.y1) * lines.length))).join(" / ") : "";
    return `- ${name(n)} (a ${kindOf(n)}): it ${strokes.some(isLoop) ? "circles" : "marks"} ${whole ? "the whole card" : `${pct(cl(b.x0))} to ${pct(cl(b.x1))} across, ${pct(cl(b.y0))} to ${pct(cl(b.y1))} down of it (the ${regionName(cx, cy)})`}${n.src ? `, file ${n.src}` : ""}${facts.length ? `; shot facts: ${facts.join(", ")}` : ""}${what ? `; prompt: "${what.slice(0, 120)}"` : ""}${marked ? `; the marked words: "${marked.slice(0, 300)}"` : ""}.`;
  });
  if (subject) out.unshift(`- Drawn on: ${name(subject)} (a ${kindOf(subject)}). This card is what the user means: the change is to it (to the marked part when the mark covers only part), unless the mark clearly points from it to something else.`);
  const a = onAt(m.from[0], m.from[1]),
    b = onAt(m.to[0], m.to[1]);
  if (m.kind === "arrow") out.push(`- The mark is ${MARK_MEANS.arrow}: from ${a ? name(a) : "empty board"} to ${b && b !== a ? name(b) : `x ${Math.round(m.to[0])}, y ${Math.round(m.to[1])}${b ? " on the same card" : " (empty board)"}`}. Move it there, put it before or after it, or use the first for the second (a reference).`);
  else if (m.kind === "line") out.push(a && b && a !== b ? `- The mark is ${MARK_MEANS.line}: it joins ${name(a)} and ${name(b)}: connect them (a wire, one as the other's reference) or a transition between them.` : `- The mark is ${MARK_MEANS.line}.`);
  else if (m.kind === "cross") out.push(`- The mark is ${MARK_MEANS.cross}: remove what it crosses${cards.length === 1 ? ` (the marked part of ${name(cards[0])}, or the card itself if it crosses the whole card)` : ""}.`);
  else out.push(`- The mark is ${MARK_MEANS[m.kind]}.`);
  return out;
}

/** The card a drawing is on (round 9): the one most of its ink lies on, the smallest card holding each point. */
export function subjectOf(strokes: Stroke[], cards: Node[]): Node | undefined {
  const inside = (n: Node, x: number, y: number) => x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h;
  const hits = new Map<Node, number>();
  for (const st of strokes)
    for (let i = 0; i + 1 < st.length; i += 2) {
      const c = cards.filter((n) => n.type !== "section" && inside(n, st[i], st[i + 1])).sort((a, b) => a.w * a.h - b.w * b.h)[0];
      if (c) hits.set(c, (hits.get(c) ?? 0) + 1);
    }
  return [...hits.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
}
