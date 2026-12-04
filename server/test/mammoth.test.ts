import { describe, expect, it } from 'vitest';
import { localRules, taxStateAt, weedCityNear, weedRegionAt, type BeerVenue } from '@gib/shared';
import { computeTax, hasVerifiedCityTax } from '../src/pricing/taxes.ts';
import { inRegion } from '../src/refresh.ts';
import { rankVenues } from '../src/beer/rank.ts';

const MAMMOTH = { lat: 37.6485, lng: -118.9721 };
const BISHOP = { lat: 37.3614, lng: -118.3951 };
const r2 = (n: number) => Math.round(n * 100) / 100;

describe('Mammoth Lakes weed city', () => {
  it('shops in town belong to it, with CA tax', () => {
    expect(weedRegionAt(MAMMOTH)).toBe('mammoth');
    expect(weedRegionAt({ lat: 37.78, lng: -119.07 })).toBe('mammoth'); // June Lake
    expect(taxStateAt(MAMMOTH)).toBe('CA');
    expect(localRules(MAMMOTH)).toMatchObject({ weedLegal: true, weedCity: 'mammoth', units: 'mi' });
    expect(weedCityNear(MAMMOTH)).toBe('mammoth');
  });
  it('tax: 15% excise, 7.75% sales on price + excise, no buyer-paid local tax (CDTFA-95 Jan 2027)', () => {
    const t = computeTax(40, 'Mammoth Lakes');
    expect(t.excise).toBe(6);
    expect(t.local).toBe(0);
    expect(t.sales).toBe(r2(0.0775 * 46));
  });
  it('Mammoth Lakes and Bishop have verified rows; other towns do not', () => {
    expect(hasVerifiedCityTax('Mammoth Lakes')).toBe(true);
    expect(hasVerifiedCityTax('Bishop')).toBe(true);
    expect(hasVerifiedCityTax('Lone Pine')).toBe(false);
    expect(inRegion('mammoth')({ ...MAMMOTH, city: 'Mammoth Lakes' })).toBe(true);
    expect(inRegion('mammoth')({ ...BISHOP, city: 'Bishop' })).toBe(true);
    expect(computeTax(40, 'Bishop').sales).toBe(r2(0.0875 * 46));
    expect(inRegion('mammoth')({ ...MAMMOTH, city: '' })).toBe(false);
  });
  it('does not take San Diego or Los Angeles shops', () => {
    expect(weedRegionAt({ lat: 32.75, lng: -117.2 })).toBe('us');
    expect(weedRegionAt({ lat: 34.05, lng: -118.24 })).toBe('la');
  });
});

describe('beer at Mammoth (places as the Worker returned them, Dec 2026)', () => {
  const v = (id: string, name: string, kind: BeerVenue['kind'], lat: number, lng: number): BeerVenue => ({ id, name, kind, lat, lng, source: 'osm' });
  const venues = [
    v('a', 'Mammoth Brewing Company', 'brewery', 37.648727, -118.9834933),
    v('b', 'Country Liquor and Deli', 'store', 37.6453948, -118.9682914),
    v('c', 'June Lake Brewing', 'brewery', 37.7773, -119.0702),
  ];
  const now = new Date('2026-12-05T20:00:00Z');
  it('a search at Mammoth lists them; nothing but the distance filter limits it', () => {
    const near = rankVenues({ ...MAMMOTH, maxMiles: 10, kind: 'all' } as never, venues, [], [], now);
    expect(near.map((x) => x.venue.id).sort()).toEqual(['a', 'b']);
    const wide = rankVenues({ ...MAMMOTH, maxMiles: 15, kind: 'all' } as never, venues, [], [], now);
    expect(wide).toHaveLength(3);
  });
});
