// Higgsfield (higgsfield.ai) as a second generator next to ElevenLabs, on the user's own API key (made in
// console.higgsfield.ai: a key id and a secret, kept together in the Keychain as "Film Board Higgsfield").
// Official API: https://api.higgsfield.ai, `Authorization: Key <id>:<secret>`, POST /<model path> starts a request,
// GET /requests/<id>/status says where it is; a finished request has `images[].url` or `video.url`, which expire, so
// the file is downloaded at once into <data>/media/<board>/generated/, like ElevenLabs takes.
// Takes made here have ids starting with "hf-", which is how generate.mjs sends their status here.

import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { readSecret, removeSecret, writeSecret } from "./keychain.mjs";

const API = "https://api.higgsfield.ai";
const SERVICE = "Film Board Higgsfield";
const ACCOUNT = "higgsfield";

/**
 * The models Shutta offers (also in src/models.json, with `by: "higgsfield"`): its id there, and the API path for
 * text only or for a start picture. From Higgsfield's API reference (docs.higgsfield.ai/docs/openapi.json).
 */
const MODELS = {
  "higgsfield-soul": { kind: "image", text: "higgsfield-ai/soul/standard" },
  "higgsfield-kling-2.5-turbo-pro": { kind: "video", text: "kling-video/v2.5-turbo/pro/text-to-video", image: "kling-video/v2.5-turbo/pro/image-to-video" },
  "higgsfield-hailuo-2.3": { kind: "video", text: "minimax/hailuo-2.3/standard/text-to-video", image: "minimax/hailuo-2.3/standard/image-to-video" },
};

export const isHiggsfieldModel = (id) => Object.hasOwn(MODELS, String(id ?? ""));
export const isHiggsfieldTake = (id) => String(id ?? "").startsWith("hf-");

let cached = null;
export async function getHiggsfieldKey() {
  cached ??= await readSecret(SERVICE, ACCOUNT);
  return cached;
}

const auth = (key) => ({ authorization: `Key ${key}` });

/** Save the key ("<key id>:<secret>", as the console shows them), checked first so a typo is never stored. */
export async function setHiggsfieldKey(raw) {
  const key = String(raw ?? "").replace(/\s+/g, "");
  if (!/^[\w.-]{8,200}:[\w.-]{8,300}$/.test(key)) throw new Error("Paste the key id and the secret as id:secret.");
  // There is no "who am I" call: asking for a request that does not exist answers 401 for a bad key, 404 for a good one.
  const r = await fetch(`${API}/requests/00000000-0000-4000-8000-000000000000/status`, { headers: auth(key) }).catch(() => null);
  if (!r) throw new Error("Could not reach Higgsfield.");
  if (r.status === 401 || r.status === 403) throw new Error("Higgsfield did not accept this key.");
  await writeSecret(SERVICE, ACCOUNT, key);
  cached = key;
}

export async function removeHiggsfieldKey() {
  cached = null;
  await removeSecret(SERVICE, ACCOUNT);
}

export async function higgsfieldStatus() {
  const key = await getHiggsfieldKey();
  return { connected: !!key, id: key ? `${key.split(":")[0].slice(0, 6)}…` : null };
}

function explain(status, body) {
  const d = body?.detail ?? body?.error ?? body?.message ?? "";
  const detail = typeof d === "string" ? d : JSON.stringify(d).slice(0, 200);
  if (status === 401) return "Higgsfield did not accept the API key. Paste it again in Connectors.";
  if (status === 402) return "Your Higgsfield API balance is empty. Top it up in console.higgsfield.ai.";
  if (status === 429) return "Higgsfield is busy or the limit is reached. Try again in a minute.";
  if (status === 422) return `Higgsfield refused a setting: ${detail}`;
  return detail || `Higgsfield answered ${status}`;
}

const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

/** The file of a reference: a path in the data folder, or a take made earlier (ElevenLabs or Higgsfield) by its id. */
async function refFile(data, ref) {
  if (ref.path) {
    const rel = String(ref.path);
    const full = path.resolve(rel.startsWith("/") ? path.join(data, "public", rel) : path.join(data, rel));
    if (!full.startsWith(data)) throw new Error("A reference is outside the data folder.");
    return full;
  }
  const id = String(ref.generation ?? "").replace(/[^\w-]+/g, "");
  if (!id) return null;
  for (const board of await readdir(path.join(data, "media")).catch(() => [])) {
    for (const ext of [".png", ".jpg", ".webp"]) {
      const f = path.join(data, "media", board, "generated", `${id}${ext}`);
      if (existsSync(f)) return f;
    }
  }
  throw new Error("A reference take is not on this Mac yet.");
}

/** A local picture handed to Higgsfield: it gives a one-hour upload link and the public link to pass on. */
async function upload(key, full) {
  const type = MIME[path.extname(full).toLowerCase()];
  if (!type) throw new Error(`${path.basename(full)} is not a picture Higgsfield can start from.`);
  if ((await stat(full)).size > 25 * 1024 * 1024) throw new Error(`${path.basename(full)} is over 25 MB.`);
  const r = await fetch(`${API}/files/generate-upload-url`, { method: "POST", headers: { ...auth(key), "content-type": "application/json" }, body: JSON.stringify({ content_type: type }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.upload_url || !d.public_url) throw new Error(explain(r.status, d));
  // The upload link is signed storage: it gets the file and its own headers, never the Higgsfield key.
  const put = await fetch(d.upload_url, { method: "PUT", headers: { "content-type": type, ...(d.upload_headers ?? {}) }, body: await readFile(full) });
  if (!put.ok) throw new Error("Could not send the picture to Higgsfield.");
  return d.public_url;
}

/** Start `count` takes, like generate.mjs start(); returns [{ id: "hf-<request id>", kind }]. */
export async function startHiggsfield(data, job) {
  const key = await getHiggsfieldKey();
  if (!key) throw Object.assign(new Error("Add your Higgsfield API key in Connectors first."), { code: "key" });
  const m = MODELS[job.model_id];
  const first = (job.refs ?? []).find((r) => ["start_frame", "image", "images", "reference_images"].includes(r.role || "images"));
  const file = first ? await refFile(data, first) : null;
  const route = file && m.image ? m.image : m.text;
  const body = { prompt: String(job.prompt ?? ""), ...(job.params ?? {}) };
  delete body.seed;
  if (m.kind === "image") body.num_images = 1;
  if (file && m.image) body.image_url = await upload(key, file);
  const count = Math.max(1, Math.min(4, Number(job.count) || 1));
  const ids = [];
  for (let i = 0; i < count; i++) {
    const r = await fetch(`${API}/${route}`, { method: "POST", headers: { ...auth(key), "content-type": "application/json", "idempotency-key": randomUUID() }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.request_id) {
      if (ids.length) break; // keep the takes that did start
      throw Object.assign(new Error(explain(r.status, d)), { code: r.status });
    }
    ids.push(`hf-${d.request_id}`);
  }
  return ids.map((id) => ({ id, kind: m.kind }));
}

const downloading = new Map();

/** Where a take stands; a finished one is downloaded once. Same answer shape as generate.mjs status(). */
export async function higgsfieldTakeStatus(data, board, id) {
  const dir = path.join(data, "media", board.replace(/[^\w-]+/g, ""), "generated");
  for (const ext of [".png", ".jpg", ".webp", ".mp4"]) if (existsSync(path.join(dir, `${id}${ext}`))) return { id, status: "completed", src: `media/${board}/generated/${id}${ext}` };
  const key = await getHiggsfieldKey();
  if (!key) return { id, status: "pending" };
  const r = await fetch(`${API}/requests/${id.slice(3)}/status`, { headers: auth(key) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return { id, status: r.status === 429 ? "generating" : "error", error: explain(r.status, d) };
  if (d.status === "nsfw") return { id, status: "error", error: "Higgsfield refused this prompt (moderation)." };
  if (d.status === "failed" || d.status === "canceled") return { id, status: "error", error: typeof d.error === "string" && d.error ? d.error : "The take failed." };
  const link = d.video?.url ?? d.images?.[0]?.url;
  if (d.status !== "completed" || !link) return { id, status: d.status === "queued" ? "pending" : "generating" };
  const ext = d.video?.url ? ".mp4" : /\.jpe?g(\?|$)/i.test(link) ? ".jpg" : /\.webp(\?|$)/i.test(link) ? ".webp" : ".png";
  const file = path.join(dir, `${id}${ext}`);
  if (!downloading.has(id)) {
    downloading.set(
      id,
      (async () => {
        await mkdir(dir, { recursive: true });
        const res = await fetch(link);
        if (!res.ok) throw new Error("Could not download the take.");
        await writeFile(`${file}.part`, Buffer.from(await res.arrayBuffer()));
        await rename(`${file}.part`, file);
      })().finally(() => setTimeout(() => downloading.delete(id), 5000)),
    );
  }
  await downloading.get(id);
  return { id, status: "completed", src: `media/${board}/generated/${id}${ext}` };
}
