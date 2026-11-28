"""Render the physical objects and camera plates. Run inside Blender 4.3+.

blender -b -noaudio -P render_objects.py -- WORK_DIRECTORY
The plates use real geometry, soft-box reflections and transparent backgrounds.
"""

from math import cos, pi, radians, sin
from pathlib import Path
import sys
import bpy
from mathutils import Vector

WORK = Path(sys.argv[sys.argv.index("--") + 1])
SCENE = bpy.context.scene


def color(s):
    rgb = [int(s[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(
        v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in rgb
    ) + (1,)


def material(name, tint, metal=0, rough=0.34, coat=0, glow=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    shader = m.node_tree.nodes.get("Principled BSDF")
    for k, v in {
        "Base Color": color(tint),
        "Metallic": metal,
        "Roughness": rough,
        "Coat Weight": coat,
        "Coat Roughness": 0.11,
    }.items():
        shader.inputs[k].default_value = v
    if glow:
        shader.inputs["Emission Color"].default_value = color(tint)
        shader.inputs["Emission Strength"].default_value = glow
    return m


def mesh(name, vertices, faces, mat):
    data = bpy.data.meshes.new(name)
    data.from_pydata(vertices, [], faces)
    data.update()
    ob = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(ob)
    data.materials.append(mat)
    return ob


def bevel(ob, width):
    if width:
        mod = ob.modifiers.new("Finished edges", "BEVEL")
        mod.width = width
        mod.segments = 4
        mod = ob.modifiers.new("Face normals", "WEIGHTED_NORMAL")
    return ob


def plate(name, x, y, w, h, z, thick, corner, mat):
    loop = []
    for cx, cy, start in [
        (w / 2 - corner, h / 2 - corner, 0),
        (-w / 2 + corner, h / 2 - corner, 90),
        (-w / 2 + corner, -h / 2 + corner, 180),
        (w / 2 - corner, -h / 2 + corner, 270),
    ]:
        for step in range(13):
            ang = radians(start + 90 * step / 12)
            loop.append((x + cx + corner * cos(ang), y + cy + corner * sin(ang)))
    count = len(loop)
    verts = [(a, b, c) for c in [z, z + thick] for a, b in loop]
    faces = [tuple(reversed(range(count))), tuple(range(count, 2 * count))]
    faces += [
        (i, (i + 1) % count, count + (i + 1) % count, count + i) for i in range(count)
    ]
    return bevel(mesh(name, verts, faces, mat), min(0.05, thick * 0.22))


def lathe(name, profile, mat, x=0, y=0, count=128):
    verts = [
        (x + r * cos(i * 2 * pi / count), y + r * sin(i * 2 * pi / count), z)
        for r, z in profile
        for i in range(count)
    ]
    faces = [
        (
            k * count + i,
            k * count + (i + 1) % count,
            (k + 1) * count + (i + 1) % count,
            (k + 1) * count + i,
        )
        for k in range(len(profile) - 1)
        for i in range(count)
    ]
    ob = mesh(name, verts, faces, mat)
    for f in ob.data.polygons:
        f.use_smooth = True
    return ob


def ring(name, r, z, width, height, mat, x=0, y=0):
    return lathe(
        name,
        [
            (r - width, z),
            (r, z),
            (r, z + height * 0.7),
            (r - 0.006, z + height),
            (r - width, z + height),
            (r - width, z),
        ],
        mat,
        x,
        y,
    )


def screw(x, y, z):
    lathe(
        "Machined screw",
        [
            (0.001, z),
            (0.055, z),
            (0.055, z + 0.022),
            (0.044, z + 0.028),
            (0.001, z + 0.028),
        ],
        silver,
        x,
        y,
        32,
    )
    plate("Drive slot", x, y, 0.063, 0.012, z + 0.028, 0.003, 0.005, graphite)


def sheet(kind, x, y, z, angle, width=2.25, height=2.86):
    # Each page curls slightly at its free edges. All three sides have a paper edge.
    mat = material(kind, "F4F2E5", rough=0.54)
    tex = mat.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(str(WORK / (kind + ".png")), check_existing=True)
    mat.node_tree.links.new(
        tex.outputs["Color"],
        mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"],
    )
    nx, ny = 25, 29
    verts = []
    faces = []
    uv = []
    for j in range(ny):
        for i in range(nx):
            u = i / (nx - 1)
            v = j / (ny - 1)
            verts.append(
                (
                    (u - 0.5) * width,
                    (v - 0.5) * height,
                    0.10 * (u - 0.3) ** 2
                    + 0.09 * (v - 0.35) ** 3
                    + 0.12 * (u * v) ** 4,
                )
            )
            uv.append((u, v))
    for j in range(ny - 1):
        for i in range(nx - 1):
            k = j * nx + i
            faces.append((k, k + 1, k + 1 + nx, k + nx))
    obj = mesh(kind, verts, faces, mat)
    obj.location = (x, y, z)
    obj.rotation_euler.z = radians(angle)
    layer = obj.data.uv_layers.new()
    for i, loop in enumerate(obj.data.loops):
        layer.data[i].uv = uv[loop.vertex_index]
    for f in obj.data.polygons:
        f.use_smooth = True
    solid = obj.modifiers.new("Paper edge", "SOLIDIFY")
    solid.thickness = 0.016
    return obj


def documents():
    sheet("drawing", -1, 0.31, 0.08, 24)
    sheet("sheet", 1, 0.42, 0.23, -20)
    sheet("instruction", -0.02, -0.28, 0.48, -5)


def extractor():
    plate("Chassis", 0, 0, 3.45, 2.78, 0, 0.27, 0.32, graphite)
    plate("Milled aluminium", 0, 0, 3.51, 2.84, 0.22, 0.20, 0.34, silver)
    plate("Intake band", 0, 0, 3.32, 2.65, 0.42, 0.13, 0.26, black)
    plate("Luminous gasket", 0, 0, 3.34, 2.67, 0.54, 0.032, 0.27, lime)
    plate("Top deck", 0, 0, 3.50, 2.82, 0.58, 0.18, 0.35, silver)
    plate("Optical bed", 0, 0, 2.99, 2.30, 0.76, 0.08, 0.23, graphite)
    for row in range(11):
        plate(
            "Readout",
            -0.24 + (0.13 if row % 3 else 0),
            -0.68 + row * 0.133,
            1.83 - (row % 4) * 0.19,
            0.028,
            0.85,
            0.014,
            0.012,
            mint if row in (3, 4) else steel,
        )
    for x in (-1.47, 1.47):
        for y in (-1.1, 1.1):
            screw(x, y, 0.76)
            ring("Spacer", 0.058, 0.79, 0.055, 0.42, steel, x, y)
    cover = material("Optical glass", "A6DED6", 0.14, 0.13, 0.5)
    shader = cover.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Transmission Weight"].default_value = 0.84
    shader.inputs["IOR"].default_value = 1.47
    plate("Glass platen", 0, 0, 3.43, 2.75, 1.22, 0.14, 0.30, cover)
    plate("Scan light", 0, -0.55, 2.85, 0.038, 1.38, 0.02, 0.015, lime)
    for x in (-1.5, 1.5):
        plate("Lamp terminus", x, -0.55, 0.11, 0.11, 1.37, 0.032, 0.03, steel)


def optic():
    plate("Housing", 0, 0, 3.12, 2.79, 0, 0.26, 0.35, graphite)
    plate("Silver bezel", 0, 0, 3.14, 2.81, 0.26, 0.12, 0.35, silver)
    plate("Camera deck", 0, 0, 3.04, 2.70, 0.38, 0.095, 0.28, black)
    for x in (-1.28, 1.28):
        for y in (-1.09, 1.09):
            screw(x, y, 0.475)
    lathe(
        "Barrel",
        [
            (0.01, 0.44),
            (1.22, 0.44),
            (1.27, 0.55),
            (1.26, 0.73),
            (1.16, 0.78),
            (1.18, 1.06),
            (1.12, 1.16),
            (1.09, 1.35),
            (0.97, 1.43),
            (0.86, 1.38),
            (0.82, 1.29),
            (0.01, 1.18),
        ],
        graphite,
    )
    for z, r in [
        (0.56, 1.265),
        (0.63, 1.265),
        (0.72, 1.24),
        (1.12, 1.17),
        (1.20, 1.13),
        (1.31, 1.12),
    ]:
        ring("Cut rim", r, z, 0.048, 0.028, silver if z in (0.56, 1.31) else steel)
    for i in range(76):
        angle = 2 * pi * i / 76
        a = plate("Focus ring grip", 0, 0, 0.05, 0.11, 0.82, 0.191, 0.022, steel)
        a.location.x = 1.172 * cos(angle)
        a.location.y = 1.172 * sin(angle)
        a.rotation_euler.z = angle
    ring("Inner iris", 0.965, 1.34, 0.065, 0.036, black)
    ring("Coating border", 0.90, 1.325, 0.035, 0.013, mint)
    glass = material("Coated optical element", "1D626B", 0.78, 0.145, 0.88)
    lathe(
        "Objective glass",
        [
            (0.001, 1.29),
            (0.864, 1.31),
            (0.84, 1.35),
            (0.72, 1.40),
            (0.52, 1.455),
            (0.27, 1.49),
            (0.001, 1.505),
        ],
        glass,
    )
    ring("Iris etching", 0.49, 1.449, 0.009, 0.005, steel)
    ring("Signal ring", 1.24, 0.68, 0.012, 0.02, lime)


def specimen():
    # The video preview uses a field-neutral material study with a visible marker.
    tile = plate("Reference tile", 0, 0, 2.36, 1.62, 0, 0.21, 0.245, ceramic)
    plate("Dark inset", 0, 0, 2.12, 1.40, 0.20, 0.04, 0.19, black)
    ring("Signal target", 0.48, 0.24, 0.095, 0.09, mint)
    ring("Inner target", 0.25, 0.241, 0.065, 0.055, silver)
    for x in (-0.81, 0.81):
        for y in (-0.46, 0.46):
            screw(x, y, 0.242)


def look_at(ob, point):
    ob.rotation_euler = (
        (Vector(point) - ob.location).to_track_quat("-Z", "Y").to_euler()
    )


def lighting(target):
    def softbox(name, loc, energy, tint, size, size_y):
        data = bpy.data.lights.new(name, "AREA")
        data.energy = energy
        data.shape = "RECTANGLE"
        data.color = color(tint)[:3]
        data.size = size
        data.size_y = size_y
        ob = bpy.data.objects.new(name, data)
        bpy.context.collection.objects.link(ob)
        ob.location = loc
        look_at(ob, target)

    softbox("Overhead", (-3, 1, 7), 950, "F3FFF0", 5, 4)
    softbox("Front strip", (1, -5, 4.5), 560, "EDF8FF", 5, 0.95)
    softbox("Green rim", (2.6, 4.5, 3.5), 660, "D9FF94", 4, 0.9)
    softbox("Cool edge", (-4, -0.5, 2.5), 500, "9CD4F8", 3, 0.8)


def shot(name, build, camera, look, scale):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    build()
    lighting(look)
    data = bpy.data.cameras.new("Studio camera")
    data.type = "ORTHO"
    data.ortho_scale = scale
    ob = bpy.data.objects.new("Camera", data)
    bpy.context.collection.objects.link(ob)
    ob.location = camera
    look_at(ob, look)
    SCENE.camera = ob
    SCENE.render.filepath = str(WORK / (name + ".png"))
    bpy.ops.render.render(write_still=True)


graphite = material("Black anodized aluminium", "3C474A", 0.78, 0.29)
black = material("Ceramic black", "142022", 0.3, 0.22, 0.3)
silver = material("Machined silver", "C8D1D2", 0.92, 0.22)
steel = material("Satin steel", "778486", 0.85, 0.26)
mint = material("Optical mint", "8ADCC3", 0.42, 0.19, 0.4)
lime = material("Scan emitter", "C6FF83", 0.16, 0.25, 0.3, 1.45)
ceramic = material("Porcelain", "E5E8DF", 0.10, 0.31, 0.3)
SCENE.render.engine = "CYCLES"
SCENE.cycles.samples = 20
SCENE.cycles.use_denoising = True
SCENE.render.resolution_x = 880
SCENE.render.resolution_y = 720
SCENE.render.resolution_percentage = 100
SCENE.render.image_settings.file_format = "PNG"
SCENE.render.image_settings.color_mode = "RGBA"
SCENE.render.film_transparent = True
SCENE.world.use_nodes = True
SCENE.world.node_tree.nodes["Background"].inputs["Color"].default_value = color(
    "A7B5B5"
)
SCENE.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.5
shot("papers", documents, (0.35, -4.3, 9), (0, 0, 0.12), 5.35)
shot("extractor", extractor, (4.8, -6.8, 5), (0, 0, 0.7), 5.24)
shot("optic", optic, (4.4, -6.4, 6.3), (0, 0, 0.68), 4.87)
shot("specimen", specimen, (-2.5, -4, 8), (0, 0, 0.15), 3.1)
