"""
Shutta: a film's sound design, measured, and how the sound answers the picture.

  python sound-study.py <film> <out dir> <cut starts, comma separated>

1. Stems: htdemucs splits the sound into drums, bass, other and vocals. They are cached as <out>/stems/<stem>.wav
   (mono, 22.05 kHz; layers.py writes the same files when it runs first), so a film is only split once.
2. The sound design (the method of the Tunnelvision sound study): energy share per stem, the loudness arc in tenths,
   dynamic range, hits (sharp rises in the mix) and how many land on cuts, how much music runs under, tempo from the
   drum stem, key, quiet dips and what follows them, risers, the ending, band balance.
3. Picture and sound: every frame is compared with the one before. Visual events are the cuts, flashes (a sudden
   jump in brightness) and punches (a sudden zoom, or a jump in how much of the frame the subject or graphics fill).
   For each one: what the sound does within 100 ms (a hit or not, how many dB it rises, which stem carries it).
4. Per shot: the hit at its cut, its stem mix, its level against the film's loudest moment, the events inside it.

Prints one JSON object (and writes it to <out>/study.json). Runs in the app's own Python (audio-env), on the CPU.
"""

import json
import os
import re
import subprocess
import sys
import wave

import numpy as np
from scipy.signal import butter, sosfilt

film, out = sys.argv[1], sys.argv[2]
starts = sorted({round(float(x), 3) for x in (sys.argv[3] if len(sys.argv) > 3 else "0").split(",") if x.strip()})
os.makedirs(os.path.join(out, "stems"), exist_ok=True)

SR = 22050
HOP = int(0.05 * SR)  # the study's grid: 50 ms
STEMS = ("drums", "bass", "other", "vocals")
NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
MAJ = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MIN = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
WINDOW = 0.1  # a sound answers a picture event when it lands within this many seconds of it


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def decode(path, sr, channels=1):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vn", "-ac", str(channels), "-ar", str(sr), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32)
    return x.reshape(-1, channels).T.copy() if channels > 1 else x.copy()


def read_wav(p):
    w = wave.open(p)
    x = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    if w.getnchannels() > 1:
        x = x.reshape(-1, w.getnchannels()).mean(1)
    sr = w.getframerate()
    w.close()
    if sr == SR:
        return x
    n = int(len(x) * SR / sr)
    return np.interp(np.arange(n) * sr / SR, np.arange(len(x)), x).astype(np.float32)


def write_wav(p, x):
    w = wave.open(p, "wb")
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
    w.close()


# 1. Stems, split once per film.
paths = {k: os.path.join(out, "stems", k + ".wav") for k in STEMS}
if not all(os.path.exists(p) for p in paths.values()):
    log("splitting the stems")
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    model = get_model("htdemucs")
    model.eval()
    mix2 = decode(film, model.samplerate, 2)
    ref = mix2.mean(0)
    with torch.no_grad():
        src = apply_model(model, ((torch.from_numpy(mix2) - ref.mean()) / (ref.std() + 1e-8))[None], device="cpu", split=True, overlap=0.25, progress=False)[0]
    src = (src * (ref.std() + 1e-8) + ref.mean()).numpy()
    for i, name in enumerate(model.sources):
        mono = src[i].mean(0)
        n = int(len(mono) * SR / model.samplerate)
        write_wav(paths[name], np.interp(np.arange(n) * model.samplerate / SR, np.arange(len(mono)), mono))
st = {k: read_wav(p) for k, p in paths.items()}
st["mix"] = decode(film, SR)
L = min(len(v) for v in st.values())
st = {k: v[:L] for k, v in st.items()}
dur = L / SR


def env_db(x, hop):
    n = len(x) // hop
    return 20 * np.log10(np.sqrt((x[: n * hop].reshape(n, hop) ** 2).mean(1)) + 1e-7)


def band(x, lo, hi):
    return sosfilt(butter(4, [lo, hi], "band", fs=SR, output="sos"), x)


# 2. The sound design (analyze.py of the sound study, per film).
E = {k: env_db(v, HOP) for k, v in st.items()}
mix = E["mix"]
t = np.arange(len(mix)) * 0.05
peak = float(np.percentile(mix, 99))
tot = {k: float(np.mean(st[k] ** 2)) for k in STEMS}
s = sum(tot.values()) or 1e-12
share = {k: round(100 * v / s) for k, v in tot.items()}
tenths = [float(np.mean(10 ** (mix[int(i * len(mix) / 10) : max(int(i * len(mix) / 10) + 1, int((i + 1) * len(mix) / 10))] / 10))) for i in range(10)]
arc = [round(10 * np.log10(v / max(tenths)), 1) for v in tenths]
rise = np.r_[np.zeros(2), mix[2:] - mix[:-2]]
hits = [float(t[i]) for i in range(2, len(mix) - 1) if rise[i] >= 6 and rise[i] >= rise[i - 1] and rise[i] >= rise[i + 1] and mix[i] > peak - 30]
hits = [h for k, h in enumerate(hits) if k == 0 or h - hits[k - 1] > 0.15]
cuts = [c for c in starts if c > 0.2]
music = 10 * np.log10(10 ** (E["bass"] / 10) + 10 ** (E["other"] / 10))
cont = float(np.mean(music > peak - 35))
bpm = None
if share["drums"] >= 8:
    on = np.maximum(0, np.diff(E["drums"]))
    on -= on.mean()
    ac = np.correlate(on, on, "full")[len(on) - 1 :]
    lags = np.arange(len(ac)) * 0.05
    m = (lags > 0.3) & (lags < 1.0)
    if m.any():
        bpm = round(60 / lags[m][np.argmax(ac[m])])
x = st["bass"] + st["other"]
n = 8192
ch = np.zeros(12)
f = np.fft.rfftfreq(n, 1 / SR)
fm = (f > 50) & (f < 2000)
for i in range(0, len(x) - n, n):
    X = np.abs(np.fft.rfft(x[i : i + n] * np.hanning(n)))
    np.add.at(ch, np.round(12 * np.log2(f[fm] / 440) + 69).astype(int) % 12, X[fm] ** 2)
key = (0.0, None)
if ch.sum() > 0:
    key = max(((float(np.corrcoef(np.roll(p, k), ch)[0, 1]), NAMES[k] + (" major" if p is MAJ else " minor")) for p in (MAJ, MIN) for k in range(12)), key=lambda kv: kv[0])
q = mix < peak - 18
dips = []
i = 0
while i < len(q):
    if q[i]:
        j = i
        while j < len(q) and q[j]:
            j += 1
        if (j - i) * 0.05 >= 0.15 and t[i] > 0.3:
            dips.append([round(float(t[i]), 2), round((j - i) * 0.05, 2), round(float(mix[j : j + 6].max() - peak), 1) if j < len(mix) else None])
        i = j
    else:
        i += 1
risers = []
sm = np.convolve(mix, np.ones(5) / 5, "same")
for i in range(0, len(sm) - 16, 4):
    for Ln in (16, 24, 32):
        if i + Ln < len(sm) and sm[i + Ln] - sm[i] >= 8 and np.all(np.diff(sm[i : i + Ln : 4]) > -1.5):
            risers.append([round(float(t[i]), 2), round(Ln * 0.05, 2)])
            break
risers = [r for k, r in enumerate(risers) if k == 0 or r[0] - risers[k - 1][0] > 1.0]
big = [h for h in hits if mix[min(len(mix) - 1, int(round(h / 0.05)))] > peak - 8]
last = big[-1] if big else None
ring = None
if last is not None:
    i0 = int(round(last / 0.05))
    lv = mix[i0 : i0 + 4].max()
    below = mix[i0:] < lv - 20
    ring = round(float(np.argmax(below) * 0.05), 2) if below.any() else None
tail = round(float(mix[-10:].mean() - peak), 1)
end_stem = max(STEMS, key=lambda k: float(np.mean(10 ** (E[k][-40:] / 10))))
bands = {}
for nm, (lo, hi) in {"sub": (25, 60), "low": (60, 150), "lowmid": (150, 500), "mid": (500, 2000), "pres": (2000, 6000), "air": (6000, 10500)}.items():
    bands[nm] = round(10 * np.log10(np.mean(band(st["mix"], lo, hi) ** 2) / (np.mean(st["mix"] ** 2) + 1e-12) + 1e-9), 1)

# 3a. What the sound does at a moment, on the same grid and with the same rise as the hits (dB gained over 100 ms):
# the biggest rise within 100 ms of it, whether that is a hit, and which stem carries it.
RISE = {k: np.r_[np.zeros(2), v[2:] - v[:-2]] for k, v in E.items()}


def answer(te):
    a = max(2, int(round((te - WINDOW) / 0.05)))
    b = min(len(mix), int(round((te + WINDOW) / 0.05)) + 1)
    if b <= a:
        return {"hit": False, "db": 0.0, "stem": None}
    seg = RISE["mix"][a:b]
    j = a + int(np.argmax(seg))
    db = round(max(0.0, float(seg.max())), 1)
    # The stem that carries it: the one rising most there, among the stems loud enough to be heard in the mix.
    best, best_rise = None, 0.0
    for k in STEMS:
        r = float(RISE[k][max(a, j - 1) : min(b, j + 2)].max())
        if E[k][j] > mix[j] - 12 and r > best_rise:
            best, best_rise = k, r
    hit = any(abs(h - te) <= WINDOW + 1e-6 for h in hits)
    return {"hit": hit, "db": db, "stem": ("voice" if best == "vocals" else best) if db >= 2 and best_rise >= 2 else None}


hit_list = []
for h in hits:
    r = answer(h)
    hit_list.append([round(h, 2), r["db"], r["stem"]])

# 3b. Visual events, frame by frame.
W = 128
info = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", film], capture_output=True, check=True).stdout
vs = json.loads(info)["streams"][0]
H = max(2, int(round(vs["height"] * W / vs["width"] / 2)) * 2)
proc = subprocess.run(["ffmpeg", "-hide_banner", "-i", film, "-an", "-vf", f"scale={W}:{H},format=gray,showinfo", "-f", "rawvideo", "-"], capture_output=True, check=True)
raw = np.frombuffer(proc.stdout, np.uint8)
frames = raw[: len(raw) // (W * H) * W * H].reshape(-1, H, W)
times = np.array([float(m) for m in re.findall(r"pts_time:\s*([\d.]+)", proc.stderr.decode("utf8", "replace"))][: len(frames)])
frames = frames[: len(times)]
N = len(frames)
fps = (N - 1) / (times[-1] - times[0]) if N > 1 and times[-1] > times[0] else 25.0
# Per frame: brightness, change from the frame before, how much of it is edges (detail), and how much is "ink"
# (whatever stands out from the frame's border colour: the subject, type, graphics). Kept as bytes, one at a time.
luma, diff, edge, ink = (np.zeros(N) for _ in range(4))
prev = None
for i in range(N):
    fr = frames[i].astype(np.float32)
    luma[i] = fr.mean()
    diff[i] = np.abs(fr - prev).mean() if prev is not None else 0.0
    edge[i] = ((np.abs(np.diff(fr, axis=1))[:-1, :] + np.abs(np.diff(fr, axis=0))[:, :-1]) > 30).mean()
    rim = np.concatenate([fr[:3].ravel(), fr[-3:].ravel(), fr[:, :3].ravel(), fr[:, -3:].ravel()])
    ink[i] = (np.abs(fr - np.median(rim)) > 40).mean()
    prev = fr


def zoomed(img, s):
    """The centre 1/s of a frame, blown up to the whole frame (nearest neighbour)."""
    h, w = img.shape
    ys = (np.arange(h) - h / 2) / s + h / 2
    xs = (np.arange(w) - w / 2) / s + w / 2
    return img[np.clip(ys.astype(int), 0, h - 1)][:, np.clip(xs.astype(int), 0, w - 1)]


def zoom_of(i):
    """How much frame i is a zoom of frame i-1: the scale that explains the change best, if it explains it well."""
    a, b = frames[i - 1].astype(np.float32), frames[i].astype(np.float32)
    plain = float(np.abs(b - a).mean())
    best = (plain, 1.0)
    for sc in (1.06, 1.12, 1.2, 1.3, 1.45, 1.65):
        din = float(np.abs(b - zoomed(a, sc)).mean())  # pushed in
        dout = float(np.abs(zoomed(b, sc) - a).mean())  # pulled out
        best = min(best, (din, sc), (dout, 1 / sc))
    return best[1] if best[0] < 0.6 * plain else None


cut_frames = [int(np.searchsorted(times, c)) for c in cuts]
near_cut = np.zeros(N, bool)
for c in cut_frames:
    near_cut[max(0, c - 2) : c + 3] = True
events = [{"t": round(c, 2), "kind": "cut"} for c in cuts]
last_t = -1.0
for i in range(1, N):
    if near_cut[i] or times[i] - last_t < 0.15:
        continue
    around = np.r_[diff[max(1, i - 8) : i], diff[i + 1 : i + 9]]
    calm = float(np.median(around)) if len(around) else 0.0
    dl = luma[i] - luma[i - 1]
    jumps = np.abs(np.diff(luma[max(0, i - 12) : i + 13]))
    kind = detail = None
    if dl >= 18 and dl >= 4 * max(1.0, float(np.median(jumps))):
        kind, detail = "flash", f"brightness +{int(round(dl))}"
    elif diff[i] >= 6 and diff[i] >= 3 * max(1.0, calm):
        z = zoom_of(i)
        di = (ink[i] - ink[i - 1]) / max(0.03, ink[i - 1])
        de = (edge[i] - edge[i - 1]) / max(0.02, edge[i - 1])
        if z:
            kind, detail = "punch", f"zoom {'in' if z > 1 else 'out'} {int(round(abs(z - 1 if z > 1 else 1 / z - 1) * 100))}%"
        elif diff[i] >= 35:
            kind, detail = "cut", "a hard change inside the shot"  # a cut the shot finder did not split on
        elif abs(di) >= 0.35:
            kind, detail = "punch", f"subject {'grows' if di > 0 else 'shrinks'} {int(round(abs(di) * 100))}%"
        elif abs(de) >= 0.35:
            kind, detail = "punch", f"detail {'jumps' if de > 0 else 'drops'} {int(round(abs(de) * 100))}%"
    if kind:
        events.append({"t": round(float(times[i]), 2), "kind": kind, "detail": detail})
        last_t = float(times[i])
events.sort(key=lambda e: e["t"])
for e in events:
    e.update(answer(e["t"]))


def pct(xs):
    return round(100 * sum(1 for e in xs if e["hit"]) / len(xs)) if xs else None


by_kind = {k: [e for e in events if e["kind"] == k] for k in ("cut", "flash", "punch")}
visual = by_kind["flash"] + by_kind["punch"]
stem_count = {}
for e in events:
    if e["hit"] and e["stem"]:
        stem_count[e["stem"]] = stem_count.get(e["stem"], 0) + 1
sync = {
    "events": len(events),
    "cuts": len(by_kind["cut"]),
    "cuts_with_hit_pct": pct(by_kind["cut"]),
    "flashes": len(by_kind["flash"]),
    "flashes_with_hit_pct": pct(by_kind["flash"]),
    "punches": len(by_kind["punch"]),
    "punches_with_hit_pct": pct(by_kind["punch"]),
    "visual_with_hit_pct": pct(visual),
    "hits_on_picture_pct": round(100 * sum(1 for h in hits if any(abs(h - e["t"]) <= WINDOW for e in events)) / len(hits)) if hits else None,
    "hit_db_avg": round(float(np.mean([e["db"] for e in events if e["hit"]])), 1) if any(e["hit"] for e in events) else None,
    "hit_stems": stem_count,
}

# 4. Per shot.
bounds = list(starts) + [dur]
shots = []
for k, a in enumerate(starts):
    b = bounds[k + 1]
    ia, ib = int(a / 0.05), max(int(a / 0.05) + 1, int(b / 0.05))
    en = {s_: float(np.mean(10 ** (E[s_][ia:ib] / 10))) if len(E[s_][ia:ib]) else 0.0 for s_ in STEMS}
    tot_s = sum(en.values()) or 1e-12
    part = mix[ia:ib]
    at_cut = next((e for e in events if e["kind"] == "cut" and abs(e["t"] - a) < 0.06), None)
    inside = [e for e in events if e is not at_cut and a <= e["t"] < b]
    shots.append(
        {
            "start": round(a, 2),
            "seconds": round(b - a, 2),
            "db": round(float(10 * np.log10(np.mean(10 ** (part / 10))) - peak), 1) if len(part) else None,
            "mix": {("voice" if s_ == "vocals" else s_): round(100 * v / tot_s) for s_, v in en.items()},
            "cut": {"hit": at_cut["hit"], "db": at_cut["db"], "stem": at_cut["stem"]} if at_cut else None,
            "hits": sum(1 for h in hits if a <= h < b),
            "events": [{"t": e["t"], "kind": e["kind"], "detail": e.get("detail"), "hit": e["hit"], "db": e["db"], "stem": e["stem"]} for e in inside],
        }
    )

result = {
    "version": 1,
    "dur": round(dur, 2),
    "share_pct": {("voice" if k == "vocals" else k): v for k, v in share.items()},
    "arc_db": arc,
    "range_db": round(float(np.percentile(mix, 95) - np.percentile(mix, 10)), 1),
    "hits": len(hits),
    "hits_per_s": round(len(hits) / dur, 2) if dur else 0,
    "hit_list": hit_list,
    "cuts": len(cuts),
    "cuts_with_hit_pct": round(100 * sum(1 for c in cuts if any(abs(h - c) <= WINDOW for h in hits)) / max(1, len(cuts))),
    "hits_on_cuts_pct": round(100 * sum(1 for h in hits if any(abs(h - c) <= WINDOW for c in cuts)) / max(1, len(hits))),
    "music_under_pct": round(100 * cont),
    "bpm": bpm,
    "key": key[1],
    "key_conf": round(key[0], 2),
    "dips": dips,
    "risers": risers,
    "last_big_hit_from_end": round(dur - last, 2) if last is not None else None,
    "last_hit_ring_s": ring,
    "tail_db": tail,
    "end_dominant": "voice" if end_stem == "vocals" else end_stem,
    "bands": bands,
    "fps": round(fps, 2),
    "sync": sync,
    "events": events,
    "shots": shots,
}
with open(os.path.join(out, "study.json"), "w") as fh:
    json.dump(result, fh)
print(json.dumps(result))
