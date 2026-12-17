// Shutta feedback, on Cloudflare's free Workers plan (no server to run, nothing pauses). The app posts one item; it is
// kept in Workers KV: the item as JSON under `item:<time>:<id>`, each picture under `file:<id>/<name>`.
//
//   POST /            { id, created_at, text, email?, app_version, os, plan?, board?, files?: [{ name, type, data (base64) }] }
//                     header x-shutta: shutta (a filter for junk, not a secret)
//   GET  /items       the items, newest first (?since=<iso>)          header authorization: Bearer <ADMIN_KEY>
//   GET  /file/<id>/<name>   one picture                               header authorization: Bearer <ADMIN_KEY>
//
// ADMIN_KEY is a secret (`wrangler secret put ADMIN_KEY`); only the maintainer's Mac has it (Keychain).

const MAX_TEXT = 5000;
const MAX_FILES = 7;
const MAX_FILE = 8 * 1024 * 1024;
const TYPES = /^image\/(png|jpeg|webp|gif)$/;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function b64(data) {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const admin = env.ADMIN_KEY && req.headers.get("authorization") === `Bearer ${env.ADMIN_KEY}`;

    if (req.method === "POST" && url.pathname === "/") {
      if (req.headers.get("x-shutta") !== "shutta") return json({ error: "no" }, 403);
      let item;
      try {
        item = await req.json();
      } catch {
        return json({ error: "bad json" }, 400);
      }
      const id = String(item?.id ?? "").replace(/[^\w-]/g, "").slice(0, 64);
      const text = String(item?.text ?? "").trim().slice(0, MAX_TEXT);
      if (!id || !text) return json({ error: "id and text" }, 400);
      const created = String(item.created_at ?? new Date().toISOString()).slice(0, 40);
      const key = `item:${created}:${id}`;
      if (await env.FEEDBACK.get(`seen:${id}`)) return json({ ok: true, again: true }, 200);
      const names = [];
      for (const f of (Array.isArray(item.files) ? item.files : []).slice(0, MAX_FILES)) {
        const name = String(f?.name ?? "").replace(/[^\w.-]/g, "").slice(0, 80);
        if (!name || !TYPES.test(String(f?.type ?? ""))) continue;
        const bytes = b64(String(f.data ?? ""));
        if (!bytes.length || bytes.length > MAX_FILE) continue;
        await env.FEEDBACK.put(`file:${id}/${name}`, bytes, { metadata: { type: f.type } });
        names.push(name);
      }
      const keep = {
        id,
        created_at: created,
        received_at: new Date().toISOString(),
        text,
        email: item.email ? String(item.email).slice(0, 200) : null,
        app_version: String(item.app_version ?? "").slice(0, 40),
        os: String(item.os ?? "").slice(0, 60),
        plan: item.plan ? String(item.plan).slice(0, 60) : null,
        board: item.board ? String(item.board).slice(0, 120) : null,
        files: names,
        country: req.cf?.country ?? null,
      };
      await env.FEEDBACK.put(key, JSON.stringify(keep));
      await env.FEEDBACK.put(`seen:${id}`, key);
      return json({ ok: true });
    }

    if (req.method === "GET" && url.pathname === "/items") {
      if (!admin) return json({ error: "no" }, 401);
      const since = url.searchParams.get("since") ?? "";
      const items = [];
      let cursor;
      do {
        const page = await env.FEEDBACK.list({ prefix: "item:", cursor });
        for (const k of page.keys) if (!since || k.name.slice(5) > since) items.push(k.name);
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      const out = [];
      for (const k of items.sort().reverse().slice(0, 500)) {
        const v = await env.FEEDBACK.get(k, "json");
        if (v) out.push(v);
      }
      return json({ items: out });
    }

    if (req.method === "GET" && url.pathname.startsWith("/file/")) {
      if (!admin) return json({ error: "no" }, 401);
      const { value, metadata } = await env.FEEDBACK.getWithMetadata(`file:${url.pathname.slice(6)}`, "arrayBuffer");
      if (!value) return json({ error: "not found" }, 404);
      return new Response(value, { headers: { "content-type": metadata?.type ?? "application/octet-stream" } });
    }

    return json({ ok: true, name: "shutta-feedback" });
  },
};
