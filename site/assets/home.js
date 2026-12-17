// The homepage's own motion (round 5). site.js still runs the button, menu, stars, rise-ins and [data-loop].
(() => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const small = window.matchMedia("(max-width: 720px)").matches;

  // ---- Screen recordings: load near the screen, play only while seen. [data-once] plays once per visit. ----
  const vids = [...document.querySelectorAll(".app-vid")];
  const load = (v) => {
    if (v.src) return;
    v.src = (small && v.dataset.srcSm) || v.dataset.src;
  };
  const watch = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const v = e.target;
        if (e.isIntersecting) {
          load(v);
          if (reduce) continue;
          if (v.hasAttribute("data-once") && v.dataset.done) continue;
          v.play().catch(() => {});
        } else if (v.src) v.pause();
      }
    },
    { rootMargin: "200px 0px", threshold: 0.35 },
  );
  vids.forEach((v) => {
    watch.observe(v);
    if (v.hasAttribute("data-once")) v.addEventListener("ended", () => (v.dataset.done = "1"));
  });

  // ---- Hero: the three beats under the film light up with it (times in the recording, seconds). ----
  const hero = document.querySelector(".stage-hero video");
  const beats = [...document.querySelectorAll(".beats li")];
  if (hero && beats.length) {
    const marks = [0, 1.9, 9.3]; // the double-click, then Esc
    const paint = () => {
      const t = hero.currentTime;
      let on = 0;
      marks.forEach((m, i) => (t >= m ? (on = i) : 0));
      beats.forEach((b, i) => b.classList.toggle("on", i === on));
    };
    hero.addEventListener("timeupdate", paint);
    paint();
  }

  // ---- Make: scale the node board to fit, and draw its wires from port to port. ----
  const WIRES = [
    { from: "shot", to: "pic", kind: "pic", d: 0.3 },
    { from: "text", to: "pic", kind: "txt", d: 0.7 },
    { from: "pic", to: "clip", kind: "clip", d: 3.0 },
  ];
  document.querySelectorAll(".nodes").forEach((box) => {
    const inner = box.querySelector(".nodes-inner");
    const svg = box.querySelector(".wires");
    const portOf = (name, side) => {
      const nd = inner.querySelector(`[data-port="${name}"]`);
      const p = nd.querySelector(`.port.${side}`);
      return { x: nd.offsetLeft + p.offsetLeft + p.offsetWidth / 2, y: nd.offsetTop + p.offsetTop + p.offsetHeight / 2 };
    };
    const draw = () => {
      const s = Math.min(1, box.clientWidth / 1080);
      inner.style.setProperty("--s", String(s));
      inner.style.left = `${Math.max(0, (box.clientWidth - 1080 * s) / 2)}px`;
      if (getComputedStyle(box).aspectRatio === "auto") inner.style.top = `${Math.max(0, (box.clientHeight - 470) / 2)}px`;
      svg.innerHTML = "";
      for (const w of WIRES) {
        const a = portOf(w.from, "out");
        const b = portOf(w.to, "in");
        const dx = Math.max(60, (b.x - a.x) / 2);
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`);
        path.setAttribute("class", w.kind);
        svg.appendChild(path);
        const len = Math.ceil(path.getTotalLength());
        path.style.setProperty("--len", String(len));
        path.style.setProperty("--d", `${w.d}s`);
        // the role tag sits on the middle of its wire
        const mid = path.getPointAtLength(len / 2);
        const tag = inner.querySelector(w.kind === "pic" ? ".t1" : w.kind === "clip" ? ".t2" : null);
        if (tag) { tag.style.left = `${mid.x - tag.offsetWidth / 2}px`; tag.style.top = `${mid.y - 24}px`; }
      }
    };
    draw();
    new ResizeObserver(draw).observe(box);
    // the made clip plays its real footage while the board is on screen
    const clip = box.querySelector(".nd-vid");
    if (clip) new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { if (!clip.src) clip.src = clip.dataset.src; if (!reduce) clip.play().catch(() => {}); }
      else clip.pause();
    }).observe(box);
    if (reduce) box.classList.add("run");
  });

  // ---- Breakdown: steady made-up sound shapes, the same on every load. ----
  const SHAPES = {
    voice: (i) => (Math.sin(i * 0.55) > -0.2 ? 0.25 + 0.6 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.33)) : 0.04),
    music: (i) => 0.45 + 0.3 * Math.sin(i * 0.12) + 0.18 * Math.sin(i * 0.9),
    fx: (i) => ([11, 26, 38, 47, 60, 70, 85].some((c) => Math.abs(i - c) < 1.5) ? 0.95 : 0.06 + 0.05 * Math.abs(Math.sin(i * 3.1))),
  };
  document.querySelectorAll("[data-shape]").forEach((el) => {
    const f = SHAPES[el.getAttribute("data-shape")] || SHAPES.music;
    const n = small ? 60 : 100;
    for (let i = 0; i < n; i++) {
      const b = document.createElement("i");
      b.style.height = `${Math.round(Math.max(0.04, Math.min(1, f((i * 100) / n))) * 100)}%`;
      b.style.setProperty("--k", String(i));
      el.appendChild(b);
    }
  });
  if (reduce) document.querySelectorAll(".apart").forEach((a) => a.classList.add("run"));
})();
