import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import type { SchoolEvacuationReference } from './domain/evacuation-diagram.js';
import layout from './map/campus-3d-layout.json' with {type: 'json'};
import {campusPlaces, type CampusRoom, type MapPoint} from './domain/campus-model.js';
import {validateBuildingModels, validateSelfContainedGlb, type BuildingModelConfig} from './domain/campus-model-assets.js';

/** Rebuild display/download derivatives without changing the clean campus map. */
export async function buildDisplayMaps(root = process.cwd()): Promise<void> {
  const output = resolve(root, 'dist/web');
  await mkdir(output, { recursive: true });
  const roomSource=JSON.parse(await readFile(resolve(root,'src/data/room_regions.json'),'utf8')) as {rooms:CampusRoom[]};
  const buildingSource=JSON.parse(await readFile(resolve(root,'src/data/building_regions.json'),'utf8')) as {regions:Record<string,{polygons:MapPoint[][]}>};
  const places=campusPlaces(roomSource.rooms,buildingSource.regions,layout);
  for (const [source, target] of [
    ['gunn_site_map.png', 'map.webp'],
  ]) {
    const original = await readFile(resolve(root, 'src/map', source));
    const display = await sharp(original).webp({ lossless: true, effort: 6 }).toBuffer();
    await writeFile(resolve(output, target), display);
    console.log(`${target}: ${original.length.toLocaleString()} → ${display.length.toLocaleString()} bytes (lossless)`);
  }
  const { data, info } = await sharp(resolve(root, 'src/map/gunn_site_map.png'))
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // Remove lawn fill before drawing the school-reference zones, so green is
  // reserved for the Titan Plaza corridors and labels in this derivative.
  // Black linework, labels, red field markings and the clean source remain intact.
  for (let offset = 0; offset < data.length; offset += info.channels) {
    if (data[offset + 1] > data[offset] && data[offset + 1] > data[offset + 2]) {
      // Unmix the source's #008000 lawn fill from antialiased black/white
      // edges, so removing the green does not erase thin boundary strokes.
      const neutral = Math.max(data[offset], data[offset + 2]);
      const shade = Math.min(255, Math.round(neutral + (data[offset + 1] - neutral) * 255 / 128));
      data[offset] = data[offset + 1] = data[offset + 2] = shade;
    }
  }
  // A quiet ground plan for the 3D model. The printed upper-floor inset is
  // represented by a registered physical layer instead of a second building.
  const ground = Buffer.from(data);
  for (let offset = 0; offset < ground.length; offset += info.channels) {
    const gray = Math.round((ground[offset] + ground[offset + 1] + ground[offset + 2]) / 3 * 0.32 + 255 * 0.68);
    ground[offset] = ground[offset + 1] = ground[offset + 2] = gray;
  }
  const insetMasks=layout.printedInsetMasks.map(([left,top,right,bottom])=>`<rect x="${left}" y="${top}" width="${right-left}" height="${bottom-top}"/>`).join('');
  // Buildings are drawn by their 3D solids and floating labels. Remove the
  // printed interior plans plus headers outside their footprints from the ground.
  const buildingMasks=places.filter(place=>place.kind==='building'&&place.floor===1)
    .flatMap(place=>place.polygons.map(polygon=>`<polygon points="${polygon.map(point=>point.join(',')).join(' ')}" stroke="white" stroke-width="3"/>`)).join('');
  const buildingTextMasks=layout.groundBuildingTextMasks.map(({box:[left,top,right,bottom]})=>`<rect x="${left}" y="${top}" width="${right-left}" height="${bottom-top}"/>`).join('');
  const roomTextMasks=roomSource.rooms.map(({label_box:[left,top,right,bottom]})=>`<rect x="${left-2}" y="${top-2}" width="${right-left+4}" height="${bottom-top+4}"/>`).join('');
  const groundMask = Buffer.from(`<svg width="2448" height="1584"><g fill="white"><rect width="2448" height="126"/><rect width="180" height="1584"/><rect x="2330" width="118" height="1584"/><rect y="1530" width="2448" height="54"/>${insetMasks}${buildingMasks}${buildingTextMasks}${roomTextMasks}</g></svg>`);
  await sharp(ground, {raw: {width: info.width, height: info.height, channels: info.channels}})
    .composite([{input: groundMask}]).webp({lossless: true, effort: 6}).toFile(resolve(output, 'campus-ground.webp'));
  const reference = JSON.parse(await readFile(resolve(root, 'src/map/evacuation-reference-2026-10-22.json'), 'utf8')) as SchoolEvacuationReference;
  const overlay = await readFile(resolve(root, reference.rendering.overlayFile));
  const overlaySize = await sharp(overlay).metadata();
  if (overlaySize.width !== info.width || overlaySize.height !== info.height
      || reference.rendering.imageSize[0] !== info.width || reference.rendering.imageSize[1] !== info.height) {
    throw new Error('Evacuation overlay and reference coordinates must match the campus map dimensions');
  }
  const evacuationMap = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .composite([{input: overlay}])
    .png().toBuffer();
  await writeFile(resolve(output, 'evacuation-map.png'), evacuationMap);
  const evacuationDisplay = await sharp(evacuationMap).webp({ lossless: true, effort: 6 }).toBuffer();
  await writeFile(resolve(output, 'evacuation-map.webp'), evacuationDisplay);
  console.log(`evacuation-map.webp: ${evacuationMap.length.toLocaleString()} → ${evacuationDisplay.length.toLocaleString()} bytes (lossless)`);
  const config=JSON.parse(await readFile(resolve(root,'src/map/campus-building-models.json'),'utf8')) as BuildingModelConfig;
  validateBuildingModels(config.models,new Set(places.filter(place=>place.kind==='building').map(place=>`${place.building}:${place.floor}`)));
  await mkdir(resolve(output,'models'),{recursive:true});
  for(const model of config.models){
    const bytes=await readFile(resolve(root,'src/map/models',model.file));validateSelfContainedGlb(bytes);
    await writeFile(resolve(output,'models',model.file),bytes);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await buildDisplayMaps();
}
