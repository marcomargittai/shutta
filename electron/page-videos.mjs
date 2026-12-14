// The videos on a web page, for bringing a film in from a link that is not a video itself (a case study, a studio's
// project page, a news article). yt-dlp is asked first (see capture in server.mjs); when it cannot take the link, the
// page is read here and every video on it is listed in page order:
//   embedded players (Vimeo, YouTube, Wistia, Mux, Cloudflare Stream; also wrapped in an Embedly or Iframely frame),
//   <video>/<source> tags, og:video, JSON-LD VideoObject, and .mp4/.m3u8/.mov/.webm addresses in the HTML or scripts.
// Each one is { n, host, kind: "embed" | "file" | "hls", url, key, poster?, title?, loop? }. Embeds go to yt-dlp (with
// the page as referer, which Vimeo needs for private embeds), files and HLS to ffmpeg.
//
// A link may say which video it means with a fragment: <page>#video=2 (counted from 1 in page order), or #video=all.
// The fragment never leaves this Mac (it is not sent to the site).
//
// Safety: only http(s); no addresses on this Mac or the local network; the page read is capped in time and size.

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";
const PAGE_BYTES = 6 * 1024 * 1024;
const PAGE_MS = 15000;
const MAX_VIDEOS = 24;

/** `<page>#video=2` -> { page, pick: 2 }; `#video=all` -> pick "all"; no fragment -> pick null. */
export function splitPick(link) {
  const m = String(link).match(/#(?:.*&)?video=(\d+|all)\b/i);
  const page = String(link).replace(/#.*$/, "");
  if (!m) return { page, pick: null };
  return { page, pick: m[1].toLowerCase() === "all" ? "all" : Math.max(1, Number(m[1])) };
}

/** Refuse anything that is not a public http(s) address (this Mac, the local network, link-local). */
export function publicHttp(u) {
  let x;
  try {
    x = new URL(u);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(x.protocol)) return false;
  const h = x.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return false;
  if (/^(0|127|10)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) return false;
  if (/^\d+$/.test(h)) return false; // 2130706433 is 127.0.0.1
  if (h.includes(":") && (h === "::" || h === "::1" || /^(fc|fd|fe8|fe9|fea|feb)/.test(h) || h.startsWith("::ffff:"))) return false;
  return true;
}

/** Read a page as text: http(s) only, public hosts only (also after redirects), at most PAGE_BYTES, PAGE_MS. */
export async function readPage(link) {
  if (!publicHttp(link)) throw new Error("Only public http(s) links can be read.");
  let url = link;
  let res;
  // Redirects by hand, so every hop is checked.
  for (let hop = 0; ; hop++) {
    res = await fetch(url, { redirect: "manual", headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-language": "en,*;q=0.5" }, signal: AbortSignal.timeout(PAGE_MS) });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!to) break;
    if (hop >= 5) throw new Error("The page redirects too often.");
    url = new URL(to, url).toString();
    if (!publicHttp(url)) throw new Error("The page redirects somewhere that is not a public web page.");
  }
  if (!res.ok) throw new Error(`The page answered ${res.status}.`);
  const type = res.headers.get("content-type") ?? "";
  if (/^(video|audio|image)\//.test(type)) return { url, html: "", media: type };
  const reader = res.body?.getReader();
  const chunks = [];
  let size = 0;
  if (reader) {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      chunks.push(value);
      if (size >= PAGE_BYTES) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
  }
  return { url, html: Buffer.concat(chunks).toString("utf8") };
}

const ENTITY = { "&amp;": "&", "&quot;": '"', "&#34;": '"', "&#39;": "'", "&#x27;": "'", "&#x2F;": "/", "&#47;": "/", "&lt;": "<", "&gt;": ">" };
const unentity = (s) => s.replace(/&(?:amp|quot|lt|gt|#34|#39|#x27|#x2F|#47);/gi, (e) => ENTITY[e.toLowerCase()] ?? ENTITY[e] ?? e);
/** Addresses as scripts and wrappers write them: \/ and / slashes, and the URL-encoded ones inside embed wrappers. */
const unescapeUrls = (s) =>
  s
    .replace(/\\u002[fF]/g, "/")
    .replace(/\\\//g, "/")
    .replace(/%3A/gi, ":")
    .replace(/%2F/gi, "/")
    .replace(/%3F/gi, "?")
    .replace(/%3D/gi, "=")
    .replace(/%26/gi, "&");

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? unentity(m[1] ?? m[2] ?? m[3] ?? "") : null;
};
const flag = (tag, name) => new RegExp(`\\s${name}(?:\\s|=|>|/)`, "i").test(tag);

/**
 * What a player or file address is: an embed (yt-dlp takes it), a file or an HLS stream (ffmpeg takes it), or null
 * when it is not a video. `key` is the same for every address of one video, so it is listed once.
 */
export function classify(raw, base) {
  let u;
  try {
    u = new URL(unescapeUrls(unentity(String(raw).trim())).replace(/^\/\//, "https://"), base);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol)) return null;
  const s = u.toString();
  const host = u.hostname.replace(/^www\./, "");
  // Wrappers (Embedly, Iframely): the player they wrap is in a parameter.
  if (/(^|\.)embedly\.com$|(^|\.)iframe\.ly$|(^|\.)iframely\.com$/.test(host)) {
    for (const k of ["src", "url", "uri"]) {
      const inner = u.searchParams.get(k);
      const got = inner && classify(inner, base);
      if (got) return got;
    }
    return null;
  }
  let m;
  if ((m = s.match(/(?:player\.)?vimeo\.com\/(?:video\/|channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?(\d{5,})(?:\/([0-9a-f]{6,}))?/i)) && /(^|\.)vimeo\.com$/.test(host)) {
    const hash = m[2] ?? u.searchParams.get("h");
    return { host: "Vimeo", kind: "embed", key: `vimeo:${m[1]}`, id: m[1], url: `https://player.vimeo.com/video/${m[1]}${hash ? `?h=${hash}` : ""}` };
  }
  if (/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/.test(host)) {
    const id = (host === "youtu.be" ? u.pathname.slice(1) : u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/)?.[1] ?? (u.pathname === "/watch" ? u.searchParams.get("v") : null))?.slice(0, 11);
    if (id && /^[\w-]{11}$/.test(id) && id !== "videoseries") return { host: "YouTube", kind: "embed", key: `youtube:${id}`, id, url: `https://www.youtube.com/watch?v=${id}` };
    return null;
  }
  if (/(^|\.)(wistia\.net|wistia\.com)$/.test(host)) {
    const id = s.match(/(?:embed\/(?:iframe|medias)|medias)\/([a-z0-9]{6,})/i)?.[1];
    if (id) return { host: "Wistia", kind: "embed", key: `wistia:${id}`, id, url: `https://fast.wistia.net/embed/iframe/${id}` };
    return null;
  }
  if (/(^|\.)mux\.com$/.test(host)) {
    const id = (host === "stream.mux.com" || host === "player.mux.com" ? u.pathname.slice(1).split(/[./]/)[0] : null) ?? null;
    if (id && /^[A-Za-z0-9]{10,}$/.test(id)) return { host: "Mux", kind: "hls", key: `mux:${id}`, id, url: `https://stream.mux.com/${id}.m3u8` };
    return null;
  }
  if (/(^|\.)(videodelivery\.net|cloudflarestream\.com)$/.test(host)) {
    const id = u.pathname.split("/").filter(Boolean)[0];
    if (id && /^[a-f0-9]{32}$/i.test(id)) {
      const origin = host.endsWith("cloudflarestream.com") && host !== "iframe.cloudflarestream.com" ? u.origin : "https://videodelivery.net";
      return { host: "Cloudflare Stream", kind: "hls", key: `cloudflare:${id}`, id, url: `${origin}/${id}/manifest/video.m3u8` };
    }
    return null;
  }
  if (/\.m3u8$/i.test(u.pathname)) return { host: host, kind: "hls", key: `file:${u.origin}${u.pathname}`, url: s };
  if (/\.(mp4|m4v|mov|webm)$/i.test(u.pathname)) return { host: host, kind: "file", key: `file:${u.origin}${u.pathname}`, url: s };
  return null;
}

/** Every video in a page's HTML, in page order (by where each one first shows up). */
export function findVideos(html, base) {
  const found = new Map(); // key -> video, with `at` (its first place in the page)
  const add = (raw, at, extra = {}) => {
    const v = raw && classify(raw, base);
    if (!v) return;
    const had = found.get(v.key);
    if (had) {
      if (at < had.at) had.at = at;
      for (const [k, x] of Object.entries(extra)) if (x != null && had[k] == null) had[k] = x;
      // a real player tag says more than an address in a script
      if (extra.from && had.from === "script") had.from = extra.from;
      return;
    }
    found.set(v.key, { ...v, at, ...Object.fromEntries(Object.entries(extra).filter(([, x]) => x != null)) });
  };
  // Leave out what is never shown: comments.
  const page = html.replace(/<!--[\s\S]*?-->/g, (c) => " ".repeat(c.length));

  // <video> with its <source>s: one video, the best file of it (mp4 before HLS before the rest).
  for (const m of page.matchAll(/<video\b[^>]*>([\s\S]*?)<\/video>|<video\b[^>]*\/?>/gi)) {
    const tag = m[0].match(/^<video\b[^>]*>/i)[0];
    const srcs = [attr(tag, "src"), attr(tag, "data-src")];
    for (const s of (m[1] ?? "").matchAll(/<source\b[^>]*>/gi)) srcs.push(attr(s[0], "src") ?? attr(s[0], "data-src"));
    const files = srcs.filter(Boolean).map((s) => classify(s, base)).filter(Boolean);
    const best = files.find((f) => /\.(mp4|m4v)(\?|$)/i.test(f.url)) ?? files.find((f) => f.kind === "hls") ?? files[0];
    if (!best) continue;
    const loop = flag(tag, "loop") && (flag(tag, "muted") || flag(tag, "autoplay")) && !flag(tag, "controls");
    add(best.url, m.index, { from: "video", poster: attr(tag, "poster") ? new URL(attr(tag, "poster"), base).toString() : null, loop, title: attr(tag, "title") ?? attr(tag, "aria-label") });
  }
  // Players in frames, and the custom elements some players use.
  for (const m of page.matchAll(/<iframe\b[^>]*>/gi)) {
    for (const a of ["src", "data-src", "data-lazy-src"]) add(attr(m[0], a), m.index, { from: "iframe", title: attr(m[0], "title") });
  }
  for (const m of page.matchAll(/<mux-(?:player|video)\b[^>]*>/gi)) {
    const id = attr(m[0], "playback-id");
    if (id) add(`https://stream.mux.com/${id}.m3u8`, m.index, { from: "player", title: attr(m[0], "metadata-video-title") });
  }
  for (const m of page.matchAll(/\bwistia_async_([a-z0-9]{6,})\b/gi)) add(`https://fast.wistia.net/embed/iframe/${m[1]}`, m.index, { from: "player" });
  for (const m of page.matchAll(/<(?:div|lite-youtube|lite-vimeo)\b[^>]*\b(?:data-video-id|videoid|data-vimeo-id|data-youtube-id)\s*=\s*["']([\w-]+)["'][^>]*>/gi)) {
    const id = m[1];
    if (/vimeo/i.test(m[0]) && /^\d{5,}$/.test(id)) add(`https://vimeo.com/${id}`, m.index, { from: "player" });
    else if (/youtube/i.test(m[0]) && /^[\w-]{11}$/.test(id)) add(`https://www.youtube.com/watch?v=${id}`, m.index, { from: "player" });
  }
  // og:video and friends.
  for (const m of page.matchAll(/<meta\b[^>]*>/gi)) {
    const prop = (attr(m[0], "property") ?? attr(m[0], "name") ?? "").toLowerCase();
    if (/^(og:video(:url|:secure_url)?|twitter:player:stream|twitter:player)$/.test(prop)) add(attr(m[0], "content"), m.index, { from: "meta" });
  }
  // JSON-LD VideoObject.
  for (const m of page.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let doc;
    try {
      doc = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const walk = (x, depth = 0) => {
      if (!x || typeof x !== "object" || depth > 8) return;
      if (Array.isArray(x)) return x.forEach((y) => walk(y, depth + 1));
      const type = [].concat(x["@type"] ?? []).join(" ");
      if (/VideoObject/i.test(type)) add(x.contentUrl ?? x.embedUrl ?? x.url, m.index, { from: "json-ld", title: typeof x.name === "string" ? x.name : null, seconds: isoSeconds(x.duration) });
      for (const v of Object.values(x)) if (v && typeof v === "object") walk(v, depth + 1);
    };
    walk(doc);
  }
  // Addresses anywhere else: in attributes, scripts and wrapped embeds.
  const text = unescapeUrls(page.replace(/&amp;/g, "&"));
  // (the unescaped text is the same length or shorter, so places only drift a little; good enough for order)
  for (const m of text.matchAll(/(?:https?:)?\/\/[^\s"'<>()\\]+?\.(?:mp4|m4v|mov|webm|m3u8)(?:\?[^\s"'<>()\\]*)?(?=[\s"'<>()\\]|$)/gi)) add(m[0], m.index, { from: "script" });
  for (const m of text.matchAll(/(?:https?:)?\/\/(?:player\.)?vimeo\.com\/(?:video\/)?\d{5,}[^\s"'<>()\\]*|(?:https?:)?\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=|shorts\/)[\w-]{11}|(?:https?:)?\/\/youtu\.be\/[\w-]{11}|(?:https?:)?\/\/(?:fast\.)?wistia\.(?:net|com)\/(?:embed\/(?:iframe|medias)|medias)\/[a-z0-9]{6,}|(?:https?:)?\/\/(?:stream|player)\.mux\.com\/[A-Za-z0-9]{10,}|(?:https?:)?\/\/(?:iframe\.)?(?:videodelivery\.net|[\w-]+\.cloudflarestream\.com)\/[a-f0-9]{32}/gi))
    add(m[0], m.index, { from: "script" });

  const list = [...found.values()].sort((a, b) => a.at - b.at).slice(0, MAX_VIDEOS);
  return list.map(({ at: _at, ...v }, i) => ({ n: i + 1, ...v }));
}

function isoSeconds(d) {
  const m = typeof d === "string" && d.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/i);
  if (!m) return null;
  return (Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0)) || null;
}

/** The page's own title, without the site's name after it. */
export function pageTitle(html, link) {
  return (
    unentity(html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1] ?? html.match(/<title[^>]*>([^<]+)/i)?.[1] ?? "")
      .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, "-")
      .replace(/\s+[-|·]\s+[^-|·]{2,40}$/, "")
      .trim() ||
    new URL(link).pathname.split("/").filter(Boolean).pop() ||
    "Film"
  );
}

// One read per page for a few minutes: the chat and the board ask about the same link at the same moment.
const cache = new Map(); // page -> { at, promise }
const CACHE_MS = 5 * 60 * 1000;

/** { url, title, videos } for a page (cached a few minutes). */
export function videosOnPage(link) {
  const page = String(link).replace(/#.*$/, "");
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at > CACHE_MS) cache.delete(k);
  const had = cache.get(page);
  if (had) return had.promise;
  const promise = (async () => {
    const { url, html, media } = await readPage(page);
    if (media) return { url, title: new URL(url).pathname.split("/").pop() || "Film", videos: [{ n: 1, host: new URL(url).hostname, kind: "file", key: `file:${url}`, url, from: "link" }] };
    return { url, title: pageTitle(html, url), videos: findVideos(html, url) };
  })();
  cache.set(page, { at: now, promise });
  promise.catch(() => cache.delete(page));
  return promise;
}

/** "Vimeo 1245376589" or "example.com film.mp4": how a video is named to the user. */
export function nameOf(v) {
  const what = v.title && !/^(vimeo|youtube|video) (embed|player|video)$/i.test(v.title) ? ` "${v.title}"` : "";
  if (v.id) return `${v.host} ${v.id}${what}`;
  return `${v.host} ${decodeURIComponent(new URL(v.url).pathname.split("/").pop() ?? "")}${what}`.trim();
}

/** The videos that count when choosing: background loops only when there is nothing else. */
export function candidates(videos) {
  const real = videos.filter((v) => !v.loop);
  return real.length ? real : videos;
}

/** A short line listing the videos, for the user and for Claude: `1) Vimeo 1245376589, 2) Vimeo 1245376590`. */
export function listing(videos) {
  return videos.map((v) => `${v.n}) ${nameOf(v)}${v.loop ? " (a background loop)" : ""}`).join(", ");
}
