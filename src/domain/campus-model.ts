import { normalizeRoomInput, roomMatchesInput } from './room-matching.js';

export type MapPoint = [number, number];
export interface CampusRoom {
  id: string; label: string; building: string; floor?: number;
  aliases?: string[]; polygon: MapPoint[]; label_box: [number, number, number, number];
}
export interface CampusLayout {
  upperFloorRegistrations: {building: string; floor: number; translate: number[]}[];
  landmarks: {id: string; label: string; point: number[]; color: string; detail: string}[];
  additionalBuildings: {id: string; label: string; polygon: number[][]}[];
  pool: number[][]; canopies: number[][][];
}
export interface CampusPlace {
  id: string; label: string; detail: string; kind: 'room' | 'building' | 'zone';
  building?: string; floor: number; point: MapPoint; polygons: MapPoint[][];
  aliases: string[]; color?: string;
}

export function mapCenter(polygons: MapPoint[][]): MapPoint {
  const points = polygons.flat();
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** Register the printed upper-floor inset without changing canonical map data. */
export function registerFloorPoint(point: MapPoint, building: string, floor: number, layout: CampusLayout): MapPoint {
  const registration = layout.upperFloorRegistrations.find(item=>item.building===building&&item.floor===floor);
  return registration
    ? [point[0] + registration.translate[0], point[1] + registration.translate[1]]
    : [...point];
}

export function campusPlaces(rooms: CampusRoom[], regions: Record<string, {polygons: MapPoint[][]; aliases?: string[]}>, layout: CampusLayout): CampusPlace[] {
  const places: CampusPlace[] = rooms.map(room => {
    const floor = room.floor ?? 1;
    const polygon = room.polygon.map(point => registerFloorPoint(point, room.building, floor, layout));
    const locationAlias = room.aliases?.find(alias => /\blocation\)/i.test(alias));
    return {
      id: room.id, label: locationAlias ?? room.label, building: room.building,
      detail: `${room.building === 'BG' ? 'Bow Gym' : `${room.building} Building`} · ${floor}F`,
      kind: 'room', floor, point: mapCenter([polygon]), polygons: [polygon],
      aliases: [room.label, ...(room.aliases ?? [])],
    };
  });
  for (const [building, region] of Object.entries(regions)) {
    // The last three N polygons belong to the printed second-floor inset.
    const polygons = building === 'N' ? region.polygons.slice(0, 3) : region.polygons;
    const label = building === 'BG' ? 'Bow Gym' : building === 'LIBRARY' ? 'Library' : `${building} Building`;
    places.push({id: `building-${building}`, label, building, kind: 'building', floor: 1,
      point: mapCenter(polygons), polygons, detail: 'Whole building', aliases: [building, ...(region.aliases ?? [])]});
  }
  for (const item of layout.additionalBuildings) {
    const polygons = [item.polygon as MapPoint[]];
    places.push({id: `building-${item.id}`, label: item.label, building: item.id, kind: 'building', floor: 1,
      point: mapCenter(polygons), polygons, detail: 'Whole building', aliases: [item.id]});
  }
  for (const registration of layout.upperFloorRegistrations) {
    const ground = places.find(place=>place.id===`building-${registration.building}`);
    if (!ground) throw new Error(`Missing ground footprint for ${registration.building}`);
    places.push({...ground, id:`floor-${registration.building}-${registration.floor}`, floor:registration.floor,
      label:`${registration.building} Building · ${registration.floor}F`, detail:'Second floor',
      aliases:[`${registration.building} 2F`, `${registration.building} second floor`, `${registration.building} upstairs`]});
  }
  for (const zone of layout.landmarks) {
    places.push({...zone, point: zone.point as MapPoint, kind: 'zone', floor: 1, polygons: [], aliases: []});
  }
  return places;
}

export function searchCampusPlaces(places: CampusPlace[], input: string): CampusPlace[] {
  const query = normalizeRoomInput(input);
  if (!query) return [];
  const exact = places.filter(place => place.kind === 'room'
    ? roomMatchesInput({id: place.id, label: place.label, aliases: place.aliases}, input)
    : [place.label, ...place.aliases].some(value => normalizeRoomInput(value) === query));
  if (exact.length) return exact;
  return places.filter(place => [place.label, ...place.aliases].some(value => normalizeRoomInput(value).includes(query)))
    .sort((a,b) => Number(a.kind === 'room') - Number(b.kind === 'room')).slice(0, 10);
}

export type FloorMode = 'all' | '1' | '2';
export function floorElevation(floor: number, exploded: boolean): number {
  return (floor - 1) * (exploded ? 160 : 40);
}
export function placeVisible(place: CampusPlace, floor: FloorMode): boolean {
  return floor === 'all' || place.kind === 'zone' || place.floor === Number(floor);
}

/** Keep a classroom selection framed on its building and actual floor. */
export function buildingFocusPlace(places: CampusPlace[], selected: CampusPlace): CampusPlace {
  return selected.kind === 'room'
    ? places.find(place=>place.kind==='building'&&place.building===selected.building&&place.floor===selected.floor) ?? selected
    : selected;
}

export function campusSelectionTarget(place: CampusPlace): string | undefined {
  if(place.kind==='room')return place.id;
  if(place.kind==='building')return `building-${place.building}`;
  return undefined;
}
