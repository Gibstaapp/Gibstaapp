import { crawlerSettings } from './settings.ts';
import { clusterTiles } from './cluster.ts';
import { adminClient, osmSquare, overtureAround, withOverture } from './squares.ts';
import type { BeerVenue } from '../../shared/beer.ts';

/**
 * Fill in the places of every map square people searched, so a town nobody prepared (a trip, a friend's city) gets its bars, breweries and
 * stores from OpenStreetMap AND Overture Maps without anyone running anything by hand. Phones that search outside the daily areas make
 * the Worker note the squares; this asks the Worker for those squares (GET /admin/wanted-squares, most asked-for first), stores their places
 * (POST /admin/places, which also remembers the square as seeded) and marks them wanted so the crawler (run.ts / loop.ts) reads the websites.
 *
 *   npx tsx scripts/browser-crawl/seed-demand.ts                 one round, then stop
 *   npx tsx scripts/browser-crawl/seed-demand.ts --watch         keep asking every 10 minutes (Ctrl+C to stop)
 *   npx tsx scripts/browser-crawl/seed-demand.ts --tiles 376_-1190,376_-1189   these squares, whatever the queue says (to try it)
 *   --limit 40 squares per round (at most 60), --max-hours 10 when watching
 *
 * A round never takes more squares than --limit: anyone can make the Worker note squares, so this is what keeps the work bounded.
 * Places stored for a square before (by the Worker, or earlier seeding) are added to, not asked from OpenStreetMap again.
 */
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const { worker, key } = crawlerSettings(flag('worker'));
const watch = args.includes('--watch');
const limit = Math.min(60, Math.max(1, Math.floor(Number(flag('limit') ?? 40)) || 40));
const deadline = Date.now() + (Number(flag('max-hours') ?? 10) || 10) * 3_600_000;
const given = flag('tiles')?.split(',').map((t) => t.trim()).filter((t) => /^-?\d{1,5}_-?\d{1,6}$/.test(t));
if (!/^https?:\/\//.test(worker) || !key) { console.error('usage: npx tsx scripts/browser-crawl/seed-demand.ts [--watch] [--tiles a,b] [--limit 40]. Needs the Worker address and crawler key: set REPORTS_URL and ADMIN_KEY (or CRAWLER_KEY), or put them in server/data/crawl.json.'); process.exit(2); }

const admin = adminClient(worker, key);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PAUSE_MS = 3_000, IDLE_MS = 10 * 60_000;
const failures = new Map<string, number>(); // clusters whose Overture query failed: tried again later, but not forever in one run

async function round(): Promise<number> {
  const tiles = given ?? (await admin<{ tiles: string[] }>(`/admin/wanted-squares?limit=${limit}`)).tiles;
  if (!tiles.length) return 0;
  console.log(`${tiles.length} squares wanted`);
  let done = 0;
  for (const cluster of clusterTiles(tiles)) {
    if (Date.now() > deadline) break;
    const id = `${cluster.lat.toFixed(2)},${cluster.lng.toFixed(2)}`;
    if ((failures.get(id) ?? 0) >= 2) { console.log(`  around ${id}: Overture failed twice, leaving these ${cluster.tiles.length} squares for later`); continue; }
    console.log(`  around ${id}: ${cluster.tiles.length} squares, radius ${cluster.miles} miles`);
    const overture = overtureAround(cluster.lat, cluster.lng, cluster.miles);
    if (!overture) { failures.set(id, (failures.get(id) ?? 0) + 1); console.log('    could not read Overture: leaving these squares for the next round'); continue; }
    const stored: string[] = [];
    let places = 0, fromOverture = 0;
    for (const tile of cluster.tiles) {
      try {
        const have = (await admin<{ tiles: Record<string, BeerVenue[]> }>(`/admin/places-list?tiles=${tile}`)).tiles[tile];
        let osm = have;
        if (!osm) { osm = await osmSquare(tile); await sleep(PAUSE_MS); } // only a square nobody stored goes to OpenStreetMap
        const venues = withOverture(tile, osm, overture);
        const r = await admin<{ stored: number }>('/admin/places', { tiles: { [tile]: venues } });
        if (!r.stored) { console.log(`    ${tile}: the Worker did not accept it`); continue; }
        stored.push(tile); places += venues.length; fromOverture += venues.filter((v) => v.source === 'overture').length;
      } catch (e) { console.log(`    ${tile}: ${(e as Error).message.slice(0, 120)}`); }
    }
    if (stored.length) { await admin('/admin/demand', { tiles: stored }).catch((e) => console.log(`    could not mark squares: ${(e as Error).message}`)); }
    done += stored.length;
    console.log(`    ${stored.length}/${cluster.tiles.length} squares stored: ${places} places (${fromOverture} from Overture)`);
  }
  return done;
}

console.log(`demand seeding for ${worker.replace(/^https?:\/\//, '')}${watch ? ' (watching)' : ''}`);
for (;;) {
  let n = 0;
  try { n = await round(); } catch (e) { console.log(`round failed: ${(e as Error).message}`); }
  if (!watch || given || Date.now() > deadline) break;
  console.log(n ? 'more squares may be waiting: next round in 15 s' : `nothing wanted: asking again in ${IDLE_MS / 60_000} min`);
  await sleep(n ? 15_000 : IDLE_MS);
}
console.log('done. The crawler (run.ts / loop.ts) reads the websites of the places in these squares.');
