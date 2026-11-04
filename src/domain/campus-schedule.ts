import type { MapPoint } from './campus-model.js';

export interface CampusScheduleEntry {
  roomId: string;
  name: string;
  color: string;
}

function clip(polygon: MapPoint[], axis: 0 | 1, boundary: number, greater: boolean): MapPoint[] {
  const result: MapPoint[] = [];
  if (!polygon.length) return result;
  const inside = (point: MapPoint) => greater ? point[axis] >= boundary : point[axis] <= boundary;
  let previous = polygon[polygon.length - 1];
  for (const current of polygon) {
    if (inside(previous) !== inside(current)) {
      const ratio = (boundary - previous[axis]) / (current[axis] - previous[axis]);
      result.push([previous[0] + ratio * (current[0] - previous[0]), previous[1] + ratio * (current[1] - previous[1])]);
    }
    if (inside(current)) result.push(current);
    previous = current;
  }
  return result;
}

/** Partition the room itself, so repeated periods remain visible on every floor. */
export function scheduleRoomStrips(polygon: MapPoint[], colors: string[]): Array<{polygon: MapPoint[]; color: string}> {
  if (!polygon.length || !colors.length) return [];
  const xs = polygon.map(point => point[0]), ys = polygon.map(point => point[1]);
  const axis = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys) ? 0 : 1;
  const lower = Math.min(...(axis === 0 ? xs : ys)), upper = Math.max(...(axis === 0 ? xs : ys));
  return colors.flatMap((color, index) => {
    const start = lower + (upper - lower) * index / colors.length;
    const end = lower + (upper - lower) * (index + 1) / colors.length;
    const part = clip(clip(polygon, axis, start, true), axis, end, false);
    return part.length >= 3 ? [{polygon: part, color}] : [];
  });
}
