"""Add one version of the Tunnelvision glasses film to a board's "Our films" page, without touching anything else on it.

Each version gets a section of its own: the finished film hidden as its whole, a card per stage (cut on the film's own
markers) and a Studio edit with the picture and every sound clip of that version's arrangement (scripts/glasses-<v>-mix.json,
the sound editor's arrangement JSON) on its own lane, at the gains, starts and trims set there, with the cut's glue set
to how that version was mastered (so Shutta plays and exports what the final mix sounds like).

Usage, with Shutta closed (or on test data), or with Shutta open: add --api at the end:
  "$HOME/Library/Application Support/Film Board/audio-env/bin/python" -I add-glasses.py <data folder> <board> <version>
Versions: see VERSIONS. Run again, it replaces its own section and edit in place. (v26 was added by add-glasses-v26.py.)"""
import json, os, shutil, subprocess, sys, time, uuid

import numpy as np
import soundfile as sf
from PIL import Image

DATA, BOARD, V = sys.argv[1], sys.argv[2], sys.argv[3]
VERSIONS = {
    # v28: UNVRS / SLAPS direction, no beat: ambience, tech and text sounds. Master: render curve +2.9 dB into a limiter at 0.85.
    "v28": {"film": "preview_v28_unvrs_reviewed.mp4", "picture": "picture-v26.mp4", "final": "sound_v28_unvrs_reviewed.wav",
            "glue": {"gain": 2.9, "ceiling": 0.85, "knee": 0.5},
            "about": "The Tunnelvision glasses film, v28, in the UNVRS / SLAPS direction: no beat. Ambience, the scanner and lens mechanics, and the label text typing on, then the logo rams in.\n9.8 s, 9:16."},
    # v31: the Hookline Drive song (logo ending) in layers, a scramble sound on every text, quieter details, an echo after the logo.
    "v31": {"film": "preview_v31_quieter_details.mp4", "picture": "picture-v29.mp4", "final": "sound_v31_quieter_details.wav",
            "glue": {"gain": 2.9, "ceiling": 0.85, "knee": 0.5},
            "about": "The Tunnelvision glasses film, v31. The Hookline Drive song in layers under the sound: a downbeat on the ram-in, it drops out on the charge and its own final hit lands on the logo. The labels scramble in, each with its own scramble sound. After the logo lands big, everything stops and only a faint echo rings on.\n9.8 s, 9:16."},
    # v32: v31 with a real ending: the logo bang rings out slowly to the end, a louder echo, the white frame fades to black.
    "v32": {"film": "preview_v32_ring_out.mp4", "picture": "picture-v32.mp4", "final": "sound_v32_ring_out.wav",
            "glue": {"gain": 2.9, "ceiling": 0.85, "knee": 0.5},
            "about": "The Tunnelvision glasses film, v32. The Hookline Drive song in layers under the sound, a scramble sound on every text, and the logo bang ringing out slowly while the white frame fades to black.\n9.8 s, 9:16."},
    # v33: v32 with clean logo frames (no broken frames on blue, no turned pop after the flash), a hit at the white flash, longer white hold.
    "v33": {"film": "preview_v33_clean_logo.mp4", "picture": "picture-v33.mp4", "final": "sound_v33_clean_logo.wav",
            "glue": {"gain": 2.9, "ceiling": 0.85, "knee": 0.5},
            "about": "The Tunnelvision glasses film, v33. Clean logo frames, the sound drops at the white flash, and the logo bang rings out quietly while the white fades to black.\n9.8 s, 9:16."},
}
CFG = VERSIONS[V]
# --api: Shutta is open. Read and save the board and the edit through its local API (the board save carries the version
# it was read at, so a change made in the open window meanwhile is never overwritten). Media still goes straight to DATA.
API = "--api" in sys.argv
import urllib.request
def api_get(rel):
    with urllib.request.urlopen(f"http://127.0.0.1:3126/api/file?path={rel}") as r:
        return json.load(r), r.headers.get("X-Board-Version")
def api_put(rel, value, version=None):
    h = {"content-type": "application/json", "x-film-board": "1", **({"x-board-version": version} if version else {})}
    req = urllib.request.Request(f"http://127.0.0.1:3126/api/file?path={rel}", data=json.dumps(value).encode(), headers=h, method="PUT")
    with urllib.request.urlopen(req) as r:
        return json.load(r)
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GV = "/Users/marcomargittai/Tunnelvision/glasses-3d/video-ref"
SE = f"{GV}/sound-editor"
TITLE = f"TUNNELVISION · GLASSES FILM {V.upper()}"
slug = f"tunnelvision-glasses-{V}"
FILMS = f"media/{BOARD}/films"
gdir = f"{FILMS}/{slug}"
cid = lambda: uuid.uuid4().hex[:10]
ab = lambda rel: os.path.join(DATA, rel)

bp = os.path.join(DATA, "boards", f"{BOARD}.json")
board, BV = api_get(f"boards/{BOARD}.json") if API else (json.load(open(bp)), None)


def put(src, rel):
    os.makedirs(os.path.dirname(ab(rel)), exist_ok=True)
    if not os.path.exists(ab(rel)) or os.path.getsize(ab(rel)) != os.path.getsize(src):
        shutil.copy2(src, ab(rel))
    return rel


def frame(film_abs, t, rel):
    os.makedirs(os.path.dirname(ab(rel)), exist_ok=True)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{t:.3f}", "-i", film_abs, "-frames:v", "1", "-vf", "scale='min(1080,iw)':-2", "-q:v", "3", ab(rel)], check=True)
    return rel


ARR = json.load(open(f"{REPO}/scripts/glasses-{V}-mix.json"))
END = ARR["length"]
marks = sorted(ARR["markers"].items(), key=lambda kv: kv[1])

# --- check: the clips at their gains add up to the final mix (so the Studio plays what Marco heard) ---
SR = ARR.get("sr", 48000)
n = int(round(END * SR))
mix = np.zeros((n, 2), np.float32)
for c in ARR["clips"]:
    if c.get("kind") == "video" or c.get("mute"):
        continue
    y, sr = sf.read(f"{SE}/{c['file']}", dtype="float32", always_2d=True)
    assert sr == SR, (c["file"], sr)
    y = y if y.shape[1] == 2 else np.repeat(y[:, :1], 2, 1)
    a = int(round((c.get("trimIn") or 0) * SR))
    seg = y[a:a + int(round(c["dur"] * SR))] * c.get("gain", 1.0)
    s = int(round(c["start"] * SR))
    seg = seg[: max(0, n - s)]
    mix[s:s + len(seg)] += seg
ref, sr = sf.read(f"{GV}/{CFG['final']}", dtype="float32", always_2d=True)
ref = ref if ref.shape[1] == 2 else np.repeat(ref, 2, 1)
m = min(len(ref), n)
rms = lambda x: float(np.sqrt(np.mean(x ** 2)) + 1e-12)
# the final mix through this version's glue (the same curve as glueAt in src/studio/model.ts), about 3 ms late
G = CFG["glue"]
y = np.tanh(mix.mean(1)) / np.tanh(1.2) * 0.89 * 10 ** (G["gain"] / 20)
k = G.get("knee", 0.5) * G["ceiling"]
glued = np.sign(y) * np.where(np.abs(y) < k, np.abs(y), k + (G["ceiling"] - k) * np.tanh((np.abs(y) - k) / (G["ceiling"] - k)))
left = min(rms(np.roll(glued, L)[:m] - ref[:m].mean(1)) for L in range(0, 481, 24)) / rms(ref[:m].mean(1))
print(f"clips (with the glue) vs final mix: {left * 100:.1f}% left over")

# --- ids: reuse this film's section and whole if it is already there ---
oldsec = next((x for x in board["nodes"] if x.get("type") == "section" and x.get("title") == TITLE), None)
sec = oldsec["id"] if oldsec else f"section-glasses{V[1:]}-{uuid.uuid4().hex[:6]}"
whole = next((x["id"] for x in board["nodes"] if x.get("in") == sec and x.get("whole")), None) or f"film-{uuid.uuid4().hex[:8]}"
board["nodes"] = [x for x in board["nodes"] if x.get("in") != sec and x["id"] != sec]

# --- where: to the right of everything on the page (or where it was) ---
page = [x for x in board["nodes"] if x.get("page") == "ourfilms" and not x.get("in")]
# next to the version before it (the newest glasses section), else right of everything on the page
prev = max((x for x in page if x.get("type") == "section" and x.get("title", "").startswith("TUNNELVISION · GLASSES FILM V")), key=lambda x: x["title"], default=None)
X = oldsec["x"] if oldsec else (prev["x"] + prev["w"] + 200 if prev else max([x["x"] + x["w"] for x in page] or [0]) + 200)
Y = oldsec["y"] if oldsec else (prev["y"] if prev else 0)

film = put(f"{GV}/{CFG['film']}", f"{FILMS}/{slug}.mp4")
P = put(f"{SE}/{CFG['picture']}", f"{gdir}/sources/{CFG['picture']}")

nodes = [{"id": sec, "type": "section", "page": "ourfilms", "x": X, "y": Y, "w": 1300, "h": 900, "title": TITLE},
         {"id": whole, "type": "video", "page": "ourfilms", "in": sec, "x": X + 40, "y": Y + 40, "w": 16, "h": 28, "src": film, "whole": True,
          "caption": "What it is\n" + CFG["about"]}]
clips, pic = [], []
for i, ((nm, a), nxt) in enumerate(zip(marks, [mk[1] for mk in marks[1:]] + [END]), 1):
    c = {"id": cid(), "track": "pic", "kind": "video", "film": P, "src": P, "in": round(a, 4), "dur": round(nxt - a, 4), "start": round(a, 4), "name": nm}
    clips.append(c)
    pic.append(c)
    img = frame(ab(P), a + min(0.3, (nxt - a) / 2), f"{gdir}/{i}.jpg")
    with Image.open(ab(img)) as im:
        iw, ih = im.size
    w = 160
    r, k = divmod(i - 1, 6)
    nodes.append({"id": f"{slug}-shot-{i}", "type": "image", "page": "ourfilms", "in": sec, "x": X + 40 + k * (w + 24), "y": Y + 60 + r * (round(w * ih / iw) + 64), "w": w, "h": round(w * ih / iw), "src": img,
                  "caption": f"Shot {i} · {int(a // 60)}:{a % 60:04.1f}\n{nm}", "shot": {"film": P, "start": round(a, 4), "seconds": round(nxt - a, 4), "at": round(a, 4)}})
under = lambda t: next((c["id"] for c in pic if c["start"] <= t + 1e-4 < c["start"] + c["dur"]), pic[-1]["id"])

tracks = [{"id": "pic", "kind": "video", "name": "Picture"}]
for t in ARR["tracks"]:
    if t.get("kind") == "audio":
        tracks.append({"id": f"g-{t['id']}", "kind": "audio", "name": t["name"], **({"gain": t["gain"]} if t.get("gain", 1) != 1 else {})})
for c in ARR["clips"]:
    if c.get("kind") == "video" or c.get("mute"):
        continue
    src = put(f"{SE}/{c['file']}", f"{gdir}/sound/{os.path.basename(c['file'])}")
    kw = {k: c[k] for k in ("fadeIn", "fadeOut", "fadeInShape", "fadeOutShape") if c.get(k)}
    clips.append({"id": cid(), "track": f"g-{c['track']}", "kind": "audio", "film": film, "src": src, "in": round(c.get("trimIn") or 0.0, 4), "dur": round(c["dur"], 4),
                  "start": round(c["start"], 4), "name": c["name"], "gain": round(c.get("gain", 1.0), 5), "attach": under(c["start"]), **kw})
# lanes with no clip are left out
used = {c["track"] for c in clips}
tracks = [t for t in tracks if t["kind"] == "video" or t["id"] in used]

e = {"version": 1, "film": film, "length": round(END, 4), "glue": CFG["glue"], "tracks": tracks, "clips": clips, "main": "pic", "touched": True,
     "history": [{"at": int(time.time() * 1000), "by": "you", "label": f"The glasses film, {V}"}]}
board["nodes"] += nodes
ep = os.path.join(DATA, "studio", BOARD, f"{whole}.json")
if API:
    api_put(f"studio/{BOARD}/{whole}.json", e)
    api_put(f"boards/{BOARD}.json", board, BV)        # 409 if the board changed since it was read: run again
else:
    os.makedirs(os.path.dirname(ep), exist_ok=True)
    with open(ep + ".tmp", "w") as f:
        json.dump(e, f, indent=2)
    os.replace(ep + ".tmp", ep)
    with open(bp + ".tmp", "w") as f:
        json.dump(board, f, indent=2)
    os.replace(bp + ".tmp", bp)
print(f"added {len(nodes)} nodes at x {X}; edit {whole}: {len(clips) - len(pic)} sound clips on {len(tracks) - 1} lanes")
