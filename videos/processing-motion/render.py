"""Render Cueveris's two seamless 4-second interface films and reduced-motion posters.

Run with Python 3, Pillow and the ffmpeg CLI. The source is drawn at double
resolution for clean edges. The films contain illustrative geometry only.
"""
from math import cos, pi, sin
from pathlib import Path
from subprocess import PIPE, Popen

from PIL import Image, ImageDraw

W, H, SCALE = 512, 208, 2
FPS, SECONDS = 24, 4
OUT = Path(__file__).resolve().parents[2] / "frontend/src/assets/processing"
NAVY = (12, 20, 40)
INK = (30, 48, 85)
ICE = (183, 220, 255)
MINT = (136, 234, 219)


def mix(a, b, t):
    t = max(0, min(1, t))
    return tuple(round(i + (j-i)*t) for i, j in zip(a, b))


def points(values):
    return tuple(round(v*SCALE) for v in values)


class Scene:
    def __init__(self, image):
        self.image = image
        self.draw = ImageDraw.Draw(image)

    def rect(self, bounds, color, radius=0, stroke=None, width=1):
        self.draw.rounded_rectangle(points(bounds), radius=round(radius*SCALE),
                                    fill=color, outline=stroke, width=round(width*SCALE))

    def line(self, coords, color, width=1):
        self.draw.line(points(coords), fill=color, width=round(width*SCALE), joint="curve")

    def poly(self, coords, color):
        self.draw.polygon(points(coords), fill=color)

    def dot(self, x, y, r, color):
        self.draw.ellipse(points((x-r, y-r, x+r, y+r)), fill=color)


def background():
    base = Image.new("RGB", (W, H))
    pixels = base.load()
    for y in range(H):
        for x in range(W):
            glow = max(0, 1 - ((x-260)/340)**2 - ((y-100)/185)**2)
            pixels[x, y] = mix(NAVY, (34, 51, 93), .81*glow)
    scene = Scene(base.resize((W*SCALE, H*SCALE), Image.Resampling.BICUBIC))
    for y in range(10, H, 13):
        for x in range(11, W, 13):
            scene.dot(x, y, .55, mix(pixels[x, y], ICE, .22))
    return scene.image


def document(scene, phase):
    # A stack retains its shape while one luminous scan crosses its text bands.
    for bounds, color in [((62, 39, 219, 185), (32, 48, 78)), ((73, 31, 229, 178), (54, 76, 111))]:
        scene.rect(bounds, color, 9, (81, 102, 138))
    scene.rect((86, 21, 239, 169), (224, 234, 253), 8, (240, 247, 255))
    scene.rect((100, 35, 127, 40), (84, 100, 181), 2)
    scene.rect((100, 47, 205, 53), (54, 70, 111), 2)
    for i, width in enumerate((103, 83, 92, 74, 101, 85)):
        y = 70+i*13
        scene.rect((107, y, 107+width, y+3), (155, 170, 200), 1)
    y = 63 + 84*(1-cos(2*pi*phase))/2
    for row in range(20):
        shade = mix((224, 234, 253), (118, 191, 233), .12+.42*row/20)
        scene.line((91, y-20+row, 233, y-20+row), shade)
    scene.line((81, y, 246, y), (121, 230, 230), 2)
    scene.dot(246, y, 2.4, (205, 255, 248))
    for x in [254, 262, 270, 278]:
        scene.dot(x, 101, 1.1, (102, 133, 186))
    # Output strips suggest source passages without inventing words or findings.
    for i in range(3):
        pulse = (1+cos(2*pi*(phase-i/3)))/2
        top = 44+42*i
        scene.rect((288, top, 443, top+32), mix((31, 48, 80), (46, 71, 113), pulse), 7,
                   mix((68, 88, 132), (117, 161, 209), pulse))
        scene.rect((300, top+9, 314, top+23), mix((59, 91, 130), MINT, .4+.4*pulse), 3)
        scene.rect((324, top+10, 404-i*11, top+13), (186, 205, 231), 1)
        scene.rect((324, top+18, 383+i*4, top+20), (104, 130, 169), 1)


def stage_frame(scene, x, index, phase):
    y, width, height = 46, 118, 78
    light = (1+cos(2*pi*(phase-index/3)))/2
    scene.rect((x, y, x+width, y+height), mix((33, 52, 85), (44, 66, 103), light), 5,
               mix((78, 99, 146), ICE, light*.68))
    # Three camera views of the same angular part, with a fixed floor and parallax.
    cx, cy = x+54+index*3+2*sin(2*pi*phase), y+42
    scene.line((x+3, y+59, x+width-3, y+53), (77, 104, 143))
    scene.poly((cx-23, cy+9, cx+4, cy-1, cx+33, cy+10, cx+5, cy+20), (29, 43, 67))
    scene.poly((cx-18,cy-9,cx+4,cy-18,cx+24,cy-9,cx+2,cy+1), (184, 214, 238))
    scene.poly((cx-18,cy-9,cx+2,cy+1,cx+2,cy+17,cx-18,cy+8), (103, 146, 191))
    scene.poly((cx+2,cy+1,cx+24,cy-9,cx+24,cy+7,cx+2,cy+17), (65, 99, 157))
    # The cap is lifted, aligned and finally seated across the three film frames.
    shift = (-12, -4, 0)[index]
    lift = (13, 6, 1)[index] + (2-index)*sin(2*pi*phase)
    cap_x, cap_y = cx+shift, cy-lift
    scene.poly((cap_x-18,cap_y-9,cap_x+4,cap_y-18,cap_x+24,cap_y-9,cap_x+2,cap_y+1), (155, 226, 221))
    scene.poly((cap_x-18,cap_y-9,cap_x+2,cap_y+1,cap_x+2,cap_y+4,cap_x-18,cap_y-6), (85, 165, 174))
    scene.poly((cap_x+2,cap_y+1,cap_x+24,cap_y-9,cap_x+24,cap_y-6,cap_x+2,cap_y+4), (61, 128, 153))
    bracket = mix((83, 115, 158), MINT, light)
    scene.line((x+11,y+18,x+11,y+10,x+20,y+10), bracket, 1.5)
    scene.line((x+width-20,y+height-10,x+width-11,y+height-10,x+width-11,y+height-18), bracket, 1.5)


def stages(scene, phase):
    scene.rect((46, 29, 466, 139), (19, 31, 55), 11, (77, 97, 139))
    for x in range(60, 456, 17):
        for y in (36, 130):
            scene.rect((x,y,x+6,y+2), (76, 96, 131), 1)
    for i, x in enumerate((62,197,332)):
        stage_frame(scene,x,i,phase)
    y = 167
    scene.line((69,y,443,y), (73, 91, 131), 1.5)
    for x in (121,256,391):
        scene.line((x,143,x,158), (81, 104, 148))
        scene.dot(x,y,5,(102, 129, 173))
    cursor = 70+372*(1-cos(2*pi*phase))/2
    scene.line((cursor,139,cursor,178), (149, 192, 245))
    scene.dot(cursor,y,6, MINT)
    scene.dot(cursor,y,2, (228, 253, 255))


def render(name, paint, base):
    path = OUT / (name+".mp4")
    command = ["ffmpeg","-loglevel","error","-y","-f","rawvideo","-pixel_format","rgb24",
               "-video_size",f"{W}x{H}","-framerate",str(FPS),"-i","pipe:0","-an","-c:v","libx264",
               "-threads","2","-preset","slow","-crf","22","-pix_fmt","yuv420p","-movflags","+faststart",str(path)]
    with Popen(command, stdin=PIPE) as encoder:
        for i in range(FPS*SECONDS):
            scene = Scene(base.copy())
            paint(scene, i/(FPS*SECONDS))
            frame = scene.image.resize((W,H), Image.Resampling.LANCZOS)
            if i == FPS:
                frame.save(OUT / (name+".webp"), quality=86, method=6)
            encoder.stdin.write(frame.tobytes())
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError(f"Could not encode {path}")
    print(path.name, path.stat().st_size, "bytes")


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True,parents=True)
    template = background()
    render("document-scan", document, template)
    render("stage-analysis", stages, template)
