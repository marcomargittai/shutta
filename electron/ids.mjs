// Short IDs you can say: "bako", "tiruva". Every piece of the Studio (a clip on a timeline, a sound, a shot, a line)
// gets one the first time it is asked for, and keeps it. They live in <data>/ids.json:
//   { "ids": { "bako": { "ref": { kind, board, film, src?, stem?, in, dur, name, cut?, clip? }, "at": <ms> } }, "keys": { "<key>": "bako" } }
// A clip on a timeline is known by its cut and clip id, so it keeps its ID when it is trimmed or moved (the ref is
// brought up to date); anything else by what it is (film, file, part, in, dur).
// Syllables are a consonant and a vowel (14 x 5 = 70). Two syllables give 4,900 IDs; when 70% of a length is taken the
// next length opens (343,000 with three, 24 million with four), so they stay as short as they can and never run out.
import { existsSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { randomInt } from "node:crypto";
import path from "node:path";

const C = "bdfgklmnprstvz";
const V = "aeiou";
// words that read as something else
const AVOID = /^(kaka|pipi|popo|sesu|nazi|dama|mama|papa|pupu|titi|sisi|fuku|baka|kuso|puta|bobo)/;

let file = "";
let reg = null;
let saving = Promise.resolve();

export function setIdsHome(data) {
  file = path.join(data, "ids.json");
  reg = null;
}
function load() {
  if (reg) return reg;
  try {
    reg = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  } catch {
    reg = null;
  }
  reg ??= { ids: {}, keys: {} };
  reg.ids ??= {};
  reg.keys ??= {};
  return reg;
}
function save() {
  const body = `${JSON.stringify(reg, null, 2)}\n`;
  saving = saving.then(async () => {
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, body);
    await rename(tmp, file);
  }).catch(() => {});
  return saving;
}
const word = (n) => Array.from({ length: n }, () => C[randomInt(C.length)] + V[randomInt(V.length)]).join("");
function fresh() {
  const r = load();
  const taken = Object.keys(r.ids);
  for (let n = 2; ; n++) {
    const room = (C.length * V.length) ** n;
    const used = taken.filter((k) => k.length === n * 2).length;
    if (used > room * 0.7) continue;
    for (let i = 0; i < 200; i++) {
      const w = word(n);
      if (!r.ids[w] && !AVOID.test(w)) return w;
    }
  }
}
const q3 = (x) => (Number.isFinite(Number(x)) ? Number(Number(x).toFixed(3)) : undefined);
/** What a piece is, as a key: a timeline clip by its place, anything else by its content. */
function keyOf(ref) {
  if (ref.cut && ref.clip) return `clip|${ref.board}|${ref.cut}|${ref.clip}`;
  return ["piece", ref.board, ref.film, ref.src && ref.src !== ref.film ? ref.src : "", ref.stem ?? "", q3(ref.in), q3(ref.dur)].join("|");
}
function clean(ref) {
  const out = {};
  for (const k of ["kind", "board", "film", "src", "stem", "name", "cut", "clip"]) if (typeof ref[k] === "string" && ref[k]) out[k] = ref[k].slice(0, 400);
  for (const k of ["in", "dur"]) if (q3(ref[k]) != null) out[k] = q3(ref[k]);
  return out;
}

/** The ID of each ref (made the first time). */
export async function idsFor(refs) {
  const r = load();
  let changed = false;
  const out = refs.map((raw) => {
    const ref = clean(raw ?? {});
    if (!ref.film) return null;
    const key = keyOf(ref);
    let id = r.keys[key];
    if (!id || !r.ids[id]) {
      id = fresh();
      r.keys[key] = id;
      r.ids[id] = { ref, at: Date.now() };
      changed = true;
    } else if (JSON.stringify(r.ids[id].ref) !== JSON.stringify(ref)) {
      r.ids[id].ref = ref;
      changed = true;
    }
    return id;
  });
  if (changed) await save();
  return out;
}
/** What an ID stands for, or null. Takes "bako", "#bako" or "Name #bako". */
export function refOfId(id) {
  const m = /#?([a-z]{4,12})\s*$/i.exec(String(id ?? "").trim());
  return (m && load().ids[m[1].toLowerCase()]?.ref) || null;
}
