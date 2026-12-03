import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BeerPrice, BeerVenue, HappyHour, RefreshStatus, SourceStatus } from '@gib/shared';
import { beerRepo, repo, DEFAULT_PROFILE, type BeerArea } from '../db.ts';
import { BEER_STATUS_SOURCES, REGIONS, regionAt, type RegionId } from '@gib/shared';
import { haversineMiles } from '../pricing/engine.ts';
import { fetchOsmVenues } from './osm.ts';
import { crawlVenueSites, deepCrawl } from './websites.ts';
import { applyWebsiteHints, type HintsFile, type WebsiteHint } from './hints.ts';
import { fillFromStored, keepKnown, mergeOverture, type Gated } from './overture.ts';
import { inGreece } from '../hours.ts';
import { confirmGone } from './osm-check.ts';

/**
 * Beer data is location-based: wherever someone opens the beer tab, we load the places around
 * them from OpenStreetMap (once, then refresh weekly) and read those places' websites for
 * happy hours and prices. Only sources that are online and reasonably reliable; nothing is guessed.
 */
const here = dirname(fileURLToPath(import.meta.url));
export const SEED_FILE = resolve(here, '../../beer-seed.json');
const OSM_MAX_AGE_MS = 6 * 86400_000;      // places don't change often; Overpass is slow
const AREA_KEEP_MS = 30 * 86400_000;       // stop refreshing areas nobody has looked at in a month
const HOME_MILES = 25;
/** Cities we launched in, refreshed every day next to home (so they load instantly on the website). */
/** Restaurants read per city per run, nearest the center first. */
export const MAX_RESTAURANTS = 2500;
/** Ids of the restaurants past the read cap: counted in each area separately, nearest to that area's center first (a place belongs to its nearest area). */
export function restaurantsPastCap(rest: { id: string; lat: number; lng: number }[], areas: { lat: number; lng: number }[], max: number): Set<string> {
  const centers = areas.length ? areas : [{ lat: 0, lng: 0 }];
  const nearest = (v: { lat: number; lng: number }) => centers.reduce((best, a, i) => (haversineMiles(a.lat, a.lng, v.lat, v.lng) < haversineMiles(centers[best].lat, centers[best].lng, v.lat, v.lng) ? i : best), 0);
  const past = new Set<string>();
  centers.forEach((a, ai) => {
    rest.filter((v) => nearest(v) === ai).sort((x, y) => haversineMiles(a.lat, a.lng, x.lat, x.lng) - haversineMiles(a.lat, a.lng, y.lat, y.lng)).forEach((v, i) => { if (i >= max) past.add(v.id); });
  });
  return past;
}
/** Restaurants are read in turns: each one every RESTAURANT_DAYS days. Hand-checked ones (seed) every day. */
export const RESTAURANT_DAYS = 4;
/** Restaurants past the read cap (a big city) are still read, just more slowly: each one every PAST_CAP_DAYS days. */
export const PAST_CAP_DAYS = 8;
const idHash = (id: string) => [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
/**
 * Ids of the restaurants NOT read today. One rule for every restaurant: one that shows prices or a happy hour is read every day, cap or not
 * (people see it, so an old mistake or a changed menu must not wait); the rest take turns, every RESTAURANT_DAYS days inside the cap and
 * every PAST_CAP_DAYS days past it (it used to be never, so a big city's far restaurants kept stale or missing hours and prices forever).
 * Inside the cap, places that are not from OpenStreetMap (seed, hand-added) are read every day.
 */
export function restaurantsSkippedToday(rest: { id: string; source?: string }[], pastCap: Set<string>, shown: Set<string>, day: number): Set<string> {
  const skip = new Set<string>();
  for (const v of rest) {
    if (shown.has(v.id)) continue;
    const past = pastCap.has(v.id);
    if (!past && v.source !== 'osm') continue;
    const days = past ? PAST_CAP_DAYS : RESTAURANT_DAYS;
    if (idHash(v.id) % days !== day % days) skip.add(v.id);
  }
  return skip;
}

export const LAUNCH_AREAS = [
  { name: 'Athens', lat: 37.9838, lng: 23.7275, miles: 25 },
  { name: 'Seattle', lat: 47.6062, lng: -122.3321, miles: 15 },
  { name: 'New York', lat: REGIONS.nyc.center.lat, lng: REGIONS.nyc.center.lng, miles: REGIONS.nyc.center.miles },
];

// Letters in any alphabet, so Greek names match too.
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');
const at = () => new Date().toISOString();
const log = (src: string) => (m: string) => console.log(`[beer:${src}] ${m}`);

/** beer-seed.json: hand-entered places, prices and happy hours (confirmed in person, or from the bar's own menu). */
export function loadSeed(venues: BeerVenue[], file = SEED_FILE): { venues: BeerVenue[]; prices: BeerPrice[]; happyHours: HappyHour[] } {
  if (!existsSync(file)) return { venues: [], prices: [], happyHours: [] };
  const seed = JSON.parse(readFileSync(file, 'utf8')) as { venues?: any[]; prices?: any[]; happyHours?: any[] };
  const newVenues: BeerVenue[] = (seed.venues ?? []).filter((v) => !v.example).map((v) => ({
    id: v.id ?? `seed:${norm(v.name)}`, name: v.name, kind: v.kind ?? 'bar', lat: v.lat, lng: v.lng,
    address: v.address, website: v.website, openingHours: v.openingHours, source: 'seed' as const,
  }));
  const all = [...venues, ...newVenues];
  const find = (p: any): BeerVenue | undefined => {
    let venue = p.venueId ? all.find((v) => v.id === p.venueId) : undefined;
    if (!venue && p.name) {
      // Same name, and within 1 mile of 'near' when given (so a namesake across town never matches).
      const cands = all.filter((v) => norm(v.name) === norm(p.name) && (!p.near || haversineMiles(v.lat, v.lng, p.near[0], p.near[1]) < 1));
      venue = p.near ? cands.sort((a, b) => haversineMiles(a.lat, a.lng, p.near[0], p.near[1]) - haversineMiles(b.lat, b.lng, p.near[0], p.near[1]))[0] : cands[0];
    }
    if (!venue) console.warn(`[beer seed] no place matches "${p.name ?? p.venueId}"`);
    return venue;
  };
  const prices: BeerPrice[] = [];
  for (const [i, p] of (seed.prices ?? []).entries()) {
    if (p.example) continue;
    const venue = find(p);
    if (!venue) continue;
    prices.push({
      id: `seed:${i}:${venue.id}`, venueId: venue.id, item: p.item, price: p.price, size: p.size, kind: p.kind ?? 'regular',
      ...(p.currency === 'EUR' ? { currency: 'EUR' as const } : {}),
      ...(typeof p.menuDate === 'string' ? { menuDate: p.menuDate } : {}),
      days: p.days, start: p.start, end: p.end,
      source: p.source === 'team' ? 'team' : 'seed', snippet: p.note, sourceUrl: p.url,
      // A bare date ("2026-11-13") means that day anywhere: noon UTC, so no time zone shows it as the day before.
      reportedAt: typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? `${p.date}T12:00:00.000Z` : p.date ?? at(),
    });
  }
  const happyHours: HappyHour[] = [];
  for (const h of seed.happyHours ?? []) {
    if (h.example) continue;
    const venue = find(h);
    if (!venue || !h.start || !h.end) continue;
    happyHours.push({ venueId: venue.id, days: h.days ?? [], start: h.start, end: h.end, text: h.note ?? '', source: 'seed', sourceUrl: h.url });
  }
  return { venues: newVenues, prices, happyHours };
}

/** website-hints.json: websites for places OpenStreetMap lists without one, found by matching them to Overture Maps (scripts/overture-websites). */
export const HINTS_FILE = resolve(here, '../../website-hints.json');
export function loadHints(file = HINTS_FILE): WebsiteHint[] {
  if (!existsSync(file)) return [];
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as HintsFile).hints ?? [];
  } catch (e) {
    console.warn(`[beer hints] couldn't read ${file}: ${(e as Error).message}`);
    return [];
  }
}

/** overture-places.json: places Overture Maps lists and OpenStreetMap does not, already gated (scripts/overture-websites/places.ts). */
export const OVERTURE_FILE = resolve(here, '../../overture-places.json');
export function loadOverturePlaces(file = OVERTURE_FILE): Gated[] {
  if (!existsSync(file)) return [];
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { places?: Gated[] }).places ?? [];
  } catch (e) {
    console.warn(`[beer overture] couldn't read ${file}: ${(e as Error).message}`);
    return [];
  }
}

/** Hand-entered places and prices, the hinted websites and the Overture-only places. Run after every OpenStreetMap load (which overwrites places). */
export function applySeed() {
  const seed = loadSeed(beerRepo.venues());
  beerRepo.upsertVenues(seed.venues);
  beerRepo.replaceFromSource(['seed', 'team'], seed.prices, seed.happyHours);
  const hinted = applyWebsiteHints(beerRepo.venues(), loadHints());
  if (hinted.length) beerRepo.upsertVenues(hinted);
  // Overture-only places: added unless OpenStreetMap lists the same place; dropped as soon as it does.
  const over = mergeOverture(beerRepo.venues(), loadOverturePlaces());
  if (over.add.length) beerRepo.upsertVenues(keepKnown(over.add, beerRepo.venues())); // keeps the hours read from their own websites
  if (over.remove.length) beerRepo.removeVenues(over.remove);
}

const inArea = (a: BeerArea, v: { lat: number; lng: number }) => haversineMiles(a.lat, a.lng, v.lat, v.lng) <= a.miles;

// ---------- on-demand: load a new area when someone opens the app somewhere new ----------
const inflight = new Map<string, Promise<void>>();

/** Make sure places around (lat, lng) are loaded. Resolves when places are in (websites keep loading in the background). */
export function ensureArea(lat: number, lng: number, wantMiles: number): Promise<void> {
  const areas = beerRepo.areas();
  const need = Math.min(wantMiles, 15);
  const covering = areas.find((a) => haversineMiles(a.lat, a.lng, lat, lng) + need <= a.miles);
  if (covering) {
    if (Date.now() - new Date(covering.usedAt).getTime() > 3600_000) {
      covering.usedAt = at();
      beerRepo.setAreas(areas);
    }
    return Promise.resolve();
  }
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const existing = [...inflight.entries()].find(([k]) => k === key)?.[1];
  if (existing) return existing;
  const miles = Math.min(25, Math.max(10, wantMiles + 3));
  const p = (async () => {
    const venues = await fetchOsmVenues({ lat, lng, miles }, log('osm'));
    beerRepo.upsertVenues(fillFromStored(venues, beerRepo.venues()));
    const area: BeerArea = { lat, lng, miles, fetchedAt: at(), usedAt: at() };
    beerRepo.setAreas([...beerRepo.areas(), area]);
    applySeed();
    // Websites take a few minutes; don't make the person wait for them.
    crawlArea(area).catch((e) => console.error('[beer:web]', e));
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/**
 * The hours a place's own website publishes win over the map's: map hours go stale (7 of 10 sampled New York and Athens places had
 * wrong ones), the site is the place itself. text-hours.ts is strict (it refuses pages naming several places, "Today" layouts it
 * cannot place, anything unclear), so a null there leaves the map's hours alone.
 */
export function applySiteHours(venues: BeerVenue[], hours: Record<string, string>, rejected: Record<string, string> = {}, addrOk: Record<string, boolean> = {}): number {
  const fill = venues.filter((v) => hours[v.id] && (v.openingHours !== hours[v.id] || (v.hoursFrom === 'site' && !!v.hoursAddrOk !== !!addrOk[v.id]))).map((v) => ({ ...v, openingHours: hours[v.id], hoursFrom: 'site' as const, hoursAddrOk: addrOk[v.id] ? true : undefined, mapHours: v.hoursFrom === 'site' ? v.mapHours : v.openingHours }));
  // Hours stored from an earlier site read that the rules now refuse: the all-day placeholder, or the block one site shares between
  // several places. Only hours the crawl itself stored (`hoursFrom: 'site'`) are cleared: a chain's map hours may well equal its
  // shared block (Oggi's, Protector) and are the best evidence there is. The map's hours come back at the next map read anyway.
  const clear = venues.filter((v) => !hours[v.id] && v.openingHours && (v.hoursFrom === 'site' || v.source === 'overture') && (v.openingHours === rejected[v.id] || /\b00:00-23:59/.test(v.openingHours))).map((v) => { const { openingHours: _h, hoursFrom: _f, hoursAddrOk: _a, mapHours, ...rest } = v; return (mapHours ? { ...rest, openingHours: mapHours } : rest) as BeerVenue; });
  if (fill.length || clear.length) beerRepo.upsertVenues([...fill, ...clear]);
  return fill.length + clear.length;
}

async function crawlArea(area: BeerArea) {
  const venues = beerRepo.venues().filter((v) => inArea(area, v));
  const r = await crawlVenueSites(venues, log('web'));
  beerRepo.replaceWebsiteFor(venues.filter((v) => v.website).map((v) => v.id), r.prices, r.happyHours);
  applySiteHours(venues, r.hours, r.rejectedHours, r.addrOk);
  if (r.closedIds.length) beerRepo.removeVenues(r.closedIds);
  const areas = beerRepo.areas();
  const me = areas.find((a) => a.lat === area.lat && a.lng === area.lng);
  if (me) { me.crawledAt = at(); beerRepo.setAreas(areas); }
  return r;
}

// ---------- two separate daily refreshes: San Diego ($) and Athens (€) ----------
// Each has its own places, website reading, status lines and schedule (7 AM local time), and a problem in one
// never touches the other. refreshBeer() with no region runs both, one after the other (the refresh button).

export type BeerRegionId = RegionId;
/** Status lines each refresh owns (shown in the app's refresh details). */
export const BEER_SOURCES = BEER_STATUS_SOURCES as Record<RegionId, SourceStatus['source'][]>;
export const BEER_REFRESH_TIME_ZONE = Object.fromEntries(Object.values(REGIONS).map((r) => [r.id, r.timeZone])) as Record<RegionId, string>;

const running = new Map<RegionId, Promise<SourceStatus[]>>();
export const isBeerRefreshing = () => running.size > 0 || inflight.size > 0;

export async function refreshBeer(opts: { forceOsm?: boolean; region?: RegionId } = {}): Promise<SourceStatus[]> {
  if (opts.region) return refreshBeerRegion(opts.region, !!opts.forceOsm);
  const all: SourceStatus[] = [];
  for (const r of ['us', 'nyc', 'europe'] as const) {
    all.push(...await refreshBeerRegion(r, !!opts.forceOsm).catch((e) => { console.error(`[beer ${r}]`, e); return [] as SourceStatus[]; }));
  }
  return all;
}

/** This refresh's status lines replace only its own; the other city's stay exactly as they were. */
export function mergeBeerStatus(prev: RefreshStatus, region: RegionId, mine: SourceStatus[] | null, isRunning: boolean): RefreshStatus {
  const others = (prev.sources ?? []).filter((s) => !BEER_SOURCES[region].includes(s.source));
  const sources = mine ? [...others, ...mine] : prev.sources ?? [];
  return { ...prev, running: isRunning, sources, lastRefreshAt: sources.map((s) => s.finishedAt).sort().pop() ?? prev.lastRefreshAt };
}
const saveStatus = (region: RegionId, mine: SourceStatus[] | null) => beerRepo.setStatus(mergeBeerStatus(beerRepo.status(), region, mine, running.size > 0));

function refreshBeerRegion(region: RegionId, forceOsm: boolean): Promise<SourceStatus[]> {
  const already = running.get(region);
  if (already) return already;
  const job = (async () => {
    saveStatus(region, null);
    const [placesSrc, sitesSrc] = BEER_SOURCES[region];
    const tag = region === 'europe' ? 'athens' : region === 'nyc' ? 'nyc' : 'osm';
    const statuses: SourceStatus[] = [];
    const mine = (a: { lat: number; lng: number }) => regionAt(a).id === region;

    // This region's areas (drop ones nobody has used in a month); always its home / launch city.
    const all = beerRepo.areas().filter((a) => Date.now() - new Date(a.usedAt).getTime() < AREA_KEEP_MS);
    const areas = all.filter(mine);
    const keep = (c: { lat: number; lng: number; miles: number }) => {
      const have = areas.find((a) => haversineMiles(a.lat, a.lng, c.lat, c.lng) < 3 && a.miles >= c.miles - 1);
      if (have) have.usedAt = at();
      else areas.unshift({ lat: c.lat, lng: c.lng, miles: c.miles, fetchedAt: new Date(0).toISOString(), usedAt: at() });
    };
    if (region === 'us') {
      const p = repo.profile();
      keep(mine(p) ? { lat: p.lat, lng: p.lng, miles: HOME_MILES } : { lat: DEFAULT_PROFILE.lat, lng: DEFAULT_PROFILE.lng, miles: HOME_MILES });
    }
    for (const c of LAUNCH_AREAS) if (mine(c)) keep(c); // also in the San Diego region: Seattle is a launch city there

    // 1. Places (OpenStreetMap), weekly per area.
    let osmFail: string | undefined;
    for (const a of areas) {
      if (!forceOsm && Date.now() - new Date(a.fetchedAt).getTime() < OSM_MAX_AGE_MS) continue;
      try {
        const fresh = await fetchOsmVenues(a, log(tag));
        // Places OpenStreetMap no longer has in this area don't exist anymore (closed, demolished, removed).
        // Not when the answer looks partial (a busy mirror can return far fewer places).
        const ids = new Set(fresh.map((v) => v.id));
        const before = beerRepo.venues().filter((v) => v.source === 'osm' && inArea(a, v));
        const gone = before.filter((v) => !ids.has(v.id));
        if (before.length && fresh.length >= before.length * 0.6 && gone.length) {
          // The answer missing a place does not mean it is gone (a mirror can drop ~5% of a busy area): OpenStreetMap itself must say so.
          const confirmed = await confirmGone(gone.map((v) => v.id), { pauseMs: 150 });
          if (confirmed.length) beerRepo.removeVenues(confirmed);
          log(tag)(`${gone.length} places missing from the answer; removed ${confirmed.length} that OpenStreetMap itself says are closed or gone, kept ${gone.length - confirmed.length}`);
        }
        beerRepo.upsertVenues(fillFromStored(fresh, beerRepo.venues())); // the map's record, plus what we learned since (site hours, hinted website)
        a.fetchedAt = at();
      } catch (e) { osmFail = (e as Error).message; }
    }
    beerRepo.setAreas([...beerRepo.areas().filter((a) => !mine(a)), ...areas]);
    // Hand-entered places/prices, the hinted websites and the Overture-only places go in BEFORE the list of places to read is taken:
    // taken earlier, the list had none of the hinted websites (most bars have no website in OpenStreetMap), so those sites were never read.
    applySeed();
    let inUse = beerRepo.venues().filter((v) => mine(v) && areas.some((a) => inArea(a, v)));
    // Restaurants: in EACH area (San Diego and Seattle share one job) the nearest MAX_RESTAURANTS to that area's center get their websites read
    // (a big city has thousands). Measured from one shared center, Dec 3 run: 2,146 of San Diego's 2,157 restaurants fell past the cap, so they
    // were never read again (Applebee's hours, Jewel of India...). Past the cap they are now read on a slow rotation (PAST_CAP_DAYS).
    const rest = inUse.filter((v) => v.kind === 'restaurant');
    const pastCap = restaurantsPastCap(rest, areas, MAX_RESTAURANTS);
    // and a quarter of them each day (they keep their last prices in between), so the daily run stays short.
    const day = Math.floor(Date.now() / 86400_000);
    // A restaurant that shows prices or a happy hour today is read EVERY day (those are the ones people see, so an old mistake or a
    // changed menu must not wait its turn); only restaurants with nothing to show rotate.
    const shown = new Set([...beerRepo.prices().filter((x) => x.source === 'website').map((x) => x.venueId), ...beerRepo.happyHours().filter((x) => x.source === 'website').map((x) => x.venueId)]);
    // A deep sweep reads every restaurant at once.
    // READ_ALL_RESTAURANTS=1 (the workflow's "all restaurants" box) reads every one this run, e.g. after a filter bug lost their prices.
    const skipRest = deepCrawl() || process.env.READ_ALL_RESTAURANTS === '1' ? new Set<string>() : restaurantsSkippedToday(rest, pastCap, shown, day);
    inUse = inUse.filter((v) => !skipRest.has(v.id));
    // So a city whose restaurants fall past the cap (slow rotation) shows up in the log: per area, how many restaurants and how many sit past the cap.
    const perArea = areas.map((a) => { const inA = rest.filter((v) => inArea(a, v)); return `${a.lat.toFixed(2)},${a.lng.toFixed(2)}: ${inA.length} (${inA.filter((v) => pastCap.has(v.id)).length} past the cap)`; });
    log(region === 'nyc' ? 'nyc' : region === 'europe' ? 'athens' : 'osm')(`${rest.length} restaurants (read cap ${MAX_RESTAURANTS}, ${shown.size} show prices or a happy hour), reading ${rest.length - rest.filter((v) => skipRest.has(v.id)).length} today; by area, ${perArea.join('; ')}`);
    statuses.push({ source: placesSrc, ok: !osmFail, stores: inUse.length, products: 0, error: osmFail, finishedAt: at() });

    // 2. (Hand-entered places/prices were applied above, before the list of places to read.)

    // 3. The bars' own websites (and their PDF menus): dollars in San Diego and New York, euros in Athens.
    statuses.push(region === 'europe'
      ? await refreshAthensMenus(inUse)
      : await readSites(inUse, 'USD', sitesSrc, log(region === 'nyc' ? 'nyc-web' : 'web')));
    const done = beerRepo.areas();
    for (const a of done) if (mine(a)) a.crawledAt = at();
    beerRepo.setAreas(done);
    return statuses;
  })();
  running.set(region, job);
  return job.then((st) => { running.delete(region); saveStatus(region, st); return st; }, (e) => { running.delete(region); saveStatus(region, null); throw e; });
}

async function readSites(venues: BeerVenue[], currency: 'USD' | 'EUR', source: SourceStatus['source'], logFn: (m: string) => void): Promise<SourceStatus> {
  try {
    const r = await crawlVenueSites(venues, logFn, deepCrawl() ? 16 : 12, currency);
    beerRepo.replaceWebsiteFor(r.readIds, r.prices, r.happyHours);
    applySiteHours(venues, r.hours, r.rejectedHours, r.addrOk);
    if (r.closedIds.length) beerRepo.removeVenues(r.closedIds);
    return { source, ok: true, stores: r.sitesWithInfo, products: r.prices.length + r.happyHours.length, finishedAt: at() };
  } catch (e) {
    // Say it in the log too: the website keeps showing the last good status line, which would hide this.
    logFn(`FAILED: ${(e as Error).stack ?? e}`);
    return { source, ok: false, stores: 0, products: 0, error: (e as Error).message, finishedAt: at() };
  }
}

/**
 * Athens: read the bars' own websites for euro prices and happy hours (the website step of the Athens refresh;
 * `npm run athens -w server` runs just this). A site that fails to load keeps its previous prices.
 */
export async function refreshAthensMenus(venues: BeerVenue[] = beerRepo.venues().filter((v) => inGreece(v))): Promise<SourceStatus> {
  return readSites(venues, 'EUR', 'athens-menus', log('athens'));
}
