// src/render/particles.worker.ts
// Dedicated background CPU thread simulating 4,200+ living Qingmao Mountain atmospheric particles in parallel
// with GPU rendering via double-buffered zero-copy Transferable Float32Arrays:
//   - 2,000 slanted mountain rain streaks
//   - 900 drifting emerald bamboo leaves falling gently through wind turbulence
//   - 700 dusk fireflies & valley spores
//   - 600 rising orange brazier/campfire/torch sparks

interface InitMsg {
  kind: 'init';
  rainCount: number;
  leafCount: number;
  moteCount: number;
  emberCount: number;
  emberSources: number[]; // flat [x, y, z, ...]
}

interface StepMsg {
  kind: 'step';
  dt: number;
  time: number;
  focusX: number;
  focusY: number;
  focusZ: number;
  wind: number;
  rainActive: number;
  // Returned buffers from main thread for zero-allocation double-buffering
  rainBuf: Float32Array;
  leafBuf: Float32Array;
  moteBuf: Float32Array;
  emberBuf: Float32Array;
}

let rainState: Float32Array;
let leafState: Float32Array; // [x, y, z, phase, fallSpd, driftSpd]
let moteState: Float32Array; // [ox, oy, oz, phase]
let emberState: Float32Array; // [srcIdx, age, life, vx, vy, vz]
let emberSrcs: Float32Array = new Float32Array(0);
let seed = 133791;

function rand(): number {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<InitMsg | StepMsg>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};

workerScope.onmessage = (ev: MessageEvent<InitMsg | StepMsg>) => {
  const msg = ev.data;
  if (msg.kind === 'init') {
    rainState = new Float32Array(msg.rainCount * 3);
    for (let i = 0; i < msg.rainCount; i++) {
      rainState[i * 3] = (rand() - 0.5) * 72;
      rainState[i * 3 + 1] = rand() * 32;
      rainState[i * 3 + 2] = (rand() - 0.5) * 72;
    }

    leafState = new Float32Array(msg.leafCount * 6);
    for (let i = 0; i < msg.leafCount; i++) {
      leafState[i * 6] = (rand() - 0.5) * 68;
      leafState[i * 6 + 1] = rand() * 14 + 0.5;
      leafState[i * 6 + 2] = (rand() - 0.5) * 68;
      leafState[i * 6 + 3] = rand() * Math.PI * 2;
      leafState[i * 6 + 4] = 0.75 + rand() * 0.9;
      leafState[i * 6 + 5] = 0.8 + rand() * 1.4;
    }

    moteState = new Float32Array(msg.moteCount * 4);
    for (let i = 0; i < msg.moteCount; i++) {
      moteState[i * 4] = (rand() - 0.5) * 62;
      moteState[i * 4 + 1] = 0.6 + rand() * 10;
      moteState[i * 4 + 2] = (rand() - 0.5) * 62;
      moteState[i * 4 + 3] = rand() * Math.PI * 2;
    }

    emberSrcs = new Float32Array(msg.emberSources);
    const srcCount = Math.max(1, Math.floor(emberSrcs.length / 3));
    emberState = new Float32Array(msg.emberCount * 6);
    for (let i = 0; i < msg.emberCount; i++) {
      const s = i % srcCount;
      emberState[i * 6] = s;
      emberState[i * 6 + 1] = rand() * 3.2;
      emberState[i * 6 + 2] = 1.6 + rand() * 2.2;
      emberState[i * 6 + 3] = (rand() - 0.5) * 0.65;
      emberState[i * 6 + 4] = 0.9 + rand() * 1.5;
      emberState[i * 6 + 5] = (rand() - 0.5) * 0.65;
    }
    workerScope.postMessage({ kind: 'ready' });
    return;
  }

  // Step all 4,200+ particles on background thread
  const dt = msg.dt;
  const t = msg.time;
  const { rainBuf, leafBuf, moteBuf, emberBuf } = msg;

  // 1. Slanted rain streaks
  if (msg.rainActive > 0.01) {
    const n = rainBuf.length / 3;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      rainState[i3] -= dt * (2.6 * msg.wind);
      rainState[i3 + 1] -= dt * 26.0;
      if (rainState[i3 + 1] < -2.5) {
        rainState[i3] = (rand() - 0.5) * 72;
        rainState[i3 + 1] = 30;
        rainState[i3 + 2] = (rand() - 0.5) * 72;
      }
      rainBuf[i3] = msg.focusX + rainState[i3];
      rainBuf[i3 + 1] = msg.focusY + rainState[i3 + 1];
      rainBuf[i3 + 2] = msg.focusZ + rainState[i3 + 2];
    }
  }

  // 2. Fluttering bamboo leaves spiraling through mountain breeze
  const leafN = leafBuf.length / 3;
  for (let i = 0; i < leafN; i++) {
    const s = i * 6;
    const ph = leafState[s + 3];
    const fall = leafState[s + 4];
    const drift = leafState[s + 5];
    leafState[s] += (Math.sin(t * 1.3 + ph) * 0.8 + 0.55 * msg.wind) * drift * dt;
    leafState[s + 1] -= fall * dt;
    leafState[s + 2] += Math.cos(t * 1.1 + ph * 1.4) * 0.7 * drift * dt;
    if (leafState[s + 1] < -1.5 || leafState[s] > 36 || leafState[s] < -36) {
      leafState[s] = (rand() - 0.5) * 68;
      leafState[s + 1] = 12 + rand() * 5;
      leafState[s + 2] = (rand() - 0.5) * 68;
    }
    const i3 = i * 3;
    leafBuf[i3] = msg.focusX + leafState[s];
    leafBuf[i3 + 1] = msg.focusY + leafState[s + 1];
    leafBuf[i3 + 2] = msg.focusZ + leafState[s + 2];
  }

  // 3. Dusk fireflies & mountain spores
  const moteN = moteBuf.length / 3;
  for (let i = 0; i < moteN; i++) {
    const s = i * 4;
    const ph = moteState[s + 3];
    const i3 = i * 3;
    moteBuf[i3] = msg.focusX + moteState[s] + Math.sin(t * 0.62 + ph) * 1.8;
    moteBuf[i3 + 1] = msg.focusY + moteState[s + 1] + Math.sin(t * 1.05 + ph * 1.7) * 0.85;
    moteBuf[i3 + 2] = msg.focusZ + moteState[s + 2] + Math.cos(t * 0.55 + ph) * 1.8;
  }

  // 4. Rising embers / torch sparks at fixed world braziers, torches, and campfires
  const srcCount = Math.floor(emberSrcs.length / 3);
  const emberN = emberBuf.length / 3;
  if (srcCount > 0) {
    for (let i = 0; i < emberN; i++) {
      const s = i * 6;
      emberState[s + 1] += dt;
      if (emberState[s + 1] >= emberState[s + 2]) {
        emberState[s + 1] = 0;
        emberState[s + 2] = 1.4 + rand() * 2.0;
        emberState[s + 3] = (rand() - 0.5) * 0.7;
        emberState[s + 4] = 0.85 + rand() * 1.45;
        emberState[s + 5] = (rand() - 0.5) * 0.7;
      }
      const age = emberState[s + 1];
      const src = emberState[s] * 3;
      const swirl = Math.sin(t * 3.5 + i * 0.7) * 0.25 * age;
      const i3 = i * 3;
      emberBuf[i3] = emberSrcs[src] + emberState[s + 3] * age + swirl + msg.wind * 0.18 * age;
      emberBuf[i3 + 1] = emberSrcs[src + 1] + emberState[s + 4] * age;
      emberBuf[i3 + 2] = emberSrcs[src + 2] + emberState[s + 5] * age;
    }
  }

  workerScope.postMessage(
    { kind: 'frame', rainBuf, leafBuf, moteBuf, emberBuf },
    [rainBuf.buffer, leafBuf.buffer, moteBuf.buffer, emberBuf.buffer],
  );
};
