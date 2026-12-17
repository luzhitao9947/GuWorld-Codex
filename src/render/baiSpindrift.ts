// White-clan falls only. The two overlapping curtains and the stream stay intact.
// Sample where they enter the height field once; the GPU advects the spray using
// the existing water clock. No new texture, per-frame uploads or simulation state.
import * as THREE from 'three';
import { Rng } from '../engine/rng';
import { heightAt } from '../engine/terrain';

const VERT = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec4 uHead[18]; // first nine real pairs of stream vertices: xyz, uv.y
varying vec2 vSun;

vec3 wet(int i) {
  vec4 pt = uHead[i];
  pt.y += sin(pt.w * 32.0 - uTime * 3.4) * 0.032
        + cos(float(i % 2) * 11.0 + uTime * 2.2) * 0.02;
  return pt.xyz;
}

// The interval around the headwater bends in Y. Following a straight line
// between endpoints here lets the foam float several pixels above the water.
vec3 onStream(float row, float across, vec2 offset) {
  int i = int(floor(row)) * 2;
  float t = fract(row);
  vec3 a = wet(i), b = wet(i + 1), c = wet(i + 2), d = wet(i + 3);
  bool first = t + across <= 1.0;
  vec3 along = first ? c - a : d - b;
  vec3 bank = first ? b - a : d - c;
  vec3 p = first ? a + along * t + bank * across
                 : d - along * (1.0 - t) - bank * (1.0 - across);
  return p + vec3(0.,0.022,0.) - normalize(bank) * offset.x - normalize(along) * offset.y;
}
attribute vec4 aStart;   // world, cycle offset
attribute vec4 aHit;     // first slope contact, cycles/s
attribute vec4 aBend;    // runoff waypoint OR trajectory bend, kind
attribute vec4 aEnd;     // world, noise seed
attribute vec4 aLook;    // half-width, half-length, opacity, shade
varying vec2 vLocal;
varying vec4 vLook;
void main() {
  float kind = aBend.w;
  float t = fract(aStart.w + uTime * aHit.w);
  float seed = aEnd.w;
  float fade = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.84, 1.0, t));
  vec3 p, tangent;
  vec2 size = aLook.xy;
  if (kind < 2.5) {
    // Accelerate along the bowed veil; travel down the rocks after the slope.
    // Kind 2 is turbulent whitewater which starts just above that contact.
    float q = kind < 1.5 ? t * (0.72 + 0.28 * t) : 0.46 + 0.54 * t;
    float first = min(1.0, q / 0.61);
    float second = max(0.0, (q - 0.61) / 0.39);
    vec3 start = mix(aStart.xyz, aHit.xyz, first);
    start.z += 1.66 * first * (1.0 - first);
    vec3 leg = mix(aHit.xyz, aBend.xyz, second);
    vec3 foot = mix(aBend.xyz, aEnd.xyz, second);
    p = start + mix(leg, foot, second) - aHit.xyz;
    tangent = (q < 0.61) ? aHit.xyz - aStart.xyz + vec3(0.,0.,1.66 - 3.32 * first) : foot - leg;
    p.x += (0.026 + 0.19 * second) * sin(15.0 * q + 93.0 * seed);
    size.y *= (0.74 + 0.58 * first) * (1.0 - 0.54 * second);
    size.x *= 1.0 + second * 0.72;
    // Preserve the width where the sheet enters the slope, then break into
    // narrower streams rather than stacking broad white discs all the way down.
    if (kind > 1.5) size.x *= 1.0 + 0.63 * (1.0 - smoothstep(0.0,0.14,abs(q - 0.61)));
    fade *= smoothstep(0.0, size.y, aStart.y - p.y);
  } else {
    // Ballistic ejections, rising eddies and foam sliding along the stream.
    p = mix(aStart.xyz, aEnd.xyz, t) + aBend.xyz * (4.0*t*(1.0-t));
    tangent = aEnd.xyz - aStart.xyz + aBend.xyz * (4.0 - 8.0*t);
    if (kind > 3.5) {
      size *= 0.55 + t * 1.23;
      fade *= 1.0 - smoothstep(0.45, 1.0, t);
    }
  }
  if (kind > 4.5) {
    // Foam packs (start row, end row, start across) in aHit, end across in aBend.x.
    p = onStream(mix(aHit.x,aHit.y,t), mix(aHit.z,aBend.x,t), position.xy * size);
  }
  vec4 mv = modelViewMatrix * vec4(p,1.);
  vec2 dir = (mat3(modelViewMatrix) * tangent).xy;
  dir = dot(dir,dir) > 0.00001 ? normalize(dir) : vec2(0.0,1.0);
  if (kind < 4.5) {
    if (kind > 3.5) dir = vec2(0.,1.);
    mv.xy += vec2(dir.y, -dir.x) * position.x * size.x + dir * position.y * size.y;
  }
  vec2 sun = (mat3(viewMatrix) * uSunDir).xy;
  vSun = vec2(dot(sun,vec2(dir.y,-dir.x)),dot(sun,dir));
  vLocal = position.xy;
  vLook = vec4(kind, seed, fade * aLook.z, aLook.w);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
uniform float uDay;
uniform sampler2D uNormalMap;
varying vec2 vSun;
varying vec2 vLocal;
varying vec4 vLook;
void main() {
  float kind = vLook.x;
  float seed = vLook.y;
  vec2 p = vLocal;
  // The existing water normals travel with the cluster, not with the screen.
  vec2 n = texture2D(uNormalMap, seed * vec2(17.3,34.1) + p * vec2(0.21,0.39)).rg - 0.5;
  float fine = (abs(kind - 1.0) < 0.5 || abs(kind - 3.0) < 0.5) ? 1.0 : 0.0;
  p.x *= kind < 3.5 ? 1.0 - p.y * 0.29 : 1.0;
  float d = length(p + n * mix(1.22,0.1,fine));
  float edge = 1.0 - smoothstep(0.82,1.0,max(abs(vLocal.x),abs(vLocal.y)));
  float alpha = (1.0 - smoothstep(mix(0.07,0.37,fine),1.0,d)) * edge * vLook.z;
  if (kind > 4.5) alpha *= 0.26 + 0.74 * smoothstep(-0.09,0.12,n.y + 0.4 * n.x);
  if (alpha < 0.004) discard;
  vec3 trough = mix(vec3(0.019,0.052,0.075), vec3(0.075,0.186,0.204), uDay);
  vec3 crest = mix(vec3(0.23,0.38,0.48), vec3(1.22,1.38,1.42), uDay);
  float shade = vLook.w + n.y * 0.28;
  if (kind > 1.5 && kind < 3.5) {
    // The real sun catches the leading edge of a minority of droplets.
    float rim = smoothstep(0.08,0.51,dot(vSun,p)) * uDay;
    if (kind < 2.5) {
      vec2 rill = texture2D(uNormalMap, vec2(seed * 16.4,seed * 3.4) + p * vec2(0.71,0.32)).rg - 0.5;
      float vein = smoothstep(-0.15,0.11,rill.x + 0.68*n.x);
      shade += (vein - 0.55) * 0.40;
      alpha *= 0.68 + 0.32 * vein;
      crest *= vec3(0.66,0.74,0.75);
    }
    float glint = rim * smoothstep(0.47,0.89,seed);
    shade += glint * 0.43;
    crest += vec3(0.34,0.31,0.21) * glint;
  }
  gl_FragColor = vec4(mix(trough,crest,clamp(shade,0.,1.)), alpha);
}
`;

type Veil = THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
type V = THREE.Vector3;
interface Lane { top: V; contact: V; bend: V; foot: V; across: number }

/** Interpolate the first few segments of the true ribbon; u=0 is the east bank. */
function ribbon(g: THREE.BufferGeometry, row: number, u: number) {
  const points = g.getAttribute('position');
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(points,i);
  const edge = (i: number) => at(i * 2).lerp(at(i * 2 + 1),u);
  const i = Math.floor(row);
  const p = edge(i).lerp(edge(i + 1), row - i);
  p.y += 0.063; // clear the original centimetre-scale vertex undulation
  return p;
}

/** Trace each emitting lane on the original 20-row arc, not on an invented cliff. */
function traceLane(veil: Veil, stream: THREE.BufferGeometry, x: number, across: number, r: Rng): Lane {
  const { widthSegments, heightSegments } = veil.geometry.parameters;
  const points = veil.geometry.getAttribute('position');
  const row = (i: number) => new THREE.Vector3().fromBufferAttribute(points, i * (widthSegments + 1)).add(veil.position).setX(x);
  const top = row(0);
  let lo = 0, hi = heightSegments;
  for (let step = 0; step < 12; step++) {
    const q = (lo + hi) / 2;
    const p = row(Math.floor(q)).lerp(row(Math.ceil(q)), q % 1);
    if (p.y > heightAt(p.x, p.z)) lo = q;
    else hi = q;
  }
  const contact = row(Math.floor(lo)).lerp(row(Math.ceil(lo)), lo % 1);
  const foot = ribbon(stream, r.range(0.3, 1.95), across);
  const bend = contact.clone().lerp(foot,0.42);
  bend.z += r.range(0.0, 0.72);
  bend.y = Math.max(bend.y, heightAt(bend.x,bend.z)) + r.range(0.3,1.2);
  return { top, contact, bend, foot, across };
}

function sprayGeometry(large: Veil, small: Veil, stream: THREE.BufferGeometry) {
  const r = new Rng(0x0ba1f411);
  const lanes: Lane[] = [];
  const min = small.position.x - small.geometry.parameters.width * 0.46;
  const max = large.position.x + large.geometry.parameters.width * 0.46;
  for (let i=0; i<72; i++) {
    const u = (i + r.range(0.18,0.82)) / 72;
    const x = min + (max - min) * u;
    const veil = x < large.position.x - large.geometry.parameters.width * 0.4 ? small : large;
    lanes.push(traceLane(veil, stream, x, 0.88 - 0.76 * u, r));
  }
  const starts: number[] = [], hits: number[] = [], bends: number[] = [], ends: number[] = [], looks: number[] = [];
  const box = new THREE.Box3();
  function emit(kind: number, from: V, hit: V, bend: V, end: V, rate: number, width: number, length: number,
                opacity: number, shade: number) {
    starts.push(from.x,from.y,from.z,r.next());
    hits.push(hit.x,hit.y,hit.z,rate);
    bends.push(bend.x,bend.y,bend.z,kind);
    ends.push(end.x,end.y,end.z,r.next());
    looks.push(width,length,opacity,shade);
    box.expandByPoint(from).expandByPoint(end);
    if (kind < 3) box.expandByPoint(hit).expandByPoint(bend);
    else box.expandByPoint(from.clone().add(bend)).expandByPoint(end.clone().add(bend));
  }
  const drift = (v: V, dx: number, dy: number, dz: number) => new THREE.Vector3(v.x+dx,v.y+dy,v.z+dz);
  // Broken blue-green undercurrents, descending white streamers, then denser broken
  // water running from the foot of the visible curtain over its sloping stone bed.
  for (const [kind,count] of [[0,720], [2,790], [1,930]]) {
    for (let i=0; i<count; i++) {
      const { top, contact, bend, foot } = lanes[i % lanes.length];
      const fine = kind === 1, run = kind === 2;
      const dx = r.range(-0.14,0.14);
      const z = r.range(0.03, fine ? 0.86 : 0.55);
      const lighter = fine || r.chance(run ? 0.59 : 0.53);
      emit(kind, drift(top,dx,0,z), drift(contact,dx,r.range(0.0,0.45),z),
        drift(bend,dx*2,r.range(-0.3,0.6),z), foot,
        run ? r.range(0.75,1.17) : r.range(0.36,0.59),
        fine ? r.range(0.036,0.082) : run ? r.range(0.085,0.255) : r.range(0.11,0.32),
        fine ? r.range(0.14,0.51) : run ? r.range(0.39,1.10) : r.range(0.54,1.72),
        fine ? r.range(0.51,0.90) : run ? r.range(0.46,0.80) : r.range(0.27,0.56),
        lighter ? r.range(0.74,1.0) : r.range(0.0,0.13));
    }
  }
  const zero = new THREE.Vector3();
  for (let i=0; i<232; i++) {
    const { across } = r.pick(lanes);
    const row = r.range(0.4,2.0), last = r.range(3.0,7.4);
    const to = 0.5 + (across-0.5)*0.86 + r.range(-0.07,0.07);
    const start = ribbon(stream,row,across), end = ribbon(stream,last,to);
    emit(5,start,new THREE.Vector3(row,last,across),new THREE.Vector3(to,0,0),end,
      r.range(0.32,0.71),r.range(0.13,0.56),r.range(0.13,0.36),r.range(0.46,0.80),r.range(0.42,0.92));
  }
  // Brief white caps and fine secondary ejecta at both impact regions.
  for (const [kind,count] of [[4,176],[3,920]]) {
    const cloud = kind === 4;
    for (let i=0; i<count; i++) {
      const lane = r.pick(lanes);
      const rock = r.chance(0.56);
      const start = rock ? drift(lane.contact,0,0.14,0.37) : lane.foot;
      const size = cloud ? r.range(0.36,1.05) : r.range(0.028,0.083);
      const reach = r.range(0.28,2.0);
      const end = drift(start, r.range(-1.16,1.16)*reach, cloud ? r.range(0.36,1.87) : rock ? -1.5*reach : -0.19, reach);
      const arc = new THREE.Vector3(0,cloud ? r.range(0.06,0.54) : 0.18 + r.next()**2 * 1.55,0);
      emit(kind, start,zero,arc,end,cloud ? r.range(0.42,0.81) : Math.sqrt(9.81/(8*arc.y)),
        size, size * (cloud ? r.range(0.55,0.95) : r.range(1.1,2.27)),
        cloud ? r.range(0.13,0.31) : r.range(0.47,0.94), r.range(cloud ? 0.43 : 0.76,1));
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0],3));
  g.setIndex([0,1,2, 0,2,3]);
  for (const [key,data] of Object.entries({aStart:starts, aHit:hits, aBend:bends, aEnd:ends, aLook:looks})) {
    g.setAttribute(key,new THREE.InstancedBufferAttribute(new Float32Array(data),4));
  }
  g.instanceCount = starts.length / 4;
  g.boundingBox = box.expandByScalar(3.0);
  g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  return g;
}

/** Small, opt-out-by-removal hook. Never retarget unrelated water when the rig changes. */
export function mountBaiSpindrift(group: THREE.Group) {
  if (group.getObjectByName('Bai.Spindrift')) return;
  const at = (x: number,z: number) => group.children.find((o): o is Veil =>
    o instanceof THREE.Mesh && o.geometry instanceof THREE.PlaneGeometry &&
    o.material instanceof THREE.ShaderMaterial && o.position.x === x && o.position.z === z);
  const large = at(128,-131), small = at(123.5,-130.4);
  const stream = group.children.find((o): o is THREE.Mesh<THREE.BufferGeometry,THREE.ShaderMaterial> =>
    o instanceof THREE.Mesh && o.material instanceof THREE.ShaderMaterial && !!o.material.uniforms.uFlowSpeed);
  if (!large || !small || !stream || large.material !== small.material || stream.geometry.attributes.position.count < 18) return;
  const { uDay,uTime,uNormalMap } = large.material.uniforms;
  const { uSunDir } = stream.material.uniforms;
  const { position, uv } = stream.geometry.attributes;
  if (!uDay || !uTime || !uNormalMap || !uSunDir || !uv || uv.count < 18) return;
  const uHead = { value: Array.from({length:18}, (_,i) =>
    new THREE.Vector4(position.getX(i),position.getY(i),position.getZ(i),uv.getY(i))) };
  const spray = new THREE.Mesh(sprayGeometry(large,small,stream.geometry),new THREE.ShaderMaterial({
    uniforms: { uDay,uTime,uNormalMap,uSunDir,uHead }, vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthTest: true, depthWrite: false,
  }));
  spray.name = 'Bai.Spindrift';
  spray.renderOrder = stream.renderOrder + 1;
  group.add(spray);
  // Preserve the original mist footprint and animation; reduce its milky veil so
  // that the splash reads against the rocks, especially in the moonlight.
  for (const card of group.children) {
    if (!(card instanceof THREE.Mesh) || !(card.geometry instanceof THREE.PlaneGeometry) ||
        !(card.material instanceof THREE.MeshBasicMaterial) || card.geometry.parameters.width !== 11 ||
        card.geometry.parameters.height !== 7.5 || !Number.isFinite(card.userData.baseY) ||
        card.position.z < -123 || card.position.z > -117) continue;
    const opacity = card.material.opacity;
    card.onBeforeRender = () => { card.material.opacity = opacity * (0.18 + 0.40 * uDay.value); };
  }
}
