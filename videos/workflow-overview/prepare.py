"""Create the three original paper textures for the workflow film (Python 3 + Pillow)."""

from math import cos, pi, sin
from pathlib import Path
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
INTER = ROOT / "videos/cueveris-leica-workflow-demo/public/inter.ttf"
BOLD = ROOT / "backend/src/media/fonts/DejaVuSans-Bold.ttf"


def label(draw, xy, text, size, color, bold=False):
    draw.text(
        xy,
        text,
        font=ImageFont.truetype(str(BOLD if bold else INTER), size),
        fill=color,
        anchor="lt",
    )


def textures(work):
    work.mkdir(parents=True, exist_ok=True)
    ink, muted = "#162320", "#53615c"
    for kind, base in [
        ("instruction", "#f5f3e9"),
        ("drawing", "#203c3e"),
        ("sheet", "#d9edb3"),
    ]:
        paper = Image.new("RGB", (760, 962), base)
        d = ImageDraw.Draw(paper)
        color = "#e3f9ee" if kind == "drawing" else ink
        label(d, (48, 48), "Cueveris", 34, color, True)
        d.line((49, 112, 709, 112), fill=color, width=2)
        if kind == "instruction":
            label(d, (47, 151), "Process", 95, ink)
            label(d, (47, 250), "brief", 95, ink)
            d.rectangle((49, 386, 710, 700), fill="#1c3332")
            # A single contour study also appears on the drawing and in the sample viewport.
            for i in range(33):
                pts = []
                for j in range(161):
                    p = j / 160 * 2 * pi
                    pts.append(
                        (
                            379 + 168 * cos(p) + 43 * sin(2 * p) + i * 2 - 28,
                            536 + 56 * sin(p) + 45 * cos(p) * sin(p) + i * 3 - 42,
                        )
                    )
                d.line(pts, fill=("#d5f3a7" if i % 4 == 0 else "#91c7b2"), width=2)
            label(d, (50, 743), "Sequence and checkpoints", 30, ink)
            for i, length in enumerate([578, 500, 366]):
                y = 808 + i * 23
                d.rounded_rectangle(
                    (51, y, 51 + length, y + 5), radius=2, fill="#aab5a9"
                )
        elif kind == "drawing":
            label(d, (46, 154), "Flow diagram", 62, color)
            for x in range(48, 710, 27):
                d.line((x, 290, x, 792), fill="#365454")
            for y in range(290, 792, 27):
                d.line((48, y, 710, y), fill="#365454")
            path = [
                (137, 412),
                (302, 412),
                (302, 632),
                (511, 632),
                (511, 498),
                (627, 498),
            ]
            d.line(path, fill="#caeda7", width=6)
            for x, y in [path[i] for i in [0, 2, 4, 5]]:
                d.ellipse(
                    (x - 24, y - 24, x + 24, y + 24),
                    fill="#264347",
                    outline=color,
                    width=3,
                )
            label(d, (50, 821), "PROCESS LOGIC", 22, color, True)
        else:
            label(d, (48, 152), "Stage", 85, ink)
            label(d, (48, 242), "checklist", 85, ink)
            for i, text in enumerate(
                [
                    "Source in view",
                    "Check the stage",
                    "Review the cue",
                    "Record evidence",
                    "Reviewer notes",
                ]
            ):
                y = 391 + 78 * i
                d.rounded_rectangle((49, y, 79, y + 30), radius=4, outline=ink, width=2)
                label(d, (103, y), text, 31, ink)
                d.line((50, y + 52, 710, y + 52), fill="#9eaf8c")
        d.line((50, 895, 710, 895), fill=color)
        label(d, (50, 917), "WORKFLOW DOCUMENTS", 17, color, True)
        paper.save(work / (kind + ".png"))


if __name__ == "__main__":
    textures(Path(sys.argv[1]))
