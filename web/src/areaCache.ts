import type { BeerVenue } from '@gib/shared';

/**
 * Places loaded from OpenStreetMap for an area stay on the phone (IndexedDB), so opening the app in the same
 * place again is instant instead of asking the map servers every time. Failing to read or write is never an
 * error: no storage (private mode, blocked, full) just means we load from the map like before.
 */
export interface CachedArea { lat: number; lng: number; miles: number; fetchedAt: number; venues: BeerVenue[] }

const DB = 'gib-beer';
const STORE = 'areas';
const TILES = 'tiles';
/** Older than this and the area is dropped; older than STALE_MS it is used right away but reloaded behind the scenes. */
export const MAX_AGE_MS = 30 * 86400_000;
export const STALE_MS = 7 * 86400_000;
const MAX_AREAS = 12;
/** Map squares kept for good (about 30 searches' worth). */
const MAX_TILES = 300;

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      // Version 2 adds the per-square store; a phone that has version 1 keeps its areas.
      const req = indexedDB.open(DB, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(TILES)) db.createObjectStore(TILES, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}

const keyOf = (a: { lat: number; lng: number }) => `${a.lat.toFixed(2)},${a.lng.toFixed(2)}`;

export async function loadCachedAreas(now = Date.now()): Promise<CachedArea[]> {
  const db = await open();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as (CachedArea & { key: string })[]).filter((a) => now - a.fetchedAt < MAX_AGE_MS && Array.isArray(a.venues)));
      req.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}

export async function saveCachedArea(a: CachedArea): Promise<void> {
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.put({ ...a, key: keyOf(a) });
      // Keep the few newest areas only.
      const all = store.getAll();
      all.onsuccess = () => {
        const rows = (all.result as (CachedArea & { key: string })[]).sort((x, y) => y.fetchedAt - x.fetchedAt);
        for (const old of rows.slice(MAX_AREAS)) store.delete(old.key);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch { resolve(); }
  });
}

/** One map square of places, as the edge cache serves it (see web/src/placesApi.ts). */
export interface CachedTile { id: string; fetchedAt: number; venues: BeerVenue[] }

export async function loadCachedTiles(ids: string[], now = Date.now()): Promise<CachedTile[]> {
  const db = await open();
  if (!db || !ids.length) return [];
  return new Promise((resolve) => {
    try {
      const store = db.transaction(TILES, 'readonly').objectStore(TILES);
      const out: CachedTile[] = [];
      let left = ids.length;
      const done = () => { if (--left === 0) resolve(out); };
      for (const id of ids) {
        const req = store.get(id);
        req.onsuccess = () => { const t = req.result as CachedTile | undefined; if (t && now - t.fetchedAt < MAX_AGE_MS && Array.isArray(t.venues)) out.push(t); done(); };
        req.onerror = done;
      }
    } catch { resolve([]); }
  });
}

/** Which map squares are saved on this phone and how old each is (for the "saved areas" overlay on the map). Never throws. */
export async function listCachedTiles(now = Date.now()): Promise<{ id: string; ageMs: number; places: number }[]> {
  const db = await open();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(TILES, 'readonly').objectStore(TILES).getAll();
      req.onsuccess = () => resolve((req.result as CachedTile[])
        .filter((t) => now - t.fetchedAt < MAX_AGE_MS && Array.isArray(t.venues))
        .map((t) => ({ id: t.id, ageMs: now - t.fetchedAt, places: t.venues.length })));
      req.onerror = () => resolve([]);
    } catch { resolve([]); }
  });
}

export async function saveCachedTiles(rows: CachedTile[]): Promise<void> {
  const db = await open();
  if (!db || !rows.length) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(TILES, 'readwrite');
      const store = tx.objectStore(TILES);
      for (const r of rows) store.put(r);
      // Keep the newest squares only.
      const all = store.getAll();
      all.onsuccess = () => {
        const old = (all.result as CachedTile[]).sort((a, b) => b.fetchedAt - a.fetchedAt).slice(MAX_TILES);
        for (const t of old) store.delete(t.id);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch { resolve(); }
  });
}

// Squares of the daily data (San Diego, New York, Athens...) you have opened. They are read from the site's own files, not saved in the
// database above, so the map's "saved squares" overlay would not know them after a reload. This small list (ids and counts only) fills that in.
const SEEN_KEY = 'gib.seenTiles';
/** Fired after new squares are remembered, so an open map redraws its saved squares. */
export const SEEN_EVENT = 'gib-seen-tiles';
type Seen = Record<string, { at: number; places: number }>;
const readSeen = (): Seen => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Seen; } catch { return {}; } };
export function rememberSeenTiles(rows: { id: string; places: number }[], now = Date.now()): void {
  try {
    const seen = readSeen();
    for (const r of rows) seen[r.id] = { at: now, places: r.places };
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
    window.dispatchEvent(new Event(SEEN_EVENT));
  } catch { /* private mode / full: the overlay just shows fewer squares */ }
}
/** Everything this phone has looked at: the saved squares plus the daily-data squares seen. */
export async function listAllSeenTiles(now = Date.now()): Promise<{ id: string; ageMs: number; places: number }[]> {
  const saved = await listCachedTiles(now);
  const have = new Set(saved.map((t) => t.id));
  const seen = Object.entries(readSeen()).filter(([id, s]) => !have.has(id) && now - s.at < MAX_AGE_MS).map(([id, s]) => ({ id, ageMs: now - s.at, places: s.places }));
  return [...saved, ...seen];
}
