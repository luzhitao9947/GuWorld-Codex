// The stream is one ribbon from Bai to the mortal village. Restrict this look to
// its upper, open reach; neither the plunge contact nor the bridge gets it.
// Along = WATER_VERT uv.y, across = distance to the existing ribbon edge.
export const BAI_RIVER_REACH = [0.056, 0.123, 0.313, 0.374] as const;
export const BAI_RIVER_BANK = [0.09, 0.28] as const;

const smooth = (a: number, b: number, value: number): number => {
  const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** CPU copy of the coverage envelope, for QA without setting up WebGL. */
export function baiRiverCoverage(along: number, across: number): number {
  const [in0, in1, out0, out1] = BAI_RIVER_REACH;
  return smooth(in0, in1, along) * (1 - smooth(out0, out1, along))
    * smooth(BAI_RIVER_BANK[0], BAI_RIVER_BANK[1], Math.min(across, 1 - across));
}

export const BAI_RIVER_REFLECTION = /* glsl */ `
uniform sampler2D uBaiSlopeMap;
uniform vec4 uBaiReach;
uniform vec2 uBaiBank;

float baiReachMask(float along, float bank) {
  return smoothstep(uBaiReach.x, uBaiReach.y, along)
       * (1.0 - smoothstep(uBaiReach.z, uBaiReach.w, along))
       * smoothstep(uBaiBank.x, uBaiBank.y, bank);
}

// A pair of flow-aligned, world-metre bands. Coarse folds keep continuity
// under the finer crests; the fine layer fades with the pixel footprint.
// This uses only the already cached RG slopes, never a picture of the water.
vec3 baiReflectRiver(vec2 metres, vec2 dx, vec2 dy, vec3 V, float day,
                     vec3 zenith, vec3 horizon, vec3 canopy, vec3 toSun, float waterClock) {
  const vec2 along = vec2(-0.3746, 0.9271);
  const vec2 crossFlow = vec2(0.9271, 0.3746);
  const mat2 frame = mat2(vec2(crossFlow.x, along.x), vec2(crossFlow.y, along.y));
  const mat2 fineTurn = mat2(0.9135, -0.4067, 0.4067, 0.9135);
  const vec2 bias = vec2(1.044, 1.040);
  vec2 xy = frame * metres;
  vec2 wx = frame * dx;
  vec2 wy = frame * dy;
  float footprint = max(length(dx), length(dy));
  float fine = 1.0 - smoothstep(0.040, 0.14, footprint);
  float coarse = 1.0 - smoothstep(0.10, 0.42, footprint);

  const vec2 broadScale = vec2(0.30, 0.57);
  vec2 wave = xy * broadScale + fract(vec2(0.011, -0.215) * waterClock);
  vec2 broad = textureGrad(uBaiSlopeMap, wave, wx * broadScale, wy * broadScale).rg * 2.0 - bias;
  const vec2 fineScale = vec2(0.74, 1.29);
  vec2 shear = xy + 0.18 * broad;
  vec2 fleck = (fineTurn * shear) * fineScale + vec2(0.39, 0.17)
             + fract(vec2(-0.08, -0.405) * waterClock);
  vec2 small = textureGrad(uBaiSlopeMap, fleck, (fineTurn * wx) * fineScale,
                           (fineTurn * wy) * fineScale).rg * 2.0 - bias;
  vec2 slope = clamp(broad * vec2(0.74, 1.01) * coarse
                  + (small * fineTurn) * (0.54 * fine), vec2(-0.89), vec2(0.89));
  vec2 worldSlope = crossFlow * slope.x + along * slope.y;
  vec3 n = normalize(vec3(worldSlope.x, 1.0, worldSlope.y));
  vec3 R = reflect(-V, n);
  float eye = clamp(V.y, 0.0, 1.0);
  float grazing = mix(0.62, 1.0, 1.0 - smoothstep(0.14, 0.65, eye));

  // The reflected ray must emerge through the opening above the dark canopy.
  // Broad folds tilt entire neighbouring patches; fine facets catch small
  // glints within and around those groups rather than isolated star points.
  float sky = smoothstep(0.075, 0.51, R.y);
  float zenithMix = smoothstep(0.38, 0.93, R.y);
  float valley = 0.86 + 0.14 * smoothstep(-0.82, 0.73, dot(R.xz, along));
  float group = smoothstep(-0.23, 0.32, broad.x * 0.49 + broad.y * 0.74
                                     - small.x * 0.23 * fine);
  float crest = pow(sky, 2.25) * (0.37 + group * 0.63) * grazing * valley;
  float edge = smoothstep(0.49, 0.94, sky * (0.70 + 0.30 * group)) * fine;
  float pin = pow(max(dot(R, normalize(toSun)), 0.0), 37.0) * day * 0.07;

  vec3 body = vec3(0.0055, 0.016, 0.013) + 0.54 * canopy;
  body *= 0.73 + 0.27 * (1.0 - group);
  vec3 openSky = mix(horizon, zenith, zenithMix * 0.70);
  vec3 lift = clamp(vec3(0.42, 0.61, 0.53) + openSky * vec3(0.38, 0.31, 0.36),
                    vec3(0.0), vec3(0.79, 0.88, 0.85));
  float energy = min(0.91, crest * 0.88 + edge * 0.19 + pin)
                 * mix(0.71, 1.0, day);
  return body + lift * energy;
}
`;
