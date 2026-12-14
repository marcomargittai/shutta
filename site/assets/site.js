// Shutta's site. Plain JS, no build step.

// ---- The links. Change them here, in one place. ----
// The install prompt the one button copies, for the user's coding agent (Claude Code, Cursor or Codex).
const INSTALL_PROMPT = "Install Shutta on my Mac. Read https://raw.githubusercontent.com/marcomargittai/shutta/main/INSTALL-AGENT.md and follow it step by step. If you cannot run terminal commands here, tell me to paste this into Claude Code instead (the Code tab in the Claude desktop app).";
// The code.
const GITHUB_URL = "https://github.com/marcomargittai/shutta";
// Donations: a Stripe payment link where people choose the amount (cards, Apple Pay). Every [data-donate] reads it.
const DONATE_URL = ""; // empty until the Stripe link exists: the buttons then stay hidden
// GitHub Sponsors. Every [data-sponsors] reads it.
const SPONSORS_URL = ""; // empty until GitHub Sponsors is set up
// Marco's profiles, shown as icon buttons in the About section and the footer.
const LINKEDIN_URL = "https://www.linkedin.com/in/marco-margittai-835797227/";
const INSTAGRAM_URL = "https://www.instagram.com/marcomargittai/";
const X_URL = "https://x.com/marco_margittai";

const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const phone = window.matchMedia("(max-width: 720px)");

document.querySelectorAll("[data-github]").forEach((a) => (a.href = GITHUB_URL));
// A link that is not set up yet is not drawn, so nobody lands on a broken page.
document.querySelectorAll("[data-donate]").forEach((a) => (DONATE_URL ? (a.href = DONATE_URL) : (a.hidden = true)));
document.querySelectorAll("[data-sponsors]").forEach((a) => (SPONSORS_URL ? (a.href = SPONSORS_URL) : (a.hidden = true)));
const SOCIAL = { linkedin: LINKEDIN_URL, instagram: INSTAGRAM_URL, x: X_URL };
document.querySelectorAll("[data-social]").forEach((a) => (a.href = SOCIAL[a.getAttribute("data-social")] || "#"));
document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = String(new Date().getFullYear())));

// ---- The one call to action: "Copy prompt for Claude", with a chevron to pick Claude, Cursor or Codex. ----
// The pick is remembered (localStorage) and shared by every such button on the page.
const AGENTS = {
  claude: { name: "Claude", logo: "assets/logos/claude-mark.svg", where: "Paste it into Claude Code" },
  cursor: { name: "Cursor", logo: "assets/logos/cursor.svg", where: "Paste it into Cursor's agent" },
  codex: { name: "Codex", logo: "assets/logos/openai.svg", where: "Paste it into Codex" },
};
let agent = "claude";
try { if (AGENTS[localStorage.getItem("shutta-agent")]) agent = localStorage.getItem("shutta-agent"); } catch {}
const ctas = [...document.querySelectorAll("[data-cta]")];
function paintAgent() {
  for (const c of ctas) {
    if (!c.classList.contains("done")) c.querySelector(".cta-label").textContent = c.hasAttribute("data-short") ? "Copy prompt" : `Copy prompt for ${AGENTS[agent].name}`;
    c.querySelector(".cta-logo").src = AGENTS[agent].logo;
    c.querySelectorAll("[data-agent]").forEach((b) => b.setAttribute("aria-checked", String(b.getAttribute("data-agent") === agent)));
  }
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // older browsers, or a page not served over https: select and copy
    const t = document.createElement("textarea");
    t.value = text;
    t.setAttribute("readonly", "");
    t.style.cssText = "position:fixed;opacity:0;top:0;left:0";
    document.body.appendChild(t);
    t.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    t.remove();
    return ok;
  }
}
const closeMenus = (except) => ctas.forEach((c) => {
  if (c === except) return;
  c.classList.remove("open");
  c.querySelector(".cta-more").setAttribute("aria-expanded", "false");
});
for (const c of ctas) {
  const main = c.querySelector(".cta-main");
  const more = c.querySelector(".cta-more");
  const label = c.querySelector(".cta-label");
  let timer = 0;
  main.addEventListener("click", async () => {
    const ok = await copyText(INSTALL_PROMPT);
    c.classList.toggle("done", ok);
    label.textContent = ok ? (c.hasAttribute("data-short") ? "Copied" : `Copied. ${AGENTS[agent].where}`) : "Copy failed, try again";
    clearTimeout(timer);
    timer = setTimeout(() => { c.classList.remove("done"); paintAgent(); }, 4000);
  });
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !c.classList.contains("open");
    closeMenus(c);
    c.classList.toggle("open", open);
    more.setAttribute("aria-expanded", String(open));
    if (open) c.querySelector(`[data-agent="${agent}"]`).focus({ preventScroll: true });
  });
  c.querySelectorAll("[data-agent]").forEach((b) =>
    b.addEventListener("click", () => {
      agent = b.getAttribute("data-agent");
      try { localStorage.setItem("shutta-agent", agent); } catch {}
      paintAgent();
      closeMenus();
      more.focus({ preventScroll: true });
    }),
  );
  c.querySelector(".cta-menu").addEventListener("keydown", (e) => {
    const items = [...c.querySelectorAll("[data-agent]")];
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
    }
  });
}
document.addEventListener("click", (e) => { if (!e.target.closest("[data-cta]")) closeMenus(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenus(); });
paintAgent();

// ---- GitHub: the live star count, only once there are 50 or more; else "Star on GitHub". ----
(async () => {
  const labels = document.querySelectorAll("[data-stars] .gh-label");
  if (!labels.length) return;
  let n = NaN;
  try {
    const cached = sessionStorage.getItem("shutta-stars");
    if (cached) n = +cached;
    else {
      const r = await fetch("https://api.github.com/repos/marcomargittai/shutta", { headers: { Accept: "application/vnd.github+json" } });
      if (r.ok) { n = (await r.json()).stargazers_count; sessionStorage.setItem("shutta-stars", String(n)); }
    }
  } catch {}
  if (!(n >= 50)) return;
  const k = n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "") + "k" : String(n);
  labels.forEach((l) => (l.textContent = `${k} stars`));
  document.querySelectorAll("[data-stars]").forEach((a) => a.setAttribute("aria-label", `Star Shutta on GitHub, ${k} stars`));
})();

// ---- Phone menu: the burger opens a panel from the right; Esc, the dim page or the cross close it. ----
const drawer = document.getElementById("menu");
const burger = document.querySelector(".burger");
if (drawer && burger) {
  const setOpen = (open) => {
    drawer.classList.toggle("open", open);
    drawer.setAttribute("aria-hidden", String(!open));
    burger.setAttribute("aria-expanded", String(open));
    document.documentElement.classList.toggle("locked", open);
    if (open) setTimeout(() => drawer.querySelector(".drawer-x").focus({ preventScroll: true }), 50);
    else burger.focus({ preventScroll: true });
  };
  burger.addEventListener("click", () => setOpen(true));
  drawer.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => setOpen(false)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && drawer.classList.contains("open")) setOpen(false); });
  phone.addEventListener("change", () => { if (!phone.matches && drawer.classList.contains("open")) setOpen(false); });
}

// ---- Page load: the hero settles in (CSS); drop the class after so nothing keeps a filter or a layer. ----
document.querySelectorAll(".enter").forEach((el) => el.addEventListener("animationend", (e) => { if (e.target === el) el.classList.remove("enter"); }));

// The top bar gets its hairline once the page scrolls.
const topBar = document.querySelector(".top");
const onScroll = () => topBar && topBar.classList.toggle("scrolled", window.scrollY > 8);
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

// Things rise in once, as they come into view. Mocks play only while they are on screen.
const seen = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        e.target.classList.add("in");
        seen.unobserve(e.target);
      }
    }
  },
  { rootMargin: "0px 0px -8% 0px" },
);
document.querySelectorAll(".rise").forEach((el) => seen.observe(el));

const playing = new IntersectionObserver(
  (entries) => {
    for (const e of entries) e.target.classList.toggle("play", e.isIntersecting && !reduce);
  },
  { threshold: 0.2 },
);
document.querySelectorAll(".mock").forEach((el) => playing.observe(el));

// A mock with data-loop replays its one-shot animations (class "run") every few seconds while it plays.
document.querySelectorAll("[data-loop]").forEach((m) => {
  if (reduce) return;
  const every = Number(m.getAttribute("data-loop")) || 9000;
  let last = 0;
  const tick = () => {
    const on = m.classList.contains("play");
    if (on && (!last || Date.now() - last > every)) {
      m.classList.remove("run");
      void m.offsetWidth;
      m.classList.add("run");
      last = Date.now();
    }
    if (!on) last = 0;
  };
  setInterval(tick, 400);
});

// Sound shapes: a made-up but steady waveform, the same on every load.
function wave(el) {
  const n = Number(el.getAttribute("data-bars") || 60);
  const seed = Number(el.getAttribute("data-seed") || 1);
  const quiet = el.getAttribute("data-quiet"); // "a-b" in bars: a dip
  const [qa, qb] = quiet ? quiet.split("-").map(Number) : [-1, -1];
  const hits = (el.getAttribute("data-hits") || "").split(",").filter(Boolean).map(Number); // bars where a hit lands
  const mix = el.hasAttribute("data-mix"); // the full mix: loud and dense
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  let html = "";
  for (let i = 0; i < n; i++) {
    const env = 0.35 + 0.65 * Math.abs(Math.sin((i / n) * Math.PI * (1.5 + seed * 0.3)));
    let h = Math.max(0.08, env * (0.35 + rnd() * 0.65));
    let cls = "";
    if (mix) h = Math.min(1, 0.45 + rnd() * 0.5);
    if (hits.length) {
      const d = Math.min(...hits.map((x) => (i >= x ? i - x : 99)));
      h = d === 0 ? 0.95 : d < 4 ? 0.7 / (d + 1) : 0.06 + rnd() * 0.05;
      if (d === 0) cls = ' class="h"';
    }
    if (i >= qa && i <= qb) h = 0.06;
    html += `<i${cls} style="height:${Math.round(h * 100)}%"></i>`;
  }
  el.innerHTML = html;
}
document.querySelectorAll("[data-bars]").forEach(wave);

// Videos: the small copy of the film on phones.
function videoSrc(v) {
  return (phone.matches && v.dataset.srcSm) || v.dataset.src;
}
function playIn(stage, on) {
  stage.querySelectorAll("video").forEach((v) => {
    if (!on) return v.pause();
    if (!v.src && v.dataset.src) v.src = videoSrc(v);
    if (!reduce) v.play().catch(() => {});
  });
}

// ---- Step 1: the link cycles through the sites Shutta takes films from, then a dropped file. ----
const PLATFORMS = [
  { url: "https://www.youtube.com/watch?v=q7Hn3RkV0sA", src: "youtube.com" },
  { url: "https://vimeo.com/912846305", src: "vimeo.com" },
  { url: "https://www.instagram.com/reel/C9xQe2LtV4k/", src: "instagram.com" },
  { url: "https://www.tiktok.com/@nightride/video/7391802154628", src: "tiktok.com" },
  { url: "https://x.com/nightride/status/1842210937451", src: "x.com" },
  { url: "night-ride-final.mov", src: "From your Mac", file: true },
];
function pasteCycle(stage) {
  const field = stage.querySelector(".field");
  const url = stage.querySelector(".field .url");
  const kbd = stage.querySelector(".field .kbd");
  const chips = [...stage.querySelectorAll(".plats li")];
  const src = stage.querySelector(".lc-src");
  let timer = 0;
  let i = 0;
  const put = (n, flash) => {
    const p = PLATFORMS[n];
    url.textContent = p.url;
    field.classList.add("has");
    field.classList.toggle("file", !!p.file);
    kbd.textContent = p.file ? "Drop" : "⌘V";
    chips.forEach((c, k) => c.classList.toggle("on", k === n));
    if (src) src.textContent = p.src;
    if (flash) {
      url.classList.remove("flash");
      kbd.classList.remove("tap");
      void url.offsetWidth;
      url.classList.add("flash");
      kbd.classList.add("tap");
    }
  };
  return {
    start() {
      clearTimeout(timer);
      if (reduce) return put(0, false);
      i = 0;
      field.classList.remove("has", "file");
      chips.forEach((c, k) => c.classList.toggle("on", k === 0));
      const next = () => {
        put(i, true);
        i = (i + 1) % PLATFORMS.length;
        timer = setTimeout(next, 1150);
      };
      timer = setTimeout(next, 800);
    },
    stop() { clearTimeout(timer); },
  };
}

// ---- Step 3: the wires between the nodes, from edge to edge, redrawn when the layout changes. ----
const WIRE_DELAY = { "shot>prompt": 0.4, "prompt>img": 1.6, "prompt>voice": 1.9, "img>vid": 3.3 };
function drawWires(flow) {
  const svg = flow.querySelector(".fw");
  if (!svg || !flow.offsetWidth) return;
  // offsets, not client rects: the nodes may be mid-animation (moved by a transform)
  const r = (name) => {
    const n = flow.querySelector(`[data-node="${name}"]`);
    const l = n.offsetLeft, t = n.offsetTop, w = n.offsetWidth, h = n.offsetHeight;
    return { l, t, r: l + w, b: t + h, cx: l + w / 2, cy: t + h / 2 };
  };
  const ns = "http://www.w3.org/2000/svg";
  svg.innerHTML = "";
  for (const pair of (flow.getAttribute("data-wires") || "").split(",")) {
    const [a, z] = pair.split(">");
    const A = r(a), Z = r(z);
    let d, p1, p2;
    if (Z.l >= A.r - 4) {
      // side by side: right edge to left edge
      p1 = [A.r, A.cy]; p2 = [Z.l, Z.cy];
      const k = Math.max(24, (p2[0] - p1[0]) / 2);
      d = `M${p1[0]} ${p1[1]} C${p1[0] + k} ${p1[1]} ${p2[0] - k} ${p2[1]} ${p2[0]} ${p2[1]}`;
    } else {
      // stacked: bottom edge to top edge
      p1 = [A.cx, A.b]; p2 = [Z.cx, Z.t];
      if (Z.t < A.b) p1 = [A.cx, A.cy]; // side by side in a column (should not happen)
      const k = Math.max(14, (p2[1] - p1[1]) / 2);
      d = `M${p1[0]} ${p1[1]} C${p1[0]} ${p1[1] + k} ${p2[0]} ${p2[1] - k} ${p2[0]} ${p2[1]}`;
    }
    const g = document.createElementNS(ns, "g");
    g.style.setProperty("--wd", (WIRE_DELAY[pair] ?? 0.5) + "s");
    for (const cls of ["base", "flowl"]) {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      p.setAttribute("pathLength", "1");
      p.setAttribute("class", cls);
      g.appendChild(p);
    }
    for (const [x, y] of [p1, p2]) {
      const c = document.createElementNS(ns, "circle");
      c.setAttribute("cx", x); c.setAttribute("cy", y); c.setAttribute("r", 4);
      g.appendChild(c);
    }
    svg.appendChild(g);
  }
}
document.querySelectorAll(".flow").forEach((flow) => {
  drawWires(flow);
  if ("ResizeObserver" in window) new ResizeObserver(() => drawWires(flow)).observe(flow);
});

// ---- The story under the hero: paste, shots, make, cut. ----
// Desktop: steps advance on their own while the window is on screen; a click jumps.
// Phone: the steps stack; each plays when it scrolls in.
document.querySelectorAll(".story").forEach((root) => {
  const win = root.querySelector(".sw");
  const tabs = [...root.querySelectorAll("[data-go]")];
  const stages = [...win.querySelectorAll(".stage")];
  const paste = pasteCycle(stages[0]);
  const durs = [8200, 7600, 6800, 7000];
  let step = 0;
  let timer = 0;
  let visible = false;
  const restart = (st) => {
    st.classList.remove("act");
    void st.offsetWidth;
    st.classList.add("act");
    st.querySelectorAll("video").forEach((v) => { try { v.currentTime = 0; } catch {} });
    if (st === stages[0]) paste.start();
    st.querySelectorAll(".flow").forEach(drawWires);
  };
  const schedule = () => {
    clearTimeout(timer);
    if (visible && !reduce && !phone.matches) timer = setTimeout(() => show((step + 1) % tabs.length), durs[step]);
  };
  const show = (n) => {
    step = n;
    win.setAttribute("data-step", String(n));
    stages.forEach((st, i) => {
      if (i === n) restart(st);
      else st.classList.remove("act");
      playIn(st, i === n && visible);
    });
    if (n !== 0) paste.stop();
    root.style.setProperty("--dur", durs[n] + "ms");
    tabs.forEach((t, i) => {
      t.classList.toggle("on", i === n);
      t.setAttribute("aria-selected", String(i === n));
    });
    schedule();
  };
  tabs.forEach((t, i) => t.addEventListener("click", () => show(i)));
  if (!reduce) root.classList.add("auto");

  // desktop: the whole window
  new IntersectionObserver(
    (entries) => {
      if (phone.matches) return;
      for (const e of entries) {
        const was = visible;
        visible = e.isIntersecting;
        root.classList.toggle("paused", !visible);
        if (visible && !was) show(step);
        if (!visible) { clearTimeout(timer); paste.stop(); stages.forEach((st) => playIn(st, false)); }
      }
    },
    { threshold: 0.35 },
  ).observe(win);

  // phone: each stage on its own, played once as it comes in; its films and the link cycle run only while seen
  const each = new IntersectionObserver(
    (entries) => {
      if (!phone.matches) return;
      for (const e of entries) {
        const st = e.target;
        if (e.isIntersecting) {
          if (!st.dataset.played) { st.dataset.played = "1"; if (!reduce) restart(st); }
          else if (st === stages[0] && !reduce) paste.start();
          playIn(st, true);
        } else {
          playIn(st, false);
          if (st === stages[0]) paste.stop();
        }
      }
    },
    { threshold: 0, rootMargin: "0px 0px -12% 0px" },
  );
  stages.forEach((st) => each.observe(st));
  // phone: a tap on a step plays it again
  stages.forEach((st) => st.addEventListener("click", (e) => {
    if (!phone.matches || reduce || e.target.closest("a, button")) return;
    restart(st);
    playIn(st, true);
  }));
  if (phone.matches) stages.forEach((st) => st.classList.remove("act"));
  if (reduce) { stages.forEach((st) => st.classList.add("act")); paste.start(); }
  // a window resized across the phone width switches between the two ways
  phone.addEventListener("change", () => {
    clearTimeout(timer);
    paste.stop();
    if (phone.matches) {
      stages.forEach((st) => { delete st.dataset.played; st.classList.remove("act"); each.unobserve(st); each.observe(st); });
    } else if (visible) show(step);
    else stages.forEach((st, i) => st.classList.toggle("act", i === step));
  });
});

// Films in the other mocks: loaded only when near the screen, played only while seen, never for reduced motion.
const films = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      const v = e.target;
      if (v.closest(".story")) continue; // the story handles its own
      if (e.isIntersecting) {
        if (!v.src && v.dataset.src) v.src = videoSrc(v);
        if (!reduce) v.play().catch(() => {});
      } else v.pause();
    }
  },
  { rootMargin: "200px 0px" },
);
document.querySelectorAll("video[data-src]").forEach((v) => films.observe(v));

// A Studio's playhead follows its film.
document.querySelectorAll(".st").forEach((st) => {
  const v = st.querySelector("video.film");
  const head = st.querySelector(".playhead");
  if (!v || !head) return;
  let raf = 0;
  const tick = () => {
    if (v.duration) head.style.transform = `translateX(${(v.currentTime / v.duration) * 100}%)`;
    raf = v.paused ? 0 : requestAnimationFrame(tick);
  };
  v.addEventListener("play", () => { if (!raf) raf = requestAnimationFrame(tick); });
  v.addEventListener("seeked", tick);
});

// ---- The signature writes itself when "Why I built Shutta" comes into view. ----
// assets/signature.svg is Marco's real ink (traced) with pen strokes in a mask; the strokes draw in writing order.
document.querySelectorAll("[data-sig]").forEach((slot) => {
  if (reduce || !window.fetch) return; // the finished signature stays as it is
  let svgEl = null;
  fetch(slot.getAttribute("data-sig"))
    .then((r) => (r.ok ? r.text() : Promise.reject()))
    .then((text) => {
      slot.innerHTML = text.replace(/^<\?xml[^>]*>/, "");
      svgEl = slot.querySelector("svg");
      if (!svgEl) return;
      svgEl.setAttribute("aria-hidden", "false");
      const ink = svgEl.querySelector(".ink");
      ink.setAttribute("mask", "url(#sig-pen)");
      svgEl.style.visibility = "hidden";
      const io = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          io.disconnect();
          svgEl.style.visibility = "";
          svgEl.classList.add("go");
          const total = Number(svgEl.getAttribute("data-total")) || 3700;
          setTimeout(() => ink.removeAttribute("mask"), total + 300); // the last speck of ink shows, whatever the mask missed
        },
        { threshold: 0.6 },
      );
      io.observe(slot);
    })
    .catch(() => {});
});

// The dot grid wakes up around the pointer: its dots grow and brighten there. Pointer devices only.
const dotFields = [...document.querySelectorAll(".dots")];
if (dotFields.length && !reduce && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
  let tx = -999, ty = -999, x = -999, y = -999, raf = 0, last = 0;
  const draw = () => {
    raf = 0;
    x += (tx - x) * 0.16;
    y += (ty - y) * 0.16;
    for (const f of dotFields) {
      const r = f.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) continue;
      f.style.setProperty("--mx", (x - r.left).toFixed(1) + "px");
      f.style.setProperty("--my", (y - r.top).toFixed(1) + "px");
    }
    if (Math.abs(tx - x) + Math.abs(ty - y) > 0.5) raf = requestAnimationFrame(draw);
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(draw); };
  window.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    if (x < -900) { x = e.clientX; y = e.clientY; }
    tx = e.clientX;
    ty = e.clientY;
    if (!last) dotFields.forEach((f) => f.style.setProperty("--on", "1"));
    last = 1;
    kick();
  }, { passive: true });
  window.addEventListener("scroll", kick, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => {
    last = 0;
    dotFields.forEach((f) => f.style.setProperty("--on", "0"));
  });
}

// Review: the focus walks the grid; K keeps, X skips, then it starts over.
document.querySelectorAll(".rvm").forEach((root) => {
  const tiles = [...root.querySelectorAll(".tile-r")];
  const keys = { k: root.querySelector('[data-key="k"]'), x: root.querySelector('[data-key="x"]') };
  const plan = (root.getAttribute("data-plan") || "").split(""); // k, x, per tile
  if (reduce) {
    tiles.forEach((t, i) => t.classList.add(plan[i] === "k" ? "kept" : plan[i] === "x" ? "skipped" : ""));
    return;
  }
  let i = 0;
  const press = (k) => {
    const b = keys[k];
    if (!b) return;
    b.classList.add("hit-k");
    setTimeout(() => b.classList.remove("hit-k"), 180);
  };
  setInterval(() => {
    if (!root.closest(".mock").classList.contains("play")) return;
    const shown = tiles.filter((t) => t.offsetParent);
    if (i >= shown.length) {
      tiles.forEach((t) => t.classList.remove("kept", "skipped", "focus"));
      i = 0;
      return;
    }
    tiles.forEach((t) => t.classList.remove("focus"));
    const t = shown[i];
    t.classList.add("focus");
    const a = plan[tiles.indexOf(t)];
    if (a === "k" || a === "x") {
      setTimeout(() => {
        press(a);
        t.classList.add(a === "k" ? "kept" : "skipped");
      }, 450);
    }
    i++;
  }, 900);
});
