"""Extract the CC0 MakeHuman hand with original UV islands in GuWorld wrist coordinates."""
import hashlib
import heapq
import json
import math
from pathlib import Path
from statistics import mean


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'ArtQA/references/characters/mpfb2/base.obj'
OUTPUT = ROOT / 'src/render/assets/mpfb-hand.json'
SOURCE_HASH = '8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c'


def subtract(a, b):
    return [x - y for x, y in zip(a, b)]


def unit(a):
    return [x / math.hypot(*a) for x in a]


def cross(a, b):
    return [a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3] for i in range(3)]


def centre(points):
    return [mean(axis) for axis in zip(*points)]


def knuckle_weights(positions, indices, knuckles, tips):
    # A hard finger partition tears adjacent knuckles apart. Fade the weight to the palm on
    # either side of each web, using distance along welded edges instead of across air gaps.
    points = list(zip(positions[::3], positions[1::3], positions[2::3]))
    neighbours = [set() for _ in points]
    for a, b, c in zip(indices[::3], indices[1::3], indices[2::3]):
        for i, j in ((a, b), (b, c), (c, a)):
            neighbours[i].add(j)
            neighbours[j].add(i)

    def diffuse(seeds):
        distance = [math.inf] * len(points)
        labels = [-1] * len(points)
        queue = []
        for i, label in seeds:
            distance[i], labels[i] = 0, label
            heapq.heappush(queue, (0, i))
        while queue:
            d, i = heapq.heappop(queue)
            if d > distance[i]:
                continue
            for j in neighbours[i]:
                candidate = d + math.dist(points[i], points[j])
                if candidate < distance[j]:
                    distance[j], labels[j] = candidate, labels[i]
                    heapq.heappush(queue, (candidate, j))
        return distance, labels

    fingertips = [min(range(len(points)), key=lambda i: math.dist(points[i], tip)) for tip in tips]
    _, digits = diffuse((vertex, digit) for digit, vertex in enumerate(fingertips))
    assert all(finger >= 0 for finger in digits)
    webs = [i for i, edges in enumerate(neighbours) if any(digits[i] != digits[j] for j in edges)]
    distance, _ = diffuse((i, 0) for i in webs)
    weights = []
    for (x, y, z), finger, dist in zip(points, digits, distance):
        along = z - 0.027 if finger == 0 else knuckles[finger][1] - y + 0.011
        t = max(0, min(1, dist / 0.032, along / 0.035))
        weights.append(round(t * t * (3 - 2 * t), 5))
    return digits, weights


def main():
    source = SOURCE.read_bytes()
    if hashlib.sha256(source).hexdigest() != SOURCE_HASH:
        raise ValueError('Hand source differs from pinned MPFB2 mesh')
    vertices, texcoords, faces, markers = [], [], [], {}
    group = ''
    for line in source.decode('utf8').splitlines():
        fields = line.split()
        if not fields:
            continue
        if fields[0] == 'v':
            vertices.append([float(x) for x in fields[1:4]])
        elif fields[0] == 'vt':
            texcoords.append([float(x) for x in fields[1:3]])
        elif fields[0] == 'g':
            group = fields[1]
        elif fields[0] == 'f' and group == 'body':
            faces.append([tuple(int(x) - 1 for x in ref.split('/')[:2]) for ref in fields[1:]])
        elif fields[0] == 'f' and group.startswith('joint-l-'):
            markers.setdefault(group[8:], set()).update(int(ref.split('/')[0]) - 1 for ref in fields[1:])

    def marker(name):
        return centre([vertices[i] for i in markers[name]])

    wrist = marker('hand')
    knuckles = [marker(f'finger-{i}-1') for i in range(2, 6)]
    up = unit(subtract(wrist, centre(knuckles)))
    right = unit(cross(up, subtract(knuckles[0], knuckles[-1])))
    front = cross(right, up)

    def local(point):
        delta = subtract(point, wrist)
        return [round(0.1 * sum(a * b for a, b in zip(delta, axis)), 6) for axis in (right, up, front)]

    # The proximal opening lies inside the cuff, beyond its turned-in lining.
    mapping, positions, indices, corner_uvs = {}, [], [], []
    for face in faces:
        if not all(vertices[i][0] > 3.2 and local(vertices[i])[1] < 0.05 for i, _ in face):
            continue
        for original, _ in face:
            if original not in mapping:
                mapping[original] = len(mapping)
                positions.extend(local(vertices[original]))
        for j in range(1, len(face) - 1):
            for original, uv in (face[0], face[j], face[j + 1]):
                indices.append(mapping[original])
                corner_uvs.extend(texcoords[uv])
    assert len(mapping) > 1500 and len(corner_uvs) == 2 * len(indices)
    knuckles = [local(marker(f'finger-{i}-1')) for i in range(1, 6)]
    tips = [local(marker(f'finger-{i}-4')) for i in range(1, 6)]
    digits, weights = knuckle_weights(positions, indices, knuckles, tips)
    data = {'positions': positions, 'indices': indices, 'cornerUvs': corner_uvs,
            'knuckles': knuckles, 'digits': digits, 'weights': weights}
    OUTPUT.write_text(json.dumps(data, separators=(',', ':')) + '\n', encoding='utf8')
    print(f'One hand: {len(mapping)} welded vertices, {len(indices)//3} triangles')


if __name__ == '__main__':
    main()
