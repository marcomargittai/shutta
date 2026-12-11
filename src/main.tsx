import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyTheme } from "./theme";

// Light or dark before anything draws, so the wrong theme never flashes.
applyTheme();

// Every request from the window to its own server says so (the server refuses changes without it).
const plain = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("/") || url.startsWith(location.origin)) init = { ...init, headers: { ...(init.headers as Record<string, string>), "x-film-board": "1" } };
  return plain(input, init);
};

createRoot(document.getElementById("root")!).render(<App />);
