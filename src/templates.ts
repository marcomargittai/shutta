import { STRUCTURES, type BoardFile, type Structure } from "./types";

/**
 * A new project is its own board (like a Figma file) with one empty page. Nothing is put on it for the user:
 * pages, sections and text appear when the user makes them. The structure only picks the project's beats.
 * Brand assets live on the brand board and are used here by their @name.
 */
export function projectTemplate(name: string, structure: Structure = "story"): BoardFile {
  const beats = [...STRUCTURES[structure].beats];
  return { name, beats, pages: [{ id: `page-${crypto.randomUUID().slice(0, 6)}`, name: "Page" }], nodes: [], wires: [] };
}
