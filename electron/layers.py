"""
Shutta: a film's sound, in layers.

  python layers.py <film> <out dir>

1. Demucs splits the sound into the voice and everything else (music and effects), saved as voice.m4a and rest.m4a.
2. PANNs (a sound tagger trained on AudioSet's 527 named sounds) listens to "everything else" every 10 ms and
   names what it hears: each sound that clearly stands out becomes a clip with a name, a start and a length,
   sorted into music (instruments, styles) or effects (everything that is not music or speech).
3. Loudness every 0.1 s per layer, 0 (silent) to 100 (loud), the same scale as the mix.

Prints one JSON object. Runs in the app's own Python (audio-env), on the CPU.
"""

import json
import os
import subprocess
import sys

import numpy as np
import torch

film, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
SR = 44100


def load(path, sr):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vn", "-ac", "2", "-ar", str(sr), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).T.copy()


def envelope(wave, sr):
    mono = wave.mean(axis=0) if wave.ndim == 2 else wave
    hop = sr // 10
    n = len(mono) // hop
    rms = np.sqrt(np.mean(mono[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    db = 20 * np.log10(rms)
    return [int(max(0, min(100, (d + 60) / 60 * 100))) for d in db]


def save(wave, sr, path):
    pcm = np.clip(wave.T, -1, 1).astype(np.float32).tobytes()
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", "2", "-i", "-", "-c:a", "aac", "-b:a", "160k", path], input=pcm, check=True)


# 1. Voice and the rest.
from demucs.apply import apply_model
from demucs.pretrained import get_model

model = get_model("htdemucs")
model.eval()
mix = load(film, model.samplerate)
ref = mix.mean(0)
with torch.no_grad():
    t = torch.from_numpy(mix)
    sources = apply_model(model, ((t - ref.mean()) / (ref.std() + 1e-8))[None], device="cpu", split=True, overlap=0.25, progress=False)[0]
    sources = sources * (ref.std() + 1e-8) + ref.mean()
names = model.sources  # drums, bass, other, vocals
voice = sources[names.index("vocals")].numpy()
rest = sum(sources[i] for i, n in enumerate(names) if n != "vocals").numpy()
save(voice, model.samplerate, os.path.join(out, "voice.m4a"))
save(rest, model.samplerate, os.path.join(out, "rest.m4a"))

# The four stems, kept for sound-study.py (mono, 22.05 kHz), so the film is split only once.
try:
    import wave

    os.makedirs(os.path.join(out, "stems"), exist_ok=True)
    for i, name in enumerate(names):
        mono = sources[i].numpy().mean(axis=0)
        n = int(len(mono) * 22050 / model.samplerate)
        pcm = np.interp(np.arange(n) * model.samplerate / 22050, np.arange(len(mono)), mono)
        w = wave.open(os.path.join(out, "stems", name + ".wav"), "wb")
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(22050)
        w.writeframes((np.clip(pcm, -1, 1) * 32767).astype(np.int16).tobytes())
        w.close()
except Exception as err:  # the study splits the film itself when these are missing
    print(f"layers: stems not kept: {err}", file=sys.stderr)


def no_names(why):
    """Without the tagger (its label list or its model missing), the layers still come back, with nothing named."""
    print(f"layers: {why}, so no sound is named", file=sys.stderr)
    print(
        json.dumps(
            {
                "voice": {"src": os.path.join(out, "voice.m4a"), "env": envelope(voice, model.samplerate)},
                "rest": {"src": os.path.join(out, "rest.m4a"), "env": envelope(rest, model.samplerate)},
                "music": [],
                "effects": [],
            }
        )
    )
    sys.exit(0)


# 2. Name the sounds in the rest.
# panns_inference reads its label list from ~/panns_data/class_labels_indices.csv the moment it is imported, and runs
# wget to download it when it is missing (there is no wget on this Mac). Copy it from a copy that is here instead.
home_csv = os.path.join(os.path.expanduser("~"), "panns_data", "class_labels_indices.csv")
if not (os.path.isfile(home_csv) and os.path.getsize(home_csv) > 1000):
    candidates = [
        # <userData>/audio-env/bin/python -> <userData>/audio-models (the app's own copy)
        os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(sys.executable))), "audio-models", "panns_data", "class_labels_indices.csv"),
        os.path.join(os.environ.get("FILM_BOARD_USER_HOME", os.path.expanduser("~")), "Library", "Application Support", "Film Board", "audio-models", "panns_data", "class_labels_indices.csv"),
    ]
    found = next((c for c in candidates if os.path.isfile(c) and os.path.getsize(c) > 1000), None)
    if not found:
        no_names("the sound tagger's label list is missing")
    import shutil

    os.makedirs(os.path.dirname(home_csv), exist_ok=True)
    shutil.copyfile(found, home_csv)
CHECKPOINT = os.path.join(os.path.expanduser("~"), "panns_data", "Cnn14_DecisionLevelMax.pth")
if not (os.path.isfile(CHECKPOINT) and os.path.getsize(CHECKPOINT) > 3e8):
    no_names("the sound tagger's model is missing")  # panns would try to download it
from panns_inference import SoundEventDetection
from panns_inference import labels as LABELS

sed = SoundEventDetection(checkpoint_path=CHECKPOINT, device="cpu")
mono32 = load(os.path.join(out, "rest.m4a"), 32000).mean(axis=0)
frames = sed.inference(mono32[None, :])[0]  # (frames, 527), 100 per second
fps = 100.0

MUSIC = ("music", "musical", "instrument", "guitar", "piano", "keyboard", "organ", "synth", "drum", "percussion", "cymbal", "hi-hat", "snare", "bass", "orchestra", "string", "violin", "fiddle", "cello", "double bass", "harp", "brass", "trumpet", "trombone", "horn", "saxophone", "flute", "clarinet", "choir", "chant", "singing", "song", "beat", "techno", "electronic", "dubstep", "house", "trance", "ambient", "hip hop", "pop", "rock", "jazz", "classical", "soundtrack", "theme", "lullaby", "jingle", "timpani", "marimba", "vibraphone", "glockenspiel", "bell", "rhythm", "tabla", "scratching")
VOICE = ("speech", "speaking", "conversation", "narration", "monologue", "babbling", "whispering", "talk")
SKIP = ("silence", "inside, small room", "inside, large room", "outside, urban", "outside, rural", "white noise", "pink noise", "static", "hum", "noise")


def kind(label):
    low = label.lower()
    if any(w in low for w in VOICE):
        return "voice"
    if any(w in low for w in SKIP):
        return None
    if any(w in low for w in MUSIC):
        return "music"
    return "effect"


LABEL_KIND = [kind(l) for l in LABELS]
MUSIC_IDX = [i for i, k in enumerate(LABEL_KIND) if k == "music" and LABELS[i] != "Music"]
EFFECT_IDX = [i for i, k in enumerate(LABEL_KIND) if k == "effect"]


def spans(on, min_len):
    out, start = [], None
    for f in range(len(on) + 1):
        if f < len(on) and on[f]:
            start = f if start is None else start
        elif start is not None:
            if (f - start) / fps >= min_len:
                out.append((start, f))
            start = None
    return out


# Music: its parts (instruments, styles) wherever the tagger leans clearly towards them, merged when close.
music = []
for i in MUSIC_IDX:
    p = frames[:, i]
    for a, b in spans(p > 0.08, 0.5):
        music.append({"t": round(a / fps, 2), "d": round((b - a) / fps, 2), "label": LABELS[i], "kind": "music", "score": round(float(p[a:b].max()), 2)})
music.sort(key=lambda e: (e["label"], e["t"]))
merged = []
for e in music:
    last = merged[-1] if merged else None
    if last and last["label"] == e["label"] and e["t"] - (last["t"] + last["d"]) < 1.0:
        last["d"] = round(e["t"] + e["d"] - last["t"], 2)
        last["score"] = max(last["score"], e["score"])
    else:
        merged.append(dict(e))
music = sorted(merged, key=lambda e: e["t"])
if not music and frames[:, LABELS.index("Music")].max() > 0.2:
    music = [{"t": 0.0, "d": round(len(frames) / fps, 2), "label": "Music", "kind": "music", "score": round(float(frames[:, LABELS.index("Music")].max()), 2)}]

# Effects: every sudden rise in the music-and-effects layer (a hit, a whoosh, a boom), named by what the tagger
# hears most in it; music under a film is loud, so effects are found by how they stand out, not by a fixed level.
hop = 32000 // 100
level = 20 * np.log10(np.sqrt(np.mean(mono32[: len(mono32) // hop * hop].reshape(-1, hop) ** 2, axis=1)) + 1e-9)
effects = []
last_end = -1.0
for f in range(30, len(level)):
    before = np.median(level[f - 30 : f - 3])
    if level[f] - before < 7 or level[f] < -45 or f / fps < last_end + 0.2:
        continue
    if level[f] < level[f - 1] + 1.5 and level[f - 1] - before >= 7:
        continue  # already rising
    end = f
    while end < min(len(level), f + 250) and level[end] > before + 3:
        end += 1
    a, b = f, max(end, f + 8)
    window = frames[a : min(b, len(frames))]
    if not len(window):
        continue
    means = window[:, EFFECT_IDX].mean(axis=0)
    best = int(np.argmax(means))
    label = LABELS[EFFECT_IDX[best]] if means[best] > 0.02 else "Hit"
    effects.append({"t": round(a / fps, 2), "d": round((b - a) / fps, 2), "label": label, "kind": "effect", "score": round(float(min(1.0, 0.4 + means[best] * 4)), 2)})
    last_end = b / fps

# Longer named effects the tagger is surer of (a rumble under a shot, a crowd), when they are not already a hit.
for i in EFFECT_IDX:
    p = frames[:, i]
    for a, b in spans(p > 0.1, 0.3):
        t = a / fps
        if any(abs(e["t"] - t) < 0.3 and e["label"] == LABELS[i] for e in effects):
            continue
        effects.append({"t": round(t, 2), "d": round((b - a) / fps, 2), "label": LABELS[i], "kind": "effect", "score": round(float(p[a:b].max()), 2)})
effects.sort(key=lambda e: e["t"])
for e in effects + music:
    e["label"] = e["label"].split(",")[0].strip()
kept = effects

print(
    json.dumps(
        {
            "voice": {"src": os.path.join(out, "voice.m4a"), "env": envelope(voice, model.samplerate)},
            "rest": {"src": os.path.join(out, "rest.m4a"), "env": envelope(rest, model.samplerate)},
            "music": sorted(music, key=lambda e: e["t"]),
            "effects": sorted(kept, key=lambda e: e["t"]),
        }
    )
)
