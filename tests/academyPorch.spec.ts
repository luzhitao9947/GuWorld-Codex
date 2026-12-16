import { describe, expect, it } from 'vitest';
import { Group, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { GameEngine, PLAYER_ID } from '../src/engine/gameEngine';
import { ACADEMY_STAIRS, LANDMARKS, heightAt, walkSurfaceAt } from '../src/engine/terrain';
import { animateLegs, planStep, sole } from '../src/render/legMotion';
import { WorldScene } from '../src/render/worldScene';

// Measured geometry, not the constants being tested: front moulding Z4.745,
// end facings |X|6.40, rear slab Z-4.65. Player clearance is 0.445 metres.
const site = LANDMARKS.academy, yaw = Math.PI * 0.42, y0 = heightAt(site.x, site.z);
const frame = new Matrix4().makeRotationY(yaw).setPosition(site.x, y0, site.z);
const inverse = frame.clone().invert();
const world = (x: number, z: number) => new Vector3(x, 0, z).applyMatrix4(frame);
const local = (p: { x: number; z: number }) => new Vector3(p.x, y0, p.z).applyMatrix4(inverse);
const school = { kind: 'box', cx: site.x, cz: site.z, hx: 5.824, hz: 3.848, rot: yaw,
  deck: { halfWidth: 6.35, halfDepth: 4.65 }, stairRails: true };
function scene(): WorldScene {
  return Object.assign(Object.create(WorldScene.prototype), {
    arch: { colliders: [school], cameraBounds: [] }, camera: new PerspectiveCamera(52, 16 / 9, 0.25, 920),
    camInit: false, camDist: 4.648, camPitch: 0.08, camLookCur: new Vector3(), camPosCur: new Vector3(), shakeAmp: 0,
  });
}
const view = scene();
function move(x: number, z: number, dx: number, dz: number) {
  const a = world(x, z), b = world(x + dx, z + dz);
  return local(view.resolveMove(a.x, a.z, b.x, b.z, 0.50));
}
function gameAt(x: number, z: number) {
  const game = new GameEngine(6027136), p = world(x, z);
  game.newGame({
    seed: 6027136, name: '行者', aptitudeGrade: 'A',
    appearance: {
      robeOuter: '#2b4a5e', robeInner: '#e9e4d6', trim: '#b8a26a', sash: '#1f2a33', hair: '#17171a',
      skin: '#e6cab0', boots: '#1c1a18', hairStyle: 'topknotLong', height: 1.74, build: 1, elderly: false, feminine: false,
    },
  });
  game.combat.place(PLAYER_ID, p.x, p.z);
  game.player.pos = { x: p.x, z: p.z };
  return game;
}

describe('Academy low porch: preserve the ground lanes, not a shortcut onto the deck', () => {
  it('walks the measured approach to both wings, then slides to the outer rail on soil', () => {
    for (const sign of [-1, 1]) {
      let p = new Vector3(sign * 2.6536, 0, 6.9702);
      for (let i = 1; i <= 17; i++) {
        p = move(p.x, p.z, 0, -0.21);
        expect(p.z).toBeCloseTo(Math.max(5.19, 6.9702 - i * 0.21), 8);
      }
      for (let i = 0; i < 7; i++) p = move(p.x, p.z, -sign * 0.21, -0.05);
      expect(p.x * sign).toBeCloseTo(1.535, 8);
      expect(p.z).toBeCloseTo(5.19, 8);
      const stop = world(p.x, p.z);
      expect(walkSurfaceAt(stop.x, stop.z)).toBeCloseTo(y0, 8);
      expect(move(p.x, p.z, 0, 0.69).z).toBeCloseTo(5.88, 8);
    }
    expect(move(0.1, 4.53, 0, -0.3).z).toBeCloseTo(4.348, 8);
  });

  it('resolves the first crossed face at all four diagonal corners without snagging a tangent', () => {
    for (const sign of [-1, 1]) for (const dir of [-1, 1]) {
      const x = sign * 6.845, z = dir > 0 ? 5.19 : -5.095;
      const flank = move(x + sign * 0.3, z + dir * 0.1, -sign * 0.55, -dir * 0.55);
      expect(flank.x).toBeCloseTo(x, 8);
      expect(flank.z).toBeCloseTo(z - dir * 0.45, 8);
      const end = move(x + sign * 0.1, z + dir * 0.3, -sign * 0.55, -dir * 0.55);
      expect(end.x).toBeCloseTo(x - sign * 0.45, 8);
      expect(end.z).toBeCloseTo(z, 8);
      expect(move(x, z, 0, -dir * 0.693).z).toBeCloseTo(z - dir * 0.693, 8);
      expect(move(x, z, -sign * 0.693, 0).x).toBeCloseTo(x - sign * 0.693, 8);
    }
  });

  it('contains actual post-tick dodges at all edges and never lifts the fighter off the ground', () => {
    for (const hz of [10, 30, 60]) for (const [x, z, dx, dz, edge] of [
      [2.65, 5.51, 0, -1, 5.19], [-2.65, 5.51, 0, -1, 5.19], [0, -5.2, 0, 1, -5.095],
      [7.1, 0, -1, 0, 6.845], [-7.1, 0, 1, 0, -6.845],
    ]) {
      const game = gameAt(x, z), f = game.playerFighter!;
      const d = world(x + dx, z + dz).sub(world(x, z));
      expect(game.combat.tryDodge(PLAYER_ID, d.x, d.z)).toBe(true);
      for (let i = 0; i < Math.ceil(0.32 * hz); i++) {
        const a = { x: f.x, z: f.z };
        game.tickRealtime(1 / hz);
        view.containStairDash(game, a.x, a.z);
        expect(game.player.pos).toEqual({ x: f.x, z: f.z });
        expect(walkSurfaceAt(f.x, f.z)).toBeCloseTo(y0, 8);
      }
      expect(dx ? local(f).x : local(f).z).toBeCloseTo(edge, 8);
    }
  });

  it('recovers a V2d exterior dodge saved inside the old solid, including a still active dash', () => {
    for (const hz of [10, 60]) for (const active of [true, false]) for (const [x, z, dx, dz, edge] of [
      [2.65, 4.348, 0, -1, 5.19], [-2.65, 4.348, 0, -1, 5.19], [0, -4.348, 0, 1, -5.095],
      [6.324, 0, -1, 0, 6.845], [-6.324, 0, 1, 0, -6.845],
    ]) {
      const game = gameAt(x, z), f = game.playerFighter!;
      const d = world(x + dx, z + dz).sub(world(x, z));
      expect(game.combat.tryDodge(PLAYER_ID, d.x, d.z)).toBe(true);
      // V2d skipped the post-tick guard on these lanes.
      for (let i = 0; i < Math.ceil((active ? 0.1 : 0.6) * hz); i++) game.tickRealtime(1 / hz);
      expect(f.state).toBe(active ? 'dodge' : 'idle');
      expect(Math.abs(dx ? local(f).x : local(f).z)).toBeLessThan(dx ? 5.824 : 3.848);
      const before = { ...f };
      view.reconcileStairRestore(game);
      const p = { ...game.player.pos };
      expect(dx ? local(p).x : local(p).z).toBeCloseTo(edge, 8);
      expect(f).toEqual({ ...before, ...p });
      view.reconcileStairRestore(game);
      expect(game.player.pos).toEqual(p);
      for (let i = 0; i < Math.ceil(0.4 * hz); i++) {
        const a = { x: f.x, z: f.z };
        game.tickRealtime(1 / hz);
        view.containStairDash(game, a.x, a.z);
        expect(dx ? local(f).x : local(f).z).toBeCloseTo(edge, 8);
      }
    }
  });

  it('never guesses a way out for an unrelated, impossible, reversed or central interior record', () => {
    const d = world(0, -1).sub(world(0, 0)).multiplyScalar(10.5);
    const dash = { dashX: d.x, dashZ: d.z, dashDur: 0.32, dashTimer: 0 };
    const at = world(2.65, 3.16);
    for (const record of [undefined, { ...dash, dashDur: 0.16 }, { ...dash, dashTimer: 0.31 },
      { ...dash, dashX: -d.x, dashZ: -d.z }, { ...dash, dashX: NaN }, { ...dash, dashZ: 1e6 }]) {
      expect(ACADEMY_STAIRS.restorePorchOrigin(at, 0.5, record)).toBeUndefined();
    }
    expect(ACADEMY_STAIRS.restorePorchOrigin(world(0, 3.16), 0.5, dash)).toBeUndefined();
    expect(ACADEMY_STAIRS.restorePorchOrigin(world(2.65, 0), 0.5, dash)).toBeUndefined();
  });

  it('repairs legacy rail then porch before the first W, without rewriting a legal or unrelated position', () => {
    for (const sign of [-1, 1]) for (const [x, z, safeX, safeZ] of [
      [1.1, 4.348, 1.535, 5.19], [1.535, 4.348, 1.535, 5.19], [2.65175, 4.348, 2.65175, 5.19],
      [6.324, 3, 6.845, 3], [3.2, -4.348, 3.2, -5.095], [0.92, 4.348, 0.645, 4.348],
    ]) {
      const game = gameAt(sign * x, z), f = game.playerFighter!, before = { ...f };
      view.reconcileStairRestore(game);
      const p = { ...game.player.pos };
      expect(local(p).x).toBeCloseTo(sign * safeX, 8);
      expect(local(p).z).toBeCloseTo(safeZ, 8);
      expect(f).toEqual({ ...before, ...p });
      view.reconcileStairRestore(game);
      expect(game.player.pos).toEqual(p);
      expect(view.resolveMove(p.x, p.z, p.x, p.z, 0.5)).toEqual(p);
    }
    for (const [x, z] of [[0, 0], [0, 4.348], [2.65, 5.19], [-6.845, 0], [0, -5.095], [12, 5]]) {
      const game = gameAt(x, z), before = { ...game.player.pos };
      view.reconcileStairRestore(game);
      expect(game.player.pos).toEqual(before);
    }
  });
});

describe('Academy ground-side presentation', () => {
  it('keeps a damped orbit out of the low trim and clear of the crown on a fast turn', () => {
    const game = gameAt(2.65, 5.19);
    for (const hz of [30, 60]) for (const [x, z] of [[1.535, 5.19], [-2.65, 5.19], [6.845, 0], [0, -5.095]]) {
      const app = scene(), camera = app.camera, p = world(x, z);
      const crown = p.clone().setY(y0 + 1.85);
      let minDepth = Infinity, intrusion = -Infinity, travel = 0;
      for (let i = 0; i < 3 * hz; i++) {
        const prev = camera.position.clone();
        app.camYaw = yaw + (i <= 2 * hz ? i * Math.PI / hz : Math.PI);
        app['updateCamera'](game, 1 / hz, p.x, p.y, p.z, null);
        if (i > 0 && i <= 2 * hz) travel = Math.max(travel, camera.position.distanceTo(prev) * hz);
        const eye = local(camera.position);
        intrusion = Math.max(intrusion, Math.min(6.4 - Math.abs(eye.x), 4.745 - eye.z, eye.z + 4.65));
        const dir = camera.getWorldDirection(new Vector3());
        minDepth = Math.min(minDepth, dir.dot(crown.clone().sub(camera.position)));
      }
      expect(intrusion).toBeLessThan(-0.09);
      expect(minDepth).toBeGreaterThan(0.30);
      expect(travel).toBeLessThan(15);
    }
  });

  it('supports the heel and toe through the lower stone corner, without snapping to a high tread', () => {
    const root = new Group(), pelvis = new Group(), point = new Vector3();
    root.add(pelvis);
    const legs = [-1, 1].map(sign => {
      const hip = new Group(), knee = new Group(), ankle = new Group();
      pelvis.add(hip); hip.add(knee); knee.add(ankle);
      hip.position.set(sign * 0.095, -0.04, 0);
      knee.position.y = -0.44; ankle.position.y = -0.40;
      return { hip, knee, ankle };
    });
    let worst = Infinity, raised = 0, peak = 0;
    for (const [x, z] of [[1.338368, 7.119632], [-1.535, 6.51], [1.535, 5.19]]) {
      root.position.copy(world(x, z));
      for (let j = 0; j < 24; j++) for (let i = 0; i < 32; i++) {
        root.rotation.y = yaw + j * Math.PI / 12;
        pelvis.position.y = 0.89;
        const steps = [0, 0.5].map(offset => planStep(offset + i / 32, 3.23, 1, 1, 1));
        const old = steps.map(step => step.y);
        const flight = ACADEMY_STAIRS.nearFlight(root.position.x, root.position.z) ? ACADEMY_STAIRS : undefined;
        animateLegs(root, pelvis, legs, steps, walkSurfaceAt, flight);
        for (const [k, { ankle }] of legs.entries()) {
          if (steps[k].y > old[k] + 0.001) raised++;
          peak = Math.max(peak, steps[k].y - old[k]);
          ankle.updateWorldMatrix(true, false);
          for (const dx of [-0.048, 0.048]) for (const end of [sole.heel, 0, sole.toe]) {
            point.set(dx, -sole.depth, end).applyMatrix4(ankle.matrixWorld);
            worst = Math.min(worst, point.y - walkSurfaceAt(point.x, point.z));
          }
        }
      }
    }
    expect(raised).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(0.08001);
    expect(worst).toBeGreaterThan(-0.0001);
  });
});
