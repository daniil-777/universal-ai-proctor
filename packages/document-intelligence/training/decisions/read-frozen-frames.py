"""Offline experiment input. Validate frozen Cueveris frames and OCR the latest image at each annotated time."""
import argparse
import concurrent.futures
import hashlib
import json
import shutil
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("scenario_root", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
if not shutil.which("tesseract"):
    raise SystemExit("Install a local Tesseract CLI with English data before running this experiment.")
root = args.scenario_root
bank = json.loads((root / "qa/recognition-question-bank.json").read_text())
pack = json.loads((root / "qa/adaptive-v2-frame-pack.json").read_text())
cases = {case["id"]: case for case in bank["cases"] if case["channel"] == "stage"}

def observe(case):
    expected = cases[case["id"]]
    frame = max((f for f in case["frames"] if f["timestamp_s"] <= expected["timestamp_s"] + 0.05),
                key=lambda f: f["timestamp_s"])
    image = root / frame["file"]
    data = image.read_bytes()
    if hashlib.sha256(data).hexdigest() != frame["sha256"]:
        raise ValueError("Frozen frame changed: " + str(image))
    result = subprocess.run(["tesseract", str(image), "stdout", "-l", "eng", "--psm", "11"],
                            check=True, capture_output=True, timeout=35)
    return {"id":case["id"], "frameHash":frame["sha256"], "seconds":frame["timestamp_s"],
            "text":result.stdout.decode("utf-8", errors="replace").strip()}

with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    observations = list(pool.map(observe, [c for c in pack["cases"] if c["id"] in cases]))
report = {"ocrEngine":subprocess.check_output(["tesseract","--version"],text=True).splitlines()[0], "frames":observations}
args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False))
print("Checked and read", len(observations), "frames.")
