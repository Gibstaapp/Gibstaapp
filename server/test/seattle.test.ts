import { describe, expect, it } from 'vitest';
import { WEED_CITIES, WEED_FILES, localRules, taxStateAt, weedCityNear, weedRegionAt, type Product, type Store, type UserProfile } from '@gib/shared';
import { computeTax, cityTaxVerified, waSalesRate, WA_EXCISE_RATE } from '../src/pricing/taxes.ts';
import { rankItems } from '../src/pricing/engine.ts';
import { inRegion, washingtonStores, weedArea, WEED_REGIONS } from '../src/refresh.ts';
import { eazeAdapter } from '../src/sources/eaze.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;
const SEATTLE = { lat: 47.6062, lng: -122.3321 };

describe('Washington tax (RCW 69.50.535, WA DOR Q4 2026 table)', () => {
  it('the 37% excise is already in the shelf price; sales tax is figured on the price without it', () => {
    const t = computeTax(37, 'Seattle', 0, null, 'WA');
    expect(t.excise).toBe(0); // included in the shelf price, not added again
    expect(t.local).toBe(0);
    expect(t.sales).toBe(round2(0.1055 * (37 / 1.37)));
    expect(t.total).toBe(t.sales);
    expect(t.included).toBe(false);
  });
  it('a $27.40 shelf price carries $20 of product, so sales tax is 10.55% of $20', () => {
    expect(computeTax(27.4, 'Seattle', 0, null, 'WA').sales).toBe(2.11);
  });
  it('the excise rate is 37% and the Seattle combined rate 10.55%', () => {
    expect(WA_EXCISE_RATE).toBe(0.37);
    expect(waSalesRate(' Seattle ')).toBe(0.1055);
  });
  it('a source that says taxes are all included still means no extra tax', () => {
    expect(computeTax(40, 'Seattle', 0, true, 'WA').total).toBe(0);
  });
  it('only cities with a checked rate count (never the California fallback)', () => {
    for (const c of ['Seattle', 'Shoreline', 'Tukwila', 'SeaTac', 'Burien']) expect(cityTaxVerified('seattle', c)).toBe(true);
    for (const c of ['Bellevue', 'Tacoma', 'Renton', 'Los Angeles', '']) expect(cityTaxVerified('seattle', c)).toBe(false);
    expect(cityTaxVerified('la', 'Seattle')).toBe(false);
    expect(cityTaxVerified('us', 'Anywhere')).toBe(true);
  });
  it('California and New York math is unchanged', () => {
    expect(computeTax(35, 'San Diego').total).toBe(12.71);
    expect(computeTax(40, 'Anywhere', 0, null, 'NY').total).toBe(5.2);
  });
});

describe('Seattle as a weed city', () => {
  it('has its own file, state and refresh slot', () => {
    expect(WEED_FILES.seattle).toBe('weed-seattle.json');
    expect(WEED_CITIES.seattle.taxState).toBe('WA');
    expect(WEED_REGIONS).toContain('seattle');
    expect(weedArea('seattle')).toMatchObject({ state: 'WA', city: 'seattle', lat: SEATTLE.lat, lng: SEATTLE.lng });
  });
  it('shops are filed by where they stand, with the Washington tax state', () => {
    expect(weedRegionAt(SEATTLE)).toBe('seattle');
    expect(taxStateAt(SEATTLE)).toBe('WA');
    expect(weedRegionAt({ lat: 32.75, lng: -117.2 })).toBe('us');
    expect(taxStateAt({ lat: 34.05, lng: -118.24 })).toBe('CA');
  });
  it('standing in Seattle turns Weed on with the Seattle list; Portland and Vancouver stay off', () => {
    expect(localRules(SEATTLE)).toMatchObject({ id: 'us', weedLegal: true, weedCity: 'seattle', units: 'mi', currency: 'USD' });
    expect(localRules({ lat: 45.5, lng: -122.6 }).weedLegal).toBe(false);
    expect(weedCityNear({ lat: 49.28, lng: -123.12 })).toBeNull();
  });
  it('only shops in a city with a checked rate are listed', () => {
    const at = (p: { lat: number; lng: number }, city: string) => ({ ...p, city });
    expect(inRegion('seattle')(at(SEATTLE, 'Seattle'))).toBe(true);
    expect(inRegion('seattle')(at({ lat: 47.756, lng: -122.342 }, 'Shoreline'))).toBe(true);
    expect(inRegion('seattle')(at({ lat: 47.61, lng: -122.2 }, 'Bellevue'))).toBe(false);
    expect(inRegion('seattle')(at(SEATTLE, ''))).toBe(false);
    expect(inRegion('us')(at(SEATTLE, 'Seattle'))).toBe(false);
  });
  it('Eaze stays out of Washington', () => {
    expect(eazeAdapter.cities).toEqual(['us']);
    expect(eazeAdapter.states).toEqual(['CA']);
  });
  it('has no delivery: delivery options are dropped and delivery-only listings are not shops', () => {
    const base: Store = { id: 'a', name: 'A', address: '', city: 'Seattle', ...SEATTLE, sources: [], pickup: true, ownSitePickup: true, taxIncluded: null, delivery: [{ via: 'weedmaps', fee: 5, minimum: 0 }] };
    const out = washingtonStores([base, { ...base, id: 'b', pickup: false }]);
    expect(out.map((s) => s.id)).toEqual(['a']);
    expect(out[0].delivery).toEqual([]);
  });
  it('ranking prices a Seattle shop with sales tax only and skips an unverified city', () => {
    const mk = (id: string, city: string, p: { lat: number; lng: number }): Store => ({ id, name: id, address: '', city, ...p, sources: [], pickup: true, ownSitePickup: true, taxIncluded: null, delivery: [] });
    const prod = (storeId: string): Product => ({ id: `p-${storeId}`, storeId, source: 'weedmaps', name: 'Flower 3.5g', category: 'flower', grams: 3.5, price: 37 });
    const stores = new Map([['ok', mk('ok', 'Seattle', SEATTLE)], ['bad', mk('bad', 'Bellevue', { lat: 47.61, lng: -122.2 })]]);
    const prof: UserProfile = { homeZip: '92122', ...SEATTLE, radiusMiles: 25, veteran: false, senior: false, student: false, visitedStoreIds: [], onboarded: true, notifyHour: 7 };
    const out = rankItems([prod('ok'), prod('bad')], stores, [], new Map(), prof, { mode: 'pickup', now: new Date('2026-11-11T12:00:00') });
    expect(out.map((i) => i.store.id)).toEqual(['ok']);
    expect(out[0].tax.excise).toBe(0);
    expect(out[0].otd).toBe(round2(37 + 0.1055 * (37 / 1.37)));
  });
});
