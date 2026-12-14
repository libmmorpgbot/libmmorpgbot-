# ── Рендер открытых локаций в Blender ────────────────────────────────────────
#
#   node tools/loc-bake/dump-maps.js /tmp/maps left top bottom dungeon throne
#   python3 tools/loc-bake/bake.py /tmp/maps/dungeon.json images/loc/dungeon [--samples 16]
#
# Нужен модуль bpy (pip install bpy) — это Blender без окна. Из карты,
# выгруженной dump-maps.js, строится сцена: рельеф (скалы стоят ровно по
# стенам сетки), земля с дорогами и площадями, вода/лёд/лава/кислота,
# деревья, факелы, круги спотов и руны на площади босса. Камера —
# ортографическая, сверху, 32 пикселя на клетку. Готовый кадр режется на
# куски формата js/loc-bake.js:
#   <cx>_<cy>.webp — чанк 8×8 клеток, 256 пикселей и по 2 пикселя поля;
#   lo.webp        — вся карта, 8 пикселей на клетку;
#   meta.json      — огни (живое пламя рисует клиент) и список кусков «верха».
# Запись в LOC_BAKE (js/loc-bake-data.js) печатается в конце.

import json
import math
import os
import sys
import time

import bpy
import numpy as np
from PIL import Image, ImageDraw

T_GRASS, T_ROAD, T_TREE, T_WATER, T_ROCK, T_BRIDGE, T_PLAZA = 0, 1, 2, 3, 4, 5, 6
PX = 32          # пикселей на клетку в чанке
PAD = 2          # поле чанка, пикселей
CHUNK = 8        # клеток в чанке
LO = 8           # пикселей на клетку в lo.webp
S = 4            # вершин рельефа на клетку

# ── оформление по этажам ──────────────────────────────────────────────────
# ground/ground2 — земля, road/plaza — дорога и площади (brick — плиткой),
# rock/rock2 — скалы, snowTop — снег на вершинах, water — что в воде, trees —
# набор деревьев, sun — (сила, цвет), sky — фон и подсветка, fire — что за
# огни (0 факел, 1 жаровня, 2 фонарь — js/loc-bake.js), ring — круги спотов,
# rune — руна на площади босса. entry — запись LOC_BAKE (base, fx, tint, water).
LOOK = {
    'left': dict(ground=(0.08, 0.18, 0.05), ground2=(0.15, 0.28, 0.07), road=(0.24, 0.15, 0.08), roadBrick=False,
                 plaza=(0.30, 0.28, 0.24), rock=(0.12, 0.12, 0.11), rock2=(0.30, 0.29, 0.26), snowTop=0,
                 water='water', trees='forest', sun=(2.6, (0.8, 0.88, 1.0)), sky=((0.20, 0.26, 0.35), 0.5),
                 fire=2, fireLight=(1.0, 0.62, 0.3), fireW=120, ring=(1.0, 0.82, 0.45), rune='star',
                 entry=dict(base='#1a2410', fx='flies', tint='e6f0e2', water='water')),
    'top': dict(ground=(0.55, 0.38, 0.20), ground2=(0.70, 0.52, 0.30), road=(0.62, 0.50, 0.36), roadBrick=False,
                plaza=(0.66, 0.58, 0.44), rock=(0.24, 0.14, 0.07), rock2=(0.50, 0.34, 0.19), snowTop=0,
                water='oasis', trees='desert', sun=(3.2, (1.0, 0.92, 0.78)), sky=((0.55, 0.62, 0.75), 0.6),
                fire=0, fireLight=(1.0, 0.6, 0.25), fireW=25, ring=(1.0, 0.78, 0.35), rune='star',
                entry=dict(base='#b18a60', fx='dust', tint='fff2dc', water='oasis')),
    'bottom': dict(ground=(0.62, 0.70, 0.82), ground2=(0.80, 0.86, 0.95), road=(0.42, 0.46, 0.52), roadBrick=False,
                   plaza=(0.50, 0.55, 0.62), rock=(0.16, 0.18, 0.22), rock2=(0.36, 0.39, 0.45), snowTop=1,
                   water='ice', trees='snow', sun=(3.2, (0.85, 0.92, 1.0)), sky=((0.55, 0.65, 0.85), 0.7),
                   fire=2, fireLight=(1.0, 0.7, 0.4), fireW=30, ring=(0.92, 0.97, 1.0), rune='snow',
                   entry=dict(base='#9fb0c4', fx='snow', tint='e6eeff', water='ice')),
    'dungeon': dict(ground=(0.16, 0.11, 0.09), ground2=(0.26, 0.18, 0.14), road=(0.42, 0.30, 0.22), roadBrick=True, groundBrick=True,
                    plaza=(0.45, 0.33, 0.25), rock=(0.10, 0.08, 0.09), rock2=(0.28, 0.23, 0.24), snowTop=0,
                    water='lava', trees='lair', sun=(1.6, (0.8, 0.7, 1.0)), sky=((0.10, 0.08, 0.10), 0.5),
                    fire=0, fireLight=(1.0, 0.5, 0.18), fireW=260, ring=(0.45, 0.75, 1.0), rune='penta',
                    entry=dict(base='#221b1e', fx='embers', tint='ffe0cc', water='lava')),
    'throne': dict(ground=(0.09, 0.12, 0.07), ground2=(0.16, 0.20, 0.11), road=(0.36, 0.37, 0.30), roadBrick=True, groundBrick=True,
                   plaza=(0.40, 0.42, 0.34), rock=(0.07, 0.08, 0.07), rock2=(0.22, 0.25, 0.20), snowTop=0,
                   water='acid', trees='lair', sun=(1.4, (0.75, 1.0, 0.75)), sky=((0.08, 0.10, 0.08), 0.5),
                   fire=1, fireLight=(1.0, 0.55, 0.22), fireW=240, ring=(0.6, 1.0, 0.45), rune='penta',
                   entry=dict(base='#0e130b', fx='fog', tint='e4ffd6', water='acid')),
    # Арена мирового босса (Владыка Демонов): обсидиан, лава, жаровни.
    'arena': dict(ground=(0.10, 0.06, 0.06), ground2=(0.20, 0.11, 0.09), road=(0.36, 0.16, 0.10), roadBrick=True, groundBrick=True,
                  plaza=(0.34, 0.15, 0.11), rock=(0.06, 0.04, 0.04), rock2=(0.22, 0.12, 0.10), snowTop=0,
                  water='lava', trees='hell', sun=(1.6, (0.78, 0.74, 0.95)), sky=((0.05, 0.04, 0.08), 0.6), seamGlow=1.4,
                  fire=1, fireLight=(1.0, 0.42, 0.15), fireW=320, ring=(1.0, 0.28, 0.12), rune='penta',
                  entry=dict(base='#1c0f0e', fx='embers', tint='ffd8c8', water='lava')),
}


def blur(a, sigma):
    """Гауссово размытие без scipy — по осям, свёрткой."""
    if sigma <= 0:
        return a
    r = int(math.ceil(sigma * 3))
    k = np.exp(-(np.arange(-r, r + 1) ** 2) / (2 * sigma * sigma))
    k /= k.sum()
    p = np.pad(a, r, mode='edge')
    p = np.apply_along_axis(lambda v: np.convolve(v, k, mode='valid'), 0, p)
    p = np.apply_along_axis(lambda v: np.convolve(v, k, mode='valid'), 1, p)
    return p


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def vnoise(shape, scale, seed):
    """Плавный шум значений: случайная решётка, растянутая бикубически (PIL)."""
    rng = np.random.default_rng(seed)
    gh, gw = max(2, int(shape[0] / scale) + 2), max(2, int(shape[1] / scale) + 2)
    g = (rng.random((gh, gw)) * 255).astype(np.uint8)
    im = Image.fromarray(g).resize((int(gw * scale), int(gh * scale)), Image.BICUBIC)
    return np.asarray(im, dtype=np.float32)[:shape[0], :shape[1]] / 255.0


# ── сцена ─────────────────────────────────────────────────────────────────
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return bpy.context.scene


def mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, m.node_tree.nodes, m.node_tree.links


def principled(nodes):
    return nodes.get('Principled BSDF') or nodes.new('ShaderNodeBsdfPrincipled')


def simple_mat(name, color, rough=0.8, emit=None, strength=0.0, metallic=0.0):
    m, n, l = mat(name)
    p = principled(n)
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metallic
    if emit is not None:
        p.inputs['Emission Color'].default_value = (*emit, 1)
        p.inputs['Emission Strength'].default_value = strength
    return m


def link_obj(sc, ob):
    sc.collection.objects.link(ob)
    return ob


def ground_material(L, zmax):
    """Земля: шум из двух цветов, дорога, площади (плитка), скалы, снег на
    вершинах. Маски — атрибуты вершин рельефа (mask: R дорога, G площадь,
    B скала; mask2: R вода, G тень под деревьями, B мост)."""
    m, n, l = mat('ground')
    p = principled(n)
    out = n['Material Output']
    tc = n.new('ShaderNodeTexCoord')
    sep = n.new('ShaderNodeSeparateXYZ')
    l.new(tc.outputs['Object'], sep.inputs[0])

    a1 = n.new('ShaderNodeAttribute'); a1.attribute_name = 'mask'
    a2 = n.new('ShaderNodeAttribute'); a2.attribute_name = 'mask2'
    s1 = n.new('ShaderNodeSeparateColor'); l.new(a1.outputs['Color'], s1.inputs[0])
    s2 = n.new('ShaderNodeSeparateColor'); l.new(a2.outputs['Color'], s2.inputs[0])

    def noise(scale, detail=6, rough=0.55):
        t = n.new('ShaderNodeTexNoise')
        t.inputs['Scale'].default_value = scale
        t.inputs['Detail'].default_value = detail
        t.inputs['Roughness'].default_value = rough
        l.new(tc.outputs['Object'], t.inputs['Vector'])
        return t

    def mix(a, b, fac):
        mm = n.new('ShaderNodeMix'); mm.data_type = 'RGBA'
        for src, dst in ((fac, mm.inputs[0]),):
            if isinstance(src, (int, float)):
                dst.default_value = src
            else:
                l.new(src, dst)
        for src, dst in ((a, mm.inputs[6]), (b, mm.inputs[7])):
            if isinstance(src, tuple):
                dst.default_value = (*src, 1)
            else:
                l.new(src, dst)
        return mm.outputs[2]

    def ramp(src, c0, c1, p0=0.3, p1=0.7):
        r = n.new('ShaderNodeValToRGB')
        r.color_ramp.elements[0].position = p0
        r.color_ramp.elements[0].color = (*c0, 1)
        r.color_ramp.elements[1].position = p1
        r.color_ramp.elements[1].color = (*c1, 1)
        l.new(src, r.inputs[0])
        return r.outputs[0]

    # земля
    gn = noise(0.12)
    gfine = noise(2.5, 4, 0.7)
    g = ramp(gn.outputs['Fac'], L['ground'], L['ground2'])
    g = mix(g, ramp(gfine.outputs['Fac'], tuple(c * 0.7 for c in L['ground']), tuple(min(1, c * 1.25) for c in L['ground2'])), 0.35)
    if L.get('groundBrick'):
        # пол пещеры — крупные плиты, местами стёртые шумом
        fb = n.new('ShaderNodeTexBrick')
        fb.inputs['Scale'].default_value = 0.55
        fb.inputs['Mortar Size'].default_value = 0.025
        fb.inputs['Mortar Smooth'].default_value = 0.3
        fb.inputs['Bias'].default_value = 0.15
        fb.inputs['Brick Width'].default_value = 0.9
        fb.inputs['Row Height'].default_value = 0.45
        fb.inputs['Color1'].default_value = (*L['ground2'], 1)
        fb.inputs['Color2'].default_value = (*[c * 0.72 for c in L['ground2']], 1)
        fb.inputs['Mortar'].default_value = (*[c * 0.3 for c in L['ground']], 1)
        l.new(tc.outputs['Object'], fb.inputs['Vector'])
        wear = ramp(gn.outputs['Fac'], (0.85, 0.85, 0.85), (0.35, 0.35, 0.35), 0.35, 0.65)
        wf = n.new('ShaderNodeSeparateColor'); l.new(wear, wf.inputs[0])
        g = mix(g, fb.outputs['Color'], wf.outputs[0])
        if L.get('seamGlow'):
            # швы между плитами тлеют лавой — местами, по шуму, и не на скалах
            sn = noise(0.35, 3, 0.5)
            sm = ramp(sn.outputs['Fac'], (0, 0, 0), (1, 1, 1), 0.55, 0.7)
            sv = n.new('ShaderNodeSeparateColor'); l.new(sm, sv.inputs[0])
            m1 = n.new('ShaderNodeMath'); m1.operation = 'MULTIPLY'
            l.new(fb.outputs['Fac'], m1.inputs[0]); l.new(sv.outputs[0], m1.inputs[1])
            nr = n.new('ShaderNodeMath'); nr.operation = 'SUBTRACT'; nr.inputs[0].default_value = 1.0
            l.new(s1.outputs[2], nr.inputs[1])
            m2 = n.new('ShaderNodeMath'); m2.operation = 'MULTIPLY'
            l.new(m1.outputs[0], m2.inputs[0]); l.new(nr.outputs[0], m2.inputs[1])
            m3 = n.new('ShaderNodeMath'); m3.operation = 'MULTIPLY'; m3.inputs[1].default_value = L['seamGlow']
            l.new(m2.outputs[0], m3.inputs[0])
            p.inputs['Emission Color'].default_value = (1.0, 0.32, 0.06, 1)
            l.new(m3.outputs[0], p.inputs['Emission Strength'])
    # тень под деревьями
    g = mix(g, tuple(c * 0.45 for c in L['ground']), s2.outputs[1])

    # дорога
    rn = noise(0.9, 5, 0.6)
    road = ramp(rn.outputs['Fac'], tuple(c * 0.75 for c in L['road']), tuple(min(1, c * 1.2) for c in L['road']))
    if L['roadBrick']:
        br = n.new('ShaderNodeTexBrick')
        br.inputs['Scale'].default_value = 1.6
        br.inputs['Mortar Size'].default_value = 0.03
        br.inputs['Color1'].default_value = (*L['road'], 1)
        br.inputs['Color2'].default_value = (*[c * 0.7 for c in L['road']], 1)
        br.inputs['Mortar'].default_value = (*[c * 0.25 for c in L['road']], 1)
        l.new(tc.outputs['Object'], br.inputs['Vector'])
        road = mix(road, br.outputs['Color'], 0.75)
    # площадь — плитка
    pl = n.new('ShaderNodeTexBrick')
    pl.inputs['Scale'].default_value = 1.0
    pl.inputs['Mortar Size'].default_value = 0.04
    pl.inputs['Bias'].default_value = 0.2
    pl.inputs['Color1'].default_value = (*L['plaza'], 1)
    pl.inputs['Color2'].default_value = (*[c * 0.78 for c in L['plaza']], 1)
    pl.inputs['Mortar'].default_value = (*[c * 0.3 for c in L['plaza']], 1)
    l.new(tc.outputs['Object'], pl.inputs['Vector'])
    plaza = mix(pl.outputs['Color'], tuple(c * 0.8 for c in L['plaza']), 0.15)
    # мост — доски
    bridge = n.new('ShaderNodeTexBrick')
    bridge.inputs['Scale'].default_value = 3.0
    bridge.inputs['Mortar Size'].default_value = 0.02
    bridge.inputs['Row Height'].default_value = 0.15
    bridge.inputs['Brick Width'].default_value = 4.0
    bridge.inputs['Color1'].default_value = (0.30, 0.18, 0.09, 1)
    bridge.inputs['Color2'].default_value = (0.22, 0.13, 0.06, 1)
    bridge.inputs['Mortar'].default_value = (0.05, 0.03, 0.02, 1)
    l.new(tc.outputs['Object'], bridge.inputs['Vector'])

    # скалы: шум + трещины, вершины светлее
    rk = noise(0.8, 8, 0.65)
    vor = n.new('ShaderNodeTexVoronoi'); vor.feature = 'DISTANCE_TO_EDGE'
    vor.inputs['Scale'].default_value = 1.3
    l.new(tc.outputs['Object'], vor.inputs['Vector'])
    rock = ramp(rk.outputs['Fac'], L['rock'], L['rock2'])
    crack = ramp(vor.outputs['Distance'], (0.25, 0.25, 0.25), (1, 1, 1), 0.0, 0.08)
    rmul = n.new('ShaderNodeMix'); rmul.data_type = 'RGBA'; rmul.blend_type = 'MULTIPLY'
    rmul.inputs[0].default_value = 0.8
    l.new(rock, rmul.inputs[6]); l.new(crack, rmul.inputs[7])
    rock = rmul.outputs[2]
    hz = n.new('ShaderNodeMath'); hz.operation = 'DIVIDE'
    l.new(sep.outputs['Z'], hz.inputs[0]); hz.inputs[1].default_value = max(0.01, zmax)
    rock = mix(tuple(c * 0.45 for c in L['rock']), rock, hz.outputs[0])
    if L['snowTop']:
        geo = n.new('ShaderNodeNewGeometry')
        nz = n.new('ShaderNodeSeparateXYZ'); l.new(geo.outputs['Normal'], nz.inputs[0])
        snow = ramp(nz.outputs['Z'], (0, 0, 0), (1, 1, 1), 0.86, 0.97)
        sv = n.new('ShaderNodeSeparateColor'); l.new(snow, sv.inputs[0])
        sm = n.new('ShaderNodeMath'); sm.operation = 'MULTIPLY'; sm.inputs[1].default_value = 0.55
        l.new(sv.outputs[0], sm.inputs[0])
        rock = mix(rock, (0.86, 0.9, 0.97), sm.outputs[0])

    c = mix(g, road, s1.outputs[0])
    c = mix(c, plaza, s1.outputs[1])
    c = mix(c, bridge.outputs['Color'], s2.outputs[2])
    c = mix(c, rock, s1.outputs[2])
    l.new(c, p.inputs['Base Color'])
    p.inputs['Roughness'].default_value = 0.85 if L['water'] != 'ice' else 0.6

    # рельеф мелкий — bump от шума
    bump = n.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.35
    l.new(gfine.outputs['Fac'], bump.inputs['Height'])
    l.new(bump.outputs['Normal'], p.inputs['Normal'])
    l.new(p.outputs[0], out.inputs[0])
    return m


def water_material(kind):
    if kind == 'lava':
        m, n, l = mat('lava')
        p = principled(n)
        # координаты в клетках (плоскость растянута на всю карту — у Object
        # были бы доли карты и ячейки размером с пол-арены)
        tc = n.new('ShaderNodeNewGeometry')
        vor = n.new('ShaderNodeTexVoronoi'); vor.feature = 'DISTANCE_TO_EDGE'
        vor.inputs['Scale'].default_value = 0.8
        # край ячеек корки чуть «плывёт» — не ровные многоугольники
        wn = n.new('ShaderNodeTexNoise'); wn.inputs['Scale'].default_value = 1.5; wn.inputs['Detail'].default_value = 4
        l.new(tc.outputs['Position'], wn.inputs['Vector'])
        mv = n.new('ShaderNodeMix'); mv.data_type = 'VECTOR'; mv.inputs[0].default_value = 0.25
        l.new(tc.outputs['Position'], mv.inputs[4]); l.new(wn.outputs['Color'], mv.inputs[5])
        l.new(mv.outputs[1], vor.inputs['Vector'])
        r = n.new('ShaderNodeValToRGB')
        r.color_ramp.elements[0].position = 0.0; r.color_ramp.elements[0].color = (1.0, 0.62, 0.15, 1)
        e1 = r.color_ramp.elements.new(0.05); e1.color = (0.85, 0.22, 0.03, 1)
        r.color_ramp.elements[-1].position = 0.16; r.color_ramp.elements[-1].color = (0.05, 0.015, 0.01, 1)
        l.new(vor.outputs['Distance'], r.inputs[0])
        # корка: тёмная, шероховатая; светится только жидкое
        l.new(r.outputs[0], p.inputs['Base Color']); l.new(r.outputs[0], p.inputs['Emission Color'])
        p.inputs['Emission Strength'].default_value = 2.6
        p.inputs['Roughness'].default_value = 0.7
        return m
    if kind == 'acid':
        m, n, l = mat('acid')
        p = principled(n)
        tc = n.new('ShaderNodeTexCoord')
        vor = n.new('ShaderNodeTexVoronoi'); vor.feature = 'DISTANCE_TO_EDGE'
        vor.inputs['Scale'].default_value = 1.1
        l.new(tc.outputs['Object'], vor.inputs['Vector'])
        r = n.new('ShaderNodeValToRGB')
        r.color_ramp.elements[0].position = 0.0; r.color_ramp.elements[0].color = (0.55, 1.0, 0.2, 1)
        r.color_ramp.elements[1].position = 0.1; r.color_ramp.elements[1].color = (0.03, 0.12, 0.02, 1)
        l.new(vor.outputs['Distance'], r.inputs[0])
        l.new(r.outputs[0], p.inputs['Base Color']); l.new(r.outputs[0], p.inputs['Emission Color'])
        p.inputs['Emission Strength'].default_value = 4.0
        return m
    if kind == 'ice':
        return simple_mat('ice', (0.55, 0.75, 0.92), rough=0.15)
    if kind == 'oasis':
        return simple_mat('oasis', (0.05, 0.45, 0.45), rough=0.1)
    return simple_mat('water', (0.02, 0.08, 0.12), rough=0.08)


def build_terrain(sc, M, L):
    w, h = M['w'], M['h']
    ter = np.array([[int(ch) for ch in row] for row in M['terrain']], dtype=np.int8)
    grid = np.array([[int(ch) for ch in row] for row in M['grid']], dtype=np.int8)
    wall = grid == 0          # в сетке 1 — проходимо
    rock = ((ter == T_ROCK) | (wall & (ter != T_TREE) & (ter != T_WATER))).astype(np.float32)
    tree = (ter == T_TREE).astype(np.float32)
    water = (ter == T_WATER).astype(np.float32)
    road = (ter == T_ROAD).astype(np.float32)
    plaza = (ter == T_PLAZA).astype(np.float32)
    bridge = (ter == T_BRIDGE).astype(np.float32)

    def hi(a, sigma):
        return blur(np.kron(a, np.ones((S, S), dtype=np.float32)), sigma)

    def verts(a):
        # клетки (h*S × w*S) → вершины ((h*S+1) × (w*S+1)), среднее соседних
        p = np.pad(a, 1, mode='edge')
        return (p[:-1, :-1] + p[1:, :-1] + p[:-1, 1:] + p[1:, 1:]) / 4

    rk = verts(hi(rock, 1.3))
    vh, vw = rk.shape
    nz = vnoise((vh, vw), 6, 1) * 0.6 + vnoise((vh, vw), 2, 2) * 0.4
    zmax = 1.6
    z = smoothstep(0.38, 0.62, rk) * (zmax * (0.55 + 0.45 * nz)) * (0.6 + 0.4 * smoothstep(0.5, 1.0, rk))
    wt = verts(hi(water, 1.0))
    z -= smoothstep(0.3, 0.7, wt) * 0.35
    rd, pz = verts(hi(road, 0.8)), verts(hi(plaza, 0.7))
    tr, br = verts(hi(tree, 2.0)), verts(hi(bridge, 0.5))

    ys, xs = np.mgrid[0:vh, 0:vw].astype(np.float32)
    X = xs / S
    Y = -ys / S
    co = np.stack([X, Y, z], axis=-1).reshape(-1, 3)
    # грани — квадраты
    idx = np.arange(vh * vw).reshape(vh, vw)
    a = idx[:-1, :-1].ravel(); b = idx[:-1, 1:].ravel(); c = idx[1:, 1:].ravel(); d = idx[1:, :-1].ravel()
    faces = np.stack([a, d, c, b], axis=1)

    me = bpy.data.meshes.new('terrain')
    me.vertices.add(len(co))
    me.vertices.foreach_set('co', co.ravel())
    nf = len(faces)
    me.loops.add(nf * 4)
    me.loops.foreach_set('vertex_index', faces.ravel().astype(np.int32))
    me.polygons.add(nf)
    me.polygons.foreach_set('loop_start', (np.arange(nf) * 4).astype(np.int32))
    me.polygons.foreach_set('loop_total', np.full(nf, 4, dtype=np.int32))
    me.update(calc_edges=True)
    me.validate()
    me.polygons.foreach_set('use_smooth', np.ones(nf, dtype=bool))

    def attr(name, r, g, b_):
        at = me.color_attributes.new(name, 'FLOAT_COLOR', 'POINT')
        col = np.stack([r.ravel(), g.ravel(), b_.ravel(), np.ones(r.size)], axis=1).astype(np.float32)
        at.data.foreach_set('color', col.ravel())

    rockc = smoothstep(0.42, 0.58, rk)
    attr('mask', smoothstep(0.35, 0.65, rd) * (1 - rockc), smoothstep(0.35, 0.65, pz) * (1 - rockc), rockc)
    attr('mask2', wt, np.clip(tr, 0, 1) * (1 - rockc), smoothstep(0.35, 0.65, br))

    ob = bpy.data.objects.new('terrain', me)
    ob.data.materials.append(ground_material(L, zmax))
    link_obj(sc, ob)

    # вода — плоскость под уровнем земли, видна только во впадинах
    if water.any() or bridge.any():
        bpy.ops.mesh.primitive_plane_add(size=1, location=(w / 2, -h / 2, -0.12))
        wp = bpy.context.active_object
        wp.scale = (w, h, 1)
        wp.data.materials.append(water_material(L['water']))
    return ter, grid


# ── деревья ───────────────────────────────────────────────────────────────
def tree_protos(kind):
    """Несколько вариантов «дерева» — меши для связанных копий."""
    protos = []

    def add_ico(name, r, z, col, sub=2, disp=0.25, squash=1.0, rough=0.9, emit=None, strength=0):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=sub, radius=r, location=(0, 0, z))
        o = bpy.context.active_object
        o.scale.z = squash
        tex = bpy.data.textures.new(name + 'tx', 'CLOUDS'); tex.noise_scale = r * 0.6
        md = o.modifiers.new('d', 'DISPLACE'); md.texture = tex; md.strength = disp
        o.data.materials.append(simple_mat(name, col, rough, emit, strength))
        return o

    def add_cone(name, r1, r2, d, z, col, verts=8, emit=None, strength=0, rough=0.85):
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=d, location=(0, 0, z))
        o = bpy.context.active_object
        o.data.materials.append(simple_mat(name, col, rough, emit, strength))
        return o

    def join(parts, name):
        for o in parts:
            o.select_set(True)
        bpy.context.view_layer.objects.active = parts[0]
        for o in parts:
            for md in list(o.modifiers):
                bpy.context.view_layer.objects.active = o
                bpy.ops.object.modifier_apply(modifier=md.name)
        bpy.ops.object.select_all(action='DESELECT')
        for o in parts:
            o.select_set(True)
        bpy.context.view_layer.objects.active = parts[0]
        bpy.ops.object.join()
        o = bpy.context.active_object
        o.name = name
        bpy.ops.object.shade_smooth()
        o.hide_render = True
        o.location = (-1000, -1000, 0)
        protos.append(o)

    if kind == 'forest':
        for i, (c1, c2) in enumerate([((0.05, 0.22, 0.05), (0.09, 0.30, 0.07)), ((0.07, 0.18, 0.04), (0.12, 0.27, 0.06)),
                                       ((0.04, 0.16, 0.06), (0.08, 0.25, 0.09))]):
            parts = [add_ico('lf%d' % i, 0.62, 1.4, c1), add_ico('lg%d' % i, 0.45, 1.9, c2, disp=0.2),
                     add_ico('lh%d' % i, 0.4, 1.3, c2, disp=0.2)]
            parts[2].location.x = 0.35
            join(parts, 'tree%d' % i)
    elif kind == 'snow':
        for i in range(3):
            parts = []
            for k, (r, zz) in enumerate([(0.75, 0.7), (0.58, 1.3), (0.38, 1.85)]):
                parts.append(add_cone('pn%d%d' % (i, k), r * (1 + 0.08 * i), 0.0, 0.9, zz, (0.04, 0.12, 0.08)))
                parts.append(add_cone('ps%d%d' % (i, k), r * 0.85 * (1 + 0.08 * i), 0.0, 0.5, zz + 0.22, (0.85, 0.9, 0.97)))
            join(parts, 'pine%d' % i)
    elif kind == 'desert':
        # куст и кактус
        join([add_ico('bush0', 0.5, 0.35, (0.32, 0.30, 0.12), disp=0.3, squash=0.6),
              add_ico('bush1', 0.35, 0.45, (0.40, 0.36, 0.16), disp=0.2, squash=0.6)], 'bush')
        parts = [add_cone('cac0', 0.16, 0.13, 1.4, 0.7, (0.18, 0.38, 0.15), verts=10)]
        a = add_cone('cac1', 0.11, 0.09, 0.6, 0.9, (0.18, 0.38, 0.15), verts=8); a.location.x = 0.22
        parts.append(a)
        join(parts, 'cactus')
        join([add_ico('pb', 0.25, 0.2, (0.45, 0.32, 0.18), disp=0.1),
              add_cone('pt', 0.09, 0.06, 1.6, 0.9, (0.35, 0.24, 0.12)),
              add_ico('pl', 0.7, 1.75, (0.20, 0.36, 0.10), disp=0.35, squash=0.35)], 'palm')
    elif kind == 'hell':
        # обсидиановые шипы и раскалённые кристаллы
        join([add_cone('hs0', 0.5, 0.04, 1.9, 0.95, (0.05, 0.03, 0.03), rough=0.35),
              add_cone('hs1', 0.32, 0.03, 1.2, 0.6, (0.07, 0.04, 0.04), rough=0.35)], 'spike')
        parts = []
        for k in range(4):
            c = add_cone('hc%d' % k, 0.15, 0.0, 0.9 + 0.2 * k, 0.45, (0.8, 0.2, 0.05), verts=5,
                         emit=(1.0, 0.3, 0.05), strength=4.0, rough=0.2)
            c.rotation_euler = (0.35 * math.cos(k * 1.7), 0.35 * math.sin(k * 1.7), 0)
            c.location.x = 0.18 * math.cos(k * 1.7); c.location.y = 0.18 * math.sin(k * 1.7)
            parts.append(c)
        join(parts, 'emberc')
        join([add_ico('hb', 0.55, 0.25, (0.06, 0.04, 0.04), disp=0.25, squash=0.6)], 'boulder')
    else:  # lair: сталагмиты и кристаллы
        join([add_cone('sg0', 0.45, 0.05, 1.6, 0.8, (0.08, 0.07, 0.09)),
              add_cone('sg1', 0.3, 0.03, 1.0, 0.5, (0.10, 0.09, 0.11))], 'stal')
        parts = []
        for k in range(4):
            c = add_cone('cr%d' % k, 0.14, 0.0, 0.9 + 0.2 * k, 0.45, (0.45, 0.2, 0.75), verts=5,
                         emit=(0.55, 0.25, 1.0), strength=2.5, rough=0.2)
            c.rotation_euler = (0.35 * math.cos(k * 1.7), 0.35 * math.sin(k * 1.7), 0)
            c.location.x = 0.18 * math.cos(k * 1.7); c.location.y = 0.18 * math.sin(k * 1.7)
            parts.append(c)
        join(parts, 'crystal')
        join([add_ico('bld', 0.55, 0.25, (0.09, 0.08, 0.10), disp=0.25, squash=0.6)], 'boulder')
    return protos


def place_trees(sc, ter, L, seed=7):
    rng = np.random.default_rng(seed)
    protos = tree_protos(L['trees'])
    weights = {'lair': [0.45, 0.2, 0.35], 'hell': [0.5, 0.2, 0.3], 'desert': [0.45, 0.25, 0.3]}.get(L['trees'], None)
    coll = bpy.data.collections.new('trees'); sc.collection.children.link(coll)
    ys, xs = np.nonzero(ter == T_TREE)
    n = 0
    for x, y in zip(xs, ys):
        k = 2 if L['trees'] in ('forest', 'snow') else 1
        for _ in range(k):
            i = rng.choice(len(protos), p=weights) if weights else rng.integers(len(protos))
            pr = protos[i]
            o = bpy.data.objects.new('t', pr.data)
            o.location = (x + 0.5 + rng.uniform(-0.3, 0.3), -(y + 0.5 + rng.uniform(-0.3, 0.3)), 0)
            o.rotation_euler = (0, 0, rng.uniform(0, 6.28))
            s = rng.uniform(0.8, 1.2)
            o.scale = (s, s, s)
            coll.objects.link(o)
            n += 1
    return n


# ── огни, круги, руны ─────────────────────────────────────────────────────
def torch_proto(kind, L):
    if kind == 1:   # жаровня
        bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.22, depth=0.5, location=(0, 0, 0.25))
        o = bpy.context.active_object
        o.data.materials.append(simple_mat('brz', (0.12, 0.10, 0.09), 0.6, metallic=0.6))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.17, location=(0, 0, 0.52))
        e = bpy.context.active_object
        e.data.materials.append(simple_mat('brze', (1, 0.5, 0.15), 0.5, (1.0, 0.45, 0.1), 8))
    elif kind == 2:  # фонарь
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.05, depth=0.9, location=(0, 0, 0.45))
        o = bpy.context.active_object
        o.data.materials.append(simple_mat('post', (0.12, 0.08, 0.05), 0.8))
        bpy.ops.mesh.primitive_cube_add(size=0.2, location=(0, 0, 0.95))
        e = bpy.context.active_object
        e.data.materials.append(simple_mat('lamp', (1, 0.75, 0.4), 0.5, (1.0, 0.7, 0.35), 6))
    else:            # факел
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.06, depth=0.8, location=(0, 0, 0.4))
        o = bpy.context.active_object
        o.data.materials.append(simple_mat('stick', (0.18, 0.11, 0.06), 0.8))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=0.1, location=(0, 0, 0.82))
        e = bpy.context.active_object
        e.data.materials.append(simple_mat('flame', (1, 0.6, 0.2), 0.5, (1.0, 0.55, 0.15), 8))
    for x in (o, e):
        x.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.join()
    p = bpy.context.active_object
    p.hide_render = True
    p.location = (-1000, -1000, 0)
    return p


def plan_fires(M, ter, grid, L):
    """Где стоят огни: вдоль дороги, у входов в пещеры, по краю залов спотов
    и вокруг площади босса. Только на проходимой клетке не на дороге — так
    они не мешают и не стоят посреди пути."""
    w, h = M['w'], M['h']
    free = (grid == 1) & (ter != T_ROAD) & (ter != T_BRIDGE)
    used = []

    def ok(x, y):
        tx, ty = int(x), int(y)
        if not (0 <= tx < w and 0 <= ty < h) or not free[ty, tx]:
            return False
        return all((x - a) ** 2 + (y - b) ** 2 > 9 for a, b, _ in used)

    def put(x, y, kind, search=True):
        cands = [(x, y)]
        if search:
            for r in (0.6, 1.0, 1.5):
                for k in range(8):
                    cands.append((x + r * math.cos(k * 0.785), y + r * math.sin(k * 0.785)))
        for cx, cy in cands:
            if ok(cx, cy):
                used.append((cx, cy, kind))
                return True
        return False

    kind = L['fire']
    # огни, заданные картой (арена — по краю зала)
    for fx_, fy_, fk in M.get('fires') or []:
        put(fx_, fy_, fk)
    sp = M.get('spine')
    if sp:
        y = sp['y1'] - 3
        side = 1
        while y > sp['y0']:
            put(sp['x'] + side * 2.6, y, kind)
            side = -side
            y -= 4.5
    for s in M['spots']:
        if s['boss']:
            n = 6
            for k in range(n):
                a = k * 2 * math.pi / n + 0.3
                put(s['x'] + math.cos(a) * (s['r'] + 1.2), s['y'] + math.sin(a) * (s['r'] + 1.2), 1 if L['fire'] != 2 else 2)
            continue
        if s.get('door'):
            dx, dy = s['door']['x'], s['door']['y']
            put(dx, dy - 1.6, kind); put(dx, dy + 1.6, kind)
        for k in range(3):
            a = k * 2 * math.pi / 3 + 0.5
            put(s['x'] + math.cos(a) * (s['r'] + 0.4), s['y'] + math.sin(a) * (s['r'] + 0.4), kind)
    return used


def place_fires(sc, fires, L):
    protos = {}
    coll = bpy.data.collections.new('fires'); sc.collection.children.link(coll)
    for x, y, kind in fires:
        if kind not in protos:
            protos[kind] = torch_proto(kind, L)
        o = bpy.data.objects.new('f', protos[kind].data)
        o.location = (x, -y, 0)
        coll.objects.link(o)
        ld = bpy.data.lights.new('fl', 'POINT')
        ld.energy = L['fireW'] * (1.6 if kind == 1 else 1.0)
        ld.color = L['fireLight']
        ld.shadow_soft_size = 0.25
        lo = bpy.data.objects.new('fl', ld)
        lo.location = (x, -y, 1.1)
        coll.objects.link(lo)


def rune_image(kind, size=512, color=(255, 255, 255)):
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = size / 2
    lw = max(3, size // 90)
    col = (*color, 255)
    for r, wd in ((0.48, lw), (0.42, max(2, lw // 2)), (0.2, max(2, lw // 2))):
        d.ellipse([c - r * size, c - r * size, c + r * size, c + r * size], outline=col, width=wd)
    if kind == 'penta':
        pts = [(c + 0.42 * size * math.cos(-math.pi / 2 + k * 4 * math.pi / 5), c + 0.42 * size * math.sin(-math.pi / 2 + k * 4 * math.pi / 5)) for k in range(6)]
        d.line(pts, fill=col, width=lw)
    elif kind == 'snow':
        for k in range(6):
            a = k * math.pi / 3
            d.line([(c, c), (c + 0.42 * size * math.cos(a), c + 0.42 * size * math.sin(a))], fill=col, width=lw)
            for t in (0.22, 0.32):
                bx, by = c + t * size * math.cos(a), c + t * size * math.sin(a)
                for s_ in (-1, 1):
                    d.line([(bx, by), (bx + 0.07 * size * math.cos(a + s_ * 0.8), by + 0.07 * size * math.sin(a + s_ * 0.8))], fill=col, width=lw)
    else:  # звезда-компас
        for k in range(8):
            a = k * math.pi / 4
            r = 0.42 if k % 2 == 0 else 0.26
            d.line([(c, c), (c + r * size * math.cos(a), c + r * size * math.sin(a))], fill=col, width=lw)
    # засечки по кольцу
    for k in range(24):
        a = k * math.pi / 12
        d.line([(c + 0.43 * size * math.cos(a), c + 0.43 * size * math.sin(a)), (c + 0.47 * size * math.cos(a), c + 0.47 * size * math.sin(a))], fill=col, width=max(2, lw // 2))
    return im


def decal(sc, name, img_path, x, y, r, color, strength, z=0.03):
    bpy.ops.mesh.primitive_plane_add(size=2 * r, location=(x, -y, z))
    o = bpy.context.active_object
    o.name = name
    m, n, l = mat(name)
    img = bpy.data.images.load(img_path)
    tex = n.new('ShaderNodeTexImage'); tex.image = img
    em = n.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (*color, 1)
    em.inputs['Strength'].default_value = strength
    tr = n.new('ShaderNodeBsdfTransparent')
    mix = n.new('ShaderNodeMixShader')
    l.new(tex.outputs['Alpha'], mix.inputs[0])
    l.new(tr.outputs[0], mix.inputs[1])
    l.new(em.outputs[0], mix.inputs[2])
    l.new(mix.outputs[0], n['Material Output'].inputs[0])
    for nd in list(n):
        if nd.type == 'BSDF_PRINCIPLED':
            n.remove(nd)
    o.data.materials.append(m)
    return o


def ring_image(size=512):
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = size / 2
    d.ellipse([c - 0.47 * size, c - 0.47 * size, c + 0.47 * size, c + 0.47 * size], outline=(255, 255, 255, 230), width=size // 110)
    d.ellipse([c - 0.44 * size, c - 0.44 * size, c + 0.44 * size, c + 0.44 * size], outline=(255, 255, 255, 90), width=size // 220)
    for k in range(16):
        a = k * math.pi / 8
        d.line([(c + 0.40 * size * math.cos(a), c + 0.40 * size * math.sin(a)), (c + 0.44 * size * math.cos(a), c + 0.44 * size * math.sin(a))], fill=(255, 255, 255, 140), width=max(2, size // 200))
    return im


def place_marks(sc, M, L, tmp):
    rp = os.path.join(tmp, 'ring.png'); ring_image().save(rp)
    up = os.path.join(tmp, 'rune.png'); rune_image(L['rune']).save(up)
    for s in M['spots']:
        if s['boss']:
            decal(sc, 'rune', up, s['x'], s['y'], s['r'] * 0.95, L['ring'], 3.0)
        else:
            decal(sc, 'ring', rp, s['x'], s['y'], s['r'] + 0.3, L['ring'], 2.0)


# ── свет, камера, рендер ──────────────────────────────────────────────────
def setup_render(sc, M, L, samples):
    w, h = M['w'], M['h']
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 4
    sc.render.resolution_x = w * PX + 2 * PAD
    sc.render.resolution_y = h * PX + 2 * PAD
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_depth = '8'
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.use_persistent_data = False

    cam = bpy.data.cameras.new('cam')
    cam.type = 'ORTHO'
    wb, hb = w + 2 * PAD / PX, h + 2 * PAD / PX
    cam.ortho_scale = max(wb, hb)
    cam.sensor_fit = 'AUTO'
    cam.clip_end = 200
    co = bpy.data.objects.new('cam', cam)
    co.location = (w / 2, -h / 2, 60)
    sc.collection.objects.link(co)
    sc.camera = co

    sun = bpy.data.lights.new('sun', 'SUN')
    sun.energy, sun.color = L['sun'][0], L['sun'][1]
    sun.angle = math.radians(4)
    so = bpy.data.objects.new('sun', sun)
    so.rotation_euler = (math.radians(50), 0, math.radians(-35))
    sc.collection.objects.link(so)

    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (*L['sky'][0], 1)
    bg.inputs['Strength'].default_value = L['sky'][1]
    sc.world = world


def cut(png, M, out_dir, L, fires):
    w, h = M['w'], M['h']
    full = Image.open(png).convert('RGB')
    os.makedirs(out_dir, exist_ok=True)
    for f in os.listdir(out_dir):
        if f.endswith('.webp') or f == 'meta.json':
            os.remove(os.path.join(out_dir, f))
    base = tuple(int(L['entry']['base'][i:i + 2], 16) for i in (1, 3, 5))
    nx, ny = (w + CHUNK - 1) // CHUNK, (h + CHUNK - 1) // CHUNK
    C = CHUNK * PX + 2 * PAD
    for cy in range(ny):
        for cx in range(nx):
            x0, y0 = cx * CHUNK * PX, cy * CHUNK * PX
            tile = Image.new('RGB', (C, C), base)
            box = (x0, y0, min(full.width, x0 + C), min(full.height, y0 + C))
            tile.paste(full.crop(box), (0, 0))
            tile.save(os.path.join(out_dir, '%d_%d.webp' % (cx, cy)), 'WEBP', quality=80, method=6)
    lo = full.crop((PAD, PAD, PAD + w * PX, PAD + h * PX)).resize((w * LO, h * LO), Image.LANCZOS)
    lo.save(os.path.join(out_dir, 'lo.webp'), 'WEBP', quality=82, method=6)
    meta = {'fires': [[round(x * 40), round(y * 40), k] for x, y, k in fires], 'over': []}
    with open(os.path.join(out_dir, 'meta.json'), 'w') as fh:
        json.dump(meta, fh, separators=(',', ':'))
    return nx * ny


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        print(__doc__ or 'usage: bake.py map.json out_dir [--samples N]')
        sys.exit(1)
    src, out_dir = args[0], args[1]
    samples = int(args[args.index('--samples') + 1]) if '--samples' in args else 16
    # --preview N: кадр в N% размера, без нарезки — посмотреть на вид.
    preview = int(args[args.index('--preview') + 1]) if '--preview' in args else 0
    M = json.load(open(src))
    L = LOOK[M['key']]
    tmp = os.path.join(os.path.dirname(os.path.abspath(src)), 'tmp-' + M['key'])
    os.makedirs(tmp, exist_ok=True)
    t0 = time.time()
    sc = reset()
    ter, grid = build_terrain(sc, M, L)
    nt = place_trees(sc, ter, L)
    fires = plan_fires(M, ter, grid, L)
    place_fires(sc, fires, L)
    place_marks(sc, M, L, tmp)
    setup_render(sc, M, L, samples)
    print('[bake] %s: сцена готова за %.0f с (деревьев %d, огней %d)' % (M['key'], time.time() - t0, nt, len(fires)), flush=True)
    png = os.path.join(tmp, 'full.png' if not preview else 'preview.png')
    if preview:
        sc.render.resolution_percentage = preview
    sc.render.filepath = png
    t1 = time.time()
    bpy.ops.render.render(write_still=True)
    print('[bake] рендер %.0f с' % (time.time() - t1), flush=True)
    if preview:
        return
    n = cut(png, M, out_dir, L, fires)
    entry = dict(L['entry'], dir=os.path.basename(os.path.normpath(out_dir)), h=M['h'], w=M['w'])
    print('[bake] кусков %d; LOC_BAKE: "%s": %s' % (n, M['id'], json.dumps(entry, ensure_ascii=False)), flush=True)


if __name__ == '__main__':
    main()
