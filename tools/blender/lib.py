"""
Helpers for building LEXICON OPS assets in Blender from Python (run headless: blender -b --factory-startup -P script.py).

Conventions
- Units are metres. Model in Blender's Z-up space; the glTF exporter turns it into three.js Y-up:
  three (x, y, z) = blender (x, z, -y). So three.js "forward" (-z) is blender +y, "up" is +z.
  Use T(x, y, z) to write three.js coordinates directly.
- Materials are named after the runtime material that replaces them (e.g. "blade", "glove"); the game swaps
  them for its own shaders, so only the name and a rough colour matter here.
- Every script ends with export_glb(path); preview(path_png) renders a quick check image (Workbench).
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix

def T(x, y, z):
    """three.js coordinates -> blender coordinates."""
    return Vector((x, -z, y))

_mats = {}
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()
    for c in (bpy.data.meshes, bpy.data.materials, bpy.data.objects, bpy.data.armatures):
        for b in list(c):
            c.remove(b)

def mat(name, color=(0.5, 0.5, 0.5), metal=0.0, rough=0.5, emissive=None):
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Roughness'].default_value = rough
    if emissive:
        bsdf.inputs['Emission Color'].default_value = (*emissive, 1)
        bsdf.inputs['Emission Strength'].default_value = 3.0
    m.diffuse_color = (*color, 1)
    _mats[name] = m
    return m

def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj

def mesh_obj(name, verts, faces, material=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.update()
    ob = link(bpy.data.objects.new(name, me))
    if material:
        ob.data.materials.append(material)
    return ob

def select_only(ob):
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob

def apply_mods(ob):
    select_only(ob)
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)

def shade(ob, angle=35, weighted=True):
    """Smooth shading with sharp edges above `angle` degrees, plus weighted normals (crisp hard-surface look)."""
    select_only(ob)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
    if weighted:
        m = ob.modifiers.new('wn', 'WEIGHTED_NORMAL')
        m.keep_sharp = True
        apply_mods(ob)

def bevel(ob, width, segments=2, angle=40, harden=True):
    m = ob.modifiers.new('bevel', 'BEVEL')
    m.width = width
    m.segments = segments
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(angle)
    m.harden_normals = harden
    m.miter_outer = 'MITER_ARC'
    apply_mods(ob)

def subdivide(ob, levels=1):
    m = ob.modifiers.new('subd', 'SUBSURF')
    m.levels = levels
    m.render_levels = levels
    apply_mods(ob)

def profile_prism(name, pts_uv, width, material, plane='side', z0=0.0):
    """
    Extrudes a closed 2D outline into a slab. For knives: u = forward (three -z), v = up (three +y),
    the slab is `width` thick along three x, centred on x = z0.
    """
    bm = bmesh.new()
    top = [bm.verts.new(T(z0 + width / 2, v, -u)) for u, v in pts_uv]
    bot = [bm.verts.new(T(z0 - width / 2, v, -u)) for u, v in pts_uv]
    n = len(pts_uv)
    bm.faces.new(top)
    bm.faces.new(list(reversed(bot)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([bot[i], bot[j], top[j], top[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = link(bpy.data.objects.new(name, me))
    ob.data.materials.append(material)
    return ob

def poly_area_sign(pts):
    return sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))

SHOULDER = []  # the last ground_blade's shoulder line (u, v), for flat icons

def ground_blade(name, outline, edge_idx, thick, grind_w, material, res=0.0018, holes=(), edge_material=None):
    """
    A blade with a real flat grind: the outline (u forward, v up; knife convention) is filled with a fine triangle
    grid and every vertex is pulled towards the centre plane by its distance to the cutting edge (outline points
    edge_idx[0]..edge_idx[1]): the edge is thin, and past `grind_w` the flats keep the spine's full thickness.
    The shoulder line where the bevel meets the flat is built into the mesh (a constrained polyline), so it is
    crisp; with `edge_material` the bevel gets its own material and a sharp crease along that line.
    """
    from mathutils.geometry import delaunay_2d_cdt
    n = len(outline)
    def seg_d(p, a, b):
        ax, ay = b[0] - a[0], b[1] - a[1]
        t = max(0, min(1, ((p[0] - a[0]) * ax + (p[1] - a[1]) * ay) / (ax * ax + ay * ay + 1e-12)))
        return math.hypot(p[0] - a[0] - ax * t, p[1] - a[1] - ay * t)
    def inside(u, v, poly):
        c = False
        for i in range(len(poly)):
            a, b = poly[i], poly[(i + 1) % len(poly)]
            if (a[1] > v) != (b[1] > v) and u < (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1] + 1e-12) + a[0]:
                c = not c
        return c
    i0, i1 = edge_idx
    edge = [outline[k % n] for k in range(i0, i1 + 1)]
    edge_d = lambda u, v: min(seg_d((u, v), edge[k], edge[k + 1]) for k in range(len(edge) - 1))
    rest = [outline[k % n] for k in range(i1, i0 + n + 1)]  # the boundary that is not cutting edge
    rest_d = lambda u, v: min(seg_d((u, v), rest[k], rest[k + 1]) for k in range(len(rest) - 1))
    all_loops = [list(outline)] + [list(h) for h in holes]
    pts, cons = [], []
    for loop in all_loops:
        b = len(pts)
        pts += [tuple(p) for p in loop]
        cons += [(b + k, b + (k + 1) % len(loop)) for k in range(len(loop))]
    # shoulder line: the edge offset inwards by grind_w, kept where it is really grind_w from every part of the edge
    sgn = 1 if poly_area_sign(outline) > 0 else -1
    step = res * 0.7
    dense = []
    for a, b in zip(edge, edge[1:]):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        m = max(1, int(L / step))
        nx, ny = -(b[1] - a[1]) / L * sgn, (b[0] - a[0]) / L * sgn
        for j in range(m):
            t = j / m
            dense.append(((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t), (nx, ny)))
    offs = []
    for k, (p, nrm) in enumerate(dense):
        # average the neighbours' normals so the offset stays smooth round the belly
        sx = sum(dense[j][1][0] for j in range(max(0, k - 2), min(len(dense), k + 3)))
        sy = sum(dense[j][1][1] for j in range(max(0, k - 2), min(len(dense), k + 3)))
        L = math.hypot(sx, sy) or 1
        offs.append((p[0] + sx / L * grind_w, p[1] + sy / L * grind_w))
    # plunge lines: where the edge starts and ends the bevel runs out in an arc round the end point
    def arc(c, n0, tang, first):
        a0 = math.atan2(n0[1], n0[0]); a1 = math.atan2(tang[1], tang[0])
        da = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        m = max(2, int(abs(da) * grind_w / step))
        pts_ = [(c[0] + grind_w * math.cos(a0 + da * j / m), c[1] + grind_w * math.sin(a0 + da * j / m)) for j in range(1, m + 1)]
        return list(reversed(pts_)) if first else pts_
    e0, e1, eN, eM = edge[0], edge[1], edge[-1], edge[-2]
    t0 = (e0[0] - e1[0], e0[1] - e1[1]); tN = (eN[0] - eM[0], eN[1] - eM[1])
    n0 = dense[0][1]
    nN = (-(tN[1]) * sgn, tN[0] * sgn)
    line = []
    for q in arc(e0, n0, t0, True) + offs + arc(eN, nN, tN, False):
        ok = inside(q[0], q[1], outline) and edge_d(*q) > grind_w * 0.97 and rest_d(*q) > res * 0.5
        line.append(q if ok else None)
    line_pts = []
    prev = None
    for q in line:
        if q is None:
            prev = None
            continue
        if prev is not None and math.hypot(q[0] - pts[prev][0], q[1] - pts[prev][1]) < step * 0.5:
            continue
        pts.append(q)
        idx = len(pts) - 1
        line_pts.append(q)
        if prev is not None and math.hypot(q[0] - pts[prev][0], q[1] - pts[prev][1]) < step * 3:
            cons.append((prev, idx))
        prev = idx
    SHOULDER[:] = line_pts
    us = [p[0] for p in outline]; vs = [p[1] for p in outline]
    u0, u1, v0, v1 = min(us), max(us), min(vs), max(vs)
    a = u0
    while a < u1:
        b = v0
        while b < v1:
            if inside(a, b, outline) and not any(inside(a, b, h) for h in holes):
                dmin = min(seg_d((a, b), lp[k], lp[(k + 1) % len(lp)]) for lp in all_loops for k in range(len(lp)))
                if dmin > res * 0.6 and all(abs(a - q[0]) + abs(b - q[1]) > res * 0.6 for q in line_pts):
                    pts.append((a, b))
            b += res
        a += res
    out = delaunay_2d_cdt([Vector(p) for p in pts], cons, [], 1, 1e-7)
    vco, faces = out[0], out[2]
    keep = []
    for f in faces:
        cu = sum(vco[i].x for i in f) / len(f); cv = sum(vco[i].y for i in f) / len(f)
        if inside(cu, cv, outline) and not any(inside(cu, cv, h) for h in holes):
            keep.append(list(f))
    top, bot = [], []
    dist = [edge_d(p.x, p.y) for p in vco]
    for p, d in zip(vco, dist):
        half = max(0.00012, thick / 2 * min(1.0, d / grind_w))  # flat (V) grind up to a crisp shoulder
        top.append(T(half, p.y, -p.x))
        bot.append(T(-half, p.y, -p.x))
    nv = len(vco)
    fcs = keep + [[i + nv for i in reversed(f)] for f in keep]
    is_bevel = [max(dist[i] for i in f) < grind_w * 1.001 for f in keep]
    mats = is_bevel + is_bevel
    cnt = {}
    for f in keep:
        for k in range(len(f)):
            e = (f[k], f[(k + 1) % len(f)])
            cnt[e] = cnt.get(e, 0) + 1
    for (x, y), c in cnt.items():
        if (y, x) not in cnt:
            fcs.append([y, x, x + nv, y + nv])
            mats.append(dist[x] < grind_w * 0.5)
    ob = mesh_obj(name, top + bot, fcs, material)
    if edge_material:
        ob.data.materials.append(edge_material)
        for poly, m in zip(ob.data.polygons, mats):
            poly.material_index = 1 if m else 0
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.00003)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if edge_material:
        for e in bm.edges:
            if len(e.link_faces) == 2 and e.link_faces[0].material_index != e.link_faces[1].material_index:
                e.smooth = False
    bm.to_mesh(ob.data); bm.free()
    return ob

def bezier(p0, p1, p2, p3, n=12, end=True):
    """Points of a cubic Bezier in 2D (n segments; the last point only if `end`)."""
    out = []
    for i in range(n + (1 if end else 0)):
        t = i / n; s = 1 - t
        out.append((s ** 3 * p0[0] + 3 * s * s * t * p1[0] + 3 * s * t * t * p2[0] + t ** 3 * p3[0],
                    s ** 3 * p0[1] + 3 * s * s * t * p1[1] + 3 * s * t * t * p2[1] + t ** 3 * p3[1]))
    return out

def loft(name, stations, material, n=40, expo=2.6, cap=True):
    """
    Handle-style loft along the knife axis. stations: (u, half_width, top, bottom[, radial(a) -> scale]).
    Each section is a superellipse (|cos|^(2/expo)) spanning x = +-half_width and v = bottom..top.
    """
    bm = bmesh.new()
    rings = []
    for st in stations:
        u, w, top, bot = st[:4]
        rad = st[4] if len(st) > 4 else None
        c, hh = (top + bot) / 2, (top - bot) / 2
        ring = []
        for i in range(n):
            a = i / n * math.pi * 2
            ca, sa = math.cos(a), math.sin(a)
            x = w * math.copysign(abs(ca) ** (2 / expo), ca)
            y = hh * math.copysign(abs(sa) ** (2 / expo), sa)
            k = rad(a) if rad else 1.0
            ring.append(bm.verts.new(T(x * k, c + y * k, -u)))
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new([r0[i], r0[j], r1[j], r1[i]])
    if cap:
        for ring in (rings[0], rings[-1]):
            ctr = bm.verts.new(sum((v.co for v in ring), Vector()) / n)
            for i in range(n):
                bm.faces.new([ring[i], ring[(i + 1) % n], ctr])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    ob = link(bpy.data.objects.new(name, me))
    ob.data.materials.append(material)
    return ob

def annulus(name, cu, cv, r_out, r_in, width, material, n=64, x0=0.0):
    """Flat ring in the blade plane (centre u, v; axis along x), `width` thick."""
    bm = bmesh.new()
    def ring(r, x):
        return [bm.verts.new(T(x, cv + r * math.sin(i / n * 2 * math.pi), -(cu + r * math.cos(i / n * 2 * math.pi)))) for i in range(n)]
    oa, ob_, ia, ib = ring(r_out, x0 + width / 2), ring(r_out, x0 - width / 2), ring(r_in, x0 + width / 2), ring(r_in, x0 - width / 2)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([oa[i], oa[j], ia[j], ia[i]])
        bm.faces.new([ob_[j], ob_[i], ib[i], ib[j]])
        bm.faces.new([ob_[i], ob_[j], oa[j], oa[i]])
        bm.faces.new([ia[i], ia[j], ib[j], ib[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    o = link(bpy.data.objects.new(name, me))
    o.data.materials.append(material)
    return o

def prism_xy(name, pts_xy, u0, u1, material):
    """A plate across the knife axis (guard, bolster): outline in (x, v), extruded along u from u0 to u1."""
    bm = bmesh.new()
    a = [bm.verts.new(T(x, y, -u0)) for x, y in pts_xy]
    b = [bm.verts.new(T(x, y, -u1)) for x, y in pts_xy]
    n = len(pts_xy)
    bm.faces.new(a); bm.faces.new(list(reversed(b)))
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([a[i], a[j], b[j], b[i]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    o = link(bpy.data.objects.new(name, me))
    o.data.materials.append(material)
    return o

def rounded_rect(w, h, r, cy=0.0, n=6):
    """Outline of a rounded rectangle (half extents w, h) centred on (0, cy)."""
    pts = []
    for cx_, cy_, a0 in ((w - r, h - r, 0), (-w + r, h - r, 90), (-w + r, -h + r, 180), (w - r, -h + r, 270)):
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            pts.append((cx_ + r * math.cos(a), cy + cy_ + r * math.sin(a)))
    return pts

def boolean_cut(ob, cutter):
    m = ob.modifiers.new('cut', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = cutter; m.solver = 'EXACT'
    apply_mods(ob)
    bpy.data.objects.remove(cutter)

def cylinder(name, r, depth, material, loc=(0, 0, 0), rot=(0, 0, 0), verts=24):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts, location=loc, rotation=rot)
    ob = bpy.context.active_object
    ob.name = name
    ob.data.materials.append(material)
    return ob

def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = bpy.context.active_object
    ob.name = name
    return ob

def export_glb(path, skins=False, extra=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    kw = dict(filepath=path, export_format='GLB', export_yup=True, export_apply=True, export_texcoords=True,
              export_normals=True, export_materials='EXPORT', export_skins=skins, export_animations=False,
              export_attributes=True, use_selection=False)
    if extra:
        kw.update(extra)
    bpy.ops.export_scene.gltf(**kw)
    print('EXPORTED', path)

def preview(path_png, target=(0, 0, 0), dist=0.5, elev=20, azim=35, size=(1200, 800), lens=60):
    """Quick Workbench render (studio lighting, cavity) to check a model by eye."""
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = 'MATERIAL'
    sc.display.shading.show_cavity = True
    sc.display.shading.cavity_type = 'BOTH'
    sc.display.shading.show_specular_highlight = True
    sc.render.resolution_x, sc.render.resolution_y = size
    sc.render.film_transparent = False
    sc.world = sc.world or bpy.data.worlds.new('w')
    cam = bpy.data.cameras.new('cam'); cam.lens = lens
    co = link(bpy.data.objects.new('cam', cam))
    t = Vector(target)
    e, a = math.radians(elev), math.radians(azim)
    co.location = t + Vector((math.cos(e) * math.sin(a), -math.cos(e) * math.cos(a), math.sin(e))) * dist
    d = t - co.location
    co.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    sc.camera = co
    sc.render.filepath = path_png
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(co)
    print('PREVIEW', path_png)

def out_dir():
    """Where models go: <project>/public/assets/models/blender (path passed after `--` or derived from this file)."""
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.normpath(os.path.join(here, '..', '..', 'public', 'assets', 'models', 'blender'))

def preview_dir():
    here = os.path.dirname(os.path.abspath(__file__))
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return argv[0] if argv else os.path.join(here, 'previews')
