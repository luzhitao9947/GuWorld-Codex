// src/render/lightPool.ts
// Fixed-size point-light pool.
//
// three.js forward shading evaluates every point light in the scene graph for every fragment, and changing the
// light count recompiles every material. Qingmao Mountain carries braziers, torches, lantern fills, a
// campfire, crystal glow, alpha-wolf arcs and projectile lights scattered across the valley — far more than
// any single view needs. So the real lights are registered as invisible "emitters" (their rigs keep animating
// intensity, colour and position on them exactly as before), while a constant pool of N visible PointLights
// is re-bound every frame to the emitters whose influence reaches closest to the camera, cross-fading so the
// hand-over is never visible. The light count stays constant: no recompiles, and distant lanterns stop taxing
// every pixel.

import * as THREE from 'three';

const emitters: THREE.PointLight[] = [];

/** Turn a PointLight into a pooled emitter: it stops rendering directly and is routed through the pool. */
export function registerEmitter(light: THREE.PointLight): void {
  light.visible = false;
  if (!emitters.includes(light)) emitters.push(light);
}

/** Forget every registered emitter (called when the world is rebuilt). */
export function clearEmitters(): void {
  emitters.length = 0;
}

interface Ranked {
  e: THREE.PointLight;
  /** Perceptual importance: how much of the view this light can reach. */
  score: number;
  x: number;
  y: number;
  z: number;
}

export class PointLightPool {
  private readonly scene: THREE.Scene;
  private readonly slots: { light: THREE.PointLight; emitter: THREE.PointLight | null; blend: number }[] = [];
  private readonly pos = new THREE.Vector3();
  /** How many pool slots carried light this frame (telemetry). */
  activeCount = 0;

  constructor(scene: THREE.Scene, size: number) {
    this.scene = scene;
    for (let i = 0; i < size; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 1, 2);
      light.position.set(0, -9999, 0);
      light.userData.pooled = true;
      scene.add(light);
      this.slots.push({ light, emitter: null, blend: 0 });
    }
  }

  private inScene(obj: THREE.Object3D): boolean {
    for (let p: THREE.Object3D | null = obj; p; p = p.parent) if (p === this.scene) return true;
    return false;
  }

  /** Bind the nearest live emitters to the pool for this frame. */
  update(cameraPos: THREE.Vector3, dt: number): void {
    for (let i = emitters.length - 1; i >= 0; i--) {
      if (!this.inScene(emitters[i])) emitters.splice(i, 1);
    }

    const live: Ranked[] = [];
    for (const e of emitters) {
      if (e.intensity <= 0.02) continue;
      e.getWorldPosition(this.pos);
      const d = this.pos.distanceTo(cameraPos);
      live.push({ e, score: e.intensity * Math.pow(e.distance / Math.max(6, d), 2), x: this.pos.x, y: this.pos.y, z: this.pos.z });
    }
    live.sort((a, b) => b.score - a.score);
    const wanted = live.slice(0, this.slots.length);
    const wantedSet = new Set(wanted.map((w) => w.e));

    // Cross-fade: emitters leaving the set fade out before their slot is reused; new ones fade in
    for (const s of this.slots) {
      const keep = s.emitter !== null && wantedSet.has(s.emitter);
      s.blend = keep ? Math.min(1, s.blend + dt * 5) : Math.max(0, s.blend - dt * 5);
      if (!keep && s.blend === 0) s.emitter = null;
    }
    for (const w of wanted) {
      if (this.slots.some((s) => s.emitter === w.e)) continue;
      const free = this.slots.find((s) => s.emitter === null);
      if (!free) break;
      free.emitter = w.e;
      free.blend = 0;
    }

    this.activeCount = 0;
    for (const s of this.slots) {
      const e = s.emitter;
      if (!e) {
        s.light.intensity = 0;
        continue;
      }
      e.getWorldPosition(this.pos);
      s.light.position.copy(this.pos);
      s.light.color.copy(e.color);
      s.light.distance = e.distance;
      s.light.decay = e.decay;
      const t = s.blend * s.blend * (3 - 2 * s.blend);
      s.light.intensity = e.intensity * t;
      if (s.light.intensity > 0.02) this.activeCount++;
    }
  }
}
