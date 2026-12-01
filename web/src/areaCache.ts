import type { BeerVenue } from '@gib/shared';

/**
 * Places loaded from OpenStreetMap for an area stay on the phone (IndexedDB), so opening the app in the same
 * place again is instant instead of asking the map servers every time. Failing to read or write is never an
 * error: no storage (private mode, blocked, full) just means we load from the map like before.
 */
export interface CachedArea { lat: number; lng: number; miles: number; fetchedAt: number; venues: BeerVenue[] }

const DB = 'gib-beer';
const STORE = 'areas';
/** Older than this and the area is dropped; older than STALE_MS it is used right away but reloaded behind the scenes. */
export const MAX_AGE_MS = 30 * 86400_000;
export const STALE_MS = 7 * 86400_000;
const MAX_AREAS = 12;

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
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
