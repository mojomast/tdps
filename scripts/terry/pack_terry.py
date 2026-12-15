"""Pack the raw Terry export into src/player/terry (geometry TS + textures).

Usage:
    python scripts/terry/pack_terry.py --export <export_terry.py output dir>

Requires Pillow (PIL) for WebP atlas conversion and PNG optimisation.
"""
import argparse
import base64
import json
import os
import shutil
import struct
import sys

from PIL import Image

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
parser = argparse.ArgumentParser()
parser.add_argument('--export', required=True, help='Directory produced by export_terry.py')
parser.add_argument('--dest', default=os.path.join(REPO, 'src', 'player', 'terry'), help='Destination folder')
args = parser.parse_args()

EXPORT = os.path.abspath(args.export)
DEST = os.path.abspath(args.dest)
TEX_DEST = os.path.join(DEST, 'textures')
os.makedirs(TEX_DEST, exist_ok=True)
# Drop stale textures so removed parts do not linger.
if os.path.isdir(TEX_DEST):
    for f in os.listdir(TEX_DEST):
        os.remove(os.path.join(TEX_DEST, f))

geometry = json.load(open(os.path.join(EXPORT, 'geometry_raw.json')))
manifest = json.load(open(os.path.join(EXPORT, 'manifest.json')))
materials_raw = json.load(open(os.path.join(EXPORT, 'materials_raw.json')))

# ---------------------------------------------------------------------------
# 1. Compact triangle ordering: sort triangles by material so each part has one
#    group per material (a couple of draw calls instead of hundreds of runs).
# ---------------------------------------------------------------------------
def reorganize(part, data):
    fmt = 'H' if data['indexType'] == 'u16' else 'I'
    idx_b = base64.b64decode(data['indices'])
    n_idx = data['indexCount']
    idx = list(struct.unpack('<%d%s' % (n_idx, fmt), idx_b))
    tri_mat = [0] * (n_idx // 3)
    for g in data['groups']:
        start = g['start'] // 3
        cnt = g['count'] // 3
        for t in range(start, start + cnt):
            tri_mat[t] = g['material']
    order = sorted(range(len(tri_mat)), key=lambda t: tri_mat[t])
    new_idx = []
    groups = []
    cur = None
    for t in order:
        m = tri_mat[t]
        if m != cur:
            if cur is not None:
                groups[-1]['count'] = len(new_idx) - groups[-1]['start']
            groups.append({'start': len(new_idx), 'count': 0, 'material': m})
            cur = m
        new_idx.extend(idx[t * 3:t * 3 + 3])
    groups[-1]['count'] = len(new_idx) - groups[-1]['start']
    out = dict(data)
    out['indices'] = base64.b64encode(struct.pack('<%d%s' % (len(new_idx), fmt), *new_idx)).decode('ascii')
    out['groups'] = groups
    return out


for part in list(geometry.keys()):
    geometry[part] = reorganize(part, geometry[part])

# ---------------------------------------------------------------------------
# 2. Textures
# ---------------------------------------------------------------------------
texture_files = {}  # key -> filename inside textures/
fallbacks = {}      # key -> hex fallback color
sizes = {}


def avg_hex(img):
    im = img.convert('RGBA')
    px = list(im.getdata())
    n = len(px)
    if n == 0:
        return '#888888'
    r = sum(p[0] for p in px) / n
    g = sum(p[1] for p in px) / n
    b = sum(p[2] for p in px) / n
    return '#%02x%02x%02x' % (round(r), round(g), round(b))


def norm_image_name(img_name):
    n = img_name.replace(' | ', '__').replace(' ', '_')
    if n.lower().endswith('.png'):
        n = n[:-4]
    return n.lower()


# Atlas textures: convert to WebP (smaller transfer, same pixels visually).
for key in ('atlas_head', 'atlas_torso'):
    src = os.path.join(EXPORT, 'textures', key + '.png')
    img = Image.open(src).convert('RGB')
    dest_name = key + '.webp'
    img.save(os.path.join(TEX_DEST, dest_name), 'WEBP', quality=92, method=6)
    texture_files[key] = dest_name
    fallbacks[key] = avg_hex(img)
    sizes[key] = img.size

# Limb textures: illustration + reverse strips, saved as PNG with their packed pixels.
used_textures = {}
for part, mats in materials_raw.items():
    for m in mats:
        img_name = m.get('image')
        if not img_name:
            continue
        n = norm_image_name(img_name)
        if 'inferred_reverse' in n:
            key = 'rev_' + n.replace('__inferred_reverse', '')
        else:
            key = 'illust_' + n
        if key not in used_textures:
            src_name = img_name.replace(' | ', '__').replace(' ', '_')
            if not src_name.lower().endswith('.png'):
                src_name += '.png'
            src = os.path.join(EXPORT, 'images', src_name)
            if not os.path.exists(src):
                raise SystemExit('missing exported image ' + src + ' for ' + img_name)
            img = Image.open(src)
            # Keep RGBA pixels; save opaque images as RGB PNG for smaller size.
            if img.mode == 'RGBA' and img.getchannel('A').getextrema()[0] == 255:
                img = img.convert('RGB')
            dest_name = key + '.png'
            img.save(os.path.join(TEX_DEST, dest_name), 'PNG', optimize=True)
            used_textures[key] = dest_name
            texture_files[key] = dest_name
            fallbacks[key] = avg_hex(img)
            sizes[key] = img.size
        m['textureKey'] = key

part_material_keys = {
    'terryTorso': ['atlas_torso'],
    'terryHead': ['atlas_head'],
    'terryCapBrim': ['cap_brim'],
}
for part, mats in materials_raw.items():
    part_material_keys[part] = [m['textureKey'] for m in mats]
    n_groups = len(set(g['material'] for g in geometry[part]['groups']))
    assert n_groups == len(mats), (part, n_groups, len(mats))

# ---------------------------------------------------------------------------
# 3. Emit terryGeometry.ts
# ---------------------------------------------------------------------------
parts_order = ['terryTorso', 'terryHead', 'terryCapBrim', 'terry_upperArmL', 'terry_forearmL', 'terry_handL',
               'terry_upperArmR', 'terry_forearmR', 'terry_handR', 'terry_thighL', 'terry_shinL', 'terry_footL',
               'terry_thighR', 'terry_shinR', 'terry_footR']
assert set(parts_order) == set(geometry.keys()), (sorted(parts_order), sorted(geometry.keys()))

# Sanity: the baked atlas UVs must cover a real spread of each atlas (a stale UV
# layer bug once squashed the head UVs into an empty corner of the atlas).
for atlas_part in ('terryTorso', 'terryHead'):
    uv = geometry[atlas_part]['uvs']
    vals = list(struct.unpack('<%df' % (len(base64.b64decode(uv)) // 4), base64.b64decode(uv)))
    us, vs = vals[0::2], vals[1::2]
    assert max(us) - min(us) > 0.5 and max(vs) - min(vs) > 0.3, ('atlas UV range too small', atlas_part)

mesh_names = {
    'terryTorso': 'terry_torso', 'terryHead': 'terry_head', 'terryCapBrim': 'terry_capBrim',
    'terry_upperArmL': 'terry_upperArmL', 'terry_forearmL': 'terry_forearmL', 'terry_handL': 'terry_handL',
    'terry_upperArmR': 'terry_upperArmR', 'terry_forearmR': 'terry_forearmR', 'terry_handR': 'terry_handR',
    'terry_thighL': 'terry_thighL', 'terry_shinL': 'terry_shinL', 'terry_footL': 'terry_shoeL',
    'terry_thighR': 'terry_thighR', 'terry_shinR': 'terry_shinR', 'terry_footR': 'terry_shoeR',
}

lines = []
lines.append('// AUTO-GENERATED from Terry-Revised.blend ("Terry | Pose rig", 17 bones). Do not edit by hand.')
lines.append('// Regenerate with scripts/terry/export_terry.py (Blender 4.5 LTS) + scripts/terry/pack_terry.py.')
lines.append('// See src/player/terry/README.md. Geometry is stored in game rider-relative part space:')
lines.append('// +X = rider right, +Y = up, -Z = forward (metres). Limb parts are pre-rotated so their')
lines.append('// rest bone points down -Y; torso/head/brim use the torso/head pivot as origin.')
lines.append('')
lines.append('export type TerryIndexType = \'u16\' | \'u32\';')
lines.append('')
lines.append('export interface TerryPartGroup {')
lines.append('  /** First index in the index buffer (multiple of 3). */')
lines.append('  start: number;')
lines.append('  /** Number of indices in the group. */')
lines.append('  count: number;')
lines.append('  /** Material slot index within the part. */')
lines.append('  material: number;')
lines.append('}')
lines.append('')
lines.append('export interface TerryPartData {')
lines.append('  vertexCount: number;')
lines.append('  indexCount: number;')
lines.append('  triangleCount: number;')
lines.append('  indexType: TerryIndexType;')
lines.append('  /** base64 Float32Array(vertexCount * 3) */')
lines.append('  positions: string;')
lines.append('  /** base64 Float32Array(vertexCount * 3) */')
lines.append('  normals: string;')
lines.append('  /** base64 Float32Array(vertexCount * 2) */')
lines.append('  uvs: string;')
lines.append('  /** base64 Uint16Array / Uint32Array(indexCount) */')
lines.append('  indices: string;')
lines.append('  groups: readonly TerryPartGroup[];')
lines.append('  /** Material keys (slots) used by this part; see TERRY_TEXTURE_URLS / TERRY_SOLID_COLORS. */')
lines.append('  materialKeys: readonly string[];')
lines.append('}')
lines.append('')
lines.append('export const TERRY_PARTS = {')
total_tris = 0
total_verts = 0
for part in parts_order:
    d = geometry[part]
    total_tris += d['triangleCount']
    total_verts += d['vertexCount']
    lines.append('  %s: {' % part)
    lines.append('    vertexCount: %d, indexCount: %d, triangleCount: %d, indexType: \'%s\',' % (
        d['vertexCount'], d['indexCount'], d['triangleCount'], d['indexType']))
    lines.append('    positions: \'%s\',' % d['positions'])
    lines.append('    normals: \'%s\',' % d['normals'])
    lines.append('    uvs: \'%s\',' % d['uvs'])
    lines.append('    indices: \'%s\',' % d['indices'])
    groups = ', '.join('{ start: %d, count: %d, material: %d }' % (g['start'], g['count'], g['material'])
                       for g in d['groups'])
    lines.append('    groups: [%s],' % groups)
    lines.append('    materialKeys: [%s],' % ', '.join("'%s'" % k for k in part_material_keys[part]))
    lines.append('  },')
lines.append('} as const satisfies Record<string, TerryPartData>;')
lines.append('')
lines.append('export type TerryPartId = keyof typeof TERRY_PARTS;')
lines.append('')
lines.append('export const TERRY_MESH_NAMES: Record<TerryPartId, string> = {')
for part in parts_order:
    lines.append("  %s: '%s'," % (part, mesh_names[part]))
lines.append('};')
lines.append('')
lines.append('export const TERRY_MODEL_INFO = {')
lines.append("  source: 'Terry-Revised.blend',")
lines.append("  rig: 'Terry | Pose rig',")
lines.append('  boneCount: 17,')
lines.append('  triangleCount: %d,' % total_tris)
lines.append('  vertexCount: %d,' % total_verts)
lines.append('  atlasSize: %d,' % manifest['atlases']['atlas_head'])
lines.append('};')
lines.append('')
with open(os.path.join(DEST, 'terryGeometry.ts'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(lines))

# ---------------------------------------------------------------------------
# 4. Emit terryTextures.ts
# ---------------------------------------------------------------------------
tlines = []
tlines.append('// AUTO-GENERATED texture table for the Terry rider model. Do not edit by hand.')
tlines.append('// Regenerate with scripts/terry/pack_terry.py. URLs are resolved by Vite at build time')
tlines.append('// (hashed asset files in dist/assets).')
tlines.append('')
tlines.append('export const TERRY_TEXTURE_URLS = {')
for key in sorted(texture_files.keys()):
    tlines.append("  %s: new URL('./textures/%s', import.meta.url).href," % (key, texture_files[key]))
tlines.append('} as const;')
tlines.append('')
tlines.append('export type TerryTextureKey = keyof typeof TERRY_TEXTURE_URLS;')
tlines.append('')
tlines.append('/** Average colour per texture, used as the node/offline fallback and while the image streams in. */')
tlines.append('export const TERRY_TEXTURE_FALLBACKS: Record<TerryTextureKey, string> = {')
for key in sorted(texture_files.keys()):
    tlines.append("  %s: '%s'," % (key, fallbacks[key]))
tlines.append('};')
tlines.append('')
tlines.append('/** Flat-colour material keys that are not backed by a texture. */')
tlines.append('export const TERRY_SOLID_COLORS: Record<string, string> = {')
tlines.append("  cap_brim: '#ded6c7',")
tlines.append("  shoe_top: '#ddd6c8',")
tlines.append('};')
tlines.append('')
with open(os.path.join(DEST, 'terryTextures.ts'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(tlines))

print('parts', len(parts_order), 'total tris', total_tris, 'verts', total_verts)
print('geometry ts bytes', os.path.getsize(os.path.join(DEST, 'terryGeometry.ts')))
for k in sorted(texture_files):
    p = os.path.join(TEX_DEST, texture_files[k])
    print('  %-26s %-26s %8d bytes %s %s' % (k, texture_files[k], os.path.getsize(p), sizes[k], fallbacks[k]))
print('total texture bytes', sum(os.path.getsize(os.path.join(TEX_DEST, texture_files[k])) for k in texture_files))
