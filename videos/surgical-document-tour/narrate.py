"""Synthesize the English commentary and timed captions using local Kokoro ONNX weights."""
import argparse
import json
import re
import wave
from pathlib import Path

import numpy as np
import onnxruntime as ort
from kokoro_onnx import Kokoro

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("work", type=Path)
parser.add_argument("model")
parser.add_argument("voices")
args = parser.parse_args()
args.work.mkdir(exist_ok=True, parents=True)
assets = root.parents[1] / "frontend/src/assets/surgical-case"
options = ort.SessionOptions()
options.intra_op_num_threads = 3
options.inter_op_num_threads = 1
voice = Kokoro.from_session(ort.InferenceSession(args.model, options, providers=["CPUExecutionProvider"]), args.voices)
sample_rate = 24000
cursor = 0
timeline = []
vtt = ["WEBVTT", ""]
transcript = ["Cueveris | Surgical document walkthrough", "", "Simulated laparoscopic cholecystectomy", ""]
def stamp(samples):
    ms = round(samples * 1000 / sample_rate)
    return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}"

for i, (title, *sentences) in enumerate(json.loads((root / "narration.json").read_text())):
    start = cursor
    parts = [np.zeros(9600, dtype=np.float32)]
    cursor += len(parts[0])
    transcript += [stamp(start)[:8] + "  " + title, " ".join(sentences), ""]
    for line in sentences:
        for sentence in re.split(r"(?<=[.!?])\s+", line):
            audio, rate = voice.create(sentence, voice="af_heart", speed=1.02, lang="en-us")
            assert rate == sample_rate
            words = sentence.split()
            groups = np.array_split(words, max(1, (len(words) + 10) // 11))
            used = 0
            for group in groups:
                end = used + len(group)
                vtt += [stamp(cursor + len(audio)*used/len(words)) + " --> " + stamp(cursor + len(audio)*end/len(words)), " ".join(group), ""]
                used = end
            parts.extend([audio, np.zeros(6500, dtype=np.float32)])
            cursor += len(audio) + 6500
    parts.append(np.zeros(8400, dtype=np.float32))
    cursor += len(parts[-1])
    with wave.open(str(args.work / f"voice-{i}.wav"), "wb") as out:
        out.setparams((1, 2, rate, 0, "NONE", "uncompressed"))
        out.writeframes((np.clip(np.concatenate(parts), -1, 1)*32767).astype("<i2").tobytes())
    timeline.append({"title": title, "seconds": (cursor-start)/sample_rate})
    print(title, timeline[-1]["seconds"], flush=True)
(assets / "case-walkthrough.vtt").write_text("\n".join(vtt).rstrip() + "\n")
(assets / "case-transcript.txt").write_text("\n".join(transcript) + "\nIllustrations courtesy of the National Institute of Diabetes and Digestive and Kidney Diseases, National Institutes of Health.\n")
elapsed = 0
chapters = []
for row in timeline:
    chapters.append({"title": row["title"], "start": round(elapsed, 3)})
    elapsed += row["seconds"]
(assets / "case-chapters.json").write_text(json.dumps(chapters, indent=2) + "\n")
(args.work / "timeline.json").write_text(json.dumps(timeline, indent=2))
