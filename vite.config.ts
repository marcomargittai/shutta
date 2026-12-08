import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The UI only. The server (boards, media, live changes) lives in electron/server.mjs.
export default defineConfig({
  root: path.join(import.meta.dirname, "src"),
  base: "/",
  publicDir: false,
  plugins: [react()],
  build: { outDir: path.join(import.meta.dirname, "dist"), emptyOutDir: true },
});
