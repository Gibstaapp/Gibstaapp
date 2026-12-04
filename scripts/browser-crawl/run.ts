import type { BeerPrice, BeerVenue, HappyHour } from '@gib/shared';
import { crawlVenueSites } from '../../server/src/beer/websites.ts';
import { fixedCurrencyAt } from '../../shared/areas.ts';
import { crawlerSettings } from './settings.ts';

/**
 * Read, with a real browser, the places the Worker could not read with plain fetch (sites built by JavaScript, PDF menus),
 * and send what was found back to the Worker so the next phone gets it. See worker/src/admin.ts and README.md next to this.
 *
 *   ADMIN_KEY=... npx tsx scripts/browser-crawl/run.ts --worker https://<the worker> [--limit 100]
 *
 * The key is read from the ADMIN_KEY environment variable (preferred) or --key. It is only ever sent in the X-Admin-Key
 * header of the two requests below; it is never printed.
 */
const args = process.argv.slice(2);
const flag = (name: string): string | undefined => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const { worker, key } = crawlerSettings(flag('worker'), flag('key'));
const limit = Math.min(300, Math.max(1, Math.floor(Number(flag('limit') ?? 100)) || 100));
const BATCH = 50;
// Fewer browser tabs at once when memory is short (see overnight.ts); the environment variable is set there.
const concurrency = Math.max(1, Math.min(6, Number(process.env.CRAWL_CONCURRENCY) || 4));

if (!/^https?:\/\//.test(worker) || !key) {
  console.error('usage: npx tsx scripts/browser-crawl/run.ts [--limit 100]. Needs the Worker address and crawler key: set REPORTS_URL and ADMIN_KEY (or CRAWLER_KEY), or put reportsUrl and crawlerKey in server/data/crawl.json');
  console.error('       (the Worker address can also come from REPORTS_URL, the key from --key; prefer the environment variable)');
  process.exit(2);
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Errors say what happened but never repeat the request headers.
  const res = await fetch(`${worker}${path}`, { ...init, headers: { 'X-Admin-Key': key, ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status}${res.status === 404 ? ' (is ADMIN_KEY set on the Worker, and the schema up to date?)' : res.status === 403 ? ' (wrong admin key?)' : ''}`);
  return res.json() as Promise<T>;
}

// Two lists: places the Worker read but could not finish (JavaScript sites, PDF menus), and places in squares people searched that
// nobody has read yet (the free route to new areas: the Worker only records the search, this job does the reading).
const needing = (await call<{ venues: BeerVenue[] }>(`/admin/needs-browser?limit=${limit}`)).venues;
// Only as many from the queue as there is room for: places the queue hands out are claimed, and one that is cut after being claimed would not be read.
const room = limit - needing.length;
const fresh = room > 0
  ? await call<{ venues: BeerVenue[]; tiles: Record<string, string>; neverRead?: string[] }>(`/admin/unread?limit=${room}`)
  : { venues: [] as BeerVenue[], tiles: {} as Record<string, string>, neverRead: [] as string[] };
const seen = new Set(needing.map((v) => v.id));
const queued = [...needing, ...fresh.venues.filter((v) => !seen.has(v.id))].slice(0, limit);
// Room left: places read before this job sent opening hours (their hours were never stored) are read once more, for the hours.
const spare = limit - queued.length;
const hoursPass = spare > 0 ? (await call<{ venues: BeerVenue[] }>(`/admin/hours-pass?limit=${spare}`).catch(() => ({ venues: [] as BeerVenue[] }))).venues.filter((v) => !queued.some((q) => q.id === v.id)) : [];
const venues = [...queued, ...hoursPass];
const tiles: Record<string, string> = Object.fromEntries(venues.filter((v) => fresh.tiles[v.id]).map((v) => [v.id, fresh.tiles[v.id]]));
console.log(`${needing.length} places need a browser, ${fresh.venues.length} have never been read, ${hoursPass.length} re-read for their opening hours`);
if (!venues.length) process.exit(3); // 3 = nothing to read right now (loop.ts waits longer after this; after a round that did work it goes straight on)

const t0 = Date.now();
// PDFs on (menus), a real browser for JavaScript sites, OCR for menus that are only pictures.
// Prices are read in the place's own money: dollars in the U.S., euros in Athens. Anywhere else (Canada, Mexico, Japan...) is not read
// at all and is recorded as skipped: a "$" menu there is not U.S. dollars, and the parsers only understand these two.
const money = (v: BeerVenue) => fixedCurrencyAt(v);
const unsupported = venues.filter((v) => !money(v));
const log = (m: string) => console.log(`  ${m}`);
const empty = { prices: [] as BeerPrice[], happyHours: [] as HappyHour[], readIds: [] as string[], closedIds: [] as string[] };
const usdVenues = venues.filter((v) => money(v) === 'USD'), eurVenues = venues.filter((v) => money(v) === 'EUR');
const opts = { renderPages: 200, ocrPages: 60 };
const ru = usdVenues.length ? await crawlVenueSites(usdVenues, log, concurrency, 'USD', opts) : empty;
const re = eurVenues.length ? await crawlVenueSites(eurVenues, log, concurrency, 'EUR', opts) : empty;
const r = { prices: [...ru.prices, ...re.prices], happyHours: [...ru.happyHours, ...re.happyHours], readIds: [...ru.readIds, ...re.readIds], closedIds: [...ru.closedIds, ...re.closedIds], hours: { ...(ru as { hours?: Record<string, string> }).hours, ...(re as { hours?: Record<string, string> }).hours } as Record<string, string> };
if (unsupported.length) console.log(`  ${unsupported.length} places are outside the U.S. and Athens (other money): recorded as skipped, not read`);

// Only places the crawler really read are sent: a site that did not answer today must not wipe what is stored.
const read = new Set(r.readIds);
const closed = new Set(r.closedIds);
const neverRead = new Set(fresh.neverRead ?? []);
// If almost nothing answered, this computer was probably offline for a while: say nothing about those places (no "unreachable for 3 days"),
// they are simply picked up again by a later round.
const tried = venues.filter((v) => money(v) && !closed.has(v.id)).length;
const offline = tried >= 10 && read.size < tried * 0.25;
if (offline) console.log(`  only ${read.size} of ${tried} places answered: the connection was probably down (offline), so none are marked as unreachable`);
const results: Record<string, { prices: BeerPrice[]; happyHours: HappyHour[]; status: string; openingHours?: string }> = {};
let withBeer = 0, withAny = 0, beerPrices = 0, happyHours = 0;
for (const v of venues) {
  if (!money(v)) { results[v.id] = { prices: [], happyHours: [], status: 'skipped' }; continue; }
  if (closed.has(v.id)) { results[v.id] = { prices: [], happyHours: [], status: 'closed' }; continue; }
  // A place nobody has ever read whose site did not answer is noted as unreachable (nothing stored to lose), so it is not tried again for 3 days.
  if (!read.has(v.id)) { if (neverRead.has(v.id) && !offline) results[v.id] = { prices: [], happyHours: [], status: 'unreachable' }; continue; }
  const prices = r.prices.filter((p) => p.venueId === v.id);
  const hh = r.happyHours.filter((h) => h.venueId === v.id);
  const beer = prices.filter((p) => p.category !== 'food').length;
  results[v.id] = { prices, happyHours: hh, status: 'ok', ...(r.hours[v.id] ? { openingHours: r.hours[v.id] } : {}) };
  if (beer) withBeer++;
  if (beer || hh.length) withAny++;
  beerPrices += beer; happyHours += hh.length;
}

let accepted = 0, dropped = 0;
const ids = Object.keys(results);
for (let i = 0; i < ids.length; i += BATCH) {
  const part = Object.fromEntries(ids.slice(i, i + BATCH).map((id) => [id, results[id]]));
  const out = await call<{ accepted: number; dropped: number }>('/admin/ingest', { method: 'POST', body: JSON.stringify({ results: part, tiles: Object.fromEntries(Object.keys(part).filter((id) => tiles[id]).map((id) => [id, tiles[id]])) }) });
  accepted += out.accepted; dropped += out.dropped;
}

console.log(`\nbrowser crawl: ${venues.length} places asked for, ${ids.length} read (${venues.length - ids.length} did not answer and were left as they were), ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(`  ${withAny} now have a beer price or happy hour (${withBeer} with a beer price): ${beerPrices} beer prices, ${happyHours} happy hours`);
console.log(`  the Worker accepted ${accepted} places and dropped ${dropped} items`);
// Nothing new from the queue (only a place that keeps needing a browser): tell loop.ts to wait instead of starting the next round at once.
if (!fresh.venues.length && !hoursPass.length) process.exit(3);
// Leave explicitly: a leftover browser or OCR worker kept one round alive for 75 minutes (loop.ts had to kill it).
process.exit(0);
