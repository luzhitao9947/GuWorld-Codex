import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { walkSurfaceAt } from '../src/engine/terrain';
import type { Projectile } from '../src/engine/combat';
import { MOON_SILVER_CHIPS, MOON_STATIONS } from '../src/render/moonAfterlight';
import type { TextureLibrary } from '../src/render/textures';
import { VfxRig } from '../src/render/vfx';

type Wake = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

function fixture() {
  const map = new THREE.Texture();
  return new VfxRig({ procedural: () => map } as unknown as TextureLibrary);
}

function shot(angle: number, theta = .83, distance = 0): Projectile {
  const dx = Math.cos(theta), dz = Math.sin(theta);
  return { id: 42, moonBankDeg: angle, ownerId: 'player', team: 'player', x: 88 + dx * distance, z: 21 + dz * distance,
    dirX: dx, dirZ: dz, radius: .55, damage: 22, speed: 28, life: (30 - distance) / 28, pierce: false, edge: false, hit: new Set() };
}

function tick(rig: VfxRig, p: Projectile, dt = 0) {
  rig.syncProjectiles([p], dt);
  rig.group.updateMatrixWorld();
  return rig.group.children[0].children[1] as Wake;
}

describe('Direct lunar cut | path-locked afterlight', () => {
  it('grows only over already travelled history, even on a late first frame; never extends past 80 ms', () => {
    const rig = fixture();
    const p = shot(-45);
    const wake = tick(rig, p);
    expect(wake.visible).toBe(false);
    for (const distance of [.004, .15, .93333333333, 1.4, 2.24, 4.85, 29.99]) {
      Object.assign(p, shot(-45, .83, distance));
      const state = structuredClone(p);
      expect(tick(rig, p, .05)).toBe(wake);
      expect(wake.visible).toBe(true);
      expect(wake.material.uniforms.uTravel.value).toBeCloseTo(distance, 9);
      expect(wake.material.uniforms.uReach.value).toBeCloseTo(Math.min(distance, .08 * 28), 9);
      expect(p).toEqual(state);
      const late = tick(fixture(), Object.freeze(shot(-45, .83, distance)), .001);
      expect(wake.material.uniforms).toEqual(late.material.uniforms);
    }
    Object.assign(p, { dirX: 0, dirZ: 0 });
    expect(tick(rig, p).visible).toBe(false);
    expect(wake.material.uniforms.uReach.value).toBe(0);
  });

  it('samples the same prior terrain uses at 30, 60 and 120 Hz and after paused sync', () => {
    const timeline = (fps: number) => {
      const rig = fixture(), p = shot(15);
      return Array.from({ length: fps / 3 }, (_, n) => {
        const travelled = (n + 1) * 28 / fps;
        Object.assign(p, shot(15, .83, travelled));
        const wake = tick(rig, p, 1 / fps);
        const u = wake.material.uniforms;
        const rise = Array.from(u.uRise.value as Float32Array);
        MOON_STATIONS.forEach((s, i) => {
          const x = p.x - p.dirX * s * u.uReach.value;
          const z = p.z - p.dirZ * s * u.uReach.value;
          expect(rise[i]).toBeCloseTo(walkSurfaceAt(x, z) - walkSurfaceAt(p.x, p.z), 5);
        });
        const previous = structuredClone(u);
        expect(tick(rig, p, 0).material.uniforms).toEqual(previous);
        return previous;
      }).filter((_, n) => (n + 1) % (fps / 30) === 0);
    };
    const control = timeline(30);
    expect(timeline(60)).toEqual(control);
    expect(timeline(120)).toEqual(control);
    expect(control.some(s => s.uRise.value.some((v: number) => Math.abs(v) > .01))).toBe(true);
  });

  it('uses a depth-tested single sheet in all 13 signed banks and leaves it flat through a full orbit', () => {
    const rig = fixture(), camera = new THREE.PerspectiveCamera(46, 16 / 9, .05, 100);
    for (const theta of [-2.36, -.07, 1.34, 3.13]) {
      for (let angle = -90; angle <= 90; angle += 15) {
        const p = shot(angle, theta, 8.2), wake = tick(rig, p);
        const core = rig.group.children[0].children[0].children[0] as THREE.Mesh;
        expect(wake.name).toBe('Moonlight.Afterlight');
        expect(wake.geometry).not.toBe(core.geometry);
        expect(wake.material.depthTest).toBe(true);
        expect(wake.material.depthWrite).toBe(false);
        expect(wake.material.side).toBe(THREE.FrontSide);
        expect(wake.frustumCulled).toBe(false);
        expect(wake.material.vertexShader).not.toMatch(/cameraPosition|gl_PointSize/);
        const f = new THREE.Vector3(p.dirX, 0, p.dirZ);
        const a = new THREE.Vector3(-p.dirZ, 0, p.dirX).applyAxisAngle(f, angle * Math.PI / 180);
        const c = new THREE.Vector3(0, 1, 0).transformDirection(wake.matrixWorld);
        expect(c.distanceTo(a)).toBeLessThan(1e-7);
        expect(new THREE.Vector3(1, 0, 0).transformDirection(wake.matrixWorld).distanceTo(f)).toBeLessThan(1e-7);
        const old = wake.matrixWorld.clone(), uniforms = structuredClone(wake.material.uniforms);
        for (let i = 0; i < 16; i++) {
          const yaw = i * Math.PI / 8;
          camera.position.set(6 * Math.cos(yaw), 2 * Math.sin(2 * yaw), 6 * Math.sin(yaw));
          camera.lookAt(0, 0, 0);
          camera.updateMatrixWorld();
          wake.onBeforeRender({} as THREE.WebGLRenderer, {} as THREE.Scene, camera, wake.geometry, wake.material, rig.group);
          expect(wake.matrixWorld.equals(old)).toBe(true);
        }
        expect(wake.material.uniforms).toEqual(uniforms);
      }
    }
  });

  it('keeps the 6 stations and opposite faces of the source UV strip exact', () => {
    const wake = tick(fixture(), shot(30, .43, 2));
    const uv = wake.geometry.getAttribute('uv'), index = wake.geometry.getIndex()!;
    const attr = wake.geometry.getAttribute('riftChip');
    const stations = new Set<number>();
    for (let i = 0; i < uv.count; i++) if (attr.getX(i) === 0) stations.add(uv.getX(i));
    expect(Array.from(stations)).toEqual(Array.from(new Float32Array(MOON_STATIONS)));
    for (let i = 0; i < index.count; i += 6) {
      expect([index.getX(i + 3), index.getX(i + 4), index.getX(i + 5)])
        .toEqual([index.getX(i), index.getX(i + 2), index.getX(i + 1)]);
    }
    expect(index.count / 3).toBe(832);
    expect(uv.count - 33 * 6).toBe(4 * MOON_SILVER_CHIPS);
    expect(wake.material.blending).toBe(THREE.CustomBlending);
    expect(wake.material.blendSrc).toBe(THREE.OneFactor);
    expect(wake.material.blendDst).toBe(THREE.OneMinusSrcAlphaFactor);
  });

  it('releases the unique wake on impact or expiry without a lingering phantom, even when IDs are reused', () => {
    const rig = fixture(), p = shot(60, .13, 2.1), other = { ...shot(-15, -.88, .2), id: 43 };
    const first = tick(rig, p);
    const dispose = vi.spyOn(first.material, 'dispose');
    const keep = vi.spyOn(first.geometry, 'dispose');
    rig.syncProjectiles([p, other], 0);
    const second = rig.group.children[1].children[1] as Wake;
    expect(first.material).not.toBe(second.material);
    expect(first.material.uniforms.uRise.value).not.toBe(second.material.uniforms.uRise.value);
    expect(first.material.uniforms.uReach.value).toBeCloseTo(2.1);
    expect(second.material.uniforms.uReach.value).toBeCloseTo(.2);
    const replacement = tick(rig, shot(-30));
    expect(replacement.visible).toBe(false);
    expect(replacement).not.toBe(first);
    expect(dispose).toHaveBeenCalledTimes(1);
    rig.syncProjectiles([], 0);
    rig.update(0);
    expect(rig.group.children).toHaveLength(0);
    expect(keep).not.toHaveBeenCalled();
  });

  it('never diverts legacy NPC, Moon Glow or combination wakes into the new shader', () => {
    const rig = fixture();
    const { moonBankDeg: unused, ...plain } = shot(0);
    for (const p of [plain, { ...plain, edge: true }, { ...plain, ownerId: 'elder' }]) {
      tick(rig, p);
      const group = rig.group.children[0];
      expect(group.children).toHaveLength(4);
      for (const mesh of group.children.slice(1, 3) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[]) {
        expect(mesh.material).toBeInstanceOf(THREE.MeshBasicMaterial);
        expect(mesh.geometry.type).toBe('PlaneGeometry');
        expect(mesh.material.map).toBeInstanceOf(THREE.Texture);
      }
    }
  });
});


describe('True edge | zero-coverage planar guard', () => {
  it('clips only a coincident eye and plane; the unchanged raster path still handles nearby angles and slopes', () => {
    const camera = new THREE.PerspectiveCamera(52, 16 / 9, .05, 180);
    const mat = new THREE.Matrix4();
    const n = new THREE.Matrix3();
    const precision = Math.fround;
    const rig = fixture();
    const shader = tick(rig, shot(-15, 1.2, 2.8)).material.vertexShader;
    expect(shader).toContain('dot(normalMatrix[2], modelViewMatrix[3].xyz)');
    expect(shader).toContain('flatWake && eyePlaneDistance <= 0.00001');
    expect(shader).toContain('gl_Position = vec4(0.0, 0.0, 2.0, 1.0)');
    for (const [i] of MOON_STATIONS.entries()) expect(shader).toContain('uRise[' + i + '] == 0.0');
    expect(shader).toContain('gl_Position = projectionMatrix * viewMatrix * point');
    const planeDistance = () => {
      const e = mat.elements;
      const f = n.elements;
      const terms = [0, 1, 2].map(i => precision(precision(f[6 + i]) * precision(e[12 + i])));
      return Math.abs(precision(precision(terms[0] + terms[1]) + terms[2]));
    };
    for (const theta of [-2.3, -.02, 1.32, 3.1]) {
      for (let bank = -90; bank <= 90; bank += 15) {
        const wake = tick(rig, shot(bank, theta, 2.8));
        const pivot = wake.getWorldPosition(new THREE.Vector3());
        for (const lateral of [-6.2, 6.2]) {
          for (const distance of [0, .001, -.02, 1.5]) {
            camera.position.copy(wake.localToWorld(new THREE.Vector3(-lateral / 2, lateral, distance)));
            camera.lookAt(pivot);
            camera.updateMatrixWorld();
            mat.multiplyMatrices(camera.matrixWorldInverse, wake.matrixWorld);
            n.getNormalMatrix(mat);
            if (!distance) expect(planeDistance()).toBeLessThan(.000002);
            else expect(planeDistance()).toBeCloseTo(Math.abs(distance), 6);
          }
        }
      }
    }
  });
});


describe('Convex leading lip and aft-cut silver', () => {
  it('mirrors only the optical X axis for every bank, without rotating the signed plane or changing radius', () => {
    const rig = fixture();
    for (const theta of [-2.36, .83, 1.33]) {
      for (const angle of [-90, -45, 0, 45, 90]) {
        const p = shot(angle, theta, 2.8);
        const wake = tick(rig, p);
        const root = rig.group.children[0];
        const [core, halo] = root.children[0].children as THREE.Mesh[];
        const flight = new THREE.Vector3(p.dirX, 0, p.dirZ);
        const axis = new THREE.Vector3(1, 0, 0);
        expect(axis.clone().transformDirection(root.matrixWorld).distanceTo(flight)).toBeLessThan(1e-7);
        expect(axis.clone().transformDirection(core.matrixWorld).dot(flight)).toBeCloseTo(-1, 9);
        expect(core.matrixWorld.determinant()).toBeLessThan(0);
        expect(halo.matrixWorld.determinant()).toBeLessThan(0);
        expect(wake.matrixWorld.determinant()).toBeGreaterThan(0);
        expect(new THREE.Vector3(0, 0, 1).transformDirection(wake.matrixWorld)
          .dot(new THREE.Vector3(0, -1, 0).transformDirection(core.matrixWorld))).toBeCloseTo(1, 8);
        const center = root.getWorldPosition(new THREE.Vector3());
        for (const optical of [core, halo]) {
          const pos = optical.geometry.getAttribute('position'), uv = optical.geometry.getAttribute('uv');
          const front: number[] = [], horns: number[] = [];
          const v = new THREE.Vector3();
          let radius = 0;
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos,i).applyMatrix4(optical.matrixWorld).sub(center);
            radius = Math.max(radius, v.length());
            if (uv.getX(i) === 1 && uv.getY(i) === .5) front.push(v.dot(flight));
            if (uv.getY(i) === 0 || uv.getY(i) === 1) horns.push(v.dot(flight));
          }
          expect(front.length).toBe(2);
          expect(horns.length).toBe(4);
          expect(Math.min(...front)).toBeGreaterThan(.28);
          expect(Math.max(...horns)).toBeLessThan(-.28);
          expect(radius).toBeGreaterThan(.54);
          expect(radius).toBeLessThanOrEqual(.55);
        }
      }
    }
  });

  it('only sheds deterministic, short chips behind actual flight; the opening contributes a visible population', () => {
    const rig = fixture();
    const p = shot(45, .67, 0);
    const wake = tick(rig, p), geo = wake.geometry;
    const pos = geo.getAttribute('position'), attr = geo.getAttribute('riftChip');
    expect(wake.visible).toBe(false);
    for (const travel of [.05, .18, .7, 1.4, 2.1, 2.8, 3.5, 8, 29.99]) {
      Object.assign(p, shot(45, .67, travel));
      expect(tick(rig,p)).toBe(wake);
      const reach = Math.min(travel, 2.24);
      let count = 0;
      for (let i = 33*6; i < attr.count; i+=4) {
        const lag = (travel + attr.getY(i)) % 2.30;
        if (!(lag >= .018 && lag < reach && lag <= travel)) continue;
        count++;
        const len = Math.min(attr.getZ(i) * (1-.63*lag/2.24), .82*Math.min(lag,reach-lag));
        expect(pos.getX(i) - lag + len).toBeLessThan(-.02);
        expect(lag + len).toBeLessThanOrEqual(reach);
        expect(len).toBeLessThan(.075);
        expect(Math.abs(pos.getY(i))).toBeLessThan(.441);
      }
      if (travel===1.4) expect(count).toBeGreaterThanOrEqual(27);
      if (travel>=2.1) expect(count).toBeGreaterThanOrEqual(42);
    }
    rig.syncProjectiles([],0);
    expect(rig.group.children).toHaveLength(0);
  });
});
