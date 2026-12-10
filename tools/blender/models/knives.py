"""
The two knife skins, modelled for the first-person view (knife convention: u = forward along the blade (three -z),
v = up towards the spine (three +y), the blade's thickness along x, the guard's front face at u = 0).

EDGE      tactical clip-point knife: high flat grind with a polished bevel, sharpened swedge, jimping, a steel
          guard, an overmoulded handle with finger grooves and grip rings, and a steel pommel with a lanyard hole.
CRESCENT  an original forward-grip ring knife: a crescent blade (convex belly, upswept tip) in black steel with a
          mirror bevel and a glowing inlay along the spine, a short three-finger G10 handle with a teal liner,
          and a finger ring at the pommel that the little finger goes through (the knife spins round it).

Also writes src/render/knifeOutlines.ts (the side outlines) so the menu icons are drawn from the same shapes.
"""
import bpy, math, os, sys, json
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from lib import *

PREVIEW = '--preview' in sys.argv
outlines = {}

def knife_preview(name):
    if not PREVIEW: return
    pdir = preview_dir()
    preview(os.path.join(pdir, f'{name}_side.png'), target=T(0, 0, -0.03), dist=0.42, elev=0, azim=90, lens=50)
    preview(os.path.join(pdir, f'{name}_persp.png'), target=T(0, 0, -0.04), dist=0.3, elev=28, azim=60, lens=50)
    preview(os.path.join(pdir, f'{name}_edge.png'), target=T(0, 0, -0.1), dist=0.16, elev=-10, azim=130, lens=50)

# ============================================================== EDGE
def build_edge():
    reset()
    BLADE = mat('blade', (0.36, 0.37, 0.39), 0.9, 0.34)
    EDGE = mat('edge', (0.78, 0.79, 0.8), 1.0, 0.14)
    STEEL = mat('steel', (0.3, 0.3, 0.29), 0.75, 0.42)
    POLY = mat('polymer', (0.12, 0.12, 0.11), 0.0, 0.72)

    TH = 0.0042
    # outline: ricasso, straight edge, belly up to the tip, sharpened swedge, spine with jimping
    edge_pts = [(0.0005, -0.0118), (0.018, -0.0118), (0.11, -0.0118)] + bezier((0.115, -0.0118), (0.152, -0.0118), (0.173, -0.0058), (0.183, 0.0035), 14)
    tip = len(edge_pts) - 1
    swedge = bezier((0.183, 0.0035), (0.168, 0.0083), (0.145, 0.0112), (0.122, 0.0112), 10)[1:]
    jimp = []
    u = 0.042
    while u > 0.014:
        jimp += [(u, 0.0112), (u - 0.0014, 0.0101)]
        u -= 0.0028
    outline = edge_pts + swedge + [(0.06, 0.0112)] + jimp + [(0.01, 0.0112), (0.0005, 0.0112)]
    blade = ground_blade('blade', outline, (1, tip + 6), TH, 0.0165, BLADE, res=0.0011, edge_material=EDGE)
    shade(blade, 38, weighted=False)

    # guard: a plate across the blade, deeper on the edge side
    g = prism_xy('guard', rounded_rect(0.0108, 0.0195, 0.0045, cy=-0.0045), -0.004, 0.003, STEEL)
    bevel(g, 0.0012, 2, 40); shade(g, 40)

    # overmoulded handle: palm swell on the spine side, three finger grooves underneath, grip rings
    def groove(u):  # 0..1 dips between the fingers
        return sum(math.exp(-((u - c) / 0.0045) ** 2) for c in (-0.03, -0.054, -0.078))
    def rings(u):
        if not -0.1 < u < -0.016: return 0.0
        f = (u * 1000 / 6.5) % 1.0
        return 1.0 if 0.0 < f < 0.22 else 0.0
    st = []
    u = -0.002
    while u >= -0.113:
        t = (-u) / 0.113
        w = 0.0105 + 0.0013 * math.sin(t * math.pi) - 0.0005 * groove(u)
        top = 0.0118 + 0.0016 * math.sin(min(1, t * 1.15) * math.pi)
        bot = -0.0132 - 0.0022 * (1 - groove(u)) * (0.4 + 0.6 * math.sin(t * math.pi))
        k = 1 - 0.035 * rings(u)
        st.append((u, w * k, top * k, bot * k))
        u -= 0.0007
    h = loft('handle', st, POLY, n=48)
    shade(h, 55, weighted=False)

    # pommel: steel cap with a glass breaker and a lanyard hole
    pst = []
    for i in range(13):
        t = i / 12
        u = -0.110 - 0.017 * t
        k = 1.0 + 0.06 * math.sin(min(1, t * 1.6) * math.pi * 0.5) - 0.3 * max(0, (t - 0.72) / 0.28) ** 2
        pst.append((u, 0.0118 * k, 0.0128 * k, -0.0152 * k))
    pm = loft('pommel', pst, STEEL, n=40)
    cut = cylinder('hole', 0.0032, 0.05, STEEL, loc=T(0, -0.002, 0.12), rot=(0, math.radians(90), 0), verts=24)
    boolean_cut(pm, cut)
    bevel(pm, 0.0006, 2, 50); shade(pm, 45)

    outlines['edge'] = {'blade': outline, 'handle': [(s[0], s[2]) for s in st] + [(s[0], s[3]) for s in reversed(st)],
                        'bevel': outline[1:tip + 7] + list(reversed(SHOULDER))}
    knife_preview('edge')
    export_glb(os.path.join(out_dir(), 'knife_edge.glb'))

# ============================================================== CRESCENT
RING_U, RING_RO, RING_RI = -0.0745, 0.0178, 0.0118

def build_crescent():
    reset()
    BLACK = mat('blackSteel', (0.06, 0.065, 0.07), 0.85, 0.34)
    POLISH = mat('polish', (0.82, 0.84, 0.86), 1.0, 0.1)
    G10 = mat('g10', (0.07, 0.085, 0.09), 0.05, 0.58)
    LINER = mat('liner', (0.05, 0.45, 0.42), 0.1, 0.45)
    GLOW = mat('glow', (0.05, 0.17, 0.16), 0.0, 0.3, emissive=(0.25, 0.95, 0.87))
    BOLT = mat('bolt', (0.75, 0.77, 0.79), 1.0, 0.18)

    TH = 0.0044
    edge_pts = [(0.0005, -0.0122), (0.014, -0.0125)] + bezier((0.016, -0.0125), (0.075, -0.019), (0.138, -0.0135), (0.159, 0.0145), 22)[1:]
    tip = len(edge_pts) - 1
    spine = bezier((0.159, 0.0145), (0.122, 0.0128), (0.064, 0.0072), (0.012, 0.0108), 18)[1:]
    outline = edge_pts + spine + [(0.0005, 0.0108)]
    blade = ground_blade('blade', outline, (1, tip), TH, 0.017, BLACK, res=0.0011, edge_material=POLISH)
    shade(blade, 38, weighted=False)

    # glowing inlay: a narrow strip following the spine 3.6 mm below it, set through the blade
    sp = [p for p in bezier((0.159, 0.0145), (0.122, 0.0128), (0.064, 0.0072), (0.012, 0.0108), 60) if 0.026 < p[0] < 0.114]
    off = lambda p, d: (p[0], p[1] - d)
    strip = [off(p, 0.0036 - 0.0008) for p in sp] + [off(p, 0.0036 + 0.0008) for p in reversed(sp)]
    inl = profile_prism('inlay', strip, TH + 0.0003, GLOW)

    # integral finger guard and the steel tang that becomes the ring
    g = prism_xy('guard', rounded_rect(0.0072, 0.0172, 0.0038, cy=-0.0058), -0.0035, 0.0025, BLACK)
    bevel(g, 0.0011, 2, 40); shade(g, 40)
    ring = annulus('ring', RING_U, 0.0, RING_RO, RING_RI, 0.0108, BLACK, n=72)
    bevel(ring, 0.0019, 3, 40); shade(ring, 40)
    rim = annulus('ring_glow', RING_U, 0.0, RING_RI + 0.0006, RING_RI - 0.0004, 0.0016, GLOW, n=72)

    # three-finger G10 handle over a teal liner
    def groove(u):
        return sum(math.exp(-((u - c) / 0.0042) ** 2) for c in (-0.022, -0.042))
    st = []
    u = -0.0015
    while u >= -0.0585:
        t = (-u) / 0.058
        w = 0.0098 + 0.0008 * math.sin(t * math.pi)
        top = 0.0112 + 0.001 * math.sin(t * math.pi)
        bot = -0.0128 - 0.0018 * (1 - groove(u))
        st.append((u, w, top, bot))
        u -= 0.0008
    h = loft('scales', st, G10, n=44, expo=3.2)
    shade(h, 55, weighted=False)
    side = [(s[0], s[2]) for s in st] + [(s[0], s[3]) for s in reversed(st)]
    grow = [(u + (0.0007 if u > -0.03 else -0.0007), v + math.copysign(0.0007, v)) for u, v in side]
    ln = profile_prism('liner', grow, 0.0034, LINER)
    bevel(ln, 0.0003, 1, 40)
    for bu in (-0.012, -0.048):
        b = cylinder(f'bolt{bu}', 0.0028, 0.0212, BOLT, loc=T(0, -0.0008, -bu), rot=(0, math.radians(90), 0), verts=20)
        bevel(b, 0.0006, 2, 40); shade(b, 40)

    outlines['crescent'] = {'blade': outline, 'handle': side, 'inlay': strip,
                            'ring': [RING_U, RING_RO, RING_RI], 'bevel': outline[1:tip + 1] + list(reversed(SHOULDER))}
    knife_preview('crescent')
    export_glb(os.path.join(out_dir(), 'knife_crescent.glb'))

build_edge()
build_crescent()

# side outlines for the menu icons
src = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'src', 'render', 'knifeOutlines.ts'))
def pts(a): return '[' + ', '.join(f'[{u:.4f}, {v:.4f}]' for u, v in a) + ']'
with open(src, 'w', encoding='utf-8') as f:
    f.write('// Generated by tools/blender/models/knives.py (npm run models): side outlines of the Blender knife models,\n')
    f.write('// u = forward along the blade, v = up (metres). Used for the flat menu icons.\n')
    f.write('type Pts = [number, number][];\n')
    e, c = outlines['edge'], outlines['crescent']
    f.write(f'export const EDGE_OUTLINE = {{ blade: {pts(e["blade"])} as Pts, bevel: {pts(e["bevel"])} as Pts, handle: {pts(e["handle"][::3])} as Pts }};\n')
    f.write(f'export const CRESCENT_OUTLINE = {{ blade: {pts(c["blade"])} as Pts, bevel: {pts(c["bevel"])} as Pts, handle: {pts(c["handle"][::2])} as Pts, inlay: {pts(c["inlay"])} as Pts, ring: [{", ".join(f"{x:.4f}" for x in c["ring"])}] as [number, number, number] }};\n')
print('WROTE', src)
