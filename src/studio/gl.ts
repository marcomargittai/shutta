/**
 * The Studio's picture: one WebGL2 compositor that the viewer draws with every frame and the export renders with,
 * frame by frame, so what you see is what you get. Each picture clip is a layer (a video, a still or a text card)
 * drawn into the frame, filled to cover it, through one shader: the colour grade (a match to another shot, exposure,
 * temperature, contrast, the look), the effects (blur, sharpen, vignette, grain) and, if the clip has one, a code
 * layer: a few lines of GLSL whose numbers become sliders.
 */
import { fileUrl } from "./model";

/** A clip's colour and effects. Every number's neutral value is 0 (or 1 for the multipliers). */
export type Grade = {
  /** A match to another shot: per channel, colour = colour × gain + offset (from matchGrade). */
  mgain?: [number, number, number];
  moff?: [number, number, number];
  exposure?: number; // stops, -3..3
  temp?: number; // -1 cool .. 1 warm
  tint?: number; // -1 green .. 1 magenta
  contrast?: number; // -1..1
  saturation?: number; // -1 (grey) .. 1
  lift?: number; // -0.3..0.3 blacks
  gamma?: number; // -1..1 mids
  gain?: number; // -1..1 whites
  fade?: number; // 0..1 milky blacks
  vignette?: number; // 0..1
  grain?: number; // 0..1
  blur?: number; // 0..1
  sharpen?: number; // 0..1
};
/**
 * A code layer: the body of GLSL `vec3 fx(vec3 c, vec2 uv, float t)` (c: the graded colour, uv: 0..1 in the frame,
 * t: seconds) returning the new colour. Four sliders arrive as a, b, cc and d (0..1); `at(vec2 off)` reads the clip's
 * picture next to this pixel, `h(vec2)` is noise.
 */
export type CodeFx = { name: string; code: string; params?: [number, number, number, number] };
/** px, py: a pan of the picture inside the clip's own frame (auto reframe), in frame units; x and y move the frame itself. */
export type Transform = { scale?: number; x?: number; y?: number; rot?: number; shake?: number; px?: number; py?: number };
/** The frame u (0..1) of the way through a clip that glides from a to b. */
export function tfAt(a: Transform | undefined, b: Transform | undefined, u: number): Transform | undefined {
  if (!b) return a;
  const e = u * u * (3 - 2 * u);
  const l = (k: keyof Transform, d: number) => (a?.[k] ?? d) + ((b[k] ?? a?.[k] ?? d) - (a?.[k] ?? d)) * e;
  return { scale: l("scale", 1), x: l("x", 0), y: l("y", 0), rot: l("rot", 0), shake: l("shake", 0), px: l("px", 0), py: l("py", 0) };
}

/** Parts of the clip's own frame cut away: left, top, right, bottom (0..1 of its width or height). */
export type Crop = [number, number, number, number];
/**
 * A mask over a clip, in its own frame (0..1 from the top left): a shape at x, y, w by h, turned rot degrees, its edge
 * softened by feather (a part of the frame's height); invert keeps the outside. linear keeps what is above a line through
 * x, y; mirror keeps a band h high along it.
 */
export type Mask = { shape: "rect" | "ellipse" | "linear" | "mirror"; x?: number; y?: number; w?: number; h?: number; rot?: number; feather?: number; invert?: boolean };
export const BLEND_MODES = ["normal", "multiply", "screen", "overlay", "soft-light", "darken", "lighten", "difference", "add"] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
const MASK_SHAPES = ["none", "rect", "ellipse", "linear", "mirror"] as const;

export type Layer = {
  src: TexImageSource;
  sw: number;
  sh: number;
  opacity: number;
  grade?: Grade;
  fx?: CodeFx | null;
  tf?: Transform;
  /** Text cards are drawn as they are (no cover crop). */
  fit?: "cover" | "contain";
  /** "invert": drawn in negative ink, black over light picture and white over dark. */
  blend?: "invert";
  /** Quick fixes (src/studio/QuickFix.tsx): edges cut away, mirrored, a mask, how it mixes with what is under it. */
  crop?: Crop;
  flip?: [boolean, boolean];
  mask?: Mask;
  mode?: BlendMode;
  /** A stable key for the texture: the same element keeps its texture. */
  key: string;
};

const VS = `#version 300 es
in vec2 p;
out vec2 v;
void main(){ v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FS = (fx: string) => `#version 300 es
precision highp float;
in vec2 v;
out vec4 o;
uniform sampler2D tex;
uniform vec2 uvScale, uvOff, uvPan;
uniform float rot, opacity, time, aspect;
uniform vec3 mgain, moff;
uniform float exposure, temp, tint, contrast, saturation, lift, gamma, gain, fade, vignette, grain, blur, sharpen;
uniform float ink;
uniform sampler2D back;
uniform vec2 backPx;
uniform vec2 px;
uniform vec4 knobs;
float h(vec2 q){ return fract(sin(dot(q, vec2(12.9898,78.233))) * 43758.5453); }
vec2 suv;
// the clip's own picture, offset from where this pixel samples it (for splits, smears, echoes)
vec3 at(vec2 off){ return texture(tex, suv + off).rgb; }
vec3 fx(vec3 c, vec2 uv, float t){
  float a = knobs.x, b = knobs.y, cc = knobs.z, d = knobs.w;
  ${fx || "return c;"}
}
uniform vec4 crop;
uniform vec2 flip;
uniform float bscale;
uniform int mshape;
uniform vec4 mrect;
uniform vec2 mopt;
uniform float minv;
uniform int mode;
float maskAt(vec2 b){
  if (mshape == 0) return 1.0;
  vec2 d = b - mrect.xy;
  d.x *= aspect;
  float cs = cos(mopt.x), sn = sin(mopt.x);
  d = vec2(cs * d.x + sn * d.y, -sn * d.x + cs * d.y);
  vec2 e = max(vec2(mrect.z * aspect, mrect.w) * 0.5, vec2(1e-4));
  float sd;
  if (mshape == 1) { vec2 r = abs(d) - e; sd = length(max(r, 0.0)) + min(max(r.x, r.y), 0.0); }
  else if (mshape == 2) sd = (length(d / e) - 1.0) * min(e.x, e.y);
  else if (mshape == 3) sd = d.y;
  else sd = abs(d.y) - e.y;
  float f = max(mopt.y, 1e-4);
  float m = 1.0 - smoothstep(-f, f, sd);
  return minv > 0.5 ? 1.0 - m : m;
}
vec3 blendWith(vec3 b, vec3 s){
  if (mode == 1) return b * s;
  if (mode == 2) return 1.0 - (1.0 - b) * (1.0 - s);
  if (mode == 3) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b));
  if (mode == 4) return (1.0 - 2.0 * s) * b * b + 2.0 * s * b;
  if (mode == 5) return min(b, s);
  if (mode == 6) return max(b, s);
  if (mode == 7) return abs(b - s);
  if (mode == 8) return min(b + s, 1.0);
  return s;
}
void main(){
  // the layer's own frame: centred, rotated, scaled, moved, then cropped to cover
  vec2 q = v - 0.5;
  q.x *= aspect;
  float cs = cos(rot), sn = sin(rot);
  q = mat2(cs, -sn, sn, cs) * q;
  q.x /= aspect;
  // the clip's own frame, 0..1 from its top left: crop and mask are drawn in it
  vec2 bq = (q - uvOff) / bscale + 0.5;
  bq.y = 1.0 - bq.y;
  if (bq.x < crop.x || bq.x > 1.0 - crop.z || bq.y < crop.y || bq.y > 1.0 - crop.w) { o = vec4(0.0); return; }
  float mk = maskAt(bq);
  if (mk <= 0.0) { o = vec4(0.0); return; }
  vec2 uv = (q - uvOff - uvPan) / uvScale + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { o = vec4(0.0); return; }
  uv.y = 1.0 - uv.y;
  if (flip.x > 0.5) uv.x = 1.0 - uv.x;
  if (flip.y > 0.5) uv.y = 1.0 - uv.y;
  suv = uv;
  vec4 s = texture(tex, uv);
  // textures arrive premultiplied: grade the real colour, multiply by alpha once at the end
  vec3 c = s.rgb / max(s.a, 1e-4);
  if (blur > 0.001 || sharpen > 0.001) {
    vec2 r = px * (1.0 + blur * 18.0);
    vec3 acc = vec3(0.0);
    for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) acc += texture(tex, uv + vec2(float(i), float(j)) * r).rgb;
    acc /= 25.0;
    acc /= max(s.a, 1e-4);
    c = mix(c, acc, clamp(blur * 1.2, 0.0, 1.0));
    c += (c - acc) * sharpen * 2.5;
  }
  c = c * mgain + moff;
  c *= exp2(exposure);
  c *= vec3(1.0 + temp * 0.12, 1.0 - tint * 0.08, 1.0 - temp * 0.12);
  c = (1.0 + gain * 0.5) * (c + lift * (1.0 - c));
  c = pow(max(c, 0.0), vec3(1.0 / max(0.2, 1.0 + gamma * 0.6)));
  c = (c - 0.5) * (1.0 + contrast) + 0.5;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.0 + saturation);
  c = mix(c, 0.07 + c * 0.86, fade);
  c = fx(c, v, time);
  if (vignette > 0.001) {
    vec2 d = (v - 0.5) * vec2(aspect, 1.0);
    c *= 1.0 - vignette * smoothstep(0.25, 0.95, length(d) * 1.1);
  }
  if (grain > 0.001) c += (h(v * 1000.0 + fract(time * 7.13)) - 0.5) * grain * 0.18;
  if (ink > 0.5) {
    // negative ink: dark where the picture behind is light, light where it is dark (read softly, a few pixels round)
    vec3 bk = vec3(0.0);
    for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) bk += texture(back, v + vec2(float(i), float(j)) * backPx * 2.5).rgb;
    c = vec3(dot(bk / 25.0, vec3(0.299, 0.587, 0.114)) > 0.5 ? 18.0 / 255.0 : 244.0 / 255.0);
  }
  if (mode > 0) c = blendWith(texture(back, v).rgb, clamp(c, 0.0, 1.0));
  o = vec4(clamp(c, 0.0, 1.0) * opacity * s.a * mk, opacity * s.a * mk);
}`;

const N: Required<Omit<Grade, "mgain" | "moff">> = { exposure: 0, temp: 0, tint: 0, contrast: 0, saturation: 0, lift: 0, gamma: 0, gain: 0, fade: 0, vignette: 0, grain: 0, blur: 0, sharpen: 0 };

export class Picture {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private progs = new Map<string, { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> } | null>();
  private tex = new Map<string, { t: WebGLTexture; used: number; src?: TexImageSource }>();
  private buf: WebGLBuffer;
  private back: WebGLTexture | null = null;
  /** The last code layer that would not compile, and why. */
  error = "";

  constructor(canvas?: HTMLCanvasElement) {
    this.canvas = canvas ?? document.createElement("canvas");
    const gl = this.canvas.getContext("webgl2", { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error("This Mac cannot draw WebGL2 here");
    this.gl = gl;
    this.buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }
  private prog(fx: string) {
    if (this.progs.has(fx)) return this.progs.get(fx)!;
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "does not compile");
      return s;
    };
    let out: { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> } | null = null;
    try {
      const p = gl.createProgram()!;
      gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS(fx)));
      gl.bindAttribLocation(p, 0, "p");
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "does not link");
      out = { p, u: new Map() };
      this.error = "";
    } catch (e) {
      this.error = String((e as Error).message).replace(/ERROR: 0:(\d+):/g, (_, n) => `line ${Number(n) - 20}:`).trim();
      if (!fx) throw e;
    }
    this.progs.set(fx, out);
    return out;
  }
  /** Whether a code layer compiles (and the error if not), without drawing. */
  check(code: string) {
    this.progs.delete(code);
    const ok = !!this.prog(code);
    return ok ? "" : this.error;
  }
  size(w: number, h: number) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }
  /** Draw the layers, bottom first, into the frame (black behind). */
  draw(layers: Layer[], time: number) {
    const gl = this.gl;
    const W = this.canvas.width,
      H = this.canvas.height;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const now = performance.now();
    for (const L of layers) {
      if (L.opacity <= 0.001 || !L.sw || !L.sh) continue;
      const pr = this.prog(L.fx?.code ?? "") ?? this.prog("")!;
      gl.useProgram(pr.p);
      const u = (n: string) => {
        if (!pr.u.has(n)) pr.u.set(n, gl.getUniformLocation(pr.p, n));
        return pr.u.get(n)!;
      };
      // negative ink reads what is drawn so far
      gl.uniform1f(u("ink"), L.blend === "invert" ? 1 : 0);
      // a blend mode reads what is drawn so far, as the ink does
      const mode = Math.max(0, BLEND_MODES.indexOf(L.mode ?? "normal"));
      gl.uniform1i(u("mode"), mode);
      if (L.blend === "invert" || mode > 0) {
        gl.activeTexture(gl.TEXTURE1);
        if (!this.back) {
          this.back = gl.createTexture()!;
          gl.bindTexture(gl.TEXTURE_2D, this.back);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        } else gl.bindTexture(gl.TEXTURE_2D, this.back);
        gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, W, H, 0);
        gl.uniform1i(u("back"), 1);
        gl.uniform2f(u("backPx"), 1 / W, 1 / H);
        gl.activeTexture(gl.TEXTURE0);
      }
      // texture
      let t = this.tex.get(L.key);
      if (!t) {
        t = { t: gl.createTexture()!, used: now };
        this.tex.set(L.key, t);
        gl.bindTexture(gl.TEXTURE_2D, t.t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      t.used = now;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t.t);
      // A picture that does not move (a still, a text card) is sent to the GPU once; a playing video every frame.
      const still = typeof HTMLVideoElement === "undefined" || !(L.src instanceof HTMLVideoElement);
      if (!still || t.src !== L.src) {
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, L.src);
          // an image still loading is sent again until it has arrived
          const ready = !(L.src instanceof HTMLImageElement) || (L.src.complete && L.src.naturalWidth > 0);
          t.src = still && ready ? L.src : undefined;
        } catch {
          continue;
        }
      }
      gl.uniform1i(u("tex"), 0);
      // fit: cover the frame (or fit inside it), then the clip's own scale and position
      const fa = W / H,
        sa = L.sw / L.sh;
      const tf = L.tf ?? {};
      const k = tf.scale ?? 1;
      const cover = (L.fit ?? "cover") === "cover";
      const sx = cover ? Math.max(1, sa / fa) : Math.min(1, sa / fa),
        sy = cover ? Math.max(1, fa / sa) : Math.min(1, fa / sa);
      gl.uniform2f(u("uvScale"), sx * k, sy * k);
      // shake: a few slow sines, like a hand holding the camera, scaled up a little so no edge shows
      const sh = tf.shake ?? 0;
      const jx = sh ? sh * 0.012 * (Math.sin(time * 7.1) + 0.6 * Math.sin(time * 13.7 + 1.3) + 0.3 * Math.sin(time * 23.3)) : 0;
      const jy = sh ? sh * 0.012 * (Math.sin(time * 6.3 + 2.1) + 0.6 * Math.sin(time * 11.9 + 0.4) + 0.3 * Math.sin(time * 19.1)) : 0;
      if (sh) gl.uniform2f(u("uvScale"), sx * k * (1 + sh * 0.05), sy * k * (1 + sh * 0.05));
      gl.uniform2f(u("uvOff"), (tf.x ?? 0) + jx, -(tf.y ?? 0) + jy);
      gl.uniform2f(u("uvPan"), tf.px ?? 0, -(tf.py ?? 0));
      gl.uniform1f(u("rot"), ((tf.rot ?? 0) * Math.PI) / 180);
      // quick fixes: crop, flip and mask in the clip's own frame
      gl.uniform1f(u("bscale"), k * (1 + sh * 0.05));
      gl.uniform4fv(u("crop"), L.crop ?? [0, 0, 0, 0]);
      gl.uniform2f(u("flip"), L.flip?.[0] ? 1 : 0, L.flip?.[1] ? 1 : 0);
      const mk = L.mask;
      gl.uniform1i(u("mshape"), mk ? Math.max(0, MASK_SHAPES.indexOf(mk.shape)) : 0);
      gl.uniform4f(u("mrect"), mk?.x ?? 0.5, mk?.y ?? 0.5, mk?.w ?? 0.5, mk?.h ?? 0.5);
      gl.uniform2f(u("mopt"), ((mk?.rot ?? 0) * Math.PI) / 180, mk?.feather ?? 0.02);
      gl.uniform1f(u("minv"), mk?.invert ? 1 : 0);
      gl.uniform1f(u("aspect"), fa);
      gl.uniform1f(u("opacity"), L.opacity);
      gl.uniform1f(u("time"), time);
      gl.uniform2f(u("px"), 1 / L.sw, 1 / L.sh);
      const g = { ...N, ...(L.grade ?? {}) };
      gl.uniform3fv(u("mgain"), L.grade?.mgain ?? [1, 1, 1]);
      gl.uniform3fv(u("moff"), L.grade?.moff ?? [0, 0, 0]);
      for (const n of Object.keys(N) as (keyof typeof N)[]) gl.uniform1f(u(n), g[n]);
      gl.uniform4fv(u("knobs"), L.fx?.params ?? [0.5, 0.5, 0.5, 0.5]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    // forget textures not drawn for a while
    if (this.tex.size > 12)
      for (const [k, t] of this.tex)
        if (now - t.used > 4000) {
          gl.deleteTexture(t.t);
          this.tex.delete(k);
        }
  }
  /** The whole frame's pixels (RGBA, bottom row first). */
  read(into: Uint8Array) {
    const gl = this.gl;
    gl.readPixels(0, 0, this.canvas.width, this.canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, into);
  }
  /** A small copy of the frame for the scopes: RGBA, w×h. */
  sample(w = 96, h = 54) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(this.canvas, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  }
  dispose() {
    const gl = this.gl;
    for (const t of this.tex.values()) gl.deleteTexture(t.t);
    this.tex.clear();
  }
}

/** Mean and spread of each channel of a picture (sampled small), for matching one shot to another. */
export function stats(src: TexImageSource & CanvasImageSource, w = 64, h = 64) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const mean = [0, 0, 0],
    sq = [0, 0, 0];
  const n = w * h;
  for (let i = 0; i < d.length; i += 4)
    for (let k = 0; k < 3; k++) {
      const v = d[i + k] / 255;
      mean[k] += v;
      sq[k] += v * v;
    }
  const m = mean.map((x) => x / n);
  const sd = sq.map((x, k) => Math.sqrt(Math.max(1e-6, x / n - m[k] * m[k])));
  return { m, sd };
}
/** The grade that moves a shot's colour onto a reference's: per channel gain and offset, kept within sane limits. */
export function matchGrade(shot: ReturnType<typeof stats>, ref: ReturnType<typeof stats>): Pick<Grade, "mgain" | "moff"> {
  const gain = [0, 1, 2].map((k) => Math.min(2.2, Math.max(0.45, ref.sd[k] / shot.sd[k])));
  const off = [0, 1, 2].map((k) => Math.min(0.4, Math.max(-0.4, ref.m[k] - gain[k] * shot.m[k])));
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { mgain: gain.map(r) as [number, number, number], moff: off.map(r) as [number, number, number] };
}

/** Looks to start from: a name and a grade, each previewed on the clip itself. */
export const LOOKS: [string, Grade][] = [
  ["Clean", {}],
  ["Warm film", { temp: 0.35, contrast: 0.12, saturation: -0.08, fade: 0.25, grain: 0.25 }],
  ["Cold steel", { temp: -0.45, tint: -0.1, contrast: 0.25, saturation: -0.25, gain: -0.1 }],
  ["Bleach bypass", { contrast: 0.45, saturation: -0.55, gain: 0.1, sharpen: 0.2 }],
  ["Faded matte", { fade: 0.6, contrast: -0.15, saturation: -0.15, lift: 0.05 }],
  ["Night blue", { temp: -0.6, exposure: -0.3, contrast: 0.1, saturation: -0.2, vignette: 0.4 }],
  ["Hard mono", { saturation: -1, contrast: 0.5, grain: 0.3, vignette: 0.25 }],
  ["Soft glow", { blur: 0.12, exposure: 0.2, contrast: -0.1, fade: 0.15 }],
  ["Punchy", { contrast: 0.3, saturation: 0.3, vignette: 0.2 }],
];

/** Code layers to start from; Claude writes new ones the same way. */
export const CODE_FX: CodeFx[] = [
  { name: "Chromatic split", code: "vec2 o = vec2(a * 0.012, 0.0); return vec3(at(o).r, c.g, at(-o).b);", params: [0.5, 0.5, 0.5, 0.5] },
  { name: "Echo", code: "vec3 e = (at(vec2(0.0, a * 0.02)) + at(vec2(0.0, a * 0.04))) * 0.5; return mix(c, max(c, e), b);", params: [0.5, 0.6, 0.5, 0.5] },
  { name: "Scan lines", code: "float s = 0.5 + 0.5 * sin(uv.y * 800.0 * (0.3 + b)); return c * (1.0 - a * 0.5 * s);", params: [0.4, 0.5, 0.5, 0.5] },
  { name: "Duotone", code: "float l = dot(c, vec3(0.299, 0.587, 0.114)); vec3 lo = vec3(0.05, 0.05, 0.12) + vec3(b * 0.2); vec3 hi = vec3(1.0, 0.85 + cc * 0.15, 0.8); return mix(c, mix(lo, hi, l), a);", params: [1, 0.3, 0.5, 0.5] },
  { name: "Pulse", code: "return c * (1.0 + a * 0.6 * pow(0.5 + 0.5 * sin(t * 6.2831 * (0.5 + b * 3.5)), 4.0));", params: [0.5, 0.33, 0.5, 0.5] },
  { name: "Posterize", code: "float n = 2.0 + floor(b * 10.0); return mix(c, floor(c * n) / n, a);", params: [1, 0.3, 0.5, 0.5] },
];

/** A text card as a picture: drawn with the board's own fonts, transparent around the words. */
/**
 * A text card. `font`: a font file in the data folder (its own typeface, e.g. Chakra Petch); `track`: letter spacing
 * in em; `lead`: line height in sizes (1.08 by default); `ink: "invert"`: each letter turns dark on light picture and
 * light on dark (white text that flips what is behind it).
 */
export type TextCard = {
  value: string;
  size?: number;
  weight?: number;
  color?: string;
  align?: "left" | "center" | "right";
  x?: number;
  y?: number;
  mono?: boolean;
  caps?: boolean;
  bg?: string;
  font?: string;
  track?: number;
  lead?: number;
  ink?: "invert";
  /** Live captions: the word being said (its index in `value`, words split on spaces) drawn in this colour. */
  hl?: string;
  hlAt?: number;
};
/** A text card's `font` can name a font file in the data folder, or one of the Mac's own: "system:serif". */
const SYSTEM_FONTS: Record<string, string> = { "system:serif": "ui-serif, 'New York', Georgia, serif", "system:rounded": "ui-rounded, 'SF Pro Rounded', Inter, system-ui, sans-serif" };
const textCache = new Map<string, HTMLCanvasElement>();
const fonts = new Map<string, Promise<void> | true>();
const familyOf = (path: string) => `F${[...path].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(36)}`;
const fontUrl = (path: string) => {
  const u = fileUrl(path);
  return u === `/files/${path}` ? `/files/${path.split("/").map(encodeURIComponent).join("/")}` : encodeURI(u);
};
/** Load a text card's own font file (once); resolves when it can be drawn. */
export function loadFont(path: string): Promise<void> {
  const had = fonts.get(path);
  if (had === true) return Promise.resolve();
  if (had) return had;
  const p = new FontFace(familyOf(path), `url(${fontUrl(path)})`)
    .load()
    .then((f) => {
      document.fonts.add(f);
      fonts.set(path, true);
    })
    .catch(() => {
      fonts.set(path, true); // drawn with the fallback from now on
    });
  fonts.set(path, p);
  return p;
}
export function textCanvas(t: TextCard, w: number, h: number) {
  const key = JSON.stringify([t, w, h]);
  let c = textCache.get(key);
  if (c) return c;
  const sys = t.font ? SYSTEM_FONTS[t.font] : undefined;
  const pending = !!t.font && !sys && fonts.get(t.font) !== true;
  if (pending) void loadFont(t.font!);
  c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  const size = Math.round(((t.size ?? 8) / 100) * h);
  g.font = `${t.weight ?? 600} ${size}px ${sys ? `${sys}, ` : t.font && !pending ? `${familyOf(t.font)}, ` : ""}${t.mono ? "'TV Mono', ui-monospace, monospace" : "Inter, system-ui, sans-serif"}`;
  if (t.track) g.letterSpacing = `${t.track * size}px`;
  const lead = t.lead ?? 1.08;
  g.textAlign = t.align ?? "center";
  g.textBaseline = "middle";
  const lines = (t.caps ?? !t.mono ? t.value.toUpperCase() : t.value).split("\n");
  const x = (t.x ?? 0.5) * w,
    y0 = (t.y ?? 0.5) * h - ((lines.length - 1) * size * lead) / 2;
  if (t.bg) {
    const wd = Math.max(...lines.map((l) => g.measureText(l).width)) + size;
    g.fillStyle = t.bg;
    const bx = g.textAlign === "center" ? x - wd / 2 : g.textAlign === "right" ? x - wd + size / 2 : x - size / 2;
    g.beginPath();
    g.roundRect(bx, y0 - size * 0.8, wd, lines.length * size * lead + size * 0.6, size * 0.4);
    g.fill();
  }
  g.fillStyle = t.color ?? "#ffffff";
  if (t.hl && t.hlAt != null && t.hlAt >= 0) {
    // word by word, so the one being said can take its own colour
    let n = 0;
    const align = g.textAlign;
    const space = g.measureText(" ").width;
    lines.forEach((l, i) => {
      const words = l.split(" ");
      const wd = g.measureText(l).width;
      let wx = align === "center" ? x - wd / 2 : align === "right" ? x - wd : x;
      g.textAlign = "left";
      for (const w of words) {
        g.fillStyle = n++ === t.hlAt ? t.hl! : (t.color ?? "#ffffff");
        g.fillText(w, wx, y0 + i * size * lead);
        wx += g.measureText(w).width + space;
      }
      g.textAlign = align;
    });
  } else lines.forEach((l, i) => g.fillText(l, x, y0 + i * size * lead));
  if (pending) return c; // drawn again once its font is in
  if (textCache.size > 40) textCache.delete(textCache.keys().next().value!);
  textCache.set(key, c);
  return c;
}

/** Camera moves to start from: each glides the frame over the clip (the picture is zoomed in a little to keep its edges out). */
export const MOVES: [string, { tf?: Transform; tf2?: Transform }][] = [
  ["Still", {}],
  ["Push in", { tf: { scale: 1 }, tf2: { scale: 1.18 } }],
  ["Pull out", { tf: { scale: 1.18 }, tf2: { scale: 1 } }],
  ["Pan right", { tf: { scale: 1.14, x: 0.06 }, tf2: { scale: 1.14, x: -0.06 } }],
  ["Pan left", { tf: { scale: 1.14, x: -0.06 }, tf2: { scale: 1.14, x: 0.06 } }],
  ["Tilt up", { tf: { scale: 1.14, y: -0.06 }, tf2: { scale: 1.14, y: 0.06 } }],
  ["Tilt down", { tf: { scale: 1.14, y: 0.06 }, tf2: { scale: 1.14, y: -0.06 } }],
  ["Handheld", { tf: { scale: 1, shake: 0.6 }, tf2: { scale: 1, shake: 0.6 } }],
  ["Crash zoom", { tf: { scale: 1 }, tf2: { scale: 1.6 } }],
  ["Dutch turn", { tf: { scale: 1.2, rot: -4 }, tf2: { scale: 1.2, rot: 4 } }],
];
