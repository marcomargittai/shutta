import { useState } from "react";
import { Icon } from "./icons";
import { Pop } from "./Pop";
import { setThemePref, THEME_NAMES, useThemePref, type ThemePref } from "./theme";

const icon = (p: ThemePref) => (p === "light" ? Icon.sun : p === "dark" ? Icon.moon : Icon.themeSystem);

/** The theme, top right of the top bar: one small icon (the mode in use), its menu has System, Light and Dark. */
export function ThemeButton() {
  const theme = useThemePref();
  const [at, setAt] = useState<DOMRect | null>(null);
  return (
    <>
      <button
        className={`icon theme-btn${at ? " on" : ""}`}
        title={`Theme: ${THEME_NAMES[theme].toLowerCase()}`}
        aria-label="Theme"
        aria-haspopup="menu"
        onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())}
      >
        {icon(theme)}
      </button>
      {at ? (
        <Pop at={at} align="end" onClose={() => setAt(null)} keep=".theme-btn" className="menu sb-menu theme-menu">
          {(["system", "light", "dark"] as ThemePref[]).map((p) => (
            <button
              key={p}
              className={theme === p ? "check" : undefined}
              onClick={() => {
                setThemePref(p);
                setAt(null);
              }}
            >
              <span className="sb-micon">{icon(p)}</span>
              {p === "system" ? "System" : THEME_NAMES[p]}
              <span className="ck">{theme === p ? "✓" : ""}</span>
            </button>
          ))}
        </Pop>
      ) : null}
    </>
  );
}
