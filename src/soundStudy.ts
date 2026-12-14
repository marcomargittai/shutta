/**
 * The measured sound design of a broken-down film (electron/sound-study.py) in words: per film for its section, the
 * sound strip and Claude, and per shot as plain facts on the shot (shot.hit, shot.stems, shot.db, shot.sync).
 */
import type { ShotStudy, SoundStudy, SyncEvent } from "./types";

/** The shot facts the study writes. Measured, so Claude and the panel never overwrite them. */
export const STUDY_KEYS = ["hit", "stems", "db", "sync"] as const;

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : `${v}%`);
const sec = (v: number) => `${Number(v).toFixed(2).replace(/0$/, "")} s`;
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const dbs = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)} dB`;
const kindName = (e: SyncEvent) => (e.kind === "punch" ? `punch (${e.detail ?? "scale"})` : e.kind === "flash" ? "flash" : e.detail ? "hard change" : "cut");
const rises = (e: { db: number; stem: string | null }) => `${dbs(e.db)}${e.stem ? ` on ${e.stem}` : ""}`;
const answer = (e: { hit: boolean; db: number; stem: string | null }) => (e.hit ? `hit ${rises(e)}` : `no hit${e.db >= 2 ? ` (rises ${rises(e)})` : ""}`);

/** The stem mix as "drums 56%, bass 41%, other 3%" (largest first, the ones under 1% left out). */
export const stemMix = (mix: Record<string, number>) =>
  Object.entries(mix)
    .filter(([, v]) => v >= 1)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}%`)
    .join(", ") || "silent";

/** One shot's measured sound, as shot facts. The shot is found by its start (the cut it begins on). */
export function shotFacts(shots: ShotStudy[] | undefined, start: number): Record<string, string | number> {
  const s = shots?.find((x) => Math.abs(x.start - start) < 0.06);
  if (!s) return {};
  const out: Record<string, string | number> = {
    hit: !s.cut ? "Opens the film" : s.cut.hit ? `Hit on the cut, ${rises(s.cut)}` : `No hit on the cut${s.cut.db >= 2 ? ` (rises ${rises(s.cut)})` : ""}`,
    stems: stemMix(s.mix),
  };
  if (s.db !== null) out.db = s.db;
  const inside = s.events.map((e) => `${kindName(e)} at ${sec(e.t)}: ${answer(e)}`);
  out.sync = [`${s.hits} sound ${s.hits === 1 ? "hit" : "hits"} in the shot`, ...inside].join("; ");
  return out;
}

/** The film's sound design in short lines. */
export function studyLines(st: SoundStudy): string[] {
  const y = st.sync;
  const stems = Object.entries(y.hit_stems).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ");
  return [
    `Stems: ${stemMix(st.share_pct)}. Music runs under ${st.music_under_pct}% of the film.`,
    `${st.bpm ? `Tempo ${st.bpm} BPM (from the drums)` : "No steady beat"}${st.key ? `, key ${st.key} (${st.key_conf >= 0.6 ? "sure" : st.key_conf >= 0.4 ? "fairly sure" : "a guess"})` : ""}.`,
    `Loudness by tenths, dB under the loudest: ${st.arc_db.join(", ")}. Range ${st.range_db} dB.`,
    `Hits: ${st.hits} (${st.hits_per_s} a second). ${st.cuts_with_hit_pct}% of the cuts get a hit; ${st.hits_on_cuts_pct}% of the hits land on a cut.`,
    `With the picture (within 0.1 s): ${n(y.cuts, "hard cut")} (shot cuts and hard changes inside shots), ${pct(y.cuts_with_hit_pct)} hit; ${n(y.flashes, "flash", "flashes")}, ${pct(y.flashes_with_hit_pct)} hit; ${n(y.punches, "zoom or scale punch", "zoom or scale punches")}, ${pct(y.punches_with_hit_pct)} hit. ${pct(y.hits_on_picture_pct)} of the sound's hits land on something the picture does${y.hit_db_avg !== null ? `; those hits rise ${dbs(y.hit_db_avg)} on average` : ""}${stems ? `, carried by ${stems}` : ""}.`,
    st.dips.length ? `Quiet dips: ${st.dips.map(([t, d, after]) => `${sec(t)} for ${sec(d)}${after !== null ? `, then ${dbs(after)}` : ", to the end"}`).join("; ")}.` : "No quiet dips.",
    st.risers.length ? `Risers: ${st.risers.map(([t, d]) => `${sec(t)} (${sec(d)})`).join(", ")}.` : "No risers.",
    `Ending: ${st.last_big_hit_from_end !== null ? `last big hit ${sec(st.last_big_hit_from_end)} before the end${st.last_hit_ring_s !== null ? `, rings ${sec(st.last_hit_ring_s)}` : ""}` : "no big hit"}, tail ${dbs(st.tail_db)}, ends on ${st.end_dominant}.`,
    `Bands, dB against the whole mix: ${Object.entries(st.bands).map(([k, v]) => `${k} ${v}`).join(", ")}.`,
  ];
}

/** A few words for the sound strip's header. */
export function studyBrief(st: SoundStudy): string {
  const y = st.sync;
  return [
    st.bpm ? `${st.bpm} BPM` : null,
    st.key && st.key_conf >= 0.4 ? st.key : null,
    `${st.hits} hits`,
    `cuts hit ${pct(st.cuts_with_hit_pct)}`,
    y.flashes + y.punches ? `punches + flashes hit ${pct(y.visual_with_hit_pct)}` : null,
    `range ${st.range_db} dB`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What the study sends per film to the board (the per-shot part goes onto the shots instead). */
export function forBoard(st: SoundStudy & { shots?: ShotStudy[] }): SoundStudy {
  const { shots: _shots, ...rest } = st;
  return rest;
}
