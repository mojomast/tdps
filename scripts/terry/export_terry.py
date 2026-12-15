"""Extract the Terry character from Terry-Revised.blend into web-ready parts.

Run inside Blender 4.5 LTS:

    blender --background "Terry-Revised.blend" --python scripts/terry/export_terry.py -- --out <dir>

The script never saves the .blend. It splits the continuous head/neck/torso
surface along a neck ring, bakes that 5-texture / 5-UV-layer material down to
two colour atlases (head + torso), decimates every part, re-pivots the limb
meshes onto bone-aligned joint frames and writes:

  <out>/geometry_raw.json   base64 typed arrays per part (game rider-local space)
  <out>/manifest.json       bone joints, bboxes and counts
  <out>/materials_raw.json  limb material -> texture mapping
  <out>/images/*.png        raw packed limb illustrations + reverse strips
  <out>/textures/*.png      baked head/torso atlases

Then run scripts/terry/pack_terry.py to pack the results into src/player/terry.
"""
import argparse
import base64
import json
import math
import os
import struct
import sys
import time

import bmesh
import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
parser = argparse.ArgumentParser()
parser.add_argument('--out', required=True, help='Output directory for the raw export')
args = parser.parse_args(argv)
OUT = os.path.abspath(args.out)

# Mesh decimation ratios (collapse). Head/torso keep the illustrated portrait
# crisp; tube-like limbs need far fewer triangles than the source sculpt.
RATIO_HEAD = 0.34
RATIO_TORSO = 0.34
RATIO_CAP = 0.35
RATIO_LIMB = 0.22
RATIO_HAND = 0.30
CUT_Z = 1.398  # Blender Z where the neck is split; safely above Head weights (>= 1.421)
HEAD_ATLAS = 2048
TORSO_ATLAS = 2048

os.makedirs(OUT, exist_ok=True)
os.makedirs(os.path.join(OUT, 'textures'), exist_ok=True)
os.makedirs(os.path.join(OUT, 'images'), exist_ok=True)

t0 = time.time()


def log(*a):
    print('[terry]', *a, flush=True)


def bl_to_game_pt(v):
    """Blender world vector -> game rider frame (+X rider right, +Y up, -Z forward)."""
    return Vector((-v.x, v.z, v.y))


arm = bpy.data.objects['Terry | Pose rig']
bones = {}
for b in arm.data.bones:
    bones[b.name] = (
        bl_to_game_pt(arm.matrix_world @ b.head_local),
        bl_to_game_pt(arm.matrix_world @ b.tail_local),
    )
for k, v in bones.items():
    log('bone', k, [round(x, 4) for x in v[0]], '->', [round(x, 4) for x in v[1]])

TORSO_JOINT = Vector((0.0, 0.80, 0.0))
HEAD_JOINT = bones['Head'][0]


def deselect():
    for o in bpy.context.view_layer.objects:
        o.select_set(False)


def activate(ob):
    deselect()
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def copy_obj(src, name):
    ob = src.copy()
    ob.data = src.data.copy()
    ob.name = name
    ob.data.name = name
    bpy.context.scene.collection.objects.link(ob)
    mw = src.matrix_world.copy()
    ob.parent = None
    ob.modifiers.clear()
    ob.matrix_world = mw
    ob.hide_viewport = False
    ob.hide_render = False
    return ob


def apply_decimate(ob, ratio):
    if ratio >= 0.999:
        return
    activate(ob)
    mod = ob.modifiers.new('dec', 'DECIMATE')
    mod.decimate_type = 'COLLAPSE'
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)


# ---------------------------------------------------------------------------
# Split continuous head/neck/torso into head + torso along a neck ring.
# ---------------------------------------------------------------------------
cont_src = bpy.data.objects['Terry | Head through torso']
head_ob = copy_obj(cont_src, 'terryHead')
torso_ob = copy_obj(cont_src, 'terryTorso')


def bisect_keep(ob, keep_above):
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    bmesh.ops.bisect_plane(
        bm, geom=geom, dist=1e-6, plane_co=(0.0, 0.0, CUT_Z), plane_no=(0.0, 0.0, 1.0),
        clear_outer=not keep_above, clear_inner=keep_above,
    )
    bm.to_mesh(me)
    bm.free()
    me.update()
    me.validate()


bisect_keep(head_ob, True)
bisect_keep(torso_ob, False)
log('split done', len(head_ob.data.vertices), len(torso_ob.data.vertices))


def mesh_stats(ob):
    me = ob.data
    me.calc_loop_triangles()
    return len(me.vertices), len(me.polygons), len(me.loop_triangles)


# ---------------------------------------------------------------------------
# Bake the continuous material into a single color atlas (Cycles, CPU).
# ---------------------------------------------------------------------------
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 1
scene.cycles.use_denoising = False


def bake_part(ob, atlas_name, size, ratio):
    log('--- baking', ob.name, 'start stats', mesh_stats(ob))
    if ratio < 0.999:
        apply_decimate(ob, ratio)
        log('  after decimate', mesh_stats(ob))
    me = ob.data
    activate(ob)
    if 'Atlas' in me.uv_layers:
        me.uv_layers.remove(me.uv_layers['Atlas'])
    uv = me.uv_layers.new(name='Atlas')
    me.uv_layers.active = uv
    uv.active_render = True
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    t = time.time()
    bpy.ops.uv.smart_project(
        angle_limit=math.radians(66.0), island_margin=0.006, area_weight=0.0,
        correct_aspect=True, scale_to_bounds=False,
    )
    bpy.ops.object.mode_set(mode='OBJECT')
    log('  smart project %.1fs' % (time.time() - t))

    img = bpy.data.images.new(atlas_name, width=size, height=size, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'sRGB'
    mat = me.materials[0]
    nodes = mat.node_tree.nodes
    for n in nodes:
        n.select = False
    tex_node = nodes.new('ShaderNodeTexImage')
    tex_node.image = img
    tex_node.name = 'ATLAS_TARGET'
    tex_node.select = True
    nodes.active = tex_node

    scene.render.bake.margin = 16
    scene.render.bake.use_clear = True
    t = time.time()
    res = bpy.ops.object.bake(
        type='DIFFUSE', pass_filter={'COLOR'}, margin=16, use_clear=True,
        target='IMAGE_TEXTURES', uv_layer='Atlas',
    )
    log('  bake result', res, '%.1fs' % (time.time() - t))
    out_png = os.path.join(OUT, 'textures', atlas_name + '.png')
    img.filepath_raw = out_png
    img.file_format = 'PNG'
    img.save()
    log('  saved', out_png, os.path.getsize(out_png))

    # Keep only the Atlas UV layer on the final mesh. Look layers up fresh on
    # every removal: references from a pre-built list go stale after remove().
    while len(me.uv_layers) > 1:
        target = None
        for layer in me.uv_layers:
            if layer.name != 'Atlas':
                target = layer.name
                break
        if target is None:
            break
        me.uv_layers.remove(me.uv_layers[target])
    me.uv_layers.active = me.uv_layers['Atlas']
    me.uv_layers['Atlas'].active_render = True
    log('  remaining uv layers', [l.name for l in me.uv_layers], 'active', me.uv_layers.active.name)
    return img


bake_part(head_ob, 'atlas_head', HEAD_ATLAS, RATIO_HEAD)
bake_part(torso_ob, 'atlas_torso', TORSO_ATLAS, RATIO_TORSO)

# ---------------------------------------------------------------------------
# Limb parts (decimate + keep original materials / UVs).
# ---------------------------------------------------------------------------
limb_specs = [
    # part name, source object, anatomical side, segment
    ('terry_upperArmL', 'right_upper_arm', 'L', 'upperArm'),
    ('terry_forearmL', 'right_forearm', 'L', 'forearm'),
    ('terry_handL', 'right_hand', 'L', 'hand'),
    ('terry_upperArmR', 'left_upper_arm', 'R', 'upperArm'),
    ('terry_forearmR', 'left_forearm', 'R', 'forearm'),
    ('terry_handR', 'left_hand', 'R', 'hand'),
    ('terry_thighL', 'right_thigh', 'L', 'thigh'),
    ('terry_shinL', 'right_shin', 'L', 'shin'),
    ('terry_footL', 'right_foot', 'L', 'foot'),
    ('terry_thighR', 'left_thigh', 'R', 'thigh'),
    ('terry_shinR', 'left_shin', 'R', 'shin'),
    ('terry_footR', 'left_foot', 'R', 'foot'),
]
limb_objs = {}
for part, src_name, side, seg in limb_specs:
    src = bpy.data.objects[src_name]
    ob = copy_obj(src, part)
    apply_decimate(ob, RATIO_HAND if seg == 'hand' else RATIO_LIMB)
    limb_objs[part] = ob
    log('limb', src_name, '->', part, 'decimated', mesh_stats(ob))

# Cap brim (separate mesh parented to the Head vertex group in the source).
cap_src = bpy.data.objects['Cap | rearward brim']
cap_ob = copy_obj(cap_src, 'terryCapBrim')
apply_decimate(cap_ob, RATIO_CAP)
log('cap brim', mesh_stats(cap_ob))

# ---------------------------------------------------------------------------
# Material info + raw packed textures for limbs
# ---------------------------------------------------------------------------
limb_materials = {}
for part, src_name, side, seg in limb_specs:
    src = bpy.data.objects[src_name]
    me = src.data
    mats = []
    for m in me.materials:
        entry = {'name': m.name}
        if m.use_nodes:
            for n in m.node_tree.nodes:
                if n.type == 'TEX_IMAGE' and n.image:
                    entry['image'] = n.image.name
                    entry['size'] = list(n.image.size)
        mats.append(entry)
    limb_materials[part] = mats
    log('materials', part, mats)

with open(os.path.join(OUT, 'materials_raw.json'), 'w') as f:
    json.dump(limb_materials, f, indent=1)

# Save raw limb textures (illustrations + 16px inferred-reverse strips).
saved_images = {}
for part, mats in limb_materials.items():
    for m in mats:
        img_name = m.get('image')
        if not img_name or img_name in saved_images:
            continue
        im = bpy.data.images.get(img_name)
        if im is None or im.size[0] == 0 or im.size[1] == 0:
            raise RuntimeError('packed image not found: ' + str(img_name))
        fname = img_name.replace(' | ', '__').replace(' ', '_')
        if not fname.lower().endswith('.png'):
            fname += '.png'
        path = os.path.join(OUT, 'images', fname)
        im.filepath_raw = path
        im.file_format = 'PNG'
        im.save()
        saved_images[img_name] = path
        log('saved raw image', img_name, '->', path, os.path.getsize(path))

# ---------------------------------------------------------------------------
# Geometry extraction
# ---------------------------------------------------------------------------
def transform_local(v_game, spec):
    kind = spec['kind']
    if kind == 'bone':
        return spec['inv_q'] @ (v_game - spec['joint'])
    return v_game - spec['joint']


def normal_local(n_game, spec):
    if spec['kind'] == 'bone':
        return spec['inv_q'] @ n_game
    return n_game


specs = [
    {'part': 'terryTorso', 'ob': torso_ob, 'kind': 'plain', 'joint': TORSO_JOINT,
     'materials': [{'kind': 'atlas', 'texture': 'atlas_torso', 'color': '#6b5a55'}]},
    {'part': 'terryHead', 'ob': head_ob, 'kind': 'plain', 'joint': HEAD_JOINT,
     'materials': [{'kind': 'atlas', 'texture': 'atlas_head', 'color': '#b87555'}]},
    {'part': 'terryCapBrim', 'ob': cap_ob, 'kind': 'plain', 'joint': HEAD_JOINT,
     'materials': [{'kind': 'solid', 'color': '#ded6c7'}]},
]
for part, src_name, side, seg in limb_specs:
    ob = limb_objs[part]
    if seg == 'foot':
        bone_name = 'foot.' + side
        spec = {'part': part, 'ob': ob, 'kind': 'foot', 'joint': bones[bone_name][0], 'side': side, 'segment': seg}
    else:
        prefix = {'upperArm': 'upper_arm.', 'forearm': 'forearm.', 'hand': 'hand.',
                  'thigh': 'thigh.', 'shin': 'shin.'}[seg]
        bone_name = prefix + side
        head_p, tail_p = bones[bone_name]
        rest_dir = (tail_p - head_p).normalized()
        q = Vector((0.0, -1.0, 0.0)).rotation_difference(rest_dir)
        spec = {'part': part, 'ob': ob, 'kind': 'bone', 'joint': head_p, 'inv_q': q.inverted(),
                'side': side, 'segment': seg, 'bone': bone_name}
    specs.append(spec)


def b64(buf):
    return base64.b64encode(buf).decode('ascii')


geometry = {}
manifest_parts = []
for spec in specs:
    ob = spec['ob']
    me = ob.data
    me.calc_loop_triangles()
    mw = ob.matrix_world.copy()
    mw3 = mw.to_3x3()
    uv_layer = me.uv_layers['Atlas'] if 'Atlas' in me.uv_layers else me.uv_layers.active
    if spec['part'] in ('terryTorso', 'terryHead'):
        assert uv_layer and uv_layer.name == 'Atlas', ('baked part missing Atlas layer', spec['part'])
    uv_data = uv_layer.data
    corner_normals = me.corner_normals
    verts = me.vertices
    dedupe = {}
    pos, nrm, uvs, idx, groups = [], [], [], [], []
    cur_mat = -1
    cur_start = 0
    cur_count = 0
    tri_count = 0
    for lt in me.loop_triangles:
        mat_idx = lt.material_index
        if mat_idx != cur_mat:
            if cur_count > 0:
                groups.append({'start': cur_start, 'count': cur_count, 'material': cur_mat})
            cur_mat = mat_idx
            cur_start = len(idx)
            cur_count = 0
        for li in lt.loops:
            loop = me.loops[li]
            vi = loop.vertex_index
            uv = uv_data[li].uv
            n_world = (mw3 @ corner_normals[li].vector).normalized()
            n_g = bl_to_game_pt(n_world)
            v_world = mw @ verts[vi].co
            v_g = bl_to_game_pt(v_world)
            key = (vi, round(uv.x, 6), round(uv.y, 6), round(n_g.x, 4), round(n_g.y, 4), round(n_g.z, 4))
            out_i = dedupe.get(key)
            if out_i is None:
                out_i = len(pos) // 3
                dedupe[key] = out_i
                lp = transform_local(v_g, spec)
                ln = normal_local(n_g, spec)
                if ln.length > 1e-8:
                    ln = ln.normalized()
                pos.extend((lp.x, lp.y, lp.z))
                nrm.extend((ln.x, ln.y, ln.z))
                uvs.extend((uv.x, uv.y))
            idx.append(out_i)
            cur_count += 1
        tri_count += 1
    if cur_count > 0:
        groups.append({'start': cur_start, 'count': cur_count, 'material': cur_mat})
    n_verts = len(pos) // 3
    use16 = n_verts < 65535
    geometry[spec['part']] = {
        'vertexCount': n_verts,
        'indexCount': len(idx),
        'triangleCount': tri_count,
        'indexType': 'u16' if use16 else 'u32',
        'positions': b64(struct.pack('<%df' % len(pos), *pos)),
        'normals': b64(struct.pack('<%df' % len(nrm), *nrm)),
        'uvs': b64(struct.pack('<%df' % len(uvs), *uvs)),
        'indices': b64(struct.pack('<%d%s' % (len(idx), 'H' if use16 else 'I'), *idx)),
        'groups': groups,
    }
    xs, ys, zs = pos[0::3], pos[1::3], pos[2::3]
    bbox = [round(min(xs), 4), round(min(ys), 4), round(min(zs), 4),
            round(max(xs), 4), round(max(ys), 4), round(max(zs), 4)]
    log('exported', spec['part'], 'verts', n_verts, 'tris', tri_count, 'bbox', bbox)
    manifest_parts.append({'part': spec['part'], 'verts': n_verts, 'tris': tri_count, 'bbox': bbox, 'groups': groups})

with open(os.path.join(OUT, 'geometry_raw.json'), 'w') as f:
    json.dump(geometry, f)

manifest = {
    'joints': {
        'torso': list(TORSO_JOINT),
        'head': list(HEAD_JOINT),
        **{k: [list(head), list(tail)] for k, (head, tail) in bones.items()},
    },
    'parts': manifest_parts,
    'cutZ': CUT_Z,
    'atlases': {'atlas_head': HEAD_ATLAS, 'atlas_torso': TORSO_ATLAS},
}
with open(os.path.join(OUT, 'manifest.json'), 'w') as f:
    json.dump(manifest, f, indent=1)
log('DONE in %.1fs' % (time.time() - t0))
