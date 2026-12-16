import * as THREE from 'three';
import { calibration } from './v01LidCalibration';

/**
 * Viewer-only correction for the frozen V01 import. The original Q01 first-bend
 * color bakes include the neutral lids' accessibility. These two shells rotate;
 * the lids don't. Pigment comes from the unchanged calibrated stroma maps via
 * artist-baked transfer coordinates. Only the estimated attenuation is evaluated
 * in a stationary, eye-centred head chart. Not refraction, nor dynamic lid AO.
 */
type Shell = THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
type Side = keyof typeof calibration;

function data(blob: string, w: number, h: number, single: boolean): THREE.Texture {
  const a = Uint8Array.from(atob(blob), c => c.charCodeAt(0));
  if (a.length !== w * h * (single ? 1 : 4)) throw new Error('Invalid V01 transfer table');
  // Raw coefficients, not color samples. Do not roundtrip through a canvas.
  // ImageData keeps the browser-only inspection pass out of the game's Three exports.
  const pixels = new ImageData(w, h);
  if (single) {
    for (let i = 0; i < a.length; ++i) {
      pixels.data[i * 4] = a[i];
      pixels.data[i * 4 + 3] = 255;
    }
  } else pixels.data.set(a);
  const t = new THREE.Texture(pixels);
  t.flipY = false;
  t.name = single ? 'Lid accessibility' : 'Stroma first bend';
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

const vertex = /* glsl */ `
  uniform highp sampler2D fyStromaUV;
  uniform mat4 fyLocal;
  uniform vec2 fyXRange;
  varying vec4 fyRadial;
  varying vec3 fyPigment;
`;
const project = /* glsl */ `
  #include <uv_vertex>
  // WebGL2 indexed draw: gl_VertexID addresses this exact import's vertex table.
  vec4 fyPair = texelFetch(fyStromaUV, ivec2(gl_VertexID, 0), 0);
  fyPigment.xy = (fyPair.rb + 256.0 * fyPair.ga) / 257.0;
  fyPigment.z = (position.x - fyXRange.x) * fyXRange.y;
  vec3 fyR = mat3(fyLocal) * position;
  fyRadial = vec4(fyR, dot(fyR, fyR));
`;
const fragment = /* glsl */ `
  uniform highp sampler2D fyLidField, fyEyeAlbedo;
  uniform float fyMotion;
  varying vec4 fyRadial;
  varying vec3 fyPigment;
`;
const transfer = /* glsl */ `
  vec4 fyResolved = texture2D(map, vMapUv);
  if (fyMotion > 0.0) {
    // Lambert azimuthal chart of a direction in the parent (head) basis.
    vec3 fyD = normalize(fyRadial.xyz);
    vec2 fyQ = fyD.xy * inversesqrt(max(2.0 * (1.0 + fyD.z), 1.e-7));
    float fyAtt = texture2D(fyLidField, 0.5 + fyQ / vec2(1.8, 0.9)).r;
    // Native Perilimbal warmth ramp belongs to the eye, not to the face.
    float fyT = clamp((abs(fyPigment.z - 0.5) - 0.216) / 0.228, 0.0, 1.0);
    vec3 fyTone = mix(vec3(1.0), vec3(1.0, 0.50888175, 0.46778405), fyT);
    vec3 fyBase = texture2D(fyEyeAlbedo, fyPigment.xy).rgb * fyTone;
    // At a grazing AA edge, a covered sample need not contain the pixel
    // centre. For any *interior* interpolation, convexity guarantees
    // |sum(w*r)|^2 <= sum(w*|r|^2), even with perspective-correct weights.
    // Fall back to the native sample only on proven extrapolation. Use
    // squared millimetres for this metre-scale asset; fade across 0.25 to 1.
    // No dependence on screen size, face angle, clip time or pixel mask.
    float fyExcess = 1.e6 * (dot(fyRadial.xyz, fyRadial.xyz) - fyRadial.w);
    float fyTrust = 1.0 - smoothstep(0.25, 1.0, fyExcess);
    fyResolved.rgb = mix(fyResolved.rgb, fyBase * (fyAtt * fyAtt), fyMotion * fyTrust);
  }
  diffuseColor *= fyResolved;
`;

function pair(root: THREE.Object3D, key: Side, count: number) {
  const find = (name: string) => root.children.find(n =>
    (n as Shell).isMesh && (n as Shell).material?.name === name) as Shell | undefined;
  const outer = find('C01_Cornea | Q01_Shell' + key);
  const inner = find('C01_Iris_Brown | Q01_Stroma' + key);
  if (!outer || !inner || !outer.material.isMeshPhysicalMaterial ||
      outer.geometry.index?.count !== 1470 || outer.geometry.attributes.position.count !== count ||
      outer.material.map?.channel !== 1 || inner.material.map?.channel !== 0 ||
      outer.material.map.name !== 'Cornea_O01_' + key || inner.material.map.name !== 'Iris_O01_' + key ||
      inner.material.map.colorSpace !== THREE.SRGBColorSpace || outer.material.transmission !== 0) return;
  return { outer, pigment: inner.material.map, key, count };
}

function bind({ outer, pigment, key, count }: NonNullable<ReturnType<typeof pair>>) {
  const material = outer.material;
  const box = new THREE.Box3().setFromBufferAttribute(outer.geometry.getAttribute('position') as THREE.BufferAttribute);
  const table = calibration[key];
  const uv = data(table.pigmentUV, count, 1, false);
  const field = data(table.angleAO, 192, 96, true);
  const rest = outer.quaternion.clone().normalize(), q = new THREE.Quaternion();
  const motion = { value: 0 };
  const uniforms = {
    fyStromaUV: { value: uv }, fyEyeAlbedo: { value: pigment }, fyLidField: { value: field },
    fyLocal: { value: outer.matrix }, fyMotion: motion,
    fyXRange: { value: new THREE.Vector2(box.min.x, 1 / (box.max.x - box.min.x)) },
  };
  const previous = {
    onBeforeRender: material.onBeforeRender,
    onBeforeCompile: material.onBeforeCompile,
    customProgramCacheKey: material.customProgramCacheKey,
  };
  material.onBeforeRender = function (...args) {
    previous.onBeforeRender.apply(this, args);
    // No clip-name or time branch. Smooth at rest, independent of playback direction.
    // V01 plays either gaze or blink. Neutral and each independent blink keep their
    // original map, including the known limits of static lid shading during blinks.
    const angle = rest.angleTo(q.copy(outer.quaternion).normalize());
    motion.value = THREE.MathUtils.smoothstep(angle, 1e-5, THREE.MathUtils.degToRad(2));
  };
  material.onBeforeCompile = function (shader, renderer) {
    previous.onBeforeCompile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = vertex + shader.vertexShader.replace('#include <uv_vertex>', project);
    shader.fragmentShader = fragment + shader.fragmentShader.replace('#include <map_fragment>', transfer);
  };
  material.customProgramCacheKey = () => 'FY.V01.lid-transfer.2c';
  material.needsUpdate = true;
  const unbind = () => {
    material.removeEventListener('dispose', unbind);
    Object.assign(material, previous);
    uv.dispose(); field.dispose();
    material.needsUpdate = true;
  };
  material.addEventListener('dispose', unbind);
  return unbind;
}

/** Loading a different file or selecting a stock preset disposes the two tables. */
export function installV01LidTransfer(root: THREE.Object3D) {
  const a = pair(root, 'Plus', 268), b = pair(root, 'Minus', 256);
  if (!a || !b) return;
  const unbindA = bind(a);
  try {
    const unbindB = bind(b);
    return () => { unbindA(); unbindB(); };
  } catch (error) {
    unbindA(); throw error;
  }
}
