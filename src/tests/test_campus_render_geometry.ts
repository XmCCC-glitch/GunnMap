import assert from 'node:assert/strict';
import {test} from 'node:test';
import {routeRibbonGeometry} from '../../web/src/features/campus3d/route-ribbon.js';
import {validateBuildingModels,validateSelfContainedGlb,type BuildingModelAsset} from '../domain/campus-model-assets.js';

export function glbFixture(document:unknown):Uint8Array {
  const json=new TextEncoder().encode(JSON.stringify(document));
  const padded=Math.ceil(json.length/4)*4;
  const bytes=new Uint8Array(20+padded);bytes.fill(32,20);
  const view=new DataView(bytes.buffer);view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true);view.setUint32(8,bytes.length,true);view.setUint32(12,padded,true);view.setUint32(16,0x4e4f534a,true);bytes.set(json,20);return bytes;
}

test('evacuation ribbons are closed solids with actual height around straight and turning corridors',()=>{
  for(const points of [[[100,100],[300,100]],[[100,100],[100,100],[180,100],[220,140],[220,220]]] as [number,number][][]){
    const geometry=routeRibbonGeometry(points,10,11,3);
    geometry.computeBoundingBox();
    assert.equal(geometry.boundingBox!.min.y,3);
    assert.equal(geometry.boundingBox!.max.y,14);
    const positions=geometry.getAttribute('position');
    assert.ok(Array.from(positions.array).every(Number.isFinite));
    const edges=new Map<string,number>();const indices=geometry.index!;
    for(let i=0;i<indices.count;i+=3){
      const triangle=[indices.getX(i),indices.getX(i+1),indices.getX(i+2)];
      for(let n=0;n<3;n++){const edge=[triangle[n],triangle[(n+1)%3]].sort((a,b)=>a-b).join(':');edges.set(edge,(edges.get(edge)??0)+1);}
    }
    assert.ok([...edges.values()].every(count=>count===2),'all ribbon sides and end caps must be closed');
    geometry.dispose();
  }
  assert.throws(()=>routeRibbonGeometry([[0,0]],10,11));
});

test('building model slots validate identity and transforms and reject external resource dependencies',()=>{
  const asset:BuildingModelAsset={building:'P',floor:2,file:'p-floor-2.glb',anchor:[796,710],elevation:6,rotationYDegrees:90,scale:2};
  const slots=new Set(['P:1','P:2','N:1','N:2']);
  validateBuildingModels([asset],slots);
  assert.throws(()=>validateBuildingModels([{...asset,file:'../outside.glb'}],slots));
  assert.throws(()=>validateBuildingModels([{...asset,floor:3}],slots));
  assert.throws(()=>validateBuildingModels([{...asset,scale:0}],slots));
  assert.throws(()=>validateBuildingModels([asset,asset],slots));
  assert.throws(()=>validateBuildingModels([{...asset,anchor:[NaN,710]}],slots));
  validateSelfContainedGlb(glbFixture({asset:{version:'2.0'},scenes:[{}],scene:0}));
  assert.throws(()=>validateSelfContainedGlb(glbFixture({images:[{uri:'https://example.com/texture.png'}]})));
  assert.throws(()=>validateSelfContainedGlb(glbFixture({buffers:[{uri:'local.bin'}]})));
  assert.throws(()=>validateSelfContainedGlb(glbFixture({extensionsRequired:['KHR_draco_mesh_compression']})));
  assert.throws(()=>validateSelfContainedGlb(new Uint8Array(20)));
});
