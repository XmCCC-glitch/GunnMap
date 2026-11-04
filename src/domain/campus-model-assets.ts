/**
 * Optional self-contained GLB replacements, one building/floor per slot.
 * Models live in src/map/models/ and use +Y up. Position is an anchor in the
 * 2448 x 1584 map coordinate system; scale converts model units to map units.
 * floor controls and exploded spacing are applied outside this transform.
 */
export interface BuildingModelAsset {
  building: string;
  floor: number;
  file: string;
  anchor: [number, number];
  elevation: number;
  rotationYDegrees: number;
  scale: number;
}
export interface BuildingModelConfig { models: BuildingModelAsset[] }
export function validateBuildingModels(models: BuildingModelAsset[], buildingFloors: Set<string>): void {
  const used=new Set<string>();
  for(const model of models){
    const key=`${model.building}:${model.floor}`;
    if(!buildingFloors.has(key))throw new Error(`Unknown model building/floor: ${key}`);
    if(used.has(key))throw new Error(`Duplicate model slot: ${key}`);
    if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.glb$/.test(model.file))throw new Error('Building models must be local, self-contained .glb files.');
    if(!Array.isArray(model.anchor)||model.anchor.length!==2||!model.anchor.every(Number.isFinite)||model.anchor[0]<0||model.anchor[0]>2448||model.anchor[1]<0||model.anchor[1]>1584)throw new Error(`Invalid model anchor: ${key}`);
    if(![model.elevation,model.rotationYDegrees,model.scale].every(Number.isFinite)||model.scale<=0)throw new Error(`Invalid model transform: ${key}`);
    used.add(key);
  }
}

/** Keep registered models self-contained; no external texture/buffer fetches. */
export function validateSelfContainedGlb(bytes: Uint8Array): void {
  if(bytes.length<20)throw new Error('Truncated GLB model.');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||view.getUint32(8,true)!==bytes.length||view.getUint32(16,true)!==0x4e4f534a)throw new Error('Expected a glTF 2.0 binary model.');
  const length=view.getUint32(12,true);
  if(length>bytes.length-20)throw new Error('Truncated GLB JSON.');
  const document=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+length))) as {buffers?:{uri?:string}[];images?:{uri?:string}[];extensionsRequired?:string[]};
  for(const resource of [...document.buffers??[],...document.images??[]]){
    if(resource.uri&&!resource.uri.startsWith('data:'))throw new Error('GLB textures and buffers must be embedded.');
  }
  if(document.extensionsRequired?.some(name=>['KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu'].includes(name)))throw new Error('Export an uncompressed GLB for this model slot.');
}
