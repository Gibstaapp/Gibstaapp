/**
 * "Static" mode for the always-on website (GitHub Pages): no server.
 * A GitHub Action builds data/weed.json + the beer map tiles (data/beer/*.json) every morning; this file
 * does everything the server API would, right in the browser:
 *  - weed pricing (deals, taxes, veteran/student, "I've been here") per person,
 *  - beer places for wherever you are (straight from OpenStreetMap),
 *  - settings, visited stores and price reports saved on this phone.
 */
import type { BeerPrice, BeerQuery, BeerReport, BeerVenue, Category, HappyHour, Mode, PricedItem, RankedVenue, RefreshStatus, Store, StoreOverride, UserProfile } from '@gib/shared';
import { rankItems, effectiveStore, haversineMiles } from '../../server/src/pricing/engine.ts';
import { rankVenues } from '../../server/src/beer/rank.ts';
import { ensureHoursLibrary } from '../../server/src/hours.ts';
import { fetchOsmVenues } from '../../server/src/beer/osm.ts';
import { AREAS, WEED_FILES, buildOpeningHours, withReportedHours, type HoursReport, type WeekHours, localRules, regionOf, reportCategory, reportProblem, type WeedCityId } from '@gib/shared';
import { getHere, NEW_PLACE_EVENT } from './here.ts';
import { loadCachedAreas, rememberSeenTiles, saveCachedArea } from './areaCache.ts';
import { edgeEnabled, firstTiles, PLACES_MORE_EVENT, tilesVenues } from './placesApi.ts';
import { collapseTwins, withoutOvertureTwins } from '../../server/src/beer/overture.ts';
import { pricingEnabled, pricingSnapshot, startPricing } from './pricesApi.ts';
import { DATA_RECHECK_EVENT, returnWatcher } from './recheck.ts';
import { loadProgress } from './loadProgress.ts';
import { TILE_INDEX, tileBounds, tileFile, tilesForCircle, type TileIndex } from '../../shared/tiles.ts';
import { LOCAL_HOURS_KEY, LOCAL_REPORTS_KEY, canShare, fetchNearbyHoursReports, fetchNearbyReports, removeSharedHoursReport, removeSharedReport, reportsEnabled, shareHoursReport, shareReport } from './reportsApi.ts';

interface WeedSnapshot { stores: Store[]; products: import('@gib/shared').Product[]; deals: import('@gib/shared').Deal[]; status: RefreshStatus }
/** One square of the map (data/beer/<square>.json): the places in it and their prices. */
interface BeerTile { venues: BeerVenue[]; prices: BeerPrice[]; happyHours: HappyHour[] }

const BASE = import.meta.env.BASE_URL; // "/Gibstaapp/"
const DEFAULT_PROFILE: UserProfile = {
  homeZip: '92122', lat: 32.8566, lng: -117.2091, radiusMiles: 30,
  veteran: false, senior: false, student: false, visitedStoreIds: [], onboarded: false, notifyHour: 7,
};

const load = <T>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; } };
const save = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

const weedP = new Map<string, Promise<WeedSnapshot>>();
let indexP: Promise<TileIndex<RefreshStatus>> | null = null;
const tileP = new Map<string, Promise<BeerTile | null>>();
const getJson = async <T>(name: string, onBytes?: (n: number) => void): Promise<T> => {
  const r = await fetch(`${BASE}data/${name}`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`Couldn't load today's data (${r.status}). Try again in a minute.`);
  if (!onBytes || !r.body) return r.json() as Promise<T>;
  // Read the body piece by piece so a big file moves the loading bar as it arrives.
  const reader = r.body.getReader(); const parts: Uint8Array[] = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); n += value.length; onBytes(n); }
  const all = new Uint8Array(n); let at = 0; for (const x of parts) { all.set(x, at); at += x.length; }
  return JSON.parse(new TextDecoder().decode(all)) as T;
};
/** Weed data for your city only (weed.json = San Diego, weed-nyc.json = New York, weed-la.json, weed-sf.json). */
const weed = () => {
  const c = cityRules();
  const file = WEED_FILES[c.weedCity ?? (c.id as WeedCityId)] ?? 'weed.json';
  if (!weedP.has(file)) weedP.set(file, Promise.all([getJson<WeedSnapshot>(file), ensureHoursLibrary().catch(() => {})]).then(([w]) => w).catch((e) => { weedP.delete(file); throw e; }));
  return weedP.get(file)!;
};
/** Which map squares have data, and the freshness line. A few KB: the phone reads this first. */
const beerIndex = () => (indexP ??= getJson<TileIndex<RefreshStatus>>(TILE_INDEX).catch((e) => { indexP = null; throw e; }));
/** One square, downloaded once per visit. A square that fails to load is skipped (and tried again next time). */
const loadTile = (id: string, onBytes?: (n: number) => void) => tileP.get(id) ?? tileP.set(id, getJson<BeerTile>(tileFile(id), onBytes).catch(() => { tileP.delete(id); return null; })).get(id)!;
// Back after a while: forget today's downloads and tell the pages to load again (an unchanged file costs a tiny check).
// Places saved from the map stay. Offline, what is on screen stays as it is.
if (typeof document !== 'undefined') {
  const renew = () => {
    if (navigator.onLine === false) return;
    weedP.clear(); indexP = null; tileP.clear();
    // A moment later, so a page the new city's rules close (weed in Greece) is gone and doesn't download anything.
    setTimeout(() => window.dispatchEvent(new Event(DATA_RECHECK_EVENT)), 50);
  };
  const seen = returnWatcher(renew);
  document.addEventListener('visibilitychange', () => seen(document.visibilityState === 'hidden'));
  window.addEventListener(NEW_PLACE_EVENT, renew); // arrived somewhere new
}
/** Most squares read for one search, nearest first: about 14 miles around you. */
const MAX_TILES = 20;

// ---------- profile (all on this phone) ----------
function profile(): UserProfile {
  const p = { ...DEFAULT_PROFILE, ...load<Partial<UserProfile>>('gib.personal', {}) };
  const z = AREAS[p.homeZip];
  if (z) { p.lat = z.lat; p.lng = z.lng; }
  return p;
}
/** The saved profile, moved to where you are when that is known. Never saved: your ZIP stays as you chose it. */
function located(): UserProfile {
  const here = getHere();
  return here ? { ...profile(), lat: here.lat, lng: here.lng } : profile();
}
/** The city rules that apply: where you are, else your ZIP's. */
function cityRules() {
  const here = getHere();
  return here ? localRules(here) : regionOf(profile().homeZip);
}
const overrides = () => new Map(load<StoreOverride[]>('gib.overrides', []).map((o) => [o.storeId, o]));

// ---------- beer areas loaded in the browser ----------
interface Area { lat: number; lng: number; miles: number; venues: BeerVenue[]; fetchedAt?: number }
const areas: Area[] = [];
const inflight = new Map<string, Promise<void>>();
// Areas this phone loaded on earlier visits (restored once per page load).
let restored: Promise<void> | null = null;
const restore = () => (restored ??= loadCachedAreas().then((cached) => { for (const a of cached) areas.push(a); }));
/** A phone waits for these: map servers asked one after another a couple of seconds apart (the first answer wins), two quick tries, and no restaurants (they never show without prices anyway). */
const BROWSER_OSM = { restaurants: false, timeoutMs: 30_000, rounds: 2, pauseMs: 4_000, parallel: true, staggerMs: 2_000 };
/** A saved area older than this is scanned again when you are back there. */
const RESCAN_MS = 86400_000;
const rescanned = new Set<string>();
function loadArea(lat: number, lng: number, miles: number): Promise<void> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  if (!inflight.has(key)) {
    inflight.set(key, fetchOsmVenues({ lat, lng, miles }, () => {}, BROWSER_OSM).then((venues) => {
      const fresh: Area = { lat, lng, miles, venues, fetchedAt: Date.now() };
      // Replace an older copy of the same spot instead of piling up.
      const i = areas.findIndex((a) => a.fetchedAt && Math.abs(a.lat - lat) < 0.005 && Math.abs(a.lng - lng) < 0.005);
      if (i >= 0) areas[i] = fresh; else areas.push(fresh);
      return saveCachedArea({ lat, lng, miles, venues, fetchedAt: fresh.fetchedAt! });
    }).finally(() => inflight.delete(key)));
  }
  return inflight.get(key)!;
}
const NEW_AREA_NOTE = 'Loading this area. Prices are read from each place\'s own website and fill in over the next day, so many show "No price yet".';
/** Places from the edge cache (the Worker), by id. They add to what the daily data and the direct loads have. */
const edgeById = new Map<string, BeerVenue>();
/** Most map squares asked for per search (about 15 miles around you), and how many of the nearest are waited for. */
const MAX_EDGE_TILES = 16;
const EDGE_FIRST = 3;
/** Where the latest search was, so the follow-up work of an older one is dropped. */
let latestEdge = '';
/** Places around you from the edge cache. null = the edge isn't answering: the caller asks OpenStreetMap itself. */
async function ensureEdge(lat: number, lng: number, wantMiles: number): Promise<{ note: string | null } | null> {
  const dist = (id: string) => { const b = tileBounds(id); return haversineMiles(lat, lng, (b.south + b.north) / 2, (b.west + b.east) / 2); };
  const ids = tilesForCircle(lat, lng, Math.min(wantMiles, 15)).sort((a, b) => dist(a) - dist(b)).slice(0, MAX_EDGE_TILES);
  // The nearest squares are asked for one by one and the search goes ahead with the first that has places; the others, and
  // then the farther ones, load in the background and the list refreshes when they arrive. So a brand-new city shows
  // something quickly instead of after its slowest square.
  const more = () => { window.dispatchEvent(new Event(PLACES_MORE_EVENT)); }; // BeerPage listens and searches again
  const r = await firstTiles(ids.slice(0, EDGE_FIRST), more);
  if (r.failed) return null;
  for (const v of r.venues) edgeById.set(v.id, v);
  const mine = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  latestEdge = mine;
  const rest = ids.slice(EDGE_FIRST);
  // After the nearest ones: read prices, and fetch the farther squares (not at the same time as the nearest, which matter most).
  const after = () => {
    // Places nobody has read yet (a new city): the Worker opens their websites and sends back prices as it goes (nearest first).
    startPricing(ids, { lat, lng });
    if (!rest.length) return;
    void tilesVenues(rest).then((found) => {
      // Only say so when something NEW arrived. (Squares already in memory come back at once; announcing those would start a
      // search that checks them again and announces again, forever.)
      let added = 0;
      for (const v of found.venues) if (!edgeById.has(v.id)) { edgeById.set(v.id, v); added++; }
      if (added) more();
    }).catch(() => {});
  };
  if (!r.loading.length) after();
  else void r.done.then(() => { if (latestEdge === mine) after(); }); // not for a place you have since left
  if (r.loading.length) return { note: 'Showing the nearest places found so far. Loading more…' };
  if (r.pending.length) return { note: 'Some places here are still loading. Check back in a minute.' };
  return { note: r.fromNetwork ? NEW_AREA_NOTE : null }; // nothing to say when it all came from this phone
}

async function ensureArea(daily: { lat: number; lng: number; miles: number }[], lat: number, lng: number, wantMiles: number): Promise<string | null> {
  const need = Math.min(wantMiles, 15);
  const covers = (a: { lat: number; lng: number; miles: number }) => haversineMiles(a.lat, a.lng, lat, lng) + need <= a.miles;
  if (daily.some(covers)) return null; // the daily data has every place around here
  await restore();
  const have = areas.find(covers);
  if (have) {
    // On the phone from an earlier visit: show it now.
    // On arriving, a copy more than a day old is reloaded (once per visit), and the list searches again when it lands.
    const key = `${have.lat.toFixed(2)},${have.lng.toFixed(2)}`;
    if (have.fetchedAt && Date.now() - have.fetchedAt > RESCAN_MS && !rescanned.has(key)) {
      rescanned.add(key);
      loadArea(have.lat, have.lng, have.miles).then(() => window.dispatchEvent(new Event(PLACES_MORE_EVENT))).catch(() => {});
    }
    return null;
  }
  // The edge cache first (one OpenStreetMap query per map square for everybody); if it doesn't answer, ask OpenStreetMap ourselves.
  if (edgeEnabled) {
    const edge = await ensureEdge(lat, lng, wantMiles);
    if (edge) return edge.note;
  }
  try {
    await loadArea(lat, lng, Math.min(25, Math.max(10, wantMiles + 3)));
    return NEW_AREA_NOTE;
  } catch (e) {
    return `Couldn't load places here right now (${(e as Error).message}). Try again in a minute.`;
  }
}

const reports = () => load<BeerPrice[]>(LOCAL_REPORTS_KEY, []);
/** Reports made on this phone plus (when shared reports are on) other people's, once each. This phone's own copy wins. */
const withShared = (shared: BeerPrice[]) => (shared.length ? [...new Map([...shared, ...reports()].map((p) => [p.id, p])).values()] : reports());
/** Places seen in recent searches, so a report can say where the place is (the service files it by map square). */
const knownVenues = new Map<string, BeerVenue>();
const localHours = () => load<HoursReport[]>(LOCAL_HOURS_KEY, []);

export const staticApi = {
  auth: async (_pass: string) => ({ ok: true }),
  items: async (p: { category?: Category; mode: Mode; maxMiles?: number; search?: string; openNow?: boolean }): Promise<PricedItem[]> => {
    const prof = located();
    if (!cityRules().weedLegal) return []; // no legal shops to show there
    const s = await weed();
    return rankItems(s.products, new Map(s.stores.map((x) => [x.id, x])), s.deals, overrides(), prof,
      { category: p.category, mode: p.mode, maxMiles: p.maxMiles ?? prof.radiusMiles, search: p.search, openNow: p.openNow, limit: 200 }).slice(0, 200);
  },
  stores: async () => {
    const s = await weed();
    const ov = overrides();
    return s.stores.map((st) => ({ store: effectiveStore(st, ov.get(st.id)), detected: st, override: ov.get(st.id) ?? null }));
  },
  setOverride: async (storeId: string, o: Partial<StoreOverride>): Promise<StoreOverride> => {
    const all = overrides();
    const next: StoreOverride = { ...(all.get(storeId) ?? { storeId }), ...o, storeId };
    all.set(storeId, next);
    save('gib.overrides', [...all.values()]);
    return next;
  },
  profile: async () => profile(),
  saveProfile: async (p: Partial<UserProfile>): Promise<UserProfile> => {
    if (p.homeZip && !AREAS[p.homeZip]) throw new Error(`Unknown area code ${p.homeZip}. Pick one from the list.`);
    save('gib.personal', { ...profile(), ...p });
    return profile();
  },
  setVisited: async (storeId: string, visited: boolean): Promise<UserProfile> => {
    const cur = profile();
    const set = new Set(cur.visitedStoreIds);
    visited ? set.add(storeId) : set.delete(storeId);
    save('gib.personal', { ...cur, visitedStoreIds: [...set] });
    return profile();
  },
  publicUrl: async () => ({ url: location.origin + BASE }),
  zips: async () => AREAS,
  status: async (): Promise<RefreshStatus> => ({ ...(await weed()).status, running: false }),
  refresh: async (_region?: 'us' | 'nyc' | 'europe'): Promise<RefreshStatus> => {
    const st = (await weed()).status;
    return { ...st, running: false, throttled: true, nextAllowedAt: nextMorning() };
  },
  testNotify: async () => ({ sent: false, body: '', reason: 'notifications run on the PC version' }),

  beer: {
    venues: async (q: BeerQuery): Promise<{ venues: RankedVenue[]; loading: string | null; pricing?: { total: number; checked: number; running: boolean } }> => {
      loadProgress.begin();
      try {
      const hoursReady = ensureHoursLibrary(); // its own file, downloads beside the places; must be here before ranking
      const idx = await beerIndex();
      loadProgress.part('index', 1);
      const lat = Number.isFinite(q.lat) ? q.lat : located().lat, lng = Number.isFinite(q.lng) ? q.lng : located().lng;
      // The squares around you that exist in the daily data (nearest first), read in parallel.
      const dist = (id: string) => { const b = tileBounds(id); return haversineMiles(lat, lng, (b.south + b.north) / 2, (b.west + b.east) / 2); };
      const exists = new Set(idx.tiles);
      const wanted = tilesForCircle(lat, lng, Math.min(q.maxMiles ?? 10, 25)).filter((id) => exists.has(id)).sort((a, b) => dist(a) - dist(b)).slice(0, MAX_TILES);
      // Other people's reports for the squares around you (only when shared reports are switched on; never holds up the search).
      const around = tilesForCircle(lat, lng, Math.min(q.maxMiles ?? 10, 25)).sort((a, b) => dist(a) - dist(b)).slice(0, MAX_TILES);
      const [tiles, loading, [shared, sharedHours]] = await Promise.all([
        (() => {
          // Bytes, not squares: one big square (Midtown Manhattan) is most of the wait. Squares already downloaded count as done.
          const size = (id: string) => idx.sizes?.[id] ?? 150_000;
          const total = wanted.reduce((n, id) => n + (tileP.has(id) ? 0 : size(id)), 0) || 1;
          const got = new Map<string, number>();
          const move = () => loadProgress.part('tiles', ([...got.values()].reduce((a, b) => a + b, 0) / total));
          return Promise.all(wanted.map((id) => loadTile(id, tileP.has(id) ? undefined : (n) => { got.set(id, Math.min(n, size(id))); move(); }).then((t) => { got.set(id, size(id)); move(); return t; })));
        })(),
        // Places come from OpenStreetMap only when your search reaches outside what the daily data covers.
        ensureArea(idx.venues > 0 ? idx.areas : [], lat, lng, q.maxMiles ?? 10).then((x) => { loadProgress.part('area', 1); return x; }), // an empty daily file = load places in the browser
        Promise.all([
          reportsEnabled ? fetchNearbyReports(around) : Promise.resolve([] as BeerPrice[]),
          reportsEnabled ? fetchNearbyHoursReports(around) : Promise.resolve([] as HoursReport[]),
        ]).then((x) => { loadProgress.part('reports', 1); return x; }),
      ]);
      await hoursReady.catch(() => {});
      loadProgress.part('hours', 1); // if it cannot load, unusual hours show as unknown rather than open or closed
      const have = tiles.filter((t): t is BeerTile => !!t);
      rememberSeenTiles(wanted.flatMap((id, i) => (tiles[i] ? [{ id, places: tiles[i]!.venues.length }] : [])));
      const byId = new Map(have.flatMap((t) => t.venues).map((v) => [v.id, v]));
      for (const a of areas) for (const v of a.venues) if (!byId.has(v.id)) byId.set(v.id, v);
      for (const v of edgeById.values()) if (!byId.has(v.id)) byId.set(v.id, v);
      // Prices read on demand by the Worker add to the daily ones; the same price (same id) found both ways counts once.
      const onDemand = pricingEnabled ? pricingSnapshot() : null;
      const dailyPrices = have.flatMap((t) => t.prices);
      const allPrices = onDemand?.prices.length ? [...new Map([...dailyPrices, ...onDemand.prices].map((p) => [p.id, p])).values()] : dailyPrices;
      const dailyHh = have.flatMap((t) => t.happyHours);
      const allHh = onDemand?.happyHours.length ? [...new Map([...dailyHh, ...onDemand.happyHours].map((h) => [`${h.venueId}|${h.days.join()}|${h.start}|${h.end}`, h])).values()] : dailyHh;
      // A place with no hours on the map gets the hours its own website publishes (never over hours the map already has).
      // The same place can arrive twice (the daily data keeps one copy, the map servers' answer the other): shown once, prices follow.
      const info = new Map<string, number>();
      for (const p of allPrices) if (p.category !== 'food') info.set(p.venueId, (info.get(p.venueId) ?? 0) + 1);
      for (const h of allHh) info.set(h.venueId, (info.get(h.venueId) ?? 0) + 1);
      const once = collapseTwins(withoutOvertureTwins([...byId.values()]), (id) => info.get(id) ?? 0);
      const follow = <T extends { venueId: string }>(x: T): T => (once.moved.has(x.venueId) ? { ...x, venueId: once.moved.get(x.venueId)! } : x);
      const withHours = once.venues.map((v) => (!v.openingHours && onDemand?.hours[v.id] ? { ...v, openingHours: onDemand.hours[v.id] } : v));
      // Visitor-reported hours fill in ONLY places that still have none (map and website hours always win); this phone's own copy wins by id.
      const reportedHours = withReportedHours(withHours, [...new Map([...sharedHours, ...localHours()].map((r) => [r.id, r])).values()]);
      const venues = rankVenues({ ...q, lat, lng, limit: Math.min(q.limit ?? 150, 400) }, reportedHours, [...allPrices, ...withShared(shared)].map(follow), allHh.map(follow));
      if (reportsEnabled) for (const r of venues) knownVenues.set(r.venue.id, r.venue);
      return { venues, loading, ...(onDemand ? { pricing: onDemand.state } : {}) };
      } finally { loadProgress.end(); }
    },
    status: async () => {
      const idx = await beerIndex();
      return { ...idx.status, running: false, venues: idx.venues, areas: 1 + areas.length };
    },
    // The website refreshes on GitHub (each city every morning, or by hand from the Actions tab), not from the phone.
    refresh: async (_region?: 'us' | 'nyc' | 'europe'): Promise<RefreshStatus> => ({ ...(await beerIndex()).status, running: false, throttled: true, nextAllowedAt: nextMorning() }),
    /** Kept on this phone; with shared reports switched on (VITE_REPORTS_URL) it is also sent to everyone's list. */
    report: async (r: BeerReport): Promise<BeerPrice> => {
      const price = Number(r.price);
      const problem = reportProblem(r.item, price, r.currency);
      if (problem) throw new Error(problem);
      const p: BeerPrice = {
        id: `user:${crypto.randomUUID()}`, venueId: r.venueId, item: r.item.trim().slice(0, 60), price: Math.round(price * 100) / 100,
        ...(r.currency && r.currency !== 'USD' ? { currency: r.currency } : {}), // fixed by the place, or chosen in the report form
        size: r.size, kind: r.kind, days: r.days, start: r.start, end: r.end, source: 'user', snippet: r.note?.trim() || undefined,
        ...(reportCategory(r.category) ? { category: reportCategory(r.category) } : {}),
        reportedAt: new Date().toISOString(),
      };
      // Shared reports on: the service takes it first. A firm "no" (links in the note...) is shown to the person instead of
      // being kept; busy or offline keeps it on this phone and sends it on a later visit.
      const venue = reportsEnabled && canShare(p.currency) ? knownVenues.get(r.venueId) : undefined;
      if (venue) {
        const sent = await shareReport(p, venue.lat, venue.lng);
        if (sent.status === 'rejected') throw new Error(sent.message);
      }
      save(LOCAL_REPORTS_KEY, [...reports(), p]);
      return p;
    },
    /** A weekly form for a place with no hours. Kept on this phone; with shared reports on it is also sent (the service builds the hours from the form). */
    reportHours: async (venueId: string, week: WeekHours): Promise<HoursReport> => {
      const built = buildOpeningHours(week);
      if (!built.ok) throw new Error(built.error);
      const report: HoursReport = { id: `hrs:${crypto.randomUUID()}`, venueId, hours: built.hours, reportedAt: new Date().toISOString() };
      const venue = reportsEnabled ? knownVenues.get(venueId) : undefined;
      if (venue) {
        const sent = await shareHoursReport({ id: report.id, venueId, lat: venue.lat, lng: venue.lng, week });
        if (sent.status === 'rejected') throw new Error(sent.message);
      }
      // one report per place on this phone: a new one replaces the old (and takes it off the shared list)
      const old = localHours().filter((r) => r.venueId === venueId);
      for (const o of old) void removeSharedHoursReport(o.id);
      save(LOCAL_HOURS_KEY, [...localHours().filter((r) => r.venueId !== venueId), report]);
      return report;
    },
    removeHoursReport: async (id: string) => {
      save(LOCAL_HOURS_KEY, localHours().filter((r) => r.id !== id));
      void removeSharedHoursReport(id);
      return { ok: true };
    },
    removeReport: async (id: string) => {
      save(LOCAL_REPORTS_KEY, reports().filter((p) => p.id !== id));
      void removeSharedReport(id); // takes it off the shared list too (no-op when shared reports are off)
      return { ok: true };
    },
  },
};

function nextMorning(): string {
  const d = new Date();
  d.setHours(7, 0, 0, 0);
  if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

