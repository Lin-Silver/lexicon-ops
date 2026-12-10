"""
Runs inside Blender and executes Python sent by the LEXICON OPS Blender MCP server (server.py).

    blender [-b] --factory-startup --python bridge.py -- --port 9877 --token <secret>

Listens on 127.0.0.1 only; every request must carry the token the server generated. One JSON object per line:
    request  {"token": "...", "code": "..."}
    response {"ok": true, "output": "<stdout+stderr>", "result": "<repr of `result` if the code set it>"}
The code runs in one persistent namespace (bpy, bmesh, math, mathutils and tools/blender/lib.py as `lib` are already
imported), so objects and variables survive between calls. In background mode (-b) requests are served on the main
thread in a blocking loop; with the UI open they are polled from a timer so the window stays responsive and the user
can watch the scene change.
"""
import bpy, json, os, socket, sys, traceback, io, contextlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))  # tools/blender, for `import lib`

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
PORT = int(argv[argv.index('--port') + 1]) if '--port' in argv else 9877
TOKEN = argv[argv.index('--token') + 1] if '--token' in argv else os.environ.get('BLENDER_MCP_TOKEN', '')

namespace = {'__name__': '__blender_mcp__'}
exec('import bpy, bmesh, math, mathutils\nfrom mathutils import Vector, Matrix, Euler\nimport lib', namespace)


def run(code):
    buf = io.StringIO()
    namespace.pop('result', None)
    ok = True
    with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
        try:
            exec(compile(code, '<mcp>', 'exec'), namespace)
        except SystemExit:
            pass
        except Exception:
            ok = False
            traceback.print_exc()
    res = namespace.get('result')
    return {'ok': ok, 'output': buf.getvalue()[-60000:], 'result': None if res is None else repr(res)[:60000]}


def handle(line):
    try:
        req = json.loads(line)
    except ValueError:
        return {'ok': False, 'output': 'bad request'}
    if not TOKEN or req.get('token') != TOKEN:
        return {'ok': False, 'output': 'unauthorised'}
    if req.get('quit'):
        return {'ok': True, 'output': 'bye', 'quit': True}
    return run(req.get('code', ''))


srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(('127.0.0.1', PORT))
srv.listen(4)
print(f'BLENDER_MCP_BRIDGE ready on 127.0.0.1:{PORT}', flush=True)


def serve(conn):
    """One connection: requests until the client closes it. Returns True when asked to quit."""
    data = b''
    with conn:
        while True:
            chunk = conn.recv(1 << 20)
            if not chunk:
                return False
            data += chunk
            while b'\n' in data:
                line, data = data.split(b'\n', 1)
                resp = handle(line.decode('utf-8'))
                conn.sendall((json.dumps(resp) + '\n').encode('utf-8'))
                if resp.get('quit'):
                    return True


if bpy.app.background:
    while True:
        c, _ = srv.accept()
        if serve(c):
            break
    srv.close()
    sys.exit(0)
else:
    srv.setblocking(False)

    def poll():
        try:
            c, _ = srv.accept()
        except BlockingIOError:
            return 0.1
        c.setblocking(True)
        if serve(c):
            srv.close()
            bpy.ops.wm.quit_blender()
            return None
        return 0.05

    bpy.app.timers.register(poll, persistent=True)
