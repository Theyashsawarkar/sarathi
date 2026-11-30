"""Sārathi's resident Piper voice: one process, voices loaded once and kept.

The daemon starts it on the first reply it speaks (with the Python of the
piper-tts install) and keeps it, so a reply costs only synthesis, not the
~0.5 s of loading an ONNX voice each time.

Protocol, one JSON object per line:
  in:  {"id": 1, "text": "...", "model": "/path/voice.onnx", "speaker": 10,
        "length": 1.0, "out": "/path/out.wav", "sentences": false}
  out: {"id": 1, "ok": true, "ms": 312, "seconds": 4.2}
       with "sentences": true, one {"id": 1, "part": n, "path": "..."} line
       per sentence first (each its own WAV, so playing can start early),
       then the final line (the whole reply in "out" too).
  err: {"id": 1, "ok": false, "error": "..."}
"""
import json
import sys
import time
import wave

from piper import PiperVoice, SynthesisConfig

voices = {}


def voice(path):
    v = voices.get(path)
    if v is None:
        v = voices[path] = PiperVoice.load(path)
    return v


def write(path, rate, chunks):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        for c in chunks:
            w.writeframes(c)


def say(req):
    t0 = time.monotonic()
    v = voice(req["model"])
    cfg = SynthesisConfig(
        speaker_id=req.get("speaker"),
        length_scale=req.get("length"),
        noise_scale=req.get("noise"),
        noise_w_scale=req.get("noiseW"),
    )
    rate = v.config.sample_rate
    whole = []
    part = 0
    for chunk in v.synthesize(req["text"], syn_config=cfg):
        pcm = chunk.audio_int16_bytes
        whole.append(pcm)
        if req.get("sentences"):
            p = f"{req['out'][:-4]}.{part}.wav"
            write(p, rate, [pcm])
            print(json.dumps({"id": req["id"], "part": part, "path": p}), flush=True)
            part += 1
    write(req["out"], rate, whole)
    frames = sum(len(c) for c in whole) // 2
    return {"ms": round((time.monotonic() - t0) * 1000), "seconds": round(frames / rate, 2)}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            print(json.dumps({"id": rid, "ok": True, **say(req)}), flush=True)
        except Exception as e:  # one bad request must not end the voice
            print(json.dumps({"id": rid, "ok": False, "error": str(e)}), flush=True)


if __name__ == "__main__":
    main()
