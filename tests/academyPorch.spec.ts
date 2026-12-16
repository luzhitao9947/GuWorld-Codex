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

describe('Academy live follow camera', () => {
  const game = gameAt(2.65, 6.97);
  const reverse = 1.32 + 571 * 0.0055; // RMB, not an exact axis
  function tick(app: WorldScene, x: number, z: number, dt = 1 / 60) {
    const p = world(x, z);
    app['updateCamera'](game, dt, p.x, walkSurfaceAt(p.x, p.z), p.z, null);
    app.camera.updateMatrixWorld();
    return app.camera.position.clone().applyMatrix4(inverse);
  }

  it('releases and recovers the arm on both lanes without a second jump beyond the old Z9.745 cutoff', () => {
    for (const x of [-2.65, 2.65]) for (const [pitch, arm] of [
      [0.08, 4.648], [0.2815, 4.648], [0.341, 6.2], [0.88, 6.2], [1.0025, 6.2], [0.34, 15],
    ]) {
      const app = scene();
      app.camYaw = reverse; app.camPitch = pitch; app.camDist = arm;
      let previous = tick(app, x, 6.97), peak = 0;
      for (let i = 1; i <= 218; i++) {
        const z = 6.97 + (109 - Math.abs(i - 109)) * 0.07;
        const eye = tick(app, x, z);
        peak = Math.max(peak, previous.distanceTo(eye));
        if (i === 109 && arm < 10) {
          // A permanently short camera is not a valid way to smooth a release.
          expect(eye.distanceTo(new Vector3(x, 1.58, z))).toBeGreaterThan(arm - 0.4);
        }
        previous = eye;
      }
      expect(peak).toBeLessThan(0.13);
    }
  });

  it('keeps a high reverse on the street side of the tile edge, without changing the lens or hiding the player', () => {
    for (const [x, z, arm] of [[2.65, 7.39, 4.648], [-2.65, 7.36, 6.2]]) {
      const app = scene();
      app.camYaw = reverse; app.camPitch = 1.0025; app.camDist = arm;
      let eye = tick(app, x, z);
      for (let j = 0; j < 12; j++) eye = tick(app, x, z, 0.1);
      // Independently measured +Z outside edge of the roof tiles.
      expect(eye.z).toBeGreaterThan(5.44);
      expect(eye.distanceTo(new Vector3(x, 1.58, z))).toBeGreaterThan(2.6);
      expect([app.camera.fov, app.camera.near]).toEqual([52, 0.25]);
      for (const h of [0.10, 0.84, 1.72]) {
        const q = world(x, z).setY(y0 + h).project(app.camera);
        expect(Math.max(Math.abs(q.x), Math.abs(q.y), Math.abs(q.z))).toBeLessThan(1);
      }
    }
  });

  it('retains a full view under the eaves when the steep camera follows a player up and back down', () => {
    for (const hz of [20, 60]) for (const arm of [6.2, 12.5]) {
      const app = scene();
      app.camYaw = 1.32; app.camPitch = 1.12; app.camDist = arm;
      let previous = tick(app, 0.13349, 6.971525), speed = 0, minimum = arm, extent = 0;
      const end = Math.ceil(hz * 0.8);
      for (let i = 1; i <= end * 2; i++) {
        const travel = Math.min(i, end * 2 - i) * 4.2 / hz;
        const z = Math.max(4.348, 6.971525 - travel), x = 0.13349 - travel * Math.sin(1.32 - yaw);
        const p = world(x, z), ground = walkSurfaceAt(p.x, p.z);
        const eye = tick(app, x, z, 1 / hz);
        speed = Math.max(speed, previous.distanceTo(eye) * hz);
        minimum = Math.min(minimum, eye.distanceTo(new Vector3(x, ground - y0 + 1.58, z)));
        previous = eye;
        for (const h of [0.1, 1.04, 1.65]) {
          extent = Math.max(extent, Math.abs(p.clone().setY(ground + h).project(app.camera).y));
        }
        if (z < 5.44) {
          // Height where a crown ray reaches the physical outer tile edge.
          const h = ground - y0 + 1.73;
          const crossing = h + (eye.y - h) * (5.44 - z) / (eye.z - z);
          expect(crossing).toBeLessThan(4.66);
        }
      }
      expect([app.camPitch, app.camDist]).toEqual([1.12, arm]);
      expect(speed).toBeLessThan(12);
      expect(minimum).toBeGreaterThan(arm * 0.90);
      expect(extent).toBeLessThan(1);
    }
  });

  it('reserves the actual near rectangle across the first oblique look at the post, sign and rail', () => {
    // Flight and side-lane samples from game input. Limits are the outer
    // faces of the existing meshes, not the camera collision envelopes.
    for (const [x, z, angle, pitch, arm, axis, limit] of [
      [0.13282192, 5.71152564, 3.4155, 0.08, 4.648, 'z', 4.554],
      [0.13282192, 5.71152564, 3.4155, 0.34, 6.2, 'z', 4.554],
      [0.13237581, 4.87152576, 2.893, 0.88, 4.648, 'z', 4.660],
      [0.13237581, 4.87152576, -0.253, 0.88, 4.648, 'z', 4.660],
      [1.535, 5.19, -1.034, 1.12, 4.648, 'x', 1.138],
    ] as const) {
      const app = scene();
      app.camYaw = angle; app.camPitch = pitch; app.camDist = arm;
      tick(app, x, z);
      const corners: Vector3[] = [];
      for (const u of [-1, 1]) for (const v of [-1, 1]) {
        corners.push(new Vector3(u, v, -1).unproject(app.camera).applyMatrix4(inverse));
      }
      // A shallow sightline can pass completely below the framed board.
      const belowSign = limit === 4.660 && corners.every(p => p.y < 3.889);
      expect(belowSign || corners.every(p => p[axis] > limit)).toBe(true);
    }
  });

  it('checks the actual swept chord when opposite tangent rays both miss the school', () => {
    const app = scene();
    app.camDist = 15;
    app.camYaw = yaw + Math.PI - Math.asin(9.55 / 10.8);
    const a = tick(app, 0, 10.8, 0.1);
    app.camYaw += 428 * 0.0055;
    const b = tick(app, 0, 10.8, 0.1);
    // The front-right post occupies X6.006–6.186, Z4.374–4.554.
    expect(a.distanceTo(b)).toBeLessThanOrEqual(2 * Math.PI * 1.5 + 1e-6);
    const post = new Vector3(6.096, 0, 4.464);
    const delta = b.setY(0).sub(a.setY(0));
    const t = post.clone().sub(a).dot(delta) / delta.lengthSq();
    expect(a.addScaledVector(delta, Math.max(0, Math.min(1, t))).distanceTo(post)).toBeGreaterThan(0.13);
  });

  it('clears the rear deck and the inner side of the rail on long-arm turns', () => {
    for (const [x, z, angle, arm, dx, dt, count] of [
      [0, 10.8, Math.PI - 143 * 0.0055, 12.5, 286, 1 / 60, 10],
      [-12.0104339226, -4.9748846207, 8.2863821843, 15, -95, 0.1, 7],
    ]) {
      const app = scene();
      app.camDist = arm; app.camYaw = yaw + angle;
      tick(app, x, z, dt);
      app.camYaw += dx * 0.0055;
      let crossed = false;
      for (let i = 0; i < count; i++) {
        tick(app, x, z, dt);
        const corners: Vector3[] = [];
        for (const u of [-1, 1]) for (const v of [-1, 1]) {
          corners.push(new Vector3(u, v, -1).unproject(app.camera).applyMatrix4(inverse));
        }
        const lo = Math.min(...corners.map(p => p.x)), hi = Math.max(...corners.map(p => p.x));
        if (z < 0) {
          if (hi < -6.35 || lo > 6.35) continue;
          if (corners.some(p => p.y < 1.63 && p.z > -5)) crossed = true;
          for (const p of corners) expect(p.z).toBeLessThan(-4.65);
        } else if (lo <= 1.143 && hi >= 1.037) {
          // This is the right rail, not the infinite plane through it.
          crossed = true;
          for (const p of corners) expect(p.y + (p.z - 6.5) * 1.55 / 1.85).toBeGreaterThan(0.91);
        }
      }
      expect(crossed).toBe(true);
    }
  });

  // Exact deck footprints of the three neighbouring houses in this seed.
  function adjacentLane() {
    const app = scene();
    Object.assign(app, { arch: { colliders: [school,
      { kind: 'box', cx: -36, cz: -56, hx: 4.472, hz: 3.64, rot: 0.25, deck: { halfWidth: 5.05, halfDepth: 4.45 } },
      { kind: 'box', cx: -38, cz: -16, hx: 3.952, hz: 2.808, rot: 0.75, deck: { halfWidth: 4.55, halfDepth: 3.65 } },
      { kind: 'box', cx: -46, cz: -54, hx: 4.16, hz: 2.912, rot: 0.55, deck: { halfWidth: 4.75, halfDepth: 3.75 } },
    ], cameraBounds: [] } });
    return app;
  }

  it('does not throttle the original wall response when the whole turn misses the academy', () => {
    const app = adjacentLane();
    app.camDist = 15; app.camYaw = yaw + Math.PI / 2 + 7 * Math.PI / 6;
    // Both lines of sight and their chord stay >10 m from the academy.
    const x = 21.59495269476465, z = -2.3610299869983677;
    tick(app, x, z);
    app.camYaw += 95 * 0.0055;
    const eye = tick(app, x, z);
    // Measured S03 eye after the neighbouring house clips the boom.
    expect(eye.distanceTo(new Vector3(18.8630855732, 1.8383947847, -0.6900754936))).toBeLessThan(1e-6);
  });

  it('does not compound the adjoining house floor when a long turn reaches the academy', () => {
    const app = adjacentLane();
    // Reachable by Shift+W to Z−45, A to X−40.77227, W to Z−51.46591.
    // The first probe at the neighbouring house just clears the corner.
    app.camDist = 15; app.camPitch = 0.34; app.camYaw = 110 * 0.0055;
    let last = tick(app, 17, 0, 0.05);
    for (let i = 1; i < 40; i++) last = tick(app, 17, 0, 0.05);
    app.camYaw -= 95 * 0.0055;
    const steps = [];
    for (let i = 0; i < 60; i++) {
      const eye = tick(app, 17, 0);
      steps.push(last.distanceTo(eye));
      last = eye;
    }
    expect(steps[0]).toBeCloseTo(1.33310687, 5);
    expect(steps[1]).toBeCloseTo(1.09145559, 5);
    expect(Math.max(...steps)).toBeLessThan(1.34);
  });

  it('gives the arm back gradually without steering a neighbour through the school', () => {
    for (const [x, z, yawPixels, delta, pitch] of [
      [13.329776402789, 3.571702822415, -3, 95, 0.08],
      [-5.8, 10.045894683899, -300, 95, 0.34],
      [-5.8, 10.045894683899, -205, -95, 0.88],
      [16.420739046914, 4.399923766743, -33, 95, 0.34],
      [-16.420739046914, 4.399923766743, 513, -95, 0.34],
    ]) for (const subdivisions of [1, 19]) {
      const app = adjacentLane();
      app.camDist = 15; app.camPitch = pitch; app.camYaw = yawPixels * 0.0055;
      let last = tick(app, x, z), peak = 0;
      for (let i = 1; i <= subdivisions + 25; i++) {
        app.camYaw = (yawPixels + Math.round(delta * Math.min(1, i / subdivisions))) * 0.0055;
        const eye = tick(app, x, z);
        peak = Math.max(peak, eye.distanceTo(last));
        last = eye;
      }
      expect(peak).toBeLessThan(1.5);
      expect([app.camDist, app.camPitch]).toEqual([15, pitch]);
    }
  });

  it('keeps the original high orbit when both ends clear the sloping roof plane', () => {
    const app = adjacentLane();
    const x = -5.8, z = 10.045894683899, p = world(x, z);
    const y = walkSurfaceAt(p.x, p.z) + 1.58;
    app.camDist = 15; app.camPitch = 0.88; app.camYaw = -205 * 0.0055;
    const free = () => new Vector3(
      p.x + 15 * Math.cos(0.88) * Math.sin(app.camYaw),
      y + 15 * Math.sin(0.88),
      p.z + 15 * Math.cos(0.88) * Math.cos(app.camYaw),
    ).applyMatrix4(inverse);
    const last = free();
    for (let i = 0; i <= 60; i++) {
      app.camYaw = (-205 + Math.round(-95 * Math.min(1, i / 18))) * 0.0055;
      const eye = tick(app, x, z);
      last.lerp(free(), 1 - Math.exp(-12 / 60));
      expect(eye.distanceTo(last)).toBeLessThan(1e-5);
    }
  });

  it('sweeps the damped arm as well as its endpoints on an oblique 428 px reversal', () => {
    const app = adjacentLane();
    const x = 4.30518861410726, z = 10.393644740751975;
    app.camDist = 15; app.camPitch = 0.34; app.camYaw = yaw + 2.357291735288517;
    let last = tick(app, x, z);
    app.camYaw += 428 * 0.0055;
    for (let k = 0; k < 7; k++) {
      const eye = tick(app, x, z);
      expect(eye.distanceTo(last)).toBeLessThan(1.58);
      last = eye;
    }
  });
});
