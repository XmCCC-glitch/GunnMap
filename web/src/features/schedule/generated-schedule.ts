import type { CampusScheduleEntry } from '../../../../src/domain/campus-schedule.js';

const KEY = 'gunnmap_generated_schedule_v1';
interface Snapshot { version: 1; imageKey: string; mapRevision: string; entries: CampusScheduleEntry[] }
let current: Snapshot | null = null;

// Bind highlights to the rendered image without duplicating a large Pages data URL.
function imageKey(source: string) {
  let first = 2166136261, second = 5381;
  for (let index = 0; index < source.length; index++) {
    first = Math.imul(first ^ source.charCodeAt(index), 16777619);
    second = Math.imul(second, 33) ^ source.charCodeAt(index);
  }
  return `${source.length}:${first >>> 0}:${second >>> 0}`;
}

export function rememberGeneratedSchedule(source: string, mapRevision: string, entries: CampusScheduleEntry[]) {
  current = {version: 1, imageKey: imageKey(source), mapRevision, entries: entries.map(entry => ({...entry}))};
  try { sessionStorage.setItem(KEY, JSON.stringify(current)); } catch { /* This tab still has its snapshot. */ }
}

export function generatedSchedule(source: string, mapRevision: string): CampusScheduleEntry[] {
  let value: Snapshot | null = current;
  if (!value || value.imageKey !== imageKey(source)) {
    try { value = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Snapshot | null; } catch { return []; }
  }
  if (!source || !mapRevision || !value || value.version !== 1 || value.imageKey !== imageKey(source)
    || value.mapRevision !== mapRevision || !Array.isArray(value.entries) || value.entries.length > 10) return [];
  if (!value.entries.every(entry => entry && /^R\d{3}$/.test(entry.roomId) && typeof entry.name === 'string'
    && entry.name.length <= 40 && /^#[0-9a-f]{6}$/i.test(entry.color))) return [];
  return value.entries;
}

export function forgetGeneratedSchedule() {
  current = null;
  try { sessionStorage.removeItem(KEY); } catch { /* In-memory state is cleared too. */ }
}
