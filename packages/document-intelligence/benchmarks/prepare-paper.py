"""Build reproducible local evaluations from photographed paper and independent annotations.

Use Python with pyarrow and Pillow. Supply the four original Parquet shards described
in PAPER_DATA below, renamed to their short keys. No benchmark images, annotations
or model inputs are uploaded. Only per-document aggregate scores belong in a report.
"""
import argparse
import hashlib
import io
import os
import shutil
import tempfile
import urllib.request
import json
from collections import defaultdict
from pathlib import Path

from PIL import Image
import pyarrow.parquet as parquet

GNHK = "https://huggingface.co/datasets/radhakrishnadeshpande/gnhk-pagelevel/resolve/0189a76ad06a7df77f21b1fb6fb1fd12414b00f3/data/"
CORD = "https://huggingface.co/datasets/naver-clova-ix/cord-v2/resolve/7f0115a4b758a71d6473b8d085751692da2fef98/data/"
PAPER_DATA = {
    "hand-dev": (GNHK + "train-00000-of-00002.parquet", [0, 31, 62, 93, 124, 155]),
    "hand-test": (GNHK + "test-00000-of-00001.parquet", [5, 32, 59, 86, 113, 140]),
    "receipt-dev": (CORD + "validation-00000-of-00001-cc3c5779fe22e8ca.parquet", list(range(0, 100, 13))),
    "receipt-test": (CORD + "test-00000-of-00001-9c204eb3f4e11791.parquet", list(range(5, 100, 13))),
}

SHARD_HASHES = {
    "hand-dev": "2d82b8bc074c198b32db3f8eb008bf1d4c1d432590b946b64a08c2d15f48fff3",
    "hand-test": "0394cdaad9ef1254c752dd5a0c016784041af3c58d29ee537a8869b6c8e48922",
    "receipt-dev": "0d0f6dac11fdcc549de2746aa9f53136a3bc22a2a1aff2b0b847f7622ad60c15",
    "receipt-test": "51c65f1788faff392abe2a0b55b023eb23e9be551c509138eaa3a832514224e7"
}


def handwritten(row, image, out, prefix):
    """Keep individual word boxes for page scoring and two clean annotated lines for diagnosis."""
    size = image.size
    groups = defaultdict(list)
    words = []
    for item in json.loads(row["annotations"]):
        poly = item["polygon"]
        xs = [poly[f"x{i}"] / size[0] for i in range(4)]
        ys = [poly[f"y{i}"] / size[1] for i in range(4)]
        box = [max(0, min(xs)), max(0, min(ys)), min(1, max(xs)), min(1, max(ys))]
        text = item["text"].strip()
        target = item["type"] == "H" and text and not text.startswith("%")
        word = {"text": text, "box": box}
        groups[item["line_idx"]].append((word, target))
        if target:
            words.append(word)

    eligible = []
    for idx, group in sorted(groups.items()):
        if not 2 <= len(group) <= 13 or not all(target for _, target in group):
            continue
        ordered = sorted((word for word, _ in group), key=lambda word: word["box"][0])
        boxes = [word["box"] for word in ordered]
        x, y = min(b[0] for b in boxes), min(b[1] for b in boxes)
        r, btm = max(b[2] for b in boxes), max(b[3] for b in boxes)
        height = (btm-y) * size[1]
        if height < 8 or not 1.7 <= (r-x)*size[0] / height <= 30:
            continue
        # Skip lines whose crop contains significant ink assigned to a different line.
        if any(min(btm, b[3])-max(y, b[1]) > .35*(b[3]-b[1]) and
               min(r, b[2])-max(x, b[0]) > .35*(b[2]-b[0])
               for other, items in groups.items() if other != idx for word, _ in items
               for b in [word["box"]] if b[3] > b[1] and b[2] > b[0]):
            continue
        pad = max(2, round(.10*height))
        rect = (max(0, int(x*size[0])-pad), max(0, int(y*size[1])-pad),
                min(size[0], round(r*size[0])+pad), min(size[1], round(btm*size[1])+pad))
        eligible.append((idx, rect, " ".join(word["text"] for word in ordered)))
    crops = []
    for i in sorted({0, len(eligible)//2}) if eligible else []:
        idx, rect, expected = eligible[i]
        file = f"{prefix}-line-{idx}.png"
        image.crop(rect).save(out / file)
        crops.append({"file": file, "text": expected})
    return {"words": words, "lines": crops}


def receipt(row):
    """Score complete printed label/amount pairs in CORD's annotated summary rows."""
    groups = defaultdict(list)
    for line in json.loads(row["ground_truth"])["valid_line"]:
        if line["category"].startswith(("total.", "sub_total.")):
            for word in line["words"]:
                groups[(line["category"], word["row_id"])].append(word)
    pairs = []
    for words in groups.values():
        words.sort(key=lambda w: w["quad"]["x1"])
        label = " ".join(w["text"] for w in words if w["is_key"])
        value = " ".join(w["text"] for w in words if not w["is_key"])
        if label.strip() and value.strip():
            pairs.append({"label": label.strip(), "value": value.strip()})
    return {"pairs": pairs}


def verify(path, expected):
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if digest != expected:
        raise ValueError(f"Unexpected content in {path.name}. Check the pinned source revision.")


def get_shard(path, key, url, download):
    if path.exists() or not download:
        verify(path, SHARD_HASHES[key])
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".part", delete=False) as f:
        temp = Path(f.name)
    try:
        with urllib.request.urlopen(url, timeout=180) as response, temp.open("wb") as f:
            shutil.copyfileobj(response, f, length=1024*1024)
        verify(temp, SHARD_HASHES[key])
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shards", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--split", choices=PAPER_DATA, action="append")
    parser.add_argument("--download", action="store_true", help="Fetch missing revision-pinned public shards")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for key in args.split or PAPER_DATA:
        url, indices = PAPER_DATA[key]
        src = args.shards / (key + ".parquet")
        get_shard(src, key, url, args.download)
        rows = []
        pos = 0
        for batch in parquet.ParquetFile(src).iter_batches(batch_size=4):
            for idx in indices:
                if not pos <= idx < pos + len(batch):
                    continue
                row = batch.slice(idx-pos, 1).to_pylist()[0]
                raw = row["image"]["bytes"]
                img = Image.open(io.BytesIO(raw))
                if img.getexif().get(274, 1) != 1:
                    raise ValueError("A source with EXIF rotation requires label coordinate verification")
                prefix = f"{key}-{idx:03d}"
                file = prefix + (".png" if img.format == "PNG" else ".jpg")
                (args.out / file).write_bytes(raw)
                details = handwritten(row, img, args.out, prefix) if key.startswith("hand") else receipt(row)
                rows.append({"row": idx, "file": file, "sha256": hashlib.sha256(raw).hexdigest(), **details})
            pos += len(batch)
            if pos > max(indices):
                break
        if [r["row"] for r in rows] != indices:
            raise ValueError("Source split has changed")
        result = {"source": url, "split": key, "rows": rows}
        (args.out / (key + ".json")).write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        print(key, len(rows), "pages", sum(len(r.get("lines", [])) for r in rows), "line crops")


if __name__ == "__main__":
    main()

