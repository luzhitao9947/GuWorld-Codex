// src/render/layers.ts
// Render-layer contract shared by every rig.
//   Layer 0 — solids that take ambient occlusion.
//   Layer 1 — foliage cards: they render in the colour and shadow passes but skip the AO pre-pass.
//   Layer 2 — the overlay: drawn by the atmosphere pass after aerial perspective, so unlit emissive effects keep
//             their own brightness instead of taking the fog of whatever lies behind them.

import * as THREE from 'three';

export const SCENE_LAYERS = (1 << 0) | (1 << 1);
export const OVERLAY_LAYER = 2;
export const OVERLAY_LAYERS = 1 << OVERLAY_LAYER;
/** Above the atmosphere quad and every ordinary transparent object. */
export const OVERLAY_RENDER_ORDER = 1e6;

/** Put an object and everything under it on the overlay layer. */
export function markOverlay(obj: THREE.Object3D): void {
  obj.layers.set(OVERLAY_LAYER);
  obj.renderOrder = OVERLAY_RENDER_ORDER;
  for (const c of obj.children) markOverlay(c);
}
