// src/ui/inkMap.ts
// The Qingmao Mountain map (青茅山舆图) is painted from the same height field the world is built from: every
// ridge, ravine and contour is sampled from engine terrain, then rendered as a traditional tinted landscape
// chart — north-west-lit relief, hypsometric tints, ink contours, a stippled bamboo sea, the stream and the
// trails, settlements, a vertical title and a cinnabar seal. The terrain sheet is painted once, off the
// critical path where possible, and cached; opening the panel only blits it and stamps places and the player.

import { bambooDensity, heightAt, LANDMARKS, SITES, STREAM_POINTS, TRAILS, WORLD } from '../engine/terrain';
import type { Landmark } from '../engine/terrain';
import { WORLD_BATCH_COUNT, WorldWorkerPool } from '../render/workerPool';
import type { ChartFieldResult } from '../render/workerPool';

/** Size of the sheet in its own units: every measure in this file is one of these. */
const SHEET_WIDTH = 1760;
const SHEET_HEIGHT = 860;
/** Backing-store pixels per unit of sheet. The chart is shown about 1200 CSS px wide; this keeps contours and
 * KaiTi labels crisp on a high-density screen as well as a plain one. */
const SHEET_PIXELS = 1.5;
/** One relief sample per this many units of sheet: about 900,000 of them, taken on the worker cores. */
const RELIEF_CELL = 1;
export const INK_MAP_WIDTH = Math.round(SHEET_WIDTH * SHEET_PIXELS);
export const INK_MAP_HEIGHT = Math.round(SHEET_HEIGHT * SHEET_PIXELS);

const PAD_Y = 44;
const FRAME = 30;
const FONT_SERIF = '"KaiTi","STKaiti","Kaiti SC","Noto Serif SC","Songti SC",serif';
const INK = '#2f2216';
const PAPER = '#efdfbd';
const VERMILION = '#b23a26';
const HALO = 'rgba(240, 226, 198, 0.92)';

type Pt = [number, number];

interface Sheet {
  width: number;
  height: number;
  /** backing pixels per metre */
  scale: number;
  ox: number;
  oy: number;
  px(x: number): number;
  py(z: number): number;
}

function layout(width: number, height: number): Sheet {
  const scale = (height - PAD_Y * 2) / (WORLD.maxZ - WORLD.minZ);
  const mapW = (WORLD.maxX - WORLD.minX) * scale;
  // The sheet sits left of centre: the left margin carries compass, legend and scale, the right the title
  const ox = (width - mapW) * 0.5 - 60;
  const oy = PAD_Y;
  return {
    width,
    height,
    scale,
    ox,
    oy,
    px: (x) => ox + (x - WORLD.minX) * scale,
    py: (z) => oy + (z - WORLD.minZ) * scale,
  };
}

function hash(i: number, j: number): number {
  const v = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/** Hypsometric tints (sRGB): lowland celadon -> warm tan -> the grey heights of the boundary massifs. */
const TINTS: [number, number, number][] = [
  [226, 232, 206],
  [206, 216, 180],
  [226, 212, 172],
  [200, 180, 150],
  [162, 152, 144],
  [128, 122, 122],
];

function tintAt(t: number): [number, number, number] {
  const p = Math.min(0.9999, Math.max(0, t)) * (TINTS.length - 1);
  const i = Math.floor(p);
  const f = p - i;
  const a = TINTS[i];
  const b = TINTS[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** A rectangle of the terrain sampled on a regular grid: what the relief is shaded from. */
interface Field {
  /** samples per row, and rows */
  cols: number;
  rows: number;
  /** metres between samples */
  step: number;
  /** ground height and bamboo density, row by row from the north-west corner */
  hs: Float32Array;
  bd: Float32Array;
}

function fieldSize(s: Sheet, cell: number): { cols: number; rows: number } {
  return {
    cols: Math.ceil(((WORLD.maxX - WORLD.minX) * s.scale) / cell) + 1,
    rows: Math.ceil(((WORLD.maxZ - WORLD.minZ) * s.scale) / cell) + 1,
  };
}

/** Sample rows `rowStart`..`rowEnd` of the field on this thread; the worker's chartField job does the same. */
function sampleField(s: Sheet, rowStart: number, rowEnd: number, cell: number): Field {
  const { cols, rows } = fieldSize(s, cell);
  const step = cell / s.scale;
  const hs = new Float32Array((rowEnd - rowStart + 1) * cols);
  const bd = new Float32Array(hs.length);
  let o = 0;
  for (let j = rowStart; j <= rowEnd; j++) {
    const z = WORLD.minZ + j * step;
    for (let i = 0; i < cols; i++) {
      const x = WORLD.minX + i * step;
      hs[o] = heightAt(x, z);
      bd[o] = bambooDensity(x, z);
      o++;
    }
  }
  return { cols, rows, step, hs, bd };
}

/** Sample the whole field on the worker cores, a stripe of rows each. */
async function sampleFieldInWorkers(s: Sheet, pool: WorldWorkerPool): Promise<Field> {
  const { cols, rows } = fieldSize(s, RELIEF_CELL);
  const step = RELIEF_CELL / s.scale;
  const stripes = Math.max(1, Math.min(WORLD_BATCH_COUNT, rows));
  const per = Math.ceil(rows / stripes);
  const parts = await Promise.all(
    Array.from({ length: stripes }, (_, k) => {
      const rowStart = k * per;
      return pool.dispatch<ChartFieldResult>({ kind: 'chartField', rowStart, rowEnd: Math.min(rows - 1, rowStart + per - 1), cols, step });
    }),
  );
  const hs = new Float32Array(cols * rows);
  const bd = new Float32Array(hs.length);
  for (const p of parts) {
    if (p.rowStart >= rows) continue;
    hs.set(p.hs, p.rowStart * cols);
    bd.set(p.bd, p.rowStart * cols);
  }
  return { cols, rows, step, hs, bd };
}

/**
 * Resolve with the milliseconds the browser has to spare, once it is next idle. A frame loop that leaves it no
 * idle time still gets an answer within about a frame, so the chart is always finished in a second or two.
 */
function nextIdle(): Promise<number> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback((d) => resolve(d.timeRemaining()), { timeout: 16 });
    else setTimeout(() => resolve(4), 0);
  });
}

/** Shade the relief from its fields: light from the north-west, hypsometric tints, contours and the bamboo
 * stipple. Painted a strip of rows at a time with a pause between strips, so that the chart never holds up a
 * frame. */
async function paintRelief(s: Sheet, f: Field): Promise<HTMLCanvasElement> {
  const gw = f.cols;
  const gh = f.rows;
  const { hs, bd } = f;
  const m = f.step;
  const n = gw * gh;

  // The tints span the 5th to the 98.5th percentile of the field, counted by histogram
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < n; k++) {
    const v = hs[k];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const BUCKETS = 2048;
  const range = Math.max(1e-3, hi - lo);
  const hist = new Uint32Array(BUCKETS);
  for (let k = 0; k < n; k++) hist[Math.min(BUCKETS - 1, ((hs[k] - lo) / range * BUCKETS) | 0)]++;
  const quantile = (q: number): number => {
    let acc = 0;
    for (let b = 0; b < BUCKETS; b++) {
      acc += hist[b];
      if (acc >= n * q) return lo + ((b + 0.5) / BUCKETS) * range;
    }
    return hi;
  };
  const h0 = quantile(0.05);
  const h1 = quantile(0.985);
  const span = Math.max(1, h1 - h0);

  // Light from the north-west, 42 degrees high — the convention that makes ridges read as ridges. The relief
  // is exaggerated 2.2x vertically for shading only: at true scale a 500 m basin is too flat to read.
  const LX = -0.55;
  const LY = 0.67;
  const LZ = -0.5;
  const EX = 2.2;

  const small = document.createElement('canvas');
  small.width = gw;
  small.height = gh;
  const sctx = small.getContext('2d')!;
  const out = sctx.createImageData(gw, gh);
  for (let j = 0; j < gh; ) {
    const idle = j === 0 ? 8 : await nextIdle();
    const budget = Math.min(8, Math.max(2, idle - 1));
    const start = performance.now();
    // Six rows at the very least, then as many more as fit in the idle time the browser reported
    const least = Math.min(gh, j + 6);
    for (; j < gh; j++) {
      const row = j * gw;
      const ju = Math.max(0, j - 1) * gw;
      const jd = Math.min(gh - 1, j + 1) * gw;
      for (let i = 0; i < gw; i++) {
        const k = row + i;
        const h = hs[k];
        const hr = hs[row + Math.min(gw - 1, i + 1)];
        const hd = hs[jd + i];
        const nx = ((hs[row + Math.max(0, i - 1)] - hr) / (2 * m)) * EX;
        const nz = ((hs[ju + i] - hd) / (2 * m)) * EX;
        const nlen = Math.hypot(nx, 1, nz);
        const shade = Math.max(0, (nx * LX + LY + nz * LZ) / nlen);
        // Flat ground sits at shade 0.67: above it a slope warms toward sunlit paper, below it cools into ink
        const sh = (shade - 0.67) / 0.33;
        let [r, g, b] = tintAt((h - h0) / span);
        let lit = 1;
        if (sh > 0) {
          const w = Math.min(0.5, sh * 0.5);
          r += (255 - r) * w;
          g += (250 - g) * w;
          b += (226 - b) * w;
        } else {
          const c = Math.max(-0.5, sh * 0.42);
          r *= 1 + c;
          g *= 1 + c * 0.88;
          b *= 1 + c * 0.74;
          lit = 1 + c;
        }
        // Cliff faces take an ink wash; every 6 m a contour is ruled, every fifth one heavier
        const slope = Math.hypot(nx, nz) / EX;
        let mul = 1 - Math.min(0.45, Math.max(0, slope - 0.35) * 0.9);
        const band = Math.floor((h - h0) / 6);
        if (band !== Math.floor((hr - h0) / 6) || band !== Math.floor((hd - h0) / 6)) mul *= band % 5 === 0 ? 0.6 : 0.76;
        const dens = bd[k];
        if (dens > 0.1) {
          // Bamboo sea: a green wash under a stippled leaf pattern
          const w = Math.min(0.62, dens * 0.7);
          r += (120 - r) * w;
          g += (162 - g) * w;
          b += (96 - b) * w;
          if (hash(i >> 1, j >> 1) < dens * 0.42) mul *= 0.8;
        }
        // Nothing on the sheet goes to black: the shaded side of the boundary massifs still shows the print
        mul = Math.max(mul, 0.34 / lit);
        const o = k * 4;
        out.data[o] = r * mul;
        out.data[o + 1] = g * mul;
        out.data[o + 2] = b * mul;
        out.data[o + 3] = 255;
      }
      if (j + 1 >= least && performance.now() - start >= budget) {
        j++;
        break;
      }
    }
  }
  sctx.putImageData(out, 0, 0);
  return small;
}

/** Mid-grey noise with a few long fibres, composited with "overlay" so it grains whatever is beneath it. */
function makeFibreTile(): HTMLCanvasElement {
  const size = 256;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const t = tile.getContext('2d')!;
  const img = t.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 128 + (Math.random() - 0.5) * 40;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  t.putImageData(img, 0, 0);
  t.strokeStyle = 'rgba(158, 158, 158, 0.55)';
  t.lineWidth = 1;
  for (let k = 0; k < 64; k++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const a = (Math.random() - 0.5) * 0.9;
    const len = 10 + Math.random() * 28;
    t.beginPath();
    t.moveTo(x, y);
    t.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
    t.stroke();
  }
  return tile;
}

/** Quadratic curve through the midpoints of a polyline: the hand-drawn sweep a chart gives its rivers and roads. */
function smoothPolyline(p: Pt[], steps = 8): Pt[] {
  if (p.length < 3) return p;
  const out: Pt[] = [p[0]];
  let ax = p[0][0];
  let ay = p[0][1];
  for (let i = 1; i < p.length - 1; i++) {
    const bx = (p[i][0] + p[i + 1][0]) / 2;
    const by = (p[i][1] + p[i + 1][1]) / 2;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      out.push([u * u * ax + 2 * u * t * p[i][0] + t * t * bx, u * u * ay + 2 * u * t * p[i][1] + t * t * by]);
    }
    ax = bx;
    ay = by;
  }
  out.push(p[p.length - 1]);
  return out;
}

function trace(g: CanvasRenderingContext2D, pts: Pt[], move: boolean): void {
  if (move) g.moveTo(pts[0][0], pts[0][1]);
  else g.lineTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
}

/** Closed outline of a line stroked with a width that varies along its length (a river that widens downstream). */
function ribbonPath(g: CanvasRenderingContext2D, line: Pt[], halfWidth: (t: number) => number): void {
  const n = line.length;
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(n - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const w = halfWidth(i / (n - 1));
    const ox = (-(b[1] - a[1]) / len) * w;
    const oy = ((b[0] - a[0]) / len) * w;
    left.push([line[i][0] + ox, line[i][1] + oy]);
    right.push([line[i][0] - ox, line[i][1] - oy]);
  }
  g.beginPath();
  trace(g, left, true);
  trace(g, right.reverse(), false);
  g.closePath();
}

function write(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, align: CanvasTextAlign, colour: string, halo = true): void {
  g.font = `${size}px ${FONT_SERIF}`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  if (halo) {
    g.lineJoin = 'round';
    g.strokeStyle = HALO;
    g.lineWidth = size * 0.3;
    g.strokeText(text, x, y);
  }
  g.fillStyle = colour;
  g.fillText(text, x, y);
}

/** Characters set wide apart on a common baseline: the way a chart names a whole region. */
function spaced(g: CanvasRenderingContext2D, text: string, cx: number, y: number, size: number, gap: number, colour: string): void {
  const total = text.length * size + (text.length - 1) * gap;
  let x = cx - total / 2 + size / 2;
  for (const ch of text) {
    write(g, ch, x, y, size, 'center', colour);
    x += size + gap;
  }
}

/** A walled compound under a tiled roof: the glyph for a settlement. */
function settlementPath(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath();
  g.moveTo(x - r, y - r * 0.15);
  g.lineTo(x - r * 0.62, y - r * 0.95);
  g.lineTo(x + r * 0.62, y - r * 0.95);
  g.lineTo(x + r, y - r * 0.15);
  g.closePath();
  g.moveTo(x - r * 0.6, y - r * 0.15);
  g.rect(x - r * 0.6, y - r * 0.15, r * 1.2, r * 0.9);
}

const SITE_LABEL: Record<string, { dx: number; dy: number; align: CanvasTextAlign }> = {
  guyue: { dx: 0, dy: -88, align: 'center' },
  xiong: { dx: 0, dy: -32, align: 'center' },
  bai: { dx: 34, dy: 4, align: 'left' },
  village: { dx: 32, dy: 4, align: 'left' },
};

const SITE_SIZE: Record<string, number> = { guyue: 16, xiong: 12, bai: 12, village: 11 };

/** A rectangle of the sheet, in sheet units. */
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function around(x: number, y: number, r: number): Box {
  return { x0: x - r, y0: y - r, x1: x + r, y1: y + r };
}

/** The paper a piece of lettering covers, halo included. */
function letterBox(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, align: CanvasTextAlign): Box {
  g.font = `${size}px ${FONT_SERIF}`;
  const w = g.measureText(text).width;
  const half = size * 0.66;
  const left = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  return { x0: left - 3, y0: y - half, x1: left + w + 3, y1: y + half };
}

/** Whether two rectangles stand clear of each other, with a little air between. */
function apart(a: Box, b: Box, gap = 3): boolean {
  return a.x0 >= b.x1 + gap || a.x1 <= b.x0 - gap || a.y0 >= b.y1 + gap || a.y1 <= b.y0 - gap;
}

/** How much of one rectangle lies over another. */
function overlap(a: Box, b: Box): number {
  return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
}

/** Where a name stands beside its mark: how far from the mark, and which way the text runs. */
interface LabelSpot {
  dx: number;
  dy: number;
  align: CanvasTextAlign;
}

/** Places for a name, tried in order: the one the chart gives it, then rings about the mark, to the right first
 * and then round, each far enough out that the text clears the mark. */
function placesAbout(first: LabelSpot): LabelSpot[] {
  const out: LabelSpot[] = [first];
  for (const r of [26, 46, 68, 94, 122]) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const c = Math.cos(a);
      const t = Math.sin(a);
      if (Math.abs(c) > 0.3) out.push({ dx: Math.sign(c) * Math.max(20, Math.abs(c) * r), dy: t * r * 0.6, align: c > 0 ? 'left' : 'right' });
      else out.push({ dx: 0, dy: t > 0 ? r + 12 : -(r + 12), align: 'center' });
    }
  }
  return out;
}

/** A named place's mark on the sheet. */
interface Mark {
  id: string;
  name: string;
  colour: string;
  x: number;
  y: number;
  r: number;
}

function nameColour(id: string): string {
  return id === 'fissure' ? '#8a5a12' : id === 'wolfDen' ? '#a23c28' : '#274a3a';
}

/** A hairline from a mark to the name that has had to stand away from it. */
function leader(g: CanvasRenderingContext2D, x: number, y: number, r: number, box: Box, colour: string): void {
  const nx = Math.min(Math.max(x, box.x0), box.x1);
  const ny = Math.min(Math.max(y, box.y0), box.y1);
  const dx = nx - x;
  const dy = ny - y;
  const d = Math.hypot(dx, dy);
  if (d < r + 22) return;
  const k = (d - 4) / d;
  g.strokeStyle = colour;
  g.globalAlpha = 0.5;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(x + (dx / d) * (r + 2), y + (dy / d) * (r + 2));
  g.lineTo(x + dx * k, y + dy * k);
  g.stroke();
  g.globalAlpha = 1;
}

let baseSheet: HTMLCanvasElement | null = null;
let printing: Promise<void> | null = null;
let failed = false;

/** Print the sheet at SHEET_PIXELS, working in sheet units throughout. */
async function buildBase(s: Sheet, f: Field): Promise<HTMLCanvasElement> {
  const sheet = document.createElement('canvas');
  sheet.width = Math.round(s.width * SHEET_PIXELS);
  sheet.height = Math.round(s.height * SHEET_PIXELS);
  const g = sheet.getContext('2d')!;
  g.setTransform(SHEET_PIXELS, 0, 0, SHEET_PIXELS, 0, 0);

  // Rice paper, then the relief printed on it, then the paper grain laid over both so terrain and sheet
  // share one surface
  g.fillStyle = PAPER;
  g.fillRect(0, 0, s.width, s.height);
  const relief = await paintRelief(s, f);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.globalAlpha = 0.94;
  g.drawImage(relief, s.ox, s.oy, relief.width * f.step * s.scale, relief.height * f.step * s.scale);
  g.globalAlpha = 1;
  grain(g, s);
  drawFurniture(g, s);
  return sheet;
}

/** Paper grain over all that is printed, then worn edges and a few tea stains. */
function grain(g: CanvasRenderingContext2D, s: Sheet): void {
  const fibre = makeFibreTile();
  g.globalCompositeOperation = 'overlay';
  g.globalAlpha = 0.6;
  g.fillStyle = g.createPattern(fibre, 'repeat')!;
  g.fillRect(0, 0, s.width, s.height);
  g.globalAlpha = 1;

  // Worn edges and a few tea stains
  const cx = s.width / 2;
  const cy = s.height / 2;
  const vig = g.createRadialGradient(cx, cy, s.height * 0.42, cx, cy, s.width * 0.72);
  vig.addColorStop(0, 'rgba(255, 255, 255, 1)');
  vig.addColorStop(1, 'rgba(188, 166, 126, 1)');
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = vig;
  g.fillRect(0, 0, s.width, s.height);
  g.globalCompositeOperation = 'source-over';
  const stains: [number, number, number][] = [
    [s.width * 0.2, s.height * 0.84, 170],
    [s.width * 0.79, s.height * 0.17, 130],
    [s.width * 0.46, s.height * 0.07, 100],
  ];
  for (const [x, y, r] of stains) {
    const st = g.createRadialGradient(x, y, r * 0.45, x, y, r);
    st.addColorStop(0, 'rgba(146, 104, 52, 0)');
    st.addColorStop(0.78, 'rgba(146, 104, 52, 0.08)');
    st.addColorStop(1, 'rgba(146, 104, 52, 0)');
    g.fillStyle = st;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

}

/** Everything printed on the sheet besides the relief: frame, waters, trails, settlements and the margins. */
function drawFurniture(g: CanvasRenderingContext2D, s: Sheet): void {
  const mapW = (WORLD.maxX - WORLD.minX) * s.scale;
  const mapH = (WORLD.maxZ - WORLD.minZ) * s.scale;

  // Frame
  g.strokeStyle = '#5a4530';
  g.lineWidth = 4;
  g.strokeRect(FRAME, FRAME, s.width - FRAME * 2, s.height - FRAME * 2);
  g.strokeStyle = 'rgba(90, 69, 48, 0.55)';
  g.lineWidth = 2;
  g.strokeRect(FRAME + 10, FRAME + 10, s.width - FRAME * 2 - 20, s.height - FRAME * 2 - 20);

  g.save();
  g.beginPath();
  g.rect(s.ox, s.oy, mapW, mapH);
  g.clip();

  // The stream from the rear-mountain falls down to the mortal village, widening as it goes
  const stream = smoothPolyline(STREAM_POINTS.map((p) => [s.px(p.x), s.py(p.z)] as Pt), 12);
  const halfW = (t: number): number => (3.9 + Math.sin(t * Math.PI * 3) * 0.65 + t * 1.15) * s.scale;
  g.lineJoin = 'round';
  ribbonPath(g, stream, (t) => halfW(t) + 5);
  g.fillStyle = 'rgba(70, 92, 80, 0.4)';
  g.fill();
  ribbonPath(g, stream, halfW);
  g.fillStyle = '#8fbfc0';
  g.fill();
  ribbonPath(g, stream, (t) => halfW(t) * 0.42);
  g.fillStyle = 'rgba(220, 240, 238, 0.78)';
  g.fill();
  // Falls: a fan of white threads where the water leaves the rear wall
  const fx = s.px(STREAM_POINTS[0].x);
  const fy = s.py(STREAM_POINTS[0].z);
  g.strokeStyle = '#f6fbf8';
  g.lineWidth = 3;
  g.lineCap = 'round';
  for (let k = -3; k <= 3; k++) {
    g.beginPath();
    g.moveTo(fx + k * 2.2, fy - 22);
    g.quadraticCurveTo(fx + k * 3.2, fy - 10, fx + k * 4.4, fy + 4);
    g.stroke();
  }
  write(g, '后山瀑布', fx + 48, fy + 2, 26, 'left', 'rgba(40, 84, 92, 0.95)');

  // Mountain trails: a paper halo keeps them legible over the relief
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const trailLines = TRAILS.map((tr) => smoothPolyline(tr.points.map((p) => [s.px(p.x), s.py(p.z)] as Pt), 8));
  g.strokeStyle = 'rgba(240, 226, 198, 0.6)';
  g.lineWidth = 8;
  for (const line of trailLines) {
    g.beginPath();
    trace(g, line, true);
    g.stroke();
  }
  g.strokeStyle = 'rgba(100, 66, 32, 0.9)';
  g.lineWidth = 3;
  g.setLineDash([13, 9]);
  for (const line of trailLines) {
    g.beginPath();
    trace(g, line, true);
    g.stroke();
  }
  g.setLineDash([]);

  // Regions
  const regionColour = 'rgba(47, 34, 22, 0.52)';
  spaced(g, '竹海', s.px(118), s.py(-30), 40, 26, regionColour);
  spaced(g, '前山', s.px(-130), s.py(-95), 40, 26, regionColour);
  spaced(g, '后山', s.px(40), s.py(-122), 40, 26, regionColour);
  g.restore();

  // Settlements
  for (const site of Object.values(SITES)) {
    const x = s.px(site.x);
    const y = s.py(site.z);
    settlementPath(g, x, y, SITE_SIZE[site.id] ?? 11);
    g.lineJoin = 'round';
    g.strokeStyle = HALO;
    g.lineWidth = 9;
    g.stroke();
    g.fillStyle = INK;
    g.fill();
    const spec = SITE_LABEL[site.id];
    write(g, site.name, x + spec.dx, y + spec.dy, 32, spec.align, 'rgba(47, 34, 22, 0.86)');
  }

  // Compass
  const ccx = (FRAME + s.ox) / 2;
  const ccy = s.oy + 96;
  g.strokeStyle = INK;
  g.lineWidth = 3;
  g.beginPath();
  g.arc(ccx, ccy, 48, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = 'rgba(47, 34, 22, 0.4)';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(ccx, ccy, 40, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = INK;
  g.beginPath();
  g.moveTo(ccx, ccy - 37);
  g.lineTo(ccx - 10, ccy);
  g.lineTo(ccx + 10, ccy);
  g.closePath();
  g.fill();
  g.strokeStyle = INK;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(ccx, ccy + 37);
  g.lineTo(ccx - 10, ccy);
  g.lineTo(ccx + 10, ccy);
  g.closePath();
  g.stroke();
  write(g, '北', ccx, ccy - 76, 34, 'center', INK);

  // Scale: 50 m ruled as fifteen zhang
  const barX = FRAME + 16;
  const barW = 50 * s.scale;
  const barY = s.height - PAD_Y - 44;
  g.strokeStyle = INK;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(barX, barY);
  g.lineTo(barX + barW, barY);
  g.stroke();
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(barX + barW / 2, barY - 9);
  g.lineTo(barX + barW / 2, barY + 9);
  g.moveTo(barX, barY - 9);
  g.lineTo(barX, barY + 9);
  g.moveTo(barX + barW, barY - 9);
  g.lineTo(barX + barW, barY + 9);
  g.stroke();
  write(g, '十五丈', barX + barW / 2, barY + 30, 24, 'center', INK);

  // Legend
  const lgx = FRAME + 20;
  let lgy = s.oy + 286;
  g.strokeStyle = '#8fbfc0';
  g.lineWidth = 7;
  g.beginPath();
  g.moveTo(lgx, lgy);
  g.lineTo(lgx + 48, lgy);
  g.stroke();
  write(g, '溪流', lgx + 64, lgy, 26, 'left', INK);
  lgy += 50;
  g.strokeStyle = 'rgba(100, 66, 32, 0.9)';
  g.lineWidth = 3;
  g.setLineDash([13, 9]);
  g.beginPath();
  g.moveTo(lgx, lgy);
  g.lineTo(lgx + 48, lgy);
  g.stroke();
  g.setLineDash([]);
  write(g, '山道', lgx + 64, lgy, 26, 'left', INK);
  lgy += 52;
  settlementPath(g, lgx + 24, lgy + 4, 11);
  g.fillStyle = INK;
  g.fill();
  write(g, '寨村', lgx + 64, lgy, 26, 'left', INK);
  lgy += 50;
  g.fillStyle = '#274a3a';
  g.beginPath();
  g.arc(lgx + 24, lgy, 7, 0, Math.PI * 2);
  g.fill();
  write(g, '景致', lgx + 64, lgy, 26, 'left', INK);
  lgy += 50;
  g.strokeStyle = VERMILION;
  g.lineWidth = 4.5;
  g.beginPath();
  g.arc(lgx + 24, lgy, 14, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = VERMILION;
  g.beginPath();
  g.arc(lgx + 24, lgy, 5.5, 0, Math.PI * 2);
  g.fill();
  write(g, '自身', lgx + 64, lgy, 26, 'left', INK);

  // Vertical title in the right margin, with a cinnabar seal beneath it
  const rx = s.ox + mapW;
  const titleX = rx + 94;
  let ty = s.oy + 76;
  for (const ch of '青茅山舆图') {
    write(g, ch, titleX, ty, 80, 'center', INK, false);
    ty += 92;
  }
  const sealY = ty + 22;
  const seal = 80;
  g.fillStyle = VERMILION;
  g.beginPath();
  g.roundRect(titleX - seal / 2, sealY, seal, seal, 7);
  g.fill();
  // A stamp is never solid: flecks of paper show through the ink
  g.fillStyle = 'rgba(244, 232, 207, 0.55)';
  for (let k = 0; k < 150; k++) {
    g.fillRect(titleX - seal / 2 + Math.random() * seal, sealY + Math.random() * seal, 1 + Math.random() * 3, 1 + Math.random() * 2);
  }
  const sealInk = '#f6ecd6';
  write(g, '古', titleX + 19, sealY + 22, 32, 'center', sealInk, false);
  write(g, '月', titleX + 19, sealY + 58, 32, 'center', sealInk, false);
  write(g, '藏', titleX - 19, sealY + 22, 32, 'center', sealInk, false);
  write(g, '本', titleX - 19, sealY + 58, 32, 'center', sealInk, false);

  // Colophon
  let colY = s.oy + 70;
  for (const ch of '南疆古月族地据寨中旧本摹绘') {
    write(g, ch, rx + 184, colY, 26, 'center', 'rgba(47, 34, 22, 0.7)', false);
    colY += 36;
  }
}

/** Print the sheet: the fields sampled on the worker cores, the relief shaded between frames, then the frame,
 * waters, settlements and margins. A chart that cannot be printed is reported and left bare. */
async function printSheet(s: Sheet): Promise<void> {
  try {
    let f: Field;
    try {
      const pool = new WorldWorkerPool(8);
      f = await sampleFieldInWorkers(s, pool).finally(() => pool.dispose());
    } catch {
      // No worker cores to be had: a coarser field on this thread, so that the chart is still printed
      f = sampleField(s, 0, fieldSize(s, 2).rows - 1, 2);
    }
    baseSheet = await buildBase(s, f);
  } catch (err) {
    failed = true;
    console.error('青茅山舆图 print failed', err);
  }
}

/** Paint the terrain sheet ahead of time so the first opening of the panel does not hitch: the fields are
 * sampled on the worker cores and the relief shaded between frames. Resolves once it is printed, and every
 * caller waiting for it shares the one printing. */
export function primeInkMap(): Promise<void> {
  if (baseSheet) return Promise.resolve();
  if (!printing) printing = printSheet(layout(SHEET_WIDTH, SHEET_HEIGHT));
  return printing;
}

let primed = false;

/** Prime the sheet once the game is under way, in idle time. */
export function scheduleInkMapPrime(): void {
  if (primed) return;
  primed = true;
  const run = (): void => {
    void primeInkMap();
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2000 });
  else setTimeout(run, 1200);
}

const LABELS: Record<string, LabelSpot> = {
  // Set for the whole village known at once: the names that have room stand beside their marks, the rest in the
  // clear ground about the village, and the chart keeps them clear of each other whatever is known
  guyue_gate: { dx: 22, dy: 26, align: 'left' },
  plaza: { dx: -22, dy: 44, align: 'right' },
  tower: { dx: 20, dy: -6, align: 'left' },
  academy: { dx: -12, dy: 30, align: 'right' },
  guChamber: { dx: -20, dy: 0, align: 'right' },
  shop: { dx: 0, dy: 36, align: 'center' },
  wineShop: { dx: 20, dy: -28, align: 'left' },
  springMouth: { dx: 22, dy: -6, align: 'left' },
  springAltar: { dx: 22, dy: 8, align: 'left' },
  bridge: { dx: 20, dy: 0, align: 'left' },
  hunterCamp: { dx: 10, dy: -34, align: 'center' },
  wolfDen: { dx: 0, dy: -22, align: 'center' },
  fissure: { dx: 22, dy: 0, align: 'left' },
};

/** Paint the whole map onto `canvas` for the current player position and knowledge. */
export function paintInkMap(canvas: HTMLCanvasElement, playerX: number, playerZ: number, landmarkIds: readonly string[], rumor = false): void {
  const s = layout(SHEET_WIDTH, SHEET_HEIGHT);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(SHEET_PIXELS, 0, 0, SHEET_PIXELS, 0, 0);
  if (baseSheet) {
    ctx.drawImage(baseSheet, 0, 0, s.width, s.height);
  } else {
    // The sheet is still being printed: the chart goes down on bare paper now, and again on the finished
    // sheet when it is ready, if the chart is still open
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, s.width, s.height);
    grain(ctx, s);
    drawFurniture(ctx, s);
    if (!failed) {
      void primeInkMap().then(() => {
        if (canvas.isConnected) paintInkMap(canvas, playerX, playerZ, landmarkIds, rumor);
      });
    }
  }

  // Names are set so that no two run together and none covers a mark, the player or the chart's own lettering:
  // each takes the place the chart gives it if that is free, otherwise the first free place in rings about its
  // mark, and is joined to the mark by a hairline when it has had to stand away from it
  const mapW = (WORLD.maxX - WORLD.minX) * s.scale;
  const mapH = (WORLD.maxZ - WORLD.minZ) * s.scale;
  const frame: Box = { x0: s.ox + 12, y0: s.oy + 12, x1: s.ox + mapW - 12, y1: s.oy + mapH - 12 };
  const taken: Box[] = [];
  for (const site of Object.values(SITES)) {
    const x = s.px(site.x);
    const y = s.py(site.z);
    const spec = SITE_LABEL[site.id];
    taken.push(around(x, y, (SITE_SIZE[site.id] ?? 11) * 1.2));
    taken.push(letterBox(ctx, site.name, x + spec.dx, y + spec.dy, 32, spec.align));
  }
  const falls = STREAM_POINTS[0];
  taken.push(letterBox(ctx, '后山瀑布', s.px(falls.x) + 48, s.py(falls.z) + 2, 26, 'left'));
  if (rumor && !landmarkIds.includes('fissure')) {
    taken.push(letterBox(ctx, '传闻有隐者遗藏', s.px(LANDMARKS.fissure.x) - 30, s.py(LANDMARKS.fissure.z) + 100, 24, 'center'));
  }
  const px = s.px(playerX);
  const py = s.py(playerZ);
  taken.push(around(px, py, 20));

  // Every mark is fixed on the sheet, so they all claim their paper before any name is set
  const marks: Mark[] = [];
  for (const id of Object.keys(LABELS)) {
    if (!landmarkIds.includes(id)) continue;
    const l: Landmark = LANDMARKS[id];
    marks.push({ id, name: l.name, colour: nameColour(id), x: s.px(l.x), y: s.py(l.z), r: id === 'fissure' ? 9 : 7 });
  }
  for (const m of marks) taken.push(around(m.x, m.y, m.r + 6));
  const set: { m: Mark; x: number; y: number; align: CanvasTextAlign; box: Box }[] = [];
  for (const m of marks) {
    let choice: { x: number; y: number; align: CanvasTextAlign; box: Box } | null = null;
    let least = Infinity;
    for (const spot of placesAbout(LABELS[m.id])) {
      const x = m.x + spot.dx;
      const y = m.y + spot.dy;
      const box = letterBox(ctx, m.name, x, y, 24, spot.align);
      if (box.x0 < frame.x0 || box.x1 > frame.x1 || box.y0 < frame.y0 || box.y1 > frame.y1) continue;
      if (taken.every((b) => apart(box, b))) {
        choice = { x, y, align: spot.align, box };
        break;
      }
      // A chart too crowded for every name still carries them all: over the least of what is taken
      const over = taken.reduce((sum, b) => sum + overlap(box, b), 0);
      if (over < least) {
        least = over;
        choice = { x, y, align: spot.align, box };
      }
    }
    if (!choice) continue;
    taken.push(choice.box);
    set.push({ m, ...choice });
  }

  // Hairlines first, so that none runs over a name; then the marks, then the names
  for (const n of set) leader(ctx, n.m.x, n.m.y, n.m.r, n.box, n.m.colour);
  for (const n of set) {
    ctx.fillStyle = n.m.colour;
    ctx.strokeStyle = HALO;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(n.m.x, n.m.y, n.m.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  for (const n of set) write(ctx, n.m.name, n.x, n.y, 24, n.align, n.m.colour);

  // A rumour, not knowledge: the old story points somewhere into the south-east bamboo, nowhere exact
  if (rumor && !landmarkIds.includes('fissure')) {
    const l = LANDMARKS.fissure;
    ctx.strokeStyle = 'rgba(138, 90, 18, 0.75)';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    ctx.arc(s.px(l.x) - 30, s.py(l.z) - 22, 92, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    write(ctx, '传闻有隐者遗藏', s.px(l.x) - 30, s.py(l.z) + 100, 24, 'center', '#8a5a12');
  }

  // The player: a vermilion ringed dot
  ctx.strokeStyle = VERMILION;
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(px, py, 14, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = VERMILION;
  ctx.beginPath();
  ctx.arc(px, py, 5.5, 0, Math.PI * 2);
  ctx.fill();
}
