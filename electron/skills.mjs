// Skills (after HyperFrames): instructions the user can hand the board's Claude with a message. A skill is a Markdown
// file: the first line is its name, the rest what Claude should do. Built-in ones ship in electron/skills/, the user's
// own live in <data>/skills/ (one wins over a built-in of the same name).
//   GET  /api/skills          [{ id, name, text, own }]
//   POST /api/skills/new      makes <data>/skills/new-skill.md (a free name), opens it in its own app: { id, path }
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const builtIn = path.join(path.dirname(fileURLToPath(import.meta.url)), "skills");

async function readDir(dir, own) {
  let names = [];
  try {
    names = (await readdir(dir)).filter((f) => f.endsWith(".md")).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const f of names) {
    const raw = (await readFile(path.join(dir, f), "utf8").catch(() => "")).replace(/\r\n/g, "\n");
    const [first, ...rest] = raw.split("\n");
    const name = first.replace(/^#+\s*/, "").trim();
    if (!name) continue;
    out.push({ id: `${own ? "own" : "app"}:${f.slice(0, -3)}`, name, text: rest.join("\n").trim(), own });
  }
  return out;
}

export async function listSkills(data) {
  const mine = await readDir(path.join(data, "skills"), true);
  const taken = new Set(mine.map((s) => s.name.toLowerCase()));
  return [...mine, ...(await readDir(builtIn, false)).filter((s) => !taken.has(s.name.toLowerCase()))];
}

export async function newSkill(data) {
  const dir = path.join(data, "skills");
  await mkdir(dir, { recursive: true });
  let file = path.join(dir, "new-skill.md");
  for (let i = 2; existsSync(file); i++) file = path.join(dir, `new-skill-${i}.md`);
  await writeFile(file, "New skill\nWrite what Claude should do when you pick this skill. The first line is its name.\n");
  return { id: `own:${path.basename(file, ".md")}`, path: path.relative(data, file).split(path.sep).join("/"), full: file };
}
