// The existing Gu Yue plaque and paper panels use the same stepped lozenge.
// Paint only at texture creation; no decals, alpha blending, or new light slots.
import * as THREE from 'three';
import { Rng } from '../engine/rng';
import { ACADEMY } from './academy';
import type { TextureLibrary } from './textures';

type Brush = CanvasRenderingContext2D;

function line(c: Brush, ...p: number[]) {
  c.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
}

function lozenge(c: Brush, x: number, y: number, a: number, b: number) {
  line(c, x, y - b, x + a, y, x, y + b, x - a, y);
  c.closePath();
}

function stroke(c: Brush, width: number, colour: string) {
  c.strokeStyle = colour;
  c.lineWidth = width;
  c.stroke();
}

/** Joinery and its contact veil are baked into the same 256 px paper cut.
 * Central bays stay broad enough to read from the training yard. */
export function teachingScreen(c: Brush, cell: number) {
  const top = cell === 1 ? 44 : cell === 2 ? 64 : 52;
  const bottom = 210;
  const wash = c.createLinearGradient(0, 8, 0, 248);
  wash.addColorStop(0, 'rgba(49,27,18,.46)');
  wash.addColorStop(0.31, 'rgba(84,57,33,.025)');
  wash.addColorStop(0.72, 'rgba(74,44,25,0)');
  wash.addColorStop(1, 'rgba(62,36,19,.32)');
  c.fillStyle = wash;
  c.fillRect(0, 0, 256, 256);
  const cut = (width: number) => {
    // A soft occluded strip beside the wood. The small bevel is reflected
    // pigment, not a white line or a luminous outline.
    stroke(c, width + 11, 'rgba(65,35,14,.065)');
    stroke(c, width + 5, 'rgba(42,22,12,.19)');
    stroke(c, width + 1.6, '#21130f');
    stroke(c, width, '#4c3020');
    stroke(c, width - 1.6, '#382115');
  };
  c.lineJoin = 'miter';
  c.beginPath();
  for (const x of [68, 188]) {
    lozenge(c, x, (top + 8) / 2, 17, (top - 8) / 2);
    lozenge(c, x, (bottom + 248) / 2, 15, (248 - bottom) / 2);
    for (const sign of [-1, 1]) {
      const post = x + sign * 29, step = post + sign * 14;
      line(c, post, 8, post, 248);
      line(c, post, top + 23, step, top + 23, step, top);
      line(c, post, bottom - 18, step, bottom - 18, step, bottom);
    }
  }
  cut(2.9);
  c.beginPath();
  for (const y of [top, bottom]) line(c, 6, y, 250, y);
  if (cell === 2) line(c, 6, 135, 250, 135);
  cut(5.1);
  c.beginPath();
  line(c, 128, 0, 128, 256);
  c.rect(6, 6, 244, 244);
  cut(9.5);
  c.beginPath();
  line(c, 128, 0, 128, 256);
  stroke(c, 1.8, '#24150e');
}

/** A shallow incised border, abraded bronze leaf and dark lacquer. Keep the
 * project string and regional type fallback, with no external font or asset. */
export function inscribedBoard(lib: TextureLibrary, text: string) {
  const map = lib.proceduralSized(`academy-board:${text}`, 512, 128, (c, w, h) => {
    const seed = new Rng(121619);
    const lacquer = c.createLinearGradient(0, 0, 0, h);
    for (const [t, colour] of [[0, '#37231a'], [.12, '#271810'], [.48, '#48291a'],
      [.87, '#342117'], [1, '#1f110b']] as const) lacquer.addColorStop(t, colour);
    c.fillStyle = lacquer;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 370; i++) {
      const x = seed.range(-150, w), y = seed.next() * h, length = seed.range(32, 248);
      c.beginPath();
      c.moveTo(x, y);
      c.bezierCurveTo(x + length * .22, y - 1.8, x + length * .77, y + seed.range(-3, 3), x + length, y);
      stroke(c, seed.range(.4, 1.6), i % 3 ? 'rgba(24,9,4,.15)' : 'rgba(182,97,48,.14)');
    }
    c.beginPath();
    c.rect(6, 6, w - 12, h - 12);
    stroke(c, 9, '#1e100a');
    stroke(c, 5, '#57331d');
    stroke(c, 2, '#af7b43');
    c.beginPath();
    c.rect(13, 13, w - 26, h - 26);
    for (const sign of [-1, 1]) {
      const x = w / 2 + sign * 201;
      for (const d of [-1, 1]) {
        const y = h / 2 + d * 51;
        line(c, x, y, x, y - d * 11, x + sign * 29, y - d * 11,
          x + sign * 29, y - d * 22, x + sign * 42, y - d * 22);
      }
      lozenge(c, x, h / 2, 23, 22);
      lozenge(c, x, h / 2, 10, 10);
    }
    stroke(c, 5, '#22120c');
    stroke(c, 2, '#95683b');
    const gold = c.createLinearGradient(0, 25, 0, 105);
    gold.addColorStop(0, '#c28f4f');
    gold.addColorStop(.38, '#fae0a1');
    gold.addColorStop(.76, '#d8ae63');
    gold.addColorStop(1, '#f3cd82');
    c.font = 'bold 74px "Kaiti SC","STKaiti","KaiTi","Noto Serif CJK SC","Noto Serif SC","Songti SC","SimSun",serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#160c07'; c.fillText(text, w / 2, h / 2 + 5, 328);
    c.fillStyle = '#8a5628'; c.fillText(text, w / 2, h / 2 + 3, 328);
    c.fillStyle = gold; c.fillText(text, w / 2, h / 2 + 1, 328);
    for (let i = 0; i < 900; i++) {
      c.fillStyle = i % 3 ? 'rgba(61,32,13,.13)' : 'rgba(244,205,129,.12)';
      c.fillRect(seed.next() * w, seed.next() * h, seed.range(.6, 3), seed.range(.35, 1.2));
    }
  });
  return new THREE.MeshStandardMaterial({ name: 'Academy.InscribedBoard', map, roughness: .57, metalness: .105 });
}

// Local metres on the existing wall only, after texture decoding and before
// direct/indirect light. Long sheltered stretches retain more limewash; the
// original moss scan survives at the exposed edges and damp skirt.
export const limeBayGLSL = /* glsl */ `
  if (vSchool.z > ${(ACADEMY.depth / 2 - .0001).toFixed(4)} && bay.x < ${(ACADEMY.width / 2 - .0001).toFixed(4)}) {
    float h = vSchool.y - ${(ACADEMY.lift + .13).toFixed(3)};
    float paneX = abs(bay.x - ${(ACADEMY.width * .28).toFixed(3)});
    float paneY = h - ${(ACADEMY.wallH * .56).toFixed(3)};
    // Distance to actual jambs, cross beams and both projecting sill boards.
    // Distance to the finite stiles, not an infinite stripe through the lintel.
    // The common 17 cm shoulder feathers each end; the beam has its own reach.
    float post = min(max(abs(bay.x - .99) - .065, h - 2.52),
                     max(abs(paneX - .83) - .0475, h - 2.555));
    float beam = min(abs(h - 2.64) - .075, abs(h - .49) - .055);
    float sill = max(abs(abs(paneY) - .65) - .05, paneX - .87);
    float gap = min(min(post, beam), min(5.50 - bay.x, sill));
    float reveal = 1.0 - smoothstep(0.0, .17, gap);
    float wash = smoothstep(.32, 1.08, h) * (1.0 - smoothstep(2.72, 3.3, h));
    wash *= 1.0 - .43 * smoothstep(4.08, 5.55, bay.x);
    // Preserve the scanned texture, normals, AO and local roughness. There is
    // no new irradiance, emissive term, lookup, or view-dependent highlight.
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.231,.203,.157), .67 * wash);
    diffuseColor.rgb *= 1.0 - .33 * reveal;
    roughnessFactor *= 1.0 - (.11 - .095 * wash) * (.6 + .4 * reveal);
  }
`;
