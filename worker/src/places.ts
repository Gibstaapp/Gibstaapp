/**
 * Edge cache of OpenStreetMap places: GET /places?tiles=a,b,c
 *
 * Without this, every phone that opens the app in a place the daily data doesn't cover asks OpenStreetMap's free,
 * volunteer-run servers itself. With a thousand phones in one city that is a thousand identical queries, and it
 * is how an app gets blocked. Here each map square (shared/tiles.ts, 0.1 degree) is fetched once and served to
 * everybody from three layers, nearest first:
 *
 *   1. Cloudflare's edge cache (per square, in the data centre close to the phone),
 *   2. the D1 table `places` (the copy that survives the edge cache forgetting things),
 *   3. OpenStreetMap, only when the square is missing or older than 60 days.
 *
 * A square is fresh for 14 days. From 14 to 60 days it is served at once while ONE background refresh runs. A phone
 * never waits for a refresh. Many phones asking for the same cold square cause one query: a lease row in D1 is
 * taken with one atomic statement, the others wait for its answer. A failed query is never cached.
 *
 * Costs are capped (a few cold squares per request, per network address and per day), but cached squares are always
 * served, however many cold fetches the caps have already refused.
 */
import type { BeerVenue } from '../../shared/beer.ts';
import { tileBounds, tileId } from '../../shared/tiles.ts';
import { fetchOsmVenuesIn } from '../../server/src/beer/osm.ts';
import { withKeptOverture } from '../../server/src/beer/overture.ts';
import type { CacheLike, Env } from './index.ts';

const HOUR = 3_600_000, DAY = 86_400_000;

/** Every number that decides cost or freshness, in one place. */
export const PLACE_LIMITS = {
  /** Map squares per request. */
  maxTiles: 12,
  /** Fresh for 14 days; served stale (and refreshed in the background) up to 60; gone from the table after 90. */
  freshMs: 14 * DAY, staleMs: 60 * DAY, keepMs: 90 * DAY,
  /** Cold squares fetched from OpenStreetMap for one request; the rest are reported as pending. */
  coldPerRequest: 3,
  /** Cold fetches per network address per hour, and in total per UTC day. */
  coldPerIpHour: 40, coldPerDay: 3000,
  /** How long a lease holds (longer than a fetch can take), and how a request waits for another one's answer. */
  leaseMs: 60_000, pollEveryMs: 1000, pollMaxMs: 20_000,
  /** One OpenStreetMap query: mirrors are started two seconds apart, each given 25 s. */
  overpassTimeoutMs: 25_000, overpassStaggerMs: 2000,
  /** How long the edge cache may keep a square (freshness is judged from the square's own fetchedAt, not from this). */
  edgeCacheSeconds: 3_600, // short: places the PC stores (/admin/places) reach other data centres only when their copy expires
};

export interface PlacesOptions {
  /** Where a cold square's places come from (tests pass a fake; default: OpenStreetMap through Overpass). */
  fetchTile?: (tile: string) => Promise<BeerVenue[]>;
  /** Waiting between polls (tests make it instant). */
  sleep?: (ms: number) => Promise<void>;
  /** Replace some limits (tests). */
  limits?: Partial<typeof PLACE_LIMITS>;
}

export interface PlaceTile { venues: BeerVenue[]; fetchedAt: number }
export interface PlacesResult { tiles: Record<string, PlaceTile>; pending: string[] }

const TILE_ID = /^-?\d{1,5}_-?\d{1,6}$/;

/**
 * The squares of a request: unique, valid, within the world's map (|lat| <= 85) and at most `max`. The caller's order
 * is kept: phones list the nearest square first, and only a few cold squares are fetched per request, so those are
 * the ones that get fetched first.
 */
export function parseTiles(param: string | null, max = PLACE_LIMITS.maxTiles): { ok: true; tiles: string[] } | { ok: false; error: string } {
  const tiles = [...new Set((param ?? '').split(',').map((t) => t.trim()).filter(Boolean))];
  if (tiles.length > max) return { ok: false, error: `At most ${max} map squares at a time` };
  for (const t of tiles) {
    if (!TILE_ID.test(t)) return { ok: false, error: 'Bad map square' };
    const b = tileBounds(t);
    if (b.south < -85 - 1e-9 || b.north > 85 + 1e-9 || b.west < -180 - 1e-9 || b.east > 180 + 1e-9) return { ok: false, error: 'Map square out of range' };
  }
  return { ok: true, tiles };
}

async function defaultFetchTile(tile: string): Promise<BeerVenue[]> {
  const venues = await fetchOsmVenuesIn(tileBounds(tile), () => {}, {
    restaurants: false, parallel: true, staggerMs: PLACE_LIMITS.overpassStaggerMs, timeoutMs: PLACE_LIMITS.overpassTimeoutMs, rounds: 1,
  });
  // The box also returns places whose outline touches it: each place belongs to the square its own position is in.
  return venues.filter((v) => tileId(v.lat, v.lng) === tile);
}

// ---- edge cache ----
const edgeKey = (tile: string) => `https://places-cache.invalid/v2/tile/${tile}`;
async function readEdge(cache: CacheLike | null, tile: string): Promise<PlaceTile | null> {
  try {
    const hit = await cache?.match(edgeKey(tile));
    if (!hit) return null;
    const v = (await hit.json()) as PlaceTile;
    return Array.isArray(v?.venues) && typeof v.fetchedAt === 'number' ? v : null;
  } catch { return null; }
}
/** Forget this data centre's copy of a square (the PC just stored a newer one). Other data centres drop theirs within `edgeCacheSeconds`. */
export async function dropEdge(cache: CacheLike | null, tile: string): Promise<void> {
  try { await cache?.delete(edgeKey(tile)); } catch { /* only a speed-up */ }
}
async function writeEdge(cache: CacheLike | null, tile: string, value: PlaceTile, seconds: number): Promise<void> {
  try { await cache?.put(edgeKey(tile), new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${seconds}` } })); } catch { /* the cache is only a speed-up */ }
}

// ---- leases and counters (D1) ----
/** Take the lease on a square: returns when it runs out (the key to release it), or null when somebody holds it. */
async function takeLease(env: Env, tile: string, now: number, leaseMs: number): Promise<number | null> {
  const until = now + leaseMs;
  const r = await env.DB.prepare('INSERT INTO place_leases (tile, until) VALUES (?1, ?2) ON CONFLICT(tile) DO UPDATE SET until = excluded.until WHERE place_leases.until < ?3').bind(tile, until, now).run();
  return (r.meta.changes ?? 0) > 0 ? until : null;
}
/** Only releases our own lease: if ours ran out and somebody else took the square, theirs stays. */
async function releaseLease(env: Env, tile: string, until: number): Promise<void> {
  try { await env.DB.prepare('DELETE FROM place_leases WHERE tile = ?1 AND until = ?2').bind(tile, until).run(); } catch { /* it runs out by itself */ }
}
/** Count one cold fetch against a limit, atomically: false when the limit is already used up (nothing is counted then). */
/** Give one back (a fetch that failed delivered nothing, so it must not use up the allowance). */
async function refund(env: Env, key: string): Promise<void> {
  try { await env.DB.prepare('UPDATE place_counters SET n = n - 1 WHERE key = ?1 AND n > 0').bind(key).run(); } catch { /* the counter is only a cost cap */ }
}
async function spend(env: Env, key: string, limit: number, now: number): Promise<boolean> {
  if (limit <= 0) return false;
  const r = await env.DB.prepare('INSERT INTO place_counters (key, n, at) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = n + 1, at = ?2 WHERE n < ?3').bind(key, now, limit).run();
  return (r.meta.changes ?? 0) > 0;
}

interface Row { tile: string; fetched_at: number; json: string }
const fromRow = (r: Row): PlaceTile => ({ venues: JSON.parse(r.json) as BeerVenue[], fetchedAt: r.fetched_at });

export interface PlacesInput {
  tiles: string[];
  /** Salted hash of the caller's network address (the same hash the reports use). */
  ipHash: string;
  env: Env;
  now: number;
  cache: CacheLike | null;
  ctx?: { waitUntil(p: Promise<unknown>): void };
  opts?: PlacesOptions;
}

export async function getPlaces(input: PlacesInput): Promise<PlacesResult> {
  const { env, now, cache, ctx, ipHash } = input;
  const L = { ...PLACE_LIMITS, ...input.opts?.limits };
  const sleep = input.opts?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const fetchTile = input.opts?.fetchTile ?? defaultFetchTile;
  const out: Record<string, PlaceTile> = {};
  const stale: string[] = [];
  const background: Promise<unknown>[] = [];

  const usable = (t: string, v: PlaceTile): boolean => {
    const age = now - v.fetchedAt;
    if (age >= L.staleMs) return false;
    out[t] = v;
    if (age >= L.freshMs) stale.push(t);
    return true;
  };

  // 1. The edge cache.
  const notInEdge: string[] = [];
  for (const t of input.tiles) {
    const v = await readEdge(cache, t);
    if (!(v && usable(t, v))) notInEdge.push(t);
  }
  // 2. D1, for the squares the edge cache did not have (one query).
  if (notInEdge.length) {
    const rows = await env.DB.prepare(`SELECT tile, fetched_at, json FROM places WHERE tile IN (${notInEdge.map((_, i) => `?${i + 1}`).join(',')})`).bind(...notInEdge).all<Row>();
    for (const r of rows.results ?? []) {
      const v = fromRow(r);
      if (usable(r.tile, v)) background.push(writeEdge(cache, r.tile, v, L.edgeCacheSeconds));
    }
  }

  /** Ask OpenStreetMap for one square if nobody else is, within the caps. 'held' = somebody else is on it. */
  const fetchCold = async (tile: string, waited: number): Promise<{ kind: 'done'; value: PlaceTile } | { kind: 'held' | 'capped' | 'failed' }> => {
    const at = now + waited;
    const until = await takeLease(env, tile, at, L.leaseMs);
    if (until === null) return { kind: 'held' };
    try {
      // Caps are checked after the lease, so waiting for somebody else's answer costs nothing. The address first, so
      // an abusive address cannot drain the whole day's allowance.
      const hour = Math.floor(at / HOUR), day = new Date(at).toISOString().slice(0, 10);
      const ipKey = `ip:${ipHash}:${hour}`, dayKey = `day:${day}`;
      if (!(await spend(env, ipKey, L.coldPerIpHour, at))) return { kind: 'capped' };
      if (!(await spend(env, dayKey, L.coldPerDay, at))) { await refund(env, ipKey); return { kind: 'capped' }; }
      let venues: BeerVenue[];
      try { venues = await fetchTile(tile); } catch (e) { await refund(env, ipKey); await refund(env, dayKey); throw e; }
      // Overture places the PC stored in this square stay (a plain OpenStreetMap answer would erase them).
      const old = await env.DB.prepare('SELECT json FROM places WHERE tile = ?1').bind(tile).first<{ json: string }>();
      if (old) { try { venues = withKeptOverture(venues, JSON.parse(old.json) as BeerVenue[]); } catch { /* an unreadable old row is simply replaced */ } }
      const value: PlaceTile = { venues, fetchedAt: now };
      await env.DB.prepare('INSERT INTO places (tile, json, fetched_at, venue_count) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(tile) DO UPDATE SET json = excluded.json, fetched_at = excluded.fetched_at, venue_count = excluded.venue_count')
        .bind(tile, JSON.stringify(venues), now, venues.length).run();
      await writeEdge(cache, tile, value, L.edgeCacheSeconds);
      return { kind: 'done', value };
    } catch {
      return { kind: 'failed' }; // never cached: the next request tries again
    } finally {
      await releaseLease(env, tile, until);
    }
  };

  /** A cold square: fetch it, or wait for whoever is fetching it. null = not delivered (pending). */
  const cold = async (tile: string): Promise<PlaceTile | null> => {
    let r = await fetchCold(tile, 0);
    let waited = 0;
    while (r.kind === 'held' && waited < L.pollMaxMs) {
      await sleep(L.pollEveryMs);
      waited += L.pollEveryMs;
      const row = await env.DB.prepare('SELECT tile, fetched_at, json FROM places WHERE tile = ?1').bind(tile).first<Row>();
      if (row && now + waited - row.fetched_at < L.staleMs) return fromRow(row);
      r = await fetchCold(tile, waited); // the lease may have been released by a failure, or run out
    }
    return r.kind === 'done' ? r.value : null;
  };

  // 3. Cold squares: a few per request, the rest are pending.
  const missing = input.tiles.filter((t) => !(t in out));
  const attempt = missing.slice(0, L.coldPerRequest); // the first ones: phones send the nearest square first
  const got = await Promise.all(attempt.map(cold));
  attempt.forEach((t, i) => { const v = got[i]; if (v) out[t] = v; });

  // 4. Squares served stale: one background refresh each (the lease makes it one across all phones).
  for (const t of stale) background.push(fetchCold(t, 0));
  if (background.length) { const all = Promise.all(background); ctx ? ctx.waitUntil(all) : await all; }

  // Whatever was not delivered, in the order it was asked for.
  return { tiles: out, pending: input.tiles.filter((t) => !(t in out)) };
}

/** Nightly clean-up: squares nobody has refreshed for 90 days, leases that ran out, counters of days gone by. */
export async function purgePlaces(env: Env, now: number): Promise<void> {
  const L = PLACE_LIMITS;
  await env.DB.prepare('DELETE FROM places WHERE fetched_at < ?1').bind(now - L.keepMs).run();
  await env.DB.prepare('DELETE FROM place_leases WHERE until < ?1').bind(now).run();
  await env.DB.prepare('DELETE FROM place_counters WHERE at < ?1').bind(now - 3 * DAY).run();
}
