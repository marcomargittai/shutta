"""A film broken down for the Studio's timeline: python breakdown.py <film> <outdir> [stages] [--force]

Writes <outdir>/manifest.json after every stage (temp file + rename), so a window polling it shows the cheap results
first, and prints `PROGRESS <stage> <0..1>` lines to stderr. Stages, fastest first:

  probe   duration, fps, size, sound or not
  proxy   proxy.mp4: short side 360 px, a keyframe every 6 frames (smooth scrubbing), AAC 96k of the mix
  sprite  sprite.jpg: one 96 px tall tile every 0.25 s (spaced out to at most 240 tiles), in a grid
  shots   the cuts (ffmpeg scene score against the neighbouring frames), per shot a thumb and 1 to 3 keyframes
  peaks   peaks.json: max-abs per 10 ms, 0..255, of the mix ({rate: 100, mix: [...], <stem>: [...]})
  stems   htdemucs (MPS when there is one, else the CPU): voice, drums, bass, other as AAC 160k, their share of the
          energy, their peaks; a near-silent stem is kept with `silent: true`
  hits    onsets per stem and in the mix (librosa, backtracked): {id, t, d, stem, db, strength}, the 60 strongest per stem
  beats   the beat grid (librosa, on drums + other when the stems have them, else the mix): {bpm, t: [s], down: [index
          into t], parts: [{start, end, label}]}; null when the film has no sound
  words   what is said (the whisper CLI, word timestamps, model FILM_BOARD_WHISPER or base) on the voice stem, else the
          film: words [{t, d, text}] and lines [{start, end, text}], film seconds; segments whisper is unsure of are
          left out; [] when nothing is said
  sfx     named sound effects (the PANNs tagger, as layers.py) in the other + drums stems, else the mix: [{t, d, name,
          cat: effect|music, score, stem}], each sound that stands out, the same name within 0.25 s merged, at most 60
  moves   the camera move per shot (phase correlation + a scale search on 160 px grey frames at 10 fps): [{shot, kind:
          push in|pull out|pan left|pan right|tilt up|tilt down|handheld|still, dx, dy, zoom, shake}]; dx/dy the
          content's travel in frame widths/heights, + = right/down (a pan left is dx > 0), zoom end/start scale
  words, sfx and moves never fail the breakdown: on an error their fields are [] and the error is in "errors".

Paths in the manifest are relative to <outdir>. [stages] is a comma list: only those run. A stage already done for the
same film (same mtime and size, same version) is skipped unless --force; a changed film starts over. With every stage
done and nothing forced it does nothing (the cache).
"""

import json
import math
import os
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

VERSION = 1
# Round 8 (F1): the cheap things the timeline draws first: the waveform (peaks, about 2 s on a 42 min film) and the
# thumbnails (sprite, about 6 s, read from the film itself), then the light copy (proxy, about 40 s; the Studio plays the
# film itself meanwhile), then the shots (read from the proxy).
ORDER = ["probe", "peaks", "sprite", "proxy", "shots", "stems", "hits", "beats", "words", "sfx", "moves"]
STEMS = [("voice", "vocals", "Voice"), ("drums", "drums", "Drums & hits"), ("bass", "bass", "Bass"), ("other", "other", "Music & effects")]
SR_HITS = 22050
HOP = 256

args = [a for a in sys.argv[1:] if not a.startswith("--")]
FORCE = "--force" in sys.argv
if len(args) < 2:
    print(__doc__, file=sys.stderr)
    sys.exit(2)
film = os.path.abspath(args[0])
out = os.path.abspath(args[1])
wanted = [s for s in (args[2].split(",") if len(args) > 2 and args[2] not in ("", "all") else ORDER) if s]
for s in wanted:
    if s not in ORDER:
        print(f"unknown stage {s}", file=sys.stderr)
        sys.exit(2)
os.makedirs(out, exist_ok=True)
MANIFEST = os.path.join(out, "manifest.json")


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def progress(stage, p):
    log(f"PROGRESS {stage} {max(0.0, min(1.0, p)):.3f}")


def write_json(p, value, indent=None):
    tmp = f"{p}.{os.getpid()}.tmp"
    with open(tmp, "w") as f:
        json.dump(value, f, indent=indent, separators=None if indent else (",", ":"))
        f.write("\n")
    os.replace(tmp, p)


def source():
    st = os.stat(film)
    return {"mtime": st.st_mtime_ns // 1_000_000, "size": st.st_size}


def ffmpeg(cmd, stage=None, dur=None, lo=0.0, hi=1.0, **kw):
    """ffmpeg with `-progress` turned into PROGRESS lines when a stage and duration are given."""
    full = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin"]
    if stage and dur:
        full += ["-progress", "pipe:1"]
    proc = subprocess.Popen(full + cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, **kw)
    err = []
    t = threading.Thread(target=lambda: err.extend(proc.stderr.read().splitlines()), daemon=True)
    t.start()
    last = 0
    for line in proc.stdout:
        if stage and dur and line.startswith("out_time_us="):
            try:
                p = int(line.split("=")[1]) / 1e6 / dur
            except ValueError:
                continue
            if time.time() - last > 0.3:
                progress(stage, lo + (hi - lo) * p)
                last = time.time()
    proc.wait()
    t.join()
    if proc.returncode:
        raise RuntimeError("ffmpeg: " + (err[-1] if err else f"exit {proc.returncode}"))


def decode(path, sr, channels):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", path, "-vn", "-ac", str(channels), "-ar", str(sr), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32)
    return x.reshape(-1, channels).T.copy()


def peaks_of(x, sr):
    """Max-abs per 10 ms over all channels, 0..255."""
    a = np.abs(x).max(0) if x.ndim > 1 else np.abs(x)
    step = sr // 100
    n = int(math.ceil(len(a) / step))
    a = np.pad(a, (0, n * step - len(a)))
    return np.clip(np.round(a.reshape(n, step).max(1) * 255), 0, 255).astype(int).tolist()


# The manifest so far: kept when it is for this film and version, otherwise started over.
m = None
if os.path.exists(MANIFEST):
    try:
        with open(MANIFEST) as f:
            m = json.load(f)
    except Exception:
        m = None
if not m or m.get("version") != VERSION or m.get("source") != source():
    m = {"version": VERSION, "film": os.path.basename(film), "source": source(), "stage": "start", "done": [], "timings": {}, "errors": {}}
todo = [s for s in ORDER if s in wanted and (FORCE or s not in m["done"])]
if not todo:
    log("CACHED")
    print(json.dumps({"cached": True, "stage": m["stage"]}))
    sys.exit(0)


def save():
    m["stage"] = "done" if all(s in m["done"] for s in ORDER) else (m["done"][-1] if m["done"] else "start")
    write_json(MANIFEST, m, 2)


def need_probe():
    if "dur" not in m:
        stage_probe()
        m["done"].append("probe") if "probe" not in m["done"] else None


# a. probe ---------------------------------------------------------------------------------------------------------
def stage_probe():
    p = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height,avg_frame_rate,r_frame_rate:stream_side_data=rotation", "-of", "json", film], capture_output=True, check=True, text=True).stdout)
    v = next((s for s in p.get("streams", []) if s.get("codec_type") == "video"), None)
    if not v:
        raise RuntimeError("no picture in this file")
    w, h = int(v["width"]), int(v["height"])
    rot = next((abs(int(float(d.get("rotation", 0)))) for d in v.get("side_data_list", []) if "rotation" in d), 0)
    if rot % 180 == 90:
        w, h = h, w

    def rate(r):
        try:
            a, b = r.split("/")
            return float(a) / float(b) if float(b) else 0
        except Exception:
            return 0

    fps = rate(v.get("avg_frame_rate", "0/0")) or rate(v.get("r_frame_rate", "0/0")) or 30
    m.update(dur=round(float(p["format"]["duration"]), 3), fps=round(fps, 3), w=w, h=h, hasAudio=any(s.get("codec_type") == "audio" for s in p["streams"]))


# b. proxy ---------------------------------------------------------------------------------------------------------
def stage_proxy():
    scale = "scale=360:-2" if m["w"] <= m["h"] else "scale=-2:360"
    cmd = ["-i", film, "-map", "0:v:0", "-vf", f"{scale},format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-g", "6", "-keyint_min", "6", "-sc_threshold", "0", "-bf", "0"]
    cmd += ["-map", "0:a:0", "-c:a", "aac", "-b:a", "96k", "-ac", "2"] if m["hasAudio"] else []
    tmp = os.path.join(out, "proxy.tmp.mp4")
    ffmpeg(cmd + ["-movflags", "+faststart", "-y", tmp], "proxy", m["dur"])
    os.replace(tmp, os.path.join(out, "proxy.mp4"))
    pw = 360 if m["w"] <= m["h"] else int(round(360 * m["w"] / m["h"] / 2) * 2)
    ph = 360 if m["w"] > m["h"] else int(round(360 * m["h"] / m["w"] / 2) * 2)
    m["proxy"] = {"src": "proxy.mp4", "w": pw, "h": ph, "gop": 6}


def picture():
    """The cheapest file to read frames from: the proxy once it is there."""
    p = os.path.join(out, "proxy.mp4")
    return p if "proxy" in m and os.path.exists(p) else film


# c. sprite --------------------------------------------------------------------------------------------------------
def stage_sprite():
    dur = m["dur"]
    every = max(0.25, dur / 240)
    every = math.ceil(every * 100) / 100
    count = max(1, min(240, int(math.ceil(dur / every - 1e-6))))
    th = 96
    tw = int(round(th * m["w"] / m["h"] / 2) * 2)
    cols = min(count, 16)
    rows = int(math.ceil(count / cols))
    tmp = os.path.join(out, "sprite.tmp.jpg")
    # Tile i holds the frame at i * every (round=up: the first frame at or after each tick; round=down kept the last
    # frame before the next tick, a whole tile late), counted from the first frame (setpts: some files start at 0.033 s),
    # tiled left to right, top to bottom. t0 marks sprites made so.
    ffmpeg(["-i", picture(), "-an", "-vf", f"setpts=PTS-STARTPTS,fps=1/{every}:round=up,scale={tw}:{th},tile={cols}x{rows}", "-frames:v", "1", "-q:v", "4", "-y", tmp], "sprite", dur)
    os.replace(tmp, os.path.join(out, "sprite.jpg"))
    m["sprite"] = {"src": "sprite.jpg", "every": every, "tw": tw, "th": th, "cols": cols, "count": count, "t0": 0}


# d. shots ---------------------------------------------------------------------------------------------------------
def cuts():
    """Where the cuts are (the rule /api/capture uses): a scene score over 0.3, or over 0.09 and three times the
    frames around it. Fixed thresholds miss soft cuts in dark films and catch moving graphics."""
    r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-i", picture(), "-vf", "scale=320:-2,select='gte(scene,0)',metadata=print:key=lavfi.scene_score:file=-", "-an", "-f", "null", "-"], capture_output=True, text=True, check=True)
    rows, t = [], 0.0
    for line in r.stdout.splitlines():
        if "pts_time:" in line:
            t = float(line.split("pts_time:")[1].split()[0])
        elif "scene_score=" in line:
            rows.append((t, float(line.split("=")[1])))
    starts = [0.0]
    dur = m["dur"]
    for i, (tt, score) in enumerate(rows):
        around = [rows[j][1] for j in range(max(0, i - 4), min(len(rows), i + 5)) if j != i]
        mean = sum(around) / max(1, len(around))
        if (score >= 0.3 or (score >= 0.09 and score >= 3 * max(mean, 0.01))) and tt - starts[-1] >= 0.2 and dur - tt >= 0.2:
            starts.append(round(tt, 3))
    return starts[:300]


def tiny_frames():
    """Every frame at 10 fps as 32x32 colour, for telling frames apart."""
    rate = 10
    raw = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", picture(), "-an", "-vf", f"fps={rate},scale=32:32,format=rgb24", "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    f = np.frombuffer(raw, np.uint8).reshape(-1, 32 * 32 * 3).astype(np.float32) / 255
    return f, rate


def keyframes(f, rate, a, b):
    """Times of the 1 to 3 most distinct frames in [a, b): the one nearest the shot's average first, then each frame
    farthest from those already picked, while it is clearly different."""
    i0, i1 = int(math.ceil(a * rate)), int(math.floor(b * rate - 1e-6))
    idx = list(range(max(0, i0), min(len(f), i1 + 1)))
    if not idx:
        return [round((a + b) / 2, 3)]
    x = f[idx]
    picked = [int(np.argmin(((x - x.mean(0)) ** 2).mean(1)))]
    while len(picked) < 3 and len(idx) > len(picked):
        d = np.min([((x - x[p]) ** 2).mean(1) for p in picked], axis=0)
        # Never two keyframes within 0.4 s of each other: they would show the same moment.
        for p in picked:
            d[max(0, p - int(0.4 * rate) + 1) : p + int(0.4 * rate)] = 0
        j = int(np.argmax(d))
        if d[j] < 0.012:  # about 11% of full scale, RMS: below that it is the same picture moving a little
            break
        picked.append(j)
    return sorted(round(idx[j] / rate, 3) for j in picked)


def still(t, dst):
    short = "scale=360:-2" if m["w"] <= m["h"] else "scale=-2:360"
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-ss", f"{t:.3f}", "-i", film, "-frames:v", "1", "-vf", short, "-q:v", "3", "-y", dst], check=True, capture_output=True)


def stage_shots():
    progress("shots", 0.02)
    starts = cuts()
    progress("shots", 0.4)
    f, rate = tiny_frames()
    progress("shots", 0.55)
    dur = m["dur"]
    os.makedirs(os.path.join(out, "shots"), exist_ok=True)
    shots, jobs = [], []
    for i, a in enumerate(starts):
        b = starts[i + 1] if i + 1 < len(starts) else dur
        n = i + 1
        mid = min(b - 0.02, (a + b) / 2)
        keys = [{"t": t, "src": f"shots/{n}-k{k + 1}.jpg"} for k, t in enumerate(keyframes(f, rate, a, b))]
        shots.append({"id": f"s{n}", "n": n, "start": round(a, 3), "end": round(b, 3), "src": f"shots/{n}.jpg", "keys": keys})
        jobs.append((mid, os.path.join(out, f"shots/{n}.jpg")))
        jobs += [(k["t"], os.path.join(out, k["src"])) for k in keys]
    done = [0]

    def one(job):
        still(*job)
        done[0] += 1
        if done[0] % 8 == 0:
            progress("shots", 0.55 + 0.45 * done[0] / len(jobs))

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, jobs))
    m["shots"] = shots


# e. peaks ---------------------------------------------------------------------------------------------------------
PEAKS = os.path.join(out, "peaks.json")


def read_peaks():
    try:
        with open(PEAKS) as f:
            return json.load(f)
    except Exception:
        return {"rate": 100}


def stage_peaks():
    pk = read_peaks()
    pk["rate"] = 100
    pk["mix"] = peaks_of(decode(film, 16000, 2), 16000) if m["hasAudio"] else []
    write_json(PEAKS, pk)
    m["peaks"] = {"src": "peaks.json", "rate": 100, "has": [k for k in pk if k != "rate"]}


# f. stems ---------------------------------------------------------------------------------------------------------
stem_audio = {}  # id -> mono at SR_HITS, kept for the hits when both run here


def stage_stems():
    if not m["hasAudio"]:
        m["stems"] = []
        return
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    torch.set_num_threads(max(1, (os.cpu_count() or 4) - 2))
    model = get_model("htdemucs")
    model.eval()
    sr = model.samplerate
    mix = decode(film, sr, 2)
    ref = mix.mean(0)
    norm = (torch.from_numpy(mix) - ref.mean()) / (ref.std() + 1e-8)
    total = mix.shape[1]

    def cb(d):
        if d.get("state") == "end":
            progress("stems", 0.05 + 0.8 * min(1, (d.get("segment_offset", 0) + sr * 8) / total))

    devices = (["mps"] if torch.backends.mps.is_available() and os.environ.get("BREAKDOWN_DEVICE") != "cpu" else []) + ["cpu"]
    src, used = None, None
    for dev in devices:
        try:
            t0 = time.time()
            progress("stems", 0.05)
            with torch.no_grad():
                src = apply_model(model, norm[None], device=dev, split=True, overlap=0.25, progress=False, callback=cb)[0]
            used = dev
            log(f"demucs on {dev}: {time.time() - t0:.1f}s")
            break
        except Exception as e:  # MPS can lack an operation: the CPU always works
            log(f"demucs on {dev} failed: {e}")
    if src is None:
        raise RuntimeError("Demucs failed")
    src = (src.cpu() * (ref.std() + 1e-8) + ref.mean()).numpy()
    names = list(model.sources)
    energy = {sid: float((src[names.index(dm)] ** 2).sum()) for sid, dm, _ in STEMS}
    total_e = sum(energy.values()) or 1.0
    pk = read_peaks()
    stems = []
    for k, (sid, dm, label) in enumerate(STEMS):
        x = np.ascontiguousarray(src[names.index(dm)].T.astype(np.float32))  # (n, 2) interleaved
        rms = float(np.sqrt((x**2).mean())) if x.size else 0.0
        peak = float(np.abs(x).max()) if x.size else 0.0
        share = 100 * energy[sid] / total_e
        silent = peak < 10 ** (-42 / 20) or share < 0.3
        dst = os.path.join(out, f"stem-{sid}.m4a")
        tmp = os.path.join(out, f"stem-{sid}.tmp.m4a")
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "f32le", "-ar", str(sr), "-ac", "2", "-i", "-", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-y", tmp], input=x.tobytes(), check=True, capture_output=True)
        os.replace(tmp, dst)
        pk[sid] = peaks_of(x.T, sr)
        mono = x.mean(1)
        n = int(len(mono) * SR_HITS / sr)
        stem_audio[sid] = np.interp(np.arange(n) * sr / SR_HITS, np.arange(len(mono)), mono).astype(np.float32)
        stems.append({"id": sid, "label": label, "src": f"stem-{sid}.m4a", "share": round(share, 1), "db": round(20 * math.log10(max(rms, 1e-9)), 1), "silent": bool(silent)})
        progress("stems", 0.85 + 0.15 * (k + 1) / len(STEMS))
    pk["rate"] = 100
    write_json(PEAKS, pk)
    m["peaks"] = {"src": "peaks.json", "rate": 100, "has": [k for k in pk if k != "rate"]}
    m["stems"] = stems
    m["stemsDevice"] = used


# g. hits ----------------------------------------------------------------------------------------------------------
def hits_in(y, stem):
    import librosa

    if len(y) < HOP * 4:
        return []
    env = librosa.onset.onset_strength(y=y, sr=SR_HITS, hop_length=HOP)
    rms = librosa.feature.rms(y=y, frame_length=1024, hop_length=HOP, center=True)[0]
    db = 20 * np.log10(np.maximum(rms, 1e-6))
    top_db = float(db.max())
    peaks = librosa.onset.onset_detect(onset_envelope=env, sr=SR_HITS, hop_length=HOP, backtrack=False, units="frames")
    if not len(peaks):
        return []
    starts = librosa.onset.onset_backtrack(peaks, rms)
    # Two onsets that backtrack to the same start are one hit: keep the stronger peak.
    keep = {}
    for p_, s_ in zip(peaks, starts):
        if int(s_) not in keep or env[p_] > env[keep[int(s_)]]:
            keep[int(s_)] = int(p_)
    starts = np.array(sorted(keep))
    peaks = np.array([keep[s_] for s_ in starts])
    emax = float(env.max()) or 1.0
    fps = SR_HITS / HOP
    out_hits = []
    for k, (p, s) in enumerate(zip(peaks, starts)):
        s = int(min(s, p))
        nxt = int(starts[k + 1]) if k + 1 < len(starts) else len(db)
        hi = min(len(db), max(p + 1, int(p + 0.06 * fps)))
        pk_i = s + int(np.argmax(db[s:hi])) if hi > s else p
        level = float(db[pk_i])
        if level < max(-50.0, top_db - 30):  # too quiet to be a piece of its own
            continue
        if float(env[p]) / emax < 0.06 and level - float(db[s]) < 3:  # a ripple, not a hit
            continue
        rise = level - float(db[s])
        # Until the level has fallen 18 dB from its peak, or the next hit starts: 0.05 to 1.5 s.
        end = nxt
        below = np.nonzero(db[pk_i:nxt] < level - 18)[0]
        if len(below):
            end = pk_i + int(below[0])
        d = min(1.5, max(0.05, (end - s) / fps))
        out_hits.append({"t": round(s / fps, 3), "d": round(d, 3), "stem": stem, "db": round(rise, 1), "strength": round(float(env[p]) / emax, 3), "level": round(level, 1)})
    out_hits.sort(key=lambda h: -(h["strength"] + h["db"] / 40))
    out_hits = sorted(out_hits[:60], key=lambda h: h["t"])
    for i, h in enumerate(out_hits):
        h["id"] = f"{stem}-{i + 1}"
    return [{"id": h["id"], **{k: v for k, v in h.items() if k != "id"}} for h in out_hits]


def stage_hits():
    if not m["hasAudio"]:
        m["hits"] = []
        return
    hits = []
    live = [s for s in m.get("stems", []) if not s.get("silent")]
    todo_ = [("mix", None)] + [(s["id"], s["src"]) for s in live]
    for k, (sid, src) in enumerate(todo_):
        if sid == "mix":
            y = decode(film, SR_HITS, 1)[0]
        elif sid in stem_audio:
            y = stem_audio[sid]
        else:
            y = decode(os.path.join(out, src), SR_HITS, 1)[0]
        hits += hits_in(y, sid)
        progress("hits", (k + 1) / len(todo_))
    m["hits"] = sorted(hits, key=lambda h: (h["t"], h["stem"]))


# h. beats ---------------------------------------------------------------------------------------------------------
def music():
    """Mono at SR_HITS of what carries the beat: drums plus other when the stems have them, else the film's mix."""
    live = {s["id"]: s for s in m.get("stems", []) if not s.get("silent")}
    used = [sid for sid in ("drums", "other") if sid in live]
    if not used:
        return decode(film, SR_HITS, 1)[0], "mix"
    ys = [stem_audio[sid] if sid in stem_audio else decode(os.path.join(out, live[sid]["src"]), SR_HITS, 1)[0] for sid in used]
    n = min(len(y) for y in ys)
    return sum(y[:n] for y in ys), "+".join(used)


def song_parts(y, beat_t, dur):
    """Up to 6 parts, split where the smoothed loudness changes most (moved onto the nearest beat), labelled from how
    loud each part is against the others: the loudest is the Drop, a quiet start the Intro, a quiet end the Outro, a
    part rising into a louder one a Build, a quiet one in the middle a Break, anything else a Verse."""
    import librosa

    fps = SR_HITS / HOP
    rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=HOP)[0]
    if len(rms) < 8 or dur < 3:
        return [{"start": 0.0, "end": round(dur, 3), "label": "Drop"}]
    db = 20 * np.log10(np.maximum(rms, 1e-6))
    w = max(2, int(fps))  # about a second
    sm = np.convolve(db, np.ones(w) / w, mode="same")
    # Novelty: how much louder or quieter the next second is than the last one.
    nov = np.zeros(len(sm))
    for i in range(w, len(sm) - w):
        nov[i] = abs(sm[i : i + w].mean() - sm[i - w : i].mean())
    min_len = max(1.5, dur / 12)
    want = int(min(5, max(0, dur // min_len - 1)))
    cuts = []
    for i in np.argsort(-nov):
        if len(cuts) >= want or nov[i] < 3.0:  # under 3 dB of change is the same part
            break
        t = i / fps
        if t < min_len or dur - t < min_len or any(abs(t - c) < min_len for c in cuts):
            continue
        cuts.append(t)
    if len(beat_t):
        bt = np.asarray(beat_t)
        cuts = [float(bt[int(np.argmin(np.abs(bt - c)))]) for c in cuts]
    edges = [0.0] + sorted(set(round(c, 3) for c in cuts if 0.5 < c < dur - 0.5)) + [round(dur, 3)]
    parts = []
    for a, b in zip(edges, edges[1:]):
        seg = db[int(a * fps) : max(int(a * fps) + 1, int(b * fps))]
        parts.append({"start": round(a, 3), "end": round(b, 3), "level": float(np.mean(seg))})
    if len(parts) == 1:
        return [{"start": 0.0, "end": round(dur, 3), "label": "Drop"}]
    lv = [p["level"] for p in parts]
    lo, hi = min(lv), max(lv)
    loud = int(np.argmax(lv))
    for i, p in enumerate(parts):
        rel = (p["level"] - lo) / (hi - lo) if hi > lo else 1.0
        if i == loud or rel >= 0.85:
            p["label"] = "Drop"
        elif i == 0 and rel < 0.6:
            p["label"] = "Intro"
        elif i == len(parts) - 1 and rel < 0.6:
            p["label"] = "Outro"
        elif i + 1 < len(parts) and parts[i + 1]["level"] > p["level"] + 2:
            p["label"] = "Build"
        elif rel < 0.5:
            p["label"] = "Break"
        else:
            p["label"] = "Verse"
    return [{"start": p["start"], "end": p["end"], "label": p["label"]} for p in parts]


def stage_beats():
    if not m["hasAudio"]:
        m["beats"] = None
        return
    import librosa

    dur = m["dur"]
    progress("beats", 0.05)
    y, used = music()
    progress("beats", 0.3)
    if len(y) < HOP * 8 or float(np.abs(y).max()) < 1e-4:
        m["beats"] = {"bpm": 0, "t": [], "down": [], "parts": [], "from": used}
        return
    env = librosa.onset.onset_strength(y=y, sr=SR_HITS, hop_length=HOP)
    frames = np.array([], int)
    try:
        _, frames = librosa.beat.beat_track(onset_envelope=env, sr=SR_HITS, hop_length=HOP, units="frames")
    except Exception as e:
        log(f"beat_track failed: {e}")
    if len(frames) < max(4, dur / 2):  # fewer than a beat every 2 s: try the predominant pulse instead
        pulse = librosa.beat.plp(onset_envelope=env, sr=SR_HITS, hop_length=HOP)
        pf = np.flatnonzero(librosa.util.localmax(pulse))
        if len(pf) > len(frames):
            frames = pf
    frames = np.asarray(frames, int)
    progress("beats", 0.7)
    t = [round(float(x), 3) for x in librosa.frames_to_time(frames, sr=SR_HITS, hop_length=HOP)]
    # The tempo from the beats found, so the figure and the grid agree.
    bpm = 60.0 / float(np.median(np.diff(t))) if len(t) > 1 else 0.0
    # Downbeats: every 4th beat, from the phase whose beats have the most onset strength.
    down = []
    if len(frames):
        strength = env[np.minimum(frames, len(env) - 1)]
        phase = int(np.argmax([strength[k::4].sum() for k in range(min(4, len(frames)))]))
        down = list(range(phase, len(t), 4))
    progress("beats", 0.85)
    m["beats"] = {"bpm": round(bpm, 1), "t": t, "down": down, "parts": song_parts(y, t, dur), "from": used}


# i. words ---------------------------------------------------------------------------------------------------------
def stage_words():
    """What is said: the whisper CLI (word timestamps) on the voice stem when there is one, else the film. Whisper
    invents a "Thank you." over music, so segments it is unsure of (no_speech_prob > 0.6, avg_logprob < -1) are left
    out, as /api/sound does. Words marked `wordsAligned` (forced-aligned to the syllable by a script) are kept."""
    if m.get("wordsAligned") and m.get("words"):
        log("words: kept the aligned words")
        return
    m["words"], m["lines"] = [], []
    if not m["hasAudio"]:
        return
    import pwd
    import re
    import shutil
    import tempfile

    voice = next((s for s in m.get("stems", []) if s["id"] == "voice"), None)
    if voice and (voice.get("silent") or (voice.get("share") is not None and voice["share"] < 1.0)):
        log("words: the voice stem is silent")
        return
    src = os.path.join(out, voice["src"]) if voice and os.path.exists(os.path.join(out, voice["src"])) else film
    # the one installed next to this Python (electron/sound-setup.mjs) first, then one on the PATH (Homebrew's)
    own = os.path.join(os.path.dirname(sys.executable), "whisper")
    exe = (own if os.path.exists(own) else None) or shutil.which("whisper") or next((p for p in ("/opt/homebrew/bin/whisper", "/usr/local/bin/whisper") if os.path.exists(p)), None)
    if not exe:
        log("words: no whisper on this Mac")
        return
    tmp = tempfile.mkdtemp(prefix="breakdown-words-")
    try:
        # The app runs this with HOME set to the models folder; whisper keeps its models in the real ~/.cache/whisper.
        env = {**os.environ, "HOME": pwd.getpwuid(os.getuid()).pw_dir, "PYTHONUNBUFFERED": "1"}
        cmd = [exe, src, "--model", os.environ.get("FILM_BOARD_WHISPER") or "base", "--output_format", "json", "--word_timestamps", "True", "--output_dir", tmp, "--fp16", "False", "--verbose", "False"]
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, env=env)
        tail, buf = [], b""
        while True:
            chunk = proc.stderr.read1(4096) if hasattr(proc.stderr, "read1") else proc.stderr.read(4096)
            if not chunk:
                break
            buf += chunk
            parts = re.split(rb"[\r\n]", buf)
            buf = parts.pop()
            for line in parts:
                pct = re.search(rb"(\d+)%\|", line)
                if pct:
                    progress("words", 0.05 + 0.9 * int(pct.group(1)) / 100)
                elif line.strip():
                    tail = (tail + [line.decode("utf8", "replace")])[-5:]
        proc.wait()
        if proc.returncode:
            raise RuntimeError("whisper: " + (tail[-1] if tail else f"exit {proc.returncode}"))
        with open(os.path.join(tmp, os.path.splitext(os.path.basename(src))[0] + ".json")) as f:
            said = json.load(f)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    for seg in said.get("segments", []):
        if seg.get("no_speech_prob", 0) > 0.6 or seg.get("avg_logprob", 0) < -1:
            continue
        text = str(seg.get("text", "")).strip()
        if text:
            m["lines"].append({"start": round(float(seg["start"]), 2), "end": round(float(seg["end"]), 2), "text": text})
        for w in seg.get("words", []) or []:
            word = str(w.get("word", "")).strip()
            if word:
                m["words"].append({"t": round(float(w["start"]), 2), "d": round(float(w["end"]) - float(w["start"]), 2), "text": word})


# j. sfx -----------------------------------------------------------------------------------------------------------
# The PANNs sound tagger (AudioSet's 527 named sounds), set up as electron/layers.py does: its label list and model in
# ~/panns_data (the app runs this with HOME set to its audio-models folder, which has them), never downloaded here.
SFX_MUSIC = ("music", "musical", "instrument", "guitar", "piano", "keyboard", "organ", "synth", "drum", "percussion", "cymbal", "hi-hat", "snare", "bass", "orchestra", "string", "violin", "fiddle", "cello", "double bass", "harp", "brass", "trumpet", "trombone", "horn", "saxophone", "flute", "clarinet", "choir", "chant", "singing", "song", "beat", "techno", "electronic", "dubstep", "house", "trance", "ambient", "hip hop", "pop", "rock", "jazz", "classical", "soundtrack", "theme", "lullaby", "jingle", "timpani", "marimba", "vibraphone", "glockenspiel", "bell", "rhythm", "tabla", "scratching")
SFX_VOICE = ("speech", "speaking", "conversation", "narration", "monologue", "babbling", "whispering", "talk", "male singing", "female singing", "child singing", "rapping", "humming", "yell", "shout", "laughter", "giggle", "chuckle", "breathing", "sigh")
SFX_SKIP = ("silence", "inside, small room", "inside, large room", "outside, urban", "outside, rural", "white noise", "pink noise", "static", "hum", "noise", "sound effect", "environmental noise")


def sfx_kind(label):
    """effect, music, or None for sounds that are not events (speech, room tone, the generic "Music")."""
    import re

    low = label.lower()
    has = lambda words: any(re.search(rf"\b{re.escape(w)}", low) for w in words)  # "beat" yes, "heartbeat" no
    if has(SFX_VOICE):
        return None  # speech is the words stage's
    if has(SFX_SKIP) or low in ("music", "musical instrument"):
        return None
    if has(SFX_MUSIC):
        return "music"
    return "effect"


def panns():
    """(SoundEventDetection, labels), or None when the tagger's label list or model is missing."""
    home = os.path.expanduser("~")
    csv = os.path.join(home, "panns_data", "class_labels_indices.csv")
    ckpt = os.path.join(home, "panns_data", "Cnn14_DecisionLevelMax.pth")
    if not (os.path.isfile(csv) and os.path.getsize(csv) > 1000):
        import shutil

        here = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(sys.executable))), "audio-models", "panns_data")
        if not os.path.isfile(os.path.join(here, "class_labels_indices.csv")):
            log("sfx: the sound tagger's label list is missing")
            return None
        os.makedirs(os.path.dirname(csv), exist_ok=True)
        shutil.copyfile(os.path.join(here, "class_labels_indices.csv"), csv)
        if not os.path.isfile(ckpt):
            ckpt = os.path.join(here, "Cnn14_DecisionLevelMax.pth")
    if not (os.path.isfile(ckpt) and os.path.getsize(ckpt) > 3e8):
        log("sfx: the sound tagger's model is missing")  # panns would try to download it
        return None
    import torch

    torch.set_num_threads(max(1, (os.cpu_count() or 4) - 2))
    from panns_inference import SoundEventDetection
    from panns_inference import labels as LABELS

    return SoundEventDetection(checkpoint_path=ckpt, device="cpu"), list(LABELS)


def sfx_in(y, frames, labels, stem):
    """Each sudden rise in `y` (mono, 32 kHz) that the tagger can name, as layers.py finds effects: a level 7 dB over
    the median of the 0.3 s before it, named by the sound the tagger hears most from there until it falls back; plus
    the longer sounds the tagger is sure of (a crowd, a rumble)."""
    fps = 100.0
    kinds = [sfx_kind(l) for l in labels]
    named = np.array([i for i, k in enumerate(kinds) if k and labels[i] != "Music"])
    hop = 32000 // 100
    n = min(len(y) // hop, len(frames))
    if n < 40:
        return []
    level = 20 * np.log10(np.sqrt(np.mean(y[: n * hop].reshape(n, hop) ** 2, axis=1)) + 1e-9)
    top = float(level.max())
    events, last_end = [], -1.0
    for f in range(30, n):
        before = float(np.median(level[f - 30 : f - 3]))
        if level[f] - before < 7 or level[f] < max(-45.0, top - 35) or f / fps < last_end + 0.15:
            continue
        if level[f] < level[f - 1] + 1.5 and level[f - 1] - before >= 7:
            continue  # already rising
        end = f
        while end < min(n, f + 250) and level[end] > before + 3:
            end += 1
        a, b = f, max(end, f + 8)
        window = frames[a : min(b, n)]
        if not len(window):
            continue
        means = window[:, named].mean(0)
        best = int(np.argmax(means))
        if means[best] < 0.03:
            continue  # a rise nothing is heard in: the hits stage has it
        li = int(named[best])
        rise = float(level[f] - before)
        events.append({"t": a / fps, "d": (b - a) / fps, "li": li, "score": float(min(1.0, 0.3 + means[best] * 3 + rise / 60)), "stem": stem})
        last_end = b / fps
    for i in [j for j in named if kinds[j] == "effect"]:
        p = frames[:n, i]
        on = p > 0.15
        f = 0
        while f < n:
            if not on[f]:
                f += 1
                continue
            g = f
            while g < n and on[g]:
                g += 1
            if (g - f) / fps >= 0.3 and not any(e["li"] == i and abs(e["t"] - f / fps) < 0.5 for e in events):
                events.append({"t": f / fps, "d": (g - f) / fps, "li": int(i), "score": float(p[f:g].max()), "stem": stem})
            f = g
    return events


def sfx_name(label):
    """AudioSet's label in plain words: its first name ("Whoosh, swoosh, swish" is a Whoosh), without a bracket cut in
    half ("Roaring cats (lions, tigers)" is Roaring cats)."""
    name = label.split(",")[0]
    if "(" in name and ")" not in name:
        name = name.split("(")[0]
    return name.strip()


def stage_sfx():
    m["sfx"] = []
    if not m["hasAudio"]:
        return
    progress("sfx", 0.02)
    tagger = panns()
    if not tagger:
        return
    sed, labels = tagger
    progress("sfx", 0.15)
    live = {s["id"]: s for s in m.get("stems", []) if not s.get("silent")}
    todo_ = [(sid, os.path.join(out, live[sid]["src"])) for sid in ("other", "drums") if sid in live and os.path.exists(os.path.join(out, live[sid]["src"]))]
    if not todo_:
        todo_ = [("mix", film)]
    events = []
    for k, (sid, path) in enumerate(todo_):
        y = decode(path, 32000, 1)[0]
        if float(np.abs(y).max() if len(y) else 0) < 1e-4:
            continue
        frames = sed.inference(y[None, :].astype(np.float32))[0]  # (frames, 527), 100 per second
        events += sfx_in(y, frames, labels, sid)
        progress("sfx", 0.15 + 0.8 * (k + 1) / len(todo_))
    # The same sound named again within 0.25 s (in either stem) is one event.
    events.sort(key=lambda e: (e["li"], e["t"]))
    merged = []
    for e in events:
        last = merged[-1] if merged else None
        if last and last["li"] == e["li"] and e["t"] - (last["t"] + last["d"]) <= 0.25:
            if e["score"] > last["score"]:
                last["stem"] = e["stem"]
            last["d"] = max(last["d"], e["t"] + e["d"] - last["t"])
            last["score"] = max(last["score"], e["score"])
        else:
            merged.append(dict(e))
    # At most 60: effects before music parts (the beats and hits stages have the music), then the surest.
    merged.sort(key=lambda e: (sfx_kind(labels[e["li"]]) != "effect", -e["score"]))
    m["sfx"] = sorted(
        ({"t": round(e["t"], 2), "d": round(min(e["d"], 10.0), 2), "name": sfx_name(labels[e["li"]]), "cat": sfx_kind(labels[e["li"]]), "score": round(e["score"], 2), "stem": e["stem"]} for e in merged[:60]),
        key=lambda e: e["t"],
    )


# k. moves ---------------------------------------------------------------------------------------------------------
MOVE_W, MOVE_FPS = 160, 10


def grey_frames():
    """Every frame at 10 fps, 160 px wide, grey, as float32 (n, h, w)."""
    h = int(round(MOVE_W * m["h"] / m["w"] / 2) * 2)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", picture(), "-an", "-vf", f"fps={MOVE_FPS},scale={MOVE_W}:{h},format=gray", "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, h, MOVE_W).astype(np.float32) / 255


def shift_of(fa, fb, win):
    """How far the picture moved from a to b, in pixels (+x right, +y down), by phase correlation, and how sure (the
    correlation peak, 0..1)."""
    cross = np.conj(fa) * fb
    r = np.fft.ifft2(cross / (np.abs(cross) + 1e-9)).real
    h, w = r.shape
    py, px = np.unravel_index(int(np.argmax(r)), r.shape)

    def sub(c, m1, p1):  # parabola through the peak and its neighbours
        den = m1 - 2 * c + p1
        return 0.0 if abs(den) < 1e-12 else 0.5 * (m1 - p1) / den

    dx = px + sub(r[py, px], r[py, (px - 1) % w], r[py, (px + 1) % w])
    dy = py + sub(r[py, px], r[(py - 1) % h, px], r[(py + 1) % h, px])
    if dx > w / 2:
        dx -= w
    if dy > h / 2:
        dy -= h
    return dx, dy, float(r[py, px])


def sample(b, ys, xs):
    """b at the (float) points ys, xs, bilinear, clamped to the frame."""
    h, w = b.shape
    yy = np.clip(ys, 0, h - 1.001)
    xx = np.clip(xs, 0, w - 1.001)
    y0, x0 = np.floor(yy).astype(int), np.floor(xx).astype(int)
    fy, fx = yy - y0, xx - x0
    return b[y0, x0] * (1 - fy) * (1 - fx) + b[y0, x0 + 1] * (1 - fy) * fx + b[y0 + 1, x0] * fy * (1 - fx) + b[y0 + 1, x0 + 1] * fy * fx


def zoom_of(a, b, dx, dy, grid):
    """The scale from a to b about the centre (>1: b is a closer view), with the shift taken out: the scale whose
    resampled b best matches a in the middle of the frame, from 0.95 to 1.05, refined by a parabola."""
    h, w = a.shape
    ys, xs, cy, cx = grid
    ref = a[ys, xs]
    ref = (ref - ref.mean()) / (ref.std() + 1e-6)
    scales = np.linspace(0.95, 1.05, 21)
    err = []
    for s in scales:
        # A point x of a is at c + s (x - c) + shift in b.
        v = sample(b, cy + s * (ys - cy) + dy, cx + s * (xs - cx) + dx)
        v = (v - v.mean()) / (v.std() + 1e-6)
        err.append(float(((v - ref) ** 2).mean()))
    k = int(np.argmin(err))
    s = float(scales[k])
    if 0 < k < len(err) - 1:
        den = err[k - 1] - 2 * err[k] + err[k + 1]
        if den > 1e-9:
            s += 0.5 * (err[k - 1] - err[k + 1]) / den * (scales[1] - scales[0])
    # What is at c + u in a is at c + s u in b: s is the scale of b against a.
    return s


def stage_moves():
    """The camera's move in each shot, from the picture as a whole. Convention: dx, dy are how far the picture's
    content travelled over the shot, in frame widths / heights, positive = right / down. So the camera panning left
    makes dx positive ("pan left"), tilting up makes dy positive ("tilt up"). zoom is the end/start scale (> 1: push
    in), shake 0..1 how much it jitters frame to frame around its smooth path."""
    shots = m.get("shots") or []
    m["moves"] = []
    if not shots:
        return
    progress("moves", 0.02)
    f = grey_frames()
    progress("moves", 0.25)
    n, h, w = f.shape
    hy, hx = np.hanning(h).astype(np.float32), np.hanning(w).astype(np.float32)
    win = np.outer(hy, hx)
    # The middle 70% of the frame, every second pixel, for the zoom match.
    yy, xx = np.mgrid[int(h * 0.15) : int(h * 0.85) : 2, int(w * 0.15) : int(w * 0.85) : 2]
    grid = (yy, xx, (h - 1) / 2, (w - 1) / 2)
    fy0, fx0 = np.mgrid[0:h, 0:w].astype(np.float32)
    cy0, cx0 = (h - 1) / 2, (w - 1) / 2
    ffts = {}

    def fft(i):
        if i not in ffts:
            g = f[i] - f[i].mean()
            ffts[i] = np.fft.fft2(g * win)
        return ffts[i]

    moves = []
    for si, s in enumerate(shots):
        idx = [i for i in range(n) if s["start"] + 0.05 <= i / MOVE_FPS < s["end"] - 0.05]
        steps = []  # (dx px, dy px, scale) per frame step
        for a, b in zip(idx, idx[1:]):
            if float(np.abs(f[a] - f[b]).mean()) < 0.002:
                steps.append((0.0, 0.0, 1.0))  # the same frame (a held picture or a lower frame rate)
                continue
            dx, dy, sure = shift_of(fft(a), fft(b), win)
            if sure < 0.03:  # nothing in common (a flash, a whip): no move counted
                steps.append((0.0, 0.0, 1.0))
                continue
            z = zoom_of(f[a], f[b], dx, dy, grid)
            if abs(z - 1) > 0.003:
                # A zoom about a point off the middle reads as a shift too: take the zoom out of b and measure the
                # shift again (what is at x + t/z in b unzoomed is at c + z (x - c) + t in b), then the zoom again.
                unzoomed = sample(f[b], cy0 + z * (fy0 - cy0), cx0 + z * (fx0 - cx0))
                g = unzoomed - unzoomed.mean()
                dx2, dy2, sure2 = shift_of(fft(a), np.fft.fft2(g * win), win)
                if sure2 >= sure * 0.8:
                    dx, dy = dx2 * z, dy2 * z
                    z = zoom_of(f[a], f[b], dx, dy, grid)
            steps.append((dx, dy, z))
        ffts.clear()
        if not steps:
            moves.append({"shot": si, "kind": "still", "dx": 0.0, "dy": 0.0, "zoom": 1.0, "shake": 0.0})
            continue
        st = np.array(steps)
        ndx = float(st[:, 0].sum() / w)
        ndy = float(st[:, 1].sum() / h)
        zoom = float(np.prod(st[:, 2]))
        # Shake: the frame-to-frame motion around its own smooth path (a 0.5 s average), in frame widths.
        shake = 0.0
        if len(st) >= 3:
            k = min(5, len(st))
            jx = st[:, 0] / w - np.convolve(st[:, 0] / w, np.ones(k) / k, mode="same")
            jy = st[:, 1] / h - np.convolve(st[:, 1] / h, np.ones(k) / k, mode="same")
            shake = float(min(1.0, np.sqrt((jx**2 + jy**2).mean()) / 0.03))
        lz = math.log(max(zoom, 1e-3))
        score = {"pan": abs(ndx) / 0.06, "tilt": abs(ndy) / 0.06, "zoom": abs(lz) / 0.05}
        best = max(score, key=score.get)
        if score[best] < 1:
            kind = "handheld" if shake >= 0.35 else "still"
        elif best == "zoom":
            kind = "push in" if lz > 0 else "pull out"
        elif best == "pan":
            kind = "pan left" if ndx > 0 else "pan right"
        else:
            kind = "tilt up" if ndy > 0 else "tilt down"
        moves.append({"shot": si, "kind": kind, "dx": round(ndx, 3), "dy": round(ndy, 3), "zoom": round(zoom, 3), "shake": round(shake, 2)})
        if si % 4 == 0:
            progress("moves", 0.25 + 0.75 * (si + 1) / len(shots))
    m["moves"] = moves


STAGE = {"probe": stage_probe, "proxy": stage_proxy, "sprite": stage_sprite, "shots": stage_shots, "peaks": stage_peaks, "stems": stage_stems, "hits": stage_hits, "beats": stage_beats, "words": stage_words, "sfx": stage_sfx, "moves": stage_moves}

# Stages whose failure never fails the breakdown: their fields are left empty, the error is kept in "errors".
SOFT = {"words": ("words", "lines"), "sfx": ("sfx",), "moves": ("moves",)}

failed = None
for stage in todo:
    if stage != "probe":
        need_probe()
    log(f"STAGE {stage}")
    progress(stage, 0)
    t0 = time.time()
    soft_error = None
    try:
        STAGE[stage]()
    except Exception as e:
        msg = str(e)
        if isinstance(e, subprocess.CalledProcessError):
            err = e.stderr.decode("utf8", "replace") if isinstance(e.stderr, bytes) else str(e.stderr or "")
            msg = f"{e.cmd[0]}: " + ((err.strip().splitlines() or ["failed"])[-1])
        if stage in SOFT:
            log(f"{stage} skipped: {msg}")
            for field in SOFT[stage]:
                m[field] = []
            soft_error = msg
        else:
            m["errors"][stage] = msg
            log(f"ERROR {stage} {msg}")
            failed = stage
            save()
            break
    m["timings"][stage] = round(time.time() - t0, 2)
    if soft_error:
        m["errors"][stage] = soft_error
    else:
        m["errors"].pop(stage, None)
    if stage not in m["done"]:
        m["done"].append(stage)
    m["done"].sort(key=ORDER.index)
    progress(stage, 1)
    save()

print(json.dumps({"stage": m["stage"], "failed": failed}))
sys.exit(1 if failed else 0)
