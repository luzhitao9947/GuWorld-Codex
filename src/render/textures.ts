// src/render/textures.ts
// Texture library. Real CC0 PBR sets (Poly Haven, md5-verified on download) are used wherever a surface
// must read as photoreal; everything with no real-world counterpart — bamboo culms, leaf sprays, cloth
// weave, lantern paper, sign boards — is painted procedurally on a canvas.

import * as THREE from 'three';
import { fbm } from '../engine/terrain';

export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap: THREE.Texture | null;
}

const CC0_DIR = 'tex/cc0/';

export class TextureLibrary {
  readonly manager = new THREE.LoadingManager();
  private readonly loader = new THREE.TextureLoader(this.manager);
  private readonly pbr = new Map<string, PbrSet>();
  private readonly proc = new Map<string, THREE.Texture>();
  maxAnisotropy = 8;

  private load(url: string, srgb: boolean): Promise<THREE.Texture> {
    return new Promise((resolve, reject) => {
      this.loader.load(
        url,
        (tex) => {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.anisotropy = this.maxAnisotropy;
          resolve(tex);
        },
        undefined,
        () => reject(new Error(`texture failed: ${url}`)),
      );
    });
  }

  /** Load the four maps of a verified CC0 material. */
  async loadPbr(slug: string): Promise<PbrSet> {
    const cached = this.pbr.get(slug);
    if (cached) return cached;
    const [map, normalMap, roughnessMap, aoMap] = await Promise.all([
      this.load(`${CC0_DIR}${slug}_diffuse.jpg`, true),
      this.load(`${CC0_DIR}${slug}_nor_gl.jpg`, false),
      this.load(`${CC0_DIR}${slug}_rough.jpg`, false),
      this.load(`${CC0_DIR}${slug}_ao.jpg`, false).catch(() => null),
    ]);
    const set: PbrSet = { map, normalMap, roughnessMap, aoMap };
    this.pbr.set(slug, set);
    return set;
  }

  /** Clones that can repeat independently of the shared set. */
  tiled(slug: string, repeatX: number, repeatY: number): PbrSet {
    const src = this.pbr.get(slug);
    if (!src) throw new Error(`loadPbr() must finish before tiled(): ${slug}`);
    const clone = (t: THREE.Texture | null): THREE.Texture | null => {
      if (!t) return null;
      const c = t.clone();
      c.repeat.set(repeatX, repeatY);
      c.needsUpdate = true;
      return c;
    };
    return { map: clone(src.map)!, normalMap: clone(src.normalMap)!, roughnessMap: clone(src.roughnessMap)!, aoMap: clone(src.aoMap) };
  }

  /** Standard material from a CC0 set. */
  pbrMaterial(slug: string, repeatX: number, repeatY: number, opts: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
    const t = this.tiled(slug, repeatX, repeatY);
    return new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughnessMap: t.roughnessMap, aoMap: t.aoMap, aoMapIntensity: 0.9, ...opts });
  }

  /** A cached procedural texture; `paint` draws it once. */
  procedural(name: string, paint: (c: CanvasRenderingContext2D, w: number, h: number) => void, size = 512, opts: { srgb?: boolean; repeat?: [number, number]; filter?: THREE.MagnificationTextureFilter } = {}): THREE.Texture {
    const hit = this.proc.get(name);
    if (hit) return hit;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    paint(ctx, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (opts.repeat) tex.repeat.set(opts.repeat[0], opts.repeat[1]);
    if (opts.filter) tex.magFilter = opts.filter;
    tex.anisotropy = this.maxAnisotropy;
    tex.needsUpdate = true;
    this.proc.set(name, tex);
    return tex;
  }

  /** A non-square procedural texture. */
  proceduralSized(name: string, w: number, h: number, paint: (c: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): THREE.Texture {
    const hit = this.proc.get(name);
    if (hit) return hit;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    paint(ctx, w, h);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = this.maxAnisotropy;
    tex.needsUpdate = true;
    this.proc.set(name, tex);
    return tex;
  }
}

// ------------------------------------------------------------------ painting helpers

export function hashNoise(x: number, y: number, seed = 0): number {
  const v = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

/** Tileable value noise built from the shared fBm. */
export function noise2(x: number, y: number, octaves = 4): number {
  return fbm(x, y, octaves);
}

/** Convert a greyscale height canvas into a tangent-space normal map. */
export function normalFromHeight(height: HTMLCanvasElement, strength = 2): HTMLCanvasElement {
  const w = height.width;
  const h = height.height;
  const src = height.getContext('2d')!.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const at = (x: number, y: number): number => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

export function heightCanvas(w: number, h: number, shade: (x: number, y: number) => number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = Math.max(0, Math.min(255, shade(x, y) * 255));
      const i = (y * w + x) * 4;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function rgb(r: number, g: number, b: number): string {
  return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
}

// ------------------------------------------------------------------ procedural surfaces

/**
 * Bamboo culm painted as a light neutral yellow-green base so the per-culm instance tint (deep young green
 * through sun-cured olive) supplies the hue instead of being multiplied by an already-dark green.
 */
export function paintBambooCulm(lib: TextureLibrary): { map: THREE.Texture; normalMap: THREE.Texture } {
  const w = 128;
  const h = 1024;
  const map = lib.proceduralSized(
    'bamboo_culm',
    w,
    h,
    (ctx) => {
      const img = ctx.createImageData(w, h);
      const nodes = [0.12, 0.36, 0.6, 0.84];
      for (let y = 0; y < h; y++) {
        const v = y / h;
        let node = 9;
        for (const n of nodes) node = Math.min(node, Math.abs(v - n));
        const ring = Math.max(0, 1 - node / 0.009);
        // Waxy white bloom band fading away from each node (signature of real Moso culms)
        const powder = node > 0.007 ? Math.max(0, 1 - node / 0.05) * 0.46 : 0;
        for (let x = 0; x < w; x++) {
          const u = x / w;
          const fine = (noise2(u * 26, v * 1.5, 2) - 0.5) * 18;
          const lichen = Math.max(0, noise2(u * 3.5 + 5, v * 5 + 2, 3)) * 26;
          const speck = noise2(u * 46 + 11, v * 110 + 4, 1) > 0.76 ? 24 : 0;
          let r = 136 + fine + lichen - speck;
          let g = 154 + fine + lichen * 0.92 - speck;
          let b = 94 + fine * 0.6 + lichen * 0.6 - speck * 0.6;
          // Pale bloom beside each node and a dark sheath scar at the node itself.
          r = r * (1 - powder) + 214 * powder;
          g = g * (1 - powder) + 220 * powder;
          b = b * (1 - powder) + 190 * powder;
          r = r * (1 - ring * 0.62) + 62 * ring * 0.62;
          g = g * (1 - ring * 0.62) + 64 * ring * 0.62;
          b = b * (1 - ring * 0.62) + 40 * ring * 0.62;
          const i = (y * w + x) * 4;
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = b;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    true,
  );
  const height = heightCanvas(w, h, (x, y) => {
    const v = y / h;
    let node = 9;
    for (const n of [0.12, 0.36, 0.6, 0.84]) node = Math.min(node, Math.abs(v - n));
    return 0.5 + Math.max(0, 1 - node / 0.014) * 0.5 + noise2((x / w) * 6, v * 2, 2) * 0.05;
  });
  const normalMap = new THREE.CanvasTexture(normalFromHeight(height, 3));
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.colorSpace = THREE.NoColorSpace;
  return { map, normalMap };
}

/** A fan of lanceolate bamboo leaves on a twig, for alpha-tested foliage cards. */
export function bambooLeafSpray(lib: TextureLibrary): THREE.Texture {
  return lib.procedural('leaf_spray', (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const leaf = (x0: number, y0: number, angle: number, length: number, width: number, tone: number): void => {
      ctx.save();
      ctx.translate(x0, y0);
      ctx.rotate(angle);
    // Living leaf albedo: dark blue-green at the stalk, yellow-green toward the tip. Nothing here is "pre-lit" —
    // the sun, sky and leaf transmission do the lighting, so the canopy can sit in shade without glowing.
    const grad = ctx.createLinearGradient(0, 0, length, 0);
    grad.addColorStop(0, rgb(54 + tone, 96 + tone, 34));
    grad.addColorStop(0.5, rgb(84 + tone, 140 + tone, 50));
    grad.addColorStop(1, rgb(122 + tone, 174 + tone, 66));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(length * 0.45, -width, length, 0);
      ctx.quadraticCurveTo(length * 0.45, width * 0.55, 0, 0);
      ctx.fill();
      ctx.strokeStyle = 'rgba(30,70,24,0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(length * 0.96, 0);
      ctx.stroke();
      ctx.restore();
    };
    ctx.strokeStyle = rgb(120, 112, 62);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h);
    ctx.quadraticCurveTo(w * 0.5, h * 0.5, w * 0.52, h * 0.2);
    ctx.stroke();
    const origin = { x: w * 0.5, y: h * 0.72 };
    const angles = [-2.5, -2.1, -1.75, -1.4, -1.05, -0.7, -0.35, 0.05, 0.4];
    angles.forEach((a, i) => {
      const tone = (i % 3) * 8 - 8;
      leaf(origin.x, origin.y, a, w * (0.4 + hashNoise(i, 3) * 0.12), w * 0.028, tone);
      leaf(origin.x, origin.y - h * 0.2, a + 0.25, w * (0.34 + hashNoise(i, 7) * 0.1), w * 0.024, tone + 6);
    });
  });
}

export function broadleafSpray(lib: TextureLibrary): THREE.Texture {
  return lib.procedural('broadleaf', (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // Five leaf clusters fill the card. Leaves are painted from the heart of each cluster outward: inner leaves sit
    // in the shade of the layers above them and outer ones catch the light — depth that holds from any angle.
    const leaves: { x: number; y: number; a: number; s: number; tone: number; depth: number }[] = [];
    for (let c = 0; c < 5; c++) {
      const ca = (c / 5) * Math.PI * 2 + 0.4;
      const cx = w * 0.5 + Math.cos(ca) * w * 0.2;
      const cy = h * 0.5 + Math.sin(ca) * h * 0.2;
      for (let i = 0; i < 46; i++) {
        const r = Math.pow(hashNoise(i, c * 7 + 1), 0.7) * w * 0.23;
        const t = hashNoise(i, c * 7 + 2) * Math.PI * 2;
        leaves.push({
          x: cx + Math.cos(t) * r,
          y: cy + Math.sin(t) * r * 0.85,
          a: hashNoise(i, c * 7 + 3) * Math.PI * 2,
          s: w * (0.03 + hashNoise(i, c * 7 + 4) * 0.022),
          tone: hashNoise(i, c * 7 + 5),
          depth: r / (w * 0.23),
        });
      }
    }
    leaves.sort((p, q) => p.depth - q.depth);
    for (const { x, y, a, s, tone, depth } of leaves) {
      // A few leaves turn yellow toward autumn; the rest run from deep green to mid green
      const dry = tone > 0.9;
      const lit = 0.6 + 0.4 * depth;
      const base = dry ? [98, 90, 38] : [30 + tone * 22, 62 + tone * 30, 28 + tone * 12];
      const tip = dry ? [152, 138, 60] : [62 + tone * 34, 112 + tone * 40, 42 + tone * 18];
      const grad = ctx.createLinearGradient(-s, 0, s, 0);
      grad.addColorStop(0, rgb(base[0] * lit, base[1] * lit, base[2] * lit));
      grad.addColorStop(1, rgb(tip[0] * lit, tip[1] * lit, tip[2] * lit));
      ctx.fillStyle = grad;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(0, 0, s, s * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,48,18,0.45)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-s, 0);
      ctx.lineTo(s, 0);
      ctx.stroke();
      ctx.restore();
    }
  });
}

export function grassTuft(lib: TextureLibrary): THREE.Texture {
  return lib.procedural('grass_tuft', (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // Many fine blades, each dark where it leaves the soil and lighter toward the tip, with a few straw-coloured
    // dry ones so a tuft never reads as one flat neon card
    for (let i = 0; i < 64; i++) {
      const x = w * (0.14 + hashNoise(i, 11) * 0.72);
      const lean = (hashNoise(i, 12) - 0.5) * w * 0.62;
      const len = h * (0.36 + hashNoise(i, 13) * 0.58);
      const tone = hashNoise(i, 14);
      const dry = tone > 0.78;
      const grad = ctx.createLinearGradient(x, h, x + lean, h - len);
      grad.addColorStop(0, dry ? rgb(70, 62, 30) : rgb(36 + tone * 14, 58 + tone * 16, 26 + tone * 9));
      grad.addColorStop(1, dry ? rgb(150, 134, 78) : rgb(78 + tone * 32, 116 + tone * 38, 42 + tone * 18));
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.5 + hashNoise(i, 15) * 2.0;
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.quadraticCurveTo(x + lean * 0.3, h - len * 0.6, x + lean, h - len);
      ctx.stroke();
    }
  });
}

/** A single sword-fern frond: lanceolate pinnae along a central rachis (instance tint only varies it). */
export function fernFrond(lib: TextureLibrary): THREE.Texture {
  return lib.proceduralSized(
    'fern_frond',
    256,
    512,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = rgb(72, 96, 50);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h);
      ctx.lineTo(w * 0.5, h * 0.02);
      ctx.stroke();
      // Pinnae: longest at mid-frond, angling up toward the tip
      const pairs = 30;
      for (let i = 0; i < pairs; i++) {
        const t = 0.04 + (i / (pairs - 1)) * 0.92;
        const by = (1 - t) * h;
        const reach = Math.pow(Math.sin(t * Math.PI), 0.75) * w * 0.475;
        const steep = 0.95 + t * 0.5;
        const len = Math.hypot(reach, reach * steep);
        const wid = Math.max(4, len * 0.17);
        for (const side of [-1, 1]) {
          const bx = w * 0.5;
          const tx = w * 0.5 + side * reach;
          const ty = by - reach * steep;
          const px = (-(ty - by)) / len;
          const py = (tx - bx) / len;
          const mx = (bx + tx) * 0.5;
          const my = (by + ty) * 0.5;
          const grad = ctx.createLinearGradient(bx, by, tx, ty);
          grad.addColorStop(0, rgb(62, 106, 44));
          grad.addColorStop(1, rgb(118, 162, 70));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(mx + px * wid * 1.9, my + py * wid * 1.9, tx, ty);
          ctx.quadraticCurveTo(mx - px * wid * 1.9, my - py * wid * 1.9, bx, by);
          ctx.fill();
          ctx.strokeStyle = 'rgba(36,66,30,0.5)';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(tx, ty);
          ctx.stroke();
        }
      }
    },
    true,
  );
}

/** Tileable carpet of fallen dry bamboo leaves over damp humus — the true floor of a bamboo sea. */
export function bambooLitter(lib: TextureLibrary): THREE.Texture {
  return lib.procedural(
    'bamboo_litter',
    (ctx, w, h) => {
      ctx.fillStyle = rgb(38, 33, 24);
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 260; i++) {
        const x = hashNoise(i, 41) * w;
        const y = hashNoise(i, 42) * h;
        const r = 8 + hashNoise(i, 43) * 26;
        const tone = hashNoise(i, 44);
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(${Math.round(52 + tone * 26)},${Math.round(46 + tone * 22)},${Math.round(30 + tone * 14)},0.5)`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      const tones: [number, number, number][] = [
        [158, 128, 70],
        [182, 156, 96],
        [132, 104, 56],
        [198, 176, 118],
        [112, 86, 46],
        [170, 142, 74],
      ];
      // Each leaf is stamped at wrapped offsets so the carpet tiles seamlessly
      for (let i = 0; i < 430; i++) {
        const x = hashNoise(i, 51) * w;
        const y = hashNoise(i, 52) * h;
        const a = hashNoise(i, 53) * Math.PI * 2;
        const len = 34 + hashNoise(i, 54) * 40;
        const wid = 2.6 + hashNoise(i, 55) * 2.6;
        const [r, g, b] = tones[i % tones.length];
        const shade = 0.8 + hashNoise(i, 56) * 0.4;
        for (const ox of [-w, 0, w]) {
          for (const oy of [-h, 0, h]) {
            ctx.save();
            ctx.translate(x + ox, y + oy);
            ctx.rotate(a);
            ctx.fillStyle = 'rgba(0,0,0,0.28)';
            ctx.beginPath();
            ctx.moveTo(0, 1.6);
            ctx.quadraticCurveTo(len * 0.5, wid + 2.4, len, 1.6);
            ctx.quadraticCurveTo(len * 0.5, -wid + 1.6, 0, 1.6);
            ctx.fill();
            ctx.fillStyle = rgb(r * shade, g * shade, b * shade);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.quadraticCurveTo(len * 0.5, wid, len, 0);
            ctx.quadraticCurveTo(len * 0.5, -wid, 0, 0);
            ctx.fill();
            ctx.strokeStyle = 'rgba(70,52,28,0.5)';
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(1, 0);
            ctx.lineTo(len - 1, 0);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    },
  );
}

export function moonOrchid(lib: TextureLibrary): THREE.Texture {
  return lib.procedural('moon_orchid', (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const flower = (cx: number, cy: number, r: number): void => {
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2 - Math.PI / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(a);
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        grad.addColorStop(0, 'rgba(150,196,236,0.98)');
        grad.addColorStop(0.6, 'rgba(228,240,252,0.98)');
        grad.addColorStop(1, 'rgba(246,250,255,0.9)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(0, -r * 0.62, r * 0.34, r * 0.66, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = rgb(232, 206, 96);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.16, 0, Math.PI * 2);
      ctx.fill();
    };
    ctx.strokeStyle = rgb(70, 120, 60);
    ctx.lineWidth = 3;
    for (const [x, y] of [
      [0.3, 0.72],
      [0.62, 0.5],
      [0.76, 0.8],
    ]) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h);
      ctx.quadraticCurveTo(w * (x + 0.1), h * 0.8, w * x, h * y);
      ctx.stroke();
      flower(w * x, h * y, w * 0.1);
    }
  });
}

export function softSprite(lib: TextureLibrary, name: string, inner: string, outer: string): THREE.Texture {
  return lib.procedural(
    name,
    (ctx, w) => {
      const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      g.addColorStop(0, inner);
      g.addColorStop(1, outer);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, w);
    },
    128,
  );
}

export function noiseTexture(lib: TextureLibrary, name: string, size = 256, scale = 4, octaves = 4): THREE.Texture {
  return lib.procedural(
    name,
    (ctx, w) => {
      const img = ctx.createImageData(w, w);
      for (let y = 0; y < w; y++) {
        for (let x = 0; x < w; x++) {
          const v = (noise2((x / w) * scale, (y / w) * scale, octaves) * 0.5 + 0.5) * 255;
          const i = (y * w + x) * 4;
          img.data[i] = v;
          img.data[i + 1] = v;
          img.data[i + 2] = v;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    size,
    { srgb: false },
  );
}

/** Tiling water normal map. */
export function waterNormal(lib: TextureLibrary): THREE.Texture {
  const height = heightCanvas(256, 256, (x, y) => 0.5 + noise2((x / 256) * 5, (y / 256) * 5, 4) * 0.5 + noise2((x / 256) * 11 + 3, (y / 256) * 11, 2) * 0.18);
  const tex = new THREE.CanvasTexture(normalFromHeight(height, 2.4));
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Fine cloth weave as a tiling normal map. */
export function weaveNormal(lib: TextureLibrary): THREE.Texture {
  const height = heightCanvas(128, 128, (x, y) => 0.5 + Math.sin(x * Math.PI * 0.5) * 0.12 + Math.sin(y * Math.PI * 0.5) * 0.12 + noise2(x / 32, y / 32, 2) * 0.06);
  const tex = new THREE.CanvasTexture(normalFromHeight(height, 1.2));
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Cloud-scroll brocade for robe trims; drawn in a single warm tone and tinted by material colour. */
export function brocadePattern(lib: TextureLibrary): THREE.Texture {
  return lib.procedural(
    'brocade',
    (ctx, w) => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, w);
      ctx.strokeStyle = '#ffffff';
      ctx.lineCap = 'round';
      const scroll = (cx: number, cy: number, r: number): void => {
        ctx.lineWidth = r * 0.16;
        ctx.beginPath();
        for (let t = 0; t < Math.PI * 2.6; t += 0.1) {
          const rr = r * (1 - t / (Math.PI * 3.2));
          const x = cx + Math.cos(t) * rr;
          const y = cy + Math.sin(t) * rr;
          if (t === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      const step = w / 4;
      for (let gy = 0; gy < 4; gy++) {
        for (let gx = 0; gx < 4; gx++) {
          const ox = gx * step + (gy % 2 ? step * 0.5 : 0);
          scroll(ox, gy * step, step * 0.42);
        }
      }
    },
    256,
    { srgb: false },
  );
}

/** Warm paper lantern with bamboo ribs. */
export function lanternPaper(lib: TextureLibrary): THREE.Texture {
  return lib.proceduralSized(
    'lantern_paper',
    128,
    128,
    (ctx, w, h) => {
      ctx.fillStyle = '#c8452b';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(70,16,10,0.55)';
      for (let y = 8; y < h; y += 14) ctx.fillRect(0, y, w, 2);
      ctx.fillStyle = 'rgba(30,20,12,0.8)';
      ctx.fillRect(0, 0, w, 5);
      ctx.fillRect(0, h - 5, w, 5);
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.18)');
      g.addColorStop(0.5, 'rgba(255,220,160,0.12)');
      g.addColorStop(1, 'rgba(0,0,0,0.18)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    },
    true,
  );
}

/** Bake both channels from the same lattice so fine bars survive mip filtering. Black in
 * the emission map blocks lamplight, while side-lit paper can still reflect cool daylight. */
export function latticeWindow(lib: TextureLibrary, emission = false): THREE.Texture {
  return lib.proceduralSized(
    emission ? 'lattice-emission' : 'lattice-paper',
    256,
    256,
    (ctx, w, h) => {
      const paper = ctx.createRadialGradient(w * 0.45, h * 0.55, 0, w / 2, h / 2, w * 0.65);
      paper.addColorStop(0, emission ? '#fff' : '#efdfbd');
      paper.addColorStop(1, emission ? '#51432f' : '#ae9873');
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = emission ? '#000' : '#2a1d13';
      const bar = 9;
      for (let i = 0; i <= 4; i++) {
        ctx.fillRect((w / 4) * i - bar / 2, 0, bar, h);
        ctx.fillRect(0, (h / 4) * i - bar / 2, w, bar);
      }
      ctx.fillRect(0, 0, w, 14);
      ctx.fillRect(0, h - 14, w, 14);
      ctx.fillRect(0, 0, 14, h);
      ctx.fillRect(w - 14, 0, 14, h);
      ctx.strokeStyle = emission ? '#000' : '#2a1d13';
      ctx.lineWidth = 5;
      for (let gx = 0; gx < 4; gx++) {
        for (let gy = 0; gy < 4; gy++) {
          const x = (w / 4) * (gx + 0.5);
          const y = (h / 4) * (gy + 0.5);
          ctx.beginPath();
          ctx.moveTo(x - 20, y);
          ctx.lineTo(x, y - 20);
          ctx.lineTo(x + 20, y);
          ctx.lineTo(x, y + 20);
          ctx.closePath();
          ctx.stroke();
        }
      }
    },
    !emission,
  );
}

/**
 * A weathered limestone slab with a poem carved in vertical columns (read right to left), an inscription
 * title and a cinnabar seal — the engraved look comes from a shadowed groove over a lit lower bevel.
 */
export function carvedPoemDoor(lib: TextureLibrary, lines: string[], title: string): THREE.Texture {
  return lib.proceduralSized(
    'poem_door',
    512,
    640,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const n = noise2((x / w) * 6, (y / h) * 7.5, 5) * 0.5 + 0.5;
          const vein = Math.abs(noise2((x / w) * 9 + 3, (y / h) * 11 + 1, 3));
          const edge = Math.min(x, w - x, y, h - y);
          const patina = Math.min(1, edge / 62) * Math.min(1, (h - y) / 145);
          const grit = hashNoise(x, y, 79) - 0.5;
          const v = 44 + n * 36 + patina * 28 + grit * 11 - (vein < 0.05 ? 13 : 0);
          const i = (y * w + x) * 4;
          img.data[i] = v * 1.02;
          img.data[i + 1] = v;
          img.data[i + 2] = v * 0.9;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      ctx.strokeStyle = 'rgba(38,34,28,0.85)';
      ctx.lineWidth = 10;
      ctx.strokeRect(22, 22, w - 44, h - 44);
      ctx.strokeStyle = 'rgba(214,206,186,0.35)';
      ctx.lineWidth = 3;
      ctx.strokeRect(31, 34, w - 62, h - 68);

      const font = '"Kaiti SC","STKaiti","KaiTi","Noto Serif SC","Noto Serif CJK SC","Songti SC",serif';
      const carveText = (text: string, x: number, y: number, size: number): void => {
        ctx.font = `bold ${size}px ${font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(19,21,20,0.93)';
        [...text].forEach((ch, i) => ctx.fillText(ch, x - 2, y + i * size * 1.16 - 2));
        ctx.fillStyle = 'rgba(222,205,153,0.88)';
        [...text].forEach((ch, i) => ctx.fillText(ch, x, y + i * size * 1.16));
      };
      // Two twelve-glyph lines overflowed the bottom of the stone. Read right
      // to left in four vertical half-lines, retaining both punctuation marks.
      const verse = lines.flatMap(line => line.match(/[^，。]+[，。]?/gu) ?? []);
      verse.forEach((column, i) => carveText(column, 417 - i * 86, 92, 58));
      carveText(title, 75, 111, 32);
      ctx.fillStyle = 'rgba(168,48,34,0.88)';
      ctx.fillRect(50, h - 128, 42, 42);
      ctx.fillStyle = 'rgba(240,226,206,0.95)';
      ctx.font = `bold 17px ${font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('花酒', 71, h - 117);
      ctx.fillText('行者', 71, h - 97);
    },
    true,
  );
}

/**
 * The face of an ancestral stele: dark bluestone mottled and streaked by weather, moss climbing from the foot,
 * and the line of the forebears cut down the centre — a shadowed groove over a lit lower bevel, as on the poem
 * door.
 */
export function ancestralStele(lib: TextureLibrary, text: string): THREE.Texture {
  return lib.proceduralSized(
    `stele_face:${text}`,
    256,
    640,
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const soften = (e0: number, e1: number, v: number): number => {
        const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
        return t * t * (3 - 2 * t);
      };
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u = x / w;
          const v = y / h;
          const n = noise2(u * 5, v * 13, 5) * 0.5 + 0.5;
          const pore = noise2(u * 31 + 4, v * 79 + 2, 2) * 0.5 + 0.5;
          // Rain running down the face, and the green creeping up from the damp foot
          const streak = noise2(u * 26, v * 1.4, 3) * 0.5 + 0.5;
          const moss = Math.max(0, noise2(u * 8 + 9, v * 9 + 1, 3)) * soften(0.62, 1.04, v) * 1.6;
          let r = 66 + n * 30 - pore * 9;
          let g = 73 + n * 32 - pore * 9;
          let b = 71 + n * 28 - pore * 8;
          const damp = 0.8 + 0.2 * streak;
          r *= damp;
          g *= damp;
          b *= damp;
          r = r * (1 - moss) + 52 * moss;
          g = g * (1 - moss) + 84 * moss;
          b = b * (1 - moss) + 40 * moss;
          const i = (y * w + x) * 4;
          img.data[i] = r;
          img.data[i + 1] = g;
          img.data[i + 2] = b;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);

      const font = '"Kaiti SC","STKaiti","KaiTi","Noto Serif SC","Songti SC",serif';
      const size = 92;
      ctx.font = `bold ${size}px ${font}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const chars = [...text];
      const y0 = (h - chars.length * size * 1.18) * 0.46;
      ctx.fillStyle = 'rgba(196,202,192,0.5)';
      chars.forEach((ch, i) => ctx.fillText(ch, w / 2 + 2, y0 + i * size * 1.18 + 3));
      ctx.fillStyle = 'rgba(13,16,15,0.94)';
      chars.forEach((ch, i) => ctx.fillText(ch, w / 2, y0 + i * size * 1.18));
    },
    true,
  );
}

/** A lacquered sign board with calligraphy. */
export function signBoard(lib: TextureLibrary, text: string, vertical = false): THREE.Texture {
  const name = `sign:${text}:${vertical ? 'v' : 'h'}`;
  return lib.proceduralSized(
    name,
    vertical ? 128 : 512,
    vertical ? 512 : 128,
    (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, vertical ? w : 0, vertical ? 0 : h);
      g.addColorStop(0, '#221610');
      g.addColorStop(0.5, '#33221a');
      g.addColorStop(1, '#1a110c');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#b9944f';
      ctx.lineWidth = 4;
      ctx.strokeRect(7, 7, w - 14, h - 14);
      ctx.fillStyle = '#e2c47a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const font = '"Kaiti SC","STKaiti","KaiTi","Noto Serif SC","Songti SC",serif';
      if (vertical) {
        const chars = [...text];
        const step = (h - 50) / chars.length;
        ctx.font = `bold ${Math.min(step * 0.82, w * 0.7)}px ${font}`;
        chars.forEach((ch, i) => ctx.fillText(ch, w / 2, 30 + step * (i + 0.5)));
      } else {
        ctx.font = `bold ${h * 0.56}px ${font}`;
        ctx.fillText(text, w / 2, h / 2 + 2);
      }
    },
    true,
  );
}

/** Straw for the training puppets. */
export function strawTexture(lib: TextureLibrary): THREE.Texture {
  return lib.procedural('straw', (ctx, w, h) => {
    ctx.fillStyle = '#a88c4c';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const x = hashNoise(i, 21) * w;
      const y = hashNoise(i, 22) * h;
      const len = 14 + hashNoise(i, 23) * 30;
      const tone = hashNoise(i, 24);
      ctx.strokeStyle = rgb(150 + tone * 70, 124 + tone * 60, 60 + tone * 40);
      ctx.lineWidth = 1 + hashNoise(i, 25);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (hashNoise(i, 26) - 0.5) * 8, y + len);
      ctx.stroke();
    }
  });
}

/** Fur with a darker saddle; used for wolves. */
export function wolfFur(lib: TextureLibrary, thunder: boolean): THREE.Texture {
  return lib.procedural(
    thunder ? 'wolf_fur_thunder' : 'wolf_fur',
    (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const u = x / w;
          const v = y / h;
          const n = noise2(u * 14, v * 14, 3) * 0.5 + 0.5;
          const stroke = noise2(u * 40, v * 6, 2) * 0.5 + 0.5;
          // A thunder wolf's hide is dark slate, not black: it has to read as an animal by moonlight
        const base = thunder ? 64 + n * 30 + stroke * 20 : 96 + n * 40 + stroke * 26;
          const i = (y * w + x) * 4;
          img.data[i] = base * (thunder ? 0.9 : 1);
          img.data[i + 1] = base * (thunder ? 0.95 : 0.94);
          img.data[i + 2] = base * (thunder ? 1.05 : 0.86);
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    256,
  );
}

/** Emissive map of the thunder wolves: lightning veins over a faintly charged hide, so that the fur still
 * reads as a body on a moonless night. */
export function thunderVeins(lib: TextureLibrary): THREE.Texture {
  return lib.procedural(
    'thunder_veins',
    (ctx, w, h) => {
      ctx.fillStyle = '#121b26';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#ffffff';
      ctx.lineCap = 'round';
      for (let k = 0; k < 7; k++) {
        let x = hashNoise(k, 31) * w;
        let y = 0;
        ctx.lineWidth = 2 + hashNoise(k, 32) * 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        while (y < h) {
          x += (hashNoise(k * 7 + y, 33) - 0.5) * 46;
          y += 10 + hashNoise(k + y, 34) * 16;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
    256,
    { srgb: false },
  );
}

/** Bristly hide for boars. */
export function boarHide(lib: TextureLibrary): THREE.Texture {
  return lib.procedural('boar_hide', (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const v = y / h;
        const n = noise2(u * 10, v * 10, 3) * 0.5 + 0.5;
        const bristle = Math.abs(noise2(u * 60, v * 9, 2));
        const base = 74 + n * 34 - bristle * 26;
        const i = (y * w + x) * 4;
        img.data[i] = base * 1.0;
        img.data[i + 1] = base * 0.86;
        img.data[i + 2] = base * 0.7;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

/** Rock face for cave interiors when triplanar projection is not available on curved meshes. */
export function caveRockDetail(lib: TextureLibrary): THREE.Texture {
  return lib.procedural('cave_detail', (ctx, w) => {
    const img = ctx.createImageData(w, w);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const n = noise2((x / w) * 7, (y / w) * 7, 5) * 0.5 + 0.5;
        const crack = Math.abs(noise2((x / w) * 9 + 4, (y / w) * 9, 3));
        const v = (n * 0.7 + (crack < 0.06 ? 0.1 : 0.5)) * 255;
        const i = (y * w + x) * 4;
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, 256, { srgb: false });
}
