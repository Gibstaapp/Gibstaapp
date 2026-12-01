import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tilesForCircle, tileBounds, tileId } from '../../shared/tiles.ts';
import { fetchOsmVenuesIn } from '../../server/src/beer/osm.ts';
import { overtureForSquare, type Gated } from '../../server/src/beer/overture.ts';
import { crawlerSettings } from './settings.ts';

/**
 * Fill in cities ahead of time (run it overnight): for each city, fetch the map squares around it from OpenStreetMap on THIS
 * computer, send them to the Worker to keep, then mark the squares as wanted so the crawler (run.ts) reads the places' websites.
 * Beer only.
 *
 *   npx tsx scripts/browser-crawl/seed.ts [--city Denver] [--max-hours 8]
 *
 * Fetching here (not through the Worker) avoids the Worker's free-plan limits and its hourly cap on new squares. It is still
 * gentle on the free map servers: one square at a time with a pause. Squares the Worker already has (fresh, under 14 days) are
 * skipped, so it can be stopped and started again. Without --city it goes through cities.json in order. The key is never printed.
 */
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const { worker, key } = crawlerSettings(flag('worker'));
const only = flag('city')?.toLowerCase();
const deadline = Date.now() + (Number(flag('max-hours') ?? 10) || 10) * 3_600_000;
if (!/^https?:\/\//.test(worker) || !key) { console.error('usage: npx tsx scripts/browser-crawl/seed.ts [--city Denver] [--max-hours 8]. Needs the Worker address and crawler key: set REPORTS_URL and ADMIN_KEY (or CRAWLER_KEY), or put reportsUrl and crawlerKey in server/data/crawl.json'); process.exit(2); }

const FRESH_MS = 14 * 24 * 3_600_000, PAUSE_MS = 3_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cities = (JSON.parse(readFileSync(resolve(here, 'cities.json'), 'utf8')) as { cities: { name: string; lat: number; lng: number; radius: number }[] }).cities
  .filter((c) => !only || c.name.toLowerCase() === only);
if (!cities.length) { console.error(`no city named "${only}" in cities.json`); process.exit(2); }

async function admin<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${worker}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'X-Admin-Key': key, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path.split('?')[0]} -> ${res.status}`);
  return res.json() as Promise<T>;
}

/** The squares (of these) the Worker already holds fresh, and which of them already include Overture places. */
async function haveFresh(tiles: string[]): Promise<{ fresh: Set<string>; withOverture: Set<string> }> {
  const fresh = new Set<string>(), withOverture = new Set<string>();
  for (let i = 0; i < tiles.length; i += 40) {
    const r = await admin<{ have: Record<string, number>; withOverture?: string[] }>(`/admin/places-have?tiles=${tiles.slice(i, i + 40).join(',')}`);
    for (const [t, at] of Object.entries(r.have)) if (Date.now() - at < FRESH_MS) fresh.add(t);
    for (const t of r.withOverture ?? []) withOverture.add(t);
  }
  return { fresh, withOverture };
}

/**
 * Places Overture Maps lists around the cities (bars, breweries, liquor stores that pass the gate in server/src/beer/overture.ts). OpenStreetMap
 * alone leaves small towns nearly empty (a ski town: about 8 places where Overture has about 37). The list comes from
 * scripts/overture-websites/places-cities.ts, run here when the file is missing or over 30 days old; if that fails the seeding goes on with
 * OpenStreetMap only.
 */
function loadOverture(): Gated[] {
  const file = resolve(here, '../../server/data/overture-cities.json');
  const old = !existsSync(file) || Date.now() - statSync(file).mtimeMs > 30 * 24 * 3_600_000;
  if (old) {
    console.log('Overture places for the cities are missing or old: fetching them (a few minutes)');
    const r = spawnSync('npx', ['tsx', 'places-cities.ts'], { cwd: resolve(here, '../overture-websites'), stdio: 'inherit', shell: true });
    if (r.status !== 0) console.log('could not fetch the Overture places: continuing with OpenStreetMap only');
  }
  try { return (JSON.parse(readFileSync(file, 'utf8')) as { places: Gated[] }).places; } catch { return []; }
}
const overture = loadOverture();
console.log(`${overture.length} Overture places known`);

/** One square, read from OpenStreetMap the same way the Worker does (each place belongs to the square its own position is in), plus the Overture places OpenStreetMap lacks. */
async function fetchSquare(tile: string) {
  const venues = await fetchOsmVenuesIn(tileBounds(tile), () => {}, { restaurants: false, parallel: true, staggerMs: 2000, timeoutMs: 40_000, rounds: 1 });
  const osm = venues.filter((v) => tileId(v.lat, v.lng) === tile);
  return [...osm, ...overtureForSquare((lat, lng) => tileId(lat, lng) === tile, overture, osm)];
}
const overtureIn = (tile: string) => overture.some((g) => tileId(g.lat, g.lng) === tile);

/** Squares stored but not yet marked as wanted: marked a few at a time, so the crawler can start on a city's first places while the rest of it is still loading. */
const unmarked: string[] = [];
async function mark(force = false) {
  if (!unmarked.length || (!force && unmarked.length < 4)) return;
  const batch = unmarked.splice(0, unmarked.length);
  try { await admin('/admin/demand', { tiles: batch }); } catch (e) { unmarked.push(...batch); console.log(`  could not mark squares yet: ${(e as Error).message.slice(0, 80)}`); }
}

for (const city of cities) {
  if (Date.now() > deadline) { console.log('time is up: stopping before', city.name); break; }
  const all = tilesForCircle(city.lat, city.lng, city.radius);
  console.log(`${city.name}: ${all.length} map squares`);
  const held = await haveFresh(all);
  const have = held.fresh;
  // A stored square that has no Overture places yet, where Overture knows some, is stored again with them added.
  let todo = all.filter((t) => !have.has(t) || (!held.withOverture.has(t) && overtureIn(t)));
  const redo = todo.filter((t) => have.has(t)).length;
  if (have.size) console.log(`  ${have.size} already stored${redo ? `, ${redo} of them stored again to add places from Overture` : ''}`);
  for (let pass = 1; todo.length && pass <= 3 && Date.now() < deadline; pass++) {
    const failed: string[] = [];
    for (const tile of todo) {
      if (Date.now() > deadline) { failed.push(tile); continue; }
      try {
        const venues = await fetchSquare(tile);
        const r = await admin<{ stored: number; rejected: number }>('/admin/places', { tiles: { [tile]: venues } });
        if (r.stored) { have.add(tile); unmarked.push(tile); await mark(); } else { failed.push(tile); console.log(`  ${tile}: the Worker did not accept it`); }
      } catch (e) { failed.push(tile); console.log(`  ${tile}: ${(e as Error).message.slice(0, 120)}`); }
      console.log(`  ${have.size}/${all.length} stored`);
      await sleep(PAUSE_MS);
    }
    todo = failed;
    if (todo.length && pass < 3) { console.log(`  ${todo.length} squares failed, trying them again in 5 minutes`); await sleep(5 * 60_000); }
  }
  // Squares that were already stored before this run (and anything left over) are marked too.
  for (const t of all) if (have.has(t) && !unmarked.includes(t)) unmarked.push(t);
  const loaded = all.filter((t) => have.has(t));
  await mark(true);
  if (loaded.length) console.log(`  ${city.name}: ${loaded.length} squares marked for reading (200)`);
}
console.log('done. Now run the crawler (run.ts / npm run crawl:loop) to read the websites.');
