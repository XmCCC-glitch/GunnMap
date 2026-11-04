import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { ROOT, rooms } from '../project.js';
import layout from '../map/campus-3d-layout.json' with {type:'json'};

test('lossless display maps preserve every source pixel and map coordinate', async () => {
  for (const [source, display] of [
    ['gunn_site_map.png', 'map.webp'],
  ]) {
    const original = await readFile(resolve(ROOT, 'src/map', source));
    const derivative = await readFile(resolve(ROOT, 'dist/web', display));
    const before = await sharp(original).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const after = await sharp(derivative).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(after.info.width, before.info.width, display);
    assert.equal(after.info.height, before.info.height, display);
    assert.deepEqual(after.data, before.data, `${display} must remain pixel-identical`);
    assert.ok(derivative.length < original.length, `${display} should reduce public map transfer size`);
  }
  await assert.rejects(access(resolve(ROOT, 'dist/web/evacuation-map.webp')), { code: 'ENOENT' });
});

test('evacuation download and display share four-zone artwork with lawn fill removed', async () => {
  const base = await sharp(resolve(ROOT, 'src/map/gunn_site_map.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const png = await sharp(resolve(ROOT, 'dist/web/evacuation-map.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const webp = await sharp(resolve(ROOT, 'dist/web/evacuation-map.webp')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([png.info.width, png.info.height], [2448, 1584]);
  assert.deepEqual(webp.data, png.data, 'offline display and PNG download must match');
  assert.notDeepEqual(png.data, base.data, 'the evacuation derivative removes lawn fill');
  let lawnPixels = 0, greenPixels = 0, oldOrangePixels = 0;
  for (let offset = 0; offset < base.data.length; offset += 4) {
    if (base.data[offset + 1] > base.data[offset] && base.data[offset + 1] > base.data[offset + 2]) lawnPixels++;
    if (png.data[offset + 1] > png.data[offset] && png.data[offset + 1] > png.data[offset + 2]) greenPixels++;
    if (png.data[offset] === 216 && png.data[offset + 1] === 125 && png.data[offset + 2] === 36) oldOrangePixels++;
  }
  assert.ok(lawnPixels > 100_000, 'the clean source still includes its original lawns');
  assert.ok(greenPixels > 300 && greenPixels < lawnPixels / 10, 'green is limited to Titan Plaza markings, not filled lawns');
  assert.equal(oldOrangePixels, 0, 'the rejected all-to-football-field route artwork must not reappear');
  const pixel = (data: Buffer, x: number, y: number) => data.subarray((y * png.info.width + x) * 4, (y * png.info.width + x) * 4 + 4);
  // No legacy south-Bow line is allowed through the newer Titan Gym footprint.
  for (const [x, y] of [[1900, 1180], [2030, 1150], [1600, 910]]) {
    assert.deepEqual(pixel(png.data, x, y), pixel(base.data, x, y), `building pixel ${x},${y} remains clean`);
  }
});

test('zone corridors and labels do not paint over classroom numbers', async () => {
  const {data, info} = await sharp(resolve(ROOT, 'dist/web/evacuation-map.png')).removeAlpha().raw().toBuffer({resolveWithObject: true});
  const colors = [[212, 63, 49], [36, 93, 218], [39, 44, 53], [22, 134, 74]];
  const colorHits = [0, 0, 0, 0];
  for (let offset = 0; offset < data.length; offset += 3) {
    colors.forEach((color, index) => { if (color.every((value, channel) => data[offset + channel] === value)) colorHits[index]++; });
  }
  assert.ok(colorHits.every(count => count > 300), 'all four zones remain visibly distinct');
  for (const room of rooms) {
    if (room.label === 'K12') continue; // The school-notice exception is intentionally outlined.
    const [left, top, right, bottom] = room.label_box;
    for (let y = Math.ceil(top) + 2; y < Math.floor(bottom) - 2; y++) {
      for (let x = Math.ceil(left) + 2; x < Math.floor(right) - 2; x++) {
        const offset = (y * info.width + x) * 3;
        assert.ok(!colors.some(color => color.every((value, channel) => Math.abs(data[offset + channel] - value) <= 1)), `${room.id} (${room.label}) label is unobscured`);
      }
    }
  }
});

test('3D ground removes both printed second-floor insets while source maps remain intact',async()=>{
  const {data,info}=await sharp(resolve(ROOT,'dist/web/campus-ground.webp')).removeAlpha().raw().toBuffer({resolveWithObject:true});
  assert.deepEqual([info.width,info.height],[2448,1584]);
  for(const [left,top,right,bottom] of layout.printedInsetMasks){
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
      const offset=(y*info.width+x)*3;
      assert.ok(data[offset]===255&&data[offset+1]===255&&data[offset+2]===255,`inset pixel ${x},${y} must be blank`);
    }
  }
});

test('3D ground removes printed building headers instead of duplicating floating building labels',async()=>{
  const {data,info}=await sharp(resolve(ROOT,'dist/web/campus-ground.webp')).removeAlpha().raw().toBuffer({resolveWithObject:true});
  for(const {label,box:[left,top,right,bottom]} of layout.groundBuildingTextMasks){
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
      const offset=(y*info.width+x)*3;
      assert.ok(data[offset]===255&&data[offset+1]===255&&data[offset+2]===255,`${label} must not remain on the ground`);
    }
  }
  for(const room of rooms){
    const [left,top,right,bottom]=room.label_box;
    for(let y=Math.ceil(top);y<bottom;y++)for(let x=Math.ceil(left);x<right;x++){
      const offset=(y*info.width+x)*3;
      assert.ok(data[offset]===255&&data[offset+1]===255&&data[offset+2]===255,`${room.label} must not remain printed on the ground`);
    }
  }
});
