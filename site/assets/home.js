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

  // ---- Hero: a coded board in four stages. 1 a link is pasted, 2 it splits into shot cards in a section and its sound
  // into voice, music and effects, 3 a double-click flies the shots into a timeline under the playing film, 4 Esc flies
  // them home. The tabs jump to any stage; the bar under the open tab fills as its stage plays. ----
  document.querySelectorAll(".hs").forEach((root) => {
    const box = root.querySelector(".hs-box");
    const scene = root.querySelector(".hs-scene");
    const sec = scene.querySelector('.hs-sec[data-k="sec"]');
    const film = scene.querySelector(".hs-film");
    const lvid = scene.querySelector(".hs-lvid");
    const field = scene.querySelector(".hs-field");
    const status = scene.querySelector(".hs-st");
    const url = scene.querySelector(".hs-url");
    const kbd = field.querySelector("kbd");
    const src = scene.querySelector(".hs-src");
    const chips = [...scene.querySelectorAll(".hs-plats li")];
    // links from everywhere it takes, one after another; it lands on the film it breaks down
    const LINKS = [
      ["pinterest.com/pin/882423705614", 1],
      ["cosmos.so/e/1294830572", 2],
      ["instagram.com/reel/C8xQ2nLtR4v", 3],
      ["tiktok.com/@nightride/video/7312", 4],
      ["linkedin.com/posts/studio-night-ride", 5],
      ["x.com/nightride/status/1866", 6],
      ["vimeo.com/824915372", 7],
      ["night-ride-final.mov", 8, "Drop"],
      ["youtube.com/watch?v=q7Hn3RkV0sA", 0],
    ];
    const pasteLink = (k) => {
      const [u, chip, key] = LINKS[k];
      url.textContent = u;
      kbd.textContent = key || "⌘V";
      field.classList.add("has");
      chips.forEach((c, i) => c.classList.toggle("on", i === chip));
      url.classList.remove("flash");
      void url.offsetWidth;
      url.classList.add("flash");
      field.classList.remove("press");
      void field.offsetWidth;
      field.classList.add("press");
      setTimeout(() => field.classList.remove("press"), 120);
    };
    const shots = [...scene.querySelectorAll(".hs-shot")];
    const tabs = [...root.querySelectorAll("[data-go]")];
    const cur = scene.querySelector(".hs-cur");
    const esc = scene.querySelector(".hs-esc");
    const head = scene.querySelector(".hs-head");
    const time = scene.querySelector(".hs-time");
    const sayEl = root.querySelector(".hs-say");
    // the caption under the scene: names the step that is happening now
    const say = (text) => {
      if (sayEl.textContent === text) return;
      sayEl.classList.remove("in");
      void sayEl.offsetWidth;
      sayEl.textContent = text;
      sayEl.classList.add("in");
    };

    // where things sit, in the scene's own 1200 x 680
    const DUR = [1.8, 2.2, 2.0, 1.6, 2.2, 1.8, 2.4, 2.4];
    const T = DUR.reduce((a, b) => a + b, 0);
    const CUTS = DUR.slice(0, -1).map((_, i) => DUR.slice(0, i + 1).reduce((a, b) => a + b, 0) / T);
    const startOf = (n) => DUR.slice(0, n).reduce((a, b) => a + b, 0) / T;
    const LANE = { x: 136, w: 1008, y: 439, h: 64 };
    const SEC = { board: [50, 80, 760, 242], film: [330, 46, 540, 304] };
    const place = {
      strip: (n) => (gapped
        ? [230 + startOf(n) * (740 - 7 * 10) + n * 10, 270, (DUR[n] / T) * (740 - 70), 62]
        : [230 + startOf(n) * 740, 270, (DUR[n] / T) * 740 + 0.5, 62]),
      board: (n) => [50 + 18 + (n % 4) * 184, 80 + 18 + Math.floor(n / 4) * 109, 172, 97],
      film: (n) => [LANE.x + startOf(n) * LANE.w + 1.5, LANE.y, (DUR[n] / T) * LANE.w - 3, LANE.h],
    };
    place.paste = place.strip;
    const put = (el, [x, y, w, h]) => Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    // a hit on every cut, in the timeline; the cut marks the breakdown finds
    const hits = scene.querySelector(".hs-hits");
    const cuts = scene.querySelector(".hs-cuts");
    const marks = scene.querySelector(".hs-hitmarks");
    cuts.appendChild(document.createElement("b"));
    CUTS.forEach((c) => {
      const h = document.createElement("i");
      h.style.left = `${c * 100}%`;
      hits.appendChild(h);
      const k = document.createElement("i");
      k.style.left = `${c * 100}%`;
      k.style.setProperty("--d", `${0.15 + c * 1.5}s`);
      cuts.appendChild(k);
      const m = document.createElement("i");
      m.style.left = `${c * 100}%`;
      m.style.setProperty("--q", String(marks.children.length));
      marks.appendChild(m);
    });

    let mode = "";
    let gapped = false;
    const setMode = (m, snap) => {
      if (snap) scene.classList.add("snap");
      const mode0 = mode;
      mode = m;
      scene.dataset.mode = m;
      put(sec, m === "film" ? SEC.film : SEC.board);
      shots.forEach((s, n) => {
        s.style.setProperty("--dl", `${(m === "film" || m === "board" ? n : 7 - n) * (m === "board" && mode0 === "strip" ? 0.09 : 0.045)}s`);
        put(s, place[m](n));
      });
      if (snap) { void scene.offsetWidth; scene.classList.remove("snap"); }
    };
    const flag = (name, on) => scene.classList.toggle(name, on);
    const playhead = (t) => {
      head.style.left = `${96 + (Math.min(t, T) / T) * LANE.w}px`;
      time.textContent = `0:${String(Math.floor(t)).padStart(2, "0")}`;
    };
    const load = (v) => { if (!v.src) v.src = (small && v.dataset.srcSm) || v.dataset.src; };
    const play = (v, at) => {
      load(v);
      if (at != null) try { v.currentTime = at; } catch {}
      if (!reduce) v.play().catch(() => {});
    };
    const startFilm = (at) => { play(film, at); film.classList.add("on"); };
    const stopFilm = () => { film.pause(); film.classList.remove("on"); };
    const cursor = (on, x, y, snap) => {
      if (snap) cur.style.transition = "none";
      if (x != null) Object.assign(cur.style, { left: `${x}px`, top: `${y}px` });
      cur.classList.toggle("on", on);
      if (snap) { void cur.offsetWidth; cur.style.transition = ""; }
    };
    const unlight = () => shots.forEach((s) => s.classList.remove("lit"));
    const quiet = () => {
      unlight();
      ["hits", "sweep"].forEach((f) => flag(f, false));
      stopFilm();
      esc.classList.remove("on", "press");
      cur.classList.remove("click");
      sec.classList.remove("hot");
      cursor(false);
    };
    const found = () => { flag("link-on", true); flag("found", true); status.textContent = "8 shots, voice, music, effects"; };

    // each stage: how long it lasts and what happens when (ms from its start)
    const STAGES = [
      {
        ms: 3900,
        enter() {
          quiet();
          ["link-on", "found", "snd", "split", "cutting"].forEach((f) => flag(f, false));
          field.classList.remove("has", "press");
          chips.forEach((c) => c.classList.remove("on"));
          src.textContent = "youtube.com";
          status.textContent = "Finding the cuts";
          lvid.pause();
          try { lvid.currentTime = 0; } catch {}
          gapped = false;
          setMode("paste");
          playhead(0);
          say("Paste a link from anywhere");
        },
        at: [
          ...LINKS.map((_, k) => [200 + k * 250, () => pasteLink(k)]),
          [2450, () => { flag("link-on", true); play(lvid); say("Shutta finds the film"); }],
        ],
      },
      {
        // spread over the whole stage: cuts found one by one, the film splits into shots, they fly onto the board,
        // the sound splits into voice, music and effects, the hits light up on the cuts, then a playhead runs through
        // the sound and lights each shot as it passes
        ms: 8600,
        enter() {
          quiet();
          if (!field.classList.contains("has")) pasteLink(LINKS.length - 1);
          ["link-on"].forEach((f) => flag(f, true));
          ["split", "found", "cutting"].forEach((f) => flag(f, false));
          status.textContent = "Finding the cuts";
          play(lvid);
          gapped = false;
          setMode("strip", mode !== "paste");
          flag("snd", true);
          void scene.offsetWidth;
          flag("cutting", true);
          say("It finds every cut");
        },
        at: [
          [1900, () => { gapped = true; setMode("strip"); found(); say("8 shots"); }],
          [2700, () => { lvid.pause(); setMode("board"); say("Every shot lands on your board"); }],
          [3900, () => { flag("split", true); say("The sound splits into voice, music and effects"); }],
          [5300, () => { flag("hits", true); say("A sound hit on every cut"); }],
          [6300, () => { flag("sweep", true); }],
        ],
      },
      {
        ms: 8200,
        enter() {
          quiet();
          ["snd", "split", "cutting", "link-on"].forEach((f) => flag(f, false));
          if (mode !== "board") setMode("board", true);
          try { film.currentTime = 0; } catch {}
          cursor(false, 980, 620, true);
          playhead(0);
          say("Double-click the section");
        },
        at: [
          [80, () => cursor(true, 980, 620)],
          [180, () => cursor(true, 600, 210)],
          [900, () => sec.classList.add("hot")],
          [1050, () => { cur.classList.remove("click"); void cur.offsetWidth; cur.classList.add("click"); }],
          [1450, () => { cursor(false); sec.classList.remove("hot"); setMode("film"); say("It plays as a film, the shots become the timeline"); }],
          [1950, () => startFilm(0)],
        ],
      },
      {
        ms: 3000,
        enter() {
          cursor(false);
          sec.classList.remove("hot");
          ["snd", "split", "cutting", "link-on"].forEach((f) => flag(f, false));
          if (mode !== "film") { setMode("film", true); startFilm(6.2); }
          say("Esc: the shots go back to the board");
        },
        at: [
          [200, () => esc.classList.add("on")],
          [450, () => esc.classList.add("press")],
          [550, () => { stopFilm(); setMode("board"); }],
          [1200, () => esc.classList.remove("on", "press")],
        ],
      },
    ];

    let step = 0;
    let t = 0;
    let fired = 0;
    let seen = false;
    let last = 0;
    const show = (n) => {
      step = n;
      t = 0;
      fired = 0;
      tabs.forEach((b, i) => {
        b.classList.toggle("on", i === n);
        b.setAttribute("aria-selected", String(i === n));
        b.style.setProperty("--p", "0");
      });
      STAGES[n].enter();
      if (reduce) STAGES[n].at.forEach(([, f]) => f());
    };
    const tick = (now) => {
      const dt = Math.min(100, now - (last || now));
      last = now;
      if (seen && !reduce) {
        t += dt;
        const st = STAGES[step];
        while (fired < st.at.length && st.at[fired][0] <= t) st.at[fired++][1]();
        tabs[step].style.setProperty("--p", String(Math.min(1, t / st.ms)));
        if (mode === "film" && film.classList.contains("on")) playhead(film.currentTime || 0);
        if (step === 1 && scene.classList.contains("sweep")) {
          const f = Math.min(1, (t - 6300) / 2100);
          shots.forEach((s, n) => s.classList.toggle("lit", f >= startOf(n) && f < startOf(n) + DUR[n] / T));
        }
        if (t >= st.ms) show((step + 1) % STAGES.length);
      }
      requestAnimationFrame(tick);
    };
    tabs.forEach((b, i) => b.addEventListener("click", () => show(i)));

    const fit = () => scene.style.setProperty("--s", String(box.clientWidth / 1200));
    fit();
    new ResizeObserver(fit).observe(box);
    new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      if (seen) { load(film); load(lvid); }
      if (!seen) { film.pause(); lvid.pause(); }
      else if (!reduce) {
        if (mode === "film" && film.classList.contains("on")) film.play().catch(() => {});
        if (scene.classList.contains("link-on") && mode !== "board") lvid.play().catch(() => {});
      }
    }, { threshold: 0.3 }).observe(box);

    setMode("paste", true);
    show(0);
    requestAnimationFrame(tick);
  });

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
    mix: (i) => 0.35 + 0.35 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.21)) + ([11, 24, 37, 46, 60, 71, 85].some((c) => Math.abs(i - c) < 1.5) ? 0.3 : 0),
    fx: (i) => ([11, 24, 37, 46, 60, 71, 85].some((c) => Math.abs(i - c) < 1.5) ? 0.95 : 0.06 + 0.05 * Math.abs(Math.sin(i * 3.1))),
  };
  document.querySelectorAll("[data-shape]").forEach((el) => {
    const f = SHAPES[el.getAttribute("data-shape")] || SHAPES.music;
    const n = Math.round((+el.dataset.n || 100) * (small ? 0.6 : 1));
    for (let i = 0; i < n; i++) {
      const b = document.createElement("i");
      b.style.height = `${Math.round(Math.max(0.04, Math.min(1, f((i * 100) / n))) * 100)}%`;
      b.style.setProperty("--k", String(i));
      el.appendChild(b);
    }
  });
  if (reduce) document.querySelectorAll(".apart").forEach((a) => a.classList.add("run"));
})();
