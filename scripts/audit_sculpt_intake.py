"""Read-only Blender intake. Reports evidence, never approves art or exports an asset."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

import bpy
import numpy as np

BASE = "8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c"
FACE_BLOB = "75b2b06b5e3b35d86d3620d5487845d05742a315"
TOL = 2e-6
VIEWS = ("01 Face Front", "02 Face L", "03 Face R", "04 Profile L",
         "05 Profile R", "06 Body Front", "07 Body Side", "08 Body Back")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_reference(path):
    # Parse only the pinned OBJ's body group, without importing it into Blender.
    if digest(path) != BASE:
        raise ValueError("Unexpected HM08 source hash; do not compare different bases.")
    points, uv, faces, corners = [], [], [], []
    in_body = False
    for line in path.read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if not parts:
            continue
        if parts[0] == "v":
            points.append(parts[1:4])
        elif parts[0] == "vt":
            uv.append(parts[1:3])
        elif parts[0] == "g":
            if in_body:
                break
            in_body = parts[1] == "body"
        elif in_body and parts[0] == "f":
            refs = [pair.split("/") for pair in parts[1:]]
            faces.append(tuple(int(pair[0]) - 1 for pair in refs))
            corners.extend(uv[int(pair[1]) - 1] for pair in refs)
    count = max(map(max, faces)) + 1
    return np.array(points[:count], float), faces, np.array(corners, float)


def compare(mesh, coords, path):
    base, faces, corners = read_reference(path)
    if (coords.shape != base.shape or len(mesh.polygons) != len(faces)
            or any(tuple(p.vertices) != face for p, face in zip(mesh.polygons, faces))):
        return {"status": "TOPOLOGY_OR_ORDER_UNVERIFIED"}
    # A single affine fit discounts global moves, applied axis changes and scaling.
    src = np.column_stack((base, np.ones(len(base))))
    fit = src @ np.linalg.lstsq(src, coords, rcond=None)[0]
    error = np.linalg.norm(fit - coords, axis=1) / np.linalg.norm(np.ptp(coords, axis=0))
    uv_error = None
    if mesh.uv_layers:
        uv = np.array([loop.uv[:] for loop in mesh.uv_layers[0].data])
        if not np.isfinite(uv).all():
            raise ValueError("Non-finite UV coordinates.")
        uv_error = float(np.abs(uv - corners).max())
    return {
        "status": "BASE_CAGE_DIFFERS" if error.max() > TOL else "STOCK_OR_GLOBAL_TRANSFORM",
        "max_relative_residual": float(error.max()), "tolerance": TOL,
        "uv0_max_abs_delta": uv_error,
    }


def cameras(scene, world):
    # Frame coverage of the base cage, not proof of likeness or rendered visibility.
    top = world[world[:, 2] >= world[:, 2].max() - np.ptp(world[:, 2]) / 8]
    result = {}
    for i, name in enumerate(VIEWS):
        obj = scene.objects.get(name)
        if not obj or obj.type != "CAMERA" or obj.data.type != "ORTHO":
            result[name] = "missing_or_not_orthographic"
            continue
        cam = obj.data
        frame = np.array(cam.view_frame(scene=scene))[:, :2]
        m = np.array(obj.matrix_world.normalized().inverted())
        local = (top if i < 5 else world) @ m[:3, :3].T + m[:3, 3]
        inside = np.all((local[:, :2] >= frame.min(0)) & (local[:, :2] <= frame.max(0)), axis=1)
        inside &= (-local[:, 2] >= cam.clip_start) & (-local[:, 2] <= cam.clip_end)
        result[name] = {"outside": int((~inside).sum()), "tested": len(local),
                        "ortho_scale": round(cam.ortho_scale, 6)}
    return result


def references(scene):
    result = []
    for obj in scene.objects:
        if obj.type != "EMPTY" or not isinstance(obj.data, bpy.types.Image):
            continue
        img = obj.data
        info = {"image": img.name, "packed": bool(img.packed_file)}
        if img.packed_file:
            payload = bytes(img.packed_file.data)
            blob = hashlib.sha1(f"blob {len(payload)}\0".encode() + payload).hexdigest()
            info.update(sha256=hashlib.sha256(payload).hexdigest(),
                        git_blob=blob, is_project_face=blob == FACE_BLOB)
        result.append(info)
    return sorted(result, key=lambda r: r["image"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=Path(__file__).resolve().parents[1] /
                        "ArtQA/references/characters/mpfb2/base.obj")
    parser.add_argument("--object", help="Visible body mesh name; mandatory when ambiguous.")
    parser.add_argument("--report", type=Path, help="New JSON file, never overwrite.")
    parser.add_argument("--require-nonstock", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    scene = bpy.context.scene
    if not bpy.data.filepath or not bpy.app.background or bpy.context.mode != "OBJECT":
        raise ValueError("Open a saved .blend in background Object Mode.")
    eligible = [o for o in scene.objects if o.type == "MESH" and o.visible_get()
                and not o.hide_render and any(not c.hide_render for c in o.users_collection)]
    choices = [o for o in eligible if args.object is None or o.name == args.object]
    if len(choices) != 1:
        raise ValueError(f"Pick exactly one visible body with --object. Choices: {[o.name for o in eligible]}")
    body = choices[0]
    mesh = body.data
    coords = np.array([v.co[:] for v in mesh.vertices])
    matrix = np.array(body.matrix_world)
    if not mesh.polygons or not np.isfinite(coords).all() or np.linalg.norm(np.ptp(coords, axis=0)) == 0:
        raise ValueError("Empty, collapsed or non-finite mesh.")
    world = coords @ matrix[:3, :3].T + matrix[:3, 3]
    if not np.isfinite(world).all() or np.ptp(world[:, 2]) <= 0:
        raise ValueError("Invalid world coordinates or zero height.")
    source_file = Path(bpy.data.filepath)
    result = {
        "scope": "Base cage only. No art approval. No runtime export.",
        "blender": bpy.app.version_string, "file": source_file.name, "sha256": digest(source_file),
        "base_sha256": BASE, "body": body.name, "vertices": len(coords), "faces": len(mesh.polygons),
        "uv_layers": len(mesh.uv_layers), "modifiers": [m.type for m in body.modifiers],
        "shape_keys": len(mesh.shape_keys.key_blocks) if mesh.shape_keys else 0,
        "height_scene_units": round(float(np.ptp(world[:, 2])), 6),
        "units": scene.unit_settings.system, "unit_scale": scene.unit_settings.scale_length,
        "comparison": compare(mesh, coords, args.source),
        "frame_coverage": cameras(scene, world), "image_empties": references(scene),
    }
    text = json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    if args.report:
        with args.report.open("x", encoding="utf-8") as out:
            out.write(text)
    print(text, flush=True)
    if args.require_nonstock and result["comparison"]["status"] != "BASE_CAGE_DIFFERS":
        raise RuntimeError("Non-stock base cage not demonstrated. Inspect the editable source manually.")


if __name__ == "__main__":
    main()
