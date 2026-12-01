/// <reference types="vite/client" />
import type { BeerVenue } from '@gib/shared';
import { loadCachedTiles, saveCachedTiles, STALE_MS, type CachedTile } from './areaCache.ts';

/**
 * Places (bars, breweries, shops) for map squares outside the daily data, from the edge cache: the same Cloudflare
 * Worker as the shared reports (worker/src/places.ts, GET /places?tiles=a,b,c). The Worker asks OpenStreetMap once per
 * square and serves everybody from its cache, so a thousand phones in one city cost one query per square instead of a
 * thousand. Switched on by VITE_REPORTS_URL (the Worker's address); unset = nothing here does anything and phones ask
 * OpenStreetMap directly, as before.
 *
 * Each square is also kept on the phone (IndexedDB), so a repeat visit makes no request at all. Nothing here can
 * break the app: if the Worker doesn't answer, `failed` is set and the caller falls back to OpenStreetMap.
 */
const BASE = ((import.meta.env.VITE_REPORTS_URL as string | undefined) ?? '').trim().replace(/\/+$/, '');
export const edgeEnabled = BASE !== '';
/** Fired on `window` when more places arrived in the background (the Beer page searches again). */
export const PLACES_MORE_EVENT = 'gib-places-more';

/** Squares per request (the Worker's limit). */
export const CHUNK = 12;
/** A cold square can take the Worker a while (it asks OpenStreetMap), so give it time. */
const REQUEST_MS = 35_000;
/** Squares the Worker was still filling are asked for again after this long, up to MAX_RETRY_ROUNDS times (while it makes progress). */
const RETRY_PENDING_MS = 3_000;
const MAX_RETRY_ROUNDS = 4;

export interface PlacesDeps {
  base: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  cache: { load(ids: string[]): Promise<CachedTile[]>; save(rows: CachedTile[]): Promise<void> };
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface PlacesResult {
  /** Places in the squares we have. */
  venues: BeerVenue[];
  /** Squares we could not get (the Worker was still filling them, or didn't answer). */
  pending: string[];
  /** True when squares were missing, the Worker was asked and did not answer at all (down, blocked, offline): the caller should ask OpenStreetMap itself. */
  failed: boolean;
  /** True when something was fetched over the network (so "new area" notes make sense); false = all from this phone. */
  fromNetwork: boolean;
}

interface Tile { venues: BeerVenue[]; fetchedAt: number }
const validVenue = (v: unknown): v is BeerVenue => !!v && typeof v === 'object' && typeof (v as BeerVenue).id === 'string' && Number.isFinite((v as BeerVenue).lat) && Number.isFinite((v as BeerVenue).lng) && typeof (v as BeerVenue).name === 'string';

export function makePlaces(deps: PlacesDeps) {
  const memory = new Map<string, Tile>();
  const asking = new Map<string, Promise<Map<string, Tile> | null>>();

  async function timed(url: string): Promise<Response> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), REQUEST_MS);
    try { return await deps.fetch(url, { signal: ctl.signal }); } finally { clearTimeout(timer); }
  }

  /** One request for up to CHUNK squares. null = the Worker did not answer properly. */
  function askChunk(ids: string[]): Promise<Map<string, Tile> | null> {
    const key = ids.join(',');
    const running = asking.get(key);
    if (running) return running;
    const p = (async () => {
      try {
        const res = await timed(`${deps.base}/places?tiles=${encodeURIComponent(key)}`);
        if (!res.ok) return null;
        const body = await res.json() as { tiles?: Record<string, { venues?: unknown; fetchedAt?: unknown }> };
        const out = new Map<string, Tile>();
        for (const [id, t] of Object.entries(body.tiles ?? {})) {
          if (!ids.includes(id) || !Array.isArray(t?.venues)) continue;
          out.set(id, { venues: t.venues.filter(validVenue), fetchedAt: typeof t.fetchedAt === 'number' ? t.fetchedAt : deps.now() });
        }
        return out;
      } catch { return null; }
    })().finally(() => asking.delete(key));
    asking.set(key, p);
    return p;
  }

  /** Ask the Worker for these squares (in parallel chunks); returns what came back and what did not. */
  async function fetchTiles(ids: string[]): Promise<{ got: Map<string, Tile>; answered: boolean }> {
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
    const results = await Promise.all(chunks.map(askChunk));
    const got = new Map<string, Tile>();
    for (const r of results) if (r) for (const [id, t] of r) got.set(id, t);
    return { got, answered: results.some((r) => r !== null) };
  }

  const remember = (got: Map<string, Tile>) => {
    for (const [id, t] of got) memory.set(id, t);
    void deps.cache.save([...got].map(([id, t]) => ({ id, fetchedAt: t.fetchedAt, venues: t.venues }))).catch(() => {});
  };

  async function tilesVenues(ids: string[]): Promise<PlacesResult> {
    const wanted = [...new Set(ids)];
    // 1. This visit's memory, then this phone's storage.
    const fromDisk = await deps.cache.load(wanted.filter((id) => !memory.has(id))).catch(() => [] as CachedTile[]);
    for (const t of fromDisk) memory.set(t.id, { venues: t.venues, fetchedAt: t.fetchedAt });
    const now = deps.now();
    const missing = wanted.filter((id) => !memory.has(id));
    const stale = wanted.filter((id) => memory.has(id) && now - memory.get(id)!.fetchedAt > STALE_MS);

    // 2. Squares we don't have at all: ask the Worker and wait. (A second try for ones it was still filling.)
    let failed = false, fromNetwork = false;
    let pending: string[] = [];
    if (missing.length) {
      fromNetwork = true;
      const first = await fetchTiles(missing);
      remember(first.got);
      failed = !first.answered;
      pending = missing.filter((id) => !first.got.has(id));
      // The Worker fills only a few new squares per request (and some may still be in progress for another phone), so keep
      // asking for the rest while it makes progress. A round that brings nothing new ends it: no waiting on a stuck service.
      for (let round = 0; round < MAX_RETRY_ROUNDS && pending.length && first.answered; round++) {
        await deps.sleep(RETRY_PENDING_MS);
        const next = await fetchTiles(pending);
        remember(next.got);
        const before = pending.length;
        pending = pending.filter((id) => !next.got.has(id));
        if (pending.length === before) break;
      }
    }
    // 3. Squares a week old: use them now, refresh them quietly.
    if (stale.length) void fetchTiles(stale).then((r) => remember(r.got)).catch(() => {});

    return { venues: wanted.flatMap((id) => memory.get(id)?.venues ?? []), pending, failed, fromNetwork };
  }

  return { tilesVenues };
}

const real = makePlaces({
  base: BASE,
  fetch: (url, init) => fetch(url, init),
  cache: { load: (ids) => loadCachedTiles(ids), save: (rows) => saveCachedTiles(rows) },
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
});

/** Places in these map squares: from this phone, else from the edge cache. See PlacesResult. */
export const tilesVenues = real.tilesVenues;
