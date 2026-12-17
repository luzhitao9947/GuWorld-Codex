// src/render/vfx.ts
// Bespoke Gu-specific real-time 3D combat VFX:
//   - Silver-jade crescent Moon Blades synced 1:1 with `CombatSystem.projectiles`, with tapered wakes
//   - Iconic 《蛊真人》 Pale Boar Spectral Beast Phantom (白豕兽力虚影) surging behind the user
//   - Restrained jade activation glints (the character material owns 玉皮蛊), ground-hugging Earth-Ear sonar ring, coiling 3D thorny
//     vines (青藤缠绕蛊), vitality-leaf rising life motes, killer-move shockwaves & Qinggong dodge dust

import * as THREE from 'three';
import { boundedMoonBank, type CombatEvent, type Projectile } from '../engine/combat';
import { walkSurfaceAt as heightAt } from '../engine/terrain';
import { registerEmitter } from './lightPool';
import { makeMoonAfterlight, makeMoonRiftGeometry, MOON_STATIONS, syncMoonAfterlight } from './moonAfterlight';
import { softSprite, type TextureLibrary } from './textures';

interface TransientFx {
  obj: THREE.Object3D;
  age: number;
  life: number;
  update: (t: number, dt: number) => void;
}

/** Legacy optical styling for Moon Glow, NPC and combination casts only. */
const MOON_TILT = 1.02;
const SHOULDER_ARC = THREE.MathUtils.degToRad(35);
const SHOULDER_COS = Math.cos(SHOULDER_ARC);

/**
 * Keep the two points of the moon apart at grazing views. Bank the optical
 * lens about its own opening, never the projectile, light or wake. Use the
 * camera *heading* (not a look-at to the moving centre) so a fixed side
 * shot sees a stable arc as it passes. The 180° continuation on the far
 * side uses the lens's two matching faces; no sign flip at broadside.
 */
function fitMoonProfile(lens: THREE.Mesh, flight: THREE.Group, edge: boolean): void {
  const rest = lens.scale.clone();
  const sideScale = edge ? 0.54 : 0.63;
  const eye = new THREE.Vector3(), inverse = new THREE.Quaternion();
  lens.onBeforeRender = (_renderer, _scene, camera) => {
    const view = camera.matrixWorld.elements;
    const heading = Math.atan2(view[8], view[10]) - flight.rotation.y + Math.PI / 2;
    const axial = Math.cos(heading);
    const endOn = THREE.MathUtils.smoothstep(Math.abs(axial), 0, SHOULDER_COS);
    const side = Math.sin(heading) < 0 ? -1 : 1;
    const bank = side * Math.PI * THREE.MathUtils.smoothstep(Math.acos(axial), SHOULDER_ARC, Math.PI - SHOULDER_ARC);
    // Lift only steep views from ahead, where our arc would otherwise go edge on a second time.
    const incline = 0.46 * THREE.MathUtils.smoothstep(view[9], 0.27, 0.87)
      * THREE.MathUtils.smoothstep(-axial, 0, 0.58);
    lens.rotation.set(bank, 0, incline, 'ZXY');
    // During a steep free-look pan the ray at the edge of the frame can
    // graze a face even when the camera axis clears it. Ease only that last
    // grazing cone toward the actual ray; never steer a clear silhouette.
    if (axial < SHOULDER_COS && lens.parent) {
      eye.setFromMatrixPosition(camera.matrixWorld);
      lens.parent.worldToLocal(eye).applyQuaternion(inverse.copy(lens.quaternion).invert()).normalize();
      const deficit = 0.38 + 0.30 * THREE.MathUtils.smoothstep(view[9], 0.42, 0.90) - eye.y;
      if (deficit > 0) {
        const lift = Math.min(1.04, deficit * deficit / (deficit + 0.09));
        eye.set(eye.z, 0, -eye.x);
        const response = 1 - THREE.MathUtils.smoothstep(axial, 0.52, SHOULDER_COS);
        if (eye.lengthSq() > 1e-8) lens.rotateOnAxis(eye.normalize(), lift * response);
      }
    }
    // Let the stock shoulder profile stand. At broadside, keep both ranks within
    // the footprint of the gameplay hit rather than painting a full-size shield.
    lens.scale.copy(rest).multiplyScalar(sideScale + (1 - sideScale) * endOn ** 3);
    lens.updateMatrixWorld();
  };
}

/** Two lens-shaped faces meet at sharp rims and shared tips. The concave edge leads along +X. */
function makeBladeGeometry(edge: boolean): THREE.BufferGeometry {
  const outerR = edge ? 0.84 : 0.68;
  const innerR = edge ? 0.36 : 0.27;
  const steps = 48;
  const maxA = Math.PI * 0.56;
  const centre = outerR * (1 + Math.cos(maxA)) * 0.5;
  const bands = MOON_STATIONS;
  const positions: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  for (const face of [1, -1]) {
    const rows: number[][] = [];
    for (let i = 0; i <= steps; i++) {
      const along = i / steps;
      const angle = (2 * along - 1) * maxA;
      const tip = i === 0 || i === steps;
      const taper = tip ? 0 : Math.pow(Math.max(0, Math.sin(Math.PI * along)), 0.85);
      const row = (tip ? [0.5] : bands).map((across) => {
        const index = positions.length / 3;
        const radius = outerR - (outerR - innerR) * taper * (1 - across);
        const thickness = (edge ? 0.031 : 0.025) * taper * 4 * across * (1 - across);
        positions.push(centre - Math.cos(angle) * radius, face * thickness, Math.sin(angle) * radius);
        uv.push(across, along);
        return index;
      });
      rows.push(tip ? bands.map(() => row[0]) : row);
    }
    const triangle = (a: number, b: number, c: number): void => {
      if (a !== b && b !== c && a !== c) indices.push(a, face > 0 ? b : c, face > 0 ? c : b);
    };
    for (let i = 0; i < steps; i++) {
      const row = rows[i];
      const next = rows[i + 1];
      for (let j = 0; j < bands.length - 1; j++) {
        triangle(row[j], row[j + 1], next[j]);
        triangle(row[j + 1], next[j + 1], next[j]);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function moonBladeMaterial(edge: boolean, mist: boolean, handCut = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uStrength: { value: edge ? 1.16 : 1 }, uMist: { value: mist ? 1 : 0 }, uHandCut: { value: handCut ? 1 : 0 } },
    transparent: true,
    depthWrite: false,
    blending: mist ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: /* glsl */ `
      varying vec2 vBlade;
      varying vec3 vNormal;
      varying vec3 vToEye;
      void main() {
        vBlade = uv;
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalMatrix * normal;
        vToEye = -viewPosition.xyz;
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      uniform float uMist;
      uniform float uHandCut;
      varying vec2 vBlade;
      varying vec3 vNormal;
      varying vec3 vToEye;
      void main() {
        float across = vBlade.x;
        float along = vBlade.y;
        float span = max(0.0, sin(3.14159265 * along));
        if (uMist > 0.5) {
          float veil = 4.0 * across * (1.0 - across);
          gl_FragColor = vec4(vec3(0.18, 0.32, 0.46) * uStrength, 0.16 * veil * span);
          return;
        }
        float edge = 1.0 - smoothstep(0.045, 0.23, across);
        float spine = smoothstep(0.68, 0.96, across);
        float vein = 1.0 - smoothstep(0.012, 0.085, abs(across - 0.41 - 0.04 * sin(10.0 * along)));
        float glancing = 1.0 - clamp(abs(dot(normalize(vNormal), normalize(vToEye))), 0.0, 1.0);
        if (uHandCut > 0.5) {
          // A narrow silver bevel and a quieter blue body, anchored to the same two
          // faces. A sidelong view gets a glint, not a second screen-facing crescent.
          float sweep = exp(-15.0 * (along - 0.68) * (along - 0.68));
          // A thinner inner rim, a more translucent tip and a slightly denser
          // centre keep distant architecture from reading as a seam in the cut.
          float rimInner = 1.0 - smoothstep(0.035, 0.18, across);
          float rimOuter = smoothstep(0.75, 0.97, across);
          float bevel = rimInner * (0.70 + 0.30 * sweep) + rimOuter * (0.35 + 0.36 * sweep);
          vec3 body = mix(vec3(0.085, 0.21, 0.335), vec3(0.40, 0.64, 0.80),
            0.18 + 0.27 * sweep + 0.18 * vein + 0.19 * glancing);
          vec3 pearl = vec3(0.90, 1.06, 1.19) + 0.20 * glancing;
          float opacity = (0.61 + 0.26 * bevel + 0.065 * glancing) * (0.62 + 0.38 * span);
          gl_FragColor = vec4(mix(body, pearl, bevel), opacity);
          return;
        }
        vec3 jade = mix(vec3(0.16, 0.30, 0.43), vec3(0.38, 0.61, 0.76), 0.50 * vein + 0.30 * (1.0 - across));
        vec3 silver = vec3(1.24, 1.48, 1.65);
        vec3 colour = mix(jade + 0.18 * glancing, silver, clamp(edge + 0.32 * spine, 0.0, 1.0));
        gl_FragColor = vec4(colour * uStrength, (0.68 + 0.27 * edge) * (0.67 + 0.33 * span));
      }
    `,
  });
}

/**
 * A wake ribbon trailing behind the blade, in its own plane: `across` wide where it leaves the blade, drawn out
 * to nothing `len` behind.
 */
function makeWakeGeometry(across: number, len: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(len, across, 18, 2);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i); // 0 at the blade, 1 at the tail
    const curve = across * 0.14 * Math.sin(Math.PI * u);
    pos.setX(i, -u * len);
    pos.setY(i, pos.getY(i) * (0.015 + 0.985 * Math.pow(1 - u, 0.76)) + curve);
  }
  geo.computeVertexNormals();
  return geo;
}

export class VfxRig {
  readonly group = new THREE.Group();
  // A new game may reuse a numeric id. A bank belongs only to the original projectile.
  private readonly projectiles = new Map<Projectile, THREE.Group>();
  private readonly transients: TransientFx[] = [];
  private readonly afterlights = new WeakMap<THREE.Group, ReturnType<typeof makeMoonAfterlight>>();
  private readonly bladeGeoNorm = makeBladeGeometry(false);
  private readonly bladeGeoEdge = makeBladeGeometry(true);
  private moonRiftGeometry?: THREE.BufferGeometry;
  // Defer the extra material (and its UUID) until the first direct cut. Loading
  // the world and warming the old shader must not perturb existing cloth phases.
  private handCutMaterial?: THREE.ShaderMaterial;
  private readonly bladeMaterial = [moonBladeMaterial(false, false), moonBladeMaterial(true, false)];
  private readonly bladeMist = [moonBladeMaterial(false, true), moonBladeMaterial(true, true)];
  /** Crossed ribbons are retained only for legacy casts. */
  private readonly wakeNorm = [makeWakeGeometry(0.72, 2.0), makeWakeGeometry(0.24, 2.0).rotateX(-Math.PI * 0.5)];
  private readonly wakeEdge = [makeWakeGeometry(0.94, 2.65), makeWakeGeometry(0.32, 2.65).rotateX(-Math.PI * 0.5)];
  private readonly glowTex: THREE.Texture;
  private readonly wakeTex: THREE.Texture;

  constructor(texLib: TextureLibrary) {
    this.glowTex = softSprite(texLib, 'vfx_spark', 'rgba(255,255,255,1)', 'rgba(180,225,255,0)');
    this.wakeTex = texLib.procedural(
      'blade_wake',
      (ctx, w, h) => {
        // A soft sheet holds two hairline filaments as they draw together behind the blade.
        const img = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++) {
          const v = (y + 0.5) / h;
          const lateral = Math.abs(v * 2 - 1);
          const border = 1 - THREE.MathUtils.smoothstep(lateral, 0.53, 1);
          for (let x = 0; x < w; x++) {
            const u = (x + 0.5) / w;
            const offset = 0.25 + 0.095 * Math.sin(u * 8);
            const filament = Math.exp(-90 * (lateral - offset) ** 2);
            const entering = THREE.MathUtils.smoothstep(u, 0, 0.15);
            const fade = (0.34 + 0.66 * filament) * border * entering * Math.pow(1 - u, 1.58);
            const i = (y * w + x) * 4;
            img.data[i] = 173 + 65 * (1 - u);
            img.data[i + 1] = 207 + 40 * (1 - u);
            img.data[i + 2] = 205 + 36 * (1 - u);
            img.data[i + 3] = Math.round(255 * fade);
          }
        }
        ctx.putImageData(img, 0, 0);
      },
      128,
    );
    this.wakeTex.wrapS = this.wakeTex.wrapT = THREE.ClampToEdgeWrapping;
  }

  syncProjectiles(live: readonly Projectile[], dt: number): void {
    const seen = new Set(live);
    for (const p of live) {
      const handCut = p.moonBankDeg !== undefined;
      let mesh = this.projectiles.get(p);
      if (!mesh) {
        mesh = this.createMoonBladeMesh(p.edge, true, handCut);
        this.projectiles.set(p, mesh);
        this.group.add(mesh);
        if (handCut) {
          // XZ is the blade, +X the actual flight vector. Bank around that local
          // axis before yaw, once. Neither a camera orbit nor a later cast can steer it.
          mesh.rotation.set(THREE.MathUtils.degToRad(boundedMoonBank(p.moonBankDeg)),
            Math.atan2(p.dirX, p.dirZ) - Math.PI * 0.5, 0, 'YXZ');
        }
      }
      const y = heightAt(p.x, p.z) + 1.18;
      // Combat already spawns the projectile 0.7 m in front of the caster. Keep the visible blade on it.
      mesh.position.set(p.x, y, p.z);
      const wake = this.afterlights.get(mesh);
      if (wake) syncMoonAfterlight(wake, p, y);
      if (!handCut) {
        mesh.rotation.y = Math.atan2(p.dirX, p.dirZ) - Math.PI * 0.5;
        mesh.rotation.x = Math.sin(p.life * 8) * 0.08;
        mesh.rotation.z = Math.sin(p.life * 6 + 1.1) * 0.025;
      }
    }
    for (const [projectile, mesh] of this.projectiles) {
      if (!seen.has(projectile)) {
        this.releaseEffect(mesh);
        this.projectiles.delete(projectile);
      }
    }
  }

  /** Keep the actual blade materials alive for the loading frame. No gameplay projectile is spawned. */
  async warmMoonBlade(draw: () => Promise<void>): Promise<void> {
    const blade = this.createMoonBladeMesh(false, false);
    this.group.add(blade);
    try {
      await draw();
    } finally {
      this.releaseEffect(blade);
    }
  }

  private createMoonBladeMesh(edge: boolean, illuminated = true, handCut = false): THREE.Group {
    const g = new THREE.Group();
    // Yaw, then roll about the line of flight, then sway: the roll has to happen before the yaw is applied
    g.rotation.order = 'YXZ';
    const geometry = edge ? this.bladeGeoEdge : this.bladeGeoNorm;
    const style = edge ? 1 : 0;
    const finish = handCut
      ? (this.handCutMaterial ??= moonBladeMaterial(false, false, true))
      : this.bladeMaterial[style];
    const core = new THREE.Mesh(geometry, finish);
    const halo = new THREE.Mesh(geometry, this.bladeMist[style]);
    if (handCut) {
      // Fixed in world space. At 0.70 scale the outer tips reach 0.5463 m;
      // even the veil stays inside the existing 0.55 m gameplay radius.
      // Flip the visible depth alone. The actual flight basis and bank stay on g.
      // Three flips front-face winding with the negative world determinant.
      core.scale.set(-0.70, 0.49, 0.70);
      halo.scale.set(-0.7035, 0.56, 0.7035);
    } else {
      halo.scale.set(1.12, 2, 1.10);
      fitMoonProfile(core, g, edge);
      fitMoonProfile(halo, g, edge);
    }
    core.renderOrder = 2;
    // A small volume of spill light stays close to the blade.
    const bloom = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glowTex, color: edge ? 0xd7ecf5 : 0xb6d9ec, transparent: true, opacity: handCut ? 0.035 : 0.075, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    bloom.scale.setScalar(handCut ? 0.42 : 0.85);
    const moon = new THREE.Group();
    if (!handCut) moon.rotation.z = MOON_TILT;
    moon.add(core, halo, bloom);

    g.add(moon);
    if (handCut) {
      const strip = this.moonRiftGeometry ??= makeMoonRiftGeometry(this.bladeGeoNorm);
      const wake = makeMoonAfterlight(strip);
      this.afterlights.set(g, wake);
      g.add(wake);
    } else {
      const wakeSheets = edge ? this.wakeEdge : this.wakeNorm;
      wakeSheets.forEach((geo, index) => {
        const wake = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
          map: this.wakeTex,
          color: edge ? 0xd3e9f5 : 0xb9d4ec,
          transparent: true,
          opacity: index === 0 ? 0.38 : 0.12,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }));
        wake.position.x = 0.12;
        g.add(wake);
      });
    }
    if (illuminated) {
      const light = new THREE.PointLight(edge ? 0xc6dfee : 0xa1c8e0, edge ? 2.0 : 1.3, 5, 2);
      registerEmitter(light);
      g.add(light);
    }
    return g;
  }

  handleEvents(events: readonly CombatEvent[]): { shake: number; hitstop: number; fovKick: number } {
    let shake = 0;
    let hitstop = 0;
    let fovKick = 0;
    for (const ev of events) {
      switch (ev.type) {
        case 'hit': {
          const y = heightAt(ev.x, ev.z) + 1.15;
          const col = ev.kind === 'moon' ? 0xc3dff2 : ev.heavy ? 0xffc472 : 0xffe6bc;
          const dx = ev.dirX ?? 0;
          const dz = ev.dirZ ?? 0;
          if (ev.guardGuId) {
            this.spawnImpactFlecks(ev.x - dx * 0.19, y, ev.z - dz * 0.19, -dx, -dz,
              ev.guardGuId === 'copper_skin_gu' ? 0xd4a272 : 0x9adcc3, false);
          } else if (ev.kind === 'moon') {
            this.spawnMoonArc(ev.x, y, ev.z, dx, dz, true);
            const straw = ev.targetTeam === 'target';
            this.spawnImpactFlecks(ev.x, y, ev.z, dx, dz, straw ? 0xe8c37c : col, straw);
          } else {
            this.spawnHitBurst(ev.x, y, ev.z, col, ev.heavy ? 24 : 13);
            this.spawnRing(ev.x, y, ev.z, col, 0.2, ev.heavy ? 2.4 : 1.35, 0.28);
          }
          shake = Math.max(shake, ev.heavy ? 0.36 : 0.15);
          if (ev.heavy) {
            hitstop = Math.max(hitstop, 0.058);
            fovKick = Math.max(fovKick, 3.5);
          }
          break;
        }
        case 'moonBlade': {
          const y = heightAt(ev.x, ev.z) + 1.18;
          this.spawnMoonArc(ev.x + ev.dirX * 0.7, y, ev.z + ev.dirZ * 0.7, ev.dirX, ev.dirZ, false);
          fovKick = Math.max(fovKick, ev.edge ? 3.2 : 1.8);
          break;
        }
        case 'guActivate': {
          const y = heightAt(ev.x, ev.z) + 1.0;
          if (ev.guId === 'moonlight_gu' || ev.guId === 'moonglow_gu') {
            // The windup is anchored to the actual casting hand in the humanoid rig.
            break;
          } else if (ev.guId === 'white_boar_gu') {
            this.spawnBoarPhantom(ev.x, y + 0.5, ev.z);
            this.spawnRing(ev.x, y + 0.2, ev.z, 0xf6e6c4, 0.5, 3.6, 0.65);
            shake = Math.max(shake, 0.24);
          } else if (ev.guId === 'jade_skin_gu' || ev.guId === 'white_jade_gu' || ev.guId === 'copper_skin_gu') {
            const c = ev.guId === 'copper_skin_gu' ? 0xb58c5d : 0x9abcae;
            this.spawnJadeGlints(ev.x, y, ev.z, c);
          } else if (ev.guId === 'vitality_leaf_gu') {
            this.spawnRisingMotes(ev.x, y - 0.3, ev.z, 0x82f89c, 26, 1.25);
          } else if (ev.guId === 'swift_step_gu') {
            this.spawnRing(ev.x, y - 0.6, ev.z, 0x8cf4e8, 0.4, 2.8, 0.44);
          } else if (ev.guId === 'stealth_scales_gu') {
            this.spawnRisingMotes(ev.x, y, ev.z, 0x7a92a0, 18, 0.8);
          } else {
            this.spawnRing(ev.x, y, ev.z, 0xcce6da, 0.3, 2.0, 0.42);
          }
          break;
        }
        case 'earthSense': {
          const y = heightAt(ev.x, ev.z) + 0.32;
          this.spawnRing(ev.x, y, ev.z, 0x8aeaa8, 0.8, Math.min(36, ev.radius * 0.78), 1.45);
          this.spawnRing(ev.x, y + 0.1, ev.z, 0xc8f8d2, 0.4, Math.min(26, ev.radius * 0.55), 1.15);
          break;
        }
        case 'bind': {
          this.spawnVines(ev.x, ev.z, ev.radius);
          break;
        }
        case 'killerStart': {
          const y = heightAt(ev.x, ev.z) + 0.35;
          this.spawnRing(ev.x, y, ev.z, 0xf4ce78, 3.0, 0.3, 0.68);
          break;
        }
        case 'killerFire': {
          const y = heightAt(ev.x, ev.z) + 1.1;
          this.spawnRing(ev.x, y, ev.z, 0x9ceaff, 0.4, 5.6, 0.58);
          shake = Math.max(shake, 0.44);
          fovKick = Math.max(fovKick, 5.0);
          break;
        }
        case 'stoneStart': {
          const y = heightAt(ev.x, ev.z) + 0.8;
          this.spawnRisingMotes(ev.x, y, ev.z, 0x8ef5c8, 18, 1.35);
          break;
        }
        case 'dodge': {
          const y = heightAt(ev.x, ev.z) + 0.25;
          this.spawnRing(ev.x, y, ev.z, 0xd4e2da, 0.25, 1.55, 0.28);
          this.spawnHitBurst(ev.x, y + 0.1, ev.z, 0xc6d4cc, 7);
          fovKick = Math.max(fovKick, 2.6);
          break;
        }
        default:
          break;
      }
    }
    return { shake, hitstop, fovKick };
  }

  /** Iconic translucent pale-ivory spectral White Boar beast-force phantom rising behind the Gu Master. */
  private spawnBoarPhantom(x: number, y: number, z: number): void {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfff0d0,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      wireframe: false,
    });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.75, 14, 10), mat);
    body.scale.set(0.9, 0.95, 1.45);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.85, 8), mat);
    head.rotation.x = Math.PI * 0.5;
    head.position.set(0, 0.08, 1.0);
    grp.add(body, head);
    for (const sx of [-1, 1]) {
      const tusk = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.04, 6, 10, Math.PI * 0.78), mat);
      tusk.position.set(sx * 0.24, -0.02, 1.15);
      tusk.rotation.y = sx * 0.45;
      grp.add(tusk);
    }
    this.group.add(grp);
    this.transients.push({
      obj: grp,
      age: 0,
      life: 0.95,
      update: (t) => {
        const s = 0.7 + t * 0.95;
        grp.scale.setScalar(s);
        grp.position.y = y + t * 1.1;
        mat.opacity = Math.sin(t * Math.PI) * 0.58;
      },
    });
  }

  /** A short, open cutting arc in the incoming blade's plane, never a horizontal shockwave. */
  private spawnMoonArc(x: number, y: number, z: number, dirX: number, dirZ: number, impact: boolean): void {
    const mat = new THREE.MeshBasicMaterial({
      color: impact ? 0xd9e9f2 : 0xaacbdf,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const arc = new THREE.Mesh(new THREE.RingGeometry(0.48, 0.54, 36, 1, -Math.PI * 0.64, Math.PI * 1.28), mat);
    arc.position.set(x, y, z);
    arc.rotation.order = 'YXZ';
    arc.rotation.y = Math.atan2(dirX, dirZ);
    arc.rotation.z = 0.32;
    this.group.add(arc);
    this.transients.push({
      obj: arc,
      age: 0,
      life: impact ? 0.22 : 0.16,
      update: (t) => {
        arc.scale.setScalar((impact ? 0.85 : 0.55) + t * 0.3);
        mat.opacity = 0.65 * (1 - t) * (1 - t);
      },
    });
  }

  /** Tapered straw fibres travel through the target. Mineral glints rebound from the struck side. */
  private spawnImpactFlecks(x: number, y: number, z: number, dx: number, dz: number, color: number, straw: boolean): void {
    const count = straw ? 15 : 8;
    const points = new THREE.BufferAttribute(new Float32Array(count * 9), 3).setUsage(THREE.DynamicDrawUsage);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', points);
    const material = new THREE.MeshBasicMaterial({
      color, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: straw ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    material.forceSinglePass = true;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.rotation.y = Math.atan2(dx, dz);
    mesh.frustumCulled = false;
    const lifetime = straw ? 0.43 : 0.23;
    this.group.add(mesh);
    this.transients.push({
      obj: mesh, age: 0, life: lifetime,
      update: (t) => {
        const elapsed = t * lifetime;
        for (let i = 0; i < count; i++) {
          const angle = i * 2.399963;
          const vx = Math.cos(angle) * (1.1 + (i % 3) * 0.25);
          const vy = 0.48 + Math.sin(angle) * 1.35;
          const vz = 0.6 + (i % 5) * 0.31;
          const px = elapsed * vx, py = elapsed * (vy - 4.9 * elapsed), pz = elapsed * vz;
          const width = (straw ? 0.011 : 0.016) * (1 - t);
          const length = (straw ? 0.06 : 0.037) * (1 - t * 0.6);
          points.setXYZ(3 * i, px + width * vy, py - width * vx, pz);
          points.setXYZ(3 * i + 1, px - width * vy, py + width * vx, pz);
          points.setXYZ(3 * i + 2, px - vx * length, py - (vy - 9.8 * elapsed) * length, pz - vz * length);
        }
        points.needsUpdate = true;
        material.opacity = 1 - t * t;
      },
    });
  }

  /** A brief activation accent. The actual defence state is shown by the character's skin material. */
  private spawnJadeGlints(x: number, y: number, z: number, color: number): void {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    const mats: THREE.SpriteMaterial[] = [];
    for (let i = 0; i < 7; i++) {
      const mat = new THREE.SpriteMaterial({ map: this.glowTex, color, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false });
      const glint = new THREE.Sprite(mat);
      const angle = i * 2.399963;
      glint.position.set(Math.cos(angle) * 0.27, -0.28 + i * 0.11, Math.sin(angle) * 0.20);
      glint.scale.setScalar(0.06 + (i % 3) * 0.012);
      grp.add(glint);
      mats.push(mat);
    }
    this.group.add(grp);
    this.transients.push({
      obj: grp,
      age: 0,
      life: 0.34,
      update: (t) => {
        mats.forEach((mat, i) => {
          const phase = THREE.MathUtils.clamp((t - i * 0.035) / 0.78, 0, 1);
          mat.opacity = Math.sin(phase * Math.PI) * 0.48;
        });
      },
    });
  }

  private spawnSpark(x: number, y: number, z: number, color: number, size: number, life: number): void {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTex,
        color,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sp.position.set(x, y, z);
    sp.scale.setScalar(size);
    this.group.add(sp);
    this.transients.push({
      obj: sp,
      age: 0,
      life,
      update: (t) => {
        sp.material.opacity = (1 - t) * 0.78;
        sp.scale.setScalar(size * (1 - t * 0.5));
      },
    });
  }

  private spawnHitBurst(x: number, y: number, z: number, color: number, count: number): void {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    const vels: THREE.Vector3[] = [];
    const mats: THREE.SpriteMaterial[] = [];
    for (let i = 0; i < count; i++) {
      const m = new THREE.SpriteMaterial({
        map: this.glowTex,
        color,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(m);
      sp.scale.setScalar(0.18 + Math.random() * 0.24);
      grp.add(sp);
      mats.push(m);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.6 + Math.random() * 5.6;
      vels.push(new THREE.Vector3(Math.cos(a) * spd, 1.4 + Math.random() * 3.6, Math.sin(a) * spd));
    }
    this.group.add(grp);
    this.transients.push({
      obj: grp,
      age: 0,
      life: 0.44,
      update: (t, dt) => {
        grp.children.forEach((ch, idx) => {
          const v = vels[idx];
          ch.position.addScaledVector(v, dt);
          v.y -= 9.8 * dt;
          mats[idx].opacity = (1 - t) * 0.96;
        });
      },
    });
  }

  private spawnRing(x: number, y: number, z: number, color: number, r0: number, r1: number, life: number): void {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.76, 1.0, 32), mat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.set(x, y, z);
    ring.scale.setScalar(r0);
    this.group.add(ring);
    this.transients.push({
      obj: ring,
      age: 0,
      life,
      update: (t) => {
        const s = THREE.MathUtils.lerp(r0, r1, 1 - Math.pow(1 - t, 2));
        ring.scale.setScalar(s);
        mat.opacity = (1 - t) * 0.82;
      },
    });
  }

  private spawnRisingMotes(x: number, y: number, z: number, color: number, count: number, life: number): void {
    const grp = new THREE.Group();
    grp.position.set(x, y, z);
    const mats: THREE.SpriteMaterial[] = [];
    const speeds: number[] = [];
    for (let i = 0; i < count; i++) {
      const m = new THREE.SpriteMaterial({
        map: this.glowTex,
        color,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(m);
      const a = (i / count) * Math.PI * 2;
      const r = 0.25 + Math.random() * 0.72;
      sp.position.set(Math.cos(a) * r, Math.random() * 0.4, Math.sin(a) * r);
      sp.scale.setScalar(0.22 + Math.random() * 0.16);
      grp.add(sp);
      mats.push(m);
      speeds.push(1.25 + Math.random() * 1.45);
    }
    this.group.add(grp);
    this.transients.push({
      obj: grp,
      age: 0,
      life,
      update: (t, dt) => {
        grp.rotation.y += dt * 1.6;
        grp.children.forEach((ch, idx) => {
          ch.position.y += speeds[idx] * dt;
          mats[idx].opacity = Math.sin(t * Math.PI) * 0.88;
        });
      },
    });
  }

  private spawnVines(x: number, z: number, radius: number): void {
    const grp = new THREE.Group();
    grp.position.set(x, heightAt(x, z), z);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x36803b,
      emissive: 0x164618,
      emissiveIntensity: 0.48,
      roughness: 0.58,
      transparent: true,
      opacity: 0.95,
    });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 12; k++) {
        const u = k / 12;
        const r = Math.min(1.6, radius * 0.45) * (1 - u * 0.5);
        pts.push(new THREE.Vector3(Math.cos(a + u * 2.4) * r, u * 1.78, Math.sin(a + u * 2.4) * r));
      }
      grp.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.045, 6, false), mat));
    }
    this.group.add(grp);
    this.transients.push({
      obj: grp,
      age: 0,
      life: 2.6,
      update: (t) => {
        const grow = Math.min(1, t * 5);
        grp.scale.set(grow, grow, grow);
        if (t > 0.75) mat.opacity = (1 - (t - 0.75) / 0.25) * 0.95;
      },
    });
  }

  /** Instances own their materials; blade/wake meshes and texture-library maps are shared. */
  private releaseEffect(obj: THREE.Object3D): void {
    this.group.remove(obj);
    const sharedGeometry = [this.bladeGeoNorm, this.bladeGeoEdge, ...this.wakeNorm, ...this.wakeEdge];
    if (this.moonRiftGeometry) sharedGeometry.push(this.moonRiftGeometry);
    const sharedMaterial: THREE.Material[] = [...this.bladeMaterial, ...this.bladeMist];
    if (this.handCutMaterial) sharedMaterial.push(this.handCutMaterial);
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    obj.traverse((node) => {
      if (node instanceof THREE.Mesh && !sharedGeometry.includes(node.geometry)) geometries.add(node.geometry);
      if (node instanceof THREE.Mesh || node instanceof THREE.Sprite) {
        const owned = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of owned) if (!sharedMaterial.includes(mat)) materials.add(mat);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }

  update(dt: number): void {
    for (let i = this.transients.length - 1; i >= 0; i--) {
      const fx = this.transients[i];
      fx.age += dt;
      const t = Math.min(1, fx.age / fx.life);
      fx.update(t, dt);
      if (fx.age >= fx.life) {
        this.releaseEffect(fx.obj);
        this.transients.splice(i, 1);
      }
    }
  }
}
