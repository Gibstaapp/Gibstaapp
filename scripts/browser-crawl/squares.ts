import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tileBounds, tileId } from '../../shared/tiles.ts';
import { fetchOsmVenuesIn } from '../../server/src/beer/osm.ts';
import { overtureForSquare, type Gated } from '../../server/src/beer/overture.ts';
import type { BeerVenue } from '../../shared/beer.ts';

/**
 * What the PC does to fill in one map square for the Worker, shared by the city seeding (seed.ts) and the demand seeding (seed-demand.ts):
 * the places OpenStreetMap lists in it (read the same way the Worker does, so each place is in the square its own position is in),
 * plus the Overture places OpenStreetMap lacks.
 */
const here = dirname(fileURLToPath(import.meta.url));

/** Calls to the Worker's /admin endpoints with the crawler key (never printed). */
export function adminClient(worker: string, key: string) {
  return async function admin<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${worker}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'X-Admin-Key': key, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`${path.split('?')[0]} -> ${res.status}`);
    return res.json() as Promise<T>;
  };
}

/** OpenStreetMap places of one square (restaurants are not read on this route). */
export async function osmSquare(tile: string): Promise<BeerVenue[]> {
  const venues = await fetchOsmVenuesIn(tileBounds(tile), () => {}, { restaurants: false, parallel: true, staggerMs: 2000, timeoutMs: 40_000, rounds: 1 });
  return venues.filter((v) => tileId(v.lat, v.lng) === tile);
}

/** The square's list: the OpenStreetMap places plus the Overture places OpenStreetMap lacks. */
export function withOverture(tile: string, osm: BeerVenue[], overture: Gated[]): BeerVenue[] {
  return [...osm.filter((v) => v.source !== 'overture'), ...overtureForSquare((lat, lng) => tileId(lat, lng) === tile, overture, osm.filter((v) => v.source !== 'overture'))];
}

/**
 * The Overture places (bars, breweries, liquor stores that pass the gate) inside a circle, from scripts/overture-websites/places-cities.ts
 * (it has its own dependency, DuckDB, so it runs as its own process). null when it could not run: the caller goes on with OpenStreetMap only.
 */
export function overtureAround(lat: number, lng: number, miles: number): Gated[] | null {
  const dir = mkdtempSync(resolve(tmpdir(), 'gib-overture-'));
  const out = resolve(dir, 'places.json');
  try {
    const r = spawnSync('npx', ['tsx', 'places-cities.ts', '--only-areas', '--area', `${lat.toFixed(4)},${lng.toFixed(4)},${miles}`, '--out', out],
      { cwd: resolve(here, '../overture-websites'), stdio: 'ignore', shell: true, timeout: 10 * 60_000 });
    if (r.status !== 0) return null;
    return (JSON.parse(readFileSync(out, 'utf8')) as { places: Gated[] }).places;
  } catch { return null; } finally { rmSync(dir, { recursive: true, force: true }); }
}
