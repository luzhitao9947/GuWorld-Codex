// Source-level checks for the world site, not for the inventory model or a walk collider.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LANDMARKS, TRAILS, heightAt } from '../src/engine/terrain';
import { DOOR_POEM } from '../src/engine/inheritance';
import { carvedPoemDoor, type TextureLibrary } from '../src/render/textures';
import { WINE_DOOR, doorGround, fissureOutcrops, poseWineBud, wineBud, wineFlags, wineVault } from '../src/render/heritage';

const { fissure, stoneDoor: door, vase } = LANDMARKS;
const yaw = Math.atan2(fissure.x - door.x, fissure.z - door.z);
const flower = new THREE.Vector3(vase.x - door.x, 1.5 + heightAt(vase.x, vase.z) - heightAt(door.x, door.z), vase.z - door.z)
  .applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);

describe('Flower Wine inheritance, in-world relief', () => {
  it('keeps a shoulder lane through both halves of the bend in the actual trail', () => {
    const jaw = fissureOutcrops(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    jaw.updateMatrixWorld(true);
    const previous = TRAILS.find(t => t.id === 't_cave')!.points.at(-2)!;
    const ray = new THREE.Raycaster();
    ray.far = 2.1;
    for (const target of [previous, door]) {
      const a = Math.atan2(target.x - fissure.x, target.z - fissure.z);
      for (let j = 0; j <= 40; j++) for (const lateral of [-0.9, 0, 0.9]) {
        const x = fissure.x + j * 0.2 * Math.sin(a) + lateral * Math.cos(a);
        const z = fissure.z + j * 0.2 * Math.cos(a) - lateral * Math.sin(a);
        ray.set(new THREE.Vector3(x, heightAt(x, z) - 0.05, z), new THREE.Vector3(0, 1, 0));
        expect(ray.intersectObject(jaw)).toHaveLength(0);
      }
    }
  });

  it('cuts a blind room around the vase, without sky holes, back exits or disconnected edges', () => {
    const stone = new THREE.Mesh(wineVault(), new THREE.MeshBasicMaterial());
    const verts = stone.geometry.getAttribute('position');
    const key = (i: number) => [verts.getX(i), verts.getY(i), verts.getZ(i)].join(',');
    const edges = new Map<string, number>();
    for (let i = 0; i < verts.count; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = key(i + j), b = key(i + (j + 1) % 3);
        expect(a).not.toBe(b);
        const pair = a + '/' + b;
        edges.set(pair, (edges.get(pair) ?? 0) + 1);
      }
    }
    for (const [edge, count] of edges) {
      expect(count).toBe(1);
      expect(edges.has(edge.split('/').reverse().join('/'))).toBe(true);
    }
    const blocked = (eye: THREE.Vector3, target: THREE.Vector3) => {
      const ray = new THREE.Raycaster(eye, target.clone().sub(eye).normalize(), 0, target.distanceTo(eye));
      return ray.intersectObject(stone).length > 0;
    };
    expect(blocked(new THREE.Vector3(0, 1.6, 3), flower)).toBe(false);
    for (const outside of [[0, 14, -10], [-12, 2, -10], [12, 2, -10], [0, 1.5, -20]]) {
      const point = new THREE.Vector3().fromArray(outside);
      expect(blocked(point, flower)).toBe(true);
      expect(blocked(flower, point)).toBe(true);
    }
  });

  it('seals the downhill corner, retracts below it, and does not build another stair over the slope', () => {
    const { width, depth, height, restY, travel } = WINE_DOOR;
    for (let i = -16; i <= 16; i++) for (const z of [-depth / 2, 0, depth / 2]) {
      const ground = doorGround(i * width / 32, z);
      expect(restY - height / 2).toBeLessThan(ground);
      expect(restY + height / 2 - travel).toBeLessThan(ground);
    }
    const flags = wineFlags().getAttribute('position');
    let maxOffset = 0;
    for (let i = 0; i < flags.count; i++) {
      maxOffset = Math.max(maxOffset, flags.getY(i) - doorGround(flags.getX(i), flags.getZ(i)));
    }
    expect(maxOffset).toBeGreaterThan(0);
    expect(maxOffset).toBeLessThan(0.02);
  });

  it('hides even through a closed gate, reveals smoothly, and keeps one light and eight radial hinges', () => {
    const bud = wineBud();
    expect(bud.visible).toBe(false);
    const petals = bud.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh);
    expect(petals).toHaveLength(8);
    expect(new Set(petals.map(p => p.geometry)).size).toBe(1);
    expect(bud.children.filter(c => c instanceof THREE.PointLight)).toHaveLength(1);
    let previous = 0;
    for (let i = 0; i <= 100; i++) {
      poseWineBud(bud, 1 / 60, i / 60, i / 100, true, false);
      const scale = bud.visible ? petals[0].scale.x : 0;
      expect(scale).toBeGreaterThanOrEqual(previous);
      expect(scale - previous).toBeLessThan(0.06);
      previous = scale;
    }
    expect(previous).toBe(1);
    poseWineBud(bud, 1 / 60, 2, 0.9, false, false);
    expect(bud.visible).toBe(false);
    poseWineBud(bud, 0.4, 3, 1, true, true);
    const directions = petals.map(p => new THREE.Vector3(0, 1, 0).applyQuaternion(p.quaternion));
    expect(new Set(directions.map(p => Math.round(Math.atan2(p.x, p.z) * 1000))).size).toBe(8);
    const vertices = petals[0].geometry.getAttribute('position');
    for (const angle of [0.30, 0.34, 0.38, 0.7, 1.15]) {
      let maxAngle = 0;
      for (let j = 0; j < vertices.count; j++) {
        const p = new THREE.Vector3().fromBufferAttribute(vertices, j).applyAxisAngle(new THREE.Vector3(1, 0, 0), angle);
        maxAngle = Math.max(maxAngle, Math.abs(Math.atan2(p.x, p.z)));
      }
      expect(maxAngle).toBeLessThan(Math.PI / 8);
    }
  });

  it('places every glyph of the actual poem inside the inner border, in reading order', () => {
    const ink = new Map<string, string[]>();
    const ctx = {
      fillStyle: '', font: '', textBaseline: '',
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      strokeRect() {}, fillRect() {}, putImageData() {},
      fillText(ch: string, x: number, y: number) {
        const size = Number(this.font.match(/(\d+)px/)?.[1]);
        if (this.textBaseline !== 'top' || size < 40) return;
        expect(x - size / 2).toBeGreaterThan(31);
        expect(x + size / 2).toBeLessThan(481);
        expect(y).toBeGreaterThan(34);
        expect(y + size).toBeLessThan(606);
        const run = ink.get(this.fillStyle) ?? [];
        run.push(ch);
        ink.set(this.fillStyle, run);
      },
    };
    const lib = {
      proceduralSized: (_: string, w: number, h: number, draw: (c: typeof ctx, w: number, h: number) => void) => {
        expect([w, h]).toEqual([512, 640]);
        draw(ctx, w, h);
        return new THREE.Texture();
      },
    } as unknown as TextureLibrary;
    carvedPoemDoor(lib, DOOR_POEM.split('\n'), '花酒行者题');
    expect(ink.size).toBeGreaterThan(0);
    for (const run of ink.values()) expect(run.join('')).toBe(DOOR_POEM.replace(/\n/g, ''));
  });
});
