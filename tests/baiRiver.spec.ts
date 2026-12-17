import * as T from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BAI_RIVER_BANK, BAI_RIVER_REACH, baiRiverCoverage } from '../src/render/baiRiver';
import { WaterRig } from '../src/render/water';
import { mountBaiSpindrift } from '../src/render/baiSpindrift';
import * as textures from '../src/render/textures';

function fixture() {
  const normalMap = new T.Texture();
  const ownedSlopes = new T.Texture();
  const lib = {
    procedural: () => new T.Texture(),
    pbrMaterial: () => new T.MeshStandardMaterial({ normalMap: ownedSlopes }),
  } as unknown as textures.TextureLibrary;
  const mock = vi.spyOn(textures, 'waterNormal').mockReturnValue(normalMap);
  try {
    const rig = new WaterRig(lib, { domElement: { height: 810 } } as T.WebGLRenderer);
    return { rig, normalMap, ownedSlopes };
  } finally { mock.mockRestore(); }
}

describe('bounded original Bai-river reflection reach', () => {
  it('does not touch the original eight-row splash or under-bridge/downstream stretches', () => {
    for (let row = 0; row <= 150; row++) {
      const w = baiRiverCoverage(row / 150, 0.5);
      if (row <= 8 || row >= 57) expect(w).toBe(0);
      if (row >= 19 && row <= 46) expect(w).toBe(1);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThanOrEqual(1);
    }
    for (let x=0; x<=100; x++) {
      const w=baiRiverCoverage(0.2,x/100);
      if (x<=9 || x>=91) expect(w).toBeCloseTo(0,12);
      expect(w).toBeCloseTo(baiRiverCoverage(0.2,1-x/100),12);
    }
    for (const t of BAI_RIVER_REACH) {
      const a=baiRiverCoverage(t-1e-5,.5);
      const b=baiRiverCoverage(t+1e-5,.5);
      expect(a).toBeCloseTo(b,5);
    }
  });

  it('keeps one ribbon with its original alpha, water clock, bank scales and existing texture objects', () => {
    const { rig, normalMap, ownedSlopes } = fixture();
    const stream = rig.group.children[0] as T.Mesh<T.BufferGeometry,T.ShaderMaterial>;
    const fall = rig.group.children.slice(1,3) as T.Mesh<T.PlaneGeometry,T.ShaderMaterial>[];
    const u = stream.material.uniforms;
    expect(stream.renderOrder).toBe(2);
    expect(stream.material.transparent).toBe(true);
    expect(stream.material.depthWrite).toBe(false);
    expect(stream.material.side).toBe(T.DoubleSide);
    expect(stream.geometry.getAttribute('position').count).toBe(302);
    expect(stream.geometry.getIndex()?.count).toBe(900);
    for (const [i,w] of [9.6,4.6].entries()) expect(fall[i].geometry.parameters.width).toBe(w);
    expect(u.uBaiSlopeMap.value).toBe(ownedSlopes);
    expect(u.uNormalMap.value).toBe(normalMap);
    expect(u.uBaiReach.value.toArray()).toEqual([...BAI_RIVER_REACH]);
    expect(u.uBaiBank.value.toArray()).toEqual([...BAI_RIVER_BANK]);
    expect(u.uFlowSpeed.value).toBe(0.72);
    expect(stream.material.fragmentShader).toContain('float alpha = bankAlpha * clamp(0.3 + fresnel * 0.9 + depthCenter * 0.18 + brokenFoam * 0.25, 0.0, 0.95);');
    expect(stream.material.fragmentShader).toContain('col = mix(col, bai, baiAmount);');
    expect(fall.every(m=>!m.material.fragmentShader.includes('baiReflectRiver') &&
      !m.material.uniforms.uBaiSlopeMap && m.material.uniforms.uNormalMap.value===normalMap)).toBe(true);

    let spring: T.ShaderMaterial|undefined;
    rig.group.traverse(o=>{
      if (o instanceof T.Mesh && o.material instanceof T.ShaderMaterial && o.material.uniforms.uSpringSlopes)
        spring=o.material;
    });
    expect(spring?.uniforms.uSpringSlopes.value).toBe(ownedSlopes);
    expect(spring?.uniforms.uBaiSlopeMap).toBeUndefined();
    expect(spring?.fragmentShader.includes('baiReflectRiver')).toBe(false);

    const before = rig.group.children.slice();
    mountBaiSpindrift(rig.group);
    const spray = rig.group.getObjectByName('Bai.Spindrift') as T.Mesh<T.InstancedBufferGeometry,T.ShaderMaterial>;
    expect(rig.group.children.slice(0,before.length)).toEqual(before);
    expect(spray.material.uniforms.uSunDir).toBe(u.uSunDir);
    expect(spray.material.uniforms.uBaiSlopeMap).toBeUndefined();
    expect(spray.geometry.instanceCount).toBe(3768);
    const clock={ sunSpot:new T.Vector4(), sunDir:new T.Vector3(0,1,0), sunColor:new T.Color(), dayWeight:1,
      zenith:new T.Color(), horizon:new T.Color(), canopy:new T.Color() };
    rig.update(1/30,new T.PerspectiveCamera(),clock);
    expect(u.uTime.value).toBe(1/30);
    expect(u.uBaiSlopeMap.value).toBe(ownedSlopes);
    expect(ownedSlopes.version).toBe(0);
  });

  it('anchors the affected reach upstream of the actual bridge, on the existing indexed ribbon only', () => {
    const { rig } = fixture();
    const g=(rig.group.children[0] as T.Mesh<T.BufferGeometry>).geometry;
    const {position,uv}=g.attributes;
    const mid=(row:number)=>{
      const i=row*2; return [(position.getX(i)+position.getX(i+1))*.5,(position.getZ(i)+position.getZ(i+1))*.5];
    };
    expect(mid(0)).toEqual(expect.arrayContaining([expect.closeTo(128,5),expect.closeTo(-121,5)]));
    expect(uv.getY(16)).toBeCloseTo(8/150,7);
    expect(mid(56)[1]).toBeLessThan(-13);
    const [,last] = mid(150);
    expect(last).toBeCloseTo(150,5);
    let min = Infinity, closestRow=-1;
    for (let r=0;r<=150;r++) {
      const [x,z]=mid(r), d=Math.hypot(x-84,z+10);
      if(d<min) { min=d; closestRow=r; }
    }
    expect(min).toBeLessThan(5);
    expect(baiRiverCoverage(closestRow/150,.5)).toBe(0);
  });
});
