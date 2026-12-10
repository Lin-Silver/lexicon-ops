"""
LEXICON OPS Blender MCP server: lets Claude drive Blender (Python, scene queries, renders, the model pipeline).

Standard MCP over stdio (JSON-RPC 2.0, one message per line), standard library only, no network access beyond
127.0.0.1. It starts its own Blender with bridge.py (headless by default, or with the window open so the user can
watch) and talks to it over a localhost socket guarded by a random per-session token. Register it with Claude Code:

    claude mcp add --scope user blender -- python D:/Games/lexicon-ops/tools/blender/mcp/server.py

Tools: blender_start, blender_status, blender_python, blender_scene, blender_render, blender_model, blender_build,
blender_stop. Blender is found through the BLENDER environment variable, then the usual install folders.
"""
import base64, glob, json, os, secrets, socket, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.dirname(HERE)                      # tools/blender
PROJECT = os.path.dirname(os.path.dirname(TOOLS))  # project root
RENDERS = os.path.join(HERE, 'renders')
LOG = os.path.join(HERE, 'blender.log')
VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']

state = {'proc': None, 'port': None, 'token': None, 'gui': False}


def log(*a):
    print('[blender-mcp]', *a, file=sys.stderr, flush=True)


def find_blender():
    env = os.environ.get('BLENDER')
    if env and os.path.exists(env):
        return env
    pats = [r'C:\Program Files\Blender Foundation\Blender*\blender.exe', '/Applications/Blender.app/Contents/MacOS/Blender',
            '/usr/bin/blender', '/snap/bin/blender', '/opt/blender*/blender']
    for p in pats:
        hits = sorted(glob.glob(p), reverse=True)  # newest version first
        if hits:
            return hits[0]
    return None


def alive():
    return state['proc'] is not None and state['proc'].poll() is None


def free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    port = s.getsockname()[1]
    s.close()
    return port


def start(gui=False):
    if alive():
        if bool(gui) == state['gui']:
            return f"Blender already running ({'window' if state['gui'] else 'headless'}) on port {state['port']}."
        stop()
    exe = find_blender()
    if not exe:
        raise RuntimeError('Blender not found: install Blender 4.2+ or set BLENDER to its executable.')
    port, token = free_port(), secrets.token_hex(16)
    args = [exe] + ([] if gui else ['-b']) + ['--factory-startup', '--python', os.path.join(HERE, 'bridge.py'), '--', '--port', str(port), '--token', token]
    out = open(LOG, 'w', encoding='utf-8', errors='replace')
    state.update(proc=subprocess.Popen(args, stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, cwd=PROJECT), port=port, token=token, gui=bool(gui))
    t0 = time.time()
    while time.time() - t0 < 90:
        if not alive():
            raise RuntimeError(f'Blender exited during start-up; see {LOG}')
        try:
            socket.create_connection(('127.0.0.1', port), timeout=0.5).close()
            break
        except OSError:
            time.sleep(0.25)
    else:
        stop()
        raise RuntimeError('Blender did not open the bridge within 90 s')
    ver = send('import bpy; result = bpy.app.version_string')['result']
    return f"Started Blender {ver.strip(chr(39))} ({'window' if gui else 'headless'}) from {exe}."


def send(code, timeout=600, quit=False):
    if not alive():
        start(False)
    msg = {'token': state['token'], 'code': code}
    if quit:
        msg['quit'] = True
    with socket.create_connection(('127.0.0.1', state['port']), timeout=timeout) as s:
        s.sendall((json.dumps(msg) + '\n').encode('utf-8'))
        data = b''
        while not data.endswith(b'\n'):
            chunk = s.recv(1 << 20)
            if not chunk:
                break
            data += chunk
    return json.loads(data.decode('utf-8'))


def stop():
    if alive():
        try:
            send('', timeout=10, quit=True)
            state['proc'].wait(10)
        except Exception:
            state['proc'].kill()
    state.update(proc=None, port=None, token=None, gui=False)
    return 'Blender stopped.'


def py_result(r):
    text = r.get('output') or ''
    if r.get('result') is not None:
        text += ('\n' if text else '') + 'result = ' + r['result']
    return text or ('ok' if r.get('ok') else 'error')


SCENE = r'''
import bpy
rows = []
for o in bpy.data.objects:
    if o.type == 'MESH':
        me = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
        info = f"{len(me.vertices)} v / {len(me.polygons)} f, mats {[s.material.name for s in o.material_slots if s.material]}"
        o.to_mesh_clear()
    else:
        info = o.type.lower()
    d = o.dimensions
    rows.append(f"{o.name:32s} {info}  dims {d.x:.3f}x{d.y:.3f}x{d.z:.3f}  at ({o.location.x:.3f}, {o.location.y:.3f}, {o.location.z:.3f})" + (f"  parent {o.parent.name}" if o.parent else ''))
print('\n'.join(rows) or 'empty scene')
'''

RENDER = r'''
import bpy, math
from mathutils import Vector
sc = bpy.context.scene
names = {names!r}
objs = [o for o in sc.objects if o.type == 'MESH' and o.visible_get() and (not names or o.name in names or any(o.name.startswith(n) for n in names))]
if not objs:
    raise RuntimeError('nothing to render')
pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
center, radius = (lo + hi) / 2, max((hi - lo).length / 2, 1e-3)
hidden = []
if names:
    for o in sc.objects:
        if o.type == 'MESH' and o not in objs and not o.hide_render:
            o.hide_render = True; hidden.append(o)
sc.render.engine = 'BLENDER_WORKBENCH'
sh = sc.display.shading
sh.light = 'STUDIO'; sh.color_type = {color!r}; sh.show_cavity = True; sh.cavity_type = 'BOTH'
sh.show_specular_highlight = True; sh.show_shadows = True; sh.single_color = (0.62, 0.62, 0.6)
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = {w}, {h}, 100
sc.render.film_transparent = False
sc.world = sc.world or bpy.data.worlds.new('World')
cam = bpy.data.cameras.new('_mcp_cam'); cam.lens = {lens}
co = bpy.data.objects.new('_mcp_cam', cam); sc.collection.objects.link(co)
e, a = math.radians({elev}), math.radians({azim})
fov = 2 * math.atan(18 / {lens}) * min(1, {w} / {h})
dist = radius / math.sin(fov / 2) * {zoom}
co.location = center + Vector((math.cos(e) * math.sin(a), math.cos(e) * math.cos(a), math.sin(e))) * dist  # azimuth 0: from +Y, the front of a model facing three.js -Z
co.rotation_euler = (center - co.location).to_track_quat('-Z', 'Y').to_euler()
prev = sc.camera; sc.camera = co
sc.render.filepath = {path!r}
bpy.ops.render.render(write_still=True)
sc.camera = prev
bpy.data.objects.remove(co); bpy.data.cameras.remove(cam)
for o in hidden: o.hide_render = False
result = f"{{len(objs)}} objects, centre ({{center.x:.3f}}, {{center.y:.3f}}, {{center.z:.3f}}), radius {{radius:.3f}}"
'''

MODEL = r'''
import sys, runpy, lib, importlib
importlib.reload(lib)
_export = lib.export_glb
if not {export!r}:
    lib.export_glb = lambda *a, **k: print('export skipped')
sys.argv = ['blender', '--', {previews!r}]
try:
    runpy.run_path({path!r}, run_name='__main__')
finally:
    lib.export_glb = _export
result = sorted(o.name for o in bpy.data.objects)
'''

TOOLS_LIST = [
    {'name': 'blender_start', 'description': 'Start Blender with the MCP bridge (headless by default; gui=true opens the Blender window so the user can watch). Other tools start a headless Blender automatically when needed.',
     'inputSchema': {'type': 'object', 'properties': {'gui': {'type': 'boolean', 'description': 'Open the Blender window instead of running headless.'}}}},
    {'name': 'blender_status', 'description': 'Whether Blender is running, its version, mode and scene size.', 'inputSchema': {'type': 'object', 'properties': {}}},
    {'name': 'blender_python', 'description': 'Run Python inside Blender in one persistent namespace (bpy, bmesh, math, mathutils, Vector/Matrix/Euler and tools/blender/lib.py as `lib` are imported). Assign `result` to return a value; print() output is returned too.',
     'inputSchema': {'type': 'object', 'properties': {'code': {'type': 'string'}}, 'required': ['code']}},
    {'name': 'blender_scene', 'description': 'List the objects in the scene: type, vertex/face counts, materials, size, position, parent.', 'inputSchema': {'type': 'object', 'properties': {}}},
    {'name': 'blender_render', 'description': 'Render the scene (or some objects, matched by name or name prefix) with Workbench studio lighting and return the image. Azimuth 0 looks at the front of a model that faces three.js -Z (Blender +Y), 90 at its right side (+X), 180 at its back; elevation in degrees.',
     'inputSchema': {'type': 'object', 'properties': {
         'objects': {'type': 'array', 'items': {'type': 'string'}}, 'azimuth': {'type': 'number'}, 'elevation': {'type': 'number'},
         'zoom': {'type': 'number', 'description': '1 frames the objects, smaller is closer.'}, 'width': {'type': 'integer'}, 'height': {'type': 'integer'},
         'lens': {'type': 'number'}, 'color': {'type': 'string', 'enum': ['MATERIAL', 'SINGLE', 'OBJECT', 'RANDOM', 'VERTEX']}}}},
    {'name': 'blender_model', 'description': 'Build one of the project model scripts (tools/blender/models/<name>.py: hand, knives, soldier, ...) inside the running Blender so it can be inspected and rendered; export=true also writes its GLB.',
     'inputSchema': {'type': 'object', 'properties': {'name': {'type': 'string'}, 'export': {'type': 'boolean'}}, 'required': ['name']}},
    {'name': 'blender_build', 'description': 'Run the project model pipeline (npm run models): rebuild the GLBs in public/assets/models/blender, optionally only some scripts and with preview renders.',
     'inputSchema': {'type': 'object', 'properties': {'models': {'type': 'array', 'items': {'type': 'string'}}, 'preview': {'type': 'boolean'}}}},
    {'name': 'blender_stop', 'description': 'Quit the Blender this server started.', 'inputSchema': {'type': 'object', 'properties': {}}},
]


def text(s, error=False):
    return {'content': [{'type': 'text', 'text': s}], 'isError': error}


def call(name, a):
    if name == 'blender_start':
        return text(start(a.get('gui', False)))
    if name == 'blender_status':
        if not alive():
            return text(f'Blender is not running (found: {find_blender() or "none"}).')
        r = send('import bpy; result = (bpy.app.version_string, bpy.app.background, len(bpy.data.objects))')
        return text(f"running ({'window' if state['gui'] else 'headless'}), port {state['port']}: {r.get('result')}")
    if name == 'blender_python':
        r = send(a['code'])
        return text(py_result(r), not r.get('ok'))
    if name == 'blender_scene':
        r = send(SCENE)
        return text(py_result(r), not r.get('ok'))
    if name == 'blender_render':
        os.makedirs(RENDERS, exist_ok=True)
        path = os.path.join(RENDERS, f'render_{int(time.time() * 1000)}.png')
        w, h = int(a.get('width', 1000)), int(a.get('height', 800))
        code = RENDER.format(names=list(a.get('objects') or []), color=a.get('color', 'MATERIAL'), w=w, h=h, lens=float(a.get('lens', 50)),
                             elev=float(a.get('elevation', 12)), azim=float(a.get('azimuth', 30)), zoom=float(a.get('zoom', 1.0)), path=path)
        r = send(code)
        if not r.get('ok') or not os.path.exists(path):
            return text(py_result(r), True)
        with open(path, 'rb') as f:
            data = base64.b64encode(f.read()).decode('ascii')
        return {'content': [{'type': 'image', 'data': data, 'mimeType': 'image/png'}, {'type': 'text', 'text': f"{r.get('result')} - saved {path}"}], 'isError': False}
    if name == 'blender_model':
        path = os.path.join(TOOLS, 'models', f"{a['name']}.py")
        if not os.path.exists(path):
            return text(f'no model script {path}', True)
        r = send(MODEL.format(export=bool(a.get('export', False)), previews=os.path.join(TOOLS, 'previews'), path=path))
        return text(py_result(r), not r.get('ok'))
    if name == 'blender_build':
        cmd = ['node', os.path.join(TOOLS, 'build.mjs')] + list(a.get('models') or []) + (['--preview'] if a.get('preview') else [])
        p = subprocess.run(cmd, cwd=PROJECT, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=1800)
        return text((p.stdout + p.stderr).strip() or f'exit {p.returncode}', p.returncode != 0)
    if name == 'blender_stop':
        return text(stop())
    raise KeyError(name)


def reply(id_, result=None, error=None):
    msg = {'jsonrpc': '2.0', 'id': id_}
    if error:
        msg['error'] = error
    else:
        msg['result'] = result
    sys.stdout.write(json.dumps(msg) + '\n')
    sys.stdout.flush()


def main():
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        try:
            msg = json.loads(raw)
        except ValueError:
            reply(None, error={'code': -32700, 'message': 'parse error'})
            continue
        method, id_ = msg.get('method'), msg.get('id')
        if id_ is None:
            continue  # notifications (initialized, cancelled) need no answer
        try:
            if method == 'initialize':
                want = msg.get('params', {}).get('protocolVersion')
                reply(id_, {'protocolVersion': want if want in VERSIONS else VERSIONS[0], 'capabilities': {'tools': {}},
                            'serverInfo': {'name': 'lexicon-blender', 'version': '1.0.0'},
                            'instructions': 'Blender for LEXICON OPS. Model scripts live in tools/blender/models (see .claude/skills/blender/SKILL.md); build them with blender_model to inspect and blender_render to look at them.'})
            elif method == 'ping':
                reply(id_, {})
            elif method == 'tools/list':
                reply(id_, {'tools': TOOLS_LIST})
            elif method == 'tools/call':
                p = msg.get('params', {})
                try:
                    reply(id_, call(p.get('name'), p.get('arguments') or {}))
                except KeyError as e:
                    reply(id_, error={'code': -32602, 'message': f'unknown tool {e}'})
                except Exception as e:  # tool failures are results, so the model can see and fix them
                    reply(id_, text(f'{type(e).__name__}: {e}', True))
            else:
                reply(id_, error={'code': -32601, 'message': f'method not found: {method}'})
        except Exception as e:
            reply(id_, error={'code': -32603, 'message': str(e)})
    stop()


if __name__ == '__main__':
    try:
        main()
    finally:
        if alive():
            stop()
