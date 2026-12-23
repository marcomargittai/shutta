// three.js for scenes (electron/scenes.mjs) as one file, electron/scene-three.js: the page a scene is drawn in has no
// network, so everything it may use goes in with it. Runs after `pnpm install` and before every build.
import { createRequire } from "node:module";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
// esbuild comes with vite
const { build } = createRequire(createRequire(path.join(root, "package.json")).resolve("vite"))("esbuild");
await build({
  stdin: {
    resolveDir: root,
    contents: `
      import * as T from "three";
      import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
      import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
      import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
      import { MeshSurfaceSampler } from "three/examples/jsm/math/MeshSurfaceSampler.js";
      import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
      import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
      import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
      import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
      import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
      import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
      export const THREE = { ...T, RoomEnvironment, MeshSurfaceSampler, EffectComposer, RenderPass, ShaderPass, UnrealBloomPass, BokehPass, OutputPass };
      export const loadModel = (buffer) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, "");`,
  },
  bundle: true,
  minify: true,
  format: "esm",
  target: "chrome130",
  legalComments: "inline",
  outfile: path.join(root, "electron", "scene-three.js"),
});
