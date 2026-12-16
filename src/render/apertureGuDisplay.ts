// Presentation only. Orbit the viewer's Gu without assigning world placement to its animator.
import * as THREE from 'three';
import type { GuInstance } from '../engine/guSystem';
import { animateGuModel, buildGuModel } from './guModels';

type DisplayGu = Pick<GuInstance, 'instanceId' | 'definitionId' | 'isVital'>;
type Support = { mesh: THREE.Mesh; boxes: THREE.Box3[] };
interface Entry {
  pivot: THREE.Group;
  model: THREE.Group;
  definitionId: string;
  phase: number;
  supports: Support[];
}

// Guard against the unlit, oblique membrane border and viewport crop.
// The membrane itself still has its original 2.06 radius.
const innerRadius = 2.0;
const frameMarginX = 0.94;
const frameMarginY = 0.97;
const bobRoom = 0.05; // Shared animator's retained, local model translation.
const surfaceRoom = 0.025;

function createModel(definitionId: string) {
  const model = buildGuModel(definitionId);
  const supports: Support[] = [];
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = object.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute('position');
    // Sliced boxes avoid giving a crescent or a curl a solid rectangular silhouette.
    // All rendered vertices belong to a box; both the frustum and membrane are convex.
    let lowY = Infinity, highY = -Infinity;
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      lowY = Math.min(lowY, y);
      highY = Math.max(highY, y);
    }
    const slices = position.count > 100 && highY - lowY > 0.001 ? 4 : 1;
    const boxes = Array.from({ length: slices }, () => new THREE.Box3().makeEmpty());
    const allowance = new THREE.Vector3();
    // The liquor worms' two signed relative morph weights are in [-1, 1].
    // Keep an enclosure even at mixed signed phases, not just the neutral mesh.
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      const level = (y - lowY) / Math.max(0.001, highY - lowY);
      const box = boxes[Math.min(slices - 1, Math.floor(level * slices))];
      allowance.set(0, 0, 0);
      for (const target of geometry.morphAttributes.position ?? []) {
        allowance.x += Math.abs(target.getX(i) - (geometry.morphTargetsRelative ? 0 : x));
        allowance.y += Math.abs(target.getY(i) - (geometry.morphTargetsRelative ? 0 : y));
        allowance.z += Math.abs(target.getZ(i) - (geometry.morphTargetsRelative ? 0 : z));
      }
      box.min.x = Math.min(box.min.x, x - allowance.x);
      box.min.y = Math.min(box.min.y, y - allowance.y);
      box.min.z = Math.min(box.min.z, z - allowance.z);
      box.max.x = Math.max(box.max.x, x + allowance.x);
      box.max.y = Math.max(box.max.y, y + allowance.y);
      box.max.z = Math.max(box.max.z, z + allowance.z);
    }
    const occupied = boxes.filter(box => !box.isEmpty());
    if (occupied.length) supports.push({ mesh: object, boxes: occupied });
  });
  return { model, supports };
}

function disposeModel(supports: readonly Support[]): void {
  const materials = new Set<THREE.Material>();
  const geometry = new Set<THREE.BufferGeometry>();
  for (const { mesh } of supports) {
    geometry.add(mesh.geometry);
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
  }
  for (const item of geometry) item.dispose();
  for (const item of materials) item.dispose();
}

export class ApertureGuDisplay {
  readonly group = new THREE.Group();
  private readonly entries = new Map<string, Entry>();
  private readonly seen = new Set<string>();
  private readonly frustum = new THREE.Frustum();
  private readonly clip = new THREE.Matrix4();
  private readonly frameInset = new THREE.Matrix4().makeScale(1 / frameMarginX, 1 / frameMarginY, 1);
  private readonly corner = new THREE.Vector3();
  private readonly points: THREE.Vector3[] = [];
  private readonly planeSupports = [Infinity, Infinity, Infinity, Infinity, Infinity, Infinity];
  private cornerCount = 0;
  private bottom = 0;
  private top = 0;

  sync(list: readonly DisplayGu[], time: number, seaY: number | null, camera: THREE.PerspectiveCamera, wash: number): void {
    camera.updateMatrixWorld(true);
    this.clip.copy(this.frameInset).multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.clip, camera.coordinateSystem);
    // Bound the unchanged sea waveform: normal ripples plus the current wash pulse.
    const surface = seaY === null ? -Infinity : seaY + 0.048 + 0.032 + 0.095 * wash + surfaceRoom;
    this.seen.clear();
    list.forEach((inst, idx) => {
      const id = inst.instanceId;
      if (this.seen.has(id)) return;
      this.seen.add(id);
      let entry = this.entries.get(id);
      if (!entry) {
        const pivot = new THREE.Group();
        entry = { ...createModel(inst.definitionId), pivot, definitionId: inst.definitionId, phase: idx * 1.7 };
        pivot.add(entry.model);
        this.group.add(pivot);
        this.entries.set(id, entry);
      } else if (inst.definitionId !== entry.definitionId) {
        // An instance's definition can change. Keep its orbital phase, not its old body.
        entry.pivot.remove(entry.model);
        disposeModel(entry.supports);
        const next = createModel(inst.definitionId);
        entry.model = next.model;
        entry.supports = next.supports;
        entry.definitionId = inst.definitionId;
        entry.pivot.add(entry.model);
      }

      const vital = inst.isVital;
      const angle = time * (vital ? 0.65 : 0.95) + entry.phase;
      const radius = vital ? 0.42 : 1.08;
      const intended = seaY === null ? 0 : Math.max(seaY + 0.48, 0.25) + (vital ? 0.36 : Math.sin(angle * 1.6) * 0.2);
      entry.model.scale.setScalar(vital ? 0.58 : 0.44);
      animateGuModel(entry.model, time + entry.phase);
      this.place(entry, radius, angle, intended, surface);
    });
    for (const [id, entry] of this.entries) {
      if (this.seen.has(id)) continue;
      this.group.remove(entry.pivot);
      disposeModel(entry.supports);
      this.entries.delete(id);
    }
  }

  private measure(entry: Entry): number {
    this.cornerCount = 0;
    this.planeSupports.fill(Infinity);
    let lowest = Infinity;
    entry.pivot.position.set(0, 0, 0);
    entry.model.updateWorldMatrix(true, true);
    for (const { mesh, boxes } of entry.supports) for (const box of boxes) {
      for (let i = 0; i < 8; i++) {
        this.corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
          .applyMatrix4(mesh.matrixWorld);
        const p = this.points[this.cornerCount] ?? (this.points[this.cornerCount] = new THREE.Vector3());
        p.copy(this.corner);
        p.y -= entry.model.position.y;
        this.cornerCount++;
        lowest = Math.min(lowest, p.y - bobRoom);
        for (let j = 0; j < this.planeSupports.length; j++) {
          const n = this.frustum.planes[j].normal;
          this.planeSupports[j] = Math.min(this.planeSupports[j], n.dot(p) - Math.abs(n.y) * bobRoom);
        }
      }
    }
    return lowest;
  }

  // At an XZ position, intersect all mesh envelopes with the sphere and camera half-spaces.
  private heightRange(x: number, z: number, floor: number): boolean {
    this.bottom = floor;
    this.top = Infinity;
    for (let i = 0; i < this.cornerCount; i++) {
      const p = this.points[i], r2 = innerRadius ** 2 - (p.x + x) ** 2 - (p.z + z) ** 2;
      if (r2 < 0) return false;
      const h = Math.sqrt(r2);
      this.bottom = Math.max(this.bottom, -h - p.y + bobRoom);
      this.top = Math.min(this.top, h - p.y - bobRoom);
    }
    for (let i = 0; i < this.planeSupports.length; i++) {
      const { normal: n, constant } = this.frustum.planes[i];
      const d = n.x * x + n.z * z + constant + this.planeSupports[i];
      if (n.y > 1e-7) this.bottom = Math.max(this.bottom, -d / n.y);
      else if (n.y < -1e-7) this.top = Math.min(this.top, -d / n.y);
      else if (d < 0) return false;
    }
    return this.bottom <= this.top;
  }

  private place(entry: Entry, radius: number, angle: number, intended: number, surface: number): void {
    const lowest = this.measure(entry);
    // Do not dip far below the visible orbit when the water is already low.
    // At high fill the actual surface/shape clearance wins.
    const floor = Math.max(surface - lowest, Math.min(0.25, intended - 0.13));
    const x = Math.cos(angle), z = Math.sin(angle);
    let r = radius;
    if (!this.heightRange(x * r, z * r, floor)) {
      // The allowed set in (radius, y) is convex; retain the largest usable orbit.
      // In a pathologically narrow viewport, prefer staying in-frame to clearing the sea.
      const safeFloor = this.heightRange(0, 0, floor) ? floor : -Infinity;
      let inside = 0, outside = radius;
      for (let i = 0; i < 10; i++) {
        const mid = (inside + outside) * 0.5;
        if (this.heightRange(x * mid, z * mid, safeFloor)) inside = mid;
        else outside = mid;
      }
      r = inside;
      this.heightRange(x * r, z * r, safeFloor);
    }
    entry.pivot.position.set(x * r, THREE.MathUtils.clamp(intended, this.bottom, this.top), z * r);
  }
}
