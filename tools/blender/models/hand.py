"""
First-person knife hand: a gloved right hand closed round a knife handle, with a sleeve, a hard knuckle pad and a
velcro cuff, skinned to a finger armature (bind pose = the grip, so the most-seen pose has no skinning artefacts;
the game opens the fingers from there for spins, tosses and catches).

Hand space (three.js): wrist at the origin, the open hand would point along -z, palm towards -y, thumb towards -x.
Bones: arm, hand, thumb1-3, index1-3, middle1-3, ring1-3, pinky1-3, plus 'grip' (a socket for the knife).
"""
import bpy, bmesh, math, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from lib import *
from mathutils import Vector, Matrix

reset()
GLOVE = mat('glove', (0.06, 0.06, 0.058), 0, 0.8)
PAD = mat('pad', (0.03, 0.03, 0.03), 0, 0.45)
SLEEVE = mat('sleeve', (0.22, 0.24, 0.17), 0, 0.92)

V = Vector
def curl_chain(base, lengths, curls, side=0.0, splay=0.0):
    """Joint positions of a finger: starts at `base` (three coords) pointing along -z, bending towards the palm."""
    pts = [V(base)]
    ang = 0.0
    for L, c in zip(lengths, curls):
        ang += math.radians(c)
        d = V((math.sin(math.radians(splay)) * math.cos(ang) + side, -math.sin(ang), -math.cos(ang) * math.cos(math.radians(splay))))
        d.normalize()
        pts.append(pts[-1] + d * L)
    return pts

# ---------------------------------------------------------------- the grip pose
FINGERS = {
    #          knuckle (MCP)               lengths                 curls (MCP, PIP, DIP)   radius  splay
    'index':  ((-0.0295, 0.000, -0.0880), (0.043, 0.026, 0.021), (74, 96, 44), 0.0102, -4),
    'middle': ((-0.0098, 0.002, -0.0925), (0.047, 0.029, 0.022), (78, 98, 44), 0.0104, -1),
    'ring':   ((0.0098, 0.000, -0.0895), (0.044, 0.027, 0.021), (82, 98, 44), 0.0099, 2),
    'pinky':  ((0.0280, -0.004, -0.0815), (0.035, 0.021, 0.019), (84, 96, 46), 0.0093, 5),
}
chains = {k: curl_chain(b, L, c, splay=s) for k, (b, L, c, r, s) in FINGERS.items()}
# thumb wraps over the middle phalanges of the index and middle fingers
thumb = [V((-0.016, -0.010, -0.018)), V((-0.040, -0.028, -0.044)), V((-0.043, -0.053, -0.069)), V((-0.020, -0.063, -0.086))]

# ---------------------------------------------------------------- glove: slab + finger tubes fused by a voxel remesh
verts, radii, edges = [], [], []
def node(p, r):
    verts.append(T(*p)); radii.append(r); return len(verts) - 1
def edge(a, b): edges.append((a, b))

# fingers and thumb as tubes (skin modifier) branching from a hub hidden inside the hand slab (one component)
hub = node((0, -0.003, -0.05), 0.012)
for k, (b, L, c, r, s) in FINGERS.items():
    ch = chains[k]
    root = node((b[0], b[1] - 0.001, b[2] + 0.014), r * 1.05)
    ids = [node(tuple(p), r * f) for p, f in zip(ch, (1.0, 0.95, 0.9, 0.82))]
    edge(hub, root); edge(root, ids[0])
    for a, b2 in zip(ids, ids[1:]): edge(a, b2)
tids = [node(tuple(p), r) for p, r in zip(thumb, (0.0185, 0.0145, 0.0128, 0.0112))]
edge(hub, tids[0])
for a, b2 in zip(tids, tids[1:]): edge(a, b2)
# wrist and the glove's gauntlet
w_root = node((0, 0.001, 0.095), 0.035)
w1 = node((0, 0.0, 0.03), 0.031)
w0 = node((0, -0.002, -0.012), 0.029)
edge(w_root, w1); edge(w1, w0); edge(w0, hub)

me = bpy.data.meshes.new('tubes')
me.from_pydata([tuple(v) for v in verts], edges, [])
tubes = link(bpy.data.objects.new('tubes', me))
sk = tubes.modifiers.new('skin', 'SKIN')
sk.branch_smoothing = 0.5
for i, sv in enumerate(tubes.data.skin_vertices[0].data):
    sv.radius = (radii[i], radii[i])
tubes.data.skin_vertices[0].data[w_root].use_root = True
sub = tubes.modifiers.new('sub', 'SUBSURF'); sub.levels = 2
apply_mods(tubes)

# the hand itself: a slab, narrow at the wrist, wide at the knuckles, domed on the back, a fleshy palm
bm = bmesh.new()
NU, NV, NW = 3, 1, 3
grid = {}
for i in range(NU + 1):
    for j in range(NV + 1):
        for k in range(NW + 1):
            if 0 < i < NU and 0 < j < NV and 0 < k < NW: continue
            u, v, w = i / NU, j / NV, k / NW          # across (thumb -> pinky), palm -> back, wrist -> knuckles
            z = -0.004 - w * 0.084
            half_w = 0.031 + 0.012 * w
            x = (u - 0.5) * 2 * half_w - 0.004 * w
            top = 0.0115 + 0.003 * math.sin(u * math.pi) - 0.003 * w * w   # domed back of the hand
            bot = -0.017 - 0.004 * math.sin(u * math.pi) * (1 - w * 0.5)      # palm pad
            y = bot + (top - bot) * v
            grid[i, j, k] = bm.verts.new(T(x, y, z))
def quad(a, b, c, d):
    try: bm.faces.new([grid[a], grid[b], grid[c], grid[d]])
    except ValueError: pass
for i in range(NU):
    for k in range(NW):
        quad((i, 0, k), (i + 1, 0, k), (i + 1, 0, k + 1), (i, 0, k + 1))
        quad((i, NV, k), (i, NV, k + 1), (i + 1, NV, k + 1), (i + 1, NV, k))
for j in range(NV):
    for k in range(NW):
        quad((0, j, k), (0, j, k + 1), (0, j + 1, k + 1), (0, j + 1, k))
        quad((NU, j, k), (NU, j + 1, k), (NU, j + 1, k + 1), (NU, j, k + 1))
for i in range(NU):
    for j in range(NV):
        quad((i, j, 0), (i, j + 1, 0), (i + 1, j + 1, 0), (i + 1, j, 0))
        quad((i, j, NW), (i + 1, j, NW), (i + 1, j + 1, NW), (i, j + 1, NW))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
me2 = bpy.data.meshes.new('slab'); bm.to_mesh(me2); bm.free()
slab = link(bpy.data.objects.new('slab', me2))
sub = slab.modifiers.new('sub', 'SUBSURF'); sub.levels = 3
apply_mods(slab)

# thenar: the soft mass at the base of the thumb
bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=24, ring_count=16, location=T(-0.025, -0.012, -0.03))
then = bpy.context.active_object
then.scale = (0.017, 0.022, 0.014)
then.rotation_euler = (math.radians(20), math.radians(-25), math.radians(30))
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

ob = join([slab, tubes, then], 'glove')
rm = ob.modifiers.new('remesh', 'REMESH'); rm.mode = 'VOXEL'; rm.voxel_size = 0.0011; rm.use_smooth_shade = True
apply_mods(ob)
sm = ob.modifiers.new('sm', 'LAPLACIANSMOOTH'); sm.lambda_factor = 0.6; sm.iterations = 6; sm.use_volume_preserve = True
apply_mods(ob)
dec = ob.modifiers.new('dec', 'DECIMATE'); dec.ratio = 0.17
apply_mods(ob)
ob.data.materials.clear(); ob.data.materials.append(GLOVE)
shade(ob, angle=80, weighted=False)
select_only(ob)
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.01)
bpy.ops.object.mode_set(mode='OBJECT')

# ---------------------------------------------------------------- hard knuckle pad, cuff and velcro tab
# segmented knuckle armour: one moulded pad per finger, shrink-wrapped onto the glove and given thickness
pads = []
for i, x in enumerate((-0.0285, -0.0095, 0.0095, 0.0280)):
    hit, loc, nrm, _ = ob.ray_cast(T(x, 0.1, -0.075), Vector((0, 0, -1)))
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=6, y_subdivisions=7, size=1, location=T(x, (loc.z if hit else 0.01) + 0.003, -0.075))
    pd = bpy.context.active_object; pd.name = f'pad{i}'
    pd.scale = (0.0165 if i < 3 else 0.0145, 0.019, 1)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    sw = pd.modifiers.new('sw', 'SHRINKWRAP'); sw.target = ob; sw.wrap_method = 'NEAREST_SURFACEPOINT'
    sw.wrap_mode = 'ABOVE_SURFACE'; sw.offset = 0.0009
    so = pd.modifiers.new('so', 'SOLIDIFY'); so.thickness = 0.0048; so.offset = 1; so.use_even_offset = True
    sb_ = pd.modifiers.new('sub', 'SUBSURF'); sb_.levels = 1
    apply_mods(pd)
    pd.data.materials.append(PAD)
    shade(pd, angle=60, weighted=False)
    pads.append(pd)
pad = pads[0]

bpy.ops.mesh.primitive_cylinder_add(radius=0.0345, depth=0.026, vertices=48, location=T(0, 0.003, 0.052), rotation=(math.radians(90), 0, 0))
cuff = bpy.context.active_object; cuff.name = 'cuff'
cuff.data.materials.append(PAD)
bevel(cuff, 0.003, 2, 50)
shade(cuff, 50)
bpy.ops.mesh.primitive_cube_add(size=1, location=T(0.0, 0.035, 0.052))
tab = bpy.context.active_object; tab.scale = (0.028, 0.022, 0.004)
bevel(tab, 0.0015, 2, 50); tab.data.materials.append(GLOVE); shade(tab, 50)

# ---------------------------------------------------------------- sleeve with cloth folds bunched at the cuff
L = 0.46
# built as a grid (48 rings of 40) with its own wrap-around UVs: u round the arm, v along it
NA, NL = 40, 48
bm = bmesh.new()
uvl = bm.loops.layers.uv.new('UVMap')
rings = []
for j in range(NL + 1):
    t = j / NL
    tz = 0.07 + t * L
    r = 1 + 0.32 * t  # forearm widens towards the elbow
    ring = []
    for i in range(NA):
        ang = i / NA * 2 * math.pi
        fold = 0.075 * math.exp(-t * 3.2) * math.sin(t * L * 96 + math.sin(ang * 2 + 1) * 1.7) + 0.03 * math.sin(ang * 3 + t * 9)
        rad = 0.041 * r * (1 + fold)
        ring.append(bm.verts.new(T(rad * math.cos(ang), 0.006 + rad * math.sin(ang), tz)))
    rings.append(ring)
for j in range(NL):
    for i in range(NA):
        k = (i + 1) % NA
        f = bm.faces.new([rings[j][i], rings[j][k], rings[j + 1][k], rings[j + 1][i]])
        for lp, (a, b) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))):
            lp[uvl].uv = (a / NA, b / NL)
me3 = bpy.data.meshes.new('sleeve'); bm.to_mesh(me3); bm.free()
sl = link(bpy.data.objects.new('sleeve', me3))
sl.data.materials.append(SLEEVE)
shade(sl, 80, weighted=False)

# ---------------------------------------------------------------- armature (bind pose = the grip)
arm_data = bpy.data.armatures.new('rig')
rig = link(bpy.data.objects.new('rig', arm_data))
select_only(rig)
bpy.ops.object.mode_set(mode='EDIT')
eb = arm_data.edit_bones
def bone(name, a, b, parent=None):
    x = eb.new(name); x.head = T(*a); x.tail = T(*b)
    if parent: x.parent = eb[parent]; x.use_connect = False
    return x
bone('arm', (0, 0.004, 0.5), (0, 0, 0))
bone('hand', (0, 0, 0), (-0.008, 0.0, -0.09), 'arm')
for k, ch in chains.items():
    prev = 'hand'
    for i in range(3):
        bone(f'{k}{i + 1}', tuple(ch[i]), tuple(ch[i + 1]), prev); prev = f'{k}{i + 1}'
prev = 'hand'
for i in range(3):
    bone(f'thumb{i + 1}', tuple(thumb[i]), tuple(thumb[i + 1]), prev); prev = f'thumb{i + 1}'
# knife socket inside the fist: the handle channel runs along x through the curled fingers
bone('grip', (-0.002, -0.0255, -0.080), (-0.002, -0.0255, -0.095), 'hand')
bpy.ops.object.mode_set(mode='OBJECT')

# ---------------------------------------------------------------- weights: nearest bone segments, smooth blend
def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-12)))
    return (a + ab * t - p).length, t
bones = [(b.name, rig.matrix_world @ b.head_local, rig.matrix_world @ b.tail_local) for b in arm_data.bones if b.name != 'grip']
def skin_to_rig(o, only=None):
    for b in bones: o.vertex_groups.new(name=b[0])
    for v in o.data.vertices:
        p = o.matrix_world @ v.co
        ds = []
        for name, a, b in bones:
            if only and name not in only: continue
            d, t = seg_dist(p, a, b)
            # a finger bone owns its own segment; past its head the parent takes over
            if name not in ('arm', 'hand') and t <= 0.0: d += 0.004
            ds.append((d, name))
        ds.sort()
        best = ds[:3]
        w = [1.0 / max(d, 1e-4) ** 4 for d, _ in best]
        s = sum(w)
        for (d, name), wi in zip(best, w):
            if wi / s > 0.02: o.vertex_groups[name].add([v.index], wi / s, 'REPLACE')
    md = o.modifiers.new('rig', 'ARMATURE'); md.object = rig
    o.parent = rig

skin_to_rig(ob)
for o in pads:
    skin_to_rig(o, only=('hand', 'index1', 'middle1', 'ring1', 'pinky1'))
for o in (cuff, tab):
    skin_to_rig(o, only=('hand', 'arm'))
skin_to_rig(sl, only=('arm',))

if '--preview' in sys.argv:
    # a stand-in handle to judge the grip
    cylinder('handle_check', 0.0125, 0.12, mat('check', (0.6, 0.15, 0.1)), loc=T(-0.002, -0.0255, -0.080), rot=(0, math.radians(90), 0))
    pdir = preview_dir()
    for nm, el, az in (('hand_side', 5, 90), ('hand_front', 10, 0), ('hand_top', 60, 30), ('hand_palm', -35, 200)):
        preview(os.path.join(pdir, nm + '.png'), target=T(-0.005, -0.02, -0.06), dist=0.32, elev=el, azim=az)
    bpy.data.objects.remove(bpy.data.objects['handle_check'])

export_glb(os.path.join(out_dir(), 'hand.glb'), skins=True)
