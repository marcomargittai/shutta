import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * The Studio on its own, for a claude.ai artifact page (src/artifact/). Separate from the app's build: relative
 * paths, its own output folder, and the two app modules the Studio reaches for (live events, board thumbnails)
 * swapped for stand-ins. scripts/artifact-export.mjs runs it with --outDir set to the export folder.
 */
const shims = path.join(import.meta.dirname, "src/artifact/shims.ts");
const swap: Plugin = {
  name: "shutta-artifact-shims",
  enforce: "pre",
  resolveId(source, importer) {
    if (!importer || !importer.includes(`${path.sep}src${path.sep}studio${path.sep}`)) return null;
    if (source === "../live" || source === "../Item") return shims;
    return null;
  },
};

export default defineConfig({
  root: path.join(import.meta.dirname, "src/artifact"),
  base: "./",
  publicDir: false,
  plugins: [swap, react()],
  build: {
    outDir: path.join(import.meta.dirname, "dist-artifact"),
    emptyOutDir: false,
    assetsDir: "app",
    // one script and one stylesheet: fewer files to publish
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
