"""Bring Marco's past films into Shutta as films made there: a page "Our films", one section per film (the finished
film hidden as its whole, its shots as cards) and the cut in the Studio, clip by clip as it was made.
Usage: python3 import_films.py <data folder> <board>"""
import json, os, shutil, subprocess, sys, time, uuid

DATA, BOARD = sys.argv[1], sys.argv[2]
FPS = 30
FILMS = f"media/{BOARD}/films"
TV = "/Users/marcomargittai/Tunnelvision/waitlist-cover/v4"
SG = "/Users/marcomargittai/Developer/film-board/sg-cut"
uid = lambda k: f"{k}-{uuid.uuid4().hex[:8]}"
cid = lambda: uuid.uuid4().hex[:10]


def run(*a):
    subprocess.run(a, check=True, capture_output=True)


def put(src, rel):
    dst = os.path.join(DATA, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    if not os.path.exists(dst):
        shutil.copy2(src, dst)
    return rel


def size(rel):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", os.path.join(DATA, rel)], capture_output=True, text=True).stdout
    w, h = out.strip().split(",")[:2]
    return int(w), int(h)


def frame(film_abs, t, rel):
    dst = os.path.join(DATA, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    run("ffmpeg", "-y", "-v", "error", "-ss", f"{t:.3f}", "-i", film_abs, "-frames:v", "1", "-vf", "scale='min(1080,iw)':-2", "-q:v", "3", dst)
    return rel


def crop45(src_abs, rel, t=None, x=0.5):
    """A picture as it shows in a 4:5 film: covered and cropped (x: where across the width the crop sits)."""
    dst = os.path.join(DATA, rel)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    vf = f"scale='if(gt(a,0.8),-2,1080)':'if(gt(a,0.8),1350,-2)',crop=1080:1350:(iw-1080)*{x}:(ih-1350)/2"
    run("ffmpeg", "-y", "-v", "error", *(["-ss", f"{t:.3f}"] if t is not None else []), "-i", src_abs, "-frames:v", "1", "-vf", vf, "-q:v", "2", dst)
    return rel


def clock(t):
    return f"{int(t // 60)}:{t % 60:04.1f}"


def card(slug, n, sec, src, shot, label, w=240, at=(0, 0), cols=5):
    iw, ih = size(src)
    r, c = divmod(n - 1, cols)
    return {"id": f"{slug}-shot-{n}", "type": "image", "page": "ourfilms", "in": sec, "x": at[0] + 40 + c * (w + 24), "y": at[1] + 60 + r * (round(w * ih / iw) + 64), "w": w, "h": round(w * ih / iw), "src": src,
            "caption": f"Shot {n} · {clock(shot['at'])}" + (f"\n{label}" if label else ""), "shot": shot}


def edit_file(whole_id, film, length, clips, tracks, label):
    e = {"version": 1, "film": film, "length": round(length, 4), "tracks": tracks, "clips": clips, "main": "pic", "touched": True,
         "history": [{"at": int(time.time() * 1000), "by": "you", "label": label}]}
    p = os.path.join(DATA, "studio", BOARD, f"{whole_id}.json")
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + ".tmp", "w") as f:
        json.dump(e, f, indent=2)
    os.replace(p + ".tmp", p)


nodes = []

# ---------- Tunnelvision: the match cut (62 aligned stills, 15 a second, three loops, atmos sound) ----------
slug = "tunnelvision-match-cut"
sec = uid("section")
whole = uid("film")
film = put(f"{TV}/sound/v3/matchcut-phone-atmos-12.4s.mp4", f"{FILMS}/{slug}.mp4")
snd = f"{FILMS}/{slug}/sound.m4a"
os.makedirs(os.path.join(DATA, FILMS, slug), exist_ok=True)
if not os.path.exists(os.path.join(DATA, snd)):
    run("ffmpeg", "-y", "-v", "error", "-i", f"{TV}/sound/v3/opt6-atmos-12.4s.wav", "-c:a", "aac", "-b:a", "256k", os.path.join(DATA, snd))
step = 2 / FPS
stills = []
for i in range(62):
    rel = f"{FILMS}/{slug}/{i + 1}.jpg"
    if not os.path.exists(os.path.join(DATA, rel)):
        os.makedirs(os.path.dirname(os.path.join(DATA, rel)), exist_ok=True)
        run("sips", "-s", "format", "jpeg", "-s", "formatOptions", "88", f"{TV}/matchcut/frames-phone/{i + 1:03d}.png", "--out", os.path.join(DATA, rel))
    stills.append(rel)
nodes.append({"id": sec, "type": "section", "page": "ourfilms", "x": 0, "y": 0, "w": 1500, "h": 2400, "title": "TUNNELVISION · MATCH CUT"})
nodes.append({"id": whole, "type": "video", "page": "ourfilms", "in": sec, "x": 40, "y": 40, "w": 16, "h": 28, "src": film, "whole": True,
              "cuts": [round(i * step, 3) for i in range(62)],
              "caption": "What it is\nThe Tunnelvision waitlist match cut: 62 faces lined up on the eyes, 15 a second, three times round, on the atmos sound.\n12.4 s, 9:16."})
for i, rel in enumerate(stills):
    nodes.append(card(slug, i + 1, sec, rel, {"still": 1, "at": round(i * step, 4), "seconds": round(step, 4)}, "", w=135, cols=9))
pic = [{"id": cid(), "track": "pic", "kind": "still", "film": rel, "src": rel, "in": 0, "dur": round(step, 4), "start": round((k * 62 + i) * step, 4), "name": f"Frame {i + 1}"}
       for k in range(3) for i, rel in enumerate(stills)]
pic.append({"id": cid(), "track": "snd", "kind": "audio", "film": film, "src": snd, "stem": "mix", "in": 0, "dur": 12.4, "start": 0, "name": "Atmos", "attach": pic[0]["id"]})
edit_file(whole, film, 12.4, pic, [{"id": "pic", "kind": "video", "name": "Shots"}, {"id": "snd", "kind": "audio", "name": "Sound", "stem": "mix"}], "The match cut")

# ---------- Sunday Garage: the cut (Remotion, sg-cut/src/Film.tsx), 4:5, no sound ----------
slug = "sunday-garage-cut"
sec = uid("section")
whole = uid("film")
film = put(f"{SG}/out/sunday-garage-cut-4x5.mp4", f"{FILMS}/{slug}.mp4")
src_dir = f"{FILMS}/{slug}"
vid = {k: put(f"{SG}/public/{k}.mp4", f"{src_dir}/sources/{k}.mp4") for k in ("htr", "os")}
vid["car"] = put(f"{SG}/out/car-930-turntable-6s-loop.mp4", f"{src_dir}/sources/car-930-turntable.mp4")
end_rel = frame(os.path.join(DATA, film), 11.3, f"{src_dir}/end-card.jpg")
# [frames, kind, source, from (s), what it is]
SHOTS = [
    (36, "clip", "htr", 1.4, "Wheel, dust: the hook"),
    (15, "still", "htr-11.6.jpg", 0, "Aerial dust circle"),
    (12, "still", "mb-06.png", 0, "Silhouette on the car"),
    (15, "still", "os-9.8.jpg", 0, "Silhouette at the fence"),
    (42, "clip", "os", 5.8, "Car past the sun"),
    (8, "still", "htr-14.4.jpg", 0, ""),
    (8, "still", "os-6.6.jpg", 0, ""),
    (8, "still", "htr-12.8.jpg", 0, ""),
    (8, "still", "htr-15.2.jpg", 0, ""),
    (8, "still", "htr-18.6.jpg", 0, ""),
    (60, "clip", "car", 0, "The 930, turning"),
    (54, "clip", "htr", 8.3, "Headlights come on"),
    (72, "end", "", 0, "Logo on the glow"),
]
nodes.append({"id": sec, "type": "section", "page": "ourfilms", "x": 1700, "y": 0, "w": 1400, "h": 1300, "title": "SUNDAY GARAGE · THE CUT"})
nodes.append({"id": whole, "type": "video", "page": "ourfilms", "in": sec, "x": 1740, "y": 40, "w": 16, "h": 20, "src": film, "whole": True,
              "caption": "What it is\nThe Sunday Garage cut: a wheel in the dust, silhouettes, the car past the sun, the 930 turning, headlights, the logo. Not about soap: the feeling after.\n11.5 s, 4:5, no sound yet."})
clips, t = [], 0.0
for n, (fr, kind, src, frm, label) in enumerate(SHOTS, 1):
    dur = fr / FPS
    if kind == "clip":
        f_rel = vid[src]
        c_rel = crop45(os.path.join(DATA, f_rel), f"{src_dir}/{n}.jpg", frm + min(0.4, dur / 2), 0.4 if src == "os" else 0.5)
        shot = {"film": f_rel, "start": frm, "seconds": round(dur, 4), "at": round(t, 4)}
        clips.append({"id": cid(), "track": "pic", "kind": "video", "film": f_rel, "src": f_rel, "in": frm, "dur": round(dur, 4), "start": round(t, 4), "name": label or f"Shot {n}"})
    else:
        s_rel = end_rel if kind == "end" else crop45(f"{SG}/public/{src}", f"{src_dir}/{src.rsplit('.', 1)[0]}.jpg", None, 0.45 if src.startswith("os-") else 0.5)
        c_rel = s_rel
        shot = {"still": 1, "at": round(t, 4), "seconds": round(dur, 4)}
        c = {"id": cid(), "track": "pic", "kind": "still", "film": s_rel, "src": s_rel, "in": 0, "dur": round(dur, 4), "start": round(t, 4), "name": label or f"Shot {n}"}
        if kind == "end":
            c["xin"] = {"kind": "dissolve", "dur": round(8 / FPS, 4)}
        clips.append(c)
    nodes.append(card(slug, n, sec, c_rel, shot, label, at=(1700, 0)))
    t += dur
edit_file(whole, film, t, clips, [{"id": "pic", "kind": "video", "name": "Shots"}], "The cut")

# ---------- Sunday Garage: The Call (the 911 ad, v13: picture A + C, captions word by word, end line, five sound lanes) ----------
import numpy as np, soundfile as sf

CALL = os.path.expanduser("~/Documents/Shutta/media/sunday-kit/the-call")
slug = "sunday-garage-the-call"
sec = uid("section")
whole = uid("film")
cdir = f"{FILMS}/{slug}"
film = put(f"{CALL}/video/assembled-v13.mp4", f"{FILMS}/{slug}.mp4")
A = put(f"{CALL}/video/clipA-v12A3-13s.mp4", f"{cdir}/sources/picture-A.mp4")
C = put(f"{CALL}/video/clipC-v12A3.mp4", f"{cdir}/sources/picture-C.mp4")
SND = {
    "call": put(f"{CALL}/audio/v12/call-v12c.wav", f"{cdir}/sound/the-call.wav"),
    "springs": put(f"{CALL}/audio/springs/springs-synced-v13.wav", f"{cdir}/sound/springs.wav"),
    "towel": put(f"{CALL}/audio/parts/sfx3/towel-v13.wav", f"{cdir}/sound/towel.wav"),
    "amb": put(f"{CALL}/video/assembled-v13-ambience.wav", f"{cdir}/sound/ambience.wav"),
    "music": put(f"{CALL}/audio/music/soul-groover/bed-E-chant1-at-23.6-chant2-resolves.wav", f"{cdir}/sound/music-bed-E.wav"),
}


def mono(rel):
    y, sr = sf.read(os.path.join(DATA, rel), dtype="float32")
    return (y.mean(1) if y.ndim > 1 else y), sr


rms = lambda y: float(np.sqrt(np.mean(y ** 2) + 1e-12))
cv, sr = mono(SND["call"])
vr = rms(cv[int(0.5 * sr):int(21.5 * sr)])
tw_, _ = mono(SND["towel"])
act = np.abs(tw_) > 0.02 * np.abs(tw_).max()
towel_gain = vr / rms(tw_[act]) * 10 ** (-20 / 20)
mu, _ = mono(SND["music"])
live = np.abs(mu) > 1e-4
mus = vr / rms(mu[live])
END, T_TEXT = 31.0, 23.6
# the dialogue beats: (until, words shown one by one with their times); [x] is bleeped
CHUNKS = [
    (1.80, [("911,", 0.10), ("WHAT'S", 0.86), ("YOUR", 1.04), ("EMERGENCY?", 1.10)]),
    (3.30, [("HE'S", 1.84), ("DOING", 2.10), ("IT", 2.38), ("AGAIN!", 2.58)]),
    (4.75, [("RIGHT", 3.38), ("IN", 3.64), ("THE", 3.80), ("STREET!", 3.94)]),
    (5.98, [("DOING", 4.80), ("WHAT,", 5.10), ("SIR?", 5.52)]),
    (7.70, [("HE'S", 6.02), ("GOT", 6.28), ("HIS", 6.50), ("[HOSE]", 6.60), ("OUT.", 6.94)]),
    (9.05, [("IS", 7.78), ("HE", 8.08), ("ALONE?", 8.32)]),
    (10.20, [("JUST", 9.12), ("HIM", 9.42), ("AND", 9.70), ("HIS", 9.82), ("[CAR].", 9.88)]),
    (12.90, [("EVERY", 10.24), ("SUNDAY.", 11.02), ("TWO", 11.94), ("HOURS.", 12.10)]),
    (14.70, [("GETS", 12.96), ("IT", 13.16), ("ALL", 13.34), ("[WET].", 13.56)]),
    (16.45, [("IS", 14.78), ("ANYONE", 15.06), ("HURT?", 15.42)]),
    (17.90, [("NO.", 16.52)]),
    (21.40, [("IT'S", 17.96), ("JUST...", 18.56), ("IT'S", 19.44), ("SO...", 19.78), ("SHINY.", 20.08)]),
    (23.40, [("...SIR?", 21.70)]),
]
bleep = lambda w: "▇▇▇" + w[w.index("]") + 1:] if w.startswith("[") else w
line = lambda ws: " ".join(bleep(w) for w, _ in ws)
# the main line: picture A (0 to 13 s) and C (13 to 31 s), cut on the dialogue beats so the board reads like the call
beats = [0.0] + [c[1][0][1] if i else 0.0 for i, c in enumerate(CHUNKS)][1:] + [T_TEXT, END]
beats = sorted(set([0.0, 13.0] + [b for b in beats if 0 < b < END and abs(b - 13.0) > 0.3] + [END]))
labels = {0.0: "911, what's your emergency?"}
for end_t, ws in CHUNKS:
    labels[ws[0][1]] = line(ws).capitalize().replace("▇▇▇", "[bleep]")
labels[13.0] = "Gets it all [bleep]"
labels[T_TEXT] = "Get a Sunday kit. Get a jealous neighbour."
nodes.append({"id": sec, "type": "section", "page": "ourfilms", "x": 3300, "y": 0, "w": 1500, "h": 1800, "title": "SUNDAY GARAGE · THE CALL"})
nodes.append({"id": whole, "type": "video", "page": "ourfilms", "in": sec, "x": 3340, "y": 40, "w": 16, "h": 28, "src": film, "whole": True,
              "caption": "What it is\nThe Sunday Garage 911 ad: a neighbour calls the emergency line on a man washing his car, every Sunday, two hours. It's just... so shiny.\nGet a Sunday kit. Get a jealous neighbour.\n31 s, 9:16, v13."})
clips, pic = [], []
for n, (a, b) in enumerate(zip(beats, beats[1:]), 1):
    srcv, frm = (A, a) if a < 13 else (C, a - 13)
    c = {"id": cid(), "track": "pic", "kind": "video", "film": srcv, "src": srcv, "in": round(frm, 4), "dur": round(b - a, 4), "start": round(a, 4), "name": labels.get(a, f"Shot {n}")[:40]}
    clips.append(c)
    pic.append(c)
    img = frame(os.path.join(DATA, srcv), frm + min(0.3, (b - a) / 2), f"{cdir}/{n}.jpg")
    nodes.append(card(slug, n, sec, img, {"film": srcv, "start": round(frm, 4), "seconds": round(b - a, 4), "at": round(a, 4)}, labels.get(a, ""), w=180, at=(3300, 0), cols=7))
under = lambda t: next(c["id"] for c in pic if c["start"] <= t + 1e-4 < c["start"] + c["dur"])
# captions: one card per step, as the words come in
for end_t, ws in CHUNKS:
    for k in range(len(ws)):
        a = ws[k][1]
        b = ws[k + 1][1] if k + 1 < len(ws) else end_t
        if b - a < 0.01:
            continue
        v = line(ws[:k + 1])
        clips.append({"id": cid(), "track": "cap", "kind": "text", "film": "", "src": "", "in": 0, "start": round(a, 4), "dur": round(b - a, 4), "name": v[:40],
                      "text": {"value": v, "size": 2.3, "x": 0.5, "y": 0.8, "weight": 600}, "attach": under(a)})
clips.append({"id": cid(), "track": "txt", "kind": "text", "film": "", "src": "", "in": 0, "start": T_TEXT, "dur": round(END - T_TEXT, 4), "name": "Get a Sunday kit.",
              "text": {"value": "GET A SUNDAY KIT.\nGET A JEALOUS NEIGHBOUR.", "size": 3.6, "x": 0.5, "y": 0.39, "weight": 700}, "fadeIn": 0.8, "attach": under(T_TEXT)})
a0 = pic[0]["id"]
snd = lambda tr, key, name, gain, start=0.0, inn=0.0, dur=END, **kw: clips.append(
    {"id": cid(), "track": tr, "kind": "audio", "film": film, "src": SND[key], "stem": "mix", "in": inn, "dur": round(dur, 4), "start": start, "name": name, "gain": round(gain, 4), "attach": under(start), **kw})
snd("s-call", "call", "The call", 1.0)
snd("s-spr", "springs", "Suspension creaks", 0.78)
snd("s-tow", "towel", "Towel strokes", towel_gain)
snd("s-amb", "amb", "Evening, sprinklers", 1.0)
snd("s-mus", "music", "Soul Groover (temp)", mus * 10 ** (-8 / 20), 0.0, 0.0, 23.41, fadeIn=0.8)
snd("s-mus", "music", "Soul Groover, chant", mus * 10 ** (-4 / 20), 23.41, 23.41, END - 23.41, fadeOut=0.9)
tracks = [{"id": "txt", "kind": "video", "name": "End line"}, {"id": "cap", "kind": "video", "name": "Captions"}, {"id": "pic", "kind": "video", "name": "Picture"},
          {"id": "s-call", "kind": "audio", "name": "The call", "stem": "mix"}, {"id": "s-spr", "kind": "audio", "name": "Creaks", "stem": "mix"},
          {"id": "s-tow", "kind": "audio", "name": "Towel", "stem": "mix"}, {"id": "s-amb", "kind": "audio", "name": "Ambience", "stem": "mix"},
          {"id": "s-mus", "kind": "audio", "name": "Music", "stem": "mix"}]
edit_file(whole, film, END, clips, tracks, "The Call, v13")

# ---------- onto the board: a page of their own ----------
bp = os.path.join(DATA, "boards", f"{BOARD}.json")
b = json.load(open(bp))
b["nodes"] = [n for n in b["nodes"] if n.get("page") != "ourfilms"]
if not any(p["id"] == "ourfilms" for p in b.get("pages", [])):
    b.setdefault("pages", []).insert(0, {"id": "ourfilms", "name": "Our films"})
b["nodes"] += nodes
with open(bp + ".tmp", "w") as f:
    json.dump(b, f, indent=2)
os.replace(bp + ".tmp", bp)
print("added", len(nodes), "nodes")
