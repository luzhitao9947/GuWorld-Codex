"""Fit the attributed MPFB2 body/head and eye surfaces to GuWorld's head pivot."""
import hashlib
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'ArtQA/references/characters/mpfb2/base.obj'
OUTPUT = ROOT / 'src/render/assets/mpfb-portrait.json'
SOURCE_SHA256 = '8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c'


def fitted(vertex):
    x, y, z = vertex
    # The head turns about GuWorld's pivot. Extend the neck under the standing collar.
    neck = max(0, min(1, (6.42 - y) / 0.53))
    return [round(x * 0.104, 6), round((y - 7.2842) * 0.109 - neck * 0.048, 6), round((z - 0.69) * 0.108, 6)]


def mesh(faces, vertices):
    by_index = {}
    positions = []
    triangles = []
    for face in faces:
        indices = []
        for original in face:
            if original not in by_index:
                by_index[original] = len(positions) // 3
                positions.extend(fitted(vertices[original]))
            indices.append(by_index[original])
        for corner in range(1, len(indices) - 1):
            triangles.extend((indices[0], indices[corner], indices[corner + 1]))
    assert positions and triangles
    return {'positions': positions, 'indices': triangles}


def trim_neck(faces, vertices):
    # Cut across the original faces so every point of the lower opening ends at the same height.
    y_min = 5.89
    intersections = {}
    output = []
    for face in faces:
        if not all(abs(vertices[i][0]) < 1.2 for i in face) or not any(vertices[i][1] >= y_min for i in face):
            continue
        polygon = []
        for i, j in zip(face, face[1:] + face[:1]):
            a, b = vertices[i], vertices[j]
            if a[1] >= y_min:
                polygon.append(i)
            if (a[1] >= y_min) != (b[1] >= y_min):
                edge = tuple(sorted((i, j)))
                if edge not in intersections:
                    t = (y_min - a[1]) / (b[1] - a[1])
                    intersections[edge] = len(vertices)
                    vertices.append((a[0] + (b[0] - a[0]) * t, y_min, a[2] + (b[2] - a[2]) * t))
                polygon.append(intersections[edge])
        if len(polygon) >= 3:
            output.append(polygon)
    return output


def main():
    source = SOURCE.read_bytes()
    if hashlib.sha256(source).hexdigest() != SOURCE_SHA256:
        raise ValueError('MPFB2 mesh does not match the pinned source')
    vertices = []
    faces = {'body': [], 'helper-l-eye': [], 'helper-r-eye': []}
    group = ''
    for line in source.decode('utf-8').splitlines():
        values = line.split()
        if not values:
            continue
        if values[0] == 'v':
            vertices.append(tuple(map(float, values[1:4])))
        elif values[0] == 'g':
            group = values[1]
        elif values[0] == 'f' and group in faces:
            faces[group].append([int(field.split('/')[0]) - 1 for field in values[1:]])
    faces['body'] = trim_neck(faces['body'], vertices)
    result = {key: mesh(faces[source], vertices) for key, source in [('head', 'body'), ('leftEye', 'helper-l-eye'), ('rightEye', 'helper-r-eye')]}
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_text(json.dumps(result, separators=(',', ':')) + '\n', encoding='utf-8')
    for name, data in result.items():
        print(f'{name}: {len(data["positions"]) // 3} vertices, {len(data["indices"]) // 3} triangles')


if __name__ == '__main__':
    main()
