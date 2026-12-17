import * as T from 'three';
import { describe, expect, it, vi } from 'vitest';
import * as textures from '../src/render/textures';
import { WaterRig } from '../src/render/water';
import { mountBaiSpindrift } from '../src/render/baiSpindrift';
import { heightAt } from '../src/engine/terrain';

function source() {
  const lib = {
    procedural: () => new T.Texture(),
    pbrMaterial: () => new T.MeshStandardMaterial(),
  } as unknown as textures.TextureLibrary;
  const normal = vi.spyOn(textures, 'waterNormal').mockReturnValue(new T.Texture());
  try {
    return new WaterRig(lib, { domElement: { height: 810 } } as T.WebGLRenderer);
  } finally { normal.mockRestore(); }
}
function fixture() {
  const rig = source();
  const children = rig.group.children.slice();
  const materials = children.filter((n): n is T.Mesh => n instanceof T.Mesh).map(m => ({
    obj:m, material:m.material, geometry:m.geometry, position:m.position.clone(),
    before:m.onBeforeRender, points:m.geometry.attributes.position.array.slice(),
  }));
  mountBaiSpindrift(rig.group);
  const spray = rig.group.getObjectByName('Bai.Spindrift') as T.Mesh<T.InstancedBufferGeometry,T.ShaderMaterial>;
  return { rig, children, materials, spray };
}

describe('Bai spindrift on the original WaterRig', () => {
  it('leaves both sheets, the stream, crystals, spring shaders and every original vertex in place', () => {
    const { rig, children, materials, spray } = fixture();
    expect(rig.group.children.length).toBe(children.length + 1);
    expect(spray.parent).toBe(rig.group);
    for (const rec of materials) {
      expect(rec.obj.material).toBe(rec.material);
      expect(rec.obj.geometry).toBe(rec.geometry);
      expect(rec.obj.position.equals(rec.position)).toBe(true);
      expect(rec.obj.geometry.attributes.position.array.every((n,i) => n === rec.points[i])).toBe(true);
    }
    expect(materials.filter(m=>m.obj.onBeforeRender!==m.before)).toHaveLength(12);
    expect(materials.filter(m=>m.obj.onBeforeRender!==m.before).every(m =>
      m.obj.geometry instanceof T.PlaneGeometry && m.obj.geometry.parameters.width === 11 &&
      m.obj.geometry.parameters.height === 7.5 && m.obj.position.z < -117)).toBe(true);
    for (const [index,width] of [[1,9.6],[2,4.6]]) {
      const sheet = children[index] as T.Mesh<T.PlaneGeometry,T.ShaderMaterial>;
      expect(sheet.geometry.parameters.width).toBe(width);
      expect(sheet.geometry.parameters.height).toBeCloseTo(22.64170079,6);
      expect(sheet.geometry.attributes.position.count).toBe(231);
      for (const u of ['uDay','uTime','uNormalMap']) expect(spray.material.uniforms[u]).toBe(sheet.material.uniforms[u]);
    }
  });

  it('uses one deterministic, culled and depth-tested batch above the existing ribbon', () => {
    const x = fixture(), y = fixture();
    mountBaiSpindrift(x.rig.group);
    expect(x.rig.group.children.length).toBe(y.rig.group.children.length);
    expect(x.spray.renderOrder).toBeGreaterThan(x.children[0].renderOrder);
    expect(x.spray.material.depthTest && !x.spray.material.depthWrite).toBe(true);
    expect(x.spray.frustumCulled).toBe(true);
    expect(x.spray.geometry.boundingSphere!.radius).toBeLessThan(26);
    expect(x.spray.geometry.instanceCount).toBeLessThan(4096);
    for (const [key,attr] of Object.entries(x.spray.geometry.attributes)) {
      const other = y.spray.geometry.attributes[key].array;
      expect(attr.array.every((a,i) => Number.isFinite(a) && a===other[i])).toBe(true);
    }
    const empty = new T.Group();
    expect(() => mountBaiSpindrift(empty)).not.toThrow();
    expect(empty.children).toHaveLength(0);
  });

  it('covers the full fall and the creek head, not the banks or downstream', () => {
    const { spray } = fixture();
    const { aStart:s, aHit:h, aBend:b, aEnd:e } = spray.geometry.attributes;
    const kind = new Set<number>(), lanes = new Set<number>();
    const xyz = new T.Vector3();
    let inside = true, worst = 0, longest = -Infinity;
    for (let i=0; i<s.count; i++) {
      kind.add(b.getW(i));
      for (const attr of [s,e]) {
        xyz.fromBufferAttribute(attr,i);
        inside &&= spray.geometry.boundingBox!.containsPoint(xyz) && spray.geometry.boundingSphere!.containsPoint(xyz);
        inside &&= xyz.x>117 && xyz.x<137 && xyz.z< -115 && xyz.z> -132 && h.getW(i)>0;
      }
      if (b.getW(i)<3 && i<72) {
        lanes.add(Math.floor(s.getX(i)));
        worst = Math.max(worst, Math.abs(h.getY(i)-heightAt(h.getX(i),h.getZ(i))));
      }
      if (b.getW(i)===5) longest = Math.max(longest,e.getZ(i));
    }
    expect(inside).toBe(true);
    expect(lanes.size).toBeGreaterThanOrEqual(11);
    expect(kind.size).toBe(6);
    expect(worst).toBeLessThan(3.5); // includes per-particle forward scattering above the height field
    expect(longest).toBeLessThan(-115.5);
    expect(longest).toBeGreaterThan(-117.5);
  });

  it('takes slope lighting and the first nine pairs of foam anchors from the unmodified ribbon', () => {
    const { children, spray } = fixture();
    const stream = children[0] as T.Mesh<T.BufferGeometry,T.ShaderMaterial>;
    const { uHead,uSunDir } = spray.material.uniforms;
    const { position:p,uv } = stream.geometry.attributes;
    expect(uSunDir).toBe(stream.material.uniforms.uSunDir);
    expect(uHead.value).toHaveLength(18);
    for (let i=0; i<18; i++) {
      expect(uHead.value[i].toArray()).toEqual([p.getX(i),p.getY(i),p.getZ(i),uv.getY(i)]);
      expect(uv.getX(i)).toBe(i%2);
    }
    const { aHit:h,aBend:b } = spray.geometry.attributes;
    for (let i=0; i<h.count; i++) {
      if (b.getW(i)!==5) continue;
      expect(0<=h.getX(i) && h.getX(i)<h.getY(i) && h.getY(i)<8).toBe(true);
      expect(0<h.getZ(i) && h.getZ(i)<1 && 0<b.getX(i) && b.getX(i)<1).toBe(true);
    }
  });

  it('responds to the real water clock and attenuates old haze at night, with no accumulation', () => {
    const { rig, children, spray } = fixture();
    const sky = { sunSpot:new T.Vector4(), sunDir:new T.Vector3(0,1,0), sunColor:new T.Color(),
      dayWeight:1, zenith:new T.Color(), horizon:new T.Color(), canopy:new T.Color() };
    const camera = new T.PerspectiveCamera();
    const mist = children[3] as T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
    const levels = [];
    for (const day of [1,0,1]) {
      sky.dayWeight = day;
      rig.update(1/30,camera,sky);
      mist.onBeforeRender({} as T.WebGLRenderer,new T.Scene(),camera,mist.geometry,mist.material,new T.Group());
      levels.push(mist.material.opacity);
      expect(spray.material.uniforms.uTime.value).toBeCloseTo(levels.length/30,9);
      expect(spray.material.uniforms.uDay.value).toBe(day);
    }
    expect(levels[0]).toBe(levels[2]);
    expect(levels[0]).toBeGreaterThan(levels[1]);
    expect(levels[0]).toBeLessThan(0.36);
  });
});
