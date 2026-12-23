// Scenes: clips drawn by code (3D, particles, motion graphics), written by Claude and kept as code, so they can be changed.
//
// A scene is a JavaScript module:
//
//   export default function ({ canvas, width, height, fps, duration, params, assets, shader }) {
//     return (t, frame) => { /* draw the picture at t seconds onto canvas (2D or WebGL2) */ };
//   }
//
// `shader(glsl)` is a shortcut for a picture made in one fragment shader: glsl holds `vec4 scene(vec2 uv, float t)`
// (uv from the bottom left, 0..1; the colour and how solid it is), with the uniforms `res` (pixels) and one float per
// number in params, by its name. It returns the draw function.
//
// A scene that names THREE (or is given a 3D model) also gets `THREE` (three.js, with the parts scripts/bundle-three.mjs
// adds: RoomEnvironment, passes, MeshSurfaceSampler) and `stage({ alpha, exposure })`: { renderer, scene, camera, fit },
// a soft studio light set up and `fit(object, part)` that centres an object and scales it to that part of the frame. A model asset (.glb)
// arrives as three.js loads it: { scene, animations, cameras }.
//
// Every frame is drawn on its own (time never runs), in a hidden window of its own with no network, no files and no way
// back into the app: a scene gets only its params and the assets it was given. Random numbers are the same every time.
// Files: media/<board>/scenes/<id>/scene.js, scene.json and v<n>.mp4 (or .webm when it is see-through).

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { toolEnv } from "./tools.mjs";

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const even = (v) => Math.max(16, Math.min(2160, Math.round(v / 2) * 2));
const MAX_SECONDS = 30;
const MAX_MODEL = 80 * 1024 * 1024;
const TYPES = { ".glb": "model/gltf-binary", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

const PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; connect-src data: blob:; img-src data: blob:"><body style="margin:0;background:transparent"><script>
(() => {
  let seed = 1;
  Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, o) { return real.call(this, kind, /webgl/.test(kind) ? { antialias: true, ...o, preserveDrawingBuffer: true } : o); };
  const shaderFor = (canvas, params) => (glsl) => {
    const gl = canvas.getContext("webgl2", { premultipliedAlpha: false });
    if (!gl) throw new Error("No WebGL2 here");
    const names = Object.keys(params).filter((k) => typeof params[k] === "number" && /^[a-zA-Z]\\w*$/.test(k));
    const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("The shader does not compile: " + gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, make(gl.VERTEX_SHADER, "#version 300 es\\nin vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }"));
    gl.attachShader(p, make(gl.FRAGMENT_SHADER, "#version 300 es\\nprecision highp float;\\nuniform vec2 res;\\nuniform float shuttaTime;\\nout vec4 shuttaOut;\\n" + names.map((n) => "uniform float " + n + ";\\n").join("") + "#line 1\\n" + glsl + "\\nvoid main(){ shuttaOut = clamp(scene(gl_FragCoord.xy / res, shuttaTime), 0.0, 1.0); }"));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("The shader does not link: " + gl.getProgramInfoLog(p));
    gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(p, "p");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(gl.getUniformLocation(p, "res"), canvas.width, canvas.height);
    for (const n of names) gl.uniform1f(gl.getUniformLocation(p, n), params[n]);
    const time = gl.getUniformLocation(p, "shuttaTime");
    return (t) => { gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform1f(time, t); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  };
  // a camera, a renderer and a soft studio around it, ready for a model
  const stageFor = (THREE, canvas) => ({ alpha = false, exposure = 1, fov = 30 } = {}) => {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha, preserveDrawingBuffer: true });
    renderer.setSize(canvas.width, canvas.height, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new THREE.RoomEnvironment(), 0.04).texture;
    const camera = new THREE.PerspectiveCamera(fov, canvas.width / canvas.height, 0.05, 200);
    camera.position.set(0, 0, 6);
    const fit = (object, part = 0.8) => {
      // that part of the frame's narrower side, seen from where the camera starts, whichever way the object is turned
      const size = part * 12 * Math.tan((fov * Math.PI) / 360) * Math.min(1, camera.aspect);
      const box = new THREE.Box3().setFromObject(object), mid = box.getCenter(new THREE.Vector3()), d = box.getSize(new THREE.Vector3());
      const group = new THREE.Group(), k = size / (d.length() || 1);
      object.position.sub(mid);
      group.add(object);
      group.scale.setScalar(k);
      return group;
    };
    return { renderer, scene, camera, fit };
  };
  const say = (e) => String((e && e.message) || e).slice(0, 1500);
  let canvas, draw;
  window.shuttaSetup = async (q) => {
    try {
      canvas = document.createElement("canvas");
      canvas.width = q.width; canvas.height = q.height;
      document.body.append(canvas);
      const assets = {};
      const lib = q.three ? await import(URL.createObjectURL(new Blob([window.shuttaThree], { type: "text/javascript" }))) : null;
      const three = lib ? { THREE: lib.THREE, stage: stageFor(lib.THREE, canvas) } : {};
      for (const [k, url] of Object.entries(q.assets)) {
        if (url.startsWith("data:model/")) {
          assets[k] = await lib.loadModel(await (await fetch(url)).arrayBuffer()).catch((e) => { throw new Error("The model " + k + " did not load: " + (/DRACO/i.test(e.message) ? "it is Draco compressed, export it again without compression" : e.message)); });
          continue;
        }
        const im = new Image(); im.src = url; await im.decode(); assets[k] = im;
      }
      const mod = await import(URL.createObjectURL(new Blob([q.code], { type: "text/javascript" })));
      if (typeof mod.default !== "function") throw new Error("The scene has no export default function");
      draw = await mod.default({ canvas, width: q.width, height: q.height, fps: q.fps, duration: q.duration, params: q.params, assets, shader: shaderFor(canvas, q.params), ...three });
      if (typeof draw !== "function") throw new Error("The scene should return a function (t, frame) that draws one frame");
      return { ok: true };
    } catch (e) { return { error: say(e) }; }
  };
  window.shuttaFrame = async (t, i) => {
    try {
      await draw(t, i);
      const b = await new Promise((r) => canvas.toBlob(r, "image/png"));
      const u = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
      return { png: u.slice(u.indexOf(",") + 1) };
    } catch (e) { return { error: say(e) }; }
  };
})();
</script>`;

/** One frame that never ends (a loop in the code) must not hang the app: its window is closed. */
const within = (p, ms, what) => {
  let timer;
  return Promise.race([p, new Promise((_, no) => (timer = setTimeout(() => no(bad(what)), ms)))]).finally(() => clearTimeout(timer));
};

async function draw(file, q) {
  const { BrowserWindow, session } = await import("electron");
  const ses = session.fromPartition(`shutta-scene-${Math.random().toString(36).slice(2)}`);
  ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(data|blob):/.test(d.url) }));
  ses.setPermissionRequestHandler((_, __, done) => done(false));
  const win = new BrowserWindow({ show: false, width: 400, height: 400, skipTaskbar: true, webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  win.shuttaScene = true; // main.mjs never brings this one forward
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  let ff;
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
    const js = (code) => win.webContents.executeJavaScript(code);
    const { alpha, out: _out, ...rest } = q;
    rest.three = /\bTHREE\b|\bstage\b/.test(q.code) || Object.values(q.assets).some((a) => a.startsWith("data:model/"));
    if (rest.three) await js(`window.shuttaThree = ${JSON.stringify(await readFile(new URL("./scene-three.js", import.meta.url), "utf8"))}; 1`);
    const ready = await within(js(`shuttaSetup(${JSON.stringify(rest).replace(/\u2028|\u2029/g, "")})`), 30000, "The scene took too long to set up");
    if (ready.error) throw bad(`The scene did not start. ${ready.error}`);
    // every frame is a key frame, so the viewer and the export land on any moment at once
    const enc = alpha
      ? ["-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-g", "1", "-crf", "18", "-b:v", "0", "-deadline", "realtime", "-cpu-used", "5", "-row-mt", "1"]
      : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "15", "-g", "1", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
    ff = spawn("nice", ["-n", "5", "ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-c:v", "png", "-framerate", String(q.fps), "-i", "-", "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", ...enc, "-y", file], { env: toolEnv() });
    let err = "",
      closed = false;
    ff.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    ff.stdin.on("error", () => {});
    const done = new Promise((r) => {
      ff.on("error", (e) => ((closed = true), r(String(e.message))));
      ff.on("close", (code) => ((closed = true), r(code === 0 ? null : err.trim() || `ffmpeg stopped (${code})`)));
    });
    const frames = Math.max(1, Math.round(q.duration * q.fps));
    for (let i = 0; i < frames && !closed; i++) {
      const f = await within(js(`shuttaFrame(${i / q.fps}, ${i})`), 20000, `Frame ${i} took over 20 s to draw`);
      if (f.error) throw bad(`Frame ${i} failed. ${f.error}`);
      if (!ff.stdin.write(Buffer.from(f.png, "base64"))) await Promise.race([new Promise((r) => ff.stdin.once("drain", r)), done]);
    }
    ff.stdin.end();
    const failed = await done;
    if (failed) throw bad(`The scene was not saved: ${failed}`, 500);
  } catch (e) {
    ff?.kill("SIGKILL");
    throw e;
  } finally {
    win.destroy();
  }
}

let line = Promise.resolve();
/**
 * Make a scene, or a new version of one: { board, scene?: its folder id, name, code?, params?, assets?: { name: data path
 * of a picture or a .glb model }, dur, size: [w, h], fps?, alpha? }. What is left out stays as it was. One at a time.
 */
export function makeScene(data, q) {
  const next = line.then(() => make(data, q));
  line = next.catch(() => {});
  return next;
}

async function make(data, q) {
  if (!/^[\w-]+$/.test(String(q.board ?? ""))) throw bad("Which board?");
  if (q.scene != null && !/^[\w-]+$/.test(String(q.scene))) throw bad("Which scene?");
  const slug = String(q.name ?? "scene").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "scene";
  const id = q.scene ?? `${slug}-${Math.random().toString(36).slice(2, 7)}`;
  const rel = `media/${q.board}/scenes/${id}`;
  const dir = path.join(data, rel);
  const old = q.scene ? await readFile(path.join(dir, "scene.json"), "utf8").then(JSON.parse).catch(() => null) : null;
  if (q.scene && !old) throw bad("That scene is not there", 404);
  const code = typeof q.code === "string" && q.code.trim() ? q.code : old ? await readFile(path.join(dir, "scene.js"), "utf8") : "";
  if (!code) throw bad("A scene needs code");
  const duration = Number(q.dur ?? old?.dur ?? 4);
  if (!(duration > 0 && duration <= MAX_SECONDS)) throw bad(`A scene is up to ${MAX_SECONDS} s long`);
  const size = (q.size ?? old?.size ?? [1080, 1920]).map((v) => even(Number(v) || 1080));
  const fps = Math.min(60, Math.max(12, Math.round(Number(q.fps ?? old?.fps ?? 30))));
  const params = { ...old?.params, ...q.params };
  const from = { ...old?.assets, ...q.assets };
  const assets = {};
  for (const [k, p] of Object.entries(from)) {
    const full = path.resolve(data, String(p));
    const type = TYPES[path.extname(full).toLowerCase()];
    if (!full.startsWith(path.join(data, "media") + path.sep) || !type) throw bad(`${k} should be a picture (jpg, png, webp) or a 3D model (glb) in media/`);
    if (!existsSync(full)) throw bad(`${p} is not there`, 404);
    if ((await stat(full)).size > MAX_MODEL) throw bad(`${p} is over ${MAX_MODEL / 1024 / 1024} MB`);
    assets[k] = `data:${type};base64,${(await readFile(full)).toString("base64")}`;
  }
  const alpha = !!(q.alpha ?? old?.alpha);
  await mkdir(dir, { recursive: true });
  const n = Math.max(0, ...(await readdir(dir)).map((f) => Number(f.match(/^v(\d+)\./)?.[1] ?? 0))) + 1;
  const name = `v${n}.${alpha ? "webm" : "mp4"}`;
  const tmp = path.join(dir, `.${name}.part.${alpha ? "webm" : "mp4"}`);
  try {
    await draw(tmp, { code, params, assets, duration, fps, width: size[0], height: size[1], alpha });
    await rename(tmp, path.join(dir, name));
  } catch (e) {
    await rm(tmp, { force: true });
    if (!old) await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  const info = { name: q.name ?? old?.name ?? "Scene", dur: duration, size, fps, alpha, params, assets: from, version: n };
  await writeFile(path.join(dir, "scene.js"), code);
  await writeFile(path.join(dir, "scene.json"), `${JSON.stringify(info, null, 2)}\n`);
  return { id, src: `${rel}/${name}`, ...info };
}
