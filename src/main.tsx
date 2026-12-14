import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyTheme } from "./theme";
import { needPro, PlanHost } from "./Plan";
import { SupportHost } from "./Support";
import { SoundSetupHost, watchSoundTools } from "./SoundSetup";

// Light or dark before anything draws, so the wrong theme never flashes.
applyTheme();

// Every request from the window to its own server says so (the server refuses changes without it).
const plain = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!(url.startsWith("/") || url.startsWith(location.origin))) return plain(input, init);
  init = { ...init, headers: { ...(init.headers as Record<string, string>), "x-film-board": "1" } };
  // 402 { need: "pro" }: the free plan's limit (a second project, inviting people). Show the plan, wherever it came from.
  return plain(input, init).then((r) => {
    watchSoundTools(r); // { needs: "sound-tools" }: offer to install them (src/SoundSetup.tsx)
    if (r.status === 402)
      void r
        .clone()
        .json()
        .then((j: { need?: string; error?: string }) => j?.need === "pro" && needPro(j.error))
        .catch(() => {});
    return r;
  });
};

createRoot(document.getElementById("root")!).render(
  <>
    <App />
    <PlanHost />
    <SupportHost />
    <SoundSetupHost />
  </>,
);
