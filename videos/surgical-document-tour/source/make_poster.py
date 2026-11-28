"""Compose the homepage cover from the actual case documents. Requires Pillow and pdftoppm."""
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

assets = Path(__file__).resolve().parents[3] / "frontend/src/assets/surgical-case"
W, H = 1280, 770
bg = Image.new("RGBA", (W, H))
draw = ImageDraw.Draw(bg)
for y in range(H):
    f = y / H
    draw.line((0, y, W, y), fill=(int(37-20*f), int(50-27*f), int(96-49*f), 255))
for x in range(-800, W, 80):
    draw.line((x, H, x+H, 0), fill=(45, 59, 108), width=1)
for y in range(50, H, 80):
    draw.line((0, y, W, y), fill=(42, 56, 100), width=1)

def sheet(im, width, angle, x, y):
    height = round(im.height * width/im.width)
    img = im.convert("RGBA").resize((width,height), Image.Resampling.LANCZOS)
    img = img.rotate(angle, Image.Resampling.BICUBIC, expand=True)
    shade = Image.new("RGBA", (W,H), (0,0,0,0))
    shade.paste((0,15,19,195),(x+4,y+18,x+4+img.width,y+18+img.height),img)
    bg.alpha_composite(shade.filter(ImageFilter.GaussianBlur(18)))
    bg.alpha_composite(img,(x,y))

with tempfile.TemporaryDirectory() as tmp:
    def pdf(name, page, width):
        output = str(Path(tmp) / name)
        subprocess.run(["pdftoppm","-f",str(page),"-l",str(page),"-singlefile","-scale-to",str(width),"-png",str(assets / (name+".pdf")),output],check=True)
        return Image.open(output+".png")
    sheet(pdf("specimen-handover", 1, 780), 420, -15, 745, 120)
    sheet(Image.open(assets/"theatre-observation-scan.jpg"), 432, -7, 557, 105)
    sheet(pdf("operative-teaching-brief", 2, 1280), 566, 7, 118, 52)
bg.convert("RGB").save(assets/"case-poster.jpg", quality=89, optimize=True)
