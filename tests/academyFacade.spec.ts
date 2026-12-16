import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/rng';
import { academyPaper, shelterLight } from '../src/render/academyEntry';
import { inscribedBoard, limeBayGLSL } from '../src/render/academyFacade';
import type { TextureLibrary } from '../src/render/textures';

// Record actual draw commands without pretending that Node has a GPU or CJK fonts.
function recorder() {
  const letters: string[] = [], cuts: number[][][] = Array.from({ length: 6 }, () => []);
  const strokes = new Set<number>(), maps: [string, number, number][] = [];
  let cell = 0;
  const noop = () => {};
  const gradient = () => ({ addColorStop: noop });
  const ctx = {
    save: noop, restore: noop, rect: noop, clip: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, bezierCurveTo: noop, strokeRect: noop,
    createLinearGradient: gradient, createRadialGradient: gradient,
    fillText(text: string) { letters.push(text); },
    translate(x: number) { cell = x / 256; },
    fillRect(...xywh: number[]) { cuts[cell].push(xywh); },
    stroke() { strokes.add(cell); },
  } as unknown as CanvasRenderingContext2D;
  const lib = {
    proceduralSized(key: string, w: number, h: number, paint: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
      maps.push([key, w, h]);
      paint(ctx, w, h);
      return new THREE.Texture();
    },
  } as unknown as TextureLibrary;
  return { lib, letters, cuts, strokes, maps };
}

describe('Gu Yue academy | classroom joinery S06', () => {
  it('keeps one original-size plaque with literal characters on every lettering pass and no emission', () => {
    const r = recorder();
    const board = inscribedBoard(r.lib, '古月学堂');
    expect(r.maps).toEqual([['academy-board:古月学堂', 512, 128]]);
    expect(r.letters.length).toBeGreaterThan(0);
    expect(new Set(r.letters)).toEqual(new Set(['古月学堂']));
    expect(board.transparent).toBe(false);
    expect(board.emissive.getHex()).toBe(0);
    expect(board.emissiveMap).toBeNull();
    expect(board.roughness).toBeGreaterThan(board.metalness);
  });

  it('confines new joinery to four teaching cuts; lamp fibres retain the entire S05 random stream', () => {
    const r = recorder(), paper = academyPaper(r.lib);
    expect(r.maps).toEqual([['academy-paper', 1536, 256]]);
    expect(paper.windowPaper.map).toBe(paper.lanternMat.map);
    expect(paper.windowPaper.map).toBe(paper.windowPaper.emissiveMap);
    expect([...r.strokes]).toEqual([0, 1, 2, 4]);
    const original = new Rng(141210);
    for (let cell = 0; cell < 6; cell++) {
      const rects = Array.from({ length: 3400 }, () =>
        [original.next() * 256, original.next() * 256, original.range(.6, 4.8), original.range(.5, 1.7)]);
      if (cell === 3 || cell === 5) expect(r.cuts[cell].slice(1, 3401)).toEqual(rects);
    }
    for (const t of [0, .262267, 1]) {
      paper.update(t);
      expect(paper.windowPaper.emissiveIntensity).toBeCloseTo(.018 + .64 * t);
      expect(paper.lanternMat.emissiveIntensity).toBeCloseTo(.032 + 1.92 * t);
    }
  });

  it('gives only the wall a separate pre-light treatment and leaves the standard lighting stack intact', () => {
    const compile = (wall: boolean) => {
      const m = new THREE.MeshStandardMaterial();
      shelterLight(m, new THREE.Matrix4(), { value: 0 }, .08, wall);
      const s = {
        uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      } as Parameters<THREE.Material['onBeforeCompile']>[0];
      m.onBeforeCompile(s, {} as THREE.WebGLRenderer);
      return { key: m.customProgramCacheKey(), ...s };
    };
    const common = compile(false), wall = compile(true);
    expect(common.key).not.toEqual(wall.key);
    expect(common.uniforms).toEqual(wall.uniforms);
    expect(common.vertexShader).toEqual(wall.vertexShader);
    expect(common.fragmentShader).not.toContain(limeBayGLSL);
    expect(wall.fragmentShader).toContain(limeBayGLSL);
    expect(wall.fragmentShader.replace(limeBayGLSL, '')).toEqual(common.fragmentShader);
    expect(limeBayGLSL).not.toMatch(/texture\s*\(|sampler|totalEmissiveRadiance|irradiance\s*[+=]|gl_FragColor|discard/);
    expect(wall.fragmentShader.indexOf(limeBayGLSL)).toBeLessThan(wall.fragmentShader.indexOf('#include <lights_fragment_begin>'));
  });
});
