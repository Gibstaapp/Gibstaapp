import { WEED_CITIES, WEED_CITY_ORDER, regionOf, weedRegionAt, type RefreshStatus, type SourceStatus, type Store, type WeedCityId } from '@gib/shared';
import { repo, DEFAULT_PROFILE } from './db.ts';
import { config } from './config.ts';
import { mergeResults } from './normalize.ts';
import type { SearchArea, SourceAdapter, SourceResult } from './sources/types.ts';
import { sampleAdapter } from './sources/sample.ts';
import { rankItems } from './pricing/engine.ts';
import { sanitize } from './sanitize.ts';
import { cityTaxVerified } from './pricing/taxes.ts';

export const ADAPTERS: SourceAdapter[] = [sampleAdapter];

export function registerAdapter(a: SourceAdapter) {
  if (!ADAPTERS.some((x) => x.id === a.id)) ADAPTERS.push(a);
}

/** Cities with a weed side, each with its own daily refresh. 'us' = San Diego (then New York, Los Angeles, San Francisco). */
export type WeedRegion = WeedCityId;
export const WEED_REGIONS: WeedRegion[] = WEED_CITY_ORDER;
const DEFAULT_ZIP = Object.fromEntries(WEED_CITY_ORDER.map((id) => [id, WEED_CITIES[id].defaultZip])) as Record<WeedRegion, string>;
DEFAULT_ZIP.us = DEFAULT_PROFILE.homeZip;

/** Where a city's refresh looks. San Diego uses your saved home when it's in San Diego (as before). */
export function weedArea(region: WeedRegion): SearchArea {
  const p = repo.profile();
  if (region === 'us' && regionOf(p.homeZip).id === 'us') return { lat: p.lat, lng: p.lng, radiusMiles: p.radiusMiles, zip: p.homeZip, state: 'CA' };
  const c = WEED_CITIES[region].center;
  return { lat: c.lat, lng: c.lng, radiusMiles: c.miles, zip: DEFAULT_ZIP[region], state: WEED_CITIES[region].taxState, city: region };
}

/**
 * Why a source's answer can't be trusted (so the city keeps that source's previous data), or null if it's fine.
 * - stores but not a single product: every menu failed (e.g. the site blocked us)
 * - no stores at all where it had stores before: a shop count doesn't drop to zero overnight
 */
export function untrusted(r: Pick<SourceResult, 'stores' | 'products'>, storesBefore: number): string | null {
  if (r.stores.length > 0 && r.products.length === 0) return `listed ${r.stores.length} stores but read no menus`;
  if (r.stores.length === 0 && storesBefore > 0) return `returned no stores (had ${storesBefore} before)`;
  return null;
}

/**
 * A shop belongs to a city's list when it stands in that city. Los Angeles and San Francisco also need a checked
 * tax rate for the shop's city (other cities in the circle, e.g. Oakland or Long Beach, are left out, not priced
 * with San Diego's rates).
 */
export const inRegion = (region: WeedRegion) => (s: Pick<Store, 'lat' | 'lng'> & { city?: string }) =>
  weedRegionAt(s) === region && cityTaxVerified(region, s.city ?? '');

/**
 * Washington has no legal retail delivery (the Liquor and Cannabis Board's published position is that home delivery
 * of adult-use cannabis is not authorized: https://content.govdelivery.com/accounts/WALCB/bulletins/27df9f1), so a
 * Seattle list is pickup only: delivery options are dropped, and a listing that only delivers is not a shop.
 */
export function washingtonStores(stores: Store[]): Store[] {
  return stores.filter((s) => s.pickup).map((s) => (s.delivery.length ? { ...s, delivery: [] } : s));
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });
}

/** This city's status lines replace only its own; the other city's stay as they were. Old lines without a region are San Diego's. */
export function mergeWeedStatus(prev: RefreshStatus, region: WeedRegion, mine: SourceStatus[] | null, running: boolean): RefreshStatus {
  const others = (prev.sources ?? []).filter((s) => (s.region ?? 'us') !== region);
  const sources = mine ? [...others, ...mine] : prev.sources ?? [];
  return { ...prev, running, sources, lastRefreshAt: sources.map((s) => s.finishedAt).sort().pop() ?? prev.lastRefreshAt };
}

const running = new Map<WeedRegion, Promise<RefreshStatus>>();
export const isRefreshing = () => running.size > 0;

/**
 * Weed refresh. Each city (San Diego, New York) is its own refresh: it searches its own area, replaces only its own
 * stores, and a source that fails keeps that city's previous data. No region = San Diego then New York.
 */
export async function refreshAll(opts: { region?: WeedRegion } = {}): Promise<RefreshStatus> {
  if (opts.region) return refreshWeedRegion(opts.region);
  for (const r of WEED_REGIONS) await refreshWeedRegion(r).catch((e) => console.error(`[weed ${r}]`, e));
  return repo.refreshStatus();
}

function refreshWeedRegion(region: WeedRegion): Promise<RefreshStatus> {
  const already = running.get(region);
  if (already) return already;
  const job = (async () => {
    repo.setRefreshStatus(mergeWeedStatus(repo.refreshStatus(), region, null, true));
    const area = weedArea(region);
    const mine = inRegion(region);
    const enabled = ADAPTERS.filter((a) => a.enabled() && (!a.states || a.states.includes(area.state)) && (!a.cities || a.cities.includes(region)));
    const tag = region === 'us' ? '' : `${region} `;

    // Previous data, this city only, as a fallback for sources that fail today.
    const allStores = repo.stores(), allProducts = repo.products(), allDeals = repo.deals();
    const oldStores = allStores.filter(mine);
    const oldIds = new Set(oldStores.map((s) => s.id));

    const results: SourceResult[] = [];
    const statuses: SourceStatus[] = await Promise.all(enabled.map(async (a): Promise<SourceStatus> => {
      const log = (m: string) => console.log(`[${tag}${a.id}] ${m}`);
      try {
        const r = await withTimeout(a.fetchAll(area, log), config.sourceTimeoutMs, a.id);
        // An answer that can't be right keeps yesterday's prices.
        const bad = untrusted(r, oldStores.filter((s) => s.sources.some((x) => x.source === a.id)).length);
        if (bad) throw new Error(bad);
        // Only stores that are really in this city (a source can return a few from far away).
        const keep = new Set(r.stores.filter(mine).map((s) => s.id));
        results.push({ stores: r.stores.filter((s) => keep.has(s.id)), products: r.products.filter((p) => keep.has(p.storeId)), deals: r.deals.filter((d) => keep.has(d.storeId)) });
        log(`ok: ${keep.size} stores, ${r.products.length} products, ${r.deals.length} deals`);
        return { source: a.id, region, ok: true, stores: keep.size, products: r.products.length, finishedAt: new Date().toISOString() };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log(`FAILED: ${msg}`);
        results.push({
          stores: oldStores.filter((s) => s.sources.some((x) => x.source === a.id)),
          products: allProducts.filter((p) => p.source === a.id && oldIds.has(p.storeId)),
          deals: allDeals.filter((d) => d.source === a.id && oldIds.has(d.storeId)),
        });
        return { source: a.id, region, ok: false, stores: 0, products: 0, error: msg, finishedAt: new Date().toISOString() };
      }
    }));

    const merged0 = mergeResults(results);
    const merged = { ...merged0, ...sanitize(merged0.products, merged0.deals) };
    if (region === 'seattle') {
      merged.stores = washingtonStores(merged.stores);
      const ids = new Set(merged.stores.map((s) => s.id));
      merged.products = merged.products.filter((p) => ids.has(p.storeId));
      merged.deals = merged.deals.filter((d) => ids.has(d.storeId));
    }
    // Replace this city's catalog; the other city's stores, products and deals stay exactly as they were.
    const otherIds = new Set(allStores.filter((s) => !mine(s)).map((s) => s.id));
    repo.replaceCatalog(
      [...allStores.filter((s) => otherIds.has(s.id)), ...merged.stores],
      [...allProducts.filter((p) => otherIds.has(p.storeId)), ...merged.products],
      [...allDeals.filter((d) => otherIds.has(d.storeId)), ...merged.deals],
    );

    // Price history (pickup prices, as someone in this city sees them today).
    const viewer = { ...repo.profile(), lat: area.lat, lng: area.lng, radiusMiles: area.radiusMiles };
    const ranked = rankItems(merged.products, new Map(merged.stores.map((s) => [s.id, s])), merged.deals, new Map(), viewer, { mode: 'pickup' });
    repo.snapshot(ranked.map((r) => ({ productId: r.product.id, otd: r.otd, perUnit: r.perUnit })));
    return statuses;
  })();
  const done = job.then(
    (st) => { running.delete(region); const s = mergeWeedStatus(repo.refreshStatus(), region, st, running.size > 0); repo.setRefreshStatus(s); return s; },
    (e) => { running.delete(region); repo.setRefreshStatus(mergeWeedStatus(repo.refreshStatus(), region, null, running.size > 0)); throw e; },
  );
  running.set(region, done);
  return done;
}
