/**
 * Build the data files for the always-on website (GitHub Pages).
 *
 *   GIB_DB=/tmp/snap.db PREV_URL=https://<github-owner>.github.io/Gibstaapp npx tsx src/export-static.ts ../web/dist/data
 *
 * Each city is its own refresh; the others keep the data they have:
 *   REFRESH=sandiego  San Diego weed + beer (dollars)
 *   REFRESH=newyork   New York weed + beer (dollars)
 *   REFRESH=athens    Athens beer (euros)
 *   REFRESH=seattle   Seattle weed (dollars)
 *   (unset)           all three, one city after another
 * SKIP_REFRESH=1: no refreshes at all, just merge what's there (deploys after a code change).
 *
 * 1. Loads the previous snapshot from the live site, so a source that fails today keeps yesterday's data.
 * 2. Runs the normal weed refresh (all enabled sources) and the beer refresh for the home area.
 * 3. Writes weed.json / beer.json / meta.json. Products are trimmed to the cheapest ones per
 *    store + category so phones download ~1-2 MB, not 100k items. Pricing (deals, taxes,
 *    veteran/student, "I've been here") still runs on the phone, per person.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { TILE_DIR, TILE_INDEX, tileFile, tileId, type TileIndex } from '../../shared/tiles.ts';
import { withoutUnprovenSharedHours } from './beer/text-hours.ts';
import { resolve } from 'node:path';
import { REGIONS, WEED_CITIES, WEED_FILES, isBeerPrice, keepGood, regionAt, weedRegionAt, type RegionId, type WeedCityId, type BeerPrice, type BeerVenue, type Deal, type HappyHour, type Product, type RefreshStatus, type Store } from '@gib/shared';
import { beerRepo, repo, DEFAULT_PROFILE } from './db.ts';
import { config } from './config.ts';
import { refreshAll } from './refresh.ts';
import { LAUNCH_AREAS, applySeed, refreshBeer } from './beer/refresh.ts';
import { rankItems } from './pricing/engine.ts';
import { dropNonBeerWebsitePrices } from './beer/not-beer.ts';
import { withStatedSize } from './beer/size.ts';
import { collapseTwins, dedupeSame } from './beer/overture.ts';
import { coverageLosses, coverageRows } from './beer/coverage.ts';
import { otherCityPage } from './beer/other-city.ts';
import { mergeResults } from './normalize.ts';
import { repairPackWeight } from './sanitize.ts';
import './sources/register.ts';

import { mergeWeed, okAt, type WeedSnapshot } from './merge-weed.ts';
export type { WeedSnapshot };
export interface BeerSnapshot { venues: BeerVenue[]; prices: BeerPrice[]; happyHours: HappyHour[]; status: RefreshStatus; area: { lat: number; lng: number; miles: number }; areas?: { lat: number; lng: number; miles: number }[] }

const outDir = resolve(process.argv[2] ?? 'static-data');
const KEEP_PER_STORE_CATEGORY = 60;

async function fetchSnap(dir: string | undefined): Promise<{ w: WeedSnapshot | null; b: BeerSnapshot | null }> {
  if (!dir) return { w: null, b: null };
  const get = <T>(f: string) => fetch(`${dir.replace(/\/+$/, '')}/${f}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() as Promise<T> : null)).catch(() => null);
  // One weed file per city (weed.json = San Diego, weed-nyc.json = New York): read them all as one snapshot.
  const [b, ...ws] = await Promise.all([get<BeerSnapshot>('beer.json'), ...Object.values(WEED_FILES).map((f) => get<WeedSnapshot>(f!))]);
  const got = ws.filter((x): x is WeedSnapshot => !!x);
  const w = got.length ? {
    stores: got.flatMap((x) => x.stores), products: got.flatMap((x) => x.products), deals: got.flatMap((x) => x.deals),
    status: { running: false, lastRefreshAt: got.map((x) => x.status.lastRefreshAt ?? '').sort().pop(), sources: got.flatMap((x) => x.status.sources) },
  } : null;
  return { w, b };
}

/**
 * Start from the best data we already have, so a source that fails today keeps its last good data:
 *  - PREV_URL: the live website's current data
 *  - PC_DATA_URL: data pushed by the PC to the `data` branch (the PC can reach sources GitHub can't, e.g. Dutchie)
 */
async function loadPrevious(): Promise<BeerSnapshot | null> {
  const prev = await fetchSnap(process.env.PREV_URL && `${process.env.PREV_URL.replace(/\/+$/, '')}/data`);
  const pc = await fetchSnap(process.env.PC_DATA_URL);
  const w = mergeWeed([prev.w, pc.w].filter((x): x is WeedSnapshot => !!x));
  if (w) { repo.replaceCatalog(w.stores, w.products, w.deals); repo.setRefreshStatus(w.status); console.log(`[export] starting weed data: ${w.products.length} products (${w.status.sources.map((s) => s.source).join(', ')})`); }
  for (const b of [prev.b, pc.b].filter((x): x is BeerSnapshot => !!x).sort((a, b) => okAt(a.status, 'bar-websites') - okAt(b.status, 'bar-websites'))) {
    beerRepo.upsertVenues(b.venues);
    if (b.prices.length || b.happyHours.length) beerRepo.replaceWebsiteFor(b.venues.map((v) => v.id), b.prices.filter((p) => p.source === 'website'), b.happyHours);
    if (b.venues.length) beerRepo.setStatus(b.status);
    console.log(`[export] starting beer data: ${b.venues.length} places`);
  }
  return prev.b; // what the live site shows now: the coverage guard compares the new build against it
}

/** Keep the cheapest products per store and category, ranked as someone in that city sees them. */
function trimProducts(stores: Store[], products: Product[], deals: Deal[], region: WeedCityId): Product[] {
  const storeMap = new Map(stores.map((s) => [s.id, s]));
  const keep = new Set<string>();
  const c = WEED_CITIES[region].center;
  const viewer = region === 'us' ? DEFAULT_PROFILE : { ...DEFAULT_PROFILE, lat: c.lat, lng: c.lng, radiusMiles: c.miles };
  for (const mode of ['pickup', 'delivery'] as const) {
    const ranked = rankItems(products, storeMap, deals, new Map(), viewer, { mode });
    const count = new Map<string, number>();
    for (const it of ranked) {
      const key = `${it.store.id}|${it.product.category}`;
      const n = count.get(key) ?? 0;
      if (n >= KEEP_PER_STORE_CATEGORY) continue;
      count.set(key, n + 1);
      keep.add(it.product.id);
    }
  }
  return products.filter((p) => keep.has(p.id));
}

/**
 * The beer data cut into map squares (shared/tiles.ts): data/beer/<square>.json for every square with a place in it,
 * plus data/beer/index.json (which squares exist, and the freshness line). Phones read these instead of beer.json,
 * which stays as the pipeline's own copy (the next run reads it back from the live site).
 */
function writeBeerTiles(b: BeerSnapshot): { count: number; maxBytes: number } {
  const circles = [b.area, ...(b.areas ?? [])];
  const byTile = new Map<string, { venues: BeerVenue[]; prices: BeerPrice[]; happyHours: HappyHour[] }>();
  const slot = (id: string) => byTile.get(id) ?? byTile.set(id, { venues: [], prices: [], happyHours: [] }).get(id)!;
  const tileOf = new Map<string, string>();
  for (const v of b.venues) { const id = tileId(v.lat, v.lng); tileOf.set(v.id, id); slot(id).venues.push(v); }
  for (const p of b.prices) { const id = tileOf.get(p.venueId); if (id) slot(id).prices.push(p); }
  for (const h of b.happyHours) { const id = tileOf.get(h.venueId); if (id) slot(id).happyHours.push(h); }
  mkdirSync(resolve(outDir, TILE_DIR), { recursive: true });
  const index: TileIndex<RefreshStatus> = { v: 1, builtAt: new Date().toISOString(), tiles: [], sizes: {}, areas: circles, venues: b.venues.length, status: b.status };
  let maxBytes = 0;
  for (const [id, t] of byTile) {
    index.tiles.push(id);
    const json = JSON.stringify(t);
    maxBytes = Math.max(maxBytes, json.length);
    index.sizes![id] = Buffer.byteLength(json);
    writeFileSync(resolve(outDir, tileFile(id)), json);
  }
  writeFileSync(resolve(outDir, TILE_INDEX), JSON.stringify(index));
  return { count: index.tiles.length, maxBytes };
}

const liveBefore = await loadPrevious();
// Hand-checked deals (beer-seed.json) always go in, even when nothing is refreshed: the previous snapshot only
// carries over website-found prices, so without this a code-only deploy dropped them.
applySeed();
const weedBefore = repo.refreshStatus(), beerBefore = beerRepo.status();
console.log('[export] sources:', Object.entries(config.sources).filter(([, on]) => on).map(([k]) => k).join(', '));
// SKIP_REFRESH=1: just export what's in the database (for testing).
const only = ({ sandiego: 'us', newyork: 'nyc', athens: 'europe', losangeles: 'la', sanfrancisco: 'sf', seattle: 'seattle', mammoth: 'mammoth' } as const)[process.env.REFRESH ?? ''];
if (process.env.SKIP_REFRESH) {
  // just merge
} else if (only) {
  console.log(`[export] ${process.env.REFRESH} only`);
  // Weed (San Diego / New York) and beer for that city run side by side; one failing doesn't stop the other.
  await Promise.all([
    only === 'europe' ? null : refreshAll({ region: only }).catch((e) => console.error('[export] weed', e)),
    // Los Angeles, San Francisco and Seattle: weed-only here (Seattle's beer runs in its own launch-city refresh, not under REFRESH=seattle).
    only === 'la' || only === 'sf' || only === 'seattle' || only === 'mammoth' ? null : refreshBeer({ region: only, forceOsm: true }).catch((e) => console.error('[export] beer', e)),
  ]);
} else {
  await Promise.all([
    refreshAll().catch((e) => console.error('[export] weed', e)),
    refreshBeer({ forceOsm: true }).catch((e) => console.error('[export] beer', e)),
  ]);
}
const weedRun = repo.refreshStatus();

const weedStatus = keepGood(weedRun, weedBefore);
beerRepo.setStatus(keepGood(beerRepo.status(), beerBefore));

// One weed file per city, each trimmed as someone in that city sees it.
const allStores = repo.stores(), allProducts = repo.products(), allDeals = repo.deals();
const weedFiles = Object.entries(WEED_FILES).map(([region, file]) => {
  const ids = new Set(allStores.filter((s) => weedRegionAt(s) === region).map((s) => s.id));
  const stores = allStores.filter((s) => ids.has(s.id)), deals = allDeals.filter((d) => ids.has(d.storeId));
  const products = trimProducts(stores, allProducts.filter((p) => ids.has(p.storeId)), deals, region as WeedCityId);
  const used = new Set(products.map((p) => p.storeId));
  const snap: WeedSnapshot = {
    stores: stores.filter((s) => used.has(s.id)), products, deals: deals.filter((d) => used.has(d.storeId)),
    status: { ...weedStatus, sources: weedStatus.sources.filter((s) => (s.region ?? 'us') === region) },
  };
  return { file: file!, snap };
});
const home = DEFAULT_PROFILE;
// Restaurants go in only when their own menu shows beer prices or a happy hour; food at most 10 per place.
// Website prices saved before a not-beer rule existed (soft drinks, wine...) are left out of the site too.
const venueById = new Map(beerRepo.venues().map((v) => [v.id, v]));
const elsewhere = (x: { venueId: string; source: string; sourceUrl?: string }) => {
  const v = venueById.get(x.venueId);
  return !!v && x.source === 'website' && otherCityPage(x.sourceUrl, regionAt(v).id, v.website, v);
};
// A restaurant's price counts as beer only when something on its menu shows it is a beer (see hasBeerEvidence). One pass, one list.
const filtered = dropNonBeerWebsitePrices(beerRepo.prices().filter((p) => p.source !== 'user'), (vid) => venueById.get(vid)?.kind === 'restaurant', isBeerPrice);
// Safety net: a filter bug once removed every restaurant price and nobody saw it. Normally this removes about 2% of the website beer
// prices; if it removes a third, something is wrong, so the export stops and the old data stays online.
if (filtered.considered >= 200 && filtered.notBeer + filtered.noEvidence > filtered.considered * 0.33) throw new Error(`[export] the beer filters would remove ${filtered.notBeer + filtered.noEvidence} of ${filtered.considered} website beer prices: not publishing`);
console.log(`[export] beer filters: ${filtered.notBeer} not beer, ${filtered.noEvidence} restaurant prices with no sign of beer, of ${filtered.considered} website beer prices`);
const allPrices = filtered.kept.filter((p) => !elsewhere(p)).map(withStatedSize);
const allHh = beerRepo.happyHours().filter((h) => !elsewhere(h));
const beerInfo = new Set([...allPrices.filter((p) => p.category !== 'food').map((p) => p.venueId), ...allHh.map((h) => h.venueId)]);
// One place listed twice (map point + building outline, two Overture records) is shown once; its prices follow the copy that stays.
const infoCount = new Map<string, number>();
for (const p of allPrices) if (p.category !== 'food') infoCount.set(p.venueId, (infoCount.get(p.venueId) ?? 0) + 1);
for (const h of allHh) infoCount.set(h.venueId, (infoCount.get(h.venueId) ?? 0) + 1);
const twins = collapseTwins(beerRepo.venues(), (id) => infoCount.get(id) ?? 0);
const follow = (id: string) => twins.moved.get(id) ?? id;
if (twins.moved.size) console.log(`[export] ${twins.moved.size} places listed twice are shown once`);
const proven = withoutUnprovenSharedHours(twins.venues);
if (proven.dropped) console.log(`[export] ${proven.dropped} site hours not published: a site gives several places identical hours and no page proves them`);
const beerVenues = proven.venues.filter((v) => v.kind !== 'restaurant' || beerInfo.has(follow(v.id)) || beerInfo.has(v.id));
const kept = new Set(beerVenues.map((v) => v.id));
const foodCount = new Map<string, number>();
const beer: BeerSnapshot = {
  venues: beerVenues,
  prices: (twins.moved.size ? dedupeSame : <T,>(x: T[]) => x)(allPrices.map((p) => (twins.moved.has(p.venueId) ? { ...p, venueId: follow(p.venueId) } : p))).filter((p) => kept.has(p.venueId) && (p.category !== 'food' || (foodCount.set(p.venueId, (foodCount.get(p.venueId) ?? 0) + 1).get(p.venueId)! <= 10))),
  happyHours: (twins.moved.size ? dedupeSame : <T,>(x: T[]) => x)(allHh.map((h) => (twins.moved.has(h.venueId) ? { ...h, venueId: follow(h.venueId) } : h))).filter((h) => kept.has(h.venueId)),
  status: beerRepo.status(),
  area: { lat: home.lat, lng: home.lng, miles: 25 },
  // Every area whose places are in this file (home + launch cities like Athens).
  areas: [{ lat: home.lat, lng: home.lng, miles: 25 }, ...LAUNCH_AREAS.map(({ lat, lng, miles }) => ({ lat, lng, miles }))],
};

// Coverage guard: a build that has lost a large share of the places, prices or hours the live site shows is not published
// (every regression so far looked fine to the tests and showed up only as less information). ALLOW_COVERAGE_DROP=1 overrides it.
if (liveBefore && liveBefore.venues.length >= 500) {
  const losses = coverageLosses(coverageRows(liveBefore.venues, liveBefore.prices, liveBefore.happyHours), coverageRows(beer.venues, beer.prices, beer.happyHours));
  for (const l of losses) console.error(`[export] coverage: area ${l.area}: ${l.what} ${l.before} -> ${l.after}; e.g. ${l.lostIds.slice(0, 8).map((id) => liveBefore.venues.find((v) => v.id === id)?.name ?? id).join(', ')}`);
  if (losses.length && process.env.ALLOW_COVERAGE_DROP !== '1') throw new Error(`[export] ${losses.length} area(s) lost more than 15% of their places, prices or hours compared with the live site: not publishing (set ALLOW_COVERAGE_DROP=1 to override)`);
  console.log(`[export] coverage guard: ok against the live site (${liveBefore.venues.length} places)`);
}

mkdirSync(outDir, { recursive: true });
for (const { file, snap } of weedFiles) writeFileSync(resolve(outDir, file), JSON.stringify(snap));
writeFileSync(resolve(outDir, 'beer.json'), JSON.stringify(beer));
const tiles = writeBeerTiles(beer);
writeFileSync(resolve(outDir, 'meta.json'), JSON.stringify({ builtAt: new Date().toISOString(), weed: weedStatus, beer: beer.status }));
console.log(`[export] beer tiles: ${tiles.count} files, largest ${(tiles.maxBytes / 1024).toFixed(0)} KB`);
console.log(`[export] wrote ${outDir}: ${weedFiles.map(({ file, snap }) => `${file} ${snap.stores.length} stores / ${snap.products.length} products`).join(', ')}, ${beer.venues.length} beer places, ${beer.prices.length} beer prices`);
process.exit(0);
