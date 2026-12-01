import { describe, expect, it } from 'vitest';
import { WEED_CITIES, WEED_FILES, localRules, taxStateAt, weedCityNear, weedRegionAt, type Product, type Store, type UserProfile } from '@gib/shared';
import { locationStep } from '../../shared/here.ts';
import { computeTax, hasVerifiedCityTax, cityTax, DEFAULT_CITY_TAX } from '../src/pricing/taxes.ts';
import { rankItems } from '../src/pricing/engine.ts';
import { inRegion, mergeWeedStatus, weedArea, WEED_REGIONS } from '../src/refresh.ts';
import { eazeAdapter } from '../src/sources/eaze.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;
const DTLA = { lat: 34.0537, lng: -118.2428 };
const VAN_NUYS = { lat: 34.19, lng: -118.45 };
const SF = { lat: 37.7749, lng: -122.4194 };
const OAKLAND = { lat: 37.8044, lng: -122.2712 };

describe('Los Angeles and San Francisco tax rows (CDTFA Oct 2026 / Jan 2027 rates)', () => {
  it('LA: 15% excise on the price, 10.25% sales on price + excise, no local tax on the buyer', () => {
    const t = computeTax(40, 'Los Angeles');
    expect(t.local).toBe(0);
    expect(t.excise).toBe(6);
    expect(t.sales).toBe(round2(0.1025 * 46));
    expect(t.total).toBe(round2(6 + 0.1025 * 46));
  });
  it('SF: 15% excise, 8.625% sales', () => {
    const t = computeTax(40, 'San Francisco');
    expect(t.local).toBe(0);
    expect(t.excise).toBe(6);
    expect(t.sales).toBe(round2(0.08625 * 46));
  });
  it('a delivery fee is part of the excise base, as in San Diego', () => {
    expect(computeTax(35, 'Los Angeles', 5).excise).toBe(6);
  });
  it('both are verified rows', () => {
    expect(hasVerifiedCityTax('Los Angeles')).toBe(true);
    expect(hasVerifiedCityTax(' san francisco ')).toBe(true);
  });
  it('neighborhoods of the City of Los Angeles use its row', () => {
    for (const n of ['North Hollywood', 'Van Nuys', 'Venice', 'San Pedro', 'Sherman Oaks']) {
      expect(hasVerifiedCityTax(n)).toBe(true);
      expect(cityTax(n)).toBe(cityTax('Los Angeles'));
    }
  });
  it('other cities have no verified row (never presented as priced)', () => {
    for (const c of ['Culver City', 'West Hollywood', 'Long Beach', 'Santa Monica', 'Beverly Hills', 'Oakland', 'Daly City', 'Burbank', '']) expect(hasVerifiedCityTax(c)).toBe(false);
    expect(cityTax('Culver City')).toBe(DEFAULT_CITY_TAX);
  });
  it('San Diego rows are unchanged', () => {
    expect(computeTax(35, 'San Diego').total).toBe(12.71);
  });
});

describe('weed cities', () => {
  it('each city has its own website file', () => {
    expect(new Set(Object.values(WEED_FILES)).size).toBe(Object.keys(WEED_FILES).length);
    expect(WEED_FILES).toMatchObject({ us: 'weed.json', nyc: 'weed-nyc.json', la: 'weed-la.json', sf: 'weed-sf.json' });
  });
  it('shops are filed by where they stand', () => {
    expect(weedRegionAt(DTLA)).toBe('la');
    expect(weedRegionAt(VAN_NUYS)).toBe('la');
    expect(weedRegionAt(SF)).toBe('sf');
    expect(weedRegionAt({ lat: 32.75, lng: -117.2 })).toBe('us');
    expect(weedRegionAt({ lat: 40.719, lng: -73.957 })).toBe('nyc');
    expect(weedRegionAt({ lat: 37.98, lng: 23.73 })).toBe('europe');
  });
  it('San Diego shops never land in Los Angeles', () => {
    for (const p of [{ lat: 32.8566, lng: -117.2091 }, { lat: 33.19, lng: -117.37 }, { lat: 33.2, lng: -117.1 }]) expect(weedRegionAt(p)).toBe('us');
  });
  it('the tax state comes from the shop, not the viewer', () => {
    expect(taxStateAt(DTLA)).toBe('CA');
    expect(taxStateAt(SF)).toBe('CA');
    expect(taxStateAt({ lat: 40.719, lng: -73.957 })).toBe('NY');
    expect(taxStateAt({ lat: 32.75, lng: -117.2 })).toBe('CA');
  });
  it('standing in Los Angeles or San Francisco turns Weed on with that city', () => {
    expect(localRules(DTLA)).toMatchObject({ id: 'us', weedLegal: true, weedCity: 'la', units: 'mi' });
    expect(localRules(SF)).toMatchObject({ weedLegal: true, weedCity: 'sf' });
    expect(localRules({ lat: 32.85, lng: -117.2 })).toMatchObject({ weedLegal: true, weedCity: 'us' });
    expect(localRules({ lat: 40.73, lng: -73.99 })).toMatchObject({ weedLegal: true, weedCity: 'nyc' });
  });
  it('far from every city Weed stays off', () => {
    for (const p of [{ lat: 38.58, lng: -121.49 }, { lat: 36.17, lng: -115.14 }, { lat: 45.5, lng: -122.6 }]) {
      expect(localRules(p).weedLegal).toBe(false);
      expect(weedCityNear(p)).toBeNull();
    }
    expect(weedCityNear({ lat: 49.28, lng: -123.12 })).toBeNull(); // Canada
  });
  it('a change of weed city is a new place, which renews the downloads', () => {
    expect(localRules(SF).weedCity).not.toBe(localRules(DTLA).weedCity);
    // Between the two circles' margins the nearer city wins; crossing from one to the other renews at once.
    const inLa = { lat: 34.2, lng: -118.4 }, inSf = { lat: 37.77, lng: -122.4 };
    expect(locationStep({ at: inLa, anchor: inLa }, inSf).step).toBe('new-place');
    expect(locationStep({ at: inLa, anchor: inLa }, { lat: 34.2001, lng: -118.4001 }).step).toBe('same');
  });
});

describe('what goes in the Los Angeles / San Francisco lists', () => {
  const at = (p: { lat: number; lng: number }, city: string) => ({ ...p, city });
  it('keeps shops in a city with a checked rate', () => {
    expect(inRegion('la')(at(DTLA, 'Los Angeles'))).toBe(true);
    expect(inRegion('la')(at(VAN_NUYS, 'Van Nuys'))).toBe(true);
    expect(inRegion('sf')(at(SF, 'San Francisco'))).toBe(true);
  });
  it('leaves out shops in other cities instead of using San Diego rates', () => {
    expect(inRegion('la')(at({ lat: 34.07, lng: -118.4 }, 'Beverly Hills'))).toBe(false);
    expect(inRegion('la')(at({ lat: 33.77, lng: -118.19 }, 'Long Beach'))).toBe(false);
    expect(inRegion('sf')(at(OAKLAND, 'Oakland'))).toBe(false);
    expect(inRegion('la')(at(DTLA, ''))).toBe(false);
  });
  it('San Diego and New York keep their old rules (no tax-row requirement)', () => {
    expect(inRegion('us')(at({ lat: 32.75, lng: -117.2 }, 'Somewhere'))).toBe(true);
    expect(inRegion('nyc')(at({ lat: 40.719, lng: -73.957 }, 'Brooklyn'))).toBe(true);
    expect(inRegion('us')(at(DTLA, 'Los Angeles'))).toBe(false);
  });
  it('ranking never prices an unverified Los Angeles shop (old data cannot bring it back)', () => {
    const mk = (id: string, city: string, p: { lat: number; lng: number }): Store => ({ id, name: id, address: '', city, ...p, sources: [], pickup: true, ownSitePickup: true, taxIncluded: false, delivery: [] });
    const prod = (storeId: string): Product => ({ id: `p-${storeId}`, storeId, source: 'weedmaps', name: 'Flower 3.5g', category: 'flower', grams: 3.5, price: 40 });
    const stores = new Map([['ok', mk('ok', 'Los Angeles', DTLA)], ['bad', mk('bad', 'Culver City', { lat: 34.02, lng: -118.39 })]]);
    const prof: UserProfile = { homeZip: '92122', ...DTLA, radiusMiles: 25, veteran: false, senior: false, student: false, visitedStoreIds: [], onboarded: true, notifyHour: 7 };
    const out = rankItems([prod('ok'), prod('bad')], stores, [], new Map(), prof, { mode: 'pickup', now: new Date('2026-11-11T12:00:00') });
    expect(out.map((i) => i.store.id)).toEqual(['ok']);
    expect(out[0].tax.sales).toBe(round2(0.1025 * 46));
    expect(out[0].tax.local).toBe(0);
  });
});

describe('refresh plumbing', () => {
  it('Los Angeles and San Francisco are refreshed after San Diego and New York', () => expect(WEED_REGIONS.slice(0, 4)).toEqual(['us', 'nyc', 'la', 'sf']));
  it('their search areas are California cities centered on the city', () => {
    for (const id of ['la', 'sf'] as const) {
      const a = weedArea(id);
      expect(a).toMatchObject({ lat: WEED_CITIES[id].center.lat, lng: WEED_CITIES[id].center.lng, state: 'CA', city: id });
    }
  });
  it('Eaze (San Diego-only address entry) is not run for the new cities', () => {
    expect(eazeAdapter.cities).toEqual(['us']);
  });
  it('a city\'s status lines replace only its own', () => {
    const line = (region: 'us' | 'la', ok = true) => ({ source: 'jane' as const, region, ok, stores: 1, products: 1, finishedAt: '2026-12-01T00:00:00Z' });
    const prev = { running: false, sources: [line('us'), line('la', false)] };
    const merged = mergeWeedStatus(prev, 'la', [line('la', true)], false);
    expect(merged.sources.filter((s) => s.region === 'us')).toHaveLength(1);
    expect(merged.sources.filter((s) => s.region === 'la').map((s) => s.ok)).toEqual([true]);
  });
});
