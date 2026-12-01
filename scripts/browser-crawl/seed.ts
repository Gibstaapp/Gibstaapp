import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tilesForCircle } from '../../shared/tiles.ts';
import { crawlerSettings } from './settings.ts';

/**
 * Fill in cities ahead of time (run it overnight): for each city, make the Worker load the map squares around it from
 * OpenStreetMap, then mark the squares as wanted so the crawler (run.ts) reads the places' websites. Beer only.
 *
 *   ADMIN_KEY=... npx tsx scripts/browser-crawl/seed.ts --worker https://<the worker> [--city Denver] [--max-hours 8]
 *
 * The Worker limits how fast new squares are loaded (40 an hour per address, 3 at a time), so this paces itself: about one
 * city an hour. It can be stopped and started again, squares already loaded are served from the Worker's saved copy.
 * Without --city it goes through cities.json in order. The key is read from ADMIN_KEY and never printed.
 */
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const { worker, key } = crawlerSettings(flag('worker'));
const only = flag('city')?.toLowerCase();
const deadline = Date.now() + (Number(flag('max-hours') ?? 10) || 10) * 3_600_000;
if (!/^https?:\/\//.test(worker) || !key) { console.error('usage: npx tsx scripts/browser-crawl/seed.ts [--city Denver] [--max-hours 8]. Needs the Worker address and crawler key: set REPORTS_URL and ADMIN_KEY (or CRAWLER_KEY), or put reportsUrl and crawlerKey in server/data/crawl.json'); process.exit(2); }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cities = (JSON.parse(readFileSync(resolve(here, 'cities.json'), 'utf8')) as { cities: { name: string; lat: number; lng: number; radius: number }[] }).cities
  .filter((c) => !only || c.name.toLowerCase() === only);
if (!cities.length) { console.error(`no city named "${only}" in cities.json`); process.exit(2); }

/** Ask the Worker for squares (12 at a time, as it allows); returns the ones still not loaded. */
async function load(tiles: string[]): Promise<string[]> {
  const res = await fetch(`${worker}/places?tiles=${tiles.join(',')}`, { headers: { Origin: 'https://gibstaapp.github.io' } });
  if (!res.ok) throw new Error(`/places -> ${res.status}`);
  return ((await res.json()) as { pending?: string[] }).pending ?? [];
}

for (const city of cities) {
  if (Date.now() > deadline) { console.log('time is up: stopping before', city.name); break; }
  const all = tilesForCircle(city.lat, city.lng, city.radius);
  console.log(`${city.name}: ${all.length} map squares`);
  let todo = all, idle = 0;
  while (todo.length && Date.now() < deadline) {
    const next: string[] = [];
    for (let i = 0; i < todo.length; i += 12) {
      try { next.push(...await load(todo.slice(i, i + 12))); } catch (e) { console.log(`  ${(e as Error).message}`); next.push(...todo.slice(i, i + 12)); }
    }
    idle = next.length === todo.length ? idle + 1 : 0;
    console.log(`  ${all.length - next.length}/${all.length} loaded`);
    todo = next;
    // Nothing moved: the hourly limit is probably used up. Wait it out instead of hammering the Worker.
    if (todo.length) await sleep(idle ? Math.min(10 * 60_000, idle * 120_000) : 5_000);
    if (idle >= 8) { console.log('  no progress for a long time, moving on'); break; }
  }
  const loaded = all.filter((t) => !todo.includes(t));
  if (loaded.length) {
    const r = await fetch(`${worker}/admin/demand`, { method: 'POST', headers: { 'X-Admin-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ tiles: loaded }) });
    console.log(`  ${city.name}: ${loaded.length} squares marked for reading (${r.status})`);
  }
}
console.log('done. Now run the crawler (run.ts / npm run crawl:loop) to read the websites.');
