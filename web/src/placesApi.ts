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

/** The nearest squares, answered as soon as there is something to show. See firstTiles. */
export interface FirstResult extends PlacesResult {
  /** Squares still being asked for. */
  loading: string[];
  /** Resolves when every one of these squares has been answered or given up on. */
  done: Promise<void>;
}
/** A square that could not be got is not asked for again this soon: the searches that follow must not wait for it again. */
export const GIVE_UP_MS = 60_000;
/** ...but it is still asked for quietly this many more times, so it appears without anybody having to search again. */
const LATE_TRIES = 3;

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

  /** One request job per square, shared by every search that wants it. */
  const jobs = new Map<string, Promise<PlacesResult>>();
  const gaveUp = new Map<string, { at: number; result: PlacesResult }>();
  const announced = new WeakSet<Promise<PlacesResult>>();

  function oneTile(id: string): Promise<PlacesResult> {
    const running = jobs.get(id);
    if (running) return running;
    const old = gaveUp.get(id);
    if (old && !memory.has(id) && deps.now() - old.at < GIVE_UP_MS) return Promise.resolve(old.result);
    const job = tilesVenues([id])
      .catch((): PlacesResult => ({ venues: [], pending: [id], failed: true, fromNetwork: true }))
      .then((r) => { if (r.pending.length) gaveUp.set(id, { at: deps.now(), result: r }); else gaveUp.delete(id); return r; })
      .finally(() => jobs.delete(id));
    jobs.set(id, job);
    return job;
  }

  const late = new Set<string>();
  /** Keep asking, behind the page, for a square the Worker was still filling. */
  async function tryLater(id: string, onMore: () => void): Promise<void> {
    if (late.has(id)) return;
    late.add(id);
    try {
      for (let i = 0; i < LATE_TRIES; i++) {
        await deps.sleep(RETRY_PENDING_MS);
        const r = await tilesVenues([id]);
        if (r.failed) return;
        if (!r.pending.length) { gaveUp.delete(id); onMore(); return; }
        gaveUp.set(id, { at: deps.now(), result: r });
      }
    } catch { /* the next search asks again */ } finally { late.delete(id); }
  }

  /**
   * The nearest squares, each asked for on its own: resolves as soon as ONE of them has places (or all have answered), so a
   * new area shows something without waiting for its slowest square. `onMore` is called when a square that was still
   * loading at that moment is answered, so the page can search again.
   */
  async function firstTiles(ids: string[], onMore: () => void): Promise<FirstResult> {
    const wanted = [...new Set(ids)];
    const got = new Map<string, PlacesResult>();
    // Squares this phone already has are answered before any waiting. Left to race the others they would be counted as
    // "still loading", announce themselves a moment later, and start a search that does the same again, forever.
    const saved = await deps.cache.load(wanted.filter((id) => !memory.has(id))).catch(() => [] as CachedTile[]);
    for (const t of saved) memory.set(t.id, { venues: t.venues, fetchedAt: t.fetchedAt });
    await Promise.all(wanted.filter((id) => memory.has(id)).map(async (id) => { got.set(id, await tilesVenues([id])); }));
    const asked = wanted.filter((id) => !got.has(id)).map((id) => ({ id, job: oneTile(id) }));
    let ready!: () => void;
    const first = new Promise<void>((resolve) => { ready = resolve; });
    const done = Promise.all(asked.map(({ id, job }) => job.then((r) => {
      got.set(id, r);
      if (r.venues.length) ready();
      if (r.pending.length && !r.failed) void tryLater(id, onMore);
    }))).then(() => {});
    if ([...got.values()].some((r) => r.venues.length)) ready();
    await Promise.race([first, done]);
    const loading: string[] = [];
    for (const { id, job } of asked) {
      if (got.has(id)) continue;
      loading.push(id);
      if (!announced.has(job)) { announced.add(job); void job.then(() => onMore()); }
    }
    const have = wanted.flatMap((id) => got.get(id) ?? []);
    return {
      venues: have.flatMap((r) => r.venues),
      pending: have.flatMap((r) => r.pending),
      failed: !loading.length && have.length > 0 && have.every((r) => r.failed),
      fromNetwork: loading.length > 0 || have.some((r) => r.fromNetwork),
      loading,
      done,
    };
  }

  return { tilesVenues, firstTiles };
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
export const firstTiles = real.firstTiles;
