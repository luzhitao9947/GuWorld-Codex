"""Fit the attributed MPFB2 body/head and eye surfaces to GuWorld's head pivot."""
import hashlib
import gzip
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'ArtQA/references/characters/mpfb2/base.obj'
OUTPUT = ROOT / 'src/render/assets/mpfb-portrait.json'
SOURCE_SHA256 = '8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c'
BROWS = ROOT / 'ArtQA/references/characters/makehuman_core_brows'


def fitted(vertex):
    x, y, z = vertex
    # The head turns about GuWorld's pivot. Extend the neck under the standing collar.
    # Height alone also selects the point of the chin. Limit neck extension to the throat.
    throat = max(0, min(1, (1.36 - z) / 0.54))
    neck = max(0, min(1, (6.42 - y) / 0.53)) * throat
    return [round(x * 0.104, 6), round((y - 7.2842) * 0.109 - neck * 0.048, 6), round((z - 0.69) * 0.108, 6)]


def mesh(faces, vertices, texcoords, source_indices=None):
    by_index = {}
    positions = []
    triangles = []
    corner_uvs = []
    for face in faces:
        indices = []
        for original, _ in face:
            if original not in by_index:
                by_index[original] = len(positions) // 3
                if source_indices is not None:
                    source_indices[original] = by_index[original]
                positions.extend(fitted(vertices[original]))
            indices.append(by_index[original])
        for corner in range(1, len(indices) - 1):
            triangles.extend((indices[0], indices[corner], indices[corner + 1]))
            for index in (0, corner, corner + 1):
                corner_uvs.extend(texcoords[face[index][1]])
    assert positions and triangles
    assert len(corner_uvs) == 2 * len(triangles)
    # Keep shared position indices for smooth normals. UVs belong to triangle corners, so authored
    # UV-island seams survive without splitting the geometric vertex or inventing a new projection.
    return {'positions': positions, 'indices': triangles, 'cornerUvs': corner_uvs}


def trim_neck(faces, vertices, texcoords):
    # Cut across the original faces so every point of the lower opening ends at the same height.
    y_min = 5.89
    intersections = {}
    output = []
    for face in faces:
        if not all(abs(vertices[i][0]) < 1.2 for i, _ in face) or not any(vertices[i][1] >= y_min for i, _ in face):
            continue
        polygon = []
        for (i, ui), (j, uj) in zip(face, face[1:] + face[:1]):
            a, b = vertices[i], vertices[j]
            if a[1] >= y_min:
                polygon.append((i, ui))
            if (a[1] >= y_min) != (b[1] >= y_min):
                edge = tuple(sorted((i, j)))
                t = (y_min - a[1]) / (b[1] - a[1])
                if edge not in intersections:
                    intersections[edge] = len(vertices)
                    vertices.append((a[0] + (b[0] - a[0]) * t, y_min, a[2] + (b[2] - a[2]) * t))
                uva, uvb = texcoords[ui], texcoords[uj]
                uv_index = len(texcoords)
                texcoords.append((uva[0] + (uvb[0] - uva[0]) * t, uva[1] + (uvb[1] - uva[1]) * t))
                polygon.append((intersections[edge], uv_index))
        if len(polygon) >= 3:
            output.append(polygon)
    return output


def fitted_brows(base_vertices):
    obj = (BROWS / 'eyebrow001.obj').read_bytes()
    binding = (BROWS / 'eyebrow001.mhclo').read_bytes()
    if hashlib.sha256(obj).hexdigest() != '88b13146395133f3901715e11706cdfd293e5d6087ad7c5e01efe1485a26b513' \
            or hashlib.sha256(binding).hexdigest() != '54c8892c2ba577f4152d779ce1f20f7cd323beb8cbd9cb701796165c221b4f5b':
        raise ValueError('MakeHuman eyebrows do not match the pinned source')
    faces = []
    texcoords = []
    for line in obj.decode('utf-8').splitlines():
        fields = line.split()
        if fields and fields[0] == 'vt':
            texcoords.append(tuple(map(float, fields[1:3])))
        elif fields and fields[0] == 'f':
            faces.append([(int(part.split('/')[0]) - 1, int(part.split('/')[1]) - 1) for part in fields[1:]])
    # The authored OBJ uses a different default face shape. Use its hm08 surface attachment weights,
    # including the source's axis reference scales, to fit this exact base before applying our head scale.
    scale = [1., 1., 1.]
    vertices = []
    reading_vertices = False
    for line in binding.decode('utf-8').splitlines():
        fields = line.split()
        if not fields or fields[0].startswith('#'):
            continue
        if fields[0] in ('x_scale', 'y_scale', 'z_scale'):
            axis = 'xyz'.index(fields[0][0])
            a, b = map(int, fields[1:3])
            scale[axis] = abs(base_vertices[a][axis] - base_vertices[b][axis]) / float(fields[3])
        elif fields[0] == 'verts':
            assert fields[1] == '0'
            reading_vertices = True
        elif reading_vertices:
            assert len(fields) == 9
            indices = list(map(int, fields[:3]))
            weights = list(map(float, fields[3:6]))
            offset = list(map(float, fields[6:9]))
            vertices.append(tuple(sum(base_vertices[index][axis] * weight for index, weight in zip(indices, weights))
                                  + offset[axis] * scale[axis] for axis in range(3)))
    assert len(vertices) == 124
    return mesh(faces, vertices, texcoords)


def export_targets(source_indices, vertices):
    folder = SOURCE.parent / 'targets'
    shapes = {}
    for record in json.loads((folder / 'sources.json').read_text(encoding='utf8')):
        name = record['file']
        source = (folder / name).read_bytes()
        if hashlib.sha256(source).hexdigest() != record['sha256']:
            raise ValueError(f'Unexpected target file: {name}')
        sparse = []
        deltas = {}
        for line in gzip.decompress(source).decode().splitlines():
            if not line or line.startswith('#'):
                continue
            original, dx, dy, dz = line.split()
            deltas[int(original)] = (float(dx), float(dy), float(dz))
            mapped = source_indices.get(int(original))
            if mapped is not None:
                sparse.extend([mapped, round(float(dx) * 0.104, 6), round(float(dy) * 0.109, 6), round(float(dz) * 0.108, 6)])
        if not sparse:
            raise ValueError(f'Target has no head vertices: {name}')
        if name.startswith('asian-'):
            # These full-body shapes include the change of stature. Align to the eye line, and
            # attenuate towards the collar to preserve the existing skeleton's neck attachment.
            shifted = []
            for i, xyz in enumerate(vertices):
                delta = deltas.get(i, (0, 0, 0))
                weight = max(0, min(1, (xyz[1] - 5.95) / 0.5))
                shifted.append(tuple(c + weight * (d - offset) for c, d, offset in zip(xyz, delta, (0, *deltas[6785][1:]))))
            brow = fitted_brows(shifted)['positions']
            rest = fitted_brows(vertices)['positions']
            shapes[name.split('.')[0] + '-brows'] = [round(a - b, 6) for a, b in zip(brow, rest)]
            sparse = []
            for original, mapped in source_indices.items():
                if original not in deltas:
                    continue
                a, b = fitted(shifted[original]), fitted(vertices[original])
                sparse.extend([mapped, *[round(next_value - value, 6) for next_value, value in zip(a, b)]])
        shapes[name.removesuffix('.target.gz')] = sparse
    OUTPUT.with_name('mpfb-targets.json').write_text(json.dumps(shapes, separators=(',', ':')) + '\n', encoding='utf8', newline='\n')


def main():
    source = SOURCE.read_bytes()
    if hashlib.sha256(source).hexdigest() != SOURCE_SHA256:
        raise ValueError('MPFB2 mesh does not match the pinned source')
    vertices = []
    texcoords = []
    faces = {'body': [], 'helper-l-eye': [], 'helper-r-eye': []}
    group = ''
    for line in source.decode('utf-8').splitlines():
        values = line.split()
        if not values:
            continue
        if values[0] == 'v':
            vertices.append(tuple(map(float, values[1:4])))
        elif values[0] == 'vt':
            texcoords.append(tuple(map(float, values[1:3])))
        elif values[0] == 'g':
            group = values[1]
        elif values[0] == 'f' and group in faces:
            faces[group].append([(int(field.split('/')[0]) - 1, int(field.split('/')[1]) - 1) for field in values[1:]])
    faces['body'] = trim_neck(faces['body'], vertices, texcoords)
    source_indices = {}
    result = {'head': mesh(faces['body'], vertices, texcoords, source_indices)}
    result['leftEye'] = mesh(faces['helper-l-eye'], vertices, texcoords)
    result['rightEye'] = mesh(faces['helper-r-eye'], vertices, texcoords)
    export_targets(source_indices, vertices)
    result['brows'] = fitted_brows(vertices)
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_text(json.dumps(result, separators=(',', ':')) + '\n', encoding='utf-8', newline='\n')
    for name, data in result.items():
        print(f'{name}: {len(data["positions"]) // 3} vertices, {len(data["indices"]) // 3} triangles')


if __name__ == '__main__':
    main()
