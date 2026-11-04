import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scheduleRoomStrips } from '../domain/campus-schedule.js';
import type { MapPoint } from '../domain/campus-model.js';
import { forgetGeneratedSchedule, generatedSchedule, rememberGeneratedSchedule } from '../../web/src/features/schedule/generated-schedule.js';

function area(polygon: MapPoint[]) {
  return Math.abs(polygon.reduce((sum, point, index) => {
    const next = polygon[(index + 1) % polygon.length];
    return sum + point[0] * next[1] - next[0] * point[1];
  }, 0)) / 2;
}

test('repeated periods partition an irregular classroom without losing area or moving floors', () => {
  const room: MapPoint[] = [[800, 700], [850, 700], [850, 730], [820, 730], [820, 750], [800, 750]];
  const strips = scheduleRoomStrips(room, ['#ff0000', '#0000ff', '#00ff00']);
  assert.deepEqual(strips.map(strip => strip.color), ['#ff0000', '#0000ff', '#00ff00']);
  assert.ok(Math.abs(strips.reduce((sum, strip) => sum + area(strip.polygon), 0) - area(room)) < 0.001);
  for (const {polygon} of strips) assert.ok(polygon.every(([x, y]) => x >= 800 && x <= 850 && y >= 700 && y <= 750));
});

test('3D schedule highlights belong only to their generated image and map revision', () => {
  const image = `/output/period_map_${'a'.repeat(32)}.png`;
  const entries = [{roomId: 'R049', name: 'P1', color: '#123456'}, {roomId: 'R049', name: 'P3', color: '#abcdef'}];
  rememberGeneratedSchedule(image, 'revision-one', entries);
  assert.deepEqual(generatedSchedule(image, 'revision-one'), entries);
  assert.deepEqual(generatedSchedule(image.replace(/a/g, 'b'), 'revision-one'), []);
  assert.deepEqual(generatedSchedule(image, 'revision-two'), []);
  forgetGeneratedSchedule();
  assert.deepEqual(generatedSchedule(image, 'revision-one'), []);
});
