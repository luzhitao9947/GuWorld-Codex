import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as T from 'three';
import { heightAt, grottoBlocked, LANDMARKS } from '../src/engine/terrain';
import { buildArchitecture } from '../src/render/architecture';
import { buildTerrain } from '../src/render/terrainMesh';
import type { WorldWorkerPool, TerrainStripeResult } from '../src/render/workerPool';
import type { TextureLibrary } from '../src/render/textures';
import { WaterRig } from '../src/render/water';
import * as textures from '../src/render/textures';

const altar = LANDMARKS.springAltar;
const ay = heightAt(altar.x, altar.z);
let floor: T.Group, terrain: T.Mesh, water: T.Mesh, drum: T.Group;
const hit = (object: T.Object3D, x: number, z: number) => {
  const ray = new T.Raycaster(new T.Vector3(altar.x + x, ay + 1.1, altar.z + z), new T.Vector3(0, -1, 0), 0, 5);
  const meshes: T.Mesh[] = [];
  object.traverseVisible(m => {
    if (m instanceof T.Mesh && (object instanceof T.Mesh || !m.material.transparent)) meshes.push(m);
  });
  return ray.intersectObjects(meshes, false)[0]?.point.y - ay;
};

beforeAll(async () => {
  // Actual worker field, actual terrain indices, merged interior and basin.
  // The only stand-ins are the thread boundary and texture loaders.
  const texture = () => new T.Texture();
  const lib = {
    loadPbr: async () => ({}), procedural: texture, proceduralSized: texture,
    tiled: () => ({ map: texture(), normalMap: texture(), roughnessMap: texture() }),
    pbrMaterial: (_: string, rx: number, ry: number, opts: T.MeshStandardMaterialParameters) => {
      const map = texture(); map.repeat.set(rx, ry);
      return new T.MeshStandardMaterial({ ...opts, map });
    },
  } as unknown as TextureLibrary;
  let reply: TerrainStripeResult;
  const worker = { onmessage: (_: object) => {}, postMessage: (msg: TerrainStripeResult) => { reply = msg; } };
  const normal = vi.spyOn(textures, 'waterNormal').mockReturnValue(texture());
  vi.stubGlobal('self', worker);
  try {
    await import('../src/render/worldGen.worker');
    terrain = (await buildTerrain(lib, {
      dispatch: async (job: object) => { worker.onmessage({ data: job }); return reply; },
    } as unknown as WorldWorkerPool)).terrain;
    floor = (await buildArchitecture(lib)).group;
    const rig = new WaterRig(lib, { domElement: { height: 720 } } as T.WebGLRenderer);
    drum = rig.group.getObjectByName('GuWorld.SpringCrystals')!.parent as T.Group;
    water = drum.children.find(o => o instanceof T.Mesh && o.material.uniforms?.uSunSpot) as T.Mesh;
    for (const o of [floor, terrain, rig.group]) o.updateMatrixWorld(true);
  } finally {
    normal.mockRestore();
    vi.unstubAllGlobals();
  }
}, 30_000);

describe('Spirit Spring: bed under the water, path above dry ground', () => {
  for (const layer of ['cave', 'terrain']) {
    it('keeps the ' + layer + ' below the real stone bed even on the uphill side', () => {
      const mesh = layer === 'cave' ? floor : terrain;
      const bed = drum.children.find(o => o instanceof T.Mesh &&
        o.geometry instanceof T.CylinderGeometry && o.geometry.parameters.radiusTop === 5.1)!;
      for (const [x, z] of [[2, -4], [1.96, -4.21], [1, -4.4], [3.5, -3.2], [2.3, -4.52], [-0.5, -4.92], [-3, 3]]) {
        const top = hit(water, x, z), stone = hit(bed, x, z);
        expect(top).toBeCloseTo(0.58, 5);
        expect(stone).toBeCloseTo(0.46, 5);
        const y = hit(mesh, x, z);
        expect(Number.isFinite(y)).toBe(true); // no hidden hole
        expect(y).toBeLessThan(stone - 0.02);
      }
    });
  }
  it('keys the two near lamp plinths into the bed without moving their tops', () => {
    const lamps = drum.children.filter(o => o instanceof T.Group && Math.abs(o.position.z + 4.7) < 1e-5);
    expect(lamps.length).toBe(2);
    for (const lamp of lamps) {
      const base = lamp.children.find(o => o instanceof T.Mesh &&
        o.geometry instanceof T.CylinderGeometry && o.geometry.parameters.radiusBottom === 0.42)!;
      const box = new T.Box3().setFromObject(base);
      const x = altar.x + lamp.position.x, z = altar.z + lamp.position.z;
      expect(box.max.y).toBeCloseTo(heightAt(x, z) + 0.14, 5);
      expect(box.min.y - ay).toBeCloseTo(0.42, 5);
    }
  });
  it('sinks the back of the stone drum into the downhill ground', () => {
    const wall = drum.children.find(o => o instanceof T.Mesh &&
      o.geometry instanceof T.CylinderGeometry && o.geometry.parameters.radiusTop === 5.25)!;
    const box = new T.Box3().setFromObject(wall);
    expect(box.max.y - ay).toBeCloseTo(0.50, 5);
    for (let i = -5; i <= 5; i++) {
      const a = i * Math.PI / 28;
      expect(box.min.y - ay).toBeLessThan(hit(floor, 5.55 * Math.sin(a), 5.55 * Math.cos(a)) - 0.05);
    }
  });
  it('retains a dry approach and the original basin no-entry boundary', () => {
    for (const dz of [-6.45, -6.8, -7.4, -8.3]) {
      const x = altar.x, z = altar.z + dz;
      expect(grottoBlocked(x, z)).toBe(false);
      expect(hit(floor, 0, dz) - (heightAt(x, z) - ay)).toBeGreaterThan(0.025);
      expect(Math.abs(hit(terrain, 0, dz) - (heightAt(x, z) - ay))).toBeLessThan(0.025);
    }
    expect(grottoBlocked(altar.x, altar.z - 6.29)).toBe(true);
  });
});
