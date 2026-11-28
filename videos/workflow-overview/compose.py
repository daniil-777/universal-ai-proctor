"""Composite the five-chapter homepage film from the Blender plates, then encode two H.264 sizes.

python compose.py WORK_DIRECTORY [--proof]
Requires Pillow and ffmpeg. --proof renders only the representative chapter posters.
The field-neutral footage in the player is an original moving registration study.
"""

import functools
import json
import math
from pathlib import Path
import subprocess
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "frontend/src/assets/workflow-overview"
CHAPTERS = json.loads((OUT / "chapters.json").read_text())
W, H, FPS, SECONDS = 960, 568, 24, 24
PROOFS = (1.5, 6.7, 11.2, 16.9, 22.6)
WORK = Path(sys.argv[1])
INTER = ROOT / "videos/cueveris-leica-workflow-demo/public/inter.ttf"
BOLD = ROOT / "backend/src/media/fonts/DejaVuSans-Bold.ttf"
LIME = (210, 251, 145)


def ramp(x, a, b):
    u = max(0, min(1, (x - a) / (b - a)))
    return u * u * (3 - 2 * u)


def mix(a, b, t):
    return a + (b - a) * t


@functools.lru_cache(maxsize=64)
def font(size, bold=False):
    return ImageFont.truetype(str(BOLD if bold else INTER), size)


def text(draw, x, y, value, size, fill, bold=False):
    draw.text(
        (round(x), round(y)), value, font=font(size, bold), fill=fill, anchor="lt"
    )


def gradient(w, h, base, spots):
    thumb = Image.new("RGB", (150, 96))
    pixels = []
    for y in range(96):
        for x in range(150):
            rgb = list(base)
            for px, py, rx, ry, amount in spots:
                weight = math.exp(
                    -(((x / 150 - px) / rx) ** 2 + ((y / 96 - py) / ry) ** 2)
                )
                rgb = [a + b * weight for a, b in zip(rgb, amount)]
            pixels.append(tuple(max(0, min(255, int(v))) for v in rgb))
    thumb.putdata(pixels)
    return thumb.resize((w, h), Image.Resampling.BICUBIC).convert("RGBA")


def load_plate(name):
    im = Image.open(WORK / (name + ".png")).convert("RGBA")
    bounds = im.getchannel("A").getbbox()
    return im.crop(bounds)


def paste(canvas, asset, cx, cy, width, alpha=1, angle=0):
    if alpha < 0.008 or width < 2:
        return
    width = max(1, round(width))
    scaled = asset.resize(
        (width, max(1, round(width * asset.height / asset.width))),
        Image.Resampling.LANCZOS,
    )
    if abs(angle) > 0.06:
        scaled = scaled.rotate(angle, Image.Resampling.BICUBIC, expand=True)
    if alpha < 0.999:
        scaled.putalpha(scaled.getchannel("A").point(lambda v: int(v * max(0, alpha))))
    canvas.alpha_composite(
        scaled, (round(cx - scaled.width / 2), round(cy - scaled.height / 2))
    )


def rounded(im, r):
    mask = Image.new("L", im.size)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, im.width - 1, im.height - 1), r, fill=255
    )
    im.putalpha(mask)
    return im


def shadow(im, xy, radius, opacity=100):
    plate = Image.new("RGBA", im.size)
    ImageDraw.Draw(plate).ellipse(xy, fill=(0, 8, 6, opacity))
    im.alpha_composite(plate.filter(ImageFilter.GaussianBlur(radius)))


BACKGROUND = gradient(
    W,
    H,
    (11, 19, 20),
    [(0.57, 0.52, 0.38, 0.49, (24, 41, 36)), (0.83, 0.22, 0.26, 0.29, (5, 13, 16))],
)
FLOOR = gradient(
    680,
    302,
    (137, 157, 151),
    [(0.33, 0.1, 0.52, 0.72, (84, 85, 76)), (0.8, 0.9, 0.64, 0.47, (-22, -20, -18))],
)
PAPERS, SCANNER, OPTIC, SPECIMEN = [
    load_plate(n) for n in ("papers", "extractor", "optic", "specimen")
]


def source_frame(u):
    im = FLOOR.copy()
    d = ImageDraw.Draw(im)
    d.line([(-15, 240), (690, 106)], fill="#a4afa8", width=1)
    d.line([(-10, 269), (690, 135)], fill="#bbc3b9", width=1)
    # The target and a moving physical tile give the onscreen guidance a visible reference.
    x = mix(276, 390, ramp(u, 0, 5.5))
    y = 143 + math.cos(u * 0.7) * 10
    shadow(im, (x - 99, y + 45, x + 137, y + 72), 13, 86)
    paste(im, SPECIMEN, x, y, 265 + 8 * math.sin(0.9 * u), 1, -11 + u * 3.6)
    d = ImageDraw.Draw(im)
    for a, b, dx, dy in [
        (x - 162, y - 94, 1, 1),
        (x + 162, y - 94, -1, 1),
        (x - 162, y + 91, 1, -1),
        (x + 162, y + 91, -1, -1),
    ]:
        d.line([(a + dx * 18, b), (a, b), (a, b + dy * 16)], fill="#314f48", width=2)
    return im


SAMPLES = [source_frame(i) for i in (0, 2.5, 5.2)]


def product(u):
    u = min(max(u, 0), 5.5)
    width, height = 700, 399
    im = Image.new("RGBA", (width, height), (18, 27, 29))
    d = ImageDraw.Draw(im)
    d.ellipse((20, 13, 34, 27), outline=LIME, width=2)
    text(d, 44, 9, "Cueveris", 21, "#f2f5ee", True)
    text(d, 529, 13, "Video workspace", 16, "#d3dfd7")
    im.alpha_composite(source_frame(u), (10, 40))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((28, 56, 126, 83), 9, fill="#203332")
    text(d, 42, 62, f"00:{int(u):02d}", 18, "#ffffff")
    d.rounded_rectangle((24, 255, 476, 329), 12, fill="#142322")
    d.ellipse((39, 270, 47, 278), fill=LIME)
    text(d, 57, 266, "CURRENT STAGE", 14, "#c1dbb5", True)
    text(
        d,
        38,
        291,
        "Compare the view with the guide" if u >= 2.2 else "Find the reference in view",
        22,
        "#ffffff",
        True,
    )
    d.rounded_rectangle((22, 362, 680, 369), 4, fill="#52625b")
    d.rounded_rectangle((22, 362, 44 + int(630 * u / 5.5), 369), 4, fill=LIME)
    d.rounded_rectangle((1, 1, width - 2, height - 2), 20, outline="#84948e", width=2)
    return rounded(im, 20)


def report():
    im = Image.new("RGBA", (480, 395), "#eff2e9")
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((1, 1, 478, 393), 15, outline="#a4b5a5", width=2)
    text(d, 29, 28, "Cueveris", 19, "#1b3027", True)
    text(d, 306, 28, "REVIEW COPY", 14, "#4e6455", True)
    text(d, 27, 75, "Session report", 43, "#12251e", True)
    text(d, 29, 141, "Stage timeline", 20, "#2f4437", True)
    x = 30
    for length, tint in [
        (92, "#1c3830"),
        (111, "#5f8773"),
        (56, "#a4c39a"),
        (122, "#c6d9ae"),
    ]:
        d.rounded_rectangle((x, 180, x + length, 195), 5, fill=tint)
        x += length + 5
    d.line((29, 225, 449, 225), fill="#bfccbf")
    im.alpha_composite(
        rounded(SAMPLES[2].resize((109, 66), Image.Resampling.LANCZOS), 7), (29, 247)
    )
    text(d, 154, 251, "Frame evidence", 21, "#22362b", True)
    text(d, 154, 283, "Linked to the source guide", 17, "#4a6050")
    d.line((29, 335, 449, 335), fill="#bfccbf")
    text(d, 29, 353, "Reviewer notes", 19, "#344a3b")
    return rounded(im, 15)


REPORT = report()


def path(t, variant):
    # The beams converge at the current module instead of tracing unrelated random paths.
    return -90 + 1140 * t, 333 + (variant - 1) * 17 + 63 * math.sin(
        2 * math.pi * t - 0.42 + variant * 0.075
    ) + 12 * math.sin(4 * math.pi * t)


def signal(canvas, now, strength):
    layer = Image.new("RGBA", (W, H))
    draw = ImageDraw.Draw(layer)
    for k, color in enumerate([(121, 208, 181), (199, 250, 134), (114, 172, 187)]):
        points = [path(i / 140, k) for i in range(141)]
        draw.line(points, fill=(*color, round(64 * strength)), width=2)
        for n in range(2):
            tip = (now * 0.228 + n * 0.5 + k * 0.067) % 1
            for j in range(9):
                p = tip - 0.011 * j
                if p < 0.014:
                    continue
                draw.line(
                    [path(p - 0.011, k), path(p, k)],
                    fill=(*color, int(210 * (1 - j / 10) * strength)),
                    width=2 if j > 4 else 3,
                )
            x, y = path(tip, k)
            draw.ellipse(
                (x - 3, y - 3, x + 3, y + 3),
                fill=(238, 255, 207, round(238 * strength)),
            )
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(6)))
    canvas.alpha_composite(layer)


def bridge(canvas, now, opacity, extracting):
    """Carry visible pieces of evidence between the input object and the active module."""
    if opacity < 0.01:
        return
    layer = Image.new("RGBA", canvas.size)
    d = ImageDraw.Draw(layer)

    def point(u, lane):
        return 208 + 319 * u, 300 - 51 * math.sin(u * math.pi) + (lane - 1) * 12

    for lane in range(3):
        d.line(
            [point(i / 75, lane) for i in range(76)],
            fill=(172, 218, 173, int(opacity * 107)),
            width=2,
        )
        phase = (now * 0.45 + lane / 3) % 1
        for j in range(10):
            end = phase - j * 0.011
            if end <= 0.011:
                continue
            d.line(
                [point(end - 0.011, lane), point(end, lane)],
                fill=(208, 255, 145, int((1 - j / 11) * opacity * 254)),
                width=4,
            )
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(5)))
    canvas.alpha_composite(layer)
    if not extracting:
        return
    for i, label in enumerate(("Text", "Figure", "Step")):
        u = (now * 0.24 + i / 3) % 1
        alpha = opacity * ramp(u, 0, 0.16) * (1 - ramp(u, 0.79, 1))
        if alpha < 0.015:
            continue
        x, y = point(u, 0)
        chip = Image.new("RGBA", (78, 34))
        d = ImageDraw.Draw(chip)
        d.rounded_rectangle(
            (1, 1, 76, 32), 10, fill="#233c33", outline="#87a982", width=1
        )
        text(d, 10, 7, label, 17, "#e1f7cb", True)
        paste(canvas, chip, x, y - 32, 77, alpha)


def scan_paper(canvas, now, cx, cy, width):
    intensity = ramp(now, 0.65, 1.23) * (1 - ramp(now, 3.2, 4.16))
    if not intensity:
        return
    y = cy + mix(-0.12, 0.20, ramp(now, 0.7, 3.5)) * width
    layer = Image.new("RGBA", canvas.size)
    d = ImageDraw.Draw(layer)
    d.line(
        [(cx - 0.13 * width, y + 4), (cx + 0.21 * width, y - 9)],
        fill=(211, 255, 149, round(224 * intensity)),
        width=4,
    )
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(5)))
    canvas.alpha_composite(layer)


def render(now):
    canvas = BACKGROUND.copy()
    a, b, c, e = (
        ramp(now, step["start"] - 0.72, step["start"] + 0.56) for step in CHAPTERS[1:]
    )
    shadow(canvas, (236, 412, 813, 508), 32, 118)
    signal(
        canvas,
        now,
        0.67
        + 0.3
        * max(
            math.sin(math.pi * a), math.sin(math.pi * b), math.sin(math.pi * c), 0.22
        ),
    )
    bridge(canvas, now, a * (1 - c), b < 0.5)
    bridge(canvas, now + 1, e * 0.9, False)
    bob = math.sin(now * 1.12) * 4
    # Spatial continuity: the large outgoing object becomes the small input to its successor.
    if b < 1:
        paste(
            canvas,
            PAPERS,
            mix(494, 157, a) - 160 * b,
            mix(276, 268, a) + bob,
            mix(638, 215, a),
            1 - b,
            mix(1.2, 8, a) + math.sin(now * 0.68) * 0.65,
        )
        scan_paper(
            canvas, now, mix(494, 157, a), mix(276, 268, a) + bob, mix(638, 215, a)
        )
    if a > 0 and c < 1:
        paste(
            canvas,
            SCANNER,
            mix(956, 596, a) - 437 * b - 164 * c,
            265 + bob,
            mix(186, 476, a) - 272 * b,
            a * (1 - c),
            mix(-6, 1, a) + math.sin(now * 0.68) * 0.8,
        )
    if b > 0 and c < 1:
        for i, sample in enumerate(SAMPLES):
            frame = rounded(sample.resize((111, 57), Image.Resampling.LANCZOS), 7)
            paste(
                canvas,
                frame,
                257 + i * 59,
                335 - i * 18,
                93 + i * 9,
                b * (1 - c) * 0.96,
                -6 + i * 4,
            )
    if b > 0 and c < 1:
        paste(
            canvas,
            OPTIC,
            mix(938, 620, b) - 447 * c,
            257 + bob,
            mix(182, 437, b) - 261 * c,
            b * (1 - c),
            -1 + math.sin(now * 0.8),
        )
    if c > 0:
        player = product(now - CHAPTERS[3]["start"])
        paste(
            canvas,
            player,
            mix(881, 495, c) - 260 * e,
            mix(277, 297, e),
            mix(233, 797, c) - 404 * e,
            c * (1 - e * 0.49),
            -4 * e,
        )
    if e > 0:
        paste(
            canvas,
            REPORT,
            mix(893, 589, e),
            275 + bob * 0.52,
            mix(250, 488, e),
            e,
            mix(-7, 1.1, e),
        )
    return canvas.convert("RGB")


def encode():
    master = OUT / "workflow-overview.mp4"
    common = [
        "-an",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "slow",
        "-threads",
        "4",
        "-g",
        "36",
        "-force_key_frames",
        ",".join(str(c["start"]) for c in CHAPTERS),
        "-movflags",
        "+faststart",
    ]
    call = [
        "ffmpeg",
        "-loglevel",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{W}x{H}",
        "-r",
        str(FPS),
        "-i",
        "-",
    ]
    with subprocess.Popen(
        call + common + ["-crf", "21", str(master)], stdin=subprocess.PIPE
    ) as ff:
        for i in range(FPS * SECONDS):
            ff.stdin.write(render(i / FPS).tobytes())
        ff.stdin.close()
        if ff.wait():
            raise RuntimeError("Desktop film encoding failed.")
    subprocess.run(
        [
            "ffmpeg",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(master),
            "-vf",
            "scale=600:-2:flags=lanczos",
        ]
        + common
        + ["-crf", "22", str(OUT / "workflow-overview-small.mp4")],
        check=True,
    )


if __name__ == "__main__":
    for chapter, sec in zip(CHAPTERS, PROOFS, strict=True):
        frame = render(sec)
        name = chapter["id"]
        frame.save(OUT / (name + ".webp"), quality=89, method=6)
        frame.resize((480, 284), Image.Resampling.LANCZOS).save(
            OUT / (name + "-small.webp"), quality=86, method=6
        )
    if "--proof" not in sys.argv:
        encode()
