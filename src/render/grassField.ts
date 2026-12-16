// src/render/grassField.ts
// Camera-following meadow.
//
// The static scatter keeps a few thousand tufts over the whole 500 m valley, which is right for distance but
// leaves the ground beside the player bare. This is a fixed pool of tufts re-scattered around the camera from a
// hash anchored to world cells: every cell of the ground owns one tuft at a fixed offset, so the meadow is dense
// wherever individual blades can be seen and never swims, pops or repeats as the camera moves. Tufts only land
// where the terrain's own splat map says grass grows, and thin out toward the edge of the pool.

import * as THREE from 'three';
import { suppressWineGround } from './wineSite';

export interface GrassFieldAsset {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface GrassFieldOptions {
  count?: number;
  /** Metres from the camera out to which tufts are placed */
  radius?: number;
  /** Ground width of a cell; each cell owns one tuft */
  cell?: number;
}

function cellHash(ix: number, iz: number, channel: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(channel + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class GrassField {
  readonly mesh: THREE.InstancedMesh;
  private readonly count: number;
  private readonly radius: number;
  private readonly cell: number;
  /** Cell offsets around the camera cell, nearest first, so a full pool always favours the foreground */
  private readonly offsets: { dx: number; dz: number; dist: number }[];
  private readonly matArray: Float32Array;
  private readonly colArray: Float32Array;
  private readonly colorAttr: THREE.InstancedBufferAttribute;
  private lastX = Infinity;
  private lastZ = Infinity;
  private readonly color = new THREE.Color();

  constructor(
    asset: GrassFieldAsset,
    private readonly grassAt: (x: number, z: number) => number,
    private readonly groundAt: (x: number, z: number) => number,
    opts: GrassFieldOptions = {},
  ) {
    this.count = opts.count ?? 6000;
    this.radius = opts.radius ?? 17;
    this.cell = opts.cell ?? 0.4;
    this.mesh = new THREE.InstancedMesh(asset.geometry, asset.material, this.count);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.layers.set(1);
    this.mesh.name = 'GuWorld.GrassField';
    const offsets: { dx: number; dz: number; dist: number }[] = [];
    const reach = Math.ceil(this.radius / this.cell);
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const dist = Math.hypot(dx, dz) * this.cell;
        if (dist <= this.radius) offsets.push({ dx, dz, dist });
      }
    }
    offsets.sort((a, b) => a.dist - b.dist);
    this.offsets = offsets;
    this.matArray = this.mesh.instanceMatrix.array as Float32Array;
    this.colArray = new Float32Array(this.count * 3);
    this.colorAttr = new THREE.InstancedBufferAttribute(this.colArray, 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = this.colorAttr;
  }

  /** Re-scatter once the camera has moved far enough to change which cells are in range. */
  update(camX: number, camZ: number): void {
    if (Math.hypot(camX - this.lastX, camZ - this.lastZ) < this.cell * 0.75) return;
    this.lastX = camX;
    this.lastZ = camZ;
    const cell = this.cell;
    const baseX = Math.floor(camX / cell);
    const baseZ = Math.floor(camZ / cell);
    const radius = this.radius;
    const fadeStart = radius * 0.72;
    const m = this.matArray;
    let selected = 0, n = 0;
    for (const o of this.offsets) {
      if (selected >= this.count) break;
      const ix = baseX + o.dx;
      const iz = baseZ + o.dz;
      const x = (ix + cellHash(ix, iz, 1)) * cell;
      const z = (iz + cellHash(ix, iz, 2)) * cell;
      const grass = this.grassAt(x, z);
      if (grass < 0.2) continue;
      const dist = Math.hypot(x - camX, z - camZ);
      if (dist > radius) continue;
      // Thin out toward the rim, and let sparse ground stay sparse
      const keep = 1 - THREE.MathUtils.smoothstep(dist, fadeStart, radius);
      if (cellHash(ix, iz, 3) > keep * (0.35 + 0.65 * grass)) continue;
      // Keep the original selection budget: a concealed tuft does not cause a
      // replacement to be drawn in a different part of the meadow.
      selected++;
      const ground = this.groundAt(x, z);
      if (suppressWineGround(x, ground, z)) continue;
      const s = (0.34 + cellHash(ix, iz, 4) * 0.34) * (0.55 + 0.45 * grass) * (0.35 + 0.65 * keep);
      const tall = 0.72 + cellHash(ix, iz, 5) * 0.5 + (cellHash(ix, iz, 6) > 0.9 ? 0.6 : 0);
      const a = cellHash(ix, iz, 7) * Math.PI * 2;
      const c = Math.cos(a) * s;
      const sn = Math.sin(a) * s;
      const k = n * 16;
      m[k] = c;
      m[k + 1] = 0;
      m[k + 2] = sn;
      m[k + 3] = 0;
      m[k + 4] = 0;
      m[k + 5] = s * tall;
      m[k + 6] = 0;
      m[k + 7] = 0;
      m[k + 8] = -sn;
      m[k + 9] = 0;
      m[k + 10] = c;
      m[k + 11] = 0;
      m[k + 12] = x;
      m[k + 13] = ground - 0.02;
      m[k + 14] = z;
      m[k + 15] = 1;
      this.color.setHSL(0.12 + cellHash(ix, iz, 8) * 0.16, 0.1 + cellHash(ix, iz, 9) * 0.26, 0.66 + cellHash(ix, iz, 10) * 0.34);
      this.colArray[n * 3] = this.color.r;
      this.colArray[n * 3 + 1] = this.color.g;
      this.colArray[n * 3 + 2] = this.color.b;
      n++;
    }
    // Park the unused tail of the pool at zero scale
    for (let i = n; i < this.count; i++) {
      const k = i * 16;
      for (let j = 0; j < 16; j++) m[k + j] = 0;
      m[k + 15] = 1;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }
}
