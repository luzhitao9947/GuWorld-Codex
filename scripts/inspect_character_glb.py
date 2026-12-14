"""Inspect GuWorld's sampled character GLBs. Requires Python 3 and NumPy, only for offline QA."""
import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np


def examine(path, output):
    data = path.read_bytes()
    assert data[:4] == b'glTF'
    end = 20 + int.from_bytes(data[12:16], 'little')
    doc = json.loads(data[20:end])
    binary = memoryview(data)[end+8:]
    assert data[end+4:end+8] == b'BIN\0'

    def view(index):
        v = doc['bufferViews'][index]
        begin = v.get('byteOffset', 0)
        return binary[begin:begin+v['byteLength']]

    def accessor(index):
        a = doc['accessors'][index]
        dtype = np.dtype({5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}[a['componentType']])
        size = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
        stride = doc['bufferViews'][a['bufferView']].get('byteStride',size*dtype.itemsize)
        return np.ndarray((a['count'], size), dtype, buffer=view(a['bufferView']),
                          offset=a.get('byteOffset', 0), strides=(stride, dtype.itemsize))

    names = {1: 'GuWorld_Hairline', 7: 'GuWorld_Weave_Normal', 8: 'GuWorld_Strand_Normal'}
    directory = output / path.stem
    directory.mkdir(parents=True, exist_ok=True)
    for i, tex in enumerate(doc['textures']):
        image = doc['images'][tex['source']]
        raw = view(image['bufferView'])
        assert image['mimeType'] == 'image/png' and raw[:8] == b'\x89PNG\r\n\x1a\n'
        name = tex.get('name') or names[i]
        assert name.replace('_', '').isalnum()
        (directory / f'{i:02d}_{name}.png').write_bytes(raw)

    nodes = doc['nodes']
    by_name = {n['name']: i for i, n in enumerate(nodes)}
    joints = doc['skins'][0]['joints']
    body = doc['meshes'][-1]['primitives'][0]['attributes']
    weights = accessor(body['WEIGHTS_0'])
    assert np.allclose(weights.sum(axis=1), 1)
    bone_index = accessor(body['JOINTS_0'])
    points = accessor(body['POSITION'])
    inverse_bind = accessor(doc['skins'][0]['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
    feet = []
    for n in ['gu_node_044','gu_node_047']:
        k = joints.index(by_name[n])
        subset = points[(bone_index[:,0] == k) & (weights[:,0] == 1)]
        assert len(subset) > 50
        feet.append((k, np.column_stack([subset, np.ones(len(subset))]) @ inverse_bind[k].T))
    parent = {c: i for i, v in enumerate(nodes) for c in v.get('children',[])}
    rows = []
    for clip in doc['animations']:
        channels = {}
        times = accessor(clip['samplers'][0]['input']).ravel()
        for c in clip['channels']:
            sampler = clip['samplers'][c['sampler']]
            assert np.array_equal(accessor(sampler['input']).ravel(), times)
            target = c['target']
            channels[target['node'], target['path']] = accessor(sampler['output']).reshape(len(times),-1)
        for frame, t in enumerate(times):
            matrices = {}

            def world(i):
                if i in matrices:
                    return matrices[i]
                def prop(key, default):
                    if (i, key) in channels:
                        return channels[i, key][frame]
                    return nodes[i].get(key, default)
                x,y,z,w = prop('rotation',[0,0,0,1])
                m = np.eye(4)
                m[:3,3] = prop('translation',[0,0,0])
                m[:3,:3] = np.array([
                    [1-2*y*y-2*z*z, 2*(x*y-z*w), 2*(x*z+y*w)],
                    [2*(x*y+z*w), 1-2*x*x-2*z*z, 2*(y*z-x*w)],
                    [2*(x*z-y*w), 2*(y*z+x*w), 1-2*x*x-2*y*y],
                ]) * prop('scale',[1,1,1])
                matrices[i] = world(parent[i]) @ m if i in parent else m
                return matrices[i]

            assert all(np.isfinite(world(j)).all() for j in joints)
            low = [float((vertices @ world(joints[k])[1,:]).min()) for k,vertices in feet]
            wrists = [world(by_name['gu_node_'+idx])[:3,3] for idx in ('024','034')]
            rows.append([clip['name'],round(float(t),5),*low,float(wrists[1][0]-wrists[0][0])])
    with (output / (path.stem+'-poses.csv')).open('w',newline='',encoding='utf-8') as stream:
        writer = csv.writer(stream)
        writer.writerow(['clip','seconds','minusX_boot_min_y_m','plusX_boot_min_y_m','wrist_signed_gap_x_m'])
        writer.writerows(rows)
    print(path.name,hashlib.sha256(data).hexdigest(),len(rows),'keys')
    for clip in doc['animations']:
        sample = np.array([r[2:] for r in rows if r[0] == clip['name']])
        print(clip['name'], 'minimum boot y mm',round(1000*sample[:,:2].min(),2),
              'minimum signed wrist separation x mm',round(1000*sample[:,2].min(),2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('studio', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    for who in ('player','fangyuan'):
        examine(args.studio / who / (who+'.glb'), args.output)
