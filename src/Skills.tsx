import { useState, useSyncExternalStore } from "react";
import { FI } from "./flowIcons";
import { Pop } from "./Pop";

/**
 * Skills (after HyperFrames): ready instructions for the board's Claude. A skill is a Markdown file, its first line the
 * name and the rest what Claude should do: the app's own (electron/skills/) and the user's (<data>/skills/*.md,
 * `GET /api/skills`). Picking one in the Skills menu (the Claude panel's composer, the chat bar) adds it as a chip;
 * the next message takes its text along as instructions (`takeSkills` in App's ask) and the chips clear.
 */
export type Skill = { id: string; name: string; text: string; own: boolean };

let picked: Skill[] = [];
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const usePicked = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => picked,
  );
const toggle = (s: Skill) => ((picked = picked.some((x) => x.id === s.id) ? picked.filter((x) => x.id !== s.id) : [...picked, s]), tell());
const drop = (id: string) => ((picked = picked.filter((x) => x.id !== id)), tell());

/** The skills picked for the next message, as text for Claude's context; they are used up. */
export function takeSkills(): string {
  if (!picked.length) return "";
  const text = `\n\nThe user picked ${picked.length === 1 ? "this skill" : "these skills"} for this message. Follow ${picked.length === 1 ? "its" : "their"} instructions while you do what they ask:\n${picked.map((s) => `\nSkill "${s.name}":\n${s.text}`).join("\n")}`;
  picked = [];
  tell();
  return text;
}
export const skillNames = () => picked.map((s) => s.name);

/** The Skills button and its menu; `chips` also draws the picked ones (with × on hover). */
export function SkillsButton({ className = "fl-chat-btn", chips = true }: { className?: string; chips?: boolean }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const [list, setList] = useState<Skill[] | null>(null);
  const on = usePicked();
  const open = (r: DOMRect) => {
    setAt(r);
    void fetch("/api/skills")
      .then((x) => x.json())
      .then((x: Skill[]) => setList(Array.isArray(x) ? x : []))
      .catch(() => setList([]));
  };
  return (
    <>
      {chips && on.length ? (
        <span className="fl-skill-chips">
          {on.map((s) => (
            <span key={s.id} className="fl-skill-chip" data-tip={`Skill: ${s.name}`}>
              {s.name}
              <button aria-label={`Leave ${s.name} out`} onClick={() => drop(s.id)}>
                {FI.close}
              </button>
            </span>
          ))}
        </span>
      ) : null}
      <button className={`${className} fl-skills-btn${on.length ? " on" : ""}`} data-tip="Skills: ready instructions for Claude" aria-label="Skills" onClick={(e) => (at ? setAt(null) : open(e.currentTarget.getBoundingClientRect()))}>
        {FI.list}
      </button>
      {at ? (
        <Pop at={at} side="above" onClose={() => setAt(null)} keep=".fl-skills-btn" className="menu fl-menu fl-skills-menu">
          <span className="fl-menu-head">Skills</span>
          {list === null ? <span className="fl-menu-head">Loading...</span> : null}
          {(list ?? []).map((s) => {
            const sel = on.some((x) => x.id === s.id);
            return (
              <button key={s.id} className={sel ? "check" : ""} data-tip={s.text.slice(0, 140)} onClick={() => toggle(s)}>
                <span className="fl-add-name">{s.name}</span>
                <span className="fl-ck">{sel ? FI.check : null}</span>
              </button>
            );
          })}
          <span className="menu-sep" />
          <button onClick={() => (setAt(null), void fetch("/api/skills/new", { method: "POST", headers: { "x-film-board": "1" } }))}>
            <span className="fl-add-ic">{FI.plus}</span>
            <span className="fl-add-name">New skill</span>
          </button>
        </Pop>
      ) : null}
    </>
  );
}
