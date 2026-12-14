"""
Lift one sound out of a mix with Meta's SAM Audio (facebook/sam-audio-*), for the Studio's "Isolate this sound".

    python isolate.py '<json>'

The json: { "audio": a wav of the stretch around the sound, "out": where the sound goes (wav), "rest": where everything
else goes (wav, optional), "text": what the sound is ("door slam"), "spans": [[from, to], ...] seconds in that wav where
it is heard (optional), "model": "facebook/sam-audio-small", "seed": n }.

Prints one JSON line at the end: { "out", "rest", "rate", "device", "seconds" }. Progress lines before it start with
"step ". Runs on the Mac's graphics chip (MPS) when it can, else on the processor. The weights come from Hugging Face
(HF_TOKEN, with access granted by Meta) into HF_HOME.
"""

import json
import os
import sys
import time

os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")


def stand_in_for_xformers():
    """
    SAM Audio's encoder imports xformers' attention kernels (made for Nvidia cards) but, on a Mac, runs PyTorch's own
    attention ("sdpa"). The xformers that installs here has no kernels, so its import fails: a stand-in with the two
    names it imports lets the rest load. Anything that really calls it fails loudly.
    """
    import types

    ops = types.ModuleType("xformers.ops")

    class AttentionBias:  # only used in isinstance checks on the fmha path
        pass

    def unavailable(*_a, **_k):
        raise RuntimeError("xformers attention is not available on this Mac")

    fmha = types.ModuleType("xformers.ops.fmha")
    fmha.memory_efficient_attention = unavailable
    fmha.AttentionBias = AttentionBias
    ops.AttentionBias = AttentionBias
    ops.fmha = fmha
    ops.memory_efficient_attention = unavailable
    try:
        import xformers  # noqa: F401
    except Exception:
        sys.modules["xformers"] = types.ModuleType("xformers")
    sys.modules["xformers.ops"] = ops
    sys.modules["xformers.ops.fmha"] = fmha
    sys.modules["xformers"].ops = ops


def say(msg):
    print(f"step {msg}", flush=True)


def main():
    job = json.loads(sys.argv[1])
    t0 = time.time()
    import torch
    import torchaudio

    stand_in_for_xformers()
    from sam_audio import SAMAudio, SAMAudioProcessor

    model_id = job.get("model") or "facebook/sam-audio-small"
    say("loading the model")
    model = SAMAudio.from_pretrained(model_id)
    processor = SAMAudioProcessor.from_pretrained(model_id)
    model = model.eval()

    text = (job.get("text") or "").strip().lower() or "sound effect"
    spans = [s for s in (job.get("spans") or []) if isinstance(s, (list, tuple)) and len(s) == 2 and s[1] > s[0]]
    kw = {"audios": [job["audio"]], "descriptions": [text]}
    if spans:
        kw["anchors"] = [[["+", float(a), float(b)] for a, b in spans]]

    def run(device):
        torch.manual_seed(int(job.get("seed") or 0))
        m = model.to(device)
        batch = processor(**kw).to(device)
        with torch.inference_mode():
            return m.separate(batch, predict_spans=False, reranking_candidates=1)

    device = "mps" if torch.backends.mps.is_available() else "cpu"
    say(f"listening for {text} on the {'graphics chip' if device == 'mps' else 'processor'}")
    try:
        result = run(device)
    except Exception as e:  # an operation the graphics chip cannot do: the processor can
        if device == "cpu":
            raise
        say(f"the graphics chip could not ({type(e).__name__}), on the processor instead")
        device = "cpu"
        result = run(device)

    rate = processor.audio_sampling_rate

    def save(path, wave):
        w = wave.detach().float().cpu()
        if w.dim() == 1:
            w = w.unsqueeze(0)
        elif w.dim() == 3:
            w = w[0]
        torchaudio.save(path, w, rate)

    save(job["out"], result.target)
    if job.get("rest"):
        save(job["rest"], result.residual)
    print(json.dumps({"out": job["out"], "rest": job.get("rest"), "rate": rate, "device": device, "seconds": round(time.time() - t0, 1)}), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        msg = str(e)
        # the weights are gated: say what is missing in plain words
        if any(k in msg for k in ("401", "403", "gated", "GatedRepo", "restricted", "authenticated", "Access to model")):
            print(json.dumps({"error": "access", "detail": msg[:300]}), flush=True)
        else:
            print(json.dumps({"error": "failed", "detail": f"{type(e).__name__}: {msg[:300]}"}), flush=True)
        sys.exit(1)
