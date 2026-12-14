import { useEffect, useState } from "react";
import { createElement as h } from "react";

/** Light, dark, or whatever the Mac is set to. Stored per machine. Tokens: src/theme.css. */
export type ThemePref = "system" | "light" | "dark";

const KEY = "shutta-theme";
const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
const listeners = new Set<(p: ThemePref) => void>();

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {}
  return "system";
}

/** The mode on screen now. */
export function resolvedTheme(p: ThemePref = getThemePref()): "light" | "dark" {
  return p === "system" ? (media?.matches ? "dark" : "light") : p;
}

/** Sets data-theme on <html>. Call before the first render so the wrong theme never flashes. */
export function applyTheme(p: ThemePref = getThemePref()) {
  document.documentElement.dataset.theme = resolvedTheme(p);
}

export function setThemePref(p: ThemePref) {
  try {
    localStorage.setItem(KEY, p);
  } catch {}
  applyTheme(p);
  listeners.forEach((f) => f(p));
}

// While on "system", follow the Mac when it switches.
media?.addEventListener("change", () => {
  if (getThemePref() === "system") applyTheme("system");
});
// Another window of the app changed it.
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    applyTheme();
    listeners.forEach((f) => f(getThemePref()));
  });

/** The stored choice, kept up to date (another window, the menu, the toggle). */
export function useThemePref(): ThemePref {
  const [pref, setPref] = useState<ThemePref>(getThemePref);
  useEffect(() => {
    listeners.add(setPref);
    return () => void listeners.delete(setPref);
  }, []);
  return pref;
}

export const THEME_NAMES: Record<ThemePref, string> = { system: "Follow the Mac", light: "Light", dark: "Dark" };

const NEXT: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<ThemePref, string> = { system: "Theme: follows the Mac", light: "Theme: light", dark: "Theme: dark" };
const svg = { width: 16, height: 16, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.4 } as const;
const ICON: Record<ThemePref, () => ReturnType<typeof h>> = {
  // Half-filled circle: follows the system.
  system: () => h("svg", svg, h("circle", { cx: 10, cy: 10, r: 6.5 }), h("path", { d: "M10 3.5a6.5 6.5 0 010 13z", fill: "currentColor", stroke: "none" })),
  light: () =>
    h(
      "svg",
      svg,
      h("circle", { cx: 10, cy: 10, r: 3.2 }),
      h("path", { d: "M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4", strokeLinecap: "round" }),
    ),
  dark: () => h("svg", svg, h("path", { d: "M15.5 12.5A6.5 6.5 0 017.5 4.5a6.5 6.5 0 108 8z", strokeLinejoin: "round" })),
};

/** A quiet icon button that cycles system, light, dark. */
export function ThemeToggle({ className = "icon" }: { className?: string }) {
  const [pref, setPref] = useState<ThemePref>(getThemePref);
  useEffect(() => {
    listeners.add(setPref);
    return () => void listeners.delete(setPref);
  }, []);
  return h(
    "button",
    { type: "button", className: `${className} theme-toggle`, title: `${LABEL[pref]} (click for ${NEXT[pref]})`, "aria-label": LABEL[pref], onClick: () => setThemePref(NEXT[pref]) },
    ICON[pref](),
  );
}
