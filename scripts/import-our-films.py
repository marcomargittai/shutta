"""Bring Marco's past films into Shutta as films made there: a page "Our films", one section per film (the finished
film hidden as its whole, its shots as cards) and the edit in the Studio with every layer the original code built on a
lane of its own: the picture, each text overlay, the grain, the logo, and each sound part.

Usage (needs numpy, soundfile, Pillow; the Shutta audio env has them):
  "$HOME/Library/Application Support/Film Board/audio-env/bin/python" -I import-our-films.py <data folder> <board>

Run it with Shutta closed (or on test data): it rewrites the board's "Our films" page. Each film keeps its section and
whole-film ids between runs, so its Studio edit is replaced in place."""
import json, os, re, shutil, subprocess, sys, time, uuid

import numpy as np
import soundfile as sf
from PIL import Image, ImageDraw, ImageFilter, ImageFont

DATA, BOARD = sys.argv[1], sys.argv[2]
FPS = 30
FILMS = f"media/{BOARD}/films"
TV = "/Users/marcomargittai/Tunnelvision/waitlist-cover/v4"
SG = "/Users/marcomargittai/Developer/film-board/sg-cut"
CALL = os.path.expanduser("~/Documents/Shutta/media/sunday-kit/the-call")
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
cid = lambda: uuid.uuid4().hex[:10]
SR = 48000
bp = os.path.join(DATA, "boards", f"{BOARD}.json")
board = json.load(open(bp))
old = {n.get("title"): n for n in board["nodes"] if n.get("page") == "ourfilms" and n.get("type") == "section"}


def ids(title, key):
    """The section and whole-film ids this film had before (so its Studio edit is replaced, not doubled)."""
    s = old.get(title)
    sec = s["id"] if s else f"section-{key}-{uuid.uuid4().hex[:6]}"
    w = next((n["id"] for n in board["nodes"] if n.get("in") == sec and n.get("whole")), None) if s else None
    return sec, w or f"film-{uuid.uuid4().hex[:8]}"


def run(*a):
    subprocess.run(a, check=True, capture_output=True)


def ab(rel):
    return os.path.join(DATA, rel)


def put(src, rel):
    os.makedirs(os.path.dirname(ab(rel)), exist_ok=True)
    if not os.path.exists(ab(rel)):
        shutil.copy2(src, ab(rel))
    return rel


def size(rel):
    if rel.lower().endswith((".jpg", ".png")):
        with Image.open(ab(rel)) as im:
            return im.size
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", ab(rel)], capture_output=True, text=True).stdout
    w, h = out.strip().split(",")[:2]
    return int(w), int(h)


def frame(film_abs, t, rel):
    os.makedirs(os.path.dirname(ab(rel)), exist_ok=True)
    run("ffmpeg", "-y", "-v", "error", "-ss", f"{t:.3f}", "-i", film_abs, "-frames:v", "1", "-vf", "scale='min(1080,iw)':-2", "-q:v", "3", ab(rel))
    return rel


def crop45(src_abs, rel, t=None, x=0.5):
    """A picture as it shows in a 4:5 film: covered and cropped (x: where across the width the crop sits)."""
    os.makedirs(os.path.dirname(ab(rel)), exist_ok=True)
    vf = f"scale='if(gt(a,0.8),-2,1080)':'if(gt(a,0.8),1350,-2)',crop=1080:1350:(iw-1080)*{x}:(ih-1350)/2"
    run("ffmpeg", "-y", "-v", "error", *(["-ss", f"{t:.3f}"] if t is not None else []), "-i", src_abs, "-frames:v", "1", "-vf", vf, "-q:v", "2", ab(rel))
    return rel


def wav(y, rel):
    os.makedirs(os.path.dirname(ab(rel)), exist_ok=True)
    sf.write(ab(rel), np.asarray(y, np.float32), SR, subtype="FLOAT")
    return rel


def mono(path, n=None):
    y, sr = sf.read(path, dtype="float32", always_2d=True)
    assert sr == SR, (path, sr)
    y = y.mean(1)
    return y if n is None else np.pad(y[:n], (0, max(0, n - len(y))))


def fit(parts, mix):
    """The gain of each part in a mix, by least squares (the parts were saved before the mixer's gains)."""
    A = np.stack(parts, 1)
    g, *_ = np.linalg.lstsq(A, mix, rcond=None)
    res = mix - A @ g
    return [float(x) for x in g], float(np.sqrt(np.mean(res ** 2)) / (np.sqrt(np.mean(mix ** 2)) + 1e-12))


def clock(t):
    return f"{int(t // 60)}:{t % 60:04.1f}"


def card(slug, n, sec, src, shot, label, w=240, at=(0, 0), cols=5):
    iw, ih = size(src)
    r, c = divmod(n - 1, cols)
    return {"id": f"{slug}-shot-{n}", "type": "image", "page": "ourfilms", "in": sec, "x": at[0] + 40 + c * (w + 24), "y": at[1] + 60 + r * (round(w * ih / iw) + 64), "w": w, "h": round(w * ih / iw), "src": src,
            "caption": f"Shot {n} · {clock(shot['at'])}" + (f"\n{label}" if label else ""), "shot": shot}


def edit_file(whole_id, film, length, clips, tracks, label, size=None, glue=False):
    e = {"version": 1, "film": film, "length": round(length, 4), **({"size": size} if size else {}), **({"glue": True} if glue else {}), "tracks": tracks, "clips": clips, "main": "pic", "touched": True,
         "history": [{"at": int(time.time() * 1000), "by": "you", "label": label}]}
    p = os.path.join(DATA, "studio", BOARD, f"{whole_id}.json")
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + ".tmp", "w") as f:
        json.dump(e, f, indent=2)
    os.replace(p + ".tmp", p)


def under_of(pic):
    return lambda t: next((c["id"] for c in pic if c["start"] <= t + 1e-4 < c["start"] + c["dur"]), pic[-1]["id"])


def text_clip(track, start, dur, name, text, attach, **kw):
    return {"id": cid(), "track": track, "kind": "text", "film": "", "src": "", "in": 0, "start": round(start, 4), "dur": round(dur, 4), "name": name[:40], "text": text, "attach": attach, **kw}


def audio_clip(track, film, src, name, gain, start, dur, attach, inn=0.0, **kw):
    return {"id": cid(), "track": track, "kind": "audio", "film": film, "src": src, "in": round(inn, 4), "dur": round(dur, 4), "start": round(start, 4), "name": name, "gain": round(gain, 5), "attach": attach, **kw}


def runs(values, step):
    """[(start, dur, value)] for a value per frame, with repeats merged."""
    out = []
    for i, v in enumerate(values):
        if out and out[-1][2] == v:
            out[-1][1] += step
        else:
            out.append([i * step, step, v])
    return out


nodes = []
FONTS = f"{FILMS}/fonts"
MONO = put(f"{REPO}/src/fonts/PPSupplyMono-Regular.woff2", f"{FONTS}/PPSupplyMono-Regular.woff2")
CH600 = put(f"{CALL}/animatic/chakra-petch-600.woff2", f"{FONTS}/chakra-petch-600.woff2")
CH700 = put(f"{CALL}/animatic/chakra-petch-700.woff2", f"{FONTS}/chakra-petch-700.woff2")

# ====================================================================================================================
# Tunnelvision: the waitlist match cut (post/waitlist-post-full-v2.mp4). 62 faces lined up on the eyes, 0.1 s each,
# the lab-log HUD over them in negative ink (post/hud.py, mode full, four corners), and the atmos sound in its 8 parts
# (sound/arrange.py opt6_atmos(1)). The grain is in the faces themselves (grain.sh ran on them before the cut).
# ====================================================================================================================
TITLE = "TUNNELVISION · MATCH CUT"
slug = "tunnelvision-match-cut"
sec, whole = ids(TITLE, "matchcut")
film = put(f"{TV}/post/waitlist-post-full-v2.mp4", f"{FILMS}/{slug}-post.mp4")
step = 3 / FPS
N_ = 62
L = N_ * step
stills = []
for i in range(N_):
    rel = f"{FILMS}/{slug}/{i + 1}.jpg"
    if not os.path.exists(ab(rel)):
        os.makedirs(os.path.dirname(ab(rel)), exist_ok=True)
        run("sips", "-s", "format", "jpeg", "-s", "formatOptions", "88", f"{TV}/matchcut/frames-phone/{i + 1:03d}.png", "--out", ab(rel))
    stills.append(rel)
nodes.append({"id": sec, "type": "section", "page": "ourfilms", "x": 0, "y": 0, "w": 1500, "h": 2300, "title": TITLE})
nodes.append({"id": whole, "type": "video", "page": "ourfilms", "in": sec, "x": 40, "y": 40, "w": 16, "h": 28, "src": film, "whole": True,
              "cuts": [round(i * step, 3) for i in range(N_)],
              "caption": "What it is\nThe Tunnelvision waitlist post: 62 faces lined up on the eyes, a new one every 0.1 s, the lab log over them in negative ink, on the atmos sound.\n6.2 s, 9:16."})
for i, rel in enumerate(stills):
    nodes.append(card(slug, i + 1, sec, rel, {"still": 1, "at": round(i * step, 4), "seconds": round(step, 4)}, "", w=135, cols=9))
pic = [{"id": cid(), "track": "pic", "kind": "still", "film": rel, "src": rel, "in": 0, "dur": round(step, 4), "start": round(i * step, 4), "name": f"Face {i + 1}"} for i, rel in enumerate(stills)]
under = under_of(pic)
clips = list(pic)
# --- the HUD (hud.py): PP Supply Mono 25 px, lines 1.45 apart, four corners inside x 72..1008, y 268 / 1560
W_, H_ = 1080, 1920
FS_, LH_ = 25, 25 * 1.45
X0, X1, TOP, BOT = 72, 1008, 268, 1560
ASC, DESC = 18, 6  # PIL metrics of the font at 25 px: the line's middle sits ASC - (ASC - DESC) / 2 * 25 / 24 below its top
mid = lambda top_y, n, fs=FS_: (top_y + (ASC - (ASC - DESC) / 2 * FS_ / (ASC + DESC)) * fs / FS_ + (n - 1) * LH_ / 2) / H_
hud = lambda value, right, y, n, fs=FS_: {"value": value, "size": round(fs / H_ * 100, 4), "x": round((X1 if right else X0) / W_, 4), "y": round(mid(y, n, fs), 4), "align": "right" if right else "left",
                                          "mono": True, "caps": False, "weight": 400, "lead": 1.45, "font": MONO, "ink": "invert"}
noise = lambda i: round(100 * (1 - i / (N_ - 1)))
cursor = lambda i: "■" if (i // 3) % 2 == 0 else " "
BLOCKS = [
    ("h-tl", "Top left", False, TOP, lambda i: f"SESSION: [DROP_001]\nSTATUS: [IN_THE_LAB]\nSUBJECT: [{i + 1:03d} / {N_:03d}]"),
    ("h-tr", "Top right", True, TOP, lambda i: f"SYSTEM_LOG:\n[CUT_THE_NOISE]\n// NOISE: [{noise(i)}%]"),
    ("h-bl", "Bottom left", False, BOT, lambda i: "ACCESS: [EARLY]\nWAITLIST: [OPEN]"),
    ("h-br", "Bottom right", True, BOT, lambda i: f"JOIN THE WAITLIST\nLINK IN BIO {cursor(i)}"),
]
for tr, name, right, y, fn in BLOCKS:
    for a, d, v in runs([fn(i) for i in range(N_)], step):
        clips.append(text_clip(tr, a, d, v.split("\n")[-1], hud(v, right, y, v.count("\n") + 1), under(a)))
by = BOT + 2 * LH_ + 14
clips.append(text_clip("h-mk", 0, L, "Square", hud("■", False, by - 3, 1, 14), under(0)))
clips.append(text_clip("h-pg", 0, L, "[ 1 / 1 ]", hud("[ 1 / 1 ]", True, by - 4, 1, 17), under(0)))
# --- the sound: arrange.py opt6_atmos(1), its 8 stems at the gains the mixer used (measured against the mix)
SND = f"{TV}/sound/v3"
n = int(round(L * SR))
from scipy import signal

st2 = lambda path: sf.read(path, dtype="float32", always_2d=True)[0][:n]
mix = st2(f"{SND}/opt6-atmos-6.2s.wav")
# the mixer's bus: a 24 Hz high-pass, then the peak pushed to 1.6 into a tanh glue (sat 1.3), then the peak set to 0.89.
# Undo the glue to get the plain sum back, and measure each stem's gain in it (Shutta mixes plainly, without the glue).
SAT = 1.3
y = mix / 0.89 * (np.tanh(SAT * 1.6) / np.tanh(SAT))
u = np.arctanh(np.clip(y * np.tanh(SAT), -0.999999, 0.999999)) / SAT
STEMS = [("sub", "Sub pressure"), ("pad", "Pad"), ("kick", "Heartbeat"), ("ticks", "Shutter ticks"), ("impacts", "Impact"), ("swell", "Swell"), ("shimmer", "Glass shimmer"), ("grain", "Tape grain")]
raw = [st2(f"{SND}/opt6-atmos-6.2s/stem-{k}.wav") for k, _ in STEMS]
sos = signal.butter(2, 24, "highpass", fs=SR, output="sos")
gains, err = fit([signal.sosfilt(sos, x, axis=0).reshape(-1) for x in raw], u.reshape(-1))
lin = sum(g * x for g, x in zip(gains, raw))
k_ = np.sqrt(np.mean(mix ** 2)) / np.sqrt(np.mean(lin ** 2))  # as loud as the finished sound
gains = [float(g * k_) for g in gains]
parts = [x.mean(1) for x in raw]
print(f"match cut: stems fit the mix to {err * 100:.2f}% left over; gains", [round(g, 4) for g in gains])
tracks = [{"id": "h-pg", "kind": "video", "name": "HUD page count"}, {"id": "h-mk", "kind": "video", "name": "HUD square"}] + [{"id": tr, "kind": "video", "name": f"HUD {name.lower()}"} for tr, name, *_ in BLOCKS][::-1] + [{"id": "pic", "kind": "video", "name": "Faces"}]
for (k, name), g, y in zip(STEMS, gains, parts):
    src = wav(y, f"{FILMS}/{slug}/sound/{k}.wav")
    tracks.append({"id": f"s-{k}", "kind": "audio", "name": name, "stem": "mix"})
    clips.append(audio_clip(f"s-{k}", film, src, name, g, 0, L, pic[0]["id"]))
edit_file(whole, film, L, clips, tracks, "The match cut, waitlist post")

# ====================================================================================================================
# Sunday Garage: the cut (Remotion, sg-cut/src/Film.tsx), 4:5, no sound. The shots, the grain over all of it
# (Grain, 7 % overlay noise: here each shot's grain), and the end card in its parts: the glow, the stripe, the name.
# ====================================================================================================================
TITLE = "SUNDAY GARAGE · THE CUT"
slug = "sunday-garage-cut"
sec, whole = ids(TITLE, "sgcut")
film = put(f"{SG}/out/sunday-garage-cut-4x5.mp4", f"{FILMS}/{slug}.mp4")
src_dir = f"{FILMS}/{slug}"
vid = {k: put(f"{SG}/public/{k}.mp4", f"{src_dir}/sources/{k}.mp4") for k in ("htr", "os")}
vid["car"] = put(f"{SG}/out/car-930-turntable-6s-loop.mp4", f"{src_dir}/sources/car-930-turntable.mp4")
W_, H_ = 1080, 1350
# the glow: Film.tsx GLOW, a top-to-bottom gradient with a stop every 11 %
GLOW = ['#131313', '#1E1313', '#481513', '#8F1C17', '#CE411C', '#EB9756', '#F7E3D4', '#FCDDC5', '#F4EEE8', '#FDFDFD']
glow_rel = f"{src_dir}/glow.png"
rgb = np.array([[int(c[i:i + 2], 16) for i in (1, 3, 5)] for c in GLOW], float)
yy = np.arange(H_) / (H_ - 1) * 100
col = np.stack([np.interp(yy, [i * 11 for i in range(len(GLOW))], rgb[:, k]) for k in range(3)], 1)
Image.fromarray(np.repeat(col[:, None, :], W_, 1).round().astype(np.uint8)).save(ab(glow_rel))
# the logo row (EndCard big: top 470, stripe 54 high, the name 1.36 x that in Chakra Petch 700, 0.62 x gap)
h = 54
sw, gap, fsz = h * 236.25 / 45, h * 0.62, h * 1.36
f700 = ImageFont.truetype(f"{CALL}/animatic/chakra-petch-700.woff2", round(fsz))
name = "SUNDAY GARAGE"
tw = sum(f700.getlength(c) for c in name) + 0.01 * fsz * len(name)
x0 = (W_ - (sw + gap + tw)) / 2
row_h = max(h, fsz)
stripe_rel = f"{src_dir}/stripe.png"
st = Image.new("RGBA", (W_ * 4, H_ * 4), (0, 0, 0, 0))
d = ImageDraw.Draw(st)
TAIL = ['#C8221B', '#D8401F', '#E25D22', '#EA7B27', '#EE9A2C']
k = h / 45
sy = 470 + (row_h - h) / 2
for i, c in enumerate(TAIL):
    x = i * 46.875
    pts = [(x + 15, 0), (x + 48.75, 0), (x + 33.75, 45), (x, 45)]
    d.polygon([((x0 + px * k) * 4, (sy + py * k) * 4) for px, py in pts], fill=c)
st.resize((W_, H_), Image.LANCZOS).save(ab(stripe_rel))
end_rel = frame(ab(film), 11.3, f"{src_dir}/end-card.jpg")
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
    (72, "end", "", 0, "The glow, then the logo"),
]
GRAIN = {"grain": 0.4}
nodes.append({"id": sec, "type": "section", "page": "ourfilms", "x": 1700, "y": 0, "w": 1400, "h": 1300, "title": TITLE})
nodes.append({"id": whole, "type": "video", "page": "ourfilms", "in": sec, "x": 1740, "y": 40, "w": 16, "h": 20, "src": film, "whole": True,
              "caption": "What it is\nThe Sunday Garage cut: a wheel in the dust, silhouettes, the car past the sun, the 930 turning, headlights, the logo. Not about soap: the feeling after.\n11.5 s, 4:5, no sound yet."})
clips, t, pic = [], 0.0, []
for n, (fr, kind, src, frm, label) in enumerate(SHOTS, 1):
    dur = fr / FPS
    if kind == "clip":
        f_rel = vid[src]
        c_rel = crop45(ab(f_rel), f"{src_dir}/{n}.jpg", frm + min(0.4, dur / 2), 0.4 if src == "os" else 0.5)
        shot = {"film": f_rel, "start": frm, "seconds": round(dur, 4), "at": round(t, 4)}
        c = {"id": cid(), "track": "pic", "kind": "video", "film": f_rel, "src": f_rel, "in": frm, "dur": round(dur, 4), "start": round(t, 4), "name": label or f"Shot {n}", "grade": dict(GRAIN)}
    else:
        s_rel = glow_rel if kind == "end" else crop45(f"{SG}/public/{src}", f"{src_dir}/{src.rsplit('.', 1)[0]}.jpg", None, 0.45 if src.startswith("os-") else 0.5)
        shot = {"still": 1, "at": round(t, 4), "seconds": round(dur, 4)}
        c = {"id": cid(), "track": "pic", "kind": "still", "film": s_rel, "src": s_rel, "in": 0, "dur": round(dur, 4), "start": round(t, 4), "name": label or f"Shot {n}", "grade": dict(GRAIN)}
        if kind == "end":
            c["xin"] = {"kind": "dissolve", "dur": round(8 / FPS, 4)}
        c_rel = s_rel
    clips.append(c)
    pic.append(c)
    nodes.append(card(slug, n, sec, c_rel, shot, label, at=(1700, 0)))
    t += dur
under = under_of(pic)
# the end sequence starts 8 frames before the last shot ends; the stripe's bars come in from its frame 10, the name from 18
END0 = t - 72 / FPS
a = END0 + 10 / FPS
clips.append({"id": cid(), "track": "logo-s", "kind": "still", "film": stripe_rel, "src": stripe_rel, "in": 0, "start": round(a, 4), "dur": round(t - a, 4), "name": "Stripe", "fadeIn": round(14 / FPS, 4), "attach": under(a + 0.01), "grade": dict(GRAIN)})
a = END0 + 18 / FPS
clips.append(text_clip("logo-n", a, t - a, "SUNDAY GARAGE", {"value": name, "size": round(fsz / H_ * 100, 4), "x": round((x0 + sw + gap) / W_, 4), "y": round((470 + row_h / 2) / H_, 4), "align": "left",
                                                          "weight": 700, "track": 0.01, "lead": 1, "font": CH700, "color": "#ffffff"}, under(a + 0.01), fadeIn=round(12 / FPS, 4)))
tracks = [{"id": "logo-n", "kind": "video", "name": "Logo name"}, {"id": "logo-s", "kind": "video", "name": "Logo stripe"}, {"id": "pic", "kind": "video", "name": "Shots (grain on each)"}]
edit_file(whole, film, t, clips, tracks, "The cut", size=[1080, 1350])

# ====================================================================================================================
# Sunday Garage: The Call (the 911 ad, v13; video/assemble3.py). Picture A + C; the captions word by word with their
# bleep blocks (the exact overlays the script drew); the end line; and the sound in its parts: the call (neighbour,
# dispatcher, bleeps, dial-in, line hiss, the dispatcher on the dead line), creaks, towel, evening, sprinklers, music.
# ====================================================================================================================
TITLE = "SUNDAY GARAGE · THE CALL"
slug = "sunday-garage-the-call"
sec, whole = ids(TITLE, "thecall")
cdir = f"{FILMS}/{slug}"
film = put(f"{CALL}/video/assembled-v13.mp4", f"{FILMS}/{slug}.mp4")
A = put(f"{CALL}/video/clipA-v12A3-13s.mp4", f"{cdir}/sources/picture-A.mp4")
C = put(f"{CALL}/video/clipC-v12A3.mp4", f"{cdir}/sources/picture-C.mp4")
END, T_TEXT = 31.0, 23.6
W_, H_ = 1080, 1920
L = int(END * SR)
# ---- the call, in its parts (audio/v12/tail/tail12.py: take-t3 parts + the line hiss looped and ducked + the tail lines)
D = f"{CALL}/audio/v12/take-t3"
call_full = mono(f"{CALL}/audio/v12/call-v12c.wav", L)
CALL_PARTS = [("neighbour", "Neighbour"), ("dispatcher", "Dispatcher"), ("bleeps", "Bleeps"), ("dial-in", "Dial-in")]
cp = {k: mono(f"{D}/{k}.wav", L) for k, _ in CALL_PARTS}
hraw = mono(f"{D}/line-hiss.wav")
seg = hraw[int(10 * SR):int(18 * SR)]
hiss = np.zeros(L, "float32")
a0 = int(22.5 * SR)
hiss[:a0] = hraw[:a0]
xf = int(0.5 * SR)
pos = a0 - xf
while pos < L:
    m_ = min(len(seg), L - pos)
    s_ = seg[:m_].copy()
    r_ = min(xf, m_)
    s_[:r_] *= np.linspace(0, 1, r_)
    hiss[pos:pos + r_] *= np.linspace(1, 0, r_)
    hiss[pos:pos + m_] += s_
    pos += len(seg) - xf
g_ = np.ones(L, "float32")
a0 = int(23.6 * SR)
r_ = int(0.3 * SR)
g_[a0:] = 10 ** (-10 / 20)
g_[a0:a0 + r_] = np.linspace(1, 10 ** (-10 / 20), r_)
hiss = hiss * g_
tail = call_full - sum(cp.values()) - hiss
print(f"the call: before 23 s the parts add up to the call within {np.abs(tail[:int(23.0 * SR)]).max():.5f}")
tail[:int(23.0 * SR)] = 0  # the dispatcher's lines on the dead line start at 23.25 s
SND = {k: wav(v, f"{cdir}/sound/call-{k}.wav") for k, v in cp.items()}
SND["hiss"] = wav(hiss, f"{cdir}/sound/call-line-hiss.wav")
SND["tail"] = wav(tail, f"{cdir}/sound/call-dead-line.wav")
SND["springs"] = put(f"{CALL}/audio/springs/springs-synced-v13.wav", f"{cdir}/sound/springs.wav")
SND["towel"] = put(f"{CALL}/audio/parts/sfx3/towel-v13.wav", f"{cdir}/sound/towel.wav")
SND["music"] = put(f"{CALL}/audio/music/soul-groover/bed-E-chant1-at-23.6-chant2-resolves.wav", f"{cdir}/sound/music-bed-E.wav")


# ---- the evening and the sprinklers (assemble3.py bed(): each sound looped with 3 s crossfades, placed under the voice)
def load(path, stereo):
    tmp = os.path.join(os.environ.get("TMPDIR", "/tmp"), "of-load.wav")
    run("ffmpeg", "-y", "-v", "error", "-i", path, "-ar", str(SR), "-ac", "2" if stereo else "1", tmp)
    return sf.read(tmp, dtype="float32")[0]


def bed(path):
    y = load(path, True)
    x3 = int(3 * SR)
    o_ = y.copy()
    while len(o_) < L:
        r = np.linspace(0, 1, x3)[:, None]
        o_ = np.concatenate([o_[:-x3], o_[-x3:] * (1 - r) + y[:x3] * r, y[x3:]])
    o_ = o_[:L]
    env = np.ones(L)
    env[:SR] = np.linspace(0, 1, SR)
    env[-SR:] = np.linspace(1, 0, SR)
    return (o_ * env[:, None]).astype(np.float32)


amb_mix = sf.read(f"{CALL}/video/assembled-v13-ambience.wav", dtype="float32", always_2d=True)[0][:L]
ev, sp = bed(f"{CALL}/audio/parts/sfx2/amb-evening.mp3"), bed(f"{CALL}/audio/parts/sfx2/sprinkler.mp3")
(g_ev, g_sp), err = fit([ev.reshape(-1), sp.reshape(-1)], amb_mix.reshape(-1))
print(f"ambience: evening x{g_ev:.4f}, sprinklers x{g_sp:.4f}, {err * 100:.2f}% left over")
SND["evening"] = wav(ev, f"{cdir}/sound/evening.wav")
SND["sprinklers"] = wav(sp, f"{cdir}/sound/sprinklers.wav")
rms = lambda y: float(np.sqrt(np.mean(y ** 2) + 1e-12))
vr = rms(call_full[int(0.5 * SR):int(21.5 * SR)])
tw_ = mono(ab(SND["towel"]))
towel_gain = vr / rms(tw_[np.abs(tw_) > 0.02 * np.abs(tw_).max()]) * 10 ** (-20 / 20)
mu = mono(ab(SND["music"]))
mus = vr / rms(mu[np.abs(mu) > 1e-4])
# ---- the captions: assemble3.py's own drawing (Chakra Petch 600, 44 px, soft shadow; bleeps as rough pixel blocks)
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
CAP = 44
cfont = ImageFont.truetype(f"{CALL}/animatic/chakra-petch-600.woff2", CAP)
dr0 = ImageDraw.Draw(Image.new("RGB", (8, 8)))
SP = dr0.textlength(" ", font=cfont)
BLOCK_W = int(CAP * 2.7)
rng = np.random.default_rng(7)


def tokens(chunk):
    out = []
    for w, t0 in chunk:
        mm = re.match(r"\[(\w+)\](.*)", w)
        if mm:
            out.append((None, t0, False, mm.group(1)))
            if mm.group(2):
                out.append((mm.group(2), t0, True, ""))
        else:
            out.append((w, t0, False, ""))
    return out


tw = lambda tk: BLOCK_W if tk[0] is None else dr0.textlength(tk[0], font=cfont)


def layout(toks):
    lines, cur, cw = [], [], 0
    for k, tk in enumerate(toks):
        add = tw(tk) + (0 if (not cur or tk[2]) else SP)
        if cur and cw + add > 900 and not tk[2]:
            lines.append(cur)
            cur, cw = [], 0
            add = tw(tk)
        cur.append(k)
        cw += add
    lines.append(cur)
    pos, lh = {}, CAP * 1.2
    y0 = H_ * 0.8 - lh * len(lines) / 2
    for i, ln in enumerate(lines):
        total = sum(tw(toks[k]) for k in ln) + SP * sum(1 for k in ln[1:] if not toks[k][2])
        x = (W_ - total) / 2
        for j, k in enumerate(ln):
            if j and not toks[k][2]:
                x += SP
            pos[k] = (x, y0 + i * lh)
            x += tw(toks[k])
    return pos


def bleep_block(x, y):
    cell = max(6, CAP // 6)
    cols, rows = BLOCK_W // cell, int(CAP * 0.95) // cell
    vals = rng.integers(150, 256, size=(rows, cols))
    alpha = np.full((rows, cols), 235)
    edge = rng.random((rows, cols)) < 0.35
    edge[1:-1, 1:-1] = False
    alpha[edge] = rng.integers(0, 120, size=edge.sum())
    img = np.stack([vals, vals, vals, alpha], -1).astype("uint8")
    blk = Image.fromarray(img, "RGBA").resize((cols * cell, rows * cell), Image.NEAREST).filter(ImageFilter.GaussianBlur(0.8))
    return blk, (int(x), int(y + CAP * 0.12))


def render(toks, pos, upto, blocks, path):
    clear = Image.new("RGBA", (W_, H_), (0, 0, 0, 0))
    shadow, top = clear.copy(), clear.copy()
    for k in range(upto):
        tk = toks[k]
        x, y = pos[k]
        if tk[0] is None:
            blk, xy = blocks[k]
            top.alpha_composite(blk, xy)
            ImageDraw.Draw(shadow).rectangle([xy[0], xy[1], xy[0] + blk.width, xy[1] + blk.height], fill=(0, 0, 0, 120))
        else:
            ImageDraw.Draw(top).text((x, y), tk[0], font=cfont, fill=(255, 255, 255, 255))
            ImageDraw.Draw(shadow).text((x, y), tk[0], font=cfont, fill=(0, 0, 0, 220))
    wide = shadow.filter(ImageFilter.GaussianBlur(16))
    shadow = shadow.filter(ImageFilter.GaussianBlur(4))
    Image.alpha_composite(Image.alpha_composite(Image.alpha_composite(wide, wide), shadow), top).save(path)


caps = []  # (from, to, png, words so far)
for ci, (end_t, chunk) in enumerate(CHUNKS):
    toks = tokens(chunk)
    pos = layout(toks)
    blocks = {k: bleep_block(*pos[k]) for k, tk in enumerate(toks) if tk[0] is None}
    times = [tk[1] for tk in toks]
    for k in range(1, len(toks) + 1):
        if k < len(toks) and toks[k][1] == times[k - 1]:
            continue
        a, b = times[k - 1], times[k] if k < len(toks) else end_t
        rel = f"{cdir}/captions/c{ci:02d}-{k:02d}.png"
        os.makedirs(os.path.dirname(ab(rel)), exist_ok=True)
        render(toks, pos, k, blocks, ab(rel))
        words = " ".join(f"[{tk[3].lower()}]" if tk[0] is None else tk[0] for tk in toks[:k]).replace(" .", ".")
        caps.append((a, b, rel, words))
# ---- the picture: A (0 to 13 s) and C (13 to 31 s), cut on the dialogue beats so the board reads like the call
bleep = lambda w: "[bleep]" + w[w.index("]") + 1:] if w.startswith("[") else w
beats = sorted(set([0.0, 13.0] + [c[1][0][1] for c in CHUNKS[1:] if abs(c[1][0][1] - 13.0) > 0.3] + [T_TEXT, END]))
labels = {0.0: "911, what's your emergency?", 13.0: "Gets it all [bleep]", T_TEXT: "Get a Sunday kit. Get a jealous neighbour."}
for end_t, ws in CHUNKS:
    labels.setdefault(ws[0][1], " ".join(bleep(w) for w, _ in ws).capitalize().replace("[Bleep]", "[bleep]"))
nodes.append({"id": sec, "type": "section", "page": "ourfilms", "x": 3300, "y": 0, "w": 1500, "h": 1800, "title": TITLE})
nodes.append({"id": whole, "type": "video", "page": "ourfilms", "in": sec, "x": 3340, "y": 40, "w": 16, "h": 28, "src": film, "whole": True,
              "caption": "What it is\nThe Sunday Garage 911 ad: a neighbour calls the emergency line on a man washing his car, every Sunday, two hours. It's just... so shiny.\nGet a Sunday kit. Get a jealous neighbour.\n31 s, 9:16, v13."})
clips, pic = [], []
for n, (a, b) in enumerate(zip(beats, beats[1:]), 1):
    srcv, frm = (A, a) if a < 13 else (C, a - 13)
    c = {"id": cid(), "track": "pic", "kind": "video", "film": srcv, "src": srcv, "in": round(frm, 4), "dur": round(b - a, 4), "start": round(a, 4), "name": labels.get(a, f"Shot {n}")[:40]}
    clips.append(c)
    pic.append(c)
    img = frame(ab(srcv), frm + min(0.3, (b - a) / 2), f"{cdir}/{n}.jpg")
    nodes.append(card(slug, n, sec, img, {"film": srcv, "start": round(frm, 4), "seconds": round(b - a, 4), "at": round(a, 4)}, labels.get(a, ""), w=180, at=(3300, 0), cols=7))
under = under_of(pic)
for a, b, rel, words in caps:
    clips.append({"id": cid(), "track": "cap", "kind": "still", "film": rel, "src": rel, "in": 0, "start": round(a, 4), "dur": round(b - a, 4), "name": words[-40:], "attach": under(a)})
# the end line (assemble3.py end_png): Chakra Petch 700, 88 % of the width, letters -0.045 apart, lines 0.9 apart
f100 = ImageFont.truetype(f"{CALL}/animatic/chakra-petch-700.woff2", 100)
ENDL = ["GET A SUNDAY KIT.", "GET A JEALOUS NEIGHBOUR."]
lw = lambda s, f, z: sum(dr0.textlength(c, font=f) for c in s) + -0.045 * z * (len(s) - 1)
z = int(100 * 0.88 * W_ / max(lw(s, f100, 100) for s in ENDL))
clips.append(text_clip("txt", T_TEXT, END - T_TEXT, "Get a Sunday kit.", {"value": "\n".join(ENDL), "size": round(z / H_ * 100, 4), "x": 0.5, "y": 0.39, "weight": 700, "font": CH700, "track": -0.045, "lead": 0.9, "color": "#ffffff"},
                       under(T_TEXT), fadeIn=0.8))
SOUND = [  # (lane, file, name, gain, start, in, dur, extra)
    ("s-nb", "neighbour", "Neighbour", 1.0, 0, 0, END, {}),
    ("s-dp", "dispatcher", "Dispatcher", 1.0, 0, 0, END, {}),
    ("s-dl", "tail", "Dispatcher, dead line", 1.0, 0, 0, END, {}),
    ("s-bl", "bleeps", "Bleeps", 1.0, 0, 0, END, {}),
    ("s-di", "dial-in", "Dial-in", 1.0, 0, 0, END, {}),
    ("s-hs", "hiss", "Line hiss", 1.0, 0, 0, END, {}),
    ("s-spr", "springs", "Suspension creaks", 0.78, 0, 0, END, {}),
    ("s-tow", "towel", "Towel strokes", towel_gain, 0, 0, END, {}),
    ("s-ev", "evening", "Evening", g_ev, 0, 0, END, {}),
    ("s-sp", "sprinklers", "Sprinklers", g_sp, 0, 0, END, {}),
    ("s-mus", "music", "Soul Groover (temp)", mus * 10 ** (-8 / 20), 0.0, 0.0, 23.41, {"fadeIn": 0.8}),
    ("s-mus", "music", "Soul Groover, chant", mus * 10 ** (-4 / 20), 23.41, 23.41, END - 23.41, {"fadeOut": 0.9}),
]
for tr, key, nm, g, st0, inn, dur, kw in SOUND:
    clips.append(audio_clip(tr, film, SND[key], nm, g, st0, dur, under(st0), inn, **kw))
LANES = [("s-nb", "Neighbour"), ("s-dp", "Dispatcher"), ("s-dl", "Dead line"), ("s-bl", "Bleeps"), ("s-di", "Dial-in"), ("s-hs", "Line hiss"), ("s-spr", "Creaks"), ("s-tow", "Towel"), ("s-ev", "Evening"), ("s-sp", "Sprinklers"), ("s-mus", "Music")]
tracks = [{"id": "txt", "kind": "video", "name": "End line"}, {"id": "cap", "kind": "video", "name": "Captions"}, {"id": "pic", "kind": "video", "name": "Picture"}] + [
    {"id": i, "kind": "audio", "name": nm, "stem": "mix"} for i, nm in LANES]
edit_file(whole, film, END, clips, tracks, "The Call, v13")

# ====================================================================================================================
# Tunnelvision: the glasses film, v25 (glasses-3d/video-ref/preview_v25_bed_atmos_no_glitch.mp4). The picture is the
# 3D render with its lab labels drawn in (Film v16, picture.mp4), cut here on the film's own stage markers; the sound is
# Marco's mix from the sound timeline artifact (db mix/current, saved 2026-12-11 12:55): every sound on its own lane.
# ====================================================================================================================
TITLE = "TUNNELVISION · GLASSES FILM"
slug = "tunnelvision-glasses"
sec, whole = ids(TITLE, "glasses")
GV = "/Users/marcomargittai/Tunnelvision/glasses-3d/video-ref"
gdir = f"{FILMS}/{slug}"
film = put(f"{GV}/preview_v25_bed_atmos_no_glitch.mp4", f"{FILMS}/{slug}-v25.mp4")
P = put(f"{GV}/sound-editor/picture.mp4", f"{gdir}/sources/picture-v16.mp4")
ARR = json.load(open(f"{REPO}/scripts/glasses-v25-mix.json"))
END = ARR["length"]
marks = sorted(ARR["markers"].items(), key=lambda kv: kv[1])
nodes.append({"id": sec, "type": "section", "page": "ourfilms", "x": 4900, "y": 0, "w": 1300, "h": 900, "title": TITLE})
nodes.append({"id": whole, "type": "video", "page": "ourfilms", "in": sec, "x": 4940, "y": 40, "w": 16, "h": 28, "src": film, "whole": True,
              "caption": "What it is\nThe Tunnelvision glasses film, v25: the glow scan over the frame, the melt, the dive into the lens, the logo rams in. The bed and the air under it, no glitches.\n8.8 s, 9:16."})
clips, pic = [], []
for n, ((nm, a), nxt) in enumerate(zip(marks, [m[1] for m in marks[1:]] + [END]), 1):
    c = {"id": cid(), "track": "pic", "kind": "video", "film": P, "src": P, "in": round(a, 4), "dur": round(nxt - a, 4), "start": round(a, 4), "name": nm}
    clips.append(c)
    pic.append(c)
    img = frame(ab(P), a + min(0.3, (nxt - a) / 2), f"{gdir}/{n}.jpg")
    nodes.append(card(slug, n, sec, img, {"film": P, "start": round(a, 4), "seconds": round(nxt - a, 4), "at": round(a, 4)}, nm, w=160, at=(4900, 0), cols=6))
under = under_of(pic)
tracks = [{"id": "pic", "kind": "video", "name": "Picture (render v16)"}]
for t in ARR["tracks"]:
    if t.get("kind") != "audio":
        continue
    tracks.append({"id": f"g-{t['id']}", "kind": "audio", "name": t["name"], "stem": "mix"})
for c in ARR["clips"]:
    if c.get("kind", "audio") != "audio" or c.get("mute"):
        continue
    src = put(f"{GV}/sound-editor/{c['file']}", f"{gdir}/sound/{os.path.basename(c['file'])}")
    kw = {k: c[k] for k in ("fadeIn", "fadeOut") if c.get(k)}
    clips.append(audio_clip(f"g-{c['track']}", film, src, c["name"], c.get("gain", 1.0), c["start"], c["dur"], under(c["start"]), c.get("trimIn") or 0.0, **kw))
edit_file(whole, film, END, clips, tracks, "The glasses film, v25", glue=True)

# ---------- onto the board: a page of their own ----------
board["nodes"] = [n for n in board["nodes"] if n.get("page") != "ourfilms"]
if not any(p["id"] == "ourfilms" for p in board.get("pages", [])):
    board.setdefault("pages", []).insert(0, {"id": "ourfilms", "name": "Our films"})
board["nodes"] += nodes
with open(bp + ".tmp", "w") as f:
    json.dump(board, f, indent=2)
os.replace(bp + ".tmp", bp)
print("added", len(nodes), "nodes")
