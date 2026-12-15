#!/usr/bin/env python3
"""Replay actual WASD input against the production build. Not a visual or timing gate."""
import argparse
import functools
import hashlib
import json
import math
import platform
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parent.parent
VIEW = {'width': 960, 'height': 540}
# Each route starts with exactly one positioning call. Inputs then persist for N
# rendered steps (4.2 m/s at 1/15 s). x,z are local to the rendered building.
ROUTES = [
    # name, x, z, yaw relative to house, held key, frames, expected x,z
    ('left-forward', -3.1, 7.2, 0, 'w', 7, -3.1, 5.24),
    ('left-across', -5.2, 5.56, 0, 'd', 10, -2.4, 5.56),
    ('right-across', 5.2, 5.56, 0, 'a', 10, 2.4, 5.56),
    ('camera-inward', -3.1, 8.4, math.pi, 's', 5, -3.1, 7.0),
    ('stair-approach', 0, 8.4, 0, 'w', 5, 0, 7.0),
    ('right-wall', 3.1, 5.3, 0, 'w', 6, 3.1, 4.348),
]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


START = """() => {
    const g=window.__GUWORLD__, w=g.world, gl=w.renderer.getContext();
    g.hold(true); g.startQuickPlay('A');
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    const houses=w.arch.colliders.filter(b=>b.deck);
    const school=houses.findIndex(b=>b.cx===-45 && b.cz===-35);
    if (school===-1) throw Error('Academy not found');
    const radius=g.engine.playerFighter.radius+.12;
    const {cx,cz,rot}=houses[school], s=Math.sin(rot), c=Math.cos(rot);
    let corrected=0, samples=0, maxCorrection=0;
    for(let u=-5.8;u<5.7;u+=.1)for(let v=5.3;v<8.75;v+=.1){
        const x=cx+c*u+s*v,z=cz-s*u+c*v;
        const p=w.resolveMove(x,z,x,z,radius);
        const error=Math.hypot(p.x-x,p.z-z);
        maxCorrection=Math.max(maxCorrection,error);
        if(error>.001)corrected++;
        samples++;
    }
    return {renderer:gl.getParameter(ext?ext.UNMASKED_RENDERER_WEBGL:gl.RENDERER),
        webgl:gl.getParameter(gl.VERSION), devicePixelRatio, radius, houses, school,
        colliders:w.arch.colliders, grid:{samples,corrected,maxCorrection}};
}"""

# The camera is sampled from the actual scene, not the desired orbit target.
FRAME = """({box:b, start}) => {
    const g=window.__GUWORLD__, w=g.world, c=Math.cos(b.rot), s=Math.sin(b.rot);
    if (start) {
        g.engine.clock.hour=15;
        Object.assign(g.engine.weather,{current:'clear',cloud:.18,intensity:0});
        const [u,v,yaw]=start;
        g.teleport(b.cx+c*u+s*v,b.cz-s*u+c*v,b.rot+yaw,.35,5.6);
        g.step(1/30,1);
    } else g.step(1/15,1);
    const {x,z}=g.engine.player.pos;
    const p=w.camera.position;
    return {x,z,localX:(x-b.cx)*c-(z-b.cz)*s,localZ:(x-b.cx)*s+(z-b.cz)*c,
        camera:p.toArray(),quaternion:w.camera.quaternion.toArray(),fov:w.camera.fov,
        cameraX:(p.x-b.cx)*c-(p.z-b.cz)*s,cameraZ:(p.x-b.cx)*s+(p.z-b.cz)*c,
        mode:g.ui.mode,gl:w.renderer.getContext().getError()};
}"""


def walk(page, route, box, out, screenshots):
    name, x, z, yaw, key, count, end_x, end_z = route
    frames = []

    def capture(start):
        pos = page.evaluate(FRAME, {'box': box, 'start': start})
        if frames:
            pos['delta'] = math.hypot(pos['x'] - frames[-1]['x'], pos['z'] - frames[-1]['z'])
        if len(frames) in screenshots:
            path = out / f'{name}-{len(frames):02d}.png'
            page.screenshot(path=str(path), timeout=180000)
            pos.update(image=path.name, sha256=sha(path))
        frames.append(pos)

    capture([x, z, yaw])
    page.keyboard.down(key)
    try:
        for _ in range(count):
            capture(None)
    finally:
        page.keyboard.up(key)
    last = frames[-1]
    error = math.hypot(last['localX'] - end_x, last['localZ'] - end_z)
    print(f"{name}: ({last['localX']:.5f},{last['localZ']:.5f}) error {error:.6f} m", flush=True)
    return {'name': name, 'origin': [x, z], 'yawOffset': yaw, 'pitch': .35, 'distance': 5.6,
            'key': key, 'target': [end_x, end_z], 'miss': error, 'frames': frames}


def run(page, args, report):
    page.wait_for_function("window.__GUWORLD__?.ui.mode==='title'", timeout=270000, polling=250)
    report.update(page.evaluate(START))
    print(report['renderer'], report['grid'], len(report['houses']), 'houses', flush=True)
    routes = [(r, report['school']) for r in ROUTES]
    for i, h in enumerate(report['houses']):
        if i == report['school'] or (not args.all_houses and (h['cx'], h['cz']) != (-36, -56)):
            continue
        stop = h['hz'] + report['radius']
        routes.append(((f'house-{i:02d}', 2.0, stop + .65, 0, 'w', 4, 2.0, stop), i))
    for route, index in routes:
        shots = {route[5]} if index == report['school'] or not args.all_houses else set()
        if route[0] == 'left-forward':
            shots.update([0, 3])
        record = walk(page, route, report['houses'][index], args.output, shots)
        record['house'] = index
        report['routes'].append(record)
        write(args.output, report)


def write(out, report):
    (out / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chromium', help='Use a specific Chromium or Chrome binary')
    parser.add_argument('--output', type=Path, required=True, help='New directory for captures and report.json')
    parser.add_argument('--dist', type=Path, default=ROOT / 'dist', help='Game production build directory')
    parser.add_argument('--software', action='store_true', help='Force SwiftShader')
    parser.add_argument('--no-sandbox', action='store_true', help='Only in an already isolated container')
    parser.add_argument('--all-houses', action='store_true', help='Check all other decked buildings as well')
    parser.add_argument('--expect-old-bug', action='store_true', help='Require a failure on the known broken build')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    hashes = {str(f.relative_to(args.dist).as_posix()): sha(f) for f in sorted(args.dist.rglob('*')) if f.is_file()}
    errors = []
    report = {'kind': 'production WASD movement, not art approval or frame timing', 'viewport': VIEW,
              'platform': platform.system() + ' ' + platform.machine(), 'build': hashes, 'errors': errors,
              'seed': 20261208, 'hour': 15, 'weather': 'clear', 'dt': 1/15, 'routes': []}
    flags = ['--disable-dev-shm-usage']
    if args.software:
        flags.extend(['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    handler = functools.partial(Quiet, directory=args.dist.resolve())
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as playwright:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = playwright.chromium.launch(executable_path=args.chromium, headless=True, args=flags,
                                             chromium_sandbox=not args.no_sandbox)
        try:
            report['chromium'] = browser.version
            page = browser.new_page(viewport=VIEW, device_scale_factor=1)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            page.on('requestfailed', lambda r: errors.append(str(r.failure)))
            page.on('response', lambda r: errors.append(str(r.status) + ' ' + r.url) if r.status >= 400 else None)
            res = page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='domcontentloaded', timeout=90000)
            if hashlib.sha256(res.body()).hexdigest() != hashes['index.html']:
                raise RuntimeError('Unexpected preview build')
            run(page, args, report)
        finally:
            browser.close()
            server.shutdown()
            write(args.output, report)
    routes = report['routes']
    for route in routes:
        for frame in route['frames']:
            if frame['mode'] != 'playing' or frame['gl'] != 0:
                errors.append(f"Bad game state: {route['name']}")
            if route['name'] == 'camera-inward' and not 4.999 < frame['cameraZ'] < frame['localZ']:
                errors.append('Camera did not shorten its orbit outside the deck')
    if args.expect_old_bug:
        if routes[0]['miss'] < .3 or report['grid']['corrected'] == 0:
            errors.append('Old left-forward defect not reproduced')
    else:
        if report['grid']['corrected']:
            errors.append('Unexpected corrections on clear forecourt')
        for route in routes:
            if route['miss'] > 1e-4:
                errors.append(f"Off-axis or incorrect stop: {route['name']}")
    write(args.output, report)
    if errors:
        raise SystemExit(str(errors))


if __name__ == '__main__':
    main()
