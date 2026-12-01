import { describe, expect, it } from 'vitest';
import type { BeerPrice, BeerVenue, HappyHour } from '@gib/shared';
import { rankVenues } from '../src/beer/rank.ts';
import { isNotBeer } from '../src/beer/not-beer.ts';

const venue = (id: string, over: Partial<BeerVenue> = {}): BeerVenue => ({ id, name: id, kind: 'bar', lat: 32.8, lng: -117.2, source: 'osm', ...over });
const price = (venueId: string, over: Partial<BeerPrice> = {}): BeerPrice => ({ id: `p:${venueId}`, venueId, item: 'Modelo', price: 5, kind: 'regular', source: 'website', reportedAt: '2026-11-30T00:00:00Z', ...over });
const hh = (venueId: string): HappyHour => ({ venueId, days: [1], start: '15:00', end: '18:00', text: 'Happy hour Mon 3-6', source: 'website' });
const Q = { lat: 32.8, lng: -117.2, maxMiles: 10 };
const NOW = new Date('2026-11-30T23:00:00'); // a Monday evening, outside the happy hour

describe('"with prices"', () => {
  const venues = [venue('priced'), venue('happy'), venue('nothing')];
  const prices = [price('priced')];
  const happy = [hh('happy')];
  const ids = (q: object) => rankVenues({ ...Q, ...q }, venues, prices, happy, NOW).map((r) => r.venue.id).sort();

  it('shows every place by default', () => {
    expect(ids({})).toEqual(['happy', 'nothing', 'priced']);
  });
  it('with prices on, hides places we know no price for', () => {
    expect(ids({ withPrices: true })).toEqual(['priced']);
  });
  it('a happy-hour time with no price does not count: that card would still say "No price yet"', () => {
    expect(ids({ withPrices: true })).not.toContain('happy');
    expect(ids({})).toContain('happy'); // still there when the box is off
  });
  it('is not the same as "price right now": a regular price counts even when no happy hour is on', () => {
    expect(ids({ withPrices: true })).toContain('priced');
    expect(ids({ pricedOnly: true })).toEqual(['priced']);
  });
  it('a price people reported counts too', () => {
    const r = rankVenues({ ...Q, withPrices: true }, [venue('reported')], [price('reported', { source: 'user' })], [], NOW);
    expect(r.map((x) => x.venue.id)).toEqual(['reported']);
  });
  it('a soda price saved before the rule existed does not make a place "priced"', () => {
    const soda = price('pizza', { item: 'To Go', price: 1.5, snippet: 'Coke, Diet Coke, Sprite Dine-in Fountain Drinks $2.95 Cans To Go $1.50 Six Pack Cans To Go $6' });
    expect(rankVenues({ ...Q, withPrices: true }, [venue('pizza')], [soda], [], NOW)).toEqual([]);
  });
});

describe('soda cans from a pizza menu (real snippet)', () => {
  const snippet = 'Coke, Diet Coke, Sprite Dine-in Fountain Drinks $2.95 Cans To Go $1.50 Six Pack Cans To Go $6 FRESH BREWED ICED TEA $2.95 COFFEE';
  it('"Cans To Go" and "Six Pack Cans To Go" under a soda list are not beer', () => {
    expect(isNotBeer('To Go', snippet)).toBe(true);
    expect(isNotBeer('Six Pack Cans To Go', snippet)).toBe(true);
  });
  it('a six pack of a named beer is beer', () => {
    expect(isNotBeer('Modelo Six Pack', 'Beer Modelo Six Pack $12')).toBe(false);
    expect(isNotBeer('Six Pack Cans', 'Beer to go: Six Pack Cans $12')).toBe(false);
  });
});
