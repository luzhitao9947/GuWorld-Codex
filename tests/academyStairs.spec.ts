import { describe, expect, it } from 'vitest';
import { Group, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { ACADEMY } from '../src/render/academy';
import { GameEngine, PLAYER_ID } from '../src/engine/gameEngine';
import { ACADEMY_STAIRS, LANDMARKS, heightAt, walkSurfaceAt } from '../src/engine/terrain';
import { NPC_DEFS, homeOf } from '../src/data/npcs';
import { WorldScene } from '../src/render/worldScene';
import { animateLegs, planStep, sole } from '../src/render/legMotion';

// Oracle: the seven S01 horizontal board faces measured in the actual merged
// geometry. Do not derive expected rises or footprints from the query under test.
const site = LANDMARKS.academy;
const base = heightAt(site.x, site.z);
const matrix = new Matrix4().makeRotationY(ACADEMY.rotation).setPosition(site.x, 0, site.z);
const inverse = matrix.clone().invert();
const world = (x: number, z: number) => new Vector3(x, 0, z).applyMatrix4(matrix);
const at = (x: number, z: number) => {
  const p = world(x, z);
  return walkSurfaceAt(p.x, p.z) - base;
};
const run = 1.85 / 7, rise = 1.55 / 7;
const school = { kind: 'box', cx: site.x, cz: site.z, hx: 5.824, hz: 3.848,
  deck: { halfWidth: 6.35, halfDepth: 4.65 }, rot: ACADEMY.rotation, stairRails: true };
const scene: WorldScene = Object.create(WorldScene.prototype);
Object.defineProperty(scene, 'arch', { value: { colliders: [school], cameraBounds: [] } });
function move(x: number, z: number, dx: number, dz: number) {
  const p = world(x, z), q = world(x + dx, z + dz);
  const r = scene.resolveMove(p.x, p.z, q.x, q.z, 0.50);
  return new Vector3(r.x, 0, r.z).applyMatrix4(inverse);
}

describe('Gu Yue academy: original exterior stair', () => {
  it('selects the exposed higher board over the entire 50 mm overlap, in either direction', () => {
    for (let i = 0; i < 7; i++) {
      const edge = 6.525 - i * run, height = 0.08 + (i + 1) * rise;
      for (const x of [-1.119, -0.7, 0, 0.7, 1.119]) {
        expect(at(x, edge - run / 2)).toBeCloseTo(height, 7);
        for (const dz of [-0.049, -0.001, 0, 0.001, 0, -0.001, -0.049]) {
          expect(at(x, edge + dz)).toBeCloseTo(dz > 0 ? height - rise : height, 7);
        }
      }
      for (const x of [-1.121, 1.121]) {
        const z = edge - run / 2;
        expect(at(x, z)).toBeCloseTo(z >= 6.305 ? 0.08 : 0, 7);
      }
    }
  });

  it('ends at the existing wall and stone edges, not at the camera overhang or interior', () => {
    for (const x of [-1.329, 0, 1.329]) {
      expect(at(x, 6.914)).toBeCloseTo(0.08, 7);
      expect(at(x, 6.916)).toBeCloseTo(0, 7);
    }
    for (const x of [-1.331, 1.331]) expect(at(x, 6.61)).toBeCloseTo(0, 7);
    for (const z of [4.65, 4.62, 4.348]) expect(at(0, z)).toBeCloseTo(1.63, 7);
    for (const z of [3.847, 3.7, 0, -4.65]) expect(at(0, z)).toBeCloseTo(0, 7);
    for (const npc of NPC_DEFS.filter(n => n.homeLandmark === 'academy')) {
      const p = homeOf(npc);
      expect(walkSurfaceAt(p.x, p.z)).toBe(heightAt(p.x, p.z));
    }
  });

  it('walks to the closed wall and back, sliding along rather than teleporting across either rail', () => {
    for (const sign of [-1, 1]) {
      let p = new Vector3(0, 0, 7.1);
      const levels = new Set<string>();
      for (let i = 0; i < 30; i++) {
        p = move(p.x, p.z, sign * 0.035, -0.11);
        levels.add(at(p.x, p.z).toFixed(5));
      }
      expect(levels.size).toBe(9); // earth, stone and seven boards
      expect(p.z).toBeCloseTo(4.348, 8);
      expect(p.x * sign).toBeCloseTo(0.645, 8);
      expect(at(p.x, p.z)).toBeCloseTo(1.63, 7);
      for (let i = 0; i < 22; i++) p = move(p.x, p.z, 0, 0.13);
      expect(p.z).toBeCloseTo(7.208, 8);
      for (const z of [4.35, 4.75, 5.35, 6.2, 6.51]) {
        expect(move(0.6 * sign, z, 0.32 * sign, 0).x * sign).toBeCloseTo(0.645, 8);
        expect(move(1.6 * sign, z, -0.32 * sign, 0).x * sign).toBeCloseTo(1.535, 8);
        expect(move(0, z, 2 * sign, 0).x * sign).toBeCloseTo(0.645, 8);
      }
    }
  });

  it('preserves S01 transverse foot traffic, both ground lanes and other houses', () => {
    for (const sign of [-1, 1]) {
      let p = new Vector3(0.134, 0, 6.9715);
      for (let i = 0; i < 12; i++) p = move(p.x, p.z, sign * 0.28, 0);
      expect(p.x).toBeCloseTo(0.134 + sign * 3.36, 8);
      expect(p.z).toBeCloseTo(6.9715, 8);
      for (const dz of [-0.1, 0.1]) for (let j = 0; j < 16; j++) {
        const prev = p; p = move(p.x, p.z, 0, dz);
        expect(p.z - prev.z).toBeCloseTo(dz, 8);
        expect(at(p.x, p.z)).toBeCloseTo(0, 7);
      }
    }
    for (const id of ['shop', 'dormitory', 'wineShop', 'guChamber']) {
      const p = LANDMARKS[id];
      for (let k = 0; k < 24; k++) {
        const x = p.x + 6 * Math.cos(k), z = p.z + 6 * Math.sin(k);
        expect(walkSurfaceAt(x, z)).toBe(heightAt(x, z));
      }
    }
  });
});

describe('Stair foot contact on the existing near rig', () => {
  it('supports heel and toe through both directions, a turn, and an idle stop', () => {
    const root = new Group(), pelvis = new Group();
    root.add(pelvis);
    const legs = [-1, 1].map(side => {
      const hip = new Group(), knee = new Group(), ankle = new Group();
      pelvis.add(hip); hip.add(knee); knee.add(ankle);
      hip.position.set(side * 0.095, -0.04, 0);
      knee.position.y = -0.44; ankle.position.y = -0.40;
      return { hip, knee, ankle };
    });
    const p = new Vector3();
    let minimum = Infinity, idleGap = -Infinity;
    for (const yaw of [0, Math.PI, Math.PI - 0.23, Math.PI / 2, 1.7 * Math.PI]) {
      root.rotation.y = ACADEMY.rotation + yaw;
      for (const scale of [0.92, 1, 1.11]) for (const gait of [0, 1]) {
        root.scale.set(scale, scale, scale);
        pelvis.position.y = 0.92;
        for (let j = 0; j <= 108; j++) {
          const z = Math.cos(yaw) > 0 ? 4.348 + j * 0.026 : 7.156 - j * 0.026;
          const q = world(0.134, z);
          root.position.set(q.x, walkSurfaceAt(q.x, q.z), q.z);
          pelvis.position.y += (0.88 - pelvis.position.y) * 0.30;
          pelvis.rotation.set(0.05, 0.07 * Math.cos(j * 0.22), 0.02 * Math.sin(j * 0.2));
          const steps = [0.125, 0.625].map(phase => planStep(phase + j / 54, 2.44 * scale, gait, 0, scale));
          animateLegs(root, pelvis, legs, steps, walkSurfaceAt,
            ACADEMY_STAIRS.nearFlight(q.x, q.z) ? ACADEMY_STAIRS : undefined);
          for (const { ankle } of legs) {
            ankle.updateWorldMatrix(true, false);
            let lowest = Infinity;
            for (const x of [-0.048, 0.048]) for (const end of [sole.heel, 0, sole.toe]) {
              p.set(x, -sole.depth, end).applyMatrix4(ankle.matrixWorld);
              lowest = Math.min(lowest, p.y - walkSurfaceAt(p.x, p.z));
            }
            minimum = Math.min(minimum, lowest);
            if (!gait) idleGap = Math.max(idleGap, lowest);
          }
        }
      }
    }
    expect(minimum).toBeGreaterThan(-0.001);
    expect(idleGap).toBeLessThan(0.001);
  });
});

describe('Academy camera at the existing door', () => {
  it('keeps the orbit outside the closed wall throughout the turn, not only at the top', () => {
    let minimum = Infinity;
    for (const x of [-0.63, 0.13, 0.63]) for (const z of [4.348, 4.72, 4.98, 5.05, 5.5, 6.1, 6.55]) {
      const pivot = world(x, z).setY(base + at(x, z) + 1.58);
      for (const dist of [3.6, 4.65, 8.2, 15]) for (let i = 0; i < 72; i++) {
        const yaw = i * Math.PI / 36, pitch = 0.2815;
        const desired = world(x + dist * Math.cos(pitch) * Math.sin(yaw), z + dist * Math.cos(pitch) * Math.cos(yaw))
          .setY(pivot.y + dist * Math.sin(pitch));
        const eye = scene['clipCamera'](pivot, desired);
        minimum = Math.min(minimum, eye.clone().applyMatrix4(inverse).z);
        if (!i) expect(eye.distanceTo(desired)).toBeLessThan(1e-7);
      }
    }
    expect(minimum).toBeGreaterThan(4.039);
  });

  it('stops before the pendant shades at their measured side-on obstruction', () => {
    for (const x of [-0.63, 0.134, 0.63]) {
      const pivot = world(x, 4.96).setY(base + at(x, 4.96) + 1.58);
      const yawSign = Math.sign(x), pitch = x === 0.134 ? 0.2815 : 0.4;
      const eye = world(x + yawSign * Math.cos(pitch) * 4.65, 4.96).setY(pivot.y + 4.65 * Math.sin(pitch));
      const clipped = scene['clipCamera'](pivot, eye).applyMatrix4(inverse);
      expect(clipped.x * yawSign).toBeCloseTo(3.692, 7);
      expect(clipped.z).toBeCloseTo(4.96, 7);
    }
  });

  it('retains the side-lane and elevated camera exemption away from the stair', () => {
    for (const x of [-3.1, 3.1]) {
      const pivot = world(x, 4.75).setY(base + 1.58), end = world(x, 2).setY(base + 1.8);
      expect(scene['clipCamera'](pivot, end).distanceTo(end)).toBeLessThan(1e-7);
    }
    const far = world(0, 2).setY(60);
    expect(scene['clipCamera'](world(0, 4.5).setY(60), far).distanceTo(far)).toBeLessThan(1e-7);
  });
});

function setupGame() {
  const engine = new GameEngine(6027136);
  engine.newGame({
    seed: 6027136, name: '访客', aptitudeGrade: 'A',
    appearance: {
      robeOuter: '#2b4a5e', robeInner: '#e9e4d6', trim: '#b8a26a', sash: '#1f2a33',
      hair: '#17171a', skin: '#e6cab0', boots: '#1c1a18', hairStyle: 'topknotLong',
      height: 1.74, build: 1, elderly: false, feminine: false,
    },
  });
  return engine;
}

describe('Academy entrance in motion', () => {
  it('contains the post-tick player dodge at the closed door and both rails, never the ground lanes or descent', () => {
    for (const hz of [30, 60]) for (const side of [-1, 1]) {
      function dash(x: number, z: number, dx: number, dz: number, free = false) {
        const game = setupGame(), f = game.playerFighter!;
        const p = world(x, z), dir = world(x + dx, z + dz).sub(p);
        game.combat.place(PLAYER_ID, p.x, p.z);
        game.player.pos = { x: p.x, z: p.z };
        expect(game.combat.tryDodge(PLAYER_ID, dir.x, dir.z)).toBe(true);
        const start = walkSurfaceAt(p.x, p.z);
        for (let i = 0; i < Math.ceil(0.32 * hz); i++) {
          expect(game.combat.move(PLAYER_ID, dir.x, dir.z, 1 / hz)).toBe(false);
          const fromX = f.x, fromZ = f.z, dashing = f.dashTimer > 0;
          game.tickRealtime(1 / hz);
          const raw = [f.x, f.z];
          if (dashing) scene.containStairDash(game, fromX, fromZ);
          expect([f.x, f.z]).toEqual([game.player.pos.x, game.player.pos.z]);
          if (free) expect([f.x, f.z]).toEqual(raw);
          else expect(walkSurfaceAt(f.x, f.z)).toBeCloseTo(start, 8);
        }
        return new Vector3(f.x, 0, f.z).applyMatrix4(inverse);
      }
      expect(dash(0.13 * side, 4.348, 0, -1).z).toBeCloseTo(4.348, 7);
      expect(side * dash(0.13 * side, 4.5, side, 0).x).toBeCloseTo(0.645, 7);
      expect(side * dash(1.535 * side, 4.45, -side, 0).x).toBeCloseTo(1.535, 7);
      expect(dash(0.13 * side, 4.348, 0, 1, true).z).toBeGreaterThan(5.8);
      expect(dash(0, 6.9715, side, 0, true).x * side).toBeGreaterThan(1.5);
      expect(dash(side * 2.3, 6.85, 0, -1, true).z).toBeLessThan(5.35);
    }
  });

  it('keeps the damped eye clear in a continuous orbit, fast reversal and both crossings of the overhang', () => {
    const game = setupGame();
    for (const hz of [30, 60]) {
      const camera = new PerspectiveCamera(52, 16 / 9, 0.25, 920);
      const view: WorldScene = Object.assign(Object.create(WorldScene.prototype), {
        camera, arch: { colliders: [school], cameraBounds: [] }, camInit: false, titleFocus: null,
        camDist: 4.648, camPitch: 0.2815, camLookCur: new Vector3(), camPosCur: new Vector3(), shakeAmp: 0,
      });
      let nearest = Infinity, minZ = Infinity, orbitStep = 0, travelStep = 0;
      function tick(yaw: number, x = -0.335, z = 4.348) {
        const p = world(x, z), last = camera.position.clone();
        p.y = walkSurfaceAt(p.x, p.z);
        view.camYaw = ACADEMY.rotation + yaw;
        view['updateCamera'](game, 1 / hz, p.x, p.y, p.z, null);
        minZ = Math.min(minZ, camera.position.clone().applyMatrix4(inverse).z);
        p.y += 1.73; // projection of a crown-height point, not a skinned mesh
        nearest = Math.min(nearest, camera.getWorldDirection(new Vector3()).dot(p.sub(camera.position)));
        return last.distanceTo(camera.position);
      }
      const angle = Math.PI + 0.16;
      tick(angle);
      for (let i = 1; i <= 2 * hz; i++) orbitStep = Math.max(orbitStep, tick(angle + i * Math.PI / hz));
      for (let i = 0; i < hz / 2; i++) tick(angle);
      const n = Math.round(hz * 0.3);
      for (let i = 1; i <= 2 * n; i++) {
        const t = Math.min(i, 2 * n - i) * 4.2 / hz;
        travelStep = Math.max(travelStep, tick(angle, -0.335 + Math.sin(0.16) * t, 4.348 + Math.cos(0.16) * t));
      }
      view.camPitch = 0.08;
      for (const yaw of [0, Math.PI]) for (let i = 0; i < hz / 2; i++) tick(yaw);
      expect(minZ).toBeGreaterThan(4.039);
      expect(nearest).toBeGreaterThan(0.30);
      expect(orbitStep * hz).toBeLessThan(15);
      expect(travelStep * hz).toBeLessThan(9);
    }
  });
});

describe('Legacy academy rail saves', () => {
  function recovered(x: number, z: number) {
    const p = world(x, z);
    const q = ACADEMY_STAIRS.restoreRailOrigin(p.x, p.z, 0.5);
    if (!q) return;
    expect(scene.resolveMove(q.x, q.z, q.x, q.z, 0.5)).toEqual(q);
    expect(ACADEMY_STAIRS.restoreRailOrigin(q.x, q.z, 0.5)).toBeUndefined();
    return new Vector3(q.x, 0, q.z).applyMatrix4(inverse);
  }

  it('moves only old obstructed starts to the closest legal edge, choosing soil on ties', () => {
    for (const sign of [-1, 1]) {
      for (const [x, z, toX, toZ] of [
        [0.92, 4.348, 0.645, 4.348], [1.09, 4.348, 1.535, 4.348], [1.10, 4.348, 1.535, 4.348],
        [1.30, 6.33, 1.535, 6.33], [1.09, 6.5, 1.09, 6.945], [0.95, 6.91, 0.95, 6.945],
        [0.64500001, 5, 0.645, 5], [1.53499999, 5, 1.535, 5], [1.10, 6.94499999, 1.10, 6.945],
      ]) {
        const q = recovered(sign * x, z)!;
        expect(q.x).toBeCloseTo(sign * toX, 8);
        expect(q.z).toBeCloseTo(toZ, 8);
      }
      for (const [x, z] of [
        [0, 4.348], [0.645, 5.4], [1.535, 6.4], [1.09, 6.945], [1.09, 6.9715],
        [3.226, 4.348], [1.10, 4.34799], [1.10, -4.348], [1.10, 0],
      ]) expect(recovered(sign * x, z)).toBeUndefined();
    }
  });

  it('reconciles the live player and body once without changing a dodge or desynchronized records', () => {
    const game = setupGame(), f = game.playerFighter!;
    const p = world(1.10, 4.348);
    game.combat.place(PLAYER_ID, p.x, p.z);
    game.player.pos = { x: p.x, z: p.z };
    expect(game.combat.tryDodge(PLAYER_ID, 0, 1)).toBe(true);
    const before = { ...f };
    scene.reconcileStairRestore(game);
    const safe = { ...game.player.pos };
    expect(new Vector3(safe.x, 0, safe.z).applyMatrix4(inverse).x).toBeCloseTo(1.535, 8);
    expect(f).toEqual({ ...before, ...safe });
    scene.reconcileStairRestore(game);
    expect(game.player.pos).toEqual(safe);

    game.player.pos = { x: p.x, z: p.z };
    scene.reconcileStairRestore(game);
    expect(game.player.pos).toEqual({ x: p.x, z: p.z });
    expect(f).toEqual({ ...before, ...safe });
    f.x = p.x; f.z = p.z; f.alive = false;
    scene.reconcileStairRestore(game);
    expect(game.player.pos).toEqual({ x: p.x, z: p.z });
    expect([f.x, f.z]).toEqual([p.x, p.z]);
  });
});
