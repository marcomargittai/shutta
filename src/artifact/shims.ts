/**
 * Stand-ins for the two app modules the Studio imports from outside src/studio/ (vite.artifact.config.ts swaps them
 * in): no server events, no board thumbnails.
 */
type Listener = (path: string) => void;
const listeners = new Set<Listener>();

/** src/live.ts onFileChange: here the page itself says when a cut changed (another viewer, through db). */
export function onFileChange(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export const emitChange = (path: string) => listeners.forEach((l) => l(path));

/** src/Item.tsx small: a board-sized still of a film. The page has none; the Studio draws from the sprites instead. */
export const small = (_path: string, _w: number, _t?: number) => "";
