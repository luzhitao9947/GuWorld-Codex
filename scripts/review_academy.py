#!/usr/bin/env python3
"""Capture matched in-game academy evidence from dist, not a performance benchmark."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil
import socket
import subprocess
import time
from urllib.request import urlopen

from PIL import Image
from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parent.parent
VIEW = {'width': 960, 'height': 540}


def path_hash(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def local_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def wait_for_build(proc, url, index_hash):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f'Vite preview exited with status {proc.returncode}')
        try:
            with urlopen(url, timeout=1.0) as response:
                assert index_hash == hashlib.sha256(response.read()).hexdigest(), 'Unexpected local preview content'
                return
        except OSError:
            time.sleep(0.25)
    raise RuntimeError('Vite preview did not start')


def observations(path):
    with Image.open(path) as source:
        image = source.convert('RGB')
        whole = list(image.get_flattened_data() if hasattr(image, 'get_flattened_data') else image.getdata())
        crop = image.crop((550, 76, 680, 112))
        ridge = list(crop.get_flattened_data() if hasattr(crop, 'get_flattened_data') else crop.getdata())
    return {
        'ridge_pixels_rgb_max_le_4': sum(max(rgb) <= 4 for rgb in ridge),
        'ridge_sample_pixels': len(ridge),
        'frame_pixels_r_g_gt_225': sum(r > 225 and g > 225 for r, g, _ in whole),
        'frame_sample_pixels': len(whole),
    }


def capture(args, output, url, index_hash):
    errors = []
    frames = []
    with sync_playwright() as api:
        flags = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] if args.software else []
        if args.no_sandbox:
            flags.extend(['--no-sandbox', '--disable-dev-shm-usage'])
        browser = api.chromium.launch(executable_path=args.chromium, headless=True, args=flags)
        try:
            context = browser.new_context(viewport=VIEW, device_scale_factor=1)
            page = context.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            page.on('requestfailed', lambda r: errors.append(f'{r.failure}: {r.url}'))
            page.on('response', lambda r: errors.append(f'HTTP {r.status}: {r.url}') if r.status >= 400 else None)
            page.goto(url, wait_until='domcontentloaded', timeout=120_000)
            page.wait_for_function("window.__GUWORLD__?.ui.mode === 'title'", timeout=270_000, polling=250)
            renderer = page.evaluate("""() => {
              const g=window.__GUWORLD__, gl=g.world.renderer.getContext();
              const ext=gl.getExtension('WEBGL_debug_renderer_info');
              g.hold(true); g.startQuickPlay('A');
              return gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
            }""")
            for name, hour in [('day', 15), ('night', 21.5)]:
                camera = page.evaluate("""h => {
                  const g=window.__GUWORLD__, a=.42*Math.PI;
                  g.engine.clock.hour=h; g.engine.weather.current='clear';
                  g.engine.weather.cloud=.18; g.engine.weather.intensity=0;
                  g.teleport(-45-2*Math.cos(a)+12*Math.sin(a),-35+2*Math.sin(a)+12*Math.cos(a),a-.17,-.106,5.6);
                  g.engine.player.facing=a+Math.PI; g.engine.playerFighter.facing=a+Math.PI;
                  g.step(1/30,1);
                  const w=g.world,gl=w.renderer.getContext();
                  return {h, position:w.camera.position.toArray(), rotation:w.camera.quaternion.toArray(), fov:w.camera.fov, mode:g.ui.mode, gl_error:gl.getError()};
                }""", hour)
                path = output / f'{name}.png'
                page.screenshot(path=str(path), timeout=180_000)
                frames.append({'name': name, 'camera': camera, 'pixels': observations(path), 'sha256': path_hash(path)})
            walk = page.evaluate("""() => {
              const g=window.__GUWORLD__, a={...g.engine.player.pos};
              g.setMove(0,-1);g.step(1/15,2);g.setMove(0,0);
              const b={...g.engine.player.pos}; return {from:a,to:b,meters:Math.hypot(a.x-b.x,a.z-b.z)};
            }""")
        finally:
            browser.close()
    report = {'kind': 'fixed-camera game render, not a frame-rate or artistic sign-off',
              'build_index_sha256': index_hash, 'viewport': VIEW, 'renderer': renderer,
              'frames': frames, 'walk': walk, 'errors': errors}
    (output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    assert not errors, errors
    assert all(f['camera']['mode'] == 'playing' and f['camera']['gl_error'] == 0 for f in frames), frames
    assert math.isfinite(walk['meters']) and walk['meters'] > 0.2, walk
    if args.check_known_regressions:
        # Thresholds target the documented solid-black ridge and broad yellow flare only.
        day, night = [f['pixels'] for f in frames]
        assert day['ridge_pixels_rgb_max_le_4'] / day['ridge_sample_pixels'] < .2, day
        assert night['frame_pixels_r_g_gt_225'] / night['frame_sample_pixels'] < .06, night


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chromium', help='Use this Chrome/Chromium path rather than Playwright’s installed browser')
    parser.add_argument('--software', action='store_true', help='Use SwiftShader and label the renderer in the report')
    parser.add_argument('--no-sandbox', action='store_true', help='Use only with an already isolated test container')
    parser.add_argument('--check-known-regressions', action='store_true', help='Apply the fixed-camera R3g ridge/flare sanity thresholds')
    parser.add_argument('--output', type=Path, required=True, help='New output directory, never overwrites old evidence')
    args = parser.parse_args()
    index = ROOT / 'dist/index.html'
    vite = ROOT / 'node_modules/vite/bin/vite.js'
    node = shutil.which('node')
    if not index.is_file() or not vite.is_file() or not node:
        parser.error('Install the project dependencies and run npm run build first')
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    port = local_port()
    with (output / 'vite.log').open('w', encoding='utf-8') as log:
        proc = subprocess.Popen([node, str(vite), 'preview', '--host', '127.0.0.1', '--port', str(port), '--strictPort'], cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
        try:
            url = f'http://127.0.0.1:{port}/'
            seal = path_hash(index)
            wait_for_build(proc, url, seal)
            capture(args, output, url, seal)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
    print(output / 'report.json')


if __name__ == '__main__':
    main()
