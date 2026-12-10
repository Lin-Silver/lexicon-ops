"""
High-detail kit for the AI soldiers (src/ai/soldier.ts): helmet, plate carrier, boots and gloves.

Every object is modelled in the local frame of the soldier part it is attached to (three.js coordinates via T):
  head:*   the head group (skull centre at the origin, face towards -z)
  chest:*  the chest group (bladed torso; plates at z = +-0.15, shoulders at y ~ 0.48)
  knee:*   a shin group (knee at the origin, sole at y ~ -0.52, toe towards -z)
  hand:R / hand:L  the lower-arm group (forearm along -y, fist at y ~ -0.32)
Material names are "Kind|role": Kind is the soldier shader's surface kind (Hard, Nylon, Webbing, Polymer, Rubber,
Leather, Metal, Lens), role the palette colour (helmet, kit, kit2, black, boots, gloves, sole, dark).
The game tags each primitive with that kind and colour and merges the whole soldier into one draw call.
"""
import bpy, bmesh, math, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from lib import *
from mathutils import Vector, Matrix

reset()
M = {}
def K(kind, role):
    key = f'{kind}|{role}'
    if key not in M:
        col = {'helmet': (0.3, 0.32, 0.24), 'kit': (0.3, 0.33, 0.22), 'kit2': (0.24, 0.26, 0.18), 'black': (0.03, 0.03, 0.03),
               'boots': (0.4, 0.33, 0.24), 'gloves': (0.08, 0.08, 0.07), 'sole': (0.05, 0.05, 0.045), 'dark': (0.07, 0.07, 0.07)}[role]
        M[key] = mat(key, col, 0.0, 0.7)
    return M[key]

def finish(ob, name, angle=40, smooth_levels=0):
    if smooth_levels:
        subdivide(ob, smooth_levels)
    shade(ob, angle, weighted=False)
    ob.name = name
    return ob

def rbox(name, size, loc, material, r=0.004, seg=2, rot=(0, 0, 0)):
    """Rounded box from three.js size/location (w, h, d)."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=T(*loc))
    o = bpy.context.active_object
    o.scale = (size[0], size[2], size[1])
    o.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    o.data.materials.append(material)
    if r: bevel(o, r, seg, 30, harden=False)
    o.name = name
    return o

def orient(o, pos, normal, up=Vector((0, 0, 1))):
    """Moves an object modelled at the origin facing +blender-y (three -z) onto `pos` facing `normal` (blender)."""
    n = normal.normalized()
    x = up.cross(n).normalized() if abs(up.dot(n)) < 0.99 else Vector((1, 0, 0))
    z = n.cross(x).normalized()
    R = Matrix((x, n, z)).transposed().to_4x4()
    o.matrix_world = Matrix.Translation(pos) @ R @ o.matrix_world
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return o

# ====================================================================== helmet (head group)
SH_C, SH_R, SH_S = Vector((0, 0.03, 0)), 0.128, Vector((1.0, 0.95, 1.08))  # three.js centre, radius, scale (x, y, z)
CUT = math.pi * 0.56
def lim(ph):
    side = max(0.0, abs(math.sin(ph)) - 0.2) / 0.8
    front, back = max(0.0, -math.cos(ph)), max(0.0, math.cos(ph))
    return CUT - 0.42 * side ** 1.5 - 0.12 * front + 0.12 * back ** 2
def shell_pt(th, ph, off=0.0):
    """Point on the helmet's outer surface (three coords) at polar angle th from the top and azimuth ph (0 = back)."""
    d = Vector((math.sin(th) * math.sin(ph), math.cos(th), math.sin(th) * math.cos(ph)))
    p = Vector((d.x * SH_S.x, d.y * SH_S.y, d.z * SH_S.z)) * (SH_R + off) + SH_C
    n = Vector((d.x / SH_S.x, d.y / SH_S.y, d.z / SH_S.z)).normalized()
    return p, n
def tb(v):  # three -> blender vector
    return T(v.x, v.y, v.z)

def build_helmet():
    HELM, BLK, KIT2, CUPS = K('Hard', 'helmet'), K('Polymer', 'black'), K('Nylon', 'kit2'), K('Polymer', 'dark')
    # shell: an ellipsoid cut high over the ears, the brow a little higher and the nape lower; the rim is snapped
    # exactly onto the cut line so it runs clean, then the shell gets a real thickness and a rolled edge
    bm = bmesh.new()
    NR, NA = 14, 48
    rows = []
    for i in range(NR + 1):
        row = []
        for j in range(NA):
            ph = j / NA * 2 * math.pi
            th = min(i / NR * CUT * 1.1, lim(ph))
            p, _ = shell_pt(th, ph)
            row.append(bm.verts.new(tb(p)))
        rows.append(row)
    top = bm.verts.new(tb(shell_pt(0, 0)[0]))
    for j in range(NA):
        bm.faces.new([top, rows[0][(j + 1) % NA], rows[0][j]]) if False else None
    for i in range(NR):
        for j in range(NA):
            k = (j + 1) % NA
            try: bm.faces.new([rows[i][j], rows[i][k], rows[i + 1][k], rows[i + 1][j]])
            except ValueError: pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('shell'); bm.to_mesh(me); bm.free()
    sh = link(bpy.data.objects.new('shell', me)); sh.data.materials.append(HELM)
    select_only(sh)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.dissolve_degenerate(threshold=1e-5); bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    so = sh.modifiers.new('so', 'SOLIDIFY'); so.thickness = 0.007; so.offset = -1; so.use_rim = True
    apply_mods(sh)
    bevel(sh, 0.0022, 2, 50, harden=False)
    finish(sh, 'head:helmet', 60)
    parts = [sh]

    # ARC rails along both sides, just above the cut
    for s in (-1, 1):
        bm = bmesh.new()
        prof = []
        phs = [s * (math.pi * (0.3 + 0.42 * t)) for t in [k / 14 for k in range(15)]]
        for ph in phs:
            th = lim(ph) - 0.2
            p, n = shell_pt(th, ph, 0.0)
            tang = (shell_pt(th - 0.01, ph)[0] - p).normalized()  # towards the top
            ring = []
            for a, b in ((0, -0.008), (0.008, -0.008), (0.008, 0.008), (0, 0.008)):
                q = p + n * (a + 0.001) + tang * b
                ring.append(bm.verts.new(tb(q)))
            prof.append(ring)
        for r0, r1 in zip(prof, prof[1:]):
            for i in range(4):
                j = (i + 1) % 4
                bm.faces.new([r0[i], r0[j], r1[j], r1[i]])
        bm.faces.new(prof[0]); bm.faces.new(list(reversed(prof[-1])))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new('rail'); bm.to_mesh(me); bm.free()
        rl = link(bpy.data.objects.new('rail', me)); rl.data.materials.append(BLK)
        bevel(rl, 0.0012, 1, 40, harden=False)
        parts.append(finish(rl, 'rail', 40))
        # rail slots: little blocks clipped on the rail
        for t in (0.25, 0.5, 0.75):
            ph = s * math.pi * (0.3 + 0.42 * t)
            th = lim(ph) - 0.2
            p, n = shell_pt(th, ph, 0.009)
            b = rbox('slot', (0.012, 0.022, 0.008), (0, 0, 0), BLK, 0.0015, 1)
            parts.append(orient(b, tb(p), tb(n) - T(0, 0, 0)))
    # NVG shroud on the brow with its mounting plate and a recess
    p, n = shell_pt(lim(math.pi) - 0.42, math.pi, 0.0)
    plate = rbox('shroud_plate', (0.075, 0.05, 0.006), (0, 0, 0), BLK, 0.0025, 2)
    parts.append(orient(plate, tb(p + n * 0.002), tb(n) - T(0, 0, 0)))
    sr = rbox('shroud', (0.054, 0.036, 0.022), (0, 0, 0), BLK, 0.005, 2)
    cut = rbox('recess', (0.03, 0.016, 0.02), (0, -0.004, -0.012), BLK, 0.002, 1)
    boolean_cut(sr, cut)
    parts.append(orient(sr, tb(p + n * 0.014), tb(n) - T(0, 0, 0)))
    # velcro panels on the crown and the back, and the counterweight pouch with a strobe
    for th, ph, w, h in ((0.25, 0.0, 0.085, 0.055), (0.72, 0.0, 0.07, 0.04)):
        p, n = shell_pt(th, ph, 0.0)
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=6, y_subdivisions=4, size=1, location=(0, 0, 0), rotation=(math.radians(90), 0, 0))
        v = bpy.context.active_object; v.scale = (w, 1, h)
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        v.data.materials.append(KIT2)
        orient(v, tb(p), tb(n) - T(0, 0, 0))
        sw = v.modifiers.new('sw', 'SHRINKWRAP'); sw.target = sh; sw.wrap_method = 'NEAREST_SURFACEPOINT'; sw.wrap_mode = 'OUTSIDE_SURFACE'; sw.offset = 0.0006
        so2 = v.modifiers.new('so', 'SOLIDIFY'); so2.thickness = 0.003; so2.offset = 1
        apply_mods(v)
        bevel(v, 0.0008, 1, 40, harden=False)
        parts.append(finish(v, 'velcro', 50))
    p, n = shell_pt(1.42, 0.0, 0.0)
    cw = rbox('counterweight', (0.09, 0.05, 0.034), (0, 0, 0), KIT2, 0.01, 2)
    parts.append(orient(cw, tb(p + n * 0.016), tb(n) - T(0, 0, 0)))
    p, n = shell_pt(0.55, 0.0, 0.0)
    st = rbox('strobe', (0.022, 0.03, 0.018), (0, 0, 0), BLK, 0.004, 2)
    parts.append(orient(st, tb(p + n * 0.009), tb(n) - T(0, 0, 0)))
    helmet = join(parts, 'head:helmet')

    # headset: ear cups with a cushion and a cap, joined by a band under the helmet
    cups = []
    for s in (-1, 1):
        c = cylinder('cup', 0.043, 0.036, CUPS, loc=T(0.098 * s, -0.005, 0.005), rot=(0, math.radians(90), 0), verts=24)
        bevel(c, 0.008, 3, 30, harden=False)
        cap = cylinder('cap', 0.026, 0.008, BLK, loc=T(0.118 * s, -0.005, 0.005), rot=(0, math.radians(90), 0), verts=24)
        bevel(cap, 0.002, 1, 30, harden=False)
        pad = bpy.ops.mesh.primitive_torus_add(major_radius=0.034, minor_radius=0.008, location=T(0.082 * s, -0.005, 0.005), rotation=(0, math.radians(90), 0), major_segments=24, minor_segments=6)
        pd = bpy.context.active_object; pd.data.materials.append(BLK)
        cups += [finish(c, 'cup', 40), finish(cap, 'cap', 40), finish(pd, 'pad', 60)]
    join(cups, 'head:headset')

# ====================================================================== plate carrier (chest group)
def plate_bag(name, w, h, t, z, front, material):
    c = w * 0.22; hw, hh = w / 2, h / 2
    NC = 12
    us = [-hw + w * i / NC for i in range(NC + 1)]
    ztop = lambda u: hh - max(0.0, abs(u) - (hw - c))
    bm = bmesh.new()
    def col(y):
        return [(bm.verts.new((u, y, -hh)), bm.verts.new((u, y, ztop(u)))) for u in us]
    F, B = col(-t / 2), col(t / 2)
    for i in range(NC):
        bm.faces.new([F[i][0], F[i + 1][0], F[i + 1][1], F[i][1]])
        bm.faces.new([B[i][1], B[i + 1][1], B[i + 1][0], B[i][0]])
        bm.faces.new([F[i][1], F[i + 1][1], B[i + 1][1], B[i][1]])  # top
        bm.faces.new([B[i][0], B[i + 1][0], F[i + 1][0], F[i][0]])  # bottom
    for k in (0, NC):
        bm.faces.new([F[k][0], F[k][1], B[k][1], B[k][0]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = link(bpy.data.objects.new(name, me)); o.data.materials.append(material)
    bevel(o, 0.009, 3, 30, harden=False)
    for v in o.data.vertices:  # wrap round the ribs: the sides bend back
        v.co.y += 1.6 * v.co.x * v.co.x
    o.matrix_world = Matrix.Translation(T(0, 0.36 if front else 0.37, z)) @ (Matrix.Identity(4) if front else Matrix.Rotation(math.pi, 4, 'Z'))
    select_only(o); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return o

def build_carrier():
    WEB, KIT, KIT2, BLK, MAG = K('Webbing', 'kit'), K('Nylon', 'kit'), K('Nylon', 'kit2'), K('Rubber', 'black'), K('Polymer', 'dark')
    parts = [plate_bag('front', 0.29, 0.31, 0.05, -0.148, True, WEB), plate_bag('back', 0.29, 0.33, 0.05, 0.148, False, WEB)]
    for o in parts: shade(o, 50, weighted=False)
    # cummerbund: a band round the waist under the plates
    bm = bmesh.new()
    rings = []
    for k, (y, ins) in enumerate(((0.145, 0.006), (0.16, 0.0), (0.28, 0.0), (0.295, 0.006))):
        ring = []
        for i in range(32):
            a = i / 32 * 2 * math.pi
            ring.append(bm.verts.new(T((0.2 - ins) * math.cos(a), y, (0.145 - ins) * math.sin(a))))
        rings.append(ring)
    inner = []
    for y in (0.145, 0.295):
        inner.append([bm.verts.new(T(0.18 * math.cos(i / 32 * 2 * math.pi), y, 0.125 * math.sin(i / 32 * 2 * math.pi))) for i in range(32)])
    loops = [inner[0]] + rings + [inner[1]]
    for r0, r1 in zip(loops, loops[1:] + [loops[0]]):
        for i in range(32):
            j = (i + 1) % 32
            bm.faces.new([r0[i], r0[j], r1[j], r1[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('cummerbund'); bm.to_mesh(me); bm.free()
    cb = link(bpy.data.objects.new('cummerbund', me)); cb.data.materials.append(WEB)
    parts.append(finish(cb, 'cummerbund', 50))
    # padded shoulder straps over the top, front plate to back plate
    for s in (-1, 1):
        bm = bmesh.new()
        prof = []
        for i in range(17):
            a = math.pi * i / 16
            cz, cy = -0.15 * math.cos(a), 0.47 + 0.07 * math.sin(a)
            nz, ny = -math.cos(a), math.sin(a)
            ring = []
            for dx, dn in ((-0.03, -0.006), (0.03, -0.006), (0.03, 0.006), (-0.03, 0.006)):
                ring.append(bm.verts.new(T(0.105 * s + dx, cy + ny * dn, cz + nz * dn)))
            prof.append(ring)
        for r0, r1 in zip(prof, prof[1:]):
            for i in range(4):
                j = (i + 1) % 4
                bm.faces.new([r0[i], r0[j], r1[j], r1[i]])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new('strap'); bm.to_mesh(me); bm.free()
        stp = link(bpy.data.objects.new('strap', me)); stp.data.materials.append(KIT2)
        bevel(stp, 0.004, 2, 30, harden=False)
        parts.append(finish(stp, 'strap', 50))
    # triple magazine shingle: pouches with bungee retention and pull tabs, magazines standing out of them
    for px in (-0.075, 0.0, 0.075):
        pz = -0.205
        po = rbox('pouch', (0.066, 0.115, 0.045), (px, 0.255, pz), KIT, 0.011, 2)
        parts.append(finish(po, 'pouch', 50))
        mg = rbox('mag', (0.05, 0.06, 0.024), (px, 0.33, pz), MAG, 0.004, 2, rot=(math.radians(-5), 0, 0))
        parts.append(finish(mg, 'mag', 40))
        for y in (0.286, 0.3):
            bg = rbox('bungee', (0.07, 0.006, 0.05), (px, y, pz), BLK, 0.0025, 1)
            parts.append(finish(bg, 'bungee', 40))
        tab = rbox('tab', (0.018, 0.022, 0.006), (px, 0.3, pz - 0.027), BLK, 0.002, 1)
        parts.append(finish(tab, 'tab', 40))
    # admin pouch with a zip line and a radio pouch on the left side
    ad = rbox('admin', (0.17, 0.075, 0.03), (0, 0.42, -0.192), KIT2, 0.009, 2)
    parts.append(finish(ad, 'admin', 50))
    zp = rbox('zip', (0.15, 0.004, 0.004), (0, 0.445, -0.208), BLK, 0.0012, 1)
    parts.append(finish(zp, 'zip', 40))
    rp = rbox('radio_pouch', (0.075, 0.13, 0.065), (-0.205, 0.29, -0.02), KIT, 0.014, 2)
    parts.append(finish(rp, 'radio_pouch', 50))
    rd = rbox('radio', (0.06, 0.05, 0.05), (-0.205, 0.37, -0.02), MAG, 0.006, 2)
    parts.append(finish(rd, 'radio', 40))
    # drag handle on the back plate
    bpy.ops.mesh.primitive_torus_add(major_radius=0.03, minor_radius=0.007, location=T(0, 0.53, 0.185), rotation=(0, 0, 0), major_segments=16, minor_segments=6)
    dh = bpy.context.active_object; dh.scale = (1, 1, 0.6); dh.data.materials.append(KIT2)
    parts.append(finish(dh, 'handle', 60))
    join(parts, 'chest:carrier')

# ====================================================================== boot (shin group)
def build_boot():
    UP, SOLE, LACE, BLK = K('Leather', 'boots'), K('Rubber', 'sole'), K('Nylon', 'dark'), K('Rubber', 'black')
    # upper: lofted along the foot from heel to toe, the toe narrowing and dropping, a raised toe cap
    st = []
    N = 16
    for i in range(N + 1):
        t = i / N  # 0 heel .. 1 toe
        z = 0.085 - t * 0.27  # heel at +0.085, toe at -0.185 (knee space z)
        toe = THREE_ss(t, 0.55, 1.0)
        heel = 1 - THREE_ss(t, 0.0, 0.12)
        w = 0.05 * (1 - 0.2 * toe) * (1 - 0.15 * heel) + 0.002
        top = -0.43 - 0.055 * THREE_ss(t, 0.35, 0.8) - 0.012 * toe
        bot = -0.497
        st.append((z, w, top, bot))
    bm = bmesh.new()
    rings = []
    n = 20
    for z, w, top, bot in st:
        c, hh = (top + bot) / 2, (top - bot) / 2
        ring = []
        for i in range(n):
            a = i / n * 2 * math.pi
            ca, sa = math.cos(a), math.sin(a)
            x = w * math.copysign(abs(ca) ** 0.75, ca)
            y = c + hh * math.copysign(abs(sa) ** (0.6 if sa < 0 else 0.9), sa)
            ring.append(bm.verts.new(T(x, y, z)))
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new([r0[i], r0[j], r1[j], r1[i]])
    for ring in (rings[0], rings[-1]):
        ctr = bm.verts.new(sum((v.co for v in ring), Vector()) / n)
        for i in range(n):
            bm.faces.new([ring[i], ring[(i + 1) % n], ctr])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new('upper'); bm.to_mesh(me); bm.free()
    up = link(bpy.data.objects.new('upper', me)); up.data.materials.append(UP)
    sub = up.modifiers.new('sub', 'SUBSURF'); sub.levels = 1; apply_mods(up)
    parts = [finish(up, 'upper', 60)]
    # shaft round the ankle with a padded collar
    sh = cylinder('shaft', 0.056, 0.1, UP, loc=T(0, -0.41, 0.0), verts=20)
    for v in sh.data.vertices:
        if v.co.z > 0: v.co.x *= 0.96; v.co.y *= 0.96
    parts.append(finish(sh, 'shaft', 50))
    bpy.ops.mesh.primitive_torus_add(major_radius=0.057, minor_radius=0.009, location=T(0, -0.36, 0.0), major_segments=20, minor_segments=6)
    col = bpy.context.active_object; col.data.materials.append(UP)
    parts.append(finish(col, 'collar', 60))
    # sole: a slab under the upper with lugs underneath and a heel block
    so = rbox('sole', (0.108, 0.022, 0.282), (0, -0.508, -0.05), SOLE, 0.007, 2)
    for v in so.data.vertices:
        tz = -v.co.y  # three z
        k = THREE_ss(-tz, 0.05, 0.19)
        v.co.x *= 1 - 0.2 * k
    parts.append(finish(so, 'sole', 50))
    for i in range(7):
        for sx in (-1, 1):
            z = 0.07 - i * 0.037
            lug = rbox('lug', (0.03, 0.008, 0.016), (0.025 * sx, -0.522, z), SOLE, 0, 1, rot=(0, 0, math.radians(20 * sx)))
            parts.append(finish(lug, 'lug', 40))
    # laces: criss-cross over the tongue with eyelets on both sides
    for i in range(6):
        z = -0.02 - i * 0.022
        y = -0.43 - 0.055 * THREE_ss((0.085 - z) / 0.27, 0.35, 0.8) + 0.004
        lc = rbox('lace', (0.05, 0.004, 0.005), (0, y, z), LACE, 0.0015, 1, rot=(0, 0, math.radians(18 if i % 2 else -18)))
        parts.append(finish(lc, 'lace', 40))
        for sx in (-1, 1):
            e = cylinder('eyelet', 0.0035, 0.004, BLK, loc=T(0.026 * sx, y - 0.002, z), rot=(0, 0, 0), verts=6)
            parts.append(finish(e, 'eyelet', 40))
    join(parts, 'knee:boot')

def THREE_ss(x, a, b):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)

# ====================================================================== gloves (lower-arm group)
def build_glove(side):
    GL, PAD = K('Leather', 'gloves'), K('Rubber', 'black')
    # a fist: fingers curled round a grip in front of the palm, thumb across, built with a skin modifier and
    # fused by a voxel remesh (the same technique as the first-person glove, at a much lower density)
    verts, radii, edges = [], [], []
    def node(p, r): verts.append(T(*p)); radii.append(r); return len(verts) - 1
    hub = node((0, -0.29, 0), 0.018)
    wrist = node((0, -0.245, 0.0), 0.03)
    edges.append((wrist, hub))
    for k, x in enumerate((-0.027, -0.009, 0.009, 0.026)):
        r = 0.0095 - 0.0007 * (k == 3)
        a = node((x * side, -0.33, 0.004), r)
        b = node((x * side, -0.352, -0.012), r * 0.95)
        c = node((x * side, -0.345, -0.032), r * 0.9)
        d = node((x * side, -0.325, -0.036), r * 0.85)
        edges += [(hub, a), (a, b), (b, c), (c, d)]
    t0 = node((-0.03 * side, -0.29, -0.012), 0.013)
    t1 = node((-0.036 * side, -0.31, -0.035), 0.011)
    t2 = node((-0.022 * side, -0.326, -0.045), 0.01)
    edges += [(hub, t0), (t0, t1), (t1, t2)]
    me = bpy.data.meshes.new('fist'); me.from_pydata([tuple(v) for v in verts], edges, [])
    o = link(bpy.data.objects.new('fist', me))
    sk = o.modifiers.new('skin', 'SKIN')
    for i, sv in enumerate(o.data.skin_vertices[0].data): sv.radius = (radii[i], radii[i])
    o.data.skin_vertices[0].data[wrist].use_root = True
    o.modifiers.new('sub', 'SUBSURF').levels = 1
    apply_mods(o)
    # palm block fused in
    bpy.ops.mesh.primitive_cube_add(size=1, location=T(0, -0.3, 0.004))
    palm = bpy.context.active_object; palm.scale = (0.072, 0.03, 0.07)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    palm.modifiers.new('sub', 'SUBSURF').levels = 2; apply_mods(palm)
    o = join([o, palm], 'fist')
    rm = o.modifiers.new('rm', 'REMESH'); rm.mode = 'VOXEL'; rm.voxel_size = 0.0035; apply_mods(o)
    sm = o.modifiers.new('sm', 'LAPLACIANSMOOTH'); sm.lambda_factor = 0.5; sm.iterations = 4; apply_mods(o)
    dec = o.modifiers.new('dec', 'DECIMATE'); dec.ratio = 0.22; apply_mods(o)
    o.data.materials.clear(); o.data.materials.append(GL)
    parts = [finish(o, 'fist', 70)]
    # knuckle guard
    kg = rbox('knuckles', (0.07, 0.018, 0.012), (0, -0.322, 0.022), PAD, 0.004, 2)
    parts.append(finish(kg, 'knuckles', 40))
    cuff = cylinder('cuff', 0.039, 0.026, GL, loc=T(0, -0.25, 0), verts=16)
    bevel(cuff, 0.004, 2, 40, harden=False)
    parts.append(finish(cuff, 'cuff', 40))
    join(parts, 'hand:R' if side > 0 else 'hand:L')

build_helmet()
build_carrier()
build_boot()
build_glove(1)
build_glove(-1)

if '--preview' in sys.argv:
    pdir = preview_dir()
    for o in bpy.data.objects: o.hide_render = True
    for name, tgt, dist, el, az in (('head:helmet', (0, 0.04, 0), 0.75, 15, 145), ('chest:carrier', (0, 0.32, 0), 1.4, 12, 150),
                                    ('knee:boot', (0, -0.46, -0.04), 0.7, 15, 130), ('hand:R', (0, -0.3, 0), 0.4, 10, 150)):
        for o in bpy.data.objects: o.hide_render = not (o.name == name or (name == 'head:helmet' and o.name == 'head:headset'))
        preview(os.path.join(pdir, 'kit_' + name.replace(':', '_') + '.png'), target=T(*tgt), dist=dist, elev=el, azim=az)
    for o in bpy.data.objects: o.hide_render = False

for o in bpy.data.objects:
    if o.type == 'MESH':
        print('PART', o.name, len(o.data.polygons), 'faces')
export_glb(os.path.join(out_dir(), 'soldier_kit.glb'))
