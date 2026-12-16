/** Earth Store Flower material; one world-only material on the unchanged eight radial
 * sepals. Broad growth ribs, divided leathery bracts and warm inner membrane.
 * No texture UUIDs, GPU noise state or additional lights. Coordinates remain on the
 * moving tissue when the original hinges open.
 */
import * as THREE from 'three';

const swatch = (hex: number) => 'vec3(' + new THREE.Color(hex).toArray().map(v => v.toFixed(6)).join(',') + ')';
const ROOT = swatch(0x704320);
const RIND = swatch(0xb27b42);
const FALL = swatch(0xa16634);
const VEIN = swatch(0xd7a054);
const MEMBRANE = swatch(0xebcf91);
const PITH = swatch(0xb58842);

const TISSUE = /* glsl */ `
varying vec3 vWineTissue;

float wineBranch(float p, float t, float start, float lean, float join) {
  float bend = start + lean * p + (0.088 + 0.045 * start) * p * p;
  float d = abs(t - bend);
  return (1.0 - smoothstep(0.007, 0.032, d))
       * smoothstep(0.025, 0.16, p) * (1.0 - smoothstep(join - 0.22, join, p));
}

vec4 wineSurface(vec3 tissue) {
  float t = clamp(tissue.y, 0.0, 1.0);
  float inner = clamp(tissue.z, 0.0, 1.0);
  float s = tissue.x + 0.063 * sin(7.1 * t) * sin(3.14159 * t);
  float u = abs(s);
  float lr = step(0.0, s);
  float ribs = wineBranch(u, t, 0.14 + 0.017 * lr, 0.32, 0.91)
             + wineBranch(u, t, 0.32 + 0.031 * lr, 0.22, 0.88)
             + wineBranch(u, t, 0.49 + 0.004 * lr, 0.19, 0.92)
             + wineBranch(u, t, 0.64 - 0.026 * lr, 0.12, 0.79)
             + wineBranch(u, t, 0.77 - 0.012 * lr, 0.052, 0.61);
  ribs = min(1.0, ribs);
  float rail = 1.0 - smoothstep(0.027, 0.121, u);
  float rim = smoothstep(0.73, 0.96, u);
  float taper = smoothstep(0.11, 0.82, t);
  float grain = sin(14.2 * s + 11.1 * t + 0.56 * cos(25.3 * t))
              * sin(21.1 * t - 2.7 * s) * 0.50 + sin(36.4 * s - 6.3 * t) * 0.24;
  // Fine non-random fibrils: fade before their screen footprint aliases.
  float phase = s * 53.0 + 0.7 * sin(t * 30.3) + 0.22 * sin(t * 71.0);
  float fiber = (1.0 - smoothstep(0.36, 1.25, fwidth(phase))) * sin(phase)
              * (0.62 + 0.38 * cos(t * 29.0 + s * 8.0));

  vec3 bark = mix(${ROOT}, ${RIND}, clamp(0.09 + taper * 0.90 + grain * 0.14, 0.0, 1.0));
  bark = mix(bark, ${FALL}, min(0.7, rim * 0.36 + ribs * 0.27));
  bark = mix(bark, ${VEIN}, clamp(0.26 * rail + 0.12 * smoothstep(0.88, 1.0, t), 0.0, 1.0));
  vec3 lining = mix(${PITH}, ${MEMBRANE}, clamp(0.24 + taper * 0.58 + 0.14 * grain + rail * 0.13, 0.0, 1.0));
  lining = mix(lining, ${PITH}, 0.31 * ribs + 0.26 * rim);
  vec3 col = mix(bark, lining, inner) * (1.0 + 0.043 * fiber);
  float relief = 0.0048 * rail + (0.0036 + 0.0028 * inner) * ribs - 0.0029 * rim
                + grain * 0.0024;
  return vec4(col, relief);
}

vec3 wineTissueNormal(vec3 surface, vec3 prior, float layer, float face) {
  vec3 sx = dFdx(surface), sy = dFdy(surface);
  vec3 r1 = cross(sy, prior), r2 = cross(prior, sx);
  float det = dot(sx, r1) * face;
  vec3 change = sign(det) * (dFdx(layer) * r1 + dFdy(layer) * r2);
  // Keep grazing/silhouette fragments from producing singular perturbations.
  float cap = max(abs(det), 1e-12);
  change *= min(1.0, 0.36 * cap / max(length(change), 1e-12));
  return normalize(cap * prior - change);
}
`;

export function wineTissueMaterial(): THREE.MeshPhysicalMaterial {
  // Existing light at the vase supplies highlights; the bract pigment does not emit a gleaming silhouette.
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 1, metalness: 0, specularIntensity: 0.36, clearcoat: 0,
    emissive: 0x62310f, emissiveIntensity: 0.29,
  });
  material.customProgramCacheKey = () => 'heritage-h02-earth-store-tissue-v1';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 wineTissue;\nvarying vec3 vWineTissue;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWineTissue = wineTissue;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + TISSUE)
      .replace('#include <color_fragment>',
        '#include <color_fragment>\nvec4 wineLayer = wineSurface(vWineTissue);\ndiffuseColor.rgb *= wineLayer.rgb;')
      .replace('#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor *= clamp(0.89 - vWineTissue.z * 0.08 + 7.5 * wineLayer.a, 0.75, 0.96);')
      .replace('#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = wineTissueNormal(-vViewPosition, normal, wineLayer.a, faceDirection);');
  };
  return material;
}
