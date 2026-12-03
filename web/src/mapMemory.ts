/**
 * The dots on the map outlive a search. Every place the map has shown stays as a small dot, so searching Los Angeles and zooming out
 * still shows San Diego's, and the dots are still there after a reload. Only id, position, name and "has a price" are kept (about 60 bytes
 * a place, capped at MAX_DOTS, oldest dropped first), so reading and drawing them is cheap: they are drawn as one canvas layer.
 */
export interface Dot { id: string; lat: number; lng: number; n: string; p: boolean }
const KEY = 'gib.mapDots';
export const MAX_DOTS = 8000;

let dots: Map<string, Dot> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function load(): Map<string, Dot> {
  if (dots) return dots;
  dots = new Map();
  try {
    const rows = JSON.parse(localStorage.getItem(KEY) ?? '[]') as [string, number, number, string, number][];
    for (const [id, lat, lng, n, p] of rows) dots.set(id, { id, lat, lng, n, p: !!p });
  } catch { /* unreadable or private mode: start empty */ }
  return dots;
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify([...load().values()].map((d) => [d.id, d.lat, d.lng, d.n, d.p ? 1 : 0]))); } catch { /* full: dots stay in memory only */ }
  }, 1500);
}

/** Remember these places. Returns true when something new was added or a price appeared. */
export function rememberDots(places: { id: string; lat: number; lng: number; name: string; priced: boolean }[]): boolean {
  const m = load();
  let changed = false;
  for (const p of places) {
    const old = m.get(p.id);
    if (old && old.p === p.priced) continue;
    m.delete(p.id); // re-inserted last: the oldest are dropped first
    m.set(p.id, { id: p.id, lat: p.lat, lng: p.lng, n: p.name.slice(0, 40), p: p.priced });
    changed = true;
  }
  if (changed) {
    while (m.size > MAX_DOTS) m.delete(m.keys().next().value as string);
    save();
  }
  return changed;
}

export const allDots = (): Dot[] => [...load().values()];
