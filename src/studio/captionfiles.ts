/**
 * Caption files: read and write .srt, .vtt, .ass and .lrc. A caption is a line of text with a start and an end in
 * seconds of the cut. No dependencies, so it can run anywhere (the Studio, a script).
 */

export type Cue = { start: number; end: number; text: string };
export type CaptionFormat = "srt" | "vtt" | "ass" | "lrc";
export const CAPTION_FORMATS: CaptionFormat[] = ["srt", "vtt", "ass", "lrc"];

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const p2 = (n: number) => String(Math.floor(n)).padStart(2, "0");

/** "00:01:02,500", "01:02.500", "1:02:03.5" and "0:00:01.50" (ASS) to seconds; NaN when it is not a time. */
export function parseStamp(s: string) {
  const m = s.trim().match(/^(?:(\d+):)?(\d+):(\d+)(?:[.,](\d+))?$/);
  if (!m) return NaN;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number(`0.${m[4]}`) : 0);
}
function stamp(t: number, sep: "," | ".", fixedHours = true, digits = 3) {
  const ms = Math.round(Math.max(0, t) * 10 ** digits);
  const f = ms % 10 ** digits,
    s = Math.floor(ms / 10 ** digits);
  const h = Math.floor(s / 3600);
  const body = `${p2((s % 3600) / 60)}:${p2(s % 60)}${sep}${String(f).padStart(digits, "0")}`;
  return fixedHours ? `${p2(h)}:${body}` : `${h}:${body}`;
}

const clean = (cues: Cue[]) =>
  cues
    .filter((c) => c.text.trim() && Number.isFinite(c.start) && Number.isFinite(c.end))
    .map((c) => ({ start: r3(Math.max(0, c.start)), end: r3(Math.max(c.start + 0.1, c.end)), text: c.text.trim() }))
    .sort((a, b) => a.start - b.start);

/** Tags and markup out of one line of caption text: <i>, {\an8}, <00:01.000>, &nbsp;. */
const plain = (s: string) =>
  s
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/<\d+:\d+(?::\d+)?[.,]\d+>/g, "")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\\N/g, "\n")
    .replace(/\\n/g, " ")
    .replace(/\\h/g, " ");

/** Which format a file is, by its name, else by what it starts with. */
export function formatOf(name: string, text: string): CaptionFormat | null {
  const ext = name.toLowerCase().match(/\.(srt|vtt|ass|ssa|lrc)$/)?.[1];
  if (ext) return (ext === "ssa" ? "ass" : ext) as CaptionFormat;
  const head = text.replace(/^﻿/, "").trimStart();
  if (/^WEBVTT/.test(head)) return "vtt";
  if (/^\[Script Info\]/i.test(head)) return "ass";
  if (/^\[\d+:\d+(?:[.:]\d+)?\]/.test(head)) return "lrc";
  if (/-->/.test(head)) return "srt";
  return null;
}

export function parseCaptions(text: string, format: CaptionFormat): Cue[] {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (format === "ass") return parseAss(src);
  if (format === "lrc") return parseLrc(src);
  return parseCues(src);
}

/** .srt and .vtt share blocks of: optional id, "a --> b", then text lines. */
function parseCues(src: string): Cue[] {
  const out: Cue[] = [];
  for (const block of src.split(/\n{2,}/)) {
    const lines = block.split("\n");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0 || /^(NOTE|STYLE|REGION)\b/.test(lines[0])) continue;
    const m = lines[i].match(/^\s*(\S+)\s*-->\s*(\S+)/);
    if (!m) continue;
    const a = parseStamp(m[1]),
      b = parseStamp(m[2]);
    const t = plain(lines.slice(i + 1).join("\n")).trim();
    if (Number.isFinite(a) && Number.isFinite(b) && t) out.push({ start: a, end: b, text: t });
  }
  return clean(out);
}

/** .ass: the Dialogue lines, by the Format line of [Events]. */
function parseAss(src: string): Cue[] {
  let cols: string[] = ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv", "effect", "text"];
  const out: Cue[] = [];
  let events = false;
  for (const raw of src.split("\n")) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) events = /^\[events\]$/i.test(line);
    if (!events) continue;
    const f = line.match(/^Format:\s*(.*)$/i);
    if (f) {
      cols = f[1].split(",").map((s) => s.trim().toLowerCase());
      continue;
    }
    const d = line.match(/^Dialogue:\s*(.*)$/i);
    if (!d) continue;
    // the text is last and may hold commas
    const parts = d[1].split(",");
    const row: Record<string, string> = {};
    cols.forEach((k, i) => (row[k] = i === cols.length - 1 ? parts.slice(i).join(",") : (parts[i] ?? "")));
    const a = parseStamp(row.start ?? ""),
      b = parseStamp(row.end ?? "");
    const t = plain(row.text ?? "").trim();
    if (Number.isFinite(a) && Number.isFinite(b) && t) out.push({ start: a, end: b, text: t });
  }
  return clean(out);
}

/** .lrc: "[mm:ss.xx] words": a line lasts until the next one (the last one 3 s); "[00:01.00][00:20.00] chorus" repeats. */
function parseLrc(src: string): Cue[] {
  const rows: { t: number; text: string }[] = [];
  for (const line of src.split("\n")) {
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!stamps.length) continue;
    const text = plain(line.replace(/\[[^\]]*\]/g, "")).trim();
    if (!text) continue;
    for (const s of stamps) rows.push({ t: Number(s[1]) * 60 + Number(s[2].replace(":", ".")), text });
  }
  rows.sort((a, b) => a.t - b.t);
  return clean(rows.map((r, i) => ({ start: r.t, end: rows[i + 1] ? rows[i + 1].t : r.t + 3, text: r.text })));
}

export function writeCaptions(cues: Cue[], format: CaptionFormat, opts: { title?: string; size?: [number, number] } = {}): string {
  const cs = clean(cues);
  if (format === "srt") return cs.map((c, i) => `${i + 1}\n${stamp(c.start, ",")} --> ${stamp(c.end, ",")}\n${c.text}\n`).join("\n");
  if (format === "vtt") return `WEBVTT\n\n${cs.map((c, i) => `${i + 1}\n${stamp(c.start, ".")} --> ${stamp(c.end, ".")}\n${c.text}\n`).join("\n")}`;
  if (format === "lrc") {
    const t = (s: number) => {
      const cs100 = Math.round(s * 100);
      return `[${p2(Math.floor(cs100 / 6000))}:${p2((cs100 / 100) % 60)}.${String(cs100 % 100).padStart(2, "0")}]`;
    };
    return `${opts.title ? `[ti:${opts.title}]\n` : ""}${cs.map((c) => `${t(c.start)}${c.text.replace(/\n/g, " ")}`).join("\n")}\n`;
  }
  const [w, h] = opts.size ?? [1920, 1080];
  const at = (s: number) => {
    const c = Math.round(s * 100);
    return `${Math.floor(c / 360000)}:${p2((c / 6000) % 60)}:${p2((c / 100) % 60)}.${String(c % 100).padStart(2, "0")}`;
  };
  return [
    "[Script Info]",
    `Title: ${opts.title ?? "Captions"}`,
    "ScriptType: v4.00+",
    `PlayResX: ${w}`,
    `PlayResY: ${h}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,Inter,${Math.round(h * 0.045)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,0,2,40,40,${Math.round(h * 0.08)},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...cs.map((c) => `Dialogue: 0,${at(c.start)},${at(c.end)},Default,,0,0,0,,${c.text.replace(/\n/g, "\\N")}`),
    "",
  ].join("\n");
}
